-- Additive management-cost references only. Never updates source books, invoice
-- inclusions, KTC aliases, product groups or rates. Apply only after review.
begin;

create table if not exists public.nextrade_cost_mappings (
  company_id text not null default 'NEXTRADE_BOOKS' check (company_id='NEXTRADE_BOOKS'),
  product_code text not null check (length(product_code) between 1 and 200 and product_code=btrim(product_code)
    and product_code !~ '[[:cntrl:]]' and lower(product_code) not in ('__proto__','prototype','constructor')),
  unit text not null check (unit in ('lb','kg','t','yd','lm')),
  group_id uuid references public.pl_product_groups(id),
  revision integer not null check (revision > 0),
  created_by uuid not null,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key(company_id,product_code,unit)
);
create table if not exists public.nextrade_cost_mapping_events (
  id uuid primary key default gen_random_uuid(),
  company_id text not null check (company_id='NEXTRADE_BOOKS'),
  product_code text not null,
  unit text not null,
  revision integer not null check (revision>0),
  actor_id uuid not null,
  before_row jsonb,
  after_row jsonb not null,
  created_at timestamptz not null default now(),
  foreign key(company_id,product_code,unit) references public.nextrade_cost_mappings(company_id,product_code,unit),
  unique(company_id,product_code,unit,revision)
);
alter table public.nextrade_cost_mappings enable row level security;
alter table public.nextrade_cost_mapping_events enable row level security;
revoke all on public.nextrade_cost_mappings,public.nextrade_cost_mapping_events from public,anon,authenticated,service_role;
grant select,insert,update on public.nextrade_cost_mappings to service_role;
grant select,insert on public.nextrade_cost_mapping_events to service_role;

-- Same recognized explicit unit spellings as profitability.unitKey; never reads description.
create or replace function public.nextrade_cost_mapping_unit(u text)
returns text language sql immutable security invoker set search_path='' as $$
  select case regexp_replace(lower(coalesce(u,'')), '[^a-z]', '', 'g')
    when 'lb' then 'lb' when 'lbs' then 'lb' when 'pound' then 'lb' when 'pounds' then 'lb'
    when 'kg' then 'kg' when 'kgs' then 'kg' when 'kilo' then 'kg' when 'kilos' then 'kg'
    when 'kilogram' then 'kg' when 'kilograms' then 'kg' when 'kilogramme' then 'kg' when 'kilogrammes' then 'kg'
    when 't' then 't' when 'mt' then 't' when 'ton' then 't' when 'tons' then 't' when 'tonne' then 't'
    when 'tonnes' then 't' when 'metricton' then 't' when 'metrictons' then 't' when 'metrictonne' then 't' when 'metrictonnes' then 't'
    when 'yd' then 'yd' when 'yds' then 'yd' when 'yard' then 'yd' when 'yards' then 'yd'
    when 'lm' then 'lm' when 'm' then 'lm' when 'meter' then 'lm' when 'meters' then 'lm' when 'metre' then 'lm'
    when 'metres' then 'lm' when 'linearmeter' then 'lm' when 'linearmeters' then 'lm' when 'linearmetre' then 'lm'
    when 'linearmetres' then 'lm' when 'lmeter' then 'lm' else null end
$$;
revoke all on function public.nextrade_cost_mapping_unit(text) from public,anon,authenticated;
grant execute on function public.nextrade_cost_mapping_unit(text) to service_role;

create or replace function public.hub_set_nextrade_cost_mapping(p jsonb)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='5s' set statement_timeout='15s' as $$
declare
  actor uuid;
  history_floor date;
  date_from date;
  date_to date;
  target_group uuid;
  expected integer;
  existing public.nextrade_cost_mappings%rowtype;
  saved public.nextrade_cost_mappings%rowtype;
  previous jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>8192
    or p->>'company_id' is distinct from 'NEXTRADE_BOOKS'
    or jsonb_typeof(p->'product_code') is distinct from 'string'
    or length(coalesce(p->>'product_code','')) not between 1 and 200 or p->>'product_code' <> btrim(p->>'product_code')
    or p->>'product_code' ~ '[[:cntrl:]]' or lower(p->>'product_code') in ('__proto__','prototype','constructor')
    or coalesce(p->>'unit','') not in ('lb','kg','t','yd','lm')
    or not(p ? 'group_id') or (p->'group_id' <> 'null'::jsonb and (jsonb_typeof(p->'group_id')<>'string'
      or p->>'group_id' !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'))
    or jsonb_typeof(p->'revision') is distinct from 'number' or coalesce(p->>'revision','') !~ '^(0|[1-9][0-9]{0,9})$'
    or coalesce(p->>'actor','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or not(p ? 'floor') or (p->'floor'<>'null'::jsonb and (jsonb_typeof(p->'floor')<>'string' or p->>'floor' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
    or coalesce(p->>'from','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or coalesce(p->>'to','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'NT_MAPPING_INVALID'; end if;
  if (p->>'revision')::numeric>=2147483647 then raise exception 'NT_MAPPING_INVALID'; end if;
  begin
    history_floor := (p->>'floor')::date;
    date_from := (p->>'from')::date;
    date_to := (p->>'to')::date;
  exception when invalid_datetime_format or datetime_field_overflow then raise exception 'NT_MAPPING_INVALID'; end;
  if date_from < date '2019-01-01' or date_from>date_to or date_to-date_from>3660 then raise exception 'NT_MAPPING_INVALID'; end if;
  date_from := greatest(date_from,history_floor);
  actor := (p->>'actor')::uuid;
  target_group := (p->>'group_id')::uuid;
  expected := (p->>'revision')::integer;
  -- Serialize create/update CAS and the audit insert together, including missing-row races.
  perform pg_advisory_xact_lock(724810,1);
  perform pg_advisory_xact_lock(724812,1);
  if not exists (
    select 1 from public.nextrade_sales_invoices i
    join public.nextrade_invoice_evidence e on e.invoice_id=i.id and e.invoice_source_hash=i.source_hash
      and (e.company_id,e.source_business_id,e.source_key,e.invoice_number,e.invoice_date,e.customer,e.currency,e.subtotal,e.tax,e.total)
        = (i.company_id,i.source_business_id,i.source_key,i.invoice_number,i.invoice_date,i.customer,i.currency,i.subtotal,i.tax,i.total)
    cross join lateral jsonb_array_elements(coalesce(public.nextrade_cost_unit_projection(e)->'lines', e.lines)) l
    where i.company_id='NEXTRADE_BOOKS' and i.source_business_id='ab963999-2347-4d70-9c92-1795c39c6f21'::uuid
      and i.included=true and i.invoice_date>=date '2026-06-01'
      and i.status in ('DRAFT','POSTED','SENT','VIEWED','PAID','PARTIAL','PARTIALLY_PAID','OVERDUE','UNPAID','OPEN','APPROVED')
      and i.invoice_date between date_from and date_to
      and l->>'line_kind'='product'
      and btrim(split_part(replace(l->>'description',chr(13),''),chr(10),1))=p->>'product_code'
      and public.nextrade_cost_mapping_unit(l->>'unit')=p->>'unit'
      and l->'payroll' is distinct from 'true'::jsonb and l->'payroll_restricted' is distinct from 'true'::jsonb
      and l->'private' is distinct from 'true'::jsonb and lower(coalesce(l->>'category','')) not in ('payroll','salary','salaries','wages')
  ) then raise exception 'NT_MAPPING_EVIDENCE'; end if;
  if target_group is not null then
    perform 1 from public.pl_product_groups where id=target_group and active=true;
    if not found then raise exception 'NT_MAPPING_GROUP'; end if;
  end if;
  select * into existing from public.nextrade_cost_mappings where company_id='NEXTRADE_BOOKS'
    and product_code=p->>'product_code' and unit=p->>'unit' for update;
  if found then
    if existing.revision<>expected then raise exception 'NT_MAPPING_CONFLICT'; end if;
    previous := to_jsonb(existing);
    update public.nextrade_cost_mappings set group_id=target_group,revision=expected+1,updated_by=actor,updated_at=now()
      where company_id='NEXTRADE_BOOKS' and product_code=p->>'product_code' and unit=p->>'unit' returning * into saved;
  else
    if expected<>0 then raise exception 'NT_MAPPING_CONFLICT'; end if;
    insert into public.nextrade_cost_mappings(company_id,product_code,unit,group_id,revision,created_by,updated_by)
      values('NEXTRADE_BOOKS',p->>'product_code',p->>'unit',target_group,1,actor,actor) returning * into saved;
  end if;
  insert into public.nextrade_cost_mapping_events(company_id,product_code,unit,revision,actor_id,before_row,after_row)
    values('NEXTRADE_BOOKS',saved.product_code,saved.unit,saved.revision,actor,previous,to_jsonb(saved));
  return jsonb_build_object('row',to_jsonb(saved)-'created_by'-'updated_by');
end
$$;
revoke all on function public.hub_set_nextrade_cost_mapping(jsonb) from public,anon,authenticated;
grant execute on function public.hub_set_nextrade_cost_mapping(jsonb) to service_role;
commit;

-- Additive, manual review/apply only. No import, selection, journal, or KTC writes.
-- Prerequisite: sql/nextrade-sales-invoices.sql. Service callers enforce company
-- access and pass the authenticated actor/history floor, never browser values.
begin;

create table public.nextrade_invoice_evidence (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.nextrade_sales_invoices(id),
  company_id text not null check (company_id = 'NEXTRADE_BOOKS'),
  source_business_id uuid not null check (source_business_id = 'ab963999-2347-4d70-9c92-1795c39c6f21'::uuid),
  source_key text not null,
  invoice_revision integer not null check (invoice_revision > 0),
  invoice_source_hash text not null check (invoice_source_hash ~ '^[0-9a-f]{64}$'),
  invoice_number text not null,
  invoice_date date not null check (invoice_date >= date '2026-06-01'),
  customer text not null,
  currency text not null check (currency in ('USD','CAD','EUR')),
  subtotal numeric not null check (subtotal >= 0 and subtotal <= 10000000000 and subtotal = round(subtotal,2)),
  tax numeric not null check (tax >= 0 and tax <= 10000000000 and tax = round(tax,2)),
  total numeric not null check (total > 0 and total <= 10000000000 and total = round(total,2)),
  observed_url text not null check (length(observed_url) <= 2000),
  observed_at timestamptz,
  observed_date date not null,
  source_kind text not null check (source_kind in ('wave_rendered_text','wave_rendered_table')),
  header_origin text not null check (header_origin in ('observed_original','imported_invoice')),
  original_table jsonb,
  original_text text check (length(btrim(original_text)) between 1 and 200000),
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) between 1 and 500
    and octet_length(lines::text) <= 1000000),
  evidence_hash text not null check (evidence_hash ~ '^[0-9a-f]{64}$'),
  captured_by uuid not null,
  created_at timestamptz not null default now(),
  check (subtotal + tax = total),
  unique (invoice_id, invoice_source_hash)
);
alter table public.nextrade_invoice_evidence enable row level security;
revoke all on public.nextrade_invoice_evidence from public,anon,authenticated,service_role;
grant select,insert on public.nextrade_invoice_evidence to service_role;

create function public.hub_nt_evidence_has_number(source text, value numeric)
returns boolean language sql immutable security invoker set search_path='' as $$
  select exists(select from regexp_matches(replace(source,',',''), '([0-9]+(?:[.][0-9]+)?)', 'g') token
    where (token[1])::numeric = abs(value))
$$;
revoke all on function public.hub_nt_evidence_has_number(text,numeric) from public,anon,authenticated;
grant execute on function public.hub_nt_evidence_has_number(text,numeric) to service_role;

create function public.hub_guard_nextrade_invoice_evidence()
returns trigger language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare
  invoice public.nextrade_sales_invoices%rowtype;
  line jsonb;
  weight jsonb;
  original_row jsonb;
  provenance jsonb;
  qty numeric;
  price numeric;
  amount numeric;
  total_lines numeric := 0;
  position integer := 0;
  k text;
begin
  if tg_op <> 'INSERT' then raise exception 'NT_EVIDENCE_IMMUTABLE'; end if;
  -- Same order as importer/selection: serialize first, then lock the invoice.
  perform pg_advisory_xact_lock(724810,1);
  select * into invoice from public.nextrade_sales_invoices where id=new.invoice_id
    and company_id='NEXTRADE_BOOKS' and source_business_id='ab963999-2347-4d70-9c92-1795c39c6f21'::uuid for update;
  if not found or invoice.included is not true or invoice.invoice_date < date '2026-06-01'
    or invoice.status not in ('DRAFT','POSTED','SENT','VIEWED','PAID','PARTIAL','PARTIALLY_PAID','OVERDUE','UNPAID','OPEN','APPROVED') then
    raise exception 'NT_EVIDENCE_NOT_ELIGIBLE';
  end if;
  if new.invoice_revision is distinct from invoice.revision then raise exception 'NT_EVIDENCE_REVISION_CONFLICT'; end if;
  if (new.company_id,new.source_business_id,new.source_key,new.invoice_source_hash,new.invoice_number,new.invoice_date,
      new.customer,new.currency,new.subtotal,new.tax,new.total) is distinct from
     (invoice.company_id,invoice.source_business_id,invoice.source_key,invoice.source_hash,invoice.invoice_number,invoice.invoice_date,
      invoice.customer,invoice.currency,invoice.subtotal,invoice.tax,invoice.total) then
    raise exception 'NT_EVIDENCE_HEADER_MISMATCH';
  end if;
  if new.observed_url !~ '^https://(next|my)[.]waveapps[.]com/(business/)?ab963999-2347-4d70-9c92-1795c39c6f21/invoices?/[A-Za-z0-9_-]{1,160}(/view)?/?$'
    or new.observed_at > now() + interval '5 minutes' or new.observed_date > current_date then raise exception 'NT_EVIDENCE_INVALID_SOURCE'; end if;
  if jsonb_typeof(new.lines) is distinct from 'array' then raise exception 'NT_EVIDENCE_INVALID_LINES'; end if;
  if new.source_kind='wave_rendered_table' then
    if new.header_origin is distinct from 'imported_invoice' or new.original_text is not null
      or jsonb_typeof(new.original_table) is distinct from 'object'
      or new.original_table->>'invoice_number' is distinct from new.invoice_number
      or coalesce(new.original_table->>'wave_invoice_id','') !~ '^[A-Za-z0-9_-]{1,160}$'
      or new.observed_url !~ ('/invoices?/' || (new.original_table->>'wave_invoice_id') || '(/view)?/?$')
      or new.original_table->'columns' is distinct from '["description","quantity","unit_price","amount"]'::jsonb
      or jsonb_typeof(new.original_table->'rows') is distinct from 'array'
      or octet_length(new.original_table::text) > 1000000 then raise exception 'NT_EVIDENCE_SOURCE_REQUIRED'; end if;
    if jsonb_array_length(new.original_table->'rows') <> jsonb_array_length(new.lines) then raise exception 'NT_EVIDENCE_INVALID_LINES'; end if;
  elsif new.source_kind='wave_rendered_text' then
    if new.header_origin is distinct from 'observed_original' or new.original_table is not null or new.original_text is null
      or position(regexp_replace(btrim(new.invoice_number),'\s+',' ','g') in regexp_replace(new.original_text,'\s+',' ','g')) = 0
      or position(regexp_replace(btrim(new.customer),'\s+',' ','g') in regexp_replace(new.original_text,'\s+',' ','g')) = 0 then raise exception 'NT_EVIDENCE_SOURCE_REQUIRED'; end if;
  else raise exception 'NT_EVIDENCE_SOURCE_REQUIRED'; end if;
  for line in select value from jsonb_array_elements(new.lines) loop
    position := position + 1;
    if jsonb_typeof(line) is distinct from 'object' or line->>'position' is distinct from position::text
      or jsonb_typeof(line->'description') is distinct from 'string' or length(btrim(line->>'description')) not between 1 and 4000
      or jsonb_typeof(line->'source_text') is distinct from 'string' or length(btrim(line->>'source_text')) not between 1 and 10000
      or (new.source_kind='wave_rendered_text' and (position(line->>'source_text' in new.original_text) = 0
      or position(regexp_replace(btrim(line->>'description'),'\s+',' ','g') in regexp_replace(line->>'source_text','\s+',' ','g')) = 0)) then
      raise exception 'NT_EVIDENCE_LINE_SOURCE_REQUIRED';
    end if;
    foreach k in array array['quantity','unit_price','amount'] loop
      if not (line ? k) or (line->k <> 'null'::jsonb and (jsonb_typeof(line->k) not in ('number','string')
        or line->>k !~ '^-?[0-9]{1,11}([.][0-9]+)?$')) or (k='amount' and line->k='null'::jsonb) then
        raise exception 'NT_EVIDENCE_INVALID_NUMBER';
      end if;
      if line->k <> 'null'::jsonb and (abs((line->>k)::numeric) > 10000000000
        or round((line->>k)::numeric, case when k='amount' then 2 else 6 end) <> (line->>k)::numeric
        or (k <> 'amount' and (line->>k)::numeric < 0)
        or (new.source_kind='wave_rendered_text' and not public.hub_nt_evidence_has_number(line->>'source_text',(line->>k)::numeric))) then
        raise exception 'NT_EVIDENCE_INVALID_NUMBER';
      end if;
    end loop;
    qty := (line->>'quantity')::numeric;
    price := (line->>'unit_price')::numeric;
    amount := (line->>'amount')::numeric;
    if new.source_kind='wave_rendered_table' then
      original_row := new.original_table->'rows'->(position-1);
      if jsonb_typeof(original_row) is distinct from 'array' then raise exception 'NT_EVIDENCE_LINE_SOURCE_REQUIRED'; end if;
      if jsonb_array_length(original_row) <> 4 or original_row->>0 is distinct from line->>'description'
        or (original_row->>1)::numeric is distinct from qty or (original_row->>2)::numeric is distinct from price
        or (original_row->>3)::numeric is distinct from amount
        or (line->>'source_text')::jsonb is distinct from original_row then raise exception 'NT_EVIDENCE_LINE_SOURCE_REQUIRED'; end if;
    end if;
    if qty is not null and price is not null and round(qty*price,2) <> amount then
      raise exception 'NT_EVIDENCE_LINE_AMOUNT_MISMATCH';
    end if;
    if coalesce(line->>'line_kind','') not in ('product','service','other','unknown') then raise exception 'NT_EVIDENCE_INVALID_LINE_KIND'; end if;
    provenance := line->'unit_provenance';
    if jsonb_typeof(provenance) is distinct from 'object'
      or coalesce(provenance->>'kind','') not in ('source_document','user_confirmation') then raise exception 'NT_EVIDENCE_UNIT_UNDOCUMENTED'; end if;
    if provenance->>'kind'='user_confirmation' then
      if line->>'line_kind' <> 'product' or coalesce(jsonb_typeof(line->'unit'),'') <> 'string'
        or length(btrim(line->>'unit')) not between 1 and 40 or line->>'unit_evidence' is not null
        or coalesce(provenance->>'actor_id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        or coalesce(provenance->>'confirmed_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or coalesce(jsonb_typeof(provenance->'statement'),'') <> 'string' or length(btrim(provenance->>'statement')) not between 1 and 4000
        or coalesce(jsonb_typeof(provenance->'reference'),'') <> 'string' or length(btrim(provenance->>'reference')) not between 1 and 500 then
        raise exception 'NT_EVIDENCE_UNIT_UNDOCUMENTED'; end if;
      if (provenance->>'confirmed_date')::date > current_date then raise exception 'NT_EVIDENCE_UNIT_UNDOCUMENTED'; end if;
    elsif line->>'unit' is not null then
      if jsonb_typeof(line->'unit') <> 'string' or length(btrim(line->>'unit')) not between 1 and 40
        or coalesce(jsonb_typeof(line->'unit_evidence'),'') <> 'string' or length(btrim(line->>'unit_evidence')) not between 1 and 10000
        or position(line->>'unit_evidence' in line->>'source_text') = 0
        or position(lower(line->>'unit') in lower(line->>'unit_evidence')) = 0 then raise exception 'NT_EVIDENCE_UNIT_UNDOCUMENTED'; end if;
    elsif line->>'unit_evidence' is not null then raise exception 'NT_EVIDENCE_UNIT_UNDOCUMENTED'; end if;
    weight := line->'weight';
    if weight is not null and weight <> 'null'::jsonb then
      if jsonb_typeof(weight) <> 'object' or coalesce(weight->>'scope','') not in ('line_total','per_unit')
        or coalesce(jsonb_typeof(weight->'unit'),'') <> 'string' or length(btrim(weight->>'unit')) not between 1 and 40
        or coalesce(jsonb_typeof(weight->'evidence'),'') <> 'string' or length(btrim(weight->>'evidence')) not between 1 and 10000
        or position(weight->>'evidence' in line->>'source_text') = 0
        or position(lower(weight->>'unit') in lower(weight->>'evidence')) = 0
        or coalesce(weight->>'value','') !~ '^[0-9]{1,11}([.][0-9]+)?$' then raise exception 'NT_EVIDENCE_WEIGHT_UNDOCUMENTED'; end if;
      if (weight->>'value')::numeric <= 0 or (weight->>'value')::numeric > 10000000000
        or round((weight->>'value')::numeric,6) <> (weight->>'value')::numeric
        or not public.hub_nt_evidence_has_number(weight->>'evidence',(weight->>'value')::numeric) then raise exception 'NT_EVIDENCE_WEIGHT_UNDOCUMENTED'; end if;
    end if;
    total_lines := total_lines + amount;
  end loop;
  if total_lines <> new.subtotal then raise exception 'NT_EVIDENCE_SUBTOTAL_MISMATCH'; end if;
  -- Observation time/actor are audit metadata, not retry identity. Never replace
  -- the first original capture just because a retry has a later timestamp.
  new.evidence_hash := encode(sha256(convert_to(jsonb_build_object('source_key',new.source_key,
    'invoice_number',new.invoice_number,'invoice_date',new.invoice_date,'customer',new.customer,'currency',new.currency,
    'subtotal',new.subtotal,'tax',new.tax,'total',new.total,'observed_url',new.observed_url,
    'source_kind',new.source_kind,'header_origin',new.header_origin,'original_table',new.original_table,
    'original_text',new.original_text,'lines',new.lines)::text,'UTF8')),'hex');
  new.created_at := now();
  return new;
end
$$;
revoke all on function public.hub_guard_nextrade_invoice_evidence() from public,anon,authenticated;
create trigger nextrade_invoice_evidence_insert before insert on public.nextrade_invoice_evidence
  for each row execute function public.hub_guard_nextrade_invoice_evidence();
create trigger nextrade_invoice_evidence_immutable before update or delete or truncate on public.nextrade_invoice_evidence
  for each statement execute function public.hub_guard_nextrade_invoice_evidence();

create function public.hub_record_nextrade_invoice_evidence(p jsonb)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare
  incoming public.nextrade_invoice_evidence%rowtype;
  saved public.nextrade_invoice_evidence%rowtype;
  invoice public.nextrade_sales_invoices%rowtype;
  history_floor date;
begin
  if coalesce(p->>'actor','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or not (p ? 'floor') or (p->'floor' <> 'null'::jsonb and
      (jsonb_typeof(p->'floor') <> 'string' or p->>'floor' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')) then
    raise exception 'NT_EVIDENCE_INVALID_REQUEST';
  end if;
  history_floor := greatest(date '2026-06-01',(p->>'floor')::date);
  incoming := jsonb_populate_record(null::public.nextrade_invoice_evidence,p);
  incoming.captured_by := (p->>'actor')::uuid;
  perform pg_advisory_xact_lock(724810,1);
  select * into invoice from public.nextrade_sales_invoices where id=incoming.invoice_id
    and company_id='NEXTRADE_BOOKS' and source_business_id='ab963999-2347-4d70-9c92-1795c39c6f21'::uuid for update;
  if not found or invoice.included is not true or invoice.invoice_date < history_floor then raise exception 'NT_EVIDENCE_NOT_ELIGIBLE'; end if;
  if invoice.revision is distinct from incoming.invoice_revision then raise exception 'NT_EVIDENCE_REVISION_CONFLICT'; end if;
  -- INSERT validation runs even for a retry. A changed invoice or exclusion may
  -- never be bypassed by returning an old successful evidence record.
  insert into public.nextrade_invoice_evidence
    (invoice_id,company_id,source_business_id,source_key,invoice_revision,invoice_source_hash,invoice_number,invoice_date,
     customer,currency,subtotal,tax,total,observed_url,observed_at,observed_date,source_kind,header_origin,original_table,original_text,lines,captured_by)
  values (incoming.invoice_id,incoming.company_id,incoming.source_business_id,incoming.source_key,incoming.invoice_revision,
    incoming.invoice_source_hash,incoming.invoice_number,incoming.invoice_date,incoming.customer,incoming.currency,
    incoming.subtotal,incoming.tax,incoming.total,incoming.observed_url,incoming.observed_at,incoming.observed_date,
    incoming.source_kind,incoming.header_origin,incoming.original_table,incoming.original_text,incoming.lines,incoming.captured_by)
  on conflict (invoice_id,invoice_source_hash) do nothing returning * into saved;
  if found then return jsonb_build_object('changed',true,'row',to_jsonb(saved)); end if;
  select * into saved from public.nextrade_invoice_evidence where invoice_id=incoming.invoice_id and invoice_source_hash=incoming.invoice_source_hash;
  if (saved.source_key,saved.invoice_number,saved.invoice_date,saved.customer,saved.currency,saved.subtotal,saved.tax,saved.total,
      saved.observed_url,saved.source_kind,saved.header_origin,saved.original_table,saved.original_text,saved.lines) is distinct from
     (incoming.source_key,incoming.invoice_number,incoming.invoice_date,incoming.customer,incoming.currency,incoming.subtotal,incoming.tax,incoming.total,
      incoming.observed_url,incoming.source_kind,incoming.header_origin,incoming.original_table,incoming.original_text,incoming.lines) then raise exception 'NT_EVIDENCE_CONFLICT'; end if;
  return jsonb_build_object('changed',false,'row',to_jsonb(saved));
end
$$;
revoke all on function public.hub_record_nextrade_invoice_evidence(jsonb) from public,anon,authenticated;
grant execute on function public.hub_record_nextrade_invoice_evidence(jsonb) to service_role;

commit;

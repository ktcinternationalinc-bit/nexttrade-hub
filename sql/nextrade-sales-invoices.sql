-- Dedicated NextTrade own-books import. Apply manually after review; no source/KTC tables are modified.
begin;

create table if not exists public.nextrade_sales_invoices (
  id uuid primary key default gen_random_uuid(),
  company_id text not null default 'NEXTRADE_BOOKS' check (company_id = 'NEXTRADE_BOOKS'),
  source_key text not null unique check (length(source_key) between 51 and 400
    and source_key like 'wave:ab963999-2347-4d70-9c92-1795c39c6f21:invoice:%'),
  invoice_number text not null check (length(btrim(invoice_number)) between 1 and 160),
  invoice_date date not null,
  customer text not null check (length(btrim(customer)) between 1 and 500),
  currency text not null check (currency in ('USD','CAD','EUR')),
  status text not null check (status ~ '^[A-Z_]{1,40}$'),
  subtotal numeric(16,2) not null check (abs(subtotal) <= 10000000000),
  tax numeric(16,2) not null check (abs(tax) <= 10000000000),
  total numeric(16,2) not null check (abs(total) <= 10000000000),
  line_items jsonb not null check (jsonb_typeof(line_items) = 'array' and jsonb_array_length(line_items) <= 500),
  source_business_id uuid not null check (source_business_id = 'ab963999-2347-4d70-9c92-1795c39c6f21'::uuid),
  source_file text not null check (length(btrim(source_file)) between 1 and 255),
  source_hash text not null check (source_hash ~ '^[0-9a-f]{64}$'),
  included boolean not null default false,
  revision integer not null default 1 check (revision > 0),
  created_by uuid not null,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (subtotal + tax = total),
  check (not included or (invoice_date >= date '2026-06-01' and total > 0 and subtotal >= 0 and tax >= 0
    and status in ('DRAFT','POSTED','SENT','VIEWED','PAID','PARTIAL','PARTIALLY_PAID','OVERDUE','UNPAID','OPEN','APPROVED')))
);
create unique index if not exists nextrade_sales_invoice_number_unique on public.nextrade_sales_invoices
  (source_business_id, lower(regexp_replace(btrim(invoice_number), '\s+', ' ', 'g')));
create index if not exists nextrade_sales_invoices_period on public.nextrade_sales_invoices
  (company_id, invoice_date desc, id);
create index if not exists nextrade_sales_invoices_selected on public.nextrade_sales_invoices
  (company_id, invoice_date, currency) where included;

create table if not exists public.nextrade_sales_invoice_events (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.nextrade_sales_invoices(id),
  revision integer not null check (revision > 0),
  actor_id uuid not null,
  action text not null check (action in ('import','reimport','selection')),
  before_row jsonb,
  after_row jsonb not null,
  created_at timestamptz not null default now(),
  unique (invoice_id, revision)
);
alter table public.nextrade_sales_invoices enable row level security;
alter table public.nextrade_sales_invoice_events enable row level security;
revoke all on public.nextrade_sales_invoices,public.nextrade_sales_invoice_events from public,anon,authenticated,service_role;
grant select,insert,update on public.nextrade_sales_invoices to service_role;
grant select,insert on public.nextrade_sales_invoice_events to service_role;

create or replace function public.hub_import_nextrade_sales_invoices(p jsonb)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare
  actor uuid;
  history_floor date;
  item jsonb;
  items jsonb := p->'invoices';
  incoming public.nextrade_sales_invoices%rowtype;
  existing public.nextrade_sales_invoices%rowtype;
  saved public.nextrade_sales_invoices%rowtype;
  before_value jsonb;
  event_action text;
  inserted_count integer := 0;
  updated_count integer := 0;
  unchanged_count integer := 0;
  line_count integer := 0;
  saved_rows jsonb := '[]'::jsonb;
begin
  if p->>'source_business_id' is distinct from 'ab963999-2347-4d70-9c92-1795c39c6f21'
    or lower(btrim(coalesce(p->>'confirmed_company_name',''))) <> 'nextrade llc' then
    raise exception 'NT_INVOICE_WRONG_SOURCE';
  end if;
  if coalesce(p->>'actor','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or coalesce(jsonb_typeof(items),'') <> 'array' then raise exception 'NT_INVOICE_INVALID_IMPORT'; end if;
  actor := (p->>'actor')::uuid;
  if not (p ? 'floor') or (p->'floor' <> 'null'::jsonb and
    (jsonb_typeof(p->'floor') <> 'string' or p->>'floor' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')) then
    raise exception 'NT_INVOICE_INVALID_IMPORT';
  end if;
  history_floor := (p->>'floor')::date;
  if jsonb_array_length(items) < 1 or jsonb_array_length(items) > 1000 or octet_length(items::text) > 3000000 then
    raise exception 'NT_INVOICE_INVALID_IMPORT';
  end if;
  if exists (select from jsonb_array_elements(items) x group by x->>'source_key' having count(*) > 1) then
    raise exception 'NT_INVOICE_INVALID_IMPORT';
  end if;
  -- A dedicated transaction lock serializes imports with selection; row locks also
  -- protect existing rows. Raising on any conflict rolls back the whole batch and audit.
  perform pg_advisory_xact_lock(724810, 1);
  for item in select value from jsonb_array_elements(items) order by value->>'source_key' loop
    if coalesce(jsonb_typeof(item),'') <> 'object'
      or item->>'source_business_id' is distinct from 'ab963999-2347-4d70-9c92-1795c39c6f21'
      or coalesce(item->>'source_key','') not like 'wave:ab963999-2347-4d70-9c92-1795c39c6f21:invoice:%'
      or length(coalesce(item->>'source_key','')) not between 51 and 400
      or length(btrim(coalesce(item->>'invoice_number',''))) not between 1 and 160
      or length(btrim(coalesce(item->>'customer',''))) not between 1 and 500
      or length(btrim(coalesce(item->>'source_file',''))) not between 1 and 255
      or coalesce(item->>'currency','') not in ('USD','CAD','EUR')
      or coalesce(item->>'status','') !~ '^[A-Z_]{1,40}$'
      or coalesce(item->>'source_hash','') !~ '^[0-9a-f]{64}$'
      or coalesce(item->>'invoice_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(jsonb_typeof(item->'subtotal'),'') <> 'number'
      or coalesce(jsonb_typeof(item->'tax'),'') <> 'number'
      or coalesce(jsonb_typeof(item->'total'),'') <> 'number'
      or coalesce(jsonb_typeof(item->'line_items'),'') <> 'array' then
      raise exception 'NT_INVOICE_INVALID_IMPORT';
    end if;
    if jsonb_array_length(item->'line_items') > 500 or exists
      (select from jsonb_array_elements(item->'line_items') l where jsonb_typeof(l) <> 'object') then
      raise exception 'NT_INVOICE_INVALID_IMPORT';
    end if;
    line_count := line_count + jsonb_array_length(item->'line_items');
    if line_count > 10000 or exists (select from unnest(array['subtotal','tax','total']) k
      where abs((item->>k)::numeric) > 10000000000 or round((item->>k)::numeric,2) <> (item->>k)::numeric)
      or (item->>'subtotal')::numeric + (item->>'tax')::numeric <> (item->>'total')::numeric then
      raise exception 'NT_INVOICE_INVALID_IMPORT';
    end if;
    incoming := jsonb_populate_record(null::public.nextrade_sales_invoices, item);
    if incoming.invoice_date < history_floor then raise exception 'NT_INVOICE_HISTORY_WINDOW'; end if;
    select * into existing from public.nextrade_sales_invoices where source_key=incoming.source_key for update;
    if found then
      if existing.invoice_date < history_floor then raise exception 'NT_INVOICE_NOT_FOUND'; end if;
      if (existing.invoice_number, existing.invoice_date, existing.customer, existing.currency, existing.status,
          existing.subtotal, existing.tax, existing.total, existing.source_hash)
        is not distinct from
         (incoming.invoice_number, incoming.invoice_date, incoming.customer, incoming.currency, incoming.status,
          incoming.subtotal, incoming.tax, incoming.total, incoming.source_hash) then
        unchanged_count := unchanged_count + 1;
        saved := existing;
        saved_rows := saved_rows || jsonb_build_array(jsonb_build_object('id',saved.id,'source_key',saved.source_key,'revision',saved.revision,'included',saved.included));
        continue;
      end if;
      if exists(select from jsonb_array_elements(existing.line_items) l where l->>'source_format'='invoice_csv')
        and exists(select from jsonb_array_elements(incoming.line_items) l where l->>'source_format'='wave_accounting_journal') then
        raise exception 'NT_INVOICE_FORMAT_CONFLICT';
      end if;
      if existing.included then raise exception 'NT_INVOICE_SELECTION_CONFLICT'; end if;
      before_value := to_jsonb(existing);
      update public.nextrade_sales_invoices set
        invoice_number=incoming.invoice_number,invoice_date=incoming.invoice_date,customer=incoming.customer,
        currency=incoming.currency,status=incoming.status,subtotal=incoming.subtotal,tax=incoming.tax,total=incoming.total,
        line_items=incoming.line_items,source_file=incoming.source_file,source_hash=incoming.source_hash,
        revision=existing.revision+1,updated_by=actor,updated_at=now()
        where id=existing.id returning * into saved;
      updated_count := updated_count + 1;
      event_action := 'reimport';
    else
      before_value := null;
      insert into public.nextrade_sales_invoices
        (source_key,invoice_number,invoice_date,customer,currency,status,subtotal,tax,total,line_items,
         source_business_id,source_file,source_hash,created_by,updated_by)
      values (incoming.source_key,incoming.invoice_number,incoming.invoice_date,incoming.customer,incoming.currency,
        incoming.status,incoming.subtotal,incoming.tax,incoming.total,incoming.line_items,
        incoming.source_business_id,incoming.source_file,incoming.source_hash,actor,actor) returning * into saved;
      inserted_count := inserted_count + 1;
      event_action := 'import';
    end if;
    insert into public.nextrade_sales_invoice_events(invoice_id,revision,actor_id,action,before_row,after_row)
      values(saved.id,saved.revision,actor,event_action,before_value,to_jsonb(saved));
    saved_rows := saved_rows || jsonb_build_array(jsonb_build_object('id',saved.id,'source_key',saved.source_key,'revision',saved.revision,'included',saved.included));
  end loop;
  return jsonb_build_object('inserted',inserted_count,'updated',updated_count,'unchanged',unchanged_count,'rows',saved_rows);
end
$$;
revoke all on function public.hub_import_nextrade_sales_invoices(jsonb) from public,anon,authenticated;
grant execute on function public.hub_import_nextrade_sales_invoices(jsonb) to service_role;

create or replace function public.hub_select_nextrade_sales_invoice(p jsonb)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare
  actor uuid;
  history_floor date;
  expected_revision integer;
  selected boolean;
  existing public.nextrade_sales_invoices%rowtype;
  saved public.nextrade_sales_invoices%rowtype;
begin
  if coalesce(p->>'actor','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or coalesce(p->>'id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or coalesce(jsonb_typeof(p->'included'),'') <> 'boolean'
    or coalesce(p->>'revision','') !~ '^[1-9][0-9]{0,9}$'
    or (p->>'revision')::numeric >= 2147483647 then raise exception 'NT_INVOICE_INVALID_SELECTION'; end if;
  actor := (p->>'actor')::uuid;
  if not (p ? 'floor') or (p->'floor' <> 'null'::jsonb and
    (jsonb_typeof(p->'floor') <> 'string' or p->>'floor' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')) then
    raise exception 'NT_INVOICE_INVALID_SELECTION';
  end if;
  history_floor := (p->>'floor')::date;
  expected_revision := (p->>'revision')::integer;
  selected := (p->>'included')::boolean;
  perform pg_advisory_xact_lock(724810, 1);
  select * into existing from public.nextrade_sales_invoices where id=(p->>'id')::uuid
    and company_id='NEXTRADE_BOOKS' and source_business_id='ab963999-2347-4d70-9c92-1795c39c6f21'::uuid for update;
  if not found then raise exception 'NT_INVOICE_NOT_FOUND'; end if;
  if existing.invoice_date < history_floor then raise exception 'NT_INVOICE_NOT_FOUND'; end if;
  if existing.revision <> expected_revision then raise exception 'NT_INVOICE_REVISION_CONFLICT'; end if;
  if selected and (existing.invoice_date < date '2026-06-01' or existing.total <= 0 or existing.subtotal < 0 or existing.tax < 0
    or existing.status not in ('DRAFT','POSTED','SENT','VIEWED','PAID','PARTIAL','PARTIALLY_PAID','OVERDUE','UNPAID','OPEN','APPROVED')) then
    raise exception 'NT_INVOICE_NOT_ELIGIBLE';
  end if;
  if existing.included=selected then return jsonb_build_object('row',to_jsonb(existing),'changed',false); end if;
  update public.nextrade_sales_invoices set included=selected,revision=existing.revision+1,updated_by=actor,updated_at=now()
    where id=existing.id returning * into saved;
  insert into public.nextrade_sales_invoice_events(invoice_id,revision,actor_id,action,before_row,after_row)
    values(saved.id,saved.revision,actor,'selection',to_jsonb(existing),to_jsonb(saved));
  return jsonb_build_object('row',to_jsonb(saved),'changed',true);
end
$$;
revoke all on function public.hub_select_nextrade_sales_invoice(jsonb) from public,anon,authenticated;
grant execute on function public.hub_select_nextrade_sales_invoice(jsonb) to service_role;

commit;

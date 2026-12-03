-- Reviewed inbound trucking: immutable, complete replacement sets per bill LINE.
-- No source accounting rows or warehouse evidence are written by this migration/RPC.
create table if not exists public.pnl_inbound_cost_versions (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.vendor_bills(id),
  bill_line_id uuid not null references public.vendor_bill_lines(id),
  revision integer not null check (revision >= 1),
  source text not null check (source in ('nextrade-live', 'nextrade-staging')),
  bill_snapshot jsonb not null check (jsonb_typeof(bill_snapshot) = 'object'),
  source_hash text not null check (length(source_hash) > 0),
  source_total_cents bigint not null check (source_total_cents between 0 and 9007199254740991),
  actor_id uuid not null,
  reason text not null check (length(btrim(reason)) between 5 and 1000),
  created_at timestamptz not null default now(),
  unique (bill_line_id, revision)
);
create index if not exists pnl_inbound_cost_versions_latest
  on public.pnl_inbound_cost_versions (bill_line_id, revision desc);

create table if not exists public.pnl_inbound_cost_parts (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.pnl_inbound_cost_versions(id),
  receipt_id text not null check (length(btrim(receipt_id)) > 0),
  receipt_version integer not null check (receipt_version >= 1),
  receipt_hash text not null check (length(btrim(receipt_hash)) > 0),
  receipt_basis jsonb not null check (jsonb_typeof(receipt_basis) = 'object'),
  amount_cents bigint not null check (amount_cents between 0 and 9007199254740991),
  covered_weight_lb numeric(18,6) not null
    check (covered_weight_lb > 0 and covered_weight_lb < 'Infinity'::numeric),
  coverage_kind text not null check (coverage_kind in ('full_receipt', 'partial_weight')),
  unique (version_id, receipt_id)
);
create index if not exists pnl_inbound_cost_parts_receipt
  on public.pnl_inbound_cost_parts (receipt_id, version_id);

create or replace function public.hub_pnl_inbound_refuse_change() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'INBOUND_FORBIDDEN: IMMUTABLE_HISTORY % on %', tg_op, tg_table_name;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['pnl_inbound_cost_versions', 'pnl_inbound_cost_parts'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_no_change', t);
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.hub_pnl_inbound_refuse_change()', t || '_no_change', t);
    execute format('drop trigger if exists %I on public.%I', t || '_no_truncate', t);
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.hub_pnl_inbound_refuse_change()', t || '_no_truncate', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert on public.%I to service_role', t);
  end loop;
end;
$$;

create or replace function public.hub_pnl_inbound_bill_snapshot(b jsonb, l jsonb) returns jsonb
language sql immutable security invoker set search_path = '' as $$
  -- JS Number normalization is only for snapshot identity, never monetary math.
  select jsonb_build_object(
    'bill_id', coalesce(b->>'id', ''),
    'bill_date', coalesce(b->>'bill_date', ''),
    'wave_business_id', coalesce(b->>'wave_business_id', ''),
    'vendor_name', coalesce(b->>'vendor_name', ''),
    'bill_number', coalesce(b->>'bill_number', ''),
    'bill_type', coalesce(b->>'bill_type', ''),
    'shipment_direction', coalesce(b->>'shipment_direction', ''),
    'release_number', coalesce(b->>'release_number', ''),
    'record_status', coalesce(b->>'record_status', ''),
    'currency', coalesce(b->>'currency', ''),
    'disputed', coalesce(b->'disputed' = 'true'::jsonb, false),
    'line_id', coalesce(l->>'id', ''),
    'line_kind', coalesce(l->>'line_kind', ''),
    'description', coalesce(l->>'description', ''),
    'qty', case when abs(nullif(l->>'qty', '')::double precision) < 'Infinity'::double precision
                then nullif(l->>'qty', '')::double precision end,
    'unit', coalesce(l->>'unit', ''),
    'amount', case when abs(nullif(l->>'amount', '')::double precision) < 'Infinity'::double precision
                   then nullif(l->>'amount', '')::double precision end,
    'cost_amount', case when abs(nullif(l->>'cost_amount', '')::double precision) < 'Infinity'::double precision
                        then nullif(l->>'cost_amount', '')::double precision end
  );
$$;

create or replace function public.hub_pnl_inbound_receipt_basis(d jsonb) returns jsonb
language plpgsql immutable security invoker set search_path = '' as $$
declare
  x jsonb;
  v_id text;
  v_weight numeric;
  v_logs jsonb := '[]'::jsonb;
  v_ids text[] := '{}';
  -- ECMAScript trim whitespace; identifiers are rejected, never silently trimmed.
  v_space constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
begin
  if jsonb_typeof(d) is distinct from 'object'
     or d->>'state' is distinct from 'present'
     or d->'read_complete' is distinct from 'true'::jsonb
     or coalesce(d->'is_draf' not in ('false'::jsonb, '0'::jsonb, '"0"'::jsonb), true)
     or coalesce(jsonb_typeof(d->'id') not in ('string', 'number'), true)
     or jsonb_typeof(d->'source') is distinct from 'string'
     or jsonb_typeof(d->'logs') is distinct from 'array' then
    raise exception 'INBOUND_RECEIPT_INVALID: IDENTITY_OR_READINESS';
  end if;
  foreach v_id in array array[d->>'id', d->>'source'] loop
    if coalesce(length(v_id), 0) not between 1 and 120
       or v_id <> btrim(v_id, v_space) or v_id ~ U&'[\0001-\001F]' then
      raise exception 'INBOUND_RECEIPT_INVALID: IDENTITY';
    end if;
  end loop;
  if jsonb_array_length(d->'logs') = 0 then
    raise exception 'INBOUND_RECEIPT_INVALID: EMPTY_LOGS';
  end if;
  if d ? 'log_count' and d->'log_count' <> 'null'::jsonb then
    if coalesce(jsonb_typeof(d->'log_count') not in ('number', 'string'), true) then
      raise exception 'INBOUND_RECEIPT_INVALID: LOG_COUNT';
    end if;
    if (d->>'log_count')::numeric <> jsonb_array_length(d->'logs') then
      raise exception 'INBOUND_RECEIPT_INVALID: LOG_COUNT';
    end if;
  end if;
  for x in select value from jsonb_array_elements(d->'logs') loop
    v_id := x->>'id';
    if jsonb_typeof(x) is distinct from 'object'
       or coalesce(jsonb_typeof(x->'id') not in ('string', 'number'), true)
       or coalesce(length(v_id), 0) not between 1 and 120
       or v_id <> btrim(v_id, v_space) or v_id ~ U&'[\0001-\001F]' or v_id = any(v_ids)
       or coalesce(jsonb_typeof(x->'weight') not in ('string', 'number'), true)
       or coalesce(btrim(x->>'weight', v_space), '') !~ '^([0-9]+|[0-9]{1,3}(,[0-9]{3})+)(\.[0-9]{1,6})?$' then
      raise exception 'INBOUND_RECEIPT_INVALID: LOG_ID_OR_WEIGHT';
    end if;
    v_weight := replace(btrim(x->>'weight', v_space), ',', '')::numeric;
    if v_weight <= 0 or v_weight * 1000000 > 9007199254740991
       or round(v_weight::double precision * 1000000) > 9007199254740991::double precision then
      raise exception 'INBOUND_RECEIPT_INVALID: LOG_WEIGHT';
    end if;
    v_ids := array_append(v_ids, v_id);
    v_logs := v_logs || jsonb_build_array(jsonb_build_object('id', v_id, 'weight', v_weight));
  end loop;
  return jsonb_build_object(
    'source', d->>'source', 'receipt_id', d->>'id',
    'warehouse_id', coalesce(d#>>'{warehouse,id}', ''),
    'warehouse_name', coalesce(d#>>'{warehouse,name}', ''),
    'is_draf', false,
    'logs', (select jsonb_agg(value order by (value->>'id') collate "C") from jsonb_array_elements(v_logs))
  );
exception when data_exception then
  raise exception 'INBOUND_RECEIPT_INVALID: MALFORMED_DATA';
end;
$$;

create or replace function public.hub_save_pnl_inbound_cost_mapping(p jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_line_id uuid;
  v_bill_id uuid;
  v_actor uuid;
  v_role text;
  v_payroll boolean;
  v_floor date;
  v_date date;
  v_revision integer;
  v_source text;
  v_bill jsonb;
  v_line jsonb;
  v_snapshot jsonb;
  v_previous public.pnl_inbound_cost_versions%rowtype;
  v_saved public.pnl_inbound_cost_versions%rowtype;
  v_receipt public.wc_receipt_versions%rowtype;
  v_amount numeric;
  v_cents bigint;
  v_sum numeric := 0;
  v_weight numeric;
  v_total_weight numeric;
  v_other_weight numeric;
  v_basis jsonb;
  v_parts jsonb := '[]'::jsonb;
  v_ids text[] := '{}';
  v_receipt_id text;
  v_part jsonb;
  v_space constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
begin
  if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text) > 131072
     or jsonb_typeof(p->'bill_line_id') is distinct from 'string'
     or jsonb_typeof(p->'actor') is distinct from 'string'
     or jsonb_typeof(p->'revision') is distinct from 'number'
     or jsonb_typeof(p->'source') is distinct from 'string'
     or coalesce(p->>'source' not in ('nextrade-live', 'nextrade-staging'), true)
     or jsonb_typeof(p->'bill_snapshot') is distinct from 'object'
     or jsonb_typeof(p->'parts') is distinct from 'array'
     or not (p ? 'floor')
     or coalesce(jsonb_typeof(p->'floor') not in ('string', 'null'), true)
     or jsonb_typeof(p->'reason') is distinct from 'string'
     or length(btrim(p->>'reason')) < 5 or length(p->>'reason') > 1000 then
    raise exception 'INBOUND_INVALID: REQUEST';
  end if;
  if jsonb_array_length(p->'parts') > 500
     or (p->>'revision')::numeric not between 0 and 2147483646
     or (p->>'revision')::numeric <> trunc((p->>'revision')::numeric) then
    raise exception 'INBOUND_INVALID: PART_COUNT_OR_REVISION';
  end if;
  v_line_id := (p->>'bill_line_id')::uuid;
  v_actor := (p->>'actor')::uuid;
  v_revision := (p->>'revision')::numeric::integer;
  v_source := p->>'source';
  if p->'floor' <> 'null'::jsonb then
    if p->>'floor' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'INBOUND_INVALID: FLOOR';
    end if;
    v_floor := (p->>'floor')::date;
  end if;

  -- A single global lock protects cross-line capacity. Old transaction snapshots
  -- cannot safely reuse capacity after waiting for another writer.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'INBOUND_INVALID: READ_COMMITTED_REQUIRED';
  end if;
  perform pg_advisory_xact_lock(20261203, 133221);
  select l.bill_id into v_bill_id from public.vendor_bill_lines l where l.id = v_line_id;
  if not found then raise exception 'INBOUND_NOT_FOUND: BILL_LINE'; end if;
  select to_jsonb(b) into v_bill from public.vendor_bills b where b.id = v_bill_id for update;
  if not found then raise exception 'INBOUND_NOT_FOUND: BILL'; end if;
  select to_jsonb(l) into v_line from public.vendor_bill_lines l where l.id = v_line_id for update;
  if not found then raise exception 'INBOUND_NOT_FOUND: BILL_LINE'; end if;
  if (v_line->>'bill_id')::uuid <> v_bill_id then
    raise exception 'INBOUND_SOURCE_CHANGED: LINE_MOVED';
  end if;

  -- Always call the installed payroll guard, even for a superadmin. Missing or
  -- inaccessible prerequisites must not silently classify a bill as non-payroll.
  begin
    select u.role into v_role from public.users u where u.id = v_actor;
    if not found or v_role is null then raise exception 'INBOUND_FORBIDDEN: ACTOR'; end if;
    execute 'select hub_private.bill_is_payroll($1)' into v_payroll using v_bill_id;
  exception when undefined_table or undefined_column or undefined_function or invalid_schema_name or insufficient_privilege then
    raise exception 'INBOUND_FORBIDDEN: PAYROLL_PREREQUISITE';
  end;
  if v_payroll is null or (v_payroll and v_role <> 'super_admin') then
    raise exception 'INBOUND_FORBIDDEN: PAYROLL';
  end if;
  if coalesce(v_bill->>'bill_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'INBOUND_BILL: DATE_REQUIRED';
  end if;
  v_date := (v_bill->>'bill_date')::date;
  if v_floor is not null and v_date < v_floor then
    raise exception 'INBOUND_FORBIDDEN: DATE_FLOOR';
  end if;

  select * into v_previous from public.pnl_inbound_cost_versions
    where bill_line_id = v_line_id order by revision desc limit 1;
  if coalesce(v_previous.revision, 0) <> v_revision then
    raise exception 'INBOUND_CONFLICT: REVISION';
  end if;
  if v_previous.id is not null and v_previous.source <> v_source
     and exists (select 1 from public.pnl_inbound_cost_parts where version_id = v_previous.id) then
    raise exception 'INBOUND_SOURCE_CHANGED: RETIRE_BEFORE_SOURCE_SWITCH';
  end if;

  if jsonb_array_length(p->'parts') = 0 then
    if v_previous.id is null then raise exception 'INBOUND_NOT_FOUND: MAPPING_TO_RETIRE'; end if;
    v_snapshot := v_previous.bill_snapshot;
    v_cents := v_previous.source_total_cents;
  else
    if (v_bill->>'wave_business_id' is not null and v_bill->>'wave_business_id' <> 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk')
       or v_bill->>'record_status' is distinct from 'active'
       or coalesce((v_bill->>'disputed')::boolean, false)
       or v_bill->>'currency' is distinct from 'USD'
       or v_line->>'line_kind' is distinct from 'charge' then
      raise exception 'INBOUND_BILL: INELIGIBLE';
    end if;
    v_amount := coalesce((v_line->>'cost_amount')::numeric, (v_line->>'amount')::numeric);
    if v_amount is null or v_amount < 0 or v_amount >= 'Infinity'::numeric
       or round(v_amount * 100) > 9007199254740991 then
      raise exception 'INBOUND_BILL: INVALID_AMOUNT';
    end if;
    v_cents := round(v_amount * 100)::bigint;
    v_snapshot := public.hub_pnl_inbound_bill_snapshot(v_bill, v_line);
    if p->'bill_snapshot' <> v_snapshot then
      raise exception 'INBOUND_SOURCE_CHANGED: BILL_SNAPSHOT';
    end if;
  end if;

  for v_part in select value from jsonb_array_elements(p->'parts') loop
    if jsonb_typeof(v_part) is distinct from 'object'
       or jsonb_typeof(v_part->'receipt_id') is distinct from 'string'
       or coalesce(length(v_part->>'receipt_id'), 0) not between 1 and 120
       or v_part->>'receipt_id' <> btrim(v_part->>'receipt_id', v_space)
       or v_part->>'receipt_id' ~ U&'[\0001-\001F]'
       or jsonb_typeof(v_part->'receipt_hash') is distinct from 'string'
       or coalesce(length(v_part->>'receipt_hash'), 0) not between 1 and 120
       or v_part->>'receipt_hash' <> btrim(v_part->>'receipt_hash', v_space)
       or v_part->>'receipt_hash' ~ U&'[\0001-\001F]'
       or jsonb_typeof(v_part->'receipt_version') is distinct from 'number'
       or jsonb_typeof(v_part->'amount_cents') is distinct from 'number'
       or coalesce(jsonb_typeof(v_part->'covered_weight_lb') not in ('number', 'string'), true)
       or coalesce(v_part->>'covered_weight_lb', '') !~ '^[0-9]+(\.[0-9]{1,6})?$'
       or coalesce(v_part->>'coverage_kind' not in ('full_receipt', 'partial_weight'), true) then
      raise exception 'INBOUND_INVALID: PART';
    end if;
    if (v_part->>'receipt_version')::numeric not between 1 and 2147483647
       or (v_part->>'receipt_version')::numeric <> trunc((v_part->>'receipt_version')::numeric)
       or (v_part->>'amount_cents')::numeric not between 0 and 9007199254740991
       or (v_part->>'amount_cents')::numeric <> trunc((v_part->>'amount_cents')::numeric) then
      raise exception 'INBOUND_INVALID: PART_NUMBER';
    end if;
    v_receipt_id := v_part->>'receipt_id';
    if v_receipt_id = any(v_ids) then raise exception 'INBOUND_INVALID: DUPLICATE_RECEIPT'; end if;
    v_ids := array_append(v_ids, v_receipt_id);
    v_weight := (v_part->>'covered_weight_lb')::numeric;
    if v_weight <= 0 or v_weight * 1000000 > 9007199254740991
       or round(v_weight::double precision * 1000000) > 9007199254740991::double precision then
      raise exception 'INBOUND_INVALID: COVERED_WEIGHT';
    end if;
    v_sum := v_sum + (v_part->>'amount_cents')::numeric;
    if v_sum > v_cents then raise exception 'INBOUND_AMOUNT_OVERALLOCATED: LINE_CENTS'; end if;

    select * into v_receipt from public.wc_receipt_versions
      where source = v_source and receipt_id = v_receipt_id order by version_no desc limit 1;
    if not found then raise exception 'INBOUND_RECEIPT_INVALID: MISSING'; end if;
    if v_receipt.version_no <> (v_part->>'receipt_version')::numeric::integer
       or v_receipt.content_hash <> v_part->>'receipt_hash' then
      raise exception 'INBOUND_RECEIPT_CHANGED: VERSION_OR_HASH';
    end if;
    if v_receipt.state <> 'present' then raise exception 'INBOUND_RECEIPT_INVALID: REMOVED'; end if;
    -- Warehouse writers do not take the mapping advisory lock. This is a CAS
    -- against evidence current at this read; later appends can stale the mapping.
    v_basis := public.hub_pnl_inbound_receipt_basis(v_receipt.data || jsonb_build_object('state', v_receipt.state));
    if v_basis->>'source' <> v_source or v_basis->>'receipt_id' <> v_receipt_id then
      raise exception 'INBOUND_RECEIPT_INVALID: IDENTITY_MISMATCH';
    end if;
    select sum((value->>'weight')::numeric) into v_total_weight from jsonb_array_elements(v_basis->'logs');
    if v_weight > v_total_weight
       or (v_part->>'coverage_kind' = 'full_receipt' and v_weight <> v_total_weight) then
      raise exception 'INBOUND_RECEIPT_INVALID: COVERAGE';
    end if;

    -- Select latest globally BEFORE filtering source. Stale/void/out-of-window
    -- mappings still reserve capacity until a new set explicitly replaces them.
    select coalesce(sum(part.covered_weight_lb), 0) into v_other_weight
    from (select distinct on (bill_line_id) id, bill_line_id, source
          from public.pnl_inbound_cost_versions order by bill_line_id, revision desc) latest
    join public.pnl_inbound_cost_parts part on part.version_id = latest.id
    where latest.bill_line_id <> v_line_id and latest.source = v_source and part.receipt_id = v_receipt_id;
    if v_other_weight + v_weight > v_total_weight then
      raise exception 'INBOUND_WEIGHT_OVERALLOCATED: RECEIPT_CAPACITY';
    end if;
    v_parts := v_parts || jsonb_build_array(jsonb_build_object(
      'receipt_id', v_receipt_id, 'receipt_version', v_receipt.version_no,
      'receipt_hash', v_receipt.content_hash, 'receipt_basis', v_basis,
      'amount_cents', (v_part->>'amount_cents')::numeric::bigint,
      'covered_weight_lb', v_weight, 'coverage_kind', v_part->>'coverage_kind'));
  end loop;

  insert into public.pnl_inbound_cost_versions
    (bill_id, bill_line_id, revision, source, bill_snapshot, source_hash, source_total_cents, actor_id, reason)
  values (v_bill_id, v_line_id, v_revision + 1, v_source, v_snapshot, md5(v_snapshot::text), v_cents, v_actor, btrim(p->>'reason'))
  returning * into v_saved;
  insert into public.pnl_inbound_cost_parts
    (version_id, receipt_id, receipt_version, receipt_hash, receipt_basis, amount_cents, covered_weight_lb, coverage_kind)
  select v_saved.id, x.receipt_id, x.receipt_version, x.receipt_hash, x.receipt_basis, x.amount_cents, x.covered_weight_lb, x.coverage_kind
  from jsonb_to_recordset(v_parts) as x(receipt_id text, receipt_version integer, receipt_hash text,
    receipt_basis jsonb, amount_cents bigint, covered_weight_lb numeric, coverage_kind text);
  return jsonb_build_object('version', to_jsonb(v_saved), 'parts',
    (select coalesce(jsonb_agg(to_jsonb(part) order by part.receipt_id collate "C"), '[]'::jsonb)
     from public.pnl_inbound_cost_parts part where part.version_id = v_saved.id));
exception when data_exception then
  raise exception 'INBOUND_INVALID: MALFORMED_VALUE';
end;
$$;

revoke all on function public.hub_pnl_inbound_refuse_change(),
  public.hub_pnl_inbound_bill_snapshot(jsonb, jsonb), public.hub_pnl_inbound_receipt_basis(jsonb),
  public.hub_save_pnl_inbound_cost_mapping(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.hub_pnl_inbound_refuse_change(),
  public.hub_pnl_inbound_bill_snapshot(jsonb, jsonb), public.hub_pnl_inbound_receipt_basis(jsonb),
  public.hub_save_pnl_inbound_cost_mapping(jsonb) to service_role;

-- Dated membership proofs are separate from bill approvals. A failed refresh is
-- also retained so an older successful proof cannot masquerade as a fresh read.
create or replace function public.hub_pnl_inbound_order_id_valid(value text)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select coalesce(case when value ~ '^[1-9][0-9]*$' and length(value) <= 16
    then value::numeric <= 9007199254740991 else false end, false)
$$;

-- Structural storage integrity is independent of parser readiness: a successful
-- read may contain unusable orders retained for review, but cannot forge scope.
create or replace function public.hub_pnl_inbound_order_proof_valid(
  p_source text, p_ids text[], p_ok boolean, p_orders jsonb, p_refs jsonb
) returns boolean language plpgsql immutable set search_path = pg_catalog, public as $$
declare
  item jsonb; ref jsonb; link jsonb; requested text; seen_orders text[] := '{}';
  seen_receipts text[] := '{}'; seen_links text[] := '{}'; seen_scans text[] := '{}';
  total_links integer := 0;
begin
  if p_source not in ('nextrade-live', 'nextrade-staging') or p_source is null
    or p_ids is null or array_ndims(p_ids) is distinct from 1
    or cardinality(p_ids) not between 1 and 100 or p_ok is null
    or jsonb_typeof(p_orders) is distinct from 'array' or jsonb_typeof(p_refs) is distinct from 'array'
    or (select count(distinct v) from unnest(p_ids) as v) <> cardinality(p_ids) then return false; end if;
  foreach requested in array p_ids loop
    if not public.hub_pnl_inbound_order_id_valid(requested) then return false; end if;
  end loop;
  if not p_ok then return jsonb_array_length(p_orders) = 0 and jsonb_array_length(p_refs) = 0; end if;
  if jsonb_array_length(p_orders) <> cardinality(p_ids) or jsonb_array_length(p_refs) > 20000 then return false; end if;
  for ref in select value from jsonb_array_elements(p_refs) loop
    if jsonb_typeof(ref) is distinct from 'object'
      or not public.hub_pnl_inbound_order_id_valid(ref->>'receipt_id')
      or jsonb_typeof(ref->'version_no') is distinct from 'number'
      or not public.hub_pnl_inbound_order_id_valid(ref->>'version_no')
      or jsonb_typeof(ref->'content_hash') is distinct from 'string'
      or length(btrim(ref->>'content_hash')) = 0
      or ref->>'receipt_id' = any(seen_receipts) then return false; end if;
    seen_receipts := array_append(seen_receipts, ref->>'receipt_id');
  end loop;
  for item in select value from jsonb_array_elements(p_orders) loop
    if jsonb_typeof(item) is distinct from 'object' or item->>'source' is distinct from p_source
      or item->>'section' is distinct from 'main' or not public.hub_pnl_inbound_order_id_valid(item->>'order_id')
      or not (item->>'order_id' = any(p_ids)) or item->>'order_id' = any(seen_orders)
      or coalesce(item->>'state', '') not in ('present', 'not_found')
      or jsonb_typeof(item->'usable_for_costing') is distinct from 'boolean'
      or jsonb_typeof(item->'read_complete') is distinct from 'boolean'
      or jsonb_typeof(item->'links') is distinct from 'array'
      or jsonb_typeof(item->'link_count') is distinct from 'number'
      or coalesce(item->>'link_count', '') !~ '^(0|[1-9][0-9]*)$'
      or (item->>'link_count')::numeric > 20000 then return false; end if;
    seen_orders := array_append(seen_orders, item->>'order_id');
    total_links := total_links + jsonb_array_length(item->'links');
    if total_links > 20000 then return false; end if;
    if item->'usable_for_costing' = 'true'::jsonb then
      if item->>'state' <> 'present' or item->'read_complete' <> 'true'::jsonb
        or item->'is_draft' is distinct from 'false'::jsonb or item->'in_house_order' is distinct from 'false'::jsonb
        or coalesce(item->>'status', '') not in ('shipped', 'post_loading_documentation', 'end_stage', 'closed')
        or jsonb_typeof(item->'release_number') is distinct from 'string' or length(btrim(item->>'release_number')) = 0
        or coalesce(item->>'shipped_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or (item->>'shipped_date')::date::text <> item->>'shipped_date'
        or jsonb_array_length(item->'links') = 0
        or jsonb_array_length(item->'links') <> (item->>'link_count')::integer then return false; end if;
      for link in select value from jsonb_array_elements(item->'links') loop
        if jsonb_typeof(link) is distinct from 'object'
          or not public.hub_pnl_inbound_order_id_valid(link->>'link_id')
          or not public.hub_pnl_inbound_order_id_valid(link->>'scan_in_id')
          or not public.hub_pnl_inbound_order_id_valid(link->>'receipt_id')
          or not (link->>'receipt_id' = any(seen_receipts))
          or link->>'link_id' = any(seen_links) or link->>'scan_in_id' = any(seen_scans)
          then return false; end if;
        seen_links := array_append(seen_links, link->>'link_id');
        seen_scans := array_append(seen_scans, link->>'scan_in_id');
      end loop;
    end if;
  end loop;
  for ref in select value from jsonb_array_elements(p_refs) loop
    if not exists (select 1 from jsonb_array_elements(p_orders) o,
      lateral jsonb_array_elements(o->'links') l where l->>'receipt_id' = ref->>'receipt_id') then return false; end if;
  end loop;
  return true;
exception when others then return false;
end;
$$;
revoke all on function public.hub_pnl_inbound_order_id_valid(text) from public, anon, authenticated, service_role;
revoke all on function public.hub_pnl_inbound_order_proof_valid(text,text[],boolean,jsonb,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.hub_pnl_inbound_order_id_valid(text) to service_role;
grant execute on function public.hub_pnl_inbound_order_proof_valid(text,text[],boolean,jsonb,jsonb) to service_role;

create table if not exists public.pnl_inbound_order_reads (
  id bigint generated always as identity primary key,
  source text not null check (source in ('nextrade-live', 'nextrade-staging')),
  requested_order_ids text[] not null
    check (cardinality(requested_order_ids) between 1 and 100),
  actor_id uuid not null,
  started_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  generated_at timestamptz,
  ok boolean not null,
  orders jsonb not null default '[]'::jsonb check (jsonb_typeof(orders) = 'array'),
  receipt_versions jsonb not null default '[]'::jsonb check (jsonb_typeof(receipt_versions) = 'array'),
  error text,
  check ((ok and generated_at is not null and jsonb_array_length(orders) = cardinality(requested_order_ids) and error is null)
      or (not ok and jsonb_array_length(orders) = 0 and jsonb_array_length(receipt_versions) = 0 and error is not null))
);
alter table public.pnl_inbound_order_reads drop constraint if exists pnl_inbound_order_reads_proof_valid;
alter table public.pnl_inbound_order_reads add constraint pnl_inbound_order_reads_proof_valid
  check (public.hub_pnl_inbound_order_proof_valid(source, requested_order_ids, ok, orders, receipt_versions));
create index if not exists pnl_inbound_order_reads_source on public.pnl_inbound_order_reads(source, id desc);
create index if not exists pnl_inbound_order_reads_orders on public.pnl_inbound_order_reads using gin(requested_order_ids);
alter table public.pnl_inbound_order_reads enable row level security;
revoke all on public.pnl_inbound_order_reads from public, anon, authenticated, service_role;
grant select, insert on public.pnl_inbound_order_reads to service_role;
revoke all on sequence public.pnl_inbound_order_reads_id_seq from public, anon, authenticated, service_role;
grant usage, select on sequence public.pnl_inbound_order_reads_id_seq to service_role;
drop trigger if exists pnl_inbound_order_reads_no_change on public.pnl_inbound_order_reads;
create trigger pnl_inbound_order_reads_no_change before update or delete on public.pnl_inbound_order_reads
  for each row execute function public.hub_pnl_inbound_refuse_change();
drop trigger if exists pnl_inbound_order_reads_no_truncate on public.pnl_inbound_order_reads;
create trigger pnl_inbound_order_reads_no_truncate before truncate on public.pnl_inbound_order_reads
  for each statement execute function public.hub_pnl_inbound_refuse_change();

-- Management-cost annotations for units previously supplied by an owner.
-- Install alongside the mapping and exact-match SQL before deploying readers.
begin;

create table if not exists public.nextrade_cost_unit_amendments (
  id uuid not null unique default gen_random_uuid(),
  evidence_id uuid not null references public.nextrade_invoice_evidence(id),
  line_position integer not null check (line_position between 1 and 500),
  invoice_id uuid not null,
  invoice_number text not null,
  invoice_revision integer not null check (invoice_revision > 0),
  source_hash text not null check (source_hash ~ '^[0-9a-f]{64}$'),
  original_evidence_hash text not null check (original_evidence_hash ~ '^[0-9a-f]{64}$'),
  product_code text not null check (length(btrim(product_code)) between 1 and 200),
  old_unit text not null check (length(old_unit) between 1 and 40),
  new_unit text not null check (new_unit in ('lb','kg','t','yd','lm')),
  quantity numeric not null check (quantity > 0),
  unit_price numeric not null check (unit_price >= 0),
  line_amount numeric not null check (line_amount >= 0),
  confirmed_date date not null,
  statement text not null check (length(btrim(statement)) between 1 and 4000),
  reference text not null check (length(btrim(reference)) between 1 and 500),
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  primary key (evidence_id, line_position)
);
alter table public.nextrade_cost_unit_amendments enable row level security;
revoke all on public.nextrade_cost_unit_amendments from public, anon, authenticated, service_role;
grant select, insert on public.nextrade_cost_unit_amendments to service_role;

create or replace function public.hub_guard_nextrade_cost_unit_amendment()
returns trigger language plpgsql security invoker set search_path = '' set lock_timeout = '5s' as $$
declare
  i public.nextrade_sales_invoices%rowtype;
  e public.nextrade_invoice_evidence%rowtype;
  line jsonb;
begin
  if tg_op <> 'INSERT' then raise exception 'NT_UNIT_IMMUTABLE'; end if;
  if not exists (select 1 from public.users where id = new.recorded_by and role = 'super_admin')
    then raise exception 'NT_UNIT_FORBIDDEN'; end if;
  -- Import/selection and mapping take the first lock. Matching takes the second
  -- before reading a sold unit or allocating a bill line.
  perform pg_advisory_xact_lock(724810, 1);
  perform pg_advisory_xact_lock(hashtextextended('nt-cost-match-sale:' || new.invoice_id || ':' || new.line_position, 0));
  select * into i from public.nextrade_sales_invoices where id = new.invoice_id;
  if not found or i.company_id <> 'NEXTRADE_BOOKS' or i.source_business_id <> 'ab963999-2347-4d70-9c92-1795c39c6f21'
    or i.included is not true or i.invoice_date < date '2026-06-01'
    or i.status not in ('DRAFT','POSTED','SENT','VIEWED','PAID','PARTIAL','PARTIALLY_PAID','OVERDUE','UNPAID','OPEN','APPROVED')
    or (i.invoice_number,i.revision,i.source_hash) is distinct from (new.invoice_number,new.invoice_revision,new.source_hash)
    then raise exception 'NT_UNIT_STALE_INVOICE'; end if;
  select * into e from public.nextrade_invoice_evidence where id = new.evidence_id;
  if not found or (e.invoice_id,e.invoice_source_hash,e.evidence_hash,e.company_id,e.source_business_id,
      e.source_key,e.invoice_number,e.invoice_date,e.customer,e.currency,e.subtotal,e.tax,e.total) is distinct from
    (i.id,i.source_hash,new.original_evidence_hash,i.company_id,i.source_business_id,
      i.source_key,i.invoice_number,i.invoice_date,i.customer,i.currency,i.subtotal,i.tax,i.total)
    then raise exception 'NT_UNIT_STALE_EVIDENCE'; end if;
  line := e.lines -> (new.line_position - 1);
  if line is null or (line->>'position')::int is distinct from new.line_position
    or line->>'line_kind' is distinct from 'product'
    or btrim(split_part(replace(line->>'description',chr(13),''),chr(10),1)) is distinct from new.product_code
    or line->>'unit' is distinct from new.old_unit
    or (line->>'quantity')::numeric is distinct from new.quantity
    or (line->>'unit_price')::numeric is distinct from new.unit_price
    or (line->>'amount')::numeric is distinct from new.line_amount
    then raise exception 'NT_UNIT_STALE_LINE'; end if;
  if line#>>'{unit_provenance,kind}' is distinct from 'user_confirmation' or line->>'unit_evidence' is not null
    or line#>>'{weight,scope}' = 'per_unit' or new.confirmed_date < (line#>>'{unit_provenance,confirmed_date}')::date
    or new.confirmed_date > current_date or public.nextrade_cost_mapping_unit(new.old_unit) = new.new_unit
    then raise exception 'NT_UNIT_CONFIRMATION'; end if;
  -- An identical retry may follow a later legitimate allocation in the new unit.
  if not exists (select 1 from public.nextrade_cost_unit_amendments a
      where a.evidence_id = new.evidence_id and a.line_position = new.line_position)
    and exists (select 1 from public.nextrade_cost_matches m
      where m.nextrade_invoice_id = i.id and m.line_position = new.line_position and m.state = 'active')
    then raise exception 'NT_UNIT_ACTIVE_MATCH'; end if;
  return new;
end $$;
revoke all on function public.hub_guard_nextrade_cost_unit_amendment() from public, anon, authenticated;
create or replace trigger nextrade_cost_unit_insert before insert on public.nextrade_cost_unit_amendments
  for each row execute function public.hub_guard_nextrade_cost_unit_amendment();
create or replace trigger nextrade_cost_unit_immutable before update or delete or truncate on public.nextrade_cost_unit_amendments
  for each statement execute function public.hub_guard_nextrade_cost_unit_amendment();

-- A PostgREST computed field on the immutable capture. All readers use this same
-- projection. Unamended captures return NULL without expanding their JSON lines.
create or replace function public.nextrade_cost_unit_projection(e public.nextrade_invoice_evidence)
returns jsonb language sql stable strict security invoker set search_path = '' as $$
  with changes as materialized (
    select a.* from public.nextrade_cost_unit_amendments a where a.evidence_id = e.id
      and a.invoice_id = e.invoice_id and a.source_hash = e.invoice_source_hash and a.original_evidence_hash = e.evidence_hash
  )
  select jsonb_build_object('ids', (select jsonb_agg(id order by line_position) from changes),
    'lines', (select jsonb_agg(case when a.id is null then x.line else x.line || jsonb_build_object(
      'unit',a.new_unit,'unit_evidence',null,'unit_provenance',jsonb_build_object('kind','user_confirmation',
        'actor_id',a.recorded_by,'confirmed_date',a.confirmed_date,'statement',a.statement,'reference',a.reference))
      end order by x.ord)
    from jsonb_array_elements(e.lines) with ordinality x(line,ord)
    left join changes a on a.line_position = x.ord))
  where exists (select 1 from changes)
$$;
revoke all on function public.nextrade_cost_unit_projection(public.nextrade_invoice_evidence) from public, anon, authenticated;
grant execute on function public.nextrade_cost_unit_projection(public.nextrade_invoice_evidence) to service_role;

-- Piggyback on the existing final invoice reread. An amendment committed
-- between evidence pages must yield a stale snapshot, never a mixed report.
create or replace function public.nextrade_invoice_cost_unit_ids(i public.nextrade_sales_invoices)
returns uuid[] language sql stable strict security invoker set search_path = '' as $$
  select array(select a.id from public.nextrade_invoice_evidence e
    join public.nextrade_cost_unit_amendments a on a.evidence_id = e.id
    where e.invoice_id = i.id and e.invoice_source_hash = i.source_hash
      and a.invoice_id = i.id and a.source_hash = i.source_hash and a.original_evidence_hash = e.evidence_hash
    order by a.line_position)
$$;
revoke all on function public.nextrade_invoice_cost_unit_ids(public.nextrade_sales_invoices) from public, anon, authenticated;
grant execute on function public.nextrade_invoice_cost_unit_ids(public.nextrade_sales_invoices) to service_role;

-- The server supplies the verified actor and history floor. A batch commits in
-- full. The amendment row itself records the confirmation and its recorder.
create or replace function public.hub_amend_nextrade_cost_units(p_amendments jsonb, p_actor uuid, p_floor date)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '5s' set statement_timeout = '15s' as $$
declare
  request jsonb;
  proposed public.nextrade_cost_unit_amendments%rowtype;
  previous public.nextrade_cost_unit_amendments%rowtype;
  amendment_id uuid;
  ids uuid[] := '{}';
  added integer := 0;
begin
  if not exists (select 1 from public.users where id = p_actor and role = 'super_admin')
    then raise exception 'NT_UNIT_FORBIDDEN'; end if;
  if jsonb_typeof(p_amendments) is distinct from 'array' or octet_length(p_amendments::text) > 65536
    then raise exception 'NT_UNIT_INVALID'; end if;
  if jsonb_array_length(p_amendments) not between 1 and 20 then raise exception 'NT_UNIT_INVALID'; end if;
  perform pg_advisory_xact_lock(724810, 1);
  for request in select value from jsonb_array_elements(p_amendments)
    order by value->>'invoice_id', value->>'line_position'
  loop
    if request#>>'{source,kind}' is distinct from 'user_confirmation' then raise exception 'NT_UNIT_INVALID'; end if;
    select * into proposed from jsonb_populate_record(null::public.nextrade_cost_unit_amendments,
      jsonb_build_object('invoice_id',request->'invoice_id','invoice_number',request->'invoice_number',
        'invoice_revision',request->'invoice_revision','source_hash',request->'source_hash',
        'evidence_id',request->'evidence_id','original_evidence_hash',request->'original_evidence_hash',
        'line_position',request->'line_position','product_code',request->'product_code','old_unit',request->'old_unit',
        'new_unit',request->'new_unit','quantity',request->'quantity','unit_price',request->'selling_price_usd',
        'line_amount',request->'line_sales_usd','confirmed_date',request#>'{source,confirmed_date}',
        'statement',request#>'{source,statement}','reference',request#>'{source,reference}','recorded_by',p_actor));
    if not exists (select 1 from public.nextrade_sales_invoices where id = proposed.invoice_id
      and currency = 'USD' and invoice_date >= greatest(date '2026-06-01',p_floor))
      then raise exception 'NT_UNIT_SCOPE'; end if;
    proposed.id := gen_random_uuid();
    proposed.recorded_at := now();
    insert into public.nextrade_cost_unit_amendments select proposed.*
      on conflict (evidence_id,line_position) do nothing returning id into amendment_id;
    if found then
      added := added + 1;
      insert into public.hub_audit_log(actor_id,action,entity,entity_id,details)
      values(p_actor,'nextrade_cost_unit_amended','nextrade_invoice_evidence',proposed.evidence_id::text,
        jsonb_build_object('amendment_id',amendment_id,'invoice_id',proposed.invoice_id,'source_hash',proposed.source_hash,
          'line_position',proposed.line_position,'from',proposed.old_unit,'to',proposed.new_unit));
    else
      select * into strict previous from public.nextrade_cost_unit_amendments
        where evidence_id = proposed.evidence_id and line_position = proposed.line_position;
      if (to_jsonb(previous) - array['id','recorded_by','recorded_at']) <>
        (to_jsonb(proposed) - array['id','recorded_by','recorded_at']) then raise exception 'NT_UNIT_CONFLICT'; end if;
      amendment_id := previous.id;
    end if;
    if amendment_id = any(ids) then raise exception 'NT_UNIT_DUPLICATE'; end if;
    ids := array_append(ids,amendment_id);
  end loop;
  return jsonb_build_object('inserted',added,'amendment_ids',ids);
end $$;
revoke all on function public.hub_amend_nextrade_cost_units(jsonb,uuid,date) from public, anon, authenticated;
grant execute on function public.hub_amend_nextrade_cost_units(jsonb,uuid,date) to service_role;
notify pgrst, 'reload schema';
commit;

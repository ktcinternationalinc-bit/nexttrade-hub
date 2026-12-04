-- NextTrade-only product groups (Max 4 Dec 2026: "add a new mapping specific to individual thing for NextTrade").
-- ADD-ONLY. Never changes KTC product groups, KTC bill/invoice names, rates, bills, invoices or any existing mapping row.
--   * new table nextrade_product_groups        — groups that exist only for NextTrade costing (never shown to KTC reports)
--   * new table nextrade_product_group_bill_names — supplier bill-line names that feed a NextTrade-only group
--                                                (only names NO KTC group uses; removing keeps the row with who/when/why)
--   * new table nextrade_product_group_estimates  — typed ESTIMATE cost per unit, append-only history
--   * new table nextrade_product_group_events     — audit of every change (before / after)
--   * new nullable column nextrade_cost_mappings.nt_group_id (existing rows keep NULL = unchanged)
--   * four new guarded functions; the existing hub_set_nextrade_cost_mapping is NOT changed.
-- Re-runnable. Needs sql/nextrade-cost-mapping.sql (already live).
begin;

do $$ begin
  if to_regclass('public.nextrade_cost_mappings') is null or to_regprocedure('public.nextrade_cost_mapping_unit(text)') is null
    or to_regprocedure('public.nextrade_cost_unit_projection(public.nextrade_invoice_evidence)') is null then
    raise exception 'Install sql/nextrade-cost-mapping.sql and the unit projection first';
  end if;
end $$;

create table if not exists public.nextrade_product_groups (
  id uuid primary key default gen_random_uuid(),
  company_id text not null default 'NEXTRADE_BOOKS' check (company_id = 'NEXTRADE_BOOKS'),
  display_name text not null check (length(display_name) between 2 and 120 and display_name = btrim(display_name) and display_name !~ '[[:cntrl:]]'),
  name_key text not null check (length(name_key) between 1 and 120),
  cost_source text not null check (cost_source in ('supplier_bills', 'estimate')),
  active boolean not null default true,
  revision integer not null check (revision > 0),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  unique (company_id, name_key)
);

create table if not exists public.nextrade_product_group_bill_names (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.nextrade_product_groups(id),
  name_key text not null check (length(name_key) between 1 and 500),
  raw_name text not null check (length(raw_name) between 1 and 500),
  active boolean not null default true,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  removed_by uuid,
  removed_at timestamptz,
  remove_reason text,
  constraint nextrade_group_bill_names_removed_audit check (
    (active and removed_by is null and removed_at is null and remove_reason is null)
    or (not active and removed_by is not null and removed_at is not null and length(btrim(coalesce(remove_reason, ''))) between 3 and 500))
);
-- one supplier bill name feeds at most ONE NextTrade-only group at a time
create unique index if not exists nextrade_group_bill_names_one_active on public.nextrade_product_group_bill_names (name_key) where active;

create table if not exists public.nextrade_product_group_estimates (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.nextrade_product_groups(id),
  unit text not null check (unit in ('lb', 'kg', 't', 'yd', 'lm')),
  cost_per_unit numeric(18,6) not null check (cost_per_unit > 0),
  currency text not null default 'USD' check (currency = 'USD'),
  effective_from date not null check (effective_from >= date '2026-06-01'),
  note text check (note is null or length(note) <= 500),
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists nextrade_group_estimates_pick on public.nextrade_product_group_estimates (group_id, unit, effective_from desc, created_at desc);

create table if not exists public.nextrade_product_group_events (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.nextrade_product_groups(id),
  kind text not null check (kind in ('group', 'bill_name_added', 'bill_name_removed', 'estimate_added')),
  actor_id uuid not null,
  before_row jsonb,
  after_row jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.nextrade_cost_mappings add column if not exists nt_group_id uuid references public.nextrade_product_groups(id);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'nextrade_cost_mappings_one_target' and conrelid = 'public.nextrade_cost_mappings'::regclass) then
    alter table public.nextrade_cost_mappings add constraint nextrade_cost_mappings_one_target check (group_id is null or nt_group_id is null);
  end if;
end $$;

alter table public.nextrade_product_groups enable row level security;
alter table public.nextrade_product_group_bill_names enable row level security;
alter table public.nextrade_product_group_estimates enable row level security;
alter table public.nextrade_product_group_events enable row level security;
revoke all on public.nextrade_product_groups, public.nextrade_product_group_bill_names, public.nextrade_product_group_estimates,
  public.nextrade_product_group_events from public, anon, authenticated, service_role;
grant select, insert, update on public.nextrade_product_groups to service_role;
grant select, insert, update on public.nextrade_product_group_bill_names to service_role;
grant select, insert on public.nextrade_product_group_estimates to service_role;
grant select, insert on public.nextrade_product_group_events to service_role;

-- Same text normalisation as the Hub's nameKey(): lower case, anything but a-z 0-9 & becomes one space.
create or replace function public.hub_nt_name_key(s text)
returns text language sql immutable security invoker set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(lower(coalesce(s, '')), '[^a-z0-9&]+', ' ', 'g'), '\s+', ' ', 'g'))
$$;

create or replace function public.hub_nt_uuid_ok(s text)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select coalesce(s, '') ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
$$;

-- Create a NextTrade-only group (id null, revision 0) or change its name / cost source / active flag (current revision).
create or replace function public.hub_save_nextrade_product_group(p jsonb)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '5s' set statement_timeout = '15s' as $$
declare
  actor uuid; expected integer; v_name text; v_key text; v_source text; v_active boolean;
  existing public.nextrade_product_groups%rowtype; saved public.nextrade_product_groups%rowtype;
begin
  if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text) > 4096
    or not public.hub_nt_uuid_ok(p->>'actor')
    or jsonb_typeof(p->'display_name') is distinct from 'string'
    or coalesce(p->>'cost_source', '') not in ('supplier_bills', 'estimate')
    or jsonb_typeof(p->'active') is distinct from 'boolean'
    or jsonb_typeof(p->'revision') is distinct from 'number' or coalesce(p->>'revision', '') !~ '^(0|[1-9][0-9]{0,8})$'
    or (p ? 'id' and p->'id' <> 'null'::jsonb and not public.hub_nt_uuid_ok(p->>'id')) then raise exception 'NT_GROUP_INVALID'; end if;
  actor := (p->>'actor')::uuid;
  expected := (p->>'revision')::integer;
  v_name := btrim(regexp_replace(p->>'display_name', '\s+', ' ', 'g'));
  v_key := public.hub_nt_name_key(v_name);
  v_source := p->>'cost_source';
  v_active := (p->>'active')::boolean;
  if length(v_name) not between 2 and 120 or v_name ~ '[[:cntrl:]]' or v_key = '' then raise exception 'NT_GROUP_INVALID'; end if;
  perform pg_advisory_xact_lock(724820, 1);
  -- never the same name as a KTC product group: NextTrade-only groups must not look like (or merge with) a KTC group.
  -- Checked on create and on rename only, so a group can always be switched off or change its cost source.
  if (p->'id' is null or p->'id' = 'null'::jsonb
      or v_key is distinct from (select g.name_key from public.nextrade_product_groups g where g.id = (p->>'id')::uuid))
    and exists (select 1 from public.pl_product_groups g where g.active and public.hub_nt_name_key(g.display_name) = v_key) then
    raise exception 'NT_GROUP_NAME_KTC'; end if;
  if p->'id' is null or p->'id' = 'null'::jsonb then
    if expected <> 0 then raise exception 'NT_GROUP_CONFLICT'; end if;
    if exists (select 1 from public.nextrade_product_groups where company_id = 'NEXTRADE_BOOKS' and name_key = v_key) then raise exception 'NT_GROUP_NAME_TAKEN'; end if;
    insert into public.nextrade_product_groups (display_name, name_key, cost_source, active, revision, created_by, updated_by)
      values (v_name, v_key, v_source, v_active, 1, actor, actor) returning * into saved;
    insert into public.nextrade_product_group_events (group_id, kind, actor_id, before_row, after_row)
      values (saved.id, 'group', actor, null, to_jsonb(saved));
  else
    select * into existing from public.nextrade_product_groups where id = (p->>'id')::uuid and company_id = 'NEXTRADE_BOOKS' for update;
    if not found then raise exception 'NT_GROUP_NOT_FOUND'; end if;
    if existing.revision <> expected then raise exception 'NT_GROUP_CONFLICT'; end if;
    if exists (select 1 from public.nextrade_product_groups where company_id = 'NEXTRADE_BOOKS' and name_key = v_key and id <> existing.id) then raise exception 'NT_GROUP_NAME_TAKEN'; end if;
    update public.nextrade_product_groups set display_name = v_name, name_key = v_key, cost_source = v_source, active = v_active,
      revision = existing.revision + 1, updated_by = actor, updated_at = now() where id = existing.id returning * into saved;
    insert into public.nextrade_product_group_events (group_id, kind, actor_id, before_row, after_row)
      values (saved.id, 'group', actor, to_jsonb(existing), to_jsonb(saved));
  end if;
  return jsonb_build_object('row', to_jsonb(saved) - 'created_by' - 'updated_by');
end $$;

-- Add a supplier bill-line name to a NextTrade-only group, or remove it (row kept with who / when / why).
create or replace function public.hub_set_nextrade_group_bill_name(p jsonb)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '5s' set statement_timeout = '15s' as $$
declare
  actor uuid; v_floor date; v_raw text; v_key text; v_reason text; grp public.nextrade_product_groups%rowtype;
  existing public.nextrade_product_group_bill_names%rowtype; saved public.nextrade_product_group_bill_names%rowtype;
begin
  if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text) > 4096
    or not public.hub_nt_uuid_ok(p->>'actor') or not public.hub_nt_uuid_ok(p->>'group_id')
    or coalesce(p->>'action', '') not in ('add', 'remove') or jsonb_typeof(p->'raw_name') is distinct from 'string'
    or not (p ? 'floor') or (p->'floor' <> 'null'::jsonb and coalesce(p->>'floor', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then raise exception 'NT_GROUP_INVALID'; end if;
  actor := (p->>'actor')::uuid;
  v_floor := nullif(p->>'floor', '')::date;
  v_raw := btrim(p->>'raw_name');
  v_key := public.hub_nt_name_key(v_raw);
  if v_key = '' or length(v_raw) > 500 then raise exception 'NT_GROUP_INVALID'; end if;
  perform pg_advisory_xact_lock(724820, 1);
  select * into grp from public.nextrade_product_groups where id = (p->>'group_id')::uuid and company_id = 'NEXTRADE_BOOKS' for update;
  if not found then raise exception 'NT_GROUP_NOT_FOUND'; end if;
  if p->>'action' = 'add' then
    if not grp.active then raise exception 'NT_GROUP_INACTIVE'; end if;
    -- KTC's own supplier names stay KTC's: map the code to that KTC group instead
    if exists (select 1 from public.pl_group_names n join public.pl_product_groups g on g.id = n.group_id
      where n.active and g.active and n.source = 'bill' and n.name_key = v_key) then raise exception 'NT_GROUP_NAME_KTC'; end if;
    if exists (select 1 from public.nextrade_product_group_bill_names where name_key = v_key and active) then raise exception 'NT_GROUP_NAME_TAKEN'; end if;
    -- the name must be a real supplier goods line the person may see (active, not disputed, KTC US books or none, inside the window)
    if not exists (select 1 from public.vendor_bill_lines l join public.vendor_bills b on b.id = l.bill_id
      where l.line_kind = 'item' and b.record_status = 'active' and not coalesce(b.disputed, false)
        and (b.wave_business_id is null or b.wave_business_id = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk')
        and (v_floor is null or b.bill_date >= v_floor) and public.hub_nt_name_key(l.description) = v_key) then raise exception 'NT_GROUP_NAME_UNKNOWN'; end if;
    insert into public.nextrade_product_group_bill_names (group_id, name_key, raw_name, created_by)
      values (grp.id, v_key, v_raw, actor) returning * into saved;
    insert into public.nextrade_product_group_events (group_id, kind, actor_id, before_row, after_row)
      values (grp.id, 'bill_name_added', actor, null, to_jsonb(saved));
  else
    v_reason := btrim(coalesce(p->>'reason', ''));
    if length(v_reason) not between 3 and 500 then raise exception 'NT_GROUP_INVALID'; end if;
    select * into existing from public.nextrade_product_group_bill_names where group_id = grp.id and name_key = v_key and active for update;
    if not found then raise exception 'NT_GROUP_NOT_FOUND'; end if;
    update public.nextrade_product_group_bill_names set active = false, removed_by = actor, removed_at = now(), remove_reason = v_reason
      where id = existing.id returning * into saved;
    insert into public.nextrade_product_group_events (group_id, kind, actor_id, before_row, after_row)
      values (grp.id, 'bill_name_removed', actor, to_jsonb(existing), to_jsonb(saved));
  end if;
  return jsonb_build_object('row', to_jsonb(saved) - 'created_by' - 'removed_by');
end $$;

-- Add a typed ESTIMATE cost per unit (append-only: a later row with the same or later date wins; older rows stay as history).
create or replace function public.hub_add_nextrade_group_estimate(p jsonb)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '5s' set statement_timeout = '15s' as $$
declare
  actor uuid; v_floor date; v_from date; v_rate numeric; v_note text; grp public.nextrade_product_groups%rowtype;
  saved public.nextrade_product_group_estimates%rowtype;
begin
  if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text) > 4096
    or not public.hub_nt_uuid_ok(p->>'actor') or not public.hub_nt_uuid_ok(p->>'group_id')
    or coalesce(p->>'unit', '') not in ('lb', 'kg', 't', 'yd', 'lm')
    or jsonb_typeof(p->'cost_per_unit') is distinct from 'string' or coalesce(p->>'cost_per_unit', '') !~ '^[0-9]{1,9}(\.[0-9]{1,6})?$'
    or coalesce(p->>'effective_from', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or not (p ? 'floor') or (p->'floor' <> 'null'::jsonb and coalesce(p->>'floor', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    or (p ? 'note' and p->'note' <> 'null'::jsonb and jsonb_typeof(p->'note') <> 'string') then raise exception 'NT_GROUP_INVALID'; end if;
  begin
    v_from := (p->>'effective_from')::date;
    v_floor := nullif(p->>'floor', '')::date;
  exception when invalid_datetime_format or datetime_field_overflow then raise exception 'NT_GROUP_INVALID'; end;
  actor := (p->>'actor')::uuid;
  v_rate := (p->>'cost_per_unit')::numeric;
  v_note := nullif(btrim(coalesce(p->>'note', '')), '');
  if v_rate <= 0 or v_from < date '2026-06-01' or (v_floor is not null and v_from < v_floor) or length(coalesce(v_note, '')) > 500
    then raise exception 'NT_GROUP_INVALID'; end if;
  perform pg_advisory_xact_lock(724820, 1);
  select * into grp from public.nextrade_product_groups where id = (p->>'group_id')::uuid and company_id = 'NEXTRADE_BOOKS' for update;
  if not found then raise exception 'NT_GROUP_NOT_FOUND'; end if;
  if not grp.active then raise exception 'NT_GROUP_INACTIVE'; end if;
  insert into public.nextrade_product_group_estimates (group_id, unit, cost_per_unit, effective_from, note, created_by)
    values (grp.id, p->>'unit', v_rate, v_from, v_note, actor) returning * into saved;
  insert into public.nextrade_product_group_events (group_id, kind, actor_id, before_row, after_row)
    values (grp.id, 'estimate_added', actor, null, to_jsonb(saved));
  return jsonb_build_object('row', to_jsonb(saved) - 'created_by');
end $$;

-- Map a NextTrade product code + unit to a KTC group (group_id) OR a NextTrade-only group (nt_group_id) OR nothing.
-- Same checks as hub_set_nextrade_cost_mapping (which stays as it is) plus the NextTrade-only target.
create or replace function public.hub_set_nextrade_cost_mapping_target(p jsonb)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '5s' set statement_timeout = '15s' as $$
declare
  actor uuid; history_floor date; date_from date; date_to date; target_group uuid; target_nt uuid; expected integer;
  existing public.nextrade_cost_mappings%rowtype; saved public.nextrade_cost_mappings%rowtype; previous jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text) > 8192
    or p->>'company_id' is distinct from 'NEXTRADE_BOOKS'
    or jsonb_typeof(p->'product_code') is distinct from 'string'
    or length(coalesce(p->>'product_code', '')) not between 1 and 200 or p->>'product_code' <> btrim(p->>'product_code')
    or p->>'product_code' ~ '[[:cntrl:]]' or lower(p->>'product_code') in ('__proto__', 'prototype', 'constructor')
    or coalesce(p->>'unit', '') not in ('lb', 'kg', 't', 'yd', 'lm')
    or not (p ? 'group_id') or (p->'group_id' <> 'null'::jsonb and not public.hub_nt_uuid_ok(p->>'group_id'))
    or not (p ? 'nt_group_id') or (p->'nt_group_id' <> 'null'::jsonb and not public.hub_nt_uuid_ok(p->>'nt_group_id'))
    or (p->'group_id' <> 'null'::jsonb and p->'nt_group_id' <> 'null'::jsonb)
    or jsonb_typeof(p->'revision') is distinct from 'number' or coalesce(p->>'revision', '') !~ '^(0|[1-9][0-9]{0,9})$'
    or not public.hub_nt_uuid_ok(p->>'actor')
    or not (p ? 'floor') or (p->'floor' <> 'null'::jsonb and (jsonb_typeof(p->'floor') <> 'string' or p->>'floor' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
    or coalesce(p->>'from', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or coalesce(p->>'to', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'NT_MAPPING_INVALID'; end if;
  if (p->>'revision')::numeric >= 2147483647 then raise exception 'NT_MAPPING_INVALID'; end if;
  begin
    history_floor := (p->>'floor')::date;
    date_from := (p->>'from')::date;
    date_to := (p->>'to')::date;
  exception when invalid_datetime_format or datetime_field_overflow then raise exception 'NT_MAPPING_INVALID'; end;
  if date_from < date '2019-01-01' or date_from > date_to or date_to - date_from > 3660 then raise exception 'NT_MAPPING_INVALID'; end if;
  date_from := greatest(date_from, history_floor);
  actor := (p->>'actor')::uuid;
  target_group := (p->>'group_id')::uuid;
  target_nt := (p->>'nt_group_id')::uuid;
  expected := (p->>'revision')::integer;
  -- the same two locks as hub_set_nextrade_cost_mapping, so the two never race on one row
  perform pg_advisory_xact_lock(724810, 1);
  perform pg_advisory_xact_lock(724812, 1);
  if not exists (
    select 1 from public.nextrade_sales_invoices i
    join public.nextrade_invoice_evidence e on e.invoice_id = i.id and e.invoice_source_hash = i.source_hash
      and (e.company_id, e.source_business_id, e.source_key, e.invoice_number, e.invoice_date, e.customer, e.currency, e.subtotal, e.tax, e.total)
        = (i.company_id, i.source_business_id, i.source_key, i.invoice_number, i.invoice_date, i.customer, i.currency, i.subtotal, i.tax, i.total)
    cross join lateral jsonb_array_elements(coalesce(public.nextrade_cost_unit_projection(e)->'lines', e.lines)) l
    where i.company_id = 'NEXTRADE_BOOKS' and i.source_business_id = 'ab963999-2347-4d70-9c92-1795c39c6f21'::uuid
      and i.included = true and i.invoice_date >= date '2026-06-01'
      and i.status in ('DRAFT', 'POSTED', 'SENT', 'VIEWED', 'PAID', 'PARTIAL', 'PARTIALLY_PAID', 'OVERDUE', 'UNPAID', 'OPEN', 'APPROVED')
      and i.invoice_date between date_from and date_to
      and l->>'line_kind' = 'product'
      and btrim(split_part(replace(l->>'description', chr(13), ''), chr(10), 1)) = p->>'product_code'
      and public.nextrade_cost_mapping_unit(l->>'unit') = p->>'unit'
      and l->'payroll' is distinct from 'true'::jsonb and l->'payroll_restricted' is distinct from 'true'::jsonb
      and l->'private' is distinct from 'true'::jsonb and lower(coalesce(l->>'category', '')) not in ('payroll', 'salary', 'salaries', 'wages')
  ) then raise exception 'NT_MAPPING_EVIDENCE'; end if;
  if target_group is not null then
    perform 1 from public.pl_product_groups where id = target_group and active = true;
    if not found then raise exception 'NT_MAPPING_GROUP'; end if;
  end if;
  if target_nt is not null then
    perform 1 from public.nextrade_product_groups where id = target_nt and company_id = 'NEXTRADE_BOOKS' and active = true;
    if not found then raise exception 'NT_MAPPING_GROUP'; end if;
  end if;
  select * into existing from public.nextrade_cost_mappings where company_id = 'NEXTRADE_BOOKS'
    and product_code = p->>'product_code' and unit = p->>'unit' for update;
  if found then
    if existing.revision <> expected then raise exception 'NT_MAPPING_CONFLICT'; end if;
    previous := to_jsonb(existing);
    update public.nextrade_cost_mappings set group_id = target_group, nt_group_id = target_nt, revision = expected + 1, updated_by = actor, updated_at = now()
      where company_id = 'NEXTRADE_BOOKS' and product_code = p->>'product_code' and unit = p->>'unit' returning * into saved;
  else
    if expected <> 0 then raise exception 'NT_MAPPING_CONFLICT'; end if;
    insert into public.nextrade_cost_mappings (company_id, product_code, unit, group_id, nt_group_id, revision, created_by, updated_by)
      values ('NEXTRADE_BOOKS', p->>'product_code', p->>'unit', target_group, target_nt, 1, actor, actor) returning * into saved;
  end if;
  insert into public.nextrade_cost_mapping_events (company_id, product_code, unit, revision, actor_id, before_row, after_row)
    values ('NEXTRADE_BOOKS', saved.product_code, saved.unit, saved.revision, actor, previous, to_jsonb(saved));
  return jsonb_build_object('row', to_jsonb(saved) - 'created_by' - 'updated_by');
end $$;

revoke all on function public.hub_nt_name_key(text) from public, anon, authenticated;
revoke all on function public.hub_nt_uuid_ok(text) from public, anon, authenticated;
revoke all on function public.hub_save_nextrade_product_group(jsonb) from public, anon, authenticated;
revoke all on function public.hub_set_nextrade_group_bill_name(jsonb) from public, anon, authenticated;
revoke all on function public.hub_add_nextrade_group_estimate(jsonb) from public, anon, authenticated;
revoke all on function public.hub_set_nextrade_cost_mapping_target(jsonb) from public, anon, authenticated;
grant execute on function public.hub_nt_name_key(text) to service_role;
grant execute on function public.hub_nt_uuid_ok(text) to service_role;
grant execute on function public.hub_save_nextrade_product_group(jsonb) to service_role;
grant execute on function public.hub_set_nextrade_group_bill_name(jsonb) to service_role;
grant execute on function public.hub_add_nextrade_group_estimate(jsonb) to service_role;
grant execute on function public.hub_set_nextrade_cost_mapping_target(jsonb) to service_role;

commit;

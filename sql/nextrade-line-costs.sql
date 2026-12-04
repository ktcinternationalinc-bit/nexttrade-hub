-- NextTrade typed line costs (Max 4 Dec 2026: "things that are unknown, we have to enter things here manually" —
-- freight, customs brokerage, rolls rewinding and products with no mapping; "if there's a mapping, use the mapping;
-- if not, use the last manual").
-- ADD-ONLY. Changes no existing table, row, function, mapping, bill or invoice.
--   * new table nextrade_line_costs — a typed cost per unit for one NextTrade invoice line; append-only history,
--     the newest row for a line wins; a row with cost_per_unit NULL clears that line's typed cost
--   * new function hub_add_nextrade_line_cost(jsonb) — guarded insert (company, 1 June 2026 cut-off, window floor,
--     line still the same, nobody else saved in between)
-- Re-runnable. Needs sql/nextrade-sales-invoices.sql and sql/nextrade-own-product-groups.sql (both live).
begin;

do $$ begin
  if to_regclass('public.nextrade_sales_invoices') is null or to_regprocedure('public.hub_nt_name_key(text)') is null
    or to_regprocedure('public.hub_nt_uuid_ok(text)') is null then
    raise exception 'Install sql/nextrade-sales-invoices.sql and sql/nextrade-own-product-groups.sql first';
  end if;
end $$;

create table if not exists public.nextrade_line_costs (
  id uuid primary key default gen_random_uuid(),
  company_id text not null default 'NEXTRADE_BOOKS' check (company_id = 'NEXTRADE_BOOKS'),
  invoice_id uuid not null references public.nextrade_sales_invoices(id),
  line_index integer not null check (line_index between 0 and 999),
  line_key text not null check (length(line_key) between 1 and 200),
  unit text not null check (unit in ('lb', 'kg', 't', 'yd', 'lm', 'each')),
  cost_per_unit numeric(18,6) check (cost_per_unit is null or cost_per_unit >= 0),
  currency text not null default 'USD' check (currency = 'USD'),
  note text check (note is null or length(note) <= 500),
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists nextrade_line_costs_line on public.nextrade_line_costs (invoice_id, line_index, created_at desc);
create index if not exists nextrade_line_costs_key on public.nextrade_line_costs (line_key, unit, created_at desc);

alter table public.nextrade_line_costs enable row level security;
revoke all on public.nextrade_line_costs from public, anon, authenticated;
grant select, insert on public.nextrade_line_costs to service_role;

-- Save a typed cost (or NULL to clear it) for one line. expected_latest = the id of the newest row the person saw
-- for this line (null when none): if someone saved in between, nothing is written (NT_LINE_COST_CONFLICT).
create or replace function public.hub_add_nextrade_line_cost(p jsonb)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '5s' set statement_timeout = '15s' as $$
declare
  actor uuid; inv public.nextrade_sales_invoices%rowtype; v_index integer; v_key text; v_rate numeric; v_floor date;
  v_note text; latest uuid; saved public.nextrade_line_costs%rowtype;
begin
  if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text) > 4096
    or not public.hub_nt_uuid_ok(p->>'actor') or not public.hub_nt_uuid_ok(p->>'invoice_id')
    or jsonb_typeof(p->'line_index') is distinct from 'number' or coalesce(p->>'line_index', '') !~ '^[0-9]{1,3}$'
    or jsonb_typeof(p->'line_key') is distinct from 'string'
    or coalesce(p->>'unit', '') not in ('lb', 'kg', 't', 'yd', 'lm', 'each')
    or not (p ? 'cost_per_unit') or (p->'cost_per_unit' <> 'null'::jsonb and (jsonb_typeof(p->'cost_per_unit') <> 'string'
      or coalesce(p->>'cost_per_unit', '') !~ '^[0-9]{1,9}(\.[0-9]{1,6})?$'))
    or not (p ? 'expected_latest') or (p->'expected_latest' <> 'null'::jsonb and not public.hub_nt_uuid_ok(p->>'expected_latest'))
    or not (p ? 'floor') or (p->'floor' <> 'null'::jsonb and coalesce(p->>'floor', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    or (p ? 'note' and p->'note' <> 'null'::jsonb and jsonb_typeof(p->'note') <> 'string') then raise exception 'NT_LINE_COST_INVALID'; end if;
  begin
    v_floor := nullif(p->>'floor', '')::date;
  exception when invalid_datetime_format or datetime_field_overflow then raise exception 'NT_LINE_COST_INVALID'; end;
  actor := (p->>'actor')::uuid;
  v_index := (p->>'line_index')::integer;
  v_key := public.hub_nt_name_key(p->>'line_key');
  v_rate := case when p->'cost_per_unit' = 'null'::jsonb then null else (p->>'cost_per_unit')::numeric end;
  v_note := nullif(btrim(coalesce(p->>'note', '')), '');
  if v_key = '' or length(v_key) > 200 or length(coalesce(v_note, '')) > 500 then raise exception 'NT_LINE_COST_INVALID'; end if;
  select * into inv from public.nextrade_sales_invoices where id = (p->>'invoice_id')::uuid and company_id = 'NEXTRADE_BOOKS';
  if not found then raise exception 'NT_LINE_COST_NOT_FOUND'; end if;
  if inv.invoice_date < date '2026-06-01' or (v_floor is not null and inv.invoice_date < v_floor) then raise exception 'NT_LINE_COST_OUTSIDE'; end if;
  perform pg_advisory_xact_lock(724821, hashtext(inv.id::text || ':' || v_index::text));
  select id into latest from public.nextrade_line_costs where invoice_id = inv.id and line_index = v_index
    order by created_at desc, id desc limit 1;
  if latest is distinct from nullif(p->>'expected_latest', '')::uuid then raise exception 'NT_LINE_COST_CONFLICT'; end if;
  insert into public.nextrade_line_costs (invoice_id, line_index, line_key, unit, cost_per_unit, note, created_by)
    values (inv.id, v_index, v_key, p->>'unit', v_rate, v_note, actor) returning * into saved;
  return jsonb_build_object('row', to_jsonb(saved) - 'created_by');
end $$;

revoke all on function public.hub_add_nextrade_line_cost(jsonb) from public, anon, authenticated;
grant execute on function public.hub_add_nextrade_line_cost(jsonb) to service_role;

commit;

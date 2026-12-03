-- NT exact cost matching (version letter at release) — NexTrade orders: EXACT cost matching to supplier bill lines.
-- Adds one table and two save steps. Never changes invoices, bills, bill lines, payments or any posting.
-- Nothing is ever deleted: removing a match keeps the row as 'removed' with who, when and why.
-- Re-runnable.
begin;

-- Service-role RPCs bypass RLS, so mutation guards must also check the verified actor.
do $$ begin
  if to_regprocedure('hub_private.bill_is_payroll(uuid)') is null or to_regclass('public.users') is null then
    raise exception 'Install the existing payroll bill guard before exact cost matching';
  end if;
end $$;

create table if not exists public.nextrade_cost_matches (
  id uuid primary key default gen_random_uuid(),
  company_id text not null default 'NEXTRADE_BOOKS' check (company_id = 'NEXTRADE_BOOKS'),
  nextrade_invoice_id uuid not null references public.nextrade_sales_invoices(id),
  invoice_source_hash text not null,
  line_position integer not null check (line_position > 0),
  product_code text not null,
  sold_quantity numeric(18,3) not null check (sold_quantity > 0),
  unit text not null check (unit in ('lb','yd','lm')),
  bill_id uuid not null references public.vendor_bills(id),
  bill_line_id uuid not null references public.vendor_bill_lines(id),
  quantity numeric(18,3) not null check (quantity > 0),
  -- the bill line as it was when matched: a later change of what it IS sends the match back for review
  bill_line_qty numeric not null,
  bill_line_cost numeric not null,
  bill_line_unit text not null,
  bill_line_description text,
  state text not null default 'active' check (state in ('active','removed')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  removed_by uuid,
  removed_at timestamptz,
  remove_reason text,
  constraint nextrade_cost_matches_removed_audit check (
    (state = 'active' and removed_by is null and removed_at is null and remove_reason is null)
    or (state = 'removed' and removed_by is not null and removed_at is not null and length(btrim(coalesce(remove_reason, ''))) between 3 and 500))
);
create index if not exists nextrade_cost_matches_sale on public.nextrade_cost_matches (nextrade_invoice_id, line_position) where state = 'active';
create index if not exists nextrade_cost_matches_bill_line on public.nextrade_cost_matches (bill_line_id) where state = 'active';

alter table public.nextrade_cost_matches enable row level security;
revoke all on public.nextrade_cost_matches from public, anon, authenticated, service_role;
grant select, insert, update on public.nextrade_cost_matches to service_role;

-- The unit of a supplier bill line: its unit field, else the one unit its description states (same rule as the Hub's billLineUnit).
create or replace function public.hub_nt_bill_line_unit(u text, d text)
returns text language sql immutable security invoker set search_path = '' as $$
  select coalesce(
    case regexp_replace(lower(coalesce(u, '')), '[^a-z]', '', 'g')
      when 'lb' then 'lb' when 'lbs' then 'lb' when 'pound' then 'lb' when 'pounds' then 'lb'
      when 'kg' then 'kg' when 'kgs' then 'kg' when 'kilo' then 'kg' when 'kilos' then 'kg' when 'kilogram' then 'kg' when 'kilograms' then 'kg'
      when 'yd' then 'yd' when 'yds' then 'yd' when 'yard' then 'yd' when 'yards' then 'yd'
      when 'lm' then 'lm' when 'm' then 'lm' when 'meter' then 'lm' when 'meters' then 'lm' when 'metre' then 'lm' when 'metres' then 'lm'
      when 'linearmeter' then 'lm' when 'linearmeters' then 'lm' when 'linearmetre' then 'lm' when 'linearmetres' then 'lm' when 'lmeter' then 'lm'
      else null end,
    (select case when count(*) = 1 then min(k) else null end from (
      select 'lb' k where ' ' || regexp_replace(lower(coalesce(d, '')), '[^a-z]+', ' ', 'g') || ' ' ~ ' (lb|lbs|pound|pounds) '
      union all select 'kg' where ' ' || regexp_replace(lower(coalesce(d, '')), '[^a-z]+', ' ', 'g') || ' ' ~ ' (kg|kgs|kilo|kilos|kilogram|kilograms) '
      union all select 't' where ' ' || regexp_replace(lower(coalesce(d, '')), '[^a-z]+', ' ', 'g') || ' ' ~ ' (ton|tons|tonne|tonnes|mt) '
      union all select 'yd' where ' ' || regexp_replace(lower(coalesce(d, '')), '[^a-z]+', ' ', 'g') || ' ' ~ ' (yd|yds|yard|yards) '
      union all select 'lm' where ' ' || regexp_replace(lower(coalesce(d, '')), '[^a-z]+', ' ', 'g') || ' ' ~ ' linear (meter|meters|metre|metres) | lm '
    ) found))
$$;

-- Where a bill line's goods were, from its words: Texas = HOUSTON, Cambridge = CANADA; both or neither = unknown.
create or replace function public.hub_nt_bill_line_origin(d text)
returns text language sql immutable security invoker set search_path = '' as $$
  select case
    when t ~ ' (texas|tex) ' and t !~ ' (cambridge|cam) ' then 'HOUSTON'
    when t ~ ' (cambridge|cam) ' and t !~ ' (texas|tex) ' then 'CANADA'
    else null end
  from (select ' ' || regexp_replace(lower(coalesce(d, '')), '[^a-z]+', ' ', 'g') || ' ' as t) x
$$;

create or replace function public.hub_set_nextrade_cost_match(p jsonb)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '5s' set statement_timeout = '15s' as $$
declare
  v_actor uuid; v_role text; v_floor date; v_qty numeric; v_pos integer; v_hash text;
  inv record; ev record; sale jsonb; bill record; bl record;
  v_sold numeric; v_unit text; v_code text; v_line_unit text; v_cost numeric;
  v_sale_origin text; v_line_origin text; v_rel text; v_same_release boolean;
  v_used_line numeric; v_used_sale numeric; v_stale integer; v_row public.nextrade_cost_matches;
begin
  v_actor := (p->>'actor')::uuid;
  v_floor := nullif(p->>'floor', '')::date;
  v_pos := (p->>'line_position')::integer;
  v_hash := p->>'source_hash';
  v_qty := round((p->>'quantity')::numeric, 3);
  if v_actor is null or v_pos is null or v_pos < 1 or v_hash is null or v_qty is null or v_qty <= 0 or v_qty <> (p->>'quantity')::numeric
    then raise exception 'NT_MATCH_INVALID'; end if;

  -- One person at a time per bill line and per sale line (fixed order: bill line, then sale line).
  perform pg_advisory_xact_lock(hashtextextended('nt-cost-match-bill-line:' || (p->>'bill_line_id'), 0));
  perform pg_advisory_xact_lock(hashtextextended('nt-cost-match-sale:' || (p->>'invoice_id') || ':' || v_pos, 0));

  select * into inv from public.nextrade_sales_invoices where id = (p->>'invoice_id')::uuid;
  if not found or inv.company_id <> 'NEXTRADE_BOOKS' or inv.source_business_id <> 'ab963999-2347-4d70-9c92-1795c39c6f21'
    or inv.included is not true or inv.invoice_date < date '2026-06-01' or (v_floor is not null and inv.invoice_date < v_floor)
    or upper(coalesce(inv.status, '')) in ('VOID','VOIDED','DELETED','CANCELLED','CANCELED')
    then raise exception 'NT_MATCH_INVOICE'; end if;
  if inv.source_hash is distinct from v_hash then raise exception 'NT_MATCH_STALE'; end if;

  select coalesce(public.nextrade_cost_unit_projection(e)->'lines', e.lines) as lines into ev
    from public.nextrade_invoice_evidence e
    where invoice_id = inv.id and invoice_source_hash = inv.source_hash and company_id = 'NEXTRADE_BOOKS';
  if not found then raise exception 'NT_MATCH_INVOICE'; end if;
  if (select count(*) from jsonb_array_elements(ev.lines) x where (x.value->>'position') = v_pos::text) <> 1 then raise exception 'NT_MATCH_LINE'; end if;
  select x.value into sale from jsonb_array_elements(ev.lines) x where (x.value->>'position') = v_pos::text;
  if sale is null or sale->>'line_kind' is distinct from 'product' then raise exception 'NT_MATCH_LINE'; end if;
  v_unit := public.nextrade_cost_mapping_unit(sale->>'unit');
  v_sold := (sale->>'quantity')::numeric;
  v_code := btrim(split_part(coalesce(sale->>'description', ''), E'\n', 1));
  if v_unit not in ('lb','yd','lm') or v_sold is null or v_sold <= 0 or v_code = '' then raise exception 'NT_MATCH_LINE'; end if;

  select * into bl from public.vendor_bill_lines where id = (p->>'bill_line_id')::uuid;
  if not found then raise exception 'NT_MATCH_BILL'; end if;
  select role into v_role from public.users where id = v_actor;
  if v_role is null or (v_role <> 'super_admin' and coalesce(hub_private.bill_is_payroll(bl.bill_id), true))
    then raise exception 'NT_MATCH_FORBIDDEN'; end if;
  select * into bill from public.vendor_bills where id = bl.bill_id;
  if not found or bill.record_status <> 'active' or coalesce(bill.disputed, false) or bill.currency is distinct from inv.currency
    or not (bill.wave_business_id is null or bill.wave_business_id = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk')
    or (v_floor is not null and bill.bill_date < v_floor)
    then raise exception 'NT_MATCH_BILL'; end if;
  v_cost := coalesce(bl.cost_amount, bl.amount);
  if coalesce(bl.line_kind, '') <> 'item' or bl.qty is null or bl.qty <= 0 or v_cost is null or v_cost <= 0 then raise exception 'NT_MATCH_BILL_LINE'; end if;
  v_line_unit := public.hub_nt_bill_line_unit(bl.unit, bl.description);
  if v_line_unit is distinct from v_unit then raise exception 'NT_MATCH_UNIT'; end if;

  v_rel := upper(regexp_replace(coalesce(inv.invoice_number, ''), '[^A-Za-z0-9]', '', 'g'));
  v_sale_origin := case when v_rel like '1001%' then 'CANADA' when v_rel like '1002%' then 'HOUSTON' else null end;
  v_line_origin := public.hub_nt_bill_line_origin(bl.description);
  v_same_release := exists (select 1 from regexp_split_to_table(coalesce(bill.release_number, ''), '[,;/[:space:]]+') r
      where r <> '' and upper(regexp_replace(r, '[^A-Za-z0-9]', '', 'g')) = v_rel);
  if btrim(coalesce(bill.release_number, '')) <> '' and not v_same_release then raise exception 'NT_MATCH_RELEASE'; end if;
  -- the warehouse must be PROVEN: by the line's words, or by the bill being tied to this release
  if v_sale_origin is null then raise exception 'NT_MATCH_ORIGIN'; end if;
  if v_line_origin is not null and v_sale_origin <> v_line_origin then raise exception 'NT_MATCH_ORIGIN'; end if;
  if v_line_origin is null and not v_same_release then raise exception 'NT_MATCH_ORIGIN_UNKNOWN'; end if;

  select count(*) into v_stale from public.nextrade_cost_matches
    where nextrade_invoice_id = inv.id and line_position = v_pos and state = 'active' and invoice_source_hash <> inv.source_hash;
  if v_stale > 0 then raise exception 'NT_MATCH_STALE_MATCHES'; end if;
  select coalesce(sum(quantity), 0) into v_used_line from public.nextrade_cost_matches where bill_line_id = bl.id and state = 'active';
  if v_used_line + v_qty > bl.qty + 0.0005 then raise exception 'NT_MATCH_BILL_LINE_FULL'; end if;
  select coalesce(sum(quantity), 0) into v_used_sale from public.nextrade_cost_matches
    where nextrade_invoice_id = inv.id and line_position = v_pos and state = 'active';
  if v_used_sale + v_qty > v_sold + 0.0005 then raise exception 'NT_MATCH_SALE_FULL'; end if;

  insert into public.nextrade_cost_matches (nextrade_invoice_id, invoice_source_hash, line_position, product_code, sold_quantity, unit,
    bill_id, bill_line_id, quantity, bill_line_qty, bill_line_cost, bill_line_unit, bill_line_description, created_by)
  values (inv.id, inv.source_hash, v_pos, v_code, v_sold, v_unit, bill.id, bl.id, v_qty, bl.qty, v_cost, v_line_unit, bl.description, v_actor)
  returning * into v_row;
  return to_jsonb(v_row);
end $$;

create or replace function public.hub_remove_nextrade_cost_match(p jsonb)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '5s' set statement_timeout = '15s' as $$
declare v_actor uuid; v_role text; v_floor date; v_reason text; m public.nextrade_cost_matches; inv_date date;
begin
  v_actor := (p->>'actor')::uuid;
  v_floor := nullif(p->>'floor', '')::date;
  v_reason := btrim(coalesce(p->>'reason', ''));
  if v_actor is null or length(v_reason) < 3 or length(v_reason) > 500 then raise exception 'NT_MATCH_INVALID'; end if;
  select * into m from public.nextrade_cost_matches where id = (p->>'match_id')::uuid for update;
  if not found then raise exception 'NT_MATCH_NOT_FOUND'; end if;
  select role into v_role from public.users where id = v_actor;
  if v_role is null or (v_role <> 'super_admin' and coalesce(hub_private.bill_is_payroll(m.bill_id), true))
    then raise exception 'NT_MATCH_FORBIDDEN'; end if;
  if m.state <> 'active' then raise exception 'NT_MATCH_ALREADY_REMOVED'; end if;
  select invoice_date into inv_date from public.nextrade_sales_invoices where id = m.nextrade_invoice_id;
  if v_floor is not null and (inv_date is null or inv_date < v_floor) then raise exception 'NT_MATCH_INVOICE'; end if;
  update public.nextrade_cost_matches set state = 'removed', removed_by = v_actor, removed_at = now(), remove_reason = v_reason
    where id = m.id returning * into m;
  return to_jsonb(m);
end $$;

revoke all on function public.hub_nt_bill_line_unit(text, text) from public, anon, authenticated;
revoke all on function public.hub_nt_bill_line_origin(text) from public, anon, authenticated;
revoke all on function public.hub_set_nextrade_cost_match(jsonb) from public, anon, authenticated;
revoke all on function public.hub_remove_nextrade_cost_match(jsonb) from public, anon, authenticated;
grant execute on function public.hub_nt_bill_line_unit(text, text) to service_role;
grant execute on function public.hub_nt_bill_line_origin(text) to service_role;
grant execute on function public.hub_set_nextrade_cost_match(jsonb) to service_role;
grant execute on function public.hub_remove_nextrade_cost_match(jsonb) to service_role;

commit;

-- v55.83-AGW — Tax portal "Income & expenses": move ONE archived Wave line to another income / expense account
-- (Max 12 Dec 2026, with the Transaction history screenshot: "We have all of the breakdowns of the income, the expenses. We can change it
-- right in there."). NOT RUN on live — the super admin runs it after reading it.
-- KTC: Wave files a re-file by Wave transaction + account, so when one Wave transaction has SEVERAL lines in the same account (545 of
-- 12,872 KTC income / expense groups on live, 12 Dec: 2 to 13 lines), they move together. The move refuses unless the screen says how many
-- lines it showed the person (p_expected_lines); a different count answers 'group' with every line of the group, written nowhere.
-- Nothing in Wave and no archived line is changed or deleted. A move is a row the readers apply on top of the archive; moving the same
-- line again UPDATES that row, and every move (before -> after, who, when, why, and the row it replaced) is ADDED to a history table that
-- is never changed or deleted.
--   KTC (Wave ledger, to 31 Oct 2026): the existing table wave_history.account_refiles (live since 9 Dec; the Tax pack, Transaction history
--     and the bank reconciliation already read it). A line move = one row for that Wave transaction and that account.
--   Nextrade (Wave cash history, to 31 May 2026): NEW table wave_history.cash_line_refiles, read by tax_pack_cash_totals / _lines below.
-- Only income / expense lines move, and only to income / expense accounts: bank, card, loan and equity lines never move here, so bank
-- reconciliations and balance sheets stay exactly as they are. Payroll lines move only when the app says this person may (super admin).
-- Who may ask is checked by the app (super admin, or "Change categories" for that company); these run for the service role only.
-- Undo: sql/v55-83-AGW-portal-line-moves-ROLLBACK.sql (puts the two Nextrade readers back as they are today; keeps every table and row).
begin;

-- 1) every move, both books — rows are only ever added
create table if not exists wave_history.line_move_history (
  id bigserial primary key,
  book text not null check (book in ('ktc', 'nextrade_cash')),
  line_ref text not null,                      -- ktc: 'YYYY-MM-DD#row' (import month, row); nextrade_cash: 'import_id#row'
  wave_transaction_id text,                    -- ktc only
  original_account_key text not null,          -- the account Wave filed it under
  before_account_key text not null, before_account_name text not null,
  after_account_key text not null, after_account_name text not null,
  replaced_row jsonb,                          -- the move row this one replaced (null = first move of that line)
  moved_lines jsonb,                           -- every line that moved with it (ktc: [{month, row}]; nextrade_cash: the one line)
  reason text not null, moved_by uuid not null, moved_at timestamptz not null default now());
create index if not exists line_move_history_ref on wave_history.line_move_history (book, line_ref);
alter table wave_history.line_move_history enable row level security;
revoke all on wave_history.line_move_history from public, anon, authenticated;
grant select on wave_history.line_move_history to service_role;

-- 2) Nextrade Wave cash history: one row per moved line (import, row) -> the account it now counts under
create table if not exists wave_history.cash_line_refiles (
  import_id bigint not null, source_row integer not null,
  to_account_key text not null, to_account_name text not null,
  reason text not null, decided_by text not null, added_at timestamptz not null default now(),
  primary key (import_id, source_row));
alter table wave_history.cash_line_refiles enable row level security;
revoke all on wave_history.cash_line_refiles from public, anon, authenticated;
grant select on wave_history.cash_line_refiles to service_role;

-- 3) KTC: move one Wave line (identified by its import month and row). Answers { ok, code? ... }; never raises for a refusal.
create or replace function public.wave_history_move_line(p_month date, p_row integer, p_to_account_key text, p_expected_account text,
  p_reason text, p_by uuid, p_allow_payroll boolean default false, p_not_before date default null, p_expected_lines integer default 1)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  k record; v record; t record; v_old jsonb; v_lines integer; v_first date; v_group jsonb;
  v_pay constant text := '\m(payroll|salar(y|ies)|wages?|gross pay|employer tax(es)?|warehouse staff)\M';
begin
  if p_by is null then return jsonb_build_object('ok', false, 'code', 'who'); end if;
  if coalesce(btrim(p_reason), '') = '' then return jsonb_build_object('ok', false, 'code', 'reason'); end if;
  -- the line's own account and Wave transaction, then one move at a time for that transaction + account
  select e.account_key, d.wave_transaction_id into k
    from wave_history.imports i join wave_history.entries e using (business_id, month_start, revision)
    left join wave_history.entry_details d using (business_id, month_start, revision, source_row)
   where i.business_id = 'ktc' and i.is_current and e.month_start = p_month and e.source_row = p_row;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if coalesce(k.wave_transaction_id, '') = '' then return jsonb_build_object('ok', false, 'code', 'no_transaction'); end if;
  perform pg_advisory_xact_lock(hashtextextended('wave_line_move:ktc:' || k.account_key || ':' || k.wave_transaction_id, 0));
  select e.month_start, e.source_row, coalesce(o.counts_on, e.posted_date) as counts_on,
         e.account_key, e.account_group, d.wave_transaction_id,
         coalesce(rt.to_account_key, ra.to_account_key, e.account_key) as cur_key,
         coalesce(rt.to_account_name, ra.to_account_name, e.account_name) as cur_name,
         coalesce(rt.to_account_type, ra.to_account_type, e.account_type) as cur_type,
         coalesce(rt.to_account_group, ra.to_account_group, e.account_group) as cur_group
    into v
    from wave_history.imports i join wave_history.entries e using (business_id, month_start, revision)
    left join wave_history.entry_details d using (business_id, month_start, revision, source_row)
    left join wave_history.date_overrides o on o.business_id = d.business_id and o.wave_transaction_id = d.wave_transaction_id
    left join wave_history.account_refiles rt on rt.business_id = e.business_id and rt.from_account_key = e.account_key and rt.wave_transaction_id = d.wave_transaction_id
    left join wave_history.account_refiles ra on ra.business_id = e.business_id and ra.from_account_key = e.account_key and ra.wave_transaction_id = ''
   where i.business_id = 'ktc' and i.is_current and e.month_start = p_month and e.source_row = p_row;
  if exists (select 1 from wave_history.excluded_transactions x where x.business_id = 'ktc' and x.wave_transaction_id = v.wave_transaction_id) then
    return jsonb_build_object('ok', false, 'code', 'excluded'); end if;
  if p_not_before is not null and v.counts_on < p_not_before then return jsonb_build_object('ok', false, 'code', 'before_window'); end if;
  if v.cur_name is distinct from p_expected_account then return jsonb_build_object('ok', false, 'code', 'changed', 'account', v.cur_name); end if;
  if v.account_group not in ('Income', 'Expense') or v.cur_group not in ('Income', 'Expense') then
    return jsonb_build_object('ok', false, 'code', 'not_income_expense'); end if;
  -- the account it moves to: an income / expense account of KTC's books, with its name, type, group and kind as the archive holds them
  select e.account_key, e.account_name, e.account_type, e.account_group, e.kind into t
    from wave_history.imports i join wave_history.entries e using (business_id, month_start, revision)
   where i.business_id = 'ktc' and i.is_current and e.account_key = p_to_account_key
   order by e.posted_date desc, e.month_start desc, e.source_row desc limit 1;
  if not found then return jsonb_build_object('ok', false, 'code', 'target_not_found'); end if;
  if t.account_group not in ('Income', 'Expense') then return jsonb_build_object('ok', false, 'code', 'target_not_income_expense'); end if;
  if not coalesce(p_allow_payroll, false) and (v.cur_type = 'Payroll Expense' or v.cur_name ~* v_pay or t.account_type = 'Payroll Expense' or t.account_name ~* v_pay) then
    return jsonb_build_object('ok', false, 'code', 'payroll'); end if;
  if t.account_key = v.cur_key then return jsonb_build_object('ok', true, 'unchanged', true, 'account', v.cur_name, 'account_key', v.cur_key); end if;
  -- every line that moves with it (same Wave transaction, same account): each must be inside the person's window, and the count must be
  -- the one the screen showed them
  select count(*), min(coalesce(o.counts_on, e.posted_date)),
         jsonb_agg(jsonb_build_object('month', e.month_start, 'row', e.source_row, 'date', coalesce(o.counts_on, e.posted_date),
           'description', concat_ws(' — ', nullif(e.description, ''), nullif(d.line_description, '')), 'party', coalesce(nullif(d.vendor, ''), nullif(d.customer, '')),
           'debit_minor', e.debit_minor, 'credit_minor', e.credit_minor) order by e.month_start, e.source_row)
    into v_lines, v_first, v_group
    from wave_history.imports i join wave_history.entries e using (business_id, month_start, revision)
    join wave_history.entry_details d using (business_id, month_start, revision, source_row)
    left join wave_history.date_overrides o on o.business_id = d.business_id and o.wave_transaction_id = d.wave_transaction_id
   where i.business_id = 'ktc' and i.is_current and e.account_key = v.account_key and d.wave_transaction_id = v.wave_transaction_id;
  if p_not_before is not null and v_first < p_not_before then return jsonb_build_object('ok', false, 'code', 'before_window'); end if;
  if v_lines <> coalesce(p_expected_lines, 1) then
    return jsonb_build_object('ok', false, 'code', 'group', 'lines_moved', v_lines, 'account', v.cur_name, 'group_lines', v_group); end if;
  select to_jsonb(r) into v_old from wave_history.account_refiles r
   where r.business_id = 'ktc' and r.from_account_key = v.account_key and r.wave_transaction_id = v.wave_transaction_id;
  insert into wave_history.account_refiles (business_id, from_account_key, wave_transaction_id, to_account_key, to_account_name, to_account_type,
      to_account_group, to_kind, reason, decided_by)
    values ('ktc', v.account_key, v.wave_transaction_id, t.account_key, t.account_name, t.account_type, t.account_group, t.kind, btrim(p_reason), p_by::text)
    on conflict (business_id, from_account_key, wave_transaction_id) do update set to_account_key = excluded.to_account_key,
      to_account_name = excluded.to_account_name, to_account_type = excluded.to_account_type, to_account_group = excluded.to_account_group,
      to_kind = excluded.to_kind, reason = excluded.reason, decided_by = excluded.decided_by, added_at = now();
  insert into wave_history.line_move_history (book, line_ref, wave_transaction_id, original_account_key, before_account_key, before_account_name,
      after_account_key, after_account_name, replaced_row, moved_lines, reason, moved_by)
    values ('ktc', v.month_start::text || '#' || v.source_row::text, v.wave_transaction_id, v.account_key, v.cur_key, v.cur_name,
      t.account_key, t.account_name, v_old, (select jsonb_agg(jsonb_build_object('month', g->>'month', 'row', (g->>'row')::integer)) from jsonb_array_elements(v_group) g),
      btrim(p_reason), p_by);
  return jsonb_build_object('ok', true, 'account', t.account_name, 'account_key', t.account_key, 'before', v.cur_name, 'lines_moved', v_lines,
    'wave_transaction_id', v.wave_transaction_id);
end
$function$;
revoke all on function public.wave_history_move_line(date, integer, text, text, text, uuid, boolean, date, integer) from public, anon, authenticated;
grant execute on function public.wave_history_move_line(date, integer, text, text, text, uuid, boolean, date, integer) to service_role;

-- 4) Nextrade: move one Wave cash line (import, row). p_pnl_keys = the income / expense accounts the app counts in the P&L (it sorts
--    the accounts the same way the Tax pack does, by the Hub's mapping or the account's name).
create or replace function public.tax_pack_cash_move_line(p_import bigint, p_row integer, p_to_account_key text, p_expected_account text,
  p_pnl_keys text[], p_reason text, p_by uuid, p_allow_payroll boolean default false, p_not_before date default null)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  v record; t record; v_old jsonb;
  v_pay constant text := '\m(payroll|salar(y|ies)|wages?|gross pay|employer tax(es)?|warehouse staff)\M';
  v_keys text[] := coalesce(p_pnl_keys, '{}'::text[]);
begin
  if p_by is null then return jsonb_build_object('ok', false, 'code', 'who'); end if;
  if coalesce(btrim(p_reason), '') = '' then return jsonb_build_object('ok', false, 'code', 'reason'); end if;
  perform pg_advisory_xact_lock(hashtextextended('cash_line_move:' || coalesce(p_import, 0)::text || '#' || coalesce(p_row, 0)::text, 0));
  select e.import_id, e.source_row, e.posted_date, e.account_key, e.account_name,
         coalesce(r.to_account_key, e.account_key) as cur_key, coalesce(r.to_account_name, e.account_name) as cur_name,
         m.kind as orig_kind, mc.kind as cur_kind, r.import_id is not null as moved
    into v
    from wave_history.cash_entries e join wave_history.cash_imports i on i.id = e.import_id
    left join wave_history.cash_line_refiles r on r.import_id = e.import_id and r.source_row = e.source_row
    left join wave_history.cash_mappings m on m.account_key = e.account_key
    left join wave_history.cash_mappings mc on mc.account_key = coalesce(r.to_account_key, e.account_key)
   where i.company = 'Nextrade LLC' and i.basis = 'cash' and i.currency = 'USD' and e.import_id = p_import and e.source_row = p_row;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if p_not_before is not null and v.posted_date < p_not_before then return jsonb_build_object('ok', false, 'code', 'before_window'); end if;
  if v.cur_name is distinct from p_expected_account then return jsonb_build_object('ok', false, 'code', 'changed', 'account', v.cur_name); end if;
  if coalesce(v.orig_kind, '') in ('asset', 'liability', 'equity') or coalesce(v.cur_kind, '') in ('asset', 'liability', 'equity')
     or not (v.cur_key = any(v_keys)) or not (v.moved or v.account_key = any(v_keys)) then
    return jsonb_build_object('ok', false, 'code', 'not_income_expense'); end if;
  select e.account_key, max(e.account_name) as account_name, max(m.kind) as kind into t
    from wave_history.cash_entries e join wave_history.cash_imports i on i.id = e.import_id
    left join wave_history.cash_mappings m on m.account_key = e.account_key
   where i.company = 'Nextrade LLC' and i.basis = 'cash' and i.currency = 'USD' and e.account_key = p_to_account_key
   group by e.account_key;
  if not found then return jsonb_build_object('ok', false, 'code', 'target_not_found'); end if;
  -- back to the account Wave filed it under is always allowed (it was an income / expense line); otherwise a P&L account the app counts
  if coalesce(t.kind, '') in ('asset', 'liability', 'equity') or not (t.account_key = any(v_keys) or t.account_key = v.account_key) then
    return jsonb_build_object('ok', false, 'code', 'target_not_income_expense'); end if;
  if not coalesce(p_allow_payroll, false) and (v.cur_name ~* v_pay or t.account_name ~* v_pay) then return jsonb_build_object('ok', false, 'code', 'payroll'); end if;
  if t.account_key = v.cur_key then return jsonb_build_object('ok', true, 'unchanged', true, 'account', v.cur_name, 'account_key', v.cur_key); end if;
  select to_jsonb(r) into v_old from wave_history.cash_line_refiles r where r.import_id = v.import_id and r.source_row = v.source_row;
  insert into wave_history.cash_line_refiles (import_id, source_row, to_account_key, to_account_name, reason, decided_by)
    values (v.import_id, v.source_row, t.account_key, t.account_name, btrim(p_reason), p_by::text)
    on conflict (import_id, source_row) do update set to_account_key = excluded.to_account_key, to_account_name = excluded.to_account_name,
      reason = excluded.reason, decided_by = excluded.decided_by, added_at = now();
  insert into wave_history.line_move_history (book, line_ref, wave_transaction_id, original_account_key, before_account_key, before_account_name,
      after_account_key, after_account_name, replaced_row, moved_lines, reason, moved_by)
    values ('nextrade_cash', v.import_id::text || '#' || v.source_row::text, null, v.account_key, v.cur_key, v.cur_name,
      t.account_key, t.account_name, v_old, jsonb_build_array(jsonb_build_object('import_id', v.import_id, 'row', v.source_row)), btrim(p_reason), p_by);
  return jsonb_build_object('ok', true, 'account', t.account_name, 'account_key', t.account_key, 'before', v.cur_name, 'lines_moved', 1);
end
$function$;
revoke all on function public.tax_pack_cash_move_line(bigint, integer, text, text, text[], text, uuid, boolean, date) from public, anon, authenticated;
grant execute on function public.tax_pack_cash_move_line(bigint, integer, text, text, text[], text, uuid, boolean, date) to service_role;

-- 5) the two Nextrade readers the Tax pack uses: the same as today, plus the moves (a moved line counts under its new account)
create or replace function public.tax_pack_cash_totals(p_from date, p_to date)
returns jsonb language sql stable set search_path to '' as $function$
  select coalesce(jsonb_agg(to_jsonb(a) order by a.account_name, a.account_key), '[]'::jsonb) from (
    select coalesce(r.to_account_key, e.account_key) as account_key, max(coalesce(r.to_account_name, e.account_name)) as account_name,
      max(m.kind) as mapped_kind, sum(e.debit_minor) as debit_minor, sum(e.credit_minor) as credit_minor, count(*) as lines,
      count(r.import_id) as moved_lines
    from wave_history.cash_entries e
    join wave_history.cash_imports i on i.id = e.import_id
    left join wave_history.cash_line_refiles r on r.import_id = e.import_id and r.source_row = e.source_row
    left join wave_history.cash_mappings m on m.account_key = coalesce(r.to_account_key, e.account_key)
    where i.company = 'Nextrade LLC' and i.basis = 'cash' and i.currency = 'USD'
      and e.posted_date >= p_from and e.posted_date <= p_to
    group by coalesce(r.to_account_key, e.account_key)
  ) a;
$function$;

create or replace function public.tax_pack_cash_lines(p_from date, p_to date, p_after_import bigint, p_after_row integer, p_limit integer)
returns jsonb language sql stable set search_path to '' as $function$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.import_id, x.source_row), '[]'::jsonb) from (
    select e.import_id, e.source_row, e.posted_date, coalesce(r.to_account_key, e.account_key) as account_key,
      coalesce(r.to_account_name, e.account_name) as account_name, e.description, e.debit_minor, e.credit_minor,
      m.kind as mapped_kind, case when r.import_id is not null then e.account_name end as moved_from,
      case when r.import_id is not null then e.account_key end as moved_from_key
    from wave_history.cash_entries e
    join wave_history.cash_imports i on i.id = e.import_id
    left join wave_history.cash_line_refiles r on r.import_id = e.import_id and r.source_row = e.source_row
    left join wave_history.cash_mappings m on m.account_key = coalesce(r.to_account_key, e.account_key)
    where i.company = 'Nextrade LLC' and i.basis = 'cash' and i.currency = 'USD'
      and e.posted_date >= p_from and e.posted_date <= p_to
      and (p_after_import is null or (e.import_id, e.source_row) > (p_after_import, coalesce(p_after_row, 0)))
    order by e.import_id, e.source_row
    limit least(greatest(coalesce(p_limit, 1000), 1), 1000)
  ) x;
$function$;

commit;

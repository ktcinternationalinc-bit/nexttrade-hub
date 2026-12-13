-- v55.83-AHH — Tax portal → Bank reconciliation & statements: FIX what the comparison found, and RECONCILE on KTC's Wave record.
-- Max 13 Dec 2026: "there has to be a way to fix things ... you need to audit it"; "there has to be like a reconciled button to continue
-- until it's reconciled"; "i need to be able to change the date of this charge or update it against the statement"; "you have to give
-- me a suggestion on why it's happening".
--
-- WHAT RUNNING THIS CHANGES (it adds; nothing is dropped or emptied, and no existing row is changed by running it):
--   · NEW table wave_history.statement_fixes — every fix made from a statement, kept for good (no update, no delete): the Wave
--     transaction, what it was before and after, its lines as they were, the reason, who, when, and from which statement.
--   · NEW functions, for the Hub server only (service role), like every other acct_stmt_* write:
--       wave_stmt_fix_date       the date ONE Wave transaction counts on in the Hub (both of its sides move together);
--       wave_stmt_fix_exclude    takes ONE Wave transaction out of the Hub's record (both of its sides) — e.g. the same money twice;
--       wave_stmt_fix_undo       puts back the newest fix made from the statement (the fix itself stays in the history);
--       wave_stmt_fix_list       the fixes made from a statement, for the screen;
--       acct_stmt_reconcile_wave reconciles a KTC statement on the Wave record: the DATABASE adds up the account's Wave lines and
--                                needs the opening AND the closing to agree with the statement to the cent;
--       acct_stmt_reconcile_note reconciles with a difference left and a written note (20+ characters) — shown amber; only the
--                                super admin reopens it (the Hub server already lets only the super admin reopen a Reconciled month).
--   · acct_stmt_statements: a new column reconciled_note; the basis check also allows 'wave' and 'note'.
--   · acct_stmt_events: the action check also allows 'line_fix', 'wave_reconcile' and 'note_reconcile'.
--   · acct_stmt_reopen: as in v55.83-AHD, and it also clears the note (the note stays in the reopen history row).
-- Wave itself is never changed: a fix is a row in the Hub (wave_history.date_overrides / wave_history.excluded_transactions, the same
-- two tables the earlier approved fixes use), and every report that reads KTC's Wave record follows it (tax pack, bank statements).
--
-- A fix is allowed ONLY when all of these hold (each function checks them itself):
--   1. KTC; made from a statement that is OPEN and that the person may see (a private account needs the private switch);
--   2. the Wave transaction has a line on that statement's own account (Wave type Cash and Bank / Credit Card, and the 3-4 digits at
--      the end of the Wave account name are the end of the statement's last 4), and no other KTC account ends with those digits;
--   3. its date in the Hub — and the new date — are from 1 Jan 2026 to 31 Oct 2026 (2025 stays on its reconciled archive; from
--      1 Nov 2026 the bank feed is KTC's record), not before the person's history window, and a new date at most 62 days away;
--   4. neither date is inside a statement already RECONCILED on any bank / card account the transaction touches;
--   5. a date set earlier by an approved SQL fix (not from a statement) is never changed here;
--   6. a reason of 10+ characters. Undo works on a fix still in place whose later fixes (if any) were undone first, from the
--      statement it was made on.
-- Undo of a take-out moves the exclusion row into the history (copied there first) and out of wave_history.excluded_transactions;
-- undo of a date puts the earlier date back (or moves the override row into the history when there was none). Nothing is lost.
--
-- Needs (already live): sql/accounting-portal-statements.sql, sql/v55-83-AHD-statement-accept-archive.sql, the KTC Wave record
-- (wave_history.imports / entries / entry_details / date_overrides / excluded_transactions / account_refiles and
-- wave_history_ledger_totals). Re-runnable. Undo of this file: sql/v55-83-AHH-statement-fixes-ROLLBACK.sql (removes the new functions;
-- keeps the history table and every row). If sql/accounting-portal-statements.sql or the AHD file is ever run again, run THIS file
-- again right after (they put back the older acct_stmt_reopen and checks).

begin;

-- 1. The history of every fix made from a statement — kept for good ---------------------------------------------------------------
create table if not exists wave_history.statement_fixes (
  id bigint generated always as identity primary key,
  business_id text not null check (business_id = 'ktc'),
  wave_transaction_id text not null check (wave_transaction_id ~ '^[0-9A-Za-z_:-]{1,80}$'),
  statement_id uuid not null references public.acct_stmt_statements(id),
  kind text not null check (kind in ('date', 'exclude', 'undo')),
  undo_of bigint references wave_history.statement_fixes(id),
  before jsonb,
  after jsonb,
  lines jsonb not null,
  reason text not null check (char_length(btrim(reason)) between 10 and 500),
  fixed_by uuid not null,
  fixed_at timestamptz not null default now(),
  check ((kind = 'undo') = (undo_of is not null))
);
create index if not exists statement_fixes_txn on wave_history.statement_fixes (business_id, wave_transaction_id, id desc);
create index if not exists statement_fixes_statement on wave_history.statement_fixes (statement_id, id desc);
alter table wave_history.statement_fixes enable row level security;
revoke all on table wave_history.statement_fixes from public, anon, authenticated, service_role;
drop trigger if exists statement_fixes_kept on wave_history.statement_fixes;
create trigger statement_fixes_kept before update or delete on wave_history.statement_fixes
  for each row execute function public.acct_stmt_append_only();

-- 2. The new bases, the note, the new history actions ------------------------------------------------------------------------------
alter table public.acct_stmt_statements add column if not exists reconciled_note text;
alter table public.acct_stmt_statements drop constraint if exists acct_stmt_statements_reconciled_basis_check;
alter table public.acct_stmt_statements add constraint acct_stmt_statements_reconciled_basis_check
  check (reconciled_basis is null or (reconciled_basis in ('lines', 'archive', 'wave', 'note') and status = 'reconciled'));
alter table public.acct_stmt_statements drop constraint if exists acct_stmt_statements_reconciled_note_check;
alter table public.acct_stmt_statements add constraint acct_stmt_statements_reconciled_note_check
  check ((reconciled_note is null) = (reconciled_basis is distinct from 'note')
    and (reconciled_note is null or char_length(reconciled_note) between 20 and 1000));
alter table public.acct_stmt_events drop constraint if exists acct_stmt_events_action_check;
alter table public.acct_stmt_events add constraint acct_stmt_events_action_check
  check (action in ('create', 'file', 'closing', 'opening', 'approve_opening', 'tick', 'reconcile', 'reopen', 'void', 'open_file',
    'add_account', 'archive_accept', 'line_fix', 'wave_reconcile', 'note_reconcile'));

-- 3. Helpers (internal: no browser or server role may call them) -------------------------------------------------------------------
-- the 3-4 digits at the end of a Wave account name: "PLAT BUS CHECKING (338)" → 338, "BUSINESS CHECKING ...8907" → 8907
create or replace function wave_history.stmt_fix_digits(p_name text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(substring(btrim(p_name) from '\(([0-9]{3,4})\)$'), substring(btrim(p_name) from '\.\.\.\s*([0-9]{3,4})$'));
$$;

-- the same date override / exclusion row? (typed fields — a json text would depend on the session time zone)
create or replace function wave_history.stmt_fix_same(p_a jsonb, p_b jsonb) returns boolean
language sql stable set search_path = '' as $$
  select p_a is not null and p_b is not null and jsonb_typeof(p_a) = 'object' and jsonb_typeof(p_b) = 'object'
    and p_a->>'reason' is not distinct from p_b->>'reason'
    and (p_a->>'counts_on')::date is not distinct from (p_b->>'counts_on')::date
    and (p_a->>'added_at')::timestamptz is not distinct from (p_b->>'added_at')::timestamptz
    and (p_a->>'excluded_at')::timestamptz is not distinct from (p_b->>'excluded_at')::timestamptz;
$$;

-- every line of ONE Wave transaction in KTC's current Wave record (any date), with its account as the Hub files it
create or replace function wave_history.stmt_fix_txn(p_txn text)
returns table (month_start date, source_row integer, account_name text, account_type text, wave_date date, debit_minor bigint,
  credit_minor bigint, description text)
language sql stable security definer set search_path = '' as $$
  select e.month_start, e.source_row,
    coalesce(rt.to_account_name, ra.to_account_name, e.account_name),
    coalesce(rt.to_account_type, ra.to_account_type, e.account_type),
    e.posted_date, e.debit_minor, e.credit_minor, e.description
  from wave_history.imports i
  join wave_history.entries e using (business_id, month_start, revision)
  join wave_history.entry_details d using (business_id, month_start, revision, source_row)
  left join wave_history.account_refiles rt on rt.business_id = e.business_id and rt.from_account_key = e.account_key
    and rt.wave_transaction_id = d.wave_transaction_id
  left join wave_history.account_refiles ra on ra.business_id = e.business_id and ra.from_account_key = e.account_key
    and ra.wave_transaction_id = ''
  where i.business_id = 'ktc' and i.is_current and d.wave_transaction_id = p_txn
  order by e.month_start, e.source_row;
$$;

-- the checks every fix makes (1-4 above) → {"error": …} or {"ok": true, "lines", "wave_date", "counts_on", "excluded", "override",
-- "last_fix", "statement"}. p_new_date: the date asked for (a date fix) or null.
create or replace function wave_history.stmt_fix_check(p_statement uuid, p_txn text, p_private boolean, p_new_date date, p_not_before date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  ktc constant text := 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
  first_day constant date := '2026-01-01';
  last_day constant date := '2026-10-31';
  s public.acct_stmt_statements%rowtype;
  acc record;
  n integer; on_acct integer;
  w_date date; cur date;
  ovr wave_history.date_overrides%rowtype; has_ovr boolean;
  lines jsonb; lf jsonb;
  hit record;
begin
  select * into s from public.acct_stmt_statements where id = p_statement;
  if not found or s.company_id is distinct from ktc then return jsonb_build_object('error', 'statement'); end if;
  select * into acc from public.acct_stmt_account_list(array[ktc], coalesce(p_private, false)) a where a.account_key = s.account_key;
  if acc.account_key is null or acc.kind not in ('bank', 'card') or coalesce(acc.last_four, '') !~ '^[0-9]{4}$' then
    return jsonb_build_object('error', 'statement');
  end if;
  if s.status = 'reconciled' then return jsonb_build_object('error', 'locked'); end if;
  if s.status = 'void' then return jsonb_build_object('error', 'void'); end if;
  if p_txn is null or p_txn !~ '^[0-9A-Za-z_:-]{1,80}$' then return jsonb_build_object('error', 'no_line'); end if;

  select count(*), min(t.wave_date),
      jsonb_agg(jsonb_build_object('account', t.account_name, 'type', t.account_type, 'date', t.wave_date, 'debit_minor', t.debit_minor,
        'credit_minor', t.credit_minor, 'description', left(t.description, 200)) order by t.month_start, t.source_row)
    into n, w_date, lines from wave_history.stmt_fix_txn(p_txn) t;
  if n = 0 then return jsonb_build_object('error', 'no_line'); end if;

  -- 2. a line on this statement's own account, and no other KTC account of this kind ends with the same digits
  select count(*) into on_acct from wave_history.stmt_fix_txn(p_txn) t
    where t.account_type = case when acc.kind = 'card' then 'Credit Card' else 'Cash and Bank' end
      and wave_history.stmt_fix_digits(t.account_name) is not null
      and right(acc.last_four, char_length(wave_history.stmt_fix_digits(t.account_name))) = wave_history.stmt_fix_digits(t.account_name);
  if on_acct = 0 then return jsonb_build_object('error', 'other_account'); end if;
  if exists (select 1 from wave_history.stmt_fix_txn(p_txn) t
      cross join public.acct_stmt_account_list(array[ktc], true) o
      where t.account_type = case when acc.kind = 'card' then 'Credit Card' else 'Cash and Bank' end
        and wave_history.stmt_fix_digits(t.account_name) is not null
        and right(acc.last_four, char_length(wave_history.stmt_fix_digits(t.account_name))) = wave_history.stmt_fix_digits(t.account_name)
        and o.kind = acc.kind and o.account_key <> acc.account_key and coalesce(o.last_four, '') ~ '^[0-9]{4}$'
        and right(o.last_four, char_length(wave_history.stmt_fix_digits(t.account_name))) = wave_history.stmt_fix_digits(t.account_name)) then
    return jsonb_build_object('error', 'ambiguous');
  end if;

  -- 3. the dates
  select * into ovr from wave_history.date_overrides o where o.business_id = 'ktc' and o.wave_transaction_id = p_txn;
  has_ovr := found;
  cur := case when has_ovr then ovr.counts_on else w_date end;
  if cur < first_day or cur > last_day or (p_new_date is not null and (p_new_date < first_day or p_new_date > last_day)) then
    return jsonb_build_object('error', 'dates', 'counts_on', cur, 'new_date', p_new_date);
  end if;
  if p_not_before is not null and (cur < p_not_before or (p_new_date is not null and p_new_date < p_not_before)) then
    return jsonb_build_object('error', 'window');
  end if;
  if p_new_date is not null and abs(p_new_date - cur) > 62 then return jsonb_build_object('error', 'too_far'); end if;

  -- 4. never inside a month already reconciled on any bank / card account this transaction touches
  select r.period_from, r.period_to, o.last_four into hit
    from wave_history.stmt_fix_txn(p_txn) t
    join public.acct_stmt_account_list(array[ktc], true) o
      on o.kind = case when t.account_type = 'Credit Card' then 'card' else 'bank' end
     and coalesce(o.last_four, '') ~ '^[0-9]{4}$'
     and right(o.last_four, char_length(wave_history.stmt_fix_digits(t.account_name))) = wave_history.stmt_fix_digits(t.account_name)
    join public.acct_stmt_statements r on r.company_id = ktc and r.account_key = o.account_key and r.status = 'reconciled'
     and (cur between r.period_from and r.period_to or (p_new_date is not null and p_new_date between r.period_from and r.period_to))
    where t.account_type in ('Cash and Bank', 'Credit Card') and wave_history.stmt_fix_digits(t.account_name) is not null
    limit 1;
  if hit.period_from is not null then
    return jsonb_build_object('error', 'month_reconciled', 'period_from', hit.period_from, 'period_to', hit.period_to, 'last_four', hit.last_four);
  end if;

  select to_jsonb(f) into lf from wave_history.statement_fixes f
    where f.business_id = 'ktc' and f.wave_transaction_id = p_txn order by f.id desc limit 1;
  return jsonb_build_object('ok', true, 'lines', lines, 'wave_date', w_date, 'counts_on', cur,
    'excluded', exists (select 1 from wave_history.excluded_transactions x where x.business_id = 'ktc' and x.wave_transaction_id = p_txn),
    'override', case when has_ovr then to_jsonb(ovr) end, 'last_fix', lf,
    'statement', jsonb_build_object('id', s.id, 'company_id', s.company_id, 'account_key', s.account_key));
end;
$$;

-- 4. Change the date a Wave transaction counts on -------------------------------------------------------------------------------
create or replace function public.wave_stmt_fix_date(p_statement uuid, p_wave_transaction text, p_counts_on date, p_reason text,
  p_actor uuid, p_private boolean, p_not_before date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c jsonb; lf jsonb; o jsonb; aft jsonb; fid bigint;
  why text := btrim(coalesce(p_reason, ''));
begin
  if p_actor is null or p_counts_on is null then return jsonb_build_object('error', 'invalid'); end if;
  if char_length(why) < 10 or char_length(why) > 500 then return jsonb_build_object('error', 'reason'); end if;
  perform 1 from public.acct_stmt_statements where id = p_statement for update;
  perform pg_advisory_xact_lock(hashtext('wave_stmt_fix:' || coalesce(p_wave_transaction, '')));
  c := wave_history.stmt_fix_check(p_statement, p_wave_transaction, p_private, p_counts_on, p_not_before);
  if c ? 'error' then return c; end if;
  if (c->>'excluded')::boolean then return jsonb_build_object('error', 'already_out'); end if;
  if p_counts_on = (c->>'counts_on')::date then return jsonb_build_object('error', 'same_date'); end if;
  o := c->'override'; lf := c->'last_fix';
  if o is not null and jsonb_typeof(o) = 'object' then
    -- 5. only a date set from a statement may be changed again, and only when nothing else changed it since
    if lf is null or lf->>'kind' is distinct from 'date' or not wave_history.stmt_fix_same(lf->'after', o) then
      return jsonb_build_object('error', 'set_earlier', 'counts_on', o->>'counts_on');
    end if;
    update wave_history.date_overrides set counts_on = p_counts_on, reason = 'Statement fix: ' || why, added_at = now()
      where business_id = 'ktc' and wave_transaction_id = p_wave_transaction
      returning to_jsonb(date_overrides) into aft;
  else
    o := null;
    insert into wave_history.date_overrides (business_id, wave_transaction_id, wave_date, counts_on, reason, added_at)
      values ('ktc', p_wave_transaction, (c->>'wave_date')::date, p_counts_on, 'Statement fix: ' || why, now())
      returning to_jsonb(date_overrides) into aft;
  end if;
  insert into wave_history.statement_fixes (business_id, wave_transaction_id, statement_id, kind, before, after, lines, reason, fixed_by)
    values ('ktc', p_wave_transaction, p_statement, 'date', o, aft, c->'lines', why, p_actor) returning id into fid;
  perform public.acct_stmt_event(p_statement, c->'statement'->>'company_id', c->'statement'->>'account_key', p_actor, 'line_fix',
    jsonb_build_object('kind', 'date', 'wave_transaction_id', p_wave_transaction, 'counts_on', c->>'counts_on'),
    jsonb_build_object('kind', 'date', 'wave_transaction_id', p_wave_transaction, 'counts_on', p_counts_on, 'fix_id', fid, 'reason', why));
  return jsonb_build_object('ok', true, 'fix_id', fid, 'from', c->>'counts_on', 'to', p_counts_on, 'lines', c->'lines');
end;
$$;

-- 5. Take ONE Wave transaction out of the Hub's record (both sides) ---------------------------------------------------------------
create or replace function public.wave_stmt_fix_exclude(p_statement uuid, p_wave_transaction text, p_keep_transaction text, p_reason text,
  p_actor uuid, p_private boolean, p_not_before date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c jsonb; aft jsonb; fid bigint;
  why text := btrim(coalesce(p_reason, ''));
begin
  if p_actor is null then return jsonb_build_object('error', 'invalid'); end if;
  if char_length(why) < 10 or char_length(why) > 500 then return jsonb_build_object('error', 'reason'); end if;
  if p_keep_transaction is not null and (p_keep_transaction !~ '^[0-9A-Za-z_:-]{1,80}$' or p_keep_transaction = p_wave_transaction
      or not exists (select 1 from wave_history.stmt_fix_txn(p_keep_transaction))
      or exists (select 1 from wave_history.excluded_transactions x where x.business_id = 'ktc' and x.wave_transaction_id = p_keep_transaction)) then
    return jsonb_build_object('error', 'keep');
  end if;
  perform 1 from public.acct_stmt_statements where id = p_statement for update;
  perform pg_advisory_xact_lock(hashtext('wave_stmt_fix:' || coalesce(p_wave_transaction, '')));
  c := wave_history.stmt_fix_check(p_statement, p_wave_transaction, p_private, null, p_not_before);
  if c ? 'error' then return c; end if;
  if (c->>'excluded')::boolean then return jsonb_build_object('error', 'already_out'); end if;
  insert into wave_history.excluded_transactions (business_id, wave_transaction_id, cleanup_item_id, reason, excluded_at)
    values ('ktc', p_wave_transaction, null, 'Statement fix: ' || why, now())
    returning to_jsonb(excluded_transactions) into aft;
  insert into wave_history.statement_fixes (business_id, wave_transaction_id, statement_id, kind, before, after, lines, reason, fixed_by)
    values ('ktc', p_wave_transaction, p_statement, 'exclude', null, aft || jsonb_build_object('kept', p_keep_transaction), c->'lines', why, p_actor)
    returning id into fid;
  perform public.acct_stmt_event(p_statement, c->'statement'->>'company_id', c->'statement'->>'account_key', p_actor, 'line_fix',
    jsonb_build_object('kind', 'exclude', 'wave_transaction_id', p_wave_transaction, 'lines', c->'lines'),
    jsonb_build_object('kind', 'exclude', 'wave_transaction_id', p_wave_transaction, 'kept', p_keep_transaction, 'fix_id', fid, 'reason', why));
  return jsonb_build_object('ok', true, 'fix_id', fid, 'lines', c->'lines', 'counts_on', c->>'counts_on');
end;
$$;

-- 6. Undo the newest fix of a transaction, from the statement it was made on ---------------------------------------------------
create or replace function public.wave_stmt_fix_undo(p_statement uuid, p_fix bigint, p_reason text, p_actor uuid, p_private boolean,
  p_not_before date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  f wave_history.statement_fixes%rowtype;
  c jsonb; cur jsonb; back_to date; aft jsonb; fid bigint;
  why text := btrim(coalesce(p_reason, ''));
begin
  if p_actor is null or p_fix is null then return jsonb_build_object('error', 'invalid'); end if;
  if char_length(why) < 10 or char_length(why) > 500 then return jsonb_build_object('error', 'reason'); end if;
  perform 1 from public.acct_stmt_statements where id = p_statement for update;
  select * into f from wave_history.statement_fixes where id = p_fix;
  if not found or f.statement_id <> p_statement or f.kind = 'undo' then return jsonb_build_object('error', 'no_fix'); end if;
  perform pg_advisory_xact_lock(hashtext('wave_stmt_fix:' || f.wave_transaction_id));
  -- already undone, or a later fix of the same transaction is still in place → undo that one first
  if exists (select 1 from wave_history.statement_fixes u where u.undo_of = f.id) then return jsonb_build_object('error', 'undone'); end if;
  if exists (select 1 from wave_history.statement_fixes x where x.business_id = 'ktc' and x.wave_transaction_id = f.wave_transaction_id and x.id > f.id
      and x.kind <> 'undo' and not exists (select 1 from wave_history.statement_fixes u where u.undo_of = x.id)) then
    return jsonb_build_object('error', 'not_newest');
  end if;
  if f.kind = 'exclude' then
    c := wave_history.stmt_fix_check(p_statement, f.wave_transaction_id, p_private, null, p_not_before);
    if c ? 'error' then return c; end if;
    select to_jsonb(x) into cur from wave_history.excluded_transactions x where x.business_id = 'ktc' and x.wave_transaction_id = f.wave_transaction_id;
    if not wave_history.stmt_fix_same(cur, f.after - 'kept') then return jsonb_build_object('error', 'changed_elsewhere'); end if;
    insert into wave_history.statement_fixes (business_id, wave_transaction_id, statement_id, kind, undo_of, before, after, lines, reason, fixed_by)
      values ('ktc', f.wave_transaction_id, p_statement, 'undo', f.id, cur, null, c->'lines', why, p_actor) returning id into fid;
    delete from wave_history.excluded_transactions where business_id = 'ktc' and wave_transaction_id = f.wave_transaction_id;
  else
    back_to := coalesce((f.before->>'counts_on')::date, (f.after->>'wave_date')::date);
    c := wave_history.stmt_fix_check(p_statement, f.wave_transaction_id, p_private, back_to, p_not_before);
    if c ? 'error' then return c; end if;
    if (c->>'excluded')::boolean then return jsonb_build_object('error', 'already_out'); end if;
    cur := c->'override';
    if not wave_history.stmt_fix_same(cur, f.after) then return jsonb_build_object('error', 'changed_elsewhere'); end if;
    if f.before is null then
      insert into wave_history.statement_fixes (business_id, wave_transaction_id, statement_id, kind, undo_of, before, after, lines, reason, fixed_by)
        values ('ktc', f.wave_transaction_id, p_statement, 'undo', f.id, cur, null, c->'lines', why, p_actor) returning id into fid;
      delete from wave_history.date_overrides where business_id = 'ktc' and wave_transaction_id = f.wave_transaction_id;
    else
      update wave_history.date_overrides set counts_on = (f.before->>'counts_on')::date, reason = f.before->>'reason',
          added_at = (f.before->>'added_at')::timestamptz
        where business_id = 'ktc' and wave_transaction_id = f.wave_transaction_id
        returning to_jsonb(date_overrides) into aft;
      insert into wave_history.statement_fixes (business_id, wave_transaction_id, statement_id, kind, undo_of, before, after, lines, reason, fixed_by)
        values ('ktc', f.wave_transaction_id, p_statement, 'undo', f.id, cur, aft, c->'lines', why, p_actor) returning id into fid;
    end if;
  end if;
  perform public.acct_stmt_event(p_statement, c->'statement'->>'company_id', c->'statement'->>'account_key', p_actor, 'line_fix',
    jsonb_build_object('kind', f.kind, 'wave_transaction_id', f.wave_transaction_id, 'fix_id', f.id),
    jsonb_build_object('kind', 'undo', 'wave_transaction_id', f.wave_transaction_id, 'undo_of', f.id, 'fix_id', fid, 'reason', why));
  return jsonb_build_object('ok', true, 'fix_id', fid, 'undo_of', f.id, 'kind', f.kind, 'lines', c->'lines');
end;
$$;

-- 7. The fixes made from a statement (for the screen) ------------------------------------------------------------------------------
create or replace function public.wave_stmt_fix_list(p_statement uuid, p_private boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.acct_stmt_statements%rowtype;
begin
  select * into s from public.acct_stmt_statements where id = p_statement;
  if not found or not exists (select 1 from public.acct_stmt_account_list(array[s.company_id], coalesce(p_private, false)) a
      where a.account_key = s.account_key) then
    return jsonb_build_object('error', 'statement');
  end if;
  return jsonb_build_object('ok', true, 'fixes', coalesce((
    select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'wave_transaction_id', f.wave_transaction_id, 'undo_of', f.undo_of,
        'before', f.before, 'after', f.after, 'lines', f.lines, 'reason', f.reason, 'fixed_by', f.fixed_by, 'fixed_by_name', u.name,
        'fixed_at', f.fixed_at,
        'undone', exists (select 1 from wave_history.statement_fixes u where u.undo_of = f.id),
        'can_undo', f.kind <> 'undo' and not exists (select 1 from wave_history.statement_fixes u where u.undo_of = f.id)
          and not exists (select 1 from wave_history.statement_fixes x where x.business_id = f.business_id
            and x.wave_transaction_id = f.wave_transaction_id and x.id > f.id and x.kind <> 'undo'
            and not exists (select 1 from wave_history.statement_fixes u where u.undo_of = x.id))) order by f.id desc)
    from wave_history.statement_fixes f left join public.users u on u.id = f.fixed_by
    where f.statement_id = p_statement), '[]'::jsonb));
end;
$$;

-- 8. Reconcile a KTC statement on the Wave record --------------------------------------------------------------------------------
-- p_names: the Wave account names of this account (the server finds them by the last digits; the database checks each one, and that
-- none is missing). The database adds up those accounts' Wave lines — date fixes, take-outs and moves applied — and reconciles only
-- when the Wave opening equals the statement's opening AND the Wave closing equals the statement's closing, to the cent.
create or replace function public.acct_stmt_reconcile_wave(p_statement uuid, p_revision integer, p_actor uuid, p_private boolean, p_names text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ktc constant text := 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
  s public.acct_stmt_statements%rowtype;
  acc record; prev record;
  wtype text; nm text; dg text;
  want text[]; opening bigint;
  w_open bigint; w_in bigint; w_out bigint; w_lines integer; w_close bigint;
  sig text;
begin
  if p_actor is null then return jsonb_build_object('error', 'invalid'); end if;
  begin
    s := public.acct_stmt_lock(p_statement, p_revision, p_private, false);
  exception when sqlstate 'P0001' then return jsonb_build_object('error', replace(sqlerrm, 'acct_stmt:', '')); end;
  if s.company_id is distinct from ktc then return jsonb_build_object('error', 'no_wave'); end if;
  select * into acc from public.acct_stmt_account_list(array[ktc], p_private) a where a.account_key = s.account_key;
  if acc.account_key is null or acc.kind not in ('bank', 'card') or coalesce(acc.last_four, '') !~ '^[0-9]{4}$' then return jsonb_build_object('error', 'no_wave'); end if;
  if s.period_to < '2026-01-01' or s.period_to > '2026-10-31' or s.period_from < '2025-12-01' then
    return jsonb_build_object('error', 'wave_dates');
  end if;
  if s.closing_minor is null then return jsonb_build_object('error', 'no_closing'); end if;
  if exists (select 1 from public.acct_stmt_cleared c where c.statement_id = s.id and c.removed_at is null) then
    return jsonb_build_object('error', 'has_ticks');
  end if;
  wtype := case when acc.kind = 'card' then 'Credit Card' else 'Cash and Bank' end;

  -- the Wave accounts of this account: every name given ends with digits that end the last 4, no other KTC account of this kind ends
  -- with them, and no Wave account of this type that ends with them is left out
  if p_names is null or cardinality(p_names) = 0 or cardinality(p_names) > 6 then return jsonb_build_object('error', 'wave_account'); end if;
  foreach nm in array p_names loop
    dg := wave_history.stmt_fix_digits(nm);
    if dg is null or right(acc.last_four, char_length(dg)) <> dg then return jsonb_build_object('error', 'wave_account'); end if;
    if exists (select 1 from public.acct_stmt_account_list(array[ktc], true) o where o.kind = acc.kind and o.account_key <> acc.account_key
        and coalesce(o.last_four, '') ~ '^[0-9]{4}$' and right(o.last_four, char_length(dg)) = dg) then
      return jsonb_build_object('error', 'wave_account');
    end if;
  end loop;
  select coalesce(array_agg(distinct t.v->>'account_name'), '{}') into want
    from jsonb_array_elements(public.wave_history_ledger_totals('ktc', '2000-01-01', s.period_to)) t(v)
    where t.v->>'account_type' = wtype and wave_history.stmt_fix_digits(t.v->>'account_name') is not null
      and right(acc.last_four, char_length(wave_history.stmt_fix_digits(t.v->>'account_name'))) = wave_history.stmt_fix_digits(t.v->>'account_name');
  if cardinality(want) = 0 or exists (select 1 from unnest(want) w where not (w = any(p_names)))
      or exists (select 1 from unnest(p_names) p where not (p = any(want))) then
    return jsonb_build_object('error', 'wave_account');
  end if;

  -- the opening: the previous statement's closing (reconciled, not Recheck), or a typed and approved first opening
  select * into prev from public.acct_stmt_prior(s.id);
  if prev.id is not null then
    if prev.status <> 'reconciled' then return jsonb_build_object('error', 'prior_open', 'prior_to', prev.period_to); end if;
    if public.acct_stmt_effective(prev.id) <> 'reconciled' then return jsonb_build_object('error', 'prior_recheck', 'prior_to', prev.period_to); end if;
    if s.opening_minor is not null and s.opening_minor <> prev.closing_minor then
      return jsonb_build_object('error', 'chain_break', 'prior_closing', prev.closing_minor, 'opening', s.opening_minor);
    end if;
    opening := prev.closing_minor;
  else
    if s.opening_source is distinct from 'typed' then return jsonb_build_object('error', 'no_opening'); end if;
    if s.opening_approved_at is null then return jsonb_build_object('error', 'opening_not_approved'); end if;
    opening := s.opening_minor;
  end if;

  -- the Wave record, added up here: bank = debit − credit, card (what is owed) = credit − debit
  select coalesce(sum(case when acc.kind = 'card' then (t.v->>'credit_minor')::bigint - (t.v->>'debit_minor')::bigint
                           else (t.v->>'debit_minor')::bigint - (t.v->>'credit_minor')::bigint end), 0)
    into w_open from jsonb_array_elements(public.wave_history_ledger_totals('ktc', '2000-01-01', s.period_from - 1)) t(v)
    where t.v->>'account_type' = wtype and t.v->>'account_name' = any(p_names);
  select coalesce(sum((t.v->>'debit_minor')::bigint), 0), coalesce(sum((t.v->>'credit_minor')::bigint), 0), coalesce(sum((t.v->>'lines')::integer), 0)
    into w_in, w_out, w_lines from jsonb_array_elements(public.wave_history_ledger_totals('ktc', s.period_from, s.period_to)) t(v)
    where t.v->>'account_type' = wtype and t.v->>'account_name' = any(p_names);
  w_close := w_open + case when acc.kind = 'card' then w_out - w_in else w_in - w_out end;
  if opening <> w_open or s.closing_minor <> w_close then
    return jsonb_build_object('error', 'wave_difference', 'opening', opening, 'wave_opening', w_open,
      'closing', s.closing_minor, 'wave_closing', w_close);
  end if;

  sig := encode(sha256(convert_to(jsonb_build_array('acct-stmt-wave-v1', s.id, s.period_from, s.period_to, opening, s.closing_minor,
    (select jsonb_agg(x order by x) from unnest(p_names) x), w_in, w_out, w_lines)::text, 'UTF8')), 'hex');
  update public.acct_stmt_statements set status = 'reconciled', opening_minor = opening,
    opening_source = coalesce(s.opening_source, 'carried'), reconciled_basis = 'wave', reconciled_note = null,
    reconciled_by = p_actor, reconciled_at = now(), reconciled_signature = sig, revision = revision + 1
  where id = s.id;
  perform public.acct_stmt_event(s.id, s.company_id, s.account_key, p_actor, 'wave_reconcile',
    jsonb_build_object('status', s.status),
    jsonb_build_object('status', 'reconciled', 'basis', 'wave', 'opening_minor', opening, 'closing_minor', s.closing_minor,
      'wave_debit_minor', w_in, 'wave_credit_minor', w_out, 'wave_lines', w_lines, 'wave_accounts', to_jsonb(p_names), 'signature', sig));
  return jsonb_build_object('ok', true, 'revision', s.revision + 1, 'signature', sig, 'basis', 'wave');
end;
$$;

-- 9. Reconcile with a note (a difference is left; the note says why) --------------------------------------------------------------
create or replace function public.acct_stmt_reconcile_note(p_statement uuid, p_revision integer, p_actor uuid, p_private boolean, p_note text,
  p_hub_closing bigint, p_source text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.acct_stmt_statements%rowtype;
  prev record; opening bigint; sig text;
  note text := btrim(coalesce(p_note, ''));
begin
  if p_actor is null then return jsonb_build_object('error', 'invalid'); end if;
  if char_length(note) < 20 or char_length(note) > 1000 then return jsonb_build_object('error', 'note'); end if;
  if p_hub_closing is not null and abs(p_hub_closing) > 99999999999999 then return jsonb_build_object('error', 'invalid'); end if;
  begin
    s := public.acct_stmt_lock(p_statement, p_revision, p_private, false);
  exception when sqlstate 'P0001' then return jsonb_build_object('error', replace(sqlerrm, 'acct_stmt:', '')); end;
  if s.closing_minor is null then return jsonb_build_object('error', 'no_closing'); end if;
  select * into prev from public.acct_stmt_prior(s.id);
  if prev.id is not null then
    if prev.status <> 'reconciled' then return jsonb_build_object('error', 'prior_open', 'prior_to', prev.period_to); end if;
    if public.acct_stmt_effective(prev.id) <> 'reconciled' then return jsonb_build_object('error', 'prior_recheck', 'prior_to', prev.period_to); end if;
    if s.opening_minor is not null and s.opening_minor <> prev.closing_minor then
      return jsonb_build_object('error', 'chain_break', 'prior_closing', prev.closing_minor, 'opening', s.opening_minor);
    end if;
    opening := prev.closing_minor;
  else
    if s.opening_source is distinct from 'typed' then return jsonb_build_object('error', 'no_opening'); end if;
    if s.opening_approved_at is null then return jsonb_build_object('error', 'opening_not_approved'); end if;
    opening := s.opening_minor;
  end if;
  sig := encode(sha256(convert_to(jsonb_build_array('acct-stmt-note-v1', s.id, opening, s.closing_minor, p_hub_closing, md5(note))::text, 'UTF8')), 'hex');
  update public.acct_stmt_statements set status = 'reconciled', opening_minor = opening,
    opening_source = coalesce(s.opening_source, 'carried'), reconciled_basis = 'note', reconciled_note = note,
    reconciled_by = p_actor, reconciled_at = now(), reconciled_signature = sig, revision = revision + 1
  where id = s.id;
  perform public.acct_stmt_event(s.id, s.company_id, s.account_key, p_actor, 'note_reconcile',
    jsonb_build_object('status', s.status),
    jsonb_build_object('status', 'reconciled', 'basis', 'note', 'note', note, 'opening_minor', opening, 'closing_minor', s.closing_minor,
      'hub_closing_minor', p_hub_closing, 'difference_minor', case when p_hub_closing is null then null else s.closing_minor - p_hub_closing end,
      'hub_source', left(coalesce(p_source, ''), 40), 'signature', sig));
  return jsonb_build_object('ok', true, 'revision', s.revision + 1, 'signature', sig, 'basis', 'note');
end;
$$;

-- 10. Reopen: as in v55.83-AHD, and it also clears the note (kept in the reopen history row) -------------------------------------
create or replace function public.acct_stmt_reopen(p_statement uuid, p_revision integer, p_actor uuid, p_private boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.acct_stmt_statements%rowtype;
begin
  if p_reason is null or char_length(btrim(p_reason)) < 5 or char_length(p_reason) > 300 then return jsonb_build_object('error', 'reason'); end if;
  begin
    s := public.acct_stmt_lock(p_statement, p_revision, p_private, true);
  exception when sqlstate 'P0001' then return jsonb_build_object('error', replace(sqlerrm, 'acct_stmt:', '')); end;
  if s.status <> 'reconciled' then return jsonb_build_object('error', 'not_reconciled'); end if;
  update public.acct_stmt_statements set status = 'open', reconciled_by = null, reconciled_at = null, reconciled_signature = null,
    reconciled_basis = null, reconciled_note = null,
    opening_minor = case when s.opening_source in ('carried', 'archive') then null else s.opening_minor end,
    opening_source = case when s.opening_source in ('carried', 'archive') then null else s.opening_source end,
    revision = revision + 1 where id = s.id;
  perform public.acct_stmt_event(s.id, s.company_id, s.account_key, p_actor, 'reopen',
    jsonb_build_object('status', 'reconciled', 'reconciled_by', s.reconciled_by, 'reconciled_at', s.reconciled_at,
      'signature', s.reconciled_signature, 'opening_minor', s.opening_minor, 'opening_source', s.opening_source,
      'basis', coalesce(s.reconciled_basis, 'lines'), 'note', s.reconciled_note),
    jsonb_build_object('status', 'open', 'reason', btrim(p_reason)));
  return jsonb_build_object('ok', true, 'revision', s.revision + 1);
end;
$$;

-- 11. Who may call what: the Hub server (service role) only. The helpers: nobody but the owner. ---------------------------------
revoke all on function wave_history.stmt_fix_digits(text) from public, anon, authenticated, service_role;
revoke all on function wave_history.stmt_fix_same(jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function wave_history.stmt_fix_txn(text) from public, anon, authenticated, service_role;
revoke all on function wave_history.stmt_fix_check(uuid, text, boolean, date, date) from public, anon, authenticated, service_role;
revoke all on function public.wave_stmt_fix_date(uuid, text, date, text, uuid, boolean, date) from public, anon, authenticated, service_role;
grant execute on function public.wave_stmt_fix_date(uuid, text, date, text, uuid, boolean, date) to service_role;
revoke all on function public.wave_stmt_fix_exclude(uuid, text, text, text, uuid, boolean, date) from public, anon, authenticated, service_role;
grant execute on function public.wave_stmt_fix_exclude(uuid, text, text, text, uuid, boolean, date) to service_role;
revoke all on function public.wave_stmt_fix_undo(uuid, bigint, text, uuid, boolean, date) from public, anon, authenticated, service_role;
grant execute on function public.wave_stmt_fix_undo(uuid, bigint, text, uuid, boolean, date) to service_role;
revoke all on function public.wave_stmt_fix_list(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.wave_stmt_fix_list(uuid, boolean) to service_role;
revoke all on function public.acct_stmt_reconcile_wave(uuid, integer, uuid, boolean, text[]) from public, anon, authenticated, service_role;
grant execute on function public.acct_stmt_reconcile_wave(uuid, integer, uuid, boolean, text[]) to service_role;
revoke all on function public.acct_stmt_reconcile_note(uuid, integer, uuid, boolean, text, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.acct_stmt_reconcile_note(uuid, integer, uuid, boolean, text, bigint, text) to service_role;
revoke all on function public.acct_stmt_reopen(uuid, integer, uuid, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.acct_stmt_reopen(uuid, integer, uuid, boolean, text) to service_role;

commit;

-- Read-back (run after; read-only):
-- select conname, pg_get_constraintdef(oid) from pg_constraint where conname in ('acct_stmt_statements_reconciled_basis_check',
--   'acct_stmt_statements_reconciled_note_check', 'acct_stmt_events_action_check');
-- select has_function_privilege('service_role', 'public.wave_stmt_fix_exclude(uuid,text,text,text,uuid,boolean,date)', 'execute') as server,
--   has_function_privilege('authenticated', 'public.wave_stmt_fix_exclude(uuid,text,text,text,uuid,boolean,date)', 'execute') as browser; -- true, false
-- select count(*) from wave_history.statement_fixes;                                        -- 0 (until a fix is made)
-- select count(*) from wave_history.excluded_transactions where business_id = 'ktc';        -- unchanged by running this file
-- select count(*) from wave_history.date_overrides where business_id = 'ktc';               -- unchanged by running this file

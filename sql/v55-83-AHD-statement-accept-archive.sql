-- v55.83-AHD — Tax portal → Bank reconciliation & statements: a 2025 KTC month that the archive shows as reconciled is ACCEPTED as
-- reconciled when its uploaded bank statement agrees with it. Max 12 Dec 2026: "I want you to finish the SQL on the statements. Finish it."
-- and "If something was previously reconciled and I upload the statements, just leave them as previously reconciled. There's no need to
-- re-reconcile them again." Anything that does not agree stays as it is and shows "Recheck" with the concrete difference: no plug entry,
-- no line moved or re-categorised, never "reconciled" only because an upload worked.
--
-- acct_stmt_accept_archive accepts a statement ONLY when every one of these holds (it checks each one itself):
--   1. the statement is open, visible to the person (a private account needs the private switch) and at the revision the screen read
--      (acct_stmt_lock, the same check as every other acct_stmt_* write);
--   2. it is KTC's, a BANK account (never a card, never another company), and the only KTC bank account with those last 4 digits — the
--      archive is kept per last 4 digits, so an account that shares them is never matched to it;
--   3. no line is ticked on it (a month is reconciled either by its lines or from the archive, never a mix);
--   4. its own dates line up with the archive month it ENDS in: it ends at most 3 days before that month's last day and starts within 3
--      days of its first day (bank statements end on a business day: 1–30 May then 31 May – 30 Jun; 1–29 Aug then 30 Aug – 30 Sep;
--      1–28 Nov then 29 Nov – 31 Dec). No other month is guessed and no date is moved;
--   5. that archive month is reconciled and verified (tax_pack_archive_reconciliations: its evidence signature still matches) with a
--      difference of 0.00, and its numbers are given (monthly_bank_ktc_archive_statement gives them only for such a month);
--   6. the statement's closing equals the archive closing TO THE CENT (and an opening typed on it, if any, equals the archive opening);
--   7. the chain holds: the previous statement of this account is reconciled (not Recheck) and its closing equals this month's archive
--      opening; with no previous statement, the previous archive month (if there is one) is reconciled and its closing equals this
--      opening — with no earlier archive month, the archive's own opening starts the chain.
-- Then it records: status reconciled, basis 'archive', the archive opening (opening source 'archive'; an equal opening typed on the first
-- statement keeps its source 'typed' and its approval), who, when, a signature, and ONE
-- history row 'archive_accept' (before and after), the way acct_stmt_reconcile records 'reconcile'. Reopen clears the basis and the
-- archive opening (as it does for a carried opening), so the month can be reconciled again by its lines.
--
-- WHAT RUNNING THIS CHANGES (adds only: nothing is dropped, emptied or deleted, and no existing row is changed):
--   · acct_stmt_statements: a new column reconciled_basis ('lines' | 'archive'; empty = by its lines, as before) with its check;
--     the opening-source check (acct_stmt_statements_opening_source_check, as on live) also allows 'archive';
--   · acct_stmt_events: the action check (acct_stmt_events_action_check, as on live) also allows 'archive_accept';
--   · a new function acct_stmt_accept_archive — the Hub server only (service role), like the other acct_stmt_* writes;
--   · acct_stmt_reopen: as before, and it also clears the archive basis and the archive opening.
-- Needs (all already live): sql/accounting-portal-statements.sql, sql/ktc-archive-reconcile.sql (tax_pack_archive_reconciliations),
-- sql/monthly-bank-statements.sql (monthly_bank_ktc_archive_statement).
-- Re-runnable: "if not exists" / "create or replace" / each check dropped and added again inside the one transaction.
-- Undo: sql/v55-83-AHD-statement-accept-archive-ROLLBACK.sql (removes the new function; keeps every row and every acceptance made).
-- Order: if sql/accounting-portal-statements.sql is ever run again, run THIS file again right after it (that file puts back the older
-- acct_stmt_reopen, which does not know the archive basis; until this file runs again, reopening an accepted month is refused, nothing breaks).

begin;

-- 1. The basis of a reconciliation, and the two widened checks ---------------------------------------------------------------------
alter table public.acct_stmt_statements add column if not exists reconciled_basis text;
alter table public.acct_stmt_statements drop constraint if exists acct_stmt_statements_reconciled_basis_check;
alter table public.acct_stmt_statements add constraint acct_stmt_statements_reconciled_basis_check
  check (reconciled_basis is null or (reconciled_basis in ('lines', 'archive') and status = 'reconciled'));
alter table public.acct_stmt_statements drop constraint if exists acct_stmt_statements_opening_source_check;
alter table public.acct_stmt_statements add constraint acct_stmt_statements_opening_source_check
  check (opening_source in ('typed', 'carried', 'archive'));
alter table public.acct_stmt_events drop constraint if exists acct_stmt_events_action_check;
alter table public.acct_stmt_events add constraint acct_stmt_events_action_check
  check (action in ('create', 'file', 'closing', 'opening', 'approve_opening', 'tick', 'reconcile', 'reopen', 'void', 'open_file',
    'add_account', 'archive_accept'));

-- 2. Accept a statement from the 2025 KTC archive --------------------------------------------------------------------------------------
create or replace function public.acct_stmt_accept_archive(p_statement uuid, p_revision integer, p_actor uuid, p_private boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  ktc constant text := 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
  s public.acct_stmt_statements%rowtype;
  acc record;
  prev record;
  same_four integer;
  m date; m_end date; pm date;
  arow jsonb; a jsonb; prow jsonb; pa jsonb;
  a_open bigint; a_close bigint;
  sig text;
begin
  if p_actor is null then return jsonb_build_object('error', 'invalid'); end if;
  begin
    s := public.acct_stmt_lock(p_statement, p_revision, p_private, false);
  exception when sqlstate 'P0001' then return jsonb_build_object('error', replace(sqlerrm, 'acct_stmt:', '')); end;

  -- 2. KTC, a bank account, the only KTC bank account with these last 4 digits
  if s.company_id is distinct from ktc then return jsonb_build_object('error', 'no_archive'); end if;
  select * into acc from public.acct_stmt_account_list(array[s.company_id], p_private) x where x.account_key = s.account_key;
  if acc.kind is distinct from 'bank' or coalesce(acc.last_four, '') !~ '^[0-9]{4}$' then return jsonb_build_object('error', 'archive_account'); end if;
  select count(*) into same_four from public.acct_stmt_account_list(array[ktc], true) x where x.kind = 'bank' and x.last_four = acc.last_four;
  if same_four <> 1 then return jsonb_build_object('error', 'archive_account'); end if;

  -- 3. never a mix of ticked lines and the archive
  if exists (select 1 from public.acct_stmt_cleared c where c.statement_id = s.id and c.removed_at is null) then
    return jsonb_build_object('error', 'has_ticks');
  end if;
  if s.closing_minor is null then return jsonb_build_object('error', 'no_closing'); end if;

  -- 4. the statement's own dates against the archive month it ends in
  m := date_trunc('month', s.period_to)::date;
  m_end := (m + interval '1 month' - interval '1 day')::date;
  if s.period_to < m_end - 3 or s.period_from < m - 3 or s.period_from > m + 3 then
    return jsonb_build_object('error', 'archive_dates', 'period_from', s.period_from, 'period_to', s.period_to, 'archive_from', m, 'archive_to', m_end);
  end if;

  -- 5. the archive month: reconciled, verified, difference 0.00, with its own numbers
  begin
    select r.v into arow from jsonb_array_elements(public.tax_pack_archive_reconciliations(m, m_end)) as r(v)
      where r.v->>'account_mask' = acc.last_four and left(r.v->>'month', 7) = to_char(m, 'YYYY-MM') limit 1;
    a := public.monthly_bank_ktc_archive_statement(m, acc.last_four);
  exception when undefined_function or undefined_table or invalid_schema_name then
    return jsonb_build_object('error', 'no_archive');
  end;
  if arow is null then return jsonb_build_object('error', 'no_archive', 'month', m); end if;
  if arow->>'status' is distinct from 'reconciled' or jsonb_typeof(arow->'difference_cents') is distinct from 'number'
    or (arow->>'difference_cents')::numeric <> 0 or a is null
    or jsonb_typeof(a->'opening') is distinct from 'number' or jsonb_typeof(a->'closing') is distinct from 'number' then
    return jsonb_build_object('error', 'archive_not_reconciled', 'month', m);
  end if;
  a_open := (a->>'opening')::bigint;
  a_close := (a->>'closing')::bigint;

  -- 6. the closing to the cent (and a typed opening, if any)
  if s.closing_minor <> a_close then
    return jsonb_build_object('error', 'archive_difference', 'difference', s.closing_minor - a_close, 'closing', s.closing_minor,
      'archive_closing', a_close, 'month', m);
  end if;
  if s.opening_minor is not null and s.opening_minor <> a_open then
    return jsonb_build_object('error', 'archive_opening', 'opening', s.opening_minor, 'archive_opening', a_open);
  end if;

  -- 7. the chain
  select * into prev from public.acct_stmt_prior(s.id);
  if prev.id is not null then
    if prev.status <> 'reconciled' then return jsonb_build_object('error', 'prior_open', 'prior_to', prev.period_to); end if;
    if public.acct_stmt_effective(prev.id) <> 'reconciled' then return jsonb_build_object('error', 'prior_recheck', 'prior_to', prev.period_to); end if;
    if prev.closing_minor is distinct from a_open then
      return jsonb_build_object('error', 'archive_chain', 'prior_to', prev.period_to, 'prior_closing', prev.closing_minor, 'archive_opening', a_open);
    end if;
  else
    pm := (m - interval '1 month')::date;
    begin
      select r.v into prow from jsonb_array_elements(public.tax_pack_archive_reconciliations(pm, m - 1)) as r(v)
        where r.v->>'account_mask' = acc.last_four and left(r.v->>'month', 7) = to_char(pm, 'YYYY-MM') limit 1;
      if prow is not null then pa := public.monthly_bank_ktc_archive_statement(pm, acc.last_four); end if;
    exception when undefined_function or undefined_table or invalid_schema_name then
      return jsonb_build_object('error', 'no_archive');
    end;
    if prow is not null and (prow->>'status' is distinct from 'reconciled' or pa is null
        or jsonb_typeof(pa->'closing') is distinct from 'number' or (pa->>'closing')::bigint <> a_open) then
      return jsonb_build_object('error', 'archive_chain', 'archive_prior_month', pm,
        'prior_closing', case when jsonb_typeof(pa->'closing') = 'number' then (pa->>'closing')::bigint end, 'archive_opening', a_open);
    end if;
  end if;

  -- accepted: who, when, the archive basis and opening, a signature of what was compared, and one history row
  sig := encode(sha256(convert_to(jsonb_build_array('acct-stmt-archive-v1', s.id, s.period_from, s.period_to, a_open, s.closing_minor,
    m, acc.last_four, arow->'matched_count', a->'verifiedAt')::text, 'UTF8')), 'hex');
  update public.acct_stmt_statements set status = 'reconciled', opening_minor = a_open,
    opening_source = case when s.opening_source = 'typed' then 'typed' else 'archive' end,
    reconciled_basis = 'archive', reconciled_by = p_actor, reconciled_at = now(), reconciled_signature = sig, revision = revision + 1
  where id = s.id;
  perform public.acct_stmt_event(s.id, s.company_id, s.account_key, p_actor, 'archive_accept',
    jsonb_build_object('status', s.status, 'opening_minor', s.opening_minor, 'opening_source', s.opening_source),
    jsonb_build_object('status', 'reconciled', 'basis', 'archive', 'month', m, 'opening_minor', a_open,
      'opening_source', case when s.opening_source = 'typed' then 'typed' else 'archive' end,
      'closing_minor', s.closing_minor, 'difference_minor', 0, 'archive_matched_count', arow->'matched_count', 'signature', sig));
  return jsonb_build_object('ok', true, 'revision', s.revision + 1, 'signature', sig, 'basis', 'archive');
end;
$$;

-- 3. Reopen: as before, and it also clears the archive basis and the archive opening -------------------------------------------------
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
    reconciled_basis = null,
    opening_minor = case when s.opening_source in ('carried', 'archive') then null else s.opening_minor end,
    opening_source = case when s.opening_source in ('carried', 'archive') then null else s.opening_source end,
    revision = revision + 1 where id = s.id;
  perform public.acct_stmt_event(s.id, s.company_id, s.account_key, p_actor, 'reopen',
    jsonb_build_object('status', 'reconciled', 'reconciled_by', s.reconciled_by, 'reconciled_at', s.reconciled_at,
      'signature', s.reconciled_signature, 'opening_minor', s.opening_minor, 'opening_source', s.opening_source,
      'basis', coalesce(s.reconciled_basis, 'lines')),
    jsonb_build_object('status', 'open', 'reason', btrim(p_reason)));
  return jsonb_build_object('ok', true, 'revision', s.revision + 1);
end;
$$;

-- 4. Who may call it: the Hub server (service role) only, like the sibling functions. Nothing for the browser roles.
revoke all on function public.acct_stmt_accept_archive(uuid, integer, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.acct_stmt_accept_archive(uuid, integer, uuid, boolean) to service_role;
revoke all on function public.acct_stmt_reopen(uuid, integer, uuid, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.acct_stmt_reopen(uuid, integer, uuid, boolean, text) to service_role;

commit;

-- Read-back (run after; read-only):
-- select conname, pg_get_constraintdef(oid) from pg_constraint
--   where conname in ('acct_stmt_statements_opening_source_check', 'acct_stmt_events_action_check', 'acct_stmt_statements_reconciled_basis_check');
-- select has_function_privilege('service_role', 'public.acct_stmt_accept_archive(uuid,integer,uuid,boolean)', 'execute') as server,
--   has_function_privilege('authenticated', 'public.acct_stmt_accept_archive(uuid,integer,uuid,boolean)', 'execute') as browser;  -- true, false
-- select status, count(*) from public.acct_stmt_statements group by status;            -- unchanged by running this file

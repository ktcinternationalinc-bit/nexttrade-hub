-- ═══════════════════════════════════════════════════════════════════════════
-- Accounting portal — JOURNAL ENTRIES FOR NEXTRADE AND RTM, and WHO CLOSED EACH KTC MONTH.
-- Max, 11-12 Dec 2026: "Journal entries need to be in the accounting area. They need to have access to all the transactions and how
-- we categorize them." · "put it into one big portal ... comparable or better than QuickBooks and Wave Financials".
--
-- Plain words:
--   1. NEXTRADE / RTM JOURNAL ENTRIES — the accountant (switched on for that company) writes an entry on the company's own categories
--      (date, what it is for, lines with a debit OR a credit, debits = credits). It WAITS for approval. A DIFFERENT person (the super
--      admin or a person with "Journals: approve") approves or rejects it; only the writer may cancel a waiting entry. Never edited,
--      never deleted: a wrong entry is rejected or answered by a new entry. KTC keeps using its ledger's own journal entries
--      (sql/v55-83-SL-journal-entries.sql) — nothing here touches the KTC ledger.
--      Approved Nextrade / RTM entries are recorded here; the Tax pack reports do not add them yet (a later step).
--   2. ONE ENTRY PER SUBMISSION (all three companies, KTC included) — every "Save" on the portal's journal form carries a submission
--      number made once by the form. If the answer is lost on the way back (a network blip) and the person saves again, the database
--      returns the entry it already made instead of making a second one. The same number with different lines is refused ("this entry
--      was already saved with different lines"). The screen can also ask "was submission N saved?" before it offers Save again.
--   3. WHO CLOSED EACH KTC MONTH — a read-only list of the ledger's "period closed" / "period reopened" events (who, when, why), so the
--      portal's Month-end page can show it. Nothing is changed in the ledger.
-- Additive: two new tables, new functions. No existing table or function is changed. Safe to run again.
-- Run in the Supabase SQL editor of the Hub project. To take it back: sql/accounting-portal-journal-ROLLBACK.sql.
-- ═══════════════════════════════════════════════════════════════════════════
DO $cj$
BEGIN
IF to_regclass('public.company_categories') IS NULL THEN
  RAISE NOTICE 'Accounting portal journal: the Nextrade / RTM books (company_categories) are not installed here — nothing was changed.';
  RETURN;
END IF;

CREATE TABLE IF NOT EXISTS public.company_journal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  company_id text NOT NULL CHECK (company_id IN ('NEXTRADE_BOOKS', 'RTM_BOOKS')),
  entry_date date NOT NULL,
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 5 AND 500),
  lines jsonb NOT NULL,
  total_cents bigint NOT NULL CHECK (total_cents > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  created_by uuid NOT NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  decide_note text,
  -- two-person rule, in the database: whoever approves or rejects is never the writer
  CHECK (status IN ('pending', 'cancelled') OR (decided_by IS NOT NULL AND decided_by <> created_by))
);
CREATE INDEX IF NOT EXISTS company_journal_requests_company ON public.company_journal_requests(company_id, status, entry_date);
ALTER TABLE public.company_journal_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.company_journal_requests FROM public, anon, authenticated, service_role;
GRANT SELECT ON public.company_journal_requests TO service_role;   -- the Hub's server reads; every write goes through the functions below
-- the entry-number counter: nobody but the owner may read or move it (setval could rewind numbers), and a number is never used twice
REVOKE ALL ON SEQUENCE public.company_journal_requests_seq_seq FROM public, anon, authenticated, service_role;
CREATE UNIQUE INDEX IF NOT EXISTS company_journal_requests_seq_unique ON public.company_journal_requests(seq);

-- once decided (or cancelled) an entry never changes again; nothing is ever deleted
EXECUTE $def$
create or replace function public.company_journal_guard() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if TG_OP in ('DELETE', 'TRUNCATE') then raise exception 'CJ_APPEND_ONLY: journal entries are kept'; end if;
  if OLD.status <> 'pending' then raise exception 'CJ_IMMUTABLE: this journal entry was already %', OLD.status; end if;
  if NEW.id <> OLD.id or NEW.company_id <> OLD.company_id or NEW.created_by <> OLD.created_by or NEW.lines <> OLD.lines or NEW.entry_date <> OLD.entry_date
     or NEW.description <> OLD.description or NEW.total_cents <> OLD.total_cents or NEW.seq <> OLD.seq or NEW.created_at <> OLD.created_at
     or NEW.created_by_name is distinct from OLD.created_by_name then
    raise exception 'CJ_IMMUTABLE: a journal entry cannot be edited — reject or cancel it and write a new one';
  end if;
  return NEW;
end $$;
$def$;
DROP TRIGGER IF EXISTS company_journal_guard ON public.company_journal_requests;
CREATE TRIGGER company_journal_guard BEFORE UPDATE OR DELETE ON public.company_journal_requests FOR EACH ROW EXECUTE FUNCTION public.company_journal_guard();
DROP TRIGGER IF EXISTS company_journal_no_truncate ON public.company_journal_requests;
CREATE TRIGGER company_journal_no_truncate BEFORE TRUNCATE ON public.company_journal_requests FOR EACH STATEMENT EXECUTE FUNCTION public.company_journal_guard();

-- the checks shared by "write" and "approve" (a category may have been switched off in between) → the total in cents
EXECUTE $def$
create or replace function public.company_journal_check(p_company text, p_date date, p_lines jsonb) returns bigint
language plpgsql stable security invoker set search_path='' as $$
declare x jsonb; d bigint := 0; c bigint := 0; ld bigint; lc bigint; n int := 0;
begin
  if p_company is null or p_company not in ('NEXTRADE_BOOKS', 'RTM_BOOKS') then raise exception 'Journal entries here are for Nextrade and RTM only.'; end if;
  if p_date is null then raise exception 'Pick the date of the entry.'; end if;
  if p_date > current_date then raise exception 'The date cannot be in the future.'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 2 then raise exception 'An entry needs at least two lines.'; end if;
  if jsonb_array_length(p_lines) > 40 then raise exception 'At most 40 lines in one entry.'; end if;
  for x in select * from jsonb_array_elements(p_lines) loop
    n := n + 1;
    if not exists(select 1 from public.company_categories k where k.company_id = p_company and k.key = (x->>'category_key') and coalesce(k.active, true)) then
      raise exception 'Line %: pick one of the company''s categories that is in use.', n; end if;
    if coalesce(x->>'debit_cents', '0') !~ '^[0-9]+$' or coalesce(x->>'credit_cents', '0') !~ '^[0-9]+$' then raise exception 'Line %: amounts are whole cents.', n; end if;
    ld := coalesce((x->>'debit_cents')::bigint, 0); lc := coalesce((x->>'credit_cents')::bigint, 0);
    if (ld > 0) = (lc > 0) then raise exception 'Line %: enter an amount in debit OR in credit, not both and not zero.', n; end if;
    d := d + ld; c := c + lc;
  end loop;
  if d <> c then raise exception 'The entry does not balance: debits % and credits % differ by %.', to_char(d / 100.0, 'FM999,999,990.00'), to_char(c / 100.0, 'FM999,999,990.00'), to_char(abs(d - c) / 100.0, 'FM999,999,990.00'); end if;
  return d;
end $$;
$def$;

EXECUTE $def$
create or replace function public.hub_company_journal_create(p_company text, p_date date, p_description text, p_lines jsonb, p_actor uuid, p_actor_name text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare tot bigint; rid uuid; clean jsonb;
begin
  if p_actor is null then raise exception 'CJ_VERIFIED_ACTOR_REQUIRED'; end if;
  if length(trim(coalesce(p_description, ''))) < 5 then raise exception 'Say what the entry is for (at least 5 characters).'; end if;
  tot := public.company_journal_check(p_company, p_date, p_lines);
  select jsonb_agg(jsonb_build_object('category_key', x->>'category_key', 'debit_cents', coalesce((x->>'debit_cents')::bigint, 0), 'credit_cents', coalesce((x->>'credit_cents')::bigint, 0),
                   'memo', nullif(left(trim(coalesce(x->>'memo', '')), 200), ''))) into clean from jsonb_array_elements(p_lines) x;
  insert into public.company_journal_requests(company_id, entry_date, description, lines, total_cents, created_by, created_by_name)
  values (p_company, p_date, left(trim(p_description), 500), clean, tot, p_actor, nullif(left(trim(coalesce(p_actor_name, '')), 120), '')) returning id into rid;
  return jsonb_build_object('ok', true, 'id', rid, 'status', 'pending', 'total', tot / 100.0);
end $$;
$def$;

EXECUTE $def$
create or replace function public.hub_company_journal_decide(p_company text, p_id uuid, p_approve boolean, p_note text, p_actor uuid, p_actor_name text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r public.company_journal_requests%rowtype;
begin
  if p_actor is null then raise exception 'CJ_VERIFIED_ACTOR_REQUIRED'; end if;
  select * into r from public.company_journal_requests where id = p_id and company_id = p_company for update;
  if not found then raise exception 'That journal entry was not found.'; end if;
  if r.status <> 'pending' then raise exception 'This entry was already %.', r.status; end if;
  if r.created_by = p_actor then raise exception 'A second person has to approve or reject it — not the person who wrote it.'; end if;
  if not coalesce(p_approve, false) then
    if length(trim(coalesce(p_note, ''))) < 5 then raise exception 'Say why it is rejected (at least 5 characters).'; end if;
    update public.company_journal_requests set status = 'rejected', decided_by = p_actor, decided_by_name = nullif(left(trim(coalesce(p_actor_name, '')), 120), ''), decided_at = now(),
           decide_note = left(trim(p_note), 500) where id = p_id;
    return jsonb_build_object('ok', true, 'status', 'rejected');
  end if;
  perform public.company_journal_check(r.company_id, r.entry_date, r.lines);   -- a category may have been switched off since it was written
  update public.company_journal_requests set status = 'approved', decided_by = p_actor, decided_by_name = nullif(left(trim(coalesce(p_actor_name, '')), 120), ''), decided_at = now(),
         decide_note = nullif(left(trim(coalesce(p_note, '')), 500), '') where id = p_id;
  return jsonb_build_object('ok', true, 'status', 'approved');
end $$;
$def$;

EXECUTE $def$
create or replace function public.hub_company_journal_cancel(p_company text, p_id uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r public.company_journal_requests%rowtype;
begin
  if p_actor is null then raise exception 'CJ_VERIFIED_ACTOR_REQUIRED'; end if;
  select * into r from public.company_journal_requests where id = p_id and company_id = p_company for update;
  if not found then raise exception 'That journal entry was not found.'; end if;
  if r.status <> 'pending' then raise exception 'This entry was already %.', r.status; end if;
  if r.created_by <> p_actor then raise exception 'Only the person who wrote it can cancel it (anyone else can reject it).'; end if;
  update public.company_journal_requests set status = 'cancelled', decided_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'status', 'cancelled');
end $$;
$def$;

-- the same shape as the KTC list (clickbooks_us_mj_list): waiting entries first, then newest; 500 at most
EXECUTE $def$
create or replace function public.hub_company_journal_list(p_company text) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(q.row order by q.ord), '[]'::jsonb) from (
    select jsonb_build_object('id', r.id, 'company_id', r.company_id,
             'label', case r.company_id when 'NEXTRADE_BOOKS' then 'NT-JE-' else 'RTM-JE-' end || lpad(r.seq::text, greatest(4, length(r.seq::text)), '0'),
             'date', r.entry_date, 'description', r.description, 'total', r.total_cents / 100.0, 'status', r.status,
             'created_by', r.created_by, 'created_by_name', r.created_by_name, 'created_at', r.created_at, 'decided_by_name', r.decided_by_name, 'decided_at', r.decided_at, 'decide_note', r.decide_note,
             'lines', (select jsonb_agg(jsonb_build_object('category_key', x->>'category_key', 'name', coalesce(k.label, x->>'category_key'), 'is_payroll', coalesce(k.is_payroll, false),
                         'debit', (x->>'debit_cents')::bigint / 100.0, 'credit', (x->>'credit_cents')::bigint / 100.0, 'memo', x->>'memo'))
                         from jsonb_array_elements(r.lines) x left join public.company_categories k on k.company_id = r.company_id and k.key = x->>'category_key')) as row,
           row_number() over (order by (r.status = 'pending') desc, r.seq desc) as ord
      from public.company_journal_requests r where r.company_id = p_company order by (r.status = 'pending') desc, r.seq desc limit 500) q
$$;
$def$;

REVOKE ALL ON FUNCTION public.company_journal_check(text, date, jsonb) FROM public, anon, authenticated;
-- the portal writes through hub_portal_journal_create (one entry per submission) — this one is not opened to the server on its own
REVOKE ALL ON FUNCTION public.hub_company_journal_create(text, date, text, jsonb, uuid, text) FROM public, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.hub_company_journal_decide(text, uuid, boolean, text, uuid, text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.hub_company_journal_cancel(text, uuid, uuid) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.hub_company_journal_list(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_company_journal_decide(text, uuid, boolean, text, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.hub_company_journal_cancel(text, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.hub_company_journal_list(text) TO service_role;

-- 2. one entry per submission: the portal's form number → the entry it made (kept for good, like the entries)
CREATE TABLE IF NOT EXISTS public.portal_journal_submissions (
  request_id uuid PRIMARY KEY,
  company text NOT NULL CHECK (company IN ('ktc', 'nextrade', 'rtm')),
  actor uuid NOT NULL,
  payload_hash text NOT NULL,
  entry_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.portal_journal_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.portal_journal_submissions FROM public, anon, authenticated, service_role;
GRANT SELECT ON public.portal_journal_submissions TO service_role;
EXECUTE $def$
create or replace function public.portal_journal_submission_guard() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if TG_OP in ('DELETE', 'TRUNCATE') then raise exception 'PJ_APPEND_ONLY: submissions are kept'; end if;
  -- the only change ever made: the entry number written once, in the same step that made the entry
  if OLD.entry_id is not null or NEW.entry_id is null or NEW.request_id <> OLD.request_id or NEW.company <> OLD.company or NEW.actor <> OLD.actor
     or NEW.payload_hash <> OLD.payload_hash or NEW.created_at <> OLD.created_at then
    raise exception 'PJ_IMMUTABLE: a submission cannot be changed';
  end if;
  return NEW;
end $$;
$def$;
DROP TRIGGER IF EXISTS portal_journal_submission_guard ON public.portal_journal_submissions;
CREATE TRIGGER portal_journal_submission_guard BEFORE UPDATE OR DELETE ON public.portal_journal_submissions FOR EACH ROW EXECUTE FUNCTION public.portal_journal_submission_guard();
DROP TRIGGER IF EXISTS portal_journal_submission_no_truncate ON public.portal_journal_submissions;
CREATE TRIGGER portal_journal_submission_no_truncate BEFORE TRUNCATE ON public.portal_journal_submissions FOR EACH STATEMENT EXECUTE FUNCTION public.portal_journal_submission_guard();

-- p_company: 'ktc' (the ledger's own journal entries) | 'nextrade' | 'rtm'. The same submission number again with the same entry → the
-- entry already made (replayed = true), never a second one; with a different entry, or from another person → refused.
EXECUTE $def$
create or replace function public.hub_portal_journal_create(p_company text, p_request_id uuid, p_date date, p_description text, p_lines jsonb, p_actor uuid, p_actor_name text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare h text; got uuid; s public.portal_journal_submissions%rowtype; res jsonb; eid uuid;
begin
  if p_actor is null then raise exception 'CJ_VERIFIED_ACTOR_REQUIRED'; end if;
  if p_request_id is null then raise exception 'PJ_REQUEST_ID_REQUIRED: refresh the page and write the entry again. Nothing was saved.'; end if;
  if p_company is null or p_company not in ('ktc', 'nextrade', 'rtm') then raise exception 'Journal entries here are for KTC, Nextrade and RTM only.'; end if;
  h := md5(jsonb_build_object('company', p_company, 'date', p_date, 'description', trim(coalesce(p_description, '')), 'lines', coalesce(p_lines, 'null'::jsonb))::text);
  insert into public.portal_journal_submissions(request_id, company, actor, payload_hash) values (p_request_id, p_company, p_actor, h)
    on conflict (request_id) do nothing returning request_id into got;
  if got is null then   -- this submission number was used before (a second Save after a lost answer, or a double click)
    select * into s from public.portal_journal_submissions where request_id = p_request_id;
    if s.company <> p_company or s.actor <> p_actor or s.payload_hash <> h then
      raise exception 'PJ_SAME_ID_DIFFERENT: this entry was already saved with different lines. Nothing was saved — refresh the list to see the saved entry.';
    end if;
    if s.entry_id is null then raise exception 'PJ_NOT_FINISHED: the first save of this entry did not finish. Nothing was saved.'; end if;
    return jsonb_build_object('ok', true, 'id', s.entry_id, 'replayed', true);
  end if;
  if p_company = 'ktc' then
    if to_regprocedure('public.clickbooks_us_mj_create(date,text,jsonb,uuid,text,uuid)') is null then raise exception 'PJ_KTC_LEDGER_MISSING: the KTC ledger''s journal entries are not installed.'; end if;
    res := public.clickbooks_us_mj_create(p_date, p_description, p_lines, p_actor, p_actor_name, null);
  else
    res := public.hub_company_journal_create(case p_company when 'nextrade' then 'NEXTRADE_BOOKS' else 'RTM_BOOKS' end, p_date, p_description, p_lines, p_actor, p_actor_name);
  end if;
  eid := nullif(res->>'id', '')::uuid;
  if eid is null then raise exception 'PJ_NO_ENTRY: the ledger did not return the new entry. Nothing was saved.'; end if;
  update public.portal_journal_submissions set entry_id = eid where request_id = p_request_id;
  return res || jsonb_build_object('replayed', false);
end $$;
$def$;

-- "was this submission saved?" — read only, and only the writer's own submission is answered
EXECUTE $def$
create or replace function public.hub_portal_journal_submission(p_request_id uuid, p_actor uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce((select jsonb_build_object('found', true, 'company', s.company, 'entry_id', s.entry_id, 'saved_at', s.created_at)
                     from public.portal_journal_submissions s where s.request_id = p_request_id and s.actor = p_actor and s.entry_id is not null),
                  jsonb_build_object('found', false))
$$;
$def$;
REVOKE ALL ON FUNCTION public.hub_portal_journal_create(text, uuid, date, text, jsonb, uuid, text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.hub_portal_journal_submission(uuid, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_portal_journal_create(text, uuid, date, text, jsonb, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.hub_portal_journal_submission(uuid, uuid) TO service_role;
RAISE NOTICE 'Accounting portal: Nextrade / RTM journal entries and one-entry-per-submission are installed.';
END $cj$;

-- 3. who closed / reopened each KTC month (read-only; needs the KTC ledger's month-end, sql/v55-83-SK-reconcile-close.sql)
DO $ch$
BEGIN
IF to_regclass('clickbooks_us.workflow_events') IS NULL THEN
  RAISE NOTICE 'Accounting portal: the KTC ledger is not installed here — the month-end history was not added.';
  RETURN;
END IF;
EXECUTE $def$
create or replace function public.hub_portal_close_history() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'at', e.created_at, 'actor_id', e.actor_id, 'actor_name', u.name,
           'through', e.details->>'through', 'to', e.details->>'to', 'was', e.details->>'was', 'reason', e.details->>'reason') order by e.created_at desc), '[]'::jsonb)
    from clickbooks_us.workflow_events e left join public.users u on u.id = e.actor_id
   where e.kind in ('period_closed', 'period_reopened')
$$;
$def$;
REVOKE ALL ON FUNCTION public.hub_portal_close_history() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_portal_close_history() TO service_role;
RAISE NOTICE 'Accounting portal: the month-end history is installed.';
END $ch$;

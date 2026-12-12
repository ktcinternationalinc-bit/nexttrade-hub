-- ═══════════════════════════════════════════════════════════════════════════
-- ROLLBACK for sql/accounting-portal-journal.sql (Accounting portal: Nextrade / RTM journal entries, one entry per submission, who closed
-- each KTC month).
-- Takes the new database functions away, so the portal goes back to "Database step not installed yet" for Nextrade / RTM journal
-- entries (KTC too: the portal writes KTC entries only through the one-entry-per-submission step) and shows no month-end history.
-- NOTHING IS DELETED (Max's rule: never delete data): the tables public.company_journal_requests and public.portal_journal_submissions
-- and every row in them stay exactly as they are, locked against any change. Run the install
-- file again to bring the functions back; the entries are still there.
-- The KTC ledger (clickbooks_us) is not touched.
-- ═══════════════════════════════════════════════════════════════════════════
DROP FUNCTION IF EXISTS public.hub_portal_journal_create(text, uuid, date, text, jsonb, uuid, text);
DROP FUNCTION IF EXISTS public.hub_portal_journal_submission(uuid, uuid);
DROP FUNCTION IF EXISTS public.hub_company_journal_create(text, date, text, jsonb, uuid, text);
DROP FUNCTION IF EXISTS public.hub_company_journal_decide(text, uuid, boolean, text, uuid, text);
DROP FUNCTION IF EXISTS public.hub_company_journal_cancel(text, uuid, uuid);
DROP FUNCTION IF EXISTS public.hub_company_journal_list(text);
DROP FUNCTION IF EXISTS public.company_journal_check(text, date, jsonb);
DROP FUNCTION IF EXISTS public.hub_portal_close_history();
-- the tables and their triggers stay (the triggers keep refusing edits and deletes of the kept rows)
DO $rb$
BEGIN
  IF to_regclass('public.company_journal_requests') IS NOT NULL THEN
    REVOKE ALL ON public.company_journal_requests FROM public, anon, authenticated;
    RAISE NOTICE 'Rollback done: functions removed; public.company_journal_requests kept with % entries.', (SELECT count(*) FROM public.company_journal_requests);
  ELSE
    RAISE NOTICE 'Rollback done: functions removed (the table was never made).';
  END IF;
  IF to_regclass('public.portal_journal_submissions') IS NOT NULL THEN
    REVOKE ALL ON public.portal_journal_submissions FROM public, anon, authenticated;
    RAISE NOTICE 'public.portal_journal_submissions kept with % submissions.', (SELECT count(*) FROM public.portal_journal_submissions);
  END IF;
END $rb$;

-- v55.83-AHX emergency undo for the release steps (sql/v55-83-AHX-release-step1-before-code.sql and
-- sql/v55-83-AHX-release-step2-after-code.sql, or the one-transaction install file). NOT part of a normal release.
-- Two uses:
--  (a) the history recording gets in the way of invoice work: run this file alone, at any point of the release.
--      It works with the earlier or the new Hub code live. Invoices save again at once, and Save / Confirm on a
--      Preload draft keep working (the new writer writes its own history rows).
--  (b) the release is taken back: put the previous Hub code back and run this file.
--
-- What it does: gives the earlier Preload writer back to the Hub server and switches the change-history
-- recording off. What it keeps: every table and every row (history, Ask Max questions, invoices already
-- confirmed). Nothing is deleted. The two protections on invoices made by the new Confirm stay in place
-- (a confirmed Preload invoice cannot be hard-deleted, its source cannot be changed, and its ready-for-Wave
-- mark stays off). Note for use (b): the earlier Hub code does not look at that mark, so with the earlier
-- code back a person could still push such an invoice to Wave by hand from the Wave screen.
-- Running step 1 and step 2 again switches everything back on.

begin;

grant execute on function public.write_preload_invoice_27(bigint,integer,text,uuid,jsonb,jsonb) to service_role;

drop trigger if exists invoice_change_history_1 on public.accounting_invoices;
drop trigger if exists invoice_item_change_history_1 on public.accounting_invoice_items;
drop trigger if exists invoice_terms_change_history_1 on public.pl_invoice_terms;
drop trigger if exists invoice_cost_change_history_1 on public.pl_release_part_estimates;
drop trigger if exists preload_history_created_1 on public.preload_invoice_drafts_27;

notify pgrst, 'reload schema';

commit;

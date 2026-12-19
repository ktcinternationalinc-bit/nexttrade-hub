-- v55.83-AHX emergency undo for sql/v55-83-AHX-preload-confirm-install.sql.
-- Use only together with putting the previous Hub code back. NOT part of a normal release.
--
-- What it does: gives the earlier Preload writer back to the Hub server and switches the change-history
-- recording off. What it keeps: every table and every row (history, Ask Max questions, invoices already
-- confirmed). Nothing is deleted. The two protections on invoices made by the new Confirm stay in place
-- (they only stop a confirmed Preload invoice from being hard-deleted or sent to Wave).
-- Running the install file again switches everything back on.

begin;

grant execute on function public.write_preload_invoice_27(bigint,integer,text,uuid,jsonb,jsonb) to service_role;

drop trigger if exists invoice_change_history_1 on public.accounting_invoices;
drop trigger if exists invoice_item_change_history_1 on public.accounting_invoice_items;
drop trigger if exists invoice_terms_change_history_1 on public.pl_invoice_terms;
drop trigger if exists invoice_cost_change_history_1 on public.pl_release_part_estimates;
drop trigger if exists preload_history_created_1 on public.preload_invoice_drafts_27;

notify pgrst, 'reload schema';

commit;

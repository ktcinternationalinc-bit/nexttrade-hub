-- Settled mark on customer invoices (Max, 10 Dec 2026: "a settlement button ... it'll no longer show as being overdue ...
-- I don't want to change any of the balance ... it's been written off ... there has to be a place to put a message or notes").
-- ADD-ONLY. Nothing existing is changed, renamed, dropped or back-filled. No invoice amount is touched.
-- NOT RUN. It runs only after Max's own yes on this exact text.
--
-- 1. accounting_invoices gets ONE empty column, settled_at: the date it was settled. That is all a regular person may know
--    (Max, 11 Dec 2026: "in the system it is not shown unless you are the super admin ... that it was settled, and that is it").
--    The note, the amount and who settled it are NOT on the invoice row (any signed-in person can read that row).
--    total_amount, amount_paid, wave_imported_paid, balance_due and payment_status are NOT touched — the balance stays as it is,
--    so the invoice stays open in the tax reports, the books and Wave.
-- 2. accounting_invoice_settlements: the history AND the settle bucket (Max, 11 Dec 2026: "a hidden settle fee ... paid in a
--    separate settle bucket that only super admin sees with amounts we placed when settling"). One row for every Settle and every
--    Undo: the settle amount typed by the person, the balance left at that moment, the note, the person, the time. Rows are never
--    changed or deleted. The browser cannot read or write it: the note and the amounts reach only the super admin and the people
--    with the switch, through the Hub server.
-- 3. A guard: the browser can never set or clear the mark itself — only the Hub's server route, after it checked the
--    signed-in person's "Mark invoices settled" switch (the same kind of guard as the existing closed-as-paid marker).
-- 4. The switch invoice.settle is added to the 🔒 list: only the super admin can switch it on for someone
--    (the same rule as "Delete / void invoices 🔒"). The function body below is the live one (read 10 Dec 2026) plus that one name.

BEGIN;

ALTER TABLE public.accounting_invoices
  ADD COLUMN IF NOT EXISTS settled_at timestamptz;

CREATE TABLE IF NOT EXISTS public.accounting_invoice_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('settle', 'undo')),
  note text NOT NULL CHECK (length(btrim(note)) > 0),
  amount numeric NOT NULL CHECK (amount >= 0),
  balance_at_time numeric,
  actor_id uuid,
  actor_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS accounting_invoice_settlements_invoice_idx
  ON public.accounting_invoice_settlements (invoice_id, created_at);
ALTER TABLE public.accounting_invoice_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_invoice_settlements FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.hub_settlements_keep()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  raise exception 'HUB_GUARD: the invoice settlement history is never changed or deleted.';
end
$function$;

DROP TRIGGER IF EXISTS hub_settlements_keep_rows ON public.accounting_invoice_settlements;
CREATE TRIGGER hub_settlements_keep_rows BEFORE UPDATE OR DELETE ON public.accounting_invoice_settlements
  FOR EACH ROW EXECUTE FUNCTION public.hub_settlements_keep();
DROP TRIGGER IF EXISTS hub_settlements_keep_table ON public.accounting_invoice_settlements;
CREATE TRIGGER hub_settlements_keep_table BEFORE TRUNCATE ON public.accounting_invoice_settlements
  FOR EACH STATEMENT EXECUTE FUNCTION public.hub_settlements_keep();

CREATE OR REPLACE FUNCTION public.hub_guard_invoice_settled()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      if new.settled_at is not null then
        raise exception 'HUB_GUARD: an invoice is marked settled only through the Hub (the “Mark invoices settled” switch).';
      end if;
    elsif new.settled_at is distinct from old.settled_at then
      raise exception 'HUB_GUARD: an invoice is marked settled only through the Hub (the “Mark invoices settled” switch).';
    end if;
  end if;
  return new;
end
$function$;

DROP TRIGGER IF EXISTS hub_guard_invoice_settled ON public.accounting_invoices;
CREATE TRIGGER hub_guard_invoice_settled BEFORE INSERT OR UPDATE ON public.accounting_invoices
  FOR EACH ROW EXECUTE FUNCTION public.hub_guard_invoice_settled();

CREATE OR REPLACE FUNCTION public.hub_guard_sensitive_grant()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.has_access IS TRUE AND NEW.module_name IN ('pnl.view_margin', 'accounting.view_totals', 'bank.view_private', 'permissions.grant_sensitive', 'bank.add_transactions', 'invoice.delete', 'advances.manage', 'tax_pack.view', 'tax_pack.payroll', 'tax_pack.company.ktc', 'tax_pack.company.nextrade', 'tax_pack.company.rtm', 'accountant.bank.ktc', 'accountant.bank.nextrade', 'accountant.bank.rtm', 'accountant.categories.ktc', 'accountant.categories.nextrade', 'accountant.categories.rtm', 'accountant.categories_edit.ktc', 'accountant.categories_edit.nextrade', 'accountant.categories_edit.rtm', 'invoice.settle') THEN
    IF auth.uid() IS NULL OR coalesce(auth.jwt() ->> 'role', '') = 'service_role' THEN RETURN NEW; END IF;
    IF NOT public.hub_caller_is_super_admin() THEN
      RAISE EXCEPTION 'HUB_GUARD: only the super admin can switch on "%".', NEW.module_name;
    END IF;
  END IF;
  RETURN NEW;
END $function$;

COMMIT;

-- CHECK (read only, run after): every line should say OK.
-- SELECT 'columns' AS what, CASE WHEN count(*) = 1 THEN 'OK' ELSE 'PROBLEM' END AS result FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'accounting_invoices' AND column_name = 'settled_at'
-- UNION ALL SELECT 'no invoice settled yet', CASE WHEN count(*) = 0 THEN 'OK' ELSE 'PROBLEM' END FROM public.accounting_invoices WHERE settled_at IS NOT NULL
-- UNION ALL SELECT 'history table closed to the browser', CASE WHEN NOT has_table_privilege('authenticated', 'public.accounting_invoice_settlements', 'SELECT') AND NOT has_table_privilege('anon', 'public.accounting_invoice_settlements', 'SELECT') THEN 'OK' ELSE 'PROBLEM' END
-- UNION ALL SELECT 'switch is 🔒', CASE WHEN position('invoice.settle' in pg_get_functiondef('public.hub_guard_sensitive_grant()'::regprocedure)) > 0 THEN 'OK' ELSE 'PROBLEM' END
-- UNION ALL SELECT 'old 🔒 names kept', CASE WHEN position('accountant.categories_edit.rtm' in pg_get_functiondef('public.hub_guard_sensitive_grant()'::regprocedure)) > 0 AND position('invoice.delete' in pg_get_functiondef('public.hub_guard_sensitive_grant()'::regprocedure)) > 0 THEN 'OK' ELSE 'PROBLEM' END;
--
-- UNDO (only if Max asks; nothing is lost because no invoice was settled yet at that point — check first):
-- DROP TRIGGER hub_guard_invoice_settled ON public.accounting_invoices;  -- the column and the history table are kept (never dropped)

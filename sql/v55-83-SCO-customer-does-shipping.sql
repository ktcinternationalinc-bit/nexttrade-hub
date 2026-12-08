-- ═══════════════════════════════════════════════════════════════════════════
-- v55.83-SCO — CUSTOMER DOES THEIR OWN TRUCKING / FREIGHT (Max, 8 Dec 2026)
-- "add something in the invoice that says customers doing their trucking or customers doing their freight. So if we click on their
-- two options, you'll know that it's automatically 0."
-- Adds two on/off columns to the EXISTING report table pl_invoice_terms (one row per invoice). Default off = exactly as today.
-- Nothing is deleted or changed in any existing row. Safe to run more than once. Who/when of every tick is in hub_audit_log.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.pl_invoice_terms ADD COLUMN IF NOT EXISTS customer_does_trucking boolean NOT NULL DEFAULT false;
ALTER TABLE public.pl_invoice_terms ADD COLUMN IF NOT EXISTS customer_does_freight  boolean NOT NULL DEFAULT false;

-- proof: should list the two new columns, and 0 rows switched on
SELECT column_name, data_type, column_default FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'pl_invoice_terms' AND column_name IN ('customer_does_trucking', 'customer_does_freight')
ORDER BY column_name;
SELECT count(*) FILTER (WHERE customer_does_trucking) AS trucking_on, count(*) FILTER (WHERE customer_does_freight) AS freight_on, count(*) AS rows
FROM public.pl_invoice_terms;

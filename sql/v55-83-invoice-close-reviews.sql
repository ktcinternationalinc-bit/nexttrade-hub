-- Why a closed invoice is short (Max, 13 Dec 2026: "why are we assuming these are all written off" and "it should actually show
-- the 'not paid balance' of each of those that are assumed written off").
-- ADD-ONLY. Nothing existing is changed, renamed, dropped or back-filled. No invoice row and no amount is touched.
-- NOT RUN. It runs only after Max's own yes on this exact text.
--
-- On 5 Dec 2026 invoices were MARKED PAID in the Hub (closed_reason / closed_amount / closed_at on accounting_invoices).
-- Nothing was written off and nothing was booked. This table says, per closed invoice, WHY the money is short, in plain words:
--   bank_fee    — a bank took its fee out of the customer's wire (the fee is printed on the bank line): the customer paid in full
--   cents       — a few cents short (rounding)
--   short       — the customer paid less, or a fee the bank line does not show: a small short payment
--   before_2025 — marked paid by Max for invoices before 2025
--   test        — a test invoice, never a sale (the Tax portal shows it as Void)
-- The Tax portal (Sales → Invoices "Not paid" + "Why", the Not paid tab, the downloads) reads the NEWEST row per invoice.
-- Rows are never changed or deleted: a new decision is a new row. The browser cannot read or write it (the Hub server only).
-- The rows themselves are added by a separate statement Max sees first; that statement is NOT kept in this public repository.

BEGIN;

CREATE TABLE IF NOT EXISTS public.invoice_close_reviews (
  id bigserial PRIMARY KEY,
  accounting_invoice_id uuid NOT NULL REFERENCES public.accounting_invoices (id),
  kind text NOT NULL CHECK (kind IN ('bank_fee', 'cents', 'short', 'before_2025', 'test')),
  fee_shown numeric(12, 2) CHECK (fee_shown IS NULL OR fee_shown >= 0),
  note text NOT NULL CHECK (length(btrim(note)) > 0),
  decided_by text NOT NULL CHECK (length(btrim(decided_by)) > 0),
  decided_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invoice_close_reviews_invoice_idx
  ON public.invoice_close_reviews (accounting_invoice_id, decided_at DESC, id DESC);
ALTER TABLE public.invoice_close_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_close_reviews FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.hub_close_reviews_keep()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  raise exception 'HUB_GUARD: why an invoice is short is kept for good: rows are never changed or deleted (add a new row instead).';
end
$function$;

DROP TRIGGER IF EXISTS hub_close_reviews_keep_rows ON public.invoice_close_reviews;
CREATE TRIGGER hub_close_reviews_keep_rows BEFORE UPDATE OR DELETE ON public.invoice_close_reviews
  FOR EACH ROW EXECUTE FUNCTION public.hub_close_reviews_keep();
DROP TRIGGER IF EXISTS hub_close_reviews_keep_table ON public.invoice_close_reviews;
CREATE TRIGGER hub_close_reviews_keep_table BEFORE TRUNCATE ON public.invoice_close_reviews
  FOR EACH STATEMENT EXECUTE FUNCTION public.hub_close_reviews_keep();

COMMIT;

-- Check after running (expect: the table, RLS on, 2 guards, 0 rows):
-- SELECT relname, relrowsecurity FROM pg_class WHERE relname = 'invoice_close_reviews';
-- SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.invoice_close_reviews'::regclass AND NOT tgisinternal ORDER BY 1;
-- SELECT count(*) FROM public.invoice_close_reviews;

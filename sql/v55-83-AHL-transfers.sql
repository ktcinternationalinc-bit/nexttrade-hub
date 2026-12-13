-- v55.83-AHL — transfers the Wave / QuickBooks way (Max, 13 Dec 2026).
-- ADD ONLY. Nothing is deleted, no category on any bank line changes, Wave is not touched. Safe to run twice.
--
-- A transfer between two of the company's own accounts has two sides. When the other side is an account that is NOT in the Hub
-- (for example a savings account that is not connected), the line keeps that account's name, who wrote it and when.
-- Until this runs, the Hub still pairs, unpairs and checks every transfer; only "the other account is not in the Hub" waits for it.

ALTER TABLE public.bank_transactions ADD COLUMN IF NOT EXISTS transfer_other_account_name text;
ALTER TABLE public.bank_transactions ADD COLUMN IF NOT EXISTS transfer_other_set_by uuid;
ALTER TABLE public.bank_transactions ADD COLUMN IF NOT EXISTS transfer_other_set_at timestamptz;

DO $chk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bank_transactions_transfer_other_name_chk') THEN
    ALTER TABLE public.bank_transactions ADD CONSTRAINT bank_transactions_transfer_other_name_chk
      CHECK (transfer_other_account_name IS NULL OR char_length(btrim(transfer_other_account_name)) BETWEEN 3 AND 120);
  END IF;
END
$chk$;

-- Read-back: the three columns are there, and no line has a name yet.
SELECT column_name, data_type FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'bank_transactions' AND column_name LIKE 'transfer_other%' ORDER BY column_name;
SELECT count(*) AS lines_with_outside_account FROM public.bank_transactions WHERE transfer_other_account_name IS NOT NULL;

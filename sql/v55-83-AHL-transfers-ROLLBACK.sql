-- v55.83-AHL undo — takes off the name check only. The columns and any names written stay (nothing is deleted).
ALTER TABLE public.bank_transactions DROP CONSTRAINT IF EXISTS bank_transactions_transfer_other_name_chk;

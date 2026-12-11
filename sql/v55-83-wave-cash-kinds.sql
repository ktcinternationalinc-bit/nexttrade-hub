-- v55.83-AGF record (ALREADY RUN LIVE 11 Dec 2026 on Max's own yes): widen the account types an archived Wave cash account may be given.
-- Add-only: every old value (expense, income, other, unclassified) stays valid. The account types themselves were saved through
-- public.wave_cash_map() at the same time (kept outside this public repo). Re-running this file is harmless.
begin;
alter table wave_history.cash_mappings drop constraint if exists cash_mappings_kind_check;
alter table wave_history.cash_mappings add constraint cash_mappings_kind_check check (kind = any (array[
  'expense','income','other','unclassified','cogs','other_income','other_expense','asset','liability','equity','transfer']::text[]));
commit;
-- Check (read-only): select pg_get_constraintdef(oid) from pg_constraint where conname = 'cash_mappings_kind_check';

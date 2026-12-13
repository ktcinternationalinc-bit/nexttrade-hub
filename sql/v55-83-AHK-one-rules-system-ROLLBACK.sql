-- UNDO for sql/v55-83-AHK-one-rules-system.sql — run only if the super admin decides to take the new rule fields out of use.
-- Takes off the four checks only. KEEPS everything else (Max's rule: never delete data):
--   · the new columns stay with what was saved in them (direction, account, amount range, learned / written by a person);
--   · the Hub reads them only when present, so with the checks gone every rule still works as before.
-- Nothing here deletes a row, a table, a column or a file.

begin;

alter table public.us_expense_rules drop constraint if exists us_expense_rules_direction_chk;
alter table public.us_expense_rules drop constraint if exists us_expense_rules_amount_chk;
alter table public.company_rules drop constraint if exists company_rules_amount_chk;
alter table public.company_rules drop constraint if exists company_rules_source_chk;

commit;

-- Read-back: select count(*) from pg_constraint where conname in ('us_expense_rules_direction_chk', 'us_expense_rules_amount_chk',
--   'company_rules_amount_chk', 'company_rules_source_chk');   -- 0

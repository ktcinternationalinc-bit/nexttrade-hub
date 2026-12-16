-- Existing rules retain their scope. Null auto_from keeps the original behavior.
alter table public.us_expense_rules
  add column if not exists direction text not null default 'any' check (direction in ('in','out','any')),
  add column if not exists account_id text,
  add column if not exists amount_min numeric(14,2),
  add column if not exists amount_max numeric(14,2),
  add column if not exists auto_from timestamptz;
alter table public.company_rules
  add column if not exists account_id text,
  add column if not exists amount_min numeric(14,2),
  add column if not exists amount_max numeric(14,2),
  add column if not exists source text not null default 'manual',
  add column if not exists auto_from timestamptz;
notify pgrst,'reload schema';

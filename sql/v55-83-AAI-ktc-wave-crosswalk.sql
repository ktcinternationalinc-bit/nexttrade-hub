-- v55.83-AAI — KTC "Wave clean-up" worklists (Max 27 Nov: link the customer payments, settle the category differences, categorize the
-- uncategorized money in — "we want to have one place categorized", the Hub). This file only creates the table that holds WAVE's side of
-- the comparison (Wave invoice numbers, customers and categories may not go in the public repo). The rows are loaded separately, from a
-- private file, after Max's yes. Nothing else changes; no existing row is touched.
-- Access: row-level security ON with no policy and no grant for anon/authenticated — only the server (service role) reads it, through
-- /api/accounting/ktc-worklists, which checks sign-in, Accounting access, sales visibility, private accounts, payroll and the history window.
create table if not exists public.ktc_wave_crosswalk (
  id bigint generated always as identity primary key,
  list text not null check (list in ('unlinked_payment', 'category_diff')),
  bank_transaction_id uuid,                -- the Hub bank line (null when no single Hub line matched)
  wave_transaction_id text,                -- Wave's own transaction id (reference only)
  wave_date date,
  amount numeric(14,2) not null,
  invoice_number text,                     -- unlinked_payment: the invoice Wave applied the payment to
  customer text,                           -- unlinked_payment: Wave's customer name
  wave_account text,                       -- Wave's account on the other side
  wave_category text,                      -- category_diff: Wave's account mapped to a Hub category key
  hub_category_at_capture text,            -- category_diff: the Hub category when the comparison was taken
  note text,
  source text not null default 'Wave full transaction export 2026-11-27 (accounting.csv sha256 791cf25d...) vs Hub 2026-11-27 12:58 UTC',
  captured_at timestamptz not null default now()
);
alter table public.ktc_wave_crosswalk enable row level security;
revoke all on table public.ktc_wave_crosswalk from public, anon, authenticated;
create index if not exists ktc_wave_crosswalk_bt on public.ktc_wave_crosswalk (bank_transaction_id);

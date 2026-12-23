-- Proposed only. Records a manager's reason for reviewing one set of facts.
-- No order, payment, invoice or bill is updated. A change to the figures
-- or supporting evidence gives the warning a new fingerprint.
create table if not exists public.bill_estimate_reviews (
  id uuid primary key default gen_random_uuid(),
  warning_key text not null,                 -- warehouse source : release key : freight | trucking
  fingerprint text not null check (length(fingerprint) = 64),                 -- which bills, their amounts, the estimate and the typed amount when it was marked seen
  release_number text,
  part text not null check (part in ('freight', 'trucking')),
  estimate_cents bigint,                     -- invoice estimate or warehouse quote
  typed_cents bigint,                        -- typed as paid at closing, tentative (null = none)
  bill_cents bigint,                         -- official validated bill (null = not in yet)
  paid_cents bigint,                         -- verified cash from the wire check (null = none / not checked)
  credit_cents bigint,                       -- vendor credits applied to those bills (kept apart from cash)
  differences jsonb not null default '[]'::jsonb,
  bill_ids uuid[] not null default '{}',
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  seen_by uuid not null,
  seen_by_name text,
  seen_at timestamptz not null default now(),
  constraint bill_estimate_reviews_once unique (warning_key, fingerprint)
);

alter table public.bill_estimate_reviews enable row level security;
revoke all on public.bill_estimate_reviews from public, anon, authenticated, service_role;
grant select, insert on public.bill_estimate_reviews to service_role;

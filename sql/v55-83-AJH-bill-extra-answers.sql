-- v55.83-AJH: who paid the extra on a bill above its estimate.
-- PROPOSED ONLY. Run only after the owner's own yes.
-- Adds ONE new empty table. No bill, invoice, payment or order is read, changed or deleted.
-- Answers are only ever added: a changed answer is a new row, the old one stays.
-- Safe to run before the new code is live (nothing uses the table yet) and safe to run twice.

begin;

create table if not exists public.bill_extra_answers (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.vendor_bills(id),
  bill_cents bigint not null check (bill_cents > 0),               -- the bill when it was answered
  estimate_cents bigint not null check (estimate_cents >= 0),      -- the estimate it was compared with
  estimate_source text not null check (estimate_source in ('invoice', 'warehouse', 'hub')),
  extra_cents bigint not null,
  answer text not null check (answer in ('customer', 'ktc')),      -- charged to the customer, or KTC paid it
  charged_cents bigint not null,                                   -- the part charged; the rest of the extra is KTC's
  invoice_id uuid,
  invoice_number text,
  note text not null check (char_length(btrim(note)) between 3 and 500),
  answered_by uuid not null,
  answered_by_name text,
  answered_at timestamptz not null default now(),
  constraint bill_extra_answers_extra check (extra_cents = bill_cents - estimate_cents and extra_cents > 0),
  constraint bill_extra_answers_who check (
    (answer = 'ktc' and charged_cents = 0 and invoice_id is null and invoice_number is null)
    or (answer = 'customer' and charged_cents > 0 and charged_cents <= extra_cents
        and invoice_id is not null and char_length(btrim(coalesce(invoice_number, ''))) > 0)
  )
);

create index if not exists bill_extra_answers_bill on public.bill_extra_answers (bill_id, answered_at desc);

-- Only the Hub's server can read it and add to it. Nobody can change or delete an answer.
alter table public.bill_extra_answers enable row level security;
revoke all on public.bill_extra_answers from public, anon, authenticated, service_role;
grant select, insert on public.bill_extra_answers to service_role;

commit;

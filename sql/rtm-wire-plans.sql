-- RTM Wires: a wire set up BEFORE the bank line (Max, 6 Dec 2026: "you can do a before the bank feed, pre-bank feed ... create
-- the wire there and select the exact ones and the amount, and then you will look for those bank feeds, and you'll automatically
-- connect it when the bank feed appears for it").
--
-- One row per RTM wire set up ahead of time: the exact bills, the amount for each, the KTC funding transfer each portion comes
-- from, RTM's fee and the wire date. When RTM's own bank shows the money going out, the Hub records it with the SAME database
-- function as the bank-line way (hub_rtm_bank_reconcile), so every guard of that path still applies.
-- Nothing is ever deleted: a wire nobody wants is CANCELLED (kept on file with who and why). Read / written by the server only.
-- Safe to run twice.

create table if not exists public.rtm_wire_plans (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  wire_date date not null,
  currency text not null default 'USD',
  allocations jsonb not null,               -- [{ bill_id, funding_id, amount }]
  bills_total numeric(14,2) not null check (bills_total > 0),
  bank_fee numeric(14,2) not null default 0 check (bank_fee >= 0),
  note text not null check (length(note) between 3 and 500),
  status text not null default 'waiting' check (status in ('waiting', 'linked', 'cancelled')),
  bank_transaction_id uuid,                 -- set while being linked, kept once linked
  reconciliation_id uuid,
  linked_at timestamptz,
  linked_by uuid,
  linked_auto boolean,
  extra_charge numeric(14,2),
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text,
  last_check jsonb,                         -- what the last look in the bank found (shown on screen)
  last_check_at timestamptz,
  updated_at timestamptz not null default now(),
  check (jsonb_typeof(allocations) = 'array' and jsonb_array_length(allocations) between 1 and 100)
);

-- one bank line can belong to only one RTM wire
create unique index if not exists rtm_wire_plans_one_bank_line
  on public.rtm_wire_plans (bank_transaction_id) where bank_transaction_id is not null and status <> 'cancelled';
create index if not exists rtm_wire_plans_waiting on public.rtm_wire_plans (status, wire_date);

alter table public.rtm_wire_plans enable row level security;
revoke all on public.rtm_wire_plans from anon, authenticated;
grant select, insert, update on public.rtm_wire_plans to service_role;

-- never deleted, never emptied
create or replace function public.rtm_wire_plans_refuse_delete() returns trigger language plpgsql as $fn$
begin
  raise exception 'HUB_GUARD: RTM wires are never deleted. Cancel it instead.';
end $fn$;
drop trigger if exists rtm_wire_plans_no_delete on public.rtm_wire_plans;
create trigger rtm_wire_plans_no_delete before delete on public.rtm_wire_plans for each row execute function public.rtm_wire_plans_refuse_delete();
drop trigger if exists rtm_wire_plans_no_truncate on public.rtm_wire_plans;
create trigger rtm_wire_plans_no_truncate before truncate on public.rtm_wire_plans for each statement execute function public.rtm_wire_plans_refuse_delete();

-- check after running (read only):
-- select count(*) from public.rtm_wire_plans;
-- select tgname from pg_trigger where tgrelid = 'public.rtm_wire_plans'::regclass and not tgisinternal;

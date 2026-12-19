-- Ask Max: an optional second look at a Preload draft invoice.
--
-- Add-only. One new table and its guard. No existing table, function or trigger is changed.
-- Confirming an invoice never reads this table: the question is advice, not a gate.
-- Only the Hub server (service_role) reads and writes it. Browsers have no access.
-- Nothing is ever deleted: a question is answered once, or closed, and stays on file.
-- Safe to run more than once.

begin;

create table if not exists public.preload_invoice_asks_1 (
  id bigint generated always as identity primary key,
  order_id bigint not null check (order_id > 0),
  revision integer not null check (revision >= 1),
  asked_by uuid not null,
  asked_by_name text,
  asked_at timestamptz not null default now(),
  note text check (note is null or char_length(note) <= 500),
  answer text check (answer in ('looks_good','changes')),
  answer_note text check (answer_note is null or char_length(answer_note) <= 1000),
  answered_revision integer check (answered_revision is null or answered_revision >= 1),
  answered_by uuid,
  answered_by_name text,
  answered_at timestamptz,
  closed_at timestamptz,
  closed_reason text check (closed_reason in ('confirmed','superseded')),
  constraint preload_invoice_asks_1_answer_whole check (
    (answer is null) = (answered_at is null) and (answer is null) = (answered_by is null)
    and (answer is null) = (answered_revision is null) and (answer is not null or answer_note is null)),
  constraint preload_invoice_asks_1_changes_say_what check (
    answer is distinct from 'changes' or char_length(btrim(coalesce(answer_note,''))) >= 3),
  constraint preload_invoice_asks_1_close_whole check ((closed_at is null) = (closed_reason is null))
);

-- One question at a time per draft: a new one replaces (closes) the open one.
create unique index if not exists preload_invoice_asks_1_one_open
  on public.preload_invoice_asks_1(order_id) where answer is null and closed_at is null;
create index if not exists preload_invoice_asks_1_by_order
  on public.preload_invoice_asks_1(order_id, id desc);

create or replace function public.preload_invoice_ask_guard_1() returns trigger
language plpgsql set search_path = public, pg_temp as $fn$
begin
  if tg_op = 'DELETE' then
    raise exception 'Ask Max records are kept. Nothing is deleted.';
  end if;
  if new.id is distinct from old.id or new.order_id is distinct from old.order_id
     or new.revision is distinct from old.revision or new.asked_by is distinct from old.asked_by
     or new.asked_by_name is distinct from old.asked_by_name or new.asked_at is distinct from old.asked_at
     or new.note is distinct from old.note then
    raise exception 'The question of an Ask Max record cannot be changed.';
  end if;
  if old.answer is not null and (new.answer is distinct from old.answer
     or new.answer_note is distinct from old.answer_note
     or new.answered_revision is distinct from old.answered_revision
     or new.answered_by is distinct from old.answered_by
     or new.answered_by_name is distinct from old.answered_by_name
     or new.answered_at is distinct from old.answered_at) then
    raise exception 'This Ask Max record is already answered.';
  end if;
  if old.closed_at is not null and (new.closed_at is distinct from old.closed_at
     or new.closed_reason is distinct from old.closed_reason) then
    raise exception 'This Ask Max record is already closed.';
  end if;
  if old.closed_at is not null and old.answer is null and new.answer is not null then
    raise exception 'This Ask Max record is closed.';
  end if;
  return new;
end
$fn$;

drop trigger if exists preload_invoice_ask_guard_1 on public.preload_invoice_asks_1;
create trigger preload_invoice_ask_guard_1
  before update or delete on public.preload_invoice_asks_1
  for each row execute function public.preload_invoice_ask_guard_1();

alter table public.preload_invoice_asks_1 enable row level security;
revoke all on public.preload_invoice_asks_1 from public, anon, authenticated, service_role;
grant select, insert, update on public.preload_invoice_asks_1 to service_role;
revoke all on function public.preload_invoice_ask_guard_1() from public, anon, authenticated, service_role;
notify pgrst, 'reload schema';

commit;

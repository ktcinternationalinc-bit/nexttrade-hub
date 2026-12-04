-- Release maintenance window (Max, 4 Dec 2026): "Open maintenance window" / "Reopen warehouse" on the Change Schedule.
-- ADD-ONLY: one new append-only history table. Nothing existing is changed, renamed or dropped.
-- Rows: a super admin's request (open / close) and the office worker's result (opened / open_failed / closed / close_failed).
-- Only the Hub server (service role) reads or writes it; the browser never touches it directly.

create table if not exists public.release_windows (
  id           bigserial primary key,
  request_id   bigint not null references public.release_signoffs(id),
  action       text   not null,
  ref_id       bigint references public.release_windows(id),
  after_id     bigint,
  signed_by    uuid,
  signed_by_name text,
  recorded_by  text,
  detail       jsonb  not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  constraint rw_action_ok check (action in ('open','opened','open_failed','close','closed','close_failed')),
  constraint rw_who check (
    (action in ('open','close') and signed_by is not null and after_id is not null and ref_id is null)
    or (action not in ('open','close') and ref_id is not null and length(btrim(coalesce(recorded_by,''))) >= 3)
  )
);

-- Two screens pressing the button from the same state: only the first is kept.
create unique index if not exists rw_one_request_per_state on public.release_windows (after_id) where action in ('open','close');
-- One worker result per request row.
create unique index if not exists rw_one_result on public.release_windows (ref_id) where ref_id is not null;

-- Append-only: same guard as the release history (rows are never changed or deleted).
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_rw_guard' and tgrelid = 'public.release_windows'::regclass) then
    create trigger trg_rw_guard before delete or update on public.release_windows for each row execute function public.rso_guard();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_rw_guard_truncate' and tgrelid = 'public.release_windows'::regclass) then
    create trigger trg_rw_guard_truncate before truncate on public.release_windows for each statement execute function public.rso_guard();
  end if;
end $$;

alter table public.release_windows enable row level security;
revoke all on public.release_windows from anon, authenticated;
revoke all on sequence public.release_windows_id_seq from anon, authenticated;
grant select, insert on public.release_windows to service_role;
grant usage on sequence public.release_windows_id_seq to service_role;

-- Check: should show 0 rows and RLS on.
select count(*) as rows_now, (select relrowsecurity from pg_class where relname = 'release_windows') as rls_on from public.release_windows;

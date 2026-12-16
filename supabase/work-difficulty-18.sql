-- Each save is an immutable snapshot. The last save of an Eastern day wins.
create table public.work_difficulty_versions (
  version integer primary key check (version > 0),
  effective date not null default ((statement_timestamp() at time zone 'America/New_York')::date),
  ratings jsonb not null check (jsonb_typeof(ratings) = 'object' and pg_column_size(ratings) <= 8192),
  changed_by uuid not null,
  created_at timestamptz not null default statement_timestamp()
);
alter table public.work_difficulty_versions enable row level security;
revoke all on public.work_difficulty_versions from public, anon, authenticated, service_role;
grant select on public.work_difficulty_versions to service_role;
grant insert (version, ratings, changed_by) on public.work_difficulty_versions to service_role;
notify pgrst, 'reload schema';

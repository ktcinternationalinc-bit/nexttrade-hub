-- One rest day per Eastern calendar week and individually excused vacation days.
begin;
create table public.attendance_calendar_30 (
  person uuid not null references public.users(id),
  kind text not null check(kind in ('off','vacation')),
  period date not null,
  day date not null,
  changed_by uuid not null references public.users(id),
  changed_at timestamptz not null default now(),
  primary key (person,kind,period),
  check (case when kind='off' then period=day-(extract(isodow from day)::int-1)
              else period=day end)
);
alter table public.attendance_calendar_30 enable row level security;
revoke all on public.attendance_calendar_30 from public,anon,authenticated;
grant select,insert,update,delete on public.attendance_calendar_30 to service_role;

-- Match the existing supervisor scope. Never include editor IDs in reports.
create function public.session_supervisor_summary_30(p_reporter uuid default null)
returns table(id uuid,name text,since date,days jsonb,calendar jsonb)
language sql stable set search_path='' as $$
  select s.id,s.name,s.since,s.days,
    jsonb_build_object('off',coalesce(c.off_days,'{}'::jsonb),'vacation',coalesce(c.vacations,'{}'::jsonb))
  from public.session_supervisor_summary(p_reporter) s
  cross join lateral (
    select jsonb_object_agg(a.period::text,a.day) filter(where a.kind='off') off_days,
           jsonb_object_agg(a.day::text,true) filter(where a.kind='vacation') vacations
    from public.attendance_calendar_30 a where a.person=s.id
  ) c
$$;
revoke all on function public.session_supervisor_summary_30(uuid) from public,anon,authenticated;
grant execute on function public.session_supervisor_summary_30(uuid) to service_role;
commit;

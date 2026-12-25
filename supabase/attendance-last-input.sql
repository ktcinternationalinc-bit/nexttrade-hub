-- Same viewer scope as session_supervisor_summary_30. Graded windows can end
-- at the end of a meeting or grace period, so only use the raw input windows.
begin;
create or replace function public.attendance_last_input(p_from date, p_to date, p_reporter uuid)
returns table(user_id uuid, date date, last_input_at timestamptz)
language sql stable security invoker set search_path='' as $$
  select s.user_id, (w.last_activity_at at time zone 'America/New_York')::date,
         max(w.last_activity_at)
  from hub_private.attendance_windows w
  join hub_private.attendance_sessions s on s.source=w.source and s.id=w.session_id
  join public.users u on u.id=s.user_id
  where u.active is true and (p_reporter is null or u.id=p_reporter or u.reports_to=p_reporter)
    and w.last_activity_at >= p_from::timestamp at time zone 'America/New_York'
    and w.last_activity_at < (p_to+1)::timestamp at time zone 'America/New_York'
    and w.last_activity_at between s.started_at and least(s.ended_at,statement_timestamp())
    and s.logout_reason is distinct from 'presence_duplicate'
  group by 1,2
  order by 1,2
$$;
revoke all on function public.attendance_last_input(date,date,uuid) from public,anon,authenticated;
grant execute on function public.attendance_last_input(date,date,uuid) to service_role;
commit;

-- Read-only overlay on signed-in time. Preserve session history and authentication timeouts.
begin;
create table hub_private.meeting_duration_31 (
  event_id uuid not null,
  person uuid not null,
  minutes integer not null check (minutes between 1 and 480),
  left_at timestamptz,
  primary key(event_id, person),
  foreign key(event_id,person) references public.meeting_checkins_21(event_id,person) on delete cascade
);
alter table hub_private.meeting_duration_31 enable row level security;
revoke all on hub_private.meeting_duration_31 from public,anon,authenticated;
grant select,insert,update on hub_private.meeting_duration_31 to service_role;

-- No invitations, notes, stale check-ins on past events or cancelled meetings.
create view hub_private.meeting_periods_31 as
select c.person, c.event_id, c.checked_at,
  least(d.left_at,c.checked_at+make_interval(mins=>coalesce(d.minutes,60)),e.cancelled_at) as ends_at
from public.meeting_checkins_21 c
join public.calendar_events e on e.id=c.event_id
left join hub_private.meeting_duration_31 d using(event_id,person)
where e.event_type='meeting' and e.event_date >= date '2026-12-15'
  and (c.checked_at at time zone 'America/New_York')::date=e.event_date
  and lower(coalesce(e.status,'')) not in ('cancelled','canceled','postponed')
  and lower(coalesce(e.event_status,'')) not in ('cancelled','canceled','postponed')
  and e.cancelled_at is null and not coalesce(c.person=any(e.declined_by),false);
revoke all on hub_private.meeting_periods_31 from public,anon,authenticated;
grant select on hub_private.meeting_periods_31 to service_role;

create function public.meeting_checkin_31(p_event_id uuid,p_person uuid,p_action text,p_minutes integer default 60)
returns jsonb language plpgsql security invoker set search_path='' as $check$
declare result jsonb; ending timestamptz;
begin
  if p_action is null or p_action not in ('status','checkin','leave') or
     p_minutes is null or p_minutes not between 1 and 480 then return null; end if;
  -- Existing function locks the occurrence and checks eligibility and employee identity.
  result:=public.meeting_checkin_21(p_event_id,p_person,p_action='checkin');
  if result is null then return null; end if;
  if p_action='checkin' then
    insert into hub_private.meeting_duration_31(event_id,person,minutes)
    select c.event_id,c.person,p_minutes from public.meeting_checkins_21 c
    where c.event_id=p_event_id and c.person=p_person and c.checked_at=now()
    on conflict do nothing;
  elsif p_action='leave' then
    insert into hub_private.meeting_duration_31(event_id,person,minutes,left_at)
    select m.event_id,m.person,60,clock_timestamp() from hub_private.meeting_periods_31 m
    where m.event_id=p_event_id and m.person=p_person and m.ends_at>clock_timestamp()
    on conflict(event_id,person) do update set left_at=excluded.left_at
      where meeting_duration_31.left_at is null;
  end if;
  select m.ends_at into ending from hub_private.meeting_periods_31 m
  where m.person=p_person and m.event_id=p_event_id and m.ends_at>clock_timestamp();
  return result || jsonb_build_object('meetingUntil',ending);
end $check$;
revoke all on function public.meeting_checkin_31(uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.meeting_checkin_31(uuid,uuid,text,integer) to service_role;

-- Only attach intervals to real sessions. Merge overlapping input and meetings
-- before computing gaps, so concurrent Hub and Warehouse time counts once.
create view hub_private.graded_windows_31 as
with meetings as materialized (
  select s.source,s.id session_id,greatest(s.started_at,m.checked_at) started_at,
    least(m.ends_at,coalesce(s.ended_at,s.last_activity_at+interval '45 minutes'),statement_timestamp()) stopped
  from hub_private.meeting_periods_31 m join hub_private.attendance_sessions s on s.user_id=m.person
  where m.checked_at<least(coalesce(s.ended_at,s.last_activity_at+interval '45 minutes'),statement_timestamp())
    and s.started_at<m.ends_at
), affected as (select distinct source,session_id from meetings),
parts as (
  select w.source,w.session_id,w.started_at,w.last_activity_at+w.idle_after stopped
  from hub_private.attendance_windows w join affected using(source,session_id)
  union all select * from meetings where stopped>started_at
), merged as (
  select source,session_id,range_agg(tstzrange(started_at,stopped)) spans
  from parts group by source,session_id
)
select w.* from hub_private.attendance_windows w
where not exists(select 1 from affected a where a.source=w.source and a.session_id=w.session_id)
union all
select m.source,m.session_id,lower(span),upper(span),interval '0 seconds'
from merged m cross join lateral unnest(m.spans) span;
revoke all on hub_private.graded_windows_31 from public,anon,authenticated;
grant select on hub_private.graded_windows_31 to service_role;

-- Keep the existing site-specific fallback inputs, date boundaries and reporter filters.
do $upgrade$
declare f regprocedure; definition text;
begin
  foreach f in array array['public.session_activity_day_details(date,date,uuid)'::regprocedure,
                           'public.session_activity_log(date,date,uuid)'::regprocedure] loop
    definition:=pg_get_functiondef(f);
    if position('hub_private.attendance_windows w' in definition)=0 then
      raise exception 'Unexpected attendance window source in %',f; end if;
    execute replace(definition,'hub_private.attendance_windows w','hub_private.graded_windows_31 w');
  end loop;
end $upgrade$;

create function public.meeting_audit_31(p_from date,p_to date,p_reporter uuid default null)
returns table(user_id uuid, checked_at timestamptz,ends_at timestamptz)
language sql stable set search_path='' as $audit$
  select m.person,m.checked_at,m.ends_at from hub_private.meeting_periods_31 m
  join public.users u on u.id=m.person
  where (p_reporter is null or u.reports_to=p_reporter or u.id=p_reporter)
    and m.checked_at < (p_to+1)::timestamp at time zone 'America/New_York'
    and m.ends_at > p_from::timestamp at time zone 'America/New_York'
  order by m.checked_at
$audit$;
revoke all on function public.meeting_audit_31(date,date,uuid) from public,anon,authenticated;
grant execute on function public.meeting_audit_31(date,date,uuid) to service_role;

create function public.current_meeting_31(p_person uuid)
returns timestamptz language sql stable set search_path='' as $current$
  select max(ends_at) from hub_private.meeting_periods_31
  where person=p_person and checked_at<=statement_timestamp() and ends_at>statement_timestamp()
$current$;
revoke all on function public.current_meeting_31(uuid) from public,anon,authenticated;
grant execute on function public.current_meeting_31(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.session_activity_presence()
 RETURNS TABLE(id uuid, name text, status text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT u.id, coalesce(nullif(u.name, ''), 'Team member')::text,
         CASE WHEN s.last_open_activity IS NULL THEN 'signed_out'
              WHEN public.current_meeting_31(u.id) is not null THEN 'active'
              WHEN statement_timestamp() >= s.last_open_activity + interval '5 minutes' THEN 'idle'
              ELSE 'active' END
  FROM public.users u
  LEFT JOIN LATERAL (
    SELECT max(a.last_activity_at) AS last_open_activity
    FROM hub_private.attendance_sessions a
    WHERE a.user_id = u.id AND a.ended_at IS NULL
      AND a.last_activity_at > statement_timestamp() - interval '45 minutes'
  ) s ON true
  WHERE u.active IS TRUE
  ORDER BY u.name, u.id;
$function$
;
commit;

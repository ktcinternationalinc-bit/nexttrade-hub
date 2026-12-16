-- One server timestamp per person and meeting occurrence. Never replace
-- another attendee's check-in or use note authorship to infer attendance.
create table public.meeting_checkins_21 (
  event_id uuid not null references public.calendar_events(id) on delete cascade,
  person uuid not null references public.users(id),
  checked_at timestamptz not null default now(),
  primary key (event_id,person)
);
alter table public.meeting_checkins_21 enable row level security;
revoke all on public.meeting_checkins_21 from public, anon, authenticated, service_role;
grant select, insert on public.meeting_checkins_21 to service_role;

create function public.meeting_checkin_21(p_event_id uuid, p_person uuid, p_record boolean)
returns jsonb language plpgsql security invoker set search_path = ''
as $checkin$
declare
  meeting public.calendar_events%rowtype;
  finished boolean := false;
  participants uuid[];
begin
  if not exists (select 1 from public.users where id=p_person and active and role<>'accountant') then
    return null;
  end if;
  -- Serialize check-ins against cancellation, reassignment and completion.
  select * into meeting from public.calendar_events e
    where e.id=p_event_id and e.event_type='meeting'
      and e.event_date <= (now() at time zone 'America/New_York')::date
      and e.cancelled_at is null
      and lower(coalesce(e.status,'')) not in ('cancelled','canceled','postponed')
      and lower(coalesce(e.event_status,'')) not in ('cancelled','canceled','postponed')
      and (p_person=e.assigned_to or p_person=e.created_by or p_person=any(e.attendees))
      and not coalesce(p_person=any(e.declined_by),false)
    for update;
  if not found then return null; end if;

  if p_record then
    insert into public.meeting_checkins_21(event_id,person,checked_at)
      values (meeting.id,p_person,case when meeting.checked_in_by=p_person
        and (meeting.checked_in_at at time zone 'America/New_York')::date>=meeting.event_date
        and meeting.checked_in_at<=now() then meeting.checked_in_at else now() end)
      on conflict (event_id,person) do nothing;
    -- Only the owner or creator completes the shared calendar entry. Other
    -- participants can arrive before or after them without stopping reminders.
    if not coalesce(meeting.completed,false) and
       (p_person=meeting.assigned_to or p_person=meeting.created_by) then
      update public.calendar_events set completed=true, event_status='attended',
        checked_in_by=case when checked_in_at is null then p_person else checked_in_by end,
        checked_in_at=coalesce(checked_in_at,now())
      where id=meeting.id;
      finished := true;
    end if;
  end if;
  select array(
    select person from public.meeting_checkins_21 where event_id=meeting.id
    union select meeting.checked_in_by where meeting.checked_in_by is not null
      and (meeting.checked_in_at at time zone 'America/New_York')::date>=meeting.event_date
      and meeting.checked_in_at<=now()
  ) into participants;
  return jsonb_build_object('participants',participants,'finished',finished,
    'completed',finished or coalesce(meeting.completed,false));
end;
$checkin$;
revoke all on function public.meeting_checkin_21(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.meeting_checkin_21(uuid,uuid,boolean) to service_role;

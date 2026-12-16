-- A small, private history records who was responsible at the time. Do not
-- infer a past owner from today's assignee. Store no ticket text or comments.
create table public.ticket_grade_states_22 (
  seq bigint generated always as identity primary key,
  ticket uuid not null,
  recorded timestamptz not null default statement_timestamp(),
  owner_id uuid,
  due date,
  phase text not null check(phase in ('open','closed','excluded'))
);
create index ticket_grade_timeline_22 on public.ticket_grade_states_22(ticket,recorded,seq);
alter table public.ticket_grade_states_22 enable row level security;
revoke all on public.ticket_grade_states_22 from public,anon,authenticated,service_role;
grant select on public.ticket_grade_states_22 to service_role;

create function public.capture_ticket_grade_22() returns trigger
language plpgsql security definer set search_path=''
as $capture$
declare
  allowed boolean := new.is_private is not true and new.is_confidential is not true and new.private_to is null;
  previous boolean;
  phase_now text;
begin
  if tg_op='UPDATE' then
    previous := old.is_private is not true and old.is_confidential is not true and old.private_to is null;
    if not previous and not allowed then return new; end if;
    if previous=allowed and new.status is not distinct from old.status and
       new.assigned_to is not distinct from old.assigned_to and new.due_date is not distinct from old.due_date then
      return new;
    end if;
    -- A later edit to a closed ticket cannot transfer a completed deadline.
    if previous and allowed and old.status='Closed' and new.status='Closed' then return new; end if;
  elsif not allowed then return new;
  end if;
  phase_now := case when not allowed then 'excluded'
    when new.status='Closed' then 'closed'
    when new.status in ('New','Acknowledged','In Progress','Blocked','On Hold','Review','Reopened','Waiting','Testing','Ready') then 'open'
    else 'excluded' end;
  insert into public.ticket_grade_states_22(ticket,owner_id,due,phase)
    values(new.id,case when allowed then new.assigned_to end,case when allowed then new.due_date end,phase_now);
  return new;
end;
$capture$;
revoke all on function public.capture_ticket_grade_22() from public,anon,authenticated,service_role;
create trigger ticket_grade_state_22 after insert or update of status,assigned_to,due_date,is_private,is_confidential,private_to
on public.tickets for each row execute function public.capture_ticket_grade_22();
-- Existing open tickets begin with a clean update clock. No historic misses.
insert into public.ticket_grade_states_22(ticket,owner_id,due,phase)
select id,assigned_to,due_date,'open' from public.tickets
where status in ('New','Acknowledged','In Progress','Blocked','On Hold','Review','Reopened','Waiting','Testing','Ready')
  and is_private is not true and is_confidential is not true and private_to is null;

create function public.work_grade_days_22(p_from date,p_to date,p_users uuid[])
returns table(person uuid, day date, kind text, n bigint)
language sql stable security invoker set search_path=''
as $work22$
with bounds as (
  select date '2026-12-16' as launch,
    least(p_to,(statement_timestamp() at time zone 'America/New_York')::date-1) as last_full
),
timeline as materialized (
  select s.*,(s.recorded at time zone 'America/New_York')::date as since,
    lead((s.recorded at time zone 'America/New_York')::date) over w as until_day,
    (lag(s.owner_id) over w is distinct from s.owner_id or lag(s.phase) over w is distinct from s.phase) as changed
  from public.ticket_grade_states_22 s join public.tickets t on t.id=s.ticket
  where t.is_private is not true and t.is_confidential is not true and t.private_to is null
  window w as (partition by s.ticket order by s.recorded,s.seq)
),
-- Last state on the first expired due date. Never transfer a late mark when
-- someone reassigns, reopens or extends an already overdue ticket.
expired as (
  select distinct on (t.ticket) t.ticket,t.owner_id,t.due,t.phase
  from timeline t cross join bounds b where t.due between b.launch and b.last_full
    and t.due>=t.since and (t.until_day is null or t.due<t.until_day)
  order by t.ticket,t.due,t.seq desc
),
episodes as (
  select t.ticket,t.owner_id,t.phase,t.since,
    lead(t.since) over (partition by t.ticket order by t.recorded,t.seq) as until_day
  from timeline t where t.changed
),
-- A handoff or reopening starts with two full workdays. An ordinary status
-- change or due-date edit by a helper must not reset the owner's clock.
active_days as (
  select t.ticket,t.owner_id,t.since,t.since+g.offset_days as d
  from episodes t cross join bounds b
  cross join lateral generate_series(greatest(1,b.launch-t.since),
    least(b.last_full,coalesce(t.until_day-1,b.last_full))-t.since) g(offset_days)
  where t.phase='open' and t.owner_id=any(p_users)
),
progress as (
  select c.ticket_id as ticket,c.created_by as actor,(c.created_at at time zone 'America/New_York')::date as d
  from public.ticket_comments c cross join bounds b
  where c.is_system is false and c.created_by=any(p_users)
    and c.created_at >= b.launch::timestamp at time zone 'America/New_York'
    and btrim(regexp_replace(c.comment_text,'<[^>]*>|&nbsp;|[[:space:]]','','gi'))<>''
    and c.comment_text not like '🔒 CLOSED by %' and c.comment_text not like '📎 Attached:%'
  union
  select a.record_id,a.changed_by,(a.created_at at time zone 'America/New_York')::date
  from public.audit_log a cross join bounds b
  where a.table_name='tickets' and a.action='update' and a.changed_by=any(p_users)
    and a.created_at >= b.launch::timestamp at time zone 'America/New_York'
    and exists(select 1 from jsonb_each(a.new_values) k
      where k.key in ('priority','status','title','description') and a.old_values ? k.key
        and k.value is distinct from a.old_values->k.key)
),
updates as (
  select d.*,extract(isodow from d.d)<>7 as workday,p.actor is not null as responded,
    count(p.actor) over (partition by d.ticket,d.since order by d.d) as period
  from active_days d left join progress p on p.ticket=d.ticket and p.actor=d.owner_id and p.d=d.d
),
elapsed as (
  select u.*,count(*) filter(where u.workday and not u.responded)
    over (partition by u.ticket,u.since,u.period order by u.d) as silent_days
  from updates u
),
checks as (
  select e.owner_id,e.due as d,
    case when e.phase='closed' then 'ticket_due_pass' else 'ticket_due_fail' end as outcome
  from expired e where e.phase in ('open','closed') and e.owner_id=any(p_users)
  union all
  select x.owner_id,x.d,case when x.responded then 'ticket_update_pass' else 'ticket_update_fail' end
  from elapsed x where x.responded or (x.workday and x.silent_days>0 and x.silent_days%2=0)
)
select v.person,v.day,v.kind,v.n from public.work_grade_days_21(p_from,p_to,p_users) v
where v.kind not in ('team_timely_pass','team_timely_fail')
union all
select c.owner_id,c.d,c.outcome,count(*) from checks c
where c.d>=coalesce(p_from,c.d) group by c.owner_id,c.d,c.outcome
$work22$;
revoke all on function public.work_grade_days_22(date,date,uuid[]) from public,anon,authenticated;
grant execute on function public.work_grade_days_22(date,date,uuid[]) to service_role;
notify pgrst,'reload schema';

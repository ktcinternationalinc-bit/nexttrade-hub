-- Deadlines belong to the assigned role. These are recorded order outcomes,
-- separate from the authenticated editor's action credit. No historical marks.
create table public.work_delivery_owners_24(
  duty text primary key check(duty in ('ship_day','client_docs')),
  person uuid not null references public.users(id),
  starts_at timestamptz not null default now()
);
do $$
declare aman uuid; yasmeen uuid;
begin
  select id into strict aman from public.users where active and trim(name)='Mahmoud Aman';
  select id into strict yasmeen from public.users where active and trim(name)='Yasmeen Mahmoud';
  if aman::text is distinct from (select owners->>'order_status' from public.work_difficulty_versions order by version desc limit 1)
  then raise exception 'Check the order stage assignment before activation'; end if;
  insert into public.work_delivery_owners_24(duty,person) values ('ship_day',aman),('client_docs',yasmeen);
end $$;

create table public.work_delivery_24(
  order_id bigint primary key check(order_id>0),
  shipped_at timestamptz,
  first_yes timestamptz,
  last_open timestamptz,
  seen_at timestamptz not null,
  ship_day date,
  ship_state text, doc_state text, doc_value text, due_at timestamptz,
  invalidated boolean not null default false
);
create table public.warehouse_reference_index_24(
  order_id bigint primary key check(order_id>0),
  release text, stage text, america_reference text, stamp text, observed_at timestamptz not null
);
alter table public.work_delivery_owners_24 enable row level security;
alter table public.work_delivery_24 enable row level security;
alter table public.warehouse_reference_index_24 enable row level security;
revoke all on public.work_delivery_owners_24,public.work_delivery_24,public.warehouse_reference_index_24 from public, anon, authenticated;
grant select on public.work_delivery_owners_24,public.work_delivery_24,public.warehouse_reference_index_24 to service_role;

-- Snapshot from the authenticated production monitor. A delayed poll cannot
-- replace newer facts or convert an uncertain completion into a late mark.
create function public.observe_work_delivery_24(p_seen timestamptz,p_rows jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  if p_seen is null or p_seen>now()+interval '2 minutes' or p_seen<now()-interval '30 minutes' or jsonb_typeof(p_rows)<>'array'
  then raise exception 'invalid observation'; end if;
  insert into public.warehouse_reference_index_24 as idx(order_id,release,stage,america_reference,stamp,observed_at)
  select x.id,left(x.release,100),left(x.stage,48),left(x.ref,255),left(x.stamp,30),p_seen
  from jsonb_to_recordset(p_rows) x(id bigint,release text,stage text,ref text,stamp text)
  where x.id>0
  on conflict(order_id) do update set release=excluded.release,stage=excluded.stage,america_reference=excluded.america_reference,
    stamp=excluded.stamp,observed_at=excluded.observed_at where idx.observed_at<excluded.observed_at;
  insert into public.work_delivery_24 as d(order_id,shipped_at,first_yes,last_open,seen_at,ship_day,ship_state,doc_state,doc_value,due_at)
  select x.id,x.ship_at,
    case when x.val='yes' and x.marked between x.ship_at and p_seen then x.marked end,
    case when x.docs in ('pending','overdue') and coalesce(x.val,'') in ('','no') then p_seen end,
    p_seen,x.load_day,x.ship,x.docs,x.val,x.due
  from jsonb_to_recordset(p_rows) x(id bigint,ship_at timestamptz,marked timestamptz,load_day date,ship text,docs text,val text,due timestamptz)
  where x.id>0 and (x.ship_at is null or x.ship_at<=p_seen)
  on conflict(order_id) do update set
    invalidated=d.invalidated or (d.shipped_at is not null and
      (d.shipped_at is distinct from excluded.shipped_at or d.ship_day is distinct from excluded.ship_day)),
    shipped_at=excluded.shipped_at,
    first_yes=case when excluded.doc_value='yes' and d.shipped_at=excluded.shipped_at
                    then coalesce(d.first_yes,excluded.first_yes) else excluded.first_yes end,
    last_open=case when d.shipped_at=excluded.shipped_at then coalesce(excluded.last_open,d.last_open) else excluded.last_open end,
    seen_at=excluded.seen_at,ship_day=excluded.ship_day,ship_state=excluded.ship_state,
    doc_state=excluded.doc_state,doc_value=excluded.doc_value,due_at=excluded.due_at
  where d.seen_at<excluded.seen_at;
  get diagnostics n=row_count;
  return n;
end $$;
revoke all on function public.observe_work_delivery_24(timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.observe_work_delivery_24(timestamptz,jsonb) to service_role;

create function public.work_order_timing_days_24(p_from date,p_to date,p_users uuid[])
returns table(person uuid,day date,kind text,n bigint)
language sql stable security invoker set search_path='' as $$
  with results as (
    select o.person,(d.shipped_at at time zone 'America/New_York')::date as event_day,
      case when (d.shipped_at at time zone 'America/New_York')::date=d.ship_day then 'ship_day_pass' else 'ship_day_fail' end as k
    from public.work_delivery_24 d join public.work_delivery_owners_24 o on o.duty='ship_day'
    where o.person=any(p_users) and not d.invalidated and d.ship_state in ('on_time','late')
      and d.shipped_at>=o.starts_at and d.ship_day>=(o.starts_at at time zone 'America/New_York')::date
      and (d.shipped_at at time zone 'America/New_York')::date>=d.ship_day
    union all
    select o.person, (case when d.doc_state='on_time' then d.first_yes else d.due_at end at time zone 'America/New_York')::date,
      case when d.doc_state='on_time' then 'client_docs_pass' else 'client_docs_fail' end
    from public.work_delivery_24 d join public.work_delivery_owners_24 o on o.duty='client_docs'
    where o.person=any(p_users) and not d.invalidated and d.shipped_at>=o.starts_at
      and d.due_at=d.shipped_at+interval '48 hours'
      and ((d.doc_state='on_time' and d.doc_value='yes' and d.first_yes between d.shipped_at and d.due_at)
        or (d.doc_state in ('late','overdue') and d.last_open>=d.due_at and d.seen_at>d.due_at))
  )
  select r.person,r.event_day,r.k,count(*) from results r where r.event_day between p_from and p_to group by 1,2,3
$$;
revoke all on function public.work_order_timing_days_24(date,date,uuid[]) from public,anon,authenticated;
grant execute on function public.work_order_timing_days_24(date,date,uuid[]) to service_role;

create function public.work_grade_days_24(p_from date,p_to date,p_users uuid[])
returns table(person uuid,day date,kind text,n bigint)
language sql stable security invoker set search_path='' as $$
  select * from public.work_grade_days_22(p_from,p_to,p_users)
  union all
  select * from public.work_order_timing_days_24(p_from,p_to,p_users)
$$;
revoke all on function public.work_grade_days_24(date,date,uuid[]) from public,anon,authenticated;
grant execute on function public.work_grade_days_24(date,date,uuid[]) to service_role;

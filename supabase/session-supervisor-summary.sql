-- Daily supervisor report, ET. Never make up idle minutes for old sessions.
create or replace function public.session_supervisor_summary(p_reporter uuid default null)
returns table(id uuid, name text, since date, days jsonb)
language sql stable set search_path='' as $$
  with bounds as (
    select (statement_timestamp() at time zone 'America/New_York')::date today,
      (select min(date) from public.user_sessions where logout_reason is distinct from 'presence_duplicate') first_record
  ), team as (
    select u.id, u.name::text, (u.created_at at time zone 'America/New_York')::date as joined
    from public.users u
    where u.active is true and (p_reporter is null or u.reports_to=p_reporter or u.id=p_reporter)
  ), measured as (
    select d.user_id, d.date, d.logged_in_seconds as logged, d.active_seconds as active,
      d.idle_seconds as idle, d.automatic_sign_outs as timeouts,
      case when d.logged_in_seconds<=28800 then 0::bigint else (
        -- Merge simultaneous logins before locating the eighth logged hour.
        -- Subtract only idle time within the remaining signed-in intervals.
        with merged as (
          select range_agg(tstzrange(greatest(s.started_at,edge.lo),least(stop.ts,edge.hi))) spans
          from public.session_activity_sessions s
          cross join lateral (select d.date::timestamp at time zone 'America/New_York' lo,
            (d.date+1)::timestamp at time zone 'America/New_York' hi) edge
          cross join lateral (select least(coalesce(s.ended_at,s.last_activity_at+interval '45 minutes'),statement_timestamp()) ts) stop
          where s.user_id=d.user_id and s.started_at<edge.hi and stop.ts>edge.lo and stop.ts>s.started_at
        ), intervals as (
          select span, sum(upper(span)-lower(span)) over(order by lower(span)) elapsed
          from merged cross join lateral unnest(spans) span
        ), extra as (
          select range_agg(tstzrange(greatest(lower(span),upper(span)-(elapsed-interval '8 hours')),upper(span))) spans
          from intervals where elapsed>interval '8 hours'
        ), idle as (
          select range_agg(tstzrange((j->>'idle_at')::timestamptz,(j->>'end_at')::timestamptz)) spans
          from jsonb_array_elements(d.idle_periods) j
        )
        select coalesce(floor(sum(extract(epoch from upper(r)-lower(r))))::bigint,0)
        from extra cross join idle cross join lateral unnest(extra.spans-coalesce(idle.spans,'{}'::tstzmultirange)) r
      ) end as overtime_active
    from bounds b cross join lateral public.session_activity_day_details(date '2000-01-01', b.today, p_reporter) d
  ), old_days as (
    select l.user_id, l.date,
      range_agg(tstzrange(greatest(l.login_at,l.date::timestamp at time zone 'America/New_York'),
        least(coalesce(l.logout_at,l.last_seen,l.login_at),
          (l.date+1)::timestamp at time zone 'America/New_York', statement_timestamp()))) filter (
        where least(coalesce(l.logout_at,l.last_seen,l.login_at),(l.date+1)::timestamp at time zone 'America/New_York',
          statement_timestamp()) > greatest(l.login_at,l.date::timestamp at time zone 'America/New_York')
      ) spans,
      count(*) filter(where l.logout_reason='auto_timeout') timeouts
    from public.user_sessions l join team t on t.id=l.user_id
    where l.login_at is not null and l.date is not null and l.logout_reason is distinct from 'presence_duplicate'
      and not exists(select 1 from measured m where m.user_id=l.user_id and m.date=l.date)
    group by l.user_id,l.date
  ), combined as (
    select * from measured
    union all
    select o.user_id,o.date,
      (select floor(sum(extract(epoch from upper(span)-lower(span))))::bigint from unnest(o.spans) span),
      null::bigint,null::bigint,o.timeouts,null::bigint from old_days o
  )
  select t.id,t.name,least(coalesce(min(c.date),b.today), greatest(t.joined,b.first_record)),
    coalesce(jsonb_agg(jsonb_build_object('date',c.date,'logged',c.logged,'active',c.active,
      'idle',c.idle,'timeouts',c.timeouts,'overtime_active',c.overtime_active) order by c.date) filter(where c.date is not null),'[]'::jsonb)
  from team t cross join bounds b left join combined c on c.user_id=t.id
  group by t.id,t.name,t.joined,b.first_record,b.today order by t.name,t.id
$$;
revoke all on function public.session_supervisor_summary(uuid) from public,anon,authenticated;
grant execute on function public.session_supervisor_summary(uuid) to service_role;
notify pgrst,'reload schema';


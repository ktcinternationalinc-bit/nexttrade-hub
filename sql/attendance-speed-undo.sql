-- Takes sql/attendance-speed.sql back: the two readings and the list of indexes as they were on 31 December 2026. No record is touched.
BEGIN;
SET LOCAL lock_timeout = '10s';

DO $check$
BEGIN
  IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc WHERE oid = 'public.session_activity_day_details(date,date,uuid)'::regprocedure)
     NOT IN ('435a070546e14b1a0723b04c49b56c3d', '09499adc6cb712d69828abeafba13b0c')
     OR md5(pg_get_viewdef('hub_private.graded_windows_31'::regclass)) NOT IN ('9d95744e825c578e52b79fb6d0911ce2', '6bf7e727d82ca98cc78477f251eb37b1') THEN
    RAISE EXCEPTION 'The attendance function was changed in the meantime. Nothing was done.';
  END IF;
END $check$;

CREATE OR REPLACE FUNCTION public.session_activity_day_details(p_from date, p_to date, p_reporter uuid DEFAULT NULL::uuid)
 RETURNS TABLE(user_id uuid, date date, logged_in_seconds bigint, active_seconds bigint, idle_seconds bigint, last_activity_at timestamp with time zone, signed_out_sessions bigint, automatic_sign_outs bigint, idle_periods jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  WITH sessions AS (
    SELECT s.*, least(coalesce(s.ended_at, s.last_activity_at + interval '45 minutes'),
                      statement_timestamp()) AS stopped
    FROM hub_private.attendance_sessions s
    JOIN public.users u ON u.id = s.user_id
    WHERE (p_reporter IS NULL OR u.reports_to = p_reporter OR u.id = p_reporter)
      AND s.started_at < ((p_to + 1)::timestamp AT TIME ZONE 'America/New_York')
      AND coalesce(s.ended_at, s.last_activity_at + interval '45 minutes')
          > (p_from::timestamp AT TIME ZONE 'America/New_York')
  ), days AS (
    SELECT s.user_id, s.source, s.id, s.started_at, s.stopped,
           day.day, day.day::timestamp AT TIME ZONE 'America/New_York' AS day_start,
           (day.day + 1)::timestamp AT TIME ZONE 'America/New_York' AS day_end
    FROM sessions s
    CROSS JOIN LATERAL (
      SELECT greatest(p_from, (s.started_at AT TIME ZONE 'America/New_York')::date) + offset_day AS day
      FROM generate_series(0,
        least(p_to, (s.stopped AT TIME ZONE 'America/New_York')::date) -
        greatest(p_from, (s.started_at AT TIME ZONE 'America/New_York')::date)
      ) AS offset_day
    ) day
    WHERE s.stopped > s.started_at
      AND s.stopped > day.day::timestamp AT TIME ZONE 'America/New_York'
  ), logged AS (
    SELECT d.user_id, d.day,
      range_agg(tstzrange(greatest(d.started_at, d.day_start), least(d.stopped, d.day_end))) AS spans
    FROM days d GROUP BY d.user_id, d.day
  ), active AS (
    SELECT d.user_id, d.day,
      range_agg(tstzrange(greatest(w.started_at, d.day_start),
        least(w.last_activity_at + w.idle_after, d.stopped, d.day_end))) AS spans,
      max(w.last_activity_at) FILTER (WHERE w.last_activity_at >= d.day_start
        AND w.last_activity_at < d.day_end) AS last_activity_at
    FROM days d
    JOIN hub_private.graded_windows_31 w ON w.source = d.source AND w.session_id = d.id
    WHERE w.started_at < least(d.stopped, d.day_end)
      AND w.last_activity_at + w.idle_after > d.day_start
    GROUP BY d.user_id, d.day
  ), spans_by_person AS (
    SELECT l.user_id,l.day,l.spans,a.last_activity_at,
      l.spans - coalesce(a.spans, '{}'::tstzmultirange) AS idle_spans
    FROM logged l LEFT JOIN active a ON a.user_id = l.user_id AND a.day = l.day
  ), totals AS (
    SELECT l.user_id, l.day, l.last_activity_at, l.idle_spans, l.spans,
      (SELECT floor(sum(extract(epoch FROM upper(span) - lower(span))))::bigint
        FROM unnest(l.spans) AS span) AS logged_in_seconds,
        -- Sum all idle spans before rounding. Independent rounding of logged
        -- and active time made completed idle seconds fluctuate during work.
        coalesce((SELECT floor(sum(extract(epoch FROM upper(span) - lower(span))))::bigint
          FROM unnest(l.idle_spans) AS span), 0) AS idle_seconds
    FROM spans_by_person l
  ), outcomes AS (
    SELECT s.user_id,
      ((s.stopped - interval '1 microsecond') AT TIME ZONE 'America/New_York')::date AS day,
      count(DISTINCT s.stopped) AS signed_out_sessions,
      count(DISTINCT s.stopped) FILTER (WHERE s.ended_at IS NULL OR s.logout_reason = 'auto_timeout') AS automatic_sign_outs
    FROM sessions s
    WHERE coalesce(s.ended_at, s.last_activity_at + interval '45 minutes') <= statement_timestamp()
      -- An unattended device can expire without signing the person out.
      AND NOT EXISTS (
        SELECT 1 FROM hub_private.attendance_sessions other
        WHERE other.user_id=s.user_id AND other.started_at<=s.stopped
          AND coalesce(other.ended_at,other.last_activity_at + interval '45 minutes')>s.stopped
      )
    GROUP BY s.user_id, 2
  )
  SELECT t.user_id, t.day, t.logged_in_seconds, t.logged_in_seconds - t.idle_seconds,
         t.idle_seconds, t.last_activity_at,
         coalesce(o.signed_out_sessions, 0), coalesce(o.automatic_sign_outs, 0),
         coalesce((SELECT jsonb_agg(jsonb_build_object(
           'idle_at',lower(span),'end_at',upper(span),
           'seconds',floor(elapsed)-floor(elapsed-extract(epoch FROM upper(span)-lower(span))),
           'outcome',CASE WHEN upper(span)=statement_timestamp() THEN 'ongoing'
             WHEN upper(span)=(t.day+1)::timestamp AT TIME ZONE 'America/New_York' THEN 'day_end'
             WHEN t.spans @> upper(span) THEN 'returned' ELSE 'signed_out' END
         ) ORDER BY lower(span)) FROM (
           -- Carry fractional seconds into the next interval so the details
           -- add up to the exact number of whole seconds in the daily total.
           SELECT span,sum(extract(epoch FROM upper(span)-lower(span)))
             OVER (ORDER BY lower(span)) AS elapsed FROM unnest(t.idle_spans) span
         ) intervals),'[]'::jsonb)
  FROM totals t LEFT JOIN outcomes o ON o.user_id = t.user_id AND o.day = t.day
  ORDER BY t.day, t.user_id;
$function$;

CREATE OR REPLACE VIEW hub_private.graded_windows_31 AS
WITH meetings AS MATERIALIZED (
  SELECT s.source, s.id AS session_id, greatest(s.started_at, m.checked_at) AS started_at,
    least(m.ends_at, coalesce(s.ended_at, s.last_activity_at + interval '45 minutes'), statement_timestamp()) AS stopped
  FROM hub_private.meeting_periods_31 m JOIN hub_private.attendance_sessions s ON s.user_id = m.person
  WHERE m.checked_at < least(coalesce(s.ended_at, s.last_activity_at + interval '45 minutes'), statement_timestamp())
    AND s.started_at < m.ends_at
), affected AS (
  SELECT DISTINCT source, session_id FROM meetings
), parts AS (
  SELECT w.source, w.session_id, w.started_at, w.last_activity_at + w.idle_after AS stopped
  FROM hub_private.attendance_windows w JOIN affected USING (source, session_id)
  UNION ALL
  SELECT source, session_id, started_at, stopped FROM meetings WHERE stopped > started_at
), merged AS (
  SELECT source, session_id, range_agg(tstzrange(started_at, stopped)) AS spans
  FROM parts GROUP BY source, session_id
)
SELECT w.source, w.session_id, w.started_at, w.last_activity_at, w.idle_after
FROM hub_private.attendance_windows w
WHERE NOT EXISTS (SELECT 1 FROM affected a WHERE a.source = w.source AND a.session_id = w.session_id)
UNION ALL
SELECT m.source, m.session_id, lower(span.span), upper(span.span), interval '0 seconds'
FROM merged m CROSS JOIN LATERAL unnest(m.spans) span(span);

DROP INDEX IF EXISTS public.session_activity_sessions_signed_out;
COMMIT;

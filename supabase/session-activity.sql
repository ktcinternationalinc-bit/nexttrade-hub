BEGIN;

CREATE TABLE IF NOT EXISTS public.session_activity_sessions (
  source text NOT NULL CHECK (source IN ('hub', 'warehouse')),
  id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  last_activity_at timestamptz NOT NULL,
  ended_at timestamptz,
  logout_reason text CHECK (logout_reason IN ('manual', 'auto_timeout')),
  PRIMARY KEY (source, id)
);

CREATE INDEX IF NOT EXISTS session_activity_sessions_user_start
  ON public.session_activity_sessions (user_id, started_at DESC);

CREATE TABLE IF NOT EXISTS public.session_activity_windows (
  source text NOT NULL,
  session_id uuid NOT NULL,
  started_at timestamptz NOT NULL,
  last_activity_at timestamptz NOT NULL,
  PRIMARY KEY (source, session_id, started_at),
  FOREIGN KEY (source, session_id)
    REFERENCES public.session_activity_sessions (source, id) ON DELETE CASCADE
);

-- Keep the original allowance on prior windows. Only change the still-running
-- grace period, without attributing new idle time before this rollout.
ALTER TABLE public.session_activity_windows ADD COLUMN IF NOT EXISTS idle_after interval NOT NULL DEFAULT interval '10 minutes';
ALTER TABLE public.session_activity_windows ALTER COLUMN idle_after SET DEFAULT interval '5 minutes';
UPDATE public.session_activity_windows w
SET idle_after = greatest(interval '5 minutes', statement_timestamp() - w.last_activity_at)
FROM public.session_activity_sessions s
WHERE s.source = w.source AND s.id = w.session_id AND s.ended_at IS NULL
  AND s.last_activity_at = w.last_activity_at AND w.idle_after = interval '10 minutes'
  AND w.last_activity_at > statement_timestamp() - interval '10 minutes';

ALTER TABLE public.session_activity_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_activity_windows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.session_activity_sessions, public.session_activity_windows FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.session_activity_sessions, public.session_activity_windows TO service_role;

CREATE OR REPLACE FUNCTION public.session_activity_profile(p_auth_id uuid, p_email text)
RETURNS TABLE (id uuid, role text, active boolean)
LANGUAGE sql STABLE SET search_path = ''
AS $$
  WITH direct AS (
    SELECT u.id, u.role::text, u.active FROM public.users u WHERE u.id = p_auth_id
  ), by_email AS (
    SELECT u.id, u.role::text, u.active, count(*) OVER () AS matches
    FROM public.users u
    WHERE p_email IS NOT NULL AND lower(btrim(u.email)) = lower(btrim(p_email))
  )
  SELECT * FROM direct
  UNION ALL
  SELECT e.id, e.role, e.active FROM by_email e
  WHERE e.matches = 1 AND NOT EXISTS (SELECT 1 FROM direct);
$$;

CREATE OR REPLACE FUNCTION public.record_session_activity(
  p_source text, p_id uuid, p_user_id uuid, p_action text, p_activity_at timestamptz DEFAULT NULL
)
RETURNS TABLE (
  server_at timestamptz, last_activity_at timestamptz, expires_at timestamptz,
  ended_at timestamptz, logout_reason text
)
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  current_session public.session_activity_sessions%ROWTYPE;
  now_at timestamptz := clock_timestamp();
  action_at timestamptz;
  previous_window timestamptz;
BEGIN
  IF p_action = 'start' THEN
    INSERT INTO public.session_activity_sessions AS s
      (source, id, user_id, started_at, last_activity_at)
      VALUES (p_source, p_id, p_user_id, now_at, now_at)
      ON CONFLICT (source, id) DO NOTHING;
    IF FOUND THEN
      INSERT INTO public.session_activity_windows (source, session_id, started_at, last_activity_at)
        VALUES (p_source, p_id, now_at, now_at);
    END IF;
  END IF;

  SELECT s.* INTO current_session
  FROM public.session_activity_sessions s
  WHERE s.source = p_source AND s.id = p_id AND s.user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  now_at := clock_timestamp();
  IF current_session.ended_at IS NULL
     AND now_at >= current_session.last_activity_at + interval '45 minutes' THEN
    current_session.ended_at := current_session.last_activity_at + interval '45 minutes';
    current_session.logout_reason := 'auto_timeout';
  ELSIF current_session.ended_at IS NULL AND p_action = 'logout' THEN
    current_session.ended_at := now_at;
    current_session.logout_reason := 'manual';
  ELSIF current_session.ended_at IS NULL AND p_action = 'activity' THEN
    action_at := least(now_at, coalesce(p_activity_at, now_at));
    IF action_at > current_session.last_activity_at AND action_at >= now_at - interval '2 minutes' THEN
      IF action_at - current_session.last_activity_at <= interval '5 minutes'
         AND (action_at AT TIME ZONE 'America/New_York')::date =
             (current_session.last_activity_at AT TIME ZONE 'America/New_York')::date THEN
        SELECT max(w.started_at) INTO previous_window
        FROM public.session_activity_windows w WHERE w.source = p_source AND w.session_id = p_id;
        UPDATE public.session_activity_windows w SET last_activity_at = action_at, idle_after = interval '5 minutes'
        WHERE w.source = p_source AND w.session_id = p_id AND w.started_at = previous_window;
      ELSE
        INSERT INTO public.session_activity_windows (source, session_id, started_at, last_activity_at)
          VALUES (p_source, p_id, action_at, action_at);
      END IF;
      current_session.last_activity_at := action_at;
    END IF;
  END IF;

  UPDATE public.session_activity_sessions s
  SET last_activity_at = current_session.last_activity_at,
      ended_at = current_session.ended_at, logout_reason = current_session.logout_reason
  WHERE s.source = p_source AND s.id = p_id
    AND (s.last_activity_at, s.ended_at, s.logout_reason) IS DISTINCT FROM
        (current_session.last_activity_at, current_session.ended_at, current_session.logout_reason);

  RETURN QUERY SELECT now_at, current_session.last_activity_at,
    current_session.last_activity_at + interval '45 minutes', current_session.ended_at,
    current_session.logout_reason;
END;
$$;

CREATE OR REPLACE FUNCTION public.session_activity_day_details(p_from date, p_to date, p_reporter uuid DEFAULT NULL)
RETURNS TABLE (
  user_id uuid, date date, logged_in_seconds bigint, active_seconds bigint,
  idle_seconds bigint, last_activity_at timestamptz,
  signed_out_sessions bigint, automatic_sign_outs bigint, idle_periods jsonb
)
LANGUAGE sql STABLE SET search_path = ''
AS $$
  WITH sessions AS (
    SELECT s.*, least(coalesce(s.ended_at, s.last_activity_at + interval '45 minutes'),
                      statement_timestamp()) AS stopped
    FROM public.session_activity_sessions s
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
    JOIN public.session_activity_windows w ON w.source = d.source AND w.session_id = d.id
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
        SELECT 1 FROM public.session_activity_sessions other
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
$$;
REVOKE ALL ON FUNCTION public.session_activity_day_details(date,date,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.session_activity_day_details(date,date,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.session_activity_days(p_from date, p_to date, p_reporter uuid DEFAULT NULL)
RETURNS TABLE (
  user_id uuid, date date, logged_in_seconds bigint, active_seconds bigint,
  idle_seconds bigint, last_activity_at timestamptz,
  signed_out_sessions bigint, automatic_sign_outs bigint
)
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT user_id,date,logged_in_seconds,active_seconds,idle_seconds,last_activity_at,
         signed_out_sessions,automatic_sign_outs
  FROM public.session_activity_day_details(p_from,p_to,p_reporter);
$$;

CREATE OR REPLACE FUNCTION public.session_activity_presence()
RETURNS TABLE (id uuid, name text, status text)
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT u.id, coalesce(nullif(u.name, ''), 'Team member')::text,
         CASE WHEN coalesce(s.last_open_activity, prior.activity) IS NULL THEN 'signed_out'
              WHEN statement_timestamp() >= coalesce(s.last_open_activity, prior.activity) + interval '5 minutes' THEN 'idle'
              ELSE 'active' END
  FROM public.users u
  LEFT JOIN LATERAL (
    SELECT max(a.last_activity_at) AS last_open_activity
    FROM public.session_activity_sessions a
    WHERE a.user_id = u.id AND a.ended_at IS NULL
      AND a.last_activity_at > statement_timestamp() - interval '45 minutes'
  ) s ON true
  -- Before the first tracker registration only, a still-open pre-rollout tab
  -- can report its heartbeat. It must never reopen an expired tracked login.
  LEFT JOIN LATERAL (
    SELECT coalesce(l.last_active,l.login_at) AS activity
    FROM (
      SELECT login_at, last_active, last_seen, logout_at FROM public.user_sessions
      WHERE user_id=u.id ORDER BY login_at DESC LIMIT 1
    ) l
    WHERE l.logout_at IS NULL AND l.last_seen > statement_timestamp() - interval '4 minutes'
      AND coalesce(l.last_active,l.login_at) > statement_timestamp() - interval '45 minutes'
      AND NOT EXISTS (SELECT 1 FROM public.session_activity_sessions a WHERE a.user_id=u.id AND a.source='hub')
  ) prior ON true
  WHERE u.active IS TRUE
  ORDER BY u.name, u.id;
$$;

REVOKE ALL ON FUNCTION public.session_activity_profile(uuid, text),
  public.record_session_activity(text, uuid, uuid, text, timestamptz),
  public.session_activity_days(date, date, uuid), public.session_activity_presence()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.session_activity_profile(uuid, text),
  public.record_session_activity(text, uuid, uuid, text, timestamptz),
  public.session_activity_days(date, date, uuid), public.session_activity_presence()
  TO service_role;

-- Show login/logout pairs without exposing authentication session identifiers.
CREATE OR REPLACE FUNCTION public.session_activity_log(p_from date,p_to date,p_reporter uuid DEFAULT NULL)
RETURNS TABLE(user_id uuid,source text,date date,login_at timestamptz,logout_at timestamptz,logout_reason text,idle_periods jsonb)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT s.user_id,s.source,(s.started_at AT TIME ZONE 'America/New_York')::date,s.started_at,
    coalesce(s.ended_at,case when s.last_activity_at + interval '45 minutes' <= statement_timestamp()
      then s.last_activity_at + interval '45 minutes' end),
    coalesce(s.logout_reason,case when s.last_activity_at + interval '45 minutes' <= statement_timestamp()
      then 'auto_timeout' end),
    coalesce((
      SELECT jsonb_agg(jsonb_build_object('idle_at', t.idle_at, 'returned_at', t.returned_at,
          'seconds',floor(extract(epoch FROM least(t.returned_at, s.ended_at,
            s.last_activity_at + interval '45 minutes',statement_timestamp()) - t.idle_at)))
        ORDER BY t.idle_at)
      FROM (
        SELECT w.last_activity_at + w.idle_after AS idle_at,
               lead(w.started_at) OVER (ORDER BY w.started_at) AS returned_at
        FROM public.session_activity_windows w
        WHERE w.source = s.source AND w.session_id = s.id
      ) t
      WHERE t.idle_at < least(t.returned_at, s.ended_at, s.last_activity_at + interval '45 minutes', statement_timestamp())
    ),'[]'::jsonb)
  FROM public.session_activity_sessions s JOIN public.users u ON u.id=s.user_id
  WHERE (p_reporter IS NULL OR u.reports_to=p_reporter OR s.user_id=p_reporter)
    AND s.started_at < ((p_to + 1)::timestamp AT TIME ZONE 'America/New_York')
    AND coalesce(s.ended_at,least(statement_timestamp(),s.last_activity_at + interval '45 minutes'))
      >= (p_from::timestamp AT TIME ZONE 'America/New_York')
  ORDER BY s.started_at DESC,s.source,s.id
$$;
REVOKE ALL ON FUNCTION public.session_activity_log(date,date,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.session_activity_log(date,date,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;

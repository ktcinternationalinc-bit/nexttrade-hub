-- v55.83-ALG — on which clock the time of a calendar entry was typed: New York or Cairo.
-- Max 27 Dec 2026: "the alert should also remind you if there's a meeting scheduled. Okay, you get an alert before 15 minutes before the
-- meeting", and about the clock of the meetings: "both times".
-- RUN ONCE, by Max's own yes, BEFORE this version goes live. It can be run twice: the second time changes nothing.
-- It deletes nothing and changes no meeting: it adds one empty column, one function, and puts waiting reminder e-mails on the right hour.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. The clock of an entry. Empty = nobody said it yet: the Hub reads it as Cairo time, as it always did.
ALTER TABLE public.calendar_events ADD COLUMN IF NOT EXISTS time_zone text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'calendar_events_time_zone_check' AND conrelid = 'public.calendar_events'::regclass) THEN
    ALTER TABLE public.calendar_events ADD CONSTRAINT calendar_events_time_zone_check CHECK (time_zone IS NULL OR time_zone IN ('America/New_York', 'Africa/Cairo'));
  END IF;
END $$;

-- 2. "This is New York time": one answer for the whole repeating meeting. It sets the clock on the days still to come (and on the first
--    entry, from which new days are made) and moves the waiting "30 minutes before" e-mails with it. Past days stay as they are.
--    Only the Hub's server can call it, after it checked who asks. Answers how many entries have the clock now.
CREATE OR REPLACE FUNCTION public.calendar_clock_set(p_event uuid, p_zone text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  ev public.calendar_events%ROWTYPE;
  ids uuid[];
BEGIN
  IF p_zone IS NULL OR p_zone NOT IN ('America/New_York', 'Africa/Cairo') THEN RAISE EXCEPTION 'unknown clock'; END IF;
  SELECT * INTO ev FROM public.calendar_events WHERE id = p_event;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT array_agg(e.id) INTO ids FROM public.calendar_events e
   WHERE e.id = ev.id
      OR (ev.series_id IS NOT NULL AND e.series_id = ev.series_id
          AND (e.is_series_master OR e.event_date >= (now() AT TIME ZONE 'America/New_York')::date));
  UPDATE public.calendar_events e SET time_zone = p_zone, updated_at = now()
   WHERE e.id = ANY (ids) AND e.time_zone IS DISTINCT FROM p_zone;
  UPDATE public.scheduled_reminders r
     SET scheduled_for = ((e.event_date + e.event_time) AT TIME ZONE p_zone) - interval '30 minutes'
    FROM public.calendar_events e
   WHERE e.id = ANY (ids) AND e.event_time IS NOT NULL
     AND r.target_kind = 'event' AND r.target_id = e.id AND r.remind_type = '30min_before' AND r.sent_at IS NULL
     AND r.scheduled_for <> ((e.event_date + e.event_time) AT TIME ZONE p_zone) - interval '30 minutes'
     AND NOT EXISTS (SELECT 1 FROM public.scheduled_reminders x
                      WHERE x.target_kind = 'event' AND x.target_id = r.target_id AND x.target_user_id = r.target_user_id AND x.remind_type = '30min_before'
                        AND x.scheduled_for = ((e.event_date + e.event_time) AT TIME ZONE p_zone) - interval '30 minutes');
  RETURN cardinality(ids);
END $$;
REVOKE ALL ON FUNCTION public.calendar_clock_set(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calendar_clock_set(uuid, text) TO service_role;

-- 3. The waiting "30 minutes before" e-mails were worked out without Egypt's summer time: from 30 April 2027 on they would leave one hour
--    too late, 30 minutes after the start. This puts them on the right hour. No e-mail is added or taken away.
UPDATE public.scheduled_reminders r
   SET scheduled_for = ((e.event_date + e.event_time) AT TIME ZONE COALESCE(e.time_zone, 'Africa/Cairo')) - interval '30 minutes'
  FROM public.calendar_events e
 WHERE r.target_kind = 'event' AND r.target_id = e.id AND r.remind_type = '30min_before' AND r.sent_at IS NULL AND e.event_time IS NOT NULL
   AND r.scheduled_for > now() + interval '1 day'
   AND r.scheduled_for = ((e.event_date + e.event_time) AT TIME ZONE 'UTC') - interval '2 hours' - interval '30 minutes'
   AND r.scheduled_for <> ((e.event_date + e.event_time) AT TIME ZONE COALESCE(e.time_zone, 'Africa/Cairo')) - interval '30 minutes'
   AND NOT EXISTS (SELECT 1 FROM public.scheduled_reminders x
                    WHERE x.target_kind = 'event' AND x.target_id = r.target_id AND x.target_user_id = r.target_user_id AND x.remind_type = '30min_before'
                      AND x.scheduled_for = ((e.event_date + e.event_time) AT TIME ZONE COALESCE(e.time_zone, 'Africa/Cairo')) - interval '30 minutes');

COMMIT;
NOTIFY pgrst, 'reload schema';

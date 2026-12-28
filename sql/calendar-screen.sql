-- THE NEW CALENDAR SCREEN: HOW LONG AN ENTRY TAKES, AND WORKING HOURS
-- Max 28 Dec 2026: "Examine calendar. Look for gaps ...", then "All" (step 2 of the plan he saw).
-- RUN ONCE, by Max's own yes, after calendar-clock.sql. It can be run twice: the second time changes nothing.
-- It may be run before the new version is live: the version of today goes on as before.
-- ADD ONLY: no entry is changed, moved or deleted. Until it is run the calendar works as before; the new things stay hidden.
--   1  an entry can say how long it takes, in minutes. A length and not an end time: an entry that is moved keeps its length by itself, and
--      nobody has to say a second clock. Every entry of today stays without one.
--   2  the working hours of a person: from, to, and on which clock. Read and written only by the Hub's server; a browser gets no access.
-- Days off need nothing new: the calendar reads and writes the marks of Attendance ("Weekly days off & vacation", attendance_calendar_30),
-- so there is one list. This script does not touch that table.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'calendar_events' AND column_name = 'time_zone') THEN
    RAISE EXCEPTION 'Run calendar-clock.sql first. Nothing was changed.';
  END IF;
END $$;

-- 1. How long an entry takes: from 5 minutes to 24 hours, or not said.
ALTER TABLE public.calendar_events ADD COLUMN IF NOT EXISTS length_min integer;
ALTER TABLE public.calendar_events DROP CONSTRAINT IF EXISTS calendar_events_length_min_check;
ALTER TABLE public.calendar_events ADD CONSTRAINT calendar_events_length_min_check CHECK (length_min IS NULL OR length_min BETWEEN 5 AND 1440);
COMMENT ON COLUMN public.calendar_events.length_min IS 'How long it takes, in minutes. Empty = nobody said it.';

-- 2. The working hours, one line for a person. Taken back = is_set is false; the line stays.
-- person_id is a plain number without a tie to the table of the users: with one, nobody who saved hours could be removed in the Hub any more.
CREATE TABLE IF NOT EXISTS public.calendar_hours (
  person_id   uuid PRIMARY KEY,
  time_zone   text NOT NULL CHECK (time_zone IN ('America/New_York', 'Africa/Cairo')),
  from_time   time NOT NULL,
  to_time     time NOT NULL,                                                       -- before from_time = it ends on the next day
  is_set      boolean NOT NULL DEFAULT true,
  updated_by  uuid NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (from_time <> to_time)
);

-- Who may do what: the Hub's server only, and it cannot delete.
ALTER TABLE public.calendar_hours ENABLE ROW LEVEL SECURITY;    -- no policy is added: browsers get nothing
REVOKE ALL ON public.calendar_hours FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.calendar_hours TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';

-- TO TAKE IT BACK (only if something is wrong). Nothing that was typed is lost: the lengths are copied first, the hours are only put aside.
--   CREATE TABLE public.calendar_length_copy AS SELECT id, length_min FROM public.calendar_events WHERE length_min IS NOT NULL;
--   ALTER TABLE public.calendar_length_copy ENABLE ROW LEVEL SECURITY;
--   REVOKE ALL ON public.calendar_length_copy FROM PUBLIC, anon, authenticated;
--   ALTER TABLE public.calendar_events DROP CONSTRAINT IF EXISTS calendar_events_length_min_check;
--   ALTER TABLE public.calendar_events DROP COLUMN IF EXISTS length_min;
--   ALTER TABLE public.calendar_hours RENAME TO calendar_hours_old;
--   NOTIFY pgrst, 'reload schema';
-- The screen sees by itself that they are gone and hides the new things again. Days off are not touched. The script can then be run again.

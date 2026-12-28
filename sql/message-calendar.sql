-- MESSAGES: A REMINDER OR A MEETING IN THE CALENDAR, MADE FROM A MESSAGE
-- Max 27 Dec 2026: "maybe a link to put it in the calendar. So add the calendar, like a reminder, add reminder to calendar, or create meeting
-- in calendar. That would be all the topic right from that message that you can go right to it and do it."
-- RUN ONCE, by Max's own yes, AFTER message-tickets.sql and calendar-clock.sql. It can be run twice: the second time changes nothing.
-- ADD ONLY: no message, no ticket and no calendar entry is changed, moved or deleted.
--   1  one new table: which calendar entry was made of which message.
--   2  a conversation may keep one more small line: "put a meeting in the calendar".
--   3  the calendar may hold a "Reminder" and a "Deadline" (its form offers both today, but the database refused them).
--   4  the entry and its link to the message are saved in one go, once.
-- Used only by the Hub's server. A browser gets no access to the new table.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF to_regclass('public.hub_chat_tickets') IS NULL THEN RAISE EXCEPTION 'Run message-tickets.sql first. Nothing was changed.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'calendar_events' AND column_name = 'time_zone') THEN
    RAISE EXCEPTION 'Run calendar-clock.sql first. Nothing was changed.';
  END IF;
END $$;

-- 1. Which entry came from which message. No hard link to the entry: it can still be taken out of the calendar as today, then the message says so.
CREATE TABLE IF NOT EXISTS public.hub_chat_events (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chat_id   uuid NOT NULL REFERENCES public.hub_chats (id),
  line_id   bigint NOT NULL REFERENCES public.hub_chat_lines (id),   -- the message
  event_id  uuid NOT NULL UNIQUE,                                    -- the entry in the calendar
  what      text NOT NULL CHECK (what IN ('meeting', 'reminder')),
  made_by   uuid NOT NULL,
  made_at   timestamptz NOT NULL DEFAULT now(),
  send_key  text NOT NULL CHECK (send_key ~ '^[0-9a-z-]{16,64}$'),   -- the same press arriving twice makes one entry
  UNIQUE (made_by, send_key)
);
CREATE INDEX IF NOT EXISTS hub_chat_events_chat_idx ON public.hub_chat_events (chat_id);
CREATE INDEX IF NOT EXISTS hub_chat_events_line_idx ON public.hub_chat_events (line_id);

-- 2. The small line. (The other ones are those of message-tickets.sql.)
ALTER TABLE public.hub_chat_lines DROP CONSTRAINT IF EXISTS hub_chat_lines_kind_check;
ALTER TABLE public.hub_chat_lines ADD CONSTRAINT hub_chat_lines_kind_check CHECK (kind IN ('text', 'closed', 'reopened', 'subject', 'agreed', 'not_agreed', 'withdrawn',
  'ticket_made', 'ticket_closed', 'ticket_resolved', 'ticket_reopened', 'meeting_made'));

-- 3. Two more kinds of entries.
ALTER TABLE public.calendar_events DROP CONSTRAINT IF EXISTS calendar_events_event_type_check;
ALTER TABLE public.calendar_events ADD CONSTRAINT calendar_events_event_type_check CHECK (event_type IN ('task', 'meeting', 'call', 'visit', 'reminder', 'deadline'));

-- 4. Make the entry. The Hub's server checked who may do it; the database checks it once more. A message has one meeting at a time, and each
--    person one reminder of it at a time; one that was called off, is done, has started or was taken out does not count.
CREATE OR REPLACE FUNCTION public.hub_event_from_message(p_me uuid, p_chat uuid, p_line bigint, p_what text, p_title text, p_text text, p_date date, p_time time, p_zone text, p_people uuid[], p_place text, p_link text, p_key text)
RETURNS TABLE (event_id uuid, made boolean) LANGUAGE plpgsql SET search_path = '' AS $make_event$
DECLARE eid uuid;
BEGIN
  PERFORM 1 FROM public.hub_chats c WHERE c.id = p_chat AND c.people @> ARRAY[p_me] FOR NO KEY UPDATE; -- one at a time in a conversation
  IF NOT FOUND THEN RAISE EXCEPTION 'event_not_yours'; END IF;
  SELECT l.event_id INTO eid FROM public.hub_chat_events l WHERE l.made_by = p_me AND l.send_key = p_key;
  IF FOUND THEN RETURN QUERY SELECT eid, false; RETURN; END IF; -- the same press again
  IF p_what NOT IN ('meeting', 'reminder') OR p_time IS NULL OR p_zone IS NULL OR cardinality(p_people) IS NULL OR cardinality(p_people) = 0 THEN RAISE EXCEPTION 'event_bad'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.hub_chat_lines l WHERE l.id = p_line AND l.chat_id = p_chat AND l.kind = 'text' AND l.agreement_id IS NULL) THEN RAISE EXCEPTION 'event_line'; END IF;
  SELECT l.event_id INTO eid FROM public.hub_chat_events l JOIN public.calendar_events e ON e.id = l.event_id
   WHERE l.line_id = p_line AND l.what = p_what AND (p_what = 'meeting' OR l.made_by = p_me)
     AND e.status IS DISTINCT FROM 'cancelled' AND e.completed IS NOT TRUE
     AND (e.event_date + COALESCE(e.event_time, '23:59')) AT TIME ZONE COALESCE(e.time_zone, 'Africa/Cairo') > now()
   ORDER BY l.id DESC LIMIT 1;
  IF FOUND THEN RETURN QUERY SELECT eid, false; RETURN; END IF; -- there is one already
  INSERT INTO public.calendar_events (title, description, event_date, event_time, time_zone, event_type, location, join_link, all_day, assigned_to, attendees, created_by, recurring, status)
    VALUES (p_title, NULLIF(p_text, ''), p_date, p_time, p_zone, p_what, NULLIF(p_place, ''), NULLIF(p_link, ''), false, p_people[1], p_people, p_me, 'none', 'scheduled') RETURNING id INTO eid;
  INSERT INTO public.hub_chat_events (chat_id, line_id, event_id, what, made_by, send_key) VALUES (p_chat, p_line, eid, p_what, p_me, p_key);
  IF p_what = 'meeting' THEN INSERT INTO public.hub_chat_lines (chat_id, person_id, kind, body) VALUES (p_chat, p_me, 'meeting_made', ''); END IF;
  RETURN QUERY SELECT eid, true;
END
$make_event$;

-- Who may do what: the Hub's server only.
ALTER TABLE public.hub_chat_events ENABLE ROW LEVEL SECURITY; -- no policy is added: browsers get nothing
REVOKE ALL ON public.hub_chat_events FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.hub_chat_events_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.hub_chat_events TO service_role;
REVOKE ALL ON FUNCTION public.hub_event_from_message(uuid, uuid, bigint, text, text, text, date, time, text, uuid[], text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_event_from_message(uuid, uuid, bigint, text, text, text, date, time, text, uuid[], text, text, text) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';

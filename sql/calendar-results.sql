-- MEETINGS WITH A RESULT: YES, NO OR ANOTHER TIME; DID IT TAKE PLACE; A TICKET OF A DECISION; "I AM HERE" ON A VISIT
-- Max 28 Dec 2026: "Examine calendar. Look for gaps ...", then "All" (step 3 of the plan he saw).
-- RUN ONCE, by Max's own yes, after calendar-clock.sql. It can be run twice: the second time changes nothing.
-- It may be run before the new version is live: the version of today goes on as before.
-- ADD ONLY: no entry, no note and no ticket is changed, moved or deleted. Until it is run the calendar works as before; the new things stay hidden.
--   1  an entry can keep who said yes, who asks for another time, and why it did not take place. Who said no stays where it always was.
--   2  an answer is written by the database in one go, so that two people who press at the same moment both stay.
--   3  which ticket was made of which note; the ticket and that link are saved together, once.
--   4  "I am here" also on a visit, with the same rules as on a meeting. That time counts as active time in the same way.
--      The work grades are not touched: their function counts check-ins of meetings only, as before.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'calendar_events' AND column_name = 'time_zone') THEN
    RAISE EXCEPTION 'Run calendar-clock.sql first. Nothing was changed.';
  END IF;
END $$;

-- ── 1. THREE NEW PLACES ON AN ENTRY ── all empty for every entry of today
ALTER TABLE public.calendar_events ADD COLUMN IF NOT EXISTS accepted_by uuid[];
ALTER TABLE public.calendar_events ADD COLUMN IF NOT EXISTS other_times jsonb;
ALTER TABLE public.calendar_events ADD COLUMN IF NOT EXISTS not_held_reason text;
ALTER TABLE public.calendar_events DROP CONSTRAINT IF EXISTS calendar_events_results_check;
ALTER TABLE public.calendar_events ADD CONSTRAINT calendar_events_results_check
  CHECK ((other_times IS NULL OR jsonb_typeof(other_times) = 'object') AND (not_held_reason IS NULL OR char_length(not_held_reason) <= 300));
COMMENT ON COLUMN public.calendar_events.accepted_by IS 'Who said yes. Empty = an entry from before, nobody was asked. Who said no: declined_by.';
COMMENT ON COLUMN public.calendar_events.other_times IS 'Who asks for another time: { person: { date, time, clock, words, scope, at } }.';
COMMENT ON COLUMN public.calendar_events.not_held_reason IS 'Why it did not take place (event_status not_held).';

-- ── 2. ONE PERSON'S ANSWER ── yes | no | time (another time) | open (asked again). The Hub's server checked who may answer; only somebody who is on it is written.
CREATE OR REPLACE FUNCTION public.calendar_answer(p_person uuid, p_ids uuid[], p_answer text, p_reason text DEFAULT NULL, p_time jsonb DEFAULT NULL)
RETURNS TABLE (id uuid, accepted_by uuid[], declined_by uuid[], decline_reasons jsonb, other_times jsonb) LANGUAGE plpgsql SET search_path = '' AS $answer$
BEGIN
  IF p_person IS NULL OR p_answer IS NULL OR p_answer NOT IN ('yes', 'no', 'time', 'open') OR (p_answer = 'time') <> (p_time IS NOT NULL) THEN RAISE EXCEPTION 'calendar_answer: not an answer'; END IF;
  RETURN QUERY UPDATE public.calendar_events e SET
      accepted_by = CASE WHEN p_answer = 'yes' THEN array_append(array_remove(COALESCE(e.accepted_by, '{}'), p_person), p_person) ELSE array_remove(e.accepted_by, p_person) END,
      declined_by = CASE WHEN p_answer = 'no' THEN array_append(array_remove(COALESCE(e.declined_by, '{}'), p_person), p_person) ELSE array_remove(COALESCE(e.declined_by, '{}'), p_person) END,
      decline_reasons = CASE WHEN p_answer = 'no' AND btrim(COALESCE(p_reason, '')) <> '' THEN COALESCE(e.decline_reasons, '{}') || jsonb_build_object(p_person::text, p_reason) ELSE COALESCE(e.decline_reasons, '{}') - p_person::text END,
      other_times = CASE WHEN p_answer = 'time' THEN COALESCE(e.other_times, '{}') || jsonb_build_object(p_person::text, p_time) ELSE e.other_times - p_person::text END
    WHERE e.id = ANY (p_ids) AND e.cancelled_at IS NULL AND (p_person = ANY (e.attendees) OR p_person = e.assigned_to)
    RETURNING e.id, e.accepted_by, e.declined_by, e.decline_reasons, e.other_times;
END
$answer$;

-- ── 3. WHICH TICKET WAS MADE OF WHICH NOTE ── if it is open or closed is always read from the ticket itself
CREATE TABLE IF NOT EXISTS public.hub_note_tickets (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id      uuid NOT NULL,                                              -- plain numbers without a tie: nothing that can be removed today is held back by this
  note_id       uuid NOT NULL,
  ticket_id     uuid NOT NULL UNIQUE,
  ticket_number text NOT NULL,
  made_by       uuid NOT NULL,
  made_at       timestamptz NOT NULL DEFAULT now(),
  send_key      text NOT NULL CHECK (send_key ~ '^[0-9a-z-]{16,64}$'),      -- the same press arriving twice makes one ticket
  UNIQUE (made_by, send_key)
);
CREATE INDEX IF NOT EXISTS hub_note_tickets_event_idx ON public.hub_note_tickets (event_id);
CREATE INDEX IF NOT EXISTS hub_note_tickets_note_idx ON public.hub_note_tickets (note_id);

-- The same way as a ticket made of a message (hub_ticket_from_message): one ticket for a note, numbered under the same lock.
CREATE OR REPLACE FUNCTION public.hub_ticket_from_note(p_me uuid, p_event uuid, p_note uuid, p_title text, p_text text, p_who uuid, p_due date, p_key text)
RETURNS TABLE (ticket_id uuid, ticket_number text, made boolean) LANGUAGE plpgsql SET search_path = '' AS $note_ticket$
DECLARE num text; tid uuid; k record;
BEGIN
  PERFORM 1 FROM public.meeting_notes n WHERE n.id = p_note AND n.event_id = p_event AND n.note_kind IN ('decision', 'action_item') FOR NO KEY UPDATE; -- one at a time for a note
  IF NOT FOUND THEN RAISE EXCEPTION 'ticket_note'; END IF;
  SELECT t.ticket_id, t.ticket_number INTO k FROM public.hub_note_tickets t WHERE t.made_by = p_me AND t.send_key = p_key;
  IF FOUND THEN RETURN QUERY SELECT k.ticket_id, k.ticket_number, false; RETURN; END IF; -- the same press again
  SELECT t.ticket_id, t.ticket_number INTO k FROM public.hub_note_tickets t JOIN public.tickets x ON x.id = t.ticket_id WHERE t.note_id = p_note ORDER BY t.id DESC LIMIT 1;
  IF FOUND THEN RETURN QUERY SELECT k.ticket_id, k.ticket_number, false; RETURN; END IF; -- somebody made one already
  PERFORM pg_advisory_xact_lock(823455401); -- the lock of the tickets made of messages: never the same number twice
  SELECT 'TKT-' || CASE WHEN n.next < 10000 THEN lpad(n.next::text, 4, '0') ELSE n.next::text END INTO num FROM (SELECT COALESCE(max(substr(t.ticket_number, 5)::bigint), 0) + 1 AS next FROM public.tickets t WHERE t.ticket_number ~ '^TKT-[0-9]{1,9}$') n;
  INSERT INTO public.tickets (ticket_number, title, description, priority, order_number, due_date, client_name, status, assigned_to, created_by)
    VALUES (num, p_title, p_text, 'medium', '', p_due, '', 'New', p_who, p_me) RETURNING id INTO tid;
  INSERT INTO public.hub_note_tickets (event_id, note_id, ticket_id, ticket_number, made_by, send_key) VALUES (p_event, p_note, tid, num, p_me, p_key);
  RETURN QUERY SELECT tid, num, true;
END
$note_ticket$;

-- ── 4. "I AM HERE" ON A VISIT ── in the check-in of today, and in the list of times that counts as active, one condition changes: a meeting → a meeting or a visit.
-- Everything else of both stays word for word as it is in the database now. If that condition is not found exactly once, nothing at all is changed.
DO $$
DECLARE f text := pg_get_functiondef('public.meeting_checkin_21(uuid,uuid,boolean)'::regprocedure); v text := pg_get_viewdef('hub_private.meeting_periods_31'::regclass);
  f_old text := 'e.event_type=''meeting'''; f_new text := 'e.event_type in (''meeting'',''visit'')'; v_old text := 'e.event_type = ''meeting''::text'; v_new text := 'e.event_type IN (''meeting'', ''visit'')';
BEGIN
  IF strpos(f, f_new) = 0 THEN
    IF (length(f) - length(replace(f, f_old, ''))) / length(f_old) <> 1 THEN RAISE EXCEPTION 'The check-in of a meeting is not the one this script knows. Nothing was changed.'; END IF;
    EXECUTE replace(f, f_old, f_new);
  END IF;
  IF strpos(v, '''visit''') = 0 THEN
    IF (length(v) - length(replace(v, v_old, ''))) / length(v_old) <> 1 THEN RAISE EXCEPTION 'The list of meeting times is not the one this script knows. Nothing was changed.'; END IF;
    EXECUTE 'CREATE OR REPLACE VIEW hub_private.meeting_periods_31 AS ' || replace(v, v_old, v_new);
  END IF;
END $$;

-- ── WHO MAY DO WHAT: the Hub's server only, and it cannot delete ──
ALTER TABLE public.hub_note_tickets ENABLE ROW LEVEL SECURITY; -- no policy is added: browsers get nothing
REVOKE ALL ON public.hub_note_tickets FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.hub_note_tickets_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.hub_note_tickets TO service_role;
REVOKE ALL ON FUNCTION public.calendar_answer(uuid, uuid[], text, text, jsonb), public.hub_ticket_from_note(uuid, uuid, uuid, text, text, uuid, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calendar_answer(uuid, uuid[], text, text, jsonb), public.hub_ticket_from_note(uuid, uuid, uuid, text, text, uuid, date, text) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';

-- CHECK AFTER RUNNING (read only). Expect: 3 new columns, 0 linked tickets, 0 entries with an answer, and the word visit in both places (true, true).
-- SELECT (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'calendar_events' AND column_name IN ('accepted_by', 'other_times', 'not_held_reason')) AS columns,
--   (SELECT count(*) FROM public.hub_note_tickets) AS linked, (SELECT count(*) FROM public.calendar_events WHERE accepted_by IS NOT NULL) AS answered,
--   strpos(pg_get_functiondef('public.meeting_checkin_21(uuid,uuid,boolean)'::regprocedure), '''visit''') > 0 AS checkin, strpos(pg_get_viewdef('hub_private.meeting_periods_31'::regclass), '''visit''') > 0 AS times;

-- TO TAKE IT BACK (only if something is wrong). Nothing that was typed is lost: the answers are copied first, the list of tickets is only put aside.
--   BEGIN;
--   CREATE TABLE public.calendar_results_copy AS SELECT id, accepted_by, other_times, not_held_reason FROM public.calendar_events WHERE accepted_by IS NOT NULL OR other_times IS NOT NULL OR not_held_reason IS NOT NULL;
--   ALTER TABLE public.calendar_results_copy ENABLE ROW LEVEL SECURITY;
--   REVOKE ALL ON public.calendar_results_copy FROM PUBLIC, anon, authenticated;
--   DROP FUNCTION IF EXISTS public.calendar_answer(uuid, uuid[], text, text, jsonb), public.hub_ticket_from_note(uuid, uuid, uuid, text, text, uuid, date, text);
--   ALTER TABLE public.calendar_events DROP CONSTRAINT IF EXISTS calendar_events_results_check, DROP COLUMN IF EXISTS accepted_by, DROP COLUMN IF EXISTS other_times, DROP COLUMN IF EXISTS not_held_reason;
--   ALTER TABLE public.hub_note_tickets RENAME TO hub_note_tickets_old;
--   DO $$ BEGIN
--     EXECUTE replace(pg_get_functiondef('public.meeting_checkin_21(uuid,uuid,boolean)'::regprocedure), 'e.event_type in (''meeting'',''visit'')', 'e.event_type=''meeting''');
--     EXECUTE 'CREATE OR REPLACE VIEW hub_private.meeting_periods_31 AS ' || replace(pg_get_viewdef('hub_private.meeting_periods_31'::regclass), 'e.event_type = ANY (ARRAY[''meeting''::text, ''visit''::text])', 'e.event_type = ''meeting''::text');
--   END $$;
--   COMMIT;
--   NOTIFY pgrst, 'reload schema';
-- The screens see by themselves that it is gone and hide the new things again. An entry marked "did not take place" keeps that mark. The script can then be run again.

-- ══════════════════════════════════════════════════════════════════
-- MESSAGES: A TICKET MADE FROM A MESSAGE (Max, 27 Dec 2026: "from the messaging, I should have an option of creating a ticket from the
-- message itself ... it'll link the ticket to the message ... when the ticket gets closed, the message also updates that the ticket was closed")
-- ADD ONLY. No message and no ticket is changed, moved or deleted. Safe to run more than once.
--   1  one new table: which ticket was made of which message, and when that ticket was closed.
--   2  the conversation may keep four new small lines: made, closed, resolved, opened again (only the ticket number stands in them).
--   3  the database itself tells the message when a ticket is closed or opened again, on whatever screen that happens. If that
--      ever fails, the ticket is still closed as today.
--   4  the ticket and its link to the message are saved in one go, once.
-- Used only by the Hub server (service key). Signed-in browsers and the public key have NO access to the new table.
-- Until this is run, Messages and Tickets work exactly as today, without the "Create ticket" button.
-- ══════════════════════════════════════════════════════════════════

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. WHICH TICKET CAME FROM WHICH MESSAGE ──
CREATE TABLE IF NOT EXISTS public.hub_chat_tickets (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chat_id       uuid NOT NULL REFERENCES public.hub_chats (id),
  line_id       bigint NOT NULL REFERENCES public.hub_chat_lines (id),      -- the message
  ticket_id     uuid NOT NULL UNIQUE,                                       -- no hard link: a ticket can still be deleted as today, then the message says "Deleted"
  ticket_number text NOT NULL,
  made_by       uuid NOT NULL,
  made_at       timestamptz NOT NULL DEFAULT now(),
  with_files    boolean NOT NULL DEFAULT false,                             -- the files of the message show on the ticket too
  done          text CHECK (done IS NULL OR done IN ('closed', 'resolved')), -- empty = the ticket is open
  done_by       uuid,
  done_at       timestamptz,
  send_key      text NOT NULL CHECK (send_key ~ '^[0-9a-z-]{16,64}$'),      -- the same press arriving twice makes one ticket
  UNIQUE (made_by, send_key)
);
CREATE INDEX IF NOT EXISTS hub_chat_tickets_chat_idx ON public.hub_chat_tickets (chat_id);
CREATE INDEX IF NOT EXISTS hub_chat_tickets_line_idx ON public.hub_chat_tickets (line_id);

-- ── 2. THE SMALL LINES ──
ALTER TABLE public.hub_chat_lines DROP CONSTRAINT IF EXISTS hub_chat_lines_kind_check;
ALTER TABLE public.hub_chat_lines ADD CONSTRAINT hub_chat_lines_kind_check CHECK (kind IN ('text', 'closed', 'reopened', 'subject', 'agreed', 'not_agreed', 'withdrawn',
  'ticket_made', 'ticket_closed', 'ticket_resolved', 'ticket_reopened'));

-- ── 3. THE TICKET TELLS THE MESSAGE ──
CREATE OR REPLACE FUNCTION public.hub_ticket_tells_message() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $ticket_tells$
DECLARE
  was text := CASE OLD.status WHEN 'Closed' THEN 'closed' WHEN 'Resolved' THEN 'resolved' END;
  is_now text := CASE NEW.status WHEN 'Closed' THEN 'closed' WHEN 'Resolved' THEN 'resolved' END;
  who uuid; k record;
BEGIN
  IF was IS NOT DISTINCT FROM is_now THEN RETURN NULL; END IF;
  -- who did it: the closing itself names the person; else whoever changed the ticket
  who := CASE WHEN is_now IS NOT NULL AND NEW.closed_by IS NOT NULL AND NEW.closed_at IS DISTINCT FROM OLD.closed_at THEN NEW.closed_by ELSE NEW.updated_by END;
  UPDATE public.hub_chat_tickets SET done = is_now, done_by = CASE WHEN is_now IS NOT NULL THEN who END, done_at = CASE WHEN is_now IS NOT NULL THEN now() END
    WHERE ticket_id = NEW.id RETURNING chat_id, ticket_number INTO k;
  IF k.chat_id IS NULL THEN RETURN NULL; END IF; -- not made of a message: nothing to do
  INSERT INTO public.hub_chat_lines (chat_id, person_id, kind, body)
    VALUES (k.chat_id, COALESCE(who, '00000000-0000-0000-0000-000000000000'), 'ticket_' || COALESCE(is_now, 'reopened'), k.ticket_number);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'hub_ticket_tells_message: %', SQLERRM; -- the ticket itself is saved either way
  RETURN NULL;
END
$ticket_tells$;
DROP TRIGGER IF EXISTS ticket_tells_message ON public.tickets;
CREATE TRIGGER ticket_tells_message AFTER UPDATE OF status ON public.tickets FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.hub_ticket_tells_message();

-- ── 4. MAKE THE TICKET ──
-- One ticket per message (a deleted one does not count). The Hub server checked who may do it; the database checks it once more.
CREATE OR REPLACE FUNCTION public.hub_ticket_from_message(p_me uuid, p_chat uuid, p_line bigint, p_title text, p_text text, p_who uuid, p_due date, p_level text, p_only boolean, p_files boolean, p_key text)
RETURNS TABLE (ticket_id uuid, ticket_number text, made boolean) LANGUAGE plpgsql SET search_path = '' AS $make_ticket$
DECLARE num text; tid uuid; k record;
BEGIN
  PERFORM 1 FROM public.hub_chats c WHERE c.id = p_chat AND c.people @> ARRAY[p_me] FOR NO KEY UPDATE; -- one at a time in a conversation
  IF NOT FOUND THEN RAISE EXCEPTION 'ticket_not_yours'; END IF;
  SELECT t.ticket_id, t.ticket_number INTO k FROM public.hub_chat_tickets t WHERE t.made_by = p_me AND t.send_key = p_key;
  IF FOUND THEN RETURN QUERY SELECT k.ticket_id, k.ticket_number, false; RETURN; END IF; -- the same press again
  IF NOT EXISTS (SELECT 1 FROM public.hub_chat_lines l WHERE l.id = p_line AND l.chat_id = p_chat AND l.kind = 'text' AND l.agreement_id IS NULL) THEN RAISE EXCEPTION 'ticket_line'; END IF;
  SELECT t.ticket_id, t.ticket_number INTO k FROM public.hub_chat_tickets t JOIN public.tickets x ON x.id = t.ticket_id WHERE t.line_id = p_line ORDER BY t.id DESC LIMIT 1;
  IF FOUND THEN RETURN QUERY SELECT k.ticket_id, k.ticket_number, false; RETURN; END IF; -- somebody made one already
  PERFORM pg_advisory_xact_lock(823455401); -- two tickets made here at the same moment never get the same number
  SELECT 'TKT-' || CASE WHEN n.next < 10000 THEN lpad(n.next::text, 4, '0') ELSE n.next::text END INTO num FROM (SELECT COALESCE(max(substr(t.ticket_number, 5)::bigint), 0) + 1 AS next FROM public.tickets t WHERE t.ticket_number ~ '^TKT-[0-9]{1,9}$') n;
  INSERT INTO public.tickets (ticket_number, title, description, priority, order_number, due_date, client_name, status, assigned_to, created_by, is_confidential)
    VALUES (num, p_title, p_text, p_level, '', p_due, '', 'New', p_who, p_me, COALESCE(p_only, false)) RETURNING id INTO tid;
  INSERT INTO public.hub_chat_tickets (chat_id, line_id, ticket_id, ticket_number, made_by, with_files, send_key) VALUES (p_chat, p_line, tid, num, p_me, COALESCE(p_files, false), p_key);
  INSERT INTO public.hub_chat_lines (chat_id, person_id, kind, body) VALUES (p_chat, p_me, 'ticket_made', num);
  RETURN QUERY SELECT tid, num, true;
END
$make_ticket$;

-- ── WHO MAY DO WHAT: the Hub server only ──
ALTER TABLE public.hub_chat_tickets ENABLE ROW LEVEL SECURITY; -- no policy is added: browsers get nothing
REVOKE ALL ON public.hub_chat_tickets FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.hub_chat_tickets_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.hub_chat_tickets TO service_role; -- read, add. Only the database itself writes that a ticket was closed.
REVOKE ALL ON FUNCTION public.hub_ticket_tells_message(), public.hub_ticket_from_message(uuid, uuid, bigint, text, text, uuid, date, text, boolean, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_ticket_from_message(uuid, uuid, bigint, text, text, uuid, date, text, boolean, boolean, text) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';

-- CHECK AFTER RUNNING (read only). Expect: 0 linked tickets, 1 trigger, and as many tickets and messages as before.
-- SELECT (SELECT count(*) FROM public.hub_chat_tickets) AS linked, (SELECT count(*) FROM pg_trigger WHERE tgname = 'ticket_tells_message') AS triggers,
--   (SELECT count(*) FROM public.tickets) AS tickets, (SELECT count(*) FROM public.hub_chat_lines) AS lines;

-- UNDO: DROP TRIGGER ticket_tells_message ON public.tickets;  (tickets are then exactly as before; the rest sits unused, nothing is deleted)

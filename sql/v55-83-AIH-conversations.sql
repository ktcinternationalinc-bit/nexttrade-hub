-- ══════════════════════════════════════════════════════════════════
-- v55.83-AIH — CONVERSATIONS (Max, 21 Dec 2026: "If I send them a message, they can respond to it, and it returns to
-- them ... like an instant messenger where you can talk to each other ... message back and forth until the
-- conversation closes."; to the plan and its drawing: "Yes build it")
-- Adds THREE new tables, their indexes and one small guard. Nothing existing is changed. Safe to run more than once.
--   hub_chats         one line per conversation: who started it, open or closed, when the last line was written.
--   hub_chat_members  who is in it, how far each person has read, and whether their phone was rung for it.
--   hub_chat_lines    what was written. ADD-ONLY: a guard in the database refuses any change or delete of a line,
--                     even from the Hub server.
-- NOTHING IS EVER DELETED: the Hub server gets read / add / change on the first two and read / add on the lines.
-- Closing a conversation only marks it closed; it stays readable, and writing in it opens it again.
-- Written and read only by the Hub server (service key). Signed-in browsers and the public key have NO access at all:
-- a person reads only the conversations they are in, through the Hub's own /api/chats door.
-- Until this is run, the Hub shows no Messages button and no Reply box, and everything else works exactly as today.
-- ══════════════════════════════════════════════════════════════════

BEGIN;

CREATE TABLE IF NOT EXISTS public.hub_chats (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_by    uuid NOT NULL,                                                      -- who started it
  started_at    timestamptz NOT NULL DEFAULT now(),
  about_message text CHECK (about_message IS NULL OR char_length(about_message) BETWEEN 1 AND 80), -- the team message it answers (its id), empty otherwise
  people        uuid[] NOT NULL CHECK (cardinality(people) BETWEEN 2 AND 31),       -- who is in it (finds "my conversations")
  people_key    text NOT NULL CHECK (people_key ~ '^[0-9a-f]{64}$'),                -- a fingerprint of the same people (finds "the open conversation of exactly these people")
  closed_at     timestamptz,                                                        -- empty = open
  closed_by     uuid,
  last_line_id  bigint NOT NULL DEFAULT 0,                                          -- the newest written line
  last_line_at  timestamptz NOT NULL DEFAULT now()
);

-- one OPEN conversation per group of people (and per team message answered); closed ones stay as history
CREATE UNIQUE INDEX IF NOT EXISTS hub_chats_one_open_per_people ON public.hub_chats (people_key, (COALESCE(about_message, ''))) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS hub_chats_people_idx ON public.hub_chats USING gin (people);
CREATE INDEX IF NOT EXISTS hub_chats_last_line_idx ON public.hub_chats (last_line_at);

CREATE TABLE IF NOT EXISTS public.hub_chat_members (
  chat_id       uuid NOT NULL REFERENCES public.hub_chats (id),
  person_id     uuid NOT NULL,
  added_at      timestamptz NOT NULL DEFAULT now(),
  read_line_id  bigint NOT NULL DEFAULT 0,                                          -- this person has read up to this line
  read_at       timestamptz,                                                        -- when they last read
  seen_at       timestamptz,                                                        -- the conversation was on their screen at this time (their phone is not rung while they look at it)
  rang_line_id  bigint NOT NULL DEFAULT 0,                                          -- the line their phone was last rung for
  rang_ok       boolean NOT NULL DEFAULT false,                                     -- at least one of their devices took that alert
  rang_at       timestamptz,                                                        -- when a phone of theirs was tried for it (empty = no phone to try)
  PRIMARY KEY (chat_id, person_id)
);
CREATE INDEX IF NOT EXISTS hub_chat_members_person_idx ON public.hub_chat_members (person_id);

CREATE TABLE IF NOT EXISTS public.hub_chat_lines (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chat_id     uuid NOT NULL REFERENCES public.hub_chats (id),
  person_id   uuid NOT NULL,                                                        -- who wrote it (or who closed / reopened)
  kind        text NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'closed', 'reopened')),
  body        text NOT NULL DEFAULT '' CHECK (char_length(body) <= 4000),
  at          timestamptz NOT NULL DEFAULT now(),
  send_key    text CHECK (send_key IS NULL OR send_key ~ '^[0-9a-z-]{16,64}$'),      -- the key of that one send, made on the screen
  CONSTRAINT hub_chat_lines_text_not_empty CHECK (kind <> 'text' OR char_length(btrim(body)) >= 1)
);
CREATE INDEX IF NOT EXISTS hub_chat_lines_chat_idx ON public.hub_chat_lines (chat_id, id);
-- the same send arriving twice (the answer was lost, the person pressed Send again) is saved once
CREATE UNIQUE INDEX IF NOT EXISTS hub_chat_lines_send_once ON public.hub_chat_lines (chat_id, person_id, send_key) WHERE send_key IS NOT NULL;

-- the lines are add-only: no line is ever changed or deleted, by anyone
CREATE OR REPLACE FUNCTION public.hub_chat_lines_add_only() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $chat_guard$
BEGIN
  RAISE EXCEPTION 'hub_chat_lines is add-only: a written line is never changed or deleted';
END
$chat_guard$;
REVOKE ALL ON FUNCTION public.hub_chat_lines_add_only() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS hub_chat_lines_no_change ON public.hub_chat_lines;
CREATE TRIGGER hub_chat_lines_no_change BEFORE UPDATE OR DELETE ON public.hub_chat_lines
  FOR EACH ROW EXECUTE FUNCTION public.hub_chat_lines_add_only();
DROP TRIGGER IF EXISTS hub_chat_lines_no_truncate ON public.hub_chat_lines;
CREATE TRIGGER hub_chat_lines_no_truncate BEFORE TRUNCATE ON public.hub_chat_lines
  FOR EACH STATEMENT EXECUTE FUNCTION public.hub_chat_lines_add_only();

ALTER TABLE public.hub_chats ENABLE ROW LEVEL SECURITY;          -- no policy is added: browsers get nothing
ALTER TABLE public.hub_chat_members ENABLE ROW LEVEL SECURITY;   -- no policy is added: browsers get nothing
ALTER TABLE public.hub_chat_lines ENABLE ROW LEVEL SECURITY;     -- no policy is added: browsers get nothing
REVOKE ALL ON public.hub_chats FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.hub_chat_members FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.hub_chat_lines FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.hub_chat_lines_id_seq FROM PUBLIC, anon, authenticated, service_role; -- the line counter: nobody touches it directly (adding a line needs no right on it)
GRANT SELECT, INSERT, UPDATE ON public.hub_chats TO service_role;          -- the Hub server: read, add, change (close / reopen). Never delete.
GRANT SELECT, INSERT, UPDATE ON public.hub_chat_members TO service_role;   -- the Hub server: read, add, change (how far a person read). Never delete.
GRANT SELECT, INSERT ON public.hub_chat_lines TO service_role;             -- the Hub server: read, add. Never change, never delete.

COMMIT;

-- CHECK AFTER RUNNING (read only). Expect 3 lines: row security on, 0 policies, 0 rows;
--   hub_chat_lines grants = service_role: INSERT, SELECT   ·   the other two = service_role: INSERT, SELECT, UPDATE
-- SELECT c.relname, c.relrowsecurity AS rls_on,
--        (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies,
--        CASE c.relname WHEN 'hub_chats' THEN (SELECT count(*) FROM public.hub_chats)
--                       WHEN 'hub_chat_members' THEN (SELECT count(*) FROM public.hub_chat_members)
--                       ELSE (SELECT count(*) FROM public.hub_chat_lines) END AS rows,
--        (SELECT string_agg(grantee || ': ' || privs, ' | ' ORDER BY grantee) FROM (
--           SELECT grantee, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privs
--           FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = c.relname AND grantee <> 'postgres' GROUP BY grantee) g) AS grants
-- FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
-- WHERE n.nspname = 'public' AND c.relname IN ('hub_chats', 'hub_chat_members', 'hub_chat_lines') ORDER BY c.relname;

-- UNDO: not needed to switch conversations off — put the previous build back and the three tables just sit unused.
-- Their lines are never deleted.

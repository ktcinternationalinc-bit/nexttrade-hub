-- ══════════════════════════════════════════════════════════════════
-- v55.83-AKF — MESSAGES: SEARCH, SUBJECT LINE, AGREEMENTS (Max, 25 Dec 2026: "a search engine that we can search for certain
-- keywords or search for certain people that we sent it to. Maybe we should have a subject line ... This is what we use for
-- agreements"; to the plan and its five pictures: "3: all of it")
-- ADD ONLY. No message is changed, moved or deleted. Safe to run more than once.
--   1  search     a hidden, simplified copy of each message to search in (small letters, Arabic spellings made equal, numbers also
--                 without their dashes), and the search itself. It uses pg_trgm, which comes with the database and is free.
--   2  subject    one new, optional field on a conversation. The same people can now have one open conversation PER SUBJECT.
--   3  agreements two new tables: the agreement (its exact words) and the answers. Both are ADD-ONLY: the database refuses any
--                 change or delete, even from the Hub server. Only a person named in an agreement can answer it, and only once.
-- Used only by the Hub server (service key). Signed-in browsers and the public key have NO access at all.
-- Until this is run, Messages works exactly as today, without the search box, the subject and the agreements.
-- ══════════════════════════════════════════════════════════════════

BEGIN;
SET LOCAL lock_timeout = '10s';

-- ── 1. SEARCH ──
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- a text made simple to search in; the Hub's screens use the same rules (src/lib/chat-find.js)
CREATE OR REPLACE FUNCTION public.hub_find_text(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $find_text$
  SELECT CASE WHEN joined = plain THEN plain ELSE plain || ' ' || joined END FROM (
    SELECT plain, regexp_replace(plain, '([a-z0-9])[-/.,]+(?=[0-9])', '\1', 'g') AS joined FROM (
      SELECT translate(regexp_replace(lower(coalesce(t, '')), '[\u064B-\u065F\u0670\u0640\u200B-\u200F\u202A-\u202E\u2066-\u2069]', '', 'g'),
        'أإآٱىیةؤئک٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹áàâäãåéèêëíìîïóòôöõúùûüñç٬٫', 'ااااييهويك01234567890123456789aaaaaaeeeeiiiiooooouuuunc,.') AS plain
    ) a
  ) b
$find_text$;

ALTER TABLE public.hub_chat_lines ADD COLUMN IF NOT EXISTS find_text text GENERATED ALWAYS AS (public.hub_find_text(body)) STORED;

-- ── 2. SUBJECT ──
ALTER TABLE public.hub_chats ADD COLUMN IF NOT EXISTS subject text;
ALTER TABLE public.hub_chats DROP CONSTRAINT IF EXISTS hub_chats_subject_ok;
ALTER TABLE public.hub_chats ADD CONSTRAINT hub_chats_subject_ok CHECK (subject IS NULL OR (char_length(subject) BETWEEN 1 AND 80 AND subject = btrim(subject)));
-- one OPEN conversation per group of people, per team message answered, and now per subject
DROP INDEX IF EXISTS public.hub_chats_one_open_per_people;
CREATE UNIQUE INDEX hub_chats_one_open_per_people ON public.hub_chats (people_key, (COALESCE(about_message, '')), (lower(COALESCE(subject, '')))) WHERE closed_at IS NULL;
-- new small lines inside a conversation: "Dana set the subject", "Sam agreed", "Dana took the agreement back"
ALTER TABLE public.hub_chat_lines DROP CONSTRAINT IF EXISTS hub_chat_lines_kind_check;
ALTER TABLE public.hub_chat_lines ADD CONSTRAINT hub_chat_lines_kind_check CHECK (kind IN ('text', 'closed', 'reopened', 'subject', 'agreed', 'not_agreed', 'withdrawn'));

-- ── 3. AGREEMENTS ──
CREATE TABLE IF NOT EXISTS public.hub_agreements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number        bigint GENERATED ALWAYS AS IDENTITY UNIQUE,                         -- "Agreement 14"
  chat_id       uuid NOT NULL REFERENCES public.hub_chats (id),                     -- the conversation it was made in
  from_line_id  bigint REFERENCES public.hub_chat_lines (id),                       -- the message its words came from, if any
  made_by       uuid NOT NULL,
  people        uuid[] NOT NULL CHECK (cardinality(people) BETWEEN 2 AND 31),       -- everybody who must agree, the writer included
  names         jsonb NOT NULL CHECK (jsonb_typeof(names) = 'object'),              -- their names on that day (they stay when somebody leaves)
  subject       text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 120),
  words         text NOT NULL CHECK (char_length(btrim(words)) BETWEEN 1 AND 4000), -- the exact words, locked
  belongs_to    text CHECK (belongs_to IS NULL OR char_length(btrim(belongs_to)) BETWEEN 1 AND 80), -- "Release 1002-9001", or empty
  replaces      uuid REFERENCES public.hub_agreements (id),                         -- a new version of that older one, or empty
  made_at       timestamptz NOT NULL DEFAULT now(),
  send_key      text NOT NULL CHECK (send_key ~ '^[0-9a-z-]{16,64}$'),              -- the same send arriving twice is saved once
  find_text     text GENERATED ALWAYS AS (public.hub_find_text(subject || ' ' || words || ' ' || COALESCE(belongs_to, ''))) STORED,
  UNIQUE (made_by, send_key)
);
CREATE INDEX IF NOT EXISTS hub_agreements_people_idx ON public.hub_agreements USING gin (people);
CREATE INDEX IF NOT EXISTS hub_agreements_chat_idx ON public.hub_agreements (chat_id);
CREATE INDEX IF NOT EXISTS hub_agreements_replaces_idx ON public.hub_agreements (replaces) WHERE replaces IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.hub_agreement_answers (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agreement_id  uuid NOT NULL REFERENCES public.hub_agreements (id),
  person_id     uuid NOT NULL,
  person_name   text NOT NULL DEFAULT '',                                           -- written by the database from the agreement
  answer        text NOT NULL CHECK (answer IN ('agreed', 'not_agreed', 'withdrawn', 'seen')), -- withdrawn = the writer took it back; seen = the writer read how it ended
  note          text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  at            timestamptz NOT NULL DEFAULT now()                                  -- written by the database's own clock
);
-- one answer per person, for good; and an agreement can be taken back once, by its writer
CREATE UNIQUE INDEX IF NOT EXISTS hub_agreement_answers_once ON public.hub_agreement_answers (agreement_id, person_id) WHERE answer IN ('agreed', 'not_agreed');
CREATE UNIQUE INDEX IF NOT EXISTS hub_agreement_answers_back_once ON public.hub_agreement_answers (agreement_id) WHERE answer = 'withdrawn';
CREATE UNIQUE INDEX IF NOT EXISTS hub_agreement_answers_seen_once ON public.hub_agreement_answers (agreement_id) WHERE answer = 'seen';

-- the message in the conversation that asks for the agreement points at it
ALTER TABLE public.hub_chat_lines ADD COLUMN IF NOT EXISTS agreement_id uuid REFERENCES public.hub_agreements (id);

-- the rules of an agreement, kept by the database itself
CREATE OR REPLACE FUNCTION public.hub_agreements_check() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $agreement_check$
DECLARE c uuid[]; o record;
BEGIN
  NEW.made_at := now();
  SELECT people INTO c FROM public.hub_chats WHERE id = NEW.chat_id;
  IF c IS NULL OR NOT (NEW.people <@ c) OR NOT (NEW.made_by = ANY (NEW.people)) THEN RAISE EXCEPTION 'agreement_people'; END IF;
  IF (SELECT count(DISTINCT p) FROM unnest(NEW.people) p) <> cardinality(NEW.people) THEN RAISE EXCEPTION 'agreement_people'; END IF;
  IF NEW.from_line_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hub_chat_lines l WHERE l.id = NEW.from_line_id AND l.chat_id = NEW.chat_id AND l.kind = 'text') THEN RAISE EXCEPTION 'agreement_line'; END IF;
  IF NEW.replaces IS NOT NULL THEN
    SELECT a.id, a.chat_id, a.people, a.replaces INTO o FROM public.hub_agreements a WHERE a.id = NEW.replaces FOR UPDATE; -- one new version at a time
    IF o.chat_id IS DISTINCT FROM NEW.chat_id OR NOT (NEW.made_by = ANY (o.people)) THEN RAISE EXCEPTION 'agreement_replaces'; END IF;
    -- a version that was refused or taken back never counted: this one is then a new version of the one before it
    WHILE o.replaces IS NOT NULL AND EXISTS (SELECT 1 FROM public.hub_agreement_answers w WHERE w.agreement_id = o.id AND w.answer IN ('not_agreed', 'withdrawn')) LOOP
      SELECT a.id, a.chat_id, a.people, a.replaces INTO o FROM public.hub_agreements a WHERE a.id = o.replaces FOR UPDATE;
    END LOOP;
    NEW.replaces := o.id;
    -- never two newer versions side by side: another one that waits or was agreed has to be used, or taken back, first
    IF EXISTS (SELECT 1 FROM public.hub_agreements b WHERE b.replaces = o.id AND NOT EXISTS (SELECT 1 FROM public.hub_agreement_answers w WHERE w.agreement_id = b.id AND w.answer IN ('not_agreed', 'withdrawn'))) THEN RAISE EXCEPTION 'agreement_newer'; END IF;
  END IF;
  RETURN NEW;
END
$agreement_check$;

-- whoever writes an agreement agrees to it: saved in the same moment
CREATE OR REPLACE FUNCTION public.hub_agreements_writer_agrees() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $agreement_writer$
BEGIN
  INSERT INTO public.hub_agreement_answers (agreement_id, person_id, answer) VALUES (NEW.id, NEW.made_by, 'agreed');
  RETURN NULL;
END
$agreement_writer$;

CREATE OR REPLACE FUNCTION public.hub_agreement_answers_check() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $answer_check$
DECLARE a record;
BEGIN
  SELECT x.made_by, x.people, x.names INTO a FROM public.hub_agreements x WHERE x.id = NEW.agreement_id FOR UPDATE; -- one answer at a time
  IF a.made_by IS NULL OR NOT (NEW.person_id = ANY (a.people)) THEN RAISE EXCEPTION 'agreement_not_yours'; END IF;
  IF NEW.answer <> 'seen' AND EXISTS (SELECT 1 FROM public.hub_agreement_answers w WHERE w.agreement_id = NEW.agreement_id AND w.answer = 'withdrawn') THEN RAISE EXCEPTION 'agreement_withdrawn'; END IF;
  IF NEW.answer = 'seen' THEN
    IF NEW.person_id <> a.made_by THEN RAISE EXCEPTION 'agreement_not_yours'; END IF;
  ELSIF NEW.answer = 'withdrawn' THEN
    IF NEW.person_id <> a.made_by THEN RAISE EXCEPTION 'agreement_not_yours'; END IF;
    IF (SELECT count(*) FROM public.hub_agreement_answers w WHERE w.agreement_id = NEW.agreement_id AND w.answer = 'agreed') = cardinality(a.people) THEN RAISE EXCEPTION 'agreement_done'; END IF;
  ELSIF EXISTS (SELECT 1 FROM public.hub_agreement_answers w WHERE w.agreement_id = NEW.agreement_id AND w.answer = 'not_agreed' AND w.person_id <> NEW.person_id) THEN
    RAISE EXCEPTION 'agreement_refused';
  END IF;
  NEW.at := clock_timestamp();
  NEW.person_name := COALESCE(NULLIF(btrim(a.names ->> NEW.person_id::text), ''), 'Someone');
  RETURN NEW;
END
$answer_check$;

-- add-only: no agreement and no answer is ever changed or deleted, by anyone
CREATE OR REPLACE FUNCTION public.hub_agreements_add_only() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $agreement_guard$
BEGIN
  RAISE EXCEPTION 'agreements are add-only: the words and the answers are never changed or deleted';
END
$agreement_guard$;

DROP TRIGGER IF EXISTS hub_agreements_before ON public.hub_agreements;
CREATE TRIGGER hub_agreements_before BEFORE INSERT ON public.hub_agreements FOR EACH ROW EXECUTE FUNCTION public.hub_agreements_check();
DROP TRIGGER IF EXISTS hub_agreements_after ON public.hub_agreements;
CREATE TRIGGER hub_agreements_after AFTER INSERT ON public.hub_agreements FOR EACH ROW EXECUTE FUNCTION public.hub_agreements_writer_agrees();
DROP TRIGGER IF EXISTS hub_agreements_no_change ON public.hub_agreements;
CREATE TRIGGER hub_agreements_no_change BEFORE UPDATE OR DELETE ON public.hub_agreements FOR EACH ROW EXECUTE FUNCTION public.hub_agreements_add_only();
DROP TRIGGER IF EXISTS hub_agreements_no_truncate ON public.hub_agreements;
CREATE TRIGGER hub_agreements_no_truncate BEFORE TRUNCATE ON public.hub_agreements FOR EACH STATEMENT EXECUTE FUNCTION public.hub_agreements_add_only();
DROP TRIGGER IF EXISTS hub_agreement_answers_before ON public.hub_agreement_answers;
CREATE TRIGGER hub_agreement_answers_before BEFORE INSERT ON public.hub_agreement_answers FOR EACH ROW EXECUTE FUNCTION public.hub_agreement_answers_check();
DROP TRIGGER IF EXISTS hub_agreement_answers_no_change ON public.hub_agreement_answers;
CREATE TRIGGER hub_agreement_answers_no_change BEFORE UPDATE OR DELETE ON public.hub_agreement_answers FOR EACH ROW EXECUTE FUNCTION public.hub_agreements_add_only();
DROP TRIGGER IF EXISTS hub_agreement_answers_no_truncate ON public.hub_agreement_answers;
CREATE TRIGGER hub_agreement_answers_no_truncate BEFORE TRUNCATE ON public.hub_agreement_answers FOR EACH STATEMENT EXECUTE FUNCTION public.hub_agreements_add_only();

-- what this person has to be told: the agreements that wait for their answer (ended is empty), the oldest first, and the ones they wrote that
-- ended (agreed by everybody, or not agreed: by whom, why, when) and that they have not seen yet
CREATE OR REPLACE FUNCTION public.hub_agreements_for_me(p_me uuid) RETURNS TABLE (id uuid, number bigint, chat_id uuid, made_by uuid, people uuid[], names jsonb, subject text, words text, belongs_to text, made_at timestamptz, ended text, ended_by uuid, ended_note text, ended_at timestamptz)
LANGUAGE sql STABLE SET search_path = '' AS $for_me$
  (SELECT a.id, a.number, a.chat_id, a.made_by, a.people, a.names, a.subject, a.words, a.belongs_to, a.made_at, NULL::text, NULL::uuid, NULL::text, NULL::timestamptz
    FROM public.hub_agreements a WHERE a.people @> ARRAY[p_me]
      AND NOT EXISTS (SELECT 1 FROM public.hub_agreement_answers w WHERE w.agreement_id = a.id AND (w.person_id = p_me OR w.answer IN ('not_agreed', 'withdrawn')))
    ORDER BY a.number LIMIT 20)
  UNION ALL
  (SELECT a.id, a.number, a.chat_id, a.made_by, a.people, a.names, a.subject, a.words, a.belongs_to, a.made_at, e.answer, e.person_id, e.note, e.at
    FROM public.hub_agreements a CROSS JOIN LATERAL (SELECT w.answer, w.person_id, w.note, w.at FROM public.hub_agreement_answers w WHERE w.agreement_id = a.id AND w.answer IN ('agreed', 'not_agreed') ORDER BY (w.answer = 'not_agreed') DESC, w.at DESC LIMIT 1) e
    WHERE a.made_by = p_me AND NOT EXISTS (SELECT 1 FROM public.hub_agreement_answers w WHERE w.agreement_id = a.id AND w.answer IN ('seen', 'withdrawn'))
      AND (e.answer = 'not_agreed' OR (SELECT count(*) FROM public.hub_agreement_answers w WHERE w.agreement_id = a.id AND w.answer = 'agreed') = cardinality(a.people))
    ORDER BY e.at LIMIT 5)
$for_me$;

-- ── THE SEARCH: only what this person may read — conversations they are in, team messages sent to them, to everybody since they
-- joined, or by them, and agreements they are named in. Every word must be found. p_near = also small spelling mistakes.
-- One word in one text: it stands in it (a number only at the start or the end of a number: 2900 is not in 1002-9001), or nearly.
CREATE OR REPLACE FUNCTION public.hub_find_hit(f text, word text, pat text, num text, near boolean, arabic boolean) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $hit$
  SELECT (f LIKE pat AND (num IS NULL OR f ~ num)) OR (near AND extensions.word_similarity(word, CASE WHEN arabic THEN replace(' ' || f, ' ال', ' ') ELSE f END) >= 0.35)
$hit$;

CREATE OR REPLACE FUNCTION public.hub_find_messages(p_me uuid, p_words text[], p_near boolean, p_person uuid, p_from timestamptz, p_to timestamptz, p_skip integer, p_take integer)
RETURNS TABLE (kind text, id text, chat_id uuid, at timestamptz, from_id uuid, to_id uuid, people uuid[], subject text, body text, near real, total bigint)
LANGUAGE sql STABLE SET search_path = '' AS $find$
  WITH w AS MATERIALIZED (
    SELECT x.word, x.i, '%' || replace(replace(replace(x.word, '\', '\\'), '%', '\%'), '_', '\_') || '%' AS pat,
      CASE WHEN x.word ~ '^[0-9]+$' THEN '(^|[^0-9])' || x.word || '|' || x.word || '($|[^0-9])' END AS num,
      (p_near AND char_length(x.word) >= 4 AND x.word !~ '[0-9]') AS near, x.word ~ '[\u0621-\u064A]' AS arabic
    FROM unnest(p_words) WITH ORDINALITY AS x (word, i)
  ), names AS MATERIALIZED ( -- who each word could be: the start of a part of a name (never this person: they are in all of theirs)
    SELECT w.i, u.id AS person FROM public.users u CROSS JOIN LATERAL (SELECT ' ' || public.hub_find_text(COALESCE(u.name, '') || ' ' || COALESCE(u.name_ar, '')) AS f) n JOIN w
      ON n.f LIKE '% ' || substr(w.pat, 2) OR (w.near AND extensions.word_similarity(w.word, n.f) >= 0.5) WHERE u.id <> p_me
  ), mine AS MATERIALIZED ( -- my conversations, and which words their subject or their people have
    SELECT c.id, c.people, c.subject, c.last_line_at,
      ARRAY(SELECT public.hub_find_hit(s.f, w.word, w.pat, w.num, w.near, w.arabic) OR EXISTS (SELECT 1 FROM names n WHERE n.i = w.i AND n.person = ANY (c.people)) FROM w ORDER BY w.i) AS has
    FROM public.hub_chats c CROSS JOIN LATERAL (SELECT public.hub_find_text(c.subject) AS f) s
    WHERE c.people @> ARRAY[p_me] AND c.last_line_id > 0 AND (p_person IS NULL OR p_person = ANY (c.people))
  ), messages AS (
    SELECT 'line'::text AS kind, l.id::text AS id, l.chat_id, l.at, l.person_id AS from_id, NULL::uuid AS to_id, m.people, m.subject, l.body, l.find_text AS f
    FROM mine m JOIN public.hub_chat_lines l ON l.chat_id = m.id
    WHERE l.kind = 'text' AND l.agreement_id IS NULL AND (p_from IS NULL OR l.at >= p_from) AND (p_to IS NULL OR l.at < p_to)
      AND NOT EXISTS (SELECT 1 FROM w WHERE NOT (m.has[w.i] OR public.hub_find_hit(l.find_text, w.word, w.pat, w.num, w.near, w.arabic)))
      AND (cardinality(p_words) = 0 OR false = ANY (m.has) OR EXISTS (SELECT 1 FROM w WHERE public.hub_find_hit(l.find_text, w.word, w.pat, w.num, w.near, w.arabic)))
    UNION ALL
    SELECT 'team', a.id::text, NULL, a.created_at, a.posted_by, a.target_user, NULL, a.title, COALESCE(a.body, ''), t.f
    FROM public.announcements a CROSS JOIN LATERAL (SELECT public.hub_find_text(COALESCE(a.title, '') || ' ' || COALESCE(a.body, '')) AS f OFFSET 0) t -- OFFSET 0: made once per message
    WHERE (a.target_user = p_me OR a.posted_by = p_me OR (a.target_user IS NULL AND a.created_at >= COALESCE((SELECT u.created_at FROM public.users u WHERE u.id = p_me), 'infinity')))
      AND (p_person IS NULL OR a.posted_by = p_person OR a.target_user = p_person) AND (p_from IS NULL OR a.created_at >= p_from) AND (p_to IS NULL OR a.created_at < p_to)
      AND NOT EXISTS (SELECT 1 FROM w WHERE NOT (public.hub_find_hit(t.f, w.word, w.pat, w.num, w.near, w.arabic)
        OR EXISTS (SELECT 1 FROM names n WHERE n.i = w.i AND (n.person = a.posted_by OR n.person = a.target_user))))
  ), scored AS (
    SELECT m.*, CASE WHEN p_near THEN COALESCE((SELECT sum(extensions.word_similarity(w.word, m.f)) FROM w), 0) ELSE 0 END::real AS near FROM messages m
  )
  (SELECT m.kind, m.id, m.chat_id, m.at, m.from_id, m.to_id, m.people, m.subject, m.body, m.near, count(*) OVER () AS total
    FROM scored m ORDER BY m.near DESC, m.at DESC, m.id DESC OFFSET GREATEST(p_skip, 0) LIMIT LEAST(GREATEST(p_take, 1), 50))
  UNION ALL
  (SELECT 'chat', m.id::text, m.id, m.last_line_at, NULL, NULL, m.people, m.subject, '', 0, count(*) OVER () FROM mine m
    WHERE p_skip <= 0 AND cardinality(p_words) > 0 AND true = ALL (m.has) AND (p_from IS NULL OR m.last_line_at >= p_from) AND (p_to IS NULL OR m.last_line_at < p_to)
    ORDER BY m.last_line_at DESC LIMIT 8)
  UNION ALL
  (SELECT 'agreement', a.id::text, a.chat_id, a.made_at, a.made_by, NULL, a.people, a.subject, a.words, 0, count(*) OVER ()
    FROM public.hub_agreements a CROSS JOIN LATERAL (SELECT 'agreement ' || a.number || ' ' || a.find_text AS f,
      ' ' || public.hub_find_text((SELECT string_agg(e.value, ' ') FROM jsonb_each_text(a.names) e WHERE e.key <> p_me::text)) AS who) g
    WHERE p_skip <= 0 AND a.people @> ARRAY[p_me] AND (p_person IS NULL OR p_person = ANY (a.people)) AND (p_from IS NULL OR a.made_at >= p_from) AND (p_to IS NULL OR a.made_at < p_to)
      AND NOT EXISTS (SELECT 1 FROM w WHERE NOT (public.hub_find_hit(g.f, w.word, w.pat, w.num, w.near, w.arabic) OR g.who LIKE '% ' || substr(w.pat, 2)
        OR EXISTS (SELECT 1 FROM names n WHERE n.i = w.i AND n.person = ANY (a.people))))
    ORDER BY a.made_at DESC LIMIT 50)
$find$;

-- the Hub asks this once, to know that this script was run
CREATE OR REPLACE FUNCTION public.hub_messages_version() RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS $version$ SELECT 1 $version$;

-- ── WHO MAY DO WHAT: the Hub server only ──
ALTER TABLE public.hub_agreements ENABLE ROW LEVEL SECURITY;         -- no policy is added: browsers get nothing
ALTER TABLE public.hub_agreement_answers ENABLE ROW LEVEL SECURITY;  -- no policy is added: browsers get nothing
REVOKE ALL ON public.hub_agreements, public.hub_agreement_answers FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.hub_agreements_number_seq, public.hub_agreement_answers_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.hub_agreements, public.hub_agreement_answers TO service_role; -- read, add. Never change, never delete.
REVOKE ALL ON FUNCTION public.hub_find_text(text), public.hub_find_hit(text, text, text, text, boolean, boolean), public.hub_agreements_check(), public.hub_agreements_writer_agrees(), public.hub_agreement_answers_check(), public.hub_agreements_add_only(),
  public.hub_agreements_for_me(uuid), public.hub_find_messages(uuid, text[], boolean, uuid, timestamptz, timestamptz, integer, integer), public.hub_messages_version() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_find_text(text), public.hub_find_hit(text, text, text, text, boolean, boolean), public.hub_agreements_for_me(uuid), public.hub_find_messages(uuid, text[], boolean, uuid, timestamptz, timestamptz, integer, integer), public.hub_messages_version() TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';

-- CHECK AFTER RUNNING (read only). Expect one line: version 1, 0 agreements, 0 answers, and as many messages as before with a search copy.
-- SELECT public.hub_messages_version() AS version, (SELECT count(*) FROM public.hub_agreements) AS agreements,
--   (SELECT count(*) FROM public.hub_agreement_answers) AS answers, (SELECT count(*) FROM public.hub_chat_lines) AS lines, (SELECT count(find_text) FROM public.hub_chat_lines) AS searchable;

-- UNDO: not needed to switch it off — put the previous build back and the new parts just sit unused. Nothing is ever deleted.

-- ══════════════════════════════════════════════════════════════════
-- v55.83-AIJ — ALERTS & MESSAGES (Max, 23 Dec 2026: "I need for certain alerts to come up for certain people ... where I can
-- select who that message goes to originally ... Like only me, a super admin, can see all the messages that are sent")
-- Adds THREE new tables, one read-only view, one small guard, and ONE index on the alert history. No existing row is changed.
-- Safe to run more than once.
--   hub_owner         whose own sign-in opens the screen "Alerts & messages": one person, at most. It stays EMPTY here (so
--                     nobody sees the screen) until the separate one-line statement names that person. The Hub server can only
--                     read it: no screen and no button can change who the owner is.
--   hub_alert_rules   who gets which automatic alert. ADD-ONLY: every change is a new line (who changed it, when, what it said),
--                     and the newest line of an alert is its rule. So this table is also the history of the changes.
--   hub_alert_marks   one line per thing the 10-minute job has rung about, so it never rings twice for the same thing. ADD-ONLY.
--   hub_alert_rules_now   the newest line of each alert (a view on hub_alert_rules).
-- NOTHING IS EVER DELETED: the Hub server gets read / add only, and a guard in the database refuses any change or delete.
-- Written and read only by the Hub server (service key). Signed-in browsers and the public key have NO access at all.
-- Until this is run, and for every alert that has no line in hub_alert_rules, each alert goes to exactly the people it goes to today.
-- ══════════════════════════════════════════════════════════════════

BEGIN;

-- whose own sign-in opens the screen (at most one line: the key can only be "true")
CREATE TABLE IF NOT EXISTS public.hub_owner (
  only_one   boolean PRIMARY KEY DEFAULT true CHECK (only_one),
  person_id  uuid NOT NULL,                                                         -- the Hub person (users.id)
  set_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.hub_alert_rules (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind         text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]{2,39}$'),               -- the name of the alert: only its shape is checked here, the Hub server knows which alerts exist
  is_on        boolean NOT NULL,                                                    -- ON or OFF
  people       uuid[] CHECK (people IS NULL OR cardinality(people) <= 30),          -- the chosen names; empty (null) = the people the Hub picks by itself, as before
  next_people  uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(next_people) <= 10), -- who gets it next when nobody opened it in 2 hours; {} = nobody
  on_since     timestamptz,                                                         -- it is ON since (a new alert rings only for what happens after this)
  next_since   timestamptz,                                                         -- "who gets it next" is set since
  replaces     bigint NOT NULL DEFAULT 0 CHECK (replaces >= 0),                     -- the line this one takes the place of (0 = the first line of this alert)
  changed_by   uuid NOT NULL,
  changed_at   timestamptz NOT NULL DEFAULT now()
);
-- two open windows cannot both change the same rule: the second one is refused and told to look again
CREATE UNIQUE INDEX IF NOT EXISTS hub_alert_rules_one_after_another ON public.hub_alert_rules (kind, replaces);
CREATE INDEX IF NOT EXISTS hub_alert_rules_kind_idx ON public.hub_alert_rules (kind, id DESC);

CREATE TABLE IF NOT EXISTS public.hub_alert_marks (
  mark     text PRIMARY KEY CHECK (char_length(mark) BETWEEN 5 AND 200),            -- names the one thing it rang about (never twice)
  what     text NOT NULL CHECK (what ~ '^[a-z_0-9]{2,40}$'),
  subject  text NOT NULL CHECK (char_length(subject) BETWEEN 3 AND 100),
  people   uuid[] NOT NULL DEFAULT '{}',                                            -- who was rung
  at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hub_alert_marks_what_at_idx ON public.hub_alert_marks (what, at DESC);

-- the rule of each alert as it is now = its newest line
CREATE OR REPLACE VIEW public.hub_alert_rules_now WITH (security_invoker = true) AS
  SELECT DISTINCT ON (kind) id, kind, is_on, people, next_people, on_since, next_since, replaces, changed_by, changed_at
  FROM public.hub_alert_rules ORDER BY kind, id DESC;

-- the alert history (hub_loop_events) gets one index, so "the alerts of the last day" is a small read and not a walk through all of it
CREATE INDEX IF NOT EXISTS hub_loop_events_rang_at_idx ON public.hub_loop_events (at) WHERE kind = 'rang';

-- both lists are add-only: no line is ever changed or deleted, by anyone
CREATE OR REPLACE FUNCTION public.hub_alert_lines_add_only() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $alert_guard$
BEGIN
  RAISE EXCEPTION '% is add-only: a line is never changed or deleted', TG_TABLE_NAME;
END
$alert_guard$;
REVOKE ALL ON FUNCTION public.hub_alert_lines_add_only() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS hub_alert_rules_no_change ON public.hub_alert_rules;
CREATE TRIGGER hub_alert_rules_no_change BEFORE UPDATE OR DELETE ON public.hub_alert_rules
  FOR EACH ROW EXECUTE FUNCTION public.hub_alert_lines_add_only();
DROP TRIGGER IF EXISTS hub_alert_rules_no_truncate ON public.hub_alert_rules;
CREATE TRIGGER hub_alert_rules_no_truncate BEFORE TRUNCATE ON public.hub_alert_rules
  FOR EACH STATEMENT EXECUTE FUNCTION public.hub_alert_lines_add_only();
DROP TRIGGER IF EXISTS hub_alert_marks_no_change ON public.hub_alert_marks;
CREATE TRIGGER hub_alert_marks_no_change BEFORE UPDATE OR DELETE ON public.hub_alert_marks
  FOR EACH ROW EXECUTE FUNCTION public.hub_alert_lines_add_only();
DROP TRIGGER IF EXISTS hub_alert_marks_no_truncate ON public.hub_alert_marks;
CREATE TRIGGER hub_alert_marks_no_truncate BEFORE TRUNCATE ON public.hub_alert_marks
  FOR EACH STATEMENT EXECUTE FUNCTION public.hub_alert_lines_add_only();

ALTER TABLE public.hub_owner ENABLE ROW LEVEL SECURITY;         -- no policy is added: browsers get nothing
ALTER TABLE public.hub_alert_rules ENABLE ROW LEVEL SECURITY;   -- no policy is added: browsers get nothing
ALTER TABLE public.hub_alert_marks ENABLE ROW LEVEL SECURITY;   -- no policy is added: browsers get nothing
REVOKE ALL ON public.hub_owner FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.hub_alert_rules FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.hub_alert_marks FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.hub_alert_rules_now FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.hub_alert_rules_id_seq FROM PUBLIC, anon, authenticated, service_role; -- the line counter: nobody touches it directly
GRANT SELECT ON public.hub_owner TO service_role;               -- the Hub server: read only
GRANT SELECT, INSERT ON public.hub_alert_rules TO service_role; -- the Hub server: read, add. Never change, never delete.
GRANT SELECT, INSERT ON public.hub_alert_marks TO service_role; -- the Hub server: read, add. Never change, never delete.
GRANT SELECT ON public.hub_alert_rules_now TO service_role;     -- the Hub server: read only

COMMIT;

-- CHECK AFTER RUNNING (read only). Expect 4 lines, all with 0 rows. Row security on and 0 policies for the three tables;
--   grants: hub_owner and hub_alert_rules_now = service_role: SELECT  ·  hub_alert_rules and hub_alert_marks = service_role: INSERT, SELECT
-- SELECT c.relname, c.relkind AS r_table_v_view, c.relrowsecurity AS rls_on,
--        (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies,
--        CASE c.relname WHEN 'hub_owner' THEN (SELECT count(*) FROM public.hub_owner)
--                       WHEN 'hub_alert_rules' THEN (SELECT count(*) FROM public.hub_alert_rules)
--                       WHEN 'hub_alert_marks' THEN (SELECT count(*) FROM public.hub_alert_marks)
--                       ELSE (SELECT count(*) FROM public.hub_alert_rules_now) END AS rows,
--        (SELECT string_agg(grantee || ': ' || privs, ' | ' ORDER BY grantee) FROM (
--           SELECT grantee, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privs
--           FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = c.relname AND grantee <> 'postgres' GROUP BY grantee) g) AS grants
-- FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
-- WHERE n.nspname = 'public' AND c.relname IN ('hub_owner', 'hub_alert_rules', 'hub_alert_marks', 'hub_alert_rules_now') ORDER BY c.relname;

-- UNDO: not needed to switch it off — put the previous build back and the tables just sit unused. Their lines are never deleted.

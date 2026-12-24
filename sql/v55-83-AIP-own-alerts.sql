-- ══════════════════════════════════════════════════════════════════
-- v55.83-AIP — YOUR OWN ALERTS (Max, 23 Dec 2026: "I should be able to create alerts and messages myself. The rules.")
-- Adds ONE new table and ONE read-only view. No existing table, row or function is changed. Safe to run more than once.
--   hub_own_alerts       the alerts the owner makes himself: when, what is still not done, how long to wait, who gets it, who gets it
--                        next, his own words, ON or OFF. ADD-ONLY: every save is a new version (who, when, what), and the newest
--                        version is the alert. So this table is also the history of the changes.
--   hub_own_alerts_now   the newest version of each alert.
-- NOTHING IS EVER DELETED: the Hub server gets read / add only, and the guard of the alert lists refuses any change or delete.
-- Written and read only by the Hub server (service key), and there only for the owner's own sign-in. Browsers have NO access.
-- Needs v55-83-AIJ-alert-rules.sql (run on 23 Dec 2026): it uses the same guard.
-- ══════════════════════════════════════════════════════════════════

BEGIN;

CREATE TABLE IF NOT EXISTS public.hub_own_alerts (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  alert        text NOT NULL CHECK (alert ~ '^own_[a-z0-9]{6,12}$'),                  -- names the alert; all its versions carry it
  version      integer NOT NULL CHECK (version > 0),
  is_on        boolean NOT NULL,
  put_away     boolean NOT NULL DEFAULT false,                                       -- taken out of the list, never deleted
  rule         jsonb NOT NULL CHECK (jsonb_typeof(rule) = 'object' AND pg_column_size(rule) < 4000),
  people       uuid[] NOT NULL CHECK (cardinality(people) BETWEEN 1 AND 30),
  next_people  uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(next_people) <= 10),   -- who gets it next when nobody opened it
  on_since     timestamptz,                                                          -- it is ON since: older things do not ring
  next_since   timestamptz,
  changed_by   uuid NOT NULL,
  changed_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT (is_on AND put_away)),
  UNIQUE (alert, version)                                                            -- two open windows cannot both save: the second one is told to look again
);

CREATE OR REPLACE VIEW public.hub_own_alerts_now WITH (security_invoker = true) AS
  SELECT DISTINCT ON (alert) id, alert, version, is_on, put_away, rule, people, next_people, on_since, next_since, changed_by, changed_at
  FROM public.hub_own_alerts ORDER BY alert, version DESC;

DROP TRIGGER IF EXISTS hub_own_alerts_no_change ON public.hub_own_alerts;
CREATE TRIGGER hub_own_alerts_no_change BEFORE UPDATE OR DELETE ON public.hub_own_alerts
  FOR EACH ROW EXECUTE FUNCTION public.hub_alert_lines_add_only();
DROP TRIGGER IF EXISTS hub_own_alerts_no_truncate ON public.hub_own_alerts;
CREATE TRIGGER hub_own_alerts_no_truncate BEFORE TRUNCATE ON public.hub_own_alerts
  FOR EACH STATEMENT EXECUTE FUNCTION public.hub_alert_lines_add_only();

ALTER TABLE public.hub_own_alerts ENABLE ROW LEVEL SECURITY;    -- no policy is added: browsers get nothing
REVOKE ALL ON public.hub_own_alerts FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.hub_own_alerts_now FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.hub_own_alerts_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.hub_own_alerts TO service_role;  -- the Hub server: read, add. Never change, never delete.
GRANT SELECT ON public.hub_own_alerts_now TO service_role;      -- the Hub server: read only

COMMIT;
NOTIFY pgrst, 'reload schema';

-- UNDO: not needed to switch it off. Put the previous build back and the table just sits unused. Its lines are never deleted.

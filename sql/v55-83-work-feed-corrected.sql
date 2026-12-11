-- ═══════════════════════════════════════════════════════════════════════════
-- v55.83 — WORK FEED "✓ Corrected" (Max, 10 Dec 2026: "a confirm button that it was corrected")
-- Pressing ✓ Corrected on a work feed item records WHO said it was corrected and WHEN. The item itself is not changed:
-- the feed checks again at once. If the Hub no longer sees the problem the item moves to Resolved and this row gets
-- confirmed_at. If the Hub still sees it, the item stays on the feed marked "said corrected <when> by <who> — STILL NOT FIXED".
-- NOTHING IS EVER DELETED:
--   • pressing the button ADDS a row (the same click sent twice = one row, request_id);
--   • the only change ever allowed is filling confirmed_at, once;
--   • deleting a row, or changing anything else on it, is refused by the database itself.
-- Adds ONE new table (+ its guard). Nothing existing is changed. Safe to run more than once.
-- Written and read only by the Hub server (service key); signed-in browsers cannot read or write it directly.
-- No business data is stored: the item key (task + record id), the person, the time.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

CREATE TABLE IF NOT EXISTS public.work_feed_corrections (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_key      text NOT NULL CHECK (char_length(item_key) BETWEEN 3 AND 400),   -- the feed item, e.g. order_paperwork:nextrade-live:12:1002-9148
  task          text NOT NULL CHECK (task ~ '^[a-z_]{2,60}$'),                   -- its feed task (the part of item_key before the first ':')
  said_by       uuid NOT NULL,                                                   -- the Hub user who pressed ✓ Corrected
  said_by_name  text,
  said_at       timestamptz NOT NULL DEFAULT now(),
  request_id    text NOT NULL UNIQUE CHECK (char_length(request_id) BETWEEN 8 AND 100), -- one click = one row (a retry never makes two)
  confirmed_at  timestamptz,                                                     -- when the Hub first saw the item gone after this (set once)
  CONSTRAINT work_feed_corrections_task_matches_key CHECK (split_part(item_key, ':', 1) = task)
);
CREATE INDEX IF NOT EXISTS work_feed_corrections_key_time ON public.work_feed_corrections (item_key, said_at DESC);
CREATE INDEX IF NOT EXISTS work_feed_corrections_open ON public.work_feed_corrections (item_key) WHERE confirmed_at IS NULL;

-- the guard: no delete; the only change allowed is filling confirmed_at, once
CREATE OR REPLACE FUNCTION public.work_feed_corrections_guard() RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'HUB_GUARD: work feed Corrected rows are never deleted.';
  END IF;
  IF OLD.confirmed_at IS NOT NULL THEN
    RAISE EXCEPTION 'HUB_GUARD: this Corrected row is already confirmed; it is kept as history and cannot be changed.';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.item_key IS DISTINCT FROM OLD.item_key OR NEW.task IS DISTINCT FROM OLD.task
     OR NEW.said_by IS DISTINCT FROM OLD.said_by OR NEW.said_by_name IS DISTINCT FROM OLD.said_by_name
     OR NEW.said_at IS DISTINCT FROM OLD.said_at OR NEW.request_id IS DISTINCT FROM OLD.request_id THEN
    RAISE EXCEPTION 'HUB_GUARD: a Corrected row cannot be edited — only confirmed.';
  END IF;
  IF NEW.confirmed_at IS NULL THEN
    RAISE EXCEPTION 'HUB_GUARD: confirming needs the time it was confirmed.';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS work_feed_corrections_guard ON public.work_feed_corrections;
CREATE TRIGGER work_feed_corrections_guard BEFORE UPDATE OR DELETE ON public.work_feed_corrections
  FOR EACH ROW EXECUTE FUNCTION public.work_feed_corrections_guard();

ALTER TABLE public.work_feed_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.work_feed_corrections FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.work_feed_corrections_guard() FROM PUBLIC, anon, authenticated;

COMMIT;

-- tell the Hub's database API about the new table straight away
NOTIFY pgrst, 'reload schema';

-- proof: should show 1 table, its 4 indexes (by item, open ones, the primary key, the click id) and the guard
SELECT 'table' AS what, table_name::text AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'work_feed_corrections'
UNION ALL SELECT 'index', indexname::text FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'work_feed_corrections'
UNION ALL SELECT 'guard', tgname::text FROM pg_trigger WHERE tgname = 'work_feed_corrections_guard'
ORDER BY 1, 2;

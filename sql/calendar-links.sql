-- THE CALENDAR: ORDER DAYS, A LINK FOR THE PHONE'S OWN CALENDAR, AND THE LANGUAGE, FOR EACH PERSON
-- Max 28 Dec 2026: "Examine calendar. Look for gaps ...", then "All" (step 4 of the plan he saw).
-- RUN ONCE, by Max's own yes, after calendar-clock.sql. It can be run twice: the second time changes nothing. The order with calendar-screen.sql and calendar-results.sql does not matter.
-- It may be run before the new version is live: the version of today does not know this table and goes on as before.
-- ADD ONLY: one new, empty table, one function and one new, empty place on an entry. No entry, no order, no shipment and no person is changed, moved or deleted.
-- Until it is run the calendar works as before; the order days and the phone link stay hidden.
--   1  what one person chose for the own calendar: the days of US orders on or off, the days of Egypt shipments on or off (two switches,
--      both off until the person switches them on), and the language.
--   2  the link of that person for the phone's own calendar. The link itself is never kept, only its fingerprint (SHA-256):
--      whoever reads this table cannot open anybody's calendar with it.
--   3  a reading of that link is counted in one go, so that it cannot be read without end.
--   4  the name under which a repeating entry stands in the calendars of the phones. When a person is added or a text is changed from one day on, the Hub
--      makes a second repeating entry; for the phone it stays the same one, so it keeps the name of the first. Until this place is there no e-mail carries a calendar file.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.calendar_person (
  person_id     uuid PRIMARY KEY,                                      -- a plain number without a tie: nothing that can be removed today is held back by this
  us_orders     boolean NOT NULL DEFAULT false,                        -- US and Egypt are two businesses: never one switch
  egypt_orders  boolean NOT NULL DEFAULT false,
  lang          text CHECK (lang IN ('en', 'ar')),                     -- empty = the person did not choose
  link_hash     text UNIQUE CHECK (link_hash ~ '^[0-9a-f]{64}$'),      -- empty = no link, or switched off
  link_made_at  timestamptz,
  link_read_at  timestamptz,
  link_hour     timestamptz,                                           -- since when the readings are counted, and how many
  link_reads    integer NOT NULL DEFAULT 0 CHECK (link_reads >= 0),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.calendar_person IS 'What each person chose for the own calendar. Only the server of the Hub reads and writes it.';
COMMENT ON COLUMN public.calendar_person.link_hash IS 'SHA-256 of the secret in the link for the phone calendar. The secret itself is kept nowhere.';

-- One reading of a link: whose it is, and if it is not too often (p_most in an hour). No line = there is no such link.
CREATE OR REPLACE FUNCTION public.calendar_link_read(p_hash text, p_most integer DEFAULT 60)
RETURNS TABLE (person_id uuid, fine boolean) LANGUAGE sql SET search_path = '' AS $read$
  UPDATE public.calendar_person c SET
    link_reads = CASE WHEN c.link_hour > now() - interval '1 hour' THEN LEAST(c.link_reads, 1000000) + 1 ELSE 1 END,
    link_hour = CASE WHEN c.link_hour > now() - interval '1 hour' THEN c.link_hour ELSE now() END,
    link_read_at = now()
  WHERE c.link_hash = p_hash AND p_hash ~ '^[0-9a-f]{64}$'
  RETURNING c.person_id, c.link_reads <= p_most;
$read$;

-- The name in the phones. Empty for every entry of today: then the name is the number of the entry itself.
ALTER TABLE public.calendar_events ADD COLUMN IF NOT EXISTS phone_uid uuid;
COMMENT ON COLUMN public.calendar_events.phone_uid IS 'The name (UID) of this repeating entry in calendar files, when it goes on under the name of the entry it was changed from. Empty = its own number.';

-- WHO MAY DO WHAT: the Hub's server only, and it cannot delete
ALTER TABLE public.calendar_person ENABLE ROW LEVEL SECURITY; -- no policy is added: browsers get nothing
REVOKE ALL ON public.calendar_person FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.calendar_person TO service_role;
REVOKE ALL ON FUNCTION public.calendar_link_read(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calendar_link_read(text, integer) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';

-- CHECK AFTER RUNNING (read only). Expect: 0 people, true, 0 rights for browsers.
-- SELECT (SELECT count(*) FROM public.calendar_person) AS people, (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.calendar_person'::regclass) AS closed,
--   (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'calendar_person' AND grantee IN ('anon', 'authenticated', 'PUBLIC')) AS browser_rights;

-- TO TAKE IT BACK (only if something is wrong). Nothing is lost: the table is only put aside. All phone links stop at once.
--   BEGIN;
--   DROP FUNCTION IF EXISTS public.calendar_link_read(text, integer);
--   ALTER TABLE public.calendar_person RENAME TO calendar_person_old;
--   ALTER TABLE public.calendar_events RENAME COLUMN phone_uid TO phone_uid_old;
--   COMMIT;
--   NOTIFY pgrst, 'reload schema';
-- The screens see by themselves that it is gone and hide the new things again. The script can then be run again.

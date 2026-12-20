-- ══════════════════════════════════════════════════════════════════
-- v55.83-AHZ — PHONE ALERTS (Max, 19 Dec 2026: "these notifications come on your phone if you're out";
-- 20 Dec 2026: "It should work on Google phones as well")
-- When a person presses "Turn on alerts on this device" in the Hub, the phone hands the Hub an alert address.
-- This table keeps that address: one line per device, tied to the Hub person the device rings for.
-- Adds ONE new table and two indexes. Nothing existing is changed. Safe to run more than once.
-- NOTHING IS EVER DELETED: a device that is switched off or gone is marked active = false with the time and the reason.
--   The Hub server gets read / add / change only; it has no right to delete a line.
-- Written and read only by the Hub server (service key). Signed-in browsers and the public key have NO access at all.
-- No business data is stored: the person's id, the device's alert address and its two keys, the kind of device, times.
-- Until this is run, the Hub's "Phone alerts" box says "Not switched on in the Hub yet" and nothing else changes.
-- ══════════════════════════════════════════════════════════════════

BEGIN;

CREATE TABLE IF NOT EXISTS public.hub_push_subscriptions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL,                                                              -- the Hub person this device rings for
  endpoint      text NOT NULL CHECK (char_length(endpoint) BETWEEN 20 AND 2000 AND endpoint LIKE 'https://%'),  -- the device's alert address (Apple / Google)
  p256dh        text NOT NULL CHECK (char_length(p256dh) = 87),                             -- the device's public key: only this device can read its alerts
  auth          text NOT NULL CHECK (char_length(auth) = 22),                               -- the device's shared secret
  device_label  text,                                                                       -- "iPhone", "Android phone", "Windows computer" ...
  user_agent    text CHECK (user_agent IS NULL OR char_length(user_agent) <= 300),
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),                                         -- last time the Hub was opened on this device
  last_ok_at    timestamptz,                                                                -- last alert the phone service accepted
  last_error    text,
  last_error_at timestamptz,
  ended_at      timestamptz,                                                                -- when it was switched off or found gone
  ended_reason  text                                                                        -- 'turned_off' | 'gone'
);

CREATE UNIQUE INDEX IF NOT EXISTS hub_push_subscriptions_endpoint_key ON public.hub_push_subscriptions (endpoint);
CREATE INDEX IF NOT EXISTS hub_push_subscriptions_user_active_idx ON public.hub_push_subscriptions (user_id) WHERE active;

ALTER TABLE public.hub_push_subscriptions ENABLE ROW LEVEL SECURITY;   -- no policy is added: browsers get nothing
REVOKE ALL ON public.hub_push_subscriptions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.hub_push_subscriptions TO service_role;   -- the Hub server: read, add, change. Never delete.

COMMIT;

-- CHECK AFTER RUNNING (read only). Expect: 1 table, RLS on, 0 policies, 0 rows, service_role = INSERT, SELECT, UPDATE and nobody else.
-- SELECT c.relname, c.relrowsecurity AS rls_on,
--        (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies,
--        (SELECT count(*) FROM public.hub_push_subscriptions) AS rows,
--        (SELECT string_agg(grantee || ': ' || privs, ' | ' ORDER BY grantee) FROM (
--           SELECT grantee, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privs
--           FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'hub_push_subscriptions' AND grantee <> 'postgres' GROUP BY grantee) g) AS grants
-- FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'hub_push_subscriptions';

-- UNDO: not needed to switch phone alerts off — remove the two Vercel settings (HUB_PUSH_PUBLIC_KEY, HUB_PUSH_PRIVATE_KEY) or
-- put the previous build back; the table then just sits unused. Its lines are never deleted.

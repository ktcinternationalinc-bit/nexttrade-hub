BEGIN;

CREATE TABLE IF NOT EXISTS public.hub_historical_report_sources (
  kind text NOT NULL CHECK (kind = 'nextrade_wave_cash_basis'),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  payload text NOT NULL CHECK (octet_length(payload) BETWEEN 2 AND 2097152),
  installed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, sha256),
  CHECK (sha256 = encode(pg_catalog.sha256(convert_to(payload, 'UTF8')), 'hex')),
  CHECK (jsonb_typeof(payload::jsonb) = 'object')
);

ALTER TABLE public.hub_historical_report_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hub_historical_report_sources FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.hub_historical_report_sources TO service_role;

COMMIT;

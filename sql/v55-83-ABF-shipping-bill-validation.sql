BEGIN;

-- Validation and the release claim commit together. A second validator cannot
-- claim the same release and cost type, even if both checked it before saving.
CREATE TABLE IF NOT EXISTS public.hub_shipping_bill_claims (
  release_key text NOT NULL,
  bill_type text NOT NULL CHECK (bill_type IN ('shipping', 'trucking')),
  bill_id uuid NOT NULL REFERENCES public.vendor_bills(id) ON DELETE CASCADE,
  PRIMARY KEY (release_key, bill_type)
);

ALTER TABLE public.hub_shipping_bill_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hub_shipping_bill_claims FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.hub_shipping_bill_claims TO service_role;
DROP POLICY IF EXISTS shipping_bill_claims_service_role ON public.hub_shipping_bill_claims;
CREATE POLICY shipping_bill_claims_service_role ON public.hub_shipping_bill_claims
  TO service_role USING (true) WITH CHECK (true);
CREATE INDEX IF NOT EXISTS hub_shipping_bill_claims_bill_idx ON public.hub_shipping_bill_claims (bill_id);

CREATE OR REPLACE FUNCTION public.hub_claim_shipping_bill()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  release text;
  verified jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.validation_status = 'validated' AND OLD.shipment_direction = 'outbound'
       AND OLD.bill_type IN ('shipping', 'trucking') AND OLD.price_check ? 'shipment_releases' THEN
      DELETE FROM public.hub_shipping_bill_claims WHERE bill_id = NEW.id;
    END IF;
  END IF;
  IF NEW.record_status IS DISTINCT FROM 'active'
     OR NEW.validation_status IS DISTINCT FROM 'validated'
     OR NEW.shipment_direction IS DISTINCT FROM 'outbound'
     OR NEW.bill_type IS NULL OR NEW.bill_type NOT IN ('shipping', 'trucking')
     OR COALESCE(NEW.disputed, false) THEN
    RETURN NEW;
  END IF;

  verified := NEW.price_check -> 'shipment_releases';
  -- Older validated bills may lack a snapshot. They are checked against live
  -- references when a new bill is validated and are left intact during rollout.
  IF verified IS NULL AND TG_OP = 'UPDATE' THEN
    IF OLD.validation_status = 'validated' AND OLD.shipment_direction = 'outbound'
       AND OLD.bill_type = NEW.bill_type AND OLD.record_status = 'active' THEN
      RETURN NEW;
    END IF;
  END IF;
  IF verified IS NULL OR jsonb_typeof(verified) IS DISTINCT FROM 'array' OR jsonb_array_length(verified) = 0 THEN
    RAISE EXCEPTION 'HUB_SHIPPING_BILL: Match this bill to a Warehouse order before validating.' USING ERRCODE = 'check_violation';
  END IF;

  FOR release IN SELECT DISTINCT value ->> 'key' FROM jsonb_array_elements(verified) ORDER BY 1 LOOP
    IF release IS NULL OR release !~ '^[A-Z0-9]+$' THEN
      RAISE EXCEPTION 'HUB_SHIPPING_BILL: The verified release is invalid. Run the shipping check again.' USING ERRCODE = 'check_violation';
    END IF;
    INSERT INTO public.hub_shipping_bill_claims (release_key, bill_type, bill_id)
      VALUES (release, NEW.bill_type, NEW.id) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'HUB_SHIPPING_BILL: Another validated % bill already claims release %. Review that bill before validating this one.', NEW.bill_type, release USING ERRCODE = 'unique_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS hub_claim_shipping_bill ON public.vendor_bills;
CREATE TRIGGER hub_claim_shipping_bill
AFTER INSERT OR UPDATE OF record_status, validation_status, shipment_direction, bill_type, disputed, price_check
ON public.vendor_bills FOR EACH ROW EXECUTE FUNCTION public.hub_claim_shipping_bill();

CREATE OR REPLACE FUNCTION public.hub_shipping_bill_guard_installed()
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT true $$;

REVOKE ALL ON FUNCTION public.hub_shipping_bill_guard_installed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_shipping_bill_guard_installed() TO service_role;

COMMIT;

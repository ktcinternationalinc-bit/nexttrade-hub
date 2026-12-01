-- Run after the company books and Other services / Operational migrations.
-- Validate bills generated from Nextrade expenses in the same transaction as their link.
-- Backfill existing active bills, including paid bills, without touching any payments.
BEGIN;

CREATE OR REPLACE FUNCTION public.hub_validate_generated_nextrade_bill(p_bill_id uuid, p_transaction_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.vendor_bills
  SET validation_status = 'validated',
      validated_by = NULL,
      validated_at = now(),
      validation_notes = 'Automatically validated from a categorized Nextrade expense.',
      bill_type = coalesce(bill_type, 'other_services'),
      bill_type_source = CASE WHEN bill_type IS NULL THEN 'validator' ELSE bill_type_source END,
      shipment_direction = coalesce(shipment_direction, 'operational'),
      direction_source = CASE WHEN shipment_direction IS NULL THEN 'validator' ELSE direction_source END,
      price_resolved_by = CASE WHEN price_check_status = 'flagged' AND length(btrim(coalesce(price_resolved_note, ''))) < 10
                               THEN 'system (Nextrade expense)' ELSE price_resolved_by END,
      price_resolved_at = CASE WHEN price_check_status = 'flagged' AND length(btrim(coalesce(price_resolved_note, ''))) < 10
                               THEN now() ELSE price_resolved_at END,
      price_resolved_note = CASE WHEN price_check_status = 'flagged' AND length(btrim(coalesce(price_resolved_note, ''))) < 10
                                 THEN 'Validated from the categorized Nextrade expense.' ELSE price_resolved_note END,
      updated_at = now()
  WHERE id = p_bill_id AND record_status = 'active'
    AND validation_status IS DISTINCT FROM 'validated'
    AND EXISTS (
      SELECT 1 FROM public.company_bill_links l
      WHERE l.bill_id = p_bill_id AND l.source_bank_transaction_id = p_transaction_id
        AND l.company_id = 'NEXTRADE_BOOKS' AND l.status = 'active' AND l.mode = 'created'
    );

  IF FOUND THEN
    INSERT INTO public.hub_audit_log (actor_id, action, entity, entity_id, details)
    VALUES (NULL, 'bill_auto_validated_nextrade', 'vendor_bill', p_bill_id::text,
            jsonb_build_object('from_nextrade_line', p_transaction_id, 'by', 'system'));
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.hub_validate_nextrade_bill_link()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM public.hub_validate_generated_nextrade_bill(NEW.bill_id, NEW.source_bank_transaction_id);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.hub_validate_generated_nextrade_bill(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hub_validate_nextrade_bill_link() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_validate_generated_nextrade_bill(uuid, uuid) TO service_role;

CREATE OR REPLACE TRIGGER hub_validate_nextrade_bill_link
AFTER INSERT OR UPDATE OF status, bill_id, mode ON public.company_bill_links
FOR EACH ROW WHEN (NEW.company_id = 'NEXTRADE_BOOKS' AND NEW.status = 'active' AND NEW.mode = 'created')
EXECUTE FUNCTION public.hub_validate_nextrade_bill_link();

SELECT public.hub_validate_generated_nextrade_bill(l.bill_id, l.source_bank_transaction_id)
FROM public.company_bill_links l
JOIN public.vendor_bills b ON b.id = l.bill_id
WHERE l.company_id = 'NEXTRADE_BOOKS' AND l.status = 'active' AND l.mode = 'created'
  AND b.record_status = 'active' AND b.validation_status IS DISTINCT FROM 'validated';

COMMIT;

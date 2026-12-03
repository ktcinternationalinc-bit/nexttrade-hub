CREATE OR REPLACE FUNCTION hub_private.named_payroll_bill_reason(p_bill_id uuid)
RETURNS text LANGUAGE sql VOLATILE SET search_path = '' AS $policy$
  SELECT CASE
    WHEN vendor.label ~* '^intuit( [0-9]{8})? payroll$' THEN 'Named payroll vendor: Intuit Payroll'
    WHEN lower(vendor.label) = 'warehouse staff (nextrade payroll)' AND EXISTS (
      SELECT 1 FROM public.company_bill_links link
      JOIN public.company_categories category
        ON category.company_id = link.company_id AND category.key = link.category_key
      WHERE link.bill_id = bill.id AND link.status = 'active'
        AND link.company_id = 'NEXTRADE_BOOKS' AND category.key = 'payroll' AND category.is_payroll IS TRUE
    ) THEN 'Named payroll vendor: Warehouse staff, linked to NexTrade warehouse payroll'
  END
  FROM public.vendor_bills bill
  CROSS JOIN LATERAL (SELECT btrim(regexp_replace(coalesce(bill.vendor_name, ''), '[[:space:]]+', ' ', 'g')) AS label) vendor
  WHERE bill.id = p_bill_id;
$policy$;

REVOKE ALL ON FUNCTION hub_private.named_payroll_bill_reason(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION hub_private.named_payroll_bill_reason(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.hub_bill_auto_validate_payroll(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_id uuid := (p->>'bill_id')::uuid; v_reasons text := btrim(coalesce(p->>'reasons', '')); v_source text := btrim(coalesce(p->>'source', '')); b record; v_note text; v_named_reason text;
BEGIN
  IF v_reasons = '' THEN RAISE EXCEPTION 'HUB_GUARD: the payroll rule that matched is required.'; END IF;
  IF v_source NOT IN ('entered by the super admin', 'a repeating payroll bill', 'made from a Nextrade payroll line') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'untrusted_source');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('hub-bill:' || v_id::text, 0));
  SELECT id, record_status, validation_status, bill_type, shipment_direction, price_check_status, price_resolved_note INTO b FROM public.vendor_bills WHERE id = v_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'not_found'); END IF;
  IF b.record_status IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('ok', false, 'code', 'not_active'); END IF;
  IF b.validation_status = 'validated' THEN RETURN jsonb_build_object('ok', true, 'repeat', true); END IF;
  v_named_reason := hub_private.named_payroll_bill_reason(v_id);
  IF v_named_reason IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'not_named_vendor'); END IF;
  v_note := left('Auto-validated: payroll (rule) — ' || v_named_reason || ' · ' || v_source || '.', 1000);
  UPDATE public.vendor_bills SET bill_type = coalesce(bill_type, 'other_services'), bill_type_source = CASE WHEN bill_type IS NULL THEN 'validator' ELSE bill_type_source END,
    shipment_direction = coalesce(shipment_direction, 'operational'), direction_source = CASE WHEN shipment_direction IS NULL THEN 'validator' ELSE direction_source END,
    price_resolved_note = CASE WHEN b.price_check_status = 'flagged' AND length(btrim(coalesce(b.price_resolved_note, ''))) < 10 THEN 'Payroll bill — validated automatically by rule; the price check is not applied to payroll.' ELSE price_resolved_note END,
    price_resolved_by = CASE WHEN b.price_check_status = 'flagged' AND length(btrim(coalesce(b.price_resolved_note, ''))) < 10 THEN 'system (payroll rule)' ELSE price_resolved_by END,
    price_resolved_at = CASE WHEN b.price_check_status = 'flagged' AND length(btrim(coalesce(b.price_resolved_note, ''))) < 10 THEN now() ELSE price_resolved_at END,
    validation_status = 'validated', validated_by = NULL, validated_at = now(), validation_notes = v_note, updated_at = now()
  WHERE id = v_id;
  INSERT INTO public.hub_audit_log (actor_id, action, entity, entity_id, details)
  VALUES (NULL, 'bill_auto_validated_payroll', 'vendor_bill', v_id::text, jsonb_build_object('rule', 'named payroll vendor', 'reasons', v_named_reason, 'source', v_source, 'bill_type_was', b.bill_type, 'direction_was', b.shipment_direction, 'price_check', b.price_check_status, 'by', 'system'));
  RETURN jsonb_build_object('ok', true, 'validated', true, 'note', v_note);
END $function$;

CREATE OR REPLACE FUNCTION public.hub_validate_generated_nextrade_bill(p_bill_id uuid, p_transaction_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF hub_private.bill_is_payroll(p_bill_id) THEN
    IF EXISTS (
      SELECT 1 FROM public.company_bill_links link
      WHERE link.bill_id = p_bill_id AND link.source_bank_transaction_id = p_transaction_id
        AND link.company_id = 'NEXTRADE_BOOKS' AND link.status = 'active' AND link.mode = 'created'
    ) AND hub_private.named_payroll_bill_reason(p_bill_id) IS NOT NULL THEN
      PERFORM public.hub_bill_auto_validate_payroll(jsonb_build_object(
        'bill_id', p_bill_id, 'reasons', 'NexTrade generated bill', 'source', 'made from a Nextrade payroll line'
      ));
    END IF;
    RETURN;
  END IF;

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
$function$;

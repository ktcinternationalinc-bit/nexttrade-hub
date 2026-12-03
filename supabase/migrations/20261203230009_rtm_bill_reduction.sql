-- Record and apply the vendor-agreed reduction in one transaction.
CREATE OR REPLACE FUNCTION public.hub_rtm_reduce_bill(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_bank_id uuid := (p->>'bank_transaction_id')::uuid;
  v_bill_id uuid := (p->>'bill_id')::uuid;
  v_actor uuid := (p->>'actor')::uuid;
  v_request uuid := (p->>'request_id')::uuid;
  v_amount numeric := (p->>'amount')::numeric;
  v_reason text := btrim(coalesce(p->>'reason', ''));
  v_date date := (now() AT TIME ZONE 'America/New_York')::date;
  v_key text := 'rtm-bill-reduction:' || v_request;
  v_fingerprint text;
  v_previous record;
  v_bank public.bank_transactions%ROWTYPE;
  v_bill public.vendor_bills%ROWTYPE;
  v_currency text;
  v_credit jsonb;
  v_application jsonb;
  v_result jsonb;
  v_ktc constant text := 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
BEGIN
  IF v_actor IS NULL OR v_bank_id IS NULL OR v_bill_id IS NULL OR v_request IS NULL THEN
    RAISE EXCEPTION 'HUB_GUARD: choose an RTM payment and a bill for the reduction.';
  END IF;
  IF v_amount IS NULL OR v_amount <= 0 OR v_amount <> round(v_amount, 2) THEN
    RAISE EXCEPTION 'HUB_GUARD: enter a positive reduction amount with up to two decimals.';
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'HUB_GUARD: enter a reason between 3 and 300 characters.';
  END IF;

  v_fingerprint := jsonb_build_array(v_bank_id, v_bill_id, v_actor, round(v_amount, 2), v_reason)::text;
  PERFORM pg_advisory_xact_lock(hashtextextended('hub-credit-req:' || v_key, 0));
  SELECT fingerprint, result INTO v_previous FROM public.hub_vendor_credit_requests WHERE request_id = v_key;
  IF FOUND THEN
    IF v_previous.fingerprint = v_fingerprint THEN
      RETURN v_previous.result || jsonb_build_object('repeat', true);
    END IF;
    RAISE EXCEPTION 'HUB_GUARD: that request id was already used for a different bill reduction.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('hub-bank-line:' || v_bank_id::text, 0));
  SELECT * INTO v_bank FROM public.bank_transactions WHERE id = v_bank_id FOR UPDATE;
  IF v_bank.wave_business_id IS DISTINCT FROM 'RTM_BOOKS' OR v_bank.direction IS DISTINCT FROM 'out'
     OR v_bank.pending IS TRUE OR v_bank.review_status = 'duplicate' OR v_bank.transfer_group_id IS NOT NULL
     OR v_bank.matched_invoice_id IS NOT NULL OR coalesce(v_bank.amount_abs, 0) <= 0
     OR coalesce(v_bank.posted_date, v_bank.date) IS NULL
     OR EXISTS (SELECT 1 FROM public.plaid_accounts WHERE plaid_account_id = v_bank.account_id AND type = 'credit')
     OR EXISTS (SELECT 1 FROM public.rtm_bank_reconciliations WHERE bank_transaction_id = v_bank_id AND reversed_at IS NULL)
  THEN
    RAISE EXCEPTION 'HUB_GUARD: select an unreconciled, posted RTM outgoing payment.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('hub-bill:' || v_bill_id::text, 0));
  SELECT * INTO v_bill FROM public.vendor_bills WHERE id = v_bill_id FOR UPDATE;
  v_currency := upper(coalesce(nullif(v_bill.currency, ''), 'USD'));
  IF v_bill.wave_business_id IS DISTINCT FROM v_ktc OR v_bill.record_status IS DISTINCT FROM 'active'
     OR v_bill.validation_status IS DISTINCT FROM 'validated' OR v_bill.disputed IS TRUE
     OR (nullif(btrim(v_bill.paid_via), '') IS NOT NULL AND v_bill.paid_via <> 'RTM Capital')
     OR v_currency <> upper(coalesce(nullif(v_bank.iso_currency, ''), 'USD'))
     OR EXISTS (SELECT 1 FROM public.company_bill_links WHERE bill_id = v_bill_id AND company_id = 'NEXTRADE_BOOKS' AND status = 'active')
  THEN
    RAISE EXCEPTION 'HUB_GUARD: choose an eligible, validated KTC bill in the RTM payment currency.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.wire_package_lines WHERE bill_id = v_bill_id AND is_open IS TRUE) THEN
    RAISE EXCEPTION 'HUB_GUARD: resolve the open wire reservation before reducing this bill.';
  END IF;
  IF v_amount > coalesce(v_bill.total_amount, 0) THEN
    RAISE EXCEPTION 'HUB_GUARD: the reduction exceeds the bill total.';
  END IF;

  v_credit := public.hub_vendor_credit_create(jsonb_build_object(
    'wave_business_id', v_bill.wave_business_id, 'vendor_name', v_bill.vendor_name,
    'credit_number', 'RTM reduction ' || v_request, 'credit_date', v_date,
    'currency', v_currency, 'amount', v_amount, 'reason', v_reason,
    'request_id', v_key || ':create', 'actor', v_actor
  ));
  v_application := public.hub_vendor_credit_apply(jsonb_build_object(
    'credit_id', v_credit->>'credit_id', 'bill_id', v_bill_id, 'amount', v_amount,
    'applied_date', v_date, 'reason', v_reason, 'request_id', v_key || ':apply', 'actor', v_actor
  ));
  v_result := jsonb_build_object(
    'ok', true, 'bill_id', v_bill_id, 'amount', v_application->'amount',
    'bill_left', v_application->'bill_left', 'credited', public.hub_bill_credits(v_bill_id)
  );
  INSERT INTO public.hub_vendor_credit_requests (request_id, action, fingerprint, result, created_by)
    VALUES (v_key, 'rtm_bill_reduce', v_fingerprint, v_result, v_actor);
  INSERT INTO public.hub_audit_log (actor_id, action, entity, entity_id, details)
    VALUES (v_actor, 'rtm_bill_reduced', 'vendor_bill', v_bill_id::text, jsonb_build_object(
      'bank_transaction_id', v_bank_id, 'credit_id', v_credit->>'credit_id',
      'amount', v_amount, 'new_open_balance', v_application->'bill_left', 'reason', v_reason
    ));
  RETURN v_result;
END $$;

REVOKE ALL ON FUNCTION public.hub_rtm_reduce_bill(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_rtm_reduce_bill(jsonb) TO service_role;

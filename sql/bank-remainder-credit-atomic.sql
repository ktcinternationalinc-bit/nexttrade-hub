-- Allocate the remainder of a USD deposit in one transaction. The request
-- receipt and each accounting change become visible together or roll back.
BEGIN;
CREATE TABLE IF NOT EXISTS public.bank_remainder_credit_requests (
  request_id uuid PRIMARY KEY,
  actor_id uuid NOT NULL,
  bank_transaction_id uuid NOT NULL REFERENCES public.bank_transactions(id),
  customer_id uuid NOT NULL REFERENCES public.accounting_customers(id),
  requested_amount numeric(14,2),
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.bank_remainder_credit_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bank_remainder_credit_requests FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.hub_remainder_to_credit(
  p_request uuid, p_actor uuid, p_tx uuid, p_customer uuid, p_amount numeric,
  p_account text, p_floor date, p_check_only boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  t public.bank_transactions%ROWTYPE;
  customer public.accounting_customers%ROWTYPE;
  prior public.bank_remainder_credit_requests%ROWTYPE;
  parked public.unapplied_deposits%ROWTYPE;
  total numeric; paid numeric; splits numeric; credits numeric; parks numeric;
  eligible_parks uuid[];
  free numeric; eligible numeric; amount numeric; needed numeric; used numeric;
  credit_id uuid; leftover_id uuid; retired uuid[] := '{}'; result jsonb;
  reviewed boolean; left_amount numeric := 0;
BEGIN
  IF p_request IS NULL OR p_actor IS NULL OR p_tx IS NULL OR p_customer IS NULL
     OR (p_amount IS NOT NULL AND (p_amount <= 0 OR p_amount <> round(p_amount,2) OR p_amount > 999999999999.99)) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='A request ID, deposit, customer and positive amount in cents are required.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('remainder-credit-request:' || p_request::text,0));
  -- Same deposit lock as the installed cash/exclusive-use allocation triggers.
  PERFORM pg_advisory_xact_lock(hashtextextended('hub-bank-line:' || p_tx::text,0));
  SELECT * INTO t FROM public.bank_transactions WHERE id=p_tx FOR UPDATE;
  IF NOT FOUND OR t.account_id IS DISTINCT FROM p_account OR p_account IS NULL OR
     (p_floor IS NOT NULL AND (coalesce(t.posted_date,t.date) IS NULL OR coalesce(t.posted_date,t.date)<p_floor)) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='Deposit is unavailable in this account or period.';
  END IF;
  SELECT * INTO prior FROM public.bank_remainder_credit_requests WHERE request_id=p_request;
  IF FOUND THEN
    IF prior.actor_id<>p_actor OR prior.bank_transaction_id<>p_tx OR prior.customer_id<>p_customer OR
       prior.requested_amount IS DISTINCT FROM p_amount THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='The request ID belongs to a different credit instruction.';
    END IF;
    RETURN prior.result || jsonb_build_object('replayed',true);
  END IF;
  IF p_check_only THEN RETURN jsonb_build_object('ok',true,'recorded',false,'request_id',p_request); END IF;
  IF t.direction IS DISTINCT FROM 'in' OR t.iso_currency IS DISTINCT FROM 'USD' OR t.pending IS TRUE OR
     t.review_status IN ('approved','duplicate') OR t.transfer_group_id IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='Choose a settled, editable USD deposit.';
  END IF;
  IF public.hub_bank_line_exclusive_use(p_tx) IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='This deposit is already allocated as a whole.';
  END IF;
  SELECT * INTO customer FROM public.accounting_customers WHERE id=p_customer FOR SHARE;
  IF NOT FOUND OR (t.business_id IS NOT NULL AND customer.business_id IS NOT NULL AND t.business_id<>customer.business_id) OR
     (t.wave_business_id IS NOT NULL AND customer.wave_business_id IS NOT NULL AND t.wave_business_id<>customer.wave_business_id) OR
     ((t.business_id IS NULL OR customer.business_id IS DISTINCT FROM t.business_id)
       AND (t.wave_business_id IS NULL OR customer.wave_business_id IS DISTINCT FROM t.wave_business_id)) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='Choose a customer verified in the same company as the deposit.';
  END IF;
  total := coalesce(t.amount_abs,abs(t.amount));
  SELECT coalesce(sum(p.amount),0) INTO paid FROM public.accounting_invoice_payments p WHERE bank_transaction_id=p_tx
    AND voided IS NOT TRUE AND lower(coalesce(sync_status,'')) NOT IN ('void','voided','cancelled','reversed','deleted');
  SELECT coalesce(sum(split_amount),0) INTO splits FROM public.bank_transaction_splits WHERE bank_transaction_id=p_tx AND linked_type IS DISTINCT FROM 'invoice';
  SELECT coalesce(sum(c.amount),0) INTO credits FROM public.customer_credits c WHERE source_transaction_id=p_tx AND coalesce(status,'open')='open';
  -- Lock eligible parked rows before measuring them. Preserve intact historical
  -- amounts when retiring rows, including a partly used last row.
  PERFORM id FROM public.unapplied_deposits WHERE bank_transaction_id=p_tx AND coalesce(status,'open')='open' ORDER BY id FOR UPDATE;
  -- Account reassignment can restamp a deposit without changing its historical parks.
  -- All parks reduce free cash, but only this company's eligible funds can be converted.
  WITH open_parks AS (
    SELECT u.id,u.amount,
      ((u.accounting_customer_id=p_customer OR (u.accounting_customer_id IS NULL AND u.customer_id IS NULL))
       AND (u.business_id IS NULL OR u.business_id=coalesce(t.business_id,customer.business_id))
       AND (u.wave_business_id IS NULL OR u.wave_business_id=coalesce(t.wave_business_id,customer.wave_business_id))) AS usable
    FROM public.unapplied_deposits u WHERE u.bank_transaction_id=p_tx AND coalesce(u.status,'open')='open'
  )
  SELECT coalesce(sum(open_parks.amount),0), coalesce(sum(open_parks.amount) FILTER (WHERE usable),0), array_agg(id) FILTER (WHERE usable)
    INTO parks,eligible,eligible_parks FROM open_parks;
  free := total-paid-splits-parks-credits;
  IF total IS NULL OR total<=0 OR free<0 OR (paid<=0 AND splits<=0 AND parks+credits<=0) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='The deposit has no verified free allocation. Review its payments, splits and parked funds.';
  END IF;
  amount := coalesce(p_amount,free+eligible);
  IF amount<=0 OR amount>free+eligible THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='The requested credit exceeds the available amount. Check the exact cents before retrying.';
  END IF;
  needed := greatest(0,amount-free);
  used := needed;
  FOR parked IN SELECT * FROM public.unapplied_deposits WHERE id=ANY(eligible_parks) ORDER BY created_at,id LOOP
    EXIT WHEN needed=0;
    IF parked.amount<=0 THEN RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='A parked amount needs review.'; END IF;
    UPDATE public.unapplied_deposits SET status='moved_to_credit',updated_by=p_actor WHERE id=parked.id;
    retired := array_append(retired,parked.id);
    left_amount := greatest(0,parked.amount-needed);
    needed := greatest(0,needed-parked.amount);
    IF left_amount>0 THEN
      INSERT INTO public.unapplied_deposits(business_id,wave_business_id,bank_transaction_id,customer_id,accounting_customer_id,amount,status,notes,created_by)
        VALUES(parked.business_id,parked.wave_business_id,p_tx,parked.customer_id,parked.accounting_customer_id,left_amount,'open','Remainder of parked deposit ' || parked.id,p_actor)
        RETURNING id INTO leftover_id;
    END IF;
  END LOOP;
  IF needed<>0 THEN RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='Parked funds changed. Refresh the deposit.'; END IF;
  INSERT INTO public.customer_credits(business_id,wave_business_id,accounting_customer_id,source_transaction_id,amount,status,notes,created_by)
    VALUES(t.business_id,coalesce(t.wave_business_id,customer.wave_business_id),p_customer,p_tx,amount,'open','Moved from bank deposit, request ' || p_request,p_actor) RETURNING id INTO credit_id;
  SELECT coalesce(sum(u.amount),0) INTO parks FROM public.unapplied_deposits u WHERE u.bank_transaction_id=p_tx AND coalesce(u.status,'open')='open';
  SELECT coalesce(sum(c.amount),0) INTO credits FROM public.customer_credits c WHERE c.source_transaction_id=p_tx AND coalesce(c.status,'open')='open';
  IF total-paid-splits-parks-credits <> greatest(0,free-amount) THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='Allocation did not reconcile. Refresh the deposit.';
  END IF;
  reviewed := t.review_status='unreviewed' AND total-paid-splits-parks-credits=0;
  UPDATE public.bank_transactions SET updated_by=p_actor, accounting_customer_id=coalesce(accounting_customer_id,p_customer),
    classification=coalesce(nullif(classification,''),'customer_payment'), review_status=CASE WHEN reviewed THEN 'reviewed' ELSE review_status END,
    reviewed_by=CASE WHEN reviewed THEN p_actor ELSE reviewed_by END, reviewed_at=CASE WHEN reviewed THEN now() ELSE reviewed_at END WHERE id=p_tx;
  result := jsonb_build_object('ok',true,'recorded',true,'request_id',p_request,'credit_id',credit_id,'amount',amount,
    'from_parked',used,'leftover_parked',left_amount,'leftover_id',leftover_id,'parked_rows_used',retired,'marked_reviewed',coalesce(reviewed,false),
    'allocation',jsonb_build_object('total',total,'paid',paid,'split',splits,'unapplied',parks+credits,'allocated',paid+splits+parks+credits,
      'remaining',total-paid-splits-parks-credits,'hasPiecewise',true,'overAllocated',false,'complete',total-paid-splits-parks-credits<=0.01));
  INSERT INTO public.bank_remainder_credit_requests(request_id,actor_id,bank_transaction_id,customer_id,requested_amount,result)
    VALUES(p_request,p_actor,p_tx,p_customer,p_amount,result);
  INSERT INTO public.hub_audit_log(actor_id,action,entity,entity_id,details)
    VALUES(p_actor,'deposit_remainder_to_credit','bank_transaction',p_tx::text,result || jsonb_build_object('customer_id',p_customer));
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.hub_remainder_to_credit(uuid,uuid,uuid,uuid,numeric,text,date,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hub_remainder_to_credit(uuid,uuid,uuid,uuid,numeric,text,date,boolean) TO service_role;
COMMIT;

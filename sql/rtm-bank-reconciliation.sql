-- RTM bank evidence. Additive only; no existing payments or books are rewritten.
CREATE TABLE IF NOT EXISTS public.rtm_bank_reconciliations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_transaction_id uuid NOT NULL REFERENCES public.bank_transactions(id),
  request_id text NOT NULL UNIQUE,
  payload jsonb NOT NULL,
  bank_snapshot jsonb NOT NULL,
  bank_fee numeric(18,2) NOT NULL DEFAULT 0 CHECK (bank_fee >= 0),
  reason text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz, reversed_by uuid, reversal_reason text
);
CREATE UNIQUE INDEX IF NOT EXISTS rtm_bank_reconciliations_active_bank
  ON public.rtm_bank_reconciliations(bank_transaction_id) WHERE reversed_at IS NULL;
CREATE TABLE IF NOT EXISTS public.rtm_bank_payment_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reconciliation_id uuid NOT NULL REFERENCES public.rtm_bank_reconciliations(id),
  payment_id uuid NOT NULL REFERENCES public.vendor_bill_payments(id),
  created_payment boolean NOT NULL DEFAULT false,
  reversed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS rtm_bank_payment_links_active_payment
  ON public.rtm_bank_payment_links(payment_id) WHERE reversed_at IS NULL;
CREATE INDEX IF NOT EXISTS rtm_bank_payment_links_reconciliation ON public.rtm_bank_payment_links(reconciliation_id);
ALTER TABLE public.rtm_bank_reconciliations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rtm_bank_payment_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rtm_bank_reconciliations, public.rtm_bank_payment_links FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.rtm_bank_reconciliations, public.rtm_bank_payment_links TO service_role;

-- Only the authenticated Hub server can invoke this operation. Actor and permissions
-- are verified by the route; the database locks and rechecks all financial evidence.
CREATE OR REPLACE FUNCTION public.hub_rtm_bank_reconcile(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $fn$
DECLARE
  bankrow public.bank_transactions%ROWTYPE; pay public.vendor_bill_payments%ROWTYPE;
  bill public.vendor_bills%ROWTYPE; funding public.bank_transactions%ROWTYPE;
  previous public.rtm_bank_reconciliations%ROWTYPE;
  actor uuid := (p->>'actor')::uuid; bankid uuid := (p->>'bank_transaction_id')::uuid;
  req text := p->>'request_id'; why text := trim(coalesce(p->>'reason',''));
  fee numeric := (p->>'bank_fee')::numeric; total numeric := 0;
  parts jsonb := p->'allocations'; part jsonb; normalized jsonb; result jsonb;
  rid uuid; pid uuid; fundingid uuid; billid uuid; amount numeric; oldpay boolean;
  paidon date; money text; state jsonb; ktc text := 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
  i integer := 0;
BEGIN
  IF actor IS NULL OR bankid IS NULL OR length(coalesce(req,'')) NOT BETWEEN 8 AND 180 THEN RAISE EXCEPTION 'HUB_GUARD: missing identity or request id.'; END IF;
  IF length(why) < 3 OR length(why) > 500 THEN RAISE EXCEPTION 'HUB_GUARD: enter a reconciliation reference or reason.'; END IF;
  -- Same lock order as the existing funding writer, then the RTM bank line.
  PERFORM pg_advisory_xact_lock(hashtextextended('hub-party:RTM Capital',0));
  PERFORM pg_advisory_xact_lock(hashtextextended('hub-bank-line:' || bankid::text,0));
  SELECT * INTO bankrow FROM public.bank_transactions WHERE id=bankid FOR UPDATE;
  IF bankrow.id IS NULL OR bankrow.wave_business_id IS DISTINCT FROM 'RTM_BOOKS'
     OR bankrow.direction IS DISTINCT FROM 'out' OR bankrow.pending IS TRUE
     OR bankrow.review_status='duplicate' OR bankrow.transfer_group_id IS NOT NULL
     OR bankrow.matched_invoice_id IS NOT NULL OR bankrow.amount_abs IS NULL OR bankrow.amount_abs <= 0
     OR coalesce(bankrow.posted_date,bankrow.date) IS NULL THEN
    RAISE EXCEPTION 'HUB_GUARD: select a posted, unmatched RTM outgoing bank payment.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.plaid_accounts a WHERE a.plaid_account_id=bankrow.account_id AND a.type='credit') THEN
    RAISE EXCEPTION 'HUB_GUARD: credit card activity is not an RTM bank wire.';
  END IF;
  IF p->>'action'='reverse' THEN
    SELECT * INTO previous FROM public.rtm_bank_reconciliations WHERE id=(p->>'reconciliation_id')::uuid AND bank_transaction_id=bankid FOR UPDATE;
    IF previous.id IS NULL THEN RAISE EXCEPTION 'HUB_GUARD: reconciliation not found.'; END IF;
    IF previous.reversed_at IS NOT NULL THEN RETURN jsonb_build_object('ok',true,'repeat',true); END IF;
    UPDATE public.rtm_bank_reconciliations SET reversed_at=now(),reversed_by=actor,reversal_reason=why WHERE id=previous.id;
    UPDATE public.rtm_bank_payment_links SET reversed_at=now() WHERE reconciliation_id=previous.id;
    INSERT INTO public.hub_audit_log(actor_id,action,entity,entity_id,details)
      VALUES(actor,'rtm_bank_reconciliation_reversed','bank_transaction',bankid::text,jsonb_build_object('reconciliation_id',previous.id,'reason',why,'payments_preserved',true));
    RETURN jsonb_build_object('ok',true,'payments_preserved',true);
  END IF;
  IF p->>'action' IS DISTINCT FROM 'approve' OR p->>'already_paid' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'HUB_GUARD: confirm these bills were already paid; this does not send a wire.'; END IF;
  IF jsonb_typeof(parts) IS DISTINCT FROM 'array' OR jsonb_array_length(parts) NOT BETWEEN 1 AND 100
     OR fee IS NULL OR fee<0 OR fee<>round(fee,2) THEN RAISE EXCEPTION 'HUB_GUARD: enter bill allocations and a valid bank fee.'; END IF;
  normalized := jsonb_build_object('bank',bankid,'allocations',parts,'fee',fee,'reason',why,'snapshot',p->'bank_snapshot');
  SELECT * INTO previous FROM public.rtm_bank_reconciliations WHERE request_id=req;
  IF previous.id IS NOT NULL THEN
    IF previous.payload=normalized AND previous.reversed_at IS NULL THEN RETURN jsonb_build_object('ok',true,'id',previous.id,'repeat',true); END IF;
    RAISE EXCEPTION 'HUB_GUARD: that request has changed or was reversed. Reload before approving.';
  END IF;
  IF EXISTS(SELECT 1 FROM public.rtm_bank_reconciliations WHERE bank_transaction_id=bankid AND reversed_at IS NULL) THEN RAISE EXCEPTION 'HUB_GUARD: this RTM payment is already reconciled. Reload it.'; END IF;
  paidon := coalesce(bankrow.posted_date,bankrow.date);
  money := upper(coalesce(nullif(bankrow.iso_currency,''),'USD'));
  IF jsonb_build_object('date',paidon,'amount',bankrow.amount_abs,'currency',money,'account_id',bankrow.account_id,'name',bankrow.name) IS DISTINCT FROM p->'bank_snapshot' THEN
    RAISE EXCEPTION 'HUB_GUARD: the bank record changed. Reload it before approving.';
  END IF;
  IF EXISTS(SELECT 1 FROM public.vendor_bill_payments WHERE bank_transaction_id=bankid AND voided IS NOT TRUE)
     OR EXISTS(SELECT 1 FROM public.wire_packages WHERE bank_transaction_id=bankid AND status NOT IN ('cancelled','reversed')) THEN
    RAISE EXCEPTION 'HUB_GUARD: this RTM bank record is already used by another payment workflow. Review it first.';
  END IF;
  INSERT INTO public.rtm_bank_reconciliations(bank_transaction_id,request_id,payload,bank_snapshot,bank_fee,reason,created_by)
    VALUES(bankid,req,normalized,p->'bank_snapshot',fee,why,actor) RETURNING id INTO rid;
  FOR part IN SELECT value FROM jsonb_array_elements(parts) LOOP
    i:=i+1; pid:=nullif(part->>'payment_id','')::uuid; oldpay:=pid IS NOT NULL;
    IF oldpay THEN
      SELECT * INTO pay FROM public.vendor_bill_payments WHERE id=pid FOR UPDATE;
      IF pay.id IS NULL OR pay.voided IS TRUE OR pay.party_opening_id IS NOT NULL THEN RAISE EXCEPTION 'HUB_GUARD: payment missing, reversed or funded from a starting balance. Review its evidence separately.'; END IF;
      billid:=pay.bill_id; fundingid:=pay.bank_transaction_id; amount:=pay.amount;
    ELSE
      billid:=(part->>'bill_id')::uuid; fundingid:=(part->>'funding_id')::uuid; amount:=(part->>'amount')::numeric;
    END IF;
    IF amount IS NULL OR amount<=0 OR amount<>round(amount,2) THEN RAISE EXCEPTION 'HUB_GUARD: allocation amount must be positive with no more than two decimals.'; END IF;
    SELECT * INTO funding FROM public.bank_transactions WHERE id=fundingid FOR UPDATE;
    IF funding.id IS NULL OR funding.wave_business_id IS DISTINCT FROM ktc OR funding.third_party_payer IS DISTINCT FROM 'RTM Capital'
       OR funding.direction IS DISTINCT FROM 'out' OR funding.pending IS TRUE OR funding.review_status='duplicate' OR funding.transfer_group_id IS NOT NULL
       OR upper(coalesce(nullif(funding.iso_currency,''),'USD'))<>money OR coalesce(funding.posted_date,funding.date)>paidon THEN
      RAISE EXCEPTION 'HUB_GUARD: use an earlier KTC-to-RTM transfer in the same currency.';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('hub-bill:' || billid::text,0));
    SELECT * INTO bill FROM public.vendor_bills WHERE id=billid FOR UPDATE;
    IF bill.id IS NULL OR bill.wave_business_id IS DISTINCT FROM ktc OR bill.record_status IS DISTINCT FROM 'active'
       OR bill.validation_status IS DISTINCT FROM 'validated' OR bill.disputed IS TRUE
       OR upper(coalesce(nullif(bill.currency,''),'USD'))<>money
       OR (nullif(trim(bill.paid_via),'') IS NOT NULL AND bill.paid_via<>'RTM Capital')
       OR EXISTS(SELECT 1 FROM public.company_bill_links WHERE bill_id=bill.id AND company_id='NEXTRADE_BOOKS' AND status='active') THEN
      RAISE EXCEPTION 'HUB_GUARD: only active, validated, undisputed KTC bills payable through RTM in this currency may be linked.';
    END IF;
    IF NOT oldpay THEN
      -- Do not recreate a previously recorded settlement. Staff must select it above.
      IF EXISTS(SELECT 1 FROM public.vendor_bill_payments p0 WHERE p0.bill_id=billid AND p0.paid_date=paidon AND p0.voided IS NOT TRUE
         AND NOT EXISTS(SELECT 1 FROM public.rtm_bank_payment_links mine WHERE mine.reconciliation_id=rid AND mine.payment_id=p0.id)) THEN
        RAISE EXCEPTION 'HUB_GUARD: this bill already has a payment on this date. Link that payment instead of recording it again.';
      END IF;
      IF EXISTS(SELECT 1 FROM public.wire_package_lines WHERE bill_id=billid AND is_open IS TRUE) THEN RAISE EXCEPTION 'HUB_GUARD: this bill is reserved on an open wire. Resolve that wire first.'; END IF;
      SELECT public.hub_party_transfer_state(fundingid,NULL) INTO state;
      IF state->>'status'='confirmed' THEN RAISE EXCEPTION 'HUB_GUARD: funding is confirmed. Use the existing approved wire payment, or review the transfer in Funds before recording history.'; END IF;
      IF amount > coalesce((state->>'held')::numeric,0)-coalesce((state->>'reserved')::numeric,0) THEN RAISE EXCEPTION 'HUB_GUARD: insufficient unallocated KTC funding.'; END IF;
      IF amount > bill.total_amount-coalesce((SELECT sum(p0.amount) FROM public.vendor_bill_payments p0 WHERE p0.bill_id=billid AND p0.voided IS NOT TRUE),0) THEN RAISE EXCEPTION 'HUB_GUARD: allocation exceeds the bill balance.'; END IF;
      result:=public.hub_party_record_paid(jsonb_build_object('party','RTM Capital','bank_transaction_id',fundingid,
        'bills',jsonb_build_array(jsonb_build_object('bill_id',billid,'amount',amount)), 'paid_date',paidon,
        'reference','RTM bank ' || bankid::text,'reason',why,'actor',actor,'request_id',req || ':' || i,'already_paid',true,'allow_closed',false));
      pid:=(result->'payments'->>0)::uuid;
      -- Existing payment-route guard uses a per-call transaction setting.
      SET CONSTRAINTS public.hub_party_payment_route IMMEDIATE;
      SET CONSTRAINTS public.hub_party_payment_route DEFERRED;
    END IF;
    INSERT INTO public.rtm_bank_payment_links(reconciliation_id,payment_id,created_payment) VALUES(rid,pid,NOT oldpay);
    total:=total+amount;
  END LOOP;
  IF total+fee<>bankrow.amount_abs THEN RAISE EXCEPTION 'HUB_GUARD: bill portions plus bank fee must equal the RTM bank payment exactly.'; END IF;
  INSERT INTO public.hub_audit_log(actor_id,action,entity,entity_id,details)
    VALUES(actor,'rtm_bank_reconciled','bank_transaction',bankid::text,jsonb_build_object('reconciliation_id',rid,'bill_amount',total,'bank_fee',fee,'reason',why));
  RETURN jsonb_build_object('ok',true,'id',rid);
END $fn$;
REVOKE ALL ON FUNCTION public.hub_rtm_bank_reconcile(jsonb) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hub_rtm_bank_reconcile(jsonb) TO service_role;

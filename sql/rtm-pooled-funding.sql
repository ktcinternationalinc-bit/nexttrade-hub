-- After-the-fact RTM matching. Install after rtm-bank-reconciliation.sql,
-- rtm-wire-send-and-undo.sql and the Funds / opening balance writers.
-- Preserve the original RPC for signed plans, existing clients and reversal.
-- The API supplies the authenticated actor and the visible source allowlist.

-- The payment date is the posted RTM outflow. A December source is
-- eligible for early January only inside the same seven-day lookback.
CREATE OR REPLACE FUNCTION public.hub_rtm_funding_window(p_paid date,p_sent date) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $win$
  SELECT CASE
    WHEN p_sent<date '2025-01-01' OR p_sent>p_paid THEN NULL
    WHEN extract(year FROM p_sent)=extract(year FROM p_paid)
      THEN CASE WHEN p_paid-p_sent<=7 THEN 'week' ELSE 'earlier' END
    WHEN p_paid-p_sent<=7 THEN 'boundary' END;
$win$;

-- Classify an untagged Chase transfer conservatively. Require a unique
-- destination account and bank reference. With active feeds also require
-- the matching receipt and both account endings. For a dormant feed the
-- destination must have posted RTM history and no lines since Jan 1.
CREATE OR REPLACE FUNCTION public.hub_rtm_funding_evidence(p_transfer uuid)
RETURNS TABLE(destination text, receipt_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $pairs$
  WITH sender AS (
    SELECT b.id, b.wave_business_id, coalesce(b.posted_date,b.date) AS day, b.amount_abs, a.mask,
           substring(lower(b.name) from 'transaction#:[[:space:]]*([0-9]{6,})') AS ref,
           substring(lower(b.name) from '\mto\s+(?:chk|checking)\M[^0-9]{0,8}([0-9]{4})(?:[^0-9]|$)') AS target
    FROM public.bank_transactions b JOIN public.plaid_accounts a ON a.plaid_account_id=b.account_id
    WHERE b.id=p_transfer AND a.wave_business_id=b.wave_business_id AND a.is_private IS NOT TRUE
      AND b.wave_business_id='QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk'
      AND b.direction='out' AND b.pending IS NOT TRUE AND b.review_status IS DISTINCT FROM 'duplicate'
      AND b.third_party_payer IS NULL AND b.transfer_group_id IS NULL AND b.matched_invoice_id IS NULL AND b.linked_type IS NULL
      AND coalesce(b.posted_date,b.date)>=date '2025-01-01' AND upper(b.iso_currency)='USD'
      AND a.type='depository' AND a.mask ~ '^[0-9]{4}$' AND b.name ~* '\mtransfer\s+to\s+(chk|checking)\M'
  ), owned AS (
    SELECT s.*, a.plaid_account_id AS dest FROM sender s
    JOIN public.plaid_accounts a ON a.mask=s.target AND a.wave_business_id='RTM_BOOKS'
    WHERE a.type='depository' AND a.is_private IS NOT TRUE AND s.ref IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.plaid_accounts x WHERE x.mask=s.target
                      AND x.plaid_account_id<>a.plaid_account_id AND x.type='depository')
      AND NOT EXISTS (SELECT 1 FROM public.bank_transactions d
        WHERE d.id<>s.id AND d.wave_business_id=s.wave_business_id AND d.direction='out'
          AND d.pending IS NOT TRUE AND d.review_status IS DISTINCT FROM 'duplicate'
          AND d.amount_abs=s.amount_abs AND coalesce(d.posted_date,d.date)=s.day
          AND substring(lower(d.name) from 'transaction#:[[:space:]]*([0-9]{6,})')=s.ref)
  ), pairs AS (
    SELECT s.dest, r.id FROM owned s
    JOIN public.bank_transactions r ON r.account_id=s.dest AND coalesce(r.posted_date,r.date)=s.day AND r.amount_abs=s.amount_abs
    WHERE r.wave_business_id='RTM_BOOKS' AND r.direction='in' AND upper(r.iso_currency)='USD'
      AND r.pending IS NOT TRUE AND r.review_status IS DISTINCT FROM 'duplicate' AND r.transfer_group_id IS NULL
      AND r.company_category='professional_fee_payment'
      AND r.name ~* ('\mfrom\s+(chk|checking)\M[^0-9]{0,8}'||s.mask||'([^0-9]|$)')
      AND substring(lower(r.name) from 'transaction#:[[:space:]]*([0-9]{6,})')=s.ref
  )
  SELECT dest::text, (array_agg(id))[1] FROM pairs GROUP BY dest HAVING count(*)=1
  UNION ALL
  SELECT s.dest::text, NULL::uuid FROM owned s
    WHERE EXISTS (SELECT 1 FROM public.bank_transactions h WHERE h.account_id=s.dest AND h.wave_business_id='RTM_BOOKS'
      AND h.pending IS NOT TRUE AND h.review_status IS DISTINCT FROM 'duplicate'
      AND coalesce(h.posted_date,h.date)<date_trunc('year',s.day::timestamp)::date)
    AND NOT EXISTS (SELECT 1 FROM public.bank_transactions h WHERE h.account_id=s.dest
      AND coalesce(h.posted_date,h.date)>=date_trunc('year',s.day::timestamp)::date);
$pairs$;

CREATE OR REPLACE FUNCTION public.hub_rtm_funding_receipt(p_transfer uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
  SELECT receipt_id FROM public.hub_rtm_funding_evidence(p_transfer);
$f$;
CREATE OR REPLACE FUNCTION public.hub_rtm_funding_destination(p_transfer uuid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
  SELECT destination FROM public.hub_rtm_funding_evidence(p_transfer);
$f$;

REVOKE ALL ON FUNCTION public.hub_rtm_funding_window(date,date) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hub_rtm_funding_window(date,date) TO service_role;
REVOKE ALL ON FUNCTION public.hub_rtm_funding_evidence(uuid) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hub_rtm_funding_evidence(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.hub_rtm_funding_receipt(uuid) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hub_rtm_funding_receipt(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.hub_rtm_funding_destination(uuid) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hub_rtm_funding_destination(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.hub_rtm_bank_reconcile_pool(p jsonb) RETURNS jsonb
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
  i integer := 0; valid_account boolean; opening uuid; locked date;
  start_day constant date := date '2026-06-01';
  pending_amount numeric := 0; available numeric := 0; promised numeric;
  source_ids uuid[] := '{}'; balances numeric[] := '{}'; source_idx int := 1;
  portion numeric; remaining numeric; request_body jsonb; transfer record; receipt uuid; dest text;
  source_days date[] := '{}'; j integer; prior record; prior_unmatched numeric := 0;
  year_start date; history_start date; prior_year_gap numeric := 0;
  boundary_amount numeric := 0; plan_id uuid := nullif(p->>'plan_id','')::uuid;
  plan_allocations jsonb;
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
  IF p->>'action' IS DISTINCT FROM 'approve' OR p->>'already_paid' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'HUB_GUARD: confirm these bills were already paid; this does not send a wire.'; END IF;
  IF jsonb_typeof(parts) IS DISTINCT FROM 'array' OR jsonb_array_length(parts) NOT BETWEEN 1 AND 100
     OR fee IS NULL OR fee<0 OR fee<>round(fee,2) THEN RAISE EXCEPTION 'HUB_GUARD: enter bill allocations and a valid bank fee.'; END IF;
  normalized := jsonb_build_object('pool',true,'bank',bankid,'allocations',parts,'fee',fee,'reason',why,'snapshot',p->'bank_snapshot');
  IF plan_id IS NOT NULL THEN normalized:=normalized||jsonb_build_object('plan_id',plan_id); END IF;
  SELECT * INTO previous FROM public.rtm_bank_reconciliations WHERE request_id=req;
  IF previous.id IS NOT NULL THEN
    IF previous.payload=normalized AND previous.reversed_at IS NULL THEN
      SELECT coalesce(sum(v.amount),0) INTO pending_amount
        FROM public.rtm_bank_payment_links l JOIN public.vendor_bill_payments v ON v.id=l.payment_id
        WHERE l.reconciliation_id=previous.id AND l.reversed_at IS NULL AND v.voided IS NOT TRUE AND v.method='rtm'
          AND v.bank_transaction_id IS NULL AND v.party_opening_id IS NULL
          AND v.request_id LIKE 'rtm-review:'||bankid::text||':%';
      RETURN jsonb_build_object('ok',true,'id',previous.id,'repeat',true,'funding_pending',pending_amount);
    END IF;
    RAISE EXCEPTION 'HUB_GUARD: that request has changed or was reversed. Reload before approving.';
  END IF;
  IF EXISTS(SELECT 1 FROM public.rtm_bank_reconciliations WHERE bank_transaction_id=bankid AND reversed_at IS NULL) THEN RAISE EXCEPTION 'HUB_GUARD: this RTM payment is already reconciled. Reload it.'; END IF;
  paidon := coalesce(bankrow.posted_date,bankrow.date);
  year_start := date_trunc('year',paidon::timestamp)::date;
  history_start := CASE WHEN paidon BETWEEN date '2026-01-01' AND date '2026-01-07'
                         THEN date '2025-01-01' ELSE year_start END;
  money := upper(coalesce(nullif(bankrow.iso_currency,''),'USD'));
  IF jsonb_build_object('date',paidon,'amount',bankrow.amount_abs,'currency',money,'account_id',bankrow.account_id,'name',bankrow.name) IS DISTINCT FROM p->'bank_snapshot' THEN
    RAISE EXCEPTION 'HUB_GUARD: the bank record changed. Reload it before approving.';
  END IF;
  IF EXISTS(SELECT 1 FROM public.vendor_bill_payments WHERE bank_transaction_id=bankid AND voided IS NOT TRUE)
     OR EXISTS(SELECT 1 FROM public.wire_packages WHERE bank_transaction_id=bankid AND status NOT IN ('cancelled','reversed')) THEN
    RAISE EXCEPTION 'HUB_GUARD: this RTM bank record is already used by another payment workflow. Review it first.';
  END IF;
  IF p->>'pool' IS DISTINCT FROM 'true' OR jsonb_typeof(p->'eligible_funding_ids') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'HUB_GUARD: missing server funding scope.';
  END IF;
  SELECT true INTO valid_account FROM public.plaid_accounts a
    WHERE a.plaid_account_id=bankrow.account_id AND a.wave_business_id='RTM_BOOKS'
      AND a.type='depository' AND a.is_private IS NOT TRUE;
  IF paidon > (now() AT TIME ZONE 'America/New_York')::date THEN
    RAISE EXCEPTION 'HUB_GUARD: the payment date cannot be in the future.';
  END IF;
  IF valid_account IS NOT TRUE OR money<>'USD' OR paidon<date '2025-01-01' THEN
    RAISE EXCEPTION 'HUB_GUARD: this wire is outside the RTM funding period or account scope.';
  END IF;
  -- Only the waiting plan that has claimed this bank line may use its
  -- reserved bills. Recheck all signed amounts, including old split plans.
  IF plan_id IS NOT NULL THEN
    SELECT w.allocations INTO plan_allocations FROM public.rtm_wire_plans w
      WHERE w.id=plan_id AND w.status='waiting' AND w.bank_transaction_id=bankid FOR UPDATE;
    IF plan_allocations IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(parts) a WHERE a ? 'payment_id')
      OR EXISTS (
        SELECT 1 FROM (SELECT x.bill_id,sum(x.amount) AS total FROM jsonb_to_recordset(plan_allocations)
                         AS x(bill_id uuid,amount numeric) GROUP BY x.bill_id) expected
        FULL JOIN (SELECT x.bill_id,sum(x.amount) AS total FROM jsonb_to_recordset(parts)
                         AS x(bill_id uuid,amount numeric) GROUP BY x.bill_id) actual USING(bill_id)
        WHERE expected.total IS DISTINCT FROM actual.total) THEN
      RAISE EXCEPTION 'HUB_GUARD: the wire plan, bank claim or approved bill amounts have changed.';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.rtm_wire_plans w WHERE w.bank_transaction_id=bankid AND w.status='waiting') THEN
    RAISE EXCEPTION 'HUB_GUARD: this bank payment is being linked to a waiting RTM wire.';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(parts) a WHERE nullif(a->>'payment_id','') IS NULL) THEN
    state:=public.clickbooks_us_payables_status();
    locked:=(state->>'locked_through')::date;
    IF NOT (state ? 'locked_through') OR state IS NULL OR paidon<=locked THEN
      RAISE EXCEPTION 'HUB_GUARD: the payment period is closed or could not be verified.';
    END IF;
  END IF;
  BEGIN
    SELECT o.id INTO opening FROM public.party_opening_balances o
      WHERE o.party='RTM Capital' AND o.as_of=start_day AND o.corrects_id IS NULL
        AND o.request_id ILIKE 'rtm-____-opening-20260601' AND o.visible_to_staff IS TRUE;
    -- The old account opening is valid evidence for previously recorded
    -- payments only. Adding it to the transfer balance counts cash twice.
    -- The party lock serializes bill, refund and opening writers. Calculate
    -- the remaining amount once per source and debit it across ALL rows.
    FOR transfer IN
      SELECT b.id, b.third_party_payer, coalesce(b.posted_date,b.date) AS sent FROM public.bank_transactions b
      WHERE (p->>'funding_lookup_failed') IS DISTINCT FROM 'true' AND (p->'eligible_funding_ids') ? b.id::text
        AND b.wave_business_id=ktc AND (b.third_party_payer='RTM Capital' OR b.third_party_payer IS NULL)
        AND b.direction='out' AND b.pending IS NOT TRUE AND b.review_status IS DISTINCT FROM 'duplicate'
        AND b.transfer_group_id IS NULL AND b.matched_invoice_id IS NULL
        AND upper(coalesce(nullif(b.iso_currency,''),'USD'))=money
        AND (public.hub_rtm_funding_window(paidon,coalesce(b.posted_date,b.date)) IS NOT NULL
          OR (history_start<year_start AND coalesce(b.posted_date,b.date) BETWEEN history_start AND year_start-1))
        -- An explicit destination must agree with the RTM designation.
        AND (b.name !~* '\mto\s+(chk|checking)\M' OR EXISTS (
          SELECT 1 FROM public.plaid_accounts dest_account
          WHERE dest_account.wave_business_id='RTM_BOOKS' AND dest_account.type='depository'
            AND dest_account.is_private IS NOT TRUE AND dest_account.mask ~ '^[0-9]{4}$'
            AND dest_account.mask=substring(lower(b.name) from '\mto\s+(?:chk|checking)\M[^0-9]{0,8}([0-9]{4})(?:[^0-9]|$)')))
        AND EXISTS (SELECT 1 FROM public.plaid_accounts a WHERE a.plaid_account_id=b.account_id
                    AND a.wave_business_id=ktc AND a.type='depository' AND a.is_private IS NOT TRUE)
      ORDER BY coalesce(b.posted_date,b.date) DESC, b.id FOR UPDATE OF b
    LOOP
      state:=public.hub_party_transfer_state(transfer.id,NULL);
      IF transfer.third_party_payer IS NULL THEN
        IF state->>'status' IS DISTINCT FROM 'not_a_company_transfer'
          OR public.hub_rtm_funding_destination(transfer.id) IS NULL THEN CONTINUE; END IF;
      ELSIF state->>'status' IS DISTINCT FROM 'needs_reconciliation' THEN CONTINUE;
      END IF;
      SELECT coalesce(sum((x->>'amount')::numeric),0) INTO promised
      FROM public.rtm_wire_plans w CROSS JOIN LATERAL jsonb_array_elements(w.allocations) x
      WHERE w.id IS DISTINCT FROM plan_id AND w.status IN ('draft','to_sign','waiting') AND x->>'funding_id'=transfer.id::text;
      available:=(state->>'held')::numeric - coalesce((state->>'reserved')::numeric,0) - promised;
      IF available>0 THEN
        source_ids:=array_append(source_ids,transfer.id);
        source_days:=array_append(source_days,transfer.sent);
        balances:=array_append(balances,available);
      END IF;
    END LOOP;
    -- Oldest expenses first. For each one take only funds that had arrived
    -- by that day, nearest first. Existing payments were netted by the
    -- server because held already excludes them. No historical writes.
    FOR prior IN SELECT u.date AS spent,u.amount AS cost
      FROM jsonb_to_recordset(coalesce(p->'prior_usage','[]'::jsonb)) AS u(date date,amount numeric)
      WHERE u.date>=history_start AND u.date<start_day AND u.date<=paidon
        AND u.amount>0 ORDER BY u.date
    LOOP
      remaining:=prior.cost;
      FOR j IN 1..cardinality(balances) LOOP
        IF balances[j]<=0 OR source_days[j]>prior.spent OR
           extract(year FROM prior.spent)<>extract(year FROM source_days[j]) THEN CONTINUE; END IF;
        portion:=least(balances[j],remaining);
        balances[j]:=balances[j]-portion;
        remaining:=remaining-portion;
        EXIT WHEN remaining=0;
      END LOOP;
      IF prior.spent<year_start THEN prior_year_gap:=prior_year_gap+remaining;
      ELSE prior_unmatched:=prior_unmatched+remaining;
      END IF;
    END LOOP;
    -- An early shortfall is unresolved. Cap the amount carried into June
    -- by the year's net funding without linking a debit to a future wire.
    remaining:=prior_unmatched;
    FOR j IN REVERSE cardinality(balances)..1 LOOP
      IF source_days[j]<year_start THEN
        portion:=least(balances[j],prior_year_gap);
        prior_year_gap:=prior_year_gap-portion;
      ELSIF source_days[j]<start_day THEN
        portion:=least(balances[j],remaining);
        remaining:=remaining-portion;
      ELSE
        portion:=0;
      END IF;
      balances[j]:=CASE WHEN public.hub_rtm_funding_window(paidon,source_days[j]) IS NULL
                        THEN 0 ELSE balances[j]-portion END;
    END LOOP;
  END;
  INSERT INTO public.rtm_bank_reconciliations(bank_transaction_id,request_id,payload,bank_snapshot,bank_fee,reason,created_by)
    VALUES(bankid,req,normalized,p->'bank_snapshot',fee,why,actor) RETURNING id INTO rid;
  FOR part IN SELECT value FROM jsonb_array_elements(parts) LOOP
    pid:=nullif(part->>'payment_id','')::uuid; oldpay:=pid IS NOT NULL;
    IF part ? 'funding_id' OR part ? 'opening_id' THEN
      RAISE EXCEPTION 'HUB_GUARD: select bills only. Funding is assigned automatically.';
    END IF;
    IF oldpay THEN
      SELECT * INTO pay FROM public.vendor_bill_payments WHERE id=pid FOR UPDATE;
      IF pay.id IS NULL OR pay.voided IS TRUE THEN RAISE EXCEPTION 'HUB_GUARD: payment missing or reversed.'; END IF;
      billid:=pay.bill_id; fundingid:=pay.bank_transaction_id; amount:=pay.amount;
      IF fundingid IS NOT NULL THEN
        SELECT * INTO funding FROM public.bank_transactions WHERE id=fundingid FOR UPDATE;
        IF NOT ((p->'eligible_funding_ids') ? fundingid::text)
           OR funding.wave_business_id IS DISTINCT FROM ktc OR funding.third_party_payer IS DISTINCT FROM 'RTM Capital'
           OR funding.direction IS DISTINCT FROM 'out' OR funding.pending IS TRUE OR funding.review_status='duplicate'
           OR funding.transfer_group_id IS NOT NULL OR coalesce(funding.posted_date,funding.date)>paidon
           OR upper(coalesce(nullif(funding.iso_currency,''),'USD'))<>money THEN
          RAISE EXCEPTION 'HUB_GUARD: this recorded payment is not eligible for the wire.';
        END IF;
      ELSIF pay.party_opening_id IS NOT NULL AND pay.party_opening_id=opening THEN
        NULL; -- A previously recorded opening payment consumes nothing a second time.
      ELSIF pay.party_opening_id IS NULL AND pay.method='rtm' AND pay.paid_date=paidon
        AND pay.request_id LIKE 'rtm-review:'||bankid::text||':%'
        AND EXISTS (SELECT 1 FROM public.rtm_bank_reconciliations r
          JOIN public.rtm_bank_payment_links l ON l.reconciliation_id=r.id
          WHERE l.payment_id=pay.id AND l.created_payment AND r.bank_transaction_id=bankid
            AND pay.request_id LIKE 'rtm-review:'||bankid::text||':'||r.id::text||':%') THEN
        pending_amount:=pending_amount+amount;
      ELSE
        RAISE EXCEPTION 'HUB_GUARD: payment has no eligible source.';
      END IF;
    ELSE
      billid:=(part->>'bill_id')::uuid; amount:=(part->>'amount')::numeric;
    END IF;
    IF amount IS NULL OR amount<=0 OR amount<>round(amount,2) THEN RAISE EXCEPTION 'HUB_GUARD: allocation amount must be positive with no more than two decimals.'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('hub-bill:' || billid::text,0));
    SELECT * INTO bill FROM public.vendor_bills WHERE id=billid FOR UPDATE;
    IF bill.id IS NULL OR bill.wave_business_id IS DISTINCT FROM ktc OR bill.record_status IS DISTINCT FROM 'active'
       OR bill.validation_status IS DISTINCT FROM 'validated' OR bill.disputed IS TRUE
       OR upper(coalesce(nullif(bill.currency,''),'USD'))<>money
       OR (nullif(trim(bill.paid_via),'') IS NOT NULL AND bill.paid_via<>'RTM Capital')
       OR EXISTS(SELECT 1 FROM public.company_bill_links WHERE bill_id=bill.id AND company_id='NEXTRADE_BOOKS' AND status='active') THEN
      RAISE EXCEPTION 'HUB_GUARD: only active, validated, undisputed KTC bills payable through RTM in this currency may be linked.';
    END IF;
    IF oldpay THEN
      INSERT INTO public.rtm_bank_payment_links(reconciliation_id,payment_id,created_payment) VALUES(rid,pid,false);
    ELSE
      IF EXISTS(SELECT 1 FROM public.vendor_bill_payments v WHERE v.bill_id=billid AND v.paid_date=paidon AND v.voided IS NOT TRUE) THEN
        RAISE EXCEPTION 'HUB_GUARD: this bill already has a payment on this date. Link that payment instead of recording it again.';
      END IF;
      IF EXISTS(SELECT 1 FROM public.wire_package_lines WHERE bill_id=billid AND is_open IS TRUE)
        OR EXISTS(SELECT 1 FROM public.rtm_wire_plans w CROSS JOIN LATERAL jsonb_array_elements(w.allocations) x
                  WHERE w.id IS DISTINCT FROM plan_id AND w.status IN ('draft','to_sign','waiting') AND x->>'bill_id'=billid::text) THEN
        RAISE EXCEPTION 'HUB_GUARD: this bill is reserved on an open wire. Resolve that wire first.';
      END IF;
      IF amount > bill.total_amount-coalesce((SELECT sum(v.amount) FROM public.vendor_bill_payments v WHERE v.bill_id=billid AND v.voided IS NOT TRUE),0) THEN
        RAISE EXCEPTION 'HUB_GUARD: allocation exceeds the bill balance.';
      END IF;
      IF nullif(trim(bill.paid_via),'') IS NULL THEN UPDATE public.vendor_bills SET paid_via='RTM Capital' WHERE id=billid; END IF;
      remaining:=amount;
      WHILE remaining>0 LOOP
        i:=i+1;
        WHILE balances[source_idx]=0 LOOP source_idx:=source_idx+1; END LOOP;
        fundingid:=source_ids[source_idx];
        portion:=least(remaining,coalesce(balances[source_idx],remaining));
        request_body:=jsonb_build_object('party','RTM Capital','bills',jsonb_build_array(jsonb_build_object('bill_id',billid,'amount',portion)),
          'paid_date',paidon,'reference','RTM bank ' || bankid::text,'reason',why,'actor',actor,'request_id',req || ':' || i,
          'already_paid',true,'allow_closed',false);
        IF fundingid IS NULL THEN
          -- Actual bank settlement with no eligible KTC source yet. This is a
          -- single, visible payment for review, never a fabricated transfer.
          PERFORM set_config('hub.party_reconcile','rtm-review:'||bankid::text||':'||rid::text||':'||i,true);
          INSERT INTO public.vendor_bill_payments(bill_id,amount,paid_date,method,created_by,request_id)
            VALUES(billid,portion,paidon,'rtm',actor,current_setting('hub.party_reconcile')) RETURNING id INTO pid;
          pending_amount:=pending_amount+portion;
        ELSE
          -- Recheck evidence while holding the source and destination locks.
          IF EXISTS (SELECT 1 FROM public.bank_transactions b WHERE b.id=fundingid AND b.third_party_payer IS NULL) THEN
            SELECT e.destination,e.receipt_id INTO dest,receipt FROM public.hub_rtm_funding_evidence(fundingid) e;
            PERFORM 1 FROM public.plaid_accounts WHERE plaid_account_id=dest FOR SHARE;
            IF receipt IS NOT NULL THEN PERFORM 1 FROM public.bank_transactions WHERE id=receipt FOR UPDATE; END IF;
            IF dest IS NULL OR NOT EXISTS (SELECT 1 FROM public.hub_rtm_funding_evidence(fundingid) e
                WHERE e.destination=dest AND e.receipt_id IS NOT DISTINCT FROM receipt) THEN
              -- Evidence disappeared after the first read. Skip this
              -- source and keep the exact same outstanding bill amount.
              source_idx:=source_idx+1;
              CONTINUE;
            END IF;
            UPDATE public.bank_transactions SET third_party_payer='RTM Capital' WHERE id=fundingid AND third_party_payer IS NULL;
            INSERT INTO public.hub_audit_log(actor_id,action,entity,entity_id,details)
              VALUES(actor,'rtm_payment_flagged','bank_transaction',fundingid::text,
                     jsonb_build_object('payer','RTM Capital','receipt',receipt,'destination',dest,'reconciliation_id',rid,'automated',true));
          END IF;
          IF public.hub_rtm_funding_window(paidon,source_days[source_idx])='boundary' THEN
            boundary_amount:=boundary_amount+portion;
          END IF;
          result:=public.hub_party_record_paid(request_body || jsonb_build_object('bank_transaction_id',fundingid));
          pid:=(result->'payments'->>0)::uuid;
          balances[source_idx]:=balances[source_idx]-portion;
          IF balances[source_idx]=0 THEN source_idx:=source_idx+1; END IF;
        END IF;
        SET CONSTRAINTS public.hub_party_payment_route IMMEDIATE;
        SET CONSTRAINTS public.hub_party_payment_route DEFERRED;
        INSERT INTO public.rtm_bank_payment_links(reconciliation_id,payment_id,created_payment) VALUES(rid,pid,true);
        remaining:=remaining-portion;
      END LOOP;
    END IF;
    total:=total+amount;
  END LOOP;
  IF total+fee<>bankrow.amount_abs THEN RAISE EXCEPTION 'HUB_GUARD: bill portions plus bank fee must equal the RTM bank payment exactly.'; END IF;
  INSERT INTO public.hub_audit_log(actor_id,action,entity,entity_id,details)
    VALUES(actor,'rtm_bank_reconciled','bank_transaction',bankid::text,jsonb_build_object('reconciliation_id',rid,'bill_amount',total,
      'bank_fee',fee,'reason',why,'funding_pending',pending_amount,'policy','RTM paid date, seven days then same year',
      'paid_date',paidon,'december_to_january',boundary_amount,'historical_shortfall',prior_unmatched,
      'funding_lookup_failed',coalesce(p->>'funding_lookup_failed','false')='true','plan_id',plan_id));
  RETURN jsonb_build_object('ok',true,'id',rid,'funding_pending',pending_amount);
END $fn$;
REVOKE ALL ON FUNCTION public.hub_rtm_bank_reconcile_pool(jsonb) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hub_rtm_bank_reconcile_pool(jsonb) TO service_role;

-- Invoice total below what is already paid -> the extra becomes an OPEN customer credit (Max, 10 Dec 2026, with a screenshot of
-- "The new invoice total is below the amount already paid": "This is acceptable, and the remaining amount will be a credit to the
-- customer. This is acceptable. Make this acceptable.").
--
-- WHAT IT ADDS (add-only; nothing is dropped, renamed, deleted or truncated; safe to run again):
--   1. NEW table public.invoice_overpaid_to_credit: one row for every payment that gave money back to the customer as a credit
--      (invoice, payment, bank deposit, payment amount before / after, the credit made, the Bank Review match rows, the invoice
--      total before / after, the paid amount before, the reason, who, when). The app may only ADD rows: no change, no delete.
--   2. NEW function public.hub_edit_us_invoice_v2 = the same 11 arguments as public.hub_edit_us_invoice plus the credit reason and
--      the extra the person saw. When the new total is below what is paid it first moves the extra to customer credit(s), then
--      calls the UNCHANGED public.hub_edit_us_invoice in the same transaction (so every existing check and write of the editor
--      still applies, and any refusal undoes everything). When the total is not below what is paid it only calls the old one.
--   The old public.hub_edit_us_invoice (both live versions) is NOT changed: the live app keeps using it, and ordinary saves keep
--   using it after the new build is live.
--
-- THE MONEY IS COUNTED ONCE (the same model as the live Bank Review overpayment credit, v55.83-ACL / ACP):
--   * the newest payment on the invoice goes DOWN by the extra (older ones next if the newest is not enough) and an OPEN
--     customer_credits row for the same dollars is added on the SAME bank deposit. The deposit still adds up to the same dollars
--     (payment + credit), the invoice shows paid = new total and balance 0, the customer shows the credit, and the credit can be put
--     on another invoice of theirs later (Customer balances / Bank Review "put on invoice").
--   * the payment row's amount is lowered IN PLACE (a payment that would reach 0 is voided instead, never deleted). It cannot be
--     voided and added again: the database allows one payment row per deposit + invoice, voided rows included
--     (uq_invpay_bank_txn_per_invoice). The old amount is kept in invoice_overpaid_to_credit and in hub_audit_log.
--   * the Bank Review match row is NOT changed: a NEW match row with the new amount is added and the old one is voided (kept).
--
-- REFUSED IN PLAIN WORDS, NOTHING CHANGED, when the payment that must give money back:
--   * is already in Wave (Wave still shows the old payment; the Hub cannot change a Wave payment),
--   * is not tied to a bank deposit, is a customer credit put on this invoice, or is a Cash on Hand line,
--   * sits on a deposit that is approved, marked duplicate or still pending in Bank Review,
--   or when part of the extra would have to come out of a payment imported from Wave (wave_imported_paid).
-- Also refused: no reason, a reason over 500 characters, the paid amount changed since the editor opened, no customer, a customer
-- change on a paid invoice, a currency other than U.S. dollars.
--
-- Run as ONE block. Tested on PGlite (in-memory Postgres) with synthetic rows: __tests__/sql-invoice-below-paid-credit.mjs.
begin;

create table if not exists public.invoice_overpaid_to_credit (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid,
  accounting_invoice_id uuid not null,
  accounting_customer_id uuid not null,
  payment_id uuid not null,
  bank_transaction_id uuid not null,
  payment_amount_before numeric(14,2) not null,
  payment_amount_after numeric(14,2) not null,
  moved_to_credit numeric(14,2) not null,
  customer_credit_id uuid not null,
  old_match_id uuid,
  new_match_id uuid,
  invoice_total_before numeric(14,2),
  invoice_total_after numeric(14,2) not null,
  paid_before numeric(14,2) not null,
  reason text not null,
  constraint invoice_overpaid_to_credit_amounts_ck check (moved_to_credit > 0 and payment_amount_after >= 0
    and payment_amount_after = payment_amount_before - moved_to_credit),
  constraint invoice_overpaid_to_credit_reason_ck check (length(btrim(reason)) between 1 and 500)
);
create index if not exists invoice_overpaid_to_credit_invoice_idx on public.invoice_overpaid_to_credit (accounting_invoice_id);
create index if not exists invoice_overpaid_to_credit_credit_idx on public.invoice_overpaid_to_credit (customer_credit_id);
alter table public.invoice_overpaid_to_credit enable row level security;
revoke all on table public.invoice_overpaid_to_credit from public, anon, authenticated;
revoke update, delete, truncate on table public.invoice_overpaid_to_credit from service_role;
grant select, insert on table public.invoice_overpaid_to_credit to service_role;

CREATE OR REPLACE FUNCTION public.hub_edit_us_invoice_v2(p_invoice uuid, p_actor uuid, p_expected timestamp with time zone, p_floor date, p_due date, p_notes text, p_terms text, p_reason text, p_items jsonb, p_original jsonb, p_details jsonb, p_credit_reason text, p_credit_expected numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  invoice accounting_invoices%rowtype;
  total numeric;
  paid numeric;
  extra numeric;
  remaining numeric;
  take numeric;
  pay record;
  dep record;
  old_match_id uuid;
  new_match_id uuid;
  credit_id uuid;
  why text := nullif(btrim(coalesce(p_credit_reason, '')), '');
  moved jsonb := '[]'::jsonb;
  shown text;
begin
  -- the same U.S. scope test as hub_edit_us_invoice (which runs again below), so nothing is looked at outside it
  select * into invoice from accounting_invoices where id = p_invoice for update;
  if not found or invoice.wave_business_id is distinct from 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk'
    or invoice.currency = 'EGP' or coalesce(invoice.record_status, 'active') <> 'active'
    or (p_floor is not null and (invoice.invoice_date is null or invoice.invoice_date < p_floor)) then
    raise exception 'This invoice is outside your U.S. invoice edit access.';
  end if;
  if invoice.updated_at is distinct from p_expected then
    raise exception 'The invoice changed. Close and reopen the editor before saving.';
  end if;

  -- the same total and paid amount hub_edit_us_invoice uses
  select coalesce(sum(round(x.quantity * x.unit_price, 2)), 0) into total
  from jsonb_to_recordset(p_items) as x(quantity numeric(14,3), unit_price numeric(14,2));
  perform id from accounting_invoice_payments where accounting_invoice_id = p_invoice for update;
  select round(coalesce(invoice.wave_imported_paid, 0) + coalesce(sum(amount), 0), 2) into paid
    from accounting_invoice_payments
    where accounting_invoice_id = p_invoice and voided is not true
      and lower(coalesce(sync_status, '')) not in ('void', 'voided', 'cancelled', 'reversed', 'deleted');
  extra := paid - total;

  if extra <= 0 then
    perform public.hub_edit_us_invoice(p_invoice, p_actor, p_expected, p_floor, p_due, p_notes, p_terms, p_reason, p_items, p_original, p_details);
    return jsonb_build_object('credit_total', 0, 'credits', '[]'::jsonb, 'paid', paid, 'total', total);
  end if;

  if why is null then
    raise exception 'The new invoice total is below the amount already paid. Type the reason in the credit box: the extra becomes an open credit for the customer.';
  end if;
  if length(why) > 500 then
    raise exception 'Keep the credit reason to 500 characters or fewer.' using errcode = '22023';
  end if;
  if p_credit_expected is null or abs(p_credit_expected - extra) > 0.005 then
    raise exception 'The amount paid on this invoice changed while you were editing. Close and reopen the editor before saving.';
  end if;
  if invoice.accounting_customer_id is null then
    raise exception 'This invoice has no customer, so the extra cannot become a customer credit. Nothing was changed.';
  end if;
  if p_details ? 'accounting_customer_id' and (p_details->>'accounting_customer_id')::uuid is distinct from invoice.accounting_customer_id then
    raise exception 'This invoice has payments. Remove or reverse them before changing the customer.';
  end if;
  if upper(coalesce(invoice.currency, 'USD')) <> 'USD' then
    raise exception 'Customer credits are in U.S. dollars; this invoice is in %. Nothing was changed.', invoice.currency;
  end if;

  remaining := extra;
  -- newest payment first: the last money in is the money that paid too much
  for pay in
    select p.* from accounting_invoice_payments p
    where p.accounting_invoice_id = p_invoice and p.voided is not true
      and lower(coalesce(p.sync_status, '')) not in ('void', 'voided', 'cancelled', 'reversed', 'deleted')
    order by p.payment_date desc nulls last, p.created_at desc nulls last, p.id desc
  loop
    exit when remaining <= 0;
    shown := '$' || to_char(pay.amount, 'FM999,999,990.00') || ' paid ' || coalesce(to_char(pay.payment_date, 'YYYY-MM-DD'), '(no date)');
    if pay.wave_payment_id is not null or lower(coalesce(pay.sync_status, '')) in ('synced', 'manual_done', 'syncing') then
      raise exception 'Wave still shows the old payment (%) on this invoice, and the Hub cannot change a payment that is already in Wave. Nothing was changed. Needs: that payment corrected by hand in Wave and in the Hub together; ask Max.', shown;
    end if;
    if pay.source = 'customer_credit' then
      raise exception 'Part of what is paid on this invoice (%) is a customer credit put on it. Undo that credit first (Customer balances, Undo), then save again. Nothing was changed.', shown;
    end if;
    if pay.bank_transaction_id is null then
      raise exception 'The payment % is not tied to a bank deposit, so its extra cannot become a customer credit. Nothing was changed.', shown;
    end if;
    select id, review_status, pending, account_id, business_id, wave_business_id into dep
      from bank_transactions where id = pay.bank_transaction_id for share;
    if not found then
      raise exception 'The bank deposit behind the payment % was not found. Nothing was changed.', shown;
    end if;
    if dep.account_id is not distinct from public.hub_cash_account() then
      raise exception 'The payment % was taken in cash (Cash on Hand). Change it in Accounting, Cash on Hand. Nothing was changed.', shown;
    end if;
    if dep.review_status = 'approved' then
      raise exception 'The bank deposit behind the payment % is approved in Bank Review. Reopen it there first (Accounting, Bank Review, find the deposit, Reopen), then save again. Nothing was changed.', shown;
    end if;
    if dep.review_status = 'duplicate' then
      raise exception 'The bank line behind the payment % is marked duplicate in Bank Review. Nothing was changed.', shown;
    end if;
    if dep.pending is true then
      raise exception 'The bank line behind the payment % is still pending at the bank. Wait until it posts, then save again. Nothing was changed.', shown;
    end if;

    take := least(remaining, pay.amount);
    old_match_id := null;
    select id into old_match_id from payment_matches where id = pay.payment_match_id and voided is not true for update;
    new_match_id := null;
    if pay.amount - take > 0 then
      -- Bank Review shows the new amount on a NEW match row; the old row is kept, voided
      insert into payment_matches (business_id, wave_business_id, bank_transaction_id, invoice_id, accounting_customer_id,
        matched_amount, match_type, is_manual_override, notes, matched_by, created_by)
      values (coalesce(pay.business_id, invoice.business_id), coalesce(pay.wave_business_id, invoice.wave_business_id),
        pay.bank_transaction_id, p_invoice, invoice.accounting_customer_id, pay.amount - take, 'overpayment', true,
        'Invoice total lowered: ' || to_char(take, 'FM999,999,990.00') || ' of this deposit moved to customer credit', p_actor, p_actor)
      returning id into new_match_id;
      update accounting_invoice_payments set amount = pay.amount - take, payment_match_id = coalesce(new_match_id, payment_match_id)
        where id = pay.id;
    else
      update accounting_invoice_payments set voided = true, sync_status = 'void', voided_at = now(), voided_by = p_actor
        where id = pay.id;
    end if;
    if old_match_id is not null then
      update payment_matches set voided = true, voided_at = now(), voided_by = p_actor, updated_by = p_actor where id = old_match_id;
    end if;

    insert into customer_credits (business_id, wave_business_id, accounting_customer_id, source_transaction_id, amount, status, notes, created_by)
    values (coalesce(dep.business_id, pay.business_id, invoice.business_id), coalesce(dep.wave_business_id, pay.wave_business_id, invoice.wave_business_id),
      invoice.accounting_customer_id, pay.bank_transaction_id, take, 'open',
      'Invoice ' || coalesce(invoice.invoice_number, p_invoice::text) || ' total lowered from ' || to_char(coalesce(invoice.total_amount, 0), 'FM999,999,990.00')
        || ' to ' || to_char(total, 'FM999,999,990.00') || ' (paid ' || to_char(paid, 'FM999,999,990.00') || '): extra payment moved to customer credit. Reason: ' || why,
      p_actor)
    returning id into credit_id;

    insert into invoice_overpaid_to_credit (created_by, accounting_invoice_id, accounting_customer_id, payment_id, bank_transaction_id,
      payment_amount_before, payment_amount_after, moved_to_credit, customer_credit_id, old_match_id, new_match_id,
      invoice_total_before, invoice_total_after, paid_before, reason)
    values (p_actor, p_invoice, invoice.accounting_customer_id, pay.id, pay.bank_transaction_id,
      pay.amount, pay.amount - take, take, credit_id, old_match_id, new_match_id,
      invoice.total_amount, total, paid, why);

    moved := moved || jsonb_build_array(jsonb_build_object('payment_id', pay.id, 'bank_transaction_id', pay.bank_transaction_id,
      'payment_before', pay.amount, 'payment_after', pay.amount - take, 'payment_voided', pay.amount - take = 0,
      'credit_id', credit_id, 'credit', take, 'old_match_id', old_match_id, 'new_match_id', new_match_id));
    remaining := remaining - take;
  end loop;

  if remaining > 0 then
    raise exception 'Only $% of the extra $% is in payments the Hub recorded; the rest came from Wave''s own payment records. Wave still shows that payment. Needs: correct the payment inside Wave, import invoices from Wave again, then save here. Nothing was changed.',
      to_char(extra - remaining, 'FM999,999,990.00'), to_char(extra, 'FM999,999,990.00');
  end if;

  -- the edit itself: the unchanged editor function (paid now equals the new total, so it saves paid = total, balance 0)
  perform public.hub_edit_us_invoice(p_invoice, p_actor, p_expected, p_floor, p_due, p_notes, p_terms, p_reason, p_items, p_original, p_details);

  insert into hub_audit_log(actor_id, action, entity, entity_id, details)
  values (p_actor, 'us_invoice_overpaid_to_credit', 'accounting_invoice', p_invoice::text,
    jsonb_build_object('reason', why, 'invoice_number', invoice.invoice_number, 'accounting_customer_id', invoice.accounting_customer_id,
      'previous_total', invoice.total_amount, 'total', total, 'paid_before', paid, 'moved_to_credit', extra, 'paid_after', paid - extra,
      'in_wave', invoice.wave_invoice_id is not null, 'payments', moved));

  return jsonb_build_object('credit_total', extra, 'credits', moved, 'paid', paid - extra, 'total', total);
end;
$function$;

revoke all on function public.hub_edit_us_invoice_v2(uuid, uuid, timestamptz, date, date, text, text, text, jsonb, jsonb, jsonb, text, numeric)
  from public, anon, authenticated;
grant execute on function public.hub_edit_us_invoice_v2(uuid, uuid, timestamptz, date, date, text, text, text, jsonb, jsonb, jsonb, text, numeric)
  to service_role;

commit;

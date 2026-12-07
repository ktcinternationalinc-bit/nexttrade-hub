-- RTM Wires (Max, 7 Dec 2026) — two changes, safe to run twice, nothing deleted.
--
-- 1) "I want to create it and then click on send ... the second sign off sends it out, and it's done ... it looks for the wire
--    for the next 7 days": an RTM wire set up ahead now starts as a DRAFT, "Send" is the first signature, a SECOND person's
--    sign-off sends it; only then does the Hub look for RTM's bank line (7 days from the send).
-- 2) "I need to be able to cancel a completed RTM wire ... the matching of the bills to that wire ... all of those bills go back
--    to where they were as if nothing happened": undo a matching. The bill payments that matching CREATED are voided (kept on
--    file, marked voided — never deleted), payments it only linked are unlinked, the bank line is free again, and a wire set up
--    ahead that produced it is cancelled (so it does not link itself again). Validation is not touched: the bills stay validated.

-- 1 ── RTM wire: draft → Send (1st signature) → second sign-off (sent) → linked
alter table public.rtm_wire_plans add column if not exists sent_by uuid;
alter table public.rtm_wire_plans add column if not exists sent_at timestamptz;
alter table public.rtm_wire_plans add column if not exists signoff_by uuid;
alter table public.rtm_wire_plans add column if not exists signoff_at timestamptz;
alter table public.rtm_wire_plans drop constraint if exists rtm_wire_plans_status_check;
alter table public.rtm_wire_plans add constraint rtm_wire_plans_status_check
  check (status = any (array['draft'::text, 'to_sign'::text, 'waiting'::text, 'linked'::text, 'cancelled'::text]));

-- 2 ── undo a matching (one transaction; the route checks who may do it)
create or replace function public.hub_rtm_bank_undo_matching(p jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $fn$
declare
  rec public.rtm_bank_reconciliations%rowtype;
  actor uuid := (p->>'actor')::uuid;
  why text := btrim(coalesce(p->>'reason', ''));
  n_void int := 0; n_unlink int := 0; amt numeric := 0; n_plans int := 0;
begin
  if actor is null then raise exception 'HUB_GUARD: who is undoing the matching is required.'; end if;
  if length(why) < 5 then raise exception 'HUB_GUARD: say why the matching is undone (at least 5 characters).'; end if;
  select * into rec from public.rtm_bank_reconciliations where id = (p->>'reconciliation_id')::uuid for update;
  if rec.id is null then raise exception 'HUB_GUARD: that matching was not found.'; end if;
  if rec.reversed_at is not null then return jsonb_build_object('ok', true, 'repeat', true); end if;
  if exists (select 1 from public.rtm_bank_payment_links l join public.wire_package_lines w on w.payment_id = l.payment_id
             where l.reconciliation_id = rec.id and l.reversed_at is null) then
    raise exception 'HUB_GUARD: a payment of this matching belongs to a Hub wire — undo it on that wire instead. Nothing was changed.';
  end if;
  select coalesce(sum(round(pay.amount, 2)), 0), count(*) into amt, n_void
    from public.vendor_bill_payments pay join public.rtm_bank_payment_links l on l.payment_id = pay.id
    where l.reconciliation_id = rec.id and l.reversed_at is null and l.created_payment is true and pay.voided is not true;
  update public.vendor_bill_payments pay set voided = true
    from public.rtm_bank_payment_links l
    where l.reconciliation_id = rec.id and l.reversed_at is null and l.created_payment is true and pay.id = l.payment_id and pay.voided is not true;
  select count(*) into n_unlink from public.rtm_bank_payment_links l
    where l.reconciliation_id = rec.id and l.reversed_at is null and l.created_payment is not true;
  update public.rtm_bank_reconciliations set reversed_at = now(), reversed_by = actor, reversal_reason = left('Matching undone: ' || why, 500) where id = rec.id;
  update public.rtm_bank_payment_links set reversed_at = now() where reconciliation_id = rec.id and reversed_at is null;
  update public.rtm_wire_plans set status = 'cancelled', cancelled_at = now(), cancelled_by = actor,
         cancel_reason = left('Matching undone: ' || why, 500), updated_at = now()
    where reconciliation_id = rec.id and status = 'linked';
  get diagnostics n_plans = row_count;
  insert into public.hub_audit_log(actor_id, action, entity, entity_id, details)
    values (actor, 'rtm_bank_matching_undone', 'bank_transaction', rec.bank_transaction_id::text,
      jsonb_build_object('reconciliation_id', rec.id, 'reason', why, 'payments_voided', n_void, 'amount_voided', amt,
                         'payments_unlinked', n_unlink, 'wire_plans_cancelled', n_plans));
  return jsonb_build_object('ok', true, 'payments_voided', n_void, 'amount_voided', amt, 'payments_unlinked', n_unlink, 'wire_plans_cancelled', n_plans);
end $fn$;
revoke all on function public.hub_rtm_bank_undo_matching(jsonb) from public, anon, authenticated;
grant execute on function public.hub_rtm_bank_undo_matching(jsonb) to service_role;

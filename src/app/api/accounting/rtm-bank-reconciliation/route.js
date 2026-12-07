import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { privateScope, isPrivateRow } from '../../../../lib/private-accounts-server';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';
import { bankSnapshot, allocationSummary, moneyCents } from '../../../../lib/rtm-bank-reconciliation';
import { loadBillCredits } from '../../../../lib/vendor-credits-server';
import { loadWaitingPlans, waitingPortions } from '../../../../lib/rtm-wire-plan-server'; // Max 6 Dec — RTM wires set up before the bank line

export const maxDuration = 60;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const fail = (error, status = 400) => Response.json({ ok: false, error }, { status });
async function rows(make) {
  const all = [];
  for (let page = 0; page < 30; page++) {
    const r = await make().range(page * 1000, page * 1000 + 999);
    if (r.error) throw new Error(r.error.message);
    all.push(...r.data);
    if (r.data.length < 1000) return all;
  }
  throw new Error('Too many source records; no incomplete reconciliation is shown.');
}
async function inRows(db, table, select, field, ids) {
  const all = [];
  for (let i = 0; i < ids.length; i += 150) all.push(...await rows(() => db.from(table).select(select).in(field, ids.slice(i, i + 150)).order('id')));
  return all;
}

export async function POST(req) {
  try {
    const body = await req.json();
    if (!['detail', 'approve', 'reverse', 'undo_matching', 'reduce_bill'].includes(body.action) || !UUID.test(body.bank_transaction_id || '')) return fail('Select an RTM bank payment.');
    const reducingBill = body.action === 'reduce_bill';
    if (reducingBill) {
      if (!UUID.test(body.bill_id || '') || !UUID.test(body.request_id || '')) return fail('Choose a bill and start a new reduction.');
      if (!moneyCents(body.amount)) return fail('Enter a positive reduction amount with up to two decimals.');
      if (typeof body.reason !== 'string' || body.reason.trim().length < 3 || body.reason.trim().length > 300) return fail('Enter a reason between 3 and 300 characters.');
    }
    const who = await verifiedCaller(req, body, createClient);
    if (who.error) return fail(who.error, who.status || 401);
    const raw = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    const permissions = await loadUserPermissions(raw, who.userId);
    if (permissions.readError) return fail('Permissions could not be read. Nothing was shown or changed.', 503);
    function allowed(key) { return userHasPermission(permissions, key); }
    // v55.83-AEH (Max 7 Dec: "Build an RTM-only switch") — “RTM Wires” opens THIS screen without the general financial-totals and
    // Advances switches; RTM books + Bills are still required, as before
    const rtmWiresOnly = await allowed('company.rtm.wires');
    for (const key of ['accounting.view', 'accounting.view_totals']) if (!rtmWiresOnly && !await allowed(key)) return fail('Accounting access and financial totals permission are required (or the “RTM Wires” switch).', 403);
    if (!await allowed('company.rtm.view') && !await allowed('company.rtm.manage')) return fail('RTM access is required.', 403);
    if (!await allowed('bills.view') && !await allowed('bills.manage')) return fail('Bills access is required.', 403);
    const canManage = await allowed('company.rtm.manage') && (rtmWiresOnly || await allowed('advances.manage')) && await allowed('bills.manage');
    if (body.action !== 'detail' && !canManage) return fail('Reconciliation requires RTM Manage, Bills Manage and Advances Manage (or the “RTM Wires” switch).', 403);
    const scope = await privateScope(raw, who.userId);
    if (scope.error) return fail(scope.error, 503);
    const payroll = await payrollBillScope(raw, who.userId);
    if (payroll.error) return fail(payroll.error, payroll.status || 403);
    const db = payrollFilteredDb(raw, payroll);
    const br = await db.from('bank_transactions').select('id,date,posted_date,amount_abs,iso_currency,name,merchant_name,account_id,wave_business_id,company_category,direction,pending,review_status,transfer_group_id,matched_invoice_id').eq('id', body.bank_transaction_id).maybeSingle();
    if (br.error) throw new Error(br.error.message);
    const bank = br.data;
    if (!bank || bank.wave_business_id !== 'RTM_BOOKS' || isPrivateRow(bank, scope)) return fail('RTM payment not found.', 404);
    if (!permissions.isSuperAdmin && bank.company_category) {
      const category = await raw.from('company_categories').select('is_payroll').eq('company_id', 'RTM_BOOKS').eq('key', bank.company_category).maybeSingle();
      if (category.error) throw new Error(category.error.message);
      if (category.data?.is_payroll) return fail('RTM payment not found.', 404);
    }
    if (bank.direction !== 'out' || bank.pending || bank.review_status === 'duplicate' || bank.transfer_group_id || bank.matched_invoice_id) return fail('This is not an eligible posted RTM outgoing payment.', 409);
    const history = await raw.from('rtm_bank_reconciliations').select('*').eq('bank_transaction_id', bank.id).order('created_at', { ascending: false });
    if (history.error) return fail('RTM reconciliation storage is unavailable. Nothing was changed.', 503);
    const current = (history.data || []).find(x => !x.reversed_at) || null;
    if (current) {
      const linked = await raw.from('rtm_bank_payment_links').select('payment_id').eq('reconciliation_id', current.id).is('reversed_at', null);
      if (linked.error) throw new Error(linked.error.message);
      const visible = await inRows(db, 'vendor_bill_payments', 'id,bank_transaction_id', 'id', linked.data.map(x => x.payment_id));
      const sources = await inRows(db, 'bank_transactions', 'id,account_id', 'id', [...new Set(visible.map(x => x.bank_transaction_id))]);
      if (visible.length !== linked.data.length || visible.some(x => !sources.some(s => s.id === x.bank_transaction_id && !isPrivateRow(s, scope)))) return fail('You do not have access to all the linked payment evidence.', 403);
    }
    if (body.action === 'reverse') {
      if (!current || body.reconciliation_id !== current.id) return fail('Reload the current reconciliation before reversing.', 409);
      // Reversal removes evidence links only, never changes payment or expense records.
      const r = await raw.rpc('hub_rtm_bank_reconcile', { p: { action: 'reverse', bank_transaction_id: bank.id, reconciliation_id: current.id, actor: who.userId, request_id: body.request_id, reason: body.reason } });
      if (r.error) return fail(r.error.message.replace(/^.*HUB_GUARD:\s*/, ''), 409);
      return Response.json(r.data);
    }
    // Max 7 Dec 2026: "cancel ... the matching of the bills to that wire ... all of those bills go back to where they were as if nothing
    // happened. Go back to being validated and being selectable." One database step: the payments this matching CREATED are voided
    // (kept, marked voided), payments it only linked are unlinked, the bank line is free again; validation is untouched.
    if (body.action === 'undo_matching') {
      if (!current || body.reconciliation_id !== current.id) return fail('Reload the current matching before undoing it.', 409);
      if (typeof body.reason !== 'string' || body.reason.trim().length < 5 || body.reason.trim().length > 300) return fail('Say why the matching is undone (5 to 300 characters).');
      const u = await raw.rpc('hub_rtm_bank_undo_matching', { p: { reconciliation_id: current.id, actor: who.userId, reason: body.reason.trim() } });
      if (u.error && /hub_rtm_bank_undo_matching/.test(u.error.message || '') && /does not exist|schema cache|Could not find/i.test(u.error.message || '')) return fail('Undoing a matching needs the database update sql/rtm-wire-send-and-undo.sql. Nothing was changed.', 503);
      if (u.error) return fail(String(u.error.message || '').replace(/^.*HUB_GUARD:s*/, ''), 409);
      return Response.json(u.data);
    }
    const snapshot = bankSnapshot(bank);
    const bills = await rows(() => {
      const query = db.from('vendor_bills').select('id,vendor_name,bill_number,bill_date,total_amount,currency,category,release_number,validation_status,disputed,paid_via,record_status')
        .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('record_status', 'active');
      return (reducingBill ? query.eq('id', body.bill_id) : query).order('id');
    });
    const otherLinks = await inRows(raw, 'company_bill_links', 'id,bill_id,company_id,status', 'bill_id', bills.map(x => x.id));
    const ntBills = new Set(otherLinks.filter(x => x.company_id === 'NEXTRADE_BOOKS' && x.status === 'active').map(x => x.bill_id));
    const eligible = bills.filter(x => x.validation_status === 'validated' && !x.disputed && !ntBills.has(x.id) && (!x.paid_via || x.paid_via === 'RTM Capital') && (x.currency || 'USD').toUpperCase() === snapshot.currency);
    if (reducingBill) {
      if (!eligible.length) return fail('This bill is no longer eligible for an RTM reduction.', 409);
      const reduction = await raw.rpc('hub_rtm_reduce_bill', { p: {
        bank_transaction_id: bank.id, bill_id: body.bill_id, amount: body.amount,
        reason: body.reason.trim(), request_id: body.request_id, actor: who.userId,
      } });
      if (reduction.error) {
        if (reduction.error.code === 'PGRST202') return fail('Bill reductions are temporarily unavailable.', 503);
        return fail(reduction.error.message.replace(/^.*HUB_GUARD:\s*/, ''), 409);
      }
      return Response.json(reduction.data);
    }
    const funding = (await rows(() => db.from('bank_transactions').select('id,date,posted_date,amount_abs,iso_currency,name,account_id,pending,review_status,transfer_group_id')
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('third_party_payer', 'RTM Capital').eq('direction', 'out').order('id')))
      .filter(x => !isPrivateRow(x, scope) && !x.pending && x.review_status !== 'duplicate' && !x.transfer_group_id && (x.posted_date || x.date) <= snapshot.date && (x.iso_currency || 'USD').toUpperCase() === snapshot.currency);
    const fundsById = new Map(funding.map(x => [x.id, x]));
    const pays = await inRows(db, 'vendor_bill_payments', 'id,bill_id,amount,paid_date,bank_transaction_id,voided', 'bill_id', eligible.map(x => x.id));
    const openWires = await inRows(db, 'wire_package_lines', 'id,bill_id,is_open', 'bill_id', eligible.map(x => x.id));
    const reserved = new Set(openWires.filter(x => x.is_open).map(x => x.bill_id));
    // a bill on an RTM wire still waiting for its bank line is kept for that wire; its funding is not offered twice (table missing = none)
    const waitingRtm = await loadWaitingPlans(raw);
    const promised = waitingPortions(waitingRtm.plans || []);
    Object.keys(promised.byBill).forEach(id => reserved.add(id));
    const links = await inRows(raw, 'rtm_bank_payment_links', 'id,payment_id,reconciliation_id,reversed_at', 'payment_id', pays.map(x => x.id));
    const used = new Map(links.filter(x => !x.reversed_at).map(x => [x.payment_id, x.reconciliation_id]));
    const candidates = pays.filter(x => !x.voided && fundsById.has(x.bank_transaction_id) && (!used.has(x.id) || used.get(x.id) === current?.id));
    if (body.action === 'approve') {
      if (!Array.isArray(body.allocations) || !body.allocations.length || body.allocations.length > 100 || body.allocations.some(x => !x || typeof x !== 'object' || Array.isArray(x))) return fail('Choose between 1 and 100 valid allocations.');
      const visiblePayments = new Set(candidates.map(x => x.id));
      const visibleBills = new Set(eligible.map(x => x.id));
      if (body.allocations.some(x => x.payment_id ? !visiblePayments.has(x.payment_id) : !visibleBills.has(x.bill_id) || !fundsById.has(x.funding_id))) return fail('A selected bill, payment or funding transfer is no longer available. Reload before approving.', 409);
      const summary = allocationSummary(body.allocations, candidates, bank.amount_abs, body.bank_fee);
      if (summary.error || !summary.balanced) return fail(summary.error || 'Bill allocations plus bank fee must equal the RTM payment.');
      const r = await raw.rpc('hub_rtm_bank_reconcile', { p: { action: 'approve', actor: who.userId, bank_transaction_id: bank.id, request_id: body.request_id,
        bank_snapshot: body.bank_snapshot, allocations: body.allocations, bank_fee: body.bank_fee, reason: body.reason, already_paid: body.already_paid === true } });
      if (r.error) return fail(r.error.message.replace(/^.*HUB_GUARD:\s*/, ''), 409);
      return Response.json(r.data);
    }
    const credits = await loadBillCredits(raw, eligible.map(x => x.id));
    if (credits.error) return fail(credits.error, 503);
    // A single RPC per eligible funding source; only the selected bank payment loads this detail.
    for (const f of funding) {
      const r = await raw.rpc('hub_party_transfer_state', { p_txn: f.id, p_except: null });
      if (r.error) throw new Error(r.error.message);
      f.state = r.data.status;
      f.unallocated = Math.max(0, Math.round((Number(r.data.held) - Number(r.data.reserved) - (promised.byFunding[f.id] || 0) / 100) * 100) / 100);
    }
    const paidByBill = new Map();
    for (const payment of pays) {
      if (!payment.voided) paidByBill.set(payment.bill_id, (paidByBill.get(payment.bill_id) || 0) + Number(payment.amount));
    }
    const safeBills = eligible.map(bill => {
      const credited = credits.byBill[bill.id] || 0;
      const remaining = Number(bill.total_amount) - (paidByBill.get(bill.id) || 0) - credited;
      return { ...bill, credited, open: Math.max(0, Math.round(remaining * 100) / 100), reserved: reserved.has(bill.id) };
    });
    const approvedLinks = current ? await raw.from('rtm_bank_payment_links').select('payment_id,created_payment').eq('reconciliation_id', current.id).is('reversed_at', null) : { data: [] };
    if (approvedLinks.error) throw new Error(approvedLinks.error.message);
    const evidence = (approvedLinks.data || []).map(l => {
      const payment = candidates.find(p => p.id === l.payment_id);
      const bill = payment && safeBills.find(b => b.id === payment.bill_id);
      return bill && payment ? { ...l, payment, bill, funding: fundsById.get(payment.bank_transaction_id) } : { payment_id: l.payment_id, unavailable: true };
    });
    return Response.json({ ok: true, marker: 'rtm-bank-reconciliation-v1', bank, snapshot, canManage, bills: safeBills, payments: candidates, funding: funding.sort((a,b) => (b.posted_date || b.date).localeCompare(a.posted_date || a.date)),
      current: current ? { id: current.id, created_at: current.created_at, reason: current.reason, bank_fee: current.bank_fee, evidence } : null,
      reversed_count: (history.data || []).filter(x => x.reversed_at).length });
  } catch (error) { return fail('Could not load or save RTM reconciliation: ' + error.message, 503); }
}

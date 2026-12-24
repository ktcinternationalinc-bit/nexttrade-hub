// v55.83-AIT — CUSTOMER MONEY IN & OUT (Max, 23 Dec 2026). READ ONLY: this route never writes.
//   POST { user_id, customer_id | null (= all customers), date_from, date_to }  with the sign-in token in Authorization.
// Who is calling comes from the verified token. The same gates as Customers overview: "AR: View Invoice Balances"; the history window;
// totals only with Managerial accounting insight, the grand total also with the totals switch. The bank's own words and the deposits that
// are on no invoice also need "Bank: View Transactions", and nothing of a private bank account is sent to somebody who may not see it.
// Anything that cannot be checked is not shown (never a wrong zero). SWC-safe: var + string concatenation only.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { assertPermission } from '../../../../lib/server-permissions';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { privateScope, isPrivateRow } from '../../../../lib/private-accounts-server';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { occupiedLines } from '../../../../lib/bank-line-exclusive';
import { US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';
import { customerMoney, allCustomersMoney, unmatchedDeposits, bankWords, HUB_MATCHING_SINCE } from '../../../../lib/customer-in-out';

var API_BUILD_MARKER = 'v55.83-AIT-customer-in-out';
var PAGE = 1000; var MAX_ROWS = 60000;
var LINE_COLS = 'id, account_id, wave_business_id, date, posted_date, amount, amount_abs, direction, name, merchant_name, classification, review_status, pending, transfer_group_id, account_type';
var ELSEWHERE = { 'a vendor credit refund': 1, 'cash taken to the bank': 1, 'money back from RTM / NextTrade': 1 };
function admin() { return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY); }
function bad(msg, status) { return NextResponse.json({ error: msg }, { status: status || 400 }); }
function isDay(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(Date.parse(s + 'T00:00:00Z')); }
function moveDay(s, n) { return new Date(Date.parse(s + 'T00:00:00Z') + n * 86400000).toISOString().substring(0, 10); }
async function fetchAll(buildQ) {
  var out = []; var from = 0;
  while (true) {
    var res = await buildQ().range(from, from + PAGE - 1);
    if (res.error) { throw new Error(res.error.message); }
    var rows = res.data || []; for (var i = 0; i < rows.length; i++) { out.push(rows[i]); }
    if (rows.length < PAGE) { return out; }
    from += PAGE; if (from >= MAX_ROWS) { throw new Error('too many rows to read at once'); }
  }
}
async function fetchIn(db, table, cols, key, ids) {
  var out = [];
  for (var i = 0; i < ids.length; i += 150) {
    var part = ids.slice(i, i + 150);
    out = out.concat(await fetchAll(function () { return db.from(table).select(cols).in(key, part).order('id', { ascending: true }); }));
  }
  return out;
}
async function may(db, userId, key, req) { var p = await assertPermission(db, userId, key, req); return !!(p && p.ok === true); }

export async function POST(req) {
  var db = admin();
  try {
    var body = await req.json();
    var who = await verifiedCaller(req, body, createClient);
    if (who.error) { return bad(who.error, who.status); }
    var userId = who.userId;
    var perm = await assertPermission(db, userId, 'ar.view_invoice_balances', req);
    if (!perm || perm.ok !== true) { return bad('This needs the "AR: View Invoice Balances" permission — grant it in Settings → Module Access.', 403); }
    if (body.date_from && !isDay(body.date_from)) { return bad('The start date is not a date.', 400); }
    if (body.date_to && !isDay(body.date_to)) { return bad('The end date is not a date.', 400); }
    if (body.date_from && body.date_to && body.date_from > body.date_to) { return bad('The start date is after the end date.', 400); }
    var vwin = await windowFloorFor(db, perm.ctx); if (vwin.error) { return bad(vwin.error, 503); }
    var insight = await may(db, userId, 'accounting.managerial_insight', req);
    var canTotals = await may(db, userId, 'accounting.view_totals', req);
    var canBank = await may(db, userId, 'bank_transactions.view', req);
    var priv = await privateScope(db, userId); if (priv.error) { return bad(priv.error, 503); }
    var one = body.customer_id ? String(body.customer_id) : null;

    var customers = await fetchAll(function () { return db.from('accounting_customers').select('id, company_name, contact_name, business_tag').order('id', { ascending: true }); });
    if (one && !customers.some(function (c) { return c.id === one; })) { return bad('That customer was not found.', 404); }
    var INV = 'id, invoice_number, release_number, accounting_customer_id, invoice_date, total_amount, wave_imported_paid, record_status, wave_status, currency, source, wave_invoice_id, wave_business_id, closed_reason, closed_amount, settled_at';
    // everybody's invoices, payments and credits, also for one customer: a deposit's money is given out once, over all the customers it
    // was written to (Codex 24 Dec 2026). Only that one customer's ledger is sent back.
    var invoices = await fetchAll(function () { return db.from('accounting_invoices').select(INV).order('id', { ascending: true }); });
    var payments = await fetchAll(function () { return db.from('accounting_invoice_payments').select('id, accounting_invoice_id, amount, payment_date, voided, sync_status, bank_transaction_id, created_at').order('id', { ascending: true }); });
    var credits = await fetchAll(function () { return db.from('customer_credits').select('id, accounting_customer_id, amount, status, source_transaction_id, created_at, wave_business_id').order('id', { ascending: true }); });

    // which bank lines this person may see: the payroll rule and the private accounts, for linked lines as well as for unmatched ones. When
    // the payroll rule cannot be read, every line counts as hidden.
    var bankDb = db; if (!(perm.ctx && perm.ctx.isSuperAdmin === true)) { var pay = await payrollBillScope(db, userId); bankDb = pay.error ? null : payrollFilteredDb(db, pay); }
    var ids = {}; payments.forEach(function (p) { if (p.bank_transaction_id) { ids[p.bank_transaction_id] = 1; } }); credits.forEach(function (c) { if (c.source_transaction_id) { ids[c.source_transaction_id] = 1; } });
    var maySee = {}; if (canBank && bankDb) { (await fetchIn(bankDb, 'bank_transactions', 'id', 'id', Object.keys(ids))).forEach(function (t) { maySee[t.id] = true; }); }
    var lines = {}; (await fetchIn(db, 'bank_transactions', LINE_COLS, 'id', Object.keys(ids))).forEach(function (t) {
      var hide = !maySee[t.id] || isPrivateRow(t, priv);
      lines[t.id] = { date: t.posted_date || t.date, amount: t.amount_abs === null || t.amount_abs === undefined ? Math.abs(Number(t.amount) || 0) : t.amount_abs, words: hide || (t.wave_business_id && t.wave_business_id !== US_WAVE_BUSINESS_ID) ? '' : bankWords(t), hidden: hide,
        direction: t.direction, pending: t.pending, review_status: t.review_status, wave_business_id: t.wave_business_id };
    });

    var input = { customers: customers, invoices: invoices, payments: payments, credits: credits, lines: lines, from: body.date_from || '', to: body.date_to || '', floor: vwin.floor || null, insight: insight, can_totals: canTotals, customer_id: one };
    var out = one ? { mode: 'one', one: customerMoney(input) } : { mode: 'all', all: allCustomersMoney(input) };

    // deposits on no invoice: its own read, so a problem here never hides the ledger, and never reads as "nothing waiting"
    out.unmatched = null; out.unmatched_note = '';
    if (!canBank) { out.unmatched_note = 'Deposits that are on no invoice yet are shown only to people with the "Bank: View Transactions" switch.'; }
    else {
      try {
        if (!bankDb) { throw new Error('the payroll rule could not be read'); }
        var lo = body.date_from || ''; if (vwin.floor && lo < vwin.floor) { lo = vwin.floor; } if (lo < HUB_MATCHING_SINCE) { lo = HUB_MATCHING_SINCE; }
        var bank = await fetchAll(function () {
          var q = bankDb.from('bank_transactions').select(LINE_COLS).eq('direction', 'in').eq('wave_business_id', US_WAVE_BUSINESS_ID).gte('date', moveDay(lo, -10));
          if (body.date_to) { q = q.lte('date', moveDay(body.date_to, 10)); } return q.order('id', { ascending: true });
        });
        bank = bank.filter(function (t) { return !isPrivateRow(t, priv); });
        var parked = await fetchAll(function () { return db.from('unapplied_deposits').select('id, bank_transaction_id, amount, status').order('id', { ascending: true }); });
        var ask = { bank: bank, payments: payments, credits: credits, parked: parked, splits: [], from: lo, to: body.date_to || '', floor: vwin.floor || null };
        var first = unmatchedDeposits(ask); var look = first.sure.concat(first.unsorted).map(function (x) { return x.id; });
        if (look.length) {
          ask.splits = await fetchIn(db, 'bank_transaction_splits', 'id, bank_transaction_id, split_amount, linked_type', 'bank_transaction_id', look);
          var occ = await occupiedLines(db, look); if (occ.error) { throw new Error(occ.error); }
          ask.taken = {}; Object.keys(occ.taken).forEach(function (id) { if (ELSEWHERE[occ.taken[id]]) { ask.taken[id] = true; } });
          first = unmatchedDeposits(ask);
        }
        first.sure.concat(first.unsorted).forEach(function (x) { delete x.id; }); // the number of a bank line stays on the server
        first.since = lo; out.unmatched = first;
        if (!insight || !canTotals) { first.sure_total = null; first.unsorted_total = null; } // totals of the whole company
      } catch (eU) { out.unmatched = null; out.unmatched_note = 'The deposits that are on no invoice yet could not be read just now. Try again in a minute.'; }
    }
    out.customers = customers.map(function (c) { return { id: c.id, name: String(c.company_name || c.contact_name || '').trim() || '(customer without a name)' }; });
    out.ok = true; out.api_build_marker = API_BUILD_MARKER;
    return NextResponse.json(out);
  } catch (e) { return bad('The report could not be loaded: ' + ((e && e.message) || 'unknown problem'), 500); }
}

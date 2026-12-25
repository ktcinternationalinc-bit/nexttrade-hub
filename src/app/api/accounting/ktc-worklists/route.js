// v55.83-AAI (Max, 27 Nov: "link them … do what's in the hub … we want to have one place categorized") — three KTC worklists from the
// Wave comparison, read-only here (every fix is made with the EXISTING match / categorise / verify actions):
//   unlinked_payment  — customer payments Wave applied to an invoice that the Hub has not (fully) linked (Wave side from public.ktc_wave_crosswalk)
//   category_diff     — bank lines whose Hub category differs from Wave's; done once the Hub category is confirmed (verified)
//   uncategorized_in  — KTC money-in bank lines with no category yet (Hub data only)
// Who: verified sign-in; "Accounting Access"; customer money only with "P&L: See sales & revenue"; private bank accounts and payroll
// lines left out as everywhere else; EVERY returned Hub record (bank line, invoice) is checked against the history window, not only
// the captured Wave date (Codex AAI-02); super admin: all-time. Fails closed. SWC-safe: var + concat.
// rev2 (Codex AAI-01): a payment row is "done" only when the non-void Hub payments from THAT bank line to THAT invoice add up to the
// Wave amount (isPaymentVoid = the canonical void/reversal test). Partly linked / over-linked / several invoices with the same number /
// no Wave amount stay OPEN with what is left. (Max, 3 Dec: "protect the logic we have from after June 1st and stuff like that") —
// transfer pairs, returned checks, RTM / Nextrade funding lines and company (Nextrade) lines are never offered a one-click category
// here: they open in Bank Review, where their own rules run. Duplicates are never listed.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { assertPermission } from '../../../../lib/server-permissions';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';
import { privateScope, dropPrivate } from '../../../../lib/private-accounts-server';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { revenueScope, REVENUE_REFUSAL } from '../../../../lib/revenue-visibility';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { isPaymentVoid } from '../../../../lib/payment-matching';
import { livePaidCents, withLivePaid } from '../../../../lib/invoice-paid-live'; // open = total less the live payments
import { guardOf, paymentState, STATE_TODO } from '../../../../lib/ktc-worklists';

export const dynamic = 'force-dynamic';
var LISTS = { unlinked_payment: 1, category_diff: 1, uncategorized_in: 1 };
var BT_COLS = 'id, date, amount_abs, direction, name, merchant_name, account_id, classification, category_verified, matched_invoice_id, review_status, category_status, pending, wave_business_id, transfer_group_id, third_party_payer, company_category';
var PAGE = 1000;
var MAX_ROWS = 20000; // uncategorized_in reads every page up to this; above it the answer says the list is not complete
function admin() { return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }); }
function fail(msg, st) { return NextResponse.json({ ok: false, error: msg }, { status: st || 400 }); }
function cents(n) { return Math.round((Number(n) || 0) * 100); }
function money(c) { return Math.round(c) / 100; }
function isDup(t) { return /dup/i.test(String(t.review_status || '')) || /dup/i.test(String(t.category_status || '')); }
function inWindow(d, floor) { return !floor || (!!d && String(d).substring(0, 10) >= floor); }
function chunk(a, n) { var out = []; for (var i = 0; i < a.length; i += n) { out.push(a.slice(i, i + n)); } return out; }
async function readIn(db, table, cols, col, ids) {
  var rows = []; var parts = chunk(ids, 200);
  for (var i = 0; i < parts.length; i++) { var r = await db.from(table).select(cols).in(col, parts[i]); if (r.error) { return { error: r.error.message }; } rows = rows.concat(r.data || []); }
  return { rows: rows };
}
export async function POST(req) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) { return fail('Server key missing.', 500); }
  var db = admin();
  try {
    var body = await req.json();
    var list = String(body.list || '');
    if (!LISTS[list]) { return fail('Unknown list.'); }
    var who = await verifiedCaller(req, body, createClient); if (who.error) { return fail(who.error, who.status || 401); }
    var userId = who.userId;
    var payZD = await payrollBillScope(db, userId); if (payZD.error) { return fail(payZD.error, payZD.status || 503); }
    db = payrollFilteredDb(db, payZD);
    var gA = await assertPermission(db, userId, 'accounting.view', req); if (!gA || gA.ok !== true) { return fail('This needs "Accounting Access" (P1).', 403); }
    var rev = await revenueScope(db, userId); if (rev.error) { return fail(rev.error, rev.status || 503); }
    if ((list === 'unlinked_payment' || list === 'uncategorized_in') && !rev.canSee) { return fail(REVENUE_REFUSAL, 403); }
    var win = await windowFloorFor(db, rev.ctx); if (win.error) { return fail(win.error, 503); }
    var floor = win.floor || null;
    var scope = await privateScope(db, userId);
    var items = [];
    var complete = true;

    if (list === 'uncategorized_in') {
      var all = [];
      for (var from = 0; from < MAX_ROWS; from += PAGE) {
        var q = db.from('bank_transactions').select(BT_COLS).eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('direction', 'in').order('date', { ascending: false }).order('id', { ascending: true });
        if (floor) { q = q.gte('date', floor); }
        var u = await q.range(from, from + PAGE - 1); if (u.error) { return fail(u.error.message, 503); }
        all = all.concat(u.data || []);
        if ((u.data || []).length < PAGE) { break; }
        if (from + PAGE >= MAX_ROWS) { complete = false; }
      }
      var cand = dropPrivate(all, scope).filter(function (t) {
        return inWindow(t.date, floor) && t.pending !== true && !isDup(t) && !(t.classification && String(t.classification).trim() !== '') && !t.matched_invoice_id;
      });
      // a deposit already placed on invoices (non-void customer payments) is not "uncategorized" — it is counted through those invoices
      var pay = cand.length ? await readIn(db, 'accounting_invoice_payments', 'bank_transaction_id, amount, voided, sync_status', 'bank_transaction_id', cand.map(function (t) { return t.id; })) : { rows: [] };
      if (pay.error) { return fail(pay.error, 503); }
      var paid = {}; pay.rows.forEach(function (p) { if (!isPaymentVoid(p)) { paid[p.bank_transaction_id] = 1; } });
      cand.forEach(function (t) {
        if (paid[t.id]) { return; }
        var g = guardOf(t);
        items.push({ key: 'uncategorized_in:' + t.id, type: 'uncategorized_in', bank_transaction_id: t.id, date: t.date, amount: Number(t.amount_abs || 0), open_amount: Number(t.amount_abs || 0), name: t.merchant_name || t.name || '',
          guarded: !!g, note: g || null, status: 'open', todo: g ? 'Open it in Bank Review to categorise it.' : 'Pick the category for this money that came in.' });
      });
    } else {
      var cw = await db.from('ktc_wave_crosswalk').select('id, list, bank_transaction_id, wave_date, amount, invoice_number, customer, wave_account, wave_category, hub_category_at_capture, note').eq('list', list).order('wave_date', { ascending: false });
      if (cw.error) { return fail(/does not exist|relation/i.test(cw.error.message) ? 'The Wave comparison table is not installed yet (sql/v55-83-AAI-ktc-wave-crosswalk.sql + its data load).' : cw.error.message, 503); }
      var cws = (cw.data || []).filter(function (c) { return inWindow(c.wave_date, floor); });
      var btIds = cws.map(function (c) { return c.bank_transaction_id; }).filter(Boolean);
      var bt = btIds.length ? await readIn(db, 'bank_transactions', BT_COLS, 'id', btIds) : { rows: [] }; if (bt.error) { return fail(bt.error, 503); }
      // Codex AAI-02: the Hub bank line's OWN date is checked too; an out-of-window line is left out entirely (never shown as Wave-only)
      var btById = {}; dropPrivate(bt.rows, scope).forEach(function (t) { if (t.wave_business_id === US_WAVE_BUSINESS_ID && inWindow(t.date, floor) && !isDup(t)) { btById[t.id] = t; } });
      if (list === 'category_diff') {
        cws.forEach(function (c) {
          var t = btById[c.bank_transaction_id]; if (!t) { return; } // not visible to this person (private / payroll / window), a duplicate, or not KTC
          if (t.direction === 'in' && !rev.canSee) { return; }
          var g = guardOf(t);
          items.push({ key: 'category_diff:' + t.id, type: 'category_diff', bank_transaction_id: t.id, date: t.date, amount: Number(t.amount_abs || 0), direction: t.direction, name: t.merchant_name || t.name || '',
            hub_category: t.classification || null, wave_category: c.wave_category || null, wave_account: c.wave_account || null, guarded: !!g, note: g || null,
            status: t.category_verified === true ? 'done' : 'open', todo: 'Hub says "' + (t.classification || 'none') + '", Wave said "' + (c.wave_account || '?') + '". Confirm the Hub category or change it.' });
        });
        items.forEach(function (i) { i.open_amount = i.status === 'open' ? i.amount : 0; });
      } else {
        var invNums = []; cws.forEach(function (c) { if (c.invoice_number && invNums.indexOf(c.invoice_number) < 0) { invNums.push(c.invoice_number); } });
        var inv = invNums.length ? await readIn(db, 'accounting_invoices', 'id, invoice_number, invoice_date, total_amount, wave_imported_paid, payment_status, record_status, wave_business_id', 'invoice_number', invNums) : { rows: [] }; if (inv.error) { return fail(inv.error, 503); }
        var invPays = inv.rows.length ? await readIn(db, 'accounting_invoice_payments', 'id, accounting_invoice_id, amount, voided, sync_status', 'accounting_invoice_id', inv.rows.map(function (v) { return v.id; })) : { rows: [] }; if (invPays.error) { return fail(invPays.error, 503); }
        inv = { rows: withLivePaid(inv.rows, livePaidCents(invPays.rows)) };
        // Codex AAI-02: an invoice is suggested only inside the history window (the rule invoice screens use: a dated invoice on/after the floor)
        var invByNum = {}; inv.rows.forEach(function (v) { if (v.wave_business_id === US_WAVE_BUSINESS_ID && v.record_status !== 'archived' && inWindow(v.invoice_date, floor)) { (invByNum[v.invoice_number] = invByNum[v.invoice_number] || []).push(v); } });
        var visIds = Object.keys(btById);
        var links = visIds.length ? await readIn(db, 'accounting_invoice_payments', 'bank_transaction_id, accounting_invoice_id, amount, voided, sync_status', 'bank_transaction_id', visIds) : { rows: [] }; if (links.error) { return fail(links.error, 503); }
        var paysOf = {}; links.rows.forEach(function (l) { (paysOf[l.bank_transaction_id] = paysOf[l.bank_transaction_id] || []).push(l); });
        cws.forEach(function (c) {
          var t = c.bank_transaction_id ? btById[c.bank_transaction_id] : null;
          if (c.bank_transaction_id && !t) { return; } // the bank line is not visible to this person (private / payroll / outside the window) or a duplicate
          var sugg = (invByNum[c.invoice_number] || []).map(function (v) { return { id: v.id, invoice_number: v.invoice_number, invoice_date: v.invoice_date, total: Number(v.total_amount || 0), balance_due: Number(v.balance_due || 0) }; });
          var s = paymentState(c.amount, t ? t.id : null, sugg, t ? paysOf[t.id] : []);
          var done = s.state === 'linked';
          items.push({ key: 'unlinked_payment:' + (t ? t.id : 'cw' + c.id) + ':' + (c.invoice_number || ''), type: 'unlinked_payment', bank_transaction_id: t ? t.id : null, date: t ? t.date : c.wave_date, amount: Number(c.amount || 0),
            applied: s.applied, remaining: s.remaining, state: s.state, open_amount: done ? 0 : s.remaining,
            name: t ? (t.merchant_name || t.name || '') : '', customer: c.customer || '', invoice_number: c.invoice_number || '', suggested: sugg,
            note: c.note || (sugg.length ? null : 'invoice ' + (c.invoice_number || '?') + ' is not in the Hub inside your history window'),
            status: done ? 'done' : 'open', todo: done ? 'Linked in the Hub for the full Wave amount.' : STATE_TODO[s.state](c, s) });
        });
      }
    }
    var open = items.filter(function (i) { return i.status === 'open'; });
    return NextResponse.json({ ok: true, list: list, floor: floor, complete: complete, counts: { open: open.length, done: items.length - open.length, open_amount: money(open.reduce(function (s, i) { return s + cents(i.open_amount); }, 0)) },
      items: open.concat(items.filter(function (i) { return i.status !== 'open'; })) });
  } catch (e) { return fail('The worklist could not be read safely.', 500); }
}

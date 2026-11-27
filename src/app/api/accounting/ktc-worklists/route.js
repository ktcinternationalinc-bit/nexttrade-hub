// v55.83-AAI (Max, 27 Nov: "link them … do what's in the hub … we want to have one place categorized") — three KTC worklists from the
// Wave comparison, read-only here (every fix is made with the EXISTING match / categorise / verify actions):
//   unlinked_payment  — customer payments Wave applied to an invoice that the Hub has not linked (Wave side from public.ktc_wave_crosswalk)
//   category_diff     — bank lines whose Hub category differs from Wave's; done once the Hub category is confirmed (verified)
//   uncategorized_in  — KTC money-in bank lines with no category yet (Hub data only)
// Who: verified sign-in; "Accounting Access"; customer money only with "P&L: See sales & revenue"; private bank accounts and payroll
// lines left out as everywhere else; dates clamped to the history window (super admin: all-time). Fails closed. SWC-safe: var + concat.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { assertPermission } from '../../../../lib/server-permissions';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';
import { privateScope, dropPrivate } from '../../../../lib/private-accounts-server';
import { payrollBillScope, payrollFilteredDb } from '../../../../lib/payroll-bills';
import { revenueScope, REVENUE_REFUSAL } from '../../../../lib/revenue-visibility';
import { windowFloorFor } from '../../../../lib/visibility-window-server';

export const dynamic = 'force-dynamic';
var LISTS = { unlinked_payment: 1, category_diff: 1, uncategorized_in: 1 };
var BT_COLS = 'id, date, amount_abs, direction, name, merchant_name, account_id, classification, category_verified, matched_invoice_id, review_status, category_status, pending, wave_business_id';
function admin() { return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }); }
function fail(msg, st) { return NextResponse.json({ ok: false, error: msg }, { status: st || 400 }); }
function isDup(t) { return /dup/i.test(String(t.review_status || '')) || /dup/i.test(String(t.category_status || '')); }
function inWindow(d, floor) { return !floor || (d && String(d) >= floor); }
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

    if (list === 'uncategorized_in') {
      var q = db.from('bank_transactions').select(BT_COLS).eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('direction', 'in').order('date', { ascending: false }).limit(2000);
      if (floor) { q = q.gte('date', floor); }
      var u = await q; if (u.error) { return fail(u.error.message, 503); }
      dropPrivate(u.data || [], scope).forEach(function (t) {
        if (t.pending === true || isDup(t) || (t.classification && String(t.classification).trim() !== '')) { return; }
        items.push({ key: 'uncategorized_in:' + t.id, type: 'uncategorized_in', bank_transaction_id: t.id, date: t.date, amount: Number(t.amount_abs || 0), name: t.merchant_name || t.name || '',
          status: 'open', todo: 'Pick the category for this money that came in.' });
      });
    } else {
      var cw = await db.from('ktc_wave_crosswalk').select('id, list, bank_transaction_id, wave_date, amount, invoice_number, customer, wave_account, wave_category, hub_category_at_capture, note').eq('list', list).order('wave_date', { ascending: false });
      if (cw.error) { return fail(/does not exist|relation/i.test(cw.error.message) ? 'The Wave comparison table is not installed yet (sql/v55-83-AAI-ktc-wave-crosswalk.sql + its data load).' : cw.error.message, 503); }
      var cws = (cw.data || []).filter(function (c) { return inWindow(c.wave_date, floor); });
      var btIds = cws.map(function (c) { return c.bank_transaction_id; }).filter(Boolean);
      var bt = btIds.length ? await readIn(db, 'bank_transactions', BT_COLS, 'id', btIds) : { rows: [] }; if (bt.error) { return fail(bt.error, 503); }
      var btById = {}; dropPrivate(bt.rows, scope).forEach(function (t) { if (t.wave_business_id === US_WAVE_BUSINESS_ID) { btById[t.id] = t; } });
      if (list === 'category_diff') {
        cws.forEach(function (c) {
          var t = btById[c.bank_transaction_id]; if (!t) { return; } // not visible to this person (private / payroll) or not KTC
          if (t.direction === 'in' && !rev.canSee) { return; }
          items.push({ key: 'category_diff:' + t.id, type: 'category_diff', bank_transaction_id: t.id, date: t.date, amount: Number(t.amount_abs || 0), direction: t.direction, name: t.merchant_name || t.name || '',
            hub_category: t.classification || null, wave_category: c.wave_category || null, wave_account: c.wave_account || null,
            status: t.category_verified === true ? 'done' : 'open', todo: 'Hub says "' + (t.classification || 'none') + '", Wave said "' + (c.wave_account || '?') + '". Confirm the Hub category or change it.' });
        });
      } else {
        var invNums = []; cws.forEach(function (c) { if (c.invoice_number && invNums.indexOf(c.invoice_number) < 0) { invNums.push(c.invoice_number); } });
        var inv = invNums.length ? await readIn(db, 'accounting_invoices', 'id, invoice_number, total_amount, balance_due, payment_status, record_status, wave_business_id', 'invoice_number', invNums) : { rows: [] }; if (inv.error) { return fail(inv.error, 503); }
        var invByNum = {}; inv.rows.forEach(function (v) { if (v.wave_business_id === US_WAVE_BUSINESS_ID && v.record_status !== 'archived') { (invByNum[v.invoice_number] = invByNum[v.invoice_number] || []).push(v); } });
        var links = btIds.length ? await readIn(db, 'accounting_invoice_payments', 'bank_transaction_id, accounting_invoice_id, amount, voided', 'bank_transaction_id', btIds) : { rows: [] }; if (links.error) { return fail(links.error, 503); }
        var linkedTo = {}; links.rows.forEach(function (l) { if (l.voided !== true) { (linkedTo[l.bank_transaction_id] = linkedTo[l.bank_transaction_id] || []).push(l.accounting_invoice_id); } });
        cws.forEach(function (c) {
          var t = c.bank_transaction_id ? btById[c.bank_transaction_id] : null;
          if (c.bank_transaction_id && !t) { return; } // the bank line is not visible to this person
          var sugg = (invByNum[c.invoice_number] || []).map(function (v) { return { id: v.id, invoice_number: v.invoice_number, total: Number(v.total_amount || 0), balance_due: Number(v.balance_due || 0) }; });
          var done = !!(t && sugg.some(function (v) { return (linkedTo[t.id] || []).indexOf(v.id) >= 0; }));
          items.push({ key: 'unlinked_payment:' + (t ? t.id : 'cw' + c.id) + ':' + (c.invoice_number || ''), type: 'unlinked_payment', bank_transaction_id: t ? t.id : null, date: t ? t.date : c.wave_date, amount: Number(c.amount || 0),
            name: t ? (t.merchant_name || t.name || '') : '', customer: c.customer || '', invoice_number: c.invoice_number || '', suggested: sugg,
            note: c.note || (sugg.length ? null : 'invoice ' + (c.invoice_number || '?') + ' is not in the Hub'),
            status: done ? 'done' : 'open', todo: t ? ('Link this payment to invoice ' + (c.invoice_number || '?') + ' in Bank Review.') : 'Wave has this payment but no single Hub bank line matched — find it in Bank Review.' });
        });
      }
    }
    var open = items.filter(function (i) { return i.status === 'open'; });
    return NextResponse.json({ ok: true, list: list, floor: floor, counts: { open: open.length, done: items.length - open.length, open_amount: Math.round(open.reduce(function (s, i) { return s + i.amount; }, 0) * 100) / 100 },
      items: open.concat(items.filter(function (i) { return i.status !== 'open'; })) });
  } catch (e) { return fail('The worklist could not be read safely.', 500); }
}

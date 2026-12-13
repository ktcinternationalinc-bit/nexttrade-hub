// v55.83-AHR — the Tax portal follows KTC transactions (see hub-follow.js for the rule). Server only. What KTC transactions holds is read
// once per request (the request's own database client is the key); the tie between Hub lines and tax-record lines is read only for the
// dates a report asks for (± 3 days), once per date range, and only where KTC transactions holds a deposit at all — a report of earlier
// dates reads nothing more. Every KTC Wave read of one request uses the same answer.
import { waveTotals, waveLines } from './tax-pack-server';
import { ktcFollowPairs } from './category-hub-server';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { hubPlacement, planFollow, applyFollowToLines, applyFollowToTotals, FOLLOW_LAST_DAY } from './hub-follow';

// Hub payment records on KTC bank lines start 16 Apr 2026 (the 9 Dec clean-up worked from them): read from 1 Apr, or earlier when an
// older deposit is ever matched (the earliest placed deposit − 10 days).
export var FOLLOW_FIRST_DAY = '2026-04-01';
var PAGE = 1000;
var memo = typeof WeakMap === 'function' ? new WeakMap() : null;
function addDays(d, k) { var t = Date.parse(String(d).substring(0, 10) + 'T00:00:00Z'); return isNaN(t) ? d : new Date(t + k * 86400000).toISOString().substring(0, 10); }
function chunks(list) { var out = []; for (var i = 0; i < list.length; i += 200) { out.push(list.slice(i, i + 200)); } return out; }
async function pageAll(mk) {
  var all = [];
  for (var p = 0; p < 50; p++) {
    var r = await mk().range(p * PAGE, p * PAGE + PAGE - 1);
    if (r.error) { return { error: r.error }; }
    all = all.concat(r.data || []); if ((r.data || []).length < PAGE) { return { rows: all }; }
  }
  return { error: { message: 'too many rows' } };
}

// everything KTC transactions holds against a bank deposit: invoice payments, open customer credits, open parked money
export async function readPlacements(db) {
  var pay = await pageAll(function () { return db.from('accounting_invoice_payments').select('id, bank_transaction_id, accounting_invoice_id, amount, voided, sync_status').not('bank_transaction_id', 'is', null).order('id', { ascending: true }); });
  if (pay.error) { return { error: pay.error }; }
  var cr = await pageAll(function () { return db.from('customer_credits').select('id, source_transaction_id, amount, status, accounting_customer_id').eq('status', 'open').not('source_transaction_id', 'is', null).order('id', { ascending: true }); });
  if (cr.error) { return { error: cr.error }; }
  var un = await pageAll(function () { return db.from('unapplied_deposits').select('id, bank_transaction_id, amount, status').eq('status', 'open').not('bank_transaction_id', 'is', null).order('id', { ascending: true }); });
  if (un.error) { return { error: un.error }; }
  var hubIds = {}; var invIds = {}; var custIds = {};
  pay.rows.forEach(function (p) { hubIds[p.bank_transaction_id] = true; if (p.accounting_invoice_id) { invIds[p.accounting_invoice_id] = true; } });
  cr.rows.forEach(function (c) { if (String(c.status || 'open') !== 'open') { return; } hubIds[c.source_transaction_id] = true; if (c.accounting_customer_id) { custIds[c.accounting_customer_id] = true; } });
  un.rows.forEach(function (u) { if (String(u.status || 'open') !== 'open') { return; } hubIds[u.bank_transaction_id] = true; });
  var inv = {}; var i, r, parts;
  parts = chunks(Object.keys(invIds));
  for (i = 0; i < parts.length; i++) {
    r = await db.from('accounting_invoices').select('id, invoice_number, wave_invoice_id, accounting_customer_id').in('id', parts[i]); if (r.error) { return { error: r.error }; }
    (r.data || []).forEach(function (x) { inv[x.id] = x; if (x.accounting_customer_id) { custIds[x.accounting_customer_id] = true; } });
  }
  var cust = {}; parts = chunks(Object.keys(custIds));
  for (i = 0; i < parts.length; i++) {
    r = await db.from('accounting_customers').select('id, company_name, contact_name').in('id', parts[i]); if (r.error) { return { error: r.error }; }
    (r.data || []).forEach(function (x) { cust[x.id] = x.company_name || x.contact_name || ''; });
  }
  var lines = {}; var minDay = null; parts = chunks(Object.keys(hubIds));
  for (i = 0; i < parts.length; i++) {
    r = await db.from('bank_transactions').select('id, date, posted_date, wave_business_id').in('id', parts[i]); if (r.error) { return { error: r.error }; }
    (r.data || []).forEach(function (x) { if (x.wave_business_id !== US_WAVE_BUSINESS_ID) { return; } lines[x.id] = x; var d = String(x.posted_date || x.date || '').substring(0, 10); if (d && (!minDay || d < minDay)) { minDay = d; } });
  }
  var byHub = {};
  function slot(id) { return byHub[id] || (byHub[id] = { payments: [], credits: [], parked: [] }); }
  pay.rows.forEach(function (p) { if (!lines[p.bank_transaction_id]) { return; } var iv = inv[p.accounting_invoice_id] || {};
    slot(p.bank_transaction_id).payments.push({ amount: p.amount, voided: p.voided, sync_status: p.sync_status, invoice: { number: iv.invoice_number || null, in_wave: !!iv.wave_invoice_id, party: cust[iv.accounting_customer_id] || null } }); });
  cr.rows.forEach(function (c) { if (!lines[c.source_transaction_id] || String(c.status || 'open') !== 'open') { return; } slot(c.source_transaction_id).credits.push({ amount: c.amount, party: cust[c.accounting_customer_id] || null }); });
  un.rows.forEach(function (u) { if (!lines[u.bank_transaction_id] || String(u.status || 'open') !== 'open') { return; } slot(u.bank_transaction_id).parked.push(u.amount); });
  return { byHub: byHub, minDay: minDay };
}

function firstDay(pl) { var lo = FOLLOW_FIRST_DAY; if (pl && pl.minDay && addDays(pl.minDay, -10) < lo) { lo = addDays(pl.minDay, -10); } return lo; }
async function computePlans(db, pl, wFrom, wTo) {
  var lo = firstDay(pl);
  var pr = await ktcFollowPairs(db, wFrom, wTo); if (pr.error) { return { error: pr.error }; }
  var plans = []; var over = [];
  (pr.pairs || []).forEach(function (p) {
    if (!p || !p.hub || p.hub.direction !== 'in' || !p.wave || !p.wave.wave_transaction_id) { return; }
    var txn = pr.byTxn[p.wave.wave_transaction_id] || [p.wave];
    var h = pl.byHub[String(p.hub.id)] || { payments: [], credits: [], parked: [] };
    var plan = planFollow(txn, hubPlacement(p.hub, h.payments, h.credits, h.parked));
    if (!plan) { return; }
    if (plan.skip === 'over') { over.push(plan); return; }
    plans.push(plan);
  });
  return { plans: plans, over: over, from: lo };
}
function caught(p) { return p.catch(function (e) { return { error: e }; }); }
function slotOf(db) { if (!memo) { return { pl: null, win: {} }; } if (!memo.has(db)) { memo.set(db, { pl: null, win: {} }); } return memo.get(db); }
// → { plans, over, from } | { error } for the deposits dated from..to — what KTC transactions holds once per request, the tie once per range
export async function followPlans(db, from, to) {
  var s = slotOf(db);
  if (!s.pl) { s.pl = caught(readPlacements(db)); }
  var pl = await s.pl; if (pl.error) { return { error: pl.error }; }
  var lo = firstDay(pl);
  var wFrom = from && addDays(from, -3) > lo ? addDays(from, -3) : lo; var wTo = to && addDays(to, 3) < FOLLOW_LAST_DAY ? addDays(to, 3) : FOLLOW_LAST_DAY;
  if (!Object.keys(pl.byHub).length || wFrom > wTo) { return { plans: [], over: [], from: lo }; } // nothing held, or no dates in reach: nothing to read
  var key = wFrom + '|' + wTo;
  if (!s.win[key]) { s.win[key] = caught(computePlans(db, pl, wFrom, wTo)); }
  return s.win[key];
}
function inDates(plans, from, to) { return (plans || []).filter(function (p) { return p.posted_date >= from && p.posted_date <= to; }); }

// The KTC Wave reads the Tax portal uses: the tax record with each customer deposit split the way KTC transactions holds it.
// If KTC transactions cannot be read, the tax record is returned as saved and followNote says so (nothing is guessed).
export async function waveTotalsFollow(db, from, to) {
  var t = await waveTotals(db, from, to); if (t.error || from > FOLLOW_LAST_DAY) { return t; }
  var f = await followPlans(db, from, to); if (f.error) { return t; }
  var plans = inDates(f.plans, from, to); if (!plans.length) { return t; }
  return { rows: applyFollowToTotals(t.rows, plans), followed: plans.length };
}
export async function waveLinesFollow(db, from, to) {
  var l = await waveLines(db, from, to); if (l.error || from > FOLLOW_LAST_DAY) { return l; }
  var f = await followPlans(db, from, to); if (f.error) { return l; }
  var plans = inDates(f.plans, from, to); if (!plans.length) { return l; }
  return { rows: applyFollowToLines(l.rows, plans), complete: l.complete, followed: plans.length };
}
// A note for the screen when this request read the split: it could not be read, or some deposits were not split (more payments and
// credits than their money). null = nothing to say.
function usd(minor) { return '$' + (minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
export async function followNote(db, from, to) {
  if (!memo || !memo.has(db) || !from || !to || from > FOLLOW_LAST_DAY) { return null; } // only when this request read the split
  var f = await followPlans(db, from, to);
  if (f.error) { return 'KTC transactions could not be read just now, so customer deposits show as the tax record saved them (not split the way KTC transactions has them). Open it again in a moment.'; }
  var over = (f.over || []).filter(function (p) { return !from || (p.posted_date >= from && p.posted_date <= to); });
  if (!over.length) { return null; }
  return over.length + ' customer deposit(s) have more invoice payments and credits in KTC transactions than the money itself, so they are shown as the tax record saved them until that is fixed: ' +
    over.map(function (p) { return p.posted_date + ' ' + usd(p.amount_minor) + ' (over by ' + usd(p.over_minor) + ')'; }).join('; ') + '.';
}
// for Tax portal → Transactions: { hub id: plan } of the dates asked
export async function followByHub(db, from, to) {
  if (from > FOLLOW_LAST_DAY) { return {}; }
  var f = await followPlans(db, from, to); if (f.error) { return { error: f.error }; }
  var out = {}; inDates(f.plans, from, to).forEach(function (p) { if (p.hub_id) { out[p.hub_id] = p; } });
  return out;
}

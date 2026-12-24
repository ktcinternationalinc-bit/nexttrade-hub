// v55.83-AIT — CUSTOMER MONEY IN & OUT (Max, 23 Dec 2026: "all the payments, no matter what shipments going to per customer ... what he's
// paid this week, just a general ledger of the ins and outs. He was invoiced something and then he put in this amount").
//   one customer   every invoice and every bank deposit of the period on its own line, the balance before, after each line and at the end
//   all customers  who was invoiced and who paid in the period
//   not matched    money that came in and is on no invoice yet, so it is on no customer's ledger
// PURE: no database, no clock. Whole cents. Server-safe and client-safe (var + concatenation).
//
// THE RULES
//  • One deposit = one line, on the day the bank has it, whatever invoices it paid (they are listed under it). The part kept as an open
//    customer credit is money the customer really sent, so it is in that line too.
//  • A deposit never gives more money than the bank received. When payments + credits add up to more, the payments come first (the oldest
//    written first), then the credits of the customer whose invoices it paid; the rest has no money behind it: it is shown as a warning
//    and counted nowhere. The same for a line that is pending, a duplicate, money out, or another company's.
//  • Balance = invoiced − paid − closed − settled. Below zero = we hold money for the customer. It is the same total as
//    "still owed" − "credit we hold" − "overpaid" on Customers overview (checked in the test).
//  • Money kept in Wave before the Hub has no date. It counts on the invoice's own date, on its own line that says so, and never as
//    "paid in the period".
//  • Somebody limited to a history window gets nothing dated before it, and no balance (it would give the older part away).
//  • USA side, dollars only. Egypt and other currencies are never added in; they are only counted apart.
import { isInvoiceSettled } from './invoice-settled';
import { isArEligible, arCurrencyOf } from './ar-eligibility';
import { isPaymentVoid } from './payment-matching';
import { businessOfInvoice, US_WAVE_BUSINESS_ID } from './business-of';
import { isInvoiceClosed, wavePaidWithoutClosed } from './invoice-closed';

export var HUB_MATCHING_SINCE = '2026-06-01'; // before this day deposits were matched in Wave, so "not matched here" says nothing
var NOBODY = 'none';

function cents(x) { return Math.round((Number(x) || 0) * 100); }
function day(s) { var t = String(s || '').substring(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : ''; }
function dayNo(s) { return Math.round(Date.parse(s + 'T00:00:00Z') / 86400000); }
function fromNo(n) { return new Date(n * 86400000).toISOString().substring(0, 10); }
function open(status) { return !status || status === 'open'; }

// ── the periods (weeks run Monday to Sunday) ──
export var PERIODS = [['week', 'This week'], ['lastweek', 'Last week'], ['month', 'This month'], ['lastmonth', 'Last month'], ['year', 'This year'], ['custom', 'Custom dates']];
export function periodDates(key, today) {
  var t = day(today); if (!t) { return null; }
  var n = dayNo(t); var monday = n - ((n + 3) % 7); // day 0 (1 Jan 1970) was a Thursday
  if (key === 'week') { return { from: fromNo(monday), to: fromNo(monday + 6) }; }
  if (key === 'lastweek') { return { from: fromNo(monday - 7), to: fromNo(monday - 1) }; }
  var y = Number(t.substring(0, 4)); var m = Number(t.substring(5, 7)); // 1..12
  function first(yy, mm) { return new Date(Date.UTC(yy, mm - 1, 1)).toISOString().substring(0, 10); }
  if (key === 'month') { return { from: first(y, m), to: fromNo(dayNo(first(y, m + 1)) - 1) }; }
  if (key === 'lastmonth') { return { from: first(y, m - 1), to: fromNo(dayNo(first(y, m)) - 1) }; }
  if (key === 'year') { return { from: y + '-01-01', to: y + '-12-31' }; }
  return null; // custom: the dates the person typed
}

// the bank's own words, short, with long numbers cut to their last 4 digits
export function bankWords(line) {
  var s = String((line && (line.merchant_name || line.name)) || '').replace(/\s+/g, ' ').trim();
  s = s.replace(/\d[\d-]{4,}\d/g, function (x) { var d = x.replace(/-/g, ''); return '…' + d.substring(d.length - 4); });
  return s.length > 70 ? s.substring(0, 69) + '…' : s;
}

function notOurs(t) { return !!(t && t.wave_business_id && t.wave_business_id !== US_WAVE_BUSINESS_ID); }
// why the money of this bank line cannot be counted, or '' when it can
export function lineProblem(t) {
  if (!t) { return 'is no longer in the bank list'; }
  if (notOurs(t)) { return 'belongs to another company'; }
  if (t.direction && t.direction !== 'in') { return 'is money that went out'; }
  if (String(t.review_status || '') === 'duplicate') { return 'is marked as a duplicate'; }
  if (t.pending === true) { return 'is not final at the bank yet'; }
  return '';
}

// Every event of every customer of the USA side, oldest first. ALWAYS give it everybody's invoices, payments and credits, also when only
// one customer is shown: a deposit's money is given out once, over all the customers it was written to (Codex 24 Dec 2026).
//   o.invoices, o.payments, o.credits (all statuses are looked at here), o.customers
//   o.lines  { bank line id: { date, amount, words, hidden, direction, pending, review_status, wave_business_id } }
//            hidden = this person may not see that bank line: no words, no deposit total, and no amount that would tell it
//   o.floor  the first day this person may see, or null. The same rules as Customers overview: a payment dated before it (or with no
//            date) is in no figure, an invoice from before it is never named, and nothing is worked out from what is hidden.
export function moneyEvents(o) {
  var floor = day(o.floor); var lines = o.lines || {};
  var tag = {}; (o.customers || []).forEach(function (c) { tag[c.id] = c.business_tag || null; });
  var inv = {}; var by = {}; var other = {}; var paidOn = {}; var hiddenPay = {}; // paidOn, hiddenPay = by invoice id
  function cust(id) { var k = id || NOBODY; return by[k] || (by[k] = []); }
  function seen(d) { return !floor || (!!d && d >= floor); }

  (o.invoices || []).forEach(function (i) {
    if (!isArEligible(i) || businessOfInvoice(i, tag) !== 'US') { return; }
    var k = i.accounting_customer_id || NOBODY;
    if (arCurrencyOf(i) !== 'USD') { if (seen(day(i.invoice_date))) { (other[k] || (other[k] = [])).push(day(i.invoice_date)); } return; }
    inv[i.id] = i;
  });

  // what sits on each bank line, over every customer
  var onLine = {}; var noLine = [];
  function piece(lineId) { return onLine[lineId] || (onLine[lineId] = { pays: [], credits: [] }); }
  (o.payments || []).forEach(function (p) {
    if (isPaymentVoid(p)) { return; }
    var id = p.accounting_invoice_id; paidOn[id] = (paidOn[id] || 0) + cents(p.amount); if (!seen(day(p.payment_date))) { hiddenPay[id] = true; }
    if (p.bank_transaction_id) { piece(p.bank_transaction_id).pays.push(p); } else { noLine.push({ pay: p }); }
  });
  (o.credits || []).forEach(function (c) {
    if (!open(c.status) || (c.wave_business_id && c.wave_business_id !== US_WAVE_BUSINESS_ID) || !(cents(c.amount) > 0)) { return; }
    if (c.source_transaction_id) { piece(c.source_transaction_id).credits.push(c); } else { noLine.push({ credit: c }); }
  });

  Object.keys(inv).forEach(function (id) {
    var i = inv[id]; var d = day(i.invoice_date); if (!seen(d)) { return; } // older than this person may see: not named anywhere, not even by a settlement of today
    var E = cust(i.accounting_customer_id); var base = { invoice_id: i.id, number: i.invoice_number || '', release: i.release_number || '' };
    E.push(Object.assign({ kind: 'invoice', date: d, out: cents(i.total_amount), in: 0 }, base));
    if (floor && hiddenPay[id]) { return; } // has a payment this person may not see: what is paid or left on it is not told
    var wave = cents(wavePaidWithoutClosed(i)); var shut = cents(i.wave_imported_paid) - wave;
    if (wave) { E.push(Object.assign({ kind: 'wave', date: d, out: 0, in: wave }, base)); }
    if (shut > 0) { E.push(Object.assign({ kind: 'closed', date: d, out: 0, in: shut }, base)); }
    var left = cents(i.total_amount) - cents(i.wave_imported_paid) - (paidOn[id] || 0); var sd = day(i.settled_at);
    if (left > 0 && isInvoiceSettled(i) && seen(sd)) { E.push(Object.assign({ kind: 'settled', date: sd, out: 0, in: left }, base)); }
  });

  function named(i, a) { var ok = seen(day(i.invoice_date)); return { invoice_id: ok ? i.id : null, number: ok ? (i.invoice_number || '') : '', older: !ok, cents: a }; }
  function first(a, b) { return String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.id || '').localeCompare(String(b.id || '')); }
  Object.keys(onLine).forEach(function (lineId) {
    var L = onLine[lineId]; var bank = lines[lineId]; var why = lineProblem(bank); var shares = {}; var payer = {};
    function share(k) { return shares[k] || (shares[k] = { pieces: [], credit: 0, no_money: 0, in: 0 }); }
    var room = why ? 0 : cents(bank.amount); // what the bank really received; it is given out once, the oldest written first, payments before credits
    function take(a) { var real = why ? 0 : a < 0 ? a : Math.max(0, Math.min(a, room)); room -= real; return real; }
    L.pays.slice().sort(function (a, b) { return (cents(a.amount) < 0 ? 0 : 1) - (cents(b.amount) < 0 ? 0 : 1) || first(a, b); }).forEach(function (p) {
      var a = cents(p.amount); var real = take(a); var i = inv[p.accounting_invoice_id]; if (!i) { return; } // another side, another currency or a void invoice: it used its part of the money
      var k = i.accounting_customer_id || NOBODY; payer[k] = true; if (!seen(day(p.payment_date))) { return; }
      var S = share(k); S.in += real; S.no_money += a - real; S.pieces.push(named(i, real));
    });
    L.credits.slice().sort(function (a, b) { return (payer[b.accounting_customer_id] ? 1 : 0) - (payer[a.accounting_customer_id] ? 1 : 0) || first(a, b); }).forEach(function (c) {
      var a = cents(c.amount); var real = take(a); if (floor && !seen(day(c.created_at))) { return; }
      var S = share(c.accounting_customer_id || NOBODY); S.credit += real; S.in += real; S.no_money += a - real;
    });
    var foreign = notOurs(bank); // another company's bank line: only that something is wrong is told, nothing of the line itself
    var d = day(bank && !foreign && bank.date) || day((L.pays[0] || {}).payment_date) || day((L.credits[0] || {}).created_at);
    if (!seen(d)) { return; }
    var hidden = !!(bank && bank.hidden); var total = hidden || why ? null : cents(bank.amount);
    Object.keys(shares).forEach(function (k) {
      var S = shares[k]; if (!S.in && !S.no_money && !S.pieces.length) { return; }
      S.pieces.sort(function (a, b) { return a.number < b.number ? -1 : 1; });
      var e = { kind: 'deposit', date: d, out: 0, in: S.in, line: lineId, words: hidden || foreign || !bank ? '' : (bank.words || ''), pieces: S.pieces, credit: S.credit, no_money: S.no_money, problem: why, check: false,
        deposit_total: total, elsewhere: total === null ? null : Math.max(0, total - S.in) };
      if (hidden && S.no_money) { e.in = 0; e.credit = 0; e.no_money = 0; e.problem = ''; e.check = true; e.pieces = S.pieces.map(function (x) { return Object.assign({}, x, { cents: 0 }); }); } // the cut would tell how big the hidden deposit is
      cust(k === NOBODY ? null : k).push(e);
    });
  });
  noLine.forEach(function (x) { // none on live today: money written down without a bank line
    var i = x.pay ? inv[x.pay.accounting_invoice_id] : null; if (x.pay && !i) { return; }
    var d = day(x.pay ? x.pay.payment_date : x.credit.created_at); if (!d || !seen(d)) { return; }
    var a = cents(x.pay ? x.pay.amount : x.credit.amount);
    cust(x.pay ? i.accounting_customer_id : x.credit.accounting_customer_id).push({ kind: 'deposit', date: d, out: 0, in: a, line: null, words: '', pieces: x.pay ? [named(i, a)] : [], credit: x.pay ? 0 : a, no_money: 0, problem: '', check: false, deposit_total: null, elsewhere: null });
  });

  var RANK = { invoice: 0, wave: 1, closed: 2, deposit: 3, settled: 4 };
  Object.keys(by).forEach(function (k) {
    by[k].sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (RANK[a.kind] - RANK[b.kind]) || String(a.number || a.line || '').localeCompare(String(b.number || b.line || '')); });
  });
  return { by: by, other: other };
}

function sums(events, from, to) {
  var s = { opening: 0, invoiced: 0, invoices: 0, paid: 0, deposits: 0, last_paid: null, wave: 0, closed: 0, settled: 0, no_money: 0, to_check: 0, lines: [] };
  events.forEach(function (e) {
    if (to && e.date > to) { return; }
    if (from && e.date < from) { s.opening += e.out - e.in; return; }
    s.lines.push(e); s.invoiced += e.out;
    if (e.kind === 'invoice') { s.invoices += 1; }
    if (e.kind === 'deposit') { s.paid += e.in; s.no_money += e.no_money; if (e.no_money || e.check) { s.to_check += 1; } if (e.in) { s.deposits += 1; s.last_paid = e.date; } }
    if (e.kind === 'wave') { s.wave += e.in; } if (e.kind === 'closed') { s.closed += e.in; } if (e.kind === 'settled') { s.settled += e.in; }
  });
  s.closing = s.opening + s.invoiced - s.paid - s.wave - s.closed - s.settled;
  return s;
}
function nameOf(c) { return c ? String(c.company_name || c.contact_name || '').trim() || '(customer without a name)' : '(no customer on the invoice)'; }
function clampFrom(from, floor) { return floor && (!from || from < floor) ? floor : from; }

// ONE CUSTOMER. o.customer_id, o.from, o.to (either may be empty). insight: false → no totals and no balances (Max 9 Dec), lines stay.
export function customerMoney(o) {
  var floor = day(o.floor); var from = clampFrom(day(o.from), floor); var to = day(o.to); var ev = moneyEvents(o);
  var c = (o.customers || []).filter(function (x) { return x.id === o.customer_id; })[0] || null;
  var s = sums(ev.by[o.customer_id] || [], from, to);
  var bal = !floor && o.insight === true; var run = s.opening;
  var lines = s.lines.map(function (e) {
    run += e.out - e.in; var x = Object.assign({}, e, { out: e.out / 100, in: e.in / 100, balance: bal ? run / 100 : null }); delete x.line; // the number of a bank line stays on the server
    if (e.kind === 'deposit') {
      x.pieces = e.pieces.map(function (p) { return { invoice_id: p.invoice_id, number: p.number, older: p.older, amount: p.cents / 100 }; });
      x.credit = e.credit / 100; x.no_money = e.no_money / 100; x.deposit_total = e.deposit_total === null ? null : e.deposit_total / 100; x.elsewhere = e.elsewhere === null ? null : e.elsewhere / 100;
    }
    return x;
  });
  function tot(v) { return o.insight === true ? v / 100 : null; }
  return { customer_id: o.customer_id, name: nameOf(c), from: from || null, to: to || null, floor: floor || null, restricted: o.insight !== true, lines: lines,
    opening: bal ? s.opening / 100 : null, closing: bal ? s.closing / 100 : null, invoiced: tot(s.invoiced), invoices: s.invoices, paid: tot(s.paid), deposits: s.deposits,
    wave: tot(s.wave), closed: tot(s.closed), settled: tot(s.settled), no_money: s.no_money / 100, to_check: s.to_check,
    other_currency_invoices: (ev.other[o.customer_id] || []).filter(function (d) { return (!from || (d && d >= from)) && (!to || !d || d <= to); }).length };
}

// ALL CUSTOMERS with something in the period, who paid most first. can_totals: false → no grand total.
export function allCustomersMoney(o) {
  var floor = day(o.floor); var from = clampFrom(day(o.from), floor); var to = day(o.to); var ev = moneyEvents(o); var byId = {};
  (o.customers || []).forEach(function (c) { byId[c.id] = c; });
  var ok = o.insight === true; var bal = ok && !floor; var inBank = {}; var g = { customers: 0, paying: 0, invoices: 0, invoiced: 0, paid: 0, deposits: 0, wave: 0 };
  var rows = Object.keys(ev.by).map(function (k) {
    var s = sums(ev.by[k], from, to); if (!s.lines.length) { return null; }
    g.customers += 1; g.paying += s.paid > 0 ? 1 : 0; g.invoices += s.invoices; g.invoiced += s.invoiced; g.paid += s.paid; g.wave += s.wave;
    s.lines.forEach(function (e, n) { if (e.kind === 'deposit' && e.in) { inBank[e.line || k + ':' + n] = true; } }); // one bank deposit counts once, also when it is split over customers
    return { customer_id: k === NOBODY ? null : k, name: nameOf(byId[k]), sort: s.paid, sort2: s.invoiced, invoices: s.invoices, deposits: s.deposits, last_paid: s.last_paid,
      invoiced: ok ? s.invoiced / 100 : null, paid: ok ? s.paid / 100 : null, wave: ok ? s.wave / 100 : null, balance: bal ? s.closing / 100 : null, to_check: s.to_check };
  }).filter(Boolean).sort(function (a, b) { return ok ? (b.sort - a.sort || b.sort2 - a.sort2 || (a.name < b.name ? -1 : 1)) : (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1); });
  rows.forEach(function (r) { delete r.sort; delete r.sort2; }); // the order of a restricted list must not tell who paid most
  var totals = ok && o.can_totals === true ? { customers: g.customers, paying: g.paying, invoices: g.invoices, deposits: Object.keys(inBank).length, invoiced: g.invoiced / 100, paid: g.paid / 100, wave: g.wave / 100 } : null;
  return { from: from || null, to: to || null, floor: floor || null, restricted: !ok, rows: rows, totals: totals };
}

// MONEY THAT CAME IN AND IS ON NO INVOICE YET. o.bank = money-in lines of the KTC USA bank accounts this person may see.
//   sure    the line is marked "customer payment", or a part of it is parked, or a part of it is on an invoice or kept as a credit
//           (a part put on something else, a bill for example, says nothing about the rest)
//   unsorted nobody said yet what it is; it may not be from a customer
// Left out: card accounts, transfers, pending and duplicate lines, lines taken for something else (o.taken), days before 1 June 2026.
export function unmatchedDeposits(o) {
  var from = clampFrom(day(o.from), day(o.floor)); var to = day(o.to); var used = {}; var parked = {}; var tied = {}; var sure = []; var unsorted = []; var before = 0;
  function add(m, id, a) { if (id) { m[id] = (m[id] || 0) + a; } }
  (o.payments || []).forEach(function (p) { if (!isPaymentVoid(p)) { add(used, p.bank_transaction_id, cents(p.amount)); tied[p.bank_transaction_id] = true; } });
  (o.credits || []).forEach(function (c) { if (open(c.status)) { add(used, c.source_transaction_id, cents(c.amount)); tied[c.source_transaction_id] = true; } });
  (o.splits || []).forEach(function (s) { if (String(s.linked_type || '') !== 'invoice') { add(used, s.bank_transaction_id, cents(s.split_amount)); } });
  (o.parked || []).forEach(function (u) { if (open(u.status)) { add(parked, u.bank_transaction_id, cents(u.amount)); } });
  (o.bank || []).forEach(function (t) {
    var d = day(t.posted_date || t.date); var st = String(t.review_status || '');
    if (!d || (from && d < from) || (to && d > to) || t.direction !== 'in' || t.wave_business_id !== US_WAVE_BUSINESS_ID || t.account_type === 'credit') { return; }
    if (t.pending === true || st === 'duplicate' || t.transfer_group_id || (o.taken && o.taken[t.id])) { return; }
    var whole = cents(t.amount_abs === null || t.amount_abs === undefined ? Math.abs(Number(t.amount) || 0) : t.amount_abs); var left = whole - (used[t.id] || 0); if (!(left > 0)) { return; }
    var kind = t.classification === 'customer_payment' || tied[t.id] || parked[t.id] ? 'sure' : (!t.classification ? 'unsorted' : ''); if (!kind) { return; }
    if (d < HUB_MATCHING_SINCE) { before += 1; return; }
    (kind === 'sure' ? sure : unsorted).push({ id: t.id, date: d, left: left / 100, amount: whole / 100, words: bankWords(t) });
  });
  function newest(a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : b.left - a.left; }
  function total(a) { var c = 0; a.forEach(function (x) { c += cents(x.left); }); return c / 100; }
  return { sure: sure.sort(newest), sure_total: total(sure), unsorted: unsorted.sort(newest), unsorted_total: total(unsorted), before_june: before };
}

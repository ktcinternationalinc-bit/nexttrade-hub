// Who paid the extra? (Max, 24 Dec 2026: "If it's overcharged, was this overcharge given to the customer, or did we eat this charge?
// All this stuff should be documented somewhere.")
// The extra = an outbound trucking / shipping bill above its estimate. The person answers: charged to the customer (which invoice, how
// much) or KTC paid it, with a note. PURE: no reads, no writes, no "use client", so the screens and the server use the same rules.
// It never changes a bill, a price, a payment or a profit figure.
import { whoPaysMoney } from './invoice-who-pays';

export var EXTRA_TYPES = ['shipping', 'trucking'];
// The order of trust the Hub already uses for shipping costs (the yellow box compares with the same figure): the price written on the
// customer invoice, then the warehouse quote, then the estimate typed in the Hub.
export var ESTIMATE_LABEL = { invoice: 'Price on the invoice', warehouse: 'Warehouse estimate', hub: 'Hub estimate' };
var OLD_SOURCES = [['Nextrade Warehouse estimate', 'warehouse'], ['Hub estimate', 'hub']];
export var NOTE_MIN = 3;
export var NOTE_MAX = 500;

function text(v) { return v == null ? '' : String(v).trim(); }
// dollars (number or "1,250.00") → whole cents; null when it is not a plain positive-or-zero amount
export function toCents(v) {
  var n = whoPaysMoney(v);
  if (n === null || isNaN(n)) { return null; }
  var c = Math.round(n * 100);
  return Number.isSafeInteger(c) ? c : null;
}
export function centsText(c) {
  if (c == null) { return '—'; }
  return '$' + (Number(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// both = the estimate of the shipping and the trucking together, for a bill that covers the two
export function estimateLabel(e) { return ESTIMATE_LABEL[e.source] + (e.both ? ', shipping and trucking' : ''); }
function named(e) { return e && ESTIMATE_LABEL[e.source] && Number.isSafeInteger(e.cents) && e.cents >= 0 ? Object.assign({ cents: e.cents, source: e.source }, e.both ? { both: true } : {}) : null; }
// The estimate a saved check compared this bill with. A check saved since this build names it (shipment_estimate); an older one is read
// from the two figures it kept (a quote of 0 is a quote nobody made, as in the yellow box). Combined "shipping + trucking" estimates
// never count for one bill.
export function estimateOf(check) {
  var c = check || {};
  var kept = named(c.shipment_estimate); if (kept) { return kept; }
  var list = Array.isArray(c.shipment_comparisons) ? c.shipment_comparisons : [];
  for (var i = 0; i < OLD_SOURCES.length; i++) {
    var hit = list.filter(function (x) { return x && x.source === OLD_SOURCES[i][0]; })[0];
    var cents = hit ? toCents(hit.expected) : null;
    if (cents) { return { cents: cents, source: OLD_SOURCES[i][1] }; }
  }
  return null;
}
// The estimate of one bill. An older check never kept the price on the customer's invoice: the server looks it up and sends it beside the
// check (invoice_estimate, never stored on the bill). estimate_unread = it could not be looked up, so no extra is worked out or asked.
export function namesEstimate(bill) { return !!named(bill && bill.price_check && bill.price_check.shipment_estimate); }
// both_estimate = the server found that this one bill covers the shipping AND the trucking of its order: it is measured from both together.
// order_estimate (v55.83-AMH) = what the order page expects for this validated bill today. It always comes first: the order and the bill may never
// say two different amounts. The checks saved before 5 Dec 2026 hold no expected amount at all.
export function estimateFor(bill) {
  var b = bill || {};
  return named(b.order_estimate) || named(b.both_estimate) || (!namesEstimate(b) && named(b.invoice_estimate)) || estimateOf(b.price_check);
}
// can this bill have an extra at all: an active outbound trucking or shipping bill in US dollars. full_cents = it came from an account statement
// and holds only the unpaid rest of a bigger bill: a rest is never compared with the estimate.
export function canHaveExtra(b) {
  return !!b && !b.full_cents && (!b.record_status || b.record_status === 'active') && EXTRA_TYPES.indexOf(b.bill_type) >= 0 && b.shipment_direction === 'outbound' && (!b.currency || b.currency === 'USD');
}

// → { billCents, estimateCents, source, extraCents } for a bill above its estimate, else null.
export function billExtra(bill) {
  var b = bill || {};
  if (!canHaveExtra(b) || b.estimate_unread) { return null; }
  var billCents = toCents(b.total_amount); var est = estimateFor(b);
  if (!billCents || !est || billCents <= est.cents) { return null; }
  return { billCents: billCents, estimateCents: est.cents, source: est.source, extraCents: billCents - est.cents };
}

// A row of the Bills list after its price check ran again: the extra is worked out again, and an answer stays only on the same figures.
export function afterCheck(row) {
  var b = Object.assign({}, row, { order_estimate: undefined, invoice_estimate: undefined, both_estimate: undefined, estimate_unread: undefined }); var was = b.extra; var x = billExtra(b);
  if (x) { x.answer = was && was.answer && was.billCents === x.billCents && was.estimateCents === x.estimateCents ? was.answer : null; }
  b.extra = x || undefined;
  return b;
}

// The newest answer that was given for exactly these figures. A bill or an estimate that changed afterwards is asked again.
export function currentAnswer(extra, answers) {
  if (!extra) { return null; }
  return (answers || []).filter(function (a) { return a && Number(a.bill_cents) === extra.billCents && Number(a.estimate_cents) === extra.estimateCents; })
    .sort(function (a, b) { return String(b.answered_at || '').localeCompare(String(a.answered_at || '')) || String(b.id || '').localeCompare(String(a.id || '')); })[0] || null;
}

// What is still missing from what the person entered ('' = complete). input: { answer, amount, invoice_number, note }
export function extraProblem(input, extra) {
  var i = input || {};
  if (!extra) { return 'This bill is not above its estimate.'; }
  if (i.answer !== 'customer' && i.answer !== 'ktc') { return 'Say who paid the extra ' + centsText(extra.extraCents) + ': charged to the customer, or KTC paid it.'; }
  if (i.answer === 'customer') {
    if (!text(i.invoice_number)) { return 'Pick the invoice the extra was charged on.'; }
    var c = toCents(i.amount);
    if (c === null || c <= 0) { return 'Type how much of the extra was charged to the customer.'; }
    if (c > extra.extraCents) { return 'The extra is ' + centsText(extra.extraCents) + '. Type that amount or less.'; }
  }
  var n = text(i.note).length;
  if (n < NOTE_MIN) { return 'Write a short note.'; }
  if (n > NOTE_MAX) { return 'Keep the note within ' + NOTE_MAX + ' characters.'; }
  return '';
}

// saved row → plain words. The part of the extra that was not charged is KTC's.
export function answerTitle(a, withInvoice) {
  if (!a) { return ''; }
  var extra = Number(a.extra_cents) || 0; var charged = Number(a.charged_cents) || 0;
  if (a.answer !== 'customer') { return 'KTC paid the extra ' + centsText(extra); }
  var said = 'Charged to the customer: ' + centsText(charged) + (withInvoice && a.invoice_number ? ' on invoice ' + a.invoice_number : '');
  return charged >= extra ? said : said + '. KTC paid the other ' + centsText(extra - charged);
}
export function answerLine(a) { return answerTitle(a, true); }

// The extras of a set of bills (each row: a bill with .extra = billExtra and .extra.answer = currentAnswer). Whole cents, so the three
// parts always add up to the total. Information only: every one of these bills is already in the shipping cost.
export function extrasSummary(bills, from, to) {
  var s = { bills: 0, total: 0, customer: 0, ktc: 0, open: 0, open_bills: 0 };
  (bills || []).forEach(function (b) {
    if (!b || !b.extra || b.validation_status !== 'validated') { return; }
    var day = String(b.bill_date || b.created_at || '').slice(0, 10);
    if ((from && day < from) || (to && day > to)) { return; }
    var e = b.extra.extraCents; var a = b.extra.answer;
    s.bills++; s.total += e;
    if (!a) { s.open += e; s.open_bills++; return; }
    var charged = a.answer === 'customer' ? Math.min(e, Number(a.charged_cents) || 0) : 0;
    s.customer += charged; s.ktc += e - charged;
  });
  return s;
}

// ── bills with no file ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Trucking and shipping bills only: those are the ones checked against an order. (Utilities, payroll and card charges have no vendor PDF.)
export function needsFile(b) {
  return !!b && (b.record_status || 'active') === 'active' && EXTRA_TYPES.indexOf(b.bill_type) >= 0 && !text(b.attachment_path);
}
export function vendorKey(name) { return text(name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

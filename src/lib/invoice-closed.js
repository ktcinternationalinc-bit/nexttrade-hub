// Closed invoices (Max 5 Dec 2026: "anything before 2025 ... we can mark it paid"; "Anything less than $200 owed, it should
// be marked paid"). An invoice closed this way carries an explicit marker on its own row:
//   closed_reason  — plain words, e.g. "Paid before 2025 (Max, 5 Dec 2026)"
//   closed_amount  — what was still open when it was closed
//   closed_at      — when
// The paid figure every screen reads (wave_imported_paid + the Hub's dated payment rows) was raised by closed_amount, so every
// screen shows it paid. NO payment row was made: no money is counted as received in any cash, bank or tax figure.
// Pure helpers, var + concat (also used by API routes).

function money2(n) { return (Math.round((Number(n) || 0) * 100) / 100).toFixed(2); }

export function isInvoiceClosed(row) {
  var r = row && row.closed_reason;
  return typeof r === 'string' && r.trim() !== '';
}

// Small grey tag for the invoice row: { label: 'Closed: paid before 2025', title: '...' } or null when not closed.
export function invoiceClosedTag(row) {
  if (!isInvoiceClosed(row)) { return null; }
  var s = String(row.closed_reason).trim();
  var cut = s.indexOf(' (');
  var short = cut > 0 ? s.substring(0, cut) : s;
  short = short.charAt(0).toLowerCase() + short.substring(1);
  var amt = Number(row.closed_amount) || 0;
  var when = row.closed_at ? String(row.closed_at).substring(0, 10) : '';
  return {
    label: 'Closed: ' + short,
    title: 'Closed without a payment: ' + s + (amt > 0.005 ? '. Amount still open that was closed: ' + money2(amt) : '') + (when ? '. Closed on ' + when : '') + '. No money was recorded as received.'
  };
}

// The part of wave_imported_paid that was really paid in Wave (the closed amount taken out). Never below 0.
export function wavePaidWithoutClosed(row) {
  var w = Number(row && row.wave_imported_paid) || 0;
  if (!isInvoiceClosed(row)) { return w; }
  var c = Number(row.closed_amount) || 0;
  var x = Math.round((w - c) * 100) / 100;
  return x > 0 ? x : 0;
}

// WHY a closed invoice is short (13 Dec 2026 — Max: "why are we assuming these are all written off"; "it should actually show
// the 'not paid balance' of each of those"). Nothing was written off: the invoice was MARKED PAID. Its kind says why money is short:
//   bank_fee    — a bank took its fee out of the customer's wire (the fee is printed on the bank line): the customer paid in full
//   cents       — a few cents short (rounding)
//   short       — the customer paid less, or a fee the bank line does not show: a small short payment
//   before_2025 — marked paid by Max for invoices before 2025
//   test        — a test invoice, never a sale: shown as Void
//   unchecked   — marked paid and not yet checked against the bank line
// The kind and the plain reason come from the newest row of invoice_close_reviews for the invoice (add-only table,
// sql/v55-83-invoice-close-reviews.sql); with no row, from closed_reason. The closed marker itself is never changed.
export var CLOSED_KIND_WORDS = { bank_fee: 'Paid — bank fee', cents: 'Paid — cents short', short: 'Paid — short', before_2025: 'Paid — before 2025',
  test: 'Void — test invoice', unchecked: 'Paid — not checked yet' };
var REVIEW_KINDS = { bank_fee: 1, cents: 1, short: 1, before_2025: 1, test: 1 };
function reviewKind(review) { var k = review ? String(review.kind || '') : ''; return REVIEW_KINDS[k] === 1 ? k : ''; }

// rows of invoice_close_reviews → { invoice id: the newest row } (newest decided_at, then the highest id)
export function latestCloseReviews(rows) {
  var out = {};
  (rows || []).forEach(function (r) {
    if (!r || !r.accounting_invoice_id || !reviewKind(r)) { return; }
    var cur = out[r.accounting_invoice_id];
    var newer = !cur || String(r.decided_at || '') > String(cur.decided_at || '') || (String(r.decided_at || '') === String(cur.decided_at || '') && Number(r.id) > Number(cur.id));
    if (newer) { out[r.accounting_invoice_id] = r; }
  });
  return out;
}

// the kind of a closed invoice (null when the invoice is not closed)
export function closedKindOf(row, review) {
  if (!isInvoiceClosed(row)) { return null; }
  var k = reviewKind(review);
  if (k) { return k; }
  if (/^paid before 2025/i.test(String(row.closed_reason).trim())) { return 'before_2025'; }
  return 'unchecked';
}

// the plain reason shown beside the Not paid amount ('' when the invoice is not closed)
export function closedWhy(row, review) {
  var k = closedKindOf(row, review);
  if (!k) { return ''; }
  var note = reviewKind(review) ? String(review.note || '').trim() : '';
  if (note) { return note; }
  var why = 'Marked paid: ' + String(row.closed_reason).trim();
  return k === 'unchecked' ? why + '. Not checked against the bank line yet.' : why;
}

// Wave import: the money fields a re-import must NOT overwrite on a closed invoice (Wave still shows it open).
export var CLOSED_KEEP_FIELDS = ['total_amount', 'amount_paid', 'wave_imported_paid', 'balance_due', 'payment_status'];
export function keepClosedMoney(fields, closed) {
  if (!closed) { return fields; }
  var out = {}; var k;
  for (k in fields) { if (Object.prototype.hasOwnProperty.call(fields, k) && CLOSED_KEEP_FIELDS.indexOf(k) < 0) { out[k] = fields[k]; } }
  return out;
}

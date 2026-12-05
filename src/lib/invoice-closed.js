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

// Wave import: the money fields a re-import must NOT overwrite on a closed invoice (Wave still shows it open).
export var CLOSED_KEEP_FIELDS = ['total_amount', 'amount_paid', 'wave_imported_paid', 'balance_due', 'payment_status'];
export function keepClosedMoney(fields, closed) {
  if (!closed) { return fields; }
  var out = {}; var k;
  for (k in fields) { if (Object.prototype.hasOwnProperty.call(fields, k) && CLOSED_KEEP_FIELDS.indexOf(k) < 0) { out[k] = fields[k]; } }
  return out;
}

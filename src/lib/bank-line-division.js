// Max 30 Dec 2026, looking at the payments of an invoice: "I need to be able to click on any of these payments, and it would take me to the
// transaction page, show me which payment was matched."
// Two things in words, for the invoice window and for Bank Review:
//   paymentSource(p)   where a payment of an invoice came from, in plain words, and the bank line behind it (or none)
//   lineDivision(f)    one bank line, whole, and how it was divided: one line can pay several invoices, so the payment on the invoice is
//                      often smaller than the line at the bank
// Pure: no database, nothing is changed. SWC-safe: var + string concatenation only.
import { isPaymentVoid } from './payment-matching';

function cents(v) { var n = Number(v); return isFinite(n) ? Math.round(n * 100) : 0; }
function t(v) { return String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim(); }

// → { words, line } line = id of the bank line, or null (then the words say that there is none)
export function paymentSource(p) {
  var P = p || {}; var src = t(P.source).toLowerCase(); var line = P.bank_transaction_id ? String(P.bank_transaction_id) : null;
  if (isPaymentVoid(P)) { return { words: 'Taken back, it does not count', line: null }; }
  if (src === 'cash') { return { words: 'Cash on Hand', line: null }; }
  if (src === 'customer_credit') { return { words: 'From a credit of the customer', line: line }; }
  if (line) { return { words: 'Matched to a bank line', line: line }; }
  if (!src || src === 'plaid_match') { return { words: 'Typed by hand, no bank line', line: null }; }
  return { words: t(P.source).replace(/_/g, ' ') + ', no bank line', line: null };
}

function customerName(list, id) {
  var c = id ? (list || []).filter(function (x) { return x && x.id === id; })[0] : null;
  return c ? t(c.company_name || c.contact_name) : '';
}

// f = { line (row of bank_transactions), pays (payments made of it), alloc (bankAllocationStatus: split, remaining ...), parked, credits,
//       invoices, customers, payId (the payment that was pressed) }
// → { wholeCents, moneyIn, rows: [{ key, what, who, cents, here }], restCents, here (the row that was pressed, or null), several }
// rows + restCents always make the whole line. restCents below 0 = more was given out than the line holds.
export function lineDivision(f) {
  var F = f || {}; var line = F.line || {}; var rows = [];
  // the bank keeps money that came IN as a minus figure: the size of the line is what counts here
  var whole = Math.abs(cents(line.amount_abs !== undefined && line.amount_abs !== null ? line.amount_abs : line.amount));
  (F.pays || []).forEach(function (p) {
    if (!p || isPaymentVoid(p)) { return; }
    var inv = (F.invoices || []).filter(function (i) { return i && i.id === p.accounting_invoice_id; })[0];
    rows.push({ key: 'p' + p.id, what: inv ? 'Invoice ' + (t(inv.invoice_number) || 'without a number') : 'An invoice that is not in your list',
      who: inv ? customerName(F.customers, inv.accounting_customer_id) : '', cents: cents(p.amount), here: !!F.payId && String(p.id) === String(F.payId) });
  });
  rows.sort(function (a, b) { return a.here === b.here ? 0 : a.here ? -1 : 1; }); // the one that was pressed stands first
  var split = cents((F.alloc || {}).split); if (split) { rows.push({ key: 'split', what: 'On a category, not on an invoice', who: '', cents: split, here: false }); }
  (F.credits || []).forEach(function (c) { rows.push({ key: 'c' + c.id, what: 'Kept as a credit', who: customerName(F.customers, c.accounting_customer_id), cents: cents(c.amount), here: false }); });
  (F.parked || []).forEach(function (u) { rows.push({ key: 'u' + u.id, what: 'Parked, not on an invoice yet', who: customerName(F.customers, u.accounting_customer_id), cents: cents(u.amount), here: false }); });
  var given = rows.reduce(function (n, r) { return n + r.cents; }, 0);
  return { wholeCents: whole, moneyIn: line.direction ? line.direction === 'in' : Number(line.amount) < 0, rows: rows, restCents: whole - given,
    here: rows.filter(function (r) { return r.here; })[0] || null, several: rows.length > 1 };
}

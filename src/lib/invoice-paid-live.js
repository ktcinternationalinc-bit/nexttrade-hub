// What is paid on an invoice, worked out from the live payments (24 Dec 2026). The stored figures on an invoice row (amount_paid,
// balance_due) can be behind: the Wave import writes Wave's own figure and leaves out money matched only in the Hub, and an old fault
// of the invoice editor put them back to zero. Every screen that says what a customer owes uses the same rule:
//   paid = wave_imported_paid + the invoice's payment rows that are not void;  open = total − paid, never below 0.
// Read only: nothing is written back. Server and browser; var + concatenation only.
import { isPaymentVoid } from './payment-matching';

function cents(v) { var n = Number(v); return isFinite(n) ? Math.round(n * 100) : 0; }

// rows = accounting_invoice_payments (id, accounting_invoice_id, amount, voided, sync_status) → { invoice id: cents }
export function livePaidCents(rows) {
  var by = {}; var seen = {};
  (rows || []).forEach(function (p) {
    if (!p || !p.accounting_invoice_id || isPaymentVoid(p)) { return; }
    if (p.id) { if (seen[p.id]) { return; } seen[p.id] = true; }
    by[p.accounting_invoice_id] = (by[p.accounting_invoice_id] || 0) + cents(p.amount);
  });
  return by;
}

// the invoices as given, each with amount_paid and balance_due from the live payments. paidBy comes from livePaidCents.
export function withLivePaid(invoices, paidBy) {
  var by = paidBy || {};
  return (invoices || []).map(function (i) {
    if (!i) { return i; }
    var paid = cents(i.wave_imported_paid) + (by[i.id] || 0);
    return Object.assign({}, i, { amount_paid: paid / 100, balance_due: Math.max(0, cents(i.total_amount) - paid) / 100 });
  });
}

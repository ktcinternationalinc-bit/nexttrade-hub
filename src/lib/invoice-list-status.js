// Payment grouping for recorded invoices only. test-invoices-merged.js keeps
// the rule aligned with BusinessBooksTab. The Drafts tab separately displays
// the unposted Preload queue, which has no recorded payments.
//
// total = the stored invoice total; paid = Wave's imported payments + the Hub's non-void payment rows
// (the same "paid" both lists already show).
// Settled (Max 10 + 11 Dec 2026). The same rule as isInvoiceSettled in invoice-settled.js, written out here because this helper
// file imports nothing (it is loaded on its own by its tests). test-invoice-settled.js checks both give the same answer.
function settledRow(inv) { return !!(inv && inv.settled_at && String(inv.settled_at).trim() !== ''); }
function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }

// 'draft' | 'credit' | 'paid' | 'partial' | 'unpaid' | 'settled'
// settled (Max 10 + 11 Dec 2026): an unpaid or part-paid invoice marked settled — "balance 0 as per settlement", never Open.
// All Invoices does the same right after its copy of this rule (st = 'SETTLED').
export function invoiceListStatus(inv, paidAmount) {
  var st0 = invoiceListStatusBeforeSettled(inv, paidAmount);
  return (st0 === 'unpaid' || st0 === 'partial') && settledRow(inv) ? 'settled' : st0;
}
function invoiceListStatusBeforeSettled(inv, paidAmount) {
  var i = inv || {};
  var total = r2(i.total_amount);
  var paid = r2(paidAmount);
  var bal = r2(total - paid);
  var isDraft = i.hub_invoice_status !== 'confirmed' && (i.wave_status ? i.wave_status === 'DRAFT' : i.approval_status !== 'approved');
  if (isDraft && Math.abs(bal - total) < 0.005 && paid < 0.005 && bal > 0.005) { return 'draft'; }
  if (bal < -0.005) { return 'credit'; }
  if (bal <= 0.005) { return 'paid'; }
  if (paid > 0.005) { return 'partial'; }
  return 'unpaid';
}

// Open = unpaid or part-paid. The legacy 'draft' result describes an approval
// still pending on an entered invoice and never contributes to the Drafts tab.
export function invoiceListGroup(status) {
  if (status === 'unpaid' || status === 'partial') { return 'open'; }
  if (status === 'paid') { return 'paid'; }
  if (status === 'draft') { return 'draft'; }
  if (status === 'settled') { return 'settled'; } // its own group: not Open, not Paid
  return 'other';
}

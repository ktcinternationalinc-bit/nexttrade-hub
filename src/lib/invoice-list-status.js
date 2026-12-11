// Invoices merge (5 Dec 2026, Max: "Yes, start Invoices") — the Open / Paid / Drafts buttons of the one
// Invoices try-out screen. DISPLAY ONLY: it sorts rows that are already loaded into buttons and changes
// nothing that is saved or calculated.
//
// The rule is a word-for-word copy of the status rule of the All Invoices screen
// (src/components/BusinessBooksTab.jsx, the block that starts "var isDraft = i.wave_status ?"), so a row
// sits under the same button on both screens. The test __tests__/test-invoices-merged.js fails if that
// block in BusinessBooksTab changes, so the two can never drift apart unnoticed.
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
  var isDraft = i.wave_status ? i.wave_status === 'DRAFT' : i.approval_status !== 'approved';
  if (isDraft && Math.abs(bal - total) < 0.005 && paid < 0.005 && bal > 0.005) { return 'draft'; }
  if (bal < -0.005) { return 'credit'; }
  if (bal <= 0.005) { return 'paid'; }
  if (paid > 0.005) { return 'partial'; }
  return 'unpaid';
}

// which button a status belongs to — the same grouping as All Invoices (Open = unpaid + part-paid;
// Paid = fully paid; Drafts = entered, not approved, nothing paid; an overpaid invoice shows under All only)
export function invoiceListGroup(status) {
  if (status === 'unpaid' || status === 'partial') { return 'open'; }
  if (status === 'paid') { return 'paid'; }
  if (status === 'draft') { return 'draft'; }
  if (status === 'settled') { return 'settled'; } // its own group: not Open, not Paid
  return 'other';
}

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
function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }

// 'draft' | 'credit' | 'paid' | 'partial' | 'unpaid'
export function invoiceListStatus(inv, paidAmount) {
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
  return 'other';
}

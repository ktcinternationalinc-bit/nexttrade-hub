// New Invoices (Max 30 Dec 2026): ONE status word per row instead of three or four small chips.
// No new rule and no new number: every value below is one the old list already shows on that row. This file only decides
// which one is said first and which become the small words under it. Pure, imports nothing.
//
// o = {
//   isInvoice,            true for an invoice row, false for a proforma
//   recordStatus,         row.record_status ('active' | 'void' | 'cancelled' | 'archived' | 'deleted')
//   settled,              the row is marked settled and still has a balance (the old "settled" chip)
//   daysLate,             the days late the old list shows (0 = not late)
//   paymentStatus,        'paid' | 'partial' | 'unpaid' (the old payment chip)
//   docLabel,             the old first chip: 'Confirmed' | 'Pending approval' | ...
//   waveDraft,            row.wave_status === 'DRAFT' (the old "Wave approval pending" line)
//   closedTag,            the small grey tag text of an invoice closed as paid without a payment, or ''
//   proformaStatus        row.status of a proforma ('draft' | 'sent' | 'accepted' | 'converted' | 'rejected')
// }
// Returns { label, tone, notes: [] } — tone: 'good' | 'warn' | 'bad' | 'plain' | 'mute' | 'info' | 'settled'.
export function proInvoiceStatus(o) {
  var x = o || {};
  var notes = [];
  var rs = String(x.recordStatus || '').toLowerCase();
  if (x.isInvoice === false) {
    var ps = String(x.proformaStatus || 'draft').toLowerCase();
    if (rs && rs !== 'active') { notes.push(rs); }
    var pt = ps === 'converted' ? 'info' : ps === 'accepted' ? 'good' : ps === 'rejected' ? 'bad' : ps === 'sent' ? 'plain' : 'mute';
    return { label: cap(ps.replace(/_/g, ' ')), tone: pt, notes: notes };
  }
  if (x.docLabel && x.docLabel !== 'Confirmed') { notes.push(x.docLabel); }
  if (x.waveDraft) { notes.push('Wave approval pending'); }
  if (x.closedTag) { notes.push(x.closedTag); }
  if (rs === 'void' || rs === 'cancelled' || rs === 'archived' || rs === 'deleted') { return { label: cap(rs), tone: 'mute', notes: notes }; }
  if (x.settled) { return { label: 'Settled', tone: 'settled', notes: notes }; }
  var late = Number(x.daysLate) || 0;
  if (late > 0) {
    if (x.paymentStatus === 'partial') { notes.unshift('part paid'); }
    return { label: 'Overdue · ' + late + (late === 1 ? ' day' : ' days'), tone: 'bad', notes: notes };
  }
  if (x.paymentStatus === 'paid') { return { label: 'Paid', tone: 'good', notes: notes }; }
  if (x.paymentStatus === 'partial') { return { label: 'Part paid', tone: 'warn', notes: notes }; }
  return { label: 'Open', tone: 'plain', notes: notes };
}

function cap(s) { var t = String(s || ''); return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; }

// Totals of the rows the list holds, from the By customer lines (aggregateByCustomer): added in cents, so each figure is
// the sum of the customer lines to the cent. Nothing else is worked out.
export function proInvoiceTotals(customerLines) {
  var c = { invoiced: 0, paid: 0, owed: 0, late: 0, count: 0, lateCount: 0, owing: 0 };
  (customerLines || []).forEach(function (g) {
    c.invoiced += cents(g.invoiced); c.paid += cents(g.paid); c.owed += cents(g.owed); c.late += cents(g.late_owed);
    c.count += Number(g.count) || 0; c.lateCount += Number(g.late_count) || 0;
    if (cents(g.owed) > 0) { c.owing += 1; }
  });
  return { invoiced: c.invoiced / 100, paid: c.paid / 100, owed: c.owed / 100, late_owed: c.late / 100, count: c.count, late_count: c.lateCount, customers_owing: c.owing };
}
function cents(x) { return Math.round((Number(x) || 0) * 100); }

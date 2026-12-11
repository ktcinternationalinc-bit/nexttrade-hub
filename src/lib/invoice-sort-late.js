// Invoices try-out screen (Max 5 Dec 2026): "I need to be able to sort by due date, or customers, or whatever the
// case is, the balance, highest balance, or the paid amounts ... And the ones that are late should be in red or a
// very light pink, so we can assess who's late and who's not."
//
// DISPLAY ONLY: these helpers order rows that are already loaded and say whether a row is late. Nothing is saved,
// loaded or recalculated — the balance passed in is the one the list already shows.
// Settled (Max 10 + 11 Dec 2026). The same rule as isInvoiceSettled in invoice-settled.js, written out here because this helper
// file imports nothing (it is loaded on its own by its tests). test-invoice-settled.js checks both give the same answer.
function settledRow(inv) { return !!(inv && inv.settled_at && String(inv.settled_at).trim() !== ''); }

// The columns of the invoice list that can be sorted, and how each one compares.
//   num  = Total / Paid / Balance (as numbers)
//   date = Inv date / Due date (as dates)
//   text = everything else, A–Z ignoring case (numbers inside text in number order: INV-9 before INV-10)
export var INVOICE_SORT_COLUMNS = {
  number: 'text', release: 'text', customer: 'text', inv_date: 'date', due_date: 'date',
  total: 'num', paid: 'num', balance: 'num', source: 'text', status: 'text'
};

// Click once = ascending, click again = descending (and back). Another column starts ascending.
export function nextInvoiceSort(cur, key) {
  if (cur && cur.key === key) { return { key: key, dir: cur.dir === 'asc' ? 'desc' : 'asc' }; }
  return { key: key, dir: 'asc' };
}

export function isBlankSortValue(v) {
  if (v == null) { return true; }
  if (typeof v === 'number') { return !isFinite(v); }
  return String(v).trim() === '' || String(v).trim() === '—';
}

// a < b → negative; blanks are NOT handled here (sortInvoiceRows keeps them last in both directions)
export function compareInvoiceSortValues(a, b, type) {
  if (type === 'num') { var x = Number(a), y = Number(b); return x < y ? -1 : (x > y ? 1 : 0); }
  if (type === 'date') { var da = String(a).substring(0, 10), db = String(b).substring(0, 10); return da < db ? -1 : (da > db ? 1 : 0); }
  return String(a).localeCompare(String(b), 'en', { numeric: true, sensitivity: 'base' });
}

// rows: already in the default order (newest first). valueOf(row, key) gives the value the list shows.
// Returns a NEW array; rows with equal values keep their default order; blanks always last.
// types: which columns exist and their kind (default: the invoice list's columns).
export function sortInvoiceRows(rows, sort, valueOf, types) {
  var cols = types || INVOICE_SORT_COLUMNS;
  var list = (rows || []).slice();
  if (!sort || !sort.key || !cols[sort.key]) { return list; }
  var type = cols[sort.key];
  var sign = sort.dir === 'desc' ? -1 : 1;
  var keyed = list.map(function (r, i) { var v = valueOf(r, sort.key); if (type === 'num' && !isBlankSortValue(v)) { v = Number(v); } return { r: r, i: i, v: v, blank: isBlankSortValue(v) }; });
  keyed.sort(function (p, q) {
    if (p.blank && q.blank) { return p.i - q.i; }
    if (p.blank) { return 1; }
    if (q.blank) { return -1; }
    var c = compareInvoiceSortValues(p.v, q.v, type) * sign;
    return c !== 0 ? c : p.i - q.i;
  });
  return keyed.map(function (k) { return k.r; });
}

// today as YYYY-MM-DD on this computer's calendar (Houston for the office), not UTC
export function localToday(d) {
  var t = d || new Date();
  var m = t.getMonth() + 1, dd = t.getDate();
  return t.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (dd < 10 ? '0' : '') + dd;
}

function dayNumber(ymd) {
  var s = String(ymd || '').substring(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) { return null; }
  var t = Date.UTC(Number(s.substring(0, 4)), Number(s.substring(5, 7)) - 1, Number(s.substring(8, 10)));
  return isNaN(t) ? null : Math.round(t / 86400000);
}

// Late = money still owed (balance above 0), a due date before today, and not voided / cancelled / archived / deleted;
// never a Wave draft; never a Hub draft / internal-review invoice with less than $200 left (Max 5 Dec).
// Returns the number of days late (0 = not late). Paid, zero-balance and overpaid rows are never late.
export function invoiceDaysLate(row, balance, today) {
  var r = row || {};
  if (settledRow(r)) { return 0; } // Settled (Max 10 Dec 2026): "it'll no longer show as being overdue"
  var rs = r.record_status;
  if (rs === 'void' || rs === 'cancelled' || rs === 'archived' || rs === 'deleted') { return 0; }
  if (!(Math.round((Number(balance) || 0) * 100) / 100 > 0.005)) { return 0; }
  // Max 5 Dec: (1) a Wave DRAFT was never finalized (never sent) — never late, never red (the same rule that keeps it out of
  // AR, ar-eligibility.js). (2) a Hub draft / internal-review invoice with less than $200 left stays open but is not shown
  // late. A Hub draft of $200+ IS still judged late: Hub drafts are real invoices (Max 14 Oct, v55.83-OT).
  if (String(r.wave_status || '').trim().toUpperCase() === 'DRAFT') { return 0; }
  var ap = String(r.approval_status || '').trim().toLowerCase();
  if ((ap === 'draft' || ap === 'internal_review') && Math.round((Number(balance) || 0) * 100) < 20000) { return 0; }
  var due = dayNumber(r.due_date), now = dayNumber(today);
  if (due == null || now == null || due >= now) { return 0; }
  return now - due;
}

// ── By customer (Max 5 Dec: "sort by customer and get their aggregated values by that customer ... what he's done, what
// his totals are, how much he owes") ──
// The columns of the By customer view and their kind (sorted with sortInvoiceRows(rows, sort, valueOf, CUSTOMER_SORT_COLUMNS)).
export var CUSTOMER_SORT_COLUMNS = {
  name: 'text', count: 'num', invoiced: 'num', paid: 'num', owed: 'num', late_owed: 'num', oldest_unpaid_due: 'date', last_invoice: 'date'
};
// Default order of the By customer view: who owes the most first.
export var CUSTOMER_DEFAULT_SORT = { key: 'owed', dir: 'desc' };

function cents(x) { return Math.round((Number(x) || 0) * 100); }

// items: one per invoice row the list shows, with the amounts that row shows:
//   { customerId, name, total, paid, balance, daysLate, invoiceDate, dueDate }
// Returns one line per customer (first-seen order): count, invoiced, paid, owed (sum of the row balances), late_owed and
// late_count (rows with daysLate > 0), oldest_unpaid_due (earliest due date of a row with a balance), last_invoice.
// Sums are added in cents, so a customer's figures equal the sum of its rows to the cent. No other calculation.
export function aggregateByCustomer(items) {
  var by = {}; var order = [];
  (items || []).forEach(function (it) {
    var k = it.customerId ? String(it.customerId) : '';
    var g = by[k];
    if (!g) { g = by[k] = { customerId: k, name: it.name, count: 0, cInv: 0, cPaid: 0, cOwed: 0, cLate: 0, lateCount: 0, oldest: null, last: null }; order.push(k); }
    g.count += 1;
    g.cInv += cents(it.total); g.cPaid += cents(it.paid); g.cOwed += cents(it.balance);
    if ((Number(it.daysLate) || 0) > 0) { g.cLate += cents(it.balance); g.lateCount += 1; }
    var due = it.dueDate ? String(it.dueDate).substring(0, 10) : '';
    if (cents(it.balance) > 0 && due && (!g.oldest || due < g.oldest)) { g.oldest = due; }
    var d = it.invoiceDate ? String(it.invoiceDate).substring(0, 10) : '';
    if (d && (!g.last || d > g.last)) { g.last = d; }
  });
  return order.map(function (k) {
    var g = by[k];
    return { customerId: g.customerId, name: g.name, count: g.count, invoiced: g.cInv / 100, paid: g.cPaid / 100, owed: g.cOwed / 100,
      late_owed: g.cLate / 100, late_count: g.lateCount, oldest_unpaid_due: g.oldest, last_invoice: g.last };
  });
}

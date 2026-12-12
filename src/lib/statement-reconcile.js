// Accounting portal — the reconciliation SUM and the auto-tick, shared by the server (which decides) and the screen (which shows
// the live figure while ticking). Pure functions. Money is whole cents (integers) everywhere. SWC-safe: var + string concatenation.
//
// Bank account:  opening + cleared money in − cleared money out = statement closing
// Credit card:   opening (owed) + cleared charges − cleared payments = statement closing (new balance)
// A bank line's amount here is signed from the BANK FEED's point of view: + money in (a deposit / a card payment or refund),
// − money out (a withdrawal / a card charge).

export var MATCH_DAYS = 3;

function dayNumber(iso) { var t = Date.parse(String(iso || '').substring(0, 10) + 'T00:00:00Z'); return isNaN(t) ? null : Math.round(t / 86400000); }
function isCents(n) { return typeof n === 'number' && Number.isSafeInteger(n); }

// kind: 'bank' | 'card'. cleared: [{ amount }] (whole cents, may include lines hidden from the viewer: the server sums them).
// → { opening, closing, cleared_in, cleared_out, cleared_count, book, difference } (null figures when a balance is missing)
export function reconcileSum(kind, opening, closing, cleared) {
  var inSum = 0; var outSum = 0; var n = 0;
  (cleared || []).forEach(function (l) {
    if (!l || !isCents(l.amount)) { return; }
    n++;
    if (l.amount > 0) { inSum += l.amount; } else { outSum -= l.amount; }
  });
  var book = null; var difference = null;
  if (isCents(opening)) { book = kind === 'card' ? opening + outSum - inSum : opening + inSum - outSum; }
  if (book !== null && isCents(closing)) { difference = closing - book; }
  return { opening: isCents(opening) ? opening : null, closing: isCents(closing) ? closing : null, cleared_in: inSum, cleared_out: outSum,
    cleared_count: n, book: book, difference: difference };
}

// Auto-tick: pair each line read from the PDF with ONE Hub bank line of the same amount whose date is within MATCH_DAYS days. Closest
// dates first, one-to-one. read: [{ date, amount }]; hub: [{ id, date, amount }] (only lines that may be ticked).
// → [{ read: index into read, id }]
export function autoMatch(read, hub, days) {
  var tol = typeof days === 'number' ? days : MATCH_DAYS;
  var pairs = [];
  var byAmount = {};
  (hub || []).forEach(function (h, j) { if (h && isCents(h.amount) && h.id) { (byAmount[h.amount] = byAmount[h.amount] || []).push(j); } });
  (read || []).forEach(function (r, i) {
    if (!r || !isCents(r.amount)) { return; }
    var rd = dayNumber(r.date); if (rd === null) { return; }
    (byAmount[r.amount] || []).forEach(function (j) {
      var hd = dayNumber(hub[j].date); if (hd === null) { return; }
      var gap = Math.abs(hd - rd);
      if (gap <= tol) { pairs.push({ i: i, j: j, gap: gap }); }
    });
  });
  pairs.sort(function (a, b) { return a.gap - b.gap || a.i - b.i || a.j - b.j; });
  var usedR = {}; var usedH = {}; var out = [];
  pairs.forEach(function (p) {
    if (usedR[p.i] || usedH[p.j]) { return; }
    usedR[p.i] = true; usedH[p.j] = true; out.push({ read: p.i, id: hub[p.j].id });
  });
  out.sort(function (a, b) { return a.read - b.read; });
  return out;
}

// Long numbers never leave the server: any run of 5 or more digits (an account, card or reference number) keeps only its last 4.
export function maskDigits(text) {
  return String(text === null || text === undefined ? '' : text).replace(/\d[\d\-]{3,}\d/g, function (run) {
    var digits = run.replace(/\D/g, '');
    if (digits.length < 5) { return run; }
    return '••' + digits.slice(-4);
  });
}
export function lastFourLabel(four) { return /^\d{4}$/.test(String(four || '')) ? '••' + four : '••??'; }

// 123456 → "1,234.56" · −5 → "−0.05"
export function centsText(minor) {
  if (!isCents(minor)) { return '—'; }
  var neg = minor < 0; var a = Math.abs(minor);
  var whole = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  var cents = String(a % 100); if (cents.length < 2) { cents = '0' + cents; }
  return (neg ? '−' : '') + whole + '.' + cents;
}
// what a person types: "1,234.56" · "-12" · "(12.00)" · "$5" → whole cents, or null
export function parseCents(text) {
  var s = String(text === null || text === undefined ? '' : text).replace(/[\s$,]/g, '').replace('−', '-');
  var neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.substring(1, s.length - 1); }
  if (/^-/.test(s)) { neg = !neg; s = s.substring(1); }
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) { return null; }
  var parts = s.split('.'); var c = Number(parts[0]) * 100 + (parts[1] ? Number((parts[1] + '0').substring(0, 2)) : 0);
  return Number.isSafeInteger(c) ? (neg ? -c : c) : null;
}

export var STATUS_LABELS = { reconciled: 'Reconciled', recheck: 'Recheck', open: 'Not reconciled', none: 'No statement', archive: 'Reconciled (2025 archive)', archive_review: 'Archive: needs review' };

// The reconciliation report's figures. sum = reconcileSum(...); outstanding = { in, out } (whole cents; Hub lines up to the statement's
// end that are not on it). Bank: adjusted book = cleared balance + outstanding in − outstanding out. Card: + outstanding charges −
// outstanding payments. → { statement_closing, opening, cleared_in, cleared_out, cleared_balance, difference, outstanding_in,
//   outstanding_out, adjusted_book }
export function reportFigures(kind, sum, outstanding) {
  var s = sum || {}; var o = outstanding || {};
  var oin = isCents(o.in) ? o.in : 0; var oout = isCents(o.out) ? o.out : 0;
  var adjusted = s.book === null || s.book === undefined ? null : (kind === 'card' ? s.book + oout - oin : s.book + oin - oout);
  return { statement_closing: s.closing === undefined ? null : s.closing, opening: s.opening === undefined ? null : s.opening, cleared_in: s.cleared_in || 0, cleared_out: s.cleared_out || 0,
    cleared_balance: s.book === undefined ? null : s.book, difference: s.difference === undefined ? null : s.difference, outstanding_in: oin, outstanding_out: oout, adjusted_book: adjusted };
}

// Watch → Flagged bills: the Validation filter and column sorting (Max, 7 Dec 2026 — "1 build it": validated bills that were
// price-flagged, with a validated-only filter and sorting). Pure helpers so the screen and the tests use the same rule.
export var VALIDATION_FILTERS = { validated: 'Validated only', not_validated: 'Not validated', all: 'Validated or not' };
export var SORT_COLUMNS = ['vendor', 'bill_number', 'bill_date', 'total', 'paid', 'last_paid', 'validated_by', 'validated_at', 'flags'];

export function isValidated(b) { return String((b && b.validation_status) || '') === 'validated'; }

export function passesValidation(b, filter) {
  if (filter === 'validated') { return isValidated(b); }
  if (filter === 'not_validated') { return !isValidated(b); }
  return true;
}

function sortValue(b, col) {
  if (col === 'total' || col === 'paid') { return Number(b[col]) || 0; }
  if (col === 'flags') { return (b.kinds || []).length; }
  if (col === 'validated_by') { return String(b.validated_by_name || '').toLowerCase(); }
  return String(b[col] == null ? '' : b[col]).toLowerCase();
}

// sort = { col, dir: 'asc' | 'desc' } or null (keep the server's order: newest paid first). Empty values always go last.
export function sortWatchBills(rows, sort) {
  var list = (rows || []).slice();
  if (!sort || SORT_COLUMNS.indexOf(sort.col) < 0) { return list; }
  var sign = sort.dir === 'asc' ? 1 : -1;
  return list.map(function (b, i) { return { b: b, i: i }; }).sort(function (x, y) {
    var a = sortValue(x.b, sort.col), c = sortValue(y.b, sort.col);
    var ea = a === '' , ec = c === '';
    if (ea !== ec) { return ea ? 1 : -1; }
    if (a < c) { return -sign; }
    if (a > c) { return sign; }
    return x.i - y.i;
  }).map(function (o) { return o.b; });
}

// clicking a column: first click = the natural way (money / dates newest-largest first, words A→Z), second click flips
export function nextSort(sort, col) {
  if (sort && sort.col === col) { return { col: col, dir: sort.dir === 'asc' ? 'desc' : 'asc' }; }
  var firstDesc = ['total', 'paid', 'bill_date', 'last_paid', 'validated_at', 'flags'].indexOf(col) >= 0;
  return { col: col, dir: firstDesc ? 'desc' : 'asc' };
}

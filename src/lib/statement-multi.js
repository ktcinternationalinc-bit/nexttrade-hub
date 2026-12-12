// Tax portal → Bank reconciliation & statements → "+ Add many PDFs" (v55.83-AGY; Max 12 Dec 2026: "I don't have time to do all this
// and put the dates ... I just put them all in one. You verify that they're all the same account. Again, you only look at the last 4
// digits ... it puts it in the correct order" and "Right now, let's focus on 25 and 26 for the statements.")
// Pure rules (no React, no network) so they are tested on their own. The screen reads each PDF in the browser with the same reader as
// the single upload (statement-reader.js); only the last 4 digits, the dates and the closing balance are used. The server keeps its own
// checks (the same PDF twice, dates overlapping a saved statement, who may upload) — this only decides what is offered for saving.
// SWC-safe: var + string concatenation.

export var MULTI_MAX_FILES = 60;
export var MULTI_MAX_TOTAL_BYTES = 300 * 1048576;  // kept in the browser while the list is open
export var MULTI_FROM = '2025-01-01';             // the board's years (2025 and 2026), by statement END date
export var MULTI_TO = '2026-12-31';

// what each state means on the screen, and whether that file is saved by "Save all ready"
export var MULTI_WORDS = {
  reading: 'Reading…',
  ready: 'Ready',
  not_pdf: 'Not a PDF — not added.',
  too_big: 'Bigger than 50 MB — not added.',
  other_account: 'A different account — not added.',
  confirm: 'No account number could be read. Tick the box if this PDF is for this account.',
  no_dates: 'The statement dates could not be read. Type them.',
  bad_dates: 'The dates are not valid (the end must be on or after the start).',
  out_of_range: 'Ends outside 2025–2026 — not added.',
  same_file: 'The same PDF is already in this list — not added again.',
  overlap: 'Its dates overlap another PDF in this list — not added.',
  saving: 'Saving…',
  saved: 'Saved',
  failed: 'Not saved',
};
var SKIPPED = { not_pdf: 1, too_big: 1, other_account: 1, out_of_range: 1, same_file: 1, overlap: 1 };
var DATE = /^\d{4}-\d{2}-\d{2}$/;

function realDate(s) {
  if (!DATE.test(String(s || ''))) { return false; }
  var d = new Date(s + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().substring(0, 10) === s;
}

// One file after the reader ran. read = readStatement(...) answer, or null when the PDF could not be read. lastFour = the chosen account.
// Strict: a part of the PDF counts only when ITS last 4 digits are the account's. A PDF that shows no account number at all needs a person
// to say it is this account; a PDF that shows other last 4 digits (and not these) is another account and is never offered.
export function multiFromRead(read, lastFour) {
  var accounts = (read && read.accounts) || [];
  var fours = [];
  accounts.forEach(function (a) { if (a.lastFour && fours.indexOf(a.lastFour) < 0) { fours.push(a.lastFour); } });
  var seg = accounts.filter(function (a) { return a.lastFour && a.lastFour === lastFour; })[0] || null;
  var numberless = !seg && !fours.length ? (accounts.length === 1 ? accounts[0] : null) : null;
  var use = seg || numberless;
  return {
    read_ok: !!read,
    fours: fours,
    match: !!seg,
    other: !seg && fours.length > 0,
    needs_confirm: !seg && !fours.length,
    seg: use,
    from: use && use.periodFrom ? use.periodFrom : '',
    to: use && use.periodTo ? use.periodTo : '',
    closing: use && use.closing !== null && use.closing !== undefined ? use.closing : null,
    checked: !!(use && use.checked),
  };
}

// The states of the whole list in ONE pass (items in their shown order; an earlier item wins over a later one for "same file" /
// "overlap"). Codex 16:05: the first version asked every earlier row again for each row, which grew exponentially with the list —
// each state is now worked out once and the later rows read the earlier results. At most n²/2 comparisons (60 PDFs: 1,770).
export function multiStates(items) {
  var out = [];
  for (var i = 0; i < items.length; i++) { out.push(stateAt(items, i, out)); }
  return out;
}

// One item’s state (kept for callers that ask about one row; it only depends on the rows before it).
export function multiState(items, i) { return multiStates(items.slice(0, i + 1))[i]; }

function stateAt(items, i, done) {
  var it = items[i];
  if (it.state === 'reading' || it.state === 'saving' || it.state === 'saved' || it.state === 'failed') { return it.state; }
  if (it.not_pdf) { return 'not_pdf'; }
  if (it.too_big) { return 'too_big'; }
  if (it.other) { return 'other_account'; }
  if (it.needs_confirm && !it.confirmed) { return 'confirm'; }
  var from = it.from; var to = it.to;
  if (!from || !to) { return 'no_dates'; }
  if (!realDate(from) || !realDate(to) || from > to) { return 'bad_dates'; }
  if (to < MULTI_FROM || to > MULTI_TO) { return 'out_of_range'; }
  for (var j = 0; j < i; j++) {
    var o = items[j];
    if (o.sha && it.sha && o.sha === it.sha && !SKIPPED[done[j]]) { return 'same_file'; }
  }
  for (var k = 0; k < i; k++) {
    var p = items[k]; var ps = done[k];
    if ((ps === 'ready' || ps === 'saving' || ps === 'saved') && p.from <= to && p.to >= from) { return 'overlap'; }
  }
  return 'ready';
}

// The order shown and saved: by statement end date, then start date; files still without dates go last (by name).
export function multiSort(items) {
  return items.slice().sort(function (a, b) {
    var at = a.to || '9999'; var bt = b.to || '9999';
    if (at !== bt) { return at < bt ? -1 : 1; }
    var af = a.from || '9999'; var bf = b.from || '9999';
    if (af !== bf) { return af < bf ? -1 : 1; }
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

// Counts for the summary line and the Save button.
export function multiCounts(items) {
  // failed = refused (known not saved); unconfirmed = the last answer was lost (it may be saved: Refresh shows it). Codex 16:05.
  var c = { total: items.length, ready: 0, saved: 0, failed: 0, unconfirmed: 0, waiting: 0, skipped: 0, reading: 0 };
  var states = multiStates(items);
  items.forEach(function (it, i) {
    var s = states[i];
    if (s === 'ready') { c.ready++; } else if (s === 'saved') { c.saved++; } else if (s === 'failed') { if (it.unconfirmed) { c.unconfirmed++; } else { c.failed++; } }
    else if (s === 'reading' || s === 'saving') { c.reading++; } else if (SKIPPED[s]) { c.skipped++; } else { c.waiting++; }
  });
  return c;
}

export function multiSkipped(state) { return !!SKIPPED[state]; }

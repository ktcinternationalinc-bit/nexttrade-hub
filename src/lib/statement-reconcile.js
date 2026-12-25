// Accounting portal — the reconciliation SUM and the auto-tick, shared by the server (which decides) and the screen (which shows
// the live figure while ticking). Pure functions. Money is whole cents (integers) everywhere. SWC-safe: var + string concatenation.
//
// Bank account:  opening + cleared money in − cleared money out = statement closing
// Credit card:   opening (owed) + cleared charges − cleared payments = statement closing (new balance)
// A bank line's amount here is signed from the BANK FEED's point of view: + money in (a deposit / a card payment or refund),
// − money out (a withdrawal / a card charge).

export var MATCH_DAYS = 3;

// A one-click proposal must be more specific than the normal date-tolerant
// matching plan. Every saved line must have exactly one distinct PDF partner.
export function exactStatementFix(read, d) {
  if (!read || !read.checked || !d || !d.can_open_pdf || !d.rights?.reconcile ||
      !d.rights.payroll || d.archive?.reconciled || d.files?.length !== 1 ||
      !d.files[0].id || !d.files[0].sha256 || !d.prior || d.prior.effective !== 'reconciled' ||
      d.first_statement || d.statement?.changed_lines || !isCents(d.sum?.opening) ||
      d.sum.opening !== read.opening || !read.lines?.length) return null;
  var plan = autoReconcilePlan(read, d);
  if (!plan.ok || plan.independent || !plan.count) return null;
  var keys = new Map();
  for (var p of read.lines) {
    var k = p.date + '/' + p.amount;
    keys.set(k, (keys.get(k) || 0) + 1);
  }
  var lines = d.lines.filter(l => l.in_period && !l.duplicate);
  var ids = new Set(plan.add);
  if (lines.length !== read.lines.length || ids.size !== lines.length) return null;
  for (var line of lines) {
    var key = line.date + '/' + line.amount;
    if (!line.id || !ids.delete(line.id) || !keys.get(key) ||
        line.pending || line.later_statement_to || line.cleared || line.correction) return null;
    keys.set(key, keys.get(key) - 1);
  }
  return {
    statement: d.statement.id, revision: d.statement.revision, file: d.files[0].id,
    hash: d.files[0].sha256, opening: read.opening, closing: read.closing,
    lines: lines.map(l => [l.id, l.date, l.amount]).sort((a,b) => a[0].localeCompare(b[0]))
  };
}

export function sameStatementFix(expected, actual) {
  return !!expected && !!actual && ['statement','revision','file','hash','opening','closing'].every(k => expected[k] === actual[k]) &&
    JSON.stringify(expected.lines) === JSON.stringify(actual.lines);
}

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

export var STATUS_LABELS = { reconciled: 'Reconciled', recheck: 'Recheck', open: 'Not reconciled', none: 'No statement', archive: 'Reconciled (2025 archive)', archive_review: 'Archive: needs review',
  wave: 'Reconciled (Wave record)', note: 'Reconciled with a note' }; // v55.83-AHH: on KTC's Wave record / a difference left with a note
function basisOf(b) { return b === 'archive' || b === 'wave' || b === 'note' ? b : 'lines'; }

// ── v55.83-AHD: the 2025 KTC archive and the statements uploaded for its months ─────────────────────────────────────────────────
// Max 12 Dec 2026: "If something was previously reconciled and I upload the statements, just leave them as previously reconciled.
// There's no need to re-reconcile them again." Anything that does not agree shows "Recheck" with the concrete difference; nothing is
// made up (no plug entry, no line re-categorised, never "reconciled" only because an upload worked).
// The archive keeps ONE row per bank account (last 4) per CALENDAR month, so the archive month's own period is its 1st to its last day.
// A bank statement has its own dates (e.g. 1–30 May, then 31 May – 30 Jun; 1–29 Aug, then 30 Aug – 30 Sep; 1–28 Nov, then 29 Nov –
// 31 Dec). A statement is compared with the archive month it ENDS in, and only when its own dates line up with that month: it ends at
// most ARCHIVE_DATE_DAYS days before the month's last day and starts within ARCHIVE_DATE_DAYS days of the month's first day (either
// side). Nothing else is assumed: no statement is moved to another month, no date is changed.
export var ARCHIVE_DATE_DAYS = 3;
// 'YYYY-MM' → { from: 'YYYY-MM-01', to: the month's last day } (null for anything else)
export function archiveMonthDates(ym) {
  var m = /^(\d{4})-(\d{2})$/.exec(String(ym || '')); if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) { return null; }
  var last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).toISOString().substring(0, 10);
  return { from: m[1] + '-' + m[2] + '-01', to: last };
}
// do the statement's own dates line up with the archive month ym?
export function archiveDatesMatch(periodFrom, periodTo, ym) {
  var am = archiveMonthDates(ym); var f = dayNumber(periodFrom); var t = dayNumber(periodTo);
  if (!am || f === null || t === null || String(periodTo).substring(0, 7) !== ym) { return false; }
  var af = dayNumber(am.from); var at = dayNumber(am.to);
  return t <= at && at - t <= ARCHIVE_DATE_DAYS && Math.abs(f - af) <= ARCHIVE_DATE_DAYS;
}
// One statement against the archive month it ends in. st: { period_from, period_to, closing_minor }; arch: the archive month's own
// numbers { opening_minor, closing_minor } (only for a month the archive shows as reconciled), or null when they could not be read.
// → { state: 'agrees' | 'differs' | 'no_closing' | 'dates' | 'unavailable', month, archive_from, archive_to, period_from, period_to,
//     statement_closing_minor, archive_opening_minor, archive_closing_minor, difference_minor (statement − archive) }
export function archiveCheck(st, arch, ym) {
  var s = st || {}; var month = ym || String(s.period_to || '').substring(0, 7); var am = archiveMonthDates(month) || { from: null, to: null };
  var out = { state: 'unavailable', month: month, archive_from: am.from, archive_to: am.to, period_from: s.period_from || null, period_to: s.period_to || null,
    statement_closing_minor: isCents(s.closing_minor) ? s.closing_minor : null, archive_opening_minor: null, archive_closing_minor: null, difference_minor: null };
  if (arch && isCents(arch.opening_minor)) { out.archive_opening_minor = arch.opening_minor; }
  if (arch && isCents(arch.closing_minor)) { out.archive_closing_minor = arch.closing_minor; }
  if (!archiveDatesMatch(s.period_from, s.period_to, month)) { out.state = 'dates'; return out; }
  if (out.archive_closing_minor === null) { out.state = 'unavailable'; return out; }
  if (out.statement_closing_minor === null) { out.state = 'no_closing'; return out; }
  out.difference_minor = out.statement_closing_minor - out.archive_closing_minor;
  out.state = out.difference_minor === 0 ? 'agrees' : 'differs';
  return out;
}
// the amber "Recheck" note of a check (null when there is nothing to recheck: it agrees, or the archive numbers could not be read)
export function archiveNote(check) {
  var c = check || {};
  if (c.state === 'differs') {
    return 'Recheck: the closing on this statement (' + centsText(c.statement_closing_minor) + ') is not the 2025 archive closing (' + centsText(c.archive_closing_minor) +
      ') — difference ' + centsText(c.difference_minor) + '. The archive month stays reconciled; check the closing typed or the PDF.';
  }
  if (c.state === 'dates') {
    return 'Recheck: this statement runs ' + (c.period_from || '?') + ' to ' + (c.period_to || '?') + '; the 2025 archive month runs ' + (c.archive_from || '?') + ' to ' + (c.archive_to || '?') +
      '. The dates do not line up (more than ' + ARCHIVE_DATE_DAYS + ' days apart), so the closings were not compared.';
  }
  if (c.state === 'no_closing') {
    return 'Recheck: this statement has no closing balance yet, so it was not compared with the 2025 archive closing' + (c.archive_closing_minor === null ? '' : ' (' + centsText(c.archive_closing_minor) + ')') + '. Type the closing printed on the statement.';
  }
  return null;
}
export function archiveAgreeText(check) {
  var c = check || {};
  if (c.state === 'agrees') { return 'The closing on this statement equals the 2025 archive closing (' + centsText(c.archive_closing_minor) + ') to the cent, and its dates line up with the archive month.'; }
  if (c.state === 'unavailable') { return 'The 2025 archive closing could not be read right now, so this statement was not compared with it. The archive month stays reconciled.'; }
  return archiveNote(c) || '';
}
// What a screen shows for ONE statement. st: { status, effective, reconciled_basis }; check: its archive check when it ends in a month
// the 2025 archive shows as reconciled for the SAME account (the server decides that), else null.
// → { key: 'void' | 'recheck' | 'reconciled' | 'archive' | 'open', label, note (amber Recheck words or null), basis }
export var REOPENED_NOTE = 'Reopened by a person after it was reconciled: the 2025 archive no longer keeps it green. Reconcile it again, or accept it from the archive again on purpose.';
export function statementShownStatus(st, check) {
  var s = st || {}; var note = check ? archiveNote(check) : null;
  if (s.status === 'void' || s.effective === 'void') { return { key: 'void', label: 'Void', note: null, basis: null }; }
  if (s.effective === 'recheck') { return { key: 'recheck', label: STATUS_LABELS.recheck, note: note, basis: basisOf(s.reconciled_basis) }; }
  if (s.effective === 'reconciled') {
    var bs = basisOf(s.reconciled_basis);
    return { key: 'reconciled', label: bs === 'lines' ? STATUS_LABELS.reconciled : STATUS_LABELS[bs], note: note, basis: bs };
  }
  // v55.83-AHF (Codex 12 Dec follow-up): a statement a person deliberately REOPENED after it was reconciled is not kept green by the
  // 2025 archive — it shows as not reconciled, with the reason, until it is reconciled (or accepted from the archive) again.
  if (check && s.reopened === true && s.status === 'open') { return { key: 'open', label: STATUS_LABELS.open, note: REOPENED_NOTE, basis: null }; }
  if (check) { return { key: 'archive', label: STATUS_LABELS.archive, note: note, basis: null }; }
  return { key: 'open', label: STATUS_LABELS.open, note: null, basis: null };
}
// One cell of the grid (and of the Home board): the statements of ONE account that END in this month, and that account's 2025 archive
// month (or null). The archive's reconciled status is never dropped because a PDF was uploaded: an open statement in a reconciled
// archive month shows "Reconciled (2025 archive)"; when its numbers or dates do not agree, a separate amber note says what differs.
// → { status: 'recheck' | 'open' | 'archive' | 'reconciled' | 'archive_review' | 'none', id, count, note, basis, title }
export function monthCellStatus(list, archiveRow) {
  var l = (list || []).filter(function (s) { return s && s.effective !== 'void'; });
  var archOk = !!(archiveRow && archiveRow.status === 'reconciled');
  var archWords = archiveRow ? (archOk ? 'Reconciled in the 2025 KTC archive: ' + (Number(archiveRow.matched_count) || 0) + ' lines matched, difference ' + centsText(Number(archiveRow.difference_minor) || 0)
    : 'The 2025 KTC archive month needs review' + (isCents(archiveRow.difference_minor) && archiveRow.difference_minor ? ' (difference ' + centsText(archiveRow.difference_minor) + ')' : '')) : '';
  if (!l.length) {
    if (archiveRow) { return { status: archOk ? 'archive' : 'archive_review', id: null, count: 0, note: null, basis: null, title: archWords }; }
    return { status: 'none', id: null, count: 0, note: null, basis: null, title: '' };
  }
  var shown = l.map(function (s) { return { s: s, v: statementShownStatus(s, archOk && s.archive_check ? s.archive_check : null) }; });
  function first(k) { return shown.filter(function (x) { return x.v.key === k; })[0] || null; }
  var worst = first('recheck') || first('open') || first('archive') || first('reconciled') || shown[0];
  var notes = shown.map(function (x) { return x.v.note; }).filter(Boolean);
  var title = (archWords ? archWords + '\n' : '') + shown.map(function (x) {
    return x.s.period_from + ' to ' + x.s.period_to + ': ' + x.v.label + (x.s.files === 0 ? ' (no PDF)' : '') + (x.v.note ? ' — ' + x.v.note : '');
  }).join('\n');
  return { status: worst.v.key, id: worst.s.id, count: l.length, note: notes[0] || null, basis: worst.v.basis, title: title };
}

// ── v55.83-AHD Part 3: reconcile a just-uploaded statement by itself, ONLY when nothing is left to a person's judgement ────────────
// All of these must hold, or nothing is ticked and the reasons are listed in plain words:
//   · the PDF adds up (the reader's check: opening + in − out = closing on the PDF itself) and its closing is the statement's closing;
//   · its opening equals the previous statement's closing (the previous statement is reconciled; a first statement needs its typed
//     opening approved by a second person, as always);
//   · every PDF line pairs with exactly one Hub bank line (same amount, date within MATCH_DAYS days, one to one) and no other Hub line
//     could have been picked instead;
//   · after those ticks the difference is exactly 0.00.
// The database checks everything again when the ticks are saved and when it reconciles. Nothing here moves or re-categorises a line.
// read: the reader's answer for this account; d: the server's detail answer of the statement.
// → { ok: true, add: [Hub line ids], count, difference: 0 } | { ok: false, reasons: ['…'] }
function lineWords(l) { return String(l.date || '?') + ' ' + centsText(l.amount); }
export function canVerifyAfterOpen(d) {
  var st = d && d.statement, p = d && d.prior;
  return !!(st && st.status === 'open' && p && p.status === 'open' && p.effective === 'open' && p.verified_pdf === true &&
    !d.first_statement && !d.gap && !d.chain_break && dayNumber(st.period_from) - dayNumber(p.period_to) === 1 &&
    isCents(p.closing_minor) && st.closing_source === 'read' && st.opening_source !== 'typed' &&
    !st.changed_lines && d.files && d.files.length && !(d.prior_archive && d.prior_archive.reconciled));
}
export function autoReconcilePlan(read, d) {
  if (!d || !d.statement) { return { ok: false, reasons: ['The statement could not be read back.'] }; }
  var st = d.statement; var reasons = [];
  var independent = canVerifyAfterOpen(d);
  if (st.status !== 'open') { return { ok: false, reasons: ['The statement is ' + (st.status === 'reconciled' ? 'already reconciled' : st.status) + '.'] }; }
  if (!read) { return { ok: false, reasons: ['The PDF could not be read here, so its lines are not known. Tick the lines by hand.'] }; }
  var card = d.account && d.account.kind === 'card';
  if (!read.lastFour || !d.account || read.lastFour !== d.account.last_four) { reasons.push('the PDF account number does not match this Hub account'); }
  if (read.kind !== (card ? 'card' : 'bank')) { reasons.push('the PDF account type does not match this Hub account'); }
  if (read.periodFrom !== st.period_from || read.periodTo !== st.period_to) { reasons.push('the PDF dates do not match the saved statement period'); }
  if (read.unread) { reasons.push('some PDF lines could not be read completely'); }
  if (!isCents(read.closing)) { reasons.push('no closing balance could be read from the PDF'); }
  if (d.gap) { reasons.push('there is a gap or overlap after the previous statement period'); }
  if (!read.checked) { reasons.push('the lines read from the PDF do not add up to its closing balance (opening ' + (card ? '+ charges − payments' : '+ in − out') + ' ≠ closing), so they are only suggestions'); }
  if (!isCents(st.closing_minor)) { reasons.push('the statement has no closing balance'); }
  else if (isCents(read.closing) && read.closing !== st.closing_minor) { reasons.push('closing on the PDF ' + centsText(read.closing) + ' vs the closing saved ' + centsText(st.closing_minor)); }
  var opening = d.sum && isCents(d.sum.opening) ? d.sum.opening : null;
  if (d.first_statement) {
    if (opening === null || st.opening_source !== 'typed' || !st.opening_approved_by_name) { reasons.push('this is the first statement of the account: its opening balance must be typed once and approved by a second person'); }
  } else if (independent) {
    if (read.opening !== d.prior.closing_minor || read.checked !== true || !Array.isArray(read.lines)) {
      reasons.push('the verified PDF opening must equal the previous PDF closing');
    }
  } else if (d.prior && d.prior.effective !== 'reconciled') {
    reasons.push('the previous statement (ending ' + d.prior.period_to + ') is not reconciled yet');
  }
  if (!isCents(read.opening)) { reasons.push('no opening balance could be read from the PDF'); }
  else if (opening !== null && read.opening !== opening) { reasons.push('opening on the PDF ' + centsText(read.opening) + ' vs the previous closing ' + centsText(opening) + ' (difference ' + centsText(read.opening - opening) + ')'); }
  if (d.chain_break) { reasons.push('the opening balance does not match the previous statement’s closing balance'); }
  if (d.too_many_lines) { reasons.push('this account has too many bank lines in the period to match them here'); }
  if (d.payroll_hidden_count) { reasons.push('some lines are hidden from you (payroll), so they cannot be matched by amount here'); }
  var lines = d.lines || [];
  if (lines.some(function (l) { return l.cleared; }) || (d.missing_lines || []).length) { reasons.push('some lines are already ticked on this statement: finish it by hand'); }
  var hub = lines.filter(function (l) { return !l.cleared && !l.pending && !l.duplicate && !l.later_statement_to && isCents(l.amount); });
  var inPeriod = lines.filter(function (l) { return l.in_period && !l.pending && !l.duplicate; });
  var pdf = (read.lines || []).filter(function (l) { return l && isCents(l.amount) && dayNumber(l.date) !== null; });
  if (independent) {
    hub = hub.filter(function (h) { return h.in_period; });
    if (pdf.length !== inPeriod.length || hub.length !== pdf.length ||
        lines.some(function (l) { return l.in_period && l.pending && !l.duplicate; }) ||
        pdf.some(function (l) { return l.date < st.period_from || l.date > st.period_to; })) {
      reasons.push('with a previous month open, every current entry must have a separate PDF match on the exact date and amount');
    }
  }
  if (pdf.length !== (read.lines || []).length) { reasons.push('the PDF contains an invalid date or amount'); }
  var pairs = [];
  if (!pdf.length) {
    if (d.company === 'ktc' && !card && /\bPNC\b/i.test(d.account?.bank_name || '') && read.verifiedNoActivity !== true) {
      reasons.push('the PNC statement must confirm zero deposits and withdrawals before automatic reconciliation');
    }
    if (inPeriod.length) { reasons.push((read.checked && !read.unread ? 'the PDF shows no activity' : 'the reader could not verify the PDF entries') + ', but the Hub has ' + inPeriod.length + ' bank line' + (inPeriod.length === 1 ? '' : 's') + ' between ' + st.period_from + ' and ' + st.period_to); }
  } else if (!inPeriod.length && !hub.length) {
    reasons.unshift('PDF present. ' + pdf.length + ' statement ' + (pdf.length === 1 ? 'entry' : 'entries') + ', 0 Hub transactions for ' + st.period_from + ' to ' + st.period_to + '. Sync the bank or import the transactions for this account and retry.');
  } else {
    var cand = pdf.map(function (r) {
      var rd = dayNumber(r.date);
      return hub.filter(function (h) { var hd = dayNumber(h.date); return h.amount === r.amount && hd !== null && (independent ? h.date === r.date : Math.abs(hd - rd) <= MATCH_DAYS); });
    });
    var none = pdf.filter(function (r, i) { return !cand[i].length; });
    // Nearby equal amounts need a separate, exact signed amount + date on
    // both sides for every candidate. An unmatched copy must still stop here.
    var exactIds = new Set();
    var pdfKeys = new Map();
    pdf.forEach(function (r) {
      var k = r.date + '/' + r.amount;
      pdfKeys.set(k, (pdfKeys.get(k) || 0) + 1);
    });
    cand.forEach(function (c, i) {
      var row = pdf[i];
      var sameDay = c.filter(function (h) { return h.date === row.date; });
      // Identical same-day entries represent the whole group. Only clear
      // them together when the PDF count equals the distinct Hub row count.
      if (sameDay.length === pdfKeys.get(row.date + '/' + row.amount) &&
          sameDay.every(function (h) { return !!h.id; }) &&
          new Set(sameDay.map(function (h) { return h.id; })).size === sameDay.length) {
        sameDay.forEach(function (h) { exactIds.add(h.id); });
      }
    });
    var ambiguous = cand.find(function (c, i) {
      return c.length > 1 && (!c.some(function (h) { return h.date === pdf[i].date; }) ||
        !c.every(function (h) { return exactIds.has(h.id); }));
    });
    if (ambiguous) {
      reasons.push('multiple possible Hub matches for ' + centsText(Math.abs(ambiguous[0].amount)) +
        (ambiguous[0].amount < 0 ? ' out' : ' in') + ' on ' + ambiguous.slice(0, 4).map(function (h) { return h.date; }).join(', ') +
        (ambiguous.length > 4 ? ' and more dates' : '') + '. Open the PDF and compare the dates and descriptions. Tick each verified line once, then Save ticks. Reconcile only after the remaining amount is zero');
    }
    if (none.length) { reasons.push(none.length + ' PDF line' + (none.length === 1 ? '' : 's') + ' with no Hub line (same amount, ' + (independent ? 'exact date' : 'within ' + MATCH_DAYS + ' days') + '): ' + none.slice(0, 5).map(lineWords).join(', ') + (none.length > 5 ? ' …' : '')); }
    pairs = autoMatch(pdf, hub, independent ? 0 : MATCH_DAYS);
    var used = {}; var gotRead = {};
    pairs.forEach(function (p) { used[p.id] = true; gotRead[p.read] = true; });
    var unmatched = inPeriod.filter(function (h) { return !used[h.id]; });
    if (unmatched.length) {
      reasons.push(unmatched.length + ' Hub ' + (unmatched.length === 1 ? 'entry has' : 'entries have') +
        ' no separate PDF match. Compare dates and amounts in Open PDF before clearing these lines.');
    }
    var short = pdf.filter(function (r, i) { return cand[i].length && !gotRead[i]; });
    if (short.length) { reasons.push(short.length + ' PDF line' + (short.length === 1 ? '' : 's') + ' could not each get their own Hub line: ' + short.slice(0, 5).map(lineWords).join(', ') + (short.length > 5 ? ' …' : '')); }
    var spare = {};
    cand.forEach(function (c) { c.forEach(function (h) { if (!used[h.id]) { spare[h.amount] = (spare[h.amount] || 0) + 1; } }); });
    Object.keys(spare).forEach(function (amt) {
      reasons.push('more than one Hub line of ' + centsText(Number(amt)) + ' within ' + MATCH_DAYS + ' days of the same PDF line (' + spare[amt] + ' more could have been picked) — tick by hand');
    });
  }
  if (reasons.length) { return { ok: false, reasons: reasons }; }
  var byId = {}; hub.forEach(function (h) { byId[h.id] = h; });
  var sum = reconcileSum(card ? 'card' : 'bank', opening, st.closing_minor, pairs.map(function (p) { return { amount: byId[p.id].amount }; }));
  if (sum.difference !== 0) { return { ok: false, reasons: ['after ticking the matched lines the difference would be ' + centsText(sum.difference) + ', not 0.00'] }; }
  return { ok: true, ...(independent ? { independent: true } : {}), add: pairs.map(function (p) { return p.id; }), count: pairs.length, difference: 0 };
}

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

// v55.83-AHG — Compare a bank / card statement with the Hub, line by line (Max 13 Dec 2026: "it needs to compare the hub with the
// statement and show possible concerns and differences to look at and to show what is right").
//
// Pure functions only (the screen and the tests use the same rule). Nothing here saves, ticks, moves or changes anything.
//   · The statement side: the lines read from the PDF in the browser (date, amount, and the words of the line — the words never leave
//     the browser), its opening and closing.
//   · The Hub side: what the Hub holds for the same account and days. KTC up to 31 Oct 2026 → KTC's Wave record kept in the Hub (the
//     Hub's live bank feed for some accounts only starts in 2026); KTC from 1 Nov 2026, Nextrade, RTM and cards → the Hub bank feed.
//     The server decides which (statement-portal-server.js, action compare_lines).
//
// The groups:
//   match      same amount, dated within 3 days, one to one → what is right
//   missing    on the statement, not in the Hub
//   extra      in the Hub (dated on the statement's days), not on the statement
//   close      same money but something differs: the same amount 4–10 days apart (date_off), one statement line = 2 or 3 Hub lines
//              on the same days (split) or the other way round (split_pdf), the same day with a slightly different amount
//              (amount_off), or matched but the Hub dates it outside the statement's days, so it counts in another month (outside)
// Every group carries its effect on the difference, so the list always explains the whole difference between the statement's net
// change and the Hub's net change for the same days.

export var MATCH_DAYS = 3;
export var NEAR_DAYS = 10;
var SPLIT_DAYS = 3;
var SPLIT_POOL = 24;
var AMOUNT_OFF_SHARE = 0.05;

function isCents(n) { return typeof n === 'number' && Number.isSafeInteger(n) && Math.abs(n) <= 99999999999999; }
function dayNumber(d) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d || ''))) { return null; } var t = Date.parse(d + 'T00:00:00Z'); return isNaN(t) ? null : Math.round(t / 86400000); }
export function addDays(d, n) { var t = Date.parse(d + 'T00:00:00Z'); if (isNaN(t)) { return null; } return new Date(t + n * 86400000).toISOString().substring(0, 10); }
export function money(minor) {
  if (!isCents(minor)) { return '—'; }
  var neg = minor < 0; var a = Math.abs(minor);
  var whole = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '−' : '') + whole + '.' + ('0' + (a % 100)).slice(-2);
}
function sumOf(list) { return list.reduce(function (s, x) { return s + (isCents(x.amount) ? x.amount : 0); }, 0); }
function inOf(list) { return list.reduce(function (s, x) { return s + (isCents(x.amount) && x.amount > 0 ? x.amount : 0); }, 0); }
function outOf(list) { return list.reduce(function (s, x) { return s + (isCents(x.amount) && x.amount < 0 ? -x.amount : 0); }, 0); }
function within(d, from, to) { return !!d && d >= from && d <= to; }

// What a line is called, in plain words: money in / money out (a card: payment or credit / charge)
export function lineKind(amount, card) {
  if (!isCents(amount)) { return 'line'; }
  if (card) { return amount > 0 ? 'payment or credit' : 'charge'; }
  return amount > 0 ? 'money in' : 'money out';
}
function lineWords(l, card) { return l.date + ', ' + lineKind(l.amount, card) + ' ' + money(Math.abs(l.amount)) + (l.text ? ' (' + String(l.text).substring(0, 60) + ')' : ''); }

// sums of 2 or 3 lines out of a small pool equal to a target (the first one found, nearest dates first)
function findSplit(target, pool) {
  var n = Math.min(pool.length, SPLIT_POOL);
  for (var a = 0; a < n; a++) {
    for (var b = a + 1; b < n; b++) {
      if (pool[a].amount + pool[b].amount === target) { return [pool[a], pool[b]]; }
    }
  }
  for (var x = 0; x < n; x++) {
    for (var y = x + 1; y < n; y++) {
      for (var z = y + 1; z < n; z++) {
        if (pool[x].amount + pool[y].amount + pool[z].amount === target) { return [pool[x], pool[y], pool[z]]; }
      }
    }
  }
  return null;
}

// input:
//   kind:   'bank' | 'card'
//   period: { from, to }                       the statement's days
//   pdf:    { opening, closing, lines: [{ date, amount, text }], checked, unread }   (amount: cents, + money in / payment, − money out / charge)
//   hub:    [{ id, date, amount, text, source, category }]   the Hub lines of the same account, period ± 10 days
//   saved:  { opening, closing, prior_closing, prior_to }   (cents or null) what the Hub has saved for this statement
//   cross:  optional [{ id, date, amount }] — the other Hub source (the bank feed beside the Wave record), for "also in the bank feed"
//   cross_from: the first day the other source has lines (before it, nothing is said)
// → { status: 'agrees' | 'differs' | 'unreadable', statement: {...}, hub: {...}, difference, rows: [...], groups: {...}, concerns: [...] }
export function compareStatement(input) {
  var x = input || {}; var card = x.kind === 'card';
  var period = x.period || {}; var from = period.from; var to = period.to;
  var pdf = x.pdf || {}; var saved = x.saved || {};
  var pdfLines = (pdf.lines || []).filter(function (l) { return l && isCents(l.amount) && dayNumber(l.date) !== null; })
    .map(function (l, i) { return { k: 'p' + i, date: l.date, amount: l.amount, text: l.text ? String(l.text) : '' }; });
  var hubAll = (x.hub || []).filter(function (h) { return h && h.id && isCents(h.amount) && dayNumber(h.date) !== null; })
    .map(function (h) { return { k: 'h' + h.id, id: h.id, date: h.date, amount: h.amount, text: h.text ? String(h.text) : '', source: h.source || 'feed', category: h.category || null, ref: h.ref || null }; });
  var lo = addDays(from, -NEAR_DAYS); var hi = addDays(to, NEAR_DAYS);
  var hub = hubAll.filter(function (h) { return within(h.date, lo, hi); });
  var usedP = {}; var usedH = {}; var rows = [];

  function free(list, used) { return list.filter(function (l) { return !used[l.k]; }); }
  function gap(a, b) { return Math.abs(dayNumber(a) - dayNumber(b)); }

  // 1. exact: same amount, within 3 days, one to one (nearest first; a Hub line on the statement's days before one outside them)
  var pairs = [];
  pdfLines.forEach(function (p) {
    hub.forEach(function (h) {
      if (h.amount !== p.amount) { return; }
      var g = gap(p.date, h.date); if (g > MATCH_DAYS) { return; }
      pairs.push({ p: p, h: h, g: g, out: within(h.date, from, to) ? 0 : 1 });
    });
  });
  pairs.sort(function (a, b) { return a.g - b.g || a.out - b.out || (a.p.k < b.p.k ? -1 : 1) || (a.h.k < b.h.k ? -1 : 1); });
  pairs.forEach(function (q) {
    if (usedP[q.p.k] || usedH[q.h.k]) { return; }
    usedP[q.p.k] = true; usedH[q.h.k] = true;
    if (within(q.h.date, from, to)) { rows.push({ group: 'match', type: 'match', pdf: [q.p], hub: [q.h] }); }
    else { rows.push({ group: 'close', type: 'outside', pdf: [q.p], hub: [q.h] }); }
  });

  // 2. the same amount, 4–10 days apart
  var near = [];
  free(pdfLines, usedP).forEach(function (p) {
    free(hub, usedH).forEach(function (h) {
      if (h.amount !== p.amount) { return; }
      var g = gap(p.date, h.date); if (g > NEAR_DAYS) { return; }
      near.push({ p: p, h: h, g: g });
    });
  });
  near.sort(function (a, b) { return a.g - b.g || (a.p.k < b.p.k ? -1 : 1) || (a.h.k < b.h.k ? -1 : 1); });
  near.forEach(function (q) {
    if (usedP[q.p.k] || usedH[q.h.k]) { return; }
    usedP[q.p.k] = true; usedH[q.h.k] = true;
    rows.push({ group: 'close', type: 'date_off', pdf: [q.p], hub: [q.h] });
  });

  // 3. one statement line = 2 or 3 Hub lines (same sign, within 3 days), and the other way round
  free(pdfLines, usedP).forEach(function (p) {
    var pool = free(hub, usedH).filter(function (h) { return (h.amount > 0) === (p.amount > 0) && gap(p.date, h.date) <= SPLIT_DAYS; })
      .sort(function (a, b) { return gap(p.date, a.date) - gap(p.date, b.date) || (a.k < b.k ? -1 : 1); });
    var got = findSplit(p.amount, pool);
    if (got) { usedP[p.k] = true; got.forEach(function (h) { usedH[h.k] = true; }); rows.push({ group: 'close', type: 'split', pdf: [p], hub: got }); }
  });
  free(hub, usedH).forEach(function (h) {
    if (usedH[h.k]) { return; }
    var pool = free(pdfLines, usedP).filter(function (p) { return (h.amount > 0) === (p.amount > 0) && gap(p.date, h.date) <= SPLIT_DAYS; })
      .sort(function (a, b) { return gap(h.date, a.date) - gap(h.date, b.date) || (a.k < b.k ? -1 : 1); });
    var got = findSplit(h.amount, pool);
    if (got) { usedH[h.k] = true; got.forEach(function (p) { usedP[p.k] = true; }); rows.push({ group: 'close', type: 'split_pdf', pdf: got, hub: [h] }); }
  });

  // 4. the same day (±1), same direction, a slightly different amount — only when it is the ONE candidate both ways
  var leftP = free(pdfLines, usedP); var leftH = free(hub, usedH).filter(function (h) { return within(h.date, from, to); });
  function closeAmt(p, h) { return (h.amount > 0) === (p.amount > 0) && gap(p.date, h.date) <= 1 && Math.abs(h.amount - p.amount) <= Math.max(100, Math.round(Math.abs(p.amount) * AMOUNT_OFF_SHARE)); }
  leftP.forEach(function (p) {
    var hs = leftH.filter(function (h) { return !usedH[h.k] && closeAmt(p, h); });
    if (hs.length !== 1) { return; }
    var back = leftP.filter(function (q) { return !usedP[q.k] && closeAmt(q, hs[0]); });
    if (back.length !== 1) { return; }
    usedP[p.k] = true; usedH[hs[0].k] = true;
    rows.push({ group: 'close', type: 'amount_off', pdf: [p], hub: [hs[0]] });
  });

  // 5. what is left
  free(pdfLines, usedP).forEach(function (p) { rows.push({ group: 'missing', type: 'missing', pdf: [p], hub: [] }); });
  free(hub, usedH).forEach(function (h) { if (within(h.date, from, to)) { rows.push({ group: 'extra', type: 'extra', pdf: [], hub: [h] }); } });

  // each row's effect on the difference (statement − Hub, the statement's days only)
  rows.forEach(function (r) {
    var p = sumOf(r.pdf); var hIn = sumOf(r.hub.filter(function (h) { return within(h.date, from, to); }));
    r.effect = p - hIn;
    r.date = (r.pdf[0] || r.hub[0]).date;
    r.amount = r.pdf.length ? sumOf(r.pdf) : sumOf(r.hub);
  });
  var order = { missing: 0, extra: 1, close: 2, match: 3 };
  rows.sort(function (a, b) { return order[a.group] - order[b.group] || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || Math.abs(b.amount) - Math.abs(a.amount); });

  // cross-check against the other Hub source (the bank feed beside the Wave record) — said only from the day it has lines
  var cross = (x.cross || []).filter(function (c) { return c && isCents(c.amount) && dayNumber(c.date) !== null; });
  var crossFrom = x.cross_from || null; var crossUsed = {};
  if (crossFrom) {
    rows.forEach(function (r) {
      var line = r.pdf[0] || r.hub[0]; if (!line || line.date < crossFrom) { return; }
      var hit = cross.filter(function (c, i) { return !crossUsed[i] && c.amount === r.amount && gap(c.date, line.date) <= MATCH_DAYS; })[0];
      if (hit) { crossUsed[cross.indexOf(hit)] = true; r.cross = 'also in the bank feed'; } else { r.cross = 'not in the bank feed'; }
    });
  }

  var hubIn = hub.filter(function (h) { return within(h.date, from, to); });
  var st = {
    opening: isCents(pdf.opening) ? pdf.opening : (isCents(saved.opening) ? saved.opening : null),
    closing: isCents(pdf.closing) ? pdf.closing : (isCents(saved.closing) ? saved.closing : null),
    money_in: inOf(pdfLines), money_out: outOf(pdfLines), net: sumOf(pdfLines), count: pdfLines.length
  };
  var hb = { money_in: inOf(hubIn), money_out: outOf(hubIn), net: sumOf(hubIn), count: hubIn.length };
  var expectedNet = isCents(st.opening) && isCents(st.closing) ? (card ? st.opening - st.closing : st.closing - st.opening) : null;
  // a card statement's balance goes up with charges: closing = opening + charges − payments, i.e. opening − (signed lines).
  // hub_opening: the Hub's own balance for the account the day before the statement (KTC's Wave record), when the server has one.
  var hubOpening = isCents(saved.hub_opening) ? saved.hub_opening : null;
  hb.opening = hubOpening;
  var base = hubOpening !== null ? hubOpening : st.opening;
  hb.closing = isCents(base) ? (card ? base - hb.net : base + hb.net) : null;
  var groups = { match: [], missing: [], extra: [], close: [] };
  rows.forEach(function (r) { groups[r.group].push(r); });
  var difference = st.net - hb.net;

  // the concerns, worst (largest money) first, in plain words
  var concerns = [];
  // row: the comparison row the concern is about (null for the whole statement); kind: what it is (v55.83-AHH: diagnose() reads it)
  function add(level, amount, text, row, kind) { concerns.push({ level: level, amount: Math.abs(amount || 0), text: text, row: row || null, kind: kind || (row ? row.type : null) }); }
  var quiet = pdf.verifiedNoActivity === true && pdf.checked === true && !pdf.unread && expectedNet === 0 &&
    isCents(pdf.opening) && pdf.opening === pdf.closing && pdf.periodFrom === from && pdf.periodTo === to;
  if (!quiet && !pdfLines.length && !(pdf.lines || []).length) { add('gap', 0, 'No lines could be read from the PDF, so nothing was compared. Open the PDF and check it, or type the lines.', null, 'no_lines'); }
  if (pdf.unread) { add('gap', 0, pdf.unread + ' line' + (pdf.unread === 1 ? '' : 's') + ' on the PDF could not be read, so they are missing from this comparison.', null, 'unread'); }
  if (expectedNet !== null && pdfLines.length && expectedNet !== st.net) {
    add('gap', expectedNet - st.net, 'The lines read from the PDF add up to ' + money(st.net) + ', but the PDF’s closing minus opening is ' + money(expectedNet) + ': ' + money(expectedNet - st.net) + ' of lines were not read. Check the PDF.', null, 'pdf_sum');
  }
  if (isCents(saved.prior_closing) && isCents(st.opening) && saved.prior_closing !== st.opening) {
    add('gap', st.opening - saved.prior_closing, 'The opening on this statement (' + money(st.opening) + ') is not the previous statement’s closing (' + money(saved.prior_closing) + (saved.prior_to ? ', ending ' + saved.prior_to : '') + '): difference ' + money(st.opening - saved.prior_closing) + '. A statement may be missing, or a closing is wrong.', null, 'prior_chain');
  }
  if (hubOpening !== null && isCents(st.opening) && hubOpening !== st.opening) {
    add('gap', st.opening - hubOpening, 'Before this statement the Hub has ' + money(hubOpening) + ' on this account' + (saved.hub_opening_words ? ' (' + saved.hub_opening_words + ')' : '') + ', but the statement opens at ' + money(st.opening) + ': difference ' + money(st.opening - hubOpening) + '. Something before ' + from + ' differs — check the earlier months too.', null, 'hub_opening');
  }
  if (isCents(saved.closing) && isCents(pdf.closing) && saved.closing !== pdf.closing) {
    add('check', pdf.closing - saved.closing, 'The closing saved for this statement (' + money(saved.closing) + ') is not the closing on the PDF (' + money(pdf.closing) + ').', null, 'saved_closing');
  }
  rows.forEach(function (r) {
    var p = r.pdf[0]; var h = r.hub[0];
    if (r.type === 'missing') { add('gap', r.effect, (r.cross === 'also in the bank feed' ?
      'On the statement and in the bank feed, missing from Wave: ' : 'On the statement, not in the Hub: ') + lineWords(p, card) + '.', r); }
    else if (r.type === 'extra') { add('gap', r.effect, 'Hub entry without a matching PDF line: ' + lineWords(h, card) + '.', r); }
    else if (r.type === 'date_off') { add('check', r.amount, 'Same amount, ' + gap(p.date, h.date) + ' days apart: ' + money(Math.abs(r.amount)) + ' is ' + p.date + ' on the statement and ' + h.date + ' in the Hub.' + (within(h.date, from, to) ? '' : ' The Hub counts it outside this statement’s days.'), r); }
    else if (r.type === 'outside') { add('check', r.amount, 'Counts in another month in the Hub: ' + money(Math.abs(r.amount)) + ' is ' + p.date + ' on the statement but ' + h.date + ' in the Hub.', r); }
    else if (r.type === 'split') { add('info', 0, 'One statement line of ' + money(Math.abs(p.amount)) + ' on ' + p.date + ' is ' + r.hub.length + ' lines in the Hub (' + r.hub.map(function (x) { return money(Math.abs(x.amount)); }).join(' + ') + '). The total agrees.', r); }
    else if (r.type === 'split_pdf') { add('info', 0, 'One Hub line of ' + money(Math.abs(h.amount)) + ' on ' + h.date + ' is ' + r.pdf.length + ' lines on the statement (' + r.pdf.map(function (x) { return money(Math.abs(x.amount)); }).join(' + ') + '). The total agrees.', r); }
    else if (r.type === 'amount_off') { add('gap', r.effect, 'Same day, different amount: ' + money(Math.abs(p.amount)) + ' on the statement, ' + money(Math.abs(h.amount)) + ' in the Hub (' + h.date + ') — difference ' + money(Math.abs(p.amount - h.amount)) + '.', r); }
  });
  var rank = { gap: 0, check: 1, info: 2 };
  concerns.sort(function (a, b) { return rank[a.level] - rank[b.level] || b.amount - a.amount; });

  var unreadable = !quiet && !pdfLines.length && !(pdf.lines || []).length;
  var agrees = !unreadable && difference === 0 && !groups.missing.length && !groups.extra.length &&
    !rows.some(function (r) { return r.type === 'amount_off' || r.type === 'date_off' || r.type === 'outside'; }) &&
    !concerns.some(function (c) { return c.level === 'gap'; });
  return { status: unreadable ? 'unreadable' : agrees ? 'agrees' : 'differs', card: card, period: { from: from, to: to },
    statement: st, hub: hb, difference: difference, expected_net: expectedNet, rows: rows, groups: groups, concerns: concerns,
    counts: { match: groups.match.length, missing: groups.missing.length, extra: groups.extra.length, close: groups.close.length },
    // v55.83-AHH — the Hub lines further away (up to 45 days), only to find a line the Hub dates in another month
    far: hubAll.filter(function (h) { return !within(h.date, lo, hi); }) };
}

// The headline in one sentence
export function compareHeadline(c) {
  if (!c) { return ''; }
  if (c.status === 'unreadable') { return 'Nothing was compared: no lines could be read from the PDF.'; }
  if (c.status === 'agrees' && !c.statement.count) { return 'No activity. The opening and closing balances agree.'; }
  if (c.status === 'agrees') { return 'Agrees: all ' + c.counts.match + ' statement lines match the Hub one to one, and the totals are equal to the cent.'; }
  var parts = [];
  if (c.counts.missing) { parts.push(c.counts.missing + ' on the statement but not in the Hub'); }
  if (c.counts.extra) { parts.push(c.counts.extra + (c.concerns.some(function (v) { return v.kind === 'pdf_sum' || v.kind === 'unread'; }) ? ' in the Hub without a matching line in the PDF reading' : ' in the Hub but not on the statement')); }
  if (c.counts.close) { parts.push(c.counts.close + ' close but different'); }
  return c.counts.match + ' line' + (c.counts.match === 1 ? '' : 's') + ' match' + (c.counts.match === 1 ? 'es' : '') + '. To look at: ' + (parts.join('; ') || 'the totals') +
    '. The statement’s net change is ' + money(c.statement.net) + ', the Hub’s is ' + money(c.hub.net) + ' — difference ' + money(c.difference) + '.';
}

// ── v55.83-AHH: why each difference happens, and the suggested fix ───────────────────────────────────────────────────────────────
// Max 13 Dec 2026: "you should be able to tell me where the issue is and what your suggestion to do. And I either go with your
// suggestion and you do it and fix it, or I do it, or I fix it manually on the way I see it. But you have to give me a suggestion on why
// it's happening". Each item of "To look at" gets: why (in plain words), the suggested fix (one button, or what to do when no button
// can do it safely), and the other ways. Pure: the screen runs the fix through the server, which checks everything again.
//   ctx.own_accounts  KTC's bank / card account names in Wave (a line booked to one of them is money moved between own accounts)
//   ctx.neighbours    [{ position: 'before' | 'after', period_from, period_to, lines: [{ date, amount }] | null }] the statements next to
//                     this one, read from their PDFs in the browser (null: not read)
//   ctx.prior         { id, period_to, status } the previous statement, or null
//   ctx.can_fix       the person may fix KTC Wave lines from this statement; ctx.fix_range { from, to } the days a fix may touch
//   ctx.source        'wave' | 'wave+feed' | 'feed'
export var TWIN_DAYS = 5;
// A debit cannot stand in for a refund. An opposite amount is only safe
// when a separate, exact PDF row accounts for it in this same book.
export function blocksStatementAdd(line, pdfLines, candidates) {
  var seen = new Set();
  var counts = new Map();
  pdfLines.forEach(function (p) {
    if (p.amount !== -line.amount) return;
    counts.set(p.date, (counts.get(p.date) || 0) + 1);
  });
  return candidates.some(function (h) {
    if (!h || Math.abs(h.amount) !== Math.abs(line.amount) ||
        Math.abs(dayNumber(h.date) - dayNumber(line.date)) > NEAR_DAYS) return false;
    if (h.amount === line.amount) return true;
    if (h.id && seen.has(h.id)) return false;
    if (h.id) seen.add(h.id);
    var available = counts.get(h.date) || 0;
    if (!available) return true;
    counts.set(h.date, available - 1);
    return false;
  });
}
export function canAddOnDate(view, day, bankView) {
  if (!view || !view.can_add_line) return false;
  if (view.source === 'feed' || (view.wave_last_day && day > view.wave_last_day)) return true;
  return !!(bankView && view.cross_from && day >= view.cross_from);
}
var FAR_FIX_DAYS = 62;
function monthWords(d) {
  var m = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var n = Number(String(d).substring(5, 7)); return (m[n - 1] || '') + ' ' + String(d).substring(0, 4);
}
export function isTransferLine(h, own) {
  if (!h) { return false; }
  var cat = String(h.category || '');
  if (/^created transfer/i.test(String(h.text || '')) || /transfer/i.test(cat)) { return true; }
  return (own || []).some(function (n) { return n && cat.indexOf(n) >= 0; });
}
export function diagnose(c, ctx) {
  var x = ctx || {}; if (!c) { return []; }
  var card = c.card; var own = x.own_accounts || []; var range = x.fix_range || null;
  function gapDays(a, b) { return Math.abs(dayNumber(a) - dayNumber(b)); }
  function inRange(d) { return !!range && !!d && d >= range.from && d <= range.to; }
  function txnOf(h) { return h && h.ref && h.ref.wave_transaction_id ? String(h.ref.wave_transaction_id) : null; }
  function fixable(h) { return !!(x.can_fix && h && h.source === 'wave' && txnOf(h) && inRange(h.date)); }
  function amt(v) { return money(Math.abs(v)); }
  function hubWords(h) { return h.date + ' ' + lineKind(h.amount, card) + ' ' + amt(h.amount) + (h.text ? ' “' + String(h.text).substring(0, 60) + '”' : '') + (h.category ? ' booked to ' + h.category : ''); }
  function excludeFix(out, keep, label, effect) {
    return { action: 'exclude', wave_transaction_id: txnOf(out), keep_transaction_id: keep ? txnOf(keep) : null, line: out, label: label, effect: effect,
      reason: 'Statement ' + c.period.from + ' to ' + c.period.to + ': ' + label };
  }
  function dateFix(h, d, label, effect) {
    return { action: 'date', wave_transaction_id: txnOf(h), counts_on: d, line: h, label: label, effect: effect,
      reason: 'Statement ' + c.period.from + ' to ' + c.period.to + ': ' + label };
  }
  function others(h) {
    var list = [];
    if (fixable(h)) {
      list.push({ action: 'date', wave_transaction_id: txnOf(h), line: h, label: 'Change the Hub date of this line…' });
      list.push({ action: 'exclude', wave_transaction_id: txnOf(h), line: h, label: 'Take this line out of the Hub…' });
    }
    return list;
  }
  var noteAlt = { action: 'note', label: 'Reconcile with a note (the difference stays, your note says why)…' };
  // matched Hub lines (a twin of an extra line is one of these)
  var matched = [];
  c.rows.forEach(function (r) { if (r.group === 'match' || r.type === 'outside' || r.type === 'date_off') { r.hub.forEach(function (h) { matched.push({ h: h, p: r.pdf[0] || null }); }); } });
  var usedTwin = {};

  var items = c.concerns.map(function (con) {
    var r = con.row; var it = { level: con.level, amount: con.amount, what: con.text, kind: con.kind, why: '', suggest: null, alts: [], row: r };
    var p = r && r.pdf[0]; var h = r && r.hub[0];
    if (con.kind === 'extra') {
      // A PDF extraction gap can explain an apparent extra line. Check the signed amount before suggesting a removal.
      if (h.source === 'feed' && isCents(c.expected_net) && c.statement && isCents(c.statement.net) &&
          c.expected_net - c.statement.net === h.amount && h.amount !== 0 && c.concerns.some(function (v) { return v.kind === 'pdf_sum'; })) {
        it.why = 'The amount and direction of this transaction match the gap in the PDF totals. The reader may have missed the line.';
        it.suggest = { action: 'none', label: 'Check the original PDF for ' + amt(h.amount) + ' near ' + h.date +
          '. If the line is there and matches, keep the bank entry and tick it manually. Only edit it if the bank entry is wrong.' };
        return it;
      }
      if (c.concerns.some(function (v) { return v.kind === 'pdf_sum' || v.kind === 'unread' || v.kind === 'no_lines'; })) {
        it.why = 'The PDF reading is incomplete. An unmatched line may still be printed on the statement.';
        it.suggest = { action: 'none', label: 'Open the original PDF and look for ' + amt(h.amount) + ' near ' + h.date + '. Check the description and direction. Keep matching entries, including both sides of any reversal.' };
        return it;
      }
      // 1. the same money twice: a matched Hub line of the same amount within 5 days
      var twins = matched.filter(function (m) { return !usedTwin[m.h.k] && m.h.k !== h.k && m.h.amount === h.amount && gapDays(m.h.date, h.date) <= TWIN_DAYS; })
        .sort(function (a, b) { return gapDays(a.h.date, h.date) - gapDays(b.h.date, h.date); });
      var tw = twins[0];
      if (tw) {
        usedTwin[tw.h.k] = true;
        var t = tw.h; var hT = isTransferLine(h, own); var tT = isTransferLine(t, own);
        var outL = h; var keepL = t;
        if (hT && !tT) { outL = t; keepL = h; }
        it.why = 'The Hub has this ' + amt(h.amount) + ' twice: ' + hubWords(h) + ', and ' + hubWords(t) + '. The bank shows it once' + (tw.p ? ', on ' + tw.p.date : '') + '.' +
          (hT !== tT ? ' The transfer is the right one: it moves the money to the other account, the way QuickBooks and Wave book a card payment or a move between own accounts (never as income or an expense). The copy booked to ' + (outL.category || 'another account') + ' counts the same money a second time.'
            : ' One of the two is a copy (entered twice, or once by hand and once from the bank download).');
        var effect = 'This line then agrees with the statement' + (outL.category && !isTransferLine(outL, own) ? ', and ' + outL.category + ' goes down by ' + amt(h.amount) + ' (the tax reports follow)' : '') + '.' + (keepL !== outL ? ' The ' + keepL.date + ' line stays.' : '');
        if (fixable(outL)) {
          it.suggest = excludeFix(outL, keepL, 'Take out the ' + outL.date + ' copy' + (outL.category ? ' booked to ' + outL.category : '') + ' (same money as the ' + keepL.date + ' line)', effect);
        } else {
          it.editTarget = outL;
          if (outL.source === 'feed' && keepL.source === 'feed' && twins.length === 1 && outL.id !== keepL.id) {
            it.keepForReview = keepL;
          }
          it.suggest = { action: 'none', label: outL.source === 'feed' ? 'Compare both entries with the PDF. If the ' + outL.date + ' entry is a duplicate, remove only that copy from reconciliation.' : 'Take out the ' + outL.date + ' copy — it cannot be done from here (outside 1 Jan – 31 Oct 2026, or no right to fix).' };
        }
        it.alts = others(h).concat(outL !== h ? others(outL).filter(function (a) { return a.action === 'date'; }) : []).concat([noteAlt]);
        return it;
      }
      // 2. on the statement before or after this one
      var nbHit = null;
      (x.neighbours || []).forEach(function (nb) {
        if (!nb || !nb.lines) { return; }
        nb.lines.forEach(function (q) {
          if (q && q.amount === h.amount && (!nbHit || gapDays(q.date, h.date) < gapDays(nbHit.line.date, h.date))) { nbHit = { nb: nb, line: q }; }
        });
      });
      if (nbHit) {
        it.why = 'This ' + amt(h.amount) + ' is not on this statement, but the statement ' + (nbHit.nb.position === 'before' ? 'before' : 'after') + ' this one (' + nbHit.nb.period_from + ' to ' + nbHit.nb.period_to + ') has ' +
          lineKind(nbHit.line.amount, card) + ' ' + amt(nbHit.line.amount) + ' on ' + nbHit.line.date + '. If that is this line, the Hub dates it ' + h.date + ', so it counts in the wrong month.';
        if (fixable(h) && inRange(nbHit.line.date) && gapDays(nbHit.line.date, h.date) <= FAR_FIX_DAYS) {
          it.suggest = dateFix(h, nbHit.line.date, 'Change the Hub date of this ' + amt(h.amount) + ' from ' + h.date + ' to ' + nbHit.line.date + ' (the bank’s date)', 'It then counts in ' + monthWords(nbHit.line.date) + ', where the bank has it.');
        } else {
          it.suggest = { action: 'none', label: 'Change its date to ' + nbHit.line.date + ' — it cannot be done from here (outside 1 Jan – 31 Oct 2026, a bank feed line, or no right to fix).' };
        }
        it.alts = others(h).concat([noteAlt]);
        return it;
      }
      // 3. nowhere
      var looked = (x.neighbours || []).filter(function (nb) { return nb && nb.lines; }).map(function (nb) { return nb.period_from + ' to ' + nb.period_to; });
      it.why = 'This line is not on this statement' + (looked.length ? ', nor on the statement' + (looked.length > 1 ? 's' : '') + ' ' + looked.join(' and ') : '') + ', and the Hub has no second line of the same amount nearby. Usually it is: a payment or cheque that never went through, a line entered by hand that the bank never had, or a line booked to the wrong bank account in Wave.' +
        (isTransferLine(h, own) ? ' It is a transfer: check the other account’s statement for its other side.' : '');
      it.suggest = { action: 'none', label: 'Check it first (who entered it, and is it on another account’s statement?). If it never happened, take it out; if the date is wrong, change it.' };
      it.alts = others(h).concat([noteAlt]);
      return it;
    }
    if (con.kind === 'missing') {
      var bankHit = (x.alternate || []).some(function (l) {
        return l.amount === p.amount && gapDays(l.date, p.date) <= MATCH_DAYS;
      });
      if (bankHit || r.cross === 'also in the bank feed') {
        var onBank = x.source !== 'feed';
        it.why = onBank ? 'The bank feed has a possible match. This comparison uses Wave.' :
          'The Wave archive already contains a possible match. Review that entry before adding a bank line.';
        it.suggest = { action: onBank && x.alternate ? 'bank_view' : 'none', label: 'Check the other source before recording another transaction.' };
        return it;
      }
      // 1. the Hub has the same amount further away (11–45 days): dated in another month
      var far = (c.far || []).filter(function (f) { return f.amount === p.amount; }).sort(function (a, b) { return gapDays(a.date, p.date) - gapDays(b.date, p.date); })[0];
      if (far) {
        it.why = 'The Hub has ' + lineKind(far.amount, card) + ' ' + amt(far.amount) + ' on ' + far.date + ' (' + gapDays(far.date, p.date) + ' days away' + (far.text ? ', “' + String(far.text).substring(0, 60) + '”' : '') + '), so it counts in ' + monthWords(far.date) + ' instead of on ' + p.date + ' where the bank has it.';
        if (fixable(far) && inRange(p.date) && gapDays(far.date, p.date) <= FAR_FIX_DAYS) {
          it.suggest = dateFix(far, p.date, 'Change the Hub date of the ' + amt(far.amount) + ' from ' + far.date + ' to ' + p.date + ' (the bank’s date)', 'It then matches this statement line.');
        } else {
          it.suggest = { action: 'none', label: 'Change the date of the ' + far.date + ' line to ' + p.date + ' — it cannot be done from here (outside 1 Jan – 31 Oct 2026, a bank feed line, or no right to fix).' };
        }
        it.alts = [noteAlt];
        return it;
      }
      // 2. the Hub has it the other way round
      var flips = c.rows.filter(function (q) { return q.type === 'extra' && q.hub[0] && q.hub[0].amount === -p.amount && gapDays(q.hub[0].date, p.date) <= MATCH_DAYS; });
      if (flips.length) {
        var flip = flips[0];
        if (flips.length !== 1 || c.rows.filter(function (q) {
          return q.type === 'missing' && q.pdf[0]?.amount === p.amount && gapDays(q.pdf[0].date, flip.hub[0].date) <= MATCH_DAYS;
        }).length !== 1) {
          it.why = 'More than one unmatched entry could explain this difference. A separate credit or refund may be legitimate.';
          it.suggest = { action: 'none', label: 'Compare the dates, descriptions and direction. Choose the exact entry yourself if it needs correction.' };
          return it;
        }
        it.why = 'The Hub has the same ' + amt(p.amount) + ' the other way round (' + hubWords(flip.hub[0]) + '): booked as ' + lineKind(-p.amount, card) + ' instead of ' + lineKind(p.amount, card) + '.';
        it.editTarget = flip.hub[0];
        it.directionCheck = true;
        it.suggest = { action: 'none', label: flip.hub[0].source === 'feed'
          ? 'If these are the same transaction, check the PDF and change the direction to ' + lineKind(p.amount, card) + '.'
          : 'Verify the direction against the PDF and request a correction to the Wave record if needed.' };
        it.alts = [noteAlt];
        return it;
      }
      it.why = 'The bank has this line; the Hub’s record (' + (x.source === 'feed' ? 'the bank feed' : 'KTC’s Wave record') + ') has no line of the same amount within 45 days. It was not entered' + (x.source === 'feed' ? ' by the bank feed (the bank connection may have missed it)' : ' in Wave') + ', or it was entered on another account or with another amount.';
      var pdfLines = c.rows.flatMap(function (row) { return row.pdf; });
      var exists = [x.bankCandidates || [], x.alternate || [], c.rows.flatMap(function (row) { return row.hub; })]
        .some(function (book) { return blocksStatementAdd(p, pdfLines, book); });
      var bankDate = !x.importView || canAddOnDate(x.importView, p.date, x.bankView);
      if (x.canAdd && !exists && !bankDate) {
        var switchable = canAddOnDate(x.importView, p.date, true);
        it.suggest = switchable ? { action: 'bank_view', label: 'Switch to bank transactions to check this line before adding it.' } :
          { action: 'none', label: 'This date precedes the bank feed. Check the Wave archive before importing older history.' };
        return it;
      }
      it.suggest = x.canAdd && !exists && p.amount && within(p.date, c.period.from, c.period.to)
        ? { action: 'add_line', line: p, label: 'Press Confirm: the Hub adds this line to the bank account and checks the statement again.' }
        : { action: 'none', label: exists ? 'Review the similar bank entries before adding another.' :
          (x.addBlock && x.addBlock.label) || 'It cannot be added from here. Add it under Bank transactions.' };
      if (!exists && !x.canAdd && x.addBlock && x.addBlock.statement_id) { it.suggest.action = 'open_prior'; it.suggest.statement_id = x.addBlock.statement_id; }
      it.alts = [noteAlt];
      return it;
    }
    if (con.kind === 'date_off' || con.kind === 'outside') {
      it.why = 'Same money: the bank has it on ' + p.date + ', the Hub on ' + h.date + ' (' + gapDays(p.date, h.date) + ' days apart)' + (con.kind === 'outside' || !within(h.date, c.period.from, c.period.to) ? ', so the Hub counts it in ' + monthWords(h.date) : '') + '. Wave was given another date (the day it was entered or sent, not the day the bank booked it).';
      if (fixable(h) && inRange(p.date)) {
        it.suggest = dateFix(h, p.date, 'Change the Hub date of this ' + amt(h.amount) + ' from ' + h.date + ' to ' + p.date + ' (the bank’s date)', 'It then matches the statement line.');
      } else {
        if (h.source === 'feed') {
          it.why = 'The amounts match, but the bank lists ' + p.date + ' and the Hub shows ' + h.date + '. Check the posting date.';
          it.suggest = { action: 'none', label: 'If these are the same transaction, use the bank’s date of ' + p.date + ' for reconciliation.' };
        } else {
          it.suggest = { action: 'none', label: 'Change its date to ' + p.date + ' — it cannot be done from here (outside 1 Jan – 31 Oct 2026, or no right to fix).' };
        }
      }
      it.alts = [noteAlt];
      return it;
    }
    if (con.kind === 'amount_off') {
      it.why = 'Same day, different amount (' + amt(p.amount - h.amount) + '). Usually: typed differently in Wave, or the bank took a fee or paid interest on the same line.';
      if (h.source === 'feed') {
        it.why = 'The dates match but the amounts differ by ' + amt(p.amount - h.amount) + '. Check whether the bank included a fee or interest.';
        it.suggest = { action: 'none', label: 'Check the original PDF. If these are the same transaction, correct the reconciliation amount to ' + amt(p.amount) + ' after verifying the bank amount.' };
      } else {
        it.suggest = { action: 'none', label: 'Verify the amount against the original PDF and request a correction to the Wave record if needed.' };
      }
      it.alts = others(h).concat([noteAlt]);
      return it;
    }
    if (con.kind === 'split' || con.kind === 'split_pdf') {
      it.why = 'Same money, booked in parts on one side. Nothing to fix.';
      return it;
    }
    if (con.kind === 'hub_opening') {
      var pr = x.prior;
      it.why = 'This difference comes from BEFORE this statement: the Hub’s balance the day before it starts is not the statement’s opening. A line in an earlier month differs.';
      if (pr && pr.id && pr.status !== 'reconciled') {
        it.suggest = { action: 'open_prior', statement_id: pr.id, label: 'Fix the statement ending ' + pr.period_to + ' first (open it), then come back: this difference usually goes away with it.' };
      } else {
        it.suggest = { action: 'none', label: pr && pr.id ? 'The previous statement (ending ' + pr.period_to + ') is reconciled, so check the Wave lines dated before ' + c.period.from + ' that are not on any statement.' : 'Check the months before this one.' };
      }
      it.alts = [noteAlt];
      return it;
    }
    if (con.kind === 'prior_chain') { it.why = 'A statement may be missing between the two, or a closing was typed wrong.'; it.suggest = { action: 'none', label: 'Check the dates of the previous statement and its closing.' }; return it; }
    if (con.kind === 'saved_closing') { it.why = 'The closing typed on this statement is not the one printed on the PDF.'; it.suggest = { action: 'none', label: 'Change the closing below to the PDF’s.' }; return it; }
    if (con.kind === 'unread' || con.kind === 'pdf_sum' || con.kind === 'no_lines') { it.why = 'The PDF reader did not get every line (a scanned page, or an unusual layout), so the comparison is missing them.'; it.suggest = { action: 'none', label: 'Open the PDF and check those lines by eye.' }; return it; }
    return it;
  });
  return items;
}

export var GROUP_TITLES = {
  missing: 'On the statement, not in the Hub',
  extra: 'Hub entries without a matching PDF line',
  close: 'Close but different',
  match: 'Matches — what is right'
};
export var TYPE_WORDS = {
  match: 'matches', missing: 'not in the Hub', extra: 'no PDF match', date_off: 'same amount, dates apart',
  outside: 'Hub dates it in another month', split: '1 statement line = several Hub lines', split_pdf: '1 Hub line = several statement lines',
  amount_off: 'same day, different amount'
};
export var SOURCE_WORDS = { wave: 'KTC Wave record (in the Hub)', feed: 'Hub bank feed' };

// Excel sheets (arrays of rows) for the comparison
export function compareSheets(c, title) {
  var sum = [[title || 'Statement compared with the Hub'], [compareHeadline(c)], [],
    ['', 'Statement', 'Hub', 'Difference'],
    ['Opening', c.statement.opening === null ? '' : c.statement.opening / 100, c.hub.opening === null || c.hub.opening === undefined ? '' : c.hub.opening / 100, c.statement.opening === null || c.hub.opening === null || c.hub.opening === undefined ? '' : (c.statement.opening - c.hub.opening) / 100],
    [c.card ? 'Payments and credits' : 'Money in', c.statement.money_in / 100, c.hub.money_in / 100, (c.statement.money_in - c.hub.money_in) / 100],
    [c.card ? 'Charges' : 'Money out', c.statement.money_out / 100, c.hub.money_out / 100, (c.statement.money_out - c.hub.money_out) / 100],
    ['Net change', c.statement.net / 100, c.hub.net / 100, c.difference / 100],
    ['Closing', c.statement.closing === null ? '' : c.statement.closing / 100, c.hub.closing === null ? '' : c.hub.closing / 100, c.statement.closing === null || c.hub.closing === null ? '' : (c.statement.closing - c.hub.closing) / 100]];
  var con = [['Level', 'What to look at', 'Amount']].concat(c.concerns.map(function (x) { return [x.level === 'gap' ? 'DIFFERENCE' : x.level === 'check' ? 'CHECK' : 'INFO', x.text, x.amount ? x.amount / 100 : '']; }));
  var lines = [['Group', 'What', 'Statement date', 'Statement amount', 'Statement words', 'Hub date', 'Hub amount', 'Hub words', 'Hub source', 'Hub category', 'Effect on the difference', 'Bank feed']];
  c.rows.forEach(function (r) {
    var n = Math.max(r.pdf.length, r.hub.length, 1);
    for (var i = 0; i < n; i++) {
      var p = r.pdf[i]; var h = r.hub[i];
      lines.push([GROUP_TITLES[r.group], TYPE_WORDS[r.type], p ? p.date : '', p ? p.amount / 100 : '', p ? p.text : '', h ? h.date : '', h ? h.amount / 100 : '', h ? h.text : '',
        h ? (SOURCE_WORDS[h.source] || h.source) : '', h && h.category ? h.category : '', i === 0 ? r.effect / 100 : '', i === 0 ? (r.cross || '') : '']);
    }
  });
  return { Summary: sum, 'To look at': con, Lines: lines };
}

// ── which Hub lines the comparison reads (the server uses these; pure, so the tests use them too) ────────────────────────────────────
// KTC's Wave record names a bank account by its last 3 or 4 digits: "PLAT BUS CHECKING (338)", "BUSINESS CHECKING ...8907",
// "M&T Tailored Business Checking (8311)". The Hub account (last 4) takes the Wave names that end in its digits, and only when that is
// safe: no other Hub account of the company ends in the same digits, and every name found is the same account (the same words, in any
// order — Wave renamed "Business Premium Money Market (952)" to "Premium Business Money Market (952)"). Otherwise none (the bank feed).
export var WAVE_BANK_TYPE = 'Cash and Bank';
export var WAVE_CARD_TYPE = 'Credit Card';
export function waveSuffix(name) {
  var s = String(name || '').trim();
  var m = /\((\d{3,4})\)$/.exec(s) || /\.\.\.\s*(\d{3,4})$/.exec(s);
  return m ? m[1] : null;
}
function nameWords(name) {
  return String(name || '').trim().replace(/\((\d{3,4})\)$/, '').replace(/\.\.\.\s*(\d{3,4})$/, '').toLowerCase()
    .split(/[^a-z0-9&]+/).filter(Boolean).sort().join(' ');
}
// rows: [{ account_name, account_type }] · four: '6338' · kind: 'bank' | 'card' · otherFours: the company's other Hub accounts' last 4
// → { names: [...] } or { names: [], why: 'none' | 'ambiguous' }
export function waveAccountsFor(rows, four, kind, otherFours) {
  var type = kind === 'card' ? WAVE_CARD_TYPE : WAVE_BANK_TYPE;
  if (!/^\d{4}$/.test(String(four || ''))) { return { names: [], why: 'none' }; }
  var names = [];
  (rows || []).forEach(function (r) {
    if (!r || r.account_type !== type) { return; }
    var suf = waveSuffix(r.account_name);
    if (!suf || four.slice(-suf.length) !== suf) { return; }
    if (names.indexOf(r.account_name) < 0) { names.push(r.account_name); }
  });
  if (!names.length) { return { names: [], why: 'none' }; }
  var clash = (otherFours || []).some(function (f) {
    return /^\d{4}$/.test(String(f || '')) && f !== four && names.some(function (n) { var s = waveSuffix(n); return f.slice(-s.length) === s; });
  });
  var words = []; names.forEach(function (n) { var w = nameWords(n); if (words.indexOf(w) < 0) { words.push(w); } });
  if (clash || words.length > 1) { return { names: [], why: 'ambiguous' }; }
  names.sort();
  return { names: names };
}
// one Wave record line (wave_history_ledger_lines) on the bank / card account → a Hub line for the comparison.
// Bank: debit = money in, credit = money out. Card: credit = a charge, debit = a payment. Both: + debit − credit.
export function waveLineOf(r, mask) {
  var m = typeof mask === 'function' ? mask : function (t) { return String(t || ''); };
  var amount = (Number(r.debit_minor) || 0) - (Number(r.credit_minor) || 0);
  var who = r.vendor || r.customer || '';
  var words = [who, r.description || r.line_description || ''].filter(function (x, i, a) { return x && a.indexOf(x) === i; }).join(' · ');
  return { id: 'w:' + r.month_start + ':' + r.source_row, date: String(r.posted_date || '').substring(0, 10), amount: amount,
    text: m(words).substring(0, 120), category: r.other_accounts ? m(String(r.other_accounts)).substring(0, 120) : null, source: 'wave',
    ref: { wave_transaction_id: r.wave_transaction_id || null, wave_date: r.wave_posted_date ? String(r.wave_posted_date).substring(0, 10) : null } };
}
// one bank feed line (bank_transactions) → a Hub line for the comparison (+ money in / payment, − money out / charge)
export function feedLineOf(t, mask) {
  var m = typeof mask === 'function' ? mask : function (x) { return String(x || ''); };
  var abs = Number(t.amount_abs);
  var amount = abs > 0 && (t.direction === 'in' || t.direction === 'out') ? Math.round(abs * 100) * (t.direction === 'in' ? 1 : -1) : null;
  return { id: t.id, date: String(t.posted_date || t.date || '').substring(0, 10), amount: amount, text: m(t.merchant_name || t.name || '').substring(0, 120),
    category: t.company_category || t.classification || t.hub_category || t.wave_category_name || null, source: 'feed' };
}
// which source for which days: KTC's Wave record up to its last day, the bank feed from the next day; every other company the feed
export function sourceDays(company, from, to, waveLast) {
  if (company !== 'ktc' || !waveLast || from > waveLast) { return { wave: null, feed: { from: from, to: to } }; }
  if (to <= waveLast) { return { wave: { from: from, to: to }, feed: null }; }
  return { wave: { from: from, to: waveLast }, feed: { from: addDays(waveLast, 1), to: to } };
}

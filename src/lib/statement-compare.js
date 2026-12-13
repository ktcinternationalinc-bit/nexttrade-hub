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
  function add(level, amount, text) { concerns.push({ level: level, amount: Math.abs(amount || 0), text: text }); }
  if (!pdfLines.length && !(pdf.lines || []).length) { add('gap', 0, 'No lines could be read from the PDF, so nothing was compared. Open the PDF and check it, or type the lines.'); }
  if (pdf.unread) { add('gap', 0, pdf.unread + ' line' + (pdf.unread === 1 ? '' : 's') + ' on the PDF could not be read, so they are missing from this comparison.'); }
  if (expectedNet !== null && pdfLines.length && expectedNet !== st.net) {
    add('gap', expectedNet - st.net, 'The lines read from the PDF add up to ' + money(st.net) + ', but the PDF’s closing minus opening is ' + money(expectedNet) + ': ' + money(expectedNet - st.net) + ' of lines were not read. Check the PDF.');
  }
  if (isCents(saved.prior_closing) && isCents(st.opening) && saved.prior_closing !== st.opening) {
    add('gap', st.opening - saved.prior_closing, 'The opening on this statement (' + money(st.opening) + ') is not the previous statement’s closing (' + money(saved.prior_closing) + (saved.prior_to ? ', ending ' + saved.prior_to : '') + '): difference ' + money(st.opening - saved.prior_closing) + '. A statement may be missing, or a closing is wrong.');
  }
  if (hubOpening !== null && isCents(st.opening) && hubOpening !== st.opening) {
    add('gap', st.opening - hubOpening, 'Before this statement the Hub has ' + money(hubOpening) + ' on this account' + (saved.hub_opening_words ? ' (' + saved.hub_opening_words + ')' : '') + ', but the statement opens at ' + money(st.opening) + ': difference ' + money(st.opening - hubOpening) + '. Something before ' + from + ' differs — check the earlier months too.');
  }
  if (isCents(saved.closing) && isCents(pdf.closing) && saved.closing !== pdf.closing) {
    add('check', pdf.closing - saved.closing, 'The closing saved for this statement (' + money(saved.closing) + ') is not the closing on the PDF (' + money(pdf.closing) + ').');
  }
  rows.forEach(function (r) {
    var p = r.pdf[0]; var h = r.hub[0];
    if (r.type === 'missing') { add('gap', r.effect, 'On the statement, not in the Hub: ' + lineWords(p, card) + '.'); }
    else if (r.type === 'extra') { add('gap', r.effect, 'In the Hub, not on the statement: ' + lineWords(h, card) + '.'); }
    else if (r.type === 'date_off') { add('check', r.amount, 'Same amount, ' + gap(p.date, h.date) + ' days apart: ' + money(Math.abs(r.amount)) + ' is ' + p.date + ' on the statement and ' + h.date + ' in the Hub.' + (within(h.date, from, to) ? '' : ' The Hub counts it outside this statement’s days.')); }
    else if (r.type === 'outside') { add('check', r.amount, 'Counts in another month in the Hub: ' + money(Math.abs(r.amount)) + ' is ' + p.date + ' on the statement but ' + h.date + ' in the Hub.'); }
    else if (r.type === 'split') { add('info', 0, 'One statement line of ' + money(Math.abs(p.amount)) + ' on ' + p.date + ' is ' + r.hub.length + ' lines in the Hub (' + r.hub.map(function (x) { return money(Math.abs(x.amount)); }).join(' + ') + '). The total agrees.'); }
    else if (r.type === 'split_pdf') { add('info', 0, 'One Hub line of ' + money(Math.abs(h.amount)) + ' on ' + h.date + ' is ' + r.pdf.length + ' lines on the statement (' + r.pdf.map(function (x) { return money(Math.abs(x.amount)); }).join(' + ') + '). The total agrees.'); }
    else if (r.type === 'amount_off') { add('gap', r.effect, 'Same day, different amount: ' + money(Math.abs(p.amount)) + ' on the statement, ' + money(Math.abs(h.amount)) + ' in the Hub (' + h.date + ') — difference ' + money(Math.abs(p.amount - h.amount)) + '.'); }
  });
  var rank = { gap: 0, check: 1, info: 2 };
  concerns.sort(function (a, b) { return rank[a.level] - rank[b.level] || b.amount - a.amount; });

  var unreadable = !pdfLines.length && !(pdf.lines || []).length;
  var agrees = !unreadable && difference === 0 && !groups.missing.length && !groups.extra.length &&
    !rows.some(function (r) { return r.type === 'amount_off' || r.type === 'date_off' || r.type === 'outside'; }) &&
    !concerns.some(function (c) { return c.level === 'gap'; });
  return { status: unreadable ? 'unreadable' : agrees ? 'agrees' : 'differs', card: card, period: { from: from, to: to },
    statement: st, hub: hb, difference: difference, expected_net: expectedNet, rows: rows, groups: groups, concerns: concerns,
    counts: { match: groups.match.length, missing: groups.missing.length, extra: groups.extra.length, close: groups.close.length } };
}

// The headline in one sentence
export function compareHeadline(c) {
  if (!c) { return ''; }
  if (c.status === 'unreadable') { return 'Nothing was compared: no lines could be read from the PDF.'; }
  if (c.status === 'agrees') { return 'Agrees: all ' + c.counts.match + ' statement lines match the Hub one to one, and the totals are equal to the cent.'; }
  var parts = [];
  if (c.counts.missing) { parts.push(c.counts.missing + ' on the statement but not in the Hub'); }
  if (c.counts.extra) { parts.push(c.counts.extra + ' in the Hub but not on the statement'); }
  if (c.counts.close) { parts.push(c.counts.close + ' close but different'); }
  return c.counts.match + ' line' + (c.counts.match === 1 ? '' : 's') + ' match' + (c.counts.match === 1 ? 'es' : '') + '. To look at: ' + (parts.join('; ') || 'the totals') +
    '. The statement’s net change is ' + money(c.statement.net) + ', the Hub’s is ' + money(c.hub.net) + ' — difference ' + money(c.difference) + '.';
}

export var GROUP_TITLES = {
  missing: 'On the statement, not in the Hub',
  extra: 'In the Hub, not on the statement',
  close: 'Close but different',
  match: 'Matches — what is right'
};
export var TYPE_WORDS = {
  match: 'matches', missing: 'not in the Hub', extra: 'not on the statement', date_off: 'same amount, dates apart',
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

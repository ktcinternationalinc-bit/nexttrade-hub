// v55.83-AKF — search in Messages: the rules, with no browser and no database in them (shared by the screen and the server).
// Max 25 Dec 2026: "a search engine that we can search for certain keywords or search for certain people that we sent it to ... a
// really intuitive search engine that we can find certain topics, agreements, whatever the case is".
// foldText is the twin of hub_find_text in sql/v55-83-AKF-message-search-subject-agreements.sql: the same letters are made equal on
// both sides (small letters, Arabic spellings, Arabic digits), and a number is also kept without its dashes.
// SWC-safe: var + string concatenation only.

export var FIND_PAGE = 20;             // messages in one answer; "Show more" brings the next ones
export var FIND_WORDS = 8;             // at most this many words are looked for
export var FIND_MIN = 2;               // letters before the search starts
export var FIND_WAIT_MS = 350;         // the Hub is asked once the typing stopped for this long
export var FIND_DEEP = 400;            // "Show more" goes this far back; older ones are found with one more word or a date

var FROM = 'أإآٱىیةؤئک٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹áàâäãåéèêëíìîïóòôöõúùûüñç٬٫';
var TO = 'ااااييهويك01234567890123456789aaaaaaeeeeiiiiooooouuuunc,.';
var MAP = {};
(function () { for (var i = 0; i < FROM.length; i++) { MAP[FROM.charAt(i)] = TO.charAt(i); } }());
var DROP = /[\u064B-\u065F\u0670\u0640\u200B-\u200F\u202A-\u202E\u2066-\u2069]/;

// The simple form of a text with, for every letter in it, where that letter stands in the text. joined = numbers without their dashes.
function folded(text, joined) {
  var s = String(text === undefined || text === null ? '' : text);
  var out = ''; var at = [];
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    if (DROP.test(ch)) { continue; }
    var low = ch.toLowerCase();
    if (low.length !== 1) { low = low.charAt(0) || ch; }
    out += MAP[low] || low; at.push(i);
  }
  if (!joined) { return { text: out, at: at }; }
  var j = ''; var jat = [];
  for (var k = 0; k < out.length; k++) {
    if (/[-/.,]/.test(out.charAt(k)) && /[a-z0-9]$/.test(j)) {
      var e = k; while (e < out.length && /[-/.,]/.test(out.charAt(e))) { e++; }
      if (e < out.length && /[0-9]/.test(out.charAt(e))) { k = e - 1; continue; }
    }
    j += out.charAt(k); jat.push(at[k]);
  }
  return { text: j, at: jat };
}
export function foldText(text) {
  var plain = folded(text, false).text; var joined = folded(text, true).text;
  return plain === joined ? plain : plain + ' ' + joined;
}

// What was typed, as the words to look for: simple letters, no signs around them, a number without its dashes, an Arabic word without
// "ال" in front and an English one without its last s (so "prices" also finds "price"). Each word once, at most FIND_WORDS.
export function findWords(typed) {
  var out = [];
  String(typed || '').substring(0, 200).split(/\s+/).forEach(function (raw) {
    var w = folded(raw, true).text.replace(/^[^0-9a-z\u0621-\u064a]+|[^0-9a-z\u0621-\u064a]+$/g, '').substring(0, 40);
    if (/^ال[\u0621-\u064a]{3,}$/.test(w)) { w = w.substring(2); }
    if (/^[a-z]{4,}s$/.test(w) && !/(ss|us|is)$/.test(w)) { w = w.substring(0, w.length - 1); }
    if (w && out.indexOf(w) === -1 && out.length < FIND_WORDS) { out.push(w); }
  });
  return out;
}
// is there enough to look for?
export function canFind(typed) { return findWords(typed).join('').length >= FIND_MIN; }

// How many letters have to change to make one word of the other (a swap of two neighbours counts as one). Used only to mark the word
// that came closest; which messages are close enough is decided by the database.
function apart(a, b) {
  var prev2 = null; var prev = []; var i, j;
  for (j = 0; j <= b.length; j++) { prev[j] = j; }
  for (i = 1; i <= a.length; i++) {
    var row = [i];
    for (j = 1; j <= b.length; j++) {
      var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a.charAt(i - 1) === b.charAt(j - 2) && a.charAt(i - 2) === b.charAt(j - 1)) { row[j] = Math.min(row[j], prev2[j - 2] + 1); }
    }
    prev2 = prev; prev = row;
  }
  return prev[b.length];
}

// Where the words stand in a text: [[from, to]], in order, joined where they touch. near = small spelling mistakes count too.
export function findMarks(text, words, near) {
  var plain = folded(text, false); var joined = folded(text, true);
  var got = [];
  (words || []).forEach(function (w) {
    if (!w) { return; }
    var hit = false;
    [plain, joined].forEach(function (f) {
      for (var p = f.text.indexOf(w); p !== -1; p = f.text.indexOf(w, p + w.length)) {
        if (/^[0-9]+$/.test(w) && /[0-9]/.test(f.text.charAt(p - 1)) && /[0-9]/.test(f.text.charAt(p + w.length))) { continue; } // in the middle of a longer number: not that number
        got.push([f.at[p], f.at[p + w.length - 1] + 1]); hit = true;
      }
    });
    if (hit || !near || w.length < 4 || /[0-9]/.test(w)) { return; }
    var best = null; var re = /[0-9a-z\u0621-\u064a]+/g; var m;
    while ((m = re.exec(plain.text))) { var d = apart(w, m[0].replace(/^ال(?=[\u0621-\u064a]{3})/, '')); if (!best || d < best.d) { best = { d: d, from: m.index, to: m.index + m[0].length }; } }
    if (best && best.d <= Math.max(1, Math.floor(w.length / 3))) { got.push([plain.at[best.from], plain.at[best.to - 1] + 1]); }
  });
  got.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
  return got.reduce(function (list, r) {
    var last = list[list.length - 1];
    if (last && r[0] <= last[1]) { last[1] = Math.max(last[1], r[1]); } else { list.push(r.slice()); }
    return list;
  }, []);
}
// The text cut in pieces: [{ t, on }] — on = found, drawn marked.
export function markParts(text, words, near) {
  var s = String(text || ''); var out = []; var p = 0;
  findMarks(s, words, near).forEach(function (r) { if (r[0] > p) { out.push({ t: s.substring(p, r[0]), on: false }); } out.push({ t: s.substring(r[0], r[1]), on: true }); p = r[1]; });
  if (p < s.length) { out.push({ t: s.substring(p), on: false }); }
  return out;
}
// The part of a long message around the first word found, on one line: about 160 letters, cut at spaces, with … where it goes on.
export function findSnippet(text, words, near, size) {
  var s = String(text || '').replace(/\s+/g, ' ').trim(); var max = Number(size) || 160;
  if (s.length <= max) { return s; }
  var first = findMarks(s, words, near)[0];
  var from = first ? Math.max(0, first[0] - Math.floor(max / 3)) : 0;
  if (from + max > s.length) { from = Math.max(0, s.length - max); }
  if (from > 0) { var sp = s.indexOf(' ', from); if (sp !== -1 && (!first || sp < first[0])) { from = sp + 1; } }
  var to = Math.min(s.length, from + max);
  if (to < s.length) { var back = s.lastIndexOf(' ', to); if (back > from + max / 2 && (!first || back >= first[1])) { to = back; } }
  return (from > 0 ? '…' : '') + s.substring(from, to) + (to < s.length ? '…' : '');
}

// ── The date button: any day, today, the last 7 or 30 days, this year, or two dates. Days are days in New York (as everywhere in the
// Hub). Answers { from, to } as moments (to = the first moment after it), null = no limit.
export var FIND_DATES = [['', 'Any date'], ['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['year', 'This year'], ['days', 'Choose the days…']];
function nyDay(ms) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms)); }
function dayStart(day) { // the first moment of that day in New York (summer and winter time)
  var noon = Date.parse(day + 'T12:00:00Z');
  if (!/^\d{4}-\d\d-\d\d$/.test(String(day || '')) || !isFinite(noon) || new Date(noon).toISOString().substring(0, 10) !== day) { return null; }
  for (var h = 4; h <= 5; h++) { var t = Date.parse(day + 'T0' + h + ':00:00Z'); if (nyDay(t) === day && nyDay(t - 1) !== day) { return t; } }
  return Date.parse(day + 'T05:00:00Z');
}
function dayAfter(day, n) { return new Date(Date.parse(day + 'T12:00:00Z') + n * 86400000).toISOString().substring(0, 10); }
export function findDates(pick, first, last, nowMs) {
  var today = nyDay(Number(nowMs) || Date.now());
  var iso = function (t) { return t === null ? null : new Date(t).toISOString(); };
  if (pick === 'today') { return { from: iso(dayStart(today)), to: null }; }
  if (pick === '7' || pick === '30') { return { from: iso(dayStart(dayAfter(today, 1 - Number(pick)))), to: null }; }
  if (pick === 'year') { return { from: iso(dayStart(today.substring(0, 4) + '-01-01')), to: null }; }
  if (pick === 'days') {
    var a = dayStart(first) === null ? '' : first; var b = dayStart(last) === null ? '' : last;
    if (a && b && a > b) { var c = a; a = b; b = c; } // the two days the other way round mean the same
    return { from: a ? iso(dayStart(a)) : null, to: b ? iso(dayStart(dayAfter(b, 1))) : null };
  }
  return { from: null, to: null };
}

// v55.83-AMB (Max 28 Dec 2026, to the results of one person: "should be greyed out if closed or agreements all signed ... so i can see where we
// are if i am looking at each person inedvidually"): where a result stands. '' = still open; 'Closed' = its conversation is closed;
// 'Archived' = a team message that was archived. open = what the list on the screen knows about that conversation right now (true or false;
// it may have been closed or opened again since the search), or nothing: then what the search said counts.
export function findDone(m, open) {
  if (!m) { return ''; }
  if (m.kind === 'team') { return m.off === true ? 'Archived' : ''; }
  return (open === true || open === false ? !open : m.closed === true) ? 'Closed' : '';
}

// v55.83-AIV (Max, 23 Dec 2026: "it should not have any duplicates. Always check for duplicates and filter out the duplicates").
// One bank payment can reach the Hub through two doors: the bank link and an uploaded statement. Some banks give the link a posting
// date ONE DAY after the day printed on the statement (PNC does it on every line), and the words differ ("DEPOSIT *7936" next to
// "DEPOSIT xxxxx7936", or the same words in another order). The exact-date check let every one of those in twice.
//
// This file only decides; it reads and writes nothing. Pure, no database. var + concat (used by API routes).
// The money rules it keeps:
//   - the caller has already put the lines side by side by company, real account, amount to the cent, direction and currency;
//   - only a bank-link line against a statement line can be the same payment one day apart. Two lines of the SAME source on two days
//     (two transfers of the same amount, Monday and Tuesday) are two payments, always;
//   - and only when the LINK line is the later one: that is how every such pair on the Hub looks (link = statement + 1 day). The other way
//     round is never seen from a bank, so it is asked, not decided;
//   - one stored line stands for one payment: it can answer for one incoming line only;
//   - same amount one day apart with OTHER words is never dropped: it is 'check', and a person says which it is.
import { statementMatchDate } from './bank-ingest';
var DAY = 86400000;

export function dayOf(v) { return String(v || '').substring(0, 10); }
export function shiftDay(day, n) { var t = Date.parse(dayOf(day) + 'T00:00:00Z'); return isNaN(t) ? '' : new Date(t + n * DAY).toISOString().substring(0, 10); }
export function dayGap(a, b) { return Math.round((Date.parse(dayOf(a) + 'T00:00:00Z') - Date.parse(dayOf(b) + 'T00:00:00Z')) / DAY); }

// Words that name the KIND of line, not who was paid. On their own they prove nothing.
var KIND_WORDS = {};
('no description debit credit dslip check cheque deposit withdrawal transfer fee misc pos atm ach card purchase payment pmt pymt wire in out ' +
  'incoming outgoing loan interest dividend online to from corporate bank').split(' ').forEach(function (w) { KIND_WORDS[w] = true; });

// "WITHDRAWAL xxxxx1922" -> words [withdrawal], refs [*1922]. A masked digit is a star, whichever way the bank prints it.
export function bankWords(name) {
  var words = [], refs = [], last = '';
  String(name || '').toLowerCase().split(/[^a-z0-9*]+/).forEach(function (t0) {
    var t = t0.replace(/^x+(?=[0-9])/, '*').replace(/x{3,}/g, '*').replace(/\*+/g, '*');
    if (!t || t === '*' || /^x+$/.test(t)) { return; }
    if (/[0-9]/.test(t)) { refs.push({ full: t.replace(/\*/g, ''), pieces: t.split('*').filter(Boolean) }); last = ''; return; }
    t.split('*').forEach(function (w) { if (w) { if (words.indexOf(w) < 0) { words.push(w); } last = w; } });
  });
  return { words: words, refs: refs, last: last };
}

function piecesIn(a, b) { // every visible piece of a masked number stands in the other one
  var long = false;
  var all = a.pieces.every(function (p) { if (p.length >= 4) { long = true; } return p.length >= 3 && b.full.indexOf(p) >= 0; });
  return all && long;
}
function sameRef(a, b) { return a.full === b.full || piecesIn(a, b) || piecesIn(b, a); }
function hasWord(w, side, cutShort) { // the last word of a cut-off description ("ENTE") may be the start of the full word
  if (side.words.indexOf(w) >= 0) { return true; }
  return cutShort && w.length >= 3 && side.words.some(function (x) { return x.indexOf(w) === 0; });
}
function isCheque(x) { return x.words.indexOf('check') >= 0 || x.words.indexOf('cheque') >= 0; }

// 'same'      the words (in any order) and the visible numbers agree
// 'weak'      one side says nothing that could tell payments apart (no words at all, or only "DEPOSIT")
// 'other'     the words or the numbers disagree
// 'different' two different cheque numbers: two payments, no question
export function compareLines(a, b) {
  var ca = String(a.check_number || '').replace(/^0+|\s/g, ''), cb = String(b.check_number || '').replace(/^0+|\s/g, '');
  if (ca && cb && ca !== cb) { return 'different'; }
  var x = bankWords(a.name || a.merchant_name), y = bankWords(b.name || b.merchant_name);
  if (ca && cb) { return 'same'; }
  if (!x.words.length || !y.words.length) { return 'weak'; }
  var few = x.refs.length <= y.refs.length ? x : y, many = few === x ? y : x;
  var refsOk = few.refs.every(function (r) { return many.refs.some(function (s) { return sameRef(r, s); }); });
  if (!refsOk) { return isCheque(x) && isCheque(y) ? 'different' : 'other'; }
  var small = x.words.length <= y.words.length ? x : y, big = small === x ? y : x;
  if (!small.words.every(function (w) { return hasWord(w, big, w === small.last); })) { return 'other'; }
  var names = small.words.some(function (w) { return w.length > 1 && !KIND_WORDS[w]; });
  return names || few.refs.length ? 'same' : 'weak';
}

// incoming: [{ id, key, day, row }]           the new lines. key = company | real account | amount | direction | currency
// stored:   [{ id, key, day, row, near }]     what the Hub has. near = this line may answer for a line one day away
//            near: true  | 'ask' (only a person can say: it may already stand for another line) | false (same day only)
// incomingIs: 'link' (a bank sync) or 'statement' (an upload): which side of the pair the new lines are
// start:    { incomingId: storedId }          same-day answers already given by the caller's own rule; they are never taken back
// On the SAME day the words are not asked (the rule since 7 Nov: a bank's own file and its link never word a line the same way);
// only two different cheque numbers keep two lines apart.
// -> { [incomingId]: { verdict: 'same' | 'check', gap, stored } }   a line without an entry is new
export function pairAcrossDays(incoming, stored, start, incomingIs) {
  var out = {};
  function linkIsNextDay(r, s) { return dayGap(r.day, s.day) === (incomingIs === 'link' ? 1 : -1); }
  var groups = {};
  function group(k) { return groups[k] || (groups[k] = { inc: [], sto: [] }); }
  (incoming || []).forEach(function (x) { group(x.key).inc.push(x); });
  (stored || []).forEach(function (x) { group(x.key).sto.push(x); });
  Object.keys(groups).forEach(function (k) {
    var g = groups[k];
    if (!g.inc.length || !g.sto.length) { return; }
    var byId = {}, incById = {}, takenBy = {}, has = {}, seen = {};
    g.sto.forEach(function (s) { byId[s.id] = s; });
    g.inc.forEach(function (r) { incById[r.id] = r; var s = (start || {})[r.id]; if (s && byId[s]) { has[r.id] = s; takenBy[s] = r.id; } });
    function said(r, s) {
      var c = r.id + '>' + s.id;
      if (!seen[c]) {
        var verdict = compareLines(r.row, s.row);
        var feed = incomingIs === 'link' ? r : s;
        var statement = incomingIs === 'link' ? s : r;
        // A date-only description has no payee. When the bank supplies a
        // timestamp, require it to corroborate the statement day. Leave
        // ambiguous pairs in the existing one-to-one review path.
        if (verdict === 'weak' && linkIsNextDay(r, s) && feed.row.bank_source === 'PNC' &&
            statement.row.name === statement.day && (feed.row.bank_datetime || (feed.row.raw && feed.row.raw.datetime)) &&
            statementMatchDate(feed.row) !== statement.day) { verdict = 'other'; }
        seen[c] = verdict;
      }
      return seen[c];
    }
    function mayTake(r, s) {
      var gap = Math.abs(dayGap(r.day, s.day));
      if (gap === 0) { return has[r.id] === s.id || said(r, s) !== 'different'; }
      return linkIsNextDay(r, s) && s.near === true && said(r, s) === 'same';
    }
    // One stored line per payment, and as many payments answered as possible: with equal payments on two days in a row, the first
    // statement line must not steal the partner of the second (statement 1 + 2 Dec, link 2 + 3 Dec: both are already here).
    function place(r, tried) {
      var order = g.sto.filter(function (s) { return !tried[s.id] && mayTake(r, s); });
      order.sort(function (a, b) { return Math.abs(dayGap(r.day, a.day)) - Math.abs(dayGap(r.day, b.day)); });
      for (var i = 0; i < order.length; i++) {
        var s = order[i];
        if (tried[s.id]) { continue; }
        tried[s.id] = true;
        if (!takenBy[s.id] || place(incById[takenBy[s.id]], tried)) { takenBy[s.id] = r.id; has[r.id] = s.id; return true; }
      }
      return false;
    }
    ['same', ''].forEach(function (want) { // its own day first: the line with the same words, then any line of that day
      g.inc.forEach(function (r) {
        if (has[r.id]) { return; }
        var s = g.sto.filter(function (x) { return !takenBy[x.id] && x.day === r.day && mayTake(r, x) && (!want || said(r, x) === want); })[0];
        if (s) { has[r.id] = s.id; takenBy[s.id] = r.id; }
      });
    });
    g.inc.forEach(function (r) { if (!has[r.id]) { place(r, {}); } });
    // What is left over: a free stored line one day away.
    var open = g.inc.filter(function (r) { return !has[r.id]; });
    function free(r) { return g.sto.filter(function (s) { return !takenBy[s.id] && s.near && Math.abs(dayGap(r.day, s.day)) === 1 && said(r, s) !== 'different'; }); }
    var choices = {}, wanted = {};
    open.forEach(function (r) { choices[r.id] = free(r); choices[r.id].forEach(function (s) { wanted[s.id] = (wanted[s.id] || 0) + 1; }); });
    open.forEach(function (r) { // no words to compare: only when each is the other's one and only candidate
      var c = choices[r.id];
      if (c.length === 1 && wanted[c[0].id] === 1 && c[0].near === true && linkIsNextDay(r, c[0]) && said(r, c[0]) === 'weak') { has[r.id] = c[0].id; takenBy[c[0].id] = r.id; }
    });
    g.inc.forEach(function (r) { if (has[r.id]) { var s = byId[has[r.id]]; out[r.id] = { verdict: 'same', gap: Math.abs(dayGap(r.day, s.day)), stored: s }; } });
    open.forEach(function (r) {
      if (has[r.id]) { return; }
      var s = free(r)[0];
      if (s) { takenBy[s.id] = r.id; out[r.id] = { verdict: 'check', gap: 1, stored: s }; }
    });
  });
  return out;
}

// A stored line that already has its own copy one day away in the OTHER source cannot be used to drop a further line without asking.
export function markAnswered(stored, others) {
  var by = {};
  (others || []).forEach(function (x) { (by[x.key] = by[x.key] || []).push(x); });
  (stored || []).forEach(function (s) {
    if (s.near !== true) { return; }
    if ((by[s.key] || []).some(function (x) { var c = Math.abs(dayGap(s.day, x.day)) === 1 ? compareLines(s.row, x.row) : 'other'; return c === 'same' || c === 'weak'; })) { s.near = 'ask'; }
  });
  return stored;
}

// Two links to one bank account hold the same payments: per day, the account with the most lines speaks for all of them (a tie goes
// to the one with more statement lines, because only those can answer for a bank-link line one day away).
export function onePerPayment(items, isStatement) {
  var days = {}, out = [];
  (items || []).forEach(function (x) { var d = days[x.key + '#' + x.day] || (days[x.key + '#' + x.day] = {}); (d[x.row.account_id] = d[x.row.account_id] || []).push(x); });
  Object.keys(days).forEach(function (d) {
    var best = null;
    Object.keys(days[d]).forEach(function (a) {
      var l = days[d][a], n = l.filter(isStatement).length;
      if (!best || l.length > best.l.length || (l.length === best.l.length && n > best.n)) { best = { l: l, n: n }; }
    });
    out = out.concat(best.l);
  });
  return out;
}

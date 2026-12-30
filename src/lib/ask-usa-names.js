// Ask the Hub — finding a customer (or vendor) when the name is spelled differently (Max 30 Dec 2026: a customer he asked about is written
// another way in the Hub, and another way again in the warehouse). PURE: no database. Nothing is guessed silently: a sure match is one
// thing, a near name is offered as a near name. Arabic and English spellings are compared by their consonants. var + concatenation.
import { nameCore } from './warehouse-shipping';

var AR = { 'ا': '', 'أ': '', 'إ': '', 'آ': '', 'ى': '', 'ء': '', 'ؤ': '', 'ئ': '', 'ع': '', 'ب': 'b', 'پ': 'b', 'ت': 't', 'ة': '', 'ث': 's', 'ج': 'g', 'ح': 'h', 'خ': 'k',
  'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 's', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'غ': 'g', 'ف': 'f', 'ق': 'k', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'و': 'w', 'ي': '' };
var SMALL = { al: 1, el: 1, and: 1, for: 1, of: 1, bin: 1, abu: 1, trading: 1, home: 1, group: 1, import: 1, export: 1, general: 1, industries: 1, industry: 1, factory: 1, store: 1, stores: 1 };

export function plainName(s) {
  return nameCore(String(s || '').normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, '')).replace(/\b(al|el)[\s-]+/g, '').replace(/(^| )\u0627\u0644/g, '$1');
}
// the consonants of one word, the same letter for sounds people write in several ways (sh / ch / s, q / c / k, ph / f, j / g, y dropped; w is kept only when asked, because the Arabic waw is a w in one name and an o in the next)
export function soundOf(word, keepW) {
  var w = String(word || '').toLowerCase(); var out = '';
  if (/[\u0600-\u06ff]/.test(w)) { w.replace(/^ال/, '').split('').forEach(function (ch) { out += AR[ch] || ''; }); }
  else { out = w.replace(/ph/g, 'f').replace(/kh/g, 'k').replace(/gh/g, 'g').replace(/th/g, 't').replace(/dh/g, 'd').replace(/[sc]h/g, 's').replace(/[qcx]/g, 'k').replace(/j/g, 'g').replace(/v/g, 'f').replace(/p/g, 'b').replace(/[aeiouy]/g, '').replace(/[^a-z]/g, ''); }
  if (!keepW) { out = out.replace(/w/g, ''); }
  return out.replace(/(.)\1+/g, '$1');
}
function edits(a, b) { // letters to change, a swap of two neighbours counts once
  var m = a.length; var n = b.length; var d = []; var i; var j;
  for (i = 0; i <= m; i++) { d[i] = [i]; } for (j = 0; j <= n; j++) { d[0][j] = j; }
  for (i = 1; i <= m; i++) { for (j = 1; j <= n; j++) {
    var c = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) { d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1); }
  } }
  return d[m][n];
}
function wordScore(q, w) {
  if (q === w) { return 1; }
  if (q.length >= 4 && w.indexOf(q) === 0) { return 0.95; }
  if (q.length >= 5 && w.indexOf(q) > 0) { return 0.9; }
  var longest = Math.max(q.length, w.length); var close = longest ? 1 - edits(q, w) / longest : 0;
  var sq = soundOf(q); var sw = soundOf(w); var arabic = /[\u0600-\u06ff]/.test(q) !== /[\u0600-\u06ff]/.test(w);
  var strong = soundOf(q, true).length >= 3 && soundOf(q, true) === soundOf(w, true); var same = sq.length >= 2 && sq === sw;
  var sound = strong ? (arabic ? 0.88 : 0.72 + 0.17 * close) : same ? (arabic ? (sq.length >= 3 ? 0.82 : 0.66) : 0.6 + 0.25 * close) : (sq.length >= 4 && sw.length >= 4 && edits(sq, sw) === 1 ? 0.68 : 0);
  if (arabic) { return sound; }
  return Math.min(0.89, Math.max(close, sound));
}
// 0 … 1: how well `name` answers what the person typed. 0.9 and more = the typed words are really in the name.
export function nameScore(typed, name) {
  var q = plainName(typed); var n = plainName(name); if (!q || !n) { return 0; }
  if (q === n) { return 1; }
  var qs = q.split(' '); var ns = n.split(' ');
  var useful = qs.filter(function (w) { return !SMALL[w]; }); if (!useful.length) { useful = qs; }
  var total = 0; var weight = 0;
  useful.forEach(function (w) { var best = 0; ns.forEach(function (x) { best = Math.max(best, wordScore(w, x)); }); total += best * w.length; weight += w.length; });
  var s = total / weight;
  // one word of several is not the customer: "Blue Sky Trading" is not "Blue Ocean"
  return Math.round(s * 100) / 100;
}
export var SURE = 0.9; export var NEAR = 0.6;
// list = [{ name, … }] (or names[]) → { sure: […], near: […] }, best first; every entry keeps its own fields and gets .score
export function matchNames(typed, list, max) {
  var rows = (list || []).map(function (x) {
    var names = x.names || [x.name]; var best = 0; names.forEach(function (n) { best = Math.max(best, nameScore(typed, n)); });
    return Object.assign({}, x, { score: best });
  }).filter(function (x) { return x.score >= NEAR; }).sort(function (a, b) { return b.score - a.score || String(a.name).localeCompare(String(b.name)); });
  return { sure: rows.filter(function (x) { return x.score >= SURE; }), near: rows.filter(function (x) { return x.score < SURE; }).slice(0, max || 8) };
}

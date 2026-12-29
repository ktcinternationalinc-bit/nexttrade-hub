// v55.83-AMH — WHY A BILL WAS ACCEPTED (Max, 29 Dec 2026, on a validated bill: "where am i seeing the notes as to why it was validated"). The
// facts for the block at the top of the bill card: which charges make the extra, what the note says and what it does not say, and whether the
// bill was paid before anybody checked it. PURE: no reads, no writes, no "use client". A reason is never invented: only what is stored is said.
import { toCents } from './bill-extra';
import { extraCharges } from './bill-releases';

var TICKS = { matches_records: 'Matches our records', goods_received: 'Goods or services received', charges_accurate: 'Charges are accurate' };
export function tickWords(checks) { return (checks || []).map(function (k) { return TICKS[k]; }).filter(Boolean); }

// The step the order gave for this bill, without the question that is answered by now: "Say on the bill who paid the extra $260.00. At “Bill file” …"
export function stepLeft(note, extra) { return extra && extra.answer ? String(note || '').replace(/^Say on the bill who paid the extra \$[\d,.]*\d\.\s*/, '') : note || ''; }

// "Detention 25 mints @$95/hr after 3 hours free" → "Detention". The full words are in the list of charges.
export function shortCharge(text) {
  var full = String(text || '').replace(/\s+/g, ' ').trim(); var name = full.split(/\s*(?:[(@:;,/$]|\s[-–—]\s|\d|\bafter\b)/i)[0].trim();
  if (name.length < 3) { name = full.split(/\s*(?:[(@:;,/]|\bafter\b)/i)[0].trim() || full; } // "1 Day storage after (1 day free)" → "1 Day storage"
  return name.length > 40 ? name.slice(0, 39).trim() + '…' : name;
}

// The charges that are exactly the extra: the ones that read like an extra, else the only set of lines that adds up to it. Whole cents.
// [] = the bill does not show it, or it could be more than one set: then nothing is said about a line.
export function chargesOfExtra(lines, extra) {
  if (!extra) { return []; }
  var all = (lines || []).map(function (l) { return { line: l, cents: toCents(l && l.amount) }; });
  if (!all.length || all.some(function (x) { return x.cents === null; })) { return []; }
  var paid = all.filter(function (x) { return x.cents > 0; });
  function fits(list) { return list.length > 0 && list.length < paid.length && list.reduce(function (s, x) { return s + x.cents; }, 0) === extra.extraCents; }
  var named = extraCharges(lines); var byName = paid.filter(function (x) { return named.indexOf(x.line) >= 0; });
  if (fits(byName)) { return byName.map(function (x) { return x.line; }); }
  if (paid.length < 2 || paid.length > 12) { return []; }
  var sets = [];
  for (var bits = 1; bits < Math.pow(2, paid.length) - 1 && sets.length < 2; bits++) {
    var set = paid.filter(function (x, i) { return Math.floor(bits / Math.pow(2, i)) % 2 === 1; }); if (fits(set)) { sets.push(set); }
  }
  return sets.length === 1 ? sets[0].map(function (x) { return x.line; }) : [];
}

var EXTRA_WORDS = /\b(delay\w*|dealy|late|held|hold|customer|dentit\w*|extra|additional|over ?-?charg\w*|surcharge\w*|accessorial\w*|above|higher|exceed\w*|more than|over the|difference|estimate\w*|quote\w*|increas\w*|detention|demurrage|chassis|storage|waiting|overweight|layover|dry[ -]?run|pre[ -]?pull|toll\w*|fuel)\b|زياد|إضاف|اضاف|فرق|تأخير|تاخير|تأخر|تاخر|العميل|تخزين|انتظار/i;
var COMMON = /^(after|hours?|minutes?|mints|charges?|container|truck\w*|shipping|freight|haul|invoice|bill|bills|days?|free|total|original|reviewed|correct|confirmed)$/i;
// Do the words of the person say anything about the extra: the usual words for it, its amount, or the name of one of its charges?
export function namesExtra(texts, extra, charges) {
  var said = (texts || []).map(function (t) { return String(t || ''); }).join('\n'); if (!said.trim() || !extra) { return false; }
  if (EXTRA_WORDS.test(said)) { return true; }
  var numbers = (said.replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(?:\.\d{1,2})?/g) || []).map(function (n) { return Math.round(Number(n) * 100); });
  if (numbers.indexOf(extra.extraCents) >= 0 || (charges || []).some(function (l) { return numbers.indexOf(toCents(l.amount)) >= 0; })) { return true; }
  var low = said.toLowerCase();
  return (charges || []).some(function (l) { return (String(l.description || '').toLowerCase().match(/[a-z]{5,}/g) || []).some(function (w) { return !COMMON.test(w) && low.indexOf(w) >= 0; }); });
}

// v = the validation summary (validation-summary.js); answer = who paid the extra, with its note.
// → what the note leaves out, in one plain sentence ('' = nothing to say).
export function noteGap(v, extra, charges, answer) {
  if (!v || !v.validated || !extra || answer) { return ''; }
  var answers = v.issue_decisions || [];
  if (namesExtra([v.notes, v.price_resolution, v.agreed_reason].concat(v.issue_notes || [], answers.map(function (a) { return a.note; })), extra, charges)) { return ''; }
  // the Hub asked about the amount and the person answered that question: the question and the answer are shown, whatever the words are
  if (answers.some(function (a) { return a.note && EXTRA_WORDS.test((a.issue || '') + ' ' + (a.text || '')); })) { return ''; }
  return v.notes ? 'The note does not say why the extra was accepted.' : 'No note says why the extra was accepted.';
}

function nyDay(iso) {
  var t = Date.parse(iso || ''); if (isNaN(t)) { return ''; }
  var p = {}; new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(t)).forEach(function (x) { p[x.type] = x.value; });
  return p.year + '-' + p.month + '-' + p.day;
}
// Paid before anybody checked it, from the payments recorded on the bill. day(v) = a date in words. '' = paid later, not paid, or not known.
export function paidEarly(bill, payments, acceptedAt, day) {
  var paid = (payments || []).filter(function (p) { return p && !p.voided && p.paid_date; }).map(function (p) { return String(p.paid_date).slice(0, 10); }).sort()[0];
  var accepted = nyDay(acceptedAt); var entered = nyDay(bill && bill.created_at);
  if (!paid || !accepted || paid >= accepted) { return ''; }
  var whole = !(Number(bill.open) > 0.005);
  return (whole ? 'Paid ' : 'Partly paid ') + day(paid) + ', before it was accepted' + (entered && paid < entered ? ' and before it was in the Hub (' + day(entered) + ')' : '') + '.';
}

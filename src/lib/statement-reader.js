// Accounting portal (Build 1, Dec 2026) — the statement READER. Runs IN THE BROWSER on the words pdf.js finds in a bank or credit-card statement PDF. It NEVER refuses a real PDF:
// logos, ruling lines, the words "routing" or "ABA", long account numbers and many pages are all fine. What it can read, it hands back;
// what it cannot read, the person types (closing balance) and ticks by hand — the way QuickBooks works.
//
// Output (no full account number ever leaves this file — only the last 4 digits):
//   { bank, bankName, accounts: [{ lastFour, kind: 'bank'|'card'|null, periodFrom, periodTo, opening, closing,  (cents, or null)
//       lines: [{ date: 'YYYY-MM-DD', amount: cents (+ money in, − money out) }], layout, checked, unread }], warnings: [] }
//   checked = the lines add up: opening + money in − money out = closing (a card: opening + charges − payments = closing).
// Layouts it knows: a labelled Date / Description / Credits / Debits / Balance table (us-bank-statement-pdf.js), deposit / withdrawal
// SECTIONS (Chase, TD, US Bank, Bank of America, PNC), Deposits / Withdrawals COLUMNS (Wells Fargo), a signed Amount column
// (Chase transaction detail, card activity) and credit-card summaries (Previous / New balance). Several accounts in one PDF are read
// one by one (split where a new "Account number … 1234" appears).
// Pure functions: no file, no network, no storage. SWC-safe: var + string concatenation.
import { statementLines } from './pdf-statement';
import { readUsStatementText } from './us-bank-statement-pdf';
import { readCitiBusiness } from './citi-business-statement';
import { pncStatementSummary } from './pnc-statement-summary';

export var STATEMENT_BANKS = [
  ['chase', 'Chase', /jpmorgan chase|chase\.com|\bchase\b/i],
  ['pnc', 'PNC Bank', /\bpnc\b/i],
  ['td', 'TD Bank', /\btd bank\b/i],
  ['boa', 'Bank of America', /bank of america/i],
  ['wells', 'Wells Fargo', /wells fargo/i],
  // v55.83-AIV — so a statement finds its own bank. 'header': only from its own heading, never from the lines ("AMERICAN EXPRESS PAYMENT")
  ['mt', 'M&T Bank', /\bm\s?&\s?t bank\b|\bmtb\.com\b/i, 'header'],
  ['amex', 'American Express', /\bamerican express\b|\bamericanexpress\.com\b/i, 'header'],
  ['usbank', 'U.S. Bank', /\bu\.\s?s\. bank\b|\busbank\b|\bus bank\b/i],
];
var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
var MONTH_WORD = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
var MAX_SPAN_DAYS = 400;

function pad2(n) { return (n < 10 ? '0' : '') + n; }
export function isoDate(y, m, d) {
  if (!(y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) { return ''; }
  var t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCDate() === d && t.getUTCMonth() === m - 1 ? y + '-' + pad2(m) + '-' + pad2(d) : '';
}
function fullYear(y) { var n = Number(y); return n < 100 ? 2000 + n : n; }
function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
function monthOf(word) { return MONTHS[String(word || '').toLowerCase().replace('.', '')] || 0; }

// "$1,234.56" · "1,234.56" · "-1,234.56" · "($1,234.56)" · "1,234.56-" · "1,234.56 CR" → { cents (>= 0), neg, cr, dr } or null.
// A figure needs its cents: "1234" (a cheque number) or "2025" is never money.
export function parseMoney(text) {
  var s = String(text || '').trim();
  var cr = false; var dr = false; var neg = false;
  var m = s.match(/\s*(CR|DR)\.?$/i);
  if (m) { if (m[1].toUpperCase() === 'CR') { cr = true; } else { dr = true; } s = s.substring(0, s.length - m[0].length).trim(); }
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.substring(1, s.length - 1).trim(); }
  if (/-$/.test(s)) { neg = true; s = s.substring(0, s.length - 1).trim(); }
  if (/^[-\u2212]/.test(s)) { neg = true; s = s.substring(1).trim(); }
  if (/^\$/.test(s)) { s = s.substring(1).trim(); }
  if (/^[-\u2212]/.test(s)) { neg = true; s = s.substring(1).trim(); }
  if (!/^\d{1,3}(,\d{3})*\.\d{2}$/.test(s) && !/^\d+\.\d{2}$/.test(s)) { return null; }
  var cents = Math.round(Number(s.replace(/,/g, '')) * 100);
  if (!isFinite(cents) || cents > 99999999999999) { return null; }
  return { cents: cents, neg: neg, cr: cr, dr: dr };
}
function signedBalance(p) { return p ? ((p.neg || p.dr) ? -p.cents : p.cents) : null; }

// one line → word tokens with an estimated left / right edge (pdf.js often hands a whole phrase as one item)
function wordsOf(line) {
  var out = [];
  line.items.forEach(function (it) {
    var str = String(it.s); var len = str.length || 1; var cw = ((it.r - it.x) || len * 5) / len;
    var re = /\S+/g; var mm;
    while ((mm = re.exec(str)) !== null) { out.push({ s: mm[0], x: it.x + mm.index * cw, r: it.x + (mm.index + mm[0].length) * cw }); }
  });
  // join "$" + figure, figure + "-" / "CR" / "DR", "(" "$1.00" ")", and "Jan" + "3"
  var merged = [];
  for (var i = 0; i < out.length; i++) {
    var t = out[i]; var prev = merged[merged.length - 1];
    if (prev && (prev.s === '$' || prev.s === '-$' || prev.s === '-' || prev.s === '(' || prev.s === '($') && parseMoney(prev.s.replace('$', '') + t.s.replace(/^\$/, '')) && t.x - prev.r < 40) {
      prev.s = prev.s + t.s; prev.r = t.r; continue;
    }
    if (prev && /^(-|CR|DR|\))$/i.test(t.s) && parseMoney(prev.s) && t.x - prev.r < 20 && parseMoney(prev.s + (t.s === ')' ? ')' : (t.s === '-' ? '-' : ' ' + t.s)))) {
      prev.s = prev.s + (t.s === '-' || t.s === ')' ? t.s : ' ' + t.s.toUpperCase()); prev.r = t.r; continue;
    }
    if (prev && monthOf(prev.s) && /^\d{1,2},?$/.test(t.s) && !prev.joined) { prev.s = prev.s + ' ' + t.s.replace(',', ''); prev.r = t.r; prev.joined = true; continue; }
    merged.push({ s: t.s, x: t.x, r: t.r });
  }
  return merged;
}
function lineText(words) { return words.map(function (w) { return w.s; }).join(' '); }

// v55.83-AHG — the words of a transaction row between its date and its figures (max 80 characters, long numbers masked)
function rowWords(w, dIx) {
  var words = w.slice(dIx + 1).filter(function (x) { return !parseMoney(x.s) && !rowDate(x.s); }).map(function (x) { return x.s; }).join(' ');
  return words.replace(/\d[\d\-]{3,}\d/g, function (run) { var d = run.replace(/\D/g, ''); return d.length < 5 ? run : '••' + d.slice(-4); }).replace(/\s+/g, ' ').trim().substring(0, 80);
}
// v55.83-AHG — a reader answer without the line words, for anything sent to the Hub
export function lineWordsOff(read) {
  if (!read || !Array.isArray(read.lines)) { return read; }
  return Object.assign({}, read, { lines: read.lines.map(function (l) { return { date: l.date, amount: l.amount }; }) });
}
// a date token at the start of a row: "01/05", "01/05/25", "1/5/2025", "Jan 5"
function rowDate(tok) {
  var s = String(tok || '');
  var a = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/);
  if (a) { return { m: Number(a[1]), d: Number(a[2]), y: a[3] ? fullYear(a[3]) : null }; }
  var b = s.match(/^([A-Za-z]{3,9})\.? (\d{1,2})$/);
  if (b && monthOf(b[1])) { return { m: monthOf(b[1]), d: Number(b[2]), y: null }; }
  return null;
}
function dateWithYear(rd, period) {
  if (!rd) { return ''; }
  if (rd.y) { return isoDate(rd.y, rd.m, rd.d); }
  if (!period || !period.to) { return ''; }
  var y = Number(period.to.substring(0, 4));
  var iso = isoDate(y, rd.m, rd.d);
  if (iso && daysBetween(period.to, iso) > 7) { iso = isoDate(y - 1, rd.m, rd.d); }
  return iso;
}

// ── statement period ────────────────────────────────────────────────────────────────────────────────────────────────────────
function longDate(text) {
  var m = String(text).match(new RegExp('^(' + MONTH_WORD + ')\\s+(\\d{1,2}),?\\s+(\\d{4})$', 'i'));
  return m ? isoDate(Number(m[3]), monthOf(m[1]), Number(m[2])) : '';
}
function slashDate(text) {
  var m = String(text).match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  return m ? isoDate(fullYear(m[3]), Number(m[1]), Number(m[2])) : '';
}
var JOIN = '\\s*(?:through|thru|to|-|\u2013|\u2014)\\s*';
var LONG = MONTH_WORD + '\\s+\\d{1,2},?\\s+\\d{4}';
var SLASH = '\\d{1,2}\\/\\d{1,2}\\/(?:\\d{4}|\\d{2})';
var PERIOD_PATTERNS = [
  new RegExp('(' + LONG + ')' + JOIN + '(' + LONG + ')', 'i'),
  new RegExp('(' + SLASH + ')' + JOIN + '(' + SLASH + ')', 'i'),
];
var SHORT_FIRST = new RegExp('(' + MONTH_WORD + ')\\s+(\\d{1,2})' + JOIN + '(' + LONG + ')', 'i');
function goodPeriod(from, to) { return from && to && from <= to && daysBetween(from, to) <= MAX_SPAN_DAYS ? { from: from, to: to } : null; }
export function findPeriod(texts) {
  var best = null;
  texts.forEach(function (t) {
    if (best && best.labelled) { return; }
    var labelled = /period|cycle|statement|closing date|through|for the/i.test(t);
    for (var i = 0; i < PERIOD_PATTERNS.length; i++) {
      var m = t.match(PERIOD_PATTERNS[i]);
      if (m) {
        var p = goodPeriod(longDate(m[1].replace(/\s+/g, ' ')) || slashDate(m[1]), longDate(m[2].replace(/\s+/g, ' ')) || slashDate(m[2]));
        if (p && (!best || (labelled && !best.labelled))) { best = { from: p.from, to: p.to, labelled: labelled }; }
        if (p) { return; }
      }
    }
    var s = t.match(SHORT_FIRST);
    if (s) {
      var to = longDate(s[3].replace(/\s+/g, ' '));
      if (to) {
        var y = Number(to.substring(0, 4)); var mo = monthOf(s[1]);
        var from = isoDate(mo > Number(to.substring(5, 7)) ? y - 1 : y, mo, Number(s[2]));
        var p2 = goodPeriod(from, to);
        if (p2 && (!best || (labelled && !best.labelled))) { best = { from: p2.from, to: p2.to, labelled: labelled }; }
      }
    }
  });
  return best ? { from: best.from, to: best.to } : null;
}

// ── account numbers (last 4 only) ─────────────────────────────────────────────────────────────────────────────────────────
var ACCOUNT_LABEL = /(?:^|\b)(?:primary\s+)?(?:account|acct)\s*(?:number|no\.?|#|ending in|ending)\s*:?\s*((?:[*xX#•.\-]+\s*)*\d[\d\s\-]{2,}\d|\d{4})\b/i;
function accountOnLine(text) {
  if (/^\s*\d{1,2}\/\d{1,2}/.test(text) || rowDate(String(text).trim().split(/\s+/).slice(0, 2).join(' ')) || parseMoneyTail(text)) { return ''; } // a transaction row or a figure line is not an account heading
  var m = String(text).match(ACCOUNT_LABEL);
  if (!m) { return ''; }
  var digits = m[1].replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : '';
}
function parseMoneyTail(text) { var w = String(text).trim().split(/\s+/); return parseMoney(w[w.length - 1]); }

// v55.83-AIV — the bank named in the heading of a statement; '' when the heading names none (the lines below only name who was paid)
export function bankOfStatement(pages) {
  var hit = null;
  try { hit = bankInHeader(statementLines(pages).map(function (l) { return { page: l.page, text: l.items.map(function (i) { return i.s; }).join(' ') }; })); } catch (e) { hit = null; }
  return hit ? hit.name : '';
}
// The heading: the first page above its first transaction or activity heading (Codex, 24 Dec: two "American Express" payments outvoted the
// one "PNC Bank" printed at the top, and the statement lost its balance check).
var ACTIVITY_START = /^\s*(?:activity detail|account activity|transactions?\b|(?:deposits|withdrawals|checks|electronic|atm)\b|date\b.*\b(?:description|transaction|amount)\b)/i;
var DATED_ROW = new RegExp('^\\s*(?:\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?|' + MONTH_WORD + '\\s+\\d{1,2})(?![/\\d-]).*\\d\\.\\d{2}(?!\\d)', 'i');
function bankInHeader(rows) {
  var head = [];
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].page !== rows[0].page || ACTIVITY_START.test(rows[i].text) || DATED_ROW.test(rows[i].text)) { break; }
    head.push(rows[i].text);
  }
  return detectBank(head.join('\n'), true);
}
// the bank named most often; in the heading a tie goes to the name printed first
function detectBank(allText, inHeader) {
  var best = null; var hits = 0; var at = 0;
  STATEMENT_BANKS.forEach(function (b) {
    if (b[3] === 'header' && !inHeader) { return; }
    var re = new RegExp(b[2].source, 'gi'); var n = (allText.match(re) || []).length; var first = allText.search(b[2]);
    if (n > hits || (inHeader && n && n === hits && first < at)) { hits = n; best = b; at = first; }
  });
  return best ? { code: best[0], name: best[1] } : null;
}

// ── balances ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
var OPEN_BANK = /(beginning|opening|starting) balance|balance (last statement|forward|brought forward)|previous balance/i;
var CLOSE_BANK = /(?:^|[^y]\s)(ending|closing) balance|^(ending|closing) balance|balance this statement|new balance/i;
function figuresAfter(words, re) {
  var text = ''; var at = -1;
  for (var i = 0; i < words.length; i++) {
    text += (i ? ' ' : '') + words[i].s;
    if (at < 0 && re.test(text)) { at = i; }
  }
  if (at < 0) { return null; }
  for (var j = at + 1; j < words.length; j++) { var p = parseMoney(words[j].s); if (p) { return p; } }
  return null;
}

// ── sections and columns ─────────────────────────────────────────────────────────────────────────────────────────────────────
var SECTION_IN = /^(?:deposits?(?: (?:and|&) (?:other )?(?:additions|credits))?|(?:other |electronic |customer |atm )?deposits?|additions|(?:other )?credits|electronic credits|deposits & other credits|payments?(?:,| and| &) (?:other )?credits|payments and credits|credits?(?: and| &) payments|returns? and credits)(?: \(continued\)| continued)?$/i;
var SECTION_OUT = /^(?:checks? paid|checks?(?: (?:and|&) substitute checks)?|(?:paper )?checks? cleared|withdrawals?(?: (?:and|&) (?:other )?(?:subtractions|debits))?|(?:atm|card|debit card|atm (?:&|and) debit card|electronic|other) withdrawals?|electronic payments|electronic debits|other debits|debits|subtractions|other subtractions|fees|service fees|service charges?|purchases?(?: (?:and|&) adjustments)?|cash advances?|fees charged|interest charged|checks presented conventionally|card withdrawals|other withdrawals|checks and other deductions|other deductions)(?: \(continued\)| continued)?$/i;
var SECTION_SKIP = /^(?:daily (?:ending |ledger |account )?balances?(?: detail| summary)?|ending daily balance|balance summary|checking summary|account summary|savings summary|interest charge calculation|year-to-date totals|totals? (?:for|year)|summary of account activity)(?: \(continued\)| continued)?$/i;
var SIGNED_TABLE = /^(?:transaction detail|account activity|transactions?|activity)(?: \(continued\)| continued)?$/i;

function headerColumns(words) {
  var cols = { in: null, out: null, bal: null, amount: null };
  words.forEach(function (w) {
    var s = w.s.toLowerCase();
    if (/^(deposits?|credits?|additions)\/?$|^deposits\/credits$|^credits\(\+\)$/.test(s) && !cols.in) { cols.in = w; }
    else if (/^(withdrawals?|debits?|subtractions)\/?$|^withdrawals\/debits$|^debits\(-\)$/.test(s) && !cols.out) { cols.out = w; }
    else if (/^balance$/.test(s)) { cols.bal = w; }
    else if (/^amount$/.test(s)) { cols.amount = w; }
  });
  return cols;
}
function nearestColumn(tok, cols) {
  var best = null; var dist = 70;
  ['in', 'out', 'bal'].forEach(function (k) {
    var c = cols[k]; if (!c) { return; }
    var d = Math.min(Math.abs(tok.r - c.r), Math.abs((tok.x + tok.r) / 2 - (c.x + c.r) / 2));
    if (d < dist) { dist = d; best = k; }
  });
  return best;
}

// ── one account's slice of the PDF ──────────────────────────────────────────────────────────────────────────────────────────
// PNC prints up to three independent checks on one baseline. Each has its
// own posting date, check number, optional gap marker, amount and reference.
// Never treat a date in a description or a running balance as a second check.
function pncCheckCells(words, period, columns) {
  var rows = []; var i = 0;
  while (i < words.length) {
    var start = i;
    if (rows.length >= columns || !/^\d{1,2}\/\d{1,2}$/.test(words[i].s)) { return null; }
    var date = dateWithYear(rowDate(words[i++].s), period);
    if (!date || !words[i] || !/^\d+\*?$/.test(words[i].s)) { return null; }
    var number = words[i++].s;
    if (!/\*$/.test(number) && words[i] && words[i].s === '*') { i++; }
    var amount = words[i] && parseMoney(words[i++].s);
    if (!amount || !amount.cents || amount.cr || !words[i] || !/^\d+$/.test(words[i].s)) { return null; }
    i++;
    rows.push({ date: date, amount: -amount.cents, text: rowWords(words.slice(start, i), 0) });
  }
  return rows;
}

// Wells Fargo Optimize prints the date LAST in each "Number Amount Date"
// group. Accept a complete table only, never a daily balance or a subtotal.
function wellsChecks(lines, texts, i, period) {
  var rows = [], total = 0, numbers = new Set(), page = lines[i].page;
  var columns = lines[i].words.length / 3;
  for (var j = i + 1; j < lines.length && lines[j].page === page; j++) {
    var words = lines[j].words;
    if (/^\S+ Total checks paid$/i.test(texts[j])) {
      var sum = parseMoney(words[0].s);
      if (rows.length && sum && !sum.cr && sum.cents === total) { return { rows: rows, end: j }; }
      return null;
    }
    var count = 0;
    for (var k = 0; k < words.length;) {
      if (++count > columns || !/^\d{1,10}\*?$/.test(words[k].s)) return null;
      var number = words[k++].s.replace(/\*$/, '');
      if (numbers.has(number)) return null;
      numbers.add(number);
      if (words[k] && words[k].s === '*') k++;
      var amount = words[k] && parseMoney(words[k++].s);
      if (!amount || !amount.cents || amount.cr || !words[k] || !/^\d{1,2}\/\d{1,2}$/.test(words[k].s)) return null;
      var day = dateWithYear(rowDate(words[k++].s), period);
      if (!day || !period || day < period.from || day > period.to) return null;
      rows.push({date:day, amount:-amount.cents, text:'Check ' + number.slice(-4)});
      total += amount.cents;
    }
  }
  return null;
}

function readSegment(lines, isCard, docPeriod, pnc, wells) {
  var texts = lines.map(function (l) { return lineText(l.words); });
  var period = findPeriod(texts) || docPeriod;
  var opening = null; var closing = null;
  var openRe = isCard ? /previous balance|balance last statement/i : OPEN_BANK;
  var closeRe = isCard ? /new balance|balance this statement/i : CLOSE_BANK;
  var openOn = null; var closeOn = null;
  lines.forEach(function (l, i) {
    var t = texts[i];
    var hasOpen = openRe.test(t); var hasClose = closeRe.test(t) && !/daily/i.test(t);
    if (!hasOpen && !hasClose) { return; }
    var figs = l.words.filter(function (w) { return parseMoney(w.s); });
    if (!figs.length) {
      // the labels on one line, the figures on the next (PNC "Balance Summary")
      var next = lines[i + 1];
      if (next && next.page === l.page && Math.abs(next.y - l.y) <= 30) {
        var nf = next.words.filter(function (w) { return parseMoney(w.s); });
        var letters = next.words.some(function (w) { return /[a-z]/i.test(w.s) && !parseMoney(w.s); });
        if (nf.length >= 2 && !letters) {
          var label = function (re) {
            for (var k = 0; k < l.words.length; k++) {
              var two = l.words[k].s + ' ' + (l.words[k + 1] ? l.words[k + 1].s : '');
              if (re.test(two)) { return l.words[k]; }
            }
            return null;
          };
          var pick = function (w) { if (!w) { return null; } var best = null; var d = 1e9; nf.forEach(function (f) { var dd = Math.abs(f.x - w.x); if (dd < d) { d = dd; best = f; } }); return best ? signedBalance(parseMoney(best.s)) : null; };
          if (hasOpen && opening === null) { opening = pick(label(/^(beginning|opening|previous|starting) balance/i)); openOn = i; }
          if (hasClose && closing === null) { closing = pick(label(/^(ending|closing|new) balance/i)); closeOn = i; }
        }
      }
      return;
    }
    if (hasOpen && opening === null) { var o = figuresAfter(l.words, openRe); if (o) { opening = signedBalance(o); openOn = i; } }
    if (hasClose && closing === null) { var c = figuresAfter(l.words, closeRe); if (c) { closing = signedBalance(c); closeOn = i; } }
  });
  // Wells Fargo style: "Beginning balance on 1/1" / "Ending balance on 1/31" with the year from the statement date
  if (!period && openOn !== null && closeOn !== null) {
    var om = texts[openOn].match(/balance on (\d{1,2})\/(\d{1,2})/i); var cm = texts[closeOn].match(/balance on (\d{1,2})\/(\d{1,2})/i);
    var yr = null; texts.some(function (t) { var ym = t.match(new RegExp(LONG, 'i')); if (ym) { yr = Number(longDate(ym[0].replace(/\s+/g, ' ')).substring(0, 4)) || null; } return !!yr; });
    if (om && cm && yr) {
      var to = isoDate(yr, Number(cm[1]), Number(cm[2])); var from = isoDate(Number(om[1]) > Number(cm[1]) ? yr - 1 : yr, Number(om[1]), Number(om[2]));
      period = goodPeriod(from, to);
    }
  }

  // transactions
  var section = null; var cols = null; var signedTable = false;
  var out = []; var unread = 0; var checkColumns = 0; var wellsEnd = -1;
  lines.forEach(function (l, i) {
    var w = l.words; var t = texts[i];
    var trimmed = t.replace(/\s+/g, ' ').trim();
    if (!w.length) { return; }
    if (i <= wellsEnd) return;
    // Initiate repeats already posted checks below Transaction history.
    // This is an index, not a second set of debits.
    if (wells && /^Summary of checks written\b/i.test(trimmed)) {
      section = 'skip'; cols = null; signedTable = false; return;
    }
    if (wells && section === 'checks' && i && lines[i - 1].page === l.page &&
        /^Checks paid$/i.test(texts[i - 1]) && /^Number Amount Date(?: Number Amount Date){0,3}$/i.test(trimmed)) {
      var table = wellsChecks(lines, texts, i, period);
      if (!table || wellsEnd >= 0) { unread++; section = 'skip'; return; }
      wellsEnd = table.end;
      out = out.concat(table.rows);
      section = 'skip';
      return;
    }
    if (pnc && section === 'out') {
      if (/^Date Check Amount Reference(?: Date Check Amount Reference){1,2}$/i.test(trimmed) &&
          i > 0 && lines[i - 1].page === l.page && /^Checks and Substitute Checks(?: \* Gap in check sequence)?$/i.test(texts[i - 1])) {
        checkColumns = w.length / 4;
        return;
      }
      if (checkColumns && lines[i - 1].page !== l.page) { checkColumns = 0; }
      if (checkColumns && /^posted number number(?: posted number number){1,2}$/i.test(trimmed)) { return; }
      if (checkColumns && rowDate(w[0].s)) {
        var cells = pncCheckCells(w, period, checkColumns);
        if (!cells) { unread++; return; }
        out = out.concat(cells);
        return;
      }
    }
    checkColumns = 0;
    var figs = w.filter(function (x) { return parseMoney(x.s); });
    var dIx = -1;
    for (var k = 0; k < Math.min(3, w.length); k++) {
      if (rowDate(w[k].s)) { dIx = k; break; }
      if (!/^[\d*^#]+$/.test(w[k].s)) { break; }
    }
    // Some Checks Paid tables put the description between the check number and
    // Date Paid. Accept only a trailing date + single amount in that section.
    var paidAtEnd = section === 'checks' && dIx < 0 && w.length >= 4 &&
      /^\d+[*^]?$/.test(w[0].s) && rowDate(w[w.length - 2].s) &&
      figs.length === 1 && figs[0] === w[w.length - 1];
    if (paidAtEnd) { dIx = w.length - 2; }
    if (dIx < 0) {
      if (figs.length === 0) {
        if (SECTION_SKIP.test(trimmed)) { section = 'skip'; cols = null; signedTable = false; return; }
        if (SECTION_IN.test(trimmed)) { section = 'in'; cols = null; return; }
        if (SECTION_OUT.test(trimmed)) { section = /^checks? paid\b/i.test(trimmed) ? 'checks' : 'out'; cols = null; return; }
        if (SIGNED_TABLE.test(trimmed)) { section = null; cols = null; signedTable = true; return; }
        var hc = headerColumns(w);
        if (hc.in && hc.out) { cols = hc; section = null; return; }
        if (hc.amount && /date/i.test(trimmed) && !SECTION_IN.test(trimmed) && !SECTION_OUT.test(trimmed)) {
          if (section !== 'in' && section !== 'out' && section !== 'checks') { signedTable = true; }
          return;
        }
      }
      return;
    }
    if (section === 'skip') { return; }
    if (OPEN_BANK.test(trimmed) || CLOSE_BANK.test(trimmed) || /^total\b/i.test(trimmed)) { return; }
    var date = dateWithYear(rowDate(w[dIx].s), period);
    var after = w.slice(dIx + 1).filter(function (x) { return parseMoney(x.s); });
    // "1001 ^ 01/09" — a date in the row's own text after the first is a second date (Chase "date paid"), not a figure
    if (!date || !after.length) { if (after.length) { unread++; } return; }
    var amountTok = null; var dir = null;
    if (cols) {
      after.forEach(function (tok) { var c = nearestColumn(tok, cols); if ((c === 'in' || c === 'out') && !amountTok) { amountTok = tok; dir = c; } });
    } else {
      amountTok = after.length >= 2 ? after[after.length - 2] : after[0];
      if (after.length === 1) { amountTok = after[0]; }
    }
    if (!amountTok) { unread++; return; }
    var p = parseMoney(amountTok.s);
    var explicit = p.neg || p.cr || p.dr;
    if (!dir) {
      if (explicit) { dir = isCard ? ((p.neg || p.cr) ? 'in' : 'out') : ((p.neg || p.dr) ? 'out' : 'in'); }
      else if (section === 'checks') { dir = 'out'; }
      else if (section === 'in' || section === 'out') { dir = section; }
      else if (signedTable) { dir = isCard ? 'out' : 'in'; }
    }
    if (!dir || !p.cents) { unread++; return; }
    // v55.83-AHG — the words of the line, for the comparison screen only (they stay in the browser: lineWordsOff strips them before
    // anything is sent to the Hub). Long numbers keep only their last 4.
    out.push({ date: date, amount: dir === 'in' ? p.cents : -p.cents, text: paidAtEnd ? rowWords(w.slice(0, dIx), 0) : rowWords(w, dIx) });
  });
  return { period: period, opening: opening, closing: closing, lines: out, unread: unread };
}

function finish(seg, lastFour, kind, layout) {
  var sum = seg.lines.reduce(function (a, l) { return a + l.amount; }, 0);
  var checked = seg.opening !== null && seg.closing !== null &&
    (kind === 'card' ? seg.opening - sum === seg.closing : seg.opening + sum === seg.closing) &&
    (seg.lines.length > 0 || seg.opening === seg.closing) && !seg.unread;
  return { lastFour: lastFour || null, kind: kind, periodFrom: seg.period ? seg.period.from : null, periodTo: seg.period ? seg.period.to : null,
    opening: seg.opening, closing: seg.closing, lines: seg.lines, layout: seg.lines.length ? layout : 'summary', checked: checked, unread: seg.unread || 0 };
}

// pages = [[{ str, x, y, w }]] (pdf.js text items, y up = higher). Never throws.
export function readStatement(pages, options) {
  var result = { bank: null, bankName: null, accounts: [], warnings: [] };
  try {
    var raw = statementLines(pages);
    var citi = readCitiBusiness(raw, isoDate);
    if (citi) return citi;
    if (!raw.length) { result.warnings.push('No words were found in this PDF (it may be a scanned picture). Type the closing balance and tick the lines by hand.'); return result; }
    var lines = raw.map(function (l) { return { page: l.page, y: l.y, words: wordsOf(l) }; });
    var allText = lines.map(function (l) { return lineText(l.words); }).join('\n');
    var bank = bankInHeader(lines.map(function (l) { return { page: l.page, text: lineText(l.words) }; })) || detectBank(allText);
    if (bank) { result.bank = bank.code; result.bankName = bank.name; }
    var isCard = /new balance/i.test(allText) && /(minimum payment due|payment due date|credit (?:limit|line)|cash advance limit)/i.test(allText);
    var kind = isCard ? 'card' : 'bank';
    var docPeriod = findPeriod(allText.split('\n'));

    // split by account (several accounts in one PDF)
    var order = []; var byFour = {}; var current = null; var preamble = [];
    lines.forEach(function (l) {
      var four = accountOnLine(lineText(l.words));
      if (four) {
        current = four;
        if (!byFour[four]) { byFour[four] = []; order.push(four); }
      }
      if (current) { byFour[current].push(l); } else { preamble.push(l); }
    });
    if (!order.length) { order = ['']; byFour[''] = preamble; preamble = []; }

    // 1) a single labelled Date / Description / Credits / Debits / Balance table, proved row by row against the printed balances
    if (!isCard) {
      var us = readUsStatementText(pages, true);
      if (us && !us.error && Number.isSafeInteger(us.openingMinor) && Number.isSafeInteger(us.closingMinor)) {
        var usLines = us.rows.map(function (r) { var c = Math.round(r.amount_abs * 100); return { date: r.date, amount: r.direction === 'in' ? c : -c }; });
        var four = us.accountMask || (order.length === 1 ? order[0] : '');
        result.accounts.push(finish({ period: docPeriod, opening: us.openingMinor, closing: us.closingMinor, lines: usLines, unread: 0 }, four, 'bank', 'columns'));
        return result;
      }
    }
    // 2) sections / columns, per account
    order.forEach(function (four) {
      var seg = readSegment(preamble.concat(byFour[four]), isCard, docPeriod, !isCard && result.bank === 'pnc', !isCard && result.bank === 'wells');
      var account = finish(seg, four, kind, 'sections');
      // The transaction reader checks the original segment itself, including conflicting balances.
      if (!isCard && result.bank === 'pnc' && order.length === 1 && !(options && options.forImport)) {
        var summary = pncStatementSummary(raw, pages.length, account, parseMoney);
        if (summary) {
          // Keep the printed period and rows even when a balance needs manual review.
          account.opening = summary.error ? null : summary.opening;
          account.closing = summary.error ? null : summary.closing;
          account.checked = !summary.error;
          if (!summary.error && summary.activity < 0 && !account.lines.length) account.verifiedNoActivity = true;
        }
      }
      result.accounts.push(account);
    });
    if (result.accounts.length > 1) { result.warnings.push('This PDF holds ' + result.accounts.length + ' accounts. Pick the one for this statement (matched by its last 4 digits).'); }
    result.accounts.forEach(function (a) {
      if (!a.checked) {
        result.warnings.push((a.lastFour ? '••' + a.lastFour + ': ' : '') + (a.lines.length
          ? 'the lines read do not add up to the closing balance, so they are only suggestions. Check each tick.'
          : 'no lines could be read. Type the closing balance and tick the lines by hand.'));
      }
    });
  } catch (e) {
    result.accounts = []; result.warnings.push('This PDF could not be read automatically. Type the closing balance and tick the lines by hand.');
  }
  return result;
}

// Pick the account of the PDF that matches the Hub account (by last 4; a single account with no number counts too)
export function accountForLastFour(read, lastFour) {
  var list = (read && read.accounts) || [];
  var hit = list.filter(function (a) { return a.lastFour === lastFour; });
  if (hit.length) { return hit[0]; }
  return list.length === 1 && !list[0].lastFour ? list[0] : null;
}

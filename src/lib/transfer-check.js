// v55.83-AHL — transfers the Wave / QuickBooks way, and a check of every transfer already marked (Max 13 Dec 2026: "transfers between
// company bank accounts have to work the way they work with wave or quickbooks and accepted by accounting standards"; "all the ones we've
// already flagged as transfers, let's make sure that the transfer functionality … is retroactive to those that have been created, or we
// have to make a list of those transfers to fix them").
// A transfer between two of the company's own accounts is ONE transfer with TWO sides: the same amount, one out and one in, never income
// or expense. Paying the company's own card is a transfer to the card ("Card payment"). Money between two companies (KTC ↔ RTM: Max's
// rule, KTC → RTM is fees; or any other company) is never an own-account transfer.
// Pure: safe in the browser, on the server and in tests. SWC-safe (var + string concatenation).
import { isTransferCategory } from './category-rules';

export var TRANSFER_DAYS = 3; // the other side of a new transfer: within 3 days
export var PAIR_FAR_DAYS = 5; // a pair already made whose two dates are further apart than this is listed to check (a weekend ACH takes up to 5 days)
// the transfer between the company's OWN accounts (one side out, one side in). Other 'transfer' kinds (KTC 'InterCompany Transfer',
// Nextrade 'Money from KTC') are money with ANOTHER company: one side only in these books, never paired.
export var OWN_TRANSFER_KEYS = { ktc: ['transfer'], nextrade: ['own_transfer', 'card_payment'], rtm: ['own_transfer', 'card_payment'] };
export var TRANSFER_FLAGS = {
  other_company: { words: 'Between two companies — not a transfer', rank: 1 },
  double_counted: { words: 'Counted twice — the other side is booked as income or expense', rank: 2 },
  mismatch: { words: 'The two sides do not agree', rank: 3 },
  paired_twice: { words: 'Paired with more than one line', rank: 4 },
  one_side_missing: { words: 'One side missing', rank: 5 },
  outside_hub: { words: 'Other side is an account outside the Hub (recorded)', rank: 6 },
  paired_ok: { words: 'Paired correctly', rank: 9 }
};
var NAMES = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' };

function days(a, b) { return Math.round(Math.abs(Date.parse(String(a).substring(0, 10) + 'T00:00:00Z') - Date.parse(String(b).substring(0, 10) + 'T00:00:00Z')) / 86400000); }
function cents(x) { return Math.round((Number(x) || 0) * 100); }
function dateOf(l) { return String(l.posted_date || l.date || '').substring(0, 10); }
export function catOf(l) { return l.company === 'ktc' ? (l.classification || null) : (l.company_category || null); }
export function isOwnTransferLine(l) { var c = catOf(l); return !!c && (OWN_TRANSFER_KEYS[l.company] || []).indexOf(c) >= 0; }
export function isTransferLine(l, kinds) { var c = catOf(l); return !!c && (isTransferCategory(l.company, { key: c, kind: (kinds || {})[l.company + ':' + c] || null })); }
export function isCardMove(a, b, accounts) { var t = function (l) { return ((accounts || {})[l.account_id] || {}).type; }; return t(a) === 'credit' || (b ? t(b) === 'credit' : false); }
export function transferName(a, b, accounts) { return isCardMove(a, b, accounts) ? 'Card payment' : 'Transfer between own accounts'; }

// the other side a transfer line could have: the same amount, the other direction, within 3 days, another account of the same company,
// not already paired, not pending, not a duplicate copy
export function sidesFor(line, pool, o) {
  var opts = o || {}; var max = opts.days === undefined ? TRANSFER_DAYS : opts.days;
  return (pool || []).filter(function (c) {
    if (!c || c.id === line.id || c.pending === true || c.review_status === 'duplicate' || c.transfer_group_id) { return false; }
    if (opts.company ? c.company !== opts.company : c.company !== line.company) { return false; }
    if (c.direction === line.direction || cents(c.amount_abs) !== cents(line.amount_abs)) { return false; }
    if (!opts.company && (!c.account_id || c.account_id === line.account_id)) { return false; }
    return days(dateOf(c), dateOf(line)) <= max;
  }).sort(function (a, b) { return days(dateOf(a), dateOf(line)) - days(dateOf(b), dateOf(line)); });
}

// o: { lines (every line of the three companies in the dates looked at: id, company, date, posted_date, amount_abs, direction, account_id,
//      name, merchant_name, classification, category_source, company_category, company_category_source, transfer_group_id, pending,
//      review_status, transfer_other_account_name), kinds { 'company:key': kind }, accounts { id: { type, label, company } } }
// → one row per line marked as a transfer (by category or by being paired), problems first
export function checkTransfers(o) {
  var lines = (o && o.lines) || []; var kinds = (o && o.kinds) || {}; var accounts = (o && o.accounts) || {};
  var groups = {};
  lines.forEach(function (l) { if (l.transfer_group_id && l.review_status !== 'duplicate') { (groups[l.transfer_group_id] = groups[l.transfer_group_id] || []).push(l); } });
  var marked = lines.filter(function (l) { return l.review_status !== 'duplicate' && l.pending !== true && (l.transfer_group_id || isOwnTransferLine(l) || (isTransferLine(l, kinds) && ktcRtmSide(l, lines))); });
  var rows = [];
  marked.forEach(function (l) {
    var row = { id: l.id, company: l.company, date: dateOf(l), amount: Number(l.amount_abs) || 0, direction: l.direction, account_id: l.account_id || null,
      account: (accounts[l.account_id] || {}).label || null, text: (String(l.merchant_name || '') + ' ' + String(l.name || '')).trim().substring(0, 120),
      category: catOf(l), group_id: l.transfer_group_id || null, other: null, flag: null, fix: null, candidates: [] };
    var otherView = function (x) { return x ? { id: x.id, company: x.company, date: dateOf(x), amount: Number(x.amount_abs) || 0, direction: x.direction, account: (accounts[x.account_id] || {}).label || null,
      text: (String(x.merchant_name || '') + ' ' + String(x.name || '')).trim().substring(0, 120), category: catOf(x), category_source: x.company === 'ktc' ? x.category_source : x.company_category_source } : null; };
    if (l.transfer_group_id) {
      var g = (groups[l.transfer_group_id] || []).filter(function (x) { return x.id !== l.id; });
      if (g.length > 1) { row.flag = 'paired_twice'; row.fix = { kind: 'unpair', words: 'Unpair it, then pair the right two lines.' }; }
      else if (!g.length) { row.flag = 'one_side_missing'; row.fix = { kind: 'unpair', words: 'Its other side is gone (deleted copy or moved). Unpair it and pair it again, or give it a category.' }; }
      else {
        var x = g[0]; row.other = otherView(x);
        if (x.company !== l.company) { row.flag = 'other_company'; row.fix = { kind: 'unpair', words: companyWords(l, x) + ' Unpair it and give each side its category.' }; }
        else if (x.direction === l.direction || cents(x.amount_abs) !== cents(l.amount_abs) || x.account_id === l.account_id) {
          row.flag = 'mismatch'; row.fix = { kind: 'unpair', words: x.direction === l.direction ? 'Both sides go the same way — unpair it.' : x.account_id === l.account_id ? 'Both sides are in the same account — unpair it.' : 'The amounts differ (' + money(l.amount_abs) + ' and ' + money(x.amount_abs) + ') — unpair it.' };
        } else if (!isTransferLine(x, kinds)) { row.flag = 'double_counted'; row.fix = { kind: 'pair', other_id: x.id, words: 'The other side is still booked as ' + (catOf(x) || 'no category') + ': mark it as this transfer too.' }; }
        else if (days(dateOf(x), dateOf(l)) > PAIR_FAR_DAYS) { row.flag = 'mismatch'; row.fix = { kind: 'none', words: 'The two sides are ' + days(dateOf(x), dateOf(l)) + ' days apart. Check they are the same money; unpair if not.' }; }
        else { row.flag = 'paired_ok'; row.kind_words = transferName(l, x, accounts); }
      }
    } else {
      var own = sidesFor(l, lines);
      var cross = ['ktc', 'nextrade', 'rtm'].filter(function (c) { return c !== l.company; }).reduce(function (a, c) { return a.concat(sidesFor(l, lines, { company: c })); }, []);
      var marks = own.filter(function (c) { return isOwnTransferLine(c); });
      var blanks = own.filter(function (c) { return !catOf(c) || (c.company === 'ktc' ? c.category_source === 'rule' : c.company_category_source === 'rule'); });
      var booked = own.filter(function (c) { return catOf(c) && !isTransferLine(c, kinds) && blanks.indexOf(c) < 0; });
      row.candidates = own.slice(0, 8).map(otherView);
      var kr = ktcRtmSide(l, lines);
      if (kr) { row.flag = 'other_company'; row.other = otherView(kr); row.fix = { kind: 'recategorize', words: companyWords(l, kr) + (l.company === 'ktc' ? (l.direction === 'out' ? ' KTC books it as Professional Fees.' : ' Money back from RTM is a fee refund (Professional Fees).') : '') }; }
      else if (!isOwnTransferLine(l)) { row.flag = 'paired_ok'; row.kind_words = 'Money with another company'; }
      else if (!own.length && cross.length) { row.flag = 'other_company'; row.other = otherView(cross[0]); row.fix = { kind: 'recategorize', words: companyWords(l, cross[0]) + ' Take “Transfer” off and give it its category.' }; }
      else if (marks.length === 1) { row.flag = 'one_side_missing'; row.other = otherView(marks[0]); row.fix = { kind: 'pair', other_id: marks[0].id, safe: true, words: 'Its other side is marked as a transfer too, but they are not paired: pair them.' }; }
      else if (!marks.length && blanks.length === 1 && !booked.length) { row.flag = 'one_side_missing'; row.other = otherView(blanks[0]); row.fix = { kind: 'pair', other_id: blanks[0].id, safe: true, words: 'One line matches (same amount, other way, within 3 days, another account): pair them.' }; }
      else if (!marks.length && !blanks.length && booked.length === 1) { row.flag = 'double_counted'; row.other = otherView(booked[0]); row.fix = { kind: 'pair', other_id: booked[0].id, words: 'The other side is booked as ' + catOf(booked[0]) + ', so the same money counts twice: pair them as one transfer.' }; }
      else if (own.length) { row.flag = 'one_side_missing'; row.fix = { kind: 'choose', words: own.length + ' lines could be the other side: pick the right one.' }; }
      else if (l.transfer_other_account_name) { row.flag = 'outside_hub'; row.fix = { kind: 'none', words: 'Other side: ' + l.transfer_other_account_name + ' (not in the Hub).' }; }
      else { row.flag = 'one_side_missing'; row.fix = { kind: 'record_or_recategorize', words: 'No line in another ' + NAMES[l.company] + ' account matches. If the money went to an account that is not in the Hub, record that account; if it is not a transfer, give it its category.' }; }
    }
    row.flag_words = TRANSFER_FLAGS[row.flag].words; row.rank = TRANSFER_FLAGS[row.flag].rank;
    rows.push(row);
  });
  rows.sort(function (a, b) { return a.rank - b.rank || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0); });
  return rows;
}
// a KTC line whose same money is on an RTM line (or the other way): Max's rule, KTC -> RTM is fees, never an own-account transfer
function ktcRtmSide(l, lines) {
  if (l.company !== 'ktc' && l.company !== 'rtm') { return null; }
  var other = l.company === 'ktc' ? 'rtm' : 'ktc';
  if (l.transfer_group_id) { var g = (lines || []).filter(function (x) { return x.transfer_group_id === l.transfer_group_id && x.id !== l.id && x.company === other; }); if (g.length) { return g[0]; } }
  return sidesFor(l, lines, { company: other })[0] || null;
}
function companyWords(l, x) {
  var pair = [l.company, x.company].sort().join('+');
  if (pair === 'ktc+rtm') { return 'Money between KTC and RTM is not a transfer between own accounts (Max’s rule: KTC → RTM is fees).'; }
  return 'Money between ' + NAMES[l.company] + ' and ' + NAMES[x.company] + ' is between two companies, not between own accounts.';
}
function money(n) { return '$' + (Number(n) || 0).toFixed(2); }

export function transferCounts(rows) {
  var out = {}; Object.keys(TRANSFER_FLAGS).forEach(function (k) { out[k] = 0; });
  (rows || []).forEach(function (r) { out[r.flag] = (out[r.flag] || 0) + 1; });
  out.problems = (rows || []).filter(function (r) { return r.flag !== 'paired_ok' && r.flag !== 'outside_hub'; }).length;
  return out;
}

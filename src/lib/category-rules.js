// v55.83-AHK — ONE rules system for KTC, Nextrade and RTM (Max 13 Dec 2026, plan B approved: "The rules should be in place where I'm
// creating rules, and they're creating rules for it by themselves … It should create the rules automatically, looking for keywords. I should
// be able to edit the rules"; "I should be able to see the rules").
// One rule, whatever the company: words the bank line must contain, money in / out / both, an optional bank account, an optional amount
// range, the category it gives, learned from a pick or written by a person, how many lines it filled, on / off.
// Rules fill only lines with no category (when a rule is saved, every 15 minutes, after each bank sync); they never change a person's pick
// and never mark a line as a transfer (a transfer has two sides: a person pairs it).
// Pure: safe in the browser, on the server and in tests. SWC-safe (var + string concatenation).
import { merchantKey } from './expense-rules';

export var RULE_COMPANIES = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' };
export var RULE_DIRECTION_WORDS = { any: 'Money in or out', 'in': 'Money in only', out: 'Money out only' };
export var RULE_SOURCE_WORDS = { learned: 'Learned from a pick', manual: 'Written by a person' };
export var RULE_PAST_MAX = 500;
export var RULES_SQL_FILE = 'sql/v55-83-AHK-one-rules-system.sql';
export var RULES_SQL_MISSING = 'Money in / out, a bank account and an amount range on a rule need one database update first (' + RULES_SQL_FILE + '). Nothing was changed. The words and the category can be saved without them.';
export var RULES_WHEN = 'Rules fill only lines with no category — by themselves: when a rule is saved, every 15 minutes and after each bank sync. They never change a category a person picked, and they never mark a line as a transfer.';

export function ruleDirection(x) { return x === 'in' || x === 'out' ? x : 'any'; }

// a typed amount → a number with cents (>= 0), null when left empty, NaN when it is not an amount
export function ruleAmount(x) {
  if (x === null || x === undefined || x === '') { return null; }
  var n = Number(String(x).split(',').join('').split('$').join('').trim());
  if (!isFinite(n) || n < 0) { return NaN; }
  return Math.round(n * 100) / 100;
}

// a transfer is never given by a rule: KTC 'transfer'; Nextrade / RTM own_transfer / card_payment; any category whose kind is 'transfer'
export function isTransferCategory(company, cat) {
  if (!cat) { return false; }
  var key = typeof cat === 'string' ? cat : cat.key;
  if (typeof cat === 'object' && cat.kind === 'transfer') { return true; }
  if (company === 'ktc') { return key === 'transfer'; }
  return key === 'own_transfer' || key === 'card_payment';
}

// does this rule's money in / out, account and amount range fit the line? (the words are matched by the company's own matcher)
// A rule saved before the AHK database update has none of these: it fits every line, exactly as before.
export function ruleFits(rule, line) {
  var r = rule || {}; var l = line || {};
  if(r.auto_from && !(Date.parse(l.created_at)>=Date.parse(r.auto_from)))return false;
  var dir = ruleDirection(r.direction);
  if (dir !== 'any' && l.direction !== dir) { return false; }
  if (r.account_id && String(r.account_id) !== String(l.account_id || '')) { return false; }
  var amt = Math.abs(Number(l.amount_abs !== undefined && l.amount_abs !== null ? l.amount_abs : l.amount) || 0);
  if (r.amount_min !== null && r.amount_min !== undefined && r.amount_min !== '' && amt < Number(r.amount_min) - 0.004) { return false; }
  if (r.amount_max !== null && r.amount_max !== undefined && r.amount_max !== '' && amt > Number(r.amount_max) + 0.004) { return false; }
  return true;
}
export function onlyFitting(rules, line) { return (rules || []).filter(function (r) { return ruleFits(r, line); }); }

// the words a learned rule looks for: the description with digits, dates and month names taken out (the same for every company)
export function ruleKeywordOf(line) {
  var l = line || {};
  return merchantKey(l.merchant_name || '') || merchantKey(l.name || '') || null;
}

// what is still missing before Save (null = ready). cats: the company's categories (key, label, kind, active, direction)
export function ruleProblem(company, rule, cats) {
  var r = rule || {};
  if (!RULE_COMPANIES[company]) { return 'Choose KTC, Nextrade or RTM.'; }
  if (!String(r.keyword || r.match_text || '').trim()) { return 'Type the words the bank line must contain.'; }
  var lo = ruleAmount(r.amount_min); var hi = ruleAmount(r.amount_max);
  if (lo !== lo || hi !== hi) { return 'An amount must be a number (for example 125.50), or left empty.'; } // NaN
  if (lo !== null && hi !== null && lo > hi) { return 'The smallest amount is bigger than the largest.'; }
  var key = r.category_key || r.classification || '';
  if (!key) { return 'Pick the category.'; }
  var cat = (cats || []).filter(function (c) { return c && c.key === key; })[0] || null;
  if (cats && !cat) { return 'Pick one of ' + RULE_COMPANIES[company] + '’s categories.'; }
  if (isTransferCategory(company, cat || key)) { return 'A rule never marks a line as a transfer: a transfer has two sides, so a person pairs it.'; }
  if (cat && cat.active === false) { return 'That category is switched off.'; }
  var dir = ruleDirection(r.direction);
  if (cat && company !== 'ktc' && dir !== 'any' && cat.direction && cat.direction !== 'any' && cat.direction !== dir) { return 'The rule’s money in / out must match its category.'; }
  return null;
}

// one shape for every company's rule (what the Rules page shows)
export function ruleView(company, row, names) {
  var r = row || {}; var n = names || {};
  var who = r.updated_by || r.created_by || null;
  return {
    id: r.id, company: company, auto_from:r.auto_from||null, keyword: r.match_text || '', match_mode: r.match_mode || 'phrase',
    direction: ruleDirection(r.direction), account_id: r.account_id || null,
    amount_min: r.amount_min === undefined ? null : r.amount_min, amount_max: r.amount_max === undefined ? null : r.amount_max,
    category_key: company === 'ktc' ? (r.classification || null) : (r.category_key || null),
    source: r.source === 'learned' ? 'learned' : 'manual', active: r.active !== false, auto_apply: r.auto_apply !== false,
    filled: Number(r.hit_count) || 0, last_hit_at: r.last_hit_at || null, updated_at: r.updated_at || r.created_at || null,
    who: who ? (n[who] || 'Someone') : (r.source === 'learned' ? 'The Hub (learned)' : '—'),
    third_party_payer: r.third_party_payer || null
  };
}

// the list "Apply to past lines" shows first: which lines a person must decide, and which are ticked to start with
//   blank: no category yet (ticked) · rule: another rule filled it (ticked) · person: a person picked it (NOT ticked: their pick stands
//   unless they tick it themselves)
export function pastKind(line, company) {
  var l = line || {};
  var now = company === 'ktc' ? l.classification : l.company_category;
  var src = company === 'ktc' ? l.category_source : l.company_category_source;
  if (!now) { return 'blank'; }
  return src === 'rule' ? 'rule' : 'person';
}
export var PAST_KIND_WORDS = { blank: 'No category yet', rule: 'Filled by another rule', person: 'Picked by a person' };
export function pastTicked(kind) { return kind === 'blank' || kind === 'rule'; }

// "12 lines filled" etc.
export function linesWords(n) { var k = Number(n) || 0; return k + ' line' + (k === 1 ? '' : 's'); }

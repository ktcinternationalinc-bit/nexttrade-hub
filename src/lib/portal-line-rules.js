// Tax portal → Income & expenses: category rules from the Tax portal (v55.83-AGZ; Max 12 Dec 2026: "how we can create the rules in the tax
// portal"). The SAME rules and the SAME server routes as the Hub's own rules screens — nothing new on the server, nothing widened:
//   KTC            /api/accounting/expense-rules  (the Hub's Expense rules: list / save_rule / deactivate_rule; Accounting Access +
//                  "bank.classify"). A KTC rule fills KTC's Hub bank lines that have no category the moment it is saved, then every 15 minutes.
//   Nextrade / RTM /api/accounting/company-books  (the Hub's Accounting → Nextrade / RTM → Rules: rules / save_rule / rule_active; the
//                  company's View to list, Manage to save). A rule fills lines with no category when "Apply rules to uncategorized" is pressed.
// Rules apply to Hub bank lines only — never to the Wave history. A person whose Hub role is 'accountant' is refused by both routes (the
// accountant fence), so the screen does not offer rules to them (the accountant route's scope says who may: rulesFlags).
// Pure: safe in the browser and in tests. SWC-safe: var + string concatenation.
import { learnMatchText } from './company-rule-learn';
import { ruleApplicationFeedback } from './expense-rule-feedback';
import { PHRASE_MATCH, ALL_KEYWORDS_MATCH, ANY_KEYWORD_MATCH, isKeywordMatch, parseRuleMatch, ruleMatchLabel } from './bank-rule-match';

export var KTC_RULES_URL = '/api/accounting/expense-rules';
export var COMPANY_RULES_URL = '/api/accounting/company-books';
export var IE_RULES_SENTENCE = 'Rules apply to Hub bank lines only — never to the Wave history.';
var NAME = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' };
export var IE_RULE_WHEN = {
  ktc: 'A KTC rule fills KTC’s Hub bank lines that have no category yet as soon as it is saved, then every 15 minutes. It never changes a category a person picked.',
  nextrade: 'A Nextrade rule fills Nextrade’s bank lines that have no category yet when “Apply rules to uncategorized” is pressed in the Hub (Accounting → Nextrade → Transactions). It never changes a category a person picked.',
  rtm: 'An RTM rule fills RTM’s bank lines that have no category yet when “Apply rules to uncategorized” is pressed in the Hub (Accounting → RTM → Transactions). It never changes a category a person picked.',
};
export var IE_DIRECTION_WORDS = { any: 'Money in or out', out: 'Money out only', 'in': 'Money in only' };

// the ways a rule can match (RTM: a phrase only, as the Hub allows)
export function ieRuleModes(company) {
  if (company === 'rtm') { return [[PHRASE_MATCH, 'Description contains']]; }
  return [[PHRASE_MATCH, 'Description contains'], [ALL_KEYWORDS_MATCH, 'All these words'], [ANY_KEYWORD_MATCH, 'Any of these words']];
}
export function ieModeHint(mode) {
  if (mode === ALL_KEYWORDS_MATCH) { return 'Separate the words with commas or spaces. Every word must be on the line, in any order.'; }
  if (mode === ANY_KEYWORD_MATCH) { return 'Separate the words with commas or spaces. One whole word anywhere on the line is enough.'; }
  return 'Words as the bank writes them on the line.';
}

// "Make a rule" from one Hub bank line (seed = the line's rule field): the words that name who was paid, the line's direction and category.
// lineId only when the line has no category yet — the server checks again that it is still waiting and is not on a private account.
export function ieRuleDraft(seed, company) {
  var s = seed || {};
  var text = learnMatchText({ merchant_name: s.merchant_name, name: s.name }) || String(s.merchant_name || s.name || '').trim().toLowerCase().substring(0, 80);
  return { id: null, lineId: s.blank === true && s.line_id ? s.line_id : null, match_text: text, match_mode: company === 'nextrade' ? ALL_KEYWORDS_MATCH : PHRASE_MATCH,
    direction: company === 'ktc' ? 'any' : (s.direction === 'in' ? 'in' : 'out'), category_key: s.category_key || '', from_line: true };
}
// "Change" on a rule of the list
export function ieRuleEdit(rule) {
  var r = rule || {};
  return { id: r.id, lineId: null, match_text: r.match_text || '', match_mode: r.match_mode || PHRASE_MATCH, direction: r.direction || 'any', category_key: r.category_key || '',
    auto_apply: r.auto_apply, third_party_payer: r.third_party_payer || '' };
}
export function ieRuleNew(company) { return { id: null, lineId: null, match_text: '', match_mode: company === 'nextrade' ? ALL_KEYWORDS_MATCH : PHRASE_MATCH, direction: 'any', category_key: '' }; }

// what is still missing before Save (null = ready)
export function ieRuleProblem(company, form) {
  var f = form || {};
  var m = parseRuleMatch(f.match_text, f.match_mode);
  if (m.error) { return m.error; }
  if (company === 'rtm' && isKeywordMatch(f.match_mode)) { return 'RTM rules match a phrase only.'; }
  if (!f.category_key && !(company === 'ktc' && f.third_party_payer)) { return 'Pick the category.'; }
  return null;
}

// the requests, exactly as the Hub's own screens send them
export function ieRulesListRequest(company) {
  return company === 'ktc' ? { url: KTC_RULES_URL, body: { action: 'list', payload: {} } } : { url: COMPANY_RULES_URL, body: { action: 'rules', company: company } };
}
export function ieRuleCatsRequest(company) {
  return company === 'ktc' ? { url: KTC_RULES_URL, body: { action: 'list', payload: {} } } : { url: COMPANY_RULES_URL, body: { action: 'categories', company: company } };
}
export function ieRuleSaveRequest(company, form) {
  var f = form || {};
  if (company === 'ktc') {
    var payload = { match_text: f.match_text, match_mode: f.match_mode || PHRASE_MATCH, classification: f.category_key || '', auto_apply: f.auto_apply !== false, active: true };
    if (f.id) { payload.id = f.id; }
    if (f.third_party_payer) { payload.third_party_payer = f.third_party_payer; } // kept as it was: the Hub's Expense rules change it
    return { url: KTC_RULES_URL, body: { action: 'save_rule', payload: payload } };
  }
  var rule = { match_text: f.match_text, match_mode: company === 'nextrade' ? (f.match_mode || ALL_KEYWORDS_MATCH) : PHRASE_MATCH, category_key: f.category_key || '',
    direction: f.direction === 'in' || f.direction === 'out' ? f.direction : 'any' };
  if (f.id) { rule.id = f.id; }
  if (f.lineId) { rule.lineId = f.lineId; }
  return { url: COMPANY_RULES_URL, body: { action: 'save_rule', company: company, rule: rule } };
}
// switch a rule off / on (KTC: "Remove" = switched off and kept; "Restore" = saved again, as the Hub's Expense rules do)
export function ieRuleOnOffRequest(company, rule, on) {
  var r = rule || {};
  if (company === 'ktc') {
    if (on !== true) { return { url: KTC_RULES_URL, body: { action: 'deactivate_rule', payload: { id: r.id } } }; }
    return ieRuleSaveRequest('ktc', ieRuleEdit(r));
  }
  return { url: COMPANY_RULES_URL, body: { action: 'rule_active', company: company, id: r.id, active: on === true } };
}

// the answers → one shape for the screen
export function ieRuleCats(company, answer) {
  var list = (answer && answer.categories) || [];
  return list.filter(function (c) { return c && c.key; }).map(function (c) { return { key: c.key, label: c.label || c.key, direction: c.direction || 'any', active: c.active !== false }; });
}
export function ieRulesOf(company, answer) {
  var list = (answer && answer.rules) || [];
  return list.filter(function (r) { return r && r.id; }).map(function (r) {
    return { id: r.id, match_text: r.match_text || '', match_mode: r.match_mode || PHRASE_MATCH, category_key: company === 'ktc' ? (r.classification || '') : (r.category_key || ''),
      direction: company === 'ktc' ? 'any' : (r.direction || 'any'), active: r.active !== false, hits: Number(r.hit_count) || 0, source: r.source || null,
      auto_apply: r.auto_apply, third_party_payer: r.third_party_payer || '' };
  });
}
// the categories a rule may give (switched-on ones whose direction fits the rule's)
export function ieRuleCatChoices(cats, direction) {
  return (cats || []).filter(function (c) { return c.active !== false && (!c.direction || c.direction === 'any' || !direction || direction === 'any' || c.direction === direction); })
    .sort(function (a, b) { return a.label < b.label ? -1 : a.label > b.label ? 1 : 0; });
}
// one rule in words: “Description contains "acme"” (money out only) → Office supplies
export function ieRuleWords(rule, catLabel) {
  var r = rule || {};
  var to = r.category_key ? (catLabel || r.category_key) : (r.third_party_payer ? 'marked as sent to ' + r.third_party_payer : '(no category)');
  var what = isKeywordMatch(r.match_mode) ? ruleMatchLabel(r) : 'Description contains ' + ruleMatchLabel(r);
  return what + (r.direction && r.direction !== 'any' ? ' (' + IE_DIRECTION_WORDS[r.direction].toLowerCase() + ')' : '') + ' → ' + to;
}
// v55.83-AHB (Codex 12 Dec): after a LOST answer to a save, is the rule in the list now? Same company; an edit → that rule with the draft’s
// words, way, direction and category; a new rule → a switched-on rule with them. Never a guess by anything else.
function normWords(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }
export function ieRuleFindSaved(company, rules, form) {
  var f = form || {};
  var mode = company === 'rtm' ? PHRASE_MATCH : (f.match_mode || (company === 'nextrade' ? ALL_KEYWORDS_MATCH : PHRASE_MATCH));
  var dir = company === 'ktc' ? 'any' : (f.direction === 'in' || f.direction === 'out' ? f.direction : 'any');
  return (rules || []).filter(function (r) {
    return r && (f.id ? r.id === f.id : r.active !== false) && normWords(r.match_text) === normWords(f.match_text) && (r.match_mode || PHRASE_MATCH) === mode
      && (r.category_key || '') === (f.category_key || '') && (company === 'ktc' || (r.direction || 'any') === dir);
  })[0] || null;
}
export var IE_RULE_LOST = {
  checking: 'Not confirmed: the answer did not come back. Reading the rules again to see if it was saved — Save is locked until then.',
  saved: 'It was saved: the rule is in the list now (read again after the answer was lost).',
  absent: 'Still not confirmed: the rule is not in the list yet, but the save may still be finishing. Close this and look at the Rules list in a minute — save again only if it is still not there.',
  unknown: 'Still not confirmed: the rules could not be read again. Close this and look at the Rules list before saving again.',
};
// read the rules once after a lost answer (call = rulesCall). → { state: 'saved' | 'unknown', absent, answer } — never saves again by itself.
// Codex 12 Dec: the rule NOT being in the list is not proof it was never saved (the lost save may still finish) → still unknown, Save stays locked.
export function ieRuleLostReadback(company, form, call) {
  return Promise.resolve(call(ieRulesListRequest(company))).then(function (j) {
    if (!j || j.ok !== true) { return { state: 'unknown' }; }
    var hit = ieRuleFindSaved(company, ieRulesOf(company, j), form);
    return hit ? { state: 'saved', answer: { ok: true, readback: true, rule: hit, possibly_applied: company === 'ktc' } } : { state: 'unknown', absent: true };
  }, function () { return { state: 'unknown' }; });
}
// the plain answer after a save
export function ieRuleSavedWords(company, answer, fromLine) {
  if (company === 'ktc') {
    var feedback = ruleApplicationFeedback(answer && answer.applied_now, 'Rule saved.');
    if (feedback.warning) return feedback.text;
    var n = answer && answer.applied_now ? Number(answer.applied_now.applied) || 0 : 0;
    return 'Rule saved. It filled ' + n + ' KTC bank line' + (n === 1 ? '' : 's') + ' with no category just now, and keeps filling new ones.';
  }
  return 'Rule saved' + (fromLine ? ' from this line' : '') + '. ' + NAME[company] + '’s lines with no category get it when “Apply rules to uncategorized” is pressed in the Hub (Accounting → ' + NAME[company] + ' → Transactions).';
}

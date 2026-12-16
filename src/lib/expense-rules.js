// v55.83-PI — Expense rules: pure matching math (Max, Nov 6: "automatically
// remember previous selections for the future and use them... rules
// automatically saved and updated if i manually change something").
//
// merchantKey turns a noisy bank description into a stable key so the SAME
// merchant always maps to the SAME rule: lowercase, strip card/reference
// numbers and dates, keep the first few words. Pure functions; the launch
// test runs the real math.

import { isKeywordMatch, keywordMatchLength, transactionWords } from './bank-rule-match';

export function merchantKey(name) {
  if (!name) { return null; }
  var s = String(name).toLowerCase();
  s = s.replace(/https?:\/\/\S+/g, ' ');            // urls
  s = s.replace(/\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(\/\d{2,4})?/g, ' '); // dates
  s = s.replace(/[#*]\s*\d+/g, ' ');                // #1234 / *9876 refs
  s = s.replace(/\b\w*\d{3,}\w*\b/g, ' ');          // tokens with long digit runs (card/ref/store ids)
  s = s.replace(/[^a-z& ]+/g, ' ');                 // punctuation + stray digits → space
  // v55.83-TR (Max, Nov 17) — month names change every bill ("PSEG … NOV" / "PSEG … DEC"): never part of the key, so the same
  // payee matches month after month. ("may" and "march" are kept: they can be real business names.)
  s = s.replace(/\b(jan|january|feb|february|mar|apr|april|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\b/g, ' ');
  s = s.replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
  if (!s) { return null; }
  var toks = s.split(' ').slice(0, 4);
  var key = toks.join(' ');
  if (key.length < 3) { return null; }              // too short to be a safe rule
  return key;
}

// A rule matches when the transaction's text CONTAINS the rule's match_text.
// v55.83-RC (Max, Nov 8 13:59: "the category testing and applying is not
// working") — both sides are normalized first: case, punctuation and spacing
// never decide a match ("Public Service" catches "PUBLIC  SERVICE",
// "PUBLIC-SERVICE ELEC", "Public Service*Pymt"), and "&" stays a letter.
export function normMatchText(x) {
  return String(x || '').toLowerCase().replace(/[^a-z0-9&]+/g, ' ').replace(/\s+/g, ' ').trim();
}
export function ruleMatches(rule, txnText) {
  if (!rule || !rule.match_text || !txnText) { return false; }
  if (isKeywordMatch(rule.match_mode)) { return keywordMatchLength(rule, transactionWords(txnText), txnText) > 0; }
  var want = normMatchText(rule.match_text);
  if (want.length < 3) { return false; }
  return (' ' + normMatchText(txnText) + ' ').indexOf(want) >= 0;
}

// For alternatives, only a keyword actually found on the line gives the rule specificity.
export function bestRule(rules, txnText, flagOnly) {
  var best = null; var bestLength = 0; var words;
  (rules || []).forEach(function (r) {
    if (!r || r.active === false || !(flagOnly ? r.third_party_payer : r.classification)) { return; }
    var keyword = isKeywordMatch(r.match_mode);
    if (keyword && !words) { words = transactionWords(txnText); }
    var length = keyword ? keywordMatchLength(r, words, txnText) : ruleMatches(r, txnText) ? String(r.match_text).length : 0;
    if (length > bestLength || (length > 0 && length === bestLength && !keyword && isKeywordMatch(best.match_mode))) {
      best = r; bestLength = length;
    }
  });
  return best;
}

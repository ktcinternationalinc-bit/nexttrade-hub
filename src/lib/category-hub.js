// v55.83-AHI — ONE category, everywhere, both ways (Max 13 Dec 2026, plan A approved: "There's just crazy inconsistencies on how we are
// categorizing, in different areas … They should be consistent"; "whatever I put the categories in the KTC transactions, it should show up
// wherever in the taxes as well. And if I change something in the taxes, a category, it should update in the KTC transactions. Whatever the
// latest change was, it should update together. They should refresh any time there's a change."; "the hub overtakes the others").
//
// Pure functions only, safe on the server and in the browser (the screens and the tests use the same rules). Nothing here reads or writes.
//   · the screens that pick a category (each change is audited with its screen)
//   · the Hub line ↔ KTC Wave record line tie: same account (last 4), same amount, dated within 3 days, one to one, nearest first
//   · which Hub category goes with which KTC Wave (tax) account, and the suggestions for tying them
//   · the read-only list Max decides before the two-way sync is switched on (Hub and Wave disagree; transfers with no other side)
// SWC-safe: var + string concatenation.
import { KTC_WAVE_LAST_DAY } from './tax-pack-reports';
import { WAVE_BANK_TYPE, WAVE_CARD_TYPE } from './statement-compare';

export var CATEGORY_SYNC_LAST_DAY = KTC_WAVE_LAST_DAY; // KTC's tax reports read the Wave record up to and including this day
export var CATEGORY_MATCH_DAYS = 3;
export var CATEGORY_PULSE_MS = 30000;   // every open screen asks "anything changed?" this often (only while the page is visible)
export var CATEGORY_MAX_LINES = 500;    // lines per Apply to selected
export var CATEGORY_SETTINGS_KEY = 'category_hub'; // app_settings: { sync: { on, by, at }, ties: { category_key: { account_key, account_name } } }

export var CATEGORY_SCREENS = {
  all_transactions: 'KTC transactions',
  bank_review: 'Bank review',
  company_books: 'Transactions (Nextrade / RTM)',
  portal_transactions: 'Tax portal → Transactions',
  portal_income_expenses: 'Tax portal → Income & expenses',
  reports: 'Reports',
  decisions: 'Hub and tax record — decide',
  rules: 'Rules',
  transfers: 'Transfers check',
  undo: 'Undo',
  wave_follow: 'Follows the tax record'
};
export function screenOf(s) { return Object.prototype.hasOwnProperty.call(CATEGORY_SCREENS, s) ? s : 'unknown'; }
export function screenWords(s) { return CATEGORY_SCREENS[s] || 'another screen'; }

// These changes affect membership, allocations or totals, so a category-only
// patch cannot refresh the screen. Include corrections after reconciliation.
export var ACCOUNTING_RELOAD_ACTIONS = [
  'bank_duplicate_removed', 'bank_duplicate_auto_removed', 'bank_duplicate_restored', 'bank_duplicate_marked',
  'bank_reporting_date_change', 'bank_ownership_reconciled', 'bank_link_lines_moved', 'bank_account_assigned',
  'bank_account_history_visibility', 'bank_account_unlinked', 'bank_link_deleted', 'bank_account_made_private',
  'statement_rows_imported', 'bank_transaction_added_by_hand', 'bank_archive_credit_imported',
  'deposit_matched_to_invoice', 'deposit_split_saved', 'match_reversed', 'invoice_payment_reallocated',
  'customer_credit_applied', 'customer_credit_restored_after_void', 'customer_credit_unapplied', 'customer_credit_reconciled',
  'rtm_bank_matching_undone', 'rtm_bank_reconciled', 'rtm_payment_flagged', 'party_historical_reconciliation',
  'bill_payment_recorded', 'bill_payment_voided', 'bill_payments_from_wire', 'bill_payments_voided_by_wire_undo',
  'bill_category_corrected', 'bill_category_rule_applied', 'nextrade_bill_category_split', 'nextrade_category_mapped',
  'bank_category_updated', 'category_pick', 'company_line_categorized', 'category_create', 'category_verified_stamp',
  'bill_extra_answered', // AJH: who paid the extra on a bill (the "Extra shipping charges" line of the open profit report)
  'bill_release_set', 'bill_release_shares' // which orders a bill belongs to, and the share of each
];
export var CATEGORY_CHANGE_ACTIONS = ['category_change', 'category_change_set', 'category_tie', 'category_sync_switch', 'category_decide',
  'archive_line_move', 'bulk_categorized', 'bank_classify', 'company_category_set', 'company_rules_applied', 'rule_applied_now',
  'rule_applied_on_categorize', 'transfer_paired', 'transfer_unpaired', 'category_pick_undone', 'category_removed', 'company_category_created',
  'company_category_edited'].concat(ACCOUNTING_RELOAD_ACTIONS);

// AJN: what changes an order (its deposit, invoice or payments). The Orders screen reads the live warehouse each time, so it follows only
// these and not the category work above. Books Home follows the same list: the forecast and Projected balance are made of invoices, bills and
// their payments.
export var ORDER_CHANGE_ACTIONS = ['deposit_matched_to_invoice', 'deposit_split_saved', 'match_reversed', 'invoice_payment_reallocated',
  'customer_credit_applied', 'customer_credit_restored_after_void', 'customer_credit_unapplied', 'customer_credit_reconciled',
  'order_deposit_linked', 'order_deposit_unlinked', 'order_deposit_status_set',
  'preload_invoice_created', 'preload_invoice_save', 'preload_invoice_confirm', 'us_invoice_edit', 'invoice_approved', 'invoice_delete', 'invoice_void',
  'invoice_release_copied_from_po', 'invoice_settled', 'invoice_settle_undone',
  'bill_payment_recorded', 'bill_payment_voided', 'bill_payments_from_wire', 'bill_payments_voided_by_wire_undo',
  // the bill itself: a trucking or freight bill is part of an order's checklist, and every bill is part of what we owe
  'bill_created', 'bill_imported_from_file', 'bill_updated', 'bill_voided', 'bill_deleted', 'bill_validated', 'bill_validation_reopened',
  'bill_validation_progress_saved', 'bill_amount_lowered_vendor_agreed', 'bill_release_set',
  'bill_extra_answered', // AMH: the order asks who paid the extra, so it has to hear the answer
  'cash_receive_invoice', 'cash_pay_bill', 'cash_undo', // written by the Cash on Hand functions in the database
  'invoice_archive', 'invoice_cancel', 'invoice_restore', // invoice-lifecycle: 'invoice_' + the action
  'order_override_set', 'order_override_ended', 'order_report_archived', 'order_report_unarchived', 'order_invoice_review_set', 'order_closed_manually', 'order_closed_automatically'];

export var COMPANY_FIELDS = { ktc: 'classification', nextrade: 'company_category', rtm: 'company_category' };
export function categoryField(company) { return COMPANY_FIELDS[company] || null; }

function dayNo(d) { if (!/^\d{4}-\d{2}-\d{2}/.test(String(d || ''))) { return null; } var t = Date.parse(String(d).substring(0, 10) + 'T00:00:00Z'); return isNaN(t) ? null : Math.round(t / 86400000); }
export function addDays(d, n) { var t = Date.parse(String(d).substring(0, 10) + 'T00:00:00Z'); if (isNaN(t)) { return null; } return new Date(t + n * 86400000).toISOString().substring(0, 10); }
export function lineDate(l) { return String((l && (l.posted_date || l.date)) || '').substring(0, 10); }
// a Hub bank line in cents: + money in (a card: payment / credit), − money out (a card: charge)
export function hubCents(l) {
  var abs = Number(l && l.amount_abs); if (!(abs > 0)) { return null; }
  if (l.direction === 'in') { return Math.round(abs * 100); }
  if (l.direction === 'out') { return -Math.round(abs * 100); }
  return null;
}
// a KTC Wave record line on a bank / card account in cents: + debit − credit (bank: debit = money in; card: debit = a payment)
export function waveCents(w) { return (Number(w && w.debit_minor) || 0) - (Number(w && w.credit_minor) || 0); }
export function waveId(w) { return 'w:' + String(w.month_start).substring(0, 10) + ':' + w.source_row; }

// One to one: same amount to the cent, dated within "days", nearest dates first (ties broken by id so the answer never changes).
// hub: [{ id, cents, date }] · wave: [{ id, cents, date }] → { byHub: { hubId: waveId }, byWave: { waveId: hubId } }
export function pairOneToOne(hub, wave, days) {
  var limit = typeof days === 'number' ? days : CATEGORY_MATCH_DAYS;
  var cand = [];
  (hub || []).forEach(function (h) {
    var hd = dayNo(h.date); if (hd === null || typeof h.cents !== 'number') { return; }
    (wave || []).forEach(function (w) {
      if (w.cents !== h.cents) { return; }
      var wd = dayNo(w.date); if (wd === null) { return; }
      var g = Math.abs(hd - wd); if (g > limit) { return; }
      cand.push({ h: String(h.id), w: String(w.id), g: g });
    });
  });
  cand.sort(function (a, b) { return a.g - b.g || (a.h < b.h ? -1 : a.h > b.h ? 1 : 0) || (a.w < b.w ? -1 : a.w > b.w ? 1 : 0); });
  var byHub = {}; var byWave = {};
  cand.forEach(function (c) { if (byHub[c.h] || byWave[c.w]) { return; } byHub[c.h] = c.w; byWave[c.w] = c.h; });
  return { byHub: byHub, byWave: byWave };
}

// (Which Wave record bank account is which Hub account — by its last 3 or 4 digits, no doubt allowed — is the statement comparison's
// rule, AHG: waveAccountsFor in statement-compare.js. The server uses it as it is.)

// ── the Wave transaction behind a bank line: its income / expense side ────────────────────────────────────────────────────────────
// txnLines: every Wave record line of ONE Wave transaction. → { kind: 'one' | 'split' | 'none', account, lines, others }
//   one   — all its income / expense lines are in ONE account (the line can follow a Hub category: they move together)
//   split — income / expense lines in two or more accounts (changed line by line in Income & expenses, never from a bank line)
//   none  — no income / expense line (an invoice payment, a transfer, a card payment, a loan): nothing moves for the tax reports
export function isIncomeExpense(l) { return !!l && (l.account_group === 'Income' || l.account_group === 'Expense'); }
export function isBankSide(l) { return !!l && (l.account_type === WAVE_BANK_TYPE || l.account_type === WAVE_CARD_TYPE); }
export function waveSideOf(txnLines) {
  var ie = (txnLines || []).filter(isIncomeExpense);
  var others = (txnLines || []).filter(function (l) { return !isIncomeExpense(l) && !isBankSide(l); }).map(function (l) { return l.account_name; });
  if (!ie.length) { return { kind: 'none', account: null, lines: [], others: unique(others) }; }
  var accts = unique(ie.map(function (l) { return l.account_name; }));
  if (accts.length > 1) { return { kind: 'split', account: null, accounts: accts, lines: ie, others: unique(others) }; }
  return { kind: 'one', account: accts[0], group: ie[0].account_group, type: ie[0].account_type, lines: ie, others: unique(others) };
}
function unique(a) { var o = []; (a || []).forEach(function (x) { if (x && o.indexOf(x) < 0) { o.push(x); } }); return o; }
// v55.83-AHM (Max 13 Dec 2026: the two halves of a Wave transfer said "Not categorised" in Tax portal → Transactions; they say Transfer)
// A Wave transaction is a transfer between KTC's own accounts when it has no income / expense line and either one of its lines is in a
// Wave "Transfers" account (Transfer Clearing, Transfers between KTC accounts) or all its lines are KTC's own bank / card accounts.
// txnLines: every line of ONE Wave transaction; line: the bank / card line on screen. → null, or { account } (the other side, in words)
export var WAVE_TRANSFER_TYPE = 'Transfers';
export function waveTransferOf(txnLines, line) {
  var all = txnLines || []; if (!all.length || all.some(isIncomeExpense)) { return null; }
  var tr = unique(all.filter(function (l) { return l.account_type === WAVE_TRANSFER_TYPE; }).map(function (l) { return l.account_name; }));
  if (tr.length) { return { account: tr.join(' + ') }; }
  var banks = all.filter(isBankSide);
  if (banks.length < 2 || banks.length !== all.length) { return null; }
  var mine = line ? line.account_name : null;
  var other = unique(banks.map(function (l) { return l.account_name; }).filter(function (n) { return n !== mine; }));
  return { account: other.length ? other.join(' + ') : (mine || 'own accounts') };
}

// ── Hub category ↔ tax (Wave) account ──────────────────────────────────────────────────────────────────────────────────────────────
export var PNL_KINDS = { income: 1, cogs: 1, expense: 1, other_income: 1, other_expense: 1 };
export function isPnlKind(kind) { return !!PNL_KINDS[String(kind || 'expense')]; }
function norm(s) { return String(s || '').toLowerCase().replace(/[–—-]/g, ' ').replace(/[^a-z0-9&]+/g, ' ').replace(/\s+/g, ' ').trim(); }
var FILLER = { expense: 1, expenses: 1, fees: 1, fee: 1, and: 1, '&': 1, the: 1, of: 1 };
function coreWords(s) { return norm(s).split(' ').filter(function (w) { return w && !FILLER[w]; }); }
// ties: { category_key: { account_key, account_name } } → the Hub categories tied to a Wave account name
export function categoriesForAccount(ties, accountName) {
  var out = []; Object.keys(ties || {}).forEach(function (k) { var t = ties[k]; if (t && t.account_name === accountName) { out.push(k); } });
  return out.sort();
}
// Suggestions only (a person ties): the same name, or every word of the category inside exactly one Wave account's name
// ("Consulting" → "Consulting Expense", "Interest" → "Interest Expense"). Income categories only to Income accounts, the rest to Expense.
// cats: [{ key, label, kind }] · targets: [{ key, label|name, group }] (Wave income / expense accounts) → { category_key: target }
export function tieSuggestions(cats, targets) {
  var out = {};
  (cats || []).forEach(function (c) {
    if (!isPnlKind(c.kind)) { return; }
    var wantGroup = c.kind === 'income' || c.kind === 'other_income' ? 'Income' : 'Expense';
    var pool = (targets || []).filter(function (t) { return groupOfTarget(t) === wantGroup && !/^uncategori[sz]ed/i.test(nameOfTarget(t)); });
    var same = pool.filter(function (t) { return norm(nameOfTarget(t)) === norm(c.label); });
    if (same.length === 1) { out[c.key] = same[0]; return; }
    var cw = coreWords(c.label); if (!cw.length) { return; }
    var inside = pool.filter(function (t) { var tw = coreWords(nameOfTarget(t)); return cw.every(function (w) { return tw.indexOf(w) >= 0; }); });
    if (inside.length === 1) { out[c.key] = inside[0]; }
  });
  return out;
}
function nameOfTarget(t) { return String((t && (t.name || t.label || t.account_name)) || ''); }
function groupOfTarget(t) {
  var g = String((t && (t.account_group || t.group)) || '');
  if (g === 'Income' || g === 'income' || g === 'other_income') { return 'Income'; }
  if (g === 'Expense' || g === 'expense' || g === 'cogs' || g === 'other_expense') { return 'Expense'; }
  return g;
}

// ── the list Max decides before the two-way sync is switched on (read only) ─────────────────────────────────────────────────────────
// pairs: [{ hub: line (with classification), wave: bank-side Wave line, side: waveSideOf(...) }] · cats: KTC categories [{ key, label, kind }]
// ties: as above. → rows [{ type, hub, wave, side, hub_label, wave_account, hub_account, suggest }] — only where they disagree.
//   'hub_not_tied'   the Hub category counts in the P&L but is not tied to a tax account yet
//   'disagree'       the Hub category's tax account is not the one the Wave record uses
//   'hub_blank'      the Hub line has no category; the Wave record has one
//   'wave_blank'     the Wave record has it in Uncategorized; the Hub has a category
//   'hub_not_pnl'    the Hub says transfer / loan / payment (not P&L), the Wave record counts it as income or expense
//   'wave_not_pnl'   the Hub counts it as income or expense, the Wave record does not (an invoice payment, a transfer, a card payment)
//   'wave_split'     the Wave record splits it over several accounts (only Income & expenses changes it)
export function decisionRows(pairs, cats, ties) {
  var byKey = {}; (cats || []).forEach(function (c) { byKey[c.key] = c; });
  var rows = [];
  (pairs || []).forEach(function (p) {
    var hubKey = (p.hub && p.hub.classification) || null; var c = hubKey ? byKey[hubKey] : null;
    var hubPnl = !!c && isPnlKind(c.kind) && hubKey !== 'needs_clarification';
    var side = p.side || { kind: 'none' };
    var tie = hubKey && ties ? ties[hubKey] : null;
    var waveAcct = side.kind === 'one' ? side.account : null;
    var waveUnc = !!waveAcct && /^uncategori[sz]ed/i.test(waveAcct);
    var base = { hub: p.hub, wave: p.wave, side: side, hub_key: hubKey, hub_label: c ? c.label : (hubKey || null), wave_account: waveAcct, hub_account: tie ? tie.account_name : null };
    var type = null;
    if (side.kind === 'split') { if (hubKey) { type = 'wave_split'; } }
    else if (side.kind === 'none') { if (hubPnl) { type = 'wave_not_pnl'; } }
    else if (!hubKey || hubKey === 'needs_clarification') { if (!waveUnc) { type = 'hub_blank'; } }
    else if (!hubPnl) { type = 'hub_not_pnl'; }
    else if (!tie) { type = 'hub_not_tied'; }
    else if (waveUnc) { type = 'wave_blank'; }
    else if (tie.account_name !== waveAcct) { type = 'disagree'; }
    if (!type) { return; }
    var back = waveAcct && !waveUnc ? categoriesForAccount(ties, waveAcct) : [];
    rows.push(Object.assign(base, { type: type, wave_categories: back }));
  });
  var order = { disagree: 0, hub_not_pnl: 1, wave_not_pnl: 2, wave_blank: 3, hub_blank: 4, hub_not_tied: 5, wave_split: 6 };
  rows.sort(function (a, b) { return order[a.type] - order[b.type] || (lineDate(a.hub) < lineDate(b.hub) ? -1 : 1); });
  return rows;
}
export var DECISION_WORDS = {
  disagree: 'The Hub and the tax record put it in different accounts',
  hub_not_pnl: 'The Hub says it is not income or expense; the tax record counts it',
  wave_not_pnl: 'The Hub counts it as income or expense; the tax record does not',
  wave_blank: 'The tax record has it as Uncategorized; the Hub has a category',
  hub_blank: 'The Hub line has no category; the tax record has one',
  hub_not_tied: 'The Hub category is not tied to a tax account yet',
  wave_split: 'The tax record splits it over several accounts'
};

// a transfer between own accounts that has no other side (KTC 'transfer' with no pair) — shown as a warning, never quietly dropped
export function isLoneTransfer(l, company) {
  if (!l || l.pending === true || l.review_status === 'duplicate') { return false; }
  var key = company === 'ktc' ? l.classification : l.company_category;
  var transferKey = company === 'ktc' ? key === 'transfer' : (key === 'own_transfer' || key === 'card_payment');
  return transferKey && !l.transfer_group_id && !l.transfer_other_account;
}

// plain words for a change's answer
export function changeWords(r) {
  if (!r) { return ''; }
  var parts = [];
  parts.push((r.updated || 0) + ' line' + (r.updated === 1 ? '' : 's') + ' changed');
  if (r.unchanged) { parts.push(r.unchanged + ' already had it'); }
  if (r.refused && r.refused.length) { parts.push(r.refused.length + ' not changed'); }
  if (r.learned) { parts.push(r.learned + ' rule' + (r.learned === 1 ? '' : 's') + ' learned'); }
  if (r.look_alikes) { parts.push(r.look_alikes + ' look-alike line' + (r.look_alikes === 1 ? '' : 's') + ' filled'); }
  if (r.wave && r.wave.moved) { parts.push(r.wave.moved + ' tax-record line' + (r.wave.moved === 1 ? '' : 's') + ' moved with ' + (r.wave.moved === 1 ? 'it' : 'them')); }
  if (r.wave && r.wave.followed) { parts.push(r.wave.followed + ' Hub line' + (r.wave.followed === 1 ? '' : 's') + ' followed'); }
  return parts.join(' · ') + '.';
}

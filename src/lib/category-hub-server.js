// v55.83-AHI — ONE category, everywhere, both ways: the server side (Max 13 Dec 2026, plan A approved: "whatever I put the categories in
// the KTC transactions, it should show up wherever in the taxes as well. And if I change something in the taxes, a category, it should
// update in the KTC transactions. Whatever the latest change was, it should update together."; "the hub overtakes the others").
//
//   · the settings (app_settings 'category_hub'): which KTC Hub category goes with which tax (Wave record) account, and the two-way
//     switch (OFF until Max or the accountant has decided the list of disagreements)
//   · one audit row per line changed (who, when, before, after, which screen) + one row for the whole change (its Undo)
//   · Undo of a whole change (only the lines nobody changed since), the line's history, the "anything changed?" pulse
//   · KTC up to 31 Oct 2026: a Hub bank line ↔ its line in KTC's Wave record (same account by its last digits, same amount, within 3
//     days, one to one). A Hub change moves the Wave transaction's income / expense lines to the category's tax account (a Hub move through
//     wave_history_move_line — Wave itself is never changed); a move in the tax record changes the Hub line to the one category tied to
//     that account. A follow never starts another follow.
//   · the read-only list Max decides before the switch goes on, and each decision (one line at a time, by a person)
// Nothing is ever deleted. SWC-safe: var + string concatenation.
import { randomUUID } from 'crypto';
import { waveLines, waveTotals, isMissing } from './tax-pack-server';
import { waveAccountsFor } from './statement-compare';
import { ktcAmexDisplayCopies } from './ktc-amex-display';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { NEXTRADE_COMPANY_ID, RTM_COMPANY_ID } from './companies';
import { PAYROLL_RE } from './tax-pack-reports';
import { ieTargetsFromWave } from './portal-income-expenses';
import { categorizeLine, partyName } from './nextrade-bills-server';
import { CATEGORY_SETTINGS_KEY, CATEGORY_SYNC_LAST_DAY, CATEGORY_CHANGE_ACTIONS, ACCOUNTING_RELOAD_ACTIONS, ORDER_CHANGE_ACTIONS, CATEGORY_MATCH_DAYS, addDays, lineDate, hubCents, waveCents,
  waveId, pairOneToOne, waveSideOf, waveTransferOf, isBankSide, categoriesForAccount, decisionRows, isLoneTransfer, isPnlKind, tieSuggestions, screenOf,
  categoryField } from './category-hub';

export var CATEGORY_UNDO_HOURS = 24;
export var CATEGORY_COMPANY_IDS = { ktc: US_WAVE_BUSINESS_ID, nextrade: NEXTRADE_COMPANY_ID, rtm: RTM_COMPANY_ID };
var NEAR = 10;           // days read on each side of a line to tie it one to one
var PAGE = 1000;
var HUB_COLS = 'id, date, posted_date, amount_abs, direction, account_id, name, merchant_name, pending, review_status, wave_business_id, classification, category_source, company_category, company_category_source, transfer_group_id';
var RULES_LAST_RUN = 'expense_rules_last_run';

function nowIso() { return new Date().toISOString(); }
function monthStart(d) { return String(d).substring(0, 7) + '-01'; }
function monthEnd(d) { var y = Number(String(d).substring(0, 4)); var m = Number(String(d).substring(5, 7)); return new Date(Date.UTC(y, m, 0)).toISOString().substring(0, 10); }
function minDate(a, b) { return a < b ? a : b; }
function payrollName(n) { return PAYROLL_RE.test(String(n || '')); }

// ── settings ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function emptyHubSettings() { return { sync: { on: false, by: null, at: null }, ties: {} }; }
export function cleanHubSettings(v) {
  var o = emptyHubSettings();
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { v = null; } }
  if (!v || typeof v !== 'object' || Array.isArray(v)) { return o; }
  if (v.sync && typeof v.sync === 'object') { o.sync = { on: v.sync.on === true, by: v.sync.by || null, at: v.sync.at || null }; }
  if (v.ties && typeof v.ties === 'object' && !Array.isArray(v.ties)) {
    Object.keys(v.ties).forEach(function (k) {
      var t = v.ties[k];
      if (t && typeof t.account_key === 'string' && t.account_key && typeof t.account_name === 'string' && t.account_name) {
        o.ties[k] = { account_key: t.account_key, account_name: t.account_name, by: t.by || null, at: t.at || null };
      }
    });
  }
  return o;
}
export async function readHubSettings(db) {
  var r = await db.from('app_settings').select('key, value, updated_at').eq('key', CATEGORY_SETTINGS_KEY).limit(1);
  if (r.error) { return { error: r.error }; }
  var row = (r.data || [])[0] || null;
  var s = cleanHubSettings(row ? row.value : null); s.updated_at = row ? row.updated_at || null : null;
  return s;
}
async function writeHubSettings(db, s, by) {
  var at = nowIso(); var value = { sync: s.sync, ties: s.ties };
  var up = await db.from('app_settings').upsert({ key: CATEGORY_SETTINGS_KEY, value: value, setting_key: CATEGORY_SETTINGS_KEY, setting_value: JSON.stringify(value), updated_at: at, updated_by: by || null }, { onConflict: 'key' });
  if (up && up.error && /setting_key|setting_value|updated_by|column/.test(String(up.error.message || ''))) {
    up = await db.from('app_settings').upsert({ key: CATEGORY_SETTINGS_KEY, value: value, updated_at: at }, { onConflict: 'key' });
  }
  return up && up.error ? { error: up.error } : { ok: true, at: at };
}
// the tax (Wave record) income / expense accounts a KTC category can be tied to
export async function waveTargets(db, mayPayroll) {
  var t = await waveTotals(db, '2000-01-01', CATEGORY_SYNC_LAST_DAY);
  if (t.error) { return { error: t.error }; }
  return { rows: ieTargetsFromWave(t.rows, mayPayroll === true), totals: t.rows };
}
// the KTC categories with their tie and a suggestion (the tie table)
export async function tieTable(db, mayPayroll) {
  var s = await readHubSettings(db); if (s.error) { return { error: s.error }; }
  var c = await db.from('expense_categories').select('key, label, kind, active').order('sort').order('label');
  if (c.error) { return { error: c.error }; }
  var tg = await waveTargets(db, mayPayroll); if (tg.error) { return { error: tg.error }; }
  var cats = (c.data || []).filter(function (x) { return x.active !== false && isPnlKind(x.kind) && (mayPayroll === true || !payrollName(x.label + ' ' + x.key)); });
  var sugg = tieSuggestions(cats, tg.rows);
  return { ok: true, sync: s.sync, targets: tg.rows, rows: cats.map(function (x) {
    var t = s.ties[x.key] || null; var g = sugg[x.key] || null;
    return { key: x.key, label: x.label, kind: x.kind || 'expense', tie: t, suggest: !t && g ? { account_key: g.key, account_name: g.label } : null };
  }) };
}
export async function saveTie(db, by, key, accountKey, mayPayroll) {
  var s = await readHubSettings(db); if (s.error) { return { error: 'The settings could not be read. Nothing was changed.', status: 503 }; }
  var c = await db.from('expense_categories').select('key, label, kind, active').eq('key', String(key || '')).limit(1);
  if (c.error) { return { error: 'The categories could not be read. Nothing was changed.', status: 503 }; }
  var cat = (c.data || [])[0];
  if (!cat) { return { error: 'Unknown category. Nothing was changed.', status: 400 }; }
  if (!isPnlKind(cat.kind)) { return { error: 'Only income and expense categories are tied to a tax account (transfers, loans and payments are not income or expense). Nothing was changed.', status: 400 }; }
  if (mayPayroll !== true && payrollName(cat.label + ' ' + cat.key)) { return { error: 'Payroll is the super admin’s. Nothing was changed.', status: 403 }; }
  var before = s.ties[cat.key] || null; var after = null;
  if (accountKey) {
    var tg = await waveTargets(db, mayPayroll); if (tg.error) { return { error: 'The tax record’s accounts could not be read. Nothing was changed.', status: 503 }; }
    var t = tg.rows.filter(function (x) { return x.key === accountKey; })[0];
    if (!t) { return { error: 'Pick one of the tax record’s income or expense accounts. Nothing was changed.', status: 400 }; }
    var want = cat.kind === 'income' || cat.kind === 'other_income' ? 'income' : 'expense';
    if (!(cat.kind === 'cogs' && t.group === 'cogs') && String(t.group || '').toLowerCase().indexOf(want) < 0) { return { error: (want === 'income' ? 'An income category goes with an income account.' : 'An expense category goes with an expense account.') + ' Nothing was changed.', status: 400 }; }
    after = { account_key: t.key, account_name: t.label, by: by || null, at: nowIso() };
    s.ties[cat.key] = after;
  } else {
    delete s.ties[cat.key];
  }
  var w = await writeHubSettings(db, s, by); if (w.error) { return { error: 'Not saved (' + (w.error.message || 'database error') + '). Nothing was changed.', status: 500 }; }
  await auditRow(db, by, 'category_tie', 'expense_category', cat.key, { before: before ? before.account_name : null, after: after ? after.account_name : null, account_key: after ? after.account_key : null });
  return { ok: true, key: cat.key, tie: after };
}
export async function setSync(db, by, on) {
  var s = await readHubSettings(db); if (s.error) { return { error: 'The settings could not be read. Nothing was changed.', status: 503 }; }
  var was = s.sync.on === true;
  s.sync = { on: on === true, by: by || null, at: nowIso() };
  var w = await writeHubSettings(db, s, by); if (w.error) { return { error: 'Not saved (' + (w.error.message || 'database error') + '). Nothing was changed.', status: 500 }; }
  await auditRow(db, by, 'category_sync_switch', 'app_settings', CATEGORY_SETTINGS_KEY, { before: was, after: on === true });
  return { ok: true, sync: s.sync };
}

// ── audit: one row per line + one row for the whole change ───────────────────────────────────────────────────────────────────────
async function auditRow(db, by, action, entity, id, details) {
  try { await db.from('hub_audit_log').insert({ actor_id: by || null, action: action, entity: entity, entity_id: id == null ? null : String(id).substring(0, 80), details: details || null }); } catch (e) { /* fail-soft */ }
}
// o: { company, screen, after, lines: [{ id, before }], undo_of, extra } → { change_id, lines }
export async function recordCategoryChange(db, by, o) {
  var after = (o && o.after) || null;
  var changed = ((o && o.lines) || []).filter(function (l) { return l && l.id && (l.before || null) !== after; });
  if (!changed.length) { return { change_id: null, lines: 0 }; }
  var changeId = randomUUID(); var screen = screenOf(o.screen); var company = String(o.company || '');
  var rows = changed.map(function (l) {
    var d = { company: company, before: l.before || null, after: after, screen: screen, change_id: changeId };
    // Mark explicit edits independently of the accountant's verification flag.
    // Old rules, suggestions and other companies never receive this marker.
    if (company === 'ktc' && by && after && !o.undo_of) { d.cash_pick = true; }
    if (o.undo_of) { d.undo_of = o.undo_of; }
    return { actor_id: by || null, action: 'category_change', entity: 'bank_transaction', entity_id: String(l.id), details: d };
  });
  var set = { company: company, screen: screen, after: after, count: changed.length, lines: changed.slice(0, 500).map(function (l) { return { id: String(l.id), before: l.before || null }; }) };
  if (o.undo_of) { set.undo_of = o.undo_of; }
  if (o.extra) { set.extra = o.extra; }
  rows.push({ actor_id: by || null, action: 'category_change_set', entity: 'category_change', entity_id: changeId, details: set });
  var err = null;
  for (var i = 0; i < rows.length; i += 250) {
    try { var r = await db.from('hub_audit_log').insert(rows.slice(i, i + 250)); if (r && r.error && !err) { err = r.error; } } catch (e) { if (!err) { err = e; } }
  }
  return { change_id: err ? null : changeId, lines: changed.length, audit_error: err ? String(err.message || err) : undefined };
}
// reads the categories the lines have now (before a change) → { id: key }
export async function categoriesNow(db, company, ids) {
  var f = categoryField(company); var out = {};
  for (var i = 0; i < ids.length; i += 200) {
    var r = await db.from('bank_transactions').select('id, ' + f).in('id', ids.slice(i, i + 200));
    if (r.error) { return { error: r.error }; }
    (r.data || []).forEach(function (x) { out[x.id] = x[f] || null; });
  }
  return { map: out };
}

// ── "anything changed?" — the newest category change anywhere (every open screen asks every 30 seconds) ─────────────────────────
// the rules job records each run (expense-rules-server runRulesAndRecord: { at, filled, flagged }); only a run that filled lines counts as a change
function rulesFilled(v) { return !!v && ((Number(v.filled) || 0) + (Number(v.flagged) || 0) + (Number(v.changed) || 0)) > 0; }
// The two statement workflows write their own audit trails. Expose only a
// timestamp. Every consumer then re-reads through its own permission checks.
async function latestStatementChange(db) {
  var results = await Promise.all(['acct_stmt_events', 'monthly_bank_statement_audit'].map(async function (table) {
    var q = await db.from(table).select('at').neq('action', 'open_file').order('at', { ascending: false }).limit(1);
    if (q.error && q.error.code !== '42P01' && q.error.code !== 'PGRST205') { throw q.error; }
    return q.data && q.data[0] && q.data[0].at || '';
  }));
  return results.sort().pop();
}
// when somebody last changed something an order shows (Orders screen only)
export async function orderPulse(db) {
  var r = await db.from('hub_audit_log').select('at').in('action', ORDER_CHANGE_ACTIONS).order('at', { ascending: false }).limit(1);
  if (r.error) { return { error: r.error }; }
  return { at: r.data && r.data[0] ? r.data[0].at : null };
}
export async function categoryPulse(db) {
  var r = await db.from('hub_audit_log').select('at').in('action', CATEGORY_CHANGE_ACTIONS).order('at', { ascending: false }).limit(1);
  if (r.error) { return { error: r.error }; }
  var at = r.data && r.data[0] ? r.data[0].at : null;
  try {
    var statementAt = await latestStatementChange(db);
    if (statementAt && (!at || statementAt > at)) { at = statementAt; }
  } catch (e) { return { error: e }; }
  try {
    var s = await db.from('app_settings').select('value, updated_at').eq('key', RULES_LAST_RUN).limit(1);
    var v = s && !s.error && s.data && s.data[0] ? s.data[0] : null;
    var ra = v && v.value && rulesFilled(v.value) ? v.value.at : null;
    if (ra && (!at || ra > at)) { at = ra; }
  } catch (e) { /* the audit answer stands */ }
  return { at: at };
}

// ── which lines changed since a moment (a screen with many lines loaded re-reads only those, not everything) ───────────────────────
// → { lines: [{ id, classification, category_source, company_category, company_category_source, transfer_group_id, review_status, wave_account_id,
//    wave_account_name, category_status }], at } | { too_many: true } (more than CHANGED_MAX, or the rules ran: the screen reloads) | { error }
export var CHANGED_MAX = 500;
var UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function changedLines(db, o) {
  var since = String((o && o.since) || '');
  if (!since || isNaN(Date.parse(since))) { return { too_many: true }; }
  try {
    if ((await latestStatementChange(db)) > since) { return { too_many: true }; }
  } catch (e) { return { too_many: true }; }
  try {
    var s = await db.from('app_settings').select('value').eq('key', RULES_LAST_RUN).limit(1);
    var v = s && !s.error && s.data && s.data[0] ? s.data[0].value : null;
    if (v && rulesFilled(v) && v.at && v.at > since) { return { too_many: true }; }
  } catch (eR) { return { too_many: true }; }
  var r = await db.from('hub_audit_log').select('at, action, entity_id, details').in('action', CATEGORY_CHANGE_ACTIONS).gt('at', since).order('at', { ascending: false }).limit(CHANGED_MAX + 1);
  if (r.error) { return { error: r.error }; }
  var rows = r.data || [];
  if (rows.length > CHANGED_MAX || rows.some(function (a) { return ACCOUNTING_RELOAD_ACTIONS.indexOf(a.action) >= 0; })) { return { too_many: true }; }
  var ids = []; var at = rows.length ? rows[0].at : since;
  function add(x) { x = String(x || ''); if (UUID_RE.test(x) && ids.indexOf(x) < 0) { ids.push(x); } }
  rows.forEach(function (a) {
    add(a.entity_id); var d = a.details || {};
    (Array.isArray(d.lines) ? d.lines : []).forEach(function (l) { add(l && (l.id || l)); });
    (Array.isArray(d.ids) ? d.ids : []).forEach(add);
    if (d.other_id) { add(d.other_id); } if (d.hub_id) { add(d.hub_id); }
  });
  if (ids.length > CHANGED_MAX) { return { too_many: true }; }
  var out = [];
  for (var i = 0; i < ids.length; i += 100) {
    var q = await db.from('bank_transactions').select('id, wave_business_id, account_id, date, posted_date, classification, category_source, company_category, company_category_source, transfer_group_id, review_status, wave_account_id, wave_account_name, category_status').in('id', ids.slice(i, i + 100));
    if (q.error) { return { error: q.error }; }
    (q.data || []).forEach(function (l) {
      if (o.companyId && l.wave_business_id !== o.companyId) { return; }
      if (o.visible && !o.visible(l)) { return; }
      if (o.floor && String(l.posted_date || l.date || '') < o.floor) { return; }
      out.push({ id: l.id, classification: l.classification === undefined ? null : l.classification, category_source: l.category_source || null, company_category: l.company_category || null,
        company_category_source: l.company_category_source || null, transfer_group_id: l.transfer_group_id || null, review_status: l.review_status || null,
        wave_account_id: l.wave_account_id || null, wave_account_name: l.wave_account_name || null, category_status: l.category_status || null });
    });
  }
  return { lines: out, at: at };
}

// ── a line's history (category changes, by whom, from which screen) ─────────────────────────────────────────────────────────────
var HISTORY_ACTIONS = ['category_change', 'category_removed', 'category_decide', 'bank_classify', 'company_category_set', 'category_pick', 'category_pick_undo_point', 'rule_applied_on_categorize',
  'transfer_paired', 'transfer_unpaired', 'category_verified_stamp', 'bank_classify_unconfirmed', 'company_category_set_unconfirmed'];
export async function lineHistory(db, id) {
  var r = await db.from('hub_audit_log').select('at, actor_id, action, details').eq('entity_id', String(id)).in('action', HISTORY_ACTIONS).order('at', { ascending: false }).limit(50);
  if (r.error) { return { error: r.error }; }
  var rows = r.data || [];
  var ids = []; rows.forEach(function (h) { if (h.actor_id && ids.indexOf(h.actor_id) < 0) { ids.push(h.actor_id); } });
  var names = {};
  if (ids.length) { var u = await db.from('users').select('id, name').in('id', ids); if (!u.error) { (u.data || []).forEach(function (x) { names[x.id] = x.name || 'Someone'; }); } }
  return { rows: rows.map(function (h) { return historyRow(h, names); }) };
}
export function historyRow(h, names) {
  var d = h.details || {};
  var after = d.after !== undefined ? d.after : (d.classification || d.category_key || (d.cls || null));
  var before = d.before !== undefined ? d.before : (d.before_classification || d.before_category || null);
  return { at: h.at, who: h.actor_id ? ((names || {})[h.actor_id] || 'Someone') : 'The Hub (automatic)', what: String(h.action || '').replace(/_/g, ' '),
    category: after || null, before: before || null, screen: d.screen || d.via || null, undo_of: d.undo_of || null };
}

// ── KTC: which Wave record bank / card account is each Hub account (by its last digits, no doubt allowed) ──────────────────────────
export async function ktcWaveAccounts(db) {
  var a = await db.from('plaid_accounts').select('plaid_account_id, mask, type, name').eq('wave_business_id', US_WAVE_BUSINESS_ID);
  if (a.error) { return { error: a.error }; }
  var t = await waveTotals(db, '2000-01-01', CATEGORY_SYNC_LAST_DAY); if (t.error) { return { error: t.error }; }
  var byAccount = {}; var byName = {};
  ['bank', 'card'].forEach(function (kind) {
    var mine = (a.data || []).filter(function (x) { return (x.type === 'credit' ? 'card' : 'bank') === kind; });
    var fours = []; mine.forEach(function (x) { var f = String(x.mask || ''); if (/^\d{4}$/.test(f) && fours.indexOf(f) < 0) { fours.push(f); } });
    mine.forEach(function (x) {
      var pick = waveAccountsFor(t.rows, String(x.mask || ''), kind, fours);
      byAccount[x.plaid_account_id] = { kind: kind, mask: String(x.mask || ''), names: pick.names, why: pick.why || null };
      pick.names.forEach(function (n) { (byName[n] = byName[n] || []).push(x.plaid_account_id); });
    });
  });
  return { byAccount: byAccount, byName: byName, totals: t.rows };
}
// Display only. Select the saved posting period, including corrections that crossed a
// month/year boundary. A restricted viewer must clear both dates' history limits.
export function ktcBookPeriod(query, from, to, floor) {
  var start = floor && from < floor ? floor : from;
  if (floor) { query = query.gte('date', floor); }
  return query.or('and(posted_date.gte.' + start + ',posted_date.lte.' + to + '),and(posted_date.is.null,date.gte.' + start + ',date.lte.' + to + ')');
}
async function hubLinesOf(db, accountIds, from, to, display) {
  var cols = display ? HUB_COLS + ', bank_source, authorized_date, iso_currency, category_verified, linked_type, matched_invoice_id, linked_id, amex_display_owner:raw->>account_owner' : HUB_COLS;
  var all = [];
  for (var p = 0; p < 30; p++) {
    var query = db.from('bank_transactions').select(cols).eq('wave_business_id', US_WAVE_BUSINESS_ID).in('account_id', accountIds);
    query = display ? ktcBookPeriod(query, addDays(from, -5), addDays(to, 5), display.floor)
      : query.gte('date', addDays(from, -5)).lte('date', addDays(to, 5));
    var r = await query.order('date', { ascending: !display }).order('id', { ascending: true }).range(p * PAGE, p * PAGE + PAGE - 1);
    if (r.error) { return { error: r.error }; }
    all = all.concat(r.data || []); if ((r.data || []).length < PAGE) { return { rows: all }; }
  }
  return { error: { message: 'too many lines' } };
}
function groupKey(names) { return names.slice().sort().join('|'); }
// One period: Hub lines of the accounts ↔ the Wave record's lines of the same accounts, one to one. → pairs [{ hub, wave, side }]
async function pairPeriod(db, acc, accountIds, from, to, display) {
  var wl = await waveLines(db, display && display.floor && from < display.floor ? display.floor : from, display ? minDate(to, CATEGORY_SYNC_LAST_DAY) : to);
  if (wl.error || !wl.complete) { return { error: wl.error || { message: 'The tax record could not be read in full.' } }; }
  var hl = await hubLinesOf(db, accountIds, from, to, display); if (hl.error) { return { error: hl.error }; }
  if (display) {
    // The same retained occurrence must win for display and both edit directions.
    var view = display;
    var visible = hl.rows.filter(function (l) {
      return l.wave_business_id === US_WAVE_BUSINESS_ID && l.review_status !== 'duplicate' &&
        (!view.visibleAccount || view.visibleAccount(l.account_id)) && (!view.visibleLine || view.visibleLine(l));
    });
    var copies = ktcAmexDisplayCopies(visible, function (id) { return (acc.byAccount[id] || {}).mask; }, US_WAVE_BUSINESS_ID, view.hideAdditional);
    hl.rows = visible.filter(function (l) { return !copies.has(l); });
  }
  var groups = {};
  accountIds.forEach(function (id) { var a = acc.byAccount[id]; if (!a || !a.names.length) { return; } var k = groupKey(a.names); groups[k] = groups[k] || { names: a.names, kind: a.kind, hub: [], wave: [] }; });
  var hubById = {};
  (hl.rows || []).forEach(function (l) {
    if (l.pending === true || l.review_status === 'duplicate' || l.wave_business_id !== US_WAVE_BUSINESS_ID) { return; }
    var a = acc.byAccount[l.account_id]; if (!a || !a.names.length) { return; }
    var d = lineDate(l); if (!d || d < from || d > to) { return; }
    var c = hubCents(l); if (c === null) { return; }
    hubById[l.id] = l; groups[groupKey(a.names)].hub.push({ id: String(l.id), cents: c, date: d });
  });
  var waveById = {}; var byTxn = {};
  (wl.rows || []).forEach(function (r) {
    if (r.wave_transaction_id) { (byTxn[r.wave_transaction_id] = byTxn[r.wave_transaction_id] || []).push(r); }
    if (!isBankSide(r)) { return; }
    var gk = null;
    Object.keys(groups).forEach(function (k) { if (groups[k].names.indexOf(r.account_name) >= 0) { gk = k; } });
    if (!gk) { return; }
    var id = waveId(r); waveById[id] = r;
    groups[gk].wave.push({ id: id, cents: waveCents(r), date: String(r.posted_date || '').substring(0, 10) });
  });
  var pairs = [];
  Object.keys(groups).forEach(function (k) {
    var m = pairOneToOne(groups[k].hub, groups[k].wave, CATEGORY_MATCH_DAYS);
    Object.keys(m.byHub).forEach(function (hid) {
      var w = waveById[m.byHub[hid]];
      var txn = w.wave_transaction_id ? (byTxn[w.wave_transaction_id] || [w]) : [w];
      pairs.push({ hub: hubById[hid], wave: w, side: w.wave_transaction_id ? waveSideOf(txn) : { kind: 'none', account: null, lines: [], others: [] } });
    });
  });
  return { pairs: pairs, hubById: hubById, rows: wl.rows || [], byTxn: byTxn };
}
// the Hub lines asked about (KTC, up to 31 Oct 2026) → { byHub: { id: { wave, side } } }. Read month by month (±10 days).
export async function matchKtcLines(db, lines, acc) {
  var want = (lines || []).filter(function (l) {
    var d = lineDate(l);
    return l && l.wave_business_id === US_WAVE_BUSINESS_ID && d && d <= CATEGORY_SYNC_LAST_DAY && acc.byAccount[l.account_id] && acc.byAccount[l.account_id].names.length;
  });
  var months = {};
  want.forEach(function (l) { var m = monthStart(lineDate(l)); (months[m] = months[m] || []).push(l); });
  var byHub = {};
  var keys = Object.keys(months).sort();
  for (var i = 0; i < keys.length; i++) {
    var ms = months[keys[i]];
    var ids = []; ms.forEach(function (l) { if (ids.indexOf(l.account_id) < 0) { ids.push(l.account_id); } });
    var from = addDays(keys[i], -NEAR); var to = minDate(addDays(monthEnd(keys[i]), NEAR), addDays(CATEGORY_SYNC_LAST_DAY, NEAR));
    var pp = await pairPeriod(db, acc, ids, from, to, {}); if (pp.error) { return { error: pp.error }; }
    var wantIds = {}; ms.forEach(function (l) { wantIds[String(l.id)] = true; });
    pp.pairs.forEach(function (p) { if (wantIds[String(p.hub.id)]) { byHub[String(p.hub.id)] = { wave: p.wave, side: p.side }; } });
  }
  return { byHub: byHub, asked: want.length };
}

// v55.83-AHR — every KTC Hub bank line ↔ its tax-record line in one period (the same one-to-one tie as everywhere: same account by its
// last digits, same amount, within 3 days), for hub-follow-server (the Tax portal follows KTC transactions). → { pairs, byTxn } | { error }
export async function ktcFollowPairs(db, from, to) {
  var acc = await ktcWaveAccounts(db); if (acc.error) { return { error: acc.error }; }
  var ids = Object.keys(acc.byAccount).filter(function (id) { return acc.byAccount[id].names.length > 0; });
  if (!ids.length) { return { pairs: [], byTxn: {} }; }
  var pp = await pairPeriod(db, acc, ids, from, to); if (pp.error) { return { error: pp.error }; }
  return { pairs: pp.pairs, byTxn: pp.byTxn };
}

// ── move a Wave transaction's income / expense side to another tax account (a Hub move; Wave itself is never changed) ─────────────────
// side: waveSideOf(...) of kind 'one' · to: { account_key, account_name }. The database moves one transaction + ORIGINAL account at a
// time and checks the number of lines the caller expects; lines that came from two original accounts move as two steps.
function lineRef(month, row) { return String(month).substring(0, 10) + '#' + row; }
export async function moveWaveSide(db, o) {
  var left = ((o.side && o.side.lines) || []).slice(); var moved = 0; var last = null;
  for (var round = 0; left.length && round < 10; round++) {
    var first = left[0];
    var args = { p_month: String(first.month_start).substring(0, 10), p_row: Number(first.source_row), p_to_account_key: o.to.account_key, p_expected_account: first.account_name,
      p_reason: o.reason, p_by: o.by, p_allow_payroll: o.allowPayroll === true, p_not_before: o.floor || null, p_expected_lines: left.length };
    var r = await db.rpc('wave_history_move_line', args);
    if (r.error) { return { ok: false, moved: moved, code: isMissing(r.error) ? 'missing' : 'error', error: r.error.message || 'database error' }; }
    var d = r.data || {}; var group = null;
    if (d.ok !== true && d.code === 'group' && Array.isArray(d.group_lines) && Number(d.lines_moved) > 0 && Number(d.lines_moved) < left.length) {
      // only the lines of this original account move in this step: exactly those, and only if every one of them is a line we mean to move
      group = {}; d.group_lines.forEach(function (g) { group[lineRef(g.month, g.row)] = true; });
      var ours = {}; left.forEach(function (l) { ours[lineRef(l.month_start, l.source_row)] = true; });
      if (Object.keys(group).some(function (k) { return !ours[k]; })) { return { ok: false, moved: moved, code: 'group' }; }
      args.p_expected_lines = Number(d.lines_moved);
      r = await db.rpc('wave_history_move_line', args);
      if (r.error) { return { ok: false, moved: moved, code: 'error', error: r.error.message || 'database error' }; }
      d = r.data || {};
    }
    if (d.ok !== true) { return { ok: false, moved: moved, code: d.code || 'refused' }; }
    if (d.unchanged !== true) { moved += Number(d.lines_moved) || 0; last = d; }
    if (group) { left = left.filter(function (l) { return !group[lineRef(l.month_start, l.source_row)]; }); }
    else { left = []; }
  }
  return { ok: !left.length, moved: moved, unchanged: moved === 0 && !left.length, code: left.length ? 'group' : undefined, account: last ? last.account || null : null };
}
export var MOVE_CODE_WORDS = {
  missing: 'the tax-record step is not installed', error: 'the database did not answer', group: 'the tax record holds more lines for it than expected',
  changed: 'someone moved it a moment ago', excluded: 'it is left out of the tax record', before_window: 'it is before the history you may see',
  not_income_expense: 'it is not income or expense in the tax record', payroll: 'payroll is the super admin’s', target_not_found: 'the tax account is not in the tax record',
  target_not_income_expense: 'the tax account is not income or expense', not_found: 'the line is not in the tax record', no_transaction: 'the line has no Wave transaction'
};

// ── KTC: one line's category, set only if nobody changed it meanwhile (follows, decisions, Undo) ────────────────────────────────────
export async function setKtcLine(db, by, line, key, o) {
  if (!line || line.wave_business_id !== US_WAVE_BUSINESS_ID) { return { ok: false, code: 'not_found' }; }
  if (line.pending === true) { return { ok: false, code: 'pending' }; }
  if (line.review_status === 'duplicate') { return { ok: false, code: 'duplicate' }; }
  if (line.transfer_group_id && key !== 'transfer') { return { ok: false, code: 'paired' }; }
  var before = line.classification || null;
  if (o && Object.prototype.hasOwnProperty.call(o, 'expected') && (o.expected || null) !== before) { return { ok: false, code: 'changed' }; }
  if (before === (key || null)) { return { ok: true, unchanged: true, before: before }; }
  var upd = db.from('bank_transactions').update({ classification: key || null, category_source: key ? 'classification' : 'cleared', updated_by: by || null })
    .eq('id', line.id).eq('wave_business_id', US_WAVE_BUSINESS_ID);
  upd = before === null ? upd.is('classification', null) : upd.eq('classification', before);
  var r = await upd.select('id');
  if (r.error) { return { ok: false, code: 'error', error: r.error.message || 'database error' }; }
  if (!r.data || !r.data.length) { return { ok: false, code: 'changed' }; }
  return { ok: true, before: before };
}
// Nextrade / RTM: the same database step the books use (a Nextrade expense line makes / voids its KTC bill in the same step)
export async function setCompanyLine(db, by, company, line, cat, o) {
  var cid = CATEGORY_COMPANY_IDS[company];
  if (!line || !cid || company === 'ktc' || line.wave_business_id !== cid) { return { ok: false, code: 'not_found' }; }
  if (line.pending === true) { return { ok: false, code: 'pending' }; }
  if (line.review_status === 'duplicate') { return { ok: false, code: 'duplicate' }; }
  if (line.transfer_group_id) { return { ok: false, code: 'paired' }; }
  var before = line.company_category || null;
  if (o && Object.prototype.hasOwnProperty.call(o, 'expected') && (o.expected || null) !== before) { return { ok: false, code: 'changed' }; }
  if (before === (cat ? cat.key : null)) { return { ok: true, unchanged: true, before: before }; }
  var ctx = { actorId: by, source: 'manual', guarded: false, allowPayroll: !!(o && o.allowPayroll === true), ktcCategory: null, party: null, accountLabel: null };
  if (company === 'nextrade') {
    if (cat) {
      var mp = await db.from('company_category_map').select('category_key, ktc_category').eq('company_id', NEXTRADE_COMPANY_ID).eq('category_key', cat.key);
      if (mp.error) { return { ok: false, code: 'error', error: 'The KTC category mapping could not be read.' }; }
      ctx.ktcCategory = (mp.data && mp.data[0] && mp.data[0].ktc_category) || null;
    }
    ctx.party = await partyName(db);
    if (line.account_id) { var ac = await db.from('plaid_accounts').select('name, mask').eq('plaid_account_id', line.account_id).maybeSingle(); if (!ac.error && ac.data) { ctx.accountLabel = (ac.data.name || '') + (ac.data.mask ? ' ••' + ac.data.mask : ''); } }
  }
  var res = await categorizeLine(db, line, cat, ctx);
  if (!res.ok) { return { ok: false, code: 'refused', error: res.error || 'Not saved.' }; }
  if (res.skipped === true) { return { ok: false, code: 'changed' }; }
  return { ok: true, before: before, ktc_bill: res.action || 'none' };
}

// ── KTC Hub → tax record (up to 31 Oct 2026), when the two-way switch is on ─────────────────────────────────────────────────────────
// o: { by, lines: Hub rows after the change, key, settings?, floor, allowPayroll, screen, force (a person's decision) }
export var FOLLOW_MAX = 150;
export async function followKtcToWave(db, o) {
  var out = { on: false, moved: 0, same: 0, split: 0, none: 0, unmatched: 0, not_tied: 0, left: 0, refused: [] };
  try {
    var s = o.settings || await readHubSettings(db);
    if (s.error) { out.error = 'The two-way settings could not be read — the tax record was not moved.'; return out; }
    if (!(s.sync && s.sync.on === true) && o.force !== true) { return out; }
    out.on = true;
    var lines = (o.lines || []).filter(function (l) { var d = lineDate(l); return l && d && d <= CATEGORY_SYNC_LAST_DAY && l.wave_business_id === US_WAVE_BUSINESS_ID; });
    if (!lines.length) { return out; }
    var tie = o.key ? s.ties[o.key] : null;
    if (!tie) { out.not_tied = lines.length; return out; }
    // Process every selected line, keeping each match query bounded.
    if (lines.length > FOLLOW_MAX) {
      for (var start = 0; start < lines.length; start += FOLLOW_MAX) {
        var part = await followKtcToWave(db, Object.assign({}, o, { lines: lines.slice(start, start + FOLLOW_MAX), settings: s }));
        ['moved','same','split','none','unmatched','not_tied','left'].forEach(function (k) { out[k] += part[k]; });
        out.refused = out.refused.concat(part.refused);
        if (part.error) { out.error = part.error; out.left += Math.max(0, lines.length - start - FOLLOW_MAX); break; }
      }
      return out;
    }
    var acc = await ktcWaveAccounts(db);
    if (acc.error) { out.error = 'The tax record could not be read — the Hub change is saved; the tax record was not moved.'; return out; }
    var m = await matchKtcLines(db, lines, acc);
    if (m.error) { out.error = 'The tax record could not be read in full — the Hub change is saved; the tax record was not moved.'; return out; }
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i]; var hit = m.byHub[String(l.id)];
      if (!hit) { out.unmatched++; continue; }
      if (hit.side.kind === 'split') { out.split++; continue; }
      if (hit.side.kind !== 'one') { out.none++; continue; }
      if (hit.side.account === tie.account_name) { out.same++; continue; }
      var why = 'Follows the Hub category (' + (o.screen ? screenOf(o.screen) : 'hub') + ')';
      var mv = await moveWaveSide(db, { side: hit.side, to: tie, by: o.by, reason: why, allowPayroll: o.allowPayroll, floor: o.floor });
      if (!mv.ok) { out.refused.push({ id: l.id, code: mv.code }); continue; }
      if (mv.unchanged) { out.same++; continue; }
      out.moved++;
      await auditRow(db, o.by, 'archive_line_move', 'wave_archive_line', 'wave_ktc:' + lineRef(hit.side.lines[0].month_start, hit.side.lines[0].source_row),
        { company: 'ktc', book: 'wave_ktc', before_account: hit.side.account, account: tie.account_name, lines_moved: mv.moved, reason: why, via: 'category_follow', screen: screenOf(o.screen), hub_id: String(l.id) });
    }
  } catch (e) { out.error = 'The tax record was not moved (' + ((e && e.message) || 'error') + '). The Hub change is saved.'; }
  return out;
}

// ── tax record → KTC Hub: a moved Wave line's Hub line follows (switch on, exactly ONE Hub category tied to the new account) ──────────
// o: { by, month, row, account: the account it moved to, settings?, force }
export async function followWaveToHub(db, o) {
  var out = { on: false, followed: 0 };
  try {
    var s = o.settings || await readHubSettings(db);
    if (s.error) { out.why = 'settings'; return out; }
    if (!(s.sync && s.sync.on === true) && o.force !== true) { return out; }
    out.on = true;
    var cats = categoriesForAccount(s.ties, o.account);
    if (cats.length !== 1) { out.why = cats.length ? 'several' : 'not_tied'; out.categories = cats; return out; }
    var month = String(o.month || '').substring(0, 10);
    var wl = await waveLines(db, addDays(month, -NEAR), addDays(monthEnd(month), NEAR));
    if (wl.error || !wl.complete) { out.why = 'read'; return out; }
    var movedLine = (wl.rows || []).filter(function (r) { return String(r.month_start).substring(0, 10) === month && Number(r.source_row) === Number(o.row); })[0];
    if (!movedLine || !movedLine.wave_transaction_id) { out.why = 'not_found'; return out; }
    var bank = (wl.rows || []).filter(function (r) { return r.wave_transaction_id === movedLine.wave_transaction_id && isBankSide(r); });
    if (bank.length !== 1) { out.why = bank.length ? 'several_banks' : 'no_bank'; return out; }
    var acc = await ktcWaveAccounts(db); if (acc.error) { out.why = 'read'; return out; }
    var accIds = acc.byName[bank[0].account_name] || [];
    if (!accIds.length) { out.why = 'no_account'; return out; }
    var d = String(bank[0].posted_date || '').substring(0, 10);
    var pp = await pairPeriod(db, acc, accIds, addDays(d, -NEAR), addDays(d, NEAR), {}); if (pp.error) { out.why = 'read'; return out; }
    var want = waveId(bank[0]);
    var p = pp.pairs.filter(function (x) { return waveId(x.wave) === want; })[0];
    if (!p) { out.why = 'unmatched'; return out; }
    var r = await setKtcLine(db, o.by, p.hub, cats[0], { expected: p.hub.classification || null });
    if (!r.ok) { out.why = r.code; return out; }
    out.hub_id = p.hub.id;
    if (r.unchanged) { out.same = 1; return out; }
    var rc = await recordCategoryChange(db, o.by, { company: 'ktc', screen: 'wave_follow', after: cats[0], lines: [{ id: p.hub.id, before: r.before }] });
    out.followed = 1; out.category_key = cats[0]; out.change_id = rc.change_id;
  } catch (e) { out.why = 'error'; }
  return out;
}

// ── Undo a whole change: only the lines that still have what the change gave them ──────────────────────────────────────────────────
// o: { change_id, by, superAdmin, company, visible(line), floor, allowPayroll, payKeys, settings? } → { ok, restored, skipped, follow }
export async function undoChange(db, o) {
  var r = await db.from('hub_audit_log').select('id, at, actor_id, details').eq('action', 'category_change_set').eq('entity_id', String(o.change_id || '')).limit(1);
  if (r.error) { return { error: 'The change could not be read. Nothing was changed.', status: 503 }; }
  var row = (r.data || [])[0];
  if (!row || !row.details || row.details.company !== o.company) { return { error: 'That change was not found. Nothing was changed.', status: 404 }; }
  if (!o.superAdmin && row.actor_id !== o.by) { return { error: 'Only the person who made the change, or the super admin, can undo it. Nothing was changed.', status: 403 }; }
  if (Date.now() - Date.parse(row.at) > CATEGORY_UNDO_HOURS * 3600000) { return { error: 'Undo is offered for ' + CATEGORY_UNDO_HOURS + ' hours after a change. Pick the category again instead. Nothing was changed.', status: 409 }; }
  var u = await db.from('hub_audit_log').select('id').eq('action', 'category_change_set').eq('details->>undo_of', String(o.change_id)).limit(1);
  if (u.error) { return { error: 'The change could not be read. Nothing was changed.', status: 503 }; }
  if (u.data && u.data.length) { return { error: 'This change was already undone. Nothing was changed.', status: 409 }; }
  var after = row.details.after || null; var list = Array.isArray(row.details.lines) ? row.details.lines : [];
  var beforeOf = {}; list.forEach(function (x) { if (x && x.id) { beforeOf[String(x.id)] = x.before || null; } });
  var ids = Object.keys(beforeOf);
  var lines = [];
  for (var i = 0; i < ids.length; i += 200) {
    var lr = await db.from('bank_transactions').select(HUB_COLS).in('id', ids.slice(i, i + 200));
    if (lr.error) { return { error: 'The lines could not be read. Nothing was changed.', status: 503 }; }
    lines = lines.concat(lr.data || []);
  }
  var cats = {};
  if (o.company !== 'ktc') {
    var cr = await db.from('company_categories').select('key, label, kind, is_payroll, active, direction').eq('company_id', CATEGORY_COMPANY_IDS[o.company]);
    if (cr.error) { return { error: 'The categories could not be read. Nothing was changed.', status: 503 }; }
    (cr.data || []).forEach(function (c) { cats[c.key] = c; });
  }
  var field = categoryField(o.company); var skipped = []; var done = {}; var doneLines = {};
  for (var j = 0; j < lines.length; j++) {
    var l = lines[j]; var back = beforeOf[String(l.id)];
    if (l.wave_business_id !== CATEGORY_COMPANY_IDS[o.company] || (o.visible && !o.visible(l))) { skipped.push({ id: l.id, why: 'not_found' }); continue; }
    if (o.floor && lineDate(l) < o.floor) { skipped.push({ id: l.id, why: 'window' }); continue; }
    if ((l[field] || null) !== after) { skipped.push({ id: l.id, why: 'changed' }); continue; }
    var res;
    if (o.company === 'ktc') { res = await setKtcLine(db, o.by, l, back, { expected: after }); }
    else {
      var pk = o.payKeys || {};
      if (!o.superAdmin && (pk[after] || pk[back])) { skipped.push({ id: l.id, why: 'payroll' }); continue; }
      if (back && !cats[back]) { skipped.push({ id: l.id, why: 'gone' }); continue; }
      res = await setCompanyLine(db, o.by, o.company, l, back ? cats[back] : null, { expected: after, allowPayroll: o.allowPayroll });
    }
    if (!res.ok) { skipped.push({ id: l.id, why: res.code || 'refused' }); continue; }
    if (res.unchanged) { continue; }
    var gk = back === null ? '' : back;
    (done[gk] = done[gk] || []).push({ id: l.id, before: after });
    (doneLines[gk] = doneLines[gk] || []).push(l);
  }
  var restored = 0; var follow = null; var changeIds = [];
  var keys = Object.keys(done);
  for (var k = 0; k < keys.length; k++) {
    var key = keys[k] === '' ? null : keys[k];
    var rc = await recordCategoryChange(db, o.by, { company: o.company, screen: 'undo', after: key, lines: done[keys[k]], undo_of: String(o.change_id) });
    if (rc.change_id) { changeIds.push(rc.change_id); }
    restored += done[keys[k]].length;
    if (o.company === 'ktc' && key) {
      var f = await followKtcToWave(db, { by: o.by, lines: doneLines[keys[k]], key: key, settings: o.settings, floor: o.floor, allowPayroll: o.allowPayroll, screen: 'undo' });
      if (f.on) { follow = follow || { moved: 0, refused: 0 }; follow.moved += f.moved; follow.refused += f.refused.length; }
    }
  }
  if (!restored) {
    // nothing went back: the undo is still recorded (so it is not offered again), with the reasons
    await auditRow(db, o.by, 'category_change_set', 'category_change', randomUUID(), { company: o.company, screen: 'undo', after: null, count: 0, lines: [], undo_of: String(o.change_id), skipped: skipped.slice(0, 50) });
  }
  return { ok: true, restored: restored, skipped: skipped, wave: follow, change_ids: changeIds };
}
export var UNDO_SKIP_WORDS = { changed: 'changed again since', window: 'before your history window', payroll: 'payroll (the super admin’s)', paired: 'paired as a transfer',
  pending: 'still pending at the bank', duplicate: 'a duplicate', not_found: 'not found', gone: 'its old category is gone', refused: 'refused', error: 'not saved' };

// ── the list Max (or the accountant) decides before the two-way switch goes on — read only ──────────────────────────────────────────
// o: { from, to, visible(line), mayPayroll } → { rows, lone, ties, sync, compared, not_compared }
export async function categoryDecisions(db, o) {
  var s = await readHubSettings(db); if (s.error) { return { error: s.error }; }
  var c = await db.from('expense_categories').select('key, label, kind, active').order('sort').order('label');
  if (c.error) { return { error: c.error }; }
  var acc = await ktcWaveAccounts(db); if (acc.error) { return { error: acc.error }; }
  var to = minDate(o.to, CATEGORY_SYNC_LAST_DAY); var from = o.from;
  var ids = Object.keys(acc.byAccount).filter(function (id) { return acc.byAccount[id].names.length > 0; });
  var pairs = [];
  if (ids.length && from <= to) {
    for (var q = monthStart(from); q <= to; q = addDays(monthEnd(addDays(q, 62)), 1)) {
      var qEnd = minDate(monthEnd(addDays(q, 62)), to); var qFrom = q < from ? from : q;
      var pp = await pairPeriod(db, acc, ids, addDays(qFrom, -NEAR), addDays(qEnd, NEAR), {});
      if (pp.error) { return { error: pp.error }; }
      pp.pairs.forEach(function (p) { var d = lineDate(p.hub); if (d >= qFrom && d <= qEnd) { pairs.push(p); } });
    }
  }
  var vis = pairs.filter(function (p) {
    if (o.visible && !o.visible(p.hub)) { return false; }
    if (o.mayPayroll !== true && (payrollName(p.side && p.side.account) || payrollName(p.hub.classification) || payrollName(p.hub.name))) { return false; }
    return true;
  });
  var rows = decisionRows(vis, c.data || [], s.ties);
  // KTC lines marked Transfer with no other side (any date) — shown as a warning; nothing changes until a person pairs them (plan C)
  var lone = [];
  var lr = await db.from('bank_transactions').select(HUB_COLS).eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('classification', 'transfer').is('transfer_group_id', null).order('date', { ascending: false }).limit(2000);
  if (!lr.error) { lone = (lr.data || []).filter(function (l) { return isLoneTransfer(l, 'ktc') && (!o.visible || o.visible(l)); }); }
  var labels = {}; (c.data || []).forEach(function (x) { labels[x.key] = x.label; });
  function bankName(id) { var b = id ? acc.byAccount[id] : null; return b && b.names.length ? b.names.join(' / ') : ''; } // the bank account as KTC's tax record names it
  return { ok: true, sync: s.sync, from: from, to: to, compared: vis.length, labels: labels,
    rows: rows.map(function (r) {
      return { type: r.type, hub_id: r.hub.id, date: lineDate(r.hub), amount: Number(r.hub.amount_abs) || 0, direction: r.hub.direction, text: r.hub.merchant_name || r.hub.name || '',
        mask: (acc.byAccount[r.hub.account_id] || {}).mask || null, account_id: r.hub.account_id, bank: r.wave.account_name || bankName(r.hub.account_id), hub_key: r.hub_key, hub_label: r.hub_label, hub_account: r.hub_account, wave_ref: waveId(r.wave), wave_date: String(r.wave.posted_date || '').substring(0, 10),
        wave_account: r.wave_account, wave_bank: r.wave.account_name, wave_categories: r.wave_categories, wave_accounts: r.side && r.side.accounts ? r.side.accounts : undefined,
        wave_text: [r.wave.vendor || r.wave.customer || '', r.wave.description || r.wave.line_description || ''].filter(Boolean).join(' · ').substring(0, 120) };
    }),
    lone: lone.map(function (l) { return { id: l.id, date: lineDate(l), amount: Number(l.amount_abs) || 0, direction: l.direction, text: l.merchant_name || l.name || '', account_id: l.account_id, bank: bankName(l.account_id) }; }) };
}
// one decision, by a person: 'hub' = the Hub category stands (the tax record moves to its account); 'wave' = the tax record stands
// (the Hub line takes the category tied to that account, or the one the person picks)
// o: { by, hub_id, wave_ref, use, category_key, visible, floor, allowPayroll, superAdmin }
export async function decideCategory(db, o) {
  var s = await readHubSettings(db); if (s.error) { return { error: 'The settings could not be read. Nothing was changed.', status: 503 }; }
  var lr = await db.from('bank_transactions').select(HUB_COLS).eq('id', String(o.hub_id || '')).maybeSingle();
  if (lr.error) { return { error: 'The line could not be read. Nothing was changed.', status: 503 }; }
  var line = lr.data;
  if (!line || line.wave_business_id !== US_WAVE_BUSINESS_ID || (o.visible && !o.visible(line))) { return { error: 'That line was not found. Nothing was changed.', status: 404 }; }
  if (o.floor && lineDate(line) < o.floor) { return { error: 'That line is before the history you may see. Nothing was changed.', status: 403 }; }
  if (lineDate(line) > CATEGORY_SYNC_LAST_DAY) { return { error: 'From 1 Nov 2026 the Hub is KTC’s book — there is nothing to decide. Nothing was changed.', status: 400 }; }
  var acc = await ktcWaveAccounts(db); if (acc.error) { return { error: 'The tax record could not be read. Nothing was changed.', status: 503 }; }
  var m = await matchKtcLines(db, [line], acc); if (m.error) { return { error: 'The tax record could not be read in full. Nothing was changed.', status: 503 }; }
  var hit = m.byHub[String(line.id)];
  if (!hit || waveId(hit.wave) !== String(o.wave_ref || '')) { return { error: 'The Hub line and the tax record no longer match the way the list showed. Refresh the list. Nothing was changed.', status: 409 }; }
  // A matched bank reference can stay the same while another reviewer changes the category or its tax mapping.
  var shown = o.expected; var tiedNow = line.classification && s.ties[line.classification];
  if (!shown || shown.account_id !== line.account_id || shown.date !== lineDate(line) || shown.direction !== line.direction ||
      shown.amount !== Number(line.amount_abs) || shown.hub_key !== (line.classification || null) ||
      shown.hub_account !== ((tiedNow && tiedNow.account_name) || null) || shown.wave_account !== (hit.side.kind === "one" ? hit.side.account : null) ||
      shown.wave_date !== String(hit.wave.posted_date || "").substring(0, 10) || hit.side.kind !== "one" ||
      (o.floor && shown.wave_date < o.floor) || (o.allowPayroll !== true && (payrollName(hit.side.account) || payrollName(line.classification) || payrollName(line.name)))) {
    return { error: "Read the list again. The original comparison could not be verified. Nothing was changed.", status: 409 };
  }
  var c = await db.from('expense_categories').select('key, label, kind, active');
  if (c.error) { return { error: 'The categories could not be read. Nothing was changed.', status: 503 }; }
  var byKey = {}; (c.data || []).forEach(function (x) { byKey[x.key] = x; });
  if (o.use === 'hub') {
    var key = line.classification || null; var tie = key ? s.ties[key] : null;
    if (!key) { return { error: 'The Hub line has no category. Pick one first. Nothing was changed.', status: 400 }; }
    if (!tie) { return { error: 'Tie "' + ((byKey[key] && byKey[key].label) || key) + '" to a tax account first (the table at the top). Nothing was changed.', status: 400 }; }
    if (hit.side.kind === 'split') { return { error: 'The tax record splits this over several accounts — change it in Tax portal → Income & expenses. Nothing was changed.', status: 409 }; }
    if (hit.side.kind !== 'one') { return { error: 'The tax record does not count this as income or expense — nothing to move. Nothing was changed.', status: 409 }; }
    if (hit.side.account === tie.account_name) { return { ok: true, unchanged: true }; }
    var why = 'Decided: the Hub category stands (' + ((byKey[key] && byKey[key].label) || key) + ')';
    var mv = await moveWaveSide(db, { side: hit.side, to: tie, by: o.by, reason: why, allowPayroll: o.allowPayroll, floor: o.floor });
    if (!mv.ok) { return { error: 'The tax record was not moved: ' + (MOVE_CODE_WORDS[mv.code] || mv.code || 'refused') + '. Nothing was changed.', status: mv.code === 'payroll' ? 403 : 409 }; }
    await auditRow(db, o.by, 'archive_line_move', 'wave_archive_line', 'wave_ktc:' + lineRef(hit.side.lines[0].month_start, hit.side.lines[0].source_row),
      { company: 'ktc', book: 'wave_ktc', before_account: hit.side.account, account: tie.account_name, lines_moved: mv.moved, reason: why, via: 'category_decision', screen: 'decisions', hub_id: String(line.id) });
    await auditRow(db, o.by, 'category_decide', 'bank_transaction', line.id, { use: 'hub', category: key, before_account: hit.side.account, account: tie.account_name });
    return { ok: true, moved: mv.moved, account: tie.account_name };
  }
  if (o.use === 'wave') {
    var pick = o.category_key || null;
    if (!pick) {
      var tied = hit.side.kind === 'one' ? categoriesForAccount(s.ties, hit.side.account) : [];
      if (tied.length !== 1) { return { error: (tied.length ? 'More than one Hub category is tied to "' + hit.side.account + '"' : 'No Hub category is tied to "' + (hit.side.account || 'that account') + '"') + ' — pick the Hub category. Nothing was changed.', status: 400 }; }
      pick = tied[0];
    }
    if (!byKey[pick] || byKey[pick].active === false) { return { error: 'Pick one of KTC’s categories. Nothing was changed.', status: 400 }; }
    if (o.allowPayroll !== true && payrollName(byKey[pick].label + ' ' + pick)) { return { error: 'Payroll is the super admin’s. Nothing was changed.', status: 403 }; }
    var r = await setKtcLine(db, o.by, line, pick, { expected: line.classification || null });
    if (!r.ok) { return { error: 'The Hub line was not changed: ' + (UNDO_SKIP_WORDS[r.code] || r.code) + '. Nothing was changed.', status: 409 }; }
    var rc = r.unchanged ? { change_id: null } : await recordCategoryChange(db, o.by, { company: 'ktc', screen: 'decisions', after: pick, lines: [{ id: line.id, before: r.before }] });
    await auditRow(db, o.by, 'category_decide', 'bank_transaction', line.id, { use: 'wave', category: pick, before: r.before || null, account: hit.side.account || null });
    return { ok: true, unchanged: r.unchanged === true, category_key: pick, change_id: rc.change_id };
  }
  return { error: 'Say which one stands: the Hub or the tax record. Nothing was changed.', status: 400 };
}

// ── Tax portal → Transactions, KTC up to 31 Oct 2026 (A4): the month as KTC's book holds it ───────────────────────────────────────
// The tax record IS KTC's book up to 31 Oct 2026: the month shows its bank / card lines (with every date fix and move made in the Hub),
// each tied to its Hub bank line where there is one. o: { from, to, visibleAccount(id), visibleLine(row), payroll }
// → { rows, pairedHub: { hubId: waveRef }, left_private, left_payroll }
export async function ktcWaveMonth(db, o) {
  var acc = await ktcWaveAccounts(db); if (acc.error) { return { error: acc.error }; }
  var ids = Object.keys(acc.byAccount).filter(function (id) { return acc.byAccount[id].names.length > 0; });
  var pp = { pairs: [], rows: [], byTxn: {} };
  if (ids.length) { pp = await pairPeriod(db, acc, ids, addDays(o.from, -NEAR), addDays(o.to, NEAR), o); if (pp.error) { return { error: pp.error }; } }
  else {
    var wl = await waveLines(db, o.from, o.to); if (wl.error || !wl.complete) { return { error: wl.error || { message: 'incomplete' } }; }
    pp.rows = wl.rows || []; (pp.rows).forEach(function (r) { if (r.wave_transaction_id) { (pp.byTxn[r.wave_transaction_id] = pp.byTxn[r.wave_transaction_id] || []).push(r); } });
  }
  var hubOf = {}; pp.pairs.forEach(function (p) { hubOf[waveId(p.wave)] = p.hub; });
  var out = []; var pairedHub = {}; var hubPriority = {}; var leftPrivate = 0; var leftPayroll = 0;
  (pp.rows || []).forEach(function (r) {
    if (!isBankSide(r)) { return; }
    var d = String(r.posted_date || '').substring(0, 10);
    var hub = hubOf[waveId(r)] || null;
    var preferHub = hub && (lineDate(hub) !== d || hub.bank_source === '[CSV] PNC' ||
      hub.category_verified || hub.category_source === 'classification' || hub.category_source === 'cleared');
    if (preferHub) { d = lineDate(hub); }
    if (d < o.from || d > o.to) { return; }
    var accIds = acc.byName[r.account_name] || [];
    if (accIds.length && o.visibleAccount && !accIds.some(o.visibleAccount)) { leftPrivate++; return; }
    var txn = r.wave_transaction_id ? (pp.byTxn[r.wave_transaction_id] || [r]) : [r];
    var side = r.wave_transaction_id ? waveSideOf(txn) : { kind: 'none', account: null, lines: [], others: [] };
    if (o.payroll !== true && (payrollName(side.account) || (side.accounts || []).some(payrollName) || payrollName(r.description) || payrollName(r.line_description) || payrollName(r.vendor))) { leftPayroll++; return; }
    if (hub) {
      pairedHub[hub.id] = waveId(r);
      if (preferHub && side.kind !== 'split') { hubPriority[hub.id] = true; }
    }
    var cents = waveCents(r);
    var wt = side.kind === 'none' && r.wave_transaction_id ? waveTransferOf(txn, r) : null; // v55.83-AHM — a transfer in the tax record
    out.push({ id: waveId(r), source: 'wave', date: d, wave_date: r.wave_posted_date ? String(r.wave_posted_date).substring(0, 10) : null, amount: Math.abs(cents) / 100, direction: cents >= 0 ? 'in' : 'out',
      description: r.description || r.line_description || '', merchant: r.vendor || r.customer || '', wave_account: r.account_name, account_id: accIds.length === 1 ? accIds[0] : (hub ? hub.account_id : null),
      hub_id: hub ? hub.id : null, hub_category_key: hub ? (hub.classification || null) : null, hub_transfer: !!(hub && hub.transfer_group_id), hub_pending: !!(hub && hub.pending === true),
      tax_kind: side.kind, tax_account: side.account || null, tax_accounts: side.accounts || null, others: side.others || [],
      tax_transfer: !!wt, tax_transfer_account: wt ? wt.account : null,
      move: side.kind === 'one' ? { month: String(side.lines[0].month_start).substring(0, 10), row: Number(side.lines[0].source_row), lines: side.lines.length, account: side.account } : null });
  });
  out.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  return { rows: out, pairedHub: pairedHub, hubPriority: hubPriority, left_private: leftPrivate, left_payroll: leftPayroll };
}
// One tax-record line's category, chosen in Tax portal → Transactions (a person, on the tax record's own line): the Hub line tied to it
// takes the category, and the Wave transaction's income / expense side moves to the account the category is tied to — both, whatever
// the two-way switch says (the person chose it on the tax record itself).
// o: { by, wave_ref, key, expected_account, expected_category, visibleLine, floor, allowPayroll, payroll }
export async function setWaveRowCategory(db, o) {
  var m = /^w:(\d{4}-\d{2}-\d{2}):(\d+)$/.exec(String(o.wave_ref || ''));
  if (!m) { return { error: 'Pick one line. Nothing was changed.', status: 400 }; }
  var month = m[1]; var row = Number(m[2]);
  if (month > CATEGORY_SYNC_LAST_DAY) { return { error: 'From 1 Nov 2026 the Hub bank feed is KTC’s book. Nothing was changed.', status: 400 }; }
  var s = await readHubSettings(db); if (s.error) { return { error: 'The settings could not be read. Nothing was changed.', status: 503 }; }
  var c = await db.from('expense_categories').select('key, label, kind, active').eq('key', String(o.key || '')).limit(1);
  if (c.error) { return { error: 'The categories could not be read. Nothing was changed.', status: 503 }; }
  var cat = (c.data || [])[0];
  if (!cat || cat.active === false) { return { error: 'Pick one of KTC’s categories. Nothing was changed.', status: 400 }; }
  if (o.payroll !== true && payrollName(cat.label + ' ' + cat.key)) { return { error: 'Payroll lines are changed by the super admin only. Nothing was changed.', status: 403 }; }
  var acc = await ktcWaveAccounts(db); if (acc.error) { return { error: 'The tax record could not be read. Nothing was changed.', status: 503 }; }
  var wl = await waveLines(db, addDays(month, -NEAR), addDays(monthEnd(month), NEAR));
  if (wl.error || !wl.complete) { return { error: 'The tax record could not be read in full. Nothing was changed.', status: 503 }; }
  var r = (wl.rows || []).filter(function (x) { return String(x.month_start).substring(0, 10) === month && Number(x.source_row) === row; })[0];
  if (!r || !isBankSide(r)) { return { error: 'That line is not in the tax record any more. Refresh. Nothing was changed.', status: 404 }; }
  var d = String(r.posted_date || '').substring(0, 10);
  if (o.floor && d < o.floor) { return { error: 'That line is before the history you may see. Nothing was changed.', status: 403 }; }
  var accIds = acc.byName[r.account_name] || [];
  var hub = null; var side;
  if (accIds.length) {
    var pp = await pairPeriod(db, acc, accIds, addDays(d, -NEAR), addDays(d, NEAR), { floor: o.floor }); if (pp.error) { return { error: 'The Hub lines could not be read. Nothing was changed.', status: 503 }; }
    var p = pp.pairs.filter(function (x) { return waveId(x.wave) === String(o.wave_ref); })[0];
    if (p) { hub = p.hub; side = p.side; }
    if (!side) { var tx = r.wave_transaction_id ? (pp.byTxn[r.wave_transaction_id] || [r]) : [r]; side = r.wave_transaction_id ? waveSideOf(tx) : { kind: 'none', lines: [] }; }
  } else {
    var tx2 = r.wave_transaction_id ? (wl.rows || []).filter(function (x) { return x.wave_transaction_id === r.wave_transaction_id; }) : [r];
    side = r.wave_transaction_id ? waveSideOf(tx2) : { kind: 'none', lines: [] };
  }
  if (hub && o.visibleLine && !o.visibleLine(hub)) { return { error: 'That line was not found. Nothing was changed.', status: 404 }; }
  if (o.payroll !== true && (payrollName(side.account) || (side.accounts || []).some(payrollName))) { return { error: 'Payroll lines are changed by the super admin only. Nothing was changed.', status: 403 }; }
  if (Object.prototype.hasOwnProperty.call(o, 'expected_account') && (side.kind === 'one' ? side.account : null) !== (o.expected_account || null)) {
    return { error: 'The tax record changed since your list was loaded. Refresh before saving. Nothing was changed.', status: 409 };
  }
  if (hub && Object.prototype.hasOwnProperty.call(o, 'expected_category') && (hub.classification || null) !== (o.expected_category || null)) {
    return { error: 'The category changed since your list was loaded. Refresh before saving. Nothing was changed.', status: 409 };
  }
  if (side.kind === 'split') { return { error: 'The tax record splits this line over several accounts — change it in Tax portal → Income & expenses. Nothing was changed.', status: 409 }; }
  var tie = s.ties[cat.key] || null;
  if (side.kind === 'one' && !tie) {
    return { error: isPnlKind(cat.kind) ? '"' + cat.label + '" is not tied to a tax account yet — tie it first (Tax portal → Categories → Tax accounts). Nothing was changed.'
      : 'The tax record counts this line as income or expense; "' + cat.label + '" is not income or expense. Change it in Tax portal → Income & expenses. Nothing was changed.', status: 409 };
  }
  if (side.kind !== 'one' && !hub) { return { error: 'This line has no Hub bank line and is not income or expense in the tax record — nothing to change. Nothing was changed.', status: 409 }; }
  // the Hub line first (it can refuse: pending, paired, changed), then the tax record
  var out = { ok: true, hub_id: hub ? hub.id : null, category_key: cat.key, moved: 0, change_id: null };
  if (hub) {
    var h = await setKtcLine(db, o.by, hub, cat.key, { expected: hub.classification || null });
    if (!h.ok) { return { error: 'Not saved: the Hub line is ' + (UNDO_SKIP_WORDS[h.code] || h.code) + '. Nothing was changed.', status: 409 }; }
    if (!h.unchanged) { out.change_id = (await recordCategoryChange(db, o.by, { company: 'ktc', screen: 'portal_transactions', after: cat.key, lines: [{ id: hub.id, before: h.before }] })).change_id; }
  }
  if (side.kind === 'one' && tie && side.account !== tie.account_name) {
    var why = 'Category picked on the tax record line (' + cat.label + ')';
    var mv = await moveWaveSide(db, { side: side, to: tie, by: o.by, reason: why, allowPayroll: o.allowPayroll, floor: o.floor });
    if (!mv.ok) { out.ok = !hub; out.wave_error = 'The tax record was not moved: ' + (MOVE_CODE_WORDS[mv.code] || mv.code || 'refused') + (hub ? '. The Hub line is saved.' : '.'); if (!hub) { return { error: out.wave_error + ' Nothing was changed.', status: 409 }; } }
    else if (!mv.unchanged) {
      out.moved = mv.moved; out.account = tie.account_name;
      await auditRow(db, o.by, 'archive_line_move', 'wave_archive_line', 'wave_ktc:' + lineRef(side.lines[0].month_start, side.lines[0].source_row),
        { company: 'ktc', book: 'wave_ktc', before_account: side.account, account: tie.account_name, lines_moved: mv.moved, reason: why, via: 'tax_portal_transactions', screen: 'portal_transactions', hub_id: hub ? String(hub.id) : null });
    }
  }
  return out;
}

// v55.83-AHK — ONE rules system for KTC, Nextrade and RTM, server side (Max 13 Dec 2026, plan B: "I should be able to see the rules …
// I should be able to edit the rules"). The Rules page (CategoryRulesPanel.jsx) is the same in the Hub and in the Tax portal and asks
// /api/accounting/categories for everything here:
//   listRules   every rule of one company: words, money in / out, account, amount range, category, learned or written by a person, who,
//               how many lines it filled, on / off
//   saveRule    a new rule or a changed one (a changed learned rule becomes "written by a person": the learner never changes it again);
//               then the rules fill blank lines right away ("on save")
//   switchRule  on / off; "Delete" switches it off and the history keeps it (nothing is ever deleted)
//   pastLines   "Apply to past lines" — the list first: every line the rule fits that has another category or none
//   applyPast   only the lines the person ticked, each only if it still has the category the list showed; one undoable change
// KTC rules: us_expense_rules (classification). Nextrade / RTM: company_rules (category_key). Every change: hub_audit_log.
// SWC-safe: var + string concatenation.
import { parseRuleMatch, isKeywordMatch } from './bank-rule-match';
import { writeRuleMode } from './bank-rule-storage';
import { ruleMatches } from './expense-rules';
import { normMatch, bestCompanyRule } from './companies';
import { applyRuleToAll, applyExpenseRules, readRulesLastRun, learnRule } from './expense-rules-server';
import { learnPlan } from './company-rule-learn';
import { CATEGORY_COMPANY_IDS, recordCategoryChange, setKtcLine, setCompanyLine, readHubSettings, followKtcToWave } from './category-hub-server';
import { readWithOptional, loadCompanyCats, autoFillCompany, RULE_EXTRAS } from './company-rules-auto';
import { ruleView, ruleProblem, ruleFits, ruleAmount, ruleDirection, isTransferCategory, pastKind, RULE_PAST_MAX, RULES_SQL_MISSING } from './category-rules';
import { audit } from './audit-server';
import { US_WAVE_BUSINESS_ID } from './business-of';

var KTC_BASE = 'id, match_text, classification, auto_apply, active, source, hit_count, last_hit_at, created_by, updated_by, created_at, updated_at';
var KTC_OPTIONAL = ['third_party_payer', 'direction', 'account_id', 'amount_min', 'amount_max','auto_from'];
var CO_BASE = 'id, match_text, category_key, direction, active, hit_count, created_by, updated_by, created_at, updated_at';
var CO_OPTIONAL = RULE_EXTRAS.concat(['source']);
var LINE_COLS = 'id, date, posted_date, amount_abs, direction, account_id, name, merchant_name, pending, review_status, wave_business_id, transfer_group_id, ';
function isUuid(x) { return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(x || '')); }
function text(l) { return String(l.merchant_name || '') + ' ' + String(l.name || ''); }

// the company's categories in one shape: { key, label, kind, active, direction, is_payroll }
export async function ruleCategories(db, company) {
  if (company === 'ktc') {
    var k = await db.from('expense_categories').select('key, label, kind, active, sort').order('sort').order('label');
    if (k.error) { return { error: k.error }; }
    return { data: (k.data || []).map(function (c) { return { key: c.key, label: c.label, kind: c.kind || 'expense', active: c.active !== false, direction: 'any', is_payroll: false }; }) };
  }
  var r = await loadCompanyCats(db, CATEGORY_COMPANY_IDS[company]);
  if (r.error) { return { error: r.error }; }
  return { data: (r.data || []).map(function (c) { return { key: c.key, label: c.label, kind: c.kind || null, active: c.active !== false, direction: c.direction || 'any', is_payroll: c.is_payroll === true }; }) };
}

async function readRuleRows(db, company, id) {
  if (company === 'ktc') {
    return readWithOptional(function (cols) { var q = db.from('us_expense_rules').select(cols); if (id) { q = q.eq('id', id); } return q.order('updated_at', { ascending: false }).limit(id ? 1 : 3000); }, KTC_BASE, KTC_OPTIONAL);
  }
  return readWithOptional(function (cols) { var q = db.from('company_rules').select(cols).eq('company_id', CATEGORY_COMPANY_IDS[company]); if (id) { q = q.eq('id', id); } return q.order('updated_at', { ascending: false }).limit(id ? 1 : 3000); }, CO_BASE, CO_OPTIONAL);
}
// one small read: are the AHK fields there (the SQL ran)?
export async function rulesReady(db, company) {
  var t = company === 'ktc' ? 'us_expense_rules' : 'company_rules';
  var opt = company === 'ktc' ? KTC_OPTIONAL : CO_OPTIONAL;
  var r = await readWithOptional(function (cols) { return db.from(t).select(cols).limit(1); }, 'id', opt);
  return !r.error && sqlReady(company, r.missing);
}
// the AHK fields are there (the SQL ran) when none of them was missing on read
function sqlReady(company, missing) {
  var need = company === 'ktc' ? ['direction', 'account_id', 'amount_min', 'amount_max'] : ['account_id', 'amount_min', 'amount_max', 'source'];
  return !(missing || []).some(function (c) { return need.indexOf(c) >= 0; });
}

// the bank accounts a rule may name: this company's, the private ones only for a person who may see them
export async function ruleAccounts(db, company, visible) {
  var r = await db.from('plaid_accounts').select('plaid_account_id, name, mask, type, wave_business_id').eq('wave_business_id', CATEGORY_COMPANY_IDS[company]);
  if (r.error) { return { error: r.error }; }
  return { data: (r.data || []).filter(function (a) { return visible ? visible({ account_id: a.plaid_account_id }) : true; })
    .map(function (a) { return { id: a.plaid_account_id, label: (a.name || 'Account') + (a.mask ? ' ••' + a.mask : '') }; }) };
}

async function namesOf(db, ids) {
  var u = ids.filter(function (x, i) { return x && ids.indexOf(x) === i; });
  var out = {};
  if (!u.length) { return out; }
  var r = await db.from('users').select('id, name').in('id', u.slice(0, 500));
  if (!r.error) { (r.data || []).forEach(function (x) { out[x.id] = x.name || 'Someone'; }); }
  return out;
}

// o: { visible } → { rules, categories, accounts, sql_ready, last_run }
export async function listRules(db, company, o) {
  var rr = await readRuleRows(db, company, null);
  if (rr.error) { return { error: rr.error }; }
  var rows = rr.data || [];
  // before the AHK update Nextrade / RTM rules carry no "learned" mark: the Hub's own history says which ones it learned
  if (company !== 'ktc' && rr.missing.indexOf('source') >= 0 && rows.length) {
    var learned = {};
    var a = await db.from('hub_audit_log').select('entity_id').eq('action', 'company_rule_learned').eq('entity', 'company_rule').limit(5000);
    if (!a.error) { (a.data || []).forEach(function (x) { learned[x.entity_id] = true; }); }
    rows = rows.map(function (r) { return Object.assign({}, r, { source: learned[String(r.id)] ? 'learned' : 'manual' }); });
  }
  var names = await namesOf(db, rows.map(function (r) { return r.updated_by || r.created_by; }));
  var cats = await ruleCategories(db, company);
  if (cats.error) { return { error: cats.error }; }
  var acc = await ruleAccounts(db, company, o && o.visible);
  var accounts = acc.error ? [] : acc.data;
  var shown = {}; accounts.forEach(function (x) { shown[x.id] = true; });
  return {
    rules: rows.map(function (r) {
      var v = ruleView(company, r, names);
      if (v.account_id && !shown[v.account_id]) { v.account_id = null; v.account_hidden = true; } // a private account is never named to someone who may not see it
      v.gives_transfer = isTransferCategory(company, cats.data.filter(function (c) { return c.key === v.category_key; })[0] || v.category_key); // an old rule for a transfer: it never writes now
      return v;
    }),
    categories: cats.data, accounts: accounts, sql_ready: sqlReady(company, rr.missing), last_run: await readRulesLastRun(db)
  };
}

// o: { by, rule: { id?, keyword, match_mode, direction, account_id, amount_min, amount_max, category_key }, visible }
export async function saveRule(db, company, o) {
  var r = (o && o.rule) || {};
  var cats = await ruleCategories(db, company);
  if (cats.error) { return { error: 'The categories could not be read. Nothing was changed.', status: 503 }; }
  var problem = ruleProblem(company, r, cats.data);
  if (problem) { return { error: problem, status: 400 }; }
  var match = company === 'ktc' ? parseRuleMatch(r.keyword, r.match_mode) : parseRuleMatch(r.keyword, r.match_mode, normMatch);
  if (match.error) { return { error: match.error, status: 400 }; }
  if (match.match_text.length>200) return {error:'Keep the rule under 201 characters.',status:400};
  var dir = ruleDirection(r.direction); var lo = ruleAmount(r.amount_min); var hi = ruleAmount(r.amount_max);
  var acct = r.account_id ? String(r.account_id) : null;
  if (acct) {
    var acc = await ruleAccounts(db, company, o.visible);
    if (acc.error) { return { error: 'The bank accounts could not be read. Nothing was changed.', status: 503 }; }
    if (!acc.data.some(function (a) { return a.id === acct; })) { return { error: 'Pick one of ' + company.toUpperCase() + '’s bank accounts (or none).', status: 400 }; }
  }
  var before = null;
  if (r.id) {
    if (!isUuid(r.id)) { return { error: 'Pick a rule.', status: 400 }; }
    var b = await readRuleRows(db, company, r.id);
    if (b.error) { return { error: 'The rule could not be read. Nothing was changed.', status: 503 }; }
    if (!b.data.length) { return { error: 'That rule was not found.', status: 404 }; }
    before = ruleView(company, b.data[0], {});
    if (before.account_id && !(o.visible ? o.visible({ account_id: before.account_id }) : true)) { return { error: 'That rule names a bank account you cannot see: only someone who sees it can change the rule.', status: 403 }; }
  }
  var ready = await rulesReady(db, company);
  var wantsExtras = (company === 'ktc' && dir !== 'any') || acct || lo !== null || hi !== null;
  if (wantsExtras && !ready) { return { error: RULES_SQL_MISSING, status: 409, sql_missing: true }; }
  var now = new Date().toISOString(); var key = r.category_key || r.classification;
  var row = { match_text: match.match_text, match_mode: match.match_mode, active: true, updated_by: o.by, updated_at: now };
  if (r.apply_existing === true) {
    row.auto_from = null;
    if (company === 'ktc') row.auto_apply = true;
  } else if (r.future_only === true) row.auto_from = now;
  else if (before?.auto_from) row.auto_from = null;
  if (company === 'ktc') { row.classification = key; row.source = 'manual'; } else { row.category_key = key; row.direction = dir; }
  if (ready) { row.account_id = acct; row.amount_min = lo; row.amount_max = hi; if (company === 'ktc') { row.direction = dir; } else { row.source = 'manual'; } }
  var table = company === 'ktc' ? 'us_expense_rules' : 'company_rules';
  var saved;
  if (r.id) {
    saved = await writeRuleMode(row, function (x) { var q = db.from(table).update(x).eq('id', r.id); if (company !== 'ktc') { q = q.eq('company_id', CATEGORY_COMPANY_IDS[company]); } return q.select('id'); });
  } else {
    row.created_by = o.by;
    if (company === 'ktc') { row.auto_apply = true; } else { row.company_id = CATEGORY_COMPANY_IDS[company]; }
    saved = await writeRuleMode(row, function (x) { return db.from(table).insert(x).select('id'); });
  }
  if (saved.error) { return { error: saved.error.code === '23505' || /duplicate|unique/i.test(String(saved.error.message || '')) ? 'There is already a rule for those words — change that one instead.' : 'Not saved (' + saved.error.message + ').', status: 409 }; }
  if (!saved.data || !saved.data.length) { return { error: 'That rule was not found.', status: 404 }; }
  var id = saved.data[0].id;
  var after = { auto_from:row.auto_from||null, keyword: match.match_text, match_mode: match.match_mode, direction: dir, account_id: acct, amount_min: lo, amount_max: hi, category_key: key, source: 'manual' };
  await audit(db, o.by, 'category_rule_saved', 'category_rule', id, { company: company, created: !r.id, before: before, after: after });
  if(row.auto_from)return {id,created:!r.id,filled:null,future_only:true};
  // "on save": the rules fill blank lines right away (only blanks — never a person's pick)
  var filled = null, more = false, problems = 0, waitingPayroll = 0;
  try {
    if (company === 'ktc') {
      var fresh = await readRuleRows(db, company, id);
      var fr = fresh.data && fresh.data[0];
      if (fr && fr.active && !fr.auto_from) {
        var ap = await applyRuleToAll(db, fr, { by: o.by, visible: o.visible, floor: o.floor });
        filled = ap && !ap.error ? ap.applied : null;
        problems = ap.problems || 0;
        if (ap.before && ap.before.length) {
          for (var n=0; n<ap.before.length; n+=500) {
            var logged = await recordCategoryChange(db, o.by, { company: company, screen: 'rules', after: fr.classification,
              lines: ap.before.slice(n,n+500).map(function (l) { return { id:l.id, before:l.c }; }),
              extra:{ rule_id:id, past:true, automatic:true } });
            if (logged.audit_error) problems++;
          }
        }
      }
    } else {
      var af = await autoFillCompany(db, company, { source: 'rule saved', ruleIds: [id], visible:o.visible, floor:o.floor, by:o.by });
      more = af.more; problems = af.problems || 0; waitingPayroll = af.waiting_payroll || 0;
      filled = af.error || af.not_installed ? null : af.filled; if (af.waiting_bill) { after.waiting_bill = af.waiting_bill; }
    }
  } catch (eF) { filled = null; }
  return { id: id, created: !r.id, filled: filled, more:more, problems:problems, waiting_payroll:waitingPayroll, waiting_bill: after.waiting_bill || 0 };
}

// o: { by, id, on, deleted } — "Delete" = switch off, said so in the history
export async function switchRule(db, company, o) {
  if (!isUuid(o.id)) { return { error: 'Pick a rule.', status: 400 }; }
  var table = company === 'ktc' ? 'us_expense_rules' : 'company_rules';
  if (o.on === true) {
    var b = await readRuleRows(db, company, o.id);
    if (b.error) { return { error: 'The rule could not be read. Nothing was changed.', status: 503 }; }
    if (!b.data.length) { return { error: 'That rule was not found.', status: 404 }; }
    var v = ruleView(company, b.data[0], {});
    var cats = await ruleCategories(db, company);
    if (!cats.error && isTransferCategory(company, cats.data.filter(function (c) { return c.key === v.category_key; })[0] || v.category_key)) { return { error: 'A rule never marks a line as a transfer, so this one stays off.', status: 400 }; }
  }
  var q = db.from(table).update({ active: o.on === true, updated_by: o.by, updated_at: new Date().toISOString() }).eq('id', o.id);
  if (company !== 'ktc') { q = q.eq('company_id', CATEGORY_COMPANY_IDS[company]); }
  var u = await q.select('id');
  if (u.error) { return { error: 'Not saved (' + u.error.message + ').', status: 500 }; }
  if (!u.data || !u.data.length) { return { error: 'That rule was not found.', status: 404 }; }
  await audit(db, o.by, o.on === true ? 'category_rule_on' : (o.deleted === true ? 'category_rule_deleted' : 'category_rule_off'), 'category_rule', o.id, { company: company });
  return { id: o.id, active: o.on === true };
}

// the lines a rule fits (any date the person may see), with their category now
async function fittingLines(db, company, rule, o) {
  var cid = CATEGORY_COMPANY_IDS[company];
  var f = company === 'ktc' ? 'classification, category_source, category_verified' : 'company_category, company_category_source';
  var out = [];
  for (var pg = 0; pg < 40; pg++) {
    var q = db.from('bank_transactions').select(LINE_COLS + f).eq('wave_business_id', cid).not('pending', 'is', true).is('transfer_group_id', null)
      .or('review_status.is.null,review_status.neq.duplicate');
    var r = await q.order('date', { ascending: false }).order('id', { ascending: true }).range(pg * 1000, pg * 1000 + 999);
    if (r.error) { return { error: r.error }; }
    out = out.concat(r.data || []);
    if (!r.data || r.data.length < 1000) { break; }
  }
  var probe = { id: rule.id, match_text: rule.keyword, match_mode: rule.match_mode, active: true, category_key: rule.category_key, classification: rule.category_key };
  return { data: out.filter(function (l) {
    if (o.visible && !o.visible(l)) { return false; }
    if (o.floor && String(l.posted_date || l.date || '') < o.floor) { return false; }
    if (!ruleFits(rule, l)) { return false; }
    return company === 'ktc' ? ruleMatches(probe, text(l)) : !!bestCompanyRule([probe], text(l));
  }) };
}

// o: { id, visible, floor, payKeys (company payroll categories), allowPayroll } → { rule, lines: [...], more, total }
export async function pastLines(db, company, o) {
  if (!isUuid(o.id)) { return { error: 'Pick a rule.', status: 400 }; }
  var b = await readRuleRows(db, company, o.id);
  if (b.error) { return { error: 'The rule could not be read.', status: 503 }; }
  if (!b.data.length) { return { error: 'That rule was not found.', status: 404 }; }
  var rule = ruleView(company, b.data[0], {});
  var cats = await ruleCategories(db, company);
  if (cats.error) { return { error: 'The categories could not be read.', status: 503 }; }
  var catBy = {}; cats.data.forEach(function (c) { catBy[c.key] = c; });
  if (isTransferCategory(company, catBy[rule.category_key] || rule.category_key)) { return { error: 'A rule never marks a line as a transfer.', status: 400 }; }
  var fl = await fittingLines(db, company, rule, o);
  if (fl.error) { return { error: 'The bank lines could not be read.', status: 503 }; }
  var pay = o.payKeys || {};
  var rows = [];
  fl.data.forEach(function (l) {
    var now = company === 'ktc' ? (l.classification || null) : (l.company_category || null);
    if (now === rule.category_key) { return; }
    if (now && isTransferCategory(company, catBy[now] || now)) { return; } // a transfer line stays a person's (two sides)
    if (company === 'ktc' && l.category_verified === true) { return; }
    if (now && pay[now] && o.allowPayroll !== true) { return; } // moving a line out of payroll would show the salary: the super admin's step
    var kind = pastKind(l, company);
    rows.push({ id: l.id, date: String(l.posted_date || l.date || '').substring(0, 10), amount: Number(l.amount_abs) || 0, direction: l.direction,
      text: text(l).trim().substring(0, 120), account_id: l.account_id || null, now: now, now_label: now ? ((catBy[now] || {}).label || now) : null, kind: kind });
  });
  return { rule: rule, rule_label: (catBy[rule.category_key] || {}).label || rule.category_key, total: rows.length, more: rows.length > RULE_PAST_MAX, lines: rows.slice(0, RULE_PAST_MAX) };
}

// o: { by, id, picks: [{ id, expected }], visible, floor, allowPayroll, superAdmin, payKeys } — only what the person ticked
export async function applyPast(db, company, o) {
  var picks = Array.isArray(o.picks) ? o.picks.filter(function (p) { return p && isUuid(p.id); }) : [];
  if (!picks.length) { return { error: 'Tick the lines to change.', status: 400 }; }
  if (picks.length > RULE_PAST_MAX) { return { error: 'At most ' + RULE_PAST_MAX + ' lines at a time.', status: 400 }; }
  var pl = await pastLines(db, company, { id: o.id, visible: o.visible, floor: o.floor, payKeys: o.payKeys, allowPayroll: o.allowPayroll });
  if (pl.error) { return pl; }
  var allowed = {}; pl.lines.forEach(function (l) { allowed[l.id] = l; });
  var cats = await ruleCategories(db, company);
  if (cats.error) { return { error: 'The categories could not be read. Nothing was changed.', status: 503 }; }
  var cat = cats.data.filter(function (c) { return c.key === pl.rule.category_key; })[0];
  if (!cat || cat.active === false) { return { error: 'The rule’s category is switched off. Nothing was changed.', status: 409 }; }
  var cid = CATEGORY_COMPANY_IDS[company];
  var f = company === 'ktc' ? 'classification, category_source' : 'company_category, company_category_source';
  var done = []; var skipped = [];
  for (var i = 0; i < picks.length; i++) {
    var p = picks[i];
    if (!allowed[p.id]) { skipped.push({ id: p.id, why: 'not_listed' }); continue; }
    var lr = await db.from('bank_transactions').select(LINE_COLS + f).eq('id', p.id).eq('wave_business_id', cid).maybeSingle();
    if (lr.error || !lr.data) { skipped.push({ id: p.id, why: lr.error ? 'error' : 'not_found' }); continue; }
    var res = company === 'ktc' ? await setKtcLine(db, o.by, lr.data, cat.key, { expected: p.expected === undefined ? allowed[p.id].now : (p.expected || null) })
      : await setCompanyLine(db, o.by, company, lr.data, cat, { expected: p.expected === undefined ? allowed[p.id].now : (p.expected || null), allowPayroll: o.allowPayroll === true });
    if (!res.ok) { skipped.push({ id: p.id, why: res.code || 'refused', error: res.error || undefined }); continue; }
    if (res.unchanged) { continue; }
    done.push({ id: p.id, before: res.before || null, row: lr.data });
  }
  var change = done.length ? await recordCategoryChange(db, o.by, { company: company, screen: 'rules', after: cat.key, lines: done.map(function (d) { return { id: d.id, before: d.before }; }), extra: { rule_id: pl.rule.id, past: true } }) : { change_id: null };
  var wave = null;
  if (company === 'ktc' && done.length) {
    try {
      var hs = await readHubSettings(db);
      if (hs && !hs.error && hs.sync && hs.sync.on) {
        wave = await followKtcToWave(db, { by: o.by, lines: done.map(function (d) { return Object.assign({}, d.row, { classification: cat.key }); }), key: cat.key, settings: hs, floor: o.floor || null, allowPayroll: o.allowPayroll === true, screen: 'rules' });
      }
    } catch (eW) { wave = null; }
  }
  if (done.length) {
    var table = company === 'ktc' ? 'us_expense_rules' : 'company_rules';
    var hr = await readRuleRows(db, company, pl.rule.id);
    var hc = hr.data && hr.data[0] ? Number(hr.data[0].hit_count) || 0 : 0;
    await db.from(table).update({ hit_count: hc + done.length }).eq('id', pl.rule.id);
    await audit(db, o.by, 'category_rule_applied_past', 'category_rule', pl.rule.id, { company: company, changed: done.length, skipped: skipped.length, change_id: change.change_id });
  }
  return { changed: done.length, skipped: skipped, change_id: change.change_id, wave: wave };
}

// "Run the rules now": the same blank-only fill the 15-minute timer does, for one company
export async function runRulesFor(db, company, by) {
  if (company === 'ktc') {
    var r = await applyExpenseRules(db, 500);
    if (r && r.error) { return { error: 'The rules could not run (' + r.error + ').', status: 503 }; }
    await audit(db, by, 'category_rules_run', 'company', US_WAVE_BUSINESS_ID, { company: company, filled: (r && r.applied) || 0 });
    return { filled: (r && r.applied) || 0 };
  }
  var a = await autoFillCompany(db, company, { source: 'pressed' });
  if (a.error) { return { error: 'The rules could not run (' + a.error + ').', status: 503 }; }
  if (a.not_installed) { return { error: 'Rules need one small database update before they can fill lines: run sql/v55-83-VK-rule-apply-guard.sql. Nothing was changed.', status: 409 }; }
  await audit(db, by, 'category_rules_run', 'company', CATEGORY_COMPANY_IDS[company], { company: company, filled: a.filled, waiting_bill: a.waiting_bill });
  return { filled: a.filled, waiting_bill: a.waiting_bill, waiting_payroll: a.waiting_payroll, more: a.more };
}

// v55.83-AHK (Max 13 Dec, plan B: "Every pick creates or updates a rule from the description's keywords") — a pick in the Tax portal teaches
// a rule too, the same way the Hub's screens do: KTC through learnRule (one rule per words; a person's own rule is never changed by it);
// Nextrade / RTM through learnPlan (the books' learner). Never from a private account, a payroll category or a transfer. Best effort: the
// pick is already saved, so a problem here is reported and never undoes it. lines: the Hub rows that changed (id, name, merchant_name,
// direction, account_id). → [{ state: 'created' | 'updated' | 'kept' | 'failed', rule_id, keyword }]
export async function learnFromPick(db, company, lines, key, by) {
  var out = [];
  try {
    if (!key || !lines || !lines.length) { return out; }
    var priv = await privateAccountsOrNull(db);
    if (!priv) { return [{ state: 'failed', error: 'Could not check private accounts — no rule learned.' }]; }
    var cats = await ruleCategories(db, company);
    if (cats.error) { return [{ state: 'failed', error: 'Could not read the categories — no rule learned.' }]; }
    var cat = cats.data.filter(function (c) { return c.key === key; })[0];
    if (!cat || isTransferCategory(company, cat) || cat.is_payroll === true) { return out; }
    var seen = {};
    if (company === 'ktc') {
      for (var i = 0; i < lines.length && out.length < 20; i++) {
        var l = lines[i]; if (!l || priv[l.account_id]) { continue; }
        var t = text(l).trim(); if (!t || seen[t]) { continue; } seen[t] = true;
        var lr = await learnRule(db, t, key, by, l);
        if (lr && (lr.learned || lr.updated)) { out.push({ state: lr.learned ? 'created' : 'updated', rule_id: lr.learned === true ? null : (lr.learned || lr.updated), keyword: null }); }
      }
      return out;
    }
    var cid = CATEGORY_COMPANY_IDS[company];
    var rq = await readWithOptional(function (cols) { return db.from('company_rules').select(cols).eq('company_id', cid).limit(5000); }, 'id, match_text, category_key, direction, active, hit_count', []);
    if (rq.error) { return [{ state: 'failed', error: 'Could not read the rules — no rule learned.' }]; }
    var rules = rq.data;
    for (var j = 0; j < lines.length && out.length < 20; j++) {
      var ln = lines[j]; if (!ln || priv[ln.account_id]) { continue; }
      var plan = learnPlan(rules, ln, { key: cat.key, is_payroll: cat.is_payroll });
      if (plan.op === 'none' || plan.op === 'same' || plan.op === 'covered') { continue; }
      var sk = plan.text + '|' + plan.direction; if (seen[sk]) { continue; } seen[sk] = true;
      var now = new Date().toISOString();
      if (plan.op === 'update') {
        var up = await db.from('company_rules').update({ category_key: cat.key, active: true, updated_by: by, updated_at: now }).eq('id', plan.rule.id).eq('company_id', cid).select('id, match_text, category_key, direction, active, hit_count').maybeSingle();
        if (up.error || !up.data) { out.push({ state: 'failed', keyword: plan.text, error: 'The rule was not updated.' }); continue; }
        rules = rules.map(function (r) { return r.id === up.data.id ? up.data : r; });
        await audit(db, by, 'company_rule_learned', 'company_rule', up.data.id, { company: company, match_text: plan.text, direction: plan.direction, from: plan.was, to: cat.key, how: 'updated from a pick in the Tax portal' });
        out.push({ state: 'updated', rule_id: up.data.id, keyword: plan.text });
      } else {
        var ins = await db.from('company_rules').insert({ company_id: cid, match_text: plan.text, category_key: cat.key, direction: plan.direction, active: true, created_by: by, updated_by: by, updated_at: now }).select('id, match_text, category_key, direction, active, hit_count').maybeSingle();
        if (ins.error || !ins.data) { if (!(ins.error && ins.error.code === '23505')) { out.push({ state: 'failed', keyword: plan.text, error: 'The rule was not saved.' }); } continue; }
        rules.push(ins.data);
        await audit(db, by, 'company_rule_learned', 'company_rule', ins.data.id, { company: company, match_text: plan.text, direction: plan.direction, to: cat.key, how: 'created from a pick in the Tax portal' });
        out.push({ state: 'created', rule_id: ins.data.id, keyword: plan.text });
      }
    }
  } catch (e) { out.push({ state: 'failed', error: 'No rule learned (' + ((e && e.message) || 'error') + ').' }); }
  return out;
}
// private accounts (fail closed: a read problem → null; the column not there yet → none are private)
async function privateAccountsOrNull(db) {
  try {
    var r = await db.from('plaid_accounts').select('plaid_account_id, is_private').eq('is_private', true);
    if (r.error) { var c = String(r.error.code || ''); return (c === '42703' || c === 'PGRST204') && /is_private/.test(String(r.error.message || '')) ? {} : null; }
    var out = {}; (r.data || []).forEach(function (a) { out[a.plaid_account_id] = true; });
    return out;
  } catch (e) { return null; }
}

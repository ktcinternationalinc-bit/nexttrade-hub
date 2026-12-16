// v55.83-AHK — Nextrade and RTM rules now fill lines by themselves, like KTC's (Max 13 Dec 2026, plan B: "KTC, RTM and Nextrade behave the
// same: rules fill only blank lines, on their own (on save, every 15 minutes, after each bank sync); they never overwrite a person's pick").
// Before AHK a Nextrade / RTM rule wrote only when a person pressed "Apply rules"; that button stays.
// What the automatic run fills: a line with NO category that no person ever touched (company_category_source empty), not pending, not a
// duplicate, not one side of a transfer, on an account the books show. Every write goes through the guarded database step
// (hub_company_categorize_if_open): under the line's lock it fills the line only if it is still waiting — a person's pick a moment ago wins.
// What it leaves for a person (counted, shown on the Rules page):
//   · a Nextrade line whose category makes a KTC bill (a bill is a person's step: "Apply rules" in the books makes it, as before);
//   · a payroll category (moving a line into or out of payroll is a person's step);
//   · a rule that gives a transfer (never: a transfer has two sides, a person pairs it).
// The database step needs a signed-in person: the rule acts for the person who last saved it (its owner); the line's history says it
// was the rule. SWC-safe: var + string concatenation.
import { readRuleModes } from './bank-rule-storage';
import { bestCompanyRule } from './companies';
import { categorizeLine, wantsBill, loadBillCutoff, beforeCutoff } from './nextrade-bills-server';
import { CATEGORY_COMPANY_IDS, recordCategoryChange } from './category-hub-server';
import { ruleFits, isTransferCategory } from './category-rules';
import { audit } from './audit-server';

export var AUTO_FILL_MAX = 300; // lines per company per run; the rest on the next run (15 minutes)
var LINE_COLS = 'id, created_at, date, posted_date, amount_abs, direction, account_id, name, merchant_name, pending, review_status, wave_business_id, company_category, company_category_source, transfer_group_id';
var RULE_BASE = 'id, match_text, category_key, direction, active, hit_count, created_by, updated_by, created_at, updated_at';
export var RULE_EXTRAS = ['account_id', 'amount_min', 'amount_max', 'auto_from'];

// reads with optional columns: a column the database does not have yet (AHK SQL not run) is left out and named in "missing"
export async function readWithOptional(read, base, optional) {
  var opt = (optional || []).slice();
  for (var t = 0; t <= (optional || []).length; t++) {
    var cols = base + (opt.length ? ', ' + opt.join(', ') : '');
    var r = await readRuleModes(function (mode) { return read(cols + mode); });
    if (!r.error) { return { data: r.data || [], missing: (optional || []).filter(function (c) { return opt.indexOf(c) < 0; }) }; }
    var msg = String(r.error.message || '');
    var drop = opt.filter(function (c) { return msg.indexOf(c) >= 0; });
    if (!drop.length) { return { error: r.error }; }
    opt = opt.filter(function (c) { return drop.indexOf(c) < 0; });
  }
  return { error: { message: 'The rules could not be read.' } };
}

export async function loadCompanyCats(db, cid) {
  var r = await db.from('company_categories').select('id, key, label, kind, is_payroll, active, sort, direction, makes_ktc_bill').eq('company_id', cid).order('sort').order('label');
  if (r.error && /makes_ktc_bill/.test(String(r.error.message || ''))) { r = await db.from('company_categories').select('id, key, label, kind, is_payroll, active, sort, direction').eq('company_id', cid).order('sort').order('label'); }
  if (r.error && /direction/.test(String(r.error.message || ''))) { r = await db.from('company_categories').select('id, key, label, kind, is_payroll, active, sort').eq('company_id', cid).order('sort').order('label'); }
  return r;
}

// the rule a line gets (null = none): the company's own matcher (longest words win), among the rules whose money in / out, account and
// amount fit the line and whose category may take the line's direction
export function companyRuleFor(rules, cats, line) {
  var byKey = {}; (cats || []).forEach(function (c) { if (c && c.active !== false) { byKey[c.key] = c; } });
  var usable = (rules || []).filter(function (r) {
    var c = byKey[r.category_key];
    if (!c || r.active === false) { return false; }
    if (!(r.direction === 'any' || !r.direction || r.direction === line.direction)) { return false; }
    if (c.direction && c.direction !== 'any' && c.direction !== line.direction) { return false; }
    return ruleFits(r, line);
  });
  return bestCompanyRule(usable, String(line.merchant_name || '') + ' ' + String(line.name || ''));
}

async function hiddenAccounts(db, cid) {
  if (cid !== CATEGORY_COMPANY_IDS.rtm) { return { set: {} }; }
  var out = {};
  for (var off = 0; off < 5000; off += 500) {
    var a = await db.from('plaid_accounts').select('plaid_account_id').eq('excluded_wave_business_id', cid).eq('hide_unlinked_transactions', true).order('plaid_account_id').range(off, off + 499);
    if (a.error) { return { error: a.error }; }
    (a.data || []).forEach(function (x) { out[x.plaid_account_id] = true; });
    if (!a.data || a.data.length < 500) { break; }
  }
  return { set: out };
}

// o: { source: 'timer' | 'bank sync' | 'rule saved', ruleIds: [ids] (only what THOSE rules win), max }
export async function autoFillCompany(db, company, o) {
  var opts = o || {};
  var out = { company: company, filled: 0, waiting_bill: 0, waiting_payroll: 0, waiting_owner: 0, skipped: 0, problems: 0, more: false, not_installed: false };
  var cid = CATEGORY_COMPANY_IDS[company];
  if (!cid || company === 'ktc') { out.error = 'Choose Nextrade or RTM.'; return out; }
  try {
    var inst = await db.rpc('hub_company_books_installed'); var gq = await db.rpc('hub_company_rule_guard_installed');
    if (inst.error || inst.data !== true || gq.error || gq.data !== true) { out.not_installed = true; return out; } // the guarded step is the only way a rule writes
    var cats = await loadCompanyCats(db, cid); if (cats.error) { out.error = 'The categories could not be read.'; return out; }
    var rr = await readWithOptional(function (cols) { return db.from('company_rules').select(cols).eq('company_id', cid).eq('active', true).limit(5000); }, RULE_BASE, RULE_EXTRAS);
    if (rr.error) { out.error = 'The rules could not be read.'; return out; }
    var rules = rr.data.filter(function (r) { return !isTransferCategory(company, (cats.data || []).filter(function (c) { return c.key === r.category_key; })[0] || r.category_key); });
    if (!rules.length) { return out; }
    var only = Array.isArray(opts.ruleIds) && opts.ruleIds.length ? opts.ruleIds.map(String) : null;
    var hid = await hiddenAccounts(db, cid); if (hid.error) { out.error = 'The accounts could not be read.'; return out; }
    var cutoff = company === 'nextrade' ? await loadBillCutoff(db) : null; if (cutoff && cutoff.error) { cutoff = null; }
    var lines = [];
    for (var pg = 0; pg < 10; pg++) {
      var lq = await db.from('bank_transactions').select(LINE_COLS).eq('wave_business_id', cid).is('company_category', null).is('company_category_source', null)
        .is('transfer_group_id', null).not('pending', 'is', true).or('review_status.is.null,review_status.neq.duplicate')
        .order('date', { ascending: false }).order('id', { ascending: true }).range(pg * 1000, pg * 1000 + 999);
      if (lq.error) { out.error = 'The bank lines could not be read.'; return out; }
      lines = lines.concat(lq.data || []); if (!lq.data || lq.data.length < 1000) { break; }
    }
    var byKey = {}; (cats.data || []).forEach(function (c) { byKey[c.key] = c; });
    var max = Number(opts.max) > 0 ? Number(opts.max) : AUTO_FILL_MAX;
    var tried = 0; var hits = {}; var done = {};
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      if (hid.set[ln.account_id] || (opts.visible && !opts.visible(ln)) ||
          (opts.floor && String(ln.posted_date || ln.date || '') < opts.floor)) { continue; }
      var rule = companyRuleFor(rules, cats.data || [], ln);
      if (!rule) { continue; }
      if (only && only.indexOf(String(rule.id)) < 0) { continue; }
      var cat = byKey[rule.category_key];
      if (cat.is_payroll === true) { out.waiting_payroll++; continue; }
      if (company === 'nextrade' && wantsBill(ln, cat) && !beforeCutoff(ln, cutoff)) { out.waiting_bill++; continue; }
      var owner = rule.updated_by || rule.created_by || null;
      if (!owner) { out.waiting_owner++; continue; }
      if (tried >= max) { out.more = true; break; }
      tried++;
      var res = await categorizeLine(db, ln, cat, { actorId: owner, source: 'rule', guarded: true, allowPayroll: false, ktcCategory: null, party: null, accountLabel: null, cutoff: cutoff || undefined });
      if (!res.ok) { out.problems++; continue; }
      if (res.skipped === true) { out.skipped++; continue; }
      out.filled++; hits[rule.id] = (hits[rule.id] || 0) + 1;
      (done[cat.key] = done[cat.key] || []).push({ id: ln.id, before: null });
    }
    var hitIds = Object.keys(hits);
    for (var h = 0; h < hitIds.length; h++) {
      var rw = rules.filter(function (r) { return String(r.id) === hitIds[h]; })[0];
      await db.from('company_rules').update({ hit_count: (Number(rw.hit_count) || 0) + hits[hitIds[h]] }).eq('id', hitIds[h]);
    }
    var keys = Object.keys(done);
    for (var k = 0; k < keys.length; k++) {
      await recordCategoryChange(db, opts.by || null, { company: company, screen: 'rules', after: keys[k], lines: done[keys[k]], extra: { automatic: true, source: String(opts.source || 'timer') } });
    }
    if (out.filled > 0) { await audit(db, opts.by || null, 'company_rules_applied', 'company', cid, { company: company, categorized: out.filled, automatic: true, source: String(opts.source || 'timer'), only_rules: only, guarded: true }); }
  } catch (e) { out.error = (e && e.message) || 'The rules could not run.'; }
  return out;
}

export async function autoFillCompanies(db, source) {
  var n = await autoFillCompany(db, 'nextrade', { source: source });
  var r = await autoFillCompany(db, 'rtm', { source: source });
  return { nextrade: n, rtm: r, filled: (n.filled || 0) + (r.filled || 0), waiting_bill: n.waiting_bill || 0, error: n.error || r.error || null };
}

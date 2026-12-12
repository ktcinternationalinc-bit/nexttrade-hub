// /api/accounting/accountant — the accountant's bank lines and categories (Max, 5 Dec 2026: "I should be able to let the accountant look
// at the bank transactions as well as reports and all that stuff. And categorizations. And it should be some sort of settings that I
// can set for each user who's an accountant."). Reports stay at /api/accounting/tax-pack.
// Actions (POST { action, company, ... }):
//   scope        → per company: reports / bank / categories / categories_edit for the caller, + the visibility window's first day
//   bank_lines   { company, from, to } → the company's bank lines (needs "Bank transactions: <company>")
//   categories   { company }           → the company's category list (needs "Categories: <company>" or "Change categories")
//   set_category { company, id, category_key, expected_category } → changes ONE line's category (needs "Change categories: <company>"
//                and "Bank transactions: <company>"). Only that line: no rule is learned, no look-alike line changes, no Wave link.
//                Nextrade / RTM go through categorizeLine (the same step the company books use — a Nextrade expense line makes or
//                updates its KTC bill in the same database step); KTC changes only bank_transactions.classification.
// EVERY company check is made HERE, on the server, before anything is read. KTC / Nextrade / RTM only (US companies) — Egypt never.
// Who: the verified super admin (all) or a person the super admin switched these on for. The accountant fence lets role 'accountant'
// into this route and the Tax pack only. Private bank accounts and payroll lines are left out (payroll: only with "Tax pack: payroll").
// The visibility window applies to the bank lines for everyone but the super admin (Max's rule; GM 5 Dec). Fails closed.
// SWC-safe: var + string concatenation.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { authorizeBankVisibility } from '../../../../lib/bank-visibility';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { accountantScope, ACCOUNTANT_COMPANIES, ACCOUNTANT_COMPANY_SHORT, ACCOUNTANT_AREA_LABELS, seesPayroll } from '../../../../lib/accountant-access';
import { windowFloorFor, clampFrom } from '../../../../lib/visibility-window-server';
import { payrollBillScope, payrollFilteredDb, bankLineReasons } from '../../../../lib/payroll-bills';
import { categorizeLine, partyName } from '../../../../lib/nextrade-bills-server';
import { NEXTRADE_COMPANY_ID, RTM_COMPANY_ID } from '../../../../lib/companies';
import { US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';
import { PAYROLL_RE } from '../../../../lib/tax-pack-reports';
import { audit } from '../../../../lib/audit-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
var HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' };
var COMPANY_IDS = { ktc: US_WAVE_BUSINESS_ID, nextrade: NEXTRADE_COMPANY_ID, rtm: RTM_COMPANY_ID };
var PAGE = 1000;
var MAX_LINES = 10000;
var LINE_COLS = 'id, date, posted_date, amount_abs, direction, account_id, name, merchant_name, pending, review_status, wave_business_id, company_category, company_category_source, classification, category_source, transfer_group_id';
var UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
var SQL_MISSING = 'Nextrade and RTM books need one database update first (sql/v55-83-TW-company-books.sql). Nothing was changed.';

function fail(msg, st) { return NextResponse.json({ ok: false, error: msg }, { status: st || 400, headers: HEADERS }); }
function ok(body) { return NextResponse.json(Object.assign({ ok: true }, body), { headers: HEADERS }); }
function isDate(s) { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) { return false; } var d = new Date(s + 'T00:00:00Z'); return !isNaN(d.getTime()) && d.toISOString().substring(0, 10) === s; }
function refusedWords(area, company) { return 'You are not switched on for "' + ACCOUNTANT_AREA_LABELS[area] + ': ' + ACCOUNTANT_COMPANY_SHORT[company] + '" — the super admin switches each company on in Settings → Users. Nothing was shown or changed.'; }

// Who is asking and what they may see. → { db, profileId, superAdmin, ctx, scope, payroll, privateAll } | { error, status }
async function whoIsAsking(req) {
  var access;
  try { access = await authorizeBankVisibility(req, createClient, process.env); } catch (e) { return { error: (e && e.status === 401) ? 'Sign in again.' : ((e && e.message) || 'Your sign-in could not be verified.'), status: (e && e.status) || 401 }; }
  if (!access || !access.db || !access.profileId) { return { error: 'Your sign-in could not be verified.', status: 401 }; }
  if (access.isVerifiedSuperAdmin === true) {
    return { db: access.db, profileId: access.profileId, superAdmin: true, ctx: { isSuperAdmin: true }, scope: accountantScope(true, null, true), payroll: true, privateAll: true };
  }
  var ctx = await loadUserPermissions(access.db, access.profileId);
  if (ctx.readError) { return { error: 'Permissions could not be read right now — nothing was shown. Try again.', status: 503 }; }
  function has(p) { return userHasPermission(ctx, p); }
  var scope = accountantScope(false, has, has('tax_pack.view'));
  return { db: access.db, profileId: access.profileId, superAdmin: false, ctx: ctx, scope: scope, payroll: seesPayroll(ctx.role, has('tax_pack.payroll')), privateAll: has('bank.view_private') };
}

// The database connection for this person: payroll rows left out unless they may see payroll (the Hub's own payroll filter), and the
// payroll test kept for every line here too (Nextrade / RTM payroll categories and payroll words). → { db, payKeys, isPayrollLine } | { error, status }
async function payrollView(who) {
  var payKeys = {};
  var pc = await who.db.from('company_categories').select('key, is_payroll').eq('is_payroll', true);
  if (pc.error) { return { error: 'The payroll categories could not be read — nothing was shown.', status: 503 }; }
  (pc.data || []).forEach(function (c) { if (c && c.key) { payKeys[c.key] = true; } });
  function isPayrollLine(l) { return !!(l && ((l.company_category && payKeys[l.company_category]) || PAYROLL_RE.test(String(l.name || '') + ' ' + String(l.merchant_name || '') + ' ' + String(l.classification || '')) || bankLineReasons(l, { payCompanyKeys: payKeys }).length)); }
  if (who.payroll === true) { return { db: who.db, payKeys: payKeys, isPayrollLine: isPayrollLine }; }
  var ps = await payrollBillScope(who.db, who.profileId);
  if (ps.error) { return { error: ps.error, status: ps.status || 503 }; }
  return { db: payrollFilteredDb(who.db, ps), payKeys: payKeys, isPayrollLine: isPayrollLine };
}

// account_id → label; private accounts; RTM accounts hidden from RTM
async function accountsOf(db, company) {
  var cid = COMPANY_IDS[company];
  var r = await db.from('plaid_accounts').select('plaid_account_id, name, mask, is_private').eq('wave_business_id', cid);
  if (r.error && /is_private/.test(String(r.error.message || ''))) { r = await db.from('plaid_accounts').select('plaid_account_id, name, mask').eq('wave_business_id', cid); }
  if (r.error) { return { error: r.error }; }
  var labels = {}; var priv = {}; var hidden = {};
  (r.data || []).forEach(function (a) { labels[a.plaid_account_id] = (a.name || 'Account') + (a.mask ? ' ••' + a.mask : ''); if (a.is_private === true) { priv[a.plaid_account_id] = true; } });
  if (cid === RTM_COMPANY_ID) {
    var h = await db.from('plaid_accounts').select('plaid_account_id').eq('excluded_wave_business_id', cid).eq('hide_unlinked_transactions', true);
    if (h.error) { return { error: h.error }; }
    (h.data || []).forEach(function (a) { if (a.plaid_account_id) { hidden[a.plaid_account_id] = true; } });
  }
  return { labels: labels, private: priv, hidden: hidden };
}

// the company's categories: KTC = the Hub's expense categories (bank_transactions.classification); Nextrade / RTM = company_categories
async function categoriesOf(db, company) {
  if (company === 'ktc') {
    var k = await db.from('expense_categories').select('key, label, kind, active').order('sort').order('label');
    if (k.error) { return { error: k.error }; }
    return { rows: (k.data || []).map(function (c) { return { key: c.key, label: c.label, kind: c.kind || null, active: c.active !== false, is_payroll: PAYROLL_RE.test(String(c.label || '') + ' ' + String(c.key || '')) }; }) };
  }
  var r = await db.from('company_categories').select('id, key, label, kind, is_payroll, active, direction').eq('company_id', COMPANY_IDS[company]).order('sort').order('label');
  if (r.error && /direction/.test(String(r.error.message || ''))) { r = await db.from('company_categories').select('id, key, label, kind, is_payroll, active').eq('company_id', COMPANY_IDS[company]).order('sort').order('label'); }
  if (r.error) { return { error: r.error }; }
  return { rows: (r.data || []).map(function (c) { return { key: c.key, label: c.label, kind: c.kind || null, active: c.active !== false, is_payroll: c.is_payroll === true, direction: c.direction || 'any' }; }) };
}
function categoryOfLine(company, l) { return company === 'ktc' ? (l.classification || null) : (l.company_category || null); }

export async function POST(req) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) { return fail('Server key missing.', 500); }
  var who = await whoIsAsking(req); if (who.error) { return fail(who.error, who.status); }
  var body; try { body = await req.json(); } catch (e) { return fail('Valid JSON is required.'); }
  var action = String((body && body.action) || '');
  try {
    if (action === 'scope') {
      var fl = who.superAdmin ? { floor: null } : await windowFloorFor(who.db, who.ctx);
      return ok({ action: 'scope', companies: who.scope, payroll: who.payroll === true, super_admin: who.superAdmin === true, window_from: fl.error ? null : fl.floor, window_error: fl.error || undefined });
    }
    var company = String((body && body.company) || '');
    if (ACCOUNTANT_COMPANIES.indexOf(company) < 0) { return fail('Choose KTC, Nextrade or RTM.'); }
    var mine = who.scope[company];

    if (action === 'bank_lines') {
      if (!mine.bank) { return fail(refusedWords('bank', company), 403); }
      var from = String(body.from || ''); var to = String(body.to || '');
      if (!isDate(from) || !isDate(to) || from > to) { return fail('Choose a valid period.'); }
      var floor = null;
      if (!who.superAdmin) { var w = await windowFloorFor(who.db, who.ctx); if (w.error) { return fail(w.error, 503); } floor = w.floor; }
      var useFrom = clampFrom(from, floor);
      if (useFrom > to) { return ok({ company: company, from: useFrom, to: to, asked_from: from, window_from: floor, lines: [], count: 0, private_left_out: 0, payroll_left_out: 0, note: 'This period is before the history you may see (from ' + floor + ').' }); }
      var pv = await payrollView(who); if (pv.error) { return fail(pv.error, pv.status); }
      var ac = await accountsOf(pv.db, company); if (ac.error) { return fail('The bank accounts could not be read — nothing was shown.', 503); }
      var cats = await categoriesOf(pv.db, company); if (cats.error) { return fail('The categories could not be read — nothing was shown.', 503); }
      var label = {}; cats.rows.forEach(function (c) { label[c.key] = c.label; });
      var out = [];
      for (var pg = 0; pg * PAGE < MAX_LINES; pg++) {
        var r = await pv.db.from('bank_transactions').select(LINE_COLS).eq('wave_business_id', COMPANY_IDS[company]).or('review_status.is.null,review_status.neq.duplicate')
          .gte('date', useFrom).lte('date', to).order('date', { ascending: false }).order('id', { ascending: true }).range(pg * PAGE, pg * PAGE + PAGE - 1);
        if (r.error) { return fail('The bank lines could not be read — nothing was shown.', 503); }
        out = out.concat(r.data || []);
        if (!r.data || r.data.length < PAGE) { break; }
        if ((pg + 1) * PAGE >= MAX_LINES) { return fail('This period holds more than ' + MAX_LINES + ' bank lines — choose a shorter period.', 422); }
      }
      var privLeft = 0; var payLeft = 0;
      var lines = out.filter(function (l) {
        if (l.wave_business_id !== COMPANY_IDS[company]) { return false; } // never another company's line, whatever the connection returned
        if (l.review_status === 'duplicate') { return false; }
        if (l.account_id && ac.hidden[l.account_id]) { return false; }
        if (!who.privateAll && l.account_id && ac.private[l.account_id]) { privLeft++; return false; }
        if (who.payroll !== true && pv.isPayrollLine(l)) { payLeft++; return false; }
        return true;
      }).map(function (l) {
        var ck = categoryOfLine(company, l);
        return { id: l.id, date: l.date, posted_date: l.posted_date || null, amount: Number(l.amount_abs) || 0, direction: l.direction, description: l.name || '', merchant: l.merchant_name || '',
          account: l.account_id ? (ac.labels[l.account_id] || 'Account') : '', pending: l.pending === true, transfer: !!l.transfer_group_id,
          category_key: ck, category: ck ? (label[ck] || ck) : null };
      });
      return ok({ company: company, from: useFrom, to: to, asked_from: from, window_from: floor, lines: lines, count: lines.length, private_left_out: privLeft, payroll_left_out: payLeft, can_change: mine.categories_edit === true });
    }

    if (action === 'categories') {
      if (!mine.categories) { return fail(refusedWords('categories', company), 403); }
      var cr = await categoriesOf(who.db, company); if (cr.error) { return fail('The categories could not be read — nothing was shown.', 503); }
      return ok({ company: company, categories: cr.rows, can_change: mine.categories_edit === true });
    }

    if (action === 'set_category') {
      if (!mine.bank) { return fail(refusedWords('bank', company), 403); }
      if (!mine.categories_edit) { return fail(refusedWords('categories_edit', company), 403); }
      var id = String(body.id || ''); var key = String(body.category_key || '');
      if (!UUID_RE.test(id)) { return fail('Pick one bank line.'); }
      if (!key) { return fail('Pick a category.'); }
      if (!Object.prototype.hasOwnProperty.call(body, 'expected_category')) { return fail('Refresh the list first — the category the screen showed is needed. Nothing was changed.'); }
      var pv2 = await payrollView(who); if (pv2.error) { return fail(pv2.error, pv2.status); }
      var db = pv2.db;
      var cats2 = await categoriesOf(db, company); if (cats2.error) { return fail('The categories could not be read — nothing was changed.', 503); }
      var cat = cats2.rows.filter(function (c) { return c.key === key; })[0] || null;
      if (!cat || !cat.active) { return fail('Pick one of ' + ACCOUNTANT_COMPANY_SHORT[company] + '’s categories.'); }
      var lr = await db.from('bank_transactions').select(LINE_COLS).eq('id', id).maybeSingle();
      if (lr.error) { return fail('The bank line could not be read — nothing was changed.', 503); }
      var line = lr.data;
      // a line of another company (or one this person may not see) is "not found" — never changed, never named
      if (!line || line.wave_business_id !== COMPANY_IDS[company]) { return fail('That bank line is not a ' + ACCOUNTANT_COMPANY_SHORT[company] + ' line you can see. Nothing was changed.', 404); }
      var ac2 = await accountsOf(db, company); if (ac2.error) { return fail('The bank accounts could not be read — nothing was changed.', 503); }
      if (line.account_id && (ac2.hidden[line.account_id] || (!who.privateAll && ac2.private[line.account_id]))) { return fail('That bank line is not a ' + ACCOUNTANT_COMPANY_SHORT[company] + ' line you can see. Nothing was changed.', 404); }
      if (line.review_status === 'duplicate') { return fail('That line is marked as a duplicate — it is not categorized. Nothing was changed.', 409); }
      if (line.pending === true) { return fail('This bank line is still pending at the bank — it can be categorized once it is posted. Nothing was changed.', 409); }
      if (line.transfer_group_id) { return fail('This line is paired as a transfer between own accounts — ask the super admin to change it. Nothing was changed.', 409); }
      var before = categoryOfLine(company, line);
      if ((before || null) !== (body.expected_category || null)) { return fail('The category changed since your list was loaded. Refresh before saving. Nothing was changed.', 409); }
      // payroll stays the super admin's: an accountant never moves a line into or out of payroll
      if (!who.superAdmin && (pv2.isPayrollLine(line) || cat.is_payroll)) { return fail('Payroll lines are changed by the super admin only. Nothing was changed.', 403); }
      if (before === key) { return ok({ id: id, unchanged: true, category_key: key, category: cat.label }); }

      if (company === 'ktc') {
        var upd = db.from('bank_transactions').update({ classification: key, category_source: 'classification', updated_by: who.profileId })
          .eq('id', id).eq('wave_business_id', US_WAVE_BUSINESS_ID);
        upd = before === null ? upd.is('classification', null) : upd.eq('classification', before); // under the same check: nobody changed it meanwhile
        var ur = await upd.select('id, classification');
        if (ur.error) { return fail('Not saved (' + (ur.error.message || 'database error') + '). Nothing was changed.', 500); }
        if (!ur.data || !ur.data.length) { return fail('The category changed a moment ago. Refresh before saving. Nothing was changed.', 409); }
        await audit(who.db, who.profileId, 'bank_classify', 'bank_transaction', id, { classification: key, before_classification: before, company: 'ktc', via: 'accountant', one_line_only: true });
        return ok({ id: id, category_key: key, category: cat.label });
      }

      var inst = await who.db.rpc('hub_company_books_installed'); if (inst.error || inst.data !== true) { return fail(SQL_MISSING, 409); }
      var ktcCategory = null; var party = null; var accLabel = null;
      if (company === 'nextrade') {
        var mp = await db.from('company_category_map').select('category_key, ktc_category').eq('company_id', NEXTRADE_COMPANY_ID).eq('category_key', key);
        if (mp.error) { return fail('The KTC category mapping could not be read — nothing was changed.', 503); }
        ktcCategory = (mp.data && mp.data[0] && mp.data[0].ktc_category) || null;
        party = await partyName(db);
        accLabel = line.account_id ? (ac2.labels[line.account_id] || null) : null;
      }
      var res = await categorizeLine(db, line, cat, { actorId: who.profileId, source: 'manual', ktcCategory: ktcCategory, party: party, accountLabel: accLabel, guarded: false, allowPayroll: false });
      if (!res.ok) { return fail(res.error || 'Not saved. Nothing was changed.', 409); }
      await audit(who.db, who.profileId, 'company_category_set', 'bank_transaction', id, { company: company, category_key: key, before_category: before, via: 'accountant', one_line_only: true, ktc_bill: res.action || 'none' });
      return ok({ id: id, category_key: key, category: cat.label, ktc_bill: company === 'nextrade' ? { action: res.action || 'none', bill_number: res.bill_number || null } : undefined });
    }
    return fail('Unknown action.');
  } catch (e) {
    try { console.error('[accountant] ' + action + ' failed: ' + ((e && e.message) || e)); } catch (eL) { /* no console */ }
    return fail('The accountant page could not be read — nothing was changed.', 500);
  }
}

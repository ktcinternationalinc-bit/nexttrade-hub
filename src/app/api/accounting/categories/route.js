// /api/accounting/categories — v55.83-AHI: ONE category, everywhere, both ways (Max 13 Dec 2026, plan A approved: "There's just crazy
// inconsistencies on how we are categorizing, in different areas … They should be consistent"; "They should refresh any time there's a
// change"; "Whatever the latest change was, it should update together").
// The Hub screens pick a category through the same picker (CategoryPicker.jsx); the save itself stays where it always was (KTC:
// expense-rules bulk_classify / clear_category; Nextrade / RTM: company-books set_category) and now writes one history row per line.
// This route is what the picker needs around the save. Actions (POST { action, company, ... }):
//   list      { company }                → the company's ONE category list (KTC: expense_categories; Nextrade / RTM: company_categories)
//   pulse     {}                         → when the newest category change anywhere was made (every open screen asks every 30 seconds)
//   history   { company, id }            → one line's category history: who, when, before, after, which screen
//   changed   { company, since }         → the lines whose category changed since then (a screen with many lines re-reads only those) | too_many
//   undo      { company, change_id }     → puts back a whole change (only the lines nobody changed since; 24 hours; the person or the super admin)
//   ties      {}                         → KTC: each income / expense category and the tax (Wave record) account it goes with   (super admin)
//   save_tie  { category_key, account_key | null }                                                                   (super admin)
//   set_sync  { on }                     → the two-way switch Hub ↔ tax record for KTC up to 31 Oct 2026 (ships OFF)    (super admin)
//   decisions { from, to }               → read only: where the Hub and the tax record disagree; transfers with no other side (super admin)
//   decide    { hub_id, wave_ref, use: 'hub' | 'wave', category_key? } → one decision by a person                       (super admin)
// v55.83-AHK — ONE rules system (Max 13 Dec 2026, plan B: "I should be able to see the rules … I should be able to edit the rules").
// The Rules page (CategoryRulesPanel.jsx) is the same in the Hub and in the Tax portal:
//   rules           { company }              → every rule: words, in / out, account, amount, category, learned or written, who, lines filled, on / off
//   rule_save       { company, rule }        → a new or changed rule; then blank lines are filled right away (never a person's pick)
//   rule_switch     { company, id, on, deleted } → on / off ("Delete" = off, kept in the history)
//   rule_past       { company, id }          → "Apply to past lines": the list first
//   rule_apply_past { company, id, picks }   → only the ticked lines, each only if still as the list showed; one undoable change
//   rules_run       { company }              → fill blank lines now (what the 15-minute run does)
// Who: KTC = Accounting Access + bank.classify (as KTC's rules screen); Nextrade / RTM = the company's View to read, Manage to change.
// The accountant decides the same list in the Tax portal (/api/accounting/accountant). Who: KTC = bank.classify (the permission that
// categorizes a KTC bank line — Bank review and KTC transactions); Nextrade / RTM = the company's View (read) / Manage (undo). Payroll and private accounts
// and the visibility window as everywhere. SWC-safe: var + string concatenation.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../lib/verified-caller';
import { assertPermission, loadUserPermissions } from '../../../../lib/server-permissions';
import { payrollBillScope, payrollFilteredDb, requestNamesPayroll } from '../../../../lib/payroll-bills';
import { payrollKeys } from '../../../../lib/payroll-visibility';
import { privateScope, isPrivateRow } from '../../../../lib/private-accounts-server';
import { windowFloorFor } from '../../../../lib/visibility-window-server';
import { companyByKey } from '../../../../lib/companies';
import { US_WAVE_BUSINESS_ID } from '../../../../lib/business-of';
import { CATEGORY_SYNC_LAST_DAY } from '../../../../lib/category-hub';
import { listRules, saveRule, switchRule, pastLines, applyPast, runRulesFor } from '../../../../lib/category-rules-server'; // v55.83-AHK
import { transferCheck, transferSides, pairLines, unpairGroup, recategorize, recordOther, TRANSFERS_SQL_MISSING } from '../../../../lib/transfer-check-server'; // v55.83-AHL
import { transferCounts } from '../../../../lib/transfer-check';
import { CATEGORY_COMPANY_IDS, readHubSettings, categoryPulse, orderPulse, changedLines, lineHistory, undoChange, UNDO_SKIP_WORDS, tieTable, saveTie, setSync, categoryDecisions,
  decideCategory } from '../../../../lib/category-hub-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
var HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' };
var API_BUILD_MARKER = 'v55.83-AHL-categories';
var COMPANIES = { ktc: 1, nextrade: 1, rtm: 1 };
var SUPER_ONLY = { ties: 1, save_tie: 1, set_sync: 1, decisions: 1, decide: 1 };
var RULE_ACTIONS = { rules: 1, rule_save: 1, rule_switch: 1, rule_past: 1, rule_apply_past: 1, rules_run: 1 }; // v55.83-AHK
var RULE_WRITES = { rule_save: 1, rule_switch: 1, rule_apply_past: 1, rules_run: 1 };
// v55.83-AHL — transfers the Wave / QuickBooks way: the check of every transfer, the other side, pair, unpair, take Transfer off, an outside account
var TRANSFER_ACTIONS = { transfers: 1, transfer_sides: 1, transfer_pair: 1, transfer_unpair: 1, transfer_recategorize: 1, transfer_record_other: 1 };
var TRANSFER_WRITES = { transfer_pair: 1, transfer_unpair: 1, transfer_recategorize: 1, transfer_record_other: 1 };
var TAX_RECORD_NOTE = 'KTC up to 31 Oct 2026 also has its tax record (the Wave record). A transfer booked twice there is not on this list: it is checked with the bank statements.';

function admin() { return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }); }
function fail(msg, st, extra) { return NextResponse.json(Object.assign({ ok: false, error: msg, api_build_marker: API_BUILD_MARKER }, extra || {}), { status: st || 400, headers: HEADERS }); }
function ok(body) { return NextResponse.json(Object.assign({ ok: true, api_build_marker: API_BUILD_MARKER }, body), { headers: HEADERS }); }
function isDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')); }
function undoWords(r) {
  var w = r.restored + ' line' + (r.restored === 1 ? '' : 's') + ' put back.';
  if (r.skipped && r.skipped.length) {
    var why = {}; r.skipped.forEach(function (s) { why[s.why] = (why[s.why] || 0) + 1; });
    w += ' Not put back: ' + Object.keys(why).map(function (k) { return why[k] + ' ' + (UNDO_SKIP_WORDS[k] || k); }).join(', ') + '.';
  }
  if (r.wave && r.wave.moved) { w += ' ' + r.wave.moved + ' tax-record line' + (r.wave.moved === 1 ? '' : 's') + ' moved back with ' + (r.wave.moved === 1 ? 'it' : 'them') + '.'; }
  return w;
}

export async function POST(req) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) { return fail('Server key missing.', 500); }
  var db = admin();
  try {
    var body; try { body = await req.json(); } catch (eJ) { return fail('Valid JSON is required.'); }
    var action = String((body && body.action) || '');
    var who = await verifiedCaller(req, body, createClient);
    if (who.error) { return fail(who.error, who.status || 401); }
    var userId = who.userId;

    // the pulse names no line and no amount: any signed-in Hub person may ask it
    if (action === 'pulse') {
      var pl = body.about === 'orders' ? await orderPulse(db) : await categoryPulse(db);
      if (pl.error) { return fail('Could not check for changes.', 503); }
      return ok({ at: pl.at });
    }

    var payZD = await payrollBillScope(db, userId); if (payZD.error) { return fail(payZD.error, payZD.status || 503); }
    if (requestNamesPayroll(payZD, body)) { return fail('Not found.', 404); }
    db = payrollFilteredDb(db, payZD);
    var ctx = await loadUserPermissions(db, userId);
    if (ctx.readError) { return fail('Permissions could not be read right now — nothing was shown or changed. Try again.', 503); }
    var superAdmin = ctx.isSuperAdmin === true;

    if (SUPER_ONLY[action] && !superAdmin) { return fail('This is the super admin’s (the accountant decides the same list in the Tax portal).', 403); }
    // v55.83-AHL — the transfers check over all three companies at once is the super admin's
    var allCos = action === 'transfers' && String((body && body.company) || '') === 'all';
    if (allCos && !superAdmin) { return fail('All three companies at once is the super admin\u2019s — pick one company.', 403); }
    var company = SUPER_ONLY[action] || allCos ? 'ktc' : String((body && body.company) || '');
    if (!COMPANIES[company]) { return fail('Choose KTC, Nextrade or RTM.'); }
    var write = action === 'undo' || !!RULE_WRITES[action] || !!TRANSFER_WRITES[action];
    if (company === 'ktc' && (RULE_ACTIONS[action] || TRANSFER_ACTIONS[action])) { // v55.83-AHK / AHL — KTC's rules and transfers: Accounting Access first, as KTC transactions
      var gP1 = await assertPermission(db, userId, 'accounting.view', req);
      if (!gP1.ok) { return fail('This needs "Accounting Access" (P1).', gP1.status || 403); }
    }
    if (company === 'ktc') {
      // (KTC transactions also needs Accounting Access to open; Bank review does not — the permission that categorizes a KTC line is the gate here)
      var g2 = await assertPermission(db, userId, 'bank.classify', req);
      if (!g2.ok) { return fail('This needs the permission to categorize bank lines (Bank review).', g2.status || 403); }
    } else {
      var comp = companyByKey(company);
      var gc = await assertPermission(db, userId, write ? comp.managePerm : comp.viewPerm, req);
      if ((!gc || gc.ok !== true) && !write) { gc = await assertPermission(db, userId, comp.managePerm, req); }
      if (!gc || gc.ok !== true) { return fail('This needs the "' + comp.label + (write ? ': Manage' : ': View') + '" permission.', 403); }
    }
    var scope = await privateScope(db, userId);
    if (scope.error) { return fail(scope.error + ' — nothing shown or changed.', 503); }
    function visible(l) { return !isPrivateRow(l, scope); }
    var floor = null;
    if (!superAdmin) { var wf = await windowFloorFor(db, ctx); if (wf.error) { return fail(wf.error, 503); } floor = wf.floor || null; }

    if (TRANSFER_ACTIONS[action]) { // v55.83-AHL
      var visT = function (l) { return visible(l) && (!floor || String(l.posted_date || l.date || '') >= floor); };
      var colT = await db.from('bank_transactions').select('transfer_other_account_name').limit(1);
      var otherReady = !colT.error;
      var resT; var screenT = String((body && body.screen) || 'transfers');
      if (action === 'transfers') {
        var tc = await transferCheck(db, { visible: visT, withOther: otherReady });
        if (tc.error) { return fail(tc.error + ' Nothing was shown.', 503); }
        var rowsT = allCos ? tc.rows : tc.rows.filter(function (r) { return r.company === company; });
        // another company's line: only its company, date, amount and direction for someone who is not the super admin
        if (!superAdmin) { rowsT = rowsT.map(function (r) { return r.other && r.other.company !== r.company ? Object.assign({}, r, { other: { company: r.other.company, date: r.other.date, amount: r.other.amount, direction: r.other.direction } }) : r; }); }
        return ok({ rows: rowsT, counts: transferCounts(rowsT), sql_ready: otherReady, tax_record_note: allCos || company === 'ktc' ? TAX_RECORD_NOTE : null });
      }
      if (action === 'transfer_sides') { resT = await transferSides(db, { id: body.id, company: company, wide: body.wide === true, q: body.q, visible: visT }); }
      if (action === 'transfer_pair') { resT = await pairLines(db, { by: userId, a: body.a, b: body.b, company: company, scope: scope, visible: visT, screen: screenT }); if (!resT.error) { resT.message = (resT.category === 'card_payment' ? 'Paired as a card payment' : 'Paired') + ': one transfer, two sides — never income or spending.'; } }
      if (action === 'transfer_unpair') { resT = await unpairGroup(db, { by: userId, group_id: body.group_id, company: company, scope: scope, visible: visT, screen: screenT }); if (!resT.error) { resT.message = 'Unpaired: both lines have no category now. Pick each line\u2019s category (Undo puts it back).'; } }
      if (action === 'transfer_recategorize') { resT = await recategorize(db, { by: userId, id: body.id, category_key: body.category_key || null, company: company, visible: visT, allowPayroll: superAdmin, screen: screenT }); if (!resT.error) { resT.message = resT.category_key ? 'Saved: it is not a transfer now.' : 'Saved: Transfer taken off; the line has no category now.'; } }
      if (action === 'transfer_record_other') {
        if (!otherReady) { return fail(TRANSFERS_SQL_MISSING, 409, { sql_missing: true }); }
        resT = await recordOther(db, { by: userId, id: body.id, name: body.name, company: company, visible: visT }); if (!resT.error) { resT.message = 'Saved: the other side is ' + resT.name + ' (not in the Hub).'; }
      }
      if (resT.error) { return fail(resT.error, resT.status || 409, resT.sql_missing ? { sql_missing: true } : undefined); }
      return ok(resT);
    }

    if (action === 'list') {
      var settings = company === 'ktc' ? await readHubSettings(db) : null;
      if (company === 'ktc') {
        var k = await db.from('expense_categories').select('key, label, kind, active, sort').order('sort').order('label');
        if (k.error) { return fail('The categories could not be read.', 503); }
        return ok({ company: company, categories: (k.data || []).map(function (c) { return { key: c.key, label: c.label, kind: c.kind || 'expense', active: c.active !== false, tied: !!(settings && !settings.error && settings.ties[c.key]) }; }),
          sync: settings && !settings.error ? settings.sync : null, wave_last_day: CATEGORY_SYNC_LAST_DAY, super_admin: superAdmin });
      }
      var cr = await db.from('company_categories').select('key, label, kind, is_payroll, active, direction, sort').eq('company_id', CATEGORY_COMPANY_IDS[company]).order('sort').order('label');
      if (cr.error && /direction/.test(String(cr.error.message || ''))) { cr = await db.from('company_categories').select('key, label, kind, is_payroll, active, sort').eq('company_id', CATEGORY_COMPANY_IDS[company]).order('sort').order('label'); }
      if (cr.error) { return fail('The categories could not be read.', 503); }
      return ok({ company: company, categories: (cr.data || []).map(function (c) { return { key: c.key, label: c.label, kind: c.kind || null, active: c.active !== false, is_payroll: c.is_payroll === true, direction: c.direction || 'any' }; }), super_admin: superAdmin });
    }

    if (action === 'changed') {
      var chg = await changedLines(db, { since: body.since, companyId: CATEGORY_COMPANY_IDS[company], visible: visible, floor: floor });
      if (chg.error) { return fail('Could not check which lines changed.', 503); }
      if (chg.too_many) { return ok({ too_many: true }); }
      return ok({ lines: chg.lines, at: chg.at });
    }

    if (action === 'history') {
      var id = String(body.id || '');
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) { return fail('Pick one line.'); }
      var lr = await db.from('bank_transactions').select('id, wave_business_id, account_id, date, posted_date').eq('id', id).maybeSingle();
      if (lr.error) { return fail('The line could not be read.', 503); }
      var ln = lr.data;
      if (!ln || ln.wave_business_id !== CATEGORY_COMPANY_IDS[company] || !visible(ln) || (floor && String(ln.posted_date || ln.date || '') < floor)) { return fail('That line was not found.', 404); }
      var h = await lineHistory(db, id);
      if (h.error) { return fail('The history could not be read.', 503); }
      return ok({ id: id, history: h.rows });
    }

    if (action === 'undo') {
      var payKeysU = {};
      if (company !== 'ktc') { var pc = await db.from('company_categories').select('key, is_payroll').eq('company_id', CATEGORY_COMPANY_IDS[company]); if (pc.error) { return fail('The categories could not be read. Nothing was changed.', 503); } payKeysU = payrollKeys(pc.data || []); }
      var u = await undoChange(db, { change_id: String(body.change_id || ''), by: userId, superAdmin: superAdmin, company: company, visible: visible, floor: floor,
        allowPayroll: payZD.isSuper === true, payKeys: payKeysU });
      if (u.error) { return fail(u.error, u.status || 409); }
      return ok({ restored: u.restored, skipped: u.skipped.length, change_ids: u.change_ids, wave: u.wave, message: undoWords(u) });
    }

    // ── v55.83-AHK — ONE rules system ──
    if (RULE_ACTIONS[action]) {
      var payKeysR = {};
      if (company !== 'ktc') { var pcR = await db.from('company_categories').select('key, is_payroll').eq('company_id', CATEGORY_COMPANY_IDS[company]); if (pcR.error) { return fail('The categories could not be read. Nothing was changed.', 503); } payKeysR = payrollKeys(pcR.data || []); }
      if (action === 'rules') {
        var lsR = await listRules(db, company, { visible: visible });
        if (lsR.error) { return fail('The rules could not be read.', 503); }
        return ok(Object.assign({ company: company, can_change: true }, lsR));
      }
      if (action === 'rule_save') {
        var svR = await saveRule(db, company, { by: userId, rule: body.rule || {}, visible: visible, floor: floor });
        if (svR.error) { return fail(svR.error, svR.status || 400, svR.sql_missing ? { sql_missing: true } : null); }
        return ok(svR);
      }
      if (action === 'rule_switch') {
        var swR = await switchRule(db, company, { by: userId, id: body.id, on: body.on === true, deleted: body.deleted === true });
        if (swR.error) { return fail(swR.error, swR.status || 400); }
        return ok(swR);
      }
      if (action === 'rule_past') {
        var psR = await pastLines(db, company, { id: body.id, visible: visible, floor: floor, payKeys: payKeysR, allowPayroll: payZD.isSuper === true });
        if (psR.error) { return fail(psR.error, psR.status || 400); }
        return ok(psR);
      }
      if (action === 'rule_apply_past') {
        var apR = await applyPast(db, company, { by: userId, id: body.id, picks: body.picks, visible: visible, floor: floor, payKeys: payKeysR, allowPayroll: payZD.isSuper === true, superAdmin: superAdmin });
        if (apR.error) { return fail(apR.error, apR.status || 400); }
        return ok(apR);
      }
      var rnR = await runRulesFor(db, company, userId);
      if (rnR.error) { return fail(rnR.error, rnR.status || 400); }
      return ok(rnR);
    }

    // ── KTC only, super admin (the accountant: the same list in the Tax portal) ──
    if (action === 'ties') {
      var t = await tieTable(db, payZD.isSuper === true);
      if (t.error) { return fail('The categories or the tax record could not be read.', 503); }
      return ok({ rows: t.rows, targets: t.targets, sync: t.sync, wave_last_day: CATEGORY_SYNC_LAST_DAY });
    }
    if (action === 'save_tie') {
      var st = await saveTie(db, userId, String(body.category_key || ''), body.account_key ? String(body.account_key) : null, payZD.isSuper === true);
      if (st.error) { return fail(st.error, st.status); }
      return ok({ key: st.key, tie: st.tie });
    }
    if (action === 'set_sync') {
      var ss = await setSync(db, userId, body.on === true);
      if (ss.error) { return fail(ss.error, ss.status); }
      return ok({ sync: ss.sync });
    }
    if (action === 'decisions') {
      var from = isDate(body.from) ? body.from : '2024-12-01'; var to = isDate(body.to) ? body.to : CATEGORY_SYNC_LAST_DAY;
      if (from > to) { return fail('Choose a valid period.'); }
      var dz = await categoryDecisions(db, { from: from, to: to, visible: visible, mayPayroll: payZD.isSuper === true });
      if (dz.error) { return fail('The Hub lines or the tax record could not be read in full — nothing was shown.', 503); }
      return ok(dz);
    }
    if (action === 'decide') {
      var dc = await decideCategory(db, { by: userId, hub_id: body.hub_id, wave_ref: body.wave_ref, expected: body.expected, use: body.use, category_key: body.category_key || null, visible: visible, floor: floor,
        allowPayroll: payZD.isSuper === true, superAdmin: superAdmin });
      if (dc.error) { return fail(dc.error, dc.status); }
      return ok(dc);
    }
    return fail('Unknown action.');
  } catch (e) {
    return fail('Something went wrong (' + ((e && e.message) || 'error') + '). Nothing was changed.', 500);
  }
}

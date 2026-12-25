// /api/accounting/accountant — the accountant's bank lines and categories (Max, 5 Dec 2026: "I should be able to let the accountant look
// at the bank transactions as well as reports and all that stuff. And categorizations. And it should be some sort of settings that I
// can set for each user who's an accountant."). Reports stay at /api/accounting/tax-pack.
// Actions (POST { action, company, ... }):
//   scope        → per company: reports / bank / categories / categories_edit for the caller, + the visibility window's first day
//   bank_lines   { company, from, to } → the company's bank lines (needs "Bank transactions: <company>")
//   categories   { company }           → the company's category list (needs "Categories: <company>" or "Change categories")
//   archive_move { company, book: wave_ktc | wave_cash, month | import_id, row, to_account_key, expected_account, reason? } → moves ONE archived
//                Wave line to another income / expense account (KTC / Nextrade; needs Reports + "Change categories"; v55.83-AGW)
//   v55.83-AHI (one category, everywhere — Max 13 Dec 2026): set_category also takes { ids: [...], expected: { id: category shown } } (Apply to
//                selected, up to 500 lines); every change writes one history row per line (who, when, before, after, which screen) and can be
//                undone as a whole (category_undo, 24 hours); KTC up to 31 Oct 2026: the tax record follows when the two-way switch is on.
//                bank_lines { view: 'book' } for KTC up to 31 Oct 2026 shows the month as KTC's book holds it (the Wave record's lines, each with its Hub line);
//                set_wave_category changes such a line (the Hub line + the tax record together); category_pulse / category_ties /
//                category_save_tie / category_decisions / category_decide: the picker's refresh and the list the accountant decides.
//   set_category { company, id, category_key, expected_category } → changes ONE line's category (needs "Change categories: <company>"
//                and "Bank transactions: <company>"). Only that line: no rule is learned, no look-alike line changes, no Wave link.
//                Nextrade / RTM go through categorizeLine (the same step the company books use — a Nextrade expense line makes or
//                updates its KTC bill in the same database step); KTC changes only bank_transactions.classification.
// The Accounting portal's data sections (Max, 11-12 Dec 2026: "put it into one big portal ... comparable or better than QuickBooks and Wave";
// "Journal entries need to be in the accounting area"). Each is checked here per company and area; the reads live in accounting-portal-server.js:
//   line_detail      { company, id }              → one bank line, its matched invoice / bill payments and its history (Bank transactions)
//   sales            { company, from, to }        → invoices, customers with balances, open balances (aging), write-offs, credits (Sales)
//   sales_invoice    { company, id }              → one invoice with its lines, payments and credits (Sales)
//   sales_statement  { company, customer_id | customer, from, to, currency } → one customer's statement (Sales)
//   purchases        { company, from, to }        → bills, vendors with balances, payments and wires, vendor credits (Purchases)
//   purchase_bill    { company, id }              → one bill with its lines, payments, history and files (Purchases)
//   vendor_statement { company, vendor, from, to, currency } → one vendor's statement (Purchases)
//   journal_list     { company, from, to }        → journal entries: waiting approval / posted / rejected (Reports or Write journal entries)
//   journal_write    { company, request_id, date, description, lines } → a new entry, WAITING for a different person's approval (Write
//                    journal entries). request_id = the form's submission number: the same number again never makes a second entry
//   journal_check    { company, request_id }      → was that submission saved? (read only, the writer's own; Write journal entries)
//   journal_cancel   { company, id }              → the writer takes back their own waiting entry (Write journal entries)
//   journal_decide   { company, id, approve, note } → approve / reject: the super admin or "Journals: approve", never the writer
//   close_status     { company, from, to }        → month-end: closed / open per month, who and when (Month-end and audit trail)
//   audit_trail      { company, from, to, q }     → the company's history lines (Month-end and audit trail)
//   documents        { company, from, to }        → bill attachments, archived books' files, shared vault folders (Documents)
//   document_open    { company, kind, id, ... }   → one file, checked again, a history line, then a 60-second link (Documents)
// The Tax portal's Income & expenses (v55.83-AGZ; Max 12 Dec 2026: "it should be facilitated where they integrated with the documents"):
//   line_documents   { company, bank: [line id], wave: [{ bill, invoice, party }] } → what the Hub holds for each line on screen (Reports;
//                    a KTC bill's file opens with KTC Purchases / Documents, a KTC invoice with KTC Sales — portal-line-docs-server.js)
//   line_file_open   { company, id }              → a file attached to a bank line, checked again, a history line, a 60-second link (Reports + Documents)
// EVERY company check is made HERE, on the server, before anything is read. KTC / Nextrade / RTM only (US companies) — Egypt never.
// Who: the verified super admin (all) or a person the super admin switched these on for. The accountant fence lets role 'accountant'
// into this route and the Tax pack only. Private bank accounts are left out (unless "Bank: view private accounts"); payroll is shown to the
// super admin and the accountants, and to anyone else only with "Tax pack: payroll" (accountant-access.js seesPayroll).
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
import { US_WAVE_BUSINESS_ID, businessOfInvoice } from '../../../../lib/business-of';
import { ktcAmexDisplayCopies } from '../../../../lib/ktc-amex-display';
import { PAYROLL_RE } from '../../../../lib/tax-pack-reports';
import { audit, auditStrict } from '../../../../lib/audit-server';
import { followByHub } from '../../../../lib/hub-follow-server'; // v55.83-AHR — the tax record follows KTC transactions
import { followSummary } from '../../../../lib/hub-follow';
// v55.83-AGW — Tax portal → Income & expenses: moving one archived Wave line (sql/v55-83-AGW-portal-line-moves.sql)
import { IE_MOVE_WORDS, IE_MOVE_STATUS, IE_MOVE_UNKNOWN, IE_SET_UNKNOWN, ieGroupWords, ieDbRefused, iePnlKeysFromCash } from '../../../../lib/portal-income-expenses';
import { cashTotals, isMissing } from '../../../../lib/tax-pack-server';
import { NEXTRADE_WAVE_LAST_DAY } from '../../../../lib/tax-pack-reports';
import { REPORTS_USE_VISIBILITY_WINDOW } from '../../../../lib/accountant-access';
import { sales, salesInvoice, salesStatement, purchases, purchaseBill, vendorStatement, journalList, journalWrite, journalCheck, journalDecide, journalCancel, closeStatus, auditTrail,
  documents, documentOpen } from '../../../../lib/accounting-portal-server';
import { lineDocuments, lineFileOpen } from '../../../../lib/portal-line-docs-server'; // v55.83-AGZ
import { CATEGORY_SYNC_LAST_DAY, CATEGORY_MAX_LINES } from '../../../../lib/category-hub'; // v55.83-AHI — one category, everywhere
import { readHubSettings, recordCategoryChange, followKtcToWave, followWaveToHub, setKtcLine, setCompanyLine, historyRow, categoryPulse, undoChange, UNDO_SKIP_WORDS, tieTable, saveTie,
  categoryDecisions, decideCategory, ktcBookPeriod, ktcWaveMonth, setWaveRowCategory } from '../../../../lib/category-hub-server';
import { learnFromPick } from '../../../../lib/category-rules-server'; // v55.83-AHK — a pick here teaches a rule, as in the Hub

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
var HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' };
var COMPANY_IDS = { ktc: US_WAVE_BUSINESS_ID, nextrade: NEXTRADE_COMPANY_ID, rtm: RTM_COMPANY_ID };
var PAGE = 1000;
var MAX_LINES = 10000;
var LINE_COLS = 'id, date, posted_date, amount_abs, direction, account_id, name, merchant_name, pending, review_status, wave_business_id, company_category, company_category_source, classification, category_source, transfer_group_id, matched_invoice_id, linked_type, linked_id';
// the portal's actions → the area switch each one needs ('journal_decide' is checked on its own: an approver, never the writer)
var PORTAL_ACTIONS = { sales: ['sales', sales], sales_invoice: ['sales', salesInvoice], sales_statement: ['sales', salesStatement],
  purchases: ['purchases', purchases], purchase_bill: ['purchases', purchaseBill], vendor_statement: ['purchases', vendorStatement],
  journal_list: ['journal_view', journalList], journal_write: ['journal', journalWrite], journal_check: ['journal', journalCheck], journal_cancel: ['journal', journalCancel], journal_decide: [null, journalDecide],
  close_status: ['close', closeStatus], audit_trail: ['close', auditTrail], documents: ['documents', documents], document_open: ['documents', documentOpen] };
var UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
var SQL_MISSING = 'Nextrade and RTM books need one database update first (sql/v55-83-TW-company-books.sql). Nothing was changed.';
var MOVE_SQL_MISSING = 'Moving archived Wave lines needs one database update first (sql/v55-83-AGW-portal-line-moves.sql — the super admin runs it). Nothing was changed.';

function fail(msg, st) { return NextResponse.json({ ok: false, error: msg }, { status: st || 400, headers: HEADERS }); }
function ok(body) { return NextResponse.json(Object.assign({ ok: true }, body), { headers: HEADERS }); }
function todayIso() { try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch (e) { return new Date().toISOString().substring(0, 10); } }
function isDate(s) { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) { return false; } var d = new Date(s + 'T00:00:00Z'); return !isNaN(d.getTime()) && d.toISOString().substring(0, 10) === s; }
function refusedWords(area, company) { return 'You are not switched on for "' + ACCOUNTANT_AREA_LABELS[area] + ': ' + ACCOUNTANT_COMPANY_SHORT[company] + '" — the super admin switches each company on in Settings → Users. Nothing was shown or changed.'; }

// Who is asking and what they may see. → { db, profileId, authUserId, superAdmin, ctx, scope, payroll, privateAll, canBalances, canApproveJournals } | { error, status }
async function whoIsAsking(req) {
  var access;
  try { access = await authorizeBankVisibility(req, createClient, process.env); } catch (e) { return { error: (e && e.status === 401) ? 'Sign in again.' : ((e && e.message) || 'Your sign-in could not be verified.'), status: (e && e.status) || 401 }; }
  if (!access || !access.db || !access.profileId) { return { error: 'Your sign-in could not be verified.', status: 401 }; }
  if (access.isVerifiedSuperAdmin === true) {
    return { db: access.db, profileId: access.profileId, authUserId: access.authUserId || null, superAdmin: true, ctx: { isSuperAdmin: true }, scope: accountantScope(true, null, true), payroll: true, privateAll: true,
      canBalances: true, canApproveJournals: true, rules: rulesFlags(null) };
  }
  var ctx = await loadUserPermissions(access.db, access.profileId);
  if (ctx.readError) { return { error: 'Permissions could not be read right now — nothing was shown. Try again.', status: 503 }; }
  function has(p) { return userHasPermission(ctx, p); }
  var scope = accountantScope(false, has, has('tax_pack.view'));
  // journals.approve: the existing journal right (an accountant never holds it: role 'accountant' counts only tax_pack.* / accountant.* switches)
  return { db: access.db, profileId: access.profileId, authUserId: access.authUserId || null, superAdmin: false, ctx: ctx, scope: scope, payroll: seesPayroll(ctx.role, has('tax_pack.payroll')), privateAll: has('bank.view_private'),
    canBalances: access.canViewBankBalances === true, canApproveJournals: has('journals.approve'), rules: rulesFlags(has) };
}

// v55.83-AGZ — may this person see / change a company's category rules? The SAME permissions the Hub's rules screens check (KTC: Accounting
// Access + bank.classify; Nextrade / RTM: the company's View / Manage). Only for showing the buttons: the rules screens' own routes decide on
// every read and save. A role 'accountant' counts none of these (server-permissions.js), so the Tax portal never offers rules to an accountant.
function rulesFlags(has) {
  if (typeof has !== 'function') { return { ktc: { view: true, edit: true }, nextrade: { view: true, edit: true }, rtm: { view: true, edit: true } }; }
  var k = has('accounting.view') === true && has('bank.classify') === true;
  function co(c) { var m = has('company.' + c + '.manage') === true; return { view: m || has('company.' + c + '.view') === true, edit: m }; }
  return { ktc: { view: k, edit: k }, nextrade: co('nextrade'), rtm: co('rtm') };
}
// v55.83-AHK — a pick here teaches a keyword rule, as in the Hub, ONLY for a person who may change that company's rules (Max, staff with the
// rules switch). An outside accountant's pick changes that line only — never a rule (the ADV design stays).
function mayTeach(who, company) { return !!(who && who.rules && who.rules[company] && who.rules[company].edit === true); }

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
  var labels = {}; var priv = {}; var hidden = {}; var masks = new Map();
  (r.data || []).forEach(function (a) { masks.set(a.plaid_account_id, a.mask); });
  (r.data || []).forEach(function (a) { labels[a.plaid_account_id] = (a.name || 'Account') + (a.mask ? ' ••' + a.mask : ''); if (a.is_private === true) { priv[a.plaid_account_id] = true; } });
  if (cid === RTM_COMPANY_ID) {
    var h = await db.from('plaid_accounts').select('plaid_account_id').eq('excluded_wave_business_id', cid).eq('hide_unlinked_transactions', true);
    if (h.error) { return { error: h.error }; }
    (h.data || []).forEach(function (a) { if (a.plaid_account_id) { hidden[a.plaid_account_id] = true; } });
  }
  if (company === 'ktc') {
    var privateAliases = new Set((r.data || []).filter(function (a) { return a.is_private && ['5952','4248','9704'].includes(a.mask); }).map(function (a) { return a.mask; }));
    masks.forEach(function (mask, id) { if (privateAliases.has(mask)) { priv[id] = true; } });
  }
  return { labels: labels, private: priv, hidden: hidden, masks: masks };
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

// ids of bank lines (of this company) that have a live invoice / bill payment from them, or (Nextrade) an active KTC bill link
async function matchedByPayments(db, company, ids) {
  var out = {}; if (!ids.length || company === 'rtm') { return out; }
  for (var i = 0; i < ids.length; i += 200) {
    var part = ids.slice(i, i + 200);
    var reads = company === 'ktc'
      ? [db.from('accounting_invoice_payments').select('bank_transaction_id, voided, accounting_invoice_id').in('bank_transaction_id', part), db.from('vendor_bill_payments').select('bank_transaction_id, voided').in('bank_transaction_id', part)]
      : [db.from('company_bill_links').select('source_bank_transaction_id, company_id, status').eq('company_id', NEXTRADE_COMPANY_ID).eq('status', 'active').in('source_bank_transaction_id', part)];
    var res = await Promise.all(reads);
    if (company === 'ktc' && res[0] && !res[0].error) { // an invoice payment counts only for one of KTC's US invoices (never Egypt)
      var invIds = []; (res[0].data || []).forEach(function (x) { if (x.accounting_invoice_id && invIds.indexOf(x.accounting_invoice_id) < 0) { invIds.push(x.accounting_invoice_id); } });
      var usOk = {};
      if (invIds.length) { var ir = await db.from('accounting_invoices').select('id, wave_business_id, currency, accounting_customer_id, source, wave_invoice_id').in('id', invIds).eq('wave_business_id', US_WAVE_BUSINESS_ID);
        if (!ir.error) { (ir.data || []).forEach(function (i) { if (i.wave_business_id === US_WAVE_BUSINESS_ID && businessOfInvoice(i) === 'US') { usOk[i.id] = true; } }); } }
      res[0] = { data: (res[0].data || []).filter(function (x) { return usOk[x.accounting_invoice_id] === true; }), error: null };
    }
    res.forEach(function (r) { if (r && !r.error) { (r.data || []).forEach(function (x) {
      var k = x.bank_transaction_id || x.source_bank_transaction_id; if (!k || part.indexOf(k) < 0 || x.voided === true) { return; }
      if (x.company_id !== undefined && (x.company_id !== NEXTRADE_COMPANY_ID || x.status !== 'active')) { return; }
      out[k] = true; }); } });
  }
  return out;
}

export async function POST(req) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) { return fail('Server key missing.', 500); }
  var who = await whoIsAsking(req); if (who.error) { return fail(who.error, who.status); }
  var body; try { body = await req.json(); } catch (e) { return fail('Valid JSON is required.'); }
  var action = String((body && body.action) || '');
  try {
    if (action === 'scope') {
      var fl = who.superAdmin ? { floor: null } : await windowFloorFor(who.db, who.ctx);
      return ok({ action: 'scope', companies: who.scope, payroll: who.payroll === true, super_admin: who.superAdmin === true, window_from: fl.error ? null : fl.floor, window_error: fl.error || undefined, rules: who.rules });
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
      // Project only the owner value needed for pending Amex matching. It stays
      // on the server and is never included in the bank_lines response.
      var displayCols = company === 'ktc'
        ? LINE_COLS + ', bank_source, authorized_date, iso_currency, category_verified, amex_display_owner:raw->>account_owner'
        : LINE_COLS;
      for (var pg = 0; pg * PAGE < MAX_LINES; pg++) {
        var bankQuery = pv.db.from('bank_transactions').select(displayCols).eq('wave_business_id', COMPANY_IDS[company]).or('review_status.is.null,review_status.neq.duplicate');
        var readFrom = company === 'ktc' && useFrom > '2025-06-03' && useFrom <= '2026-12-01' ? clampFrom(new Date(Date.parse(useFrom)-86400000).toISOString().slice(0,10),floor) : useFrom;
        bankQuery = company === 'ktc' ? ktcBookPeriod(bankQuery, readFrom, to, floor) : bankQuery.gte('date', useFrom).lte('date', to);
        var r = await bankQuery.order('date', { ascending: false }).order('id', { ascending: true }).range(pg * PAGE, pg * PAGE + PAGE - 1);
        if (r.error) { return fail('The bank lines could not be read — nothing was shown.', 503); }
        out = out.concat(r.data || []);
        if (!r.data || r.data.length < PAGE) { break; }
        if ((pg + 1) * PAGE >= MAX_LINES) { return fail('This period holds more than ' + MAX_LINES + ' bank lines — choose a shorter period.', 422); }
      }
      var privLeft = 0; var payLeft = 0;
      var visible = out.filter(function (l) {
        if (l.wave_business_id !== COMPANY_IDS[company]) { return false; } // never another company's line, whatever the connection returned
        if (l.review_status === 'duplicate') { return false; }
        if (l.account_id && ac.hidden[l.account_id]) { return false; }
        if (!who.privateAll && l.account_id && ac.private[l.account_id]) { privLeft++; return false; }
        if (who.payroll !== true && pv.isPayrollLine(l)) { payLeft++; return false; }
        return true;
      });
      if (company === 'ktc') {
        var hideAdditional = !who.privateAll && Object.keys(ac.private || {}).some(function (id) { return ac.private[id] && ac.masks.get(id) === '2035'; });
        var copies = ktcAmexDisplayCopies(visible, function (id) { return ac.masks.get(id); }, US_WAVE_BUSINESS_ID, hideAdditional);
        visible = visible.filter(function (l) { return !copies.has(l) && (l.posted_date || l.date) >= useFrom; })
          .map(function (l) { return l.posted_date && l.posted_date !== l.date ? Object.assign({}, l, { date: l.posted_date }) : l; });
      }
      var lines = visible.map(function (l) {
        var ck = categoryOfLine(company, l);
        return { id: l.id, date: l.date, posted_date: l.posted_date || null, amount: Number(l.amount_abs) || 0, direction: l.direction, description: l.name || '', merchant: l.merchant_name || '',
          account: l.account_id ? (ac.labels[l.account_id] || 'Account') : '', pending: l.pending === true, transfer: !!l.transfer_group_id,
          category_key: ck, category: ck ? (label[ck] || ck) : null, account_id: l.account_id || null,
          matched: !!(l.matched_invoice_id || (l.linked_type && l.linked_id)), category_by: (company === 'ktc' ? l.category_source : l.company_category_source) || null };
      });
      // matched also = a bill or invoice payment made from the line (KTC) or the KTC bill made / attached when the line was categorized
      // (Nextrade). A read that fails leaves the flag as it was — the line's own detail shows the full answer.
      var mset = await matchedByPayments(pv.db, company, lines.filter(function (l) { return !l.matched; }).map(function (l) { return l.id; }));
      lines.forEach(function (l) { if (mset[l.id]) { l.matched = true; } });
      // v55.83-AHI (A4) — KTC up to 31 Oct 2026: KTC's Wave record IS the book, so the month shows its bank / card lines (with every date fix and
      // move made in the Hub), each tied to its Hub bank line where there is one (same account by its last digits, same amount, within 3 days,
      // one to one) — that Hub line is shown once, as the tax-record line. A Hub line up to 31 Oct with no tax-record line stays, marked so.
      // From 1 Nov 2026: the Hub bank feed. Every line says where it comes from.
      var waveNote = null;
      lines.forEach(function (l) { l.source = 'feed'; });
      if (company === 'ktc' && useFrom <= CATEGORY_SYNC_LAST_DAY && body.view === 'book') { // the screen asks for the book view (view: 'feed' = the bank feed only)
        var wTo = to < CATEGORY_SYNC_LAST_DAY ? to : CATEGORY_SYNC_LAST_DAY;
        var wm = await ktcWaveMonth(pv.db, { from: useFrom, to: wTo, floor: floor, hideAdditional: hideAdditional, payroll: who.payroll === true,
          visibleAccount: function (aid) { return !ac.hidden[aid] && (who.privateAll || !ac.private[aid]); },
          visibleLine: function (hl) { return !(hl.account_id && (ac.hidden[hl.account_id] || (!who.privateAll && ac.private[hl.account_id]))) && (who.payroll === true || !pv.isPayrollLine(hl)); } });
        if (wm.error) { return fail('KTC’s tax record (the Wave record, up to 31 Oct 2026) could not be read — nothing was shown.', 503); }
        privLeft += wm.left_private; payLeft += wm.left_payroll;
        var hubMatched = {}; lines.forEach(function (l) { if (l.matched) { hubMatched[l.id] = true; } });
        // Keep the real Hub id for retained imports and corrections. Archive-only
        // entries and untouched ties continue to use the historical detail view.
        var waveRows = wm.rows.map(function (w) {
          var ckW = w.hub_category_key;
          return Object.assign(w, { category_key: ckW, category: ckW ? (label[ckW] || ckW) : null, account: w.account_id ? (ac.labels[w.account_id] || w.wave_account) : w.wave_account,
            pending: w.hub_pending, transfer: w.hub_transfer, matched: !!(w.hub_id && hubMatched[w.hub_id]), category_by: null });
        });
        // v55.83-AHR — a customer deposit's tax-record account follows KTC transactions: the split, in words (the saved account stays in
        // tax_account, which a category change checks against)
        var fbh = await followByHub(pv.db, useFrom, wTo);
        if (fbh && !fbh.error) { waveRows.forEach(function (w) { var fp = w.hub_id ? fbh[w.hub_id] : null; if (fp) { w.tax_follow = followSummary(fp); } }); }
        var retained = {};
        waveRows = waveRows.filter(function (w) {
          if (!w.hub_id || !wm.hubPriority[w.hub_id]) { return true; }
          retained[w.hub_id] = w;
          return false;
        });
        lines = waveRows.concat(lines.filter(function (l) { return !wm.pairedHub[l.id] || retained[l.id]; }).map(function (l) {
          var tie = retained[l.id];
          if (tie) {
            l.tax_kind = tie.tax_kind;
            l.tax_account = tie.tax_account;
            l.tax_accounts = tie.tax_accounts;
            // Keep customer allocations and unclassified transfer descriptions.
            if (tie.tax_follow) { l.tax_follow = tie.tax_follow; }
            if (!l.category_key && tie.tax_transfer) { l.tax_transfer = true; l.tax_transfer_account = tie.tax_transfer_account; }
          } else if (String(l.posted_date || l.date) <= CATEGORY_SYNC_LAST_DAY) { l.not_in_wave = true; }
          return l;
        }));
        lines.sort(function (a, b) { var da = String(a.posted_date || a.date); var dbb = String(b.posted_date || b.date); return da < dbb ? 1 : da > dbb ? -1 : 0; });
        var hsW = await readHubSettings(who.db);
        waveNote = { last_day: CATEGORY_SYNC_LAST_DAY, wave_lines: wm.rows.length, tied: Object.keys(wm.pairedHub).length, sync_on: !hsW.error && hsW.sync.on === true };
      }
      // the lines marked as duplicates in the period (never shown, only counted — the same private / hidden accounts left out)
      var dupLeft = 0;
      var dr = await pv.db.from('bank_transactions').select('id, account_id, wave_business_id, review_status').eq('wave_business_id', COMPANY_IDS[company]).eq('review_status', 'duplicate')
        .gte('date', useFrom).lte('date', to).range(0, MAX_LINES - 1);
      if (!dr.error) { (dr.data || []).forEach(function (l) { if (l.wave_business_id === COMPANY_IDS[company] && l.review_status === 'duplicate' && !(l.account_id && (ac.hidden[l.account_id] || (!who.privateAll && ac.private[l.account_id])))) { dupLeft++; } }); }
      return ok({ company: company, from: useFrom, to: to, asked_from: from, window_from: floor, lines: lines, count: lines.length, private_left_out: privLeft, payroll_left_out: payLeft, duplicates_left_out: dr.error ? null : dupLeft, can_change: mine.categories_edit === true,
        wave: waveNote, can_change_tax: mine.categories_edit === true && mine.reports === true });
    }

    if (action === 'categories') {
      if (!mine.categories) { return fail(refusedWords('categories', company), 403); }
      var cr = await categoriesOf(who.db, company); if (cr.error) { return fail('The categories could not be read — nothing was shown.', 503); }
      return ok({ company: company, categories: cr.rows, can_change: mine.categories_edit === true });
    }

    if (action === 'set_category') {
      if (!mine.bank) { return fail(refusedWords('bank', company), 403); }
      if (!mine.categories_edit) { return fail(refusedWords('categories_edit', company), 403); }
      var screenS = String(body.screen || 'portal_transactions');
      // v55.83-AHI — Apply to selected: many lines, each checked against the category the screen showed for it; refused lines are listed, the rest change
      if (Array.isArray(body.ids)) {
        var idsM = []; body.ids.forEach(function (x) { x = String(x || ''); if (UUID_RE.test(x) && idsM.indexOf(x) < 0) { idsM.push(x); } });
        if (!idsM.length) { return fail('Pick the bank lines.'); }
        if (idsM.length > CATEGORY_MAX_LINES) { return fail('At most ' + CATEGORY_MAX_LINES + ' lines at a time. Nothing was changed.'); }
        var keyM = String(body.category_key || ''); if (!keyM) { return fail('Pick a category.'); }
        var expM = body.expected && typeof body.expected === 'object' && !Array.isArray(body.expected) ? body.expected : null;
        if (!expM) { return fail('Refresh the list first — the category the screen showed is needed. Nothing was changed.'); }
        var pvM = await payrollView(who); if (pvM.error) { return fail(pvM.error, pvM.status); }
        var catsM = await categoriesOf(pvM.db, company); if (catsM.error) { return fail('The categories could not be read — nothing was changed.', 503); }
        var catM = catsM.rows.filter(function (c) { return c.key === keyM; })[0] || null;
        if (!catM || !catM.active) { return fail('Pick one of ' + ACCOUNTANT_COMPANY_SHORT[company] + '’s categories.'); }
        if (company !== 'ktc') { var instM = await who.db.rpc('hub_company_books_installed'); if (instM.error || instM.data !== true) { return fail(SQL_MISSING, 409); } }
        var floorM = null; if (!who.superAdmin) { var wM = await windowFloorFor(who.db, who.ctx); if (wM.error) { return fail(wM.error, 503); } floorM = wM.floor || null; }
        var acM = await accountsOf(pvM.db, company); if (acM.error) { return fail('The bank accounts could not be read — nothing was changed.', 503); }
        var byIdM = {};
        for (var mi = 0; mi < idsM.length; mi += 200) {
          var lrM = await pvM.db.from('bank_transactions').select(LINE_COLS).in('id', idsM.slice(mi, mi + 200));
          if (lrM.error) { return fail('The bank lines could not be read — nothing was changed.', 503); }
          (lrM.data || []).forEach(function (l) { byIdM[l.id] = l; });
        }
        var refusedM = []; var todoM = []; var sameM = 0;
        idsM.forEach(function (lid) {
          var l = byIdM[lid];
          if (!l || l.wave_business_id !== COMPANY_IDS[company] || (l.account_id && (acM.hidden[l.account_id] || (!who.privateAll && acM.private[l.account_id])))) { refusedM.push({ id: lid, why: 'not_found' }); return; }
          if (l.review_status === 'duplicate') { refusedM.push({ id: lid, why: 'duplicate' }); return; }
          if (l.pending === true) { refusedM.push({ id: lid, why: 'pending' }); return; }
          if (l.transfer_group_id) { refusedM.push({ id: lid, why: 'paired' }); return; }
          if (floorM && String(l.posted_date || l.date || '') < floorM) { refusedM.push({ id: lid, why: 'window' }); return; }
          if (!Object.prototype.hasOwnProperty.call(expM, lid) || (categoryOfLine(company, l) || null) !== (expM[lid] || null)) { refusedM.push({ id: lid, why: 'changed' }); return; }
          if (!who.superAdmin && (pvM.isPayrollLine(l) || catM.is_payroll)) { refusedM.push({ id: lid, why: 'payroll' }); return; }
          if (categoryOfLine(company, l) === keyM) { sameM++; return; }
          todoM.push(l);
        });
        var doneM = [];
        for (var ti = 0; ti < todoM.length; ti++) {
          var lt = todoM[ti];
          var rt = company === 'ktc' ? await setKtcLine(pvM.db, who.profileId, lt, keyM, { expected: lt.classification || null })
            : await setCompanyLine(pvM.db, who.profileId, company, lt, catM, { expected: lt.company_category || null, allowPayroll: false });
          if (!rt.ok) { refusedM.push({ id: lt.id, why: rt.code || 'refused', error: rt.error || undefined }); continue; }
          if (rt.unchanged) { sameM++; continue; }
          doneM.push({ line: lt, before: rt.before || null });
        }
        var rcM = await recordCategoryChange(who.db, who.profileId, { company: company, screen: screenS, after: keyM, lines: doneM.map(function (d) { return { id: d.line.id, before: d.before }; }) });
        var wvM = null;
        if (company === 'ktc' && doneM.length) { wvM = await followKtcToWave(who.db, { by: who.profileId, lines: doneM.map(function (d) { return d.line; }), key: keyM, floor: floorM, allowPayroll: who.superAdmin === true, screen: screenS }); }
        var whyM = {}; refusedM.forEach(function (r) { whyM[r.why] = (whyM[r.why] || 0) + 1; });
        var lnM = doneM.length && mayTeach(who, company) ? await learnFromPick(pvM.db, company, doneM.map(function (d) { return d.line; }), keyM, who.profileId) : []; // v55.83-AHK
        return ok({ updated: doneM.length, unchanged: sameM, refused: refusedM.slice(0, 100), refused_count: refusedM.length, change_id: rcM.change_id, wave: wvM && wvM.on ? wvM : undefined, learned: lnM,
          category_key: keyM, category: catM.label, message: doneM.length + ' line' + (doneM.length === 1 ? '' : 's') + ' changed' + (sameM ? ' · ' + sameM + ' already had it' : '') +
            (refusedM.length ? ' · not changed: ' + Object.keys(whyM).map(function (k) { return whyM[k] + ' ' + (UNDO_SKIP_WORDS[k] || k); }).join(', ') : '') + '.' });
      }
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
      // v55.83-AHI — a line before the person's history window is never changed here (the list never showed it)
      var floorS = null; if (!who.superAdmin) { var wS = await windowFloorFor(who.db, who.ctx); if (wS.error) { return fail(wS.error, 503); } floorS = wS.floor || null; }
      if (floorS && String(line.posted_date || line.date || '') < floorS) { return fail('That bank line is before the history you may see. Nothing was changed.', 403); }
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
        // v55.83-AGX (Codex 12 Dec 15:32) — only a KNOWN refusal says "Nothing was changed". A lost answer (no code, a connection or
        // transaction-outcome code) may have come after the save: the line is read back once; the new category there = saved; else "not confirmed".
        var readBack = false;
        if (ur.error) {
          if (ieDbRefused(ur.error)) { return fail('Not saved (' + (ur.error.message || 'database error') + '). Nothing was changed.', 500); }
          var rb = await db.from('bank_transactions').select('id, classification').eq('id', id).maybeSingle();
          if (rb.error || !rb.data || rb.data.classification !== key) {
            await audit(who.db, who.profileId, 'bank_classify_unconfirmed', 'bank_transaction', id, { classification: key, before_classification: before, company: 'ktc', via: 'accountant', error_code: ur.error.code || null });
            return NextResponse.json({ ok: false, uncertain: true, error: IE_SET_UNKNOWN }, { status: 502, headers: HEADERS });
          }
          ur = { data: [rb.data], error: null }; readBack = true;
        }
        if (!ur.data || !ur.data.length) { return fail('The category changed a moment ago. Refresh before saving. Nothing was changed.', 409); }
        await audit(who.db, who.profileId, 'bank_classify', 'bank_transaction', id, { classification: key, before_classification: before, company: 'ktc', via: 'accountant', one_line_only: true, confirmed_by_reading_back: readBack || undefined });
        // v55.83-AHI — the line's history row (with its screen) and, up to 31 Oct 2026 with the two-way switch on, the tax record follows
        var rcK = await recordCategoryChange(who.db, who.profileId, { company: 'ktc', screen: screenS, after: key, lines: [{ id: id, before: before }] });
        var wvK = await followKtcToWave(who.db, { by: who.profileId, lines: [line], key: key, floor: floorS, allowPayroll: who.superAdmin === true, screen: screenS });
        var lnK = mayTeach(who, 'ktc') ? await learnFromPick(who.db, 'ktc', [line], key, who.profileId) : []; // v55.83-AHK — the pick teaches a rule (rules people only)
        return ok({ id: id, category_key: key, category: cat.label, change_id: rcK.change_id, wave: wvK.on ? wvK : undefined, learned: lnK });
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
      if (!res.ok) {
        // v55.83-AGX — the categorize step's database error without a KNOWN refusal code may have come after it ran: "not confirmed"
        if (res.db_error && !ieDbRefused({ code: res.code })) {
          await audit(who.db, who.profileId, 'company_category_set_unconfirmed', 'bank_transaction', id, { company: company, category_key: key, before_category: before, via: 'accountant', error_code: res.code || null });
          return NextResponse.json({ ok: false, uncertain: true, error: IE_SET_UNKNOWN }, { status: 502, headers: HEADERS });
        }
        return fail(res.error || 'Not saved. Nothing was changed.', 409);
      }
      await audit(who.db, who.profileId, 'company_category_set', 'bank_transaction', id, { company: company, category_key: key, before_category: before, via: 'accountant', one_line_only: true, ktc_bill: res.action || 'none' });
      var rcC = await recordCategoryChange(who.db, who.profileId, { company: company, screen: screenS, after: key, lines: [{ id: id, before: before }] }); // v55.83-AHI
      var lnC = mayTeach(who, company) ? await learnFromPick(who.db, company, [line], key, who.profileId) : []; // v55.83-AHK — the pick teaches a rule (rules people only)
      return ok({ id: id, category_key: key, category: cat.label, change_id: rcC.change_id, learned: lnC, ktc_bill: company === 'nextrade' ? { action: res.action || 'none', bill_number: res.bill_number || null } : undefined });
    }

    // ── v55.83-AHI — one category, everywhere: the Tax portal's side of the picker (refresh, Undo) and of the Hub ↔ tax record list ──
    if (action === 'category_pulse') {
      if (!mine.bank && !mine.reports && !mine.categories) { return fail(refusedWords('bank', company), 403); }
      var plA = await categoryPulse(who.db); if (plA.error) { return fail('Could not check for changes.', 503); }
      return ok({ at: plA.at });
    }
    if (action === 'category_undo') {
      if (!mine.bank) { return fail(refusedWords('bank', company), 403); }
      if (!mine.categories_edit) { return fail(refusedWords('categories_edit', company), 403); }
      var pvU = await payrollView(who); if (pvU.error) { return fail(pvU.error, pvU.status); }
      var acU = await accountsOf(pvU.db, company); if (acU.error) { return fail('The bank accounts could not be read — nothing was changed.', 503); }
      var flU = null; if (!who.superAdmin) { var wU = await windowFloorFor(who.db, who.ctx); if (wU.error) { return fail(wU.error, 503); } flU = wU.floor || null; }
      var uA = await undoChange(pvU.db, { change_id: String(body.change_id || ''), by: who.profileId, superAdmin: who.superAdmin === true, company: company, floor: flU, allowPayroll: false, payKeys: pvU.payKeys,
        visible: function (l) { return !(l.account_id && (acU.hidden[l.account_id] || (!who.privateAll && acU.private[l.account_id]))) && (who.payroll === true || !pvU.isPayrollLine(l)); } });
      if (uA.error) { return fail(uA.error, uA.status || 409); }
      var whyU = {}; uA.skipped.forEach(function (x) { whyU[x.why] = (whyU[x.why] || 0) + 1; });
      return ok({ restored: uA.restored, skipped: uA.skipped.length, wave: uA.wave, message: uA.restored + ' line' + (uA.restored === 1 ? '' : 's') + ' put back.' +
        (uA.skipped.length ? ' Not put back: ' + Object.keys(whyU).map(function (k) { return whyU[k] + ' ' + (UNDO_SKIP_WORDS[k] || k); }).join(', ') + '.' : '') });
    }
    if (action === 'category_ties' || action === 'category_save_tie' || action === 'category_decisions' || action === 'category_decide' || action === 'set_wave_category') {
      if (company !== 'ktc') { return fail('Only KTC’s categories go with a tax-record account (Nextrade and RTM read the Hub line itself).'); }
      if (action === 'category_ties') {
        if (!mine.categories) { return fail(refusedWords('categories', company), 403); }
        var tA = await tieTable(who.db, who.payroll === true); if (tA.error) { return fail('The categories or the tax record could not be read — nothing was shown.', 503); }
        return ok({ rows: tA.rows, targets: tA.targets, sync: tA.sync, wave_last_day: CATEGORY_SYNC_LAST_DAY, can_change: mine.categories_edit === true && mine.reports === true });
      }
      if (!mine.reports) { return fail(refusedWords('reports', company), 403); }
      if (action === 'category_save_tie') {
        if (!mine.categories_edit) { return fail(refusedWords('categories_edit', company), 403); }
        var sA = await saveTie(who.db, who.profileId, String(body.category_key || ''), body.account_key ? String(body.account_key) : null, who.superAdmin === true);
        if (sA.error) { return fail(sA.error, sA.status); }
        return ok({ key: sA.key, tie: sA.tie });
      }
      if (!mine.bank) { return fail(refusedWords('bank', company), 403); }
      var pvD = await payrollView(who); if (pvD.error) { return fail(pvD.error, pvD.status); }
      var acD = await accountsOf(pvD.db, company); if (acD.error) { return fail('The bank accounts could not be read — nothing was shown.', 503); }
      var flD = null; if (!who.superAdmin) { var wD = await windowFloorFor(who.db, who.ctx); if (wD.error) { return fail(wD.error, 503); } flD = wD.floor || null; }
      function visD(l) { return !(l.account_id && (acD.hidden[l.account_id] || (!who.privateAll && acD.private[l.account_id]))) && (who.payroll === true || !pvD.isPayrollLine(l)); }
      if (action === 'category_decisions') {
        var fromD = isDate(body.from) ? body.from : '2024-12-01'; var toD = isDate(body.to) ? body.to : CATEGORY_SYNC_LAST_DAY;
        fromD = clampFrom(fromD, flD); if (fromD > toD) { return ok({ rows: [], lone: [], compared: 0, from: fromD, to: toD, note: 'This period is before the history you may see.' }); }
        var dA = await categoryDecisions(pvD.db, { from: fromD, to: toD, visible: visD, mayPayroll: who.payroll === true });
        if (dA.error) { return fail('The Hub lines or the tax record could not be read in full — nothing was shown.', 503); }
        dA.can_change = mine.categories_edit === true;
        return ok(dA);
      }
      if (!mine.categories_edit) { return fail(refusedWords('categories_edit', company), 403); }
      if (action === 'category_decide') {
        var cA = await decideCategory(pvD.db, { by: who.profileId, hub_id: body.hub_id, wave_ref: body.wave_ref, expected: body.expected, use: body.use, category_key: body.category_key || null, visible: visD, floor: flD,
          allowPayroll: who.superAdmin === true, superAdmin: who.superAdmin === true });
        if (cA.error) { return fail(cA.error, cA.status); }
        return ok(cA);
      }
      var opts = { by: who.profileId, wave_ref: body.wave_ref, key: body.category_key, visibleLine: visD, floor: flD, allowPayroll: who.superAdmin === true, payroll: who.superAdmin === true };
      if (Object.prototype.hasOwnProperty.call(body, 'expected_account')) { opts.expected_account = body.expected_account; }
      if (Object.prototype.hasOwnProperty.call(body, 'expected_category')) { opts.expected_category = body.expected_category; }
      var wA = await setWaveRowCategory(pvD.db, opts);
      if (wA.error) { return fail(wA.error, wA.status); }
      return ok(wA);
    }

    // ── Tax portal → Income & expenses (v55.83-AGW; Max 12 Dec 2026: "We can change it right in there."): move ONE line of KTC's or
    // Nextrade's ARCHIVED Wave books to another income / expense account. Same switches as a bank line's category ("Change categories:
    // <company>") plus the company's reports (the archived lines are seen there). Wave and the archived line are never changed: the move is
    // a row the books read on top, every move is kept in a history (sql/v55-83-AGW-portal-line-moves.sql). Payroll: the super admin only.
    if (action === 'archive_move') {
      if (!mine.reports) { return fail(refusedWords('reports', company), 403); }
      if (!mine.categories_edit) { return fail(refusedWords('categories_edit', company), 403); }
      var book = String(body.book || '');
      if (!(company === 'ktc' && book === 'wave_ktc') && !(company === 'nextrade' && book === 'wave_cash')) { return fail('Only KTC’s and Nextrade’s archived Wave lines are moved here. Nothing was changed.'); }
      var toKey = typeof body.to_account_key === 'string' ? body.to_account_key.substring(0, 300) : '';
      var expAcc = typeof body.expected_account === 'string' ? body.expected_account.substring(0, 300) : '';
      var why = typeof body.reason === 'string' ? body.reason.trim().substring(0, 500) : '';
      if (!toKey) { return fail('Pick the account the line belongs in. Nothing was changed.'); }
      if (!expAcc) { return fail('Refresh the list first — the account the screen showed is needed. Nothing was changed.'); }
      if (!why) { why = 'Moved in the Tax portal (Income & expenses)'; }
      var mvFloor = null;
      if (REPORTS_USE_VISIBILITY_WINDOW === true && !who.superAdmin) { var mw = await windowFloorFor(who.db, who.ctx); if (mw.error) { return fail(mw.error, 503); } mvFloor = mw.floor || null; }
      var rowNo = Number(body.row); if (!(rowNo >= 0) || Math.floor(rowNo) !== rowNo) { return fail('Pick one line. Nothing was changed.'); }
      var mv; var lineRef;
      if (book === 'wave_ktc') {
        var mvMonth = String(body.month || ''); if (!isDate(mvMonth)) { return fail('Pick one line. Nothing was changed.'); }
        lineRef = mvMonth + '#' + rowNo;
        // how many lines of this Wave transaction + account the person was shown and confirmed (1 unless they confirmed a group)
        var expLines = Number(body.expected_lines); if (!(expLines >= 1 && expLines <= 1000 && Math.floor(expLines) === expLines)) { expLines = 1; }
        mv = await who.db.rpc('wave_history_move_line', { p_month: mvMonth, p_row: rowNo, p_to_account_key: toKey, p_expected_account: expAcc, p_reason: why, p_by: who.profileId,
          p_allow_payroll: who.superAdmin === true, p_not_before: mvFloor, p_expected_lines: expLines });
      } else {
        var imp = Number(body.import_id); if (!(imp > 0) || Math.floor(imp) !== imp) { return fail('Pick one line. Nothing was changed.'); }
        lineRef = imp + '#' + rowNo;
        var ct = await cashTotals(who.db, '2000-01-01', NEXTRADE_WAVE_LAST_DAY);
        if (ct.error) { return fail('The Nextrade Wave history could not be read — nothing was changed.', 503); }
        mv = await who.db.rpc('tax_pack_cash_move_line', { p_import: imp, p_row: rowNo, p_to_account_key: toKey, p_expected_account: expAcc, p_pnl_keys: iePnlKeysFromCash(ct.rows),
          p_reason: why, p_by: who.profileId, p_allow_payroll: who.superAdmin === true, p_not_before: mvFloor });
      }
      if (mv.error) {
        if (isMissing(mv.error)) { return fail(MOVE_SQL_MISSING, 409); }
        if (ieDbRefused(mv.error)) { return fail('Not saved (' + (mv.error.message || 'database error') + '). Nothing was changed.', 500); }
        // no database code: the answer was lost on the way and the move may have been saved — never "Nothing was changed" here
        return NextResponse.json({ ok: false, uncertain: true, error: IE_MOVE_UNKNOWN }, { status: 502, headers: HEADERS });
      }
      var mr = mv.data || {};
      if (mr.ok !== true && mr.code === 'group') {
        return NextResponse.json({ ok: false, code: 'group', error: ieGroupWords(mr.lines_moved, mr.account), lines_moved: mr.lines_moved || 0, group_lines: Array.isArray(mr.group_lines) ? mr.group_lines : [] },
          { status: IE_MOVE_STATUS.group, headers: HEADERS });
      }
      if (mr.ok !== true) { return fail(IE_MOVE_WORDS[mr.code] || 'Not saved. Nothing was changed.', IE_MOVE_STATUS[mr.code] || 409); }
      if (mr.unchanged !== true) {
        await audit(who.db, who.profileId, 'archive_line_move', 'wave_archive_line', book + ':' + lineRef, { company: company, book: book, before_account: mr.before || null, account: mr.account || null,
          lines_moved: mr.lines_moved || 1, reason: why, via: 'tax_portal_income_expenses' });
      }
      var fwA = null; // v55.83-AHI — the Hub line tied to it follows (KTC up to 31 Oct 2026, two-way switch on, exactly one Hub category tied to the account)
      if (book === 'wave_ktc' && mr.unchanged !== true && mr.account) { fwA = await followWaveToHub(who.db, { by: who.profileId, month: String(body.month || ''), row: rowNo, account: mr.account }); }
      return ok({ moved: mr.unchanged !== true, account: mr.account || null, account_key: mr.account_key || null, before: mr.before || null, lines_moved: mr.lines_moved || 0, hub_follow: fwA && fwA.on ? fwA : undefined });
    }

    // ── one bank line in full: its category, the invoice / bill payments matched to it, and who changed it (Bank transactions)
    if (action === 'line_detail') {
      if (!mine.bank) { return fail(refusedWords('bank', company), 403); }
      var lid = String(body.id || '');
      if (!UUID_RE.test(lid)) { return fail('Pick one bank line.'); }
      var fl3 = null;
      if (!who.superAdmin) { var w3 = await windowFloorFor(who.db, who.ctx); if (w3.error) { return fail(w3.error, 503); } fl3 = w3.floor; }
      var pv3 = await payrollView(who); if (pv3.error) { return fail(pv3.error, pv3.status); }
      var lr3 = await pv3.db.from('bank_transactions').select(LINE_COLS + ', notes, check_number').eq('id', lid).maybeSingle();
      if (lr3.error) { return fail('The bank line could not be read — nothing was shown.', 503); }
      var ln = lr3.data;
      var ac3 = await accountsOf(pv3.db, company); if (ac3.error) { return fail('The bank accounts could not be read — nothing was shown.', 503); }
      // another company's line, a duplicate, one before the window, on a private / hidden account, or payroll the person may not see → "not found"
      if (!ln || ln.wave_business_id !== COMPANY_IDS[company] || ln.review_status === 'duplicate' || (fl3 && String(ln.date) < fl3) || (ln.account_id && (ac3.hidden[ln.account_id] || (!who.privateAll && ac3.private[ln.account_id]))) ||
          (who.payroll !== true && pv3.isPayrollLine(ln))) { return fail('That bank line is not a ' + ACCOUNTANT_COMPANY_SHORT[company] + ' line you can see.', 404); }
      var cats3 = await categoriesOf(pv3.db, company); if (cats3.error) { return fail('The categories could not be read — nothing was shown.', 503); }
      var ck3 = categoryOfLine(company, ln); var cl3 = null; cats3.rows.forEach(function (c) { if (c.key === ck3) { cl3 = c.label; } });
      // matched invoices (KTC's US invoices only — Egypt never) and bills (KTC's)
      var ip = await pv3.db.from('accounting_invoice_payments').select('id, accounting_invoice_id, amount, payment_date, voided, sync_status').eq('bank_transaction_id', lid);
      var bp = await pv3.db.from('vendor_bill_payments').select('id, bill_id, amount, paid_date, voided, method').eq('bank_transaction_id', lid);
      if (ip.error || bp.error) { return fail('The matched invoices and bills could not be read — nothing was shown.', 503); }
      var invIds = (ip.data || []).map(function (p) { return p.accounting_invoice_id; });
      if (ln.matched_invoice_id) { invIds.push(ln.matched_invoice_id); }
      if (ln.linked_id && /invoice/.test(String(ln.linked_type || ''))) { invIds.push(ln.linked_id); }
      var billIds = (bp.data || []).map(function (p) { return p.bill_id; });
      if (company === 'nextrade') { // the KTC bill made / attached when this Nextrade line was categorized
        var lk = await pv3.db.from('company_bill_links').select('bill_id, company_id, status, source_bank_transaction_id').eq('company_id', NEXTRADE_COMPANY_ID).eq('status', 'active').eq('source_bank_transaction_id', lid);
        if (!lk.error) { (lk.data || []).forEach(function (x) { if (x.company_id === NEXTRADE_COMPANY_ID && x.status === 'active' && x.source_bank_transaction_id === lid) { billIds.push(x.bill_id); } }); }
      }
      if (ln.linked_id && /bill/.test(String(ln.linked_type || ''))) { billIds.push(ln.linked_id); }
      invIds = invIds.filter(function (x) { return UUID_RE.test(String(x || '')); }); billIds = billIds.filter(function (x) { return UUID_RE.test(String(x || '')); });
      var invRows = invIds.length ? await pv3.db.from('accounting_invoices').select('id, invoice_number, invoice_date, total_amount, currency, wave_business_id, accounting_customer_id, source, wave_invoice_id').in('id', invIds).eq('wave_business_id', US_WAVE_BUSINESS_ID) : { data: [] };
      var billRows = billIds.length ? await pv3.db.from('vendor_bills').select('id, bill_number, vendor_name, bill_date, total_amount, wave_business_id, deleted_at').in('id', billIds).eq('wave_business_id', US_WAVE_BUSINESS_ID) : { data: [] };
      if (invRows.error || billRows.error) { return fail('The matched invoices and bills could not be read — nothing was shown.', 503); }
      var usInv = (invRows.data || []).filter(function (i) { return i.wave_business_id === US_WAVE_BUSINESS_ID && businessOfInvoice(i) === 'US'; });
      var custIds = usInv.map(function (i) { return i.accounting_customer_id; }).filter(Boolean);
      var cn = custIds.length ? await pv3.db.from('accounting_customers').select('id, company_name').in('id', custIds) : { data: [] };
      var custName = {}; ((cn && cn.data) || []).forEach(function (c) { custName[c.id] = c.company_name; });
      var applied = {}; (ip.data || []).forEach(function (p) { if (p.voided !== true) { applied[p.accounting_invoice_id] = (applied[p.accounting_invoice_id] || 0) + (Number(p.amount) || 0); } });
      var paidB = {}; (bp.data || []).forEach(function (p) { if (p.voided !== true) { paidB[p.bill_id] = (paidB[p.bill_id] || 0) + (Number(p.amount) || 0); } });
      // v55.83-AHR (Max 13 Dec 2026) — the rest of where this line's money went: the open customer credit kept from it (the extra a customer
      // paid) and the money parked as uncategorized — so the pieces add up to the whole line
      var cc3 = await pv3.db.from('customer_credits').select('id, amount, status, notes, accounting_customer_id, created_at').eq('source_transaction_id', lid).eq('status', 'open');
      var ud3 = await pv3.db.from('unapplied_deposits').select('id, amount, status, notes, created_at').eq('bank_transaction_id', lid).eq('status', 'open');
      if (cc3.error || ud3.error) { return fail('The credits and parked money of this line could not be read — nothing was shown.', 503); }
      var ccIds = []; (cc3.data || []).forEach(function (c) { if (c.accounting_customer_id && !custName[c.accounting_customer_id] && ccIds.indexOf(c.accounting_customer_id) < 0) { ccIds.push(c.accounting_customer_id); } });
      if (ccIds.length) { var cn4 = await pv3.db.from('accounting_customers').select('id, company_name').in('id', ccIds); ((cn4 && cn4.data) || []).forEach(function (c) { custName[c.id] = c.company_name; }); }
      var r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };
      var credits3 = (cc3.data || []).filter(function (c) { return c.status === 'open'; }).map(function (c) { return { id: c.id, customer: custName[c.accounting_customer_id] || '', amount: r2(c.amount), note: c.notes || '', date: String(c.created_at || '').substring(0, 10) }; });
      var parked3 = (ud3.data || []).filter(function (u) { return u.status === 'open'; }).map(function (u) { return { id: u.id, amount: r2(u.amount), note: u.notes || '', date: String(u.created_at || '').substring(0, 10) }; });
      var sInv = 0; Object.keys(applied).forEach(function (k) { sInv += applied[k]; }); var sBill = 0; Object.keys(paidB).forEach(function (k) { sBill += paidB[k]; });
      var sCr = 0; credits3.forEach(function (c) { sCr += c.amount; }); var sPk = 0; parked3.forEach(function (u) { sPk += u.amount; });
      var amt3 = r2(ln.amount_abs); var all3 = r2(sInv + sBill + sCr + sPk);
      var placed3 = { amount: amt3, invoices: r2(sInv), bills: r2(sBill), credits: r2(sCr), parked: r2(sPk), left: all3 > 0 && amt3 - all3 > 0.005 ? r2(amt3 - all3) : 0, over: all3 - amt3 > 0.005 ? r2(all3 - amt3) : 0 };
      var hist = await pv3.db.from('hub_audit_log').select('at, actor_id, action, details').eq('entity_id', lid).order('at', { ascending: false }).limit(50);
      var hRows = (hist && !hist.error && hist.data) || [];
      var actorIds = hRows.map(function (h) { return h.actor_id; }).filter(Boolean);
      var nm = actorIds.length ? await who.db.from('users').select('id, name').in('id', actorIds) : { data: [] };
      var names3 = {}; ((nm && nm.data) || []).forEach(function (u) { names3[u.id] = u.name || 'Someone'; });
      return ok({ company: company, line: { id: ln.id, date: ln.date, posted_date: ln.posted_date || null, amount: Number(ln.amount_abs) || 0, direction: ln.direction, description: ln.name || '', merchant: ln.merchant_name || '',
          account: ln.account_id ? (ac3.labels[ln.account_id] || 'Account') : '', pending: ln.pending === true, transfer: !!ln.transfer_group_id, check_number: ln.check_number || null, notes: ln.notes || '',
          category_key: ck3, category: ck3 ? (cl3 || ck3) : null, category_by: (company === 'ktc' ? ln.category_source : ln.company_category_source) || null, review_status: ln.review_status || null },
        invoices: usInv.map(function (i) { return { id: i.id, number: i.invoice_number || '', date: i.invoice_date, customer: custName[i.accounting_customer_id] || '', total: Number(i.total_amount) || 0, currency: i.currency || 'USD', applied: Math.round((applied[i.id] || 0) * 100) / 100 }; }),
        bills: (billRows.data || []).filter(function (b) { return b.wave_business_id === US_WAVE_BUSINESS_ID && !b.deleted_at; }).map(function (b) { return { id: b.id, number: b.bill_number || '', date: b.bill_date, vendor: b.vendor_name || '', total: Number(b.total_amount) || 0, paid: Math.round((paidB[b.id] || 0) * 100) / 100 }; }),
        credits: credits3, parked: parked3, placed: placed3, // v55.83-AHR
        history: hRows.map(function (h) { return historyRow(h, names3); }), // v55.83-AHI — the same words everywhere (+ which screen)
        can_open_sales: mine.sales === true, can_open_purchases: mine.purchases === true });
    }

    // v55.83-AGZ — Income & expenses: each line's documents (portal-line-docs-server.js). The lines are the Tax pack's, so this company's
    // Reports opens the list; every file keeps its own switch (KTC bill file: KTC Purchases or Documents; KTC invoice: KTC Sales; a file
    // attached to the bank line: this company's Documents). The window, the payroll view and the private / hidden accounts as line_detail.
    if (action === 'line_documents' || action === 'line_file_open') {
      if (!mine.reports) { return fail(refusedWords('reports', company), 403); }
      if (action === 'line_file_open' && !mine.documents) { return fail(refusedWords('documents', company), 403); }
      var fl5 = null;
      if (!who.superAdmin) { var w5 = await windowFloorFor(who.db, who.ctx); if (w5.error) { return fail(w5.error, 503); } fl5 = w5.floor; }
      var pv5 = await payrollView(who); if (pv5.error) { return fail(pv5.error, pv5.status); }
      var ac5 = await accountsOf(pv5.db, company); if (ac5.error) { return fail('The bank accounts could not be read — nothing was shown.', 503); }
      var ktc5 = who.scope.ktc || {};
      var lw = { company: company, companyId: COMPANY_IDS[company], db: pv5.db, raw: who.db, floor: fl5, payroll: who.payroll === true, privateAll: who.privateAll === true,
        isPayrollLine: pv5.isPayrollLine, accounts: ac5, ktcBills: ktc5.purchases === true || ktc5.documents === true, ktcInvoices: ktc5.sales === true, lineFiles: mine.documents === true,
        audit: function (act, ent, eid, det) { return audit(who.db, who.profileId, act, ent, eid, det); },
        auditStrict: function (act, ent, eid, det) { return auditStrict(who.db, who.profileId, act, ent, eid, det); } }; // v55.83-AHB: opening a file needs its history line written first
      var lres = action === 'line_documents' ? await lineDocuments(lw, body || {}) : await lineFileOpen(lw, body || {});
      return NextResponse.json(lres.body, { status: lres.status || 200, headers: HEADERS });
    }

    // ── the portal's sections (accounting-portal-server.js): the area switch for THIS company first, then the window and the payroll view
    var pa = PORTAL_ACTIONS[action];
    if (pa) {
      if (action === 'journal_decide') {
        if (!who.superAdmin && !(who.canApproveJournals === true && mine.journal_view === true)) { return fail('Approving a journal entry needs the super admin or “Journals: approve” (and this company’s journal entries open to you). Nothing was changed.', 403); }
      } else if (action === 'document_open' && (String((body || {}).kind || '') === 'bill' || String((body || {}).kind || '') === 'credit') && mine.purchases === true) {
        // a bill's or vendor credit's own file opens from Purchases too (the same per-file checks run in documentOpen)
      } else if (mine[pa[0]] !== true) { return fail(refusedWords(pa[0], company), 403); }
      if ((action === 'journal_write' || action === 'journal_check' || action === 'journal_decide' || action === 'journal_cancel') && !who.authUserId) { return fail('Your sign-in could not be verified.', 401); }
      var wfl = null;
      if (!who.superAdmin) { var wq = await windowFloorFor(who.db, who.ctx); if (wq.error) { return fail(wq.error, 503); } wfl = wq.floor; }
      var pvp = await payrollView(who); if (pvp.error) { return fail(pvp.error, pvp.status); }
      var myName = null;
      if (action === 'journal_write' || action === 'journal_decide') { var un = await who.db.from('users').select('id, name').eq('id', who.profileId).maybeSingle(); myName = (un && un.data && un.data.name) || null; }
      var pres = await pa[1]({ company: company, db: pvp.db, raw: who.db, profileId: who.profileId, authUserId: who.authUserId, superAdmin: who.superAdmin === true, payroll: who.payroll === true,
        privateAll: who.privateAll === true, canBalances: who.canBalances === true, canApproveJournals: who.canApproveJournals === true, floor: wfl, scope: mine, today: todayIso(), myName: myName,
        audit: function (act, ent, eid, det) { return audit(who.db, who.profileId, act, ent, eid, det); } }, body || {});
      return NextResponse.json(pres.body, { status: pres.status || 200, headers: HEADERS });
    }
    return fail('Unknown action.');
  } catch (e) {
    try { console.error('[accountant] ' + action + ' failed: ' + ((e && e.message) || e)); } catch (eL) { /* no console */ }
    return fail('The accountant page could not be read — nothing was changed.', 500);
  }
}

// /api/accounting/tax-pack — the Tax pack (Max, 5 Dec 2026: "25 was not filed. None of them were filed. So we need to have everything
// ready." — KTC, Nextrade and RTM). P&L, balance sheet, trial balance, general ledger, AR / AP aging, 1099 list and a readiness check for
// one company and period, each number tagged with the source it comes from (see src/lib/tax-pack-reports.js for which source is the book when).
// WHO: the VERIFIED super admin, or a person the super admin switched "Tax pack: view" on for (the accountant). Payroll amounts only for
// the super admin or "Tax pack: payroll"; private bank accounts only for the super admin or "Bank: view private accounts".
// COMPANIES (Max 5 Dec): anyone but the super admin opens ONLY the companies switched on for them (Tax pack: KTC / Nextrade / RTM);
// any other company is refused here (403), not just hidden on the screen. report 'scope' → the companies this person may open.
// BASIS (Max 9 Dec 2026): KTC files on the CASH basis and has a Cash / Accrual switch (body.basis, cash unless 'accrual'). Cash: the Wave
// months get visible lines for the change in customer / vendor balances; the Hub books (from 1 Nov 2026) use their own cash P&L.
// Nextrade and RTM are cash only. Balance sheet, trial balance, ledger and aging are the books as kept (the switch changes the P&L).
// Reports are read-only. Explicit monthly statement actions store scoped evidence and review history.
import { NextResponse } from 'next/server';
import { taxPackIdentity } from '../../../../lib/tax-pack-identity';
import {
  TP_COMPANIES, TP_REPORTS, TP_COMPANY_PERMS, SOURCES, PAYROLL_RE, KTC_WAVE_LAST_DAY, KTC_HUB_FIRST_DAY, validDate, segmentsFor, asOfSource, monthsOf,
  mergePnl, pnlRowsFromWave, pnlRowsFromClickbooks, pnlRowsFromCash, pnlFromBank, cashToWaveShape, cashAccountClass,
  trialBalanceFromWave, balanceSheetFromWave, trialBalanceFromClickbooks, balanceSheetFromClickbooks,
  glFromWave, glFromClickbooks, glFromCash, glFromBank, sortGl, arAgingFromWave, agingFromDocs,
  list1099, paymentsFromWave, paymentsFromCash, paymentsFromBank, readiness, fiscalYearOf, yearPeriod, rtmLinesFromKtcWave, ktcWaveAccountLabel,
} from '../../../../lib/tax-pack-reports';
import { basisFor, basisWords, cashAdjustFromWave, pnlSourceEvidence } from '../../../../lib/tax-pack-reports';
import {
  isMissing, clickbooks, cashTotals, cashLines, reconciledMonths, archiveReconciliations, bankLines, bankCategories, bankAccounts,
  hubInvoices, hubBills, hubPaidInvoiceNumbers, unlinkedWavePayments, feedStatus, rtmHubCoverage,
} from '../../../../lib/tax-pack-server';
import { REPORTS_USE_VISIBILITY_WINDOW } from '../../../../lib/accountant-access';
import { windowFloorFor, clampFrom } from '../../../../lib/visibility-window-server';
import { monthlyStatementRequest } from '../../../../lib/monthly-bank-statement-server';
import { MAX_STATEMENT_BYTES } from '../../../../lib/monthly-bank-statement';
// Accounting portal (Max 11-12 Dec 2026: one portal for the accountant — P&L by month and vs last year, Cash Flow, the lines behind every
// number, payroll files, the Home summary). Read-only like the rest of this route.
import { TP_PORTAL_ACTIONS, monthColumns, MAX_PNL_MONTHS, pnlColumns, pnlCompare, shiftYear, prevDay, cashFlowClassWave, cashFlowClassByName, cashFlowFromTotals, cashFlowFromBalances, cashOfTotals, bankCashOf, mergeCashFlow, cashFlowUnavailable } from '../../../../lib/tax-pack-reports';
import { DRILL_GROUPS, waveLineMatches, groupAccounts, drillResult, PAYROLL_FILE_KINDS, PAYROLL_BOOKS, PAYROLL_FILER, PAYROLL_GROUP_ORDER, payrollFormGroup, salesByParty, payeeOf, waveGroup } from '../../../../lib/tax-pack-reports';
import { historyFiles, historyFileBytes } from '../../../../lib/tax-pack-server';
import { contentType } from '../../../../lib/ktc-wave-archive';
// Tax portal → Income & expenses (v55.83-AGW): the category table, its lines and where a line can move (portal-income-expenses.js)
import { IE_BOOKS, ieRowsFromWave, ieRowsFromCash, ieRowsFromClickbooks, ieRowsFromBank, mergeIncomeExpenses, ieLinesFromWave, waveBanksByTxn, ieLinesFromCash, ieLinesFromBank, ieLinesOf, ieLinesResult, ieTargetsFromWave, ieTargetsFromCash } from '../../../../lib/portal-income-expenses';
import { NEXTRADE_WAVE_LAST_DAY } from '../../../../lib/tax-pack-reports';
// KTC Internal view (Max 12 Dec 2026): the Tax view / Internal view switch on the Profit & Loss and Income & expenses (tax-pack-reports)
import { rtmLeftWords, internalViewAllowed, INTERNAL_REFUSED, ktcRtmFromWave, ktcRtmFromClickbooks, internalParts, internalSummary, internalSegment, internalBlock } from '../../../../lib/tax-pack-reports';
// KTC Internal view: the lines behind every amount (Codex QA 12 Dec 2026), on Period Stats' rule — KTC's bills paid via RTM (Max 12 Dec 2026)
import { internalPick, internalBillLines, internalIeLines, internalBridgeWords, internalUsd, INTERNAL_SOURCE, INTERNAL_NO_MOVES, INTERNAL_NO_BILLS } from '../../../../lib/tax-pack-reports';
import { ktcBillsViaRtm, rtmProviderPayInputs } from '../../../../lib/tax-pack-server';
// v55.83-AHR (Max 13 Dec 2026: "whatever is on the KTC transactions ... as priority 1") — every KTC Wave read of the Tax pack / Tax portal
// is the tax record with each customer deposit split the way KTC transactions holds it (hub-follow-server; nothing stored, Wave untouched).
import { waveTotalsFollow as waveTotals, waveLinesFollow as waveLines, followNote } from '../../../../lib/hub-follow-server';
import { RTM_PROVIDER_PAYS_UNTIL } from '../../../../lib/rtm-provider-pays'; // v55.83-AHP

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
import { cashSegment, directCash } from '../../../../lib/ktc-cash-server';
import { cashDetails } from '../../../../lib/ktc-cash';

var cashForPart = new WeakMap();
function cashPart(s, cash) {
  var part = { source: s.source, rows: cash.summary };
  cashForPart.set(part, cash);
  return part;
}
var HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' };
var FIRST_DAY = '2000-01-01';
var MAX_GL_ROWS = 25000;
var NOT_INSTALLED_CASH = 'Nextrade Wave history needs one database update first (sql/tax-pack-read.sql — the super admin runs it). Until then the Nextrade months before 1 Jun 2026 are not shown.';
var PAYROLL_REFUSED = 'This report holds payroll amounts. Payroll is shown to the super admin and the accountants only — ask the super admin to also switch on "Tax pack: payroll" for you. Nothing was shown.';

function fail(msg, st) { return NextResponse.json({ ok: false, error: msg }, { status: st || 400, headers: HEADERS }); }
function readError(what, e) { return { fail: isMissing(e) ? what + ' is not installed yet (database update pending).' : what + ' could not be read.', status: 503 }; }
function yearOf(d) { return d.substring(0, 4); }


// Hub bank lines for a company, without private accounts for a person who may not see them
async function loadBank(db, company, from, to, who) {
  var lr = await bankLines(db, company, from, to); if (lr.error) { return lr.capped ? { fail: 'This period holds too many bank lines — choose a shorter period.', status: 422 } : readError('The Hub bank lines', lr.error); }
  var ac = await bankAccounts(db, company); if (ac.error) { return readError('The bank accounts', ac.error); }
  var cats = null;
  if (company !== 'ktc') { var cr = await bankCategories(db, company); if (cr.error) { return readError('The categories', cr.error); } cats = cr.rows; }
  var rows = lr.rows; var left = 0;
  if (!who.privateAll) { rows = rows.filter(function (l) { if (l.account_id && ac.private[l.account_id]) { left++; return false; } return true; }); }
  var fill = null;
  if (company === 'rtm') {
    // Max 8 Dec 2026: use KTC's Wave for what RTM's books are missing — every send from KTC to an RTM account the Hub has no line for
    var cov = await rtmHubCoverage(db); if (cov.error) { return readError('The RTM bank accounts', cov.error); }
    var wl = await waveLines(db, from, to); if (wl.error) { return readError('The KTC Wave archive (KTC’s sends to RTM)', wl.error); }
    if (!wl.complete) { return { fail: 'This period holds too many KTC Wave lines to add KTC’s sends to RTM — choose a shorter period.', status: 422 }; }
    var add = rtmLinesFromKtcWave(wl.rows, cov.firstByMask, lr.rows, cov.maskById);
    if (add.length) {
      var labels = Object.assign({}, ac.labels); var amt = 0; var accts = {};
      add.forEach(function (l) { var mk = l.account_id.substring(8); labels[l.account_id] = ktcWaveAccountLabel(mk); amt += Math.round(l.amount_abs * 100); accts[mk === 'wire' ? 'wire' : '••' + mk] = true; });
      ac = Object.assign({}, ac, { labels: labels }); rows = rows.concat(add);
      fill = { count: add.length, amount_minor: amt, accounts: Object.keys(accts) };
    }
  }
  return { rows: rows, cats: cats, accounts: ac, privateLeftOut: left, fill: fill };
}
function fillNote(out, fill) {
  if (!fill || !out || !out.notes) { return; }
  var t = 'Includes ' + fill.count + ' sends from KTC to RTM (' + (fill.amount_minor / 100).toFixed(2) + ') taken from KTC’s Wave (' + fill.accounts.join(', ') + '). They count as Professional Fee Payment. Verify receipt and any overlap against RTM’s own bank statements.';
  if (out.notes.indexOf(t) < 0) { out.notes.push(t); }
}

function payrollIn(rows, key) { return (rows || []).some(function (r) { return r.payroll === true || PAYROLL_RE.test(String(r[key || 'account'] || '')); }); }

export async function POST(req) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) { return fail('Server key missing.', 500); }
  var who = await taxPackIdentity(req); if (who.error) { return fail(who.error, who.status); }
  var contentType = req.headers?.get('content-type');
  if (contentType && !/^application\/json(?:\s*;|$)/i.test(contentType)) { return fail('Only report settings and verified statement fields are accepted.', 415); }
  if (Number(req.headers?.get('content-length')) > MAX_STATEMENT_BYTES + 8192) { return fail('This Tax pack request is too large.', 413); }
  var body; try { body = await req.json(); } catch (e) { return fail('Valid JSON is required.'); }
  var company = String((body && body.company) || ''); var report = String((body && body.report) || '');
  if (report === 'scope') { var me = await personName(who); return NextResponse.json({ ok: true, report: 'scope', companies: who.companies, payroll: who.payroll === true, super_admin: who.superAdmin === true, insight: who.insight === true, name: me.name, accountant: me.accountant }, { headers: HEADERS }); }
  if (!TP_COMPANIES[company]) { return fail('Choose KTC, Nextrade or RTM.'); }
  if (who.companies.indexOf(company) < 0) { return fail('You are not switched on for ' + TP_COMPANIES[company].short + ' in the Tax pack — the super admin switches each company on ("Tax pack: ' + TP_COMPANIES[company].short + '", ' + TP_COMPANY_PERMS[company] + '). Nothing was shown.', 403); }
  if (report === 'monthly_statements') {
    try {
      var monthly = await monthlyStatementRequest(who, company, body);
      return NextResponse.json(monthly.body, { status: monthly.status, headers: HEADERS });
    } catch (_) {
      return fail('The monthly statement request could not be completed. Reload before retrying.', 503);
    }
  }
  if (!TP_REPORTS[report] && !TP_PORTAL_ACTIONS[report]) { return fail('Unknown report.'); }
  var from = String(body.from || ''); var to = String(body.to || '');
  if (!validDate(from) || !validDate(to) || from > to) { return fail('Choose a valid period.'); }
  // KTC Internal view (Max 12 Dec 2026): asked for with body.internal === true, on the Profit & Loss and Income & expenses only. Anyone
  // internalViewAllowed says no to (not KTC; not the super admin or switched on; an accountant) is refused here, before anything is read.
  if (body.internal === true) {
    if (report !== 'profit_loss' && report !== 'ie_categories' && report !== 'drill' && report !== 'ie_lines') { return fail('The Internal view is on the Profit & Loss and Income & expenses only.'); }
    if (!internalViewAllowed(company, who)) { return fail(INTERNAL_REFUSED, 403); }
  }
  // Visibility window for reports (accountant-access.js): OFF today (GM 5 Dec, until Max decides). When switched on, anyone but the
  // super admin gets report periods that start no earlier than the window, and a period wholly before it is refused.
  if (REPORTS_USE_VISIBILITY_WINDOW === true && !who.superAdmin) {
    var wf = await windowFloorFor(who.db, who.ctx); if (wf.error) { return fail(wf.error, 503); }
    who.historyFloor = wf.floor;
    from = clampFrom(from, wf.floor); if (from > to) { return fail('This period is before the history you may see (from ' + wf.floor + '). Nothing was shown.', 403); }
  }
  var basis = basisFor(company, body.basis);
  var db = who.db; var out = { ok: true, company: company, report: report, from: from, to: to, basis: basisWords(company, basis), basis_key: basis, notes: [], sources: SOURCES, companies: who.companies };
  try {
    if (TP_PORTAL_ACTIONS[report]) { var pr = await buildPortal(db, who, company, report, from, to, out, body); if (pr && pr.fail) { return fail(pr.fail, pr.status || 503); } if (company === 'ktc') { addNote(out, await followNote(db, from, to)); } return NextResponse.json(out, { headers: HEADERS }); }
    var r = await build(db, who, company, report, from, to, out, body.internal === true);
    if (r && r.fail) { return fail(r.fail, r.status || 503); }
    if (company === 'ktc') { addNote(out, await followNote(db, from, to)); } // v55.83-AHR
    return NextResponse.json(out, { headers: HEADERS });
  } catch (e) {
    return fail('The Tax pack could not be read.', 500);
  }
}

async function build(db, who, company, report, from, to, out, internal) {
  var segs = segmentsFor(company, from, to); out.segments = segs;
  var i, s, x;

  if (report === 'profit_loss') {
    var parts = [];
    for (i = 0; i < segs.length; i++) {
      s = segs[i];
      if (directCash(company, out.basis_key, s)) {
        x = await cashSegment(db, who, s, out); if (x.fail) return x;
        parts.push(cashPart(s, x));
        addNote(out, x.note);
        continue;
      }
      if (s.source === 'wave_ktc') { x = await waveTotals(db, s.from, s.to); if (x.error) { return readError('The KTC Wave archive', x.error); }
        var wr = pnlRowsFromWave(x.rows); if (out.basis_key === 'cash') { wr = wr.concat(cashAdjustFromWave(x.rows)); }
        parts.push({ source: s.source, rows: wr }); }
      else if (s.source === 'clickbooks') { x = await clickbooks(db, out.basis_key === 'cash' ? 'profit_loss_cash' : 'profit_loss', s.from, s.to); if (x.error) { return readError('The Hub books (ClickBooks)', x.error); } parts.push({ source: s.source, rows: pnlRowsFromClickbooks(x.data) }); }
      else if (s.source === 'wave_cash') { x = await cashTotals(db, s.from, s.to); if (x.error) { if (isMissing(x.error)) { s.status = 'unavailable'; s.evidence = pnlSourceEvidence(s.source, out.basis_key, null, company); out.notes.push(NOT_INSTALLED_CASH); continue; } return readError('The Nextrade Wave history', x.error); } parts.push({ source: s.source, rows: pnlRowsFromCash(x.rows) }); }
      else if (s.source === 'hub_bank') { x = await loadBank(db, company, s.from, s.to, who); if (x.fail) { return x; } fillNote(out, x.fill); var pb = pnlFromBank(x.rows, x.cats); parts.push({ source: s.source, rows: pb.rows, review: pb.review }); out.private_left_out = (out.private_left_out || 0) + x.privateLeftOut; }
      var evidenceRows = s.source === 'clickbooks' ? x.data.rows : x.rows;
      if (s.source === 'hub_bank' && x.fill) { evidenceRows = evidenceRows.filter(function (row) { return row.source !== 'ktc_wave_to_rtm'; }); }
      s.status = evidenceRows.length ? 'available' : 'empty';
      s.evidence = pnlSourceEvidence(s.source, out.basis_key, evidenceRows, company);
    }
    if (!who.payroll && parts.some(function (p) { return payrollIn(p.rows); })) { return { fail: PAYROLL_REFUSED, status: 403 }; }
    out.data = parts.length ? mergePnl(parts) : null;
    if (parts.length && parts.length < segs.length) { out.notes.push('Partial P&L. The totals include only the sources that could be read.'); }
    if (company === 'ktc') { out.notes.push(out.basis_key === 'cash'
      ? 'Cash reports for 2025 and 2026 count customer payments when received. Card charges and refunds count once. From November 2026 the report uses posted KTC bank and card lines. Review uncategorized items before filing.'
      : 'Accrual basis, for comparison: sales when invoiced, as Wave kept the ledger. KTC files on the cash basis — switch to Cash for the tax numbers.'); }
    if (company === 'ktc' && to > KTC_WAVE_LAST_DAY) {
      // comparison only: what Wave still holds after the cut-over. NEVER added to a total.
      var late = await waveTotals(db, from > KTC_WAVE_LAST_DAY ? from : KTC_HUB_FIRST_DAY, to);
      if (!late.error && late.rows.length) { var lr0 = pnlRowsFromWave(late.rows); if (out.basis_key === 'cash') { lr0 = lr0.concat(cashAdjustFromWave(late.rows)); } var lp = mergePnl([{ source: 'wave_ktc', rows: lr0 }]); out.after_cutover_wave_net_minor = lp.net_minor; }
    }
    // KTC Internal view: the switch is offered only to whom it is allowed; the internal rows only when asked (the POST refused anyone else)
    if (internalViewAllowed(company, who)) { out.internal_allowed = true; }
    if (internal === true && internalViewAllowed(company, who) && out.data) { var iv = await internalView(db, who, from, to, segs, parts, false); if (iv.fail) { return iv; } out.internal = iv.internal; }
    return null;
  }

  if (company === 'ktc' && report !== 'profit_loss' && report !== 'readiness' && report !== 'list_1099') { out.notes.push('The Cash / Accrual switch changes the Profit & Loss. This report shows the books as they were kept (customer and vendor balances included).'); }

  if (report === 'balance_sheet' || report === 'trial_balance') {
    var asOf = to; var src = asOfSource(company, asOf); out.as_of = asOf; out.as_of_source = src;
    if (!src) { out.data = null; out.notes.push(company === 'nextrade' ? 'From 1 Jun 2026 the Hub keeps Nextrade bank lines, not a full ledger, so there is no ' + (report === 'balance_sheet' ? 'balance sheet' : 'trial balance') + ' after 31 May 2026 until opening balances are entered.' : 'The Hub keeps RTM bank lines, not a full ledger, so there is no ' + (report === 'balance_sheet' ? 'balance sheet' : 'trial balance') + ' for RTM until opening balances are entered.'); return null; }
    var ys = yearOf(asOf) + '-01-01';
    if (src === 'clickbooks') {
      x = await clickbooks(db, report, from, asOf); if (x.error) { return readError('The Hub books (ClickBooks)', x.error); }
      var cbRows = (x.data && x.data.rows) || [];
      if (!who.payroll && payrollIn(cbRows, 'name')) { return { fail: PAYROLL_REFUSED, status: 403 }; }
      out.data = report === 'trial_balance' ? trialBalanceFromClickbooks(x.data) : balanceSheetFromClickbooks(x.data);
      out.notes.push('The Hub books start on 1 Nov 2026 with the Wave balances of 31 Oct 2026 brought in as opening balances.');
      return null;
    }
    var all, year;
    if (src === 'wave_ktc') { all = await waveTotals(db, FIRST_DAY, asOf); year = all.error ? all : await waveTotals(db, ys, asOf); if (all.error || year.error) { return readError('The KTC Wave archive', all.error || year.error); } all = all.rows; year = year.rows; }
    else { all = await cashTotals(db, FIRST_DAY, asOf); year = all.error ? all : await cashTotals(db, ys, asOf); if (all.error || year.error) { if (isMissing(all.error || year.error)) { out.data = null; out.notes.push(NOT_INSTALLED_CASH); return null; } return readError('The Nextrade Wave history', all.error || year.error); }
      all = cashToWaveShape(all.rows); year = cashToWaveShape(year.rows); out.guessed = all.filter(function (a) { return a.guessed; }).map(function (a) { return a.account_name; });
      out.notes.push('Nextrade Wave history has no account types, so accounts without a saved type are grouped by their name (marked). Wave history ends 31 May 2026.'); }
    if (!who.payroll && payrollIn(all.map(function (a) { return { account: a.account_name, payroll: a.account_type === 'Payroll Expense' }; }))) { return { fail: PAYROLL_REFUSED, status: 403 }; }
    out.data = report === 'trial_balance' ? trialBalanceFromWave(all, year) : balanceSheetFromWave(all, year);
    if (src === 'wave_ktc') { out.notes.push('Wave’s "Unrealized loss on foreign exchange" is worked out by Wave when it draws a report and is not a ledger line, so it is not here (accountant decision).'); }
    return null;
  }

  if (report === 'general_ledger') {
    var gl = [];
    for (i = 0; i < segs.length; i++) {
      s = segs[i];
      if (s.source === 'wave_ktc') { x = await waveLines(db, s.from, s.to); if (x.error) { return readError('The KTC Wave archive', x.error); } if (!x.complete) { return { fail: 'This period holds too many lines — choose a shorter period.', status: 422 }; } gl = gl.concat(glFromWave(x.rows)); }
      else if (s.source === 'clickbooks') { x = await clickbooks(db, 'general_ledger', s.from, s.to); if (x.error) { return readError('The Hub books (ClickBooks)', x.error); } gl = gl.concat(glFromClickbooks(x.data)); }
      else if (s.source === 'wave_cash') { x = await cashLines(db, s.from, s.to); if (x.error) { if (isMissing(x.error)) { out.notes.push(NOT_INSTALLED_CASH); continue; } return readError('The Nextrade Wave history', x.error); } if (!x.complete) { return { fail: 'This period holds too many lines — choose a shorter period.', status: 422 }; } gl = gl.concat(glFromCash(x.rows)); }
      else if (s.source === 'hub_bank') { x = await loadBank(db, company, s.from, s.to, who); if (x.fail) { return x; } fillNote(out, x.fill); var cats = x.cats; var payKeys = {}; (cats || []).forEach(function (c) { if (c.is_payroll) { payKeys[c.label] = true; } });
        var rowsB = glFromBank(x.rows, cats, x.accounts.labels); rowsB.forEach(function (r) { if (payKeys[r.account]) { r.payroll = true; } }); gl = gl.concat(rowsB); out.private_left_out = (out.private_left_out || 0) + x.privateLeftOut; }
      if (gl.length > MAX_GL_ROWS) { return { fail: 'This period holds more than ' + MAX_GL_ROWS + ' lines — choose a shorter period.', status: 422 }; }
    }
    if (!who.payroll && payrollIn(gl)) { return { fail: PAYROLL_REFUSED, status: 403 }; }
    out.data = { rows: sortGl(gl), count: gl.length };
    return null;
  }

  if (report === 'aging') {
    var at = to; out.as_of = at;
    if (company !== 'ktc') { out.data = { ar: null, ap: null }; out.notes.push(TP_COMPANIES[company].short + ' books are kept on the cash basis (money in and out), so the Hub holds no customer or vendor balances for it.'); return null; }
    if (at <= KTC_WAVE_LAST_DAY) {
      x = await waveLines(db, FIRST_DAY, at); if (x.error) { return readError('The KTC Wave archive', x.error); } if (!x.complete) { return { fail: 'The Wave archive is too large to age in one go.', status: 422 }; }
      out.data = { ar: who.insight === true ? arAgingFromWave(x.rows, at, 'ar') : null, ap: arAgingFromWave(x.rows, at, 'ap'), ar_restricted: who.insight !== true }; // Max 9 Dec — what customers owe needs Managerial accounting insight
      if (!out.data.ap.items.length) { out.notes.push('Wave held no unpaid vendor bills for KTC at this date (KTC bills were paid straight from the bank in Wave).'); }
      out.notes.push('Wave’s export has no due dates, so invoices are aged from the invoice date.');
      return null;
    }
    var hi = await hubInvoices(db, at); if (hi.error) { return readError('The Hub invoices', hi.error); }
    var hb = await hubBills(db, at); if (hb.error) { return readError('The Hub bills', hb.error); }
    out.data = { ar: who.insight === true ? agingFromDocs('ar', 'hub_invoices', hi.docs, hi.pays, at) : null, ap: agingFromDocs('ap', 'hub_bills', hb.docs, hb.pays, at), ar_restricted: who.insight !== true };
    out.notes.push('After 31 Oct 2026 the aging comes from the Hub’s approved invoices and its bills, with every payment recorded in the Hub up to the date.');
    return null;
  }

  if (report === 'list_1099') {
    var y = yearOf(from); out.year = y;
    out.from = y + '-01-01'; out.to = y + '-12-31'; out.basis = 'Payments in USD'; out.basis_key = 'cash';
    if (who.historyFloor && out.from < who.historyFloor) { return { fail: 'The complete calendar year is outside your permitted reporting dates.', status: 403 }; }
    var ysegs = segmentsFor(company, out.from, out.to); out.segments = ysegs;
    if (from !== y + '-01-01' || to !== y + '-12-31') { out.notes.push('A 1099 covers the whole calendar year, so this list always shows all of ' + y + '.'); }
    var pays = []; var loaded = 0;
    for (i = 0; i < ysegs.length; i++) {
      s = ysegs[i];
      if (s.source === 'wave_ktc') { x = await waveLines(db, s.from, s.to); if (x.error) { return readError('The KTC Wave archive', x.error); } pays = pays.concat(paymentsFromWave(x.rows)); }
      else if (s.source === 'clickbooks') { x = await loadBank(db, 'ktc', s.from, s.to, who); if (x.fail) { return x; } pays = pays.concat(paymentsFromBank(x.rows, null, x.accounts.cards, 'hub_bank')); out.private_left_out = (out.private_left_out || 0) + x.privateLeftOut; s.source = 'hub_bank'; s.label = SOURCES.hub_bank; out.notes.push('From 1 Nov 2026 KTC payments are read from the Hub bank lines (money out, not transfers, not payroll).'); }
      else if (s.source === 'wave_cash') { x = await cashLines(db, s.from, s.to); if (x.error) { if (isMissing(x.error)) { s.status = 'unavailable'; s.evidence = 'Source unavailable for this period.'; out.notes.push(NOT_INSTALLED_CASH); continue; } return readError('The Nextrade Wave history', x.error); } pays = pays.concat(paymentsFromCash(x.rows)); }
      else if (s.source === 'hub_bank') { x = await loadBank(db, company, s.from, s.to, who); if (x.fail) { return x; } pays = pays.concat(paymentsFromBank(x.rows, x.cats, x.accounts.cards, 'hub_bank')); out.private_left_out = (out.private_left_out || 0) + x.privateLeftOut; }
      if (x.complete === false) { return { fail: 'This calendar year exceeds the report reader limit. The complete payee list could not be produced.', status: 422 }; }
      loaded++;
    }
    out.data = loaded ? list1099(pays, y, new Date().toISOString().substring(0, 10)) : null;
    if (loaded && loaded < ysegs.length) { out.notes.push('Partial payee list. The amounts and review floor use only the available sources.'); }
    out.notes.push('Payee names come from the bank descriptions — check each one against the vendor’s W-9 before filing. Payroll is never on this list (employees get a W-2).');
    return null;
  }

  if (report === 'readiness') {
    // the tax year of the period's first day (RTM: 1 Nov – 31 Oct; the others: the calendar year)
    var yr = fiscalYearOf(company, from); var yp = yearPeriod(company, yr); var today = new Date().toISOString().substring(0, 10); var yEnd = yp.to < today ? yp.to : today;
    out.year = yr; out.year_from = yp.from; out.year_to = yp.to;
    var coverageFrom = clampFrom(yp.from, who.historyFloor);
    var rsegs = coverageFrom <= yEnd ? segmentsFor(company, coverageFrom, yEnd) : []; out.segments = rsegs;
    var input = { company: company, year: yr, year_from: yp.from, year_to: yp.to, coverageFrom: coverageFrom, today: today, segments: rsegs, monthCounts: {}, uncategorized: [], guessedAccounts: [], payrollMonths: {}, notInstalled: [], privateLeftOut: 0 };
    var count = function (src, ym) { var m = input.monthCounts[src] || (input.monthCounts[src] = {}); m[ym] = (m[ym] || 0) + 1; }
    for (i = 0; i < rsegs.length; i++) {
      s = rsegs[i];
      input.monthCounts[s.source] = {};
      if (directCash(company, 'cash', s)) {
        var cash = await cashSegment(db, who, s, out); if (cash.fail) return cash;
        var missing = cash.rows.filter(function (r) { return r.uncategorized && (who.payroll || !r.payroll); });
        input.uncategorized.push({ source: s.source, count: missing.length, amount_minor: missing.reduce(function (sum, r) { return sum + Math.abs(r.line.debit_minor - r.line.credit_minor); }, 0), words: missing.length + ' uncategorized cash transactions from ' + s.from + ' through ' + s.to + '. Review the categories in Income & expenses and KTC Bank transactions.' });
        cash.rows.forEach(function (r) { var month = r.line.posted_date.substring(0, 7); count(s.source, month); if (r.payroll) input.payrollMonths[month] = true; });
        if (s.source === 'wave_ktc') {
          var checks = await archiveReconciliations(db, s.from, s.to); input.archiveReconciliations = checks.error ? null : checks.rows;
        } else {
          var recon = await reconciledMonths(db, s.from, s.to); input.reconciledMonths = recon.error ? null : recon.months;
          var review = await clickbooks(db, 'readiness', s.from, s.to); if (review.error) input.notInstalled.push('ClickBooks review could not be read.'); else input.clickbooksReadiness = review.data;
        }
        continue;
      }
      if (s.source === 'wave_ktc') {
        var af = clampFrom(s.from, who.historyFloor);
        if (af <= s.to) {
          var ar = await archiveReconciliations(db, af, s.to);
          input.archiveReconciliations = ar.error ? null : ar.rows;
        }
        x = await waveLines(db, s.from, s.to); if (x.error) { return readError('The KTC Wave archive', x.error); }
        if (!x.complete) { return { fail: 'The Wave archive read was incomplete. Readiness cannot be assessed.', status: 422 }; }
        var uc = 0, ua = 0;
        x.rows.forEach(function (l) { var ym = l.posted_date.substring(0, 7); count('wave_ktc', ym);
          if (/^Uncategorized/i.test(l.account_type || '')) { uc++; ua += Math.abs(Number(l.debit_minor || 0) - Number(l.credit_minor || 0)); }
          if (l.account_type === 'Payroll Expense' || (l.account_group === 'Expense' && PAYROLL_RE.test(l.account_name || ''))) { input.payrollMonths[ym] = true; } });
        input.uncategorized.push({ source: 'wave_ktc', count: uc, amount_minor: ua, words: uc + ' Hub imported-history lines (' + (ua / 100).toFixed(2) + ') remain in Uncategorized Income / Expense between ' + s.from + ' and ' + s.to + '. Review Hub categories to correct these same reporting records. No update in Wave is required.' });
      } else if (s.source === 'clickbooks') {
        x = await clickbooks(db, 'general_ledger', s.from, s.to); if (x.error) { return readError('The Hub books (ClickBooks)', x.error); }
        ((x.data && x.data.rows) || []).forEach(function (r) { var ym = String(r.date || '').substring(0, 7); if (ym) { count('clickbooks', ym); if (PAYROLL_RE.test(r.accountName || '')) { input.payrollMonths[ym] = true; } } });
        var rd = await clickbooks(db, 'readiness', s.from, s.to); if (rd.error) { input.notInstalled.push('ClickBooks account review status could not be read.'); } else { input.clickbooksReadiness = rd.data; }
        var rm = await reconciledMonths(db, s.from, s.to); input.reconciledMonths = rm.error ? null : rm.months;
        if (rm.error && isMissing(rm.error)) { input.notInstalled.push('Bank reconciliation status needs one database update first (sql/tax-pack-read.sql).'); }
      } else if (s.source === 'wave_cash') {
        x = await cashLines(db, s.from, s.to);
        if (x.error) { if (isMissing(x.error)) { input.notInstalled.push(NOT_INSTALLED_CASH); input.monthCounts.wave_cash = null; continue; } return readError('The Nextrade Wave history', x.error); }
        if (!x.complete) { return { fail: 'The Wave cash archive read was incomplete. Readiness cannot be assessed.', status: 422 }; }
        var cu = 0, ca = 0; var guessed = {};
        x.rows.forEach(function (l) { var ym = l.posted_date.substring(0, 7); count('wave_cash', ym); var c = cashAccountClass(l.account_name, l.mapped_kind);
          if (c.uncategorized) { cu++; ca += Math.abs(Number(l.debit_minor || 0) - Number(l.credit_minor || 0)); }
          if (c.guessed) { guessed[l.account_name] = true; }
          if (c.group && PAYROLL_RE.test(l.account_name || '')) { input.payrollMonths[ym] = true; } });
        input.uncategorized.push({ source: 'wave_cash', count: cu, amount_minor: ca, words: cu + ' Nextrade Hub imported-history lines (' + (ca / 100).toFixed(2) + ') remain in Uncategorized Income / Expense between ' + s.from + ' and ' + s.to + '. Correct the categories in the Hub, not in Wave.' });
        input.guessedAccounts = Object.keys(guessed).sort();
      } else if (s.source === 'hub_bank') {
        x = await loadBank(db, company, s.from, s.to, who); if (x.fail) { return x; } if (x.fill) { input.ktcFill = x.fill; }
        var catBy = {}; (x.cats || []).forEach(function (c) { catBy[c.key] = c; }); var hu = 0, ha = 0;
        var byAccount = new Map();
        x.rows.forEach(function (l) { var ym = String(l.posted_date || l.date).substring(0, 7); var sender = l.source === 'ktc_wave_to_rtm'; count(sender ? 'ktc_wave_to_rtm' : 'hub_bank', ym); var c = catBy[l.company_category];
          var accountLabel = x.accounts.labels[l.account_id];
          var payrollDetail = (c && c.is_payroll) || x.accounts.payroll[l.account_id] || (c && PAYROLL_RE.test(c.label || ''));
          if (!sender && accountLabel && (who.payroll || !payrollDetail)) {
            if (!byAccount.has(l.account_id)) { byAccount.set(l.account_id, new Set()); }
            byAccount.get(l.account_id).add(ym);
          }
          if (!c && !l.transfer_group_id) { hu++; ha += Math.round(Number(l.amount_abs || 0) * 100); }
          if (c && c.is_payroll) { input.payrollMonths[ym] = true; } });
        input.uncategorized.push({ source: 'hub_bank', count: hu, amount_minor: ha, words: hu + ' Hub bank lines (' + (ha / 100).toFixed(2) + ') are not categorised yet between ' + s.from + ' and ' + s.to + '.' });
        input.privateLeftOut += x.privateLeftOut;
        input.bankActivity = Array.from(byAccount, function (entry) {
          return { label: x.accounts.labels[entry[0]], months: Array.from(entry[1]).sort() };
        });
      }
    }
    if (company === 'ktc') {
      var hp = await hubPaidInvoiceNumbers(db);
      var wl = await waveLines(db, FIRST_DAY, KTC_WAVE_LAST_DAY);
      if (!hp.error && !wl.error && wl.complete) {
        var openWave = arAgingFromWave(wl.rows, KTC_WAVE_LAST_DAY, 'ar').items.filter(function (it) { return it.open_minor > 0 && hp.numbers[String(it.number).trim()]; });
        input.paidHubOpenWave = openWave.map(function (it) { return { number: it.number, customer: it.party, open_minor: it.open_minor }; });
      }
      var up = await unlinkedWavePayments(db, yr + '-01-01', yr + '-12-31'); if (!up.error) { input.unlinkedPayments = up; }
    } else {
      input.reconciledMonths = []; // the Hub records statement reconciliations only for the KTC books
    }
    if (yp.to >= today) { var fs = await feedStatus(db, company, who.privateAll === true, who.payroll); if (fs.error) { input.notInstalled.push('Daily bank feed status could not be verified.'); } else { input.feeds = fs.rows; } }
    out.data = readiness(input);
    out.data.month_counts = input.monthCounts;
    return null;
  }
  return { fail: 'Unknown report.', status: 400 };
}

// =====================================================================================================================================
// ACCOUNTING PORTAL (Max 11-12 Dec 2026: "one fantastic, phenomenal, sharp, professional portal ... comparable or better than QuickBooks
// and Wave Financials"). The portal's own reports and requests. Every one runs AFTER the checks in POST: the verified sign-in, the
// company switch (403 for a company not switched on), the period and the visibility window. Payroll follows the Tax pack rule (super
// admin, accountants, "Tax pack: payroll"); private bank accounts stay out as everywhere here. Read-only: nothing is written.
// =====================================================================================================================================
var MAX_FILE_BYTES = 3200000; // a reply must stay under Vercel's 4.5 MB limit once base64-encoded
var KTC_BASIS_NOTE = { cash: 'Cash reports for 2025 and 2026 count customer payments when received. Card charges and refunds count once. From November 2026 the report uses posted KTC bank and card lines. Review uncategorized items before filing.',
  accrual: 'Accrual basis, for comparison: sales when invoiced, as Wave kept the ledger. KTC files on the cash basis — switch to Cash for the tax numbers.' };
function addNote(out, t) { if (t && out.notes.indexOf(t) < 0) { out.notes.push(t); } }

// the name shown in the portal's top bar, and whether this sign-in is an accountant (no "Back to the Hub" for an accountant)
async function personName(who) {
  var res = { name: '', accountant: !!(who.ctx && who.ctx.role === 'accountant') };
  if (!who.profileId) { return res; }
  try {
    var r = await who.db.from('users').select('name, email').eq('id', who.profileId).limit(1);
    var u = r && !r.error && Array.isArray(r.data) ? r.data[0] : null;
    if (u) { res.name = String(u.name || u.email || '').substring(0, 120); }
  } catch (e) { /* the name is only a label — the portal opens without it */ }
  return res;
}

// The Hub bank lines of the whole range, read once (bank = { from, to }; the first read is kept on it)
async function portalBank(db, who, company, bank, out) {
  if (!bank.loaded) {
    var b = await loadBank(db, company, bank.from, bank.to, who); if (b.fail) { return b; }
    bank.loaded = b; fillNote(out, b.fill); out.private_left_out = (out.private_left_out || 0) + b.privateLeftOut;
  }
  return bank.loaded;
}
function inPeriod(l, from, to) { var d = String(l.posted_date || l.date || ''); return d >= from && d <= to; }

// The P&L parts of a period, read the way the Profit & Loss report reads them (each source for its own dates, no day twice)
async function portalPnlParts(db, who, company, from, to, basis, out, bank) {
  var segs = segmentsFor(company, from, to); var parts = []; var i, s, x, rows;
  for (i = 0; i < segs.length; i++) {
    s = segs[i];
    if (directCash(company, basis, s)) {
      x = await cashSegment(db, who, s, out, bank); if (x.fail) return x;
      parts.push(cashPart(s, x));
      if (from === bank.from && to === bank.to) addNote(out, x.note);
      continue;
    }
    if (s.source === 'wave_ktc') {
      x = await waveTotals(db, s.from, s.to); if (x.error) { return readError('The KTC Wave archive', x.error); }
      rows = pnlRowsFromWave(x.rows); if (basis === 'cash') { rows = rows.concat(cashAdjustFromWave(x.rows)); }
      parts.push({ source: s.source, rows: rows });
    } else if (s.source === 'clickbooks') {
      x = await clickbooks(db, basis === 'cash' ? 'profit_loss_cash' : 'profit_loss', s.from, s.to); if (x.error) { return readError('The Hub books (ClickBooks)', x.error); }
      parts.push({ source: s.source, rows: pnlRowsFromClickbooks(x.data) });
    } else if (s.source === 'wave_cash') {
      x = await cashTotals(db, s.from, s.to);
      if (x.error) { if (isMissing(x.error)) { addNote(out, NOT_INSTALLED_CASH); continue; } return readError('The Nextrade Wave history', x.error); }
      parts.push({ source: s.source, rows: pnlRowsFromCash(x.rows) });
    } else if (s.source === 'hub_bank') {
      var b = await portalBank(db, who, company, bank, out); if (b.fail) { return b; }
      var pb = pnlFromBank(b.rows.filter(function (l) { return inPeriod(l, s.from, s.to); }), b.cats); parts.push({ source: s.source, rows: pb.rows, review: pb.review });
    }
  }
  if (!who.payroll && parts.some(function (p) { return payrollIn(p.rows); })) { return { fail: PAYROLL_REFUSED, status: 403 }; }
  return { parts: parts, segs: segs };
}

// ---------- Tax portal → Income & expenses (v55.83-AGW; Max 12 Dec 2026, with the Transaction history screenshot: "We have all of the
// breakdowns of the income, the expenses. We can change it right in there. I need to see also the transactions themselves if I need to.")
// The category table is read from the same books, for the same dates, as the Profit & Loss (portalPnlParts above), so its totals are the
// P&L's. Read-only here: a line is moved through /api/accounting/accountant (archive_move / set_category), which checks "Change categories".
async function portalIeParts(db, who, company, from, to, basis, out) {
  var segs = segmentsFor(company, from, to); var parts = []; var bank = { from: from, to: to }; var i, s, x;
  for (i = 0; i < segs.length; i++) {
    s = segs[i];
    if (directCash(company, basis, s)) {
      x = await cashSegment(db, who, s, out, bank); if (x.fail) return x;
      parts.push(cashPart(s, x));
      if (from === bank.from && to === bank.to) addNote(out, x.note);
      continue;
    }
    if (s.source === 'wave_ktc') {
      x = await waveTotals(db, s.from, s.to); if (x.error) { return readError('The KTC Wave archive', x.error); }
      parts.push({ source: s.source, rows: ieRowsFromWave(x.rows, basis) });
    } else if (s.source === 'clickbooks') {
      x = await clickbooks(db, basis === 'cash' ? 'profit_loss_cash' : 'profit_loss', s.from, s.to); if (x.error) { return readError('The Hub books (ClickBooks)', x.error); }
      parts.push({ source: s.source, rows: ieRowsFromClickbooks(x.data) });
      addNote(out, 'KTC from 1 Nov 2026 is the Hub books: their amounts are here; a line’s category is changed in Banking → Bank transactions.');
    } else if (s.source === 'wave_cash') {
      x = await cashTotals(db, s.from, s.to);
      if (x.error) { if (isMissing(x.error)) { addNote(out, NOT_INSTALLED_CASH); continue; } return readError('The Nextrade Wave history', x.error); }
      parts.push({ source: s.source, rows: ieRowsFromCash(x.rows) });
    } else if (s.source === 'hub_bank') {
      var b = await portalBank(db, who, company, bank, out); if (b.fail) { return b; }
      var pb = ieRowsFromBank(b.rows.filter(function (l) { return inPeriod(l, s.from, s.to); }), b.cats); parts.push({ source: s.source, rows: pb.rows, review: pb.review });
    }
  }
  if (!who.payroll && parts.some(function (p) { return payrollIn(p.rows); })) { return { fail: PAYROLL_REFUSED, status: 403 }; }
  return { parts: parts, segs: segs };
}
async function portalIeCategories(db, who, company, from, to, out, body) {
  var pp = await portalIeParts(db, who, company, from, to, out.basis_key, out); if (pp.fail) { return pp; }
  out.segments = pp.segs; out.data = mergeIncomeExpenses(pp.parts);
  if (company === 'ktc') { addNote(out, KTC_BASIS_NOTE[out.basis_key]); }
  // KTC Internal view (internalView below): the switch only for whom it is allowed; the internal rows only when asked
  if (internalViewAllowed(company, who)) { out.internal_allowed = true; }
  if (body && body.internal === true && internalViewAllowed(company, who)) { var iv = await internalView(db, who, from, to, pp.segs, pp.parts, true); if (iv.fail) { return iv; } out.internal = iv.internal; }
  return null;
}
// ---------- KTC Internal view (Max 12 Dec 2026: "there still has to be that button that we can show with the internal P&L, which shows me the
// breakdown"; and the rule: "keep the same logic that we had before" — the breakdown of what RTM paid for KTC is subtracted from the
// professional fees KTC sent RTM, anything in excess stays professional fees). Asked for only with body.internal === true, and the POST refuses
// anyone internalViewAllowed says no to BEFORE anything is read. Read-only. The sends: KTC's Wave lines (to 31 Oct 2026) and the Hub books'
// ledger (from 1 Nov 2026) of KTC's own period. The breakdown: KTC's bills marked "Paid via RTM" (tax-pack-server ktcBillsViaRtm), through
// Period Stats' own calculation (paid-through-blocks, via tax-pack-reports internalBlock). RTM's own bank lines are never read for it.
async function ktcRtmMoved(db, segs, parts) {
  var moved = {}; var raw = {}; var i, s, x;
  for (i = 0; i < segs.length; i++) {
    s = segs[i];
    var part = parts.find(function (p) { return p.source === s.source; });
    var projected = cashForPart.get(part);
    if (projected) {
      if (s.source === 'wave_ktc') {
        raw.wave_ktc = projected.archive;
        moved.wave_ktc = ktcRtmFromWave(projected.archive);
      } else {
        raw.clickbooks = { rows: projected.rows.map(function (r) {
          return { date: r.line.posted_date, accountName: r.account, description: r.line.description,
            debitCents: r.line.debit_minor, creditCents: r.line.credit_minor, cashLine: r.line };
        }) };
        moved.clickbooks = ktcRtmFromClickbooks(raw.clickbooks, part.rows);
      }
      continue;
    }
    if (s.source === 'wave_ktc') {
      x = await waveLines(db, s.from, s.to); if (x.error) { return readError('The KTC Wave archive (KTC’s sends to RTM)', x.error); }
      if (!x.complete) { return { fail: 'This period holds too many KTC Wave lines for the Internal view — choose a shorter period.', status: 422 }; }
      moved.wave_ktc = ktcRtmFromWave(x.rows); raw.wave_ktc = x.rows;
    } else if (s.source === 'clickbooks') {
      x = await clickbooks(db, 'general_ledger', s.from, s.to); if (x.error) { return readError('The Hub books (ClickBooks)', x.error); }
      var cb = (parts || []).filter(function (p) { return p.source === 'clickbooks'; })[0];
      moved.clickbooks = ktcRtmFromClickbooks(x.data, cb ? cb.rows : []); raw.clickbooks = x.data;
    }
  }
  return { moved: moved, raw: raw };
}
// the sends that moved + KTC's bills paid via RTM → Period Stats' block and the Internal view parts. Never shown if it does not add up.
async function internalBreakdown(db, from, to, segs, parts) {
  var mv = await ktcRtmMoved(db, segs, parts); if (mv.fail) { return mv; }
  var vb = await ktcBillsViaRtm(db, from, to); if (vb.error) { return readError(vb.what || 'KTC’s bills paid via RTM', vb.error); }
  // v55.83-AHP — RTM's own payments before 1 June 2026, in KTC's own account names (Max 13 Dec 2026); bills linked to RTM win
  var rp = from < RTM_PROVIDER_PAYS_UNTIL ? await rtmProviderPayInputs(db, 'ktc', null, from, to) : { pays: [], left: null }; if (rp.error) { return readError(rp.what || 'RTM’s own payments', rp.error); }
  var block = internalBlock({ moved: mv.moved, parties: vb.parties, pays: vb.pays, billById: vb.billById, historicalPayerByPayment: vb.historicalPayerByPayment, cats: vb.cats, from: from, to: to, providerPays: rp.pays });
  var ip = internalParts(parts, mv.moved, block);
  if (ip.sent_minor !== ip.covered_minor + ip.remainder_minor) { return { fail: 'The Internal view did not add up for these dates, so it is not shown. Nothing was changed.', status: 500 }; }
  return { mv: mv, vb: vb, block: block, ip: ip, rp: rp };
}
function viaRows(ip) { var p = ip.parts.filter(function (x) { return x.source === INTERNAL_SOURCE; })[0]; return p ? p.rows : []; }
// parts: the Tax view parts of the period; ie: Income & expenses rows (lines, debits, credits) instead of P&L rows → { internal } | { fail }
async function internalView(db, who, from, to, segs, parts, ie) {
  var br = await internalBreakdown(db, from, to, segs, parts); if (br.fail) { return br; }
  if (!who.payroll && payrollIn(viaRows(br.ip))) { return { fail: PAYROLL_REFUSED, status: 403 }; }
  var sm = internalSummary(br.mv.moved, br.ip); if (br.vb.note) { sm.notes.push(br.vb.note); }
  if (br.rp && br.rp.left) { var rpw = rtmLeftWords(br.rp.left); if (rpw) { sm.notes.push(rpw); } } // v55.83-AHP
  var data = ie ? mergeIncomeExpenses(br.ip.parts) : mergePnl(br.ip.parts);
  data.remainder_accounts = br.ip.remainder.map(function (r) { return r.account; }); // the RTM Professional Fees line(s): the screens tag them
  return { internal: { data: data, summary: sm.summary, notes: sm.notes, segment: internalSegment(from, to) } };
}
// ---------- KTC Internal view: the lines behind every amount (Codex QA 12 Dec 2026; Max: every grouping clicks through to its records) ----------
// Asked with body.internal === true on drill (Profit & Loss) or ie_lines (Income & expenses); the POST already refused anyone
// internalViewAllowed says no to. A KTC account opens its lines less the sends to RTM that moved out of it; a bill category opens KTC's bills
// paid via RTM (date, vendor, bill number, amount; on Income & expenses their documents); RTM's Professional Fees line opens KTC's sends with
// the bills taken off (so its lines add up to it); a total opens all of them. Read-only: nothing moves here.
function wavePayrollLine(l) { return l.account_type === 'Payroll Expense' || PAYROLL_RE.test(String(l.account_name || '') + ' ' + String(l.other_accounts || '')); }
async function internalLines(db, who, company, from, to, out, ie) {
  var pp = ie ? await portalIeParts(db, who, company, from, to, out.basis_key, out) : await portalPnlParts(db, who, company, from, to, out.basis_key, out, { from: from, to: to });
  if (pp.fail) { return pp; }
  var br = await internalBreakdown(db, from, to, pp.segs, pp.parts); if (br.fail) { return br; }
  return { segs: pp.segs, parts: pp.parts, mv: br.mv, vb: br.vb, block: br.block, ip: br.ip };
}
// a send to RTM listed under RTM's Professional Fees line (where it is in the Internal view), saying where KTC booked it
function asSend(r, label) { return Object.assign({}, r, { account: label, description: (r.description ? r.description + ' — ' : '') + 'booked in KTC’s ' + r.account }); }
// the plain notes of an Internal view lines answer
function internalLinesNotes(out, b, pick, movedN, movedMinor, billRows) {
  if (movedN) { addNote(out, movedN + ' line' + (movedN === 1 ? '' : 's') + ' KTC booked here for money sent to RTM (' + internalUsd(movedMinor) + ') ' + (movedN === 1 ? 'is' : 'are') + ' not listed: in the Internal view ' + (movedN === 1 ? 'it is' : 'they are') + ' KTC’s bills paid via RTM and RTM’s Professional Fees line.'); }
  if (billRows) { addNote(out, 'Bills paid via RTM: KTC bills marked “Paid via RTM”, each on the day RTM paid it.'); }
  if (pick.remainder) { addNote(out, '“' + pick.label + '” lists KTC’s sends to RTM in these dates with each bill paid via RTM taken off as a minus line. ' + internalBridgeWords(internalSummary(b.mv.moved, b.ip).summary)); }
  if (pick.remainder && !b.ip.bills) { addNote(out, INTERNAL_NO_BILLS); }
  if ((billRows || pick.remainder) && b.ip.truncated) { addNote(out, 'Only the first 300 bill payments via RTM are listed; the amounts count all of them.'); }
  if ((billRows || pick.remainder) && b.vb.note) { addNote(out, b.vb.note); }
}
async function portalDrillInternal(db, who, company, from, to, out, body) {
  var account = typeof body.account === 'string' ? body.account.substring(0, 300) : ''; var group = String(body.group || ''); var only = String(body.source || '');
  if (!account && !DRILL_GROUPS[group]) { return { fail: 'Choose an amount to open.', status: 400 }; }
  if (only && !SOURCES[only]) { return { fail: 'Unknown source.', status: 400 }; }
  if (body.kind === 'balance') { return { fail: 'The Internal view has no balances — open them in the Tax view.', status: 400 }; }
  if (!who.payroll && account && PAYROLL_RE.test(account)) { return { fail: PAYROLL_REFUSED, status: 403 }; }
  var b = await internalLines(db, who, company, from, to, out, false); if (b.fail) { return b; }
  if (!who.payroll && payrollIn(viaRows(b.ip))) { return { fail: PAYROLL_REFUSED, status: 403 }; }
  var pick = internalPick(account, group, only, b.ip); var names = group ? groupAccounts(b.parts, group) : null;
  var rows = []; var leftOut = 0; var movedN = 0; var movedMinor = 0; var i, s, mvLines, accs;
  for (i = 0; i < b.segs.length; i++) {
    s = b.segs[i]; mvLines = (b.mv.moved[s.source] && b.mv.moved[s.source].lines) || []; accs = names ? (names[s.source] || {}) : null;
    var mine = pick.ktc && (!only || only === s.source);
    var projected = cashForPart.get(b.parts.find(function (p) { return p.source === s.source; }));
    if (projected) {
      var moved = new Set(mvLines.map(function (line) { return line.cashLine || line; }));
      var detail = cashDetails(projected, s.source, function (r) {
        if (moved.has(r.line)) {
          if (mine && (account ? r.account === account : !!accs[r.account])) { movedN++; movedMinor += n0(r.line.debit_minor) - n0(r.line.credit_minor); }
          return pick.remainder;
        }
        return mine && (account ? r.account === account : !!accs[r.account]);
      }, who);
      leftOut += detail.leftOut;
      rows = rows.concat(detail.rows.map(function (r) { return pick.remainder ? asSend(r, pick.label) : r; }));
      continue;
    }
    if (s.source === 'wave_ktc') {
      if (mine) {
        rows = rows.concat(glFromWave((b.mv.raw.wave_ktc || []).filter(function (l) {
          if (!waveLineMatches(l, account, accs)) { return false; }
          if (mvLines.indexOf(l) >= 0) { movedN++; movedMinor += n0(l.debit_minor) - n0(l.credit_minor); return false; }
          if (!who.payroll && wavePayrollLine(l)) { leftOut++; return false; }
          return true;
        })));
      }
      if (pick.remainder) { glFromWave(mvLines).forEach(function (r) { rows.push(asSend(r, pick.label)); }); }
    } else if (s.source === 'clickbooks') {
      if (mine) {
        rows = rows.concat(glFromClickbooks({ rows: (((b.mv.raw.clickbooks || {}).rows) || []).filter(function (r) {
          if (account ? r.accountName !== account : !accs[r.accountName]) { return false; }
          if (mvLines.indexOf(r) >= 0) { movedN++; movedMinor += n0(r.debitCents) - n0(r.creditCents); return false; }
          if (!who.payroll && PAYROLL_RE.test(r.accountName || '')) { leftOut++; return false; }
          return true;
        }) }));
        if (out.basis_key === 'cash') { addNote(out, 'The Hub books list each line as it was posted; on the cash basis an invoice or bill counts when it is paid, so these lines can differ from the cash amount.'); }
      }
      if (pick.remainder) { glFromClickbooks({ rows: mvLines }).forEach(function (r) { rows.push(asSend(r, pick.label)); }); }
    }
  }
  var bills = pick.bills ? internalBillLines(b.block, b.ip, pick.keys) : [];
  rows = rows.concat(bills).concat(pick.remainder ? internalBillLines(b.block, b.ip, true, pick.label) : []);
  internalLinesNotes(out, b, pick, movedN, movedMinor, bills.length);
  out.segments = b.segs.concat(pick.bills || pick.remainder ? [internalSegment(from, to)] : []);
  out.data = drillResult(rows);
  out.data.account = account || null; out.data.group = group || null; out.data.source = only || null; out.data.kind = 'period'; out.data.side = null;
  out.data.payroll_left_out = leftOut; out.data.show_account = true; out.data.internal = true;
  return null;
}
async function portalIeLinesInternal(db, who, company, from, to, out, body) {
  var account = typeof body.account === 'string' ? body.account.substring(0, 300) : '';
  if (!account) { return { fail: 'Choose a category to open.', status: 400 }; }
  if (!who.payroll && PAYROLL_RE.test(account)) { return { fail: PAYROLL_REFUSED, status: 403 }; }
  var b = await internalLines(db, who, company, from, to, out, true); if (b.fail) { return b; }
  if (!who.payroll && payrollIn(viaRows(b.ip))) { return { fail: PAYROLL_REFUSED, status: 403 }; }
  var pick = internalPick(account, '', '', b.ip);
  var rows = []; var leftOut = 0; var movedN = 0; var movedMinor = 0; var i, s, mvLines;
  function cbLine(r) { return Object.assign({}, r, { doc: null, no_doc: 'KTC’s Hub books (from 1 Nov 2026): open this line’s bill or invoice in Purchases or Sales.' }); }
  for (i = 0; i < b.segs.length; i++) {
    s = b.segs[i]; mvLines = (b.mv.moved[s.source] && b.mv.moved[s.source].lines) || [];
    var projected = cashForPart.get(b.parts.find(function (p) { return p.source === s.source; }));
    if (projected) {
      var moved = new Set(mvLines.map(function (line) { return line.cashLine || line; }));
      var detail = cashDetails(projected, s.source, function (r) {
        if (moved.has(r.line)) {
          if (pick.ktc && r.account === account) { movedN++; movedMinor += n0(r.line.debit_minor) - n0(r.line.credit_minor); }
          return pick.remainder;
        }
        return pick.ktc && r.account === account;
      }, who);
      leftOut += detail.leftOut;
      rows = rows.concat(detail.rows.map(function (r) { return pick.remainder ? asSend(r, pick.label) : r; }));
      continue;
    }
    if (s.source === 'wave_ktc') {
      if (pick.ktc) {
        rows = rows.concat(ieLinesFromWave((b.mv.raw.wave_ktc || []).filter(function (l) {
          if (l.account_name !== account) { return false; }
          if (mvLines.indexOf(l) >= 0) { movedN++; movedMinor += n0(l.debit_minor) - n0(l.credit_minor); return false; }
          if (!who.payroll && wavePayrollLine(l)) { leftOut++; return false; }
          return true;
        }), waveBanksByTxn(b.mv.raw.wave_ktc)));
      }
      if (pick.remainder) { ieLinesFromWave(mvLines, waveBanksByTxn(b.mv.raw.wave_ktc)).forEach(function (l) { rows.push(asSend(l, pick.label)); }); }
    } else if (s.source === 'clickbooks') {
      if (pick.ktc) {
        glFromClickbooks({ rows: (((b.mv.raw.clickbooks || {}).rows) || []).filter(function (r) {
          if (r.accountName !== account) { return false; }
          if (mvLines.indexOf(r) >= 0) { movedN++; movedMinor += n0(r.debitCents) - n0(r.creditCents); return false; }
          if (!who.payroll && PAYROLL_RE.test(r.accountName || '')) { leftOut++; return false; }
          return true;
        }) }).forEach(function (r) { rows.push(cbLine(r)); });
      }
      if (pick.remainder) { glFromClickbooks({ rows: mvLines }).forEach(function (r) { rows.push(cbLine(asSend(r, pick.label))); }); }
    }
  }
  var bills = pick.bills ? internalBillLines(b.block, b.ip, pick.keys) : [];
  // the bills: their documents are looked up by bill number and vendor (as AHB's KTC Wave lines are); never a move or a rule
  rows = rows.map(function (l) { return Object.assign({}, l, { move: null, no_move: INTERNAL_NO_MOVES, rule: null }); })
    .concat(internalIeLines(bills)).concat(internalIeLines(pick.remainder ? internalBillLines(b.block, b.ip, true, pick.label) : []));
  internalLinesNotes(out, b, pick, movedN, movedMinor, bills.length);
  addNote(out, INTERNAL_NO_MOVES);
  out.segments = b.segs.concat(pick.bills || pick.remainder ? [internalSegment(from, to)] : []);
  out.data = ieLinesResult(rows); out.data.account = account; out.data.review = false; out.data.source = null; out.data.payroll_left_out = leftOut; out.data.internal = true;
  return null;
}
function n0(v) { var x = Number(v); return isFinite(x) ? x : 0; }
// the lines of ONE category (body.account = its name; body.source = one book, optional) — or body.review: the bank lines with no category
async function portalIeLines(db, who, company, from, to, out, body) {
  var account = typeof body.account === 'string' ? body.account.substring(0, 300) : ''; var review = body.review === true; var only = String(body.source || '');
  if (!account && !review) { return { fail: 'Choose a category to open.', status: 400 }; }
  if (only && !IE_BOOKS[only]) { return { fail: 'Unknown book.', status: 400 }; }
  if (!who.payroll && account && PAYROLL_RE.test(account)) { return { fail: PAYROLL_REFUSED, status: 403 }; }
  var segs = segmentsFor(company, from, to);
  if (only) { segs = segs.filter(function (x) { return x.source === only; }); }
  if (review) { segs = segs.filter(function (x) { return x.source === 'hub_bank' || directCash(company, out.basis_key, x); }); }
  var rows = []; var leftOut = 0; var i, s, x;
  function payrollWave(l) { return l.account_type === 'Payroll Expense' || PAYROLL_RE.test(String(l.account_name || '') + ' ' + String(l.other_accounts || '')); }
  for (i = 0; i < segs.length; i++) {
    s = segs[i];
    if (directCash(company, out.basis_key, s)) {
      x = await cashSegment(db, who, s, out); if (x.fail) return x;
      var detail = cashDetails(x, s.source, function (r) { return review ? !!r.uncategorized : r.account === account; }, who);
      rows = rows.concat(detail.rows); leftOut += detail.leftOut;
      continue;
    }
    if (s.source === 'wave_ktc') {
      x = await waveLines(db, s.from, s.to); if (x.error) { return readError('The KTC Wave archive', x.error); }
      if (!x.complete) { return { fail: 'This period holds too many lines — choose a shorter period.', status: 422 }; }
      rows = rows.concat(ieLinesFromWave(x.rows.filter(function (l) { if (l.account_name !== account) { return false; } if (!who.payroll && payrollWave(l)) { leftOut++; return false; } return true; }), waveBanksByTxn(x.rows)));
    } else if (s.source === 'clickbooks') {
      x = await clickbooks(db, 'general_ledger', s.from, s.to); if (x.error) { return readError('The Hub books (ClickBooks)', x.error); }
      glFromClickbooks(x.data).forEach(function (r) {
        if (r.account !== account) { return; } if (!who.payroll && PAYROLL_RE.test(r.account || '')) { leftOut++; return; }
        rows.push(Object.assign({}, r, { move: null, no_move: 'KTC’s Hub books (from 1 Nov 2026): change this line’s category in Banking → Bank transactions.', doc: null, no_doc: 'KTC’s Hub books (from 1 Nov 2026): open this line’s bill or invoice in Purchases or Sales.', rule: null }));
      });
      if (out.basis_key === 'cash') { addNote(out, 'The Hub books list each line as it was posted; on the cash basis an invoice or bill counts when it is paid, so these lines can differ from the cash amount.'); }
    } else if (s.source === 'wave_cash') {
      x = await cashLines(db, s.from, s.to);
      if (x.error) { if (isMissing(x.error)) { addNote(out, NOT_INSTALLED_CASH); continue; } return readError('The Nextrade Wave history', x.error); }
      if (!x.complete) { return { fail: 'This period holds too many lines — choose a shorter period.', status: 422 }; }
      rows = rows.concat(ieLinesFromCash(x.rows.filter(function (l) { if (l.account_name !== account) { return false; } if (!who.payroll && PAYROLL_RE.test(l.account_name || '')) { leftOut++; return false; } return true; })));
    } else if (s.source === 'hub_bank') {
      var bk = await loadBank(db, company, s.from, s.to, who); if (bk.fail) { return bk; } fillNote(out, bk.fill); out.private_left_out = (out.private_left_out || 0) + bk.privateLeftOut;
      var payCats = {}; (bk.cats || []).forEach(function (c) { if (c.is_payroll) { payCats[c.label] = true; } });
      if (!who.payroll && account && payCats[account]) { return { fail: PAYROLL_REFUSED, status: 403 }; }
      rows = rows.concat(ieLinesOf(ieLinesFromBank(bk.rows, bk.cats, bk.accounts.labels, bk.accounts.private), account, review).filter(function (l) { if (!who.payroll && payCats[l.account]) { leftOut++; return false; } return true; }));
    }
  }
  out.segments = segs;
  out.data = ieLinesResult(rows); out.data.account = account || null; out.data.review = review; out.data.source = only || null; out.data.payroll_left_out = leftOut;
  return null;
}
// where a line of an ARCHIVED book can move to (Hub bank lines use the company's categories from the accountant route)
async function portalIeTargets(db, who, company, out, body) {
  var book = String(body.book || ''); var mayPay = who.superAdmin === true; var x;
  if (book === 'wave_ktc' && company === 'ktc') {
    x = await waveTotals(db, FIRST_DAY, KTC_WAVE_LAST_DAY); if (x.error) { return readError('The KTC Wave archive', x.error); }
    out.data = { book: book, targets: ieTargetsFromWave(x.rows, mayPay) }; return null;
  }
  if (book === 'wave_cash' && company === 'nextrade') {
    x = await cashTotals(db, FIRST_DAY, NEXTRADE_WAVE_LAST_DAY); if (x.error) { return readError('The Nextrade Wave history', x.error); }
    out.data = { book: book, targets: ieTargetsFromCash(x.rows, mayPay) }; return null;
  }
  return { fail: 'This book’s lines are not moved here.', status: 400 };
}

async function buildPortal(db, who, company, report, from, to, out, body) {
  var i, s, x;
  if (report === 'pnl_months') {
    var cols = monthColumns(from, to);
    if (cols.length > MAX_PNL_MONTHS) { return { fail: 'Choose ' + MAX_PNL_MONTHS + ' months or fewer for the by-month view.', status: 422 }; }
    var bank = { from: from, to: to };
    for (i = 0; i < cols.length; i++) { var pm = await portalPnlParts(db, who, company, cols[i].from, cols[i].to, out.basis_key, out, bank); if (pm.fail) { return pm; } cols[i].pnl = mergePnl(pm.parts); }
    out.segments = segmentsFor(company, from, to);
    out.data = pnlColumns(cols);
    if (company === 'ktc') { addNote(out, KTC_BASIS_NOTE[out.basis_key]); }
    return null;
  }
  if (report === 'pnl_compare') {
    var pf = shiftYear(from, -1); var pt = shiftYear(to, -1);
    if (who.historyFloor) { if (pt < who.historyFloor) { return { fail: 'The same period last year is before the history you may see (from ' + who.historyFloor + '). Nothing was shown.', status: 403 }; } pf = clampFrom(pf, who.historyFloor); }
    var cur = await portalPnlParts(db, who, company, from, to, out.basis_key, out, { from: from, to: to }); if (cur.fail) { return cur; }
    var prv = await portalPnlParts(db, who, company, pf, pt, out.basis_key, out, { from: pf, to: pt }); if (prv.fail) { return prv; }
    out.segments = cur.segs; out.prior = { from: pf, to: pt, segments: prv.segs };
    out.data = pnlCompare({ key: 'current', label: from + ' to ' + to, from: from, to: to, pnl: mergePnl(cur.parts) }, { key: 'prior', label: pf + ' to ' + pt, from: pf, to: pt, pnl: mergePnl(prv.parts) });
    if (company === 'ktc') { addNote(out, KTC_BASIS_NOTE[out.basis_key]); }
    if (company === 'rtm') { addNote(out, 'RTM’s bank lines in the Hub start in late 2024 and RTM’s own Wave books end 29 Dec 2023, so last year’s column can be incomplete for RTM. Check it against RTM’s bank statements.'); }
    if (company === 'nextrade' && pt >= '2026-06-01') { addNote(out, 'Nextrade’s books change at 1 Jun 2026 (Wave history before, Hub bank lines after), so the two columns can come from different books. Each column says where its numbers come from.'); }
    return null;
  }
  if (report === 'cash_flow') { return portalCashFlow(db, who, company, from, to, out); }
  if (report === 'ie_categories') { return portalIeCategories(db, who, company, from, to, out, body || {}); }
  if (report === 'ie_lines') { return body && body.internal === true ? portalIeLinesInternal(db, who, company, from, to, out, body) : portalIeLines(db, who, company, from, to, out, body || {}); }
  if (report === 'ie_targets') { return portalIeTargets(db, who, company, out, body || {}); }
  if (report === 'drill') { return body && body.internal === true ? portalDrillInternal(db, who, company, from, to, out, body) : portalDrill(db, who, company, from, to, out, body || {}); }
  if (report === 'home') { return portalHome(db, who, company, from, to, out); }
  if (report === 'sales_by_customer') { return portalSales(db, who, company, from, to, out); }
  if (report === 'payroll' || report === 'payroll_file') { return portalPayroll(db, who, company, report, out, body || {}); }
  return { fail: 'Unknown report.', status: 400 };
}

// Cash Flow Statement: the change in every balance-sheet account (indirect method). KTC: Wave to 31 Oct 2026 (its per-account totals
// of the period ARE the changes), the Hub books from 1 Nov 2026 (two balance sheets). Nextrade: Wave history to 31 May 2026. The Hub
// bank lines (Nextrade from 1 Jun 2026, RTM) have no balance sheet: said plainly, never guessed.
async function portalCashFlow(db, who, company, from, to, out) {
  var segs = segmentsFor(company, from, to); out.segments = segs; var parts = []; var i, s, t, b;
  var bankSegs = segs.filter(function (x) { return x.source === 'hub_bank'; });
  if (bankSegs.length) { out.cash_flow_unavailable = { from: bankSegs[0].from, to: bankSegs[bankSegs.length - 1].to }; addNote(out, cashFlowUnavailable(company, bankSegs[0].from, bankSegs[bankSegs.length - 1].to)); }
  for (i = 0; i < segs.length; i++) {
    s = segs[i];
    if (s.source === 'wave_ktc') {
      t = await waveTotals(db, s.from, s.to); if (t.error) { return readError('The KTC Wave archive', t.error); }
      b = await waveTotals(db, FIRST_DAY, prevDay(s.from)); if (b.error) { return readError('The KTC Wave archive', b.error); }
      if (!who.payroll && payrollIn(t.rows.map(function (a) { return { account: a.account_name, payroll: a.account_type === 'Payroll Expense' || a.account_type === 'Due For Payroll' }; }))) { return { fail: PAYROLL_REFUSED, status: 403 }; }
      var fw = cashFlowFromTotals(t.rows, cashFlowClassWave); var bw = cashOfTotals(b.rows, cashFlowClassWave);
      parts.push({ source: s.source, from: s.from, to: s.to, flow: fw, begin_cash_minor: bw, end_cash_minor: bw + fw.cash_change_minor });
    } else if (s.source === 'wave_cash') {
      t = await cashTotals(db, s.from, s.to);
      if (t.error) { if (isMissing(t.error)) { addNote(out, NOT_INSTALLED_CASH); continue; } return readError('The Nextrade Wave history', t.error); }
      b = await cashTotals(db, FIRST_DAY, prevDay(s.from)); if (b.error) { return readError('The Nextrade Wave history', b.error); }
      var shape = cashToWaveShape(t.rows); var shape0 = cashToWaveShape(b.rows);
      if (!who.payroll && payrollIn(shape.map(function (a) { return { account: a.account_name }; }))) { return { fail: PAYROLL_REFUSED, status: 403 }; }
      var byName = function (a) { return cashFlowClassByName(a.account_name, a.account_group); };
      var fc = cashFlowFromTotals(shape, byName); var bc = cashOfTotals(shape0, byName);
      parts.push({ source: s.source, from: s.from, to: s.to, flow: fc, begin_cash_minor: bc, end_cash_minor: bc + fc.cash_change_minor });
    } else if (s.source === 'clickbooks') {
      var day0 = prevDay(s.from);
      var b0 = await clickbooks(db, 'balance_sheet', day0, day0); if (b0.error) { return readError('The Hub books (ClickBooks)', b0.error); }
      var b1 = await clickbooks(db, 'balance_sheet', s.from, s.to); if (b1.error) { return readError('The Hub books (ClickBooks)', b1.error); }
      var pl = await clickbooks(db, 'profit_loss', s.from, s.to); if (pl.error) { return readError('The Hub books (ClickBooks)', pl.error); }
      var plRows = pnlRowsFromClickbooks(pl.data);
      if (!who.payroll && (payrollIn(plRows) || payrollIn((b1.data && b1.data.rows) || [], 'name'))) { return { fail: PAYROLL_REFUSED, status: 403 }; }
      var fk = cashFlowFromBalances(b0.data, b1.data, mergePnl([{ source: 'clickbooks', rows: plRows }]).net_minor);
      parts.push({ source: s.source, from: s.from, to: s.to, flow: fk, begin_cash_minor: bankCashOf(b0.data), end_cash_minor: bankCashOf(b1.data) });
    }
  }
  out.data = parts.length ? mergeCashFlow(parts) : null;
  if (!out.data) { return null; }
  if (bankSegs.length) { addNote(out, 'Partial statement: it covers ' + parts[0].from + ' to ' + parts[parts.length - 1].to + ' only.'); }
  addNote(out, 'Starts from net income as the books were kept (accrual); the change in what customers and vendors owe turns it into cash. The Cash / Accrual switch does not change this statement.');
  if (out.data.guessed) { addNote(out, 'Nextrade Wave history has no account types, so its balance-sheet accounts are placed by their name (marked).'); }
  if (out.data.difference_minor) { addNote(out, 'The cash this statement ends with differs by ' + (out.data.difference_minor / 100).toFixed(2) + ' from the cash accounts in the books: the opening balances at the hand-over between books need checking.'); }
  if (out.data.unbalanced.length) { addNote(out, 'One source did not add up to its own change in cash — tell the developer.'); }
  return null;
}

// The lines behind a number. body: { account } (one account or category, as the report shows it) or { group } (income, cogs, expense,
// other_income, other_expense, pnl — a P&L total); { source } keeps one book; { kind: 'balance' } adds the opening balance and reads
// the book that holds the balance on the last day. The same company / payroll / private-account rules as the reports.
async function portalDrill(db, who, company, from, to, out, body) {
  var account = typeof body.account === 'string' ? body.account.substring(0, 300) : ''; var group = String(body.group || ''); var only = String(body.source || ''); var balance = body.kind === 'balance';
  if (!account && !DRILL_GROUPS[group]) { return { fail: 'Choose an amount to open.', status: 400 }; }
  if (only && !SOURCES[only]) { return { fail: 'Unknown source.', status: 400 }; }
  if (!who.payroll && account && PAYROLL_RE.test(account)) { return { fail: PAYROLL_REFUSED, status: 403 }; }
  var segs = segmentsFor(company, from, to);
  if (balance) { var src = asOfSource(company, to); if (!src) { return { fail: 'This company has no balance sheet for this date — see the Balance Sheet notes.', status: 422 }; } segs = segs.filter(function (x) { return x.source === src; }); }
  if (only) { segs = segs.filter(function (x) { return x.source === only; }); }
  var names = null;
  var drillRange = { from: from, to: to };
  if (group) { var pp = await portalPnlParts(db, who, company, from, to, out.basis_key, out, drillRange); if (pp.fail) { return pp; } names = groupAccounts(pp.parts, group); }
  var rows = []; var leftOut = 0; var opening; var i, s, x;
  for (i = 0; i < segs.length; i++) {
    s = segs[i]; var accounts = names ? (names[s.source] || {}) : null;
    if (!balance && directCash(company, out.basis_key, s)) {
      x = await cashSegment(db, who, s, out, drillRange); if (x.fail) return x;
      var detail = cashDetails(x, s.source, function (r) { return account ? r.account === account : !!accounts[r.account]; }, who);
      rows = rows.concat(detail.rows); leftOut += detail.leftOut;
      continue;
    }
    if (s.source === 'wave_ktc') {
      x = await waveLines(db, s.from, s.to); if (x.error) { return readError('The KTC Wave archive', x.error); }
      if (!x.complete) { return { fail: 'This period holds too many lines — choose a shorter period.', status: 422 }; }
      var kept = x.rows.filter(function (l) {
        if (!waveLineMatches(l, account, accounts)) { return false; }
        if (!who.payroll && (l.account_type === 'Payroll Expense' || PAYROLL_RE.test(String(l.account_name || '') + ' ' + String(l.other_accounts || '')))) { leftOut++; return false; }
        return true;
      });
      rows = rows.concat(glFromWave(kept));
      if (balance) { x = await waveTotals(db, FIRST_DAY, prevDay(s.from)); if (x.error) { return readError('The KTC Wave archive', x.error); } opening = openingOf(x.rows, account); }
    } else if (s.source === 'clickbooks') {
      x = await clickbooks(db, 'general_ledger', s.from, s.to); if (x.error) { return readError('The Hub books (ClickBooks)', x.error); }
      var cbRows = glFromClickbooks(x.data).filter(function (r) { return account ? r.account === account : !!accounts[r.account]; });
      if (!who.payroll) { cbRows = cbRows.filter(function (r) { if (PAYROLL_RE.test(r.account || '')) { leftOut++; return false; } return true; }); }
      rows = rows.concat(cbRows);
      if (!balance && out.basis_key === 'cash') { addNote(out, 'The Hub books list each line as it was posted. On the cash basis the Profit & Loss counts an invoice or a bill when it is paid, so these lines can differ from the cash amount clicked; switch to Accrual to see them match.'); }
      if (balance) { var d0 = prevDay(s.from); x = await clickbooks(db, 'balance_sheet', d0, d0); if (x.error) { return readError('The Hub books (ClickBooks)', x.error); }
        opening = 0; ((x.data && x.data.rows) || []).forEach(function (r) { if (r.name === account) { opening += Number(r.amountCents || 0); } }); }
    } else if (s.source === 'wave_cash') {
      x = await cashLines(db, s.from, s.to);
      if (x.error) { if (isMissing(x.error)) { addNote(out, NOT_INSTALLED_CASH); continue; } return readError('The Nextrade Wave history', x.error); }
      if (!x.complete) { return { fail: 'This period holds too many lines — choose a shorter period.', status: 422 }; }
      var cRows = glFromCash(x.rows).filter(function (r) { return account ? r.account === account : !!accounts[r.account]; });
      if (!who.payroll) { cRows = cRows.filter(function (r) { if (PAYROLL_RE.test(r.account || '')) { leftOut++; return false; } return true; }); }
      rows = rows.concat(cRows);
      if (balance) { x = await cashTotals(db, FIRST_DAY, prevDay(s.from)); if (x.error) { return readError('The Nextrade Wave history', x.error); } opening = openingOf(cashToWaveShape(x.rows), account); }
    } else if (s.source === 'hub_bank') {
      var bk = await loadBank(db, company, s.from, s.to, who); if (bk.fail) { return bk; } fillNote(out, bk.fill); out.private_left_out = (out.private_left_out || 0) + bk.privateLeftOut;
      var payCats = {}; (bk.cats || []).forEach(function (c) { if (c.is_payroll) { payCats[c.label] = true; } });
      if (!who.payroll && account && payCats[account]) { return { fail: PAYROLL_REFUSED, status: 403 }; }
      var bRows = glFromBank(bk.rows, bk.cats, bk.accounts.labels).filter(function (r) { return account ? r.account === account : !!accounts[r.account]; });
      if (!who.payroll) { bRows = bRows.filter(function (r) { if (payCats[r.account]) { leftOut++; return false; } return true; }); }
      rows = rows.concat(bRows);
    }
  }
  out.segments = segs;
  out.data = drillResult(rows, balance ? (opening || 0) : undefined);
  out.data.account = account || null; out.data.group = group || null; out.data.source = only || null; out.data.kind = balance ? 'balance' : 'period';
  out.data.side = balance ? (body.side === 'credit' ? 'credit' : 'debit') : null;
  out.data.payroll_left_out = leftOut;
  return null;
}
// opening balance of one account (natural sign: assets and expenses debit-normal, the rest credit-normal) from per-account totals
function openingOf(totals, account) {
  var v = 0;
  (totals || []).forEach(function (a) { if (a.account_name !== account) { return; } var d = Number(a.debit_minor || 0) - Number(a.credit_minor || 0); v += a.account_group === 'Asset' || a.account_group === 'Expense' ? d : -d; });
  return v;
}

// Home: the headline of the period (income, expenses, net), what is not categorised yet, and what customers and vendors owe at the
// period's last day (KTC; Nextrade and RTM are kept on cash, with no customer / vendor balances). The readiness check is its own report.
async function portalHome(db, who, company, from, to, out) {
  var today = new Date().toISOString().substring(0, 10); var at = to < today ? to : today;
  var d = { as_of: at, pnl: null, pnl_restricted: null, uncategorised: { accounts: 0, amount_minor: 0, bank_lines: 0, bank_amount_minor: 0 }, ar_minor: null, ap_minor: null, prepay_minor: null, ar_restricted: who.insight !== true, balances: company === 'ktc' };
  var pp = await portalPnlParts(db, who, company, from, to, out.basis_key, out, { from: from, to: to });
  if (pp.fail && pp.status === 403) { d.pnl_restricted = pp.fail; out.segments = segmentsFor(company, from, to); }
  else if (pp.fail) { return pp; }
  else {
    out.segments = pp.segs; var m = mergePnl(pp.parts);
    d.pnl = { income_minor: m.income_minor, cogs_minor: m.cogs_minor, gross_profit_minor: m.gross_profit_minor, expense_minor: m.expense_minor, other_income_minor: m.other_income_minor, other_expense_minor: m.other_expense_minor, net_minor: m.net_minor };
    m.sections.forEach(function (sec) { sec.rows.forEach(function (r) { if (r.uncategorized) { d.uncategorised.accounts++; d.uncategorised.amount_minor += Math.abs(r.total_minor); } }); });
    d.uncategorised.bank_lines = m.review.count; d.uncategorised.bank_amount_minor = m.review.money_in_minor + m.review.money_out_minor;
  }
  if (company === 'ktc') {
    if (at <= KTC_WAVE_LAST_DAY) {
      var t = await waveTotals(db, FIRST_DAY, at); if (t.error) { return readError('The KTC Wave archive', t.error); }
      var ar = 0, ap = 0, pre = 0;
      t.rows.forEach(function (a) { var dc = Number(a.debit_minor || 0) - Number(a.credit_minor || 0); var ty = String(a.account_type || '');
        if (ty === 'System Receivable Invoice') { ar += dc; } else if (ty === 'System Payable Bill' || ty === 'Payable') { ap -= dc; } else if (ty === 'Customer Prepayments and Customer Credits') { pre -= dc; } });
      d.ar_minor = who.insight === true ? ar : null; d.ap_minor = ap; d.prepay_minor = who.insight === true ? pre : null; d.balance_source = 'wave_ktc';
    } else {
      var hb = await hubBills(db, at); if (hb.error) { return readError('The Hub bills', hb.error); }
      d.ap_minor = agingFromDocs('ap', 'hub_bills', hb.docs, hb.pays, at).summary.total_minor;
      if (who.insight === true) { var hi = await hubInvoices(db, at); if (hi.error) { return readError('The Hub invoices', hi.error); } d.ar_minor = agingFromDocs('ar', 'hub_invoices', hi.docs, hi.pays, at).summary.total_minor; }
      d.balance_source = 'hub_invoices';
    }
  }
  out.data = d;
  return null;
}

// Sales by customer. KTC: the Wave income lines by customer (as invoiced, the way Wave kept the ledger) and, from 1 Nov 2026, the
// Hub's approved invoices. Nextrade / RTM: the money received on income categories, by the payer the bank names. What each customer
// bought needs the Managerial accounting insight permission (as what customers owe does).
async function portalSales(db, who, company, from, to, out) {
  var segs = segmentsFor(company, from, to); out.segments = segs;
  if (who.insight !== true) { out.data = null; out.restricted = true; addNote(out, 'Sales by customer is restricted — it needs the Managerial accounting insight permission. The super admin grants it in Settings → Banking & Accounting Access.'); return null; }
  var rows = []; var i, s, x;
  for (i = 0; i < segs.length; i++) {
    s = segs[i];
    if (s.source === 'wave_ktc') {
      x = await waveLines(db, s.from, s.to); if (x.error) { return readError('The KTC Wave archive', x.error); }
      if (!x.complete) { return { fail: 'This period holds too many lines — choose a shorter period.', status: 422 }; }
      x.rows.forEach(function (l) { if (waveGroup(l) !== 'income') { return; } rows.push({ party: l.customer || '', amount_minor: Number(l.credit_minor || 0) - Number(l.debit_minor || 0), source: 'wave_ktc' }); });
    } else if (s.source === 'clickbooks') {
      x = await hubInvoices(db, s.to); if (x.error) { return readError('The Hub invoices', x.error); }
      x.docs.forEach(function (doc) { if (doc.date >= s.from && doc.date <= s.to) { rows.push({ party: doc.party, amount_minor: Math.round(Number(doc.total || 0) * 100), source: 'hub_invoices' }); } });
    } else if (s.source === 'wave_cash') {
      x = await cashLines(db, s.from, s.to);
      if (x.error) { if (isMissing(x.error)) { addNote(out, NOT_INSTALLED_CASH); continue; } return readError('The Nextrade Wave history', x.error); }
      x.rows.forEach(function (l) { var c = cashAccountClass(l.account_name, l.mapped_kind); if (c.group !== 'income') { return; } rows.push({ party: payeeOf(l.description), amount_minor: Number(l.credit_minor || 0) - Number(l.debit_minor || 0), source: 'wave_cash' }); });
    } else if (s.source === 'hub_bank') {
      var sb = await loadBank(db, company, s.from, s.to, who); if (sb.fail) { return sb; } fillNote(out, sb.fill); out.private_left_out = (out.private_left_out || 0) + sb.privateLeftOut;
      var cats = {}; (sb.cats || []).forEach(function (c) { cats[c.key] = c; });
      sb.rows.forEach(function (l) { var c = cats[l.company_category]; if (!c || c.kind !== 'income' || l.direction !== 'in' || l.transfer_group_id) { return; } rows.push({ party: l.merchant_name || payeeOf(l.name), amount_minor: Math.round(Number(l.amount_abs || 0) * 100), source: l.source || 'hub_bank' }); });
    }
  }
  out.data = salesByParty(rows);
  if (company === 'ktc') { addNote(out, 'KTC sales are shown as invoiced (Wave’s ledger, and the Hub’s approved invoices from 1 Nov 2026).'); }
  else { addNote(out, 'Money received on income categories, by the payer the bank names — check the payer names against the invoices.'); }
  return null;
}

// Taxes → Payroll: the saved payroll reports and tax forms (941, 940, W-2 / W-3, Texas copies) of the company's archived books, and one
// file. Only for the people who see payroll (super admin, accountants, "Tax pack: payroll"); the files are not dated, so they are not
// shown while a history window applies.
async function portalPayroll(db, who, company, report, out, body) {
  if (!who.payroll) { return { fail: PAYROLL_REFUSED, status: 403 }; }
  if (who.historyFloor) { return { fail: 'The saved payroll files are not dated, so they are not shown while the history window applies to you. Nothing was shown.', status: 403 }; }
  var books = PAYROLL_BOOKS[company] || [];
  if (report === 'payroll_file') {
    var book = String(body.book || ''); var sha = String(body.sha256 || '');
    if (books.indexOf(book) < 0) { return { fail: 'This file is not one of ' + TP_COMPANIES[company].short + '’s books. Nothing was sent.', status: 403 }; }
    if (!/^[a-f0-9]{64}$/.test(sha)) { return { fail: 'Choose a file.', status: 400 }; }
    var fb = await historyFileBytes(db, book, sha); if (fb.error) { return readError('The saved file', fb.error); }
    var row = fb.row; if (!row) { return { fail: 'File not found.', status: 404 }; }
    if (!PAYROLL_FILE_KINDS[row.file_kind]) { return { fail: 'Only payroll reports and tax forms open here.', status: 403 }; }
    var raw = typeof row.bytes === 'string' ? row.bytes : '';
    var buf = raw.indexOf('\\x') === 0 ? Buffer.from(raw.substring(2), 'hex') : Buffer.from(raw, 'base64');
    if (!buf.length) { return { fail: 'File not found.', status: 404 }; }
    if (buf.length > MAX_FILE_BYTES) { return { fail: 'This file is too large to open here (' + Math.round(buf.length / 1048576) + ' MB).', status: 413 }; }
    if (row.byte_size !== undefined && row.byte_size !== null && buf.length !== Number(row.byte_size)) { return { fail: 'The saved file is not complete — nothing was sent.', status: 500 }; }
    out.data = { file_name: row.file_name, content_type: contentType(row.file_name), base64: buf.toString('base64') };
    return null;
  }
  var files = []; var i;
  for (i = 0; i < books.length; i++) {
    var r = await historyFiles(db, books[i]);
    if (r.error) { if (isMissing(r.error)) { addNote(out, 'The saved history files are not installed yet (database update pending).'); continue; } return readError('The saved history files', r.error); }
    r.rows.forEach(function (f) { if (!f || !PAYROLL_FILE_KINDS[f.file_kind] || !/^[a-f0-9]{64}$/.test(String(f.sha256 || ''))) { return; }
      files.push({ book: books[i], file_name: f.file_name, folder: f.folder || '', sha256: f.sha256, byte_size: Number(f.byte_size || 0), kind: f.file_kind, form: payrollFormGroup(String(f.file_name || '') + ' ' + String(f.folder || ''), f.file_kind) }); });
  }
  files.sort(function (a, b) { return PAYROLL_GROUP_ORDER.indexOf(a.form) - PAYROLL_GROUP_ORDER.indexOf(b.form) || (a.file_name < b.file_name ? -1 : a.file_name > b.file_name ? 1 : 0); });
  out.data = { files: files, filer: PAYROLL_FILER, groups: PAYROLL_GROUP_ORDER };
  if (!files.length) { addNote(out, 'No payroll reports or tax forms are saved in the Hub for ' + TP_COMPANIES[company].short + ' yet. Ask the payroll provider (Intuit QuickBooks Payroll) for the 941, 940, W-2 / W-3 and state copies.'); }
  return null;
}

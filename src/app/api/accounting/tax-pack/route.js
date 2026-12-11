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
// READ-ONLY: nothing is written anywhere. Fails closed. SWC-safe: var + string concatenation.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { authorizeBankVisibility } from '../../../../lib/bank-visibility';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { effectiveSwitch } from '../../../../lib/permission-aliases';
import {
  TP_COMPANIES, TP_REPORTS, TP_COMPANY_PERMS, companiesAllowed, SOURCES, PAYROLL_RE, KTC_WAVE_LAST_DAY, KTC_HUB_FIRST_DAY, validDate, segmentsFor, asOfSource, monthsOf,
  mergePnl, pnlRowsFromWave, pnlRowsFromClickbooks, pnlRowsFromCash, pnlFromBank, cashToWaveShape, cashAccountClass,
  trialBalanceFromWave, balanceSheetFromWave, trialBalanceFromClickbooks, balanceSheetFromClickbooks,
  glFromWave, glFromClickbooks, glFromCash, glFromBank, sortGl, arAgingFromWave, agingFromDocs,
  list1099, paymentsFromWave, paymentsFromCash, paymentsFromBank, readiness, fiscalYearOf, yearPeriod, rtmLinesFromKtcWave, ktcWaveAccountLabel,
} from '../../../../lib/tax-pack-reports';
import { basisFor, basisWords, cashAdjustFromWave, pnlSourceEvidence } from '../../../../lib/tax-pack-reports';
import {
  isMissing, waveTotals, waveLines, clickbooks, cashTotals, cashLines, reconciledMonths, archiveReconciliations, bankLines, bankCategories, bankAccounts,
  hubInvoices, hubBills, hubPaidInvoiceNumbers, unlinkedWavePayments, feedStatus, rtmHubCoverage,
} from '../../../../lib/tax-pack-server';
import { REPORTS_USE_VISIBILITY_WINDOW } from '../../../../lib/accountant-access';
import { windowFloorFor, clampFrom } from '../../../../lib/visibility-window-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
var TAX_PACK_VIEW = 'tax_pack.view'; // a route file may export only route fields, so the keys are local here
var TAX_PACK_PAYROLL = 'tax_pack.payroll';
var HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' };
var FIRST_DAY = '2000-01-01';
var MAX_GL_ROWS = 25000;
var NOT_INSTALLED_CASH = 'Nextrade Wave history needs one database update first (sql/tax-pack-read.sql — the super admin runs it). Until then the Nextrade months before 1 Jun 2026 are not shown.';
var NO_COMPANY = 'No company is switched on for you in the Tax pack yet — the super admin switches on KTC, Nextrade or RTM for each person. Nothing was shown.';
var PAYROLL_REFUSED = 'This report holds payroll amounts. Payroll is shown to the super admin only — ask the super admin to also switch on "Tax pack: payroll" for you. Nothing was shown.';

function fail(msg, st) { return NextResponse.json({ ok: false, error: msg }, { status: st || 400, headers: HEADERS }); }
function readError(what, e) { return { fail: isMissing(e) ? what + ' is not installed yet (database update pending).' : what + ' could not be read.', status: 503 }; }
function yearOf(d) { return d.substring(0, 4); }

// Who is asking and what they may see. → { db, superAdmin, payroll, privateAll, companies } | { error, status }
async function whoIsAsking(req) {
  var access;
  try { access = await authorizeBankVisibility(req, createClient, process.env); } catch (e) { return { error: (e && e.status === 401) ? 'Sign in again.' : 'Your sign-in could not be verified.', status: (e && e.status) || 401 }; }
  if (!access || !access.db) { return { error: 'Your sign-in could not be verified.', status: 401 }; }
  if (access.isVerifiedSuperAdmin === true) { return { db: access.db, superAdmin: true, payroll: true, privateAll: true, insight: true, companies: companiesAllowed(true) }; }
  var ctx = await loadUserPermissions(access.db, access.profileId);
  if (ctx.readError) { return { error: 'Permissions could not be read right now — nothing was shown. Try again.', status: 503 }; }
  if (!userHasPermission(ctx, TAX_PACK_VIEW)) { return { error: 'The Tax pack is for the super admin and the accountants the super admin names.', status: 403 }; }
  var companies = companiesAllowed(false, function (p) { return userHasPermission(ctx, p); });
  if (!companies.length) { return { error: NO_COMPANY, status: 403 }; }
  return { db: access.db, ctx: ctx, superAdmin: false, insight: !ctx.readError && effectiveSwitch(ctx.mp, ctx.deny, 'accounting.managerial_insight') === true, payroll: userHasPermission(ctx, TAX_PACK_PAYROLL), privateAll: userHasPermission(ctx, 'bank.view_private'), companies: companies };
}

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
  var who = await whoIsAsking(req); if (who.error) { return fail(who.error, who.status); }
  var body; try { body = await req.json(); } catch (e) { return fail('Valid JSON is required.'); }
  var company = String((body && body.company) || ''); var report = String((body && body.report) || '');
  if (report === 'scope') { return NextResponse.json({ ok: true, report: 'scope', companies: who.companies, payroll: who.payroll === true, super_admin: who.superAdmin === true }, { headers: HEADERS }); }
  if (!TP_COMPANIES[company]) { return fail('Choose KTC, Nextrade or RTM.'); }
  if (who.companies.indexOf(company) < 0) { return fail('You are not switched on for ' + TP_COMPANIES[company].short + ' in the Tax pack — the super admin switches each company on ("Tax pack: ' + TP_COMPANIES[company].short + '", ' + TP_COMPANY_PERMS[company] + '). Nothing was shown.', 403); }
  if (!TP_REPORTS[report]) { return fail('Unknown report.'); }
  var from = String(body.from || ''); var to = String(body.to || '');
  if (!validDate(from) || !validDate(to) || from > to) { return fail('Choose a valid period.'); }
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
    var r = await build(db, who, company, report, from, to, out);
    if (r && r.fail) { return fail(r.fail, r.status || 503); }
    return NextResponse.json(out, { headers: HEADERS });
  } catch (e) {
    return fail('The Tax pack could not be read.', 500);
  }
}

async function build(db, who, company, report, from, to, out) {
  var segs = segmentsFor(company, from, to); out.segments = segs;
  var i, s, x;

  if (report === 'profit_loss') {
    var parts = [];
    for (i = 0; i < segs.length; i++) {
      s = segs[i];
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
      ? 'Cash basis: a sale counts when the customer pays. Wave kept the ledger on accrual, so the Wave months carry one line for the change in what customers owe (and in customer prepayments). From 1 Nov 2026 the Hub books count invoice income when paid and bills when paid.'
      : 'Accrual basis, for comparison: sales when invoiced, as Wave kept the ledger. KTC files on the cash basis — switch to Cash for the tax numbers.'); }
    if (company === 'ktc' && to > KTC_WAVE_LAST_DAY) {
      // comparison only: what Wave still holds after the cut-over. NEVER added to a total.
      var late = await waveTotals(db, from > KTC_WAVE_LAST_DAY ? from : KTC_HUB_FIRST_DAY, to);
      if (!late.error && late.rows.length) { var lr0 = pnlRowsFromWave(late.rows); if (out.basis_key === 'cash') { lr0 = lr0.concat(cashAdjustFromWave(late.rows)); } var lp = mergePnl([{ source: 'wave_ktc', rows: lr0 }]); out.after_cutover_wave_net_minor = lp.net_minor; }
    }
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
    out.data = loaded ? list1099(pays, y) : null;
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
        input.uncategorized.push({ source: 'wave_ktc', count: uc, amount_minor: ua, words: uc + ' Wave lines (' + (ua / 100).toFixed(2) + ') sit in Uncategorized Income / Expense between ' + s.from + ' and ' + s.to + '.' });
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
        input.uncategorized.push({ source: 'wave_cash', count: cu, amount_minor: ca, words: cu + ' Nextrade Wave lines (' + (ca / 100).toFixed(2) + ') sit in Uncategorized Income / Expense between ' + s.from + ' and ' + s.to + '.' });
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

// Archived books (Wave / QuickBooks) inside the Hub. KTC Wave archive (Max, 4 Dec 2026: "pull everything that we have in Wave into my
// system … use that to do the taxes"), widened 6 Dec 2026 to every archived business (Max 5-6 Dec: "one place, every business, every
// category"): KTC (Wave) and Nextrade (QuickBooks (New)). One book per request, never mixed. KANDIL EGYPT is kept out (Max 6 Dec).
// Reads the archived ledger (wave_history) through read-only database functions and returns P&L, Trial Balance, Balance Sheet, the
// General Ledger (CSV), the totals by category, the lines of one category, the list of saved files, or one saved file.
// Each book is the record up to its last day (KTC 31 Oct 2026, Nextrade 31 May 2026); the Hub after it: archive totals stop at that
// day; lines after it come back only as a separate comparison figure.
// Who (Max 6 Dec: "also available for permissions and accountant permission"): the VERIFIED super admin, or a person with "Tax pack:
// view" AND the Tax pack company switch of that book (KTC → tax_pack.company.ktc, Nextrade → tax_pack.company.nextrade) — the same
// switches as the Tax pack and Accountant access, no second system. Accountants reach this route through the accountant fence.
// Payroll stays with the super admin and "Tax pack: payroll": without it, payroll categories and the lines touching them are left
// out (counted), a P&L / Trial Balance / Balance Sheet that holds payroll is refused, and only list files (customers, vendors…) open.
// The visibility window (REPORTS_USE_VISIBILITY_WINDOW, off today) clamps anyone but the super admin, like the Tax pack. Fails closed.
// Read-only: nothing is written. SWC-safe: var + concat.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { authorizeBankVisibility } from '../../../../lib/bank-visibility';
import { loadUserPermissions, userHasPermission } from '../../../../lib/server-permissions';
import { REPORTS_USE_VISIBILITY_WINDOW, REPORTS_PERMS, seesPayroll } from '../../../../lib/accountant-access';
import { windowFloorFor, clampFrom } from '../../../../lib/visibility-window-server';
import { PAYROLL_RE } from '../../../../lib/tax-pack-reports';
import { WAVE_BUSINESS, FIRST_DAY, REPORTS, BOOKS, BOOK_COMPANY, OPEN_FILE_KINDS, bookOf, validDate, clampPeriod, trialBalance, profitLoss, balanceSheet, glCsv, normalizeTotals, normalizeGroup, categoryTable, contentType } from '../../../../lib/ktc-wave-archive';

export const dynamic = 'force-dynamic';
var HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' };
var PAGE = 1000;
var MAX_PAGES = 60;
var MAX_CATEGORY_LINES = 3000;
var MAX_FILE_BYTES = 3200000; // a reply must stay under Vercel's 4.5 MB limit once base64-encoded
function fail(msg, st) { return NextResponse.json({ ok: false, error: msg }, { status: st || 400, headers: HEADERS }); }
function missing(e) { return e && (e.code === 'PGRST202' || e.code === '42883' || e.code === '42P01'); }
function unreadable(e) { return missing(e) ? fail('The archive is not installed yet (database update pending).', 503) : fail('The archive could not be read.', 503); }

async function totals(db, business, from, to) {
  var r = await db.rpc('wave_history_ledger_totals', { p_business: business, p_from: from, p_to: to });
  if (r.error) { return { error: r.error }; }
  return { rows: normalizeTotals(Array.isArray(r.data) ? r.data : []) };
}
async function lines(db, business, from, to, keep) {
  var all = []; var after = null;
  for (var p = 0; p < MAX_PAGES; p++) {
    var r = await db.rpc('wave_history_ledger_lines', { p_business: business, p_from: from, p_to: to, p_after_month: after ? after.month_start : null, p_after_row: after ? after.source_row : null, p_limit: PAGE });
    if (r.error) { return { error: r.error }; }
    var got = Array.isArray(r.data) ? r.data : [];
    all = all.concat(keep ? got.filter(keep) : got);
    if (got.length < PAGE) { return { rows: all, complete: true }; }
    after = got[got.length - 1];
  }
  return { rows: all, complete: false };
}
var PAYROLL_REFUSED = 'This report holds payroll amounts. Payroll is shown to the super admin only — ask the super admin to also switch on "Tax pack: payroll" for you. Nothing was shown.';
function isPayroll(name) { return PAYROLL_RE.test(String(name || '')); }
function lineTouchesPayroll(l) { return isPayroll(l.account_name) || isPayroll(l.other_accounts); }

// → { db, ctx, superAdmin, payroll, books } | { error, status }
async function whoIsAsking(req) {
  var access;
  try { access = await authorizeBankVisibility(req, createClient, process.env); } catch (e) { return { error: (e && e.status === 401) ? 'Sign in again.' : 'Your sign-in could not be verified.', status: (e && e.status) || 401 }; }
  if (!access || !access.db) { return { error: 'Your sign-in could not be verified.', status: 401 }; }
  if (access.isVerifiedSuperAdmin === true) { return { db: access.db, superAdmin: true, payroll: true, books: Object.keys(BOOKS) }; }
  var ctx = await loadUserPermissions(access.db, access.profileId);
  if (!ctx || ctx.readError) { return { error: 'Permissions could not be read right now — nothing was shown. Try again.', status: 503 }; }
  if (!userHasPermission(ctx, 'tax_pack.view')) { return { error: 'The archived books are for the super admin and the people the super admin switches on in the Tax pack.', status: 403 }; }
  var books = Object.keys(BOOKS).filter(function (b) { return userHasPermission(ctx, REPORTS_PERMS[BOOK_COMPANY[b]]) === true; });
  if (!books.length) { return { error: 'No company is switched on for you in the Tax pack yet — the super admin switches on KTC, Nextrade or RTM for each person. Nothing was shown.', status: 403 }; }
  return { db: access.db, ctx: ctx, superAdmin: false, payroll: seesPayroll(ctx.role, userHasPermission(ctx, 'tax_pack.payroll') === true), books: books };
}

function bytesFrom(v) {
  if (typeof v === 'string') { return Buffer.from(v.indexOf('\\x') === 0 ? v.substring(2) : v, v.indexOf('\\x') === 0 ? 'hex' : 'base64'); }
  return null;
}

export async function POST(req) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) { return fail('Server key missing.', 500); }
  var who = await whoIsAsking(req); if (who.error) { return fail(who.error, who.status); }
  var body; try { body = await req.json(); } catch (e) { return fail('Valid JSON is required.'); }
  if (body && body.report === 'scope') {
    return NextResponse.json({ ok: true, report: 'scope', books: who.books, payroll: who.payroll === true, super_admin: who.superAdmin === true }, { headers: HEADERS });
  }
  var business = String((body && body.business) || WAVE_BUSINESS);
  var book = bookOf(business);
  if (!book) { return fail('Unknown business.'); }
  if (who.books.indexOf(business) < 0) { return fail('You are not switched on for this business in the Tax pack — the super admin switches each company on. Nothing was shown.', 403); }
  var report = String((body && body.report) || '');
  if (!REPORTS[report]) { return fail('Unknown report.'); }
  var db = who.db;
  var base = { ok: true, business: business, book: book, report: report };
  var floor = null; // the visibility window's first day for this person (null = no limit)
  if (REPORTS_USE_VISIBILITY_WINDOW === true && !who.superAdmin) {
    var wf = await windowFloorFor(db, who.ctx); if (wf.error) { return fail(wf.error, 503); }
    floor = wf.floor || null;
  }

  try {
    if (report === 'files') {
      var fl = await db.rpc('wave_history_files', { p_business: business });
      if (fl.error) { return unreadable(fl.error); }
      if (floor) { return fail('The saved files are not dated, so they are not shown while the history window applies to you. Nothing was shown.', 403); }
      var files = Array.isArray(fl.data) ? fl.data : []; var kept = who.payroll ? files : files.filter(function (x) { return OPEN_FILE_KINDS[x.file_kind] === 1; });
      return NextResponse.json(Object.assign(base, { files: kept, files_left_out: files.length - kept.length }), { headers: HEADERS });
    }
    if (report === 'file') {
      var sha = String(body.sha256 || '');
      if (!/^[a-f0-9]{64}$/.test(sha)) { return fail('Choose a file.'); }
      if (floor) { return fail('The saved files are not dated, so they are not shown while the history window applies to you. Nothing was shown.', 403); }
      var fb = await db.rpc('wave_history_file_bytes', { p_business: business, p_sha256: sha });
      if (fb.error) { return unreadable(fb.error); }
      var row = Array.isArray(fb.data) ? fb.data[0] : fb.data;
      var buf = row && bytesFrom(row.bytes);
      if (!row || !buf) { return fail('File not found.', 404); }
      if (!who.payroll && OPEN_FILE_KINDS[row.file_kind] !== 1) { return fail('This file holds payroll amounts or staff details — it opens for the super admin and "Tax pack: payroll" only. Nothing was sent.', 403); }
      if (buf.length > MAX_FILE_BYTES) { return fail('This file is too large to open here (' + Math.round(buf.length / 1048576) + ' MB).', 413); }
      if (buf.length !== Number(row.byte_size)) { return fail('The saved file is not complete — nothing was sent.', 500); }
      return NextResponse.json(Object.assign(base, { file_name: row.file_name, content_type: contentType(row.file_name), base64: buf.toString('base64') }), { headers: HEADERS });
    }

    var to = String(body.to || ''); var from = report === 'trial_balance' || report === 'balance_sheet' ? FIRST_DAY : String(body.from || '');
    if (!validDate(from) || !validDate(to) || from > to) { return fail('Choose a valid period.'); }
    if (floor) {
      if (report === 'trial_balance' || report === 'balance_sheet') { return fail('Balances need the whole history, which is wider than the history you may see (from ' + floor + '). Nothing was shown.', 403); }
      from = clampFrom(from, floor); if (from > to) { return fail('This period is before the history you may see (from ' + floor + '). Nothing was shown.', 403); }
    }
    var cut = clampPeriod(from, to, book.last_day);
    var out = Object.assign(base, { from: from, to: to, wave_last_day: book.last_day, last_day: book.last_day, hub_from: book.hub_from, archive_period: cut.archive, after_cutover_period: cut.after });
    if (cut.archive) {
      if (report === 'general_ledger') {
        var g = await lines(db, business, cut.archive.from, cut.archive.to);
        if (g.error) { return unreadable(g.error); }
        if (!who.payroll) { var gAll = g.rows.length; g.rows = g.rows.filter(function (l) { return !lineTouchesPayroll(l); }); out.payroll_left_out = gAll - g.rows.length; }
        out.lines = g.rows.length; out.complete = g.complete; out.csv = glCsv(g.rows.map(function (l) { return Object.assign({}, l, { account_group: normalizeGroup(l.account_group) }); }));
      } else if (report === 'category_lines') {
        var account = String(body.account || '');
        if (!account) { return fail('Choose a category.'); }
        if (!who.payroll && isPayroll(account)) { return fail(PAYROLL_REFUSED, 403); }
        var leftOut = 0;
        var c = await lines(db, business, cut.archive.from, cut.archive.to, function (l) { if (l.account_name !== account) { return false; } if (!who.payroll && lineTouchesPayroll(l)) { leftOut++; return false; } return true; });
        if (c.error) { return unreadable(c.error); }
        if (!who.payroll) { out.payroll_left_out = leftOut; }
        out.account = account; out.total_lines = c.rows.length; out.complete = c.complete && c.rows.length <= MAX_CATEGORY_LINES;
        out.rows = c.rows.slice(0, MAX_CATEGORY_LINES).map(function (l) {
          return { date: l.posted_date, ref: l.wave_transaction_id || l.transaction_ref, description: l.description, line: l.line_description, customer: l.customer, vendor: l.vendor,
            invoice: l.invoice_number, bill: l.bill_number, memo: l.memo, other_accounts: l.other_accounts, debit_minor: Number(l.debit_minor || 0), credit_minor: Number(l.credit_minor || 0) };
        });
      } else {
        var t = await totals(db, business, cut.archive.from, cut.archive.to);
        if (t.error) { return unreadable(t.error); }
        if (!who.payroll) {
          var pay = t.rows.filter(function (a) { return isPayroll(a.account_name); });
          if (pay.length && report !== 'categories') { return fail(PAYROLL_REFUSED, 403); }
          t.rows = t.rows.filter(function (a) { return !isPayroll(a.account_name); }); out.payroll_left_out = pay.length;
        }
        if (report === 'profit_loss') { out.data = profitLoss(t.rows); } else if (report === 'categories') { out.data = categoryTable(t.rows); } else {
          var ys = cut.archive.to.substring(0, 4) + '-01-01'; // income and expenses of the as-of date's calendar year
          var y = await totals(db, business, ys, cut.archive.to);
          if (y.error) { return fail('The archive could not be read.', 503); }
          if (!who.payroll && y.rows.some(function (a) { return isPayroll(a.account_name); })) { return fail(PAYROLL_REFUSED, 403); }
          out.data = report === 'trial_balance' ? trialBalance(t.rows, y.rows) : balanceSheet(t.rows, y.rows);
        }
        out.archive_empty = t.rows.length === 0;
      }
    }
    if (cut.after && (report === 'profit_loss' || report === 'categories')) {
      // comparison only: what the old book still holds after the Hub took over. NEVER added to the archive totals above.
      var a = await totals(db, business, cut.after.from, cut.after.to);
      if (!a.error && (who.payroll || !a.rows.some(function (x) { return isPayroll(x.account_name); }))) { out.after_cutover_wave = profitLoss(a.rows); }
    }
    return NextResponse.json(out, { headers: HEADERS });
  } catch (e) {
    return fail('The archive could not be read.', 500);
  }
}


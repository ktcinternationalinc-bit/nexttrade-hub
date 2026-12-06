// Archived books (Wave / QuickBooks) inside the Hub. KTC Wave archive (Max, 4 Dec 2026: "pull everything that we have in Wave into my
// system … use that to do the taxes"), widened 6 Dec 2026 to every archived business (Max 5-6 Dec: "one place, every business, every
// category"): KTC (Wave) and Nextrade (QuickBooks (New)). One book per request, never mixed. KANDIL EGYPT is kept out (Max 6 Dec).
// Reads the archived ledger (wave_history) through read-only database functions and returns P&L, Trial Balance, Balance Sheet, the
// General Ledger (CSV), the totals by category, the lines of one category, the list of saved files, or one saved file.
// Each book is the record up to its last day (KTC 31 Oct 2026, Nextrade 31 May 2026); the Hub after it: archive totals stop at that
// day; lines after it come back only as a separate comparison figure.
// Who: the VERIFIED super admin only (the archive holds every bank, payroll and income line). Fails closed.
// Read-only: nothing is written. SWC-safe: var + concat.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { authorizeBankVisibility } from '../../../../lib/bank-visibility';
import { WAVE_BUSINESS, FIRST_DAY, REPORTS, bookOf, validDate, clampPeriod, trialBalance, profitLoss, balanceSheet, glCsv, normalizeTotals, normalizeGroup, categoryTable, contentType } from '../../../../lib/ktc-wave-archive';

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
function bytesFrom(v) {
  if (typeof v === 'string') { return Buffer.from(v.indexOf('\\x') === 0 ? v.substring(2) : v, v.indexOf('\\x') === 0 ? 'hex' : 'base64'); }
  return null;
}

export async function POST(req) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) { return fail('Server key missing.', 500); }
  var access;
  try { access = await authorizeBankVisibility(req, createClient, process.env); } catch (e) { return fail((e && e.status === 401) ? 'Sign in again.' : 'Your sign-in could not be verified.', (e && e.status) || 401); }
  if (!access || access.isVerifiedSuperAdmin !== true) { return fail('The archived books are for the super admin only.', 403); }
  var body; try { body = await req.json(); } catch (e) { return fail('Valid JSON is required.'); }
  var business = String((body && body.business) || WAVE_BUSINESS);
  var book = bookOf(business);
  if (!book) { return fail('Unknown business.'); }
  var report = String((body && body.report) || '');
  if (!REPORTS[report]) { return fail('Unknown report.'); }
  var db = access.db;
  var base = { ok: true, business: business, book: book, report: report };

  try {
    if (report === 'files') {
      var fl = await db.rpc('wave_history_files', { p_business: business });
      if (fl.error) { return unreadable(fl.error); }
      return NextResponse.json(Object.assign(base, { files: Array.isArray(fl.data) ? fl.data : [] }), { headers: HEADERS });
    }
    if (report === 'file') {
      var sha = String(body.sha256 || '');
      if (!/^[a-f0-9]{64}$/.test(sha)) { return fail('Choose a file.'); }
      var fb = await db.rpc('wave_history_file_bytes', { p_business: business, p_sha256: sha });
      if (fb.error) { return unreadable(fb.error); }
      var row = Array.isArray(fb.data) ? fb.data[0] : fb.data;
      var buf = row && bytesFrom(row.bytes);
      if (!row || !buf) { return fail('File not found.', 404); }
      if (buf.length > MAX_FILE_BYTES) { return fail('This file is too large to open here (' + Math.round(buf.length / 1048576) + ' MB).', 413); }
      if (buf.length !== Number(row.byte_size)) { return fail('The saved file is not complete — nothing was sent.', 500); }
      return NextResponse.json(Object.assign(base, { file_name: row.file_name, content_type: contentType(row.file_name), base64: buf.toString('base64') }), { headers: HEADERS });
    }

    var to = String(body.to || ''); var from = report === 'trial_balance' || report === 'balance_sheet' ? FIRST_DAY : String(body.from || '');
    if (!validDate(from) || !validDate(to) || from > to) { return fail('Choose a valid period.'); }
    var cut = clampPeriod(from, to, book.last_day);
    var out = Object.assign(base, { from: from, to: to, wave_last_day: book.last_day, last_day: book.last_day, hub_from: book.hub_from, archive_period: cut.archive, after_cutover_period: cut.after });
    if (cut.archive) {
      if (report === 'general_ledger') {
        var g = await lines(db, business, cut.archive.from, cut.archive.to);
        if (g.error) { return unreadable(g.error); }
        out.lines = g.rows.length; out.complete = g.complete; out.csv = glCsv(g.rows.map(function (l) { return Object.assign({}, l, { account_group: normalizeGroup(l.account_group) }); }));
      } else if (report === 'category_lines') {
        var account = String(body.account || '');
        if (!account) { return fail('Choose a category.'); }
        var c = await lines(db, business, cut.archive.from, cut.archive.to, function (l) { return l.account_name === account; });
        if (c.error) { return unreadable(c.error); }
        out.account = account; out.total_lines = c.rows.length; out.complete = c.complete && c.rows.length <= MAX_CATEGORY_LINES;
        out.rows = c.rows.slice(0, MAX_CATEGORY_LINES).map(function (l) {
          return { date: l.posted_date, ref: l.wave_transaction_id || l.transaction_ref, description: l.description, line: l.line_description, customer: l.customer, vendor: l.vendor,
            invoice: l.invoice_number, bill: l.bill_number, memo: l.memo, other_accounts: l.other_accounts, debit_minor: Number(l.debit_minor || 0), credit_minor: Number(l.credit_minor || 0) };
        });
      } else {
        var t = await totals(db, business, cut.archive.from, cut.archive.to);
        if (t.error) { return unreadable(t.error); }
        if (report === 'profit_loss') { out.data = profitLoss(t.rows); } else if (report === 'categories') { out.data = categoryTable(t.rows); } else {
          var ys = cut.archive.to.substring(0, 4) + '-01-01'; // income and expenses of the as-of date's calendar year
          var y = await totals(db, business, ys, cut.archive.to);
          if (y.error) { return fail('The archive could not be read.', 503); }
          out.data = report === 'trial_balance' ? trialBalance(t.rows, y.rows) : balanceSheet(t.rows, y.rows);
        }
        out.archive_empty = t.rows.length === 0;
      }
    }
    if (cut.after && (report === 'profit_loss' || report === 'categories')) {
      // comparison only: what the old book still holds after the Hub took over. NEVER added to the archive totals above.
      var a = await totals(db, business, cut.after.from, cut.after.to);
      if (!a.error) { out.after_cutover_wave = profitLoss(a.rows); }
    }
    return NextResponse.json(out, { headers: HEADERS });
  } catch (e) {
    return fail('The archive could not be read.', 500);
  }
}


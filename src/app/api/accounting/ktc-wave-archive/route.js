// KTC Wave archive reports (Max, 4 Dec 2026: "pull everything that we have in Wave into my system … use that to do the taxes").
// Reads the archived KTC Wave ledger (wave_history, business 'ktc') through two read-only database functions and returns
// P&L, Trial Balance, Balance Sheet or the General Ledger (CSV). Wave is the book up to WAVE_LAST_DAY (31 Oct 2026), the Hub's
// ClickBooks after it: archive totals stop at that day; Wave lines after it come back only as a separate comparison figure.
// Who: the VERIFIED super admin only (the archive holds every bank, payroll and income line since 2018). Fails closed.
// Read-only: nothing is written. SWC-safe: var + concat.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { authorizeBankVisibility } from '../../../../lib/bank-visibility';
import { WAVE_BUSINESS, WAVE_LAST_DAY, FIRST_DAY, REPORTS, validDate, clampPeriod, trialBalance, profitLoss, balanceSheet, glCsv } from '../../../../lib/ktc-wave-archive';

export const dynamic = 'force-dynamic';
var HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' };
var PAGE = 1000;
var MAX_PAGES = 60;
function fail(msg, st) { return NextResponse.json({ ok: false, error: msg }, { status: st || 400, headers: HEADERS }); }
function missing(e) { return e && (e.code === 'PGRST202' || e.code === '42883' || e.code === '42P01'); }

async function totals(db, from, to) {
  var r = await db.rpc('wave_history_ledger_totals', { p_business: WAVE_BUSINESS, p_from: from, p_to: to });
  if (r.error) { return { error: r.error }; }
  return { rows: Array.isArray(r.data) ? r.data : [] };
}
async function lines(db, from, to) {
  var all = []; var after = null;
  for (var p = 0; p < MAX_PAGES; p++) {
    var r = await db.rpc('wave_history_ledger_lines', { p_business: WAVE_BUSINESS, p_from: from, p_to: to, p_after_month: after ? after.month_start : null, p_after_row: after ? after.source_row : null, p_limit: PAGE });
    if (r.error) { return { error: r.error }; }
    var got = Array.isArray(r.data) ? r.data : [];
    all = all.concat(got);
    if (got.length < PAGE) { return { rows: all, complete: true }; }
    after = got[got.length - 1];
  }
  return { rows: all, complete: false };
}

export async function POST(req) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) { return fail('Server key missing.', 500); }
  var access;
  try { access = await authorizeBankVisibility(req, createClient, process.env); } catch (e) { return fail((e && e.status === 401) ? 'Sign in again.' : 'Your sign-in could not be verified.', (e && e.status) || 401); }
  if (!access || access.isVerifiedSuperAdmin !== true) { return fail('The Wave archive is for the super admin only.', 403); }
  var body; try { body = await req.json(); } catch (e) { return fail('Valid JSON is required.'); }
  var report = String((body && body.report) || '');
  if (!REPORTS[report]) { return fail('Unknown report.'); }
  var to = String(body.to || ''); var from = report === 'trial_balance' || report === 'balance_sheet' ? FIRST_DAY : String(body.from || '');
  if (!validDate(from) || !validDate(to) || from > to) { return fail('Choose a valid period.'); }
  var db = access.db;
  var cut = clampPeriod(from, to);
  var out = { ok: true, report: report, from: from, to: to, wave_last_day: WAVE_LAST_DAY, archive_period: cut.archive, after_cutover_period: cut.after };
  try {
    if (cut.archive) {
      if (report === 'general_ledger') {
        var g = await lines(db, cut.archive.from, cut.archive.to);
        if (g.error) { return missing(g.error) ? fail('The Wave archive is not installed yet (database update pending).', 503) : fail('The Wave archive could not be read.', 503); }
        out.lines = g.rows.length; out.complete = g.complete; out.csv = glCsv(g.rows);
      } else {
        var t = await totals(db, cut.archive.from, cut.archive.to);
        if (t.error) { return missing(t.error) ? fail('The Wave archive is not installed yet (database update pending).', 503) : fail('The Wave archive could not be read.', 503); }
        if (report === 'profit_loss') { out.data = profitLoss(t.rows); } else {
          var ys = cut.archive.to.substring(0, 4) + '-01-01'; // income and expenses of the as-of date's calendar year
          var y = await totals(db, ys, cut.archive.to);
          if (y.error) { return fail('The Wave archive could not be read.', 503); }
          out.data = report === 'trial_balance' ? trialBalance(t.rows, y.rows) : balanceSheet(t.rows, y.rows);
        }
        out.archive_empty = t.rows.length === 0;
      }
    }
    if (cut.after && report === 'profit_loss') {
      // comparison only: what Wave still holds after the cut-over (late Wave entries). NEVER added to the archive totals above.
      var a = await totals(db, cut.after.from, cut.after.to);
      if (!a.error) { out.after_cutover_wave = profitLoss(a.rows); }
    }
    return NextResponse.json(out, { headers: HEADERS });
  } catch (e) {
    return fail('The Wave archive could not be read.', 500);
  }
}

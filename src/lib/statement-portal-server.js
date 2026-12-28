// /api/accounting/statements — the Accounting portal's bank statements & reconciliation (Build 1, Dec 2026). Server side.
//
// What it does (every check here, on the server, from the VERIFIED sign-in only — never from an id the browser sends):
//   grid           every account (bank + credit card) × every month of 2025–2026 by statement END date, in ONE database call
//   detail         one statement: balances, the Hub bank lines of the period ±3 days, ticks, outstanding items, history. The sum and
//                  the difference are worked out HERE, payroll lines included, even when the viewer may not see payroll amounts
//   upload_start   a short-lived signed upload place in the PRIVATE bucket 'bank-statements' (the browser sends the PDF straight there:
//                  Vercel only takes ~4.5 MB through a function); the server names the file <company>/<random id>.pdf
//   upload_done    the server reads the file back, checks it is a PDF, works out its size and SHA-256 itself, and records ONE
//                  append-only row (company, account, period, sha256, bytes, who, when)
//   set_closing · set_opening · approve_opening · tick · reconcile · reopen · void · add_account
//   open_start / open_part   the real PDF, streamed through this route in parts (each part checked again), every open logged FIRST,
//                  Cache-Control no-store. Never a public or long-lived link; the file is never copied anywhere.
//   line_statements  (v55.83-AGZ, the Tax portal's Income & expenses) the saved statement PDFs that cover each Hub bank line asked for (the
//                  line's account and date). Read only; the PDF itself still opens through open_start / open_part with their checks.
//   archive_accept (v55.83-AHD) a statement of a month the 2025 KTC archive shows as reconciled is accepted as reconciled from the archive
//                  (acct_stmt_accept_archive checks everything itself: same account, dates, closing to the cent, the chain). Rights: as
//                  reconcile. grid / detail / upload_done also say, read only, how each such statement compares with its archive month.
//   compare_lines  (v55.83-AHG) the Hub's lines for the statement's account and days ±10 — KTC's Wave record up to 31 Oct 2026, the bank
//                  feed after (and beside it as a cross-check) — for the comparison screen. Read only.
// Account numbers: last 4 only, everywhere. Descriptions lose any run of 5+ digits (kept: the last 4).
// Rules for who may do what: statement-portal-rules.js (payroll: STATEMENT_PAYROLL_RULE).
// SWC-safe: var + string concatenation.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { accountTwins } from './account-twins-server';
import { OTHER_SIDE_DAYS, selectedAdditions, statementAdditions } from './statement-additions';
import { statementGroupRecords, statementImportRecord } from './statement-import-record';
import { readStatement } from './statement-reader';
import { audit } from './audit-server';
import { assertPermission, loadUserPermissions, userHasPermission } from './server-permissions';
import { windowFloorFor } from './visibility-window-server';
import { NEXTRADE_COMPANY_ID, RTM_COMPANY_ID } from './companies';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { PAYROLL_RE, KTC_WAVE_LAST_DAY } from './tax-pack-reports';
import { loadPayrollBills, loadPayrollBankLines, bankLineReasons } from './payroll-bills';
import { STATEMENT_COMPANIES, STATEMENT_COMPANY_NAMES, PRIVATE_ACCOUNTS_PERM, STATEMENTS_USE_VISIBILITY_WINDOW, statementRights, mayReopen } from './statement-portal-rules';
import { reconcileSum, reportFigures, maskDigits, centsText, archiveCheck, archiveMonthDates, ARCHIVE_DATE_DAYS, autoReconcilePlan, exactStatementFix, sameStatementFix } from './statement-reconcile';
import { canAddOnDate, blocksStatementAdd, waveAccountsFor, waveLineOf, feedLineOf, sourceDays, WAVE_BANK_TYPE, WAVE_CARD_TYPE } from './statement-compare';
import { waveLines, waveTotals } from './tax-pack-server';

import { bankCompanyId, bankCompanyLabel } from './bank-company-directory';

export var STATEMENT_BUCKET = 'bank-statements';
export var MAX_PDF_BYTES = 52428800;               // 50 MB — the bucket's own limit too
export var OPEN_PART_BYTES = 3 * 1024 * 1024;      // one answer stays well under Vercel's ~4.5 MB limit
var OTHER_SIDE_MAX = 60;                          // v55.83-ALA: missing lines looked up on the other accounts at one time
export var GRID_FROM = '2025-01-01';
export var GRID_TO = '2026-12-31';
export var NOT_INSTALLED = 'Database step not installed yet — the super admin runs sql/accounting-portal-statements.sql. Nothing was shown or changed.';
export var COMPANY_IDS = { ktc: US_WAVE_BUSINESS_ID, nextrade: NEXTRADE_COMPANY_ID, rtm: RTM_COMPANY_ID };
var UPLOAD_TICKET_SECONDS = 15 * 60;
var OPEN_TICKET_SECONDS = 10 * 60;
var MAX_BODY_BYTES = 400000;
var MAX_TICK = 6000;
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var DATE = /^\d{4}-\d{2}-\d{2}$/;
var ACCOUNT_KEY = /^(?:(?:bank|card):\d{4}:[a-z0-9]{1,40}|manual:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
var HEADERS = { 'Cache-Control': 'private, no-store, max-age=0', Pragma: 'no-cache', Vary: 'Authorization, Origin', 'X-Content-Type-Options': 'nosniff' };
var PAYROLL_HIDDEN = 'Payroll (hidden)';
var NO_PAYROLL_PDF = 'The statement PDF shows payroll, so it opens only for the super admin, the accountants switched on for this company’s bank statements, and people with Tax pack payroll. You can still see the status and the reconciliation.';

function companyOfId(who, id) { if (bankCompanyId(id)) { return who.companies.includes(id) ? id : null; } var k = null; STATEMENT_COMPANIES.forEach(function (c) { if (COMPANY_IDS[c] === id) { k = c; } }); return k; }
function json(body, status) { return new Response(JSON.stringify(body), { status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, HEADERS) }); }
function fail(error, status, extra) { return json(Object.assign({ ok: false, error: error }, extra || {}), status || 400); }
function realDate(d) { if (!DATE.test(String(d || ''))) { return false; } var t = new Date(d + 'T00:00:00Z'); return !isNaN(t.getTime()) && t.toISOString().substring(0, 10) === d; }
function isCents(n) { return typeof n === 'number' && Number.isSafeInteger(n) && Math.abs(n) <= 99999999999999; }
function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
function addDays(d, n) { var t = new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000); return t.toISOString().substring(0, 10); }

// plain words for the database's answer codes
var WORDS = {
  account: ['That account is not available to you.', 403],
  statement: ['That statement is not there, or it is outside your access.', 404],
  revision: ['Someone changed this statement a moment ago. It was reloaded: check it and try again.', 409],
  locked: ['This statement is reconciled and locked. Reopen it first.', 409],
  void: ['This statement was voided.', 409],
  duplicate: ['This very PDF is already saved for this account.', 409],
  overlap: ['These dates overlap another statement of this account. Check the period.', 409],
  period: ['Check the statement dates (from must be on or before to, and the period at most about a year).', 400],
  invalid: ['Something in the request is not valid. Nothing was changed.', 400],
  has_prior: ['The opening balance comes from the previous statement’s closing balance, so it cannot be typed here.', 409],
  same_person: ['A second person must approve the typed opening balance (or the super admin).', 409],
  nothing_to_approve: ['There is no typed opening balance waiting for approval.', 409],
  opening_not_approved: ['The first statement’s typed opening balance needs a second person’s approval before it can be reconciled.', 409],
  no_opening: ['Type the opening balance of this first statement (once), then ask a second person to approve it.', 409],
  no_closing: ['Type the closing balance printed on the statement first.', 409],
  independent_source: ['The previous or current saved PDF changed or cannot confirm the balances. Refresh and review both statements.', 409],
  independent_rows: ['The current bank entries changed or include unmatched lines. Refresh and compare the PDF again.', 409],
  prior_open: ['Reconcile the previous statement first.', 409],
  prior_recheck: ['The previous statement shows Recheck. Fix and reconcile it first.', 409],
  chain_break: ['The opening balance does not match the previous statement’s closing balance.', 409],
  changed: ['Some ticked lines changed in the bank feed after they were ticked. Untick them and tick them again.', 409],
  difference: ['The difference is not 0.00 yet.', 409],
  line: ['A line cannot be ticked on this statement (pending, marked duplicate, another account, outside the dates, or already ticked on another statement). Nothing was changed.', 409],
  not_cleared: ['A line to untick is not ticked on this statement. Nothing was changed.', 409],
  line_locked: ['Open the original month and untick this line before correcting it. Locked months must be reopened first.', 409],
  not_reconciled: ['This statement is not reconciled.', 409],
  reason: ['Give a reason (at least 5 characters).', 400],
  exists: ['That account is already in the list.', 409],
  // v55.83-AHD — accepting a month from the 2025 KTC archive (acct_stmt_accept_archive)
  no_archive: ['This statement is not in a month that the 2025 KTC archive shows as reconciled for this account, so it cannot be accepted from the archive. Reconcile it by ticking its lines. Nothing was changed.', 409],
  archive_account: ['The 2025 archive is kept by the last 4 digits of a KTC bank account. This account is a card, or not the only KTC bank account with those last 4 digits, so the archive cannot be matched to it for sure. Nothing was changed.', 409],
  archive_dates: ['The statement’s dates do not line up with the 2025 archive month. Nothing was changed.', 409],
  archive_not_reconciled: ['That month is not reconciled in the 2025 archive (or its difference is not 0.00), so the statement cannot be accepted from it. Nothing was changed.', 409],
  archive_difference: ['The closing does not equal the 2025 archive closing. Nothing was changed.', 409],
  archive_opening: ['The opening typed on this statement is not the 2025 archive opening. Nothing was changed.', 409],
  archive_chain: ['The chain does not hold: the previous month’s closing is not this month’s archive opening. Nothing was changed.', 409],
  has_ticks: ['Lines are ticked on this statement. A month is reconciled either by its lines or from the archive, never both: untick them first, or reconcile it by its lines. Nothing was changed.', 409],
};
function dbAnswer(r) {
  if (r && r.ok === true) { return null; }
  var code = r && r.error ? String(r.error) : 'invalid';
  var w = WORDS[code] || ['The database refused this (' + code + '). Nothing was changed.', 409];
  var text = w[0];
  if (code === 'difference' && r && r.difference !== undefined) { text = 'The difference is ' + centsText(Number(r.difference)) + '. It must be 0.00 to reconcile.'; }
  if ((code === 'prior_open' || code === 'prior_recheck') && r && r.prior_to) { text = text.replace('the previous statement', 'the previous statement (ending ' + r.prior_to + ')').replace('The previous statement', 'The previous statement (ending ' + r.prior_to + ')'); }
  if (code === 'duplicate' && r && r.period_to) { text = 'This very PDF is already saved for this account (statement ' + r.period_from + ' to ' + r.period_to + ').'; }
  if (code === 'archive_difference' && r && r.difference !== undefined) {
    text = 'Recheck: the closing on this statement (' + centsText(Number(r.closing)) + ') is not the 2025 archive closing (' + centsText(Number(r.archive_closing)) + ') — difference ' + centsText(Number(r.difference)) + '. Nothing was changed; the month still shows Reconciled (2025 archive) with this note.';
  }
  if (code === 'archive_dates' && r && r.period_to) {
    text = 'Recheck: this statement runs ' + r.period_from + ' to ' + r.period_to + '; the 2025 archive month runs ' + r.archive_from + ' to ' + r.archive_to + '. The dates do not line up (more than ' + ARCHIVE_DATE_DAYS + ' days apart). Nothing was changed.';
  }
  if (code === 'archive_opening' && r && r.archive_opening !== undefined) {
    text = 'Recheck: the opening typed on this statement (' + centsText(Number(r.opening)) + ') is not the 2025 archive opening (' + centsText(Number(r.archive_opening)) + '). Nothing was changed.';
  }
  if (code === 'archive_chain' && r && r.archive_opening !== undefined) {
    var priorWords = r.prior_to ? 'the previous statement (ending ' + r.prior_to + ')' : 'the previous archive month' + (r.archive_prior_month ? ' (' + String(r.archive_prior_month).substring(0, 7) + ')' : '');
    text = 'Recheck: ' + priorWords + (r.prior_closing === null || r.prior_closing === undefined ? ' is not reconciled' : ' closes at ' + centsText(Number(r.prior_closing))) + ', but this month’s 2025 archive opening is ' + centsText(Number(r.archive_opening)) +
      (r.prior_closing === null || r.prior_closing === undefined ? '' : ' — difference ' + centsText(Number(r.archive_opening) - Number(r.prior_closing))) + '. The chain does not hold, so nothing was changed.';
  }
  return fail(text, w[1], { code: code });
}

async function rpc(db, name, args) {
  var r;
  try { r = await db.rpc(name, args); } catch (e) { return { fail: fail('The database could not be reached. Nothing was shown or changed.', 503) }; }
  if (r && r.error) {
    var c = r.error.code;
    if (c === 'PGRST202' || c === '42883' || c === '42P01' || c === 'PGRST205' || c === '3F000') { return { fail: fail(NOT_INSTALLED, 503, { code: 'not_installed' }) }; }
    return { fail: fail('The database could not do this right now. Nothing was changed.', 503) };
  }
  return { data: r ? r.data : null };
}
function tableMissing(e) { return !!(e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202')); }

// ── who is asking ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// access = the route's verified sign-in (authorizeBankVisibility: same origin, Bearer token, the accountant fence, super admin)
export function signInRefused(e) { return fail((e && e.status === 401) ? 'Sign in again.' : ((e && e.message) || 'Your sign-in could not be verified.'), (e && e.status) || 401); }
export async function statementIdentity(access) {
  if (!access || !access.db || !access.profileId) { return { error: 'Your sign-in could not be verified.', status: 401 }; }
  var superAdmin = access.isVerifiedSuperAdmin === true;
  var ctx = superAdmin ? { isSuperAdmin: true } : await loadUserPermissions(access.db, access.profileId);
  if (!superAdmin && (!ctx || ctx.readError)) { return { error: 'Permissions could not be read right now. Nothing was shown. Try again.', status: 503 }; }
  function has(p) { return userHasPermission(ctx, p); }
  var rights = {}; var companies = [];
  STATEMENT_COMPANIES.forEach(function (c) { rights[c] = statementRights(superAdmin, has, c); if (rights[c].view) { companies.push(c); } });
  // Per-request map. Only a verified super admin can discover or use the private bank companies.
  var names = Object.assign({}, STATEMENT_COMPANY_NAMES);
  var ids = Object.assign({}, COMPANY_IDS);
  if (superAdmin) {
    try {
      var directory = await access.db.from('acct_bank_companies').select('id,label').order('label');
      if (directory.error) throw new Error('directory');
      for (var row of directory.data || []) {
        if (!bankCompanyId(row.id)) continue;
        companies.push(row.id);
        names[row.id] = row.label;
        ids[row.id] = row.id;
        rights[row.id] = statementRights(true, has, 'ktc');
      }
    } catch (_) { return { error: 'Bank companies could not be verified. Refresh before trying again.', status: 503 }; }
  }
  var floor = null;
  if (!superAdmin && STATEMENTS_USE_VISIBILITY_WINDOW && companies.length) {
    var w = await windowFloorFor(access.db, ctx);
    if (!w || w.error) { return { error: (w && w.error) || 'The history window could not be read. Nothing was shown.', status: 503 }; }
    floor = w.floor || null;
  }
  return { db: access.db, profileId: access.profileId, superAdmin: superAdmin, rights: rights, companies: companies, names: names, ids: ids,
    canImport: superAdmin || has('bank.connections') === true,
    privateAll: superAdmin || has(PRIVATE_ACCOUNTS_PERM) === true, floor: floor };
}

// ── tickets (stateless, signed with a server-only secret; tie an upload / an open to ONE file, ONE person, a short time) ───
function ticketSecret() { var k = process.env.SUPABASE_SERVICE_ROLE_KEY; return k && String(k).length >= 8 ? String(k) : null; }
function sign(parts) { var k = ticketSecret(); return k ? createHmac('sha256', k).update('acct-stmt|' + parts.join('|')).digest('hex') : null; }
function ticketOk(ticket, parts) {
  var want = sign(parts);
  if (!want || typeof ticket !== 'string' || ticket.length !== want.length) { return false; }
  try { return timingSafeEqual(Buffer.from(ticket, 'utf8'), Buffer.from(want, 'utf8')); } catch (e) { return false; }
}

// ── payroll lines (for viewers who may not see payroll amounts) ─────────────────────────────────────────────────────────────
async function payrollTest(db) {
  var pay = await loadPayrollBills(db);
  if (!pay || pay.error) { return { error: 'The payroll list could not be read right now. Nothing was shown.' }; }
  var lines = await loadPayrollBankLines(db, pay);
  if (!lines || lines.error) { return { error: 'The payroll bank lines could not be read right now. Nothing was shown.' }; }
  var ids = lines.ids || {}; var keys = lines.payCompanyKeys || {};
  return { test: function (l) {
    if (!l) { return false; }
    if (ids[l.id]) { return true; }
    if (l.company_category && keys[l.company_category]) { return true; }
    var text = [l.name, l.merchant_name, l.category, l.hub_category, l.company_category, l.classification, l.wave_category_name].map(function (x) { return String(x || ''); }).join(' ');
    return PAYROLL_RE.test(text) || bankLineReasons(l, { payCompanyKeys: keys }).length > 0;
  } };
}

// ── JSON body ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function readBody(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type') || '')) { return { error: 'Send the request as JSON.', status: 415 }; }
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY_BYTES) { return { error: 'This request is too large.', status: 413 }; }
  var text = await req.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) { return { error: 'This request is too large.', status: 413 }; }
  try { var v = JSON.parse(text); if (!v || typeof v !== 'object' || Array.isArray(v)) { throw new Error('x'); } return { body: v }; }
  catch (e) { return { error: 'Send a valid JSON object.', status: 400 }; }
}

// ── the statement row a write is about (company, account, period) ─────────────────────────────────────────────────────────
async function statementRow(who, id) {
  if (!UUID.test(String(id || ''))) { return { fail: fail('Choose a statement.', 400) }; }
  var r = await who.db.from('acct_stmt_statements').select('id, company_id, account_key, period_from, period_to, status, revision').eq('id', id).maybeSingle();
  if (r.error) { return { fail: tableMissing(r.error) ? fail(NOT_INSTALLED, 503, { code: 'not_installed' }) : fail('The statement could not be read. Nothing was changed.', 503) }; }
  var s = r.data;
  var co = s ? companyOfId(who, s.company_id) : null;
  if (!s || !co || !who.rights[co] || !who.rights[co].view) { return { fail: fail(WORDS.statement[0], 404) }; }
  if (who.floor && s.period_from < who.floor) { return { fail: fail(WORDS.statement[0], 404) }; }
  return { s: s, company: co, rights: who.rights[co] };
}

// ── v55.83-AHD: the 2025 KTC archive beside the uploaded statements (read only) ──────────────────────────────────────────────────
// Max 12 Dec 2026: "If something was previously reconciled and I upload the statements, just leave them as previously reconciled.
// There's no need to re-reconcile them again." The archive month's status comes from tax_pack_archive_reconciliations (the grid reads
// the same rows through acct_stmt_grid) and its own opening / closing from monthly_bank_ktc_archive_statement, which gives numbers only
// for a month that is verified reconciled. Both are live and service-role only (the browser roles may not run them). A statement is
// matched to the archive month it ENDS in, for the SAME account only: KTC, a bank account, and the only KTC bank account with those
// last 4 digits (never another company, never a card). Nothing is written here; a read that fails leaves the archive status as it is
// and the comparison 'unavailable', so the screen never breaks.
export var ARCHIVE_ACCEPT_SQL = 'sql/v55-83-AHD-statement-accept-archive.sql';
export var ARCHIVE_STEP_MISSING = 'Kept as Reconciled (2025 archive). The step that also records it in the new reconciliation is not installed yet (the super admin runs ' + ARCHIVE_ACCEPT_SQL + ' once). Nothing was changed and nothing breaks.';
// v55.83-AHH — how a month was reconciled: by its lines, from the 2025 archive, on KTC's Wave record, or with a note (a difference left)
function basisOf(b) { return b === 'archive' || b === 'wave' || b === 'note' ? b : 'lines'; }
function cents(v) { if (v === null || v === undefined || v === '') { return null; } var n = Number(v); return isCents(n) ? n : null; }
async function archiveNumbers(db, ym, four) {
  var r;
  try { r = await db.rpc('monthly_bank_ktc_archive_statement', { p_month: ym + '-01', p_last_four: four }); } catch (e) { return null; }
  if (!r || r.error || !r.data || typeof r.data !== 'object' || Array.isArray(r.data)) { return null; }
  var o = cents(r.data.opening); var c = cents(r.data.closing);
  return o === null || c === null ? null : { opening_minor: o, closing_minor: c, count: Number(r.data.count) || 0 };
}
// the archive row of one account and month → { status, matched_count, difference_minor } · null (no archive month) · { error: true }
async function archiveMonthRow(db, ym, four) {
  var md = archiveMonthDates(ym); if (!md) { return null; }
  var r;
  try { r = await db.rpc('tax_pack_archive_reconciliations', { p_from: md.from, p_to: md.to }); } catch (e) { return { error: true }; }
  if (!r || r.error || !Array.isArray(r.data)) { return { error: true }; }
  var hit = r.data.filter(function (x) { return x && x.account_mask === four && String(x.month || '').substring(0, 7) === ym; })[0];
  if (!hit) { return null; }
  return { status: hit.status === 'reconciled' && cents(hit.difference_cents) === 0 ? 'reconciled' : 'needs_review', matched_count: Number(hit.matched_count) || 0, difference_minor: cents(hit.difference_cents) };
}
// the ONE KTC bank account with these last 4 digits (null: none, more than one, or only a card)
function onlyKtcBankKey(accounts, four) {
  var hits = (accounts || []).filter(function (a) { return a && (a.company === 'ktc' || a.company_id === COMPANY_IDS.ktc) && a.kind === 'bank' && a.last_four === four; });
  return hits.length === 1 ? hits[0].account_key : null;
}
// grid: archive_check on every statement of the matched account that ends in a reconciled archive month (one read of those statements'
// closings, one archive read per month that has a statement — at most 24)
async function attachArchiveChecks(who, accounts, statements, archive) {
  var want = [];
  archive.forEach(function (a) {
    if (a.status !== 'reconciled') { return; }
    var key = onlyKtcBankKey(accounts, a.last_four); if (!key) { return; }
    statements.forEach(function (s) { if (s.company === 'ktc' && s.account_key === key && String(s.period_to || '').substring(0, 7) === a.month) { want.push({ s: s, ym: a.month, four: a.last_four }); } });
  });
  if (!want.length) { return; }
  var rows = {};
  try {
    var rr = await who.db.from('acct_stmt_statements').select('*').in('id', want.map(function (w) { return w.s.id; }));
    if (rr && !rr.error) { (rr.data || []).forEach(function (x) { if (x && x.id) { rows[x.id] = x; } }); }
  } catch (e) { rows = {}; }
  // v55.83-AHF: statements a person reopened (any reopen event) are not kept green by the archive while they are open
  var reopened = {};
  try {
    var er = await who.db.from('acct_stmt_events').select('statement_id').eq('action', 'reopen').in('statement_id', want.map(function (w) { return w.s.id; }));
    if (er && !er.error) { (er.data || []).forEach(function (x) { if (x && x.statement_id) { reopened[x.statement_id] = true; } }); }
  } catch (e) { reopened = {}; }
  var keys = []; want.forEach(function (w) { var k = w.four + '|' + w.ym; if (keys.indexOf(k) < 0) { keys.push(k); } });
  var nums = {};
  await Promise.all(keys.map(function (k) { var p = k.split('|'); return archiveNumbers(who.db, p[1], p[0]).then(function (n) { nums[k] = n; }); }));
  want.forEach(function (w) {
    var row = rows[w.s.id] || null;
    w.s.archive_check = archiveCheck({ period_from: w.s.period_from, period_to: w.s.period_to, closing_minor: row ? cents(row.closing_minor) : null }, row ? nums[w.four + '|' + w.ym] : null, w.ym);
    if (row && row.reconciled_basis) { w.s.reconciled_basis = basisOf(row.reconciled_basis); }
    if (reopened[w.s.id] && (!row || row.status === 'open')) { w.s.reopened = true; w.s.status = 'open'; }
    if (row && Number.isSafeInteger(Number(row.revision))) { w.s.revision = Number(row.revision); } // for "accept the months that agree"
  });
}
// detail / upload_done: is this account THE KTC bank account of its last 4? → its last 4, or null
async function archiveAccountFour(who, co, acc, key) {
  if (co !== 'ktc' || !acc || acc.kind !== 'bank' || !/^\d{4}$/.test(String(acc.last_four || ''))) { return null; }
  var list = await rpc(who.db, 'acct_stmt_account_list', { p_companies: [COMPANY_IDS.ktc], p_private: who.privateAll });
  if (list.fail) { return null; }
  return onlyKtcBankKey(list.data, acc.last_four) === key ? acc.last_four : null;
}
// one statement (or its previous one) against the archive month it ends in → null when that month has no archive row for this account
async function archiveFor(who, four, periodFrom, periodTo, closing) {
  if (!four || !periodTo) { return null; }
  var ym = String(periodTo).substring(0, 7);
  if (who.floor && ym + '-01' < who.floor) { return null; }
  var row = await archiveMonthRow(who.db, ym, four);
  if (!row) { return null; }
  if (row.error) { return { month: ym, reconciled: null, unavailable: true, check: null }; }
  if (row.status !== 'reconciled') { return { month: ym, reconciled: false, matched_count: row.matched_count, difference_minor: row.difference_minor, check: null }; }
  var nums = await archiveNumbers(who.db, ym, four);
  return { month: ym, reconciled: true, matched_count: row.matched_count, difference_minor: 0, opening_minor: nums ? nums.opening_minor : null, closing_minor: nums ? nums.closing_minor : null,
    check: archiveCheck({ period_from: periodFrom, period_to: periodTo, closing_minor: cents(closing) }, nums, ym) };
}
async function statementBasis(who, id) {
  try {
    var r = await who.db.from('acct_stmt_statements').select('*').eq('id', id).maybeSingle();
    return r && !r.error && r.data ? r.data : null;
  } catch (e) { return null; }
}

// ── actions ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function gridAction(who, manifest) {
  var ids = who.companies.map(function (c) { return who.ids[c]; });
  var g = await rpc(who.db, 'acct_stmt_grid', { p_companies: ids, p_private: who.privateAll, p_from: GRID_FROM, p_to: GRID_TO, p_floor: who.floor });
  if (g.fail) { return g.fail; }
  var d = g.data || {};
  var accounts = (d.accounts || []).map(function (a) {
    var co = companyOfId(who, a.company_id);
    return { company: co, account_key: a.account_key, kind: a.kind, last_four: a.last_four, bank_name: maskDigits(a.bank_name || ''),
      currency: a.currency || null, source: a.source, payroll_account: a.payroll_account === true };
  }).filter(function (a) { return a.company && who.rights[a.company] && who.rights[a.company].view; });
  var statements = (d.statements || []).map(function (s) {
    return { id: s.id, company: companyOfId(who, s.company_id), account_key: s.account_key, period_from: s.period_from, period_to: s.period_to,
      effective: s.effective, files: Number(s.files) || 0, has_closing: s.has_closing === true, reconciled_at: s.reconciled_at || null };
  }).filter(function (s) { return s.company && who.rights[s.company].view; });
  if (manifest) {
    var selected = new Set(manifest.accounts);
    var allowed = new Map(accounts.filter(function (a) {
      return who.rights[a.company].payroll && selected.has(a.company + '|' + a.account_key);
    }).map(function (a) { return [a.company + '|' + a.account_key, a]; }));
    var match = new Map(statements.filter(function (s) {
      return s.files > 0 && s.period_to >= manifest.from && s.period_to <= manifest.to && allowed.has(s.company + '|' + s.account_key);
    }).map(function (s) { return [s.id, s]; }));
    var matches = Array.from(match.keys());
    var files = [];
    for (var start = 0; start < matches.length; start += 60) {
      var targets = matches.slice(start, start + 60);
      for (var offset = 0; ; offset += 1000) {
        var result = await who.db.from('acct_stmt_files').select('id, statement_id, bytes')
          .in('statement_id', targets).order('id').range(offset, offset + 999);
        if (result.error || !Array.isArray(result.data)) { return fail('The archived PDFs could not be listed.', 503); }
        result.data.forEach(function (f) {
          var s = match.get(f.statement_id);
          if (!s) { return; }
          var a = allowed.get(s.company + '|' + s.account_key);
          files.push({ id: f.id, bytes: Number(f.bytes), company: s.company, account_key: s.account_key,
            bank: a.bank_name, last_four: a.last_four, period_from: s.period_from, period_to: s.period_to });
        });
        if (result.data.length < 1000) { break; }
      }
    }
    return json({ ok: true, files: files });
  }
  var archive = who.rights.ktc && who.rights.ktc.view ? (d.archive || []).map(function (a) {
    return { company: 'ktc', last_four: /^\d{4}$/.test(String(a.account_mask || '')) ? a.account_mask : null, month: String(a.month || '').substring(0, 7),
      status: a.status === 'reconciled' ? 'reconciled' : 'needs_review', matched_count: Number(a.matched_count) || 0, difference_minor: Number(a.difference_cents) || 0 };
  }).filter(function (a) { return a.last_four && /^\d{4}-\d{2}$/.test(a.month); }) : [];
  await attachArchiveChecks(who, accounts, statements, archive); // v55.83-AHD
  return json({ ok: true, from: GRID_FROM, to: GRID_TO, floor: who.floor, super_admin: who.superAdmin,
    companies: who.companies.map(function (c) { return { key: c, name: who.names[c], rights: who.rights[c] }; }),
    accounts: accounts, statements: statements, archive: archive });
}

function sanitizeEvent(e, payroll) {
  var a = e.after || {}; var b = e.before || {}; var after = null; var before = null;
  if (e.action === 'line_fix' && /^feed_/.test(a.kind || '')) {
    return { id: e.id, action: e.action, at: e.at, actor_name: e.actor_name || null,
      before: payroll ? { counts_on: b.counts_on, amount_minor: b.amount_minor } : null,
      after: payroll ? { kind: a.kind, counts_on: a.counts_on, amount_minor: a.amount_minor,
        reason: maskDigits(a.reason || ''), line_id: a.line_id } : { kind: 'protected' } };
  }
  if (e.action === 'tick') {
    after = { added: Array.isArray(a.added) ? a.added.length : 0, removed: Array.isArray(a.removed) ? a.removed.length : 0, source: a.source || null, cleared_count: a.cleared_count };
    if (payroll) { after.cleared_sum_minor = a.cleared_sum_minor; before = { cleared_count: b.cleared_count, cleared_sum_minor: b.cleared_sum_minor }; }
  } else if (e.action === 'file') { after = { bytes: a.bytes }; }
  else if (e.action === 'open_file') { after = null; }
  else {
    var keep = ['period_from', 'period_to', 'closing_minor', 'closing_source', 'opening_minor', 'opening_source', 'status', 'reason', 'difference_minor', 'released', 'basis', 'month', 'kind', 'counts_on', 'note', 'fix_id', 'undo_of'];
    after = {}; before = {};
    keep.forEach(function (k) { if (a[k] !== undefined) { after[k] = typeof a[k] === 'string' ? maskDigits(a[k]) : a[k]; } if (b[k] !== undefined) { before[k] = typeof b[k] === 'string' ? maskDigits(b[k]) : b[k]; } });
  }
  return { id: e.id, action: e.action, at: e.at, actor_name: e.actor_name || null, before: before, after: after };
}

async function detailAction(who, body) {
  if (!UUID.test(String(body.statement_id || ''))) { return fail('Choose a statement.', 400); }
  var r = await rpc(who.db, 'acct_stmt_detail', { p_statement: body.statement_id, p_private: who.privateAll, p_floor: who.floor });
  if (r.fail) { return r.fail; }
  var d = r.data;
  var co = d && d.statement ? companyOfId(who, d.statement.company_id) : null;
  if (!d || !co || !who.rights[co].view) { return fail(WORDS.statement[0], 404); }
  var rights = who.rights[co];
  var st = d.statement; var acc = d.account || {}; var prior = d.prior || null;
  var hide = null;
  if (!rights.payroll) {
    if (acc.payroll_account === true) { hide = { test: function () { return true; } }; }
    else { hide = await payrollTest(who.db); if (hide.error) { return fail(hide.error, 503); } }
  }
  var cleared = [];
  var lines = (d.lines || []).map(function (l) {
    var hidden = !!(hide && hide.test(l));
    var amount = typeof l.amount === 'number' ? l.amount : (l.amount === null || l.amount === undefined ? null : Number(l.amount));
    var ca = l.cleared_amount === null || l.cleared_amount === undefined ? null : Number(l.cleared_amount);
    if (l.cleared) { cleared.push({ amount: ca }); }
    var changed = !!(l.cleared && (ca !== amount || String(l.cleared_date || '') !== String(l.date || '') || l.pending === true || l.duplicate === true));
    return { id: l.id, date: l.date, amount: hidden ? null : amount, payroll_hidden: hidden, text: hidden ? PAYROLL_HIDDEN : maskDigits([l.name, l.merchant_name && l.merchant_name !== l.name ? l.merchant_name : ''].filter(Boolean).join(' · ')).substring(0, 160),
      pending: l.pending === true, duplicate: l.duplicate === true, cleared: l.cleared || null, cleared_amount: hidden ? null : ca, cleared_date: l.cleared_date || null,
      changed: changed, later_statement_to: l.later_statement_to || null, correction: hidden ? null : l.correction || null,
      in_period: !!(l.date && l.date >= st.period_from && l.date <= st.period_to) };
  });
  // outstanding at the statement's end: in the Hub, dated up to the end, not ticked here, not pending, not a duplicate (worked out here,
  // payroll included, so the report balances for every viewer)
  var outstanding = { in: 0, out: 0, count: 0 };
  (d.lines || []).forEach(function (l) {
    var amt = l.amount === null || l.amount === undefined ? null : Number(l.amount);
    if (l.cleared || l.pending === true || l.duplicate === true || amt === null || !l.date || l.date > st.period_to) { return; }
    outstanding.count++; if (amt > 0) { outstanding.in += amt; } else { outstanding.out -= amt; }
  });
  var missing = (d.missing_lines || []).map(function (m) { cleared.push({ amount: Number(m.amount) }); return { id: m.id, date: m.date, amount: rights.payroll ? Number(m.amount) : null }; });
  var reconciled = st.status === 'reconciled';
  var opening = reconciled ? st.opening_minor : (prior ? prior.closing_minor : st.opening_minor);
  var sum = reconcileSum(acc.kind === 'card' ? 'card' : 'bank', opening === null || opening === undefined ? null : Number(opening), st.closing_minor === null || st.closing_minor === undefined ? null : Number(st.closing_minor), cleared);
  var chainBreak = !!(prior && st.opening_minor !== null && st.opening_minor !== undefined && prior.closing_minor !== null && Number(st.opening_minor) !== Number(prior.closing_minor));
  var priorVerified = false;
  if (prior && prior.status === 'open' && prior.effective === 'open' && rights.reconcile && rights.payroll && st.status === 'open') {
    var checks = await Promise.all([
      who.db.from('acct_stmt_statements').select('closing_source,closing_minor,status').eq('id', prior.id)
        .eq('company_id', st.company_id).eq('account_key', st.account_key).maybeSingle(),
      who.db.from('acct_stmt_files').select('id').eq('statement_id', prior.id)
        .eq('company_id', st.company_id).eq('account_key', st.account_key)
        .eq('period_from', prior.period_from).eq('period_to', prior.period_to).limit(1)
    ]);
    var saved = checks[0].data;
    priorVerified = !!(!checks[0].error && !checks[1].error && saved && saved.status === 'open' &&
      saved.closing_source === 'read' && saved.closing_minor === prior.closing_minor && checks[1].data && checks[1].data.length);
  }
  var gap = !!(prior && prior.period_to && addDays(prior.period_to, 1) !== st.period_from);
  var files = (d.files || []).map(function (f) { return { id: f.id, bytes: Number(f.bytes) || 0, sha256: f.sha256, uploaded_at: f.uploaded_at, uploaded_by_name: f.uploaded_by_name || null }; });
  // v55.83-AHD — the 2025 KTC archive month this statement ends in (same account only), and the previous statement's, so a previous
  // month the archive keeps as reconciled is not called "not reconciled"
  var four = await archiveAccountFour(who, co, acc, st.account_key);
  var archive = four ? await archiveFor(who, four, st.period_from, st.period_to, st.closing_minor) : null;
  var priorArchive = four && prior && prior.status !== 'reconciled' ? await archiveFor(who, four, prior.period_from, prior.period_to, prior.closing_minor) : null;
  var basisRow = st.status === 'reconciled' ? await statementBasis(who, st.id) : null;
  var basis = basisRow && basisRow.reconciled_basis ? basisOf(basisRow.reconciled_basis) : (st.status === 'reconciled' ? 'lines' : null);
  if (archive) {
    archive.accepted = basis === 'archive';
    archive.can_accept = !!(rights.reconcile && st.status === 'open' && archive.reconciled === true && archive.check && archive.check.state === 'agrees');
  }
  return json({ ok: true, company: co, company_name: who.names[co], rights: rights, can_reopen: mayReopen(rights, st.effective) && st.status === 'reconciled', can_open_pdf: rights.payroll === true,
    archive: archive, prior_archive: priorArchive,
    statement: { id: st.id, account_key: st.account_key, period_from: st.period_from, period_to: st.period_to, status: st.status, effective: st.effective, reconciled_basis: basis,
      reconciled_note: basis === 'note' && basisRow && basisRow.reconciled_note ? maskDigits(String(basisRow.reconciled_note)) : null,
      opening_minor: st.opening_minor === null || st.opening_minor === undefined ? null : Number(st.opening_minor), opening_source: st.opening_source || null, opening_by_name: st.opening_by_name || null, opening_at: st.opening_at || null,
      opening_approved_by_name: st.opening_approved_by_name || null, opening_approved_at: st.opening_approved_at || null, opening_typed_by_me: !!(st.opening_by && st.opening_by === who.profileId),
      closing_minor: st.closing_minor === null || st.closing_minor === undefined ? null : Number(st.closing_minor), closing_source: st.closing_source || null, closing_by_name: st.closing_by_name || null, closing_at: st.closing_at || null,
      reconciled_at: st.reconciled_at || null, reconciled_by_name: st.reconciled_by_name || null, void_reason: st.void_reason ? maskDigits(st.void_reason) : null,
      revision: Number(st.revision) || 0, changed_lines: Number(st.changed_lines) || 0,
      reopened: st.status === 'open' && (d.events || []).some(function (e) { return e && e.action === 'reopen'; }) },
    account: { company: co, account_key: acc.account_key, kind: acc.kind, last_four: acc.last_four, bank_name: maskDigits(acc.bank_name || ''), currency: acc.currency || null, source: acc.source, payroll_account: acc.payroll_account === true },
    prior: prior ? { id: prior.id, period_from: prior.period_from, period_to: prior.period_to, closing_minor: prior.closing_minor === null ? null : Number(prior.closing_minor), status: prior.status, effective: prior.effective, verified_pdf: priorVerified } : null,
    first_statement: !prior, chain_break: chainBreak, gap: gap, window: d.window || null,
    sum: sum, outstanding: outstanding, report: reportFigures(acc.kind === 'card' ? 'card' : 'bank', sum, outstanding), payroll_hidden_count: lines.filter(function (l) { return l.payroll_hidden; }).length,
    line_count: Number(d.line_count) || 0, too_many_lines: Number(d.line_count) > MAX_TICK,
    lines: lines, missing_lines: missing, files: files,
    events: (d.events || []).map(function (e) { return sanitizeEvent(e, rights.payroll === true); }) });
}

function checkPeriod(who, from, to) {
  if (!realDate(from) || !realDate(to) || from > to || daysBetween(from, to) > 400 || from < '2020-01-01') { return dbAnswer({ error: 'period' }); }
  if (who.floor && from < who.floor) { return fail('This period starts before the history you may see (' + who.floor + ').', 403); }
  return null;
}
async function accountVisible(who, cid, key) {
  var r = await rpc(who.db, 'acct_stmt_account_list', { p_companies: [cid], p_private: who.privateAll });
  if (r.fail) { return { fail: r.fail }; }
  var hit = (r.data || []).filter(function (a) { return a.account_key === key && a.company_id === cid; })[0];
  return hit ? { account: hit } : { fail: fail(WORDS.account[0], 403) };
}

async function uploadStart(who, body) {
  var co = String(body.company || '');
  if (who.companies.indexOf(co) < 0 || !who.rights[co].view) { return fail('This company is outside your access.', 403); }
  if (!who.rights[co].upload) { return fail('Adding statements is for the super admin and the accountants switched on for this company’s bank statements.', 403); }
  var key = String(body.account_key || ''); if (!ACCOUNT_KEY.test(key)) { return fail('Choose an account.', 400); }
  var sha = String(body.sha256 || '').toLowerCase(); var bytes = body.bytes;
  if (!/^[0-9a-f]{64}$/.test(sha) || !Number.isSafeInteger(bytes) || bytes < 5 || bytes > MAX_PDF_BYTES) { return fail('Choose a PDF of at most 50 MB.', 400); }
  var cid = who.ids[co];
  var sid = body.statement_id ? String(body.statement_id) : null;
  var from = body.period_from; var to = body.period_to;
  if (sid) {
    var sr = await statementRow(who, sid); if (sr.fail) { return sr.fail; }
    if (sr.s.company_id !== cid || sr.s.account_key !== key) { return fail(WORDS.statement[0], 404); }
    if (sr.s.status === 'void') { return dbAnswer({ error: 'void' }); }
    from = sr.s.period_from; to = sr.s.period_to;
  }
  var bad = checkPeriod(who, from, to); if (bad) { return bad; }
  var av = await accountVisible(who, cid, key); if (av.fail) { return av.fail; }
  // the same PDF twice, or dates that overlap another statement: refused BEFORE anything is uploaded
  var dup = await who.db.from('acct_stmt_files').select('id, statement_id, period_from, period_to').eq('company_id', cid).eq('account_key', key).eq('sha256', sha).limit(5);
  if (dup.error) { return tableMissing(dup.error) ? fail(NOT_INSTALLED, 503, { code: 'not_installed' }) : fail('The saved statements could not be read. Nothing was changed.', 503); }
  if ((dup.data || []).length) {
    var sts = await who.db.from('acct_stmt_statements').select('id, status').in('id', dup.data.map(function (x) { return x.statement_id; }));
    if (sts.error) { return fail('The saved statements could not be read. Nothing was changed.', 503); }
    var live = (sts.data || []).filter(function (x) { return x.status !== 'void'; }).map(function (x) { return x.id; });
    var hit = dup.data.filter(function (x) { return live.indexOf(x.statement_id) >= 0; })[0];
    if (hit) { return dbAnswer({ error: 'duplicate', period_from: hit.period_from, period_to: hit.period_to }); }
  }
  if (!sid) {
    var ov = await who.db.from('acct_stmt_statements').select('id, period_from, period_to, status').eq('company_id', cid).eq('account_key', key).neq('status', 'void').lte('period_from', to).gte('period_to', from);
    if (ov.error) { return fail('The saved statements could not be read. Nothing was changed.', 503); }
    var clash = (ov.data || []).filter(function (x) { return !(x.period_from === from && x.period_to === to); });
    if (clash.length) { return dbAnswer({ error: 'overlap' }); }
  }
  var fileId = randomUUID();
  var path = co + '/' + fileId + '.pdf';
  var expires = Math.floor(Date.now() / 1000) + UPLOAD_TICKET_SECONDS;
  var ticket = sign(['up', fileId, co, key, who.profileId, from, to, sha, String(bytes), String(sid || ''), String(expires)]);
  if (!ticket) { return fail('The server is missing its signing key. Nothing was changed.', 503); }
  var up;
  try { up = await who.db.storage.from(STATEMENT_BUCKET).createSignedUploadUrl(path); } catch (e) { up = { error: e }; }
  if (!up || up.error || !up.data || !up.data.token) {
    var m = String((up && up.error && (up.error.message || up.error.error)) || '');
    return fail(/not.?found|bucket/i.test(m) ? NOT_INSTALLED : 'The upload place could not be made right now. Nothing was changed.', 503);
  }
  return json({ ok: true, bucket: STATEMENT_BUCKET, path: path, token: up.data.token, file_id: fileId, period_from: from, period_to: to, ticket: ticket, expires_at: expires });
}

async function readObject(db, path) {
  var r;
  try { r = await db.storage.from(STATEMENT_BUCKET).download(path); } catch (e) { return { error: 'read' }; }
  if (!r || r.error || !r.data) { return { error: 'missing' }; }
  try { var ab = await r.data.arrayBuffer(); return { buf: Buffer.from(ab) }; } catch (e2) { return { error: 'read' }; }
}
function looksLikePdf(buf) { var head = buf.subarray(0, Math.min(buf.length, 1024)).toString('latin1'); return head.indexOf('%PDF-') >= 0; }

async function uploadDone(who, body) {
  var co = String(body.company || '');
  if (who.companies.indexOf(co) < 0 || !who.rights[co].upload) { return fail('Adding statements is for the super admin and the accountants switched on for this company’s bank statements.', 403); }
  var fileId = String(body.file_id || ''); var key = String(body.account_key || ''); var sha = String(body.sha256 || '').toLowerCase();
  var bytes = body.bytes; var expires = Number(body.expires_at); var sid = body.statement_id ? String(body.statement_id) : '';
  if (!UUID.test(fileId) || !ACCOUNT_KEY.test(key) || !/^[0-9a-f]{64}$/.test(sha) || !Number.isSafeInteger(bytes)) { return fail('Something in the request is not valid. Nothing was saved.', 400); }
  if (!ticketOk(body.ticket, ['up', fileId, co, key, who.profileId, String(body.period_from), String(body.period_to), sha, String(bytes), sid, String(expires)])) { return fail('This upload was not started by you here. Start again. Nothing was saved.', 403); }
  if (!(expires > Math.floor(Date.now() / 1000))) { return fail('The upload took too long. Start again. Nothing was saved.', 409); }
  var bad = checkPeriod(who, body.period_from, body.period_to); if (bad) { return bad; }
  var closing = body.closing_minor === null || body.closing_minor === undefined || body.closing_minor === '' ? null : body.closing_minor;
  if (closing !== null && !isCents(closing)) { return fail('The closing balance is not a valid amount.', 400); }
  var source = closing === null ? null : (body.closing_source === 'read' ? 'read' : 'typed');
  var path = co + '/' + fileId + '.pdf';
  var obj = await readObject(who.db, path);
  if (obj.error) { return fail(obj.error === 'missing' ? 'The PDF did not arrive in the private store. Upload it again.' : 'The PDF could not be read back. Nothing was saved.', obj.error === 'missing' ? 409 : 503); }
  if (obj.buf.length !== bytes) { return fail('The file that arrived is not the one chosen (size differs). Nothing was saved.', 409); }
  if (!looksLikePdf(obj.buf)) { return fail('That file is not a PDF. Nothing was saved.', 400); }
  var got = createHash('sha256').update(obj.buf).digest('hex');
  if (got !== sha) { return fail('The file that arrived is not the one chosen (fingerprint differs). Nothing was saved.', 409); }
  var r = await rpc(who.db, 'acct_stmt_file_add', { p_company: who.ids[co], p_account_key: key, p_private: who.privateAll, p_statement: sid || null,
    p_from: body.period_from, p_to: body.period_to, p_closing: closing, p_closing_source: source, p_file: fileId, p_path: path, p_sha256: got, p_bytes: obj.buf.length, p_actor: who.profileId });
  if (r.fail) { return r.fail; }
  var no = dbAnswer(r.data); if (no) { return no; }
  var after = await afterUpload(who, co, key, r.data.statement_id, r.data.created === true, closing);
  return json(Object.assign({ ok: true, statement_id: r.data.statement_id, file_id: fileId, created: r.data.created === true }, after));
}

// v55.83-AHD — after a PDF is saved (read only; the upload itself is already done and is never undone here):
//   · status / revision of the statement as it is now. A PDF added to a statement that is already reconciled leaves it reconciled
//     (acct_stmt_file_add never touches the status);
//   · closing_note when the PDF added to an existing statement shows another closing than the one saved (the saved closing is kept;
//     nothing is changed — the note says what differs);
//   · archive: how the statement compares with the 2025 KTC archive month it ends in (same account only), so the screen can accept it
//     from the archive when the numbers agree, or show "Recheck" with the difference when they do not.
async function afterUpload(who, co, key, sid, created, sentClosing) {
  var out = { status: null, revision: null, reconciled_basis: null, closing_note: null, archive: null };
  try {
    var row = await statementBasis(who, sid);
    if (!row) { return out; }
    out.status = row.status || null; out.revision = Number.isSafeInteger(Number(row.revision)) ? Number(row.revision) : null;
    out.reconciled_basis = row.status === 'reconciled' ? basisOf(row.reconciled_basis) : null;
    var saved = cents(row.closing_minor);
    if (!created && sentClosing !== null) {
      if (saved === null) {
        out.closing_note = { saved_minor: null, pdf_minor: sentClosing, difference_minor: null, text: 'This statement has no closing balance saved; the PDF just added shows ' + centsText(sentClosing) + '. Nothing was changed: type it on the statement if it is right.' };
      } else if (saved !== sentClosing) {
        out.closing_note = { saved_minor: saved, pdf_minor: sentClosing, difference_minor: sentClosing - saved,
          text: 'Recheck: the PDF just added shows a closing of ' + centsText(sentClosing) + '; the statement’s saved closing is ' + centsText(saved) + ' (difference ' + centsText(sentClosing - saved) + '). Nothing was changed: the statement keeps its closing' + (row.status === 'reconciled' ? ' and stays Reconciled.' : '.') };
      }
    }
    if (co === 'ktc') {
      var av = await rpc(who.db, 'acct_stmt_account_list', { p_companies: [COMPANY_IDS.ktc], p_private: who.privateAll });
      var acc = av.fail ? null : (av.data || []).filter(function (a) { return a && a.account_key === key; })[0] || null;
      var four = acc && acc.kind === 'bank' && /^\d{4}$/.test(String(acc.last_four || '')) && onlyKtcBankKey(av.data, acc.last_four) === key ? acc.last_four : null;
      out.archive = four ? await archiveFor(who, four, row.period_from, row.period_to, row.closing_minor) : null;
    }
  } catch (e) { /* the PDF is saved; this extra read never turns a save into an error */ }
  return out;
}

// v55.83-AHD — accept a statement as reconciled from the 2025 KTC archive. The database (acct_stmt_accept_archive) checks every
// condition itself; the Hub server only checks the sign-in, the company and the right to reconcile, and turns its answer into words.
async function acceptArchive(who, body) {
  var sr = await statementRow(who, body.statement_id); if (sr.fail) { return sr.fail; }
  if (!sr.rights.reconcile) { return fail('Accepting a month from the 2025 archive is for the people who may reconcile: the super admin and the accountants switched on for this company’s bank statements.', 403); }
  var rev = body.revision;
  if (!Number.isSafeInteger(rev) || rev < 0) { return fail('Reload the statement and try again.', 400); }
  if (sr.company !== 'ktc') { return dbAnswer({ error: 'no_archive' }); }
  var r;
  try { r = await who.db.rpc('acct_stmt_accept_archive', { p_statement: sr.s.id, p_revision: rev, p_actor: who.profileId, p_private: who.privateAll }); }
  catch (e) { return fail('The database could not be reached. Nothing was changed.', 503); }
  if (r && r.error) {
    var c = r.error.code;
    if (c === 'PGRST202' || c === '42883' || c === '42703' || c === 'PGRST204') { return fail(ARCHIVE_STEP_MISSING, 503, { code: 'archive_not_installed' }); }
    return fail('The database could not do this right now. Nothing was changed.', 503);
  }
  var no = dbAnswer(r ? r.data : null); if (no) { return no; }
  return json({ ok: true, revision: r.data.revision, basis: 'archive' });
}

async function autoReconcileAction(who, body) {
  var sr = await statementRow(who, body.statement_id); if (sr.fail) { return sr.fail; }
  if (!sr.rights.reconcile || !sr.rights.payroll) { return fail('Automatic reconciliation requires permission to reconcile and read all statement lines for this company.', 403); }
  var response = await detailAction(who, body);
  if (!response.ok) { return response; }
  var d = await response.json();
  if (d.statement.revision !== body.revision) { return dbAnswer({ error: 'revision' }); }
  if (!d.files.length) { return fail('Save the statement PDF first.', 409); }
  if (d.archive && d.archive.reconciled) { return fail('This month remains reconciled from the archive. Use Accept from the archive when its figures agree.', 409); }
  if (body.confirmed_match !== undefined && !sameStatementFix(body.confirmed_match, exactStatementFix(body.read, d))) {
    return fail('The statement or matching entries changed. Compare again before confirming.', 409, { code: 'revision' });
  }
  var plan = autoReconcilePlan(body.read, d);
  if (!plan.ok) { return fail('Recheck: ' + plan.reasons.join('; '), 409, { code: 'auto_recheck', reasons: plan.reasons }); }
  var selected = new Set(plan.add);
  if (plan.independent && !d.files.some(function (f) { return f.id === body.read.fileId; })) {
    return dbAnswer({ error: 'independent_source' });
  }
  var result = await who.db.rpc(plan.independent ? 'acct_stmt_auto_independent' : 'acct_stmt_auto_reconcile', {
    ...(plan.independent ? { p_prior: d.prior.id, p_pdf: body.read.fileId } : {}),
    p_statement: sr.s.id, p_revision: body.revision, p_actor: who.profileId, p_private: who.privateAll,
    p_lines: d.lines.filter(function (l) { return selected.has(l.id); }).map(function (l) { return { id: l.id, date: l.date, amount: l.amount }; }),
    p_opening: body.read.opening, p_closing: body.read.closing
  });
  if (result.error) { return fail('Automatic reconciliation was not confirmed. Refresh the statement to check its saved status before retrying.', 503, { lost: true }); }
  var no = dbAnswer(result.data); if (no) { return no; }
  return json({ ok: true, revision: result.data.revision, count: result.data.count });
}

async function writeAction(who, body, action) {
  var sr = await statementRow(who, body.statement_id); if (sr.fail) { return sr.fail; }
  var rights = sr.rights;
  var rev = body.revision;
  if (!Number.isSafeInteger(rev) || rev < 0) { return fail('Reload the statement and try again.', 400); }
  var base = { p_statement: sr.s.id, p_revision: rev, p_actor: who.profileId, p_private: who.privateAll };
  var name; var args;
  if (action === 'correct_line') {
    if (!rights.reconcile || !rights.payroll) { return fail('You need permission to reconcile and see all lines on this account.', 403); }
    var why = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!UUID.test(String(body.line_id || '')) || !['edit', 'remove', 'restore'].includes(body.mode) ||
        ![null, 'edited', 'removed'].includes(body.expected_state) || !realDate(body.expected_day) || !isCents(body.expected_minor) ||
        why.length < 10 || why.length > 300) { return fail('Select a line and explain the change in 10 to 300 characters.', 400); }
    if (body.mode === 'edit' && (!isCents(body.minor) || body.minor === 0 || !realDate(body.day) ||
        body.day < sr.s.period_from || body.day > sr.s.period_to)) { return fail('Use a nonzero amount and a date within this statement.', 400); }
    var response = await detailAction(who, body);
    if (!response.ok) { return response; }
    var detail = await response.json();
    if (detail.statement.revision !== rev) { return dbAnswer({ error: 'revision' }); }
    var line = detail.lines.find(function (l) { return l.id === body.line_id; });
    if (!line || line.payroll_hidden || line.pending || line.cleared || line.later_statement_to ||
        (line.duplicate && line.correction !== 'removed') || (detail.archive && detail.archive.reconciled)) {
      return dbAnswer({ error: 'line_locked' });
    }
    name = 'acct_stmt_correct_line';
    args = Object.assign({}, base, { p_line: line.id, p_mode: body.mode, p_day: body.mode === 'edit' ? body.day : null,
      p_minor: body.mode === 'edit' ? body.minor : null, p_expected_day: body.expected_day, p_expected_minor: body.expected_minor,
      p_expected_state: body.expected_state, p_reason: why, p_floor: who.floor || null });
  } else if (action === 'set_closing' || action === 'set_opening') {
    if (!rights.reconcile) { return fail('Balances are typed by the super admin and the accountants switched on for this company’s bank statements.', 403); }
    var minor = body.minor; if (!isCents(minor)) { return fail('Type a valid amount.', 400); }
    name = 'acct_stmt_set_balance';
    args = Object.assign({}, base, { p_which: action === 'set_closing' ? 'closing' : 'opening', p_minor: minor, p_source: action === 'set_closing' && body.source === 'read' ? 'read' : 'typed' });
  } else if (action === 'approve_opening') {
    if (!rights.approve) { return fail('Approving an opening balance is for the super admin and the accountants switched on for this company’s bank statements.', 403); }
    name = 'acct_stmt_approve_opening'; args = Object.assign({}, base, { p_super: who.superAdmin === true });
  } else if (action === 'tick') {
    if (!rights.reconcile) { return fail('Ticking is for the super admin and the accountants switched on for this company’s bank statements.', 403); }
    var add = Array.isArray(body.add) ? body.add : []; var remove = Array.isArray(body.remove) ? body.remove : [];
    if (add.length + remove.length === 0 || add.length > MAX_TICK || remove.length > MAX_TICK || add.concat(remove).some(function (x) { return !UUID.test(String(x || '')); })) { return fail('Choose the lines to tick.', 400); }
    name = 'acct_stmt_tick'; args = Object.assign({}, base, { p_add: add.length ? add : null, p_remove: remove.length ? remove : null, p_source: body.source === 'auto' ? 'auto' : 'manual' });
  } else if (action === 'reconcile') {
    if (!rights.reconcile) { return fail('Reconciling is for the super admin and the accountants switched on for this company’s bank statements.', 403); }
    name = 'acct_stmt_reconcile'; args = base;
  } else if (action === 'reopen') {
    var reason = String(body.reason || '').trim().substring(0, 300);
    if (!rights.manage) {
      if (!rights.reconcile) { return fail('Reopening is for the super admin (and, for a statement that shows Recheck, the accountants switched on for this company).', 403); }
      var eff = await rpc(who.db, 'acct_stmt_detail', { p_statement: sr.s.id, p_private: who.privateAll, p_floor: who.floor });
      if (eff.fail) { return eff.fail; }
      if (!eff.data || !eff.data.statement || !mayReopen(rights, eff.data.statement.effective)) { return fail('Only the super admin can reopen a statement that is still Reconciled. A statement that shows Recheck can be reopened by its accountant.', 403); }
    }
    name = 'acct_stmt_reopen'; args = Object.assign({}, base, { p_reason: reason });
  } else if (action === 'void') {
    if (!rights.manage) { return fail('Voiding a statement is for the super admin.', 403); }
    name = 'acct_stmt_void'; args = Object.assign({}, base, { p_reason: String(body.reason || '').trim().substring(0, 300) });
  } else { return fail('Unknown action.', 400); }
  var r = await rpc(who.db, name, args);
  if (r.fail) { return r.fail; }
  var no = dbAnswer(r.data); if (no) { return no; }
  return json(Object.assign({ ok: true }, { revision: r.data.revision, added: r.data.added, removed: r.data.removed }));
}

async function addAccount(who, body) {
  if (!who.superAdmin) { return fail('Adding an account that is not in the bank feed is for the super admin.', 403); }
  var co = String(body.company || ''); if (who.companies.indexOf(co) < 0) { return fail('Choose a registered company.', 400); }
  var kind = body.kind === 'card' ? 'card' : (body.kind === 'bank' ? 'bank' : null);
  var four = String(body.last_four || ''); var name = String(body.bank_name || '').trim().replace(/\s+/g, ' ');
  if (!kind || !/^\d{4}$/.test(four)) { return fail('Give the kind (bank or card) and the LAST 4 digits only.', 400); }
  if (!name || name.length > 60 || /\d{5,}/.test(name)) { return fail('Give the bank’s name (no account numbers).', 400); }
  var cur = /^[A-Z]{3}$/.test(String(body.currency || '')) ? body.currency : 'USD';
  var r = await rpc(who.db, 'acct_stmt_add_manual_account', { p_id: randomUUID(), p_company: who.ids[co], p_kind: kind, p_last_four: four, p_bank_name: name, p_currency: cur, p_private: bankCompanyId(co) || body.is_private === true, p_actor: who.profileId });
  if (r.fail) { return r.fail; }
  var no = dbAnswer(r.data); if (no) { return no; }
  return json({ ok: true, account_key: r.data.account_key });
}

async function fileForOpen(who, fileId) {
  if (!UUID.test(String(fileId || ''))) { return { fail: fail('Choose a file.', 400) }; }
  var r = await rpc(who.db, 'acct_stmt_file_for_open', { p_file: fileId, p_private: who.privateAll, p_floor: who.floor });
  if (r.fail) { return { fail: r.fail }; }
  var f = r.data; var co = f ? companyOfId(who, f.company_id) : null;
  if (!f || !co || !who.rights[co].view) { return { fail: fail('That file is not there, or it is outside your access.', 404) }; }
  if (!who.rights[co].payroll) { return { fail: fail(NO_PAYROLL_PDF, 403, { code: 'payroll' }) }; }
  if (!/^(ktc|nextrade|rtm|bc_[0-9a-f]{32})\/[0-9a-f-]{36}\.pdf$/.test(String(f.storage_path || '')) || f.storage_path.indexOf(co + '/') !== 0) { return { fail: fail('That file cannot be opened.', 409) }; }
  return { f: f, company: co };
}

async function openStart(who, body) {
  var ff = await fileForOpen(who, body.file_id); if (ff.fail) { return ff.fail; }
  // the open is written down BEFORE a single byte is sent
  var log = await rpc(who.db, 'acct_stmt_log_open', { p_file: ff.f.file_id, p_actor: who.profileId });
  if (log.fail) { return log.fail; }
  if (log.data !== true) { return fail('The open could not be written down, so the file was not sent.', 503); }
  var bytes = Number(ff.f.bytes) || 0;
  var expires = Math.floor(Date.now() / 1000) + OPEN_TICKET_SECONDS;
  var ticket = sign(['open', ff.f.file_id, who.profileId, String(expires)]);
  if (!ticket) { return fail('The server is missing its signing key. Nothing was sent.', 503); }
  return json({ ok: true, file_id: ff.f.file_id, bytes: bytes, sha256: ff.f.sha256, parts: Math.max(1, Math.ceil(bytes / OPEN_PART_BYTES)), ticket: ticket, expires_at: expires });
}

async function openPart(who, body) {
  var expires = Number(body.expires_at);
  if (!ticketOk(body.ticket, ['open', String(body.file_id || ''), who.profileId, String(expires)]) || !(expires > Math.floor(Date.now() / 1000))) { return fail('Open the statement again.', 403); }
  var ff = await fileForOpen(who, body.file_id); if (ff.fail) { return ff.fail; } // checked again on EVERY part
  var part = body.part; var bytes = Number(ff.f.bytes) || 0; var parts = Math.max(1, Math.ceil(bytes / OPEN_PART_BYTES));
  if (!Number.isSafeInteger(part) || part < 0 || part >= parts) { return fail('No such part.', 400); }
  var obj = await readObject(who.db, ff.f.storage_path);
  if (obj.error) { return fail('The statement PDF could not be read from the private store.', 503); }
  if (obj.buf.length !== bytes || createHash('sha256').update(obj.buf).digest('hex') !== ff.f.sha256) { return fail('The stored PDF does not match its fingerprint. It was not sent; tell the super admin.', 409); }
  var chunk = obj.buf.subarray(part * OPEN_PART_BYTES, Math.min(bytes, (part + 1) * OPEN_PART_BYTES));
  return new Response(chunk, { status: 200, headers: Object.assign({ 'Content-Type': 'application/octet-stream', 'Content-Length': String(chunk.length),
    'Content-Disposition': 'attachment', 'X-Statement-Part': String(part), 'X-Statement-Parts': String(parts) }, HEADERS) });
}

// v55.83-AGZ — Tax portal → Income & expenses: for each Hub bank line on screen, the saved statement PDFs of its account whose dates hold
// the line's date (void statements and statements before the person's history window left out; private accounts only with the private
// switch — acct_stmt_account_list decides, as for the grid). Only what the grid already shows this person; can_open = the PDF right.
var LINE_LOOKUP_MAX = 300;
async function lineStatements(who, body) {
  var co = String(body.company || '');
  if (who.companies.indexOf(co) < 0 || !who.rights[co] || !who.rights[co].view) { return fail('This company is outside your access.', 403); }
  var asked = Array.isArray(body.line_ids) ? body.line_ids : [];
  if (asked.length > LINE_LOOKUP_MAX) { return fail('Ask for at most ' + LINE_LOOKUP_MAX + ' lines at a time.', 413); }
  var seen = {}; var ids = [];
  asked.forEach(function (x) { var s = String(x || ''); if (UUID.test(s) && !seen[s]) { seen[s] = true; ids.push(s); } });
  var rights = who.rights[co]; var out = {};
  var base = { ok: true, company: co, can_open_pdf: rights.payroll === true, pdf_note: rights.payroll === true ? null : NO_PAYROLL_PDF };
  if (!ids.length) { return json(Object.assign(base, { statements: out })); }
  var cid = who.ids[co];
  var lr = await who.db.from('bank_transactions').select('id, date, account_id, wave_business_id').in('id', ids).eq('wave_business_id', cid);
  if (lr.error) { return fail('The bank lines could not be read. Nothing was shown.', 503); }
  var al = await rpc(who.db, 'acct_stmt_account_list', { p_companies: [cid], p_private: who.privateAll });
  if (al.fail) { return al.fail; }
  var keyOf = {}; var acct = {};
  (al.data || []).forEach(function (a) { if (!a || a.company_id !== cid) { return; } acct[a.account_key] = a; (a.feed_ids || []).forEach(function (f) { keyOf[f] = a.account_key; }); });
  var lines = (lr.data || []).filter(function (l) { return l && l.wave_business_id === cid && l.account_id && keyOf[l.account_id] && realDate(String(l.date || '').substring(0, 10)); });
  ids.forEach(function (id) { out[id] = []; });
  if (!lines.length) { return json(Object.assign(base, { statements: out })); }
  var keys = []; var lo = null; var hi = null;
  lines.forEach(function (l) { var k = keyOf[l.account_id]; var d = String(l.date).substring(0, 10); if (keys.indexOf(k) < 0) { keys.push(k); } if (!lo || d < lo) { lo = d; } if (!hi || d > hi) { hi = d; } });
  var sr = await who.db.from('acct_stmt_statements').select('id, company_id, account_key, period_from, period_to, status').eq('company_id', cid).in('account_key', keys).lte('period_from', hi).gte('period_to', lo).neq('status', 'void');
  if (sr.error) { return tableMissing(sr.error) ? fail(NOT_INSTALLED, 503, { code: 'not_installed' }) : fail('The statements could not be read. Nothing was shown.', 503); }
  var sts = (sr.data || []).filter(function (s) { return s && s.company_id === cid && s.status !== 'void' && keys.indexOf(s.account_key) >= 0 && !(who.floor && s.period_from < who.floor); });
  var filesBy = {};
  if (sts.length) {
    var fr = await who.db.from('acct_stmt_files').select('id, statement_id, company_id, account_key, uploaded_at').in('statement_id', sts.map(function (s) { return s.id; })).eq('company_id', cid);
    if (fr.error) { return fail('The statement files could not be read. Nothing was shown.', 503); }
    (fr.data || []).forEach(function (f) { if (f && f.company_id === cid) { (filesBy[f.statement_id] = filesBy[f.statement_id] || []).push(f); } });
  }
  lines.forEach(function (l) {
    var k = keyOf[l.account_id]; var a = acct[k]; var d = String(l.date).substring(0, 10);
    sts.forEach(function (s) {
      if (s.account_key !== k || s.period_from > d || s.period_to < d) { return; }
      (filesBy[s.id] || []).forEach(function (f) {
        out[l.id].push({ kind: 'statement', file_id: f.id, statement_id: s.id, period_from: s.period_from, period_to: s.period_to, account_kind: a.kind, last_four: a.last_four,
          label: (a.kind === 'card' ? 'Card statement' : 'Bank statement') + ' ••' + a.last_four + ' · ' + s.period_from + ' to ' + s.period_to, open: rights.payroll === true, why: rights.payroll === true ? null : NO_PAYROLL_PDF });
      });
    });
  });
  return json(Object.assign(base, { statements: out }));
}

// ── v55.83-AHG: the Hub lines a statement is compared with (read only; nothing is saved) ─────────────────────────────────────────────
// Max 13 Dec 2026: "it needs to compare the hub with the statement and show possible concerns and differences to look at and to show
// what is right". The PDF is read in the browser (its words never come here); this gives the Hub's side for the same account and days
// ±10: KTC up to 31 Oct 2026 → KTC's Wave record kept in the Hub (the account's Wave lines, with every date fix, move and exclusion
// already made in the Hub), and its balance the day before the statement; from 1 Nov 2026, and for Nextrade / RTM / cards without a
// Wave account → the Hub bank feed. Beside the Wave record, the bank feed of the same days is sent as a cross-check.
// Who: the people who may open this company's statement PDFs (it shows payroll), for an account they may see, inside their history window.
var COMPARE_DAYS = 10;
var COMPARE_FEED_PAGES = 7;
// v55.83-AHH — the comparison also reads the Hub lines this far around the statement, so a line the Hub dates in another month is
// found ("the Hub has it on 2 Mar"); only the ±10 days are compared line by line (statement-compare.js)
var FAR_DAYS = 45;
async function compareFeed(db, cid, ids, from, to) {
  var all = [];
  for (var p = 0; p < COMPARE_FEED_PAGES; p++) {
    var r = await db.from('acct_stmt_feed').select('id, date, posted_date, amount_abs, direction, name, merchant_name, pending, review_status, classification, company_category, hub_category, wave_category_name')
      .eq('wave_business_id', cid).in('account_id', ids).gte('date', from).lte('date', to).order('date', { ascending: true }).order('id', { ascending: true }).range(p * 1000, p * 1000 + 999);
    if (r.error) { return { error: r.error }; }
    all = all.concat(r.data || []);
    if ((r.data || []).length < 1000) { return { rows: all }; }
  }
  return { error: { message: 'too many lines' } };
}
function inDays(d, w) { return !!(w && d && d >= w.from && d <= w.to); }
// the Wave account names of this account (last 3 or 4 digits, no doubt allowed) — the comparison and the Wave reconcile use the same
async function waveNamesFor(who, cid, acc, upTo) {
  var names = await waveTotals(who.db, '2000-01-01', upTo);
  if (names.error) { return { error: true }; }
  var everyone = await rpc(who.db, 'acct_stmt_account_list', { p_companies: [cid], p_private: true });
  if (everyone.fail) { return { fail: everyone.fail }; }
  var others = (everyone.data || []).filter(function (a) { return a && a.company_id === cid && a.kind === acc.kind && a.account_key !== acc.account_key; }).map(function (a) { return a.last_four; });
  var pick = waveAccountsFor(names.rows, acc.last_four, acc.kind, others);
  var type = acc.kind === 'card' ? WAVE_CARD_TYPE : WAVE_BANK_TYPE;
  // every KTC bank / card account name in Wave (masked): a line booked to one of them is money moved between own accounts
  var own = []; (names.rows || []).forEach(function (r) { if (r && (r.account_type === WAVE_BANK_TYPE || r.account_type === WAVE_CARD_TYPE) && own.indexOf(r.account_name) < 0) { own.push(r.account_name); } });
  return { names: pick.names, why: pick.why || null, type: type, rows: names.rows, own: own };
}
// the statements just before and just after this one (same account, not voided, inside the person's window), with their newest PDF
async function neighbourStatements(who, s) {
  var out = [];
  try {
    var b = await who.db.from('acct_stmt_statements').select('id, period_from, period_to, status').eq('company_id', s.company_id).eq('account_key', s.account_key)
      .neq('status', 'void').lt('period_to', s.period_from).order('period_to', { ascending: false }).limit(1);
    var a = await who.db.from('acct_stmt_statements').select('id, period_from, period_to, status').eq('company_id', s.company_id).eq('account_key', s.account_key)
      .neq('status', 'void').gt('period_from', s.period_to).order('period_from', { ascending: true }).limit(1);
    var list = [];
    if (!b.error && b.data && b.data[0] && (!who.floor || b.data[0].period_from >= who.floor)) { list.push(Object.assign({ position: 'before' }, b.data[0])); }
    if (!a.error && a.data && a.data[0]) { list.push(Object.assign({ position: 'after' }, a.data[0])); }
    if (!list.length) { return out; }
    var f = await who.db.from('acct_stmt_files').select('id, statement_id, uploaded_at').in('statement_id', list.map(function (x) { return x.id; }));
    if (f.error) { return out; }
    list.forEach(function (x) {
      var files = (f.data || []).filter(function (y) { return y.statement_id === x.id; }).sort(function (p, q) { return String(q.uploaded_at).localeCompare(String(p.uploaded_at)); });
      if (files.length) { out.push({ id: x.id, position: x.position, period_from: x.period_from, period_to: x.period_to, status: x.status, file_id: files[0].id }); }
    });
  } catch (e) { return []; }
  return out;
}
// the fixes made from this statement (wave_stmt_fix_list) — words masked like every other line on this screen
async function fixList(who, sid) {
  var r;
  try { r = await who.db.rpc('wave_stmt_fix_list', { p_statement: sid, p_private: who.privateAll }); } catch (e) { return { missing: true, fixes: [] }; }
  if (r.error) { return { missing: true, fixes: [] }; }
  if (!r.data || r.data.ok !== true) { return { missing: false, fixes: [] }; }
  return { missing: false, fixes: (r.data.fixes || []).map(function (f) {
    return { id: Number(f.id), kind: f.kind, wave_transaction_id: f.wave_transaction_id, undo_of: f.undo_of === null ? null : Number(f.undo_of), reason: maskDigits(String(f.reason || '')),
      fixed_by_name: f.fixed_by_name || null, fixed_at: f.fixed_at, undone: f.undone === true, can_undo: f.can_undo === true,
      from: f.kind === 'date' ? (f.before && f.before.counts_on ? f.before.counts_on : (f.after ? f.after.wave_date : null)) : null,
      to: f.kind === 'date' && f.after ? f.after.counts_on : null,
      lines: (f.lines || []).map(function (l) { return { account: maskDigits(String(l.account || '')), type: l.type || null, date: l.date, debit_minor: Number(l.debit_minor) || 0, credit_minor: Number(l.credit_minor) || 0, description: maskDigits(String(l.description || '')).substring(0, 120) }; }) };
  }) };
}
// The one-line importer uses exactly the statement and feed scope of the comparison.
// Never accept an account, company, category or payment destination from its caller.
async function prepareStatementLine(who, body, batch = false) {
  var detail = await detailAction(who, body);
  if (!detail.ok) return { fail: detail };
  var d = await detail.json();
  var s = d.statement;
  if (!s || !who.canImport || !d.can_open_pdf || !d.rights.reconcile || !d.rights.upload) {
    return { fail: fail('Statement access and bank import permission are required.', 403) };
  }
  var file = (d.files || []).slice().sort(function (a, b) {
    return String(b.uploaded_at).localeCompare(String(a.uploaded_at)) || String(b.id).localeCompare(String(a.id));
  })[0];
  if (body.confirmed !== true || !file || file.id !== body.file_id || s.revision !== body.revision ||
      s.status !== 'open' || s.effective !== 'open' || s.changed_lines || (d.archive && d.archive.reconciled)) {
    return { fail: fail('The statement or its PDF changed, or the period is locked. Refresh before adding a line.', 409) };
  }
  if (batch) return prepareAdditions(who, body, d, file);
  var day = body.date, amount = body.amount;
  var words = typeof body.description === 'string' ? maskDigits(body.description).replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  if (!realDate(day) || day < s.period_from || day > s.period_to || !Number.isSafeInteger(amount) ||
      !amount || Math.abs(amount) > 10000000000 || !words) {
    return { fail: fail('Choose a dated statement line with a description and a nonzero amount.', 400) };
  }
  var pdf = body.read;
  var trustedOpening = d.prior && !d.gap ? d.prior.closing_minor :
    s.opening_approved_by_name ? s.opening_minor : null;
  if (!Number.isSafeInteger(trustedOpening) || d.gap || d.chain_break || !pdf || pdf.opening !== trustedOpening) {
    return { fail: fail('Verify the opening against the previous closing or approve the first opening before adding a line.', 409) };
  }
  if (!pdf || pdf.lastFour !== d.account.last_four || pdf.kind !== d.account.kind || pdf.periodFrom !== s.period_from ||
      pdf.periodTo !== s.period_to || !pdf.checked || pdf.unread || !Number.isSafeInteger(pdf.opening) ||
      !Number.isSafeInteger(pdf.closing) || pdf.closing !== s.closing_minor || !Array.isArray(pdf.lines) ||
      !pdf.lines.length || pdf.lines.length > MAX_TICK || pdf.lines.some(function (l) {
        return !l || !realDate(l.date) || l.date < s.period_from || l.date > s.period_to ||
          !Number.isSafeInteger(l.amount) || Math.abs(l.amount) > 10000000000;
      }) || !pdf.lines.some(function (l) { return l.date === day && l.amount === amount; }) ||
      pdf.lines.reduce(function (sum, l) { return sum + l.amount; }, 0) !==
        (pdf.closing - pdf.opening) * (pdf.kind === 'card' ? -1 : 1)) {
    return { fail: fail('The statement dates, account, balances or selected line could not be verified.', 409) };
  }
  var target = {};
  var response = await compareLinesAction(who, body, target);
  if (!response.ok) return { fail: response };
  var view = await response.json();
  if (!canAddOnDate(view, day, body.bank_view === true)) {
    return { fail: fail('Check the account and bank feed coverage before importing this date.', 409) };
  }
  if (!target.id || target.revision !== body.revision || view.statement_id !== s.id) {
    return { fail: fail('A single active bank account and an unchanged statement are required.', 409) };
  }
  var nearby = [view.hub, view.bank_lines || [], d.lines || []].some(function (book) {
    return blocksStatementAdd({ date: day, amount: amount }, pdf.lines, book);
  });
  if (nearby) return { fail: fail('A possible matching line already exists. Check again before adding another.', 409) };
  return { target: target.id, accountKey: s.account_key, company: who.ids[d.company], mask: d.account.last_four,
    row: { date: day, direction: amount > 0 ? 'in' : 'out', amount_abs: Math.abs(amount) / 100, name: words },
    evidence: { statement_id: s.id, file_id: file.id, revision: s.revision, confirmed_by: who.profileId } };
}

// Recount the original saved PDF on the server. A browser-supplied list of
// repeated amounts is never evidence for making another copy.
async function prepareAdditions(who, body, d, file) {
  const ff = await fileForOpen(who, file.id);
  if (ff.fail) return ff;
  const obj = await readObject(who.db, ff.f.storage_path);
  if (obj.error || obj.buf.length !== file.bytes || createHash('sha256').update(obj.buf).digest('hex') !== file.sha256)
    return { fail: fail('Could not verify the stored statement. Nothing added.', 409) };
  let pdf;
  try {
    // Include the worker in the server bundle. PDF.js otherwise tries to
    // resolve a relative worker script from the deployed route directory.
    if (!globalThis.pdfjsWorker) globalThis.pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker');
    const { readPdfPagesInBrowser } = await import('./pdf-statement-browser');
    const parsed = readStatement(await readPdfPagesInBrowser(obj.buf));
    const matches = parsed.accounts.filter(p => p.lastFour === d.account.last_four);
    if (matches.length === 1) pdf = matches[0];
  } catch (_) { return { fail: fail('The original statement could not be read again. Nothing added.', 409, { code: 'pdf_unread' }) }; }
  if (!pdf || !pdf.lines?.length || pdf.lines.length > MAX_TICK || pdf.lines.some(l => !realDate(l.date)))
    return { fail: fail('Check the PDF account and dates before importing.', 409) };
  const target = {};
  const response = await compareLinesAction(who, body, target);
  if (!response.ok) return { fail: response };
  const view = await response.json();
  const groups = selectedAdditions(statementAdditions(d, pdf, view), body.selected);
  if (!target.id || target.revision !== body.revision || view.statement_id !== d.statement.id || !groups)
    return { fail: fail('The PDF or bank entries changed. Review the refreshed comparison.', 409) };
  return { target: target.id, accountKey: d.statement.account_key, company: who.ids[d.company],
    mask: d.account.last_four, groups, evidence: { statement_id: d.statement.id, file_id: file.id,
      revision: d.statement.revision, confirmed_by: who.profileId } };
}

async function saveAdditions(who, body, plan, ids, account, connection) {
  // Check pending and excluded entries as well as every active linked copy.
  const dates = plan.groups.map(g => g.date).sort();
  const lo = addDays(dates[0], -10), hi = addDays(dates[dates.length - 1], 10);
  const nearby = await who.db.from('bank_transactions')
    .select('id,date,posted_date,direction,amount_abs,pending,review_status', { count: 'exact' })
    .eq('wave_business_id', plan.company).in('account_id', ids)
    .or('and(date.gte.' + lo + ',date.lte.' + hi + '),and(posted_date.gte.' + lo + ',posted_date.lte.' + hi + ')');
  if (nearby.error || !nearby.data || nearby.count !== nearby.data.length)
    return fail('Could not verify all nearby bank entries. Nothing added.', 409);
  for (const g of plan.groups) {
    const from = addDays(g.date, -10), to = addDays(g.date, 10);
    const matches = nearby.data.filter(l => Math.round(Number(l.amount_abs) * 100) === Math.abs(g.amount) &&
      [l.date, l.posted_date].some(day => day && day >= from && day <= to));
    if (matches.length !== g.ids.length || matches.some(l => !g.ids.includes(l.id) ||
        l.pending || l.review_status === 'duplicate' || (l.posted_date || l.date) !== g.date ||
        l.direction !== (g.amount > 0 ? 'in' : 'out')))
      return fail('A nearby bank entry needs review. Nothing added.', 409);
  }
  const last = await statementRow(who, body.statement_id);
  if (last.fail) return last.fail;
  if (last.s.status !== 'open' || Number(last.s.revision) !== body.revision)
    return fail('Statement changed. Refresh first.', 409);
  const records = statementGroupRecords(plan, account, connection, who.profileId);
  const saved = await who.db.from('bank_transactions').insert(records).select('id');
  if (saved.error || saved.data?.length !== records.length)
    return fail('Could not confirm the import. Check the refreshed comparison before retrying.', 409);
  await audit(who.db, who.profileId, 'statement_rows_imported', 'plaid_account', plan.target,
    { source_format: 'pdf', imported: records.length, statement_line: plan.evidence,
      bank_transaction_ids: saved.data.map(r => r.id) });
  return json({ ok: true, imported: records.length });
}

// Confirmed imports never modify Wave or close a period.
async function addStatementLine(who, body, req) {
  var permission = await assertPermission(who.db, who.profileId, 'bank.connections', req);
  if (!permission.ok) return fail('Bank import permission is required.', permission.status || 403);
  var plan = await prepareStatementLine(who, body, body.action === 'add_statement_lines');
  if (plan.fail) return plan.fail;
  var a = await who.db.from('plaid_accounts').select('mask,connection_id,wave_business_id,excluded_wave_business_id,iso_currency')
    .eq('plaid_account_id', plan.target).maybeSingle();
  if (a.error || !a.data || a.data.mask !== plan.mask || a.data.excluded_wave_business_id === plan.company ||
      (a.data.iso_currency && a.data.iso_currency !== 'USD')) return fail('The bank account changed. Refresh and check it.', 409);
  var b = await who.db.from('bank_connections').select('institution_name,business_id,wave_business_id,status')
    .eq('id', a.data.connection_id).maybeSingle();
  if (b.error || !b.data || b.data.status === 'archived' || (a.data.wave_business_id || b.data.wave_business_id) !== plan.company) {
    return fail('The bank account is no longer available to this company.', 409);
  }
  var row = plan.row;
  var twins = await accountTwins(who.db, [plan.target], true);
  var ids = twins[plan.target];
  if (!ids || !ids.includes(plan.target)) return fail('Unable to verify this account.', 409);
  if (plan.groups) return saveAdditions(who, body, plan, ids, a.data, b.data);
  // PNC posts the same transfer a day later through the bank link. Include pending rows too.
  var nearby = await who.db.from('bank_transactions').select('id').eq('wave_business_id', plan.company)
    .in('account_id', ids).eq('amount_abs', row.amount_abs).eq('direction', row.direction)
    .gte('date', addDays(row.date, -3)).lte('date', addDays(row.date, 3)).limit(1);
  if (nearby.error || !nearby.data || nearby.data.length) return fail('Could not rule out another bank entry. Check again.', 409);
  var last = await statementRow(who, body.statement_id);
  if (last.fail) return last.fail;
  if (last.s.status !== 'open' || Number(last.s.revision) !== body.revision) return fail('Statement changed. Refresh first.', 409);
  // The action only handles a single unambiguous occurrence. Reuploads, two
  // callers, or differently spelled labels must contend on the same unique key.
  var record = statementImportRecord(plan, a.data, b.data, row, who.profileId);
  var saved = await who.db.from('bank_transactions').insert(record).select('id').single();
  if (saved.error || !saved.data) return fail(saved.error && saved.error.code === '23505' ?
    'This line was already added. Refresh to see it.' : 'Could not confirm the new line. Check again before retrying.', 409);
  await audit(who.db, who.profileId, 'statement_rows_imported', 'plaid_account', plan.target,
    { source_format: 'pdf', imported: 1, statement_line: plan.evidence, bank_transaction_id: saved.data.id });
  return json({ ok: true, imported: 1, id: saved.data.id });
}

// v55.83-ALA — one bank account can be linked more than once (a renewed bank sign-in, a second login). A line that is added goes to ONE of
// those links: of this company, not archived, the one that holds the most of the account's lines. null = none fits, or it could not be read.
async function addTarget(db, cid, ids, four) {
  if (ids.length === 1) { return ids[0]; }
  var a = await db.from('plaid_accounts').select('plaid_account_id, connection_id, mask, wave_business_id, excluded_wave_business_id, iso_currency').in('plaid_account_id', ids);
  if (a.error || !a.data) { return null; }
  var c = await db.from('bank_connections').select('id, status, wave_business_id').in('id', a.data.map(function (x) { return x.connection_id; }));
  if (c.error || !c.data) { return null; }
  var fits = a.data.filter(function (x) {
    var link = c.data.filter(function (y) { return y.id === x.connection_id; })[0];
    return link && link.status !== 'archived' && x.mask === four && x.excluded_wave_business_id !== cid && (x.wave_business_id || link.wave_business_id) === cid &&
      (!x.iso_currency || x.iso_currency === 'USD');
  });
  var counts = await Promise.all(fits.map(function (x) { return db.from('bank_transactions').select('id', { count: 'exact', head: true }).eq('account_id', x.plaid_account_id); }));
  if (counts.some(function (r) { return r.error || typeof r.count !== 'number'; })) { return null; }
  var best = fits.map(function (x, i) { return { id: x.plaid_account_id, n: counts[i].count }; }).sort(function (x, y) { return y.n - x.n || (x.id < y.id ? -1 : 1); })[0];
  return best ? best.id : null;
}

// v55.83-ALA — where the other side of a missing statement line is (Max 26 Dec: "your AI should do it for me"): the same amounts near those
// days on the other US bank accounts this person may see in full. Only dates and amounts come from the browser, never the PDF's words.
// Reads only. who.companies never holds the Egypt books, and holds the private bank companies for the super admin alone.
async function otherSideAction(who, body) {
  var sr = await statementRow(who, body.statement_id); if (sr.fail) { return sr.fail; }
  if (!sr.rights.payroll) { return fail(NO_PAYROLL_PDF, 403); }
  var lines = Array.isArray(body.lines) ? body.lines : [];
  if (!lines.length || lines.length > OTHER_SIDE_MAX || lines.some(function (l) { return !l || !realDate(l.date) || !Number.isSafeInteger(l.amount) || !l.amount || Math.abs(l.amount) > 10000000000; })) { return fail('Choose the statement lines to look for.', 400); }
  var mine = who.companies.filter(function (c) { return who.rights[c] && who.rights[c].payroll; });
  var days = lines.map(function (l) { return l.date; }).sort();
  var lo = addDays(days[0], -OTHER_SIDE_DAYS); if (who.floor && lo < who.floor) { lo = who.floor; }
  var amounts = Array.from(new Set(lines.map(function (l) { return Math.abs(l.amount) / 100; })));
  var t = await who.db.from('bank_transactions').select('account_id, wave_business_id, date, direction, amount_abs, name, merchant_name, pending, review_status')
    .in('wave_business_id', mine.map(function (c) { return who.ids[c]; })).in('amount_abs', amounts).gte('date', lo).lte('date', addDays(days[days.length - 1], OTHER_SIDE_DAYS)).limit(500);
  if (t.error || !t.data) { return fail('The other accounts could not be read.', 503); }
  if (!t.data.length) { return json({ ok: true, rows: [] }); }
  var a = await who.db.from('plaid_accounts').select('plaid_account_id, mask, is_private').in('plaid_account_id', Array.from(new Set(t.data.map(function (x) { return x.account_id; }))));
  if (a.error || !a.data) { return fail('The other accounts could not be read.', 503); }
  var rows = [];
  t.data.forEach(function (x) {
    var acc = a.data.filter(function (y) { return y.plaid_account_id === x.account_id; })[0];
    if (!acc || x.pending === true || x.review_status === 'duplicate' || (acc.is_private === true && !who.privateAll)) { return; }
    var co = mine.filter(function (c) { return who.ids[c] === x.wave_business_id; })[0];
    rows.push({ company: co, company_name: who.names[co], last_four: acc.mask || null, date: String(x.date).substring(0, 10), amount: Math.round(Number(x.amount_abs) * 100) * (x.direction === 'out' ? -1 : 1),
      text: maskDigits([x.name, x.merchant_name && x.merchant_name !== x.name ? x.merchant_name : ''].filter(Boolean).join(' · ')).substring(0, 120) });
  });
  return json({ ok: true, rows: rows });
}

async function compareLinesAction(who, body, target) {
  var sr = await statementRow(who, body.statement_id); if (sr.fail) { return sr.fail; }
  if (!sr.rights.payroll) { return fail(NO_PAYROLL_PDF, 403); }
  var s = sr.s; var co = sr.company; var cid = who.ids[co];
  var al = await rpc(who.db, 'acct_stmt_account_list', { p_companies: [cid], p_private: who.privateAll });
  if (al.fail) { return al.fail; }
  var acc = (al.data || []).filter(function (a) { return a && a.company_id === cid && a.account_key === s.account_key; })[0];
  if (!acc) { return fail(WORDS.account[0], 403); }
  var lo = addDays(s.period_from, -COMPARE_DAYS); var hi = addDays(s.period_to, COMPARE_DAYS);
  if (who.floor && lo < who.floor) { lo = who.floor; }
  var wlo = addDays(s.period_from, -FAR_DAYS); var whi = addDays(s.period_to, FAR_DAYS);
  if (who.floor && wlo < who.floor) { wlo = who.floor; }
  var days = sourceDays(co, wlo, whi, KTC_WAVE_LAST_DAY);
  var out = { ok: true, statement_id: s.id, company: co, kind: acc.kind, last_four: acc.last_four, period: { from: s.period_from, to: s.period_to },
    window: { from: lo, to: hi }, far: { from: wlo, to: whi }, wave_last_day: co === 'ktc' ? KTC_WAVE_LAST_DAY : null, source: 'feed', wave_accounts: [], wave_why: null,
    hub: [], cross: [], cross_from: null, hub_opening: null, hub_opening_words: null, own_accounts: [], neighbours: [], fixes: [], fix_sql: null,
    can_fix: false, can_reconcile_wave: false, can_note: !!(sr.rights.reconcile && s.status === 'open'), fix_range: { from: FIX_FIRST_DAY, to: KTC_WAVE_LAST_DAY } };
  // the bank feed of this account (pending and duplicate lines are never counted)
  var feed = [];
  var ids = (acc.feed_ids || []).filter(function (x) { return !!x; });
  out.bank_available = ids.length > 0;
  // v55.83-ALA — why a missing line cannot be added, in a word the screen turns into a sentence. The same for every company (Max 26 Dec:
  // "KTC, RTM, Premiere, Next Trade, everything should have the same functionality"): a private bank company is open to the super admin
  // only, and an account linked more than once gets its lines on one of its links (addTarget); neither is refused any more.
  out.add_block = s.status !== 'open' ? 'closed' : !sr.rights.reconcile || !sr.rights.upload || !who.canImport ? 'right' :
    acc.currency && acc.currency !== 'USD' ? 'currency' : !ids.length ? 'not_linked' : null;
  var targetId = out.add_block ? null : await addTarget(who.db, cid, ids, acc.last_four);
  if (!out.add_block && !targetId) { out.add_block = 'link_unclear'; }
  out.can_add_line = !!targetId;
  if (target && out.can_add_line) { target.id = targetId; target.revision = Number(s.revision); }
  if (ids.length) {
    var fr = await compareFeed(who.db, cid, ids, addDays(wlo, -5), addDays(whi, 5));
    if (fr.error) { return fail('The bank feed could not be read. Nothing was compared.', 503); }
    feed = fr.rows.filter(function (t) { return t && t.pending !== true && t.review_status !== 'duplicate'; }).map(function (t) { return feedLineOf(t, maskDigits); })
      .filter(function (l) { return l.amount !== null && l.date >= wlo && l.date <= whi; });
    var first = await who.db.from('bank_transactions').select('date').eq('wave_business_id', cid).in('account_id', ids).order('date', { ascending: true }).limit(1);
    if (!first.error && first.data && first.data[0] && first.data[0].date) { out.cross_from = String(first.data[0].date).substring(0, 10); }
  }
  var wave = null;
  if (days.wave) {
    var pick = await waveNamesFor(who, cid, acc, whi);
    if (pick.fail) { return pick.fail; }
    if (pick.error) { return fail('KTC’s Wave record could not be read. Nothing was compared.', 503); }
    out.wave_why = pick.why;
    // Early Costco statements saved under KTC's newer card have an older
    // printed number. Supply evidence separately, never rename a card or
    // promote the history to a feed, a posting target or a clearance.
    if (co === 'ktc' && acc.account_key === 'card:1055:citi' && acc.kind === 'card' &&
        s.period_from >= '2024-12-17' && s.period_to <= '2026-04-15' &&
        !pick.names.length && pick.why !== 'ambiguous') {
      var older = pick.rows.filter(function (r) {
        return r.account_type === WAVE_CARD_TYPE && /^Costco Anywhere Visa®? Business Card by Citi \(0030\)$/i.test(r.account_name);
      });
      if (older.length === 1) {
        // An apparent gap here could be a second copy of a booked charge.
        out.can_add_line = false;
        out.add_block = 'card_history';
        if (target) { target.id = null; }
        if (who.superAdmin && who.privateAll && !who.floor) {
          var history = await waveLines(who.db, lo, hi);
          if (history.error || !history.complete) return fail('Could not check Citi history. Retry before adding transactions.', 503);
          out.citi_history = history.rows.filter(function (r) {
            return r.account_type === WAVE_CARD_TYPE && r.account_name === older[0].account_name && inDays(r.posted_date, {from:lo,to:hi});
          }).map(function (r) { return waveLineOf(r, maskDigits); });
        }
      }
    }
    out.own_accounts = pick.own.map(function (n) { return maskDigits(n); });
    if (pick.names.length) {
      var type = pick.type;
      var wl = await waveLines(who.db, days.wave.from, days.wave.to);
      if (wl.error || !wl.complete) { return fail('KTC’s Wave record could not be read in full. Nothing was compared.', 503); }
      wave = wl.rows.filter(function (r) { return r && r.account_type === type && pick.names.indexOf(r.account_name) >= 0; }).map(function (r) { return waveLineOf(r, maskDigits); })
        .filter(function (l) { return inDays(l.date, days.wave); });
      out.wave_accounts = pick.names.map(function (n) { return maskDigits(n); });
      // the Wave record's balance the day before the statement (only while the Wave record is the book: up to its last day)
      var before = addDays(s.period_from, -1);
      if (before <= KTC_WAVE_LAST_DAY) {
        var ob = await waveTotals(who.db, '2000-01-01', before);
        if (!ob.error) {
          var sum = 0;
          ob.rows.forEach(function (r) { if (r && r.account_type === type && pick.names.indexOf(r.account_name) >= 0) { sum += (Number(r.debit_minor) || 0) - (Number(r.credit_minor) || 0); } });
          out.hub_opening = acc.kind === 'card' ? -sum : sum;
          out.hub_opening_words = 'KTC’s Wave record up to ' + before;
        }
      }
    }
  }
  if (wave) {
    // Keep the two sources separate. Never count the same dates from both.
    out.bank_lines = feed;
    out.source = days.feed ? 'wave+feed' : 'wave';
    out.hub = wave.concat(feed.filter(function (l) { return inDays(l.date, days.feed); }));
    out.cross = feed.filter(function (l) { return inDays(l.date, days.wave); }).map(function (l) { return { id: l.id, date: l.date, amount: l.amount }; });
  } else {
    out.hub = feed;
  }
  out.hub.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  // v55.83-AHH — what can be fixed from here, the fixes already made, and the statements before / after (their PDFs are read in the browser)
  out.neighbours = await neighbourStatements(who, s);
  if (co === 'ktc') {
    var fl = await fixList(who, s.id);
    out.fixes = fl.fixes; out.fix_sql = !fl.missing;
    out.can_fix = !!(wave && !fl.missing && sr.rights.reconcile && s.status === 'open' && s.period_to >= FIX_FIRST_DAY && s.period_from <= KTC_WAVE_LAST_DAY);
    out.can_reconcile_wave = !!(wave && !fl.missing && sr.rights.reconcile && s.status === 'open' && s.period_to >= FIX_FIRST_DAY && s.period_to <= KTC_WAVE_LAST_DAY && s.period_from >= '2025-12-01');
  }
  return json(out);
}

// ── v55.83-AHH: fix what the comparison found, and reconcile on the Wave record / with a note ─────────────────────────────────────
// Max 13 Dec 2026: "there has to be a way to fix things ... you need to audit it"; "i need to be able to change the date of this charge
// or update it against the statement"; "you have to give me a suggestion on why it's happening". Every fix is one database step
// (sql/v55-83-AHH-statement-fixes.sql) that checks everything itself and keeps the fix in wave_history.statement_fixes for good, and a
// line in the statement's own history. Wave itself is never changed.
export var FIX_SQL = 'sql/v55-83-AHH-statement-fixes.sql';
var FIX_FIRST_DAY = '2026-01-01';
var WAVE_TXN = /^[0-9A-Za-z_:-]{1,80}$/;
var FIX_NOT_INSTALLED = 'The fix buttons need one database step that is not installed yet (the super admin runs ' + FIX_SQL + ' once). Nothing was changed.';
function isDay(d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !isNaN(Date.parse(d + 'T00:00:00Z')); }
var FIX_WORDS = {
  other_account: ['This Wave line is not on this statement’s account, so it is not fixed from here. Nothing was changed.', 409],
  ambiguous: ['Another KTC account ends with the same digits, so this Wave line cannot be tied to this account for sure. Nothing was changed.', 409],
  no_line: ['That Wave line is not in KTC’s Wave record any more. Press Check again. Nothing was changed.', 409],
  dates: ['Fixes here are for KTC’s Wave record from 1 Jan 2026 to 31 Oct 2026 (2025 stays on its reconciled archive; from 1 Nov 2026 the bank feed is the record). Nothing was changed.', 409],
  window: ['That date is before your history window. Nothing was changed.', 403],
  too_far: ['The new date is more than 62 days from the date the Hub has now. Check the date. Nothing was changed.', 409],
  already_out: ['That Wave line is already taken out of the Hub’s record. Press Check again. Nothing was changed.', 409],
  same_date: ['It already counts on that date. Nothing was changed.', 409],
  set_earlier: ['This line’s date was set by an approved fix earlier (not from a statement), so it is not changed here. Ask the super admin. Nothing was changed.', 409],
  keep: ['The line to keep is not in KTC’s Wave record (or it was taken out). Press Check again. Nothing was changed.', 409],
  no_fix: ['That fix is not on this statement. Press Check again. Nothing was changed.', 409],
  not_newest: ['A later fix of the same Wave line is still in place. Undo that one first. Nothing was changed.', 409],
  undone: ['That fix was already undone. Nothing was changed.', 409],
  changed_elsewhere: ['That line was changed in another way since this fix, so the fix is not undone from here. Ask the super admin. Nothing was changed.', 409],
  no_wave: ['Reconciling on the Wave record is for KTC bank and card statements. Nothing was changed.', 409],
  wave_dates: ['Reconciling on the Wave record is for statements ending from 1 Jan 2026 to 31 Oct 2026 (2025 months use the archive; from 1 Nov 2026 tick the bank feed lines). Nothing was changed.', 409],
  wave_account: ['The Wave accounts of this bank account could not be matched for sure (another account ends with the same digits, or a Wave name is missing). Nothing was changed.', 409],
  note: ['Write a note of at least 20 characters saying why the difference is left. Nothing was changed.', 400],
  reason: ['Give a reason of at least 10 characters (it is kept with the fix). Nothing was changed.', 400]
};
function fixDbAnswer(r) {
  if (r && r.ok === true) { return null; }
  var code = r && r.error ? String(r.error) : 'invalid';
  if (code === 'month_reconciled') {
    return fail('That date falls in a statement already reconciled (account ••' + String(r.last_four || '').slice(-4) + ', ' + r.period_from + ' to ' + r.period_to + '). Reopen that statement first. Nothing was changed.', 409, { code: code });
  }
  if (code === 'wave_difference') {
    var od = Number(r.opening) - Number(r.wave_opening); var cd = Number(r.closing) - Number(r.wave_closing);
    return fail('Not reconciled: the Wave record has opening ' + centsText(Number(r.wave_opening)) + ' and closing ' + centsText(Number(r.wave_closing)) + '; the statement has ' + centsText(Number(r.opening)) + ' and ' + centsText(Number(r.closing)) +
      (od ? ' — opening difference ' + centsText(od) : '') + (cd ? ' — closing difference ' + centsText(cd) : '') + '. Fix the lines listed above, then try again. Nothing was changed.', 409, { code: code, opening_difference: od, closing_difference: cd });
  }
  if (FIX_WORDS[code]) { return fail(FIX_WORDS[code][0], FIX_WORDS[code][1], { code: code }); }
  return dbAnswer(r);
}
async function rpcFix(db, name, args) {
  var r;
  try { r = await db.rpc(name, args); } catch (e) { return { fail: fail('The database could not be reached. Nothing was changed.', 503) }; }
  if (r && r.error) {
    var c = r.error.code;
    if (c === 'PGRST202' || c === '42883' || c === '42P01' || c === 'PGRST205' || c === '3F000') { return { fail: fail(FIX_NOT_INSTALLED, 503, { code: 'not_installed' }) }; }
    // no database code: the answer may have been lost on the way after the fix was saved — never "Nothing was changed" here
    return { fail: fail('The answer from the database was lost. Press Check again to see whether the fix was saved before trying again.', 502, { lost: true }) };
  }
  return { data: r ? r.data : null };
}
function maskedLines(lines) {
  return (lines || []).map(function (l) { return { account: maskDigits(String(l.account || '')), date: l.date, debit_minor: Number(l.debit_minor) || 0, credit_minor: Number(l.credit_minor) || 0 }; });
}
async function fixAction(who, body, action) {
  var sr = await statementRow(who, body.statement_id); if (sr.fail) { return sr.fail; }
  if (!sr.rights.reconcile) { return fail('Fixing lines is for the super admin and the accountants switched on for this company’s bank statements.', 403); }
  if (!sr.rights.payroll) { return fail(NO_PAYROLL_PDF, 403); }
  if (sr.company !== 'ktc') { return fail('Lines are fixed here on KTC’s Wave record only (up to 31 Oct 2026). Bank feed lines are fixed in Bank transactions. Nothing was changed.', 409); }
  var why = typeof body.reason === 'string' ? body.reason.trim().substring(0, 500) : '';
  if (why.length < 10) { return fail(FIX_WORDS.reason[0], 400, { code: 'reason' }); }
  var notBefore = who.floor || null;
  var r;
  if (action === 'fix_date') {
    var txn = String(body.wave_transaction_id || ''); if (!WAVE_TXN.test(txn)) { return fail('Pick one Wave line. Nothing was changed.', 400); }
    var d = String(body.counts_on || ''); if (!isDay(d)) { return fail('Pick the date. Nothing was changed.', 400); }
    r = await rpcFix(who.db, 'wave_stmt_fix_date', { p_statement: sr.s.id, p_wave_transaction: txn, p_counts_on: d, p_reason: why, p_actor: who.profileId, p_private: who.privateAll, p_not_before: notBefore });
  } else if (action === 'fix_exclude') {
    var tx = String(body.wave_transaction_id || ''); if (!WAVE_TXN.test(tx)) { return fail('Pick one Wave line. Nothing was changed.', 400); }
    var keep = body.keep_transaction_id === null || body.keep_transaction_id === undefined || body.keep_transaction_id === '' ? null : String(body.keep_transaction_id);
    if (keep !== null && (!WAVE_TXN.test(keep) || keep === tx)) { return fail(FIX_WORDS.keep[0], 400, { code: 'keep' }); }
    r = await rpcFix(who.db, 'wave_stmt_fix_exclude', { p_statement: sr.s.id, p_wave_transaction: tx, p_keep_transaction: keep, p_reason: why, p_actor: who.profileId, p_private: who.privateAll, p_not_before: notBefore });
  } else {
    var fid = Number(body.fix_id); if (!Number.isSafeInteger(fid) || fid <= 0) { return fail('Pick one fix. Nothing was changed.', 400); }
    r = await rpcFix(who.db, 'wave_stmt_fix_undo', { p_statement: sr.s.id, p_fix: fid, p_reason: why, p_actor: who.profileId, p_private: who.privateAll, p_not_before: notBefore });
  }
  if (r.fail) { return r.fail; }
  var no = fixDbAnswer(r.data); if (no) { return no; }
  return json({ ok: true, fix_id: Number(r.data.fix_id), from: r.data.from || null, to: r.data.to || null, lines: maskedLines(r.data.lines) });
}
async function reconcileWaveAction(who, body) {
  var sr = await statementRow(who, body.statement_id); if (sr.fail) { return sr.fail; }
  if (!sr.rights.reconcile) { return fail('Reconciling is for the super admin and the accountants switched on for this company’s bank statements.', 403); }
  if (sr.company !== 'ktc') { return fail(FIX_WORDS.no_wave[0], 409, { code: 'no_wave' }); }
  var rev = body.revision; if (!Number.isSafeInteger(rev) || rev < 0) { return fail('Reload the statement and try again.', 400); }
  var cid = COMPANY_IDS.ktc;
  var al = await rpc(who.db, 'acct_stmt_account_list', { p_companies: [cid], p_private: who.privateAll });
  if (al.fail) { return al.fail; }
  var acc = (al.data || []).filter(function (a) { return a && a.company_id === cid && a.account_key === sr.s.account_key; })[0];
  if (!acc) { return fail(WORDS.account[0], 403); }
  var pick = await waveNamesFor(who, cid, acc, sr.s.period_to);
  if (pick.fail) { return pick.fail; }
  if (pick.error) { return fail('KTC’s Wave record could not be read. Nothing was changed.', 503); }
  if (!pick.names.length) { return fail(FIX_WORDS.wave_account[0], 409, { code: 'wave_account' }); }
  var r = await rpcFix(who.db, 'acct_stmt_reconcile_wave', { p_statement: sr.s.id, p_revision: rev, p_actor: who.profileId, p_private: who.privateAll, p_names: pick.names });
  if (r.fail) { return r.fail; }
  var no = fixDbAnswer(r.data); if (no) { return no; }
  return json({ ok: true, revision: r.data.revision, basis: 'wave' });
}
async function reconcileNoteAction(who, body) {
  var sr = await statementRow(who, body.statement_id); if (sr.fail) { return sr.fail; }
  if (!sr.rights.reconcile) { return fail('Reconciling is for the super admin and the accountants switched on for this company’s bank statements.', 403); }
  var rev = body.revision; if (!Number.isSafeInteger(rev) || rev < 0) { return fail('Reload the statement and try again.', 400); }
  var note = typeof body.note === 'string' ? body.note.trim() : '';
  if (note.length < 20 || note.length > 1000) { return fail(FIX_WORDS.note[0], 400, { code: 'note' }); }
  var hubClosing = body.hub_closing === null || body.hub_closing === undefined ? null : body.hub_closing;
  if (hubClosing !== null && !isCents(hubClosing)) { return fail('Something in the request is not valid. Nothing was changed.', 400); }
  var src = ['wave', 'feed', 'wave+feed'].indexOf(String(body.source || '')) >= 0 ? String(body.source) : null;
  var r = await rpcFix(who.db, 'acct_stmt_reconcile_note', { p_statement: sr.s.id, p_revision: rev, p_actor: who.profileId, p_private: who.privateAll, p_note: note, p_hub_closing: hubClosing, p_source: src });
  if (r.fail) { return r.fail; }
  var no = fixDbAnswer(r.data); if (no) { return no; }
  return json({ ok: true, revision: r.data.revision, basis: 'note' });
}
// ── the one entry point ─────────────────────────────────────────────────────────────────────────────────────────────────────
export async function statementsRequest(req, access) {
  var who = await statementIdentity(access);
  if (who.error) { return fail(who.error, who.status); }
  var rb = await readBody(req);
  if (rb.error) { return fail(rb.error, rb.status); }
  var body = rb.body; var action = String(body.action || '');
  if (action === 'scope') {
    return json({ ok: true, super_admin: who.superAdmin, companies: who.companies.map(function (c) { return { key: c, name: who.names[c], rights: who.rights[c] }; }) });
  }
  if (!who.companies.length) { return fail('Bank statements are for the super admin and the people switched on for a company’s bank statements or Tax pack reports. Nothing was shown.', 403); }
  try {
    if (action === 'private_bank_links') {
      if (!who.superAdmin) return fail('Private company links require super admin access.', 403);
      const companyIds = who.companies.filter(bankCompanyId);
      if (!companyIds.length) return json({ ok: true, companies: [], links: [], accounts: [] });
      const links = await who.db.from('bank_connections')
        .select('id,institution_name,status,last_synced,wave_business_id').in('wave_business_id', companyIds).neq('status','archived');
      const accounts = await who.db.from('plaid_accounts')
        .select('connection_id,name,mask,type,iso_currency,wave_business_id').in('wave_business_id', companyIds);
      if (links.error || accounts.error) return fail('Unable to load private bank links.', 503);
      return json({ ok: true, companies: companyIds.map(key => ({ key, name: who.names[key] })),
        links: links.data, accounts: accounts.data });
    }
    if (action === 'add_company') {
      if (!who.superAdmin) return fail('Only a super admin can create a bank company.', 403);
      var label = bankCompanyLabel(body.name);
      if (!label) return fail('Use a distinct company name of 2 to 100 characters without slashes or a vertical bar.', 400);
      var saved = await who.db.from('acct_bank_companies').insert({ label: label, created_by: who.profileId }).select('id,label').single();
      if (saved.error?.code === '23505') return fail('A company with that name already exists. Select it in the company list.', 409);
      if (saved.error || !bankCompanyId(saved.data?.id)) return fail('The company could not be confirmed. Refresh the list before retrying.', 503);
      return json({ ok: true, company: { key: saved.data.id, name: saved.data.label } });
    }
    if (action === 'grid') { return await gridAction(who); }
    if (action === 'download_manifest') {
      if (!Array.isArray(body.accounts) || !body.accounts.length || body.accounts.length > 120 ||
          body.accounts.some(function (value) {
            if (typeof value !== 'string') { return true; }
            var parts = value.split('|');
            return parts.length !== 2 || (!STATEMENT_COMPANIES.includes(parts[0]) && !bankCompanyId(parts[0])) || !ACCOUNT_KEY.test(parts[1]);
          }) || !realDate(body.from) || !realDate(body.to) || body.from > body.to ||
          body.from < GRID_FROM || body.to > GRID_TO) { return fail('Choose the accounts and a date range in the statement archive.', 400); }
      return await gridAction(who, body);
    }
    if (action === 'detail') { return await detailAction(who, body); }
    if (action === 'upload_start') { return await uploadStart(who, body); }
    if (action === 'upload_done') { return await uploadDone(who, body); }
    if (action === 'add_account') { return await addAccount(who, body); }
    if (action === 'open_start') { return await openStart(who, body); }
    if (action === 'open_part') { return await openPart(who, body); }
    if (action === 'line_statements') { return await lineStatements(who, body); }
    if (action === 'archive_accept') { return await acceptArchive(who, body); }
    if (action === 'auto_reconcile') { return await autoReconcileAction(who, body); }
    if (action === 'add_statement_line' || action === 'add_statement_lines') return await addStatementLine(who, body, req);
    if (action === 'compare_lines') { return await compareLinesAction(who, body); }
    if (action === 'other_side') { return await otherSideAction(who, body); }
    if (action === 'fix_date' || action === 'fix_exclude' || action === 'fix_undo') { return await fixAction(who, body, action); }
    if (action === 'reconcile_wave') { return await reconcileWaveAction(who, body); }
    if (action === 'reconcile_note') { return await reconcileNoteAction(who, body); }
    if (['correct_line', 'set_closing', 'set_opening', 'approve_opening', 'tick', 'reconcile', 'reopen', 'void'].indexOf(action) >= 0) { return await writeAction(who, body, action); }
  } catch (e) {
    return fail('The server could not confirm the result. Refresh to check the saved status before retrying.', 500, { lost: true });
  }
  return fail('Unknown action.', 400);
}

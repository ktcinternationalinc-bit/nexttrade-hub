// KTC Wave archive reports (Max 4 Dec 2026: "pull everything that we have in Wave into my system … use that to do the taxes").
// RUNS the real report logic (src/lib/ktc-wave-archive.js) and the real /api/accounting/ktc-wave-archive route (sign-in stubbed) on
// SYNTHETIC numbers only (the repo is public — the real ledger never comes here). The proof on the real KTC ledger is the private
// dry run in D:\GITHUB\_test-tools\wave-ktc-load (verify-reports.mjs).
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }
console.log('KTC Wave archive reports');

var L = require(path.join(root, 'src/lib/ktc-wave-archive.js'));
function acct(name, group, d, c) { return { account_key: name, account_name: name, account_group: group, account_type: group, kind: group === 'Income' ? 'income' : group === 'Expense' ? 'expense' : 'other', debit_minor: d, credit_minor: c, lines: 1 }; }
// all years to the as-of date: bank 900 debit, loan 300 credit, owner 100 credit, income 2000 credit (1200 this year), expense 1500 debit (900 this year)
var ALL = [acct('Bank', 'Asset', 1000, 100), acct('Loan', 'Liability', 0, 300), acct('Owner', 'Equity', 0, 100), acct('Sales', 'Income', 0, 2000), acct('Rent', 'Expense', 1500, 0)];
var YEAR = [acct('Sales', 'Income', 0, 1200), acct('Rent', 'Expense', 900, 0)];

var tb = L.trialBalance(ALL, YEAR);
check('trial balance: debits = credits', tb.balanced && tb.debit_minor === tb.credit_minor, tb);
check('trial balance: income/expense only this year', tb.rows.some(function (r) { return r.account === 'Sales' && r.credit_minor === 1200; }) && tb.rows.some(function (r) { return r.account === 'Rent' && r.debit_minor === 900; }), tb.rows);
check('trial balance: earlier years profit is one retained-earnings line (500 − 200 = 200 credit)', tb.rows.some(function (r) { return /earlier years/.test(r.account) && r.credit_minor === 200; }), tb.rows);
var pl = L.profitLoss(YEAR);
check('P&L: income 1200, expenses 900, net 300', pl.income_minor === 1200 && pl.expense_minor === 900 && pl.net_minor === 300, pl);
var bs = L.balanceSheet(ALL, YEAR);
check('balance sheet: assets 900 = liabilities 300 + equity 600', bs.balanced && bs.assets_minor === 900 && bs.liabilities_minor === 300 && bs.equity_minor === 600, bs);
check('balance sheet: profit split earlier years 200 / this year 300', bs.equity.some(function (r) { return /earlier/.test(r.account) && r.amount_minor === 200; }) && bs.equity.some(function (r) { return /this year/.test(r.account) && r.amount_minor === 300; }), bs.equity);
check('cut-over: Wave last day is 31 Oct 2026', L.WAVE_LAST_DAY === '2026-10-31');
check('cut-over: 2026 full year -> archive to 31 Oct, ClickBooks from 1 Nov', JSON.stringify(L.clampPeriod('2026-01-01', '2026-12-31')) === JSON.stringify({ archive: { from: '2026-01-01', to: '2026-10-31' }, after: { from: '2026-11-01', to: '2026-12-31' } }));
check('cut-over: a period after it has no archive part', L.clampPeriod('2026-11-01', '2026-11-30').archive === null);
check('cut-over: 2025 untouched', L.clampPeriod('2025-01-01', '2025-12-31').after === null);
var csv = L.glCsv([{ posted_date: '2025-01-02', transaction_ref: 'T1', account_name: '=HYPERLINK("x")', account_group: 'Asset', description: 'a, "b"', debit_minor: 12345, credit_minor: 0 }]);
check('GL CSV: header + row, amounts in dollars', csv.split('\r\n')[0].indexOf('Date,Wave transaction,Account') === 0 && csv.indexOf('123.45') > 0, csv);
check('GL CSV: a formula in a cell is made harmless; commas and quotes escaped', csv.indexOf("'=HYPERLINK") > 0 && csv.indexOf('"a, ""b"""') > 0, csv);

// ---- the real route, sign-in stubbed ----
var who = { isVerifiedSuperAdmin: true };
var calls = [];
var fakeDb = { rpc: function (name, args) { calls.push([name, args]); if (name === 'wave_history_ledger_totals') { return Promise.resolve({ data: args.p_from === '2000-01-01' ? ALL : YEAR, error: null }); }
  if (name === 'wave_history_ledger_lines') { var n = args.p_after_month ? 3 : 1000; var out = []; for (var i = 0; i < n; i++) { out.push({ month_start: '2025-01-01', source_row: (args.p_after_row || 0) + i + 1, posted_date: '2025-01-02', debit_minor: 1, credit_minor: 1 }); } return Promise.resolve({ data: out, error: null }); }
  if (name === 'wave_history_files') { return Promise.resolve({ data: [{ sha256: 'a'.repeat(64), file_name: 'P&L.pdf', file_kind: 'wave_report', byte_size: 3 }], error: null }); }
  if (name === 'wave_history_file_bytes') { var big = args.p_sha256 === 'b'.repeat(64); return Promise.resolve({ data: [{ file_name: big ? 'x.pdf' : 'P&L.pdf', file_kind: 'wave_report', byte_size: big ? 9 : 3, bytes: '\\x414243' }], error: null }); }
  return Promise.resolve({ data: null, error: { code: 'X' } }); }, from: function () { throw new Error('the archive route must not read tables directly'); } };
var bvPath = path.join(root, 'src/lib/bank-visibility.js');
var origResolve = Module._resolveFilename;
var stubPath = path.join(__dirname, '.ktc-wave-archive-stub.js');
fs.writeFileSync(stubPath, 'module.exports = { authorizeBankVisibility: function () { var w = global.__KWA_WHO; if (w.throw401) { var e = new Error("x"); e.status = 401; return Promise.reject(e); } return Promise.resolve(Object.assign({ db: global.__KWA_DB }, w)); } };');
// permissions stubbed too (6 Dec: Tax pack grants open the books): global.__KWA_PERMS = the switches on, null = permissions unreadable
var spPath = path.join(root, 'src/lib/server-permissions.js');
var spStub = path.join(__dirname, '.ktc-wave-archive-perm-stub.js');
fs.writeFileSync(spStub, 'module.exports = { loadUserPermissions: function () { var p = global.__KWA_PERMS; return Promise.resolve(p === null ? { readError: true } : { perms: p || [] }); }, userHasPermission: function (ctx, perm) { return !!(ctx && ctx.perms && ctx.perms.indexOf(perm) >= 0); } };');
Module._resolveFilename = function (req, parent) { var r = origResolve.apply(this, arguments); return r === bvPath ? stubPath : r === spPath ? spStub : r; };
global.__KWA_DB = fakeDb;
var route = require(path.join(root, 'src/app/api/accounting/ktc-wave-archive/route.js'));
function call(body) { global.__KWA_WHO = who; return route.POST(new Request('https://hub.test/api/accounting/ktc-wave-archive', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer t' }, body: JSON.stringify(body) })).then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); }); }

(async function () {
  try {
    who = { isVerifiedSuperAdmin: false, canViewFullDashboard: true, canViewBankBalances: true };
    var r = await call({ report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('route: not the super admin -> 403, nothing read', r.status === 403 && calls.length === 0, r);
    who = { throw401: true };
    r = await call({ report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('route: no verified sign-in -> 401', r.status === 401, r);
    who = { isVerifiedSuperAdmin: true };
    r = await call({ report: 'nope', from: '2025-01-01', to: '2025-12-31' });
    check('route: unknown report refused', r.status === 400, r);
    calls = []; r = await call({ report: 'profit_loss', from: '2026-01-01', to: '2026-12-31' });
    check('route: P&L 2026 archive part stops at 31 Oct', r.status === 200 && calls[0][1].p_to === '2026-10-31' && r.j.archive_period.to === '2026-10-31', [r, calls]);
    check('route: Wave after the cut-over is a separate comparison, not in the totals', r.j.after_cutover_wave && calls[1][1].p_from === '2026-11-01' && r.j.data.net_minor === 300, r.j);
    check('route: every call is for business ktc', calls.every(function (c) { return c[1].p_business === 'ktc'; }), calls);
    calls = []; r = await call({ report: 'trial_balance', to: '2025-12-31' });
    check('route: trial balance reads all years + the calendar year', r.status === 200 && calls[0][1].p_from === '2000-01-01' && calls[1][1].p_from === '2025-01-01' && r.j.data.balanced, [r, calls]);
    calls = []; r = await call({ report: 'balance_sheet', to: '2026-12-31' });
    check('route: balance sheet after the cut-over is shown at 31 Oct 2026', r.status === 200 && calls[0][1].p_to === '2026-10-31' && r.j.data.balanced, r.j);
    calls = []; r = await call({ report: 'general_ledger', from: '2025-01-01', to: '2025-12-31' });
    check('route: GL pages until a short page (1000 + 3 lines), keyset after the last line', r.status === 200 && r.j.lines === 1003 && r.j.complete === true && calls[1][1].p_after_row === 1000, [r.j.lines, calls.length]);
    calls = []; r = await call({ report: 'profit_loss', from: '2026-11-01', to: '2026-11-30' });
    check('route: a period wholly after the cut-over reads no archive totals', r.status === 200 && !r.j.data && r.j.archive_period === null, r.j);
    var src = fs.readFileSync(path.join(root, 'src/app/api/accounting/ktc-wave-archive/route.js'), 'utf8');
    check('route source: read-only (no insert/update/delete/upsert, only the four read functions)', !/\.(insert|update|delete|upsert)\(/.test(src) && (src.match(/rpc\('([a-z_]+)'/g) || []).every(function (x) { return /wave_history_(ledger_(totals|lines)|files|file_bytes)'/.test(x); }));
    // ---- all-business history (Max 5-6 Dec 2026): one book per request, never mixed; KANDIL EGYPT kept out (Max 6 Dec) ----
    calls = []; r = await call({ business: 'kandil_egypt', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('books: a business not on the list (KANDIL EGYPT kept out) is refused, nothing read', r.status === 400 && calls.length === 0, r);
    calls = []; r = await call({ business: 'nextrade_qbo', report: 'profit_loss', from: '2026-01-01', to: '2026-12-31' });
    check('books: Nextrade QuickBooks stops at 31 May 2026, the Hub from 1 Jun 2026', r.status === 200 && calls[0][1].p_to === '2026-05-31' && calls[1][1].p_from === '2026-06-01' && r.j.archive_period.to === '2026-05-31', [r.j, calls]);
    check('books: every Nextrade call is for nextrade_qbo only', calls.every(function (c) { return c[1].p_business === 'nextrade_qbo'; }), calls);
    calls = []; r = await call({ business: 'nextrade_qbo', report: 'categories', from: '2025-01-01', to: '2025-12-31' });
    check('books: by category = one row per account, income first', r.status === 200 && Array.isArray(r.j.data) && r.j.data.length === YEAR.length && r.j.data[0].group === 'Income', r.j);
    calls = []; r = await call({ business: 'nextrade_qbo', report: 'category_lines', account: 'Nothing', from: '2025-01-01', to: '2025-12-31' });
    check('books: the lines of one category are only that category', r.status === 200 && r.j.total_lines === 0 && r.j.rows.length === 0, r.j);
    calls = []; r = await call({ business: 'ktc', report: 'files' });
    check('files: the list (no bytes) for the chosen business', r.status === 200 && r.j.files.length === 1 && calls[0][0] === 'wave_history_files' && calls[0][1].p_business === 'ktc' && !('bytes' in r.j.files[0]), r.j);
    calls = []; r = await call({ business: 'ktc', report: 'file', sha256: 'a'.repeat(64) });
    check('files: one file comes back whole (bytea -> base64), with its type', r.status === 200 && Buffer.from(r.j.base64, 'base64').toString() === 'ABC' && r.j.content_type === 'application/pdf', r.j);
    r = await call({ business: 'ktc', report: 'file', sha256: 'b'.repeat(64) });
    check('files: a file whose size does not match is never sent', r.status === 500 && !r.j.base64, r.j);
    r = await call({ business: 'ktc', report: 'file', sha256: 'not-a-sha' });
    check('files: a bad file id is refused', r.status === 400, r.j);
    check('lib: QuickBooks groups read as Wave groups', L.normalizeGroup('Cost of Goods Sold') === 'Expense' && L.normalizeGroup('Expenses') === 'Expense' && L.normalizeGroup('Other Income') === 'Income' && L.normalizeGroup('Assets') === 'Asset' && L.normalizeGroup('Liabilities') === 'Liability');
    var qb = L.profitLoss(L.normalizeTotals([acct('Sales', 'Income', 0, 1000), acct('COGS', 'Cost of Goods Sold', 600, 0), acct('Rent', 'Expenses', 100, 0), acct('Interest', 'Other Income', 0, 5)]));
    check('lib: a QuickBooks P&L (COGS + expenses + other income) nets right: 1005 - 700 = 305', qb.income_minor === 1005 && qb.expense_minor === 700 && qb.net_minor === 305, qb);
    var acc = fs.readFileSync(path.join(root, 'src/components/AccountingTab.jsx'), 'utf8');
    check('screen: Transaction history tab only for the super admin', acc.indexOf("if (tab[0] === 'archived_books') { return isSuper; }") >= 0 && acc.indexOf("sub === 'archived_books' && isSuper && <div className=\"p-3\"><KtcWaveArchivePanel picker />") >= 0);
    // ---- 6 Dec (Max: "also available for permissions and accountant permission"): the Tax pack switches open the books ----
    var PAY_TOT = [acct('Sales', 'Income', 0, 1000), acct('Salaries', 'Expense', 400, 0), acct('Rent', 'Expense', 100, 0)];
    var PAY_LINES = [{ month_start: '2025-01-01', source_row: 1, posted_date: '2025-01-02', account_name: 'Rent', other_accounts: 'Bank', debit_minor: 100, credit_minor: 0 },
      { month_start: '2025-01-01', source_row: 2, posted_date: '2025-01-03', account_name: 'Bank', other_accounts: 'Salaries', debit_minor: 0, credit_minor: 400 },
      { month_start: '2025-01-01', source_row: 3, posted_date: '2025-01-03', account_name: 'Salaries', other_accounts: 'Bank', debit_minor: 400, credit_minor: 0 }];
    var payDb = { rpc: function (name, args) { calls.push([name, args]);
      if (name === 'wave_history_ledger_totals') { return Promise.resolve({ data: PAY_TOT, error: null }); }
      if (name === 'wave_history_ledger_lines') { return Promise.resolve({ data: PAY_LINES, error: null }); }
      if (name === 'wave_history_files') { return Promise.resolve({ data: [{ sha256: 'c'.repeat(64), file_name: 'customers.csv', file_kind: 'customers', byte_size: 3 }, { sha256: 'd'.repeat(64), file_name: '941.pdf', file_kind: 'tax_form', byte_size: 3 }, { sha256: 'e'.repeat(64), file_name: 'ledger.csv', file_kind: 'accounting', byte_size: 3 }], error: null }); }
      if (name === 'wave_history_file_bytes') { var cust = args.p_sha256 === 'c'.repeat(64); return Promise.resolve({ data: [{ file_name: cust ? 'customers.csv' : '941.pdf', file_kind: cust ? 'customers' : 'tax_form', byte_size: 3, bytes: '\\x414243' }], error: null }); }
      return Promise.resolve({ data: null, error: { code: 'X' } }); }, from: function () { throw new Error('no table reads'); } };
    global.__KWA_DB = payDb;
    who = { isVerifiedSuperAdmin: false, profileId: 'p1' };
    global.__KWA_PERMS = ['tax_pack.company.ktc'];
    calls = []; r = await call({ business: 'ktc', report: 'categories', from: '2025-01-01', to: '2025-12-31' });
    check('grants: a company switch without "Tax pack: view" opens nothing', r.status === 403 && calls.length === 0, r);
    global.__KWA_PERMS = null;
    calls = []; r = await call({ business: 'ktc', report: 'categories', from: '2025-01-01', to: '2025-12-31' });
    check('grants: permissions unreadable -> 503, nothing read (fails closed)', r.status === 503 && calls.length === 0, r);
    global.__KWA_PERMS = ['tax_pack.view'];
    calls = []; r = await call({ report: 'scope' });
    check('grants: "Tax pack: view" with no company switched on opens no book', r.status === 403 && calls.length === 0, r);
    global.__KWA_PERMS = ['tax_pack.view', 'tax_pack.company.ktc'];
    r = await call({ report: 'scope' });
    check('grants: scope = the books of the companies switched on (KTC only), no payroll', r.status === 200 && JSON.stringify(r.j.books) === '["ktc"]' && r.j.payroll === false && r.j.super_admin === false, r.j);
    calls = []; r = await call({ business: 'nextrade_qbo', report: 'categories', from: '2025-01-01', to: '2025-12-31' });
    check('grants: a book whose company is not switched on is refused, nothing read', r.status === 403 && calls.length === 0, r);
    calls = []; r = await call({ business: 'ktc', report: 'categories', from: '2025-01-01', to: '2025-12-31' });
    check('payroll: by category leaves the payroll category out and says so', r.status === 200 && r.j.data.length === 2 && !r.j.data.some(function (x) { return x.account === 'Salaries'; }) && r.j.payroll_left_out === 1, r.j);
    r = await call({ business: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('payroll: a P&L that holds payroll is refused, not shown without it', r.status === 403 && !r.j.data && /payroll/i.test(r.j.error), r.j);
    r = await call({ business: 'ktc', report: 'trial_balance', to: '2025-12-31' });
    check('payroll: a trial balance that holds payroll is refused', r.status === 403 && !r.j.data, r.j);
    r = await call({ business: 'ktc', report: 'category_lines', account: 'Salaries', from: '2025-01-01', to: '2025-12-31' });
    check('payroll: the lines of a payroll category are refused', r.status === 403 && !r.j.rows, r.j);
    r = await call({ business: 'ktc', report: 'category_lines', account: 'Bank', from: '2025-01-01', to: '2025-12-31' });
    check('payroll: a bank line paying payroll is left out of the bank category (counted)', r.status === 200 && r.j.rows.length === 0 && r.j.payroll_left_out === 1, r.j);
    r = await call({ business: 'ktc', report: 'general_ledger', from: '2025-01-01', to: '2025-12-31' });
    check('payroll: the General Ledger leaves out every line touching payroll (both sides)', r.status === 200 && r.j.lines === 1 && r.j.payroll_left_out === 2 && r.j.csv.indexOf('Salaries') < 0, r.j);
    r = await call({ business: 'ktc', report: 'files' });
    check('payroll: saved files = the lists only (no ledger export, no tax form)', r.status === 200 && r.j.files.length === 1 && r.j.files[0].file_kind === 'customers' && r.j.files_left_out === 2, r.j);
    r = await call({ business: 'ktc', report: 'file', sha256: 'd'.repeat(64) });
    check('payroll: a tax form is never sent without the payroll switch', r.status === 403 && !r.j.base64, r.j);
    r = await call({ business: 'ktc', report: 'file', sha256: 'c'.repeat(64) });
    check('payroll: a customer list opens', r.status === 200 && Buffer.from(r.j.base64, 'base64').toString() === 'ABC', r.j);
    global.__KWA_PERMS = ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.nextrade', 'tax_pack.payroll'];
    r = await call({ report: 'scope' });
    check('grants: both companies switched on -> their books (Nextrade: Wave + QuickBooks, each on its own), payroll on', r.status === 200 && JSON.stringify(r.j.books) === '["ktc","nextrade","nextrade_qbo"]' && r.j.payroll === true, r.j);
    r = await call({ business: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('payroll: with "Tax pack: payroll" the full P&L shows (1000 - 500 = 500)', r.status === 200 && r.j.data.net_minor === 500 && !r.j.payroll_left_out, r.j);
    r = await call({ business: 'ktc', report: 'files' });
    check('payroll: with the payroll switch every saved file is listed', r.status === 200 && r.j.files.length === 3 && !r.j.files_left_out, r.j);
    global.__KWA_DB = fakeDb; global.__KWA_PERMS = undefined;
    check('window: the route uses the same history-window switch and clamp as the Tax pack', src.indexOf('REPORTS_USE_VISIBILITY_WINDOW === true && !who.superAdmin') >= 0 && src.indexOf('clampFrom(from, floor)') >= 0);
    var fence = require(path.join(root, 'src/lib/accountant-fence.js'));
    check('fence: an accountant sign-in may use this route (its own switches decide the rest)', fence.ACCOUNTANT_ALLOWED_API.indexOf('/api/accounting/ktc-wave-archive') >= 0);
    // CHANGED ON PURPOSE (accounting portal shell, 12 Dec 2026): /tax-pack is now a thin page that mounts the portal in
    // src/components/accounting-portal/, so "the page" here is the page plus the portal shell files (__tests__/helpers/accounting-portal-source.js).
    // The History tab became the portal's History menu item (same rule: shown only when the server opens a book, with only those books).
    var tp = require('./helpers/accounting-portal-source').portalSource(root);
    check('screen: the portal shows History only when the server opens a book, with only those books', tp.indexOf("if (key === 'history') { return !!(c.histBooks && c.histBooks.length); }") >= 0 && tp.indexOf("section === 'history' && histBooks && histBooks.length > 0 && <PortalHistory books={histBooks} />") >= 0 && tp.indexOf('<KtcWaveArchivePanel picker books={histBooks} />') >= 0);
    var sql = fs.readFileSync(path.join(root, 'sql/ktc-wave-archive.sql'), 'utf8');
    check('SQL: add-only (no drop / truncate / delete / alter of existing tables / update)', !/\b(drop|truncate|delete\s+from|update\s+wave_history|rename)\b/i.test(sql) && !/alter table wave_history\.(imports|entries)/i.test(sql));
    check('SQL: new tables RLS on, signed-in users and anon get nothing', (sql.match(/enable row level security/g) || []).length === 4 && /revoke all on wave_history\.source_files[^;]*from public, anon, authenticated/.test(sql) && /revoke all on function public\.wave_history_ledger_totals[^;]*from public, anon, authenticated/.test(sql));
    check('SQL: service_role gets select + insert only (no update/delete)', /grant select, insert on wave_history\.source_files, wave_history\.source_file_parts, wave_history\.entry_details, wave_history\.source_rows to service_role/.test(sql) && !/grant[^;]*(update|delete)[^;]*to service_role/i.test(sql));
    check('repo holds no KTC data (no CSV, no amounts file)', !fs.existsSync(path.join(root, 'accounting.csv')) && !/5dd72707-9114/.test(sql));
    var panel = fs.readFileSync(path.join(root, 'src/components/KtcWaveArchivePanel.jsx'), 'utf8');
    var host = fs.readFileSync(path.join(root, 'src/components/KtcWorklistsTab.jsx'), 'utf8');
    check('screen: panel imported and shown to the super admin only', /import KtcWaveArchivePanel from '\.\/KtcWaveArchivePanel'/.test(host) && /super_admin'\)\) && <KtcWaveArchivePanel \/>/.test(host) && /hubFetch\('\/api\/accounting\/ktc-wave-archive'/.test(panel));
  } catch (e) { failN++; console.log('  ✗ FAIL: threw ' + (e && e.stack)); }
  try { fs.unlinkSync(stubPath); } catch (e) {}
  try { fs.unlinkSync(spStub); } catch (e) {}
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})();

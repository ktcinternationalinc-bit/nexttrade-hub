// The Accounting portal shell (Max 11-12 Dec 2026: "one fantastic, phenomenal, sharp, professional portal that has all this ...
// comparable or better than QuickBooks and Wave Financials"; "Obviously you need to be able to download a report ... to a PDF").
// RUNS the new report helpers (P&L by month, vs last year, Cash Flow Statement, the lines behind a number, payroll files) and the real
// /api/accounting/tax-pack route on a fake database, checks who may open what (the company fence, payroll), loads the left menu, renders
// the report screens, and checks that the page mounts every spot. SYNTHETIC numbers only (the repo is public).
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
console.log('Accounting portal');

// ---------- the sign-in stub BEFORE anything imports it ----------
var bvPath = path.join(root, 'src/lib/bank-visibility.js');
var stubPath = path.join(__dirname, '.accounting-portal-bv-stub.js');
fs.writeFileSync(stubPath, 'function E(m,s){var e=new Error(m);e.status=s;return e;}\nmodule.exports = { BankVisibilityError: function(){}, identityFromBearerToken: function () { return Promise.reject(E("no",401)); }, rememberedRequestIdentity: function () { return null; },\n' +
  ' authorizeBankVisibility: function () { var w = global.__AP_WHO; if (w.throw401) { return Promise.reject(E("x", 401)); } return Promise.resolve(Object.assign({ db: global.__AP_DB, authUserId: "a", profileId: w.profileId || "p1" }, w)); } };\n');
var origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent) { var r = origResolve.apply(this, arguments); return r === bvPath ? stubPath : r; };

var L = require(path.join(root, 'src/lib/tax-pack-reports.js'));
var PH = require('./helpers/accounting-portal-source');
var React = require('react'); var RDS = require('react-dom/server');

// ---------- 1. dates and columns ----------
console.log('1. dates and month columns');
check('shiftYear: same day a year earlier; 29 Feb → 28 Feb', L.shiftYear('2025-12-31', -1) === '2024-12-31' && L.shiftYear('2024-02-29', 1) === '2025-02-28' && L.prevDay('2026-01-01') === '2025-12-31' && L.nextDay('2026-10-31') === '2026-11-01');
var mc = L.monthColumns('2025-01-15', '2025-03-10');
check('monthColumns: one column per month, cut to the period', mc.length === 3 && mc[0].from === '2025-01-15' && mc[0].to === '2025-01-31' && mc[1].label === 'Feb 2025' && mc[1].to === '2025-02-28' && mc[2].to === '2025-03-10', mc);
check('monthColumns: RTM tax year Nov–Oct gives 12 columns starting November', (function () { var c = L.monthColumns('2024-11-01', '2025-10-31'); return c.length === 12 && c[0].key === '2024-11' && c[11].key === '2025-10'; })());

// ---------- 2. P&L by month / vs last year ----------
console.log('2. Profit & Loss by month and vs last year');
function wv(name, group, type, d, c) { return { account_name: name, account_group: group, account_type: type, debit_minor: d, credit_minor: c }; }
var jan = L.mergePnl([{ source: 'wave_ktc', rows: L.pnlRowsFromWave([wv('Sales', 'Income', 'Income', 0, 100000), wv('Rent', 'Expense', 'Operating Expense', 30000, 0)]) }]);
var feb = L.mergePnl([{ source: 'wave_ktc', rows: L.pnlRowsFromWave([wv('Sales', 'Income', 'Income', 0, 50000), wv('Fuel', 'Expense', 'Operating Expense', 10000, 0)]) }]);
var pm = L.pnlColumns([{ key: '2025-01', label: 'Jan 2025', from: '2025-01-01', to: '2025-01-31', pnl: jan }, { key: '2025-02', label: 'Feb 2025', from: '2025-02-01', to: '2025-02-28', pnl: feb }]);
var pmSales = pm.sections[0].rows.filter(function (r) { return r.account === 'Sales'; })[0];
check('by month: one Sales row, a column per month (1000 / 500), total 1500', pmSales.amounts['2025-01'] === 100000 && pmSales.amounts['2025-02'] === 50000 && pmSales.total_minor === 150000, pmSales);
check('by month: an account with no amount in a month is blank there (Fuel only in Feb)', pm.sections.some(function (s) { return s.rows.some(function (r) { return r.account === 'Fuel' && r.amounts['2025-01'] === undefined && r.amounts['2025-02'] === 10000; }); }));
check('by month: net per month (700, 400) adds up to the total (1100) — the same as the P&L of the whole period', pm.net['2025-01'] === 70000 && pm.net['2025-02'] === 40000 && pm.net_minor === 110000 && pm.income_minor === 150000 && pm.expense_minor === 40000, pm.net);
var cmpd = L.pnlCompare({ key: 'current', label: 'this', from: '2025-01-01', to: '2025-12-31', pnl: jan }, { key: 'prior', label: 'last', from: '2024-01-01', to: '2024-12-31', pnl: feb });
var cSales = cmpd.sections[0].rows.filter(function (r) { return r.account === 'Sales'; })[0];
var cRent = cmpd.sections.filter(function (s) { return s.group === 'expense'; })[0].rows.filter(function (r) { return r.account === 'Rent'; })[0];
check('vs last year: change 1000 − 500 = +500, +100%', cSales.amounts.current === 100000 && cSales.amounts.prior === 50000 && cSales.change_minor === 50000 && cSales.change_pct === 100, cSales);
check('vs last year: nothing last year → change shown, no percent (never a divide by zero)', cRent.change_minor === 30000 && cRent.change_pct === null, cRent);
check('vs last year: net profit change 700 − 400 = +300 (+75%)', cmpd.net_change.change_minor === 30000 && cmpd.net_change.change_pct === 75, cmpd.net_change);
var exM = L.portalExportRows('pnl_months', pm); var exC = L.portalExportRows('pnl_compare', cmpd);
check('export by month: Account, one column per month, Total; Net profit row', JSON.stringify(exM[0]) === JSON.stringify(['Account', 'Jan 2025', 'Feb 2025', 'Total']) && exM.some(function (r) { return r[0] === 'Net profit' && r[1] === 700 && r[2] === 400 && r[3] === 1100; }), exM);
check('export vs last year: Change and Change % columns', JSON.stringify(exC[0].slice(-2)) === JSON.stringify(['Change', 'Change %']) && exC.some(function (r) { return r[0] === 'Net profit' && r[3] === 300 && r[4] === 75; }), exC);

// ---------- 3. Cash Flow Statement ----------
console.log('3. Cash Flow Statement');
// one year: sold 1000 on credit, collected 600, rent 300 paid, equipment 200 bought, a loan of 500 received
var waveRows = [wv('Sales', 'Income', 'Income', 0, 100000), wv('Rent', 'Expense', 'Operating Expense', 30000, 0), wv('Accounts Receivable', 'Asset', 'System Receivable Invoice', 100000, 60000),
  wv('Checking', 'Asset', 'Cash and Bank', 110000, 50000), wv('Equipment', 'Asset', 'Property, Plant, Equipment', 20000, 0), wv('Bank loan', 'Liability', 'Loan and Line of Credit', 0, 50000)];
var cf = L.cashFlowFromTotals(waveRows, L.cashFlowClassWave);
check('cash flow: net income 700; less the rise in receivables 400 → operating 300', cf.net_income_minor === 70000 && cf.operating_minor === 30000 && cf.operating.length === 1 && cf.operating[0].amount_minor === -40000, cf);
check('cash flow: equipment bought = investing −200; loan received = financing +500', cf.investing_minor === -20000 && cf.financing_minor === 50000);
check('cash flow: the total (600) equals the change in the cash accounts (balanced)', cf.net_change_minor === 60000 && cf.cash_change_minor === 60000 && cf.balanced === true);
var cbStart = { rows: [{ id: 'b', name: 'Operating bank', type: 'asset', amountCents: 100000, bankSensitive: true }, { id: 'e', name: 'Opening balance equity', type: 'equity', amountCents: 100000 }] };
var cbEnd = { rows: [{ id: 'b', name: 'Operating bank', type: 'asset', amountCents: 135000, bankSensitive: true }, { id: 'e', name: 'Opening balance equity', type: 'equity', amountCents: 100000 }] };
var cfb = L.cashFlowFromBalances(cbStart, cbEnd, 35000);
check('cash flow (Hub books): from two balance sheets + net income; a bank account is cash; balanced', cfb.net_income_minor === 35000 && cfb.net_change_minor === 35000 && cfb.cash_change_minor === 35000 && cfb.balanced, cfb);
var merged = L.mergeCashFlow([{ source: 'wave_ktc', from: '2026-01-01', to: '2026-10-31', flow: cf, begin_cash_minor: 70000, end_cash_minor: 130000 }, { source: 'clickbooks', from: '2026-11-01', to: '2026-12-31', flow: cfb, begin_cash_minor: 100000, end_cash_minor: 135000 }]);
check('cash flow over two books: a column each, totals add up, begin + change = end', merged.sources.join() === 'wave_ktc,clickbooks' && merged.net_change_minor === 95000 && merged.begin_cash_minor === 70000 && merged.end_cash_minor === 165000 && merged.sections[0].totals.wave_ktc === 30000 && merged.sections[0].totals.clickbooks === 35000, merged);
check('cash flow over two books: a hand-over that does not match is shown as a difference (never hidden)', merged.difference_minor === -30000, merged.difference_minor);
var exCf = L.portalExportRows('cash_flow', merged);
check('export cash flow: Net income line, a column per book, Net change in cash, the difference', exCf.some(function (r) { return r[0] === 'Net income' && r[3] === 1050; }) && exCf.some(function (r) { return r[0] === 'Net change in cash' && r[1] === 950; }) && exCf.some(function (r) { return /^Difference/.test(r[0]); }), exCf);
check('cash flow where there is no ledger: plain words why (Nextrade after 31 May 2026, RTM)', /Not available yet for Nextrade after 31 May 2026/.test(L.cashFlowUnavailable('nextrade', '2026-06-01', '2026-12-31')) && /Not available yet for RTM/.test(L.cashFlowUnavailable('rtm', '2025-01-01', '2025-12-31')));

// ---------- 4. the lines behind a number ----------
console.log('4. drill-down helpers');
var many = []; for (var i = 0; i < 3005; i++) { many.push({ date: '2025-01-' + (i % 28 < 9 ? '0' : '') + (i % 28 + 1), source: 'wave_ktc', account: 'Rent', debit_minor: 100, credit_minor: 0 }); }
var dr = L.drillResult(many, 5000);
check('drill: at most 3000 lines listed, but the count and totals cover every line', dr.rows.length === 3000 && dr.count === 3005 && dr.complete === false && dr.debit_minor === 300500 && dr.opening_minor === 5000);
check('drill: lines in date order', dr.rows.every(function (r, k, a) { return !k || a[k - 1].date <= r.date; }));
check('drill: a KTC cash-basis line opens the receivable lines it is the change of', L.waveLineMatches({ account_type: 'System Receivable Invoice', account_name: 'AR' }, L.CASH_ADJ.ar) && !L.waveLineMatches({ account_type: 'Cash and Bank', account_name: 'Checking' }, L.CASH_ADJ.ar));
var exD = L.portalExportRows('drill', Object.assign(L.drillResult([{ date: '2025-01-02', source: 'wave_ktc', account: 'Bank loan', debit_minor: 0, credit_minor: 10000 }], 50000), { account: 'Bank loan', side: 'credit' }));
check('export drill: a liability\'s opening and closing balance sit in the Credit column', exD.some(function (r) { return r[3] === 'Opening balance' && r[4] === '' && r[5] === 500; }) && exD.some(function (r) { return r[3] === 'Closing balance' && r[5] === 600; }), exD);
check('payroll files grouped by form (941 / 940 / W-2 / Texas)', L.payrollFormGroup('Form 941 Q1 2025.pdf') === L.PAYROLL_GROUP_ORDER[0] && L.payrollFormGroup('940 annual') === L.PAYROLL_GROUP_ORDER[1] && L.payrollFormGroup('W-2 copies') === L.PAYROLL_GROUP_ORDER[2] && L.payrollFormGroup('TWC C-3 Q2') === L.PAYROLL_GROUP_ORDER[3] && L.payrollFormGroup('summary', 'payroll_report') === 'Payroll reports');
check('the 941s: said plainly that Intuit QuickBooks Payroll files them', /Intuit QuickBooks Payroll files the federal 941/.test(L.PAYROLL_FILER));
check('whole-year workbook covers every report', ['readiness', 'profit_loss', 'pnl_months', 'pnl_compare', 'balance_sheet', 'trial_balance', 'general_ledger', 'aging', 'cash_flow', 'sales_by_customer', 'list_1099'].every(function (k) { return L.TP_WORKBOOK.indexOf(k) >= 0 && !!L.TP_PORTAL_REPORTS[k]; }));
var sb = L.salesByParty([{ party: 'Cust A', amount_minor: 1000, source: 'wave_ktc' }, { party: 'cust a', amount_minor: 500, source: 'wave_ktc' }, { party: 'Cust B', amount_minor: 2000, source: 'hub_bank' }]);
check('sales by customer: same customer added up, largest first', sb.rows.length === 2 && sb.rows[0].customer === 'Cust B' && sb.rows[1].total_minor === 1500 && sb.total_minor === 3500, sb);

// ---------- 5. the real route ----------
var waveOpen = [wv('Checking', 'Asset', 'Cash and Bank', 70000, 0), wv('Owner contribution', 'Equity', 'Business Owner Contribution and Drawing', 0, 50000), wv('Sales', 'Income', 'Income', 0, 20000)];
var waveLineRows = [
  { month_start: '2025-01-01', source_row: 1, posted_date: '2025-01-05', account_name: 'Rent', account_group: 'Expense', account_type: 'Operating Expense', description: 'RENT JAN', other_accounts: 'Checking', debit_minor: 30000, credit_minor: 0 },
  { month_start: '2025-01-01', source_row: 2, posted_date: '2025-01-05', account_name: 'Checking', account_group: 'Asset', account_type: 'Cash and Bank', description: 'RENT JAN', other_accounts: 'Rent', debit_minor: 0, credit_minor: 30000 },
  { month_start: '2025-01-01', source_row: 3, posted_date: '2025-01-20', account_name: 'Payroll – Salary', account_group: 'Expense', account_type: 'Payroll Expense', description: 'PAYROLL', other_accounts: 'Checking', debit_minor: 9000, credit_minor: 0 },
  { month_start: '2025-01-01', source_row: 4, posted_date: '2025-01-20', account_name: 'Checking', account_group: 'Asset', account_type: 'Cash and Bank', description: 'PAYROLL', other_accounts: 'Payroll – Salary', debit_minor: 0, credit_minor: 9000 }];
var B64 = Buffer.from('abc').toString('base64'); var SHA = { a: new Array(65).join('a'), b: new Array(65).join('b'), c: new Array(65).join('c') };
var files = { nextrade_qbo: [{ file_name: 'Form 941 Q1 2025.pdf', file_kind: 'tax_form', sha256: SHA.a, byte_size: 3, folder: 'Taxes' }, { file_name: 'Payroll summary 2025.xlsx', file_kind: 'payroll_report', sha256: SHA.b, byte_size: 3 }, { file_name: 'Bank statement.pdf', file_kind: 'bank_statement', sha256: SHA.c, byte_size: 3 }] };
var calls = []; var tables = {}; var missingRpc = {};
function rpcData(name, a) {
  if (missingRpc[name]) { return { data: null, error: { code: 'PGRST202' } }; }
  if (name === 'wave_history_ledger_totals') { return { data: a.p_to < '2025-01-01' ? waveOpen : waveRows, error: null }; }
  if (name === 'wave_history_ledger_lines') { return { data: a.p_after_month ? [] : waveLineRows, error: null }; }
  if (name === 'clickbooks_us_report_read') {
    if (a.p_report === 'profit_loss' || a.p_report === 'profit_loss_cash') { return { data: { rows: [{ name: 'Sales', type: 'income', amountCents: 40000 }, { name: 'Utilities', type: 'expense', amountCents: 5000 }] }, error: null }; }
    if (a.p_report === 'balance_sheet') { return { data: a.p_to <= '2026-11-30' ? cbStart : cbEnd, error: null }; }
    if (a.p_report === 'general_ledger') { return { data: { rows: [{ date: '2026-12-03', accountName: 'Utilities', debitCents: 5000, creditCents: 0 }] }, error: null }; }
    return { data: { rows: [], totals: {} }, error: null };
  }
  if (name === 'tax_pack_cash_totals') { return { data: [{ account_key: 'a', account_name: 'TD CHECKING (1)', debit_minor: 90000, credit_minor: 10000 }, { account_key: 'c', account_name: 'Sales', debit_minor: 0, credit_minor: 80000 }], error: null }; }
  if (name === 'tax_pack_cash_lines') { return { data: [], error: null }; }
  if (name === 'wave_history_files') { return { data: files[a.p_business] || [], error: null }; }
  if (name === 'wave_history_file_bytes') { var f = (files[a.p_business] || []).filter(function (x) { return x.sha256 === a.p_sha256; })[0]; return { data: f ? [Object.assign({ bytes: B64 }, f)] : [], error: null }; }
  return { data: null, error: { code: 'X' } };
}
function qb(table) {
  var st = { f: [] }; var api = {};
  ['select', 'eq', 'neq', 'in', 'is', 'not', 'or', 'gte', 'lte', 'order', 'limit'].forEach(function (m) { api[m] = function () { st.f.push([m].concat([].slice.call(arguments))); return api; }; });
  api.range = function (a) { st.from = a; return api; };
  api.then = function (res, rej) { calls.push(['from', table, st.f]); var rows = st.from > 0 ? [] : (tables[table] || []); return Promise.resolve({ data: rows, error: null }).then(res, rej); };
  return api;
}
global.__AP_DB = { rpc: function (name, args) { calls.push([name, args]); return Promise.resolve(rpcData(name, args)); }, from: qb };
var route = require(path.join(root, 'src/app/api/accounting/tax-pack/route.js'));
var who;
function call(body) { global.__AP_WHO = who; return route.POST(new Request('https://hub.test/api/accounting/tax-pack', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer t' }, body: JSON.stringify(body) })).then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); }); }
function dataCalls() { return calls.filter(function (c) { return c[0] !== 'from' || (c[1] !== 'users' && c[1] !== 'module_permissions'); }); }
function perms(list) { return list.map(function (k) { return { module_name: k, has_access: true }; }); }

(async function () {
  try {
    console.log('5. the route: new reports');
    who = { isVerifiedSuperAdmin: true }; tables.users = [{ id: 'p1', role: 'owner', name: 'Test Owner', email: 'owner@example.test' }];
    var r = await call({ report: 'scope' });
    check('scope: the name for the top bar; not an accountant', r.status === 200 && r.j.name === 'Test Owner' && r.j.accountant === false && r.j.payroll === true, r.j);
    calls = []; r = await call({ company: 'ktc', report: 'pnl_months', from: '2025-01-01', to: '2025-03-31', basis: 'accrual' });
    var monthCalls = calls.filter(function (c) { return c[0] === 'wave_history_ledger_totals'; });
    check('P&L by month: one column per month, each read for its own dates', r.status === 200 && r.j.data.columns.length === 3 && monthCalls.length === 3 && monthCalls[0][1].p_from === '2025-01-01' && monthCalls[0][1].p_to === '2025-01-31' && monthCalls[2][1].p_from === '2025-03-01', [r.status, monthCalls]);
    check('P&L by month: net 700 a month, 2100 for the quarter; Excel rows made from the answer', r.j.data.net['2025-02'] === 70000 && r.j.data.net_minor === 210000 && L.portalExportRows('pnl_months', r.j.data)[0].length === 5, r.j.data.net);
    r = await call({ company: 'ktc', report: 'pnl_months', from: '2024-01-01', to: '2026-12-31' });
    check('P&L by month: more than 24 months is refused with a plain message', r.status === 422 && /24 months or fewer/.test(r.j.error), r);
    r = await call({ company: 'ktc', report: 'pnl_months', from: '2025-01-01', to: '2025-02-28', basis: 'cash' });
    check('KTC cash months count the two actual January payments once with no second adjustment', r.status === 200 && r.j.basis_key === 'cash' && r.j.data.net['2025-01'] === -39000 && r.j.data.net['2025-02'] === 0 && r.j.data.net_minor === -39000 && !r.j.data.sections.some(function (s) { return s.rows.some(function (x) { return x.cash_adjustment; }); }) && /when received/.test(r.j.notes.join(' ')), r.j);
    calls = []; r = await call({ company: 'ktc', report: 'pnl_compare', from: '2025-01-01', to: '2025-12-31', basis: 'accrual' });
    check('vs last year: the same dates one year earlier, read separately', r.status === 200 && r.j.prior.from === '2024-01-01' && r.j.prior.to === '2024-12-31' && calls.some(function (c) { return c[0] === 'wave_history_ledger_totals' && c[1].p_from === '2024-01-01' && c[1].p_to === '2024-12-31'; }), r.j.prior);
    check('vs last year: net 700 this year, 200 last year, +500 (+250%)', r.j.data.net.current === 70000 && r.j.data.net.prior === 20000 && r.j.data.net_change.change_minor === 50000 && r.j.data.net_change.change_pct === 250, r.j.data.net_change);
    r = await call({ company: 'rtm', report: 'pnl_compare', from: '2025-01-01', to: '2025-12-31' });
    check('vs last year for RTM: says last year can be incomplete', r.status === 200 && /RTM’s bank lines in the Hub start in late 2024/.test(r.j.notes.join(' ')), r.j.notes);

    console.log('6. the route: Cash Flow Statement');
    r = await call({ company: 'ktc', report: 'cash_flow', from: '2025-01-01', to: '2025-12-31' });
    check('KTC 2025 cash flow from Wave: operating 300, investing −200, financing 500, balanced', r.status === 200 && r.j.data.sections[0].total_minor === 30000 && r.j.data.sections[1].total_minor === -20000 && r.j.data.sections[2].total_minor === 50000 && r.j.data.unbalanced.length === 0, r.j.data);
    check('KTC 2025 cash flow: begins with the cash in the books the day before (700), ends at 1300, no difference', r.j.data.begin_cash_minor === 70000 && r.j.data.end_cash_minor === 130000 && r.j.data.difference_minor === 0, r.j.data);
    calls = []; r = await call({ company: 'ktc', report: 'cash_flow', from: '2026-12-01', to: '2026-12-31' });
    var bsCalls = calls.filter(function (c) { return c[0] === 'clickbooks_us_report_read' && c[1].p_report === 'balance_sheet'; });
    check('KTC Dec 2026 cash flow from the Hub books: balance sheets of 30 Nov and 31 Dec; +350', r.status === 200 && bsCalls.length === 2 && bsCalls[0][1].p_to === '2026-11-30' && bsCalls[1][1].p_to === '2026-12-31' && r.j.data.net_change_minor === 35000 && r.j.data.end_cash_minor === 135000, [r.j.data, bsCalls]);
    r = await call({ company: 'ktc', report: 'cash_flow', from: '2026-01-01', to: '2026-12-31' });
    check('KTC 2026 cash flow: a column for Wave and one for the Hub books; a hand-over mismatch is a note, not hidden', r.status === 200 && r.j.data.sources.join() === 'wave_ktc,clickbooks' && r.j.data.difference_minor !== 0 && /opening balances at the hand-over/.test(r.j.notes.join(' ')), r.j);
    calls = []; r = await call({ company: 'nextrade', report: 'cash_flow', from: '2026-06-01', to: '2026-12-31' });
    check('Nextrade after 31 May 2026: not available yet, said why; nothing guessed, no bank lines read', r.status === 200 && r.j.data === null && /Not available yet for Nextrade/.test(r.j.notes.join(' ')) && !!r.j.cash_flow_unavailable && !calls.some(function (c) { return c[1] === 'bank_transactions'; }), r.j);
    r = await call({ company: 'nextrade', report: 'cash_flow', from: '2026-01-01', to: '2026-12-31' });
    check('Nextrade 2026: the Wave months are shown and the statement says it is partial', r.status === 200 && r.j.data && r.j.data.periods[0].to === '2026-05-31' && /Partial statement/.test(r.j.notes.join(' ')) && /Not available yet for Nextrade/.test(r.j.notes.join(' ')), r.j);
    r = await call({ company: 'rtm', report: 'cash_flow', from: '2025-01-01', to: '2025-12-31' });
    check('RTM: not available yet, said why', r.status === 200 && r.j.data === null && /Not available yet for RTM/.test(r.j.notes.join(' ')), r.j);

    console.log('7. the route: the lines behind a number — who may open them');
    r = await call({ company: 'ktc', report: 'drill', from: '2025-01-01', to: '2025-12-31', account: 'Rent', basis: 'accrual' });
    check('drill: the Rent lines of the period, the total = the P&L amount', r.status === 200 && r.j.data.rows.length === 1 && r.j.data.debit_minor === 30000 && r.j.data.account === 'Rent', r.j.data);
    r = await call({ company: 'ktc', report: 'drill', from: '2025-01-01', to: '2025-12-31', account: 'Checking', kind: 'balance', side: 'debit' });
    check('drill (balance): the opening balance from the day before + the lines; closing = the balance sheet', r.status === 200 && r.j.data.opening_minor === 70000 && r.j.data.kind === 'balance' && r.j.data.side === 'debit' && r.j.data.rows.length === 2, r.j.data);
    r = await call({ company: 'ktc', report: 'drill', from: '2025-01-01', to: '2025-12-31', group: 'pnl', basis: 'accrual' });
    check('drill (net profit): every P&L account\'s lines', r.status === 200 && r.j.data.group === 'pnl' && r.j.data.rows.some(function (x) { return x.account === 'Rent'; }), r.j.data);
    r = await call({ company: 'ktc', report: 'drill', from: '2026-12-01', to: '2026-12-31', account: 'Utilities' });
    check('December cash excludes an accrual-only utility line with no posted bank payment', r.status === 200 && r.j.basis_key === 'cash' && r.j.data.rows.length === 0 && r.j.data.complete, r.j.data);
    r = await call({ company: 'ktc', report: 'drill', from: '2026-12-01', to: '2026-12-31', account: 'Utilities', basis: 'accrual' });
    check('drill: Hub books (ClickBooks) lines too', r.status === 200 && r.j.data.rows.length === 1 && r.j.data.rows[0].source === 'clickbooks', r.j.data);
    r = await call({ company: 'rtm', report: 'drill', from: '2025-01-01', to: '2025-12-31', account: 'Rent', kind: 'balance' });
    check('drill (balance) where there is no balance sheet → refused in plain words', r.status === 422 && /no balance sheet/.test(r.j.error), r);
    r = await call({ company: 'ktc', report: 'drill', from: '2025-01-01', to: '2025-12-31' });
    check('drill: nothing chosen → 400', r.status === 400, r);
    r = await call({ company: 'ktc', report: 'drill', from: '2025-01-01', to: '2025-12-31', account: 'Rent', source: 'mars' });
    check('drill: an unknown book → 400', r.status === 400, r);

    // staff with "Tax pack: View" for Nextrade only — the company fence
    who = { isVerifiedSuperAdmin: false, profileId: 'p1' }; tables.users = [{ id: 'p1', role: 'admin', name: 'Test Staff' }];
    tables.module_permissions = perms(['tax_pack.view', 'tax_pack.company.nextrade']);
    calls = []; r = await call({ company: 'ktc', report: 'drill', from: '2025-01-01', to: '2025-12-31', account: 'Rent' });
    check('fence: a company not switched on → 403 before anything is read (drill)', r.status === 403 && /not switched on for KTC/.test(r.j.error) && dataCalls().length === 0, [r, dataCalls()]);
    calls = []; r = await call({ company: 'ktc', report: 'cash_flow', from: '2025-01-01', to: '2025-12-31' });
    check('fence: … and every new report (cash flow, by month, vs last year, home, payroll)', r.status === 403 && dataCalls().length === 0, r);
    var fenced = true;
    for (var rep of ['pnl_months', 'pnl_compare', 'home', 'payroll', 'payroll_file', 'sales_by_customer']) { calls = []; r = await call({ company: 'rtm', report: rep, from: '2025-01-01', to: '2025-12-31' }); if (r.status !== 403 || dataCalls().length) { fenced = false; } }
    check('fence: RTM refused for all six, nothing read', fenced);
    who = { throw401: true }; r = await call({ company: 'ktc', report: 'drill', from: '2025-01-01', to: '2025-12-31', account: 'Rent' });
    check('no verified sign-in → 401 (a body user id is never trusted)', r.status === 401, r);

    // staff with KTC but not payroll
    who = { isVerifiedSuperAdmin: false, profileId: 'p1' }; tables.module_permissions = perms(['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.nextrade']);
    r = await call({ company: 'ktc', report: 'drill', from: '2025-01-01', to: '2025-12-31', account: 'Payroll – Salary' });
    check('payroll: staff without "Tax pack: payroll" cannot open a payroll account\'s lines (403)', r.status === 403 && /payroll/i.test(r.j.error), r);
    r = await call({ company: 'ktc', report: 'drill', from: '2025-01-01', to: '2025-12-31', account: 'Checking', kind: 'balance', side: 'debit' });
    check('payroll: … and a bank account\'s lines leave the payroll payments out, counted', r.status === 200 && r.j.data.rows.length === 1 && r.j.data.payroll_left_out === 1 && !/PAYROLL/.test(JSON.stringify(r.j.data.rows)), r.j.data);
    r = await call({ company: 'ktc', report: 'payroll', from: '2025-01-01', to: '2025-12-31' });
    check('payroll: the saved payroll files are refused to staff without the switch (403)', r.status === 403 && /payroll/i.test(r.j.error), r);
    r = await call({ company: 'nextrade', report: 'payroll_file', from: '2025-01-01', to: '2025-12-31', book: 'nextrade_qbo', sha256: SHA.a });
    check('payroll: … and so is a payroll file (403, no bytes)', r.status === 403 && !r.j.data, r);
    r = await call({ report: 'scope' });
    check('scope: staff without the switch → payroll off (the menu hides Payroll)', r.status === 200 && r.j.payroll === false && r.j.accountant === false, r.j);
    r = await call({ company: 'ktc', report: 'sales_by_customer', from: '2025-01-01', to: '2025-12-31' });
    check('sales by customer needs Managerial accounting insight (restricted, nothing sent)', r.status === 200 && r.j.data === null && r.j.restricted === true, r.j);
    r = await call({ company: 'ktc', report: 'home', from: '2025-01-01', to: '2025-12-31', basis: 'accrual' });
    check('home without insight: AP shown, AR not sent', r.status === 200 && r.j.data.ar_minor === null && r.j.data.ar_restricted === true && typeof r.j.data.ap_minor === 'number' && r.j.data.pnl.net_minor === 70000, r.j.data);

    // private bank accounts (Nextrade Hub bank lines)
    tables.company_categories = [{ key: 'sales', label: 'Sales', kind: 'income' }, { key: 'wages', label: 'Wages', kind: 'expense', is_payroll: true }];
    tables.plaid_accounts = [{ plaid_account_id: 'private-test', name: 'Restricted cash account', is_private: true }, { plaid_account_id: 'visible', name: 'Operating', mask: '1234' }];
    tables.bank_transactions = [{ id: 't1', account_id: 'private-test', direction: 'in', amount_abs: 987, company_category: 'sales', date: '2026-07-10', posted_date: '2026-07-10', name: 'PRIVATE IN' },
      { id: 't2', account_id: 'visible', direction: 'in', amount_abs: 100, company_category: 'sales', date: '2026-07-11', posted_date: '2026-07-11', name: 'CUSTOMER PAYMENT' },
      { id: 't3', account_id: 'visible', direction: 'out', amount_abs: 50, company_category: 'wages', date: '2026-07-12', posted_date: '2026-07-12', name: 'WAGES' }];
    r = await call({ company: 'nextrade', report: 'drill', from: '2026-07-01', to: '2026-07-31', account: 'Sales' });
    check('drill: lines on a private bank account are left out (counted, never named)', r.status === 200 && r.j.data.rows.length === 1 && r.j.data.credit_minor === 10000 && r.j.private_left_out === 1 && !/PRIVATE IN|Restricted cash account|private-test/.test(JSON.stringify(r.j)), r.j);
    r = await call({ company: 'nextrade', report: 'drill', from: '2026-07-01', to: '2026-07-31', account: 'Wages' });
    check('drill: a payroll category (is_payroll) is refused to staff without payroll', r.status === 403, r);

    // the accountant: payroll always (Max 11 Dec)
    tables.users = [{ id: 'p1', role: 'accountant', name: 'Test Accountant' }]; tables.module_permissions = perms(['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.nextrade']);
    r = await call({ report: 'scope' });
    check('scope: an accountant → payroll on, accountant true (no "Back to the Hub"), name shown', r.status === 200 && r.j.payroll === true && r.j.accountant === true && r.j.name === 'Test Accountant', r.j);
    r = await call({ company: 'ktc', report: 'drill', from: '2025-01-01', to: '2025-12-31', account: 'Payroll – Salary' });
    check('accountant: opens the payroll lines', r.status === 200 && r.j.data.rows.length === 1 && r.j.data.payroll_left_out === 0, r.j.data);
    r = await call({ company: 'nextrade', report: 'payroll', from: '2025-01-01', to: '2025-12-31' });
    check('accountant: Nextrade payroll files listed by form (941 first); a bank statement is not a payroll file', r.status === 200 && r.j.data.files.length === 2 && r.j.data.files[0].form === L.PAYROLL_GROUP_ORDER[0] && r.j.data.files.every(function (f) { return f.kind !== 'bank_statement'; }) && /Intuit QuickBooks Payroll/.test(r.j.data.filer), r.j);
    r = await call({ company: 'ktc', report: 'payroll', from: '2025-01-01', to: '2025-12-31' });
    check('accountant: KTC has no saved payroll files yet — said plainly', r.status === 200 && r.j.data.files.length === 0 && /No payroll reports or tax forms are saved/.test(r.j.notes.join(' ')), r.j);
    r = await call({ company: 'nextrade', report: 'payroll_file', from: '2025-01-01', to: '2025-12-31', book: 'nextrade_qbo', sha256: SHA.a });
    check('accountant: one payroll file opens (bytes, name, type)', r.status === 200 && r.j.data.base64 === B64 && r.j.data.file_name === 'Form 941 Q1 2025.pdf' && /pdf/.test(r.j.data.content_type), r.j);
    r = await call({ company: 'ktc', report: 'payroll_file', from: '2025-01-01', to: '2025-12-31', book: 'nextrade_qbo', sha256: SHA.a });
    check('payroll file: a file of another company\'s books is refused (KTC cannot open Nextrade\'s)', r.status === 403 && !r.j.data, r);
    r = await call({ company: 'nextrade', report: 'payroll_file', from: '2025-01-01', to: '2025-12-31', book: 'nextrade_qbo', sha256: SHA.c });
    check('payroll file: only payroll reports and tax forms open here (a bank statement → 403)', r.status === 403, r);
    r = await call({ company: 'nextrade', report: 'payroll_file', from: '2025-01-01', to: '2025-12-31', book: 'nextrade_qbo', sha256: 'not-a-hash' });
    check('payroll file: a malformed file id → 400', r.status === 400, r);
    r = await call({ company: 'rtm', report: 'payroll', from: '2025-01-01', to: '2025-12-31' });
    check('accountant: RTM not switched on → 403 even for payroll', r.status === 403, r);
  } catch (e) { failN++; console.log('  ✗ FAIL: threw ' + (e && e.stack)); }

  try {
    // ---------- 8. the left menu ----------
    console.log('8. the left menu: every spot, and who sees it');
    var stubs = PH.browserStubs();
    var M = PH.loadPortal(root, 'portal-menu.js', stubs);
    var keys = []; M.PORTAL_GROUPS.forEach(function (g) { g.items.forEach(function (t) { keys.push(t[0]); }); });
    check('menu: every spot the brief names', ['home', 'statements', 'transactions', 'bank', 'categories', 'sales', 'purchases', 'profit_loss', 'balance_sheet', 'trial_balance', 'general_ledger', 'aging', 'cash_flow', 'sales_by_customer', 'journal', 'list_1099', 'payroll', 'readiness', 'close', 'history', 'documents'].every(function (k) { return keys.indexOf(k) >= 0; }), keys);
    // CHANGED ON PURPOSE v55.83-AGW (Max 12 Dec: "We have all of the breakdowns of the income, the expenses. We can change it right in there"): Income & expenses sits right under Home
    check('menu: groups in QuickBooks order', M.PORTAL_GROUPS.map(function (g) { return g.label; }).join('|') === 'Home|Income & expenses|Banking|Sales|Purchases|Reports|Journal entries|Taxes|Close the books|History|Documents');
    var acctAll = { companies: { ktc: { reports: true, bank: true, categories: true }, nextrade: { reports: true } } };
    var staffCtx = { allowed: ['ktc'], acct: { companies: {} }, histBooks: [], payroll: false };
    check('menu: Payroll hidden for staff without the payroll switch', !M.itemVisible('payroll', staffCtx) && M.portalMenu(staffCtx).every(function (g) { return g.items.every(function (t) { return t[0] !== 'payroll'; }); }));
    check('menu: Payroll shown for the super admin / accountants / the payroll switch (scope.payroll)', M.itemVisible('payroll', Object.assign({}, staffCtx, { payroll: true })));
    check('menu: Bank transactions / Categories only with a company switched on for them; History only with a book', !M.itemVisible('bank', staffCtx) && !M.itemVisible('categories', staffCtx) && !M.itemVisible('history', staffCtx) && M.itemVisible('bank', { allowed: ['ktc'], acct: acctAll }) && M.itemVisible('history', { histBooks: ['ktc'] }));
    // Codex QA 12 Dec 07:12Z: each Data spot opens with its OWN switch, for exactly the companies switched on for it — never by Reports alone
    function spots(ctx) { var out = []; M.portalMenu(ctx).forEach(function (g) { g.items.forEach(function (t) { out.push(t[0]); }); }); return out.join(','); }
    var ntSales = { allowed: [], acct: { companies: { nextrade: { sales: true } } }, histBooks: [] };
    check('scoped: Nextrade Sales only (no Reports) → the menu is Sales alone, and the company buttons are Nextrade alone', spots(ntSales) === 'sales' && M.firstItem(ntSales) === 'sales' && JSON.stringify(M.sectionCompanies('sales', ntSales)) === JSON.stringify(['nextrade']), spots(ntSales));
    var jOnly = { allowed: [], acct: { companies: { rtm: { journal: true, journal_view: true } } }, histBooks: [] };
    check('scoped: Journal only (RTM) → Journal entries alone, for RTM alone', spots(jOnly) === 'journal' && JSON.stringify(M.sectionCompanies('journal', jOnly)) === JSON.stringify(['rtm']), spots(jOnly));
    var mix = { allowed: ['ktc'], acct: { companies: { ktc: { reports: true, journal_view: true }, nextrade: { sales: true } } }, histBooks: [] };
    check('scoped: KTC Reports + Nextrade Sales → reports for KTC only, Sales for Nextrade only, Journal (view) for KTC only', M.itemVisible('profit_loss', mix) && M.itemVisible('sales', mix) && !M.itemVisible('purchases', mix) &&
      JSON.stringify(M.sectionCompanies('profit_loss', mix)) === JSON.stringify(['ktc']) && JSON.stringify(M.sectionCompanies('sales', mix)) === JSON.stringify(['nextrade']) && JSON.stringify(M.sectionCompanies('journal', mix)) === JSON.stringify(['ktc']), spots(mix));
    var reportsOnly = { allowed: ['ktc'], acct: { companies: { ktc: { reports: true } } }, histBooks: [] };
    check('scoped: Reports alone does NOT open Sales / Purchases / Close / Documents / Transactions', ['sales', 'purchases', 'close', 'documents', 'transactions'].every(function (k) { return !M.itemVisible(k, reportsOnly); }), spots(reportsOnly));
    var revoked = { allowed: [], acct: { companies: { nextrade: { sales: false } } }, histBooks: [] };
    check('scoped: a switch taken away → that spot and its company are gone (empty menu here)', spots(revoked) === '' && M.sectionCompanies('sales', revoked).length === 0, spots(revoked));
    var tx = { allowed: [], acct: { companies: { rtm: { bank: true } } }, histBooks: [] };
    check('scoped: Transactions follows the Bank switch (RTM only)', M.itemVisible('transactions', tx) && JSON.stringify(M.sectionCompanies('transactions', tx)) === JSON.stringify(['rtm']));
    var stmt = { allowed: ['ktc'], acct: { companies: { rtm: { statements: true } } }, histBooks: [] };
    check('scoped: Bank statements → Reports companies plus the statements switch', JSON.stringify(M.sectionCompanies('statements', stmt)) === JSON.stringify(['ktc', 'rtm']));
    var shellSrc = fs.readFileSync(path.join(PH.portalDir(root), 'AccountingPortal.jsx'), 'utf8');
    check('shell: the company buttons, year and period follow the spot chosen (sectionCompanies), and a company not open there is swapped for one that is',
      /var secCos = ready \? sectionCompanies\(section, menuCtx\)/.test(shellSrc) && /\{secCos\.map\(function \(k\)/.test(shellSrc) && /\{openHere && <span role="group" aria-label="Year"/.test(shellSrc) &&
      /if \(ready && secCos\.length && secCos\.indexOf\(company\) < 0\) \{ pickCompany\(secCos\[0\]\); \}/.test(shellSrc) && !/\{\(allowed \|\| \[\]\)\.map\(function \(k\)/.test(shellSrc));
    check('menu: no company open → no reports; nothing at all → empty menu', !M.itemVisible('profit_loss', { allowed: [], acct: { companies: {} } }) && M.portalMenu({ allowed: [], acct: { companies: {} }, histBooks: [] }).length === 0);
    check('menu: companiesFor reads the accountant scope per area', M.companiesFor(acctAll, 'bank').join() === 'ktc' && M.companiesFor(acctAll, 'reports').join() === 'ktc,nextrade' && M.companiesFor(null, 'bank').length === 0);
    check('menu: categorization checks use the canonical Hub editor, not the separate bank feed', M.AREA_SECTION['Bank reconciliation'] === 'statements' && M.AREA_SECTION.Uncategorised === 'income_expenses' && M.AREA_SECTION.Payroll === 'income_expenses');

    // ---------- 9. the page mounts every spot ----------
    console.log('9. the page mounts every spot');
    var page = fs.readFileSync(path.join(root, 'src/app/tax-pack/page.jsx'), 'utf8');
    var shell = fs.readFileSync(path.join(PH.portalDir(root), 'AccountingPortal.jsx'), 'utf8');
    var src = PH.portalSource(root);
    check('/tax-pack mounts the Accounting portal', /import AccountingPortal from '\.\.\/\.\.\/components\/accounting-portal\/AccountingPortal'/.test(page) && /<AccountingPortal \/>/.test(page));
    // CHANGED ON PURPOSE (merge with Build 1, 12 Dec): the section now mounts Build 1's screen (real PDFs + reconcile), also for accountants
    // switched on for a company's bank statements; the old masked screen is no longer rendered.
    check('Bank statements & reconciliation: the statements build\'s screen is mounted', /<BankStatementsPortal refreshVersion=\{statementVersion\} \/>/.test(shell) && /import BankStatementsPortal from '\.\.\/BankStatementsPortal'/.test(shell) && !/<MonthlyBankStatements/.test(shell) && /companiesFor\(acct, 'statements'\)/.test(shell));
    // CHANGED ON PURPOSE (v55.83-AHM, Max 13 Dec: a date outside the period switches the top period to Custom dates): the Data sections
    // also get onPeriod (Transactions uses it; the others ignore it).
    check('the six Data sections retain company/date/scope/theme and add Hub category navigation with report invalidation', ['Transactions', 'Sales', 'Purchases', 'Journal', 'Close', 'Documents'].every(function (n) { return shell.indexOf("import * as " + n + "Part from './Portal" + n + "'") >= 0; }) && /<Part key=\{section \+ company\} company=\{company\} from=\{period \? period\.from : ''\} to=\{period \? period\.to : ''\} scope=\{acct\} theme=\{THEME\} onChanged=\{forgetAnswers\} onCategorize=\{mayOpen \? function \(\) \{ go\('income_expenses'\); \} : null\}\s+onPeriod=\{function \(p\) \{ setKind\('custom'\); setCFrom\(p\.from\); setCTo\(p\.to\); clearReport\(\); \}\} \/>/.test(shell));
    check('every menu spot has a screen in the shell', keys.every(function (k) { var M2 = M; return M2.REPORT_SECTIONS[k] || M2.DATA_SECTIONS[k] || shell.indexOf("section === '" + k + "'") >= 0; }), keys.filter(function (k) { return !(M.REPORT_SECTIONS[k] || M.DATA_SECTIONS[k] || shell.indexOf("section === '" + k + "'") >= 0); }));
    check('nothing disappears: accountant bank lines and categories, History (archive panel), 1099, readiness, whole-year Excel', /<AccountantBank companies=\{companiesFor\(acct, 'bank'\)\} scope=\{acct && acct\.companies\} windowFrom=\{acct && acct\.window_from\} \/>/.test(shell) && /<AccountantCategories companies=\{companiesFor\(acct, 'categories'\)\} \/>/.test(shell) && /<PortalHistory books=\{histBooks\} \/>/.test(shell) && /<Tax1099 res=\{res\} ctx=\{ctx\} \/>/.test(shell) && /Whole \{yearName\(company, year\)\} → one Excel/.test(shell));
    check('P&L: Total / By month / vs last year', /PNL_VIEWS\.map/.test(shell) && JSON.stringify(M.PNL_VIEWS.map(function (v) { return v[0]; })) === JSON.stringify(['profit_loss', 'pnl_months', 'pnl_compare']));
    check('downloads: Download Excel and Download PDF on every report and on the lines behind a number', (src.match(/>Download Excel</g) || []).length >= 3 && (src.match(/>Download PDF</g) || []).length >= 3);
    check('PDF: only the report prints (the app is hidden), with page numbers; no pop-up window', /#tp-app\{display:none/.test(src.replace(/\s+/g, '')) && /counter\(page\)/.test(src) && /counter\(pages\)/.test(src) && !/window\.open\(/.test(src) && /window\.print\(\)/.test(shell));
    check('one server call only (the Tax pack route, with the sign-in token); read only', (src.match(/hubFetch\(/g) || []).length === 1 && !/method: '(PUT|PATCH|DELETE)'/.test(src) && !/supabase\s*\.\s*(from|rpc|storage)\(/.test(src));
    check('look: the theme colours, square edges, 14px', /bg: '#000'/.test(src) && /gap: '#dc2626'/.test(src) && /check: '#ca8a04'/.test(src) && /ok: '#16a34a'/.test(src) && /blue: '#2563eb'/.test(src) && /borderRadius: 0/.test(src) && /fontSize: 14/.test(src));
    check('iPad: the menu folds into a button under 900px', /@media \(max-width: ?900px\)/.test(src) && /tp-menu-toggle/.test(shell));
    // CHANGED ON PURPOSE (merge with the data build, 12 Dec): the six placeholders are now the real sections — default export, the agreed
    // props, and the plain words when a company is not switched on
    check('the six Data sections: default export, the agreed props, "Not switched on for this company"', PH.DATA_FILES.every(function (f) { var s = fs.readFileSync(path.join(PH.portalDir(root), f), 'utf8'); return /export default function Portal/.test(s) && /props\.company|\{ ?company/.test(s) && /Not switched on for this company/.test(s); }));

    // ---------- 10. the screens render ----------
    console.log('10. the screens render');
    // the real Data sections (merged 12 Dec) load the shared kit → the browser sign-in client: made-up settings, no network used
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL) { process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost.test'; }
    if (!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) { process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'; }
    var withL = PH.browserStubs({ '../../lib/tax-pack-reports': L });
    var R = PH.loadPortal(root, 'PortalReports.jsx', withL);
    var ctx = { ask: function () { return new Promise(function () {}); }, onExcel: function () {}, onPdf: function () {}, onOpen: function () {}, canOpen: function () { return true; } };
    function html(res) { return RDS.renderToStaticMarkup(React.createElement(R.ReportView, { res: res, ctx: ctx })); }
    var base = { ok: true, company: 'ktc', from: '2025-01-01', to: '2025-12-31', basis: L.TP_COMPANIES.ktc.basis, basis_key: 'cash', segments: [{ source: 'wave_ktc', from: '2025-01-01', to: '2025-12-31', label: L.SOURCES.wave_ktc }], notes: [] };
    var hM = html(Object.assign({}, base, { report: 'pnl_months', data: pm }));
    check('by month renders: a column per month, clickable amounts, Excel + PDF', /Jan 2025/.test(hM) && /Feb 2025/.test(hM) && /tp-amount/.test(hM) && /Download Excel/.test(hM) && /Download PDF/.test(hM));
    var hC = html(Object.assign({}, base, { report: 'pnl_compare', data: cmpd, prior: { from: '2024-01-01', to: '2024-12-31', segments: [] } }));
    check('vs last year renders: This period / Same period last year / Change %', /This period/.test(hC) && /Same period last year/.test(hC) && /Change %/.test(hC) && /100\.0%|\+100/.test(hC));
    var hF = html(Object.assign({}, base, { report: 'cash_flow', data: merged }));
    check('cash flow renders: the three sections, net change, the difference', /Operating activities/.test(hF) && /Investing activities/.test(hF) && /Financing activities/.test(hF) && /Net change in cash/.test(hF) && /Difference to the cash accounts/.test(hF));
    var hU = html(Object.assign({}, base, { company: 'rtm', report: 'cash_flow', data: null, notes: [L.cashFlowUnavailable('rtm', '2025-01-01', '2025-12-31')] }));
    check('cash flow not available renders the reason', /Not available yet for RTM/.test(hU));
    var hA = html(Object.assign({}, base, { report: 'aging', data: { ar: null, ap: L.agingFromDocs('ap', 'hub_bills', [], [], '2025-12-31'), ar_restricted: true } }));
    check('aging renders and AR says Restricted without the switch', /aging-ar-restricted/.test(hA) && /Vendors we owe/.test(hA));
    var T = PH.loadPortal(root, 'PortalTax.jsx', withL);
    var hP = RDS.renderToStaticMarkup(React.createElement(T.Payroll, { company: 'nextrade', period: { from: '2025-01-01', to: '2025-12-31' }, ask: ctx.ask }));
    check('payroll screen says who files the 941s', /Intuit QuickBooks Payroll files the federal 941/.test(hP));
    var AP = PH.loadPortal(root, 'AccountingPortal.jsx', withL);
    var hShell = RDS.renderToStaticMarkup(React.createElement(AP.default));
    check('the shell renders (menu, top bar, sign-out) before the scopes are read', /Accounting portal menu/.test(hShell) && /Sign out/.test(hShell) && /Checking what is open to you/.test(hShell));
    // CHANGED ON PURPOSE (merge with the data build): the real sections load the shared kit, which loads the browser sign-in client — give it
    // made-up settings (no network is used: with nothing switched on the sections make no server call)
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL) { process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost.test'; }
    if (!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) { process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'; }
    PH.DATA_FILES.forEach(function (f) { var D = PH.loadPortal(root, f, withL); var h = RDS.renderToStaticMarkup(React.createElement(D.default, { company: 'ktc', from: '2025-01-01', to: '2025-12-31', scope: { companies: {} }, theme: {} })); if (!/Not switched on for this company/.test(h)) { failN++; console.log('  ✗ FAIL: ' + f + ' does not render the not-switched-on words: ' + h.substring(0, 200)); } });
    check('the six Data sections render (nothing switched on → the plain words, no server call)', true);
  } catch (e) { failN++; console.log('  ✗ FAIL: threw ' + (e && e.stack)); }
  try { fs.unlinkSync(stubPath); } catch (e) {}
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})();

// Tax pack (Max 5 Dec 2026: "25 was not filed. None of them were filed. So we need to have everything ready." — KTC, Nextrade, RTM).
// RUNS the real report logic (src/lib/tax-pack-reports.js) and the real /api/accounting/tax-pack route (sign-in stubbed, fake database) on
// SYNTHETIC numbers only (the repo is public — no real ledger, name or amount comes here).
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
console.log('Tax pack');

// ---------- the sign-in stub (bank-visibility) is in place BEFORE anything imports it ----------
var bvPath = path.join(root, 'src/lib/bank-visibility.js');
var stubPath = path.join(__dirname, '.tax-pack-bv-stub.js');
fs.writeFileSync(stubPath, 'function E(m,s){var e=new Error(m);e.status=s;return e;}\nmodule.exports = { BankVisibilityError: function(){}, identityFromBearerToken: function () { return Promise.reject(E("no",401)); }, rememberedRequestIdentity: function () { return null; },\n' +
  ' authorizeBankVisibility: function () { var w = global.__TP_WHO; if (w.throw401) { return Promise.reject(E("x", 401)); } return Promise.resolve(Object.assign({ db: global.__TP_DB, authUserId: "a", profileId: w.profileId || "p1" }, w)); } };\n');
var origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent) { var r = origResolve.apply(this, arguments); return r === bvPath ? stubPath : r; };

var L = require(path.join(root, 'src/lib/tax-pack-reports.js'));

// ---------- periods and sources ----------
check('period: whole year', JSON.stringify(L.periodOf('2025', 'year')) === JSON.stringify({ from: '2025-01-01', to: '2025-12-31' }));
check('period: Q2', JSON.stringify(L.periodOf('2026', 'quarter', '2')) === JSON.stringify({ from: '2026-04-01', to: '2026-06-30' }));
check('period: February 2025 has 28 days', L.periodOf('2025', 'month', '2').to === '2025-02-28');
check('period: custom dates backwards refused', L.periodOf('2025', 'custom', null, '2025-05-01', '2025-04-01') === null);
function srcs(c, f, t) { return L.segmentsFor(c, f, t).map(function (s) { return s.source + ':' + s.from + '>' + s.to; }).join(' | '); }
check('KTC 2025 = Wave only', srcs('ktc', '2025-01-01', '2025-12-31') === 'wave_ktc:2025-01-01>2025-12-31');
check('KTC 2026 = Wave to 31 Oct, Hub books from 1 Nov (no day twice)', srcs('ktc', '2026-01-01', '2026-12-31') === 'wave_ktc:2026-01-01>2026-10-31 | clickbooks:2026-11-01>2026-12-31');
check('KTC Dec 2026 = Hub books only', srcs('ktc', '2026-12-01', '2026-12-31') === 'clickbooks:2026-12-01>2026-12-31');
check('Nextrade 2026 = Wave history to 31 May, Hub bank lines from 1 Jun', srcs('nextrade', '2026-01-01', '2026-12-31') === 'wave_cash:2026-01-01>2026-05-31 | hub_bank:2026-06-01>2026-12-31');
check('Nextrade 2025 = Wave history only', srcs('nextrade', '2025-01-01', '2025-12-31') === 'wave_cash:2025-01-01>2025-12-31');
check('RTM = Hub bank lines only', srcs('rtm', '2025-01-01', '2025-12-31') === 'hub_bank:2025-01-01>2025-12-31');
check('balance sheet source at a date', L.asOfSource('ktc', '2025-12-31') === 'wave_ktc' && L.asOfSource('ktc', '2026-12-31') === 'clickbooks' && L.asOfSource('nextrade', '2025-12-31') === 'wave_cash' && L.asOfSource('nextrade', '2026-12-31') === null && L.asOfSource('rtm', '2025-12-31') === null);

// ---------- Nextrade Wave account grouping ----------
function cls(name, kind) { var c = L.cashAccountClass(name, kind); return (c.group || c.bs) + (c.guessed ? '?' : '') + (c.uncategorized ? '!' : ''); }
check('grouping: checking = asset, credit card = liability (guessed)', cls('TD BUSINESS CHECKING (100)') === 'Asset?' && cls('CREDITCARD (1234)') === 'Liability?');
check('grouping: Sales = income, Purchases = cost of goods, Office Supplies = expense (guessed)', cls('Sales') === 'income?' && cls('Purchases – Parts & Materials') === 'cogs?' && cls('Office Supplies') === 'expense?');
check('grouping: Uncategorized Expense is marked uncategorised, not guessed', cls('Uncategorized Expense') === 'expense!');
check('grouping: a saved kind wins over the name', cls('Sales', 'expense') === 'expense' && cls('Office Supplies', 'asset') === 'Asset');
check('grouping: payroll liabilities stay on the balance sheet', cls('Payroll Liabilities') === 'Liability?');
check('grouping: running costs named after an asset or a liability stay costs (vehicle fuel, liability insurance, interest expense)', cls('Vehicle – Fuel') === 'expense?' && cls('liability Insurance') === 'expense?' && cls('Interest Expense') === 'expense?' && cls('Machinery and Equipment') === 'Asset?' && cls('Accrued Interest Payable') === 'Liability?');

// ---------- P&L ----------
var wave = [{ account_name: 'Sales', account_group: 'Income', account_type: 'Income', debit_minor: 0, credit_minor: 100000 },
  { account_name: 'Rent', account_group: 'Expense', account_type: 'Operating Expense', debit_minor: 30000, credit_minor: 0 },
  { account_name: 'Goods', account_group: 'Expense', account_type: 'Cost of Goods Sold', debit_minor: 20000, credit_minor: 0 },
  { account_name: 'Bank', account_group: 'Asset', account_type: 'Cash and Bank', debit_minor: 50000, credit_minor: 0 }];
var cb = { rows: [{ name: 'Sales', type: 'income', amountCents: 40000 }, { name: 'Utilities', type: 'expense', amountCents: 5000 }] };
var pl = L.mergePnl([{ source: 'wave_ktc', rows: L.pnlRowsFromWave(wave) }, { source: 'clickbooks', rows: L.pnlRowsFromClickbooks(cb) }]);
var sales = pl.sections[0].rows.filter(function (r) { return r.account === 'Sales'; })[0];
check('P&L: one Sales row with a column per source (Wave 1000 + Hub 400 = 1400)', sales.amounts.wave_ktc === 100000 && sales.amounts.clickbooks === 40000 && sales.total_minor === 140000, sales);
check('P&L: income 1400, cost of goods 200, expenses 350, net 850', pl.income_minor === 140000 && pl.cogs_minor === 20000 && pl.expense_minor === 35000 && pl.net_minor === 85000, pl);
check('P&L: net per source adds up to the total (Wave 500 + Hub 350)', pl.net_by_source.wave_ktc === 50000 && pl.net_by_source.clickbooks === 35000);
check('P&L: balance-sheet accounts never in the P&L', !JSON.stringify(pl.sections).includes('"Bank"'));
var cats = [{ key: 'sales', label: 'Sales', kind: 'income' }, { key: 'rent', label: 'Rent', kind: 'expense' }, { key: 'wages', label: 'Wages', kind: 'expense', is_payroll: true }, { key: 'loan', label: 'Loan', kind: 'not_pnl' }];
var bank = [{ direction: 'in', amount_abs: 500, company_category: 'sales' }, { direction: 'out', amount_abs: 100, company_category: 'rent' }, { direction: 'out', amount_abs: 70, company_category: 'wages' },
  { direction: 'out', amount_abs: 999, company_category: 'rent', transfer_group_id: 'g' }, { direction: 'out', amount_abs: 40, company_category: null }, { direction: 'in', amount_abs: 1000, company_category: 'loan' }, { direction: 'out', amount_abs: 5, company_category: 'rent', pending: true }];
var pb = L.pnlFromBank(bank, cats);
var pbm = L.mergePnl([{ source: 'hub_bank', rows: pb.rows, review: pb.review }]);
check('bank P&L: income 500, expenses 170 (rent + wages), transfer / pending / loan left out', pbm.income_minor === 50000 && pbm.expense_minor === 17000 && pbm.net_minor === 33000, pbm);
check('bank P&L: a line with no category is listed apart and NOT in the totals', pbm.review.count === 1 && pbm.review.money_out_minor === 4000);
check('bank P&L: payroll category is marked payroll', pb.rows.some(function (r) { return r.account === 'Wages' && r.payroll === true; }));

// ---------- trial balance / balance sheet from Nextrade Wave history ----------
var cashAll = [{ account_key: 'a', account_name: 'TD CHECKING (1)', debit_minor: 90000, credit_minor: 10000 }, { account_key: 'b', account_name: 'CREDITCARD (2)', debit_minor: 0, credit_minor: 30000 },
  { account_key: 'c', account_name: 'Sales', debit_minor: 0, credit_minor: 200000 }, { account_key: 'd', account_name: 'Office Supplies', debit_minor: 150000, credit_minor: 0 }];
var cashYear = [{ account_key: 'c', account_name: 'Sales', debit_minor: 0, credit_minor: 120000 }, { account_key: 'd', account_name: 'Office Supplies', debit_minor: 90000, credit_minor: 0 }];
var tb = L.trialBalanceFromWave(L.cashToWaveShape(cashAll), L.cashToWaveShape(cashYear));
check('Nextrade trial balance: debits = credits', tb.balanced && tb.debit_minor === tb.credit_minor, tb);
var bs = L.balanceSheetFromWave(L.cashToWaveShape(cashAll), L.cashToWaveShape(cashYear));
check('Nextrade balance sheet: assets 800 = liabilities 300 + equity 500', bs.balanced && bs.assets_minor === 80000 && bs.liabilities_minor === 30000, bs);
var ctb = L.trialBalanceFromClickbooks({ rows: [{ name: 'Bank', type: 'asset', netDebitCents: 5000 }, { name: 'Opening', type: 'equity', netDebitCents: -5000 }, { name: 'Zero', type: 'asset', netDebitCents: 0 }] });
check('Hub books trial balance: debit / credit from the net, zero rows dropped', ctb.balanced && ctb.rows.length === 2 && ctb.debit_minor === 5000);

// ---------- aging ----------
var arLines = [
  { account_type: 'System Receivable Invoice', invoice_number: '101', customer: 'Cust A', posted_date: '2025-01-10', debit_minor: 100000, credit_minor: 0 },
  { account_type: 'System Receivable Invoice', invoice_number: '101', customer: 'Cust A', posted_date: '2025-02-10', debit_minor: 0, credit_minor: 40000 },
  { account_type: 'System Receivable Invoice', invoice_number: '102', customer: 'Cust B', posted_date: '2025-12-01', debit_minor: 50000, credit_minor: 0 },
  { account_type: 'System Receivable Invoice', invoice_number: '102', customer: 'Cust B', posted_date: '2026-01-05', debit_minor: 0, credit_minor: 50000 },
  { account_type: 'System Receivable Invoice', invoice_number: '103', customer: 'Cust C', posted_date: '2025-06-01', debit_minor: 10000, credit_minor: 0 },
  { account_type: 'System Receivable Invoice', invoice_number: '103', customer: 'Cust C', posted_date: '2025-06-02', debit_minor: 0, credit_minor: 12500 },
  { account_type: 'System Receivable Invoice', invoice_number: '104', customer: 'Cust D', posted_date: '2025-03-01', debit_minor: 20000, credit_minor: 0 },
  { account_type: 'System Receivable Invoice', invoice_number: '104', customer: 'Cust D', posted_date: '2025-03-09', debit_minor: 0, credit_minor: 20000 }];
var ar = L.arAgingFromWave(arLines, '2025-12-31', 'ar');
check('AR: part-paid invoice open 600, over 180 days', ar.items.some(function (i) { return i.number === '101' && i.open_minor === 60000 && i.bucket === '181_plus'; }), ar.items);
check('AR: invoice paid AFTER the date is still open at the date (500, 0-30 days)', ar.items.some(function (i) { return i.number === '102' && i.open_minor === 50000 && i.bucket === '0_30'; }));
check('AR: fully paid invoice not listed; overpayment shown apart (−25), not in the total', !ar.items.some(function (i) { return i.number === '104'; }) && ar.summary.overpaid_minor === -2500 && ar.summary.total_minor === 110000, ar.summary);
var ag = L.agingFromDocs('ap', 'hub_bills', [{ id: 'b1', number: 'B1', party: 'V', date: '2026-11-02', due: '2026-11-30', total: 100 }, { id: 'b2', number: 'B2', party: 'W', date: '2027-01-02', total: 5 }],
  [{ doc_id: 'b1', date: '2026-11-20', amount: 30 }, { doc_id: 'b1', date: '2027-01-05', amount: 70 }], '2026-12-31');
check('Hub aging: payment after the date not counted, bill after the date not listed, aged from the due date', ag.items.length === 1 && ag.items[0].open_minor === 7000 && ag.items[0].days === 31 && ag.items[0].bucket === '31_60', ag.items);

// ---------- 1099 ----------
check('payee: bank words and references stripped', L.payeeOf('ZELLE TO JOHN SMITH 12/03 REF 123456') === 'JOHN SMITH' && L.payeeOf('ONLINE TRANSFER TO ACME TRUCKING LLC REF #998877') === 'ACME TRUCKING LLC', [L.payeeOf('ZELLE TO JOHN SMITH 12/03 REF 123456'), L.payeeOf('ONLINE TRANSFER TO ACME TRUCKING LLC REF #998877')]);
check('looks like: corporation / LLC / lawyer / person', L.entityType('ACME INC').type === 'corporation' && L.entityType('ACME TRUCKING LLC').type === 'llc' && L.entityType('SMITH LAW GROUP INC').type === 'lawyer' && L.entityType('JOHN SMITH').type === 'individual');
var pays = [{ date: '2025-03-01', payee: 'JOHN SMITH', amount_minor: 40000, account: 'Contract labor', source: 'wave_ktc' }, { date: '2025-04-01', payee: 'John Smith', amount_minor: 20000, account: 'Contract labor', source: 'wave_ktc' },
  { date: '2025-05-01', payee: 'MARY JONES', amount_minor: 59999, account: 'Consulting', source: 'wave_ktc' }, { date: '2025-05-01', payee: 'CARD GUY', amount_minor: 90000, account: 'Repairs', source: 'wave_ktc', by_card: true },
  { date: '2025-06-01', payee: 'ACME INC', amount_minor: 100000, account: 'Consulting', source: 'wave_ktc' }, { date: '2025-06-01', payee: 'PAPER SUPPLY LLC', amount_minor: 300000, account: 'Purchases', source: 'wave_ktc', goods: true },
  { date: '2026-01-02', payee: 'JOHN SMITH', amount_minor: 900000, account: 'Contract labor', source: 'wave_ktc' }];
var l99 = L.list1099(pays, '2025');
var names = l99.rows.map(function (r) { return r.payee; });
check('1099: same payee added up across spellings (400 + 200 = 600 → listed)', l99.rows.some(function (r) { return r.payee === 'JOHN SMITH' && r.total_minor === 60000 && r.count === 2; }), l99.rows);
check('1099: $599.99 not listed; card-only payee not listed; other years left out', names.indexOf('MARY JONES') < 0 && names.indexOf('CARD GUY') < 0 && !l99.rows.some(function (r) { return r.total_minor >= 900000; }), names);
check('1099: corporation flagged, goods flagged', l99.rows.some(function (r) { return r.payee === 'ACME INC' && r.entity === 'corporation'; }) && l99.rows.some(function (r) { return r.payee === 'PAPER SUPPLY LLC' && r.flags.join(' ').indexOf('goods') >= 0; }));
check('1099: "likely needs a 1099" counts the person only (not the corporation, not goods)', l99.likely === 1, l99);
var wl = [{ account_group: 'Liability', account_type: 'Credit Card', account_name: 'AMEX CARD', debit_minor: 0, credit_minor: 1000, posted_date: '2025-01-01' },
  { account_group: 'Expense', account_type: 'Operating Expense', account_name: 'Repairs', description: 'FIX IT', other_accounts: 'AMEX CARD', debit_minor: 1000, credit_minor: 0, posted_date: '2025-01-01' },
  { account_group: 'Expense', account_type: 'Payroll Expense', account_name: 'Payroll – Salary', description: 'PAY', debit_minor: 5000, credit_minor: 0, posted_date: '2025-01-01' },
  { account_group: 'Expense', account_type: 'Operating Expense', account_name: 'Consulting', description: 'ZELLE TO BOB', other_accounts: 'CHECKING', debit_minor: 7000, credit_minor: 0, posted_date: '2025-01-01' }];
var wp = L.paymentsFromWave(wl);
check('Wave payments: payroll never a 1099 payment; a card-funded expense is marked by card', wp.length === 2 && wp.some(function (p) { return p.payee === 'FIX IT' && p.by_card; }) && wp.some(function (p) { return p.payee === 'BOB' && !p.by_card; }), wp);

// ---------- readiness ----------
var archiveSample = [
  { account_mask: '0091', month: '2025-01-01', status: 'reconciled', matched_count: 12, difference_cents: 0 },
  { account_mask: '0082', month: '2025-01-01', status: 'needs_review', matched_count: 9, difference_cents: -320 },
  { account_mask: '0091', month: '2025-02-01', status: 'needs_review', matched_count: null, difference_cents: null },
];
var rd = L.readiness({ company: 'ktc', year: '2025', today: '2026-12-05', segments: L.segmentsFor('ktc', '2025-01-01', '2025-12-31'),
  monthCounts: { wave_ktc: { '2025-01': 5, '2025-02': 3, '2025-04': 1, '2025-05': 1, '2025-06': 1, '2025-07': 1, '2025-08': 1, '2025-09': 1, '2025-10': 1, '2025-11': 1, '2025-12': 1 } },
  uncategorized: [{ source: 'wave_ktc', count: 4, amount_minor: 1000, words: '4 Wave lines uncategorised' }], payrollMonths: { '2025-01': true }, archiveReconciliations: [],
  paidHubOpenWave: [{ number: '777', open_minor: 5000 }], unlinkedPayments: { count: 2, amount_minor: 300 } });
var txt = rd.items.map(function (i) { return i.level + ':' + i.text; }).join('\n');
check('readiness: the month with no lines is named (2025-03)', /gap:No lines at all for: 2025-03/.test(txt), txt);
check('readiness: uncategorised lines, missing payroll months, not-reconciled months, Hub-paid-Wave-open invoices, unlinked payments are gaps',
  /gap:4 Wave lines uncategorised/.test(txt) && /gap:Payroll found in some months but not in: 2025-02/.test(txt) && /gap:No account-month reconciliations are recorded/.test(txt) && /gap:1 invoices are paid in the Hub but still open in Wave/.test(txt) && /gap:2 customer payments in Wave are not linked/.test(txt), txt);
check('readiness: gaps listed first, then checks, then OKs', rd.items[0].level === 'gap' && rd.items[rd.items.length - 1].level !== 'gap' && rd.gaps >= 5);
var oneArchiveRow = Object.assign({}, archiveSample[0], { month: '2025-01' });
var ro = L.readiness({ company: 'ktc', year: '2025', today: '2026-12-05', segments: L.segmentsFor('ktc', '2025-01-01', '2025-12-31'),
  archiveReconciliations: [oneArchiveRow], reconciledMonths: ['2025-01'] });
var smallArchiveCheck = ro.items.find(function (i) { return i.area === L.ARCHIVE_RECONCILIATION_AREA; });
check('readiness: clean evidence for one account-month never marks any other account or the entire archive complete',
  ro.archive_reconciliations.length === 1 && smallArchiveCheck.level === 'check' && /1 of 1 recorded account-months/.test(smallArchiveCheck.text) &&
    /each bank and card account across the Wave period/.test(smallArchiveCheck.text) && !ro.items.some(function (i) { return i.area === 'Bank reconciliation'; }), ro);
var rn = L.readiness({ company: 'nextrade', year: '2026', today: '2026-12-05', segments: L.segmentsFor('nextrade', '2026-01-01', '2026-12-05'), monthCounts: {}, payrollMonths: {}, reconciledMonths: null, qboLoaded: false });
var tn = rn.items.map(function (i) { return i.level + ':' + i.text; }).join('\n');
check('readiness: Nextrade without QuickBooks loaded, no payroll, reconciliation unknown and year not over are all said', /gap:The Nextrade QuickBooks history is not loaded/.test(tn) && /gap:No payroll found in 2026/.test(tn) && /gap:The Hub cannot tell which months were reconciled/.test(tn) && /check:2026 is not over yet/.test(tn), tn);

// ---------- export rows ----------
check('export: P&L rows have a column per source + total, then Net profit', JSON.stringify(L.exportRows('profit_loss', pl)[0]) === JSON.stringify(['Account', L.SOURCES.wave_ktc, L.SOURCES.clickbooks, 'Total']) && L.exportRows('profit_loss', pl).some(function (r) { return r[0] === 'Net profit' && r[3] === 850; }));
check('export: every report has rows', ['balance_sheet', 'trial_balance', 'general_ledger', 'aging', 'list_1099', 'readiness'].every(function (k) {
  var d = k === 'balance_sheet' ? bs : k === 'trial_balance' ? tb : k === 'general_ledger' ? { rows: L.glFromBank(bank, cats, {}) } : k === 'aging' ? { ar: ar, ap: ag } : k === 'list_1099' ? l99 : rd; return L.exportRows(k, d).length > 1; }));

// ---------- the real route ----------
var calls = []; var tables = {}; var missingRpc = {}; var archiveRows = archiveSample;
function rpcData(name, a) {
  if (missingRpc[name]) { return { data: null, error: { code: 'PGRST202' } }; }
  if (name === 'wave_history_ledger_totals') { return { data: a.p_business === 'nextrade_qbo' ? [] : wave, error: null }; }
  if (name === 'wave_history_ledger_lines') { return { data: a.p_after_month ? [] : arLines.map(function (l, i) { return Object.assign({ month_start: l.posted_date.substring(0, 8) + '01', source_row: i + 1, account_name: 'AR', account_group: 'Asset' }, l); }), error: null }; }
  if (name === 'clickbooks_us_report_read') { return { data: a.p_report === 'profit_loss' ? cb : a.p_report === 'general_ledger' ? { rows: [{ date: '2026-11-03', accountName: 'Utilities', debitCents: 5000, creditCents: 0 }] } : a.p_report === 'readiness' ? { usedTaxAccountsUnmapped: 2 } : { rows: [], totals: {} }, error: null }; }
  if (name === 'tax_pack_cash_totals') { return { data: cashAll, error: null }; }
  if (name === 'tax_pack_cash_lines') { return { data: a.p_after_import ? [] : [{ import_id: 1, source_row: 7, posted_date: '2025-02-01', account_name: 'Office Supplies', description: 'ZELLE TO BOB', debit_minor: 70000, credit_minor: 0 }], error: null }; }
  if (name === 'tax_pack_reconciled_months') { return { data: [], error: null }; }
  if (name === 'tax_pack_archive_reconciliations') { return { data: archiveRows, error: null }; }
  return { data: null, error: { code: 'X' } };
}
function qb(table) {
  var st = { table: table, f: [] }; var api = {};
  ['select', 'eq', 'neq', 'in', 'is', 'not', 'or', 'gte', 'lte', 'order', 'limit'].forEach(function (m) { api[m] = function () { st.f.push([m].concat([].slice.call(arguments))); return api; }; });
  api.range = function (a) { st.from = a; return api; };
  api.then = function (res, rej) { calls.push(['from', table, st.f]); var rows = st.from > 0 ? [] : (tables[table] || []);
    if (table === 'users' || table === 'module_permissions') { rows = (tables[table] || []); }
    return Promise.resolve({ data: rows, error: null }).then(res, rej); };
  return api;
}
var fakeDb = { rpc: function (name, args) { calls.push([name, args]); return Promise.resolve(rpcData(name, args)); }, from: qb };
global.__TP_DB = fakeDb;
var route = require(path.join(root, 'src/app/api/accounting/tax-pack/route.js'));
var who;
function call(body) { global.__TP_WHO = who; return route.POST(new Request('https://hub.test/api/accounting/tax-pack', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer t' }, body: JSON.stringify(body) })).then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); }); }
function dataCalls() { return calls.filter(function (c) { return c[0] !== 'from' || (c[1] !== 'users' && c[1] !== 'module_permissions'); }); }

(async function () {
  try {
    who = { throw401: true };
    var r = await call({ company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('route: no verified sign-in → 401', r.status === 401, r);
    who = { isVerifiedSuperAdmin: false, profileId: 'p1' }; tables.users = [{ id: 'p1', role: 'admin' }]; tables.module_permissions = []; calls = [];
    r = await call({ company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('route: an admin without "Tax pack: view" → 403 and no report data read', r.status === 403 && dataCalls().length === 0, [r, dataCalls()]);
    tables.users = [{ id: 'p1', role: 'accountant' }]; tables.module_permissions = []; calls = [];
    r = await call({ company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('route: the accountant role alone grants nothing → 403', r.status === 403 && dataCalls().length === 0, r);
    // Tax pack per company (Max 5 Dec): Tax pack: View alone opens no company → 403, nothing read. CHANGED ON PURPOSE: the two checks
    // below used to need only View (+ payroll); they now also switch on "Tax pack: KTC" (tax_pack.company.ktc) for the KTC report.
    tables.module_permissions = [{ module_name: 'tax_pack.view', has_access: true }]; calls = [];
    r = await call({ company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('route: Tax pack: View with no company switched on → 403, nothing read', r.status === 403 && /No company is switched on/.test(r.j.error) && dataCalls().length === 0, r);
    tables.module_permissions = [{ module_name: 'tax_pack.view', has_access: true }, { module_name: 'tax_pack.company.nextrade', has_access: true }]; calls = [];
    r = await call({ company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('route: switched on for Nextrade only → KTC refused 403, nothing read', r.status === 403 && /not switched on for KTC/.test(r.j.error) && dataCalls().length === 0, r);
    r = await call({ company: 'rtm', report: 'list_1099', from: '2025-01-01', to: '2025-12-31' });
    check('route: … RTM refused too (every report, downloads use the same call)', r.status === 403 && /not switched on for RTM/.test(r.j.error), r);
    calls = []; r = await call({ company: 'ktc', report: 'readiness', from: '2025-01-01', to: '2025-12-31' });
    check('route: company denial also applies to the archive reconciliation register', r.status === 403 && dataCalls().length === 0, [r, calls]);
    r = await call({ report: 'scope' });
    check('route: scope → only the companies switched on (Nextrade), payroll off', r.status === 200 && r.j.companies.join() === 'nextrade' && r.j.payroll === false && r.j.super_admin === false, r);
    tables.module_permissions = [{ module_name: 'tax_pack.view', has_access: true }, { module_name: 'tax_pack.company.ktc', has_access: true }];
    var payrollWave = wave.concat([{ account_name: 'Payroll – Salary', account_group: 'Expense', account_type: 'Payroll Expense', debit_minor: 9000, credit_minor: 0 }]);
    var saveWave = wave; wave = payrollWave;
    r = await call({ company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('route: accountant with Tax pack: view but not payroll → a report holding payroll is refused', r.status === 403 && /payroll/i.test(r.j.error), r);
    tables.module_permissions = [{ module_name: 'tax_pack.view', has_access: true }, { module_name: 'tax_pack.payroll', has_access: true }, { module_name: 'tax_pack.company.ktc', has_access: true }];
    r = await call({ company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('route: accountant with View + Payroll + KTC → 200, and the answer lists the companies open to them', r.status === 200 && r.j.ok && r.j.data.expense_minor === 39000 && r.j.companies.join() === 'ktc', r);
    wave = saveWave;
    r = await call({ company: 'ktc', report: 'readiness', from: '2025-01-01', to: '2025-12-31' });
    check('route: a KTC-authorized accountant sees the eligible archive masks from the register', r.status === 200 && r.j.data.archive_reconciliations.length === 3, r);

    who = { isVerifiedSuperAdmin: true }; calls = [];
    r = await call({ report: 'scope' });
    check('route: super admin scope → all three companies', r.status === 200 && r.j.companies.join() === 'ktc,nextrade,rtm' && r.j.super_admin === true, r);
    r = await call({ company: 'mars', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('route: unknown company refused', r.status === 400, r);
    r = await call({ company: 'ktc', report: 'nope', from: '2025-01-01', to: '2025-12-31' });
    check('route: unknown report refused', r.status === 400, r);
    // Max 9 Dec 2026: KTC now opens on the CASH basis with a Cash / Accrual switch. These two checks are about where the numbers come
    // from (Wave to 31 Oct, Hub books from 1 Nov), so they ask for accrual explicitly; the cash side is checked in test-v55-83-ktc-cash-basis.js.
    calls = []; r = await call({ company: 'ktc', report: 'profit_loss', from: '2026-01-01', to: '2026-12-31', basis: 'accrual' });
    var tot = calls.filter(function (c) { return c[0] === 'wave_history_ledger_totals'; }); var cbc = calls.filter(function (c) { return c[0] === 'clickbooks_us_report_read'; });
    check('route: KTC 2026 P&L = Wave to 31 Oct + Hub books from 1 Nov', r.status === 200 && tot[0][1].p_to === '2026-10-31' && cbc[0][1].p_from === '2026-11-01' && cbc[0][1].p_to === '2026-12-31' && r.j.data.sources.join() === 'wave_ktc,clickbooks', [r.j, calls]);
    check('route: Wave lines after 31 Oct are a comparison figure, never in the total', tot[1][1].p_from === '2026-11-01' && r.j.after_cutover_wave_net_minor === 50000 && r.j.data.net_minor === 85000, r.j);
    check('route: every Wave archive call is for business ktc', tot.every(function (c) { return c[1].p_business === 'ktc'; }));

    missingRpc.tax_pack_cash_totals = true; tables.bank_transactions = [{ id: 'l1', posted_date: '2026-07-01', date: '2026-07-01', direction: 'in', amount_abs: 300, company_category: 'sales' }];
    tables.company_categories = cats; tables.plaid_accounts = [];
    calls = []; r = await call({ company: 'nextrade', report: 'profit_loss', from: '2026-01-01', to: '2026-12-31' });
    check('route: Nextrade before the SQL is run → still 200, says the update is needed, Hub part shown', r.status === 200 && r.j.notes.some(function (t) { return /sql\/tax-pack-read\.sql/.test(t); }) && r.j.data.income_minor === 30000, r.j);
    var bt = calls.filter(function (c) { return c[0] === 'from' && c[1] === 'bank_transactions'; })[0];
    check('route: Nextrade Hub lines read from 1 Jun 2026, Nextrade books only, no duplicates, no pending', JSON.stringify(bt[2]).indexOf('posted_date.gte.2026-06-01') >= 0 && JSON.stringify(bt[2]).indexOf('"NEXTRADE_BOOKS"') >= 0 && JSON.stringify(bt[2]).indexOf('neq.duplicate') >= 0 && JSON.stringify(bt[2]).indexOf('"pending","is",true') >= 0, bt);
    missingRpc = {};
    r = await call({ company: 'nextrade', report: 'balance_sheet', from: '2025-01-01', to: '2025-12-31' });
    check('route: Nextrade 2025 balance sheet from the Wave history, balanced, guessed accounts named', r.status === 200 && r.j.data.balanced && r.j.as_of_source === 'wave_cash' && r.j.guessed.length === 4, r.j);
    r = await call({ company: 'rtm', report: 'balance_sheet', from: '2025-01-01', to: '2025-12-31' });
    check('route: RTM balance sheet → not available, said in plain words', r.status === 200 && r.j.data === null && /not a full ledger/.test(r.j.notes.join(' ')), r.j);
    r = await call({ company: 'ktc', report: 'general_ledger', from: '2025-01-01', to: '2025-12-31' });
    check('route: KTC general ledger in date order, each line tagged Wave', r.status === 200 && r.j.data.rows.length === arLines.length && r.j.data.rows.every(function (x, i, a) { return x.source === 'wave_ktc' && (!i || a[i - 1].date <= x.date); }), r.j.data);
    r = await call({ company: 'ktc', report: 'aging', from: '2025-01-01', to: '2025-12-31' });
    check('route: KTC aging at 31 Dec 2025 from Wave (AR 1,100 open)', r.status === 200 && r.j.data.ar.summary.total_minor === 110000 && r.j.data.ar.source === 'wave_ktc', r.j);
    r = await call({ company: 'rtm', report: 'aging', from: '2025-01-01', to: '2025-12-31' });
    check('route: RTM aging → none (cash basis), said why', r.status === 200 && r.j.data.ar === null && /cash basis/.test(r.j.notes.join(' ')));
    r = await call({ company: 'nextrade', report: 'list_1099', from: '2025-04-01', to: '2025-06-30' });
    check('route: 1099 always covers the whole calendar year, says so', r.status === 200 && r.j.year === '2025' && r.j.segments[0].from === '2025-01-01' && /whole calendar year/.test(r.j.notes.join(' ')) && r.j.data.rows.some(function (x) { return x.payee === 'BOB' && x.total_minor === 70000; }), r.j);
    calls = []; r = await call({ company: 'ktc', report: 'readiness', from: '2025-02-01', to: '2025-02-28' });
    check('route: KTC readiness 2025 answers with gaps first', r.status === 200 && r.j.data.items.length > 3 && r.j.data.items[0].level === 'gap', r.j);
    var reconcileCalls = calls.filter(function (c) { return c[0] === 'tax_pack_archive_reconciliations' || c[0] === 'tax_pack_reconciled_months'; });
    var register = r.j.data.archive_reconciliations;
    check('route: KTC 2025 has only the archival reconciliation reader, for the whole tax year', reconcileCalls.length === 1 && reconcileCalls[0][0] === 'tax_pack_archive_reconciliations' &&
      reconcileCalls[0][1].p_from === '2025-01-01' && reconcileCalls[0][1].p_to === '2025-12-31', reconcileCalls);
    check('route: the same month can have different statuses per account and a stale result has unknown figures',
      register.length === 3 && register[0].account_mask === '0082' && register[0].status === 'needs_review' && register[1].account_mask === '0091' &&
      register[1].month === register[0].month && register[1].status === 'reconciled' && register[2].difference_cents === null &&
      r.j.data.items.some(function (i) { return i.area === L.ARCHIVE_RECONCILIATION_AREA && i.level === 'gap' && /1 of 3 recorded/.test(i.text); }), r.j.data);
    var archiveExport = L.exportRows('readiness', r.j.data).slice(-3);
    check('export: keeps masks, review state, signed dollar differences, true zero and unknown figures',
      JSON.stringify(archiveExport) === JSON.stringify([['••0082', '2025-01', 'Needs review', 9, -3.2], ['••0091', '2025-01', 'Reconciled', 12, 0], ['••0091', '2025-02', 'Needs review', '', '']]), archiveExport);
    calls = []; r = await call({ company: 'ktc', report: 'readiness', from: '2026-01-01', to: '2026-12-31' });
    reconcileCalls = calls.filter(function (c) { return c[0] === 'tax_pack_archive_reconciliations' || c[0] === 'tax_pack_reconciled_months'; });
    check('route: KTC 2026 keeps archive evidence through October and the ClickBooks reconciliation check from November', r.status === 200 &&
      reconcileCalls.length === 2 && reconcileCalls[0][1].p_from === '2026-01-01' && reconcileCalls[0][1].p_to === '2026-10-31' &&
      reconcileCalls[1][1].p_from === '2026-11-01' && r.j.data.archive_reconciliations.length === 0 &&
      r.j.data.items.some(function (i) { return i.area === 'Bank reconciliation' && /2026-11/.test(i.text) && !/2026-10/.test(i.text); }), [r, reconcileCalls]);
    missingRpc.tax_pack_archive_reconciliations = true;
    r = await call({ company: 'ktc', report: 'readiness', from: '2025-01-01', to: '2025-12-31' });
    check('route: missing archive RPC keeps other readiness findings and marks the register unavailable', r.status === 200 && r.j.data.archive_reconciliations === null &&
      r.j.data.items.some(function (i) { return i.area === L.ARCHIVE_RECONCILIATION_AREA && /could not load/.test(i.text); }) &&
      r.j.data.items.some(function (i) { return i.area === 'Payroll'; }), r);
    missingRpc = {}; archiveRows = [Object.assign({}, archiveSample[0], { difference_cents: 1 })];
    r = await call({ company: 'ktc', report: 'readiness', from: '2025-01-01', to: '2025-12-31' });
    check('route: an invalid reconciled row never gets a truthful checkmark', r.status === 200 && r.j.data.archive_reconciliations === null, r);
    archiveRows = archiveSample;
    calls = []; r = await call({ company: 'nextrade', report: 'readiness', from: '2026-01-01', to: '2026-12-31' });
    check('route: Nextrade readiness says QuickBooks not loaded', r.status === 200 && r.j.data.items.some(function (i) { return /QuickBooks history is not loaded/.test(i.text); }), r.j);
    var rr = await call({ company: 'rtm', report: 'readiness', from: '2025-01-01', to: '2025-12-31' });
    check('route: non-KTC reports never read or include archival reconciliation', rr.status === 200 && !calls.some(function (c) { return c[0] === 'tax_pack_archive_reconciliations'; }) &&
      r.j.data.archive_reconciliations === undefined && rr.j.data.archive_reconciliations === undefined, [r.j, rr.j]);

    // ---------- source checks ----------
    var rsrc = fs.readFileSync(path.join(root, 'src/app/api/accounting/tax-pack/route.js'), 'utf8');
    var ssrc = fs.readFileSync(path.join(root, 'src/lib/tax-pack-server.js'), 'utf8');
    check('read-only: route and readers never insert / update / delete / upsert', !/\.(insert|update|delete|upsert)\(/.test(rsrc + ssrc));
    var exportsFound = (rsrc.match(/^export\s+(?:async\s+)?(?:function|const|var|let)\s+[A-Za-z_]+/gm) || []).map(function (x) { return x.split(/\s+/).pop(); }).sort();
    check('route file exports only route fields (POST, dynamic, maxDuration)', JSON.stringify(exportsFound) === JSON.stringify(['POST', 'dynamic', 'maxDuration']), exportsFound);
    check('route + readers: SWC-safe (no arrow functions, no template literals)', !/=>/.test(rsrc + ssrc) && !/`/.test(rsrc + ssrc));
    var sql = fs.readFileSync(path.join(root, 'sql/tax-pack-read.sql'), 'utf8');
    check('SQL: add-only read functions (no table change, no drop / delete / update / insert)', !/\b(drop|truncate|delete\s+from|update\s+\w|insert\s+into|alter\s+table|create\s+table)\b/i.test(sql) && (sql.match(/create or replace function public\.tax_pack_/g) || []).length === 3);
    check('SQL: only the server may call them', (sql.match(/from public, anon, authenticated;/g) || []).length === 3 && (sql.match(/to service_role;/g) || []).length === 3 && !/to (anon|authenticated)\b/.test(sql));
    var guard = fs.readFileSync(path.join(root, 'sql/tax-pack-guard.sql'), 'utf8');
    check('guard SQL keeps every switch guarded today and adds the two Tax pack switches', ['pnl.view_margin', 'accounting.view_totals', 'bank.view_private', 'permissions.grant_sensitive', 'bank.add_transactions', 'invoice.delete', 'advances.manage', 'tax_pack.view', 'tax_pack.payroll'].every(function (k) { return guard.indexOf("'" + k + "'") > 0; }));

    // ---------- permission wiring ----------
    var SP = require(path.join(root, 'src/lib/server-permissions.js'));
    check('permissions: both Tax pack switches are sensitive (never from a role, owner / admin included)', SP.isSensitivePerm('tax_pack.view') && SP.isSensitivePerm('tax_pack.payroll') && !SP.userHasPermission({ role: 'owner', mp: {}, deny: {} }, 'tax_pack.view') && !SP.userHasPermission({ role: 'admin', mp: {}, deny: {} }, 'tax_pack.view'));
    check('permissions: the accountant role grants nothing else', ['invoices.view', 'bank_transactions.view', 'pnl.view', 'customers.view', 'tax_pack.view'].every(function (p) { return !SP.userHasPermission({ role: 'accountant', mp: {}, deny: {} }, p); }));
    var settings = fs.readFileSync(path.join(root, 'src/components/SettingsTab.jsx'), 'utf8');
    check('Settings: the two switches are listed and super-admin-only; the Accountant role is offered', /key: 'tax_pack\.view'/.test(settings) && /key: 'tax_pack\.payroll'/.test(settings) && /SENSITIVE_PERMS_UI = \{ 'tax_pack\.view': true, 'tax_pack\.payroll': true/.test(settings) && /v: 'accountant'/.test(settings));
    var ua = fs.readFileSync(path.join(root, 'src/lib/user-admin-handlers.js'), 'utf8');
    check('users: accountant is a known role and only the super admin sets it', /accountant: 1/.test(ua) && /Only the super admin can add an accountant/.test(ua) && /Only the super admin can make someone an accountant/.test(ua));
    var page = fs.readFileSync(path.join(root, 'src/app/page.jsx'), 'utf8');
    check('Hub page: role accountant goes straight to /tax-pack', /profile\.role === 'accountant'[^\n]*window\.location\.replace\('\/tax-pack'\)/.test(page));
    var tp = fs.readFileSync(path.join(root, 'src/app/tax-pack/page.jsx'), 'utf8');
    check('screen: calls only the tax-pack route, with the sign-in token (hubFetch), Excel + PDF + whole-year workbook', /hubFetch\('\/api\/accounting\/tax-pack'/.test(tp) && (tp.match(/hubFetch\(/g) || []).length === 1 && /import\('xlsx'\)/.test(tp) && /window\.print\(\)/.test(tp) && /Whole \{yearName\(company, year\)\} → one Excel/.test(tp));
    check('screen: read-only (no write calls)', !/method: '(PUT|PATCH|DELETE)'/.test(tp) && !/supabase\.from\(/.test(tp));
    var arch = fs.readFileSync(path.join(root, 'src/components/KtcWaveArchivePanel.jsx'), 'utf8');
    check('Wave archive panel links to the Tax pack', /href="\/tax-pack"/.test(arch));
    var old = require(path.join(root, 'src/lib/tax-pack.js'));
    check('the older accountant-pack helpers (src/lib/tax-pack.js) are untouched and still load', typeof old.spendingByCategoryCsv === 'function' && typeof old.taxPackBlocked === 'function');
  } catch (e) { failN++; console.log('  ✗ FAIL: threw ' + (e && e.stack)); }
  try { fs.unlinkSync(stubPath); } catch (e) {}
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})();

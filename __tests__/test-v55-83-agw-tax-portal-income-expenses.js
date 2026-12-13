// v55.83-AGW — the Tax portal: Income & expenses, moving a line, bank reconciliation on Home, the new look (Max 12 Dec 2026):
//   "This is the type of functionality that needs to be integrated in this tax portal. We have all of the breakdowns of the income, the
//    expenses. We can change it right in there. I need to see also the transactions themselves if I need to."
//   "There is no bank reconciliation ... it's got to be full."   "I want this portal to look very sharp and professional and modern"
// Checks:
//   1. the category table: the SAME totals as the Profit & Loss (mergePnl) from the same books; lines, debits, credits per category
//   2. the lines: which can be moved here and which not (split bank lines, KTC's Wave sends to RTM, KTC's Hub books)
//   3. where a line can move: payroll only for the super admin; inactive categories never
//   4. the bank reconciliation board (Home)
//   5. the Tax pack route: ie_categories = the P&L; ie_lines; ie_targets (archived books only)
//   6. the accountant route: archive_move — who may, what the database is asked, the plain words of a refusal
//   7. the menu, Home and the shell (Income & expenses under Home; Bank reconciliation first in Banking; the board on Home; gold look)
//   node __tests__/test-v55-83-agw-tax-portal-income-expenses.js
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'anon-key';
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function rd(rel) { return fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n'); }
console.log('Tax portal: Income & expenses, moving a line, bank reconciliation, the look');

// the sign-in stub BEFORE anything imports it (both routes use authorizeBankVisibility)
var bvPath = path.join(root, 'src/lib/bank-visibility.js');
var stubPath = path.join(__dirname, '.agw-bv-stub.js');
fs.writeFileSync(stubPath, 'function E(m,s){var e=new Error(m);e.status=s;return e;}\nmodule.exports = { BankVisibilityError: function(){}, identityFromBearerToken: function () { return Promise.reject(E("no",401)); }, rememberedRequestIdentity: function () { return null; },\n' +
  ' authorizeBankVisibility: function () { var w = global.__AGW_WHO; return Promise.resolve(Object.assign({ db: global.__AGW_DB, authUserId: "a", profileId: w.profileId || "p1" }, w)); } };\n');
var origResolve = Module._resolveFilename;
Module._resolveFilename = function () { var r = origResolve.apply(this, arguments); return r === bvPath ? stubPath : r; };

var L = require(path.join(root, 'src/lib/tax-pack-reports.js'));
var IE = require(path.join(root, 'src/lib/portal-income-expenses.js'));
var RB = require(path.join(root, 'src/lib/portal-recon-board.js'));
var PH = require('./helpers/accounting-portal-source');
var React = require('react'); var RDS = require('react-dom/server');

// ---------- 1. the category table ----------
console.log('1. the category table = the Profit & Loss');
var waveTot = [
  { account_key: 'sales', account_name: 'Sales', account_group: 'Income', account_type: 'Income', debit_minor: 1000, credit_minor: 501000, lines: 40 },
  { account_key: 'int', account_name: 'Interest', account_group: 'Income', account_type: 'Other Income', debit_minor: 0, credit_minor: 300, lines: 2 },
  { account_key: 'cogs', account_name: 'Purchases', account_group: 'Expense', account_type: 'Cost of Goods Sold', debit_minor: 200000, credit_minor: 0, lines: 9 },
  { account_key: 'meals', account_name: 'Meals', account_group: 'Expense', account_type: 'Operating Expense', debit_minor: 12000, credit_minor: 500, lines: 7 },
  { account_key: 'unc', account_name: 'Uncategorized Expense', account_group: 'Expense', account_type: 'Uncategorized Expense', debit_minor: 4000, credit_minor: 0, lines: 3 },
  { account_key: 'wages', account_name: 'Wages', account_group: 'Expense', account_type: 'Payroll Expense', debit_minor: 90000, credit_minor: 0, lines: 4 },
  { account_key: 'bank', account_name: 'Chase', account_group: 'Asset', account_type: 'Cash and Bank', debit_minor: 501000, credit_minor: 306000, lines: 60 },
  { account_key: 'ar', account_name: 'Accounts Receivable', account_group: 'Asset', account_type: 'System Receivable Invoice', debit_minor: 50000, credit_minor: 20000, lines: 5 },
  { account_key: 'ap', account_name: 'Accounts Payable', account_group: 'Liability', account_type: 'System Payable Bill', debit_minor: 1000, credit_minor: 9000, lines: 5 },
];
var cashTot = [
  { account_key: 'c1', account_name: 'Sales', mapped_kind: 'income', debit_minor: 0, credit_minor: 70000, lines: 11, moved_lines: 0 },
  { account_key: 'c2', account_name: 'Office Supplies', mapped_kind: null, debit_minor: 3000, credit_minor: 0, lines: 4, moved_lines: 1 },
  { account_key: 'c3', account_name: 'TD CHECKING', mapped_kind: 'asset', debit_minor: 70000, credit_minor: 3000, lines: 15 },
];
var cats = [{ key: 'rent', label: 'Rent', kind: 'expense', is_payroll: false }, { key: 'sale', label: 'Sales', kind: 'income' }, { key: 'loan', label: 'Loan', kind: 'transfer' }, { key: 'staff', label: 'Warehouse staff', kind: 'expense', is_payroll: true }];
var U1 = '11111111-1111-4111-8111-111111111111', U2 = '22222222-2222-4222-8222-222222222222', U3 = '33333333-3333-4333-8333-333333333333', U4 = '44444444-4444-4444-8444-444444444444';
var bankLines = [
  { id: U1, posted_date: '2026-07-02', direction: 'out', amount_abs: 1500, company_category: 'rent', account_id: 'acc1', name: 'LANDLORD' },
  { id: U2, posted_date: '2026-07-03', direction: 'in', amount_abs: 900.5, company_category: 'sale', account_id: 'acc1', name: 'CUSTOMER' },
  { id: U3, posted_date: '2026-07-04', direction: 'out', amount_abs: 40, company_category: null, account_id: 'acc1', name: 'UNKNOWN' },
  { id: U4, posted_date: '2026-07-05', direction: 'out', amount_abs: 5000, company_category: 'loan', account_id: 'acc1', name: 'LOAN PAYMENT' },
  { id: 'x5', posted_date: '2026-07-06', direction: 'out', amount_abs: 77, company_category: 'rent', transfer_group_id: 'tg', account_id: 'acc1', name: 'TRANSFER' },
  { id: 'x6', posted_date: '2026-07-07', direction: 'out', amount_abs: 12, company_category: 'rent', pending: true, account_id: 'acc1', name: 'PENDING' },
  { id: U1 + ':rent', source_transaction_id: U1, split_category: true, posted_date: '2026-07-08', direction: 'out', amount_abs: 10, company_category: 'rent', account_id: 'acc1', name: 'SPLIT' },
];
['cash', 'accrual'].forEach(function (basis) {
  var pnlParts = [{ source: 'wave_ktc', rows: L.pnlRowsFromWave(waveTot).concat(basis === 'cash' ? L.cashAdjustFromWave(waveTot) : []) }, { source: 'wave_cash', rows: L.pnlRowsFromCash(cashTot) }];
  var pb = L.pnlFromBank(bankLines, cats); pnlParts.push({ source: 'hub_bank', rows: pb.rows, review: pb.review });
  var cbData = { rows: [{ name: 'Sales', type: 'income', amountCents: 40000 }, { name: 'Utilities', type: 'expense', amountCents: 5000 }] };
  pnlParts.push({ source: 'clickbooks', rows: L.pnlRowsFromClickbooks(cbData) });
  var ieBank = IE.ieRowsFromBank(bankLines, cats);
  var ieParts = [{ source: 'wave_ktc', rows: IE.ieRowsFromWave(waveTot, basis) }, { source: 'wave_cash', rows: IE.ieRowsFromCash(cashTot) }, { source: 'hub_bank', rows: ieBank.rows, review: ieBank.review }, { source: 'clickbooks', rows: IE.ieRowsFromClickbooks(cbData) }];
  var P = L.mergePnl(pnlParts); var M = IE.mergeIncomeExpenses(ieParts);
  var same = ['income_minor', 'cogs_minor', 'gross_profit_minor', 'expense_minor', 'other_income_minor', 'other_expense_minor', 'net_minor'].every(function (k) { return P[k] === M[k]; });
  check(basis + ': every total equals the Profit & Loss (income, cost of goods, gross, expenses, other, net)', same, [P.net_minor, M.net_minor]);
  check(basis + ': every P&L row is a category here with the same amount', P.sections.every(function (s) { var ms = M.sections.filter(function (x) { return x.group === s.group; })[0]; return s.rows.every(function (r) { var m = ms.rows.filter(function (x) { return x.account === r.account; })[0]; return m && m.amount_minor === r.total_minor; }); }));
  check(basis + ': the bank lines with no category are counted apart, as in the P&L (1 line, out $40)', M.review.count === 1 && M.review.money_out_minor === 4000 && P.review.count === M.review.count);
});
var M2 = IE.mergeIncomeExpenses([{ source: 'wave_ktc', rows: IE.ieRowsFromWave(waveTot, 'cash') }, { source: 'wave_cash', rows: IE.ieRowsFromCash(cashTot) }, { source: 'hub_bank', rows: IE.ieRowsFromBank(bankLines, cats).rows }]);
var sec = function (g) { return M2.sections.filter(function (s) { return s.group === g; })[0]; };
var meals = sec('expense').rows.filter(function (r) { return r.account === 'Meals'; })[0];
check('a category carries its lines, debits, credits and amount (Meals: 7 lines, 120.00 / 5.00, 115.00)', meals && meals.lines === 7 && meals.debit_minor === 12000 && meals.credit_minor === 500 && meals.amount_minor === 11500, meals);
var sales = sec('income').rows.filter(function (r) { return r.account === 'Sales'; })[0];
check('one name across books is one category with each book named (Sales: Wave + Nextrade Wave + bank)', sales && sales.sources.join(',') === 'wave_ktc,wave_cash,hub_bank' && sales.lines === 40 + 11 + 1 && sales.keys.wave_ktc === 'sales' && sales.keys.hub_bank === 'sale', sales);
var adj = sec('income').rows.filter(function (r) { return r.adjustment; });
check('cash basis: the change in customer balances is its own marked line with no lines count (never hidden)', adj.length === 1 && adj[0].lines_known === false && adj[0].amounts_known === false, adj);
check('Wave’s "Uncategorized Expense" is marked', sec('expense').rows.some(function (r) { return r.account === 'Uncategorized Expense' && r.uncategorized; }));
check('a name-sorted Nextrade account is marked, and its moved lines are counted', sec('expense').rows.some(function (r) { return r.account === 'Office Supplies' && r.guessed && r.moved_lines === 1; }));
check('balance-sheet accounts and a loan category never appear', M2.sections.every(function (s) { return s.rows.every(function (r) { return ['Chase', 'Accounts Receivable', 'TD CHECKING', 'Loan'].indexOf(r.account) < 0; }); }));
check('bank: transfers, pending lines and non-P&L categories are left out; the split part counts', IE.ieRowsFromBank(bankLines, cats).rows.filter(function (r) { return r.account === 'Rent'; })[0].lines === 2);
check('payroll accounts are marked (the route refuses the table without the payroll switch, as the P&L does)', sec('expense').rows.some(function (r) { return r.account === 'Wages' && r.payroll; }));

// ---------- 2. the lines ----------
console.log('2. the lines: which can be moved here');
var bl = IE.ieLinesFromBank(bankLines, cats, { acc1: 'Chase ••1234' });
check('bank: pending and transfer lines are not listed', bl.length === 5 && bl.every(function (l) { return l.description !== 'TRANSFER' && l.description !== 'PENDING'; }));
check('bank: a normal line carries its id and category for the move', bl[0].move && bl[0].move.book === 'hub_bank' && bl[0].move.id === U1 && bl[0].move.category_key === 'rent' && bl[0].bank === 'Chase ••1234');
check('bank: a split line is not moved here (said why)', bl.filter(function (l) { return l.description === 'SPLIT'; })[0].move === null && /split/i.test(bl.filter(function (l) { return l.description === 'SPLIT'; })[0].no_move));
check('bank: a line that is not a Hub bank line (KTC’s Wave send to RTM) is not moved here', IE.ieLinesFromBank([{ id: 'ktcwave-1', posted_date: '2026-01-01', direction: 'in', amount_abs: 5, company_category: 'sale' }], cats)[0].move === null);
check('bank: "Not categorised yet" lines are the review list', IE.ieLinesOf(bl, null, true).length === 1 && IE.ieLinesOf(bl, null, true)[0].move.category_key === null);
check('bank: a category’s lines by its label', IE.ieLinesOf(bl, 'Rent', false).length === 2);
var wl = IE.ieLinesFromWave([{ posted_date: '2025-03-10', month_start: '2025-03-01', source_row: 4, account_name: 'Meals', description: 'Lunch', line_description: 'team', vendor: 'Cafe', debit_minor: 1000, credit_minor: 0, wave_transaction_id: 'T9' },
  { posted_date: '2025-03-11', month_start: '2025-03-01', source_row: 5, account_name: 'Meals', description: 'x', debit_minor: 5, credit_minor: 0, wave_transaction_id: '' }]);
check('KTC Wave: a line carries its import month and row for the move', wl[0].move.book === 'wave_ktc' && wl[0].move.month === '2025-03-01' && wl[0].move.row === 4 && wl[0].party === 'Cafe' && wl[0].description === 'Lunch — team');
check('KTC Wave: a line with no Wave transaction number is not moved (said why)', wl[1].move === null && !!wl[1].no_move);
var cl = IE.ieLinesFromCash([{ import_id: 7, source_row: 3, posted_date: '2025-05-02', account_name: 'Supplies', description: 'pens', debit_minor: 500, credit_minor: 0, moved_from: 'Office', moved_from_key: 'c_office' }]);
check('Nextrade Wave: a line carries its import and row, and where Wave filed it', cl[0].move.book === 'wave_cash' && cl[0].move.import_id === 7 && cl[0].move.row === 3 && cl[0].moved_from === 'Office' && cl[0].moved_from_key === 'c_office');
var lr = IE.ieLinesResult(bl);
check('lines: sorted by date with debit / credit totals', lr.rows[0].date <= lr.rows[lr.rows.length - 1].date && lr.debit_minor === 150000 + 4000 + 500000 + 1000 && lr.credit_minor === 90050 && lr.complete === true, lr);

// ---------- 3. where a line can move ----------
console.log('3. where a line can move');
var tw = IE.ieTargetsFromWave(waveTot, false);
check('KTC Wave: only income / expense accounts; payroll left out for everyone but the super admin', tw.every(function (t) { return t.group !== 'not_pnl'; }) && !tw.some(function (t) { return t.key === 'wages' || t.key === 'bank' || t.key === 'ar'; }) && IE.ieTargetsFromWave(waveTot, true).some(function (t) { return t.key === 'wages'; }));
var ORDER = { income: 1, cogs: 2, expense: 3, other_income: 4, other_expense: 5 };
check('KTC Wave: listed income first, then cost of goods, expenses, other income', tw[0].group === 'income' && tw.every(function (t, i) { return i === 0 || ORDER[tw[i - 1].group] <= ORDER[t.group]; }), tw.map(function (t) { return t.group; }));
var tc = IE.ieTargetsFromCash(cashTot, false);
check('Nextrade Wave: the P&L accounts (mapped or by name), never the bank', tc.map(function (t) { return t.key; }).sort().join(',') === 'c1,c2');
check('Nextrade: the keys the move may use = every P&L account', IE.iePnlKeysFromCash(cashTot).sort().join(',') === 'c1,c2');
var tcat = IE.ieTargetsFromCategories([{ key: 'a', label: 'Rent', kind: 'expense', active: true }, { key: 'b', label: 'Old', kind: 'expense', active: false }, { key: 'c', label: 'Staff', kind: 'expense', active: true, is_payroll: true }, { key: 'd', label: 'Loan', kind: 'transfer', active: true }], false);
check('Hub categories: inactive and (for non-super) payroll ones are not offered; a loan category is offered under "Not profit & loss"', tcat.map(function (t) { return t.key; }).join(',') === 'a,d' && tcat[1].group === 'not_pnl', tcat);
check('every refusal code of the database has plain words and a status', ['who', 'reason', 'not_found', 'no_transaction', 'excluded', 'before_window', 'changed', 'not_income_expense', 'target_not_found', 'target_not_income_expense', 'payroll'].every(function (k) { return /Nothing was changed\./.test(IE.IE_MOVE_WORDS[k]) && IE.IE_MOVE_STATUS[k] >= 400; }));

// ---------- 4. the bank reconciliation board ----------
console.log('4. the bank reconciliation board (Home)');
check('months of a tax year (RTM Nov–Oct)', RB.reconMonths('2024-11-01', '2025-10-31').length === 12 && RB.reconMonths('2024-11-01', '2025-10-31')[0] === '2024-11' && RB.reconMonthLabel('2025-03') === 'Mar 25');
var grid = { companies: [{ key: 'ktc' }], accounts: [{ company: 'ktc', account_key: 'k1', kind: 'bank', last_four: '1759', bank_name: 'Chase' }, { company: 'ktc', account_key: 'k2', kind: 'card', last_four: '0001', bank_name: 'Amex' }, { company: 'nextrade', account_key: 'n1', kind: 'bank', last_four: '9999' }],
  statements: [{ id: 's1', company: 'ktc', account_key: 'k1', period_from: '2025-01-01', period_to: '2025-01-31', effective: 'reconciled' }, { id: 's2', company: 'ktc', account_key: 'k2', period_from: '2025-02-01', period_to: '2025-02-28', effective: 'open' }],
  archive: [{ last_four: '1759', month: '2025-02', status: 'reconciled', matched_count: 4, difference_minor: 0 }, { last_four: '5555', month: '2025-03', status: 'reconciled', matched_count: 1, difference_minor: 0 }] };
var b = RB.reconBoard(grid, 'ktc', '2025-01-01', '2025-12-31', '2025-04-15');
var cellOf = function (key, ym) { return b.rows.filter(function (r) { return r.key === key; })[0].cells.filter(function (c) { return c.ym === ym; })[0].status; };
check('a reconciled statement / a 2025 KTC archive month / an uploaded one / a missing one / a month not over', cellOf('k1', '2025-01') === 'reconciled' && cellOf('k1', '2025-02') === 'archive' && cellOf('k2', '2025-02') === 'open' && cellOf('k1', '2025-03') === 'missing' && cellOf('k1', '2025-04') === 'not_over' && cellOf('k1', '2025-12') === 'not_over');
check('an archive-only KTC account still gets a row; another company’s accounts never', b.rows.length === 3 && b.rows.some(function (r) { return r.key === 'archive:5555'; }) && !b.rows.some(function (r) { return r.key === 'n1'; }));
check('the year so far: 9 account-months due, 3 reconciled, 1 waiting, 5 missing; 2 statements loaded', b.totals.due === 9 && b.totals.reconciled === 3 && b.totals.waiting === 1 && b.totals.missing === 5 && b.loaded === 2, b.totals);
var nb = RB.reconBoard(grid, 'nextrade', '2025-01-01', '2025-12-31', '2025-04-15');
check('a company with no statement loaded: everything over is missing, loaded = 0', nb.loaded === 0 && nb.totals.missing === 3 && nb.totals.reconciled === 0);

// ---------- 5 + 6. the routes ----------
var tables = {}; var rpcCalls = [];
var rtWave = waveTot; var waveLineRows = [
  { month_start: '2025-03-01', source_row: 4, posted_date: '2025-03-10', account_name: 'Meals', account_type: 'Operating Expense', description: 'Lunch', debit_minor: 12000, credit_minor: 500, wave_transaction_id: 'T1', other_accounts: 'Chase' },
  { month_start: '2025-03-01', source_row: 5, posted_date: '2025-03-10', account_name: 'Chase', account_type: 'Cash and Bank', description: 'Lunch', debit_minor: 0, credit_minor: 12000, wave_transaction_id: 'T1', other_accounts: 'Meals' }];
var moveAnswer = { ok: true, account: 'Travel', account_key: 'travel', before: 'Meals', lines_moved: 1 };
function rpcData(name, a) {
  if (name === 'wave_history_ledger_totals') { return { data: rtWave, error: null }; }
  if (name === 'wave_history_ledger_lines') { return { data: a.p_after_month ? [] : waveLineRows, error: null }; }
  if (name === 'tax_pack_cash_totals') { return { data: cashTot, error: null }; }
  if (name === 'tax_pack_cash_lines') { return { data: [], error: null }; }
  if (name === 'wave_history_move_line' || name === 'tax_pack_cash_move_line') { return typeof moveAnswer === 'function' ? moveAnswer(name, a) : { data: moveAnswer, error: null }; }
  return { data: null, error: { code: 'X' } };
}
function qb(table) {
  var st = { f: [] }; var api = {};
  ['select', 'neq', 'in', 'is', 'not', 'or', 'gte', 'lte', 'order', 'limit', 'range', 'insert'].forEach(function (m) { api[m] = function () { return api; }; });
  api.eq = function (c, v) { st.f.push([c, v]); return api; };
  api.maybeSingle = function () { return api.then(function (r) { return { data: (r.data || [])[0] || null, error: null }; }); };
  api.then = function (res, rej) { var rows = (tables[table] || []).filter(function (r) { return st.f.every(function (f) { return r[f[0]] === undefined || r[f[0]] === f[1]; }); }); return Promise.resolve({ data: rows, error: null }).then(res, rej); };
  return api;
}
global.__AGW_DB = { rpc: function (name, args) { rpcCalls.push([name, args]); return Promise.resolve(rpcData(name, args)); }, from: qb };
var taxRoute = require(path.join(root, 'src/app/api/accounting/tax-pack/route.js'));
var acctRoute = require(path.join(root, 'src/app/api/accounting/accountant/route.js'));
function post(route, url, body, who) { global.__AGW_WHO = who; return route.POST(new Request('https://hub.test' + url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer t' }, body: JSON.stringify(body) })).then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); }); }
var SUPER = { isVerifiedSuperAdmin: true, profileId: 'p-super' };
function accountant(grants) { tables.users = [{ id: 'p-acct', role: 'accountant', name: 'Acc' }]; tables.module_permissions = grants.map(function (g) { return { user_id: 'p-acct', module_name: g, has_access: true }; }); return { isVerifiedSuperAdmin: false, profileId: 'p-acct' }; }

(async function () {
  try {
    console.log('5. the Tax pack route: Income & expenses reads');
    tables.users = [{ id: 'p-super', role: 'owner', name: 'Owner' }];
    var r = await post(taxRoute, '/api/accounting/tax-pack', { company: 'ktc', report: 'ie_categories', from: '2025-01-01', to: '2025-12-31', basis: 'accrual' }, SUPER);
    var p = await post(taxRoute, '/api/accounting/tax-pack', { company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31', basis: 'accrual' }, SUPER);
    check('ie_categories answers for KTC 2025 from the KTC Wave books', r.status === 200 && r.j.ok && r.j.segments.length === 1 && r.j.segments[0].source === 'wave_ktc', r.j);
    check('ie_categories net = the Profit & Loss net for the same company, year and basis', r.j.data && p.j.data && r.j.data.net_minor === p.j.data.net_minor && r.j.data.income_minor === p.j.data.income_minor, [r.j.data && r.j.data.net_minor, p.j.data && p.j.data.net_minor]);
    r = await post(taxRoute, '/api/accounting/tax-pack', { company: 'ktc', report: 'ie_lines', from: '2025-01-01', to: '2025-12-31', account: 'Meals' }, SUPER);
    check('ie_lines: the Meals lines only, each with its move (import month + row)', r.status === 200 && r.j.data.count === 1 && r.j.data.rows[0].move.book === 'wave_ktc' && r.j.data.rows[0].move.row === 4 && r.j.data.debit_minor === 12000, r.j);
    r = await post(taxRoute, '/api/accounting/tax-pack', { company: 'ktc', report: 'ie_lines', from: '2025-01-01', to: '2025-12-31' }, SUPER);
    check('ie_lines without a category is refused', r.status === 400 && /category/i.test(r.j.error));
    r = await post(taxRoute, '/api/accounting/tax-pack', { company: 'ktc', report: 'ie_targets', from: '2025-01-01', to: '2025-12-31', book: 'wave_ktc' }, SUPER);
    check('ie_targets (KTC Wave): the income / expense accounts, payroll included for the super admin', r.status === 200 && r.j.data.targets.some(function (t) { return t.key === 'meals'; }) && r.j.data.targets.some(function (t) { return t.key === 'wages'; }) && !r.j.data.targets.some(function (t) { return t.key === 'bank'; }));
    r = await post(taxRoute, '/api/accounting/tax-pack', { company: 'ktc', report: 'ie_targets', from: '2025-01-01', to: '2025-12-31', book: 'wave_cash' }, SUPER);
    check('ie_targets: Nextrade’s book is never offered for KTC', r.status === 400);
    var staff = accountant(['tax_pack.view', 'tax_pack.company.ktc']);
    r = await post(taxRoute, '/api/accounting/tax-pack', { company: 'nextrade', report: 'ie_categories', from: '2025-01-01', to: '2025-12-31' }, staff);
    check('a person switched on for KTC only is refused Nextrade’s Income & expenses', r.status === 403, r.j);

    console.log('6. the accountant route: moving one archived line');
    rpcCalls = [];
    var mv = { action: 'archive_move', company: 'ktc', book: 'wave_ktc', month: '2025-03-01', row: 4, to_account_key: 'travel', expected_account: 'Meals' };
    r = await post(acctRoute, '/api/accounting/accountant', mv, SUPER);
    var call = rpcCalls.filter(function (c) { return c[0] === 'wave_history_move_line'; })[0];
    check('super admin: the move goes to the database with the line, the account it moves to, the account the screen showed, who and why', r.status === 200 && r.j.moved === true && r.j.account === 'Travel' && call && call[1].p_month === '2025-03-01' && call[1].p_row === 4 &&
      call[1].p_to_account_key === 'travel' && call[1].p_expected_account === 'Meals' && call[1].p_by === 'p-super' && /Tax portal/.test(call[1].p_reason) && call[1].p_allow_payroll === true && call[1].p_not_before === null && call[1].p_expected_lines === 1, [r.j, call]);
    rpcCalls = []; await post(acctRoute, '/api/accounting/accountant', Object.assign({}, mv, { expected_lines: 2 }), SUPER);
    var c2 = rpcCalls.filter(function (c) { return c[0] === 'wave_history_move_line'; })[0];
    rpcCalls = []; await post(acctRoute, '/api/accounting/accountant', Object.assign({}, mv, { expected_lines: 'x' }), SUPER);
    var c3 = rpcCalls.filter(function (c) { return c[0] === 'wave_history_move_line'; })[0];
    check('the count of lines the person confirmed goes to the database (2); anything else counts as 1', c2 && c2[1].p_expected_lines === 2 && c3 && c3[1].p_expected_lines === 1, [c2 && c2[1], c3 && c3[1]]);
    rpcCalls = []; var acc = accountant(['tax_pack.view', 'tax_pack.company.ktc', 'accountant.bank.ktc']);
    r = await post(acctRoute, '/api/accounting/accountant', mv, acc);
    check('an accountant without "Change categories" is refused and the database is not asked', r.status === 403 && !rpcCalls.some(function (c) { return /move_line/.test(c[0]); }), r.j);
    rpcCalls = []; acc = accountant(['accountant.bank.ktc', 'accountant.categories_edit.ktc']);
    r = await post(acctRoute, '/api/accounting/accountant', mv, acc);
    check('an accountant without KTC’s reports (where the archived lines are) is refused', r.status === 403 && !rpcCalls.some(function (c) { return /move_line/.test(c[0]); }), r.j);
    rpcCalls = []; acc = accountant(['tax_pack.view', 'tax_pack.company.ktc', 'accountant.bank.ktc', 'accountant.categories_edit.ktc']);
    r = await post(acctRoute, '/api/accounting/accountant', Object.assign({}, mv, { reason: 'Wrong account in Wave' }), acc);
    call = rpcCalls.filter(function (c) { return c[0] === 'wave_history_move_line'; })[0];
    check('an accountant with reports + "Change categories": moved, never payroll, their own reason', r.status === 200 && call && call[1].p_allow_payroll === false && call[1].p_by === 'p-acct' && call[1].p_reason === 'Wrong account in Wave', [r.j, call]);
    rpcCalls = [];
    r = await post(acctRoute, '/api/accounting/accountant', Object.assign({}, mv, { company: 'nextrade' }), SUPER);
    check('a KTC Wave line is never moved under Nextrade (book and company must match)', r.status === 400 && rpcCalls.length === 0);
    rpcCalls = [];
    r = await post(acctRoute, '/api/accounting/accountant', { action: 'archive_move', company: 'nextrade', book: 'wave_cash', import_id: 7, row: 3, to_account_key: 'c1', expected_account: 'Office Supplies' }, SUPER);
    call = rpcCalls.filter(function (c) { return c[0] === 'tax_pack_cash_move_line'; })[0];
    check('Nextrade: the move carries the P&L accounts the app counts (never the bank)', r.status === 200 && call && call[1].p_import === 7 && call[1].p_row === 3 && call[1].p_pnl_keys.sort().join(',') === 'c1,c2', call);
    moveAnswer = { ok: false, code: 'changed', account: 'Travel' };
    r = await post(acctRoute, '/api/accounting/accountant', mv, SUPER);
    check('a refusal from the database comes back in plain words with its status (moved meanwhile → 409)', r.status === 409 && r.j.error === IE.IE_MOVE_WORDS.changed, r.j);
    moveAnswer = function () { return { data: null, error: { code: 'PGRST202', message: 'no function' } }; };
    r = await post(acctRoute, '/api/accounting/accountant', mv, SUPER);
    check('before the database update is run: "needs one database update first", nothing changed', r.status === 409 && /sql\/v55-83-AGW-portal-line-moves\.sql/.test(r.j.error), r.j);
    // a Wave transaction with 2 lines in Meals: the database lists them and writes nothing; the person sees every line (Codex 12 Dec)
    moveAnswer = { ok: false, code: 'group', lines_moved: 2, account: 'Meals', group_lines: [{ month: '2025-03-01', row: 4, date: '2025-03-10', description: 'Lunch', debit_minor: 300, credit_minor: 0 }, { month: '2025-03-01', row: 5, date: '2025-03-10', description: 'Dinner', debit_minor: 200, credit_minor: 0 }] };
    r = await post(acctRoute, '/api/accounting/accountant', mv, SUPER);
    check('a group: 409 with both lines and the words “2 lines in Meals … confirm to move all 2. Nothing was changed yet.”', r.status === 409 && r.j.code === 'group' && r.j.lines_moved === 2 && r.j.group_lines.length === 2 && r.j.error === IE.ieGroupWords(2, 'Meals') && /Nothing was changed yet\./.test(r.j.error), r.j);
    moveAnswer = function () { return { data: null, error: { message: 'TypeError: fetch failed' } }; };
    r = await post(acctRoute, '/api/accounting/accountant', mv, SUPER);
    check('the answer lost on the way (no database code): 502 “not confirmed”, never “Nothing was changed”', r.status === 502 && r.j.uncertain === true && r.j.error === IE.IE_MOVE_UNKNOWN && !/Nothing was changed/.test(r.j.error), r.j);
    moveAnswer = function () { return { data: null, error: { code: '23505', message: 'duplicate key value' } }; };
    r = await post(acctRoute, '/api/accounting/accountant', mv, SUPER);
    check('a known database refusal (constraint, raised while the function runs): “Nothing was changed”', r.status === 500 && !r.j.uncertain && /Nothing was changed\./.test(r.j.error), r.j);
    moveAnswer = function () { return { data: null, error: { code: '08007', message: 'transaction resolution unknown' } }; };
    r = await post(acctRoute, '/api/accounting/accountant', mv, SUPER);
    check('a coded lost answer (08007 transaction resolution unknown): 502 “not confirmed”, never “Nothing was changed”', r.status === 502 && r.j.uncertain === true && r.j.error === IE.IE_MOVE_UNKNOWN, r.j);
    check('known refusals only: PGRST, 22, 23, 42, P0 yes; 08007, 40003, 40001, 57014, 53300, XX000, no code no (Codex 14:56)', ['PGRST301', '22P02', '23505', '42883', '42501', 'P0001'].every(function (c) { return IE.ieDbRefused({ code: c }); }) &&
      ['08007', '40003', '40001', '57014', '53300', 'XX000', '08006', ''].every(function (c) { return !IE.ieDbRefused({ code: c }); }) && !IE.ieDbRefused({ message: 'fetch failed' }) && !IE.ieDbRefused(null));
    moveAnswer = { ok: true, account: 'Travel', account_key: 'travel', before: 'Meals', lines_moved: 2 };
    rpcCalls = [];
    r = await post(acctRoute, '/api/accounting/accountant', Object.assign({}, mv, { row: 4.5 }), SUPER);
    check('a row that is not a whole number is refused before the database', r.status === 400 && rpcCalls.length === 0);
    var acctSrc = rd('src/app/api/accounting/accountant/route.js');
    check('every move is written to the Hub history (hub_audit_log: archive_line_move)', /audit\(who\.db, who\.profileId, 'archive_line_move', 'wave_archive_line'/.test(acctSrc));
  } catch (e) { check('the route checks ran', false, String(e && e.stack || e)); }

  // ---------- 7. the menu, Home, the shell ----------
  console.log('7. the menu, Home and the shell');
  var stubs = PH.browserStubs();
  var Mn = PH.loadPortal(root, 'portal-menu.js', stubs);
  check('menu: Income & expenses right under Home', Mn.PORTAL_GROUPS[0].key === 'home' && Mn.PORTAL_GROUPS[1].items[0][0] === 'income_expenses');
  check('menu: Bank reconciliation is the first item of Banking, named for what it does', Mn.PORTAL_GROUPS[2].key === 'banking' && Mn.PORTAL_GROUPS[2].items[0][0] === 'statements' && /^Bank reconciliation/.test(Mn.PORTAL_GROUPS[2].items[0][1]));
  check('menu: Income & expenses opens with a company’s reports, never without', Mn.itemVisible('income_expenses', { allowed: ['ktc'] }) && !Mn.itemVisible('income_expenses', { allowed: [], acct: { companies: { ktc: { bank: true, categories_edit: true } } } }) && Mn.sectionCompanies('income_expenses', { allowed: ['ktc', 'rtm'] }).join() === 'ktc,rtm');
  var shell = rd('src/components/accounting-portal/AccountingPortal.jsx');
  check('shell: the screen is mounted for its menu spot with the scope, focused Hub categories, the super admin flag and "forget the answers" after a move', /section === 'income_expenses' && mayOpen && <PortalIncomeExpenses key=\{company\} company=\{company\} period=\{period\} basis=\{basis\} ask=\{ask\} acct=\{acct\} initialFocus=\{categoryFocus\} superAdmin=\{[^}]+\} onChanged=\{forgetAnswers\} \/>/.test(shell) && /function forgetAnswers\(\) \{ cache\.current = \{\}; \}/.test(shell));
  check('shell: the brand reads "Tax portal" with the gold mark', /<span className="tp-mark">KTC<\/span><span[^>]*>Tax portal<\/span>/.test(shell));
  var theme = rd('src/components/accounting-portal/portal-theme.js');
  check('look: gold is the one accent (chosen buttons, the item you are on, the top line)', /gold: '#c9a640'/.test(theme) && /export var on = \{ background: C\.gold/.test(theme) && /aria-current="page"\]\{background:#1a1405;color:#fff;font-weight:800;border-left-color:' \+ C\.gold/.test(theme) && /#tp-app\{border-top:3px solid ' \+ C\.gold/.test(theme));
  var home = rd('src/components/accounting-portal/PortalHome.jsx');
  check('Home: the bank reconciliation board sits under the numbers, for whoever may open the statements', /\{can\('statements'\) && <PortalReconBoard key=\{company\} company=\{company\} yearPeriod=\{yp\} onOpen=\{open\} \/>\}/.test(home));
  check('Home: Income and Expenses open Income & expenses (by category)', (home.match(/onClick=\{go\('income_expenses'\) \|\| go\('profit_loss'\)\}/g) || []).length === 2);
  var ie = rd('src/components/accounting-portal/PortalIncomeExpenses.jsx');
  check('screen: "Change" only with "Change categories" and only on a line that can move', /\{mayMove && l\.move && !editing && <button/.test(ie) && /var mayMove = flags\.categories_edit === true;/.test(ie));
  check('screen: an archived line is moved with the account the screen showed (a change meanwhile is refused)', /action: 'archive_move', company: company, book: m\.book, row: m\.row, to_account_key: e\.pick, expected_account: l\.account/.test(ie));
  check('screen: a bank line goes through the same one-line category change as Bank transactions', /action: 'set_category', company: company, id: m\.id, category_key: e\.pick, expected_category: m\.category_key \|\| null/.test(ie));
  check('screen: after a move the table and the lines are read again, and every report forgets its old answer', /if \(props\.onChanged\) \{ props\.onChanged\(\); \}\s*load\(true\); if \(cat\) \{ openCat\(cat\); \}/.test(ie));
  check('screen: a Nextrade line can go back to where Wave filed it', /Back to ' \+ l\.moved_from \+ ' \(where Wave filed it\)'/.test(ie));
  // Codex 12 Dec 14:42 UTC findings
  check('screen: a group answer shows every line that moves and the button becomes “Move all N lines”, which sends N', /j\.code === 'group' && Array\.isArray\(j\.group_lines\)/.test(ie) && /group: j\.group_lines, expected: j\.lines_moved/.test(ie) &&
    /edit\.group\.map\(function \(g, gi\)/.test(ie) && /'Move all ' \+ edit\.expected \+ ' lines'/.test(ie) && /onClick=\{function \(\) \{ save\(edit\.expected \|\| 1\); \}\}/.test(ie) && /\{ month: m\.month, expected_lines: n \}/.test(ie));
  check('screen: a lost answer says “Not confirmed”, closes the edit and reads the lines again (no blind re-save)', /else if \(j && j\.uncertain\) \{/.test(ie) && /setWarn\('Not confirmed\. ' \+ \(m\.book === 'hub_bank' \? IE_SET_UNKNOWN : IE_MOVE_UNKNOWN\)\)/.test(ie) /* AGX: a bank line uses the category words */);
  check('screen: a company / period / basis change bumps the view number, clears the old numbers and drops line reads still on the way', /useEffect\(function \(\) \{ viewNo\.current\+\+; linesNo\.current\+\+; setRes\(null\); setOpen\(null\);/.test(ie));
  check('screen: a save answer that arrives after the view changed never reopens the old edit or category', /if \(v !== viewNo\.current\) \{ if \(j && \(j\.ok \|\| j\.uncertain\) && props\.onChanged\) \{ props\.onChanged\(\); \} return; \}/.test(ie) && /var cat = open;/.test(ie) && !/if \(open\) \{ openCat\(open\); \}/.test(ie));
  check('screen: an answer for one line never overwrites the edit of another line', (ie.match(/setEdit\(function \(cur\) \{ return mine\(cur\)/g) || []).length === 4);
  var rbSrc = rd('src/components/accounting-portal/PortalReconBoard.jsx'); var mnSrc = rd('src/components/accounting-portal/portal-menu.js');
  check('wording: a month is reconciled after review and the Reconcile click, never by the upload alone', !/reconciled and locked/.test(rbSrc) && /clicks Reconcile/.test(rbSrc) && /then Reconcile the month when the difference is zero/.test(mnSrc) && !/the Hub matches it to its lines and the month is reconciled/.test(mnSrc));
  var rbk = rd('sql/v55-83-AGW-portal-line-moves-ROLLBACK.sql');
  check('undo: the file says plainly that KTC moves stay and Nextrade moves go back', /THE UNDO IS NOT THE SAME FOR THE TWO COMPANIES/.test(rbk) && /KTC: lines already moved STAY MOVED/.test(rbk) && /Nextrade: lines already moved go BACK/.test(rbk));
  check('screen: Excel of the table and of the lines; Esc closes the side panel', /function excelCategories\(\)/.test(ie) && /function excelLines\(\)/.test(ie) && /e\.key === 'Escape'/.test(ie));
  // renders (no network in tests: the first paint)
  var IEC = PH.loadPortal(root, 'PortalIncomeExpenses.jsx', stubs);
  var html = RDS.renderToStaticMarkup(React.createElement(IEC.default, { company: 'ktc', period: { from: '2025-01-01', to: '2025-12-31' }, basis: 'cash', ask: function () { return new Promise(function () {}); }, acct: { companies: { ktc: { categories_edit: true } } } }));
  check('screen renders: the title, the help line with "change a line’s category", Excel and Refresh', /Income &amp; expenses/.test(html) && /change a line’s category right there/.test(html) && />Excel</.test(html) && />Refresh</.test(html), html.substring(0, 400));
  var RBC = PH.loadPortal(root, 'PortalReconBoard.jsx', stubs);
  var html2 = RDS.renderToStaticMarkup(React.createElement(RBC.default, { company: 'ktc', yearPeriod: { from: '2025-01-01', to: '2025-12-31' }, onOpen: function () {} }));
  check('board renders: "Bank reconciliation", the gold Open button and + Add a statement PDF', /Bank reconciliation/.test(html2) && /Open Bank reconciliation →/.test(html2) && /\+ Add a statement PDF/.test(html2));

  try { fs.unlinkSync(stubPath); } catch (e) { /* the stub this test wrote */ }
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})();

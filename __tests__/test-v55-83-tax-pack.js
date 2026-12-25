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
// ---------- 1099 by year (Max 11 Dec: the accounting portal; OBBBA s.70433: $2,000 from 2026 payments) ----------
check('1099 floor: $600 for 2025, $2,000 for 2026 and later', L.limit1099('2025') === 60000 && L.limit1099(2024) === 60000 && L.limit1099('2026') === 200000 && L.limit1099(2027) === 200000);
check('1099 due date: 31 Jan moves off a weekend (2025 forms 2 Feb 2026, 2026 forms 1 Feb 2027, 2027 forms 31 Jan 2028)', L.due1099(2025) === '2026-02-02' && L.due1099('2026') === '2027-02-01' && L.due1099(2027) === '2028-01-31', [L.due1099(2025), L.due1099(2026), L.due1099(2027)]);
var y26 = L.list1099([{ date: '2026-03-01', payee: 'SAM HELPER', amount_minor: 150000, source: 'hub_bank' }, { date: '2026-04-01', payee: 'BIG HELPER', amount_minor: 250000, source: 'hub_bank' }, { date: '2026-05-01', payee: 'SMITH LAW OFFICE', amount_minor: 90000, source: 'hub_bank' }], '2026', '2026-12-12');
check('2026: $1,500 not listed, $2,500 listed, an attorney from $600 listed with a flag; due 1 Feb 2027, not late yet', y26.limit_minor === 200000 && y26.due === '2027-02-01' && y26.late === false && y26.rows.length === 2 && y26.rows.some(function (r) { return r.payee === 'BIG HELPER'; }) && y26.rows.some(function (r) { return r.payee === 'SMITH LAW OFFICE' && r.flags.some(function (f) { return /attorney/i.test(f); }); }), y26);
var y25late = L.list1099([{ date: '2025-03-01', payee: 'SAM HELPER', amount_minor: 70000, source: 'hub_bank' }], '2025', '2026-12-12');
check('2025 forms checked in Dec 2026 are marked late', y25late.late === true && y25late.due === '2026-02-02' && y25late.rows.length === 1, y25late);
var apLines = [{ account_group: 'Asset', account_type: 'Cash and Bank', account_name: 'CHECKING', debit_minor: 0, credit_minor: 1, posted_date: '2025-01-01' },
  { account_group: 'Liability', account_type: 'Payable', account_name: 'Vendor Bills', vendor: 'ACE REPAIR', other_accounts: 'CHECKING', debit_minor: 80000, credit_minor: 0, posted_date: '2025-06-10' },
  { account_group: 'Expense', account_type: 'Operating Expense', account_name: 'Repairs', vendor: 'ACE REPAIR', other_accounts: 'Vendor Bills', debit_minor: 80000, credit_minor: 0, posted_date: '2025-05-01' },
  { account_group: 'Expense', account_type: 'Operating Expense', account_name: 'Repairs', vendor: 'LATE PAY CO', other_accounts: 'Vendor Bills', debit_minor: 90000, credit_minor: 0, posted_date: '2025-12-20' },
  { account_group: 'Expense', account_type: 'Operating Expense', account_name: 'Consulting', description: 'ZELLE TO BOB', other_accounts: 'CHECKING', debit_minor: 70000, credit_minor: 0, posted_date: '2025-02-01' },
  { account_group: 'Expense', account_type: 'Operating Expense', account_name: 'Consulting', description: 'ZELLE FROM BOB REFUND', vendor: 'BOB', other_accounts: 'CHECKING', debit_minor: 0, credit_minor: 20000, posted_date: '2025-03-01' }];
var apPays = L.paymentsFromWave(apLines); var apList = L.list1099(apPays, '2025');
check('a bill booked to Payable is not a payment; the bill payment counts on the day paid with the bill purpose (Codex 11 Dec FAIL)', !apPays.some(function (p) { return p.payee === 'LATE PAY CO'; }) && apPays.some(function (p) { return p.payee === 'ACE REPAIR' && p.bill_payment && p.date === '2025-06-10' && p.account === 'Repairs' && p.amount_minor === 80000; }) && apPays.filter(function (p) { return p.payee === 'ACE REPAIR'; }).length === 1, apPays);
// Codex QA 12 Dec: money must be seen leaving. A Payable debit against an expense (vendor credit) is no payment; an expense against
// owner equity stays listed but marked unverified; a vendor with goods AND service bills is marked mixed.
var cxLines = apLines.concat([{ account_group: 'Liability', account_type: 'Payable', account_name: 'Vendor Bills', vendor: 'CREDIT CO', other_accounts: 'Repairs', debit_minor: 30000, credit_minor: 0, posted_date: '2025-07-01' },
  { account_group: 'Expense', account_type: 'Operating Expense', account_name: 'Consulting', vendor: 'OWNER PAID', other_accounts: 'Owner Equity', debit_minor: 90000, credit_minor: 0, posted_date: '2025-07-02' },
  { account_group: 'Expense', account_type: 'Cost of Goods Sold', account_name: 'Purchases – Resale Items', vendor: 'MIX SUPPLY', other_accounts: 'Vendor Bills', debit_minor: 50000, credit_minor: 0, posted_date: '2025-03-01' },
  { account_group: 'Expense', account_type: 'Cost of Goods Sold', account_name: 'Contract labor', vendor: 'MIX SUPPLY', other_accounts: 'Vendor Bills', debit_minor: 50000, credit_minor: 0, posted_date: '2025-03-02' },
  { account_group: 'Liability', account_type: 'Payable', account_name: 'Vendor Bills', vendor: 'MIX SUPPLY', other_accounts: 'CHECKING', debit_minor: 100000, credit_minor: 0, posted_date: '2025-04-01' }]);
var cxPays = L.paymentsFromWave(cxLines); var cxList = L.list1099(cxPays, '2025');
check('a vendor credit applied to a bill (Payable against an expense) is not money paid', !cxPays.some(function (p) { return p.payee === 'CREDIT CO'; }), cxPays);
// CHANGED ON PURPOSE (Codex 05:45Z): the owner-equity amount is no longer called "method unverified" but "no bank or card payment found".
check('an expense against owner equity stays listed, marked as no bank or card payment found', cxPays.some(function (p) { return p.payee === 'OWNER PAID' && p.no_money_seen === true; }) && cxList.rows.some(function (r) { return r.payee === 'OWNER PAID' && r.flags.some(function (f) { return /No bank or card payment found/.test(f); }); }), cxList);
check('a vendor whose bills mix goods and services: the payment is marked mixed, not the first bill type', cxPays.some(function (p) { return p.payee === 'MIX SUPPLY' && p.purpose === 'mixed'; }) && cxList.rows.some(function (r) { return r.payee === 'MIX SUPPLY' && r.flags.some(function (f) { return /mix goods and services/.test(f); }); }), cxList);
// Codex QA 12 Dec 05:45Z: unconfirmed and mixed amounts stay listed for review but never count as ready.
var opRow = cxList.rows.filter(function (r) { return r.payee === 'OWNER PAID'; })[0]; var mxRow = cxList.rows.filter(function (r) { return r.payee === 'MIX SUPPLY'; })[0];
check('owner-equity amount is kept apart as unconfirmed, flagged, counted for payment review, and not likely', opRow && opRow.unconfirmed_minor === 90000 && opRow.unverified_method_minor === 0 && cxList.payment_review_count >= 1 && /No bank or card payment found/.test(opRow.flags.join(' ')), opRow);
check('mixed goods/services amount is counted in purpose review and not likely', mxRow && mxRow.mixed_minor === 100000 && cxList.purpose_review_count >= 1, mxRow);
check('neither the unconfirmed nor the mixed payee counts as likely; ordinary bank-paid repair still does', cxList.likely === L.list1099(L.paymentsFromWave(apLines), '2025').likely, cxList);
var cxExport = L.exportRows('list_1099', cxList); var cxOwner = cxExport.find(function (row) { return row[0] === 'OWNER PAID'; });
check('export: confirmed paid and booked-with-no-payment are separate columns', /no bank or card payment found/.test(cxExport[0][2]) && cxOwner && cxOwner[1] === 0 && cxOwner[2] === 900, cxOwner);
check('payment counts: only confirmed payments count; an owner-equity entry is 0 confirmed (Codex 06:52Z)', cxOwner && cxOwner[3] === 0 && /Confirmed payments/.test(cxExport[0][3]) && cxList.rows.filter(function (r) { return r.payee === 'OWNER PAID'; })[0].unconfirmed_count === 1, cxOwner);
check('a vendor refund lowers the payee total ($700 - $200 = $500, under $600, not listed)', apPays.some(function (p) { return p.refund === true && p.amount_minor === -20000; }) && !apList.rows.some(function (r) { return r.payee === 'BOB'; }) && apList.rows.some(function (r) { return r.payee === 'ACE REPAIR' && r.total_minor === 80000 && r.count === 1; }), apList);
check('Wave payments: payroll never a 1099 payment; a card-funded expense is marked by card', wp.length === 2 && wp.some(function (p) { return p.payee === 'FIX IT' && p.by_card; }) && wp.some(function (p) { return p.payee === 'BOB' && !p.by_card; }), wp);
var purposeLines = ['Freight & Shipping Costs', 'Purchases – Resale Items', 'Contract labor', 'Cost of goods sold'].map(function (account, i) {
  return { account_group: 'Expense', account_type: 'Cost of Goods Sold', account_name: account, description: 'Test Vendor', posted_date: '2025-02-12', debit_minor: 100000 + i, credit_minor: 0, mapped_kind: 'cogs' };
});
var purposeWave = L.paymentsFromWave(purposeLines), purposeCash = L.paymentsFromCash(purposeLines);
var expectedPurposes = ['freight_storage', 'merchandise', 'service', 'review_cogs'];
check('KTC Wave and Nextrade cash distinguish freight, resale goods, purchased services and generic COGS', [purposeWave, purposeCash].every(function (payments) {
  return JSON.stringify(payments.map(function (p) { return p.purpose; })) === JSON.stringify(expectedPurposes);
}));
var purposeCats = purposeLines.map(function (l, i) { return { key: String(i), label: l.account_name, kind: 'cogs' }; });
var purposeBank = L.paymentsFromBank(purposeLines.map(function (l, i) { return { direction: 'out', date: l.posted_date, name: l.description, amount_abs: l.debit_minor / 100, account_id: i === 2 ? 'card' : 'bank', company_category: String(i) }; }), purposeCats, { card: true });
check('Hub bank keeps the same purchase-purpose evidence and card source', JSON.stringify(purposeBank.map(function (p) { return p.purpose; })) === JSON.stringify(expectedPurposes) && purposeBank[2].by_card);
var mixedReview = L.list1099(purposeBank, '2025');
var mixed = mixedReview.rows[0];
check('mixed bank supplier stays visible with separate freight and merchandise evidence, excluding card-paid services', mixedReview.rows.length === 1 && mixedReview.purpose_review_count === 1 && mixedReview.likely === 0 && mixed.total_minor === 300004 && mixed.freight_minor === 100000 && mixed.goods_minor === 100001 && mixed.card_minor === 100002 && mixed.service_minor === 0 && mixed.unclear_minor === 100003 && mixed.unverified_method_minor === 0);
var freightReview = L.list1099([purposeCash[0]],'2025');
check('ordinary freight remains visible for review without a goods or filing conclusion', freightReview.rows.length === 1 && freightReview.likely === 0 && freightReview.purpose_review_count === 1 && freightReview.rows[0].goods_minor === 0 && !/goods need no|must file/i.test(freightReview.rows[0].flags.join(' ')));
check('cash import review discloses unknown payment method in UI and exported checks', freightReview.rows[0].unverified_method_minor === 100000 && /payment method unverified/i.test(L.exportRows('list_1099', freightReview)[1].join(' ')));
var merchandiseReview = L.list1099([purposeWave[1]],'2025');
check('resale-only purchase retains goods evidence; no expense account changes', merchandiseReview.rows.length === 1 && merchandiseReview.rows[0].goods_minor === 100001 && merchandiseReview.likely === 0 && merchandiseReview.purpose_review_count === 0 && L.pnlRowsFromCash(purposeLines).every(function (p) { return p.group === 'cogs'; }));
check('a service booked to COGS retains service evidence for review', L.list1099([purposeWave[2]], '2025').rows[0].service_minor === 100002);
check('card-only freight stays outside the existing payee list', L.list1099([Object.assign({}, purposeWave[0], {by_card:true})], '2025').rows.length === 0);
// AHF — Codex's 11 Dec fix (e983b0d2), ported: KTC bank lines from 1 Nov 2026 have no category, trucking stays on the review list.
var transportCategories = ['Shipping & Freight','Trucking services','COGS – Inbound Freight','Drayage','Storage Fees','Shipping supplies','Freight insurance','Cost of goods sold','Purchases',null];
var ktcLate = L.paymentsFromBank(transportCategories.map(function (label, i) { return { hub_category: label, direction: 'out', date: '2026-11-13', merchant_name: 'Fixture Trucking', amount_abs: 2101 + i }; }), null, {}, 'hub_bank');
check('AHF: KTC bank with no category list knows transport labels and generic COGS, never calling supplies or insurance freight', JSON.stringify(ktcLate.map(function (p) { return p.purpose; })) === JSON.stringify(['freight_storage','freight_storage','freight_storage','freight_storage','freight_storage',null,null,'review_cogs','review_cogs','review_uncategorized']));
var uncategorized = L.list1099([ktcLate[9]], '2026');
check('AHF: uncategorized KTC money out stays listed for review with its exact amount and is not counted as a likely 1099', uncategorized.rows.length === 1 && uncategorized.purpose_review_count === 1 && uncategorized.likely === 0 && uncategorized.rows[0].uncategorized_minor === 211000 && uncategorized.rows[0].goods_minor === 0 && uncategorized.rows[0].freight_minor === 0 && /no purchase category/i.test(uncategorized.rows[0].flags.join(' ')));
var carrierReview = L.list1099([ktcLate[8]], '2026');
check('AHF: a carrier in generic COGS gets the transport hint in the screen and the export, with no freight or goods assumed', carrierReview.purpose_review_count === 1 && carrierReview.likely === 0 && carrierReview.rows[0].unclear_minor === 210900 && carrierReview.rows[0].carrier_hint_minor === 210900 && !carrierReview.rows[0].goods_minor && !carrierReview.rows[0].freight_minor && /payee name suggests transportation/i.test(L.exportRows('list_1099', carrierReview)[1].join(' ')));
var mixedLate = L.list1099([ktcLate[8], ktcLate[9], Object.assign({}, ktcLate[0], { by_card: true })], '2026').rows[0];
check('AHF: mixed evidence stays one row, the hint is not counted twice, card-paid freight is left out', mixedLate.total_minor === 421900 && mixedLate.carrier_hint_minor === 421900 && mixedLate.unclear_minor === 210900 && mixedLate.uncategorized_minor === 211000 && mixedLate.card_minor === 210100 && mixedLate.freight_minor === 0);
check('AHF: no carrier hint from the account alone (payee name without a transport word)', L.list1099([Object.assign({}, ktcLate[8], { payee: 'Fixture Owner' })], '2026').rows[0].carrier_hint_minor === 0);
var uncatCash = L.paymentsFromCash([{ account_group: 'Expense', account_type: 'Operating Expense', account_name: 'Uncategorized Expense', description: 'Test Vendor', posted_date: '2025-03-02', debit_minor: 90000, credit_minor: 0, mapped_kind: 'expense' }]);
check('AHF: an Uncategorized Expense line in the cash history is a review item, not a likely 1099', uncatCash[0].purpose === 'review_uncategorized' && L.list1099(uncatCash, '2025').likely === 0 && L.list1099(uncatCash, '2025').purpose_review_count === 1);
check('AHF: ordinary expense categories are unchanged (no review flag)', L.paymentsFromBank([{ hub_category: 'Rent', direction: 'out', date: '2026-11-13', merchant_name: 'Landlord', amount_abs: 3000 }], null, {}, 'hub_bank')[0].purpose === null);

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
  /gap:4 Wave lines uncategorised/.test(txt) && /check:No transactions categorized as payroll in the Hub for: 2025-02/.test(txt) && /not proof of nonpayment/.test(txt) && /gap:No account-month reconciliations are recorded/.test(txt) && /gap:1 invoices are paid in the Hub but still open in Wave/.test(txt) && /gap:2 customer payments in Wave are not linked/.test(txt), txt);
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
check('readiness: imported Wave cash is the only historical source, unread months leave payroll unverified, and the year is open', /QuickBooks archive is for comparison only/.test(tn) && /unverified for the source months/.test(tn) && /gap:The Hub cannot tell which months were reconciled/.test(tn) && /check:2026 is not over yet/.test(tn), tn);

// ---------- export rows ----------
check('export: P&L rows have a column per source + total, then Net profit', JSON.stringify(L.exportRows('profit_loss', pl)[0]) === JSON.stringify(['Account', L.SOURCES.wave_ktc, L.SOURCES.clickbooks, 'Total']) && L.exportRows('profit_loss', pl).some(function (r) { return r[0] === 'Net profit' && r[3] === 850; }));
check('export: every report has rows', ['balance_sheet', 'trial_balance', 'general_ledger', 'aging', 'list_1099', 'readiness'].every(function (k) {
  var d = k === 'balance_sheet' ? bs : k === 'trial_balance' ? tb : k === 'general_ledger' ? { rows: L.glFromBank(bank, cats, {}) } : k === 'aging' ? { ar: ar, ap: ag } : k === 'list_1099' ? l99 : rd; return L.exportRows(k, d).length > 1; }));

// ---------- the real route ----------
var calls = []; var tables = {}; var missingRpc = {}; var archiveRows = archiveSample;
var qboRows = [];
function rpcData(name, a) {
  if (missingRpc[name]) { return { data: null, error: { code: 'PGRST202' } }; }
  if (name === 'wave_history_ledger_totals') { return { data: a.p_business === 'nextrade_qbo' ? qboRows : wave, error: null }; }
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
    // CHANGED ON PURPOSE (Max 11 Dec 2026: "Payroll for accountant's always and super admin."): the accountant role always sees payroll.
    check('route: scope → only the companies switched on (Nextrade); the accountant always sees payroll', r.status === 200 && r.j.companies.join() === 'nextrade' && r.j.payroll === true && r.j.super_admin === false, r);
    tables.users = [{ id: 'p1', role: 'admin' }]; r = await call({ report: 'scope' });
    check('route: scope → staff (not an accountant) with Tax pack: view and no payroll switch → payroll off', r.status === 200 && r.j.companies.join() === 'nextrade' && r.j.payroll === false, r);
    tables.module_permissions = [{ module_name: 'tax_pack.view', has_access: true }, { module_name: 'tax_pack.company.ktc', has_access: true }];
    // The default cash report reads posted bank lines. The accrual report reads the ledger totals.
    var savedBank = tables.bank_transactions, savedCategories = tables.expense_categories;
    tables.expense_categories = [{key:'salary', label:'Payroll – Salary', kind:'expense', active:true}];
    tables.bank_transactions = [{id:'salary-1', posted_date:'2025-05-12', date:'2025-05-12', direction:'out', amount_abs:90, classification:'salary', pending:false}];
    var cashQuery = { company:'ktc', report:'profit_loss', from:'2025-01-01', to:'2025-12-31' };
    r = await call(cashQuery);
    check('cash: payroll line blocks unauthorized staff before returning totals', r.status === 403 && /payroll/i.test(r.j.error) && !r.j.data, r);
    tables.users = [{ id:'p1', role:'accountant' }];
    r = await call(cashQuery);
    check('cash: accountant sees exactly one bank payroll payment', r.status === 200 && r.j.basis_key === 'cash' && r.j.data.expense_minor === 9000, r);
    tables.bank_transactions = savedBank; tables.expense_categories = savedCategories;
    tables.users = [{ id:'p1', role:'admin' }];
    var payrollWave = wave.concat([{ account_name: 'Payroll – Salary', account_group: 'Expense', account_type: 'Payroll Expense', debit_minor: 9000, credit_minor: 0 }]);
    var saveWave = wave; wave = payrollWave;
    r = await call({ company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31', basis: 'accrual' });
    check('route: staff with Tax pack: view but not payroll → a report holding payroll is refused', r.status === 403 && /payroll/i.test(r.j.error), r);
    tables.users = [{ id: 'p1', role: 'accountant' }]; r = await call({ company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31', basis: 'accrual' });
    check('route: the accountant with no payroll switch still sees the report holding payroll (accountants always)', r.status === 200 && !!r.j.data, r);
    tables.module_permissions = [{ module_name: 'tax_pack.view', has_access: true }, { module_name: 'tax_pack.payroll', has_access: true }, { module_name: 'tax_pack.company.ktc', has_access: true }];
    r = await call({ company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31', basis: 'accrual' });
    check('route: accountant with View + Payroll + KTC → 200, and the answer lists the companies open to them', r.status === 200 && r.j.ok && r.j.data.expense_minor === 39000 && r.j.companies.join() === 'ktc', r);
    wave = saveWave;
    r = await call({ company: 'ktc', report: 'readiness', from: '2025-01-01', to: '2025-12-31' });
    check('route: a KTC-authorized accountant sees the eligible archive masks from the register', r.status === 200 && r.j.data.archive_reconciliations.length === 3, r);
    for (var basis of ['cash', 'accrual']) {
      r = await call({ company: 'ktc', report: 'profit_loss', from: '2026-10-01', to: '2026-11-30', basis: basis });
      check('KTC cutover identifies the ' + basis + ' source basis', r.status === 200 && r.j.basis_key === basis && r.j.segments[0].to === '2026-10-31' && r.j.segments[1].from === '2026-11-01' && r.j.segments[0].evidence.includes(basis === 'cash' ? 'KTC posted bank and card transactions with saved history' : 'Accrual profit uses'), r.j.segments);
    }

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
    check('missing historical source explicitly marked unavailable alongside the loaded bank segment', /unavailable/.test(r.j.segments[0].evidence) && /saved Hub bank categories/.test(r.j.segments[1].evidence));
    missingRpc = {};
    cashAll[2].mapped_kind = 'income';
    r = await call({ company: 'nextrade', report: 'profit_loss', from: '2026-05-01', to: '2026-06-30' });
    check('P&L source controls use the split periods and actual P&L classifications', r.j.segments[0].to === '2026-05-31' && /1 mapped in the Hub, 1 inferred/.test(r.j.segments[0].evidence) && r.j.segments[1].from === '2026-06-01' && /statements/.test(r.j.segments[1].evidence), r.j.segments);
    delete cashAll[2].mapped_kind;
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
    var exported1099 = L.exportRows('list_1099', r.j.data);
    var exportedBob = exported1099.find(function (row) { return row[0] === 'BOB'; });
    check('1099 workbook source, amount and currency use actual year and payment records', r.j.from === '2025-01-01' && r.j.to === '2025-12-31' && r.j.basis === 'Payments in USD' && exported1099[0][1].includes('USD') && exportedBob[1] === 700 && exportedBob[2] === 0 && exportedBob[9] === L.SOURCES.wave_cash); // CHANGED ON PURPOSE (Codex 06:05Z): new column 3 = booked with no bank or card payment found
    missingRpc.tax_pack_cash_lines = true;
    r = await call({ company: 'nextrade', report: 'list_1099', from: '2025-01-01', to: '2025-12-31' });
    check('unavailable annual payee source is distinguishable from zero eligible companies', r.status === 200 && r.j.data === null && r.j.segments[0].status === 'unavailable');
    r = await call({ company: 'nextrade', report: 'list_1099', from: '2026-01-01', to: '2026-12-31' });
    check('partially available annual sources are recorded for the report and every export', r.status === 200 && r.j.data && r.j.notes.some(function (note) { return note.includes('Partial payee list'); }) && r.j.segments[0].status === 'unavailable');
    delete missingRpc.tax_pack_cash_lines;
    r = await call({ company: 'ktc', report: 'list_1099', from: '2026-01-01', to: '2026-12-31', basis: 'accrual' });
    check('KTC payees use actual bank funding source after cutover and the payment basis', r.status === 200 && r.j.segments[1].source === 'hub_bank' && r.j.segments[1].label === L.SOURCES.hub_bank && r.j.basis_key === 'cash');
    var previousBank = tables.bank_transactions;
    tables.bank_transactions = [
      { id: 'ahf1', amount_abs: 1500, direction: 'out', date: '2026-11-03', name: 'Fixture Haulage', hub_category: 'Trucking' },
      { id: 'ahf2', amount_abs: 1300, direction: 'out', date: '2026-11-04', name: 'Fixture Haulage', hub_category: null }
    ];
    r = await call({ company: 'ktc', report: 'list_1099', from: '2026-01-01', to: '2026-12-31' });
    var ahfRow = r.j.data && r.j.data.rows.filter(function (x) { return /fixture haulage/i.test(x.payee); })[0];
    check('AHF route: KTC bank lines after the cutover keep trucking and uncategorized amounts on the review list, in the export too', r.status === 200 && !!ahfRow && ahfRow.total_minor === 280000 && ahfRow.freight_minor === 150000 && ahfRow.uncategorized_minor === 130000 && ahfRow.carrier_hint_minor === 130000 &&
      L.exportRows('list_1099', r.j.data).some(function (row) { var t = row.join(' '); return /Fixture Haulage/.test(t) && t.includes('1500.00') && t.includes('1300.00'); }), JSON.stringify({ status: r.status, rows: ((r.j.data && r.j.data.rows) || []).map(function (x) { return [x.payee, x.total_minor, x.freight_minor, x.uncategorized_minor, x.carrier_hint_minor]; }) }));
    tables.bank_transactions = previousBank;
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
    check('route: historical Nextrade explicitly uses Wave cash and preserves the QBO comparison separately', r.status === 200 && r.j.data.items.some(function (i) { return i.area === 'Cash source' && i.text.includes('historical P&L uses the Nextrade Wave cash import'); }), r.j);
    var rr = await call({ company: 'rtm', report: 'readiness', from: '2025-01-01', to: '2025-12-31' });
    check('route: non-KTC reports never read or include archival reconciliation', rr.status === 200 && !calls.some(function (c) { return c[0] === 'tax_pack_archive_reconciliations'; }) &&
      r.j.data.archive_reconciliations === undefined && rr.j.data.archive_reconciliations === undefined, [r.j, rr.j]);
    r = await call({ company: 'nextrade', report: 'readiness', from: '2026-01-01', to: '2026-12-31' });
    check('the 2026 historical source stops at May 31 regardless of comparison-archive contents', r.status === 200 && r.j.data.items.some(function (i) { return i.area === 'Cash source' && /2026-01-01 to 2026-05-31/.test(i.text); }), r.j);
    qboRows = [{ account_name: 'Private comparison source', credit_minor: 900000 }];
    calls = [];
    r = await call({ company: 'nextrade', report: 'readiness', from: '2026-03-01', to: '2026-03-31' });
    var qboCall = calls.find(function (entry) { return entry[0] === 'wave_history_ledger_totals' && entry[1].p_business === 'nextrade_qbo'; });
    check('comparison ledger stays out of calculations and its names stay out of source evidence', !qboCall && !JSON.stringify(r.j).includes('Private comparison source'));
    missingRpc.wave_history_ledger_totals = true;
    r = await call({ company: 'nextrade', report: 'readiness', from: '2025-01-01', to: '2025-12-31' });
    check('a QBO outage does not block the sole historical Wave cash source', r.status === 200 && r.j.data.items.some(function (item) { return item.area === 'Cash source' && /2025-01-01 to 2025-12-31/.test(item.text); }));
    missingRpc.tax_pack_cash_lines = true;
    r = await call({ company: 'nextrade', report:'readiness', from:'2025-01-01', to:'2025-12-31' });
    check('missing sole source produces an unavailable month-count marker and no green coverage or uncategorised assurance', r.status === 200 && r.j.data.month_counts.wave_cash === null && !r.j.data.items.some(function (item) { return item.level === 'ok' && ['Uncategorised','Payroll','Months with no data'].indexOf(item.area)>=0; }));
    missingRpc.tax_pack_cash_totals = true;
    r = await call({ company: 'nextrade', report:'profit_loss', from:'2025-01-01', to:'2025-12-31' });
    check('missing sole P&L reader returns no monetary result; unavailable differs from an empty period', r.status === 200 && r.j.data === null && r.j.segments[0].status === 'unavailable');
    missingRpc = {};
    var restoredCash = cashAll; cashAll = null;
    r = await call({ company:'nextrade', report:'profit_loss', from:'2025-01-01', to:'2025-12-31' });
    check('a malformed response is a reader failure, not a zero or no-activity report', r.status === 503 && !r.j.data);
    cashAll = [];
    r = await call({ company:'nextrade', report:'profit_loss', from:'2025-01-01', to:'2025-12-31' });
    check('a successful empty response identifies no visible rows in the source', r.status === 200 && r.j.segments[0].status === 'empty' && /no visible rows/.test(r.j.segments[0].evidence));
    cashAll = restoredCash;
    who = { isVerifiedSuperAdmin: false, profileId: 'p1' };
    tables.users = [{ id: 'p1', role: 'admin' }]; // staff without the payroll switch (an accountant now always sees payroll)
    tables.module_permissions = [{ module_name: 'tax_pack.view', has_access: true }, { module_name: 'tax_pack.company.nextrade', has_access: true }];
    tables.plaid_accounts = [{ plaid_account_id: 'private-test', name: 'Restricted cash account', is_private: true }];
    tables.bank_transactions = [{ account_id: 'private-test', direction: 'in', amount_abs: 98765, company_category: 'sales', date: '2026-07-10' }];
    r = await call({ company: 'nextrade', report: 'profit_loss', from: '2026-07-01', to: '2026-07-31' });
    check('private-only activity leaves the P&L source empty for the restricted accountant', r.status === 200 && r.j.data.net_minor === 0 && /no visible rows/.test(r.j.segments[0].evidence) && !/Restricted cash account|private-test|98765/.test(JSON.stringify(r.j)));
    tables.plaid_accounts.push({ plaid_account_id: 'visible', name: 'Private account alias 9876543210', mask: '1234' });
    tables.plaid_accounts.push({ plaid_account_id: 'sensitive', name: 'Test payroll wages', mask: '4567' });
    tables.bank_transactions.push({ account_id: 'sensitive', direction: 'out', amount_abs: 65, company_category: 'wages', date: '2026-07-12' });
    tables.bank_transactions.push({ account_id: 'visible', direction: 'out', amount_abs: 50, company_category: 'rent', date: '2026-07-09' });
    r = await call({ company: 'nextrade', report: 'readiness', from: '2026-07-01', to: '2026-07-31' });
    var coverage = r.j.data.items.filter(function (item) { return item.area === 'Statement coverage'; });
    check('readiness exposes just the permitted last four and visible month; no raw aliases, internal keys, or payroll detail', coverage.length === 1 && coverage[0].level === 'check' && /••1234.*2026-07/.test(coverage[0].text) && !/Restricted cash account|private-test|98765|Private account alias|Test payroll wages|4567/.test(JSON.stringify(r.j)), coverage);
    var statementItems = L.readiness({ company: 'ktc', year: '2026', today: '2027-01-01', segments: [{source:'clickbooks',from:'2026-11-01',to:'2026-12-31'}], reconciledMonths: ['2026-11','2026-12'] }).items.filter(function (item) { return item.area === 'Bank reconciliation'; });
    check('one statement per native month does not certify every account', statementItems.some(function (item) { return item.level === 'check' && /at least one recorded reconciliation/.test(item.text); }) && !statementItems.some(function (item) { return item.level === 'ok'; }));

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
    // CHANGED ON PURPOSE (accounting portal shell, 12 Dec 2026): /tax-pack is now a thin page that mounts the portal in
    // src/components/accounting-portal/, so "the page" here is the page plus the portal shell files (__tests__/helpers/accounting-portal-source.js).
    // Sources and Readiness now live in PortalReports.jsx, titleRows in portal-export.js; they are loaded from there.
    var PH = require('./helpers/accounting-portal-source');
    var tp = PH.portalSource(root);
    var pstubs = PH.browserStubs({ '../../lib/tax-pack-reports': L });
    var screen = { exports: Object.assign({}, PH.loadPortal(root, 'PortalReports.jsx', pstubs), PH.loadPortal(root, 'portal-export.js', pstubs)) };
    var sourceReport = (await call({ company: 'nextrade', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' })).j;
    var headerText = screen.exports.titleRows(sourceReport).flat().join('\n');
    var sourceHtml = require('react-dom/server').renderToStaticMarkup(require('react').createElement(screen.exports.Sources, { res: sourceReport }));
    var safeReadiness = (await call({ company:'nextrade', report:'readiness', from:'2026-07-01',to:'2026-07-31' })).j.data;
    var readyHtml = require('react-dom/server').renderToStaticMarkup(require('react').createElement(screen.exports.Readiness, { d:safeReadiness }));
    check('accountant view and exported statement checks show only permitted account/month labels', [readyHtml,L.exportRows('readiness',safeReadiness).flat().join(' ')].every(function(t){ return t.includes('••1234') && t.includes('2026-07') && !/9876543210|Restricted cash account|private-test|Test payroll wages/.test(t); }));
    check('screen and shared workbook/PDF header carry the same evidence for the loaded period', [sourceHtml.replace(/&amp;/g, '&'), headerText].every(function (text) {
      return text.includes('2025-01-01') && text.includes('2025-12-31') && text.includes(sourceReport.segments[0].evidence);
    }));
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

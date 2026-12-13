// v55.83-AHO — Max 13 Dec 2026: "I have to know what account it's from". Tax portal → Income & expenses → a category: every KTC Wave
// line shows the bank / card account of the same Wave transaction. Made-up names and numbers only (the repo is public).
var fs = require('fs');
var path = require('path');
require('../node_modules/sucrase/register');
var ROOT = path.join(__dirname, '..');
var pass = 0, failN = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { failN++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 600) : '')); } }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
var IE = require('../src/lib/portal-income-expenses.js');
console.log('1. the bank or card of each Wave transaction');
var period = [
  { wave_transaction_id: 'T1', account_name: 'Uncategorized Income', account_type: 'Income', other_accounts: 'FIXTURE CHECKING (101)', posted_date: '2025-10-06', month_start: '2025-10-01', source_row: 1, description: 'DEPOSIT', credit_minor: 100000, debit_minor: 0 },
  { wave_transaction_id: 'T1', account_name: 'FIXTURE CHECKING (101)', account_type: 'Cash and Bank', other_accounts: 'Uncategorized Income', posted_date: '2025-10-06', month_start: '2025-10-01', source_row: 2, description: 'DEPOSIT', credit_minor: 0, debit_minor: 100000 },
  { wave_transaction_id: 'T2', account_name: 'Uncategorized Income', account_type: 'Income', other_accounts: 'FIXTURE VISA (909)', posted_date: '2025-07-11', month_start: '2025-07-01', source_row: 3, description: 'CARD PMT', credit_minor: 1396, debit_minor: 0 },
  { wave_transaction_id: 'T2', account_name: 'FIXTURE VISA (909)', account_type: 'Credit Card', other_accounts: 'Uncategorized Income', posted_date: '2025-07-11', month_start: '2025-07-01', source_row: 4, description: 'CARD PMT', credit_minor: 0, debit_minor: 1396 },
  { wave_transaction_id: 'T3', account_name: 'Uncategorized Income', account_type: 'Income', other_accounts: 'Fixture Payroll Clearing', posted_date: '2025-12-31', month_start: '2025-12-01', source_row: 5, description: 'JOURNAL', credit_minor: 0, debit_minor: 500 },
  { wave_transaction_id: 'T3', account_name: 'Fixture Payroll Clearing', account_type: 'Money in Transit', other_accounts: 'Uncategorized Income', posted_date: '2025-12-31', month_start: '2025-12-01', source_row: 6, description: 'JOURNAL', credit_minor: 500, debit_minor: 0 },
  { wave_transaction_id: 'T4', account_name: 'Sales', account_type: 'Income', other_accounts: 'FIXTURE CHECKING (101); FIXTURE SAVINGS (202)', posted_date: '2025-05-01', month_start: '2025-05-01', source_row: 7, credit_minor: 300, debit_minor: 0 },
  { wave_transaction_id: 'T4', account_name: 'FIXTURE CHECKING (101)', account_type: 'Cash and Bank', posted_date: '2025-05-01', month_start: '2025-05-01', source_row: 8, credit_minor: 0, debit_minor: 100 },
  { wave_transaction_id: 'T4', account_name: 'FIXTURE SAVINGS (202)', account_type: 'Cash and Bank', posted_date: '2025-05-01', month_start: '2025-05-01', source_row: 9, credit_minor: 0, debit_minor: 200 },
  { wave_transaction_id: 'T4', account_name: 'FIXTURE CHECKING (101)', account_type: 'Cash and Bank', posted_date: '2025-05-01', month_start: '2025-05-01', source_row: 10, credit_minor: 0, debit_minor: 0 }];
var banks = IE.waveBanksByTxn(period);
check('only Cash and Bank / Credit Card rows count, by Wave transaction, each name once', JSON.stringify(banks) === JSON.stringify({ T1: ['FIXTURE CHECKING (101)'], T2: ['FIXTURE VISA (909)'], T4: ['FIXTURE CHECKING (101)', 'FIXTURE SAVINGS (202)'] }), banks);
var lines = IE.ieLinesFromWave(period.filter(function (l) { return l.account_name === 'Uncategorized Income'; }), banks);
check('a deposit line says its bank account', lines[0].bank === 'FIXTURE CHECKING (101)' && lines[0].other_side === '', lines[0]);
check('a card line says its card', lines[1].bank === 'FIXTURE VISA (909)', lines[1]);
check('a journal entry with no bank or card: no bank, and Wave’s other side instead', lines[2].bank === '' && lines[2].other_side === 'Fixture Payroll Clearing', lines[2]);
check('a transaction with two banks names both', IE.ieLinesFromWave([period[6]], banks)[0].bank === 'FIXTURE CHECKING (101) + FIXTURE SAVINGS (202)');
check('without the period’s banks (old callers): no bank guessed, Wave’s other side shown', IE.ieLinesFromWave([period[0]])[0].bank === '' && IE.ieLinesFromWave([period[0]])[0].other_side === 'FIXTURE CHECKING (101)');
check('nothing else on the line changes (move, document, amounts)', lines[0].move && lines[0].move.book === 'wave_ktc' && lines[0].credit_minor === 100000 && lines[0].source === 'wave_ktc');
console.log('2. the server passes the period’s banks everywhere a KTC Wave line is listed');
var RT = read('src/app/api/accounting/tax-pack/route.js');
check('imported', /ieLinesFromWave, waveBanksByTxn, ieLinesFromCash/.test(RT));
check('every ieLinesFromWave call in the route passes the banks', (RT.match(/ieLinesFromWave\(/g) || []).length === 3 && (RT.match(/waveBanksByTxn\((x\.rows|b\.mv\.raw\.wave_ktc)\)\)/g) || []).length === 3);
console.log('3. the screen');
var UI = read('src/components/accounting-portal/PortalIncomeExpenses.jsx');
check('its own column: Bank / card account, then Ref', /<th style=\{head\}>Bank \/ card account<\/th><th style=\{head\}>Ref<\/th>/.test(UI) && UI.indexOf('Ref · bank') < 0);
check('the cell shows the account, else “no bank · other side: …”', /data-bank-cell="1"/.test(UI) && /no bank · other side: \{l\.other_side\}/.test(UI));
check('the Find box searches it', /x\.l\.bank, x\.l\.other_side, x\.l\.date/.test(UI) && /bank or card, date\)…/.test(UI));
check('Excel has it in its own column', /'Reference', 'Bank \/ card account', 'Book'/.test(UI) && /l\.bank \|\| \(l\.other_side \? 'no bank · other side: '/.test(UI));
check('the full-width rows span the 10 columns', (UI.match(/colSpan=\{10\}/g) || []).length === 3 && !/colSpan=\{9\}/.test(UI));
console.log('');
console.log(failN ? 'FAILED: ' + failN + ' of ' + (pass + failN) : 'ALL ' + pass + ' PASSED');
if (failN) { process.exitCode = 1; }

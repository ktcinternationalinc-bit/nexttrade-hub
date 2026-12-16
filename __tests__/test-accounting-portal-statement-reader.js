// Accounting portal Build 1 — the statement reader on made-up statement LAYOUTS of the big US banks and a credit card.
// Every name, number and amount here is invented. Proves: each layout gives the right period, last 4, opening, closing and signed
// lines that add up; several accounts in one PDF are split; logos, routing words and long digit runs never cause a refusal; an
// unknown layout falls back to "type the closing and tick by hand"; the full account number never leaves the reader.
const assert = require('node:assert/strict');
require('../node_modules/sucrase/register');
const { readStatement, accountForLastFour, parseMoney, findPeriod } = require('../src/lib/statement-reader');
const { readUsStatementText } = require('../src/lib/us-bank-statement-pdf');

let checks = 0;
function ok(cond, label) { assert.ok(cond, label); checks++; console.log('  ✓ ' + label); }
const READER = require('../src/lib/statement-reader');
function bare(lines) { return lines.map(function (l) { return { date: l.date, amount: l.amount }; }); }

// lines → one pdf.js page: [[text, x], ...] per line, top to bottom (y goes DOWN the page, as pdf.js reports it)
function page(lines, top) {
  var y = top || 780; var items = [];
  lines.forEach(function (l) {
    if (l === null) { y -= 14; return; }
    (Array.isArray(l) ? l : [[l, 40]]).forEach(function (cell) { items.push({ str: cell[0], x: cell[1], y: y, w: cell[0].length * 5 }); });
    y -= 14;
  });
  return items;
}
// a figure right-aligned at an edge
function R(text, edge) { return [text, edge - text.length * 5]; }
function one(read) { assert.equal(read.accounts.length, 1, 'one account expected, got ' + read.accounts.length); return read.accounts[0]; }
function sum(lines) { return lines.reduce(function (a, l) { return a + l.amount; }, 0); }

console.log('money and dates');
ok(parseMoney('$1,234.56').cents === 123456 && parseMoney('(12.00)').neg && parseMoney('250.00-').neg && parseMoney('9.00 CR').cr, 'figures with $, brackets, trailing minus and CR');
ok(parseMoney('2025') === null && parseMoney('1001') === null && parseMoney('123456789') === null, 'a year, a cheque number or an account number is never money');
ok(JSON.stringify(findPeriod(['Statement period: Jan 01 2025-Jan 31 2025'])) === JSON.stringify({ from: '2025-01-01', to: '2025-01-31' }), 'TD-style period');
ok(JSON.stringify(findPeriod(['December 15 - January 14, 2026'])) === JSON.stringify({ from: '2025-12-15', to: '2026-01-14' }), 'a period across the new year (by end date)');

const reversedCheck = one(readStatement([page([
  'JPMorgan Chase Bank', 'January 1, 2025 through January 31, 2025',
  'Beginning Balance $300.00', 'Ending Balance $300.00',
  'DEPOSITS AND ADDITIONS', '01/15 Reversal 42.12',
  'CHECKS PAID', [['CHECK NO.', 32], ['DESCRIPTION', 110], ['DATE PAID', 427], ['AMOUNT', 490]],
  [['1234', 32], ['Company payment Ref 123456789', 110], ['01/13', 427], ['$42.12', 490]],
  'Total Checks Paid $42.12', 'FEES', '2345 Unrelated reference 01/13 42.12'
])]));
assert.deepEqual(bare(reversedCheck.lines), [{ date: '2025-01-15', amount: 4212 }, { date: '2025-01-13', amount: -4212 }]);
ok(reversedCheck.checked && !reversedCheck.unread && /Company payment/.test(reversedCheck.lines[1].text) &&
  !reversedCheck.lines[1].text.includes('123456789'), 'Checks Paid reads a trailing date, preserves masked text and keeps both sides of a reversal');

console.log('Chase checking (sections; the cheque row starts with its number)');
const chase = readStatement([page([
  [['JPMorgan Chase Bank, N.A.', 40], ['Routing number 000000000', 300]],
  'January 1, 2025 through January 31, 2025',
  [['Account Number:', 300], ['000000999911112222', 380]],
  'CHECKING SUMMARY',
  [['Beginning Balance', 40], R('$1,000.00', 500)],
  [['Deposits and Additions', 40], R('500.00', 500)],
  [['Ending Balance', 40], R('$1,200.00', 500)],
  'DEPOSITS AND ADDITIONS',
  [['DATE', 40], ['DESCRIPTION', 90], ['AMOUNT', 460]],
  [['01/03', 40], ['Customer deposit ref 77777777777', 90], R('$500.00', 500)],
  [['Total Deposits and Additions', 40], R('$500.00', 500)],
  'CHECKS PAID',
  [['CHECK NO.', 40], ['DESCRIPTION', 90], ['DATE PAID', 300], ['AMOUNT', 460]],
  [['1001', 40], ['^', 70], ['01/09', 300], R('$200.00', 500)],
  'ELECTRONIC WITHDRAWALS',
  [['01/15', 40], ['Online payment to vendor', 90], R('100.00', 500)],
  'DAILY ENDING BALANCE',
  [['01/03', 40], R('$1,500.00', 200)],
  [['01/09', 40], R('1,300.00', 200)],
])]);
let a = one(chase);
ok(chase.bank === 'chase' && a.lastFour === '2222' && a.periodFrom === '2025-01-01' && a.periodTo === '2025-01-31', 'Chase: bank, last 4, period');
ok(a.opening === 100000 && a.closing === 120000 && a.lines.length === 3 && a.checked, 'Chase: opening, closing, three lines that add up');
ok(JSON.stringify(bare(a.lines)) === JSON.stringify([{ date: '2025-01-03', amount: 50000 }, { date: '2025-01-09', amount: -20000 }, { date: '2025-01-15', amount: -10000 }]), 'Chase: dates and signs');
ok(!JSON.stringify(chase).includes('9999111122'), 'the full account number never leaves the reader');

// v55.83-AHG — lines also carry their words (for the comparison screen, kept in the browser); the figures are compared without them
ok(a.lines[2].text === 'Online payment to vendor', 'AHG: a line keeps its words (date and figures left out)');
ok(JSON.stringify(READER.lineWordsOff(chase.accounts[0]).lines) === JSON.stringify(bare(a.lines)), 'AHG: lineWordsOff takes the words off before anything is sent to the Hub');

console.log('Wells Fargo (Deposits/Credits and Withdrawals/Debits columns)');
const wells = readStatement([page([
  'Wells Fargo Business Choice Checking',
  'January 31, 2025  Page 1 of 1',
  [['Account number:', 40], ['5555000044', 130]],
  'Statement period activity summary',
  [['Beginning balance on 1/1', 40], R('$2,000.00', 300)],
  [['Deposits/Credits', 40], R('300.00', 300)],
  [['Withdrawals/Debits', 40], R('- 150.00', 300)],
  [['Ending balance on 1/31', 40], R('$2,150.00', 300)],
  'Transaction history',
  [['Date', 40], ['Number', 80], ['Description', 130], ['Deposits/Credits', 330], ['Withdrawals/Debits', 420], ['Ending daily balance', 520]],
  [['1/5', 40], ['Deposit from customer', 130], R('300.00', 410), R('2,300.00', 620)],
  [['1/12', 40], ['1002', 80], ['Check', 130], R('150.00', 510), R('2,150.00', 620)],
  [['Ending balance on 1/31', 40], R('2,150.00', 620)],
  [['Totals', 40], R('$300.00', 410), R('$150.00', 510)],
])]);
a = one(wells);
ok(wells.bank === 'wells' && a.lastFour === '0044' && a.periodFrom === '2025-01-01' && a.periodTo === '2025-01-31', 'Wells Fargo: bank, last 4, period from "balance on 1/1 … 1/31"');
ok(a.opening === 200000 && a.closing === 215000 && a.checked && JSON.stringify(bare(a.lines)) === JSON.stringify([{ date: '2025-01-05', amount: 30000 }, { date: '2025-01-12', amount: -15000 }]), 'Wells Fargo: the column decides in or out');

console.log('PNC (balance labels on one line, figures on the next)');
const pnc = readStatement([page([
  'PNC Bank',
  'Business Checking Statement',
  'For the period 01/01/2025 to 01/31/2025',
  'Primary account number: 12-3456-0055',
  'Balance Summary',
  [['Beginning balance', 40], ['Deposits and other additions', 150], ['Checks and other deductions', 300], ['Ending balance', 450]],
  [['5,000.00', 40], ['800.00', 150], ['300.00', 300], ['5,500.00', 450]],
  'Activity Detail',
  'Deposits and Other Additions',
  [['Date posted', 40], ['Amount', 120], ['Transaction description', 200]],
  [['01/06', 40], ['800.00', 120], ['Deposit', 200]],
  'Checks and Other Deductions',
  [['Date posted', 40], ['Amount', 120], ['Transaction description', 200]],
  [['01/20', 40], ['300.00', 120], ['ACH debit vendor', 200]],
  'Daily Balance Detail',
  [['01/06', 40], ['5,800.00', 120]],
])]);
a = one(pnc);
ok(pnc.bank === 'pnc' && a.lastFour === '0055' && a.opening === 500000 && a.closing === 550000 && a.checked, 'PNC: summary row read by position; lines add up');
ok(sum(a.lines) === 50000 && a.lines.length === 2, 'PNC: daily balances are not counted as lines');

console.log('Bank of America (signed amounts inside sections)');
const boa = readStatement([page([
  'Bank of America, N.A.',
  'Your Business Fundamentals Banking',
  'for January 1, 2025 to January 31, 2025',
  'Account number: 1111 2222 0066',
  'Account summary',
  [['Beginning balance on January 1, 2025', 40], R('$10,000.00', 500)],
  [['Deposits and other credits', 40], R('2,000.00', 500)],
  [['Withdrawals and other debits', 40], R('-1,500.00', 500)],
  [['Ending balance on January 31, 2025', 40], R('$9,975.00', 500)],
  'Deposits and other credits',
  [['Date', 40], ['Description', 100], ['Amount', 460]],
  [['01/10/25', 40], ['Customer wire', 100], R('2,000.00', 500)],
  [['Total deposits and other credits', 40], R('$2,000.00', 500)],
  'Withdrawals and other debits',
  [['Date', 40], ['Description', 100], ['Amount', 460]],
  [['01/15/25', 40], ['Service bureau', 100], R('-1,500.00', 500)],
  'Checks',
  [['Date', 40], ['Check #', 100], ['Amount', 460]],
  [['01/20/25', 40], ['3001', 100], R('-500.00', 500)],
  'Service fees',
  [['01/31/25', 40], ['Monthly fee', 100], R('-25.00', 500)],
  'Daily ledger balances',
  [['01/10', 40], R('12,000.00', 200)],
])]);
a = one(boa);
ok(boa.bank === 'boa' && a.lastFour === '0066' && a.periodTo === '2025-01-31' && a.opening === 1000000 && a.closing === 997500, 'Bank of America: summary');
ok(a.checked && a.lines.length === 4 && sum(a.lines) === -2500, 'Bank of America: four lines add up');

console.log('TD Bank');
const td = readStatement([page([
  'TD Bank, N.A.',
  'STATEMENT OF ACCOUNT',
  'Statement Period: Jan 01 2025-Jan 31 2025',
  'Account # 432-0000077',
  'ACCOUNT SUMMARY',
  [['Beginning Balance', 40], R('3,000.00', 300)],
  [['Electronic Deposits', 40], R('400.00', 300)],
  [['Ending Balance', 40], R('3,250.00', 300)],
  'DAILY ACCOUNT ACTIVITY',
  'Electronic Deposits',
  [['POSTING DATE', 40], ['DESCRIPTION', 120], ['AMOUNT', 460]],
  [['01/07', 40], ['CCD DEPOSIT, CUSTOMER', 120], R('400.00', 500)],
  [['Subtotal:', 40], R('400.00', 500)],
  'Electronic Payments',
  [['POSTING DATE', 40], ['DESCRIPTION', 120], ['AMOUNT', 460]],
  [['01/22', 40], ['ACH DEBIT, UTILITY', 120], R('150.00', 500)],
  [['Subtotal:', 40], R('150.00', 500)],
  'DAILY BALANCE SUMMARY',
  [['01/07', 40], R('3,400.00', 300)],
])]);
a = one(td);
ok(td.bank === 'td' && a.lastFour === '0077' && a.periodFrom === '2025-01-01' && a.checked && sum(a.lines) === 25000, 'TD Bank: sections read and checked');

console.log('U.S. Bank (trailing minus, "Jan 6" dates, "$" apart from the figure)');
const usb = readStatement([page([
  'U.S. Bank National Association',
  'Business Statement',
  'Statement Period: Jan 1, 2025 through Jan 31, 2025',
  'Account Number: 1 234 5678 0088',
  [['Beginning Balance on Jan 1', 40], ['$', 380], R('4,000.00', 450)],
  [['Customer Deposits', 40], ['+', 380], R('600.00', 450)],
  [['Other Withdrawals', 40], ['-', 380], R('250.00', 450)],
  [['Ending Balance on Jan 31, 2025', 40], ['$', 380], R('4,350.00', 450)],
  'Customer Deposits',
  [['Date', 40], ['Ref Number', 120], ['Amount', 420]],
  [['Jan', 40], ['6', 60], ['8812345', 120], R('600.00', 450)],
  [['Total Customer Deposits', 40], ['$', 380], R('600.00', 450)],
  'Other Withdrawals',
  [['Date', 40], ['Description of Transaction', 120], ['Amount', 420]],
  [['Jan', 40], ['20', 60], ['Electronic Withdrawal To Vendor', 120], R('250.00-', 455)],
  'Balance Summary',
])]);
a = one(usb);
ok(usb.bank === 'usbank' && a.lastFour === '0088' && a.opening === 400000 && a.closing === 435000, 'U.S. Bank: summary with a loose "$"');
ok(a.checked && JSON.stringify(bare(a.lines)) === JSON.stringify([{ date: '2025-01-06', amount: 60000 }, { date: '2025-01-20', amount: -25000 }]), 'U.S. Bank: lines and signs');

console.log('Credit card (payments are money in, purchases money out; New balance)');
const card = readStatement([page([
  'Chase Ink Business card',
  'Opening/Closing Date 01/04/25 - 02/03/25',
  'Account Number: XXXX XXXX XXXX 0099',
  'ACCOUNT SUMMARY',
  [['Previous Balance', 40], R('$1,200.00', 300)],
  [['Payment, Credits', 40], R('-$1,200.00', 300)],
  [['Purchases', 40], R('+$850.50', 300)],
  [['New Balance', 40], R('$850.50', 300)],
  [['Payment Due Date', 40], ['03/01/25', 260]],
  [['Minimum Payment Due', 40], R('$40.00', 300)],
  [['Credit Limit', 40], R('$10,000.00', 300)],
  'ACCOUNT ACTIVITY',
  [['Date of Transaction', 40], ['Merchant Name or Transaction Description', 120], ['$ Amount', 460]],
  'PAYMENTS AND OTHER CREDITS',
  [['01/15', 40], ['Payment Thank You', 120], R('-1,200.00', 500)],
  'PURCHASE',
  [['01/10', 40], ['OFFICE SUPPLY STORE', 120], R('350.50', 500)],
  [['01/20', 40], ['SHIPPING SERVICE', 120], R('500.00', 500)],
])]);
a = one(card);
ok(a.kind === 'card' && a.lastFour === '0099' && a.periodFrom === '2025-01-04' && a.periodTo === '2025-02-03', 'card: kind, last 4, period');
ok(a.opening === 120000 && a.closing === 85050 && a.checked, 'card: previous + charges − payments = new balance');
ok(JSON.stringify(bare(a.lines)) === JSON.stringify([{ date: '2025-01-15', amount: 120000 }, { date: '2025-01-10', amount: -35050 }, { date: '2025-01-20', amount: -50000 }]), 'card: payment in, purchases out');
const cardNoSections = readStatement([page([
  'Some Card Services', 'Statement closing date 01/31/2025', 'Billing period 01/01/2025 - 01/31/2025', 'Account ending in 0123',
  [['Previous Balance', 40], R('100.00', 300)], [['New Balance', 40], R('130.00', 300)], [['Minimum Payment Due', 40], R('25.00', 300)],
  'Transactions',
  [['01/05', 40], ['Coffee shop', 120], R('40.00', 500)],
  [['01/09', 40], ['Refund', 120], R('-10.00', 500)],
])]);
a = one(cardNoSections);
ok(a.kind === 'card' && a.lastFour === '0123' && a.checked && sum(a.lines) === -3000, 'a card without section titles: a minus means a payment or refund');

console.log('two accounts in one PDF');
const two = readStatement([page([
  'JPMorgan Chase Bank',
  'January 1, 2025 through January 31, 2025',
  'Account Number: 000000555500001111',
  [['Beginning Balance', 40], R('$100.00', 500)],
  [['Ending Balance', 40], R('$150.00', 500)],
  'DEPOSITS AND ADDITIONS',
  [['01/05', 40], ['Deposit', 90], R('50.00', 500)],
]), page([
  'Account Number: 000000555500002222',
  [['Beginning Balance', 40], R('$500.00', 500)],
  [['Ending Balance', 40], R('$400.00', 500)],
  'ELECTRONIC WITHDRAWALS',
  [['01/07', 40], ['Transfer to account 000000555500001111', 90], R('100.00', 500)],
])]);
ok(two.accounts.length === 2 && two.accounts.every(function (x) { return x.checked; }), 'both accounts read and checked');
ok(accountForLastFour(two, '2222').closing === 40000 && accountForLastFour(two, '1111').closing === 15000 && accountForLastFour(two, '9999') === null, 'the right one is picked by last 4');
ok(two.warnings.some(function (w) { return /2 accounts/.test(w); }), 'the screen is told there are two accounts');

console.log('the labelled Date / Description / Credits / Debits / Balance table (existing reader, proved row by row)');
function word(str, x, y) { return { str: str, x: x, y: y, w: str.length * 5 }; }
function right(str, edge, y) { return word(str, edge - str.length * 5, y); }
const usPages = [[
  word('BUSINESS CHECKING 1234560011', 50, 450), word('Statement period 06/01/2026 - 06/30/2026', 300, 470),
  word('Posting Date', 50, 400), word('Transaction Description', 115, 400), right('Other Credits (+)', 439, 400), right('Other Debits (-)', 598, 400), right('Balance', 749, 400),
  word('06/01/2026', 50, 380), word('Beginning Balance', 115, 380), right('$100.00', 749, 380),
  word('06/03/2026', 50, 365), word('Incoming transfer', 115, 365), right('$25.10', 439, 365), right('125.10', 749, 365),
  word('06/25/2026', 50, 350), word('Another debit', 115, 350), right('25.10', 598, 350), right('100.00', 749, 350),
  word('Ending Balance:', 50, 330), right('$100.00', 749, 330),
]];
ok(!readUsStatementText(usPages, true).error, '(the existing reader accepts this layout)');
a = one(readStatement(usPages));
ok(a.layout === 'columns' && a.lastFour === '0011' && a.opening === 10000 && a.closing === 10000 && a.checked && a.lines.length === 2 && a.periodTo === '2026-06-30', 'read by the existing proved reader first');

console.log('never refuses a real PDF; falls back to typing');
const logos = readStatement([[], page([
  [['FIRST TEST BANK', 40], ['ABA routing 000000000 · wire routing 000000000', 250]],
  'Statement period 03/01/2025 - 03/31/2025',
  'Checking account number 1234567890123456',
  [['Beginning balance', 40], R('50.00', 400)],
  [['Ending balance', 40], R('75.00', 400)],
  'Our own unusual layout 12345678901234567890',
  [['03/04', 40], ['something', 100], R('25.00', 400)],
])]);
a = one(logos);
ok(a.lastFour === '3456' && a.periodTo === '2025-03-31' && a.opening === 5000 && a.closing === 7500, 'an unknown layout with logos, routing words and long numbers still gives period, last 4 and balances');
ok(a.checked === false && logos.warnings.length === 1, 'lines it cannot place are not guessed; the screen says to tick by hand');
const blank = readStatement([[], []]);
ok(blank.accounts.length === 0 && /scanned/.test(blank.warnings[0]), 'a scanned picture (no words): type the closing and tick by hand');
let threw = false; try { readStatement(null); readStatement([[{ str: null, x: NaN, y: 1 }]]); readStatement('x'); } catch (e) { threw = true; }
ok(!threw, 'bad input never throws');

console.log('\n✅ statement reader: ' + checks + ' checks passed');

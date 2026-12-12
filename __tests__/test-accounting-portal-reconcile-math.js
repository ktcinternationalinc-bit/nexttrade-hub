// Accounting portal Build 1 — the reconcile sum, the auto-tick, the masks and the report (pure functions; made-up figures only).
const assert = require('node:assert/strict');
require('../node_modules/sucrase/register');
const R = require('../src/lib/statement-reconcile');
const REP = require('../src/lib/statement-report');

let checks = 0;
function ok(cond, label) { assert.ok(cond, label); checks++; console.log('  ✓ ' + label); }

console.log('the sum');
let s = R.reconcileSum('bank', 10000, 52000, [{ amount: 100000 }, { amount: -58000 }, { amount: null }]);
ok(s.cleared_in === 100000 && s.cleared_out === 58000 && s.book === 52000 && s.difference === 0 && s.cleared_count === 2, 'bank: opening + in − out = closing; a line with no amount is not counted');
s = R.reconcileSum('card', 120000, 85050, [{ amount: 120000 }, { amount: -35050 }, { amount: -50000 }]);
ok(s.book === 85050 && s.difference === 0, 'card: owed + charges − payments = new balance');
s = R.reconcileSum('bank', null, 500, [{ amount: 5 }]);
ok(s.book === null && s.difference === null, 'no opening → no difference (never a guess)');
ok(R.reconcileSum('bank', 0, 1, []).difference === 1, 'the difference is closing − cleared balance');

console.log('auto-tick: same amount, date within 3 days, one to one, closest first');
const hub = [{ id: 'a', date: '2025-01-05', amount: -2000 }, { id: 'b', date: '2025-01-06', amount: -2000 }, { id: 'c', date: '2025-01-20', amount: 5000 }, { id: 'd', date: '2025-01-25', amount: 777 }];
const read = [{ date: '2025-01-06', amount: -2000 }, { date: '2025-01-04', amount: -2000 }, { date: '2025-01-21', amount: 5000 }, { date: '2025-01-30', amount: 777 }, { date: '2025-01-06', amount: -2000 }];
const m = R.autoMatch(read, hub);
ok(JSON.stringify(m) === JSON.stringify([{ read: 0, id: 'b' }, { read: 1, id: 'a' }, { read: 2, id: 'c' }]), 'two equal amounts pair by the nearest date; 5 days apart is not a match; a third equal PDF line finds nothing');
ok(new Set(m.map(function (x) { return x.id; })).size === m.length, 'never two PDF lines on one Hub line');
ok(R.autoMatch([{ date: 'x', amount: 1 }], [{ id: 'a', date: '2025-01-01', amount: 1 }]).length === 0 && R.autoMatch(null, null).length === 0, 'bad dates and empty lists are safe');

console.log('masks, amounts');
ok(R.maskDigits('ACH 000123456 ref 12-3456-7890 cheque 1001 Jan 05 2025') === 'ACH ••3456 ref ••7890 cheque 1001 Jan 05 2025', 'runs of 5+ digits keep their last 4; short numbers and dates stay');
ok(R.lastFourLabel('1234') === '••1234' && R.lastFourLabel('123456') === '••??', 'last-4 label');
ok(R.centsText(123456) === '1,234.56' && R.centsText(-5) === '−0.05' && R.centsText(null) === '—', 'cents → text');
ok(R.parseCents('1,234.56') === 123456 && R.parseCents('-12') === -1200 && R.parseCents('(12.50)') === -1250 && R.parseCents('$5.5') === 550 && R.parseCents('12.345') === null && R.parseCents('abc') === null && R.parseCents('') === null, 'typed amounts → cents');

console.log('the report');
const sum = R.reconcileSum('bank', 10000, 52000, [{ amount: 100000 }, { amount: -58000 }]);
const fig = R.reportFigures('bank', sum, { in: 0, out: 2500 });
ok(fig.cleared_balance === 52000 && fig.difference === 0 && fig.adjusted_book === 49500, 'bank: adjusted book = cleared balance + outstanding in − outstanding out');
ok(R.reportFigures('card', R.reconcileSum('card', 100, 100, []), { in: 30, out: 70 }).adjusted_book === 140, 'card: + outstanding charges − outstanding payments');
const d = {
  company_name: 'KTC', account: { kind: 'bank', last_four: '0101', bank_name: 'First Test Bank' },
  statement: { period_from: '2025-01-01', period_to: '2025-01-31', status: 'reconciled', effective: 'reconciled', reconciled_by_name: 'Outside <Accountant>', reconciled_at: '2025-02-02T10:00:00Z', opening_source: 'carried' },
  sum: sum, report: fig, payroll_hidden_count: 1,
  lines: [
    { id: '1', date: '2025-01-03', text: 'Customer deposit ref ••9012', amount: 100000, cleared: 'auto', cleared_amount: 100000 },
    { id: '2', date: '2025-01-15', text: 'Payroll (hidden)', amount: null, cleared: 'manual', cleared_amount: null, payroll_hidden: true },
    { id: '3', date: '2025-01-20', text: 'Wire out', amount: -2500, cleared: null },
    { id: '4', date: '2025-01-21', text: 'Pending', amount: -700, pending: true },
    { id: '5', date: '2025-02-02', text: 'After the period', amount: -100 },
  ],
  missing_lines: [],
};
const parts = REP.reportLines(d);
ok(parts.cleared.length === 2 && parts.outstanding.length === 1 && parts.outstanding[0].amount === -2500, 'cleared and outstanding (pending and after-the-end lines left out)');
const rows = REP.reportSummaryRows(d).map(function (r) { return r.join(' | '); }).join('\n');
ok(/Statement closing balance \| 520\.00/.test(rows) && /Difference .* \| 0\.00/.test(rows) && /Adjusted book balance \| 495\.00/.test(rows) && /••0101/.test(rows), 'summary rows: closing, difference, adjusted book, last 4 only');
ok(/Payroll lines hidden from this report: 1/.test(rows) && REP.reportLineRows(parts.cleared)[2][2] === 'hidden', 'a hidden payroll line stays hidden in the report, and the report says so');
const html = REP.printHtml(d);
ok(/window\.print\(\)/.test(html) && /Outside &lt;Accountant&gt;/.test(html) && !/<Accountant>/.test(html) && /background:#fff/.test(html), 'print view: paper styles, prints itself, text escaped');

console.log('\n✅ reconcile math + report: ' + checks + ' checks passed');

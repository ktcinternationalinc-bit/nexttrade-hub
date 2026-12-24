// Synthetic PDF.js word positions only. No files, network, or posting.
const assert = require('node:assert/strict');
require('../node_modules/sucrase/register');
const { readStatement } = require('../src/lib/statement-reader');
const { readTransactionStatement } = require('../src/lib/transaction-statement-reader');
const { assignBatchAccount, multiStates } = require('../src/lib/statement-multi');
const { autoReconcilePlan } = require('../src/lib/statement-reconcile');

const page = lines => lines.flatMap((s, i) => s.split('|').map((str, j) =>
  ({ str, x: 20 + j * 125, y: 730 - i * 15, w: str.length * 4 })));
const heading = ['PNC Bank', 'Business Checking', 'Primary account number: XXXX-4567', 'Page 1 of 2'];
const summary = ['Balance Summary', 'Beginning|Deposits and|Checks and other|Ending',
  'balance|other additions|deductions|balance'];
const active = [...heading, 'For the period 02/01/2025 to 02/28/2025', ...summary, '0.00|25.00|7.00|18.00'];
const details = ['Page 2 of 2', 'Total|1|25.00|Total|1|7.00', 'Activity Detail',
  'Deposits and Other Additions', '02/04|25.00|Deposit', 'Checks and Other Deductions', '02/10|7.00|Payment'];
const quiet = [...heading, 'For the period 03/01/2025 to 04/01/2025', ...summary, '18.00|0.00|0.00|18.00'];
const zeros = ['Page 2 of 2', 'Total|0|0.00|Total|0|0.00'];
const target = { last_four: '4567', company: 'example', account_key: 'example' };
function read(first, second) {
  const pages = [page(first), page(second)];
  const item = assignBatchAccount(readStatement(pages), [target], target);
  return { item, tx: readTransactionStatement(pages) };
}

const a = read(active, details);
const q = read(quiet, zeros);
assert.deepEqual(multiStates([a.item, q.item]), ['ready', 'ready']);
for (const [{ item, tx }, from, to, opening, closing] of [
  [a, '2025-02-01', '2025-02-28', 0, 1800],
  [q, '2025-03-01', '2025-04-01', 1800, 1800],
]) {
  assert.equal(item.checked, true);
  assert.deepEqual([item.from, item.to, item.seg.opening, item.closing], [from, to, opening, closing]);
  assert.deepEqual([tx.periodFrom, tx.periodTo, tx.openingMinor, tx.closingMinor], [from, to, opening, closing]);
}
assert.deepEqual(a.item.seg.lines.map(l => l.amount), [2500, -700]);
assert.equal(a.tx.rows.length, 2);
assert.equal(q.tx.noActivity, true);
assert.deepEqual(q.tx.rows, []);
const unapproved = autoReconcilePlan(q.item.seg, {
  first_statement: true, account: { kind: 'bank', last_four: '4567' }, sum: { opening: 1800 }, lines: [],
  statement: { status: 'open', period_from: q.item.from, period_to: q.item.to, closing_minor: 1800 }
});
assert.equal(unapproved.ok, false);
assert.match(unapproved.reasons.join(' '), /approved by a second person/);

const bad = [
  [quiet, [...zeros, 'Daily Balance', '03/05|Withdrawal|4.00']],
  [quiet, [...zeros, 'Daily Balance', '03/05/2025|$4.00|Payment']],
  [quiet, [zeros[0]]],
  [quiet, [...zeros, zeros[1]]],
  [quiet, [zeros[0], 'Total|1|0.00|Total|0|0.00']],
  [quiet.slice(0, -1).concat('18.00|1.00|1.00|18.00'), zeros],
  [quiet.slice(0, -1).concat('18.00|0.00|0.00|18.01'), zeros],
  [quiet, zeros.slice(1)],
  [quiet, ['Page 1 of 2', zeros[1]]],
  [[...quiet, 'Page 2 of 2'], zeros.slice(1)],
  [quiet, ['Page 2 of 2 Page 2 of 2', zeros[1]]],
  [quiet, [...zeros, 'Balance Summary']],
  [active, details.slice(1)],
  [active, details.filter(s => !s.startsWith('Total'))],
  [active, details.map(s => s.replace('Total|1|25.00', 'Total|2|25.00'))],
  [active, details.map(s => s.replace('Total|1|7.00', 'Total|1|6.00'))],
  [active, details.map(s => s.replace('02/04', '03/04/2025'))],
  [active.slice(0, -1).concat('0.00|26.00|8.00|18.00'), details],
  [active.concat('Ending balance|12.00'), details],
];
for (const [i, pair] of bad.entries()) {
  const { item, tx } = read(...pair);
  assert.equal(item.checked, false, 'unchecked case ' + i);
  assert.equal(item.closing, null, 'unverified closing case ' + i);
  assert.ok(tx.error && !tx.noActivity && !tx.rows.length, 'blocked import case ' + i);
}
assert.equal(read(active.filter(s => !s.startsWith('Page')), details.slice(1)).item.checked, false);

// Two independently posted checks can share a PDF baseline. The star is a
// sequence-gap footnote. Preserve both debits and keep the returned item separate.
const checkSummary = [...heading, 'For the period 02/28/2026 to 03/31/2026', ...summary, '100.00|43.00|65.00|78.00'];
const checkPage = ['Page 2 of 2', 'Total|2|43.00|Total|4|65.00', 'Activity Detail',
  'Deposits and Other Additions', '03/19|40.00|Reverse Check 0000000101', '03/30|3.00|Deposit',
  'Checks and Other Deductions', 'Checks and Substitute Checks * Gap in check sequence',
  'Date Check Amount Reference|Date Check Amount Reference|Date Check Amount Reference',
  'posted number number|posted number number|posted number number',
  '03/24|102|10.00|123451002', '03/18|101|40.00|123451001|03/31|104 *|14.00|123451004',
  'Service Charges and Fees', '03/19|1.00|Returned Item Fee (nsf)'];
const multi = read(checkSummary, checkPage);
assert.equal(multi.item.checked, true);
assert.deepEqual(multi.tx.rows.map(r => [r.date, r.direction, r.amount_abs]), [
  ['2026-03-19','in',40], ['2026-03-30','in',3], ['2026-03-24','out',10],
  ['2026-03-18','out',40], ['2026-03-31','out',14], ['2026-03-19','out',1]
]);
assert.match(multi.tx.rows[3].name, /^101 .*1001$/);
assert.match(multi.tx.rows[4].name, /^104 \* .*1004$/);
assert.ok(!multi.tx.rows[3].name.includes('104') && !multi.tx.rows[4].name.includes('12345'));
for (const changed of ['03/31|104|14.00', '04/02|104 *|14.00|123451004', '03/31|104 *|15.00|123451004']) {
  const broken = read(checkSummary, checkPage.map(s => s.replace('03/31|104 *|14.00|123451004', changed)));
  assert.equal(broken.item.checked, false);
  assert.ok(broken.tx.error && !broken.tx.rows.length);
}
console.log('PNC statement checks passed for balance summaries, periods, activity, approval and ' + bad.length + ' rejected cases.');

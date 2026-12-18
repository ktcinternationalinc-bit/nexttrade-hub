// Synthetic bank and bill data only. Run with node scripts/test-rtm-paid-year.js.
const assert = require('node:assert/strict');
require('sucrase/register');
const { rtmProviderPays, rtmPaysAfterBills } = require('../src/lib/rtm-provider-pays');
const { buildPaidThroughBlocks, rtmFeeResidual } = require('../src/lib/paid-through-blocks');
const { partyFundsBreakdown } = require('../src/lib/party-funds');
const { partyFundsRows } = require('../src/lib/pnl-expenses');
const { ktcRtmFromWave, pnlRowsFromWave, mergePnl, internalBlock, internalParts } = require('../src/lib/tax-pack-reports');

const party = 'RTM Capital';
const parties = [{ name: party, kind: 'service_provider' }];
const bill = { id: 'b', paid_via: party, category: 'trucking', bill_date: '2025-12-15',
  total_amount: 10000, record_status: 'active', validation_status: 'validated' };
const payment = { id: 'p', bill_id: bill.id, paid_date: '2026-06-01', amount: 10000,
  method: 'historical_reconciliation', bank_transaction_id: 'send', party_opening_id: null };
const pending = { ...payment, id: 'pending', method: 'rtm', bank_transaction_id: null };
const outgoing = (id, posted_date, amount_abs) => ({ id, date: '2025-12-31', posted_date, amount_abs,
  direction: 'out', name: 'Wire to a vendor', company_category: 'freight_forwarder' });
const provider = rtmProviderPays([outgoing('old', '2025-12-31', 10000),
  outgoing('prior', '2026-05-31', 10000), outgoing('cutover', '2026-06-01', 10000)]);
assert.deepEqual(provider.pays.map(p => p.id), ['old', 'prior'], 'posted date controls the June boundary');

// Even a perfect match one day away cannot consume the previous year's funding.
// The second pass must also leave that year alone for partial, unmatched amounts.
for (const amount of [10000, 755.25]) {
  const allocation = rtmPaysAfterBills([{ id: 'jan', date: '2026-01-01', amount, key: 'shipping' }], provider.pays);
  assert.equal(allocation.use.old, 10000);
  assert.equal(allocation.use.prior, 10000 - amount);
}
const reverse = rtmPaysAfterBills([{ id: 'dec', date: '2025-12-31', amount: 300, key: 'shipping' }],
  [{ id: 'jan', date: '2026-01-01', amount: 300, hub_key: 'shipping' }]);
assert.equal(reverse.use.jan, 300);

// A real KTC send stays in the tax view. Internal reporting assigns the cost
// to its bill category and adjusts professional fees by the exact same amount.
function checkPeriod(from, to, sent, pays, expectedBill, expectedProvider) {
  const amount = Math.round(sent * 100);
  const wave = [
    { wave_transaction_id: 'send', account_group: 'Asset', account_type: 'Cash and Bank',
      posted_date: from, description: 'Transfer to RTM Capital', credit_minor: amount },
    { wave_transaction_id: 'send', account_group: 'Expense', account_type: 'Expense',
      account_name: 'Professional Fees', debit_minor: amount }
  ];
  const moved = { wave: ktcRtmFromWave(wave) };
  const taxParts = [{ source: 'wave', rows: pnlRowsFromWave(wave) }];
  const tax = mergePnl(taxParts);
  assert.equal(tax.expense_minor, amount);
  const bankLines = [{ id: 'send', date: from, amount_abs: sent, direction: 'out', third_party_payer: party }];
  const data = { parties, from, to, pays, moved, billById: { b: bill }, providerPays: provider.pays,
    historicalPayerByPayment: { p: party }, lines: [{ id: 'send', date: from, amount: sent, payer: party }] };
  const blocks = buildPaidThroughBlocks(data);
  const funds = partyFundsBreakdown({ ...data, bankLines, bills: [bill] });
  const internal = internalParts(taxParts, moved, internalBlock(data));
  const expectedCosts = expectedBill + expectedProvider;
  const expectedFees = sent - expectedCosts;
  assert.equal(blocks[0].allocations_total, expectedCosts);
  assert.equal(internal.rtm_paid_minor, expectedProvider * 100);
  assert.equal(internal.cats.find(c => c.key === 'trucking')?.amount_minor || 0, expectedBill * 100);
  assert.equal(internal.remainder_minor, expectedFees * 100);
  assert.equal(internal.covered_minor + internal.remainder_minor, amount);
  assert.equal(mergePnl(internal.parts).net_minor, tax.net_minor);
  assert.deepEqual(mergePnl(taxParts), tax, 'the Internal view never changes tax data');
  assert.equal(rtmFeeResidual(blocks, funds[0]), expectedFees);
  const fees = partyFundsRows([], funds, blocks).cats.filter(c => c.kind === 'expense');
  assert.equal(fees.reduce((sum, row) => sum + row.total, 0), expectedFees);
  return { internal, funds: funds[0] };
}

checkPeriod('2026-06-01', '2026-06-30', 15000, [payment], 10000, 0);
const split = checkPeriod('2026-06-01', '2026-06-30', 9000,
  [{ ...payment, amount: 9000 }, { ...pending, amount: 1000 }, { ...pending, id: 'void', voided: true }], 10000, 0);
assert.equal(split.funds.period.applied_to_bills, 9000);
assert.equal(split.funds.paid_without_a_transfer.period_total, 1000);
checkPeriod('2026-06-01', '2026-06-30', 15000, [pending], 10000, 0);
const may = checkPeriod('2026-05-01', '2026-05-31', 15000,
  [{ ...payment, paid_date: '2026-05-31' }], 10000, 0);
assert.equal(may.internal.rtm_paid_matched, 1, 'a matched bill replaces the bank line');
checkPeriod('2026-05-01', '2026-05-31', 15000, [{ ...payment, amount: 6000, paid_date: '2026-05-31' }], 6000, 4000);
checkPeriod('2025-12-01', '2025-12-31', 12000, [pending], 0, 10000);
console.log('PASS RTM payment year, June cutoff, funded and pending bills, bill precedence and tax totals.');

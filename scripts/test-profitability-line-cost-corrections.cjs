const assert = require('node:assert/strict');
require('sucrase/register');
const { buildCells } = require('../src/lib/profitability');
const { costEvidence, costStatus, orderCostGroups } = require('../src/lib/profitability-order-costs');
const { buildProfitabilityCashFlow } = require('../src/lib/profitability-cash-flow');

function cell({ rate = 0.000001, correction, method = 'manual', unit = 'kg', qty = 22987, keep = false } = {}) {
  return buildCells({
    invoices: [{
      id: 'invoice', number: 'TEST', date: '2026-06-24', releases: ['1002-1158'], basis: 'EXW',
      lines: [{ id: 'line', description: 'Original invoice product', qty, unit, unit_price: 1, keep_unit: keep }],
    }],
    costOf: () => ({ method, base_per_lb: rate, commission_per_lb: 0.02 }),
    lineCostCorrections: new Map(correction ? [['line', correction]] : []),
  }).cells[0];
}

const baseline = cell();
const correction = { description: 'PVC leather', rate: null, unit: 'lb', needs_cost: true, updated_at: '2026-12-03T19:00:00Z' };
const missing = cell({ correction });
const corrected = cell({ correction: { ...correction, rate: 0.19 } });
assert.equal(baseline.base_cost, 0.05);
assert.equal(baseline.goods_cost_rate, 0.000001);
assert.equal(missing.base_cost, null);
assert.equal(missing.goods_profit, null);
assert.equal(corrected.base_cost, 9628.74);

for (const [input, expected, rate] of [[missing, null, null], [corrected, 962874, 0.19]]) {
  assert.equal(input.commission, baseline.commission);
  assert.equal(input.pounds, baseline.pounds);
  assert.equal(input.description, baseline.description);
  input.cost_evidence = { base_cost: costEvidence(input, 'base_cost') };
  const report = buildProfitabilityCashFlow({
    profitability: { can_see_margin: true, reviewed_costs_only: true, cells: [input] },
  }, { from: '2026-06-01', to: '2026-06-30' });
  const row = report.profitability.rows.find(row => row.category === 'base_cost');
  assert.equal(row.description, 'PVC leather');
  assert.equal(row.cents, expected);
  assert.equal(row.unit_cost, rate);
  if (expected === null) assert.equal(orderCostGroups(report.profitability.rows)[0].grossProductCents, null);
  else assert.equal(costStatus(row), 'Manually corrected estimate');
}

const decking = cell({ rate: 0.11, unit: 'lb', qty: 35882 });
assert.equal(decking.base_cost, 3947.02);
assert.equal(decking.goods_cost_rate, 0.11);
const releaseCost = cell({ rate: 0.11, method: 'release', correction: { ...correction, rate: 0.19 } });
assert.equal(releaseCost.goods_cost_rate, 0.11);
const yardCost = cell({ unit: 'yd', qty: 10, keep: true, correction: { ...correction, unit: 'yd', rate: 2.5 } });
assert.equal(yardCost.base_cost, 25);
assert.equal(yardCost.goods_cost_unit, 'yd');
// Max 4 Dec (AMERICA 1797): a cost typed for the sale (manual 1.50/lb) is replaced by a saved 0.60/lb correction.
const typedForSale = cell({ rate: 1.5, unit: 'lb', qty: 20430.21 });
assert.equal(typedForSale.base_cost, 30645.32);
const correctedSale = cell({ rate: 1.5, unit: 'lb', qty: 20430.21, correction: { ...correction, rate: 0.6, needs_cost: false } });
assert.equal(correctedSale.cost_correction_applied, true);
assert.equal(correctedSale.goods_cost_rate, 0.6);
assert.equal(correctedSale.base_cost, 12258.13);
correctedSale.cost_evidence = { base_cost: costEvidence(correctedSale, 'base_cost') };
const saleRow = buildProfitabilityCashFlow({ profitability: { can_see_margin: true, reviewed_costs_only: true, cells: [correctedSale] } },
  { from: '2026-06-01', to: '2026-06-30' }).profitability.rows.find(row => row.category === 'base_cost');
assert.equal(saleRow.unit_cost, 0.6);
assert.equal(saleRow.cents, 1225813);
assert.equal(saleRow.cost_correction.rate, 0.6);
console.log('PASS missing and corrected costs, preserved invoice values, displayed rates, linked purchase precedence, yards, and a correction over a cost typed for the sale');

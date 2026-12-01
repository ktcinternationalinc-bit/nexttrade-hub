// Presentation-only assertions. No network, browser or database access.
require('sucrase/register');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { transform } = require('sucrase');
const { metricDrilldown, METRIC_COMPONENTS } = require('../src/lib/profitability-cash-drilldown');
const file = path.resolve(__dirname, '../src/components/ProfitabilityNexttradeCosts.jsx');
const moduleExports = {};
new Function('require', 'exports', transform(fs.readFileSync(file, 'utf8'), { transforms: ['jsx', 'imports'] }).code)(name => {
  if (name.endsWith('.module.css')) return new Proxy({}, { get: (_, key) => key });
  return require(name);
}, moduleExports);
const base = { company: 'NextTrade', included: true, nextrade_invoice_id: 'nt1', currency: 'USD',
  ref: 'NT-1', who: 'Example customer', date: '2026-06-12', month: '2026-06', line_index: 0, description: 'Paper rolls' };
const sale = { ...base, id: 'sale', sourceType: 'nexttrade_invoice_line', cents: 10000 };
const cost = { ...base, id: 'cost', sourceType: 'nexttrade_product_cost', cents: 6000, estimated_cents: 6000,
  cost_evidence: { quantity: 20, unit: 'lb', rate_per_unit: 3, estimate: true, bills: [{ bill_id: 'b1', bill_number: 'B-1', vendor: 'Supplier' }], allocations: [{ bill_line_id: 'bl1', allocated_cents: 6000 }] } };
const format = value => Number.isFinite(value) ? '$' + (value / 100).toFixed(2) : 'Not available';
const render = rows => renderToStaticMarkup(React.createElement(moduleExports.default, { rows, format, canBill: true, onOpen() {} }));
let html = render([sale, cost]);
assert(html.includes('Example customer') && html.includes('Paper rolls'));
assert(html.includes('Profit: $40.00') && html.includes('Bill B-1'));
assert(html.includes('No second expense deduction for this portion'));
html = render([sale, { ...cost, cents: null, reason: 'Product quantity missing', cost_evidence: null }]);
assert(html.includes('Profit: Not available') && html.includes('Product quantity missing'));
assert(!html.includes('Profit: $100.00'), 'Unknown cost cannot turn all sales into profit');
assert.equal(render([{ ...sale, included: false }, { ...cost, included: false }]), '');
const report = { profitability: { totals: { shipment_cost_cents: 8000, estimated_cost_cents: 8000, nexttrade_product_cost_cents: 6000 }, rows: [cost, { id: 'ktc', sourceType: 'invoice_line', category: 'base_cost', cents: 2000, estimated_cents: 2000, included: true }] } };
for (const key of ['shipment_cost_cents', 'estimated_cost_cents', 'nexttrade_product_cost_cents']) assert(metricDrilldown(report, 'profitability', key).matches, key);
assert.deepEqual(METRIC_COMPONENTS.shipment_profit_cents, [['goods_revenue_cents', 1], ['transport_revenue_cents', 1], ['nexttrade_sales_cents', 1], ['shipment_cost_cents', -1]]);
assert(!METRIC_COMPONENTS.operating_result_cents.some(([key]) => key === 'nexttrade_sales_cents'), 'Sales already enter combined order profit');
console.log('PASS Nextrade known/unknown cost panels, bill evidence, exclusions and combined-total drilldowns');

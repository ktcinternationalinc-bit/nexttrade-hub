// Profit ladder (Max 4 Dec 2026): Profitability shows how every number goes from sales to profit.
// DISPLAY ONLY. This test proves the ladder shows exactly the totals the real engine returns, that every
// step adds up, that the shipping inside CNF prices is taken away once (inside product profit, never in
// transport costs), and that KTC order profit is shown even while NextTrade costs are incomplete.
// Node only: no browser, network, credentials or database. Run: node __tests__/test-profitability-profit-ladder.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('sucrase/register');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.resolve(__dirname, '..');
const { buildProfitabilityCashFlow } = require('../src/lib/profitability-cash-flow');
const { buildNexttradeProductCosts } = require('../src/lib/profitability-cash-source');
const { buildProfitLadder } = require('../src/lib/profitability-profit-ladder');

let passed = 0, failed = 0;
function test(name, run) {
  try { run(); passed++; console.log('PASS ' + name); }
  catch (error) { failed++; console.error('FAIL ' + name + '\n' + error.stack); }
}
const money = cents => '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const format = value => value === null || value === undefined ? 'Not available' : (value < 0 ? '-' : '') + money(Math.abs(value));
const sum = (rows, field) => rows.reduce((total, row) => total + (row[field] ?? 0), 0);
const step = (ladder, key) => ladder.steps.find(entry => entry.key === key);
const valueOf = (ladder, key, label) => step(ladder, key).lines.concat(step(ladder, key).result).find(entry => entry.label === label)?.value;

// Real-shaped engine input: one CNF order (shipping inside the price), one order with shipping charged
// separately, one NextTrade sale with a cost and one without.
const cell = (extra = {}) => ({ invoice_id: 'order-1', line_id: 'line-1', invoice: 'ORDER-0801', invoice_date: '2026-08-05',
  release: '1002-801', currency: 'USD', pounds: 40000, goods_revenue: 20000, transport_revenue: 0, base_cost: 10000,
  commission: 100, inbound_allowance: 50, brokerage: 25, bonded: 75, trucking_cost: 800, freight_cost: 1200,
  goods_profit: 7750, transport_profit: 0, profit: 7750, cost_method: 'manual', trucking_kind: 'estimate', freight_kind: 'estimate',
  cnf_shipping_included: true, cnf_shipping_cost: 2000, ...extra });
const separate = cell({ invoice_id: 'order-2', line_id: 'line-2', invoice: 'ORDER-0802', release: '1002-802',
  cnf_shipping_included: false, cnf_shipping_cost: null, transport_revenue: 1500, goods_profit: 9750, transport_profit: -500, profit: 9250 });
const ntInvoice = (id, extra = {}, line = {}) => ({ id, source_key: 'wave:invoice:' + id, revision: 1, company_id: 'NEXTRADE_BOOKS',
  source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21', invoice_number: id, invoice_date: '2026-08-10', customer: 'Customer',
  currency: 'USD', status: 'POSTED', included: true, subtotal: 100, tax: 0, total: 100,
  line_items: [{ id: id + '-line', description: 'Paper product', quantity: 40, unit_price: 2.5, amount: 100, unit: 'lb', release_number: '1002-test', ...line }], ...extra });
const ntSetup = () => ({ groups: [{ id: 'paper', display_name: 'Paper', active: true }],
  groupNames: [{ group_id: 'paper', source: 'invoice', name_key: 'paper product', raw_name: 'Paper product' },
    { group_id: 'paper', source: 'bill', name_key: 'texas paper', raw_name: 'Texas paper' }],
  nameUnits: [{ name_key: 'paper product', unit: 'lb' }],
  bills: [{ id: 'supplier', bill_number: 'B-1', vendor_name: 'NexPac', bill_date: '2026-08-01', total_amount: 100,
    record_status: 'active', release_number: '1002-test', bill_type: 'supplier' }],
  billLines: [{ id: 'product-line', bill_id: 'supplier', line_kind: 'item', description: 'Texas paper', qty: 100, unit: 'lb', amount: 100, cost_amount: 100, commission_amount: 0 }] });
function engine({ includeNexttradeSales = true, withMissing = true } = {}) {
  const invoices = [ntInvoice('nt-costed')];
  if (withMissing) invoices.push(ntInvoice('nt-missing', { subtotal: 250, total: 250 }, { quantity: null, unit_price: null, amount: 250, description: 'Customer 1001-1549 Paper product' }));
  const costs = buildNexttradeProductCosts(invoices, ntSetup(), [], { billReviews: new Map([['supplier', 'validated']]) });
  return buildProfitabilityCashFlow({ profitability: { cells: [cell(), separate], reviewed_costs_only: true, cost_review_available: true, nexttrade_product_costs: costs },
    periods: [{ from: '2026-08-01', to: '2026-08-31', stats: { raw_bank_transactions: [], raw_bills: [], bill_payment_links: [],
      nexttrade_invoices_available: true, nexttrade_invoice_sources: invoices, nexttrade_expense_sources: [] } }] },
  { from: '2026-08-01', to: '2026-08-31', includeNexttradeSales, includeNexttrade: true });
}

test('engine totals: every ladder figure is the engine figure, every step adds up', () => {
  const report = engine();
  const totals = report.profitability.totals;
  const ladder = buildProfitLadder(totals, { include_nexttrade_sales: true, include_nexttrade: true });
  for (const entry of ladder.steps.flatMap(s => s.lines.concat(s.result))) {
    if (entry.derived || entry.value === null) continue;
    const expected = entry.partial ? totals['known_' + entry.key] : totals[entry.key];
    assert.equal(entry.value, expected, entry.label + ' shows the engine total');
  }
  for (const s of ladder.steps) assert.notEqual(s.adds_up, false, s.title + ' adds up');
  assert.equal(valueOf(ladder, 'sales', 'Total sales'), totals.total_sales_cents);
  assert.equal(totals.total_sales_cents, totals.goods_revenue_cents + totals.transport_revenue_cents + totals.nexttrade_sales_cents);
});

test('shipping inside CNF prices is a goods cost counted once, never a transport cost or a sale', () => {
  const report = engine();
  const totals = report.profitability.totals;
  const rows = report.profitability.rows.filter(r => r.included && Number.isSafeInteger(r.cents) && r.signed_cents < 0 && r.profit_component);
  const cnfRows = rows.filter(r => r.included_shipping_cost);
  assert(cnfRows.length > 0, 'fixture has CNF shipping cost rows');
  assert(cnfRows.every(r => r.profit_component === 'goods'), 'CNF shipping sits inside product profit');
  assert.equal(totals.cnf_shipping_cost_cents, sum(cnfRows, 'cents'));
  const ladder = buildProfitLadder(totals, { include_nexttrade_sales: true });
  const productCost = valueOf(ladder, 'goods', 'Product cost (goods, commission, inbound, brokerage, bond)');
  assert.equal(productCost, sum(rows.filter(r => r.profit_component === 'goods' && !r.included_shipping_cost), 'cents'));
  const transportCosts = valueOf(ladder, 'transport', 'Transport costs (freight and trucking billed separately)');
  assert.equal(transportCosts, sum(rows.filter(r => r.profit_component === 'transport'), 'cents'));
  assert(!rows.some(r => r.included_shipping_cost && r.profit_component === 'transport'), 'no CNF shipping in transport costs');
  // Every cost row is in exactly one bucket: CNF shipping + product cost + transport costs = all order costs.
  assert.equal(totals.cnf_shipping_cost_cents + productCost + transportCosts, totals.ktc_order_cost_cents);
});

test('NextTrade incomplete: KTC order profit still shown, known-so-far wording, pending sales named', () => {
  const totals = engine().profitability.totals;
  assert.equal(totals.shipment_profit_cents, null, 'engine: combined profit unknown while an NT cost is missing');
  const ladder = buildProfitLadder(totals, { include_nexttrade_sales: true });
  const ktc = step(ladder, 'ktc').result;
  assert.equal(ktc.value, totals.ktc_order_profit_cents); assert.equal(ktc.partial, false);
  assert.equal(ladder.nexttrade_pending_sales_cents, 25000, 'the $250 sale with no cost is named');
  const orders = step(ladder, 'orders');
  assert.equal(orders.result.value, totals.known_shipment_profit_cents); assert.equal(orders.result.partial, true);
  assert.equal(orders.adds_up, true);
  assert.equal(step(ladder, 'operating').result.value, totals.known_operating_result_cents);
});

test('NextTrade complete and NextTrade off', () => {
  const complete = engine({ withMissing: false }).profitability.totals;
  let ladder = buildProfitLadder(complete, { include_nexttrade_sales: true });
  assert.equal(ladder.nexttrade_pending_sales_cents, null);
  assert.equal(step(ladder, 'orders').result.value, complete.shipment_profit_cents);
  assert.equal(step(ladder, 'orders').result.partial, false);
  assert.equal(complete.shipment_profit_cents, complete.ktc_order_profit_cents + complete.nexttrade_order_profit_cents);
  const off = engine({ includeNexttradeSales: false }).profitability.totals;
  ladder = buildProfitLadder(off, { include_nexttrade_sales: false });
  assert.equal(step(ladder, 'nexttrade'), undefined);
  assert(!step(ladder, 'sales').lines.some(entry => entry.key === 'nexttrade_sales_cents'));
  for (const s of ladder.steps) assert.notEqual(s.adds_up, false, s.title + ' adds up (NT off)');
});

// August 2026 as Max saw it (screen figures; NT known cost chosen so the pending sales are about $11,823).
const august = {
  total_sales_cents: 36853568, known_total_sales_cents: 36853568, goods_revenue_cents: 31566921, transport_revenue_cents: 3496600,
  nexttrade_sales_cents: 1790047, known_nexttrade_sales_cents: 1790047,
  cnf_shipping_cost_cents: 2707600, product_net_revenue_cents: 28859321, goods_profit_cents: 13336886, transport_profit_cents: 367200,
  ktc_order_profit_cents: 13704086, known_ktc_order_profit_cents: 13704086,
  nexttrade_product_cost_cents: null, known_nexttrade_product_cost_cents: 186403,
  nexttrade_order_profit_cents: null, known_nexttrade_order_profit_cents: 421344,
  shipment_profit_cents: null, known_shipment_profit_cents: 14125430,
  operating_expenses_cents: null, known_operating_expenses_cents: 204714024, nexttrade_expenses_cents: 0, known_nexttrade_expenses_cents: 0,
  operating_result_cents: null, known_operating_result_cents: -190588594,
};

test('August 2026 reads from sales to profit', () => {
  const ladder = buildProfitLadder(august, { include_nexttrade_sales: true, include_nexttrade: false });
  assert.equal(ladder.nexttrade_pending_sales_cents, 1182300);
  assert.equal(valueOf(ladder, 'goods', 'Product cost (goods, commission, inbound, brokerage, bond)'), 28859321 - 13336886);
  assert.equal(valueOf(ladder, 'transport', 'Transport costs (freight and trucking billed separately)'), 3496600 - 367200);
  assert.equal(step(ladder, 'ktc').result.value, 13704086);
  assert.equal(step(ladder, 'orders').result.value, 14125430);
  assert.equal(step(ladder, 'operating').result.value, -190588594);
  for (const s of ladder.steps) assert.notEqual(s.adds_up, false, s.title + ' adds up');
});

function compileComponent() {
  const babel = require('next/dist/compiled/babel/core');
  const code = babel.transformSync(fs.readFileSync(path.join(root, 'src/components/ProfitabilityProfitLadder.jsx'), 'utf8'), { babelrc: false, configFile: false,
    presets: [require('next/dist/compiled/babel/preset-react')], plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => {
    if (name === 'react') return React;
    if (name.endsWith('.module.css')) return new Proxy({}, { get: (_, key) => typeof key === 'string' && key !== '__esModule' ? key : undefined });
    if (name === '../lib/profitability-profit-ladder') return { buildProfitLadder };
    throw new Error('Unexpected dependency ' + name);
  }, mod, mod.exports);
  return mod.exports.default;
}

test('rendered ladder: plain words, known-so-far wording, buttons never clash with the metric cards', () => {
  const Ladder = compileComponent();
  const html = renderToStaticMarkup(React.createElement(Ladder, { totals: august, options: { include_nexttrade_sales: true }, format,
    onOpenMetric() {}, onReviewNextradeCosts() {}, onSetNextradeCosts() {} }));
  for (const text of ['From sales to profit', '$368,535.68', '$315,669.21', '$34,966.00', '$17,900.47', 'Shipping cost inside CNF prices', '$27,076.00',
    '$288,593.21', '$133,368.86', '$3,672.00', 'KTC order profit', '$137,040.86', '$4,213.44', '$11,823.00 of NextTrade sales still have no product cost',
    '$141,254.30', 'known so far', '-$1,905,885.94', 'See which NextTrade lines have no cost', 'Set NextTrade costs now']) assert(html.includes(text), 'shows ' + text);
  const labels = [...html.matchAll(/aria-label="([^"]+)"/g)].map(match => match[1]);
  assert(labels.every(label => !/ breakdown$/.test(label)), 'no ladder button shares a metric card name');
  assert(!/<section/.test(html), 'the ladder is not a <section>, so the first metric section keeps its own look');
  assert(!/class="metrics"/.test(html));
  const noSetter = renderToStaticMarkup(React.createElement(Ladder, { totals: august, options: { include_nexttrade_sales: true }, format, onOpenMetric() {}, onReviewNextradeCosts() {} }));
  assert(!noSetter.includes('Set NextTrade costs now'), 'the set-costs link follows the existing permission');
  const legacy = buildProfitLadder({ total_sales_cents: 44106928, nexttrade_sales_cents: 4006452, shipment_profit_cents: 14553865,
    known_shipment_profit_cents: 14553865, operating_result_cents: 14553865 }, { include_nexttrade_sales: true });
  assert.equal(step(legacy, 'orders').result.partial, true, 'an old report without NT costs never certifies a combined profit');
});

test('Profitability tab: CNF shipping renamed and moved out of sales; ladder wired in; engine untouched', () => {
  const tab = fs.readFileSync(path.join(root, 'src/components/ProfitabilityCashFlowTab.jsx'), 'utf8');
  assert(tab.includes("['cnf_shipping_cost_cents', 'Shipping cost inside CNF prices']"));
  assert(!tab.includes('Included CNF shipping'));
  const sales = tab.match(/\['Sales and transport', \[([^\]]*)\]\]/)[1];
  assert(!sales.includes('cnf_shipping_cost_cents'), 'CNF shipping is a cost, not a sale');
  assert(/\['Profit and cost review', \['cnf_shipping_cost_cents', 'product_net_revenue_cents'/.test(tab));
  assert(/view === 'profitability' && <ProfitabilityProfitLadder totals=\{section\?\.totals\}/.test(tab));
  const lib = fs.readFileSync(path.join(root, 'src/lib/profitability-profit-ladder.js'), 'utf8');
  assert(!/hubFetch|fetch\(|supabase/.test(lib), 'display helper reads nothing');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

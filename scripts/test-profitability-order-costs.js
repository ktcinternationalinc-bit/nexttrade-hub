// Read-only regression; no credentials, network requests, database or report writes.
// node scripts/test-profitability-order-costs.js
// node scripts/test-profitability-order-costs.js --snapshot ../qa/profitability-sales-2026-11-30/snapshot.json
const assert = require('node:assert/strict');
const fs = require('node:fs');
require('sucrase/register');
const { orderCostGroups, orderMetricDetail, costEvidence, costStatus } = require('../src/lib/profitability-order-costs');
const { buildProfitabilityCashFlow } = require('../src/lib/profitability-cash-flow');

let passed = 0, failed = 0;
async function test(name, run) {
  try { await run(); passed++; console.log('PASS ' + name); }
  catch (error) { failed++; console.error('FAIL ' + name + '\n' + error.stack); }
}
const options = { from: '2026-11-01', to: '2026-11-30', currency: 'USD' };
const purchase = (id, pounds, cost, extra = {}) => ({ bill_id: id, bill_number: 'B-' + id,
  vendor: 'Recovered Fiber Supplier', bill_date: '2026-10-15', description: 'Mixed paper',
  qty: pounds, unit: 'lb', pounds, cost, commission: 0, ...extra });
const cell = (extra = {}) => ({ invoice_id: 'order-1', line_id: 'line-1', invoice: 'ORDER-1101',
  invoice_date: '2026-11-05', release: '1001-267', currency: 'USD', group_id: 'mixed-paper',
  pounds: 40000, goods_revenue: 20000, transport_revenue: 1500, base_cost: 10000,
  commission: 100, inbound_allowance: 50, brokerage: 25, bonded: 75,
  trucking_cost: 800, freight_cost: 1200, goods_profit: 9750, transport_profit: -500, profit: 9250,
  cost_method: 'manual', trucking_kind: 'estimate', freight_kind: 'estimate', ...extra });
function report(cells, extra = {}) {
  return buildProfitabilityCashFlow({ profitability: { reviewed_costs_only: true, cells, ...extra } }, options);
}
function evidenceCell(extra, reviews) {
  const c = cell(extra);
  c.cost_evidence = Object.fromEntries(['base_cost', 'commission', 'inbound_allowance', 'brokerage',
    'bonded', 'trucking_cost', 'freight_cost', 'shipping_other', 'shipping_combined_share']
    .map(category => [category, costEvidence(c, category, reviews)]));
  return c;
}
const cost = (r, category = 'base_cost') => r.profitability.rows.find(row => row.category === category);
const sum = (rows, field) => rows.reduce((total, row) => total + (row[field] ?? 0), 0);

async function main() {
  await test('metric details reconcile cents and group shipment expenses across lines without mutation', () => {
    const [order] = orderCostGroups(report([cell(), cell({ line_id: 'line-2' })]).profitability.rows);
    const before = structuredClone(order);
    const expected = { gross: 2000000, expenses: 50000, transport: -100000, net: 1850000 };
    for (const metric of Object.keys(expected)) {
      const detail = orderMetricDetail(order, metric);
      assert.equal(detail.value, expected[metric]);
      assert.equal(detail.components.reduce((n, part) => n + part.sign * part.value, 0), detail.value);
      assert(detail.rows.every(row => order.costRows.includes(row)));
      assert(detail.revenueRows.every(row => order.rows.includes(row) && ['goods_revenue', 'transport_revenue'].includes(row.category)));
    }
    const expenses = orderMetricDetail(order, 'expenses');
    assert.equal(expenses.components.length, 4);
    assert(expenses.components.every(part => part.sign === 1));
    assert.deepEqual(expenses.revenueRows, []);
    assert.equal(expenses.components.find(part => part.label === 'Commission').value, 20000);
    assert.deepEqual(order, before);
    assert.equal(orderMetricDetail(order, 'unsupported'), null);
  });
  await test('shipment card shows total invoice amount = goods sales + shipping charged', () => {
    const [order] = orderCostGroups(report([cell(), cell({ line_id: 'line-2' })]).profitability.rows);
    assert.equal(order.goodsCents, 4000000);
    assert.equal(order.shippingCents, 300000);
    assert.equal(order.invoiceCents, 4300000);
    const [unknown] = orderCostGroups(report([cell({ transport_revenue: null })]).profitability.rows);
    assert.equal(unknown.invoiceCents, null, 'an unknown shipping amount never shows a made-up total');
    require.extensions['.css'] = module => { module.exports = new Proxy({}, { get: (_, key) => String(key) }); };
    const React = require('react');
    const { renderToStaticMarkup } = require('react-dom/server');
    const Card = require('../src/components/ProfitabilityOrderCosts.jsx').default;
    const fmt = v => v === null || v === undefined ? 'Not available' : 'USD ' + (v / 100).toFixed(2);
    const html = renderToStaticMarkup(React.createElement(Card, { rows: report([cell()]).profitability.rows, format: fmt, onOpen() {} }));
    const iTotal = html.indexOf('Total invoice amount'), iGoods = html.indexOf('Goods sales'), iShip = html.indexOf('Shipping charged to customer');
    assert(iTotal > -1 && iTotal < iGoods && iGoods < iShip, 'total first, then goods, then shipping');
    assert(html.includes('USD 21500.00') && html.includes('USD 20000.00') && html.includes('USD 1500.00'));
  });
  await test('metric details count CNF transport once, including a mixed CNF and separate-transport order', () => {
    const cnf = cell({ cnf_shipping_included: true, cnf_shipping_cost: 2000, goods_profit: 7750, transport_profit: 1500 });
    for (const cells of [[cnf], [cnf, cell({ line_id: 'separate-line' })]]) {
      const [order] = orderCostGroups(report(cells).profitability.rows);
      const gross = orderMetricDetail(order, 'gross');
      const expenses = orderMetricDetail(order, 'expenses');
      const transport = orderMetricDetail(order, 'transport');
      const net = orderMetricDetail(order, 'net');
      for (const detail of [gross, expenses, transport, net]) {
        assert.equal(detail.components.reduce((n, part) => n + part.sign * part.value, 0), detail.value);
      }
      assert.equal(gross.value - expenses.value + transport.value, net.value);
      assert.equal(gross.components[2].value, 200000);
      assert(transport.rows.every(row => !row.included_shipping_cost));
      assert(gross.rows.filter(row => row.category !== 'base_cost').every(row => row.included_shipping_cost));
      const partition = [...gross.rows, ...expenses.rows, ...transport.rows];
      assert.equal(new Set(partition).size, order.costRows.length);
      assert.equal(partition.length, order.costRows.length);
      assert.equal(net.rows.length, order.costRows.length);
      if (cells.length === 1) assert.equal(transport.components[1].value, 0);
    }
  });
  await test('metric details preserve unknown costs, revenue and profit evidence as null', () => {
    for (const [extra, metric, componentIndex] of [
      [{ base_cost: null, goods_profit: null, profit: null }, 'gross', 1],
      [{ trucking_cost: null, transport_profit: null, profit: null }, 'transport', 1],
      [{ transport_revenue: null, transport_profit: null, profit: null }, 'transport', 0],
    ]) {
      const [order] = orderCostGroups(report([cell(extra)]).profitability.rows);
      const detail = orderMetricDetail(order, metric);
      assert.equal(detail.value, null);
      assert.equal(detail.components[componentIndex].value, null);
      assert.equal(orderMetricDetail(order, 'net').value, null);
    }
    const [partial] = orderCostGroups(report([cell(), cell({ line_id: 'partial', commission: null, goods_profit: null, profit: null })]).profitability.rows);
    const expenses = orderMetricDetail(partial, 'expenses');
    assert.equal(expenses.value, null);
    assert.equal(expenses.components.find(part => part.label === 'Commission').value, null);
    assert.equal(expenses.components.find(part => part.label === 'Brokerage').value, 5000);
    const [unknown] = orderCostGroups(report([cell({ goods_profit: null, profit: null })]).profitability.rows);
    assert.equal(orderMetricDetail(unknown, 'net').value, null);
    const [hidden] = orderCostGroups(report([cell()], { can_see_margin: false }).profitability.rows);
    for (const metric of ['gross', 'expenses', 'transport', 'net']) {
      const detail = orderMetricDetail(hidden, metric);
      assert.equal(detail.value, null);
      assert.deepEqual(detail.rows, []);
    }
    assert.equal(orderMetricDetail(hidden, 'transport').components[1].value, null);
  });
  await test('metric details isolate invoices, releases and currencies and exclude unauthorized rows', () => {
    const rows = report([cell(), cell({ invoice_id: 'order-2', line_id: 'line-2' }),
      cell({ release: null, line_id: 'line-3' })]).profitability.rows;
    const extra = rows.map(row => ({ ...row, currency: 'CAD' }));
    const excluded = rows.map(row => ({ ...row, included: false }));
    const restricted = rows.map(row => ({ ...row, status: 'restricted' }));
    const groups = orderCostGroups([...rows, ...extra, ...excluded, ...restricted]);
    assert.equal(groups.length, 6);
    for (const order of groups) {
      for (const metric of ['gross', 'expenses', 'transport', 'net']) {
        const detail = orderMetricDetail(order, metric);
        for (const row of [...detail.rows, ...detail.revenueRows]) {
          assert(order.rows.includes(row));
          assert.equal(row.included, true);
          assert.notEqual(row.status, 'restricted');
          assert.equal(JSON.stringify([row.invoice_id || row.sourceId, row.release || '', row.currency]), order.key);
        }
      }
      assert.equal(orderMetricDetail(order, 'net').value, 925000);
    }
  });
  await test('all cost components and order profit reconcile without mutating source rows', () => {
    const r = report([cell({ customer: 'Eastern Materials' })]);
    const before = structuredClone(r.profitability.rows);
    const groups = orderCostGroups(r.profitability.rows);
    assert.equal(groups.length, 1);
    const g = groups[0];
    assert.equal(g.ref, 'ORDER-1101');
    assert.equal(g.customer, 'Eastern Materials');
    assert.equal(g.release, '1001-267');
    assert.equal(g.currency, 'USD');
    assert.equal(g.goodsCents, 2000000);
    assert.equal(g.shippingCents, 150000);
    assert.equal(g.costCents, 1225000);
    assert.equal(g.knownCostCents, 1225000);
    assert.equal(g.profitCents, 925000);
    assert.equal(g.grossProductCents, 1000000);
    assert.equal(g.shipmentExpenseCents, 25000);
    assert.equal(g.productProfitCents, 975000);
    assert.equal(g.transportProfitCents, -50000);
    assert.equal(g.profitCents, g.grossProductCents - g.shipmentExpenseCents + g.transportProfitCents);
    assert.equal(g.costRows.length, 7);
    assert.equal(g.costCents, r.profitability.totals.shipment_cost_cents);
    assert.equal(g.profitCents, r.profitability.totals.shipment_profit_cents);
    assert.deepEqual(r.profitability.rows, before);
  });
  await test('same release on different orders and multiple/null releases stay separate', () => {
    const cells = [cell(), cell({ line_id: 'line-2' }), cell({ line_id: 'line-3', release: '1001-268' }),
      cell({ line_id: 'line-4', release: null }), cell({ line_id: 'line-5', release: null }),
      cell({ invoice_id: 'order-2', line_id: 'line-6' })];
    const groups = orderCostGroups(report(cells).profitability.rows);
    assert.equal(groups.length, 4);
    assert(groups.every(g => g.customer === 'Customer unavailable'));
    assert.equal(new Set(groups.map(g => g.key)).size, 4);
    assert.equal(groups.find(g => g.release == null).goodsCents, 4000000);
    assert.equal(groups.filter(g => g.release === '1001-267').length, 2);
    assert.equal(sum(groups, 'profitCents'), 6 * 925000);
  });
  await test('currency participates in identity; excluded and non-invoice rows never count', () => {
    const usd = report([cell()]).profitability.rows;
    const cad = usd.map(row => ({ ...row, currency: 'CAD' }));
    const excluded = usd.map(row => ({ ...row, included: false }));
    const restricted = usd.map(row => ({ ...row, status: 'restricted' }));
    const overhead = { ...usd[0], sourceType: 'vendor_bill', category: 'rent', cents: 999999 };
    const groups = orderCostGroups([...usd, ...cad, ...excluded, ...restricted, overhead]);
    assert.equal(groups.length, 2);
    for (const g of groups) assert.equal(g.profitCents, 925000);
    assert.deepEqual(orderCostGroups([]), []);
  });
  await test('missing cost retains known subtotal but never becomes zero or known profit', () => {
    const [g] = orderCostGroups(report([cell({ base_cost: null, goods_profit: null, profit: null })]).profitability.rows);
    assert.equal(g.goodsCents, 2000000);
    assert.equal(g.costCents, null);
    assert.equal(g.knownCostCents, 225000);
    assert.equal(g.profitCents, null);
    assert.equal(g.grossProductCents, null);
  });
  await test('unknown profit evidence and hidden margin are not reconstructed', () => {
    const [unknown] = orderCostGroups(report([cell({ goods_profit: null, profit: null })]).profitability.rows);
    assert.equal(unknown.costCents, 1225000);
    assert.equal(unknown.profitCents, null);
    const [hidden] = orderCostGroups(report([cell()], { can_see_margin: false }).profitability.rows);
    assert.equal(hidden.costRows.length, 0);
    assert.equal(hidden.costCents, null);
    assert.equal(hidden.profitCents, null);
    assert.equal(hidden.grossProductCents, null);
    assert.equal(hidden.shipmentExpenseCents, null);
  });
  await test('weighted purchase average remains estimated even when all supporting bills are validated', () => {
    const sources = [purchase('pool-a', 30000, 6000), purchase('pool-b', 70000, 21000)];
    const reviews = new Map(sources.map(b => [b.bill_id, 'validated']));
    const c = evidenceCell({ cost_method: 'window', cost_note: 'Historical purchase average',
      base_cost: 10800, cost_sources: sources }, reviews);
    const base = cost(report([c]));
    const evidence = base.cost_evidence;
    assert.equal(evidence.method, 'window');
    assert.equal(evidence.source, c.cost_note);
    assert.equal(evidence.weight_lb, 40000);
    assert.equal(evidence.pool_weight_lb, 100000);
    assert.equal(evidence.pool_cost_cents, 2700000);
    assert.equal(evidence.rate_per_lb, 0.27);
    assert.equal(evidence.allocated_cents, 1080000);
    assert.equal(Math.round(evidence.weight_lb * evidence.rate_per_lb * 100), base.cents);
    assert.equal(evidence.bills.length, 2);
    assert.deepEqual(evidence.bills[0], { bill_id: 'pool-a', bill_number: 'B-pool-a',
      vendor: sources[0].vendor, date: '2026-10-15', description: 'Mixed paper', weight_lb: 30000,
      amount_cents: 600000, release_share_cents: null, review_status: 'validated' });
    assert.equal(base.status, 'estimate');
    assert.equal(base.confirmed_cents, null);
    assert.match(costStatus(base), /Estimated.*purchase average/i);
  });
  await test('matched purchase allocation is actual only after validation, not merely a bill link', () => {
    for (const review of ['unreviewed', 'validated']) {
      const c = evidenceCell({ cost_method: 'release', cost_sources: [purchase('matched', 80000, 20000)],
        cost_review: { base_cost: { status: review, bill_ids: ['matched'] } } }, new Map([['matched', review]]));
      const base = cost(report([c]));
      assert.equal(base.cents, 1000000);
      assert.equal(base.cost_evidence.pool_cost_cents, 2000000);
      assert.equal(base.cost_evidence.allocated_cents, base.cents);
      assert.equal(base.cost_evidence.allocation_kind, 'release_purchase');
      assert.equal(base.cost_evidence.bills[0].review_status, review);
      assert.equal(base.confirmed_cents, review === 'validated' ? 1000000 : null);
      assert.equal(base.estimated_cents, 0);
      assert.match(costStatus(base), review === 'validated' ? /^Actual/ : /awaiting validation/i);
    }
  });
  await test('manual estimates and mixed actual/estimate coverage retain distinct labels', () => {
    assert.match(costStatus(cost(report([cell()]))), /Estimated/i);
    const c = cell({ cost_coverage: { trucking_cost: { currency: 'USD', estimate_cents: 80000,
      allocations: [{ id: 'portion', bill_id: 'truck', confirmed: true, actual_cents: 45000, covered_estimate_cents: 40000 }] } } });
    const truck = cost(report([c]), 'trucking_cost');
    assert.equal(truck.cents, 85000);
    assert.equal(truck.cost_evidence.allocated_cents, 85000);
    assert.equal(truck.confirmed_cents, 45000);
    assert.equal(truck.estimated_cents, 40000);
    assert.match(costStatus(truck), /Actual \+ estimated remainder/i);
  });
  await test('confirmed supplier coverage retains the matched bills and pool calculation', () => {
    const c = evidenceCell({ cost_method: 'release', cost_sources: [purchase('matched', 80000, 20000)],
      cost_review: { base_cost: { status: 'validated', bill_ids: ['matched'] } } }, new Map([['matched', 'validated']]));
    const base = cost(report([c], { estimate_cells: [] }));
    assert.equal(base.confirmed_cents, 1000000);
    assert.equal(base.estimated_cents, 0);
    assert.equal(base.cost_evidence.allocated_cents, 1000000);
    assert.deepEqual(base.cost_evidence.bills.map(b => b.bill_id), ['matched'], 'Coverage must not erase supporting bill details');
    assert.equal(base.cost_evidence.pool_weight_lb, 80000);
    assert.equal(base.cost_evidence.pool_cost_cents, 2000000);
    assert.equal(base.cost_evidence.rate_per_lb, 0.25);
    assert.match(costStatus(base), /^Actual/);
  });
  for (const review of ['unreviewed', 'validated']) {
    await test(`supplier coverage preserves ${review} review precedence`, () => {
      const c = evidenceCell({ cost_method: 'release', cost_sources: [purchase('matched', 80000, 20000)],
        cost_review: { base_cost: { status: review, bill_ids: ['matched'] } } }, new Map([['matched', review]]));
      const base = cost(report([c], { estimate_cells: [] }));
      assert.equal(base.cost_evidence.allocation_kind, 'confirmed_coverage');
      assert.equal(base.cost_evidence.bills[0].review_status, review);
      assert.equal(base.bill_review_status, review);
      assert.equal(base.cents, 1000000);
      assert.equal(base.cost_evidence.allocated_cents, base.cents);
      assert.equal(base.estimated_cents, 0);
      assert.equal(base.confirmed_cents, review === 'validated' ? 1000000 : null);
      const label = costStatus(base);
      assert.match(label, review === 'validated' ? /^Actual.*confirmed allocation/i
        : /awaiting validation/i);
      if (review !== 'validated') assert.doesNotMatch(label, /actual|confirmed/i);
    });
  }
  await test('disputed supplier cost stays unresolved with or without quantity coverage', () => {
    // aefa55d7 excluded disputed bills. The source loader supplies disputed_bill_ids;
    // stale supplier evidence must not reinstate a cost when no fallback is supplied.
    for (const extra of [{}, { estimate_cells: [], disputed_bill_ids: ['matched'] }]) {
      const c = evidenceCell({ cost_method: 'release', cost_sources: [purchase('matched', 80000, 20000)],
        cost_review: { base_cost: { status: 'disputed', bill_ids: ['matched'] },
          commission: { status: 'disputed', bill_ids: ['matched'] } } }, new Map([['matched', 'disputed']]));
      const cells = [c, cell({ invoice_id: 'unaffected-order', line_id: 'unaffected-line' })];
      const before = structuredClone(cells);
      const r = report(cells, extra);
      const base = cost(r);
      assert.equal(base.status, 'disputed_bill');
      assert.equal(base.bill_review_status, 'disputed');
      assert.deepEqual(base.bill_ids, ['matched']);
      assert.equal(base.cents, null);
      assert.equal(base.signed_cents, null);
      assert.equal(base.confirmed_cents, null);
      assert.equal(base.unreviewed_bill_cents, 0);
      assert.equal(base.cost_evidence, null);
      assert.equal(costStatus(base), 'Missing cost - disputed bill');
      assert.equal(cost(r, 'commission').cents, null, 'The same disputed supplier bill also backs commission');
      const orders = orderCostGroups(r.profitability.rows);
      const disputed = orders.find(order => order.rows.some(row => row.invoice_id === 'order-1'));
      assert.equal(disputed.goodsCents, 2000000);
      assert.equal(disputed.shippingCents, 150000);
      assert.equal(disputed.knownCostCents, 215000, 'Only inbound $50, brokerage $25, bond $75, truck $800 and freight $1200 remain known');
      assert.equal(disputed.costCents, null);
      assert.equal(disputed.grossProductCents, null);
      assert.equal(disputed.profitCents, null);
      assert.equal(orderMetricDetail(disputed, 'gross').components[1].value, null);
      assert.equal(orderMetricDetail(disputed, 'net').value, null);
      const unaffected = orders.find(order => order !== disputed);
      assert.equal(unaffected.costCents, 1225000);
      assert.equal(unaffected.profitCents, 925000);
      assert.equal(r.profitability.totals.known_shipment_cost_cents, 1440000);
      assert.equal(r.profitability.totals.shipment_cost_cents, null);
      assert.equal(r.profitability.totals.shipment_profit_cents, null);
      assert(r.warnings.some(warning => warning.code === 'missing_shipment_cost'));
      assert.deepEqual(cells, before);
    }
  });
  await test('authoritative dispute identities override stale validated supplier evidence', () => {
    for (const rawBill of [false, true]) {
      const c = evidenceCell({ cost_method: 'release', cost_sources: [purchase('matched', 80000, 20000)],
        cost_review: { base_cost: { status: 'validated', bill_ids: ['matched'] } } }, new Map([['matched', 'validated']]));
      const input = { profitability: { reviewed_costs_only: true, cells: [c], estimate_cells: [],
        disputed_bill_ids: rawBill ? [] : ['matched'] },
        periods: rawBill ? [{ from: options.from, to: options.to, stats: { raw_bills: [{ id: 'matched', disputed: true }] } }] : [] };
      const before = structuredClone(input);
      const base = cost(buildProfitabilityCashFlow(input, options));
      assert.equal(base.cents, null);
      assert.equal(base.confirmed_cents, null);
      assert.equal(base.cost_evidence, null);
      assert.equal(base.bill_review_status, 'disputed');
      assert.equal(costStatus(base), 'Missing cost - disputed bill');
      assert.deepEqual(input, before);
    }
  });
  await test('a disputed explicit allocation restores its estimate and preserves other covered cost', () => {
    const c = cell({ cost_coverage: { trucking_cost: { currency: 'USD', estimate_cents: 80000,
      allocations: [
        { id: 'disputed-portion', bill_id: 'held-truck', confirmed: true, actual_cents: 45000, covered_estimate_cents: 40000 },
        { id: 'valid-portion', bill_id: 'valid-truck', confirmed: true, actual_cents: 22000, covered_estimate_cents: 20000 },
      ] } } });
    const before = structuredClone(c);
    const original = report([c]);
    assert.equal(cost(original, 'trucking_cost').cents, 87000);
    assert.equal(original.profitability.totals.shipment_cost_cents, 1232000);
    assert.equal(original.profitability.totals.shipment_profit_cents, 918000);
    const r = report([c], { disputed_bill_ids: ['held-truck'] });
    const truck = cost(r, 'trucking_cost');
    assert.equal(truck.cents, 82000);
    assert.equal(truck.estimated_cents, 60000);
    assert.equal(truck.confirmed_cents, 22000);
    assert.equal(truck.cost_evidence.allocated_cents, 82000);
    assert.deepEqual(truck.cost_evidence.allocations, [{ id: 'valid-portion', bill_id: 'valid-truck', actual_cents: 22000 }]);
    assert.equal(costStatus(truck), 'Actual + estimated remainder');
    assert.equal(r.profitability.totals.shipment_cost_cents, 1227000);
    assert.equal(r.profitability.totals.shipment_profit_cents, 923000);
    assert.equal(r.cash.totals.bank_payments_cents, original.cash.totals.bank_payments_cents);
    assert.deepEqual(c, before);
  });
  await test('cost status preserves unresolved dispute reasons without inventing a bill amount', () => {
    for (const row of [
      { cents: null, bill_review_status: 'disputed' },
      { cents: null, cost_evidence: { bills: [{ review_status: 'disputed' }] } },
      { cents: null, bill_review_status: 'validated', cost_evidence: { bills: [{ review_status: 'disputed' }] } },
    ]) {
      const before = structuredClone(row);
      assert.equal(costStatus(row), 'Missing cost - disputed bill');
      assert.deepEqual(row, before);
    }
    assert.equal(costStatus({ cents: 1000000, bill_review_status: 'disputed' }), 'Bill amount - disputed');
    assert.equal(costStatus({ cents: null, bill_review_status: 'unreviewed' }), 'Missing cost');
    assert.equal(costStatus({ cents: null }), 'Missing cost');
    assert.equal(costStatus({ cents: 0 }), 'No cost applied');
  });
  await test('CNF freight and combined shipping are counted once, never as extra sales', () => {
    for (const combined of [false, true]) {
      const r = report([cell({ transport_revenue: 0, cnf_shipping_included: true, cnf_shipping_cost: 2000,
        goods_profit: 7750, transport_profit: 0, profit: 7750,
        ...(combined ? { trucking_cost: null, freight_cost: null, shipping_combined_share: 2000 } : {}) })]);
      const [g] = orderCostGroups(r.profitability.rows);
      assert.equal(g.goodsCents, 2000000);
      assert.equal(g.shippingCents, 0);
      assert.equal(g.costCents, 1225000);
      assert.equal(g.profitCents, 775000);
      assert.equal(g.grossProductCents, 800000);
      assert.equal(g.shipmentExpenseCents, 25000);
      assert.equal(g.transportProfitCents, 0);
      assert.equal(g.profitCents, g.grossProductCents - g.shipmentExpenseCents + g.transportProfitCents);
      assert.equal(sum(g.costRows.filter(row => row.included_shipping_cost), 'cents'), 200000);
      assert.equal(g.costRows.filter(row => ['trucking_cost', 'freight_cost', 'shipping_combined_share'].includes(row.category)).length, combined ? 1 : 2);
      assert.equal(g.profitCents, r.profitability.totals.shipment_profit_cents);
    }
  });
  await test('multi-line CNF shipment surcharge is transport profit and costs are deducted once', () => {
    const rows = report([cell({ cnf_shipping_included: true, cnf_shipping_cost: 2000,
      transport_revenue: 150, goods_profit: 7750, transport_profit: 150, profit: 7900 }),
      cell({ line_id: 'line-2', cnf_shipping_included: true, cnf_shipping_cost: 2000,
        transport_revenue: 300, goods_profit: 7750, transport_profit: 300, profit: 8050 })]).profitability.rows;
    const [g] = orderCostGroups(rows);
    assert.equal(g.grossProductCents, 1600000);
    assert.equal(g.shipmentExpenseCents, 50000);
    assert.equal(g.transportProfitCents, 45000);
    assert.equal(g.profitCents, 1595000);
    assert.equal(g.profitCents, g.grossProductCents - g.shipmentExpenseCents + g.transportProfitCents);
  });
  await test('history floor removes private bill details and prevents a misleading partial pool rate', () => {
    const c = cell({ cost_method: 'window', cost_sources: [purchase('private', 30000, 6000),
      purchase('visible', 70000, 21000, { bill_date: '2026-11-01' })] });
    const e = costEvidence(c, 'base_cost', new Map(), '2026-11-01');
    assert.equal(e.history_hidden, true);
    assert.equal(e.pool_weight_lb, null);
    assert.equal(e.pool_cost_cents, null);
    assert.equal(e.rate_per_lb, null);
    assert.equal(e.bills.length, 1);
    assert(!JSON.stringify(e).includes('private'));
  });
  await test('history floor also strips bill identifiers embedded in displayed source descriptions', () => {
    const c = cell({ trucking_kind: 'bill', trucking_from: 'bill PRIVATE-TRUCK-123',
      outbound_bills: [{ bill_id: 'private-truck', bill_number: 'PRIVATE-TRUCK-123',
        vendor: 'Private historical vendor', bill_date: '2026-10-01', type: 'trucking', amount: 1600, share: 800 }] });
    const e = costEvidence(c, 'trucking_cost', new Map(), '2026-11-01');
    assert.equal(e.history_hidden, true);
    assert.deepEqual(e.bills, []);
    assert(!JSON.stringify(e).includes('PRIVATE-TRUCK-123'), 'Hidden bill number must not survive in the rendered source text');
  });
  if (process.argv[2] === '--snapshot') await test('saved database replay preserves order sums, purchase evidence and CNF allocations', async () => {
    assert(process.argv[3], 'Supply the local snapshot path');
    const { snapshotDb } = require('./verify-profitability-sales-live');
    const { loadCashProfitability } = require('../src/lib/profitability-cash-source');
    const tables = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
    const source = await loadCashProfitability(snapshotDb(tables, new Map()), { floor: null });
    const r = buildProfitabilityCashFlow({ profitability: source }, { ...options, from: '2026-06-01' });
    const groups = orderCostGroups(r.profitability.rows);
    assert(groups.length > 0);
    assert.equal(sum(groups, 'knownCostCents'), r.profitability.totals.known_shipment_cost_cents);
    const bases = groups.flatMap(g => g.costRows).filter(row => row.category === 'base_cost');
    const averages = bases.filter(row => row.cost_evidence?.allocation_kind === 'purchase_average' && row.cost_evidence.bills.length);
    const matched = bases.filter(row => row.cost_evidence?.allocation_kind === 'release_purchase' && row.cost_evidence.bills.length);
    assert(averages.length > 0, 'Snapshot must exercise purchase-average evidence');
    for (const row of averages) assert.match(costStatus(row), /Estimated.*purchase average/i);
    for (const row of [...averages, ...matched]) {
      assert.equal(row.cost_evidence.allocated_cents, row.cents);
      assert(row.cost_evidence.bills.every(b => b.bill_id && b.bill_number));
    }
    const cnf = groups.filter(g => g.rows.some(row => row.cnf_shipping_included));
    assert(cnf.length > 0, 'Snapshot must exercise CNF orders');
    for (const g of groups) {
      assert.equal(g.knownCostCents, sum(g.costRows, 'cents'));
      if (g.profitCents !== null) assert.equal(g.profitCents, g.goodsCents + g.shippingCents - g.costCents);
    }
    console.log(`Snapshot: ${groups.length} order/release groups; ${averages.length} averages; ${matched.length} matched purchases; ${cnf.length} CNF groups`);
  });
  console.log(`\n${passed} passed; ${failed} failed. Read-only fixtures; no production completeness claim.`);
  if (failed) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });

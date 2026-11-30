// Synthetic regressions plus optional read-only replay of the complete supplied snapshot.
// node scripts/test-cnf-invoice-revenue.js --snapshot <path>
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { transform } = require('sucrase');
require('sucrase/register');
const { buildCells, isTransportLine, nameKey } = require('../src/lib/profitability');
const { assembleProfitability } = require('../src/lib/profitability-assemble');
const { loadProfitabilityInput } = require('../src/lib/profitability-load-server');
const { loadCashProfitability } = require('../src/lib/profitability-cash-source');
const { buildProfitabilityCashFlow } = require('../src/lib/profitability-cash-flow');
const { snapshotDb } = require('./verify-profitability-sales-live');
const { periodBreakdown, blankPeriodRow, addPeriodCell, settlePeriodRow } = require('../src/lib/pnl-period');
const { metricDrilldown } = require('../src/lib/profitability-cash-drilldown');
const cents = value => Math.round(value * 100);
const sum = (rows, field) => rows.reduce((total, row) => total + cents(row[field] || 0), 0);
let passed = 0;
function check(label, fn) { fn(); passed++; console.log('PASS ' + label); }
function fixture(basis, charge, cost, manual = null, missingWeight = false) {
  return buildCells({ invoices: [{ id: 'i', number: 'I', date: '2026-06-30', basis, embedded_transport: manual,
    releases: ['1001-1'], lines: [{ id: 'g', description: 'Paper', qty: 10, unit: missingWeight ? '' : 'lb', unit_price: 100 },
      ...(charge ? [{ id: 't', description: 'Overweight surcharge', qty: 1, unit_price: charge }] : [])] }],
    outbound: { '10011': cost }, costOf: () => ({ base_per_lb: 20, commission_per_lb: 0, method: 'release' }) });
}
for (const basis of ['CNF', 'TRUCKING_INCLUDED', 'EXW']) {
  for (const charge of [0, 150]) {
    check(`${basis}: billed goods and surcharge independent of shipping costs and saved allocations (${charge})`, () => {
      for (const cost of [{ actual: 250 }, { estimate: 400 }, {}]) {
        for (const manual of [null, 300, 2000]) {
          const row = fixture(basis, charge, cost, manual).cells[0];
          assert.equal(row.goods_revenue, 1000); assert.equal(row.transport_revenue, charge);
          assert.equal(row.embedded_transport, 0);
          assert.equal(row.outbound_cost, cost.actual ?? cost.estimate ?? null);
          if (row.outbound_cost !== null) {
            assert.equal(row.profit, 1000 + charge - 200 - row.outbound_cost);
            assert.equal(row.cnf_shipping_cost, basis === 'EXW' ? 0 : row.outbound_cost);
            assert.equal(row.goods_profit, 800 - (basis === 'EXW' ? 0 : row.outbound_cost));
            assert.equal(row.transport_profit, charge - (basis === 'EXW' ? row.outbound_cost : 0));
          }
          else assert.equal(row.complete, false);
        }
      }
    });
  }
}
check('Missing weight does not erase CNF goods; billed freight allocation remains explicitly unknown', () => {
  const row = fixture('CNF', 150, { actual: 250 }, 300, true).cells[0];
  assert.equal(row.goods_revenue, 1000); assert.equal(row.transport_revenue, null); assert.equal(row.complete, false);
  assert.equal(fixture('CNF', 0, {}, 300, true).cells[0].transport_revenue, 0);
});

function reportFor(cells) {
  return buildProfitabilityCashFlow({ profitability: { cells: cells.map(c => ({ ...c, trucking_cost: c.outbound_cost,
    freight_cost: 0, trucking_kind: c.outbound_kind, freight_kind: 'own_transport' })), can_see_margin: true,
    reviewed_costs_only: true } }, { from: '2026-06-01', to: '2026-06-30', currency: 'USD' });
}
check('Weight allocation across products AND invoices, with cent-exact profit breakdowns in both reports', () => {
  const inputs = { invoices: [
    { id: 'i', number: 'I', date: '2026-06-30', basis: 'CNF', releases: ['1001-1'], lines: [
      { id: 'a', description: 'Paper A', qty: 5, unit: 'lb', unit_price: 100 },
      { id: 'b', description: 'Paper B', qty: 3, unit: 'lb', unit_price: 100 },
      { id: 't', description: 'Trucking', qty: 1, unit_price: 20 },
      { id: 'f', description: 'Freight', qty: 1, unit_price: 20 },
      { id: 's', description: 'Shipping surcharge', qty: 1, unit_price: 10.01 }] },
    { id: 'j', number: 'J', date: '2026-06-30', basis: 'CNF', releases: ['1001-1'], lines: [
      { id: 'c', description: 'Paper C', qty: 2, unit: 'lb', unit_price: 100 }] }],
    outbound: { '10011': { estimate: 100.01 } }, costOf: () => ({ base_per_lb: 20, commission_per_lb: 0, method: 'release' }) };
  const cells = buildCells(inputs).cells;
  assert.equal(sum(cells, 'cnf_shipping_cost'), 10001);
  assert.deepEqual(cells.map(c => c.cnf_shipping_cost), [50.01, 30, 20]);
  assert.equal(sum(cells, 'transport_revenue'), 5001);
  assert.equal(sum(cells, 'transport_profit'), 5001);
  assert.equal(sum(cells, 'goods_profit'), 69999);
  assert.equal(sum(cells, 'profit'), 75000);
  const decorated = cells.map(c => ({ ...c, trucking_cost: c.outbound_cost, freight_cost: 0 }));
  const period = settlePeriodRow(decorated.reduce(addPeriodCell, blankPeriodRow('2026-06', 'June')));
  const detail = periodBreakdown(decorated);
  for (const group of ['goods', 'transport']) {
    const categories = detail.categories.filter(c => c.group === group);
    assert.equal(categories.filter(c => c.kind !== 'profit').reduce((n, c) => n + c.cents * (c.kind === 'in' ? 1 : -1), 0),
      detail.total[group === 'goods' ? 'goods_profit' : 'transport_profit']);
  }
  const report = reportFor(cells);
  const total = report.profitability.totals;
  assert.equal(total.goods_profit_cents, period.goods_profit);
  assert.equal(total.transport_profit_cents, period.transport_profit);
  assert.equal(total.shipment_profit_cents, period.profit);
  assert.equal(total.goods_profit_cents + total.transport_profit_cents, total.shipment_profit_cents);
  for (const metric of ['cnf_shipping_cost_cents', 'goods_profit_cents', 'transport_profit_cents']) {
    assert.equal(metricDrilldown(report, 'profitability', metric).matches, true, metric + ' breakdown');
  }
  inputs.outbound['10011'].actual = 120.01;
  const actual = buildCells(inputs).cells;
  assert.equal(sum(actual, 'outbound_cost'), 12001, 'Bill replaces 100.01 estimate, not 220.02');
  assert.equal(sum(actual, 'goods_profit'), 67999);
  assert.equal(sum(actual, 'transport_profit'), 5001);
  assert.equal(reportFor(actual).profitability.totals.shipment_profit_cents, 73000);
});
check('CNF separate freight still compares customer charges with shipping costs', () => {
  const cells = buildCells({ invoices: [{ id: 's', date: '2026-06-30', basis: 'CNF', effective_terms: 'CNF_SEPARATE', releases: ['1001-1'], lines: [
    { id: 'g', description: 'Paper', qty: 10, unit: 'lb', unit_price: 100 },
    { id: 't', description: 'Freight', qty: 1, unit_price: 150 }] }],
    outbound: { '10011': { actual: 100 } }, costOf: () => ({ base_per_lb: 20, commission_per_lb: 0, method: 'release' }) }).cells;
  assert.equal(cells[0].goods_profit, 800); assert.equal(cells[0].transport_profit, 50);
  assert.equal(cells[0].cnf_shipping_cost, 0); assert.equal(cells[0].profit, 850);
});
check('Missing included freight leaves product profit unknown; no invented zero cost', () => {
  const cells = fixture('CNF', 150, {}).cells;
  assert.equal(cells[0].cnf_shipping_cost, null); assert.equal(cells[0].goods_profit, null);
  assert.equal(cells[0].transport_profit, 150); assert.equal(reportFor(cells).profitability.totals.shipment_profit_cents, null);
});
check('Multiple shipping lines and goods lines reconcile to customer charges, not carrier costs', () => {
  const report = buildCells({ invoices: [{ id: 'i', date: '2026-06-30', basis: 'CNF', embedded_transport: 800, releases: ['1001-1'], lines: [
    { id: 'a', description: 'Paper A', qty: 1, unit: 'lb', unit_price: 100 },
    { id: 'b', description: 'Paper B', qty: 2, unit: 'lb', unit_price: 100 },
    { id: 't', description: 'Trucking', qty: 1, unit_price: 200 },
    { id: 's', description: 'Surcharge', qty: 1, unit_price: 50.01 },
    { id: 'd', description: 'Discount', qty: 1, unit_price: -10 },
  ] }], outbound: { '10011': { actual: 180 } } });
  assert.equal(sum(report.cells, 'goods_revenue'), 29000);
  assert.equal(sum(report.cells, 'transport_revenue'), 25001);
  assert.equal(sum(report.cells, 'outbound_cost'), 18000);
});

function previousAssembler() {
  const root = path.resolve(__dirname, '..');
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} }; cache.set(file, module);
    const source = execFileSync('git', ['show', 'b984f14b:' + file], { cwd: root, encoding: 'utf8' });
    const code = transform(source, { transforms: ['imports'] }).code;
    new Function('require', 'module', 'exports', code)(specifier => {
      const resolved = path.posix.join(path.posix.dirname(file), specifier) + (specifier.endsWith('.js') ? '' : '.js');
      return ['src/lib/profitability.js', 'src/lib/profitability-assemble.js'].includes(resolved) ? load(resolved) : require(path.join(root, resolved));
    }, module, module.exports);
    return module.exports;
  }
  return load('src/lib/profitability-assemble.js').assembleProfitability;
}

async function replay(file) {
  const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
  const db = snapshotDb(snapshot, new Map());
  const loaded = await loadProfitabilityInput(db);
  assert(!loaded.setup_needed && !loaded.billsNote && !loaded.whNote);
  const before = previousAssembler()(loaded.input);
  const after = assembleProfitability(loaded.input);
  const source = await loadCashProfitability(db, { floor: null });
  const report = buildProfitabilityCashFlow({ profitability: source }, { from: '2019-01-01', to: '2030-12-31', currency: 'USD' });
  const kinds = new Map((loaded.input.nameKinds || []).map(row => [row.name_key, row.kind]));
  let cnf = 0, changed = 0, checked = 0;
  const incompleteShipping = new Set();
  const monthly = {};
  for (const invoice of after.by_invoice) {
    const rows = after.cells.filter(row => row.invoice_id === invoice.key);
    const old = before.cells.filter(row => row.invoice_id === invoice.key);
    const items = loaded.input.items.filter(row => row.invoice_id === invoice.key);
    let goods = 0, shipping = 0;
    for (const item of items) {
      const amount = cents((Number(item.quantity) || 0) * (Number(item.unit_price) || 0));
      const description = String(item.wave_product_name || item.description || '').trim();
      const kind = kinds.get(nameKey(description));
      if (kind === 'transport' || kind !== 'goods' && isTransportLine(description)) shipping += amount;
      else goods += amount;
    }
    assert.equal(sum(rows, 'goods_revenue'), goods, invoice.label + ': goods must equal invoiced goods, after discounts');
    if (rows.every(row => row.transport_revenue !== null)) assert.equal(sum(rows, 'transport_revenue'), shipping, invoice.label + ': billed shipping');
    else assert(after.unallocated.some(row => row.invoice_id === invoice.key && row.what === 'transport_revenue'), 'Missing shipping allocation must be explicit');
    for (const row of rows) {
      const prior = old.find(item => item.line_id === row.line_id && item.release === row.release);
      assert(prior, 'Source population unchanged');
      for (const key of ['outbound_cost', 'trucking_cost', 'freight_cost', 'brokerage', 'bonded', 'inbound_allowance']) assert.equal(row[key], prior[key], invoice.label + ': non-supplier cost changed: ' + key);
      if (prior.goods_profit !== null && prior.transport_profit !== null) {
        if (row.goods_profit !== null && row.transport_profit !== null) {
          // Supplier origin isolation is independently verified by the origin suite.
          // It may change product/commission cost, but not add/remove other profit.
          const supplierDelta = cents(row.base_cost) + cents(row.commission) - cents(prior.base_cost) - cents(prior.commission);
          assert(Math.abs(cents(row.profit) - (cents(prior.profit) - supplierDelta)) <= 1, invoice.label + ': unexplained total profit change');
        }
        else {
          assert(row.base_cost === null || row.commission === null || row.cnf_shipping_included && row.cnf_shipping_cost === null && !row.shipping_total_resolved, invoice.label + ': missing cost must explain unknown profit');
          incompleteShipping.add(invoice.label);
        }
      }
      for (const category of ['goods_revenue', 'transport_revenue']) {
        const actual = report.profitability.rows.find(item => item.invoice_id === row.invoice_id && item.line_id === row.line_id && (item.release || '') === (row.release_raw || row.release || '') && item.category === category);
        assert(actual, invoice.label + ': new report row missing');
        assert.equal(actual.cents, row[category] === null ? null : cents(row[category]), invoice.label + ': reports disagree');
      }
      if (row.invoice_date >= '2026-06-01' && row.invoice_date <= '2026-11-30' && row.goods_profit !== null && row.transport_profit !== null) {
        const detail = report.profitability.rows.filter(item => item.invoice_id === row.invoice_id && item.line_id === row.line_id && (item.release || '') === (row.release_raw || row.release || ''));
        assert(detail.every(item => item.cents !== null), invoice.label + ': known cost became missing');
        assert.equal(detail.reduce((n, item) => n + item.signed_cents, 0), cents(row.profit), invoice.label + ': actual new-report cost breakdown differs from legacy profit');
      }
    }
    if (['CNF', 'TRUCKING_INCLUDED'].includes(invoice.invoice.basis)) cnf++;
    if (sum(rows, 'goods_revenue') !== sum(old, 'goods_revenue')) changed++;
    checked++;
    const month = invoice.invoice.date.slice(0, 7);
    const bucket = monthly[month] ||= { goods: 0, billedShipping: 0, oldGoods: 0, oldShipping: 0, invoiceLines: 0 };
    bucket.goods += goods; bucket.billedShipping += shipping;
    bucket.oldGoods += sum(old, 'goods_revenue'); bucket.oldShipping += sum(old, 'transport_revenue');
    bucket.invoiceLines += goods + shipping;
    if (invoice.label === 'AMERICA 1758') {
      assert.equal(goods, 643160); assert.equal(shipping, 15000); assert.equal(sum(rows, 'outbound_cost'), 145000);
      assert.equal(sum(rows, 'product_net_revenue'), 498160);
      assert.equal(sum(rows, 'base_cost'), 242295); assert.equal(sum(rows, 'commission'), 23866);
      assert(rows.every(row => row.cost_origin === 'HOUSTON'));
      assert.equal(sum(rows, 'goods_profit'), 130719); assert.equal(sum(rows, 'transport_profit'), 15000);
      assert.equal(sum(rows, 'profit'), 145719);
      const actual = reportFor(rows).profitability.totals;
      assert.equal(actual.goods_profit_cents, 130719); assert.equal(actual.transport_profit_cents, 15000);
      assert.equal(actual.shipment_profit_cents, 145719);
      console.log('ELITE PAPER snapshot with Texas-only supplier pool: billed 6581.60; included shipping 1450.00; products after shipping 4981.60; product profit 1307.19 + shipping profit 150.00 = 1457.19');
    }
  }
  console.log(JSON.stringify({ readOnly: true, snapshotInvoices: snapshot.accounting_invoices.length, checkedInvoices: checked, cnfOrIncludedInvoices: cnf, reclassifiedInvoices: changed,
    incompleteShipping: [...incompleteShipping], monthly: Object.fromEntries(Object.entries(monthly).filter(([month]) => month >= '2026-06' && month <= '2026-11')) }, null, 2));
  console.log('PASS all supplied invoice revenue, all CNF invoices, old/new report parity, unchanged non-supplier costs and supplier-adjusted profit');
}
const file = process.argv[2] === '--snapshot' ? process.argv[3] : null;
(file ? replay(file) : Promise.resolve()).then(() => console.log(`${passed} synthetic CNF tests passed.`)).catch(error => { console.error(error); process.exitCode = 1; });

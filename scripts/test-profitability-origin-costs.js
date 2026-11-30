// Pure origin regressions and optional read-only snapshot replay. No remote reads or writes.
// node scripts/test-profitability-origin-costs.js --snapshot ../qa/profitability-sales-2026-11-30/snapshot.json
const assert = require('node:assert/strict');
const fs = require('node:fs');
require('sucrase/register');
const { supplierCostOrigin, releaseOrigin, nameKey } = require('../src/lib/profitability');
const { assembleProfitability } = require('../src/lib/profitability-assemble');
let passed = 0;
function test(name, run) { run(); passed++; console.log('PASS ' + name); }
function fixture() {
  const descriptions = ['Texas Paper (LBS)', 'Cambridge Paper (LBS)', 'Paper (LBS)'];
  return {
    invoices: [{ id: 'mixed', invoice_number: 'MIXED-1101', invoice_date: '2026-11-15', currency: 'USD',
      record_status: 'active', release_number: '1002-1170 / 1001-1607' }],
    items: [{ id: 'line', invoice_id: 'mixed', wave_product_name: 'Stock Paper', quantity: 40000, unit_price: 0.5 }],
    groups: [{ id: 'paper', display_name: 'Paper', active: true }],
    groupNames: [{ group_id: 'paper', source: 'invoice', name_key: nameKey('Stock Paper'), raw_name: 'Stock Paper' },
      ...descriptions.map(description => ({ group_id: 'paper', source: 'bill', name_key: nameKey(description), raw_name: description }))],
    nameUnits: [{ name_key: nameKey('Stock Paper'), unit: 'lb' }],
    lineReleasePounds: [{ invoice_item_id: 'line', release_key: '10021170', pounds: 10000 },
      { invoice_item_id: 'line', release_key: '10011607', pounds: 30000 }],
    terms: [{ invoice_id: 'mixed', basis: 'EXW', shipping_terms: 'OWN_TRANSPORT' }],
    bills: descriptions.map((description, i) => ({ id: 'bill-' + i, bill_number: 'NEX-' + i,
      vendor_name: 'NexPac Corporation', bill_date: '2026-11-01', bill_type: 'supplier', record_status: 'active', release_number: null })),
    billLines: descriptions.map((description, i) => ({ id: 'purchase-' + i, bill_id: 'bill-' + i,
      description, line_kind: 'item', qty: 50000, unit: 'lb', cost_amount: [5000, 15000, 50000][i],
      commission_amount: [500, 1500, 5000][i] })),
  };
}
function cells(input) { return assembleProfitability(input).cells; }
function origin(rows, value) { return rows.find(row => row.cost_origin === value); }
function billIds(row) { return [...new Set(row.cost_sources.map(source => source.bill_id))]; }

test('release prefixes retain their existing Texas/Houston and Canada meanings', () => {
  assert.equal(releaseOrigin('1002-1170', '').origin, 'HOUSTON');
  assert.equal(releaseOrigin('1001-1607', '').origin, 'CANADA');
  assert.equal(releaseOrigin('1003-10', '').origin, '');
});
test('supplier location uses explicit description or release evidence, never vendor identity', () => {
  for (const description of ['Texas Paper (LBS)', 'Release Paper (TEX)', 'Houston Paper'])
    assert.equal(supplierCostOrigin({ description }), 'HOUSTON');
  for (const description of ['Cambridge Paper (LBS)', 'Release Paper (CAM)', 'Canada Paper', 'Canadian Paper'])
    assert.equal(supplierCostOrigin({ description }), 'CANADA');
  assert.equal(supplierCostOrigin({ description: 'Paper', release: '1002-1 / 1002-2' }), 'HOUSTON');
  assert.equal(supplierCostOrigin({ description: 'Paper', release: '1001-1' }), 'CANADA');
  for (const line of [
    { description: 'Paper', vendor: 'Texas Supplier' },
    { description: 'Paper', vendor: 'Canadian Supplier' },
    { description: 'Texas / Cambridge Paper' },
    { description: 'Texas Paper', release: '1001-1' },
    { description: 'Cambridge Paper', release: '1002-1' },
    { description: 'Paper', release: '1002-1 / 1001-1' },
    { description: 'Paper', release: '1003-1' },
  ]) assert.equal(supplierCostOrigin(line), '', JSON.stringify(line));
});
test('one mixed-origin invoice costs each release independently, including commission', () => {
  const input = fixture(), before = structuredClone(input), rows = cells(input);
  assert.equal(rows.length, 2);
  const tx = origin(rows, 'HOUSTON'), ca = origin(rows, 'CANADA');
  assert.equal(tx.base_cost, 1000);
  assert.equal(tx.commission, 100);
  assert.equal(tx.goods_revenue, 5000);
  assert.equal(ca.base_cost, 9000);
  assert.equal(ca.commission, 900);
  assert.equal(ca.goods_revenue, 15000);
  assert.deepEqual(billIds(tx), ['bill-0']);
  assert.deepEqual(billIds(ca), ['bill-1']);
  assert.equal(tx.cost_method, 'window');
  assert.equal(ca.cost_method, 'window');
  assert.deepEqual(input, before);
});
test('missing matching pool stays unknown despite a linked opposite or unlocated supplier', () => {
  for (const [missingBill, target] of [['bill-0', 'HOUSTON'], ['bill-1', 'CANADA']]) {
    const input = fixture(); input.bills = input.bills.filter(b => b.id !== missingBill);
    const row = origin(cells(input), target);
    assert.equal(row.base_cost, null);
    assert.equal(row.commission, null);
    assert.equal(row.goods_profit, null);
    assert.deepEqual(row.cost_sources, []);
    assert.equal(row.cost_missing_reason, 'no linked supplier purchases with matching release origin');
    assert(row.goods_revenue > 0);
  }
});
test('unmapped, absent and unresolved mixed releases do not guess a supplier pool', () => {
  for (const release of ['', '1003-1', '1002-1170 / 1001-1607']) {
    const input = fixture(); input.invoices[0].release_number = release; input.lineReleasePounds = [];
    const [row] = cells(input);
    assert.equal(row.cost_origin, null);
    assert.equal(row.base_cost, null);
    assert.deepEqual(row.cost_sources, []);
    assert.equal(row.cost_missing_reason, 'release origin is unknown; supplier pool not selected');
  }
});
test('per-sale and product manual fallbacks remain available without a matching pool', () => {
  for (const useLine of [false, true]) {
    const input = fixture(); input.bills = input.bills.filter(b => b.id !== 'bill-1');
    input.groupCosts = [{ group_id: 'paper', cost_per_lb: 0.4, commission_per_lb: 0.02 }];
    if (useLine) input.lineCosts = [{ invoice_item_id: 'line', cost_per_lb: 0.5, commission_per_lb: 0.03 }];
    const rows = cells(input), ca = origin(rows, 'CANADA');
    assert.equal(ca.cost_method, 'manual');
    assert.equal(ca.cost_level, useLine ? 'sale' : 'product default');
    assert.equal(ca.base_cost, useLine ? 15000 : 12000);
    assert.equal(ca.commission, useLine ? 900 : 600);
    assert.deepEqual(ca.cost_sources, []);
    assert.equal(origin(rows, 'HOUSTON').base_cost, 1000, 'Current matching purchases still precede manual costs');
  }
  const input = fixture(); input.invoices[0].release_number = '';
  input.lineCosts = [{ invoice_item_id: 'line', cost_per_lb: 0.4, commission_per_lb: 0 }];
  assert.equal(cells(input)[0].base_cost, 16000);
  assert.equal(cells(input)[0].cost_origin, null);
});
test('last-purchase and earliest-assumption fallback never cross the origin boundary', () => {
  for (const [date, method] of [['2026-01-01', 'last_purchase'], ['2027-01-01', 'assumed_earliest']]) {
    const input = fixture(); input.bills[1].bill_date = date;
    const ca = origin(cells(input), 'CANADA');
    assert.equal(ca.cost_method, method);
    assert.equal(ca.base_cost, 9000);
    assert.deepEqual(billIds(ca), ['bill-1']);
    if (method === 'assumed_earliest') {
      input.lineCosts = [{ invoice_item_id: 'line', cost_per_lb: 0.4, commission_per_lb: 0 }];
      assert.equal(origin(cells(input), 'CANADA').cost_method, 'manual');
    }
  }
});
test('matching releases cannot override contradictory supplier location evidence', () => {
  const input = fixture(); input.bills[1].release_number = '1002-1170';
  const rows = cells(input);
  assert.equal(origin(rows, 'HOUSTON').base_cost, 1000);
  assert.deepEqual(billIds(origin(rows, 'HOUSTON')), ['bill-0']);
  assert.equal(origin(rows, 'CANADA').base_cost, null);
  input.bills[0].release_number = '1002-1170';
  assert.equal(origin(cells(input), 'HOUSTON').cost_method, 'release');
});
test('unknown cost in the correct pool remains unknown instead of borrowing the other price', () => {
  const input = fixture(); input.billLines[0].cost_amount = null;
  const tx = origin(cells(input), 'HOUSTON');
  assert.equal(tx.base_cost, null);
  assert(tx.flags.includes('purchase_line_without_cost'));
  assert.deepEqual(billIds(tx), ['bill-0']);
  assert.equal(origin(cells(input), 'CANADA').base_cost, 9000);
});
test('free purchases are zero only for their own origin', () => {
  const input = fixture(); input.bills = [input.bills[0]]; input.billLines[0].cost_amount = 0;
  input.freeBillNames = [{ name_key: nameKey(input.billLines[0].description), active: true }];
  const rows = cells(input);
  assert.equal(origin(rows, 'HOUSTON').base_cost, 0);
  assert.equal(origin(rows, 'CANADA').base_cost, null);
});
test('kept-yard supplier rates and sold-unit manual fallback use the same origin boundary', () => {
  const input = fixture();
  input.items[0] = { ...input.items[0], wave_product_name: 'Obsolete Vinyl', quantity: 400, unit_price: 10 };
  input.nameUnits = [{ name_key: nameKey('Obsolete Vinyl'), unit: 'yd', keep_unit: true }];
  input.groupNames[0] = { ...input.groupNames[0], name_key: nameKey('Obsolete Vinyl'), raw_name: 'Obsolete Vinyl' };
  input.lineReleasePounds[0].pounds = 250; input.lineReleasePounds[1].pounds = 750;
  for (const [i, description] of ['Texas Obsoletes (YDS)', 'Cambridge Obsoletes (YDS)', 'Obsoletes (YDS)'].entries()) {
    input.billLines[i] = { ...input.billLines[i], description, qty: 1000, unit: 'yd', cost_amount: [2000, 5000, 9000][i], commission_amount: 0 };
    input.groupNames[i + 1] = { ...input.groupNames[i + 1], name_key: nameKey(description), raw_name: description };
  }
  const rows = cells(input);
  assert.equal(origin(rows, 'HOUSTON').base_cost, 200);
  assert.equal(origin(rows, 'CANADA').base_cost, 1500);
  assert.equal(origin(rows, 'CANADA').sold_qty, 300);
  input.bills = input.bills.filter(b => b.id !== 'bill-1');
  input.lineCosts = [{ invoice_item_id: 'line', cost_per_lb: 3, cost_unit: 'sold_unit', commission_per_lb: 99 }];
  const ca = origin(cells(input), 'CANADA');
  assert.equal(ca.cost_method, 'manual'); assert.equal(ca.base_cost, 900); assert.equal(ca.commission, 0);
  input.lineCosts[0].cost_unit = 'lb';
  assert.equal(origin(cells(input), 'CANADA').base_cost, null, 'Per-pound manual cost is not reinterpreted as a yard rate');
});
test('target pool metadata survives missing weights without inventing a cost', () => {
  const input = fixture(); input.invoices[0].release_number = '1002-1170'; input.nameUnits = [];
  const [row] = cells(input);
  assert.equal(row.cost_origin, 'HOUSTON'); assert.equal(row.base_cost, null);
});

async function main() {
  if (process.argv[2] === '--snapshot') {
    assert(process.argv[3], 'Supply the local snapshot path');
    const { snapshotDb } = require('./verify-profitability-sales-live');
    const { loadProfitabilityInput } = require('../src/lib/profitability-load-server');
    const snapshot = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
    const loaded = await loadProfitabilityInput(snapshotDb(snapshot, new Map()));
    assert(!loaded.setup_needed && !loaded.billsNote && !loaded.whNote);
    const report = assembleProfitability(loaded.input);
    const bills = new Map(loaded.input.bills.map(b => [b.id, b]));
    test('supplier selection does not change invoice revenue, weights or shipping allocations', () => {
      const withoutPurchases = assembleProfitability({ ...loaded.input, billLines: [] });
      const fields = ['invoice_id', 'line_id', 'release', 'pounds', 'goods_revenue', 'transport_revenue',
        'inbound_allowance', 'brokerage', 'bonded', 'outbound_cost', 'trucking_cost', 'freight_cost',
        'shipping_other', 'shipping_combined_share', 'cnf_shipping_cost'];
      const project = row => Object.fromEntries(fields.map(field => [field, row[field]]));
      assert.deepEqual(report.cells.map(project), withoutPurchases.cells.map(project));
    });
    test('saved snapshot has no unknown or opposite-origin supplier evidence in any cost cell', () => {
      let checked = 0, missing = 0, manual = 0;
      for (const row of report.cells) {
        if (row.base_cost === null) missing++;
        if (row.cost_method === 'manual') manual++;
        for (const source of row.cost_sources) {
          const sourceOrigin = supplierCostOrigin({ description: source.description, release: bills.get(source.bill_id)?.release_number });
          assert(['HOUSTON', 'CANADA'].includes(row.cost_origin));
          assert.equal(sourceOrigin, row.cost_origin, `${row.invoice} / ${row.release_raw}: ${source.description}`);
          checked++;
        }
      }
      assert(checked > 0);
      console.log(`Snapshot: ${report.cells.length} cells, ${checked} supplier references checked, ${missing} missing costs, ${manual} manual costs`);
      for (const invoice of ['AMERICA 1766', 'AMERICA 1792']) {
        console.log(JSON.stringify(report.cells.filter(c => c.invoice === invoice).map(c => ({ invoice: c.invoice,
          release: c.release_raw, origin: c.cost_origin, product: c.description, cost: c.base_cost,
          sources: [...new Set(c.cost_sources.map(s => s.description))] }))));
      }
    });
  }
  console.log(`\n${passed} origin-cost regressions passed. No production writes.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });

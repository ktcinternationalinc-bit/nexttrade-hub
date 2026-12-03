const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const load = name => import('data:text/javascript;base64,' + Buffer.from(fs.readFileSync(path.join(__dirname, '../src/lib/' + name + '.js'), 'utf8')).toString('base64'));
const clone = value => JSON.parse(JSON.stringify(value));
const source = 'nextrade-live';
let count = 0;
const test = (name, fn) => { fn(); console.log('ok ' + ++count + ' - ' + name); };
const sum = (rows, getter) => rows.reduce((total, row) => total + getter(row), 0);

(async () => {
  const { buildProfitabilityInboundCosts } = await load('profitability-inbound-costs');
  const { projectInboundOrderCosts } = await load('profitability-inbound-project');
  function fixture(status = 'validated') {
    const receipts = [{ source, id: '7', state: 'present', read_complete: true, is_draf: 0, warehouse: { name: 'USA' },
      logs: [{ id: '71', weight: 20000, out_count: 1, out_order_id: '101', out_release_number: '1002-1159', out_status: 'shipped',
        out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0, is_scan_out: 1 },
      { id: '72', weight: 20000, out_count: 0, is_scan_out: 0 }] }];
    const allocations = [{ id: 'a', source, receipt_id: '7', bill_id: 'b1', bill_line_id: 'bl1', component: 'inbound_trucking', currency: 'USD',
      amount_cents: 90000, covered_weight_lb: 20000, coverage_kind: 'partial_weight', bill_status: status, approved: true }];
    const calculated = buildProfitabilityInboundCosts({ receipts, allocations });
    const cells = [1, 2, 3].map((n, index) => ({ invoice_id: 'i' + n, line_id: 'l' + n, invoice_date: index ? '2026-07-01' : '2026-06-24',
      release: '10021159', pounds: [1000, 2000, 4000][index], product_net_revenue: 1000, base_cost: 400, commission: 20,
      inbound_allowance: [20, 40, 80][index], brokerage: 0, bonded: 10, goods_revenue: 1000, transport_revenue: 150,
      transport_profit: 100, goods_profit: 500, complete: false, flags: [] }));
    return { cells, source, warehouseRows: [{ source, section: 'main', order_id: 101, release_number: '1002-1159', conflict: false,
      shipped_date: '2026-06-24', status: 'shipped' }], proofs: [{ source, order_id: '101', usable_for_costing: true, read_id: 4,
      generated_at: '2026-12-03T14:00:00Z', checked_at: '2026-12-03T14:00:01Z', order: { section: 'main', release_number: '1002-1159',
        shipped_date: '2026-06-24', status: 'shipped', links: [{ receipt_id: '7', scan_in_id: '71' }] } }],
      calculated, bills: [{ id: 'b1', bill_number: 'F-14488', bill_date: '2026-06-01', vendor_name: 'Synthetic carrier', validation_status: status }] };
  }
  test('partial sold receipt: $450 bill + $200 estimate = $650, not whole $900 bill', () => {
    const result = projectInboundOrderCosts(fixture());
    assert.equal(result.orders[0].applied, true); assert.equal(result.orders[0].amount_cents, 65000);
    assert.equal(sum(result.cells, c => Math.round(c.inbound_allowance * 100)), 65000);
    assert.equal(sum(result.cells, c => c.inbound_receipt_cost.confirmed_cents), 45000);
    assert.equal(sum(result.cells, c => c.inbound_receipt_cost.estimated_cents), 20000);
  });
  test('original scan-in pounds are cost denominator, invoice pounds only display allocation', () => {
    const input = fixture(), a = projectInboundOrderCosts(input);
    input.cells.forEach(c => { c.pounds *= 3; }); const b = projectInboundOrderCosts(input);
    assert.deepEqual(a.cells.map(c => c.inbound_allowance), b.cells.map(c => c.inbound_allowance));
    assert.equal(b.cells[0].inbound_receipt_cost.original_scan_in_weight_lb, 20000);
  });
  test('estimated and actual cents each conserve separately across months and product lines', () => {
    const result = projectInboundOrderCosts(fixture());
    assert.equal(sum(result.cells, c => c.cost_evidence.inbound_allowance.allocations[0].actual_cents), 45000);
    const june = result.cells.filter(c => c.invoice_date.startsWith('2026-06'));
    const july = result.cells.filter(c => c.invoice_date.startsWith('2026-07'));
    assert.equal(sum([...june, ...july], c => c.inbound_receipt_cost.amount_cents), 65000);
  });
  test('pending bill is provisional, does not become confirmed or added on top of estimate', () => {
    const result = projectInboundOrderCosts(fixture('unreviewed'));
    assert.equal(sum(result.cells, c => c.inbound_receipt_cost.unreviewed_cents), 45000);
    assert.equal(sum(result.cells, c => c.inbound_receipt_cost.confirmed_cents), 0);
    assert.equal(sum(result.cells, c => c.inbound_receipt_cost.amount_cents), 65000);
  });
  test('validation changes status, not profit or cost', () => {
    const a = projectInboundOrderCosts(fixture('unreviewed')), b = projectInboundOrderCosts(fixture('validated'));
    assert.deepEqual(a.cells.map(c => [c.inbound_allowance, c.profit]), b.cells.map(c => [c.inbound_allowance, c.profit]));
  });
  test('RTM reservation is billed part only, not estimate and not unsold stock', () => {
    const result = projectInboundOrderCosts(fixture());
    assert.equal(sum(result.cells, c => sum(c.rtm_cost_coverage.inbound_allowance, p => p.represented_cents)), 45000);
    assert.equal(new Set(result.cells.flatMap(c => c.rtm_cost_coverage.inbound_allowance.map(p => p.id))).size, 3);
  });
  test('stock funding reserves only its $450 billed share, not the $200 stock estimate', () => {
    const result = projectInboundOrderCosts(fixture());
    assert.equal(result.stock_sources.length, 1);
    assert.equal(result.stock_sources[0].remaining_cents, 45000);
    assert.deepEqual(result.stock_sources[0].scan_ids, ['72']);
    assert.equal(result.stock_sources[0].status, 'receipt_inventory_snapshot');
  });
  test('unknown/failed order proof cannot authorize stock funding', () => {
    const input = fixture(); input.proofs[0].usable_for_costing = false;
    assert.deepEqual(projectInboundOrderCosts(input).stock_sources, []);
  });
  test('in-house and unresolved pallet costs never masquerade as stock', () => {
    for (const disposition of ['in_house', 'unresolved']) {
      const input = fixture(); input.calculated.receipts[0].shares[1].disposition = disposition;
      assert.deepEqual(projectInboundOrderCosts(input).stock_sources, []);
    }
  });
  test('CNF/transport/customer sales untouched; goods profit recalculated from component costs', () => {
    const input = fixture(), result = projectInboundOrderCosts(input);
    result.cells.forEach((cell, index) => {
      assert.equal(cell.goods_revenue, input.cells[index].goods_revenue);
      assert.equal(cell.transport_revenue, 150); assert.equal(cell.transport_profit, 100);
      assert.equal(Math.round(cell.goods_profit * 100), 57000 - Math.round(cell.inbound_allowance * 100));
      assert.equal(Math.round(cell.profit * 100), Math.round(cell.goods_profit * 100) + 10000);
    });
  });
  test('comparison explicitly reconstructed, not fabricated original frozen estimate', () => {
    const input = fixture(), result = projectInboundOrderCosts(input);
    assert.deepEqual(result.cells.map(c => c.inbound_receipt_cost.estimate_comparison_cents), [2000, 4000, 8000]);
    assert.ok(result.cells.every(c => c.inbound_receipt_cost.estimate_comparison_kind === 'reconstructed_current_rules'));
  });
  const failures = {
    'missing proof': input => { input.proofs = []; },
    'failed or changed proof': input => { input.proofs[0].usable_for_costing = false; },
    'other source': input => { input.warehouseRows[0].source = 'nextrade-staging'; },
    'obsolete identity collision': input => { input.warehouseRows.push({ ...input.warehouseRows[0], section: 'obsolete' }); },
    'warehouse conflict': input => { input.warehouseRows[0].conflict = true; },
    'changed release': input => { input.proofs[0].order.release_number = '1002-9999'; },
    'order no longer shipped': input => { input.warehouseRows[0].status = 'loading'; },
    'missing pallet': input => { input.proofs[0].order.links.push({ receipt_id: '8', scan_in_id: '81' }); },
    'missing product weight': input => { input.cells[0].pounds = null; },
    'kept yards needs explicit presentation policy': input => { input.cells[0].keep_unit = true; },
    'duplicate invoice cell': input => { input.cells.push(clone(input.cells[0])); },
    'restricted bill source': input => { input.bills = []; },
    'no reviewed bill mappings': input => { input.calculated.orders[0].shares.forEach(s => { s.bills = []; }); },
    'cost conservation failure': input => { input.calculated.orders[0].inbound_allowance_cents++; },
  };
  for (const [name, change] of Object.entries(failures)) test(name + ' preserves estimates with reason', () => {
    const input = fixture(); change(input); const result = projectInboundOrderCosts(input);
    assert.equal(result.orders[0].applied, false); assert.ok(result.orders[0].flags.length);
    assert.deepEqual(result.cells.map(c => c.inbound_allowance), input.cells.map(c => c.inbound_allowance));
    assert.ok(result.cells.every(c => !c.rtm_cost_coverage.inbound_allowance));
  });
  test('line order does not change cent rounding', () => {
    const input = fixture(), a = projectInboundOrderCosts(input); input.cells.reverse(); const b = projectInboundOrderCosts(input);
    for (const cell of a.cells) assert.equal(cell.inbound_allowance, b.cells.find(c => c.line_id === cell.line_id).inbound_allowance);
  });
  test('input is not mutated', () => { const input = fixture(), before = clone(input); projectInboundOrderCosts(input); assert.deepEqual(input, before); });
  console.log(`${count}/${count} PASS`);
})().catch(error => { console.error(error); process.exitCode = 1; });

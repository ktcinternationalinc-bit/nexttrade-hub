// Isolated fixtures only: node scripts/test-profitability-inbound-costs.cjs
// No credentials, database, network, application imports, or generated files.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src/lib/profitability-inbound-costs.js'), 'utf8');
const moduleReady = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const stock = (id, weight, extra = {}) => ({ id, weight, unit: 'W', is_scan_out: 0, out_count: 0,
  out_order_id: null, out_release_number: null, out_status: null, out_in_house: null, out_draft: null, ...extra });
const sold = (id, weight, order = 'order-1', extra = {}) => stock(id, weight, {
  is_scan_out: 1, out_count: 1, out_order_id: order, out_release_number: '1002-' + order,
  out_status: 'shipped', out_shipped_date: '2026-06-24 06:28:00', out_in_house: 0, out_draft: 0, ...extra });
const receipt = (id, logs, extra = {}) => ({ source: 'nt-live', id, state: 'present', read_complete: true,
  is_draf: 0, warehouse: { name: 'USA' }, logs, ...extra });
const allocation = (receiptId, weight, amount = 90000, extra = {}) => ({ id: 'allocation-' + receiptId,
  source: 'nt-live', receipt_id: receiptId, bill_id: 'bill-' + receiptId, bill_line_id: 'line-' + receiptId,
  component: 'inbound_trucking', currency: 'USD', amount_cents: amount, covered_weight_lb: weight,
  coverage_kind: 'full_receipt', bill_status: 'validated', approved: true, ...extra });
const sum = (rows, field) => rows.reduce((total, row) => total + (row[field] ?? 0), 0);
const near = (actual, expected) => assert(Math.abs(actual - expected) < 0.000001, `${actual} != ${expected}`);
const hasFlag = (result, code) => result.flags.some(flag => flag.code === code);

function invariant(result) {
  const all = result.receipts.flatMap(row => row.shares);
  assert.equal(result.totals.allocated_cents, sum(all, 'allocated_cents'));
  assert.equal(result.totals.allocated_cents, sum(result.allocations.filter(row => row.applied), 'amount_cents'));
  for (const rec of result.receipts) {
    assert.equal(rec.allocated_cents, sum(rec.shares, 'allocated_cents'));
    assert.equal(sum(Object.values(rec.portions), 'allocated_cents'), rec.allocated_cents);
    assert.equal(sum(rec.allocations.filter(row => row.applied), 'amount_cents'), rec.allocated_cents);
    for (const bill of rec.allocations.filter(row => row.applied)) {
      const evidence = rec.shares.flatMap(row => row.bills).filter(row => row.allocation_key === bill.key);
      assert.equal(sum(evidence, 'allocated_cents'), bill.amount_cents);
      near(sum(evidence, 'covered_weight_lb'), bill.covered_weight_lb);
    }
  }
  for (const row of [...all, ...result.receipts, ...result.orders, result.totals]) {
    assert.equal(row.confirmed_cents + row.unreviewed_cents, row.allocated_cents);
    if (row.inbound_allowance_cents !== null) {
      assert.equal(row.inbound_allowance_cents, row.allocated_cents - row.exempt_allocated_cents + row.remaining_estimate_cents);
    }
  }
  assert.equal(sum(result.orders, 'allocated_cents'), sum(all.filter(row => row.disposition === 'sold'), 'allocated_cents'));
  for (const row of result.orders) assert(row.shares.every(share => share.order_key === row.key));
}

function fixture(name, fn) {
  test(name, async () => {
    const { buildProfitabilityInboundCosts } = await moduleReady;
    const run = input => {
      const result = buildProfitabilityInboundCosts(input);
      invariant(result);
      return result;
    };
    await fn(run);
  });
}

fixture('partial service: $900 for 20k of 40k + $400 estimate = $1,300', run => {
  const r = run({ receipts: [receipt('r1', [sold('p1', 10000), sold('p2', 30000)])],
    allocations: [allocation('r1', 20000, 90000, { coverage_kind: 'partial_weight' })] });
  assert.equal(r.totals.source_scanned_weight_lb, 40000);
  assert.equal(r.receipts[0].weight_complete, true);
  assert.equal(r.totals.covered_weight_lb, 20000);
  assert.equal(r.totals.remaining_estimate_cents, 40000);
  assert.equal(r.orders[0].inbound_allowance_cents, 130000);
  assert.deepEqual(r.receipts[0].shares.map(row => row.allocated_cents), [22500, 67500]);
  assert.deepEqual(r.receipts[0].shares.map(row => row.covered_weight_lb), [5000, 15000]);
});

fixture('one mixed-load order takes multiple receipts, and each receipt supports multiple orders', run => {
  const r = run({ receipts: [receipt('r1', [sold('p1', 10000, 'a'), sold('p2', 30000, 'b')]),
    receipt('r2', [sold('p3', 5000, 'a'), sold('p4', 5000, 'c')])],
    allocations: [allocation('r1', 40000, 80000), allocation('r2', 10000, 50000)] });
  const a = r.orders.find(row => row.order_id === 'a');
  assert.equal(a.source_scanned_weight_lb, 15000);
  assert.equal(a.allocated_cents, 45000);
  assert.equal(a.receipt_keys.length, 2);
  assert.equal(a.bills.length, 2);
  assert.equal(r.orders.find(row => row.order_id === 'b').allocated_cents, 60000);
});

fixture('warehouse post-shipment statuses retain sold costs with a shipped date', run => {
  for (const status of ['shipped', 'post_loading_documentation', 'end_stage', 'closed']) {
    const r = run({ receipts: [receipt('r', [sold('p', 10000, 'o', { out_status: status })])], allocations: [allocation('r', 10000)] });
    assert.equal(r.orders.length, 1);
    assert.equal(r.orders[0].allocated_cents, 90000);
    assert.equal(r.receipts[0].portions.unresolved.allocated_cents, 0);
  }
});

fixture('a date alone or a shipped status without a date never proves a customer sale', run => {
  for (const change of [{ out_shipped_date: null }, { out_shipped_date: '' },
    ...['pending', 'preload', 'shipping_in_process', 'cancelled'].map(out_status => ({ out_status })),
    { out_draft: 1 }, { out_in_house: 1 }]) {
    const r = run({ receipts: [receipt('r', [sold('p', 10000, 'o', change)])], allocations: [allocation('r', 10000)] });
    assert.equal(r.orders.length, 0);
    assert.equal(r.totals.allocated_cents, 90000);
  }
});

fixture('legacy missing links stay estimated and are not falsely described as orphan links', run => {
  for (const out_count of [undefined, null]) {
    const r = run({ receipts: [receipt('r', [sold('p', 10000, 'o', { out_count })])] });
    const share = r.receipts[0].shares[0];
    assert(share.flags.includes('link_not_supplied'));
    assert(!share.flags.includes('orphan_outbound_link'));
    assert.equal(share.remaining_estimate_cents, 20000);
    assert.equal(r.orders.length, 0);
  }
  const invalid = run({ receipts: [receipt('r', [sold('p', 10000, 'o', { out_count: 'bad' })])] });
  assert(invalid.receipts[0].shares[0].flags.includes('invalid_link_count'));
});

fixture('unsold stock retains its share and sold-only/report filters cannot inflate other orders', run => {
  const input = { receipts: [receipt('r', [sold('a', 10000, 'a', { excluded: true }),
    sold('b', 10000, 'b', { shipped_at: '1999-01-01' }), stock('c', 20000)])], allocations: [allocation('r', 40000, 90000)] };
  const r = run({ ...input, from: '2026-12-01', to: '2026-12-31', excludedOrders: ['a'] });
  assert.equal(r.receipts[0].portions.inventory.allocated_cents, 45000);
  assert.equal(r.orders.find(row => row.order_id === 'b').allocated_cents, 22500);
  assert.equal(r.orders.filter(row => row.order_id !== 'a')[0].allocated_cents, 22500);
  assert.deepEqual(r, run(input));
});

fixture('repeat imports and same-evidence mapping aliases count one charge and one receipt', run => {
  const rec = receipt('r', [sold('a', 10000), stock('b', 10000)]);
  const a = allocation('r', 20000, 80000);
  const r = run({ receipts: [rec, structuredClone(rec)], allocations: [a, structuredClone(a), { ...a, id: 'reimport-id' }] });
  assert.equal(r.receipts.length, 1);
  assert.equal(r.allocations.length, 1);
  assert.equal(r.totals.allocated_cents, 80000);
  assert.deepEqual(r.allocations[0].allocation_ids, ['allocation-r', 'reimport-id']);
  assert(hasFlag(r, 'duplicate_receipt_import'));
  assert(hasFlag(r, 'duplicate_mapping_import'));
  assert(hasFlag(r, 'duplicate_bill_mapping'));
});

fixture('identical log duplicates do not inflate scanned weight', run => {
  const p = sold('a', 10000);
  const r = run({ receipts: [receipt('r', [p, { ...p }])], allocations: [allocation('r', 10000)] });
  assert.equal(r.receipts[0].shares.length, 1);
  assert.equal(r.totals.source_scanned_weight_lb, 10000);
  assert.equal(r.totals.allocated_cents, 90000);
});

fixture('conflicting allocation ids and reused source bill lines fail closed', run => {
  const recs = [receipt('r1', [sold('p1', 10000)]), receipt('r2', [sold('p2', 10000)])];
  for (const rows of [
    [allocation('r1', 10000), allocation('r2', 10000, 50000, { id: 'allocation-r1' })],
    [allocation('r1', 10000), allocation('r2', 10000, 50000, { bill_id: 'bill-r1', bill_line_id: 'line-r1' })],
    [allocation('r1', 10000), allocation('r1', 10000, 50000, { id: 'other-id' })],
  ]) {
    const r = run({ receipts: recs, allocations: rows });
    assert.equal(r.totals.allocated_cents, 0);
    assert.equal(r.totals.remaining_estimate_cents, 40000);
    assert(r.allocations.every(row => !row.applied));
  }
});

fixture('same numeric receipt/order ids in different sources remain separate; bill identity is global', run => {
  const recs = [receipt('r', [sold('p', 10000)]), receipt('r', [sold('p', 20000)], { source: 'nt-other' })];
  const bills = [allocation('r', 10000), allocation('r', 20000, 10000, { id: 'other-allocation', source: 'nt-other', bill_id: 'other-bill' })];
  const distinct = run({ receipts: recs, allocations: bills });
  assert.equal(distinct.orders.length, 2);
  assert.equal(distinct.receipts.length, 2);
  assert.equal(new Set(distinct.orders.map(row => row.key)).size, 2);
  const reused = run({ receipts: recs, allocations: [bills[0], { ...bills[1], bill_id: bills[0].bill_id }] });
  assert.equal(reused.totals.allocated_cents, 0);
  assert(hasFlag(reused, 'reused_bill_line'));
});

fixture('whole-bill and line-level scopes cannot both spend the same bill', run => {
  const r = run({ receipts: [receipt('r', [sold('p', 10000)])], allocations: [
    allocation('r', 5000, 10000, { coverage_kind: 'partial_weight', bill_line_id: null }),
    allocation('r', 5000, 10000, { coverage_kind: 'partial_weight', id: 'second' }),
  ] });
  assert.equal(r.totals.allocated_cents, 0);
  assert(hasFlag(r, 'overlapping_bill_scope'));
});

fixture('conflicting receipt versions, log weights, and cross-receipt scan ids cannot allocate actuals', run => {
  const inputs = [
    [receipt('r', [sold('p', 10000)]), receipt('r', [sold('p', 20000)])],
    [receipt('r', [sold('p', 10000), sold('p', 20000)])],
    [receipt('r', [sold('p', 10000)]), receipt('s', [sold('p', 10000)])],
  ];
  for (const receipts of inputs) {
    const r = run({ receipts, allocations: [allocation('r', 10000)] });
    assert.equal(r.totals.allocated_cents, 0);
    assert.equal(r.totals.source_scanned_weight_lb, null);
    assert.equal(r.orders.length, 0);
  }
});

fixture('missing/zero/invalid weights never borrow invoice weight or redistribute an actual', run => {
  for (const weight of [null, undefined, '', 'bad', -10, false, '12 lb', 0]) {
    const r = run({ receipts: [receipt('r', [sold('a', 10000), stock('b', weight, { invoice_weight: 30000, pl_weight: 30000 })])],
      allocations: [allocation('r', 40000)] });
    assert.equal(r.totals.allocated_cents, 0);
    assert.equal(r.totals.unallocated_billed_cents, 90000);
    assert.equal(r.orders[0].remaining_estimate_cents, 20000);
    assert(hasFlag(r, 'receipt_weight_incomplete'));
    if (weight !== 0) {
      assert.equal(r.totals.remaining_estimate_cents, null);
      assert.equal(r.totals.known_remaining_estimate_cents, 20000);
    }
  }
});

fixture('pending, in-house, draft, multiple-link, and orphan pallets retain their own cents', run => {
  const r = run({ receipts: [receipt('r', [sold('a', 10000), stock('b', 10000),
    sold('c', 10000, 'pending', { out_status: 'pending' }), sold('d', 10000, 'ih', { out_in_house: 1 }),
    sold('e', 10000, 'draft', { out_draft: 1 }), sold('f', 10000, 'many', { out_count: 2 }),
    sold('g', 10000, 'orphan', { out_count: 0 }), sold('h', 10000, '', { out_release_number: null })])],
    allocations: [allocation('r', 80000, 80003)] });
  assert.equal(r.orders.length, 1);
  assert.equal(r.receipts[0].portions.sold.allocated_cents, 10001);
  assert.equal(r.receipts[0].portions.inventory.allocated_cents, 10001);
  assert.equal(r.receipts[0].portions.in_house.allocated_cents, 10000);
  assert.equal(r.receipts[0].portions.unresolved.allocated_cents, 50001);
  for (const code of ['order_not_shipped', 'in_house_order', 'draft_order', 'multiple_outbound_links', 'orphan_outbound_link', 'missing_order_identity']) assert(hasFlag(r, code));
});

fixture('a contradictory/missing shipping flag is unresolved, never stock or sold by guess', run => {
  const logs = [stock('a', 10, { is_scan_out: 1 }), stock('b', 10, { out_count: undefined }),
    stock('c', 10, { out_order_id: 'dangling' }), sold('d', 10, 'd', { out_draft: null }),
    sold('e', 10, 'e', { out_in_house: null }), sold('f', 10, 'f', { is_scan_out: 0 })];
  const r = run({ receipts: [receipt('r', logs)], allocations: [allocation('r', 60)] });
  assert.equal(r.orders.length, 0);
  assert.equal(r.receipts[0].portions.unresolved.allocated_cents, 90000);
});

fixture('scan-in weight ignores customer invoices, packing-list kilos, selling units and tare', run => {
  const r = run({ receipts: [receipt('r', [sold('p', '10,000.25', 'a', {
    unit: 'Y', invoice_weight: 40000, pl_weight: 50000, tare_weight: 75, pallet_weight: 100, net_weight: 5,
  })], { info: { inbound_weight_gross: 999999, uom: 'KG' } })], allocations: [allocation('r', 10000.25, 10000)] });
  assert.equal(r.totals.source_scanned_weight_lb, 10000.25);
  assert.equal(r.totals.allocated_cents, 10000);
  assert.equal(r.totals.remaining_estimate_cents, 0);
});

fixture('no mapping means the original .02 estimate, never an inferred monthly average', run => {
  const r = run({ receipts: [receipt('r', [sold('a', 10000)], { is_bonded_order: 1, monthly_rate_per_lb: 99 })],
    monthlyAverage: 99, supplierBills: [{ amount: 1000000 }], allocations: [] });
  assert.equal(r.orders[0].remaining_estimate_cents, 20000);
  assert.equal(r.orders[0].allocated_cents, 0);
  assert.equal(r.orders[0].bills.length, 0);
});

fixture('exact evidence works equally for bonded and non-bonded receipts', run => {
  for (const is_bonded_order of [0, 1]) {
    const r = run({ receipts: [receipt('r', [sold('p', 10000)], { is_bonded_order })], allocations: [allocation('r', 10000)] });
    assert.equal(r.orders[0].inbound_allowance_cents, 90000);
    assert.equal(r.orders[0].remaining_estimate_cents, 0);
  }
});

fixture('unreviewed eligible bills provisionally replace only their covered component', run => {
  const r = run({ receipts: [receipt('r', [sold('p', 40000)])], allocations: [allocation('r', 20000, 90000, {
    coverage_kind: 'partial_weight', bill_status: 'unreviewed', receipt_hash: 'receipt-checked-by-parent', bill_hash: 'bill-checked-by-parent',
  })] });
  assert.equal(r.totals.confirmed_cents, 0);
  assert.equal(r.totals.unreviewed_cents, 90000);
  assert.equal(r.totals.remaining_estimate_cents, 40000);
  assert.equal(r.totals.inbound_allowance_cents, 130000);
  assert.equal(r.orders[0].bills[0].bill_hash, 'bill-checked-by-parent');
  assert(r.orders[0].flags.includes('unreviewed_bill'));
});

fixture('disputed/void/unapproved/wrong-currency/wrong-component mappings leave estimates intact', run => {
  for (const extra of [{ bill_status: 'disputed' }, { bill_status: 'void' }, { bill_status: 'unknown' },
    { approved: false }, { approved: 'true' }, { currency: 'CAD' }, { component: 'outbound_trucking' },
    { amount_cents: '90000' }, { amount_cents: -1 }, { amount_cents: 0.5 }]) {
    const r = run({ receipts: [receipt('r', [sold('p', 40000)])], allocations: [allocation('r', 40000, 90000, extra)] });
    assert.equal(r.totals.remaining_estimate_cents, 80000);
    assert.equal(r.totals.allocated_cents, 0);
    assert.equal(r.allocations[0].applied, false);
    assert(r.allocations[0].flags.length > 0);
  }
});

fixture('approval is allocation approval, independent of supplier validation', run => {
  const r = run({ receipts: [receipt('r', [sold('p', 10000)], { supplier: { validated: false } })],
    allocations: [allocation('r', 10000, 500, { supplier_validated: false })] });
  assert.equal(r.totals.confirmed_cents, 500);
});

fixture('explicit zero-dollar evidence replaces covered estimate and stays evidenced', run => {
  for (const bill_status of ['validated', 'unreviewed']) {
    const r = run({ receipts: [receipt('r', [sold('p', 40000)])], allocations: [allocation('r', 40000, 0, { bill_status })] });
    assert.equal(r.totals.allocated_cents, 0);
    assert.equal(r.totals.covered_weight_lb, 40000);
    assert.equal(r.totals.remaining_estimate_cents, 0);
    assert.equal(r.allocations[0].applied, true);
    assert.equal(r.orders[0].bills.length, 1);
  }
});

fixture('distinct same-component slices sum coverage; validated/unreviewed stay separate', run => {
  const r = run({ receipts: [receipt('r', [sold('a', 10000), stock('b', 30000)])], allocations: [
    allocation('r', 20000, 90000, { coverage_kind: 'partial_weight' }),
    allocation('r', 10000, 10000, { coverage_kind: 'partial_weight', id: 'second', bill_line_id: 'second', bill_status: 'unreviewed' }),
  ] });
  assert.equal(r.totals.confirmed_cents, 90000);
  assert.equal(r.totals.unreviewed_cents, 10000);
  assert.equal(r.totals.covered_weight_lb, 30000);
  assert.equal(r.totals.remaining_estimate_cents, 20000);
  assert.equal(r.totals.inbound_allowance_cents, 120000);
});

fixture('overcoverage and a falsely full receipt mapping fail closed for the entire component', run => {
  for (const rows of [
    [allocation('r', 20000)],
    [allocation('r', 30000, 90000, { coverage_kind: 'partial_weight' }),
      allocation('r', 20000, 10000, { coverage_kind: 'partial_weight', id: 'second', bill_line_id: 'second' })],
    [allocation('r', 40000), allocation('r', 1, 1, { coverage_kind: 'partial_weight', id: 'second', bill_line_id: 'second' })],
  ]) {
    const r = run({ receipts: [receipt('r', [sold('p', 40000)])], allocations: rows });
    assert.equal(r.totals.allocated_cents, 0);
    assert.equal(r.totals.remaining_estimate_cents, 80000);
    assert.equal(r.totals.unallocated_billed_cents, sum(rows, 'amount_cents'));
  }
});

fixture('Canada, 1001, and existing 1003 exception reserve billed shares but have no allowance', run => {
  const r = run({ receipts: [receipt('r', [sold('a', 10000, 'ca', { out_release_number: '1001 - 9' }),
    sold('b', 10000, 'exception', { out_release_number: '10030055' }), sold('c', 20000, 'normal')])],
    allocations: [allocation('r', 20000, 90000, { coverage_kind: 'partial_weight' })] });
  assert.equal(r.totals.allocated_cents, 90000);
  assert.equal(r.totals.exempt_allocated_cents, 45000);
  assert.equal(r.totals.remaining_estimate_cents, 20000);
  assert.equal(r.totals.inbound_allowance_cents, 65000);
  assert.equal(r.orders.find(row => row.order_id === 'ca').inbound_allowance_cents, 0);
  assert.equal(r.orders.find(row => row.order_id === 'exception').inbound_allowance_cents, 0);
  assert.equal(r.orders.find(row => row.order_id === 'normal').inbound_allowance_cents, 65000);
  for (const warehouse of [{ name: 'CANADA' }, { name: 'Cambridge' }, { country_code: 'CA' }, 'Canada']) {
    const ca = run({ receipts: [receipt('r', [sold('a', 10000), stock('b', 10000)], { warehouse })],
      allocations: [allocation('r', 10000, 90000, { coverage_kind: 'partial_weight' })] });
    assert.equal(ca.totals.allocated_cents, 90000);
    assert.equal(ca.totals.inbound_allowance_cents, 0);
    assert.equal(ca.totals.remaining_estimate_cents, 0);
    assert.equal(ca.receipts[0].portions.inventory.allocated_cents, 45000);
  }
});

fixture('penny rounding conserves every billed line over sold/stock/IH/unresolved shares', run => {
  const logs = [sold('a', 1, 'a'), sold('b', 1, 'b'), stock('c', 1), sold('d', 1, 'd', { out_in_house: 1 }), sold('e', 1, 'e', { out_count: 2 })];
  for (const amount of [0, 1, 2, 3, 7, 101, 90001]) {
    const r = run({ receipts: [receipt('r', logs)], allocations: [allocation('r', 5, amount)] });
    assert.equal(r.totals.allocated_cents, amount);
    const amounts = r.receipts[0].shares.map(row => row.allocated_cents);
    assert(Math.max(...amounts) - Math.min(...amounts) <= 1);
  }
});

fixture('California and ambiguous outbound projections cannot create a Canada/release exemption', run => {
  const r = run({ receipts: [receipt('r', [sold('a', 10000, 'a', { out_count: 2, out_release_number: '1001-9' }),
    sold('b', 10000)], { warehouse: { name: 'Los Angeles, CA', country_code: 'US' } })] });
  assert.equal(r.totals.remaining_estimate_cents, 40000);
  assert.equal(r.receipts[0].shares[0].exempt, false);
  assert.equal(r.receipts[0].portions.unresolved.remaining_estimate_cents, 20000);
});

fixture('incomplete reads expose only known subtotals, not a complete receipt denominator', run => {
  const r = run({ receipts: [receipt('r', [sold('a', 10000)], { read_complete: false })], allocations: [allocation('r', 10000)] });
  assert.equal(r.receipts[0].weight_complete, false);
  assert.equal(r.totals.source_scanned_weight_lb, null);
  assert.equal(r.totals.known_scanned_weight_lb, 10000);
  assert.equal(r.totals.remaining_estimate_cents, null);
  assert.equal(r.totals.known_remaining_estimate_cents, 20000);
  assert.equal(r.totals.inbound_allowance_cents, null);
  assert.equal(r.totals.known_inbound_allowance_cents, 20000);
  assert.equal(r.totals.unallocated_billed_cents, 90000);
});

fixture('fractional scan weights and estimate cents conserve the receipt pool', run => {
  const r = run({ receipts: [receipt('r', [sold('a', 0.1), sold('b', 0.2), stock('c', 0.3)])],
    allocations: [allocation('r', 0.3, 1, { coverage_kind: 'partial_weight' })] });
  near(r.totals.covered_weight_lb, 0.3);
  assert.equal(r.totals.remaining_estimate_cents, 1);
  assert.equal(r.totals.allocated_cents, 1);
  assert.equal(r.totals.inbound_allowance_cents, 2);
});

fixture('full proportional coverage from many tiny slices does not create negative remaining pounds', run => {
  const r = run({ receipts: [receipt('r', [sold('a', 0.000001), stock('b', 0.000001)])], allocations: [
    allocation('r', 0.000001, 1, { coverage_kind: 'partial_weight' }),
    allocation('r', 0.000001, 1, { coverage_kind: 'partial_weight', id: 'second', bill_line_id: 'second' }),
  ] });
  assert.equal(r.totals.remaining_estimate_cents, 0);
  for (const share of r.receipts[0].shares) {
    assert.equal(share.remaining_estimate_weight_lb, 0);
    assert(share.covered_weight_lb <= share.source_scanned_weight_lb);
  }
});

fixture('removed, incomplete, draft and empty receipts cannot authorize actuals or orders', run => {
  for (const extra of [{ state: 'removed' }, { read_complete: false }, { is_draf: 1 }, { is_draf: null }, { logs: [] }]) {
    const r = run({ receipts: [receipt('r', [sold('a', 10000)], extra)], allocations: [allocation('r', 10000)] });
    assert.equal(r.orders.length, 0);
    assert.equal(r.totals.allocated_cents, 0);
    assert.equal(r.totals.unallocated_billed_cents, 90000);
    assert(r.allocations[0].flags.length > 0);
  }
});

fixture('orphan mappings retain provenance and source mismatches never attach by receipt id alone', run => {
  const r = run({ receipts: [receipt('r', [sold('a', 10000)])], allocations: [allocation('r', 10000, 90000, { source: 'other' })] });
  assert.equal(r.totals.allocated_cents, 0);
  assert.equal(r.orders[0].remaining_estimate_cents, 20000);
  assert.equal(r.allocations[0].bill_id, 'bill-r');
  assert.equal(r.totals.unallocated_billed_cents, 90000);
  assert(hasFlag(r, 'receipt_not_found'));
});

fixture('permutations produce byte-equivalent output and inputs are never mutated', run => {
  const input = { receipts: [receipt('z', [sold('p3', 20000, 'a'), stock('p2', 10000)]),
    receipt('a', [sold('p1', 30000, 'a'), sold('p4', 10000, 'b')])],
    allocations: [allocation('z', 30000, 10001), allocation('a', 20000, 50001, { coverage_kind: 'partial_weight' })] };
  const before = structuredClone(input);
  const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } };
  freeze(input);
  const baseline = run(input);
  for (let i = 0; i < 8; i++) {
    const shuffled = structuredClone(before);
    if (i & 1) shuffled.receipts.reverse();
    if (i & 2) shuffled.allocations.reverse();
    if (i & 4) shuffled.receipts.forEach(row => row.logs.reverse());
    assert.deepEqual(run(shuffled), baseline);
  }
  assert.deepEqual(input, before);
});

fixture('conflicting and duplicate inputs are deterministic under reversed imports', run => {
  const a = allocation('r', 10000);
  const input = { receipts: [receipt('r', [sold('a', 10000)]), receipt('r', [sold('a', 20000)])],
    allocations: [a, { ...a }, { ...a, amount_cents: 200 }, { ...a, id: 'alias' }] };
  assert.deepEqual(run(input), run({ receipts: [...input.receipts].reverse(), allocations: [...input.allocations].reverse() }));
});

fixture('stable JSON identities handle separator-bearing ids and are JSON serializable', run => {
  const r = run({ receipts: [receipt('a:b', [sold('c', 1, 'd:e')]), receipt('a', [sold('b:c', 1, 'd')])], allocations: [] });
  assert.equal(new Set(r.receipts.flatMap(row => row.shares).map(row => row.key)).size, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
});

fixture('safe-integer billed amounts use exact apportionment even when products exceed JS precision', run => {
  const amount = Number.MAX_SAFE_INTEGER - 3;
  const r = run({ receipts: [receipt('r', [sold('a', 100000), stock('b', 300000)])], allocations: [allocation('r', 400000, amount)] });
  assert.equal(r.totals.allocated_cents, amount);
  assert.equal(r.orders[0].allocated_cents, amount / 4);
});

fixture('empty input is safe and unsupported numeric precision/rates fail explicitly', run => {
  assert.equal(run({}).totals.inbound_allowance_cents, 0);
  assert.equal(run().orders.length, 0);
  const custom = run({ receipts: [receipt('r', [sold('a', 10000)])], estimateRatePerLb: 0.03 });
  assert.equal(custom.totals.remaining_estimate_cents, 30000);
  for (const rate of [-1, null, '', NaN, Infinity, 0.0000001]) assert.throws(() => run({ estimateRatePerLb: rate }), TypeError);
  assert.throws(() => run({ receipts: {} }), TypeError);
  const tooPrecise = run({ receipts: [receipt('r', [sold('a', 0.0000001)])] });
  assert.equal(tooPrecise.totals.source_scanned_weight_lb, null);
});

fixture('deterministic generated fixtures preserve cent and coverage invariants', run => {
  let seed = 9173;
  const random = max => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % max; };
  for (let iteration = 0; iteration < 100; iteration++) {
    const count = 2 + random(14);
    const logs = Array.from({ length: count }, (_, i) => i % 3 === 0 ? stock('p' + i, 1 + random(50000)) : sold('p' + i, 1 + random(50000), 'o' + i % 4));
    const totalWeight = sum(logs, 'weight');
    const first = 1 + random(totalWeight - 1);
    const input = { receipts: [receipt('r', logs)], allocations: [
      allocation('r', first, random(100000), { coverage_kind: 'partial_weight' }),
      allocation('r', totalWeight - first, random(100000), { coverage_kind: 'partial_weight', id: 'second', bill_line_id: 'second', bill_status: 'unreviewed' }),
    ] };
    const r = run(input);
    assert.equal(r.totals.remaining_estimate_cents, 0);
    near(r.totals.covered_weight_lb, totalWeight);
    const reversed = { receipts: [receipt('r', [...logs].reverse())], allocations: [...input.allocations].reverse() };
    assert.deepEqual(run(reversed), r);
  }
});

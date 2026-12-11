// Actual inbound calculator -> projection/assembler -> cash source -> cash engine.
// Only persistence readers are synthetic. No DB, auth, network, migrations or writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
const { transform } = require('sucrase');
require('sucrase/register');
require.extensions['.css'] = module => { module.exports = new Proxy({}, { get: (_, name) => String(name) }); };
const { nameKey } = require('../src/lib/profitability');
const { assembleProfitability } = require('../src/lib/profitability-assemble');
const { buildProfitabilityInboundCosts } = require('../src/lib/profitability-inbound-costs');
const { projectInboundOrderCosts } = require('../src/lib/profitability-inbound-project');
const { buildProfitabilityCashFlow } = require('../src/lib/profitability-cash-flow');
const { wireReady, auditWire, applyOverrides, checkKey } = require('../src/lib/wire-audit');
const root = path.resolve(__dirname, '..'), source = 'nextrade-live';
const clone = value => structuredClone(value);
const sum = (rows, field) => rows.reduce((n, row) => n + (typeof field === 'function' ? field(row) : row[field] || 0), 0);
const minor = value => Math.round(value * 100);
const failures = []; let passed = 0;
async function test(name, run) {
  try { await run(); passed++; console.log('PASS ' + name); }
  catch (error) { failures.push({ name, message: error.message }); console.error('FAIL ' + name + '\n' + error.stack); }
}

function sold(id, orderId, release, date, weight = 20000) {
  return { id, weight, out_count: 1, out_order_id: orderId, out_release_number: release,
    out_status: 'shipped', out_shipped_date: date, out_in_house: 0, out_draft: 0, is_scan_out: 1 };
}
function fixture({ partial = false, status = 'validated', secondSold = false, sameRelease = false } = {}) {
  const bill = { id: 'b1', bill_number: 'F-14488', vendor_name: 'Synthetic inbound carrier', bill_date: '2026-06-01',
    bill_type: 'trucking', shipment_direction: 'inbound', other_reference: '80222970', release_number: null,
    currency: 'USD', total_amount: 900, category: 'freight', record_status: 'active', validation_status: status, disputed: false };
  const receipts = [{ source, id: '7', state: 'present', read_complete: true, is_draf: 0, warehouse: { name: 'USA' },
    logs: [sold('71', '101', '1002-1159', '2026-06-24'), secondSold
      ? sold('72', '102', '1002-1160', '2026-07-10') : { id: '72', weight: 20000, out_count: 0, is_scan_out: 0 }] }];
  const allocations = [{ id: 'allocation-7', source, receipt_id: '7', bill_id: 'b1', bill_line_id: 'bl1', component: 'inbound_trucking', currency: 'USD',
    amount_cents: 90000, covered_weight_lb: partial ? 20000 : 40000, coverage_kind: partial ? 'partial_weight' : 'full_receipt',
    bill_status: status === 'validated' ? 'validated' : 'unreviewed', approved: true,
    receipt_hash: 'receipt-7-current', bill_hash: 'bill-1-current' }];
  const warehouseRows = [{ source, section: 'main', order_id: '101', release_number: '1002-1159', release_key: '10021159',
    conflict: false, in_latest_feed: true, status: 'shipped', shipped_date: '2026-06-24' }];
  if (secondSold) warehouseRows.push({ ...warehouseRows[0], order_id: '102', release_number: '1002-1160', release_key: '10021160', shipped_date: '2026-07-10' });
  const proofs = warehouseRows.map((row, index) => ({ source, order_id: row.order_id, usable_for_costing: true, read_id: 'read-' + row.order_id,
    generated_at: '2026-12-03T14:00:00Z', checked_at: '2026-12-03T14:00:01Z', order: { section: 'main',
      status: 'shipped', release_number: row.release_number, shipped_date: row.shipped_date, links: [{ receipt_id: '7', scan_in_id: index ? '72' : '71' }] } }));
  const invoice = (id, date, release) => ({ id, invoice_number: id, invoice_date: date, release_number: release, record_status: 'active', currency: 'USD', customer_name: 'Synthetic customer' });
  const invoices = [invoice('AMERICA-A', '2026-06-24', '1002-1159')];
  if (secondSold || sameRelease) invoices.push(invoice('AMERICA-B', '2026-07-10', sameRelease ? '1002-1159' : '1002-1160'));
  const items = invoices.map((row, i) => ({ id: 'line-' + i, invoice_id: row.id, description: 'Stock Paper',
    quantity: sameRelease ? i ? 15000 : 5000 : 20000, unit_price: 0.2 }));
  const input = { invoices, items, groups: [{ id: 'paper', display_name: 'Paper', active: true }],
    groupNames: [{ group_id: 'paper', source: 'invoice', name_key: nameKey('Stock Paper'), raw_name: 'Stock Paper' }],
    nameUnits: [{ name_key: nameKey('Stock Paper'), unit: 'lb' }], groupCosts: [{ group_id: 'paper', cost_per_lb: 0.05, commission_per_lb: 0 }],
    terms: invoices.map(i => ({ invoice_id: i.id, basis: 'EXW', shipping_terms: 'EXW' })),
    bills: [bill], billLines: [{ id: 'bl1', bill_id: 'b1', line_kind: 'trucking', description: 'Inbound receipt 80222970', amount: 900 }],
    warehouseRows, warehouseOn: false };
  return { input, receipts, allocations, proofs, source, warehouseRows };
}
function context(f) {
  return { source, warehouseRows: f.warehouseRows, proofs: f.proofs,
    calculated: buildProfitabilityInboundCosts({ receipts: f.receipts, allocations: f.allocations }), bills: f.input.bills };
}
function assembler(f, options = {}) {
  return assembleProfitability({ ...clone(f.input), ...options, inboundCostContext: context(f) });
}
async function cashSource(f, options = {}) {
  const file = path.join(root, 'src/lib/profitability-cash-source.js'), localRequire = createRequire(file);
  const module = { exports: {} };
  const reader = {
    loadProfitabilityInput: async () => ({ input: clone(f.input) }),
    fetchAllRows: async build => { const result = await build(); if (result.error) throw Error(result.error.message); return result.data; },
  };
  const request = name => name === './profitability-load-server' ? reader
    : name === './profitability-inbound-report-server' ? { loadInboundReportContextSafe: async () => ({ context: context(f), note: null }) } : localRequire(name);
  new Function('require', 'module', 'exports', transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'] }).code)(request, module, module.exports);
  const db = { from(table) {
    assert.equal(table, 'vendor_bills', 'Fixture permits only the current bill review read');
    const q = { select() { return q; }, eq() { return q; }, or() { return q; }, order() { return q; },
      then(resolve, reject) { return Promise.resolve({ data: clone(f.input.bills), error: null }).then(resolve, reject); } };
    return q;
  } };
  return module.exports.loadCashProfitability(db, { from: '2026-06-01', to: '2026-07-31', ...options });
}
function report(profitability, f, { from = '2026-06-01', to = '2026-06-30', funding = true, reportSelections } = {}) {
  const banks = funding ? f.input.bills.map(b => ({ id: 'wire-' + b.id, amount_abs: b.total_amount, direction: 'out',
    posted_date: '2026-06-15', date: '2026-06-15', iso_currency: 'USD', third_party_payer: 'RTM', classification: 'vendor_payment' })) : [];
  const transfers = funding ? f.input.bills.map(b => ({ id: 'wire-' + b.id, lifetime_rows: [
    { payment_id: 'historic-payment-' + b.id, bill_id: b.id, portion: b.total_amount, bill_total: b.total_amount }],
    lifetime_fee_rows: [], approved_bill_rows: [] })) : [];
  return buildProfitabilityCashFlow({ profitability, periods: [{ from, to, stats: { ok: true, rows_visible: true,
    raw_bills: clone(f.input.bills), raw_bank_transactions: banks, bill_payment_links: [],
    spending: { party_funds: [{ party: 'RTM', transfers }] } } }] }, { from, to, includeKtc: true, reportSelections });
}
const inboundRows = r => r.profitability.rows.filter(row => row.sourceType === 'invoice_line' && row.category === 'inbound_allowance');
const costCell = r => r.cells[0];
function assertFunding(r, overlap, stock, fees = 0, cash = 90000) {
  assert.equal(sum(r.cash.wireGroups, 'cost_overlap_cents'), overlap, 'RTM already counted order cost');
  assert.equal(sum(r.cash.wireGroups, 'inventory_funding_cents'), stock, 'RTM inventory-funded portion');
  assert.equal(sum(r.cash.wireGroups, 'provisional_fee_cents'), fees, 'Only unexplained funding remains professional fees');
  assert.equal(r.cash.totals.bank_payments_cents, cash, 'Original bank movement counted once');
}
function renderEvidence(row) {
  const file = path.join(root, 'src/components/ProfitabilityOrderCosts.jsx'), localRequire = createRequire(file), module = { exports: {} };
  const code = transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports', 'jsx'] }).code + '\nexports.CostCalculation = CostCalculation;';
  new Function('require', 'module', 'exports', code)(localRequire, module, module.exports);
  const calls = [], format = value => value == null ? 'Unknown' : '$' + (value / 100).toFixed(2);
  const tree = module.exports.CostCalculation({ row, format, canBill: true, onOpen: value => calls.push(value) });
  const html = require('react-dom/server').renderToStaticMarkup(tree);
  const buttons = [];
  function walk(node) { if (!node || typeof node !== 'object') return; if (node.type === 'button') buttons.push(node);
    require('react').Children.forEach(node.props?.children, walk); }
  walk(tree);
  return { html, buttons, calls };
}

(async () => {
  await test('assembler replaces sold estimate with $450 while $450 stays with unsold stock', () => {
    const f = fixture(), old = assembleProfitability(f.input), a = assembler(f);
    assert.equal(costCell(old).inbound_allowance, 400); assert.equal(costCell(a).inbound_allowance, 450);
    assert.equal(a.inbound_stock_sources[0].remaining_cents, 45000);
    assert.equal(minor(a.totals.profit), minor(old.totals.profit) - 5000);
    assert.equal(a.reconciled.invoice, true); assert.equal(a.reconciled.product, true);
    assert.equal(costCell(a).goods_revenue, costCell(old).goods_revenue); assert.equal(costCell(a).transport_revenue, costCell(old).transport_revenue);
  });
  await test('cash-source preserves receipt allocations, status and sold/stock funding through cash engine', async () => {
    const f = fixture(), p = await cashSource(f), r = report(p, f), row = inboundRows(r)[0];
    assert.equal(row.cents, 45000); assert.equal(row.confirmed_cents, 45000); assert.equal(row.estimated_cents, 0);
    assert.equal(row.cost_evidence.allocation_kind, 'receipt_inbound'); assert.equal(row.cost_evidence.allocations[0].bill_line_id, 'bl1');
    assert.equal(p.inbound_stock_sources[0].remaining_cents, 45000); assertFunding(r, 45000, 45000);
    assert.equal(r.profitability.totals.operating_expenses_cents, 0); assert.equal(r.profitability.totals.shipment_cost_cents, 145000);
    assert.equal(r.profitability.totals.shipment_profit_cents, 255000); assert.equal(r.profitability.totals.operating_result_cents, 255000);
  });
  await test('partial coverage retains $200 estimate: $450 actual + $200 estimate, not $900 plus estimate', async () => {
    const f = fixture({ partial: true }), p = await cashSource(f), r = report(p, f), row = inboundRows(r)[0];
    assert.equal(row.cents, 65000); assert.equal(row.confirmed_cents, 45000); assert.equal(row.estimated_cents, 20000);
    assert.equal(row.unreviewed_bill_cents, 0); assert.equal(r.profitability.totals.shipment_cost_cents, 165000);
    assertFunding(r, 45000, 45000); assert.equal(r.profitability.totals.operating_expenses_cents, 0);
  });
  await test('unreviewed -> validated changes evidence, not order profit, cash, or RTM deduplication', async () => {
    const a = fixture({ partial: true, status: 'pending' }), b = fixture({ partial: true });
    const ra = report(await cashSource(a), a), rb = report(await cashSource(b), b), ar = inboundRows(ra)[0], br = inboundRows(rb)[0];
    assert.equal(ar.cents, 65000); assert.equal(ar.unreviewed_bill_cents, 45000); assert.equal(ar.confirmed_cents, 0); assert.equal(ar.estimated_cents, 20000);
    assert.equal(br.cents, 65000); assert.equal(br.unreviewed_bill_cents, 0); assert.equal(br.confirmed_cents, 45000);
    assert.equal(ra.profitability.totals.shipment_profit_cents, rb.profitability.totals.shipment_profit_cents);
    assert.equal(ra.profitability.totals.operating_result_cents, rb.profitability.totals.operating_result_cents);
    assertFunding(ra, 45000, 45000); assertFunding(rb, 45000, 45000);
    assert.equal(ra.profitability.totals.operating_expenses_cents, 0);
    assert.equal(rb.profitability.totals.operating_expenses_cents, 0);
  });
  await test('later sale of remaining stock costs $450, not another whole $900; months conserve', async () => {
    const f = fixture({ secondSold: true }), p = await cashSource(f);
    const june = report(p, f), july = report(p, f, { from: '2026-07-01', to: '2026-07-31' });
    const both = report(p, f, { to: '2026-07-31' });
    assert.equal(p.inbound_stock_sources.length, 0); assert.deepEqual(p.cells.map(c => c.inbound_allowance), [450, 450]);
    assert.equal(sum(inboundRows(june), 'cents'), 45000); assert.equal(sum(inboundRows(july), 'cents'), 45000);
    assert.equal(sum(inboundRows(both), 'cents'), 90000); assertFunding(june, 90000, 0);
    assert.equal(july.cash.totals.bank_payments_cents, 0);
    assert.equal(june.profitability.totals.shipment_cost_cents + july.profitability.totals.shipment_cost_cents, both.profitability.totals.shipment_cost_cents);
  });
  await test('two invoice months on one release divide the fixed order cost before date filtering', async () => {
    const f = fixture({ sameRelease: true }), p = await cashSource(f);
    assert.deepEqual(p.cells.map(c => c.inbound_allowance), [112.5, 337.5]);
    const june = report(p, f), july = report(p, f, { from: '2026-07-01', to: '2026-07-31' });
    assert.equal(sum(inboundRows(june), 'cents'), 11250); assert.equal(sum(inboundRows(july), 'cents'), 33750);
    const legacyJune = assembler(f, { date_from: '2026-06-01', date_to: '2026-06-30' });
    assert.equal(legacyJune.cells.length, 1); assert.equal(legacyJune.cells[0].inbound_allowance, 112.5);
    assertFunding(june, 45000, 45000);
  });
  await test('mixed inbounds use each receipts own rate and stock portion', async () => {
    const f = fixture(); f.receipts.push({ ...clone(f.receipts[0]), id: '8', logs: [sold('81', '101', '1002-1159', '2026-06-24', 10000),
      { id: '82', weight: 20000, out_count: 0, is_scan_out: 0 }] });
    f.input.bills.push({ ...f.input.bills[0], id: 'b2', bill_number: 'F-14489', total_amount: 600 });
    f.input.billLines.push({ ...f.input.billLines[0], id: 'bl2', bill_id: 'b2', amount: 600 });
    f.allocations.push({ ...f.allocations[0], id: 'allocation-8', receipt_id: '8', bill_id: 'b2', bill_line_id: 'bl2',
      amount_cents: 60000, covered_weight_lb: 30000, receipt_hash: 'receipt-8', bill_hash: 'bill-2' });
    f.proofs[0].order.links.push({ receipt_id: '8', scan_in_id: '81' });
    const p = await cashSource(f), r = report(p, f);
    assert.equal(costCell(p).inbound_allowance, 650); assert.equal(sum(p.inbound_stock_sources, 'remaining_cents'), 85000);
    assertFunding(r, 65000, 85000, 0, 150000); assert.equal(r.profitability.totals.operating_expenses_cents, 0);
  });
  await test('unpaid receipt bill is split between sold costs and stock without requiring an RTM wire', async () => {
    const f = fixture(), r = report(await cashSource(f), f, { funding: false });
    assert.equal(inboundRows(r)[0].cents, 45000);
    assert.equal(r.cash.wireGroups.length, 0); assert.equal(r.cash.totals.bank_payments_cents, 0);
    assert.equal(r.profitability.totals.operating_expenses_cents, 0);
    assert.equal(r.profitability.totals.operating_result_cents, 255000);
  });
  await test('an extra unmapped $200 bill line stays unresolved; stock proof cannot clear the whole bill', async () => {
    const f = fixture({ status: 'pending' }); f.input.bills[0].total_amount = 1100;
    f.input.billLines.push({ id: 'bl-extra', bill_id: 'b1', amount: 200, description: 'Additional charge awaiting cost mapping' });
    const r = report(await cashSource(f), f);
    assertFunding(r, 45000, 45000, 20000, 110000);
    assert.equal(r.profitability.totals.operating_expenses_cents, null);
    assert.equal(r.profitability.totals.known_operating_expenses_cents, 20000);
    assert.match(r.profitability.rows.find(row => row.id === 'bill:b1').reason, /requires review/);
  });
  await test('conserved receipt expense explains sold and stock consistently in every displayed source field', async () => {
    const f = fixture(), r = report(await cashSource(f), f), bill = r.profitability.rows.find(row => row.id === 'bill:b1');
    assert.equal(bill.status, 'allocated_order_and_stock'); assert.equal(bill.included, false);
    assert.equal(bill.report_contribution_cents, 0); assert.equal(bill.cents, 90000);
    assert.equal(bill.order_cost_accounted_cents, 45000); assert.equal(bill.inventory_accounted_cents, 45000);
    assert.equal(bill.inventory_cost_sources[0].status, 'receipt_inventory_snapshot');
    for (const field of ['reason', 'source_reason', 'source_treatment_reason']) {
      assert.match(bill[field], /remaining inventory/, field + ' must explain the proven inventory share');
      assert.doesNotMatch(bill[field], /requires review/, field + ' must not retain resolved uncertainty');
    }
    assert.ok(!r.warnings.some(w => w.sourceId === 'b1' && ['shipment_overlap_unresolved', 'expense_unresolved'].includes(w.code)));
  });
  await test('a newly disputed bill cannot be cleared by previously loaded receipt evidence', async () => {
    const f = fixture(), p = await cashSource(f); f.input.bills[0].disputed = true;
    const r = report(p, f), bill = r.profitability.rows.find(row => row.id === 'bill:b1');
    assert.equal(bill.status, 'disputed_bill'); assert.equal(bill.included, false);
    assert.equal(bill.inventory_accounted_cents, undefined);
    assert.equal(inboundRows(r)[0].cents, null); assert.equal(r.profitability.totals.shipment_profit_cents, null);
    assertFunding(r, 0, 0, 90000);
  });
  await test('only $225 proven stock leaves $225 unresolved when another pallet has ambiguous outbound links', async () => {
    const f = fixture(); f.receipts[0].logs[1].weight = 10000;
    f.receipts[0].logs.push({ id: '73', weight: 10000, out_count: 2, is_scan_out: 1 });
    const p = await cashSource(f), r = report(p, f), bill = r.profitability.rows.find(row => row.id === 'bill:b1');
    assert.equal(inboundRows(r)[0].cents, 45000); assert.equal(sum(p.inbound_stock_sources, 'remaining_cents'), 22500);
    assertFunding(r, 45000, 22500, 22500);
    assert.notEqual(bill.status, 'allocated_order_and_stock'); assert.match(bill.reason, /requires review/);
    assert.equal(r.profitability.totals.operating_expenses_cents, null);
  });
  await test('wrong-currency stock cannot clear a USD bill or reduce RTM funding', async () => {
    const f = fixture(), p = await cashSource(f); p.inbound_stock_sources[0].currency = 'CAD';
    const r = report(p, f), bill = r.profitability.rows.find(row => row.id === 'bill:b1');
    assert.notEqual(bill.status, 'allocated_order_and_stock'); assert.match(bill.reason, /requires review/);
    assert.equal(r.profitability.totals.operating_expenses_cents, null); assertFunding(r, 45000, 0, 45000);
    assert.ok(r.warnings.some(w => w.code === 'rtm_inventory_coverage_conflict' && w.sourceId === 'b1'));
  });
  await test('a source bill changed to CAD is not relabelled as reconciled USD inventory', async () => {
    const f = fixture(), p = await cashSource(f); f.input.bills[0].currency = 'CAD';
    const r = report(p, f, { funding: false }), bill = r.profitability.rows.find(row => row.id === 'bill:b1');
    assert.equal(bill.currency, 'CAD'); assert.equal(bill.included, false); assert.match(bill.reason, /Different native currency/);
    assert.notEqual(bill.status, 'allocated_order_and_stock'); assert.equal(bill.inventory_accounted_cents, undefined);
  });
  await test('goods-purpose classification alone cannot substitute for a receipt inventory snapshot', async () => {
    const f = fixture(), p = await cashSource(f); p.inbound_stock_sources[0].status = 'goods_classification_review';
    const r = report(p, f), bill = r.profitability.rows.find(row => row.id === 'bill:b1');
    assert.notEqual(bill.status, 'allocated_order_and_stock'); assert.match(bill.reason, /requires review/);
    assert.equal(r.profitability.totals.operating_expenses_cents, null); assertFunding(r, 45000, 0, 45000);
  });
  await test('missing current order proof retains estimate and cannot turn the funding into proven inventory', async () => {
    const f = fixture({ status: 'pending' }); f.proofs[0].usable_for_costing = false;
    const p = await cashSource(f), r = report(p, f);
    assert.equal(costCell(p).inbound_allowance, 400); assert.equal(p.inbound_stock_sources.length, 0);
    assert.ok(p.flags.some(flag => flag.kind === 'inbound_receipt_estimate_retained'));
    assertFunding(r, 0, 0, 90000); assert.equal(inboundRows(r)[0].confirmed_cents, null);
  });
  await test('in-house disposal is not unsold stock; unexplained funding remains visible', async () => {
    const f = fixture(); f.receipts[0].logs[1] = { ...sold('72', 'IH1', 'IH-1', '2026-06-24'), out_in_house: 1 };
    const p = await cashSource(f), r = report(p, f);
    assert.equal(costCell(p).inbound_allowance, 450); assert.equal(p.inbound_stock_sources.length, 0);
    assertFunding(r, 45000, 0, 45000);
  });
  await test('excluding a sale does not free its supplier share or create another RTM expense', async () => {
    const f = fixture(), p = await cashSource(f);
    const r = report(p, f, { reportSelections: [{ basis: 'profitability', month: '2026-06', currency: 'USD', revision: 1,
      decisions: { items: { 'sales:invoice:AMERICA-A': { included: false, revision: 1 } } } }] });
    assert.equal(r.profitability.totals.shipment_cost_cents, 0); assertFunding(r, 45000, 45000);
    assert.equal(r.profitability.totals.operating_expenses_cents, 0);
  });
  await test('cash-source and engine preserve reconstructed-current-rules comparison, not a frozen original', async () => {
    const f = fixture({ partial: true }), p = await cashSource(f), r = report(p, f), row = inboundRows(r)[0];
    assert.equal(costCell(p).inbound_receipt_cost.estimate_comparison_kind, 'reconstructed_current_rules');
    assert.equal(row.estimate_before_bill_cents, 40000); assert.equal(row.bill_variance_cents, 25000);
    f.input.items[0].quantity = 19000;
    const changed = await cashSource(f), cr = inboundRows(report(changed, f))[0];
    assert.equal(cr.cents, 65000); assert.equal(cr.estimate_before_bill_cents, 38000);
    assert.equal(costCell(changed).inbound_receipt_cost.original_scan_in_weight_lb, 20000);
    assert.equal(costCell(changed).inbound_receipt_cost.estimate_comparison_kind, 'reconstructed_current_rules');
  });
  await test('corrupted receipt parts fail closed rather than emitting a complete order profit', async () => {
    const f = fixture(), p = await cashSource(f); p.cells[0].inbound_receipt_cost.confirmed_cents++;
    const r = report(p, f); assert.equal(inboundRows(r)[0].cents, null); assert.equal(r.profitability.totals.shipment_profit_cents, null);
    assert.ok(r.warnings.some(w => w.code === 'inbound_cost_parts_conflict'));
  });
  await test('provisional cost and historical RTM reconciliation cannot unlock a new pending bill wire', async () => {
    const f = fixture({ status: 'pending' }), r = report(await cashSource(f), f), b = f.input.bills[0];
    assert.equal(inboundRows(r)[0].unreviewed_bill_cents, 45000); assert.equal(wireReady(b), false);
    const audit = auditWire({ wire: { id: 'new-wire', amount: 900, direction: 'out' }, directionRules: true,
      lines: [{ bill_id: b.id, amount: 900, bill: b, other_payments: [] }] });
    const block = audit.checks.find(c => c.code === 'BILL_NOT_VALIDATED'); assert.equal(block.level, 'block');
    const after = applyOverrides(audit, [{ check_key: checkKey(block), fingerprint: 'f', reason: 'Try to pay anyway' }], 'f');
    assert.equal(after.checks.find(c => c.code === 'BILL_NOT_VALIDATED').level, 'block');
    assert.equal(wireReady({ ...b, nextrade_bill: true }), false); assert.equal(wireReady({ ...b, validation_status: 'validated' }), true);
  });
  await test('actual receipt UI exposes status split, scan-in basis, current-rule comparison and correct bill callback', async () => {
    const f = fixture({ partial: true, status: 'pending' }), row = inboundRows(report(await cashSource(f), f))[0];
    const ui = renderEvidence(row);
    for (const text of ['Validated bills:', 'unreviewed bills:', 'estimated remainder:', '$450.00', '$200.00', '$650.00',
      '20,000', 'original warehouse scan-in', 'not a frozen original', 'not permission to pay a wire', 'F-14488']) assert.ok(ui.html.includes(text), text);
    assert.ok(ui.buttons.length >= 1); ui.buttons[0].props.onClick();
    assert.equal(ui.calls[0].bill_id, 'b1'); assert.equal(ui.calls[0].invoice_id, null);
  });
  await test('receipt supporting-bill table must not label an allocated $450 as full $900 source bill amount', async () => {
    const f = fixture(), row = inboundRows(report(await cashSource(f), f))[0], ui = renderEvidence(row);
    assert.equal(row.cost_evidence.allocation_kind, 'receipt_inbound');
    assert.equal(row.cost_evidence.allocated_cents, 45000);
    assert.ok(!ui.html.includes('Source bill amount') || ui.html.includes('$900.00'),
      'Receipt evidence carries $450 allocated amount but the generic supporting table labels it Source bill amount; actual bill total is $900.');
  });
  await test('actual release gate stays off without exact yes and never reads evidence or the database', async () => {
    const file = path.join(root, 'src/lib/profitability-inbound-report-server.js'), module = { exports: {} };
    const forbidden = new Proxy({}, { get() { return () => { throw Error('Disabled receipt gate must not call a source reader'); }; } });
    new Function('require', 'module', 'exports', transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'] }).code)(() => forbidden, module, module.exports);
    const db = { from() { throw Error('Disabled receipt gate must not read the database'); } };
    for (const value of [undefined, '', 'no', 'true', 'YES']) {
      assert.equal(await module.exports.loadInboundReportContext(db, { env: { PNL_INBOUND_RECEIPT_COSTS: value } }), null);
    }
  });
  await test('all integrations leave source invoices, bills, proof and allocations unchanged', async () => {
    const f = fixture({ partial: true }), original = clone(f); const p = await cashSource(f); report(p, f); assembler(f);
    const baseline = assembleProfitability(f.input); projectInboundOrderCosts({ ...context(f), cells: baseline.cells });
    assert.deepEqual(f, original);
  });
  console.log(JSON.stringify({ passed, failed: failures.length, failures, sourceHashes: Object.fromEntries([
    'profitability-inbound-project', 'profitability-assemble', 'profitability-cash-source', 'profitability-cash-flow',
  ].map(name => [name, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'src/lib/' + name + '.js'))).digest('hex')])) }, null, 2));
  if (failures.length) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });

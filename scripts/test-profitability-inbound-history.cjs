// Local synthetic evidence only. Actual mapping, projection and cash arithmetic;
// persistence readers are doubles. No network, credentials or financial writes.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { transform } = require('sucrase');
require('sucrase/register');
const { inboundBillSnapshot, inboundReceiptBasis, prepareInboundMappingEvidence } = require('../src/lib/profitability-inbound-mappings-server');
const { assembleProfitability } = require('../src/lib/profitability-assemble');
const { nameKey } = require('../src/lib/profitability');
const { projectForWindow, redactInboundReportEvidence, inboundBillDateIndex } = require('../src/lib/profitability-window');
const { buildProfitabilityCashFlow } = require('../src/lib/profitability-cash-flow');
const source = 'nextrade-live', floor = '2026-06-01';
const root = path.resolve(__dirname, '..'), clone = value => structuredClone(value);
function load(relative, overrides = {}) {
  const file = path.join(root, relative), localRequire = createRequire(file), module = { exports: {} };
  new Function('require', 'module', 'exports', transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'] }).code)(
    name => Object.hasOwn(overrides, name) ? overrides[name] : localRequire(name), module, module.exports);
  return module.exports;
}
function fixture(date = '2026-05-28') {
  const bill = { id: 'hidden-may-bill', bill_number: 'PRIVATE-14488', vendor_name: 'Private carrier', bill_date: date,
    record_status: 'active', validation_status: 'validated', currency: 'USD', disputed: false,
    bill_type: 'trucking', shipment_direction: 'inbound', total_amount: 900, category: 'freight' };
  const line = { id: 'private-line', bill_id: bill.id, line_kind: 'charge', description: 'Inbound original receipt',
    qty: 1, unit: 'load', amount: 900, cost_amount: null };
  const receipt = { id: '7', source, state: 'present', read_complete: true, is_draf: 0, log_count: 2,
    warehouse: { id: '1', name: 'Houston' }, logs: [
      { id: '71', weight: 20000, is_scan_out: 1, out_count: 1, out_order_id: '101', out_release_number: '1002-1159',
        out_status: 'shipped', out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0 },
      { id: '72', weight: 20000, is_scan_out: 0, out_count: 0, out_in_house: null, out_draft: null },
    ] };
  const warehouseRows = [{ source, section: 'main', order_id: '101', release_number: '1002-1159', release_key: '10021159',
    conflict: false, in_latest_feed: true, status: 'shipped', shipped_date: '2026-06-24' }];
  const proofs = [{ source, order_id: '101', usable_for_costing: true, read_id: 'private-proof',
    generated_at: '2026-12-03T14:00:00Z', checked_at: '2026-12-03T14:00:01Z', order: { section: 'main',
      status: 'shipped', release_number: '1002-1159', shipped_date: '2026-06-24', links: [{ receipt_id: '7', scan_in_id: '71' }] } }];
  const evidence = { source, bills: [bill], lines: [line],
    versions: [{ id: 'private-version', bill_id: bill.id, bill_line_id: line.id, revision: 1, source,
      bill_snapshot: inboundBillSnapshot(bill, line), source_hash: 'private-source-hash', source_total_cents: 90000 }],
    parts: [{ id: 'private-part', version_id: 'private-version', receipt_id: '7', receipt_version: 1,
      receipt_hash: 'private-receipt-hash', receipt_basis: inboundReceiptBasis(receipt), amount_cents: 90000,
      covered_weight_lb: 40000, coverage_kind: 'full_receipt' }],
    receiptVersions: [{ id: 1, source, receipt_id: '7', version_no: 1, content_hash: 'private-receipt-hash', state: 'present', data: receipt }] };
  const input = { invoices: [{ id: 'invoice', invoice_number: 'AMERICA-A', invoice_date: '2026-06-24',
      release_number: '1002-1159', record_status: 'active', currency: 'USD', customer_name: 'Synthetic customer' }],
    items: [{ id: 'invoice-line', invoice_id: 'invoice', description: 'Stock Paper', quantity: 20000, unit_price: 0.2 }],
    groups: [{ id: 'paper', display_name: 'Paper', active: true }],
    groupNames: [{ group_id: 'paper', source: 'invoice', name_key: nameKey('Stock Paper'), raw_name: 'Stock Paper' }],
    nameUnits: [{ name_key: nameKey('Stock Paper'), unit: 'lb' }],
    groupCosts: [{ group_id: 'paper', cost_per_lb: 0.05, commission_per_lb: 0 }],
    terms: [{ invoice_id: 'invoice', basis: 'EXW', shipping_terms: 'EXW' }],
    bills: [bill], billLines: [line], warehouseRows, warehouseSource: source, warehouseOn: false };
  return { input, evidence, warehouseRows, proofs };
}
function context(f, historyFloor) {
  const e = prepareInboundMappingEvidence({ ...f.evidence, floor: historyFloor });
  return { source, warehouseRows: f.warehouseRows, proofs: f.proofs, calculated: e.calculated,
    bills: f.evidence.bills.filter(bill => !historyFloor || bill.bill_date >= historyFloor) };
}
function assembled(f, historyFloor) {
  return projectForWindow(assembleProfitability({ ...clone(f.input), inboundCostContext: context(f, historyFloor) }), historyFloor);
}
async function cashSource(f, historyFloor) {
  const api = load('src/lib/profitability-cash-source.js', {
    './profitability-load-server': { loadProfitabilityInput: async () => ({ input: clone(f.input) }),
      fetchAllRows: async build => (await build()).data },
    './profitability-inbound-report-server': { loadInboundReportContext: async (db, options) => context(f, options.floor) },
  });
  const db = { from(table) {
    assert.equal(table, 'vendor_bills');
    const q = { select(fields) { assert.equal(fields, 'id,validation_status,disputed'); return q; },
      eq() { return q; }, or() { return q; }, order() { return q; },
      then(resolve, reject) { return Promise.resolve({ data: clone(f.input.bills) }).then(resolve, reject); } };
    return q;
  } };
  return api.loadCashProfitability(db, { from: floor, to: '2026-06-30', floor: historyFloor });
}
function cashReport(p, bills = [], transfers = [], banks = []) {
  return buildProfitabilityCashFlow({ profitability: p, periods: [{ from: floor, to: '2026-06-30', stats: {
    ok: true, rows_visible: true, raw_bills: bills, raw_bank_transactions: banks, bill_payment_links: [],
    spending: { party_funds: [{ party: 'RTM', transfers }] },
  } }] }, { from: floor, to: '2026-06-30', includeKtc: true });
}
function noPrivateDetails(value) {
  const text = JSON.stringify(value);
  for (const term of ['hidden-may-bill', 'PRIVATE-14488', 'Private carrier', 'private-line', 'private-proof',
    'private-part', 'private-version', 'private-receipt-hash', 'private-source-hash']) assert.ok(!text.includes(term), term + ' leaked');
}

test('report loader forwards strict history floor and the same payroll-filtered reader', async () => {
  const f = fixture(), database = { payrollFiltered: true, from(table) {
    assert.equal(table, 'pnl_inbound_order_reads');
    const q = { select() { return q; }, eq() { return q; }, order() { return q; }, range: async () => ({ data: [] }) }; return q;
  } };
  let calls = 0;
  const api = load('src/lib/profitability-inbound-report-server.js', {
    './profitability-inbound-mappings-server': { inboundMappingError: message => Error(message),
      loadInboundMappingEvidence: async (db, scope) => {
        calls++; assert.equal(db, database); assert.deepEqual(scope, { source, floor });
        return { ...prepareInboundMappingEvidence({ ...f.evidence, ...scope }),
          bills: f.evidence.bills.filter(bill => bill.bill_date >= scope.floor), receiptVersions: f.evidence.receiptVersions };
      } },
    './profitability-inbound-order-server': { resolveInboundOrderEvidence: () => f.proofs },
    './weight-check-feed-server': { receiptsFeedConfig: () => ({ source }) },
  });
  const c = await api.loadInboundReportContext(database, { warehouseRows: f.warehouseRows, warehouseSource: source,
    floor, env: { PNL_INBOUND_RECEIPT_COSTS: 'yes' } });
  assert.equal(calls, 1); assert.equal(c.bills.length, 0); assert.equal(c.calculated.totals.allocated_cents, 0);
});

test('May receipt bill cannot replace June employee estimate; unrestricted owner evidence remains distinct', () => {
  const f = fixture(), limited = assembled(f, floor), full = assembled(f, null);
  assert.equal(limited.cells[0].inbound_allowance, 400);
  assert.equal(limited.cells[0].inbound_receipt_review.applied, false);
  assert.equal(limited.cells[0].inbound_receipt_review.status, 'estimate_retained');
  assert.equal(limited.inbound_history.basis, 'in_window_evidence');
  assert.equal(limited.inbound_history.floor, floor);
  assert.match(limited.bills_note, /Limited history.*Estimates remain/);
  assert.equal(full.cells[0].inbound_allowance, 450);
  assert.equal(full.inbound_stock_sources[0].remaining_cents, 45000);
  assert.equal(limited.inbound_stock_sources.length, 0); noPrivateDetails(limited);
});

test('in-window validated receipt allocations and stock remain intact through cash engine', async () => {
  const f = fixture(floor), p = await cashSource(f, floor), r = cashReport(p, f.input.bills);
  assert.equal(p.cells[0].inbound_allowance, 450);
  assert.equal(p.cells[0].cost_evidence.inbound_allowance.allocations[0].actual_cents, 45000);
  assert.equal(p.inbound_stock_sources[0].remaining_cents, 45000);
  assert.equal(r.profitability.rows.find(row => row.category === 'inbound_allowance').cents, 45000);
  assert.equal(r.inbound_history.basis, 'in_window_evidence');
  assert.match(r.warnings.find(w => w.code === 'inbound_history_limited').message, /Estimates remain/);
  assert.ok(!Object.hasOwn(p, 'inbound_bill_summaries'));
});

test('June RTM funding with old May receipt bill retains restricted fallback, not historical stock authority', async () => {
  const f = fixture(), p = await cashSource(f, floor);
  const banks = [{ id: 'june-wire', amount_abs: 900, direction: 'out', date: '2026-06-15', posted_date: '2026-06-15',
    iso_currency: 'USD', third_party_payer: 'RTM', classification: 'vendor_payment' }];
  // Restricted stats do not expose the older bill/payment detail. The visible
  // bank movement is still $900; no hidden stock or paid-bill evidence is inferred.
  const r = cashReport(p, [], [{ id: 'june-wire', lifetime_rows: [], lifetime_fee_rows: [], approved_bill_rows: [] }], banks);
  assert.equal(p.cells[0].inbound_allowance, 400); assert.equal(p.inbound_stock_sources.length, 0);
  assert.equal(r.cash.totals.bank_payments_cents, 90000);
  assert.equal(r.cash.wireGroups[0].inventory_funding_cents, 0);
  assert.equal(r.cash.wireGroups[0].cost_overlap_cents, 0);
  assert.equal(r.cash.wireGroups[0].provisional_fee_cents, 90000);
  assert.ok(r.warnings.some(w => w.code === 'inbound_history_limited')); noPrivateDetails(p); noPrivateDetails(r);
});

test('old internal-summary field is ignored by cash engine and never returned', async () => {
  const f = fixture(), p = await cashSource(f, floor), baseline = cashReport(p);
  const modified = cashReport({ ...p, inbound_bill_summaries: [{ ...f.input.bills[0], total_amount: 'invalid' }] });
  assert.deepEqual(modified, baseline); noPrivateDetails(modified);
});

test('final redaction removes old bill/stock/proof identities without creating hidden-cost aggregates', () => {
  const original = assembled(fixture(), null), before = JSON.stringify(original), dates = inboundBillDateIndex(original);
  const r = redactInboundReportEvidence(original, floor, { billDates: dates });
  noPrivateDetails(r); assert.equal(JSON.stringify(original), before);
  assert.deepEqual(r.cells[0].cost_evidence.inbound_allowance.hidden_allocations, { history_hidden: true });
  assert.deepEqual(r.cells[0].cost_evidence.inbound_allowance.allocations, []);
  assert.deepEqual(r.cells[0].cost_review.inbound_allowance.bill_ids, []);
  assert.equal(r.inbound_stock_sources[0].remaining_cents, undefined);
});

test('final cash redaction applies source bill dates to wire children and warnings', () => {
  const r = redactInboundReportEvidence({ cash: { wireGroups: [{ id: 'wire', details: [{ bill_id: 'hidden-may-bill',
    id: 'contains-hidden-may-bill', who: 'Private carrier', cents: 90000 }] }] },
    warnings: [{ sourceId: 'hidden-may-bill', message: 'Review incomplete receipt evidence' }] }, floor,
    { billDates: { 'hidden-may-bill': '2026-05-28' } });
  noPrivateDetails(r); assert.equal(r.cash.wireGroups[0].details[0].cents, undefined);
  assert.equal(r.warnings[0].sourceId, null);
});

test('unrelated legacy cost policy and permitted in-window evidence are not silently changed', () => {
  const legacy = { totals: { profit: 123 }, cells: [{ inbound_allowance: 400,
    cost_sources: [{ bill_id: 'legacy-bill', bill_date: '2026-05-28', cost: 100 }] }] };
  const r = projectForWindow(legacy, floor);
  assert.equal(r.totals.profit, 123); assert.equal(r.cells[0].inbound_allowance, 400);
  assert.deepEqual(r.cells[0].cost_sources, []); assert.equal(r.inbound_history, undefined);
  const allowed = assembled(fixture(floor), floor);
  assert.equal(allowed.cells[0].cost_evidence.inbound_allowance.bills[0].bill_id, 'hidden-may-bill');
});

test('invalid floor fails closed; no-floor evidence remains unchanged', () => {
  assert.throws(() => redactInboundReportEvidence({}, '2026-02-30'), /Invalid inbound history floor/);
  const p = assembled(fixture(), null);
  assert.deepEqual(redactInboundReportEvidence(p, null), p);
});

test('limited-history note uses existing report warning and legacy bill-note displays', () => {
  assert.match(fs.readFileSync(path.join(root, 'src/components/ProfitabilityCashFlowTab.jsx'), 'utf8'), /warning\.message/);
  assert.match(fs.readFileSync(path.join(root, 'src/components/ProfitabilityTab.jsx'), 'utf8'), /\{data\.bills_note\}/);
});

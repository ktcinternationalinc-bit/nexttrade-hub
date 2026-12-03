// Synthetic evidence and query doubles only. No credentials, network or writes.
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('sucrase/register');
const { inboundBillSnapshot, inboundReceiptBasis, prepareInboundMappingEvidence, loadInboundMappingEvidence } = require('../src/lib/profitability-inbound-mappings-server');
const SOURCE = 'nextrade-live';
const clone = value => JSON.parse(JSON.stringify(value));
function fixture() {
  const bill = { id: 'b1', bill_number: '14488', vendor_name: 'Synthetic carrier', bill_date: '2026-06-10', record_status: 'active',
    currency: 'USD', disputed: false, validation_status: 'pending', bill_type: 'trucking', shipment_direction: 'inbound' };
  const line = { id: 'l1', bill_id: 'b1', line_kind: 'charge', description: 'Inbound two loads', qty: 2, unit: 'load', amount: 725, cost_amount: null };
  const receipts = [1, 2].map(n => ({ id: 'r' + n, source: SOURCE, state: 'present', read_complete: true, is_draf: 0,
    log_count: 2, warehouse: { id: 'w1', name: 'Houston' }, logs: [
      { id: 'p' + n + 'a', weight: 10000, is_scan_out: 1, out_count: 1, out_order_id: 'o1', out_release_number: '1002-1159',
        out_status: 'shipped', out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0 },
      { id: 'p' + n + 'b', weight: 10000, is_scan_out: 0, out_count: 0, out_in_house: null, out_draft: null }
    ] }));
  const version = { id: 'v1', bill_id: bill.id, bill_line_id: line.id, revision: 1, source: SOURCE,
    bill_snapshot: inboundBillSnapshot(bill, line), source_hash: 'source-1', source_total_cents: 72500 };
  return { source: SOURCE, floor: null, bills: [bill], lines: [line], versions: [version],
    parts: receipts.map((r, i) => ({ id: 'a' + i, version_id: version.id, receipt_id: r.id, receipt_version: 1, receipt_hash: 'receipt-' + i,
      receipt_basis: inboundReceiptBasis(r), amount_cents: i === 0 ? 30000 : 42500, covered_weight_lb: 20000, coverage_kind: 'full_receipt' })),
    receiptVersions: receipts.map((r, i) => ({ id: i + 1, source: SOURCE, receipt_id: r.id, version_no: 1, content_hash: 'receipt-' + i, state: 'present', data: r })) };
}
const run = input => prepareInboundMappingEvidence(input);
const sum = (rows, field) => rows.reduce((n, r) => n + r[field], 0);

test('unreviewed two-load bill replaces only covered estimates, retaining stock shares', () => {
  const r = run(fixture());
  assert.equal(r.calculated.totals.allocated_cents, 72500);
  assert.equal(r.calculated.totals.unreviewed_cents, 72500);
  assert.equal(r.calculated.totals.confirmed_cents, 0);
  assert.equal(r.calculated.orders[0].allocated_cents, 36250);
  assert.equal(sum(r.calculated.receipts.map(x => x.portions.inventory), 'allocated_cents'), 36250);
  assert.equal(r.calculated.source_budgets[0].remaining_cents, 0);
  assert.equal(r.warehouse_read, false);
  assert.equal(r.receipt_population, 'stored_receipts_only');
});

test('validation rechecks current evidence without another charge or source rewrite', () => {
  const f = fixture(), before = run(f);
  f.bills[0].validation_status = 'validated';
  const after = run(f);
  assert.equal(after.calculated.totals.allocated_cents, before.calculated.totals.allocated_cents);
  assert.equal(after.calculated.totals.confirmed_cents, 72500);
  assert.equal(after.calculated.totals.unreviewed_cents, 0);
  assert.deepEqual(after.mappings[0].flags, []);
});

test('new ordinary scan-out attributes stock to its order without reapproving unchanged inbound basis', () => {
  const f = fixture();
  const next = clone(f.receiptVersions[0]);
  next.id = 3; next.version_no = 2; next.content_hash = 'new-outbound-version';
  Object.assign(next.data.logs[1], { ...next.data.logs[0], id: next.data.logs[1].id, out_order_id: 'o2', out_release_number: '1002-1200' });
  f.receiptVersions.push(next);
  const r = run(f);
  assert.equal(r.calculated.totals.allocated_cents, 72500);
  assert.equal(r.calculated.orders.find(x => x.order_id === 'o2').allocated_cents, 15000);
  assert.deepEqual(r.mappings[0].parts[0].flags, []);
  assert.equal(r.mappings[0].parts[0].receipt_version, 1);
  assert.equal(r.mappings[0].parts[0].current_receipt_version, 2);
});

test('changed original weights invalidate only affected reviewed receipt coverage', () => {
  const f = fixture();
  f.receiptVersions[0].data.logs[0].weight = 9000;
  const r = run(f);
  assert.equal(r.calculated.totals.allocated_cents, 42500);
  assert(r.mappings[0].parts[0].flags.includes('receipt_source_changed'));
  assert.equal(r.calculated.source_budgets[0].assigned_cents, 72500);
});

test('changed membership or warehouse cannot silently reuse the approval', () => {
  for (const change of [r => { r.logs[0].id = 'different-pallet'; }, r => { r.warehouse.name = 'Cambridge'; }]) {
    const f = fixture(); change(f.receiptVersions[0].data);
    const r = run(f);
    assert(r.mappings[0].parts[0].flags.includes('receipt_source_changed'));
    assert.equal(r.calculated.totals.allocated_cents, 42500);
  }
});

test('draft, missing, removed and misidentified receipts never authorize actual cost', () => {
  for (const change of [f => { f.receiptVersions[0].data.is_draf = 1; }, f => { f.receiptVersions.shift(); },
    f => { f.receiptVersions[0].state = 'removed'; }, f => { f.receiptVersions[0].data.source = 'different'; }]) {
    const f = fixture(); change(f);
    const r = run(f);
    assert.equal(r.calculated.totals.allocated_cents, 42500);
    assert(r.mappings[0].parts[0].flags.includes('receipt_source_changed'));
  }
});

test('bill price, identity, classification, currency and dispute changes fail closed', () => {
  for (const change of [f => { f.lines[0].amount = 800; }, f => { f.lines[0].description = 'Different service'; },
    f => { f.lines[0].line_kind = 'item'; }, f => { f.bills[0].currency = 'CAD'; }, f => { f.bills[0].disputed = true; },
    f => { f.bills[0].record_status = 'void'; }]) {
    const f = fixture(); change(f);
    const r = run(f);
    assert.equal(r.calculated.totals.allocated_cents, 0);
    assert(r.mappings[0].flags.length);
    assert.equal(r.calculated.totals.remaining_estimate_cents, 80000);
  }
});

test('latest global version wins; old source and removed versions cannot resurrect', () => {
  const f = fixture();
  f.versions.push({ ...f.versions[0], id: 'v2', revision: 2, source: 'nextrade-staging' });
  assert.equal(run(f).mappings.length, 0);
  f.versions[1].source = SOURCE;
  const r = run(f);
  assert.equal(r.mappings.length, 1);
  assert.equal(r.mappings[0].retired, true);
  assert.equal(r.calculated.totals.allocated_cents, 0);
  assert.equal(f.parts.length, 2);
});

test('inaccessible or old bill mappings do not leak costs, IDs or source budgets', () => {
  for (const change of [f => { f.bills = []; }, f => { f.floor = '2026-07-01'; }, f => { f.bills[0].wave_business_id = 'EGYPT'; }]) {
    const f = fixture(); change(f);
    const r = run(f);
    assert.equal(r.mappings.length, 0);
    assert.equal(r.calculated.allocations.length, 0);
    assert.equal(r.calculated.source_budgets.length, 0);
    assert(!JSON.stringify(r).includes('Synthetic carrier'));
  }
});

test('conflicting current versions fail rather than choose one arbitrarily', () => {
  const f = fixture(); f.versions.push({ ...f.versions[0], source_hash: 'conflict' });
  assert.throws(() => run(f), /Conflicting/);
});

test('receipt basis ignores tare, customer units, timestamps and link labels but retains original pounds', () => {
  const f = fixture(), before = inboundReceiptBasis(f.receiptVersions[0].data), next = clone(f.receiptVersions[0].data);
  Object.assign(next.logs[0], { weight: '10,000', unit: 'yards', pl_weight: 4000, out_release_number: 'CHANGED', updated_at: 'later' });
  assert.deepEqual(inboundReceiptBasis(next), before);
  next.logs.reverse();
  assert.deepEqual(inboundReceiptBasis(next), before);
});

test('invalid scan weights, count and duplicate pallet IDs cannot produce a basis', () => {
  for (const change of [r => { r.logs[0].weight = '1,00'; }, r => { r.logs[0].weight = '0'; },
    r => { r.logs[0].weight = '1.1234567'; }, r => { r.logs[0].id = r.logs[1].id; }, r => { r.log_count = 1; }]) {
    const r = fixture().receiptVersions[0].data; change(r);
    assert.throws(() => inboundReceiptBasis(r));
  }
});

test('pre-June receipts remain usable for current scoped bill costs', () => {
  const f = fixture(); f.receiptVersions[0].data.receipt_date = '2025-11-01'; f.floor = '2026-06-01';
  assert.equal(run(f).calculated.totals.allocated_cents, 72500);
});

test('inputs remain unchanged and reordered versions reproduce the result', () => {
  const f = fixture(), before = clone(f), a = run(f);
  assert.deepEqual(f, before);
  f.receiptVersions.reverse();
  const b = run(f);
  assert.deepEqual(b.calculated, a.calculated);
});

test('missing migration is an explicit unavailable state, never empty-success costing', async () => {
  const db = { from() { const q = { select: () => q, order: () => q, range: async () => ({ error: { code: '42P01' } }) }; return q; } };
  await assert.rejects(loadInboundMappingEvidence(db, { source: SOURCE }), /not installed/);
});

test('unreadable persisted rows fail closed rather than partial output', async () => {
  const db = { from() { const q = { select: () => q, order: () => q, range: async () => ({ data: [], error: { code: '42501' } }) }; return q; } };
  await assert.rejects(loadInboundMappingEvidence(db, { source: SOURCE }), /could not be read/);
});

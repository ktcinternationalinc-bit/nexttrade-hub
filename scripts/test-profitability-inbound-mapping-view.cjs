const assert = require('node:assert/strict');
const { test } = require('node:test');
require('sucrase/register');
const { mappingAmountCents, receiptChoices, draftForLine, checkMappingDraft } = require('../src/lib/profitability-inbound-mapping-view');
const source = 'nextrade-live';
function fixture() {
  const receipts = [1, 2].map(n => ({ id: 'r' + n, reference_number: '8022297' + n, receipt_date: '2026-06-01',
    source, state: 'present', read_complete: true, is_draf: 0, version_no: 2, content_hash: 'current-' + n,
    warehouse: { id: 'w1', name: 'Houston' }, log_count: 2,
    logs: [{ id: 'p' + n, weight: 50, is_scan_out: 1, out_count: 1, out_order_id: 'o1', out_release_number: '1002-1159',
      out_status: 'shipped', out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0 },
    { id: 'q' + n, weight: 50, is_scan_out: 0, out_count: 0 }] }));
  const line = { id: 'l1', eligible: true, cost_amount: null, amount: 725, description: 'Two loads',
    bill: { id: 'b1', bill_number: '14488', validation_status: 'pending' } };
  const parts = receipts.map((r, i) => ({ receipt_id: r.id, amount: i === 0 ? '300.00' : '425.00', covered_weight_lb: '100', coverage_kind: 'full_receipt' }));
  return { source, line, receipts, parts };
}

test('bill decimals round like SQL, user allocations require exact cents', () => {
  assert.equal(mappingAmountCents('1,234.50'), 123450);
  assert.equal(mappingAmountCents('1.005', true), 101);
  assert.equal(mappingAmountCents('1.004', true), 100);
  assert.equal(mappingAmountCents('0'), 0);
  for (const value of ['', null, true, '-1', '1e5', '1,20', 'NaN', '90071992547410', '1.005']) assert.equal(mappingAmountCents(value), null);
});

test('receipt choices show original pounds/reference/date and current version readiness', () => {
  const f = fixture(), rows = receiptChoices(f.receipts);
  assert.equal(rows[0].weight_lb, 100); assert.equal(rows[0].pallet_count, 2);
  assert.match(rows[0].label, /80222971.*2026-06-01.*Houston.*100 lb/);
  assert.equal(rows[0].ready, true);
  f.receipts[0].invoice_weight = 99999; f.receipts[0].tare = 110;
  assert.equal(receiptChoices(f.receipts)[0].weight_lb, 100);
});

test('draft, incomplete, missing-version and conflicting receipts stay visible but unavailable', () => {
  for (const patch of [{ is_draf: 1 }, { read_complete: false }, { state: 'removed' }, { content_hash: '' }, { version_no: null }]) {
    const f = fixture(); Object.assign(f.receipts[0], patch);
    const choice = receiptChoices(f.receipts).find(row => row.id === 'r1');
    assert.equal(choice.ready, false); assert(choice.reason);
    assert.equal(checkMappingDraft(f).ok, false);
  }
  const f = fixture(); f.receipts.push(structuredClone(f.receipts[0]));
  assert(receiptChoices(f.receipts).filter(row => row.id === 'r1').every(row => !row.ready));
});

test('saved draft preserves amounts and partial/full selections without automatic redistribution', () => {
  const line = { mapping: { parts: [{ receipt_id: 'r1', amount_cents: 12345, covered_weight_lb: '50.25', coverage_kind: 'partial_weight' }] } };
  assert.deepEqual(draftForLine(line), [{ receipt_id: 'r1', amount: '123.45', covered_weight_lb: '50.25', coverage_kind: 'partial_weight' }]);
  assert.deepEqual(draftForLine({}), []);
});

test('proposed multi-load allocation conserves $725 across sold and stock and stays unreviewed', () => {
  const r = checkMappingDraft(fixture());
  assert.equal(r.ok, true); assert.deepEqual(r.errors, []);
  assert.equal(r.allocated_cents, 72500); assert.equal(r.remaining_cents, 0);
  assert.equal(r.preview.totals.portions.sold.allocated_cents, 36250);
  assert.equal(r.preview.totals.portions.inventory.allocated_cents, 36250);
  assert.equal(r.preview.totals.unreviewed_cents, 72500);
  assert.equal(r.preview.orders[0].order_id, 'o1');
  assert.equal(r.payloadParts[0].receipt_version, 2); assert.equal(r.payloadParts[0].receipt_hash, 'current-1');
});

test('validation changes preview status only, never adds a second cost', () => {
  const f = fixture(), before = checkMappingDraft(f);
  f.line.bill.validation_status = 'validated'; const after = checkMappingDraft(f);
  assert.equal(after.preview.totals.allocated_cents, before.preview.totals.allocated_cents);
  assert.equal(after.preview.totals.confirmed_cents, 72500);
});

test('partial service keeps remaining estimate only on uncovered scan-in pounds', () => {
  const f = fixture(); f.parts = [{ receipt_id: 'r1', amount: '1.00', covered_weight_lb: '50', coverage_kind: 'partial_weight' }];
  const r = checkMappingDraft(f); assert.equal(r.ok, true);
  assert.equal(r.remaining_cents, 72400); assert.equal(r.preview.totals.remaining_estimate_cents, 100);
  assert.equal(r.preview.totals.inbound_allowance_cents, 200);
});

test('zero-dollar evidence is intentional coverage, not a missing amount', () => {
  const f = fixture(); f.parts[0].amount = '0.00';
  const r = checkMappingDraft(f); assert.equal(r.ok, true);
  assert.equal(r.allocated_cents, 42500); assert.equal(r.remaining_cents, 30000);
  assert.equal(r.preview.receipts.find(row => row.receipt_id === 'r1').remaining_estimate_cents, 0);
});

test('over-amount, duplicate receipt, wrong source and absent parts refuse a payload preview', () => {
  const changes = [f => { f.parts[0].amount = '300.01'; }, f => { f.parts.push(f.parts[0]); },
    f => { f.source = 'nextrade-staging'; }, f => { f.parts = []; }, f => { f.line.eligible = false; }];
  for (const change of changes) { const f = fixture(); change(f); const r = checkMappingDraft(f); assert.equal(r.ok, false); assert.equal(r.preview, null); assert(r.errors.length); }
});

test('weight coverage uses receipt weight, never invoice weight or full-coverage label alone', () => {
  for (const patch of [{ covered_weight_lb: '101' }, { covered_weight_lb: '99' }, { covered_weight_lb: '0' },
    { covered_weight_lb: '1.0000001' }, { coverage_kind: 'unlimited' }, { receipt_id: 'missing' }]) {
    const f = fixture(); Object.assign(f.parts[0], patch);
    assert.equal(checkMappingDraft(f).ok, false);
  }
});

test('in-house and ambiguous pallets retain their own proposed cost', () => {
  const f = fixture(); f.receipts[0].logs[0].out_in_house = 1;
  f.receipts[1].logs[0].out_count = 2; f.receipts[1].logs[0].out_order_id = '';
  const r = checkMappingDraft(f); assert.equal(r.ok, true);
  assert.equal(r.preview.totals.portions.in_house.allocated_cents, 15000);
  assert.equal(r.preview.totals.portions.unresolved.allocated_cents, 21250);
  assert.equal(r.preview.orders.length, 0);
});

test('review input is unchanged and receipt reorder cannot change allocated cents', () => {
  const f = fixture(), original = structuredClone(f), before = checkMappingDraft(f);
  assert.deepEqual(f, original);
  f.receipts.reverse(); f.parts.reverse(); const after = checkMappingDraft(f);
  assert.deepEqual(after.preview, before.preview);
});

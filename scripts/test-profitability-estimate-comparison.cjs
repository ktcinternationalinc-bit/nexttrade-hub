// Actual authenticated route -> strict loader -> engine -> comparison. Synthetic DB only.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, seed, writes, uuid, INVOICE, LINE, TABLE } = require('./test-profitability-estimate-snapshots-server.cjs');
const clone = structuredClone;
function fixture() {
  const h = harness(); seed(h);
  h.tables.accounting_invoice_items.push({ ...h.tables.accounting_invoice_items[0], id: uuid('second-line'), quantity: 2000 });
  h.tables.pl_line_units.push({ invoice_item_id: uuid('second-line'), unit: 'lb' });
  h.tables.accounting_invoices[0].total_amount = 3000;
  const api = h.load('src/lib/profitability-estimate-snapshots.js');
  return { h, api, preview: () => h.post({ action: 'preview' }), pure: document => {
    const copy = clone(document); delete copy.capture_context; return copy;
  } };
}
function bill(h, name = 'first', amount = 900, validated = false) {
  const id = uuid(name + '-bill');
  h.tables.vendor_bills = [{ id, bill_number: 'SYN-' + name, vendor_name: 'Synthetic supplier', bill_date: '2026-06-01',
    total_amount: amount, record_status: 'active', bill_type: 'supplier', shipment_direction: 'inbound', release_number: '1002-101',
    disputed: false, validation_status: validated ? 'validated' : 'pending', currency: 'USD',
    wave_business_id: h.load('src/lib/business-of.js').US_WAVE_BUSINESS_ID }];
  h.tables.vendor_bill_lines = [{ id: uuid(name + '-bill-line'), bill_id: id, line_kind: 'item', description: 'Plastic film',
    qty: 3000, unit: 'lb', unit_price: amount / 3000, amount, cost_amount: amount, commission_amount: 0 }];
  return id;
}
const base = comparison => comparison.components.find(row => row.category === 'base_cost');
const baseRows = comparison => comparison.rows.filter(row => row.category === 'base_cost');
const bills = row => row.cost_evidence?.bills?.map(b => b.bill_id) || [];
async function save(f, preview) {
  return (await f.h.post({ action: 'capture', request_id: uuid('comparison-request'), preview_hash: preview.preview_hash,
    expected_revision: preview.expected_revision, reason: 'Synthetic reviewed costs before replacement' })).snapshot;
}

test('actual preview exposes reconstructed costs, never original history, without writes', async () => {
  const f = fixture(), before = clone(f.h.tables), preview = await f.preview();
  const breakdown = f.api.estimateSnapshotCostBreakdown(preview.document);
  assert.deepEqual(breakdown.original_estimate, { available: false, reason: 'not_captured_contemporaneously' });
  assert.equal(breakdown.basis, 'reconstructed_current_rules');
  assert.equal(base(breakdown).saved.cents, 75000); assert.equal(base(breakdown).current.cents, 75000);
  assert.equal(baseRows(breakdown).length, 2); assert.deepEqual(f.h.tables, before); assert.equal(writes(f.h).length, 0);
});

test('multiple same-product invoice lines aggregate once without collapsing line identities', async () => {
  const f = fixture(); bill(f.h); const d = (await f.preview()).document, result = f.api.estimateSnapshotCostBreakdown(d);
  assert.equal(base(result).current.cents, 90000); assert.equal(base(result).saved.cents, 75000);
  assert.equal(base(result).delta_cents, 15000); assert.equal(base(result).current.row_count, 2);
  assert.deepEqual(baseRows(result).map(row => row.current_cents).sort((a, b) => a - b), [30000, 60000]);
  assert.equal(new Set(baseRows(result).map(row => row.line_id)).size, 2);
});

test('multiple supplier cost rows do not multiply a shared bill across invoice lines', async () => {
  const f = fixture(), id = bill(f.h);
  const line = f.h.tables.vendor_bill_lines[0];
  f.h.tables.vendor_bill_lines = [{ ...line, qty: 1000, amount: 300, cost_amount: 300 },
    { ...line, id: uuid('other-bill-line'), qty: 2000, amount: 600, cost_amount: 600 }];
  const result = f.api.estimateSnapshotCostBreakdown((await f.preview()).document);
  assert.equal(base(result).current.cents, 90000);
  assert(baseRows(result).every(row => bills(row.current).includes(id)));
});

test('source refresh is explicit and saved as-of evidence remains byte-for-byte immutable', async () => {
  const f = fixture(), preview = await f.preview(), snapshot = await save(f, preview);
  const frozen = f.api.canonicalEstimateSnapshot(snapshot.document), costBefore = base(f.api.estimateSnapshotCostBreakdown(preview.document)).current.cents;
  bill(f.h); const current = (await f.preview()).document;
  assert.notEqual(base(f.api.estimateSnapshotCostBreakdown(current)).current.cents, costBefore);
  const detail = await f.h.post({ action: 'detail', id: snapshot.id });
  assert.equal(f.api.canonicalEstimateSnapshot(detail.snapshot.document), frozen);
  assert.equal(detail.snapshot.document.original_estimate.available, false); assert.equal(writes(f.h).length, 1);
});

test('bill replacement compares old and new source references without double costing', async () => {
  const f = fixture(), old = bill(f.h), before = (await f.preview()).document;
  const replacement = bill(f.h, 'replacement', 1050, true), current = (await f.preview()).document;
  const comparison = f.api.compareEstimateSnapshotDocuments(before, current);
  assert.equal(base(comparison).saved.cents, 90000); assert.equal(base(comparison).current.cents, 105000);
  assert.equal(base(comparison).delta_cents, 15000);
  for (const row of baseRows(comparison)) {
    assert(bills(row.saved).includes(old)); assert(!bills(row.current).includes(old));
    assert(bills(row.current).includes(replacement)); assert.equal(row.change, 'changed');
  }
  assert.equal(writes(f.h).length, 0);
});

test('equal-dollar bill replacement remains an evidence change, not unchanged', async () => {
  const f = fixture(); bill(f.h); const before = (await f.preview()).document;
  bill(f.h, 'replacement', 900); const comparison = f.api.compareEstimateSnapshotDocuments(before, (await f.preview()).document);
  assert.equal(base(comparison).delta_cents, 0); assert.equal(base(comparison).changed_rows, 2);
  assert(baseRows(comparison).every(row => row.change === 'changed' && row.delta_cents === 0));
});

test('unmatched supplier description returns to configured estimate without rewriting saved bill evidence', async () => {
  const f = fixture(), id = bill(f.h), before = (await f.preview()).document;
  f.h.tables.pl_group_names = f.h.tables.pl_group_names.filter(row => row.source !== 'bill');
  const comparison = f.api.compareEstimateSnapshotDocuments(before, (await f.preview()).document);
  assert.equal(base(comparison).saved.cents, 90000); assert.equal(base(comparison).current.cents, 75000);
  assert.equal(base(comparison).delta_cents, -15000);
  for (const row of baseRows(comparison)) { assert(bills(row.saved).includes(id)); assert.deepEqual(bills(row.current), []); }
});

test('validation refresh changes evidence status with no second cost deduction', async () => {
  const f = fixture(); bill(f.h); const before = (await f.preview()).document;
  f.h.tables.vendor_bills[0].validation_status = 'validated';
  const comparison = f.api.compareEstimateSnapshotDocuments(before, (await f.preview()).document);
  assert.equal(base(comparison).delta_cents, 0); assert.equal(base(comparison).changed_rows, 2);
  assert(baseRows(comparison).every(row => row.saved.bill_review_status === 'unreviewed' && row.current.bill_review_status === 'validated'));
});

test('edited configured rates are current reconstruction, never retroactive original values', async () => {
  const f = fixture(); bill(f.h); const before = (await f.preview()).document;
  f.h.tables.pl_group_costs[0].cost_per_lb = 0.4;
  const after = (await f.preview()).document;
  assert.equal(base(f.api.estimateSnapshotCostBreakdown(before)).saved.cents, 75000);
  assert.equal(base(f.api.estimateSnapshotCostBreakdown(after)).saved.cents, 120000);
  assert.equal(base(f.api.estimateSnapshotCostBreakdown(after)).current.cents, 90000);
  assert.equal(after.original_estimate.available, false);
});

test('re-saving the same manual rate changes only the corrected line evidence', async () => {
  const f = fixture(), first = '2026-06-03T10:00:00Z', second = '2026-06-04T10:00:00Z';
  const correction = { invoice_item_id: LINE, rate: 0.253159, unit: 'lb', updated_at: first, needs_cost: false };
  f.h.tables.pl_line_cost_corrections.push(correction);
  const snapshot = await save(f, await f.preview());
  correction.updated_at = second;
  const saved = f.pure((await f.h.post({ action: 'detail', id: snapshot.id })).snapshot.document);
  const current = (await f.preview()).document;
  for (const section of ['current', 'reconstructed_baseline']) {
    const row = saved[section].rows.find(r => r.line_id === LINE && r.category === 'base_cost');
    assert.deepEqual(row.applied_correction, { rate: 0.253159, unit: 'lb', updated_at: first });
  }
  const result = f.api.compareEstimateSnapshotDocuments(saved, current);
  const pair = baseRows(result).find(r => r.line_id === LINE);
  assert.equal(pair.current.applied_correction.updated_at, second);
  assert.equal(pair.change, 'changed'); assert.equal(pair.delta_cents, 0);
  assert.deepEqual(result.rows.filter(r => r.change !== 'unchanged').map(r => r.id), [pair.id]);
  bill(f.h);
  const billed = (await f.preview()).document;
  assert.equal(billed.current.rows.find(r => r.id === pair.id).applied_correction, undefined);
  assert.equal(billed.reconstructed_baseline.rows.find(r => r.id === pair.id).applied_correction.rate, correction.rate);
});

test('yard correction keeps its source rate and unit even when its line total is unknown', async () => {
  const f = fixture(), item = f.h.tables.accounting_invoice_items.find(row => row.id === LINE);
  item.description = 'Headliner'; item.wave_product_name = 'Headliner';
  f.h.tables.pl_line_units.find(row => row.invoice_item_id === LINE).unit = 'yd';
  const correction = { invoice_item_id: LINE, rate: 1.234567, unit: 'yd', updated_at: '2026-06-03T10:00:00Z', needs_cost: false };
  f.h.tables.pl_line_cost_corrections.push(correction);
  const cost = async () => (await f.preview()).document.current.rows.find(row => row.category === 'base_cost' && row.line_id === LINE);
  const priced = await cost();
  assert.equal(priced.cents, 123457);
  assert.deepEqual(priced.applied_correction, { rate: correction.rate, unit: 'yd', updated_at: correction.updated_at });
  item.quantity = 0;
  const unresolved = await cost();
  assert.equal(unresolved.cents, null);
  assert.deepEqual(unresolved.applied_correction, priced.applied_correction);
});

test('a stored $0.61/lb correction documents the entered rate while a yard line still needs a cost', async () => {
  const f = fixture();
  const item = f.h.tables.accounting_invoice_items.find(row => row.id === LINE);
  item.description = item.wave_product_name = 'Headliner';
  f.h.tables.pl_line_units.find(row => row.invoice_item_id === LINE).unit = 'yd';
  const entered = { rate: 0.61, unit: 'lb', updated_at: '2026-06-03T10:00:00Z', needs_cost: true };
  const correction = { invoice_item_id: LINE, description: 'Headliner', ...entered };
  f.h.tables.pl_line_cost_corrections.push(correction);
  const snapshot = await save(f, await f.preview());
  correction.rate = 0.65;
  const saved = f.pure((await f.h.post({ action: 'detail', id: snapshot.id })).snapshot.document);
  for (const section of [saved.current, saved.reconstructed_baseline]) {
    const row = section.rows.find(row => row.category === 'base_cost' && row.line_id === LINE);
    assert.deepEqual(row.documented_correction, entered);
    assert.deepEqual(row.effective_unit_cost, { rate: null, unit: 'yd' });
    assert.equal(row.cents, null); assert.equal(row.applied_correction, undefined);
  }
  const comparison = f.api.compareEstimateSnapshotDocuments(saved, (await f.preview()).document);
  const pair = baseRows(comparison).find(row => row.line_id === LINE);
  assert.equal(pair.change, 'changed'); assert.equal(pair.delta_cents, null);
  assert.equal(pair.saved.documented_correction.rate, 0.61);
  assert.equal(pair.current.documented_correction.rate, 0.65);
  assert.equal(pair.current_cents, null); assert.equal(pair.current.applied_correction, undefined);

  const earlier = clone(saved);
  for (const section of [earlier.current, earlier.reconstructed_baseline]) {
    const row = section.rows.find(row => row.id === pair.id);
    delete row.documented_correction; delete row.effective_unit_cost;
    row.applied_correction = { rate: null, unit: 'yd', updated_at: entered.updated_at };
  }
  const oldPair = baseRows(f.api.compareEstimateSnapshotDocuments(earlier, saved)).find(row => row.id === pair.id);
  assert.equal(oldPair.saved.documented_correction, undefined);
  assert.deepEqual(oldPair.current.documented_correction, entered);
});

test('a new receipt fallback reason survives capture and changes evidence at the same 2¢/lb', async () => {
  const f = fixture();
  Object.assign(f.h.state.env, { PNL_INBOUND_RECEIPT_COSTS: 'yes',
    NEXTRADE_RECEIPTS_URL: 'https://nextrade-staging.com/api/hub-feed/receipts', NEXTRADE_RECEIPTS_TOKEN: 'synthetic' });
  Object.assign(f.h.tables, { pnl_inbound_cost_versions: [], pnl_inbound_cost_parts: [], wc_receipt_versions: [], pnl_inbound_order_reads: [] });
  const snapshot = await save(f, await f.preview());
  f.h.tables.pl_warehouse_shipping.push({ id: uuid('order'), source: 'nextrade-staging', section: 'main',
    order_id: 101, release_number: '1002-101', release_key: '1002101', status: 'shipped', conflict: false,
    in_latest_feed: true, superseded: false });
  const saved = f.pure((await f.h.post({ action: 'detail', id: snapshot.id })).snapshot.document);
  const current = (await f.preview()).document;
  const result = f.api.compareEstimateSnapshotDocuments(saved, current);
  const inbound = result.rows.filter(row => row.category === 'inbound_allowance');
  assert.equal(inbound.length, 2);
  for (const row of inbound) {
    assert.equal(row.saved.inbound_basis, 'default_2c'); assert.equal(row.current.inbound_basis, 'default_2c');
    assert.match(row.saved.inbound_default_reason, /warehouse order for this release was not found/);
    assert.match(row.current.inbound_default_reason, /no complete scan-in record/);
    assert.equal(row.change, 'changed'); assert.equal(row.delta_cents, 0);
  }
  const baseline = current.reconstructed_baseline.rows.find(row => row.id === inbound[0].id);
  assert.equal(baseline.inbound_basis, 'default_2c'); assert.match(baseline.inbound_default_reason, /not read/);
});

test('legacy v1 snapshots still validate and compare without backfilling missing evidence', async () => {
  const f = fixture();
  f.h.tables.pl_line_cost_corrections.push({ invoice_item_id: LINE, rate: 0.28, unit: 'lb', updated_at: '2026-06-03T10:00:00Z', needs_cost: false });
  const current = (await f.preview()).document, legacy = clone(current);
  for (const projection of [legacy.current, legacy.reconstructed_baseline]) for (const row of projection.rows) {
    delete row.applied_correction; delete row.documented_correction; delete row.effective_unit_cost;
    delete row.inbound_basis; delete row.inbound_default_reason;
  }
  const frozen = JSON.stringify(legacy);
  const result = f.api.compareEstimateSnapshotDocuments(legacy, current);
  const corrected = baseRows(result).find(row => row.line_id === LINE);
  assert.equal(corrected.saved.applied_correction, undefined);
  assert.equal(corrected.current.applied_correction.rate, 0.28);
  assert.equal(corrected.delta_cents, 0); assert.equal(corrected.change, 'changed');
  assert.equal(JSON.stringify(legacy), frozen);
});

test('one unknown line keeps component total unknown while exposing only the known portion', async () => {
  const f = fixture(), before = (await f.preview()).document, after = clone(before);
  after.current.rows.find(row => row.category === 'base_cost' && row.line_id === LINE).cents = null;
  const result = base(f.api.compareEstimateSnapshotDocuments(before, after));
  assert.equal(result.current.cents, null); assert.equal(result.current.known_cents, 50000);
  assert.equal(result.current.unknown_count, 1); assert.equal(result.delta_cents, null);
});

test('added or removed invoice lines are not silently treated as zero-cost variances', async () => {
  const f = fixture(), before = (await f.preview()).document;
  f.h.tables.accounting_invoice_items = f.h.tables.accounting_invoice_items.filter(row => row.id !== LINE);
  const current = (await f.preview()).document, comparison = f.api.compareEstimateSnapshotDocuments(before, current);
  assert.equal(base(comparison).population_changed, true); assert.equal(base(comparison).delta_cents, null);
  assert.equal(baseRows(comparison).find(row => row.line_id === LINE).change, 'removed');
  const reverse = f.api.compareEstimateSnapshotDocuments(current, before);
  assert.equal(base(reverse).delta_cents, null); assert.equal(baseRows(reverse).find(row => row.line_id === LINE).change, 'added');
});

test('saved report exclusion changes remain distinct from source-cost changes', async () => {
  const f = fixture(), before = (await f.preview()).document;
  f.h.tables.profitability_report_selections = [{ company_id: 'KTC', basis: 'profitability', month: '2026-06', currency: 'USD', revision: 1,
    decisions: { categories: {}, items: { ['sales:invoice:' + INVOICE]: { included: false, revision: 1 } } } }];
  const current = (await f.preview()).document, result = base(f.api.compareEstimateSnapshotDocuments(before, current));
  assert.equal(result.current.cents, 0); assert.equal(result.current.included_count, 0);
  assert.equal(result.treatment_changed, true); assert.equal(result.delta_cents, null);
});

test('missing snapshot schema denies preview and capture without any source or RPC writes', async () => {
  const f = fixture(); f.h.state.errors[TABLE] = { code: '42P01', message: 'private schema details' };
  for (const action of ['list', 'preview']) {
    const out = await f.h.post({ action }, 503); assert.equal(out.setup_needed, true);
    assert.doesNotMatch(JSON.stringify(out), /private schema details/);
  }
  const out = await f.h.post({ action: 'capture', request_id: uuid('missing'), expected_revision: 0, preview_hash: 'a'.repeat(64), reason: 'Synthetic' }, 503);
  assert.equal(out.setup_needed, true); assert.equal(writes(f.h).length, 0);
  assert(!f.h.calls.some(call => call.table === 'accounting_invoice_items'));
});

test('failed current refresh cannot replace stored detail with a partial or zero document', async () => {
  const f = fixture(), preview = await f.preview(), saved = await save(f, preview);
  f.h.state.errors.vendor_bill_lines = { code: '57014', message: 'synthetic timeout' };
  const failed = await f.h.post({ action: 'preview' }, 503);
  assert.equal(failed.document, undefined);
  const detail = await f.h.post({ action: 'detail', id: saved.id });
  assert.deepEqual(detail.snapshot.document, saved.document); assert.equal(writes(f.h).length, 1);
});

test('changing bill source between the two reads rejects comparison certification', async () => {
  const f = fixture(); bill(f.h); let reads = 0;
  f.h.state.hook = call => {
    if (call.table === 'vendor_bills' && ++reads === 2) bill(f.h, 'replacement', 1050);
  };
  const out = await f.h.post({ action: 'preview' }, 409);
  assert.equal(out.document, undefined); assert.equal(writes(f.h).length, 0);
});

test('comparison summaries are deterministic and never mutate either stored document', async () => {
  const f = fixture(), before = (await f.preview()).document; bill(f.h); const after = (await f.preview()).document;
  const originals = [f.api.canonicalEstimateSnapshot(before), f.api.canonicalEstimateSnapshot(after)];
  const result = f.api.compareEstimateSnapshotDocuments(before, after);
  assert.deepEqual(result, f.api.compareEstimateSnapshotDocuments(before, after));
  f.api.estimateSnapshotCostBreakdown(after);
  assert.deepEqual([f.api.canonicalEstimateSnapshot(before), f.api.canonicalEstimateSnapshot(after)], originals);
});

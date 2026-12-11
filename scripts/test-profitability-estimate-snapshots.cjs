// Synthetic, read-only fixtures exercise the real strict loader and cash engine.
require('sucrase/register');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');
const { loadProfitabilityInput, fetchAllRows } = require('../src/lib/profitability-load-server');
const { loadCashProfitability } = require('../src/lib/profitability-cash-source');
const { assembleProfitability } = require('../src/lib/profitability-assemble');
const { buildProfitabilityCashFlow } = require('../src/lib/profitability-cash-flow');
const { orderCostGroups } = require('../src/lib/profitability-order-costs');
const { buildEstimateSnapshotDocument: build, estimateSnapshotPeriod: period, canonicalEstimateSnapshot: canonical,
  validateEstimateSnapshotDocument: validate, compareEstimateSnapshotDocuments: compare } = require('../src/lib/profitability-estimate-snapshots');
const { nameKey } = require('../src/lib/profitability');
const clone = structuredClone, failures = [];
let passed = 0;
async function test(name, run) { try { await run(); passed++; console.log('PASS ' + name); } catch (e) { failures.push(name); console.error('FAIL ' + name + '\n' + e.stack); } }
const options = { from: '2026-06-01', to: '2026-06-30', strict: true, reportSelections: [] };
const args = { month: '2026-06', today: '2026-12-03' };
const invoice = (id, date = '2026-06-20') => ({ id, invoice_number: id, accounting_customer_id: 'customer', invoice_date: date,
  total_amount: 200, record_status: 'active', currency: 'USD', source: 'wave_import', release_number: '1002-1234' });
function tables() { return {
  accounting_invoices: [invoice('A')], accounting_customers: [{ id: 'customer', company_name: 'Synthetic customer', business_tag: 'us' }],
  accounting_invoice_items: [{ id: 'lineA', invoice_id: 'A', description: 'Synthetic Paper', quantity: 1000, unit_price: 0.2 }],
  pl_product_groups: [{ id: 'paper', display_name: 'Paper', active: true, created_at: '2020-01-01' }],
  pl_group_names: [{ id: 'name', group_id: 'paper', source: 'invoice', name_key: nameKey('Synthetic Paper'), raw_name: 'Synthetic Paper', active: true }],
  pl_name_units: [{ name_key: nameKey('Synthetic Paper'), raw_name: 'Synthetic Paper', unit: 'lb', keep_unit: false }],
  pl_group_costs: [{ group_id: 'paper', cost_per_lb: 0.05, commission_per_lb: 0, cost_unit: 'lb', note: 'Synthetic entered rate' }],
  pl_invoice_terms: [{ invoice_id: 'A', basis: 'EXW', shipping_terms: 'EXW', shipping_cost_estimate: null }],
  vendor_bills: [], vendor_bill_lines: []
}; }
function database(data = tables(), tweak = () => {}, pageSize = 1000) {
  const calls = [];
  const db = { calls, from(table) {
    const q = { columns: '', select(columns, opts) { q.columns = columns; q.count = opts?.count; return q; },
      eq() { return q; }, or() { return q; }, order() { return q; },
      async range(from, to) {
        calls.push({ table, columns: q.columns, count: q.count, from, to });
        const rows = data[table] || [];
        const result = { data: rows.slice(from, Math.min(to + 1, from + pageSize)).map(row =>
          Object.fromEntries(q.columns.split(',').map(s => s.trim()).map(key => [key, row[key] ?? null]))), count: rows.length, error: null };
        tweak(result, table, q.columns, from);
        return result;
      },
      async maybeSingle() { const result = { data: { value: 'nextrade-staging' }, error: null }; tweak(result, table, q.columns); return result; }
    };
    return q;
  } };
  return db;
}
async function source(data, tweak, opts = {}) { return loadCashProfitability(database(data, tweak), { ...options, ...opts }); }
const digest = v => createHash('sha256').update(canonical(v)).digest('hex');
const doc = p => build({ ...args, profitability: p });
const selection = { company_id: 'KTC', basis: 'profitability', month: args.month, currency: 'USD', revision: 1,
  decisions: { categories: {}, items: { 'sales:invoice:A': { included: false, revision: 1 } } } };

(async () => {
  // Receipt release gate is a process-only test setting, never an env-file edit.
  const priorGate = process.env.PNL_INBOUND_RECEIPT_COSTS;
  delete process.env.PNL_INBOUND_RECEIPT_COSTS;
  try {
    await test('periods preserve 2025, leap years, and current month through today', () => {
      assert.equal(period({ month: '2025-01', today: args.today }).to, '2025-01-31');
      assert.equal(period({ month: '2024-02', today: args.today }).to, '2024-02-29');
      assert.equal(period({ month: '2026-12', today: args.today }).to, args.today);
    });
    await test('whole-month permission gate and invalid/future dates fail', () => {
      for (const bad of [{ month: '2026-13' }, { month: '2027-01' }, { month: '2018-12' }, { today: '2026-02-30' }])
        assert.throws(() => period({ ...args, ...bad }), e => e.status === 400);
      assert.throws(() => period({ ...args, floor: '2026-06-02' }), e => e.status === 403);
      assert.equal(period({ ...args, floor: '2026-06-01' }).from, '2026-06-01');
    });
    await test('strict JSON is canonical without rounding or silent omissions', () => {
      assert.equal(canonical({ z: 0.123456789123, a: null }), '{"a":null,"z":0.123456789123}');
      assert.equal(digest({ a: 1, b: 2 }), digest({ b: 2, a: 1 }));
      for (const v of [undefined, NaN, Infinity, { bad: undefined }, new Date(), new Map(), [, 1]]) assert.throws(() => canonical(v));
      const cycle = {}; cycle.cycle = cycle; assert.throws(() => canonical(cycle));
    });
    let p;
    await test('actual strict loader reads complete synthetic input with no writes', async () => {
      const db = database(); p = await loadCashProfitability(db, options);
      assert.equal(p.snapshot_input_validity.complete, true); assert.equal(p.snapshot_input_validity.source_digest.value.length, 64);
      assert.equal(p.cells.length, 1); assert.equal(p.cells[0].base_cost, 50);
      assert(db.calls.every(call => call.count === 'exact'));
      assert(!db.calls.some(call => /product_costs|bank|nexttrade|period_stats/.test(call.table)));
    });
    await test('current and reconstructed totals match existing cash engine exactly', () => {
      const d = doc(p), actual = buildProfitabilityCashFlow({ profitability: p }, options).profitability.totals;
      for (const [key, value] of Object.entries(d.current.totals)) assert.deepEqual(value, actual[key], key);
      const baseline = buildProfitabilityCashFlow({ profitability: { cells: p.estimate_cells, estimate_cells: p.estimate_cells,
        sales_cells: p.sales_cells, can_see_margin: true, cost_review_available: true } }, options).profitability.totals;
      for (const [key, value] of Object.entries(d.reconstructed_baseline.totals)) assert.deepEqual(value, baseline[key], key);
      for (const order of d.current.orders) { const actualOrder = orderCostGroups(d.current.rows).find(o => o.key === order.key);
        for (const [key, value] of Object.entries(order)) if (key.endsWith('Cents')) assert.deepEqual(value, actualOrder[key]); }
      assert.equal(d.original_estimate.available, false); assert.equal(d.coverage.tax_ready, false);
      assert(!Object.hasOwn(d.current.totals, 'operating_result_cents'));
      assert(d.current.rows.every(row => row.sourceType === 'invoice_line' && row.currency === 'USD' && row.company === 'KTC'));
      assert.equal(d.reconstructed_baseline.rows.find(row => row.category === 'base_cost').cost_evidence.method, 'manual');
      const context = d.reconstructed_baseline.rows.find(row => row.category === 'base_cost').source_context;
      assert.equal(context.configured_group_cost.cost_per_lb, 0.05); assert.equal(context.pounds, 1000);
      assert.equal(context.invoice_terms.shipping_terms, 'EXW');
    });
    await test('null cost stays unknown; known zero is preserved separately', () => {
      const copy = clone(p); copy.cells[0].base_cost = null; copy.cells[0].profit = null; copy.cells[0].goods_profit = null;
      const d = doc(copy); assert.equal(d.current.totals.shipment_cost_cents, null); assert.equal(d.current.totals.shipment_profit_cents, null);
      assert.equal(d.current.rows.find(r => r.category === 'base_cost').cents, null);
      assert.equal(d.current.rows.find(r => r.category === 'commission').cents, 0);
    });
    await test('raw incomplete/restricted/truncated reports cannot be certified', () => {
      for (const overrides of [{ snapshot_input_validity: undefined }, { cells: null }, { estimate_cells: null }, { sales_cells: null }, { can_see_margin: false },
        { revenue_restricted: true }, { truncated: true }, { partial: true }, { warehouse_note: 'failed' }, { bills_note: 'failed' }, { window_floor: '2026-06-15' }])
        assert.throws(() => doc({ ...p, ...overrides }));
      const missing = clone(p); delete missing.cells[0].base_cost; assert.throws(() => doc(missing));
    });
    await test('duplicate cell identity and missing matching sales/baseline fail', () => {
      const duplicate = clone(p); duplicate.cells.push(clone(p.cells[0])); assert.throws(() => doc(duplicate), /Duplicate/);
      for (const key of ['sales_cells', 'estimate_cells']) assert.throws(() => doc({ ...p, [key]: [] }), /Missing/);
    });
    await test('saved treatment and selection revision are retained, exclusion is not a zero source amount', () => {
      const d = build({ ...args, profitability: p, reportSelections: [selection] });
      assert.deepEqual(d.selected_treatment, [selection]); assert.equal(d.selection_revisions[0].revision, 1);
      assert(d.current.rows.every(r => r.included === false)); assert(d.current.rows.some(r => r.cents > 0));
      assert.equal(d.current.totals.total_sales_cents, 0); assert.notEqual(digest(doc(p)), digest(d));
      assert.throws(() => build({ ...args, profitability: p, reportSelections: null }));
      assert.throws(() => build({ ...args, profitability: p, reportSelections: [selection, selection] }));
      assert.equal(compare(doc(p), d).rows.every(r => r.delta_cents === null && r.treatment_changed), true);
    });
    await test('per-component comparison reports equal-dollar review transitions and preserves evidence', () => {
      const a = doc(p), b = clone(a), target = b.current.rows.find(r => r.category === 'base_cost');
      target.bill_review_status = 'validated'; target.cost_evidence.bills = [{ bill_id: 'bill', bill_number: 'SYN-1', review_status: 'validated' }];
      const changes = compare(a, b).rows.filter(r => r.change === 'changed');
      assert.equal(changes.length, 1); assert.equal(changes[0].delta_cents, 0); assert.equal(changes[0].current.cost_evidence.bills[0].bill_number, 'SYN-1');
      b.current.rows.pop(); assert.equal(compare(a, b).rows.filter(r => r.change === 'removed')[0].delta_cents, null);
    });
    await test('snapshots are detached; current-source changes never mutate saved evidence', () => {
      const copy = clone(p), before = clone(copy), a = doc(copy), saved = canonical(a);
      assert.deepEqual(copy, before); copy.cells[0].base_cost += 10;
      assert.notEqual(digest(doc(copy)), digest(a)); assert.equal(canonical(a), saved);
      assert.equal(validate(clone(a)).current.totals.shipment_cost_cents, a.current.totals.shipment_cost_cents);
    });
    await test('stored validator rejects bad scope, unknown fields, invalid numbers and oversize', () => {
      for (const change of [d => d.extra = true, d => d.currency = 'CAD', d => d.coverage.month_close = true,
        d => d.current.rows[0].cents = NaN, d => d.current.rows.push(clone(d.current.rows[0])), d => d.original_estimate.available = true]) {
        const d = doc(p); change(d); assert.throws(() => validate(d));
      }
      const d = doc(p); d.current.rows[0].description = 'x'.repeat(3 * 1024 * 1024); assert.throws(() => validate(d), e => e.status === 413);
    });
    await test('2025 historic capture remains allowed and explicitly unverified', async () => {
      const data = tables(); data.accounting_invoices[0].invoice_date = '2025-01-20';
      const old = await source(data, undefined, { from: '2025-01-01', to: '2025-01-31' });
      const d = build({ ...args, month: '2025-01', profitability: old });
      assert.equal(d.coverage.historical_cost_coverage, 'unverified_before_2026_06'); assert.equal(d.current.orders.length, 1);
    });
    await test('same customer/release, different invoices remain distinct orders', async () => {
      const data = tables(); data.accounting_invoices.push(invoice('B'));
      data.accounting_invoice_items.push({ ...data.accounting_invoice_items[0], id: 'lineB', invoice_id: 'B' });
      data.pl_invoice_terms.push({ ...data.pl_invoice_terms[0], invoice_id: 'B' });
      const d = doc(await source(data)); assert.equal(d.current.orders.length, 2);
      assert.equal(new Set(d.current.rows.map(r => r.id)).size, d.current.rows.length);
    });
    await test('nonUSD invoice sales are excluded, not converted or included in USD totals', async () => {
      const data = tables(); data.accounting_invoices.push({ ...invoice('CAD'), currency: 'CAD' });
      data.accounting_invoice_items.push({ ...data.accounting_invoice_items[0], id: 'cadline', invoice_id: 'CAD' });
      const d = doc(await source(data)); assert.deepEqual(d.current.totals, doc(p).current.totals);
      assert(!d.current.rows.some(r => r.invoice_id === 'CAD'));
    });
    await test('current month ends today and excludes future invoice rows', async () => {
      const data = tables(); data.accounting_invoices[0].invoice_date = '2026-12-04';
      const result = await source(data, undefined, { from: '2026-12-01', to: '2026-12-03' });
      const d = build({ month: '2026-12', today: '2026-12-03', profitability: result }); assert.equal(d.current.rows.length, 0);
    });
    await test('source digest changes even when source note does not change dollars', async () => {
      const data = tables(); data.pl_group_costs[0].note = 'Changed configured note';
      const next = await source(data); assert.notEqual(next.snapshot_input_validity.source_digest.value, p.snapshot_input_validity.source_digest.value);
      assert.deepEqual(doc(next).current.totals, doc(p).current.totals);
    });
    await test('strict rejects missing data/count/fields and duplicate identities', async () => {
      for (const mutate of [r => r.data = null, r => delete r.count, r => delete r.data[0].active, r => { r.data.push(clone(r.data[0])); r.count++; }])
        await assert.rejects(source(undefined, (r, t) => { if (t === 'pl_product_groups') mutate(r); }));
    });
    await test('strict rejects every schema fallback but default loader keeps its compatibility behavior', async () => {
      for (const [table, column] of [['pl_name_units', 'keep_unit'], ['pl_invoice_terms', 'shipping_terms'], ['pl_name_kinds', 'kind'],
        ['pl_customer_terms', 'basis'], ['pl_line_costs', 'cost_per_lb'], ['pl_group_costs', 'cost_unit'], ['pl_release_part_estimates', 'amount'], ['pl_free_bill_names', 'active']]) {
        const mutate = (r, t, cols) => { if (t === table && cols.includes(column)) r.error = { message: table + ' does not exist' }; };
        await assert.rejects(source(undefined, mutate));
        await loadProfitabilityInput(database(undefined, mutate));
      }
    });
    await test('strict rejects missing customers, bills, warehouse config and shipping reads', async () => {
      for (const table of ['accounting_customers', 'vendor_bills', 'vendor_bill_lines', 'pl_warehouse_shipping'])
        await assert.rejects(source(undefined, (r, t) => { if (t === table) r.error = { message: 'synthetic failure' }; }));
      for (const value of [null, { value: null }, { value: 'unknown' }]) await assert.rejects(source(undefined, (r, t) => { if (t === 'pl_warehouse_settings') r.data = value; }));
    });
    await test('target-month missing lines/currency rejects; unrelated old empty invoice does not veto', async () => {
      const old = tables(); old.accounting_invoices.push({ ...invoice('old', '2020-01-01'), currency: null }); assert.equal(doc(await source(old)).current.orders.length, 1);
      const target = tables(); target.accounting_invoice_items = []; await assert.rejects(source(target), /line input/);
      const unknown = tables(); unknown.accounting_invoices[0].currency = null; await assert.rejects(source(unknown), /currency/);
    });
    await test('strict null selections and injected receipt context are rejected', async () => {
      await assert.rejects(source(undefined, undefined, { reportSelections: null }));
      await assert.rejects(source(undefined, undefined, { inboundCostContext: {} }));
      await assert.rejects(source(undefined, undefined, { includeNexttradeSales: true }));
    });
    await test('missing sales quantities/prices cannot silently become zero; null costs remain allowed', async () => {
      for (const field of ['quantity', 'unit_price']) { const data = tables(); data.accounting_invoice_items[0][field] = null;
        await assert.rejects(source(data), /quantity or sales price/); }
      const data = tables(); data.pl_group_costs[0].cost_per_lb = null;
      assert.equal(doc(await source(data)).current.totals.shipment_cost_cents, null);
    });
    const includedStatuses = ['active', null, '', 'draft', 'proforma', 'voided', 'VOID', 'CANCELLED'];
    const excludedStatuses = ['void', 'cancelled', 'archived', 'deleted'];
    await test('strict invoice population matches real assembler status rules, including null/draft/proforma/voided', async () => {
      for (const status of [...includedStatuses, ...excludedStatuses]) {
        const data = tables(); data.accounting_invoices[0].record_status = status;
        const loaded = await loadProfitabilityInput(database(data));
        const assembled = assembleProfitability(loaded.input);
        const expected = includedStatuses.includes(status) ? 1 : 0;
        assert.equal(assembled.cells.length, expected, 'Assembler status ' + status);
        const current = doc(await source(data)).current;
        assert.equal(current.orders.length, expected, 'Strict status ' + status);
        assert.equal(current.totals.total_sales_cents, expected * 20000, 'Strict sales ' + status);
      }
    });
    await test('every assembler-included target-month status rejects missing lines before zero-sales certification', async () => {
      for (const status of includedStatuses) {
        const data = tables(); data.accounting_invoices[0].record_status = status;
        data.accounting_invoices[0].total_amount = 1000; data.accounting_invoice_items = [];
        await assert.rejects(source(data), error => error.status === 503 && /line input/.test(error.message), 'Missing lines: ' + status);
      }
    });
    await test('every assembler-included status rejects null quantities and prices in month and allocation dependencies', async () => {
      for (const status of includedStatuses) for (const field of ['quantity', 'unit_price']) for (const date of ['2026-06-20', '2026-05-20']) {
        const data = tables(); Object.assign(data.accounting_invoices[0], { record_status: status, invoice_date: date });
        data.accounting_invoice_items[0][field] = null;
        await assert.rejects(source(data), error => error.status === 503 && /quantity or sales price/.test(error.message), status + '/' + field + '/' + date);
      }
    });
    await test('assembler-excluded statuses and nonUSD rows do not veto capture for unused missing fields', async () => {
      for (const status of excludedStatuses) for (const missingLines of [false, true]) {
        const data = tables(); Object.assign(data.accounting_invoices[0], { record_status: status, currency: null, invoice_date: null });
        if (missingLines) data.accounting_invoice_items = [];
        else Object.assign(data.accounting_invoice_items[0], { quantity: null, unit_price: null });
        assert.equal(doc(await source(data)).current.rows.length, 0, status);
      }
      for (const currency of ['CAD', 'EUR']) {
        const data = tables(); data.accounting_invoices[0].currency = currency;
        Object.assign(data.accounting_invoice_items[0], { quantity: null, unit_price: null });
        assert.equal(doc(await source(data)).current.rows.length, 0, currency);
      }
    });
    await test('included old empty invoices remain irrelevant; explicit zero sales and null costs stay supported', async () => {
      for (const status of includedStatuses) {
        const data = tables(); data.accounting_invoices.push({ ...invoice('old', '2020-01-01'), record_status: status, currency: null });
        assert.equal(doc(await source(data)).current.totals.total_sales_cents, 20000, 'Old empty ' + status);
        const zero = tables(); zero.accounting_invoices[0].record_status = status; zero.accounting_invoice_items[0].unit_price = 0;
        zero.pl_group_costs[0].cost_per_lb = null;
        const current = doc(await source(zero)).current;
        assert.equal(current.totals.total_sales_cents, 0); assert.equal(current.totals.shipment_cost_cents, null);
      }
    });
    await test('nonstrict missing-line and null-quantity behavior remains unchanged for included statuses', async () => {
      for (const status of includedStatuses) {
        const missing = tables(); missing.accounting_invoices[0].record_status = status; missing.accounting_invoice_items = [];
        const empty = await source(missing, undefined, { strict: false });
        assert.equal(empty.cells.length, 0); assert.equal(empty.snapshot_input_validity, undefined);
        const quantity = tables(); quantity.accounting_invoices[0].record_status = status; quantity.accounting_invoice_items[0].quantity = null;
        const report = await source(quantity, undefined, { strict: false });
        assert.equal(report.cells[0].goods_revenue, 0); assert.equal(report.snapshot_input_validity, undefined);
      }
    });
    await test('a dropped current order or invalid selection element fails explicit validity guards', () => {
      assert.throws(() => doc({ ...p, cells: [] }), /Missing current/);
      assert.throws(() => build({ ...args, profitability: p, reportSelections: [null] }), /selection scope/);
    });
    await test('receipt versions, proof identity, status and allocated values survive snapshot without re-estimating', () => {
      const receipt = clone(p), cell = receipt.cells[0];
      cell.inbound_allowance = 45;
      const allocations = [{ id: 'synthetic-part', bill_id: 'inbound-bill', bill_line_id: 'inbound-line', receipt_id: '7', actual_cents: 4500,
        allocated_cents: 4500, review_status: 'validated', allocation_ids: ['map1'], receipt_hash: 'receipt-version', bill_hash: 'bill-version' }];
      cell.inbound_receipt_cost = { applied: true, amount_cents: 4500, confirmed_cents: 4500, unreviewed_cents: 0, estimated_cents: 0,
        allocations, source: 'nextrade-staging', read_id: 'read1', generated_at: '2026-06-20T12:00:00Z' };
      cell.cost_evidence.inbound_allowance = { method: 'receipt_inbound', allocation_kind: 'receipt_inbound', allocations,
        confirmed_cents: 4500, unreviewed_cents: 0, estimated_cents: 0,
        bills: [{ bill_id: 'inbound-bill', bill_number: 'SYN-INBOUND', review_status: 'validated', amount_cents: 4500 }] };
      const d = doc(receipt), row = d.current.rows.find(r => r.category === 'inbound_allowance');
      assert.equal(row.cents, 4500); assert.equal(row.confirmed_cents, 4500); assert.equal(row.estimated_cents, 0);
      assert.equal(row.cost_evidence.allocations[0].receipt_hash, 'receipt-version'); assert.equal(row.source_context.inbound_receipt_read_id, 'read1');
      assert.equal(d.reconstructed_baseline.rows.find(r => r.category === 'inbound_allowance').cents, 2000);
      const saved = canonical(d); cell.inbound_receipt_cost.confirmed_cents = 1; assert.throws(() => doc(receipt), /inconsistent/);
      assert.equal(canonical(d), saved);
    });
    await test('short server-capped pages continue to exact count', async () => {
      const db = database(tables(), undefined, 1);
      assert.equal((await loadCashProfitability(db, options)).cells.length, 1);
      const rows = Array.from({ length: 1203 }, (_, id) => ({ id })); let calls = 0;
      const got = await fetchAllRows(() => ({ range: async from => { calls++; return { data: rows.slice(from, from + 111), count: rows.length }; } }), { strict: true });
      assert.equal(got.length, rows.length); assert.equal(calls, 11);
    });
    await test('exact 40000 rows pass; 40001 and incomplete/drifting pages fail closed', async () => {
      const query = count => () => ({ range: async from => ({ data: Array.from({ length: Math.min(1000, count - from) }, (_, i) => ({ id: from + i })), count }) });
      assert.equal((await fetchAllRows(query(40000), { strict: true })).length, 40000);
      await assert.rejects(fetchAllRows(query(40001), { strict: true }), e => e.status === 413);
      await assert.rejects(fetchAllRows(() => ({ range: async () => ({ data: [], count: 1 }) }), { strict: true }));
      await assert.rejects(fetchAllRows(() => ({ range: async from => ({ data: [{ id: from }], count: from ? 3 : 2 }) }), { strict: true }));
      await assert.rejects(fetchAllRows(() => ({ range: async () => ({ data: [{ id: 1 }], count: 2 }) }), { strict: true }), /Duplicate/);
    });
    await test('real PostgREST chained filters retain strict field/key metadata and exact-count headers', async () => {
      const requests = [];
      const client = createClient('https://synthetic.invalid', 'synthetic-public-key', { auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: async (input, init) => {
          const url = new URL(input); requests.push({ url, headers: new Headers(init.headers) });
          const settings = url.pathname.endsWith('/pl_warehouse_settings');
          return new Response(JSON.stringify(settings ? [{ value: 'nextrade-staging' }] : []), { status: 200, headers: { 'content-type': 'application/json', 'content-range': settings ? '0-0/1' : '*/0' } });
        } } });
      const loaded = await loadProfitabilityInput(client, { strict: true }); assert.deepEqual(loaded.input.invoices, []);
      assert(requests.every(r => r.headers.get('prefer')?.includes('count=exact')));
      assert(requests.find(r => r.url.pathname.endsWith('/accounting_invoices')).url.searchParams.get('order').startsWith('id.asc'));
      const shipping = requests.find(r => r.url.pathname.endsWith('/pl_warehouse_shipping'));
      assert.equal(shipping.url.searchParams.get('source'), 'eq.nextrade-staging');
      assert.equal(shipping.url.searchParams.get('order'), 'id.asc');
      const q = client.from('synthetic').select('id'); q.snapshotFields = ['id']; q.snapshotKeys = ['id'];
      assert.equal(q.eq('x', 1).order('id').range(0, 1), q); assert.deepEqual(q.snapshotFields, ['id']);
    });
  } finally { if (priorGate === undefined) delete process.env.PNL_INBOUND_RECEIPT_COSTS; else process.env.PNL_INBOUND_RECEIPT_COSTS = priorGate; }
  console.log(JSON.stringify({ passed, failed: failures.length, failures }));
  if (failures.length) process.exitCode = 1;
})();

// Real loader -> financial engine -> snapshot service -> actual SQL roundtrip.
// Source reads are synthetic; persistence uses a disposable local PGlite database.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
require('sucrase/register');
const { PGlite } = require(process.env.PGLITE_MODULE_PATH || 'D:/GITHUB/_test-tools/pglite/node_modules/@electric-sql/pglite');
const { runEstimateSnapshotAction } = require('../src/lib/profitability-estimate-snapshots-server');
const { canonicalEstimateSnapshot } = require('../src/lib/profitability-estimate-snapshots');
const { nameKey } = require('../src/lib/profitability');
const { US_WAVE_BUSINESS_ID } = require('../src/lib/business-of');
const { migration, setup, actor, financesSQL } = require('./test-profitability-estimate-snapshots-sql.cjs');
const blank = ['pl_line_units', 'pl_unit_factors', 'pl_line_release_pounds', 'pl_release_estimates', 'pl_name_kinds',
  'pl_customer_terms', 'pl_line_costs', 'pl_line_cost_corrections', 'pl_release_part_estimates', 'pl_free_bill_names', 'vendor_bills',
  'vendor_bill_lines', 'pl_warehouse_shipping', 'profitability_report_selections'];
const source = Object.fromEntries(blank.map(table => [table, []]));
Object.assign(source, {
  pl_product_groups: [{ id: 'group-paper', display_name: 'Paper', active: true, created_at: '2026-01-01' }],
  pl_group_names: [{ id: 'name-paper', group_id: 'group-paper', source: 'invoice', name_key: nameKey('Synthetic paper'), raw_name: 'Synthetic paper', active: true }],
  pl_name_units: [{ name_key: nameKey('Synthetic paper'), raw_name: 'Synthetic paper', unit: 'lb', keep_unit: false }],
  pl_group_costs: [{ group_id: 'group-paper', cost_per_lb: 0.05, commission_per_lb: 0, note: 'Synthetic estimate', cost_unit: 'lb' }],
  pl_invoice_terms: [{ invoice_id: 'invoice-one', basis: 'EXW', shipping_terms: 'EXW', embedded_transport: null, shipping_cost_estimate: null }],
  pl_warehouse_settings: [{ key: 'active_source', value: 'nextrade-live' }],
  accounting_customers: [{ id: 'customer-one', company_name: 'Synthetic buyer', contact_name: '', business_tag: 'US' }],
  accounting_invoices: [{ id: 'invoice-one', invoice_number: 'SYNTHETIC-001', invoice_date: '2026-06-10',
    release_number: '1001-9000', currency: 'USD', record_status: 'active', status: 'SENT', accounting_customer_id: 'customer-one',
    customer_name: 'Synthetic buyer', wave_business_id: US_WAVE_BUSINESS_ID, total_amount: 2000 }],
  accounting_invoice_items: [{ id: 'item-one', invoice_id: 'invoice-one', description: 'Synthetic paper', quantity: 10000, unit_price: 0.2, wave_product_name: 'Synthetic paper' }],
});

async function main() {
  process.env.PNL_INBOUND_RECEIPT_COSTS = '';
  const pg = new PGlite(); let checks = 0, writes = 0;
  try {
    await pg.exec(setup); await pg.exec(migration);
    const originalFinance = (await pg.query(financesSQL)).rows[0].result;
    await pg.exec('set role service_role');
    const db = {
      from(table) {
        assert.ok(table === 'pnl_estimate_snapshots' || Object.hasOwn(source, table), 'Unexpected source read: ' + table);
        let columns = '*', filters = [], orders = [], start = 0, end = Infinity, single = false;
        const q = {
          select(value) { columns = value; return q; },
          eq(key, value) { filters.push(row => row[key] === value); return q; },
          gte(key, value) { filters.push(row => row[key] >= value); return q; },
          lte(key, value) { filters.push(row => row[key] <= value); return q; },
          or(value) { assert.equal(value, 'wave_business_id.is.null,wave_business_id.eq.' + US_WAVE_BUSINESS_ID); filters.push(row => !row.wave_business_id || row.wave_business_id === US_WAVE_BUSINESS_ID); return q; },
          order(key, options = {}) { orders.push([key, options.ascending !== false]); return q; },
          range(a, b) { start = a; end = b; return q; }, limit(n) { end = n - 1; return q; },
          maybeSingle() { single = true; return q; },
          async then(resolve, reject) {
            try {
              let rows = table === 'pnl_estimate_snapshots'
                ? JSON.parse(JSON.stringify((await pg.query('select * from public.pnl_estimate_snapshots')).rows)) : structuredClone(source[table]);
              rows = rows.filter(row => filters.every(test => test(row)));
              rows.sort((a, b) => { for (const [key, ascending] of orders) { const c = a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0; if (c) return ascending ? c : -c; } return 0; });
              const count = rows.length;
              rows = rows.slice(start, end + 1).map(row => columns === '*' ? row
                : Object.fromEntries(columns.split(',').map(key => key.trim().split(':')[0]).map(key => [key, row[key] ?? null])));
              resolve({ data: single ? rows[0] || null : rows, error: null, count });
            } catch (error) { reject(error); }
          },
        };
        return q;
      },
      async rpc(name, { p }) {
        assert.equal(name, 'hub_capture_pnl_estimate_snapshot'); writes++;
        try { return { data: (await pg.query('select public.hub_capture_pnl_estimate_snapshot($1::jsonb) as result', [JSON.stringify(p)])).rows[0].result, error: null }; }
        catch (error) { return { data: null, error: { code: error.code, message: error.message } }; }
      },
    };
    const opts = { actor, today: '2026-12-03', floor: null, buildCommit: 'a'.repeat(40), beforeWrite: async () => {} };
    const action = (type, extra = {}) => runEstimateSnapshotAction(db, { action: type, company_id: 'KTC', currency: 'USD', month: '2026-06', ...extra }, opts);
    const pass = name => { console.log('PASS ' + ++checks + ': ' + name); };
    const preview = await action('preview');
    assert.equal(writes, 0); assert.equal(preview.document.current.orders.length, 1);
    assert.equal(preview.document.current.totals.goods_revenue_cents, 200000);
    const firstCost = preview.document.current.totals.shipment_cost_cents;
    assert.ok(Number.isSafeInteger(firstCost)); pass('real calculation preview loads source data without writes');
    const request = { request_id: randomUUID(), expected_revision: preview.expected_revision, preview_hash: preview.preview_hash, reason: 'Before supplier invoice arrived' };
    const captured = await action('capture', request);
    const frozen = canonicalEstimateSnapshot(captured.snapshot.document);
    assert.equal(writes, 1); assert.equal(captured.snapshot.revision, 1); pass('real service document survives SQL and stored-hash validation');
    source.vendor_bills.push({ id: 'supplier-one', bill_number: 'SYNTHETIC-B001', vendor_name: 'Synthetic supplier', bill_date: '2026-06-02',
      total_amount: 650, record_status: 'active', bill_type: 'supplier', shipment_direction: 'inbound', release_number: '1001-9000',
      disputed: false, validation_status: 'pending', currency: 'USD', wave_business_id: US_WAVE_BUSINESS_ID });
    source.vendor_bill_lines.push({ id: 'bill-line-one', bill_id: 'supplier-one', line_kind: 'item', description: 'Synthetic paper', qty: 10000,
      unit: 'lb', unit_price: 0.065, amount: 650, cost_amount: 650, commission_amount: 0 });
    source.pl_group_names.push({ id: 'bill-name-paper', group_id: 'group-paper', source: 'bill', name_key: nameKey('Synthetic paper'), raw_name: 'Synthetic paper', active: true });
    const pendingPreview = await action('preview');
    assert.ok(pendingPreview.document.current.totals.unreviewed_bill_cost_cents > 0);
    assert.notEqual(pendingPreview.document.current.totals.shipment_cost_cents, firstCost);
    assert.equal(writes, 1); pass('new pending supplier bill replaces supported estimate in current comparison only');
    const saved = await action('detail', { id: captured.snapshot.id });
    assert.equal(canonicalEstimateSnapshot(saved.snapshot.document), frozen); pass('saved estimate and evidence stay unchanged after source bill arrives');
    const replay = await action('capture', request);
    assert.equal(replay.replayed, true); assert.equal(replay.snapshot.id, captured.snapshot.id); assert.equal(writes, 1);
    pass('lost response retry finds original capture before changed-source recheck');
    source.vendor_bills[0].validation_status = 'validated';
    const validatedPreview = await action('preview');
    assert.equal(validatedPreview.document.current.totals.shipment_cost_cents, pendingPreview.document.current.totals.shipment_cost_cents);
    assert.ok(validatedPreview.document.current.totals.confirmed_cost_cents > 0);
    assert.equal(validatedPreview.document.current.totals.unreviewed_bill_cost_cents, 0);
    pass('validation changes evidence status, not an additional cost deduction');
    const second = await action('capture', { request_id: randomUUID(), expected_revision: validatedPreview.expected_revision,
      preview_hash: validatedPreview.preview_hash, reason: 'After supplier bill validation' });
    assert.equal(second.snapshot.revision, 2);
    assert.equal((await action('list')).snapshots.length, 2);
    assert.equal(canonicalEstimateSnapshot((await action('detail', { id: captured.snapshot.id })).snapshot.document), frozen);
    pass('later capture appends a version and preserves first version');
    await pg.exec('reset role');
    assert.deepEqual((await pg.query(financesSQL)).rows[0].result, originalFinance);
    pass('capture leaves bill, payment, warehouse and accounting source tables untouched');
    console.log(checks + '/' + checks + ' integration checks passed');
  } finally { await pg.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

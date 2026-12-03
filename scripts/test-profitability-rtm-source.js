// Synthetic, read-only source integration. No credentials, network or database writes.
// node scripts/test-profitability-rtm-source.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const urls = new Map();
function moduleUrl(filename) {
  filename = path.resolve(filename);
  if (urls.has(filename)) return urls.get(filename);
  const source = fs.readFileSync(filename, 'utf8').replace(/(\bfrom\s*)(['"])(\.[^'"]+)\2/g,
    (_, prefix, quote, name) => prefix + JSON.stringify(moduleUrl(path.resolve(path.dirname(filename), name + (path.extname(name) ? '' : '.js')))));
  const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
  urls.set(filename, url);
  return url;
}
const load = name => import(moduleUrl(path.join(__dirname, '../src/lib', name + '.js')));
const options = { from: '2026-11-01', to: '2026-11-30', currency: 'USD' };
const cents = amount => Math.round(amount * 100);
const sum = (rows, field) => rows.reduce((n, row) => n + row[field], 0);
const entries = (cells, component) => cells.flatMap(cell => cell.rtm_cost_coverage?.[component] || []);

// This stub implements only the SELECT operations used by the real loader.
// Projection happens after filtering, as in the source API; all writes fail.
function readOnlyDb(tables) {
  const reads = [];
  return { reads, from(table) {
    const predicates = [], orders = [];
    let columns = '*';
    const clause = text => {
      const [column, op, ...rest] = text.split('.');
      const value = rest.join('.');
      assert(['eq', 'is'].includes(op), 'Unsupported read predicate: ' + text);
      return row => op === 'is' && value === 'null' ? row[column] == null : String(row[column]) === value;
    };
    const result = (first = 0, last = Infinity) => {
      reads.push({ table, columns });
      let rows = structuredClone(tables[table] || []).filter(row => predicates.every(fn => fn(row)));
      for (const [field, ascending] of orders.slice().reverse()) rows.sort((a, b) => String(a[field]).localeCompare(String(b[field])) * (ascending ? 1 : -1));
      rows = rows.slice(first, last + 1);
      if (columns !== '*') rows = rows.map(row => Object.fromEntries(columns.split(',').map(key => key.trim()).map(key => [key, row[key]])));
      return { data: rows, error: null };
    };
    const query = {
      select(value) { columns = value; return query; },
      eq(key, value) { predicates.push(row => row[key] === value); return query; },
      or(value) { const any = value.split(',').map(clause); predicates.push(row => any.some(fn => fn(row))); return query; },
      order(key, config = {}) { orders.push([key, config.ascending !== false]); return query; },
      async range(first, last) { return result(first, last); },
      async maybeSingle() { const response = result(); return { ...response, data: response.data[0] || null }; },
    };
    for (const method of ['insert', 'update', 'upsert', 'delete', 'rpc']) query[method] = () => { throw new Error('Forbidden write: ' + table + '.' + method); };
    return query;
  } };
}

async function main() {
  const { loadCashProfitability, buildNexttradeProductCosts } = await load('profitability-cash-source');
  const { assembleProfitability } = await load('profitability-assemble');
  const { attachRtmServiceCoverage: attach } = await load('profitability-rtm-coverage');
  const { buildProfitabilityCashFlow: build } = await load('profitability-cash-flow');
  const { nameKey, relKey } = await load('profitability');
  const { US_WAVE_BUSINESS_ID: business } = await load('business-of');
  let passed = 0, failed = 0;
  async function test(name, run) {
    try { await run(); passed++; console.log('PASS ' + name); }
    catch (error) { failed++; console.error('FAIL ' + name + '\n' + error.message); }
  }
  const bill = (id, type, amount, extra = {}) => ({ id, bill_number: 'B-' + id, vendor_name: 'Synthetic supplier',
    bill_date: '2026-11-02', currency: 'USD', wave_business_id: business, record_status: 'active', disputed: false,
    validation_status: 'pending', bill_type: type, shipment_direction: 'outbound', release_number: '1002-1',
    category: type === 'supplier' ? 'purchase' : type === 'bonded_brokerage' ? 'bond' : 'freight', total_amount: amount, ...extra });
  const purchase = (id, billId, pounds, cost, commission = 0) => ({ id, bill_id: billId, line_kind: 'item', description: 'Plastic film',
    qty: pounds, unit: 'lb', cost_amount: cost, commission_amount: commission, amount: cost + commission });
  function fixture({ sales = [{ id: 'invoice', weights: [100, 300] }], bills = [], billLines = [], terms = 'EXW' } = {}) {
    const invoices = sales.map(sale => ({ id: sale.id, invoice_number: 'INV-' + sale.id, invoice_date: sale.date || '2026-11-05',
      release_number: sale.release || '1002-1', record_status: 'active', currency: 'USD', wave_business_id: business, accounting_customer_id: 'customer' }));
    const items = sales.flatMap(sale => sale.weights.map((quantity, index) => ({ id: sale.id + '-line-' + index,
      invoice_id: sale.id, description: 'Plastic film', quantity, unit_price: 10 })));
    return {
      accounting_invoices: invoices, accounting_invoice_items: items, accounting_customers: [{ id: 'customer', company_name: 'Synthetic customer' }],
      pl_product_groups: [{ id: 'film', display_name: 'Plastic film', active: true }],
      pl_group_names: ['invoice', 'bill'].map(source => ({ id: source, group_id: 'film', source, name_key: nameKey('Plastic film'), raw_name: 'Plastic film', active: true })),
      pl_line_units: items.map(item => ({ invoice_item_id: item.id, unit: 'lb' })),
      pl_group_costs: [{ group_id: 'film', cost_per_lb: 1, commission_per_lb: 0 }],
      pl_invoice_terms: invoices.map(invoice => ({ invoice_id: invoice.id, basis: terms === 'EXW' ? 'EXW' : 'CNF', shipping_terms: terms })),
      vendor_bills: bills, vendor_bill_lines: billLines,
    };
  }
  async function source(tables, floor = null) {
    const before = structuredClone(tables), db = readOnlyDb(tables);
    const result = await loadCashProfitability(db, { ...options, floor });
    assert.deepEqual(tables, before, 'Loading synthetic source must not mutate input records');
    assert(db.reads.some(read => read.table === 'vendor_bill_lines' && read.columns.includes('id')));
    assert.equal(result.cells.length, tables.accounting_invoice_items.length);
    return result;
  }
  function run(profitability, bills, funding = null, overrides = {}, extraStats = {}) {
    const wires = funding || bills.map((b, index) => ({ id: 'wire-' + index, amount: b.total_amount,
      links: [{ bill_id: b.id, amount: b.total_amount }] }));
    return build({ profitability, periods: [{ from: options.from, to: options.to, stats: {
      ok: true, rows_visible: true, raw_bills: bills, bill_payment_links: [],
      raw_bank_transactions: wires.map(w => ({ id: w.id, amount_abs: w.amount, direction: 'out', posted_date: w.date || '2026-11-10',
        iso_currency: 'USD', third_party_payer: 'RTM', classification: 'vendor_payment' })),
      spending: { party_funds: [{ party: 'RTM', transfers: wires.map(w => ({ id: w.id, lifetime_fee_rows: [], approved_bill_rows: [],
        lifetime_rows: w.links.map((link, index) => ({ payment_id: w.id + '-payment-' + index, bill_id: link.bill_id,
          portion: link.amount, bill_total: bills.find(b => b.id === link.bill_id).total_amount })) })) }] },
      ...extraStats,
    } }] }, { ...options, ...overrides });
  }
  const wire = report => report.cash.wireGroups[0];
  const part = (report, id) => report.cash.wireGroups.flatMap(w => w.rows).find(row => row.bill_id === id);
  const costRows = (report, component) => report.profitability.rows.filter(row => row.sourceType === 'invoice_line' && row.category === component);
  const represented = (cells, component) => sum(entries(cells, component), 'represented_cents');

  for (const [type, component] of [['shipping', 'freight_cost'], ['trucking', 'trucking_cost'], ['bonded_brokerage', 'bonded']]) {
    await test('real loader selects pending/validated ' + type + ' once across invoice lines', async () => {
      let previous;
      for (const validation_status of ['pending', 'validated']) {
        const bills = [bill('service', type, 800, { validation_status })];
        const input = await source(fixture({ bills }));
        assert.equal(represented(input.cells, component), 80000);
        assert.deepEqual(entries(input.cells, component).map(e => e.represented_cents).sort((a, b) => a - b), [20000, 60000]);
        assert.equal(new Set(entries(input.cells, component).map(e => e.id)).size, 2);
        assert(input.cells.every(c => c.cost_review[component].status === (validation_status === 'pending' ? 'unreviewed' : 'validated')));
        assert(input.cells.every(c => c.cost_review[component].bill_ids.length === 1 && c.cost_review[component].bill_ids[0] === 'service'));
        const before = structuredClone(input), report = run(input, bills);
        assert.equal(wire(report).cost_overlap_cents, 80000);
        assert.equal(wire(report).provisional_fee_cents, 0);
        assert.equal(report.cash.totals.bank_payments_cents, 80000);
        assert.equal(sum(costRows(report, component), 'cents'), 80000);
        assert.equal(sum(costRows(report, component), 'unreviewed_bill_cents'), validation_status === 'pending' ? 80000 : 0);
        if (validation_status === 'validated') assert.equal(sum(costRows(report, component), 'confirmed_cents'), 80000);
        else assert(costRows(report, component).every(row => row.confirmed_cents === null));
        assert.equal(part(report, 'service').bill_unfunded_cents, 0);
        assert.equal(wire(report).validated_fee_reduction_cents, validation_status === 'validated' ? 80000 : 0);
        assert.equal(wire(report).provisional_overlap_reduction_cents, validation_status === 'pending' ? 80000 : 0);
        if (previous) assert.equal(report.profitability.totals.known_operating_result_cents, previous.profitability.totals.known_operating_result_cents);
        assert.deepEqual(input, before);
        previous = report;
      }
    });
  }
  await test('one shipping bill across releases conserves cents and supports partial funding', async () => {
    const bills = [bill('shared', 'shipping', 1000.01, { release_number: '1002-1 / 1002-2' })];
    const input = await source(fixture({ bills, sales: [{ id: 'a', weights: [100, 100] }, { id: 'b', release: '1002-2', weights: [200, 200] }] }));
    assert.equal(represented(input.cells, 'freight_cost'), 100001);
    assert(entries(input.cells, 'freight_cost').every(e => e.bill_id === 'shared'));
    for (const amount of [400, 1000.01]) {
      const report = run(input, bills, [{ id: 'wire', amount, links: [{ bill_id: 'shared', amount }] }]);
      assert.equal(wire(report).cost_overlap_cents, cents(amount));
      assert.equal(wire(report).provisional_fee_cents, 0);
      assert.equal(part(report, 'shared').bill_unfunded_cents, 100001 - cents(amount));
      assert.equal(report.cash.totals.bank_payments_cents, cents(amount));
    }
  });
  await test('penny allocations never exceed represented row or source bill and are deterministic', async () => {
    const bills = [bill('penny-a', 'shipping', 100.01), bill('penny-b', 'shipping', 200.01)];
    const input = await source(fixture({ bills, sales: [{ id: 'invoice', weights: [1, 1, 1] }] }));
    const before = structuredClone(input.cells);
    const normal = attach(input.cells, bills), reversed = attach(input.cells.slice().reverse(), bills.slice().reverse());
    const ordered = cells => entries(cells, 'freight_cost').sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(ordered(normal), ordered(reversed));
    assert.equal(represented(normal, 'freight_cost'), 30002);
    for (const b of bills) assert.equal(sum(entries(normal, 'freight_cost').filter(e => e.bill_id === b.id), 'represented_cents'), cents(b.total_amount));
    for (const cell of normal) assert(sum(cell.rtm_cost_coverage.freight_cost, 'represented_cents') <= cents(cell.freight_cost));
    assert.deepEqual(input.cells, before);
  });
  await test('fully billed multi-line freight conserves report cents, not only RTM coverage cents', async () => {
    for (const amount of [100, 100.01]) {
      const bills = [bill('service', 'shipping', amount)];
      const input = await source(fixture({ bills, sales: [{ id: 'invoice', weights: [1, 1, 1] }] }));
      const report = run(input, bills);
      assert.equal(sum(costRows(report, 'freight_cost'), 'cents'), cents(amount), 'Fully covered freight must equal the selected bill to the cent');
      assert.equal(wire(report).cost_overlap_cents, cents(amount));
      assert.equal(wire(report).provisional_fee_cents, 0, 'Rounding must not invent unexplained funding');
      assert.equal(report.cash.totals.bank_payments_cents, cents(amount));
    }
  });
  await test('identical duplicate bill sources and invoice rows never multiply RTM coverage', async () => {
    const bills = [bill('service', 'shipping', 800)];
    const input = await source(fixture({ bills: [...bills, structuredClone(bills[0])] }));
    const cells = input.cells.map(c => ({ ...c, rtm_cost_coverage: {}, outbound_bills: [...c.outbound_bills, ...c.outbound_bills] }));
    const covered = attach([...cells, structuredClone(cells[0])], bills);
    const report = run({ ...input, cells: covered }, bills);
    assert.equal(wire(report).cost_overlap_cents, 80000);
    assert.equal(sum(costRows(report, 'freight_cost'), 'cents'), 80000);
    assert.equal(report.cash.totals.bank_payments_cents, 80000);
  });
  await test('conflicting duplicate service source shares cannot become proof', async () => {
    const bills = [bill('service', 'shipping', 800)];
    const input = await source(fixture({ bills }));
    const cells = input.cells.map(c => ({ ...c, rtm_cost_coverage: {}, outbound_bills: [c.outbound_bills[0], { ...c.outbound_bills[0], share: 700 }] }));
    assert.equal(represented(attach(cells, bills), 'freight_cost'), 0);
  });
  await test('conflicting duplicate invoice row identity withholds only that row coverage', async () => {
    const bills = [bill('service', 'shipping', 800)];
    const input = await source(fixture({ bills }));
    const cells = input.cells.map(c => ({ ...c, rtm_cost_coverage: {} }));
    const conflicting = { ...cells[0], freight_cost: 100 };
    for (const rows of [[...cells, conflicting], [conflicting, ...cells]]) {
      const covered = attach(rows, bills);
      assert.equal(represented(covered, 'freight_cost'), 60000);
      assert(entries(covered, 'freight_cost').every(e => e.id.includes('invoice-line-1')));
    }
  });
  await test('conflicting duplicate bill versions cannot silently select coverage by input order', async () => {
    const b = bill('service', 'shipping', 800), other = { ...b, total_amount: 1000 };
    const amounts = [];
    for (const bills of [[b, other], [other, b]]) {
      const input = await source(fixture({ bills }));
      amounts.push(represented(input.cells, 'freight_cost'));
    }
    assert.deepEqual(amounts, [0, 0], 'A conflicting bill identity needs review, not last-row-wins coverage');
  });
  await test('hidden older service bill share is not reassigned to a visible bill', async () => {
    const bills = [bill('old', 'shipping', 600, { bill_date: '2026-10-01' }), bill('new', 'shipping', 200)];
    const input = await source(fixture({ bills }), options.from);
    assert.equal(sum(input.cells, 'freight_cost'), 800);
    assert.equal(represented(input.cells, 'freight_cost'), 0);
    const report = run(input, bills);
    assert.equal(sum(report.cash.wireGroups, 'cost_overlap_cents'), 0);
    assert.equal(sum(report.cash.wireGroups, 'provisional_fee_cents'), 80000);
  });
  await test('older invoice share stays reserved before history/date filters without redistribution', async () => {
    const bills = [bill('service', 'shipping', 800)];
    const tables = fixture({ bills, sales: [{ id: 'old', date: '2026-10-05', weights: [100] }, { id: 'new', weights: [300] }] });
    const unrestricted = run(await source(tables), bills);
    assert.equal(wire(unrestricted).cost_overlap_cents, 80000);
    assert.equal(sum(costRows(unrestricted, 'freight_cost'), 'cents'), 60000);
    const restricted = run(await source(tables, options.from), bills);
    assert.equal(wire(restricted).cost_overlap_cents, 60000);
    assert.equal(wire(restricted).provisional_fee_cents, 20000);
    assert.equal(part(restricted, 'service').cost_coverage.length, 1);
    assert.equal(part(restricted, 'service').cost_coverage[0].outside_period, false);
    assert.equal(restricted.cash.totals.bank_payments_cents, 80000);
  });
  await test('manual shipping and multi-release comparison bond do not prove bill coverage', async () => {
    const bills = [bill('inbound', 'shipping', 800, { shipment_direction: 'inbound' }),
      bill('comparison', 'bonded_brokerage', 400, { release_number: '1002-1 / 1002-2' })];
    const tables = fixture({ bills, terms: 'CNF_INCLUDED', sales: [{ id: 'a', weights: [100] }, { id: 'b', release: '1002-2', weights: [100] }] });
    tables.pl_release_part_estimates = ['1002-1', '1002-2'].flatMap(release => ['trucking', 'freight'].map(part => ({ release_key: relKey(release), part, amount: part === 'freight' ? 400 : 0 })));
    const input = await source(tables), report = run(input, bills);
    assert.equal(sum(input.cells, 'bonded'), 400);
    assert(input.cells.every(c => c.freight_kind === 'manual'));
    assert(input.cells.every(c => c.cost_review.bonded === undefined && c.bonded_from === 'standard $200'));
    assert.equal(represented(input.cells, 'freight_cost'), 0);
    assert.equal(represented(input.cells, 'bonded'), 0);
    assert.equal(sum(report.cash.wireGroups, 'cost_overlap_cents'), 0);
    assert.equal(sum(report.cash.wireGroups, 'provisional_fee_cents'), 120000);
  });
  await test('comparison-only bond evidence never converts the standard estimate to RTM overlap', async () => {
    for (const validation_status of ['pending', 'validated']) {
      const bills = [bill('comparison', 'bonded_brokerage', 400, { validation_status, release_number: '1002-1 / 1002-2' })];
      const input = await source(fixture({ bills, sales: [{ id: 'a', weights: [100] }, { id: 'b', release: '1002-2', weights: [100] }] }));
      assert(input.cells.every(c => c.bonded === 200 && c.bonded_from === 'standard $200' && c.cost_review.bonded === undefined));
      // A comparison list can contain a real, even validated, bill. It is not
      // evidence that the assembler selected that bill instead of the allowance.
      const cells = input.cells.map(c => ({ ...c, bonded_bills: [{ bill_id: 'comparison', bill_number: 'B-comparison',
        bill_date: bills[0].bill_date, amount: 400, review_status: validation_status === 'pending' ? 'unreviewed' : 'validated' }] }));
      const before = structuredClone(cells), covered = attach(cells, bills);
      assert.equal(represented(covered, 'bonded'), 0);
      assert(covered.every(c => c.rtm_cost_coverage.bonded === undefined));
      assert.equal(sum(covered, 'bonded'), 400);
      assert.deepEqual(cells, before);
      const report = run({ ...input, cells: covered }, bills);
      assert.equal(wire(report).cost_overlap_cents, 0);
      assert.equal(part(report, 'comparison').cost_coverage_status, 'not_supplied');
      assert.equal(sum(costRows(report, 'bonded'), 'cents'), 40000);
      assert.equal(sum(costRows(report, 'bonded'), 'estimated_cents'), 40000);
      assert(costRows(report, 'bonded').every(row => row.status === 'estimate' && row.confirmed_cents === null));
      assert.equal(report.cash.totals.bank_payments_cents, 40000);
    }
  });
  await test('real assembler retains distinct supplier bill line IDs through release cost pools', async () => {
    const bills = [bill('supplier', 'supplier', 1200)];
    const billLines = [purchase('purchase-a', 'supplier', 200, 400), purchase('purchase-b', 'supplier', 400, 800)];
    const tables = fixture({ bills, billLines });
    const assembled = assembleProfitability({ invoices: tables.accounting_invoices, items: tables.accounting_invoice_items,
      bills, billLines, groups: tables.pl_product_groups, groupNames: tables.pl_group_names, lineUnits: tables.pl_line_units,
      groupCosts: tables.pl_group_costs, terms: tables.pl_invoice_terms });
    assert(assembled.cells.every(c => c.cost_method === 'release'));
    for (const cell of assembled.cells) assert.deepEqual(cell.cost_sources.map(s => s.line_id), ['purchase-a', 'purchase-b']);
    const input = await source(tables), report = run(input, bills);
    assert.equal(sum(costRows(report, 'base_cost'), 'cents'), 80000);
    assert.equal(wire(report).cost_overlap_cents, 80000);
    assert.equal(wire(report).provisional_fee_cents, 0);
    assert.equal(wire(report).inventory_funding_cents, 40000);
    assert(part(report, 'supplier').cost_coverage.some(e => e.id.includes('purchase-a')));
    assert(part(report, 'supplier').cost_coverage.some(e => e.id.includes('purchase-b')));
  });
  await test('identical supplier line values with distinct IDs are separate real purchases', async () => {
    const bills = [bill('supplier', 'supplier', 400)];
    const input = await source(fixture({ bills, billLines: [purchase('purchase-a', 'supplier', 100, 200), purchase('purchase-b', 'supplier', 100, 200)] }));
    const report = run(input, bills);
    assert.equal(sum(costRows(report, 'base_cost'), 'cents'), 60000);
    assert.equal(sum(costRows(report, 'base_cost'), 'estimated_cents'), 20000);
    assert.equal(wire(report).cost_overlap_cents, 40000);
    assert.equal(wire(report).provisional_fee_cents, 0);
    assert(part(report, 'supplier').cost_coverage.some(e => e.id.includes('purchase-a')));
    assert(part(report, 'supplier').cost_coverage.some(e => e.id.includes('purchase-b')));
  });
  await test('duplicate supplier source line IDs stay unresolved rather than double-consuming a bill', async () => {
    const bills = [bill('supplier', 'supplier', 400)];
    const line = purchase('purchase-line', 'supplier', 200, 400);
    const input = await source(fixture({ bills, billLines: [line, structuredClone(line)] }));
    const report = run(input, bills);
    assert(costRows(report, 'base_cost').every(row => row.cents === null));
    assert.equal(wire(report).cost_overlap_cents, 0);
    assert.equal(wire(report).provisional_fee_cents, 40000);
    assert(report.warnings.some(w => w.code === 'supplier_coverage_unresolved'));
  });
  await test('supplier pools without line identity cannot manufacture payment overlap proof', async () => {
    const bills = [bill('supplier', 'supplier', 800)];
    const input = await source(fixture({ bills, billLines: [purchase(undefined, 'supplier', 400, 800)] }));
    assert(input.cells.every(c => c.cost_method === 'release' && c.cost_sources[0].line_id === null));
    const report = run(input, bills);
    assert.equal(sum(costRows(report, 'base_cost'), 'cents'), 80000);
    assert.equal(wire(report).cost_overlap_cents, 0);
    assert.equal(wire(report).provisional_fee_cents, 80000);
  });
  await test('supplier penny shares and repeated invoice rows conserve sold cost before funding', async () => {
    const bills = [bill('supplier-a', 'supplier', 600.01), bill('supplier-b', 'supplier', 400.01)];
    const input = await source(fixture({ bills, billLines: [purchase('purchase-a', 'supplier-a', 600, 600.01), purchase('purchase-b', 'supplier-b', 400, 400.01)] }));
    const normal = run(input, bills);
    const repeated = run({ ...input, cells: [...input.cells, structuredClone(input.cells[0])] }, bills);
    for (const report of [normal, repeated]) {
      assert.equal(sum(costRows(report, 'base_cost'), 'cents'), 40001);
      assert.equal(sum(report.cash.wireGroups, 'cost_overlap_cents'), 40001);
      assert.equal(sum(report.cash.wireGroups, 'provisional_fee_cents'), 0);
      assert.equal(sum(report.cash.wireGroups, 'inventory_funding_cents'), 60001);
      assert.equal(report.cash.totals.bank_payments_cents, 100002);
    }
  });
  await test('partial purchase quantity replaces only covered estimate and funding/validation stay independent', async () => {
    for (const validation_status of ['pending', 'validated']) {
      const bills = [bill('supplier', 'supplier', 450, { validation_status })];
      const input = await source(fixture({ bills, billLines: [purchase('purchase-line', 'supplier', 200, 400, 50)] }));
      for (const amount of [225, 450]) {
        const report = run(input, bills, [{ id: 'wire', amount, links: [{ bill_id: 'supplier', amount }] }]);
        assert.equal(sum(costRows(report, 'base_cost'), 'cents'), 60000, '$400 covered purchase + $200 remaining estimate');
        assert.equal(sum(costRows(report, 'base_cost'), 'estimated_cents'), 20000);
        assert.equal(sum(costRows(report, 'commission'), 'cents'), 5000);
        assert.equal(wire(report).cost_overlap_cents, cents(amount));
        assert.equal(wire(report).provisional_fee_cents, 0);
        assert.equal(part(report, 'supplier').bill_unfunded_cents, 45000 - cents(amount));
        assert.equal(report.cash.totals.bank_payments_cents, cents(amount));
      }
    }
  });
  await test('funded unsold supplier stock is separate from sold cost and Professional Fees in both review states', async () => {
    for (const validation_status of ['pending', 'validated']) {
      const bills = [bill('supplier', 'supplier', 1000, { validation_status })];
      const input = await source(fixture({ bills, billLines: [purchase('purchase-line', 'supplier', 1000, 1000)], sales: [{ id: 'invoice', weights: [400] }] }));
      const report = run(input, bills);
      assert.equal(sum(costRows(report, 'base_cost'), 'cents'), 40000);
      assert.equal(wire(report).cost_overlap_cents, 40000);
      assert.equal(wire(report).provisional_fee_cents, 0);
      assert.equal(wire(report).inventory_funding_cents, 60000);
      assert.equal(part(report, 'supplier').inventory_funding_sources[0].status, 'source_quantity_remaining');
      assert.equal(report.profitability.totals.known_operating_expenses_cents, 0);
      assert.equal(part(report, 'supplier').funding_not_represented_cents, 60000);
      assert.equal(report.cash.totals.bank_payments_cents, 100000);
    }
  });
  await test('purchase-average estimates cannot infer RTM product coverage', async () => {
    const bills = [bill('supplier', 'supplier', 800, { release_number: '1002-OTHER' })];
    const input = await source(fixture({ bills, billLines: [purchase('purchase-line', 'supplier', 400, 800)] }));
    assert(input.cells.every(c => c.cost_method === 'window'));
    const report = run(input, bills);
    assert.equal(sum(costRows(report, 'base_cost'), 'cents'), 80000);
    assert.equal(wire(report).cost_overlap_cents, 0);
    assert.equal(wire(report).provisional_fee_cents, 80000);
  });
  await test('manual supplier cost and same vendor/release without product mapping are not proof', async () => {
    const bills = [bill('supplier', 'supplier', 800)];
    const tables = fixture({ bills, billLines: [purchase('purchase-line', 'supplier', 400, 800)] });
    tables.pl_group_names = tables.pl_group_names.filter(row => row.source === 'invoice');
    const input = await source(tables), report = run(input, bills);
    assert(input.cells.every(c => c.cost_method === 'manual' && c.cost_sources.length === 0));
    assert.equal(sum(costRows(report, 'base_cost'), 'cents'), 40000);
    assert.equal(wire(report).cost_overlap_cents, 0);
    assert.equal(wire(report).provisional_fee_cents, 80000);
  });
  await test('partially hidden supplier pools do not redistribute historical purchase coverage', async () => {
    const bills = [bill('old', 'supplier', 600, { bill_date: '2026-10-01' }), bill('new', 'supplier', 200)];
    const input = await source(fixture({ bills, billLines: [purchase('old-line', 'old', 300, 600), purchase('new-line', 'new', 100, 200)] }), options.from);
    assert(input.cells.every(c => c.cost_sources_hidden === 1 && c.cost_sources.length === 1));
    const report = run(input, bills);
    assert.equal(sum(costRows(report, 'base_cost'), 'cents'), 80000);
    assert.equal(sum(report.cash.wireGroups, 'cost_overlap_cents'), 0);
    assert.equal(sum(report.cash.wireGroups, 'provisional_fee_cents'), 80000);
  });
  await test('supplier allocation scope precedes report date and history filters', async () => {
    const bills = [bill('supplier', 'supplier', 1000)];
    const tables = fixture({ bills, billLines: [purchase('purchase-line', 'supplier', 1000, 1000)],
      sales: [{ id: 'old', date: '2026-10-05', weights: [100] }, { id: 'new', weights: [400] }] });
    for (const floor of [null, options.from]) {
      const report = run(await source(tables, floor), bills);
      assert.equal(sum(costRows(report, 'base_cost'), 'cents'), 40000);
      assert.equal(wire(report).cost_overlap_cents, floor ? 40000 : 50000);
      assert.equal(wire(report).provisional_fee_cents, floor ? 60000 : 0);
      assert.equal(wire(report).inventory_funding_cents, floor ? 0 : 50000);
      assert.equal(part(report, 'supplier').cost_coverage.some(e => e.outside_period), !floor);
      assert.equal(report.cash.totals.bank_payments_cents, 100000);
    }
  });
  function ntProductFixture(validationStatus = 'pending') {
    const bills = [bill('nt-supplier', 'supplier', 1000, { validation_status: validationStatus })];
    const tables = fixture({ bills, billLines: [purchase('nt-purchase-line', 'nt-supplier', 1000, 1000)] });
    const invoice = { id: 'nt-invoice', source_key: 'synthetic:nt-invoice', revision: 1,
      company_id: 'NEXTRADE_BOOKS', source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21', invoice_number: 'NT-1',
      invoice_date: '2026-11-05', customer: 'Synthetic NT customer', currency: 'USD', status: 'POSTED', included: true,
      subtotal: 4000, tax: 0, total: 4000, line_items: [100, 300].map((quantity, index) => ({
        id: 'nt-line-' + index, description: 'Plastic film', line_kind: 'product', quantity, unit: 'lb', unit_price: 10,
        amount: quantity * 10, release_number: '1002-1' })) };
    const costs = buildNexttradeProductCosts([invoice], { bills, billLines: tables.vendor_bill_lines,
      groups: tables.pl_product_groups, groupNames: tables.pl_group_names, nameUnits: [] }, [],
    { billReviews: new Map([['nt-supplier', validationStatus === 'pending' ? 'unreviewed' : 'validated']]) });
    assert.equal(sum(costs, 'cost_cents'), 40000);
    assert.deepEqual(costs.map(cost => cost.line_index), [0, 1]);
    assert(costs.every(cost => cost.invoice_date === invoice.invoice_date && cost.allocations.length === 1));
    return { bills, invoice, profitability: { cells: [], can_see_margin: true, reviewed_costs_only: true,
      cost_review_available: true, nexttrade_product_costs: costs } };
  }
  await test('pending NT product costs offset funded overlap once while stock and cash remain separate', () => {
    for (const review of ['pending', 'validated']) for (const includeNexttrade of [false, true]) {
      const { bills, invoice, profitability } = ntProductFixture(review);
      const before = structuredClone(profitability);
      const report = run(profitability, bills, null, { includeNexttradeSales: true, includeNexttrade },
        { nexttrade_invoices_available: true, nexttrade_invoice_sources: [invoice], nexttrade_expense_sources: [] });
      assert.equal(report.profitability.totals.nexttrade_product_cost_cents, 40000);
      assert.equal(report.profitability.totals.nexttrade_sales_cents, 400000);
      assert.equal(wire(report).cost_overlap_cents, 40000);
      assert.equal(wire(report).provisional_fee_cents, 0);
      assert.equal(wire(report).inventory_funding_cents, 60000, 'Unsold stock is separate, not overlap with sold product costs');
      assert.equal(report.profitability.totals.operating_expenses_cents, 0);
      assert.equal(report.profitability.totals.known_operating_result_cents, 360000);
      assert.equal(report.cash.totals.bank_payments_cents, 100000);
      assert.equal(wire(report).provisional_overlap_reduction_cents, review === 'pending' ? 40000 : 0);
      assert.equal(wire(report).validated_fee_reduction_cents, review === 'validated' ? 40000 : 0);
      const coverage = part(report, 'nt-supplier').cost_coverage;
      assert.equal(coverage.length, 2);
      assert.equal(new Set(coverage.map(entry => entry.id)).size, 2);
      assert(coverage.every(entry => entry.date === invoice.invoice_date && entry.nextrade_invoice_id === invoice.id
        && entry.component === 'nexttrade_product_cost'));
      assert.deepEqual(profitability, before);
    }
  });
  await test('stale, excluded or disabled NT sales do not supply pending product overlap', () => {
    for (const change of ['stale', 'excluded', 'disabled']) {
      const { bills, invoice, profitability } = ntProductFixture();
      const current = { ...invoice, ...(change === 'stale' ? { revision: 2 } : change === 'excluded' ? { included: false } : {}) };
      const report = run(profitability, bills, null, { includeNexttradeSales: change !== 'disabled', includeNexttrade: true },
        { nexttrade_invoices_available: true, nexttrade_invoice_sources: [current], nexttrade_expense_sources: [] });
      assert.equal(wire(report).cost_overlap_cents, 0, change + ' NT sale cannot support RTM overlap');
      assert.equal(wire(report).provisional_fee_cents, 100000);
      assert.equal(report.cash.totals.bank_payments_cents, 100000);
    }
  });
  console.log(`\n${passed} passed; ${failed} failed. Synthetic source/assembler/engine integration only; no live writes.`);
  if (failed) process.exitCode = 1;
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });

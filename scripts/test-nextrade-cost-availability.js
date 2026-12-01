// Canonical calculation + isolated server batching. No browser, network or database writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('sucrase/register');
const { nextradeCostAvailability } = require('../src/lib/nextrade-cost-availability');
const { buildNexttradeProductCosts } = require('../src/lib/profitability-cash-source');
const babel = require('next/dist/compiled/babel/core');
const group = '22222222-2222-4222-8222-222222222222';
const scope = { from: '2026-06-01', to: '2026-06-30', floor: null };
const mapping = { company_id: 'NEXTRADE_BOOKS', product_code: 'PAPER', unit: 'lb', group_id: group, revision: 1 };
const product = (extra = {}) => ({ product_code: 'PAPER', unit: 'lb', mapping, mapping_active: true, ...extra });
const invoice = (id = 'one', extra = {}, line = {}) => ({ id, source_key: id, source_hash: 'a'.repeat(64), revision: 1,
  company_id: 'NEXTRADE_BOOKS', source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21', included: true,
  invoice_date: '2026-06-10', invoice_number: '1002-test', currency: 'USD', status: 'POSTED', subtotal: 100, tax: 0, total: 100,
  line_items: [{ product_code: 'PAPER', description: 'PAPER\nOriginal description', line_kind: 'product', quantity: 40, unit: 'lb',
    amount: 100, unit_price: 2.5, ...line }], ...extra });
const setup = () => ({ groups: [{ id: group, display_name: 'Paper', active: true }],
  groupNames: [{ group_id: group, source: 'bill', name_key: 'texas paper', raw_name: 'Texas paper' }],
  nameUnits: [], invoices: [], items: [],
  bills: [{ id: 'supplier', bill_date: '2026-06-01', total_amount: 100, record_status: 'active', release_number: '1002-test', bill_type: 'supplier' }],
  billLines: [{ id: 'supplier-line', bill_id: 'supplier', line_kind: 'item', description: 'Texas paper', qty: 100, unit: 'lb',
    amount: 100, cost_amount: 100, commission_amount: 0 }] });
const resolve = (invoices, data = setup(), options = {}, typed = []) => buildNexttradeProductCosts(invoices, data, typed,
  { nexttradeMappings: [mapping], billReviews: new Map([['supplier', 'validated']]), ...options });
const summarize = (invoices, costs, products = [product()], options = {}) => nextradeCostAvailability(products, invoices, costs, { ...scope, ...options });
let count = 0;
async function test(name, run) { await run(); count++; console.log('PASS ' + name); }

async function calculations() {
  await test('canonical matched validated supplier portion is actual and reports its own unit rate, not full bill', () => {
    const invoices = [invoice()], costs = resolve(invoices), before = structuredClone({ invoices, costs });
    const status = summarize(invoices, costs)[0].cost_status;
    assert.equal(status.state, 'available'); assert.equal(status.confirmed_count, 1);
    assert.equal(status.cost_cents, 4000); assert.equal(status.known_cost_cents, 4000);
    assert.deepEqual(status.rates, [{ rate_per_unit: 1, unit: 'lb', currency: 'USD' }]);
    assert.deepEqual({ invoices, costs }, before);
  });
  await test('mapped group without an applicable canonical cost is missing, never zero or available', () => {
    const data = setup(); data.bills = []; data.billLines = [];
    const invoices = [invoice()], status = summarize(invoices, resolve(invoices, data))[0].cost_status;
    assert.equal(status.state, 'missing'); assert.equal(status.cost_cents, null); assert.equal(status.known_count, 0);
    assert.match(status.reasons.join(' '), /missing/); assert.deepEqual(status.rates, []);
  });
  await test('pending bill evidence is provisional and disputed bill evidence is excluded', () => {
    for (const review of ['unreviewed', 'pending']) {
      const invoices = [invoice()], costs = resolve(invoices, setup(), { billReviews: new Map([['supplier', review]]) });
      const status = summarize(invoices, costs)[0].cost_status;
      assert.equal(status.state, 'provisional'); assert.equal(status.provisional_count, 1); assert.equal(status.confirmed_count, 0);
      assert.equal(status.cost_cents, 4000); assert.match(status.reasons.join(' '), /provisional/);
    }
    const invoices = [invoice()];
    const disputed = resolve(invoices, setup(), { billReviews: new Map([['supplier', 'disputed']]) });
    const status = summarize(invoices, disputed)[0].cost_status;
    assert.equal(status.state, 'missing');
    assert.equal(status.cost_cents, null);
    assert.equal(status.confirmed_count, 0);
  });
  await test('validated purchase averages and manual setup remain estimates', () => {
    const invoices = [invoice('one', {}, { release_number: '1002-test' })];
    const average = setup(); average.bills[0].release_number = '1002-other';
    const manual = setup(); manual.bills = []; manual.billLines = []; manual.groupCosts = [{ group_id: group, cost_per_lb: 2, commission_per_lb: 0 }];
    for (const data of [average, manual]) {
      const status = summarize(invoices, resolve(invoices, data))[0].cost_status;
      assert.equal(status.state, 'estimated'); assert.equal(status.estimated_count, 1); assert.equal(status.confirmed_count, 0);
      assert(status.cost_cents > 0); assert.match(status.reasons.join(' '), /estimate/);
    }
  });
  await test('partial missing quantities retain known subtotal without inventing total or rate', () => {
    const invoices = [invoice(), invoice('missing', {}, { quantity: null })];
    const status = summarize(invoices, resolve(invoices))[0].cost_status;
    assert.equal(status.state, 'partial'); assert.equal(status.line_count, 2); assert.equal(status.missing_count, 1);
    assert.equal(status.known_cost_cents, 4000); assert.equal(status.cost_cents, null);
    assert.match(status.reasons.join(' '), /quantity missing/);
  });
  await test('lb and yard mappings stay distinct; foreign-currency money is never silently combined', () => {
    const invoices = [invoice(), invoice('yard', {}, { unit: 'yard' }), invoice('cad', { currency: 'CAD' })];
    const rows = [mapping, { ...mapping, unit: 'yd' }];
    const costs = resolve(invoices, setup(), { nexttradeMappings: rows });
    const result = summarize(invoices, costs, [product(), product({ unit: 'yd', mapping: rows[1] })]);
    assert.equal(result[0].cost_status.state, 'partial'); assert.equal(result[0].cost_status.currency, null);
    assert.equal(result[0].cost_status.known_cost_cents, null);
    assert.deepEqual(result[0].cost_status.rates, [{ rate_per_unit: 1, unit: 'lb', currency: 'USD' }]);
    assert.equal(result[1].cost_status.state, 'missing'); assert.deepEqual(result[1].cost_status.rates, []);
  });
  await test('floor-hidden supplier evidence withholds rates and actual label, outside-window or excluded lines do not count', () => {
    const data = setup(); data.bills[0].bill_date = '2026-05-01';
    const invoices = [invoice(), invoice('excluded', { included: false }), invoice('july', { invoice_date: '2026-07-01' })];
    const costs = resolve(invoices, data, { floor: scope.from });
    const status = summarize(invoices, costs, [product()], { floor: scope.from })[0].cost_status;
    assert.equal(status.line_count, 1); assert.equal(status.state, 'provisional'); assert.deepEqual(status.rates, []);
    const none = summarize([invoice('excluded', { included: false })], [], [product()])[0].cost_status;
    assert.equal(none.state, 'not_included'); assert.equal(none.cost_cents, 0);
  });
  await test('full-population cross-month over-allocation stays missing in a narrow-month summary', () => {
    const invoices = [invoice('june', {}, { quantity: 60 }), invoice('july', { invoice_date: '2026-07-10' }, { quantity: 60 })];
    const status = summarize(invoices, resolve(invoices))[0].cost_status;
    assert.equal(status.line_count, 1); assert.equal(status.state, 'missing'); assert.equal(status.cost_cents, null);
    assert.match(status.reasons.join(' '), /overallocated/);
  });
  await test('zero cost is known only with canonical evidence; missing or duplicate results are not real zero', () => {
    const data = setup(); data.bills[0].total_amount = 0; data.billLines[0].cost_amount = 0; data.billLines[0].amount = 0;
    data.freeBillNames = [{ name_key: 'texas paper', active: true }];
    const invoices = [invoice()], costs = resolve(invoices, data);
    const zero = summarize(invoices, costs)[0].cost_status;
    assert.equal(zero.cost_cents, 0); assert.equal(zero.known_count, 1); assert.equal(zero.rates[0].rate_per_unit, 0);
    assert.equal(summarize(invoices, [costs[0], costs[0]])[0].cost_status.state, 'missing');
    assert.equal(summarize(invoices, [])[0].cost_status.cost_cents, null);
  });
}

async function batching() {
  const source = fs.readFileSync(path.join(__dirname, '../src/lib/nextrade-cost-mapping-server.js'), 'utf8');
  const code = babel.transformSync(source, { babelrc: false, configFile: false,
    plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
  let loadCalls = 0, attachCalls = 0, payrollCalls = 0, mode = '', captured = null;
  const tables = { nextrade_sales_invoices: [invoice(), invoice('future', { invoice_date: '2026-07-10' })],
    nextrade_cost_mappings: [mapping], pl_product_groups: [{ id: group, active: true, display_name: 'Paper' }], pl_group_names: [] };
  const db = { from(table) {
    const predicates = [], q = {};
    for (const method of ['select', 'order', 'eq', 'in', 'gte', 'lte']) q[method] = (...args) => {
      if (method === 'eq') predicates.push(r => r[args[0]] === args[1]);
      if (method === 'in') predicates.push(r => args[1].includes(r[args[0]]));
      if (method === 'gte') predicates.push(r => r[args[0]] >= args[1]);
      if (method === 'lte') predicates.push(r => r[args[0]] <= args[1]);
      return q;
    };
    q.range = async (start, end) => ({ data: (tables[table] || []).filter(row => predicates.every(fn => fn(row))).slice(start, end + 1) });
    return q;
  } };
  const scoped = { payrollFiltered: true }, exports = {};
  const realEvidence = require('../src/lib/nextrade-invoice-evidence');
  const dependencies = {
    './nextrade-invoice-evidence': { ...realEvidence, loadNextradeInvoicesForCosts: async (connection, invoices) => ({ invoices,
      results: invoices.map(i => ({ applied: i.included })) }) },
    './nextrade-cost-availability': { nextradeCostAvailability },
    './profitability-cash-source': {
      loadCashProfitability: async (connection, options) => { loadCalls++; assert.equal(connection, scoped); captured = options;
        if (mode === 'fail') throw new Error('PRIVATE RATE 999999 SECRET SQL'); return {}; },
      attachNexttradeProductCosts: (loaded, invoices, options) => { attachCalls++; assert.equal(invoices.length, 2);
        assert.equal(options.nexttradeMappings.length, 1); return { nexttrade_product_costs: resolve(invoices, setup(), options) }; },
    },
    './payroll-bills': { payrollBillScope: async (connection, user) => { payrollCalls++; assert.equal(user, 'verified-user'); return mode === 'payroll' ? { error: 'secret' } : {}; },
      payrollFilteredDb: () => scoped },
  };
  new Function('require', 'exports', code)(name => dependencies[name] || require('../src/lib/' + name.slice(2)), exports);
  await test('one canonical setup/attach batch includes other months; payroll scope and dates are forwarded', async () => {
    const result = await exports.listNextradeCostMappings(db, scope, scope.from, { userId: 'verified-user' });
    assert.equal(loadCalls, 1); assert.equal(attachCalls, 1); assert.equal(payrollCalls, 1);
    assert.equal(captured.floor, scope.from); assert.equal(captured.includeNexttradeSales, true);
    assert.equal(result.products.length, 1); assert.equal(result.products[0].cost_status.line_count, 1);
    assert.equal(result.products[0].cost_status.state, 'available');
  });
  await test('unmapped and inactive groups skip all expensive cost and payroll reads', async () => {
    for (const maps of [[], [{ ...mapping, group_id: null }], [{ ...mapping, group_id: '33333333-3333-4333-8333-333333333333' }]]) {
      tables.nextrade_cost_mappings = maps; const before = [loadCalls, attachCalls, payrollCalls];
      const result = await exports.listNextradeCostMappings(db, scope, null, { userId: 'verified-user' });
      assert.equal(result.products[0].cost_status.state, 'missing'); assert.deepEqual([loadCalls, attachCalls, payrollCalls], before);
    }
    tables.nextrade_cost_mappings = [mapping];
  });
  await test('cost/payroll failures keep list and mappings usable, return unavailable without private error text', async () => {
    for (mode of ['fail', 'payroll']) {
      const result = await exports.listNextradeCostMappings(db, scope, null, { userId: 'verified-user' });
      assert.equal(result.products[0].cost_status.state, 'unavailable'); assert.equal(result.products[0].cost_status.cost_cents, null);
      assert.equal(result.products[0].mapping.group_id, group); assert.equal(result.groups.length, 1);
      assert(!/PRIVATE|SECRET|999999|secret/.test(JSON.stringify(result)));
    }
    mode = ''; const before = [loadCalls, attachCalls, payrollCalls];
    const result = await exports.listNextradeCostMappings(db, { ...scope, user_id: 'spoofed' });
    assert.equal(result.products[0].cost_status.state, 'unavailable'); assert.deepEqual([loadCalls, attachCalls, payrollCalls], before);
  });
}
(async () => { await calculations(); await batching(); console.log(`\n${count} cost-availability checks passed.`); })().catch(e => { console.error(e); process.exitCode = 1; });

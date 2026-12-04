// Read-only synthetic setup/engine regression. No network, database, browser, or file writes.
const assert = require('node:assert/strict');
require('sucrase/register');
const { buildNexttradeProductCosts } = require('../src/lib/profitability-cash-source');
const { buildProfitabilityCashFlow: build } = require('../src/lib/profitability-cash-flow');
let passed = 0;
function test(name, run) { run(); passed++; console.log('PASS ' + name); }
const invoice = (id = 'nt-1', extra = {}, line = {}) => ({ id, source_key: 'wave:invoice:' + id, revision: 1,
  company_id: 'NEXTRADE_BOOKS', source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21',
  invoice_number: id, invoice_date: '2026-06-10', customer: 'Customer', currency: 'USD', status: 'POSTED',
  included: true, subtotal: 100, tax: 0, total: 100,
  line_items: [{ id: id + '-line', description: 'Paper product', quantity: 40, unit_price: 2.5, amount: 100, unit: 'lb', release_number: '1002-test', ...line }], ...extra });
const setup = () => ({ groups: [{ id: 'paper', display_name: 'Paper', active: true }],
  groupNames: [{ group_id: 'paper', source: 'invoice', name_key: 'paper product', raw_name: 'Paper product' },
    { group_id: 'paper', source: 'bill', name_key: 'texas paper', raw_name: 'Texas paper' }],
  nameUnits: [{ name_key: 'paper product', unit: 'lb' }],
  bills: [{ id: 'supplier', bill_number: 'B-1', vendor_name: 'NexPac', bill_date: '2026-06-01',
    total_amount: 100, record_status: 'active', release_number: '1002-test', bill_type: 'supplier' }],
  billLines: [{ id: 'product-line', bill_id: 'supplier', line_kind: 'item', description: 'Texas paper', qty: 100,
    unit: 'lb', amount: 100, cost_amount: 100, commission_amount: 0 }],
});
const ktc = (extra = {}) => ({ invoice_id: 'ktc', line_id: 'ktc-line', invoice: 'KTC-1', invoice_date: '2026-06-15',
  goods_revenue: 100, transport_revenue: 0, base_cost: 20, commission: 0, inbound_allowance: 0, brokerage: 0, bonded: 0,
  trucking_cost: 0, freight_cost: 0, goods_profit: 80, transport_profit: 0, profit: 80, ...extra });
const resolve = (invoices, data = setup(), typed = [], options = {}) => buildNexttradeProductCosts(invoices, data, typed,
  { billReviews: new Map([['supplier', 'validated']]), ...options });
const expense = (extra = {}) => ({ id: 'expense-1', bill_id: 'supplier', source_transaction_id: 'nt-transaction',
  date: '2026-06-01', cents: 10000, included_cents: 10000, category: 'professional_fees', currency: 'USD', ...extra });
// Supply the exact supplier mirror: its release makes it non-operating KTC cost,
// while only the explicitly consumed product portion is reserved from NT expense.
const linkedExpenseStats = () => ({ nexttrade_expense_sources: [expense()], raw_bills: [
  { ...setup().bills[0], category: 'professional_fees', currency: 'USD', validation_status: 'validated' },
] });
const run = (invoices, costs, options = {}, stats = {}, cells = [ktc()]) => build({ profitability: {
  cells, reviewed_costs_only: true, cost_review_available: true, nexttrade_product_costs: costs,
}, periods: [{ from: '2026-06-01', to: '2026-07-31', stats: { raw_bank_transactions: [], raw_bills: [],
  bill_payment_links: [], nexttrade_invoices_available: true, nexttrade_invoice_sources: invoices,
  nexttrade_expense_sources: [], ...stats } }] }, { from: '2026-06-01', to: '2026-07-31', includeNexttradeSales: true, includeNexttrade: true, ...options });
const totals = result => result.profitability.totals;
const costRows = result => result.profitability.rows.filter(r => r.sourceType === 'nexttrade_product_cost');

test('exact setup mapping uses product cost only; combined profit includes NextTrade once', () => {
  const invoices = [invoice()], data = setup(), before = structuredClone(data);
  data.billLines[0].commission_amount = 10;
  const costs = resolve(invoices, data), result = run(invoices, costs);
  assert.equal(costs[0].cost_cents, 4000);
  assert.equal(costs[0].allocations[0].allocated_cents, 4000);
  assert.equal(costs[0].cost_evidence.setup_source, 'profitability_product_setup');
  assert.equal(totals(result).nexttrade_product_cost_cents, 4000);
  assert.equal(totals(result).nexttrade_order_profit_cents, 6000);
  assert.equal(totals(result).shipment_cost_cents, 6000);
  assert.equal(totals(result).shipment_profit_cents, 14000);
  assert.equal(totals(result).total_sales_cents, 20000);
  assert.equal(totals(result).operating_result_cents, 14000);
  assert.equal(costRows(result)[0].confirmed_cents, 4000);
  assert.equal(costRows(result)[0].estimated_cents, 0);
  assert.equal(data.billLines[0].amount, before.billLines[0].amount);
});
test('missing ledger quantities name the exact problem; sales never become profit', () => {
  const invoices = [invoice('ledger', {}, { quantity: null, unit_price: null, description: 'Customer 1001-1549 Paper product' })];
  const costs = resolve(invoices), result = run(invoices, costs);
  assert.equal(costs[0].cost_cents, null);
  assert.match(costs[0].reason, /quantity missing/);
  assert.equal(totals(result).nexttrade_sales_cents, 10000);
  assert.equal(totals(result).nexttrade_order_profit_cents, null);
  assert.equal(totals(result).shipment_profit_cents, null);
  assert.equal(totals(result).operating_result_cents, null);
  assert.equal(totals(result).known_nexttrade_order_profit_cents, 0);
  assert.equal(totals(result).known_shipment_profit_cents, 8000);
  assert.equal(costRows(result)[0].estimated_cents, null);
});

test('63 unmapped originals serialize explicit unknown NT and combined profit for June-November', () => {
  const invoices = Array.from({ length: 63 }, (_, index) => {
    const amount = index === 0 ? 40064.52 : (Math.floor(9949810 / 62) + (index <= 9949810 % 62 ? 1 : 0)) / 100;
    const month = index === 0 ? '06' : String(7 + (index - 1) % 5).padStart(2, '0');
    return invoice('original-' + index, { invoice_date: `2026-${month}-10`, subtotal: amount, total: amount },
      { product_code: 'ARPC', description: 'ARPC\nOriginal product description', line_kind: 'product', quantity: 1, unit: 'lb', unit_price: amount, amount });
  });
  const costs = resolve(invoices, setup(), [], { nexttradeMappings: [] });
  const report = build({ profitability: { cells: [ktc({ goods_revenue: 401004.76, base_cost: 255466.11,
    goods_profit: 145538.65, profit: 145538.65 })], reviewed_costs_only: true, nexttrade_product_costs: costs },
    periods: [{ from: '2026-06-01', to: '2026-11-30', stats: { raw_bank_transactions: [], raw_bills: [],
      nexttrade_expense_sources: [], nexttrade_invoices_available: true, nexttrade_invoice_sources: invoices } }] },
  { from: '2026-06-01', to: '2026-11-30', includeKtc: true, includeNexttradeSales: true, includeNexttrade: true });
  const serialized = JSON.parse(JSON.stringify(report));
  assert.equal(costRows(serialized).length, 63);
  assert.equal(totals(serialized).nexttrade_sales_cents, 13956262);
  const june = serialized.monthly.find(month => month.month === '2026-06').profitability;
  assert.equal(june.total_sales_cents, 44106928);
  assert.equal(june.nexttrade_sales_cents, 4006452);
  assert.equal(june.ktc_order_cost_cents, 25546611);
  assert.equal(june.ktc_order_profit_cents, 14553865);
  assert.equal(june.known_shipment_profit_cents, 14553865);
  for (const metrics of [totals(serialized), ...serialized.monthly.map(month => month.profitability)]) {
    for (const key of ['nexttrade_product_cost_cents', 'nexttrade_order_profit_cents', 'shipment_cost_cents', 'shipment_profit_cents', 'operating_result_cents']) {
      assert(Object.hasOwn(metrics, key), `${key} must survive JSON serialization`);
      assert.equal(metrics[key], null, `${key} must not become a KTC-only combined total`);
    }
    assert.equal(metrics.known_nexttrade_product_cost_cents, 0);
  }
});
test('unmapped descriptions, ambiguous aliases, unit conflicts and foreign rates stay unknown', () => {
  assert.match(resolve([invoice('wrong', {}, { description: 'NexPac' })])[0].reason, /exact configured mapping/);
  const data = setup();
  data.groups.push({ id: 'other', display_name: 'Other' });
  data.groupNames.push({ group_id: 'other', source: 'invoice', name_key: 'paper product' });
  assert.match(resolve([invoice()], data)[0].reason, /Ambiguous/);
  assert.match(resolve([invoice('units', {}, { unit: 'yd' })])[0].reason, /unit conflicts/);
  assert.match(resolve([invoice('cad', { currency: 'CAD' })])[0].reason, /currency/);
});
test('dated typed fallback reuses pickCost, remains estimated, and never consumes a bill', () => {
  const data = setup(); data.bills = []; data.billLines = [];
  const typed = [{ id: 'early', product_key: 'paper product', cost_per_unit: 0.5, effective_from: '2026-06-01', unit: 'lb', currency: 'USD' },
    { id: 'late', product_key: 'paper product', cost_per_unit: 2, effective_from: '2026-07-01', unit: 'lb', currency: 'USD' }];
  const invoices = [invoice()], costs = resolve(invoices, data, typed), result = run(invoices, costs);
  assert.equal(costs[0].cost_cents, 2000);
  assert.equal(costs[0].cost_evidence.cost_id, 'early');
  assert.equal(costs[0].cost_evidence.setup_source, 'product_costs');
  assert.deepEqual(costs[0].allocations, []);
  assert.equal(costRows(result)[0].estimated_cents, 2000);
  assert.equal(totals(result).estimated_cost_cents, 4000); // KTC source cost is provisional too.
  assert.equal(resolve([invoice()], data, [typed[1]])[0].cost_cents, null);
});

test('explicit NT pounds override the KTC kg default and retain code, description and evidence', () => {
  const data = setup();
  data.groupNames[0] = { group_id: 'paper', source: 'invoice', name_key: 'af2c', raw_name: 'AF2C' };
  data.nameUnits = [{ name_key: 'af2c', unit: 'kg' }];
  data.billLines[0].unit = 'kg';
  const before = structuredClone(data);
  const original = invoice('actual', {}, { product_code: 'AF2C', description: 'AF2C original assorted stock description',
    quantity: 22.0462, unit: 'lbs', line_kind: 'product',
    unit_provenance: { kind: 'user_confirmation', reference: 'owner-confirmation' } });
  const cost = resolve([original], data)[0];
  assert.equal(cost.cost_cents, 1000); // 22.0462 lb = 10 kg out of 100 kg costing $100.
  assert.equal(cost.unit, 'lb');
  assert.equal(cost.configured_unit, 'kg');
  assert.equal(cost.product_code, 'AF2C');
  assert.equal(cost.description, original.line_items[0].description);
  assert.equal(cost.cost_evidence.source_evidence.unit_provenance.kind, 'user_confirmation');
  assert.equal(cost.allocations[0].quantity, 22.0462);
  assert.deepEqual(data, before);
  assert.equal(run([original], [cost]).profitability.totals.nexttrade_product_cost_cents, 1000);
});

test('an explicit product code is exact, never guessed from description or overridden by its alias', () => {
  const cost = resolve([invoice('unmapped-code', {}, { product_code: 'ARPC' })])[0];
  assert.equal(cost.cost_cents, null);
  assert.match(cost.reason, /exact configured mapping/);
  const descriptionOnly = resolve([invoice()])[0];
  assert.equal(descriptionOnly.cost_cents, 4000);
});

test('NT mappings are code-plus-unit scoped synthetic aliases and never change KTC setup', () => {
  const data = setup(), before = structuredClone(data);
  const originals = [invoice('lb-map', {}, { product_code: 'AFOC', description: 'Original AFOC goods', unit: 'lb' }),
    invoice('yd-map', {}, { product_code: 'AFOC', description: 'Original AFOC yards', unit: 'yd' })];
  const nexttradeMappings = [{ product_code: 'AFOC', unit: 'lb', group_id: 'paper', revision: 2 },
    { product_code: 'AFOC', unit: 'yd', group_id: null, revision: 3 }];
  const costs = resolve(originals, data, [], { nexttradeMappings });
  assert.equal(costs[0].cost_cents, 4000);
  assert.deepEqual(costs[0].cost_evidence.nexttrade_mapping, nexttradeMappings[0]);
  assert.equal(costs[0].description, 'Original AFOC goods');
  assert.equal(costs[1].cost_cents, null);
  assert.match(costs[1].reason, /cleared/);
  assert.deepEqual(data, before);
  assert.equal(resolve([invoice()], data)[0].cost_cents, 4000);
  assert.equal(resolve([originals[0]], data)[0].cost_cents, null);
  assert.match(resolve([originals[0]], data, [], { nexttradeMappings: [nexttradeMappings[0], nexttradeMappings[0]] })[0].reason, /Conflicting/);
  assert.match(resolve([originals[0]], data, [], { nexttradeMappings: [{ ...nexttradeMappings[0], group_id: 'missing' }] })[0].reason, /unavailable/);
});

test('cleared NT mapping cannot resurrect a global alias or dated fallback', () => {
  const original = invoice('cleared', {}, { product_code: 'Paper product' });
  const cost = resolve([original], setup(), [{ product_key: 'paper product', unit: 'lb', currency: 'USD',
    effective_from: '2026-06-01', cost_per_unit: 0.5 }], {
    nexttradeMappings: [{ product_code: 'Paper product', unit: 'lb', group_id: null, revision: 4 }],
  })[0];
  assert.equal(cost.cost_cents, null);
  assert.match(cost.reason, /cleared/);
});

test('an authoritative empty NT mapping list cannot silently cost through a KTC alias', () => {
  const cost = resolve([invoice('not-mapped', {}, { product_code: 'Paper product' })], setup(), [], { nexttradeMappings: [] })[0];
  assert.equal(cost.cost_cents, null);
  assert.match(cost.reason, /Explicit NextTrade/);
});

test('original invoice number matches only an exact known supplier release, never a substring', () => {
  const data = setup();
  data.bills[0].release_number = '1001-1630';
  data.billLines[0].description = 'Cambridge paper';
  data.groupNames[1] = { group_id: 'paper', source: 'bill', name_key: 'cambridge paper' };
  const original = invoice('original-1630', { invoice_number: '1001-1630' }, { release_number: null });
  const cost = resolve([original], data)[0];
  assert.equal(cost.release_number, '1001-1630');
  assert.equal(cost.release_resolution, 'exact_invoice_number');
  assert.equal(cost.cost_cents, 4000);
  assert.equal(cost.cost_evidence.method, 'release');
  assert.equal(cost.allocations[0].allocated_cents, 4000);
  const multiRelease = structuredClone(data);
  multiRelease.bills[0].release_number = '1001-other / 1001-1630';
  const pooled = resolve([original], multiRelease)[0];
  assert.equal(pooled.cost_evidence.method, 'window');
  assert.equal(pooled.cost_evidence.estimate, true);
  assert.deepEqual(pooled.allocations, []);
  for (const invoice_number of ['Invoice 1001-1630', '1001-163', '1001-16300']) {
    const unmatched = resolve([invoice('unmatched', { invoice_number }, { release_number: null })], data)[0];
    assert.equal(unmatched.release_resolution, 'unresolved');
    assert.equal(unmatched.release_number, null);
    assert.deepEqual(unmatched.allocations, []);
  }
  const houston = setup(); houston.bills[0].release_number = '1002-1630';
  const matched = resolve([invoice('original-houston', { invoice_number: '1002-1630' }, { release_number: null })], houston)[0];
  assert.equal(matched.cost_cents, 4000);
  assert.equal(matched.cost_evidence.method, 'release');
  assert.equal(matched.cost_evidence.release_resolution, 'exact_invoice_number');
});

test('verified original release header enables the correct Canada estimate without a release-tagged bill', () => {
  const data = setup();
  data.bills[0].release_number = null;
  data.billLines[0] = { ...data.billLines[0], description: 'Cambridge Seconds (LBS)', qty: 4711.5, amount: 1224.99, cost_amount: 1224.99 };
  data.groupNames[1] = { group_id: 'paper', source: 'bill', name_key: 'cambridge seconds lbs' };
  const original = invoice('original', { invoice_number: '1001-1584', subtotal: 438.98, total: 438.98,
    original_invoice_evidence: { id: 'verified-source', evidence_hash: 'verified-hash' } },
  { product_code: 'AF2C', line_kind: 'product', release_number: null, quantity: 975.5, unit_price: 0.45, amount: 438.98 });
  const options = { nexttradeMappings: [{ product_code: 'AF2C', unit: 'lb', group_id: 'paper', revision: 1 }] };
  const before = structuredClone(data), cost = resolve([original], data, [], options)[0];
  assert.equal(cost.release_number, '1001-1584');
  assert.equal(cost.release_resolution, 'original_invoice_header');
  assert.equal(cost.cost_cents, 25363);
  assert.equal(cost.cost_evidence.estimate, true);
  assert.equal(cost.cost_evidence.method, 'window');
  assert.deepEqual(cost.allocations, [], 'A purchase-rate estimate is not an exact supplier quantity claim');
  assert.deepEqual(data, before);
  const report = run([original], [cost]);
  assert.equal(totals(report).nexttrade_product_cost_cents, 25363);
  assert.equal(totals(report).nexttrade_order_profit_cents, 18535);
  const wrongOrigin = structuredClone(data);
  wrongOrigin.billLines[0].description = 'Texas Seconds (LBS)';
  wrongOrigin.groupNames[1].name_key = 'texas seconds lbs';
  assert.equal(resolve([original], wrongOrigin, [], options)[0].cost_cents, null);
  for (const invoice_number of ['Customer 1001-1584', '1001-1584 / 1002-1159', '1003-048']) {
    assert.equal(resolve([{ ...original, invoice_number }], data, [], options)[0].release_resolution, 'unresolved');
  }
  assert.equal(resolve([{ ...original, original_invoice_evidence: null }], data, [], options)[0].release_resolution, 'unresolved');
});

test('missing original units cannot inherit a KTC alias unit or a typed rate unit', () => {
  const cost = resolve([invoice('missing-unit', {}, { unit: null })])[0];
  assert.equal(cost.unit, null);
  assert.equal(cost.cost_cents, null);
  assert.match(cost.reason, /unit missing/);
});

test('typed fallback requires explicit matching native unit and currency, including zero rates', () => {
  const data = setup(); data.bills = []; data.billLines = [];
  const rate = { product_key: 'paper product', effective_from: '2026-06-01', cost_per_unit: 0.5, unit: 'lb', currency: 'USD' };
  for (const override of [{ unit: undefined }, { currency: undefined }, { unit: 'kg' }, { currency: 'CAD' },
    { unit: undefined, cost_per_unit: 0 }]) {
    const cost = resolve([invoice()], data, [{ ...rate, ...override }])[0];
    assert.equal(cost.cost_cents, null);
    assert.match(cost.reason, /verified matching unit and currency/);
    assert.deepEqual(cost.allocations, []);
  }
  assert.equal(resolve([invoice()], data, [{ ...rate, cost_per_unit: 0 }])[0].cost_cents, 0);
});

test('1001-1617 AFOC remains in yards without an invented weight or unverified cost', () => {
  const data = setup();
  data.groupNames[0] = { group_id: 'paper', source: 'invoice', name_key: 'afoc' };
  data.nameUnits = [{ name_key: 'afoc', unit: 'yd', keep_unit: false }];
  const original = invoice('yards', { invoice_number: '1001-1617' }, { product_code: 'AFOC', description: 'Original yard goods',
    release_number: '1001-1617', quantity: 40, unit: 'yd', line_kind: 'product' });
  const cost = resolve([original], data)[0];
  assert.equal(cost.unit, 'yd');
  assert.equal(cost.quantity, 40);
  assert.equal(cost.cost_cents, null);
  assert.match(cost.reason, /no length-to-weight conversion/);
  assert.deepEqual(cost.allocations, []);
  assert.equal(cost.cost_evidence, null);
  const safeRate = { product_key: 'AFOC', unit: 'yd', currency: 'USD', cost_per_unit: 0.5, effective_from: '2026-06-01' };
  const typed = resolve([original], data, [safeRate])[0];
  assert.equal(typed.cost_cents, 2000);
  assert.equal(typed.cost_evidence.unit, 'yd');
  assert.deepEqual(typed.allocations, []);
});

test('pounds sold cannot claim a yard supplier portion through the historical 2.5 factor', () => {
  const data = setup(); data.billLines[0].unit = 'yd';
  const cost = resolve([invoice()], data)[0];
  assert.equal(cost.cost_cents, null);
  assert.match(cost.reason, /no length-to-weight conversion/);
  assert.deepEqual(cost.allocations, []);
});

const canonicalManualSetup = () => ({ groups: [
  { id: 'selected', display_name: 'SECONDS', active: true, created_at: '2026-01-01' },
  { id: 'canonical', display_name: 'Seconds', active: true, created_at: '2025-01-01' },
], groupNames: [], nameUnits: [{ name_key: 'af2c', unit: 'kg' }], bills: [], billLines: [],
groupCosts: [{ group_id: 'canonical', cost_per_lb: 1.75, cost_unit: 'sold_unit', commission_per_lb: 99 },
  { group_id: 'selected', cost_per_lb: 99, cost_unit: 'sold_unit' }] });
const manualInvoice = (unit = 'yd') => invoice('manual-original', { invoice_number: '1001-1617', subtotal: 200, total: 200 },
  { product_code: 'AFOC', description: 'AFOC\nOriginal goods', quantity: 100, unit, unit_price: 2, amount: 200, line_kind: 'product' });
const manualMapping = (unit = 'yd', group_id = 'selected') => ({ nexttradeMappings: [{ product_code: 'AFOC', unit, group_id, revision: 1 }] });

test('mapped yards use the canonical per-yard group default before typed fallback, without weight or bill claims', () => {
  const data = canonicalManualSetup(), original = manualInvoice(), before = structuredClone({ data, original });
  const typed = [{ product_key: 'AFOC', effective_from: '2026-06-01', cost_per_unit: 0.5, unit: 'yd', currency: 'USD' }];
  const costs = resolve([original], data, typed, manualMapping()), cost = costs[0];
  assert.equal(cost.cost_cents, 17500); // 100 yards * existing $1.75/yard; no commission or weight conversion.
  assert.equal(cost.cost_evidence.method, 'manual');
  assert.equal(cost.cost_evidence.allocation_kind, 'manual_group');
  assert.equal(cost.cost_evidence.group_id, 'canonical');
  assert.equal(cost.nexttrade_mapping.group_id, 'selected');
  assert.equal(cost.cost_evidence.unit, 'yd');
  assert.equal(cost.cost_evidence.rate_per_unit, 1.75);
  assert.equal(cost.cost_evidence.estimate, true);
  assert(!Object.hasOwn(cost.cost_evidence, 'weight_lb'));
  assert(!Object.hasOwn(cost.cost_evidence, 'rate_per_lb'));
  assert.deepEqual(cost.cost_evidence.bills, []);
  assert.deepEqual(cost.allocations, []);
  const result = run([original], costs);
  assert.equal(totals(result).nexttrade_product_cost_cents, 17500);
  assert.equal(totals(result).nexttrade_order_profit_cents, 2500);
  assert.equal(costRows(result)[0].estimated_cents, 17500);
  assert.equal(costRows(result)[0].confirmed_cents, null);
  assert.deepEqual({ data, original }, before);
  const noGroupRate = { ...data, groupCosts: [] };
  assert.equal(resolve([original], noGroupRate, typed, manualMapping())[0].cost_cents, 5000, 'Compatible typed fallback remains available');
});

test('yard manual rates use canonical created-date/id sorting and never a stranded duplicate-group rate', () => {
  const data = canonicalManualSetup();
  data.groups.forEach(group => { group.created_at = '2025-01-01'; });
  data.groups.unshift({ id: 'inactive', display_name: 'Seconds', created_at: '2020-01-01', active: false });
  data.groupCosts.push({ group_id: 'inactive', cost_per_lb: 0.01, cost_unit: 'sold_unit' });
  assert.equal(resolve([manualInvoice()], data, [], manualMapping())[0].cost_cents, 17500, 'Equal dates use lexical id; inactive groups are ignored');
  data.groupCosts = data.groupCosts.filter(rate => rate.group_id !== 'canonical');
  assert.equal(resolve([manualInvoice()], data, [], manualMapping())[0].cost_cents, null, 'Never borrow the selected noncanonical group rate');
  data.groupCosts = [{ group_id: 'canonical', cost_per_lb: 1.75, cost_unit: 'sold_unit' },
    { group_id: 'canonical', cost_per_lb: 2, cost_unit: 'sold_unit' }];
  assert.equal(resolve([manualInvoice()], data, [], manualMapping())[0].cost_cents, null, 'Duplicate canonical rate records require review');
});

test('yard group default rejects incompatible units, invalid rates and cleared/unavailable mappings', () => {
  for (const rate of [null, undefined, 0, -1, NaN, Infinity, true, 'bad']) {
    const data = canonicalManualSetup(); data.groupCosts[0].cost_per_lb = rate;
    assert.equal(resolve([manualInvoice()], data, [], manualMapping())[0].cost_cents, null);
  }
  for (const cost_unit of ['lb', null, undefined]) {
    const data = canonicalManualSetup(); data.groupCosts[0].cost_unit = cost_unit;
    assert.equal(resolve([manualInvoice()], data, [], manualMapping())[0].cost_cents, null);
  }
  for (const unit of ['lm', 'lb']) {
    assert.equal(resolve([manualInvoice(unit)], canonicalManualSetup(), [], manualMapping(unit))[0].cost_cents, null,
      'sold_unit is yards only, never linear metres or pounds');
  }
  for (const group of [null, 'missing']) {
    const cost = resolve([manualInvoice()], canonicalManualSetup(), [], manualMapping('yd', group))[0];
    assert.equal(cost.cost_cents, null); assert.match(cost.reason, /cleared|unavailable/); assert.deepEqual(cost.allocations, []);
  }
});

test('canonical pounds manual rate still feeds NT profit through a selected alias group', () => {
  const data = canonicalManualSetup();
  data.groupCosts[0] = { group_id: 'canonical', cost_per_lb: 0.5, cost_unit: 'lb', commission_per_lb: 0.1 };
  const original = manualInvoice('lb'), before = structuredClone(data);
  const costs = resolve([original], data, [], manualMapping('lb'));
  assert.equal(costs[0].cost_cents, 5000); // 100 lb * $0.50/lb = $50 cost; $200 sales - $50 = $150 profit.
  assert.equal(costs[0].cost_evidence.group_id, 'canonical');
  assert.equal(costs[0].nexttrade_mapping.group_id, 'selected');
  assert.equal(costs[0].cost_evidence.method, 'manual');
  assert.deepEqual(costs[0].allocations, []);
  const result = run([original], costs);
  assert.equal(totals(result).nexttrade_order_profit_cents, 15000);
  assert.deepEqual(data, before);
});

test('explicit service rows stay outside goods-cost gaps and do not consume supplier or overhead', () => {
  const original = invoice('service', {}, { line_kind: 'service', description: 'Shipping service', quantity: null, unit: null });
  const cost = resolve([original])[0];
  assert.equal(cost.cost_cents, 0);
  assert.equal(cost.reason, null);
  assert.equal(cost.product_cost_applicable, false);
  assert.equal(cost.cost_evidence.method, 'not_applicable');
  assert.equal(cost.cost_evidence.rate_per_unit, null);
  assert.deepEqual(cost.allocations, []);
  const result = run([original], [cost], {}, { nexttrade_expense_sources: [expense({ bill_id: null })] });
  assert.equal(totals(result).nexttrade_product_cost_cents, 0);
  assert.equal(totals(result).nexttrade_expenses_cents, 10000);
  assert(costRows(result).every(row => !row.financial_unknown));
  assert.equal(totals(result).operating_result_cents, 8000);
  assert.match(resolve([invoice('other-kind', {}, { line_kind: 'unknown' })])[0].reason, /line kind requires review/);
});

test('an absent KTC mirror cannot prove the unconsumed NT expense is incremental', () => {
  const invoices = [invoice()], costs = resolve(invoices);
  const result = run(invoices, costs, {}, { nexttrade_expense_sources: [expense()] });
  const row = result.profitability.expenseSelectionRows.find(r => r.sourceType === 'nexttrade_expense');
  assert.equal(row.nexttrade_product_cost_consumed_cents, 4000);
  assert.equal(row.source_treatment, 'review');
  assert.equal(row.cents, 6000); // Preserve the source remainder, but do not count unproven incremental coverage.
  assert.equal(row.included, false);
  assert.equal(row.report_contribution_cents, 0);
  assert.match(row.reason, /coverage is not supplied/);
  assert.equal(totals(result).nexttrade_expenses_cents, null);
});
test('selected invoices share a product line with conserved cents and quantity', () => {
  const data = setup(); data.billLines[0].qty = 3; data.billLines[0].amount = 1; data.billLines[0].cost_amount = 1;
  const invoices = ['a', 'b', 'c'].map(id => invoice(id, {}, { quantity: 1 }));
  const costs = resolve(invoices, data);
  assert.equal(costs.reduce((n, c) => n + c.cost_cents, 0), 100);
  assert.deepEqual(costs.map(c => c.cost_cents).sort(), [33, 33, 34]);
  assert(costs.every(c => c.allocations.length === 1));
  const overflow = resolve([...invoices, invoice('d', {}, { quantity: 1 })], data);
  assert(overflow.every(c => c.cost_cents === null && /overallocated/.test(c.reason)));
});
test('partial/full product portions suppress only consumed expense; expenses-off retains COGS', () => {
  const invoices = [invoice()], costs = resolve(invoices);
  let result = run(invoices, costs, {}, linkedExpenseStats());
  let row = result.profitability.expenseSelectionRows.find(r => r.sourceType === 'nexttrade_expense');
  assert.equal(row.nexttrade_product_cost_consumed_cents, 4000);
  assert.equal(row.cents, 6000);
  assert.equal(totals(result).nexttrade_expenses_cents, 6000);
  assert.equal(totals(result).operating_result_cents, 8000);
  result = run(invoices, costs, { includeNexttrade: false }, linkedExpenseStats());
  assert.equal(totals(result).nexttrade_product_cost_cents, 4000);
  assert.equal(totals(result).nexttrade_order_profit_cents, 6000);
  assert.equal(totals(result).nexttrade_expenses_cents, 0);
  const full = [invoice('full', {}, { quantity: 100 })];
  result = run(full, resolve(full), {}, linkedExpenseStats());
  row = result.profitability.expenseSelectionRows.find(r => r.sourceType === 'nexttrade_expense');
  assert.equal(row.cents, 0); assert.equal(row.included, false);
  assert.match(row.reason, /Already included in Nextrade product cost/);
});
test('invoice exclusion recomputes consumed expense from selected portions, not old flags', () => {
  const invoices = [invoice('off', { included: false })];
  const result = run(invoices, resolve(invoices), {}, linkedExpenseStats());
  assert.equal(totals(result).nexttrade_product_cost_cents, 0);
  assert.equal(totals(result).nexttrade_order_profit_cents, 0);
  assert.equal(totals(result).nexttrade_expenses_cents, 10000);
  assert(costRows(result).every(r => !r.included));
});
test('invoice-month cost and bill-month suppression remain stable when filtering months', () => {
  const invoices = [invoice('july', { invoice_date: '2026-07-10' })], costs = resolve(invoices);
  const stats = linkedExpenseStats();
  const full = run(invoices, costs, {}, stats);
  assert.equal(full.monthly[0].profitability.nexttrade_product_cost_cents, 0);
  assert.equal(full.monthly[0].profitability.nexttrade_expenses_cents, 6000);
  assert.equal(full.monthly[1].profitability.nexttrade_product_cost_cents, 4000);
  const june = run(invoices, costs, { to: '2026-06-30' }, stats);
  assert.equal(totals(june).nexttrade_expenses_cents, 6000);
  assert.equal(totals(june).nexttrade_product_cost_cents, 0);
});
test('shared KTC product source blocks ambiguous NextTrade consumption even for an excluded KTC invoice', () => {
  const invoices = [invoice()];
  const costs = resolve(invoices, setup(), [], { ktcCells: [ktc({ cost_sources: [{ bill_id: 'supplier', description: 'Texas paper' }] })] });
  assert.equal(costs[0].cost_cents, null);
  assert.match(costs[0].reason, /Shared KTC/);
  assert.deepEqual(costs[0].allocations, []);
});
test('KTC invoice decisions exclude all components without shifting physical shares or restoring overhead', () => {
  const doc = { basis: 'profitability', month: '2026-06', currency: 'USD', revision: 2,
    decisions: { categories: { 'sales:KTC': { included: false, revision: 1 } }, items: { 'sales:invoice:keep': { included: true, revision: 2 } } } };
  const cells = [ktc({ cost_evidence: { base_cost: { allocation_kind: 'release_purchase', bills: [{ bill_id: 'ktc-bill' }] } } }),
    ktc({ invoice_id: 'keep', line_id: 'keep-line' })];
  const bill = { id: 'ktc-bill', currency: 'USD', bill_date: '2026-06-01', total_amount: 20, record_status: 'active', validation_status: 'validated', category: 'professional_fees' };
  const result = run([], [], { reportSelections: [doc] }, { raw_bills: [bill] }, cells);
  assert.equal(totals(result).goods_revenue_cents, 10000);
  assert.equal(totals(result).ktc_order_cost_cents, 2000);
  assert(result.profitability.rows.filter(r => r.invoice_id === 'ktc').every(r => !r.included && r.report_excluded));
  assert.equal(result.profitability.rows.find(r => r.sourceType === 'vendor_bill').included, false);
  assert.equal(result.profitability.salesSelectionRows.length, 2);
  assert.equal(result.profitability.salesSelectionRows[0].selection_item_key, 'sales:invoice:ktc');
  assert.equal(result.profitability.salesSelectionRows[0].selection_category_key, 'sales:KTC');
});
test('RTM linked bill allocation and bank payment never become another product-cost deduction', () => {
  const invoices = [invoice()], costs = resolve(invoices);
  const stats = { ...linkedExpenseStats(), raw_bank_transactions: [{ id: 'wire', amount_abs: 100,
    direction: 'out', date: '2026-06-01', posted_date: '2026-06-01', iso_currency: 'USD', account_type: 'depository',
    classification: 'vendor_payment', third_party_payer: 'RTM' }],
    spending: { party_funds: [{ party: 'RTM', transfers: [{ id: 'wire', lifetime_rows: [{ id: 'a', bill_id: 'supplier', portion: 100, bill_total: 100 }], lifetime_fee_rows: [], lifetime_refund_rows: [] }] }] } };
  const result = run(invoices, costs, {}, stats);
  assert.equal(totals(result).nexttrade_product_cost_cents, 4000);
  assert.equal(totals(result).nexttrade_expenses_cents, 6000);
  assert.equal(result.cash.totals.bank_payments_cents, 10000);
  assert(result.profitability.rows.filter(r => r.sourceType === 'rtm_payment_explanation').every(r => !r.included));
  assert(result.profitability.rows.find(r => r.sourceType === 'rtm_payment_explanation').order_cost_references.some(r => r.nextrade_invoice_id === invoices[0].id));
});
test('an excluded KTC invoice retains its physical supplier share and cross-month expense reservation', () => {
  const sources = [{ bill_id: 'shared', description: 'Texas paper', qty: 100, unit: 'lb', pounds: 100, cost: 100, commission: 0 }];
  const cells = [ktc({ pounds: 50, group_id: 'paper', cost_method: 'release', cost_sources: sources,
    cost_evidence: { base_cost: { allocation_kind: 'release_purchase', bills: sources } } }),
  ktc({ invoice_id: 'other', line_id: 'other-line', pounds: 50, group_id: 'paper', cost_method: 'release', cost_sources: sources })];
  const prefs = [{ basis: 'profitability', month: '2026-06', currency: 'USD', revision: 1,
    decisions: { categories: {}, items: { 'sales:invoice:ktc': { included: false, revision: 1 } } } }];
  const args = { profitability: { cells, estimate_cells: cells, reviewed_costs_only: true }, periods: [] };
  const options = { from: '2026-06-01', to: '2026-06-30' };
  const baseline = build(args, options), excluded = build(args, { ...options, reportSelections: prefs });
  const keptCost = r => r.profitability.rows.find(row => row.invoice_id === 'other' && row.category === 'base_cost').cents;
  assert.equal(keptCost(baseline), 5000);
  assert.equal(keptCost(excluded), 5000);
  const later = run([], [], { from: '2026-07-01', to: '2026-07-31', reportSelections: prefs }, { raw_bills: [{ id: 'shared',
    bill_date: '2026-07-01', total_amount: 100, category: 'professional_fees', currency: 'USD', record_status: 'active', validation_status: 'validated' }] }, cells);
  assert.equal(later.profitability.rows.find(r => r.sourceType === 'vendor_bill').included, false);
  assert.equal(totals(later).known_operating_expenses_cents, 0);
});
test('supplier averages are estimated evidence, not claimed consumption of whole bills', () => {
  const invoices = [invoice('average', {}, { release_number: '1002-other' })];
  const costs = resolve(invoices);
  assert.equal(costs[0].cost_cents, 4000);
  assert.equal(costs[0].cost_evidence.method, 'window');
  assert.equal(costs[0].cost_evidence.estimate, true);
  assert.deepEqual(costs[0].allocations, []);
  const result = run(invoices, costs, {}, { nexttrade_expense_sources: [expense()] });
  assert.equal(result.profitability.expenseSelectionRows.find(r => r.sourceType === 'nexttrade_expense').nexttrade_product_cost_consumed_cents, 0);
  assert.equal(totals(result).nexttrade_expenses_cents, null);
  assert.equal(totals(result).operating_result_cents, null);
});
test('history-hidden supplier evidence stays redacted while margin-restricted costs stay withheld', () => {
  const invoices = [invoice()], costs = resolve(invoices, setup(), [], { floor: '2026-06-05' });
  assert.equal(costs[0].cost_evidence.history_hidden, true);
  assert.deepEqual(costs[0].cost_evidence.bills, []);
  const restricted = build({ profitability: { cells: [], can_see_margin: false, nexttrade_product_costs: costs },
    periods: [{ from: '2026-06-01', to: '2026-06-30', stats: { nexttrade_invoices_available: true, nexttrade_invoice_sources: invoices } }] },
  { from: '2026-06-01', to: '2026-06-30', includeNexttradeSales: true });
  assert.equal(totals(restricted).nexttrade_product_cost_cents, null);
  assert.equal(costRows(restricted).length, 0);
});
test('pending product bills are provisional and disputed product bills are excluded', () => {
  const invoices = [invoice()];
  const pending = resolve(invoices, setup(), [], { billReviews: new Map([['supplier', 'unreviewed']]) });
  const provisional = run(invoices, pending);
  assert.equal(costRows(provisional)[0].bill_review_status, 'unreviewed');
  assert.equal(costRows(provisional)[0].confirmed_cents, null);
  assert.equal(totals(provisional).unreviewed_bill_cost_cents, 4000);
  const disputed = resolve(invoices, setup(), [], { billReviews: new Map([['supplier', 'disputed']]) });
  assert.equal(disputed[0].cost_cents, null);
  assert.deepEqual(disputed[0].allocations, []);
  const stale = run(invoices, pending, {}, { raw_bills: [{ id: 'supplier', disputed: true }] });
  assert.equal(costRows(stale)[0].bill_review_status, 'disputed');
  assert.equal(costRows(stale)[0].cents, null);
  assert.equal(totals(stale).unreviewed_bill_cost_cents, 0);
});
test('null typed costs cannot invent zero and a conflicting invoice revision cannot reuse old COGS', () => {
  const data = setup(); data.bills = []; data.billLines = [];
  assert.equal(resolve([invoice()], data, [{ product_key: 'paper product', effective_from: '2026-06-01', cost_per_unit: null }])[0].cost_cents, null);
  const costs = resolve([invoice()]);
  const result = run([invoice('nt-1', { revision: 2 })], costs, {}, { nexttrade_expense_sources: [expense()] });
  assert.equal(totals(result).nexttrade_product_cost_cents, null);
  assert.equal(result.profitability.expenseSelectionRows.find(r => r.sourceType === 'nexttrade_expense').nexttrade_product_cost_consumed_cents, 0);
});
async function mappingPanelTests() {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/components/NextradeCostMappingPanel.jsx'), 'utf8');
  const compiled = require('sucrase').transform(source, { transforms: ['jsx', 'imports'] }).code;
  function component(react) {
    const module = { exports: {} };
    new Function('require', 'module', 'exports', compiled)(name => {
      if (name === 'react') return react;
      if (name.endsWith('.module.css')) return {};
      if (name === 'lucide-react') return require(name);
      // NT own groups (Claude, Max 4 Dec): two local, network-free modules; the own-groups screen is loaded under the same React and allow-list.
      if (name === '../lib/nextrade-own-groups') return require('../src/lib/nextrade-own-groups');
      if (name === './NextradeOwnGroupsPanel') {
        const child = { exports: {} }, childSource = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/components/NextradeOwnGroupsPanel.jsx'), 'utf8');
        new Function('require', 'module', 'exports', require('sucrase').transform(childSource, { transforms: ['jsx', 'imports'] }).code)(inner => {
          if (inner === 'react') return react;
          if (inner.endsWith('.module.css')) return {};
          if (inner === 'lucide-react') return require(inner);
          throw new Error('Unexpected own-groups panel dependency: ' + inner);
        }, child, child.exports);
        return child.exports;
      }
      throw new Error('Unexpected mapping panel dependency: ' + name);
    }, module, module.exports);
    return module.exports;
  }
  const ui = component(React);
  const products = [
    { product_code: 'AFOC', unit: 'lb', line_count: 2, invoice_count: 1, description_examples: ['Original AFOC description'],
      mapping: { product_code: 'AFOC', unit: 'lb', group_id: 'paper', revision: 2 } },
    { product_code: 'AFOC', unit: 'yd', line_count: 1, invoice_count: 1, description_examples: ['Original yard goods'], mapping: null },
    { product_code: 'ARPC', unit: null, line_count: 1, invoice_count: 1, mapping: null },
  ];
  const response = { ok: true, products, groups: [{ id: 'paper', display_name: 'Paper' }, { id: 'other', display_name: 'Other' }],
    can_manage: true, evidence_scope: { unresolved_invoice_count: 1 } };
  test('mapping payload separates unit revisions and requires a confirmed CAS response', () => {
    const payload = ui.mappingSavePayload(products[0], '', { from: '2026-06-01', to: '2026-07-31' });
    assert.equal(payload.revision, 2); assert.equal(payload.group_id, null); assert.equal(payload.unit, 'lb');
    assert.equal(ui.mappingSavePayload(products[1], 'paper', {}).revision, 0);
    assert.throws(() => ui.mappingSavePayload(products[2], 'paper', {}), /unit/);
    assert.throws(() => ui.confirmedMappingRow({ ok: true, row: { ...payload, revision: 2 } }, payload), /could not be confirmed/);
    assert.equal(ui.confirmedMappingRow({ ok: true, row: { ...payload, revision: 3 } }, payload).revision, 3);
    assert.throws(() => ui.confirmedMappingRow({ ok: true, row: { ...payload, unit: 'yd', revision: 3 } }, payload), /could not be confirmed/);
    const html = renderToStaticMarkup(React.createElement(ui.default, { active: false }));
    assert.equal(html, '');
  });

  // Real component handlers with a minimal React hook scheduler; no browser or API.
  function harness(initialProps) {
    const slots = []; let index = 0, dirty = true, effects = [], props = initialProps, tree, alive = true;
    const hooks = { ...React,
      useState(initial) {
        const at = index++;
        if (!slots[at]) slots[at] = { value: initial, set: value => {
          assert(alive, 'No state update after unmount');
          const next = typeof value === 'function' ? value(slots[at].value) : value;
          if (!Object.is(next, slots[at].value)) { slots[at].value = next; dirty = true; }
        } };
        return [slots[at].value, slots[at].set];
      },
      useRef(initial) { const at = index++; if (!slots[at]) slots[at] = { current: initial }; return slots[at]; },
      useEffect(effect, deps) {
        const at = index++, old = slots[at];
        if (!old || !deps.every((value, i) => Object.is(value, old.deps[i]))) {
          slots[at] = { deps, cleanup: old?.cleanup };
          effects.push(() => { old?.cleanup?.(); slots[at].cleanup = effect(); });
        }
      },
    };
    const Panel = component(hooks).default;
    function flush() {
      let renders = 0;
      while (dirty) { assert(++renders < 25); index = 0; dirty = false; effects = []; tree = Panel(props); effects.forEach(effect => effect()); }
      return tree;
    }
    function nodes(node = flush(), result = []) {
      if (Array.isArray(node)) node.forEach(child => nodes(child, result));
      else if (React.isValidElement(node)) { result.push(node); if (node.props.children !== undefined) nodes(node.props.children, result); }
      return result;
    }
    return { nodes, flush, find: label => nodes().find(node => node.props['aria-label'] === label),
      props(next) { props = { ...props, ...next }; dirty = true; flush(); },
      async settle() { for (let i = 0; i < 5; i++) { await Promise.resolve(); flush(); } },
      unmount() { slots.forEach(slot => slot?.cleanup?.()); alive = false; },
    };
  }
  const calls = [], saved = [];
  let rejectSave = false;
  const request = async payload => {
    calls.push(payload);
    if (payload.action === 'list') return structuredClone(response);
    if (rejectSave) throw Object.assign(new Error('Mapping changed elsewhere'), { status: 409 });
    return { ok: true, row: { product_code: payload.product_code, unit: payload.unit, group_id: payload.group_id, revision: payload.revision + 1 } };
  };
  const h = harness({ request, from: '2026-06-01', to: '2026-07-31', canManage: true, active: true, scopeKey: 'owner', onSaved: row => saved.push(row) });
  h.flush(); await h.settle();
  assert.equal(calls.length, 1);
  assert.equal(h.find('Cost group for ARPC (unknown unit)').props.disabled, true);
  h.find('Cost group for AFOC (lb)').props.onChange({ target: { value: 'other' } });
  assert.equal(calls.length, 1, 'Changing a selector must not save');
  await h.find('Save AFOC (lb) mapping').props.onClick(); await h.settle();
  assert.deepEqual(calls[1], { action: 'set', from: '2026-06-01', to: '2026-07-31', product_code: 'AFOC', unit: 'lb', group_id: 'other', revision: 2 });
  assert.equal(calls.length, 2, 'Saving must not automatically refresh');
  assert.equal(saved.length, 1);
  assert.equal(h.find('Cost group for AFOC (lb)').props.value, 'other');
  assert.equal(h.find('Cost group for AFOC (yd)').props.value, '');
  const html = renderToStaticMarkup(h.flush());
  assert.match(html, /Original AFOC description/); assert.match(html, /Unmapped; cost unknown/);
  assert.match(html, /Quantity unit/); assert.doesNotMatch(html, /\$0\.00/);
  assert.match(html, /lack current original evidence/);
  test('mapping panel uses explicit Save, preserves unit-specific choices and renders originals', () => {});

  h.props({ to: '2026-08-31' }); await h.settle();
  assert.equal(calls.length, 2); assert.equal(h.find('Cost group for AFOC (lb)').props.disabled, true);
  await h.find('Refresh cost mappings').props.onClick(); await h.settle();
  assert.equal(calls[2].to, '2026-08-31');
  rejectSave = true;
  h.find('Cost group for AFOC (lb)').props.onChange({ target: { value: 'other' } });
  await h.find('Save AFOC (lb) mapping').props.onClick(); await h.settle();
  assert.equal(saved.length, 1); assert.equal(calls.length, 4);
  assert.equal(h.find('Cost group for AFOC (lb)').props.disabled, true);
  assert.match(renderToStaticMarkup(h.flush()), /Mapping changed elsewhere/);
  assert.match(renderToStaticMarkup(h.flush()), /Mapping data is stale/);
  h.props({ canManage: false });
  await h.find('Refresh cost mappings').props.onClick(); await h.settle();
  assert.equal(h.find('Cost group for AFOC (lb)').props.disabled, true);
  test('filter changes are manual and conflict/read-only states cannot save', () => {});
  h.unmount();

  let release, signal;
  const pendingHarness = harness({ request: (_payload, receivedSignal) => { signal = receivedSignal; return new Promise(resolve => { release = resolve; }); },
    from: '2026-06-01', to: '2026-07-31', active: false });
  pendingHarness.flush(); assert.equal(release, undefined);
  pendingHarness.props({ active: true }); assert(release);
  pendingHarness.unmount(); assert.equal(signal.aborted, true);
  release(response); await Promise.resolve(); await Promise.resolve();
  test('inactive mapping panels do not fetch and unmounted requests cannot update state', () => {});
}
mappingPanelTests().then(() => console.log(`\n${passed} passed; synthetic read-only adapter, engine and mapping UI checks.`))
  .catch(error => { console.error(error); process.exitCode = 1; });

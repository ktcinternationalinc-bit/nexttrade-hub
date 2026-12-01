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
test('unmapped descriptions, ambiguous aliases, unit conflicts and foreign rates stay unknown', () => {
  assert.match(resolve([invoice('wrong', {}, { description: 'NexPac' })])[0].reason, /exact configured mapping/);
  const data = setup();
  data.groups.push({ id: 'other', display_name: 'Other' });
  data.groupNames.push({ group_id: 'other', source: 'invoice', name_key: 'paper product' });
  assert.match(resolve([invoice()], data)[0].reason, /Ambiguous/);
  assert.match(resolve([invoice('units', {}, { unit: 'kg' })])[0].reason, /unit conflicts/);
  assert.match(resolve([invoice('cad', { currency: 'CAD' })])[0].reason, /currency/);
});
test('dated typed fallback reuses pickCost, remains estimated, and never consumes a bill', () => {
  const data = setup(); data.bills = []; data.billLines = [];
  const typed = [{ id: 'early', product_key: 'paper product', cost_per_unit: 0.5, effective_from: '2026-06-01' },
    { id: 'late', product_key: 'paper product', cost_per_unit: 2, effective_from: '2026-07-01' }];
  const invoices = [invoice()], costs = resolve(invoices, data, typed), result = run(invoices, costs);
  assert.equal(costs[0].cost_cents, 2000);
  assert.equal(costs[0].cost_evidence.cost_id, 'early');
  assert.equal(costs[0].cost_evidence.setup_source, 'product_costs');
  assert.deepEqual(costs[0].allocations, []);
  assert.equal(costRows(result)[0].estimated_cents, 2000);
  assert.equal(totals(result).estimated_cost_cents, 4000); // KTC source cost is provisional too.
  assert.equal(resolve([invoice()], data, [typed[1]])[0].cost_cents, null);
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
  let result = run(invoices, costs, {}, { nexttrade_expense_sources: [expense()] });
  let row = result.profitability.expenseSelectionRows.find(r => r.sourceType === 'nexttrade_expense');
  assert.equal(row.nexttrade_product_cost_consumed_cents, 4000);
  assert.equal(row.cents, 6000);
  assert.equal(totals(result).nexttrade_expenses_cents, 6000);
  assert.equal(totals(result).operating_result_cents, 8000);
  result = run(invoices, costs, { includeNexttrade: false }, { nexttrade_expense_sources: [expense()] });
  assert.equal(totals(result).nexttrade_product_cost_cents, 4000);
  assert.equal(totals(result).nexttrade_order_profit_cents, 6000);
  assert.equal(totals(result).nexttrade_expenses_cents, 0);
  const full = [invoice('full', {}, { quantity: 100 })];
  result = run(full, resolve(full), {}, { nexttrade_expense_sources: [expense()] });
  row = result.profitability.expenseSelectionRows.find(r => r.sourceType === 'nexttrade_expense');
  assert.equal(row.cents, 0); assert.equal(row.included, false);
  assert.match(row.reason, /Already included in Nextrade product cost/);
});
test('invoice exclusion recomputes consumed expense from selected portions, not old flags', () => {
  const invoices = [invoice('off', { included: false })];
  const result = run(invoices, resolve(invoices), {}, { nexttrade_expense_sources: [expense()] });
  assert.equal(totals(result).nexttrade_product_cost_cents, 0);
  assert.equal(totals(result).nexttrade_order_profit_cents, 0);
  assert.equal(totals(result).nexttrade_expenses_cents, 10000);
  assert(costRows(result).every(r => !r.included));
});
test('invoice-month cost and bill-month suppression remain stable when filtering months', () => {
  const invoices = [invoice('july', { invoice_date: '2026-07-10' })], costs = resolve(invoices);
  const stats = { nexttrade_expense_sources: [expense()] };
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
  const stats = { nexttrade_expense_sources: [expense()], raw_bank_transactions: [{ id: 'wire', amount_abs: 100,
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
test('pending and disputed product bills are provisional, never confirmed allocations', () => {
  const invoices = [invoice()];
  for (const status of ['unreviewed', 'disputed']) {
    const costs = resolve(invoices, setup(), [], { billReviews: new Map([['supplier', status]]) });
    const result = run(invoices, costs);
    assert.equal(costRows(result)[0].bill_review_status, status);
    assert.equal(costRows(result)[0].confirmed_cents, null);
    assert.equal(costRows(result)[0].unreviewed_bill_cents, 4000);
    assert.equal(totals(result).unreviewed_bill_cost_cents, 4000);
  }
});
test('null typed costs cannot invent zero and a conflicting invoice revision cannot reuse old COGS', () => {
  const data = setup(); data.bills = []; data.billLines = [];
  assert.equal(resolve([invoice()], data, [{ product_key: 'paper product', effective_from: '2026-06-01', cost_per_unit: null }])[0].cost_cents, null);
  const costs = resolve([invoice()]);
  const result = run([invoice('nt-1', { revision: 2 })], costs, {}, { nexttrade_expense_sources: [expense()] });
  assert.equal(totals(result).nexttrade_product_cost_cents, null);
  assert.equal(result.profitability.expenseSelectionRows.find(r => r.sourceType === 'nexttrade_expense').nexttrade_product_cost_consumed_cents, 0);
});
console.log(`\n${passed} passed; synthetic read-only setup and engine checks.`);

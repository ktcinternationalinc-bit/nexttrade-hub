// Synthetic actual-engine tests. No database, auth, source writes or network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { transform } = require('sucrase');
const root = path.resolve(__dirname, '..');
const cache = new Map();
function load(file) {
  file = path.resolve(root, file);
  if (!path.extname(file)) file += '.js';
  if (cache.has(file)) return cache.get(file);
  const module = { exports: {} }; cache.set(file, module.exports);
  new Function('require', 'module', 'exports', transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'] }).code)(
    name => { assert(name.startsWith('.')); return load(path.resolve(path.dirname(file), name)); }, module, module.exports);
  cache.set(file, module.exports); return module.exports;
}
const { buildProfitabilityCashFlow: build } = load('src/lib/profitability-cash-flow.js');
const { metricDrilldown } = load('src/lib/profitability-cash-drilldown.js');
const { cashReportRequest } = load('src/lib/profitability-cash-request.js');
const opts = { from: '2026-06-01', to: '2026-07-31', currency: 'USD' };
const cell = (release, extra = {}) => ({ invoice_id: 'invoice-' + release, line_id: 'line-' + release,
  invoice: 'Invoice ' + release, customer: 'Synthetic customer', invoice_date: '2026-06-10', release, release_raw: release,
  goods_revenue: 1000, transport_revenue: 100, base_cost: 400, commission: 20, inbound_allowance: 30,
  brokerage: 0, bonded: 0, trucking_cost: 70, freight_cost: 0,
  goods_profit: 550, transport_profit: 30, profit: 580, cost_method: 'manual', trucking_kind: 'estimate', ...extra });
const bill = (id, release, total = 100, extra = {}) => ({ id, bill_number: id, vendor_name: 'Synthetic vendor',
  currency: 'USD', total_amount: total, bill_date: '2026-06-04', release_number: release,
  category: 'rent', record_status: 'active', validation_status: 'pending', ...extra });
const source = (cells = [cell('1003-1'), cell('1002-2')], stats = {}, profitability = {}) => ({
  profitability: { ok: true, reviewed_costs_only: true, can_see_margin: true, cells, ...profitability },
  periods: [{ from: opts.from, to: opts.to, stats: { ok: true, rows_visible: true,
    raw_bank_transactions: [], raw_bills: [], bill_payment_links: [],
    paid_comparison: { rows_visible: true, nextrade_charges: { rows: [] }, nextrade_reimbursements: { rows: [] },
      managed_sales_receipts: { rows: [] }, managed_sales_remittances: { rows: [] }, billed: { rows: [] } }, ...stats } }],
});
const run = (s, on = true, extra = {}) => build(s, { ...opts, exclude1003: on, ...extra });
const totals = r => r.profitability.totals;
const wire = (cells, bills, allocations, extra = {}) => source(cells, {
  raw_bills: bills,
  raw_bank_transactions: [{ id: 'wire', amount_abs: 1000, direction: 'out', iso_currency: 'USD',
    date: '2026-06-20', posted_date: '2026-06-20', account_id: 'checking', third_party_payer: 'RTM' }],
  spending: { party_funds: [{ party: 'RTM', transfers: [{ id: 'wire', lifetime_rows: allocations,
    approved_bill_rows: [], lifetime_fee_rows: [], lifetime_refund_rows: [] }] }] }, ...extra,
});
const payment = (b, portion) => ({ id: 'payment-' + b.id, payment_id: 'payment-' + b.id,
  bill_id: b.id, bill_total: b.total_amount, portion, paid_date: '2026-06-20', source_bill: b });
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('PASS ' + name); }

test('default is unchanged and request accepts only a boolean', () => {
  const s = source();
  assert.deepEqual(build(s, opts), run(s, false));
  assert.equal(totals(run(s, false)).total_sales_cents, 220000);
  assert.equal(cashReportRequest({ date_from: opts.from, date_to: opts.to }, '2026-12-03').exclude1003, false);
  for (const value of ['true', 1, null, {}]) assert.throws(() => cashReportRequest({ date_from: opts.from, date_to: opts.to, exclude_1003: value }, '2026-12-03'), /Invalid report option/);
});
test('1003 goods, shipping, costs, estimates and monthly profit leave together', () => {
  const r = run(source());
  assert.equal(totals(r).total_sales_cents, 110000);
  assert.equal(totals(r).shipment_cost_cents, 52000);
  assert.equal(totals(r).shipment_profit_cents, 58000);
  assert.equal(totals(r).estimated_cost_cents, totals(run(source([cell('1002-2')]), false)).estimated_cost_cents);
  assert.deepEqual(r.monthly[0].profitability, totals(r));
  const hidden = r.profitability.rows.filter(row => row.release === '1003-1');
  assert(hidden.length && hidden.every(row => !row.included && row.release_scope_excluded && row.selection_eligible === false));
  assert(hidden.every(row => /release begins 1003/.test(row.reason)));
  assert.equal(hidden.find(row => row.category === 'base_cost').cents, 40000);
});
test('normalized per-cell release wins over multi-release display text', () => {
  const s = source([cell('1003001', { release_raw: '1003-001 / 1002-002' }), cell('1002002', { release_raw: '1003-001 / 1002-002' })]);
  assert.equal(totals(run(s)).total_sales_cents, 110000);
});
test('mixed-release invoice selection retains only eligible line amounts', () => {
  const r = run(source([cell('1003-1', { invoice_id: 'mixed' }), cell('1001-2', { invoice_id: 'mixed' })]));
  const selection = r.profitability.salesSelectionRows[0];
  assert.equal(selection.included, true); assert.equal(selection.cents, 110000);
  assert.equal(selection.release_scope_original_cents, 220000);
  assert.equal(selection.release_scope_excluded_cents, 110000);
  assert.equal(r.profitability.salesSelectionRows.length, 1);
});
test('exclude-then-include restores exact totals without mutating source or saved selections', () => {
  const s = source(), before = structuredClone(s), a = run(s, false); run(s);
  assert.deepEqual(run(s, false), a); assert.deepEqual(s, before);
  assert.notEqual(run(s).revision, a.revision);
});
test('unknown costs on excluded orders do not make retained order profit unknown', () => {
  const r = run(source([cell('1003-1', { base_cost: null, goods_profit: null }), cell('1002-2')]));
  assert.equal(totals(r).shipment_profit_cents, 58000);
  assert.equal(totals(r).missing_cost_count, 0);
  assert(r.profitability.rows.some(row => row.release_scope_excluded && row.cents === null));
});
test('specific supplier service fee excluded; unrelated overhead and shared bill retained', () => {
  const target = bill('fee', '1003-1', 141, { bill_type: 'supplier', attachment_path: 'synthetic.pdf', validation_status: 'validated' });
  const s = source(undefined, { raw_bills: [target, bill('rent', null, 50), bill('shared', '1003-1, 1002-2', 200)] },
    { expense_bill_lines: [{ id: 'fee-line', bill_id: 'fee', amount: 141, line_kind: 'charge', description: 'Cambridge Rewinding & Inspection Fee' }] });
  const off = run(s, false), on = run(s);
  assert.equal(totals(off).known_operating_expenses_cents - totals(on).known_operating_expenses_cents, 14100);
  assert.equal(on.profitability.rows.find(row => row.id === 'bill:rent').included, true);
  assert(!on.profitability.rows.find(row => row.id === 'bill:shared').release_scope_excluded);
});
test('shared supplier cost remains reserved for both releases, never re-expensed', () => {
  const b = bill('supplier', '1003-1,1002-2', 800, { bill_type: 'supplier', category: 'vendor_payment' });
  const cells = ['1003-1', '1002-2'].map(release => cell(release, { cost_method: 'release',
    rtm_cost_coverage: { base_cost: [{ id: 'cost-' + release, bill_id: b.id, currency: 'USD', represented_cents: 40000 }] },
    cost_review: { base_cost: { status: 'unreviewed', bill_ids: [b.id] } },
    cost_evidence: { base_cost: { allocation_kind: 'release_purchase', bills: [{ bill_id: b.id }],
      allocations: [{ bill_id: b.id, actual_cents: 40000 }] } } }));
  const r = run(source(cells, { raw_bills: [b] }));
  assert.equal(totals(r).shipment_cost_cents, 52000);
  const expense = r.profitability.rows.find(row => row.id === 'bill:supplier');
  assert.equal(expense.included, false); assert.equal(expense.order_cost_references.length, 2);
  assert.equal(expense.report_contribution_cents, 0);
});
test('RTM shared cost coverage stays reserved, unrelated 200 remainder remains once', () => {
  const b = bill('supplier', '1003-1,1002-2', 800, { bill_type: 'supplier', category: 'vendor_payment' });
  const cells = ['1003-1', '1002-2'].map(release => cell(release, { cost_method: 'release',
    rtm_cost_coverage: { base_cost: [{ id: 'cost-' + release, bill_id: b.id, currency: 'USD', represented_cents: 40000 }] },
    cost_review: { base_cost: { status: 'unreviewed', bill_ids: [b.id] } },
    cost_evidence: { base_cost: { allocation_kind: 'release_purchase', bills: [{ bill_id: b.id }], allocations: [{ bill_id: b.id, actual_cents: 40000 }] } } }));
  const s = wire(cells, [b], [payment(b, 800)]), off = run(s, false), on = run(s);
  assert.equal(on.cash.wireGroups[0].provisional_fee_cents, 20000);
  assert.equal(totals(on).known_operating_expenses_cents, 20000);
  assert.equal(totals(on).known_operating_expenses_cents, totals(off).known_operating_expenses_cents);
  assert.deepEqual(on.cash, off.cash);
});
test('linked 1003 portion of provisional RTM fees excluded, unlinked funding retained', () => {
  const a = bill('target', '1003-1', 300), b = bill('other', '1002-2', 200);
  const s = wire([], [a, b], [payment(a, 300), payment(b, 200)]), off = run(s, false), on = run(s);
  assert.equal(totals(off).known_operating_expenses_cents, 100000);
  assert.equal(totals(on).known_operating_expenses_cents, 70000);
  const fee = on.profitability.rows.find(row => row.id === 'rtm-explanation:wire:unresolved');
  assert.equal(fee.cents, 70000); assert.equal(fee.release_scope_excluded_cents, 30000);
  assert(on.profitability.rows.some(row => row.release_scope_excluded && row.cents === 30000 && row.wire_id === 'wire'));
  assert.deepEqual(on.cash, off.cash);
  assert.equal(s.periods[0].stats.raw_bills[0].validation_status, 'pending');
});
test('partial payment of a mixed bill cannot invent a 1003 allocation', () => {
  const b = bill('mixed', '1003-1,1002-2', 800);
  const s = wire([], [b], [payment(b, 200)]);
  assert.equal(totals(run(s)).known_operating_expenses_cents, totals(run(s, false)).known_operating_expenses_cents);
});
test('on and off drilldowns reconcile included costs, revenue and expenses', () => {
  for (const on of [false, true]) {
    const r = run(source(), on);
    for (const metric of ['goods_revenue_cents', 'transport_revenue_cents', 'shipment_cost_cents', 'goods_profit_cents', 'transport_profit_cents', 'estimated_cost_cents', 'operating_expenses_cents']) {
      const detail = metricDrilldown(r, 'profitability', metric);
      assert.equal(detail.matches, true, metric);
      if (on) assert(detail.rows.every(row => !row.release_scope_excluded), metric);
    }
  }
});
test('NT matching release identity excludes sale and cost together without touching overlay controls', () => {
  const invoice = { id: 'nt', source_key: 'nt-key', invoice_number: 'not-a-release', invoice_date: '2026-06-15',
    company_id: 'NEXTRADE_BOOKS', source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21',
    included: true, status: 'SENT', revision: 2, currency: 'USD', subtotal: 120, tax: 0, total: 120,
    line_items: [{ description: 'Synthetic goods', amount: 120 }] };
  const cost = { invoice_id: 'nt', line_index: 0, revision: 2, source_key: 'nt-key', currency: 'USD',
    source_line_amount_cents: 12000, description: 'Synthetic goods', release_number: '1003-9', cost_cents: 5000,
    reason: null, allocations: [], cost_evidence: { estimate: true, bills: [] } };
  const s = source([], { nexttrade_invoices_available: true, nexttrade_invoice_sources: [invoice] }, { nexttrade_product_costs: [cost] });
  const on = run(s, true, { includeNexttradeSales: true }), off = run(s, false, { includeNexttradeSales: true });
  assert.equal(totals(off).nexttrade_sales_cents, 12000);
  assert.equal(totals(on).nexttrade_sales_cents, 0);
  assert.equal(totals(on).nexttrade_product_cost_cents, 0);
  assert.equal(on.settings.includeNexttradeSales, true);
  assert(on.profitability.rows.filter(r => r.company === 'NextTrade').every(r => r.release_scope_excluded));
  cost.revision = 1;
  const stale = run(s, true, { includeNexttradeSales: true });
  assert.equal(totals(stale).nexttrade_sales_cents, 12000, 'stale release metadata cannot exclude an invoice');
});
test('July and cross-month totals use sales month; no whole shared bill reuse', () => {
  const s = source([cell('1003-1'), cell('1002-2', { invoice_date: '2026-07-05' })]);
  const r = run(s);
  assert.equal(r.monthly[0].profitability.total_sales_cents, 0);
  assert.equal(r.monthly[1].profitability.total_sales_cents, 110000);
  assert.equal(r.monthly.reduce((n, m) => n + m.profitability.shipment_cost_cents, 0), totals(r).shipment_cost_cents);
});
test('full-scope supplier allocation is unchanged before excluding one release', () => {
  const purchase = { bill_id: 'shared-purchase', description: 'Synthetic load', qty: 500, unit: 'lb', pounds: 500, cost: 600, commission: 0 };
  const cells = ['1003-1', '1002-2'].map(release => cell(release, { group_id: 'textile',
    pounds: 500, cost_method: 'release', base_cost: 600, cost_sources: [purchase] }));
  const s = source(cells, {}, { estimate_cells: cells.map(c => ({ ...c, cost_method: 'manual', base_cost: 500 })) });
  const off = run(s, false);
  assert.equal(off.profitability.rows.filter(r => r.category === 'base_cost').reduce((n, r) => n + r.confirmed_cents, 0), 60000);
  const on = run(s);
  const retained = r => r.profitability.rows.find(row => row.release === '1002-2' && row.category === 'base_cost');
  assert.deepEqual(retained(on), retained(off), 'the filtered order must not donate its allocation to the remaining sale');
  assert.equal(retained(on).confirmed_cents, 30000);
  assert.equal(retained(on).estimated_cents, 25000);
  assert.equal(retained(on).cents, 55000);
});
console.log(`${passed} actual-engine 1003 checks passed`);

module.exports = { load, build, source, cell, opts };

// Synthetic node-only source-priority regressions. No DB, network, browser or source-book writes.
const assert = require('node:assert/strict');
require('sucrase/register');
const { buildProfitabilityCashFlow: build } = require('../src/lib/profitability-cash-flow');
let passed = 0;
const test = (name, run) => { run(); passed++; console.log('PASS ' + name); };
const bill = (extra = {}) => ({ id: 'bill-1', bill_number: 'KTC-1', vendor_name: 'Shared Vendor', bill_date: '2026-06-10',
  total_amount: 100, currency: 'USD', category: 'rent', record_status: 'active', validation_status: 'validated', ...extra });
const nt = (extra = {}) => ({ id: 'nt-1', source_transaction_id: 'nt-transaction', bill_id: 'bill-1', date: '2026-06-10',
  posted_date: '2026-06-10', direction: 'out', cents: 10000, included_cents: 10000, currency: 'USD', category: 'rent', kind: 'expense', who: 'Shared Vendor', ...extra });
const cell = (extra = {}) => ({ invoice_id: 'sale', line_id: 'line', invoice_date: '2026-06-15', goods_revenue: 500, transport_revenue: 0,
  base_cost: 100, commission: 0, inbound_allowance: 0, brokerage: 0, bonded: 0, trucking_cost: 0, freight_cost: 0,
  goods_profit: 400, transport_profit: 0, profit: 400, ...extra });
const input = (stats = {}, profitability = {}) => ({ profitability: { cells: [cell()], reviewed_costs_only: true, ...profitability },
  periods: [{ from: '2026-06-01', to: '2026-07-31', stats: { raw_bank_transactions: [], raw_bills: [bill()], bill_payment_links: [],
    nexttrade_expense_sources: [nt()], nexttrade_bill_ids: ['bill-1'], nexttrade_invoices_available: true, nexttrade_invoice_sources: [], ...stats } }] });
const run = (stats = {}, options = {}, profitability = {}) => build(input(stats, profitability), {
  from: '2026-06-01', to: '2026-07-31', includeKtc: true, includeNexttrade: true, ...options });
const totals = r => r.profitability.totals;
const expenses = r => r.profitability.expenseSelectionRows.filter(row => ['vendor_bill', 'nexttrade_expense'].includes(row.sourceType));
const ktcRow = r => expenses(r).find(row => row.company === 'KTC');
const ntRows = r => expenses(r).filter(row => row.company === 'NextTrade');
const choice = (included, revision = 1) => ({ included, revision });
const doc = (items = {}, categories = {}, extra = {}) => ({ basis: 'profitability', month: '2026-06', currency: 'USD', revision: 1,
  decisions: { items, categories }, ...extra });

test('KTC-only includes its linked eligible mirror; both switches count the same bill once; NT-only retains NT', () => {
  for (const includeKtc of [false, true]) for (const includeNexttrade of [false, true]) {
    const r = run({}, { includeKtc, includeNexttrade });
    assert.equal(totals(r).operating_expenses_cents, includeKtc ? 10000 : 0);
    assert.equal(totals(r).nexttrade_expenses_cents, !includeKtc && includeNexttrade ? 10000 : 0);
    assert.equal(totals(r).operating_result_cents, includeKtc || includeNexttrade ? 30000 : 40000);
    assert(expenses(r).every(row => row.report_contribution_cents === (row.included ? row.cents : 0)));
    if (includeKtc && includeNexttrade) {
      assert.equal(ktcRow(r).source_treatment, 'ktc_preferred');
      assert.equal(ntRows(r)[0].source_treatment, 'already_ktc');
      assert.equal(ntRows(r)[0].original_expense_cents, 10000);
      assert.equal(ntRows(r)[0].ktc_covered_cents, 10000);
      assert.equal(ntRows(r)[0].report_contribution_cents, 0);
    }
  }
});
test('unvalidated KTC preferred expense still counts provisionally and remains user-excludable', () => {
  const stats = { raw_bills: [bill({ validation_status: 'pending' })] };
  const r = run(stats);
  assert.equal(totals(r).operating_expenses_cents, 10000);
  assert.equal(totals(r).unvalidated_expense_cents, 10000);
  assert.equal(totals(r).unvalidated_expense_count, 1);
  assert.equal(ktcRow(r).status, 'unvalidated_bill');
  assert.equal(ktcRow(r).unvalidated_bill, true);
  assert.equal(totals(r).provisional, true);
  assert.equal(totals(run(stats, { reportSelections: [doc({ 'bill:bill-1': choice(false) })] })).unvalidated_expense_count, 0);
});
test('KTC item/category exclusions reserve coverage and cannot resurrect through the NT mirror', () => {
  for (const prefs of [doc({ 'bill:bill-1': choice(false) }), doc({}, { rent: choice(false) })]) {
    const r = run({}, { reportSelections: [prefs] });
    assert.equal(ktcRow(r).report_excluded, true);
    assert.equal(totals(r).operating_expenses_cents, 0);
    assert.equal(totals(r).nexttrade_expenses_cents, 0);
    assert(expenses(r).every(row => row.report_contribution_cents === 0));
  }
});
test('an explicit whole NT exclusion is not restored through the preferred KTC mirror', () => {
  const base = run(), key = ntRows(base)[0].selection_item_key;
  for (const prefs of [doc({ [key]: choice(false) }), doc({}, { 'nexttrade:rent': choice(false) })]) {
    const r = run({}, { reportSelections: [prefs] });
    assert.equal(ktcRow(r).linked_report_excluded, true);
    assert.equal(ktcRow(r).source_treatment, 'excluded');
    assert.equal(totals(r).operating_expenses_cents, 0);
    assert.equal(totals(r).nexttrade_expenses_cents, 0);
  }
});
test('switching to NT-only does not bypass a saved exclusion of the exact KTC cost', () => {
  const r = run({}, { includeKtc: false, reportSelections: [doc({ 'bill:bill-1': choice(false) })] });
  assert.equal(totals(r).operating_expenses_cents, 0);
  assert.equal(totals(r).nexttrade_expenses_cents, 0);
  assert.equal(ntRows(r)[0].source_treatment, 'excluded');
  assert.equal(ntRows(r)[0].report_contribution_cents, 0);
});
test('native source exclusion is not bypassed through a linked source', () => {
  const ktcExcluded = run({ raw_bills: [bill({ ktc_pnl_excluded: true })] });
  assert.equal(totals(ktcExcluded).operating_expenses_cents, 0);
  assert.equal(totals(ktcExcluded).nexttrade_expenses_cents, 0);
  const ntExcluded = run({ nexttrade_expense_sources: [nt({ ktc_pnl_excluded: true })] });
  assert.equal(totals(ntExcluded).operating_expenses_cents, 0);
  assert.equal(totals(ntExcluded).nexttrade_expenses_cents, 0);
});
test('whole NT source transaction with explicit KTC linkage permits only verified incremental remainder', () => {
  const stats = { raw_bills: [bill({ total_amount: 60, nextrade_transaction_id: 'nt-transaction' })] };
  const r = run(stats);
  assert.equal(totals(r).operating_expenses_cents, 6000);
  assert.equal(totals(r).nexttrade_expenses_cents, 4000);
  assert.equal(ntRows(r)[0].source_treatment, 'incremental_nexttrade');
  assert.equal(ntRows(r)[0].ktc_covered_cents, 6000);
  assert.equal(ntRows(r)[0].incremental_nexttrade_cents, 4000);
  assert.equal(totals(r).operating_result_cents, 30000);
  const excluded = run(stats, { reportSelections: [doc({ 'bill:bill-1': choice(false) })] });
  assert.equal(totals(excluded).operating_expenses_cents, 0);
  assert.equal(totals(excluded).nexttrade_expenses_cents, 4000);
});
test('bill identity alone or a partial NT source does not prove an incremental amount', () => {
  for (const stats of [{ raw_bills: [bill({ total_amount: 60 })] },
    { raw_bills: [bill({ total_amount: 60, nextrade_transaction_id: 'nt-transaction' })], nexttrade_expense_sources: [nt({ included_cents: 8000 })] }]) {
    const r = run(stats);
    assert.equal(totals(r).operating_expenses_cents, 6000);
    assert.equal(totals(r).nexttrade_expenses_cents, null);
    assert.equal(ntRows(r)[0].source_treatment, 'review');
    assert.equal(ntRows(r)[0].report_contribution_cents, 0);
    assert.match(ntRows(r)[0].reason, /requires review/);
  }
});
test('shared NT splits fully covered by the KTC bill add zero; oversized or partly excluded splits need review', () => {
  const parts = [nt({ id: 'part-a', split_category: 'rent', cents: 6000, included_cents: 6000 }),
    nt({ id: 'part-b', split_category: 'utilities', category: 'utilities', cents: 4000, included_cents: 4000 })];
  const stats = { nexttrade_expense_sources: parts };
  const r = run(stats);
  assert.equal(totals(r).operating_expenses_cents, 10000);
  assert.equal(totals(r).nexttrade_expenses_cents, 0);
  assert(ntRows(r).every(row => row.source_treatment === 'already_ktc' && row.report_contribution_cents === 0));
  const partial = run(stats, { reportSelections: [doc({ [ntRows(r)[0].selection_item_key]: choice(false) })] });
  assert.equal(ktcRow(partial).source_treatment, 'review');
  assert.equal(totals(partial).operating_expenses_cents, null);
  const oversize = run({ nexttrade_expense_sources: [parts[0], { ...parts[1], cents: 9000, included_cents: 9000 }] });
  assert.equal(totals(oversize).nexttrade_expenses_cents, null);
  assert(ntRows(oversize).every(row => row.report_contribution_cents === 0));
});
test('multiple KTC bills claiming one source are not treated as verified disjoint portions', () => {
  const r = run({ raw_bills: [bill({ source_transaction_id: 'nt-transaction' }), bill({ id: 'bill-2', source_transaction_id: 'nt-transaction' })] });
  assert(expenses(r).every(row => row.source_treatment === 'review' && row.report_contribution_cents === 0));
  assert.equal(totals(r).operating_expenses_cents, null);
  assert.equal(totals(r).nexttrade_expenses_cents, null);
});
test('names and equal amounts never match unrelated expense sources', () => {
  const r = run({ nexttrade_expense_sources: [nt({ bill_id: null, source_transaction_id: 'different-source' })] });
  assert.equal(totals(r).operating_expenses_cents, 10000);
  assert.equal(totals(r).nexttrade_expenses_cents, 10000);
  assert.equal(ntRows(r)[0].source_treatment, 'nexttrade_source');
});
test('missing or ineligible linked KTC coverage stays review, not an automatic NT substitute', () => {
  for (const raw_bills of [[], [bill({ currency: 'CAD' })]]) {
    const r = run({ raw_bills });
    assert.equal(totals(r).nexttrade_expenses_cents, null);
    assert.equal(ntRows(r)[0].report_contribution_cents, 0);
    assert.equal(ntRows(r)[0].source_treatment, 'review');
    assert.equal(totals(run({ raw_bills }, { includeKtc: false })).nexttrade_expenses_cents, 10000);
  }
  const raw_bills = [bill({ disputed: true })];
  for (const includeKtc of [true, false]) {
    const disputed = run({ raw_bills }, { includeKtc });
    assert.equal(totals(disputed).nexttrade_expenses_cents, 0);
    assert.equal(ntRows(disputed)[0].status, 'disputed_bill');
    assert.equal(ntRows(disputed)[0].report_contribution_cents, 0);
  }
});
test('exact order-cost evidence protects both sources from a second deduction', () => {
  const r = run({}, {}, { cells: [cell({ cost_evidence: { base_cost: {
    allocation_kind: 'release_purchase', bills: [{ bill_id: 'bill-1' }] } } })] });
  assert.equal(totals(r).shipment_cost_cents, 10000);
  assert.equal(totals(r).operating_expenses_cents, 0);
  assert.equal(totals(r).nexttrade_expenses_cents, 0);
  assert(expenses(r).every(row => row.source_treatment === 'already_order_cost' && row.report_contribution_cents === 0));
});
test('cross-month NT product consumption retains only the verified NT remainder when KTC supplier is not operating overhead', () => {
  const stats = { raw_bills: [bill({ release_number: '1002-test', category: 'supplier', bill_type: 'supplier' })],
    nexttrade_expense_sources: [nt({ category: 'professional_fees' })] };
  const costs = [{ invoice_id: 'july-sale', invoice_number: 'NT-JULY', invoice_date: '2026-07-10', line_index: 0,
    currency: 'USD', eligible: true, cost_cents: 4000, reason: null, allocations: [
      { id: 'portion', bill_id: 'bill-1', bill_line_id: 'product-line', allocated_cents: 4000 }],
    cost_evidence: { estimate: false, bills: [] } }];
  const r = run(stats, { to: '2026-06-30', includeNexttradeSales: true }, { nexttrade_product_costs: costs });
  assert.equal(ktcRow(r).included, false);
  assert.equal(ntRows(r)[0].nexttrade_product_cost_consumed_cents, 4000);
  assert.equal(ntRows(r)[0].report_contribution_cents, 6000);
  assert.equal(totals(r).nexttrade_expenses_cents, 6000);
  assert.equal(totals(r).nexttrade_product_cost_cents, 0);
  const excluded = run(stats, { to: '2026-06-30', includeNexttradeSales: true },
    { nexttrade_product_costs: [{ ...costs[0], eligible: false }] });
  assert.equal(totals(excluded).nexttrade_expenses_cents, 10000);
});
test('profitability source preference/exclusions do not change actual cash or reimbursement elimination', () => {
  const stats = { raw_bank_transactions: [{ id: 'reimburse', date: '2026-06-10', posted_date: '2026-06-10',
    amount_abs: 100, direction: 'out', iso_currency: 'USD', classification: 'rent' }],
  paid_comparison: { rows_visible: true, managed_sales_receipts: { rows: [] }, managed_sales_remittances: { rows: [] }, nextrade_charges: { rows: [] },
    nextrade_reimbursements: { rows: [{ id: 'reimbursement-link', bill_id: 'bill-1', bank_id: 'reimburse', cents: 10000 }] } } };
  const baseline = run(stats), excluded = run(stats, { reportSelections: [doc({ 'bill:bill-1': choice(false) })] });
  assert.deepEqual(excluded.cash, baseline.cash);
  assert.equal(baseline.cash.totals.bank_payments_cents, 10000);
  assert.equal(baseline.cash.totals.nexttrade_payments_cents, 10000);
  assert.equal(baseline.cash.totals.internal_reimbursement_eliminated_cents, 10000);
  const withoutKtcProjection = run({ ...stats, raw_bills: [] });
  assert.deepEqual(withoutKtcProjection.cash, baseline.cash);
});
test('missing NT COGS remains unknown; KTC expenses cannot substitute for product costs', () => {
  const invoice = { id: 'sale-nt', source_key: 'nt-sale', company_id: 'NEXTRADE_BOOKS',
    source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21', invoice_number: 'NT-1', invoice_date: '2026-06-10', currency: 'USD',
    status: 'POSTED', included: true, subtotal: 200, tax: 0, total: 200, line_items: [{ description: 'Ledger product', quantity: null, amount: 200 }] };
  const r = run({ nexttrade_invoice_sources: [invoice] }, { includeNexttradeSales: true });
  assert.equal(totals(r).total_sales_cents, 70000);
  assert.equal(totals(r).nexttrade_order_profit_cents, null);
  assert.equal(totals(r).shipment_profit_cents, null);
  assert.equal(totals(r).known_shipment_profit_cents, 40000);
  assert.equal(totals(r).operating_expenses_cents, 10000);
  assert.equal(totals(r).nexttrade_expenses_cents, 0);
});
test('source decisions are immutable and month-specific', () => {
  const original = input(), before = structuredClone(original);
  const r = build(original, { from: '2026-06-01', to: '2026-07-31', includeNexttrade: true,
    reportSelections: [doc({ 'bill:bill-1': choice(false) }, {}, { month: '2026-07' })] });
  assert.deepEqual(original, before);
  assert.equal(totals(r).operating_expenses_cents, 10000);
  assert.equal(r.monthly[0].profitability.nexttrade_expenses_cents, 0);
});
console.log(`\n${passed} KTC-priority regressions passed; synthetic read-only fixtures.`);

// Synthetic node-only regression: no browser, network, database, or source-book writes.
const assert = require('node:assert/strict');
require('sucrase/register');
const { buildProfitabilityCashFlow: build } = require('../src/lib/profitability-cash-flow');
const { metricDrilldown, METRIC_COMPONENTS } = require('../src/lib/profitability-cash-drilldown');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('PASS ' + name); };
const bank = (id, value, extra = {}) => ({ id, amount_abs: Math.abs(value), direction: value >= 0 ? 'in' : 'out',
  date: '2026-06-10', posted_date: '2026-06-10', iso_currency: 'USD', classification: 'sales', account_id: 'checking', ...extra });
const choice = (included, revision = 1) => ({ included, revision });
const doc = (items = {}, categories = {}, extra = {}) => ({ basis: 'cash', month: '2026-06', currency: 'USD', revision: 2,
  decisions: { items, categories }, ...extra });
const compare = (extra = {}) => ({ rows_visible: true, nextrade_charges: { rows: [] }, nextrade_reimbursements: { rows: [] },
  managed_sales_receipts: { rows: [] }, managed_sales_remittances: { rows: [] }, ...extra });
const data = (stats = {}) => ({ profitability: { cells: [], reviewed_costs_only: true }, periods: [{ from: '2026-06-01', to: '2026-07-31',
  stats: { raw_bank_transactions: [], raw_bills: [], bill_payment_links: [], nexttrade_expense_sources: [], paid_comparison: compare(), ...stats } }] });
const run = (stats, preferences = [], options = {}) => build(data(stats), { from: '2026-06-01', to: '2026-07-31', reportSelections: preferences, ...options });
const income = r => r.cash.incomeSelectionRows;
const facts = r => ({ rows: r.cash.rows, groups: r.cash.groups, bank_receipts: r.cash.totals.bank_receipts_cents,
  bank_payments: r.cash.totals.bank_payments_cents, bank_net: r.cash.totals.bank_net_cents,
  nt_receipts: r.cash.totals.nexttrade_receipts_cents });
const adjust = r => r.cash.totals.income_excluded_cents;
const net = r => r.cash.totals.management_net_cents;

test('deposit exclusion changes management net only; income is not accrued invoice sales', () => {
  const stats = { raw_bank_transactions: [bank('sale', 100), bank('cost', -20, { classification: 'rent' })] };
  const before = run(stats), after = run(stats, [doc({ 'income:bank:sale': choice(false) })]);
  assert.equal(net(before), 8000); assert.equal(net(after), -2000); assert.equal(adjust(after), 10000);
  assert.equal(after.cash.totals.known_income_excluded_cents, 10000);
  assert.deepEqual(facts(after), facts(before));
  assert.deepEqual(after.profitability, before.profitability);
  assert.equal(income(after)[0].selection_item_key, 'income:bank:sale');
  assert.equal(income(after)[0].selection_category_key, 'income:sales');
  assert.equal(income(after)[0].management_income_cents, 10000);
  const detail = metricDrilldown(after, 'cash', 'income_excluded_cents', '2026-06');
  assert.equal(detail.subtotal, 10000); assert.equal(detail.matches, true);
  assert.deepEqual(detail.rows.map(row => row.id), ['income:bank:sale']);
  assert.deepEqual(METRIC_COMPONENTS.management_net_cents.filter(([key]) => key === 'income_excluded_cents'), [['income_excluded_cents', -1]]);
});
test('newer item restores an income after category exclusion; expense category choices are separate', () => {
  const stats = { raw_bank_transactions: [bank('a', 100), bank('b', 50)] };
  const r = run(stats, [doc({ 'income:bank:b': choice(true, 2) }, { 'income:sales': choice(false) })]);
  assert.equal(adjust(r), 10000); assert.equal(net(r), 5000);
  assert.equal(adjust(run(stats, [doc({}, { sales: choice(false) })])), 0);
});
test('positive splits and remainder replace the income parent without duplicate selection', () => {
  const stats = { raw_bank_transactions: [bank('parent', 100)], bank_splits: [
    { id: 'a', bank_transaction_id: 'parent', split_amount: 60, category: 'sales' },
    { id: 'b', bank_transaction_id: 'parent', split_amount: 20, category: 'interest_income' }] };
  const r = run(stats, [doc({ 'income:split:a': choice(false), 'income:split:parent:remainder': choice(false) })]);
  assert.equal(income(r).length, 3);
  assert(!income(r).some(row => row.id === 'income:bank:parent'));
  assert(income(r).every(row => row.parent_id === 'bank:parent' && row.account_id === 'checking'));
  assert.equal(adjust(r), 8000); assert.equal(net(r), 2000);
  assert.equal(r.cash.totals.bank_receipts_cents, 10000);
});
test('invalid splits fall back to the bank parent and do not honor child exclusions', () => {
  const r = run({ raw_bank_transactions: [bank('parent', 100)], bank_splits: [
    { id: 'bad', bank_transaction_id: 'parent', split_amount: 120, category: 'sales' }] }, [doc({ 'income:split:bad': choice(false) })]);
  assert.deepEqual(income(r).map(row => row.id), ['income:bank:parent']);
  assert.equal(adjust(r), 0); assert.equal(net(r), 10000);
});
test('expense refunds remain exclusively in expense selections, including mixed receipt splits', () => {
  const stats = { raw_bank_transactions: [bank('refund', 30, { classification: 'rent' }), bank('mixed', 100)],
    bank_splits: [{ id: 'refund-part', bank_transaction_id: 'mixed', split_amount: 40, category: 'rent' },
      { id: 'sale-part', bank_transaction_id: 'mixed', split_amount: 60, category: 'sales' }] };
  const r = run(stats, [doc({ 'income:bank:refund': choice(false), 'income:split:refund-part': choice(false),
    'split:refund-part': choice(false), 'income:split:sale-part': choice(false) })]);
  assert.deepEqual(income(r).map(row => row.id), ['income:split:sale-part']);
  assert.equal(adjust(r), 6000);
  assert.equal(r.cash.totals.ktc_expense_excluded_cents, -4000);
  assert.equal(net(r), 3000);
});
test('transfers, funding returns and principal cannot be turned into selected income', () => {
  const stats = { raw_bank_transactions: [bank('transfer-in', 100, { transfer_group_id: 't' }),
    bank('transfer-out', -100, { transfer_group_id: 't' }), bank('loan', 50, { classification: 'loan_principal' }),
    bank('return', 20, { classification: 'funding_returned' })] };
  const r = run(stats, [doc({}, { 'income:sales': choice(false), 'income:loan_principal': choice(false), 'income:funding_returned': choice(false) })]);
  assert(income(r).every(row => !row.selection_eligible && !row.report_excluded));
  assert.equal(adjust(r), 0); assert.equal(net(r), 7000);
});
test('legitimate income, other income and unclassified incoming cash remain selectable', () => {
  const stats = { expense_categories: [{ key: 'interest_income', kind: 'other_income' }, { key: 'sales', kind: 'income' }],
    raw_bank_transactions: [bank('interest', 10, { classification: 'interest_income' }), bank('sale', 20),
      bank('unknown', 30, { classification: 'uncategorized' })] };
  const r = run(stats, [doc({}, { 'income:interest_income': choice(false), 'income:sales': choice(false), 'income:uncategorized': choice(false) })]);
  assert(income(r).every(row => row.selection_eligible));
  assert.equal(adjust(r), 6000); assert.equal(net(r), 0);
});
test('Other Income stays on the income side even when its saved category type is Expense', () => {
  const stats = { expense_categories: [{ key: 'other_income', label: 'Other Income', kind: 'expense' }],
    raw_bank_transactions: [bank('misc', 75, { classification: 'Other Income' })] };
  const r = run(stats, [doc({}, { other_income: choice(false) })]);
  assert.equal(net(r), 7500, 'An expense preference does not remove income');
  assert.equal(income(r)[0].category, 'income:other_income');
  assert.equal(income(r)[0].management_income_cents, 7500);
  assert.equal(r.cash.expenseSelectionRows.length, 0);
  assert.equal(r.profitability.expenseSelectionRows.length, 0);
});
test('pending, duplicate, unposted and card receipts cannot activate income decisions', () => {
  const stats = { raw_bank_transactions: [bank('pending', 10, { pending: true }), bank('duplicate', 20, { review_status: 'duplicate' }),
    bank('unposted', 30, { posted_date: null }), bank('card', 40, { is_credit_card: true })] };
  const r = run(stats, [doc({}, { 'income:sales': choice(false) })]);
  assert(income(r).every(row => !row.selection_eligible && !row.report_excluded));
  assert(!income(r).some(row => row.id === 'income:bank:card'));
  assert.equal(adjust(r), 0); assert.equal(net(r), null);
});
test('income choices isolate month, currency, basis and include-off scope', () => {
  const stats = { raw_bank_transactions: [bank('june', 100), bank('july', 50, { date: '2026-07-01', posted_date: '2026-07-01' }),
    bank('cad', 70, { iso_currency: 'CAD' })] };
  const preferences = [doc({}, { 'income:sales': choice(false) })];
  const r = run(stats, preferences);
  assert.equal(adjust(r), 10000); assert.deepEqual(r.monthly.map(m => m.cash.income_excluded_cents), [10000, 0]);
  assert.equal(net(r), 5000);
  assert.equal(adjust(run(stats, preferences, { currency: 'CAD' })), 0);
  assert.equal(adjust(run(stats, [doc({}, { 'income:sales': choice(false) }, { basis: 'profitability' })])), 0);
  const off = run(stats, preferences, { includeKtc: false });
  assert.equal(adjust(off), 0); assert.equal(net(off), 0);
  assert.equal(off.cash.totals.bank_receipts_cents, 15000);
});
const remittanceStats = (extra = {}) => ({ raw_bank_transactions: [bank('remit', 120)],
  paid_comparison: compare({ managed_sales_receipts: { rows: [{ id: 'nt-sale', cents: 10000, date: '2026-06-05', posted_date: '2026-06-05', currency: 'USD' }] },
    managed_sales_remittances: { rows: [{ id: 'remit', cents: 10000 }] } }), ...extra });
test('internal remittance is removed before income exclusions, never subtracted twice', () => {
  const stats = remittanceStats(), options = { includeNexttradeSales: true };
  const base = run(stats, [], options);
  assert.equal(net(base), 12000);
  const ktc = run(stats, [doc({ 'income:bank:remit': choice(false) })], options);
  assert.equal(adjust(ktc), 2000); assert.equal(net(ktc), 10000);
  const nt = run(stats, [doc({ 'nexttrade:income:nexttrade-receipt:nt-sale': choice(false) })], options);
  assert.equal(adjust(nt), 10000); assert.equal(net(nt), 2000);
  assert.equal(nt.cash.totals.internal_remittance_eliminated_cents, 10000);
  const both = run(stats, [doc({ 'income:bank:remit': choice(false), 'nexttrade:income:nexttrade-receipt:nt-sale': choice(false) })], options);
  assert.equal(net(both), 0); assert.deepEqual(facts(both), facts(base));
});
test('NT and KTC include toggles recalculate net exclusion amounts without changing bank facts', () => {
  const stats = remittanceStats(), prefs = [doc({ 'income:bank:remit': choice(false), 'nexttrade:income:nexttrade-receipt:nt-sale': choice(false) })];
  const ktcOnly = run(stats, prefs);
  assert.equal(adjust(ktcOnly), 12000); assert.equal(net(ktcOnly), 0);
  const ntOnly = run(stats, prefs, { includeKtc: false, includeNexttradeSales: true });
  assert.equal(adjust(ntOnly), 10000); assert.equal(net(ntOnly), 0);
  const off = run(stats, prefs, { includeKtc: false });
  assert.equal(adjust(off), 0); assert.equal(net(off), 0);
});
test('partially eliminated split receipts disable ambiguous child exclusions; fully eliminated children net zero', () => {
  const splits = [{ id: 'a', bank_transaction_id: 'remit', split_amount: 60, category: 'sales' },
    { id: 'b', bank_transaction_id: 'remit', split_amount: 60, category: 'sales' }];
  const r = run(remittanceStats({ bank_splits: splits }), [doc({}, { 'income:sales': choice(false) })], { includeNexttradeSales: true });
  const ktcRows = income(r).filter(row => row.company === 'KTC');
  assert(ktcRows.every(row => !row.selection_eligible && row.management_income_cents === null));
  assert.equal(adjust(r), 0); assert.equal(net(r), 12000);
  const fullStats = remittanceStats({ bank_splits: splits });
  fullStats.paid_comparison.managed_sales_remittances.rows[0].cents = 12000;
  const full = run(fullStats, [doc({}, { 'income:sales': choice(false) })], { includeNexttradeSales: true });
  assert(income(full).filter(row => row.company === 'KTC').every(row => row.management_income_cents === 0));
  assert.equal(adjust(full), 0); assert.equal(net(full), 10000);
});
test('income decisions leave the source input and accrual classification untouched', () => {
  const input = data({ raw_bank_transactions: [bank('a', 100)] }), snapshot = structuredClone(input);
  build(input, { from: '2026-06-01', to: '2026-07-31', reportSelections: [doc({}, { 'income:sales': choice(false) })] });
  assert.deepEqual(input, snapshot);
});
console.log(`\n${passed} cash-income selection tests passed. No production writes.`);

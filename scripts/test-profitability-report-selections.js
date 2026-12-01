// Synthetic report-only fixtures. No network, credentials or source writes.
const assert = require('node:assert/strict');
require('sucrase/register');
const { buildProfitabilityCashFlow: build } = require('../src/lib/profitability-cash-flow');
const { metricDrilldown } = require('../src/lib/profitability-cash-drilldown');
const { indexReportSelections, resolveReportSelection, reportSelectionMetadata } = require('../src/lib/profitability-report-selections');
let passed = 0;
function test(name, run) { run(); passed++; console.log('PASS ' + name); }
const choice = (included, revision = 1) => ({ included, revision });
const doc = (basis, categories = {}, items = {}, extra = {}) => ({ basis, month: '2026-11', currency: 'USD', revision: 1, decisions: { categories, items }, ...extra });
const bank = (id, amount, extra = {}) => ({ id, amount_abs: Math.abs(amount), direction: amount < 0 ? 'out' : 'in', date: '2026-11-10', posted_date: '2026-11-10', iso_currency: 'USD', account_id: 'bank-1', classification: 'rent', ...extra });
const bill = (id, extra = {}) => ({ id, total_amount: 100, currency: 'USD', category: 'rent', bill_date: '2026-11-01', record_status: 'active', validation_status: 'validated', ...extra });
const comparison = extra => ({ rows_visible: true, nextrade_charges: { rows: [] }, nextrade_reimbursements: { rows: [] }, managed_sales_receipts: { rows: [] }, managed_sales_remittances: { rows: [] }, ...extra });
const input = stats => ({ profitability: { reviewed_costs_only: true, cells: [] }, periods: [{ from: '2026-11-01', to: '2026-12-31', stats: { ok: true, rows_visible: true, raw_bank_transactions: [], raw_bills: [], bill_payment_links: [], paid_comparison: comparison(), ...stats } }] });
const report = (stats = {}, reportSelections = [], options = {}) => build(input(stats), { from: '2026-11-01', to: '2026-12-31', currency: 'USD', reportSelections, ...options });
const rows = (r, basis = 'profitability') => r[basis].expenseSelectionRows;
const actual = r => Object.fromEntries(Object.entries(r.cash.totals).filter(([key]) => /^(known_)?bank_|^card_activity/.test(key)));
const expense = r => r.profitability.totals.operating_expenses_cents;
const assertDrill = (r, basis, metric) => assert.equal(metricDrilldown(r, basis, metric).matches, true, metric);

test('newer category overrides old item; newer item overrides category; category wins ties', () => {
  const scope = { basis: 'profitability', month: '2026-11', currency: 'USD', category: 'rent', id: 'bill:a' };
  const document = doc('profitability', { rent: choice(false, 2) }, { 'bill:a': choice(true) }, { revision: 3 });
  assert.equal(resolveReportSelection([document], scope).included, false);
  document.decisions.items['bill:a'].revision = 3;
  assert.equal(resolveReportSelection([document], scope).included, true);
  document.decisions.categories.rent.revision = 3;
  assert.equal(resolveReportSelection([document], scope).choice, 'category');
  assert.equal(resolveReportSelection([], scope).included, true);
});
test('scope, newest document, malformed decisions and prototype keys are isolated', () => {
  const scope = { basis: 'cash', month: '2026-11', currency: 'USD', category: 'rent', id: 'bank:a' };
  const old = doc('cash', { rent: choice(false) });
  const newer = doc('cash', {}, {}, { revision: 2 });
  assert.equal(resolveReportSelection(indexReportSelections([newer, old]), scope).included, true);
  for (const changed of [{ basis: 'profitability' }, { month: '2026-12' }, { currency: 'CAD' }]) assert.equal(resolveReportSelection([old], { ...scope, ...changed }).included, true);
  for (const malformed of [choice(false, 2), choice('false'), choice(false, -1)]) assert.equal(resolveReportSelection([doc('cash', { rent: malformed })], scope).included, true);
  const inherited = Object.create({ rent: choice(false) });
  assert.equal(resolveReportSelection([doc('cash', inherited)], scope).included, true);
  assert.equal(reportSelectionMetadata({ ...scope, company: 'NextTrade', selection_eligible: true }, 'cash', [old]).selection_eligible, false);
});
test('canonical expense kinds recognize travel, marketing, meals and labels, not shipment costs', () => {
  const categories = ['travel', 'marketing', 'meals'].map(key => ({ key, label: key.toUpperCase(), kind: key === 'marketing' ? 'other_expense' : 'expense' }));
  const r = report({ expense_categories: [...categories, { key: 'custom_cogs', kind: 'cogs' }], raw_bills: [
    ...categories.map(c => bill(c.key, { category: c.label })), bill('cogs', { category: 'custom_cogs' }), bill('shipment', { category: 'travel', release_number: '123' })] });
  assert.equal(expense(r), 30000);
  assert.equal(rows(r).find(r => r.id === 'bill:travel').category, 'travel');
  assert.ok(rows(r).filter(r => ['bill:cogs', 'bill:shipment'].includes(r.id)).every(r => !r.selection_eligible && !r.included));
});
test('profit category choices span accounts; later item restores one row without touching actual cash', () => {
  const stats = { raw_bank_transactions: [bank('a', -100), bank('b', -50, { account_id: 'bank-2' }), bank('dec', -20, { date: '2026-12-01', posted_date: '2026-12-01' })] };
  const prefs = [doc('profitability', { rent: choice(false) }, { 'bank-expense:b': choice(true, 2) }, { revision: 2 })];
  const baseline = report(stats), r = report(stats, prefs);
  assert.equal(expense(r), 7000);
  assert.deepEqual(actual(r), actual(baseline));
  assert.equal(rows(r).find(r => r.id === 'bank-expense:a').selection_choice, 'category');
  assert.equal(rows(r).find(r => r.id === 'bank-expense:b').selection_choice, 'item');
  assertDrill(r, 'profitability', 'operating_expenses_cents');
  assert.equal(r.monthly[0].profitability.operating_expenses_cents, 5000);
});
test('reviewable exclusions remove unknown blockers and preserve original reasons; include cannot validate', () => {
  for (const extra of [{ validation_status: 'pending' }, { disputed: true }, { total_amount: null }, { category: 'unmapped' }]) {
    const stats = { raw_bills: [bill('a', extra)] };
    const base = report(stats), r = report(stats, [doc('profitability', {}, { 'bill:a': choice(false) })]);
    assert.equal(expense(base), null);
    assert.equal(expense(r), 0);
    assert.ok(rows(r)[0].reason.includes(rows(base)[0].source_reason));
    assert.equal(rows(r)[0].report_selected, false);
    assert.equal(rows(report(stats, [doc('profitability', {}, { 'bill:a': choice(true) })]))[0].included, false);
  }
});
test('inactive, bridge, foreign currency and shipment bills cannot be forced into expenses', () => {
  const stats = { nexttrade_bill_ids: ['bridge'], raw_bills: [bill('inactive', { record_status: 'deleted' }), bill('bridge'), bill('foreign', { currency: 'CAD' }), bill('shipment', { release_number: '123' })] };
  const r = report(stats, [doc('profitability', { rent: choice(true) })]);
  assert.ok(rows(r).every(r => !r.selection_eligible && !r.included));
  assert.equal(expense(r), 0);
});
test('positive bank and card expense refunds credit expense, never sales or extra bank cash', () => {
  const stats = { expense_categories: [{ key: 'travel', kind: 'expense' }], raw_bank_transactions: [bank('purchase', -100, { classification: 'travel' }), bank('refund', 20, { classification: 'travel' }), bank('card-refund', 10, { classification: 'travel', is_credit_card: true }), bank('receipt', 30, { classification: 'travel', matched_invoice_id: 'invoice' })] };
  const r = report(stats);
  assert.equal(expense(r), 7000);
  assert.equal(r.cash.totals.bank_net_cents, -5000);
  assert.equal(r.cash.totals.card_activity_cents, 1000);
  assert.equal(rows(r).find(r => r.id === 'bank-expense:refund').cents, -2000);
  assert.ok(!rows(r).some(r => r.id === 'bank-expense:receipt'));
  assert.equal(r.profitability.totals.revenue_cents, 0);
});
test('direct bill links lacking payment allocation stay unknown instead of double expensing', () => {
  for (const amount of [-100, 100]) {
    const stats = { raw_bills: [bill('a', amount > 0 ? { bill_type: 'credit' } : {})], raw_bank_transactions: [bank('payment', amount, { linked_type: 'vendor_bill', linked_id: 'a' })] };
    const r = report(stats);
    assert.equal(expense(r), null);
    assert.equal(r.profitability.totals.known_operating_expenses_cents, amount > 0 ? -10000 : 10000);
    assert.match(rows(r).find(r => r.sourceType === 'bank_expense').reason, /allocation evidence missing/);
    const linked = report({ ...stats, bill_payment_links: [{ bill_id: 'a', bank_transaction_id: 'payment', amount: 100 }] });
    assert.equal(expense(linked), amount > 0 ? -10000 : 10000);
    assert.ok(!rows(linked).some(r => r.sourceType === 'bank_expense'));
  }
});
test('partial refund links credit only remainder; missing link source stays unknown', () => {
  const stats = { raw_bills: [bill('credit', { total_amount: 20, bill_type: 'credit' })], raw_bank_transactions: [bank('refund', 30, { linked_type: 'vendor_bill', linked_id: 'credit' })], bill_payment_links: [{ bank_transaction_id: 'refund', bill_id: 'credit', amount: 20 }] };
  const r = report(stats);
  assert.equal(expense(r), -3000);
  assert.equal(rows(r).find(r => r.sourceType === 'bank_expense').cents, -1000);
  assert.equal(expense(report({ ...stats, bill_payment_links: undefined })), null);
});
test('cash exclusions change management net only; card choices are disabled and clearly described', () => {
  const stats = { raw_bank_transactions: [bank('a', -100), bank('refund', 20), bank('card', -50, { is_credit_card: true })] };
  const base = report(stats), r = report(stats, [doc('cash', { rent: choice(false) })]);
  assert.deepEqual(actual(r), actual(base));
  assert.equal(r.cash.totals.ktc_expense_excluded_cents, 8000);
  assert.equal(r.cash.totals.ktc_management_expenses_cents, 0);
  assert.equal(r.cash.totals.management_net_cents, 0);
  assert.equal(expense(r), expense(base));
  const card = rows(r, 'cash').find(r => r.id === 'bank:card');
  assert.equal(card.selection_eligible, false);
  assert.equal(card.report_excluded, false);
  assert.equal(card.management_expense_cents, 0);
  assert.match(card.selection_reason, /Card activity only/);
  assert.equal(rows(r).find(r => r.id === 'bank-expense:card').selection_eligible, true);
  for (const metric of ['ktc_management_expenses_cents', 'ktc_expense_excluded_cents']) assertDrill(r, 'cash', metric);
});
test('split expense choices substitute parent once and carry account metadata', () => {
  const stats = { raw_bank_transactions: [bank('parent', -100, { account_label: 'Checking' })], bank_splits: [{ id: 'a', bank_transaction_id: 'parent', split_amount: 60, category: 'rent' }, { id: 'b', bank_transaction_id: 'parent', split_amount: 20, category: 'software' }] };
  const r = report(stats, [doc('cash', { rent: choice(false) })]);
  assert.equal(rows(r, 'cash').length, 3);
  assert.ok(rows(r, 'cash').every(r => r.account_label === 'Checking' && r.parent_id === 'bank:parent'));
  assert.equal(r.cash.totals.bank_payments_cents, 10000);
  assert.equal(r.cash.totals.ktc_management_expenses_cents, 4000);
  assert.equal(r.cash.totals.management_net_cents, -4000);
  assertDrill(r, 'cash', 'ktc_management_expenses_cents');
  const invalid = report({ ...stats, bank_splits: [{ ...stats.bank_splits[0], split_amount: 120 }] });
  assert.deepEqual(rows(invalid, 'cash').map(r => r.id), ['bank:parent']);
});
test('wire allocations, fees and remainder count once; returned funding is not editable expense', () => {
  const transfer = { id: 'wire', lifetime_rows: [{ payment_id: 'p', bill_id: 'b', portion: 60, source_bill: { category: 'rent' } }], lifetime_fee_rows: [{ id: 'fee', amount: 10 }], lifetime_refund_rows: [{ id: 'returned', amount: 10, incoming_line: 'return' }] };
  const stats = { raw_bank_transactions: [bank('wire', -100, { classification: 'vendor_payment' }), bank('return', 10, { classification: 'funding_returned' })], spending: { party_funds: [{ party: 'RTM', transfers: [transfer] }] } };
  const base = report(stats), r = report(stats, [doc('cash', {}, { 'wire:allocation:p': choice(false) })]);
  assert.deepEqual(actual(r), actual(base));
  assert.equal(r.cash.totals.ktc_management_expenses_cents, 3000);
  assert.equal(r.cash.totals.management_net_cents, -3000);
  assert.equal(rows(r, 'cash').find(r => r.sourceType === 'wire_refund_explanation').selection_eligible, false);
  assertDrill(r, 'cash', 'ktc_expense_excluded_cents');
  delete transfer.lifetime_rows[0].payment_id;
  assert.equal(rows(report(stats), 'cash').find(r => r.sourceType === 'wire_allocation').selection_eligible, false);
});
test('reimbursement elimination is not added back a second time by cash exclusion', () => {
  const stats = { raw_bank_transactions: [bank('reimburse', -100)], nexttrade_expense_sources: [{ id: 'nt', date: '2026-11-10', posted_date: '2026-11-10', cents: 6000, iso_currency: 'USD', direction: 'out', category: 'office', kind: 'expense', bill_id: 'mirror' }], paid_comparison: comparison({ nextrade_reimbursements: { rows: [{ id: 'allocation', bank_id: 'reimburse', bill_id: 'mirror', cents: 6000 }] } }) };
  const prefs = [doc('cash', { rent: choice(false) })];
  const r = report(stats, prefs, { includeNexttrade: true });
  assert.equal(r.cash.totals.ktc_expense_excluded_cents, 4000);
  assert.equal(r.cash.totals.management_net_cents, -6000);
  const off = report(stats, prefs, { includeNexttrade: false });
  assert.equal(off.cash.totals.ktc_expense_excluded_cents, 10000);
  assert.equal(off.cash.totals.management_net_cents, 0);
  const splitStats = { ...stats, bank_splits: [{ id: 'split', bank_transaction_id: 'reimburse', split_amount: 100, category: 'rent', linked_type: 'vendor_bill', linked_id: 'mirror' }] };
  const split = report(splitStats, prefs, { includeNexttrade: true });
  assert.equal(split.cash.totals.management_net_cents, -6000);
  delete splitStats.bank_splits[0].linked_id;
  const unknown = report(splitStats, prefs, { includeNexttrade: true });
  assert.equal(rows(unknown, 'cash')[0].selection_eligible, false);
  assert.equal(unknown.cash.totals.ktc_management_expenses_cents, null);
  assert.equal(unknown.cash.totals.management_net_cents, -10000);
});
test('choices cannot alter bank facts, input objects or KTC-off management totals', () => {
  const stats = { raw_bank_transactions: [bank('a', -100), bank('transfer', -50, { transfer_group_id: 'x' }), bank('pending', -10, { pending: true })] };
  const prefs = [doc('cash', { rent: choice(false) }), doc('profitability', { rent: choice(false) })];
  const source = input(stats), snapshot = JSON.stringify(source);
  build(source, { from: '2026-11-01', to: '2026-12-31', reportSelections: prefs });
  assert.equal(JSON.stringify(source), snapshot);
  const r = report(stats, prefs, { includeKtc: false });
  assert.equal(r.cash.totals.management_net_cents, 0);
  assert.equal(r.cash.totals.ktc_expense_excluded_cents, 0);
  assert.equal(r.cash.totals.bank_net_cents, -15000);
  assert.ok(rows(r, 'cash').filter(r => ['bank:transfer', 'bank:pending'].includes(r.id)).every(r => !r.selection_eligible));
  assertDrill(r, 'cash', 'ktc_expense_excluded_cents');
});
console.log(`\n${passed} report-selection engine/helper/drilldown tests passed. Synthetic coverage only.`);

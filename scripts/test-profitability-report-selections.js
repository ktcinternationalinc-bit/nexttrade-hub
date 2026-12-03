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
  const nt = reportSelectionMetadata({ ...scope, company: 'NextTrade', selection_eligible: true }, 'cash', [old]);
  assert.equal(nt.selection_eligible, true);
  assert.equal(nt.report_selected, true, 'KTC category decisions cannot exclude Nextrade');
  assert.equal(nt.selection_category_key, 'nexttrade:rent');
});
test('canonical expense kinds recognize travel, marketing, meals and labels while shipment costs stay out by default', () => {
  const categories = ['travel', 'marketing', 'meals'].map(key => ({ key, label: key.toUpperCase(), kind: key === 'marketing' ? 'other_expense' : 'expense' }));
  const r = report({ expense_categories: [...categories, { key: 'custom_cogs', kind: 'cogs' }], raw_bills: [
    ...categories.map(c => bill(c.key, { category: c.label })), bill('cogs', { category: 'custom_cogs' }), bill('shipment', { category: 'travel', release_number: '123' })] });
  assert.equal(expense(r), 30000);
  assert.equal(rows(r).find(r => r.id === 'bill:travel').category, 'travel');
  assert.equal(rows(r).find(r => r.id === 'bill:cogs').selection_eligible, false);
  assert.equal(rows(r).find(r => r.id === 'bill:shipment').selection_eligible, true);
  assert.ok(rows(r).filter(r => ['bill:cogs', 'bill:shipment'].includes(r.id)).every(r => !r.included));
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
test('reviewable exclusions remove blockers and an include requires a known amount', () => {
  for (const extra of [{ total_amount: null }, { category: 'unmapped' }]) {
    const stats = { raw_bills: [bill('a', extra)] };
    const base = report(stats), r = report(stats, [doc('profitability', {}, { 'bill:a': choice(false) })]);
    assert.equal(expense(base), null);
    assert.equal(expense(r), 0);
    assert.ok(rows(r)[0].reason.includes(rows(base)[0].source_reason));
    assert.equal(rows(r)[0].report_selected, false);
    assert.equal(rows(report(stats, [doc('profitability', {}, { 'bill:a': choice(true) })]))[0].included, extra.category === 'unmapped');
  }
  const disputed = { raw_bills: [bill('a', { disputed: true })] };
  const forcedIn = report(disputed, [doc('profitability', {}, { 'bill:a': choice(true) })]);
  assert.equal(expense(forcedIn), 0);
  assert.equal(rows(forcedIn)[0].status, 'disputed_bill');
  assert.equal(rows(forcedIn)[0].selection_eligible, false);
});

test('pending validation is included provisionally unless the user excludes it', () => {
  const stats = { raw_bills: [bill('a', { validation_status: 'pending' })] };
  assert.equal(expense(report(stats)), 10000);
  const excluded = report(stats, [doc('profitability', {}, { 'bill:a': choice(false) })]);
  assert.equal(expense(excluded), 0);
  const included = report(stats, [doc('profitability', {}, { 'bill:a': choice(true) })]);
  assert.equal(expense(included), 10000);
  assert.equal(rows(included)[0].bill_review_status, 'pending');
  assert.equal(rows(included)[0].unvalidated_bill, true);
});
test('eligible KTC mirror is selectable; inactive, foreign and shipment bills stay out on a category include', () => {
  const stats = { nexttrade_bill_ids: ['bridge'], raw_bills: [bill('inactive', { record_status: 'deleted' }), bill('bridge'), bill('foreign', { currency: 'CAD' }), bill('shipment', { release_number: '123' })] };
  const r = report(stats, [doc('profitability', { rent: choice(true) })]);
  const bridge = rows(r).find(row => row.id === 'bill:bridge');
  assert.equal(bridge.selection_eligible, true);
  assert.equal(bridge.included, true);
  assert.equal(bridge.report_contribution_cents, 10000);
  assert.ok(rows(r).filter(row => row !== bridge).every(row => !row.included));
  assert.ok(rows(r).filter(row => ['bill:inactive', 'bill:foreign'].includes(row.id)).every(row => !row.selection_eligible));
  assert.equal(expense(r), 10000);
  for (const prefs of [doc('profitability', { rent: choice(false) }), doc('profitability', {}, { 'bill:bridge': choice(false) })]) {
    const excluded = report(stats, [prefs]);
    assert.equal(expense(excluded), 0);
    assert.equal(rows(excluded).find(row => row.id === 'bill:bridge').report_contribution_cents, 0);
    assert.deepEqual(actual(excluded), actual(r));
  }
});
test('transaction overrides count one reviewed bill through later category edits and reset to the default', () => {
  const stats = { raw_bills: [
    bill('labor', { category: 'contracted_labor', total_amount: 20 }),
    bill('freight-a', { category: 'freight' }), bill('freight-b', { category: 'freight' }),
    bill('unknown', { category: 'unmapped' }),
  ] };
  const categorized = { contracted_labor: choice(true), freight: choice(true) };
  assert.equal(expense(report(stats, [doc('profitability', categorized)])), null);
  const options = { 'bill:freight-a': choice(true), 'bill:unknown': choice(false) };
  const bulk = { ...categorized, freight: choice(false, 2) };
  const overridden = report(stats, [doc('profitability', bulk, options, { revision: 2 })]);
  assert.equal(expense(overridden), 12000);
  assert.equal(rows(overridden).find(row => row.id === 'bill:freight-a').report_contribution_cents, 10000);
  assert.equal(rows(overridden).find(row => row.id === 'bill:freight-b').report_contribution_cents, 0);
  assertDrill(overridden, 'profitability', 'operating_expenses_cents');
  const reset = report(stats, [doc('profitability', bulk, { ...options, 'default:bill:freight-a': choice(true, 3) }, { revision: 3 })]);
  assert.equal(expense(reset), 2000);
  assert.equal(rows(reset).find(row => row.id === 'bill:freight-a').selection_choice, 'category');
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
test('Nextrade category and individual choices stay separate from KTC, months and basis', () => {
  const nt = (id, cents, extra = {}) => ({ id, source_transaction_id: id, date: '2026-11-04', posted_date: '2026-11-04',
    cents, included_cents: cents, category: 'rent', currency: 'USD', direction: 'out', ...extra });
  const stats = { raw_bank_transactions: [bank('ktc', -100)], nexttrade_expense_sources: [nt('a', 10000), nt('b', 5000), nt('dec', 2000, { date: '2026-12-01', posted_date: '2026-12-01' })] };
  const base = report(stats, [], { includeNexttrade: true });
  for (const basis of ['profitability', 'cash']) {
    const id = rows(base, basis).find(r => r.sourceId === 'b').selection_item_key;
    const prefs = [doc(basis, { 'nexttrade:rent': choice(false) }, { [id]: choice(true, 2) }, { revision: 2 })];
    const r = report(stats, prefs, { includeNexttrade: true });
    const metric = basis === 'cash' ? 'nexttrade_payments_cents' : 'nexttrade_expenses_cents';
    assert.equal(r[basis].totals[metric], 7000);
    assert.equal(r.monthly[0][basis][metric], 5000);
    assert.equal(r.monthly[1][basis][metric], 2000);
    assert.equal(expense(r), 10000, 'KTC expense category remains included');
    assert.deepEqual(actual(r), actual(base), 'Bank facts unchanged');
    assert.equal(rows(r, basis).find(r => r.sourceId === 'a').included, false);
    assert.equal(rows(r, basis).find(r => r.sourceId === 'b').included, true);
    const other = basis === 'cash' ? 'profitability' : 'cash';
    assert.equal(r[other].totals[other === 'cash' ? 'nexttrade_payments_cents' : 'nexttrade_expenses_cents'], 17000);
    assertDrill(r, basis, metric);
  }
  const excluded = report(stats, [doc('profitability', { rent: choice(false) })], { includeNexttrade: true });
  assert.equal(expense(excluded), 0);
  assert.equal(excluded.profitability.totals.nexttrade_expenses_cents, 17000);
  const source = input(stats), before = structuredClone(source);
  build(source, { from: '2026-11-01', to: '2026-12-31', includeNexttrade: true, reportSelections: [doc('cash', { 'nexttrade:rent': choice(false) })] });
  assert.deepEqual(source, before);
});
test('linked order-cost bills and RTM allocations never become second profitability expenses', () => {
  for (const company of ['KTC', 'NextTrade']) {
    const stats = { raw_bank_transactions: [bank('wire', -120, { classification: 'professional_fees', third_party_payer: 'RTM' })],
      raw_bills: company === 'KTC' ? [bill('freight-bill')] : [],
      nexttrade_expense_sources: company === 'NextTrade' ? [{ id: 'nt-cost', source_transaction_id: 'nt-cost', bill_id: 'freight-bill',
        date: '2026-11-01', posted_date: '2026-11-01', cents: 10000, included_cents: 10000, category: 'rent', currency: 'USD', direction: 'out' }] : [],
      spending: { party_funds: [{ party: 'RTM', transfers: [{ id: 'wire', lifetime_rows: [{ id: 'allocation', bill_id: 'freight-bill', bill_number: 'F-1', portion: 100, bill_total: 100,
        source_bill: { category: 'freight', record_status: 'active', validation_status: 'validated' } }], lifetime_fee_rows: [], lifetime_refund_rows: [] }] }] } };
    const source = input(stats);
    source.profitability.cells = [{ invoice_id: 'inv', line_id: 'goods', invoice: 'AMERICA TEST', customer: 'Test customer', release: '1001-TEST',
      invoice_date: '2026-11-01', goods_revenue: 500, transport_revenue: 20, base_cost: 100, commission: 0, inbound_allowance: 0,
      brokerage: 0, bonded: 0, trucking_cost: 0, freight_cost: 100, goods_profit: 400, transport_profit: -80, profit: 320,
      rtm_cost_coverage: { freight_cost: [{ id: 'freight-portion', bill_id: 'freight-bill', currency: 'USD', represented_cents: 10000 }] },
      cost_evidence: { freight_cost: { allocation_kind: 'release_share', bills: [{ bill_id: 'freight-bill' }] } } }];
    const result = build(source, { from: '2026-11-01', to: '2026-11-30', includeNexttrade: true });
    assert.equal(result.profitability.totals.shipment_cost_cents, 20000);
    assert.equal(result.profitability.totals.operating_expenses_cents, 2000, 'Only remaining RTM funding is provisional fee');
    assert.equal(result.profitability.totals.nexttrade_expenses_cents, 0);
    assert.equal(result.profitability.totals.operating_result_cents, 30000);
    const linked = rows(result).find(r => ['vendor_bill', 'nexttrade_expense'].includes(r.sourceType));
    assert.match(linked.reason, /Already included in order costs/);
    assert.equal(linked.selection_eligible, false);
    assert.equal(linked.order_cost_references[0].customer, 'Test customer');
    const explanations = rows(result).filter(r => r.sourceType === 'rtm_payment_explanation');
    assert.match(explanations.find(r => r.bill_id).reason, /proven represented cost portion/);
    assert.equal(explanations.find(r => r.bill_id).cost_overlap_cents, 10000);
    assert.equal(explanations.find(r => r.bill_id).category, 'professional_fees');
    assert.equal(explanations.find(r => r.bill_id).original_category, 'freight');
    assert.equal(rows(result).find(r => r.sourceType === 'rtm_fee_expense').cents, 2000);
    assert(explanations.every(r => !r.included && !r.selection_eligible));
    assert.equal(result.cash.totals.bank_payments_cents, 12000, 'RTM wire still leaves bank once');
    assertDrill(result, 'cash', 'bank_payments_cents');
  }
});
test('later RTM allocations replace provisional fees in the original month, not another expense', () => {
  const transfer = { id: 'wire', lifetime_rows: [], lifetime_fee_rows: [], lifetime_refund_rows: [] };
  const stats = { raw_bank_transactions: [bank('wire', -10000, { classification: 'professional_fees' })],
    spending: { party_funds: [{ party: 'RTM', transfers: [transfer] }] } };
  const before = report(stats);
  assert.equal(before.monthly[0].profitability.operating_expenses_cents, 1000000);
  assert.equal(before.monthly[1].profitability.operating_expenses_cents, 0);
  transfer.lifetime_rows.push({ id: 'allocation', bill_id: 'dec-bill', portion: 8000, bill_total: 8000, allocation_date: '2026-12-05', source_bill: { category: 'rent' } });
  stats.raw_bills = [bill('dec-bill', { total_amount: 8000, bill_date: '2026-12-01' })];
  const after = report(stats);
  assert.equal(after.monthly[0].profitability.operating_expenses_cents, 200000);
  assert.equal(after.monthly[1].profitability.operating_expenses_cents, 800000);
  assert.equal(after.profitability.totals.operating_expenses_cents, 1000000);
  assert.equal(after.cash.totals.bank_payments_cents, 1000000);
  assert.equal(after.cash.totals.management_net_cents, -1000000);
  assert.equal(after.cash.wireGroups[0].provisional_fee_cents, 200000);
  assertDrill(after, 'profitability', 'operating_expenses_cents');
  assertDrill(after, 'cash', 'bank_payments_cents');
  const excluded = report(stats, [doc('profitability', { professional_fees: choice(false) })]);
  assert.equal(excluded.profitability.totals.operating_expenses_cents, 800000);
  const conflict = report({ ...stats, bill_payment_links: [{ bill_id: 'other', bank_transaction_id: 'wire', amount: 9000 }] });
  assert.equal(conflict.profitability.totals.operating_expenses_cents, null, 'Conflicting allocations cannot silently add a duplicate fee');
});
test('missing RTM allocation data is unknown, while an explicitly empty breakdown is a provisional fee', () => {
  const stats = { raw_bank_transactions: [bank('wire', -100, { classification: 'professional_fees', third_party_payer: 'RTM' })], spending: { party_funds: null } };
  const missing = report(stats);
  assert.equal(expense(missing), null);
  assert.equal(missing.cash.totals.bank_payments_cents, 10000);
  assert.equal(rows(missing).find(r => r.sourceType === 'rtm_fee_expense').status, 'allocation_review');
  for (const identity of [{ third_party_payer: 'RTM Capital' }, { name: 'Online Transfer to CHK 9909' }, { name: 'Online Transfer to CHK 0225' }]) {
    assert.equal(expense(report({ ...stats, raw_bank_transactions: [bank('wire', -100, identity)] })), null);
  }
  assert.equal(expense(report(stats, [], { includeKtc: false })), 0);
  stats.spending.party_funds = [{ party: 'RTM', transfers: [{ id: 'wire' }] }];
  assert.equal(expense(report(stats)), null);
  stats.spending.party_funds[0].transfers[0].lifetime_rows = [];
  assert.equal(expense(report(stats)), 10000);
  for (const extra of [{ pending: true }, { iso_currency: 'CAD' }, { is_credit_card: true }, { review_status: 'duplicate' }]) {
    assert.equal(expense(report({ ...stats, raw_bank_transactions: [bank('wire', -100, { third_party_payer: 'RTM', ...extra })] })), 0);
  }
});

test('explicit confirmed cost allocations suppress the same bills and retain remaining estimates once', () => {
  const source = input({ raw_bills: [bill('first', { total_amount: 60 }), bill('second', { total_amount: 40 })] });
  source.profitability.cells = [{ invoice_id: 'inv', line_id: 'goods', invoice: 'AMERICA TEST', customer: 'Test customer',
    invoice_date: '2026-11-01', goods_revenue: 500, transport_revenue: 0, base_cost: 150, commission: 0,
    inbound_allowance: 0, brokerage: 0, bonded: 0, trucking_cost: 0, freight_cost: 0,
    goods_profit: 350, transport_profit: 0, profit: 350,
    cost_coverage: { base_cost: { currency: 'USD', estimate_cents: 15000, allocations: [
      { id: 'a', bill_id: 'first', actual_cents: 6000, covered_estimate_cents: 6000, confirmed: true },
      { id: 'b', bill_id: 'second', actual_cents: 4000, covered_estimate_cents: 4000, confirmed: true },
      { id: 'a', bill_id: 'first', actual_cents: 6000, covered_estimate_cents: 6000, confirmed: true },
    ] } } }];
  const r = build(source, { from: '2026-11-01', to: '2026-11-30' });
  assert.equal(r.profitability.totals.shipment_cost_cents, 15000);
  assert.equal(expense(r), 0);
  for (const b of rows(r).filter(r => r.sourceType === 'vendor_bill')) {
    assert.match(b.reason, /Already included in order costs/);
    assert.equal(b.included, false);
  }
});

test('KTC cash expense breakdowns never include Nextrade amounts or exclusions', () => {
  const stats = { raw_bank_transactions: [bank('ktc', -100)], nexttrade_expense_sources: [{ id: 'nt', source_transaction_id: 'nt',
    date: '2026-11-10', posted_date: '2026-11-10', cents: 6000, included_cents: 6000, category: 'rent', currency: 'USD', direction: 'out' }] };
  for (const prefs of [[], [doc('cash', { rent: choice(false), 'nexttrade:rent': choice(false) })]]) {
    const r = report(stats, prefs, { includeNexttrade: true });
    for (const metric of ['ktc_management_expenses_cents', 'ktc_expense_excluded_cents']) {
      const detail = metricDrilldown(r, 'cash', metric);
      assert.equal(detail.matches, true);
      assert(detail.rows.every(r => r.company === 'KTC'));
      assert(detail.excluded.every(r => r.company === 'KTC'));
    }
  }
});
console.log(`\n${passed} report-selection engine/helper/drilldown tests passed. Synthetic coverage only.`);

// Synthetic money fixtures only; these tests do not certify production coverage.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function main() {
  const selections = 'data:text/javascript;base64,' + Buffer.from(fs.readFileSync(path.join(__dirname, '../src/lib/profitability-report-selections.js'), 'utf8')).toString('base64');
  const funds = 'data:text/javascript;base64,' + Buffer.from(fs.readFileSync(path.join(__dirname, '../src/lib/party-funds.js'), 'utf8')).toString('base64');
  const source = fs.readFileSync(path.join(__dirname, '../src/lib/profitability-cash-flow.js'), 'utf8')
    .replace("'./profitability-report-selections'", JSON.stringify(selections)).replace("'./party-funds'", JSON.stringify(funds));
  const { buildProfitabilityCashFlow: build } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  let count = 0;
  const test = (name, run) => { run(); count++; console.log('PASS ' + name); };
  const cell = (extra = {}) => ({ invoice_id: 'inv-1', line_id: 'line-1', invoice: 'INV-2026-1101', invoice_date: '2026-11-05',
    goods_revenue: 20000, transport_revenue: 0, base_cost: 7000, commission: 0, inbound_allowance: 0, brokerage: 0, bonded: 0,
    trucking_cost: 2000, freight_cost: 0, goods_profit: 13000, transport_profit: -2000, profit: 11000,
    cost_method: 'manual', trucking_kind: 'estimate', freight_kind: 'own_transport', ...extra });
  const bank = (id, amount, date, extra = {}) => ({ id, amount_abs: Math.abs(amount), direction: amount < 0 ? 'out' : 'in',
    date, posted_date: date, iso_currency: 'USD', account_id: 'bank-1', classification: amount < 0 ? 'vendor_payment' : 'customer_payment', ...extra });
  const bill = (extra = {}) => ({ id: 'bill-rent', total_amount: 2000, currency: 'USD', category: 'rent', bill_date: '2026-11-01',
    record_status: 'active', validation_status: 'validated', vendor_name: 'Warehouse landlord', ...extra });
  const comparison = (extra = {}) => ({ rows_visible: true, nextrade_charges: { rows: [] }, nextrade_reimbursements: { rows: [] },
    managed_sales_receipts: { rows: [] }, managed_sales_remittances: { rows: [] }, billed: { rows: [] }, ...extra });
  const input = (stats = {}, extra = {}) => ({ profitability: { ok: true, reviewed_costs_only: true, can_see_margin: true, cells: [cell()] },
    periods: [{ from: '2026-11-01', to: '2026-12-31', stats: { ok: true, rows_visible: true, raw_bank_transactions: [], raw_bills: [], bill_payment_links: [], paid_comparison: comparison(), ...stats } }],
    generatedAt: '2026-12-31T23:00:00.000Z', ...extra });
  const opts = { from: '2026-11-01', to: '2026-12-31', currency: 'USD' };
  const report = (stats = {}, options = {}, extra = {}) => build(input(stats, extra), { ...opts, ...options });
  const totals = r => r.profitability.totals;
  const has = (r, code) => r.warnings.some(w => w.code === code);

  test('only the documented Cambridge charge on the active mixed bill counts', () => {
    const active = bill({ id: 'inspection', bill_number: '14481', total_amount: 2831, category: 'vendor_payment',
      bill_type: 'supplier', release_number: '1001-1567', attachment_path: 'bill.pdf' });
    const inactive = { ...active, id: 'void-copy', category: 'cambridge_rewinding_inspection_fee', record_status: 'void' };
    const lines = [
      { id: 'fee', bill_id: active.id, amount: 441, line_kind: 'charge', description: 'Cambridge Rewinding & Inspection Fee - Rewinding to 30 yard rolls' },
      { id: 'product', bill_id: active.id, amount: 940, line_kind: 'item', description: 'Obsolete Roll Goods' },
      { id: 'shipping', bill_id: active.id, amount: 1450, line_kind: 'charge', description: 'Shipping and brokerage' },
    ];
    const extra = { profitability: { ...input().profitability, expense_bill_lines: lines.concat(
      lines.map(line => ({ ...line, id: 'void-' + line.id, bill_id: inactive.id }))) } };
    const stats = { raw_bills: [active, inactive] };
    const fee = r => r.profitability.expenseSelectionRows.find(row => row.id === 'bill-fee:inspection');
    const r = report(stats, {}, extra);
    assert.equal(totals(r).operating_expenses_cents, 44100);
    assert.equal(r.monthly[0].profitability.operating_expenses_cents, 44100);
    assert.equal(fee(r).category, 'professional_fees');
    assert.equal(fee(r).bill_id, active.id);
    assert.equal(fee(r).report_contribution_cents, 44100);
    assert.equal(fee(r).bill_remainder_cents, 239000);
    const supplierCost = r.profitability.expenseSelectionRows.find(row => row.id === 'bill:inspection');
    assert.equal(supplierCost.category, 'vendor_payment');
    assert.equal(supplierCost.vendor_cost, true);
    assert.equal(supplierCost.cents, 239000);
    assert.equal(supplierCost.report_contribution_cents, 0);
    assert.equal(r.profitability.rows.find(row => row.bill_id === inactive.id).inactive_bill, true);
    assert.equal(r.profitability.rows.filter(row => row.id.startsWith('bill-fee:')).length, 1);
    for (const changes of [{ validation_status: 'pending' }, { attachment_path: null }]) {
      const pending = report({ raw_bills: [{ ...active, ...changes }, inactive] }, {}, extra);
      assert.equal(totals(pending).operating_expenses_cents, 0);
      assert.equal(fee(pending).status, 'fee_review');
      assert.equal(fee(pending).selection_eligible, false);
    }
    const imbalance = report(stats, {}, { profitability: { ...extra.profitability, expense_bill_lines: lines.slice(0, 2) } });
    assert.equal(fee(imbalance).report_contribution_cents, 0);
    assert.match(fee(imbalance).reason, /amounts require review/);

    const wire = bank('rtm-wire', -5000, '2026-11-20', { third_party_payer: 'RTM' });
    const transfer = { id: wire.id, lifetime_rows: [], lifetime_fee_rows: [], approved_bill_rows: [] };
    const funded = { ...stats, raw_bank_transactions: [wire], spending: { party_funds: [{ party: 'RTM', transfers: [transfer] }] } };
    assert.equal(totals(report(funded, {}, extra)).operating_expenses_cents, 544100);
    transfer.approved_bill_rows.push({ id: 'approved', bill_id: active.id, bill_total: 2831, portion: 2831 });
    const awaitingValidation = report({ ...funded, raw_bills: [{ ...active, validation_status: 'pending' }, inactive] }, {}, extra);
    assert.equal(awaitingValidation.cash.wireGroups[0].approved_pending_cents, 283100);
    assert.equal(awaitingValidation.cash.wireGroups[0].validated_fee_reduction_cents, 0);
    assert.equal(totals(awaitingValidation).operating_expenses_cents, 500000);
    assert.equal(fee(awaitingValidation).report_contribution_cents, 0);
    const approved = report(funded, {}, extra);
    assert.equal(approved.cash.wireGroups[0].provisional_fee_cents, 455900);
    assert.equal(totals(approved).operating_expenses_cents, 500000);
    assert.equal(fee(approved).report_contribution_cents, 44100);
    assert.equal(fee(approved).source_amount_cents, 44100);
    assert.equal(approved.cash.wireGroups[0].cost_overlap_cents, 44100);
    assert.equal(fee(approved).status, 'reviewed_bill');
    assert.equal(approved.cash.totals.bank_payments_cents, 500000);
    transfer.approved_bill_rows = [];
    transfer.lifetime_rows.push({ payment_id: 'paid', bill_id: active.id, bill_total: 2831, portion: 2831 });
    const paid = report(funded, {}, extra);
    assert.equal(paid.cash.wireGroups[0].provisional_fee_cents, 455900);
    assert.equal(totals(paid).operating_expenses_cents, 500000);
    const fullyMatched = report({ ...funded, raw_bank_transactions: [{ ...wire, amount_abs: 2831 }] }, {}, extra);
    assert.equal(fullyMatched.cash.wireGroups[0].provisional_fee_cents, 239000);
    assert.equal(totals(fullyMatched).operating_expenses_cents, 283100);
    assert.equal(fee(fullyMatched).report_contribution_cents, 44100);
    const otherMonth = report({ ...funded, raw_bank_transactions: [],
      rtm_funding_bank: [{ ...wire, date: '2026-10-20', posted_date: '2026-10-20' }] }, {}, extra);
    assert.equal(fee(otherMonth).report_contribution_cents, 44100);
    assert.equal(otherMonth.cash.wireGroups.length, 0);
    assert.equal(otherMonth.cash.totals.bank_payments_cents, 0);
    transfer.lifetime_rows[0].portion = 2000;
    const partial = report(funded, {}, extra);
    assert.equal(fee(partial).status, 'reviewed_bill');
    assert.equal(fee(partial).report_contribution_cents, 44100);
    assert.equal(partial.cash.wireGroups[0].cost_overlap_cents, 44100);
    transfer.lifetime_rows[0].portion = 2831;
    const disputed = report({ ...funded, raw_bills: [{ ...active, disputed: true }, inactive] }, {}, extra);
    assert.equal(fee(disputed).status, 'disputed_bill');
    assert.equal(fee(disputed).report_contribution_cents, 0);
    assert.equal(totals(disputed).operating_expenses_cents, 500000);
    assert.equal(disputed.cash.wireGroups[0].validated_fee_reduction_cents, 0);
    assert.equal(disputed.cash.totals.bank_payments_cents, 500000);
  });

  test('ordinary Professional Fees count independently of RTM and linked bank payments do not duplicate a bill', () => {
    const payment = bank('fee-payment', -500, '2026-11-08', { classification: 'professional_fees' });
    const raw_bills = [bill({ category: 'professional_fees', total_amount: 500, attachment_path: 'bill.pdf' })];
    const stats = { raw_bills, raw_bank_transactions: [payment],
      bill_payment_links: [{ bill_id: 'bill-rent', bank_transaction_id: payment.id, amount: 500 }] };
    const counted = report(stats);
    assert.equal(totals(counted).operating_expenses_cents, 50000);
    assert.equal(counted.cash.totals.bank_payments_cents, 50000);
    const pending = report({ ...stats, raw_bills: [{ ...raw_bills[0], validation_status: 'pending' }] });
    assert.equal(totals(pending).operating_expenses_cents, 50000);
    assert.equal(pending.profitability.expenseSelectionRows.find(row => row.bill_id === 'bill-rent').status, 'unvalidated_bill');
    assert.equal(totals(report({ raw_bank_transactions: [payment] })).operating_expenses_cents, 50000);
  });

  test('goods sales and shipping charged stay separate across months and do not depend on expenses', () => {
    const cells = [cell({ transport_revenue: 1500 }), cell({ invoice_id: 'dec', line_id: 'dec-line', invoice_date: '2026-12-01', goods_revenue: 3000, transport_revenue: 200 })];
    const extra = { profitability: { reviewed_costs_only: true, cells: cells.concat(cells[0]) } };
    for (const includeKtc of [false, true]) {
      const r = report({ raw_bills: [bill()] }, { includeKtc }, extra);
      assert.equal(totals(r).goods_revenue_cents, 2300000);
      assert.equal(totals(r).transport_revenue_cents, 170000);
      assert.equal(totals(r).revenue_cents, 2470000);
      assert.deepEqual(r.monthly.map(m => m.profitability.goods_revenue_cents), [2000000, 300000]);
      assert.deepEqual(r.monthly.map(m => m.profitability.transport_revenue_cents), [150000, 20000]);
    }
  });
  test('canonical sales split replaces cost-gated split without replacing shipment costs', () => {
    const c = cell({ goods_revenue: 21000, transport_revenue: 500 });
    const r = report({}, {}, { profitability: { reviewed_costs_only: true, cells: [c],
      sales_cells: [{ invoice_id: c.invoice_id, line_id: c.line_id, goods_revenue: 20000, transport_revenue: 1500 }] } });
    assert.equal(totals(r).goods_revenue_cents, 2000000);
    assert.equal(totals(r).transport_revenue_cents, 150000);
    assert.equal(totals(r).shipment_cost_cents, 900000);
    assert.equal(totals(r).shipment_profit_cents, 1250000);
    assert.equal(r.profitability.rows.find(r => r.category === 'goods_revenue').cents, 2000000);
  });
  test('missing costs never remove sales; missing or restricted sales remain unknown', () => {
    const r = report({}, {}, { profitability: { cells: [cell({ base_cost: null, goods_profit: null })] } });
    assert.equal(totals(r).goods_revenue_cents, 2000000);
    assert.equal(totals(r).shipment_cost_cents, null);
    for (const extra of [{ sales_cells: [] }, { revenue_hidden: true }, { cells: [cell({ goods_revenue: null })] }]) {
      const unknown = report({}, {}, { profitability: { cells: [cell()], ...extra } });
      assert.equal(totals(unknown).goods_revenue_cents, null);
    }
  });

  test('T01 invoice sale differs from partial collections; posting controls months', () => {
    const r = report({ raw_bank_transactions: [bank('receipt-1', 5000, '2026-11-10'), bank('receipt-2', 15000, '2026-11-30', { posted_date: '2026-12-02' })] });
    assert.equal(totals(r).revenue_cents, 2000000);
    assert.equal(r.monthly[0].cash.bank_receipts_cents, 500000);
    assert.equal(r.monthly[1].cash.bank_receipts_cents, 1500000);
    assert.equal(r.monthly[1].profitability.revenue_cents, 0);
    assert.equal(totals(r).shipment_profit_cents, 1100000);
    assert.equal(totals(r).operating_result_cents, 1100000);
    assert.equal(totals(r).provisional, true);
  });
  const coverageCell = (allocations, extra = {}) => cell({ trucking_cost: 1000, cost_coverage: { trucking_cost: { currency: 'USD', estimate_cents: 100000, allocations } }, ...extra });
  const allocation = (actual, covered, extra = {}) => ({ id: 'allocation-1', bill_id: 'truck-bill', confirmed: true, actual_cents: actual, covered_estimate_cents: covered, ...extra });
  test('T02 full actual replaces estimate once and preserves variance', () => {
    const r = report({ raw_bills: [bill({ id: 'truck-bill', category: 'trucking', total_amount: 1200 })], raw_bank_transactions: [bank('truck-pay', -1200, '2026-12-05')] }, {},
      { profitability: { reviewed_costs_only: true, cells: [coverageCell([allocation(120000, 100000)])] } });
    assert.equal(totals(r).shipment_cost_cents, 820000);
    assert.equal(totals(r).shipment_profit_cents, 1180000);
    assert.equal(r.profitability.rows.find(r => r.category === 'trucking_cost').variance_cents, 20000);
    assert.equal(r.monthly[1].profitability.known_operating_expenses_cents, 0);
    assert.equal(r.monthly[1].cash.bank_payments_cents, 120000);
  });
  test('T03 partial actual replaces only covered estimate', () => {
    const r = report({}, {}, { profitability: { reviewed_costs_only: true, cells: [coverageCell([allocation(60000, 50000)])] } });
    const truck = r.profitability.rows.find(r => r.category === 'trucking_cost');
    assert.equal(truck.cents, 110000);
    assert.equal(truck.estimated_cents, 50000);
    assert.equal(truck.confirmed_cents, 60000);
    assert.equal(truck.variance_cents, 10000);
  });
  test('unreviewed allocations preserve estimate; retry identity counted once', () => {
    const r = report({}, {}, { profitability: { cells: [coverageCell([allocation(60000, 50000), allocation(60000, 50000), allocation(90000, 50000, { id: 'pending', confirmed: false })])] } });
    assert.equal(r.profitability.rows.find(r => r.category === 'trucking_cost').cents, 110000);
    assert.ok(has(r, 'cost_confirmation_pending'));
  });
  test('overallocated estimate coverage is unknown, never silently capped', () => {
    const r = report({}, {}, { profitability: { cells: [coverageCell([allocation(120000, 150000)])] } });
    assert.equal(totals(r).shipment_profit_cents, null);
    assert.ok(has(r, 'cost_coverage_conflict'));
  });
  const wire = (id, sent, portions, fees = []) => ({ id, sent, date: '2026-11-12', lifetime_rows: portions.map((portion, i) => ({
    payment_id: id + '-p' + i, bill_id: 'vendor-' + i, bill_total: portion, portion, paid_date: '2026-12-01',
    source_bill: { category: i ? 'trucking' : 'supplier', record_status: 'active', validation_status: 'validated' } })), lifetime_fee_rows: fees });
  test('T04/T05/T07 wire parent counted once; late allocations explain original cash', () => {
    const r = report({ raw_bank_transactions: [bank('wire-1', -10000, '2026-11-12')], spending: { party_funds: [{ party: 'RTM Capital', transfers: [wire('wire-1', 10000, [7000, 2000])] }] } });
    const w = r.cash.wireGroups[0];
    assert.equal(r.cash.totals.bank_payments_cents, 1000000);
    assert.equal(w.uncategorized_cents, 100000);
    assert.equal(w.rows.reduce((n, r) => n + r.cents, 0), 1000000);
    assert.equal(w.counted, false);
    assert.equal(r.monthly[1].cash.bank_payments_cents, 0);
    assert.equal(totals(r).shipment_cost_cents, 900000);
    assert.ok(has(r, 'rtm_unresolved'));
  });
  test('T06 bill portions on two wires do not add whole bill twice', () => {
    const a = wire('a', 2000, [2000]), b = wire('b', 4000, [4000]);
    a.lifetime_rows[0].bill_id = b.lifetime_rows[0].bill_id = 'shared-bill';
    a.lifetime_rows[0].bill_total = b.lifetime_rows[0].bill_total = 6000;
    const r = report({ raw_bank_transactions: [bank('a', -2000, '2026-11-15'), bank('b', -4000, '2026-12-15')],
      spending: { party_funds: [{ party: 'RTM Capital', transfers: [a, b] }] } });
    assert.equal(r.cash.totals.bank_payments_cents, 600000);
    assert.deepEqual(r.cash.wireGroups.map(w => w.allocated_cents), [200000, 400000]);
  });
  test('A signed RTM bill reduces provisional fees before posting and moves to payments only once', () => {
    const transfer = wire('rtm', 10000, [2000]);
    transfer.reserved_rows = [{ request_id: 'first-signer-only', amount: 3000 }];
    const run = (validation_status = 'validated') => report({ raw_bank_transactions: [bank('rtm', -10000, '2026-11-12')],
      raw_bills: [bill({ id: 'b2', bill_date: '2026-11-14', service_date: '2026-11-13', total_amount: 3000, validation_status })],
      spending: { party_funds: [{ party: 'RTM Capital', transfers: [transfer] }] } });
    assert.equal(run().cash.wireGroups[0].provisional_fee_cents, 800000);
    transfer.approved_bill_rows = [{ id: 'line', bill_id: 'b2', bill_number: 'B-2', portion: 3000, bill_total: 3000, request_label: 'WP-0001' }];
    assert.equal(run('pending').cash.wireGroups[0].provisional_fee_cents, 500000);
    assert.equal(run('pending').profitability.rows.find(row => row.id === 'bill:b2').report_contribution_cents, 300000);
    const pending = run();
    const pendingWire = pending.cash.wireGroups[0];
    assert.equal(pendingWire.allocated_cents, 200000);
    assert.equal(pendingWire.approved_pending_cents, 300000);
    assert.equal(pendingWire.provisional_fee_cents, 500000);
    assert.equal(pendingWire.rows.find(row => row.request_label === 'WP-0001').signed_cents, null);
    assert.equal(pending.profitability.rows.find(row => row.status === 'approved_payment_pending').included, false);
    assert.equal(pending.profitability.rows.filter(row => row.bill_id === 'b2' && row.included).length, 1);
    assert.equal(pending.profitability.rows.find(row => row.bill_id === 'b2' && row.included).category, 'rent');
    assert.equal(pending.cash.totals.bank_payments_cents, 1000000);
    transfer.approved_bill_rows = [];
    transfer.lifetime_rows.push({ payment_id: 'paid-line', bill_id: 'b2', portion: 3000, paid_date: '2026-12-03' });
    const paidReport = run();
    const paid = paidReport.cash.wireGroups[0];
    assert.equal(paid.allocated_cents, 500000);
    assert.equal(paid.approved_pending_cents, 0);
    assert.equal(paid.provisional_fee_cents, 500000);
    const payment = paidReport.profitability.rows.find(row => row.sourceType === 'rtm_payment_explanation' && row.bill_id === 'b2');
    assert.deepEqual([payment.date, payment.bill_date, payment.paid_date], ['2026-11-12', '2026-11-14', '2026-12-03']);
    assert.equal(payment.included, false);
    assert.equal(paidReport.profitability.rows.find(row => row.id === 'bill:b2').date, '2026-11-13');
    assert.equal(paidReport.monthly[1].cash.bank_payments_cents, 0);
    assert.equal(run('pending').cash.wireGroups[0].provisional_fee_cents, 500000);
    assert.equal(run('pending').cash.wireGroups[0].allocated_cents, 500000);
    transfer.approval_evidence_missing = true;
    assert.equal(run().cash.wireGroups[0].provisional_fee_cents, null);
  });
  test('T08 explicit fee changes explanation, refund is a separate actual receipt', () => {
    const r = report({ raw_bank_transactions: [bank('wire', -10000, '2026-11-12'), bank('refund', 1000, '2026-12-01')],
      spending: { party_funds: [{ party: 'RTM Capital', transfers: [wire('wire', 10000, [7000, 2000], [{ id: 'fee', amount: 1000 }])] }] } });
    assert.equal(r.cash.wireGroups[0].fee_cents, 100000);
    assert.equal(r.cash.wireGroups[0].uncategorized_cents, 0);
    assert.equal(r.cash.totals.bank_net_cents, -900000);
  });
  test('RTM funding preserves an unreviewed supplier cost and offsets only explicit coverage', () => {
    const source = bill({ id: 'rtm-supplier', category: 'freight', bill_type: 'shipping', total_amount: 2000, validation_status: 'pending' });
    const stats = { raw_bills: [source], raw_bank_transactions: [bank('supplier-wire', -2000, '2026-11-12')],
      spending: { party_funds: [{ party: 'RTM', transfers: [{ id: 'supplier-wire', lifetime_rows: [{
        id: 'allocation', bill_id: source.id, bill_total: 2000, portion: 2000,
      }] }] }] } };
    const extra = { profitability: { cells: [cell({ freight_cost: 2000,
      cost_review: { freight_cost: { status: 'unreviewed', bill_ids: [source.id] } },
      rtm_cost_coverage: { freight_cost: [{ id: 'freight-allocation', bill_id: source.id, currency: 'USD', represented_cents: 200000 }] } })] } };
    const pending = report(stats, {}, extra);
    assert.equal(totals(pending).operating_expenses_cents, 0);
    assert.equal(pending.profitability.rows.find(row => row.category === 'freight_cost').cents, 200000);
    assert.equal(pending.profitability.rows.find(row => row.category === 'freight_cost').status, 'unreviewed_bill');
    source.validation_status = 'validated';
    const validated = report(stats, {}, extra);
    assert.equal(totals(validated).operating_expenses_cents, 0);
    assert.equal(validated.profitability.rows.find(row => row.category === 'freight_cost').cents, 200000);
  });
  test('overallocated wire remains visible with unknown residual', () => {
    const r = report({ raw_bank_transactions: [bank('wire', -10000, '2026-11-12')], spending: { party_funds: [{ party: 'RTM Capital', transfers: [wire('wire', 10000, [11000])] }] } });
    assert.equal(r.cash.wireGroups[0].uncategorized_cents, null);
    assert.equal(r.cash.totals.bank_payments_cents, 1000000);
    assert.ok(has(r, 'wire_overallocated'));
  });
  test('T09 rent bill month is not payment month; toggle preserves core and bank totals', () => {
    const stats = { raw_bills: [bill()], raw_bank_transactions: [bank('rent-paid', -2000, '2026-12-02')] };
    const on = report(stats), off = report(stats, { includeKtc: false });
    assert.equal(on.monthly[0].profitability.operating_expenses_cents, 200000);
    assert.equal(on.monthly[1].profitability.operating_expenses_cents, 0);
    assert.equal(on.monthly[1].cash.bank_payments_cents, 200000);
    assert.equal(totals(on).operating_result_cents, 900000);
    assert.equal(totals(off).shipment_profit_cents, totals(on).shipment_profit_cents);
    assert.equal(totals(off).operating_result_cents, 1100000);
    assert.equal(off.cash.totals.bank_payments_cents, 200000);
    assert.equal(off.cash.totals.management_net_cents, 0);
    assert.ok(has(on, 'bill_date_fallback'));
  });
  test('unvalidated operating bill is included by default with a provisional review note', () => {
    const stats = { raw_bills: [bill({ total_amount: 15000, category: 'Professional Fees - Management', validation_status: 'pending' })] };
    const r = report(stats);
    const expense = r.profitability.expenseSelectionRows[0];
    assert.equal(totals(r).operating_expenses_cents, 1500000);
    assert.equal(totals(r).unvalidated_expense_cents, 1500000);
    assert.equal(totals(r).unvalidated_expense_count, 1);
    assert.equal(totals(r).provisional, true);
    assert.equal(expense.included, true);
    assert.equal(expense.report_selected, true);
    assert.equal(expense.selection_eligible, true);
    assert.equal(expense.reason, null);
    assert.match(expense.review_note, /Unvalidated bill/);
    assert.equal(r.monthly[0].profitability.unvalidated_expense_count, 1);
    assert.equal(r.monthly[1].profitability.unvalidated_expense_count, 0);
    assert.equal(r.cash.totals.bank_payments_cents, 0);
    const validated = report({ raw_bills: [bill({ ...stats.raw_bills[0], validation_status: 'validated' })] });
    assert.equal(totals(validated).operating_expenses_cents, 1500000);
    assert.equal(totals(validated).unvalidated_expense_count, 0);
  });
  test('unvalidated bill remains user-excludable by category and item without changing cash', () => {
    const stats = { raw_bills: [bill({ validation_status: 'pending' })] };
    const base = report(stats).profitability.expenseSelectionRows[0];
    for (const [kind, key] of [['categories', base.selection_category_key], ['items', base.selection_item_key]]) {
      const selections = [{ basis: 'profitability', month: '2026-11', currency: 'USD', revision: 1,
        decisions: { [kind]: { [key]: { included: false, revision: 1 } } } }];
      const r = report(stats, { reportSelections: selections });
      assert.equal(totals(r).operating_expenses_cents, 0);
      assert.equal(totals(r).unvalidated_expense_count, 0);
      assert.equal(r.profitability.expenseSelectionRows[0].report_excluded, true);
      assert.equal(r.cash.totals.bank_payments_cents, 0);
    }
    const off = report(stats, { includeKtc: false });
    assert.equal(totals(off).operating_expenses_cents, 0);
    assert.equal(totals(off).unvalidated_expense_count, 0);
  });
  test('unvalidated status does not bypass dispute, inactive, currency or order-cost safeguards', () => {
    for (const extra of [{ disputed: true }, { record_status: 'void' }, { currency: 'CAD' }, { release_number: '1001-1' }]) {
      const r = report({ raw_bills: [bill({ validation_status: 'pending', ...extra })] });
      assert.equal(r.profitability.expenseSelectionRows[0].included, false);
      assert.equal(totals(r).known_operating_expenses_cents, 0);
      assert.equal(totals(r).unvalidated_expense_count, 0);
    }
  });
  test('T10 card expense once with bank repayment separate; account uses plaid identity', () => {
    const r = report({ raw_bills: [bill({ total_amount: 500, category: 'software' })], accounts: [{ id: 'db-id', plaid_account_id: 'card-1', type: 'credit' }],
      raw_bank_transactions: [bank('purchase', -500, '2026-11-10', { account_id: 'card-1' }), bank('statement', -500, '2026-12-01', { classification: 'card_repayment' })] });
    assert.equal(r.cash.cardRows.length, 1);
    assert.equal(r.monthly[0].cash.bank_payments_cents, 0);
    assert.equal(r.monthly[0].cash.card_activity_cents, -50000);
    assert.equal(r.monthly[1].cash.bank_payments_cents, 50000);
    assert.equal(totals(r).operating_expenses_cents, 50000);
  });
  test('T11 transfers net zero but both native account legs remain visible', () => {
    const r = report({ raw_bank_transactions: [bank('transfer-out', -3000, '2026-11-12', { transfer_group_id: 'transfer' }),
      bank('transfer-in', 3000, '2026-11-12', { transfer_group_id: 'transfer', account_id: 'bank-2' })] });
    assert.equal(r.cash.totals.bank_net_cents, 0);
    assert.equal(r.cash.rows.length, 2);
    assert.equal(has(r, 'transfer_boundary'), false);
  });
  const ntSource = (extra = {}) => ({ id: 'nt-split', source_transaction_id: 'nt-bank', split_category: 'office', date: '2026-11-10', posted_date: '2026-11-11',
    direction: 'out', cents: 25000, iso_currency: 'USD', category: 'office', kind: 'expense', bill_id: 'mirror-bill', ...extra });
  test('T12 KTC bill covers the partial NextTrade expense without changing reimbursement cash', () => {
    const stats = { nexttrade_expense_sources: [ntSource()], nexttrade_bill_ids: ['mirror-bill'], raw_bills: [bill({ id: 'mirror-bill', total_amount: 400, category: 'office' })],
      raw_bank_transactions: [bank('reimburse', -250, '2026-12-01')], paid_comparison: comparison({
        nextrade_charges: { rows: [ntSource()] }, nextrade_reimbursements: { rows: [{ id: 'reimb-allocation', bill_id: 'mirror-bill', bank_id: 'reimburse', cents: 25000 }] } }) };
    const r = report(stats, { includeNexttrade: true });
    // The $250 NT portion is inside the preferred $400 bill, not an additional expense.
    assert.equal(totals(r).nexttrade_expenses_cents, 0);
    assert.equal(totals(r).operating_expenses_cents, 40000);
    const mirror = r.profitability.expenseSelectionRows.find(row => row.sourceType === 'nexttrade_expense');
    assert.equal(mirror.original_expense_cents, 25000);
    assert.equal(mirror.ktc_covered_cents, 25000);
    assert.equal(mirror.report_contribution_cents, 0);
    assert.equal(mirror.source_treatment, 'already_ktc');
    const preferred = r.profitability.expenseSelectionRows.find(row => row.sourceType === 'vendor_bill');
    assert.equal(preferred.nexttrade_bill_copy, false);
    assert.equal(preferred.bill_id, mirror.bill_id);
    assert.equal(mirror.source_amount_cents, 25000);
    assert.equal(r.cash.totals.nexttrade_payments_cents, 25000);
    assert.equal(r.cash.totals.internal_reimbursement_eliminated_cents, 25000);
    assert.equal(r.cash.totals.management_net_cents, -25000);
    assert.equal(r.cash.totals.bank_net_cents, -25000);
    assert.equal(r.monthly[1].cash.management_net_cents, 0);
    const off = report(stats, { includeNexttrade: false });
    assert.equal(totals(off).operating_expenses_cents, 40000);
    assert.equal(totals(off).nexttrade_expenses_cents, 0);
    assert.equal(off.cash.totals.management_net_cents, -25000);
    const ntOnly = report(stats, { includeKtc: false, includeNexttrade: true });
    assert.equal(totals(ntOnly).operating_expenses_cents, 0);
    assert.equal(totals(ntOnly).nexttrade_expenses_cents, 25000);
    const excluded = report(stats, { includeNexttrade: true, reportSelections: [{ basis: 'profitability', month: '2026-11',
      currency: 'USD', revision: 1, decisions: { categories: {}, items: { 'bill:mirror-bill': { included: false, revision: 1 } } } }] });
    assert.equal(totals(excluded).operating_expenses_cents, 0);
    assert.equal(totals(excluded).nexttrade_expenses_cents, 0);
    assert.deepEqual(excluded.cash, r.cash);
  });
  test('mirror IDs alone do not exclude an eligible KTC bill when NT charges are absent', () => {
    const r = report({ nexttrade_bill_ids: ['older-mirror'], raw_bills: [bill({ id: 'older-mirror', total_amount: 800 })] });
    assert.equal(totals(r).operating_expenses_cents, 80000);
    assert.equal(totals(r).nexttrade_expenses_cents, 0);
    assert.equal(JSON.stringify(r).includes('nexttrade_bill_ids'), false);
  });
  test('T13 managed receipts and internal remittance remain individual cash histories', () => {
    const r = report({ raw_bank_transactions: [bank('remit', 1000, '2026-12-01')], paid_comparison: comparison({
      managed_sales_receipts: { rows: [{ id: 'nt-receipt', date: '2026-11-10', posted_date: '2026-11-11', cents: 100000 }] },
      managed_sales_remittances: { rows: [{ id: 'remit', cents: 100000 }] } }) }, { includeNexttradeSales: true });
    assert.equal(r.cash.totals.bank_receipts_cents, 100000);
    assert.equal(r.cash.totals.nexttrade_receipts_cents, 100000);
    assert.equal(r.cash.totals.management_net_cents, 100000);
    assert.equal(r.monthly[1].cash.management_net_cents, 0);
    assert.equal(totals(r).nexttrade_sales_cents, null);
  });
  test('T14 expense cutoff uses original date, not posted or upload date', () => {
    const r = report({ nexttrade_expense_sources: [ntSource({ id: 'may', date: '2026-05-31', posted_date: '2026-11-11' }),
      ntSource({ id: 'june', date: '2026-06-01', posted_date: '2026-11-11', bill_id: 'june-bill' })] }, { includeNexttrade: true });
    assert.equal(r.cash.totals.nexttrade_payments_cents, 25000);
    assert.equal(totals(r).known_nexttrade_expenses_cents, 0);
  });
  test('T15 missing costs cannot inflate final profit; unmatched deposit remains cash', () => {
    const r = report({ raw_bank_transactions: [bank('unknown-in', 900, '2026-11-20', { classification: null })] }, {},
      { profitability: { cells: [cell({ base_cost: null, goods_profit: null })] } });
    assert.equal(totals(r).shipment_profit_cents, null);
    assert.equal(totals(r).operating_result_cents, null);
    assert.equal(r.cash.totals.bank_receipts_cents, 90000);
    assert.equal(totals(r).revenue_cents, 2000000);
    assert.ok(has(r, 'uncategorized_movement'));
  });
  test('T16 dedupe stable identities and duplicate flags, never date/amount/name', () => {
    const a = bank('one', -10.01, '2026-11-10');
    const r = report({ raw_bank_transactions: [a, { ...a }, { ...a, id: 'separate-real-event' }, { ...a, id: 'known-duplicate', review_status: 'duplicate' }] });
    assert.equal(r.cash.totals.bank_payments_cents, 2002);
    assert.equal(r.cash.rows.length, 3);
  });
  test('conflicting source identities withhold bank cash total', () => {
    const r = report({ raw_bank_transactions: [bank('one', -100, '2026-11-10'), bank('one', -200, '2026-11-10')] });
    assert.equal(r.cash.totals.bank_payments_cents, null);
    assert.ok(has(r, 'bank_identity_conflict'));
  });
  test('pending bank and credit-card rows do not count as settled cash/activity', () => {
    const r = report({ raw_bank_transactions: [bank('pending', -500, '2026-11-10', { pending: true }), bank('pending-card', -500, '2026-11-10', { pending: true, is_credit_card: true })] });
    assert.equal(r.cash.totals.bank_payments_cents, 0);
    assert.equal(r.cash.totals.card_activity_cents, 0);
  });
  test('T17 historical inactive account activity is retained without current-year cutoff', () => {
    const r = report({ raw_bank_transactions: [bank('old-card', -500, '2025-11-10', { is_credit_card: true })] }, { from: '2025-11-01', to: '2025-11-30' },
      { profitability: { cells: [] }, periods: [{ from: '2025-11-01', to: '2025-11-30', stats: { raw_bank_transactions: [bank('old-card', -500, '2025-11-10', { is_credit_card: true })], accounts: [{ plaid_account_id: 'bank-1', active: false }] } }] });
    assert.equal(r.cash.cardRows.length, 1);
    assert.equal(r.cash.totals.card_activity_cents, -50000);
  });
  test('T18/T19 deterministic report revision ignores refresh time, changes with evidence', () => {
    const a = input({ raw_bank_transactions: [bank('cash', 1, '2026-11-11')] });
    const before = JSON.stringify(a);
    const one = build(a, opts), two = build({ ...a, generatedAt: '2027-01-01T00:00:00Z' }, opts);
    assert.equal(one.revision, two.revision);
    assert.equal(JSON.stringify(a), before);
    const changed = structuredClone(a); changed.profitability.cells[0].base_cost = 7100;
    assert.notEqual(build(changed, opts).revision, one.revision);
    assert.equal(JSON.parse(JSON.stringify(one)).revision, one.revision);
  });
  test('T20 do not reconstruct hidden margin, revenue, financial rows or payroll', () => {
    const r = report({ rows_visible: false, raw_bank_transactions: [bank('SECRET', 500, '2026-11-10')], raw_bills: [bill({ vendor_name: 'PRIVATE PAYROLL' })] }, {},
      { profitability: { can_see_margin: false, revenue_hidden: true, cells: [cell()] } });
    assert.equal(totals(r).revenue_cents, null);
    assert.equal(totals(r).shipment_profit_cents, null);
    assert.equal(totals(r).known_shipment_cost_cents, null);
    assert.equal(r.cash.rows.length, 0);
    assert.equal(r.cash.totals.bank_net_cents, null);
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
    assert.equal(JSON.stringify(r).includes('PRIVATE PAYROLL'), false);
  });
  test('missing margin property is a redaction boundary, not permission to derive it', () => {
    const hidden = cell(); delete hidden.profit;
    const r = report({}, {}, { profitability: { cells: [hidden] } });
    assert.equal(totals(r).known_shipment_cost_cents, null);
    assert.equal(totals(r).shipment_profit_cents, null);
  });
  test('T21 grouped rows equal included signed source totals; wires never add withdrawals', () => {
    const r = report({ raw_bills: [bill()], raw_bank_transactions: [bank('in', 10000, '2026-11-11'), bank('out', -1234.56, '2026-11-12')] });
    assert.equal(r.cash.groups.reduce((n, g) => n + g.cents, 0), r.cash.totals.bank_net_cents);
    assert.equal(r.profitability.groups.reduce((n, g) => n + g.cents, 0), totals(r).known_operating_result_cents);
  });
  test('T22 failed source and missing posting evidence are unknown, not zero', () => {
    const failed = report({ ok: false, error: 'read failed' });
    assert.equal(failed.cash.totals.bank_net_cents, null);
    assert.equal(totals(failed).operating_result_cents, null);
    const legacy = report({ raw_bank_transactions: undefined, paid_comparison: comparison({ ktc_transactions: { rows: [{ id: 'legacy', date: '2026-11-11', cents: -100000, currency: 'USD' }] } }) });
    assert.equal(legacy.cash.totals.bank_payments_cents, null);
    assert.equal(legacy.cash.totals.known_bank_payments_cents, 100000);
    assert.equal(legacy.cash.totals.opening_cash_cents, null);
  });
  test('T23 native currencies never mix and wrong-currency cost coverage is unknown', () => {
    const r = report({ raw_bank_transactions: [bank('usd', 100, '2026-11-10'), bank('cad', 200, '2026-11-10', { iso_currency: 'CAD' })] });
    assert.equal(r.cash.totals.bank_receipts_cents, 10000);
    assert.equal(r.cash.rows.find(r => r.sourceId === 'cad').currency, 'CAD');
    assert.equal(r.cash.rows.find(r => r.sourceId === 'cad').included, false);
    const c = coverageCell([allocation(60000, 50000)]); c.cost_coverage.trucking_cost.currency = 'CAD';
    assert.equal(totals(report({}, {}, { profitability: { cells: [c] } })).shipment_profit_cents, null);
  });
  test('combined shipping share is counted once, absent splits are not fake missing costs', () => {
    const r = report({}, {}, { profitability: { cells: [cell({ trucking_cost: null, freight_cost: null, shipping_combined_share: 2000 })] } });
    assert.equal(totals(r).shipment_cost_cents, 900000);
    assert.equal(totals(r).missing_cost_count, 0);
  });
  test('draft and advance-only sales stay excluded and traceable', () => {
    const r = report({}, {}, { profitability: { cells: [cell({ invoice_status: 'draft' }), cell({ invoice_id: 'advance', line_id: 'advance-line', advance_only: true })] } });
    assert.equal(totals(r).revenue_cents, 0);
    assert.ok(r.profitability.rows.every(r => !r.included));
  });
  test('bill service date takes precedence; reviewed credit reverses the cost', () => {
    const r = report({ raw_bills: [bill({ service_date: '2026-11-15', bill_date: '2026-12-01' }), bill({ id: 'credit', bill_type: 'credit_note', total_amount: 200 })] });
    assert.equal(r.monthly[0].profitability.operating_expenses_cents, 180000);
    assert.equal(r.monthly[1].profitability.operating_expenses_cents, 0);
  });
  test('invalid dates and nonfinite amounts never become real zero evidence', () => {
    const r = report({ raw_bank_transactions: [bank('bad', 100, '2026-11-11', { amount_abs: 'not-money' })] }, {}, { profitability: { cells: [cell({ invoice_date: '2026-02-30' })] } });
    assert.equal(totals(r).revenue_cents, null);
    assert.equal(r.cash.totals.bank_net_cents, null);
    assert.equal(JSON.stringify(r).includes('NaN'), false);
  });
  const purchase = { bill_id: 'supplier-actual', description: 'Textile load', qty: 500, unit: 'lb', pounds: 500, cost: 600, commission: 0 };
  const supplierCell = (extra = {}) => cell({ group_id: 'textile', release: '1002-123', pounds: 1000, cost_method: 'release', base_cost: 1200,
    cost_sources: [purchase], ...extra });
  const supplierInput = (cells, estimates) => ({ profitability: { reviewed_costs_only: true, cells, estimate_cells: estimates } });
  test('partial same-release supplier bill preserves uncovered manual cost', () => {
    const actual = supplierCell(), estimate = { ...actual, cost_method: 'manual', base_cost: 1000, commission: 0 };
    const r = report({}, {}, supplierInput([actual], [estimate]));
    const base = r.profitability.rows.find(r => r.category === 'base_cost');
    assert.equal(base.cents, 110000);
    assert.equal(base.confirmed_cents, 60000);
    assert.equal(base.estimated_cents, 50000);
    assert.equal(base.covered_quantity, 500);
    assert.equal(base.estimated_quantity, 500);
    assert.equal(base.cost_unit, 'lb');
  });
  test('shared supplier pool allocated across full-scope cells before date filtering', () => {
    const a = supplierCell({ pounds: 500, base_cost: 600 }), b = supplierCell({ invoice_id: 'dec', line_id: 'dec-line', invoice_date: '2026-12-02', pounds: 500, base_cost: 600 });
    const estimates = [a, b].map(c => ({ ...c, cost_method: 'manual', base_cost: 500 }));
    const full = report({}, {}, supplierInput([a, b], estimates));
    assert.equal(full.profitability.rows.filter(r => r.category === 'base_cost').reduce((n, r) => n + r.confirmed_cents, 0), 60000);
    const december = report({}, { from: '2026-12-01', to: '2026-12-31' }, supplierInput([a, b], estimates));
    const base = december.profitability.rows.find(r => r.category === 'base_cost');
    assert.equal(base.cents, 55000);
    assert.equal(base.confirmed_cents, 30000);
    assert.equal(base.estimated_cents, 25000);
  });
  test('unsold supplier inventory cost is not all released to first sales', () => {
    const c = supplierCell({ pounds: 250 });
    const r = report({}, {}, supplierInput([c], []));
    assert.equal(r.profitability.rows.find(r => r.category === 'base_cost').cents, 30000);
  });
  test('missing manual remainder makes cost unknown; historical averages remain estimates', () => {
    const partial = report({}, {}, supplierInput([supplierCell()], []));
    assert.equal(totals(partial).shipment_profit_cents, null);
    assert.ok(has(partial, 'supplier_remainder_missing'));
    const average = report({}, {}, supplierInput([supplierCell({ cost_method: 'window' })], []));
    const base = average.profitability.rows.find(r => r.category === 'base_cost');
    assert.equal(base.status, 'estimate');
    assert.equal(base.confirmed_cents, null);
  });
  test('ambiguous purchase pools cannot consume the same source through two groups', () => {
    const a = supplierCell(), b = supplierCell({ invoice_id: 'other', line_id: 'other', group_id: 'other-group' });
    const r = report({}, {}, supplierInput([a, b], []));
    assert.equal(totals(r).shipment_profit_cents, null);
    assert.ok(has(r, 'supplier_coverage_unresolved'));
  });
  test('out-of-window supplier warnings never expose historical invoice IDs', () => {
    const old = supplierCell({ invoice_id: 'PRIVATE-HISTORIC-INVOICE', invoice_date: '2025-01-01', keep_unit: true });
    const r = report({}, {}, supplierInput([old, cell()], []));
    assert.equal(JSON.stringify(r).includes('PRIVATE-HISTORIC-INVOICE'), false);
  });
  test('bank and card overhead without bills use transaction-date fallback', () => {
    const r = report({ raw_bank_transactions: [bank('rent-no-bill', -2000, '2026-11-30', { posted_date: '2026-12-01', classification: 'rent' }),
      bank('card-no-bill', -500, '2026-11-20', { classification: 'software', is_credit_card: true })] });
    assert.equal(totals(r).operating_expenses_cents, 250000);
    assert.equal(r.monthly[0].profitability.operating_expenses_cents, 250000);
    assert.equal(r.monthly[1].profitability.operating_expenses_cents, 0);
    assert.equal(r.monthly[1].cash.bank_payments_cents, 200000);
    assert.ok(has(r, 'transaction_date_expense_fallback'));
  });
  test('bill-linked bank portions do not re-expense even if bill outside report dates', () => {
    const r = report({ raw_bank_transactions: [bank('rent-payment', -2500, '2026-11-20', { classification: 'rent' })],
      bill_payment_links: [{ bill_id: 'october-rent', bank_transaction_id: 'rent-payment', amount: 2000, voided: false }] });
    assert.equal(totals(r).operating_expenses_cents, 50000);
    assert.equal(r.cash.totals.bank_payments_cents, 250000);
  });
  test('payment category does not override exact links; whole paid bill not another expense', () => {
    const r = report({ raw_bills: [bill()], raw_bank_transactions: [bank('rent-payment', -2000, '2026-12-02', { classification: 'rent' })],
      bill_payment_links: [{ bill_id: 'bill-rent', bank_transaction_id: 'rent-payment', amount: 2000 }] });
    assert.equal(totals(r).operating_expenses_cents, 200000);
    assert.equal(r.monthly[1].profitability.operating_expenses_cents, 0);
  });
  test('restricted NextTrade payroll stays unknown in expense and cash overlay totals', () => {
    const r = report({ nexttrade_expense_sources: [ntSource({ cents: null, who: 'Warehouse staff', bill_id: null, payroll_restricted: true })] }, { includeNexttrade: true });
    assert.equal(totals(r).nexttrade_expenses_cents, null);
    assert.equal(r.cash.totals.nexttrade_payments_cents, null);
    assert.equal(r.cash.totals.management_net_cents, null);
  });
  test('category provenance preserves Hub precedence and Wave fallback', () => {
    const r = report({ raw_bank_transactions: [bank('hub', -10, '2026-11-11', { classification: 'uncategorized', hub_category: 'rent', wave_category_name: 'Office Expenses', category_verified: true }),
      bank('wave', -20, '2026-11-11', { classification: null, wave_category_name: 'Insurance', wave_category_is_uncategorized: false })] });
    assert.equal(r.cash.rows.find(r => r.sourceId === 'hub').category, 'rent');
    assert.equal(r.cash.rows.find(r => r.sourceId === 'hub').original_category, 'Office Expenses');
    assert.equal(r.cash.rows.find(r => r.sourceId === 'wave').category, 'Insurance');
  });
  test('bank split categories substitute for parent and retain unallocated residual', () => {
    const stats = { raw_bank_transactions: [bank('split-parent', -100, '2026-11-11')], bank_splits: [
      { id: 'split-1', bank_transaction_id: 'split-parent', split_amount: 60, category: 'rent' },
      { id: 'split-2', bank_transaction_id: 'split-parent', split_amount: 20, wave_account_name: 'Software' }] };
    const r = report(stats);
    assert.equal(r.cash.totals.bank_payments_cents, 10000);
    assert.equal(r.cash.rows.length, 1);
    assert.equal(r.cash.groups.reduce((n, g) => n + g.cents, 0), -10000);
    assert.equal(r.cash.splitGroups[0].rows.at(-1).cents, 2000);
    stats.bank_splits[0].split_amount = 120;
    const bad = report(stats);
    assert.equal(bad.cash.splitGroups[0].valid, false);
    assert.equal(bad.cash.groups.reduce((n, g) => n + g.cents, 0), -10000);
    assert.ok(has(bad, 'bank_split_conflict'));
  });
  test('bank split recategorization follows the same source in both views and preserves cash and sales', () => {
    const stats = { raw_bank_transactions: [bank('deposit', 100, '2026-11-11'), bank('payment', -80, '2026-11-11')],
      bank_splits: [
        { id: 'receipt1', bank_transaction_id: 'deposit', split_amount: 60, category: null },
        { id: 'receipt2', bank_transaction_id: 'deposit', split_amount: 40, category: 'uncategorized', linked_type: 'invoice' },
        { id: 'expense1', bank_transaction_id: 'payment', split_amount: 50, category: null },
        { id: 'expense2', bank_transaction_id: 'payment', split_amount: 30, category: 'rent' },
      ], expense_categories: [{ key: 'interest', kind: 'other_income' }, { key: 'utilities', kind: 'expense' }] };
    const before = report(stats);
    stats.bank_splits[0].category = 'interest';
    stats.bank_splits[2].category = 'utilities';
    const after = report(stats);
    assert.equal(after.cash.totals.bank_receipts_cents, before.cash.totals.bank_receipts_cents);
    assert.equal(after.cash.totals.bank_payments_cents, before.cash.totals.bank_payments_cents);
    assert.equal(after.profitability.totals.revenue_cents, before.profitability.totals.revenue_cents);
    const cash = after.cash.groups.flatMap(group => group.rows);
    assert.equal(cash.find(row => row.sourceId === 'receipt1').category, 'interest');
    assert.equal(cash.find(row => row.sourceId === 'receipt2').category, 'uncategorized');
    assert.equal(cash.find(row => row.sourceId === 'expense1').category, 'utilities');
    const expense = after.profitability.expenseSelectionRows.find(row => row.sourceId === 'expense1');
    assert.equal(expense.bank_split_category, 'utilities');
    assert.equal(expense.cents, 5000);
    assert.equal(after.profitability.totals.known_operating_expenses_cents, 8000);
    assert.notEqual(after.revision, before.revision);

    const overlap = report({ ...stats, raw_bills: [bill({ total_amount: 30 })],
      bill_payment_links: [{ id: 'paid', bill_id: 'bill-rent', bank_transaction_id: 'payment', amount: 30 }] });
    assert.equal(overlap.profitability.totals.known_operating_expenses_cents, 3000);
    assert.equal(overlap.profitability.totals.operating_expenses_cents, null);
    Object.assign(stats.bank_splits[3], { linked_type: 'vendor_bill', linked_id: 'bill-rent' });
    const identified = report({ ...stats, raw_bills: [bill({ total_amount: 30 })],
      bill_payment_links: [{ id: 'paid', bill_id: 'bill-rent', bank_transaction_id: 'payment', amount: 30 }] });
    assert.equal(identified.profitability.totals.known_operating_expenses_cents, 8000);
    assert.equal(identified.profitability.expenseSelectionRows.filter(row => row.sourceId === 'expense2').length, 0);
  });
  test('returned RTM funding reduces unexplained amount without duplicate bank cash', () => {
    const transfer = wire('wire', 100, [40]);
    transfer.lifetime_refund_rows = [{ id: 'return', incoming_line: 'refund', amount: 20, date: '2026-12-01' }];
    const r = report({ raw_bank_transactions: [bank('wire', -100, '2026-11-12'), bank('refund', 20, '2026-12-01')],
      spending: { party_funds: [{ party: 'RTM', transfers: [transfer] }] } });
    assert.equal(r.cash.wireGroups[0].uncategorized_cents, 4000);
    assert.equal(r.cash.wireGroups[0].refunded_cents, 2000);
    assert.equal(r.cash.totals.bank_net_cents, -8000);
    assert.equal(r.cash.groups.reduce((n, g) => n + g.cents, 0), -8000);
  });
  test('existing managed-sales receipts and KTC invoice drills do not prove NextTrade earned sales', () => {
    const r = report({
      invoices: { invoiced: 20000, collected: 5000 },
      drills: { invoiced: [{ invoice_id: 'inv-1', date: '2026-11-05', amount: 20000, source: 'Invoice dated in period' }] },
      paid_comparison: comparison({
        managed_sales_receipts: { rows: [{ id: 'managed-bank-receipt', date: '2026-12-02', cents: 500000,
          source_company: 'NextTrade', category: 'nextrade_managed_sales' }] },
        managed_sales_balance: { from: opts.from, to: opts.to, opening: 0, receipts: 500000, remitted: 0, closing: 500000 },
      }),
    }, { includeNexttradeSales: true });
    assert.equal(totals(r).revenue_cents, 2000000);
    assert.equal(totals(r).nexttrade_sales_cents, null);
    assert.equal(totals(r).operating_result_cents, null);
    assert.ok(r.monthly.every(month => month.profitability.nexttrade_sales_cents === null));
    assert.equal(r.cash.totals.known_nexttrade_receipts_cents, 500000);
    assert.equal(r.profitability.rows.some(row => row.sourceType === 'nexttrade_sale'), false);
    assert.ok(has(r, 'nexttrade_sales_unavailable'));
  });
  console.log('\n' + count + ' synthetic profitability/cash-flow tests passed. No production completeness claim.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });

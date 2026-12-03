// Synthetic fixtures only. No network, database, or production coverage claims.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function main() {
  const moduleUrl = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
  let source = fs.readFileSync(path.join(__dirname, '../src/lib/profitability-cash-flow.js'), 'utf8');
  for (const name of ['profitability-report-selections', 'party-funds']) {
    source = source.replace("'./" + name + "'", JSON.stringify(moduleUrl(fs.readFileSync(path.join(__dirname, '../src/lib/' + name + '.js'), 'utf8'))));
  }
  const { buildProfitabilityCashFlow: build } = await import(moduleUrl(source));
  let count = 0;
  const test = (name, run) => { run(); count++; console.log('PASS ' + name); };
  const coverage = (cents = 80000, extra = {}) => ({ id: 'cost-allocation', bill_id: 'bill', currency: 'USD', represented_cents: cents, ...extra });
  const cell = (extra = {}) => ({ invoice_id: 'invoice', line_id: 'line', invoice_date: '2026-11-05',
    invoice: 'DISPLAY-NAME', release: 'DISPLAY-RELEASE', currency: 'USD', goods_revenue: 20000, transport_revenue: 0,
    base_cost: 0, commission: 0, inbound_allowance: 800, brokerage: 0, bonded: 0, trucking_cost: 0, freight_cost: 0,
    goods_profit: 19200, transport_profit: 0, profit: 19200, cost_method: 'manual',
    rtm_cost_coverage: { inbound_allowance: [coverage()] }, ...extra });
  const bill = (extra = {}) => ({ id: 'bill', currency: 'USD', total_amount: 1000, category: 'freight',
    bill_date: '2026-11-02', record_status: 'active', validation_status: 'pending', ...extra });
  const bank = (id = 'wire', amount = 1000) => ({ id, amount_abs: amount, direction: 'out',
    posted_date: '2026-11-10', date: '2026-11-10', iso_currency: 'USD', third_party_payer: 'RTM', classification: 'vendor_payment' });
  const transfer = (id = 'wire', amount = 1000, extra = {}) => ({ id, lifetime_rows: [
    { payment_id: 'payment-' + id, bill_id: 'bill', portion: amount, bill_total: 1000 }], lifetime_fee_rows: [], approved_bill_rows: [], ...extra });
  const input = ({ cells = [cell()], bills = [bill()], banks = [bank()], transfers = [transfer()], profitability = {} } = {}) => ({
    profitability: { ok: true, reviewed_costs_only: true, can_see_margin: true, cells, ...profitability },
    periods: [{ from: '2026-11-01', to: '2026-11-30', stats: { ok: true, rows_visible: true, raw_bills: bills,
      raw_bank_transactions: banks, bill_payment_links: [], spending: { party_funds: [{ party: 'RTM', transfers }] } } }],
  });
  const run = (changes = {}, options = {}) => build(input(changes), { from: '2026-11-01', to: '2026-11-30', ...options });
  const wire = r => r.cash.wireGroups[0];
  const part = r => wire(r).rows.find(row => row.bill_id === 'bill');
  const total = r => r.profitability.totals;
  const cash = r => r.cash.totals.bank_payments_cents;

  test('unreviewed to validated preserves represented estimate, residual and cash', () => {
    const pending = run(), validated = run({ bills: [bill({ validation_status: 'validated' })] });
    for (const r of [pending, validated]) {
      assert.equal(wire(r).provisional_fee_cents, 20000);
      assert.equal(wire(r).cost_overlap_cents, 80000);
      assert.equal(total(r).known_operating_result_cents, 1900000);
      assert.equal(cash(r), 100000);
      assert.equal(part(r).funding_not_represented_cents, 20000);
      assert.equal(part(r).cost_coverage_status, 'partial');
    }
    assert.equal(wire(pending).validated_fee_reduction_cents, 0);
    assert.equal(wire(pending).provisional_overlap_reduction_cents, 80000);
    assert.equal(wire(validated).validated_fee_reduction_cents, 80000);
    assert.equal(wire(validated).provisional_overlap_reduction_cents, 0);
    assert.equal(pending.profitability.rows.find(r => r.category === 'inbound_allowance').status, 'estimate');
  });
  test('partial operating bill funding never erases the real unfunded expense', () => {
    for (const category of ['rent', 'professional_fees']) for (const validation_status of ['pending', 'validated']) {
      const r = run({ cells: [], bills: [bill({ category, validation_status })], banks: [bank('wire', 400)], transfers: [transfer('wire', 400)] });
      assert.equal(total(r).operating_expenses_cents, 100000);
      assert.equal(r.profitability.rows.find(row => row.id === 'bill:bill').cents, 100000);
      assert.equal(part(r).bill_unfunded_cents, 60000);
      assert.equal(wire(r).provisional_fee_cents, 0);
      assert.equal(cash(r), 40000);
    }
  });
  test('10000 funding explains 6000 order cost, 2000 office cost, 2000 remainder', () => {
    const r = run({ cells: [cell({ inbound_allowance: 6000, rtm_cost_coverage: { inbound_allowance: [coverage(600000)] } })],
      bills: [bill({ total_amount: 6000 }), bill({ id: 'office', total_amount: 2000, category: 'office' })], banks: [bank('wire', 10000)],
      transfers: [transfer('wire', 6000, { lifetime_rows: [
        { payment_id: 'order-payment', bill_id: 'bill', portion: 6000, bill_total: 6000 },
        { payment_id: 'office-payment', bill_id: 'office', portion: 2000, bill_total: 2000 }] })] });
    assert.equal(wire(r).provisional_fee_cents, 200000);
    assert.equal(total(r).operating_expenses_cents, 400000);
    assert.equal(total(r).shipment_cost_cents, 600000);
    assert.equal(cash(r), 1000000);
  });
  test('another bill on another order cannot reduce this funding', () => {
    const r = run({ cells: [cell({ invoice_id: 'other-order', rtm_cost_coverage: { inbound_allowance: [coverage(80000, { bill_id: 'other-bill' })] } })] });
    assert.equal(wire(r).cost_overlap_cents, 0);
    assert.equal(wire(r).provisional_fee_cents, 100000);
  });
  test('same bill allocations across orders and periods reserve only their own amounts', () => {
    const a = cell({ inbound_allowance: 300, rtm_cost_coverage: { inbound_allowance: [coverage(30000)] } });
    const b = cell({ invoice_id: 'other', line_id: 'other-line', invoice_date: '2026-10-05', inbound_allowance: 200,
      rtm_cost_coverage: { inbound_allowance: [coverage(20000, { id: 'second-cost' })] } });
    const r = run({ cells: [a, b] });
    assert.equal(total(r).shipment_cost_cents, 30000);
    assert.equal(wire(r).cost_overlap_cents, 50000);
    assert.equal(wire(r).provisional_fee_cents, 50000);
    assert.equal(part(r).cost_coverage.find(a => a.id === 'second-cost').outside_period, true);
    const restricted = run({ cells: [a, b], profitability: { window_floor: '2026-11-01' } });
    assert.equal(wire(restricted).cost_overlap_cents, 30000);
    assert.equal(JSON.stringify(restricted).includes('second-cost'), false);
  });
  test('vague vendor, release, and bill references do not prove an overlap amount', () => {
    const r = run({ cells: [cell({ rtm_cost_coverage: undefined, cost_review: { inbound_allowance: { status: 'unreviewed', bill_ids: ['bill'] } },
      cost_evidence: { inbound_allowance: { bills: [{ bill_id: 'bill', vendor: 'Skeen' }] } } })], bills: [bill({ vendor_name: 'Skeen', release_number: 'DISPLAY-RELEASE' })] });
    assert.equal(wire(r).provisional_fee_cents, 100000);
    assert.equal(wire(r).cost_overlap_cents, 0);
    assert.equal(total(r).shipment_cost_cents, 80000);
  });
  test('unknown and disputed historical component amounts cannot become coverage', () => {
    const historical = cell({ invoice_date: '2026-10-05', cost_coverage: { inbound_allowance: {
      estimate_cents: 80000, currency: 'CAD', allocations: [] } } });
    assert.equal(wire(run({ cells: [historical] })).cost_overlap_cents, 0);
    const disputed = cell({ invoice_date: '2026-10-05', cost_review: { inbound_allowance: { status: 'disputed' } } });
    assert.equal(wire(run({ cells: [disputed] })).cost_overlap_cents, 0);
  });
  test('report exclusion reserves the physical allocation without redistributing it', () => {
    const r = run({}, { reportSelections: [{ basis: 'profitability', month: '2026-11', currency: 'USD', revision: 1,
      decisions: { items: { 'sales:invoice:invoice': { included: false, revision: 1 } } } }] });
    assert.equal(total(r).shipment_cost_cents, 0);
    assert.equal(wire(r).cost_overlap_cents, 80000);
    assert.equal(part(r).cost_coverage[0].report_excluded, true);
    assert.equal(cash(r), 100000);
  });
  test('refunds and explicit fees reconcile separately from represented bill costs', () => {
    const t = transfer('wire', 600, { lifetime_fee_rows: [{ id: 'fee', amount: 50 }],
      lifetime_refund_rows: [{ id: 'refund', incoming_line: 'refund-bank', amount: 100, date: '2026-11-12' }] });
    const refund = { ...bank('refund-bank', 100), direction: 'in' };
    const r = run({ transfers: [t], banks: [bank(), refund] });
    assert.equal(wire(r).cost_overlap_cents, 60000);
    assert.equal(wire(r).provisional_fee_cents, 25000);
    assert.equal(wire(r).fee_cents, 5000);
    assert.equal(total(r).operating_expenses_cents, 30000);
    assert.equal(r.cash.totals.bank_net_cents, -90000);
  });
  test('cost allocation retries deduplicate; identity conflicts block all affected coverage', () => {
    const r = run({ cells: [cell({ rtm_cost_coverage: { inbound_allowance: [coverage(), coverage()] } }), cell()] });
    assert.equal(wire(r).cost_overlap_cents, 80000);
    for (const extra of [{ represented_cents: 70000 }, { bill_id: 'different' }]) {
      const conflict = run({ cells: [cell({ rtm_cost_coverage: { inbound_allowance: [coverage(), coverage(80000, extra)] } })] });
      assert.equal(wire(conflict).cost_overlap_cents, 0);
      assert.ok(conflict.warnings.some(w => w.code === 'rtm_cost_coverage_conflict'));
    }
  });
  test('invalid, reversed, or foreign-currency cost coverage never reduces funding', () => {
    for (const extra of [{ id: null }, { represented_cents: -1 }, { represented_cents: 80001 }, { currency: 'CAD' }, { reversed: true }, { disputed: true }]) {
      const r = run({ cells: [cell({ rtm_cost_coverage: { inbound_allowance: [coverage(80000, extra)] } })] });
      assert.equal(wire(r).cost_overlap_cents, 0);
      assert.equal(wire(r).provisional_fee_cents, 100000);
    }
  });
  test('duplicate payments do not repeat reductions; conflicting duplicates are unresolved', () => {
    const t = transfer(); t.lifetime_rows.push({ ...t.lifetime_rows[0] });
    assert.equal(wire(run({ transfers: [t] })).cost_overlap_cents, 80000);
    t.lifetime_rows[1].portion = 500;
    const r = run({ transfers: [t] });
    assert.equal(wire(r).provisional_fee_cents, null);
    assert.equal(cash(r), 100000);
    const copy = transfer('other'); copy.lifetime_rows[0].payment_id = 'payment-wire';
    const cross = run({ banks: [bank(), bank('other')], transfers: [transfer(), copy] });
    assert.ok(cross.cash.wireGroups.every(w => w.provisional_fee_cents === null));
  });
  test('separate partial payments share one coverage budget independent of input ordering', () => {
    const changes = { banks: [bank('a', 500), bank('b', 500)], transfers: [transfer('a', 500), transfer('b', 500)] };
    const r = run(changes);
    assert.deepEqual(r.cash.wireGroups.map(w => w.cost_overlap_cents), [50000, 30000]);
    assert.deepEqual(r.cash.wireGroups.map(w => w.provisional_fee_cents), [0, 20000]);
    assert.deepEqual(run({ ...changes, transfers: [...changes.transfers].reverse() }).cash.wireGroups, r.cash.wireGroups);
    assert.equal(cash(r), 100000);
  });
  test('multiple payments exceeding the payable remain unresolved', () => {
    const r = run({ banks: [bank('a', 600), bank('b', 600)], transfers: [transfer('a', 600), transfer('b', 600)] });
    assert.ok(r.cash.wireGroups.every(w => w.provisional_fee_cents === null));
    assert.equal(cash(r), 120000);
  });
  test('reversed funding, disputed and inactive bills do not generate overlap relief', () => {
    for (const extra of [{ reversed: true }, { voided: true }, { status: 'cancelled' }]) {
      const t = transfer(); Object.assign(t.lifetime_rows[0], extra);
      const r = run({ transfers: [t] });
      assert.equal(wire(r).cost_overlap_cents, 0);
      assert.equal(wire(r).provisional_fee_cents, 100000);
      assert.equal(cash(r), 100000);
    }
    for (const extra of [{ disputed: true }, { record_status: 'void' }, { bill_type: 'credit_note' }]) {
      assert.equal(wire(run({ bills: [bill(extra)] })).provisional_fee_cents, 100000);
    }
  });
  test('approved allocation remains payment-pending and never pretends to validate a bill', () => {
    const r = run({ transfers: [transfer('wire', 1000, { lifetime_rows: [], approved_bill_rows: [{ id: 'approval', bill_id: 'bill', portion: 1000 }] })] });
    assert.equal(wire(r).allocated_cents, 0);
    assert.equal(wire(r).approved_pending_cents, 100000);
    assert.equal(part(r).status, 'approved_payment_pending');
    assert.equal(part(r).reduces_professional_fees, false);
    assert.equal(wire(r).provisional_overlap_reduction_cents, 80000);
    assert.equal(cash(r), 100000);
  });
  test('Skeen typed, linked and billed cents remain separate evidence', () => {
    const r = run({ cells: [cell({ inbound_allowance: 13447.25, rtm_cost_coverage: { inbound_allowance: [coverage(1344725)] } })],
      bills: [bill({ total_amount: 13447.46 })], banks: [bank('wire', 13447.36)], transfers: [transfer('wire', 13447.36)] });
    assert.equal(wire(r).sent_cents, 1344736);
    assert.equal(wire(r).allocated_cents, 1344736);
    assert.equal(wire(r).cost_overlap_cents, 1344725);
    assert.equal(wire(r).provisional_fee_cents, 11);
    assert.equal(part(r).bill_total_cents, 1344746);
    assert.equal(part(r).bill_unfunded_cents, 10);
    assert.equal(cash(r), 1344736);
  });
  test('overfunded breakdown preserves its negative residual evidence without coercion', () => {
    const r = run({ bills: [bill({ total_amount: 13447.46 })], banks: [bank('wire', 13447.25)], transfers: [transfer('wire', 13447.36)] });
    assert.equal(wire(r).funding_balance_cents, -11);
    assert.equal(wire(r).provisional_fee_cents, null);
    assert.equal(cash(r), 1344725);
  });
  test('goods-only funded remainder is not fees and does not claim physical stock without quantities', () => {
    for (const validation_status of ['pending', 'validated']) {
      const r = run({ bills: [bill({ bill_type: 'goods', category: 'cost_of_goods', validation_status, total_amount: 10000 })],
        cells: [cell({ base_cost: 6000, inbound_allowance: 0, goods_profit: 14000, profit: 14000,
          rtm_cost_coverage: { base_cost: [coverage(600000)] } })], banks: [bank('wire', 10000)],
        transfers: [transfer('wire', 10000, { lifetime_rows: [{ payment_id: 'payment-wire', bill_id: 'bill', portion: 10000, bill_total: 10000 }] })] });
      assert.equal(wire(r).provisional_fee_cents, 0);
      assert.equal(wire(r).cost_overlap_cents, 600000);
      assert.equal(wire(r).inventory_funding_cents, 400000);
      assert.equal(part(r).inventory_funding_sources[0].status, 'goods_classification_review');
      assert.equal(total(r).known_operating_result_cents, 1400000);
      assert.equal(cash(r), 1000000);
    }
  });
  test('funding chronology not wire ids determines monthly residuals', () => {
    for (const [june, july] of [['a-june', 'b-july'], ['z-june', 'a-july']]) {
      const banks = [{ ...bank(june, 1000), posted_date: '2026-06-05', date: '2026-06-04' },
        { ...bank(july, 500), posted_date: '2026-07-08', date: '2026-06-01' }];
      const transfers = [transfer(july, 500), transfer(june, 1000)];
      const periods = [['2026-06-01', '2026-06-30'], ['2026-07-01', '2026-07-31'], ['2026-06-01', '2026-07-31']];
      const reports = periods.map(([from, to]) => {
        const data = input({ cells: [cell({ invoice_date: '2026-06-10', inbound_allowance: 1000,
          rtm_cost_coverage: { inbound_allowance: [coverage(100000)] } })], bills: [bill({ total_amount: 1500, bill_date: '2026-06-02' })],
          banks: banks.filter(b => b.posted_date >= from && b.posted_date <= to), transfers });
        data.periods[0].stats.rtm_funding_bank = banks.filter(b => b.posted_date < from || b.posted_date > to);
        data.periods[0].stats.spending.party_funds[0].transfers.forEach(t => t.lifetime_rows[0].bill_total = 1500);
        return build(data, { from, to });
      });
      assert.equal(wire(reports[0]).provisional_fee_cents, 0);
      assert.equal(wire(reports[1]).provisional_fee_cents, 50000);
      assert.deepEqual(reports[2].cash.wireGroups.map(w => [w.id, w.provisional_fee_cents]), [[june, 0], [july, 50000]]);
      assert.equal(cash(reports[0]) + cash(reports[1]), cash(reports[2]));
    }
  });
  test('restricted margins cannot reconstruct cost coverage; input is never mutated', () => {
    const data = input(), before = JSON.stringify(data);
    build(data, { from: '2026-11-01', to: '2026-11-30' });
    assert.equal(JSON.stringify(data), before);
    const r = run({ profitability: { can_see_margin: false } });
    assert.equal(wire(r).cost_overlap_cents, 0);
    assert.equal(JSON.stringify(r).includes('cost-allocation'), false);
  });
  console.log('\n' + count + ' isolated RTM overlap tests passed. Synthetic data only.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });

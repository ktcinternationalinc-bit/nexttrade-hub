// Synthetic engine/drilldown tests only: no UI, network, database or file writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function main() {
  const selections = 'data:text/javascript;base64,' + Buffer.from(fs.readFileSync(path.join(__dirname, '../src/lib/profitability-report-selections.js'), 'utf8')).toString('base64');
  const funds = 'data:text/javascript;base64,' + Buffer.from(fs.readFileSync(path.join(__dirname, '../src/lib/party-funds.js'), 'utf8')).toString('base64');
  const load = name => import('data:text/javascript;base64,' + Buffer.from(fs.readFileSync(path.join(__dirname, '../src/lib/', name), 'utf8')
    .replace("'./profitability-report-selections'", JSON.stringify(selections)).replace("'./party-funds'", JSON.stringify(funds))).toString('base64'));
  const { buildProfitabilityCashFlow: build } = await load('profitability-cash-flow.js');
  const { metricDrilldown, categoryTarget } = await load('profitability-cash-drilldown.js');
  const invoice = (extra = {}) => ({ id: 'nt-invoice-1', source_key: 'wave:invoice:1', company_id: 'NEXTRADE_BOOKS',
    source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21', invoice_number: 'NT-100', invoice_date: '2026-06-01',
    customer: 'NextTrade customer', currency: 'USD', status: 'SENT', subtotal: 100, tax: 8, total: 108, included: true, revision: 1,
    line_items: [{ id: 'a', description: 'Blue fabric', quantity: 2, unit_price: 30, amount: 60 },
      { id: 'b', description: 'Delivery', quantity: 1, unit_price: 40, amount: 40 }], ...extra });
  const input = (invoices, stats = {}, profitability = {}) => ({ profitability: { reviewed_costs_only: true, cost_coverage_verified: true, cells: [{
    invoice_id: 'ktc-invoice', line_id: 'ktc-line', invoice_date: '2026-06-10', goods_revenue: 500, transport_revenue: 0,
    base_cost: 100, commission: 0, inbound_allowance: 0, brokerage: 0, bonded: 0, trucking_cost: 0, freight_cost: 0,
    goods_profit: 400, transport_profit: 0, profit: 400,
  }], ...profitability }, periods: [{ from: '2026-05-01', to: '2026-07-31', stats: {
    raw_bank_transactions: [], raw_bills: [], bill_payment_links: [], nexttrade_expense_sources: [],
    nexttrade_invoice_sources: invoices, nexttrade_invoices_available: true, ...stats,
  } }] });
  const options = { from: '2026-05-01', to: '2026-07-31', includeNexttradeSales: true };
  const run = (invoices, opts = {}, stats = {}, profitability = {}) => build(input(invoices, stats, profitability), { ...options, ...opts });
  const totals = report => report.profitability.totals;
  const rows = report => report.profitability.rows.filter(row => row.sourceType === 'nexttrade_invoice_line');
  const warning = (report, code) => report.warnings.some(item => item.code === code);
  let count = 0;
  const test = (name, fn) => { fn(); count++; console.log('PASS ' + name); };

  test('selected two-line subtotal excludes tax and preserves source descriptions, identity and owner', () => {
    const report = run([invoice()]);
    const detail = metricDrilldown(report, 'profitability', 'nexttrade_sales_cents');
    assert.equal(totals(report).nexttrade_sales_cents, 10000);
    assert.equal(totals(report).known_nexttrade_sales_cents, 10000);
    assert.equal(totals(report).total_sales_cents, 60000);
    assert.equal(totals(report).known_total_sales_cents, 60000);
    const salesDetail = metricDrilldown(report, 'profitability', 'total_sales_cents');
    assert.deepEqual(salesDetail.components.map(c => c.key), ['goods_revenue_cents', 'transport_revenue_cents', 'nexttrade_sales_cents']);
    assert.equal(salesDetail.components.reduce((n, c) => n + c.value, 0), 60000);
    assert.equal(totals(report).nexttrade_product_cost_cents, null);
    assert.equal(totals(report).nexttrade_order_profit_cents, null);
    assert.equal(totals(report).known_nexttrade_product_cost_cents, 0);
    assert.equal(totals(report).known_nexttrade_order_profit_cents, 0);
    assert.equal(totals(report).shipment_cost_cents, null);
    assert.equal(totals(report).known_shipment_cost_cents, 10000);
    assert.equal(totals(report).shipment_profit_cents, null);
    assert.equal(totals(report).known_shipment_profit_cents, 40000);
    assert.equal(totals(report).operating_result_cents, null);
    assert.equal(totals(report).known_operating_result_cents, 40000);
    const uncosted = report.profitability.rows.filter(row => row.sourceType === 'nexttrade_product_cost');
    assert.equal(uncosted.length, 2);
    assert(uncosted.every(row => row.included && row.cents === null && row.order_profit_cents === null && row.financial_unknown));
    assert(warning(report, 'nexttrade_product_cost_missing'));
    assert.deepEqual(detail.rows.map(row => [row.description, row.contribution_cents]), [['Blue fabric', 6000], ['Delivery', 4000]]);
    assert.equal(detail.subtotal, 10000); assert.equal(detail.matches, true);
    for (const row of rows(report)) {
      assert.equal(row.company, 'NextTrade'); assert.equal(row.legal_owner, 'NextTrade');
      assert.equal(row.ref, 'NT-100'); assert.equal(row.who, 'NextTrade customer');
      assert.equal(row.nextrade_invoice_id, 'nt-invoice-1'); assert.equal(row.invoice_id, undefined);
      assert.equal(row.invoice_tax_cents, 800); assert.equal(row.invoice_total_cents, 10800);
      assert.equal(categoryTarget(row, { nexttrade: true, bill: true, bank: true }), null);
    }
  });
  test('June 1 is inclusive; report range and monthly drilldowns follow invoice date', () => {
    const report = run([invoice({ invoice_date: '2026-05-31' }), invoice({ id: 'june', source_key: 'june' }),
      invoice({ id: 'july', source_key: 'july', invoice_date: '2026-07-01' }), invoice({ id: 'aug', source_key: 'aug', invoice_date: '2026-08-01' })]);
    assert.equal(totals(report).nexttrade_sales_cents, 20000);
    assert.deepEqual(report.monthly.map(m => m.profitability.nexttrade_sales_cents), [0, 10000, 10000]);
    const may = metricDrilldown(report, 'profitability', 'nexttrade_sales_cents', '2026-05');
    assert.equal(may.rows.length, 0); assert.equal(may.excluded.length, 2);
    assert.match(may.excluded[0].reason, /June 1/);
    assert.equal(metricDrilldown(report, 'profitability', 'nexttrade_sales_cents', '2026-06').subtotal, 10000);
    assert(!JSON.stringify(report).includes('"nextrade_invoice_id":"aug"'));
    assert.equal(totals(run([invoice()], { from: '2026-06-02' })).nexttrade_sales_cents, 0);
  });
  test('switch and selection are independent of NextTrade expenses and KTC totals', () => {
    const base = run([], { includeNexttradeSales: false });
    for (const includeKtc of [false, true]) for (const includeNexttrade of [false, true]) for (const includeNexttradeSales of [false, true]) {
      const report = run([invoice(), invoice({ id: 'off', source_key: 'off', included: false })], { includeKtc, includeNexttrade, includeNexttradeSales });
      const expected = includeNexttradeSales ? 10000 : 0;
      assert.equal(totals(report).nexttrade_sales_cents, expected);
      assert.equal(totals(report).total_sales_cents, 50000 + expected);
      assert.equal(totals(report).operating_result_cents, includeNexttradeSales ? null : 40000);
      assert.equal(totals(report).known_operating_result_cents, 40000);
      assert.equal(totals(report).nexttrade_product_cost_cents, includeNexttradeSales ? null : 0);
      assert.equal(totals(report).nexttrade_order_profit_cents, includeNexttradeSales ? null : 0);
      assert.equal(totals(report).shipment_cost_cents, includeNexttradeSales ? null : 10000);
      assert.equal(totals(report).shipment_profit_cents, includeNexttradeSales ? null : 40000);
      assert.equal(totals(report).known_shipment_cost_cents, 10000);
      assert.equal(totals(report).known_shipment_profit_cents, 40000);
      for (const field of ['revenue_cents', 'goods_revenue_cents', 'transport_revenue_cents', 'ktc_order_cost_cents', 'ktc_order_profit_cents']) {
        assert.equal(totals(report)[field], totals(base)[field], field);
      }
      const detail = metricDrilldown(report, 'profitability', 'nexttrade_sales_cents');
      assert.equal(detail.subtotal, expected); assert.equal(detail.matches, true);
      assert.equal(detail.excluded.length, includeNexttradeSales ? 2 : 4);
    }
  });
  test('void/deleted/cancelled invoices stay excluded; explicit draft selection is provisional', () => {
    for (const status of ['VOID', 'VOIDED', 'DELETED', 'CANCELLED', 'CANCELED']) {
      const report = run([invoice({ status })]);
      assert.equal(totals(report).nexttrade_sales_cents, 0);
      assert.equal(metricDrilldown(report, 'profitability', 'nexttrade_sales_cents').excluded.length, 2);
    }
    const report = run([invoice({ status: 'DRAFT' })]);
    assert.equal(totals(report).nexttrade_sales_cents, 10000);
    assert.equal(totals(report).provisional, true);
    assert(warning(report, 'nexttrade_draft_selected'));
    assert.equal(rows(report)[0].status, 'draft_provisional');
    assert(!warning(run([invoice({ status: 'DRAFT', included: false })]), 'nexttrade_draft_selected'));
  });
  test('native currencies stay separate and foreign invoice amounts are never converted', () => {
    const invoices = [invoice(), invoice({ id: 'cad', source_key: 'cad', currency: 'CAD' })];
    for (const currency of ['USD', 'CAD', 'EUR']) {
      const report = run(invoices, { currency });
      const detail = metricDrilldown(report, 'profitability', 'nexttrade_sales_cents');
      assert.equal(detail.subtotal, currency === 'EUR' ? 0 : 10000);
      assert(detail.rows.every(row => row.currency === currency));
      assert(detail.excluded.every(row => row.currency !== currency));
      assert.equal(detail.matches, true);
    }
  });
  test('malformed selected invoices cannot inflate totals or silently become zero', () => {
    for (const bad of [{ subtotal: 99, total: 107 }, { tax: 9 }, { line_items: [] },
      { line_items: [{ description: 'Missing amount', amount: null }] }, { total: Infinity }]) {
      const report = run([invoice(), invoice({ ...bad, id: 'bad', source_key: 'bad' })]);
      assert.equal(totals(report).nexttrade_sales_cents, null);
      assert.equal(totals(report).total_sales_cents, null);
      assert.equal(totals(report).known_total_sales_cents, 60000);
      assert.equal(totals(report).known_nexttrade_sales_cents, 10000);
      assert.equal(totals(report).operating_result_cents, null);
      const detail = metricDrilldown(report, 'profitability', 'nexttrade_sales_cents');
      assert.equal(detail.subtotal, 10000); assert(detail.unknown.length > 0);
      assert(warning(report, 'nexttrade_invoice_invalid'));
      assert.equal(totals(run([invoice({ ...bad, included: false })])).nexttrade_sales_cents, 0);
    }
  });
  test('empty successful store is an incomplete-coverage zero; failed or restricted reads stay unknown', () => {
    const empty = run([]);
    assert.equal(totals(empty).nexttrade_sales_cents, 0);
    assert(warning(empty, 'nexttrade_invoices_empty')); assert(warning(empty, 'nexttrade_invoice_coverage_unverified'));
    assert.equal(empty.coverage.complete, false);
    for (const stats of [{ nexttrade_invoices_available: false }, { nexttrade_invoices_available: undefined }, { rows_visible: false }, { ok: false }]) {
      const report = run([invoice()], {}, stats);
      assert.equal(totals(report).nexttrade_sales_cents, null);
      assert.equal(totals(report).known_nexttrade_sales_cents, null);
      assert.equal(rows(report).length, 0); assert(warning(report, 'nexttrade_sales_unavailable'));
    }
    assert.equal(rows(run([invoice()], {}, {}, { revenue_hidden: true })).length, 0);
  });
  test('foreign company/source rows cannot enter the NextTrade overlay', () => {
    const report = run([invoice({ company_id: 'KTC' }), invoice({ source_business_id: 'other-source' })]);
    assert.equal(rows(report).length, 0); assert.equal(totals(report).nexttrade_sales_cents, 0);
  });
  test('reimport revision is not an amount; repeated source snapshots count once and conflicts fail closed', () => {
    const source = invoice();
    const report = run([source, structuredClone(source)]);
    assert.equal(totals(report).nexttrade_sales_cents, 10000); assert.equal(rows(report).length, 2);
    assert.equal(totals(run([invoice({ revision: 27 })])).nexttrade_sales_cents, 10000);
    const conflicting = run([source, invoice({ subtotal: 101, total: 109 })]);
    assert.equal(totals(conflicting).nexttrade_sales_cents, null);
    assert(warning(conflicting, 'nexttrade_invoice_invalid'));
  });
  test('invoices never create cash; bank receipts alone never become invoice revenue', () => {
    const bank = { id: 'receipt', account_id: 'nt-bank', date: '2026-06-05', posted_date: '2026-06-05',
      amount_abs: 108, direction: 'in', iso_currency: 'USD' };
    const stats = { raw_bank_transactions: [bank] };
    const before = run([], {}, stats), after = run([invoice()], {}, stats);
    assert.deepEqual(after.cash, before.cash);
    assert.equal(after.cash.totals.bank_receipts_cents, 10800);
    assert.equal(totals(before).nexttrade_sales_cents, 0);
    const data = input([invoice()]); const snapshot = structuredClone(data);
    build(data, options); assert.deepEqual(data, snapshot);
  });
  test('total sales includes billed shipping once; uncosted NT sales preserve only known KTC profit', () => {
    const data = input([invoice(), invoice({ id: 'july', source_key: 'july', invoice_date: '2026-07-01' })]);
    Object.assign(data.profitability.cells[0], { transport_revenue: 50, transport_profit: 20, trucking_cost: 30, profit: 420 });
    const report = build(data, options);
    assert.equal(totals(report).total_sales_cents, 75000);
    assert.equal(totals(report).operating_result_cents, null);
    assert.equal(totals(report).known_operating_result_cents, 42000);
    assert.equal(totals(report).ktc_order_profit_cents, 42000);
    assert.equal(totals(report).nexttrade_order_profit_cents, null);
    assert.deepEqual(report.monthly.map(m => m.profitability.total_sales_cents), [0, 65000, 10000]);
    assert.deepEqual(report.monthly.map(m => m.profitability.shipment_profit_cents), [0, null, null]);
    assert.deepEqual(report.monthly.map(m => m.profitability.known_shipment_profit_cents), [0, 42000, 0]);
    for (const month of ['2026-05', '2026-06', '2026-07']) {
      const detail = metricDrilldown(report, 'profitability', 'total_sales_cents', month);
      assert.equal(detail.components.reduce((n, c) => n + c.value, 0), detail.value);
    }
  });
  test('known NT profit requires a costed line; full costs restore combined profit without counting sales twice', () => {
    const source = invoice();
    const cost = (index, costCents) => ({ invoice_id: source.id, source_key: source.source_key, revision: source.revision,
      line_index: index, line_id: source.line_items[index].id, invoice_date: source.invoice_date, currency: source.currency,
      description: source.line_items[index].description, source_line_amount_cents: Math.round(source.line_items[index].amount * 100),
      eligible: true, cost_cents: costCents, reason: null, allocations: [],
      cost_evidence: { method: 'typed_effective_cost', estimate: true, bills: [], allocations: [] } });
    const partial = run([source], {}, {}, { nexttrade_product_costs: [cost(0, 2000)] });
    assert.equal(totals(partial).nexttrade_sales_cents, 10000);
    assert.equal(totals(partial).nexttrade_product_cost_cents, null);
    assert.equal(totals(partial).known_nexttrade_product_cost_cents, 2000);
    assert.equal(totals(partial).nexttrade_order_profit_cents, null);
    assert.equal(totals(partial).known_nexttrade_order_profit_cents, 4000);
    assert.equal(totals(partial).known_shipment_cost_cents, 12000);
    assert.equal(totals(partial).shipment_profit_cents, null);
    assert.equal(totals(partial).operating_result_cents, null);
    assert.equal(totals(partial).known_operating_result_cents, 44000);
    const complete = run([source], {}, {}, { nexttrade_product_costs: [cost(0, 2000), cost(1, 1000)] });
    assert.equal(totals(complete).nexttrade_product_cost_cents, 3000);
    assert.equal(totals(complete).nexttrade_order_profit_cents, 7000);
    assert.equal(totals(complete).shipment_cost_cents, 13000);
    assert.equal(totals(complete).shipment_profit_cents, 47000);
    assert.equal(totals(complete).operating_result_cents, 47000);
    assert.equal(totals(complete).known_operating_result_cents, 47000);
    assert.equal(totals(complete).total_sales_cents, 60000);
    assert.deepEqual(complete.cash, partial.cash);
  });
  console.log('\n' + count + ' NextTrade invoice engine/drilldown tests passed. Synthetic coverage only.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });

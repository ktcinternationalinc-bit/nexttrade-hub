// No live data or network. Exercise bill/payment month boundaries, access
// failures and current-month cutoffs through the same helpers as the report.
require('sucrase/register');
var assert = require('assert').strict;
var pay = require('../src/lib/stock-bill-payments');
var stock = require('../src/lib/stock-in-out');
var server = require('../src/lib/stock-in-out-server');
var { payrollFilteredDb } = require('../src/lib/payroll-bills');

var months = ['2026-06', '2026-07'];
var bill = { id: 'goods', currency: 'USD', record_status: 'active', bill_type: 'supplier', shipment_direction: 'inbound', bill_date: '2026-05-31' };
var goods = { bill_id: 'goods', line_kind: 'item', qty: 25, unit: 'YD', amount: 50 };
var fee = { bill_id: 'goods', line_kind: 'charge', qty: 1, amount: 10 };
var billIds = pay.inboundGoodsBillIds([
  bill, { ...bill, id: 'service' }, { ...bill, id: 'eur', currency: 'EUR' },
  { ...bill, id: 'void', record_status: 'void' }, { ...bill, id: 'out', shipment_direction: 'outbound' }
], [goods, fee, { ...fee, bill_id: 'service' }, ...['eur', 'void', 'out'].map(id => ({ ...goods, bill_id: id }))]);
assert.deepEqual(billIds, ['goods']);

var basePay = { bill_id: 'goods', paid_date: '2026-06-25', amount: '20.01', voided: false, bank_transaction_id: 'bank' };
var bank = { id: 'bank', account_id: 'checking', date: '2026-06-24', iso_currency: 'USD', direction: 'out', pending: false };
var bankChanges = [{ id: 'pending', pending: true }, { id: 'private', account_id: 'hidden' }, { id: 'foreign', iso_currency: 'EGP' },
  { id: 'duplicate', review_status: 'duplicate' }, { id: 'refund', direction: 'in' }, { id: 'future', date: '2026-07-31' }];
var banks = [bank, ...bankChanges.map(change => ({ ...bank, ...change }))];
var pays = [basePay, { ...basePay, paid_date: '2026-07-02', amount: '39.99' },
  ...[{ voided: true }, { bill_id: 'service' }, { method: 'advance' }, { bank_transaction_id: null },
    { paid_date: '2026-07-30' }, { party_opening_id: 'opening' }].map(change => ({ ...basePay, ...change })),
  ...bankChanges.map(change => ({ ...basePay, bank_transaction_id: change.id }))];
var scope = { all: false, hidden: { hidden: true } };
var rows = pay.paymentRowsByMonth(months, pays, banks, billIds, scope, '2026-06-01', '2026-07-10', null);
assert.equal(rows['2026-06'].usd, 20.01);
assert.equal(rows['2026-07'].usd, 39.99);
assert.equal(pay.paymentRowsByMonth(months, pays, banks, billIds, scope, '2026-06-25', '2026-07-10', '2026-06-25')['2026-06'].usd, 0);
for (var method of ['bank', 'wire', 'rtm', 'cash', 'historical_reconciliation']) {
  var applied = { ...basePay, method, paid_date: '2026-07-02' };
  var isVisible = pay.paymentRowsByMonth(months, [applied], [{ ...bank, posted_date: '2026-06-25' }], billIds, scope, '2026-06-25', '2026-07-10', '2026-06-25');
  assert.equal(isVisible['2026-06'].usd, 0);
  assert.equal(isVisible['2026-07'].usd, 20.01);
  var postsLater = pay.paymentRowsByMonth(months, [applied], [{ ...bank, posted_date: '2026-07-11' }], billIds, scope, '2026-06-01', '2026-07-10');
  assert.equal(postsLater['2026-07'].usd, 0);
}

function paymentClient(tables) {
  return { from(table) {
    var rows = tables[table].slice();
    return {
      select() { return this; },
      in(column, ids) { rows = rows.filter(row => ids.includes(row[column])); return this; },
      not(column, operator, list) {
        assert.equal(operator, 'in');
        var hidden = JSON.parse('[' + list.slice(1, -1) + ']');
        rows = rows.filter(row => !hidden.includes(row[column]));
        return this;
      },
      eq(column, value) { rows = rows.filter(row => row[column] === value); return this; },
      gte(column, value) { rows = rows.filter(row => row[column] >= value); return this; },
      lte(column, value) { rows = rows.filter(row => row[column] <= value); return this; },
      order() { return this; },
      range(first, last) { rows = rows.slice(first, last + 1); return this; },
      then(resolve) { return resolve({ data: rows }); }
    };
  } };
}

var receipt = { receipt_date: '2026-06-30', logs: [{ weight: 50, out_count: 1, is_scan_out: 1, out_status: 'shipped', out_shipped_date: '2026-07-20' }] };
var asOf = server.receiptsThrough([receipt, { ...receipt, receipt_date: '2026-07-12' }], '2026-07-10');
assert.equal(asOf.length, 1);
assert.equal(stock.warehouseTotals(asOf, months).rows['2026-07'].end_stock.lb, 50);
assert.equal(receipt.logs[0].out_shipped_date, '2026-07-20');

function ih(day, overrides) {
  return Object.assign({ weight: 50, is_scan_out: 1, out_count: 1, out_draft: 0, out_in_house: 1, out_shipped_date: day }, overrides);
}
async function verifyReads() {
  var available = { canReadPayments: true, privateAccounts: scope, billsAvailable: true, from: '2026-06-01', to: '2026-07-10' };
  for (var flags of [{ canReadPayments: false }, { privateAccounts: { error: 'unavailable' } }, { billsAvailable: false }]) {
    var db = { from: function () { assert.fail('Hidden or incomplete payments should not be queried'); } };
    var result = await pay.monthlyGoodsBillPayments(db, months, [bill], [goods], { ...available, ...flags });
    assert.deepEqual(result['2026-06'], { status: flags.canReadPayments === false ? 'restricted' : 'unavailable', usd: null });
  }
  var failed = await pay.monthlyGoodsBillPayments({ from: function () { throw new Error('failed read'); } }, months, [bill], [goods], available);
  assert.deepEqual(failed['2026-07'], { status: 'unavailable', usd: null });
  var empty = await pay.monthlyGoodsBillPayments({}, months, [], [], available);
  assert.deepEqual(empty['2026-06'], { status: 'available', usd: 0 });
  // Exercise the June 1 opening, including a pre-IH sale, bill, payment and receipt.
  var bills = [{ ...bill, id: 'early', bill_date: '2026-06-01' }, { ...bill, id: 'later', bill_date: '2026-06-16' },
    { ...bill, id: 'future', bill_date: '2026-07-25' }, { ...bill, id: 'payroll', bill_date: '2026-06-14' }];
  var data = { vendor_bills: bills, vendor_bill_lines: bills.map(b => ({ ...goods, bill_id: b.id })),
    accounting_invoices: [{ id: 'inv', invoice_date: '2026-06-04', invoice_number: '1002-1', currency: 'USD', source: 'wave_import', release_number: '1002-1', record_status: 'active' }],
    accounting_invoice_items: [{ id: 'item', invoice_id: 'inv', quantity: 9, unit_price: 3, description: 'cloth', wave_product_name: 'cloth' }],
    pl_line_units: [{ invoice_item_id: 'item', unit: 'lb' }] };
  var db = { from(table) {
    var q = { then(resolve) { return resolve({ data: data[table] || [] }); } };
    return new Proxy(q, { get(target, key, receiver) {
      if (key === 'then') return q.then;
      if (key === 'maybeSingle') return () => Promise.resolve({ data: null });
      return () => receiver;
    } });
  } };
  var env = { NEXTRADE_FEED_URL: 'https://fix.nextrade-staging.com/api/hub-feed/shipping', NEXTRADE_FEED_TOKEN: 'test-token-not-real-000000000000' };
  var day = '2026-06-15';
  var source = 'available';
  var fetchImpl = async url => {
    var ids = new URL(url).searchParams.get('ids').split(',');
    if (source === 'unreadable') return { ok: false, status: 503 };
    var receipts = [
      { id: 1, receipt_date: '2026-05-20', log_count: source === 'partial' ? 3 : 2, item_count: 0 },
      { id: 2, receipt_date: '2026-06-01', log_count: 1, item_count: 0 }
    ].filter(r => ids.includes(String(r.id)) && source !== 'empty');
    var logs = [{ id: 1, scan_in_inventory_id: 1, ...ih(day) }, { id: 2, scan_in_inventory_id: 1, weight: 100, is_scan_out: 0 },
      { id: 3, scan_in_inventory_id: 2, weight: 12, is_scan_out: 1, out_count: 1, out_status: 'shipped', out_shipped_date: '2026-06-10' }];
    var body = { ok: true, source: 'nextrade-staging', site: 'fix.nextrade-staging.com',
      receipts, logs: logs.filter(log => receipts.some(r => r.id === log.scan_in_inventory_id)),
      items: [], not_found_ids: ids.filter(id => !receipts.some(r => String(r.id) === id)), lookups: {} };
    return { ok: true, status: 200, json: async () => body };
  };
  var paymentBook = paymentClient({ vendor_bill_payments: [
    { ...basePay, bill_id: 'later' }, { ...basePay, bill_id: 'payroll', amount: 130 },
    { ...basePay, bill_id: 'early', paid_date: '2026-06-05', amount: 11, bank_transaction_id: 'earlybank' }
  ], bank_transactions: [bank, { ...bank, id: 'earlybank', date: '2026-06-05' }] });
  var employeeBook = payrollFilteredDb(paymentBook, { isSuper: false, canSeeLines: true,
    pay: { ids: { payroll: true }, packages: {}, recurring: {} }, lines: { ids: {} } });
  var opts = { today: '2026-07-10', fetchImpl, canReadPayments: true, privateAccounts: scope, paymentDb: employeeBook };
  var report = (await server.stockInOutReport(db, env, null, opts)).report;
  assert.equal(report.baseline.status, 'available');
  assert.equal(report.start_date, '2026-06-01');
  assert.equal(report.as_of, '2026-07-10');
  assert.equal(report.opening.lb, 150);
  assert.equal(report.rows[0].purged.lb, 50);
  assert.equal(report.rows[0].scanned_in.lb, 12);
  assert.equal(report.rows[0].scanned_out.lb, 12);
  assert.equal(report.rows[0].sold.lb, 9);
  assert.equal(report.rows[0].leftover.lb, 100);
  assert.equal(report.by_product.monthly[0].purged.lb, 50);
  assert.equal(report.rows[0].bought.usd, 150);
  assert.equal(report.rows[1].bought.usd, 0);
  assert.deepEqual(report.rows[0].vendor_payments, { usd: 31.01, status: 'available' });
  var superReport = (await server.stockInOutReport(db, env, null, { ...opts, paymentDb: payrollFilteredDb(paymentBook, { isSuper: true }) })).report;
  assert.equal(superReport.rows[0].vendor_payments.usd, 161.01);
  var noPaymentDb = (await server.stockInOutReport(db, env, null, { ...opts, paymentDb: undefined })).report;
  assert.deepEqual(noPaymentDb.rows[0].vendor_payments, { usd: null, status: 'unavailable' });
  day = '2026-06-30';
  var lastDay = (await server.stockInOutReport(db, env, null, opts)).report;
  assert.deepEqual(lastDay.rows.map(row => row.month), ['2026-06', '2026-07']);
  assert.equal(lastDay.rows[0].purged.lb, 50);
  day = '2026-07-02';
  var noJuneIH = (await server.stockInOutReport(db, env, null, opts)).report;
  assert.equal(noJuneIH.opening.lb, 150);
  assert.equal(noJuneIH.rows[0].purged.lb, 0);
  assert.equal(noJuneIH.rows[1].purged.lb, 50);
  day = '2026-06-15';
  var limited = (await server.stockInOutReport(db, env, '2026-06-16', opts)).report;
  assert.equal(limited.start_date, '2026-06-16');
  assert.equal(limited.opening.lb, 100);
  assert.equal(limited.rows[0].sold.lb, 0);
  assert.equal(limited.rows[0].scanned_in.lb, 0);
  assert.equal(limited.rows[0].scanned_out.lb, 0);
  assert.equal(limited.rows[0].purged.lb, 0);
  assert.equal(limited.rows[0].bought.usd, 50);
  assert.equal(limited.rows[0].vendor_payments.usd, 20.01);
  assert.equal(limited.warehouse.lines, 1);
  for (source of ['unreadable', 'empty', 'partial']) {
    var missing = (await server.stockInOutReport(db, env, null, opts)).report;
    assert.equal(missing.baseline.status, 'unavailable', source);
    assert.equal(missing.warehouse.ok, false);
    assert.equal(missing.opening, null);
    assert.equal(missing.rows[0].leftover, null);
    assert.equal(missing.by_product.monthly[0].closing, undefined);
    assert.equal(missing.by_product.monthly[0].possible_profit, undefined);
    assert.equal(missing.by_product.monthly[0].billed_usd, 150);
    assert.equal(missing.rows[0].vendor_payments.usd, 31.01);
  }
  console.log('PASS monthly bill payments, permissions, June 1 opening, in-house write-offs, visible-source coverage and month boundaries');
}
verifyReads().catch(error => { console.error(error); process.exitCode = 1; });

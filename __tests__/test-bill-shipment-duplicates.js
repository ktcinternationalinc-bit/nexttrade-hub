const assert = require('node:assert/strict');
const { test } = require('node:test');
require('sucrase/register');
const { checkOne, pairKey, pairVerdict, scanBills } = require('../src/lib/bill-dup-scan');
const { billDupVerdict } = require('../src/lib/bill-dup-server');
const { billServiceDate, indexShipmentOrders, matchShipmentOrder, notesWithServiceDate, shipmentEvidenceText } = require('../src/lib/bill-shipment-evidence');
const { parseBillExtraction } = require('../src/lib/bill-extract');

const example = (number, container, extra) => ({
  id: number,
  vendor_name: 'AMB Logistic',
  bill_number: number,
  bill_type: 'trucking',
  total_amount: 1300,
  bill_date: '2024-08-22',
  other_reference: container,
  ...extra,
});

test('the AMB bills at the same rate and date stay in yellow review for different containers', () => {
  const bills = [example('23681', 'TCNU7060080'), example('23682', 'TLLU4866366'), example('23683', 'SEGU5086109')];
  const scan = scanBills(bills);
  assert.equal(scan.pairs, 3);
  for (const bill of bills) {
    assert.equal(scan.byId[bill.id].level, 'unlikely');
    assert.match(scan.byId[bill.id].reasons.join(' '), /Different containers/);
  }
  assert.equal(checkOne(bills[0], bills).level, 'unlikely');
});

test('normalized containers match across vendors and different invoice dates', () => {
  const a = example('23681', 'Container TCNU 7060080');
  const b = example('23688', 'TCNU-7060080', { vendor_name: 'Another trucker', bill_date: '2024-08-24' });
  const c = example('23682', 'TLLU4866366');
  assert.equal(scanBills([a, b, c]).byId[a.id].level, 'strong');
  assert.equal(scanBills([a, b, c], { [pairKey(a.id, b.id)]: true }).byId[a.id].level, 'unlikely');
  assert.equal(pairVerdict(a, { ...b, bill_type: 'shipping' }).level, null);
  assert.equal(pairVerdict(a, { ...c, bill_number: a.bill_number }).level, 'strong');
});

test('the date of service is compared independently of the bill date', () => {
  const a = example('23681', 'TCNU7060080', { service_date: '2024-08-15' });
  const b = example('23688', 'TCNU7060080', { notes: 'Service date: 8/20/2024' });
  assert.equal(pairVerdict(a, b).level, 'unlikely');
  const sameService = { ...b, bill_date: '2024-09-01', notes: 'Date of service: 2024-08-15' };
  assert.equal(pairVerdict({ ...a, other_reference: null }, { ...sameService, other_reference: null }).level, 'possible');
  const notes = notesWithServiceDate('Service date 8/20/2024\nImported from file', '2024-08-15');
  assert.equal(billServiceDate({ notes }), '2024-08-15');
  assert.equal(notesWithServiceDate(notes, null), 'Imported from file');
  assert.equal(billServiceDate({ bill_date: a.bill_date }), null);
  assert.equal(parseBillExtraction(JSON.stringify({ service_date: '2024-08-15' })).draft.service_date, '2024-08-15');
});

test('warehouse releases, container conflicts, shipping dates and missing lookup data are explicit', () => {
  const a = example('23681', 'TCNU7060080');
  const warehouse = indexShipmentOrders([
    { release_number: '1002-2222', container: 'TCNU7060080', status: 'shipped', shipped_date: '2024-08-15' },
    { release_number: '1002-2223', container: 'TCNU7060080', status: 'shipped', shipped_date: '2024-10-15' },
    { release_number: '1002-2224', container: 'TLLU4866366', status: 'cancelled' },
  ], [
    { order_id: 25, release_number: '1002-2222', container_numbers: ['TCNU7060080'], is_shipped: true, shipped_date: '2024-08-16' },
    { order_id: 26, release_number: '1002-2225', container_numbers: ['SEGU5086109'], is_shipped: false, load_date: '2024-10-16' },
  ]);
  assert.equal(matchShipmentOrder(a, warehouse).state, 'ambiguous');
  const first = matchShipmentOrder({ ...a, service_date: '2024-08-16' }, warehouse);
  const second = matchShipmentOrder({ ...a, release_number: '1002-2223' }, warehouse);
  assert.equal(first.order.order_id, 25);
  assert.equal(first.order.shipped_date, '2024-08-16');
  assert.equal(second.order.shipped_date, '2024-10-15');
  assert.match(shipmentEvidenceText({ shipment_evidence: first }), /order 1002-2222.*shipped 2024-08-16/);
  assert.equal(pairVerdict({ ...a, shipment_evidence: first }, { ...a, bill_number: '23685', shipment_evidence: second }).level, 'unlikely');
  assert.equal(matchShipmentOrder({ ...a, release_number: '1002-2225' }, warehouse).state, 'conflict');
  assert.equal(matchShipmentOrder(example('23682', 'TLLU4866366'), warehouse).state, 'not_found');
  const loadOnly = matchShipmentOrder(example('23683', 'SEGU5086109'), warehouse);
  assert.equal(loadOnly.order.shipped_date, null);
  assert.match(shipmentEvidenceText({ shipment_evidence: loadOnly }), /shipping date unverified.*load date 2024-10-16/);
  assert.equal(matchShipmentOrder(a).state, 'unavailable');
});

test('automatic import uses the same comparison and still reports when the other bill was paid', async () => {
  const recorded = example('23681', 'TCNU7060080', { record_status: 'active' });
  const tables = {
    vendor_bills: [recorded],
    vendor_bill_payments: [{ bill_id: recorded.id, amount: 1300 }],
    nexttrade_orders: [],
    pl_warehouse_shipping: [],
  };
  const db = { from(table) {
    let rows = tables[table].slice();
    return {
      select() { return this; },
      eq(key, value) { rows = rows.filter(row => row[key] === value); return this; },
      ilike(key, value) { rows = rows.filter(row => String(row[key]).toLowerCase() === value.toLowerCase()); return this; },
      not(key) { rows = rows.filter(row => row[key] != null); return this; },
      in(key, values) { rows = rows.filter(row => values.includes(row[key])); return this; },
      limit(size) { rows = rows.slice(0, size); return this; },
      order() { return this; },
      range(from, to) { rows = rows.slice(from, to + 1); return this; },
      then(resolve) { resolve({ data: rows, error: null }); },
    };
  } };
  const { id, ...incoming } = example('23682', 'TLLU4866366');
  const verdict = await billDupVerdict(db, incoming);
  assert.equal(verdict.skip, null);
  assert.match(verdict.warn, /UNLIKELY DUPLICATE.*Different containers.*Already paid: 23681/);
  assert.match((await billDupVerdict(db, { ...incoming, bill_number: recorded.bill_number })).skip, /existing active bill/i);
});

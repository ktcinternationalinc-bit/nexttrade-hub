const assert = require('node:assert/strict');
const { test } = require('node:test');
require('sucrase/register');
const { inboundShipment, indexInboundReceipts, indexOutboundOrders, outboundRelease } = require('../src/lib/bill-shipment-details');
const { addBillShipmentDetails } = require('../src/lib/bill-shipment-details-server');
const { searchBills } = require('../src/lib/bill-groups');

test('outbound releases use the bill, a labelled reference, or one distinct warehouse match', () => {
  const outbound = { shipment_direction: 'outbound' };
  const orders = indexOutboundOrders([
    { release_number: '1002-0781', container: 'seku 5749090', booking_number: 'BOOK-45' },
    { release_number: '1002-0781', container: 'SEKU5749090' },
    { release_number: '1002-0782', container: 'MSCU1234567' },
    { release_number: '1002-0783', container: 'MSCU 1234567' },
  ]);
  const release = bill => outboundRelease({ ...outbound, ...bill }, orders);
  assert.deepEqual(release({ release_number: '1002-0007', other_reference: 'BOOK-45' }), { number: '1002-0007', source: 'Bill' });
  assert.deepEqual(release({ other_reference: 'REL # 1002-0025' }), { number: '1002-0025', source: 'Bill reference' });
  assert.deepEqual(release({ other_reference: 'Release No. 1002 – 0025' }), { number: '1002–0025', source: 'Bill reference' });
  for (const other_reference of ['Container: SEKU-5749090', 'booking BOOK-45', '10020781', 'REL # SEKU5749090', 'REL # SEKU-5749090']) {
    assert.deepEqual(release({ other_reference }), { number: '1002-0781', source: 'NT Warehouse Hub' });
  }
  for (const other_reference of ['MSCU1234567', 'REL # MSCU1234567', 'SEKU574909', 'release # 1002-0781 and release # 1002-0782']) {
    assert.equal(release({ other_reference }), null);
  }
  assert.equal(release({ other_reference: 'BOOK-45', shipment_direction: 'inbound', release_number: '1002-0007' }), null);
  assert.equal(release({ other_reference: 'BOOK-45', shipment_direction: 'operational' }), null);
  assert.deepEqual(outboundRelease({ release_number: '1002-0007' }), { number: '1002-0007', source: 'Bill' });
});

test('inbound bond status uses an explicit current warehouse receipt value', () => {
  const inbound = { id: 'bill-1', other_reference: 'REF: IN-571', shipment_direction: 'inbound', bill_type: 'bonded_brokerage' };
  const receipt = { id: 'receipt-1', source: 'nextrade-live', reference_number: 'IN-571', read_complete: true, state: 'present' };
  const show = (receipts, links = [], bill = inbound) => inboundShipment(bill, indexInboundReceipts(receipts, links));
  assert.deepEqual(show([{ ...receipt, is_bonded_order: '1' }]), { reference: 'REF: IN-571', bonded: true });
  assert.equal(show([{ ...receipt, is_bonded_order: 0 }]).bonded, false);
  assert.equal(show([receipt]).bonded, null);
  assert.equal(show([{ ...receipt, state: 'removed', is_bonded_order: false }]).bonded, null);
  assert.equal(show([{ ...receipt, is_draf: 1, is_bonded_order: false }]).bonded, null);
  assert.equal(show([{ ...receipt, is_bonded_order: true }, { ...receipt, id: 'receipt-2', is_bonded_order: false }]).bonded, null);

  const link = { bill_id: inbound.id, receipt_id: receipt.id, source: receipt.source, at: '2026-12-01', state: 'confirmed' };
  assert.equal(show([{ ...receipt, is_bonded_order: false }], [link], { ...inbound, other_reference: null }).reference, 'IN-571');
  assert.equal(show([{ ...receipt, is_bonded_order: false }], [link, { ...link, at: '2026-12-02', state: 'rejected' }]).bonded, null);
});

test('the Bills search includes warehouse-derived shipment numbers', () => {
  const bills = [{ id: 'out', shipment_release: '1002-0781' }, { id: 'in', shipment_reference: 'CGT-0571' }];
  assert.equal(searchBills(bills, '1002-0781')[0].id, 'out');
  assert.equal(searchBills(bills, 'CGT-0571')[0].id, 'in');
});

test('Bills enrichment combines the warehouse order with the latest receipt from the configured warehouse', async () => {
  const bills = [
    { id: 'out', shipment_direction: 'outbound', other_reference: 'SEKU5749090' },
    { id: 'in', shipment_direction: 'inbound' },
  ];
  const receipt = { reference_number: 'R-0571', read_complete: true };
  const tables = {
    vendor_bills: [{ id: 'in', warehouse_reference: 'R-0571' }],
    nexttrade_orders: [{ release_number: '1002-0781', container: 'SEKU5749090' }],
    pl_warehouse_shipping: [],
    wc_links: [],
    wc_receipt_versions: [
      { source: 'nextrade-live', receipt_id: 'r', version_no: 1, state: 'present', refs: ['R0571'], data: { ...receipt, is_bonded_order: 1 } },
      { source: 'nextrade-live', receipt_id: 'r', version_no: 2, state: 'present', refs: ['R0571'], data: { ...receipt, is_bonded_order: 0 } },
      { source: 'nextrade-staging', receipt_id: 'r', version_no: 3, state: 'present', refs: ['R0571'], data: { ...receipt, is_bonded_order: 1 } },
    ],
  };
  const db = { from(table) {
    let rows = tables[table].slice();
    return {
      select() { return this; },
      order() { return this; },
      eq(key, value) { rows = rows.filter(row => row[key] === value); return this; },
      in(key, values) { rows = rows.filter(row => values.includes(row[key])); return this; },
      not(key) { rows = rows.filter(row => row[key] != null); return this; },
      overlaps(key, values) { rows = rows.filter(row => row[key].some(value => values.includes(value))); return this; },
      range(from, to) { rows = rows.slice(from, to + 1); return this; },
      then(resolve) { resolve({ data: rows, error: null }); },
    };
  } };
  const fetchAll = async build => (await build()).data;
  await addBillShipmentDetails(db, fetchAll, bills, {
    NEXTRADE_FEED_URL: 'https://nextradeindustries.com/api/hub-feed/shipping',
    NEXTRADE_FEED_TOKEN: 'fixture', NEXTRADE_FEED_ALLOW_LIVE: 'yes',
  });
  assert.equal(bills[0].shipment_release, '1002-0781');
  assert.equal(bills[1].shipment_reference, 'R-0571');
  assert.equal(bills[1].shipment_bonded, false);
});

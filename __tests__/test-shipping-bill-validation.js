const assert = require('node:assert/strict');
require('sucrase/register');
const { assembleProfitability } = require('../src/lib/profitability-assemble');
const { compareShippingBill } = require('../src/lib/shipping-bill-check');
const { buildRecords, indexWarehouseShippingReferences, matchInvoices, outboundBillReleases, toRow } = require('../src/lib/warehouse-shipping');
const { waitingFor } = require('../src/lib/waiting-list');
const { buildFeed } = require('../src/lib/work-feed');

const release = '1002-1226';
const key = '10021226';
const invoice = { id: 'sale', invoice_number: 'AMERICA 1858', invoice_date: '2026-11-28', release_number: release, record_status: 'active' };
const records = buildRecords({
  orders: [{ id: 1712, release_number: release, container: 'mscu 123456-7', status: 'shipped', shipped_date: '2026-11-28' }],
  stages: [{ order_id: 1712, order_status: 'shipping_in_process', freight_forwarder: 'Ontrek', best_rate_received: 2600, trucker_quote: 2050 },
    { order_id: 1712, order_status: 'closed', ff_invoivce: 'IN-12958' }],
}, { source: 'nextrade-live' });
matchInvoices(records, [invoice]);
const warehouse = records.map(row => toRow(row, '2026-12-02', null));
const index = indexWarehouseShippingReferences(warehouse);
assert.deepEqual(warehouse[0].detail.container_numbers, ['MSCU1234567']);

const shipping = { id: 'freight', vendor_name: 'Ontrek', bill_number: 'IN12958', other_reference: 'Container MSCU-123456 7', bill_type: 'shipping', shipment_direction: 'outbound', record_status: 'active', validation_status: 'pending', total_amount: 2800, status: 'OPEN', currency: 'USD', created_at: '2026-12-02', bill_date: '2026-12-02' };
assert.equal(outboundBillReleases(shipping, index).releases[0].key, key);
assert.equal(outboundBillReleases({ ...shipping, other_reference: null }, index).invoice, 'IN12958');
assert.equal(outboundBillReleases({ ...shipping, bill_number: 'new', other_reference: 'America 1858' }, index).invoice, 'America 1858');
assert.equal(outboundBillReleases({ ...shipping, other_reference: null, vendor_name: 'Another Vendor' }, index).releases.length, 0);
assert.equal(outboundBillReleases({ ...shipping, bill_number: 'new', warehouse_reference: release, other_reference: null }, index).releases[0].key, key);
const otherOrder = { ...warehouse[0], order_id: 2441, release_key: '10021227', release_number: '1002-1227' };
assert.deepEqual(outboundBillReleases(shipping, indexWarehouseShippingReferences([...warehouse, otherOrder])).releases, []);

const estimates = [{ release_key: key, part: 'freight', amount: 3050 }];
const prior = { ...shipping, id: 'earlier', bill_number: 'earlier bill', other_reference: null, release_number: release, total_amount: 2600, validation_status: 'validated', created_at: '2026-11-29' };
const result = compareShippingBill(shipping, [{ description: 'Demurrage', line_no: 2, amount: 200 }], { warehouse, estimates, previousBills: [prior] });
assert.equal(result.flags.filter(flag => flag.code === 'shipment_amount_differs').length, 2);
assert.ok(result.flags.some(flag => flag.code === 'shipment_extra_charge'));
assert.ok(result.flags.some(flag => flag.code === 'shipment_duplicate_bill' && flag.blocking));
assert.ok(compareShippingBill({ ...shipping, release_number: '1002-2929' }, [], { warehouse, estimates, previousBills: [] }).flags.some(flag => flag.code === 'shipment_order_required' && flag.blocking));
assert.ok(!compareShippingBill({ ...shipping, bill_type: 'trucking' }, [], { warehouse, estimates, previousBills: [prior] }).flags.some(flag => flag.code === 'shipment_duplicate_bill'));
assert.ok(compareShippingBill(shipping, [], { warehouse, estimates, previousBills: [], combinedEstimates: [{ source: 'Hub combined', amount: 2700 }] }).flags.some(flag => flag.code === 'shipment_combined_amount_differs'));

const options = { invoices: [invoice], items: [{ id: 'goods', invoice_id: invoice.id, description: 'Product', quantity: 500, unit_price: 5 }], nameUnits: [{ name_key: 'product', unit: 'lb' }], warehouseRows: warehouse, warehouseOn: true, partEstimates: estimates };
const costed = bills => assembleProfitability({ ...options, bills }).containers[0];
assert.equal(costed([shipping]).parts.freight.bill, 2800);
assert.deepEqual(costed([shipping]).parts.freight.bills[0].matched_containers, ['MSCU1234567']);
assert.equal(costed([shipping, prior]).parts.freight.bill, 2600);
assert.equal(costed([shipping, { ...prior, validation_status: 'pending' }]).parts.freight.bill, null);
assert.equal(costed([{ ...shipping, shipment_flags: [{ code: 'shipment_order_conflict', blocking: true, text: 'Verify order' }] }]).parts.freight.bill, null);

const reviewBill = { ...shipping, price_check_status: 'flagged', price_check: { flags: result.flags }, status: 'PAID' };
const waiting = waitingFor({ bills: [reviewBill], perms: { bills: true }, today: '2026-12-02' });
const feed = buildFeed({ waiting });
const flagsGroup = feed.groups.find(group => group.key === 'bill_flags');
assert.deepEqual(flagsGroup.items.map(item => item.target.id), ['freight']);
assert.match(flagsGroup.items[0].issue, /Demurrage/);
assert.equal(flagsGroup.items[0].target.section, 'bill_flags');
console.log('Shipping references, estimates, duplicate cost protection, and shipping Work Feed flags passed.');

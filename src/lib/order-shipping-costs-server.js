// The reads behind order-shipping-costs.js: every warehouse order of the copy in use, and the bills that can belong to them. Reads only.
import { fetchAllPagesStrict } from './paged-fetch';
import { indexWarehouseShippingReferences } from './warehouse-shipping';
import { matchOrderBills } from './order-shipping-costs';
import { readIn } from './release-wire-server';

var ORDER_FIELDS = 'id,source,section,order_id,status,is_shipped,conflict,release_number,release_key,customer_name,ship_date,shipped_date,freight_estimate,trucking_estimate,freight_final,trucking_final,freight_forwarder,trucker_name,freight_invoice,trucking_invoice,booking_number,source_link,invoice_matches,detail,bill_checks,flags';
var BILL_FIELDS = 'id,bill_number,bill_date,created_at,vendor_name,total_amount,original_total_amount,currency,validation_status,record_status,deleted_at,disputed,release_number,attachment_path,wave_business_id,bill_type,category,shipment_direction,other_reference,warehouse_reference,notes,shipment_releases:price_check->shipment_releases';

// db = the caller's database WITHOUT the payroll bills. withOthers = also the bills that are not shipping or trucking (the order page lists
// them). → { index, rows: Map id → order, matched }
export async function loadOrderBills(db, source, withOthers) {
  var read = await Promise.all([
    fetchAllPagesStrict(function (from, to) {
      return db.from('pl_warehouse_shipping').select(ORDER_FIELDS)
        .eq('source', source).eq('section', 'main').eq('superseded', false).eq('in_latest_feed', true).order('id').range(from, to);
    }),
    fetchAllPagesStrict(function (from, to) {
      return db.from('vendor_bills').select(BILL_FIELDS).eq('record_status', 'active').in('bill_type', ['shipping', 'trucking']).order('id').range(from, to);
    }),
    withOthers ? fetchAllPagesStrict(function (from, to) {
      return db.from('vendor_bills').select(BILL_FIELDS).eq('record_status', 'active').not('release_number', 'is', null).order('id').range(from, to);
    }) : []
  ]);
  var bills = read[1].concat(read[2].filter(function (b) { return b.bill_type !== 'shipping' && b.bill_type !== 'trucking'; }));
  // a bill loaded from an account statement keeps only the unpaid rest: its lines hold the full amount
  var fromStatement = bills.filter(function (b) { return b.original_total_amount == null && /ACCOUNTING_STATEMENT/i.test(String(b.notes || '')); });
  if (fromStatement.length) {
    var lines = await readIn(db, 'vendor_bill_lines', 'id,bill_id,amount', 'bill_id', fromStatement.map(function (b) { return b.id; }));
    var totals = {};
    lines.forEach(function (l) { totals[l.bill_id] = (totals[l.bill_id] || 0) + Math.round((Number(l.amount) || 0) * 100); });
    fromStatement.forEach(function (b) { if (totals[b.id]) { b.lines_total = (totals[b.id] / 100).toFixed(2); } });
  }
  // Resolve references against all orders, so a date filter cannot make an ambiguous reference unique.
  var index = indexWarehouseShippingReferences(read[0]);
  return { index: index, rows: new Map(read[0].map(function (r) { return [r.id, r]; })), matched: matchOrderBills(bills, read[0], index) };
}

// The reads behind order-shipping-costs.js: every warehouse order of the copy in use, and the bills that can belong to them. Reads only.
import { fetchAllPagesStrict } from './paged-fetch';
import { costGroup, expectedOnOrders, laneFigures, matchOrderBills, mayCoverBoth } from './order-shipping-costs';
import { readIn } from './release-wire-server';
import { indexWarehouseShippingReferences, splitReleases } from './warehouse-shipping';
import { PAYER_FIELDS } from './invoice-who-pays';
import { invoicePayersReady } from './invoice-payer-readiness';
import { US_WAVE_BUSINESS_ID } from './business-of';

var ORDER_FIELDS = 'id,source,section,order_id,status,is_shipped,conflict,release_number,release_key,customer_name,ship_date,shipped_date,freight_estimate,trucking_estimate,freight_final,trucking_final,freight_forwarder,trucker_name,freight_invoice,trucking_invoice,booking_number,source_link,invoice_matches,detail,bill_checks,flags';
// the same orders without what only the order page shows (the Bills screen reads them on every load)
var FIGURE_FIELDS = 'id,source,section,order_id,status,conflict,release_number,release_key,customer_name,ship_date,shipped_date,freight_estimate,trucking_estimate,freight_forwarder,trucker_name,freight_invoice,trucking_invoice,booking_number,invoice_matches,container_numbers:detail->container_numbers';
var BILL_FIELDS = 'id,bill_number,bill_date,created_at,vendor_name,total_amount,original_total_amount,currency,validation_status,record_status,deleted_at,disputed,release_number,attachment_path,wave_business_id,bill_type,category,shipment_direction,other_reference,warehouse_reference,notes,shipment_releases:price_check->shipment_releases';

// db = the caller's database WITHOUT the payroll bills. withOthers = also the bills that are not shipping or trucking (the order page lists
// them). → { index, rows: Map id → order, matched }
export async function loadOrderBills(db, source, withOthers, orderFields) {
  var read = await Promise.all([
    fetchAllPagesStrict(function (from, to) {
      return db.from('pl_warehouse_shipping').select(orderFields || ORDER_FIELDS)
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

// What the customer's invoice says about each order (row.terms): who pays each part, and the price. → false when the per-part answers are
// not installed yet. floor = the first day this person may see.
export async function loadTerms(db, rows, floor) {
  var ids = Array.from(new Set(rows.map(function (r) { return r.invoice_matches && r.invoice_matches.length === 1 ? r.invoice_matches[0].id : null; }).filter(Boolean)));
  if (!ids.length) { return true; }
  var ready = await invoicePayersReady(db);
  var read = await Promise.all([
    readIn(db, 'accounting_invoices', 'id,release_number,record_status,wave_business_id,invoice_date,created_at', 'id', ids),
    // Read the existing payer switches even before the optional per-part estimate columns are installed.
    readIn(db, 'pl_invoice_terms', 'invoice_id,' + (ready ? PAYER_FIELDS : 'customer_does_trucking,customer_does_freight'), 'invoice_id', ids, 'invoice_id')
  ]);
  var releases = new Map(); var byInvoice = new Map(read[1].map(function (t) { return [t.invoice_id, t]; }));
  read[0].forEach(function (invoice) {
    if (floor && String(invoice.invoice_date || invoice.created_at || '').slice(0, 10) < floor) { return; }
    var keys = splitReleases(invoice.release_number);
    if (keys.length === 1 && invoice.record_status === 'active' && invoice.wave_business_id === US_WAVE_BUSINESS_ID) { releases.set(invoice.id, keys[0].key); }
  });
  rows.forEach(function (row) {
    if (!row.invoice_matches || row.invoice_matches.length !== 1) { return; }
    var id = row.invoice_matches[0].id;
    if (releases.get(id) === row.release_key) { row.terms = byInvoice.get(id); }
  });
  return ready;
}

// v55.83-AMH — what the order page expects for these bills (ids), read and worked out the same way. A read that fails throws.
export async function orderExpectations(db, source, ids) {
  if (!ids.length) { return new Map(); }
  var facts = await loadOrderBills(db, source, false, FIGURE_FIELDS); var want = new Set(ids.map(String));
  await loadTerms(db, Array.from(facts.rows.values()).filter(function (row) {
    var m = facts.matched.get(row.id); return !!m && m.freight.concat(m.trucking).some(function (b) { return want.has(b.id); });
  }));
  return expectedOnOrders(ids, { matched: facts.matched, rows: facts.rows, floor: null });
}

// One company often sends ONE bill for the shipping and the trucking of an order. The Bills screen then has to compare it with both parts, the
// same way the order page does (costGroup), or it asks who paid an extra that is none.
// wanted: [{ bill, releases: [{ key, raw }] }] → Map bill id → { cents, source, both: true }; a bill for one part alone is not in it. A read
// that fails throws. Two small reads at most: the orders of these bills, and the other bills only when an order names the bill's company for the other part too.
export async function bothPartsEstimates(db, source, wanted) {
  var out = new Map(); var keys = Array.from(new Set(wanted.reduce(function (all, w) { return all.concat(w.releases.map(function (r) { return r.key; })); }, []))).filter(Boolean);
  if (!keys.length) { return out; }
  var rows = [];
  for (var i = 0; i < keys.length; i += 100) {
    var part = keys.slice(i, i + 100);
    rows = rows.concat(await fetchAllPagesStrict(function (from, to) {
      return db.from('pl_warehouse_shipping').select(ORDER_FIELDS)
        .eq('source', source).eq('section', 'main').eq('superseded', false).eq('in_latest_feed', true).in('release_key', part).order('id').range(from, to);
    }));
  }
  var index = indexWarehouseShippingReferences(rows);
  function orderOf(release) { var found = index.releases.get(release.key) || []; return found.length === 1 ? found[0] : null; }
  var maybe = wanted.filter(function (w) { return w.releases.length && w.releases.every(function (r) { return mayCoverBoth(w.bill, orderOf(r)); }); });
  if (!maybe.length) { return out; }
  var bills = await fetchAllPagesStrict(function (from, to) {
    return db.from('vendor_bills').select(BILL_FIELDS).eq('record_status', 'active').in('bill_type', ['shipping', 'trucking']).order('id').range(from, to);
  });
  await loadTerms(db, rows);
  maybe.forEach(function (w) {
    // the bill as it is being checked right now: with its type and the orders it was linked to, whatever is stored
    var mine = Object.assign({}, bills.filter(function (b) { return String(b.id) === String(w.bill.id); })[0], w.bill,
      { record_status: 'active', shipment_direction: 'outbound', release_number: w.releases.map(function (r) { return r.raw || r.key; }).join(', ') });
    var matched = matchOrderBills(bills.filter(function (b) { return String(b.id) !== String(w.bill.id); }).concat([mine]), rows, index);
    var g = costGroup(orderOf(w.releases[0]), mine.bill_type === 'shipping' ? 'freight' : 'trucking', { matched: matched, rows: new Map(rows.map(function (r) { return [r.id, r]; })), floor: null });
    if (g.bills.length !== 1 || g.bills[0].id !== String(w.bill.id) || new Set(g.loads.map(function (l) { return l.part; })).size < 2) { return; }
    var figures = g.loads.map(function (l) { return laneFigures(l.row, l.part); });
    out.set(w.bill.id, { cents: figures.reduce(function (sum, x) { return sum + x.expectedCents; }, 0), source: figures.every(function (x) { return x.estimateSource === 'Invoice'; }) ? 'invoice' : 'warehouse', both: true });
  });
  return out;
}

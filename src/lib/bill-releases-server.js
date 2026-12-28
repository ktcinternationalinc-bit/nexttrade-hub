// ONE BILL FOR SEVERAL RELEASES: the reads and the two small writes behind src/lib/bill-releases.js. Server only (service-role client passed in).
import { fetchAllRows } from './profitability-load-server';
import { indexWarehouseShippingReferences, outboundBillConflicts, outboundBillReleases } from './warehouse-shipping';
import { bothPartsEstimates } from './order-shipping-costs-server';
import { mayCoverBoth } from './order-shipping-costs';
import { addReleases, centsOf, ordersOnBill, proposeOrders, readShares, releasesOn, releaseText, savedShares, typedEstimates } from './bill-releases';

const SHARES = 'release_shares'; // the kind of the bill's event that keeps typed shares; the newest one counts
const ROW = 'id,section,superseded,in_latest_feed,order_id,release_key,release_number,status,conflict,flags,customer_name,booking_number,container_numbers:detail->container_numbers,'
  + 'shipped_date,load_date,freight_forwarder,trucker_name,freight_invoice,trucking_invoice,invoice_matches,freight_estimate,trucking_estimate,manual_freight,manual_trucking';
const OTHER = 'id,bill_number,bill_date,vendor_name,created_at,total_amount,currency,bill_type,shipment_direction,validation_status,release_number,other_reference,warehouse_reference,disputed,'
  + 'shipment_releases:price_check->shipment_releases,shipment_flags:price_check->flags';

async function warehouseOrders(db) {
  const setting = await db.from('pl_warehouse_settings').select('value').eq('key', 'active_source').maybeSingle();
  if (setting.error) throw new Error('The Warehouse orders could not be read.');
  const source = setting.data?.value || 'nextrade-staging';
  const rows = await fetchAllRows(() => db.from('pl_warehouse_shipping').select(ROW)
    .eq('source', source).eq('section', 'main').eq('superseded', false).eq('in_latest_feed', true).order('id'));
  return { source, rows };
}

// Everything the box on the bill needs. bill = the bill as it stands on the screen (saved or not). A read that fails throws: it is never
// "no other order". → { orders, proposals, both, saved }
export async function loadBillOrders(db, bill) {
  const { source, rows } = await warehouseOrders(db);
  const on = releasesOn(bill.release_number);
  const proposed = proposeOrders(bill, rows);
  const keys = [...new Set([...on, ...proposed].map(one => one.key))];
  const moves = ['shipping', 'trucking'].includes(bill.bill_type);
  const [typedRows, others, events] = await Promise.all([
    keys.length ? fetchAllRows(() => db.from('pl_release_part_estimates').select('release_key,part,amount').in('release_key', keys).order('release_key').order('part')) : [],
    moves && keys.length ? fetchAllRows(() => db.from('vendor_bills').select(OTHER).eq('record_status', 'active').eq('shipment_direction', 'outbound').eq('bill_type', bill.bill_type).order('id')) : [],
    bill.id ? db.from('vendor_bill_events').select('bill_id,details,created_at').eq('bill_id', bill.id).eq('kind', SHARES).order('created_at') : { data: [] },
  ]);
  if (events.error) throw new Error('The shares of this bill could not be read.');
  const typed = typedEstimates(typedRows);
  const index = indexWarehouseShippingReferences(rows);
  const taken = outboundBillConflicts(others.filter(other => other.id !== bill.id && !other.disputed), index);
  const withBills = order => ({ ...order, other_bills: (taken.get(order.key + ':' + bill.bill_type) || []).map(other => ({ vendor: other.vendor_name, number: other.bill_number })) });

  // one company for the shipping and the trucking of every order: does this one bill cover both? (the same answer as the price check)
  let both = false;
  const orderOf = key => { const found = index.releases.get(key) || []; return found.length === 1 ? found[0] : null; };
  if (moves && bill.id && on.length && on.every(one => mayCoverBoth(bill, orderOf(one.key)))) {
    both = (await bothPartsEstimates(db, source, [{ bill, releases: on }])).has(bill.id);
  }
  return { orders: ordersOnBill(bill.release_number, rows, typed).map(withBills), proposals: proposeOrders(bill, rows, typed).map(withBills), both, saved: savedShares(events.data).get(bill.id) || null };
}

const refuse = (error, status = 409) => ({ error, status });

// Add orders to a bill that is not validated yet. Only orders the Warehouse has, one row each. expected = the Release # the person was
// looking at: if someone changed it meanwhile, nothing is saved. → { from, to } or { error, status }
export async function addReleasesToBill(db, bill, { releases, expected }) {
  if (bill.record_status !== 'active') return refuse('This bill is void. Nothing was saved.');
  if (bill.validation_status === 'validated') return refuse('This bill is validated. Reopen the validation first, then add the release.');
  if (['inbound', 'operational'].includes(bill.shipment_direction)) return refuse('Only an outbound bill has release numbers. Nothing was saved.');
  const from = String(bill.release_number || '').trim();
  if (expected !== undefined && from !== String(expected || '').trim()) return refuse('Someone changed the Release # of this bill. Reload the page, then add the release.');
  const wanted = (Array.isArray(releases) ? releases : []).map(value => String(value || '').trim()).filter(Boolean);
  if (!wanted.length) return refuse('Pick the release to add.', 400);
  const { rows } = await warehouseOrders(db);
  const missing = wanted.filter(value => { const found = ordersOnBill(value, rows); return found.length !== 1 || !found[0].found; });
  if (missing.length) return refuse(missing.join(', ') + ' is not one order in the Warehouse copy the Hub has. Nothing was saved.', 422);
  const to = releaseText(addReleases(from, wanted));
  if (to.error) return refuse(to.error, 400);
  if (releasesOn(to.value).length === releasesOn(from).length) return refuse('This release is already on the bill.');
  let update = db.from('vendor_bills').update({ release_number: to.value, updated_at: new Date().toISOString(), ...(bill.shipment_direction ? {} : { shipment_direction: 'outbound' }) })
    .eq('id', bill.id).eq('record_status', 'active').neq('validation_status', 'validated');
  update = bill.release_number === null ? update.is('release_number', null) : update.eq('release_number', bill.release_number);
  const saved = await update.select('id').maybeSingle();
  if (saved.error) return refuse('The release was not saved (' + saved.error.message + ').', 500);
  if (!saved.data) return refuse('Someone changed this bill. Reload the page, then add the release.');
  return { from: from || null, to: to.value };
}

// The share of each order, typed by a person; reset = back to the rule. It never changes the bill, its total or its payments.
export async function saveBillShares(db, bill, { shares, reset }, userId) {
  if (bill.record_status !== 'active') return refuse('This bill is void. Nothing was saved.');
  const orders = releasesOn(bill.release_number);
  if (orders.length < 2) return refuse('This bill is for one release: there is nothing to share.');
  const total = centsOf(bill.total_amount);
  const read = reset === true ? { shares: null } : readShares(orders, total, shares);
  if (read.error) return refuse(read.error, 400);
  const details = { total_cents: total, shares: read.shares, releases: orders.map(one => one.raw) };
  const saved = await db.from('vendor_bill_events').insert({ bill_id: bill.id, kind: SHARES, actor_id: userId, details });
  if (saved.error) return refuse('The shares were not saved (' + saved.error.message + ').', 500);
  return { details };
}

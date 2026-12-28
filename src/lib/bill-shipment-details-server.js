import { billShipmentDirection, inboundShipment, indexInboundReceipts, indexOutboundOrders, looksForOrder, outboundRelease, receiptNumbers, severalPossibleReleases } from './bill-shipment-details';
import { billContainers, indexShipmentOrders, matchShipmentOrder } from './bill-shipment-evidence';
import { warehouseFeedConfig } from './warehouse-feed-config';
import { billReferences } from './weight-check';
import { receiptsFeedConfig } from './weight-check-feed-server';
import { latestVersions } from './weight-check-server';

async function loadWarehouseOrders(db, fetchAll, env) {
  const shipping = warehouseFeedConfig(env);
  const [orders, bookings] = await Promise.allSettled([
    fetchAll(() => db.from('nexttrade_orders').select('release_number, container, shipped_date, status, customer_name').order('release_number')),
    shipping.source ? fetchAll(() => db.from('pl_warehouse_shipping')
      .select('order_id, release_number, booking_number, customer_name, status, shipped_date, load_date, is_shipped, container_numbers:detail->container_numbers')
      .eq('source', shipping.source).eq('section', 'main').eq('superseded', false).eq('conflict', false)
      .eq('in_latest_feed', true).order('id')) : [],
  ]);
  if (orders.status === 'rejected' && (!shipping.source || bookings.status === 'rejected')) throw orders.reason;
  return {
    references: indexOutboundOrders([...(orders.value || []), ...(bookings.value || []).map(order => ({
      ...order, container: order.container_numbers,
    }))]),
    evidence: indexShipmentOrders(orders.value, bookings.value),
    partial: orders.status === 'rejected' || bookings.status === 'rejected',
  };
}

export async function loadOutboundBillReferences(db, fetchAll, env = process.env) {
  return (await loadWarehouseOrders(db, fetchAll, env)).references;
}

async function loadInboundBillReceipts(db, fetchAll, bills, source) {
  if (!source || !bills.length) return null;
  const billIds = bills.map(bill => bill.id);
  const references = [...new Set(bills.flatMap(bill => receiptNumbers(bill)
    .flatMap(number => billReferences({ ...bill, other_reference: number }).map(ref => ref.norm))))];
  const links = [];
  const receiptIds = new Set();
  for (let i = 0; i < billIds.length; i += 100) {
    links.push(...await fetchAll(() => db.from('wc_links').select('bill_id, receipt_id, source, state, at')
      .eq('source', source).in('bill_id', billIds.slice(i, i + 100)).order('id')));
  }
  for (const link of links) receiptIds.add(String(link.receipt_id));
  for (let i = 0; i < references.length; i += 75) {
    const rows = await fetchAll(() => db.from('wc_receipt_versions').select('receipt_id').eq('source', source)
      .overlaps('refs', references.slice(i, i + 75)).order('id'));
    for (const row of rows) receiptIds.add(String(row.receipt_id));
  }
  const versions = await latestVersions(db, source, [...receiptIds]);
  const receipts = Object.entries(versions).map(([id, version]) => ({ ...version.data, id, source, state: version.state }));
  return indexInboundReceipts(receipts, links);
}

export async function addBillShipmentDetails(db, fetchAll, bills, env = process.env, { includeReceipts = true } = {}) {
  const inbound = bills.filter(bill => billShipmentDirection(bill) === 'inbound');
  const shipmentBills = bills.filter(bill => billShipmentDirection(bill) === 'outbound' || (!bill.shipment_direction && bill.release_number) ||
    ['trucking', 'shipping', 'brokerage'].includes(bill.bill_type) || billContainers(bill).length);
  const reviewedBills = [...new Set([...inbound, ...shipmentBills])];
  const byId = new Map(reviewedBills.filter(bill => bill.id).map(bill => [bill.id, bill]));
  const candidateIds = [...byId.keys()];
  try {
    for (let i = 0; i < candidateIds.length; i += 200) {
      const result = await db.from('vendor_bills').select('id, warehouse_reference').not('warehouse_reference', 'is', null)
        .in('id', candidateIds.slice(i, i + 200));
      if (result.error) break;
      for (const row of result.data || []) byId.get(row.id).warehouse_reference = row.warehouse_reference;
    }
  } catch { /* Warehouse references are optional on older databases. */ }

  const needsOutboundLookup = shipmentBills.some(bill => bill.release_number || bill.other_reference ||
    bill.warehouse_reference || billContainers(bill).length);
  const [outboundIndex, inboundIndex] = await Promise.allSettled([
    needsOutboundLookup ? loadWarehouseOrders(db, fetchAll, env) : undefined,
    includeReceipts ? loadInboundBillReceipts(db, fetchAll, inbound.filter(bill => bill.id), receiptsFeedConfig(env).source) : undefined,
  ]);
  const findOrder = bill => {
    const match = matchShipmentOrder(bill, outboundIndex.value?.evidence);
    return match.state === 'not_found' && outboundIndex.value?.partial ? { state: 'unavailable' } : match;
  };
  for (const bill of reviewedBills) {
    const direction = billShipmentDirection(bill);
    if (direction === 'outbound' || (!direction && bill.bill_type === 'trucking')) {
      const release = outboundRelease({ ...bill, shipment_direction: 'outbound' }, outboundIndex.value?.references);
      bill.shipment_release = release?.number || null;
      bill.shipment_release_source = release?.source || null;
      bill.shipment_releases_found = release ? [] : severalPossibleReleases({ ...bill, shipment_direction: 'outbound' }, outboundIndex.value?.references);
    }
    if (direction === 'inbound' && includeReceipts) {
      const details = inboundShipment(bill, inboundIndex.value);
      bill.shipment_reference = details.reference;
      bill.shipment_bonded = details.bonded;
    }
    if (bill.release_number || bill.shipment_release || billContainers(bill).length) {
      bill.shipment_evidence = findOrder(bill);
      // kept whole for the duplicate warning; what is SAID on the bill is something else for a bill that is not about an order going out:
      // nothing for what came in; with no direction yet, only an order that its container does name
      if (!looksForOrder(bill)) {
        const byContainer = direction ? null : findOrder({ ...bill, release_number: null, shipment_release: null,
          container_number: [bill.container_number, bill.release_number].filter(Boolean).join(' ') });
        bill.shipment_evidence = { ...bill.shipment_evidence, said: ['matched', 'ambiguous', 'unavailable'].includes(byContainer?.state) && billContainers(bill).length ? byContainer : null };
      }
    }
  }
}

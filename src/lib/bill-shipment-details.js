import { relKey } from './profitability';
import { billReferences, normRef, proposeLinks } from './weight-check';
import { containerNumbers } from './bill-shipment-evidence';
import { mayNameSaleRelease } from './inbound-load-entry';

const CONTAINER_KEY = /^[A-Z]{4}\d{7}$/;

// Max 24 Dec 2026: only a sale release (100x-…) makes a bill with no direction an outbound one; a load number in Release # does not
export function billShipmentDirection(bill) {
  return bill.shipment_direction || (mayNameSaleRelease(bill.release_number) ? 'outbound' : null);
}

// the load number of an inbound bill when it was typed in Release #
export function loadInRelease(bill) {
  const written = String(bill.release_number || '').trim();
  return written && !mayNameSaleRelease(written) ? written : null;
}

// May this bill be told about an order that goes OUT? For what came in: never, so also no “No matching order”. The one exception is
// goods bought for a sale (an inbound bill, not a truck's, with a sale release on it). Only the sentence: the look-up itself is always made,
// because the duplicate warning reads the release and the container of the order from it (second reader, 24 Dec).
export function looksForOrder(bill) {
  const direction = billShipmentDirection(bill);
  if (direction === 'inbound') return !['trucking', 'shipping'].includes(bill.bill_type) && mayNameSaleRelease(bill.release_number);
  return !!direction || !loadInRelease(bill);
}

function references(bill) {
  return [bill.other_reference, bill.warehouse_reference].map(value => String(value || '').trim()).filter(Boolean);
}

// 6 or more letters and digits, not a container number: one that names a single load (a container comes back with another load)
function namesOneLoad(value) {
  const norm = normRef(value);
  return norm.length >= 6 && /\d/.test(norm) && !CONTAINER_KEY.test(norm);
}

// the numbers an inbound bill is looked up with among the receipts: its reference, and the load number typed in Release #
export function receiptNumbers(bill) {
  const first = references(bill)[0] || null;
  const load = loadInRelease(bill);
  if (!load || !namesOneLoad(load) || normRef(load) === normRef(first)) return [first];
  return first ? [first, load] : [load];
}

// What the list and the card show under “Reference”: the bill's reference, and the number typed in Release # when that is another one
export function shownReference(bill) {
  if (![null, 'inbound'].includes(billShipmentDirection(bill))) return null;
  const first = String(bill.shipment_reference || bill.other_reference || '').trim();
  const load = loadInRelease(bill);
  const another = load && (!first || /\d/.test(load)) && !normRef(first).includes(normRef(load)); // “N/A” says nothing next to a reference
  return [first, another ? load : null].filter(Boolean).join(' · ') || null;
}

export function indexOutboundOrders(orders) {
  const byReference = new Map();
  for (const order of orders) {
    const release = String(order.release_number || '').trim();
    if (!release || !relKey(release)) continue;
    const containers = containerNumbers(order.container);
    for (const value of [release, order.booking_number, ...containers]) {
      const key = relKey(value);
      if (key.length < 4) continue;
      if (!byReference.has(key)) byReference.set(key, new Map());
      byReference.get(key).set(relKey(release), release);
    }
  }
  return byReference;
}

export function outboundRelease(bill, byReference = new Map()) {
  if (billShipmentDirection(bill) !== 'outbound') return null;
  const saved = String(bill.release_number || '').trim();
  if (saved) return { number: saved, source: 'Bill' };
  const found = releasesOfReferences(bill, byReference);
  return found.numbers.length === 1 ? { number: found.numbers[0], source: found.source } : null;
}

// An outbound bill with no Release # whose booking or container stands on more than one order: those releases. A person picks; the Hub never does.
export function severalPossibleReleases(bill, byReference = new Map()) {
  if (billShipmentDirection(bill) !== 'outbound' || String(bill.release_number || '').trim()) return [];
  const { numbers } = releasesOfReferences(bill, byReference);
  return numbers.length > 1 ? numbers : [];
}

function releasesOfReferences(bill, byReference) {
  const refs = references(bill);
  const explicit = refs.flatMap(ref => [...ref.matchAll(/\b(?:release|rel)\b\.?\s*(?:(?:number|no)\.?\s*)?[:#]?\s*([A-Z0-9]+(?:\s*[-–—/.]\s*[A-Z0-9]+)*)/gi)]
    .map(match => match[1].replace(/\s+/g, '')).filter(value => /\d/.test(value) && !CONTAINER_KEY.test(relKey(value))));
  const printed = new Map(explicit.map(value => [relKey(value), value]));
  if (printed.size) return { numbers: [...printed.values()], source: 'Bill reference' };

  const matches = new Map();
  for (const ref of refs) {
    const containers = containerNumbers(ref);
    const unlabelled = ref.replace(/^(?:booking|container|reference|ref|bol)\s*(?:no\.?|#|:)*\s*/i, '');
    for (const value of [ref, unlabelled, ...containers]) {
      for (const [key, release] of byReference.get(relKey(value)) || []) matches.set(key, release);
    }
  }
  return { numbers: [...matches.values()], source: 'NT Warehouse Hub' };
}

export function indexInboundReceipts(receipts, linkRows) {
  const byId = new Map();
  const byReference = new Map();
  const linksByBill = new Map();
  const rejectedPairs = new Set();
  const latestLinks = new Map();
  for (const link of linkRows) {
    const key = `${link.bill_id}:${link.receipt_id}`;
    if (!latestLinks.has(key) || latestLinks.get(key).at <= link.at) latestLinks.set(key, link);
  }
  for (const [key, link] of latestLinks) {
    if (link.state === 'rejected') rejectedPairs.add(key);
    if (link.state !== 'confirmed') continue;
    if (!linksByBill.has(link.bill_id)) linksByBill.set(link.bill_id, []);
    linksByBill.get(link.bill_id).push(String(link.receipt_id));
  }
  for (const receipt of receipts) {
    if (receipt.state !== 'present' || receipt.read_complete !== true || [true, 1, '1'].includes(receipt.is_draf)) continue;
    byId.set(String(receipt.id), receipt);
    for (const value of [receipt.reference_number, receipt.nexpac_bill, receipt.info?.cgt_reference, receipt.info?.container_trailer_number]) {
      const ref = normRef(value);
      if (!ref) continue;
      if (!byReference.has(ref)) byReference.set(ref, new Set());
      byReference.get(ref).add(receipt);
    }
  }
  return { byId, byReference, linksByBill, rejectedPairs };
}

export function inboundShipment(bill, index) {
  const reference = references(bill)[0] || null; // the number in Release # is added by shownReference
  if (!index) return { reference, bonded: null };
  const linked = index.linksByBill.get(bill.id);
  const named = number => {
    const receiptBill = { ...bill, other_reference: number };
    return [...new Set(billReferences(receiptBill).flatMap(ref => [...(index.byReference.get(ref.norm) || [])]))]
      .filter(receipt => !index.rejectedPairs.has(`${bill.id}:${receipt.id}`) && proposeLinks(receiptBill, [receipt]).candidates.length);
  };
  // Two numbers: they must name the same receipt. A first number that is itself a load number (or a container) and is not held by the Hub
  // is another load for all the Hub knows, so the second one answers nothing then (second reader, 24 Dec)
  const [first, second] = receiptNumbers(bill);
  const byFirst = linked ? [] : named(first);
  const other = !linked && second && (byFirst.length || !(namesOneLoad(first) || CONTAINER_KEY.test(normRef(first)))) ? named(second) : [];
  const candidates = linked ? linked.map(id => index.byId.get(id)) : [...new Set([...byFirst, ...other])];
  // A shared container or reference may identify multiple different shipments.
  if (!candidates.length || (!linked && candidates.length !== 1) || candidates.some(receipt => !receipt)) return { reference, bonded: null };
  const states = candidates.map(({ is_bonded_order: value }) => [true, 1, '1'].includes(value) ? true : [false, 0, '0'].includes(value) ? false : null);
  const receiptReference = candidates.length === 1 ? candidates[0].reference_number : null;
  return { reference: reference || receiptReference || null, bonded: states.every(state => state === states[0]) ? states[0] : null };
}

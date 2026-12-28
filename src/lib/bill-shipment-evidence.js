const CONTAINER = /\b[A-Z]{4}[\s.\-–—]*\d{6}[\s.\-–—]*\d\b/gi;
const SERVICE_DATE = /\b(?:date of service|service date)\s*[:#]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/i;
const SERVICE_DATE_LINE = /^(?:date of service|service date)\s*[:#]?\s*(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})[ \t]*(?:\r?\n|$)/gim;

export function shipmentKey(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// ONE BILL FOR SEVERAL RELEASES: "1002-9001, 1002-9002" names two orders, not one unknown number. Two or more of the parts must be sale
// releases (100x-…); anything else ("BOL 4455/66", a load number) stays one text, exactly as it was. Split at the same places as
// splitReleases (warehouse-shipping.js); the wide test for a sale release is mayNameSaleRelease (inbound-load-entry.js). This file has no
// imports, so both are written out here. → [] for a bill with one number.
const SALE_RELEASE = /(^|[^0-9])100\d[\s._\u2010-\u2015\u2212\uFF0D-]*\d/;
export function severalReleases(text) {
  const parts = new Map();
  for (const part of String(text || '').split(/\s*(?:[,;&\/+]|\band\b)\s*/i)) {
    const raw = part.trim();
    const key = shipmentKey(raw);
    if (/\d/.test(raw) && !/^[A-Z]{4}\d{7}$/.test(key) && !parts.has(key)) parts.set(key, raw);
  }
  const list = [...parts].map(([key, raw]) => ({ key, raw }));
  return list.filter(part => SALE_RELEASE.test(part.raw)).length > 1 ? list : [];
}

export function containerNumbers(...values) {
  return [...new Set(values.flatMap(value => (String(value || '').match(CONTAINER) || []).map(shipmentKey)))];
}

export function billContainers(bill) {
  return containerNumbers(bill.container_number, bill.other_reference, bill.warehouse_reference, bill.release_number);
}

export function shipmentDate(value) {
  const date = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const ms = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date ? date : null;
}

export function billServiceDate(bill) {
  const printed = String(bill.notes || '').match(SERVICE_DATE)?.[1];
  const [month, day, year] = String(printed || '').split('/');
  return shipmentDate(bill.service_date) || shipmentDate(year ? year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0') : printed);
}

export function notesWithServiceDate(notes, date) {
  const rest = String(notes || '').replace(SERVICE_DATE_LINE, '').trim();
  return date ? ['Date of service: ' + date, rest].filter(Boolean).join('\n') : rest;
}

function canceled(order) {
  return /^(?:cancelled|canceled|void|deleted|draft|obsolete)$/i.test(String(order.status || '').trim()) ||
    /^\s*test\b/i.test(String(order.customer_name || ''));
}

export function indexShipmentOrders(orders, shipments) {
  const byKey = new Map();
  const mirrorByRelease = new Map();
  for (const order of orders || []) {
    const key = shipmentKey(order.release_number);
    if (key && !canceled(order)) mirrorByRelease.set(key, order);
  }
  const currentReleases = new Set();
  const matchedRows = [...(shipments || []), ...(orders || [])];
  for (const row of matchedRows) {
    const key = shipmentKey(row.release_number);
    if (!key) continue;
    const current = row.order_id != null;
    if (!current && currentReleases.has(key)) continue;
    if (current) currentReleases.add(key);
    if (canceled(row)) continue;

    const mirror = current ? mirrorByRelease.get(key) : row;
    const fromSnapshot = containerNumbers(row.container_numbers);
    const containers = fromSnapshot.length ? fromSnapshot : containerNumbers(row.container, mirror?.container);
    const shippedDate = current && !row.is_shipped ? null : shipmentDate(row.shipped_date);
    const loadDate = shipmentDate(row.load_date);
    const order = { release: row.release_number, containers, shipped_date: shippedDate, load_date: loadDate,
      order_id: current ? row.order_id : null, status: row.status || null };
    for (const reference of new Set([key, ...containers])) {
      if (!byKey.has(reference)) byKey.set(reference, new Set());
      byKey.get(reference).add(order);
    }
  }
  return byKey;
}

export function matchShipmentOrder(bill, index) {
  if (!index) return { state: 'unavailable' };
  const several = severalReleases(bill.release_number || bill.shipment_release);
  if (several.length) return matchSeveralOrders(bill, several, index);
  const containers = billContainers(bill);
  const release = shipmentKey(bill.release_number || bill.shipment_release);
  const releaseKey = containers.includes(release) ? '' : release;
  if (!releaseKey && !containers.length) return { state: 'no_reference' };

  const containerMatches = [...new Set(containers.flatMap(container => [...(index.get(container) || [])]))];
  const releaseMatches = releaseKey ? [...(index.get(releaseKey) || [])] : [];
  let matches = releaseKey ? releaseMatches : containerMatches.filter(order => containers.every(container => order.containers.includes(container)));
  if (releaseKey && containers.length) {
    matches = releaseMatches.filter(order => containers.every(container => order.containers.includes(container)));
    if (!matches.length && (releaseMatches.length || containerMatches.length)) {
      const order = releaseMatches.length === 1 ? releaseMatches[0] : null;
      if (order && !order.containers.length && !containerMatches.length) return { state: 'container_unverified', order };
      return { state: 'conflict' };
    }
  }
  if (matches.length > 1) {
    const serviceDate = billServiceDate(bill);
    const onServiceDate = serviceDate ? matches.filter(order => order.shipped_date === serviceDate || order.load_date === serviceDate) : [];
    if (onServiceDate.length === 1) matches = onServiceDate;
  }
  if (matches.length !== 1) return { state: matches.length ? 'ambiguous' : 'not_found' };
  return { state: 'matched', order: matches[0] };
}

// Each release is looked up by itself, with the containers on the bill that are its own. A container of an order that is not on the bill is said.
function matchSeveralOrders(bill, releases, index) {
  const containers = billContainers(bill);
  const own = release => containers.filter(container => [...(index.get(release.key) || [])].some(order => order.containers.includes(container)));
  const orders = releases.map(release => ({ release: release.raw,
    ...matchShipmentOrder({ notes: bill.notes, service_date: bill.service_date, release_number: release.raw, container_number: own(release).join(' ') }, index) }));
  const strays = containers.filter(container => index.has(container) && !releases.some(release => own(release).includes(container)));
  return { state: 'several', orders, ...(strays.length ? { strays } : {}) };
}

function severalText(evidence) {
  const found = evidence.orders.filter(one => one.order);
  const missing = evidence.orders.filter(one => !one.order);
  return [
    found.length ? 'NT Warehouse orders ' + found.map(({ order }) => order.release + ' (' + [order.status, order.shipped_date ? 'shipped ' + order.shipped_date
      : order.load_date ? 'load date ' + order.load_date : 'shipping date unverified', order.containers.length ? 'container ' + order.containers.join(', ') : ''].filter(Boolean).join(', ') + ')').join('; ') + '.' : '',
    missing.length ? 'No single order found for ' + missing.map(one => one.release).join(', ') + '.' : '',
    evidence.strays ? 'Container ' + evidence.strays.join(', ') + ' is on another order.' : '',
  ].filter(Boolean).join(' ');
}

// said: what this bill is told when that is not the whole look-up (addBillShipmentDetails). The duplicate warning asks for the whole one: an
// order that WAS found is why two bills are, or are not, for the same shipment.
export function shipmentEvidenceText(bill, whole) {
  const full = bill.shipment_evidence;
  const evidence = full && full.said !== undefined && !(whole && full.state === 'matched') ? full.said : full;
  if (!evidence) return null;
  if (evidence.state === 'several') return severalText(evidence);
  const order = evidence.order;
  if (evidence.state === 'matched') {
    const shipment = order.shipped_date ? 'shipped ' + order.shipped_date : 'shipping date unverified';
    const scheduled = !order.shipped_date && order.load_date ? ', warehouse load date ' + order.load_date : '';
    const container = order.containers.length ? ', container ' + order.containers.join(', ') : '';
    return 'NT Warehouse order ' + order.release + (order.status ? ' (' + order.status + ')' : '') + ', ' + shipment + scheduled + container;
  }
  if (evidence.state === 'container_unverified') return 'NT Warehouse order ' + order.release + ' found. Its container is unverified.';
  if (evidence.state === 'conflict') return 'The release and container do not match the same NT Warehouse order.';
  if (evidence.state === 'ambiguous') return 'Multiple NT Warehouse orders use this reference. Check the release and date of service.';
  if (evidence.state === 'not_found') return 'No matching order in the available NT Warehouse records.';
  if (evidence.state === 'unavailable') return 'NT Warehouse order lookup unavailable.';
  return null;
}

// ONE BILL FOR SEVERAL RELEASES (Max, 27 Dec 2026: "We need to enable attaching a single bill to two separate release references. This will
// allow the system to properly validate the bill amount instead of flagging it as overcharged.").
//
// Pure rules, no database: the same ones for the bill screen, the validation, the bill's card and the profit reports.
//   • The orders of a bill are written in its Release # as "1002-9001, 1002-9002". Two, three, four… up to MOST_RELEASES.
//   • Another order on the same booking or container is only ever PROPOSED. A person adds it.
//   • The bill counts ONCE: each order gets a share, and the shares always add up to the bill to the cent.
import { containerNumbers, severalReleases, shipmentKey } from './bill-shipment-evidence';
import { isWarehouseTestRow, splitReleases, warehouseContainers } from './warehouse-shipping';

export const MOST_RELEASES = 12;
export const RELEASE_TEXT_MAX = 240;
// How a bill is shared between its orders until a person types other shares (Max decides this one):
//   'container' = the same amount for each container when the bill charges for that many containers; if not, by the estimates
//   'estimate'  = always by the estimates of the orders
export const SHARE_RULE = 'container';

const PART = { shipping: 'shipping', trucking: 'trucking' };
const NEAR_DAYS = 120; // a container comes back with another load, and a booking number can be used again: only orders of the same months
const EXTRA = /\b(demurrage|detention|layover|storage|pre[- ]?pull|overweight|rail swing|chassis|waiting time|redelivery|re[- ]?delivery|surcharge|accessorial|port fees?|fuel|tolls?|extra|additional)\b/i;
const PRIMARY = /\b(line[ -]?haul|trucking|drayage|freight)\b/i;

export function dollars(cents) {
  return (cents < 0 ? '−' : '') + '$' + (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export function centsOf(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

// ── the numbers in Release #
// → [{ key, raw }]: one entry per order; one entry too for a single number, a load number or any text that does not name several releases
export function releasesOn(text) {
  const several = severalReleases(text);
  if (several.length) return several;
  const raw = String(text || '').trim();
  return raw && shipmentKey(raw) ? [{ key: shipmentKey(raw), raw }] : [];
}
export function joinReleases(list) { return list.map(one => one.raw.toUpperCase()).join(', '); }
export function addReleases(text, more) {
  const list = releasesOn(text);
  for (const value of more) for (const one of splitReleases(value)) if (!list.some(have => have.key === one.key)) list.push(one);
  return joinReleases(list);
}
export function removeRelease(text, key) { return joinReleases(releasesOn(text).filter(one => one.key !== key)); }
// what is stored on the bill: the text as it was typed, in capitals. A list that does not fit is refused with a reason. It is never cut: a
// cut release number names another order.
export function releaseText(raw) {
  const text = String(raw || '').trim().toUpperCase();
  if (severalReleases(text).length > MOST_RELEASES) return { error: 'One bill can be for at most ' + MOST_RELEASES + ' releases. Nothing was saved.' };
  if (text.length > RELEASE_TEXT_MAX) return { error: 'The Release # is too long to be a release number. Nothing was saved.' };
  return { value: text || null };
}

// ── the lines of the bill
export function extraCharges(lines) {
  const list = lines || [];
  const hasPrimary = list.some(line => PRIMARY.test(line.description || '') && !EXTRA.test(line.description || ''));
  return list.filter(line => centsOf(line.amount) > 0 && (EXTRA.test(line.description || '')
    || (hasPrimary && line.line_kind === 'charge' && line.description && !PRIMARY.test(line.description))));
}
export function linesTotal(lines) { return (lines || []).length ? lines.reduce((sum, line) => sum + (centsOf(line.amount) || 0), 0) : null; }
// how many the bill charges for: the quantity on its biggest line (2 x 40HC → 2), extras left out
export function mainQuantity(lines) {
  const extras = new Set(extraCharges(lines));
  const main = (lines || []).filter(line => !extras.has(line) && centsOf(line.amount) > 0).sort((a, b) => centsOf(b.amount) - centsOf(a.amount))[0];
  const quantity = main ? Number(main.qty) : NaN;
  return Number.isInteger(quantity) && quantity > 0 ? quantity : null;
}

// ── the orders
// One Warehouse row as the screens need it. typed = the estimates people typed in the Hub: Map('KEY:freight' → amount)
function orderOf(row, typed) {
  const hub = part => centsOf(typed && typed.get(row.release_key + ':' + part)) ?? centsOf(row['manual_' + part]);
  return { key: row.release_key, raw: row.release_number, found: true, order_id: row.order_id, customer: row.customer_name || null, status: row.status || null,
    booking: row.booking_number || null, containers: warehouseContainers(row), date: row.shipped_date || row.load_date || null, shipped: !!row.shipped_date,
    warehouse: { shipping: centsOf(row.freight_estimate), trucking: centsOf(row.trucking_estimate) }, hub: { shipping: hub('freight'), trucking: hub('trucking') } };
}
function usable(row) { return row.release_key && row.section === 'main' && !row.superseded && row.in_latest_feed !== false && row.status !== 'cancelled' && !isWarehouseTestRow(row); }

// the orders written on the bill, in the order they are written
export function ordersOnBill(text, rows, typed) {
  return releasesOn(text).map(({ key, raw }) => {
    const found = rows.filter(row => usable(row) && row.release_key === key);
    if (found.length === 1 && !found[0].conflict) return orderOf(found[0], typed);
    return { key, raw, found: false, several: found.length > 0, containers: [], warehouse: {}, hub: {} };
  });
}

function daysApart(a, b) {
  const days = (Date.parse(String(a || '').slice(0, 10)) - Date.parse(String(b || '').slice(0, 10))) / 86400000;
  return Number.isFinite(days) ? Math.abs(days) : null;
}

// Other orders this bill may be for: the ones whose booking or container is written on the bill, and the ones on the same booking as an order
// already on it. Proposed only. why = the words that say how it was found; printed = the number stands on the bill itself.
export function proposeOrders(bill, rows, typed) {
  const on = releasesOn(bill.release_number).map(one => one.key);
  const text = [bill.other_reference, bill.warehouse_reference, bill.container_number, bill.notes].filter(Boolean).join(' / ');
  const containers = new Set(containerNumbers(text));
  const words = new Set([bill.other_reference, bill.warehouse_reference].concat(text.split(/[\s,;/|+&:#()]+/)).map(shipmentKey).filter(key => key.length >= 6 && /\d/.test(key)));
  const bookings = new Set(rows.filter(row => usable(row) && on.includes(row.release_key)).map(row => shipmentKey(row.booking_number)).filter(key => key.length >= 6));
  const times = new Map(); // a release that stands on two Warehouse orders is never proposed: nobody can tell which one it is
  for (const row of rows) if (usable(row)) times.set(row.release_key, (times.get(row.release_key) || 0) + 1);
  const out = [];
  for (const row of rows) {
    if (!usable(row) || row.conflict || on.includes(row.release_key) || times.get(row.release_key) > 1) continue;
    const apart = daysApart(row.shipped_date || row.load_date, bill.bill_date);
    if (apart !== null && apart > NEAR_DAYS) continue;
    const booking = shipmentKey(row.booking_number);
    const container = warehouseContainers(row).find(number => containers.has(number));
    const printed = (booking.length >= 6 && words.has(booking)) || !!container;
    if (!printed && !bookings.has(booking)) continue;
    out.push({ ...orderOf(row, typed), printed, why: container && !words.has(booking) ? 'container ' + container : 'booking ' + String(row.booking_number).trim() });
  }
  return out.sort((a, b) => Number(b.printed) - Number(a.printed) || String(a.raw).localeCompare(String(b.raw), undefined, { numeric: true }));
}

// ── the estimates
// The estimates of the orders together, from one source for all of them: the Warehouse quotes, else the ones typed in the Hub (the same two the
// price check compares with). both = this bill covers the shipping and the trucking. → { cents, source, each: [cents], missing: [raw] }
export function estimatesTogether(orders, billType, both) {
  const part = PART[billType];
  if (!part || !orders.length) return null;
  const parts = both ? ['shipping', 'trucking'] : [part];
  const amounts = source => orders.map(order => parts.reduce((sum, one) => sum === null || order[source][one] == null ? null : sum + order[source][one], 0));
  for (const source of ['warehouse', 'hub']) {
    const each = amounts(source);
    if (each.every(cents => cents !== null)) return { source, each, cents: each.reduce((sum, cents) => sum + cents, 0), missing: [] };
  }
  const hub = amounts('hub'); const each = amounts('warehouse').map((cents, i) => cents ?? hub[i]);
  return { source: null, each, cents: null, missing: orders.filter((order, i) => each[i] === null).map(order => order.raw) };
}

// ── the share of each order
// whole cents that always add up to the total; the cents left over go to the largest remainders, then to the first orders
export function splitCents(total, weights) {
  const sum = weights.reduce((all, weight) => all + weight, 0);
  const exact = weights.map(weight => total * weight / sum);
  const parts = exact.map(Math.floor);
  const left = total - parts.reduce((all, part) => all + part, 0);
  exact.map((value, i) => ({ i, rest: value - parts[i] })).sort((a, b) => b.rest - a.rest || a.i - b.i).slice(0, left).forEach(({ i }) => { parts[i]++; });
  return parts;
}

// The freight part and the trucking part of every share, when the bill's own lines hold both. In whole cents: the two parts of an order add up
// to its share, and the parts of all orders add up to that part of the bill. (Codex, 28 Dec: rounding each one alone made 100.04 out of 100.02.)
export function partsOfShares(shares, freightPart) {
  const total = shares.reduce((sum, cents) => sum + cents, 0);
  const freight = total ? splitCents(Math.round(total * freightPart), shares) : shares.map(() => 0);
  return shares.map((cents, i) => ({ freight: freight[i], trucking: cents - freight[i] }));
}

// saved = the shares a person typed: { total_cents, shares: { KEY: cents } }. They count only for the bill they were typed for: the same
// orders and the same total. If the bill changed since, the rule is used again and stale says so.
function typedShares(orders, totalCents, saved) {
  const kept = saved && saved.shares;
  if (!kept || typeof kept !== 'object') return null;
  const cents = orders.map(order => kept[order.key]);
  const same = Object.keys(kept).length === orders.length && cents.every(value => Number.isSafeInteger(value) && value >= 0);
  return same && cents.reduce((sum, value) => sum + value, 0) === totalCents ? cents : null;
}

// orders = [{ key, raw, containers? }], estimates = cents for each order (or null). → { rule, words, shares: [{ key, raw, cents }], stale }
export function shareBill({ totalCents, orders, quantity, estimates, saved, rule = SHARE_RULE }) {
  if (!orders.length || !Number.isSafeInteger(totalCents)) return null;
  const answer = (name, words, cents, stale) => ({ rule: name, words, shares: orders.map((order, i) => ({ key: order.key, raw: order.raw, cents: cents[i] })), stale: !!stale });
  if (orders.length === 1) return answer('single', 'The whole bill', [totalCents]);
  const typed = typedShares(orders, totalCents, saved);
  if (typed) return answer('typed', 'Typed by a person', typed);
  const stale = !!(saved && saved.shares);
  const boxes = orders.map(order => (order.containers || []).length || 1);
  const all = boxes.reduce((sum, count) => sum + count, 0);
  if (rule === 'container' && quantity && (quantity === all || quantity === orders.length)) {
    return answer('container', 'The same for each container: the bill charges for ' + quantity, splitCents(totalCents, quantity === all ? boxes : orders.map(() => 1)), stale);
  }
  if ((estimates || []).length === orders.length && estimates.every(cents => cents > 0)) return answer('estimate', 'By the estimate of each order', splitCents(totalCents, estimates), stale);
  return answer('equal', 'The same for each order: not every order has an estimate', splitCents(totalCents, orders.map(() => 1)), stale);
}

// The shares of one bill from rows a report already has: the same answer as on the bill screen. releases = [{ key, raw }], index =
// indexWarehouseShippingReferences(rows), typed = the Hub's own estimates (Map 'KEY:freight' → amount), saved = the shares people typed (Map id → …)
export function sharesOfBill(bill, releases, lines, { index, typed, saved }) {
  const orders = releases.map(({ key, raw }) => {
    const rows = (index.releases.get(key) || []).filter(row => !row.conflict);
    return rows.length === 1 ? { ...orderOf(rows[0], typed), raw } : { key, raw, containers: [], warehouse: {}, hub: {} };
  });
  const both = (bill.shipment_comparisons || []).some(row => row && row.both === true);
  const together = estimatesTogether(orders, bill.bill_type, both);
  return shareBill({ totalCents: centsOf(bill.total_amount), orders, quantity: mainQuantity(lines), estimates: together && together.each, saved: saved && saved.get(bill.id) });
}
export function typedEstimates(rows) { return new Map((rows || []).map(row => [row.release_key + ':' + row.part, row.amount])); }
// the newest shares of each bill, from its events: rows = [{ bill_id, details, created_at }] → Map(bill id → { total_cents, shares })
export function savedShares(rows) {
  const newest = new Map();
  for (const row of rows || []) if (!newest.has(row.bill_id) || String(newest.get(row.bill_id).created_at) <= String(row.created_at)) newest.set(row.bill_id, row);
  return new Map([...newest].filter(([, row]) => row.details && row.details.shares).map(([id, row]) => [id, row.details]));
}

// What a person typed for each order → { shares: { KEY: cents } } or { error }
export function readShares(orders, totalCents, typed) {
  const shares = {}; let sum = 0;
  for (const order of orders) {
    const text = String((typed || {})[order.key] ?? '').replace(/[$,\s]/g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(text)) return { error: 'Type an amount for ' + order.raw + '. It can be 0.00.' };
    shares[order.key] = centsOf(text); sum += shares[order.key];
  }
  if (sum !== totalCents) return { error: 'The shares add up to ' + dollars(sum) + '. The bill is ' + dollars(totalCents) + ': ' + dollars(Math.abs(totalCents - sum)) + (sum < totalCents ? ' is missing.' : ' too much.') };
  return { shares };
}

// ── what a person is told
// "A", "A and B", "A, B and C"
export function listed(words) { return words.length > 1 ? words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1] : words.join(''); }

// The box beside the total: the total is not what the lines add up to, and the bill may be for another order too. Lowering the total to one
// order's part is the wrong repair: it hides the rest of the bill.
export function totalHint({ totalCents, lines, orders, proposals }) {
  const sum = linesTotal(lines);
  if (sum === null || totalCents === null || Math.abs(sum - totalCents) <= 1 || !((proposals || []).length || (orders || []).length > 1)) return null;
  const add = (proposals || []).map(order => order.raw);
  return { cents: sum, add,
    text: 'The lines of this bill add up to ' + dollars(sum) + ', not ' + dollars(totalCents) + '. Keep the whole amount'
      + (add.length ? ' and add ' + (add.length === 1 ? 'the other release, ' + add[0] : 'the other releases, ' + listed(add)) + ' (same ' + proposals[0].why + ').' : ': it is shared between the releases on this bill.') };
}

// May the bill really be for the proposed orders as well? Then they are shown as a question; if not, as one quiet line.
export function askForMore({ totalCents, orders, proposals, together, quantity, lines }) {
  if (!(proposals || []).length) return false;
  if (!orders.length || !!totalHint({ totalCents, lines, orders, proposals })) return true;
  if (quantity && quantity > orders.reduce((sum, order) => sum + (order.containers.length || 1), 0)) return true;
  return !!(together && together.cents && totalCents > together.cents);
}

// What still needs a person, in plain words. Never hidden because the total is nearly right.
export function needsALook({ totalCents, orders, together, billType, lines }) {
  const out = []; const word = PART[billType]; const several = orders.length > 1;
  for (const order of orders) {
    if (!order.found) out.push(order.raw + (order.several ? ' is on more than one Warehouse order. Check which one this bill is for.' : ' is not in the Warehouse orders the Hub has. Check the number.'));
    for (const other of order.other_bills || []) out.push(order.raw + ' already has a ' + word + ' bill: ' + [other.vendor, other.number].filter(Boolean).join(' ') + '. Check that it is not the same charge twice.');
  }
  const priceless = together ? orders.filter((order, i) => order.found && together.each[i] === null).map(order => order.raw) : [];
  if (priceless.length) out.push(listed(priceless) + (priceless.length === 1 ? ' has' : ' have') + ' no ' + word + ' estimate, so the bill cannot be compared yet.');
  const extras = extraCharges(lines); const extraCents = linesTotal(extras) || 0;
  const over = together && together.cents !== null && totalCents !== null ? totalCents - together.cents : 0;
  const estimates = several ? 'the ' + orders.length + ' estimates together' : 'the estimate';
  if (over > 0) out.push('The bill is ' + dollars(over) + ' more than ' + estimates + '. The Hub asks who paid it when the bill is validated.');
  if (over < 0) out.push('The bill is ' + dollars(-over) + ' less than ' + estimates + '.');
  for (const line of extras) out.push(line.description + ', ' + dollars(centsOf(line.amount)) + ', is not in the estimates. Check that it was agreed.');
  if (over > 0 && extraCents > over) out[out.length - 1] += ' Without ' + (extras.length === 1 ? 'it' : 'these charges') + ' the bill is ' + dollars(extraCents - over) + ' under ' + estimates + '.';
  return out;
}

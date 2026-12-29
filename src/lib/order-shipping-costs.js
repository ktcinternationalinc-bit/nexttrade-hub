// The bills of an order, and what its shipping and trucking cost (Max, 24 Dec 2026: "bills related to the order, I should be able to click
// the bills for that related order from there"). One answer for the yellow box in My work and for the order page.
// PURE: no reads, no writes, no "use client". It never changes a bill, an order or a payment.
//
// 1. matchOrderBills  = which bills belong to which order.
// 2. costGroup        = one bill can cover several orders, or the shipping and the trucking of one order: those are compared together.
// 3. orderShippingCosts = the shipping line and the trucking line of one order, in plain words, with what to do.
import { relKey } from './profitability';
import { containerNumbers } from './bill-shipment-evidence';
import { indexWarehouseShippingReferences, nameCore, namesAgree, outboundBillReleases, splitReleases } from './warehouse-shipping';
import { isUsBill } from './release-costs-feed';
import { payerOf, priceOf } from './invoice-who-pays';
import { sameVendor } from './release-vendor';
import { LANE_NAME, moneyText, toCents } from './shipping-cost-words';

export var LANES = ['freight', 'trucking'];
var BILL_LANE = { shipping: 'freight', trucking: 'trucking' };
// the boxes in the warehouse, exactly as they are named there
export var NAME_BOX = { freight: 'Freight Forwarder', trucking: 'Trucker Name' };
var REOPEN = ' This order is closed. If the box is locked, somebody who may reopen orders has to reopen it first.';
// An order becomes final only with a checked bill that has its file and is linked to the order.
var ATTACH = 'At “Bill file” press “＋ Attach the bill”: without the file the order cannot become final.';
// A container or a booking number is used again after some months, so the bill has to be near the ship date. 60 days hid real matches.
export var MATCH_DAYS = 120;
// the warehouse amount is often typed without the cents
export var ROUNDING_CENTS = 100;

// More than 1.5 times, or less than half, of what it is compared with looks mistyped (a dropped decimal point: 15000 for 1,500.00).
export function looksMistyped(typed, expected) {
  return !!typed && !!expected && (typed * 2 > expected * 3 || typed * 2 < expected);
}
function near(a, b) { return a != null && b != null && Math.abs(a - b) <= ROUNDING_CENTS; }
function dayNumber(v) { var t = Date.parse(String(v || '').slice(0, 10) + 'T00:00:00Z'); return Number.isFinite(t) ? t / 864e5 : null; }
function sum(list) { return list.reduce(function (s, v) { return s + v; }, 0); }
function uniq(list) { return list.filter(function (x, i) { return list.indexOf(x) === i; }); }

// "IN-100 REVISED" is the newer copy of bill IN-100
export function billNumberKey(number) {
  var text = String(number || '');
  return { key: relKey(text.replace(/\brevis(?:ed|ion)\b/ig, '')), revised: /\brevis(?:ed|ion)\b/i.test(text) };
}
// A row without a bill number is not a bill of an order: the pages of an account statement were loaded that way.
function isOrderBill(b) { return !!b && b.record_status === 'active' && !b.deleted_at && !!relKey(b.bill_number) && isUsBill(b); }

// The copy that was replaced never counts beside the revised one. Two bills that only share a number both stay.
export function withoutReplaced(bills) {
  var groups = {};
  bills.forEach(function (b) { var n = billNumberKey(b.bill_number); var k = nameCore(b.vendor_name) + '|' + n.key; (groups[k] = groups[k] || []).push({ bill: b, revised: n.revised }); });
  var gone = {};
  Object.keys(groups).forEach(function (k) {
    var revised = groups[k].filter(function (x) { return x.revised; }); if (!revised.length) { return; }
    var keep = revised.slice().sort(function (a, b) {
      return String(b.bill.bill_date || '').localeCompare(String(a.bill.bill_date || '')) || String(b.bill.created_at || '').localeCompare(String(a.bill.created_at || '')) || String(b.bill.id).localeCompare(String(a.bill.id));
    })[0].bill;
    groups[k].forEach(function (x) { if (x.bill !== keep) { gone[x.bill.id] = true; } });
  });
  return bills.filter(function (b) { return !gone[b.id]; });
}

// The bills loaded from an account statement keep only the unpaid rest as their amount; the lines hold the full bill, before and after
// somebody checked it. An amount a person agreed lower with the company (original_total_amount is kept then) stands.
export function fullBillCents(bill) {
  var total = toCents(bill.total_amount); var lines = toCents(bill.lines_total);
  var fromStatement = bill.original_total_amount == null && /ACCOUNTING_STATEMENT/i.test(String(bill.notes || ''));
  return fromStatement && lines !== null && total !== null && lines > total ? lines : total;
}

function references(value) {
  return uniq([relKey(value)].concat(String(value || '').split(/[\s,;/&|]+/).map(relKey)))
    .filter(function (k) { return k && k.length >= 6 && (k.match(/\d/g) || []).length >= 4; });
}
function bookingIndex(index) {
  var out = new Map();
  index.releases.forEach(function (rows) { rows.forEach(function (row) {
    references(row.booking_number).forEach(function (k) { if (!out.has(k)) { out.set(k, []); } out.get(k).push(row); });
  }); });
  return out;
}
function sameCompany(a, b) { return !!nameCore(a) && !!nameCore(b) && (namesAgree(a, b) || sameVendor(a, b)); }

// The orders of a bill without a typed release number: a release number in its references, else its container, booking number, or the bill
// number typed on the order beside the same company. The company's name alone is never enough. bookingOnly = only the booking number.
function findOrders(bill, index, bookings, bookingOnly) {
  var refs = [bill.other_reference, bill.warehouse_reference, bill.release_number];
  var hits = new Map();
  function add(row, how) { if (row.release_key && !row.conflict && !hits.has(row)) { hits.set(row, how); } }
  refs.forEach(function (ref) { splitReleases(ref).forEach(function (part) {
    var rows = index.releases.get(part.key) || []; if (rows.length === 1) { add(rows[0], 'release'); }
  }); });
  if (hits.size) { return bookingOnly ? new Map() : hits; }
  var billed = dayNumber(bill.bill_date || bill.created_at);
  function inTime(row) { var shipped = dayNumber(row.shipped_date || row.ship_date); return billed !== null && shipped !== null && Math.abs(billed - shipped) <= MATCH_DAYS; }
  if (!bookingOnly) { containerNumbers.apply(null, refs).forEach(function (c) { (index.containers.get(c) || []).filter(inTime).forEach(function (row) { add(row, 'container'); }); }); }
  refs.forEach(function (ref) { references(ref).forEach(function (k) { (bookings.get(k) || []).filter(inTime).forEach(function (row) { add(row, 'booking'); }); }); });
  if (bookingOnly) { return hits; }
  var number = billNumberKey(bill.bill_number).key;
  [['shipping', 'freight_forwarder'], ['trucking', 'trucker_name']].forEach(function (x) {
    (index.invoices.get(x[0] + ':' + number) || []).forEach(function (row) { if (sameCompany(row[x[1]], bill.vendor_name)) { add(row, 'invoice'); } });
  });
  return hits;
}

// → Map: warehouse row id → { freight: [], trucking: [], other: [] }. Each entry: { id, number, vendor, cents, openCents, checked, kind, how,
// releases, unknown, asks, linked, file, bill }. linked = the outbound rule (checking a bill, closing an order) finds the same orders by
// itself; when it does not, somebody has to type the release number on the bill. asks = the Bills screen links the bill to the same orders and the same amount, so it asks there who paid an extra. releases = every order on that bill; unknown = a release number on the bill that the warehouse list does not have
// (then the bill is never compared with the other orders alone); bill = the record itself (server side only, never sent to a screen).
export function matchOrderBills(bills, warehouseRows, readyIndex) {
  var index = readyIndex || indexWarehouseShippingReferences(warehouseRows);
  var bookings = bookingIndex(index); var out = new Map();
  withoutReplaced((bills || []).filter(isOrderBill)).forEach(function (b) {
    var lane = BILL_LANE[b.bill_type] || null; var hits = new Map(); var unknown = []; var asks = false; var cents = fullBillCents(b); var rule = lane ? outboundBillReleases(b, index).releases.map(function (r) { return r.key; }) : [];
    if (lane && b.shipment_direction === 'inbound') { lane = null; } // an inbound truck is never this order's shipping cost
    if (lane && b.shipment_direction === 'outbound') {
      var linked = outboundBillReleases(b, index);
      linked.releases.forEach(function (r) {
        var rows = index.releases.get(r.key) || [];
        if (rows.length === 1 && !rows[0].conflict) { hits.set(rows[0], linked.containers ? 'container' : linked.invoice ? 'invoice' : 'release'); } else { unknown.push(String(r.raw || r.key)); }
      });
      var known = hits.size;
      // Marking a bill as outbound must not make it lose an order: its booking number says more than the outbound rule reads.
      if (!splitReleases(b.release_number).length) { findOrders(b, index, bookings, known > 0).forEach(function (how, row) { if (!hits.has(row)) { hits.set(row, how); } }); }
      asks = known > 0 && known === hits.size && cents === toCents(b.total_amount);
    } else if (lane) { hits = findOrders(b, index, bookings); } else {
      splitReleases(b.release_number).forEach(function (r) { var rows = index.releases.get(r.key) || []; if (rows.length === 1) { hits.set(rows[0], 'release'); } });
    }
    var releases = Array.from(hits.keys()).map(function (row) { return { rowId: row.id, key: row.release_key, raw: String(row.release_number || row.release_key) }; });
    hits.forEach(function (how, row) {
      if (!out.has(row.id)) { out.set(row.id, { freight: [], trucking: [], other: [] }); }
      out.get(row.id)[lane || 'other'].push({ id: String(b.id), number: String(b.bill_number || '').trim(), vendor: String(b.vendor_name || '').trim(),
        cents: cents, openCents: toCents(b.total_amount), checked: b.validation_status === 'validated' && !b.disputed,
        kind: lane || (b.shipment_direction === 'inbound' ? 'inbound ' : '') + String(b.bill_type || b.category || 'bill').replace(/_/g, ' '), how: how, releases: releases, unknown: unknown, asks: asks,
        linked: releases.every(function (r) { return rule.indexOf(r.key) >= 0; }), file: !!String(b.attachment_path || '').trim(), bill: b });
    });
  });
  return out;
}

// What KTC expected to pay for one part of one order, and what was typed for it in the warehouse. null = the customer pays that part.
export function laneFigures(row, part) {
  var payer = payerOf(row.terms, part);
  if (payer === 'customer') { return null; }
  var price = payer === 'ktc' ? toCents(priceOf(row.terms, part)) : null;
  var typedCents = toCents(row[part + '_final']) || null;
  return { payer: payer, estimateSource: price != null ? 'Invoice' : 'Warehouse', expectedCents: price ?? (toCents(row[part + '_estimate']) || null), typedCents: typedCents,
    typedShared: !!typedCents && (row.flags || []).includes(part + '_wire_shared_by_several_orders'),
    company: String((part === 'freight' ? row.freight_forwarder : row.trucker_name) || '').trim() };
}

function otherLane(part) { return part === 'freight' ? 'trucking' : 'freight'; }
function billsOf(matched, row, part) { var m = matched.get(row.id); return m ? m[part] : []; }

// may this bill cover the other part of its order too? Only when the order names the bill's company there as well.
export function mayCoverBoth(bill, row) { return !!row && !row.conflict && sameCompany(bill.bill_type === 'shipping' ? row.trucker_name : row.freight_forwarder, bill.vendor_name); }

// Everything that has to be compared together, starting from one part of one order: the other orders on the same bill and the other bills of
// those orders. ctx = { matched, rows: Map id → warehouse row, floor }.
export function costGroup(row, part, ctx) {
  var loads = []; var bills = []; var seen = {}; var queue = [{ row: row, part: part }]; var hidden = false;
  // the only bill may be one of the other part that covers both
  if (!billsOf(ctx.matched, row, part).length && billsOf(ctx.matched, row, otherLane(part)).length) {
    var whole = costGroup(row, otherLane(part), ctx);
    if (whole.loads.some(function (l) { return l.row.id === row.id && l.part === part; })) { return whole; }
  }
  while (queue.length) {
    var at = queue.shift(); var k = at.row.id + ':' + at.part; if (seen[k]) { continue; }
    seen[k] = true; loads.push(at);
    billsOf(ctx.matched, at.row, at.part).forEach(function (b) {
      if (!bills.some(function (x) { return x.id === b.id; })) { bills.push(b); }
      b.releases.forEach(function (r) { var other = ctx.rows.get(r.rowId); if (other) { queue.push({ row: other, part: at.part }); } });
    });
  }
  // one bill for the shipping and the trucking of the same order: the same company does both, the other part has no bill of its own, and the
  // amount fits the two together better than the one alone
  var other = otherLane(part);
  var mine = loads.map(function (l) { return laneFigures(l.row, part); }); var theirs = loads.map(function (l) { return laneFigures(l.row, other); });
  if (bills.length && theirs.every(function (f, i) { return f && f.expectedCents && sameCompany(f.company, bills[0].vendor) && !billsOf(ctx.matched, loads[i].row, other).length; }) &&
    mine.every(function (f) { return f && f.expectedCents; }) && bills.every(function (b) { return b.cents !== null; })) {
    var billed = sum(bills.map(function (b) { return b.cents; })); var one = sum(mine.map(function (f) { return f.expectedCents; })); var both = one + sum(theirs.map(function (f) { return f.expectedCents; }));
    if (Math.abs(billed - both) < Math.abs(billed - one)) { loads = loads.concat(loads.map(function (l) { return { row: l.row, part: other }; })); }
  }
  loads.sort(function (a, b) { return LANES.indexOf(a.part) - LANES.indexOf(b.part) || String(a.row.release_number || '').localeCompare(String(b.row.release_number || ''), 'en', { numeric: true }); });
  // an order or a bill from before the dates this person may see: nothing of the group is shown, a part of it would be a wrong total
  function before(v) { var d = String(v || '').slice(0, 10); return !!d && d < ctx.floor; }
  if (ctx.floor) { hidden = loads.some(function (l) { return before(l.row.shipped_date || l.row.ship_date); }) || bills.some(function (b) { return before(b.bill.bill_date || b.bill.created_at); }); }
  return { loads: loads, bills: bills, hidden: hidden };
}

function dot(name) { return String(name || '').replace(/\.+$/, ''); }
function andList(list) { return list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]; }
function plainAmount(cents) { return (Number(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2, useGrouping: false }); }

// One line: everything a person needs to know about one part of an order, in plain words.
// opts: { canOpenBills, canLeave: false when this person may not press "Leave it as it is", answerFor(billId, billCents, expectedCents) → who paid the extra or null, answerText(answer), paid: the payment status of
// the checked bill, fileMissing, stale: true when a bill that was here is gone }
export function costLine(row, part, ctx, opts) {
  var o = opts || {}; var g = costGroup(row, part, ctx);
  var parts = LANES.filter(function (p) { return g.loads.some(function (l) { return l.part === p; }); });
  var figures = g.loads.map(function (l) { return Object.assign({ row: l.row, part: l.part }, laneFigures(l.row, l.part) || { customer: true, expectedCents: null, typedCents: null, company: '' }); });
  var own = figures.filter(function (f) { return f.row.id === row.id && f.part === part; })[0];
  var many = figures.length > 1;
  var expected = figures.every(function (f) { return f.expectedCents !== null; }) ? sum(figures.map(function (f) { return f.expectedCents; })) : null;
  var typedOnes = figures.filter(function (f) { return f.typedCents !== null; });
  var typed = typedOnes.length ? sum(typedOnes.map(function (f) { return f.typedCents; })) : null;
  var vendor = uniq(g.bills.map(function (b) { return b.vendor; })).join(', ');
  var unchecked = g.bills.filter(function (b) { return !b.checked; });
  var disputed = g.bills.some(function (b) { return b.bill.disputed; });
  var foreign = g.bills.some(function (b) { return b.bill.currency && b.bill.currency !== 'USD'; });
  var unknown = uniq(g.bills.reduce(function (all, b) { return all.concat(b.unknown); }, []));
  var withheld = !o.canOpenBills && unchecked.length > 0; // an unchecked bill is shown only to people who may open bills
  var billed = !g.bills.length || foreign || g.hidden || withheld || o.stale || unknown.length || g.bills.some(function (b) { return b.cents === null; }) ? null : sum(g.bills.map(function (b) { return b.cents; }));
  var wrongCompany = own.company && g.bills.length && g.bills.every(function (b) { return !sameVendor(own.company, b.vendor); });
  var releases = uniq(figures.map(function (f) { return String(f.row.release_number || f.row.release_key); }));

  // Which typed number is wrong, and what it should be. The right number is said only when the bill leaves one answer.
  var fixes = [];
  figures.forEach(function (f) {
    if (f.typedCents === null) { return; }
    var release = String(f.row.release_number || f.row.release_key);
    var otherBills = billsOf(ctx.matched, f.row, otherLane(f.part)).filter(function (b) { return b.checked && b.releases.length === 1; });
    var otherTotal = otherBills.length ? sum(otherBills.map(function (b) { return b.cents || 0; })) : null;
    var right = null; var wrong = false;
    if (billed !== null) {
      var rest = figures.filter(function (x) { return x !== f; });
      if (!rest.length) { right = billed; wrong = !near(f.typedCents, billed); }
      else if (rest.every(function (x) { return x.typedCents !== null; })) {
        var left = billed - sum(rest.map(function (x) { return x.typedCents; }));
        if (near(f.typedCents, left)) { wrong = false; }
        else if (looksMistyped(f.typedCents, f.expectedCents) && rest.every(function (x) { return !looksMistyped(x.typedCents, x.expectedCents); }) && left > 0) { wrong = true; right = left; }
        else { wrong = looksMistyped(f.typedCents, f.expectedCents) || (otherTotal !== null && near(f.typedCents, otherTotal)); }
      } else { wrong = looksMistyped(f.typedCents, f.expectedCents); }
    }
    var otherBox = !near(f.typedCents, right !== null ? right : f.expectedCents) && otherTotal !== null && near(f.typedCents, otherTotal) && f.typedCents !== f.expectedCents;
    if (billed === null && otherBox) { wrong = true; }
    if (wrong) { fixes.push({ release: release, part: f.part, typedCents: f.typedCents, rightCents: right, otherBox: otherBox, closed: f.row.status === 'closed', link: f.row.source_link || null }); }
  });

  var difference = billed !== null && expected !== null ? billed - expected : null;
  var group;
  if (disputed || foreign || g.hidden || o.stale || unknown.length) { group = 'look'; }
  else if (wrongCompany && !unchecked.length) { group = 'name'; }
  else if (unchecked.length) { group = 'unchecked'; }
  else if (g.bills.length) { group = fixes.length ? 'typed' : difference ? 'charged' : o.paid === 'unmatched' ? 'look' : typed !== null && !near(typed, billed) ? 'typed' : 'ok'; }
  else if (fixes.length) { group = 'typed'; }
  else { group = typed !== null || expected !== null ? 'missing' : 'ok'; }

  var name = LANE_NAME[parts[0]]; var both = parts.length > 1;
  var company = own.company || vendor; var asked = company || 'the company';
  var numbers = andList(g.bills.map(function (b) { return b.number; }));
  var several = g.bills.length > 1;
  // Bills asks who paid the extra of ONE bill, measured from the same expected amount (one bill for both parts: from the two together, see
  // bothPartsEstimates). Anything else is answered on the order itself.
  var askThere = g.bills.length === 1 && g.bills[0].asks && (both || releases.length === 1 || figures.every(function (f) { return f.estimateSource === 'Warehouse'; }));
  var extra = difference > 0 ? difference : 0;
  var leave = o.canLeave === false ? 'A manager can close this line.' : '';
  // what is still missing on the bills themselves
  var shown = g.hidden || withheld ? [] : g.bills;
  var noNumber = shown.filter(function (b) { return !b.linked && !splitReleases(b.bill.release_number).length; });
  var noFile = shown.filter(function (b) { return !b.file; });
  function which(list) { return several ? (list.length > 1 ? 'bills ' : 'bill ') + andList(list.map(function (b) { return b.number; })) : 'the bill'; }
  var missing = [noNumber.length ? 'The release number is missing on ' + which(noNumber) + '.' : '',
    noFile.length ? 'The file of ' + which(noFile) + ' is missing.' : o.fileMissing && !unchecked.length ? 'The file of the bill is missing.' : ''].filter(Boolean).join(' ');
  var answer = g.bills.length === 1 && extra && o.answerFor ? o.answerFor(g.bills[0].id, billed, expected) : null;
  // one short line that says what is going on
  var words = [];
  if (g.hidden) { words.push('This bill also covers orders before the dates you can see. Ask a super admin.'); }
  else if (o.stale) { words.push('A bill that was on this order was moved or removed. Look at the bills of this order.'); }
  else if (disputed) { words.push((several ? 'One of these bills is' : 'This bill is') + ' in dispute.'); }
  else if (unknown.length) { words.push('The bill also names ' + andList(unknown) + ', which the warehouse list does not have, so it is not compared.'); }
  else if (foreign) { words.push('The bill is not in US dollars, so it is not compared.'); }
  else if (group === 'unchecked') { words.push(withheld ? 'The bill is in the Hub, not checked yet. You need access to Bills to see it.' : unchecked.length === g.bills.length ? 'Not checked yet.' : andList(unchecked.map(function (b) { return b.number; })) + ' is not checked yet.'); }
  else if (!g.bills.length) { words.push(own.customer ? 'The customer pays this part.' : 'No bill in the Hub yet.'); }
  else { words.push('Checked.'); }
  if (wrongCompany) { words.push('The order says ' + dot(own.company) + '. The bill is from ' + dot(vendor) + '.'); }
  if (!g.hidden && !withheld && (releases.length > 1 || both || several) && g.bills.length) {
    words.push((several ? g.bills.length + ' bills' : 'One bill') + ' for ' + (both ? 'the shipping and the trucking of ' : '') + andList(releases) + '.');
  }
  if (group === 'charged' && extra) { words.push(answer ? o.answerText(answer) + '.' : askThere ? 'Say who paid the extra ' + moneyText(extra) + '.' : 'The company charged ' + moneyText(extra) + ' more than expected. ' + (leave || 'Say why with “Leave it as it is”.')); }
  if (group === 'charged' && difference < 0) { words.push('The company charged ' + moneyText(difference) + ' less than expected.'); }
  fixes.forEach(function (f) {
    if (!f.otherBox && f.rightCents !== null && releases.length === 1 && group === 'typed') { words.push('The warehouse says ' + moneyText(f.typedCents) + ', the bill says ' + moneyText(f.rightCents) + '.'); }
    if (f.otherBox) { words.push(moneyText(f.typedCents) + ' is the ' + LANE_NAME[otherLane(f.part)].toLowerCase() + ' bill, typed in the ' + LANE_NAME[f.part].toLowerCase() + ' box' + (releases.length > 1 ? ' of ' + f.release : '') + '.'); }
  });
  if (fixes.length && g.bills.length && releases.length > 1) { words.push(fixes.map(function (f) { return moneyText(f.typedCents) + ' typed on order ' + f.release; }).join(' and ') + (fixes.length > 1 ? ' are' : ' is') + ' wrong.'); }
  if (fixes.length) { words.push(group === 'typed' && g.bills.length ? 'The bill counts, not the typed number' + (extra && !answer && askThere ? '.' : leave ? '. ' + leave : ': press “Leave it as it is”.') : 'The typed number is only a note. The checked bill replaces it.'); }
  if (!g.bills.length && !fixes.length && typed !== null && expected !== null && typed !== expected) { words.push('Typed in the warehouse: ' + moneyText(typed - expected) + (typed > expected ? ' more' : ' less') + ' than expected.'); }
  if (figures.some(function (f) { return f.typedShared; }) && !g.bills.length) { words.push('The same amount and date is typed on another order too: it may be one payment for several orders.'); }
  if (o.paid === 'unmatched') { words.push('The payment does not match the bill. Check it in Wires.'); }
  if (missing) { words.push(missing); }

  // what to do, in order. button = opens something; the rest is words only. card = open the bill itself, not its checking window: the release
  // number and the file are entered there, also on a bill that is checked already.
  var todo = [];
  function typeNumber(b) { return noNumber.indexOf(b) >= 0 ? 'Press Edit, type ' + b.releases.map(function (r) { return r.raw; }).sort().join(', ') + ' at “Release #” and press Save.' : ''; }
  function attach(b) { return noFile.indexOf(b) >= 0 ? ATTACH : ''; }
  function billStep(kind, b, how) { todo.push({ kind: kind, bill: { id: b.id, number: b.number, vendor: b.vendor }, label: 'Open bill ' + b.number, card: kind === 'complete_bill' || noNumber.indexOf(b) >= 0, how: how.filter(Boolean).join(' ') }); }
  var asked2 = !unchecked.length && extra && !answer && askThere;
  if (o.canOpenBills && !g.hidden) {
    (unchecked.length ? unchecked : asked2 ? g.bills : []).forEach(function (b) {
      if (!unchecked.length) { billStep('who_paid', b, ['Say on the bill who paid the extra ' + moneyText(extra) + '.', typeNumber(b), attach(b)]); return; }
      var amounts = several ? moneyText(b.cents) + ' on this one.' : difference ? moneyText(billed) + ' billed, ' + moneyText(expected) + ' expected.' : '';
      // without the number the bill cannot be checked; typing it marks the bill as outbound
      if (typeNumber(b)) { billStep('open_bill', b, [typeNumber(b), 'Then press Validate' + (amounts ? ': ' + amounts : '.'), attach(b)]); return; }
      billStep('open_bill', b, ['Check it' + (amounts ? ': ' + amounts : '.'), b.bill.shipment_direction ? '' : 'At “This bill is for” press Outbound.', attach(b)]);
    });
  }
  if (wrongCompany) {
    // the name as this order already writes it, when the same company stands in the other box
    var written = String((part === 'freight' ? row.trucker_name : row.freight_forwarder) || '').trim(); var rightName = written && sameVendor(written, vendor) ? written : dot(vendor);
    todo.push({ kind: 'fix_warehouse', link: row.source_link || null, label: 'Fix the name in the warehouse', how: 'Shipping In Process → ' + NAME_BOX[part] + ' → change ' + own.company + ' to ' + rightName + ' → Submit.' + (row.status === 'closed' ? REOPEN : '') });
  }
  if (o.canOpenBills && !g.hidden && !asked2) {
    g.bills.forEach(function (b) { if (b.checked && (typeNumber(b) || attach(b))) { billStep('complete_bill', b, [typeNumber(b), attach(b)]); } });
  }
  // The amount typed in the warehouse is only a note since the order can close before its bill (25 Dec 2026): nobody can or has to change it there.
  if (!g.bills.length && !own.customer && !o.stale) {
    todo.push({ kind: 'ask_company', label: 'Ask ' + asked + ' for the bill', how: 'Give them release ' + releases[0] + '. When it comes: Accounting → Bills → + Add bill → Release number ' + releases[0] + ' → Save.' });
  }

  return {
    key: [row.source, row.release_key, part].join(':'), part: part, parts: parts, name: both ? 'Shipping and trucking' : name, company: company, group: group, releases: releases,
    customer: uniq(figures.map(function (f) { return String(f.row.customer_name || '').trim(); }).filter(Boolean)).join(', '), shipDate: String(row.shipped_date || row.ship_date || '').slice(0, 10) || null,
    loads: figures.map(function (f) { return { release: String(f.row.release_number || f.row.release_key), part: f.part, expectedCents: f.expectedCents, typedCents: f.typedCents }; }),
    order: row.order_id && row.source && row.release_number ? { id: row.order_id, source: row.source, release: String(row.release_number).trim() } : null,
    expectedCents: expected, typedCents: typed, typedWrong: fixes.length > 0, billedCents: billed, differenceCents: difference, extraCents: extra, many: many,
    billedWords: billed !== null ? '' : withheld ? 'In the Hub' : g.bills.length || o.stale ? 'See the order' : 'Not received yet',
    checked: g.bills.length > 0 && !unchecked.length, answer: answer,
    bills: o.canOpenBills && !g.hidden ? g.bills.map(function (b) { return { id: b.id, number: b.number, vendor: b.vendor, cents: b.cents, openCents: b.openCents, checked: b.checked }; }) : [],
    numbers: withheld || g.hidden ? '' : numbers, missing: missing, sentence: words.filter(Boolean).join(' '), todo: todo
  };
}

// v55.83-AMH — what the order page expects for one bill, so the bill itself shows the same amount (Max, 29 Dec 2026: the order said "say on the
// bill who paid the extra", and the bill showed no extra and no question). ids = the bills asked about; ctx as in costGroup, with the terms read.
// → Map: bill id → { releases: [{ key, raw }], estimate: { cents, source, both } or null, fullCents }. estimate null = the order page does not
// compare this bill alone: several bills together, a release the warehouse list does not have, a part the customer pays, or no expected amount.
// fullCents is there only for a bill from an account statement: the bill itself holds the unpaid rest, which is never compared.
export function expectedOnOrders(ids, ctx) {
  var out = new Map(); var want = new Set(ids.map(String));
  ctx.matched.forEach(function (match, rowId) { LANES.forEach(function (part) { match[part].forEach(function (b) {
    if (!want.has(b.id) || out.has(b.id)) { return; }
    var g = costGroup(ctx.rows.get(rowId), part, ctx); var rest = b.cents !== null && b.openCents !== null && b.cents !== b.openCents;
    var alone = g.bills.length === 1 && !b.unknown.length && b.cents !== null && !rest;
    var figures = alone ? g.loads.map(function (l) { return laneFigures(l.row, l.part); }) : [];
    var known = figures.length > 0 && figures.every(function (f) { return f && f.expectedCents !== null; });
    out.set(b.id, { releases: b.releases.map(function (r) { return { key: r.key, raw: r.raw }; }), estimate: !known ? null
      : Object.assign({ cents: sum(figures.map(function (f) { return f.expectedCents; })), source: figures.every(function (f) { return f.estimateSource === 'Invoice'; }) ? 'invoice' : 'warehouse' },
        new Set(g.loads.map(function (l) { return l.part; })).size > 1 ? { both: true } : {}), fullCents: rest ? b.cents : null });
  }); }); });
  return out;
}

// The two lines of one order for the order page, and the bills that are not shipping or trucking.
export function orderShippingCosts(row, ctx, optsFor) {
  var lanes = []; var done = {};
  LANES.forEach(function (part) {
    if (done[part]) { return; }
    var line = costLine(row, part, ctx, optsFor ? optsFor(part) : {});
    line.parts.forEach(function (p) { done[p] = true; });
    var own = laneFigures(row, part);
    // nothing is known about this part: no company, no amount and no bill
    if (own && !own.company && own.expectedCents === null && own.typedCents === null && !line.bills.length && line.billedCents === null && line.billedWords === 'Not received yet') { return; }
    lanes.push(line);
  });
  var m = ctx.matched.get(row.id);
  return { lanes: lanes, others: ((m && m.other) || []).map(function (b) { return { id: b.id, number: b.number, vendor: b.vendor, cents: b.cents, checked: b.checked, kind: b.kind }; }) };
}

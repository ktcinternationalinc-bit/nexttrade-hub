// HOW THE SHIPPING ON AN INVOICE WAS BROKEN DOWN (Max, 30 Dec 2026: "if I click in it, to show me ... how it was broken down",
// "a field that shows the actual cost and the customer cost for each one of them", "there should be at least a $500 difference ... if it's not,
// there should just be a warning, a soft warning").
//
// PURE: no reads, no writes, no "use client". It works out nothing new about bills: which bill belongs to an order, and how much it is, comes
// from order-shipping-costs.js (the Orders screen uses the same). This file only puts the parts, the bills and the invoice lines beside each
// other. INTERNAL: never printed, never in the PDF, never sent to a customer or to Wave.
import { isTransportLine } from './profitability';
import { isSurchargeOnlyLine } from './shipping-terms';
import { moneyText, toCents } from './shipping-cost-words';

// Max 30 Dec 2026: what the customer is charged should be at least $500 above what the shipping and trucking cost.
export var MIN_ABOVE_COST_CENTS = 50000;

var TRUCK_WORDS = /truck|deliver|cartage|drayage|توصيل/i;
var SEA_WORDS = /ship|freight|forward|courier|شحن/i;
export var PART_NAMES = { freight: 'Shipping / freight', trucking: 'Trucking', both: 'Shipping and trucking', other: 'Other' };

function sum(list) { return list.reduce(function (t, n) { return t + n; }, 0); }
function lineCents(it) {
  var total = Number(it.line_total);
  var amount = it.line_total !== null && it.line_total !== undefined && total !== 0 ? total : (Number(it.quantity) || 0) * (Number(it.unit_price) || 0);
  return Math.round((Number(amount) || 0) * 100);
}

// What the customer is charged for shipping, read from the lines of the invoice. A line "Trucking" stands for the trucking, a line that names
// both (or the only shipping line) for the two together, a surcharge or a detention fee for something extra.
// → { lines: [{ description, cents, part }], freight, trucking, both, other } (null = no such line)
export function shippingCharges(items) {
  var lines = (items || []).filter(function (it) { return isTransportLine(it.description); }).map(function (it) {
    var d = String(it.description || ''); var truck = TRUCK_WORDS.test(d); var sea = SEA_WORDS.test(d);
    return { description: d.trim(), cents: lineCents(it), part: isSurchargeOnlyLine(d) || (!truck && !sea) ? 'other' : truck && sea ? 'both' : truck ? 'trucking' : 'freight' };
  });
  function has(part) { return lines.some(function (l) { return l.part === part; }); }
  // one line for everything: "Shipping costs" alone, or a line that names both
  if (has('both') || !has('trucking')) { lines.forEach(function (l) { if (l.part !== 'other') { l.part = 'both'; } }); }
  function total(part) { return has(part) ? sum(lines.filter(function (l) { return l.part === part; }).map(function (l) { return l.cents; })) : null; }
  return { lines: lines, freight: total('freight'), trucking: total('trucking'), both: total('both'), other: total('other') };
}

// The cost expected for one part, in the Hub's own order: the box on the invoice, then what was typed in the warehouse, then the estimate.
// typed = { amount, note } from the box; figure = laneFigures(order, part) or null.
export function expectedCost(typed, figure) {
  var box = typed ? toCents(typed.amount) : null;
  if (box !== null) { return { cents: box, from: /\bwires?\b/i.test(String(typed.note || '')) ? 'wire' : 'box' }; }
  if (figure && figure.estimateSource === 'Invoice' && figure.expectedCents !== null) { return { cents: figure.expectedCents, from: 'invoice' }; }
  if (figure && figure.typedCents !== null) { return { cents: figure.typedCents, from: 'warehouse' }; }
  if (figure && figure.expectedCents !== null) { return { cents: figure.expectedCents, from: 'estimate' }; }
  return { cents: null, from: null };
}
export var EXPECTED_FROM = { box: 'typed in the invoice', wire: 'from the wires sent', invoice: 'typed in the invoice', warehouse: 'typed in the warehouse', estimate: 'warehouse estimate' };

// One release as rows. typed = { trucking, freight, other, bond } from the box; figures = { freight, trucking } (laneFigures; undefined = the
// order is not in the warehouse list, null = the customer pays it); lanes = orderShippingCosts(...).lanes, or null when the bills may not be
// seen or could not be read (billsState says which); shareOf(lane) → { cents, of: [releases] } for a bill that covers other releases too.
export function releaseRows(input) {
  var typed = input.typed || {}; var figures = input.figures || {}; var rows = [];
  function laneOf(part) { return (input.lanes || []).filter(function (l) { return l.parts.indexOf(part) >= 0; })[0] || null; }
  function rowOf(parts) {
    var lane = laneOf(parts[0]); var customer = parts.every(function (p) { return figures[p] === null; });
    var expected = parts.map(function (p) { return expectedCost(typed[p], figures[p] || null); });
    var known = expected.every(function (e) { return e.cents !== null; });
    var row = { part: parts.length > 1 ? 'both' : parts[0], customer: customer, expectedCents: known ? sum(expected.map(function (e) { return e.cents; })) : null,
      expectedFrom: known && expected.every(function (e) { return e.from === expected[0].from; }) ? expected[0].from : null,
      actualCents: null, checked: false, bills: [], sharedWith: [], state: input.billsState || 'none', note: '' };
    if (lane) {
      var share = lane.releases.length > 1 && input.shareOf ? input.shareOf(lane) : null;
      row.checked = lane.checked === true;
      row.bills = (lane.bills || []).map(function (b) { return { id: b.id, number: b.number, vendor: b.vendor }; });
      row.sharedWith = lane.releases.length > 1 ? lane.releases : [];
      row.numbers = lane.numbers || '';
      if (lane.releases.length > 1 ? !!share : lane.billedCents !== null) { row.actualCents = share ? share.cents : lane.billedCents; row.state = 'bill'; }
      else if (lane.billedWords === 'In the Hub') { row.state = 'unchecked'; }
      else if (lane.billedCents !== null || lane.billedWords === 'See the order') { row.state = 'look'; row.note = lane.sentence || ''; }
    }
    if (customer && row.actualCents === null) { row.state = 'customer'; }
    // what counts as the cost: the bill when it is there, else the expected amount
    row.countedCents = row.actualCents !== null ? row.actualCents : customer ? 0 : row.expectedCents;
    return row;
  }
  var one = laneOf('freight'); var together = !!one && one.parts.length > 1;
  if (together) { rows.push(rowOf(['freight', 'trucking'])); } else { rows.push(rowOf(['freight'])); rows.push(rowOf(['trucking'])); }
  var other = typed.other ? toCents(typed.other.amount) : null;
  if (other !== null) { rows.push({ part: 'other', customer: false, expectedCents: other, expectedFrom: 'box', actualCents: null, checked: false, bills: [], sharedWith: [], state: 'typed_only', note: String(typed.other.note || '').trim(), countedCents: other }); }
  var bond = typed.bond ? toCents(typed.bond.amount) : null;
  return { rows: rows, bondCents: bond, empty: bond === null && rows.every(function (r) { return !r.customer && r.expectedCents === null && r.actualCents === null && r.state !== 'look' && r.state !== 'unchecked'; }) };
}

// The soft warning. costCents = what the shipping and trucking cost (null = not known yet: nothing is said); chargedCents = what the customer is
// charged for it (null = no shipping line). It stops nothing.
export function shippingWarning(costCents, chargedCents, terms) {
  if (costCents === null || costCents === undefined || !(costCents > 0) || terms === 'CNF_INCLUDED') { return ''; }
  if (chargedCents === null || chargedCents === undefined) {
    return terms === 'CNF_SEPARATE' ? 'There is no shipping line on this invoice. The shipping costs ' + moneyText(costCents) + '.' : '';
  }
  var above = chargedCents - costCents;
  if (above >= MIN_ABOVE_COST_CENTS) { return ''; }
  return 'Check the shipping charge. ' + moneyText(chargedCents) + ' is charged and the cost is ' + moneyText(costCents) + ': '
    + (above > 0 ? 'only ' + moneyText(above) + ' above the cost' : above === 0 ? 'nothing above the cost' : moneyText(above) + ' below the cost')
    + '. It should be at least ' + moneyText(MIN_ABOVE_COST_CENTS) + ' above.';
}

// All releases of one invoice beside its lines. releases = [{ rows }] → the figures for the bottom line.
export function shippingSummary(releases, items, terms) {
  var rows = (releases || []).reduce(function (all, r) { return all.concat(r.rows || []); }, []);
  var charges = shippingCharges(items); var other = rows.filter(function (r) { return r.part === 'other'; });
  var counted = rows.map(function (r) { return r.countedCents; });
  var costCents = rows.length && counted.every(function (c) { return c !== null; }) ? sum(counted) : null;
  var main = ['freight', 'trucking', 'both'].map(function (p) { return charges[p]; }).filter(function (c) { return c !== null; });
  var all = main.concat(charges.other === null ? [] : [charges.other]);
  // a surcharge or a detention fee on the invoice stands against an "Other" cost: without one it does not make the shipping look covered
  var against = main.length ? sum(main) + (other.length && charges.other !== null ? charges.other : 0) : null;
  var expected = rows.map(function (r) { return r.customer && r.expectedCents === null ? 0 : r.expectedCents; });
  var billable = rows.filter(function (r) { return r.part !== 'other' && !r.customer; });
  var billed = billable.filter(function (r) { return r.actualCents !== null; });
  return { charges: charges, costCents: costCents, chargedCents: all.length ? sum(all) : null, comparedCents: against,
    expectedCents: rows.length && expected.every(function (c) { return c !== null; }) ? sum(expected) : null,
    billedCents: billed.length ? sum(billed.map(function (r) { return r.actualCents; })) : null, allBilled: billable.length > 0 && billed.length === billable.length,
    warning: shippingWarning(costCents, against, terms) };
}

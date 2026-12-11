// Profitability → In & out (stock), BY PRODUCT. Max, 9 Dec 2026:
//   "we have to look at the product separate ... and then have everything looked at in total."
//   "Box seconds and folds are in their own place ... Thirds USA and thirds Canada together. Obsoletes USA, obsoletes Canada together.
//    All the others are separate. Paper is by itself, and then roofing and boat decking ..., and then chemicals, plastisol, fabrics,
//    all that should be on its own."
//   Value: both side by side — what we paid (average supplier-bill cost) and what it is worth (average selling price after CNF).
//   Start: what the NT warehouse held on June 1 (scanned in before, not scanned out). "we removed from there when the balance that
//    came out was more than what came in. Then we can take out of the old stuff." → outs come out of goods received since June first;
//    only when more goes out than came in does the rest come out of the June 1 stock.
//   "cam it's pounds." / "count anything that has lines."
// Pure functions. SWC-safe: var + string concatenation.
import { KG_TO_LB, LM_TO_YD, logFacts } from './stock-in-out';

function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
function day(s) { return String(s || '').substring(0, 10); }
function r0(n) { return Math.round(n); }
function r2(n) { return Math.round(n * 100) / 100; }
function r4(n) { return n === null ? null : Math.round(n * 10000) / 10000; }

// The product lines, in the order they are shown. The first rule a name matches wins (Box seconds before seconds, folds before PVC,
// headliner "2nd" before seconds, boat decking before PVC). Max 9 Dec (corrected): Seconds = Seconds USA + Seconds Canada, box seconds
// NOT in it; Thirds = Thirds USA + Thirds Canada, Fortis Thirds under Thirds; Obsoletes USA + Canada; Folds and Box Seconds together
// on one line ("box seconds is maybe invoiced as folds"); everything else each on its own line.
export var PRODUCT_LINES = [
  { key: 'seconds', label: 'Seconds' },
  { key: 'thirds', label: 'Thirds' },
  { key: 'obsoletes', label: 'Obsoletes' },
  { key: 'folds_box', label: 'Folds + Box Seconds' },
  { key: 'paper', label: 'Paper' },
  { key: 'roofing', label: 'Roofing' },
  { key: 'boat_decking', label: 'Boat decking' },
  { key: 'chemicals', label: 'Chemicals / Plastisol' },
  { key: 'fabrics', label: 'Fabrics' },
  { key: 'headliner', label: 'Headliner' },
  { key: 'pvc', label: 'PVC' },
  { key: 'pool', label: 'Pool' }
];
var RULES = [
  ['folds_box', /box(ed)?\s*seconds?|\bfolds?\b/],
  ['obsoletes', /obsolete/],
  ['headliner', /headliner/],
  ['thirds', /\bthirds?\b|fortis/],
  ['seconds', /\bseconds?\b/],
  ['paper', /paper|cardboard/],
  ['roofing', /roof/],
  ['boat_decking', /deck/],
  ['chemicals', /chemical|plastisol/],
  ['fabrics', /fabric|non[\s-]*woven|dry\s*lam/],
  ['own:PVC Foam', /foam/],
  ['own:First Quality Egypt PVC', /egypt/],
  ['pvc', /\bpvc\b/],
  ['pool', /\bpool\b/]
];
var LABEL = {}; PRODUCT_LINES.forEach(function (p) { LABEL[p.key] = p.label; });

// The place words never decide the product; they are taken off before a name becomes a line of its own.
function cleanName(s) {
  return String(s || '').replace(/\((lbs?|yds?|yards?|cam|tex|kg|linear meters?)\)/gi, ' ').replace(/\b(usa|canada|texas|cambridge)\b/gi, ' ')
    .replace(/\s+-\s+.*$/, '').replace(/\s+/g, ' ').trim();
}
// A product name (warehouse grade, product group, bill item) → { key, label }. A name no rule knows becomes its own line.
export function productLine(names) {
  var list = Array.isArray(names) ? names : [names];
  for (var i = 0; i < list.length; i++) {
    var t = String(list[i] || '').toLowerCase(); if (!t) { continue; }
    for (var j = 0; j < RULES.length; j++) {
      if (!RULES[j][1].test(t)) { continue; }
      var rk = RULES[j][0]; if (rk.indexOf('own:') === 0) { return { key: 'other:' + rk.substring(4).toLowerCase(), label: rk.substring(4) }; }
      return { key: rk, label: LABEL[rk] };
    }
  }
  var first = ''; for (var k = 0; k < list.length; k++) { if (cleanName(list[k])) { first = cleanName(list[k]); break; } }
  if (!first) { return { key: 'not_sorted', label: 'Not sorted yet' }; }
  return { key: 'other:' + first.toLowerCase(), label: first };
}

// USA / Canada. Warehouse: the warehouse name. Bills: Cambridge / CAM = Canada, Texas / TEX = USA. Sales: release 1001- = Canada,
// 1002- = USA. Anything else is "place not known" — never guessed.
export var REGIONS = ['USA', 'Canada', 'Place not known'];
export function regionOfWarehouse(name, gradeName) {
  var g = String(gradeName || '').toLowerCase(); var w = String(name || '').toLowerCase();
  if (/canada|cambridge/.test(g)) { return 'Canada'; }
  if (/\busa\b|texas/.test(g)) { return 'USA'; }
  if (/canada/.test(w)) { return 'Canada'; }
  if (/usa|houston|texas/.test(w)) { return 'USA'; }
  return 'Place not known';
}
export function regionOfBillLine(line) {
  var t = (String(line.description || '') + ' ' + String(line.item_key || '') + ' (' + String(line.unit || '') + ')').toLowerCase();
  if (/cambridge|\(cam\)|canada/.test(t)) { return 'Canada'; }
  if (/texas|\(tex\)|houston|\busa\b/.test(t)) { return 'USA'; }
  if (/\b1001\s*-/.test(t)) { return 'Canada'; }
  if (/\b1002\s*-/.test(t)) { return 'USA'; }
  return 'Place not known';
}
export function regionOfRelease(release) {
  var m = String(release || '').trim().match(/^(\d{4})\s*-/);
  if (m && m[1] === '1001') { return 'Canada'; }
  if (m && m[1] === '1002') { return 'USA'; }
  return 'Place not known';
}

// A supplier bill line → goods. Services (commission, charges, tax …) are not goods. Every OTHER line is counted: a known unit as
// pounds / yards, CAM as pounds (Max 9 Dec), no unit as pounds (Max 9 Dec), and a unit nobody knows is shown apart as
// "unit not understood" with its quantity and dollars — never dropped.
var NOT_GOODS = { commission: 1, charge: 1, tax: 1, payment: 1, discount: 1, total: 1, note: 1 };
export function billGoods(line) {
  if (NOT_GOODS[String(line.line_kind || 'item')]) { return null; }
  var q = num(line.qty); if (!(q > 0)) { return null; }
  var u = String(line.unit || '').trim().toUpperCase().replace(/\./g, '');
  if (u === '') { return { lb: q, yd: 0, assumed_lb: true }; }
  if (u === 'LB' || u === 'LBS' || u === 'POUND' || u === 'POUNDS' || u === 'CAM') { return { lb: q, yd: 0, cam: u === 'CAM' }; }
  if (u === 'KG' || u === 'KGS' || u === 'KILO' || u === 'KILOS') { return { lb: q * KG_TO_LB, yd: 0 }; }
  if (u === 'YD' || u === 'YDS' || u === 'YARD' || u === 'YARDS') { return { lb: 0, yd: q }; }
  if (u === 'LM' || u === 'LINEAR METER' || u === 'LINEAR METERS' || u === 'LINEAR METRE' || u === 'M') { return { lb: 0, yd: q * LM_TO_YD }; }
  if (u === 'HR' || u === 'HRS' || u === 'HOUR' || u === 'HOURS' || u === 'FLAT' || u === 'FLAT RATE') { return null; }
  return { lb: 0, yd: 0, unknown_unit: u, qty: q };
}

// Max 9 Dec: the cost of the stock that was already there on June 1 ("startup cost for the existing one"), per pound, USA and Canada
// alike. A product without a figure here shows its June 1 quantity with no value ("no start-up cost set") — never guessed.
export var START_COST_PER_LB = { seconds: 0.30, thirds: 0.15 };

function q0() { return { lb: 0, yd: 0 }; }
function addQ(t, lb, yd) { t.lb += lb; t.yd += yd; }
function roundQ(t) { return { lb: r0(t.lb), yd: r0(t.yd) }; }
function cellBlank() {
  return { bought: q0(), bought_usd_lb: 0, bought_usd_yd: 0, bought_unknown: [], scanned_in: q0(), left_wh: q0(), purged: q0(), purged_old: q0(), purged_current: q0(), sold: q0(), old_pallets_out: q0(),
    net_lb: 0, priced_lb: 0, net_yd: 0, priced_yd: 0 };
}

// Everything, per product line × place × month. lookups: the feed's names ({ cgt_grades: {id: name}, product_types: {…} }).
export function productTotals(input) {
  var months = input.months; var start = input.startDate || months[0] + '-01';
  var lookups = input.lookups || {}; var grades = lookups.cgt_grades || {}; var types = lookups.product_types || {};
  var lines = {}; // key → { key, label, regions: { USA: { months: {m: cell}, opening: q, facts: [] } } }
  function slot(pl, region) {
    var L = lines[pl.key] || (lines[pl.key] = { key: pl.key, label: pl.label, regions: {} });
    var R = L.regions[region];
    if (!R) { R = L.regions[region] = { line: pl.key, opening: q0(), opening_yd_weight: 0, opening_yd_missing_weight: false, months: {}, unclear: q0() }; months.forEach(function (m) { R.months[m] = cellBlank(); }); }
    return R;
  }
  // 1 the warehouse
  var skippedDrafts = 0; var logsSeen = 0;
  (input.receipts || []).forEach(function (r) {
    if (Number(r.is_draf) === 1) { skippedDrafts++; return; }
    (r.logs || []).forEach(function (l) {
      var f = logFacts(r, l); if (!f.in_date) { return; } logsSeen++;
      var gName = grades[String(l.cgt)] || ''; var tName = types[String(l.product_type)] || '';
      var pl = productLine([gName, tName]); if (!gName && !tName) { pl = { key: 'not_sorted', label: 'Not sorted yet' }; }
      var R = slot(pl, regionOfWarehouse(f.warehouse, gName));
      if (f.in_date < start) {
        var gone = (f.out_date && f.out_date < start) || (f.purge_date && f.purge_date < start);
        if (!gone) {
          addQ(R.opening, f.lb, f.yd);
          if (f.yd > 0) {
            R.opening_yd_weight += num(l.weight);
            if (!(num(l.weight) > 0)) { R.opening_yd_missing_weight = true; }
          }
          // secondary note only: the June 1 pallets themselves that left (by pallet, not the counting rule)
          var od = f.out_date || f.purge_date; var mm = od ? od.substring(0, 7) : ''; if (mm && R.months[mm]) { addQ(R.months[mm].old_pallets_out, f.lb, f.yd); }
        }
      } else { var mi = f.in_date.substring(0, 7); if (R.months[mi]) { addQ(R.months[mi].scanned_in, f.lb, f.yd); } }
      if (f.out_date && f.out_date >= start) { var mo = f.out_date.substring(0, 7); if (R.months[mo]) { addQ(R.months[mo].left_wh, f.lb, f.yd); } }
      // a purge (IH order) is LOST product, never a sale (Max 9 Dec): it leaves the stock it came from — June 1 or new — by its own pallet
      if (f.purge_date && f.purge_date >= start) {
        var mp = f.purge_date.substring(0, 7);
        if (R.months[mp]) {
          addQ(R.months[mp].purged, f.lb, f.yd);
          if (f.in_date < start) { addQ(R.months[mp].purged_old, f.lb, f.yd); }
          else if (f.in_date.substring(0, 7) === mp) { addQ(R.months[mp].purged_current, f.lb, f.yd); }
        }
      }
      if (f.unclear) { addQ(R.unclear, f.lb, f.yd); }
    });
  });
  // 2 supplier bills (active, supplier, inbound; by bill date)
  var live = {}; (input.bills || []).forEach(function (b) { if (b.record_status === 'active' && b.bill_type === 'supplier' && b.shipment_direction === 'inbound') { live[b.id] = b; } });
  var billsPerMonth = {}; months.forEach(function (m) { billsPerMonth[m] = {}; });
  var unknownUnits = []; var assumedLb = 0; var camLines = 0;
  (input.billLines || []).forEach(function (l) {
    var b = live[l.bill_id]; if (!b) { return; }
    var billDate = day(b.bill_date); var m = billDate.substring(0, 7); if (billDate < start || !billsPerMonth[m]) { return; }
    var g = billGoods(l); if (!g) { return; }
    billsPerMonth[m][b.id] = true;
    var pl = productLine([l.description, l.item_key]);
    var R = slot(pl, regionOfBillLine(l)); var c = R.months[m]; var amt = num(l.amount);
    if (g.unknown_unit) { c.bought_unknown.push({ unit: g.unknown_unit, qty: g.qty, usd: r2(amt), bill: b.bill_number || null }); unknownUnits.push({ unit: g.unknown_unit, qty: g.qty, usd: r2(amt), line: pl.label, month: m, bill: b.bill_number || null }); return; }
    if (g.lb > 0) { c.bought.lb += g.lb; c.bought_usd_lb += amt; } else { c.bought.yd += g.yd; c.bought_usd_yd += amt; }
    if (g.assumed_lb) { assumedLb++; } if (g.cam) { camLines++; }
  });
  // 3 sales (the Profitability engine's lines: pounds, or yards for lines kept in yards; net of the CNF shipping we pay)
  (input.cells || []).forEach(function (cl) {
    var invoiceDate = day(cl.invoice_date); var m = invoiceDate.substring(0, 7); if (invoiceDate < start || months.indexOf(m) < 0) { return; }
    var yd = cl.keep_unit ? num(cl.sold_yards) : 0; var lb = cl.keep_unit ? 0 : (cl.pounds > 0 ? num(cl.pounds) : 0);
    if (!(yd > 0) && !(lb > 0)) { return; }
    var R = slot(productLine([cl.product, cl.description]), regionOfRelease(cl.release_raw || cl.release)); var c = R.months[m]; // the engine's release is the bare key ("10025"); the place reads the written one ("1002-5")
    addQ(c.sold, lb, yd);
    var rev = cl.goods_revenue; var shipKnown = cl.cnf_shipping_included && cl.cnf_shipping_cost !== null && cl.cnf_shipping_cost !== undefined;
    if (cl.goods_price_confirmed && rev !== null && rev !== undefined && !(cl.cnf_shipping_included && !shipKnown)) {
      var net = num(rev) - (shipKnown ? num(cl.cnf_shipping_cost) : 0);
      if (lb > 0) { c.net_lb += net; c.priced_lb += lb; } else { c.net_yd += net; c.priced_yd += yd; }
    }
  });
  var bills = {}; months.forEach(function (m) { bills[m] = Object.keys(billsPerMonth[m]).length; });
  return { months: months, start_date: start, opening_rates_apply: input.openingRatesApply === undefined ? months[0] === '2026-06' : input.openingRatesApply,
    lines: lines, bills_per_month: bills, unknown_units: unknownUnits, assumed_lb_lines: assumedLb, cam_lines: camLines,
    skipped_drafts: skippedDrafts, logs: logsSeen };
}

// Old (June 1 stock) and new (received since June) left at the end of each month, one unit at a time. Goods that LEFT the warehouse
// (shipped) take from the new goods first; only what is more than the new goods on hand comes out of the June 1 stock (Max 9 Dec).
// Purges are lost product, not a sale (Max 9 Dec): each purged pallet leaves the stock it came from (by its own scan-in date).
function oldNewWalk(opening, months, cells, unit) {
  var oldQ = opening[unit]; var newQ = 0; var short = 0; var out = {};
  months.forEach(function (m) {
    var c = cells[m]; var atStart = oldQ + newQ;
    var stock = { current: c.scanned_in[unit], carry: newQ, opening: oldQ };
    function take(source, requested) {
      var used = Math.min(stock[source], Math.max(0, requested));
      stock[source] -= used;
      return used;
    }
    // Remove dated physical write-offs before attributing shipments. The accounting
    // cohorts may differ from the physical pallet vintages after a previous shipment.
    var totalPurge = c.purged[unit];
    var oldPurge = c.purged_old[unit]; var currentPurge = c.purged_current[unit];
    var lost = take('opening', oldPurge) + take('current', currentPurge) + take('carry', totalPurge - oldPurge - currentPurge);
    var purgeRemainder = totalPurge - lost;
    purgeRemainder -= take('carry', purgeRemainder);
    purgeRemainder -= take('current', purgeRemainder);
    purgeRemainder -= take('opening', purgeRemainder);
    var purgedOpening = oldQ - stock.opening;
    var purgedNew = c.scanned_in[unit] - stock.current + (newQ - stock.carry);
    var shipped = c.left_wh[unit];
    var fromCurrent = take('current', shipped);
    var fromCarry = take('carry', shipped - fromCurrent);
    var fromOld = take('opening', shipped - fromCurrent - fromCarry);
    var unmatched = Math.max(0, shipped - fromCurrent - fromCarry - fromOld);
    oldQ = stock.opening; newQ = stock.current + stock.carry; short += unmatched + purgeRemainder;
    out[m] = { old: oldQ, new: newQ, opening: atStart, shipped_current: fromCurrent, shipped_carry: fromCarry,
      shipped_opening: fromOld, shipped_unmatched: unmatched, purged_opening: purgedOpening, purged_new: purgedNew,
      purged_unmatched: purgeRemainder, more_out_than_known: short };
  });
  return out;
}

function avg(net, qty) { return qty > 0 ? net / qty : null; }

// A unit is valued only when both its average selling price and its average paid are known; otherwise the part is named.
function valueOf(q, price, cost) {
  var r = { paid: 0, worth: 0, valued: false, missing: [] };
  ['lb', 'yd'].forEach(function (u) {
    if (!(q[u] > 0)) { return; }
    var p = price[u]; var c = cost[u];
    if (p === null) { r.missing.push(u === 'lb' ? 'pounds: no priced sale yet' : 'yards: no priced sale yet'); }
    if (c === null) { r.missing.push(u === 'lb' ? 'pounds: no supplier bill in pounds yet' : 'yards: no supplier bill in yards yet'); }
    if (p !== null && c !== null) { r.paid += q[u] * c; r.worth += q[u] * p; r.valued = true; }
  });
  return r.valued ? { paid: r2(r.paid), worth: r2(r.worth), profit: r2(r.worth - r.paid), missing: r.missing } : { paid: null, worth: null, profit: null, missing: r.missing };
}

function combine(a, b) {
  var parts = [a, b].filter(function (v) { return v.paid !== null; });
  var missing = a.missing.concat(b.missing);
  if (!parts.length) { return { paid: null, worth: null, profit: null, missing: missing }; }
  var t = { paid: 0, worth: 0 }; parts.forEach(function (v) { t.paid += v.paid; t.worth += v.worth; });
  return { paid: r2(t.paid), worth: r2(t.worth), profit: r2(t.worth - t.paid), missing: missing };
}
// The cost of the June 1 stock: Max's start-up cost per lb; yards are costed through the scanned weight of those same rolls.
function startCost(R, useRates) {
  if (!useRates) { return { lb: null, yd: null, why: 'Opening inventory cost unavailable for this reporting window' }; }
  var c = START_COST_PER_LB[R.line]; if (c === undefined) { return { lb: null, yd: null, why: 'Opening stock: no start-up cost set for this product' }; }
  return { lb: c, yd: R.opening.yd > 0 && R.opening_yd_weight > 0 && !R.opening_yd_missing_weight ? c * R.opening_yd_weight / R.opening.yd : null, why: null };
}
function valueOld(q, price, sc) { var v = valueOf(q, price, sc); if (sc.why && (q.lb > 0 || q.yd > 0)) { v.missing = [sc.why].concat(v.missing.filter(function (x) { return !/supplier bill/.test(x); })); } return v; }

// The board: one row per product line (and its places), plus a grand total in dollars. Each place gets its own month table.
export function buildProductBoard(pt, today) {
  var months = pt.months; var last = months[months.length - 1];
  var monthly = months.map(function (m) {
    return { month: m, opening: q0(), received: q0(), shipped: q0(), shipped_current: q0(), shipped_carry: q0(),
      shipped_opening: q0(), shipped_unmatched: q0(), purged: q0(), purged_opening: q0(), purged_new: q0(), purged_unmatched: q0(), closing: q0(),
      closing_opening: q0(), closing_new: q0(), billed_quantity: q0(), billed_unknown_lines: 0, billed_usd: 0, inventory_cost: 0, estimated_sales_value: 0,
      possible_profit: 0, unvalued: q0(), valuation_status: 'empty' };
  });
  var tri = months.slice(Math.max(0, months.length - 3));
  var order = {}; PRODUCT_LINES.forEach(function (p, i) { order[p.key] = i; });
  function placeRow(R, label) {
    // price: the last 3 months of sales (after CNF); paid: every supplier bill since June 1 for this product and place
    var s = { net_lb: 0, priced_lb: 0, net_yd: 0, priced_yd: 0 }; tri.forEach(function (m) { var c = R.months[m]; s.net_lb += c.net_lb; s.priced_lb += c.priced_lb; s.net_yd += c.net_yd; s.priced_yd += c.priced_yd; });
    var b = { lb: 0, yd: 0, ul: 0, uy: 0 }; months.forEach(function (m) { var c = R.months[m]; b.lb += c.bought.lb; b.yd += c.bought.yd; b.ul += c.bought_usd_lb; b.uy += c.bought_usd_yd; });
    var price = { lb: avg(s.net_lb, s.priced_lb), yd: avg(s.net_yd, s.priced_yd) }; var cost = { lb: avg(b.ul, b.lb), yd: avg(b.uy, b.yd) };
    var sc = startCost(R, pt.opening_rates_apply === undefined ? months[0] === '2026-06' : pt.opening_rates_apply);
    var wl = oldNewWalk(R.opening, months, R.months, 'lb'); var wy = oldNewWalk(R.opening, months, R.months, 'yd');
    var sum = { bought: q0(), bought_usd: 0, bought_unknown: [], scanned_in: q0(), sold: q0(), left_wh: q0(), purged: q0(), purged_old: q0() };
    var cumB = { lb: 0, yd: 0, ul: 0, uy: 0 };
    var monthRows = months.map(function (m, i) {
      var c = R.months[m];
      addQ(sum.bought, c.bought.lb, c.bought.yd); sum.bought_usd += c.bought_usd_lb + c.bought_usd_yd; sum.bought_unknown = sum.bought_unknown.concat(c.bought_unknown);
      addQ(sum.scanned_in, c.scanned_in.lb, c.scanned_in.yd); addQ(sum.sold, c.sold.lb, c.sold.yd); addQ(sum.left_wh, c.left_wh.lb, c.left_wh.yd); addQ(sum.purged, c.purged.lb, c.purged.yd); addQ(sum.purged_old, c.purged_old.lb, c.purged_old.yd);
      cumB.lb += c.bought.lb; cumB.yd += c.bought.yd; cumB.ul += c.bought_usd_lb; cumB.uy += c.bought_usd_yd;
      var t3 = months.slice(Math.max(0, i - 2), i + 1); var ps = { nl: 0, pl: 0, ny: 0, py: 0 };
      t3.forEach(function (k) { var x = R.months[k]; ps.nl += x.net_lb; ps.pl += x.priced_lb; ps.ny += x.net_yd; ps.py += x.priced_yd; });
      var mp = { lb: avg(ps.nl, ps.pl), yd: avg(ps.ny, ps.py) }; var mc = { lb: avg(cumB.ul, cumB.lb), yd: avg(cumB.uy, cumB.yd) };
      var oldQ = { lb: wl[m].old, yd: wy[m].old }; var newQ = { lb: wl[m].new, yd: wy[m].new }; var tot = { lb: oldQ.lb + newQ.lb, yd: oldQ.yd + newQ.yd };
      // old at the start-up cost, new at the average paid on bills so far — both at the same average selling price
      var v = combine(valueOld(oldQ, mp, sc), valueOf(newQ, mp, mc));
      // Sum raw quantities after applying the drawing order separately within
      // each product, region and unit. Rounding per product would lose stock.
      var bridge = monthly[i];
      [['lb', wl[m]], ['yd', wy[m]]].forEach(function (entry) {
        var u = entry[0]; var walk = entry[1];
        ['opening', 'shipped_current', 'shipped_carry', 'shipped_opening', 'shipped_unmatched', 'purged_opening', 'purged_new', 'purged_unmatched'].forEach(function (key) {
          bridge[key][u] += walk[key];
        });
        bridge.received[u] += c.scanned_in[u]; bridge.shipped[u] += c.left_wh[u]; bridge.purged[u] += c.purged[u];
        bridge.closing[u] += tot[u]; bridge.closing_opening[u] += oldQ[u]; bridge.closing_new[u] += newQ[u];
        if (mp[u] === null || sc[u] === null) { bridge.unvalued[u] += oldQ[u]; }
        if (mp[u] === null || mc[u] === null) { bridge.unvalued[u] += newQ[u]; }
      });
      addQ(bridge.billed_quantity, c.bought.lb, c.bought.yd);
      bridge.billed_unknown_lines += c.bought_unknown.length;
      bridge.billed_usd += c.bought_usd_lb + c.bought_usd_yd;
      c.bought_unknown.forEach(function (item) { bridge.billed_usd += item.usd; });
      if (v.profit !== null) {
        bridge.inventory_cost += v.paid; bridge.estimated_sales_value += v.worth;
      }
      return { month: m, bought: roundQ(c.bought), bought_usd: r2(c.bought_usd_lb + c.bought_usd_yd), bought_unknown: c.bought_unknown, scanned_in: roundQ(c.scanned_in),
        sold: roundQ(c.sold), left_wh: roundQ(c.left_wh), purged: roundQ(c.purged), left_old: roundQ(oldQ), left_new: roundQ(newQ), left_total: roundQ(tot),
        price_lb: r4(mp.lb), price_yd: r4(mp.yd), cost_lb: r4(mc.lb), cost_yd: r4(mc.yd), paid: v.paid, worth: v.worth, future_profit: v.profit, why_no_value: v.missing,
        more_out_than_known: roundQ({ lb: wl[m].more_out_than_known, yd: wy[m].more_out_than_known }) };
    });
    var lastRow = monthRows[monthRows.length - 1];
    // by pallet (a note, never the main figure): the June 1 pallets still physically in the warehouse now
    var oldByPallet = { lb: R.opening.lb, yd: R.opening.yd }; months.forEach(function (m) { oldByPallet.lb -= R.months[m].old_pallets_out.lb; oldByPallet.yd -= R.months[m].old_pallets_out.yd; });
    var leftOld = lastRow.left_old; var leftNew = lastRow.left_new; var leftTot = lastRow.left_total;
    var vStart = valueOld(R.opening, price, sc); var vOld = valueOld(leftOld, price, sc); var vNew = valueOf(leftNew, price, cost); var vTot = combine(vOld, vNew);
    // lost (purged): what we had paid for it — June 1 pallets at the start-up cost, new ones at the average bill cost
    var lostOld = sum.purged_old; var lostNew = { lb: sum.purged.lb - lostOld.lb, yd: sum.purged.yd - lostOld.yd };
    function paidOnly(q, c0) { var t = 0; var ok = true; ['lb', 'yd'].forEach(function (u) { if (q[u] > 0) { if (c0[u] === null || c0[u] === undefined) { ok = false; } else { t += q[u] * c0[u]; } } }); return ok ? r2(t) : null; }
    var lostPaid = (sum.purged.lb > 0 || sum.purged.yd > 0) ? (function () { var a = paidOnly(lostOld, sc); var b = paidOnly(lostNew, cost); return a === null || b === null ? null : r2(a + b); })() : 0;
    // bought vs scanned in: the difference, and the causes that can be measured here
    var causes = [];
    if (sum.bought.yd > 0 && sum.scanned_in.lb > 0) { causes.push({ code: 'yards_scanned_as_pounds', text: 'Billed in yards, but ' + r0(sum.scanned_in.lb).toLocaleString('en-US') + ' lb of it was scanned in pounds (the scan line has no yards) — those pounds cannot be set against the billed yards.' }); }
    if (sum.bought.lb > 0 && sum.scanned_in.yd > 0) { causes.push({ code: 'pounds_scanned_as_yards', text: 'Billed in pounds, but ' + r0(sum.scanned_in.yd).toLocaleString('en-US') + ' yd of it was scanned in yards.' }); }
    if ((sum.bought.lb > 0 || sum.bought.yd > 0) && !(sum.scanned_in.lb > 0) && !(sum.scanned_in.yd > 0)) { causes.push({ code: 'never_scanned', text: 'Bought on bills, but nothing of this product and place was scanned in at the NT warehouse during the reporting period.' }); }
    if (!(sum.bought.lb > 0) && !(sum.bought.yd > 0) && (sum.scanned_in.lb > 0 || sum.scanned_in.yd > 0)) { causes.push({ code: 'no_bill', text: 'Scanned in at the NT warehouse, but no supplier bill for this product and place during the reporting period (not entered yet, or billed under another name).' }); }
    if (sum.bought_unknown.length) { causes.push({ code: 'unit_not_understood', text: sum.bought_unknown.length + ' bill line(s) with a unit the Hub does not understand (' + sum.bought_unknown.map(function (x) { return x.unit; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join(', ') + ') — shown apart, not counted.' }); }
    return { place: label, opening: roundQ(R.opening), start_value: vStart, bought: roundQ(sum.bought), bought_usd: r2(sum.bought_usd), bought_unknown: sum.bought_unknown,
      scanned_in: roundQ(sum.scanned_in), sold: roundQ(sum.sold), left_wh: roundQ(sum.left_wh), purged: roundQ(sum.purged), purged_old: roundQ(sum.purged_old), lost_paid: lostPaid,
      left_old: leftOld, left_new: leftNew, left_total: leftTot, left_old_by_pallet: roundQ(oldByPallet), old_value: vOld, new_value: vNew, left_value: vTot,
      price_lb: r4(price.lb), price_yd: r4(price.yd), cost_lb: r4(cost.lb), cost_yd: r4(cost.yd), start_cost_lb: sc.lb === undefined ? null : sc.lb, start_cost_yd: r4(sc.yd),
      on_order_not_shipped: roundQ(R.unclear), more_out_than_known: lastRow.more_out_than_known, causes: causes, months: monthRows };
  }
  function addMoney(t, v) { if (v.paid !== null) { t.paid += v.paid; t.worth += v.worth; t.profit += v.profit; t.any = true; } }
  function m0() { return { paid: 0, worth: 0, profit: 0, any: false }; }
  function moneyOut(t) { return t.any ? { paid: r2(t.paid), worth: r2(t.worth), profit: r2(t.profit) } : { paid: null, worth: null, profit: null }; }
  var grand = { start: m0(), old: m0(), new: m0(), left: m0(), bought_usd: 0, q: {}, lost_paid: 0, lost_unknown: false };
  var rows = Object.keys(pt.lines).map(function (k) {
    var L = pt.lines[k];
    var places = REGIONS.filter(function (g) { return L.regions[g]; }).map(function (g) { return placeRow(L.regions[g], g); });
    var t = { opening: q0(), bought: q0(), scanned_in: q0(), sold: q0(), left_wh: q0(), purged: q0(), left_old: q0(), left_new: q0(), left_total: q0(), bought_usd: 0 };
    var mt = { start: m0(), old: m0(), new: m0(), left: m0() }; var lostPaid = 0; var lostUnknown = false;
    places.forEach(function (p) {
      ['opening', 'bought', 'scanned_in', 'sold', 'left_wh', 'purged', 'left_old', 'left_new', 'left_total'].forEach(function (f) { addQ(t[f], p[f].lb, p[f].yd); });
      t.bought_usd += p.bought_usd; if (p.lost_paid === null) { lostUnknown = true; } else { lostPaid += p.lost_paid; } addMoney(mt.start, p.start_value); addMoney(mt.old, p.old_value); addMoney(mt.new, p.new_value); addMoney(mt.left, p.left_value);
    });
    addMoney(grand.start, moneyOut(mt.start)); addMoney(grand.old, moneyOut(mt.old)); addMoney(grand.new, moneyOut(mt.new)); addMoney(grand.left, moneyOut(mt.left));
    grand.bought_usd += t.bought_usd;
    ['opening', 'bought', 'scanned_in', 'sold', 'left_wh', 'purged', 'left_old', 'left_new', 'left_total'].forEach(function (f) { addQ(grand.q[f] || (grand.q[f] = q0()), t[f].lb, t[f].yd); });
    var total = {}; Object.keys(t).forEach(function (f) { total[f] = f === 'bought_usd' ? r2(t[f]) : roundQ(t[f]); });
    total.lost_paid = lostUnknown ? null : r2(lostPaid); grand.lost_paid += lostUnknown ? 0 : lostPaid; if (lostUnknown) { grand.lost_unknown = true; }
    total.start_value = moneyOut(mt.start); total.old_value = moneyOut(mt.old); total.new_value = moneyOut(mt.new); total.left_value = moneyOut(mt.left);
    return { key: L.key, label: L.label, own_line: k.indexOf('other:') === 0, places: places, total: total };
  });
  rows.sort(function (a, b) {
    var oa = order[a.key] === undefined ? (a.key === 'not_sorted' ? 999 : 500) : order[a.key]; var ob = order[b.key] === undefined ? (b.key === 'not_sorted' ? 999 : 500) : order[b.key];
    if (oa !== ob) { return oa - ob; } return a.label < b.label ? -1 : a.label > b.label ? 1 : 0;
  });
  // months where far fewer bills were entered than the busiest month — likely bills not entered yet
  var counts = months.map(function (m) { return pt.bills_per_month[m]; }); var most = Math.max.apply(null, counts.concat([0]));
  var thinMonths = months.filter(function (m) { return most > 0 && pt.bills_per_month[m] < most / 2; }).map(function (m) { return { month: m, bills: pt.bills_per_month[m] }; });
  monthly.forEach(function (row) {
    var anyStock = row.closing.lb > 0 || row.closing.yd > 0;
    var missing = row.unvalued.lb > 0 || row.unvalued.yd > 0;
    if (anyStock) {
      var covered = row.closing.lb - row.unvalued.lb > 0.000001 || row.closing.yd - row.unvalued.yd > 0.000001;
      row.valuation_status = missing ? (covered ? 'partial' : 'unavailable') : 'complete';
    }
    row.billed_usd = r2(row.billed_usd);
    row.inventory_cost = r2(row.inventory_cost); row.estimated_sales_value = r2(row.estimated_sales_value);
    row.possible_profit = r2(row.estimated_sales_value - row.inventory_cost);
    if (row.valuation_status === 'unavailable') {
      row.inventory_cost = null; row.estimated_sales_value = null; row.possible_profit = null;
    }
  });
  return { start_date: pt.start_date || months[0] + '-01', as_of: today || null, last_month: last, price_months: tri, lines: rows, monthly: monthly,
    grand: { start_value: moneyOut(grand.start), old_value: moneyOut(grand.old), new_value: moneyOut(grand.new), left_value: moneyOut(grand.left), bought_usd: r2(grand.bought_usd), lost_paid: r2(grand.lost_paid), lost_paid_incomplete: grand.lost_unknown, qty: (function () { var o = {}; Object.keys(grand.q).forEach(function (f) { o[f] = roundQ(grand.q[f]); }); return o; })() },
    bills_per_month: pt.bills_per_month, thin_bill_months: thinMonths, busiest_bill_month: most, unknown_units: pt.unknown_units, assumed_lb_lines: pt.assumed_lb_lines, cam_lines: pt.cam_lines };
}

// Money a person may not see is taken out; volumes stay. Worth / price need the sales & revenue switch; profit also needs the margin switch.
export function stripBoardMoney(board, canSeeRevenue, canSeeMargin) {
  function strip(v) { if (!v) { return; } if (!canSeeRevenue) { v.worth = undefined; } if (!canSeeRevenue || !canSeeMargin) { v.profit = undefined; } }
  function stripRow(r) {
    if (!canSeeRevenue) { r.price_lb = undefined; r.price_yd = undefined; r.worth = undefined; }
    if (!canSeeRevenue || !canSeeMargin) { r.future_profit = undefined; }
  }
  (board.lines || []).forEach(function (L) {
    ['start_value', 'old_value', 'new_value', 'left_value'].forEach(function (k) { strip(L.total[k]); });
    L.places.forEach(function (p) { ['start_value', 'old_value', 'new_value', 'left_value'].forEach(function (k) { strip(p[k]); }); stripRow(p); p.months.forEach(stripRow); });
  });
  ['start_value', 'old_value', 'new_value', 'left_value'].forEach(function (k) { strip(board.grand[k]); });
  (board.monthly || []).forEach(function (r) {
    if (!canSeeRevenue) { r.estimated_sales_value = undefined; }
    if (!canSeeRevenue || !canSeeMargin) { r.possible_profit = undefined; }
  });
  board.money_hidden = !canSeeRevenue || !canSeeMargin;
  return board;
}

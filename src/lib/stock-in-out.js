// Profitability → In & out (stock). Max, 9 Dec 2026:
//   "we need to add the actual invoices that we receive on a monthly basis from our vendors. We should compare how much we came in
//    and how much we came out, and then the current leftover volume from this month, and the amount of future profit. What would it
//    be if we use the current selling price averages? ... additional product that's here [that] we've paid for."
//   "You can start counting from June 1st ... get the June 1st as of amounts from ... the NT warehouse ... the amount of scanned in
//    items that had not been scanned out yet" / "you can get that data from the feed".
//   On bills: charges (operational fee, commission, freight, rewinding ...) have no unit and are services, not goods; a GOODS line
//   with no unit is pounds.
// Pure functions (no database, no network): the server file feeds them the warehouse receipts (from the Hub feed), the supplier bills
// and the Profitability engine's sale lines. SWC-safe: var + string concatenation.

export var START_DATE = '2026-06-01'; // Max 9 Dec: count from June 1st (the NexTrade cut-off)
export var KG_TO_LB = 2.20462;
export var LM_TO_YD = 1.0936133;
// "left the warehouse" (memory: warehouse-shipped-statuses) — shipped date + one of these statuses, one order, not a draft
export var SHIPPED_STATUSES = { shipped: 1, post_loading_documentation: 1, end_stage: 1, closed: 1 };

function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
function day(s) { return String(s || '').substring(0, 10); }
function r2(n) { return Math.round(n * 100) / 100; }
function r0(n) { return Math.round(n); }

// '2026-06' … the month of `today`, in order
export function monthsFrom(startDate, today) {
  var out = []; var y = Number(startDate.substring(0, 4)); var m = Number(startDate.substring(5, 7));
  var endKey = String(today || '').substring(0, 7);
  for (var guard = 0; guard < 240; guard++) {
    var k = y + '-' + (m < 10 ? '0' : '') + m; out.push(k);
    if (k >= endKey) { break; }
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}
export function firstDayAfter(month) { var y = Number(month.substring(0, 4)); var m = Number(month.substring(5, 7)) + 1; if (m > 12) { m = 1; y++; } return y + '-' + (m < 10 ? '0' : '') + m + '-01'; }

// One scanned pallet / roll line of the warehouse: how much (yards when it carries yards, else pounds) and when it came and went.
export function logFacts(receipt, log) {
  var yd = num(log.yards) > 0 ? num(log.yards) : 0;
  var lb = yd > 0 ? 0 : num(log.weight);
  var shipped = day(log.out_shipped_date);
  var one = Number(log.out_count) === 1 && Number(log.out_draft) !== 1;
  var purge = one && Number(log.out_in_house) === 1 && shipped !== '';
  var left = one && !purge && Number(log.is_scan_out) === 1 && shipped !== '' && !!SHIPPED_STATUSES[String(log.out_status || '')];
  var unclear = Number(log.is_scan_out) === 1 && !left && !purge; // on an order, but not (yet) shipped by the rule, or on several orders
  return { in_date: day(receipt.receipt_date), lb: lb, yd: yd, out_date: left ? shipped : '', purge_date: purge ? shipped : '', unclear: unclear,
    ih_order_id: purge && log.out_order_id ? String(log.out_order_id) : null,
    ih_release: purge && log.out_release_number ? String(log.out_release_number) : null,
    multiple_order_links: Number(log.out_count) > 1,
    warehouse: (receipt.warehouse && receipt.warehouse.name) || ('warehouse ' + (receipt.warehouse_id || '?')) };
}

function blank() { return { lb: 0, yd: 0 }; }
function add(t, f) { t.lb += f.lb; t.yd += f.yd; }

// Everything the warehouse says, per month: scanned in, left (shipped), purged (IH write-offs), and what is still there on a date.
export function warehouseTotals(receipts, months, startDate) {
  var start = startDate || months[0] + '-01';
  var facts = []; var skippedDrafts = 0; var incomplete = 0; var noDate = 0;
  (receipts || []).forEach(function (r) {
    if (Number(r.is_draf) === 1) { skippedDrafts++; return; }
    if (r.read_complete === false) { incomplete++; }
    (r.logs || []).forEach(function (l) { var f = logFacts(r, l); if (!f.in_date) { noDate++; return; } facts.push(f); });
  });
  function stockOn(date) { // still in the warehouse at the start of `date`
    var t = blank(); var byWh = {}; var ambiguous = 0;
    facts.forEach(function (f) {
      if (!(f.in_date < date)) { return; }
      if (f.out_date && f.out_date < date) { return; }
      if (f.purge_date && f.purge_date < date) { return; }
      if (f.multiple_order_links) { ambiguous++; }
      add(t, f); add(byWh[f.warehouse] || (byWh[f.warehouse] = blank()), f);
    });
    return { lb: r2(t.lb), yd: r2(t.yd), multiple_order_lines: ambiguous, by_warehouse: Object.keys(byWh).sort().map(function (w) { return { warehouse: w, lb: r2(byWh[w].lb), yd: r2(byWh[w].yd) }; }) };
  }
  var rows = {}; months.forEach(function (m) { rows[m] = { scanned_in: blank(), scanned_out: blank(), purged: blank() }; });
  var ihOrders = new Map();
  var unclearT = blank();
  facts.forEach(function (f) {
    var mi = f.in_date.substring(0, 7); if (f.in_date >= start && rows[mi]) { add(rows[mi].scanned_in, f); }
    if (f.out_date >= start) { var mo = f.out_date.substring(0, 7); if (rows[mo]) { add(rows[mo].scanned_out, f); } }
    if (f.purge_date >= start) {
      var mp = f.purge_date.substring(0, 7);
      if (rows[mp]) {
        add(rows[mp].purged, f);
        var key = JSON.stringify([f.purge_date, f.ih_order_id, f.ih_release]);
        if (!ihOrders.has(key)) { ihOrders.set(key, { date: f.purge_date, order_id: f.ih_order_id, release: f.ih_release, lb: 0, yd: 0 }); }
        add(ihOrders.get(key), f);
      }
    }
    if (f.unclear) { add(unclearT, f); }
  });
  months.forEach(function (m) {
    var x = rows[m];
    ['scanned_in', 'scanned_out', 'purged'].forEach(function (k) { x[k] = { lb: r2(x[k].lb), yd: r2(x[k].yd) }; });
    x.ih_orders = Array.from(ihOrders.values()).filter(function (order) { return order.date.substring(0, 7) === m; })
      .sort(function (a, b) { return a.date.localeCompare(b.date) || String(a.order_id).localeCompare(String(b.order_id)); })
      .map(function (order) { return Object.assign({}, order, { lb: r2(order.lb), yd: r2(order.yd) }); });
    x.end_stock = stockOn(firstDayAfter(m));
  });
  return { start_date: start, opening: stockOn(start), rows: rows, logs: facts.length, receipts: (receipts || []).length, skipped_drafts: skippedDrafts, incomplete_receipts: incomplete,
    logs_without_date: noDate, on_order_not_shipped: { lb: r0(unclearT.lb), yd: r0(unclearT.yd) } };
}

// A supplier bill line → goods quantity, or null when it is a service / charge (Max 9 Dec: those have no unit and are not goods).
var NOT_GOODS = { commission: 1, charge: 1, tax: 1, payment: 1, discount: 1, total: 1, note: 1 };
export function billLineGoods(line) {
  var kind = String(line.line_kind || 'item');
  if (NOT_GOODS[kind]) { return null; }
  var q = num(line.qty); if (!(q > 0)) { return null; }
  var u = String(line.unit || '').trim().toUpperCase().replace(/\./g, '');
  if (u === '') { return { lb: q, yd: 0, assumed_lb: true }; } // Max 9 Dec: a goods line with no unit is pounds
  if (u === 'LB' || u === 'LBS' || u === 'POUND' || u === 'POUNDS') { return { lb: q, yd: 0 }; }
  if (u === 'KG' || u === 'KGS' || u === 'KILO' || u === 'KILOS') { return { lb: q * KG_TO_LB, yd: 0 }; }
  if (u === 'YD' || u === 'YDS' || u === 'YARD' || u === 'YARDS') { return { lb: 0, yd: q }; }
  if (u === 'LM' || u === 'LINEAR METER' || u === 'LINEAR METERS' || u === 'LINEAR METRE' || u === 'M') { return { lb: 0, yd: q * LM_TO_YD }; }
  return null; // hours, flat rate … — not goods
}

// Bought on supplier bills, per month of the bill date: pounds / yards and what we paid for them (goods lines only).
export function billTotals(bills, lines, months) {
  var live = {}; (bills || []).forEach(function (b) { if (b.record_status === 'active' && b.bill_type === 'supplier' && b.shipment_direction === 'inbound') { live[b.id] = b; } });
  var rows = {}; months.forEach(function (m) { rows[m] = { lb: 0, yd: 0, usd_lb: 0, usd_yd: 0, bills: {}, assumed_lb_lines: 0 }; });
  var services = 0;
  (lines || []).forEach(function (l) {
    var b = live[l.bill_id]; if (!b) { return; }
    var m = day(b.bill_date).substring(0, 7); var x = rows[m]; if (!x) { return; }
    var g = billLineGoods(l); if (!g) { services++; return; }
    var amt = num(l.amount); x.bills[b.id] = true;
    if (g.lb > 0) { x.lb += g.lb; x.usd_lb += amt; } else { x.yd += g.yd; x.usd_yd += amt; }
    if (g.assumed_lb) { x.assumed_lb_lines++; }
  });
  months.forEach(function (m) { var x = rows[m]; x.bills = Object.keys(x.bills).length; x.lb = r0(x.lb); x.yd = r0(x.yd); x.usd_lb = r2(x.usd_lb); x.usd_yd = r2(x.usd_yd); });
  return { rows: rows, service_lines: services };
}

// Sold on invoices, per month of the invoice date, from the Profitability engine's sale lines (the same lines as every report):
// pounds, or yards for lines kept in yards; and the goods revenue AFTER the CNF shipping we pay (Max 7 Dec) for the average price.
export function saleTotals(cells, months) {
  var rows = {}; months.forEach(function (m) { rows[m] = { lb: 0, yd: 0, net_lb: 0, priced_lb: 0, net_yd: 0, priced_yd: 0, lines: 0 }; });
  (cells || []).forEach(function (c) {
    var m = day(c.invoice_date).substring(0, 7); var x = rows[m]; if (!x) { return; }
    var yd = c.keep_unit ? num(c.sold_yards) : 0; var lb = c.keep_unit ? 0 : (c.pounds > 0 ? num(c.pounds) : 0);
    if (!(yd > 0) && !(lb > 0)) { return; }
    x.lines++; x.lb += lb; x.yd += yd;
    var rev = c.goods_revenue; var shipKnown = c.cnf_shipping_included && c.cnf_shipping_cost !== null && c.cnf_shipping_cost !== undefined;
    if (c.goods_price_confirmed && rev !== null && rev !== undefined && !(c.cnf_shipping_included && !shipKnown)) {
      var net = num(rev) - (shipKnown ? num(c.cnf_shipping_cost) : 0);
      if (lb > 0) { x.net_lb += net; x.priced_lb += lb; } else { x.net_yd += net; x.priced_yd += yd; }
    }
  });
  months.forEach(function (m) { var x = rows[m]; x.lb = r0(x.lb); x.yd = r0(x.yd); });
  return { rows: rows };
}

// The report: one row per month. Leftover = what the warehouse still holds at the month end (scanned in, not shipped or purged).
// Worth = leftover × the average selling price after CNF shipping over the last 3 months up to that month; Paid = leftover × the
// average we paid per lb / yd on supplier bills from June 1 up to that month; Possible future profit = Worth − Paid.
export function buildStockReport(input) {
  var months = input.months;
  var wh = input.warehouse; var bt = input.bills; var st = input.sales;
  var cum = { lb: 0, usd_lb: 0, yd: 0, usd_yd: 0 };
  var rows = months.map(function (m, i) {
    var b = bt.rows[m]; var s = st.rows[m]; var w = wh ? wh.rows[m] : null;
    cum.lb += b.lb; cum.usd_lb += b.usd_lb; cum.yd += b.yd; cum.usd_yd += b.usd_yd;
    var tri = months.slice(Math.max(0, i - 2), i + 1).map(function (k) { return st.rows[k]; });
    var pl = tri.reduce(function (t, x) { return t + x.priced_lb; }, 0); var nl = tri.reduce(function (t, x) { return t + x.net_lb; }, 0);
    var py = tri.reduce(function (t, x) { return t + x.priced_yd; }, 0); var ny = tri.reduce(function (t, x) { return t + x.net_yd; }, 0);
    var price_lb = pl > 0 ? nl / pl : null; var price_yd = py > 0 ? ny / py : null;
    var cost_lb = cum.lb > 0 ? cum.usd_lb / cum.lb : null; var cost_yd = cum.yd > 0 ? cum.usd_yd / cum.yd : null;
    var left = w ? w.end_stock : null;
    // each unit is valued only when BOTH its average selling price and its average paid are known (Worth and Paid then cover the
    // same goods); a part that cannot be valued is named, never guessed
    var worth = null, paid = null, profit = null, missing = []; var valued = { lb: 0, yd: 0 };
    if (left) {
      var okLb = left.lb > 0 && price_lb !== null && cost_lb !== null; var okYd = left.yd > 0 && price_yd !== null && cost_yd !== null;
      if (left.lb > 0 && price_lb === null) { missing.push('pounds not valued: no pound sales with a price in the last 3 months'); }
      else if (left.lb > 0 && cost_lb === null) { missing.push('pounds not valued: no supplier bill in pounds yet'); }
      if (left.yd > 0 && price_yd === null) { missing.push('yards not valued: no yard sales with a price in the last 3 months'); }
      else if (left.yd > 0 && cost_yd === null) { missing.push('yards not valued: no supplier bill in yards yet'); }
      if (okLb || okYd) {
        valued = { lb: okLb ? left.lb : 0, yd: okYd ? left.yd : 0 };
        worth = r2(valued.lb * (price_lb || 0) + valued.yd * (price_yd || 0));
        paid = r2(valued.lb * (cost_lb || 0) + valued.yd * (cost_yd || 0));
        profit = r2(worth - paid);
      }
    }
    return { month: m, bought: { lb: b.lb, yd: b.yd, usd: r2(b.usd_lb + b.usd_yd), bills: b.bills, assumed_lb_lines: b.assumed_lb_lines },
      sold: { lb: s.lb, yd: s.yd, lines: s.lines },
      scanned_in: w ? w.scanned_in : null, scanned_out: w ? w.scanned_out : null, purged: w ? w.purged : null, ih_orders: w ? w.ih_orders : null, leftover: left,
      price_lb: price_lb === null ? null : Math.round(price_lb * 10000) / 10000, price_yd: price_yd === null ? null : Math.round(price_yd * 10000) / 10000,
      cost_lb: cost_lb === null ? null : Math.round(cost_lb * 10000) / 10000, cost_yd: cost_yd === null ? null : Math.round(cost_yd * 10000) / 10000,
      worth: worth, paid: paid, future_profit: profit, valued: valued, why_no_value: missing };
  });
  return { start_date: wh ? wh.start_date || months[0] + '-01' : months[0] + '-01', opening: wh ? wh.opening : null, rows: rows, service_lines: bt.service_lines };
}

// Money a person may not see is taken out (revenue switch / profit & margin switch); volumes stay.
export function stripStockMoney(report, canSeeRevenue, canSeeMargin) {
  (report.rows || []).forEach(function (r) {
    if (!canSeeRevenue) { r.price_lb = undefined; r.price_yd = undefined; r.worth = undefined; }
    if (!canSeeRevenue || !canSeeMargin) { r.future_profit = undefined; }
  });
  report.money_hidden = !canSeeRevenue || !canSeeMargin;
  return report;
}

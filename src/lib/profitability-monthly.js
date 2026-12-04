// Profitability merge, 4 Dec 2026 (Max: "I like the part where you go into each thing and look at ... the average prices per each
// month"). Month-by-month averages per product (or per customer), worked out from the SAME sale lines (cells) the Profitability
// screen already loads, with the SAME summarize() rules: an average is shown only when every revenue / cost / weight behind it is
// known, and goods kept in yards get per-yard figures, never blended with pounds. Display only: nothing is stored or recalculated.
import { summarize, r4 } from './profitability';

export function monthKey(date) {
  var m = /^(\d{4})-(\d{2})/.exec(String(date || ''));
  return m ? m[1] + '-' + m[2] : '';
}

var MONTH_WORDS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function monthLabel(key) {
  var m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  return m ? MONTH_WORDS[Number(m[2]) - 1] + ' ' + m[1] : 'No date';
}

// The months that have at least one sale line, oldest first. Lines with no usable invoice date are left out of the columns
// (they still count in the range totals, and the screen says how many there are).
export function monthsOf(cells) {
  var seen = {};
  (cells || []).forEach(function (c) { var k = monthKey(c && c.invoice_date); if (k) { seen[k] = true; } });
  return Object.keys(seen).sort();
}

// Per-unit figures for one summarize() row. unit = 'lb' | 'yd' | null (a row that mixes pounds and yards gets no per-unit figure).
export function unitFigures(row) {
  if (!row) { return null; }
  var unit = row.unit_mix === 'lb' ? 'lb' : (row.unit_mix === 'yd' ? 'yd' : null);
  if (!unit) { return { unit: null, qty: 0, sell: null, goods: null, commission: null, inbound: null, all_in: null, margin: null }; }
  var qty = unit === 'lb' ? row.pounds : row.yards;
  var sell = unit === 'lb' ? row.avg_goods_price_per_lb : row.avg_goods_price_per_yd;
  var goods = unit === 'lb' ? row.avg_base_cost_per_lb : row.avg_base_cost_per_yd;
  var allIn = unit === 'lb' ? row.avg_all_cost_per_lb : row.avg_all_cost_per_yd;
  var whole = qty > 0 && !row.weight_missing;
  var unknown = row.unknown_fields || []; // summarize() lists the fields with an unknown value on any line of the row
  var commission = whole && unknown.indexOf('commission') < 0 ? r4(row.commission / qty) : null;
  var inbound = whole && unknown.indexOf('inbound_allowance') < 0 ? r4(row.inbound_allowance / qty) : null;
  var margin = sell !== null && sell !== undefined && allIn !== null && allIn !== undefined ? r4(sell - allIn) : null;
  return { unit: unit, qty: qty, sell: sell === undefined ? null : sell, goods: goods === undefined ? null : goods, commission: commission, inbound: inbound, all_in: allIn === undefined ? null : allIn, margin: margin };
}

// by: 'product' (merged product group, as By product) or 'customer'.
export function monthlyRows(cells, by) {
  var list = cells || [];
  var keyFn = by === 'customer' ? function (c) { return c.customer; } : function (c) { return c.product_key; };
  var labelFn = by === 'customer' ? function (c) { return c.customer; } : function (c) { return c.product; };
  var months = monthsOf(list);
  var totals = summarize(list, keyFn, labelFn);
  var groups = {};
  list.forEach(function (c) { var k = keyFn(c); (groups[k] = groups[k] || []).push(c); });
  return {
    months: months,
    undated: list.filter(function (c) { return !monthKey(c && c.invoice_date); }).length,
    rows: totals.map(function (t) {
      var byMonth = {};
      summarize(groups[t.key] || [], function (c) { return monthKey(c.invoice_date) || 'none'; }).forEach(function (m) {
        byMonth[m.key] = { row: m, fig: unitFigures(m), lines: (groups[t.key] || []).filter(function (c) { return (monthKey(c.invoice_date) || 'none') === m.key; }) };
      });
      return { key: t.key, label: t.label, total: t, fig: unitFigures(t), months: byMonth };
    }).sort(function (a, b) { return (Number(b.total.goods_revenue) || 0) - (Number(a.total.goods_revenue) || 0); }),
  };
}

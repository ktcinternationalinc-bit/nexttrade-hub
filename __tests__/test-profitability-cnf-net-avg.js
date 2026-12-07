// Profitability: the average sale price per lb / yd leaves out the CNF shipping KTC pays (Max 7 Dec 2026: "the average price per
// pound or yard, whatever the case is, doesn't include the CNF shipping price that we pay out. So that price has to be removed ...
// And then that average price gets put in there."). Runs the real lib/profitability.js summarize(), lib/profitability-monthly.js and
// lib/revenue-visibility.js on hand-made engine cells. No database. Revenue, costs, profit and every total do NOT change.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var P = require(path.join(root, 'src/lib/profitability.js'));
var M = require(path.join(root, 'src/lib/profitability-monthly.js'));
var V = require(path.join(root, 'src/lib/revenue-visibility.js'));
var pass = 0, fail = 0;
function ok(c, label, extra) { if (c) { pass++; console.log('  ✓ ' + label); } else { fail++; console.log('  ✗ FAIL: ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); } }

// one engine cell as profitability.js builds it (only the fields summarize() reads)
function cell(o) {
  var c = Object.assign({ invoice_id: 'i1', invoice: 'A 1', invoice_date: '2026-07-01', release: '1002-1', description: 'PVC Rolls', product_key: 'pvc', product: 'PVC Rolls',
    customer: 'Cust', keep_unit: false, pounds: 10000, sold_yards: null, invoiced: 6000, goods_revenue: 6000, transport_revenue: 0,
    cnf_shipping_included: false, cnf_shipping_cost: 0, base_cost: 3000, commission: 300, inbound_allowance: 200, outbound_cost: 900, brokerage: 0, bonded: 0,
    trucking_cost: 0, freight_cost: 0, complete: true, outbound_kind: 'actual', transport_profit: 0, uncounted_lines: 0 }, o || {});
  c.product_net_revenue = c.goods_revenue === null || c.cnf_shipping_cost === null ? null : Math.round((c.goods_revenue - c.cnf_shipping_cost) * 100) / 100;
  c.goods_profit_counted = c.product_net_revenue === null || c.base_cost === null ? 0 : Math.round((c.product_net_revenue - c.base_cost - c.commission - c.inbound_allowance) * 100) / 100;
  c.transport_profit_counted = 0; c.uncounted_revenue = 0;
  c.profit = c.goods_profit_counted;
  return c;
}
function one(cells) { return P.summarize(cells, function () { return 'all'; })[0]; }

console.log('1. A CNF sale: $6,000 for 10,000 lb, $900 CNF shipping we pay');
var cnf = cell({ cnf_shipping_included: true, cnf_shipping_cost: 900 });
var r1 = one([cnf]);
ok(r1.avg_goods_price_per_lb === 0.51, 'Avg $ / lb = (6,000 − 900) ÷ 10,000 = 0.51 (not 0.60)', r1.avg_goods_price_per_lb);
ok(r1.avg_goods_price_gross_per_lb === 0.6, 'the invoiced price 0.60 is kept for the grey line under it', r1.avg_goods_price_gross_per_lb);
ok(r1.goods_revenue === 6000 && r1.cnf_shipping_cost === 900 && r1.product_net_revenue === 5100, 'totals unchanged: goods revenue 6,000, included shipping 900, product after shipping 5,100', [r1.goods_revenue, r1.cnf_shipping_cost, r1.product_net_revenue]);
ok(Math.round(r1.avg_goods_price_per_lb * r1.pounds * 100) / 100 === r1.product_net_revenue, 'ties out: average × pounds = product after shipping (5,100)');
ok(Math.round((r1.avg_goods_price_per_lb * r1.pounds + r1.cnf_shipping_cost) * 100) / 100 === r1.goods_revenue, 'ties out: average × pounds + CNF shipping = goods revenue (6,000)');
ok(r1.cnf_avg_unknown_lines === 0, 'no CNF line with an unknown shipping cost');
ok(r1.avg_base_cost_per_lb === 0.3 && r1.avg_all_cost_per_lb === 0.35, 'cost averages do not change (0.30 goods, 0.35 all-in)', [r1.avg_base_cost_per_lb, r1.avg_all_cost_per_lb]);

console.log('2. An FOB / EXW sale: nothing changes');
var fob = cell({ invoice_id: 'i2', invoice: 'A 2', release: '1002-2' });
var r2 = one([fob]);
ok(r2.avg_goods_price_per_lb === 0.6 && r2.avg_goods_price_gross_per_lb === 0.6, 'FOB: Avg $ / lb is the invoice price 0.60 (gross = net)', [r2.avg_goods_price_per_lb, r2.avg_goods_price_gross_per_lb]);
ok(r2.cnf_shipping_cost === 0 && r2.product_net_revenue === 6000, 'FOB: no included shipping is taken off');

console.log('3. Same product, one CNF + one FOB sale');
var r3 = one([cnf, fob]);
ok(r3.avg_goods_price_per_lb === 0.555, 'weighted: (12,000 − 900) ÷ 20,000 = 0.555 (never an average of averages)', r3.avg_goods_price_per_lb);
ok(r3.avg_goods_price_gross_per_lb === 0.6, 'invoiced: 12,000 ÷ 20,000 = 0.60', r3.avg_goods_price_gross_per_lb);

console.log('4. A CNF sale whose shipping cost is not known yet (no bill, no estimate)');
var unk = cell({ invoice_id: 'i3', invoice: 'A 3', release: '1002-3', cnf_shipping_included: true, cnf_shipping_cost: null, outbound_cost: null, outbound_kind: 'unknown', complete: false });
var r4 = one([unk]);
ok(r4.avg_goods_price_per_lb === 0.6, 'the average is still shown, with the price as invoiced (nothing known to take off)', r4.avg_goods_price_per_lb);
ok(r4.cnf_avg_unknown_lines === 1, 'and the row says 1 CNF line has no shipping cost yet (amber dot on the screen)', r4.cnf_avg_unknown_lines);
var r4b = one([cnf, unk]);
ok(r4b.avg_goods_price_per_lb === 0.555 && r4b.cnf_avg_unknown_lines === 1, 'mixed known + unknown: only the known 900 comes off ((12,000 − 900) ÷ 20,000), 1 line flagged', [r4b.avg_goods_price_per_lb, r4b.cnf_avg_unknown_lines]);

console.log('5. Goods kept in yards (CNF): $2,000 for 1,000 yd, $100 CNF shipping');
var yd = cell({ invoice_id: 'i4', invoice: 'A 4', release: '1002-4', product_key: 'fab', product: 'Fabric', description: 'Fabric', keep_unit: true, pounds: 400, sold_yards: 1000,
  invoiced: 2000, goods_revenue: 2000, base_cost: 800, commission: 0, inbound_allowance: 0, cnf_shipping_included: true, cnf_shipping_cost: 100 });
var r5 = one([yd]);
ok(r5.avg_goods_price_per_yd === 1.9 && r5.avg_goods_price_gross_per_yd === 2, 'Avg $ / yd = (2,000 − 100) ÷ 1,000 = 1.90; invoiced 2.00', [r5.avg_goods_price_per_yd, r5.avg_goods_price_gross_per_yd]);
ok(r5.avg_goods_price_per_lb === null, 'no per-lb average on a row kept in yards (as before)');
var r5b = one([yd, fob]);
ok(r5b.avg_goods_price_per_yd === 1.9 && r5b.avg_goods_price_per_lb === 0.6, 'a row with both: per lb and per yd worked out separately, each net of its own CNF shipping', [r5b.avg_goods_price_per_lb, r5b.avg_goods_price_per_yd]);

console.log('6. Revenue or weight missing: no average (rule kept)');
var r6 = one([cell({ goods_revenue: null, invoiced: null, cnf_shipping_included: true, cnf_shipping_cost: 900 })]);
ok(r6.avg_goods_price_per_lb === null && r6.avg_goods_price_gross_per_lb === null, 'revenue unknown → no average', [r6.avg_goods_price_per_lb]);
var r6b = one([cnf, cell({ invoice_id: 'i5', pounds: null })]);
ok(r6b.avg_goods_price_per_lb === null && r6b.cnf_avg_unknown_lines === 0, 'a weight missing → no average', [r6b.avg_goods_price_per_lb]);

console.log('7. Totals still tie out to the lines');
var many = [cnf, fob, unk, yd];
var rows = P.summarize(many, function (c) { return c.product_key; });
ok(P.reconcile(many, rows).ok, 'by product: every summed field adds back to the lines (reconcile)', P.reconcile(many, rows).off);
var byInv = P.summarize(many, function (c) { return c.invoice_id; });
ok(P.reconcile(many, byInv).ok, 'by invoice: every summed field adds back to the lines');

console.log('8. Month by month uses the same net price');
var f8 = M.unitFigures(r1);
ok(f8.sell === 0.51, 'Avg sell in Month by month = 0.51 (after CNF shipping)', f8.sell);
ok(f8.margin === 0.16, 'margin per lb = 0.51 − 0.35 all-in = 0.16 (the shipping is no longer counted as product price)', f8.margin);

console.log('9. People who may not see revenue never get the invoiced average either');
var ans = { by_product: [r1], totals: r1, cells: [cnf] };
var s1 = JSON.stringify(V.stripRevenue(JSON.parse(JSON.stringify(ans))));
ok(s1.indexOf('avg_goods_price') < 0, 'researcher (no revenue switch): no average price of any kind is sent');
var s2 = JSON.stringify(V.stripProfitabilitySales(JSON.parse(JSON.stringify(ans))));
ok(s2.indexOf('avg_goods_price_per_lb') < 0 && s2.indexOf('avg_goods_price_gross_per_lb') < 0, 'margin switch off: neither the net nor the invoiced average is sent');

console.log('10. The screens say it');
var tab = fs.readFileSync(path.join(root, 'src/components/ProfitabilityTab.jsx'), 'utf8');
ok(/\['Avg \$ \/ lb', '\(Goods revenue − the CNF shipping we pay\) ÷ pounds/.test(tab), 'By product / customer / invoice: the Avg $ / lb column explains it is after the CNF shipping we pay');
ok(tab.indexOf('function netAvgNote(r)') >= 0 && tab.indexOf('{netAvgNote(r)}') >= 0, 'the column shows the invoiced price in grey under the net one, and an amber dot for unknown shipping');
ok(/c\.goods_revenue - \(shipKnown \? Number\(c\.cnf_shipping_cost\) \|\| 0 : 0\)/.test(tab), 'drill-down: each sale line\'s $ / lb is after its own CNF shipping');
ok(fs.readFileSync(path.join(root, 'src/components/ProfitabilityMergedTab.jsx'), 'utf8').indexOf("'after the CNF shipping we pay · all products in pounds'") >= 0, 'the Avg sell / lb card says "after the CNF shipping we pay"');
ok(fs.readFileSync(path.join(root, 'src/components/ProfitabilityMonthly.jsx'), 'utf8').indexOf('Each cell: sell (after the CNF shipping we pay)') >= 0, 'Month by month says the sell figure is after the CNF shipping');

console.log('\nprofitability-cnf-net-avg: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { process.exit(1); }

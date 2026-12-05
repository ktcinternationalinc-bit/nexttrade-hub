// P&L averages leave out the CNF shipping inside the price (Max 5 Dec 2026: "the average price should not include the shipping
// included when we're talking about P&L, the average cost, I mean"). Revenue, COGS, profit and margin do NOT change.
// Runs the real lib/pnl-confirmed.js on hand-made engine cells. No database.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var C = require(path.join(root, 'src/lib/pnl-confirmed.js'));
var pass = 0, fail = 0;
function ok(c, label, extra) { if (c) { pass++; } else { fail++; console.log('  ✗ FAIL: ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); } }
function cell(o) { return Object.assign({ invoice_id: 'i', invoice: 'I', invoice_date: '2026-07-01', product_key: 'pvc', product: 'PVC Rolls', description: 'PVC Rolls',
  orig_qty: 10000, orig_unit_price: 0.6, invoiced: 6000, goods_revenue: 6000, pounds: 10000, base_cost: 3000, commission: 375, inbound_allowance: 0, brokerage: 0, bonded: 0,
  complete: true, flags: [], transport_revenue: 0, outbound_cost: 0, cnf_shipping_included: false, cnf_shipping_cost: 0 }, o || {}); }
function prod(v) { return v.all.products[0]; }

// 1. CNF with 900 shipping inside a 6,000 sale of 10,000 lb; product cost 3,375
var cnf = C.buildConfirmedPnl({ cells: [cell({ invoice_id: 'a', invoice: 'A', cnf_shipping_included: true, cnf_shipping_cost: 900 })] });
var p = prod(cnf), inv = cnf.all.invoices[0];
ok(p.revenue === 6000 && p.cogs === 4275 && p.profit === 1725, 'revenue 6,000, COGS 4,275 (3,375 product + 900 shipping), profit 1,725 — unchanged', [p.revenue, p.cogs, p.profit]);
ok(p.cnf_shipping === 900, 'the row carries the CNF shipping inside the price (900)', p.cnf_shipping);
ok(p.avg_price_per_lb === 0.51 && p.avg_price === 0.51, 'avg price = (6,000 − 900) / 10,000 = 0.51, not 0.60', [p.avg_price, p.avg_price_per_lb]);
ok(p.avg_cost_per_lb === 0.3375 && p.avg_cost === 0.3375, 'avg cost = (4,275 − 900) / 10,000 = 0.3375 (product cost only)', [p.avg_cost, p.avg_cost_per_lb]);
ok(inv.avg_price_per_lb === 0.51 && inv.avg_cost_per_lb === 0.3375, 'the invoice row uses the same rule', [inv.avg_price_per_lb, inv.avg_cost_per_lb]);
ok(Math.round((p.avg_price_per_lb - p.avg_cost_per_lb) * 10000 * 100) / 100 === p.profit, 'price − cost per lb × lb still equals the profit (1,725)');

// 2. EXW: nothing changes
var exw = prod(C.buildConfirmedPnl({ cells: [cell({ invoice_id: 'b', invoice: 'B', outbound_cost: 400 })] }));
ok(exw.cnf_shipping === 0 && exw.avg_price_per_lb === 0.6 && exw.avg_cost_per_lb === 0.3375 && exw.cogs === 3375, 'EXW: averages are plain revenue / lb and COGS / lb', [exw.avg_price_per_lb, exw.avg_cost_per_lb, exw.cogs]);

// 3. mixed product: CNF + EXW lines of the same product
var mix = prod(C.buildConfirmedPnl({ cells: [cell({ invoice_id: 'a', invoice: 'A', cnf_shipping_included: true, cnf_shipping_cost: 900 }), cell({ invoice_id: 'b', invoice: 'B' })] }));
ok(mix.revenue === 12000 && mix.cnf_shipping === 900 && mix.avg_price_per_lb === 0.555, 'mixed: (12,000 − 900) / 20,000 = 0.555', [mix.revenue, mix.avg_price_per_lb]);
ok(mix.avg_cost_per_lb === 0.3375, 'mixed: (8,650 − 900) / 20,000 = 0.3375', mix.avg_cost_per_lb);

// 4. CNF shipping not known: nothing is subtracted, the line is counted as unknown (and stays tentative / uncosted as before)
var unk = prod(C.buildConfirmedPnl({ cells: [cell({ invoice_id: 'c', invoice: 'C', cnf_shipping_included: true, cnf_shipping_cost: null })] }));
ok(unk.cnf_shipping === 0 && unk.cnf_shipping_unknown_lines === 1 && unk.avg_price_per_lb === 0.6 && unk.avg_cost === null && unk.status === 'tentative', 'unknown CNF shipping: nothing guessed, line flagged, cost stays out', [unk.cnf_shipping_unknown_lines, unk.avg_price_per_lb, unk.avg_cost, unk.status]);

// 5. a CNF line with no cost: its shipping is taken out of the PRICE average but never out of the cost average
var nc = prod(C.buildConfirmedPnl({ cells: [cell({ invoice_id: 'd', invoice: 'D', base_cost: null, cnf_shipping_included: true, cnf_shipping_cost: 900 }), cell({ invoice_id: 'b', invoice: 'B' })] }));
ok(nc.avg_price_per_lb === 0.555 && nc.avg_cost_per_lb === 0.3375 && nc.cogs === 3375, 'uncosted CNF line: price average nets its shipping, cost average only covers costed lines', [nc.avg_price_per_lb, nc.avg_cost_per_lb, nc.cogs]);

// 6. totals of the views are untouched
ok(cnf.all.totals.revenue === 6000 && cnf.all.totals.cogs === 4275 && cnf.all.totals.gross_profit === 1725, 'view totals unchanged (revenue / COGS / profit)');

// 7. the P&L screen says so
var src = fs.readFileSync(path.join(root, 'src/components/PnLTab.jsx'), 'utf8');
ok(/data-cnf-avg-note/.test(src) && /Averages leave out the CNF shipping inside the price/.test(src), 'the P&L by product table explains the averages under it');
ok(/Without the CNF shipping inside the price/.test(src), 'the Avg headers carry the explanation on hover');
var lib = fs.readFileSync(path.join(root, 'src/lib/pnl-confirmed.js'), 'utf8');
ok(!/from\(|fetch\(|supabase/.test(lib), 'pnl-confirmed stays pure (no database)');

console.log('pnl-cnf-averages: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { process.exit(1); }

// v55.83-UE (Max, Nov 18 2026): "for the maa kirpa orders this is a CNF where the shipping is included in the price. but we have a
// surcharge which should just be an additional income to the transport. so please fix all the orders". Pure functions only.
var path = require('path');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var A = require(path.join(root, 'src/lib/profitability-assemble.js'));
var ST = require(path.join(root, 'src/lib/shipping-terms.js'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
console.log('UE — CNF with shipping inside the price + a surcharge line');
// a Maa Kirpa-like invoice: 20 tons @ $500 = 10,000 (CNF, shipping inside) + Overweight surcharge 150; container shipping bill 800
var base = {
  date_from: '2026-01-01', date_to: '', windowDays: 90, warehouseOn: false,
  invoices: [{ id: 'i1', invoice_number: 'MAA KIRPA 2101', accounting_customer_id: 'mk', invoice_date: '2026-10-06', record_status: 'active', currency: 'USD', release_number: '1002-1300' }],
  items: [{ id: 'l1', invoice_id: 'i1', description: 'Paper rolls by tons', quantity: 20, unit_price: 500 },
          { id: 'l2', invoice_id: 'i1', description: 'Overweight surcharge', quantity: 1, unit_price: 150 }],
  customerNames: { mk: 'MAA KIRPA' }, customerTerms: [{ customer_id: 'mk', basis: 'CNF' }], nameUnits: [{ name_key: 'paper rolls by tons', unit: 'ton' }],
  bills: [{ id: 'b2', bill_number: 'TR-1', vendor_name: 'Trucker', bill_type: 'trucking', shipment_direction: 'outbound', release_number: '1002-1300', total_amount: 800, record_status: 'active', bill_date: '2026-10-05' }],
  billLines: [], warehouseRows: []
};
function inv(r) { return r.by_invoice[0].invoice; }
function cell(r) { return r.by_invoice[0]; }
function hasFlag(r, k) { return (r.flags || []).some(function (f) { return f.kind === k; }); }

var r = A.assembleProfitability(base);
check('Maa Kirpa + surcharge stays CNF included', inv(r).basis === 'CNF' && !hasFlag(r, 'basis_assumed_from_shipping_line') && cell(r).cnf_shipping_cost === 800, inv(r));
check('Invoiced goods stay 10,000; product amount after included shipping is 9,200', cell(r).goods_revenue === 10000 && cell(r).product_net_revenue === 9200, cell(r));
check('Transport charged is only the 150 customer surcharge', cell(r).transport_revenue === 150, cell(r));
// D1 (Max 9 Dec): the goods cost of this fixture has no figure, so the whole line is out of the row's profit total; the line's own
// transport profit is still the surcharge
check('transport profit = the surcharge, 150 (the shipping itself breaks even) — on the sale line', r.cells[0].transport_profit === 150, r.cells[0]);
check('D1: goods cost has no figure → the whole line is out of the profit total and counted as with no cost data', cell(r).profit === 0 && cell(r).uncounted_lines === 1 && cell(r).uncounted_revenue === 10150, cell(r));
check('no "charged below cost + 7%" warning (that check is for shipping on its own line)', !hasFlag(r, 'shipping_charged_below_cost_plus_7pct') && !hasFlag(r, 'cnf_separate_without_shipping_line'));

var on = A.assembleProfitability(Object.assign({}, base, { warehouseOn: true }));
check('warehouse switch ON uses the same CNF cost deduction', cell(on).product_net_revenue === 9200 && cell(on).transport_revenue === 150, cell(on));

var noSur = A.assembleProfitability(Object.assign({}, base, { items: [base.items[0]] }));
check('without surcharge: products after shipping 9,200, shipping charged and profit zero', cell(noSur).product_net_revenue === 9200 && cell(noSur).transport_revenue === 0 && cell(noSur).transport_profit === 0, cell(noSur));

var fr = A.assembleProfitability(Object.assign({}, base, { items: [base.items[0], { id: 'l2', invoice_id: 'i1', description: 'Ocean freight', quantity: 1, unit_price: 2000 }] }));
check('a real FREIGHT line on a CNF customer → still "shipping on its own line" (TJ rule kept): price is goods only', cell(fr).goods_revenue === 10000 && cell(fr).transport_revenue === 2000, inv(fr));

var sep = A.assembleProfitability(Object.assign({}, base, { terms: [{ invoice_id: 'i1', shipping_terms: 'CNF_SEPARATE' }] }));
check('a person chose "CNF, separate line" on the form → their choice is kept (fix those with the SQL)', cell(sep).goods_revenue === 10000 && cell(sep).transport_revenue === 150, inv(sep));

var exw = A.assembleProfitability(Object.assign({}, base, { customerTerms: [], terms: [{ invoice_id: 'i1', shipping_terms: 'EXW' }] }));
check('EXW customer with a surcharge → not touched by this rule', inv(exw).basis === 'EXW' && cell(exw).goods_revenue === 10000 && cell(exw).transport_revenue === 150, inv(exw));

// Max, Nov 18: "any word that says surcharge is just shipping income and it is still considered cnf"
check('ANY line with "surcharge" is a surcharge (Overweight / Fuel / Trucking / Shipping / Freight surcharge); overweight alone too; "Ocean freight" is not',
  ['Overweight surcharge', 'Fuel surcharge', 'Trucking surcharge', 'Shipping surcharge', 'Freight surcharge', 'SURCHARGE', 'Overweight'].every(function (d) { return ST.isSurchargeOnlyLine(d); }) && !ST.isSurchargeOnlyLine('Ocean freight') && !ST.isSurchargeOnlyLine('Overweight freight'));
var frs = A.assembleProfitability(Object.assign({}, base, { items: [base.items[0], { id: 'l3', invoice_id: 'i1', description: 'Freight surcharge', quantity: 1, unit_price: 150 }] }));
check('Freight surcharge: products after shipping 9,200, shipping charged and profit 150', cell(frs).product_net_revenue === 9200 && cell(frs).transport_revenue === 150 && frs.cells[0].transport_profit === 150, cell(frs));
var w = ST.checkShippingTerms('CNF_INCLUDED', '800', [{ description: 'Paper', amount: 10000 }, { description: 'Overweight surcharge', amount: 150 }], require(path.join(root, 'src/lib/profitability.js')).isTransportLine);
check('invoice form: CNF included + a surcharge saves with NO "looks like a separate shipping charge" warning', w.ok === true && w.warnings.length === 0, w);
console.log('\n' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);

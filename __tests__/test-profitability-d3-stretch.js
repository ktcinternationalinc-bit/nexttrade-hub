// D3 (Max 9 Dec 2026): "you're going to stretch it." — a direct load invoiced for more than its same-release supplier bill is charged
// the bill's rate × the pounds sold (no cap at the bill). And: "you should make a note of it to someone so they can take a look at it
// ... warning somewhere on someone's feed" → a Work Feed item for the owner of "Missing supplier costs", and a note on the screen.
// Real assembler + real Work Feed builder on made-up values; no network, no database.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var A = require(path.join(root, 'src/lib/profitability-assemble.js'));
var W = require(path.join(root, 'src/lib/profitability-work-feed.js'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }

function run(billQty) {
  return A.assembleProfitability({ date_from: '2026-06-01', date_to: '', windowDays: 90, warehouseOn: false, customerNames: {}, warehouseRows: [],
    groups: [{ id: 'g1', display_name: 'Stock Paper', active: true, created_at: '2026-01-01' }],
    groupNames: [{ group_id: 'g1', source: 'invoice', name_key: 'paper per lbs', raw_name: 'Paper per LBs' }, { group_id: 'g1', source: 'bill', name_key: 'texas paper', raw_name: 'Texas Paper' }],
    bills: [{ id: 'b1', bill_number: 'NP-55', vendor_name: 'Supplier Co', bill_date: '2026-08-01', total_amount: billQty * 0.05, record_status: 'active', bill_type: 'supplier', shipment_direction: 'inbound', release_number: '1002-955' }],
    billLines: [{ id: 'bl1', bill_id: 'b1', line_kind: 'item', description: 'Texas Paper', qty: billQty, unit: 'LBS', amount: billQty * 0.05 }],
    invoices: [{ id: 'i1', invoice_number: 'AM 1', accounting_customer_id: 'x', invoice_date: '2026-08-10', record_status: 'active', currency: 'USD', release_number: '1002-955' }],
    items: [{ id: 'l1', invoice_id: 'i1', description: 'Paper per LBs', quantity: 10000, unit_price: 0.1 }],
    nameUnits: [{ name_key: 'paper per lbs', unit: 'lb' }] });
}

console.log('— sold more than billed: the cost is stretched, and said');
var r = run(8000); var c = r.cells[0];
check('the same-release bill is the cost source', c.cost_method === 'release', c.cost_method);
check('cost = the bill rate $0.05 × the 10,000 lb SOLD = $500 (not capped at the $400 bill)', c.base_cost === 500, c.base_cost);
var f = (r.flags || []).filter(function (x) { return x.kind === 'release_sold_more_than_billed'; })[0];
check('a flag names the release, billed 8,000 lb, sold 10,000 lb, +2,000 lb, the bill and the invoice', f && f.release_raw === '1002-955' && f.billed_lb === 8000 && f.sold_lb === 10000 && f.diff_lb === 2000 && f.bills[0].bill_number === 'NP-55' && f.invoices[0].invoice === 'AM 1', f);
check('the note gives the three likely causes in plain words', f && /different weight/.test(f.note) && /second supplier bill/.test(f.note) && /typing mistake/.test(f.note), f && f.note);
check('the sale line carries the same note', c.flags.indexOf('release_sold_more_than_billed') >= 0 && c.sold_more_than_billed && c.sold_more_than_billed.diff_lb === 2000, c.sold_more_than_billed);

console.log('— the Work Feed item');
var items = W.profitabilityWorkItems(r.cells, {}, r.flags);
var it = items.filter(function (x) { return /sold_more_than_billed/.test(x.key); })[0];
check('one item in "Missing supplier costs" (its owner / backup see it)', it && it.group === W.COST_FEED_KEYS[0] && items.filter(function (x) { return /sold_more_than_billed/.test(x.key); }).length === 1, items.map(function (x) { return x.key; }));
check('…placed FIRST in its group', items[0] === it);
check('…saying billed, sold and the difference, with the causes', it && /2,000 lb more/.test(it.title) && /8,000 lb/.test(it.todo) && /10,000 lb/.test(it.todo) && /different weight/.test(it.todo), it);
check('…with a button that opens the supplier bill', it && it.target.kind === 'bill' && it.target.id === 'b1' && it.target.bill_number === 'NP-55', it && it.target);
var ces = fs.readFileSync(path.join(root, 'src/lib/cost-entry-server.js'), 'utf8');
check('nothing can be typed against it (the server refuses a save on it)', /entry\.kind === 'sold_more_than_billed'\) return error\(/.test(ces));

console.log('— billed covers sold: no stretch, no flag, no item');
var r2 = run(10000);
check('bill 10,000 lb = sold 10,000 lb → cost $500, no flag', r2.cells[0].base_cost === 500 && !(r2.flags || []).some(function (x) { return x.kind === 'release_sold_more_than_billed'; }));
check('…and no Work Feed item (it leaves the feed by itself once the weights agree)', !W.profitabilityWorkItems(r2.cells, {}, r2.flags).some(function (x) { return /sold_more_than_billed/.test(x.key); }));
var r3 = run(12000);
check('billed MORE than sold → no flag (the rest is stock, not a mistake)', !(r3.flags || []).some(function (x) { return x.kind === 'release_sold_more_than_billed'; }) && r3.cells[0].base_cost === 500);

console.log('— Profitability & Cash Flow uses the same stretch');
var cf = fs.readFileSync(path.join(root, 'src/lib/profitability-cash-flow.js'), 'utf8');
check('the pool no longer falls back to the manual estimate or "unknown" past the bill: the rest is the bill rate × pounds sold', /const stretched = sold > bought \? apportion\(Math\.round\(purchase \* \(sold - bought\) \/ bought\), weights, keys\)/.test(cf) && /const remaining = coveredFraction === 1 \? 0 : stretched\[i\];/.test(cf));
check('…for the goods cost AND the commission (same loop)', /\['base_cost', 'commission'\]\.forEach\(component => \{[\s\S]{0,400}const purchase = pool\.sources\.reduce/.test(cf));
check('…shown as an estimate with a warning, never silently', /warn\('supplier_sold_more_than_billed'/.test(cf));

console.log('— on the screen');
var ui = fs.readFileSync(path.join(root, 'src/components/ProfitabilityTab.jsx'), 'utf8');
check('the load shows the note (Profitability box) and the flag has plain words', /data-d3-sold-more="1"/.test(ui) && /release_sold_more_than_billed: 'More was sold on this release than the supplier bill shows/.test(ui));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);

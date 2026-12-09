// Max, 4 Dec 2026: "If I need to change the freight cost or the trucking cost when I'm in the profitability place and I'm going through
// shipment by shipment ... and I looked at the cost is incorrect, I should be able to change it there, and wherever I change it there,
// I should update everywhere else, unless you get the invoices [bills] ... The bills overtake everything ... Otherwise, whatever I put
// in the hub takes precedence. And then thirdly, it's whatever's in the estimate ... from the NT warehouse."
// Checks: the engine says which figure each part really uses (used_parts) and when the invoice box blocks a typed figure (invoice_box);
// bill > typed > NexTrade estimate per part; the figure flows into the report rows (the same engine every screen uses); the shipment
// panel on By invoice has a change box that saves the same per-release figure as Containers. Runs the REAL engine; values are made up.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var A = require(path.join(root, 'src/lib/profitability-assemble.js')); var PR = require(path.join(root, 'src/lib/profitability.js'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
var REL = '1002-9101'; var RK = PR.relKey(REL);
function bill(type, amount, num) { return { id: 'b-' + num, vendor_name: type === 'trucking' ? 'AMB Logistic' : 'Ocean Co', bill_number: num, bill_date: '2026-06-12', total_amount: amount, record_status: 'active', bill_type: type, shipment_direction: 'outbound', release_number: REL }; }
function wh(o) { return Object.assign({ id: 'w1', section: 'main', superseded: false, conflict: false, order_id: 'o1', release_number: REL, release_key: RK, status: 'open', manual_trucking: null, manual_freight: null, trucking_used: null, freight_used: null, trucking_kind: 'estimate', freight_kind: 'estimate' }, o); }
function typed(part, amount, note) { return { release_key: RK, part: part, amount: amount, note: note || null }; }
function run(o) {
  var invs = [{ id: 'i1', invoice_number: 'INV 1', accounting_customer_id: 'c1', invoice_date: '2026-06-10', record_status: 'active', currency: 'USD', release_number: REL }];
  var items = [{ id: 'l0', invoice_id: 'i1', wave_product_name: 'Vinyl', description: 'Vinyl', quantity: 1000, unit_price: 1 }];
  var terms = [{ invoice_id: 'i1', shipping_terms: 'CNF_SEPARATE', shipping_cost_estimate: o.box === undefined ? null : o.box }];
  return A.assembleProfitability({ date_from: '2026-01-01', date_to: '', windowDays: 90, warehouseOn: !!(o.warehouseRows && o.warehouseRows.length),
    invoices: invs, items: items, customerNames: { c1: 'Alpha' }, terms: terms, nameUnits: [{ name_key: PR.nameKey('Vinyl'), unit: 'lb' }], groups: [], groupNames: [],
    bills: o.bills || [], billLines: [], warehouseRows: o.warehouseRows || [], estimates: [], partEstimates: o.partEstimates || [], lineReleasePounds: [], customer_does_ready: true });
}
function cont(r) { return (r.containers || []).filter(function (x) { return x.key === RK; })[0]; }
function cost(r) { var c = cont(r); return c ? (c.shipping_actual !== null && c.shipping_actual !== undefined ? c.shipping_actual : c.shipping_estimate) : undefined; }

console.log('— 3rd: only the NexTrade warehouse estimate');
var NT = [wh({ freight_used: 2050, trucking_used: 741 })];
var r1 = run({ warehouseRows: NT });
check('used_parts is there for the release', !!(cont(r1) && cont(r1).used_parts), cont(r1));
check('freight = NexTrade estimate $2,050 (kind estimate)', cont(r1).used_parts.freight && cont(r1).used_parts.freight.amount === 2050 && cont(r1).used_parts.freight.kind === 'estimate', cont(r1).used_parts);
check('trucking = NexTrade estimate $741', cont(r1).used_parts.trucking && cont(r1).used_parts.trucking.amount === 741, cont(r1).used_parts);
check('shipping cost used = 2,791', cost(r1) === 2791, cost(r1));
check('invoice_box is null when the box is empty', cont(r1).parts.invoice_box === null, cont(r1).parts);

console.log('— 2nd: a figure typed in the Hub beats the NexTrade estimate (only that part)');
var r2 = run({ warehouseRows: NT, partEstimates: [typed('freight', 2500)] });
check('freight = typed $2,500 (kind manual, "typed in the Hub")', cont(r2).used_parts.freight.amount === 2500 && cont(r2).used_parts.freight.kind === 'manual' && /^typed in the Hub/.test(cont(r2).used_parts.freight.from), cont(r2).used_parts);
check('trucking stays the NexTrade $741', cont(r2).used_parts.trucking.amount === 741, cont(r2).used_parts);
check('shipping cost used = 2,500 + 741 = 3,241', cost(r2) === 3241, cost(r2));
var cells2 = (r2.cells || []).filter(function (c) { return c.release === RK; });
check('the sale line carries the typed freight (every screen reads these lines): freight 2,500 + trucking 741', cells2.length === 1 && Math.round(Number(cells2[0].freight_cost)) === 2500 && Math.round(Number(cells2[0].trucking_cost)) === 741, cells2[0] && { f: cells2[0].freight_cost, t: cells2[0].trucking_cost });
var r2z = run({ warehouseRows: NT, partEstimates: [typed('trucking', 0)] });
check('a typed $0 is a figure: trucking $0 beats the NexTrade $741', cont(r2z).used_parts.trucking.amount === 0 && cont(r2z).used_parts.trucking.kind === 'manual' && cost(r2z) === 2050, cont(r2z).used_parts);
var r2c = run({ warehouseRows: NT, partEstimates: [typed('freight', null)] });
check('a cleared figure (empty) falls back to the NexTrade estimate', cont(r2c).used_parts.freight.amount === 2050 && cost(r2c) === 2791, cont(r2c).used_parts);

console.log('— 1st: the bill overtakes everything, in its own bucket');
var r3 = run({ warehouseRows: NT, partEstimates: [typed('trucking', 600), typed('freight', 2500)], bills: [bill('trucking', 900, 'T-1')] });
check('trucking = the trucking bill $900 (kind bill), not the typed $600', cont(r3).used_parts.trucking.amount === 900 && cont(r3).used_parts.trucking.kind === 'bill', cont(r3).used_parts);
check('the trucking bill does not touch freight: freight stays typed $2,500', cont(r3).used_parts.freight.amount === 2500 && cont(r3).used_parts.freight.kind === 'manual', cont(r3).used_parts);
check('parts.trucking.bill is set (the change box shows "the bill wins" instead of a box)', cont(r3).parts.trucking.bill === 900, cont(r3).parts.trucking);
var r3b = run({ warehouseRows: NT, partEstimates: [typed('freight', 2500)], bills: [bill('shipping', 2724, 'F-1')] });
check('a freight / shipping bill goes to freight: $2,724 beats the typed $2,500', cont(r3b).used_parts.freight.amount === 2724 && cont(r3b).used_parts.freight.kind === 'bill', cont(r3b).used_parts);

console.log('— the invoice "Our shipping cost" box (rank 2, Max 8 Dec "keep that 1 through 5 order"): a typed part is not used, and the screen says so');
var r4 = run({ box: 3000, partEstimates: [typed('freight', 2500)] });
check('invoice_box = 3,000', cont(r4).parts.invoice_box === 3000, cont(r4).parts);
check('cost stays the box $3,000 (order unchanged)', cost(r4) === 3000, cost(r4));
check('used_parts shows the combined $3,000 from the invoice form, no freight part', cont(r4).used_parts.freight === null && cont(r4).used_parts.combined === 3000 && cont(r4).used_parts.combined_from === 'invoice form', cont(r4).used_parts);

console.log('— nothing known');
var r5 = run({});
check('no part, no combined → used_parts both null, cost unknown', cont(r5).used_parts.freight === null && cont(r5).used_parts.trucking === null && cont(r5).used_parts.combined === null && (cost(r5) === null || cost(r5) === undefined), cont(r5));

console.log('— the screen');
var tab = fs.readFileSync(path.join(root, 'src/components/ProfitabilityTab.jsx'), 'utf8');
check('the opened shipment on By invoice shows the change box (shipCostEditor inside invoicePanel)', /function invoicePanel[\s\S]*?\{shipCostEditor\(iv\)\}[\s\S]*?function shipCostEditor\(iv\)/.test(tab));
check('the old "no typing here" note (TK) is gone from the shipment panel', tab.indexOf('no typing here') < 0 && tab.indexOf('ESTIMATE from Nextrade “Shipping In Progress” until the trucking / shipping bill is in the Hub.') < 0);
var ed = tab.substring(tab.indexOf('function shipCostEditor(iv)'), tab.indexOf('// one row\'s cells'));
check('it saves the SAME per-release figure as Containers: set_part_estimate with the release and the part', ed.indexOf("act({ action: 'set_part_estimate', release: x.raw, part: name, amount: cur }") > 0);
check('it shows what the cost really uses (used_parts) and the "Shipping cost used" breakdown', ed.indexOf('x.used_parts') > 0 && ed.indexOf('x.used_breakdown') > 0);
check('a part with a bill shows "The bill wins" — no box', ed.indexOf('billIn ? <span') > 0 && ed.indexOf('The bill wins (') > 0);
check('it states the order in plain words: bill, invoice box, typed here, NexTrade estimate — and that it is used everywhere', ed.indexOf('1 a bill for that part (always wins') > 0 && ed.indexOf('3 the figure typed here') > 0 && ed.indexOf('4 the NexTrade warehouse estimate') > 0 && ed.indexOf('used everywhere the Hub shows this shipment') > 0);
check('only people who may edit costs get the box (canEdit)', ed.indexOf('!canEdit ? null') > 0);
check('the light box is readable on white panels (hub-light)', ed.indexOf('hub-light') > 0);
check('Containers says why instead of a box that changes nothing: invoice box / customer does / unsplit bill (partBlocked)', /function partBlocked\(pp, x\)[\s\S]*?invoice_box[\s\S]*?function partInput\(rel, partName, pp, x\)[\s\S]*?var blocked = partBlocked\(pp, x\)/.test(tab));
check('Containers passes the container to the part box', tab.indexOf("partText(x.parts && x.parts.freight, x.raw, 'freight', x)") > 0 && tab.indexOf("partText(x.parts && x.parts.trucking, x.raw, 'trucking', x)") > 0);
check('By invoice: "✎ change" / "⚠ type it" open that shipment in place', tab.indexOf("view === 'invoice' && r && r.key") > 0 && tab.indexOf("setOpen('invoice:' + r.key)") > 0 && tab.indexOf("here('✎ change'") > 0);
check('other views keep the old "type it" → Containers button (VQ test unchanged)', tab.indexOf("setView('containers'); setOpen(null); }} className=\"mt-0.5 px-1.5 py-0.5 rounded font-bold\" title=\"Open Containers to type it\"") > 0);
var route = fs.readFileSync(path.join(root, 'src/app/api/accounting/profitability/route.js'), 'utf8');
check('the save keeps the amount before in the audit trail and never deletes the row', route.indexOf("await audit(db, userId, 'pl_part_estimate_set'") > 0 && route.indexOf('was: wasP') > 0 && /if \(action === 'set_part_estimate'\)[\s\S]{0,2500}?upsert\(/.test(route));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
if (failN) { process.exit(1); }

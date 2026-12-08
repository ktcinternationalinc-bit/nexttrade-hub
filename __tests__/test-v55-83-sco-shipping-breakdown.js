// v55.83-SCO — Max, 8 Dec 2026. The shipping-cost ORDER stays as it is (YE: 1 bill, 2 invoice box, 3 typed in the Hub, 4 NexTrade
// warehouse, 5 nothing). New on top of it:
//   - "Shipping cost used" says how it is made up: "= freight X (from …) + trucking Y (from …)" — or the combined amount, not divided;
//     a part nobody knows is "Unknown — needs to be entered" (Max: "if it needs to be entered, it has to go in someone's feed").
//   - one bill for BOTH freight and trucking (Max: "certain vendors that do both ... break it out by the bill") is split by its own
//     lines; a bill that shows both but cannot be told apart is ONE combined amount, flagged "bill covers freight and trucking — split it",
//     and goes on the Work Feed with a button to the bill.
//   - two switches on the invoice: the customer does their own trucking / freight → that part is $0, never asked for; a bill still wins
//     and the mismatch is flagged.
// Runs the REAL assembleProfitability and profitabilityWorkItems (no database). All values are made up.
var path = require('path');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var A = require(path.join(root, 'src/lib/profitability-assemble.js')); var PR = require(path.join(root, 'src/lib/profitability.js'));
var WF = require(path.join(root, 'src/lib/profitability-work-feed.js'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
var REL = '1001-9001'; var RK = PR.relKey(REL);
function bill(type, amount, num, vendor) { return { id: 'b-' + num, vendor_name: vendor || (type === 'trucking' ? 'Kronos' : 'Ocean Co'), bill_number: num, bill_date: '2026-06-12', total_amount: amount, record_status: 'active', bill_type: type, shipment_direction: 'outbound', release_number: REL }; }
function line(num, desc, amount) { return { id: 'bl-' + num + '-' + desc, bill_id: 'b-' + num, line_kind: 'item', description: desc, amount: amount }; }
function wh(o) { return Object.assign({ id: 'w1', section: 'main', superseded: false, conflict: false, order_id: 'o1', release_number: REL, release_key: RK, status: 'open', manual_trucking: null, manual_freight: null, trucking_used: null, freight_used: null, trucking_kind: 'estimate', freight_kind: 'estimate' }, o); }
function run(o) {
  var invs = o.invoices || [{ id: 'i1', invoice_number: 'INV 1', accounting_customer_id: 'c1', invoice_date: '2026-06-10', record_status: 'active', currency: 'USD', release_number: REL }];
  var items = invs.map(function (iv, n) { return { id: 'l' + n, invoice_id: iv.id, wave_product_name: 'Paper', description: 'Paper', quantity: 100, unit_price: 10 }; });
  var terms = o.terms || invs.map(function (iv) { return Object.assign({ invoice_id: iv.id, shipping_terms: 'CNF_SEPARATE', shipping_cost_estimate: o.box === undefined ? null : o.box }, o.does || {}); });
  return A.assembleProfitability({ date_from: '2026-01-01', date_to: '', windowDays: 90, warehouseOn: !!(o.warehouseRows && o.warehouseRows.length),
    invoices: invs, items: items, customerNames: { c1: 'Alpha' }, terms: terms, nameUnits: [{ name_key: PR.nameKey('Paper'), unit: 'lb' }], groups: [], groupNames: [],
    bills: o.bills || [], billLines: o.billLines || [], warehouseRows: o.warehouseRows || [], estimates: o.estimates || [], partEstimates: o.partEstimates || [], lineReleasePounds: [], customer_does_ready: true });
}
function cont(r) { return (r.containers || []).filter(function (x) { return x.key === RK; })[0]; }
function cost(r) { var c = cont(r); return c ? (c.shipping_actual !== null && c.shipping_actual !== undefined ? c.shipping_actual : c.shipping_estimate) : undefined; }
function cell(r) { return (r.cells || [])[0]; }
function typed(part, amount, note) { return { release_key: RK, part: part, amount: amount, note: note || null }; }
function flag(r, kind) { return (r.flags || []).filter(function (f) { return f.kind === kind; }); }

console.log('— the order is unchanged (YE) and now says how "Shipping cost used" is made up');
var r0 = run({ partEstimates: [typed('freight', 2724, 'MasterReport FF wire — release 1001-9001'), typed('trucking', 674, 'MasterReport trucker wire — release 1001-9001')], warehouseRows: [wh({ freight_used: 2050, trucking_used: 741 })] });
check('typed in the Hub (3rd) still beats the NexTrade warehouse estimate (4th): 2,724 + 674 = 3,398, not 2,050 + 741', cost(r0) === 3398, cont(r0));
check('…and the line under it reads "= freight $2,724.00 (typed in the Hub — MasterReport FF wire …) + trucking $674.00 (typed in the Hub — …)"', /^= freight \$2,724\.00 \(typed in the Hub — MasterReport FF wire/.test(cont(r0).used_breakdown) && /\+ trucking \$674\.00 \(typed in the Hub — MasterReport trucker wire/.test(cont(r0).used_breakdown), cont(r0).used_breakdown);
var rBox = run({ box: 3000 });
check('the invoice box (2nd): "= freight and trucking together $3,000.00 (invoice form — not divided)", nothing to enter', cont(rBox).used_breakdown === '= freight and trucking together $3,000.00 (invoice form — not divided)' && cont(rBox).needs_entry.length === 0, cont(rBox));
var rBill = run({ bills: [bill('shipping', 2500, 'S1'), bill('trucking', 600, 'T1')] });
check('both bills (1st): "= freight $2,500.00 (bill S1) + trucking $600.00 (bill T1)", final', cont(rBill).used_breakdown === '= freight $2,500.00 (bill S1) + trucking $600.00 (bill T1)' && cont(rBill).shipping_actual === 3100, cont(rBill));
var rShare = run({ invoices: [{ id: 'i1', invoice_number: 'INV 1', accounting_customer_id: 'c1', invoice_date: '2026-06-10', record_status: 'active', currency: 'USD', release_number: REL }, { id: 'i2', invoice_number: 'INV 2', accounting_customer_id: 'c1', invoice_date: '2026-06-10', record_status: 'active', currency: 'USD', release_number: '1001-9002' }],
  bills: [Object.assign(bill('shipping', 1000, 'S2'), { release_number: '1001-9001 / 1001-9002' })] });
check('a bill over two releases says it is this release’s POUNDS SHARE of the whole bill: "bill S2 — this release’s pounds share of $1,000.00"', /freight \$500\.00 \(bill S2 — this release’s pounds share of \$1,000\.00\)/.test(cont(rShare).used_breakdown), cont(rShare) && cont(rShare).used_breakdown);
var rNone = run({});
check('5 nothing found: both parts "Unknown — needs to be entered", listed in needs_entry', cont(rNone).needs_entry.join() === 'freight,trucking' && /freight: Unknown — needs to be entered · trucking: Unknown — needs to be entered/.test(cont(rNone).used_breakdown), cont(rNone));
var rHalf = run({ partEstimates: [typed('freight', 2000)] });
check('one part known, the other not: "= freight $2,000.00 (typed in the Hub) · trucking: Unknown — needs to be entered"', cont(rHalf).used_breakdown === '= freight $2,000.00 (typed in the Hub) · trucking: Unknown — needs to be entered' && cont(rHalf).needs_entry.join() === 'trucking', cont(rHalf));
var wfNone = WF.profitabilityWorkItems(rNone.cells, { invoices: [], lineReleasePounds: [] }, rNone.flags);
check('…and the unknown parts go on the Work Feed as "enter what we paid" items with the entry box (cost_entry, shipment, the part, the release)', ['trucking', 'freight'].every(function (p) { return wfNone.some(function (t) { return t.entry && t.entry.kind === 'shipment' && t.entry.part === p && t.target.kind === 'cost_entry'; }); }), wfNone.map(function (t) { return [t.key, t.entry, t.target]; }));

console.log('— one bill for BOTH freight and trucking (a vendor that does both)');
var mixLines = [line('M1', 'Ocean freight Shanghai', 2000), line('M1', 'Drayage to port', 500)];
var rMix = run({ bills: [bill('shipping', 2500, 'M1', 'Both Co')], billLines: mixLines });
check('a SHIPPING bill whose lines are ocean freight 2,000 + drayage 500 → freight 2,000 + trucking 500 (not 2,500 freight)', cell(rMix).freight_cost === 2000 && cell(rMix).trucking_cost === 500 && cost(rMix) === 2500 && cont(rMix).shipping_actual === 2500, [cell(rMix).freight_cost, cell(rMix).trucking_cost, cont(rMix)]);
check('…said: "freight $2,000.00 (bill M1 (its freight lines)) + trucking $500.00 (bill M1 (its trucking lines))", and listed as split by its lines', /freight \$2,000\.00 \(bill M1 \(its freight lines\)\)/.test(cont(rMix).used_breakdown) && /trucking \$500\.00 \(bill M1 \(its trucking lines\)\)/.test(cont(rMix).used_breakdown) && flag(rMix, 'bill_split_by_its_lines').length === 1, [cont(rMix).used_breakdown, rMix.flags]);
check('…the Containers parts agree: freight bill 2,000, trucking bill 500, FINAL', cont(rMix).parts.freight.bill === 2000 && cont(rMix).parts.trucking.bill === 500 && cont(rMix).parts.final_confirmed === true, cont(rMix).parts);
var rTyp = run({ bills: [bill('shipping', 2500, 'M1', 'Both Co')], billLines: mixLines, partEstimates: [typed('trucking', 900), typed('freight', 1800)] });
check('…the bill parts replace typed figures for BOTH parts (a bill always wins): 2,000 + 500, not 1,800 / 900', cell(rTyp).freight_cost === 2000 && cell(rTyp).trucking_cost === 500, [cell(rTyp).freight_cost, cell(rTyp).trucking_cost]);
var rAllT = run({ bills: [bill('shipping', 700, 'M2')], billLines: [line('M2', 'Trucking to Laredo', 700)], partEstimates: [typed('freight', 2000)] });
check('a bill typed as SHIPPING whose only line is trucking → counted as TRUCKING 700; freight stays the typed 2,000', cell(rAllT).trucking_cost === 700 && cell(rAllT).freight_cost === 2000, [cell(rAllT).trucking_cost, cell(rAllT).freight_cost]);
var rOwn = run({ bills: [bill('shipping', 2000, 'S3')], billLines: [line('S3', 'Ocean freight', 1800), line('S3', 'Misc', 200)] });
check('a shipping bill naming only freight (plus an unnamed line) stays freight as before: 2,000 freight', cell(rOwn).freight_cost === 2000 && !flag(rOwn, 'bill_covers_freight_and_trucking').length, [cell(rOwn).freight_cost, rOwn.flags]);
var rNoLines = run({ bills: [bill('trucking', 650, 'T7')] });
check('a bill with no lines counts under its bill type, as before: trucking 650', cell(rNoLines).trucking_cost === 650, cell(rNoLines).trucking_cost);

var unLines = [line('U1', 'Ocean freight', 1500), line('U1', 'Drayage', 300), line('U1', 'Handling', 400)];
var rUn = run({ bills: [bill('shipping', 2200, 'U1', 'Both Co')], billLines: unLines, partEstimates: [typed('freight', 999), typed('trucking', 111)], warehouseRows: [wh({ freight_used: 2050, trucking_used: 741 })] });
check('a bill showing BOTH parts with a line that cannot be told apart (Handling 400) is NOT guessed: one combined 2,200 for the release, FINAL', cost(rUn) === 2200 && cont(rUn).shipping_actual === 2200 && cell(rUn).freight_cost === null && cell(rUn).trucking_cost === null && cell(rUn).outbound_cost === 2200, [cont(rUn), cell(rUn)]);
check('…flagged "bill covers freight and trucking — split it" with the bill id, and said under the figure', flag(rUn, 'bill_covers_freight_and_trucking').length === 1 && flag(rUn, 'bill_covers_freight_and_trucking')[0].bill_id === 'b-U1' && /bill U1 — covers freight and trucking, not split yet/.test(cont(rUn).used_breakdown) && cont(rUn).unsplit_bill === true, [rUn.flags, cont(rUn).used_breakdown]);
check('…typed (999 / 111) and warehouse figures are not added beside it; nothing to enter', cont(rUn).needs_entry.length === 0, cont(rUn));
var rBoth = run({ bills: [bill('trucking', 900, 'U2', 'Both Co')], billLines: [line('U2', 'Freight and trucking door to door', 900)] });
check('a single line naming freight AND trucking → combined 900, flagged', cost(rBoth) === 900 && flag(rBoth, 'bill_covers_freight_and_trucking').length === 1, [cost(rBoth), rBoth.flags]);
var rUnPlus = run({ bills: [bill('shipping', 2200, 'U1', 'Both Co'), bill('trucking', 300, 'T8')], billLines: unLines });
check('…another part’s own bill still counts beside the combined one: 2,200 + trucking bill 300 = 2,500', cost(rUnPlus) === 2500 && cell(rUnPlus).trucking_cost === 300, [cost(rUnPlus), cell(rUnPlus)]);
var wfUn = WF.profitabilityWorkItems(rUn.cells, { invoices: [], lineReleasePounds: [] }, rUn.flags);
var wfB = wfUn.filter(function (t) { return t.target && t.target.kind === 'bill'; });
check('the unsplit bill goes on the Work Feed (shipment costs) with a button that opens THAT bill', wfB.length === 1 && wfB[0].target.id === 'b-U1' && wfB[0].group === 'shipment_costs_missing' && /split it/i.test(wfB[0].title + ' ' + wfB[0].todo), wfUn);
check('…and no "enter freight / trucking" item for that release (the money is known)', !wfUn.some(function (t) { return t.entry && t.entry.kind === 'shipment'; }), wfUn.map(function (t) { return t.key; }));

console.log('— the invoice switches: the customer does their own trucking / freight');
var rDoT = run({ does: { customer_does_trucking: true }, partEstimates: [typed('freight', 2000), typed('trucking', 674)] });
check('trucking ticked: trucking $0 (even with a typed 674), freight costed through the normal order (typed 2,000) → 2,000', cost(rDoT) === 2000 && cell(rDoT).trucking_cost === 0 && cell(rDoT).freight_cost === 2000, [cost(rDoT), cell(rDoT).trucking_cost, cell(rDoT).freight_cost]);
check('…said "trucking $0.00 (the customer does their own trucking (ticked on the invoice))"', /trucking \$0\.00 \(the customer does their own trucking \(ticked on the invoice\)\)/.test(cont(rDoT).used_breakdown) && cont(rDoT).parts.trucking.customer_does === true, cont(rDoT));
var rDoF = run({ does: { customer_does_freight: true } });
check('freight ticked, nothing known for trucking: freight $0, ONLY trucking is "needs to be entered"', cont(rDoF).needs_entry.join() === 'trucking', cont(rDoF));
var wfDoF = WF.profitabilityWorkItems(rDoF.cells, { invoices: [], lineReleasePounds: [] }, rDoF.flags);
check('…the Work Feed asks for trucking only, never for the freight the customer does', wfDoF.some(function (t) { return t.entry && t.entry.part === 'trucking'; }) && !wfDoF.some(function (t) { return t.entry && t.entry.part === 'freight'; }), wfDoF.map(function (t) { return t.key; }));
var rDoBoth = run({ does: { customer_does_trucking: true, customer_does_freight: true }, warehouseRows: [wh({ freight_used: 2050, trucking_used: 741 })] });
check('both ticked: $0 like EXW, nothing to enter, nothing on the Work Feed', cost(rDoBoth) === 0 && cont(rDoBoth).needs_entry.length === 0 && !WF.profitabilityWorkItems(rDoBoth.cells, {}, rDoBoth.flags).some(function (t) { return t.group === 'shipment_costs_missing'; }) && cont(rDoBoth).parts.combined_estimate_from === 'the customer does it', cont(rDoBoth));
var rDoBill = run({ does: { customer_does_trucking: true }, bills: [bill('trucking', 640, 'T5')], partEstimates: [typed('freight', 2000)] });
check('a bill for a part the customer does: the BILL is used (640) and the mismatch is flagged for a person', cell(rDoBill).trucking_cost === 640 && flag(rDoBill, 'bill_for_part_customer_does').length === 1, [cell(rDoBill).trucking_cost, rDoBill.flags]);
var rTwo = run({ invoices: [{ id: 'i1', invoice_number: 'INV 1', accounting_customer_id: 'c1', invoice_date: '2026-06-10', record_status: 'active', currency: 'USD', release_number: REL }, { id: 'i2', invoice_number: 'INV 2', accounting_customer_id: 'c1', invoice_date: '2026-06-11', record_status: 'active', currency: 'USD', release_number: REL }],
  terms: [{ invoice_id: 'i1', shipping_terms: 'CNF_SEPARATE', customer_does_trucking: true }, { invoice_id: 'i2', shipping_terms: 'CNF_SEPARATE' }], partEstimates: [typed('trucking', 674), typed('freight', 2000)] });
check('two invoices on one release, only one ticked: we still pay part of it → the normal order (typed 674 trucking used)', cell(rTwo).trucking_cost !== 0 && cost(rTwo) === 2674, [cost(rTwo)]);
var rExw = run({ terms: [{ invoice_id: 'i1', shipping_terms: 'EXW' }], partEstimates: [typed('trucking', 674)] });
check('EXW with no shipping line still means both ticked: $0, as today', cost(rExw) === 0 && cont(rExw).needs_entry.length === 0, cont(rExw));
var rOff = run({ terms: [{ invoice_id: 'i1', shipping_terms: 'CNF_SEPARATE' }], partEstimates: [typed('trucking', 674), typed('freight', 2724)] });
check('before the SQL (no switch values at all) everything is exactly as before: 2,724 + 674 = 3,398', cost(rOff) === 3398, cost(rOff));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
if (failN) { process.exit(1); }

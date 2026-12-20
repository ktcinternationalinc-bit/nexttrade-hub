// Inbound trucking bills — the warehouse check (Max, 20 Dec 2026: "Warehouse check is supposed to check the bill and if there is any
// discrepancy"; plan approved the same day). Four rules: load found and received, bonded, usual amount (Price rules), billed twice.
// Part 1: the rules (lib/inbound-bill-check.js). Part 2: the bill check (bill-lines-server runPriceCheck) on an in-memory database:
// outbound untouched, validated bills never written, receipts unreadable = check unavailable, inbound-load rates kept out of the
// line-by-line check. Part 3: "ask the warehouse" through the Warehouse check's own look-up, with a fake warehouse. Part 4: the
// plain titles, the route and the screen (source). All names, load numbers and amounts are made up.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
console.log('Inbound trucking bills: the warehouse check');

var IB = require(path.join(root, 'src/lib/inbound-bill-check.js'));
var PIN = require(path.join(root, 'src/lib/price-issue-notes.js'));

var TRUCKER = 'Harbor Haul Logistics LLC';
var RULES = [
  { id: 'r-b', vendor_match: 'Harbor Haul', bill_type: 'trucking', item_match: 'INBOUND BONDED LOAD', expected_amount: 600, tolerance_pct: 0, active: true },
  { id: 'r-n', vendor_match: 'Harbor Haul', bill_type: 'trucking', item_match: 'INBOUND NOT BONDED LOAD', expected_amount: 380, tolerance_pct: 0, active: true },
];
function bill(x) { return Object.assign({ id: 'b-1', vendor_name: TRUCKER, bill_number: 'HH-101', bill_date: '2026-10-01', created_at: '2026-10-02T10:00:00Z', total_amount: 600, currency: 'USD', bill_type: 'trucking', shipment_direction: 'inbound', other_reference: '70100001', release_number: null, warehouse_reference: null, record_status: 'active', validation_status: 'pending', disputed: false }, x || {}); }
function receipt(x) { return Object.assign({ id: '501', source: 'nextrade-staging', state: 'present', reference_number: '70100001', nexpac_bill: null, info: { cgt_reference: null }, supplier: { id: '1', name: 'Northwind Mills' }, warehouse: { id: '1', name: 'USA' }, receipt_date: '2026-10-03', is_bonded_order: 1, is_draf: 0, item_count: 12, log_count: 12, read_complete: true }, x || {}); }
var BONDED_LINES = [{ line_no: 1, description: 'Freight Charges', amount: 330, line_kind: 'charge' }, { line_no: 2, description: 'Bond', amount: 150, line_kind: 'charge' }, { line_no: 3, description: 'Warehouse Entry', amount: 120, line_kind: 'charge' }];
var PLAIN_LINES = [{ line_no: 1, description: 'Freight Charges', amount: 380, line_kind: 'charge' }];
function codes(r) { return r.flags.map(function (f) { return f.code; }).sort(); }
var GOODS = { id: 'g-1', vendor_name: 'Northwind Mills', bill_number: 'NM-55', bill_type: 'supplier', shipment_direction: 'inbound', other_reference: '70100001', record_status: 'active', validation_status: 'validated', disputed: false, total_amount: 4200 };
function cmp(b, lines, ctx) { return IB.compareInboundBill(b, lines, Object.assign({ receipts: [], links: [], rules: RULES, otherBills: [], namingLines: [], searches: [], copyUpdated: '2026-12-01T00:00:00Z', supplierBills: [GOODS], supplierLinks: [] }, ctx || {})); }

// ================================================================ Part 1 — the rules
console.log('Part 1 — the rules');
check('scope: a trucking bill marked inbound is checked', IB.isInboundTruckingBill(bill()));
check('scope: outbound, operational, unset direction, other bill types are NOT checked (the outbound check keeps them)', !IB.isInboundTruckingBill(bill({ shipment_direction: 'outbound' })) && !IB.isInboundTruckingBill(bill({ shipment_direction: null })) && !IB.isInboundTruckingBill(bill({ shipment_direction: 'operational' })) && !IB.isInboundTruckingBill(bill({ bill_type: 'shipping' })) && !IB.isInboundTruckingBill(bill({ bill_type: 'supplier' })));
check('scope: the supplier whose monthly bill lists the loads (NexPac) validates as before — not checked', !IB.isInboundTruckingBill(bill({ vendor_name: 'NexPac Corporation' })));

var r1 = cmp(bill(), BONDED_LINES, { receipts: [receipt()] });
check('1+2+3 all agree: load found, bonded billed = bonded in the warehouse, $600 = usual bonded amount → no issue', r1.flags.length === 0, r1.flags);
check('the load found is described: receipt, supplier, date received, bonded, lines scanned in', r1.load && r1.load.receipt_id === '501' && r1.load.supplier === 'Northwind Mills' && r1.load.received === '2026-10-03' && r1.load.bonded === true && r1.load.rows === 12 && r1.load.ready === true, r1.load);
check('a note says what the warehouse has; the usual amount is shown as a comparison', r1.notes.some(function (n) { return n.code === 'INBOUND_LOAD_FOUND' && /Northwind Mills/.test(n.text) && /received 2026-10-03/.test(n.text) && /bonded/.test(n.text); }) && r1.comparisons.length === 1 && r1.comparisons[0].expected === 600 && r1.comparisons[0].actual === 600, [r1.notes, r1.comparisons]);

var r2 = cmp(bill({ total_amount: 380 }), PLAIN_LINES, { receipts: [receipt({ is_bonded_order: 0, item_count: 0, log_count: 30 })] });
check('not bonded load, $380 = usual not bonded amount → no issue; "30 lines scanned in"', r2.flags.length === 0 && /30 lines scanned in/.test(r2.notes[0].text), [r2.flags, r2.notes]);

var r3 = cmp(bill(), BONDED_LINES, { receipts: [receipt({ is_bonded_order: 0 })] });
check('2. bond charged on the bill but the warehouse has the load NOT bonded → bond_differs only: $600 is the usual amount for a bonded load AS BILLED, so the bond issue says it all (QA: one cause, one issue)', codes(r3).join() === 'shipment_inbound_bond_differs' && /Bond \$150\.00/.test(r3.flags[0].text) && r3.notes.some(function (n) { return n.code === 'INBOUND_AMOUNT_AS_BILLED'; }), [r3.flags, r3.notes]);
var r3b = cmp(bill({ total_amount: 640 }), BONDED_LINES.slice(0, 2).concat([{ line_no: 3, description: 'Warehouse Entry', amount: 160, line_kind: 'charge' }]), { receipts: [receipt({ is_bonded_order: 0 })] });
check('2. …but a bond billed on a not bonded load at an amount that is neither usual amount → both issues', codes(r3b).join() === 'shipment_inbound_amount_differs,shipment_inbound_bond_differs', r3b.flags);
check('2. negated bond words are not a bond charge ("Freight (Non-Bonded)", "not bonded", "No bond")', IB.billChargesBond([{ description: 'Freight (Non-Bonded)', amount: 380 }]) === false && IB.billChargesBond([{ description: 'Delivery - not bonded', amount: 380 }]) === false && IB.billChargesBond([{ description: 'No bond', amount: 10 }]) === false && IB.billChargesBond([{ description: 'In-Bond fee', amount: 150 }]) === true);
var r3c = cmp(bill(), BONDED_LINES, { receipts: [receipt({ log_count: 0, item_count: 0 })] });
check('1. the warehouse item count alone (0 on most real receipts) never makes a load "not received" — only the lines scanned in do', cmp(bill(), BONDED_LINES, { receipts: [receipt({ item_count: 0, log_count: 12 })] }).flags.length === 0 && cmp(bill(), BONDED_LINES, { receipts: [receipt({ item_count: 0, log_count: null })] }).flags.length === 0);
check('1. a finished receipt with NOTHING scanned in is not a received load → not_received, saying so (QA)', codes(r3c).indexOf('shipment_inbound_not_received') >= 0 && /nothing scanned in/.test(r3c.flags.filter(function (f) { return f.code === 'shipment_inbound_not_received'; })[0].text) && /:nothing_scanned$/.test(r3c.flags.filter(function (f) { return f.code === 'shipment_inbound_not_received'; })[0].rule_id), r3c.flags);
var r4 = cmp(bill({ total_amount: 380 }), PLAIN_LINES, { receipts: [receipt()] });
check('2. warehouse says BONDED but the bill has no bond charge → bond_differs', codes(r4).indexOf('shipment_inbound_bond_differs') >= 0 && /BONDED order, but the bill has no bond charge/.test(r4.flags[0].text + r4.flags.map(function (f) { return f.text; }).join(' ')), r4.flags);
var r5 = cmp(bill({ total_amount: 650 }), BONDED_LINES.concat([{ line_no: 4, description: 'Detention at Consignee - 1 hr', amount: 50, line_kind: 'charge' }]), { receipts: [receipt()] });
var f5 = r5.flags[0] || {};
check('3. $650 for a bonded load (usual $600) → amount_differs, figures +$50, the lines listed, the price rule named', r5.flags.length === 1 && f5.code === 'shipment_inbound_amount_differs' && f5.expected === 600 && f5.actual === 650 && /\+\$50\.00/.test(f5.text) && /Detention at Consignee - 1 hr \$50\.00/.test(f5.text) && /INBOUND BONDED LOAD/.test(f5.text) && f5.blocking !== true, r5.flags);
check('3. the amount issue key is stable for the same bill (rule + kind + amount), and a different amount is a different issue (an answer never carries over)', PIN.issueKey(f5, 0) === 'shipment_inbound_amount_differs:r-b:bonded:65000' && PIN.issueKey(cmp(bill({ total_amount: 660 }), BONDED_LINES, { receipts: [receipt()] }).flags[0], 0) !== PIN.issueKey(f5, 0), PIN.issueKey(f5, 0));
var r6 = cmp(bill({ total_amount: 610 }), BONDED_LINES, { receipts: [receipt()], rules: [Object.assign({}, RULES[0], { tolerance_pct: 2 }), RULES[1]] });
check('3. within the rule’s allowed difference (±2% of $600 = $12; billed $610) → no issue', r6.flags.length === 0, r6.flags);
var r7 = cmp(bill(), BONDED_LINES, { receipts: [receipt()], rules: [] });
check('3. no usual amount set under Price rules → not compared, said as a note (never a made-up issue)', r7.flags.length === 0 && r7.notes.some(function (n) { return n.code === 'INBOUND_NO_RATE'; }), r7);
var r8 = cmp(bill({ total_amount: 650, currency: 'CAD' }), BONDED_LINES, { receipts: [receipt()] });
check('3. a bill not in US dollars is not compared with the usual amount (note)', !r8.flags.some(function (f) { return f.code === 'shipment_inbound_amount_differs'; }) && r8.notes.some(function (n) { return n.code === 'INBOUND_NOT_USD'; }));
var r9 = cmp(bill({ other_reference: null, total_amount: 650 }), BONDED_LINES, {});
check('1. no load number on the bill → no_reference; the amount is still judged from the bill’s own bond line', codes(r9).join() === 'shipment_inbound_amount_differs,shipment_inbound_no_reference' && /from the bill’s own lines/.test(r9.flags.filter(function (f) { return f.code === 'shipment_inbound_amount_differs'; })[0].text), r9.flags);
var r10 = cmp(bill({ other_reference: 'REF 1002-777' }), BONDED_LINES, {});
check('1. a SALE release (1002-…) is never taken as an inbound load: no_reference says it is an outbound order', r10.flags.some(function (f) { return f.code === 'shipment_inbound_no_reference' && /sale release 1002-777/.test(f.text) && f.rule_id === 'sale:1002777'; }), r10.flags);
var r11 = cmp(bill(), BONDED_LINES, { receipts: [] });
check('1. load not in the Hub’s copy and never asked → "has not read load … yet", with the copy date; missing = not_read_yet', r11.flags.some(function (f) { return f.code === 'shipment_inbound_load_not_found' && f.missing === 'not_read_yet' && /has not read load 70100001/.test(f.text) && /2026-12-01/.test(f.text); }), r11.flags);
var r12 = cmp(bill(), BONDED_LINES, { receipts: [], searches: [{ ref_norm: '70100001', found: 0, at: '2026-11-20T08:00:00Z' }] });
check('1. the warehouse was asked and had none → "had no receipt for load … when the Hub last asked (date)"; missing = warehouse_has_none', r12.flags.some(function (f) { return f.code === 'shipment_inbound_load_not_found' && f.missing === 'warehouse_has_none' && /2026-11-20/.test(f.text); }), r12.flags);
check('1. the amount is still compared from the bill’s lines when the load is not found (bonded line → bonded rate)', r11.comparisons.length === 1 && r11.comparisons[0].expected === 600);
var r13 = cmp(bill(), BONDED_LINES, { receipts: [receipt({ is_draf: 1 })] });
check('1. receipt still a draft in the warehouse → not_received (not fully received)', codes(r13).indexOf('shipment_inbound_not_received') >= 0 && /still a draft/.test(r13.flags[0].text), r13.flags);
var r14 = cmp(bill(), BONDED_LINES, { receipts: [receipt({ read_complete: false })] });
check('1. receipt not read whole by the Hub → not_received (never treated as found)', codes(r14).indexOf('shipment_inbound_not_received') >= 0 && !r14.load, r14.flags);
var r15 = cmp(bill(), BONDED_LINES, { receipts: [receipt(), receipt({ id: '502', receipt_date: '2026-10-05' })] });
check('1. two receipts with the same load number → load_several (a person chooses)', codes(r15).indexOf('shipment_inbound_load_several') >= 0 && r15.loads.length === 2, r15.flags);
var r16 = cmp(bill(), BONDED_LINES, { receipts: [receipt(), receipt({ id: '502', receipt_date: '2026-10-05' })], links: [{ bill_id: 'b-1', receipt_id: '502', state: 'confirmed', at: '2026-10-06' }] });
check('1. a receipt a person linked to the bill wins over the reference match', r16.flags.length === 0 && r16.load && r16.load.receipt_id === '502', r16.flags);
var r17 = cmp(bill(), BONDED_LINES, { receipts: [receipt()], links: [{ bill_id: 'b-1', receipt_id: '501', state: 'rejected', at: '2026-10-06' }] });
check('1. a receipt a person said is NOT this bill’s is never used', !r17.load && codes(r17).indexOf('shipment_inbound_load_not_found') >= 0, r17.flags);
var r18 = cmp(bill(), BONDED_LINES, { receipts: [receipt({ reference_number: '70100001 - Yard B' })] });
check('1. the receipt’s Reference No carries extra words ("70100001 - Yard B") → still found (whole-number rule)', r18.flags.length === 0 && r18.load && r18.load.receipt_id === '501', r18.flags);
var r19 = cmp(bill({ other_reference: '701000' }), BONDED_LINES, { receipts: [receipt()] });
check('1. a part of a load number is never a match (701000 vs 70100001)', !r19.load, r19.load);
var r20 = cmp(bill({ other_reference: null, warehouse_reference: '70100001' }), BONDED_LINES, { receipts: [receipt()] });
check('1. the load number typed in “Warehouse ref” while validating is used', r20.flags.length === 0 && r20.load && r20.references[0] === '70100001', r20);

// 4. billed twice
var other = { id: 'b-0', vendor_name: TRUCKER, bill_number: 'HH-099', created_at: '2026-09-30T10:00:00Z', total_amount: 600, bill_type: 'trucking', shipment_direction: null, other_reference: 'Load 70100001', record_status: 'active', validation_status: 'validated', disputed: false };
var r21 = cmp(bill(), BONDED_LINES, { receipts: [receipt()], otherBills: [other] });
check('4. another trucking bill names the same load and is validated → billed_twice, naming that bill', r21.flags.length === 1 && r21.flags[0].code === 'shipment_inbound_billed_twice' && /HH-099/.test(r21.flags[0].text) && r21.flags[0].rule_id === 'bill:b-0', r21.flags);
var later = Object.assign({}, other, { validation_status: 'pending', created_at: '2026-10-09T10:00:00Z' });
check('4. the other bill is open and came in LATER → this bill is not flagged (only the later one is), so two open bills never point at each other', cmp(bill(), BONDED_LINES, { receipts: [receipt()], otherBills: [later] }).flags.length === 0);
check('4. the later bill is flagged against the earlier open one', cmp(Object.assign({}, later, { id: 'b-9', other_reference: '70100001' }), BONDED_LINES, { receipts: [receipt()], otherBills: [bill()] }).flags.some(function (f) { return f.code === 'shipment_inbound_billed_twice'; }));
check('4. a disputed, deleted, outbound or supplier (goods) bill naming the load is not "billed twice"', cmp(bill(), BONDED_LINES, { receipts: [receipt()], otherBills: [Object.assign({}, other, { disputed: true }), Object.assign({}, other, { id: 'x2', record_status: 'deleted' }), Object.assign({}, other, { id: 'x3', shipment_direction: 'outbound' }), Object.assign({}, other, { id: 'x4', bill_type: 'supplier', vendor_name: 'Northwind Mills' })] }).flags.length === 0);
check('4. the SAME trucker’s second bill for the load counts whatever its type (e.g. typed Bonded / brokerage) (QA)', cmp(bill(), BONDED_LINES, { receipts: [receipt()], otherBills: [Object.assign({}, other, { bill_type: 'bonded_brokerage' })] }).flags.some(function (f) { return f.code === 'shipment_inbound_billed_twice'; }));
check('4. a line of a goods (supplier) or customs (bonded / brokerage) bill naming the load is not freight → not billed twice (QA)', cmp(bill(), BONDED_LINES, { receipts: [receipt()], namingLines: [{ bill: Object.assign({}, GOODS, { id: 'g-9' }), line: { id: 'l-g', line_no: 2, line_kind: 'charge', description: 'Handling 70100001', amount: 40 } }, { bill: { id: 'cb-1', vendor_name: 'Port Broker', bill_number: 'PB-1', bill_type: 'bonded_brokerage', record_status: 'active', validation_status: 'pending', disputed: false, total_amount: 90 }, line: { id: 'l-c', line_no: 1, line_kind: 'charge', description: 'Entry / bond load 70100001', amount: 90 } }] }).flags.length === 0);
var monthly = { id: 'm-1', vendor_name: 'NexPac Corporation', bill_number: 'NP-7', created_at: '2026-09-01T00:00:00Z', total_amount: 5000, bill_type: 'trucking', shipment_direction: 'inbound', record_status: 'active', validation_status: 'validated', disputed: false };
var r22 = cmp(bill(), BONDED_LINES, { receipts: [receipt()], namingLines: [{ bill: monthly, line: { id: 'l-7', line_no: 7, line_kind: 'charge', description: 'Freight 70100001 - Delivered', amount: 600 } }] });
check('4. a line of a monthly freight bill names the same load → billed_twice, naming the bill and the line', r22.flags.length === 1 && /NP-7 line 7/.test(r22.flags[0].text) && /Freight 70100001 - Delivered/.test(r22.flags[0].text), r22.flags);
var laterMonthly = Object.assign({}, monthly, { validation_status: 'pending', created_at: '2026-12-01T00:00:00Z' });
check('4. a monthly bill line counts even when that bill is still open and came LATER (it is never checked itself) (QA)', cmp(bill(), BONDED_LINES, { receipts: [receipt()], namingLines: [{ bill: laterMonthly, line: { id: 'l-9', line_no: 9, line_kind: 'charge', description: 'Freight 70100001', amount: 600 } }] }).flags.some(function (f) { return f.code === 'shipment_inbound_billed_twice'; }));
var rOwn = cmp(bill({ other_reference: null }), BONDED_LINES, { namingLines: [{ bill: laterMonthly, line: { id: 'l-10', line_no: 10, line_kind: 'charge', description: 'Freight Harbor Invoice # HH-101 - 10/01/26', amount: 600 } }] });
check('4. NO load number on the bill, but another bill’s freight line names this bill’s invoice number → billed_twice (QA)', rOwn.flags.some(function (f) { return f.code === 'shipment_inbound_billed_twice' && /This bill \(invoice HH-101\)/.test(f.text); }) && rOwn.flags.some(function (f) { return f.code === 'shipment_inbound_no_reference'; }), rOwn.flags);
check('4. a line naming a longer number that only contains the load (170100001) is not the same load', cmp(bill(), BONDED_LINES, { receipts: [receipt()], namingLines: [{ bill: monthly, line: { id: 'l-8', line_no: 8, line_kind: 'charge', description: 'Freight 170100001', amount: 600 } }] }).flags.length === 0);
// 5. the vendor bill for the goods (Max 20 Dec: "Inbound bill from trucking should have corresponding associated vendor bill as one of checks")
check('5. the goods bill with the same load number is found and named (vendor, number, amount, validated)', r1.vendor_bills.length === 1 && r1.vendor_bills[0].bill_number === 'NM-55' && r1.vendor_bills[0].via === 'reference' && r1.notes.some(function (n) { return n.code === 'INBOUND_VENDOR_BILL' && /Northwind Mills bill NM-55 \(\$4,200\.00, validated\)/.test(n.text); }), [r1.vendor_bills, r1.notes]);
var v0 = cmp(bill(), BONDED_LINES, { receipts: [receipt()], supplierBills: [] });
check('5. no vendor bill for the goods on the load → no_vendor_bill, naming the load (answered like the others, never a stop)', v0.flags.length === 1 && v0.flags[0].code === 'shipment_inbound_no_vendor_bill' && /load 70100001/.test(v0.flags[0].text) && PIN.noteRule(v0.flags[0]) === 'note' && v0.flags[0].rule_id === '70100001', v0.flags);
var v1 = cmp(bill(), BONDED_LINES, { receipts: [receipt()], supplierBills: [Object.assign({}, GOODS, { other_reference: null })], supplierLinks: [{ bill_id: 'g-1', receipt_id: '501', state: 'confirmed', at: '2026-10-04' }] });
check('5. a goods bill a person linked to the same warehouse receipt counts (no load number on it)', v1.flags.length === 0 && v1.vendor_bills.length === 1 && v1.vendor_bills[0].via === 'link', v1);
var v2 = cmp(bill(), BONDED_LINES, { receipts: [receipt()], supplierBills: [Object.assign({}, GOODS, { other_reference: null })], supplierLinks: [{ bill_id: 'g-1', receipt_id: '501', state: 'confirmed', at: '2026-10-04' }, { bill_id: 'g-1', receipt_id: '501', state: 'rejected', at: '2026-10-05' }] });
check('5. …unless the latest answer on that link is “not this receipt”', v2.flags.some(function (f) { return f.code === 'shipment_inbound_no_vendor_bill'; }), v2.flags);
check('5. a deleted goods bill, or a bill of another type (trucking, bonded) with the load number, is not the vendor bill', cmp(bill(), BONDED_LINES, { receipts: [receipt()], supplierBills: [Object.assign({}, GOODS, { record_status: 'deleted' }), Object.assign({}, GOODS, { id: 'g-2', bill_type: 'trucking' }), Object.assign({}, GOODS, { id: 'g-3', bill_type: 'bonded_brokerage' })] }).flags.some(function (f) { return f.code === 'shipment_inbound_no_vendor_bill'; }));
var v3 = cmp(bill(), BONDED_LINES, { receipts: [receipt()], supplierBills: [Object.assign({}, GOODS, { disputed: true, validation_status: 'pending' })] });
check('5. the trucker’s OWN bill typed supplier is never the vendor bill for the goods (QA)', cmp(bill(), BONDED_LINES, { receipts: [receipt()], supplierBills: [Object.assign({}, GOODS, { vendor_name: TRUCKER })] }).flags.some(function (f) { return f.code === 'shipment_inbound_no_vendor_bill'; }));
check('5. the issue says the vendor bill may simply not be billed yet, and where a link is made', /is in the Hub yet/.test(v0.flags[0].text) && /may not have billed it yet/.test(v0.flags[0].text) && /Bills → Warehouse check/.test(v0.flags[0].text), v0.flags[0].text);
check('5. a disputed goods bill still counts as the vendor bill, and is shown as disputed', v3.flags.length === 0 && v3.notes.some(function (n) { return n.code === 'INBOUND_VENDOR_BILL' && /disputed/.test(n.text); }), v3);
check('5. a goods bill naming a longer number (170100001) is not the vendor bill of load 70100001', cmp(bill(), BONDED_LINES, { receipts: [receipt()], supplierBills: [Object.assign({}, GOODS, { other_reference: '170100001' })] }).flags.some(function (f) { return f.code === 'shipment_inbound_no_vendor_bill'; }));
check('5. no load number on the bill → only “no load number” (the vendor bill cannot be looked for yet)', !r9.flags.some(function (f) { return f.code === 'shipment_inbound_no_vendor_bill'; }));
// QA 20 Dec — rule words, scope, the monthly freight bill
check('rule words read raw: “INBOUND (NOT BONDED) LOAD” and “INBOUND UN-BONDED LOAD” are not bonded; “INBOUND BONDED LOAD” is bonded', IB.inboundRateKind({ item_match: 'INBOUND (NOT BONDED) LOAD' }) === 'not_bonded' && IB.inboundRateKind({ item_match: 'INBOUND UN-BONDED LOAD' }) === 'not_bonded' && IB.inboundRateKind({ item_match: 'INBOUND BONDED LOAD' }) === 'bonded' && IB.inboundRateKind({ item_match: 'Bonded freight' }) === null);
check('only a rule the inbound check really uses leaves the line check (not a supplier-type or per-unit rule)', IB.isInboundRateRule({ item_match: 'INBOUND BONDED LOAD', bill_type: 'trucking', expected_amount: 600 }) && !IB.isInboundRateRule({ item_match: 'INBOUND BONDED LOAD', bill_type: 'supplier', expected_amount: 600 }) && !IB.isInboundRateRule({ item_match: 'INBOUND BONDED ROLLS', bill_type: null, expected_amount: null, expected_unit_price: 0.3 }));
check('a rule’s vendor words match word for word (“AMB” is not inside “Cambridge Mills”)', !IB.hasInboundRates([{ vendor_match: 'AMB', item_match: 'INBOUND BONDED LOAD', expected_amount: 600, active: true }], { vendor_name: 'Cambridge Mills' }) && IB.hasInboundRates([{ vendor_match: 'AMB', item_match: 'INBOUND BONDED LOAD', expected_amount: 600, active: true }], { vendor_name: 'AMB Logistic' }));
check('scope: trucking + inbound → inbound; an inbound trucker’s bill not marked yet → assumed; marked another type / outbound → type_differs; another vendor not marked → none; NexPac trucking → monthly, NexPac goods → none',
  IB.inboundCheckScope(bill(), RULES) === 'inbound' && IB.inboundCheckScope(bill({ shipment_direction: null }), RULES) === 'assumed' && IB.inboundCheckScope(bill({ bill_type: null, shipment_direction: null }), RULES) === 'assumed' &&
  IB.inboundCheckScope(bill({ bill_type: 'bonded_brokerage' }), RULES) === 'type_differs' && IB.inboundCheckScope(bill({ shipment_direction: 'outbound' }), RULES) === 'type_differs' && IB.inboundCheckScope(bill({ vendor_name: 'Bayside Drayage Co', shipment_direction: null }), RULES) === null &&
  IB.inboundCheckScope(bill({ vendor_name: 'NexPac Corporation' }), RULES) === 'monthly' && IB.inboundCheckScope(bill({ vendor_name: 'NexPac Corporation', bill_type: 'supplier' }), RULES) === null);
var mLines = [{ id: 'ml-1', line_no: 1, line_kind: 'charge', description: 'Freight Harbor Invoice # HHX777 - 09/30/26 - 70100001 (BONDED)', amount: 600 }, { id: 'ml-2', line_no: 2, line_kind: 'charge', description: 'Freight - 09/30/26 - 70109999', amount: 380 }];
var mo1 = IB.compareMonthlyFreightBill({ id: 'm-1', vendor_name: 'NexPac Corporation' }, mLines, [Object.assign({}, other), Object.assign({}, other, { id: 'b-out', shipment_direction: 'outbound', other_reference: '70109999' }), Object.assign({}, other, { id: 'b-nx', vendor_name: 'NexPac Corporation', other_reference: '70109999' })]);
check('monthly freight bill: a line naming a load billed on its own (validated) trucking bill → billed_twice naming both; an outbound or NexPac bill is not counted (QA)', mo1.flags.length === 1 && mo1.flags[0].code === 'shipment_inbound_billed_twice' && /line 1/.test(mo1.flags[0].text) && /HH-099/.test(mo1.flags[0].text) && !/line 2/.test(mo1.flags[0].text) && mo1.hits === 1, mo1);
check('monthly freight bill: the trucker’s invoice number on the line finds that bill too', IB.compareMonthlyFreightBill({ id: 'm-1', vendor_name: 'NexPac Corporation' }, [mLines[0]], [Object.assign({}, other, { bill_number: 'HHX777', other_reference: null })]).hits === 1);
check('a load that is not found says whether the warehouse was asked, in the answer key too (an answer to “not read yet” never carries over to “warehouse has none”)', /:not_read_yet$/.test(cmp(bill({ other_reference: '70100555' }), BONDED_LINES, {}).flags.filter(function (f) { return f.code === 'shipment_inbound_load_not_found'; })[0].rule_id) && /:warehouse_has_none$/.test(cmp(bill({ other_reference: '70100555' }), BONDED_LINES, { searches: [{ ref_norm: '70100555', found: 0, at: '2026-12-01T10:00:00Z' }] }).flags.filter(function (f) { return f.code === 'shipment_inbound_load_not_found'; })[0].rule_id));
check('every inbound issue is answered like the outbound ones (a decision, never a stop) — only "check could not run" stops', [r3, r5, r9, r11, r13, r15, r21].every(function (r) { return r.flags.every(function (f) { return PIN.noteRule(f) === 'note'; }); }) && PIN.noteRule({ code: 'shipment_inbound_check_unavailable', blocking: true }) === 'fix');

// rates
check('rates: INBOUND + BONDED / NOT BONDED words make an inbound-load rate; other rules (e.g. a bonded trucking rate) are not', IB.isInboundRateRule(RULES[0]) && IB.inboundRateKind(RULES[1]) === 'not_bonded' && IB.inboundRateKind({ item_match: 'Inbound non-bonded load' }) === 'not_bonded' && !IB.isInboundRateRule({ item_match: 'TX BONDED TRUCKING RATE 2026' }) && !IB.isInboundRateRule({ item_match: 'INBOUND FREIGHT' }) && !IB.isInboundRateRule({ item_match: null }));
var rates = IB.inboundRates([{ id: 'any', vendor_match: null, item_match: 'INBOUND BONDED LOAD', expected_amount: 900, active: true }, RULES[0], { id: 'off', vendor_match: 'Harbor Haul Logistics', item_match: 'INBOUND BONDED LOAD', expected_amount: 1, active: false }, { id: 'ship', vendor_match: 'Harbor Haul Logistics', bill_type: 'shipping', item_match: 'INBOUND BONDED LOAD', expected_amount: 2 }], bill());
check('rates: this vendor’s rule beats an any-vendor rule; a rule switched off or for another bill type is ignored', rates.bonded && rates.bonded.id === 'r-b' && !rates.not_bonded, rates);
check('rates: another vendor’s rule never applies', !IB.inboundRates(RULES, bill({ vendor_name: 'Other Carrier Inc' })).bonded);

// ================================================================ Part 2 — the bill check on an in-memory database
console.log('Part 2 — runPriceCheck (bill-lines-server) on an in-memory database');
var T = {}; var fail = {};
function tbl(n) { return T[n] || (T[n] = []); }
var seq = 0; function nextId() { seq++; return 'id-' + seq; }
function orMatch(expr) {
  var parts = String(expr).split(',').map(function (p) { var m = /^([a-z_]+)\.ilike\.%(.*)%$/.exec(p); return m ? { k: m[1], v: m[2].toLowerCase() } : null; }).filter(Boolean);
  return function (r) { return parts.some(function (p) { return String(r[p.k] == null ? '' : r[p.k]).toLowerCase().indexOf(p.v) >= 0; }); };
}
function Q(name) {
  var st = { f: [], ord: [], rng: null, lim: null, op: 'select', vals: null, single: 0, ret: false };
  var q = {
    select: function () { if (st.op !== 'select') { st.ret = true; } return q; },
    eq: function (k, v) { st.f.push(function (r) { return String(r[k]) === String(v); }); return q; },
    neq: function (k, v) { st.f.push(function (r) { return String(r[k]) !== String(v); }); return q; },
    is: function (k, v) { st.f.push(function (r) { return v === null ? r[k] == null : r[k] === v; }); return q; },
    in: function (k, vs) { var s = (vs || []).map(String); st.f.push(function (r) { return s.indexOf(String(r[k])) >= 0; }); return q; },
    ilike: function (k, v) { var x = String(v).replace(/%/g, '').toLowerCase(); st.f.push(function (r) { return String(r[k] || '').toLowerCase().indexOf(x) >= 0; }); return q; },
    or: function (expr) { st.f.push(orMatch(expr)); return q; },
    overlaps: function (k, vs) { st.f.push(function (r) { return (r[k] || []).some(function (x) { return vs.indexOf(x) >= 0; }); }); return q; },
    order: function (k, o) { st.ord.push([k, !(o && o.ascending === false)]); return q; },
    range: function (a, b) { st.rng = [a, b]; return q; },
    limit: function (n) { st.lim = n; return q; },
    maybeSingle: function () { st.single = 1; return q; },
    single: function () { st.single = 2; return q; },
    insert: function (v) { st.op = 'insert'; st.vals = Array.isArray(v) ? v : [v]; return q; },
    update: function (v) { st.op = 'update'; st.vals = v; return q; },
    then: function (res, rej) { return Promise.resolve().then(run).then(res, rej); },
  };
  function run() {
    if (fail[name] && st.op === 'select') { return { data: null, error: { message: 'relation "' + name + '" could not be read (test)' } }; }
    if (st.op === 'insert') { var rows = st.vals.map(function (v) { return Object.assign({ id: nextId() }, v); }); rows.forEach(function (r) { tbl(name).push(r); }); return { data: st.single ? rows[0] : rows, error: null }; }
    var hit = tbl(name).filter(function (r) { return st.f.every(function (fn) { return fn(r); }); });
    if (st.op === 'update') { hit.forEach(function (r) { Object.assign(r, st.vals); }); return { data: hit, error: null }; }
    hit = hit.slice();
    st.ord.slice().reverse().forEach(function (o) { hit.sort(function (a, b) { var x = a[o[0]], y = b[o[0]]; var c = x == null ? (y == null ? 0 : -1) : y == null ? 1 : (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))); return o[1] ? c : -c; }); });
    if (st.rng) { hit = hit.slice(st.rng[0], st.rng[1] + 1); }
    if (st.lim != null) { hit = hit.slice(0, st.lim); }
    hit = hit.map(function (r) { return JSON.parse(JSON.stringify(r)); });
    if (st.single) { return { data: hit[0] || null, error: null }; }
    return { data: hit, error: null };
  }
  return q;
}
var db = { from: function (n) { return Q(n); } };
var ENV = { NEXTRADE_FEED_URL: 'https://fix.nextrade-staging.com/api/hub-feed/shipping', NEXTRADE_FEED_TOKEN: 'test-only-not-a-real-token-0123456789' };
var SRC = 'nextrade-staging';
function storeReceipt(r, v) { tbl('wc_receipt_versions').push({ id: nextId(), source: SRC, receipt_id: String(r.id), version_no: v || 1, content_hash: 'h' + r.id, state: 'present', data: r, refs: [String(r.reference_number).replace(/[^A-Z0-9]/gi, '').toUpperCase()], fetched_at: '2026-12-01T09:00:00Z' }); }
function addBill(b, lines) { tbl('vendor_bills').push(Object.assign({ price_check: null, price_check_status: null, price_resolved_note: null }, b)); (lines || []).forEach(function (l) { tbl('vendor_bill_lines').push(Object.assign({ id: nextId(), bill_id: b.id, quantity: null, unit: null, unit_price: null }, l)); }); }
function billRow(id) { return tbl('vendor_bills').filter(function (b) { return b.id === id; })[0]; }
tbl('bill_price_rules').push(RULES[0], RULES[1]);
tbl('bill_commission_rules');
tbl('pl_warehouse_settings').push({ key: 'active_source', value: SRC });
tbl('pl_warehouse_shipping'); tbl('pl_release_part_estimates'); tbl('wc_links'); tbl('wc_ref_searches'); tbl('hub_audit_log');
['70100001', '70100077', '70100640'].forEach(function (load, i) { tbl('vendor_bills').push(Object.assign({}, GOODS, { id: 'goods-' + i, bill_number: 'NM-' + load, other_reference: load, bill_date: '2026-10-01', created_at: '2026-10-01T00:00:00Z', currency: 'USD' })); });
storeReceipt(receipt());
var BLS = require(path.join(root, 'src/lib/bill-lines-server.js'));

(async function () {
  addBill(bill({ id: 'in-1' }), BONDED_LINES);
  var a = await BLS.runPriceCheck(db, 'in-1', null, { env: ENV });
  check('vendor bill (database): the goods bill with the same load number is found and kept on the check', a.ok && (a.check.inbound.vendor_bills || []).length === 1 && a.check.inbound.vendor_bills[0].bill_number === 'NM-70100001', a.check.inbound);
  check('an inbound trucking bill: the check runs and finds the load; no issue; saved on the open bill', a.ok && a.check.flags.length === 0 && a.check.inbound && a.check.inbound.load && a.check.inbound.load.receipt_id === '501' && billRow('in-1').price_check && billRow('in-1').price_check.inbound.load.receipt_id === '501', a.check);
  check('the stored check keeps what was found (references, load, bond on the bill, comparisons, notes, build)', a.check.inbound.references[0] === '70100001' && a.check.inbound.bonded_on_bill === true && a.check.inbound.comparisons[0].expected === 600 && a.check.inbound.build === IB.INBOUND_CHECK_BUILD && !('shipment_comparisons' in a.check), a.check.inbound);

  addBill(bill({ id: 'in-2', bill_number: 'HH-102', total_amount: 650 }), BONDED_LINES.concat([{ line_no: 4, description: 'Detention - 1 hr', amount: 50, line_kind: 'charge' }]));
  var b2 = await BLS.runPriceCheck(db, 'in-2', null, { env: ENV });
  check('an inbound bill $50 over the usual amount → flagged with shipment_inbound_amount_differs', b2.ok && b2.check.status === 'flagged' && b2.check.flags.some(function (f) { return f.code === 'shipment_inbound_amount_differs'; }) && billRow('in-2').price_check_status === 'flagged', b2.check.flags);

  addBill(bill({ id: 'in-3', bill_number: 'HH-103', total_amount: 650, validation_status: 'validated', price_check: { status: 'ok', flags: [] }, price_check_status: 'ok' }), BONDED_LINES);
  var b3 = await BLS.runPriceCheck(db, 'in-3', null, { env: ENV });
  check('a VALIDATED bill is never written: the check is shown (unsaved), the stored one is untouched', b3.ok && b3.unsaved === true && billRow('in-3').price_check_status === 'ok' && billRow('in-3').price_check.flags.length === 0, [b3.unsaved, billRow('in-3').price_check]);

  // an inbound-load rate never acts as a line rule
  addBill(bill({ id: 'in-4', bill_number: 'HH-104', total_amount: 600 }), [{ line_no: 1, description: 'Inbound bonded load freight', amount: 600, quantity: 1, unit_price: 600, line_kind: 'charge' }]);
  var b4 = await BLS.runPriceCheck(db, 'in-4', null, { env: ENV });
  check('Price rules: the INBOUND … LOAD rates are left out of the line-by-line price check (no PRICE_HIGH / PRICE_LOW / UNIT issues from them)', b4.ok && !b4.check.flags.some(function (f) { return /^PRICE_|UNIT_MISMATCH|NO_UNIT_PRICE/.test(f.code); }), b4.check.flags);

  // receipts unreadable
  fail.wc_receipt_versions = true;
  addBill(bill({ id: 'in-5', bill_number: 'HH-105' }), BONDED_LINES);
  var b5 = await BLS.runPriceCheck(db, 'in-5', null, { env: ENV });
  check('receipts unreadable → one STOPPING issue "check could not run" (never an invented discrepancy)', b5.ok && b5.check.flags.length === 1 && b5.check.flags[0].code === 'shipment_inbound_check_unavailable' && b5.check.flags[0].blocking === true && b5.check.inbound.unavailable === true, b5.check.flags);
  var b5v = await BLS.runPriceCheck(db, 'in-5', null, { env: ENV, requireShipping: true });
  check('receipts unreadable while VALIDATING (requireShipping) → an error, nothing validated', !b5v.ok && /could not be read/.test(b5v.error), b5v);
  fail.wc_receipt_versions = false;
  var b5n = await BLS.runPriceCheck(db, 'in-5', null, { env: {} });
  check('receipts not SET UP in the Hub at all (as the Bills list: nothing shown) → said in a note, nothing compared, no invented issue', b5n.ok && b5n.check.flags.length === 0 && b5n.check.inbound.not_set_up === true && /not set up/.test(b5n.check.inbound.notes[0].text), b5n.check);

  // outbound untouched
  addBill(bill({ id: 'out-1', bill_number: 'HH-OUT', shipment_direction: 'outbound', other_reference: null, release_number: '1002-4242', total_amount: 600 }), BONDED_LINES);
  var o1 = await BLS.runPriceCheck(db, 'out-1', null, { env: ENV });
  check('an inbound trucker’s bill marked OUTBOUND: no warehouse load check, one issue “marked differently” (QA); the outbound check still runs (no Warehouse order → its own issue)', o1.ok && !o1.check.inbound && o1.check.flags.filter(function (f) { return /^shipment_inbound_/.test(f.code); }).map(function (f) { return f.code; }).join() === 'shipment_inbound_type_differs' && /marked Trucking · Outbound/.test(o1.check.flags.filter(function (f) { return f.code === 'shipment_inbound_type_differs'; })[0].text) && o1.check.flags.some(function (f) { return f.code === 'shipment_order_required'; }) && Array.isArray(o1.check.shipment_releases), o1.check.flags);
  addBill(bill({ id: 'out-2', vendor_name: 'Bayside Drayage Co', bill_number: 'BD-OUT', shipment_direction: 'outbound', other_reference: null, release_number: '1002-4243', total_amount: 600 }), BONDED_LINES);
  var o2 = await BLS.runPriceCheck(db, 'out-2', null, { env: ENV });
  check('an OUTBOUND bill of a vendor with no inbound-load rules: no inbound check, no inbound issue at all (exactly as before)', o2.ok && !o2.check.inbound && !o2.check.flags.some(function (f) { return /^shipment_inbound_/.test(f.code); }), o2.check.flags);
  addBill(bill({ id: 'bb-1', bill_number: 'HH-BB', bill_type: 'bonded_brokerage', shipment_direction: null }), [{ line_no: 1, description: 'Freight Charges', amount: 650, line_kind: 'charge' }]);
  var bb1 = await BLS.runPriceCheck(db, 'bb-1', null, { env: ENV });
  check('an inbound trucker’s bill typed Bonded / brokerage → “marked differently” issue, answered like the others (QA: it no longer escapes the check)', bb1.ok && bb1.check.flags.some(function (f) { return f.code === 'shipment_inbound_type_differs' && /Bonded \/ brokerage/.test(f.text) && PIN.noteRule(f) === 'note'; }), bb1.check.flags);
  addBill(bill({ id: 'nd-1', bill_number: 'HH-ND', shipment_direction: null }), BONDED_LINES);
  var n1 = await BLS.runPriceCheck(db, 'nd-1', null, { env: ENV });
  check('an inbound trucker’s trucking bill with NO direction yet is checked as inbound and says so (QA: 34 of 40 such real bills had no direction)', n1.ok && n1.check.inbound && n1.check.inbound.assumed === true && n1.check.inbound.load.receipt_id === '501' && n1.check.inbound.notes[0].code === 'INBOUND_ASSUMED' && billRow('nd-1').price_check.inbound.assumed === true, n1.check.inbound);
  addBill(bill({ id: 'nd-2', vendor_name: 'Bayside Drayage Co', bill_number: 'BD-ND', shipment_direction: null }), BONDED_LINES);
  var n3 = await BLS.runPriceCheck(db, 'nd-2', null, { env: ENV });
  check('a trucking bill with NO direction of a vendor with no inbound-load rules: no inbound check (it runs once someone picks Inbound)', n3.ok && !n3.check.inbound && !n3.check.flags.some(function (f) { return /^shipment_inbound_/.test(f.code); }), n3.check.flags);
  var n2 = await BLS.runPriceCheck(db, 'nd-1', null, { env: ENV, shippingFields: { bill_type: 'trucking', shipment_direction: 'inbound' }, readOnly: true });
  check('…picked Inbound in the validation panel → the check runs on the picked direction (shown, not saved here)', n2.ok && n2.unsaved && n2.check.inbound && n2.check.inbound.load.receipt_id === '501' && n2.check.inbound.assumed === false, n2.check.inbound);
  var n4 = await BLS.runPriceCheck(db, 'nd-2', null, { env: ENV, shippingFields: { bill_type: 'trucking', shipment_direction: 'inbound' }, readOnly: true });
  check('…and for any vendor once Inbound is picked', n4.ok && n4.unsaved && n4.check.inbound && n4.check.inbound.load.receipt_id === '501' && !billRow('nd-2').price_check.inbound, n4.check.inbound);
  addBill(bill({ id: 'np-1', vendor_name: 'NexPac Corporation', bill_number: 'NP-1' }), BONDED_LINES);
  var p1 = await BLS.runPriceCheck(db, 'np-1', null, { env: ENV });
  check('the NexPac monthly bill (trucking, inbound): validates exactly as before — no inbound check', p1.ok && !p1.check.inbound && p1.check.flags.length === 0, p1.check);

  // billed twice through the database: a monthly bill line names the load of a new bill
  addBill({ id: 'm-9', vendor_name: 'NexPac Corporation', bill_number: 'NP-9', bill_date: '2026-09-01', created_at: '2026-09-01T00:00:00Z', total_amount: 600, currency: 'USD', bill_type: 'trucking', shipment_direction: 'inbound', record_status: 'active', validation_status: 'validated', disputed: false }, [{ line_no: 3, description: 'Freight 70100077 - Delivered', amount: 600, line_kind: 'charge' }]);
  storeReceipt(receipt({ id: '577', reference_number: '70100077' }));
  addBill(bill({ id: 'in-7', bill_number: 'HH-107', other_reference: '70100077' }), BONDED_LINES);
  var b7 = await BLS.runPriceCheck(db, 'in-7', null, { env: ENV });
  check('billed twice (database): the monthly bill’s line names the same load → shipment_inbound_billed_twice', b7.ok && b7.check.flags.some(function (f) { return f.code === 'shipment_inbound_billed_twice' && /NP-9 line 3/.test(f.text); }), b7.check.flags);
  // QA 20 Dec — the NexPac monthly freight bill looks its lines up on the trucking bills
  addBill({ id: 'mq-10', vendor_name: 'NexPac Corporation', bill_number: 'NP-10', bill_date: '2026-11-01', created_at: '2026-11-01T00:00:00Z', total_amount: 600, currency: 'USD', bill_type: 'trucking', shipment_direction: 'inbound', record_status: 'active', validation_status: 'pending', disputed: false }, [{ line_no: 1, description: 'Freight Harbor Invoice # X - 10/01/26 - 70100077', amount: 600, line_kind: 'charge' }]);
  var m10 = await BLS.runPriceCheck(db, 'mq-10', null, { env: ENV });
  check('monthly freight bill (database): its line names a load billed on its own trucking bill → billed_twice; no warehouse load box for it', m10.ok && !m10.check.inbound && m10.check.inbound_monthly && m10.check.flags.some(function (f) { return f.code === 'shipment_inbound_billed_twice' && /HH-107/.test(f.text); }), m10.check);
  // QA 20 Dec — one cause, one issue: a line price issue that is exactly the difference from the usual amount
  var LR = RULES.concat([{ id: 'l-f', vendor_match: 'Harbor Haul', bill_type: null, item_match: 'Freight Charges', expected_amount: 330, tolerance_pct: 0, active: true }]);
  addBill(bill({ id: 'qx-8', bill_number: 'HH-Q8', total_amount: 650 }), [{ line_no: 1, description: 'Freight Charges', amount: 380, line_kind: 'charge' }, { line_no: 2, description: 'Bond', amount: 150, line_kind: 'charge' }, { line_no: 3, description: 'Warehouse Entry', amount: 120, line_kind: 'charge' }]);
  var b8 = await BLS.runPriceCheck(db, 'qx-8', { rules: LR, crs: [], inboundCache: {} }, { env: ENV });
  check('freight $50 over its own line rule and the total $50 over the usual amount → ONE issue (the line), not two (QA)', b8.ok && b8.check.flags.some(function (f) { return f.code === 'PRICE_HIGH' && f.line_no === 1; }) && !b8.check.flags.some(function (f) { return f.code === 'shipment_inbound_amount_differs'; }) && b8.check.inbound.notes.some(function (n) { return n.code === 'INBOUND_AMOUNT_BY_LINES'; }), b8.check.flags);
  addBill(bill({ id: 'qx-9', bill_number: 'HH-Q9', total_amount: 700 }), [{ line_no: 1, description: 'Freight Charges', amount: 380, line_kind: 'charge' }, { line_no: 2, description: 'Bond', amount: 150, line_kind: 'charge' }, { line_no: 3, description: 'Warehouse Entry', amount: 120, line_kind: 'charge' }, { line_no: 4, description: 'Detention - 1 hr', amount: 50, line_kind: 'charge' }]);
  var b9 = await BLS.runPriceCheck(db, 'qx-9', { rules: LR, crs: [], inboundCache: {} }, { env: ENV });
  check('…but freight $50 over AND $50 detention ($100 over the usual) → both issues stay', b9.ok && b9.check.flags.some(function (f) { return f.code === 'PRICE_HIGH'; }) && b9.check.flags.some(function (f) { return f.code === 'shipment_inbound_amount_differs'; }), b9.check.flags);
  // code review 20 Dec — a bill validated while the check was reading is left as it is
  addBill(bill({ id: 'qx-10', bill_number: 'HH-Q10' }), BONDED_LINES);
  var origFrom2 = db.from; var nth = 0;
  db.from = function (n) { if (n === 'vendor_bills') { nth++; if (nth === 2) { billRow('qx-10').validation_status = 'validated'; } } return origFrom2(n); };
  var b10 = await BLS.runPriceCheck(db, 'qx-10', null, { env: ENV });
  db.from = origFrom2;
  check('a bill VALIDATED while the check was reading is not written (code review)', b10.ok && b10.unsaved === true && !billRow('qx-10').price_check, [b10.unsaved, billRow('qx-10').price_check_status]);

  // one batch (rules saved → open bills re-checked): the receipts' keys are read once
  var cache = {}; var reads = 0; var origFrom = db.from;
  db.from = function (n) { if (n === 'wc_receipt_versions') { reads++; } return origFrom(n); };
  await BLS.runPriceCheck(db, 'in-1', { rules: RULES, crs: [], inboundCache: cache }, { env: ENV });
  var r1n = reads;
  await BLS.runPriceCheck(db, 'in-2', { rules: RULES, crs: [], inboundCache: cache }, { env: ENV });
  db.from = origFrom;
  check('re-checking many open bills reads the receipts’ reference keys once (cache), not once per bill', r1n >= 1 && reads - r1n === 1, [r1n, reads]);

  // ================================================================ Part 3 — ask the warehouse (the Warehouse check's own look-up)
  console.log('Part 3 — ask the warehouse for the load (fake warehouse)');
  var asked = [];
  var warehouse = [{ id: 640, reference_number: '70100640', nexpac_bill: null, supplier_id: 1, warehouse_id: 1, is_draf: 0, is_bonded_order: 0, receipt_date: '2026-11-30', log_count: 2, item_count: 0, supplier: { id: 1, name: 'Northwind Mills' }, warehouse: { id: 1, name: 'USA' }, info: { cgt_reference: null } }];
  async function fakeFetch(url, init) {
    var u = new URL(url); asked.push(u.searchParams.get('refs') || u.searchParams.get('ids'));
    if (!init || init.headers['X-Hub-Feed-Token'] !== ENV.NEXTRADE_FEED_TOKEN || init.redirect !== 'error') { return { ok: false, status: 401, json: async function () { return {}; } }; }
    var refs = (u.searchParams.get('refs') || '').split(',').filter(Boolean);
    var recs = warehouse.filter(function (r) { return refs.indexOf(String(r.reference_number).replace(/[^A-Z0-9]/gi, '').toUpperCase()) >= 0; });
    var logs = []; recs.forEach(function (r) { for (var i = 0; i < r.log_count; i++) { logs.push({ id: r.id * 10 + i, scan_in_inventory_id: r.id, weight: '100' }); } });
    return { ok: true, status: 200, json: async function () { return { ok: true, source: SRC, site: 'fix.nextrade-staging.com', generated_at: '2026-12-20T10:00:00Z', mode: 'refs', receipts: recs, logs: logs, items: [], lookups: {}, not_found_ids: [], truncated: false, truncated_ids: [], obsolete: { ok: true, complete: true, receipts: [] } }; } };
  }
  addBill(bill({ id: 'in-8', bill_number: 'HH-108', total_amount: 380, other_reference: '70100640' }), PLAIN_LINES);
  var c8a = await BLS.runPriceCheck(db, 'in-8', null, { env: ENV });
  check('before asking: load 70100640 is not in the Hub’s copy → "has not read load … yet"', c8a.check.flags.some(function (f) { return f.code === 'shipment_inbound_load_not_found' && f.missing === 'not_read_yet'; }), c8a.check.flags);
  var look = await IB.lookUpInboundLoads(db, ENV, 'u-validator', billRow('in-8'), fakeFetch);
  check('ask the warehouse: it is asked for the bill’s load number only, through the Warehouse check’s look-up (a run is recorded)', look.ok && asked.some(function (x) { return x && x.split(',').indexOf('70100640') >= 0; }) && tbl('wc_fetch_runs').length === 1 && tbl('wc_fetch_runs')[0].trigger === 'recheck', [look, asked, tbl('wc_fetch_runs')]);
  check('…what came back is kept in the Hub’s copy (a new receipt version) and the search is recorded (found 1)', tbl('wc_receipt_versions').some(function (v) { return v.receipt_id === '640' && v.state === 'present'; }) && tbl('wc_ref_searches').some(function (s) { return s.ref_norm === '70100640' && s.found === 1; }), tbl('wc_ref_searches'));
  var c8b = await BLS.runPriceCheck(db, 'in-8', null, { env: ENV });
  check('after asking: the load is found (not bonded, $380 = usual) → no issue', c8b.check.flags.length === 0 && c8b.check.inbound.load.receipt_id === '640' && c8b.check.inbound.load.bonded === false && c8b.check.inbound.load.rows === 2, c8b.check);
  addBill(bill({ id: 'in-9', bill_number: 'HH-109', other_reference: '70109999' }), BONDED_LINES);
  await IB.lookUpInboundLoads(db, ENV, 'u-validator', billRow('in-9'), fakeFetch);
  var c9 = await BLS.runPriceCheck(db, 'in-9', null, { env: ENV });
  check('asked and the warehouse has none → "had no receipt for load … when the Hub last asked"', c9.check.flags.some(function (f) { return f.code === 'shipment_inbound_load_not_found' && f.missing === 'warehouse_has_none'; }), c9.check.flags);
  var noRef = await IB.lookUpInboundLoads(db, ENV, 'u', bill({ id: 'x', other_reference: null }), fakeFetch);
  check('no load number on the bill → nothing is asked; says to type it in Warehouse ref', !noRef.ok && /Warehouse ref/.test(noRef.error) && noRef.asked.length === 0);
  var fr = await IB.findInboundReceipts(db, ENV, '70100640');
  check('"🔎 Check warehouse" (read only): the receipt is described — supplier, date received, not bonded, lines scanned in', fr.receipts.length === 1 && fr.receipts[0].supplier === 'Northwind Mills' && fr.receipts[0].received === '2026-11-30' && fr.receipts[0].bonded === false && fr.receipts[0].rows === 2 && fr.searched && fr.searched.found === 1, fr);
  var fr2 = await IB.findInboundReceipts(db, ENV, '70100001 - Yard B');
  check('"🔎 Check warehouse": a typed load with extra words still finds the receipt', fr2.receipts.length === 1 && fr2.receipts[0].receipt_id === '501', fr2);
  check('"🔎 Check warehouse": a short or unknown reference finds nothing (no error)', (await IB.findInboundReceipts(db, ENV, '70')).receipts.length === 0 && (await IB.findInboundReceipts(db, ENV, '99999999')).receipts.length === 0);

  // ================================================================ Part 4 — titles, the route, the screen (source)
  console.log('Part 4 — plain titles, the route, the screen');
  var codesAll = ['no_reference', 'load_not_found', 'not_received', 'load_several', 'bond_differs', 'amount_differs', 'billed_twice', 'no_vendor_bill', 'type_differs', 'check_unavailable'];
  check('every inbound issue has a plain title (no codes on screen)', codesAll.every(function (c) { var t = PIN.issuePlainTitle({ code: 'shipment_inbound_' + c }); return t && t !== 'An issue the Hub found' && !/shipment_/.test(t); }));
  check('plain titles say which kind: sale release vs no number; not read yet vs warehouse has none; more / less than usual', PIN.issuePlainTitle({ code: 'shipment_inbound_no_reference', rule_id: 'sale:1002777' }) === 'The bill names a sale release, not an inbound load' && PIN.issuePlainTitle({ code: 'shipment_inbound_load_not_found', missing: 'warehouse_has_none' }) === 'The warehouse has no receipt for this load' && PIN.issuePlainTitle({ code: 'shipment_inbound_amount_differs', expected: 600, actual: 650 }) === 'Billed more than the usual amount for this load');
  check('outbound titles unchanged', PIN.issuePlainTitle({ code: 'shipment_check_unavailable' }) === 'The Warehouse order check could not run' && PIN.issuePlainTitle({ code: 'shipment_duplicate_bill' }) === 'This release already has a bill like this (possible duplicate)');
  var route = fs.readFileSync(path.join(root, 'src/app/api/accounting/bills/route.js'), 'utf8');
  check('route: inbound_check is a write action (Bills: Manage) and asks the warehouse only when the person pressed the button (look_up)', /inbound_check: 1/.test(route) && /if \(action === 'inbound_check'\)/.test(route) && /if \(body\.look_up === true\)/.test(route) && /'bill_inbound_load_lookup'/.test(route));
  check('route: the check is saved only when the bill itself is in the check (trucking + inbound, or not marked yet for an inbound trucker) and not validated', /var icSaved = \(icStored === 'inbound' \|\| icStored === 'assumed'\) && icB\.data\.validation_status !== 'validated';/.test(route) && /readOnly: !icSaved/.test(route));
  check('route: asking the warehouse needs Warehouse check: Validate and happens once a minute per bill at most (code review)', /assertPermission\(db, userId, 'bills\.weight_check\.validate', req\)/.test(route) && /Date\.now\(\) - 60000/.test(route) && /less than a minute ago/.test(route));
  check('route: Check warehouse shows receipt details only to Bills: Manage or Warehouse check: View (code review)', /var mRecOk = await assertPermission\(db, userId, 'bills\.manage', req\);/.test(route) && /'bills\.weight_check\.view'/.test(route));
  check('route: validating an inbound trucking bill needs the check to have run (same as outbound)', /const inboundValidation = isInboundTruckingBill\(/.test(route) && /requireShipping: shipmentValidation \|\| inboundValidation/.test(route) && /if \(\(shipmentValidation \|\| inboundValidation\) && !vPC\?\.ok\)/.test(route));
  check('route: Check warehouse (match_reference) adds the warehouse receipts; orders and shipments as before', /findInboundReceipts\(db, process\.env, refQ\)/.test(route) && /warehouse_orders: \(mOrders\.data \|\| \[\]\),/.test(route) && /receipts: \(mRec && mRec\.receipts\) \|\| \[\]/.test(route));
  check('route: the import preview leaves the inbound-load rates out of the line-by-line check', /\(await loadPriceRules\(db\)\)\.filter\(function \(r\) \{ return !isInboundRateRule\(r\); \}\)/.test(route));
  var tab = fs.readFileSync(path.join(root, 'src/components/BillsTab.jsx'), 'utf8');
  var box = fs.readFileSync(path.join(root, 'src/components/InboundLoadBox.jsx'), 'utf8');
  check('screen: the validation panel shows the inbound load box for trucking + inbound (not NexPac: the same test as the server) and runs inbound_check with look_up; the load number is typed in the box', /<InboundLoadBox /.test(tab) && /validating\.btype === 'trucking' && validating\.dir === 'inbound' && !isNexpac\(validating\.bill\.vendor_name\)/.test(tab) && /import \{ isNexpac \} from '\.\.\/lib\/weight-check'/.test(tab) && /action: 'inbound_check', id: billId, warehouse_reference: reference \|\| undefined, look_up: lookUp === true/.test(tab) && /onReference=\{/.test(tab));
  check('screen: inbound issues stay out of the outbound “Shipping bills to review” list (code review)', /flag\.code\?\.startsWith\('shipment_'\) && !flag\.code\.startsWith\('shipment_inbound_'\)\)\)/.test(tab));
  check('screen: Check warehouse shows the warehouse receipt first for an inbound bill; an OUTBOUND bill never takes a receipt as its match (code review)', /var recHits = \(j\.receipts \|\| \[\]\)/.test(tab) && /hits = validating\.dir === 'inbound' \? recHits\.concat\(hits\) : validating\.dir === 'outbound' \? hits : hits\.concat\(recHits\);/.test(tab) && /found: hits\.length > 0/.test(tab));
  check('screen: the box is light with dark text set inline (no near-white text), says the four checks in plain words', /background: '#f8fafc'/.test(box) && !/color: '#(f[0-9a-f]{5}|ffffff)'/i.test(box.replace(/background: '#ffffff'/g, '')) && /Load found/.test(box) && /Bonded/.test(box) && /Billed twice/.test(box) && /INBOUND BONDED LOAD/.test(box));
  check('client never imports the server check (use-client trap)', !/inbound-bill-check/.test(tab) && !/inbound-bill-check/.test(box));

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error('CRASH', e && e.stack || e); process.exit(1); });

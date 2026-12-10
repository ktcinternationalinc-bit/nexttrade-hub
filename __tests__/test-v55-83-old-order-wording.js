// v55.83-AFX (provisional letter) — "No Warehouse order found" says what it means.
// Max, 10 Dec 2026, on bill 18550 / release 1002-796: "This order does exist in the system. And what do you mean when you say there's
// no warehouse order found for this release? What does that mean? Explain." → "Yes, reword it".
// Cause: the Hub checks its own copy of the Warehouse orders, and the Warehouse feed (HubFeedController.php shipping()) sends only orders
// created in the last 2 years, or shipped / loaded since 1 June 2026. 1002-796 was created 16 Jan 2024, so it is not in the copy.
// Part 1 runs the REAL bill check (compareShippingBill) and the REAL issue words. Part 2 are source checks of the help text.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 600))); }
var SB = require(path.join(root, 'src/lib/shipping-bill-check.js'));
var N = require(path.join(root, 'src/lib/price-issue-notes.js'));

console.log('AFX — old-order wording on shipping bills');
var bill = { id: 'b18550', bill_type: 'trucking', shipment_direction: 'outbound', release_number: '1002-796', total_amount: 1453.33, currency: 'USD', bill_number: '18550', vendor_name: 'AMB Logistic' };
function row(id, rel) { return { id: id, section: 'main', order_id: id, release_key: rel.replace(/-/g, ''), release_number: rel, status: 'closed', superseded: false, in_latest_feed: true, flags: [] }; }
function orderFlag(res) { return (res.flags || []).filter(function (f) { return f.code === 'shipment_order_required'; })[0]; }

console.log(' Part 1 — the real check');
var r1 = SB.compareShippingBill(bill, [], { warehouse: [row(1, '1002-931'), row(2, '1002-932')], estimates: [], previousBills: [] });
var f1 = orderFlag(r1);
check('1: release not in the Hub’s copy → one stopping issue that a written reason may clear', !!f1 && f1.blocking === true && f1.overridable === true && N.noteRule(f1) === 'override', f1);
check('2: same issue key as before (rule_id = the release key), so decisions already on a bill stay attached', !!f1 && f1.rule_id === '1002796' && N.issueKey(f1, 0) === 'shipment_order_required:1002796', f1 && f1.rule_id);
check('3: it says the order is not in what the Warehouse sends, and which orders it sends', !!f1 && f1.text.indexOf('1002-796 is not in the Warehouse orders the Hub receives.') === 0 && f1.text.indexOf('The Warehouse sends the Hub only orders created in the last 2 years, or shipped or loaded since 1 June 2026') > 0 && /Look it up on the Warehouse Orders screen; if it is right, validate with your reason\.$/.test(f1.text), f1 && f1.text);
check('4: marked missing = not_in_copy; title in plain words', !!f1 && f1.missing === 'not_in_copy' && N.issuePlainTitle(f1) === 'This order is not in the Hub’s copy of the Warehouse (usually an older order)', f1 && N.issuePlainTitle(f1));
var r2 = SB.compareShippingBill(bill, [], { warehouse: [row(1, '1002-796'), row(2, '1002-796')], estimates: [], previousBills: [] });
var f2 = orderFlag(r2);
check('5: two Warehouse orders with the release → it says so (not “too old”)', !!f2 && f2.missing === 'several' && f2.text.indexOf('The Warehouse has more than one order, or a conflicting order, for 1002-796.') === 0 && f2.text.indexOf('not in the Warehouse orders') < 0 && N.issuePlainTitle(f2) === 'More than one Warehouse order has this release', f2);
var r3 = SB.compareShippingBill(bill, [], { warehouse: [row(1, '1002-796')], estimates: [], previousBills: [] });
check('6: exactly one Warehouse order → no order issue, the order is linked', !orderFlag(r3) && r3.orders.length === 1 && r3.orders[0].order_id === 1, r3.flags);
var oldStored = { code: 'shipment_order_required', rule_id: '1002796', text: 'Verify the Warehouse order for 1002-796 before validating.', blocking: true, overridable: true };
check('7: a bill checked before this change (old stored words, e.g. 18550) still gets the plain title and keeps its key', N.issuePlainTitle(oldStored) === 'This order is not in the Hub’s copy of the Warehouse (usually an older order)' && N.issueKey(oldStored, 0) === 'shipment_order_required:1002796' && N.noteRule(oldStored) === 'override');
var noRel = SB.compareShippingBill(Object.assign({}, bill, { release_number: null }), [], { warehouse: [row(1, '1002-931')], estimates: [], previousBills: [] });
var f4 = orderFlag(noRel);
check('8: a bill with NO release is unchanged — it must name one first (not clearable by a note)', !!f4 && N.noteRule(f4) === 'fix' && /No Warehouse order was matched/.test(f4.text), f4);

console.log(' Part 2 — the help text under the issue (source checks)');
var I = fs.readFileSync(path.join(root, 'src/components/IssueDecisions.jsx'), 'utf8');
var Q = fs.readFileSync(path.join(root, 'src/components/PriceIssueNotes.jsx'), 'utf8');
var P = fs.readFileSync(path.join(root, 'src/lib/price-issue-notes.js'), 'utf8');
check('9: one place says which orders the Warehouse sends (and points at the feed code)', /export var WAREHOUSE_FEED_WINDOW = 'orders created in the last 2 years, or shipped or loaded since 1 June 2026';/.test(P) && /HubFeedController\.php shipping\(\)/.test(P));
check('10: Validate panel help uses it; the old “before the Hub copied the Warehouse” words are gone', /override: 'The Hub checks its own copy of the Warehouse orders, and the Warehouse sends it only ' \+ WAREHOUSE_FEED_WINDOW \+ '/.test(I) && I.indexOf('before the Hub copied the Warehouse') < 0);
check('11: wire “Validate now” notes use it too', /sends it only ' \+ WAREHOUSE_FEED_WINDOW \+ ', so an older order can be real and still missing here/.test(Q) && Q.indexOf('before the Hub copied the Warehouse') < 0);
check('12: What’s New explains it in plain words', /“No Warehouse order found” now says what it means/.test(fs.readFileSync(path.join(root, 'src/components/WhatsNewWidget.jsx'), 'utf8')));

console.log('\nAFX old-order wording: ' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);

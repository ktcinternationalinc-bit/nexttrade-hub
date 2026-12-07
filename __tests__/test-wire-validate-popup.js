// v55.83-AEG — Max, 7 Dec 2026: "validate now should let me do it in a pop up window and save that it was validated in the same session.
// all previously added and validated bills on this wire should automatically save and the validated new one should automatically update
// as validated after it is validated in pop up" + a validated bill shown greyed with no reason. RUN, not grep, for the rule.
// Run: node __tests__/test-wire-validate-popup.js
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var T = require(path.join(root, 'src/lib/wire-bill-tree.js'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra))); }
console.log('AEG — Validate now in a pop-up; the wire keeps its ticks and the bill turns validated');

function bill(id, vendor, validated, open) { return { id: id, vendor_name: vendor, open: open == null ? 100 : open, validation_status: validated ? 'validated' : 'unvalidated' }; }
var ed = { kind: 'vendor', bills: [bill('p1', 'Pack Co', true), bill('p2', 'Pack Co', false, 250.5), bill('a1', 'Alpha Trucking', false)], picks: { p1: '100.00' } };

var r = T.afterValidated(ed, ed.bills[1], 'outbound', 'trucking');
var nb = r.ed.bills.filter(function (b) { return b.id === 'p2'; })[0];
check('the bill turns validated in place, with the direction and type picked in the pop-up', nb.validation_status === 'validated' && nb.shipment_direction === 'outbound' && nb.bill_type === 'trucking');
check('the tick already on the wire is kept', r.ed.picks.p1 === '100.00');
check('the newly validated bill of the same vendor is ticked for what is still owed', r.ticked === true && r.ed.picks.p2 === '250.5', r.ed.picks);
check('the editor passed in is not changed', ed.bills[1].validation_status === 'unvalidated' && ed.picks.p2 === undefined);

var r2 = T.afterValidated(ed, ed.bills[2], 'outbound', 'trucking');
check('another vendor on a direct wire: validated but NOT ticked, with the reason', r2.ticked === false && r2.ed.picks.a1 === undefined && /already pays Pack Co/.test(r2.why || '') && r2.ed.bills[2].validation_status === 'validated', r2);
var r3 = T.afterValidated({ kind: 'affiliate', bills: ed.bills, picks: { p1: '100.00' } }, ed.bills[2], null, null);
check('a company wire (NextTrade) may hold several vendors → ticked', r3.ticked === true && r3.ed.picks.a1 === '100');
var r4 = T.afterValidated({ kind: 'vendor', bills: [bill('z', 'Pack Co', false, 0)], picks: {} }, bill('z', 'Pack Co', false, 0));
check('nothing left to pay → not ticked, said why', r4.ticked === false && /nothing is left/.test(r4.why || ''));
var r5 = T.afterValidated({ kind: 'vendor', bills: [bill('q', 'Pack Co', false)], picks: { q: '40' } }, bill('q', 'Pack Co', false));
check('a typed part amount already on the wire is never overwritten', r5.ed.picks.q === '40' && r5.ticked === false);
check('missing input is safe', T.afterValidated(null, null).ed === null);

var WP = fs.readFileSync(path.join(root, 'src/components/WirePackagesPanel.jsx'), 'utf8');
check('Validate now opens as a window over the page (portal to the page body)', WP.indexOf("import { createPortal } from 'react-dom'") > 0 && WP.indexOf('createPortal(popup, document.body)') > 0 && WP.indexOf('role="dialog" aria-modal="true"') > 0);
check('clicks inside the window never tick / untick the row behind it', WP.indexOf("var popup = <div onClick={function (e) { e.stopPropagation(); }}") > 0);
check('the picker updates in place, then refreshes from the server', WP.indexOf('setEd(function (e) { return afterValidated(e, b, d, t).ed; });') > 0 && WP.indexOf("loadBills(ed.kind, ed.payee, ed.id);\n") > 0 || WP.indexOf("loadBills(ed.kind, ed.payee, ed.id);\r\n") > 0);
check('a greyed validated bill says why (another vendor on a one-vendor wire)', WP.indexOf("'another vendor — this wire pays ' + pickedVendor + ' only'") > 0);

console.log('\n' + pass + ' passed, ' + failN + ' failed');
if (failN) { process.exit(1); }

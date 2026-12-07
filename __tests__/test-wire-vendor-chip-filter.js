// v55.83-AEF — Max, 7 Dec 2026 (New wire, "A vendor directly", NexPac chip picked, every vendor's bills still listed):
// "select the nexpac corp above and it should only show me the nexpac corp bills and not all bills.. also start with validated first
// then unvalidated". RUN, not grep: the pure helper, then the panel wiring. Synthetic names only.
// Run: node __tests__/test-wire-vendor-chip-filter.js
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var T = require(path.join(root, 'src/lib/wire-bill-tree.js'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra))); }
console.log('AEF — New wire: vendor chip narrows the bill list; validated first');

function bill(id, vendor, validated) { return { id: id, vendor_name: vendor, open: 100, validation_status: validated ? 'validated' : 'unvalidated' }; }
var bills = [bill('a1', 'Alpha Trucking', false), bill('p1', 'Pack Co', false), bill('a2', 'Alpha Trucking', true), bill('p2', 'Pack Co', true), bill('p3', 'Pack Co', false), bill('p4', 'Pack Co', true)];
function ids(list) { return list.map(function (b) { return b.id; }).join(','); }

var none = T.billsForChosenVendors(bills, [], {});
check('no chip picked → every bill listed', none.length === 6, ids(none));
check('no chip picked → validated first, then unvalidated, each in its old order', ids(none) === 'a2,p2,p4,a1,p1,p3', ids(none));

var pack = T.billsForChosenVendors(bills, ['Pack Co'], {});
check('Pack Co chip → only Pack Co bills', pack.every(function (b) { return b.vendor_name === 'Pack Co'; }) && pack.length === 4, ids(pack));
check('Pack Co chip → validated first (p2,p4) then unvalidated (p1,p3)', ids(pack) === 'p2,p4,p1,p3', ids(pack));

var ticked = T.billsForChosenVendors(bills, ['Pack Co'], { a2: '100.00' });
check('a bill already ticked on the wire stays in view even when another vendor is picked', ids(ticked) === 'a2,p2,p4,p1,p3', ids(ticked));

var two = T.billsForChosenVendors(bills, ['Pack Co', 'Alpha Trucking'], {});
check('two chips (company wires) → both vendors listed', two.length === 6, ids(two));
check('missing input is safe', T.billsForChosenVendors(null, null, null).length === 0);
check('the bill list itself is not changed', ids(bills) === 'a1,p1,a2,p2,p3,p4', ids(bills));

var panel = fs.readFileSync(path.join(root, 'src/components/WirePackagesPanel.jsx'), 'utf8');
check('the panel imports the helper', /import \{[^}]*billsForChosenVendors[^}]*\} from '\.\.\/lib\/wire-bill-tree'/.test(panel));
check('the bill list is built from the picked chips (not for a scoped wire)', /var shown = billsForChosenVendors\(ed\.bills \|\| \[\], scoped \? \[\] : ed\.fillVendors, ed\.picks\)/.test(panel));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
if (failN) { process.exit(1); }

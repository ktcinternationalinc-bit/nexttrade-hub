// v55.83-AFX (provisional letter) — Bills: a Search button that finds a bill in every tab, and Full screen.
// Max, 10 Dec 2026, with a screenshot of Bills → Find "36425": "the find is NOT working.. i should be able to click on a search
// button and it should work"; then "i need to be able to maximize screen as well".
// Cause found: the search already filtered the bills list, but only inside the current tab, and the "Shipping bills to review" box
// (47 bills, open by default) sat between the box and the list and did NOT follow the search, so the match was pushed off the screen
// and nothing seemed to happen.
// Part 1 runs the REAL search helper. Part 2 are source checks of the screen (they do not prove behaviour in a browser).
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 500))); }
var G = require(path.join(root, 'src/lib/bill-groups.js'));
var s = fs.readFileSync(path.join(root, 'src/components/BillsTab.jsx'), 'utf8');

console.log('AFX — Bills search button (every tab) + full screen');
console.log(' Part 1 — the real search helper');
(function () {
  var bills = [
    { id: 'a', vendor_name: 'AMB Logistic', bill_number: '36425', total_amount: 1500, open: 1500, paid: 0, record_status: 'active', validation_status: 'pending' },
    { id: 'b', vendor_name: 'AMB Logistic', bill_number: '36413', total_amount: 2450, open: 2450, paid: 0, record_status: 'active' },
    { id: 'c', vendor_name: 'Dray Co', bill_number: 'D-36425-X', total_amount: 90, open: 0, paid: 90, record_status: 'active' },
    { id: 'd', vendor_name: 'Old Co', bill_number: '36425', total_amount: 10, open: 10, paid: 0, record_status: 'void' }];
  var hit = G.searchBills(bills, '36425', {}).map(function (b) { return b.id; }).sort().join();
  check('1: "36425" finds the open bill, a PAID bill with it in its number and a VOID one (the screen no longer limits a search to one tab)', hit === 'a,c,d', hit);
  check('2: "36425" does not match 36413', G.searchBills(bills, '36425', {}).every(function (b) { return b.id !== 'b'; }));
  check('3: spaces around the number do not matter', G.searchBills(bills, '  36425 ', {}).length === 3);
})();

console.log(' Part 2 — the screen (source checks)');
check('4: a Search button sits next to the box and runs the search', /<button type="button" className=\{tableStyles\.primary\} onClick=\{runBillSearch\} data-testid="bill-search-button">Search<\/button>/.test(s));
check('5: Enter in the box runs the same search', /onKeyDown=\{function \(e\) \{ if \(e\.key === 'Enter'\) \{ e\.preventDefault\(\); runBillSearch\(\); \} \}\}/.test(s));
check('6: Search jumps down to the results (anchor above the bills table)', /function runBillSearch\(\) \{[^\n]*getElementById\('nt-bills-results'\)[^\n]*scrollIntoView/.test(s) && /<div id="nt-bills-results"/.test(s) && s.indexOf('<div id="nt-bills-results"') < s.indexOf('<BillsTableViewport full={fullList}'));
check('7: while searching, the tab (Open / Paid / Disputed / Void) does not hide a match', /var shown = bills\.filter\(function \(b\) \{\r?\n    if \(String\(billQ \|\| ''\)\.trim\(\) !== ''\) \{ return true; \}/.test(s));
check('8: "Shipping bills to review" shows only the bills that match the search (it no longer pushes the answer off the screen)', /var reviewHits = null; if \(String\(billQ \|\| ''\)\.trim\(\) !== ''\) \{ reviewHits = \{\}; searchBills\(bills, billQ, catLabelOf\)/.test(s) && /const shippingReviewBills = canView \? bills\.filter\(bill => \(!reviewHits \|\| reviewHits\[bill\.id\] === true\) && /.test(s));
check('9: right above the list it says what was found or that nothing matched in any tab', /data-testid="bill-search-result"/.test(s) && /shown\.length \+ \(shown\.length === 1 \? ' bill' : ' bills'\) \+ ' found for “'/.test(s) && /'No bill matches “'/.test(s) && /looking in every tab/.test(s) && /in any tab\./.test(s) && /Check the number' \+ \(filtersOn \? ', or press Reset filters/.test(s));
check('10: ⛶ Full screen button next to Refresh; the Bills screen then fills the window', /\{maxed \? '✕ Exit full screen' : '⛶ Full screen'\}<\/button><button type="button" onClick=\{load\}/.test(s) && /return <div data-maximized=\{maxed \? 'true' : 'false'\} style=\{maxed \? \{ position: 'fixed', inset: 0, zIndex: 300, overflow: 'auto', background: '#ffffff', padding: 12 \} : undefined\}><section className=\{'nt-paper ' \+ tableStyles\.screen\} aria-label="Bills">/.test(s) && /  <\/section><\/div>;\r?\n\}/.test(s));
check('11: Esc leaves full screen; the key listener is removed afterwards', /if \(e\.key === 'Escape'\) \{ setMaxed\(false\); \}/.test(s) && /removeEventListener\('keydown', onKeyMax\)/.test(s));
var iComp = s.indexOf('export default function BillsTab(props) {'); var iMax = s.indexOf('var [maxed, setMaxed] = useState(false);');
var between = s.substring(iComp, iMax);
check('12: the new screen state is declared before any early return (React hook order stays fixed)', iComp > 0 && iMax > iComp && !/\n  (if [^\n]*return|return )/.test(between));
check('13: the earlier pins still hold (review box only on the plain list; search bar hidden on Warehouse check)', /\{canView && panel !== 'weightcheck' && shippingReviewBills\.length > 0 && <div data-testid="shipping-review"/.test(s) && /\{panel !== 'weightcheck' && <>\r?\n    <div className=\{tableStyles\.searchBar\}>/.test(s) && /const shippingReviewBills = canView \? bills\.filter\(/.test(s));
check('15: sorting by Validation (heading or Sort by) splits the list into Unvalidated / Validated sections, also from the vendor grouping', /function statusSortView\(k\) \{ if \(\(k === 'validation' \|\| k === 'payment'\) && listView !== 'all' && listView !== k\) \{ setListView\(k\); \} \}/.test(s) && /function sortOn\(k\) \{ statusSortView\(k\);/.test(s) && /onChange=\{function \(e\) \{ statusSortView\(e\.target\.value\); setSortBy\(e\.target\.value\); \}\}/.test(s) && /\{th\(\[\['Status', 'payment'\], \['Validation', 'validation'\]\]\)\}/.test(s) && /onClick=\{function \(\) \{ sortOn\(x\[1\]\); \}\}/.test(s));
(function () { var g = G.groupBillsByStatus([{ id: 1, record_status: 'active', validation_status: 'validated' }, { id: 2, record_status: 'active', validation_status: 'pending' }, { id: 3, record_status: 'active', validation_status: null }], 'validation', false);
  var lab = g.filter(function (x) { return x.bills.length; }).map(function (x) { return x.label + ':' + x.bills.length; }).join();
  check('16: the real grouping puts not-validated bills (pending or blank) under Unvalidated, first', lab === 'Unvalidated:2,Validated:1', lab);
  var gd = G.groupBillsByStatus([{ id: 1, record_status: 'active', validation_status: 'validated' }, { id: 2, record_status: 'active', validation_status: 'pending' }], 'validation', true).filter(function (x) { return x.bills.length; }).map(function (x) { return x.label; }).join();
  check('17: sorting the other way puts Validated first', gd.indexOf('Validated') === 0, gd); })();
check('18: What’s New explains the validation sort', /Bills → sort by validation: click the Validation column heading/.test(fs.readFileSync(path.join(root, 'src/components/WhatsNewWidget.jsx'), 'utf8')));
var WN = fs.readFileSync(path.join(root, 'src/components/WhatsNewWidget.jsx'), 'utf8');
check('14: What’s New explains Search and Full screen in plain words', /Bills → 🔍 Search \(Max 10 Dec: “the find is NOT working”\)/.test(WN) && /Bills → ⛶ Full screen/.test(WN));

console.log('\nAFX Bills search + full screen: ' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);

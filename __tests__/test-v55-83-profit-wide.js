// Profitability wide view (Max, 8 Dec 2026: "need to be able to pull the screen out to see the entire page").
// 1) the REAL wide-view helpers (default on, remembered, blocked storage safe, only Profitability screens)
// 2) page.jsx lifts the 1280 px cap only through pageIsWide; 3) ProfitabilityTab: the Wide view button, one line per figure,
// the wide text columns wrap, Cost from on one line with every bill kept in the fold-out, entry box on one line.
var fs = require('fs'); var path = require('path');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var W = require(path.join(root, 'src/lib/wide-view.js'));
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ FAIL: ' + name + (info !== undefined ? '  ' + JSON.stringify(info) : '')); } }
function mem() { var m = {}; return { getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; }, setItem: function (k, v) { m[k] = String(v); }, _m: m }; }
var blocked = { getItem: function () { throw new Error('blocked'); }, setItem: function () { throw new Error('blocked'); } };

console.log('wide-view helpers');
var s1 = mem();
check('nothing remembered → Wide view ON (the default)', W.readWideView(s1) === true);
W.writeWideView(false, s1); check('switched off → remembered off', W.readWideView(s1) === false && s1._m[W.WIDE_VIEW_KEY] === '0');
W.writeWideView(true, s1); check('switched on again → remembered on', W.readWideView(s1) === true && s1._m[W.WIDE_VIEW_KEY] === '1');
check('storage blocked → ON, no crash', W.readWideView(blocked) === true);
var threw = false; try { W.writeWideView(false, blocked); } catch (e) { threw = true; } check('storage blocked → saving does not crash', !threw);
check('Profitability + on → wide', W.pageIsWide('accounting', 'profitability', true) === true);
check('Profitability try-out + on → wide', W.pageIsWide('accounting', 'profitability_merged', true) === true);
check('Profitability + off → normal page', W.pageIsWide('accounting', 'profitability', false) === false);
check('another Accounting screen (Bills) → normal page', W.pageIsWide('accounting', 'bills', true) === false);
check('another menu tab → normal page', W.pageIsWide('dashboard', 'profitability', true) === false);

console.log('page.jsx');
var page = fs.readFileSync(path.join(root, 'src/app/page.jsx'), 'utf8');
check('imports the helpers', page.indexOf("import { readWideView, pageIsWide, WIDE_VIEW_EVENT } from '../lib/wide-view';") >= 0);
check('listens for the Wide view button', page.indexOf('window.addEventListener(WIDE_VIEW_EVENT, heard)') >= 0 && page.indexOf('window.removeEventListener(WIDE_VIEW_EVENT, heard)') >= 0);
check('main drops max-w-7xl only through pageIsWide', page.indexOf("pageIsWide(tab, acctSub, wideView) ? 'flex-1 p-4 w-full max-w-none' : 'flex-1 p-4 max-w-7xl mx-auto lg:ml-0'") >= 0);
check('the warehouse screens keep their own full width', page.indexOf("tab === 'ntwarehouse' || tab === 'ntwarehouse-staging' ? 'flex-1 p-2 w-full max-w-none'") >= 0);

console.log('ProfitabilityTab.jsx');
var pt = fs.readFileSync(path.join(root, 'src/components/ProfitabilityTab.jsx'), 'utf8');
check('imports readWideView / writeWideView', pt.indexOf("import { readWideView, writeWideView } from '../lib/wide-view';") >= 0);
var btns = pt.split("{wideOn ? '↔ Wide view: on' : '↔ Wide view: off'}").length - 1;
check('Wide view button beside BOTH Full screen buttons (period + table)', btns === 2 && (pt.split("{full ? '✕ Exit full screen' : '⤢ Full screen'}").length - 1) === 2, btns);
check('the button saves the choice (writeWideView)', pt.indexOf('function toggleWide() { var on = !wideOn; setWideOn(on); writeWideView(on); }') >= 0);
check('Full screen stays edge to edge (fixed, inset 0)', (pt.split("position: 'fixed', inset: 0, zIndex: 200").length - 1) >= 2);
check('one-line rule in the screen CSS', pt.indexOf('.pl-cells td,.pl-cells th{white-space:nowrap}.pl-cells td.pl-wrap,.pl-cells th.pl-wrap{white-space:normal}') >= 0);
check('report table and per-invoice table both use it', pt.indexOf('<table className="w-full text-[11px] pl-cells" style={{ minWidth: 1500 }}>') >= 0 && pt.indexOf('<table className="w-full text-[10px] pl-cells" style={{ minWidth: 1500 }}>') >= 0);
check('description wraps in a wide column', pt.indexOf('<td className="px-1.5 py-1 pl-wrap" style={{ minWidth: 240, maxWidth: 380 }}>{c.description}</td>') >= 0);
check('Needs attention wraps in a wide column', pt.indexOf("pl-wrap\" style={{ color: '#92400e', minWidth: 260 }}") >= 0);
check('the drill-down panel row wraps (not one endless line)', pt.indexOf('className="px-2 py-2 pl-wrap" style={{ background: \'#f1f5f9\' }}') >= 0);
check('sticky name column kept, its text wraps', pt.indexOf("position: 'sticky', left: 0, zIndex: 1, background: 'inherit', minWidth: 220, maxWidth: 300, whiteSpace: 'normal'") >= 0);
check('visible scroll bars kept (TC)', pt.indexOf('.pl-scroll::-webkit-scrollbar{width:14px;height:14px}') >= 0);
check('invoice # on one line, date + view invoice on the next', pt.indexOf('{c.invoice}<div style={{ color: SUB }}>{c.invoice_date}{showProfit && c.invoice_id && <button') >= 0 && pt.indexOf('className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold" title={\'See invoice \'') >= 0);
check('trucking / freight entry box on one line', pt.indexOf('className="mt-0.5 flex gap-1 items-center justify-end flex-nowrap"') >= 0 && pt.indexOf('className="mt-0.5 flex gap-1 items-center justify-end flex-wrap"') < 0);
check('Cost from: the old 2nd line of bill numbers is gone', pt.indexOf(".slice(0, 3).map(function (s) { return s.bill_number || '?'; }).join(', ')") < 0);
check('Cost from: one button with the count and the first bill', pt.indexOf("nums.length + (nums.length === 1 ? ' bill' : ' bills') + ' (' + nums[0]") >= 0);
check('Cost from: the fold-out lists EVERY source (vendor, bill, date, lb, cost)', pt.indexOf("{srcs.map(function (s, si) { return <div key={si}>{(s.vendor ? s.vendor + ' ' : '') + (s.bill_number || '?') + ' · ' + (s.bill_date || '') + ' · ' + fmt0(s.pounds) + ' lb · $'") >= 0);
check('Cost from: the hover with every bill is kept', pt.indexOf("title={(c.cost_sources || []).map(function (s) { return (s.vendor || '') + ' ' + (s.bill_number || '')") >= 0);
check('Cost from: clicking it does not open / close the row', pt.indexOf('onClick={function (e) { e.stopPropagation(); var o = Object.assign({}, costOpen);') >= 0);
// every column of the per-invoice table is still there (maximize, never minimize)
['Invoice', 'Customer', 'Release', 'Original description', 'Original qty', 'Pounds', 'Goods revenue', '$ / lb', 'Transport charged', 'Goods cost', 'Cost from', 'Commission', 'Inbound', 'Bonded / brokerage', 'Goods profit', 'Trucking (our cost)', 'Freight / shipping (our cost)', 'Transport profit', 'Total profit', 'Needs attention'].forEach(function (h) {
  check('column kept: ' + h, pt.indexOf("'" + h + "'") >= 0);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) { process.exit(1); }

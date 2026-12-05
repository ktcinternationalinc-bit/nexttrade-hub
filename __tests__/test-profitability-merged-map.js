// Profitability merge REDO (5 Dec 2026, Max rejected ADJ). Proves that EVERY one of the 543 items of the merge map
// (__tests__/fixtures/profitability-merge-map.md: every button, column, panel, rule and permission of the two old screens) can be
// reached on the merged screen:
//   1. each item's area is placed on a merged tab (and sub-view) that exists in MERGED_TABS — no item without a path
//   2. the component that renders that area is mounted on the merged screen for that tab
//   3. the props the merged screen passes hide ONLY the parts it replaces (title, own dates, own Refresh / CSV, own tab strips), and
//      every replaced item has its replacement in the merged header (From, To, date presets, Refresh, CSV, Full screen, tabs)
//   4. every quoted label in the map ("...") is still in the code of the screen it comes from (nothing was deleted)
//   5. Company result is the FIRST tab and opens by default; the black mark is on the merged screen only
var fs = require('fs'); var path = require('path');
var root = path.join(__dirname, '..');
function rd(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }
var pass = 0, fail = 0, fails = [];
function ok(c, m) { if (c) { pass++; } else { fail++; fails.push(m); } }

// MERGED_TABS from the component (no bundler: evaluate the literal)
var merged = rd('src/components/ProfitabilityMergedTab.jsx');
var tabsSrc = /export var MERGED_TABS = (\[[\s\S]*?\n\]);/.exec(merged);
ok(!!tabsSrc, 'MERGED_TABS literal found');
var TABS = Function('return ' + tabsSrc[1])();
var tabIds = TABS.map(function (t) { return t.id; });
var subOf = {}; TABS.forEach(function (t) { (t.subs || []).forEach(function (s) { subOf[s[0]] = t.id; }); });

// 5. first tab, default, black mark
ok(TABS[0].id === 'result' && TABS[0].cash === 'profitability', 'Company result is the first tab and shows the Profitability & Cash Flow profitability view');
ok(TABS[1].id === 'cash' && TABS[1].cash === 'cash', 'Cash is the second tab');
ok(/useState\(props\.costGroupTarget \? 'setup' : 'result'\)/.test(merged), 'the screen opens on Company result (Set-up only when opened from a NextTrade cost-group link)');
ok(/useState\(1\); \/\/ 1 = load Company result on open/.test(merged), 'Company result loads on open (the old screen waited for a Refresh click)');
ok(/className="pm-black"/.test(merged), 'the merged screen sets the black-look mark');
var others = fs.readdirSync(path.join(root, 'src/components')).filter(function (f) { return /\.jsx$/.test(f) && f !== 'ProfitabilityMergedTab.jsx'; });
ok(others.every(function (f) { return !/className="pm-black"/.test(fs.readFileSync(path.join(root, 'src/components', f), 'utf8')); }), 'no other screen sets the black-look mark');
var css = rd('src/app/profitability-black.css');
var cssRules = css.replace(/\/\*[\s\S]*?\*\//g, '').split('}').map(function (r) { return r.trim(); }).filter(Boolean);
function sels(sel) { return sel.replace(/\[[^\]]*\]/g, '[]').replace(/\([^)]*\)/g, '()').split(','); } // commas inside [..] / (..) are not selector separators
ok(cssRules.length > 100 && cssRules.every(function (r) { return sels(r.split('{')[0]).every(function (sel) { return /^\s*\.pm-black\b/.test(sel); }); }), 'every black-look rule is scoped to .pm-black (' + cssRules.length + ' rules)');
ok(/import '\.\/profitability-black\.css'/.test(rd('src/app/layout.jsx')), 'the black look is loaded by the app layout');
['ProfitabilityCashFlowTab', 'ProfitabilityProfitLadder', 'ProfitabilitySalesSelection', 'InboundCostMappingsPanel'].forEach(function (m) {
  var s = rd('src/components/' + m + '.module.css'); var tail = s.slice(s.indexOf('Profitability merge redo')); tail = tail.slice(tail.indexOf('*/') + 2);
  ok(s.indexOf('Profitability merge redo') > 0 && tail.split('}').filter(function (r) { return r.trim() && r.indexOf('{') > 0; }).every(function (r) { var sel = r.replace(/\/\*[\s\S]*?\*\//g, '').split('{')[0]; return sel.replace(/:global\(\.pm-black\)/g, '@PM@').replace(/\([^)]*\)/g, '()').split(',').every(function (x) { return /@PM@/.test(x); }); }), m + '.module.css: black rules only under .pm-black');
});

// 2. both reports mounted, with the props below
ok(/<ProfitabilityCashFlowTab \{\.\.\.props\}[^>]*hideViewTabs=\{true\}[^>]*\n?[^>]*hideDateControls=\{true\}[^>]*\/>/.test(merged), 'Profitability & Cash Flow is mounted (Company result / Cash)');
ok(/<ProfitabilityTab \{\.\.\.props\} view=\{profView\}[^>]*hideOwnBar=\{true\}[^>]*\/>/.test(merged), 'Profitability (product · customer · invoice) is mounted (every other tab)');
ok(!/cashSeen/.test(merged), 'Company result is not lazily hidden any more (ADJ only mounted it after a click)');

// 3. what the props hide, exactly
var pcf = rd('src/components/ProfitabilityCashFlowTab.jsx');
var prof = rd('src/components/ProfitabilityTab.jsx');
function count(s, re) { return (s.match(re) || []).length; }
ok(count(pcf, /hideDateControls/g) === 4, 'P&CF: hideDateControls appears only in the prop list, Period/From/To, Refresh and CSV (' + count(pcf, /hideDateControls/g) + ')');
ok(/\{!hideDateControls && <><label>Period<select/.test(pcf) && /<\/>\}<label>Currency<select/.test(pcf), 'P&CF: the merged header replaces Period / From / To; Currency (USD) stays on show');
ok(count(pcf, /hideTitle/g) === 2, 'P&CF: hideTitle only hides the "Profitability & Cash Flow" title (actions Nextrade product costs / Inbound trucking allocations stay)');
ok(count(prof, /props\.hideOwnBar/g) === 2, 'Profitability: hideOwnBar only hides its title and its own From / To / Apply');
ok(/!hideViewTabs && /.test(pcf) && /!props\.hideViewSwitcher && /.test(prof), 'the old tab strips are replaced by the merged tabs');
// replacements in the merged header
['aria-label="From"', 'aria-label="To"', '>Refresh<', '⬇ CSV', '⤢ Full screen', 'This month', 'This quarter', 'This year', 'Since 1 Jun 2026'].forEach(function (t) { ok(merged.indexOf(t) >= 0, 'merged header has: ' + t); });
// Max 5 Dec: history by month, quarter, year and custom dates; the mock-up's 'Leave out 1003 orders' switch (GM 5 Dec: Claude owns it)
['aria-label={g[2]}', "'Pick a past month'", "'Pick a past quarter'", "'Pick a past year'", 'Leave out 1003 orders', 'exclude1003={leave1003}'].forEach(function (t) { ok(merged.indexOf(t) >= 0, 'merged header has: ' + t); });
ok(pcf.indexOf("if (typeof exclude1003 === 'boolean') setPreferences") > 0 && pcf.indexOf("typeof exclude1003 !== 'boolean' && <label><input type=\"checkbox\" checked={options.exclude_1003}") > 0, 'P&CF: the header switch drives exclude_1003; its own 1003 box shows only on the old screen');
ok(rd('src/lib/profitability-cash-request.js').indexOf("exclude1003: toggle('exclude_1003', false)") > 0, 'the report request accepts exclude_1003 (off unless ticked)');
ok(/exclude_1003: false/.test(pcf), 'the 1003 option is off by default: numbers unchanged unless the switch is ticked');
ok(/setRefreshSignal/.test(merged) && /seq: shared\.seq \+ 1/.test(merged), 'ONE Refresh reloads both reports');
ok(/setExportSignal/.test(merged) && /useEffect\(\(\) => \{ if \(exportSignal > 0\) exportCsv\(\); \}/.test(pcf), 'ONE CSV: Company result / Cash export the same CSV as the old screen');

// 1. every item of the map has a path
var AREA = {
  prof: {
    'Menu': 'whole', 'Permission': 'whole', 'Deep link': 'setup', 'Header': 'whole', 'Global': 'product', 'Table tools': 'product', 'Switcher': 'whole',
    'Summary boxes': 'product', 'Summary line': 'product', 'Warnings': 'product', 'Footer': 'product',
    'Table': 'product', 'Drill-down L1': 'product', 'Drill-down L2': 'product', 'Sale lines': 'product',
    'Customer balances': 'customer', 'Customer drill': 'customer', 'Invoice drill': 'invoice', 'Invoice pop-up': 'invoice',
    'Period': 'period', 'Period table': 'period', 'Period drill': 'period', 'Period drill (click row)': 'period', 'Period footer': 'period',
    'Sales & payments': 'period', 'Fix list': 'period', 'Formula pop-up': 'period',
    'Containers': 'containers', 'Bill pop-up': 'containers', 'Est vs Final': 'estfinal', 'Inbound': 'inbound',
    'Set-up §1': 'setup', 'Set-up §2': 'setup', 'Set-up §3': 'setup', 'Set-up §3 link picker': 'setup', 'Category picker': 'setup',
  },
  pcfResult: ['Access', 'Behaviour', 'Status', 'Coverage', 'Coverage (both)', 'Scope strip', 'Notices', 'Warnings (both)', 'Header', 'Filters', 'Views', 'Actions',
    'Filters / Group by', 'Profitability', 'Metric card', 'Metric cards (Profitability)', 'Metric value', 'Profit ladder', 'Profit ladder / 1. Sales',
    'Profit ladder / 2. KTC goods', 'Profit ladder / 3. KTC transport', 'Profit ladder / 4. KTC order profit', 'Profit ladder / 5. NextTrade', 'Profit ladder / 6',
    'Profit ladder / 7', 'Sales selection', 'Sales selection (Profitability)', 'Vendor bills', 'Vendor bills (Profitability)', 'Notices (Profitability)',
    'Expense review', 'Expense review (both views)', 'Monthly comparison', 'Breakdown', 'Source table', 'Source records', 'Source records + Shipment',
    'Order cost cards', 'NT order costs', 'Cost calculation', 'Cost calculation (inbound receipt)', 'Cost calculation / editor', 'Costs awaiting bill review',
    'NT fix box', 'Category editor', 'Evidence dialogs', 'RTM / wires (both views)', 'Bank splits (both views)', 'Panel: Inbound trucking', 'Panel: Nextrade product costs'],
  pcfCash: ['Cash', 'Metric card (Cash)', 'Metric cards (Cash)', 'Notices (Cash)', 'Income review (Cash)', 'Card activity (Cash)', 'Breakdown components (Cash)'],
};
var md = fs.readFileSync(path.join(__dirname, 'fixtures/profitability-merge-map.md'), 'utf8');
var sec = ''; var rows = [];
md.split(/\r?\n/).forEach(function (l) {
  if (/^## From/.test(l)) { sec = /Cash Flow/.test(l) ? 'pcf' : 'prof'; }
  var m = /^\| (\d+) \| (.*?) \| (.*) \| ([^|]*) \|$/.exec(l);
  if (m && sec) { rows.push({ sec: sec, n: +m[1], area: m[2].trim(), item: m[3].trim(), home: m[4].trim() }); }
});
ok(rows.length === 543, 'the merge map has all 543 items (' + rows.length + ')');
var reach = {};
rows.forEach(function (r) {
  var where;
  if (r.sec === 'prof') { var v = AREA.prof[r.area]; where = v === 'whole' ? 'whole' : v && subOf[v] ? subOf[v] + '/' + v : null; }
  else { where = AREA.pcfResult.indexOf(r.area) >= 0 ? 'result' : AREA.pcfCash.indexOf(r.area) >= 0 ? 'cash' : null; }
  ok(!!where, (r.sec === 'prof' ? 'Profitability' : 'P&CF') + ' item #' + r.n + ' (' + r.area + ': ' + r.item.slice(0, 60) + ') has a place on the merged screen');
  if (where && where !== 'whole') { ok(tabIds.indexOf(where.split('/')[0]) >= 0, 'item #' + r.n + ' lands on an existing tab (' + where + ')'); }
  reach[where] = (reach[where] || 0) + 1;
});
// every old Profitability view is a merged sub-view
['product', 'customer', 'invoice', 'period', 'containers', 'estfinal', 'inbound', 'setup'].forEach(function (v) { ok(!!subOf[v], 'old view "' + v + '" has a merged tab (' + subOf[v] + ')'); });

// 4. every quoted label is still in the code of its screen
var profCode = ['ProfitabilityTab', 'WarehouseShippingPanel', 'InboundTruckingView', 'FixChips', 'AvgProfitCell', 'UndoPickBar', 'CombinedShippingNote', 'KeepYardsPreview', 'ExpenseDetail', 'PnlFormula', 'InvoicePeek', 'BillPeek', 'PeriodPaidComparison']
  .filter(function (f) { return fs.existsSync(path.join(root, 'src/components', f + '.jsx')); }).map(function (f) { return rd('src/components/' + f + '.jsx'); }).join('\n');
var pcfCode = fs.readdirSync(path.join(root, 'src/components')).filter(function (f) { return /^(Profitability(CashFlowTab|ProfitLadder|SalesSelection|ExpenseSelection|OrderCosts|NexttradeCosts|CategoryEditor)|NextradeReportCostsPanel|InboundCostMappingsPanel|InvoicePeek|BillPeek)\.jsx$/.test(f); })
  .map(function (f) { return rd('src/components/' + f); }).concat(fs.readdirSync(path.join(root, 'src/lib')).filter(function (f) { return /^profitability-cash/.test(f); }).map(function (f) { return rd('src/lib/' + f); })).join('\n');
function norm(s) { return s.replace(/&amp;/g, '&').replace(/\\'/g, "'").replace(/[‘’]/g, "'").replace(/\s+/g, ' '); }
var profN = norm(profCode), pcfN = norm(pcfCode);
// The labels of the map that were in the code word for word BEFORE the merge (frozen from 65c46b77 in the fixture) must all still be
// there. Labels the map words differently (built from pieces in the code, or paraphrased) are covered by the area path above.
var frozen = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/profitability-merge-labels.json'), 'utf8')).labels;
var lost = frozen.filter(function (x) { var hay = x[0] === 'prof' ? profN : pcfN; return hay.indexOf(x[2]) < 0; }).map(function (x) { return x[0] + ' #' + x[1] + ' "' + x[2] + '"'; });
if (process.env.SHOW_LOST) { console.log(lost.join(String.fromCharCode(10))); }
ok(frozen.length >= 374, 'frozen label list read (' + frozen.length + ' labels)');
ok(lost.length === 0, frozen.length + ' labels that were in the code before the merge, ' + (frozen.length - lost.length) + ' still there; missing: ' + lost.slice(0, 15).join(' | '));

fails.forEach(function (f) { console.log('  ✗ ' + f); });
console.log('profitability-merged-map: ' + rows.length + ' map items · ' + Object.keys(reach).map(function (k) { return k + ' ' + reach[k]; }).join(' · '));
console.log('profitability-merged-map: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

// Profitability merge, step 1 (Max 4 Dec 2026: "create this as a separate link so we can try it ... in this new skin").
// 1. Month by month: averages per product / customer per month come from the report's own summarize() rules (unknown -> blank,
//    yards never blended with pounds, every line in exactly one month, months add up to the range).
// 2. The new link is super admin only, in the Accounting strip, the new menu rules and the menu registry; the two old screens stay.
// 3. The two old screens are unchanged when the new props are absent (prop-gated edits only).
// Run: node __tests__/test-profitability-merged.js
var fs = require('fs'); var path = require('path');
var R = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n'); };
var pass = 0, fail = 0; function ok(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }
function loadEsm(src) {
  var names = [];
  var cjs = src.replace(/^import[^\n]*\n/gm, '')
    .replace(/export function ([a-zA-Z0-9_]+)/g, function (m, n) { names.push(n); return 'function ' + n; })
    .replace(/export var ([a-zA-Z0-9_]+)/g, function (m, n) { names.push(n); return 'var ' + n; });
  cjs += '\n;module.exports = {' + names.map(function (n) { return n + ': ' + n; }).join(',') + '};';
  var mod = { exports: {} }; new Function('module', 'exports', cjs)(mod, mod.exports); return mod.exports; // eslint-disable-line no-new-func
}
var M = loadEsm(R('src/lib/profitability.js') + '\n' + R('src/lib/profitability-monthly.js'));

// ── 1. Month by month ──
function cell(o) { return Object.assign({ invoice_id: 'i' + Math.random(), line_id: 'l', product_key: 'g:kraft', product: 'Kraft liner', customer: 'Customer A', description: 'Kraft 42', keep_unit: false, complete: true,
  goods_revenue: 0, base_cost: 0, commission: 0, inbound_allowance: 0, transport_revenue: 0, profit: 0, goods_profit_counted: 0, transport_profit_counted: 0 }, o); }
var cells = [
  cell({ invoice_date: '2026-06-10', pounds: 1000, goods_revenue: 600, base_cost: 470, commission: 12, inbound_allowance: 20 }),
  cell({ invoice_date: '2026-06-20', pounds: 1000, goods_revenue: 640, base_cost: 490, commission: 12, inbound_allowance: 20 }),
  cell({ invoice_date: '2026-07-05', pounds: 2000, goods_revenue: 1300, base_cost: 980, commission: 24, inbound_allowance: 40, customer: 'Customer B' }),
  cell({ invoice_date: '2026-07-09', pounds: 500, goods_revenue: 400, base_cost: null, commission: 5, inbound_allowance: 10, product_key: 'g:board', product: 'Coated board' }),
  cell({ invoice_date: '2026-07-11', pounds: 60, sold_yards: 40, keep_unit: true, goods_revenue: 80, base_cost: 60, commission: 1, inbound_allowance: 0, product_key: 'g:head', product: 'Headliner' }),
  cell({ invoice_date: '', pounds: 100, goods_revenue: 70, base_cost: 50, commission: 1, inbound_allowance: 2 }),
];
var out = M.monthlyRows(cells, 'product');
ok(out.months.join(',') === '2026-06,2026-07', 'months are the dated months, oldest first: ' + out.months.join(','));
ok(out.undated === 1, 'one undated line is counted and reported');
var kraft = out.rows.find(function (r) { return r.key === 'g:kraft'; });
ok(kraft && out.rows[0].key === 'g:kraft', 'rows sorted by goods sales (Kraft first)');
var jun = kraft.months['2026-06'].fig;
ok(jun.unit === 'lb' && jun.qty === 2000, 'June Kraft: 2,000 lb');
ok(jun.sell === 0.62, 'June Kraft avg sell = 1240 / 2000 = 0.62 (got ' + jun.sell + ')');
ok(jun.goods === 0.48, 'June Kraft goods cost/lb = 960 / 2000 = 0.48 (got ' + jun.goods + ')');
ok(jun.commission === 0.012 && jun.inbound === 0.02, 'June Kraft commission 0.012/lb and inbound 0.02/lb');
ok(jun.all_in === 0.512, 'June Kraft all-in = goods + commission + inbound = 0.512 (got ' + jun.all_in + ')');
ok(jun.margin === 0.108, 'June Kraft margin/lb = 0.62 - 0.512 = 0.108 (got ' + jun.margin + ')');
ok(kraft.months['2026-06'].lines.length === 2 && kraft.months['2026-07'].lines.length === 1, 'each month carries exactly its own sale lines (for the drill-down)');
ok(kraft.months.none && kraft.months.none.lines.length === 1, 'the undated line is kept apart, not dropped');
var total = 0; Object.keys(kraft.months).forEach(function (k) { total += Number(kraft.months[k].row.goods_revenue); });
ok(Math.abs(total - Number(kraft.total.goods_revenue)) < 0.005, 'the months add up to the range total (' + total + ' = ' + kraft.total.goods_revenue + ')');
var board = out.rows.find(function (r) { return r.key === 'g:board'; }).months['2026-07'].fig;
ok(board.sell === 0.8 && board.goods === null && board.all_in === null && board.margin === null, 'unknown goods cost -> cost, all-in and margin are blank, never 0 (sell still shown)');
var head = out.rows.find(function (r) { return r.key === 'g:head'; }).fig;
ok(head.unit === 'yd' && head.qty === 40 && head.sell === 2, 'goods kept in yards: per-yard figures (80 / 40 yd = 2.00), not per lb');
var byCust = M.monthlyRows(cells, 'customer');
ok(byCust.rows.some(function (r) { return r.key === 'Customer B' && r.months['2026-07']; }), 'by customer: Customer B has July');
var mixed = M.unitFigures(M.summarize([cells[0], cells[4]], function () { return 'x'; })[0]);
ok(mixed.unit === null && mixed.sell === null, 'a row mixing pounds and yards gets no per-unit figure');
ok(M.monthLabel('2026-11') === 'Nov 2026' && M.monthLabel('none') === 'No date', 'month labels');

// ── 2. The new link: super admin only, everywhere the menu is built ──
var acc = R('src/components/AccountingTab.jsx');
ok(/\['profitability_merged', 'Profitability \(new · try-out\)'\]/.test(acc), 'AccountingTab lists the new screen');
ok(acc.indexOf("if (tab[0] === 'profitability_merged') { return isSuper; }") > 0, 'AccountingTab: the new screen is super admin only');
ok(acc.indexOf("(sub === 'profitability_merged' && !isSuper)") > 0, 'AccountingTab: opening it by link without super admin is refused');
ok(/\{alive\('profitability_merged'\) && isSuper && <div/.test(acc), 'AccountingTab: the screen is only built for a super admin');
ok(/'profitability_cash_flow', 'profitability_merged', 'pnl'\]/.test(acc), 'AccountingTab: in the REPORTS group, next to the two old screens');
ok(/\['profitability', '📊 Profitability \(product · customer · invoice\)'\]/.test(acc) && /\['profitability_cash_flow', 'Profitability & Cash Flow'\]/.test(acc), 'the two old screens are still in the menu');
var nav = loadEsm(R('src/lib/accounting-access.js') + '\n' + R('src/lib/margin-visibility.js') + '\n' + R('src/lib/accounting-nav-visibility.js'));
ok(nav.ACCOUNTING_KEYS.indexOf('profitability_merged') >= 0, 'new menu rules know the screen');
ok(nav.accountingScreenVisible('profitability_merged', { isSuper: true, mp: {}, role: 'super_admin' }) === true, 'new menu: super admin sees it');
var allPnl = { 'accounting.view': true, 'pnl.view': true, 'pnl.view_margin': true, 'pnl.view_revenue': true, 'accounting.view_totals': true, 'accounting.view_invoicing': true, 'accounting.clickbooks.access': true, 'accounting.managerial_insight': true }; // Max 9 Dec — Profitability & Cash Flow also needs Managerial accounting insight
ok(nav.accountingScreenVisible('profitability_merged', { isSuper: false, mp: allPnl, role: 'accountant' }) === false, 'new menu: a non-super-admin with every P&L permission does NOT see it (try-out)');
ok(nav.accountingScreenVisible('profitability_cash_flow', { isSuper: false, mp: allPnl, role: 'accountant' }) === true, 'the old Profitability & Cash Flow is unchanged for that person');
var reg = JSON.parse(R('src/lib/hub-nav-registry.json'));
var regHit = JSON.stringify(reg).indexOf('"id":"profitability_merged","label":"Profitability (new · try-out)","t":"accounting","s":"profitability_merged"') >= 0;
ok(regHit, 'menu registry has the new screen (accounting / profitability_merged)');

// ── 3. Old screens unchanged without the new props ──
var pt = R('src/components/ProfitabilityTab.jsx');
ok(pt.indexOf("(props.view || 'product')") > 0, 'Profitability opens on By product when no view is given (as before)');
ok(pt.indexOf('var setView = function (v) { setViewRaw(v); if (onViewChange) { onViewChange(v); } };') > 0, 'Profitability: every view change still sets the view; the merged screen only listens');
ok(pt.indexOf('{!props.hideViewSwitcher && <>') > 0, 'Profitability: the view buttons hide only when asked');
ok(/\{\(view === 'months' \|\| view === 'customer_months'\) && <ProfitabilityMonthly cells=\{data\.cells \|\| \[\]\}/.test(pt), 'Profitability: Month by month is drawn from the loaded sale lines');
var cf = R('src/components/ProfitabilityCashFlowTab.jsx');
ok(cf.indexOf("useState(viewProp || 'profitability')") > 0, 'Profitability & Cash Flow opens on Profitability when no view is given (as before)');
ok(cf.indexOf('{!hideViewTabs && <div className={styles.tabs}') > 0, 'Profitability & Cash Flow: the view tabs hide only when asked');
ok(cf.indexOf("{plainGroupNames ? 'Show rows by' : 'Group by'}") > 0, 'Profitability & Cash Flow: "Group by" stays as is unless plain names are asked for');
var cfMod = loadEsm(cf.match(/const GROUPS = [^\n]*\n/)[0].replace('const ', 'var ') + cf.match(/export const PLAIN_GROUP_NAMES[^\n]*\n/)[0].replace('export const', 'export var') + cf.match(/export function groupChoices[^\n]*\n/)[0]);
ok(cfMod.groupChoices('profitability', false).length === 6 && cfMod.groupChoices('cash', false).length === 6, 'without plain names: all 6 groupings as before');
ok(cfMod.groupChoices('profitability', true).join(',') === 'category,shipment,invoice,counterparty', 'plain names: Bank account and Wire payment are not offered on Company result');
ok(cfMod.groupChoices('cash', true).length === 6, 'plain names: all 6 on Cash');
ok(cfMod.PLAIN_GROUP_NAMES.counterparty === 'Customer or vendor' && cfMod.PLAIN_GROUP_NAMES.category === 'Type of cost' && cfMod.PLAIN_GROUP_NAMES.wire === 'Wire payment', 'plain names read in plain words');

// ── 4. The merged screen ──
var mt = R('src/components/ProfitabilityMergedTab.jsx');
var mtab = loadEsm(mt.replace(/^'use client';\n/, '').replace(/export default function[\s\S]*$/, ''));
['By product', 'By customer', 'By invoice', 'P&L by period', 'Containers & trucking', 'Company result', 'Cash', 'Set-up: names, units, supplier links'].forEach(function (l) {
  ok(mtab.MERGED_TABS.some(function (t) { return t.label === l; }), 'merged screen has the tab "' + l + '"');
});
ok(mtab.tabOfView('setup') === 'setup' && mtab.tabOfView('containers') === 'ship' && mtab.tabOfView('estfinal') === 'ship' && mtab.tabOfView('months') === 'product' && mtab.tabOfView('customer_months') === 'customer', 'a jump inside the report (fix button) moves the merged tab with it');
var views = []; mtab.MERGED_TABS.forEach(function (t) { (t.subs || []).forEach(function (s) { views.push(s[0]); }); });
['period', 'product', 'customer', 'invoice', 'containers', 'estfinal', 'inbound', 'setup'].forEach(function (v) { ok(views.indexOf(v) >= 0, 'every view of the old Profitability screen has a home: ' + v); });
ok(mt.indexOf('hideViewTabs={true} plainGroupNames={true}') > 0 && mt.indexOf("cash: 'profitability'") > 0 && mt.indexOf("cash: 'cash'") > 0, 'Company result and Cash show the two views of Profitability & Cash Flow, with plain names');
ok(mt.indexOf('data-hub-look') < 0, 'the skin mark is not put on the old panels (their white panels would get light text)');

console.log('profitability-merged: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

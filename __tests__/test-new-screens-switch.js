// New Invoices + USA overview, behind ONE old / new switch that only the super admin has (Max 30 Dec 2026: "put it on for
// me only ... so I can go from the old to the new like we did for the other one ... the dashboard as well as the invoices").
// 1. The switch: nobody but the super admin ever gets a new screen; both directions; remembered; a blocked storage is safe.
// 2. Everybody else gets the OLD screen itself (same component, same props), and no switch bar is drawn (real render).
// 3. The new Invoices: one status word per row (no new rule), totals = the By customer lines added up, every row button of
//    the old list is still offered (except what is about Wave: Max 30 Dec, "we're using the Hub exclusively"), two portals
//    (USA / Egypt), one business at a time, and the screen itself saves and loads nothing.
// 4. The USA overview: both old screens are on the page once each, whole; the style sheet hides only their titles, their
//    two period bars, the Egypt switch and what is about Wave; one period goes to both; the old screens ignore it when it is not given.
// 5. Menus: the three other invoice lines leave the menu only for the super admin, only while the new screens are on.
// Run: node __tests__/test-new-screens-switch.js
var fs = require('fs'); var path = require('path');
var R = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n'); };
var pass = 0, fail = 0; function ok(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }
function loadEsm(src, extra) {
  var names = [];
  var cjs = src.replace(/^'use client';\n/, '').replace(/^import[^\n]*\n/gm, '')
    .replace(/export function ([a-zA-Z0-9_]+)/g, function (m, n) { names.push(n); return 'function ' + n; })
    .replace(/export (?:var|const|let) ([a-zA-Z0-9_]+)/g, function (m, n) { names.push(n); return 'var ' + n; });
  cjs += '\n;module.exports = {' + names.map(function (n) { return n + ': ' + n; }).join(',') + '};';
  var mod = { exports: {} }; new Function('module', 'exports', 'window', cjs)(mod, mod.exports, extra || undefined); return mod.exports; // eslint-disable-line no-new-func
}
function box(start) { var d = start || {}; return { d: d, getItem: function (k) { return k in d ? d[k] : null; }, setItem: function (k, v) { d[k] = String(v); } }; }

// ── 1. the switch ──
var NS = loadEsm(R('src/lib/new-screens.js'));
ok(NS.readNewScreens(true, box()) === true, 'super admin, nothing remembered: the new screens');
ok(NS.readNewScreens(true, box({ 'hub.new-screens.v1': 'old' })) === false, 'super admin who chose old: the old screens');
ok(NS.readNewScreens(true, box({ 'hub.new-screens.v1': 'new' })) === true, 'super admin who chose new: the new screens');
[false, undefined, null, 'true', 1, {}].forEach(function (v) {
  ok(NS.readNewScreens(v, box()) === false && NS.readNewScreens(v, box({ 'hub.new-screens.v1': 'new' })) === false, 'not the super admin (' + JSON.stringify(v) + '): never the new screens, whatever the browser remembers');
});
var b1 = box(); NS.writeNewScreens(false, b1);
ok(b1.d['hub.new-screens.v1'] === 'old' && NS.readNewScreens(true, b1) === false, 'new → old is remembered');
NS.writeNewScreens(true, b1);
ok(b1.d['hub.new-screens.v1'] === 'new' && NS.readNewScreens(true, b1) === true, 'old → new is remembered');
var broken = { getItem: function () { throw new Error('blocked'); }, setItem: function () { throw new Error('blocked'); } };
var threw = false; try { NS.writeNewScreens(false, broken); } catch (e) { threw = true; }
ok(!threw && NS.readNewScreens(true, broken) === true && NS.readNewScreens(false, broken) === false, 'storage blocked: nothing breaks, and still nobody but the super admin gets a new screen');
ok(NS.NEW_SCREEN_SUBS.join(',') === 'invoices,dashboard', 'the switch covers Invoices and the Accounting dashboard, nothing else');
ok(NS.hiddenByNewScreens(true, true).join(',') === 'all_invoices,proformas,invoices_merged' && NS.hiddenByNewScreens(true, false).length === 0 && NS.hiddenByNewScreens(false, true).length === 0, 'menu lines left out: only for the super admin, only while new is on');
var heard = []; var fakeWin = { dispatchEvent: function (e) { heard.push(e.detail); }, localStorage: box() };
global.CustomEvent = global.CustomEvent || function (n, o) { this.type = n; this.detail = o && o.detail; };
var NSw = loadEsm(R('src/lib/new-screens.js'), fakeWin);
NSw.writeNewScreens(false); NSw.writeNewScreens(true);
ok(heard.join(',') === 'false,true' && fakeWin.localStorage.d['hub.new-screens.v1'] === 'new', 'every part of the page is told at once (the menu and the screen change together)');
var hook = R('src/lib/use-new-screens.js');
ok(/return isSuper === true && on;/.test(hook) && /setOn\(isSuper === true && !!\(e && e\.detail\)\)/.test(hook) && /readNewScreens\(isSuper === true\)/.test(hook), 'the hook can only say yes to the super admin');

// ── 2. everybody else gets the old screen itself ──
var sw = R('src/components/NewScreenSwitch.jsx');
ok(/function superOf\(props\) \{ return props\.isSuperAdmin === true \|\| !!\(props\.userProfile && props\.userProfile\.role === 'super_admin'\); \}/.test(sw), 'super admin = the same test the Accounting screens already use');
ok(/if \(!isSuper\) \{ return <AccountingDashboard \{\.\.\.old\} \/>; \}/.test(sw) && /if \(!isSuper\) \{ return <AccountingInvoicesTab \{\.\.\.old\} \/>; \}/.test(sw), 'not the super admin: the old component alone, with the old props');
ok(/\{on \? <UsaOverviewTab \{\.\.\.old\} onGo=\{props\.onGoNew\} \/> : <AccountingDashboard \{\.\.\.old\} \/>\}/.test(sw) && /\{on \? <InvoicesProTab \{\.\.\.old\} onGo=\{props\.onGoNew\} \/> : <AccountingInvoicesTab \{\.\.\.old\} \/>\}/.test(sw), 'super admin on old: the same old component with the same old props');
ok(!/supabase|hubFetch\(|[^a-zA-Z]fetch\(|dbUpdate|dbInsert|dbDelete|logActivity/.test(sw), 'the switch saves and loads nothing');
var at = R('src/components/AccountingTab.jsx');
ok(at.indexOf("{alive('dashboard') && <div style={shown('dashboard')}><DashboardScreen key={'acct-dash|' + waveKey} {...props} onOpenBankReview={function () { goFrom('review'); }} onGoInvoices={function () { goFrom('invoices'); }} onGoNew={goFrom} /></div>}") >= 0, 'Accounting → Dashboard goes through the switch, with the props the old screen always had');
ok(at.indexOf("{alive('invoices') && <div style={shown('invoices')}><InvoicesScreen key={'acct-inv|' + waveKey} {...props} defaultMode=\"invoices\" onOpenBankLine={mayOpenLine ? openPaymentLine : null} onGoNew={goFrom} /></div>}") >= 0, 'Accounting → Invoices goes through the switch, with the props the old screen always had');
ok(at.indexOf("{alive('books_home') && <div className=\"p-3\" style={shown('books_home')}><BooksHomeTab {...props} onGo={goFrom} /></div>}") >= 0, 'Books is still its own screen, untouched, for everyone');
(function () {
  var React, renderToStaticMarkup, sucrase;
  try { React = require('react'); renderToStaticMarkup = require('react-dom/server').renderToStaticMarkup; sucrase = require('sucrase'); } catch (e) { ok(false, 'react / react-dom / sucrase available for the render check: ' + e.message); return; }
  var seen = [];
  function stub(name) { return function (p) { seen.push({ name: name, props: p }); return React.createElement('div', { 'data-stub': name }); }; }
  function load(remembered) {
    var hookCode = sucrase.transform(R('src/lib/use-new-screens.js'), { transforms: ['imports'], production: true }).code;
    var libCode = sucrase.transform(R('src/lib/new-screens.js'), { transforms: ['imports'], production: true }).code;
    var store = box(remembered ? { 'hub.new-screens.v1': remembered } : {});
    var lib = { exports: {} }; new Function('module', 'exports', 'window', libCode)(lib, lib.exports, { localStorage: store, dispatchEvent: function () {} }); // eslint-disable-line no-new-func
    var hk = { exports: {} }; new Function('module', 'exports', 'require', hookCode)(hk, hk.exports, function (m) { if (m === 'react') { return React; } if (m === './new-screens') { return lib.exports; } throw new Error('unexpected import ' + m); }); // eslint-disable-line no-new-func
    var code = sucrase.transform(sw, { transforms: ['jsx', 'imports'], production: true }).code;
    var mod = { exports: {} };
    new Function('module', 'exports', 'require', code)(mod, mod.exports, function (m) { // eslint-disable-line no-new-func
      if (m === 'react') { return React; }
      if (m === './AccountingDashboard') { return { default: stub('OldDashboard'), __esModule: true }; }
      if (m === './AccountingInvoicesTab') { return { default: stub('OldInvoices'), __esModule: true }; }
      if (m === './InvoicesProTab') { return { default: stub('NewInvoices'), __esModule: true }; }
      if (m === './UsaOverviewTab') { return { default: stub('NewOverview'), __esModule: true }; }
      if (m === '../lib/new-screens') { return lib.exports; }
      if (m === '../lib/use-new-screens') { return hk.exports; }
      throw new Error('unexpected import ' + m);
    });
    return mod.exports;
  }
  function draw(comp, props) { seen = []; var html = renderToStaticMarkup(React.createElement(comp, props)); return { html: html, seen: seen.slice() }; }
  var go = function () {}; var bank = function () {};
  var base = { modulePerms: { 'ar.view': true }, toast: {}, defaultMode: 'invoices', onOpenBankLine: bank, onGoNew: go, onOpenBankReview: go, onGoInvoices: go };
  [{ id: 'u2', role: 'admin' }, { id: 'u3', role: 'owner' }, { id: 'u4', role: 'accountant' }, { id: 'u5', role: 'user' }, null].forEach(function (who) {
    ['', 'new', 'old'].forEach(function (rem) {
      var m = load(rem); var p = Object.assign({}, base, { userProfile: who });
      var i = draw(m.InvoicesScreen, p); var d = draw(m.DashboardScreen, p); var w = (who ? who.role : 'nobody') + ' / browser remembers "' + rem + '"';
      ok(i.seen.length === 1 && i.seen[0].name === 'OldInvoices' && i.html === '<div data-stub="OldInvoices"></div>', w + ': Invoices is the old screen, and nothing else is drawn (no switch)');
      ok(d.seen.length === 1 && d.seen[0].name === 'OldDashboard' && d.html === '<div data-stub="OldDashboard"></div>', w + ': the dashboard is the old screen, and nothing else is drawn (no switch)');
      var ip = i.seen[0] ? i.seen[0].props : {}; var dp = d.seen[0] ? d.seen[0].props : {};
      ok(ip.defaultMode === 'invoices' && ip.onOpenBankLine === bank && ip.userProfile === who && !('onGoNew' in ip) && !('merged' in ip), w + ': the old Invoices gets exactly its old props');
      ok(dp.onOpenBankReview === go && dp.onGoInvoices === go && !('onGoNew' in dp) && !('period' in dp), w + ': the old dashboard gets exactly its old props');
    });
  });
  var sa = Object.assign({}, base, { userProfile: { id: 'u1', role: 'super_admin' } });
  var mNew = load(''); var iN = draw(mNew.InvoicesScreen, sa); var dN = draw(mNew.DashboardScreen, sa);
  ok(iN.seen.length === 1 && iN.seen[0].name === 'NewInvoices' && iN.html.indexOf('data-new-screens-bar="new"') >= 0 && iN.html.indexOf('Back to the old Invoices') >= 0, 'super admin: the new Invoices with the way back on top');
  ok(dN.seen.length === 1 && dN.seen[0].name === 'NewOverview' && dN.html.indexOf('Back to the old dashboard') >= 0, 'super admin: the new overview with the way back on top');
  ok(typeof iN.seen[0].props.onGo === 'function' && iN.seen[0].props.onOpenBankLine === bank && typeof dN.seen[0].props.onGo === 'function' && dN.seen[0].props.onOpenBankReview === go, 'the new screens get the navigation and everything the old ones had');
  ok(iN.html.indexOf('ONLY YOU') >= 0 && iN.html.indexOf('Nobody else sees it') >= 0, 'the bar says it is a try-out that only he sees');
  var mOld = load('old'); var iO = draw(mOld.InvoicesScreen, sa); var dO = draw(mOld.DashboardScreen, sa);
  ok(iO.seen.length === 1 && iO.seen[0].name === 'OldInvoices' && iO.html.indexOf('data-new-screens-bar="old"') >= 0 && iO.html.indexOf('Use the new Invoices') >= 0, 'super admin who went back: the old Invoices, with the way forward on top');
  ok(dO.seen.length === 1 && dO.seen[0].name === 'OldDashboard' && dO.html.indexOf('Use the new dashboard') >= 0, 'super admin who went back: the old dashboard, with the way forward on top');
  ok(!('onGoNew' in iO.seen[0].props) && !('merged' in iO.seen[0].props) && !('period' in dO.seen[0].props), 'on old he gets the old screens exactly as everybody has them');
  var byFlag = draw(load('').InvoicesScreen, Object.assign({}, base, { isSuperAdmin: true, userProfile: { id: 'u9', role: 'admin' } }));
  ok(byFlag.seen[0] && byFlag.seen[0].name === 'NewInvoices', 'isSuperAdmin given by the page counts, as on every Accounting screen');
})();

// ── 3. the new Invoices ──
var PS = loadEsm(R('src/lib/invoice-pro-status.js'));
function st(o) { return PS.proInvoiceStatus(Object.assign({ isInvoice: true, recordStatus: 'active', docLabel: 'Confirmed', paymentStatus: 'unpaid', daysLate: 0 }, o)); }
ok(st({}).label === 'Open' && st({}).tone === 'plain' && st({}).notes.length === 0, 'confirmed, unpaid, not late = Open');
ok(st({ paymentStatus: 'paid' }).label === 'Paid' && st({ paymentStatus: 'paid' }).tone === 'good', 'paid = Paid');
ok(st({ paymentStatus: 'partial' }).label === 'Part paid' && st({ paymentStatus: 'partial' }).tone === 'warn', 'part paid = Part paid');
ok(st({ daysLate: 11 }).label === 'Overdue · 11 days' && st({ daysLate: 1 }).label === 'Overdue · 1 day' && st({ daysLate: 11 }).tone === 'bad', 'late = Overdue with the days the old list shows');
ok(st({ daysLate: 5, paymentStatus: 'partial' }).notes[0] === 'part paid', 'late and part paid: both are said');
ok(st({ settled: true, daysLate: 40 }).label === 'Settled' && st({ settled: true }).tone === 'settled', 'a settled invoice says Settled, not Overdue');
['void', 'cancelled', 'archived', 'deleted'].forEach(function (rs) { ok(st({ recordStatus: rs, daysLate: 30 }).tone === 'mute' && st({ recordStatus: rs }).label.toLowerCase() === rs, rs + ' is said first, and is never shown as overdue'); });
ok(st({ docLabel: 'Pending approval' }).notes.indexOf('Pending approval') >= 0 && st({ waveDraft: true }).notes.indexOf('Wave approval pending') >= 0 && st({ closedTag: 'closed · no payment' }).notes.indexOf('closed · no payment') >= 0, 'the other words of the old row are still on the row (small, under the status)');
ok(PS.proInvoiceStatus({ isInvoice: false, proformaStatus: 'converted' }).label === 'Converted' && PS.proInvoiceStatus({ isInvoice: false, proformaStatus: 'sent' }).label === 'Sent' && PS.proInvoiceStatus({ isInvoice: false }).label === 'Draft', 'a proforma shows its own status');
var tot = PS.proInvoiceTotals([{ invoiced: 100.10, paid: 40.05, owed: 60.05, late_owed: 10.01, count: 2, late_count: 1 }, { invoiced: 0.20, paid: 0.20, owed: 0, late_owed: 0, count: 1, late_count: 0 }, { invoiced: 33.33, paid: 0, owed: 33.33, late_owed: 33.33, count: 3, late_count: 3 }]);
ok(tot.invoiced === 133.63 && tot.paid === 40.25 && tot.owed === 93.38 && tot.late_owed === 43.34 && tot.count === 6 && tot.late_count === 4 && tot.customers_owing === 2, 'the four figures = the By customer lines added up, to the cent');
ok(JSON.stringify(PS.proInvoiceTotals(null)) === JSON.stringify({ invoiced: 0, paid: 0, owed: 0, late_owed: 0, count: 0, late_count: 0, customers_owing: 0 }), 'no rows = zeros');
var ai = R('src/components/AccountingInvoicesTab.jsx');
ok(/\n  var PRO = !!\(M && M\.pro === true\);\n/.test(ai), 'the new table is drawn only when the new screen asks for it (merged.pro)');
ok(/proInvoiceTotals\(/.test(ai) && /useEffect\(function \(\) \{ if \(PRO && typeof M\.onTotals === 'function'\) \{ M\.onTotals\(proTotals\); \} \}, \[proTotalsKey\]\);/.test(ai), 'totals are reported only to the new screen, and only when they change');
ok(/\{PRO && !onlyDrafts && !mergedByCust && <div className="mb-4"><InvoicesProList rows=\{proRows\}/.test(ai) && /\{!PRO && !onlyDrafts && !mergedByCust && <div className="border border-slate-700 rounded mb-4" style=\{\{ overflowX: 'auto' \}\}>/.test(ai), 'the new table replaces the old list only on the new screen; the old list is drawn everywhere else');
// every button of the old row is offered on the new row, under the same condition and with the same handler
[["mayEdit", "startDuplicate(row)"], ["inv && a.canSubmit", "setApproval(row, 'internal_review')"], ["inv && a.canApprove", "setApproval(row, 'approved')"], ["scopedEditor(row)", "startEdit(row)"],
  ["inv && a.canReopen", "reopenInvoice(row)"], ["!inv && mayEdit && row.status !== 'converted'", "convertProforma(row)"]].forEach(function (c) {
  var line = ai.split('\n').filter(function (l) { return l.indexOf('acts.push(') >= 0 && l.indexOf(c[1]) >= 0; })[0] || '';
  ok(line.indexOf('if (' + c[0] + ') { acts.push(') >= 0, 'new row: ' + c[1] + ' is offered when (' + c[0] + '), as on the old row');
});
ok(/var acts = \[\{ name: 'view', label: 'Open', onClick: function \(\) \{ openView\(row\); \} \},\n\s*\{ name: 'print', label: 'Print \/ Save PDF', onClick: function \(\) \{ printDoc\(row\); \} \}\];/.test(ai), 'new row: Open and Print are always offered');
ok(/var a = invActions\(row\);/.test(ai) && /release: inv \? releaseCell\(row\)/.test(ai) && /\{isInvoice\(\) \? releaseCell\(row\) : /.test(ai), 'new row: the same rule decides the buttons (invActions) and the same release-number box is used by both lists');
ok(/<ProButton name="export" onClick=\{mergedCsv\}/.test(ai) && /importInvoiceFile/.test(ai.substring(ai.indexOf('var proActions'), ai.indexOf('var proActions') + 2500)) && /startNew/.test(ai.substring(ai.indexOf('var proActions'), ai.indexOf('var proActions') + 2500)), 'new header: Export, Import invoice file and New invoice / proforma are the old handlers');
var proBlock = ai.substring(ai.indexOf('var PRO_HEAD_ORDER'), ai.indexOf('var proActions'));
// Max 30 Dec 2026: "I'm getting rid of anything dealing with the Wave ... we're using the Hub exclusively" — nothing about Wave on the new screens
ok(!/updateInWave|canUpdateWave|wave_status|wave_import|'source'/.test(proBlock) && /waveDraft: false/.test(proBlock), 'new rows: no Source column, no Wave word, no "Update in Wave" button');
ok(/\{isInvoice\(\) && invActions\(row\)\.canUpdateWave && <button onClick=\{function \(\) \{ updateInWave\(row\); \}\}/.test(ai), 'the old list keeps its Wave button (the old screen is unchanged)');
ok(proBlock.length > 500 && !/supabase|hubFetch\(|[^a-zA-Z]fetch\(|dbUpdate\(|dbInsert\(|dbDelete\(|\.rpc\(|logActivity\(/.test(proBlock), 'the new rows only call the old handlers: nothing is saved or loaded by the new code itself');
var pt = R('src/components/InvoicesProTab.jsx'); var pl = R('src/components/InvoicesProList.jsx');
ok(!/supabase|hubFetch\(|[^a-zA-Z]fetch\(|dbUpdate|dbInsert|dbDelete|logActivity/.test(pt + pl), 'the new screen and its table save and load nothing (layout only)');
ok(/var \[biz, setBiz\] = useState\('US'\);/.test(pt) && pt.indexOf("'ALL'") < 0, 'one business at a time, USA first; there is no "both businesses" choice');
ok(/<AccountingInvoicesTab key="ip-invoices" \{\.\.\.props\} onGo=\{onGoInside\} defaultMode="invoices"/.test(pt) && /<AccountingInvoicesTab key="ip-proformas" \{\.\.\.props\} onGo=\{onGoInside\} defaultMode="proformas"/.test(pt) && /<BusinessBooksTab \{\.\.\.props\} onGo=\{onGoInside\} merged=\{\{ biz: biz, search: search, noWave: true \}\} \/>/.test(pt), 'the list, the proformas and Totals & matching are the three existing screens');
var bbt = R('src/components/BusinessBooksTab.jsx');
ok(/var noWave = !!\(M && M\.noWave === true\);/.test(bbt) && /\.filter\(function \(h\) \{ return !noWave \|\| \(h\[0\] !== 'source' && h\[0\] !== 'in_wave'\); \}\)/.test(bbt) && (bbt.match(/\{!noWave && <td /g) || []).length === 2, 'Totals & matching: the Source and In Wave columns are left out only when the new Invoices asks (everywhere else they stay)');
ok(pt.indexOf('data-pro-portal') >= 0 && /USA portal/.test(pt) && /Egypt portal/.test(pt) && /if \(b !== biz\) \{ setCust\(null\); setTotals\(null\); setCounts\(null\);/.test(pt), 'two portals, USA and Egypt, chosen on top; changing portal forgets the figures and the customer of the other one');
ok(!/wave/i.test(pt.replace(/^\/\/.*$/gm, '').replace('noWave: true', '')) && !/wave/i.test(pl.replace(/^\s*\/\/.*$/gm, '')), 'nothing on the new Invoices screen or its table mentions Wave');
var PV = loadEsm(pt.replace(/export default function[\s\S]*$/, '').replace(/function Figure[\s\S]*?\n\}\n/, ''));
ok(PV.PRO_VIEWS.map(function (v) { return v[0]; }).join(',') === 'all,open,late,paid,draft,customers,proformas,totals', 'views: All, Open, Overdue, Paid, Drafts, Customers, Proformas, Totals & matching (every view of the three old screens)');
ok(/if \(v\[0\] === 'draft' && biz !== 'US'\) \{ return null; \}/.test(pt), 'Drafts (preload orders) only for the USA business, as before');

// ── 4. the USA overview ──
var ov = R('src/components/UsaOverviewTab.jsx');
ok(/<div data-ov-src="dash"><AccountingDashboard \{\.\.\.props\} period=\{period\} \/><\/div>/.test(ov) && /<div data-ov-src="books"><BooksHomeTab \{\.\.\.props\} onGo=\{onGo\} period=\{period\} \/><\/div>/.test(ov), 'both old screens are on the page once each, whole, with every prop');
ok((ov.match(/<AccountingDashboard /g) || []).length === 1 && (ov.match(/<BooksHomeTab /g) || []).length === 1, 'neither is mounted twice (a figure is never read or counted twice)');
ok(!/supabase|hubFetch\(|[^a-zA-Z]fetch\(|dbUpdate|dbInsert|dbDelete|logActivity/.test(ov), 'the overview itself saves and loads nothing (layout only)');
ok(ov.indexOf("'EG'") < 0 && ov.indexOf('Egypt') >= 0 && /Egypt is not on this page/.test(ov), 'USA only: the page has no Egypt choice');
var OV = loadEsm(ov.replace(/export default function[\s\S]*$/, ''));
var css = OV.OVERVIEW_CSS;
var hidden = css.split('\n').filter(function (l) { return /display:none/.test(l); });
var allowed = hidden.every(function (l) {
  return l.indexOf('[data-ov="dash-head"],[data-usa-overview] [data-ov="dash-period"],[data-usa-overview] [data-ov="books-head"]{display:none!important}') >= 0   // two titles, two period bars (the Egypt switch is in the dashboard's bar)
    || l.indexOf('[data-ov-sec]>div:first-child,[data-usa-overview] :is([data-ov="g1"],[data-ov="g2"],[data-ov="g3"],[data-ov="g4"],[data-ov="g5"])>div:first-child{display:none!important}') >= 0 // the old section letters / numbers
    || l.indexOf('[data-usa-overview] [data-ov-sec="E ·"],[data-usa-overview] [data-ov="dash-audit"]{display:none!important}') >= 0 // Max 30 Dec 2026: nothing about Wave (the Wave sync block, the Wave / Hub data audit)
    || /\[data-ov-flow\]:not\(:has\([^)]*\)\) \[data-ov-label="[^"]+"\]\{display:none\}$/.test(l); // this page's own labels
});
ok(hidden.length === 3 + OV.OVERVIEW_LABELS.length && allowed, 'the style sheet hides only: the two old titles and period bars, the old section letters, what is about Wave, and its own labels');
ok((css.match(/visibility:hidden/g) || []).length === 1 && css.indexOf('[data-ov-sec="C ·"] .grid[style*="90px 1fr 84px 70px 84px 64px 150px"]>div:nth-child(6){visibility:hidden}') >= 0 && !/opacity:0[^.]|height:0|font-size:0/.test(css), 'nothing else is hidden another way (only the Wave / Hub column of the overdue list)');
var ovCode = ov.replace(/^\s*\/\/.*$/gm, '').replace(/'\/\/[^']*',?/g, '');
ok(OV.OVERVIEW_LABELS.every(function (l) { return !/wave/i.test(l.text); }) && OV.OVERVIEW_SECTIONS.every(function (x) { return !/wave|sync/i.test(x.title + x.sub); }), 'no heading or label of the overview mentions Wave');
ok(OV.OVERVIEW_SECTIONS.map(function (s) { return s.n + ' ' + s.title; }).join('|') === '1 Bank|2 Customers owe us|3 Overdue|4 Coming up|5 To do|6 Checks', 'the six sections of the plan, in order');
['g1', 'g2', 'g3', 'g4', 'g5', 'late', 'bills-due', 'strip', 'queues', 'proposals', 'drift', 'dash-legend'].forEach(function (k) { ok(new RegExp('\\[data-ov="' + k + '"\\]\\{order:\\d+').test(css), 'block "' + k + '" has its place on the page'); });
['A ·', 'B ·', 'C ·', 'D ·', 'Top'].forEach(function (k) { ok(css.indexOf('[data-ov-sec="' + k + '"]{order:') >= 0, 'dashboard section "' + k + '" has its place on the page'); });
// D1 — the pairs that sound alike are both labelled with what makes them differ
var lab = {}; OV.OVERVIEW_LABELS.forEach(function (l) { lab[l.needs] = l; });
ok(lab['sec-C'] && /\$200 and over/.test(lab['sec-C'].text) && lab.g5 && /1 Apr 2026/.test(lab.g5.text) && /differ/.test(lab.g5.text), 'the two Overdue blocks say what each counts');
ok(lab['sec-B'] && /dated in the period/.test(lab['sec-B'].text) && lab.g4 && /From today/.test(lab.g4.text) && /differ/.test(lab.g4.text), 'the two "due" blocks say what each counts');
ok(lab['sec-A'] && lab.g2 && lab.g3 && lab['sec-A'].from === 'Dashboard' && lab.g2.from === 'Books', 'each block says which old screen it comes from');
var ps = OV.overviewPresets('2026-12-30');
ok(ps[0][0] === 'Jun 1 →' && ps[0][1] === '2026-06-01' && ps[0][2] === '' && ps.map(function (p) { return p[0]; }).join(',') === 'Jun 1 →,This month,Last 7 days,Last 30 days,Nov 1 →,This year,2025,2024,All history', 'the periods of both old screens, opening on the one both open on');
ok(/useState\(\{ from: '2026-06-01', to: '', label: 'Jun 1 →', n: 0 \}\)/.test(ov), 'first showing = what the old screens read by themselves (n 0: no second read)');
// the two old screens: marks only, and the period only when it is given
var ad = R('src/components/AccountingDashboard.jsx'); var bh = R('src/components/BooksHomeTab.jsx');
ok(/var ovPeriod = props\.period \|\| null;\n  useEffect\(function \(\) \{ if \(!ovPeriod \|\| !ovPeriod\.n \|\| !anyAccess\) \{ return; \} setPFrom\(ovPeriod\.from \|\| ''\); setPTo\(ovPeriod\.to \|\| ''\); setDrill\(null\); load\(true, ovPeriod\.from \|\| '', ovPeriod\.to \|\| '', 'US'\); \}, \[ovPeriod \? ovPeriod\.n : 0\]\);/.test(ad), 'dashboard: the handed-down period does nothing unless given, uses the old load, USA only, and respects access');
ok(/var ovPeriod = props\.period \|\| null;\n  useEffect\(function \(\) \{ if \(!ovPeriod \|\| !ovPeriod\.n\) \{ return; \} applyPeriod\(ovPeriod\.from \|\| '2000-01-01', ovPeriod\.to \|\| '', 'custom'\);/.test(bh), 'Books: the handed-down period does nothing unless given, and uses the old applyPeriod');
ok(ad.indexOf("useEffect(function () { if (anyAccess) load(false, '2026-06-01', '', 'US'); else setLoading(false); }, []);") >= 0 && bh.indexOf('useEffect(function () { loadCashflow(from, to); loadPeriodStats(from, to); loadQueues(); loadCatalog(); loadProposals(); loadLate(); loadDrift(); loadForecastStrip(); }, []);') >= 0, 'both old screens still read by themselves on opening, as before');
function strip(src) { return src.replace(/ data-ov(?:-[a-z]+)?=(?:"[^"]*"|\{[^}]*\})/g, ''); }
ok(strip(ad).indexOf('data-ov') < 0 && strip(bh).indexOf('data-ov') < 0 && (ad.match(/data-ov/g) || []).length >= 8 && (bh.match(/data-ov/g) || []).length >= 15, 'what the old screens gained in their drawing is marks (data-ov…) only: no class, no style, no text');
ok(/var box = homeRef\.current; if \(box && props\.period && box\.closest\) \{ box = box\.closest\('\[data-usa-overview\]'\) \|\| box; \}/.test(bh) && /var away = document\.visibilityState === 'hidden' \|\| \(box && !box\.getClientRects\(\)\.length\);/.test(bh), 'Books still knows when it is in view (on the overview it asks the page; on the old screen nothing changed)');

// ── 5. menus ──
ok(at.indexOf("var newScreensOn = useNewScreens(props.isSuperAdmin === true || !!(props.userProfile && props.userProfile.role === 'super_admin'));") >= 0 && at.indexOf('if (newScreensOn) { tabs = tabs.filter(function (tab) { return NEW_INVOICES_REPLACES.indexOf(tab[0]) < 0; }); }') > at.indexOf('if (!hasAnyAccounting) {'), 'old menu strip: the three other invoice lines leave only while the super admin has the new screens on');
var hn = R('src/components/HubFrameNav.jsx');
ok(/var newScreensOn = useNewScreens\(isSuper\);/.test(hn) && /if \(tb\.s && newScreensOn && NEW_INVOICES_REPLACES\.indexOf\(tb\.s\) >= 0\) \{ return false; \}/.test(hn) && /authUserId, newScreensOn\]\);/.test(hn), 'new menu: the same, and it follows the switch at once');
ok(at.indexOf("{alive('all_invoices') && <div style={shown('all_invoices')}><BusinessBooksTab {...props} onGo={goFrom} /></div>}") >= 0 && at.indexOf("{sub === 'proformas' && <AccountingInvoicesTab key={'acct-pf|' + waveKey} {...props} defaultMode=\"proformas\" />}") >= 0 && /\{alive\('invoices_merged'\) && isSuper && /.test(at), 'the three screens themselves are still there (a saved link still opens them); only his menu lines go');
var reg = R('src/lib/hub-nav-registry.json'); var nv = R('src/lib/accounting-nav-visibility.js');
ok(/"s": "all_invoices"/.test(reg) && /"s": "proformas"/.test(reg) && /"s": "invoices_merged"/.test(reg) && nv.indexOf('new-screens') < 0, 'the menu list and the permission rules of the menu are unchanged for everybody else');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

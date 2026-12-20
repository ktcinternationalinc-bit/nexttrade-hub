// v55.83-ABG — "NOTHING LOST" guard for the Hub rebuild (Max, 2 Dec: "We do not minimize the functionality. We don't minimize the data").
// Reads the LIVE code (the screens that exist today), the new menu (src/lib/hub-nav-registry.json) and the screen register
// (__tests__/fixtures/hub-screen-register.json: every screen + every view / panel / function found in the code) and FAILS when:
//   1. a screen in the code has no home in the new menu (this also catches a screen ADDED later without a home)
//   2. a new-menu entry points at a screen that does not exist in the code (a dead button)
//   3. one screen has two homes (two buttons that claim to be "the" place)
//   4. a line of the register (a screen, or a function inside one) has no reachable home
//   5. a screen in the code is missing from the register (the register went stale)
// Run: node __tests__/test-v55-83-abg-nothing-lost.js
var fs = require('fs'); var path = require('path');
function p(f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n'); }
var pass = 0, fail = 0; function ok(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }

var page = p('src/app/page.jsx'); var acc = p('src/components/AccountingTab.jsx');
var reg = JSON.parse(p('src/lib/hub-nav-registry.json'));
var register = JSON.parse(p('__tests__/fixtures/hub-screen-register.json'));

// ── the screens that exist in the code today ──
var tabsBlock = page.substring(page.indexOf('const TABS = ['), page.indexOf('];', page.indexOf('const TABS = [')));
var topIds = []; var m; var reT = /\{ id: '([a-z-]+)', label: '/g;
while ((m = reT.exec(tabsBlock))) { topIds.push(m[1]); }
ok(topIds.length >= 34, 'page.jsx TABS read (' + topIds.length + ' top screens; 34 on 2 Dec)');
// Accounting: every key the tab strip can show ...
var accBlock = acc.substring(acc.indexOf('var tabs = ['), acc.indexOf('var TAB_GROUPS = ['));
var accKeys = []; var reA = /\['([a-z_]+)',\s*'[^']+'\]/g;
while ((m = reA.exec(accBlock))) { if (accKeys.indexOf(m[1]) < 0) { accKeys.push(m[1]); } }
ok(accKeys.length >= 37, 'AccountingTab tabs read (' + accKeys.length + ' accounting screens; 37 on 2 Dec)');
// ... and every key that has a render branch (a screen that can be shown even when no strip button lists it)
var accRendered = []; var reR = /(?:alive\('([a-z_]+)'\)|sub === '([a-z_]+)' &&)/g;
while ((m = reR.exec(acc.substring(acc.indexOf('return (\n    <div>\n      {!props.frameNav && <div className="p-3 border-b'))))) { var k0 = m[1] || m[2]; if (accRendered.indexOf(k0) < 0) { accRendered.push(k0); } }
accRendered.forEach(function (k) { ok(accKeys.indexOf(k) >= 0, 'Accounting screen "' + k + '" is rendered but is not in the tabs list'); });

var codeDest = {}; // every destination that exists in the code
topIds.forEach(function (id) { if (id !== 'accounting') { codeDest[id] = 1; } });
accKeys.forEach(function (k) { codeDest['accounting:' + k] = 1; });

// ── the new menu ──
var home = {}; var dup = [];
// CHANGED ON PURPOSE 5 Dec (Bank heading, Max yes): a 10th group "Bank" (KTC / RTM / Nextrade transactions, Bank accounts, Bank review ...), moved, not copied
ok(Array.isArray(reg.groups) && reg.groups.length === 10, 'the new menu has its 10 groups: the 8 approved + the neutral "USA + Egypt" group Max asked for on 2 Dec + "Bank" (Max 5 Dec) (has ' + (reg.groups || []).length + ')');
var bankG = (reg.groups || []).filter(function (g) { return g.id === 'bank'; })[0];
var bankOrder = bankG ? bankG.screens.map(function (sc) { return sc.tabs.map(function (tb) { return tb.id + '=' + tb.label; }).join('+'); }).join(' | ') : '';
ok(bankOrder === 'all_txns=KTC transactions | rtm=RTM transactions | nextrade=Nextrade transactions | bank=Bank accounts | review=Bank review & matching | books_home=Books (today\'s money) | categories=Categories & rules | wave_cleanup=Wave clean-up', 'the Bank heading holds the bank screens in Max\'s order (' + bankOrder + ')');
// CHANGED ON PURPOSE 8 Dec (AEV, Max: "RTM wires should be under WIRES in new menu"): RTM Wires moved from Bank to right under Wires in USA - Money out
var outG = (reg.groups || []).filter(function (g) { return g.id === 'usa_out'; })[0];
var outIds = outG ? outG.screens.map(function (sc) { return sc.id; }) : [];
ok(outIds.indexOf('bank_rtm_wires') === outIds.indexOf('wires') + 1 && outIds.indexOf('wires') >= 0, 'RTM Wires sits right under Wires in USA - Money out (' + outIds.join(',') + ')');
var gOrder = (reg.groups || []).map(function (g) { return g.id; });
ok(gOrder.indexOf('bank') === gOrder.indexOf('usa_out') + 1 && gOrder.indexOf('bank') < gOrder.indexOf('usa_reports'), 'the Bank heading sits right after the USA money headings, before Reports (' + gOrder.join(',') + ')');
(reg.groups || []).forEach(function (g) {
  ok(g.id && g.label && Array.isArray(g.screens) && g.screens.length > 0, 'group ' + g.id + ' has a label and at least one screen');
  g.screens.forEach(function (sc) {
    ok(sc.id && sc.label && Array.isArray(sc.tabs) && sc.tabs.length > 0, 'screen ' + g.id + ' › ' + sc.id + ' has a label and at least one tab');
    sc.tabs.forEach(function (tb) {
      var k = tb.s ? 'accounting:' + tb.s : tb.t;
      ok(tb.id && tb.label && tb.t && (!tb.s || tb.t === 'accounting'), 'tab ' + sc.id + ' › ' + tb.id + ' is well formed');
      if (home[k]) { dup.push(k); }
      home[k] = g.label + ' › ' + sc.label + ' › ' + tb.label;
    });
  });
});
// things that are on every screen (not menu lines): they must still be drawn by the code
var always = {};
(reg.always || []).forEach(function (a) { always[a.id] = a.label; });
ok(!!always.header && /<NotificationBell/.test(page) && /setShowGlobalSearch/.test(page), 'the top bar (search, bell) is still drawn on every screen');
ok(!!always.accounting_shell && /← Back to {back.label || labelOfSub(tabs, back.sub)}/.test(acc), 'the Accounting Back bar is still drawn');
// 1. every screen in the code has a home
Object.keys(codeDest).forEach(function (k) { ok(!!home[k], 'NO HOME in the new menu for the screen "' + k + '"'); });
// 2. no dead buttons
Object.keys(home).forEach(function (k) { ok(!!codeDest[k], 'the new menu entry "' + home[k] + '" points at "' + k + '", which does not exist in the code'); });
// 3. one home each
ok(dup.length === 0, 'screens with two homes: ' + dup.join(', '));
// USA and Egypt stay apart (Max): no Egypt screen in a USA group, no Accounting (USA) screen in the Egypt group
// Max, 2 Dec: Reports, Customers, Warehouse, Inventory are the Egypt ones; Open accounts is NEUTRAL (some Egypt, some American) and has its own group
var EGYPT = ['sales', 'quotes', 'customers', 'treasury', 'egyptbank', 'checks', 'debts', 'reports', 'warehouse', 'inventory'];
(reg.groups || []).forEach(function (g) {
  g.screens.forEach(function (sc) { sc.tabs.forEach(function (tb) {
    if (g.id === 'egypt') { ok(EGYPT.indexOf(tb.t) >= 0 && !tb.s, 'Egypt group holds only Egypt screens (found ' + tb.t + (tb.s ? ':' + tb.s : '') + ')'); }
    else if (g.id === 'both') { ok(tb.t === 'openaccounts' && !tb.s, 'the neutral USA + Egypt group holds only Open accounts (found ' + tb.t + ')'); }
    else { ok(EGYPT.indexOf(tb.t) < 0, 'Egypt screen "' + tb.t + '" sits outside the Egypt group (in ' + g.label + ')'); }
  }); });
});
ok(String(home.openaccounts || '').indexOf('USA + Egypt') === 0, 'Open accounts sits in the neutral group (home: ' + (home.openaccounts || '') + ')');
var customsHome = home.customs || ''; ok(/^USA/.test(customsHome), 'Customs is USA only (home: ' + customsHome + ')');
ok(/Arrivals & payments/.test(home['accounting:arrival_reminders'] || ''), 'Arrivals & payments keeps its own place');

// ── the register: every screen and every function inside one ──
var rows = register.rows || [];
ok(rows.length >= 749, 'register read (' + rows.length + ' lines; 749 on 2 Dec — the register only grows)');
var regScreens = {}; var lost = [];
rows.forEach(function (r) {
  if (r.l === 1) { regScreens[r.d] = 1; }
  if (r.l === 1 && r.k === 'Screen') { ok(!!codeDest[r.d], 'the register lists a screen "' + r.d + '" that is no longer in the code: was a screen removed?'); }
  if (!r.d || !(home[r.d] || always[r.d])) { lost.push('#' + r.n + ' ' + r.k + ' "' + r.nm + '" (' + r.d + ')'); }
});
// 4. nothing in the register is left without a reachable home
ok(lost.length === 0, lost.length + ' register line(s) with NO reachable home: ' + lost.slice(0, 12).join(' | '));
// 5. the register knows every screen the code has
Object.keys(codeDest).forEach(function (k) { ok(!!regScreens[k], 'the screen "' + k + '" exists in the code but is missing from the register: add it (and what is inside it) to the register'); });
// every function line hangs under a screen the register lists
rows.filter(function (r) { return r.l === 2; }).forEach(function (r) { ok(!!regScreens[r.d], 'register line #' + r.n + ' hangs under an unknown screen "' + r.d + '"'); });

// ── the switch, the old menu intact, the screens untouched ──
// CHANGED ON PURPOSE v55.83-AGV (Max 12 Dec 2026: "Turn on the new GUI for everyone ... default to the new with a button on top to bring back
// the old GUI"): every signed-in person (outside accountants never reach the page) may use the switch, it sits on the top bar, and the
// new menu is the default. Was: super admin only, in the left menu, old menu by default.
ok(/const mayUseNewFrame = !!userProfile && userProfile\.role !== 'accountant';/.test(page), 'every signed-in person may use the new-menu switch');
ok(/const newFrameOn = mayUseNewFrame && hubFrame === 'new';/.test(page), 'the new menu is on only for a person who may use the switch AND has not turned it off');
ok(/\{mayUseNewFrame && \(\s*<button type="button" onClick=\{toggleHubFrame\} data-hub-frame="switch"/.test(page) && (page.match(/data-hub-frame="switch"/g) || []).length === 1, 'the switch is drawn once, for a person who may use it');
ok(page.indexOf('data-hub-frame="switch"') > page.indexOf('{/* PRIMARY ROW — brand, treasury net, user, controls */}') && page.indexOf('data-hub-frame="switch"') < page.indexOf('<aside role="navigation"'), 'the switch is on the top bar, not in the left menu');
ok(/newFrameOn \? '↺ Back to the old menu' : '★ Use the new menu'/.test(page) && /'العودة إلى القائمة القديمة'/.test(page), 'it says "Back to the old menu" (in Arabic too), and "Use the new menu" when the old one is on');
ok(/\{newFrameOn && <HubFrameNav /.test(page) && /\{newFrameOn && <HubFrameTabs /.test(page), 'the new menu and its tab strip are drawn only when the new menu is on');
ok(/\{!newFrameOn && \[\s*\{ group: 'OVERVIEW', items: \['dashboard'\] \},\s*\{ group: '🇺🇸 USA FINANCE', items: \['bank', 'accounting'\] \},/.test(page), 'the old menu groups are still there, shown whenever the new menu is off');
ok(/\{ group: 'SYSTEM', items: \['admin', 'ai', 'settings', 'import', 'systemtickets', 'releases'\] \},/.test(page), 'the old menu still lists its SYSTEM group');
ok(/\{!newFrameOn && \(\s*<div className="mb-1">[\s\S]{0,400}NT WAREHOUSE/.test(page), 'the old NT WAREHOUSE block is still there, shown whenever the new menu is off');
// v55.83-AIA: with the old menu the slot carries only the pick made by a tapped phone alert (askFrameSub); the new menu's own pick still
// reaches Accounting only when the new menu is on.
ok(/frameNav=\{newFrameOn\} frameSub=\{newFrameOn \? frameAcctSub : askFrameSub\} onSubChange=\{setAcctSub\}/.test(page), 'Accounting hears the new menu only when it is on');
ok((page.match(/setAskFrameSub\(/g) || []).length === 1 && /if \(newFrameOn\) setFrameAcctSub\(\{ k: 'invoices', n: ask\.n \}\); else setAskFrameSub\(\{ k: 'invoices', n: ask\.n \}\);/.test(page), 'with the old menu, only a tapped phone alert picks an Accounting screen from outside');
ok(/const AccountingNavigation = sub === 'bills' \? 'details' : 'div';/.test(acc) && /\{!props\.frameNav && <AccountingNavigation\b[\s\S]*?\{TAB_GROUPS\.map[\s\S]*?<\/AccountingNavigation>\}/.test(acc), 'the Accounting navigation is hidden only when the new menu replaces it, with collapsible Bills navigation');
ok(/frameSeen\.current = frameN; pickTab\(props\.frameSub\.k\);/.test(acc), 'a pick in the new menu is the same pickTab as a strip button');
ok(!/readFrameChoice\(typeof window|writeFrameChoice\(typeof window/.test(page) && /const frameStorage = \(\) => \{ try \{ return typeof window !== 'undefined' \? window\.localStorage : null; \} catch \(e\) \{ return null; \} \};/.test(page), 'the browser storage is only ever reached through a guarded getter (blocked storage cannot crash the Hub)');
ok(/setHubFrame\(mayUseNewFrame \? readFrameChoice\(frameStorage\(\), true\) : 'old'\)/.test(page), 'a person who may not use the switch never touches the storage and always gets the old menu');
ok(/writeFrameChoice\(frameStorage\(\), next\); setHubFrame\(next\);[\s\S]{0,260}setFrameAcctSub\(null\); setAcctDeepLink\(null\);/.test(page), 'flipping the switch forgets the last Accounting pick of the new menu');
var nav = p('src/components/HubFrameNav.jsx');
ok(/import registry from '\.\.\/lib\/hub-nav-registry\.json';/.test(nav) && /accountingScreenVisible\(tb\.s, ctx\)/.test(nav) && /if \(!top\[tb\.t\]\) \{ return false; \}/.test(nav), 'the new menu is drawn from the registry, through visibleTabs and the Accounting rules');
ok(/if \(tb\.only === 'super_admin' && !isSuper\) \{ return false; \}/.test(nav), 'a line marked super admin only is hidden from everyone else');
// the helpers, run for real
var H = (function () { var names = []; var src = p('src/lib/hub-nav.js').replace(/export function ([a-zA-Z0-9_]+)/g, function (m0, n) { names.push(n); return 'function ' + n; }).replace(/export var ([a-zA-Z0-9_]+)/g, function (m0, n) { names.push(n); return 'var ' + n; });
  var mod = { exports: {} }; new Function('module', src + '\n;module.exports = {' + names.map(function (n) { return n + ': ' + n; }).join(',') + '};')(mod); return mod.exports; })(); // eslint-disable-line no-new-func
var fakeStore = { v: 'new', getItem: function () { return this.v; }, setItem: function (k, v) { this.v = v; } };
ok(H.readFrameChoice(fakeStore, false) === 'old', 'a person who may not use the switch always gets the old menu, whatever their browser remembers');
// CHANGED ON PURPOSE v55.83-AGV: nothing remembered (or blocked storage) = the new menu, the default for everyone; a new key so every computer starts new
ok(H.readFrameChoice(fakeStore, true) === 'new' && H.readFrameChoice(null, true) === 'new' && H.readFrameChoice({ getItem: function () { throw new Error('blocked'); } }, true) === 'new' && H.readFrameChoice({ getItem: function () { return null; } }, true) === 'new', 'the choice is read from the browser; none or blocked = the new menu');
ok(H.FRAME_STORAGE_KEY === 'hub_frame_v2', 'a new key: the old try-out choice is not carried over');
H.writeFrameChoice(fakeStore, 'old'); ok(H.readFrameChoice(fakeStore, true) === 'old', 'turning the switch off is remembered');
var all = H.buildFrameMenu(reg, function () { return true; }); var none = H.buildFrameMenu(reg, function () { return false; });
ok(all.length === reg.groups.length && none.length === 0, 'a person with every screen sees every group; a person with none sees no group');
var onlyBills = H.buildFrameMenu(reg, function (tb) { return tb.s === 'bills'; });
ok(onlyBills.length === 1 && onlyBills[0].screens.length === 1 && onlyBills[0].screens[0].tabs.length === 1, 'a person with only Bills sees one group, one line, one tab');
ok(H.findHome(all, 'accounting:bills').screen.id === 'bills' && H.findHome(all, 'treasury').group.id === 'egypt' && H.findHome(all, 'nope') === null, 'the menu knows where a screen lives');
ok(H.currentDestKey('accounting', 'wires') === 'accounting:wires' && H.currentDestKey('treasury', 'wires') === 'treasury', 'the menu knows which screen is showing');
ok(/version: 'v55\.83-ABG'/.test(p('src/components/WhatsNewWidget.jsx')), 'What\'s New still lists ABG (the badge has moved on with later builds)');

console.log('\nv55.83-ABG nothing lost: ' + Object.keys(codeDest).length + ' screens in the code, ' + rows.length + ' register lines, ' + Object.keys(home).length + ' menu destinations — ' + pass + ' passed, ' + fail + ' failed');
if (fail > 0) { process.exit(1); } console.log('ALL PASS');

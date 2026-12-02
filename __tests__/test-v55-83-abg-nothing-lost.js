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
function p(f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); }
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
while ((m = reR.exec(acc.substring(acc.indexOf('return (\n    <div>\n      <div className="p-3 border-b'))))) { var k0 = m[1] || m[2]; if (accRendered.indexOf(k0) < 0) { accRendered.push(k0); } }
accRendered.forEach(function (k) { ok(accKeys.indexOf(k) >= 0, 'Accounting screen "' + k + '" is rendered but is not in the tabs list'); });

var codeDest = {}; // every destination that exists in the code
topIds.forEach(function (id) { if (id !== 'accounting') { codeDest[id] = 1; } });
accKeys.forEach(function (k) { codeDest['accounting:' + k] = 1; });

// ── the new menu ──
var home = {}; var dup = [];
ok(Array.isArray(reg.groups) && reg.groups.length === 8, 'the new menu has the 8 approved groups (has ' + (reg.groups || []).length + ')');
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
var EGYPT = ['sales', 'quotes', 'customers', 'treasury', 'egyptbank', 'checks', 'debts', 'openaccounts', 'reports', 'warehouse', 'inventory'];
(reg.groups || []).forEach(function (g) {
  g.screens.forEach(function (sc) { sc.tabs.forEach(function (tb) {
    if (g.id === 'egypt') { ok(EGYPT.indexOf(tb.t) >= 0 && !tb.s, 'Egypt group holds only Egypt screens (found ' + tb.t + (tb.s ? ':' + tb.s : '') + ')'); }
    else { ok(EGYPT.indexOf(tb.t) < 0, 'Egypt screen "' + tb.t + '" sits outside the Egypt group (in ' + g.label + ')'); }
  }); });
});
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

console.log('\nv55.83-ABG nothing lost: ' + Object.keys(codeDest).length + ' screens in the code, ' + rows.length + ' register lines, ' + Object.keys(home).length + ' menu destinations — ' + pass + ' passed, ' + fail + ' failed');
if (fail > 0) { process.exit(1); } console.log('ALL PASS');

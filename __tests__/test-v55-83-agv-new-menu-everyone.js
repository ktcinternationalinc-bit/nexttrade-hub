// v55.83-AGV — the new menu for everyone (Max 12 Dec 2026):
//   "Turn on the new GUI for everyone, and with the option to turn back the old ... default to the new with a button on top to bring back
//    the old GUI, and also make sure that the helping screen that shows where all the fields used to be and where they are now ... in a
//    place that people can see right away, and if they click on it, it becomes a pop up ... they could do a search for a certain screen"
//   "at least in the left-hand menu, just put a little bit of Arabic on under it, right in a smaller font and in a lighter font under the
//    English that's on the left-hand menu"
//   "You need to have a specific item on the left-hand menu, specific for tax reporting or something, tax portal ... One-stop shop"
// Checks:
//   1. every group and line of the new menu has its Arabic name, carried into the menu and drawn under the English, smaller and lighter
//   2. the new menu is the default for everyone; the top-bar "Back to the old menu" button; the one-time gold strip (English + Arabic)
//   3. the gold "Where is my screen?" pop-up opens on its search; Arabic names are searchable
//   4. the Tax portal item at the top of the left menu, in both menus, for the people the portal is switched on for
//   node __tests__/test-v55-83-agv-new-menu-everyone.js
var fs = require('fs');
var path = require('path');
var Module = require('module');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 600) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
var ARABIC = /[؀-ۿ]/;

var page = rd('src/app/page.jsx');
var reg = JSON.parse(rd('src/lib/hub-nav-registry.json'));
var H = require(path.join(ROOT, 'src', 'lib', 'hub-nav.js'));

// ── 1. Arabic ──
console.log('1. Arabic under every menu item');
var noAr = [];
reg.groups.forEach(function (g) {
  if (!(typeof g.ar === 'string' && ARABIC.test(g.ar))) { noAr.push(g.id); }
  g.screens.forEach(function (sc) { if (!(typeof sc.ar === 'string' && ARABIC.test(sc.ar))) { noAr.push(g.id + '/' + sc.id); } });
});
check('every group and every line of the new menu has an Arabic name', noAr.length === 0, noAr);
var menu = H.buildFrameMenu(reg, function () { return true; });
var carried = menu.every(function (g) { var rg = reg.groups.filter(function (x) { return x.id === g.id; })[0]; return g.ar === rg.ar && g.screens.every(function (sc) { return sc.ar === rg.screens.filter(function (x) { return x.id === sc.id; })[0].ar; }); });
check('the menu for a person carries the Arabic names', carried);
var onlyBills = H.buildFrameMenu(reg, function (tb) { return tb.s === 'bills'; });
check('a smaller menu still carries them', onlyBills[0].ar === 'أمريكا · الأموال الصادرة' && onlyBills[0].screens[0].ar === 'فواتير الموردين', onlyBills);
check('the Egypt words match the old menu (Treasury = الخزنة, Checks = الشيكات, Debts = المديونية)', /الخزنة/.test(reg.groups.filter(function (g) { return g.id === 'egypt'; })[0].screens.filter(function (s) { return s.id === 'eg_treasury'; })[0].ar) && /الشيكات والمديونية/.test(JSON.stringify(reg)));

var realLoad = Module._load;
Module._load = function (request) {
  if (/use-bank-visibility$/.test(request)) { return { useBankVisibility: function () { return {}; } }; }
  if (/\/WaveHistoryTab$/.test(request)) { return { fetchHistory: function () { return Promise.resolve({}); } }; }
  return realLoad.apply(this, arguments);
};
try {
  var React = require('react'); var server = require('react-dom/server');
  global.React = React; // the menu file uses the automatic JSX runtime (no React import); the test transform needs it in scope
  var Nav = require(path.join(ROOT, 'src', 'components', 'HubFrameNav.jsx'));
  var html = server.renderToStaticMarkup(React.createElement(Nav.default, { menu: menu, current: 'accounting:bills', lastTab: {}, onOpen: function () {} }));
  var arCount = (html.match(/data-hub-frame="ar"/g) || []).length;
  var lines = menu.reduce(function (a, g) { return a + 1 + g.screens.length; }, 0);
  check('the left menu draws an Arabic line under every group and every line (' + lines + ')', arCount === lines, arCount);
  check('the Arabic reads right to left, in Arabic', (html.match(/dir="rtl" lang="ar" data-hub-frame="ar"/g) || []).length === lines);
  var flat = html.replace(/\s/g, '');
  check('smaller than the English line above it (11 px under the 13 px lines), normal weight', /font-size:11px;font-weight:400/.test(flat) && /font-size:13px/.test(flat));
  check('lighter: normal weight, a softer colour (grey under a line, soft gold under a heading, dark on the gold line you are on)', /font-weight:400;line-height:1.35;color:#8b97a6/.test(flat) && /color:#c9a640/.test(flat) && /color:#3d2f00/.test(flat));
  check('the Arabic sits under the English (its own line)', /<span style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Bills<\/span><span dir="rtl" lang="ar" data-hub-frame="ar" style="display:block;/.test(html), html.slice(html.indexOf('>Bills<') - 120, html.indexOf('>Bills<') + 200));
  var tabs = server.renderToStaticMarkup(React.createElement(Nav.HubFrameTabs, { menu: menu, current: 'accounting:bills', onOpen: function () {} }));
  check('the screen heading shows the Arabic name beside the English', /Bills<span dir="rtl" lang="ar" data-hub-frame="ar"/.test(tabs) && tabs.indexOf('فواتير الموردين') > 0);
} catch (e) { check('the left menu renders', false, e && e.stack); }
Module._load = realLoad;

// ── 2. on for everyone, with a way back ──
console.log('2. New menu for everyone, old menu one click away');
check('every signed-in person gets the switch (outside accountants are sent to /tax-pack before the page)', page.indexOf("const mayUseNewFrame = !!userProfile && userProfile.role !== 'accountant';") > 0 && /if \(profile\.role === 'accountant' && typeof window !== 'undefined'\) \{ window\.location\.replace\('\/tax-pack'\); return; \}/.test(page));
check('the new menu is the default', page.indexOf("const [hubFrame, setHubFrame] = useState('new'); // 'old' | 'new'") > 0 && H.readFrameChoice({ getItem: function () { return null; } }, true) === 'new');
check('"Back to the old menu" is remembered on that computer', (function () { var st = { v: null, getItem: function () { return this.v; }, setItem: function (k, v) { this.k = k; this.v = v; } }; H.writeFrameChoice(st, 'old'); var a = H.readFrameChoice(st, true); H.writeFrameChoice(st, 'new'); return a === 'old' && H.readFrameChoice(st, true) === 'new' && st.k === 'hub_frame_v2'; })());
var swAt = page.indexOf('data-hub-frame="switch"');
check('the switch is a top-bar button for everyone who may use it, not inside the left menu', swAt > 0 && swAt < page.indexOf('<aside role="navigation"') && /\{mayUseNewFrame && \(\s*<button type="button" onClick=\{toggleHubFrame\} data-hub-frame="switch"/.test(page));
check('the old super-admin-only switch in the left menu is gone', page.indexOf('New menu: OFF · tap to try it') < 0 && page.indexOf('Only you (super admin) see this switch.') < 0);
check('the old menu itself is untouched (shown whenever the new one is off)', /\{!newFrameOn && \[\s*\{ group: 'OVERVIEW', items: \['dashboard'\] \},/.test(page));
var tipAt = page.indexOf('data-hub-frame="tip"');
check('the one-time gold strip: English and Arabic, both buttons named, closed once = gone', tipAt > 0 && /\{newFrameOn && menuTipOpen && \(/.test(page) && page.indexOf('The Hub has a new menu.') > tipAt && page.indexOf('«أين شاشتي؟»') > tipAt && page.indexOf('«العودة إلى القائمة القديمة»') > tipAt && /onClick=\{closeMenuTip\}/.test(page) && /st\.setItem\(MENU_TIP_KEY, 'seen'\)/.test(page) && H.MENU_TIP_KEY === 'hub_newmenu_tip_v1');
check('the strip reads storage only through the guarded getter, and blocked storage never shows it', /try \{ const st = frameStorage\(\); setMenuTipOpen\(!!st && st\.getItem\(MENU_TIP_KEY\) !== 'seen'\); \} catch \(e\) \{ setMenuTipOpen\(false\); \}/.test(page));

// ── 3. Where is my screen? ──
console.log('3. "Where is my screen?" opens on its search');
var tpl = rd('scripts/menu-guide-template.html');
check('the search comes first in the guide (before the old → new drawing)', tpl.indexOf('<section class="band" id="find">') > 0 && tpl.indexOf('<section class="band" id="find">') < tpl.indexOf('<section class="band" id="map"') && /<nav class="nav" aria-label="Sections"><a href="#find">Find a screen<\/a>/.test(tpl));
check('the guide puts the typing in its search box when the Hub asks (only from the Hub window around it)', /e\.source !== window\.parent \|\| !e\.data \|\| e\.data\.type !== 'hub-guide-find'/.test(tpl) && /qEl\.focus\(\);/.test(tpl));
var comp = rd('src/components/MenuGuideButton.jsx');
check('the Hub asks for the search box once the guide has loaded', /onLoad=\{onFrameLoad\}/.test(comp) && /f\.contentWindow\.postMessage\(\{ type: 'hub-guide-find' \}, '\*'\)/.test(comp));
check('Arabic names are searchable and shown with the new place', /\(d\.nwAr \|\| \[\]\)\.join\(' '\)/.test(tpl) && /arRoute\(d\)/.test(tpl));
var data = JSON.parse(rd('src/lib/menu-guide-data.json'));
var noArDest = data.dests.filter(function (d) { return d.nw && !(Array.isArray(d.nwAr) && d.nwAr.length === 2 && ARABIC.test(d.nwAr[1])); });
check('every screen with a place in the new menu has its Arabic place in the guide', noArDest.length === 0, noArDest.map(function (d) { return d.key; }));
check('the guide says the new menu is on for everyone, and how to get the old one back', data.newMenuSuperOnly === false && /The new menu is on for everyone\./.test(tpl) && /Back to the old menu/.test(tpl));

// ── 4. Tax portal ──
console.log('4. Tax portal item in the left menu');
var D = require(path.join(ROOT, 'src', 'lib', 'tax-portal-door.js'));
check('it opens the Accounting portal (/tax-pack)', D.TAX_PORTAL_HREF === '/tax-pack' && /<a href=\{TAX_PORTAL_HREF\} data-hub-frame="tax-portal"/.test(page));
check('the super admin always sees it', D.mayOpenTaxPortal(true, {}) === true);
check('nobody else sees it without a portal switch', D.mayOpenTaxPortal(false, {}) === false && D.mayOpenTaxPortal(false, null) === false && D.mayOpenTaxPortal(false, { 'tax_pack.view': true }) === false && D.mayOpenTaxPortal(false, { 'tax_pack.company.ktc': true }) === false);
check('Reports (View + a company) shows it', D.mayOpenTaxPortal(false, { 'tax_pack.view': true, 'tax_pack.company.rtm': true }) === true);
var accA = require(path.join(ROOT, 'src', 'lib', 'accountant-access.js'));
var oneArea = {}; oneArea[accA.accountantPerm('statements', 'nextrade')] = true;
var oneSales = {}; oneSales[accA.accountantPerm('sales', 'ktc')] = true;
check('one portal area for one company shows it (bank statements, sales, …)', D.mayOpenTaxPortal(false, oneArea) === true && D.mayOpenTaxPortal(false, oneSales) === true);
check('a switch set to anything but true does not count', (function () { var x = {}; x[accA.accountantPerm('bank', 'ktc')] = 'yes'; return D.mayOpenTaxPortal(false, x) === false; })());
var doorAt = page.indexOf('data-hub-frame="tax-portal"');
var asideAt = page.indexOf('<aside role="navigation"');
var oldMenuAt = page.indexOf('{!newFrameOn && [');
var newMenuAt = page.indexOf('{newFrameOn && <HubFrameNav ');
check('it sits at the top of the left menu, above both the new menu and the old one (shown in both)', doorAt > asideAt && doorAt < newMenuAt && doorAt < oldMenuAt && page.slice(asideAt, doorAt).indexOf('newFrameOn') < 0);
check('it says "Tax portal", what is inside, and the Arabic', page.indexOf('🧾 Tax portal') > doorAt && page.indexOf('Taxes, reports, books: all in one') > doorAt && page.indexOf('بوابة الضرائب والمحاسبة') > doorAt);
check('drawn only for the people the portal is switched on for', /\{mayOpenTaxPortal\(isSuperAdmin, modulePerms\) && \(\s*<div className="px-3 pb-2">\s*<a href=\{TAX_PORTAL_HREF\}/.test(page));

console.log('\nv55.83-AGV new menu for everyone: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { process.exitCode = 1; }

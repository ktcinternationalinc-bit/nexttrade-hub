// Help · New menu guide (Max 11 Dec 2026: "a help button ... right on the top thing, that they can open it up and see exactly
// what's going on" — view it or download it). This test keeps the guide true:
//   1. the guide files are exactly what scripts/build-menu-guide.js makes from today's code (else: run it again)
//   2. every screen of the code and every line of the new menu is in the guide, with one home, a click path and a who rule —
//      and the check really fails when a screen is missing
//   3. the page is safe to show (the data cannot close its script block; scripts only, closed off from the Hub)
//   4. the "? HELP" button sits in the top bar for everyone, with the old menu and the new one; the guide loads only on a click
//   5. nothing but screen and switch names (the repo is public)
//   node __tests__/test-menu-guide-fresh.js
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var Module = require('module');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 600) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }

var gen = require(path.join(ROOT, 'scripts', 'build-menu-guide.js'));

// ── 1. fresh ──
console.log('1. The guide files match the code');
var built = null;
try { built = gen.buildGuide(ROOT); check('the generator reads today\'s menu code', true); } catch (e) { check('the generator reads today\'s menu code', false, e.message); }
var data = JSON.parse(rd('src/lib/menu-guide-data.json'));
if (built) {
  check('src/lib/menu-guide-data.json is up to date (else run: node scripts/build-menu-guide.js)', gen.dataText(built) === rd('src/lib/menu-guide-data.json'));
  check('src/lib/menu-guide-template.js is up to date (else run: node scripts/build-menu-guide.js)', gen.templateModule(ROOT) === rd('src/lib/menu-guide-template.js'));
}
check('the generator found no problems', Array.isArray(data.problems) && data.problems.length === 0, data.problems);

// ── 2. complete ──
console.log('2. Every screen is in the guide');
var page = rd('src/app/page.jsx');
var registry = JSON.parse(rd('src/lib/hub-nav-registry.json'));
// read on their own here, not through the generator
var tabsBlock = page.slice(page.indexOf('const TABS = ['), page.indexOf('\n];', page.indexOf('const TABS = [')));
var topIds = []; tabsBlock.replace(/\{\s*id:\s*'([^']+)'/g, function (m, id) { if (id !== 'accounting') { topIds.push(id); } return m; });
var navVis = rd('src/lib/accounting-nav-visibility.js');
var akeysSrc = navVis.slice(navVis.indexOf('export var ACCOUNTING_KEYS = [') + 'export var ACCOUNTING_KEYS = '.length, navVis.indexOf('];', navVis.indexOf('export var ACCOUNTING_KEYS = [')) + 1);
var akeys = (new Function('return ' + akeysSrc))();
var codeKeys = topIds.concat(akeys.map(function (k) { return 'accounting:' + k; }));
var menuKeys = []; var homeCount = {};
registry.groups.forEach(function (g) { g.screens.forEach(function (sc) { sc.tabs.forEach(function (tb) {
  var k = tb.s ? 'accounting:' + tb.s : tb.t; menuKeys.push(k); homeCount[k] = (homeCount[k] || 0) + 1;
}); }); });

// the check itself, so it can be shown to fail
function missingFromGuide(d) {
  var have = {}; (d.dests || []).forEach(function (x) { have[x.key] = x; });
  var out = [];
  codeKeys.concat(menuKeys).forEach(function (k) { if (!have[k] && out.indexOf(k) < 0) { out.push(k); } });
  return out;
}
check('found the screens in the code (' + codeKeys.length + ') and the new menu lines (' + menuKeys.length + ')', topIds.length > 20 && akeys.length > 20 && menuKeys.length > 40, [topIds.length, akeys.length, menuKeys.length]);
check('every screen in the code and every new menu line is in the guide', missingFromGuide(data).length === 0, missingFromGuide(data));
var copy = JSON.parse(JSON.stringify(data)); var dropped = copy.dests.splice(7, 1)[0];
check('the check fails when a screen is missing from the guide (took out "' + dropped.key + '")', missingFromGuide(copy).length === 1 && missingFromGuide(copy)[0] === dropped.key, missingFromGuide(copy));
check('the guide has no screen the code does not have', data.dests.every(function (d) { return codeKeys.indexOf(d.key) >= 0; }), data.dests.filter(function (d) { return codeKeys.indexOf(d.key) < 0; }).map(function (d) { return d.key; }));
check('each screen has exactly one place in the new menu', menuKeys.every(function (k) { return homeCount[k] === 1; }), Object.keys(homeCount).filter(function (k) { return homeCount[k] !== 1; }));
var badWho = data.dests.filter(function (d) { return !d.who || /not described/.test(d.who) || ['all', 'sw', 'sa'].indexOf(d.whoKind) < 0; });
check('each screen says who can open it', badWho.length === 0, badWho.map(function (d) { return d.key; }));
var badPath = data.dests.filter(function (d) { return (d.flag !== 'new-only' && !(d.old && d.old.length >= 2)) || (d.flag !== 'old-only' && !(d.nw && d.nw.length >= 2)) || !d.name; });
check('each screen has its old click path and its new one (unless it is only in one menu)', badPath.length === 0, badPath.map(function (d) { return d.key; }));
var newOnly = data.dests.filter(function (d) { return d.flag === 'new-only'; });
check('screens only in the new menu are super admin only (' + newOnly.map(function (d) { return d.key; }).join(', ') + ')', newOnly.every(function (d) { return d.whoKind === 'sa'; }), newOnly);
check('no screen is lost: none is only in the old menu', data.dests.every(function (d) { return d.flag !== 'old-only'; }));
check('the new menu groups in the guide are the registry\'s', JSON.stringify(data.newMenu.map(function (g) { return g.id; })) === JSON.stringify(registry.groups.map(function (g) { return g.id; })));
check('the guide knows whether the new menu is still behind the super admin\'s switch', data.newMenuSuperOnly === (page.indexOf("const mayUseNewFrame = userProfile?.role === 'super_admin';") >= 0));
check('the inside-a-screen search has the register lines', Array.isArray(data.inside) && data.inside.length > 500 && data.inside.every(function (r) { return r.d && r.t; }), data.inside.length);

// ── 3. the page ──
console.log('3. The page is safe to show');
var tplMod = require(path.join(ROOT, 'src', 'lib', 'menu-guide-template.js'));
var lib = require(path.join(ROOT, 'src', 'lib', 'menu-guide.js'));
var tpl = tplMod.MENU_GUIDE_TEMPLATE;
check('the page holds __DATA__ exactly once', tpl.split('__DATA__').length === 2);
var nasty = JSON.parse(JSON.stringify(data)); nasty.dests[0].name = '</script><script>alert(1)</script>$&$1' + String.fromCharCode(0x2028);
var htmlP = lib.guideHtml(tpl, nasty, 'person', ['dashboard', 'accounting:bills']);
var dataBlock = htmlP.slice(htmlP.indexOf('<script type="application/json" id="data">') + 42, htmlP.indexOf('</script>', htmlP.indexOf('<script type="application/json" id="data">')));
var parsed = null; try { parsed = JSON.parse(dataBlock); } catch (e) { parsed = null; }
check('text in the data cannot close its script block, and $ patterns stay as typed', parsed && parsed.dests[0].name === nasty.dests[0].name && dataBlock.indexOf('</') < 0, dataBlock.slice(0, 120));
check('a person: the whole map, with their screens marked', parsed && parsed.viewer === 'person' && JSON.stringify(parsed.mine) === '["dashboard","accounting:bills"]' && parsed.dests.length === data.dests.length);
var parsedS = JSON.parse((function (h) { var i = h.indexOf('<script type="application/json" id="data">') + 42; return h.slice(i, h.indexOf('</script>', i)); })(lib.guideHtml(tpl, data, 'super', ['dashboard'])));
check('the super admin: the whole map, nothing marked or hidden', parsedS.viewer === 'super' && parsedS.mine === null && parsedS.dests.length === data.dests.length);
check('the data handed in is not changed', data.viewer === undefined && data.mine === undefined);
var threw = false; try { lib.guideHtml('<html>no slot</html>', data, 'super', []); } catch (e) { threw = true; }
check('a page without the data slot is refused', threw);
var scripts = []; tpl.replace(/<script>([\s\S]*?)<\/script>/g, function (m, s) { scripts.push(s); return m; });
var compiles = scripts.length > 0 && scripts.every(function (s) { try { new vm.Script(s); return true; } catch (e) { return false; } });
check('the page script compiles', compiles, scripts.length);
check('the page takes the ✓ list only from the Hub window around it', /e\.source !== window\.parent/.test(tpl) && /'hub-guide-mine'/.test(tpl));
check('in-page links scroll inside the page (in the frame a plain #link would load another page into it)', /closest\('a\[href\^="#"\]'\)/.test(tpl) && /e\.preventDefault\(\);\s*\n?\s*if \(t\) t\.scrollIntoView/.test(tpl.replace(/\r/g, '')) && !/<form/i.test(tpl) && (tpl.match(/href="(?!#|https:\/\/fonts\.googleapis\.com)/g) || []).length === 0);
check('the page stores nothing and calls no server', !/localStorage|sessionStorage|fetch\(|XMLHttpRequest|document\.cookie/.test(tpl));
var menu = [{ id: 'g', label: 'G', screens: [{ id: 's', label: 'S', tabs: [{ t: 'accounting', s: 'bills' }, { t: 'treasury' }] }, { id: 's2', label: 'S2', tabs: [{ t: 'treasury' }, { t: 'dashboard' }] }] }];
check('the screens a person can open come from their menu (same names as the menu)', JSON.stringify(lib.mineKeys(menu)) === '["accounting:bills","dashboard","treasury"]', lib.mineKeys(menu));

// ── 4. the button ──
console.log('4. The Help button');
var imp = "import MenuGuideButton from '../components/MenuGuideButton';";
check('page.jsx imports the button', page.indexOf(imp) >= 0);
var lineAt = page.indexOf('<MenuGuideButton visibleTabs={visibleTabs} user={user} userProfile={userProfile} modulePerms={modulePerms} isSuperAdmin={isSuperAdmin} />');
check('page.jsx shows the button once, with the menu\'s own rules passed in', lineAt > 0 && page.split('<MenuGuideButton').length === 2);
var rowAt = page.indexOf('{/* PRIMARY ROW — brand, treasury net, user, controls */}');
var searchAt = page.indexOf('{/* Global search — terminal command convention */}');
// CHANGED ON PURPOSE v55.83-AGV: the old/new menu switch sits between the guide button and Search (Max 12 Dec 2026: "a button on top")
var between = page.slice(lineAt, searchAt);
check('it is in the top bar, just before the menu switch and Search', rowAt > 0 && rowAt < lineAt && lineAt < searchAt && between.length < 2600 && between.indexOf('data-hub-frame="switch"') > 0 && between.split('<button').length === 2);
var headerStart = page.lastIndexOf('<header', rowAt) >= 0 ? page.lastIndexOf('<header', rowAt) : rowAt;
check('it is there with the old menu and with the new one (no menu switch around it)', page.slice(headerStart, lineAt).indexOf('newFrameOn') < 0 && page.slice(headerStart, lineAt).indexOf('mayUseNewFrame') < 0);
var comp = rd('src/components/MenuGuideButton.jsx');
check('the guide loads only when the button is clicked (its own download, not part of every page load)', /import\('\.\.\/lib\/menu-guide-data\.json'\)/.test(comp) && /import\('\.\.\/lib\/menu-guide-template'\)/.test(comp) && !/import [^;]*from '\.\.\/lib\/menu-guide-(data|template)/.test(comp));
check('the guide is drawn closed off from the Hub: scripts only', /sandbox="allow-scripts"/.test(comp) && !/allow-same-origin/.test(comp));
check('Download saves Hub-menu-guide.html', lib.GUIDE_FILE_NAME === 'Hub-menu-guide.html' && /a\.download = GUIDE_FILE_NAME/.test(comp));
check('the button sends the ✓ list the page listens for', /type: 'hub-guide-mine'/.test(comp));
check('Esc inside the guide: the page asks the Hub to close (only when it sits in a frame); the search box clears first', /if \(window\.parent !== window\) window\.parent\.postMessage\(\{ type: 'hub-guide-close' \}, '\*'\)/.test(tpl) && /e\.target === qEl && qEl\.value/.test(tpl));
check('the Hub closes only on a request from its own guide frame (checked by the sending window)', /e\.source === f\.contentWindow && e\.data && e\.data\.type === 'hub-guide-close'/.test(comp) && /removeEventListener\('message', msg\)/.test(comp));
check('the super admin is never given a smaller map', /isSuper \? 'super' : 'person'/.test(comp));

// render it (stand-ins for the menu hook, which talks to the server)
var realLoad = Module._load;
var menuSeen = null;
Module._load = function (request) {
  if (/\/HubFrameNav$/.test(request)) { return { useHubFrameMenu: function (o) { menuSeen = o; return o.enabled ? menu : []; } }; }
  return realLoad.apply(this, arguments);
};
try {
  var React = require('react'); var server = require('react-dom/server');
  var C = require(path.join(ROOT, 'src', 'components', 'MenuGuideButton.jsx'));
  var b = server.renderToStaticMarkup(React.createElement(C.default, { visibleTabs: [], user: { id: 'u' }, userProfile: { role: 'team' }, modulePerms: {} }));
  // CHANGED ON PURPOSE v55.83-AGV (Max 12 Dec 2026: "in a place that people can see right away"): solid gold "Where is my screen?", Arabic under it
  check('the button reads "Where is my screen?" (and أين شاشتي؟), black on solid gold', /Where is my screen\?/.test(b) && /أين شاشتي؟/.test(b) && /background:#f5b800/.test(b.replace(/\s/g, '')) && /color:#000000/.test(b.replace(/\s/g, '')), b);
  check('closed, nothing else is drawn', b.indexOf('iframe') < 0 && b.indexOf('dialog') < 0);
  var w = server.renderToStaticMarkup(React.createElement(C.GuideWindow, { visibleTabs: [], user: { id: 'u' }, userProfile: { role: 'team' }, modulePerms: {}, onClose: function () {} }));
  check('open: the guide window, its title, Download and Close', /role="dialog"/.test(w) && /WHERE IS MY SCREEN\?/.test(w) && /DOWNLOAD/.test(w) && /CLOSE/.test(w) && /Loading the guide/.test(w));
  check('a person\'s menu is worked out with the menu\'s own rules', menuSeen && menuSeen.enabled === true);
  check('a person is told about the ✓', /A ✓ marks the screens you can open/.test(w));
  server.renderToStaticMarkup(React.createElement(C.GuideWindow, { visibleTabs: [], user: { id: 'u' }, userProfile: { role: 'super_admin' }, isSuperAdmin: true, modulePerms: {}, onClose: function () {} }));
  check('the super admin: no menu work needed (sees everything)', menuSeen && menuSeen.enabled === false);
  check('no near-white text on white: the window is black', /background:#000/.test(w.replace(/\s/g, '')) && !/background:#fff/i.test(w.replace(/\s/g, '')));
} catch (e) { check('the button renders', false, e && e.stack); }
Module._load = realLoad;

// ── 5. public repo ──
console.log('5. Screen and switch names only');
var all = rd('src/lib/menu-guide-data.json') + tpl;
check('no e-mail addresses', !/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(all), (all.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/g) || []).slice(0, 5));
check('no account-like numbers (7+ digits)', !/\d{7,}/.test(all), (all.match(/\d{7,}/g) || []).slice(0, 5));
check('no dates or versions that would make the guide stale', !/20\d\d-\d\d-\d\d/.test(rd('src/lib/menu-guide-data.json')) && !/v55\.83-/.test(all));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

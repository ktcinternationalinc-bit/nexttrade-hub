// v55.83-ABP — Hub rebuild step 2: the new look (true black, square edges) for the Team and Set-up areas, behind the super admin's switch.
// What this proves:
//   1. EVERY rule of the new-look style sheet starts with [data-hub-look="black"]: with no mark on the page, the sheet changes nothing.
//   2. The mark is set in ONE place (the content area), only from frameLookFor, which needs the new menu to be ON.
//   3. frameLookFor, run for real over the whole menu: the look shows on the rolled-out areas only, never with the switch off,
//      and never on an Accounting screen (those wait for the Accounting pass).
//   4. The old skin (globals.css) is untouched by this build, and white-paper screens stay paper.
var fs = require('fs');
var path = require('path');
var pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; } else { fail++; console.log('  FAIL: ' + m); } }
function p(f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n'); }

var SCOPE = '[data-hub-look="black"]';
var css = p('src/app/hub-look.css');
var page = p('src/app/page.jsx');
var layout = p('src/app/layout.jsx');
var globals = p('src/app/globals.css');
var reg = JSON.parse(p('src/lib/hub-nav-registry.json'));

// ── 1. every rule is scoped ──
var bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
ok(!/@import|@font-face|@keyframes/.test(bare), 'the look sheet loads nothing and defines no animation of its own (those would not be scoped)');
// walk the sheet: collect the selector text in front of every "{" that opens a style rule (an @media block only wraps rules)
var rules = []; var buf = ''; var depth = 0; var inMedia = 0;
var quote = '';
for (var i = 0; i < bare.length; i++) {
  var ch = bare[i];
  if (quote) { if (depth === 0) { buf += ch; } if (ch === quote) { quote = ''; } continue; }
  if (ch === '"' || ch === "'") { quote = ch; if (depth === 0) { buf += ch; } continue; }
  if (ch === '{') {
    var head = buf.trim(); buf = '';
    if (/^@media/.test(head)) { inMedia++; continue; }
    rules.push(head); depth++; continue;
  }
  if (ch === '}') { if (depth > 0) { depth--; } else if (inMedia > 0) { inMedia--; } buf = ''; continue; }
  if (depth === 0) { buf += ch; }
}
// split a selector list on the commas that are not inside ( ) or [ ]
function splitSel(s) { var out = []; var cur = ''; var d = 0; var q = ''; for (var j = 0; j < s.length; j++) { var c = s[j]; if (q) { cur += c; if (c === q) { q = ''; } continue; } if (c === '"' || c === "'") { q = c; cur += c; continue; } if (c === '(' || c === '[') { d++; } if (c === ')' || c === ']') { d--; } if (c === ',' && d === 0) { out.push(cur.trim()); cur = ''; } else { cur += c; } } if (cur.trim()) { out.push(cur.trim()); } return out; }
var sels = []; rules.forEach(function (r) { splitSel(r).forEach(function (s) { sels.push(s); }); });
ok(rules.length >= 60 && sels.length >= 80, 'the look sheet was read (' + rules.length + ' rules, ' + sels.length + ' selectors)');
var unscoped = sels.filter(function (s) { return s.indexOf(SCOPE) !== 0; });
ok(unscoped.length === 0, 'every selector starts with ' + SCOPE + ' (not scoped: ' + unscoped.slice(0, 3).join(' ; ') + ')');
sels.forEach(function (s) { ok(s.indexOf(SCOPE) === 0, 'scoped: ' + s.slice(0, 80)); });
ok(sels.every(function (s) { return !/^\[data-hub-look="black"\]\s*,/.test(s) && !/(^|\s)(html|body|:root)(\s|$|,)/.test(s); }), 'no rule reaches the page body or the root');
// a deliberately wrong sheet must be caught by the same walk
(function () { var bad = splitSel('.bg-white, [data-hub-look="black"] .x'); ok(bad.length === 2 && bad[0].indexOf(SCOPE) !== 0, 'the check bites: an unscoped selector in a list is seen'); })();
(function () { var one = splitSel('[data-hub-look="black"] :is(.a, .b):not([class*=" w-"]) > :not([class^="bg-"]), [data-hub-look="black"] .c'); ok(one.length === 2, 'commas inside :is( ) and [ ] do not split a selector'); })();

(function () { var tricky = splitSel('[data-hub-look="black"] [title="("], .bg-white'); ok(tricky.length === 2 && tricky[1] === '.bg-white', 'a bracket inside quotes cannot hide an unscoped selector'); })();
ok(!/content\s*:/.test(bare), 'the look sheet writes no generated text (nothing that could hide a rule from this check)');
// fixes from the independent review, 3 Dec
ok(bare.indexOf('backdrop-filter') < 0, 'the look does not touch the old skin\'s backdrop filter (it keeps a pop-up drawn inside its card)');
ok((bare.match(/ > :not\(\[class\*=" bg-"\]\):not\(\[class\^="bg-"\]\)(?!:not\(input, select, textarea\))/g) || []).length === 0 && /\.text-white:not\(\[class\*=" bg-"\]\):not\(\[class\^="bg-"\]\):not\(input, select, textarea\)/.test(bare) && /\*:not\(input, select, textarea\) \{ color: #000000 !important; \}/.test(bare), 'a box you type or pick in never takes the dark ink of a coloured block (no black text in a black box)');
ok(/button:is\(\.bg-slate-700, \.bg-slate-800, \.bg-slate-900\)\.text-white \{ background: #ffffff !important; color: #000000 !important;/.test(bare), 'the picked tab is a solid white block, unlike the ones not picked');
ok(/\.peer:checked ~ \[class\*="peer-checked:bg-"\] \{ background: var\(--hl-gold\) !important; \}/.test(bare), 'a switch that is ON still shows it');
ok(/button:disabled \{ filter: grayscale\(1\) !important; opacity: 0\.45 !important;/.test(bare), 'a button that is switched off looks switched off');
ok(/@media print \{\n  \[data-hub-look="black"\] :is\(\.bg-white, \.bg-slate-50\):not\(\.nt-paper\):not\(\.hl-none\) \{ background: #ffffff/.test(css), 'the print rule out-ranks the panel rule');

ok(/:is\(button, a\)\[class\*="bg-gradient-to-"\]\.text-white \{[^}]*var\(--hl-gold\)/.test(bare) && /\[class\*="bg-gradient-to-"\]\.text-white:not\(button\):not\(a\) \{[^}]*var\(--hl-panel-2\)[^}]*color: #ffffff/.test(bare), 'a coloured header band stays a dark band with white text (its pale sub-lines stay readable); only a button becomes the gold block');
ok(/\.hover\\:bg-amber-300,/.test(bare) && /\.hover\\:bg-sky-200,/.test(bare), 'no light hover colour is left to put bright text on a pale block');

// ── 2. the mark is set in one place, from one function ──
ok(/^import '\.\/globals\.css';\nimport '\.\/hub-look\.css';/.test(layout), 'the look sheet loads right after the old skin');
ok(globals.indexOf('data-hub-look') < 0 && globals.indexOf('hub-look') < 0, 'the old skin (globals.css) does not know about the new look');
ok((page.match(/data-hub-look/g) || []).length === 1 && /<main role="main" aria-label="Content area" data-hub-look=\{hubLook \|\| undefined\} className=/.test(page), 'the mark is put on the content area, once, and is absent when there is no look');
ok(/const hubLook = frameLookFor\(frameMenu, frameCurrent, newFrameOn\);/.test(page), 'the look is decided by frameLookFor, from the new menu and whether it is ON');
// CHANGED ON PURPOSE v55.83-AGV (Max 12 Dec 2026: "Turn on the new GUI for everyone"): the switch is for every signed-in person, new menu by default
ok(/const newFrameOn = mayUseNewFrame && hubFrame === 'new';/.test(page) && /const mayUseNewFrame = !!userProfile && userProfile\.role !== 'accountant';/.test(page), 'the switch is for everyone signed in (not outside accountants)');
ok(/\{newFrameOn && <link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2\?family=Inter[^"]*Space\+Grotesk[^"]*" \/>\}/.test(page), 'the two extra fonts are fetched only when the new menu is ON');
// nothing else in the app sets the mark
(function () {
  var hits = [];
  function walk(d) { fs.readdirSync(d).forEach(function (n) { var f = path.join(d, n); var st = fs.statSync(f); if (st.isDirectory()) { walk(f); } else if (/\.(jsx?|tsx?)$/.test(n) && fs.readFileSync(f, 'utf8').indexOf('data-hub-look') >= 0) { hits.push(path.relative(path.join(__dirname, '..'), f).replace(/\\/g, '/')); } }); }
  walk(path.join(__dirname, '..', 'src'));
  // + the Invoices try-out screen (5 Dec 2026): a super-admin-only consolidation that always shows in the new look inside
  // its own box (Accounting screens otherwise wait for the Accounting pass). Any OTHER file setting the mark still fails.
  // + My day: Out of the ordinary (5 Dec 2026), the same kind of super-admin-only try-out screen with the look on its own box.
  // + the new Invoices and the USA overview (30 Dec 2026): two more super-admin-only try-out screens, each in the new look inside its own box.
  ok(hits.length === 5 && hits[0] === 'src/app/page.jsx' && hits[1] === 'src/components/InvoicesMergedTab.jsx' && hits[2] === 'src/components/InvoicesProTab.jsx' && hits[3] === 'src/components/MyDaySuperTab.jsx' && hits[4] === 'src/components/UsaOverviewTab.jsx', 'only page.jsx and the super-admin try-out screens (Invoices, new Invoices, Out of the ordinary, USA overview) set the mark (found in: ' + hits.join(', ') + ')');
  ok(/<div data-hub-look="black" style=\{\{ background: '#000000'/.test(p('src/components/InvoicesMergedTab.jsx')), 'the Invoices try-out screen sets the mark once, on its own box');
  ok(/<div data-hub-look="black" style={{ background: '#000000'/.test(p('src/components/MyDaySuperTab.jsx')) && p('src/components/MyDaySuperTab.jsx').split('data-hub-look').length === 2, 'the Out of the ordinary try-out sets the mark once, on its own box');
})();

// ── 3. frameLookFor, run for real ──
var H = (function () { var names = []; var src = p('src/lib/hub-nav.js').replace(/export function ([a-zA-Z0-9_]+)/g, function (m0, n) { names.push(n); return 'function ' + n; }).replace(/export var ([a-zA-Z0-9_]+)/g, function (m0, n) { names.push(n); return 'var ' + n; });
  var mod = { exports: {} }; new Function('module', src + '\n;module.exports = {' + names.map(function (n) { return n + ': ' + n; }).join(',') + '};')(mod); return mod.exports; })(); // eslint-disable-line no-new-func
ok(JSON.stringify(H.HUB_LOOK_AREAS) === JSON.stringify(['team', 'setup', 'egypt']), 'the look is rolled out to Team, Set-up and Egypt only (widening it is a build of its own)');
var groupIds = reg.groups.map(function (g) { return g.id; });
ok(H.HUB_LOOK_AREAS.every(function (a) { return groupIds.indexOf(a) >= 0; }), 'every rolled-out area is a real group of the new menu');
var menu = H.buildFrameMenu(reg, function () { return true; });
var seen = { black: 0, plain: 0, held: 0 };
menu.forEach(function (g) { g.screens.forEach(function (sc) { sc.tabs.forEach(function (tb) {
  var key = H.destKey(tb); var inArea = H.HUB_LOOK_AREAS.indexOf(g.id) >= 0; var isAcct = !!tb.s;
  var want = inArea && !isAcct ? 'black' : null;
  ok(H.frameLookFor(menu, key, true) === want, g.id + ' / ' + key + ': look is ' + (want || 'the old one') + ' with the switch ON');
  ok(H.frameLookFor(menu, key, false) === null, g.id + ' / ' + key + ': the old look with the switch OFF');
  if (want) { seen.black++; } else if (inArea) { seen.held++; } else { seen.plain++; }
}); }); });
ok(seen.black >= 23 && seen.plain >= 30 && seen.held === 4, 'the sweep covered rolled-out screens (' + seen.black + '), screens not rolled out (' + seen.plain + ') and the 4 Accounting set-up screens held back (' + seen.held + ')');
['tickets', 'comms', 'dailylog', 'crm', 'sourcing', 'settings', 'admin', 'import', 'releases', 'systemtickets', 'ai', 'sales', 'quotes', 'customers', 'treasury', 'egyptbank', 'checks', 'debts', 'reports', 'warehouse', 'inventory'].forEach(function (k) { ok(H.frameLookFor(menu, k, true) === 'black', k + ' has the new look'); });
['dashboard', 'accounting:bills', 'accounting:invoices', 'accounting:company', 'accounting:audit', 'accounting:customers', 'ntwarehouse', 'openaccounts', 'calendar', 'customs', 'shipping'].forEach(function (k) { ok(H.frameLookFor(menu, k, true) === null, k + ' keeps the old look for now'); });
ok(H.frameLookFor(menu, 'no-such-screen', true) === null && H.frameLookFor([], 'tickets', true) === null && H.frameLookFor(null, 'tickets', true) === null, 'an unknown screen, or a person whose menu has no such screen, gets the old look');
// a person who cannot see Tickets has no Tickets line, so no look can attach to it
var noTeam = H.buildFrameMenu(reg, function (tb) { return tb.t !== 'tickets'; });
ok(H.frameLookFor(noTeam, 'tickets', true) === null && H.frameLookFor(noTeam, 'comms', true) === 'black', 'the look follows the person\'s own menu');

// ── 4. paper stays paper; the old skin's light controls are left alone ──
ok(/\[data-hub-look="black"\] \.bg-white:not\(\.nt-paper\),\n\[data-hub-look="black"\] \.bg-slate-50:not\(\.nt-paper\) \{/.test(css), 'a white-paper panel (.nt-paper) is not repainted');
ok(/\[data-hub-look="black"\] :is\(input, textarea, select\):not\(\.nt-light\) \{/.test(css), 'a light control on paper (.nt-light) is not repainted');
ok(/\[data-hub-look="black"\] \.nt-paper :is\(\.text-slate-500, \.text-slate-400, \.text-slate-300\) \{ color: #475569 !important; \}/.test(css), 'grey text on paper stays dark');
ok(/@media print \{\n  \[data-hub-look="black"\]/.test(css), 'printing still prints black on white');

// ── release marks ──
ok(/version: 'v55\.83-ABP'/.test(p('src/components/WhatsNewWidget.jsx')), 'What\'s New still lists ABP, the build that brought the look (the badge moves on with later builds)');
ok(/:is\(\.text-amber-700, \.text-amber-800, \.text-amber-900, \.text-yellow-800, \.text-yellow-900, \.text-orange-700\) \{ color: #ffd58a !important; \}/.test(bare) && /\.nt-paper :is\(\.text-amber-500,[^{]*\) \{ color: #92400e !important; \}/.test(bare), 'dark amber words are readable on black, and stay dark on white paper');

console.log('\nv55.83-ABP look scope: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

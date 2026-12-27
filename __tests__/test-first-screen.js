// What a person sees while the Hub opens — v55.83-ALE.
// Max 27 Dec 2026: "WHEN YOU FIRST LOGIN TO KTC HUB ... IT BRINGS UP THE OLD DASHBOARD WITH THE 3 PICTURES FOR ABOUT 5 SECONDS. THEN WE GET THE
// NEW LOOK. LOOKS VERY UNPROFESSIONAL ... FIX THAT LOADING SCREEN ... NEEDS TO BE SMOOTH PROFESSIONAL AND PRECISE."
// The cause: until the profile was read, "not known yet who this is" gave the same answer as "this person uses the old menu", and the profile
// was read last, after all the long lists.
// PROVES (the REAL rule, the REAL drawing, the REAL loader of the page on a pretend database; invented people, no network, no live data):
//   1. when the page may open; 2. the loading screen in all its forms; 3. the loader: the person first, the same rights, failure, an outside
//   accountant, a person not on the list; 4. the page and the sign-in page use them; 5. … instead of 0.
//   node __tests__/test-first-screen.js
var fs = require('fs'); var path = require('path');
require('sucrase/register');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://pretend.example.test'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'pretend'; // never asked
var ROOT = process.env.HUB_ROOT || path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 500) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
var React = require('react'); var S = require('react-dom/server');
var F = require(path.join(ROOT, 'src/lib/first-screen.js')); var H = require(path.join(ROOT, 'src/components/HubLoading.jsx')); var N = require(path.join(ROOT, 'src/components/NewHome.jsx'));
var draw = function (c, p) { return S.renderToStaticMarkup(React.createElement(c, p)); };
var words = function (h) { return h.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'); };
var page = rd('src/app/page.jsx'), login = rd('src/app/login/page.jsx');

console.log('\n1. When the page may open');
var base = { loading: false, person: 'known', menuReadFor: true, mayUseNew: true, newMenu: true, menuAnswered: true, listsReady: false, waited: 0 };
var may = function (o) { return F.mayOpen(Object.assign({}, base, o)); };
check('nobody known yet: never, however long it takes and whatever else is ready', [0, 1, 2].every(function (w) { return !may({ person: 'reading', waited: w, listsReady: true }) && !may({ person: 'failed', waited: w, listsReady: true }) && !may({ loading: true, waited: w, listsReady: true }); }));
check('THE FAULT: not known yet, so the new menu is off and the lists are in: still the loading screen', !may({ person: 'reading', menuReadFor: false, mayUseNew: false, newMenu: false, listsReady: true, waited: 2 }));
check('known, but the choice of menu was read for the time before that: not yet (this one drawing would show the old Home)', !may({ menuReadFor: false, newMenu: false, listsReady: true, waited: 2 }) && !may({ menuReadFor: null }));
check('known, new menu: opens when the menu has its lines, without waiting for the long lists', may({}) && !may({ menuAnswered: false }));
check('… and after 1.2 seconds even if a line of the menu never answers', may({ menuAnswered: false, waited: 1 }) && F.MENU_WAIT_MS === 1200);
check('a person who chose the old menu gets the old Home, once its lists are in', may({ newMenu: false, listsReady: true }) && !may({ newMenu: false, waited: 1 }));
check('… and after 4 seconds the old menu opens anyway', may({ newMenu: false, waited: 2 }) && F.OLD_HOME_WAIT_MS === 4000);
check('a person who may not use the new menu: the same', may({ menuReadFor: false, mayUseNew: false, newMenu: false, listsReady: true }));
check('screens made of the long lists wait for them, Messages and Home do not; the old Home does', F.mustWaitForLists('treasury', true, false) && F.mustWaitForLists('sales', true, false) && !F.mustWaitForLists('treasury', true, true) && !F.mustWaitForLists('dashboard', true, false) && F.mustWaitForLists('dashboard', false, false) && !F.mustWaitForLists('dashboard', false, true) && !F.mustWaitForLists('messages', true, false));

console.log('\n2. The loading screen');
var on = draw(H.default, {}), hello = draw(H.default, { clocked: { name: 'Sam Rivers', when: '9:05 AM' } }), no = draw(H.default, { failed: true });
var css = on.match(/<style>([\s\S]*?)<\/style>/)[1];
check('it says what it is doing, in both languages', /^\|Opening the Hub\|جارٍ فتح النظام\|This is taking longer than usual\./.test(words(on)), words(on));
check('right after the sign-in: the name, clocked in, the time', /^\|Welcome, Sam Rivers\|CLOCKED IN\|9:05 AM\|/.test(words(hello)), words(hello));
check('black, square, over everything, and no picture or font to wait for', /background:#000;/.test(css) && /position:fixed;top:0;left:0;width:100vw;height:100vh;height:100dvh/.test(css) && !/border-radius:[^0]/.test(css) && !/<img|url\(|gradient/.test(on + no + hello));
check('none of the pictures or words of the old dashboard', !/Nadia|Jenna|Sara|Initializing/i.test(on + no + hello));
check('after 12 seconds, and not before, it says that it takes long, with Try again; without any program running', H.SLOW_AFTER_SECONDS === 12 && /\.hub-ld-slow\{visibility:hidden;animation:hubLdShow \.01s linear 12s forwards\}/.test(css) && /<a class="hub-ld-go" href="">Try again<\/a>/.test(on));
check('it could not open: said plainly, with Try again and Sign in again, and nothing moves on', /THE HUB DID NOT OPEN\|Your profile could not be read\./.test(words(no)) && /<a class="hub-ld-alt" href="\/login">Sign in again<\/a>/.test(no) && /data-hub-loading="failed"/.test(no) && !/Opening the Hub/.test(no));
check('the mark and the bar stand in the same place before and after the change of page', on.split('hub-ld-1')[0].replace('data-hub-loading="on"', '') === hello.split('hub-ld-1')[0].replace('data-hub-loading="on"', ''));
check('a person who asks for less movement: the bar stands still', /@media \(prefers-reduced-motion:reduce\)\{\.hub-ld-bar i\{animation:none;/.test(css));
check('every rule closes, and nothing in the drawing depends on the clock or the browser', css.split('{').length === css.split('}').length && !/Date|Math\.random|typeof window|navigator/.test(rd('src/components/HubLoading.jsx').split('function again')[0].replace(/\/\/.*$/gm, '')));

console.log('\n3. The loader of the page, on a pretend database');
// the real text of loadAllData, run with every name it uses taken from here; set… calls and reads are written down in order
var from = page.indexOf('  const loadAllData = async () => {'), to = page.indexOf('\n  };\n', from); var code = page.slice(from, to + 5).replace('const loadAllData = async () => {', 'return async () => {');
var gate = require(path.join(ROOT, 'src/lib/egypt-access.js')).egyptLoadGate;
var TEAM = [{ id: 'u1', email: 'Sam@example.test ', role: 'super_admin', name: 'Sam' }, { id: 'u2', email: 'dana@example.test', role: 'team', name: 'Dana' }, { id: 'u3', email: 'pat@example.test', role: 'accountant', name: 'Pat' }];
async function run(who, o) {
  o = o || {}; var log = [], state = {}, went = null; var set = function (k) { return function (v) { state[k] = typeof v === 'function' ? v(state[k]) : v; log.push(k + (k === 'setPersonState' ? '=' + state[k] : '')); }; };
  state.setPersonState = 'reading'; var tries = {};
  var from_ = function (table) { var q = { table: table }; var p = new Proxy(q, { get: function (t, k) { if (k === 'then') { return function (yes) { tries[table] = (tries[table] || 0) + 1; log.push('read ' + table); var bad = o.fail && o.fail(table, tries[table]);
    var rows = table === 'users' ? (o.team || TEAM) : table === 'module_permissions' ? [{ module_name: o.sw || 'Tickets', has_access: true }] : []; setTimeout(function () { log.push('got ' + table); yes(bad ? { data: null, error: { message: 'no' } } : { data: rows, error: null }); }, o.slow && o.slow[table] || 1); }; }
    return function () { return p; }; } }); return p; };
  var env = { supabase: { auth: { getSession: async function () { return { data: { session: { user: who } } }; }, getUser: async function () { return { data: { user: who } }; } }, from: from_ },
    loadingRef: { current: false }, egyptGateRef: { current: null }, profileIdRef: { current: null }, user: who, egyptLoadGate: gate, setAuditPerson: function (a, b) { log.push('audit ' + a + '>' + b); },
    fetchAll: async function (t) { log.push('read ' + t); await new Promise(function (r) { setTimeout(r, 40); }); return [{ id: t }]; }, fetchAllStrict: async function (t) { log.push('read ' + t); await new Promise(function (r) { setTimeout(r, 40); }); return [{ id: t }]; },
    window: { location: { replace: function (u) { went = u; } } }, navigator: { userAgent: 'x' }, fetch: async function () { return { ok: true, json: async function () { return {}; } }; }, authHeaderNow: function () { return {}; }, todayET: function () { return '2026-12-27'; }, fmtET: function () { return ''; },
    console: { warn: function () {}, error: function (a, b) { log.push('ERROR ' + (b && b.message)); }, log: function () {} } };
  var names = new Proxy(env, { has: function (t, k) { return typeof k === 'string' && (k in env || /^set[A-Z]/.test(k) && k !== 'setTimeout'); }, get: function (t, k) { if (k === Symbol.unscopables) { return undefined; } return k in env ? env[k] : set(k); } });
  await new Function('env', 'with (env) {' + code + '}')(names)(); return { log: log, state: state, went: went, busy: env.loadingRef.current, at: function (x) { return log.indexOf(x); } };
}
(async function () {
  var sam = { id: 'a1', email: 'sam@example.test' }, dana = { id: 'a2', email: 'dana@example.test' }, pat = { id: 'a3', email: 'pat@example.test' };
  var r = await run(dana);
  check('the person is known BEFORE the first long list is asked for', r.at('setPersonState=known') > 0 && r.at('setPersonState=known') < r.at('read customers') && r.at('setUserProfile') < r.at('read customers'), r.log.slice(0, 16));
  check('… with profile, team and switches in one go, so nothing is drawn half', r.state.setUserProfile.id === 'u2' && r.state.setModulePerms.Tickets === true && r.state.setPermsReady === true && r.at('setPersonState=known') - r.at('setTeamUsers') === 5, r.log.slice(0, 16));
  check('the switches are read once, not a second time after the lists', r.log.filter(function (x) { return x === 'read module_permissions'; }).length === 1);
  check('a person without the Egypt switch is still sent no treasury, checks or debts', ['treasury', 'checks', 'debts', 'egypt_bank_transactions'].every(function (t) { return r.at('read ' + t) < 0; }) && r.at('read invoices') < 0 && r.at('read customers') > 0);
  var t1 = await run(dana, { sw: 'Treasury' }); check('… and one with it is sent them, as before', ['treasury', 'checks', 'debts', 'invoices', 'egypt_bank_transactions'].every(function (t) { return t1.at('read ' + t) > 0; }));
  check('the lists are marked as read only after they are set', r.at('setListsReady') > r.at('setInventory') && r.at('setInventory') > 0 && r.at('setTicketsReady') > 0 && r.busy === false);
  check('the small lists are asked for together, not one after the other', (function () { var a = r.log.filter(function (x) { return /^(read|got) (categories|inv_skus|inv_warehouses|warehouse_advances|inventory_products)$/.test(x); }); return a.length === 10 && a.slice(0, 5).every(function (x) { return /^read/.test(x); }); })());
  r = await run(sam);
  check('a super admin: all lists, known first', r.state.setUserProfile.id === 'u1' && r.at('setPersonState=known') < r.at('read treasury') && r.at('read egypt_bank_transactions') > 0 && r.log.indexOf('setPersonState=failed') < 0);
  r = await run(pat);
  check('an outside accountant goes to the Tax pack, is read nothing, and never counts as known or failed', r.went === '/tax-pack' && r.at('read customers') < 0 && r.at('setUserProfile') < 0 && r.state.setPersonState === 'reading', r.log);
  r = await run({ id: 'zz', email: 'stranger@example.test' });
  check('signed in, not on the team list: known, without a profile (the old Home, as before), nothing of Egypt', r.state.setPersonState === 'known' && r.at('setUserProfile') < 0 && r.at('read treasury') < 0);
  r = await run(dana, { fail: function (t, n) { return t === 'users' && n <= 2; } });
  check('the first try fails, the second works: it opens', r.state.setPersonState === 'known' && r.state.setUserProfile.id === 'u2' && r.log.indexOf('setPersonState=failed') < 0 && r.state.setModulePerms.Tickets === true, r.log);
  r = await run(dana, { fail: function (t) { return t === 'users'; } });
  check('the person cannot be read at all: it says so, and is not kept on "opening"', r.state.setPersonState === 'failed' && r.at('setUserProfile') < 0 && r.busy === false && r.at('read treasury') < 0, r.log);
  r = await run(dana, { team: [] });
  check('an empty team list is not "a stranger": it says that it could not be read', r.state.setPersonState === 'failed');
  r = await run(dana, { fail: function (t, n) { return t === 'module_permissions' && n === 1; } });
  check('the switches fail once: read again, and opens', r.state.setPersonState === 'known' && r.state.setModulePerms.Tickets === true);

  console.log('\n4. Where it is used');
  check('the page asks the rule, and only the rule, before it takes the loading screen away', /if \(mayOpen\(\{ loading, person: personState, menuReadFor: frameReadFor, mayUseNew: mayUseNewFrame, newMenu: newFrameOn, menuAnswered: menuAnsweredAll, listsReady, waited \}\)\) pageOpened\.current = true;\n  const loadingScreen = pageOpened\.current \? null : <HubLoading key="hub-loading" failed=\{personState === 'failed'\} \/>;\n  if \(loading \|\| personState !== 'known'\) return <>\{loadingScreen\}\{null\}<\/>;/.test(page));
  check('the choice of menu and the person it was read for change together', page.indexOf("setHubFrame(mayUseNewFrame ? readFrameChoice(frameStorage(), true) : 'old'); setFrameReadFor(mayUseNewFrame); }, [mayUseNewFrame]);") > 0);
  check('the page behind it is drawn under the loading screen', /return \(\n    <>\{loadingScreen\}\n    <ErrorBoundary /.test(page));
  check('the old grey loading screens are gone', !/Initializing system|DashboardSkeleton|Nadia is here/.test(page));
  check('sign-in page: the same screen, no 2.4 seconds of waiting, and the program is fetched beforehand', login.indexOf('if (clockedIn) return <HubLoading clocked={clockedIn} />;') > 0 && /window\.location\.href = '\/'; \}, 700\)/.test(login) && login.indexOf("router.prefetch('/')") > 0 && !/spawnBurst|2400/.test(login));
  check('What’s New tells it, and the runner list has this test', /v55\.83-ALE/.test(rd('src/components/WhatsNewWidget.jsx')) && rd('scripts/run-accounting-bank-regression.js').indexOf('test-first-screen.js') > 0);

  console.log('\n5. … instead of 0');
  var counts = { todo: 1, stuck: 0, bills: 0 }; var late = function (v) { return (N.stripTiles(counts, v) || []).filter(function (t) { return t.key === 'late'; })[0]; };
  check('late tickets: … while they are read, then the number, 0 included', late('loading').n === '…' && late(3).n === 3 && late(0).n === 0 && late(null) === undefined, [late('loading'), late(0)]);
  check('money of Home and the totals at the top: only when the lists are in', page.indexOf("value: listsReady ? fE(nhAr) : '…'") > 0 && page.indexOf("value: listsReady ? fE(nhCk) : '…'") > 0 && page.indexOf("value: !listsReady ? '…' :") > 0 && page.indexOf('if (!listsReady) return <span className="text-zinc-400">Reading the totals…</span>;') > 0);
  check('a screen that waits says so', /^\|Reading the lists…\|This screen opens as soon as they are in\. \|جارٍ تحميل القوائم\|/.test(words(draw(H.ListsLoading, {}))));
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exitCode = fail ? 1 : 0;
})().catch(function (e) { console.log('  ✗ stopped: ' + e.stack); process.exitCode = 1; });

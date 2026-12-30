// A tapped phone alert opens the record it is about — v55.83-AIC.1.
// Max 20 Dec 2026, after tapping a real Ask Max alert on his iPhone: "I did get the alert, but then when I clicked on the alert, it
// disappeared and it took me just to the hub ... it should take me exactly to the information that I need. Like if it's an invoice, it
// should open me up to the invoice right away."
// What the Hub's records showed: the alert was accepted for his iPhone, and 19 seconds later the Hub page on that phone loaded from the
// start. The iPhone had restarted the Hub on the tap, and the link (which rode on the page) was lost on the way.
// PROVES (the REAL alerts program run in a sandbox with a pretend device storage, the REAL rules, the REAL storage helpers of the box,
// and the text of the changed files; no network, no live data, no SQL; invented numbers):
//   1. the rule for a saved tap: only a path of this Hub, only while it is fresh (10 minutes);
//   2. the taker: a saved tap opens once and is cleared; the saved note and the message for one tap open once, in either order;
//      a stale note opens nothing; broken storage never stops the message road;
//   3. the alerts program: the link is written down BEFORE the Hub is opened or brought forward; slow, refused or missing storage
//      never holds the tap up; a plain alert writes nothing; a window that cannot come forward is replaced by opening the Hub;
//   4. the restart, end to end: the alerts program writes, a NEW page (nothing in memory) reads through the box's own helpers and opens it;
//   5. the box looks after sign-in and every time the Hub comes forward, never while signed out; the page opens one tap once;
//   6. iPhone / iPad: an alert about a record really arrives in the form the phone opens by itself (sent through the REAL sending
//      code with real encryption, opened on a pretend phone, read with the phone makers' own published steps); every other device
//      receives exactly the bytes it received before; a Hub opened at a record link keeps the link through a sign-in.
//   node __tests__/test-alert-tap-opens-record.js
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var crypto = require('crypto');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0, finished = false;
process.exitCode = 1; // a test that stops before its last line must not leave quietly
process.on('exit', function () { if (!finished) { console.log('TEST STOPPED BEFORE ITS END'); } });
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

var PA = require('../src/lib/phone-alerts');
var BOX = require('../src/components/PhoneAlerts');

// a pretend device storage, shaped like the browser's Cache Storage. mode: 'ok' | 'hang' (never answers) | 'refuse'
function makeStore(mode) {
  var s = { data: {}, log: [], mode: mode || 'ok' };
  s.caches = {
    open: function (name) {
      s.log.push('open:' + name);
      if (s.mode === 'hang') { return new Promise(function () {}); }
      if (s.mode === 'refuse') { return Promise.reject(new Error('storage refused')); }
      return Promise.resolve({
        put: function (key, res) { return res.text().then(function (t) { s.data[name + '|' + key] = t; s.log.push('put'); }); },
        match: function (key) { var t = s.data[name + '|' + key]; return Promise.resolve(t === undefined ? undefined : new Response(t)); },
        delete: function (key) { var had = Object.prototype.hasOwnProperty.call(s.data, name + '|' + key); delete s.data[name + '|' + key]; s.log.push('delete'); return Promise.resolve(had); },
      });
    },
  };
  s.note = function () { var t = s.data[PA.TAP_STORE + '|' + PA.TAP_KEY]; return t === undefined ? null : JSON.parse(t); };
  return s;
}

var swText = rd('public/sw.js');
// run the REAL alerts program and tap an alert. windows: [{ focused, visible, focus: 'ok' | 'reject' | 'throw' }]
function tap(store, windows, url) {
  var handlers = {}; var log = { events: [], posted: [], focused: 0, openedAt: null };
  var list = (windows || []).map(function (w) {
    return { focused: !!w.focused, visibilityState: w.visible ? 'visible' : 'hidden',
      postMessage: function (m) { log.posted.push(m); log.events.push('message'); },
      focus: function () { log.focused++; log.events.push('focus'); if (w.focus === 'throw') { throw new Error('gone'); } return w.focus === 'reject' ? Promise.reject(new Error('gone')) : Promise.resolve(); } };
  });
  var self = {
    addEventListener: function (n, f) { handlers[n] = f; }, skipWaiting: function () {}, location: { origin: 'https://hub.ktcus.com' },
    clients: { claim: function () { return Promise.resolve(); }, matchAll: function () { log.events.push('look-for-windows'); return Promise.resolve(list); },
      openWindow: function (u) { log.openedAt = u; log.events.push('open-hub'); return Promise.resolve(); } },
    registration: { showNotification: function () { return Promise.resolve(); }, pushManager: { subscribe: function () { return Promise.resolve({}); } } },
  };
  if (store) {
    self.caches = { open: function (name) { return store.caches.open(name).then(function (c) { return { put: function (k, r) { return c.put(k, r).then(function () { log.events.push('written'); }); } }; }); } };
  }
  vm.runInNewContext(swText, { self: self, URL: URL, Response: Response, setTimeout: setTimeout });
  var waits = [];
  var started = Date.now();
  handlers.notificationclick({ notification: { close: function () {}, data: { url: url } }, waitUntil: function (p) { waits.push(p); } });
  return Promise.all(waits).then(function () { log.ms = Date.now() - started; return log; });
}

(async function () {
  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n1. The rule for a saved tap');
  var NOW = 1900000000000;
  check('a fresh note with a Hub path is good', PA.tapLink({ url: '/?ask=4127', at: NOW - 3000 }, NOW) === '/?ask=4127');
  check('it is good for 10 minutes: time to sign in', PA.TAP_GOOD_FOR_MS === 600000 && PA.tapLink({ url: '/?ask=4127', at: NOW - 599000 }, NOW) === '/?ask=4127');
  check('after 10 minutes it is not acted on', PA.tapLink({ url: '/?ask=4127', at: NOW - 601000 }, NOW) === '');
  check('a note from the future (a clock that jumped) is not acted on', PA.tapLink({ url: '/?ask=4127', at: NOW + 120000 }, NOW) === '' && PA.tapLink({ url: '/?ask=4127', at: NOW + 20000 }, NOW) === '/?ask=4127');
  var BS = String.fromCharCode(92);
  var bad = ['//elsewhere.example/x', 'https://elsewhere.example/', '/' + BS + 'elsewhere.example', '/', '', 'javascript:alert(1)', null, 5, '/' + new Array(400).join('a')];
  check('only a path of this Hub: never another site, never the front page alone, never something huge', bad.every(function (u) { return PA.tapLink({ url: u, at: NOW }, NOW) === ''; }), bad.map(function (u) { return PA.tapLink({ url: u, at: NOW }, NOW); }));
  check('a note without its time, or no note, opens nothing', PA.tapLink({ url: '/?ask=1' }, NOW) === '' && PA.tapLink(null, NOW) === '' && PA.tapLink('x', NOW) === '' && PA.tapLink({ url: '/?ask=1', at: 'soon' }, NOW) === '');
  check('the names the alerts program writes under are the names the Hub reads', swText.indexOf("var TAP_STORE = '" + PA.TAP_STORE + "';") > 0 && swText.indexOf("var TAP_KEY = '" + PA.TAP_KEY + "';") > 0 && PA.TAP_KEY.charAt(0) === '/');

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n2. The taker (one per page)');
  function page(store, clock) { // a page with nothing in memory: its own taker, reading the given storage
    var opened = [];
    var take = PA.makeTapTaker({
      read: function () { return store.caches.open(PA.TAP_STORE).then(function (c) { return c.match(PA.TAP_KEY); }).then(function (r) { return r ? r.json() : null; }); },
      clear: function () { return store.caches.open(PA.TAP_STORE).then(function (c) { return c.delete(PA.TAP_KEY); }); },
      open: function (u) { opened.push(u); },
      now: function () { return clock.t; },
    });
    return { take: take, opened: opened };
  }
  function saved(store, url, at) { store.data[PA.TAP_STORE + '|' + PA.TAP_KEY] = JSON.stringify({ url: url, at: at }); }
  var clock = { t: NOW };
  var s1 = makeStore(); saved(s1, '/?ask=4127', NOW - 2000);
  var p1 = page(s1, clock);
  var r1 = await p1.take();
  check('a saved tap opens its record, and the note is cleared', r1 === '/?ask=4127' && JSON.stringify(p1.opened) === '["/?ask=4127"]' && s1.note() === null, { r1: r1, opened: p1.opened, note: s1.note() });
  var r1b = await p1.take(); var r1c = await p1.take();
  check('looking again opens nothing more', r1b === '' && r1c === '' && p1.opened.length === 1);

  var s2 = makeStore(); saved(s2, '/?ask=4127', NOW - 500); var p2 = page(s2, clock);
  await Promise.all([p2.take('/?ask=4127'), p2.take(), p2.take()]);
  check('one tap told by the message AND the saved note opens once (message first)', p2.opened.length === 1 && s2.note() === null, p2.opened);
  var s3 = makeStore(); saved(s3, '/?ask=4127', NOW - 500); var p3 = page(s3, clock);
  await Promise.all([p3.take(), p3.take('/?ask=4127'), p3.take()]);
  check('and once when the Hub looked before the message arrived', p3.opened.length === 1, p3.opened);

  var s4 = makeStore(); saved(s4, '/?ask=4127', NOW - 700000); var p4 = page(s4, clock);
  var r4 = await p4.take();
  check('a stale note opens nothing and is cleared', r4 === '' && p4.opened.length === 0 && s4.note() === null);
  var r4b = await p4.take('/?ask=4130');
  check('with no note, the message alone still opens its record (a phone that keeps the Hub alive)', r4b === '/?ask=4130' && JSON.stringify(p4.opened) === '["/?ask=4130"]');
  var r4c = await p4.take('//elsewhere.example/x');
  check('a message with a link to another site opens nothing', r4c === '' && p4.opened.length === 1);

  var s5 = makeStore('refuse'); var p5 = page(s5, clock);
  var r5 = await p5.take('/?ask=4127');
  check('storage that refuses never stops the message road', r5 === '/?ask=4127' && p5.opened.length === 1);
  var r5b = await p5.take();
  check('and with nothing to go on it opens nothing and does not throw', r5b === '' && p5.opened.length === 1);

  var s6 = makeStore(); var clock6 = { t: NOW }; var p6 = page(s6, clock6);
  saved(s6, '/?ask=4127', NOW); await p6.take();
  saved(s6, '/?ask=4131', NOW + 1000); clock6.t = NOW + 2000; await p6.take();
  check('two different alerts tapped seconds apart both open', JSON.stringify(p6.opened) === '["/?ask=4127","/?ask=4131"]', p6.opened);
  saved(s6, '/?ask=4131', NOW + 4000); clock6.t = NOW + 5000; await p6.take();
  check('the same record told again within 15 seconds does not open twice', p6.opened.length === 2 && PA.TAP_TWICE_MS === 15000);
  saved(s6, '/?ask=4131', NOW + 60000); clock6.t = NOW + 61000; await p6.take();
  check('a new tap on the same record a minute later opens it again', p6.opened.length === 3 && p6.opened[2] === '/?ask=4131');

  var threw = PA.makeTapTaker({ read: function () { throw new Error('boom'); }, clear: function () { throw new Error('boom'); }, open: function () { throw new Error('boom'); }, now: function () { return NOW; } });
  var rT = await threw('/?ask=9'); var rT2 = await threw();
  check('a taker whose every part breaks answers quietly, and the next look still runs', rT === '' && rT2 === '');

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n3. The alerts program on the phone (the REAL public/sw.js)');
  var st = makeStore();
  var before = Date.now();
  var a1 = await tap(st, [], '/?ask=4127');
  var n1 = st.note();
  check('Hub closed: the link is written down, then the Hub is opened at the record', a1.openedAt === '/?ask=4127' && n1 && n1.url === '/?ask=4127', { a1: a1, n1: n1 });
  check('the note carries the time of the tap', n1 && n1.at >= before && n1.at <= Date.now());
  check('written BEFORE the Hub is opened: a restart can never be faster than the note', a1.events.indexOf('written') >= 0 && a1.events.indexOf('written') < a1.events.indexOf('open-hub'), a1.events);

  var st2 = makeStore();
  var a2 = await tap(st2, [{ visible: true, focused: true }], '/?ask=4127');
  check('Hub window there: written down, told by message, brought forward (three roads for one tap)', st2.note() && st2.note().url === '/?ask=4127' && a2.posted.length === 1 && a2.posted[0].type === 'hub-open' && a2.posted[0].url === '/?ask=4127' && a2.focused === 1 && a2.openedAt === null, a2);
  check('written BEFORE the window is told or brought forward', a2.events.indexOf('written') < a2.events.indexOf('message') && a2.events.indexOf('message') < a2.events.indexOf('focus'), a2.events);

  var a3 = await tap(makeStore(), [{ focus: 'reject' }], '/?ask=4127');
  check('a window the phone already put away (it will not come forward): the Hub is opened at the record instead', a3.focused === 1 && a3.openedAt === '/?ask=4127', a3);
  var a3b = await tap(makeStore(), [{ focus: 'throw' }], '/?ask=4127');
  check('the same when bringing it forward breaks outright', a3b.openedAt === '/?ask=4127', a3b);

  var st4 = makeStore();
  var a4 = await tap(st4, [], '/');
  var a4b = await tap(st4, [{ visible: true }], '/');
  check('a plain alert (a team message) writes nothing down: the Hub just opens or comes forward', st4.note() === null && st4.log.length === 0 && a4.openedAt === '/' && a4b.focused === 1 && a4b.posted.length === 0, { log: st4.log, a4: a4, a4b: a4b });

  var st5 = makeStore('hang');
  var a5 = await tap(st5, [], '/?ask=4127');
  check('storage that never answers does not hold the tap up: the Hub opens within half a second', a5.openedAt === '/?ask=4127' && a5.ms >= 300 && a5.ms < 1500, a5);
  var a6 = await tap(makeStore('refuse'), [], '/?ask=4127');
  check('storage that refuses does not stop the tap either', a6.openedAt === '/?ask=4127' && a6.ms < 300, a6);
  var a7 = await tap(null, [], '/?ask=4127');
  var a7b = await tap(null, [{ visible: true }], '/?ask=4127');
  check('a browser with no such storage: exactly as before (open at the record, or tell the window)', a7.openedAt === '/?ask=4127' && a7b.posted.length === 1 && a7b.focused === 1);

  var st8 = makeStore();
  var outs = [];
  var evil = ['https://elsewhere.example/?ask=1', '//elsewhere.example/x', '/' + String.fromCharCode(9) + '/elsewhere.example', 'javascript:alert(1)', '', null];
  for (var i = 0; i < evil.length; i++) { outs.push((await tap(st8, [], evil[i])).openedAt); }
  check('a link to anywhere else is never written down and never opened', st8.note() === null && outs.every(function (o) { return o === '/'; }), { outs: outs, note: st8.note() });

  var st9 = makeStore();
  await tap(st9, [], '/?ask=4127'); await tap(st9, [], '/?ask=4131');
  check('one small note: the next tap replaces it', Object.keys(st9.data).length === 1 && st9.note().url === '/?ask=4131');
  check('the alerts program still keeps no page and no request, and has no fetch handler; the only thing it sends is the tick (v55.83-AJA)', swText.indexOf("addEventListener('fetch'") < 0 && swText.split('caches.').length - 1 === 1 && swText.indexOf('.addAll(') < 0 && swText.indexOf('.match(') < 0 && swText.split('fetch(').length - 1 === 1 && swText.indexOf("return fetch('/api/phone-receipt', {") > 0 && swText.indexOf('importScripts') < 0);

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n4. The restart, end to end (what happened on the iPhone)');
  var phone = makeStore();
  var tapLog = await tap(phone, [{ focus: 'ok' }], '/?ask=4127'); // the phone lists a window, tells it, brings it forward ...
  check('the alerts program did its part, and the message went to a page that is about to be thrown away', tapLog.posted.length === 1 && phone.note() !== null);
  // ... and then restarts the Hub: a NEW page, nothing in memory, the address is the plain front page. It reads through the box's own helpers.
  global.caches = phone.caches;
  var openedAfterRestart = [];
  var newPage = PA.makeTapTaker({ read: BOX.readSavedTap, clear: BOX.clearSavedTap, open: function (u) { openedAfterRestart.push(u); }, now: function () { return Date.now(); } });
  var rr = await newPage();
  check('the restarted Hub finds the tap and opens the record', rr === '/?ask=4127' && JSON.stringify(openedAfterRestart) === '["/?ask=4127"]', { rr: rr, opened: openedAfterRestart });
  check('the note is gone afterwards: opening the Hub tomorrow does not jump anywhere', phone.note() === null && (await newPage()) === '' && openedAfterRestart.length === 1);
  delete global.caches;
  var noStore = await BOX.readSavedTap(); var noStore2 = await BOX.clearSavedTap();
  check('on a browser with no such storage the helpers answer "nothing" instead of breaking', noStore === null && noStore2 === null);
  global.caches = makeStore('refuse').caches;
  var quiet = PA.makeTapTaker({ read: BOX.readSavedTap, clear: BOX.clearSavedTap, open: function (u) { openedAfterRestart.push(u); }, now: function () { return Date.now(); } });
  check('and refused storage is quiet too', (await quiet()) === '' && openedAfterRestart.length === 1);
  delete global.caches;

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n5. The box and the page');
  var box = rd('src/components/PhoneAlerts.jsx');
  check('the box reads and clears the note under the shared names', box.indexOf('return caches.open(TAP_STORE); }).then(function (c) { return c.match(TAP_KEY); })') > 0 && box.indexOf('return caches.open(TAP_STORE); }).then(function (c) { return c.delete(TAP_KEY); })') > 0 && /TAP_STORE, TAP_KEY, TAP_LOCAL_KEY, makeTapTaker, newerTap[^}]*\} from '\.\.\/lib\/phone-alerts'/.test(box));
  // v55.83-AKC (Max 25 Dec 2026: "It should take me to the pop-up, and then I should go on to see it"): the box of the alert first
  check('one taker for the page: the alert\'s box first, the page\'s own opener when no such alert is known', /takeTapRef\.current = makeTapTaker\(\{\s*read: readSavedTap,\s*clear: clearSavedTap,\s*open: function \(url, tapped\) \{ boxFirst\(url, tapped\); \},/.test(box) && box.indexOf('showAlertBox(url, tapped).then(function (shown) { if (!shown && signedInRef.current && openLinkRef.current) { openLinkRef.current(url); } });') > 0);
  var eff = box.slice(box.indexOf('var look = function () {'), box.indexOf('}, [signedIn]);', box.indexOf('var look = function () {')));
  check('it looks as soon as the person is signed in, and three more times shortly after (a phone can be slow to start the alerts program)', /\[0, 700, 2000, 5000\]\.forEach/.test(eff) && /\n    look\(\);\n/.test(eff));
  check('and every time the Hub comes back to the front', eff.indexOf("document.addEventListener('visibilitychange', onShow)") > 0 && eff.indexOf("window.addEventListener('pageshow', onShow)") > 0 && eff.indexOf("window.addEventListener('focus', onShow)") > 0 && eff.indexOf("document.visibilityState !== 'hidden'") > 0);
  check('it stops looking when the box goes away', eff.indexOf("document.removeEventListener('visibilitychange', onShow)") > 0 && eff.indexOf("window.removeEventListener('pageshow', onShow)") > 0 && eff.indexOf("window.removeEventListener('focus', onShow)") > 0 && eff.indexOf('clearTimeout(t)') > 0);
  check('never while signed out: the note waits for the sign-in', /if \(!signedIn \|\| typeof window === 'undefined' \|\| typeof document === 'undefined'\) \{ return undefined; \}/.test(box) && eff.indexOf('if (signedInRef.current && takeTapRef.current) { takeTapRef.current(); }') > 0);
  check('a message from the alerts program goes through the same taker when signed in', box.indexOf('if (signedInRef.current && takeTapRef.current) { takeTapRef.current(d.url); return; }') > 0 && box.indexOf('if (openLinkRef.current) { openLinkRef.current(d.url); }') > box.indexOf('takeTapRef.current(d.url); return; }'));
  // the phone must run the NEW alerts program for any of this to work: the Hub asks for it once per page load
  var realNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  function withNav(nav, fn) { Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true }); return Promise.resolve().then(fn).then(function (v) { if (realNav) { Object.defineProperty(globalThis, 'navigator', realNav); } else { delete globalThis.navigator; } return v; }); }
  var asked = [];
  var f1 = await withNav({ serviceWorker: { getRegistration: function (scope) { asked.push(scope); return Promise.resolve({ update: function () { asked.push('update'); return Promise.resolve(); } }); } } }, function () { return BOX.freshenAlertsProgram(); });
  check('the Hub asks the browser for the newest alerts program', f1 === true && JSON.stringify(asked) === '["/","update"]', { f1: f1, asked: asked });
  var f2 = await withNav({ serviceWorker: { getRegistration: function () { return Promise.resolve(undefined); } } }, function () { return BOX.freshenAlertsProgram(); });
  var f3 = await withNav({ serviceWorker: { getRegistration: function () { return Promise.resolve({ update: function () { return Promise.reject(new Error('offline')); } }); } } }, function () { return BOX.freshenAlertsProgram(); });
  var f4 = await withNav({}, function () { return BOX.freshenAlertsProgram(); });
  var f5 = await withNav({ serviceWorker: { getRegistration: function () { throw new Error('switched off'); } } }, function () { return BOX.freshenAlertsProgram(); });
  check('quietly: no alerts program yet, offline, a browser without it, or switched off never breaks the page', f2 === false && f3 === false && f4 === false && f5 === false, [f2, f3, f4, f5]);
  check('it asks once per page load, in the same quiet check that keeps the device ringing', /refreshed\.current = true;\n      checkRef\.current\(\);\n      freshenAlertsProgram\(\);/.test(box) && (box.match(/freshenAlertsProgram\(\)/g) || []).length === 2);
  check('and the new alerts program takes over at once (no waiting for the Hub to be closed)', swText.indexOf("self.addEventListener('install', function () { self.skipWaiting(); });") >= 0 && swText.indexOf('self.clients.claim()') > 0);
  var pageText = rd('src/app/page.jsx');
  var askAt = pageText.indexOf('const openAskDraft = (order) => {');
  var askBody = pageText.slice(askAt, pageText.indexOf('const openHubLink = (link) => {', askAt));
  check('the page opens one tap once, by whichever road it came (the address, the message, the saved note)', askAt > 0 && askBody.indexOf('if (lastAskOpened.current.order === orderNo && Date.now() - lastAskOpened.current.at < 15000) return;') > 0 && askBody.indexOf('lastAskOpened.current = { order: orderNo, at: Date.now() };') > 0 && pageText.indexOf('const lastAskOpened = useRef({ order: 0, at: 0 });') > 0);
  check('the old roads are still there: the address reader after sign-in and the opener for a message', pageText.indexOf("String(window.location.search || '').match(/[?&]ask=([1-9][0-9]{0,14})(?:&|$)/)") > 0 && pageText.indexOf('const openHubLink = (link) => {') > 0 && pageText.indexOf('onOpenLink={openHubLink}') > 0);
  var news = rd('src/components/WhatsNewWidget.jsx');
  var top = news.slice(news.indexOf('export const BUILD_HISTORY = ['), news.indexOf("{ version: 'v55.83-AIB'"));
  check('What\'s New: this fix is on top, and the build before it is still there', top.indexOf("{ version: 'v55.83-AIC.1', date: '2026-12-20'") > 0 && top.indexOf("{ version: 'v55.83-AIC', date: '2026-12-20'") > top.indexOf("{ version: 'v55.83-AIC.1'") && /now opens that draft/.test(top));
  check('the badge comment names the newest build (this one, or a later one that carries it)', /\{\/\* v55\.83-[A-Z]{3}(\.[0-9]+)? — newest build/.test(pageText) && news.indexOf("{ version: 'v55.83-AIC.1', date: '2026-12-20'") > 0);
  check('this test is in the runner list', rd('scripts/run-accounting-bank-regression.js').indexOf("'test-alert-tap-opens-record.js'") > 0);

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n6. iPhone / iPad: the phone itself opens the record');
  var ASK = require('../src/lib/preload-ask');
  var WP = require('../src/lib/web-push-lite');
  var SRV = require('../src/lib/phone-alerts-server');
  var askAlert = ASK.askPush({ order_id: 4127, invoice_number: '1877', release_number: '1002-0001' }, 'Sam Sample');
  var withLink = PA.withPhoneLink(askAlert);
  var rest = Object.assign({}, withLink); delete rest.web_push; delete rest.notification;
  check('the alert keeps every line it had: nothing is taken out or changed', JSON.stringify(rest) === JSON.stringify(askAlert) && withLink !== askAlert && JSON.stringify(askAlert).indexOf('web_push') < 0, rest);
  check('and it also says which page it opens: the Hub at that draft', withLink.web_push === 8030 && withLink.notification.navigate === 'https://hub.ktcus.com/?ask=4127' && withLink.notification.title === askAlert.title && withLink.notification.body === askAlert.body && withLink.notification.tag === askAlert.tag && withLink.mutable === undefined, withLink);
  check('the phone\'s part carries nothing the alert did not already say (no customer, no amount, nothing typed)', JSON.stringify(Object.keys(withLink.notification).sort()) === '["body","navigate","tag","title"]');

  // The phone makers' published steps for reading such an alert (Push API, "declarative push message parser"), written out here.
  // Answers { title, navigate, tag, body, mutable } or 'failure'. On failure a phone hands the alert to the alerts program as before.
  function phoneReads(text, scope) {
    var message; try { message = JSON.parse(text); } catch (e) { return 'failure'; }
    if (!message || typeof message !== 'object' || Array.isArray(message)) { return 'failure'; }
    if (message.web_push !== 8030) { return 'failure'; }
    var n = message.notification;
    if (!n || typeof n !== 'object' || Array.isArray(n)) { return 'failure'; }
    if (typeof n.title !== 'string') { return 'failure'; }
    if (typeof n.navigate !== 'string') { return 'failure'; }
    var nav; try { nav = new URL(n.navigate, scope).href; } catch (e2) { return 'failure'; }
    if (typeof n.tag === 'string' && n.renotify === true && n.tag === '') { return 'failure'; }
    return { title: n.title, body: typeof n.body === 'string' ? n.body : '', tag: typeof n.tag === 'string' ? n.tag : '', navigate: nav, mutable: typeof message.mutable === 'boolean' ? message.mutable : false };
  }
  var read1 = phoneReads(JSON.stringify(withLink), 'https://hub.ktcus.com/');
  check('read with the phone makers\' own steps: a valid ready-made alert that opens the Hub at the draft', read1 !== 'failure' && read1.navigate === 'https://hub.ktcus.com/?ask=4127' && read1.title === askAlert.title && read1.body === askAlert.body, read1);
  check('with no program of ours in between: the phone shows it and opens the page by itself', read1 !== 'failure' && read1.mutable === false);
  check('the alert as every other device gets it is NOT such an alert: it goes to the alerts program, as before', phoneReads(JSON.stringify(askAlert), 'https://hub.ktcus.com/') === 'failure');
  var plain = [PA.testPush(), PA.teamMessagePush({ id: 9, title: 'Stock count on Friday', priority: 'info' }, 'Sam Sample')];
  check('an alert that is not about a record is left exactly as it is (tapping it only brings the Hub forward)', plain.every(function (p) { return PA.withPhoneLink(p) === p; }), plain.map(function (p) { return p.url; }));
  var odd = ['//elsewhere.example/x', 'https://elsewhere.example/?ask=1', '/' + BS + 'elsewhere.example', '', null, '/'].map(function (u) { var p = Object.assign({}, askAlert, { url: u }); return PA.withPhoneLink(p) === p; });
  check('a link that is not a page of this Hub never becomes a page the phone opens', odd.every(Boolean), odd);
  check('an alert with no title, or nothing at all, is handed back untouched', PA.withPhoneLink(Object.assign({}, askAlert, { title: '' })).web_push === undefined && PA.withPhoneLink(null) === null && PA.withPhoneLink('x') === 'x');
  var answerLink = PA.withPhoneLink(ASK.answerPush({ order_id: 4127, invoice_number: '1877' }, 'looks_good'));
  check('the answer going back to the person who asked opens the same draft on their iPhone', answerLink.notification.navigate === 'https://hub.ktcus.com/?ask=4127');

  var APPLE = 'https://web.push.apple.com/QGpretend-device-address-0001';
  var kinds = [
    [{ endpoint: APPLE, device_label: 'iPhone' }, true], [{ endpoint: APPLE, device_label: 'iPad' }, true],
    [{ endpoint: APPLE, device_label: 'Mac' }, false], [{ endpoint: APPLE }, false], [{ endpoint: APPLE, device_label: 'Device' }, false],
    [{ endpoint: 'https://fcm.googleapis.com/fcm/send/pretend-device-0002', device_label: 'Android phone' }, false],
    [{ endpoint: 'https://fcm.googleapis.com/fcm/send/pretend-device-0003', device_label: 'iPhone' }, false],
    [{ endpoint: 'https://elsewhere.example/web.push.apple.com', device_label: 'iPhone' }, false],
    [{ endpoint: 'https://push.apple.com.elsewhere.example/x', device_label: 'iPhone' }, false],
    [{ endpoint: 'not an address', device_label: 'iPhone' }, false], [null, false],
  ];
  check('only an iPhone or iPad reached through Apple gets it: not a Mac, not Android, not a device of unknown kind', kinds.every(function (k) { return PA.phoneOpensIt(k[0]) === k[1]; }), kinds.map(function (k) { return PA.phoneOpensIt(k[0]); }));

  // end to end: the REAL sending code, real encryption, pretend phones that open what they were sent
  function makePhone(endpoint, label) {
    var ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
    var auth = crypto.randomBytes(16);
    return { ecdh: ecdh, authRaw: auth, id: label + '-1', endpoint: endpoint, device_label: label, p256dh: WP.b64u(ecdh.getPublicKey()), auth: WP.b64u(auth) };
  }
  function openOnPhone(phone, body) {
    var buf = Buffer.from(body);
    var salt = buf.subarray(0, 16); var idlen = buf[20]; var asPublic = buf.subarray(21, 21 + idlen); var locked = buf.subarray(21 + idlen);
    var shared = phone.ecdh.computeSecret(asPublic);
    var z = Buffer.from([0]);
    var ikm = Buffer.from(crypto.hkdfSync('sha256', shared, phone.authRaw, Buffer.concat([Buffer.from('WebPush: info'), z, phone.ecdh.getPublicKey(), asPublic]), 32));
    var cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm'), z]), 16));
    var nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: nonce'), z]), 12));
    var d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
    d.setAuthTag(locked.subarray(locked.length - 16));
    var plainText = Buffer.concat([d.update(locked.subarray(0, locked.length - 16)), d.final()]);
    return plainText.subarray(0, plainText.length - 1).toString('utf8');
  }
  var kp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  var jwk = kp.privateKey.export({ format: 'jwk' });
  var keys = SRV.pushKeys({ HUB_PUSH_PRIVATE_KEY: jwk.d, HUB_PUSH_PUBLIC_KEY: WP.b64u(Buffer.concat([Buffer.from([4]), WP.fromB64u(jwk.x), WP.fromB64u(jwk.y)])) });
  var phones = [makePhone('https://web.push.apple.com/QGpretend-iphone-0000000001', 'iPhone'), makePhone('https://web.push.apple.com/QGpretend-ipad-00000000002', 'iPad'),
    makePhone('https://web.push.apple.com/QGpretend-mac-000000000003', 'Mac'), makePhone('https://fcm.googleapis.com/fcm/send/pretend-android-0000004', 'Android phone')];
  var sentNow = []; var writes = [];
  var realFetch = global.fetch;
  global.fetch = async function (url, init) { sentNow.push({ url: String(url), init: init }); return { ok: true, status: 201, text: async function () { return ''; } }; };
  var dbStub = { from: function () { var q = { update: function (p) { writes.push(p); return q; }, eq: function () { return q; }, then: function (res) { return Promise.resolve({ data: [], error: null }).then(res); } }; return q; } };
  var rung = await SRV.ringDevices(dbStub, phones, askAlert, keys);
  var got = {}; phones.forEach(function (p) { var s = sentNow.filter(function (x) { return x.url === p.endpoint; })[0]; got[p.device_label] = s ? openOnPhone(p, s.init.body) : null; });
  check('the real sending code reached all four pretend devices', keys.ready && rung.devices === 4 && rung.delivered === 4 && sentNow.length === 4 && writes.length === 4, { rung: rung, sent: sentNow.length, ready: keys.ready });
  var iph = phoneReads(got.iPhone, 'https://hub.ktcus.com/'); var ipd = phoneReads(got.iPad, 'https://hub.ktcus.com/');
  check('what the iPhone and the iPad open is a ready-made alert that goes to the draft', iph !== 'failure' && ipd !== 'failure' && iph.navigate === 'https://hub.ktcus.com/?ask=4127' && ipd.navigate === iph.navigate && iph.title === askAlert.title, { iph: iph, ipd: ipd });
  check('what the Mac and the Android phone open is byte for byte the alert they got before this build', got.Mac === JSON.stringify(askAlert) && got['Android phone'] === JSON.stringify(askAlert));
  check('an old alerts program on an iPhone still finds every line it reads (title, text, link, tag) where it always was', (function () { var d = JSON.parse(got.iPhone); return d.title === askAlert.title && d.body === askAlert.body && d.url === '/?ask=4127' && d.tag === askAlert.tag && d.urgent === false; })());
  sentNow.length = 0;
  await SRV.ringDevices(dbStub, phones, PA.testPush(), keys);
  var plainGot = phones.map(function (p) { var s = sentNow.filter(function (x) { return x.url === p.endpoint; })[0]; return s ? openOnPhone(p, s.init.body) : null; });
  check('a plain alert (the test alert) goes out the same to all four, iPhone included: exactly as before', plainGot.every(function (t) { return t === JSON.stringify(PA.testPush()); }));
  check('every alert travels at high priority (AMX), and the way it is locked is untouched', sentNow.every(function (s) { return s.init.headers.Urgency === 'high' && s.init.headers['Content-Encoding'] === 'aes128gcm'; }));
  global.fetch = realFetch;
  var srvText = rd('src/lib/phone-alerts-server.js'); var routeText = rd('src/app/api/phone-alerts/route.js');
  check('every place that rings phones reads what kind of device each one is', SRV.PUSH_SUB_COLS === 'id, user_id, endpoint, p256dh, auth, active, device_label' && srvText.indexOf('.select(PUSH_SUB_COLS)') > 0 && routeText.indexOf('var SUB_COLS = PUSH_SUB_COLS;') > 0 && (routeText.match(/\.select\(SUB_COLS\)/g) || []).length === 2);
  check('the choice is made per device, in the one place that sends', srvText.indexOf('phoneOpensIt(s) ? textPhone : text') > 0 && srvText.indexOf('var textPhone = JSON.stringify(withPhoneLink(payload));') > 0 && srvText.indexOf('var text = JSON.stringify(payload);') > 0);

  // the alerts program, when an alert in that form reaches it anyway (an older iPhone, or a phone that hands it over)
  function arrive(data, readyMade) {
    var handlers = {}; var shown = [];
    var self = { addEventListener: function (n, fn) { handlers[n] = fn; }, skipWaiting: function () {}, location: { origin: 'https://hub.ktcus.com' },
      clients: { claim: function () { return Promise.resolve(); }, matchAll: function () { return Promise.resolve([]); }, openWindow: function () { return Promise.resolve(); } },
      registration: { showNotification: function (t, opt) { shown.push({ title: t, options: opt }); return Promise.resolve(); } } };
    vm.runInNewContext(swText, { self: self, URL: URL, Response: Response, setTimeout: setTimeout });
    var waits = [];
    var ev = { waitUntil: function (p) { waits.push(p); } };
    if (data !== null) { ev.data = { json: function () { return JSON.parse(data); } }; } else { ev.data = null; }
    if (readyMade) { ev.notification = { title: 'ready-made' }; }
    handlers.push(ev);
    return Promise.all(waits).then(function () { return shown; });
  }
  var sA = await arrive(JSON.stringify(withLink));
  check('shown by the alerts program, it has the same words and still says which page the phone opens', sA.length === 1 && sA[0].title === askAlert.title && sA[0].options.body === askAlert.body && sA[0].options.tag === askAlert.tag && sA[0].options.navigate === 'https://hub.ktcus.com/?ask=4127' && sA[0].options.data.url === '/?ask=4127', sA);
  var sB = await arrive(JSON.stringify(askAlert));
  check('the alert every other device gets is shown exactly as before: nothing new on it', sB.length === 1 && !('navigate' in sB[0].options) && sB[0].options.data.url === '/?ask=4127' && sB[0].title === askAlert.title);
  var sC = await arrive(JSON.stringify(Object.assign({}, askAlert, { url: 'https://elsewhere.example/', web_push: 8030, notification: { title: 'x', navigate: 'https://elsewhere.example/' } })));
  check('a page anywhere else is never passed on: the alert opens the Hub\'s front page', sC.length === 1 && !('navigate' in sC[0].options) && sC[0].options.data.url === '/', sC);
  var sD = await arrive(null, true);
  check('an alert the phone already holds ready-made is left to the phone (ours would only replace it with less)', sD.length === 0);
  var sE = await arrive(null, false);
  check('an alert with no text at all still shows the plain "Open the Hub" line, as before', sE.length === 1 && sE[0].title === 'KTC Hub' && sE[0].options.data.url === '/');

  // a Hub opened at a record link keeps the link through a sign-in
  function pretendWindow(pathname, search, breakStore) {
    var store = {};
    return { store: store, location: { pathname: pathname, search: search }, localStorage: {
      getItem: function (k) { if (breakStore) { throw new Error('storage off'); } return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { if (breakStore) { throw new Error('storage off'); } store[k] = String(v); },
      removeItem: function (k) { if (breakStore) { throw new Error('storage off'); } delete store[k]; } } };
  }
  var w1 = pretendWindow('/', '?ask=4127'); global.window = w1;
  var kept = BOX.keepAddressTap();
  var keptNote = w1.store[PA.TAP_LOCAL_KEY] ? JSON.parse(w1.store[PA.TAP_LOCAL_KEY]) : null;
  check('the Hub opened at a draft link writes the link down at once', kept === '/?ask=4127' && keptNote && keptNote.url === '/?ask=4127' && Math.abs(Date.now() - keptNote.at) < 5000, { kept: kept, note: keptNote });
  // ... the person is sent to the sign-in page (the address is lost), signs in, the Hub opens on its front page:
  w1.location = { pathname: '/', search: '' };
  var afterSignIn = [];
  var takeAfter = PA.makeTapTaker({ read: BOX.readSavedTap, clear: BOX.clearSavedTap, open: function (u) { afterSignIn.push(u); }, now: function () { return Date.now(); } });
  var rA = await takeAfter();
  check('after the sign-in the draft opens, although the address no longer says so', rA === '/?ask=4127' && JSON.stringify(afterSignIn) === '["/?ask=4127"]', { rA: rA, opened: afterSignIn });
  check('and the note is gone: the next time the Hub opens it goes nowhere by itself', w1.store[PA.TAP_LOCAL_KEY] === undefined && (await takeAfter()) === '' && afterSignIn.length === 1);
  var notKept = [['/', ''], ['/', '?ask=abc'], ['/', '?ask=0'], ['/', '?task=5'], ['/login', '?ask=5'], ['/', '?x=1&ask=77&y=2']].map(function (c) { var w = pretendWindow(c[0], c[1]); global.window = w; return BOX.keepAddressTap(); });
  check('only a real draft link on the Hub\'s own page is written down', JSON.stringify(notKept) === '["","","","","","/?ask=77"]', notKept);
  global.window = pretendWindow('/', '?ask=5', true);
  var quietKeep = BOX.keepAddressTap(); var quietRead = await BOX.readSavedTap(); var quietClear = await BOX.clearSavedTap();
  check('a phone that refuses to keep notes never breaks the page', quietKeep === '' && quietRead === null && quietClear === null);
  // two notes at once: the alerts program's and the page's own
  var w2 = pretendWindow('/', ''); global.window = w2;
  var both = makeStore(); global.caches = both.caches;
  both.data[PA.TAP_STORE + '|' + PA.TAP_KEY] = JSON.stringify({ url: '/?ask=4127', at: Date.now() - 60000 });
  w2.store[PA.TAP_LOCAL_KEY] = JSON.stringify({ url: '/?ask=4131', at: Date.now() - 1000 });
  var newer = await BOX.readSavedTap();
  check('with two notes the newer one is acted on', newer && newer.url === '/?ask=4131', newer);
  await BOX.clearSavedTap();
  check('and both are cleared together', both.note() === null && w2.store[PA.TAP_LOCAL_KEY] === undefined);
  both.data[PA.TAP_STORE + '|' + PA.TAP_KEY] = JSON.stringify({ url: '/?ask=4127', at: Date.now() - 2000 });
  w2.store[PA.TAP_LOCAL_KEY] = JSON.stringify({ url: '/?ask=4131', at: Date.now() - 11 * 60000 });
  var good = await BOX.readSavedTap();
  check('a stale note never wins over a fresh one', good && good.url === '/?ask=4127', good);
  var N2 = Date.now();
  check('the rule for two notes: newer good one; one good one; none good → the stale one is handed on only to be cleared', PA.newerTap({ url: '/?ask=1', at: N2 }, { url: '/?ask=2', at: N2 - 5 }, N2).url === '/?ask=1' && PA.newerTap(null, { url: '/?ask=2', at: N2 }, N2).url === '/?ask=2' && PA.newerTap(null, null, N2) === null && PA.tapLink(PA.newerTap({ url: '/?ask=1', at: 1 }, null, N2), N2) === '');
  delete global.caches; delete global.window;
  check('the page writes the link down the moment it starts, before the sign-in check sends anyone away', /import PhoneAlerts, \{ stopAlertsHere, keepAddressTap[^}]*\} from '\.\.\/components\/PhoneAlerts';/.test(pageText) && pageText.indexOf('useEffect(() => { keepAddressTap(); }, []);') > 0 && pageText.indexOf('useEffect(() => { keepAddressTap(); }, []);') < pageText.indexOf("String(window.location.search || '').match(/[?&]ask=([1-9][0-9]{0,14})(?:&|$)/)"));
  check('the names of the two notes are the ones the alerts program and the page share', PA.TAP_LOCAL_KEY === 'ktc-hub-alert-tap-v1' && PA.HUB_ADDRESS === 'https://hub.ktcus.com' && PA.PHONE_LINK_MARK === 8030);
  check('What\'s New says the phone opens the draft itself, and what an older iPhone does', /the phone itself now opens the Hub at the draft/.test(top) && /older than iOS 18\.4/.test(top));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  finished = true;
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log('TEST CRASHED: ' + (e && e.stack ? e.stack : e)); process.exit(1); });

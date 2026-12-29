// v55.83-AMJ — 29 Dec 2026, Max: "who has not downloaded the hb alerts on computer and phone....", "Yes, build it" (the Hub shows the reason), and about a phone
// whose settings showed every switch on: "he is not getting aleres on phone. yet it seems it was turned on".
// PROVES, on the REAL files with invented people, pretend devices and a pretend database:
//   1. what a device says about itself, and that it says nothing when it is on; 2. the Hub takes fixed words only, about the signed-in person only, once a day;
//   3. the owner's list says the reason and the way out, for each missing place; 4. a list that cannot read the reasons still shows; 5. deliberate breaks are caught.
//   node __tests__/test-device-reason.cjs
const fs = require('fs'), path = require('path'); require('sucrase/register');
const ROOT = path.join(__dirname, '..'), rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0, finished = false; process.exitCode = 1; process.on('exit', () => { if (!finished) console.log('TEST STOPPED BEFORE ITS END'); });
const check = (n, ok, info) => { if (ok) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 600) : '')); } };
const R = require('../src/lib/device-reason'), PA = require('../src/lib/phone-alerts'), eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const id = n => '00000000-0000-4000-8000-00000000000' + n, DANA = id(1), SAM = id(2), LEE = id(3), KIM = id(4), PAT = id(5), REX = id(6), BOSS = id(7);
const NOW = Date.parse('2026-12-29T21:00:00Z'), ago = h => new Date(NOW - h * 3600000).toISOString();
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/159.0.0.0 Safari/537.36', DROID = 'Mozilla/5.0 (Linux; Android 10; K) Chrome/159.0.0.0 Mobile Safari/537.36', WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/159.0.0.0 Safari/537.36', IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Safari/604.1';

const can = { hasSW: true, hasPush: true, hasNotification: true, signedIn: true, serverReady: true }, droid = { ...can, isAndroid: true, standalone: true };
const says = (d, trouble, off) => R.deviceReport(d, PA.alertState(d), trouble, off);
function rules(L) {
  const bad = []; const ok = (n, v) => { if (!v) bad.push(n); }; const say = (d, t, o) => L.deviceReport(d, PA.alertState(d), t, o);
  ok('on: silent', say({ ...droid, permission: 'granted', subscribed: true }) === null);
  ok('another phone rings: silent', say({ ...can, isIos: true, phoneOn: true }) === null);
  ok('blocked in the app', eq(say({ ...droid, permission: 'denied' }), { place: 'phone', state: 'blocked', why: 'app' }));
  ok('blocked in Chrome', say({ ...droid, standalone: false, permission: 'denied' }).why === 'browser');
  ok('not pressed', eq(say({ ...droid, permission: 'default' }), { place: 'phone', state: 'off', why: '' }));
  ok('question closed', say({ ...droid, permission: 'default' }, { why: 'closed' }).why === 'closed');
  ok('no address', eq(say({ ...droid, permission: 'granted' }, { why: 'AbortError' }), { place: 'phone', state: 'failed', why: 'AbortError' }));
  ok('allowed and still on its way: silent', say({ ...droid, permission: 'granted' }) === null);
  ok('an old trouble says nothing once the permission is gone', say({ ...droid, permission: 'default' }, { why: 'AbortError' }).state === 'off');
  ok('removed by the owner', say({ ...droid, permission: 'granted' }, null, 'removed_by_owner').why === 'removed');
  ok('a computer', say({ ...can, permission: 'denied' }).place === 'computer' && say({ ...can, permission: 'denied' }).why === '');
  ok('fixed words only', L.cleanReport({ place: 'phone', state: 'failed', why: 'call me on 555' }) === null && L.cleanReport({ place: 'desk', state: 'off' }) === null && L.cleanReport({ place: 'phone', state: 'on' }) === null && L.cleanReport({ place: 'phone', state: 'failed', why: 'x'.repeat(40) + 'Error' }) === null);
  const m = L.missingReasons(['phone', 'computer'], [{ at: ago(9), data: { place: 'phone', state: 'off', why: '' } }, { at: ago(2), data: { place: 'phone', state: 'blocked', why: 'app', label: 'Android phone' } }], [], [{ at: ago(1), ua: WIN }], NOW);
  ok('the newest word counts', /old “blocked”/.test(m.phone.says) && m.phone.at === ago(2));
  ok('a computer that was opened and says nothing yet', /opened on a computer/.test(m.computer.says) && m.computer.known === false);
  const off = (reason, at) => L.missingReasons(['phone'], [{ at: ago(20), data: { place: 'phone', state: 'off', why: '' } }], [{ label: 'iPhone', reason, at, carried: true }], [], NOW).phone;
  ok('a device that went off later counts more', /signed out/.test(off('signed_out', ago(3)).says) && /no longer answers/.test(off('gone', ago(3)).says));
  ok('and less when it is older', /not pressed/.test(off('signed_out', ago(30)).says));
  const w = L.reasonWords({ place: 'phone', state: 'blocked', why: 'app' });
  ok('the way out', /every switch of the phone is on/.test(w.says) && /Close the KTC Hub completely/.test(w.todo) && /Uninstall/.test(w.todo) && !/Settings/.test(w.todo));
  return bad;
}
console.log('\n1. What a device says, and what the owner reads');
check('every rule holds', eq(rules(R), []), rules(R));
check('an iPhone is told its own way', /On the iPhone: Settings/.test(R.reasonWords({ place: 'phone', state: 'blocked', label: 'iPhone' }).todo) && /Add to Home Screen/.test(R.reasonWords({ place: 'phone', state: 'ios_install' }).todo));
check('every state and every reason has words and something to do', ['off', 'blocked', 'ios_install', 'unsupported', 'failed'].every(s => ['phone', 'computer'].every(p => ['', 'app', 'browser', 'closed', 'removed', 'switched_off', 'not_saved', 'no_address', 'AbortError'].every(w => { const x = R.reasonWords({ place: p, state: s, why: w }); return x.says && x.todo && !/undefined|null/.test(x.says + x.todo); }))));
check('the name of an error is kept, anything else is not', R.whyOf({ name: 'AbortError', message: 'x' }) === 'AbortError' && R.whyOf({ name: 'Dana Example' }) === 'no_address' && R.whyOf(null) === 'no_address' && R.whyOf(new TypeError('y')) === 'no_address');
check('never opened there: the page to send', /not opened on a phone/.test(R.missingReasons(['phone'], [], [], [{ at: ago(1), ua: WIN }], NOW).phone.says) && /hub\.ktcus\.com\/phone/.test(R.missingReasons(['phone'], [], [], [], NOW).phone.todo));
check('a phone in “Desktop site” is not called a computer', R.openedOn(LINUX) === 'maybe_phone' && R.openedOn(DROID) === 'phone' && R.openedOn(IOS) === 'phone' && R.openedOn(WIN) === 'computer' && R.openedOn('Mozilla/5.0 (X11; CrOS x86_64)') === 'computer' && R.openedOn('') === '');

// the pretend database: what it is asked is what the real one would answer
function makeDb() {
  const t = { users: [[DANA, 'Dana'], [SAM, 'Sam'], [LEE, 'Lee'], [KIM, 'Kim'], [BOSS, 'Boss']].map(x => ({ id: x[0], name: x[1], active: true })), hub_push_subscriptions: [], hub_loop_events: [], login_events: [] }; const db = { t, down: {}, asked: [] };
  db.from = n => { const f = []; let op = 'select', row = null, lim = null, ord = null; const q = {
    select() { return q; }, eq(c, v) { f.push(r => r[c] === v); return q; }, in(c, v) { f.push(r => v.includes(r[c])); return q; }, gte(c, v) { f.push(r => r[c] >= v); return q; }, not(c, o, v) { f.push(r => r[c] !== v && r[c] !== undefined); return q; },
    order(c, o) { ord = [c, o && o.ascending === false ? -1 : 1]; return q; }, limit(x) { lim = x; return q; }, insert(r) { op = 'insert'; row = r; return q; }, update() { throw Error('nothing may be changed'); }, delete() { throw Error('nothing may be deleted'); },
    then(a, b) { return Promise.resolve().then(() => { db.asked.push(n + ':' + op); if (db.down[n]) return { data: null, error: { code: 'X' } };
      if (op === 'insert') { if (t[n].some(r => r.token_hash === row.token_hash && r.kind === row.kind)) return { data: null, error: { code: '23505' } }; t[n].push({ id: t[n].length + 1, at: ago(0), ...row }); return { data: null, error: null }; }
      let out = t[n].filter(r => f.every(x => x(r))); if (ord) out = out.slice().sort((x, y) => (x[ord[0]] > y[ord[0]] ? 1 : -1) * ord[1]); if (lim !== null) out = out.slice(0, lim); return { data: out, error: null }; }).then(a, b); } }; return q; };
  return db;
}
let WHO = null; const gp = require.resolve('../src/lib/route-guards');
require.cache[gp] = { id: gp, filename: gp, loaded: true, exports: { requireSignedIn: async () => WHO || { error: 'Sign in', status: 401 }, isAdminRole: r => r === 'super_admin' || r === 'admin', guardFail: r => Response.json({ ok: false }, { status: r.status || 401 }) } };
const ROUTE = require('../src/app/api/phone-alerts/route.js'), S = require('../src/lib/device-reason-server');
const call = async (body, ua) => { const r = await ROUTE.POST({ headers: { get: h => String(h).toLowerCase() === 'user-agent' ? ua || '' : '' }, json: async () => body }); return { s: r.status, j: await r.json() }; };

(async () => {
  console.log('\n2. The Hub writes it down');
  let db = makeDb(); const as = (u, role) => { WHO = { userId: u, authUserId: u, role: role || 'user', db }; };
  WHO = null; check('nobody signed in: refused', (await call({ action: 'device_state', place: 'phone', state: 'off', why: '' })).s === 401);
  as(DANA); let r = await call({ action: 'device_state', place: 'phone', state: 'blocked', why: 'app', person: SAM, user_id: SAM, person_id: SAM }, LINUX); const l = db.t.hub_loop_events[0];
  check('it is about the signed-in person, whatever the page sends', r.j.ok && l.person_id === DANA && l.actor_id === DANA && l.subject === 'DEV:' + DANA && l.kind === 'device_state', l);
  check('only the words and what the device is: no address, no key, no browser text', eq(l.data, { place: 'phone', state: 'blocked', why: 'app', label: 'Android phone' }) && /^[a-f0-9]{64}$/.test(l.token_hash) && /^[A-Z]{2,6}:.{1,80}$/.test(l.subject) && /^[a-z_]{2,30}$/.test(l.kind), l);
  await call({ action: 'device_state', place: 'phone', state: 'blocked', why: 'app' }, LINUX); check('the same again on the same day is one line, and no error', db.t.hub_loop_events.length === 1);
  await S.noteDevice(db, DANA, { place: 'phone', state: 'blocked', why: 'app' }, 'Android phone', Date.now() + 86400000); check('the next day it is said again', db.t.hub_loop_events.length === 2);
  await call({ action: 'device_state', place: 'phone', state: 'off', why: '' }, LINUX); check('something new is said at once', db.t.hub_loop_events.length === 3);
  r = await call({ action: 'device_state', place: 'phone', state: 'failed', why: 'my number is 555' }); check('a free text is refused and not kept', r.s === 400 && db.t.hub_loop_events.length === 3);
  db.down.hub_loop_events = true; r = await call({ action: 'device_state', place: 'computer', state: 'off', why: '' }, WIN); check('the database is away: said so, nothing breaks', r.s === 503 && r.j.ok === false);
  as(DANA); check('the list stays the owner’s', (await call({ action: 'people' })).s === 403);

  console.log('\n3. The owner’s list');
  db = makeDb(); as(BOSS, 'super_admin'); const sub = (u, label, active, more) => db.t.hub_push_subscriptions.push({ id: 's' + db.t.hub_push_subscriptions.length, user_id: u, device_label: label, active, last_seen_at: ago(3), ended_at: null, ended_reason: null, ...more }); const now = Date.now(), at = h => new Date(now - h * 3600000).toISOString();
  sub(DANA, 'Windows computer', true); sub(SAM, 'iPhone', true); sub(SAM, 'Windows computer', true); sub(LEE, 'iPhone', false, { ended_at: at(30), ended_reason: 'signed_out' });
  db.t.hub_loop_events.push({ id: 1, person_id: DANA, subject: 'DEV:' + DANA, kind: 'device_state', at: at(2), data: { place: 'phone', state: 'blocked', why: 'app', label: 'Android phone' } });
  db.t.hub_loop_events.push({ id: 2, person_id: DANA, subject: 'DEV:' + DANA, kind: 'chat_problem', at: at(1), data: { place: 'phone', state: 'off', why: '' } });
  db.t.login_events.push({ user_id: KIM, event_type: 'login', occurred_at: at(5), user_agent: LINUX }, { user_id: LEE, event_type: 'login', occurred_at: at(4), user_agent: WIN }, { user_id: KIM, event_type: 'heartbeat', occurred_at: at(1), user_agent: DROID });
  r = await call({ action: 'people' }); const P = Object.fromEntries(r.j.list.map(p => [p.name, p]));
  check('a blocked phone: the reason, the day, the way out', eq(P.Dana.missing, ['phone']) && /old “blocked”/.test(P.Dana.reasons.phone.says) && P.Dana.reasons.phone.at === at(2) && !P.Dana.reasons.computer, P.Dana);
  check('somebody who has both: nothing is said', eq(P.Sam.missing, []) && eq(P.Sam.reasons || {}, {}));
  check('signed out on the phone, and a computer that did not say why yet', /signed out/.test(P.Lee.reasons.phone.says) && /opened on a computer/.test(P.Lee.reasons.computer.says), P.Lee);
  check('a phone in “Desktop site”; the heartbeats are not asked', /looks like a phone with “Desktop site” on/.test(P.Kim.reasons.phone.says) && P.Kim.reasons.phone.at === at(5), P.Kim);
  check('the people who have both are not asked about', db.asked.filter(x => /login_events/.test(x)).length === 1);
  const React = require('react'), RDS = require('react-dom/server'), BOX = require('../src/components/PhoneAlerts'), draw = (c, p) => RDS.renderToStaticMarkup(React.createElement(c, p));
  let h = draw(BOX.ReachList, { reach: { list: r.j.list, counts: r.j.counts }, armed: '', onRemoveDevice() {} });
  check('it stands under the name, once for each missing place', (h.match(/data-phone-alerts="person-why"/g) || []).length === 7 && /Phone:<\/b> Chrome on this phone still holds an old/.test(h) && /What to do: 1\. Close the KTC Hub completely/.test(h), (h.match(/person-why/g) || []).length);
  check('the old line “never turned on” does not stand beside a reason', !/Alerts were never turned on/.test(h) && !/No device rings for this person/.test(h));
  db.down.login_events = true; r = await call({ action: 'people' }); h = draw(BOX.ReachList, { reach: { list: r.j.list, counts: r.j.counts }, armed: '', onRemoveDevice() {} });
  check('the reasons cannot be read: the list shows as before', r.j.ok && r.j.list.length === 5 && !r.j.list.some(p => p.reasons) && /No device rings for this person/.test(h) && !/person-why/.test(h));
  check('the time is the time in New York', BOX.momentWords('2026-12-29T13:36:10Z') === 'Dec 29, 8:36 AM', BOX.momentWords('2026-12-29T13:36:10Z'));

  console.log('\n4. The person who is blocked');
  const panel = device => draw(BOX.PhoneAlertsPanel, { state: 'blocked', device, onClose() {}, onTurnOn() {}, onTurnOff() {}, onTest() {}, onInstall() {} });
  h = panel({ isAndroid: true }); check('on Android: the switch, then the icon, then install again; also in Arabic', /Is it on already\?/.test(h) && /open it from its icon/.test(h) && /Uninstall/.test(h) && /lang="ar"/.test(h) && !/iPhone:/.test(h));
  h = panel({ isIos: true }); check('on an iPhone and on a computer only their own step', /iPhone: Settings/.test(h) && !/Uninstall/.test(h) && /lock at the left/.test(panel({})) && !/Uninstall/.test(panel({})));
  const box = rd('src/components/PhoneAlerts.jsx'), pg = rd('src/app/page.jsx');
  check('a change in the settings of the phone is read at once', /navigator\.permissions\.query\(\{ name: 'notifications' \}\)/.test(box) && /addEventListener\('change', changed\)/.test(box));
  check('the owner has a button with a name that says it', /if \(isSuperAdmin\) nhAlso\.push\(\{ label: 'Who gets alerts · phone and computer'/.test(pg));

  console.log('\n5. Deliberate breaks');
  const src = rd('src/lib/device-reason.js'), load = s => { const m = { exports: {} }; new Function('exports', 'module', 'require', require('sucrase').transform(s, { transforms: ['imports'] }).code)(m.exports, m, require); return m.exports; };
  [['the oldest word is taken', 'return ms(b.at) - ms(a.at); })[0];\n    var off', 'return ms(a.at) - ms(b.at); })[0];\n    var off'], ['any text is taken', '!ERROR_NAME.test(why)) { return null; }', 'false) { return null; }'], ['a device that is on speaks too', "if (STATES.indexOf(state) === -1) { return null; }\n  if (state === 'blocked')", "if (state === 'blocked')"],
    ['a later sign-out is not seen', '(!off || ms(said.at) >= ms(off.at))', '(true)'], ['blocked sends to the settings again', "x.state === 'blocked' && (x.why === 'app' || x.why === 'browser')", 'false'], ['the reason of a failed try is lost', "state: 'failed', why: trouble.why", "state: 'off', why: ''"]]
    .forEach(([n, a, b]) => { const found = src.split(a).length === 2; check('caught: ' + n, found && rules(load(src.replace(a, () => b))).length > 0, found ? undefined : 'not found once'); });
  finished = true; process.exitCode = fail ? 1 : 0; console.log('\n' + pass + ' passed, ' + fail + ' failed');
})().catch(e => { console.log('STOPPED: ' + (e && e.stack)); process.exit(1); });

// The Hub itself knows which alerts it sent — v55.83-AIC.2.
// Max 20 Dec 2026, after retesting the alert tap on his iPhone: "Didn't work." Then: "all of these alerts should come under my work
// feed, a separate place that talks about phone alerts. Okay, so I can find my phone alerts also on my dashboard." and "It should
// know whether I have the app on my phone or not. That message keeps coming up, and I already have it on my phone."
// What the Hub's records of that retest showed: the alerts were accepted for the iPhone; after the first tap the Hub page on that
// phone loaded from the start and Accounting never opened. The phone had restarted the Hub at its front page and the link was gone.
// So nothing may depend on what the phone passes along: every alert is written on a history line, and the page asks for its own.
// PROVES (the REAL rules, the REAL server code with real alert keys and a pretend database and phone service, the REAL screens drawn
// to text, and the text of the changed files; no network, no live data, no SQL; invented people and numbers):
//   1. what is written down for an alert, and that it fits the history table's own rules;
//   2. the list a person sees: newest first, one entry per thing, NEW until that person opened it in the Hub;
//   3. which alert opens by itself: only on a phone, only fresh, only once, never at a desk; and how the page knows it was away
//      when the phone froze it without a word;
//   4. the server: every ring is written down for every person (phone or not); the alert still goes out when the history cannot be
//      written; nothing is written or read when alerts are not set up; a person reads and opens only their own; nothing is changed;
//   5. the route: the two new questions answer from the sign-in, before the "switched on" check;
//   6. the bar and the box stop asking for Add to Home Screen when a phone of this person already rings;
//   7. the page: the list sits on Home above the work feed, and every road that opens a draft marks its alert opened.
//   node __tests__/test-alerts-known-to-hub.js
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0, finished = false;
process.exitCode = 1; // a test that stops before its last line must not leave quietly
process.on('exit', function () { if (!finished) { console.log('TEST STOPPED BEFORE ITS END'); } });
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }

var PA = require('../src/lib/phone-alerts');
var SRV = require('../src/lib/phone-alerts-server');
var WP = require('../src/lib/web-push-lite');
var BOX = require('../src/components/PhoneAlerts');
var React = require('react');
var RDS = require('react-dom/server');

var DANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; var OWNER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; var OWNER2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
var askAlert = { kind: 'preload_ask', title: 'KTC Hub · Dana asks about a draft invoice', body: 'Release 1002-9001 · AMERICA 9001. Tap to open it and answer. It can be confirmed without your answer.', tag: 'preload-ask-4127', urgent: false, url: '/?ask=4127' };
// the history table's own rules (sql/v55-83-AID-loop.sql, run on live 20 Dec 2026)
var TABLE_SUBJECT = /^[A-Z]{2,6}:.{1,80}$/; var TABLE_KIND = /^[a-z_]{2,30}$/;

// A pretend database with the two tables this code touches. It answers like the real client: a chain that is awaited.
// opts.failLog = every call on the history table fails (the table is not there).
function makeDb(opts) {
  var o = opts || {};
  var db = { tables: { hub_push_subscriptions: [], hub_loop_events: [] }, calls: [], nextId: 1, clock: Date.parse('2026-12-20T20:00:00Z') };
  db.from = function (table) {
    var q = { table: table, op: 'select', filters: [], payload: null, lim: 1000, ord: null };
    var rowsOf = function () {
      return (db.tables[table] || []).filter(function (r) {
        return q.filters.every(function (f) {
          if (f[0] === 'eq') { return r[f[1]] === f[2]; }
          if (f[0] === 'in') { return f[2].indexOf(r[f[1]]) >= 0; }
          if (f[0] === 'gt') { return r[f[1]] > f[2]; }
          if (f[0] === 'gte') { return String(r[f[1]]) >= String(f[2]); }
          return true;
        });
      });
    };
    var run = function () {
      db.calls.push({ table: table, op: q.op, filters: q.filters.slice(), payload: q.payload });
      if (table === 'hub_loop_events' && o.failLog) { return { data: null, error: { message: 'relation "public.hub_loop_events" does not exist' } }; }
      if (q.op === 'insert') {
        (Array.isArray(q.payload) ? q.payload : [q.payload]).forEach(function (r) { db.clock += 10; db.tables[table].push(Object.assign({ id: db.nextId++, at: new Date(db.clock).toISOString(), loop_id: null }, r)); });
        return { data: null, error: null };
      }
      if (q.op === 'update') { rowsOf().forEach(function (r) { Object.assign(r, q.payload); }); return { data: null, error: null }; }
      var out = rowsOf().slice();
      if (q.ord) { out.sort(function (a, b) { return q.ord.asc ? a[q.ord.col] - b[q.ord.col] : b[q.ord.col] - a[q.ord.col]; }); }
      return { data: out.slice(0, q.lim).map(function (r) { return Object.assign({}, r); }), error: null };
    };
    q.select = function () { return q; };
    q.insert = function (p) { q.op = 'insert'; q.payload = p; return q; };
    q.update = function (p) { q.op = 'update'; q.payload = p; return q; };
    q.delete = function () { q.op = 'delete'; return q; };
    q.eq = function (c, v) { q.filters.push(['eq', c, v]); return q; };
    q.in = function (c, v) { q.filters.push(['in', c, v]); return q; };
    q.gt = function (c, v) { q.filters.push(['gt', c, v]); return q; };
    q.gte = function (c, v) { q.filters.push(['gte', c, v]); return q; };
    q.order = function (c, x) { q.ord = { col: c, asc: !(x && x.ascending === false) }; return q; };
    q.limit = function (n) { q.lim = n; return q; };
    q.then = function (res, rej) { return Promise.resolve().then(run).then(res, rej); };
    return q;
  };
  return db;
}
function phone(userId, label, n) {
  var ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  var host = label === 'Android phone' ? 'https://fcm.googleapis.com/fcm/send/pretend-' : 'https://web.push.apple.com/QGpretend-';
  return { id: 'dev-' + n, user_id: userId, endpoint: host + String(n) + '-000000000000', p256dh: WP.b64u(ecdh.getPublicKey()), auth: WP.b64u(crypto.randomBytes(16)), active: true, device_label: label };
}
function alertItem(id, order, ageMs, nowMs, opened) {
  return { id: id, subject: 'ASK:' + order, what: 'preload_ask', title: askAlert.title, body: askAlert.body, url: '/?ask=' + order, at: new Date(nowMs - ageMs).toISOString(), times: 1, devices: 1, delivered: 1, on: ['iPhone'], opened_at: opened ? new Date(nowMs).toISOString() : null };
}

(async function main() {
  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n1. What is written down for an alert');
  check('an Ask Max alert is about its draft; a team message about that message; a test is a test', PA.alertSubject(askAlert) === 'ASK:4127' && PA.alertSubject({ kind: 'preload_answer', url: '/?ask=88' }) === 'ASK:88' && PA.alertSubject({ kind: 'team_message', id: 55 }) === 'MSG:55' && PA.alertSubject({ kind: 'test' }) === 'TEST:alert');
  check('an alert with nothing to name it by is not written down', PA.alertSubject({ kind: 'preload_ask', url: '/' }) === '' && PA.alertSubject({ kind: 'preload_ask', url: '/?ask=0' }) === '' && PA.alertSubject({ kind: 'team_message', id: '' }) === '' && PA.alertSubject({ kind: 'something' }) === '' && PA.alertSubject(null) === '');
  var lines = PA.alertLines(askAlert, [OWNER, OWNER2, OWNER], [{ user_id: OWNER, ok: true, label: 'iPhone' }, { user_id: OWNER, ok: false, label: 'Android phone' }], DANA, 1766260800000, 'a1b2c3');
  check('one "rang" line per person (a person named twice counts once), one line per device tried', lines.length === 4 && lines.filter(function (l) { return l.kind === 'rang'; }).length === 2 && lines[1].kind === 'sent' && lines[2].kind === 'refused' && lines[3].person_id === OWNER2, lines.map(function (l) { return l.kind + ':' + l.person_id.slice(0, 2); }));
  check('every line fits the history table\'s own rules, and all have the same fields (they are added together)', lines.every(function (l) { return TABLE_SUBJECT.test(l.subject) && TABLE_KIND.test(l.kind) && Object.keys(l).join() === 'subject,kind,actor_id,person_id,data'; }));
  var d0 = lines[0].data; var d3 = lines[3].data;
  check('the line says what the alert said, which page it opens, and which devices took it', d0.title === askAlert.title && d0.body === askAlert.body && d0.url === '/?ask=4127' && d0.what === 'preload_ask' && d0.devices === 2 && d0.delivered === 1 && JSON.stringify(d0.on) === '["iPhone"]' && d0.ring === '1766260800000-a1b2c3' && d0.started === 1766260800000 && lines[0].actor_id === DANA, d0);
  check('a person with no phone still gets their line (0 devices)', d3.devices === 0 && d3.delivered === 0 && d3.on.length === 0 && d3.ring === d0.ring);
  check('a device line carries no alert text, only the device kind', JSON.stringify(Object.keys(lines[1].data)) === '["ring","device","blind"]' && lines[1].data.device === 'iPhone' && lines[1].data.blind === true);
  check('nothing a person typed can make a line too long', (function () { var big = PA.alertLines({ kind: 'preload_ask', url: '/?ask=4127', title: 'T'.repeat(900), body: 'B'.repeat(900) }, [OWNER], [], null, 1, 'x')[0].data; return big.title.length === 120 && big.body.length === 300; })());
  check('a link that is not a page of this Hub is written as the front page', PA.alertLines({ kind: 'test', url: '//evil.example/x' }, [OWNER], [], null, 1, 'x')[0].data.url === '/' && PA.alertOpens('//evil.example/?ask=1') === '' && PA.alertOpens('/?ask=4127') === '/?ask=4127' && PA.alertOpens('/') === '' && PA.alertOpens('/?ask=4127&x=1') === '');

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n2. The list a person sees');
  var ev = []; var id = 1; var t0 = Date.parse('2026-12-20T19:00:00Z');
  function addLines(ls, at) { ls.forEach(function (l) { ev.push(Object.assign({ id: id++, at: new Date(at).toISOString() }, l)); }); }
  addLines(PA.alertLines({ kind: 'team_message', id: 77, title: 'KTC Hub · message from Dana', body: 'Open the Hub to read it and acknowledge.', url: '/' }, [OWNER, OWNER2], [{ user_id: OWNER, ok: true, label: 'iPhone' }], DANA, t0, 'm'), t0);
  addLines(PA.alertLines(askAlert, [OWNER, OWNER2], [{ user_id: OWNER, ok: true, label: 'iPhone' }], null, t0 + 60000, 'r1'), t0 + 60000);
  addLines(PA.alertLines(askAlert, [OWNER, OWNER2], [{ user_id: OWNER, ok: true, label: 'iPhone' }], null, t0 + 120000, 'r2'), t0 + 120000);
  ev.push({ id: id++, at: new Date(t0 + 130000).toISOString(), subject: 'TKT:9', kind: 'rang', actor_id: null, person_id: OWNER, data: { devices: 1, ring: 'loop' } }); // a line of the Loop itself: no alert text
  var list = PA.myAlertList(ev, OWNER);
  check('newest first; a draft that rang twice is ONE entry (its newest ring, "rang 2 times"); lines without an alert text are left out', list.length === 2 && list[0].subject === 'ASK:4127' && list[0].times === 2 && list[0].url === '/?ask=4127' && list[1].subject === 'MSG:77' && list[1].url === '' && list[0].opened_at === null, list);
  check('the words under an alert say where it rang', PA.alertRangWords(list[0]) === 'Rang on your iPhone · rang 2 times' && /No phone rang/.test(PA.alertRangWords(PA.myAlertList(ev, OWNER2)[0])) && PA.alertRangWords({ devices: 2, delivered: 0 }) === 'Your phone could not be reached');
  var askRing = list[0].id;
  ev.push({ id: id++, at: new Date(t0 + 200000).toISOString(), subject: 'ASK:4127', kind: 'opened', actor_id: OWNER, person_id: OWNER, data: { via: 'hub', rang: askRing } });
  list = PA.myAlertList(ev, OWNER);
  check('once the person opened it in the Hub it shows as opened', list[0].opened_at === new Date(t0 + 200000).toISOString() && list[1].opened_at === null);
  check('each person opens their own: the other owner still has it as new', PA.myAlertList(ev, OWNER2)[0].subject === 'ASK:4127' && PA.myAlertList(ev, OWNER2)[0].opened_at === null);
  addLines(PA.alertLines(askAlert, [OWNER], [{ user_id: OWNER, ok: true, label: 'iPhone' }], null, t0 + 300000, 'r3'), t0 + 300000);
  list = PA.myAlertList(ev, OWNER);
  check('asked about again after that: NEW again (an "opened" from before the newest ring does not count)', list[0].subject === 'ASK:4127' && list[0].opened_at === null && list[0].times === 3, list[0]);
  check('nobody sees another person\'s alerts', PA.myAlertList(ev, DANA).length === 0);
  var many = []; for (var i = 1; i <= 60; i++) { many.push({ id: i, at: new Date(t0 + i).toISOString(), subject: 'ASK:' + i, kind: 'rang', person_id: OWNER, data: { title: 'T', what: 'preload_ask', url: '/?ask=' + i } }); }
  check('the list stops at ' + PA.ALERTS_SHOWN + ' entries, the newest ones', PA.myAlertList(many, OWNER).length === PA.ALERTS_SHOWN && PA.myAlertList(many, OWNER)[0].id === 60);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n3. Which alert opens by itself');
  var NOW = Date.parse('2026-12-20T20:00:00Z');
  var fresh = [alertItem(12, 4128, 20000, NOW, false), alertItem(11, 4127, 60000, NOW, false)];
  check('THE FAILED RETEST: iPhone, the Hub just opened with no link at all: the newest unopened alert about a record opens', (PA.alertToOpen(fresh, { carried: true, when: 'start', nowMs: NOW }) || {}).id === 12);
  check('at a desk nothing opens by itself', PA.alertToOpen(fresh, { carried: false, when: 'start', nowMs: NOW }) === null);
  check('an alert already opened, or already taken on this page, is passed over', (PA.alertToOpen([alertItem(12, 4128, 20000, NOW, true), fresh[1]], { carried: true, when: 'start', nowMs: NOW }) || {}).id === 11 && (PA.alertToOpen(fresh, { carried: true, when: 'start', nowMs: NOW, done: { 12: true } }) || {}).id === 11 && PA.alertToOpen(fresh, { carried: true, when: 'start', nowMs: NOW, done: { 12: true, 11: true } }) === null);
  check('just opened: 30 minutes, not longer', !!PA.alertToOpen([alertItem(1, 5, 29 * 60000, NOW, false)], { carried: true, when: 'start', nowMs: NOW }) && PA.alertToOpen([alertItem(1, 5, 31 * 60000, NOW, false)], { carried: true, when: 'start', nowMs: NOW }) === null && PA.ALERT_JUMP_START_MS === 1800000);
  check('back from the background: only an alert that arrived while the Hub was away, and within 10 minutes', (function () {
    var away = NOW - 5 * 60000;
    var arrivedWhileAway = [alertItem(1, 5, 60000, NOW, false)]; var wasThereBefore = [alertItem(2, 6, 7 * 60000, NOW, false)];
    return !!PA.alertToOpen(arrivedWhileAway, { carried: true, when: 'back', nowMs: NOW, awayFrom: away }) && PA.alertToOpen(wasThereBefore, { carried: true, when: 'back', nowMs: NOW, awayFrom: away }) === null &&
      PA.alertToOpen([alertItem(3, 7, 11 * 60000, NOW, false)], { carried: true, when: 'back', nowMs: NOW, awayFrom: NOW - 20 * 60000 }) === null && PA.alertToOpen(arrivedWhileAway, { carried: true, when: 'back', nowMs: NOW, awayFrom: 0 }) === null && PA.ALERT_JUMP_BACK_MS === 600000;
  })());
  check('a look that is neither (the once-a-minute look) never opens anything', PA.alertToOpen(fresh, { carried: true, when: 'peek', nowMs: NOW }) === null && PA.alertToOpen(fresh, { carried: true, nowMs: NOW }) === null);
  check('an alert with nothing to open (a team message), a broken time or a time from the future is passed over', PA.alertToOpen([Object.assign(alertItem(1, 5, 1000, NOW, false), { url: '' })], { carried: true, when: 'start', nowMs: NOW }) === null && PA.alertToOpen([Object.assign(alertItem(1, 5, 1000, NOW, false), { at: 'never' })], { carried: true, when: 'start', nowMs: NOW }) === null && PA.alertToOpen([alertItem(1, 5, -5 * 60000, NOW, false)], { carried: true, when: 'start', nowMs: NOW }) === null && PA.alertToOpen(fresh, { carried: true, when: 'start', nowMs: NaN }) === null && PA.alertToOpen(null, { carried: true, when: 'start', nowMs: NOW }) === null);

  // a phone can freeze the Hub and wake it without telling the page: since when was it away?
  check('the phone said "hidden": away since then, whatever the gap', PA.awaySince(NOW - 5000, NOW - 1000, NOW) === NOW - 5000);
  check('the phone said nothing, but the page last ran more than ' + (PA.ALERT_FROZEN_MS / 1000) + ' seconds ago: away since its last note', PA.awaySince(0, NOW - 180000, NOW) === NOW - 180000 && PA.awaySince(0, NOW - PA.ALERT_FROZEN_MS - 1, NOW) === NOW - PA.ALERT_FROZEN_MS - 1);
  check('a short hiccup, or a page that has been running all along, was not away', PA.awaySince(0, NOW - PA.ALERT_FROZEN_MS, NOW) === 0 && PA.awaySince(0, NOW - 5000, NOW) === 0 && PA.awaySince(0, NOW, NOW) === 0);
  check('broken numbers never make an absence', PA.awaySince(NaN, NaN, NOW) === 0 && PA.awaySince(0, 0, NOW) === 0 && PA.awaySince(undefined, NOW - 999999, NaN) === 0 && PA.awaySince(-5, NOW - 1000, NOW) === 0);
  check('the page notes that it runs often enough to tell a frozen page from a running one', PA.ALERT_BEAT_MS === 5000 && PA.ALERT_FROZEN_MS === 20000 && PA.ALERT_FROZEN_MS >= 3 * PA.ALERT_BEAT_MS);
  check('an alert that came during an absence found that way opens, like any other return', (function () {
    var away = PA.awaySince(0, NOW - 180000, NOW);
    return (PA.alertToOpen([alertItem(1, 5, 30000, NOW, false)], { carried: true, when: 'back', nowMs: NOW, awayFrom: away }) || {}).id === 1 && PA.alertToOpen([alertItem(1, 5, 30000, NOW, false)], { carried: false, when: 'back', nowMs: NOW, awayFrom: away }) === null;
  })());

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n4. The server (real alert keys, a pretend database and phone service)');
  var kp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  var jwk = kp.privateKey.export({ format: 'jwk' });
  var ENV = { HUB_PUSH_PRIVATE_KEY: jwk.d, HUB_PUSH_PUBLIC_KEY: WP.b64u(Buffer.concat([Buffer.from([4]), WP.fromB64u(jwk.x), WP.fromB64u(jwk.y)])) };
  var realFetch = global.fetch; var sent = [];
  global.fetch = async function (url, init) { sent.push(String(url)); var refuse = String(url).indexOf('fcm.googleapis.com') > 0; return { ok: !refuse, status: refuse ? 500 : 201, text: async function () { return ''; } }; };
  var db = makeDb();
  db.tables.hub_push_subscriptions.push(phone(OWNER, 'iPhone', 1), phone(OWNER, 'Android phone', 2));
  var rung = await SRV.ringPeople(db, [OWNER, OWNER2], askAlert, ENV);
  var log = db.tables.hub_loop_events;
  check('an Ask Max alert rings the owner\'s two devices (one refuses) and answers as before', rung.ready === true && rung.people === 2 && rung.devices === 2 && rung.delivered === 1 && sent.length === 2, rung);
  var AJ = 2; // v55.83-AJA: before the alert leaves, one "armed" line for each of the two devices (the fingerprint of its one-time token)
  check('before it leaves, one line for each device that can report back; it holds a fingerprint, never the token', log.slice(0, AJ).every(function (l) { return l.kind === 'armed' && l.person_id === OWNER && /^[0-9a-f]{64}$/.test(l.token_hash) && TABLE_KIND.test(l.kind) && TABLE_SUBJECT.test(l.subject) && JSON.stringify(Object.keys(l.data)) === '["ring","device"]'; }), log.slice(0, AJ));
  check('and is written down for BOTH owners: the one with phones (rang, sent, refused) and the one with none (rang)', log.length === 4 + AJ && log.filter(function (l) { return l.kind === 'rang'; }).length === 2 && log.filter(function (l) { return l.person_id === OWNER2; }).length === 1 && log.some(function (l) { return l.kind === 'refused' && l.data.device === 'Android phone'; }), log.map(function (l) { return l.kind; }));
  check('in two goes (before it leaves, and after), and nothing in the history is ever changed or deleted by this code', db.calls.filter(function (c) { return c.table === 'hub_loop_events'; }).length === 2 && db.calls.filter(function (c) { return c.table === 'hub_loop_events' && (c.op === 'update' || c.op === 'delete'); }).length === 0);
  var mineO = await SRV.myAlerts(db, OWNER, db.clock);
  check('the owner reads their own list: the alert, NEW, with the page it opens', mineO.ok && mineO.list.length === 1 && mineO.list[0].url === '/?ask=4127' && mineO.list[0].opened_at === null && mineO.list[0].delivered === 1 && mineO.list[0].devices === 2, mineO);
  var readCall = db.calls.filter(function (c) { return c.table === 'hub_loop_events' && c.op === 'select'; }).pop(); // (v55.83-AIC.3: the list read may be followed by a look at the question's own record)
  check('the read asks only for that person\'s lines of the last two weeks', readCall.table === 'hub_loop_events' && readCall.filters.some(function (f) { return f[0] === 'eq' && f[1] === 'person_id' && f[2] === OWNER; }) && readCall.filters.some(function (f) { return f[0] === 'gte' && f[1] === 'at' && f[2] === new Date(db.clock - 14 * 86400000).toISOString(); }) && PA.ALERTS_DAYS === 14);
  var ringId = mineO.list[0].id;
  var notMine = await SRV.markAlertOpened(db, DANA, ringId);
  var badId = await SRV.markAlertOpened(db, OWNER, 'x');
  var notRing = await SRV.markAlertOpened(db, OWNER, log.filter(function (l) { return l.kind === 'sent'; })[0].id);
  check('nobody can mark another person\'s alert, a line that is not an alert, or a made-up number', notMine.ok === false && notMine.why === 'not_yours' && badId.ok === false && notRing.ok === false && log.length === 4 + AJ, [notMine, badId, notRing]);
  var op1 = await SRV.markAlertOpened(db, OWNER, ringId);
  var op2 = await SRV.markAlertOpened(db, OWNER, ringId);
  var openedLines = log.filter(function (l) { return l.kind === 'opened'; });
  check('the owner opens it: ONE "opened in the Hub" line is added, and a second press adds nothing', op1.ok === true && op2.ok === true && op2.already === true && openedLines.length === 1 && openedLines[0].person_id === OWNER && openedLines[0].actor_id === OWNER && openedLines[0].data.via === 'hub' && openedLines[0].data.rang === ringId && TABLE_SUBJECT.test(openedLines[0].subject) && TABLE_KIND.test(openedLines[0].kind), openedLines);
  check('after that the owner\'s list shows it opened; the other owner\'s is still new', !!(await SRV.myAlerts(db, OWNER, db.clock)).list[0].opened_at && (await SRV.myAlerts(db, OWNER2, db.clock)).list[0].opened_at === null);
  check('still nothing was changed or deleted in the history', db.calls.filter(function (c) { return c.table === 'hub_loop_events' && (c.op === 'update' || c.op === 'delete'); }).length === 0);
  // the history table is not there (another copy of the Hub, or it fails): the alert must still go out
  var db2 = makeDb({ failLog: true });
  db2.tables.hub_push_subscriptions.push(phone(OWNER, 'iPhone', 3));
  sent.length = 0;
  var rung2 = await SRV.ringPeople(db2, [OWNER], askAlert, ENV);
  var mine2 = await SRV.myAlerts(db2, OWNER, Date.now());
  var op3 = await SRV.markAlertOpened(db2, OWNER, 1);
  check('when the history cannot be written the alert still goes out, nothing throws, and the list is simply empty', rung2.ready === true && rung2.delivered === 1 && sent.length === 1 && mine2.ok === false && mine2.list.length === 0 && op3.ok === false, [rung2, mine2, op3]);
  // alerts are not set up: nothing at all happens
  var db3 = makeDb();
  var rung3 = await SRV.ringPeople(db3, [OWNER], askAlert, {});
  check('with no alert keys nothing is read and nothing is written (as before)', rung3.ready === false && db3.calls.length === 0, rung3);
  var noted = await SRV.noteRing(makeDb(), [OWNER], { kind: 'unknown thing', title: 'x', url: '/' }, [], null);
  var boom = await SRV.noteRing({ from: function () { throw new Error('database down'); } }, [OWNER], askAlert, [], null);
  check('an alert that cannot be named is not written; a database that throws never reaches the caller', noted === false && boom === false);
  global.fetch = realFetch;

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n5. The route (/api/phone-alerts)');
  var route = rd('src/app/api/phone-alerts/route.js');
  var myAt = route.indexOf("if (action === 'my_alerts') {"); var opAt = route.indexOf("if (action === 'alert_opened') {"); var gateAt = route.indexOf("if (!k.ready) { return answer({ ok: false, error: 'Phone alerts are not switched on in the Hub yet.'");
  check('the two new questions sit after the sign-in check and before the "switched on" check', myAt > route.indexOf('var who = await requireSignedIn(req);') && opAt > myAt && gateAt > opAt);
  check('the person is the signed-in person, never an id from the screen', route.indexOf('await myAlerts(db, who.userId, Date.now())') > 0 && route.indexOf('await markAlertOpened(db, who.userId, body.id)') > 0 && route.indexOf('body.userId') < 0 && route.indexOf('body.person') < 0);
  check('the list comes with the Hub server\'s own time (a phone\'s clock may be wrong)', /return answer\(\{ ok: true, list: mineA\.list, known: mineA\.ok, now: Date\.now\(\) \}\);/.test(route));
  check('a test alert and a team message are written down too, after they were sent', route.indexOf('var selfRing = await armSelfTest(who, t.data, process.env);') > gateAt && route.indexOf('var tr = await ringDevices(db, t.data, testPush(), k, selfRing);') > route.indexOf('var selfRing = await armSelfTest(who, t.data, process.env);') && route.indexOf('await noteRing(db, [who.userId], testPush(), tr.per, who.userId, selfRing);') > route.indexOf('var tr = await ringDevices(db, t.data, testPush(), k, selfRing);') && route.indexOf('var rr = await ringPeople(db, people, teamMessagePush(msg, senderName), process.env, { actorId: who.userId, subs: subs.data || [] });') > 0); // v55.83-AJA: the team message goes through ringPeople, which writes it down
  check('the route still deletes nothing', route.indexOf('.delete(') < 0);
  check('the Hub tells the page how many of this person\'s devices are a phone or tablet', route.indexOf("minePhones: mine.phones") > 0 && route.indexOf("select('id, device_label')") > 0 && route.indexOf('isCarried(x.device_label)') > 0);
  var srv = rd('src/lib/phone-alerts-server.js');
  check('ringPeople writes the ring down after sending, for the people it was asked to ring', /out\.devices = r\.devices; out\.delivered = r\.delivered;\n[^\n]*\n    out\.noted = await noteRing\(db, ids, payload, r\.per, opts && opts\.actorId, ring\);/.test(srv) && srv.indexOf('.update(') === srv.lastIndexOf('.update(') && srv.indexOf('.delete(') < 0);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n6. The bar and the box: "It should know whether I have the app on my phone or not"');
  var safari = { signedIn: true, serverReady: true, isIos: true, standalone: false, hasSW: true, hasPush: false, hasNotification: false, permission: 'default', subscribed: false };
  check('Safari on an iPhone, no phone rings for this person yet: the bar and the box ask for Add to Home Screen (as before)', PA.gateState(safari) === 'ios_install' && PA.alertState(safari) === 'ios_install');
  var known = Object.assign({}, safari, { phoneOn: true });
  check('the same Safari, and a phone of this person already rings: NO bar, and the box says so', PA.gateState(known) === 'none' && PA.alertState(known) === 'on_phone');
  check('a browser that cannot ring at all says the same when a phone already rings', PA.alertState({ serverReady: true, isAndroid: true, hasSW: false, phoneOn: true }) === 'on_phone' && PA.alertState({ serverReady: true, isAndroid: true, hasSW: false }) === 'unsupported' && PA.gateState({ signedIn: true, serverReady: true, isAndroid: true, hasSW: false, phoneOn: true }) === 'none');
  var app = { signedIn: true, serverReady: true, isIos: true, standalone: true, hasSW: true, hasPush: true, hasNotification: true, permission: 'granted', subscribed: true, phoneOn: true };
  check('the Hub on the Home Screen itself is unchanged: On, no bar; and a first phone still gets the one-tap bar', PA.alertState(app) === 'on' && PA.gateState(app) === 'none' && PA.gateState(Object.assign({}, app, { permission: 'default', subscribed: false, phoneOn: false })) === 'turn_on');
  var boxHtml = RDS.renderToStaticMarkup(React.createElement(BOX.PhoneAlertsPanel, { state: 'on_phone', device: { isIos: true, standalone: false }, mine: 1, busy: '', error: '', note: '', canInstall: false, canTurnOff: true, reach: null, armed: '', onClose: function () {} }));
  check('the box: "On for your phone", nothing to set up, where the alerts come from, and the test button', BOX.ALERT_STATES.on_phone.label === 'On for your phone' && /Alerts are already on for your phone \(1 device of yours rings\)\. There is nothing to set up here\./.test(boxHtml) && /open the Hub from that icon/.test(boxHtml) && boxHtml.indexOf('data-phone-alerts="test"') > 0 && boxHtml.indexOf('data-phone-alerts="ios-steps"') < 0, boxHtml.slice(0, 400));
  var boxText = rd('src/components/PhoneAlerts.jsx');
  check('the box takes the phone count from the Hub\'s answer and hands it to the rules', boxText.indexOf("setPhoneOn(!!(j && typeof j.minePhones === 'number' && j.minePhones > 0));") > 0 && boxText.indexOf("ownerOff: !!isOwner && offReason === 'turned_off', phoneOn: phoneOn, computerOn: computerOn });") > 0 && boxText.indexOf("setComputerOn(j && typeof j.mineComputers === 'number' ? j.mineComputers > 0 : null);") > 0);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n7. Home → Phone alerts, and the page');
  var two = [alertItem(12, 4128, 20000, NOW, false), alertItem(11, 4127, 3600000, NOW, true), Object.assign(alertItem(10, 1, 7200000, NOW, true), { subject: 'MSG:77', what: 'team_message', title: 'KTC Hub · message from Dana', url: '' })];
  var feedHtml = RDS.renderToStaticMarkup(React.createElement(BOX.PhoneAlertsList, { list: two, all: false, fmtWhen: function () { return 'WHEN'; } }));
  check('the list: a heading with how many are new, the new one first with NEW and OPEN', /Phone alerts · 1 new/.test(feedHtml) && feedHtml.indexOf('data-new="1"') > 0 && feedHtml.indexOf('data-new="1"') < feedHtml.indexOf('data-new="0"') && (feedHtml.match(/data-phone-alerts="feed-open"/g) || []).length === 2 && />New</.test(feedHtml) && />Opened</.test(feedHtml));
  check('each line says who asks (without the "KTC Hub ·" in front), where it rang and when it was opened', feedHtml.indexOf('>Dana asks about a draft invoice<') > 0 && /WHEN · Rang on your iPhone/.test(feedHtml) && /opened in the Hub WHEN/.test(feedHtml) && feedHtml.indexOf('Acknowledge it in the message box') > 0);
  check('an empty list says so (the place is always there to find)', /Nothing is waiting for you\. Every alert the Hub sends to your phone is also listed here\./.test(RDS.renderToStaticMarkup(React.createElement(BOX.PhoneAlertsList, { list: [] }))));
  var lots = []; for (var j = 1; j <= 9; j++) { lots.push(Object.assign(alertItem(j, 100 + j, j * 1000, NOW, j > 2), j > 2 ? { done_at: new Date(NOW).toISOString(), done_how: 'Answered: looks good' } : {})); }
  var waitHtml = RDS.renderToStaticMarkup(React.createElement(BOX.PhoneAlertsList, { list: lots, all: false }));
  var shortHtml = RDS.renderToStaticMarkup(React.createElement(BOX.PhoneAlertsList, { list: lots, view: 'done', all: false })); var allHtml = RDS.renderToStaticMarkup(React.createElement(BOX.PhoneAlertsList, { list: lots, view: 'done', all: true }));
  check('everything that waits is shown; of the completed ones the newest five, and "Show all" brings the rest (v55.83-AIC.3: two views)', (waitHtml.match(/data-phone-alerts="feed-row"/g) || []).length === 2 && waitHtml.indexOf('feed-all') < 0 && (shortHtml.match(/data-phone-alerts="feed-row"/g) || []).length === 5 && /Show all 7 completed/.test(shortHtml) && (allHtml.match(/data-phone-alerts="feed-row"/g) || []).length === 7 && /Show fewer/.test(allHtml));
  check('no near-white on white: every colour of the list comes from the black look', feedHtml.indexOf('#fff;') < 0 && feedHtml.indexOf('background:white') < 0 && /background:#000000/.test(feedHtml));
  var page = rd('src/app/page.jsx');
  var feedAt = page.indexOf('<PhoneAlertsFeed onOpenLink={openHubLink}'); var workAt = page.indexOf('var homeFeed = <WorkFeed ');
  check('the list is on Home, above the work feed, once, and its Open uses the page\'s one opener', feedAt > page.indexOf("{tab === 'dashboard' && (") && feedAt < workAt && page.indexOf('<PhoneAlertsFeed ', feedAt + 1) < 0 && /import PhoneAlerts, \{ stopAlertsHere, keepAddressTap, PhoneAlertsFeed, alertOpenedHere[A-Za-z, ]* \} from '\.\.\/components\/PhoneAlerts';/.test(page));
  var openAt = page.indexOf('const openAskDraft = (order) => {');
  check('whatever road opens a draft from an alert, its alert is marked opened (before the "told twice" guard)', page.indexOf("alertOpenedHere('/?ask=' + orderNo);", openAt) > openAt && page.indexOf("alertOpenedHere('/?ask=' + orderNo);", openAt) < page.indexOf('if (lastAskOpened.current.order === orderNo', openAt));
  var effAt = boxText.indexOf("look('start', 0);"); var eff = boxText.slice(boxText.lastIndexOf('useEffect(function () {', effAt), boxText.indexOf('}, [signedIn]);', effAt));
  check('the page asks for its alerts at sign-in, when it comes back to the front, and regularly while showing (v55.83-AIC.3: twice a minute)', effAt > 0 && eff.indexOf("document.addEventListener('visibilitychange', onShow);") > 0 && eff.indexOf("window.addEventListener('pageshow', onShow);") > 0 && eff.indexOf("window.addEventListener('pagehide', onHide);") > 0 && /setInterval\(function \(\) \{ if \(document\.visibilityState !== 'hidden'\) \{ look\('peek', 0\); \} \}, ALERT_LOOK_MS\);/.test(eff) && PA.ALERT_LOOK_MS === 30000);
  check('a phone that freezes the Hub and wakes it without a word: the page notices by itself (a note every few seconds), and whoever notices first settles it once', /var beat = setInterval\(function \(\) \{\n      var now = Date\.now\(\);\n      if \(document\.visibilityState === 'hidden'\) \{ if \(!awayAt\) \{ awayAt = now; \} aliveAt = now; return; \}\n      var away = awaySince\(awayAt, aliveAt, now\); awayAt = 0; aliveAt = now;\n      if \(away\) \{ look\('back', away\); \}\n    \}, ALERT_BEAT_MS\);/.test(eff) && eff.indexOf("var away = awaySince(awayAt, aliveAt, now); awayAt = 0; aliveAt = now;\n      look(away ? 'back' : 'peek', away);") > 0 && eff.indexOf('clearInterval(beat);') > 0 && eff.indexOf("window.addEventListener('focus', onShow);") > 0 && eff.indexOf("window.removeEventListener('focus', onShow);") > 0);
  check('only a phone or tablet does something by itself: it puts the box of that alert in front (AKC), marks nothing as opened, and a box that was put off stays off', eff.indexOf('carried: !!(d.isIos || d.isAndroid)') > 0 && eff.indexOf('if (alertsBox.later[pick.id] > Date.now() || isQuiet() || onTheList(pick.at)) { return; } // v55.83-AMQ: it stands in the one list\n        putInFront(pick.id);') > 0 && eff.indexOf('markMyAlertOpened(') === -1 && eff.indexOf('openLinkRef') === -1);
  check('signed out, or the box gone: nothing listens and nothing of the last person stays', /if \(!signedIn \|\| typeof window === 'undefined' \|\| typeof document === 'undefined'\) \{\n[^\n]*\n      forgetMyAlerts\(\); return undefined;\n    \}/.test(eff) && eff.indexOf('clearInterval(minute);') > 0 && eff.indexOf("document.removeEventListener('visibilitychange', onShow);") > 0 && eff.indexOf("window.removeEventListener('pagehide', onHide);") > 0 && eff.indexOf('if (alertsBox.call === mineCall) { forgetMyAlerts(); }') > 0);
  // the store, run for real with a pretend Hub
  var calls = []; var serverList = [alertItem(31, 4130, 5000, Date.now(), false)];
  BOX.forgetMyAlerts();
  check('with nobody signed in the store asks nothing', (await BOX.loadMyAlerts(true)) === null && calls.length === 0);
  var boxFile = (boxText.match(/\nvar alertsBox = \{ list: null, skew: 0, at: 0, busy: null, call: null, listeners: \[\], openedUrls: \[\], done: \{\}[^\n]*\};/g) || []).length === 1;
  check('one store for the whole page', boxFile);
  var what = rd('src/components/WhatsNewWidget.jsx');
  var histAt = what.indexOf('export const BUILD_HISTORY = [');
  var top = what.slice(histAt, what.indexOf("{ version: 'v55.83-AIC.1'", histAt));
  check('What\'s New: this build is there, above the one before it', histAt > 0 && top.indexOf("\n  { version: 'v55.83-AIC.2', date: '2026-12-20'") > 0 && what.indexOf("{ version: 'v55.83-AIC.1'", histAt) > histAt && /“Phone alerts”/.test(top) && /press OPEN/.test(top) && /superAdminOnly: true/.test(top) && /hub_loop_events/.test(top) && /Not proven until a real iPhone tap/.test(top));
  check('the badge comment names the newest build (this one, or a later one that carries it)', /\{\/\* v55\.83-[A-Z]{3}(\.[0-9]+)? — newest build/.test(page) && page.indexOf('{/* v55.83-AIC.1 — newest build') < 0);
  check('the earlier roads all stay: the link in the address, the note on the device, the iPhone\'s own link', page.indexOf('useEffect(() => { keepAddressTap(); }, []);') > 0 && boxText.indexOf('takeTapRef.current = makeTapTaker({') > 0 && rd('public/sw.js').indexOf('function keepTap(url) {') > 0 && srv.indexOf('phoneOpensIt(s) ? textPhone : text') > 0);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  finished = true;
  process.exitCode = fail ? 1 : 0;
})().catch(function (e) { console.log('TEST ERROR: ' + (e && e.stack ? e.stack : e)); process.exitCode = 1; });

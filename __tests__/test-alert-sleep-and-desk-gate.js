// Sleep for the owner's task alerts, and the required "Turn on alerts" box on a computer — v55.83-AJK.
// Max 24 Dec 2026: "if I'm getting something as a super admin ... I can sleep, like a sleep button, so it doesn't come up again ...
// it remains on the open until the other person closes it. That's only for the super admin ... it closes on its own when the other
// person closes it. Okay, for the tasks, if it's late." and "can everyone get alerts on their hub without selecting something? ...
// Are those instructions on their hub as soon as they open it so that they have to turn on alerts on their system?" and
// "specifically on the hub first, and then on the phone. But they have to do it on the hub. Requirement."
// PROVES (the REAL rules, the REAL server code with a pretend database, the REAL boxes drawn to text, and the text of the changed
// files; no network, no live data, no SQL; invented people and numbers):
//   1. which alerts can sleep, and who may press Sleep (the owner only);
//   2. a sleeping alert never pops up again, stays under Waiting, and opening it does not complete it;
//   3. the server writes one add-only line, only for the owner, only for their own task alert, once;
//   4. the 10-minute job closes it when its work is no longer open, and only then; not read = nothing written;
//   5. after that close a new ring is a new alert;
//   6. the box on a computer: who is asked, the steps, when "Later" is offered, the phone steps afterwards;
//   7. what did not change: the bar on a phone, the people of a late task, Open it / Remind me later;
//   8. nineteen deliberate breaks are each caught.
//   node __tests__/test-alert-sleep-and-desk-gate.js
var fs = require('fs');
var path = require('path');
var Module = require('module');
require('sucrase/register');
var React = require('react');
var RDS = require('react-dom/server');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0, finished = false;
process.exitCode = 1; // a test that stops before its last line must not leave quietly
process.on('exit', function () { if (!finished) { console.log('TEST STOPPED BEFORE ITS END'); } });
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }

var BOSS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; var DANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; var SAM = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
var WORK = 'TASK:o9001:m1:orange'; var WORK2 = 'TASK:o9002:m2:load';
var T0 = Date.parse('2026-12-24T15:00:00Z');
function iso(ms) { return new Date(ms).toISOString(); }

// A pretend history table that answers like the real client (a chain that is awaited). It is add-only: a change or a removal is
// written down as wrong. down = { select: true } / { insert: true } makes that kind of call fail.
function makeDb() {
  var db = { rows: [], calls: [], wrong: [], nextId: 1, clock: T0, down: {} };
  db.add = function (r) { db.clock += 1000; var row = Object.assign({ id: db.nextId++, at: iso(db.clock), loop_id: null, actor_id: null, data: {} }, r); db.rows.push(row); return row; };
  db.ring = function (person, subject, what, extra) {
    return db.add({ subject: subject, kind: 'rang', person_id: person, data: Object.assign({ what: what, title: 'KTC Hub · Orange boxes after shipping is late', body: 'Order 1002-9001. It was due today, 9:00 AM.', url: '/?order=9001', devices: 1, delivered: 1, on: ['iPhone'] }, extra || {}) });
  };
  db.from = function (table) {
    var q = { op: 'select', filters: [], payload: null, lim: 1000, ord: null };
    var run = function () {
      db.calls.push(table + ':' + q.op);
      if (q.op === 'update' || q.op === 'delete') { db.wrong.push(table + ':' + q.op); return { data: null, error: { message: 'add only' } }; }
      if (db.down[q.op]) { return { data: null, error: { message: 'the database is away' } }; }
      if (table !== 'hub_loop_events') { if (q.op === 'insert') { db.wrong.push(table + ':insert'); } return { data: [], error: null }; }
      if (q.op === 'insert') { [].concat(q.payload).forEach(function (r) { db.add(r); }); return { data: null, error: null }; }
      var out = db.rows.filter(function (row) {
        return q.filters.every(function (f) {
          if (f[0] === 'eq') { return row[f[1]] === f[2]; }
          if (f[0] === 'in') { return f[2].indexOf(row[f[1]]) >= 0; }
          if (f[0] === 'gt') { return row[f[1]] > f[2]; }
          if (f[0] === 'gte') { return String(row[f[1]]) >= String(f[2]); }
          return true;
        });
      });
      out.sort(function (a, b) { return q.ord && q.ord.asc === false ? b.id - a.id : a.id - b.id; });
      return { data: out.slice(0, q.lim).map(function (r) { return Object.assign({}, r); }), error: null };
    };
    q.select = function () { return q; };
    q.insert = function (p) { q.op = 'insert'; q.payload = p; return q; };
    q.update = function () { q.op = 'update'; return q; };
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
var lines = function (db, kind) { return db.rows.filter(function (r) { return r.kind === kind; }); };
var draw = function (el) { return RDS.renderToStaticMarkup(el); };
var has = function (html, mark) { return html.indexOf('data-phone-alerts="' + mark + '"') >= 0; };

// The three files, as they are or with one deliberate break: { 'phone-alerts.js': [[from, to]] }. A broken copy is loaded apart, and
// the other two load that copy, so a break in the rules reaches the server code and the boxes.
var FILES = ['src/lib/phone-alerts.js', 'src/lib/phone-alerts-server.js', 'src/components/PhoneAlerts.jsx'].map(function (f) { return path.join(ROOT, f); });
function load(changes) {
  if (!changes) { return { PA: require('../src/lib/phone-alerts'), SRV: require('../src/lib/phone-alerts-server'), BOX: require('../src/components/PhoneAlerts') }; }
  var realLoad = Module._load; var made = new Map();
  var copyOf = function (name, from) {
    if (name.charAt(0) !== '.') { return null; }
    var base = path.resolve(path.dirname(from), name);
    return [base, base + '.js', base + '.jsx'].filter(function (p) { return FILES.indexOf(p) >= 0; })[0] || null;
  };
  var need = function (f) {
    if (made.has(f)) { return made.get(f).exports; }
    var m = new Module(f); m.filename = f; m.paths = Module._nodeModulePaths(path.dirname(f)); made.set(f, m);
    var s = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
    (changes[path.basename(f)] || []).forEach(function (c) {
      if (s.split(c[0]).length !== 2) { throw new Error('break not found once in ' + path.basename(f) + ': ' + c[0].slice(0, 80)); }
      s = s.split(c[0]).join(c[1]);
    });
    m.require = function (n) { var g = copyOf(n, f); return g ? need(g) : realLoad(n, m, false); };
    m._compile(require('sucrase').transform(s, { transforms: ['jsx', 'imports'], production: true }).code, f);
    return m.exports;
  };
  return { PA: need(FILES[0]), SRV: need(FILES[1]), BOX: need(FILES[2]) };
}

// Every step that decides something. Answers the names of the steps that failed (none = all good).
async function run(mods) {
  var PA = mods.PA, SRV = mods.SRV, BOX = mods.BOX; var bad = [];
  var ok = function (name, good) { if (!good) { bad.push(name); } };
  var mine = function (db, person) { return PA.myAlertList(db.rows, person); };
  var pops = function (list) { return PA.alertsToPop(list, { nowMs: T0, later: {}, again: {} }).map(function (a) { return a.id; }); };

  // 1. which alerts, and who
  ok('the three task alerts can sleep', ['task_started', 'task_due_soon', 'task_late'].every(function (k) { return PA.alertSleeps(k) === true; }));
  ok('no other alert can sleep', ['ticket_assigned', 'ticket_reply', 'ticket_late', 'tickets_late', 'tickets_closed', 'wire_sign_1', 'wire_sign_2', 'team_message', 'chat_line', 'preload_ask', 'bill_check', 'own', 'test', '', null, undefined].every(function (k) { return PA.alertSleeps(k) === false; }));
  ok('only the owner may press Sleep', PA.maySleepAlerts('super_admin') === true && ['admin', 'manager', 'employee', 'accountant', '', null, undefined, 'SUPER_ADMIN'].every(function (r) { return PA.maySleepAlerts(r) === false; }));

  // 2. the list
  var db = makeDb();
  var ring = db.ring(BOSS, WORK, 'task_late');
  var other = db.ring(BOSS, WORK2, 'task_late');
  var a0 = mine(db, BOSS);
  ok('before Sleep: it waits and pops up', a0.length === 2 && !a0[0].slept_at && !a0[1].slept_at && pops(a0).length === 2);
  var slept = db.add({ subject: WORK, kind: 'slept', actor_id: BOSS, person_id: BOSS, data: { via: 'hub', rang: ring.id, what: 'task_late' } });
  var a1 = mine(db, BOSS); var row = a1.filter(function (a) { return a.subject === WORK; })[0];
  ok('after Sleep: it still waits, with the moment it was put to sleep', !!row && row.slept_at === slept.at && !row.done_at);
  ok('it never pops up again; the other alert still does', pops(a1).join() === String(other.id));
  ok('not at sign-in, not after Remind me later, not by itself on a phone',
    PA.alertsAtLogin([Object.assign({}, row, { opened_at: iso(T0) })]).length === 0 &&
    PA.nextReminder([row], { nowMs: T0, later: (function () { var l = {}; l[row.id] = T0 + 60000; return l; })(), again: {} }) === 0 &&
    PA.alertToOpen([Object.assign({}, row, { at: iso(T0 - 20000) })], { carried: true, when: 'start', nowMs: T0 }) === null);
  ok('whatever the Hub knows about other records, it stays asleep', PA.settleAlerts([row], { asks: [], acks: [], wires: [], wires_asked: [], chats: [] })[0] === row || !PA.settleAlerts([row], {})[0].done_at);
  // somebody else, another kind, another piece of work
  var db2 = makeDb(); var r2 = db2.ring(BOSS, WORK, 'task_late'); db2.ring(BOSS, WORK, 'task_started'); db2.ring(DANA, WORK, 'task_late');
  db2.add({ subject: WORK, kind: 'slept', actor_id: BOSS, person_id: BOSS, data: { via: 'hub', rang: r2.id, what: 'task_late' } });
  var b1 = mine(db2, BOSS);
  ok('Sleep on "late" leaves "started" for the same work awake', b1.filter(function (a) { return a.what === 'task_started'; })[0].slept_at === undefined && !!b1.filter(function (a) { return a.what === 'task_late'; })[0].slept_at);
  ok('and it is the owner\'s alone: the person doing the work still gets the box', mine(db2, DANA).length === 1 && !mine(db2, DANA)[0].slept_at && pops(mine(db2, DANA)).length === 1);
  db2.ring(BOSS, WORK, 'task_late');
  ok('it rings again while it sleeps: no new box', (function () { var l = mine(db2, BOSS).filter(function (a) { return a.what === 'task_late'; }); return l.length === 1 && l[0].times === 2 && !!l[0].slept_at && pops(mine(db2, BOSS)).every(function (id) { return id !== l[0].id; }); })());
  // opening
  var db3 = makeDb(); var r3 = db3.ring(BOSS, WORK, 'task_late');
  db3.add({ subject: WORK, kind: 'opened', actor_id: BOSS, person_id: BOSS, data: { via: 'hub', rang: r3.id } });
  ok('not put to sleep: Open it completes it at once, as before', mine(db3, BOSS)[0].done_how === PA.ALERT_DONE.opened && !!mine(db3, BOSS)[0].done_at);
  var db4 = makeDb(); var r4 = db4.ring(BOSS, WORK, 'task_late');
  db4.add({ subject: WORK, kind: 'slept', actor_id: BOSS, person_id: BOSS, data: { via: 'hub', rang: r4.id, what: 'task_late' } });
  db4.add({ subject: WORK, kind: 'opened', actor_id: BOSS, person_id: BOSS, data: { via: 'hub', rang: r4.id } });
  ok('put to sleep, then opened from Home: it stays open until the work is finished', !mine(db4, BOSS)[0].done_at && !!mine(db4, BOSS)[0].slept_at && !!mine(db4, BOSS)[0].opened_at);
  // a "slept" line cannot put any other alert to sleep
  var db5 = makeDb(); var r5 = db5.ring(BOSS, 'TKT:9f6f0c1e-1111-4222-8333-444455556666', 'ticket_assigned', { url: '' });
  db5.add({ subject: r5.subject, kind: 'slept', actor_id: BOSS, person_id: BOSS, data: { via: 'hub', rang: r5.id, what: 'ticket_assigned' } });
  ok('a ticket alert does not sleep, whatever the history says', mine(db5, BOSS)[0].slept_at === undefined && pops(mine(db5, BOSS)).length === 1);

  // 3. the server: Sleep
  var s = makeDb(); var mineRing = s.ring(BOSS, WORK, 'task_late'); var danaRing = s.ring(DANA, WORK, 'task_late'); var tkt = s.ring(BOSS, 'TKT:9f6f0c1e-1111-4222-8333-444455556666', 'ticket_assigned', { url: '' });
  var no1 = await SRV.sleepAlert(s, DANA, 'employee', danaRing.id, s.clock + 2000);
  var no2 = await SRV.sleepAlert(s, DANA, 'admin', danaRing.id, s.clock + 2000);
  ok('staff cannot put an alert to sleep, not even their own', no1.ok === false && no1.why === 'not_owner' && no2.ok === false && lines(s, 'slept').length === 0);
  var no3 = await SRV.sleepAlert(s, BOSS, 'super_admin', danaRing.id, s.clock + 2000);
  ok('the owner cannot put somebody else\'s alert to sleep', no3.ok === false && no3.why === 'not_yours' && lines(s, 'slept').length === 0);
  var no4 = await SRV.sleepAlert(s, BOSS, 'super_admin', tkt.id, s.clock + 2000);
  ok('a ticket alert is refused', no4.ok === false && no4.why === 'kind' && lines(s, 'slept').length === 0);
  var no5 = [await SRV.sleepAlert(s, BOSS, 'super_admin', 'x', s.clock + 2000), await SRV.sleepAlert(s, BOSS, 'super_admin', 0, s.clock + 2000), await SRV.sleepAlert(s, BOSS, 'super_admin', 99999, s.clock + 2000), await SRV.sleepAlert(s, '', 'super_admin', mineRing.id, s.clock + 2000)];
  ok('nonsense is refused', no5.every(function (r) { return r.ok === false; }) && lines(s, 'slept').length === 0);
  s.down = { insert: true }; var no6 = await SRV.sleepAlert(s, BOSS, 'super_admin', mineRing.id, s.clock + 2000); s.down = {};
  ok('not saved is said so', no6.ok === false && no6.why === 'write' && lines(s, 'slept').length === 0);
  var yes = await SRV.sleepAlert(s, BOSS, 'super_admin', mineRing.id, s.clock + 2000);
  var one = lines(s, 'slept')[0] || {};
  ok('the owner\'s own late task: one line, with who, which work and which alert', yes.ok === true && lines(s, 'slept').length === 1 && one.subject === WORK && one.person_id === BOSS && one.actor_id === BOSS && (one.data || {}).what === 'task_late' && (one.data || {}).rang === mineRing.id && (one.data || {}).via === 'hub');
  var twice = await SRV.sleepAlert(s, BOSS, 'super_admin', mineRing.id, s.clock + 2000);
  ok('pressed twice: still one line', twice.ok === true && twice.already === true && lines(s, 'slept').length === 1);
  var got = await SRV.myAlerts(s, BOSS, s.clock + 5000);
  var gotRow = (got.list || []).filter(function (a) { return a.subject === WORK; })[0] || {};
  ok('my alerts: it comes back as sleeping, and waits', got.ok === true && gotRow.slept_at === one.at && !gotRow.done_at && pops(got.list).indexOf(gotRow.id) < 0);
  ok('the person doing the work is not touched', (await SRV.myAlerts(s, DANA, s.clock + 5000)).list.every(function (a) { return !a.slept_at && !a.done_at; }));

  // 4. the 10-minute job closes it
  var asked = 0;
  var reader = function (open) { return function () { asked++; return Promise.resolve(open); }; };
  var before = s.rows.length;
  ok('the work is still open: nothing is written', (await SRV.closeSleptAlerts(s, s.clock + 60000, reader(new Map([[WORK, {}]])))) === 0 && s.rows.length === before && asked === 1);
  ok('the open work could not be read: nothing is written', (await SRV.closeSleptAlerts(s, s.clock + 60000, reader(null))) === 0 && (await SRV.closeSleptAlerts(s, s.clock + 60000, function () { return Promise.reject(new Error('away')); })) === 0 && (await SRV.closeSleptAlerts(s, s.clock + 60000, null)) === 0 && s.rows.length === before);
  s.down = { select: true }; var blind = await SRV.closeSleptAlerts(s, s.clock + 60000, reader(new Map())); s.down = {};
  ok('the history could not be read: nothing is written', blind === 0 && s.rows.length === before);
  ok('an empty answer about the open work is not trusted: nothing is written', (await SRV.closeSleptAlerts(s, s.clock + 60000, reader(new Map()))) === 0 && s.rows.length === before);
  var closed = await SRV.closeSleptAlerts(s, s.clock + 60000, reader(new Map([[WORK2, {}]])));
  var doneLine = lines(s, 'slept_done')[0] || {};
  ok('the work is no longer open: one closing line, for the owner, by the Hub', closed === 1 && lines(s, 'slept_done').length === 1 && doneLine.subject === WORK && doneLine.person_id === BOSS && doneLine.actor_id === null && (doneLine.data || {}).what === 'task_late' && (doneLine.data || {}).slept === one.id);
  asked = 0;
  ok('the next run writes nothing more, and does not even read the open work', (await SRV.closeSleptAlerts(s, s.clock + 120000, reader(new Map()))) === 0 && lines(s, 'slept_done').length === 1 && asked === 0);
  var after = await SRV.myAlerts(s, BOSS, s.clock + 5000);
  var afterRow = (after.list || []).filter(function (a) { return a.subject === WORK; })[0] || {};
  ok('my alerts: completed, with the closing words and the time the Hub saw it', afterRow.done_at === doneLine.at && afterRow.done_how === PA.ALERT_DONE.task_done && /no longer open/.test(String(PA.ALERT_DONE.task_done)) && PA.alertParts(after.list).done.some(function (a) { return a.id === afterRow.id; }));
  var empty = makeDb(); asked = 0;
  ok('nothing sleeps: one small read and nothing else', (await SRV.closeSleptAlerts(empty, T0, reader(new Map()))) === 0 && asked === 0 && empty.calls.join() === 'hub_loop_events:select');

  // 5. after that close
  var again = s.ring(BOSS, WORK, 'task_late');
  var l5 = (await SRV.myAlerts(s, BOSS, s.clock + 5000)).list; var newRow = l5.filter(function (a) { return a.subject === WORK; })[0] || {};
  ok('the work comes back late: a new alert, awake', newRow.id === again.id && !newRow.slept_at && !newRow.done_at && pops(l5).indexOf(again.id) >= 0);
  var yes2 = await SRV.sleepAlert(s, BOSS, 'super_admin', again.id, s.clock + 2000);
  var l6 = (await SRV.myAlerts(s, BOSS, s.clock + 5000)).list.filter(function (a) { return a.subject === WORK; })[0] || {};
  ok('and it can be put to sleep again', yes2.ok === true && !yes2.already && lines(s, 'slept').length === 2 && !!l6.slept_at && !l6.done_at);
  // a line that put it to sleep more than two weeks ago no longer keeps the box away, so Sleep must be able to write a new one
  var old = makeDb(); old.clock = T0 - 20 * 24 * 60 * 60 * 1000;
  var oldRing = old.ring(BOSS, WORK, 'task_due_soon'); old.add({ subject: WORK, kind: 'slept', actor_id: BOSS, person_id: BOSS, data: { via: 'hub', rang: oldRing.id, what: 'task_due_soon' } });
  old.clock = T0; var newRing = old.ring(BOSS, WORK, 'task_due_soon');
  var listOld = (await SRV.myAlerts(old, BOSS, T0 + 5000)).list;
  var againOld = await SRV.sleepAlert(old, BOSS, 'super_admin', newRing.id, T0 + 5000);
  var listNew = (await SRV.myAlerts(old, BOSS, old.clock + 5000)).list;
  ok('an old Sleep that has run out does not block a new one', listOld.length === 1 && !listOld[0].slept_at && againOld.ok === true && !againOld.already && lines(old, 'slept').length === 2 && !!listNew[0].slept_at);
  ok('the history was only added to', s.wrong.length === 0 && db.wrong.length === 0 && old.wrong.length === 0);

  // 6. the boxes
  var alertRow = { id: 7, subject: WORK, what: 'task_late', title: 'KTC Hub · Orange boxes after shipping is late', body: 'Order 1002-9001. It was due today, 9:00 AM.', url: '/?order=9001', at: iso(T0), times: 1, devices: 1, delivered: 1, on: ['iPhone'], opened_at: null, done_at: null, done_how: '' };
  var withSleep = draw(React.createElement(BOX.AlertPopupCard, { alert: alertRow, count: 1, armed: true, onOpen: function () {}, onLater: function () {}, onSleep: function () {} }));
  var without = draw(React.createElement(BOX.AlertPopupCard, { alert: alertRow, count: 1, armed: true, onOpen: function () {}, onLater: function () {} }));
  ok('the owner\'s box has Sleep, with what it does', has(withSleep, 'pop-sleep') && has(withSleep, 'pop-sleep-note') && />Sleep</.test(withSleep) && /closes by itself when the task is finished/.test(withSleep) && has(withSleep, 'pop-later'));
  ok('everybody else\'s box is as it was', !has(without, 'pop-sleep') && !has(without, 'pop-sleep-note') && has(without, 'pop-later'));
  var listHtml = draw(React.createElement(BOX.PhoneAlertsList, { list: [Object.assign({}, alertRow, { slept_at: iso(T0 + 60000) })], view: 'waiting' }));
  ok('Home: the sleeping alert waits, marked Sleeping, not counted as new', /data-state="asleep"/.test(listHtml) && /data-new="0"/.test(listHtml) && />Sleeping</.test(listHtml) && has(listHtml, 'feed-asleep-note') && listHtml.indexOf('1 new') < 0 && /Waiting for you \(<!-- -->1<!-- -->\)|Waiting for you \(1\)/.test(listHtml) && has(listHtml, 'feed-open'));

  // 7. the box on a computer
  var pc = { signedIn: true, serverReady: true, isIos: false, isAndroid: false, hasSW: true, hasPush: true, hasNotification: true, permission: 'default', subscribed: false, phoneOn: false, ownerOff: false };
  var g = function (over) { return PA.deskGateState(Object.assign({}, pc, over || {})); };
  ok('a computer whose alerts are off is asked', g() === 'turn_on' && g({ permission: 'granted', subscribed: false }) === 'turn_on');
  ok('also when the person\'s phone already rings: the Hub first', g({ phoneOn: true }) === 'turn_on' && g({ phoneOn: true, hasPush: false }) === 'unsupported');
  ok('alerts are on here: nothing is asked', g({ permission: 'granted', subscribed: true }) === 'none');
  ok('blocked in the browser, or a browser that cannot ring: said so', g({ permission: 'denied' }) === 'blocked' && g({ hasPush: false }) === 'unsupported' && g({ hasNotification: false }) === 'unsupported');
  ok('never on a phone or tablet (the bar asks there), never signed out, never while the Hub cannot send', g({ isIos: true }) === 'none' && g({ isAndroid: true }) === 'none' && g({ signedIn: false }) === 'none' && g({ serverReady: false }) === 'none');
  ok('the owner switched this computer off: not asked to undo it', g({ ownerOff: true }) === 'none');
  var gate = function (props) { return draw(React.createElement(BOX.PhoneAlertsDeskGate, props)); };
  var first = gate({ gate: 'turn_on', onPress: function () {}, onHide: null });
  ok('the box: required, three numbered steps, one gold button, no way round it', has(first, 'desk-gate') && /required/i.test(first) && has(first, 'desk-steps') && has(first, 'desk-press') && />Turn on alerts</.test(first) && /Press Allow/.test(first) && /bell or lock at the address bar/.test(first) && !has(first, 'desk-hide') && !has(first, 'desk-close') && /stays until alerts are on/.test(first));
  var failed = gate({ gate: 'turn_on', error: 'The question was closed without allowing alerts.', onPress: function () {}, onHide: function () {} });
  ok('the press failed: the reason and "Later", so nobody is stuck', has(failed, 'desk-error') && has(failed, 'desk-hide') && has(failed, 'desk-press'));
  var slow = gate({ gate: 'turn_on', slow: true, busy: true, onPress: function () {}, onHide: function () {} });
  ok('no question from the browser: where to click, and "Later"', has(slow, 'desk-slow') && /small bell/.test(slow) && has(slow, 'desk-hide'));
  var blocked = gate({ gate: 'blocked', onHide: function () {} }); var cannot = gate({ gate: 'unsupported', onHide: function () {} });
  ok('blocked: how to allow it; a browser that cannot: which one can', /set it to Allow/.test(blocked) && !has(blocked, 'desk-press') && has(blocked, 'desk-hide') && /Google Chrome or Microsoft Edge/.test(cannot) && has(cannot, 'desk-hide'));
  var done = gate({ gate: 'done', phoneOn: false, onTest: function () {}, onClose: function () {} });
  ok('switched on: then the phone, Android and iPhone, with a test and Close', has(done, 'desk-phone-steps') && /Android/.test(done) && /iPhone/.test(done) && /hub\.ktcus\.com/.test(done) && /Add to Home Screen/.test(done) && has(done, 'desk-test') && has(done, 'desk-close') && !has(done, 'desk-press') && !has(done, 'desk-hide'));
  var done2 = gate({ gate: 'done', phoneOn: true, onTest: function () {}, onClose: function () {} });
  ok('the phone already rings: no phone steps', has(done2, 'desk-phone-on') && !has(done2, 'desk-phone-steps'));
  ok('nothing to ask: no box', gate({ gate: 'none' }) === '');
  return bad;
}

var BREAKS = [
  ['anybody may press Sleep', 'phone-alerts.js', "export function maySleepAlerts(role) { return role === 'super_admin'; }", 'export function maySleepAlerts(role) { return true; }'],
  ['every alert can sleep', 'phone-alerts.js', "export function alertSleeps(what) { return SLEEP_KINDS.indexOf(String(what || '')) !== -1; }", 'export function alertSleeps(what) { return true; }'],
  ['a sleeping alert pops up again', 'phone-alerts.js', "if (!a || a.done_at || a.slept_at || (a.opened_at && again[a.id] !== true)) { return false; }", "if (!a || a.done_at || (a.opened_at && again[a.id] !== true)) { return false; }"],
  ['opening a sleeping alert completes it', 'phone-alerts.js', "(alertCloses(d.what) === 'open' && opened && !slept ? opened.at : null)", "(alertCloses(d.what) === 'open' && opened ? opened.at : null)"],
  ['a new ring after the close still sleeps', 'phone-alerts.js', 'else if (pair && num(pair.woke) > num(top)) { slept = pair.slept; woke = pair.woke; }', 'else if (pair) { slept = pair.slept; woke = pair.woke; }'],
  ['the box is skipped on a computer when the phone rings', 'phone-alerts.js', "var s = alertState(Object.assign({}, x, { phoneOn: false }));", 'var s = alertState(x);'],
  ['the box also shows on a phone', 'phone-alerts.js', "if (!x.signedIn || x.isIos || x.isAndroid) { return 'none'; }\n  if (x.ownerOff) { return 'none'; } // the owner switched this computer off", "if (!x.signedIn) { return 'none'; }\n  if (x.ownerOff) { return 'none'; } // the owner switched this computer off"],
  ['the server lets staff put an alert to sleep', 'phone-alerts-server.js', "    if (!maySleepAlerts(role)) { return { ok: false, why: 'not_owner' }; }\n", ''],
  ['somebody else\'s alert can be put to sleep', 'phone-alerts-server.js', "ring.person_id !== userId) { return { ok: false, why: 'not_yours' }; }\n    var what = String((ring.data || {}).what || '');", "ring.person_id === null) { return { ok: false, why: 'not_yours' }; }\n    var what = String((ring.data || {}).what || '');"],
  ['Sleep writes a line every time it is pressed', 'phone-alerts-server.js', "if (last && last.kind === SLEPT) { return { ok: true, already: true }; }", ''],
  ['work that is still open closes the alert', 'phone-alerts-server.js', 'if (open.has(e.subject)) { continue; } // still open: it keeps sleeping', ''],
  ['open work that could not be read counts as finished', 'phone-alerts-server.js', "if (!open || typeof open.has !== 'function') { return 0; } // not known: they keep sleeping", "if (!open || typeof open.has !== 'function') { open = new Map([['TASK:something-else', {}]]); }"],
  ['an empty answer about the open work closes everything', 'phone-alerts-server.js', 'if (!open.size) { return 0; }', ''],
  ['an old Sleep blocks a new one for ever', 'phone-alerts-server.js', ".in('kind', [SLEPT, SLEPT_DONE]).gte('at', since).order('id', { ascending: false }).limit(40);", ".in('kind', [SLEPT, SLEPT_DONE]).order('id', { ascending: false }).limit(40);"],
  ['the close is written again at every run', 'phone-alerts-server.js', 'if (e.kind === SLEPT_DONE) { delete asleep[key]; } else if (!asleep[key]) { asleep[key] = e; }', 'if (e.kind !== SLEPT_DONE && !asleep[key]) { asleep[key] = e; }'],
  ['my alerts forget what was put to sleep', 'phone-alerts-server.js', ".in('kind', ['rang', 'opened', SLEPT, SLEPT_DONE])", ".in('kind', ['rang', 'opened'])"],
  ['the Sleep button is gone from the box', 'PhoneAlerts.jsx', '            {onSleep ? (\n              <button type="button" data-phone-alerts="pop-sleep"', '            {false ? (\n              <button type="button" data-phone-alerts="pop-sleep"'],
  ['Home counts a sleeping alert as new', 'PhoneAlerts.jsx', 'var isNew = !isDone && !a.opened_at && !isAsleep;', 'var isNew = !isDone && !a.opened_at;'],
  ['"Later" is always offered in the box on a computer', 'PhoneAlerts.jsx', '{!done && onHide ? <Btn mark="desk-hide"', '{!done ? <Btn mark="desk-hide"'],
];

(async function () {
  console.log('\n1–7. The real files');
  var bad = await run(load(null));
  check('the real files pass every step', bad.length === 0, bad);
  bad.forEach(function (b) { console.log('     · ' + b); });

  console.log('\n8. Deliberate breaks');
  for (var i = 0; i < BREAKS.length; i++) {
    var b = BREAKS[i]; var found; var change = {}; change[b[1]] = [[b[2], b[3]]];
    try { found = await run(load(change)); } catch (e) { found = /break not found/.test(String(e && e.message)) ? [] : ['stopped: ' + (e && e.message)]; if (!found.length) { console.log('     · ' + e.message); } }
    check('caught: ' + b[0], found.length > 0, found);
  }
  var clean = await run(load({}));
  check('and the unbroken copy passes, so the breaks are what was caught', clean.length === 0, clean);

  console.log('\n9. The text of the changed files');
  var lib = rd('src/lib/phone-alerts.js'); var srv = rd('src/lib/phone-alerts-server.js'); var route = rd('src/app/api/phone-alerts/route.js');
  var box = rd('src/components/PhoneAlerts.jsx'); var watch = rd('src/lib/alert-watch-server.js'); var work = rd('src/lib/work-alerts-server.js');
  check('the route: Sleep goes by the sign-in (person and role), never by what the screen sends', route.indexOf("if (action === 'alert_sleep') {") > 0 && route.indexOf('await sleepAlert(db, who.userId, who.role, body.id, Date.now())') > 0 && route.indexOf('body.userId') < 0 && route.indexOf('body.role') < 0 && /why === 'not_owner'\) \{ return answer\(\{ ok: false, error: 'Only the owner can put an alert to sleep\.' \}, 403\); \}/.test(route));
  check('reading my alerts is unchanged (no extra read every 30 seconds)', route.indexOf('await myAlerts(db, who.userId, Date.now())') > 0 && route.indexOf('work-alerts-server') < 0 && srv.indexOf('work-alerts-server') < 0);
  check('the 10-minute job closes sleeping alerts after the alerts, by day, in the time that is left, asking strictly for the open work', watch.indexOf('return closeSleptAlerts(db, nowW, strict); })') > 0 && watch.indexOf('return watchAlerts(db, env, nowMs, beganMs); }).then(wake).then(end,') > 0 && watch.indexOf('var strict = function (d, n) { return openTasks(d, n, true); };') > 0 && watch.indexOf('if (room < 2000 || !inTheDay(etHour(new Date(nowW)))) { return out; }') > 0 && watch.indexOf('var over = setTimeout(function () { done(out); }, room);') > 0 && work.indexOf('if(strict && !work) return null;') > 0);
  check('the page: Sleep only for the owner, only on a task alert, and it is armed like the other buttons', box.indexOf('var sleep = alertsBox.maySleep && alertSleeps(a.what) && !a.done_at && !a.slept_at ? function () { if (armed) { frontGone(a.id); sleepMyAlert(a.id); } } : null;') > 0 && box.indexOf('useEffect(function () { alertsBox.maySleep = !!signedIn && !!isOwner; tellAlerts(); }, [signedIn, isOwner]);') > 0 && box.indexOf('onSleep={sleep}') > 0);
  check('Sleep that could not be saved brings the box back; signing out forgets it', box.indexOf("return c({ action: 'alert_sleep', id: id }); }).then(function (j) { return j && j.ok ? true : undo(); }).catch(undo);") > 0 && box.indexOf('alertsBox.maySleep = false; alertsBox.slept = {};') > 0);
  check('the box on a computer: drawn by the page whenever the Hub is open, behind the alert boxes', box.indexOf("var desk = !open && mounted ? (deskDone ? 'done' : (known && settled && !hidden && !unsure ? deskGateState(facts) : 'none')) : 'none';") > 0 && box.indexOf('setUnsure(!(r && r.ok));') > 0 && box.indexOf('return createPortal(box, document.body);') > 0 && /data-phone-alerts="desk-veil" style=\{\{ position: 'fixed', inset: 0, zIndex: 880,/.test(box) && /data-phone-alerts="pop-veil"[^\n]*zIndex: 99\d/.test(box));
  check('"Later" only after a failed press, or when the browser asked nothing for 8 seconds', box.indexOf("onHide={desk === 'turn_on' && !error && !deskSlow ? null : function () { setHidden(true); setError(''); setDeskSlow(false); setupSeen(); }}") > 0 && box.indexOf("var deskWaiting = desk === 'turn_on' && busy === 'on';") > 0 && box.indexOf('var t = setTimeout(function () { setDeskSlow(true); }, DESK_SLOW_MS);') > 0 && box.indexOf('}, [deskWaiting]);') > 0 && /export var DESK_SLOW_MS = 8000;/.test(lib));
  check('switched on in that box: it goes on to the phone steps', box.indexOf('if (deskAsk.current) { setDeskDone(true); }') > 0 && box.indexOf('onClose={function () { setDeskDone(false); setNote(\'\'); setError(\'\'); }}') > 0);
  var PA = require('../src/lib/phone-alerts');
  var phone = { signedIn: true, serverReady: true, isAndroid: true, isIos: false, standalone: false, hasSW: true, hasPush: true, hasNotification: true, permission: 'default', subscribed: false };
  check('unchanged: the bar on a phone asks as before, and a computer gets no bar', PA.gateState(phone) === 'turn_on' && PA.gateState(Object.assign({}, phone, { phoneOn: true })) === 'none' && PA.gateState(Object.assign({}, phone, { isAndroid: false })) === 'none' && box.indexOf("var gate = !open && known && settled && !hidden ? gateState(facts) : 'none';") > 0);
  check('a sleeping alert opened from Home is not shown as completed', box.indexOf("if (a.slept_at) { return Object.assign({}, a, { opened_at: when }); }\n      return Object.assign({}, a, { opened_at: when }, !a.done_at && alertCloses(a.what) === 'open'".split('\n').join(box.indexOf('\r\n') > 0 ? '\r\n' : '\n')) > 0);
  check('the older late-ticket alert no longer falls back to the person who opened the ticket', watch.indexOf("ticketPeople({ created_by: t.created_by }, null, 'reply')") < 0 && /function lateTo\(t, rule, who, may, daily\) \{\n  var own = ticketPeople\(t, null, 'assigned'\)\.filter\(function \(id\) \{ return who\.active\[id\]; \}\);\n  var all = /.test(watch));
  check('unchanged: who gets a late task (its people, and the owner)', work.indexOf("base=kind==='task_late' && owner && !own.includes(owner) ? [...own,owner] : own;") > 0);
  check('unchanged: Open it and Remind me later are in the box as before', box.indexOf('data-phone-alerts="pop-open"') > 0 && box.indexOf('data-phone-alerts="pop-later"') > 0 && box.indexOf('Remind me later closes this box.') > 0);
  check('the history takes the two new kinds of line (lower-case letters and underscores, 2 to 30)', /^[a-z_]{2,30}$/.test(PA.SLEPT) && /^[a-z_]{2,30}$/.test(PA.SLEPT_DONE) && /^[A-Z]{2,6}:.{1,80}$/.test(WORK));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  finished = true;
  process.exitCode = fail ? 1 : 0;
})().catch(function (e) { console.log('TEST ERROR: ' + (e && e.stack ? e.stack : e)); process.exitCode = 1; });

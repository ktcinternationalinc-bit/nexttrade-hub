// Tickets and wires alert the phone and pop up; a team message can go to several people — v55.83-AIG.
// Max 20 Dec 2026, asked which other events should ring a phone and pop up on the screen (1 a ticket is assigned to someone or
// gets a reply, 2 a wire is waiting for a signature): "1 and 2. And any specific [message] that you want to communicate directly
// to a certain person/ persons or group."
// PROVES (the REAL rules, the REAL server code with a pretend database and pretend phones, and the text of the changed files;
// no network, no live data, no SQL; invented people and numbers):
//   1. what the alert says: the ticket or wire number and who did it, never a title, a customer or an amount;
//   2. who is alerted for a ticket;
//   3. how the Hub names, opens and completes these alerts (a ticket when it is opened, a wire when the signature is on it);
//   4. they pop up like every other alert;
//   5. the server for tickets: only for something the sender really just did, never twice, never the sender, nothing changed;
//   6. the server for wires: only the people who may sign, not the one who checked or signed first, never twice for one round;
//   7. the screens: the Tickets screen, the wire route (add-only), the alert links, the Send To choice for several people;
//   8. What's New, the runner list, no real names.
//   node __tests__/test-alerts-tickets-wires.js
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
var REC = require('../src/lib/record-alerts-server');
var WP = require('../src/lib/web-push-lite');

var DANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; var SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; var LEE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
var KIM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'; var GONE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'; var BOSS = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
var TKT = '11111111-2222-4333-8444-555555555555'; var TKT2 = '21111111-2222-4333-8444-555555555555'; var WIRE = '99999999-8888-4777-8666-555555555555';
var T0 = Date.parse('2026-12-20T20:00:00Z');
function iso(ms) { return new Date(ms).toISOString(); }

// the Hub's pretend key pair and a pretend phone
function serverKeys() {
  var kp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  var jwk = kp.privateKey.export({ format: 'jwk' });
  return { HUB_PUSH_PRIVATE_KEY: jwk.d, HUB_PUSH_PUBLIC_KEY: WP.b64u(Buffer.concat([Buffer.from([4]), WP.fromB64u(jwk.x), WP.fromB64u(jwk.y)])) };
}
function phoneRow(id, userId, label) {
  var ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  return { id: id, user_id: userId, endpoint: 'https://fcm.googleapis.com/fcm/send/pretend-' + id, p256dh: WP.b64u(ecdh.getPublicKey()), auth: WP.b64u(crypto.randomBytes(16)), active: true, device_label: label };
}
var sent = [];
global.fetch = async function (url) { sent.push(String(url)); return { ok: true, status: 201, text: async function () { return ''; } }; };

// A pretend database that answers like the real client (a chain that is awaited). opts.fail = [table names whose reads fail];
// opts.hang = [table names that never answer].
function makeDb(opts) {
  var o = opts || {};
  var db = { tables: { hub_loop_events: [], hub_push_subscriptions: [], tickets: [], ticket_comments: [], users: [], module_permissions: [], wire_packages: [] }, calls: [], nextId: 1, clock: T0 };
  db.from = function (table) {
    var q = { op: 'select', filters: [], payload: null, lim: 1000, ord: null };
    var run = function () {
      db.calls.push({ table: table, op: q.op, filters: q.filters.slice() });
      if ((o.fail || []).indexOf(table) >= 0) { return { data: null, error: { message: 'relation does not exist' } }; }
      if (q.op === 'insert') { (Array.isArray(q.payload) ? q.payload : [q.payload]).forEach(function (r) { db.clock += 10; db.tables[table].push(Object.assign({ id: db.nextId++, at: iso(db.clock), loop_id: null }, r)); }); return { data: null, error: null }; }
      if (q.op === 'update') { return { data: null, error: null }; }
      var out = (db.tables[table] || []).filter(function (r) {
        return q.filters.every(function (f) {
          if (f[0] === 'eq') { return r[f[1]] === f[2]; }
          if (f[0] === 'in') { return f[2].indexOf(r[f[1]]) >= 0; }
          if (f[0] === 'gt') { return r[f[1]] > f[2]; }
          if (f[0] === 'gte') { return String(r[f[1]]) >= String(f[2]); }
          if (f[0] === 'lte') { return String(r[f[1]]) <= String(f[2]); }
          return true;
        });
      });
      if (q.ord && q.ord.col === 'id') { out.sort(function (a, b) { return q.ord.asc ? a.id - b.id : b.id - a.id; }); }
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
    q.lte = function (c, v) { q.filters.push(['lte', c, v]); return q; };
    q.order = function (c, x) { q.ord = { col: c, asc: !(x && x.ascending === false) }; return q; };
    q.limit = function (n) { q.lim = n; return q; };
    q.maybeSingle = function () { return q; };
    q.then = function (res, rej) {
      if ((o.hang || []).indexOf(table) >= 0) { return new Promise(function () { /* never answers */ }); }
      return Promise.resolve().then(run).then(res, rej);
    };
    return q;
  };
  return db;
}
function team(db) {
  db.tables.users = [
    { id: DANA, name: 'Dana', role: 'staff', active: true }, { id: SAM, name: 'Sam', role: 'staff', active: true }, { id: LEE, name: 'Lee', role: 'staff', active: true },
    { id: KIM, name: 'Kim', role: 'staff', active: true }, { id: GONE, name: 'Left', role: 'staff', active: false }, { id: BOSS, name: 'Owner', role: 'super_admin', active: true }];
}
function ticketRow(extra) {
  return Object.assign({ id: TKT, ticket_number: 'TKT-0412', title: 'A title somebody typed', priority: 'medium', assigned_to: SAM, additional_assignees: JSON.stringify([LEE]), created_by: DANA, is_private: false, created_at: iso(T0 - 60000) }, extra || {});
}
function rang(db, what) { return db.tables.hub_loop_events.filter(function (e) { return e.kind === 'rang' && (!what || (e.data || {}).what === what); }); }
function rangFor(db, what) { return rang(db, what).map(function (e) { return e.person_id; }).sort(); }
function writes(db) { return db.calls.filter(function (c) { return c.op !== 'select'; }).map(function (c) { return c.op + ':' + c.table; }); }

(async function main() {
  var ENV = serverKeys();

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n1. What the alert says');
  var a1 = PA.ticketPush('assigned', ticketRow(), 'Dana');
  var a2 = PA.ticketPush('reply', ticketRow(), 'Sam');
  check('a ticket given to someone: its number and who did it', a1.kind === 'ticket_assigned' && a1.title === 'KTC Hub · ticket TKT-0412 is assigned to you by Dana' && a1.body === 'Open it to read it and answer.', a1);
  check('a reply on a ticket: its number and who replied', a2.kind === 'ticket_reply' && a2.title === 'KTC Hub · ticket TKT-0412 has a new reply from Sam' && a2.body === 'Open it to read the reply.', a2);
  check('the ticket\'s title (typed by a person) is never in the alert', JSON.stringify(a1).indexOf('typed') === -1 && JSON.stringify(a2).indexOf('typed') === -1);
  check('each opens its ticket: <hub>/?tkt=<ticket id>', a1.url === '/?tkt=' + TKT && a2.url === '/?tkt=' + TKT);
  check('the two kinds do not replace each other on the phone (their own tags)', a1.tag !== a2.tag && a1.tag.indexOf(TKT) > 0);
  check('only a Critical ticket is sent as urgent; a reply never is', a1.urgent === false && PA.ticketPush('assigned', ticketRow({ priority: 'critical' }), 'Dana').urgent === true && PA.ticketPush('reply', ticketRow({ priority: 'critical' }), 'Dana').urgent === false);
  var odd = PA.ticketPush('assigned', ticketRow({ ticket_number: 'TKT-1<b>x', id: TKT.toUpperCase() }), 'Da\nna   Lee' + new Array(60).join('x'));
  check('an odd ticket number is left out; the id is lower case; a name is one short line', odd.title.indexOf('a ticket is assigned to you by Da na Lee') > 0 && odd.title.indexOf('<') === -1 && odd.url === '/?tkt=' + TKT && odd.title.length < 110, odd.title);
  check('nobody named: it still reads well', PA.ticketPush('reply', ticketRow(), '').title === 'KTC Hub · ticket TKT-0412 has a new reply');
  var w1 = PA.wirePush(1, { id: WIRE, seq: 37, payee_name: 'A VENDOR', approved_total: 1234.5 }, '');
  var w2 = PA.wirePush(2, { id: WIRE, seq: 37, payee_name: 'A VENDOR' }, 'Dana');
  check('a wire that waits for the 1st signature: its number', w1.kind === 'wire_sign_1' && w1.title === 'KTC Hub · wire WP-0037 waits for the 1st signature' && w1.body === 'It passed its check. Open it to check the bills and sign.', w1);
  check('a wire that waits for the 2nd signature: its number and who signed first', w2.kind === 'wire_sign_2' && w2.title === 'KTC Hub · wire WP-0037 waits for the 2nd signature' && w2.body === 'Signed first by Dana. A different person signs second.', w2);
  check('no payee and no amount in a wire alert', JSON.stringify(w1).indexOf('VENDOR') === -1 && JSON.stringify(w1).indexOf('1234') === -1 && JSON.stringify(w2).indexOf('VENDOR') === -1);
  check('a wire alert opens its wire: <hub>/?wire=<wire id>; it is never urgent', w1.url === '/?wire=' + WIRE && w2.url === '/?wire=' + WIRE && w1.urgent === false && w2.urgent === false);
  check('a wire without a number still reads well', PA.wirePush(1, { id: WIRE }, '').title === 'KTC Hub · a wire waits for the 1st signature');

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n2. Who is alerted for a ticket');
  check('given to someone: the owner and the helpers, not the one who did it', JSON.stringify(PA.ticketPeople(ticketRow(), DANA, 'assigned')) === JSON.stringify([SAM, LEE]));
  check('a reply: also the person who opened the ticket; never the one who replied', JSON.stringify(PA.ticketPeople(ticketRow(), SAM, 'reply')) === JSON.stringify([LEE, DANA]) && JSON.stringify(PA.ticketPeople(ticketRow(), DANA, 'reply')) === JSON.stringify([SAM, LEE]));
  check('a private ticket alerts nobody', PA.ticketPeople(ticketRow({ is_private: true }), DANA, 'assigned').length === 0 && PA.ticketPeople(ticketRow({ is_private: true }), SAM, 'reply').length === 0);
  check('a helper who was added now: only that person', JSON.stringify(PA.ticketPeople(ticketRow(), DANA, 'assigned', [LEE])) === JSON.stringify([LEE]));
  check('"only" cannot bring in somebody who is not on the ticket; a list with nobody in it means nobody', PA.ticketPeople(ticketRow(), DANA, 'assigned', [KIM]).length === 0 && PA.ticketPeople(ticketRow(), DANA, 'assigned', []).length === 0 && PA.ticketPeople(ticketRow(), DANA, 'assigned', null).length === 2);
  check('a broken helper list, or ids that are not ids, are left out', JSON.stringify(PA.ticketPeople(ticketRow({ additional_assignees: 'not json' }), DANA, 'assigned')) === JSON.stringify([SAM]) && JSON.stringify(PA.ticketPeople(ticketRow({ additional_assignees: JSON.stringify(['x', 7, null, LEE, LEE]) }), DANA, 'assigned')) === JSON.stringify([SAM, LEE]));
  check('nobody assigned: nobody is alerted', PA.ticketPeople(ticketRow({ assigned_to: null, additional_assignees: null }), DANA, 'assigned').length === 0);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n3. How the Hub names, opens and completes these alerts');
  check('named in the history: TKT:<ticket id> and WIRE:<wire id>', PA.alertSubject(a1) === 'TKT:' + TKT && PA.alertSubject(a2) === 'TKT:' + TKT && PA.alertSubject(w1) === 'WIRE:' + WIRE && PA.alertSubject(w2) === 'WIRE:' + WIRE);
  check('an alert whose link is not a record link is not written down', PA.alertSubject({ kind: 'ticket_assigned', url: '/?tkt=nope', title: 'x' }) === '' && PA.alertSubject({ kind: 'wire_sign_1', url: '/', title: 'x' }) === '');
  check('the Hub page opens these links by itself, and still the draft links', PA.alertOpens('/?tkt=' + TKT) === '/?tkt=' + TKT && PA.alertOpens('/?wire=' + WIRE) === '/?wire=' + WIRE && PA.alertOpens('/?ask=4127') === '/?ask=4127');
  check('nothing else opens: a longer link, another page, another site', PA.alertOpens('/?tkt=' + TKT + '&x=1') === '' && PA.alertOpens('/?tkt=') === '' && PA.alertOpens('//evil.example/?tkt=' + TKT) === '' && PA.alertOpens('/tax-pack?wire=' + WIRE) === '' && PA.alertOpens('/') === '');
  check('a ticket alert is completed by opening it; a wire alert by the signature', PA.alertCloses('ticket_assigned') === 'open' && PA.alertCloses('ticket_reply') === 'open' && PA.alertCloses('wire_sign_1') === 'sign' && PA.alertCloses('wire_sign_2') === 'sign');
  check('the older rules stand', PA.alertCloses('preload_ask') === 'answer' && PA.alertCloses('team_message') === 'ack' && PA.alertCloses('test') === 'now' && PA.alertCloses('preload_answer') === 'open');
  check('the line under an opened alert that still waits', PA.alertWaitWords('wire_sign_1') === 'You opened it. It still waits for a signature.' && PA.alertWaitWords('preload_ask') === 'You opened it. It still waits for an answer.' && PA.alertWaitWords('ticket_assigned') === '' && PA.alertWaitWords('team_message') === '');

  // one person's history: a ticket alert, then opened; a wire alert, opened but not signed
  var ev = []; var n = 1;
  var put = function (payload, person, at) { PA.alertLines(payload, [person], [], DANA, at, 'm' + n).forEach(function (l) { ev.push(Object.assign({ id: n++, at: iso(at) }, l)); }); };
  put(a1, SAM, T0); put(w1, SAM, T0 + 1000); put(w2, SAM, T0 + 2000);
  var list0 = PA.myAlertList(ev, SAM);
  check('three alerts for Sam, each with its link, none completed yet', list0.length === 3 && list0.every(function (x) { return !!x.url && !x.done_at; }), list0);
  ev.push({ id: n++, at: iso(T0 + 5000), subject: 'TKT:' + TKT, kind: 'opened', actor_id: SAM, person_id: SAM, data: { via: 'hub' } });
  ev.push({ id: n++, at: iso(T0 + 6000), subject: 'WIRE:' + WIRE, kind: 'opened', actor_id: SAM, person_id: SAM, data: { via: 'hub' } });
  var list1 = PA.myAlertList(ev, SAM);
  var tk1 = list1.filter(function (x) { return x.what === 'ticket_assigned'; })[0];
  var wr1 = list1.filter(function (x) { return x.what === 'wire_sign_1'; })[0];
  var wr2 = list1.filter(function (x) { return x.what === 'wire_sign_2'; })[0];
  check('the ticket alert is completed once it was opened ("Acknowledged")', !!tk1.done_at && tk1.done_how === 'Acknowledged');
  check('the wire alerts were opened but still wait', !!wr1.opened_at && !wr1.done_at && !!wr2.opened_at && !wr2.done_at);
  var settle = function (wires, asked) { return PA.settleAlerts(list1, { wires: wires, wires_asked: asked === false ? [] : [WIRE] }); };
  var pick = function (l, what) { return l.filter(function (x) { return x.what === what; })[0]; };
  var s0 = settle([{ id: WIRE, status: 'draft', signoff1_at: null, signoff2_at: null }]);
  check('nobody signed: both wire alerts wait', !pick(s0, 'wire_sign_1').done_at && !pick(s0, 'wire_sign_2').done_at);
  var s1 = settle([{ id: WIRE, status: 'draft', signoff1_at: iso(T0 + 60000), signoff2_at: null }]);
  check('the 1st signature is on it (whoever signed): that alert is completed, the 2nd still waits', pick(s1, 'wire_sign_1').done_how === 'Signed: the 1st signature is on it' && pick(s1, 'wire_sign_1').done_at === iso(T0 + 60000) && !pick(s1, 'wire_sign_2').done_at);
  var s2 = settle([{ id: WIRE, status: 'draft', signoff1_at: iso(T0 + 60000), signoff2_at: iso(T0 + 90000) }]);
  check('the 2nd signature completes the other one', pick(s2, 'wire_sign_2').done_how === 'Signed: the 2nd signature is on it (approved)');
  var s3 = settle([{ id: WIRE.toUpperCase(), status: 'draft', signoff1_at: iso(T0 - 3600000), signoff2_at: iso(T0 - 1800000) }]);
  check('a signature from BEFORE the alert rang does not complete it (the wire changed and is asked about again)', !pick(s3, 'wire_sign_1').done_at && !pick(s3, 'wire_sign_2').done_at);
  var s4 = settle([{ id: WIRE, status: 'cancelled', signoff1_at: null, signoff2_at: null, updated_at: iso(T0 + 70000) }]);
  check('a cancelled or sent wire no longer waits for a signature', pick(s4, 'wire_sign_1').done_how === 'Closed: the wire no longer waits for a signature' && pick(s4, 'wire_sign_1').done_at === iso(T0 + 70000) && !!pick(s4, 'wire_sign_2').done_at);
  var s5 = settle([]);
  check('a wire that was removed: the alert is closed', pick(s5, 'wire_sign_1').done_how === 'Closed: the wire was removed' && !!pick(s5, 'wire_sign_2').done_at);
  var s6 = settle([], false);
  check('the wires could not be read: nothing is assumed, the alerts keep waiting', !pick(s6, 'wire_sign_1').done_at && !pick(s6, 'wire_sign_2').done_at);
  check('settling never touches the ticket alert or its order', pick(s2, 'ticket_assigned').done_how === 'Acknowledged' && s2.length === 3);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n4. They pop up like every other alert');
  var pop0 = PA.alertsToPop(list0, { nowMs: T0 + 3000, later: {} });
  check('a new ticket alert and new wire alerts pop up', pop0.length === 3);
  var pop1 = PA.alertsToPop(settle([{ id: WIRE, status: 'draft' }]), { nowMs: T0 + 9000, later: {} });
  check('once opened they do not pop up again (the wire ones stay under Waiting for you)', pop1.length === 0 && PA.alertParts(settle([{ id: WIRE, status: 'draft' }])).waiting.length === 2);
  put(a2, SAM, T0 + 20000);
  var list2 = PA.myAlertList(ev, SAM);
  check('a reply on the same ticket is its own alert and pops up', PA.alertsToPop(list2, { nowMs: T0 + 21000, later: {} }).length === 1 && PA.alertsToPop(list2, { nowMs: T0 + 21000, later: {} })[0].what === 'ticket_reply');
  ev.push({ id: n++, at: iso(T0 + 22000), subject: 'TKT:' + TKT, kind: 'opened', actor_id: SAM, person_id: SAM, data: { via: 'hub' } });
  put(a2, SAM, T0 + 40000);
  var list3 = PA.myAlertList(ev, SAM);
  var rep = pick(list3, 'ticket_reply');
  check('a second reply after it was opened: one entry, rang twice, new again', rep.times === 2 && !rep.opened_at && !rep.done_at && PA.alertsToPop(list3, { nowMs: T0 + 41000, later: {} }).length === 1);
  check('on a phone the Hub goes straight to a fresh ticket alert', (PA.alertToOpen(list3, { carried: true, when: 'start', nowMs: T0 + 41000, done: {} }) || {}).what === 'ticket_reply' && PA.alertToOpen(list3, { carried: false, when: 'start', nowMs: T0 + 41000, done: {} }) === null);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n5. The server: a ticket');
  var db = makeDb(); team(db);
  db.tables.tickets = [ticketRow()];
  db.tables.hub_push_subscriptions = [phoneRow(1, SAM, 'Android phone'), phoneRow(2, DANA, 'iPhone')];
  sent = [];
  var r1 = await REC.ringTicketEvent(db, DANA, TKT, 'assigned', ENV, T0);
  check('Dana opened a ticket a minute ago: the owner and the helper are alerted', r1.ok === true && r1.people === 2 && JSON.stringify(rangFor(db, 'ticket_assigned')) === JSON.stringify([SAM, LEE].sort()), r1);
  check('Sam\'s phone rang; Dana\'s own phone did not', r1.devices === 1 && r1.delivered === 1 && sent.length === 1 && sent[0].indexOf('pretend-1') > 0, sent);
  var line1 = rang(db, 'ticket_assigned').filter(function (e) { return e.person_id === LEE; })[0];
  check('Lee has no phone: the alert is written down all the same, so the box pops up in the Hub', !!line1 && line1.data.devices === 0 && line1.data.url === '/?tkt=' + TKT && line1.data.title === 'KTC Hub · ticket TKT-0412 is assigned to you by Dana' && line1.subject === 'TKT:' + TKT && line1.actor_id === DANA, line1);
  check('nothing but the history and the phone list was written; no ticket was changed', writes(db).every(function (w) { return w === 'insert:hub_loop_events' || w === 'update:hub_push_subscriptions'; }) && db.calls.filter(function (c) { return c.table === 'tickets' && c.op !== 'select'; }).length === 0, writes(db));
  var before = rang(db).length;
  var r2 = await REC.ringTicketEvent(db, DANA, TKT, 'assigned', ENV, T0 + 5000);
  check('pressed twice (or two open screens): nobody is alerted a second time within 2 minutes', r2.ok === true && r2.people === 0 && rang(db).length === before, r2);
  var r3 = await REC.ringTicketEvent(db, KIM, TKT, 'assigned', ENV, T0);
  check('somebody who did nothing on the ticket cannot make it ring', r3.ok === true && r3.note === 'not_fresh' && rang(db).length === before, r3);
  var r4 = await REC.ringTicketEvent(db, SAM, TKT, 'reply', ENV, T0);
  check('a reply nobody wrote does not ring', r4.note === 'not_fresh' && rang(db, 'ticket_reply').length === 0, r4);
  db.tables.ticket_comments.push({ id: 'c1', ticket_id: TKT, created_by: SAM, is_system: false, created_at: iso(T0 + 60000) });
  var r5 = await REC.ringTicketEvent(db, SAM, TKT, 'reply', ENV, T0 + 61000);
  check('Sam replied: the helper and the person who opened the ticket are alerted, not Sam', r5.people === 2 && JSON.stringify(rangFor(db, 'ticket_reply')) === JSON.stringify([DANA, LEE].sort()) && rang(db, 'ticket_reply')[0].data.title === 'KTC Hub · ticket TKT-0412 has a new reply from Sam', r5);
  var r5b = await REC.ringTicketEvent(db, SAM, TKT, 'assigned', ENV, T0 + 61000);
  check('a reply cannot be passed off as "assigned to you by Sam"', r5b.note === 'not_fresh' && rang(db, 'ticket_assigned').length === 2, r5b);
  var r6 = await REC.ringTicketEvent(db, SAM, TKT, 'reply', ENV, T0 + 60000 + 11 * 60000);
  check('a reply from more than 10 minutes ago no longer rings', r6.note === 'not_fresh' && rang(db, 'ticket_reply').length === 2, r6);
  // a helper added by someone who did not open the ticket: the Hub's own note on the ticket is the proof
  var db2 = makeDb(); team(db2);
  db2.tables.tickets = [ticketRow({ created_at: iso(T0 - 5 * 24 * 3600000), additional_assignees: JSON.stringify([LEE, KIM]) })];
  db2.tables.ticket_comments.push({ id: 'c2', ticket_id: TKT, created_by: BOSS, is_system: true, created_at: iso(T0 - 30000) });
  var r7 = await REC.ringTicketEvent(db2, BOSS, TKT, 'assigned', ENV, T0, [KIM]);
  check('a helper added to an old ticket: only that person is alerted', r7.people === 1 && JSON.stringify(rangFor(db2, 'ticket_assigned')) === JSON.stringify([KIM]), r7);
  var r8 = await REC.ringTicketEvent(db2, BOSS, TKT, 'reply', ENV, T0);
  check('the Hub\'s own note is not a reply', r8.note === 'not_fresh' && rang(db2, 'ticket_reply').length === 0, r8);
  db2.tables.ticket_comments.push({ id: 'c3', ticket_id: TKT, created_by: LEE, is_system: false, created_at: iso(T0 + 24 * 3600000) });
  var r8b = await REC.ringTicketEvent(db2, LEE, TKT, 'reply', ENV, T0);
  check('a line dated in the future counts for nothing (it could otherwise ring for ever)', r8b.note === 'not_fresh' && rang(db2, 'ticket_reply').length === 0, r8b);
  var db2b = makeDb(); team(db2b); db2b.tables.tickets = [ticketRow()];
  var r8c = await REC.ringTicketEvent(db2b, DANA, TKT, 'assigned', ENV, T0, ['junk', 7]);
  var r8d = await REC.ringTicketEvent(db2b, DANA, TKT, 'assigned', ENV, T0, [KIM]);
  check('a list of people that names nobody on the ticket rings nobody (it never widens to everyone)', r8c.people === 0 && r8d.people === 0 && rang(db2b).length === 0, [r8c, r8d]);
  var db3 = makeDb(); team(db3);
  db3.tables.tickets = [ticketRow({ is_private: true }), ticketRow({ id: TKT2, assigned_to: GONE, additional_assignees: null })];
  var r9 = await REC.ringTicketEvent(db3, DANA, TKT, 'assigned', ENV, T0);
  var r10 = await REC.ringTicketEvent(db3, DANA, TKT2, 'assigned', ENV, T0);
  check('a private ticket alerts nobody; a person who left is not alerted', r9.people === 0 && r10.people === 0 && rang(db3).length === 0, [r9, r10]);
  var r11 = await REC.ringTicketEvent(db3, DANA, 'not-an-id', 'assigned', ENV, T0);
  var r12 = await REC.ringTicketEvent(db3, DANA, TKT, 'closed', ENV, T0);
  var r13 = await REC.ringTicketEvent(db3, '', TKT, 'assigned', ENV, T0);
  check('a made-up ticket id, another kind of event, or no signed-in person: refused before anything is read', r11.ok === false && r12.ok === false && r13.ok === false && r11.note === 'bad' && db3.calls.filter(function (c) { return c.table === 'tickets'; }).length === 2);
  var r14 = await REC.ringTicketEvent(makeDb({ fail: ['tickets'] }), DANA, TKT, 'assigned', ENV, T0);
  var r15 = await REC.ringTicketEvent(makeDb(), DANA, TKT, 'assigned', ENV, T0);
  check('the ticket cannot be read: it says so; a ticket that is not there: nobody', r14.ok === false && r14.note === 'read' && r15.ok === true && r15.note === 'no_ticket');
  var db4 = makeDb(); team(db4); db4.tables.tickets = [ticketRow()];
  var r16 = await REC.ringTicketEvent(db4, DANA, TKT, 'assigned', {}, T0);
  check('phone alerts not switched on (no keys): nothing happens and nothing fails', r16.ok === true && r16.devices === 0 && db4.tables.hub_loop_events.length === 0, r16);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n6. The server: a wire that waits for a signature');
  var dw = makeDb(); team(dw);
  var on = function (id, key, yes) { dw.tables.module_permissions.push({ user_id: id, module_name: key, has_access: yes !== false }); };
  on(DANA, 'accounting.clickbooks.access'); on(DANA, 'wires.signoff'); on(DANA, 'wires.prepare');
  on(SAM, 'accounting.clickbooks.access'); on(SAM, 'wires.signoff');
  on(LEE, 'accounting.clickbooks.access'); on(LEE, 'wires.prepare'); // prepares, may not sign
  on(KIM, 'wires.signoff'); // the switch, but Accounting is not open to Kim
  on(GONE, 'accounting.clickbooks.access'); on(GONE, 'wires.signoff'); // left the company
  var sg = await REC.wireSigners(dw, []);
  check('who may sign: active, Accounting open to them, "Wires: Sign Off" on; the owner always', sg.ok === true && JSON.stringify(sg.people.slice().sort()) === JSON.stringify([DANA, SAM, BOSS].sort()), sg.people);
  var asked = dw.calls.filter(function (c) { return c.table === 'module_permissions' && c.filters.some(function (x) { return x[0] === 'eq' && x[1] === 'user_id'; }); }).map(function (c) { return c.filters.filter(function (x) { return x[1] === 'user_id'; })[0][2]; }).sort();
  check('one read finds who has the switch; the full rules are asked only about those few (not the whole team)', JSON.stringify(asked) === JSON.stringify([DANA, SAM, KIM, BOSS].sort()) && dw.calls.filter(function (c) { return c.table === 'module_permissions'; }).length === 5, asked);
  var pkg = { id: WIRE, seq: 37, status: 'draft', signoff1_by: null, signoff1_at: null };
  dw.tables.hub_push_subscriptions = [phoneRow(5, BOSS, 'iPhone')];
  sent = [];
  var q1 = await REC.ringWireSigners(dw, pkg, 1, DANA, ENV, T0 + 1000);
  check('the wire passed its check (Dana ran it): the other people who may sign are alerted, not Dana', q1.ok === true && q1.people === 2 && JSON.stringify(rangFor(dw, 'wire_sign_1')) === JSON.stringify([SAM, BOSS].sort()), q1);
  check('the owner\'s phone rang', q1.devices === 1 && sent.length === 1);
  check('the alert opens the wire and is named WIRE:<id>', rang(dw, 'wire_sign_1')[0].data.url === '/?wire=' + WIRE && rang(dw, 'wire_sign_1')[0].subject === 'WIRE:' + WIRE);
  var callsBefore = dw.calls.length;
  var q2 = await REC.ringWireSigners(dw, pkg, 1, DANA, ENV, T0 + 2000);
  check('saved and checked again: they are not alerted again (it is still on their Waiting list)', q2.people === 0 && q2.note === 'already' && rang(dw, 'wire_sign_1').length === 2, q2);
  check('and that costs one small read: the team and the switches are not read again', dw.calls.length - callsBefore === 1 && dw.calls[dw.calls.length - 1].table === 'hub_loop_events');
  var q2b = await REC.ringWireSigners(dw, pkg, 1, DANA, ENV, T0 + 15 * 24 * 3600000);
  check('a wire nobody signed for more than two weeks is asked about again', q2b.people === 2 && rang(dw, 'wire_sign_1').length === 4, q2b);
  var q3 = await REC.ringWireSigners(dw, Object.assign({}, pkg, { signoff1_by: SAM, signoff1_at: iso(T0 + 3600000) }), 2, SAM, ENV, T0 + 3600000);
  check('Sam signed first: the others who may sign are alerted for the 2nd signature, not Sam', q3.people === 2 && JSON.stringify(rangFor(dw, 'wire_sign_2')) === JSON.stringify([DANA, BOSS].sort()) && rang(dw, 'wire_sign_2')[0].data.body === 'Signed first by Sam. A different person signs second.', q3);
  dw.clock = T0 + 2 * 3600000;
  var q4 = await REC.ringWireSigners(dw, Object.assign({}, pkg, { signoff1_by: SAM, signoff1_at: iso(T0 + 3600000) }), 1, DANA, ENV, T0 + 2 * 3600000);
  check('the wire changed after that signature and passed again: a new round, they are alerted again', q4.people === 2 && rang(dw, 'wire_sign_1').length === 6, q4);
  check('nothing but the history and the phone list was written; no wire was changed', writes(dw).every(function (w) { return w === 'insert:hub_loop_events' || w === 'update:hub_push_subscriptions'; }) && dw.calls.filter(function (c) { return c.table === 'wire_packages'; }).length === 0, writes(dw));
  var q5 = await REC.ringWireSigners(dw, { id: 'nope' }, 1, DANA, ENV, T0);
  var q6 = await REC.ringWireSigners(dw, pkg, 3, DANA, ENV, T0);
  var q7 = await REC.ringWireSigners(makeDb({ fail: ['users'] }), pkg, 1, DANA, ENV, T0);
  check('a wire without an id, a signature that does not exist, a team list that cannot be read: nobody is alerted, nothing throws', q5.ok === false && q6.ok === false && q7.ok === false && q7.note === 'read');
  var dperm = makeDb({ fail: ['module_permissions'] }); team(dperm);
  var q8 = await REC.wireSigners(dperm, []);
  check('the switches cannot be read: only the owner counts (nobody is guessed in)', q8.ok === true && JSON.stringify(q8.people) === JSON.stringify([BOSS]), q8.people);
  var started = Date.now();
  var dh = makeDb({ hang: ['users'] });
  var q9 = await REC.alertWireSigners(dh, pkg, 1, DANA, ENV, 150, T0);
  check('the alerts never hold a wire up: a database that does not answer is given up on', q9.ok === false && q9.note === 'slow' && Date.now() - started < 3000, q9);
  check('the wire route waits at most 6 seconds for them', REC.WIRE_ALERT_WAIT_MS === 6000);
  // the list read: what the Hub knows about the wires that wait
  var da = makeDb();
  da.tables.wire_packages = [{ id: WIRE, status: 'draft', signoff1_at: iso(T0 + 60000), signoff2_at: null, updated_at: iso(T0 + 60000) }];
  var facts = await SRV.alertFacts(da, SAM, list1);
  check('the wires behind waiting alerts are read once, only read', facts.wires.length === 1 && JSON.stringify(facts.wires_asked) === JSON.stringify([WIRE]) && da.calls.length === 1 && da.calls[0].table === 'wire_packages' && da.calls[0].op === 'select', da.calls);
  var facts2 = await SRV.alertFacts(makeDb({ fail: ['wire_packages'] }), SAM, list1);
  check('a failed read says nothing about the wires (so nothing is closed by mistake)', facts2.wires.length === 0 && facts2.wires_asked.length === 0);
  var facts3 = await SRV.alertFacts(da, SAM, PA.settleAlerts(list1, { wires: [{ id: WIRE, status: 'cancelled' }], wires_asked: [WIRE] }));
  check('nothing waits: nothing is read', facts3.wires.length === 0 && da.calls.length === 1);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n7. The screens');
  var tickets = rd('src/components/TicketsTab.jsx');
  check('the Tickets screen tells the Hub after a new ticket, never for a private one', /if \(!makePrivate && newTkt && newTkt\.id\) ringTicket\(newTkt\.id, 'assigned'\);/.test(tickets));
  check('after a reply', tickets.indexOf("if (extras.length) notifyTicketComment(extras, sel.title, preview, myId);\n      ringTicket(sel.id, 'reply');") > 0);
  check('after a reassign (the new owner only) and after a helper is added (that person only)', tickets.indexOf("ringTicket(ticket.id, 'assigned', [newUserId]);") > 0 && tickets.indexOf("ringTicket(sel.id, 'assigned', [newId]);") > 0);
  check('it is an extra: sent with the sign-in, never awaited, never able to fail the ticket', /function ringTicket\(id, what, to\) \{\n  try \{\n    if \(!id\) return;\n    hubFetch\('\/api\/phone-alerts', \{[^\n]*action: 'ticket_event'[^\n]*\}\)\n      \.then\(function \(\) \{ window\.dispatchEvent\(new Event\(RANG_EVENT\)\); \}\)[^\n]*\n      \.catch\(function \(\) \{ \/\* an extra \*\/ \}\);\n  \} catch \(e\) \{ \/\* an extra \*\/ \}\n\}/.test(tickets) && !/await ringTicket/.test(tickets));
  check('the bell notices the screen already sent are all still there', ['notifyTicketAssigned(allToNotify', 'notifyTicketComment([sel.assigned_to]', 'notifyTicketStatus([ticket.assigned_to]', 'notifyTicketDueDate(recips', 'notifyTicketPriority(recips'].every(function (s) { return tickets.indexOf(s) > 0; }));
  var route = rd('src/app/api/phone-alerts/route.js');
  check('the route: the sender is the signed-in person, never an id from the screen', /if \(action === 'ticket_event'\) \{\n    var te = await ringTicketEvent\(db, who\.userId, body\.id, String\(body\.what \|\| ''\), process\.env, Date\.now\(\), Array\.isArray\(body\.to\) \? body\.to : null\);/.test(route));
  check('the route comes after the sign-in check', route.indexOf('var who = await requireSignedIn(req);') > 0 && route.indexOf('var who = await requireSignedIn(req);') < route.indexOf("action === 'ticket_event'"));
  var wire = rd('src/app/api/accounting/wire-packages/route.js');
  var iSave = wire.indexOf('autoA = { pass: PA.live.pass, blocks: PA.live.blocks, warns: PA.live.warns, ai_ok: aiA.ok };');
  var iSaveRing = wire.indexOf("if (packageStatus(Object.assign({}, PA.pkg, { check_hash: PA.hash, checked_at: nowIso(), check_pass: PA.live.pass }), PA.hash) === 'awaiting_1st') { await alertWireSigners(db, PA.pkg, 1, userId, process.env); }");
  check('the wire route, on save: after the check is saved, only when the wire now waits for the 1st signature', iSave > 0 && iSaveRing > iSave && iSaveRing - iSave < 400);
  var iRun = wire.indexOf("await audit(db, userId, 'wire_package_audit_run', 'wire_package', pkg.id,");
  var iRunRing = wire.indexOf("if (packageStatus(Object.assign({}, pkg, { check_hash: P.hash, checked_at: nowIso(), check_pass: P.live.pass }), P.hash) === 'awaiting_1st') { await alertWireSigners(db, pkg, 1, userId, process.env); }");
  check('on "run check": after the check is saved and written to the audit trail', iRun > 0 && iRunRing > iRun && wire.indexOf('return NextResponse.json({ ok: true, pass: P.live.pass', iRunRing) > iRunRing);
  var iSign = wire.indexOf("wireWork('wire_sign', slot === 1 ? 'Recorded first signature' : 'Recorded second signature', true));");
  var iSignRing = wire.indexOf('if (slot === 1) { await alertWireSigners(db, pkg, 2, userId, process.env); }');
  check('on the 1st signature: after it is saved and written to the audit trail, the 2nd signers are alerted', iSign > 0 && iSignRing > iSign && wire.indexOf('return NextResponse.json({ ok: true, slot: slot, approved: slot === 2 });', iSignRing) > iSignRing);
  check('the wire route uses the wire rules\' own status, and exactly three alert calls', (wire.match(/alertWireSigners\(/g) || []).length === 3 && wire.indexOf("import { alertWireSigners } from '../../../../lib/record-alerts-server';") > 0);
  check('the wire checks that were there are all still there', ["if (pkg.signoff1_by === userId) { return fail('You signed first", "if (!gS) { return fail('Signing off needs", 'var validationSign = await checkWireBillValidation(db, P.rawLines);', "if (pkg.check_pass !== true) { return fail('The audit found blocking problems"].every(function (s) { return wire.indexOf(s) > 0; }));
  var lib = rd('src/lib/record-alerts-server.js');
  check('the new server file never writes to a ticket or a wire', !/\.update\(|\.delete\(|\.upsert\(|\.insert\(|\.rpc\(/.test(lib));
  check('the people are worked out from the Hub\'s records (the same switches the wire screen uses)', lib.indexOf("userHasPermission(x.ctx, 'accounting.clickbooks.access') && userHasPermission(x.ctx, 'wires.signoff')") > 0);
  check('server files in the plain style the build needs (no arrow, no template text, no const / let)', !/=>|`|\bconst\s|\blet\s/.test(lib));
  var page = rd('src/app/page.jsx');
  check('the page opens a ticket or a wire from an alert link', /const rec = String\(link \|\| ''\)\.match\(\/\^\\\/\\\?\(tkt\|wire\|chat\|meet\)=/.test(page) && page.indexOf('openRecordAlert(rec[1], rec[2]); return;') > 0);
  check('signed out: the link waits in the address and opens after sign-in', page.indexOf("window.history.replaceState(window.history.state, '', '/?' + rec[1].toLowerCase() + '=' + rec[2].toLowerCase());") > 0 && page.indexOf("m = String(window.location.search || '').match(/[?&](tkt|wire|chat|meet|inv)=(") > 0);
  check('a ticket opens through the door every ticket link uses; a wire through the work feed\'s door into Accounting', page.indexOf("if (k === 'tkt') { setTab('tickets'); setOpenTicketId(rid); return; }") > 0 && page.indexOf("setAcctDeepLink({ sub: 'wires', wire: { id: rid } });") > 0);
  check('opening it marks the alert opened', page.indexOf("alertOpenedHere('/?' + k + '=' + rid);") > 0);
  check('Accounting already showing: it starts again ON that wire, and only then', page.indexOf("<AccountingTab key={'acct-' + acctAlertN") > 0 && page.indexOf("if (tab === 'accounting') { setAcctAlertN(n => n + 1); } else { setTab('accounting'); }") > 0 && (page.match(/if \(tab === 'accounting'\) \{ setAcctAlertN\(n => n \+ 1\); \} else \{ setTab\('accounting'\); \}/g) || []).length === 2 && (page.match(/setAcctAlertN\(/g) || []).length === 2); // v55.83-AKR: + the bill a message is about, the same way
  check('the draft links still open as before', page.indexOf("const m = String(link || '').match(/^\\/\\?ask=([1-9][0-9]{0,14})$/);") > 0 && page.indexOf('openAskDraft(m[1]);') > 0);
  var box = rd('src/components/PhoneAlerts.jsx');
  check('a phone that opens the Hub at a ticket or wire link keeps it through the sign-in page', box.indexOf("var url = m ? '/?ask=' + m[1] : '/?' + m2[1].toLowerCase() + '=' + m2[2].toLowerCase();") > 0);
  check('the list says what an opened wire alert still waits for', box.indexOf('{alertWaitWords(a.what)}') > 0);
  check('Message the team: Send To has "Several people" with a tick list', page.indexOf('<option value="pick">☑ Several people / عدة أشخاص</option>') > 0 && page.indexOf('data-team-msg="pick-people"') > 0);
  check('nobody ticked: it is not sent', page.indexOf("if (target === 'pick' && !picked.length) { toast.warning('Tick at least one person") > 0);
  check('one saved message per chosen person (each with their own acknowledgement), and each one rings', page.indexOf("const sendTo = target === 'all' ? [null] : target === 'pick' ? picked : [target];") > 0 && page.indexOf('for (const oneTarget of sendTo) {') > 0 && page.indexOf('target_user: oneTarget,') > 0);
  check('only people on the team list can be chosen', page.indexOf("(formData.annPicked || []).filter(id => activeTeamUsers.some(u => u.id === id))") > 0);
  check('the e-mail goes once to every person the message was saved for', page.indexOf("const recipients = target === 'all' ? teamUsers : teamUsers.filter(u => sentTo.includes(u.id));") > 0);
  check('it stops half-way: the people who have it are not sent it again; the form stays with only the rest ticked', page.indexOf('} catch (oneErr) { sendErr = oneErr; break; }') > 0 && page.indexOf('if (sendErr && !sentTo.length) throw sendErr;') > 0 && page.indexOf('setFormData({ ...formData, annPicked: picked.filter(id => !sentTo.includes(id)) });') > 0 && page.indexOf("toast.error('Sent to ' + sentTo.length + ' of ' + sendTo.length + '. The others are still ticked: press SEND NOW again.") > 0);
  check('a double press sends once', page.indexOf('if (annSendBusy.current) return;') > 0 && page.indexOf('finally { annSendBusy.current = false; }') > 0 && page.indexOf('if (annSendBusy.current) return;') < page.indexOf('for (const oneTarget of sendTo) {'));
  check('Everyone and one person work as before', page.indexOf('<option value="all">👥 Everyone / الجميع</option>') > 0 && page.indexOf("{activeTeamUsers.map(u => <option key={u.id} value={u.id}>👤 {u.name}</option>)}") > 0);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n8. What\'s New, the runner list, no real names');
  var news = rd('src/components/WhatsNewWidget.jsx');
  // v55.83-AIH: a newer build sits above it now, so the AIG entry is read from its own first line down to the build before it
  var top = news.slice(news.indexOf("  { version: 'v55.83-AIG'"), news.indexOf("{ version: 'v55.83-AIC.3'"));
  check('the v55.83-AIG entry is in the list, right above the build before it', /^  \{ version: 'v55\.83-AIG', date: '2026-12-20'/.test(top) && news.indexOf("  { version: 'v55.83-AIG'") > news.indexOf('export const BUILD_HISTORY = [') && top.indexOf('{ version:', 5) < 0);
  check('it tells about tickets, wires, Waiting for you and Several people', /ticket is assigned to you/.test(top) && /wire is ready for a signature/.test(top) && /Waiting for you/.test(top) && /Several people/.test(top));
  check('it has a line in Arabic, and the technical note is for the super admin only', /[؀-ۿ]{3,}/.test(top) && /superAdminOnly: true/.test(top));
  check('the earlier builds are still listed', ["version: 'v55.83-AIC.3'", "version: 'v55.83-AIC.2'", "version: 'v55.83-AIC.1'", "version: 'v55.83-AIB'", "version: 'v55.83-AHX'"].every(function (s) { return news.indexOf(s) > 0; }));
  var badgeVersion = page.match(/\{\/\* (v55\.83-([A-Z]{3})(?:\.\d+)?) — newest build/);
  var firstVersion = news.match(/export const BUILD_HISTORY = \[\s*\{ version: '([^']+)'/);
  check('the newest badge matches the top history entry and carries AIG or later',
    !!badgeVersion && badgeVersion[2] >= 'AIG' && !!firstVersion && firstVersion[1] === badgeVersion[1]);
  check('this test is in the runner list', rd('scripts/run-accounting-bank-regression.js').indexOf("test-alerts-tickets-wires.js") > 0);
  var mine = [lib, rd('__tests__/test-alerts-tickets-wires.js'), top].join('\n');
  check('no real staff member, customer or account is named in the new files', !new RegExp(['Yas' + 'meen', 'Jas' + 'mine', 'Hai' + 'tham', 'Lo' + 'gan', 'Ta' + 'mer', 'Mah' + 'moud'].join('|'), 'i').test(mine));

  console.log('\n9. At sign-in, what still waits pops up again (Max 20 Dec 2026: "when they log back on. It should pop up at login")');
  var H = 3600000;
  var wl = settle([{ id: WIRE, status: 'draft', signoff1_at: null, signoff2_at: null }]);
  var ag = PA.alertsAtLogin(wl);
  check('picked for the reminder: what the person opened and did not finish (the two wire alerts), not the ticket they opened (completed)', ag.length === 2 && ag.indexOf(wr1.id) !== -1 && ag.indexOf(wr2.id) !== -1 && ag.indexOf(tk1.id) === -1, ag);
  check('an alert never opened is not on that list (it pops up anyway), nor a team message or a test', PA.alertsAtLogin(list0).length === 0 && PA.alertsAtLogin([{ id: 1, what: 'team_message', opened_at: iso(T0) }, { id: 2, what: 'test', opened_at: iso(T0) }, null]).length === 0);
  var agMap = {}; ag.forEach(function (id) { agMap[id] = true; });
  check('without the reminder an opened alert does not pop up (as before)', PA.alertsToPop(wl, { nowMs: T0 + 9000, later: {} }).length === 0 && PA.alertsToPop(wl, { nowMs: T0 + 9000, later: {}, again: {} }).length === 0);
  var popA = PA.alertsToPop(wl, { nowMs: T0 + 9000, later: {}, again: agMap });
  check('with it, both wire alerts pop up once more, newest first', popA.length === 2 && popA[0].what === 'wire_sign_2' && popA[1].what === 'wire_sign_1', popA.map(function (a) { return a.what; }));
  var agAll = {}; wl.forEach(function (a) { agAll[a.id] = true; });
  check('a completed alert never pops up, reminder or not', PA.alertsToPop(wl, { nowMs: T0 + 9000, later: {}, again: agAll }).length === 2);
  var s1b = settle([{ id: WIRE, status: 'draft', signoff1_at: iso(T0 + 7000), signoff2_at: null }]);
  check('somebody signed in the meantime: that one is completed and stays away, the other still pops up', PA.alertsToPop(s1b, { nowMs: T0 + 9000, later: {}, again: agMap }).length === 1 && PA.alertsToPop(s1b, { nowMs: T0 + 9000, later: {}, again: agMap })[0].what === 'wire_sign_2');
  var putOff = {}; putOff[wr2.id] = T0 + 9000 + 30 * 60000;
  check('"Remind me later" on a reminder: it closes, and is due again in 30 minutes', PA.alertsToPop(wl, { nowMs: T0 + 9000, later: putOff, again: agMap }).length === 1 && PA.nextReminder(wl, { nowMs: T0 + 9000, later: putOff, again: agMap }) === T0 + 9000 + 30 * 60000 && PA.nextReminder(wl, { nowMs: T0 + 9000, later: putOff }) === 0);
  check('when it is due: at sign-in or when the Hub is opened (no note yet), and after 8 hours', PA.ALERT_LOGIN_AGAIN_MS === 8 * H && PA.loginReminderDue(0, T0) === true && PA.loginReminderDue(null, T0) === true && PA.loginReminderDue(T0 - 8 * H, T0) === true && PA.loginReminderDue(T0 - 9 * H, T0) === true);
  check('not again on a page refresh, nor within 8 hours', PA.loginReminderDue(T0 - 1000, T0) === false && PA.loginReminderDue(T0 - 8 * H + 1000, T0) === false && PA.loginReminderDue(T0, T0) === false);
  check('a note from the future (the clock was changed) counts as no note', PA.loginReminderDue(T0 + 2 * H, T0) === true && PA.loginReminderDue(T0 + 30000, T0) === false);
  check('the box and the list use the same rule (one store, one "again" list)', box.indexOf('alertsToPop(alertsBox.list, { nowMs: now, later: alertsBox.later, again: alertsBox.again, chats: chats })') > 0 && box.indexOf('nextReminder(alertsBox.list, { nowMs: now, later: alertsBox.later, again: alertsBox.again })') > 0);
  check('the reminder is decided when the Hub opens and when the person comes back, never on the half-minute look', /if \(!list \|\| !signedInRef\.current \|\| alertsBox\.call !== mineCall \|\| when === 'peek'\) \{ return; \}\n        remindAtLogin\(list\);/.test(box) && (box.match(/remindAtLogin\(list\)/g) || []).length === 2);
  check('the note holds a time and nothing else, in this browser window only', box.indexOf("try { window.sessionStorage.setItem(LOGIN_NOTE, String(Date.now())); }") > 0 && box.indexOf('localStorage.setItem(LOGIN_NOTE') < 0);
  check('Sign out, or a sign-in that was lost, clears the note: the next sign-in reminds again', /export function stopAlertsHere\(call\) \{\n  var work;\n  forgetLoginNote\(\);/.test(box) && box.indexOf('if (wasSignedIn) { wasSignedIn = false; forgetLoginNote(); }') > 0 && box.indexOf('    wasSignedIn = true;\n') > 0);
  check('a page that only just loaded does not clear it (so a refresh does not repeat the reminder)', box.indexOf('var wasSignedIn = false;') > 0 && (box.match(/forgetLoginNote\(\);/g) || []).length === 2);
  check('nothing of the last person stays: signing out empties the "again" list too', /export function forgetMyAlerts\(\) \{[^\n]*alertsBox\.later = \{\}; alertsBox\.again = \{\};[^\n]*alertsBox\.front = null;[^\n]*alertsBox\.why = null;[^\n]*tellAlerts\(\); \}/.test(box));
  check('Open it on a reminder: the box goes and no second "opened" line is written; a new alert is still marked opened', box.indexOf('if (a.opened_at) { delete alertsBox.again[a.id]; tellAlerts(); } else { markMyAlertOpened(a.id); }') > 0);
  check('the box says it was opened before and what it still waits for', box.indexOf('{!seen && a.opened_at && alertWaitWords(a.what) ? <div data-phone-alerts="pop-again"') > 0);
  // v55.83-ALP: Open no longer puts the others off for 30 minutes. They wait, counted, until the person is out of the record (test-open-stays-open presses it for real).
  check('Open it: no box over that record, and the reminders wait unchanged', box.indexOf('var a = !front && (held || tappedMessageWaits()) ? null : due[0] || null;') > 0 && box.indexOf("var held = useHeld('alert-box');") > 0 && box.indexOf('clearTheWay') < 0);
  check('What\'s New tells the team', news.indexOf('When you sign in: everything that still waits for you pops up') > 0 && news.indexOf('A page refresh does not repeat it.') > 0);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  finished = true;
  process.exitCode = fail ? 1 : 0;
  // a pretend database that never answers leaves nothing running: the test ends here
  setTimeout(function () { process.exit(fail ? 1 : 0); }, 50);
})().catch(function (e) { console.log('TEST CRASHED: ' + (e && e.stack || e)); process.exit(1); });

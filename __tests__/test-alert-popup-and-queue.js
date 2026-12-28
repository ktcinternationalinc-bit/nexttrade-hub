// An alert pops up on every screen, and Phone alerts splits into Waiting for you and Completed — v55.83-AIC.3.
// Max 20 Dec 2026, after the alert opened the invoice on his iPhone and he answered it: "when I respond, that it also opens on their
// portal with a pop-up box ... wherever they are in the portal, a pop-up box shows up ... So they have to acknowledge, okay, that
// there's a message and go right there, or ... remind me later ... And remind me later will just close the pop-up box." and "The
// ones that are still not completed stay up in the feed, and the one that's completed, it'll go up into a filter that's completed."
// and "let's just make sure that this will work also for anyone that has like a Google phone."
// PROVES (the REAL rules, the REAL server code with a pretend database, the REAL boxes drawn to text, and the text of the changed
// files; no network, no live data, no SQL; invented people and numbers):
//   1. what completes an alert: a question when it is answered or closed, an answer when it is opened, a team message when it is
//      acknowledged, a test at once;
//   2. the Hub's own records settle it (the newest question on a draft decides), and what is not known keeps waiting;
//   3. which alerts pop up, and what Remind me later does;
//   4. the server: it only reads, only when something waits, and a read that fails never loses the list;
//   5. the box: Open it / Remind me later, armed after a moment, one at a time;
//   6. the Home block: Waiting for you / Completed;
//   7. the page draws the box once, under the team message box; a phone that opens a draft by itself gets no box over it;
//   8. an Android phone (a Google phone) takes the same roads as an iPhone that has the Hub on its Home Screen.
//   node __tests__/test-alert-popup-and-queue.js
var fs = require('fs');
var path = require('path');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0, finished = false;
process.exitCode = 1; // a test that stops before its last line must not leave quietly
process.on('exit', function () { if (!finished) { console.log('TEST STOPPED BEFORE ITS END'); } });
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }

var PA = require('../src/lib/phone-alerts');
var SRV = require('../src/lib/phone-alerts-server');
var ASK = require('../src/lib/preload-ask');
var BOX = require('../src/components/PhoneAlerts');
var React = require('react');
var RDS = require('react-dom/server');

var DANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; var OWNER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; var OWNER2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
var MSG1 = '11111111-2222-4333-8444-555555555555';
var T0 = Date.parse('2026-12-20T20:00:00Z');
function iso(ms) { return new Date(ms).toISOString(); }
var draft = { order_id: 4127, invoice_number: 'AMERICA 9001', release_number: '1002-9001' };
var askAlert = ASK.askPush(draft, 'Dana');
var answerAlert = ASK.answerPush(draft, 'looks_good');
var msgAlert = PA.teamMessagePush({ id: MSG1, priority: 'normal' }, 'Dana');

// history lines the way the server writes them
function history() {
  var ev = []; var id = 1;
  var add = function (lines, at) { lines.forEach(function (l) { ev.push(Object.assign({ id: id++, at: iso(at) }, l)); }); };
  return { ev: ev, add: add, opened: function (person, subject, ring, at) { ev.push({ id: id++, at: iso(at), subject: subject, kind: 'opened', actor_id: person, person_id: person, data: { via: 'hub', rang: ring } }); } };
}
function item(id, what, order, opened, extra) {
  var url = what === 'preload_ask' || what === 'preload_answer' ? '/?ask=' + order : '';
  return Object.assign({ id: id, subject: (what === 'team_message' ? 'MSG:' : what === 'test' ? 'TEST:' : 'ASK:') + order, what: what, title: 'KTC Hub · Dana asks about a draft invoice',
    body: 'Invoice AMERICA 9001 · release 1002-9001.', url: url, at: iso(T0 + id * 1000), times: 1, devices: 1, delivered: 1, on: ['iPhone'], opened_at: opened ? iso(T0 + id * 1000 + 500) : null, done_at: null, done_how: '' }, extra || {});
}

// A pretend database that answers like the real client (a chain that is awaited). opts.fail = [table names whose reads fail].
function makeDb(opts) {
  var o = opts || {};
  var db = { tables: { hub_loop_events: [], preload_invoice_asks_1: [], announcement_acks: [] }, calls: [], nextId: 1, clock: T0 };
  db.from = function (table) {
    var q = { op: 'select', filters: [], payload: null, lim: 1000, ord: null };
    var run = function () {
      db.calls.push({ table: table, op: q.op, filters: q.filters.slice() });
      if ((o.fail || []).indexOf(table) >= 0) { return { data: null, error: { message: 'relation does not exist' } }; }
      if (q.op === 'insert') { (Array.isArray(q.payload) ? q.payload : [q.payload]).forEach(function (r) { db.clock += 10; db.tables[table].push(Object.assign({ id: db.nextId++, at: iso(db.clock), loop_id: null }, r)); }); return { data: null, error: null }; }
      var out = (db.tables[table] || []).filter(function (r) {
        return q.filters.every(function (f) {
          if (f[0] === 'eq') { return r[f[1]] === f[2]; }
          if (f[0] === 'in') { return f[2].indexOf(r[f[1]]) >= 0; }
          if (f[0] === 'gt') { return r[f[1]] > f[2]; }
          if (f[0] === 'gte') { return String(r[f[1]]) >= String(f[2]); }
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
    q.order = function (c, x) { q.ord = { col: c, asc: !(x && x.ascending === false) }; return q; };
    q.limit = function (n) { q.lim = n; return q; };
    q.then = function (res, rej) { return Promise.resolve().then(run).then(res, rej); };
    return q;
  };
  return db;
}
async function writeRing(db, people, payload, actor) { return SRV.noteRing(db, people, payload, [], actor || null); }

(async function main() {
  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n1. What completes an alert');
  check('a question to the owners is completed by its answer; a team message by its acknowledgement; a test at once; everything else by opening it', PA.alertCloses('preload_ask') === 'answer' && PA.alertCloses('team_message') === 'ack' && PA.alertCloses('test') === 'now' && PA.alertCloses('preload_answer') === 'open' && PA.alertCloses('something new') === 'open' && PA.alertCloses('') === 'open');
  var h = history();
  h.add(PA.alertLines(askAlert, [OWNER], [], DANA, T0, 'a'), T0);                    // id 1
  h.add(PA.alertLines(answerAlert, [OWNER], [], DANA, T0 + 1000, 'b'), T0 + 1000);    // id 2 (same draft, the other kind)
  h.add(PA.alertLines(msgAlert, [OWNER], [], DANA, T0 + 2000, 'c'), T0 + 2000);       // id 3
  h.add(PA.alertLines(PA.testPush(), [OWNER], [], OWNER, T0 + 3000, 'd'), T0 + 3000); // id 4
  var list = PA.myAlertList(h.ev, OWNER);
  var by = function (l, what) { return l.filter(function (a) { return a.what === what; })[0]; };
  check('from the history alone: the test is completed as sent, the other three wait', list.length === 4 && by(list, 'test').done_at === iso(T0 + 3000) && by(list, 'test').done_how === 'Test alert' && !by(list, 'preload_ask').done_at && !by(list, 'preload_answer').done_at && !by(list, 'team_message').done_at, list.map(function (a) { return a.what + ':' + a.done_at; }));
  h.opened(OWNER, 'ASK:4127', 2, T0 + 5000);
  list = PA.myAlertList(h.ev, OWNER);
  check('the person opens the draft: the ANSWER they received is completed ("Acknowledged"); the QUESTION on the same draft is opened but still waits', by(list, 'preload_answer').done_at === iso(T0 + 5000) && by(list, 'preload_answer').done_how === 'Acknowledged' && !!by(list, 'preload_ask').opened_at && !by(list, 'preload_ask').done_at, [by(list, 'preload_answer'), by(list, 'preload_ask')]);
  h.add(PA.alertLines(answerAlert, [OWNER], [], DANA, T0 + 9000, 'e'), T0 + 9000);
  list = PA.myAlertList(h.ev, OWNER);
  check('a new answer on the same draft rings again: it waits again (an "opened" from before does not count)', !by(list, 'preload_answer').done_at && !by(list, 'preload_answer').opened_at && by(list, 'preload_answer').times === 2);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n2. The Hub\'s own records settle the rest');
  var q1 = item(11, 'preload_ask', 4127, false); var q2 = item(12, 'preload_ask', 4128, true); var m1 = item(13, 'team_message', MSG1, false); var a1 = item(14, 'preload_answer', 4127, false);
  var asks = [
    { order_id: 4127, asked_at: iso(T0), answer: null, answered_at: null, closed_at: iso(T0 + 100), closed_reason: 'superseded' },
    { order_id: 4127, asked_at: iso(T0 + 1000), answer: 'looks_good', answered_at: iso(T0 + 60000), closed_at: null, closed_reason: null },
    { order_id: 4128, asked_at: iso(T0 + 2000), answer: null, answered_at: null, closed_at: null, closed_reason: null },
  ];
  var s = PA.settleAlerts([q1, q2, m1, a1], { asks: asks, acks: [] });
  check('the newest question on a draft decides: answered = completed, with how and when', s[0].done_at === iso(T0 + 60000) && s[0].done_how === 'Answered: looks good', s[0]);
  check('a question still open keeps waiting, even after the person opened it', !s[1].done_at && !!s[1].opened_at);
  check('an answer received is never settled by the question\'s record (it waits until it is opened)', !s[3].done_at);
  check('"changes asked", "closed because the invoice was confirmed" and a plain close each say so', PA.settleAlerts([q1], { asks: [{ order_id: 4127, asked_at: iso(T0), answer: 'changes', answered_at: iso(T0 + 5) }] })[0].done_how === 'Answered: changes asked' &&
    PA.settleAlerts([q1], { asks: [{ order_id: 4127, asked_at: iso(T0), answer: null, closed_at: iso(T0 + 7), closed_reason: 'confirmed' }] })[0].done_how === 'Closed: the invoice was confirmed' &&
    PA.settleAlerts([q1], { asks: [{ order_id: 4127, asked_at: iso(T0), answer: null, closed_at: iso(T0 + 7), closed_reason: 'superseded' }] })[0].done_how === 'Closed' &&
    PA.settleAlerts([q1], { asks: [{ order_id: 4127, asked_at: iso(T0), answer: null, closed_at: iso(T0 + 7), closed_reason: 'confirmed' }] })[0].done_at === iso(T0 + 7));
  check('an older answered question does not complete the alert when a newer question on that draft is open', !PA.settleAlerts([q1], { asks: [{ order_id: 4127, asked_at: iso(T0), answer: 'looks_good', answered_at: iso(T0 + 5) }, { order_id: 4127, asked_at: iso(T0 + 9000), answer: null, closed_at: null }] })[0].done_at);
  check('nothing known about the draft, or nothing known at all: it keeps waiting', !PA.settleAlerts([q1], { asks: [{ order_id: 999, asked_at: iso(T0), answer: 'looks_good' }] })[0].done_at && !PA.settleAlerts([q1, m1], null)[0].done_at && !PA.settleAlerts([q1, m1], {})[1].done_at);
  var sm = PA.settleAlerts([m1], { asks: [], acks: [{ announcement_id: MSG1, acked_at: iso(T0 + 70000) }] });
  check('a team message this person acknowledged is completed ("Acknowledged"), with when', sm[0].done_at === iso(T0 + 70000) && sm[0].done_how === 'Acknowledged' && !PA.settleAlerts([m1], { acks: [{ announcement_id: 'another', acked_at: iso(T0) }] })[0].done_at);
  check('what is already completed is left as it is', PA.settleAlerts([Object.assign({}, q1, { done_at: iso(T0), done_how: 'Closed' })], { asks: asks })[0].done_how === 'Closed');
  var parts = PA.alertParts(s);
  check('two parts: what waits and what is completed', parts.waiting.length === 3 && parts.done.length === 1 && parts.done[0].id === 11 && PA.alertParts(null).waiting.length === 0);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n3. Which alerts pop up');
  var NOW = T0 + 600000;
  var waitingNew = item(21, 'preload_answer', 4130, false); var waitingNew2 = item(22, 'preload_ask', 4131, false);
  var openedAsk = item(23, 'preload_ask', 4132, true); var doneOne = item(24, 'preload_answer', 4133, true, { done_at: iso(T0), done_how: 'Acknowledged' });
  var teamMsg = item(25, 'team_message', MSG1, false); var testOne = item(26, 'test', 'alert', false, { done_at: iso(T0), done_how: 'Test alert' });
  var all = [testOne, teamMsg, doneOne, openedAsk, waitingNew2, waitingNew];
  var pops = PA.alertsToPop(all, { nowMs: NOW, later: {} });
  check('an alert that waits and was not opened pops up, the newest first', pops.length === 2 && pops[0].id === 22 && pops[1].id === 21, pops.map(function (a) { return a.id; }));
  check('not one that was opened (it waits in the list), not a completed one, not a team message (its own box), not a test', pops.every(function (a) { return [23, 24, 25, 26].indexOf(a.id) < 0; }));
  check('Remind me later puts ONE alert off for 30 minutes; the others still show', PA.ALERT_REMIND_MS === 1800000 && (function () {
    var later = {}; later[22] = NOW + PA.ALERT_REMIND_MS;
    var p = PA.alertsToPop(all, { nowMs: NOW, later: later });
    return p.length === 1 && p[0].id === 21 && PA.alertsToPop(all, { nowMs: NOW + PA.ALERT_REMIND_MS - 1, later: later }).length === 1 && PA.alertsToPop(all, { nowMs: NOW + PA.ALERT_REMIND_MS, later: later }).length === 2;
  })());
  check('the page knows when the next put-off box is due (and that none is due when nothing is put off)', (function () {
    var later = {}; later[22] = NOW + 500; later[21] = NOW + 900; later[24] = NOW + 100;
    return PA.nextReminder(all, { nowMs: NOW, later: later }) === NOW + 500 && PA.nextReminder(all, { nowMs: NOW, later: {} }) === 0 && PA.nextReminder(all, { nowMs: NOW + 1000, later: later }) === 0 && PA.nextReminder(null, null) === 0;
  })());
  check('nothing pops up when nothing is known', PA.alertsToPop(null, null).length === 0 && PA.alertsToPop([], { nowMs: NOW }).length === 0);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n4. The server (the real code, a pretend database)');
  var db = makeDb();
  await writeRing(db, [OWNER, OWNER2], askAlert, DANA);
  await writeRing(db, [DANA], answerAlert, OWNER);
  await writeRing(db, [OWNER], msgAlert, DANA);
  db.tables.preload_invoice_asks_1.push({ order_id: 4127, asked_at: iso(T0), answer: null, answered_at: null, closed_at: null, closed_reason: null });
  var before = db.calls.length;
  var mine = await SRV.myAlerts(db, OWNER, db.clock);
  var reads = db.calls.slice(before);
  check('the owner\'s list: the question and the team message, both waiting', mine.ok && mine.list.length === 2 && mine.list.every(function (a) { return !a.done_at; }), mine.list);
  check('to settle them the server reads the question\'s own record and this person\'s acknowledgements: three reads, nothing written', reads.length === 3 && reads.every(function (c) { return c.op === 'select'; }) && reads[1].table === ASK.ASK_TABLE && reads[2].table === 'announcement_acks' && reads[2].filters.some(function (f) { return f[0] === 'eq' && f[1] === 'user_id' && f[2] === OWNER; }), reads.map(function (c) { return c.table + ':' + c.op; }));
  db.tables.preload_invoice_asks_1[0].answer = 'changes'; db.tables.preload_invoice_asks_1[0].answered_at = iso(T0 + 90000);
  db.tables.announcement_acks.push({ announcement_id: MSG1, user_id: OWNER2, acked_at: iso(T0 + 1) });
  mine = await SRV.myAlerts(db, OWNER, db.clock);
  check('the question is answered (by anyone): it is completed for this owner, "Answered: changes asked"; somebody else\'s acknowledgement does not complete MY team message', by(mine.list, 'preload_ask').done_how === 'Answered: changes asked' && by(mine.list, 'preload_ask').done_at === iso(T0 + 90000) && !by(mine.list, 'team_message').done_at, mine.list);
  var other = await SRV.myAlerts(db, OWNER2, db.clock);
  check('and for the other owner too, who never opened it', other.list.length === 1 && other.list[0].done_how === 'Answered: changes asked' && !other.list[0].opened_at);
  db.tables.announcement_acks.push({ announcement_id: MSG1, user_id: OWNER, acked_at: iso(T0 + 95000) });
  mine = await SRV.myAlerts(db, OWNER, db.clock);
  check('I acknowledge the team message in its own box: completed', by(mine.list, 'team_message').done_how === 'Acknowledged' && by(mine.list, 'team_message').done_at === iso(T0 + 95000));
  before = db.calls.length;
  await SRV.myAlerts(db, OWNER, db.clock);
  var again = db.calls.slice(before);
  check('nothing is remembered between two looks: the records are read again each time, and only read', again.length === 3 && again.every(function (c) { return c.op === 'select'; }));
  var asker = await SRV.myAlerts(db, DANA, db.clock);
  var ring = asker.list[0].id;
  before = db.calls.length;
  check('the asker\'s answer waits until they open it, and that needs no extra read', asker.list.length === 1 && !asker.list[0].done_at && db.calls.length - before === 0);
  await SRV.markAlertOpened(db, DANA, ring);
  asker = await SRV.myAlerts(db, DANA, db.clock);
  check('the asker presses Open it: one "opened" line, and the answer is completed ("Acknowledged")', asker.list[0].done_how === 'Acknowledged' && !!asker.list[0].done_at && db.tables.hub_loop_events.filter(function (l) { return l.kind === 'opened'; }).length === 1);
  check('nothing in any table was changed or deleted by all of this', db.calls.every(function (c) { return c.op === 'select' || (c.op === 'insert' && c.table === 'hub_loop_events'); }));
  // a record that cannot be read never loses the list
  var db2 = makeDb({ fail: [ASK.ASK_TABLE, 'announcement_acks'] });
  await writeRing(db2, [OWNER], askAlert, DANA); await writeRing(db2, [OWNER], msgAlert, DANA);
  var m2 = await SRV.myAlerts(db2, OWNER, db2.clock);
  check('the question\'s record or the acknowledgements cannot be read: the list still comes, and those alerts simply keep waiting', m2.ok && m2.list.length === 2 && m2.list.every(function (a) { return !a.done_at; }));
  var db3 = makeDb();
  await writeRing(db3, [OWNER], PA.teamMessagePush({ id: 'not-a-uuid', priority: 'normal' }, 'Dana'), DANA);
  before = db3.calls.length;
  var m3 = await SRV.myAlerts(db3, OWNER, db3.clock);
  check('a team message with an odd name is never sent to the acknowledgements read (one odd name cannot spoil it)', m3.list.length === 1 && db3.calls.length - before === 1);
  var srv = rd('src/lib/phone-alerts-server.js');
  check('the server file still changes and deletes nothing in the history', srv.indexOf('.delete(') < 0 && srv.indexOf('.update(') === srv.lastIndexOf('.update(') && /import \{ ASK_TABLE \} from '\.\/preload-ask';/.test(srv));

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n5. The box');
  var card = function (props) { return RDS.renderToStaticMarkup(React.createElement(BOX.AlertPopupCard, Object.assign({ fmtWhen: function () { return 'WHEN'; }, onOpen: function () {}, onLater: function () {} }, props))); };
  var answerItem = Object.assign(item(31, 'preload_answer', 4127, false), { title: answerAlert.title, body: answerAlert.body });
  var html = card({ alert: answerItem, count: 1, armed: true });
  check('it says it is an alert for you, what it is (without "KTC Hub ·" in front), and where it rang', />Alert for you</.test(html) && html.indexOf('>Max: looks good (advice)<') > 0 && html.indexOf('KTC Hub · Max') < 0 && /WHEN · Rang on your iPhone/.test(html) && html.indexOf('Invoice AMERICA 9001 · release 1002-9001') > 0);
  check('two buttons: Open it and Remind me later, each also in Arabic', (html.match(/data-phone-alerts="pop-open"/g) || []).length === 1 && (html.match(/data-phone-alerts="pop-later"/g) || []).length === 1 && />Open it</.test(html) && />Remind me later</.test(html) && html.indexOf('افتحها') > 0 && html.indexOf('ذكّرني لاحقاً') > 0);
  check('it says what each button does, in plain words', /Open it takes you there and leaves the screen you are on: save what you are typing first/.test(html) && /Remind me later closes this box\. The alert stays on Home under Phone alerts, and this box comes back in 30 minutes\./.test(html));
  var cold = card({ alert: answerItem, count: 1, armed: false });
  check('for the first moment on screen neither button answers (a click already on its way presses nothing)', (cold.match(/disabled=""/g) || []).length === 2 && (html.match(/disabled=""/g) || []).length === 0 && BOX.ALERT_POP_ARM_MS === 900);
  check('several waiting: the box says 1 OF 3 and how many come after', /1 OF 3/.test(card({ alert: answerItem, count: 3, armed: true })) && /2 more after this one/.test(card({ alert: answerItem, count: 3, armed: true })) && />KTC HUB</.test(html));
  var plainHtml = card({ alert: Object.assign({}, answerItem, { url: '' }), count: 1, armed: true });
  check('an alert with nothing to open says Got it instead, and does not warn about leaving the screen', />Got it</.test(plainHtml) && !/Open it takes you there/.test(plainHtml) && plainHtml.indexOf('تم') > 0);
  check('it is a real dialog, drawn over everything except the team message box (which keeps its Acknowledge in front)', /role="dialog"/.test(html) && /aria-modal="true"/.test(html) && /z-index:990/.test(html) && /z-index: ?1000|zIndex: 1000/.test(rd('src/components/TeamMessagePopup.jsx')));
  check('no near-white on white: black box, gold bar, black text on gold', /background:#000000/.test(html) && html.indexOf('background:#fff') < 0 && html.indexOf('background:white') < 0);
  check('nothing to show draws nothing', card({ alert: null }) === '');

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n6. Home → Phone alerts: Waiting for you / Completed');
  var feedList = [
    Object.assign(item(45, 'preload_answer', 4140, false), { title: 'KTC Hub · Max: looks good (advice)' }),
    item(44, 'preload_ask', 4141, true),
    Object.assign(item(43, 'preload_ask', 4142, true), { done_at: iso(T0 + 50000), done_how: 'Answered: looks good' }),
    Object.assign(item(42, 'team_message', MSG1, false), { title: 'KTC Hub · message from Dana' }),
    Object.assign(item(41, 'test', 'alert', false), { done_at: iso(T0), done_how: 'Test alert', title: 'KTC Hub · test alert' }),
  ];
  var draw = function (props) { return RDS.renderToStaticMarkup(React.createElement(BOX.PhoneAlertsList, Object.assign({ list: feedList, fmtWhen: function () { return 'WHEN'; } }, props))); };
  var w = draw({});
  var rowsOf = function (t) { return (t.match(/data-phone-alerts="feed-row"/g) || []).length; };
  check('two buttons on top with their counts; Waiting for you is the one showing at first', /Waiting for you<!-- --> \(<!-- -->3<!-- -->\)|Waiting for you \(3\)/.test(w) && /Completed<!-- --> \(<!-- -->2<!-- -->\)|Completed \(2\)/.test(w) && /data-view="waiting" aria-pressed="true"/.test(w) && /data-view="done" aria-pressed="false"/.test(w), w.slice(0, 900));
  check('Waiting shows what is not completed: the new one (New), the opened question (Opened, "It still waits for an answer"), the team message', rowsOf(w) === 3 && /data-state="new"/.test(w) && /data-state="opened"/.test(w) && /You opened it\. It still waits for an answer\./.test(w) && /Acknowledge it in the message box/.test(w) && w.indexOf('data-state="done"') < 0);
  check('the heading still counts the ones not opened yet (here the new answer and the team message)', /Phone alerts<!-- --> · <!-- -->2<!-- --> new|Phone alerts · 2 new/.test(w));
  var d = draw({ view: 'done' });
  check('Completed shows the finished ones as Done, each with how it ended and when', rowsOf(d) === 2 && (d.match(/data-state="done"/g) || []).length === 2 && />Done</.test(d) && /Answered: looks good<!-- --> · <!-- -->WHEN|Answered: looks good · WHEN/.test(d) && /Test alert/.test(d) && /data-view="done" aria-pressed="true"/.test(d));
  check('a completed alert about a record can still be opened', (d.match(/data-phone-alerts="feed-open"/g) || []).length === 1);
  check('each view says so when it is empty', /Nothing is waiting for you/.test(RDS.renderToStaticMarkup(React.createElement(BOX.PhoneAlertsList, { list: [] }))) && /Nothing completed in the last two weeks\./.test(RDS.renderToStaticMarkup(React.createElement(BOX.PhoneAlertsList, { list: [], view: 'done' }))));

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n7. The page');
  var page = rd('src/app/page.jsx'); var boxText = rd('src/components/PhoneAlerts.jsx');
  var popAt = page.indexOf('<PhoneAlertsPopup onOpenLink={openHubLink}');
  check('the page draws the box once, outside every screen, right after the team message box, and Open it uses the page\'s one opener', popAt > page.indexOf('<TeamMessagePopup') && popAt < page.indexOf('<TeamMessageBoard ') && page.indexOf('<PhoneAlertsPopup ', popAt + 1) < 0 && /import PhoneAlerts, \{[A-Za-z, ]*PhoneAlertsPopup[A-Za-z, ]* \} from '\.\.\/components\/PhoneAlerts';/.test(page));
  check('Open it marks the alert opened first, then goes there; Remind me later only notes the time', /alertsBox\.done\[a\.id\] = true; frontGone\(a\.id\);\n    if \(a\.url\) \{ clearTheWay\(a\.id\); cameFrom\(a\); \}[^\n]*\n[^\n]*\n    if \(a\.opened_at\) \{ delete alertsBox\.again\[a\.id\]; tellAlerts\(\); \} else \{ markMyAlertOpened\(a\.id\); \}\n    if \(a\.url && onOpenLink\) \{ onOpenLink\(a\.url\); \}/.test(boxText) && /export function remindMyAlertLater\(id, at\) \{\n  if \(!id\) \{ return; \}\n  alertsBox\.later\[id\] = at \? at - alertsBox\.skew : Date\.now\(\) \+ ALERT_REMIND_MS;\n  tellAlerts\(\);\n\}/.test(boxText));
  check('neither button does anything before the box is armed', /var open = function \(\) \{\n    if \(!armed\) \{ return; \}/.test(boxText) && /var later = function \(\) \{ if \(armed\) \{ frontGone\(a\.id\); var m = meetingWaits\(a\); if \(a\.done_at \|\| a\.slept_at\) \{ tellAlerts\(\); \} else if \(m === 'on'\) \{ seen\(\); \} else \{ remindMyAlertLater\(a\.id, m \? startOfAlert\(a\) : 0\); \} \} \};/.test(boxText));
  check('an alert opened here that only had to be opened moves to Completed at once, before the Hub answers', boxText.indexOf("!a.done_at && alertCloses(a.what) === 'open' ? { done_at: when, done_how: ALERT_DONE.opened } : {}") > 0);
  // v55.83-AKC (Max 25 Dec 2026): a phone no longer goes to a record by itself, it puts that alert's box in front; Open it puts the others off
  check('Open it puts the other boxes off (no box over the record), and a phone only puts a box in front by itself', boxText.indexOf("alertsToPop(alertsBox.list, { nowMs: Date.now(), later: alertsBox.later, again: alertsBox.again }).forEach(function (o) { if (o.id !== id) { alertsBox.later[o.id] = Date.now() + ALERT_REMIND_MS; } });\n  putMessageBoxesOff();") > 0 && boxText.indexOf('putInFront(pick.id);') > 0 && boxText.indexOf('markMyAlertOpened(pick.id)') === -1);
  check('the page looks for new alerts twice a minute while it shows', PA.ALERT_LOOK_MS === 30000 && boxText.indexOf("look('peek', 0); } }, ALERT_LOOK_MS);") > 0);
  check('signing out forgets what was put off (the next person starts clean)', /export function forgetMyAlerts\(\) \{[^\n]*alertsBox\.later = \{\};[^\n]*\}/.test(boxText));
  var what = rd('src/components/WhatsNewWidget.jsx');
  var histAt = what.indexOf('export const BUILD_HISTORY = [');
  var top = what.slice(histAt, what.indexOf("{ version: 'v55.83-AIC.2'", histAt));
  check('What\'s New: this build is there, above the one before it, in English and Arabic', histAt > 0 && top.indexOf("\n  { version: 'v55.83-AIC.3', date: '2026-12-20'") > 0 && /“Open it”/.test(top) && /“Remind me later”/.test(top) && /“Waiting for you”/.test(top) && /“Completed”/.test(top) && /superAdminOnly: true/.test(top) && /every 30 seconds/.test(top) && top.indexOf('ذكّرني') < 0 && top.indexOf('تنبيهات الهاتف') > 0);
  check('the badge comment names the newest build (this one, or a later one that carries it)', /\{\/\* v55\.83-[A-Z]{3}(\.[0-9]+)? — newest build/.test(page) && page.indexOf('{/* v55.83-AIC.2 — newest build') < 0);

  // ────────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n8. An Android phone (a Google phone)');
  var CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
  check('the Hub names it an Android phone, and counts it as a phone that is carried', PA.deviceLabel(CHROME_ANDROID, 5) === 'Android phone' && PA.isCarried('Android phone') === true && PA.isCarried('Windows computer') === false, PA.deviceLabel(CHROME_ANDROID, 5));
  var android = { signedIn: true, serverReady: true, isAndroid: true, isIos: false, standalone: false, hasSW: true, hasPush: true, hasNotification: true, permission: 'default', subscribed: false };
  check('Chrome on Android needs no "Add to Home Screen": the bar asks for one tap (Turn on), then it is gone', PA.gateState(android) === 'turn_on' && PA.alertState(android) !== 'ios_install' && PA.gateState(Object.assign({}, android, { permission: 'granted', subscribed: true })) === 'none' && PA.alertState(Object.assign({}, android, { permission: 'granted', subscribed: true })) === 'on');
  check('an Android phone gets the alert in the plain form its alerts program shows and opens (not Apple\'s form)', PA.phoneOpensIt({ endpoint: 'https://fcm.googleapis.com/fcm/send/pretend-android-0000001', device_label: 'Android phone' }) === false && PA.phoneOpensIt({ endpoint: 'https://web.push.apple.com/QGpretend-iphone-0000000001', device_label: 'iPhone' }) === true);
  var sw = rd('public/sw.js');
  check('its alerts program shows the alert, and a tap brings the Hub forward (or opens it) and hands the page the link', sw.indexOf("self.addEventListener('push'") > 0 && sw.indexOf('self.registration.showNotification(title, options)') > 0 && sw.indexOf("self.addEventListener('notificationclick'") > 0 && sw.indexOf("pick.postMessage({ type: 'hub-open', url: url })") > 0 && sw.indexOf('openWindow') > 0);
  check('and should the tap pass nothing along, the Hub opens the alert from its own record on an Android phone exactly as on an iPhone', boxText.indexOf('carried: !!(d.isIos || d.isAndroid)') > 0 && boxText.indexOf("isAndroid: /Android/i.test(ua)") > 0 &&
    (PA.alertToOpen([item(51, 'preload_ask', 4150, false, { at: iso(NOW - 20000) })], { carried: true, when: 'start', nowMs: NOW }) || {}).id === 51);
  check('the box and the two lists are the same code on every device (nothing in them asks which phone it is)', (function () { var a = boxText.indexOf('export function AlertPopupCard('); var b = boxText.indexOf('// ---- v55.83-AIC — everyone reachable, always'); var part = boxText.slice(boxText.indexOf('export function PhoneAlertsList('), b); return a > 0 && b > a && part.indexOf('isIos') < 0 && part.indexOf('isAndroid') < 0 && part.indexOf('readDevice') < 0; })());

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  finished = true;
  process.exitCode = fail ? 1 : 0;
})().catch(function (e) { console.log('TEST ERROR: ' + (e && e.stack ? e.stack : e)); process.exitCode = 1; });

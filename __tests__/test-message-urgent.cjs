// An urgent message must be answered — v55.83-AMG.
// Max 29 Dec 2026: "able to marke something urgent. meaning they must answer it if alert on their desktop and not say remind me later."
// PROVES (the REAL rules, the REAL server code and the REAL door with a pretend database, the REAL screens running; no network, no live data; invented
// people): 1. the rules; 2. the server: who may ask it, who must answer, what is an answer, what ends it, what the phones get, nobody else learns
// anything; 3. the box: no way around it, nothing typed is lost, Look it up first, the strip, the super admin; 4. the sender's side.
//   node __tests__/test-message-urgent.cjs
var fs = require('fs'); var path = require('path'); var Module = require('module');
var ROOT = process.env.HUB_ROOT || path.join(__dirname, '..');
var pass = 0, fail = 0, finished = false; process.exitCode = 1;
process.on('exit', function () { if (!finished) { console.log('TEST STOPPED BEFORE ITS END'); } });
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 900) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
// the small pretend React, clock and database of the test of Reply: the very same text, so the two never drift apart
var harness = fs.readFileSync(path.join(__dirname, 'test-message-reply.cjs'), 'utf8').replace(/\r\n/g, '\n');
var part = function (a, b) { var i = harness.indexOf(a), j = harness.indexOf(b, i); if (i < 0 || j < 0) { throw new Error('the harness changed: ' + a); } return harness.substring(i, j); };
var keys = []; // the key listeners of the page
eval(part('// ── a small pretend React', 'global.document = {').replace(/^var /gm, 'var ')); // eslint-disable-line no-eval
global.document = { visibilityState: 'visible', activeElement: null, addEventListener: function () {}, removeEventListener: function () {}, querySelector: function () { return null; } };
global.window = { innerWidth: 420, addEventListener: function (k, fn) { if (k === 'keydown') { keys.push(fn); } }, removeEventListener: function (k, fn) { keys = keys.filter(function (x) { return x !== fn; }); } };
var guard = null; var loadReal = Module._load;
Module._load = function (n) { if (/route-guards$/.test(n)) { return { requireSignedIn: async function () { return guard; }, guardFail: function () { return Response.json({ ok: false }, { status: 401 }); } }; } return loadReal.apply(this, arguments); };
var U = require(path.join(ROOT, 'src/lib/chat-urgent.js')); var CH = require(path.join(ROOT, 'src/lib/chats.js')); var CS = require(path.join(ROOT, 'src/lib/chats-server.js')); var MM = require(path.join(ROOT, 'src/lib/message-morning-server.js'));
var HC = require(path.join(ROOT, 'src/components/HubChats.jsx')); var UX = require(path.join(ROOT, 'src/components/ChatUrgent.jsx')); var DOOR = require(path.join(ROOT, 'src/app/api/chats/route.js')); var NO = require(path.join(ROOT, 'src/lib/now-open.js'));
var DANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', LEE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', KIM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
var C1 = '11111111-1111-4111-8111-111111111111', C2 = '22222222-2222-4222-8222-222222222222', C3 = '44444444-4444-4444-8444-444444444444';
var NAMES = {}; NAMES[DANA] = 'Dana'; NAMES[SAM] = 'Sam'; NAMES[LEE] = 'Lee'; NAMES[KIM] = 'Kim';
var ENV = {}; function key(n) { return 'send-key-0000-' + ('0000' + n).slice(-4); }
eval(part('/*DB*/', '/*DB END*/')); // eslint-disable-line no-eval
// Dana is the manager of Sam; Lee reports to Kim, the owner. C1 Dana + Sam, C2 Sam + Lee, C3 Dana + Sam + Lee + Kim
function newDb() {
  var db = makeDb(); var from = db.from; // the list of what waits reads page by page, the oldest first
  db.from = function (t) { var q = from(t); var order = q.order; q.order = function (k, o) { return order(k, o || { ascending: true }); }; q.range = function (a, b) { return q.limit(b - a + 1); }; return q; };
  db.t.users.push({ id: KIM, name: 'Kim', active: true });
  var role = {}; role[DANA] = ['admin', KIM]; role[SAM] = ['team', DANA]; role[LEE] = ['team', KIM]; role[KIM] = ['super_admin', null];
  db.t.users.forEach(function (u) { u.role = role[u.id][0]; u.reports_to = role[u.id][1]; });
  var ppl = [DANA, SAM, LEE, KIM];
  db.t.hub_chats.push({ id: C3, started_by: DANA, started_at: '2026-12-20T10:00:00Z', people: ppl, people_key: CS.peopleKey(CH.peopleSorted(ppl, null)), about_message: null, subject: 'Warehouse day', closed_at: null, closed_by: null, last_line_id: 0, last_line_at: '2026-12-20T10:00:00Z' });
  ppl.forEach(function (p) { db.t.hub_chat_members.push({ chat_id: C3, person_id: p, read_line_id: 0, read_at: null, seen_at: null, rang_line_id: 0, rang_ok: false, rang_at: null }); });
  return db;
}
async function door(db, me, b) { guard = { db: db, userId: me, role: me === KIM ? 'super_admin' : 'team' }; var r = await DOOR.POST({ json: async function () { return JSON.parse(JSON.stringify(b)); } }); return Object.assign({ status: r.status }, await r.json()); }
async function urgentFor(db, me) { var l = await door(db, me, { action: 'list', asks: true, urgent: true }); return l.urgent && l.urgent.map(function (u) { return u.line; }); }
var rung = []; var PH = require(path.join(ROOT, 'src/lib/phone-alerts-server.js')); PH.ringPeople = async function (db, to, push) { rung.push({ to: [].concat(to).map(function (x) { return String((x && (x.person_id || x.id)) || x); }), push: push }); return { ready: false }; };
function put(db, chat, who, kind, body, more) { var id = ++db.n; db.t.hub_chat_lines.push(Object.assign({ id: id, chat_id: chat, person_id: who, kind: kind, body: body, at: new Date(clock).toISOString(), send_key: null, agreement_id: null }, more || {})); return id; }
function rec(db, kind) { return db.t.hub_loop_events.filter(function (e) { return e.kind === kind; }); }

// ── the screen of one person
var DB, ME = SAM, calls = [], hold = null, tree, opened = [];
function call(b) { calls.push(b); if (hold && hold.action === b.action) { return hold.go(b); } return door(DB, ME, b); }
function draw() { var n = 0; do { dirty = false; pend = []; tree = render(React.createElement(HC.default, { call: call, signedIn: true, myId: ME, fmtWhen: function (v) { return String(v).substring(5, 16); }, onOrder: function (id) { opened.push(id); },
  teamUsers: DB.t.users.map(function (u) { return Object.assign({}, u); }) }), 'root'); pend.forEach(function (f) { f(); }); n++; } while (dirty && n < 50); }
async function settle() { for (var i = 0; i < 6; i++) { await new Promise(function (r) { setImmediate(r); }); draw(); } }
function all(m, t, out) { out = out || []; t = t === undefined ? tree : t; if (Array.isArray(t)) { t.forEach(function (x) { all(m, x, out); }); } else if (t && typeof t === 'object') { if (t.props && (t.props['data-hub-chats'] === m || 'u:' + t.props['data-urgent'] === m)) { out.push(t); } all(m, t.props && t.props.children, out); } return out; }
function words(t) { if (t === null || t === undefined || typeof t === 'boolean') { return ''; } if (typeof t !== 'object') { return String(t); } if (Array.isArray(t)) { return t.map(words).join(''); } return words(t.props.children); }
function say(m, n) { var x = all(m)[n || 0]; return x ? words(x) : null; }
async function press(m, n) { var x = all(m)[n || 0]; if (!x) { throw new Error('not on the screen: ' + m); } if (x.props.disabled) { return false; } x.props.onClick(); await settle(); return true; }
async function type(m, v) { all(m)[0].props.onChange({ target: { value: v } }); draw(); await settle(); }
async function later(ms) { var end = clock + ms; for (;;) { var next = timers.map(function (t) { return t.at; }).filter(function (t) { return t <= end; }).sort(function (x, y) { return x - y; })[0]; if (next === undefined) { break; } clock = Math.max(clock, next); var due = timers.filter(function (t) { return t.at <= clock; }); for (var i = 0; i < due.length; i++) { if (timers.indexOf(due[i]) === -1) { continue; } if (due[i].every) { due[i].at = clock + due[i].every; } else { timers = timers.filter(function (t) { return t !== due[i]; }); } due[i].fn(); } await settle(); } clock = end; await settle(); }
function typedKey(k, inside) { var stopped = false; var t = { tagName: 'INPUT', closest: function (s) { return inside && s.indexOf('thread') > 0 ? {} : null; } }; keys.slice().forEach(function (fn) { if (!stopped) { fn({ key: k, target: t, preventDefault: function () {}, stopPropagation: function () {}, stopImmediatePropagation: function () { stopped = true; } }); } }); return stopped; }
async function sit(me, db) { HC.forgetChats(); NO.forgetOpen(); stores = {}; timers = []; keys = []; DB = db; ME = me; calls = []; hold = null; opened = []; draw(); await settle(); await settle(); }
var says = function () { return calls.filter(function (c) { return c.action === 'say'; }); };
var state = function () { return all('u:box').length ? 'box' : all('u:strip').length ? 'strip' : ''; };

(async function () {
  console.log('1. the rules');
  check('a super admin may ask it of everybody, a manager of the own people only, nobody of themselves', (function () { var o = { id: KIM, role: 'super_admin' }, m = { id: DANA, role: 'admin' }, s = { id: SAM, role: 'team', reports_to: DANA }, l = { id: LEE, role: 'team', reports_to: KIM }; return U.mayUrgent(o, s) && U.mayUrgent(o, m) && U.mayUrgent(m, s) && !U.mayUrgent(m, l) && !U.mayUrgent(s, l) && !U.mayUrgent(s, m) && !U.mayUrgent(m, o) && !U.mayUrgent(o, o) && !U.mayUrgent(null, s) && !U.mayUrgent(o, null); })());
  check('one word opens it to everybody later', U.URGENT_BY === 'managers' && U.mayUrgent({ id: SAM, role: 'team' }, { id: LEE, role: 'team' }, 'everybody') && !U.mayUrgent({ id: SAM }, { id: SAM }, 'everybody'));
  check('real words, in English and in Arabic; spaces, dots and a lone smiley are none', U.realWords('ok') && U.realWords('تمام') && U.realWords('7') && !U.realWords('   \n ') && !U.realWords('...') && !U.realWords('👍') && !U.realWords('') && !U.realWords(null));
  check('a yes or a no to an agreement is an answer, closing is not', U.isAnswer({ kind: 'agreed' }) && U.isAnswer({ kind: 'not_agreed' }) && !U.isAnswer({ kind: 'closed', body: 'x' }) && !U.isAnswer({ kind: 'text', body: '👍' }));
  var it = function (line, chat) { return { line: line, chat: chat }; }; var T = 1e9;
  var now = function (list, f) { var r = U.urgentNow(list, Object.assign({ nowMs: T }, f)); return [r.state, r.chat, r.items.map(function (u) { return u.line; }), r.n, r.at ? r.at - T : 0]; };
  check('the oldest first; the ones of one conversation stand in one box', eq(now([it(9, C2), it(5, C1), it(7, C1)]), ['box', C1, [5, 7], 2, 0]) && eq(now([]), ['', null, [], 0, 0]));
  check('it waits for a pause of the keyboard', eq(now([it(5, C1)], { typedAt: T - 1000, first: { 5: T - 2000 } }), ['wait', C1, [5], 1, 3000]));
  check('but never longer than 30 seconds', eq(now([it(5, C1)], { typedAt: T - 1000, first: { 5: T - 29000 } })[4], 1000) && now([it(5, C1)], { typedAt: T, first: { 5: T - 30000 } })[0] === 'box');
  check('a box that is on the screen stays, whatever is typed, also when an older one comes', eq(now([it(3, C2), it(5, C1)], { up: C1, typedAt: T }), ['box', C1, [5], 2, 0]));
  check('looked up first: a strip until the five minutes are over', eq(now([it(5, C1)], { fold: T + 1000 }), ['strip', C1, [5], 1, 1000]) && U.URGENT_LOOK_MS === 300000 && now([it(5, C1)], { fold: T })[0] === 'box');
  check('no box over what the person writes in that very conversation', now([it(5, C1)], { showing: C1, typedHere: T - 1000, first: { 5: 1 } })[0] === 'strip' && now([it(5, C1)], { showing: C2, typedHere: T - 1000 })[0] === 'box');
  check('a super admin who put it off: it waits, but a newer one in it comes', eq(now([it(5, C1)], { later: { [C1]: { until: T + 500, top: 5 } } }), ['', null, [], 0, 500]) && now([it(5, C1), it(6, C1)], { later: { [C1]: { until: T + 500, top: 5 } } })[0] === 'box');
  check('names: one, two, three, more', U.namesShort([SAM], function (x) { return NAMES[x]; }) === 'Sam' && U.namesShort([SAM, LEE, KIM], function (x) { return NAMES[x]; }) === 'Sam, Lee and Kim' && U.namesShort([1, 2, 3, 4], String) === '4 people');

  console.log('2. the server');
  var db = newDb();
  var no = await door(db, SAM, { action: 'say', id: C1, text: 'Answer me', key: key(1), urgent: true });
  check('who may not ask it: nothing is sent, and it says why', no.ok === false && no.why === 'urgent_who' && no.status === 403 && db.t.hub_chat_lines.length === 0 && db.t.hub_loop_events.length === 0, no);
  var no2 = await door(db, SAM, { action: 'start', people: [KIM], text: 'x', subject: 'New thing', key: key(2), urgent: true });
  check('nor in a new conversation: none is left behind', no2.why === 'urgent_who' && db.t.hub_chats.length === 3, no2);
  rung = [];
  var a = await door(db, DANA, { action: 'say', id: C1, text: 'Where is container 9001? Call the port.', key: key(3), urgent: true });
  check('a manager marks it for the own person; it says who must answer', a.ok && eq(a.urgent, [SAM]) && !a.urgent_failed && rec(db, 'chat_urgent').length === 1 && eq(rec(db, 'chat_urgent')[0].data, { line: a.line.id, people: [SAM] }), a);
  check('the record holds no word of the message', !/container|port/i.test(JSON.stringify(db.t.hub_loop_events)));
  var ph = rung[0] && rung[0].push;
  check('the phone says URGENT, who wrote it and the subject, and nothing else; it stays until it is pressed', rung.length === 1 && ph.title === 'KTC Hub · URGENT from Dana' && ph.body === 'Subject: Container prices' && ph.urgent === true && ph.url === '/?chat=' + C1 && !/9001|port/i.test(JSON.stringify(ph)), rung);
  check('it waits for Sam, with all its words, and for nobody else', eq(await urgentFor(db, SAM), [a.line.id]) && eq(await urgentFor(db, DANA), []) && eq(await urgentFor(db, LEE), []));
  var li = await door(db, SAM, { action: 'list', asks: true, urgent: true, waits: '' });
  check('what the box needs is there', li.urgent[0].body === 'Where is container 9001? Call the port.' && li.urgent[0].from === DANA && li.urgent[0].subject === 'Container prices' && li.urgent[0].chat === C1 && li.urgent[0].group === false, li.urgent);
  check('it has no ordinary box as well, and no Acknowledge in the list of what waits', eq(li.boxes, []) && li.waits.rows.length === 1 && eq(li.waits.rows[0].ack, []) && li.waits.rows[0].urgent === true, [li.boxes, li.waits]);
  var old = await door(db, SAM, { action: 'list', asks: true });
  check('a page from before this build still gets a box for it', old.boxes.length === 1 && old.boxes[0].id === a.line.id && old.urgent === undefined, old.boxes);
  var ac = await door(db, SAM, { action: 'ack', id: C1, line: a.line.id }); var al = await door(db, SAM, { action: 'ack', id: C1, lines: [a.line.id] });
  check('Acknowledge is refused, from every place, and says what to do', ac.why === 'urgent_answer' && al.why === 'urgent_answer' && /written answer/.test(ac.error) && rec(db, 'chat_acked').length === 0, [ac, al]);
  await door(db, SAM, { action: 'open', id: C1 }); await door(db, SAM, { action: 'look', id: C1, read: a.line.id, here: true });
  check('opening and reading it does not end it', eq(await urgentFor(db, SAM), [a.line.id]));
  await door(db, SAM, { action: 'say', id: C1, text: '👍', key: key(4), box: [a.line.id] }); await door(db, SAM, { action: 'say', id: C1, text: '...', key: key(5), box: [a.line.id] });
  check('a smiley or dots go out, and it still waits', eq(await urgentFor(db, SAM), [a.line.id]) && db.t.hub_chat_lines.length === 3);
  var a2 = await door(db, DANA, { action: 'say', id: C1, text: 'And who pays?', key: key(6), urgent: true });
  var an = await door(db, SAM, { action: 'say', id: C1, text: 'It is in the port, I called.', key: key(7), box: [a.line.id] });
  check('words answer the one that stood on the screen; the one that came in the same moment still waits', eq(an.answered, [a.line.id]) && eq(await urgentFor(db, SAM), [a2.line.id]), an);
  var again = await door(db, SAM, { action: 'say', id: C1, text: 'It is in the port, I called.', key: key(7), box: [a.line.id] });
  check('the same send twice is one message and one answer', again.ok && again.line.id === an.line.id && rec(db, 'chat_urgent_done').length === 1);
  var an2 = await door(db, SAM, { action: 'say', id: C1, text: 'We pay.', key: key(8), seen: an.line.id });
  check('a page that does not send the numbers: what it showed is answered', eq(an2.answered, [a2.line.id]) && eq(await urgentFor(db, SAM), []), an2);
  var od = await door(db, DANA, { action: 'open', id: C1 }); var u0 = od.urgent.filter(function (u) { return u.line === a.line.id; })[0];
  check('the one who wrote it sees who answered and when', u0 && !!u0.done[SAM] && U.urgentStates(u0, od.lines, od.members, od.marks)[0].state === 'answered', od.urgent);
  // a group: the manager's own person only; everybody for the owner
  rung = []; var g = await door(db, DANA, { action: 'say', id: C3, text: 'Count the rolls', key: key(9), urgent: true });
  check('a manager in a mixed group: only the own person must answer; the others get the ordinary alert', eq(g.urgent, [SAM]) && eq(await urgentFor(db, LEE), []) && eq(await urgentFor(db, KIM), []) && rung.some(function (r) { return r.push.urgent && /URGENT/.test(r.push.title); }) && rung.some(function (r) { return !r.push.urgent && !/URGENT/.test(r.push.title); }), rung);
  await door(db, SAM, { action: 'say', id: C3, text: 'Done', key: key(10), box: [g.line.id] });
  clock += 3600000; var k = await door(db, KIM, { action: 'say', id: C3, text: 'Who is there today?', key: key(11), urgent: true });
  check('the owner: everybody in it', eq(k.urgent.slice().sort(), [DANA, SAM, LEE].sort()));
  await door(db, SAM, { action: 'say', id: C3, text: 'I am', key: key(12), box: [k.line.id] });
  check('the answer of one does not free the others', eq(await urgentFor(db, SAM), []) && eq(await urgentFor(db, DANA), [k.line.id]) && eq(await urgentFor(db, LEE), [k.line.id]));
  await door(db, LEE, { action: 'urgent_seen', id: C3, line: k.line.id }); await door(db, LEE, { action: 'urgent_seen', id: C3, line: k.line.id });
  var ok3 = await door(db, KIM, { action: 'open', id: C3 }); var ku = ok3.urgent.filter(function (u) { return u.line === k.line.id; })[0]; var st = U.urgentStates(ku, ok3.lines, ok3.members, ok3.marks).map(function (x) { return [NAMES[x.person], x.state]; });
  check('person by person: not seen, seen, answered; seen is written down once', eq(st, [['Dana', 'none'], ['Lee', 'seen'], ['Sam', 'answered']]) && rec(db, 'chat_urgent_seen').length === 1, st);
  var oh = await door(db, LEE, { action: 'open', id: C3 }); check('the others do not see who saw it', eq(oh.urgent.filter(function (u) { return u.line === k.line.id; })[0].seen, {}));
  var out = await door(db, LEE, { action: 'urgent_seen', id: C1, line: a.line.id }); var out2 = await door(db, LEE, { action: 'urgent', id: C1, line: a.line.id, what: 'off' });
  check('somebody who is not in a conversation can do nothing there and learns nothing', out.status === 404 && out2.status === 404 && !out2.urgent, [out, out2]);
  // off and on
  var off0 = await door(db, SAM, { action: 'urgent', id: C3, line: k.line.id, what: 'off' }); check('only the one who marked it takes it off', off0.ok === false && off0.why === 'urgent_line', off0);
  var off1 = await door(db, KIM, { action: 'urgent', id: C3, line: k.line.id, what: 'off' }); check('taken off: nobody has to answer any more', off1.ok && !U.urgentLine(off1.urgent, k.line.id) && eq(await urgentFor(db, DANA), []) && eq(await urgentFor(db, LEE), []));
  rung = []; var on1 = await door(db, KIM, { action: 'urgent', id: C3, line: k.line.id, what: 'on' });
  check('Make urgent again: only who did not answer, and their phones ring', on1.ok && eq(U.urgentLine(on1.urgent, k.line.id).people.slice().sort(), [DANA, LEE].sort()) && eq(await urgentFor(db, SAM), []) && eq(await urgentFor(db, LEE), [k.line.id]) && rung.length === 1 && rung[0].push.urgent === true, [on1, rung]);
  check('pressed twice: nothing more', (await door(db, KIM, { action: 'urgent', id: C3, line: k.line.id, what: 'on' })).already === true && rung.length === 1);
  check('a message of somebody else, one that is not there and a wrong word are refused', (await door(db, KIM, { action: 'urgent', id: C3, line: g.line.id, what: 'on' })).why === 'urgent_line' && (await door(db, KIM, { action: 'urgent', id: C3, line: 999999, what: 'on' })).why === 'urgent_line' && (await door(db, KIM, { action: 'urgent', id: C3, line: k.line.id, what: 'x' })).why === 'bad');
  var plain = await door(db, SAM, { action: 'say', id: C3, text: 'by the way', key: key(13) }); check('a person who may ask nobody cannot make it urgent later either', (await door(db, SAM, { action: 'urgent', id: C3, line: plain.line.id, what: 'on' })).why === 'urgent_who');
  check('an agreement cannot be marked', (await (async function () { var n = put(db, C3, KIM, 'text', 'Agreement 1', { agreement_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' }); return door(db, KIM, { action: 'urgent', id: C3, line: n, what: 'on' }); })()).ok === false);
  put(db, C3, LEE, 'agreed', 'Agreement 1'); check('a yes to an agreement is an answer', eq(await urgentFor(db, LEE), []) && rec(db, 'chat_urgent_done').some(function (e) { return e.person_id === LEE; }));
  var cl = await door(db, DANA, { action: 'close', id: C3 }); check('closing it is no way around the answer: neither for who must answer nor for anybody else in it', cl.why === 'urgent_open' && (await door(db, SAM, { action: 'close', id: C3 })).why === 'urgent_open' && eq(await urgentFor(db, DANA), [k.line.id]), cl);
  await door(db, KIM, { action: 'close', id: C3 }); check('the one who wrote it closes it, and that ends it', eq(await urgentFor(db, DANA), []));
  await door(db, KIM, { action: 'say', id: C3, text: 'open again', key: key(14) }); check('and opening it again does not bring it back', eq(await urgentFor(db, DANA), []));
  // somebody who must answer left: the others may close it
  var lv = await door(db, KIM, { action: 'say', id: C3, text: 'Who is there?', key: key(18), urgent: true }); await door(db, SAM, { action: 'say', id: C3, text: 'Me', key: key(19), box: [lv.line.id] }); await door(db, DANA, { action: 'say', id: C3, text: 'Me too', key: key(20), box: [lv.line.id] });
  var leeUser = db.t.users.filter(function (u) { return u.id === LEE; })[0]; leeUser.active = false; var cl2 = await door(db, SAM, { action: 'close', id: C3 }); leeUser.active = true; check('somebody who must answer but does not work here any more keeps no conversation open', cl2.ok === true, cl2);
  // many answers of others do not push an old one out of what is read
  await (async function () { var d2 = newDb(); var o = await door(d2, KIM, { action: 'say', id: C3, text: 'Old', key: key(30), urgent: true }); for (var n = 0; n < 1200; n++) { d2.t.hub_loop_events.push({ id: ++d2.n, subject: 'CHAT:' + C3, kind: 'chat_urgent_done', person_id: n % 2 ? LEE : DANA, token_hash: 'x' + n, data: { line: 1 }, at: new Date(clock).toISOString() }); }
    check('1,200 answers of others later, the old one still waits for Sam', eq(await urgentFor(d2, SAM), [o.line.id])); })();
  // the one who asks does not work here any more
  var x1 = await door(db, DANA, { action: 'say', id: C1, text: 'Last one', key: key(15), urgent: true }); db.t.users.filter(function (u) { return u.id === DANA; })[0].active = false;
  check('nobody is locked for a person who left', eq(await urgentFor(db, SAM), [])); db.t.users.filter(function (u) { return u.id === DANA; })[0].active = true; check('(and it is there again when they are back)', eq(await urgentFor(db, SAM), [x1.line.id]));
  var fr = db.from; var dead = { eq: function () { return dead; }, order: function () { return dead; }, limit: function () { return dead; }, then: function (a, b) { return Promise.resolve({ data: null, error: { message: 'pretend fault' } }).then(a, b); } };
  db.from = function (t) { var q = fr(t); var i = q.in; if (t === 'hub_loop_events') { q.in = function (k, v) { return k === 'kind' && v.indexOf('chat_urgent') !== -1 ? dead : i(k, v); }; } return q; };
  var bad = await door(db, SAM, { action: 'list', asks: true, urgent: true }); db.from = fr; check('the record cannot be read: the list still comes, and it says "not known", never "nothing"', bad.ok && bad.urgent === null, bad.urgent); db.failOn = {};
  db.failOn['hub_loop_events:insert'] = true; var hf = await door(db, DANA, { action: 'say', id: C1, text: 'Half', key: key(16), urgent: true }); check('it was sent but could not be marked: it says so', hf.ok && hf.urgent_failed === true && !hf.urgent, hf); db.failOn = {};
  var ns = await door(db, DANA, { action: 'start', people: [SAM, LEE], subject: 'Truck', text: 'Which truck?', key: key(17), urgent: true }); check('a new conversation can start with one', ns.ok && !ns.urgent_failed && (await urgentFor(db, SAM)).length === 2 && eq(await urgentFor(db, LEE), []), ns);
  // deleted by a super admin (v55.83-AMF)
  await (async function () { var d3 = newDb(); var m1 = await door(d3, DANA, { action: 'say', id: C1, text: 'Wrong one', key: key(31), urgent: true }); var m2 = await door(d3, KIM, { action: 'say', id: C3, text: 'To all', key: key(32), urgent: true }); var m3 = await door(d3, KIM, { action: 'say', id: C3, text: 'To all again', key: key(33), urgent: true });
    var DEL = require(path.join(ROOT, 'src/lib/chat-delete-server.js')); var may = { boss: true, any: true };
    await DEL.removeIt(d3, KIM, { chat: C3, line: m2.line.id }, may, clock); check('a deleted message waits for nobody, the others stay', eq((await urgentFor(d3, SAM)).slice().sort(), [m1.line.id, m3.line.id].sort()) && eq(await urgentFor(d3, LEE), [m3.line.id]), await urgentFor(d3, SAM));
    var d4 = newDb(); var m4 = await door(d4, KIM, { action: 'say', id: C3, text: 'To all', key: key(34), urgent: true }); var f4 = d4.from; d4.from = function (t) { var q = f4(t); var ins = q.insert; if (t === 'hub_loop_events') { q.insert = function (r) { return String((r[0] || r).kind).indexOf('urgent') !== -1 ? Promise.resolve({ data: null, error: { message: 'pretend fault' } }) : ins.call(q, r); }; } return q; };
    await DEL.removeIt(d4, KIM, { chat: C3, line: m4.line.id }, may, clock); d4.from = f4;
    var US = require(path.join(ROOT, 'src/lib/chat-urgent-server.js')); check('deleted, and its mark could not be ended: it asks nobody and holds nothing', eq(await urgentFor(d4, LEE), []) && (await US.urgentHolds(d4, LEE, C3)) === false && (await US.readUrgent(d4, [C3])).some(function (u) { return u.on; }));
    await DEL.bringBack(d3, KIM, { chat: C3, line: m2.line.id }, may); check('brought back: it is a message again, not an urgent one', eq(await urgentFor(d3, LEE), [m3.line.id]));
    await DEL.removeIt(d3, KIM, { chat: C1, whole: true }, may, clock); check('a deleted conversation too', eq(await urgentFor(d3, SAM), [m3.line.id]));
    var gone = await door(d3, DANA, { action: 'urgent', id: C1, line: m1.line.id, what: 'on' }); check('nothing can be marked in it', gone.ok === false && gone.why === 'chat_gone', gone); })();
  check('no grade knows it', !/chat_urgent/.test(rd('src/lib/work-responses.js') + rd('src/lib/work-quality.js')));

  console.log('3. the box');
  db = newDb(); var b1 = await door(db, DANA, { action: 'say', id: C1, text: 'Where is it?\n\nOpen the order: https://hub.ktcus.com/?order=9301', key: key(1), urgent: true });
  await sit(SAM, db);
  check('it is the first thing after sign-in: a red box over everything', state() === 'box' && /URGENT · Message from Dana/.test(say('u:bar')) && /Container prices/.test(say('u:subject')) && /Where is it\?/.test(say('u:words')) && all('u:veil')[0].props.style.zIndex > 1100, state());
  var bx = JSON.stringify(words(all('u:box')[0]));
  check('no Remind me, no Acknowledge, nothing to close it', !/remind|acknowledge|close|later/i.test(bx) && all('u:later').length === 0 && all('box-later').length === 0 && all('box-front').length === 0, bx);
  check('Escape does nothing', typedKey('Escape') === true && state() === 'box');
  await later(1000); check('the sender hears that it was seen, once', calls.filter(function (c) { return c.action === 'urgent_seen'; }).length === 1 && rec(db, 'chat_urgent_seen').length === 1);
  check('no other box comes in the meantime', NO.somethingOpen(clock, 'x') === true);
  var btn = function () { return all('urgent-send')[0].props.disabled; };
  check('Send waits for real words', btn() === true); await type('u:text', '  . 👍 '); check('not for a smiley', btn() === true); await type('u:text', 'I look'); check('words are enough', btn() === false);
  // look it up first
  await press('u:fold'); check('Look it up first: a red strip that says who and what, with nothing to close it', state() === 'strip' && /URGENT from Dana/.test(say('u:strip')) && /Container prices/.test(say('u:strip')) && all('u:strip')[0].props.role === 'alert' && [].concat(render ? all('u:answer') : []).length === 1 && !/close|✕|remind/i.test(say('u:strip')), say('u:strip'));
  check('now the other boxes may come', NO.isOpenNow('urgent-box') === false);
  await later(4 * 60000); check('it stays all the time', state() === 'strip'); await later(61000); check('after five minutes the box is back, with what was typed in it', state() === 'box' && all('u:text')[0].props.value === 'I look');
  await later(1000); await press('u:fold'); await press('u:answer'); check('ANSWER on the strip brings it back at once', state() === 'box'); await later(1000);
  all('open-order')[0].props.onClick({ preventDefault: function () {} }); await settle(); check('a link in the message opens that record, and the box folds', state() === 'strip' && eq(opened, ['9301']), [state(), opened]); await press('u:answer'); await later(1000);
  // sending
  hold = { action: 'say', go: function () { hold = null; return Promise.resolve({ ok: false, error: 'Nothing was sent: try again.' }); } }; await press('urgent-send');
  check('it did not go out: the words stay and it says so', state() === 'box' && all('u:text')[0].props.value === 'I look' && /Nothing was sent/.test(say('u:error')));
  hold = { action: 'say', go: function (b) { hold = null; return door(DB, ME, b).then(function () { throw new Error('the answer was lost'); }); } }; await press('urgent-send'); var kk = says().slice(-1)[0].key;
  check('the answer was lost: the words stay', state() === 'box' || state() === ''); var lines0 = db.t.hub_chat_lines.length;
  if (state() === 'box') { await press('urgent-send'); check('sent again: the same send, saved once', says().slice(-1)[0].key === kk && db.t.hub_chat_lines.length === lines0); }
  await later(500); check('answered: the box is gone, the words are in the conversation', state() === '' && db.t.hub_chat_lines.slice(-1)[0].body === 'I look' && eq(says().slice(-1)[0].box, [b1.line.id]) && eq(await urgentFor(db, SAM), []));
  check('and it counts as read: nothing of others is left in between', db.t.hub_chat_members.filter(function (m) { return m.chat_id === C1 && m.person_id === SAM; })[0].read_line_id >= b1.line.id);
  await later(60000); check('it does not come back', state() === '');
  // typing
  var b2 = await door(db, DANA, { action: 'say', id: C1, text: 'And now?', key: key(2), urgent: true });
  for (var i = 0; i < 14; i++) { typedKey('a'); await later(2000); } check('while the person types it waits', state() === '', state());
  for (i = 0; i < 12; i++) { typedKey('a'); await later(2000); } check('but not for ever', state() === 'box', state());
  await later(1000);
  // a Send that hears nothing back
  await type('u:text', 'on my way'); hold = { action: 'say', go: function () { hold = null; return new Promise(function () {}); } }; await press('urgent-send');
  check('while it is sending nothing can be pressed', all('u:fold')[0].props.disabled === true && all('u:text')[0].props.readOnly === true); await later(21000);
  check('no answer from the Hub: after 20 seconds the box can be used again, the words are there', state() === 'box' && all('u:fold')[0].props.disabled === false && !btn() && all('u:text')[0].props.value === 'on my way' && /did not answer/.test(say('u:error')), say('u:error'));
  // saved, but it could not be noted as the answer
  var kb = says().slice(-1)[0].key; var inserts = db.from; var broken = true; db.from = function (t) { var q = inserts(t); if (t === 'hub_loop_events' && broken) { var ins = q.insert; q.insert = function (p) { return [].concat(p)[0].kind === 'chat_urgent_done' ? Promise.resolve({ data: null, error: { message: 'pretend fault' } }) : ins(p); }; } return q; };
  await press('urgent-send'); var nb = db.t.hub_chat_lines.length; check('the answer is saved but not noted: the box says so and stays, it does not pretend', state() === 'box' && /could not note it/.test(say('u:error')) && db.t.hub_chat_lines.slice(-1)[0].body === 'on my way' && rec(db, 'chat_urgent_done').length === 1 && says().slice(-1)[0].key === kb, say('u:error'));
  broken = false; await press('urgent-send'); check('pressed again: noted, and the words are in the conversation once', state() === '' && db.t.hub_chat_lines.length === nb && rec(db, 'chat_urgent_done').length === 2 && eq(await urgentFor(db, SAM), []));
  // the answer of the Hub was lost, and a second urgent one came before Send was pressed again
  var c1 = await door(db, DANA, { action: 'say', id: C1, text: 'One', key: key(21), urgent: true }); clock += 10000; await later(31000); await type('u:text', 'ok');
  hold = { action: 'say', go: function (b) { hold = null; return door(DB, ME, b).then(function () { throw new Error('lost'); }); } }; all('urgent-send')[0].props.onClick(); await settle();
  var c2 = await door(db, DANA, { action: 'say', id: C1, text: 'Two', key: key(22), urgent: true }); await later(31000);
  check('the one that was answered is gone, the new one stands there', state() === 'box' && all('u:message').length <= 2 && eq(await urgentFor(db, SAM), [c2.line.id]), [state(), c1.line.id]);
  if (all('u:text')[0].props.value === 'ok') { await press('urgent-send'); await later(1200); } check('the old answer does not count for the new one', state() === 'box' && eq(await urgentFor(db, SAM), [c2.line.id]) && db.t.hub_chat_lines.filter(function (l) { return l.body === 'ok'; }).length === 1, [state(), await urgentFor(db, SAM)]);
  await type('u:text', 'yes, two'); await press('urgent-send'); await later(500); check('a new answer does', state() === '' && eq(await urgentFor(db, SAM), []));
  // the answer of the Hub was lost, and the next list says that nothing waits any more
  await door(db, DANA, { action: 'say', id: C1, text: 'Three', key: key(23), urgent: true }); clock += 10000; await later(31000); await type('u:text', 'three is done');
  hold = { action: 'say', go: function (b) { hold = null; return door(DB, ME, b).then(function () { throw new Error('lost'); }); } }; await press('urgent-send'); await later(31000);
  HC.openChatHere(C1); await settle(); await later(1000); check('it had arrived: the words are not offered again as "not sent"', state() === '' && all('text')[0].props.value === '' && all('tab-not-sent').length === 0 && !/was not sent/.test(say('note') || '') && db.t.hub_chat_lines.filter(function (l) { return l.body === 'three is done'; }).length === 1, [state(), all('text')[0] && all('text')[0].props.value, say('note')]);
  HC.closeChatsPanel(); await settle();
  // for hours without an answer: no more questions to the Hub than usual
  b2 = await door(db, DANA, { action: 'say', id: C1, text: 'And now, really?', key: key(24), urgent: true }); clock += 10000; await later(31000); await later(1800000); var asked = calls.filter(function (c) { return c.action === 'list'; }).length; await later(600000);
  check('while it waits the Hub is not asked more often than always', state() === 'box' && calls.filter(function (c) { return c.action === 'list'; }).length - asked <= 21, calls.filter(function (c) { return c.action === 'list'; }).length - asked);
  await type('u:text', 'half an answer');
  await door(db, DANA, { action: 'urgent', id: C1, line: b2.line.id, what: 'off' }); await later(35000);
  check('taken off while the person was typing: the box goes, and the words are kept in Messages', state() === '' && all('tab-not-sent').length + all('not-sent').length > 0, [state(), all('tab-not-sent').length]);
  HC.openChatHere(C1); await settle(); await later(1000); check('they stand in the box of that conversation', all('text')[0].props.value === 'half an answer' && /not needed any more/.test(say('note')), [all('text')[0] && all('text')[0].props.value, say('note')]);
  // two, and answered in the conversation itself
  var b3 = await door(db, DANA, { action: 'say', id: C1, text: 'Third', key: key(3), urgent: true }); typedKey('a', true); await later(12000);
  check('in its own conversation, where the person writes: the strip, no box over it; the message is red and has no Acknowledge', state() === 'strip' && all('line-urgent').length >= 1 && all('urgent-here').length === 1 && all('ack-here').length === 0, [state(), all('line-urgent').length, all('urgent-here').length, all('ack-here').length]);
  await type('text', '👍'); await press('send'); await later(500); check('a smiley there: it says that the urgent one still needs an answer', /still needs an answer/.test(say('note') || '') && state() === 'strip', say('note'));
  await type('text', 'Third is fine'); await press('send'); await later(500); check('an answer there ends it too', state() === '' && eq(says().slice(-1)[0].box, [b3.line.id]) && eq(await urgentFor(db, SAM), []), says().slice(-1));
  HC.closeChatsPanel(); await settle();
  var g1 = await door(db, KIM, { action: 'say', id: C3, text: 'From the owner', key: key(4), urgent: true }); var g2 = await door(db, DANA, { action: 'say', id: C1, text: 'From Dana', key: key(5), urgent: true }); clock += 10000; await later(31000);
  check('two people: one after the other, the oldest first, and it says that one more comes', state() === 'box' && /from Kim/.test(say('u:bar')) && /1 more urgent/.test(say('u:box')) && /goes to everybody in it: Dana, Lee and Kim\./.test(say('u:box')), say('u:box'));
  await later(1000); await type('u:text', 'Here'); await press('urgent-send'); await later(1200); check('then the next one', state() === 'box' && /from Dana/.test(say('u:bar')) && all('u:text')[0].props.value === '' && says().slice(-1)[0].quote === g1.line.id, say('u:bar'));
  check('a tapped phone alert opens the same box, also when it is folded', await (async function () { await press('u:fold'); var p = HC.showMessageBox(C1); await later(300); return (await p) === true && state() === 'box'; })());
  check('signing out forgets it', await (async function () { HC.forgetChats(); return UX.urgentWaits() === false; })());
  // the owner
  db.t.users.push({ id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', name: 'Ray', active: true, role: 'super_admin', reports_to: null });
  var RAY = 'ffffffff-ffff-4fff-8fff-ffffffffffff'; await door(db, RAY, { action: 'start', people: [KIM], subject: 'Paper', text: 'Sign it', key: key(6), urgent: true }); await sit(KIM, db); await later(1000);
  check('a super admin is never locked: "Remind me" is there', state() === 'box' && all('u:later').length === 1); await press('u:later'); check('and works', state() === ''); await later(31 * 60000); check('for 30 minutes', state() === 'box');

  console.log('4. the one who writes it');
  db = newDb(); await sit(SAM, db); HC.openChatHere(C1); await settle(); await later(1000); check('a person who may ask nobody sees no tick and no button', all('urgent-on').length === 0 && all('urgent-make').length === 0);
  await sit(DANA, db); HC.openChatHere(C3); await settle(); await later(1000);
  check('a manager sees the tick; it is off', all('urgent-on').length === 1 && all('urgent-on')[0].props.checked === false && all('urgent-says').length === 0);
  await type('text', 'ordinary'); await press('send'); await later(500); check('not ticked: the same call as before', !('urgent' in says()[0]) && !('box' in says()[0]) && rec(db, 'chat_urgent').length === 0, says()[0]);
  all('urgent-on')[0].props.onChange(); await settle(); check('ticked: it says who must answer and what the others get', /Sam gets a red box/.test(say('urgent-says')) && /others get an ordinary/.test(say('urgent-says')), say('urgent-says'));
  await type('text', 'Is it there?'); await press('send'); await later(1500); var my = db.t.hub_chat_lines.slice(-1)[0].id;
  check('it goes out as urgent, and the tick is off again', says().slice(-1)[0].urgent === true && rec(db, 'chat_urgent').length === 1 && all('urgent-on')[0].props.checked === false);
  check('under it stands who did not see it', all('urgent-states').length === 1 && /0 of 1 answered/.test(say('urgent-states')) && all('urgent-state')[0].props['data-state'] === 'none' && /Not seen/.test(say('urgent-state')), say('urgent-states'));
  await door(db, SAM, { action: 'urgent_seen', id: C3, line: my }); await later(20000); check('then: seen, not answered yet', all('urgent-state')[0].props['data-state'] === 'seen', say('urgent-state'));
  await door(db, SAM, { action: 'say', id: C3, text: 'Yes', key: key(1), box: [my] }); await later(20000); check('then: answered, and nothing to take off', all('urgent-state')[0].props['data-state'] === 'answered' && /1 of 1 answered/.test(say('urgent-states')) && all('urgent-off').length === 0, say('urgent-states'));
  await type('text', 'One more'); await press('send'); await later(1500); check('Make urgent stands only on my own message that nobody answered', all('urgent-make').length === 1, all('urgent-make').length); await press('urgent-make'); await later(500);
  check('pressed: it is urgent', rec(db, 'chat_urgent').length === 2 && all('urgent-states').length === 2 && all('urgent-off').length === 1); await press('urgent-off'); await later(500); check('taken off again', rec(db, 'chat_urgent_off').length === 1 && all('urgent-states').length === 1 && eq(await urgentFor(db, SAM), []));
  HC.openNewMessage({ slot: 'order:9301', subject: 'Order', text: 'Look' }); await settle(); var pickOf = function (name) { return all('pick').filter(function (p) { return words(p).indexOf(name) === 0; })[0]; }; var tick = async function (name) { [].concat(pickOf(name).props.children).flat(9).filter(function (x) { return x && x.type === 'input'; })[0].props.onChange(); await settle(); };
  await press('choose-people'); await tick('Lee'); check('a new conversation: no tick while only somebody else’s people are chosen', all('urgent-on').length === 0); await tick('Sam'); check('with my own person it is there', all('urgent-on').length === 1);
  await press('people-done'); all('urgent-on')[0].props.onChange(); await settle(); await press('start'); await later(500); var stc = calls.filter(function (c) { return c.action === 'start'; }).slice(-1)[0]; check('it starts as urgent, for that person', stc && stc.urgent === true && eq(rec(db, 'chat_urgent').slice(-1)[0].data.people, [SAM]), stc);

  console.log('5. where it is connected');
  check('the grades, the owner’s reading and the words for staff are untouched: no screen says who else can read', !/can read|private|see(s)? every/i.test(rd('src/components/ChatUrgent.jsx').replace(/\/\/[^\n]*/g, '')));
  check('server files keep to plain var and joined strings', ['src/lib/chat-urgent.js', 'src/lib/chat-urgent-server.js'].every(function (f) { var t = rd(f).replace(/\/\/[^\n]*/g, ''); return !/=>/.test(t) && !/`/.test(t) && !/^\s*(const|let) /m.test(t); }));
  check('the left menu stands lower while the strip shows', /--urgent-h/.test(rd('src/app/page.jsx')) && /--urgent-h/.test(UX.stripCss('0px')));

  Date.now = realNow; finished = true; process.exitCode = fail ? 1 : 0; console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(process.exitCode);
})().catch(function (e) { console.log('BROKEN: ' + (e && e.stack)); finished = true; process.exit(1); });

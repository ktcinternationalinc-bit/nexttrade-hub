// A box for every message, and what each person did with it — v55.83-AJF.
// Max 24 Dec 2026: "if there's multiple messages ... you have multiple boxes cascading against each other. They have to respond to each
// one"; "if they acknowledge it, you send me that they acknowledge it. They didn't open it yet"; "the first 50 characters"; "this should
// not affect the pop-up reminders that come up for the different tasks".
// PROVES (the REAL rules, the REAL server code with a pretend database, the REAL screens; no network, no live data; invented people):
//   1. the rules: the first words, what a person did, the words for it, which boxes show;
//   2. the server: a box per message, Acknowledge is written down once and never counts as opened, opened has its time, only my own;
//   3. the other alerts: every other pop-up is exactly as it was, with the same people, wherever it is decided;
//   4. the screen, running: the stack, Acknowledge, Open and reply, later, typing, a double press, a failed save, another person;
//   5. the drawing: names, words and Arabic; 6. What's New and the runner list.
//   node __tests__/test-message-boxes.js
var fs = require('fs'); var path = require('path'); var Module = require('module');
require('sucrase/register');
var ROOT = process.env.HUB_ROOT || path.join(__dirname, '..');
var pass = 0, fail = 0, finished = false;
process.exitCode = 1;
process.on('exit', function () { if (!finished) { console.log('TEST STOPPED BEFORE ITS END'); } });
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

var CH = require(path.join(ROOT, 'src/lib/chats.js'));
var CS = require(path.join(ROOT, 'src/lib/chats-server.js'));
var PA = require(path.join(ROOT, 'src/lib/phone-alerts.js'));
var AR = require(path.join(ROOT, 'src/lib/alert-rules.js'));
var DANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; var SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; var LEE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'; var KIM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
var C1 = '11111111-1111-4111-8111-111111111111'; var C2 = '22222222-2222-4222-8222-222222222222';
var T0 = Date.parse('2026-12-24T15:00:00Z');
function iso(ms) { return new Date(ms).toISOString(); }
var NAMES = {}; NAMES[DANA] = 'Dana'; NAMES[SAM] = 'Sam'; NAMES[LEE] = 'Lee'; NAMES[KIM] = 'Kim';
function nameOf(id) { return NAMES[id] || ''; }
function fmt(v) { return new Date(v).toISOString().substring(11, 16); }

// a small pretend database: the calls the conversation code makes, a mark refused the second time, a written line never changed
function makeDb() {
  var db = { t: { hub_chats: [], hub_chat_members: [], hub_chat_lines: [], hub_loop_events: [], hub_push_subscriptions: [], users: [], announcements: [] }, calls: [], fail: {}, n: 100, now: T0 };
  var val = function (v) { return typeof v === 'number' ? v : /^\d+$/.test(String(v)) ? Number(v) : String(v); };
  db.from = function (table) {
    var q = { op: 'select', f: [], lim: 1e6, ord: null };
    var run = function () {
      db.calls.push(table + ':' + q.op); db.now += 5;
      if (db.fail[table + ':' + q.op]) { return { data: null, error: { message: 'pretend fault' } }; }
      var rows = db.t[table]; var hit = rows.filter(function (r) { return q.f.every(function (f) { return f(r); }); });
      if (q.op === 'insert') {
        var list = Array.isArray(q.p) ? q.p : [q.p];
        for (var i = 0; i < list.length; i++) {
          var p = Object.assign({ id: ++db.n, at: iso(db.now) }, list[i]);
          if (table === 'hub_loop_events') {
            if (!/^[a-z_]{2,30}$/.test(p.kind) || !/^[A-Z]{2,6}:.{1,80}$/.test(p.subject) || (p.token_hash && !/^[0-9a-f]{64}$/.test(p.token_hash))) { return { data: null, error: { code: '23514', message: 'check' } }; }
            if (p.token_hash && rows.some(function (x) { return x.token_hash === p.token_hash && x.kind === p.kind; })) { return { data: null, error: { code: '23505', message: 'duplicate key' } }; }
          }
          rows.push(p);
        }
        return { data: null, error: null };
      }
      if (q.op === 'update') { if (table === 'hub_chat_lines' || table === 'hub_loop_events') { throw new Error(table + ' is add-only'); } hit.forEach(function (r) { Object.assign(r, q.p); }); return { data: null, error: null }; }
      if (q.op !== 'select') { throw new Error('not expected: ' + table + ' ' + q.op); }
      if (q.ord) { hit = hit.slice().sort(function (a, b) { var x = val(a[q.ord[0]]), y = val(b[q.ord[0]]); return (x < y ? -1 : x > y ? 1 : 0) * (q.ord[1] ? 1 : -1); }); }
      return { data: hit.slice(0, q.lim).map(function (r) { return Object.assign({}, r); }), error: null };
    };
    var api = {
      select: function () { return api; }, insert: function (p) { q.op = 'insert'; q.p = p; return api; }, update: function (p) { q.op = 'update'; q.p = p; return api; },
      upsert: function (p) { q.op = 'upsert'; q.p = p; return api; }, delete: function () { q.op = 'delete'; return api; },
      eq: function (c, v) { q.f.push(function (r) { return String(r[c]) === String(v); }); return api; }, neq: function (c, v) { q.f.push(function (r) { return String(r[c]) !== String(v); }); return api; },
      in: function (c, v) { q.f.push(function (r) { return v.map(String).indexOf(String(r[c])) !== -1; }); return api; },
      gt: function (c, v) { q.f.push(function (r) { return val(r[c]) > val(v); }); return api; }, lt: function (c, v) { q.f.push(function (r) { return val(r[c]) < val(v); }); return api; },
      gte: function (c, v) { q.f.push(function (r) { return val(r[c]) >= val(v); }); return api; }, lte: function (c, v) { q.f.push(function (r) { return val(r[c]) <= val(v); }); return api; },
      is: function (c) { q.f.push(function (r) { return r[c] === null || r[c] === undefined; }); return api; }, not: function (c) { q.f.push(function (r) { return r[c] !== null && r[c] !== undefined; }); return api; },
      contains: function (c, v) { q.f.push(function (r) { return Array.isArray(r[c]) && v.every(function (x) { return r[c].indexOf(x) !== -1; }); }); return api; },
      or: function (s) { var all = String(s).split(/,(?=and\()/).map(function (g) { return g.match(/^and\(([a-z_]+)\.eq\.([0-9a-f-]{36}),([a-z_]+)\.gt\.([0-9]+)\)$/); }); q.f.push(function (r) { return all.some(function (m) { return String(r[m[1]]) === m[2] && val(r[m[3]]) > Number(m[4]); }); }); return api; },
      order: function (c, x) { q.ord = [c, !(x && x.ascending === false)]; return api; }, limit: function (n) { q.lim = n; return api; },
      then: function (ok, no) { return Promise.resolve().then(run).then(ok, no); },
    };
    return api;
  };
  db.chat = function (id, people) { db.t.hub_chats.push({ id: id, people: people, people_key: 'k' + id, started_by: people[0], started_at: iso(T0 - 9e6), about_message: null, closed_at: null, closed_by: null, last_line_id: 0, last_line_at: iso(T0 - 9e6) });
    people.forEach(function (p) { db.t.hub_chat_members.push({ chat_id: id, person_id: p, added_at: iso(T0 - 9e6), read_line_id: 0, read_at: null, seen_at: null, rang_line_id: 0, rang_ok: false, rang_at: null }); }); };
  db.say = function (id, who, body, kind) { var l = { id: ++db.n, chat_id: id, person_id: who, kind: kind || 'text', body: body, at: iso(db.now += 60000), send_key: null }; db.t.hub_chat_lines.push(l);
    var c = db.t.hub_chats.filter(function (x) { return x.id === id; })[0]; c.last_line_id = l.id; c.last_line_at = l.at; db.member(id, who).read_line_id = l.id; return l.id; };
  db.member = function (id, who) { return db.t.hub_chat_members.filter(function (m) { return m.chat_id === id && m.person_id === who; })[0]; };
  db.marks = function (kind) { return db.t.hub_loop_events.filter(function (e) { return e.kind === kind; }); };
  return db;
}

(async function () {
  console.log('\n1. The rules');
  check('a short message shows whole', same(CH.lineStart('  Call me  '), { text: 'Call me', cut: false }));
  var fifty = new Array(51).join('x');
  check('exactly 50 letters are shown whole, 51 are not', same(CH.lineStart(fifty), { text: fifty, cut: false }) && same(CH.lineStart(fifty + 'y'), { text: fifty + '…', cut: true }));
  var st = CH.lineStart('Please send me your open orders before noon today, I need them for the bank');
  check('a longer one is cut at a word, about 50 letters, with three dots', st.cut && st.text === 'Please send me your open orders before noon today…' && Array.from(st.text).length <= 51, st);
  check('new lines become one line; Arabic and faces are counted as letters and never cut in half', CH.lineStart('one\n\n two').text === 'one two' && Array.from(CH.lineStart(new Array(61).join('😀')).text).length === 51 && CH.lineStart('ابعتلي الأوردرات المفتوحة قبل الضهر علشان محتاجها للبنك النهارده ضروري').text.indexOf('ابعتلي') === 0);
  check('nothing, or not text, is nothing', CH.lineStart(null).text === '' && CH.lineStart('').cut === false);

  var ev = function (kind, who, d, at) { return { subject: 'CHAT:' + C1, kind: kind, person_id: who, data: d, at: iso(at) }; };
  var marks = CH.chatMarks([ev('chat_acked', SAM, { line: 5 }, T0), ev('chat_opened', LEE, { line: 9, from: 4 }, T0 + 60000), ev('rang', SAM, { line: 5 }, T0), ev('chat_acked', SAM, {}, T0), null]);
  check('only the two marks of a message count, everything else in the record is left out', marks.length === 2 && marks[0].kind === 'acked' && marks[1].from === 4);
  var mem = function (id, x) { return Object.assign({ person_id: id, read_line_id: 0, read_at: null, rang_line_id: 0, rang_ok: false, rang_at: null }, x || {}); };
  var L5 = { id: 5, kind: 'text', person_id: DANA, at: iso(T0) };
  check('acknowledged and not opened is "acknowledged"', same(CH.personFate(L5, mem(SAM), marks, []), { person_id: SAM, state: 'acked', at: iso(T0), why: '' }));
  check('an acknowledgement counts for THAT message only', CH.personFate({ id: 6 }, mem(SAM), marks, []).state === 'none');
  check('opened, with the time it was opened', same(CH.personFate(L5, mem(LEE, { read_line_id: 9, read_at: iso(T0 + 60000) }), marks, []), { person_id: LEE, state: 'opened', at: iso(T0 + 60000), why: '', acked: false })); // acked: v55.83-AKM, opened AND acknowledged
  check('acknowledged first and opened later is "opened"', CH.personFate(L5, mem(SAM, { read_line_id: 7 }), marks, []).state === 'opened');
  check('opened before this build: still opened, the time only when it is certain', CH.personFate(L5, mem(KIM, { read_line_id: 9, read_at: iso(T0) }), marks, []).at === null && CH.personFate(L5, mem(KIM, { read_line_id: 5, read_at: iso(T0) }), marks, []).at === iso(T0));
  var rep = [L5, { id: 7, kind: 'text', person_id: SAM, at: iso(T0 + 1000) }, { id: 8, kind: 'text', person_id: SAM, at: iso(T0 + 2000) }, { id: 9, kind: 'closed', person_id: LEE, at: iso(T0) }];
  check('replied wins, with the time of the first reply; closing is no reply', same(CH.personFate(L5, mem(SAM, { read_line_id: 8 }), marks, rep), { person_id: SAM, state: 'replied', at: iso(T0 + 1000), why: '' }) && CH.personFate(L5, mem(LEE), [], rep).state === 'none');
  check('what they wrote BEFORE my message is no reply to it', CH.personFate({ id: 9 }, mem(SAM), [], rep).state === 'none');
  check('no answer says why when it is known', CH.personFate(L5, mem(SAM, { rang_line_id: 5, rang_ok: true, rang_at: iso(T0) }), [], []).why === 'rang' && CH.personFate(L5, mem(SAM, { rang_line_id: 5 }), [], []).why === 'no_phone' && CH.personFate(L5, mem(SAM), [], []).why === '');
  check('the words: No answer, Acknowledged · not opened yet, Opened · no reply yet, Replied', CH.FATE_WORDS.none.label === 'No answer' && CH.fateNote({ state: 'none', why: '' }) === 'Not acknowledged, not opened' && CH.fateNote({ state: 'acked', at: iso(T0) }, fmt) === '15:00 · not opened yet' && CH.fateNote({ state: 'opened', at: iso(T0) }, fmt) === '15:00 · no reply yet' && CH.fateNote({ state: 'opened', at: null }, fmt) === 'no reply yet' && CH.fateNote({ state: 'replied', at: iso(T0) }, fmt) === '15:00');
  var three = CH.lineFates(L5, [mem(DANA), mem(SAM, { read_line_id: 8 }), mem(LEE, { read_line_id: 9 }), mem(KIM)], marks, rep, DANA);
  check('everybody else by name, never me, the ones who did the least on top', same(three.map(function (f) { return f.person_id + f.state; }), [KIM + 'none', LEE + 'opened', SAM + 'replied']));
  var rw = function (l) { return CH.rowFateWords(CH.rowFate(l)); }; var F = function (s) { return { state: s }; };
  check('the list: one person says what they did', rw([F('none')]).label === 'No answer' && rw([F('acked')]).label === 'Acknowledged' && rw([F('opened')]).label === 'Opened' && rw([F('replied')]).tone === 'green');
  check('the list: a group says how many', rw([F('none'), F('replied'), F('opened'), F('none')]).label === '1 of 4 replied' && rw([F('none'), F('opened'), F('acked')]).label === '1 of 3 opened' && rw([F('none'), F('acked')]).label === '1 of 2 acknowledged' && rw([F('none'), F('none')]).label === 'No answer' && rw([F('replied'), F('replied')]).tone === 'green' && rw([F('replied'), F('none')]).tone === 'amber');
  check('no message of mine: nothing is said', CH.rowFate([]) === null && CH.rowFateWords(null) === null);

  var B = function (id, chat, at) { return { id: id, chat: chat, at: iso(at || T0) }; };
  var bs = [B(5, C1), B(7, C2), B(6, C1)];
  var ids = function (l) { return l.map(function (b) { return b.id; }); };
  check('a box per message, the newest first', same(ids(CH.boxesToShow(bs, { nowMs: T0 })), [7, 6, 5]));
  check('not the answered, the put off, the held, nor the conversation on the screen', same(ids(CH.boxesToShow(bs, { nowMs: T0, done: { 7: true }, later: { 6: T0 + 1 } })), [5]) && same(ids(CH.boxesToShow(bs, { nowMs: T0, showing: C1 })), [7]) && same(ids(CH.boxesToShow(bs, { nowMs: T0, held: (function () { var h = {}; h[C2] = T0 + 1; return h; }()) })), [6, 5]));
  check('they come back when their time is up', same(ids(CH.boxesToShow(bs, { nowMs: T0 + 2, later: { 6: T0 + 1 } })), [7, 6, 5]) && CH.nextBoxAt(bs, { nowMs: T0, later: { 6: T0 + 9, 5: T0 + 4 } }) === T0 + 4 && CH.nextBoxAt(bs, { nowMs: T0, later: { 6: T0 + 9 }, done: { 6: true } }) === 0);
  check('after a phone alert opened a record the earlier messages wait 30 minutes, a new one does not (by number: a wrong clock on a device changes nothing)', same(ids(CH.boxesToShow([B(5, C1, T0 + 9e6), B(9, C1, T0 - 9e6)], { nowMs: T0 + 10, off: { upTo: 5, until: T0 + 1000 } })), [9]) && CH.nextBoxAt([B(5, C1)], { nowMs: T0 + 10, off: { upTo: 5, until: T0 + 1000 } }) === T0 + 1000 && CH.boxesToShow(bs, { nowMs: T0, off: { upTo: null, until: T0 + 1 } }).length === 0);

  var H = 3600000;
  check('back and forth = it came within two hours after I acknowledged, opened or wrote there', CH.inTalk(iso(T0 + 60000), [iso(T0)], T0 + 120000) && CH.CHAT_TALK_MS === 2 * H);
  check('a message from BEFORE that keeps its box, also when another one was acknowledged after it', !CH.inTalk(iso(T0 - 1000), [iso(T0)], T0 + 1000) && CH.inTalk(iso(T0 + 60000), [iso(T0), iso(T0 + 120000)], T0 + 180000));
  check('two hours without anything from me: the box comes back, so a message that only blinked is not lost', !CH.inTalk(iso(T0 + 60000), [iso(T0)], T0 + 2 * H) && CH.inTalk(iso(T0 + 60000), [iso(T0)], T0 + 2 * H - 1));
  check('the next day, or nothing done there yet: a box', !CH.inTalk(iso(T0 + 20 * H), [iso(T0)], T0 + 20 * H + 1) && !CH.inTalk(iso(T0), [], T0) && !CH.inTalk(iso(T0), [null], T0) && !CH.inTalk(null, [iso(T0)], T0));
  var nw = function (id, top) { return { id: id, news: top ? { n: 1, top: top } : null }; };
  check('the newest message nobody could miss: not in the conversation on the screen, not put off', CH.newsTop([nw(C1, 5), nw(C2, 9)], { nowMs: T0 }) === 9 && CH.newsTop([nw(C1, 5), nw(C2, 9)], { nowMs: T0, showing: C2 }) === 5 && CH.newsTop([nw(C1, 5)], { nowMs: T0, off: { upTo: 5, until: T0 + 1 } }) === 0 && CH.newsTop([nw(C1, 5)], { nowMs: T0 + 1, off: { upTo: 5, until: T0 + 1 } }) === 5 && CH.newsTop([nw(C1)], {}) === 0 && CH.newsTop(null) === 0);

  console.log('\n2. The server');
  var db = makeDb(); db.chat(C1, [DANA, SAM]); db.chat(C2, [SAM, LEE, KIM]);
  var a1 = db.say(C1, DANA, 'Please send me your open orders before noon today, I need them for the bank'); var a2 = db.say(C1, DANA, 'And the weights'); var g1 = db.say(C2, LEE, 'Did the truck leave?');
  var m = await CS.myChats(db, SAM);
  check('three messages wait: three boxes, newest first, each with who, when and the first words', m.ok && m.waiting === 3 && same(ids(m.boxes), [g1, a2, a1]) && m.boxes[0].group === true && m.boxes[1].group === false && m.boxes[2].from === DANA && m.boxes[2].start === 'Please send me your open orders before noon today…' && !!m.boxes[2].at, m.boxes);
  check('the rest of a long message is not sent along with its box', JSON.stringify(m.boxes).indexOf('for the bank') < 0);
  check('the writer gets no box for their own message', (await CS.myChats(db, DANA)).boxes.length === 0 && same(ids((await CS.myChats(db, KIM)).boxes), [g1]));
  var k = await CS.ackLine(db, SAM, C1, a1);
  check('Acknowledge is written down: who, which message, when', k.ok && k.already === false && db.marks('chat_acked').length === 1 && db.marks('chat_acked')[0].person_id === SAM && db.marks('chat_acked')[0].data.line === a1 && db.marks('chat_acked')[0].subject === 'CHAT:' + C1);
  check('pressed twice, or in two windows: written once, and both are told it is saved', same(await CS.ackLine(db, SAM, C1, a1), { ok: true, already: true }) && db.marks('chat_acked').length === 1);
  m = await CS.myChats(db, SAM);
  check('that box is gone, the other two stay, and the message is STILL new in Messages', same(ids(m.boxes), [g1, a2]) && m.waiting === 2 && m.list.filter(function (r) { return r.id === C1; })[0].fresh === 2 && db.member(C1, SAM).read_line_id === 0);
  check('nobody can acknowledge for another conversation, their own message, a note, or a message of another conversation', (await CS.ackLine(db, LEE, C1, a1)).why === 'not_yours' && (await CS.ackLine(db, DANA, C1, a1)).why === 'not_yours' && (await CS.ackLine(db, SAM, C1, g1)).why === 'not_yours' && (await CS.ackLine(db, SAM, C1, 'x')).why === 'not_yours' && db.marks('chat_acked').length === 1);
  db.fail['hub_loop_events:insert'] = true;
  check('it could not be saved: it says so, nothing is pretended', same(await CS.ackLine(db, SAM, C1, a2), { ok: false, why: 'not_saved' })); db.fail = {};
  db.fail['hub_loop_events:select'] = true; m = await CS.myChats(db, SAM);
  // v55.83-AMF: the same record also says what was deleted: when it cannot be read there is no list either, never a deleted message by mistake
  check('the marks cannot be read: no list and no boxes, the screen keeps what it has (no guess)', m.ok === false && m.ready === true && !m.list.length && !m.boxes); db.fail = {};
  var d = await CS.myChats(db, DANA, true);
  check('Dana sees in her list: No answer to the newest one (Sam acknowledged only the first)', same(d.list[0].fate, { state: 'none', n: 1, of: 1 }), d.list[0]);
  await CS.ackLine(db, SAM, C1, a2);
  check('he acknowledges that one too: her list says Acknowledged', CH.rowFateWords((await CS.myChats(db, DANA, true)).list[0].fate).label === 'Acknowledged');
  var o = await CS.openChat(db, DANA, C1);
  check('inside: Sam acknowledged both, opened none', o.marks.length === 2 && CH.personFate({ id: a1 }, o.members.filter(function (x) { return x.person_id === SAM; })[0], o.marks, o.lines).state === 'acked');
  await CS.lookChat(db, SAM, C1, a2, true, db.now + 60000, a2);
  o = await CS.lookChat(db, DANA, C1, 0, true, db.now + 60000, a2);
  var sam = o.members.filter(function (x) { return x.person_id === SAM; })[0];
  check('he opens it: both change to Opened by themselves, with the time', db.marks('chat_opened').length === 1 && same(db.marks('chat_opened')[0].data, { line: a2, from: 0 }) && CH.personFate({ id: a1 }, sam, o.marks, []).state === 'opened' && !!CH.personFate({ id: a1 }, sam, o.marks, []).at && !!CH.personFate({ id: a2 }, sam, o.marks, []).at);
  check('opening closes every box of that conversation, and only that one', same(ids((await CS.myChats(db, SAM)).boxes), [g1]));
  await CS.lookChat(db, SAM, C1, a2, true, db.now + 60000, a2);
  check('looking again writes nothing new', db.marks('chat_opened').length === 1);
  db.say(C1, SAM, 'On its way');
  check('he writes back: Replied', CH.rowFateWords((await CS.myChats(db, DANA, true)).list.filter(function (r) { return r.id === C1; })[0].fate).label === 'Replied');
  check('the list asks for these only when the Messages panel is open', (await CS.myChats(db, DANA)).list.every(function (r) { return r.fate === undefined; }));
  db.member(C2, KIM).read_line_id = 0; await CS.leaveChat(db, KIM, C2, g1, {}, db.now);
  check('left before the next look: opened is written down there too', db.marks('chat_opened').some(function (e) { return e.person_id === KIM && e.data.line === g1; }));
  db.fail['hub_loop_events:insert'] = true; await CS.lookChat(db, SAM, C2, g1, true, db.now + 60000, g1); db.fail = {};
  check('the note of the time cannot be saved: the message is read all the same', db.member(C2, SAM).read_line_id === g1 && (await CS.myChats(db, SAM)).boxes.length === 0);
  var talk = makeDb(); talk.chat(C1, [DANA, SAM]); var see = async function () { return await CS.myChats(talk, SAM, false, talk.now); };
  var t1 = talk.say(C1, DANA, 'first'); var t2 = talk.say(C1, DANA, 'second'); await CS.ackLine(talk, SAM, C1, t1); var t3 = talk.say(C1, DANA, 'third');
  m = await see(); check('Sam acknowledged the first: the second (written before that) keeps its box, the third blinks and has none', same(ids(m.boxes), [t2]) && m.waiting === 1 && same(m.list[0].news, { n: 2, top: t3 }) && m.list[0].fresh === 3, m);
  await CS.ackLine(talk, SAM, C1, t2); m = await see(); check('he acknowledges the second: no box, the third still blinks', m.boxes.length === 0 && same(m.list[0].news, { n: 1, top: t3 }));
  talk.now += 2 * H; m = await see(); check('two hours later he has done nothing: the third has its box', same(ids(m.boxes), [t3]));
  await CS.ackLine(talk, SAM, C1, t3); m = await see(); check('all acknowledged: still new, nothing blinks', m.boxes.length === 0 && m.list[0].news === null && m.list[0].fresh === 3);
  await CS.lookChat(talk, SAM, C1, t3, true, talk.now, t3); talk.now += 5000; var t4 = talk.say(C1, DANA, 'fourth'); m = await see(); check('he read it and Dana writes again: it blinks, no box', m.boxes.length === 0 && same(m.list[0].news, { n: 1, top: t4 }));
  talk.now += 30 * H; var t5 = talk.say(C1, DANA, 'the next day'); m = await see(); check('the next day in the same conversation: boxes again', same(ids(m.boxes), [t5, t4]));
  talk.member(C1, SAM).read_line_id = t5; talk.member(C1, SAM).read_at = iso(talk.now); var t6 = talk.say(C1, DANA, 'and now'); m = await see(); check('he read or wrote there a minute ago (nothing else noted): no box, it blinks', m.boxes.length === 0 && m.list[0].news.top === t6);
  var many = makeDb(); many.chat(C1, [DANA, SAM]); for (var i = 0; i < 26; i++) { many.say(C1, DANA, 'line ' + i); }
  m = await CS.myChats(many, SAM); check('26 messages: the newest 20 come as boxes, the number says 26', m.boxes.length === 20 && m.waiting === 26 && m.boxes[0].start === 'line 25');
  var quiet = makeDb(); quiet.chat(C1, [DANA, SAM]); await CS.myChats(quiet, SAM);
  check('nothing new: the record is asked once, only what was deleted (v55.83-AMF)', quiet.calls.filter(function (c) { return c === 'hub_loop_events:select'; }).length === 1);
  var route = rd('src/app/api/chats/route.js');
  check('the door: Acknowledge is for the signed-in person only', route.indexOf('ackLine(db, me, body.id, body.line)') > 0 && route.indexOf('var me = who.userId;') > 0 && /not_saved: \[/.test(route) && rd('src/lib/chats-server.js').indexOf("db.from(ALERT_RECORD).update") < 0);

  console.log('\n3. The other pop-ups and alerts stay as they were');
  var kinds = AR.ALERT_ROWS.map(function (r) { return r.kind; }).concat(['answer', 'ticket_reply', 'reminder', 'own_abcdefgh', 'something_new_later']).filter(function (x, n, a) { return a.indexOf(x) === n && x !== 'my_items'; }); // v55.83-AMQ: the alert of the morning is no box: it brings the list itself
  check('the one alert of the morning has no box of its own', ids(PA.alertsToPop([{ id: 1, what: 'my_items', at: iso(T0), title: 'You have 3 open items' }], { nowMs: T0, chats: true })).length === 0);
  var list = kinds.map(function (w, n) { return { id: n + 1, what: w, at: iso(T0), title: w }; }).concat([{ id: 900, what: 'chat_line', at: iso(T0) }, { id: 901, what: 'team_message' }, { id: 902, what: 'test' }]);
  var before = ids(PA.alertsToPop(list, { nowMs: T0 })); var after = ids(PA.alertsToPop(list, { nowMs: T0, chats: true }));
  check('every kind of alert still pops up: both signatures, Ask Max, tickets, bills, tasks, his own alerts (' + kinds.length + ' kinds)', kinds.length >= 13 && ['wire_sign_1', 'wire_sign_2', 'preload_ask', 'ticket_assigned', 'ticket_reply', 'ticket_late', 'bill_check', 'task_late'].every(function (w) { return kinds.indexOf(w) !== -1; }) && after.length === kinds.length && kinds.every(function (w, n) { return after.indexOf(n + 1) !== -1; }));
  check('the ONLY difference is the alert of a conversation, which has its own box now; the order is the same', same(before.filter(function (x) { return x !== 900; }), after) && before.indexOf(900) !== -1);
  check('conversations not switched on: that alert still pops up the old way', ids(PA.alertsToPop(list, { nowMs: T0, chats: false })).indexOf(900) !== -1);
  check('"Remind me later" and the reminder at sign-in work the same for them', same(ids(PA.alertsToPop(list, { nowMs: T0, chats: true, later: { 1: T0 + 5 } })), after.filter(function (x) { return x !== 1; })) && ids(PA.alertsToPop([{ id: 1, what: 'wire_sign_2', opened_at: iso(T0) }], { nowMs: T0, chats: true, again: { 1: true } })).length === 1);
  var pop = rd('src/components/PhoneAlerts.jsx');
  check('the page tells that box only "conversations have their own boxes"', pop.indexOf('var chats = useChats().ready;') > 0 && pop.indexOf('again: alertsBox.again, chats: chats })') > 0);
  var page = rd('src/app/page.jsx');
  check('the page still draws the team message box and the alert box, each once', (page.match(/<TeamMessagePopup/g) || []).length === 1 && (page.match(/<PhoneAlertsPopup /g) || []).length === 1 && (page.match(/<HubChats /g) || []).length === 1);
  check('who gets which alert is decided without these boxes', ['src/lib/alert-rules.js', 'src/lib/alert-rules-server.js', 'src/lib/alert-watch-server.js', 'src/lib/own-alerts.js', 'src/lib/own-alerts-server.js', 'src/lib/record-alerts-server.js', 'src/lib/work-alerts-server.js'].every(function (f) { return !/chat_acked|chat_opened|boxesToShow|chats-server/.test(rd(f)); }));
  var hc = rd('src/components/HubChats.jsx');
  check('they lie UNDER a signature, a ticket or a team message, never over it', hc.indexOf('<Veil mark="boxes-veil">') > 0 && /export function Veil[^]*?position: 'fixed', zIndex: 980,/.test(rd('src/components/chat-look.jsx')) && /zIndex: 990/.test(pop) && /zIndex: 1000/.test(rd('src/components/TeamMessagePopup.jsx')));
  check('the phone still shows who wrote and never the words', JSON.stringify(CH.chatPush({ id: C1, people: [DANA, SAM] }, 'Dana', 5)).indexOf('open orders') < 0 && rd('src/lib/chats-server.js').indexOf('lineStart(l.body)') > 0 && (rd('src/lib/chats-server.js').match(/lineStart\(/g) || []).length === 1);

  await screen();
  drawing();
  console.log('\n6. What\'s New');
  var news = rd('src/components/WhatsNewWidget.jsx');
  check('the build is named, with the words for the staff', news.indexOf("{ version: 'v55.83-AJF'") > 0);
  check('no line says that somebody else can read messages', !/(owner|admin)[^'"]{0,40}can read (your|the|all) messages/i.test(news.substring(news.indexOf("v55.83-AJF"), news.indexOf("v55.83-AJF") + 4000)));
  check('the runner list has this test', rd('scripts/run-accounting-bank-regression.js').indexOf('test-message-boxes.js') > 0);
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); finished = true; process.exitCode = fail ? 1 : 0; process.exit(process.exitCode);
}()).catch(function (e) { console.log('ERROR', e && e.stack || e); process.exit(1); });

// ── the running screen: a small pretend React that keeps the hooks of every component, a pretend clock and a pretend Hub
async function screen() {
  console.log('\n4. The screen, running');
  var realNow = Date.now, realLoad = Module._load; var saved = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'].map(function (n) { return global[n]; }); var soon = setImmediate;
  var stores = {}, cur = null, dirty = false, effects = [], seen = {};
  var hook = function (make) { var i = cur.i++; if (!cur.h[i]) { cur.h[i] = make(); } return cur.h[i]; };
  var R = { Fragment: 'fragment', createElement: function (t, p) { return { type: t, props: Object.assign({}, p || {}, { children: [].slice.call(arguments, 2) }) }; },
    useState: function (v) { var x = hook(function () { return { v: typeof v === 'function' ? v() : v }; }); return [x.v, function (n) { var w = typeof n === 'function' ? n(x.v) : n; if (!Object.is(w, x.v)) { x.v = w; dirty = true; } }]; },
    createContext: function (v) { return { v: v }; }, useContext: function (c) { return c.v; }, // v55.83-ALV: the language of the calendar
    useRef: function (v) { return hook(function () { return { current: v }; }); },
    useEffect: function (fn, deps) { var x = hook(function () { return {}; }); if (!x.deps || !deps || deps.some(function (y, i) { return !Object.is(y, x.deps[i]); })) { x.deps = deps || []; effects.push(function () { if (x.off) { x.off(); } x.off = fn(); }); } } };
  R.default = R; R.__esModule = true;
  Module._load = function (n) { if (n === 'react') { return R; } if (n === 'react-dom') { return { createPortal: function (x) { return x; } }; } return realLoad.apply(this, arguments); };
  Object.keys(require.cache).forEach(function (f) { if (/src[\\/]components[\\/]/.test(f)) { delete require.cache[f]; } });
  var clock = T0, timers = [], tn = 0; Date.now = function () { return clock; };
  global.setTimeout = function (fn, ms) { timers.push({ id: ++tn, at: clock + (Number(ms) || 0), fn: fn }); return tn; };
  global.setInterval = function (fn, ms) { timers.push({ id: ++tn, at: clock + ms, fn: fn, every: ms }); return tn; };
  global.clearTimeout = global.clearInterval = function (id) { timers = timers.filter(function (t) { return t.id !== id; }); };
  var on = {}; var add = function (n, f) { (on[n] = on[n] || []).push(f); }; var del = function (n, f) { on[n] = (on[n] || []).filter(function (x) { return x !== f; }); };
  global.document = { visibilityState: 'visible', addEventListener: add, removeEventListener: del, querySelector: function () { return null; } };
  global.window = { addEventListener: add, removeEventListener: del };
  var fire = function (n, e) { (on[n] || []).slice().forEach(function (f) { f(e || {}); }); };
  var HC = require(path.join(ROOT, 'src/components/HubChats.jsx')); var PP = require(path.join(ROOT, 'src/components/PhoneAlerts.jsx'));

  var hub, calls, hold = null, failAck = false;
  var bx = function (id, chat, from, start) { return { id: id, chat: chat, from: from, at: iso(clock), start: start, cut: false, group: chat === C2 }; };
  var answer = function (b) {
    if (b.action === 'list') { return { ok: true, ready: true, waiting: hub.filter(function (x) { return !x.quiet; }).length, boxes: hub.filter(function (x) { return !x.quiet; }), list: [C1, C2].map(function (c) { return { id: c, open: true, people: c === C1 ? [DANA, SAM] : [SAM, LEE, KIM], fresh: hub.filter(function (x) { return x.chat === c; }).length, last: null, news: (function (n) { return n.length ? { n: n.length, top: Math.max.apply(null, n.map(function (x) { return x.id; })) } : null; }(hub.filter(function (x) { return x.chat === c && !x.old; }))) }; }) }; }
    if (b.action === 'ack') { if (failAck) { return { ok: false, error: 'This could not be saved right now. Press Acknowledge again.' }; } hub = hub.filter(function (x) { return x.id !== b.line; }); return { ok: true, already: false }; }
    if (b.action === 'open') { return { ok: true, chat: { id: b.id, people: [DANA, SAM], closed_at: null }, members: [], lines: [{ id: 50, chat_id: b.id, person_id: DANA, kind: 'text', body: 'hello', at: iso(clock) }], more: false, marks: [] }; }
    if (b.action === 'look') { if (b.read) { hub = hub.filter(function (x) { return x.chat !== b.id; }); } return { ok: true, chat: { id: b.id, people: [DANA, SAM], closed_at: null }, members: [], lines: [], more: false }; }
    return { ok: true };
  };
  var call = function (b) { calls.push(b); if (hold === b.action) { hold = null; return new Promise(function (ok, no) { call.ok = function () { ok(answer(b)); }; call.no = no; }); } return Promise.resolve(answer(b)); };
  var tree, me = SAM, who = 1, box0;
  var expand = function (t, at) {
    if (!t || typeof t !== 'object') { return t; }
    if (Array.isArray(t)) { return t.map(function (x, i) { return expand(x, at + '.' + (x && x.props && x.props.key ? x.props.key : i)); }); }
    if (typeof t.type === 'function') { var k = at + '/' + t.type.name; seen[k] = true; var was = cur; cur = stores[k] = stores[k] || { h: [], i: 0 }; cur.i = 0; var out = t.type(t.props); cur = was; return expand(out, k); }
    return { type: t.type, props: Object.assign({}, t.props, { children: expand(t.props.children, at + '<') }) };
  };
  var draw = function () { var n = 0; do { dirty = false; effects = []; seen = {}; tree = expand(R.createElement(HC.default, { call: call, signedIn: !!me, myId: me, teamUsers: [{ id: DANA, name: 'Dana', active: true }, { id: SAM, name: 'Sam', active: true }, { id: LEE, name: 'Lee', active: true }], fmtWhen: fmt }), 'root' + who);
    Object.keys(stores).forEach(function (k) { if (!seen[k]) { stores[k].h.forEach(function (x) { if (x && x.off) { x.off(); } }); delete stores[k]; } }); effects.forEach(function (f) { f(); }); } while (dirty && ++n < 60); };
  var settle = async function () { for (var i = 0; i < 6; i++) { await new Promise(function (r) { soon(r); }); draw(); } };
  var later = async function (ms) { var end = clock + ms; while (clock < end) { clock = Math.min(end, clock + (end - clock > 120000 ? 5000 : 250)); var due = timers.filter(function (t) { return t.at <= clock; }); due.forEach(function (t) { if (timers.indexOf(t) < 0) { return; } if (t.every) { t.at = clock + t.every; } else { timers = timers.filter(function (x) { return x !== t; }); } t.fn(); }); if (due.length) { await settle(); } } await settle(); };
  var all = function (m, t, out) { out = out || []; t = t === undefined ? tree : t; if (Array.isArray(t)) { t.forEach(function (x) { all(m, x, out); }); } else if (t && typeof t === 'object') { if (t.props['data-hub-chats'] === m) { out.push(t); } all(m, t.props.children, out); } return out; };
  var one = function (m) { return all(m)[0] || null; };
  var words = function (t) { return t === null || t === undefined || typeof t === 'boolean' ? '' : typeof t !== 'object' ? String(t) : Array.isArray(t) ? t.map(words).join('') : words(t.props.children); };
  var front = function () { var f = one('box-front'); return f ? f.props['data-line'] : null; }; var behind = function () { return all('box-behind').map(function (b) { return b.props['data-line']; }); };
  var press = async function (m) { var b = one(m); if (b && !b.props.disabled) { b.props.onClick(); } draw(); await settle(); };
  var fresh = async function (boxes) { me = SAM; who++; HC.forgetChats(); stores = {}; timers = []; on = {}; clock += 3600000; calls = []; failAck = false; hold = null; hub = boxes; draw(); await settle(); };

  await fresh([bx(31, C1, DANA, 'one'), bx(32, C2, LEE, 'two'), bx(33, C1, DANA, 'three')]);
  check('three messages: three boxes, the newest in front, the others behind it', front() === 33 && same(behind(), [31, 32]) && words(one('box-waiting')) === '3 messages waiting for you');
  check('the front one says who, when and the first words', /Message from Dana/.test(words(one('box-front'))) && words(one('box-start')) === 'three' && /\(group\)/.test(words(all('box-behind')[1])));
  await press('box-ack'); check('a press that was already on its way when the box came presses nothing', calls.every(function (c) { return c.action === 'list'; }) && front() === 33);
  await later(1000); hold = 'ack'; one('box-ack').props.onClick(); one('box-ack').props.onClick(); draw(); await settle();
  check('Acknowledge pressed twice in the same instant is sent once, for that message', calls.filter(function (c) { return c.action === 'ack'; }).length === 1 && same(calls[calls.length - 1], { action: 'ack', id: C1, line: 33 }) && front() === 33);
  call.ok(); await settle();
  check('saved: that box is gone, the next one is in front, 2 wait', front() === 32 && same(behind(), [31]) && words(one('box-waiting')) === '2 messages waiting for you');
  await later(1000); hub.push(bx(40, C1, DANA, 'four')); await later(31000);
  check('a new message goes BEHIND the one in front: a press never lands on another message', front() === 32 && behind().indexOf(40) !== -1);
  all('box-to-front').filter(function (b) { return /Dana/.test(b.props['aria-label']); })[0].props.onClick(); draw(); await settle();
  check('a box behind comes to the front when it is pressed', front() !== 32 && behind().indexOf(32) !== -1);
  await later(1000); failAck = true; var had = front(); await press('box-ack');
  check('it could not be saved: the box stays and says so', front() === had && /could not be saved/.test(words(one('box-error')))); failAck = false;
  await press('box-ack'); check('pressed again: saved', front() !== had);

  await fresh([bx(31, C1, DANA, 'one'), bx(32, C1, DANA, 'two'), bx(33, C2, LEE, 'three')]);
  await later(1000); await press('box-later'); check('Remind me in 30 minutes puts only that box away', front() === 32 && same(behind(), [31]) && !calls.some(function (c) { return c.action === 'ack'; }));
  await later(29 * 60000); check('not back after 29 minutes', front() === 32 && behind().indexOf(33) < 0); await later(2 * 60000); check('back after 30', behind().indexOf(33) !== -1);
  await press('box-open');
  // v55.83-ALP: until 28 Dec the box of the OTHER conversation lay over the one just opened ("it just takes you to the next alert")
  var strip = function () { var out = null; (function look(t) { if (Array.isArray(t)) { t.forEach(look); } else if (t && typeof t === 'object') { if (t.props['data-wait-strip'] === 'panel') { out = t; } look(t.props.children); } })(tree); return out; };
  check('Open and reply opens the real conversation, with its text box, and NO box lies over it: the other one waits, counted', !!one('thread') && !!one('text') && calls.some(function (c) { return c.action === 'open' && c.id === C1; }) && front() === null && behind().length === 0 && /^1 more waits for you/.test(words(strip())), words(strip()));
  await later(40000); check('it is read now, and still nothing covers it', front() === null && /^1 more/.test(words(strip())));
  hub.push(bx(60, C1, DANA, 'new line')); await later(31000); check('a new line of the conversation on the screen gets no box, and is not counted', front() === null && /^1 more/.test(words(strip())));
  HC.closeChatsPanel(); draw(); await settle(); check('the conversation is closed: now the other one comes, not acknowledged and not opened meanwhile', front() === 33 && !calls.some(function (c) { return c.action === 'ack' || (c.action === 'open' && c.id === C2); }), [front(), calls.map(function (c) { return c.action + (c.id || ''); })]);

  await fresh([]); check('nothing waits: no box', front() === null && one('boxes-veil') === null);
  hub = [bx(31, C1, DANA, 'one')]; await later(29000); for (var i = 0; i < 4; i++) { fire('keydown', { target: { tagName: 'TEXTAREA' } }); await later(1000); }
  check('somebody is typing: the box waits', front() === null); await later(5000); check('they stopped: it comes', front() === 31);
  await later(1000); fire('click', { target: {} }); await press('box-open'); check('the second half of a double press on another pop-up presses nothing here', !one('thread') && front() === 31);
  await later(1000); await press('box-open'); check('a moment later it works', !!one('thread'));

  await fresh([bx(31, C1, DANA, 'one'), bx(32, C1, DANA, 'two')]); HC.putMessageBoxesOff(); await settle();
  check('a phone alert opened a record: no message box over it', front() === null); hub.push(bx(41, C2, LEE, 'after')); await later(31000); check('a message that comes after that has its box', front() === 41 && behind().length === 0);
  await later(30 * 60000); check('the earlier ones are back after 30 minutes', behind().length === 2);
  me = SAM; who++; HC.forgetChats(); stores = {}; timers = []; on = {}; hub = [bx(31, C1, DANA, 'one')]; HC.putMessageBoxesOff(); draw(); await settle();
  check('the same when the alert opened the Hub itself, before the messages were read', front() === null); hub.push(bx(42, C2, LEE, 'later')); await later(31000); check('and the next message shows', front() === 42);
  await later(1000); hold = 'ack'; one('box-ack').props.onClick(); draw(); me = null; draw(); await settle(); check('signed out: no box stays on the screen', front() === null);
  me = LEE; hub = [bx(70, C1, DANA, 'for Lee')]; draw(); await settle(); call.ok(); await settle(); await later(1000); check('another person signs in: their own box, and the late answer of the one before changes nothing', front() === 70);

  // the side opens by itself and blinks
  var Q = function (id, chat, from) { return Object.assign(bx(id, chat, from, 'quiet'), { quiet: true }); };
  var blinks = function (m) { return all(m).filter(function (x) { return !!x.props['data-hub-blink']; }).length; };
  await fresh([]); check('nothing new: the side stays closed, the tab is there and does not blink', !one('panel') && !!one('tab') && blinks('tab') === 0);
  hub = [Q(81, C1, DANA)]; await later(31000);
  check('somebody writes back: the side opens by itself, on the list, the conversation blinks NEW, and no box comes', !!one('panel') && blinks('row') === 1 && blinks('row-new') === 1 && front() === null && !one('thread'));
  check('that does not count as opened', !calls.some(function (c) { return c.action === 'open' || c.action === 'look' || c.action === 'ack'; }));
  one('close-panel').props.onClick(); draw(); await settle(); await later(65000);
  check('closed by hand: it stays closed for that message, and the whole Messages tab blinks', !one('panel') && blinks('tab') === 1 && words(one('tab-new')) === '1WAITING');
  hub.push(Q(82, C2, LEE)); await later(31000); check('the next message opens it again', !!one('panel') && blinks('row') === 2);
  all('row')[0].props.onClick(); draw(); await settle();
  check('a conversation is on the screen and another one gets a message: a blinking strip on top names it', !!one('thread') && blinks('new-elsewhere') === 1 && /New message: .*Lee/.test(words(one('new-elsewhere'))), words(one('new-elsewhere')));
  one('new-elsewhere').props.onClick(); draw(); await settle(); check('and opens it', calls.filter(function (c) { return c.action === 'open'; }).pop().id === C2 && !one('new-elsewhere'));
  await fresh([]); var n0 = calls.length; await later(60000); var slow = calls.length - n0; hub = [bx(83, C1, DANA, 'x')]; await later(31000); await press('box-ack'); n0 = calls.length; await later(60000);
  check('right after an answer the Hub is asked every 10 seconds, else every 30', slow === 2 && calls.length - n0 >= 6, [slow, calls.length - n0]); await later(11 * 60000); n0 = calls.length; await later(60000); check('ten minutes later every 30 again', calls.length - n0 === 2);
  await fresh([]); hub = [Q(84, C1, DANA)]; await later(29500); fire('keydown', { target: { tagName: 'INPUT' } }); await later(1000); check('not while the person is typing', !one('panel')); await later(6000); check('a moment after they stop', !!one('panel'));
  global.window.innerWidth = 390; await fresh([]); hub = [Q(85, C1, DANA)]; await later(40000); check('on a phone the side does not cover the screen: the Messages tab blinks', !one('panel') && blinks('tab') === 1);
  // v55.83-ALD: the conversation that was open when Messages was closed gets a message: it is not on the screen, so the tab blinks
  one('tab').props.onClick(); draw(); await settle(); all('row')[0].props.onClick(); draw(); await settle(); fire('click', { target: {} }); await later(5000); var was9 = !!one('thread'); one('close-panel').props.onClick(); draw(); await settle();
  check('it was read and Messages is closed: the tab is steady', was9 && blinks('tab') === 0 && !one('tab-new'));
  hub.push(Q(89, C1, DANA)); await later(40000); check('a message in the conversation that was closed last: the tab blinks again', !one('panel') && blinks('tab') === 1 && words(one('tab-new')) === '1WAITING');
  delete global.window.innerWidth;
  await fresh([]); hub = [Object.assign(Q(86, C1, DANA), { old: true })]; await later(31000); check('acknowledged but not opened: it says new and does not blink, and the side does not open', !one('panel') && words(one('tab-new')) === '1NEW' && blinks('tab') === 0);
  await fresh([]); HC.putMessageBoxesOff(); hub = [Q(87, C1, DANA)]; box0 = null; await later(31000); check('a message after a phone alert opened a record opens the side', !!one('panel'));
  check('opened by the sign-in with something waiting', await (async function () { await fresh([Q(88, C1, DANA)]); return !!one('panel') && blinks('row') === 1; }()));

  // the real alert pop-up beside them
  await fresh([bx(31, C1, DANA, 'one')]);
  var popBox = async function (rows) { stores.pop = null; var src = { h: [], i: 0 }; var t; for (var n = 0; n < 4; n++) { src.i = 0; var was = cur; cur = src; effects = []; t = PP.PhoneAlertsPopup({ onOpenLink: function () {}, fmtWhen: fmt }); cur = was; effects.forEach(function (f) { f(); }); } return t; };
  check('the alert pop-up runs beside them and asks the same store', (await popBox()) === null && typeof PP.PhoneAlertsPopup === 'function');

  Date.now = realNow; Module._load = realLoad; ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'].forEach(function (n, i) { global[n] = saved[i]; }); delete global.window; delete global.document;
  Object.keys(require.cache).forEach(function (f) { if (/src[\\/]components[\\/]/.test(f)) { delete require.cache[f]; } });
}

function drawing() {
  console.log('\n5. The drawing');
  var React = require('react'); var S = require('react-dom/server'); var HC = require(path.join(ROOT, 'src/components/HubChats.jsx'));
  var draw = function (x) { return S.renderToStaticMarkup(x); };
  var opened = function (fn) { var was = React.useState; React.useState = function (v) { return v === false ? [true, function () {}] : was(v); }; try { return fn(); } finally { React.useState = was; } }; // as if the line was pressed
  var B = function (id, from, start, group) { return { id: id, chat: C1, from: from, at: iso(T0), start: start, group: !!group }; };
  var html = draw(React.createElement(HC.MessageBoxesView, { front: B(9, DANA, 'Please send me your open orders…'), behind: [B(8, LEE, 'b'), B(7, KIM, 'c'), B(6, DANA, 'd'), B(5, DANA, 'e')], waiting: 7, nameOf: nameOf, fmtWhen: fmt, armed: true }));
  check('at most four are drawn, the number says how many wait', (html.match(/data-hub-chats="box-behind"/g) || []).length === 3 && html.indexOf('7 messages waiting for you') > 0);
  check('the buttons, with Arabic', ['Open and reply', 'افتح ورد', 'Acknowledge', 'تأكيد الاستلام', 'Remind me in 30 minutes', 'ذكّرني لاحقاً'].every(function (w) { return html.indexOf(w) > 0; }) && html.indexOf('role="dialog"') > 0);
  check('the first words of the boxes behind do not show', html.indexOf('>b<') < 0);
  check('not armed yet: the buttons do nothing', (draw(React.createElement(HC.MessageBoxesView, { front: B(9, DANA, 'x'), waiting: 1, nameOf: nameOf, armed: false })).match(/disabled=""/g) || []).length === 3);
  check('a message is text, never a page', draw(React.createElement(HC.MessageBoxesView, { front: B(9, DANA, '<b>hi</b>'), waiting: 1, nameOf: nameOf, armed: true })).indexOf('&lt;b&gt;hi') > 0);
  var mem = function (id, x) { return Object.assign({ person_id: id, read_line_id: 0, read_at: null, rang_line_id: 0, rang_ok: false, rang_at: null }, x || {}); };
  var P = { line: { id: 5 }, members: [mem(DANA), mem(SAM, { read_line_id: 9 }), mem(LEE), mem(KIM)], lines: [{ id: 7, kind: 'text', person_id: SAM, at: iso(T0) }], marks: [{ person_id: LEE, kind: 'acked', line: 5, at: iso(T0) }], me: DANA, nameOf: nameOf, fmtWhen: fmt };
  // v55.83-ALK: one line, and the names once it is pressed (test-message-receipts.js looks closer)
  html = draw(React.createElement(HC.LineFates, P));
  check('under my message one line: 2 of 3 not opened, 1 replied, 1 acknowledged, and no names yet', html.replace(/<[^>]+>/g, '').indexOf('2 of 3 not opened · 1 replied · 1 acknowledged') >= 0 && html.indexOf('data-hub-chats="fate"') < 0, html.replace(/<[^>]+>/g, '|'));
  html = opened(function () { return draw(React.createElement(HC.LineFates, P)); });
  check('pressed: Kim No answer, Lee Acknowledged, Sam Replied, by name', /Kim.*No answer.*Lee.*Acknowledged.*15:00 · not opened yet.*Sam.*Replied/.test(html) && (html.match(/data-hub-chats="fate"/g) || []).length === 3 && html.indexOf('>Dana<') < 0, html.replace(/<[^>]+>/g, '|'));
  html = draw(React.createElement(HC.LineFates, Object.assign({}, P, { members: [mem(DANA), mem(SAM, { read_line_id: 9 }), mem(LEE, { read_line_id: 9 })] })));
  check('a message everybody opened is one short green line', html.indexOf('Both opened it') > 0 && html.indexOf('data-tone="green"') > 0 && html.indexOf('data-hub-chats="fate"') < 0);
  html = draw(React.createElement(HC.ChatThreadView, { chat: { id: C1, people: [DANA, SAM], closed_at: null }, me: DANA, nameOf: nameOf, fmtWhen: fmt, lines: [{ id: 4, kind: 'text', person_id: SAM, body: 'old', at: iso(T0) }, { id: 6, kind: 'text', person_id: SAM, body: 'fresh', at: iso(T0) }], members: [mem(DANA, { read_line_id: 5 }), mem(SAM)], open: true, text: '' }));
  check('inside a conversation only the line I have not read yet blinks NEW', (html.match(/data-hub-chats="line-new"/g) || []).length === 1 && html.indexOf('line-new') < html.indexOf('>fresh<') && html.indexOf('line-new') > html.indexOf('>old<'));
  check('a person whose device asks for less movement sees it steady', /prefers-reduced-motion: reduce\)\{\[data-hub-blink\]\{animation:none\}\}/.test(rd('src/components/HubChats.jsx')));
  var row = function (x) { return draw(React.createElement(HC.ChatListView, { rows: [Object.assign({ id: C1, open: true, people: [DANA, SAM], fresh: 0, last: { person_id: DANA, text: 'x', kind: 'text' }, last_line_at: iso(T0) }, x)], me: DANA, nameOf: nameOf, fmtWhen: fmt, known: true, onOpen: function () {}, onNew: function () {} })); };
  check('the list: No answer in red, and something new for me goes first', row({ fate: { state: 'none', n: 1, of: 1 } }).indexOf('No answer') > 0 && row({ fate: { state: 'none', n: 1, of: 1 }, fresh: 2 }).indexOf('2 new') > 0 && row({ fate: { state: 'none', n: 1, of: 1 }, fresh: 2 }).indexOf('No answer') < 0 && row({ fate: { state: 'replied', n: 1, of: 4 } }).indexOf('1 of 4 replied') > 0);
}

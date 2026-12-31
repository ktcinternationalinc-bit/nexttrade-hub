// Messages: reply to a message, and talk back and forth until the conversation is closed — v55.83-AIH.
// Max 21 Dec 2026: "If I send them a message, they can respond to it, and it returns to them ... like an instant messenger where you
// can talk to each other ... message back and forth until the conversation closes."
// PROVES (the REAL rules, the REAL server code with a pretend database and pretend phones, the REAL screens drawn to text, and the
// text of the changed files; no network, no live data; invented people):
//   1. the rules: what a line may be, who is in a conversation, whose phone rings, what the phone shows, the ticks, the list;
//   2. a new line as an alert: how the Hub names, opens and completes it (when the person has read that far);
//   3. the server: start, write, read, look, close, reopen, reply to a team message; only the people in a conversation;
//      nothing changed or deleted; the tables not there yet;
//   4. the door (/api/chats): the signed-in person only;
//   5. the screens: Messages, the Reply box and Remind me later on a team message, the page;
//   6. the database script;
//   7. What's New, the runner list, no real names.
//   node __tests__/test-conversations.js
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

var CH = require('../src/lib/chats');
var CS = require('../src/lib/chats-server');
var PA = require('../src/lib/phone-alerts');
var SRV = require('../src/lib/phone-alerts-server');
var WP = require('../src/lib/web-push-lite');
var React = require('react');
var RDS = require('react-dom/server');

var DANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; var SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; var LEE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
var KIM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'; var GONE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'; var BOSS = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
var CHAT = '11111111-2222-4333-8444-555555555555';
var T0 = Date.parse('2026-12-20T20:00:00Z');
var SECRET = 'the truck left at 1:40 with 22 pallets';
function iso(ms) { return new Date(ms).toISOString(); }
var NAMES = {}; NAMES[DANA] = 'Dana'; NAMES[SAM] = 'Sam'; NAMES[LEE] = 'Lee'; NAMES[KIM] = 'Kim'; NAMES[BOSS] = 'Boss';
function nameOf(id) { return NAMES[id] || ''; }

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
var sent = []; var hangPhones = false; var failPhones = false;
global.fetch = function (url) {
  if (hangPhones) { return new Promise(function () { /* a phone service that never answers */ }); }
  if (failPhones) { return Promise.resolve({ ok: false, status: 500, text: async function () { return 'pretend fault'; } }); } // the phone service is down
  sent.push(String(url));
  return Promise.resolve({ ok: true, status: 201, text: async function () { return ''; } });
};

// A pretend database that answers like the real client (a chain that is awaited) and keeps the rules the database script sets:
// one open conversation per group of people, a member once per conversation, a written line is never empty, never changed, never
// deleted. o.missing = the conversation tables are not there; db.failOn['table:op'] = that call fails.
function makeDb(o) {
  o = o || {};
  var db = { tables: { hub_chats: [], hub_chat_members: [], hub_chat_lines: [], hub_loop_events: [], hub_push_subscriptions: [], users: [], announcements: [] },
    calls: [], lineId: 100, evId: 0, chatN: 0, clock: T0, failOn: {}, forbidden: [], missing: !!o.missing };
  function same(a, b) { return String(a) === String(b); }
  function num(v) { var n = Number(v); return isFinite(n) && String(v).indexOf('-') < 1 && String(v).indexOf(':') < 0 ? n : NaN; }
  function cmp(a, b) { var x = num(a), y = num(b); if (!isNaN(x) && !isNaN(y)) { return x - y; } return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0; }
  function openTwin(row, skip) {
    return db.tables.hub_chats.some(function (c) { return c !== skip && c.closed_at === null && c.people_key === row.people_key && (c.about_message || '') === (row.about_message || ''); });
  }
  db.from = function (table) {
    var q = { op: 'select', filters: [], payload: null, lim: 100000, ord: null, back: false, up: null, cols: null };
    var only = function (r) {
      if (!q.cols || q.cols === '*') { return Object.assign({}, r); }
      var out = {};
      String(q.cols).split(',').forEach(function (c) { c = c.trim(); if (c) { out[c] = r[c] === undefined ? null : r[c]; } });
      return out;
    };
    var match = function (r) {
      return q.filters.every(function (f) {
        var v = r[f[1]];
        if (f[0] === 'eq') { return same(v, f[2]); }
        if (f[0] === 'neq') { return !same(v, f[2]); }
        if (f[0] === 'in') { return f[2].some(function (x) { return same(v, x); }); }
        if (f[0] === 'gt') { return cmp(v, f[2]) > 0; }
        if (f[0] === 'lt') { return cmp(v, f[2]) < 0; }
        if (f[0] === 'gte') { return cmp(v, f[2]) >= 0; }
        if (f[0] === 'lte') { return cmp(v, f[2]) <= 0; }
        if (f[0] === 'is') { return v === null || v === undefined; }
        if (f[0] === 'or') { return f[1].some(function (all) { return all.every(function (x) { return x[1] === 'gt' ? cmp(r[x[0]], x[2]) > 0 : same(r[x[0]], x[2]); }); }); }
        if (f[0] === 'notnull') { return v !== null && v !== undefined; }
        if (f[0] === 'contains') { return Array.isArray(v) && f[2].every(function (x) { return v.some(function (y) { return same(x, y); }); }); }
        return true;
      });
    };
    var run = function () {
      if (db.onCall) { db.onCall(table, q.op, q); } // a test puts something in between two calls here (another person, in the same moment)
      db.calls.push({ table: table, op: q.op, filters: q.filters.slice(), payload: q.payload });
      if (db.missing && /^hub_chat/.test(table)) { return { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public." + table + "' in the schema cache" } }; }
      if (db.failOn[table + ':' + q.op]) { return { data: null, error: { message: 'pretend fault' } }; }
      if (!db.tables[table]) { return { data: null, error: { code: '42P01', message: 'relation does not exist' } }; }
      var rows = db.tables[table];
      if (q.op === 'delete') { db.forbidden.push('delete ' + table); return { data: null, error: { message: 'permission denied' } }; }
      if (q.op === 'insert' || q.op === 'upsert') {
        var made = [];
        var list = Array.isArray(q.payload) ? q.payload : [q.payload];
        for (var i = 0; i < list.length; i++) {
          var p = Object.assign({}, list[i]);
          db.clock += 10;
          if (table === 'hub_chats') {
            if (!/^[0-9a-f]{64}$/.test(String(p.people_key)) || !Array.isArray(p.people) || p.people.length < 2 || p.people.length > 31) { return { data: null, error: { code: '23514', message: 'check' } }; }
            p = Object.assign({ id: 'c0000000-0000-4000-8000-' + ('000000000000' + (++db.chatN)).slice(-12), started_at: iso(db.clock), about_message: null, closed_at: null, closed_by: null, last_line_id: 0, last_line_at: iso(db.clock) }, p);
            if (openTwin(p, null)) { return { data: null, error: { code: '23505', message: 'duplicate key' } }; }
          } else if (table === 'hub_chat_members') {
            var dup = rows.some(function (m) { return same(m.chat_id, p.chat_id) && same(m.person_id, p.person_id); });
            if (dup) { if (q.op === 'upsert' && q.up && q.up.ignoreDuplicates) { continue; } return { data: null, error: { code: '23505', message: 'duplicate key' } }; }
            p = Object.assign({ added_at: iso(db.clock), read_line_id: 0, read_at: null, seen_at: null, rang_line_id: 0, rang_ok: false, rang_at: null }, p);
          } else if (table === 'hub_chat_lines') {
            p = Object.assign({ kind: 'text', body: '' }, p);
            if (p.kind === 'text' && !String(p.body).trim()) { return { data: null, error: { code: '23514', message: 'check' } }; }
            if (!db.tables.hub_chats.some(function (c) { return same(c.id, p.chat_id); })) { return { data: null, error: { code: '23503', message: 'fk' } }; }
            if (p.send_key !== undefined && p.send_key !== null) {
              if (!/^[0-9a-z-]{16,64}$/.test(String(p.send_key))) { return { data: null, error: { code: '23514', message: 'check' } }; }
              if (rows.some(function (l) { return same(l.chat_id, p.chat_id) && same(l.person_id, p.person_id) && l.send_key === p.send_key; })) { return { data: null, error: { code: '23505', message: 'duplicate key' } }; }
            }
            p.id = ++db.lineId; p.at = iso(db.clock);
          } else if (table === 'hub_loop_events') {
            p = Object.assign({ id: ++db.evId, at: iso(db.clock), loop_id: null }, p);
          }
          rows.push(p); made.push(p);
        }
        return { data: q.back ? made.map(only) : null, error: null };
      }
      if (q.op === 'update') {
        if (table === 'hub_chat_lines') { db.forbidden.push('update hub_chat_lines'); return { data: null, error: { message: 'hub_chat_lines is add-only' } }; }
        var hit = rows.filter(match);
        if (table === 'hub_chats' && q.payload && q.payload.closed_at === null) {
          for (var k = 0; k < hit.length; k++) { if (hit[k].closed_at !== null && openTwin(hit[k], hit[k])) { return { data: null, error: { code: '23505', message: 'duplicate key' } }; } }
        }
        hit.forEach(function (r) { Object.assign(r, q.payload); });
        return { data: q.back ? hit.map(only) : null, error: null };
      }
      var out = rows.filter(match);
      if (q.ord) { out = out.slice().sort(function (a, b) { var c = cmp(a[q.ord.col], b[q.ord.col]); return q.ord.asc ? c : -c; }); }
      return { data: out.slice(0, q.lim).map(only), error: null };
    };
    var api = {
      select: function (cols) { if (q.op !== 'select') { q.back = true; } q.cols = cols || null; return api; },
      insert: function (p) { q.op = 'insert'; q.payload = p; return api; },
      upsert: function (p, up) { q.op = 'upsert'; q.payload = p; q.up = up || null; return api; },
      update: function (p) { q.op = 'update'; q.payload = p; return api; },
      delete: function () { q.op = 'delete'; return api; },
      eq: function (c, v) { q.filters.push(['eq', c, v]); return api; },
      neq: function (c, v) { q.filters.push(['neq', c, v]); return api; },
      in: function (c, v) { q.filters.push(['in', c, v]); return api; },
      gt: function (c, v) { q.filters.push(['gt', c, v]); return api; },
      lt: function (c, v) { q.filters.push(['lt', c, v]); return api; },
      gte: function (c, v) { q.filters.push(['gte', c, v]); return api; },
      lte: function (c, v) { q.filters.push(['lte', c, v]); return api; },
      is: function (c, v) { q.filters.push(['is', c, v]); return api; },
      not: function (c, op, v) { q.filters.push(op === 'is' && v === null ? ['notnull', c] : ['odd', c]); return api; },
      contains: function (c, v) { q.filters.push(['contains', c, v]); return api; },
      // only the one shape the Hub uses: and(column.eq.x,column.gt.n),and(...); anything else stops the test
      or: function (s) {
        q.filters.push(['or', String(s).split(/,(?=and\()/).map(function (g) {
          var m = g.match(/^and\(([a-z_]+)\.eq\.([0-9a-f-]{36}),([a-z_]+)\.gt\.([0-9]+)\)$/); if (!m) { throw new Error('or(): ' + g); }
          return [[m[1], 'eq', m[2]], [m[3], 'gt', Number(m[4])]];
        })]); return api;
      },
      order: function (c, x) { q.ord = { col: c, asc: !(x && x.ascending === false) }; return api; },
      limit: function (n) { q.lim = n; return api; },
      then: function (res, rej) { return Promise.resolve().then(run).then(res, rej); },
    };
    return api;
  };
  db.tables.users = [{ id: DANA, name: 'Dana', active: true }, { id: SAM, name: 'Sam', active: true }, { id: LEE, name: 'Lee', active: true }, { id: KIM, name: 'Kim', active: true },
    { id: GONE, name: 'Left', active: false }, { id: BOSS, name: 'Boss', active: true }];
  db.tables.hub_push_subscriptions = [phoneRow('p-sam', SAM, 'iPhone'), phoneRow('p-boss', BOSS, 'Android phone')]; // Lee and Kim have no phone with alerts on
  db.lines = function (chat) { return db.tables.hub_chat_lines.filter(function (l) { return l.chat_id === chat; }); };
  db.member = function (chat, person) { return db.tables.hub_chat_members.filter(function (m) { return m.chat_id === chat && m.person_id === person; })[0] || null; };
  db.rings = function (person) { return db.tables.hub_loop_events.filter(function (e) { return e.kind === 'rang' && e.person_id === person; }); };
  return db;
}

(async function () {
  var ENV = serverKeys();

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n1. The rules');
  check('a typed line is kept as typed, without spaces around it', CH.cleanLine('  Did the truck leave?  ') === 'Did the truck leave?');
  check('a new line inside a message stays; control characters go', CH.cleanLine('one\r\ntwo\u0007\u0000') === 'one\ntwo');
  check('nothing typed, or only spaces, is nothing to send', CH.cleanLine('') === '' && CH.cleanLine('   \n  ') === '' && CH.cleanLine(null) === '' && CH.cleanLine(undefined) === '');
  check('a line is cut at 2,000 letters', CH.cleanLine(new Array(2502).join('x')).length === 2000 && CH.CHAT_LINE_MAX === 2000);
  check('the others in a conversation: real ids, each once, never me', JSON.stringify(CH.cleanOthers([SAM, SAM.toUpperCase(), DANA, 'not-an-id', null, LEE], DANA)) === JSON.stringify([SAM, LEE]));
  check('nobody picked, or junk, is nobody', CH.cleanOthers([], DANA).length === 0 && CH.cleanOthers('x', DANA).length === 0 && CH.cleanOthers([DANA], DANA).length === 0);
  check('the people of a conversation are always in the same order, me included', JSON.stringify(CH.peopleSorted([LEE, SAM], DANA)) === JSON.stringify([DANA, SAM, LEE]) && JSON.stringify(CH.peopleSorted([SAM, LEE], DANA)) === JSON.stringify(CH.peopleSorted([LEE, SAM], DANA)));
  check('the same people give the same fingerprint, others a different one', CS.peopleKey(CH.peopleSorted([SAM], DANA)) === CS.peopleKey(CH.peopleSorted([DANA], SAM)) && CS.peopleKey([DANA, SAM]) !== CS.peopleKey([DANA, LEE]) && /^[0-9a-f]{64}$/.test(CS.peopleKey([DANA, SAM])));
  check('who is in a conversation is read from its own people list', CH.isMember({ people: [DANA, SAM] }, SAM) && CH.isMember({ people: [DANA, SAM] }, SAM.toUpperCase()) && !CH.isMember({ people: [DANA, SAM] }, LEE) && !CH.isMember({ people: [DANA, SAM] }, '') && !CH.isMember(null, SAM));

  var mem = function (id, x) { return Object.assign({ person_id: id, read_line_id: 0, read_at: null, seen_at: null, rang_line_id: 0, rang_ok: false, rang_at: null }, x || {}); };
  check('a new line rings the others, never the writer', JSON.stringify(CH.whoToRing([mem(DANA), mem(SAM), mem(LEE)], DANA, T0)) === JSON.stringify([SAM, LEE]));
  check('a person who has the conversation on screen is not rung', JSON.stringify(CH.whoToRing([mem(DANA), mem(SAM, { seen_at: iso(T0 - 10000) }), mem(LEE)], DANA, T0)) === JSON.stringify([LEE]));
  check('but one who looked at it more than 30 seconds ago is', JSON.stringify(CH.whoToRing([mem(DANA), mem(SAM, { seen_at: iso(T0 - 31000) })], DANA, T0)) === JSON.stringify([SAM]));
  check('a person whose phone took the alert and who has not read yet is not rung again', CH.whoToRing([mem(DANA), mem(SAM, { rang_line_id: 105, read_line_id: 101, rang_ok: true, rang_at: iso(T0 - 3600000) })], DANA, T0).length === 0);
  check('a person with no phone (nothing was tried) is not tried again either: their alert is already written down', CH.whoToRing([mem(DANA), mem(SAM, { rang_line_id: 105, read_line_id: 101, rang_ok: false, rang_at: null })], DANA, T0).length === 0);
  check('a phone that was tried and did NOT take the alert is tried again on a later line, but only ten minutes later',
    CH.whoToRing([mem(DANA), mem(SAM, { rang_line_id: 105, read_line_id: 101, rang_ok: false, rang_at: iso(T0 - 5 * 60000) })], DANA, T0).length === 0 &&
    CH.whoToRing([mem(DANA), mem(SAM, { rang_line_id: 105, read_line_id: 101, rang_ok: false, rang_at: iso(T0 - CH.CHAT_RING_RETRY_MS + 1000) })], DANA, T0).length === 0 &&
    JSON.stringify(CH.whoToRing([mem(DANA), mem(SAM, { rang_line_id: 105, read_line_id: 101, rang_ok: false, rang_at: iso(T0 - CH.CHAT_RING_RETRY_MS) })], DANA, T0)) === JSON.stringify([SAM]) &&
    CH.whoToRing([mem(DANA), mem(SAM, { rang_line_id: 105, read_line_id: 101, rang_ok: false, rang_at: iso(T0 + 3600000) })], DANA, T0).length === 0 && CH.CHAT_RING_RETRY_MS === 600000);
  check('only typed text is a line: a list, an object or a number is nothing', CH.cleanLine({ a: 1 }) === '' && CH.cleanLine(['x']) === '' && CH.cleanLine(5) === '' && CH.cleanLine(null) === '' && CH.cleanLine(' ok ') === 'ok');
  check('the key of one send: made on the screen, different each time, and only a plain one is taken', CH.cleanKey(CH.newSendKey()) !== '' && CH.newSendKey() !== CH.newSendKey() && CH.cleanKey('ABCDEF0123456789-abcd') === 'abcdef0123456789-abcd' &&
    CH.cleanKey('short') === '' && CH.cleanKey('has a space 0123456789') === '' && CH.cleanKey(1234567890123456) === '' && CH.cleanKey(null) === '' && CH.cleanKey("0123456789abcdef'; drop") === '' && CH.cleanKey(new Array(70).join('a')) === '');
  var kf1 = CH.keyForSend(null, 'c|hello', T0); var kf2 = CH.keyForSend(kf1, 'c|hello', T0 + 60000); var kf3 = CH.keyForSend(kf1, 'c|hello!', T0 + 1000); var kf4 = CH.keyForSend(kf1, 'c|hello', T0 + CH.CHAT_RETRY_KEY_MS); var kf5 = CH.keyForSend(kf1, 'd|hello', T0 + 1000);
  check('the same words to the same place within two minutes are a retry (the same key); other words, another place or later are a new send', CH.cleanKey(kf1.key) !== '' && kf2.key === kf1.key && kf2.at === T0 && kf3.key !== kf1.key && kf4.key !== kf1.key && kf5.key !== kf1.key && CH.keyForSend(kf1, 'c|hello', T0 - 5).key !== kf1.key && CH.CHAT_RETRY_KEY_MS === 120000);
  check('a conversation with no written line is not listed', CH.chatRows([{ id: CHAT, people: [DANA, SAM], last_line_id: 0, closed_at: null }], [], [], {}, DANA).length === 0 &&
    CH.chatRows([{ id: CHAT, people: [DANA, SAM], last_line_id: 7, closed_at: null }], [], [], {}, DANA).length === 1);
  check('once they have read, the next line rings again', JSON.stringify(CH.whoToRing([mem(DANA), mem(SAM, { rang_line_id: 105, read_line_id: 105 })], DANA, T0)) === JSON.stringify([SAM]));

  var push = CH.chatPush(CHAT, 'Dana', { line: 107 });
  check('the phone shows who wrote', push.title === 'KTC Hub · message from Dana' && push.kind === 'chat_line' && push.url === '/?chat=' + CHAT && push.tag === 'chat-' + CHAT && push.line === 107);
  check('never as urgent, and nothing of what was written is in it', push.urgent === false && JSON.stringify(CH.chatPush(CHAT, 'Dana', { line: 1 })).indexOf(SECRET) < 0 && Object.keys(push).sort().join(',') === 'body,id,kind,line,tag,title,urgent,url');
  check('a reply to a team message says so', CH.chatPush(CHAT, 'Sam', { reply: true, line: 1 }).title === 'KTC Hub · Sam replied to your message');
  check('a group says it is a group', CH.chatPush(CHAT, 'Sam', { group: true, line: 1 }).title === 'KTC Hub · message from Sam (group)');
  check('a name with odd characters or a very long one is tamed', CH.chatPush(CHAT, 'Da\nna' + new Array(80).join('x'), {}).title.length <= 'KTC Hub · message from '.length + 40);
  check('the conversation is named after the others', CH.chatTitle({ people: [DANA, SAM] }, DANA, nameOf) === 'Sam' && CH.chatTitle({ people: [DANA, SAM, LEE, KIM] }, DANA, nameOf) === 'Sam, Lee, Kim' && CH.chatTitle({ people: [DANA, GONE] }, DANA, nameOf) === 'Someone');
  check('more than two people is a group', CH.isGroup({ people: [DANA, SAM, LEE] }) && !CH.isGroup({ people: [DANA, SAM] }));

  var L = function (id, who, x) { return Object.assign({ id: id, chat_id: CHAT, person_id: who, kind: 'text', body: 'line ' + id, at: iso(T0 + id * 1000) }, x || {}); };
  var merged = CH.mergeLines([L(101, DANA), L(103, DANA)], [L(102, SAM), L(103, DANA), L(104, SAM)]);
  check('lines read again join the ones on screen: each once, in the order written', merged.map(function (l) { return l.id; }).join(',') === '101,102,103,104');
  check('the newest line on screen is what "I have read up to here" says', CH.newestLine(merged) === 104 && CH.newestLine([]) === 0);

  var t1 = CH.lineTicks(L(101, DANA), [mem(DANA), mem(SAM)], DANA);
  check('my line, nothing known yet: sent', t1.state === 'sent' && CH.tickWords(t1) === '✓ sent');
  var t2 = CH.lineTicks(L(101, DANA), [mem(DANA), mem(SAM, { rang_line_id: 101, rang_ok: true })], DANA);
  check('their phone took the alert: on the phone', t2.state === 'phone' && CH.tickWords(t2) === '✓ sent  ✓ on the phone');
  var t3 = CH.lineTicks(L(101, DANA), [mem(DANA), mem(SAM, { rang_line_id: 101, rang_ok: false })], DANA);
  check('rung in the Hub only (no phone took it): still just sent', t3.state === 'sent');
  var t4 = CH.lineTicks(L(101, DANA), [mem(DANA), mem(SAM, { read_line_id: 101, read_at: iso(T0 + 60000) })], DANA);
  check('they read it: opened, with the time', t4.state === 'opened' && t4.at === iso(T0 + 60000) && CH.tickWords(t4, function () { return '2:06 PM'; }) === '✓ sent  ✓ opened 2:06 PM');
  var t5 = CH.lineTicks(L(101, DANA), [mem(DANA), mem(SAM, { read_line_id: 104, read_at: iso(T0 + 90000) })], DANA);
  check('an older line they read shows opened without a time (the time belongs to the newest line read)', t5.state === 'opened' && t5.at === null && CH.tickWords(t5) === '✓ sent  ✓ opened');
  var t6 = CH.lineTicks(L(103, DANA), [mem(DANA), mem(SAM, { read_line_id: 103 }), mem(LEE, { read_line_id: 101 }), mem(KIM)], DANA);
  check('a group: opened only when everybody read it; until then it says by how many', t6.state === 'sent' && t6.opened === 1 && t6.of === 3 && CH.tickWords(t6) === '✓ sent  ✓ opened by 1 of 3');
  check('a line of somebody else has no "everybody read it" from me alone', CH.lineTicks(L(101, SAM), [mem(DANA), mem(SAM)], SAM).state === 'sent');

  var rows = CH.chatRows([
    { id: 'c1', people: [DANA, SAM], closed_at: null, last_line_id: 105, last_line_at: iso(T0 + 1000) },
    { id: 'c2', people: [DANA, LEE], closed_at: null, last_line_id: 108, last_line_at: iso(T0 + 5000) },
    { id: 'c3', people: [DANA, KIM], closed_at: iso(T0 - 90000), closed_by: DANA, last_line_id: 90, last_line_at: iso(T0 - 99000) },
    { id: 'c4', people: [DANA, BOSS], closed_at: iso(T0 - 1000), closed_by: BOSS, last_line_id: 95, last_line_at: iso(T0 - 2000) },
    { id: 'c5', people: [SAM, LEE], closed_at: null, last_line_id: 99, last_line_at: iso(T0 + 9000) }],
  [{ chat_id: 'c1', read_line_id: 101 }, { chat_id: 'c2', read_line_id: 108 }],
  [{ id: 105, chat_id: 'c1', person_id: SAM, kind: 'text', body: 'Will   do.', at: iso(T0 + 1000) }], { c1: 2 }, DANA);
  check('the list: open ones first, something new on top; closed ones below, the last closed first', rows.map(function (r) { return r.id; }).join(',') === 'c1,c2,c4,c3');
  check('a conversation I am not in is never in my list', rows.every(function (r) { return r.id !== 'c5'; }));
  check('each line of the list has the newest line and how many are new', rows[0].fresh === 2 && rows[0].last.text === 'Will do.' && rows[1].fresh === 0 && rows[0].open === true && rows[2].open === false);
  check('the number on the Messages tab counts conversations with something new', CH.chatsWithNew(rows) === 1 && CH.chatsWithNew([]) === 0);
  check('an open conversation is looked at every 4 seconds, every 10 once it went quiet for 2 minutes', CH.lookEvery(T0, T0 + 5000) === 4000 && CH.lookEvery(T0, T0 + 121000) === 10000 && CH.CHAT_LOOK_MS === 4000 && CH.CHAT_LOOK_SLOW_MS === 10000);
  check('at the screen = the Hub shows and it was touched in the last two minutes', CH.isHere(true, T0, T0 + 60000) === true && CH.isHere(true, T0, T0 + 120000) === false && CH.isHere(false, T0, T0 + 1000) === false && CH.isHere(true, 0, T0) === false && CH.CHAT_IDLE_MS === 120000);
  check('a conversation whose person is away is looked at only every 30 seconds', CH.lookEvery(T0, T0 + 5000, T0 - 130000) === 30000 && CH.lookEvery(T0, T0 + 5000, T0) === 4000 && CH.CHAT_LOOK_AWAY_MS === 30000);
  check('who may reply to a team message: a person it was sent to, never its sender, only while it is active',
    CH.replyRefused({ id: 7, posted_by: BOSS, target_user: null, active: true }, SAM) === '' && CH.replyRefused({ id: 7, posted_by: BOSS, target_user: SAM, active: true }, SAM) === '' &&
    CH.replyRefused({ id: 7, posted_by: BOSS, target_user: LEE, active: true }, SAM) === 'not_yours' && CH.replyRefused({ id: 7, posted_by: BOSS, active: true }, BOSS) === 'own' &&
    CH.replyRefused({ id: 7, posted_by: BOSS, active: false }, SAM) === 'gone' && CH.replyRefused(null, SAM) === 'gone' && CH.replyRefused({ id: 7, posted_by: null, active: true }, SAM) === 'no_sender');

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n2. A new line as an alert');
  check('the Hub names it by the conversation', PA.alertSubject(push) === 'CHAT:' + CHAT && PA.alertSubject(Object.assign({}, push, { url: '/?chat=nope' })) === '');
  check('its link opens the conversation, and only a real one', PA.alertOpens('/?chat=' + CHAT) === '/?chat=' + CHAT && PA.alertOpens('/?chat=' + CHAT.toUpperCase()) === '/?chat=' + CHAT && PA.alertOpens('/?chat=1') === '' && PA.alertOpens('/?chat=' + CHAT + '&x=1') === '');
  check('it is completed by reading, not by opening', PA.alertCloses('chat_line') === 'read' && PA.ALERT_DONE.read === 'Read');
  var alertRows = PA.alertLines(push, [SAM, LEE], [{ user_id: SAM, ok: true, label: 'iPhone' }], DANA, T0, 'abc');
  var rangSam = alertRows.filter(function (r) { return r.kind === 'rang' && r.person_id === SAM; })[0];
  check('the history line says which written line it rang for', rangSam && rangSam.data.line === 107 && rangSam.subject === 'CHAT:' + CHAT && rangSam.data.url === '/?chat=' + CHAT);
  check('and still nothing of what was written', JSON.stringify(alertRows).indexOf('line 10') < 0 && rangSam.data.title === 'KTC Hub · message from Dana');
  var tk = PA.alertLines(PA.ticketPush('assigned', { id: CHAT, ticket_number: 'TKT-0412' }, 'Dana'), [SAM], [], DANA, T0, 'abc');
  check('the history line of every other alert is as it was (no line number in it)', tk.length === 1 && !('line' in tk[0].data));
  var ev = function (id, kind, data, at) { return { id: id, subject: 'CHAT:' + CHAT, kind: kind, person_id: SAM, data: data || {}, at: iso(at || T0) }; };
  var mine = PA.myAlertList([ev(1, 'rang', rangSam.data, T0)], SAM);
  check('in my alerts it carries that line number, and waits', mine.length === 1 && mine[0].line === 107 && mine[0].what === 'chat_line' && !mine[0].done_at && mine[0].url === '/?chat=' + CHAT);
  check('it pops up like every other alert', PA.alertsToPop(mine, { nowMs: T0 }).length === 1);
  var settled = PA.settleAlerts(mine, { chats: [{ chat_id: CHAT, read_line_id: 106, read_at: iso(T0 + 1000) }] });
  check('read, but not as far as that line: it still waits', !settled[0].done_at);
  settled = PA.settleAlerts(mine, { chats: [{ chat_id: CHAT, read_line_id: 107, read_at: iso(T0 + 5000) }] });
  check('read up to that line: completed, "Read", at the time it was read', settled[0].done_at === iso(T0 + 5000) && settled[0].done_how === 'Read');
  check('nothing known about the conversation: it waits', !PA.settleAlerts(mine, {})[0].done_at && !PA.settleAlerts(mine, { chats: [{ chat_id: 'other', read_line_id: 999 }] })[0].done_at);
  var opened = PA.myAlertList([ev(1, 'rang', rangSam.data, T0), ev(2, 'opened', { via: 'hub', rang: 1 }, T0 + 2000)], SAM);
  check('opening it alone does not complete it; the line under it says why', !!opened[0].opened_at && !opened[0].done_at && PA.alertWaitWords('chat_line') === 'You opened it. It still has lines you have not read.');
  check('a completed one never pops up', PA.alertsToPop(settled, { nowMs: T0 }).length === 0);
  check('the other alerts close as before', PA.alertCloses('ticket_assigned') === 'open' && PA.alertCloses('wire_sign_1') === 'sign' && PA.alertCloses('preload_ask') === 'answer' && PA.alertCloses('team_message') === 'ack' && PA.alertCloses('test') === 'now');

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n3. The server (the real code, a pretend database, pretend phones)');
  var db = makeDb(); sent = [];
  var r = await CS.startChat(db, DANA, [SAM], '  ' + SECRET + '  ', null, ENV, T0);
  var chat = db.tables.hub_chats[0];
  check('Dana starts a conversation with Sam: one conversation, the two of them, sorted, with their fingerprint', r.ok && r.existed === false && db.tables.hub_chats.length === 1 && JSON.stringify(chat.people) === JSON.stringify([DANA, SAM]) && chat.people_key === CS.peopleKey([DANA, SAM]) && chat.started_by === DANA && chat.about_message === null && r.id === chat.id);
  check('each of them has a member line', db.tables.hub_chat_members.length === 2 && !!db.member(chat.id, DANA) && !!db.member(chat.id, SAM));
  var first = db.lines(chat.id)[0];
  check('the first line is saved as typed, by Dana', db.lines(chat.id).length === 1 && first.body === SECRET && first.person_id === DANA && first.kind === 'text' && r.line.id === first.id);
  check('the conversation notes its newest line', chat.last_line_id === first.id);
  check('Dana has read her own line', db.member(chat.id, DANA).read_line_id === first.id);
  check('Sam\'s phone rang once', sent.length === 1 && r.rang.people === 1 && r.rang.delivered === 1);
  var ringSam = db.rings(SAM);
  check('the alert is written down for Sam: who wrote, the link to the conversation, the line it rang for', ringSam.length === 1 && ringSam[0].subject === 'CHAT:' + chat.id && ringSam[0].data.title === 'KTC Hub · message from Dana' && ringSam[0].data.url === '/?chat=' + chat.id && ringSam[0].data.line === first.id && ringSam[0].actor_id === DANA);
  check('nothing of what was typed left the conversation table', JSON.stringify(db.tables.hub_loop_events).indexOf(SECRET) < 0 && JSON.stringify(db.tables.hub_loop_events).indexOf('truck') < 0);
  check('Sam\'s member line says he was rung for that line and a phone took it', db.member(chat.id, SAM).rang_line_id === first.id && db.member(chat.id, SAM).rang_ok === true && db.member(chat.id, DANA).rang_line_id === 0);
  check('Dana herself was not rung', db.rings(DANA).length === 0);

  sent = [];
  r = await CS.sayInChat(db, DANA, chat.id, 'Second line', ENV, T0 + 5000);
  check('a second line while Sam has not read: saved, and Sam is not rung again', r.ok && db.lines(chat.id).length === 2 && sent.length === 0 && db.rings(SAM).length === 1 && r.rang.people === 0);
  var second = r.line;

  // Sam's alert, as the Hub lists it for him
  var samAlerts = await SRV.myAlerts(db, SAM, T0 + 6000);
  check('Sam\'s alert waits for him (the Hub read how far he has read)', samAlerts.ok && samAlerts.list.length === 1 && !samAlerts.list[0].done_at && samAlerts.list[0].what === 'chat_line');

  var o = await CS.openChat(db, SAM, chat.id);
  check('Sam opens it: both lines, in order, and both members', o.ok && o.lines.map(function (l) { return l.body; }).join('|') === SECRET + '|Second line' && o.members.length === 2 && o.more === false && o.about === null);
  check('opening writes nothing', db.member(chat.id, SAM).read_line_id === 0 && db.member(chat.id, SAM).seen_at === null);
  var k = await CS.lookChat(db, SAM, chat.id, second.id, true, T0 + 7000);
  check('his screen says "I read up to the second line, and it is on my screen": both are noted', k.ok && db.member(chat.id, SAM).read_line_id === second.id && db.member(chat.id, SAM).read_at === iso(T0 + 7000) && db.member(chat.id, SAM).seen_at === iso(T0 + 7000));
  check('the look answers the newest lines and how far everybody read', k.lines.length === 2 && k.members.filter(function (m) { return m.person_id === SAM; })[0].read_line_id === second.id);
  samAlerts = await SRV.myAlerts(db, SAM, T0 + 8000);
  check('now his alert is completed: "Read"', samAlerts.list.length === 1 && samAlerts.list[0].done_how === 'Read' && !!samAlerts.list[0].done_at);
  check('Dana sees it under her lines: opened', CH.lineTicks(second, k.members, DANA).state === 'opened' && CH.lineTicks(first, k.members, DANA).state === 'opened');

  sent = [];
  r = await CS.sayInChat(db, DANA, chat.id, 'Third line', ENV, T0 + 12000);
  check('Sam has the conversation on screen (he looked 5 seconds ago): the third line does not ring him', r.ok && sent.length === 0 && db.rings(SAM).length === 1);
  r = await CS.sayInChat(db, SAM, chat.id, 'Yes, at 1:40.', ENV, T0 + 13000);
  check('Sam answers: Dana, who is not looking, gets no phone ring (she has no phone) but the alert is written down for her', r.ok && sent.length === 0 && db.rings(DANA).length === 1 && db.rings(DANA)[0].data.title === 'KTC Hub · message from Sam' && db.member(chat.id, DANA).rang_ok === false);
  var fourth = r.line;
  k = await CS.lookChat(db, SAM, chat.id, 999999, false, T0 + 14000);
  check('"I read up to line 999999" never goes further than what was written', db.member(chat.id, SAM).read_line_id === fourth.id);
  var before = db.member(chat.id, SAM).read_line_id;
  await CS.lookChat(db, SAM, chat.id, first.id, false, T0 + 15000);
  check('and reading never moves back', db.member(chat.id, SAM).read_line_id === before);
  await CS.lookChat(db, SAM, chat.id, 'abc', false, T0 + 15500);
  check('junk in place of a line number changes nothing', db.member(chat.id, SAM).read_line_id === before);

  // leaving
  await CS.lookChat(db, SAM, chat.id, fourth.id, true, T0 + 16000);
  check('Sam has it on screen again', db.member(chat.id, SAM).seen_at === iso(T0 + 16000));
  var left = await CS.leaveChat(db, SAM, chat.id);
  check('Sam closes it: "no longer on my screen" is noted, and nothing else on his line changes', left.ok && db.member(chat.id, SAM).seen_at === null && db.member(chat.id, SAM).read_line_id === fourth.id);
  sent = [];
  r = await CS.sayInChat(db, DANA, chat.id, 'Right after he closed it', ENV, T0 + 17000);
  check('one second later Dana writes: Sam\'s phone rings (he is not looking any more)', r.ok && sent.length === 1 && db.rings(SAM).length === 2 && db.rings(SAM)[1].data.line === r.line.id);
  check('writing does not count as "on my screen" for the writer', db.member(chat.id, DANA).seen_at === null);
  // leaving with a line that nobody read (it came while the conversation was on his screen, so his phone was kept quiet)
  var lv = makeDb(); var lc = await CS.startChat(lv, DANA, [SAM], 'the first line', null, ENV, T0 + 17000);
  await CS.lookChat(lv, SAM, lc.id, lc.line.id, true, T0 + 18000); sent = [];
  var quiet = await CS.sayInChat(lv, DANA, lc.id, 'Written just as he walked off', ENV, T0 + 19000);
  check('it is on his screen: his phone stays quiet', quiet.ok && sent.length === 0);
  var ringsBefore = lv.rings(SAM).length;
  var gone = await CS.leaveChat(lv, SAM, lc.id, lc.line.id, ENV, T0 + 20000);
  check('he leaves without having read it: his own phone rings for it now, with who wrote and never what', gone.ok && sent.length === 1 && lv.rings(SAM).length === ringsBefore + 1 && lv.rings(SAM)[ringsBefore].data.line === quiet.line.id && lv.rings(SAM)[ringsBefore].data.title === 'KTC Hub · message from Dana' && JSON.stringify(lv.rings(SAM)).indexOf('walked off') < 0);
  check('it is not called read, and Dana sees that his phone took it', lv.member(lc.id, SAM).read_line_id === lc.line.id && CH.lineTicks(quiet.line, lv.tables.hub_chat_members.filter(function (m) { return m.chat_id === lc.id; }), DANA).state === 'phone');
  await CS.leaveChat(lv, SAM, lc.id, lc.line.id, ENV, T0 + 21000);
  check('leaving again does not ring again', sent.length === 1);
  await CS.lookChat(lv, SAM, lc.id, quiet.line.id, true, T0 + 22000); sent = [];
  var q2 = await CS.sayInChat(lv, DANA, lc.id, 'He sees this one', ENV, T0 + 23000);
  await CS.leaveChat(lv, SAM, lc.id, q2.line.id, ENV, T0 + 24000);
  check('he saw it and closes: it is read, and nothing rings', sent.length === 0 && lv.member(lc.id, SAM).read_line_id === q2.line.id && lv.member(lc.id, SAM).seen_at === null);
  await CS.leaveChat(lv, SAM, lc.id, 999999, ENV, T0 + 25000); await CS.leaveChat(lv, SAM, lc.id, 'abc', ENV, T0 + 25000);
  check('leaving never reads further than what was written, and junk changes nothing', lv.member(lc.id, SAM).read_line_id === q2.line.id);
  await CS.leaveChat(lv, DANA, lc.id, 0, ENV, T0 + 26000);
  check('my own unread lines never ring me', sent.length === 0);

  // somebody who left the company
  var ex = makeDb(); sent = [];
  var g1 = await CS.startChat(ex, DANA, [SAM, BOSS], 'for both', null, ENV, T0);
  ex.tables.users.filter(function (u) { return u.id === SAM; })[0].active = false; sent = [];
  ex.tables.hub_chat_members.forEach(function (m) { m.read_line_id = g1.line.id; });
  var g2 = await CS.sayInChat(ex, DANA, g1.id, 'Sam has left meanwhile', ENV, T0 + 60000);
  check('a person who is no longer active is not rung; the others are', g2.ok && ex.rings(SAM).length === 1 && ex.rings(BOSS).length === 2 && sent.length === 1);
  ex.tables.users.filter(function (u) { return u.id === BOSS; })[0].active = false; sent = []; var linesBefore = ex.tables.hub_chat_lines.length;
  var g3 = await CS.sayInChat(ex, DANA, g1.id, 'anybody?', ENV, T0 + 120000);
  check('nobody else in it is active: the line is refused and nothing is written', g3.ok === false && g3.why === 'nobody_left' && ex.tables.hub_chat_lines.length === linesBefore && sent.length === 0);
  ex.failOn['users:select'] = true; ex.tables.hub_chat_members.forEach(function (m) { m.read_line_id = ex.lineId; m.seen_at = null; m.rang_line_id = 0; });
  var g4 = await CS.sayInChat(ex, DANA, g1.id, 'the list of people cannot be read', ENV, T0 + 180000);
  check('the list of people cannot be read: the line is taken and rings (an alert is not lost to a read that failed)', g4.ok && ex.rings(BOSS).length === 3);
  check('a person who is not in a conversation cannot "leave" it either', (await CS.leaveChat(db, LEE, chat.id)).why === 'not_yours' && (await CS.leaveChat(db, SAM, 'junk')).why === 'not_yours');

  // a person who is not in it
  var snapshot = JSON.stringify(db.tables.hub_chat_lines) + JSON.stringify(db.tables.hub_chat_members) + JSON.stringify(db.tables.hub_chats);
  var no1 = await CS.openChat(db, LEE, chat.id); var no2 = await CS.lookChat(db, LEE, chat.id, 999, true, T0); var no3 = await CS.sayInChat(db, LEE, chat.id, 'let me in', ENV, T0); var no4 = await CS.closeChat(db, LEE, chat.id, T0);
  check('Lee is not in it: she cannot open, look, write or close', [no1, no2, no3, no4].every(function (x) { return x.ok === false && x.why === 'not_yours'; }));
  check('and nothing was read out to her or changed', !no1.lines && !no2.lines && snapshot === JSON.stringify(db.tables.hub_chat_lines) + JSON.stringify(db.tables.hub_chat_members) + JSON.stringify(db.tables.hub_chats));
  var no5 = await CS.openChat(db, SAM, 'not-an-id'); var no6 = await CS.openChat(db, SAM, '99999999-9999-4999-8999-999999999999'); var no7 = await CS.openChat(db, '', chat.id);
  check('a conversation that does not exist answers the same as one that is not yours', [no5, no6, no7].every(function (x) { return x.ok === false && x.why === 'not_yours'; }));

  // start again with the same people
  r = await CS.startChat(db, SAM, [DANA], 'Same people, from Sam', null, ENV, T0 + 20000);
  check('the same two people starting again use their open conversation (no second one)', r.ok && r.existed === true && r.id === chat.id && db.tables.hub_chats.length === 1 && db.lines(chat.id).length === 6);

  // refusals at the start
  var n0 = db.tables.hub_chats.length; var l0 = db.tables.hub_chat_lines.length;
  var bad = [await CS.startChat(db, DANA, [], 'hi', null, ENV, T0), await CS.startChat(db, DANA, [DANA], 'hi', null, ENV, T0), await CS.startChat(db, DANA, [SAM], '   ', null, ENV, T0),
    await CS.startChat(db, DANA, [GONE], 'hi', null, ENV, T0), await CS.startChat(db, DANA, ['99999999-9999-4999-8999-999999999999'], 'hi', null, ENV, T0), await CS.startChat(db, '', [SAM], 'hi', null, ENV, T0)];
  check('refused, with the reason: nobody picked, only myself, nothing typed, a person who left, a person who does not exist, nobody signed in',
    bad.map(function (x) { return x.ok + ':' + x.why; }).join(' ') === 'false:nobody false:nobody false:empty false:inactive false:inactive false:bad');
  var many = []; for (var i = 0; i < 31; i++) { many.push('00000000-0000-4000-8000-' + ('000000000000' + i).slice(-12)); }
  check('more than 30 other people is refused', (await CS.startChat(db, DANA, many, 'hi', null, ENV, T0)).why === 'too_many' && CH.CHAT_MAX_OTHERS === 30);
  check('and none of those wrote anything', db.tables.hub_chats.length === n0 && db.tables.hub_chat_lines.length === l0);

  // a group
  sent = [];
  r = await CS.startChat(db, BOSS, [SAM, LEE, KIM], 'Count is at 4 PM', null, ENV, T0 + 30000);
  var group = db.tables.hub_chats[1];
  check('Boss starts a group with three people: one conversation of four, four member lines', r.ok && group && group.people.length === 4 && db.tables.hub_chat_members.filter(function (m) { return m.chat_id === group.id; }).length === 4);
  check('all three are alerted (one has a phone); the alert says it is a group', db.rings(LEE).length === 1 && db.rings(KIM).length === 1 && db.rings(SAM).length === 3 && sent.length === 1 && db.rings(LEE)[0].data.title === 'KTC Hub · message from Boss (group)');
  check('who has a phone shows "on the phone"; who has none does not', db.member(group.id, SAM).rang_ok === true && db.member(group.id, LEE).rang_ok === false && db.member(group.id, LEE).rang_line_id === r.line.id);
  r = await CS.startChat(db, KIM, [LEE, SAM, BOSS], 'From Kim, same four', null, ENV, T0 + 31000);
  check('the same four in another order, started by another of them: the same conversation', r.ok && r.existed === true && r.id === group.id && db.tables.hub_chats.length === 2);

  // close and reopen
  var c = await CS.closeChat(db, SAM, chat.id, T0 + 40000);
  var lastLine = db.lines(chat.id)[db.lines(chat.id).length - 1];
  check('Sam closes the first conversation: marked closed by him, with a "closed" line', c.ok && c.already === false && chat.closed_at === iso(T0 + 40000) && chat.closed_by === SAM && lastLine.kind === 'closed' && lastLine.person_id === SAM);
  check('every line is still there', db.lines(chat.id).filter(function (l) { return l.kind === 'text'; }).length === 6);
  check('the "closed" line is not a new message for anybody', chat.last_line_id !== lastLine.id);
  c = await CS.closeChat(db, DANA, chat.id, T0 + 41000);
  check('closing it again changes nothing', c.ok && c.already === true && chat.closed_by === SAM && db.lines(chat.id).filter(function (l) { return l.kind === 'closed'; }).length === 1);
  o = await CS.openChat(db, DANA, chat.id);
  check('a closed conversation can still be read', o.ok && o.lines.length === 7 && !!o.chat.closed_at);
  r = await CS.sayInChat(db, DANA, chat.id, 'One more thing', ENV, T0 + 50000);
  var kinds = db.lines(chat.id).map(function (l) { return l.kind; }).join(',');
  check('writing in it opens it again: a "reopened" line, then the new line', r.ok && r.reopened === true && chat.closed_at === null && chat.closed_by === null && /closed,reopened,text$/.test(kinds));

  // closed, and the same people already have another open one
  await CS.closeChat(db, DANA, chat.id, T0 + 60000);
  r = await CS.startChat(db, DANA, [SAM], 'A fresh conversation', null, ENV, T0 + 61000);
  var fresh = db.tables.hub_chats[2];
  check('with the old one closed, the same two people get a new conversation', r.ok && r.existed === false && fresh && fresh.id !== chat.id && db.tables.hub_chats.length === 3);
  var linesBefore = db.tables.hub_chat_lines.length;
  r = await CS.sayInChat(db, SAM, chat.id, 'Writing in the old one', ENV, T0 + 62000);
  check('writing in the old closed one is refused and points at the open one; nothing is written', r.ok === false && r.why === 'other_open' && r.other === fresh.id && db.tables.hub_chat_lines.length === linesBefore && !!chat.closed_at);

  // reply to a team message
  db.tables.announcements = [{ id: 71, title: 'Count on Friday', body: 'Everybody at 4 PM.', posted_by: BOSS, target_user: null, active: true, created_at: iso(T0) },
    { id: 72, title: 'For Lee only', body: '', posted_by: BOSS, target_user: LEE, active: true, created_at: iso(T0) },
    { id: 73, title: 'Old', body: '', posted_by: BOSS, target_user: null, active: false, created_at: iso(T0) }];
  sent = [];
  r = await CS.replyToMessage(db, DANA, 71, 'I will be there.', ENV, T0 + 70000);
  var aboutChat = db.tables.hub_chats[3];
  check('Dana replies to Boss\'s team message: a conversation of the two of them, about that message', r.ok && aboutChat && aboutChat.about_message === '71' && JSON.stringify(aboutChat.people) === JSON.stringify([DANA, BOSS]) && db.lines(aboutChat.id)[0].body === 'I will be there.');
  check('Boss is alerted that Dana replied (his phone rang)', sent.length === 1 && db.rings(BOSS).filter(function (e) { return e.subject === 'CHAT:' + aboutChat.id; })[0].data.title === 'KTC Hub · Dana replied to your message');
  o = await CS.openChat(db, BOSS, aboutChat.id);
  check('Boss opens it and sees which message it answers', o.ok && o.about && o.about.title === 'Count on Friday' && o.about.body === 'Everybody at 4 PM.' && o.about.posted_by === BOSS);
  r = await CS.replyToMessage(db, DANA, 71, 'And I bring the list.', ENV, T0 + 71000);
  check('a second reply to the same message goes into the same conversation', r.ok && r.existed === true && r.id === aboutChat.id && db.tables.hub_chats.length === 4);
  r = await CS.replyToMessage(db, SAM, 71, 'Me too.', ENV, T0 + 72000);
  check('Sam\'s reply to the same message is his own conversation with Boss (Dana does not see it)', r.ok && r.id !== aboutChat.id && db.tables.hub_chats.length === 5 && !CH.isMember(db.tables.hub_chats[4], DANA));
  var refusals = [await CS.replyToMessage(db, BOSS, 71, 'to myself', ENV, T0), await CS.replyToMessage(db, DANA, 72, 'not mine', ENV, T0), await CS.replyToMessage(db, DANA, 73, 'too late', ENV, T0),
    await CS.replyToMessage(db, DANA, 999, 'none', ENV, T0), await CS.replyToMessage(db, DANA, 71, '  ', ENV, T0), await CS.replyToMessage(db, DANA, '', 'x', ENV, T0)];
  check('refused: my own message, a message sent to somebody else, one that is no longer active, one that does not exist, an empty reply, no message named',
    refusals.map(function (x) { return x.ok + ':' + x.why; }).join(' ') === 'false:own false:not_yours false:gone false:gone false:empty false:bad' && db.tables.hub_chats.length === 5);

  // the list
  var list = await CS.myChats(db, DANA);
  check('Dana\'s list: her open conversations first, the closed one below; never one she is not in', list.ok && list.ready && list.list.length === 3 && list.list[list.list.length - 1].id === chat.id && list.list.every(function (x) { return CH.isMember(x, DANA); }));
  var freshRow = list.list.filter(function (x) { return x.id === fresh.id; })[0];
  check('her own lines are never "new" for her', freshRow && freshRow.fresh === 0 && freshRow.last.text === 'A fresh conversation');
  var samList = await CS.myChats(db, SAM);
  var samFresh = samList.list.filter(function (x) { return x.id === fresh.id; })[0];
  check('for Sam that conversation has 1 new line, and it is on top of his list', samFresh && samFresh.fresh === 1 && samList.list[0].fresh > 0);
  check('a person in no conversation gets an empty list', (await CS.myChats(db, GONE)).list.length === 0 && (await CS.myChats(db, '')).ok === false);

  // earlier lines
  var long = makeDb();
  r = await CS.startChat(long, DANA, [SAM], 'line 0', null, {}, T0);
  for (var j = 1; j < 130; j++) { await CS.sayInChat(long, j % 2 ? SAM : DANA, r.id, 'line ' + j, {}, T0 + j * 1000); }
  o = await CS.openChat(long, DANA, r.id);
  check('a long conversation opens on its newest 100 lines, in order, and says there are earlier ones', o.ok && o.lines.length === 100 && o.lines[0].body === 'line 30' && o.lines[99].body === 'line 129' && o.more === true);
  var earlier = await CS.openChat(long, DANA, r.id, o.lines[0].id);
  check('"Earlier lines" brings the ones before, and then there are no more', earlier.ok && earlier.lines.length === 30 && earlier.lines[0].body === 'line 0' && earlier.lines[29].body === 'line 29' && earlier.more === false);
  k = await CS.lookChat(long, DANA, r.id, 0, false, T0);
  check('each look brings the newest 30 lines again', k.ok && k.lines.length === 30 && k.lines[29].body === 'line 129' && CH.CHAT_TAIL === 30);
  check('with no alert keys set, lines are still saved and nobody is rung', long.tables.hub_loop_events.length === 0 && long.member(r.id, SAM).rang_line_id === 0);

  // nothing changed or deleted
  check('no written line was ever changed, and nothing was ever deleted', db.forbidden.length === 0 && long.forbidden.length === 0 &&
    db.calls.every(function (x) { return x.op !== 'delete' && !(x.table === 'hub_chat_lines' && x.op === 'update'); }));
  var src = rd('src/lib/chats-server.js');
  check('the server code has no delete at all, and never updates a line', src.indexOf('.delete(') < 0 && !/from\(CHAT_LINES\)\.update/.test(src) && !/from\(CHAT_LINES\)\.upsert/.test(src));
  check('every call first checks the Hub\'s own record that this person is in the conversation', (src.match(/await myChat\(db, me, chatId\)/g) || []).length === 9 && /if \(!chat \|\| !isMember\(chat, me\)\) \{ return \{ chat: null, error: null \}; \}/.test(src));

  // written without having seen what came before it (found by the second developer's review, 23 Dec): it is not called read
  var un = makeDb(); r = await CS.startChat(un, DANA, [SAM], 'first', null, ENV, T0); var uc = r.id;
  var su = await CS.sayInChat(un, SAM, uc, 'Sam wrote this, Dana never saw it', ENV, T0 + 1000);
  r = await CS.startChat(un, DANA, [SAM], 'a new conversation with Sam', null, ENV, T0 + 2000);
  var ticksOfSam = function () { return CH.lineTicks(su.line, un.tables.hub_chat_members.filter(function (m) { return m.chat_id === uc; }), SAM).state; };
  check('starting a conversation that exists already: a line she never saw stays unread, and Sam does not see "opened"', r.ok && r.existed && un.member(uc, DANA).read_line_id < su.line.id && ticksOfSam() !== 'opened', [un.member(uc, DANA).read_line_id, su.line.id, ticksOfSam()]);
  list = await CS.myChats(un, DANA);
  check('and her list still says there is something new', list.list[0].fresh === 1, list.list[0]);
  r = await CS.sayInChat(un, DANA, uc, 'one more', ENV, T0 + 3000, { seen: su.line.id - 1 });
  check('a line written while his line had not reached her screen yet: the same', r.ok && un.member(uc, DANA).read_line_id < su.line.id);
  r = await CS.sayInChat(un, DANA, uc, 'now I saw it', ENV, T0 + 4000, { seen: su.line.id });
  check('written with his line on her screen: read, and so is her own line', un.member(uc, DANA).read_line_id === r.line.id && ticksOfSam() === 'opened', [un.member(uc, DANA).read_line_id, r.line.id, ticksOfSam()]);
  var ps = await CS.sayInChat(un, SAM, uc, 'Sam again', ENV, T0 + 5000);
  r = await CS.sayInChat(un, DANA, uc, 'junk seen', ENV, T0 + 6000, { seen: 'abc' });
  check('junk in place of a line number reads nothing', un.member(uc, DANA).read_line_id < ps.line.id);

  // the newest line of a conversation could not be noted: the lists would miss it
  var nl = makeDb(); nl.failOn['hub_chats:update'] = true; sent = [];
  r = await CS.startChat(nl, DANA, [SAM], 'first line', null, ENV, T0, { key: 'kkkkkkkkkkkkkkkk' });
  check('it is not called sent when the lists could not be told', r.ok === false && r.why === 'unlisted' && nl.tables.hub_chat_lines.length === 1, r);
  delete nl.failOn['hub_chats:update'];
  r = await CS.startChat(nl, DANA, [SAM], 'first line', null, ENV, T0 + 1000, { key: 'kkkkkkkkkkkkkkkk' });
  var la = await CS.myChats(nl, DANA), lb = await CS.myChats(nl, SAM);
  check('the same send again: saved once, noted now, and the conversation is in both lists', r.ok && nl.tables.hub_chat_lines.length === 1 && nl.tables.hub_chats[0].last_line_id === r.line.id && la.list.length === 1 && lb.list.length === 1 && lb.list[0].fresh === 1, [r.ok, la.list.length, lb.list.length]);
  var once = makeDb(); var tries = 0; once.onCall = function (t, op) { if (t === 'hub_chats' && op === 'update') { tries++; once.failOn['hub_chats:update'] = tries === 1; } };
  r = await CS.startChat(once, DANA, [SAM], 'first line', null, ENV, T0);
  check('one failure is tried again at once: nobody notices', r.ok && once.tables.hub_chats[0].last_line_id === r.line.id, [r.ok, tries]);
  var lost = makeDb(); lost.failOn['hub_chats:update'] = true; await CS.startChat(lost, DANA, [SAM], 'never sent again', null, ENV, T0); delete lost.failOn['hub_chats:update'];
  lb = await CS.myChats(lost, SAM);
  check('nobody presses Send again: the next reading of a list notes it, and Sam sees it', lb.list.length === 1 && lb.list[0].fresh === 1 && lost.tables.hub_chats[0].last_line_id > 0, lb.list);
  lost.failOn['hub_chats:update'] = true; r = await CS.sayInChat(lost, DANA, lost.tables.hub_chats[0].id, 'the second', ENV, T0 + 5000); delete lost.failOn['hub_chats:update'];
  var hl = await CS.lookChat(lost, SAM, lost.tables.hub_chats[0].id, 0, false, T0 + 6000, 0); var newestSaved = lost.tables.hub_chat_lines[lost.tables.hub_chat_lines.length - 1].id;
  check('in a conversation that shows: the next look notes it', r.why === 'unlisted' && hl.ok && lost.tables.hub_chats[0].last_line_id === newestSaved, [lost.tables.hub_chats[0].last_line_id, newestSaved]);
  var bare = makeDb(); bare.failOn['hub_chat_lines:insert'] = true; await CS.startChat(bare, DANA, [SAM], 'x', null, ENV, T0); delete bare.failOn['hub_chat_lines:insert'];
  check('a conversation whose first line was never saved stays out of the list', (await CS.myChats(bare, SAM)).list.length === 0);
  // many empty ones in front of it, and a note that is behind without being empty
  var many = makeDb(); many.failOn['hub_chats:update'] = true; await CS.startChat(many, DANA, [SAM], 'saved, not noted', null, ENV, T0); delete many.failOn['hub_chats:update'];
  many.failOn['hub_chat_lines:insert'] = true; for (var mi = 0; mi < 5; mi++) { many.clock = T0 + 60000 * (mi + 1); await CS.startChat(many, DANA, [SAM, [LEE, KIM, BOSS][mi % 3]].concat(mi > 2 ? [[KIM, BOSS][mi - 3]] : []), 'x', null, ENV, T0 + 60000 * (mi + 1)); } delete many.failOn['hub_chat_lines:insert'];
  lb = await CS.myChats(many, SAM);
  check('five newer conversations without a line do not hide the one whose line was saved', many.tables.hub_chats.length === 6 && lb.list.length === 1 && lb.list[0].fresh === 1, [many.tables.hub_chats.length, lb.list.length]);
  var behind = makeDb(); r = await CS.startChat(behind, DANA, [SAM], 'line 1', null, ENV, T0); var bid = r.id; await CS.lookChat(behind, SAM, bid, r.line.id, false, T0 + 1000, 0);
  behind.failOn['hub_chats:update'] = true; var b2 = await CS.sayInChat(behind, DANA, bid, 'line 2', ENV, T0 + 2000); var stuck = await CS.myChats(behind, SAM); delete behind.failOn['hub_chats:update'];
  lb = await CS.myChats(behind, SAM); var top2 = behind.tables.hub_chat_lines[behind.tables.hub_chat_lines.length - 1].id;
  check('Sam had read line 1, and line 2 was saved but not noted: his list says 1 new, with line 2, also while the note still fails', b2.why === 'unlisted' && stuck.list[0].fresh === 1 && stuck.list[0].last.text === 'line 2' && lb.list[0].fresh === 1 && behind.tables.hub_chats[0].last_line_id === top2, [stuck.list[0], lb.list[0]]);
  // one very busy conversation does not hide a line that was not noted in a quiet one
  var busy = makeDb(); r = await CS.startChat(busy, KIM, [SAM], 'quiet 1', null, ENV, T0); var quiet = r.id; busy.failOn['hub_chats:update'] = true; await CS.sayInChat(busy, KIM, quiet, 'quiet 2', ENV, T0 + 1000); delete busy.failOn['hub_chats:update'];
  r = await CS.startChat(busy, DANA, [SAM], 'busy', null, ENV, T0 + 2000); for (mi = 0; mi < 260; mi++) { busy.tables.hub_chat_lines.push({ id: ++busy.lineId, chat_id: r.id, person_id: DANA, kind: 'text', body: 'b' + mi, at: iso(T0 + 3000 + mi) }); } busy.tables.hub_chats[1].last_line_id = busy.lineId;
  lb = await CS.myChats(busy, SAM);
  check('260 lines written in another conversation since: the quiet one still says 2 new, with its newest line', lb.list.length === 2 && lb.list.some(function (x) { return x.id === quiet && x.fresh === 2 && x.last.text === 'quiet 2'; }), lb.list);
  behind.calls = []; await CS.myChats(behind, SAM);
  check('nothing is written by a list when nothing is behind, and it stays a handful of small reads', behind.calls.every(function (c) { return c.op === 'select'; }) && behind.calls.length <= 10 && behind.calls.filter(function (c) { return c.table === 'hub_loop_events'; }).length <= 3, behind.calls.map(function (c) { return c.table + ':' + c.op; }));
  // the same send again, after it was read: no second ring
  var ag = makeDb(); ag.failOn['hub_chats:update'] = true; await CS.startChat(ag, DANA, [SAM], 'once', null, ENV, T0, { key: 'aaaaaaaaaaaaaaaa' }); delete ag.failOn['hub_chats:update'];
  var agId = ag.tables.hub_chats[0].id; await CS.lookChat(ag, SAM, agId, ag.tables.hub_chat_lines[0].id, false, T0 + 60000, 0); var before2 = ag.rings(SAM).length;
  r = await CS.startChat(ag, DANA, [SAM], 'once', null, ENV, T0 + 600000, { key: 'aaaaaaaaaaaaaaaa' });
  check('the same send again after Sam has read it: his phone does not ring a second time', r.ok && before2 === 1 && ag.rings(SAM).length === 1 && ag.tables.hub_chat_lines.length === 1, [r.ok, before2, ag.rings(SAM).length]);

  // a member line that could not be saved at the start is added later
  var heal = makeDb(); heal.failOn['hub_chat_members:upsert'] = true;
  r = await CS.startChat(heal, DANA, [SAM], 'first', null, ENV, T0);
  delete heal.failOn['hub_chat_members:upsert'];
  check('the member lines could not be saved when it started (a fault): the line is saved, nobody can be rung yet', r.ok === true && heal.tables.hub_chat_members.length === 0 && heal.tables.hub_chat_lines.length === 1 && heal.rings(SAM).length === 0, [r.ok, heal.tables.hub_chat_members.length, heal.rings(SAM).length]);
  r = await CS.sayInChat(heal, DANA, heal.tables.hub_chats[0].id, 'second', ENV, T0 + 1000);
  check('the next line adds them, and Sam is rung', r.ok && heal.tables.hub_chat_members.length === 2 && heal.rings(SAM).length >= 1);

  // a slow phone service never holds a line back
  var slow = makeDb(); hangPhones = true;
  var t0 = Date.now();
  r = await CS.sayInChat(slow, DANA, (await CS.startChat(slow, DANA, [LEE], 'to Lee', null, ENV, T0)).id, 'still saved', ENV, T0 + 1000, { waitMs: 60 });
  hangPhones = false;
  check('the phone service does not answer for Sam... the line is saved and the writer gets the answer anyway', r.ok && slow.lines(slow.tables.hub_chats[0].id).length === 2 && Date.now() - t0 < 5000);
  var slow2 = makeDb(); hangPhones = true;
  var started = await CS.startChat(slow2, DANA, [LEE], 'x', null, ENV, T0); // Lee has no phone: nothing hangs
  r = await Promise.race([CS.sayInChat(slow2, DANA, started.id, 'to a person with a phone', ENV, T0 + 1000, { waitMs: 60 }), new Promise(function (res) { setTimeout(function () { res('late'); }, 4000); })]);
  check('(the same with nobody to wait for)', r !== 'late' && r.ok);
  var slow3 = makeDb();
  started = await CS.startChat(slow3, DANA, [SAM], 'x', null, ENV, T0);
  await CS.lookChat(slow3, SAM, started.id, started.line.id, false, T0 + 500); // Sam read, so the next line rings him
  hangPhones = true;
  t0 = Date.now();
  r = await CS.sayInChat(slow3, DANA, started.id, 'Sam\'s phone hangs', ENV, T0 + 60000, { waitMs: 80 });
  hangPhones = false;
  check('a phone that never answers: after the wait the line is answered as saved, marked slow', r.ok && r.rang.slow === true && Date.now() - t0 < 3000 && slow3.lines(started.id).length === 2 && CS.CHAT_RING_WAIT_MS === 4000);

  // the tables are not there yet
  var none = makeDb({ missing: true });
  list = await CS.myChats(none, DANA);
  check('the tables are not there yet: the list says "not switched on" and is empty', list.ok === true && list.ready === false && list.list.length === 0);
  check('and writing, opening, looking, closing say so too', (await CS.sayInChat(none, DANA, CHAT, 'x', ENV, T0)).why === 'not_ready' && (await CS.openChat(none, DANA, CHAT)).why === 'not_ready' &&
    (await CS.lookChat(none, DANA, CHAT, 1, true, T0)).why === 'not_ready' && (await CS.closeChat(none, DANA, CHAT, T0)).why === 'not_ready' && (await CS.startChat(none, DANA, [SAM], 'x', null, ENV, T0)).why === 'not_ready');
  check('the readiness check answers the same', (await CS.chatsReady(none)).ready === false && (await CS.chatsReady(db)).ready === true);
  var broken = makeDb(); broken.failOn['hub_chats:select'] = true;
  list = await CS.myChats(broken, DANA);
  check('a read that fails for another reason is a fault, not "switched off"', list.ok === false && list.ready === true);
  check('a line that cannot be saved says so and rings nobody', await (async function () {
    var d = makeDb(); var s = await CS.startChat(d, DANA, [SAM], 'x', null, ENV, T0); d.failOn['hub_chat_lines:insert'] = true; sent = [];
    var w = await CS.sayInChat(d, DANA, s.id, 'not saved', ENV, T0 + 60000);
    return w.ok === false && w.why === 'write' && sent.length === 0 && d.rings(SAM).length === 1;
  })());

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n4. The door (/api/chats)');
  var route = rd('src/app/api/chats/route.js');
  check('every call needs the sign-in', /var who = await requireSignedIn\(req\);\n  if \(who\.error\) \{ return guardFail\(who\); \}/.test(route));
  check('a sign-in with no Hub person gets nothing', route.indexOf("if (!who.userId) { return answer({ ok: false, error: 'This sign-in has no Hub person, so it has no conversations.' }, 403); }") > 0);
  check('the person is the signed-in person, never an id from the screen', route.indexOf('var me = who.userId;') > 0 && route.indexOf('body.userId') < 0 && route.indexOf('body.user_id') < 0 && (route.match(/body\.person/g) || []).length === (route.match(/markProblem\([^\n]*body\.person/g) || []).length && !/body\.me\b/.test(route) && !/body\.(who|from|as|actor)\b/.test(route));
  check('each action hands that person to the server code', ['myChats(db, me, body.fates === true, Date.now(), asked, body.urgent === true)', 'markUrgent(db, me, body.id, body.line, body.what, process.env, Date.now())', 'urgentSeen(db, me, String(body.id).toLowerCase(), body.line)', 'ackLine(db, me, body.id, body.line)', 'openChat(db, me, body.id, body.before)', 'lookChat(db, me, body.id, body.read, body.here === true, Date.now(), body.after)', 'leaveChat(db, me, body.id, body.read, process.env, Date.now())', 'sayInChat(db, me, body.id, body.text, process.env, Date.now(), { key: body.key, seen: body.seen, files: files, quote: body.quote, urgent: body.urgent === true, box: body.box })',
    'startChat(db, me, body.people, body.text, null, process.env, Date.now(), { key: body.key, subject: body.subject, files: files, urgent: body.urgent === true })', 'replyToMessage(db, me, body.message, body.text, process.env, Date.now(), body.key)', 'closeChat(db, me, body.id, Date.now(), boss)'].every(function (s) { return route.indexOf(s) > 0; }));
  check('a conversation that is not yours answers "not found"', /not_yours: \['That conversation is not one of yours\.', 404\]/.test(route));
  check('answers are never kept by a browser or a proxy', route.indexOf("'Cache-Control': 'private, no-store'") > 0 && route.indexOf("export var dynamic = 'force-dynamic';") > 0);
  check('the route itself touches no table (only the server code does)', route.indexOf('.from(') < 0);
  check('server files keep to plain var and joined strings', [route, src, rd('src/lib/chats.js')].every(function (t) { return !/=>/.test(t.replace(/\/\/[^\n]*/g, '')) && !/`/.test(t) && !/^\s*(const|let) /m.test(t); }));

  // ── one send is saved once (the answer was lost, the person pressed Send again)
  var K1 = 'aaaaaaaa-1111-4222-8333-444444444444'; var K2 = 'bbbbbbbb-1111-4222-8333-444444444444'; var K3 = 'cccccccc-1111-4222-8333-444444444444';
  var dk = makeDb(); sent = [];
  var st1 = await CS.startChat(dk, DANA, [SAM], 'first', null, ENV, T0, { key: K1 });
  var st2 = await CS.startChat(dk, DANA, [SAM], 'first', null, ENV, T0 + 2000, { key: K1 });
  check('Start pressed again after a lost answer: one conversation, one line, and the phone is not rung twice', st1.ok && st2.ok && st2.id === st1.id && st2.line.id === st1.line.id && dk.tables.hub_chats.length === 1 && dk.lines(st1.id).length === 1 && sent.length === 1 && dk.rings(SAM).length === 1, [st1, st2, sent.length]);
  var sy1 = await CS.sayInChat(dk, SAM, st1.id, 'on my way', ENV, T0 + 3000, { key: K2 });
  var sy2 = await CS.sayInChat(dk, SAM, st1.id, 'on my way', ENV, T0 + 5000, { key: K2 });
  var sy3 = await CS.sayInChat(dk, SAM, st1.id, 'on my way', ENV, T0 + 6000, { key: K3 });
  check('Send pressed again with the same key: the same line comes back, nothing is saved twice', sy1.ok && sy2.ok && sy2.again === true && sy1.again === false && sy2.line.id === sy1.line.id && dk.lines(st1.id).filter(function (l) { return l.body === 'on my way'; }).length === 2);
  check('the same words sent on purpose a second time (a new key) are a new line', sy3.ok && sy3.again === false && sy3.line.id > sy1.line.id);
  check('the same key from another person in the same conversation is their own send', (await CS.sayInChat(dk, DANA, st1.id, 'mine', ENV, T0 + 7000, { key: K2 })).again === false && dk.lines(st1.id).filter(function (l) { return l.send_key === K2; }).length === 2);
  await CS.closeChat(dk, DANA, st1.id, T0 + 8000);
  var before = dk.lines(st1.id).length;
  var sy4 = await CS.sayInChat(dk, SAM, st1.id, 'on my way', ENV, T0 + 9000, { key: K2 });
  check('a send that is already saved does not open a closed conversation again', sy4.ok && sy4.again === true && sy4.reopened === false && sy4.line.id === sy1.line.id && !!dk.tables.hub_chats[0].closed_at && dk.lines(st1.id).length === before);
  check('a key that is not a plain one is not used (the line is still saved)', (await CS.sayInChat(dk, SAM, st1.id, 'odd key', ENV, T0 + 10000, { key: 'x y' })).ok && dk.lines(st1.id).filter(function (l) { return l.body === 'odd key'; })[0].send_key === undefined);
  dk.tables.announcements = [{ id: 72, title: 'Read this', body: 'Now.', posted_by: BOSS, target_user: SAM, active: true, created_at: iso(T0) }];
  var rp1 = await CS.replyToMessage(dk, SAM, 72, 'Seen', ENV, T0 + 11000, K1);
  var rp2 = await CS.replyToMessage(dk, SAM, 72, 'Seen', ENV, T0 + 12000, K1);
  check('Reply pressed again after a lost answer: one conversation with the sender, one line', rp1.ok && rp2.ok && rp2.id === rp1.id && rp2.line.id === rp1.line.id && dk.lines(rp1.id).length === 1 && dk.rings(BOSS).length === 1);

  // ── somebody closes the conversation in the very moment another person writes in it
  var rc = makeDb(); sent = [];
  var rs = await CS.startChat(rc, DANA, [SAM], 'first', null, ENV, T0);
  var fired = false;
  rc.onCall = function (table, op, q) {
    if (fired || table !== 'hub_chat_lines' || op !== 'insert' || !q.payload || q.payload.body !== 'while it closes') { return; }
    fired = true; // Dana's Close lands between Sam's "is it open?" and Sam's line
    var c = rc.tables.hub_chats[0]; c.closed_at = iso(T0 + 500); c.closed_by = DANA;
    rc.tables.hub_chat_lines.push({ id: ++rc.lineId, chat_id: c.id, person_id: DANA, kind: 'closed', body: '', at: iso(T0 + 500) });
  };
  var rw = await CS.sayInChat(rc, SAM, rs.id, 'while it closes', ENV, T0 + 1000);
  rc.onCall = null;
  check('the line is saved, and it opens the conversation again (writing always does)', fired && rw.ok && rw.reopened === true && rc.tables.hub_chats[0].closed_at === null && rc.tables.hub_chats[0].closed_by === null &&
    rc.lines(rs.id).map(function (l) { return l.kind; }).join() === 'text,closed,text,reopened', rc.lines(rs.id).map(function (l) { return l.kind; }).join());
  var rw2 = await CS.sayInChat(rc, DANA, rs.id, 'still open', ENV, T0 + 2000);
  check('a line in an open conversation adds no "opened again" line', rw2.ok && rw2.reopened === false && rc.lines(rs.id).filter(function (l) { return l.kind === 'reopened'; }).length === 1);

  // ── the phone service fails: the person is not left without a ring until they read
  var fp = makeDb(); sent = []; failPhones = true;
  var f1 = await CS.startChat(fp, DANA, [SAM, LEE], 'one', null, ENV, T0);
  failPhones = false;
  var fSam = fp.member(f1.id, SAM); var fLee = fp.member(f1.id, LEE);
  check('the phone service was down: Sam\'s phone was tried and did not take it (the time of the try is kept); Lee has no phone (no try)', f1.ok && sent.length === 0 && fSam.rang_line_id === f1.line.id && fSam.rang_ok === false && fSam.rang_at === iso(T0) && fLee.rang_line_id === f1.line.id && fLee.rang_ok === false && fLee.rang_at === null && fp.rings(SAM).length === 1 && fp.rings(LEE).length === 1, [fSam, fLee]);
  var f2 = await CS.sayInChat(fp, DANA, f1.id, 'two', ENV, T0 + 5 * 60000);
  check('five minutes later a new line does not try again yet', f2.ok && sent.length === 0 && fp.rings(SAM).length === 1 && f2.rang.people === 0);
  var f3 = await CS.sayInChat(fp, DANA, f1.id, 'three', ENV, T0 + 11 * 60000);
  check('eleven minutes later a new line rings Sam\'s phone again, and this time it takes it; Lee (no phone) is not written a second alert', f3.ok && sent.length === 1 && fp.rings(SAM).length === 2 && fp.rings(LEE).length === 1 && fp.member(f1.id, SAM).rang_ok === true && fp.member(f1.id, SAM).rang_line_id === f3.line.id && fp.member(f1.id, LEE).rang_line_id === f1.line.id, [sent.length, fp.rings(SAM).length, fp.rings(LEE).length]);
  sent = [];
  var f4 = await CS.sayInChat(fp, DANA, f1.id, 'four', ENV, T0 + 40 * 60000);
  check('after that nothing rings again until he reads', f4.ok && sent.length === 0 && fp.rings(SAM).length === 2);
  // a ring for an older line that finishes late never writes over the mark of a newer one
  Object.assign(fp.member(f1.id, SAM), { rang_line_id: 99999, rang_ok: false, rang_at: iso(T0), read_line_id: 0 });
  var f5 = await CS.sayInChat(fp, DANA, f1.id, 'five', ENV, T0 + 60 * 60000);
  check('the "rung for this line" mark never moves back', f5.ok && sent.length === 1 && fp.member(f1.id, SAM).rang_line_id === 99999 && /\.in\('person_id', yes\)\.lt\('rang_line_id', line\.id\)/.test(src) && /\.in\('person_id', no\)\.lt\('rang_line_id', line\.id\)/.test(src) && /\.in\('person_id', none\)\.lt\('rang_line_id', line\.id\)/.test(src));

  // ── the look brings only what is newer than what the screen has
  var lk = makeDb(); sent = [];
  var l1 = await CS.startChat(lk, DANA, [SAM], 'l1', null, ENV, T0);
  await CS.sayInChat(lk, SAM, l1.id, 'l2', ENV, T0 + 1000); await CS.sayInChat(lk, SAM, l1.id, 'l3', ENV, T0 + 2000); await CS.sayInChat(lk, SAM, l1.id, 'l4', ENV, T0 + 3000);
  var k1 = await CS.lookChat(lk, DANA, l1.id, 0, false, T0 + 4000, l1.line.id);
  check('a look that says "I have up to this line" gets only the lines after it, oldest first', k1.ok && k1.lines.map(function (l) { return l.body; }).join() === 'l2,l3,l4' && k1.more === false);
  var k2 = await CS.lookChat(lk, DANA, l1.id, 0, false, T0 + 4000, k1.lines[2].id);
  check('nothing new: no lines', k2.ok && k2.lines.length === 0 && k2.more === false && k2.members.length === 2);
  var k3 = [await CS.lookChat(lk, DANA, l1.id, 0, false, T0 + 4000), await CS.lookChat(lk, DANA, l1.id, 0, false, T0 + 4000, 'abc'), await CS.lookChat(lk, DANA, l1.id, 0, false, T0 + 4000, -5)];
  check('a look with no line (or a junk one) gets the newest lines, oldest first', k3.every(function (k) { return k.ok && k.lines.map(function (l) { return l.body; }).join() === 'l1,l2,l3,l4' && k.more === false; }));
  for (var li = 0; li < CH.CHAT_PAGE + 5; li++) { lk.tables.hub_chat_lines.push({ id: ++lk.lineId, chat_id: l1.id, person_id: SAM, kind: 'text', body: 'bulk ' + li, at: iso(T0 + 5000 + li) }); }
  var k4 = await CS.lookChat(lk, DANA, l1.id, 0, false, T0 + 9000, k1.lines[2].id);
  check('more new lines than one look brings: it says so (the screen then reads the conversation afresh)', k4.ok && k4.lines.length === CH.CHAT_PAGE && k4.more === true && k4.lines[0].body === 'bulk 0');

  // ── how many new lines: each conversation counted by itself, and only so far
  var mc = makeDb(); sent = [];
  var ca = await CS.startChat(mc, DANA, [SAM], 'a1', null, ENV, T0);
  var cb = await CS.startChat(mc, DANA, [LEE], 'b1', null, ENV, T0 + 1000);
  await CS.sayInChat(mc, LEE, cb.id, 'b2', ENV, T0 + 2000); await CS.sayInChat(mc, LEE, cb.id, 'b3', ENV, T0 + 3000);
  var lastA = 0;
  for (var ai = 0; ai < 150; ai++) { lastA = ++mc.lineId; mc.tables.hub_chat_lines.push({ id: lastA, chat_id: ca.id, person_id: SAM, kind: 'text', body: 'a bulk ' + ai, at: iso(T0 + 4000 + ai) }); }
  mc.tables.hub_chats.filter(function (c) { return c.id === ca.id; })[0].last_line_id = lastA;
  var ml = await CS.myChats(mc, DANA);
  var rowA = ml.list.filter(function (x) { return x.id === ca.id; })[0]; var rowB = ml.list.filter(function (x) { return x.id === cb.id; })[0];
  check('a long unread conversation does not hide the two new lines of another one', ml.ok && rowB.fresh === 2 && rowA.fresh === CH.CHAT_COUNT_MAX && CH.CHAT_COUNT_MAX === 100, [rowA && rowA.fresh, rowB && rowB.fresh]);
  var many = makeDb(); sent = [];
  var groups = [[SAM], [LEE], [KIM], [BOSS], [SAM, LEE], [SAM, KIM], [SAM, BOSS], [LEE, KIM], [LEE, BOSS], [KIM, BOSS], [SAM, LEE, KIM], [SAM, LEE, BOSS]];
  for (var gi = 0; gi < groups.length; gi++) { var g = await CS.startChat(many, DANA, groups[gi], 'start ' + gi, null, ENV, T0 + gi * 1000); await CS.sayInChat(many, groups[gi][0], g.id, 'answer ' + gi, ENV, T0 + gi * 1000 + 500); }
  many.calls = [];
  var mm = await CS.myChats(many, DANA);
  var countReads = many.calls.filter(function (c) { return c.table === 'hub_chat_lines' && c.op === 'select' && c.filters.some(function (x) { return x[0] === 'gt'; }); });
  check('twelve conversations with something new: all twelve say so, and only ten are counted line by line', mm.ok && mm.list.length === 12 && mm.list.every(function (x) { return x.fresh >= 1; }) && countReads.length === CH.CHAT_COUNTED && CH.CHAT_COUNTED === 10 &&
    countReads.every(function (c) { return c.filters.some(function (x) { return x[0] === 'eq' && x[1] === 'chat_id'; }); }), [mm.list.length, countReads.length]);

  // the door itself, run for real: only the sign-in check is pretended; everything behind it is the real code and the pretend database
  var guardPath = require.resolve('../src/lib/route-guards');
  var WHO = { error: 'Sign in again.', status: 401 };
  require.cache[guardPath] = { id: guardPath, filename: guardPath, loaded: true, exports: {
    requireSignedIn: async function () { return WHO; },
    guardFail: function (w) { return Response.json({ ok: false, error: w.error }, { status: w.status || 401, headers: { 'Cache-Control': 'private, no-store' } }); } } };
  var ROUTE = require('../src/app/api/chats/route.js');
  var post = async function (body) {
    var res = await ROUTE.POST(new Request('http://hub.test/api/chats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }));
    return { status: res.status, json: await res.json(), cache: res.headers.get('cache-control') };
  };
  var door = makeDb(); sent = [];
  var a0 = await post({ action: 'list' });
  check('no sign-in: refused before anything is read', a0.status === 401 && a0.json.ok === false && door.calls.length === 0);
  WHO = { userId: '', db: door };
  check('a sign-in with no Hub person: 403', (await post({ action: 'list' })).status === 403 && door.calls.length === 0);
  WHO = { userId: DANA, db: door };
  a0 = await post({ action: 'list' });
  check('signed in: my list, switched on, never kept by a browser', a0.status === 200 && a0.json.ok && a0.json.ready === true && a0.json.list.length === 0 && /no-store/.test(a0.cache), a0);
  var a1 = await post({ action: 'start', people: [SAM], text: 'Through the door', userId: LEE, user_id: LEE, me: LEE, person_id: LEE });
  check('start through the door: the writer is the signed-in person, whatever the screen sends', a1.status === 200 && a1.json.ok && door.tables.hub_chats.length === 1 && door.tables.hub_chats[0].started_by === DANA && door.tables.hub_chat_lines[0].person_id === DANA && !CH.isMember(door.tables.hub_chats[0], LEE), a1);
  var doorChat = a1.json.id;
  WHO = { userId: LEE, db: door };
  var a2 = [await post({ action: 'open', id: doorChat }), await post({ action: 'look', id: doorChat, read: 999, here: true }), await post({ action: 'say', id: doorChat, text: 'hello' }), await post({ action: 'close', id: doorChat }), await post({ action: 'leave', id: doorChat })];
  check('another person asks for that conversation by its id: "not found" five times, with nothing of it in the answers', a2.every(function (x) { return x.status === 404 && x.json.ok === false && x.json.why === 'not_yours' && JSON.stringify(x.json).indexOf('Through the door') < 0 && !x.json.lines && !x.json.chat; }), a2.map(function (x) { return x.status; }));
  check('and nothing was written by those tries', door.tables.hub_chat_lines.length === 1 && door.member(doorChat, SAM).read_line_id === 0 && door.tables.hub_chats[0].closed_at === null);
  WHO = { userId: SAM, db: door };
  var a3 = await post({ action: 'open', id: doorChat });
  check('the other member opens it and reads the line', a3.status === 200 && a3.json.lines.length === 1 && a3.json.lines[0].body === 'Through the door' && a3.json.members.length === 2);
  var a4 = await post({ action: 'look', id: doorChat, read: a3.json.lines[0].id, here: 'yes' });
  check('"on my screen" counts only when it is exactly true (not any word)', a4.status === 200 && door.member(doorChat, SAM).seen_at === null && door.member(doorChat, SAM).read_line_id === a3.json.lines[0].id);
  var a5 = [await post({ action: 'say', id: doorChat, text: '   ' }), await post({ action: 'start', people: [], text: 'x' }), await post({ action: 'start', people: 'everyone', text: 'x' }), await post({ action: 'reply', message: 5, text: 'x' }), await post({ action: 'nonsense' }), await post('null'), await post('not json at all'), await post('[1,2]')];
  check('refusals in plain words with the right status: empty line 400, nobody 400 (twice), a message that is not there 404, an unknown action 400; junk bodies answer the list', a5.slice(0, 5).map(function (x) { return x.status; }).join() === '400,400,400,404,400' && a5.slice(0, 5).every(function (x) { return x.json.ok === false && typeof x.json.error === 'string' && x.json.error.length > 5; }) && a5.slice(5).every(function (x) { return x.status === 200 && x.json.ok === true && Array.isArray(x.json.list); }), a5.map(function (x) { return x.status; }));
  var aObj = await post({ action: 'say', id: doorChat, text: { a: 1 } });
  check('a "line" that is not text is refused, never saved as odd words', aObj.status === 400 && aObj.json.why === 'empty' && door.tables.hub_chat_lines.length === 1);
  var aK = [await post({ action: 'say', id: doorChat, text: 'keyed', key: K1 }), await post({ action: 'say', id: doorChat, text: 'keyed', key: K1 })];
  check('the key of a send goes through the door: the same send twice is one line', aK[0].status === 200 && aK[1].status === 200 && aK[0].json.line.id === aK[1].json.line.id && door.tables.hub_chat_lines.filter(function (l) { return l.body === 'keyed'; }).length === 1 && JSON.stringify(aK[0].json).indexOf('send_key') < 0);
  var aL = await post({ action: 'look', id: doorChat, after: a3.json.lines[0].id });
  check('a look through the door with "after" brings only the newer line', aL.status === 200 && aL.json.lines.length === 1 && aL.json.lines[0].body === 'keyed' && aL.json.more === false);
  var a6 = await post({ action: 'close', id: doorChat }); var a7 = await post({ action: 'close', id: doorChat });
  check('close through the door, and close again', a6.status === 200 && a6.json.already === false && a7.status === 200 && a7.json.already === true && !!door.tables.hub_chats[0].closed_at);
  WHO = { userId: SAM, db: makeDb({ missing: true }) };
  var a8 = await post({ action: 'list' }); var a9 = await post({ action: 'say', id: doorChat, text: 'x' });
  check('the tables are not there: the list answers "not switched on" (200, ready false); a write answers 503 with ready false', a8.status === 200 && a8.json.ok === true && a8.json.ready === false && a9.status === 503 && a9.json.ready === false && a9.json.why === 'not_ready', [a8, a9]);
  delete require.cache[guardPath];

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n5. The screens');
  var HC = require('../src/components/HubChats.jsx');
  var TM = require('../src/components/TeamMessagePopup.jsx');
  var draw = function (el) { return RDS.renderToStaticMarkup(el); };
  var fmt = function () { return '2:06 PM'; };
  var members2 = [mem(DANA, { read_line_id: 104 }), mem(SAM, { read_line_id: 102, read_at: iso(T0), rang_line_id: 104, rang_ok: true })];
  var lines2 = [L(101, DANA, { body: 'Did the truck leave?' }), L(102, SAM, { body: 'Yes, at 1:40.' }), L(104, DANA, { body: 'Good.' })];
  var html = draw(React.createElement(HC.ChatThreadView, { chat: { id: CHAT, people: [DANA, SAM], closed_at: null }, me: DANA, nameOf: nameOf, fmtWhen: fmt, lines: lines2, members: members2, about: null, open: true, more: false, text: '', busy: false, pending: '', error: '', note: '', canEnter: true }));
  check('the conversation shows the lines, mine and theirs apart', (html.match(/data-hub-chats="line-mine"/g) || []).length === 2 && (html.match(/data-hub-chats="line-theirs"/g) || []).length === 1 && html.indexOf('Did the truck leave?') > 0 && html.indexOf('Yes, at 1:40.') > 0);
  // v55.83-ALK: one short line under each of mine; why the newest was not opened shows when its line is pressed
  var useStateWas = React.useState; React.useState = function (v) { return v === false ? [true, function () {}] : useStateWas(v); };
  var htmlPressed = draw(React.createElement(HC.ChatThreadView, { chat: { id: CHAT, people: [DANA, SAM], closed_at: null }, me: DANA, nameOf: nameOf, fmtWhen: fmt, lines: lines2, members: members2, about: null, open: true, text: '' })); React.useState = useStateWas;
  check('what happened only under my own lines: Sam replied to the first; the newest is not opened, the alert reached his phone', (html.match(/data-hub-chats="fates"/g) || []).length === 2 && />Replied 2:06 PM</.test(html) && html.indexOf('>Replied 2:06 PM<') < html.indexOf('>Not opened<') && /data-state="none"[\s\S]*Sam[\s\S]*No answer[\s\S]*Not opened\. The alert reached a phone or computer\./.test(htmlPressed) && html.indexOf('data-hub-chats="fate"') < 0, html.replace(/<[^>]+>/g, '|').slice(0, 900));
  check('it says Open, has the box to write in, Send and Close conversation', html.indexOf('data-hub-chats="state-open"') > 0 && html.indexOf('data-hub-chats="text"') > 0 && html.indexOf('data-hub-chats="send"') > 0 && html.indexOf('data-hub-chats="close-chat"') > 0 && html.indexOf('Close conversation') > 0);
  check('Send does nothing until something is typed', /data-hub-chats="send" disabled=""/.test(html));
  var htmlClosed = draw(React.createElement(HC.ChatThreadView, { chat: { id: CHAT, people: [DANA, SAM], closed_at: iso(T0) }, me: DANA, nameOf: nameOf, fmtWhen: fmt, lines: lines2.concat([L(105, SAM, { kind: 'closed', body: '' })]), members: members2, about: null, open: false, more: true, text: 'again', busy: false, pending: '', error: '', note: '' }));
  check('v55.83-AMC.2: Close window stands beside Close conversation, last, and says that it only leaves', (function () {
    var el = function (chat, extra) { return draw(React.createElement(HC.ChatThreadView, Object.assign({ chat: chat, me: 'u1', nameOf: function () { return 'Dana'; }, fmtWhen: function () { return ''; }, lines: [], members: [], marks: [], open: true, text: '', onText: function () {}, onSend: function () {}, onClose: function () {}, onBack: function () {}, onWindow: function () {} }, extra || {}))); };
    var c = { id: 'c1', people: ['u1', 'u2'], subject: 'A test' }; var a = el(c); var b = el(c, { open: false }); var none = el(c, { onWindow: null });
    return a.indexOf('data-hub-chats="close-chat"') > 0 && a.indexOf('data-hub-chats="close-window"') > a.indexOf('data-hub-chats="close-chat"') && /Close window only leaves\. Close conversation ends it for everybody\./.test(a) && b.indexOf('close-chat') < 0 && b.indexOf('close-window') > 0 && b.indexOf('close-words') < 0 && none.indexOf('close-window') < 0 && /onClose=\{closeIt\} onWindow=\{closeChatsPanel\}/.test(rd('src/components/HubChats.jsx'));
  })());
  check('a closed one says Closed, who closed it, keeps its lines and the box (writing opens it again), and has no Close button', htmlClosed.indexOf('data-hub-chats="state-closed"') > 0 && htmlClosed.indexOf('Sam closed the conversation') > 0 && htmlClosed.indexOf('Good.') > 0 && htmlClosed.indexOf('Type a message to open it again…') > 0 && htmlClosed.indexOf('data-hub-chats="close-chat"') < 0);
  check('with earlier lines there is a button for them; with text typed, Send answers', htmlClosed.indexOf('data-hub-chats="earlier"') > 0 && !/data-hub-chats="send" disabled=""/.test(htmlClosed));
  var htmlAbout = draw(React.createElement(HC.ChatThreadView, { chat: { id: CHAT, people: [DANA, BOSS], closed_at: null }, me: BOSS, nameOf: nameOf, fmtWhen: fmt, lines: [L(101, DANA, { body: 'I will be there.' })], members: [mem(DANA), mem(BOSS)], about: { title: 'Count on Friday', body: 'Everybody at 4 PM.', posted_by: BOSS }, open: true, more: false, text: '', pending: 'on its way' }));
  check('a reply to a team message shows that message on top', htmlAbout.indexOf('data-hub-chats="about"') > 0 && htmlAbout.indexOf('Count on Friday') > 0 && htmlAbout.indexOf('Everybody at 4 PM.') > 0);
  check('a line that is being sent shows as "sending"', htmlAbout.indexOf('data-hub-chats="line-pending"') > 0 && htmlAbout.indexOf('on its way') > 0);
  var evil = draw(React.createElement(HC.ChatThreadView, { chat: { id: CHAT, people: [DANA, SAM], closed_at: null }, me: DANA, nameOf: nameOf, fmtWhen: fmt, lines: [L(101, SAM, { body: '<img src=x onerror=alert(1)>' })], members: members2, open: true, text: '' }));
  check('what a person typed is shown as text, never run as a page', evil.indexOf('<img src=x') < 0 && evil.indexOf('&lt;img src=x onerror=alert(1)&gt;') > 0);
  var hcText = rd('src/components/HubChats.jsx');
  check('nowhere is typed text put on the page as markup', hcText.indexOf('dangerouslySetInnerHTML') < 0 && rd('src/components/TeamMessagePopup.jsx').indexOf('dangerouslySetInnerHTML') < 0);

  var listHtml = draw(React.createElement(HC.ChatListView, { rows: rows, me: DANA, nameOf: nameOf, fmtWhen: fmt, known: true }));
  check('the list: Open and Closed parts with their counts, the new-conversation button', listHtml.indexOf('Open · 2') > 0 && listHtml.indexOf('Closed · 2') > 0 && listHtml.indexOf('+ New conversation') > 0);
  check('a line with something new says how many; an open one says Open; a closed one Closed', listHtml.indexOf('data-hub-chats="row-new"') > 0 && listHtml.indexOf('2 new') > 0 && (listHtml.match(/data-hub-chats="row-open"/g) || []).length === 1 && (listHtml.match(/data-hub-chats="row-closed"/g) || []).length === 2);
  check('it says what Closed means; what was deleted (v55.83-AMF) is only offered to a super admin', listHtml.indexOf('writing in it opens it again') > 0 && !/deleted|kept|Removed/.test(listHtml));
  var emptyHtml = draw(React.createElement(HC.ChatListView, { rows: [], me: DANA, nameOf: nameOf, known: true }));
  check('an empty list says what to do', emptyHtml.indexOf('No open conversation. Press + New conversation to write to somebody.') > 0);
  var newHtml = draw(React.createElement(HC.ChatNewView, { people: [{ id: SAM, name: 'Sam' }, { id: LEE, name: 'Lee' }], picked: {}, text: '' }));
  check('New conversation: a button for the people, the first message, Start (off until somebody is ticked and something is typed)', newHtml.indexOf('data-hub-chats="choose-people"') > 0 && newHtml.indexOf('+ Choose people') > 0 && newHtml.indexOf('data-hub-chats="still-who"') > 0 && newHtml.indexOf('data-hub-chats="new-text"') > 0 && /data-hub-chats="start" disabled=""/.test(newHtml));
  // v55.83-ANB (Max 31 Dec 2026, on his phone: "I can't see to select the people"): the names come forward with a press, over the form
  var CP = require('../src/components/ChatPeople'); var rowsOf = HC.ChatNewView({ people: [{ id: SAM, name: 'Sam' }, { id: LEE, name: 'Lee' }], picked: {}, text: '', onToggle: function () {} }).props.children[0];
  check('the names are not on the form until the button is pressed', rowsOf.type === CP.default && newHtml.indexOf('data-hub-chats="pick"') < 0 && newHtml.indexOf('data-hub-chats="people-list"') < 0);
  var peopleHtml = draw(React.cloneElement(rowsOf, { startOpen: true }));
  check('pressed: every name to tick, over the form, and Done', (peopleHtml.match(/data-hub-chats="pick"/g) || []).length === 2 && /data-hub-chats="people-list"[^>]*style="position:absolute;top:0;left:0;right:0;bottom:0/.test(peopleHtml) && peopleHtml.indexOf('data-hub-chats="people-done"') > 0);
  check('the list of names scrolls by itself, and so does the form; who it is for and Start never get smaller', /data-hub-chats="people-rows" style="flex:1 1 auto;min-height:0;overflow-y:auto/.test(peopleHtml) && /data-hub-chats="new-form" style="flex:1 1 auto;min-height:0;overflow-y:auto/.test(newHtml) && /data-hub-chats="who-for" style="flex:0 0 auto/.test(newHtml) && newHtml.indexOf('data-hub-chats="start"') > newHtml.indexOf('data-hub-chats="new-text"') && newHtml.indexOf('data-hub-chats="new-view" style="position:relative;overflow:hidden') > 0);
  check('the button says who it is for in few words', CP.forWhom([]) === '' && CP.forWhom(['Sam']) === 'Sam' && CP.forWhom(['Sam', 'Lee']) === 'Sam and Lee' && CP.forWhom(['Sam', 'Lee', 'Kim', 'Pat']) === 'Sam, Lee, Kim and Pat' && CP.forWhom(['Sam', 'Lee', 'Kim', 'Pat', 'Rex']) === 'Sam, Lee, Kim and 2 more');
  var p2 = {}; p2[SAM] = true; p2[LEE] = true;
  newHtml = draw(React.createElement(HC.ChatNewView, { people: [{ id: SAM, name: 'Sam' }, { id: LEE, name: 'Lee' }], picked: p2, text: 'Hello' }));
  check('two people ticked and a message typed: Start with 2 people, and the button says their names', newHtml.indexOf('Start with 2 people') > 0 && !/data-hub-chats="start" disabled=""/.test(newHtml) && newHtml.indexOf('Sam and Lee</span>') > 0 && newHtml.indexOf('data-hub-chats="still-') < 0);
  var stillOf = function (o) { return (draw(React.createElement(HC.ChatNewView, Object.assign({ people: [{ id: SAM, name: 'Sam' }, { id: LEE, name: 'Lee' }], picked: p2, text: 'Hello', subject: 'Order', onSubject: function () {}, owner: true, onProblem: function () {}, problem: { on: true, who: [SAM] } }, o))).match(/data-hub-chats="still-(\w+)"/) || [])[1] || ''; };
  check('beside Start it says what is still missing: who it is for, a subject, a message, who is responsible for the problem', stillOf({}) === '' && stillOf({ picked: {} }) === 'who' && stillOf({ subject: ' ' }) === 'subject' && stillOf({ text: '' }) === 'text' && stillOf({ problem: { on: true, who: [] } }) === 'problem' && stillOf({ problem: { on: false, who: [] } }) === '' && stillOf({ picked: {}, busy: true }) === '');
  var tabHtml = draw(React.createElement(HC.ChatsTab, { count: 3 }));
  check('the Messages tab shows how many conversations have something new', tabHtml.indexOf('data-hub-chats="tab-new"') > 0 && tabHtml.indexOf('>3<') > 0 && tabHtml.indexOf('MESSAGES') > 0 && draw(React.createElement(HC.ChatsTab, { count: 0 })).indexOf('data-hub-chats="tab-new"') < 0);
  check('nothing is drawn until the Hub says conversations are switched on', hcText.indexOf('if (!signedIn || !myId || !s.ready) { return null; }') > 0 && draw(React.createElement(HC.default, { signedIn: true, myId: DANA, teamUsers: [], call: function () { return Promise.resolve({}); } })) === '');
  check('conversations switched off while one is asked for: the panel closes and nothing keeps asking', (hcText.match(/j\.why === 'not_ready'\) \{ stopLooking\(\); closeChatsPanel\(\); loadMyChats\(true\); return; \}/g) || []).length === 2);
  check('"switched on" is only what the Hub itself answered', hcText.indexOf("if (j && j.ok && j.ready === false) { box.ready = false;") > 0 && hcText.indexOf('if (j && j.ok && Array.isArray(j.list)) { takeUrgent(j.urgent); box.ready = true;') > 0 && HC.chatsAreReady() === false);
  check('a hidden tab does not ask for new lines, and what is not on a visible screen is not marked read', hcText.indexOf('if (!visible()) { schedule(id, token); return; } // a hidden tab does not ask') > 0);
  check('what shows is marked read, and the phone kept quiet, only while the person is at the screen (and a line that came after the last touch waits for the next one)', hcText.indexOf('var atScreen = isHere(true, L.input, now);') > 0 && hcText.indexOf('var here = atScreen && now - L.lastHere >= CHAT_HERE_MS;') > 0 && hcText.indexOf('if (upTo > 0 && atScreen && touchedSince(L.input, L.cameAt)) { body.read = upTo; }') > 0);
  check('closing the conversation, opening another, the Hub going out of sight or walking away tells the Hub "no longer on my screen"', hcText.indexOf("var bye = { action: 'leave', id: id };") > 0 && hcText.indexOf('callRef.current(bye)') > 0 && hcText.indexOf('tellLeft(L.id);\n    if (L.id) { L.last = L.id; }\n    L.id = null;') > 0 && hcText.indexOf('if (L.id && L.id !== id) { tellLeft(L.id); }') > 0 && hcText.indexOf('if (!visible()) { tellLeft(L.id, true); return; }') > 0 && hcText.indexOf('if (!atScreen) { tellLeft(id); }') > 0);
  check('two presses in the same instant send once: Acknowledge on a box, Send, Start, Close conversation, Create ticket, Create meeting, and Reply on a team message', (hcText.match(/\|\| working\.current/g) || []).length === 6 && (hcText.match(/working\.current = true;/g) || []).length === 6 && (hcText.match(/working\.current = false;/g) || []).length === 13 && hcText.indexOf('carry.current = null; working.current = false; sendTry.current = null; startTry.current = null; live.current.last = null; unsent.current = {};') > 0 &&
    (rd('src/components/TeamMessagePopup.jsx').match(/\|\| working\.current/g) || []).length === 2 && (rd('src/components/TeamMessagePopup.jsx').match(/finally \{ working\.current = false; setBusy\(false\); \}/g) || []).length === 2);
  check('only the time of the last key, tap or mouse move is kept, nothing of what was typed', hcText.indexOf("var kinds = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];") > 0 && hcText.indexOf('L.input = now;') > 0 && !/touched = function \(e\)/.test(hcText));
  check('the list is read every 30 seconds only while the Hub shows', hcText.indexOf("if ((typeof document === 'undefined' || document.visibilityState === 'visible') && chatsListDue(Date.now())) { loadMyChats(false); } }, CHAT_LIST_MS);") > 0 && CH.CHAT_LIST_MS === 30000);
  check('while the Hub says conversations are switched off it is asked only every ten minutes', HC.chatsListDue(Date.now()) === true && hcText.indexOf('export function chatsListDue(nowMs) { return !(box.ready === false && Number(nowMs) - box.at < CHAT_OFF_RECHECK_MS); }') > 0 && CH.CHAT_OFF_RECHECK_MS === 600000 &&
    hcText.indexOf("if (j && j.ok && j.ready === false) { box.ready = false; box.list = []; box.at = Date.now(); tell(); return box.list; }") > 0);
  check('signing out forgets everything, and so does another person signing in on the same page', hcText.indexOf('if (!signedIn || !myId || (before && before !== myId)) {\n      stopLooking(); live.current.hub = { told: {}, out: {}, owed: {} }; forgetChats();\n      setThread(null); setView(\'list\'); setText(\'\'); setNewText(\'\'); setNewSubject(\'\'); setSlot(\'new\'); slotRef.current = \'new\'; otherNew.current = {}; auto.current = {}; setAcking(false); setProb({ on: false, person: null }); setMarking(false); setNaming(null); setTab(\'chats\'); setAgreeSet(\'all\'); setWriting(null); agreeKept.current = {}; setAgreeLost(null); setPicked({}); setPending(\'\'); setError(\'\'); setNote(\'\'); setBusy(false);') > 0 &&
    hcText.indexOf('if (box.call !== c || box.seq !== mine) { return null; } // somebody else is signed in now: this answer is not theirs') > 0);
  check('a read asked for "now" while one is on its way is not dropped: it runs right after', hcText.indexOf('if (box.busy) { if (force) { box.again = true; } return box.busy; }') > 0 && hcText.indexOf('if (box.again) { box.again = false; return loadMyChats(true); }') > 0);
  check('one look at a time, also across opening it again', hcText.indexOf('if (L.looking === token) { openThread(id, true); return; }') > 0 && (hcText.match(/looking !== (L|live\.current)\.token/g) || []).length === 10 && hcText.indexOf('L.looking = token;') > 0 && (hcText.match(/if \(L\.looking === token\) \{ L\.looking = 0;/g) || []).length === 2 && !/L\.looking = (true|false)/.test(hcText));
  check('the look asks only for lines after the newest one the Hub gave (never after my own line just sent)', hcText.indexOf('if (L.got > 0) { body.after = L.got; }') > 0 && hcText.indexOf("if (j && j.ok && j.more) { openThread(id, true); return; }") > 0 && !/body\.after = L\.shown/.test(hcText));
  check('every send carries one key; the same words sent again after a lost answer carry the same one', hcText.indexOf("callRef.current(Object.assign({ action: 'say', id: id, text: words, key: key, seen: live.current.id === id ? seenUpTo() : 0 }, to ? { quote: to.id } : {}, with_.length ? { files: with_ } : {}, urge ? { urgent: true } : {}, must && must.length ? { box: must } : {}))") > 0 && hcText.indexOf("callRef.current(Object.assign({ action: 'start', people: ids, text: body, key: startKey }, subject ? { subject: subject } : {}, resp ? { problem: resp } : {}, with_.length ? { files: with_ } : {}, urge ? { urgent: true } : {}))") > 0 &&
    hcText.indexOf("var tried = keyForSend(before, id + '|' + body + (to ? '|re ' + to.id : '') + (paths.length ? '|' + paths.join('|') : ''), Date.now());") > 0 && hcText.indexOf('sendTry.current = tried;') > 0 && hcText.indexOf("startTry.current = keyForSend(startTry.current, ids.slice().sort().join(',') + '|' + (subject ? subject + '|' : '') + body + with_.map(function (x) { return '|' + x.path; }).join(''), Date.now(), CHAT_KEPT_KEY_MS);") > 0 && hcText.indexOf("c({ action: 'reply', message: messageId, text: text, key: key })") > 0);
  check('the panel sits under the alert boxes (they come on top of it); the tab sits under the Hub\'s own windows', /zIndex: 950/.test(hcText) && /zIndex: 45,/.test(hcText) && !/zIndex: 940/.test(hcText) && rd('src/components/PhoneAlerts.jsx').indexOf('zIndex: 990') > 0);
  check('Escape closes the panel; what is typed in a conversation stays with that conversation', hcText.indexOf("var esc = function (e) { if (e && e.key === 'Escape') { closeChatsPanel(); } };") > 0 && hcText.indexOf("var kept = sameAsBefore ? old : draft; var all = u ? wordsBack(kept, u.text) : kept; return c ? wordsBack(all, c.text) : all; });") > 0);
  check('it never talks to the database itself', hcText.indexOf('supabase') < 0 && hcText.indexOf('.from(') < 0 && hcText.indexOf('dbInsert') < 0);
  check('nothing is kept on the device', hcText.indexOf('localStorage') < 0 && hcText.indexOf('sessionStorage') < 0);

  // the Reply box and Remind me later on a team message
  var msg = { id: 71, title: 'Count on Friday', body: 'Everybody at 4 PM.', priority: 'info', posted_by: BOSS, target_user: null, created_at: iso(T0) };
  var users = [{ id: BOSS, name: 'Boss' }, { id: DANA, name: 'Dana' }];
  var card = function (x) { return draw(React.createElement(TM.TeamMessageCard, Object.assign({ message: msg, count: 1, acks: [], teamUsers: users, myId: DANA, armed: true, busy: false, error: '', onAcknowledge: function () {}, onReply: function () {}, onRemindLater: function () {}, canReply: true, replyText: '' }, x || {}))); };
  var cardHtml = card();
  check('a team message has a Reply box and button, Acknowledge and Remind me later', cardHtml.indexOf('data-team-popup="reply-text"') > 0 && cardHtml.indexOf('data-team-popup="reply"') > 0 && cardHtml.indexOf('data-team-popup="ack"') > 0 && cardHtml.indexOf('data-team-popup="remind"') > 0);
  check('Reply does nothing until something is typed', /data-team-popup="reply" disabled=""/.test(cardHtml) && !/data-team-popup="reply" disabled=""/.test(card({ replyText: 'I will be there.' })));
  check('it says what Reply and Remind me later do', cardHtml.indexOf('Reply sends your answer to the sender and acknowledges the message.') > 0 && cardHtml.indexOf('Remind me later closes this box: it comes back in 30 minutes.') > 0 && TM.REMIND_LATER_MS === 30 * 60 * 1000);
  var urgentHtml = card({ message: Object.assign({}, msg, { priority: 'urgent' }) });
  check('an URGENT message has no Remind me later (it stays until acknowledged), but can be replied to', urgentHtml.indexOf('data-team-popup="remind"') < 0 && urgentHtml.indexOf('data-team-popup="reply"') > 0 && urgentHtml.indexOf('It stays on every screen until you acknowledge it.') > 0);
  var ownHtml = card({ myId: BOSS });
  check('the sender\'s own copy has neither', ownHtml.indexOf('data-team-popup="reply"') < 0 && ownHtml.indexOf('data-team-popup="remind"') < 0);
  check('with conversations not switched on there is no Reply box, and the message works as before', card({ canReply: false }).indexOf('data-team-popup="reply"') < 0 && card({ canReply: false }).indexOf('data-team-popup="ack"') > 0);
  check('before the buttons are armed nothing can be pressed', /data-team-popup="reply" disabled=""/.test(card({ armed: false, replyText: 'x' })) && /data-team-popup="remind" disabled=""/.test(card({ armed: false })));
  var tmText = rd('src/components/TeamMessagePopup.jsx');
  check('the reply goes to the sender first; then the message is acknowledged the usual way', /var r = await replyToTeamMessage\(m\.id, words, replyTry\.current\.key\);\n    if \(!r \|\| !r\.ok\) \{ throw new Error\(\(r && r\.error\) \|\| REPLY_FAILED\); \}\n    replyTry\.current = null;\n    try \{ await onAcknowledge\(m\); \}/.test(tmText) &&
    tmText.indexOf("replyTry.current = keyForSend(replyTry.current, String(m.id) + '|' + words, Date.now(), CHAT_KEPT_KEY_MS);") > 0);
  check('a reply that was sent is never offered again, even when the acknowledgement failed', tmText.indexOf('if (e && e.sent) { write(\'\'); }') > 0 && TM.REPLY_SENT_NOT_ACKED.indexOf('Your reply was sent.') === 0);
  check('the Reply box shows only when the Hub says conversations are on', tmText.indexOf('var mayReply = canReply === undefined ? chatStore.ready : !!canReply;') > 0);
  check('a message put off waits; the others still show', tmText.indexOf('var list = all.filter(function (m) { return !!m && !(Number(later[m.id]) > nowMs); });') > 0);

  // the page
  var page = rd('src/app/page.jsx');
  check('the page draws Messages once, with the sign-in door to /api/chats', (page.match(/<HubChats /g) || []).length === 1 && page.indexOf("hubFetch('/api/chats', { method: 'POST', keepalive: !!(b && b.action === 'leave'), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json())") > 0);
  check('a conversation on the screen marks its alert as opened', page.indexOf("onShown={(id) => alertOpenedHere('/?chat=' + id)}") > 0);
  check('an alert link to a conversation opens it in the Messages panel, over whatever screen shows', page.indexOf("if (k === 'chat') { setSidebarOpen(false); openChatHere(rid); return; }") > 0 && page.indexOf("if (k === 'chat') { setSidebarOpen(false); openChatHere(rid); return; }") < page.indexOf('if (!back && lastRecordOpened.current.key === k + rid') && /const rec = String\(link \|\| ''\)\.match\(\/\^\\\/\\\?\(tkt\|wire\|chat\|meet\)=/.test(page));
  check('the Hub was closed: the link in the address opens it after sign-in', page.indexOf("m = String(window.location.search || '').match(/[?&](tkt|wire|chat|meet|inv)=(") > 0 && rd('src/components/PhoneAlerts.jsx').indexOf("match(/[?&](tkt|wire|chat|meet|inv)=(") > 0);
  check('Home → Also here has Messages (once conversations are on)', page.indexOf("if (chatsAreReady()) nhAlso.push({ label: 'Messages', onClick: function () { openChatsPanel(); } });") > 0);
  check('the team message box, the alert box and the rest are mounted as before', (page.match(/<TeamMessagePopup/g) || []).length === 1 && (page.match(/<PhoneAlertsPopup /g) || []).length === 1 && page.indexOf("await dbInsert('announcement_acks', { announcement_id: a.id, user_id: myId, acked_at: ackedAt }, myId);") > 0);
  var badgeVersion = page.match(/\{\/\* (v55\.83-([A-Z]{3})(?:\.\d+)?) — newest build/);
  var firstVersion = rd('src/components/WhatsNewWidget.jsx').match(/export const BUILD_HISTORY = \[\s*\{ version: '([^']+)'/);
  check('the newest badge matches the top history entry and carries AIH or later',
    !!badgeVersion && badgeVersion[2] >= 'AIH' && !!firstVersion && firstVersion[1] === badgeVersion[1]);

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n6. The database script');
  var sql = rd('sql/v55-83-AIH-conversations.sql');
  var code = sql.replace(/--[^\n]*/g, '');
  check('three new tables, each created only if it is not there', ['hub_chats', 'hub_chat_members', 'hub_chat_lines'].every(function (t) { return code.indexOf('CREATE TABLE IF NOT EXISTS public.' + t + ' (') > 0; }) && (code.match(/CREATE TABLE/g) || []).length === 3);
  check('it changes no existing table and drops no table', !/ALTER TABLE public\.(?!hub_chat)/.test(code) && !/DROP TABLE/i.test(code) && !/\bDELETE\b/.test(code.replace(/BEFORE UPDATE OR DELETE/g, '')) && !/\bTRUNCATE\b/.test(code.replace(/BEFORE TRUNCATE/g, '')) && !/\b(UPDATE|INSERT INTO)\s+public\./.test(code));
  check('row security on for all three, and no policy (browsers get nothing)', (code.match(/ENABLE ROW LEVEL SECURITY/g) || []).length === 3 && !/CREATE POLICY/i.test(code));
  check('every right is taken away first, then only the Hub server gets some', (code.match(/REVOKE ALL ON public\.hub_chat[a-z_]* FROM PUBLIC, anon, authenticated, service_role;/g) || []).length === 3 && !/GRANT[^;]*\bTO\s+[^;]*\b(anon|authenticated|PUBLIC)\b/.test(code) && (code.match(/\bGRANT\b/g) || []).length === 3);
  check('the server may read / add / change conversations and members, and only read / add lines; never delete', code.indexOf('GRANT SELECT, INSERT, UPDATE ON public.hub_chats TO service_role;') > 0 && code.indexOf('GRANT SELECT, INSERT, UPDATE ON public.hub_chat_members TO service_role;') > 0 && code.indexOf('GRANT SELECT, INSERT ON public.hub_chat_lines TO service_role;') > 0 && !/GRANT[^;]*DELETE/i.test(code));
  check('a guard in the database refuses any change, delete or emptying of the lines', code.indexOf('BEFORE UPDATE OR DELETE ON public.hub_chat_lines') > 0 && code.indexOf('BEFORE TRUNCATE ON public.hub_chat_lines') > 0 && code.indexOf("RAISE EXCEPTION 'hub_chat_lines is add-only") > 0);
  check('one open conversation per group of people', code.indexOf("CREATE UNIQUE INDEX IF NOT EXISTS hub_chats_one_open_per_people ON public.hub_chats (people_key, (COALESCE(about_message, ''))) WHERE closed_at IS NULL;") > 0);
  check('the same send is saved once: a key column that takes plain keys only, and one line per person and key in a conversation', code.indexOf("send_key    text CHECK (send_key IS NULL OR send_key ~ '^[0-9a-z-]{16,64}$'),") > 0 &&
    code.indexOf('CREATE UNIQUE INDEX IF NOT EXISTS hub_chat_lines_send_once ON public.hub_chat_lines (chat_id, person_id, send_key) WHERE send_key IS NOT NULL;') > 0 && CH.CHAT_LINE_COLS.indexOf('send_key') < 0);
  check('nobody is left a right on the line counter', code.indexOf('REVOKE ALL ON SEQUENCE public.hub_chat_lines_id_seq FROM PUBLIC, anon, authenticated, service_role;') > 0 && !/GRANT[^;]*SEQUENCE/i.test(code));
  check('it is one transaction and can be run again', /\nBEGIN;\n/.test(sql) && /\nCOMMIT;\n/.test(sql) && code.indexOf('CREATE OR REPLACE FUNCTION') > 0 && (code.match(/DROP TRIGGER IF EXISTS/g) || []).length === 2);
  check('the columns the server code reads and writes are in it', CH.CHAT_COLS.split(', ').every(function (c2) { return code.indexOf('\n  ' + c2 + ' ') > 0; }) && CH.CHAT_MEMBER_COLS.split(', ').every(function (c2) { return code.indexOf('\n  ' + c2 + ' ') > 0; }) && CH.CHAT_LINE_COLS.split(', ').every(function (c2) { return code.indexOf('\n  ' + c2 + ' ') > 0; }));
  check('the table names in the code are the ones in the script', CH.CHAT_TABLE === 'hub_chats' && CH.CHAT_MEMBERS === 'hub_chat_members' && CH.CHAT_LINES === 'hub_chat_lines');

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n7. What\'s New, the runner list, no real names');
  var news = rd('src/components/WhatsNewWidget.jsx');
  var top = news.slice(news.indexOf("{ version: 'v55.83-AIH'"), news.indexOf("{ version: 'v55.83-AIG'")); // v55.83-AIJ: later builds stand above it
  check('v55.83-AIH is in the list, above v55.83-AIG', /^\{ version: 'v55\.83-AIH', date: '2026-12-2[0-9]'/.test(top) && news.indexOf("{ version: 'v55.83-AIH'") > news.indexOf('export const BUILD_HISTORY = ['));
  check('it tells about the Messages tab, a new conversation, Reply, the alert, closing and Remind me later', /MESSAGES tab/.test(top) && /New conversation/.test(top) && /press “Reply”/.test(top) && /who wrote, never what was written/.test(top) && /Close conversation/.test(top) && /Remind me later/.test(top) && /Nothing is deleted/.test(top));
  check('it has a line in Arabic, and the technical note is for the super admin only', /[؀-ۿ]{3,}/.test(top) && /superAdminOnly: true/.test(top));
  var notice = /owner of the company can read|owner can read|panel already tells everybody|صاحب الشركة يقدر يقرا|صاحب الشركة يقدر يقرأ/i;
  var falsePrivacy = /only the two of you|private|nobody else|only the people in a conversation see it|محادثة خاصة|محدش غيركم/i;
  check('Messages release notes omit the old notice and make no promise of private conversations', !notice.test(top) && !falsePrivacy.test(top));
  var panelSrc = rd('src/components/HubChats.jsx');
  check('the shared panel omits the notice in both languages and keeps the unsent warning above the current view',
    !/data-hub-chats="owner-line"/.test(panelSrc) && !notice.test(panelSrc) && !falsePrivacy.test(panelSrc) &&
    /data-hub-chats="close-panel"[\s\S]{0,550}\{lostId \? \([\s\S]{0,130}data-hub-chats="not-sent"[\s\S]{0,1600}\) : null\}\s*(\{agreeLost \? \([\s\S]{0,1300}\) : null\}\s*)?(\{\(view !== 'list' \|\| finding \|\| agreeing\) && others\.length \? \([\s\S]{0,1200}\) : null\}\s*)?(<ChatWalk at=\{steps\} onGo=\{openChatHere\} \/>\s*)?\{bodyView\}/.test(panelSrc)); // v55.83-AMO: the row with Previous and Next stands between them
  check('the earlier builds are still listed', ["version: 'v55.83-AIG'", "version: 'v55.83-AIC.3'", "version: 'v55.83-AIC.2'", "version: 'v55.83-AIB'", "version: 'v55.83-AHX'"].every(function (s) { return news.indexOf(s) > 0; }));
  var runner = rd('scripts/run-accounting-bank-regression.js');
  check('this test is in the runner list', runner.indexOf("{ f: 'test-conversations.js', label: 'new'") > 0);
  var mineFiles = ['src/lib/chats.js', 'src/lib/chats-server.js', 'src/app/api/chats/route.js', 'src/components/HubChats.jsx', 'sql/v55-83-AIH-conversations.sql', '__tests__/test-conversations.js'].map(rd).join('\n') + top;
  check('no real staff member, customer or account is named in the new files', !new RegExp(['Yas' + 'meen', 'Jas' + 'mine', 'Hai' + 'tham', 'Lo' + 'gan', 'Ta' + 'mer', 'Mah' + 'moud', 'Kro' + 'nos', 'Pre' + 'mier'].join('|'), 'i').test(mineFiles));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  finished = true;
  process.exitCode = fail ? 1 : 0;
})().catch(function (e) { console.log('TEST CRASHED: ' + (e && e.stack || e)); });

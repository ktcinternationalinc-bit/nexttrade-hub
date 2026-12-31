// Search in Messages, and a subject for every conversation — v55.83-AKF.
// Max 25 Dec 2026: "a search engine that we can search for certain keywords or search for certain people that we sent it to, maybe we
// should have a subject line. A really intuitive search engine"; "subject line should always show in the messages main portal so we can
// quickly see what each conversation represents".
// PROVES (the REAL rules, the REAL server code with a pretend database, the REAL screens running; no network, no live data; invented people):
//   1. the rules: words, Arabic, numbers with and without dashes, marks, the cut-out piece, the days;
//   2. the server: only the signed-in person's own messages, nothing is written by looking, subjects, and all as before until the script was run;
//   3. the screen: the box, the wait while typing, late answers, opening a message where it was written, more, a failed search;
//   4. the subject: always the first line, needed for a new conversation, added later, and (since ALH, Max 27 Dec 2026) first in a phone alert.
// The database script itself is checked on a real local database outside the repo (see the head of the script).
//   node __tests__/test-message-search.js
var fs = require('fs'); var path = require('path'); var Module = require('module');
var ROOT = process.env.HUB_ROOT || path.join(__dirname, '..');
var pass = 0, fail = 0, finished = false; process.exitCode = 1;
process.on('exit', function () { if (!finished) { console.log('TEST STOPPED BEFORE ITS END'); } });
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// ── a small pretend React: every component has its own list of hooks, the tree comes out fully drawn, as plain objects
var stores = {}, hooks = [], idx = 0, pend = [], dirty = false;
function sameDeps(a, b) { return a && b && a.length === b.length && a.every(function (x, i) { return Object.is(x, b[i]); }); }
var React = {
  createElement: function (type, props) { return { type: type, key: props && props.key, props: Object.assign({}, props || {}, { children: [].slice.call(arguments, 2) }) }; }, Fragment: 'fragment',
  useState: function (init) { var list = hooks; var i = idx++; if (!list[i]) { list[i] = { v: typeof init === 'function' ? init() : init }; }
    return [list[i].v, function (n) { var o = list[i].v; var v = typeof n === 'function' ? n(o) : n; if (!Object.is(o, v)) { list[i].v = v; dirty = true; } }]; },
  createContext: function (v) { return { v: v }; }, useContext: function (c) { return c.v; }, // v55.83-ALV: the language of the calendar
  useRef: function (v) { var i = idx++; if (!hooks[i]) { hooks[i] = { current: v }; } return hooks[i]; },
  useMemo: function (fn) { idx++; return fn(); }, useCallback: function (fn) { idx++; return fn; },
  useEffect: function (fn, deps) { var list = hooks; var i = idx++; var h = list[i]; if (!h || !deps || !sameDeps(h.deps, deps)) { list[i] = { deps: deps, off: h && h.off }; pend.push(function () { if (h && h.off) { h.off(); } list[i].off = fn() || null; }); } },
};
React.default = React; React.__esModule = true;
var load = Module._load;
Module._load = function (n) { if (n === 'react') { return React; } if (n === 'react-dom') { return { createPortal: function (x) { return x; } }; } return load.apply(this, arguments); };
require(path.join(ROOT, 'node_modules', 'sucrase', 'register'));
function render(t, at) {
  if (Array.isArray(t)) { return t.map(function (x, i) { return render(x, at + '/' + (x && x.key !== undefined && x.key !== null ? 'k' + x.key : i)); }); }
  if (!t || typeof t !== 'object') { return t; }
  if (typeof t.type === 'function') {
    var here = at + ':' + t.type.name; var keep = [hooks, idx]; hooks = stores[here] = stores[here] || []; idx = 0;
    var out = t.type(t.props); hooks = keep[0]; idx = keep[1];
    return render(out, here);
  }
  return { type: t.type, props: Object.assign({}, t.props, { children: render(t.props.children, at + '/' + String(t.type)) }) };
}

// ── the pretend clock and window
var clock = Date.parse('2026-12-25T15:00:00Z'); var timers = []; var timerN = 0; var realNow = Date.now;
Date.now = function () { return clock; };
global.setTimeout = function (fn, ms) { timers.push({ id: ++timerN, at: clock + (Number(ms) || 0), fn: fn }); return timerN; };
global.clearTimeout = function (id) { timers = timers.filter(function (t) { return t.id !== id; }); };
global.setInterval = function (fn, ms) { timers.push({ id: ++timerN, at: clock + ms, fn: fn, every: ms }); return timerN; };
global.clearInterval = global.clearTimeout;
global.document = { visibilityState: 'visible', addEventListener: function () {}, removeEventListener: function () {} };
global.window = { innerWidth: 420, addEventListener: function () {}, removeEventListener: function () {} };

var CF = require(path.join(ROOT, 'src/lib/chat-find.js')); var FS = require(path.join(ROOT, 'src/lib/chat-find-server.js'));
var CH = require(path.join(ROOT, 'src/lib/chats.js')); var CS = require(path.join(ROOT, 'src/lib/chats-server.js'));
var HC = require(path.join(ROOT, 'src/components/HubChats.jsx')); var FI = require(path.join(ROOT, 'src/components/ChatFind.jsx')); var LK = require(path.join(ROOT, 'src/components/chat-look.jsx'));
var DANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', LEE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', KIM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', GONE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
var C1 = '11111111-1111-4111-8111-111111111111', C2 = '22222222-2222-4222-8222-222222222222', C3 = '33333333-3333-4333-8333-333333333333', M1 = '99999999-9999-4999-8999-999999999991', M2 = '99999999-9999-4999-8999-999999999992', M3 = '99999999-9999-4999-8999-999999999993';
var NAMES = {}; NAMES[DANA] = 'Dana'; NAMES[SAM] = 'Sam'; NAMES[LEE] = 'Lee'; NAMES[KIM] = 'Kim'; function nameOf(id) { return NAMES[id] || ''; }

// ── a pretend database for the server code: it writes down what was asked and with which columns
function makeDb(on) {
  var db = { t: { hub_chats: [], hub_chat_members: [], hub_chat_lines: [], hub_loop_events: [], hub_push_subscriptions: [], users: [], announcements: [] }, asked: [], rpcs: [], writes: [], find: function () { return []; }, n: 500 };
  db.rpc = async function (name, args) {
    db.rpcs.push([name, args]);
    if (!on) { return { data: null, error: { code: 'PGRST202', message: 'no function' } }; }
    if (name === 'hub_messages_version') { return { data: 1, error: null }; }
    var r = db.find(args); return r === null ? { data: null, error: { message: 'fault' } } : { data: r, error: null };
  };
  db.from = function (table) {
    var q = { op: 'select', f: [], lim: 1e6, ord: null, cols: '' }; var api = {};
    var num = function (v) { return typeof v === 'number' ? v : /^\d+$/.test(String(v)) ? Number(v) : String(v); };
    var run = function () {
      var rows = db.t[table]; var hit = rows.filter(function (r) { return q.f.every(function (f) { return f(r); }); });
      if (q.op === 'select') { db.asked.push(table + ' ' + q.cols); } else { db.writes.push(table + ':' + q.op); }
      if (q.op === 'insert' || q.op === 'upsert') {
        var made = (Array.isArray(q.p) ? q.p : [q.p]).map(function (p) { return Object.assign(table === 'hub_chats' ? { id: C3, started_at: new Date(clock).toISOString(), closed_at: null, last_line_id: 0, last_line_at: new Date(clock).toISOString() } : { id: ++db.n, at: new Date(clock).toISOString() }, p); });
        made.forEach(function (p) { rows.push(p); }); return { data: made, error: null };
      }
      if (q.op === 'update') {
        if (table === 'hub_chats' && q.p.subject && hit[0] && rows.some(function (o) { return o !== hit[0] && !o.closed_at && !hit[0].closed_at && o.people_key === hit[0].people_key && String(o.subject || '').toLowerCase() === q.p.subject.toLowerCase(); })) { return { data: null, error: { code: '23505', message: 'duplicate key' } }; }
        hit.forEach(function (r) { Object.assign(r, q.p); }); return { data: hit, error: null };
      }
      if (q.ord) { hit = hit.slice().sort(function (a, b) { var x = num(a[q.ord[0]]), y = num(b[q.ord[0]]); return (x < y ? -1 : x > y ? 1 : 0) * (q.ord[1] ? 1 : -1); }); }
      return { data: hit.slice(0, q.lim).map(function (r) { return Object.assign({}, r); }), error: null };
    };
    var w = function (fn) { return function (a, b, c) { q.f.push(fn(a, b, c)); return api; }; };
    Object.assign(api, { select: function (c) { q.cols = c || ''; return api; }, insert: function (p) { q.op = 'insert'; q.p = p; return api; }, upsert: function (p) { q.op = 'upsert'; q.p = p; return api; }, update: function (p) { q.op = 'update'; q.p = p; return api; },
      eq: w(function (k, v) { return function (r) { return String(r[k]) === String(v); }; }), neq: w(function (k, v) { return function (r) { return String(r[k]) !== String(v); }; }), is: w(function (k, v) { return function (r) { return (r[k] === undefined ? null : r[k]) === v; }; }),
      not: w(function (k) { return function (r) { return r[k] !== null && r[k] !== undefined; }; }), contains: w(function (k, v) { return function (r) { return v.every(function (x) { return (r[k] || []).indexOf(x) >= 0; }); }; }), in: w(function (k, v) { return function (r) { return v.map(String).indexOf(String(r[k])) >= 0; }; }),
      gt: w(function (k, v) { return function (r) { return num(r[k]) > num(v); }; }), gte: w(function (k, v) { return function (r) { return num(r[k]) >= num(v); }; }), lt: w(function (k, v) { return function (r) { return num(r[k]) < num(v); }; }), lte: w(function (k, v) { return function (r) { return num(r[k]) <= num(v); }; }),
      or: function () { q.f.push(function () { return false; }); return api; }, order: function (k, o) { q.ord = q.ord || [k, !!(o && o.ascending)]; return api; }, limit: function (n) { q.lim = n; return api; }, then: function (a, b) { return Promise.resolve().then(run).then(a, b); } });
    return api;
  };
  [DANA, SAM, LEE, KIM].forEach(function (id) { db.t.users.push({ id: id, name: NAMES[id], active: true, created_at: '2026-01-01T00:00:00Z' }); }); db.t.users.push({ id: GONE, name: 'Pat', active: true, created_at: '2026-12-20T00:00:00Z' });
  var chat = function (id, people, subject) { db.t.hub_chats.push({ id: id, started_by: people[0], people: people, people_key: people.slice().sort().join(','), about_message: null, subject: subject, closed_at: null, last_line_id: id === C1 ? 99 : 100, started_at: '2026-12-20T10:00:00Z', last_line_at: '2026-12-20T10:00:00Z' }); people.forEach(function (p) { db.t.hub_chat_members.push({ chat_id: id, person_id: p, read_line_id: 0 }); }); };
  chat(C1, [DANA, SAM], 'Container prices'); chat(C2, [DANA, SAM], null);
  for (var i = 1; i <= 100; i++) { db.t.hub_chat_lines.push({ id: i, chat_id: i % 2 ? C1 : C2, person_id: i % 3 ? DANA : SAM, kind: 'text', body: 'line ' + i, at: new Date(clock - (200 - i) * 60000).toISOString() }); }
  db.t.announcements.push({ id: M1, title: 'New price list', body: 'From January', posted_by: LEE, target_user: null, active: true, created_at: '2026-12-10T10:00:00Z' }, { id: M2, title: 'For Sam', body: 'x', posted_by: LEE, target_user: SAM, active: false, created_at: '2026-12-10T10:00:00Z' });
  return db;
}
function row(o) { return Object.assign({ kind: 'line', id: '1', chat_id: C1, at: '2026-12-22T10:00:00Z', from_id: DANA, to_id: null, people: [DANA, SAM], subject: 'Container prices', body: 'The container price is $2,150', near: 0, total: 1 }, o); }

// ── the pretend Hub behind the screen, and drawing
var hub, calls, hold, tree;
function resetHub() {
  calls = []; hold = null;
  hub = { more: true, rows: [
    { id: C1, open: true, people: [DANA, SAM, LEE], subject: 'Container prices', fresh: 1, last: { person_id: SAM, kind: 'text', text: 'Good.' }, last_line_at: '2026-12-22T15:31:00Z' },
    { id: C2, open: true, people: [DANA, KIM], subject: '', fresh: 0, last: { person_id: KIM, kind: 'text', text: 'Yes' }, last_line_at: '2026-12-21T15:31:00Z' }], found: null };
}
var HITS = [1, 2, 3].map(function (n) { return { kind: 'line', id: String(50 - n), chat: C1, at: '2026-12-22T15:0' + (9 - n) + ':00Z', from: n === 2 ? DANA : SAM, people: [DANA, SAM, LEE], subject: 'Container prices', text: 'price number ' + n }; });
function answer(b) {
  if (b.action === 'list') { return { ok: true, ready: true, more: hub.more, list: hub.rows, boxes: [], waiting: 0 }; }
  if (b.action === 'find') { return hub.found ? hub.found(b) : { ok: true, words: CF.findWords(b.text), near: false, chats: [], agreements: [], messages: b.skip ? [HITS[2]] : HITS.slice(0, 2), total: 3, more: !b.skip }; }
  if (b.action === 'around') { return b.before ? { ok: true, chat: { id: C1, people: [DANA, SAM, LEE], subject: 'Container prices', closed_at: null }, lines: [ln(20, SAM, 'much earlier')], older: false } : { ok: true, chat: { id: C1, people: [DANA, SAM, LEE], subject: 'Container prices', closed_at: null }, lines: [ln(46, DANA, 'before it'), ln(Number(b.line), SAM, 'price number 1'), { id: 60, chat_id: C1, person_id: LEE, kind: 'subject', body: 'Container prices', at: '2026-12-22T16:00:00Z' }], older: true, newer: false }; }
  if (b.action === 'team') { return { ok: true, message: { id: M1, title: 'New price list', text: 'From January', from: LEE, to: null, at: '2026-12-10T10:00:00Z', off: true } }; }
  if (b.action === 'subject') { if (b.subject === 'Container prices') { return { ok: false, why: 'same_subject', error: 'The same people already have an open conversation with this subject.', other: C1 }; } hub.rows = hub.rows.map(function (r) { return r.id === b.id ? Object.assign({}, r, { subject: b.subject }) : r; }); return { ok: true, subject: b.subject }; }
  if (b.action === 'open' || b.action === 'look') { var r = hub.rows.filter(function (x) { return x.id === b.id; })[0] || { people: [DANA, SAM], subject: 'x' }; return { ok: true, chat: { id: b.id, people: r.people, subject: r.subject, closed_at: null }, members: [], lines: b.after ? [] : [ln(47, SAM, 'price number 1')], more: false, marks: [] }; }
  if (b.action === 'start') { return { ok: true, id: C3 }; }
  return { ok: true };
}
function ln(id, who, body) { return { id: id, chat_id: C1, person_id: who, kind: 'text', body: body, at: '2026-12-22T15:08:00Z' }; }
function call(b) { calls.push(b); if (hold && hold.action === b.action && !hold.ok) { var h = hold; return new Promise(function (ok) { h.ok = ok; }); } return Promise.resolve(JSON.parse(JSON.stringify(answer(b)))); }
var TEAM = [SAM, LEE, KIM].map(function (id) { return { id: id, name: NAMES[id], active: true }; }).concat([{ id: GONE, name: 'Pat', active: false }]);
function draw() { var n = 0; do { dirty = false; pend = []; tree = render(React.createElement(HC.default, { call: call, signedIn: true, myId: DANA, teamUsers: TEAM, fmtWhen: function (v) { return String(v).substring(5, 16); } }), 'root'); pend.forEach(function (f) { f(); }); n++; } while (dirty && n < 50); }
async function settle() { for (var i = 0; i < 6; i++) { await new Promise(function (r) { setImmediate(r); }); draw(); } }
async function later(ms) { var end = clock + ms; while (clock < end) { clock = Math.min(end, clock + 50); var due = timers.filter(function (t) { return t.at <= clock; }); for (var i = 0; i < due.length; i++) { var t = due[i]; if (timers.indexOf(t) < 0) { continue; } if (t.every) { t.at = clock + t.every; } else { timers = timers.filter(function (x) { return x !== t; }); } t.fn(); } if (due.length) { await settle(); } } await settle(); }
function all(m, t, out) { out = out || []; t = t === undefined ? tree : t; if (Array.isArray(t)) { t.forEach(function (x) { all(m, x, out); }); } else if (t && typeof t === 'object') { if (t.props['data-hub-chats'] === m) { out.push(t); } all(m, t.props.children, out); } return out; }
function words(t) { if (t === null || t === undefined || typeof t === 'boolean') { return ''; } if (typeof t !== 'object') { return String(t); } if (Array.isArray(t)) { return t.map(words).join(''); } return words(t.props.children); }
function say(m, n) { var x = all(m)[n || 0]; return x ? words(x) : null; }
async function press(m, n) { var x = all(m)[n || 0]; if (!x) { throw new Error('not on the screen: ' + m); } if (x.props.disabled) { return false; } x.props.onClick(); await settle(); return true; }
async function type(m, v) { all(m)[0].props.onChange({ target: { value: v } }); draw(); await settle(); }
async function fresh(before) { HC.forgetChats(); stores = {}; timers = []; clock += 3600000; global.window.innerWidth = 420; resetHub(); if (before) { before(); } draw(); await settle(); HC.openChatsPanel(); await settle(); }
var finds = function () { return calls.filter(function (c) { return c.action === 'find'; }); };

(async function () {
  console.log('\n1. The rules');
  check('small and big letters, Arabic spellings and Arabic digits are one', CF.foldText('PRICE') === 'price' && CF.foldText('أسعار') === CF.foldText('اسعار') && CF.foldText('حاوية') === CF.foldText('حاويه') && CF.foldText('١٠٠٢') === '1002' && CF.foldText('أَسْعَار') === 'اسعار');
  check('a number is found with and without its dashes and commas', CF.findMarks('Release 1002-9001', CF.findWords('10029001')).length === 1 && CF.findMarks('Release 1002-9001', CF.findWords('1002-9001')).length === 1 && CF.findMarks('It is $2,150', CF.findWords('2150')).length === 1);
  check('a number is not found in the middle of a longer one, but its beginning and end are', CF.findMarks('1002-9001', ['290']).length === 0 && CF.findMarks('1002-9001', ['9001']).length === 1 && CF.findMarks('1002-9001', ['1002']).length === 1);
  check('several words, each once, "prices" also finds "price", signs around a word do not count', eq(CF.findWords('  Prices, prices (container)! '), ['price', 'container']) && eq(CF.findWords('الأسعار'), ['اسعار']));
  check('one letter is not enough, two are', !CF.canFind('a') && CF.canFind('ab') && !CF.canFind('  ') && !CF.canFind('!!'));
  var parts = CF.markParts('The Container price is good', ['container', 'price']);
  check('the found words are marked and no letter is lost', parts.map(function (p) { return p.t; }).join('') === 'The Container price is good' && eq(parts.filter(function (p) { return p.on; }).map(function (p) { return p.t; }), ['Container', 'price']));
  check('a spelling mistake marks the word that comes closest, only when asked to', CF.findMarks('The container is here', ['contaner'], true).length === 1 && CF.findMarks('The container is here', ['contaner']).length === 0 && CF.findMarks('Good morning', ['contaner'], true).length === 0);
  var long = new Array(60).join('word ') + 'the agreement stands ' + new Array(60).join('more ');
  var cut = CF.findSnippet(long, ['agreement']);
  check('of a long message the piece around the word shows', cut.indexOf('agreement') > 0 && cut.length < 175 && cut.charAt(0) === '…' && cut.slice(-1) === '…');
  var now = Date.parse('2026-12-25T02:00:00Z'); // still 24 December in New York
  check('days are days in New York, in winter and in summer', eq(CF.findDates('today', '', '', now), { from: '2026-12-24T05:00:00.000Z', to: null }) && eq(CF.findDates('days', '2026-07-01', '2026-07-01', now), { from: '2026-07-01T04:00:00.000Z', to: '2026-07-02T04:00:00.000Z' }));
  check('the last 7 days, this year, two days the other way round, a day that does not exist', CF.findDates('7', '', '', now).from === '2026-12-18T05:00:00.000Z' && CF.findDates('year', '', '', now).from === '2026-01-01T05:00:00.000Z' && eq(CF.findDates('days', '2026-12-10', '2026-12-01', now), CF.findDates('days', '2026-12-01', '2026-12-10', now)) && CF.findDates('days', '2026-02-31', '', now).from === null);
  // v55.83-AMB (Max 28 Dec 2026: "should be greyed out if closed or agreements all signed")
  check('AMB: a result is done when its conversation is closed, or a team message was archived; otherwise it is not', CF.findDone({ kind: 'line', closed: true }) === 'Closed' && CF.findDone({ kind: 'line' }) === '' && CF.findDone({ kind: 'chat', closed: true }) === 'Closed' && CF.findDone({ kind: 'team', off: true }) === 'Archived' && CF.findDone({ kind: 'team' }) === '' && CF.findDone(null) === '');
  check('AMB: what the list on the screen knows now counts before what the search said, both ways', CF.findDone({ kind: 'line', closed: true }, true) === '' && CF.findDone({ kind: 'line' }, false) === 'Closed' && CF.findDone({ kind: 'line', closed: true }, undefined) === 'Closed' && CF.findDone({ kind: 'team', off: true }, true) === 'Archived');

  console.log('\n2. The server');
  CS.forgetMore(); var off = makeDb(false);
  var r = await CS.myChats(off, DANA, false, clock);
  check('before the script was run: Messages works as before, and no new column is asked for', r.ok && r.ready && r.list.length === 2 && !off.asked.some(function (a) { return /^hub_chat/.test(a) && /subject|agreement_id/.test(a); }), [r, off.asked]);
  check('before the script was run: search and subjects say they are not switched on, nothing is written', (await FS.findMessages(off, DANA, { text: 'price' })).why === 'more_off' && (await CS.nameChat(off, DANA, C1, 'x')).why === 'more_off' && (await CS.startChat(off, DANA, [KIM], 'hello', null, {}, clock, { subject: 'Rent', key: 'k-0000000001' })).why === 'more_off' && !off.writes.length, off.writes);
  CS.forgetMore(); var db = makeDb(true); db.find = function (a) { return a.p_near ? [] : [row({ total: 45 })].concat([row({ kind: 'chat', id: null, body: null }), row({ kind: 'team', id: M1, chat_id: null, to_id: null, subject: 'New price list', body: 'price' })]); };
  var f = await FS.findMessages(db, DANA, { text: 'Prices', person: SAM.toUpperCase(), from: '2026-12-01T05:00:00Z', to: 'rubbish', skip: 20, me: LEE, p_me: LEE, userId: LEE });
  var asked = db.rpcs.filter(function (x) { return x[0] === 'hub_find_messages'; })[0][1];
  check('the database is asked for the signed-in person only, whatever else the screen sends', asked.p_me === DANA && JSON.stringify(asked).indexOf(LEE) === -1 && eq(asked.p_words, ['price']) && asked.p_person === SAM && asked.p_from === '2026-12-01T05:00:00.000Z' && asked.p_to === null && asked.p_skip === 20 && asked.p_take === 20, asked);
  check('the door hands over the person of the sign-in, never one from the request', /findMessages\(db, me, body\)/.test(rd('src/app/api/chats/route.js')) && /linesAround\(db, me, body\.id, body\)/.test(rd('src/app/api/chats/route.js')) && /teamMessage\(db, me, body\.id\)/.test(rd('src/app/api/chats/route.js')) && /nameChat\(db, me, body\.id, body\.subject\)/.test(rd('src/app/api/chats/route.js')) && /var me = who\.userId;/.test(rd('src/app/api/chats/route.js')));
  check('messages, team messages and conversations come apart; the total and "more" are right', f.ok && f.messages.length === 2 && f.messages[1].kind === 'team' && f.chats.length === 1 && f.total === 45 && f.more === true && !f.near, f);
  check('nothing to look for: the database is not asked', (await FS.findMessages(db, DANA, { text: 'a' })).idle === true && (await FS.findMessages(db, '', { text: 'price' })).idle === true && db.rpcs.filter(function (x) { return x[0] === 'hub_find_messages'; }).length === 1);
  db.find = function (a) { return a.p_near ? [row({ near: 0.6 }), row({ id: '2', subject: '', body: 'Good morning', near: 0.36 })] : []; };
  var n = await FS.findMessages(db, DANA, { text: 'contaner' });
  check('a spelling mistake: what comes closest, and only what really is close', n.near === true && n.messages.length === 1 && n.total === 1 && n.more === false, n);
  db.rpcs = []; await FS.findMessages(db, DANA, { text: '9001' });
  check('a number is never guessed', db.rpcs.filter(function (x) { return x[0] === 'hub_find_messages'; }).length === 1);
  db.find = function () { return null; };
  check('a failed search says so', (await FS.findMessages(db, DANA, { text: 'price' })).why === 'read');
  // v55.83-AMB: where each result stands
  var cl = makeDb(true); cl.t.hub_chats[0].closed_at = '2026-12-23T10:00:00Z'; // C1 was closed, C2 is open; M2 was archived, M1 was not
  cl.find = function () { return [row({ id: '5', total: 4 }), row({ id: '6', chat_id: C2, subject: '', total: 4 }), row({ kind: 'team', id: M2, chat_id: null, subject: 'For Sam', body: 'price', total: 4 }), row({ kind: 'team', id: M1, chat_id: null, subject: 'New price list', body: 'price', total: 4 }), row({ kind: 'chat', id: null, body: null }), row({ kind: 'chat', id: null, body: null, chat_id: C2 })]; };
  var st = await FS.findMessages(cl, DANA, { text: 'price' });
  check('AMB: the answer says which conversation is closed and which team message was archived, and nothing about the others', st.ok && st.messages.length === 4 && st.messages[0].closed === true && !('closed' in st.messages[1]) && st.messages[2].off === true && !('off' in st.messages[3]) && !('closed' in st.messages[2]) && st.chats.length === 2 && st.chats[0].closed === true && !('closed' in st.chats[1]), st);
  check('AMB: for that only "closed" and "archived" are read, of what was found, and nothing is written', cl.asked.indexOf('hub_chats id, closed_at') !== -1 && cl.asked.indexOf('announcements id, active') !== -1 && !cl.writes.length, cl.asked);
  cl.asked = []; cl.find = function () { return []; }; await FS.findMessages(cl, DANA, { text: '9001' });
  check('AMB: nothing found, nothing more is read', cl.asked.indexOf('hub_chats id, closed_at') === -1 && cl.asked.indexOf('announcements id, active') === -1, cl.asked);
  var bad = makeDb(true); bad.t.hub_chats[0].closed_at = '2026-12-23T10:00:00Z'; bad.find = function () { return [row({ id: '5' })]; }; var realFrom = bad.from;
  bad.from = function (t) { var q = realFrom(t); var sel = q.select; q.select = function (c) { if (t === 'hub_chats' && c === 'id, closed_at') { var no = { in: function () { return no; }, limit: function () { return no; }, then: function (a, b) { return Promise.resolve({ data: null, error: { message: 'fault' } }).then(a, b); } }; return no; } return sel(c); }; return q; };
  check('AMB: when that cannot be read the search says it did not work: a closed one is never shown as open', (await FS.findMessages(bad, DANA, { text: 'price' })).why === 'read');
  var a = await FS.linesAround(db, DANA, C1, { line: 51 });
  check('a message opens with what was said before and after it', a.ok && a.lines.some(function (l) { return l.id === 51; }) && a.lines[0].id === 1 && a.lines[a.lines.length - 1].id === 99 && a.lines.every(function (l) { return l.chat_id === C1; }), { n: a.lines && a.lines.length });
  var many = makeDb(true); for (var i = 101; i <= 300; i++) { many.t.hub_chat_lines.push({ id: i, chat_id: C1, person_id: SAM, kind: 'text', body: 'x', at: '2026-12-24T10:00:00Z' }); }
  var far = await FS.linesAround(many, DANA, C1, { line: 200 }); var next = await FS.linesAround(many, DANA, C1, { after: far.lines[far.lines.length - 1].id });
  check('in a long conversation 40 on each side, and the next ones follow without a gap', far.lines.length === 80 && far.older && far.newer && next.lines[0].id === far.lines[79].id + 1 && !next.older);
  check('only in a conversation this person is in, and only a message that is in it', (await FS.linesAround(db, LEE, C1, { line: 51 })).why === 'not_yours' && (await FS.linesAround(db, DANA, C1, { line: 50 })).why === 'not_yours' && (await FS.linesAround(db, DANA, C1, {})).why === 'bad');
  check('looking writes nothing: nobody sees "opened" for it', !db.writes.length && !many.writes.length, db.writes);
  check('a team message opens for the people it was sent to, its writer, and everybody who was there', (await FS.teamMessage(db, DANA, M1)).ok && (await FS.teamMessage(db, SAM, M2)).ok && (await FS.teamMessage(db, LEE, M2)).ok && (await FS.teamMessage(db, DANA, M2)).why === 'not_yours' && (await FS.teamMessage(db, GONE, M1)).why === 'not_yours');
  var nm = await CS.nameChat(db, SAM, C2, '  Office   rent ');
  check('anyone in it gives a conversation its subject; a small line says who', nm.ok && nm.subject === 'Office rent' && db.t.hub_chats[1].subject === 'Office rent' && db.t.hub_chat_lines.filter(function (l) { return l.kind === 'subject' && l.person_id === SAM && l.body === 'Office rent' && l.chat_id === C2; }).length === 1);
  check('nobody is rung for it', !db.t.hub_loop_events.length && (await CS.myChats(db, DANA, false, clock)).list.every(function (x) { return x.last === null || x.last.kind === 'text'; }));
  var tw = await CS.nameChat(db, SAM, C2, 'container prices');
  check('two open conversations of the same people never have the same subject: it names the other one', tw.why === 'same_subject' && tw.other === C1 && db.t.hub_chats[1].subject === 'Office rent', tw);
  check('not for somebody who is not in it, and never empty', (await CS.nameChat(db, LEE, C1, 'x')).why === 'not_yours' && (await CS.nameChat(db, DANA, C1, '   ')).why === 'no_subject');
  var st = await CS.startChat(db, DANA, [SAM], 'About the rent of 2027', null, {}, clock, { subject: 'Rent 2027', key: 'k-0000000002' });
  check('another subject with the same people is a conversation of its own; the same subject goes to the open one', st.ok && !st.existed && db.t.hub_chats.length === 3 && db.t.hub_chats[2].subject === 'Rent 2027' && (await CS.startChat(db, DANA, [SAM], 'again', null, {}, clock, { subject: 'RENT 2027', key: 'k-0000000003' })).existed === true && db.t.hub_chats.length === 3, st);
  var rp = await CS.replyToMessage(db, DANA, M1, 'Thank you', {}, clock, 'k-0000000004'); var made = db.t.hub_chats.filter(function (c) { return c.about_message === M1; });
  check('a reply to a team message gets the title of that message as its subject', rp.ok && made.length === 1 && made[0].subject === 'New price list', rp);
  check('the phone alert says who wrote and the subject, never what was written (ALH)', /^Subject: Rent 2027\nOpen it /.test(CH.chatPush(C1, 'Dana', { subject: 'Rent 2027', body: 'the words', text: 'the words' }).body) && JSON.stringify(CH.chatPush(C1, 'Dana', { subject: 'Rent 2027', body: 'the words', text: 'the words' })).indexOf('the words') === -1);

  console.log('\n3. The screen: search');
  await fresh(function () { hub.more = false; hub.rows.forEach(function (x) { x.subject = ''; }); });
  check('until the script was run: no search box, no subject field, the list as before', !all('find-bar').length && all('row').length === 2 && !all('row-subject').length && !all('row-add-subject').length && say('row-who') === 'Sam, Lee (group)');
  await press('new'); check('... and a new conversation asks for no subject', !all('new-subject').length);
  await fresh();
  check('the search box stands on top of the list; everybody can be picked, also who left', all('find-bar').length === 1 && all('row').length === 2 && words(all('find-person')[0]) === 'Any personKimLeeSamPat (left)', words(all('find-person')[0]));
  await type('find-text', 'p'); await later(2000);
  check('one letter: the list stays, the Hub is not asked', !finds().length && all('row').length === 2);
  await type('find-text', 'pr'); await later(100); await type('find-text', 'pri'); await later(100); await type('find-text', 'price');
  check('while typing the Hub is not asked', !finds().length && say('find-busy') === 'Searching…');
  await later(400);
  check('it is asked once, when the typing stopped', finds().length === 1 && finds()[0].text === 'price' && finds()[0].person === null && finds()[0].from === null);
  check('the results: how many, subject, who to whom, the word marked', say('find-count') === '3 messages found · newest first' && all('find-row').length === 2 && /^Container pricesSam to you and Lee · /.test(say('find-row')) && all('marked', all('find-row')[0]).map(words).join('|') === 'price|price', [say('find-count'), say('find-row')]);
  await press('find-more');
  check('Show more brings the next ones, none twice, and then is gone', finds()[1].skip === 2 && all('find-row').length === 3 && !all('find-more').length);
  await press('find-row', 0);
  var ar = calls.filter(function (c) { return c.action === 'around'; })[0];
  check('pressing a result opens the conversation at that message', ar.id === C1 && ar.line === '49' && all('found-here').length === 1 && /Found here/.test(say('found-here')) && all('marked', all('found-here')[0]).length === 1 && all('found-line').length === 1);
  check('small lines in it are readable: who set the subject', /^Lee set the subject: Container prices · /.test(say('system-line')));
  check('looking at it does not count as opened', !calls.some(function (c) { return c.action === 'open' || c.action === 'look'; }));
  await press('found-earlier'); check('earlier messages come on top', words(all('found-lines')[0]).indexOf('much earlier') >= 0 && !all('found-earlier').length && calls.filter(function (c) { return c.before === 46; }).length === 1);
  check('the newest result has no newer one; Older goes on to the next', (await press('found-newer')) === false && (await press('found-older')) && calls.filter(function (c) { return c.action === 'around' && c.line === '48'; }).length === 1);
  await press('found-back'); check('back on a phone: the same results again, nothing asked again', all('find-row').length === 3 && finds().length === 2);
  await press('find-row', 0); await press('found-newest');
  check('Open and reply opens the real conversation', all('thread-title').length === 1 && calls.some(function (c) { return c.action === 'open' && c.id === C1; }));
  await press('to-list'); check('back from there: the search is still there', all('find-row').length === 3 && all('find-text')[0].props.value === 'price');
  await press('find-clear'); check('✕ empties it and the list is back', all('row').length === 2 && all('find-text')[0].props.value === '' && !all('find-row').length);
  await type('find-person', SAM); await later(400);
  check('a person alone is enough', finds().pop().person === SAM && finds().pop().text === '' && all('find-row').length === 2);
  await type('find-date', 'today'); await later(400); check('and a date', finds().pop().from !== null && finds().pop().person === SAM);
  await fresh(); hold = { action: 'find' }; await type('find-text', 'price'); await later(400); var slow = hold; hold = null;
  await type('find-text', 'rent'); await later(400); slow.ok({ ok: true, words: ['price'], near: false, chats: [], agreements: [], messages: [HITS[2]], total: 1, more: false }); await settle();
  check('a late answer for the words before is dropped', say('find-count') === '3 messages found · newest first' && all('find-row').length === 2);
  await fresh(function () { hub.found = function () { return { ok: false, why: 'read' }; }; }); await type('find-text', 'price'); await later(400);
  check('a search that did not work says so, never "nothing found"', /did not work/.test(say('find-failed')) && !all('find-none').length); hub.found = null; await press('find-again'); check('Try again works', all('find-row').length === 2);
  await fresh(function () { hub.found = function (b) { return { ok: true, words: CF.findWords(b.text), near: false, chats: [], agreements: [], messages: [], total: 0, more: false }; }; }); await type('find-text', 'zebra'); await type('find-person', SAM); await later(400);
  check('nothing found: it says for what, and offers any person and any date', /^Nothing found for “zebra”\./.test(say('find-none')) && all('find-any').length === 1); await press('find-any'); await later(400); check('... which keeps the words', finds().pop().text === 'zebra' && finds().pop().person === null);
  await fresh(function () { hub.found = function () { return { ok: true, words: ['contaner'], near: true, chats: [], agreements: [], messages: [Object.assign({}, HITS[0], { text: 'the container' })], total: 1, more: false }; }; }); await type('find-text', 'contaner'); await later(400);
  check('close ones say that they are only close', say('find-near') === '1 closeNothing has exactly “contaner”. These come closest.', say('find-near'));
  await fresh(function () { hub.found = function () { return { ok: true, words: ['price'], near: false, chats: [{ kind: 'chat', chat: C2, at: '2026-12-22T15:00:00Z', people: [DANA, KIM], subject: '' }], agreements: [], messages: [{ kind: 'team', id: M1, at: '2026-12-10T10:00:00Z', from: LEE, to: null, subject: 'New price list', text: 'From January' }], total: 1, more: false }; }; }); await type('find-text', 'price'); await later(400);
  check('a conversation found by its name stands on top; a team message says what it is', /^Kim/.test(say('find-chat')) && say('find-chats') === '1 conversation with this subject or name' && say('find-team') === 'Team message' && /Lee to everyone/.test(say('find-row')));
  await press('find-row'); check('a team message opens in full, and says when it was archived', /New price list/.test(say('found-team')) && /From January/.test(say('found-team')) && /Archived/.test(say('found-team')) && !all('found-newest').length);
  await fresh(); global.window.innerWidth = 1400; stores = {}; draw(); await settle(); await type('find-text', 'price'); await later(400); await press('find-row', 0);
  check('on a wide screen results and message stand side by side', all('find-row').length === 2 && all('found-here').length === 1 && !all('found-back').length && all('find-row')[0].props['aria-current'] === 'true');

  await fresh(); await type('find-text', 'price'); await later(600); await type('find-text', 'price of'); await press('find-row', 1); var mid = all('found').length === 1; await later(600);
  check('a result that is opened while newer results are on their way: what shows and what opens stay the same message', mid && (function () { var seen2 = calls.filter(function (c) { return c.action === 'around'; }); return seen2.length === 1 && (!all('found').length || String(seen2[0].line) === '48'); }()), calls.slice(-3));
  await fresh(); await type('find-text', 'price'); await later(600); await type('find-text', 'price of'); var asked2 = finds().length; await press('find-more'); check('"Show more" of the older results does nothing while the new ones are on their way', finds().length === asked2);

  // v55.83-AMB (Max 28 Dec 2026, to the results of one person: "should be greyed out if closed ... so i can see where we are if i am looking at each person inedvidually")
  var C9 = '44444444-4444-4444-8444-444444444444'; // a conversation that is not in the list on the screen
  await fresh(function () { hub.rows[1].open = false; hub.found = function () { return { ok: true, words: ['price'], near: false, chats: [{ kind: 'chat', chat: C9, at: '2026-12-22T15:00:00Z', people: [DANA, KIM], subject: 'Old prices', closed: true }], agreements: [],
    messages: [Object.assign({}, HITS[0], { closed: true }), Object.assign({}, HITS[1], { chat: C2 }), Object.assign({}, HITS[2], { chat: C9, closed: true }), { kind: 'team', id: M2, at: '2026-12-10T10:00:00Z', from: LEE, to: SAM, subject: 'For Sam', text: 'price', off: true }, { kind: 'team', id: M1, at: '2026-12-10T10:00:00Z', from: LEE, to: null, subject: 'New price list', text: 'price' }], total: 5, more: false }; }; });
  await type('find-person', SAM); await later(400);
  var dn = function () { return all('find-row').map(function (x) { return x.props['data-done'] || ''; }); }; var ink = function (i) { return all('find-row')[i].props.style.color; };
  check('AMB: a result is grey and says Closed when its conversation is closed, Archived for a team message; the others stay bright', eq(dn(), ['', 'Closed', 'Closed', 'Archived', '']) && ink(0) === LK.C.text && ink(1) === LK.C.mute && ink(2) === LK.C.mute && ink(3) === LK.C.mute && ink(4) === LK.C.text && eq(all('find-done', all('find-row')).map(words), ['Closed', 'Closed', 'Archived']), [dn(), all('find-done').map(words)]);
  check('AMB: a closed conversation found by its name is grey too', all('find-chat')[0].props['data-done'] === 'Closed' && all('find-chat')[0].props.style.color === LK.C.mute && eq(all('find-done', all('find-chat')).map(words), ['Closed']), say('find-chat'));
  check('AMB: one that was opened again since the search is bright, one that was closed since is grey', dn()[0] === '' && dn()[1] === 'Closed');
  var askedFinds = finds().length; hub.rows[0].open = false; hub.rows[1].open = true; await later(31000);
  check('AMB: closed and opened again while the results show: the rows follow by themselves, both ways, without a new search', eq(dn(), ['Closed', '', 'Closed', 'Archived', '']) && finds().length === askedFinds, [dn(), finds().length, askedFinds]);
  await press('find-row', 0); check('AMB: a grey result still opens where it was written', calls.filter(function (c) { return c.action === 'around'; }).length === 1 && all('found').length === 1);

  console.log('\n4. The subject');
  await fresh();
  check('the subject is always the first line, the people under it', say('row-subject', 0) === 'Container prices' && say('row-people', 0) === 'Sam, Lee (group)' && say('row-subject', 1) === 'No subject' && say('row-people', 1) === 'Kim' && all('row-add-subject').length === 1);
  await press('row-add-subject'); await type('subject-text', 'Container prices'); await press('subject-save');
  check('a subject the same people already have: it says so and opens the other one', /already have an open conversation/.test(say('subject-wrong')) && all('subject-other').length === 1);
  await type('subject-text', 'Office rent'); await press('subject-save');
  check('saved: it stands in the list at once', !all('subject-box').length && say('row-subject', 1) === 'Office rent' && !all('row-add-subject').length);
  await press('row', 1); check('on top of the conversation too, with the people under it, and it can be changed', /^Office rent$/.test(say('thread-title')) && say('name-chat') === 'Change subject');
  await press('name-chat'); await type('subject-text', 'Office rent 2027'); await press('subject-save'); check('... and shows at once', say('thread-title') === 'Office rent 2027');
  await fresh(); await press('new'); check('the names come forward with a press', all('pick').length === 0 && all('choose-people').length === 1); await press('choose-people'); all('pick')[0].props.children; var box = null; (function look(t) { if (Array.isArray(t)) { t.forEach(look); } else if (t && typeof t === 'object') { if (t.type === 'input' && t.props.type === 'checkbox' && !box) { box = t; } look(t.props.children); } }(tree)); box.props.onChange({ target: { checked: true } }); await settle(); await press('people-done'); check('Done: the names are away again, and the button says who it is for', all('pick').length === 0 && words(all('chosen')[0]).length > 0); await type('new-text', 'Please confirm');
  check('a new conversation is not started without a subject', (await press('start')) === false && !calls.some(function (c) { return c.action === 'start'; }));
  await type('new-subject', '  Price for   April '); await press('start'); var sent = calls.filter(function (c) { return c.action === 'start'; });
  check('with one it is, once, with the subject cleaned', sent.length === 1 && sent[0].subject === 'Price for April' && sent[0].text === 'Please confirm' && !!sent[0].key, sent);
  check('the box of a message shows the subject', /data-hub-chats="box-subject"/.test(rd('src/components/HubChats.jsx')) && /SUBJECT: <bdi>\{front\.subject\}/.test(rd('src/components/HubChats.jsx')));
  check('names as a person says them', LK.peopleWords([DANA, SAM, LEE], DANA, nameOf) === 'you, Sam and Lee' && LK.peopleWords([SAM], DANA, nameOf) === 'Sam' && FI.fromTo({ kind: 'line', from: DANA, people: [DANA, SAM, LEE] }, DANA, nameOf) === 'You to Sam and Lee');
  var AM = require(path.join(ROOT, 'src/components/AlertsMessages.jsx'));
  check('the owner\'s Alerts & messages list shows it too', /“Office rent”/.test(AM.messageWords({ kind: 'chat', from: DANA, to: [SAM], title: 'Office rent', detail: { lines: 3 } }, nameOf).under));

  console.log('\n5. What nobody may see');
  var seen = ['src/components/ChatFind.jsx', 'src/components/HubChats.jsx', 'src/components/chat-look.jsx', 'src/lib/chat-find.js', 'src/lib/chat-find-server.js'].map(rd).join('\n');
  check('no line promises that messages are private, and none says that somebody else can read them', !/\b(private|confidential|encrypted|nobody else can|only you can|admin can read|owner can read|can be read by)\b/i.test(seen.replace(/^\s*\/\/.*$/gm, '')));
  check('no message text is written to a log', !/console\.(log|info|warn|error)/.test(seen));
  check('the new code is in the plain style the build needs (server and rules)', ['src/lib/chat-find.js', 'src/lib/chat-find-server.js'].every(function (x) { var t = rd(x).replace(/\/\/.*$/gm, ''); return !/`|=>|\blet\b|\bconst\b/.test(t); }));

  finished = true; Date.now = realNow; process.exitCode = fail ? 1 : 0;
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(process.exitCode);
}()).catch(function (e) { console.log('STOPPED: ' + (e && e.stack)); process.exit(1); });

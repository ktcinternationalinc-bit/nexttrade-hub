// Agreements in Messages — v55.83-AKF.
// Max 25 Dec 2026: "find certain topics, agreements, whatever the case is. This is what we use for agreements, all that stuff"; "3: all of it".
// PROVES (the REAL rules, the REAL server code with a pretend database that refuses what the real one refuses, the REAL screens running;
// no network, no live data; invented people):
//   1. the rules: where an agreement stands, the names, the page to print;
//   2. the server: who may write, read, answer and take back; an answer counts once; a new version; nothing typed in a phone alert;
//   3. the box that asks: two presses for an answer, not while typing, put off, ask first, taken back meanwhile;
//   4. the list, the paper, the form, the line in a conversation; one send is one agreement;
//   5. v55.83-AKL: an agreement goes into an open conversation that exists (Max 26 Dec 2026);
//   6. v55.83-AKL: whoever wrote it can undo it: removed for everybody, with a note in the conversation; or move it to another one.
// The database script (locked words, answers for good) is checked on a real local database outside the repo (see the head of the script).
//   node __tests__/test-agreements.js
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

var AG = require(path.join(ROOT, 'src/lib/agreements.js')); var AS = require(path.join(ROOT, 'src/lib/agreements-server.js')); var CS = require(path.join(ROOT, 'src/lib/chats-server.js')); var CH = require(path.join(ROOT, 'src/lib/chats.js'));
var HC = require(path.join(ROOT, 'src/components/HubChats.jsx')); var CF = require(path.join(ROOT, 'src/lib/chat-find-server.js'));
var DANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', LEE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', KIM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
var C1 = '11111111-1111-4111-8111-111111111111', C2 = '22222222-2222-4222-8222-222222222222';
global.window.pressed = []; global.window.addEventListener = function (kind, f) { if (kind === 'click') { global.window.pressed.push(f); } }; global.window.removeEventListener = function (kind, f) { global.window.pressed = global.window.pressed.filter(function (x) { return x !== f; }); }; var NAMES = {}; NAMES[DANA] = 'Dana'; NAMES[SAM] = 'Sam'; NAMES[LEE] = 'Lee'; NAMES[KIM] = 'Kim'; function nameOf(id) { return NAMES[id] || ''; }
function aid(n) { return '7777777' + n + '-7777-4777-8777-777777777777'; }

// ── a pretend database: agreements and answers can only be added, and it refuses what the triggers of the real one refuse
function makeDb() {
  var db = { t: { hub_chats: [{ id: C1, started_by: DANA, people: [DANA, SAM, LEE, KIM], people_key: 'k', about_message: null, subject: 'Prices', closed_at: null, last_line_id: 5, last_line_at: new Date(clock).toISOString() }], hub_chat_members: [], hub_chat_lines: [{ id: 5, chat_id: C1, person_id: DANA, kind: 'text', body: 'hello', at: new Date(clock).toISOString() }],
    hub_agreements: [], hub_agreement_answers: [], hub_loop_events: [], hub_push_subscriptions: [], users: [DANA, SAM, LEE, KIM].map(function (id) { return { id: id, name: NAMES[id], active: true }; }), announcements: [] }, changed: [], n: 100, on: true };
  [DANA, SAM, LEE, KIM].forEach(function (p) { db.t.hub_chat_members.push({ chat_id: C1, person_id: p, read_line_id: 5, rang_line_id: 0, seen_at: null }); });
  var refuse = function (table, p) {
    if (table === 'hub_agreements') { return db.t.hub_agreements.some(function (a) { return a.made_by === p.made_by && a.send_key === p.send_key; }) ? { code: '23505', message: 'twice' } : null; }
    if (table === 'hub_chat_lines') { return p.send_key && db.t.hub_chat_lines.some(function (l) { return l.chat_id === p.chat_id && l.person_id === p.person_id && l.send_key === p.send_key; }) ? { code: '23505', message: 'twice' } : null; }
    if (table !== 'hub_agreement_answers') { return null; }
    var a = db.t.hub_agreements.filter(function (x) { return x.id === p.agreement_id; })[0]; var had = db.t.hub_agreement_answers.filter(function (x) { return x.agreement_id === a.id; });
    if (had.some(function (x) { return x.answer === 'withdrawn'; })) { return { message: 'agreement_withdrawn' }; }
    if (p.answer !== 'withdrawn' && had.some(function (x) { return x.person_id === p.person_id; })) { return { code: '23505', message: 'twice' }; }
    if (p.answer !== 'withdrawn' && had.some(function (x) { return x.answer === 'not_agreed'; })) { return { message: 'agreement_refused' }; }
    if (p.answer === 'withdrawn' && AG.agreementState(a.people, had, null).state === 'agreed') { return { message: 'agreement_done' }; }
    return null;
  };
  db.rpc = async function (name, args) {
    if (name === 'hub_messages_version') { return db.on ? { data: 1, error: null } : { data: null, error: { code: 'PGRST202', message: 'no function' } }; }
    if (name === 'hub_agreements_for_me') { return { data: db.t.hub_agreements.filter(function (a) { return AG.agreementState(a.people, db.t.hub_agreement_answers.filter(function (x) { return x.agreement_id === a.id; }), null).waiting.indexOf(args.p_me) >= 0; }), error: null }; }
    return { data: [], error: null };
  };
  db.from = function (table) {
    var q = { op: 'select', f: [], lim: 1e6, ord: null }; var api = {}; var num = function (v) { return typeof v === 'number' ? v : /^\d+$/.test(String(v)) ? Number(v) : String(v); };
    var run = function () {
      var rows = db.t[table] = db.t[table] || []; var hit = rows.filter(function (r) { return q.f.every(function (f) { return f(r); }); });
      if (q.op === 'insert' || q.op === 'upsert') {
        var list = Array.isArray(q.p) ? q.p : [q.p]; var no = list.map(function (p) { return refuse(table, p); }).filter(Boolean)[0]; if (no) { return { data: null, error: no }; }
        var made = list.map(function (p) { var n = ++db.n; return Object.assign(table === 'hub_agreements' ? { id: aid(rows.length + 1), number: rows.length + 1, made_at: new Date(clock).toISOString() } : { id: n, at: new Date(clock).toISOString() }, p); });
        made.forEach(function (p) { rows.push(p); if (table === 'hub_agreements') { db.t.hub_agreement_answers.push({ id: ++db.n, agreement_id: p.id, person_id: p.made_by, answer: 'agreed', note: '', at: p.made_at }); } });
        return { data: made, error: null };
      }
      if (q.op === 'update' || q.op === 'delete') { db.changed.push(table + ':' + q.op); hit.forEach(function (r) { Object.assign(r, q.p || {}); }); return { data: hit, error: null }; }
      if (q.ord) { hit = hit.slice().sort(function (a, b) { var x = num(a[q.ord[0]]), y = num(b[q.ord[0]]); return (x < y ? -1 : x > y ? 1 : 0) * (q.ord[1] ? 1 : -1); }); }
      return { data: hit.slice(0, q.lim).map(function (r) { return Object.assign({}, r); }), error: null };
    };
    var w = function (test) { return function (k, v, z) { q.f.push(function (r) { return test(r[k], v, z); }); return api; }; };
    Object.assign(api, { select: function () { return api; }, insert: function (p) { q.op = 'insert'; q.p = p; return api; }, upsert: function (p) { q.op = 'upsert'; q.p = p; return api; }, update: function (p) { q.op = 'update'; q.p = p; return api; }, delete: function () { q.op = 'delete'; return api; },
      eq: w(function (a, b) { return String(a) === String(b); }), neq: w(function (a, b) { return String(a) !== String(b); }), is: w(function (a, b) { return (a === undefined ? null : a) === b; }), not: w(function (a) { return a !== null && a !== undefined; }), contains: w(function (a, b) { return b.every(function (x) { return (a || []).indexOf(x) >= 0; }); }), in: w(function (a, b) { return b.map(String).indexOf(String(a)) >= 0; }),
      gt: w(function (a, b) { return num(a) > num(b); }), gte: w(function (a, b) { return num(a) >= num(b); }), lt: w(function (a, b) { return num(a) < num(b); }), lte: w(function (a, b) { return num(a) <= num(b); }), or: function () { return api; },
      order: function (k, o) { q.ord = q.ord || [k, !!(o && o.ascending)]; return api; }, limit: function (n) { q.lim = n; return api; }, then: function (a, b) { return Promise.resolve().then(run).then(a, b); } });
    return api;
  };
  return db;
}

// ── the pretend Hub behind the screen
var hub, calls, hold, tree, who = DANA;
function agr(n, by, people, subject, state, more) { return Object.assign({ id: aid(n), number: n, chat: C1, by: by, at: '2026-12-22T15:20:00Z', subject: subject, words: 'Exact words of ' + n + '.', belongs: '', people: people, names: NAMES, state: state, waiting: [], newer: null, newerId: null, replaces: null, replacesId: null, answers: [{ person_id: by, answer: 'agreed', note: '', at: '2026-12-22T15:20:00Z' }], left: [] }, more || {}); }
function resetHub() {
  calls = []; hold = null; who = DANA;
  hub = { more: true, asks: [], boxes: [], lines: [{ id: 5, chat_id: C1, person_id: SAM, kind: 'text', body: 'It is $2,150 until March.', at: '2026-12-22T15:08:00Z' }],
    list: [agr(4, SAM, [SAM, DANA], 'Holiday cover', 'waiting', { waiting: [DANA] }), agr(3, DANA, [DANA, KIM], 'Who checks the invoices', 'waiting', { waiting: [KIM] }), agr(2, SAM, [SAM, LEE, DANA], 'Container price', 'agreed', { belongs: 'Release 1002-9001', replaces: 1, replacesId: aid(1) }), agr(1, SAM, [SAM, LEE, DANA], 'Container price', 'replaced', { newer: 2, newerId: aid(2) })] };
}
function answer(b) {
  var one = hub.list.filter(function (a) { return a.id === b.id; })[0];
  if (b.action === 'list') { return { ok: true, ready: true, more: hub.more, list: [{ id: C1, open: !hub.closed, closed_at: hub.closed || null, people: [DANA, SAM, LEE, KIM], subject: 'Prices', fresh: 0, last: { person_id: SAM, kind: 'text', text: 'x' }, last_line_at: '2026-12-22T15:31:00Z' }].concat(hub.rows || []), boxes: hub.boxes, waiting: hub.boxes.length, asks: hub.asks }; }
  if (b.action === 'agreements') { return { ok: true, list: hub.list, more: false }; }
  if (b.action === 'agreement') { return one ? { ok: true, agreement: one } : { ok: false, why: 'agree_not_yours', error: 'x' }; }
  if (b.action === 'agree_make') { return hub.make ? hub.make(b) : { ok: true, id: aid(9), number: 9, chat: b.chat }; }
  if (b.action === 'agree_answer') { if (hub.no) { return hub.no; } hub.asks = hub.asks.filter(function (a) { return a.id !== b.id; }); return { ok: true, state: 'agreed' }; }
  if (b.action === 'agree_back' && hub.back) { return hub.back; }
  if (b.action === 'agree_back') { hub.list = hub.list.filter(function (a) { return a.id !== b.id; }); var note = { id: 90 + one.number, chat_id: one.chat, person_id: one.by, kind: 'withdrawn', body: 'Agreement - ' + one.subject, agreement_id: one.id, at: '2026-12-22T15:40:00Z' }; hub.lines = hub.lines.filter(function (l) { return l.agreement_id !== b.id; }).concat([note]); return { ok: true, line: note }; }
  if (b.action === 'agree_seen') { hub.asks = hub.asks.filter(function (a) { return a.id !== b.id; }); return { ok: true }; }
  if (b.action === 'open' || b.action === 'look') { return { ok: true, chat: { id: b.id, people: [DANA, SAM, LEE, KIM], subject: b.id === C1 ? 'Prices' : 'News', closed_at: b.id === C1 && hub.closed ? hub.closed : null }, members: [], lines: b.after ? [] : hub.lines, more: false, marks: [] }; }
  if (b.action === 'find') { return { ok: true, words: ['container'], near: false, chats: [], agreements: [hub.list[2]], messages: [], total: 0, more: false }; }
  return { ok: true };
}
function call(b) { calls.push(b); if (hold && hold.action === b.action && !hold.ok) { var h = hold; return new Promise(function (ok) { h.ok = ok; }); } return Promise.resolve(JSON.parse(JSON.stringify(answer(b)))); }
var TEAM = [DANA, SAM, LEE, KIM].map(function (id) { return { id: id, name: NAMES[id], active: true }; });
function draw() { var n = 0; do { dirty = false; pend = []; tree = render(React.createElement(HC.default, { call: call, signedIn: true, myId: who, teamUsers: TEAM, fmtWhen: function (v) { return String(v).substring(5, 16); } }), 'root'); pend.forEach(function (f) { f(); }); n++; } while (dirty && n < 50); }
async function settle() { for (var i = 0; i < 6; i++) { await new Promise(function (r) { setImmediate(r); }); draw(); } }
async function later(ms) { var end = clock + ms; while (clock < end) { clock = Math.min(end, clock + 50); var due = timers.filter(function (t) { return t.at <= clock; }); for (var i = 0; i < due.length; i++) { var t = due[i]; if (timers.indexOf(t) < 0) { continue; } if (t.every) { t.at = clock + t.every; } else { timers = timers.filter(function (x) { return x !== t; }); } t.fn(); } if (due.length) { await settle(); } } await settle(); }
function all(m, t, out) { out = out || []; t = t === undefined ? tree : t; if (Array.isArray(t)) { t.forEach(function (x) { all(m, x, out); }); } else if (t && typeof t === 'object') { if (t.props['data-hub-chats'] === m) { out.push(t); } all(m, t.props.children, out); } return out; }
function words(t) { if (t === null || t === undefined || typeof t === 'boolean') { return ''; } if (typeof t !== 'object') { return String(t); } if (Array.isArray(t)) { return t.map(words).join(''); } return words(t.props.children); }
function say(m, n) { var x = all(m)[n || 0]; return x ? words(x) : null; }
async function press(m, n) { var x = all(m)[n || 0]; if (!x) { throw new Error('not on the screen: ' + m); } if (x.props.disabled) { return false; } x.props.onClick(); await settle(); return true; }
async function type(m, v) { all(m)[0].props.onChange({ target: { value: v } }); draw(); await settle(); }
async function fresh(before, closed) { HC.forgetChats(); stores = {}; timers = []; clock += 3600000; global.window.innerWidth = 420; resetHub(); if (before) { before(); } draw(); await settle(); if (!closed) { HC.openChatsPanel(); await settle(); } }
var sent = function (a) { return calls.filter(function (c) { return c.action === a; }); };

(async function () {
  console.log('\n1. The rules');
  var st = function (answers, newer) { return AG.agreementState([DANA, SAM, LEE], answers.map(function (x) { return { person_id: x[0], answer: x[1] }; }), newer); };
  check('it waits for who has not answered, and is agreed only when everybody agreed', eq(st([[DANA, 'agreed'], [SAM, 'agreed']]), { state: 'waiting', by: null, waiting: [LEE] }) && st([[DANA, 'agreed'], [SAM, 'agreed'], [LEE, 'agreed']]).state === 'agreed');
  check('one "no" is enough; taking back is stronger; a newer one replaces only what was agreed', st([[DANA, 'agreed'], [LEE, 'not_agreed']]).by === LEE && st([[DANA, 'agreed'], [LEE, 'not_agreed'], [DANA, 'withdrawn']]).state === 'withdrawn' && st([[DANA, 'agreed'], [SAM, 'agreed'], [LEE, 'agreed']], 9).state === 'replaced' && st([[DANA, 'agreed']], 9).state === 'waiting');
  check('what the block says', eq([agr(1, DANA, [DANA, SAM], 'a', 'waiting', { waiting: [SAM] }), agr(1, DANA, [DANA, SAM, LEE], 'a', 'waiting', { waiting: [SAM, LEE] }), agr(1, DANA, [DANA], 'a', 'replaced', { newer: 7 })].map(function (a) { return AG.stateWords(a, DANA, nameOf).label; }), ['Waiting for Sam', 'Waiting for 2 people', 'Replaced by 7']) && AG.stateWords(agr(1, DANA, [DANA, SAM], 'a', 'waiting', { waiting: [SAM] }), SAM, nameOf).label === 'Waiting for you');
  check('the writer first, me last; the name of that day stays', AG.peopleIn(agr(1, SAM, [DANA, LEE, SAM], 'a', 'agreed'), DANA, nameOf) === 'Sam, Lee, you' && AG.nameIn({ names: { [LEE]: 'Lee' } }, LEE, function () { return 'Other'; }) === 'Lee');
  var page = AG.agreementPage(agr(5, DANA, [DANA, SAM], '<img src=x onerror=alert(1)>', 'agreed', { words: 'a < b & "c"\nsecond line', answers: [{ person_id: DANA, answer: 'agreed', at: '2026-12-22T15:20:00Z' }, { person_id: SAM, answer: 'agreed', at: '2026-07-01T03:30:00Z' }] }), nameOf);
  check('the page to print: nothing typed can run in it, the times are New York times, in winter and in summer', page.indexOf('<img') < 0 && page.indexOf('&lt;img src=x') > 0 && page.indexOf('a &lt; b &amp; &quot;c&quot;') > 0 && page.indexOf('Dec 22, 2026, 10:20 AM') > 0 && page.indexOf('Jun 30, 2026, 11:30 PM') > 0);
  check('the words are kept as they were typed; too long is refused, not cut', AG.cleanWords(' a\r\nb\u0000 ') === 'a\nb' && AG.tooLong(new Array(4002).join('x'), 4000) && !AG.tooLong(new Array(4001).join('x'), 4000));

  console.log('\n2. The server');
  CS.forgetMore(); var db = makeDb(); db.on = false;
  var make = function (me, o) { return AS.makeAgreement(db, me, Object.assign({ chat: C1, subject: 'Container price', words: 'It is $2,150.', people: [SAM, LEE], key: 'a0b1c2d3-0000-4000-8000-000000000001' }, o), {}, clock); };
  check('before the script was run: not switched on, nothing written', (await make(DANA)).why === 'more_off' && (await AS.answerAgreement(db, SAM, aid(1), 'agreed', '', {})).why === 'more_off' && !db.t.hub_agreements.length);
  CS.forgetMore(); db = makeDb();
  check('refused: no words, no subject, nobody, too long, no key, a stranger to the conversation', eq([(await make(DANA, { words: ' ' })).why, (await make(DANA, { subject: '' })).why, (await make(DANA, { people: [DANA] })).why, (await make(DANA, { words: new Array(4002).join('x') })).why, (await make(DANA, { key: '' })).why, (await make(DANA, { people: ['ffffffff-ffff-4fff-8fff-ffffffffffff'] })).why, (await make('ffffffff-ffff-4fff-8fff-ffffffffffff')).why], ['agree_words', 'no_subject', 'agree_nobody', 'agree_long', 'bad', 'agree_people', 'not_yours']) && !db.t.hub_agreements.length);
  var r = await make(DANA); var again = await make(DANA); var lines = db.t.hub_chat_lines.filter(function (l) { return l.agreement_id; });
  check('the same send twice is one agreement and one line in the conversation', r.ok && again.ok && again.id === r.id && db.t.hub_agreements.length === 1 && lines.length === 1 && lines[0].body === 'Agreement - Container price', [r, again, lines]);
  check('Sam and Lee are asked, Dana and Kim not', (await AS.agreementsForMe(db, SAM)).length === 1 && (await AS.agreementsForMe(db, LEE)).length === 1 && !(await AS.agreementsForMe(db, DANA)).length && !(await AS.agreementsForMe(db, KIM)).length);
  check('Kim is in the conversation but not named: cannot read, answer or take back, and finds it in no list', eq([(await AS.oneAgreement(db, KIM, r.id)).why, (await AS.answerAgreement(db, KIM, r.id, 'agreed', '', {})).why, (await AS.takeAgreementBack(db, KIM, r.id)).why, (await AS.myAgreements(db, KIM)).list.length, (await AS.agreementsById(db, KIM, [r.id])).length], ['not_yours', 'not_yours', 'not_yours', 0, 0]));
  check('an answer counts once: the same again is fine, another one is refused', (await AS.answerAgreement(db, SAM, r.id, 'agreed', '', {})).ok && (await AS.answerAgreement(db, SAM, r.id, 'agreed', '', {})).already && (await AS.answerAgreement(db, SAM, r.id, 'not_agreed', 'x', {})).why === 'agree_already' && db.t.hub_chat_lines.filter(function (l) { return l.kind === 'agreed'; }).length === 1);
  check('nobody can answer "withdrawn", and only the writer takes back', (await AS.answerAgreement(db, LEE, r.id, 'withdrawn', '', {})).why === 'bad' && (await AS.takeAgreementBack(db, LEE, r.id)).why === 'not_yours');
  var last = await AS.answerAgreement(db, LEE, r.id, 'agreed', '', {}); check('the last one agrees: agreed, and it cannot be taken back any more', last.state === 'agreed' && (await AS.takeAgreementBack(db, DANA, r.id)).why === 'agree_done', last);
  check('a new version asks everybody of the old one', (await make(DANA, { key: 'a0b1c2d3-0000-4000-8000-000000000002', replaces: r.id, people: [SAM] })).why === 'agree_all');
  var two = await make(DANA, { key: 'a0b1c2d3-0000-4000-8000-000000000003', replaces: r.id }); var stands = async function () { return (await AS.myAgreements(db, DANA)).list.filter(function (a) { return a.id === r.id; })[0].state; };
  var was = await stands(); await AS.answerAgreement(db, SAM, two.id, 'agreed', '', {}); await AS.answerAgreement(db, LEE, two.id, 'agreed', '', {});
  check('the old one counts until everybody agreed to the new one', two.ok && was === 'agreed' && (await stands()) === 'replaced');
  check('nothing was ever changed or deleted in the two tables', !db.changed.some(function (x) { return /agreement/.test(x); }), db.changed);
  var pushes = [CH.chatPush(C1, 'Dana', { asks: true, line: 9, subject: 'Secret', words: 'Secret' }), CH.chatPush(C1, 'Sam', { answered: 'not_agreed', number: 4, line: 9 }), CH.chatPush(C1, 'Sam', { answered: 'agreed', number: 4, line: 9 })];
  check('the phone says who asks and which number, never a word that was typed', /Dana asks you to agree/.test(pushes[0].title) && /Sam did not agree to agreement 4/.test(pushes[1].title) && /everybody agreed to agreement 4/.test(pushes[2].title) && JSON.stringify(pushes).indexOf('Secret') < 0, pushes);
  var route = rd('src/app/api/chats/route.js'); check('the door hands over the person of the sign-in', ['myAgreements(db, me', 'oneAgreement(db, me', 'makeAgreement(db, me', 'answerAgreement(db, me', 'takeAgreementBack(db, me', 'agreementsForMe(db, me'].every(function (x) { return route.indexOf(x) > 0; }));

  console.log('\n3. The box that asks');
  var asks = function () { hub.asks = [hub.list[0], agr(6, LEE, [LEE, KIM, DANA], 'Second one', 'waiting')]; };
  await fresh(asks, true); await later(1000);
  check('it says who asks, its title, the exact words, and how many wait', /Sam asks you to agree/.test(say('agree-box')) && /2 agreements wait for you/.test(say('agree-box')) && /Agreement - Holiday cover/.test(say('agree-box')) && say('agree-box-words') === 'Exact words of 4.', say('agree-box'));
  await press('agree-yes'); check('one press answers nothing: it asks if you are sure', !sent('agree_answer').length && /exactly these words/.test(say('agree-sure')));
  check('a second press in the same moment answers nothing either', (await press('agree-yes-sure')) === false && !sent('agree_answer').length);
  await later(1000); await press('agree-yes-sure'); check('the second one saves it, for this agreement', eq(sent('agree_answer'), [{ action: 'agree_answer', id: aid(4), answer: 'agreed', note: '' }]), sent('agree_answer'));
  await later(1000); check('then the next one comes', /Lee asks you to agree/.test(say('agree-box')) && /Also asked: Kim/.test(say('agree-box')) && !/wait for you/.test(say('agree-box')), say('agree-box'));
  await press('agree-no'); await later(1000); await type('agree-note', 'Not this week'); await press('agree-no-sure'); check('not agreeing can say why', sent('agree_answer')[1].answer === 'not_agreed' && sent('agree_answer')[1].note === 'Not this week' && !all('agree-box').length);
  await fresh(asks, true); await later(1000); await press('agree-later'); check('put off: the next one shows, and after 30 minutes the first comes back', /Lee asks/.test(say('agree-box'))); await press('agree-later'); await later(1000);
  if (all('agree-later').length) { await press('agree-later'); } check('both put off: no box', !all('agree-box').length); await later(31 * 60000); check('it came back by itself', /Sam asks/.test(say('agree-box') || ''));
  await fresh(asks, true); await later(1000); await press('agree-first'); check('Ask first opens the conversation, without an answer', !sent('agree_answer').length && sent('open').length === 1 && sent('open')[0].id === C1);
  await fresh(function () { asks(); hub.no = { ok: false, why: 'agree_gone', error: 'Taken back meanwhile.' }; }, true); await later(1000); await press('agree-yes'); await later(1000); await press('agree-yes-sure'); check('taken back meanwhile: it says so, and OK is the only button', /Taken back meanwhile/.test(say('agree-box-wrong')) && !all('agree-yes').length && all('agree-box-over').length === 1);
  await later(1000); await press('agree-box-over'); check('then it is gone', !/Holiday cover/.test(say('agree-box') || ''), say('agree-box'));
  await fresh(function () { asks(); hub.no = { ok: false, why: 'write', error: 'It could not be saved.' }; }, true); await later(1000); await press('agree-yes'); await later(1000); await press('agree-yes-sure'); check('not saved: the box stays and can be pressed again', /could not be saved/.test(say('agree-box-wrong')) && all('agree-yes-sure')[0].props.disabled === false);
  await fresh(function () { hub.more = false; }); check('before the script was run: no tab, no box, no + Agreement', !all('tab-agreements').length && !all('agree-box').length); await press('row'); check('also in a conversation', !all('agree-new').length && !all('agree-on-this').length);

  var press2 = function () { global.window.pressed.forEach(function (f) { f({ target: {} }); }); }; // a press on something outside the box
  await fresh(asks, true); await later(1000); await press('agree-yes'); await later(1000); press2(); await press('agree-yes-sure'); check('a press that comes right after a press on another pop-up answers nothing', !sent('agree_answer').length); await later(1000); await press('agree-yes-sure'); check('a moment later it does', sent('agree_answer').length === 1);
  check('the next agreement starts from its own first question, with its buttons off for a moment', /Lee asks you/.test(say('agree-box')) && !all('agree-yes-sure').length && all('agree-yes')[0].props.disabled === true);
  await fresh(asks, true); await later(1000); await press('agree-yes'); await later(1000); hold = { action: 'agree_answer' }; await press('agree-yes-sure'); await later(21000); check('no answer from the Hub for 20 seconds: it says so, and the buttons work again', /could not be saved/.test(say('agree-box-wrong')) && all('agree-yes-sure')[0].props.disabled === false); hold = null;
  await fresh(asks, true); await later(1000); await press('agree-yes'); await later(1000); hold = { action: 'agree_answer' }; await press('agree-yes-sure'); var lateOk = hold.ok; hold = null; HC.forgetChats(); who = LEE; hub.asks = [agr(4, SAM, [SAM, DANA, LEE], 'Holiday cover', 'waiting', { waiting: [LEE] })]; draw(); await settle(); await later(2000); lateOk({ ok: true }); await settle(); await later(1000); check('somebody else signed in meanwhile: their own box for the same agreement stays', /Holiday cover/.test(say('agree-box') || ''), say('agree-box')); who = DANA;
  await fresh(function () { hub.asks = [Object.assign(agr(7, DANA, [DANA, KIM], 'Parking', 'not_agreed'), { ended: 'not_agreed', endedBy: KIM, note: 'Too far', endedAt: '2026-12-24T15:00:00Z' }), Object.assign(agr(2, DANA, [DANA, SAM], 'Container price', 'agreed'), { ended: 'agreed', endedBy: SAM, note: '', endedAt: '2026-12-24T15:00:00Z' })]; }, true); await later(1000);
  check('the writer is told in the Hub who did not agree, and why', /Kim did not agree/.test(say('agree-ended')) && /Agreement - Parking/.test(say('agree-ended')) && say('agree-ended-note') === 'Too far' && !/wait/.test(say('tab-agreements') || ''), say('agree-ended'));
  await press('agree-ended-ok'); await later(1000); check('OK: it does not come again; then the one everybody agreed to', eq(sent('agree_seen'), [{ action: 'agree_seen', id: aid(7) }]) && /Everybody agreed/.test(say('agree-ended'))); await press('agree-ended-read'); await later(1000); check('Read it opens its paper', /Exact words of 2/.test(say('agree-paper') || '') && !all('agree-ended').length, say('agree-paper'));
  await fresh(asks, true); check('a tapped agreement keeps the other alerts behind it', (HC.showMessageBox(C1, clock + 100), await settle(), HC.tappedMessageWaits() === true));

  console.log('\n4. The list, the paper, the form, the conversation');
  await fresh(); check('two tabs; agreements are read only when the tab is pressed', all('tab-agreements').length === 1 && !sent('agreements').length); await press('tab-agreements');
  var rowsNow = function () { return all('agree-row').map(function (x) { return x.props['data-id']; }); };
  check('all four, each with its number, subject, people and where it stands', all('agree-row').length === 4 && /2Container priceSam, Lee, you · Release 1002-9001Agreed/.test(words(all('agree-row')[2])), all('agree-row').map(words));
  await press('agree-me'); var one = rowsNow(); await press('agree-others'); check('waiting for me, waiting for others', eq(one, [aid(4)]) && eq(rowsNow(), [aid(3)])); await press('agree-all');
  await press('agree-row', 2); check('the paper: words, who answered, what it belongs to, the older one', /Agreement - Container priceAGREED/.test(say('agree-paper')) && /Agreement number 2\./.test(say('agree-paper')) && say('agree-paper-words') === 'Exact words of 2.' && /Belongs to: Release 1002-9001New version of: Agreement 1/.test(say('agree-paper')) && all('agree-paper-person').length === 3 && all('agree-new-version').length === 1 && !all('agree-back').length);
  await press('agree-to-list'); await press('agree-row', 3); check('one that was replaced opens the newer one, and has no new version', !all('agree-new-version').length); await press('agree-newer'); check('there it is', /Agreement - Container priceAGREED/.test(say('agree-paper')) && /Agreement number 2\./.test(say('agree-paper')));
  await press('agree-to-list'); await press('agree-row', 1); await press('agree-back'); check('undoing asks once more', !sent('agree_back').length && /Undo this agreement\?/.test(say('agree-back-sure'))); await press('agree-back-yes'); check('then it is removed: the paper closes, and it is not in the list any more', eq(sent('agree_back'), [{ action: 'agree_back', id: aid(3) }]) && !say('agree-paper') && all('agree-row').length === 3 && !/Who checks the invoices/.test(words(tree)), all('agree-row').map(words));
  await press('agree-row', 0); check('one that waits for me has Answer it, no new version, no taking back', all('agree-answer').length === 1 && !all('agree-new-version').length && !all('agree-back').length); await press('agree-answer'); await later(1000); check('Answer it brings its box', /Agreement - Holiday cover/.test(say('agree-box') || ''));

  await fresh(); await press('row'); await press('agree-on-this'); check('from a message: its words are filled in, everybody is ticked, the subject of the conversation too', all('agree-words')[0].props.value === 'It is $2,150 until March.' && all('agree-subject')[0].props.value === 'Prices' && all('agree-who').length === 3 && all('agree-send')[0].props.disabled === false);
  await type('agree-words', 'It is $2,150 until March 31.'); await press('agree-form-back'); await press('agree-on-this'); check('going back and coming again: what was typed is still there', all('agree-words')[0].props.value === 'It is $2,150 until March 31.');
  hub.make = function () { return { ok: false, why: 'agree_line', error: 'Not finished. Press again.' }; }; await press('agree-send'); hub.make = null; await press('agree-send'); var m = sent('agree_make');
  check('a send that failed and is pressed again is the same send', m.length === 2 && !!m[0].key && m[0].key === m[1].key && m[1].line === 5 && m[1].chat === C1 && eq(m[1].people.slice().sort(), [SAM, LEE, KIM].sort()) && !all('agree-form').length, m);
  await fresh(); await press('row'); await press('agree-on-this'); hub.make = function () { return { ok: false, why: 'agree_line', error: 'Not finished. Press again.' }; }; await press('agree-send'); await press('agree-form-back'); hub.make = null; await press('agree-on-this'); await press('agree-send'); m = sent('agree_make');
  check('also when the form was left and opened again: never a second agreement', m.length === 2 && m[0].key === m[1].key, m);
  await press('agree-on-this'); hold = { action: 'agree_make' }; await press('agree-send'); var h1 = hold; hold = null; HC.closeChatsPanel(); await settle(); h1.ok({ ok: false, why: 'agree_line', error: 'Not finished.' }); await settle(); check('Messages was closed meanwhile: it stays closed', !all('panel').length && all('agree-form').length === 0); HC.openChatsPanel(); await settle();
  check('and then it says that the agreement was not finished', /was not finished/.test(say('agree-lost') || '')); await press('agree-lost-open'); check('Open it brings the form back, with the words and the reason', all('agree-words')[0].props.value === 'It is $2,150 until March.' && /Not finished/.test(say('agree-form-wrong')) && !all('agree-lost').length);
  await press('agree-send'); check('and it is still the same send', sent('agree_make').length === 4 && sent('agree_make')[2].key === sent('agree_make')[3].key);
  await fresh(); await press('tab-agreements'); await press('agree-row', 2); hold = { action: 'open' }; await press('agree-new-version'); var h2 = hold; hold = null; await press('agree-to-list'); h2.ok(answer({ action: 'open' })); await settle(); check('a new version that opens late does not take the person away from where they went', !all('agree-form').length && all('agree-row').length === 4);
  await press('agree-row', 2); hub.no = 1; hold = { action: 'open' }; await press('agree-new-version'); hold.ok({ ok: false, why: 'read' }); hold = null; await settle(); check('and when it cannot be opened, the paper says so', /could not be read right now/.test(say('agree-paper-wrong')));
  await fresh(function () { hub.list[2].coming = 4; }); await press('tab-agreements'); await press('agree-row', 2); check('while a newer version waits: it says so, and no second one can be written', /Agreement 4\. This one counts until everybody agrees/.test(say('agree-coming')) && !all('agree-new-version').length);
  await fresh(function () { hub.rows = [{ id: C2, open: true, people: [DANA, KIM], subject: 'News', fresh: 1, news: { n: 1, top: 99 }, last: { person_id: KIM, kind: 'text', text: 'x' }, last_line_at: '2026-12-25T15:31:00Z' }]; }); await press('tab-agreements'); check('a new message is announced also over the agreements', /New message: News/.test(say('new-elsewhere') || ''), say('new-elsewhere'));
  await fresh(); await press('row');
  hold = { action: 'agree_make' }; await press('agree-new'); await type('agree-words', 'Two presses'); all('agree-send')[0].props.onClick(); all('agree-send')[0].props.onClick(); await settle(); check('two quick presses send once', sent('agree_make').length === 1, sent('agree_make').length); hold = null;
  await fresh(); await press('tab-agreements'); await press('agree-row', 2); await press('agree-new-version'); check('a new version: the old words, and everybody of the old one ticked for good', /New version/.test(say('agree-form')) && /Filled in from Agreement 2\./.test(say('agree-form')) && all('agree-words')[0].props.value === 'Exact words of 2.' && all('agree-who').filter(function (x) { return x.props.children.filter(Boolean)[0].props.disabled; }).length === 2, say('agree-form'));
  await press('agree-send'); check('it goes with the number it replaces, and without Kim, who was not in it', sent('agree_make')[0].replaces === aid(2) && eq(sent('agree_make')[0].people.slice().sort(), [SAM, LEE].sort()), sent('agree_make')[0]);

  await fresh(function () { hub.lines = hub.lines.concat([{ id: 6, chat_id: C1, person_id: SAM, kind: 'text', body: 'Agreement 2: Container price', agreement_id: aid(2), at: '2026-12-22T15:20:00Z' }, { id: 7, chat_id: C1, person_id: SAM, kind: 'text', body: 'Agreement 8: Between them', agreement_id: aid(8), at: '2026-12-22T15:20:00Z' }, { id: 8, chat_id: C1, person_id: LEE, kind: 'agreed', body: 'Agreement 2: Container price', at: '2026-12-22T15:31:00Z' }]); }); await press('row');
  check('in the conversation: a card with where it stands; one I am not named in is only its line', /Agreement - Container priceAgreed/.test(say('agree-line')) && say('agree-line-plain') === 'Agreement - Between them' && /Lee agreed\. Agreement - Container price/.test(say('system-line')), [say('agree-line'), say('system-line')]);
  await press('agree-line-open'); check('Read it opens the paper', /Exact words of 2/.test(say('agree-paper') || ''), say('agree-paper'));
  await fresh(); await type('find-text', 'container'); await later(600); await press('tab-agreements'); check('the search shows agreements in their own tab, with the found word marked', all('agree-row').length === 1 && /Agreements 1/.test(say('tab-agreements')) && !all('agree-all').length, say('tab-agreements'));

  console.log('\n5. Into an open conversation that exists (v55.83-AKL)');
  var C3 = '33333333-3333-4333-8333-333333333333'; var ALL4 = [DANA, SAM, LEE, KIM]; var shut = '2026-12-25T09:00:00Z';
  var twins = function (subject) { CS.forgetMore(); db = makeDb(); var k = CS.peopleKey(CH.peopleSorted(ALL4, null)); Object.assign(db.t.hub_chats[0], { people_key: k, closed_at: shut, closed_by: DANA });
    db.t.hub_chats.push({ id: C2, started_by: DANA, people: ALL4.slice().reverse(), people_key: k, about_message: null, subject: subject, closed_at: null, last_line_id: 6, last_line_at: new Date(clock).toISOString() });
    ALL4.forEach(function (p) { db.t.hub_chat_members.push({ chat_id: C2, person_id: p, read_line_id: 6, rang_line_id: 0, seen_at: null }); }); };
  var asked4 = function () { return db.t.hub_chat_lines.filter(function (l) { return l.agreement_id; }); }; var first = function () { return db.t.hub_chats[0]; };
  twins('prices'); r = await make(DANA, { line: 5 }); again = await make(DANA, { line: 5 });
  check('written in a closed conversation while the same people have an open one: it goes into the open one', r.ok && r.chat === C2 && db.t.hub_agreements.length === 1 && db.t.hub_agreements[0].chat_id === C2 && eq(asked4().map(function (l) { return [l.chat_id, l.body]; }), [[C2, 'Agreement - Container price']]), [r, db.t.hub_agreements]);
  check('the line of the closed one is not named in it, and the closed one stays closed, with nothing new in it', db.t.hub_agreements[0].from_line_id === undefined && first().closed_at === shut && !db.t.hub_chat_lines.some(function (l) { return l.kind === 'reopened'; }));
  check('the same send twice: one agreement, one line, and it says where it is', again.ok && again.id === r.id && again.chat === C2 && asked4().length === 1, again);
  check('the others are asked as always', (await AS.agreementsForMe(db, SAM)).length === 1 && (await AS.agreementsForMe(db, LEE)).length === 1);
  twins('News'); r = await make(DANA, { line: 5 }); check('no open one with this subject: the closed one opens again, as before', r.ok && r.chat === C1 && !first().closed_at && db.t.hub_agreements[0].from_line_id === 5 && db.t.hub_chat_lines.some(function (l) { return l.kind === 'reopened' && l.chat_id === C1; }), r);
  twins('News'); r = await make(DANA, { chat: C2 }); check('another open conversation is chosen: it goes there', r.ok && r.chat === C2 && first().closed_at === shut);
  await AS.answerAgreement(db, SAM, r.id, 'agreed', '', {}); await AS.answerAgreement(db, LEE, r.id, 'agreed', '', {}); db.t.hub_agreements[0].chat_id = C1; db.t.hub_chats[1].subject = 'Prices'; var ver = await make(DANA, { key: 'a0b1c2d3-0000-4000-8000-000000000009', replaces: r.id });
  check('a new version stays beside the older one: it is refused with the way out, and nothing is written', ver.why === 'agree_other' && ver.other === C2 && db.t.hub_agreements.length === 1 && /close the other conversation first/.test(rd('src/app/api/chats/route.js')), ver);
  twins('Prices'); db.t.hub_chats[1].people = ALL4.concat(['ffffffff-ffff-4fff-8fff-ffffffffffff']); db.t.hub_chats[1].people_key = 'other'; r = await make(DANA); check('an open one with other people is never taken', r.ok && r.chat === C1, r);

  var row = function (id, subject, people, at, o) { return Object.assign({ id: id, open: true, people: people, subject: subject, about: false, last_line_at: at }, o); }; var ids = function (l) { return l.map(function (x) { return x.id; }); };
  var shutChat = { id: C1, people: ALL4, subject: 'Prices', about_message: null, closed_at: shut }; var back4 = ALL4.slice().reverse();
  check('where it can go: the open ones of exactly the same people, the one written in last first', eq(ids(CH.openHomes([row(C2, 'prices', back4, '2026-12-20T10:00:00Z'), row(C3, 'News', back4, '2026-12-24T10:00:00Z'), row(aid(1), 'Other', [DANA, SAM], '2026-12-25T10:00:00Z'), row(aid(2), 'Old', ALL4, shut, { open: false })], shutChat)), [C3, C2]));
  check('the closed one itself too, on top, while no open one has its subject; and nothing to choose when none is open', eq(ids(CH.openHomes([row(C3, 'News', back4, '2026-12-24T10:00:00Z')], shutChat)), [C1, C3]) && eq(CH.openHomes([row(aid(1), 'Other', [DANA, SAM], shut)], shutChat), []));

  var two4 = function () { hub.closed = shut; hub.rows = [Object.assign(row(C2, 'Prices', back4, '2026-12-20T10:00:00Z'), { fresh: 0 }), Object.assign(row(C3, 'Shipping bills', ALL4, '2026-12-24T10:00:00Z'), { fresh: 0 })]; };
  var rowAt = function (id) { return all('row').map(function (x) { return x.props['data-chat-id']; }).indexOf(id); }; var ticked = function () { return all('agree-home').filter(function (x) { return x.props.children[0].props.checked; }).map(function (x) { return x.props['data-id']; }); };
  await fresh(two4); await press('row', rowAt(C1)); await press('agree-on-this');
  check('the form in a closed conversation: it says so, and shows the open ones, the newest ticked', /came from is closed\. Choose where/.test(say('agree-homes')) && eq(all('agree-home').map(function (x) { return x.props['data-id']; }), [C3, C2]) && eq(ticked(), [C3]) && /Shipping billsOpen · last message 12-24T10:00/.test(say('agree-home')), say('agree-homes'));
  all('agree-home')[1].props.children[0].props.onChange(); await settle(); await type('agree-words', 'In the open one.'); await press('agree-form-back'); await press('agree-on-this'); check('another one is ticked, and that is kept with the words', eq(ticked(), [C2]) && all('agree-words')[0].props.value === 'In the open one.');
  await press('agree-send'); m = sent('agree_make'); check('it is sent to the one that is ticked, without the line of the closed one, and that conversation opens', m.length === 1 && m[0].chat === C2 && m[0].line === null && !all('agree-form').length && sent('open').slice(-1)[0].id === C2, [m, sent('open').slice(-1)]);
  await fresh(function () { hub.closed = shut; }); await press('row', rowAt(C1)); await press('agree-new'); check('no open one with these people: nothing to choose', !all('agree-homes').length && all('agree-form').length === 1);
  await fresh(two4); await press('row', rowAt(C2)); await press('agree-new'); check('nothing to choose in an open conversation: it goes where it is written', !all('agree-homes').length); await type('agree-words', 'Here'); await press('agree-send'); check('there it is', sent('agree_make')[0].chat === C2);

  await fresh(two4); await press('tab-agreements'); await press('agree-start'); check('+ New agreement in the Agreements tab: only my open conversations', eq(all('agree-pick-row').map(function (x) { return x.props['data-id']; }), [C2, C3]) && /Shipping billsSam, Lee/.test(words(all('agree-pick-row')[1])), all('agree-pick-row').map(words));
  await press('agree-pick-row', 1); check('press one: the form, with its people and its subject', all('agree-who').length === 3 && all('agree-subject')[0].props.value === 'Shipping bills' && !all('agree-homes').length); await type('agree-words', 'Picked'); await press('agree-form-back'); check('Back goes to the agreements again', all('agree-list').length === 1 && !all('thread').length);
  await press('agree-start'); await press('agree-pick-row', 1); check('the words are still there', all('agree-words')[0].props.value === 'Picked'); await press('agree-send'); check('it goes into that conversation', sent('agree_make')[0].chat === C3 && sent('open').slice(-1)[0].id === C3);
  await fresh(function () { hub.closed = shut; }); await press('tab-agreements'); await press('agree-start'); check('no open conversation: it says so, and one can be started', !all('agree-pick-row').length && /no open conversation/.test(say('agree-pick'))); await press('agree-pick-new'); check('there', all('new-view').length === 1);
  check('on a phone the boxes of Messages have letters of 16px, so an iPhone does not enlarge the page', /pointer:coarse\)\{\[data-hub-chats="host"\] input,.*textarea,.*select\{font-size:16px !important\}/.test(rd('src/components/HubChats.jsx')) && /<style>\{BLINK \+ PHONE_BOXES\}<\/style>/.test(rd('src/components/HubChats.jsx')));

  console.log('\n6. Undo agreement: removed, with a note in the conversation (v55.83-AKL)');
  var mine9 = function (state, more) { return function () { two4(); hub.closed = null; hub.list = [agr(9, DANA, [DANA, SAM, LEE], 'Wrong chat', state, Object.assign({ waiting: state === 'waiting' ? [LEE] : [] }, more))].concat(hub.list); hub.lines = [{ id: 6, chat_id: C1, person_id: DANA, kind: 'text', body: 'Agreement - Wrong chat', agreement_id: aid(9), at: '2026-12-22T15:20:00Z' }, { id: 7, chat_id: C1, person_id: SAM, kind: 'agreed', body: 'Agreement - Wrong chat', agreement_id: aid(9), at: '2026-12-22T15:25:00Z' }, { id: 8, chat_id: C1, person_id: SAM, kind: 'text', body: 'See you there.', at: '2026-12-22T15:26:00Z' }]; }; };
  var notes = function () { return all('system-line').map(words); };
  await fresh(mine9('waiting')); await press('row', rowAt(C1)); check('on the agreement in the conversation: whoever wrote it has Undo agreement', /Undo agreement/.test(say('agree-back') || '') && all('agree-line').length === 1 && notes().length === 1, say('agree-line'));
  await press('agree-back'); check('it asks once more, and nothing is undone yet', !sent('agree_back').length && /Undo this agreement\? It is removed for everybody\./.test(say('agree-back-sure')) && all('agree-back-move').length === 1); await press('agree-back-no'); check('No, keep it', !all('agree-back-sure').length && !sent('agree_back').length);
  await press('agree-back'); hub.back = { ok: false, why: 'agree_done', error: 'Everybody agreed already.' }; await press('agree-back-yes'); check('everybody agreed in that moment: it says so, and it stays', /Everybody agreed already/.test(say('agree-undo-wrong') || '') && !all('agree-back-sure').length && all('agree-line').length === 1); hub.back = null;
  await press('agree-back'); all('agree-back-yes')[0].props.onClick(); all('agree-back-yes')[0].props.onClick(); await settle(); check('Yes, remove it: once, for this agreement', sent('agree_back').length === 2 && sent('agree_back')[1].id === aid(9), sent('agree_back'));
  check('the agreement and the answers to it are gone; the note says what, by whom, when; the other messages stay', !all('agree-line').length && eq(notes(), ['Agreement - Wrong chat · removed by you · 12-22T15:40']) && /See you there\./.test(words(tree)) && words(tree).split('Wrong chat').length === 2, notes());
  await press('to-list'); await press('tab-agreements'); check('and it is not in the list of agreements', all('agree-row').length === 4 && !/Wrong chat/.test(words(tree)), all('agree-row').map(words));
  await fresh(function () { mine9('waiting')(); who = SAM; hub.lines = hub.lines.concat([{ id: 99, chat_id: C1, person_id: DANA, kind: 'withdrawn', body: 'Agreement - Wrong chat', agreement_id: aid(9), at: '2026-12-22T15:40:00Z' }]); }); await press('row', rowAt(C1)); check('on the screen of somebody else that was open: the note takes the agreement away', !all('agree-line').length && eq(notes(), ['Agreement - Wrong chat · removed by Dana · 12-22T15:40']), notes());
  await fresh(mine9('waiting')); await press('row', rowAt(C1)); await press('agree-back'); await press('agree-back-move'); check('Move it to another chat: my open conversations, without the wrong one, and nothing is removed yet', eq(all('agree-pick-row').map(function (x) { return x.props['data-id']; }), [C2, C3]) && /Move the agreement/.test(say('agree-pick')) && !sent('agree_back').length, all('agree-pick-row').map(words));
  await press('agree-pick-row', 1); check('the same words are filled in, and it says what happens', all('agree-words')[0].props.value === 'Exact words of 9.' && all('agree-subject')[0].props.value === 'Wrong chat' && /sent here and removed from there/.test(say('agree-copied')) && all('agree-who').length === 3, say('agree-copied')); await press('agree-send'); m = sent('agree_make');
  check('it is a new agreement in the right chat, and the Hub removes the old one with it', m.length === 1 && m[0].chat === C3 && m[0].words === 'Exact words of 9.' && m[0].moves === aid(9) && m[0].replaces === null && m[0].line === null, m);
  await fresh(function () { mine9('waiting')(); hub.make = function (x) { return { ok: true, id: aid(8), number: 10, chat: x.chat, stays: true }; }; }); await press('row', rowAt(C1)); await press('agree-back'); await press('agree-back-move'); await press('agree-pick-row', 0); await press('agree-send'); check('the old one could not be removed: the right chat opens and it says so', /Sent\. But it could not be removed/.test(words(tree)) && all('thread').length + all('system-line').length + all('line-mine').length + all('line-theirs').length > 0, words(tree).slice(0, 400));
  await fresh(mine9('waiting')); await press('row', rowAt(C1)); await press('agree-back'); hold = { action: 'agreement' }; await press('agree-back-move'); var h6 = hold; hold = null; await press('to-list'); h6.ok({ ok: true, agreement: hub.list[0] }); await settle(); check('the person went on meanwhile: they are not taken away from there', !all('agree-pick').length && all('row').length === 3);
  await fresh(mine9('agreed')); await press('row', rowAt(C1)); check('everybody agreed: no Undo', all('agree-line').length === 1 && !all('agree-back').length); await fresh(mine9('not_agreed')); await press('row', rowAt(C1)); await press('agree-back'); await press('agree-back-yes'); check('somebody did not agree: whoever wrote it can still remove it', sent('agree_back').length === 1 && !all('agree-line').length);
  await fresh(function () { mine9('waiting')(); hub.list[0].by = SAM; }); await press('row', rowAt(C1)); check('somebody else wrote it: no Undo', all('agree-line').length === 1 && !all('agree-back').length);
  await fresh(mine9('waiting')); await press('tab-agreements'); await press('agree-row', 0); await press('agree-back'); await press('agree-back-move'); await press('agree-pick-row', 0); check('from the paper too the words come along', all('agree-words')[0].props.value === 'Exact words of 9.' && !!say('agree-copied'));
  await press('agree-form-back'); await press('agree-to-list'); await press('agree-start'); check('+ New agreement after that starts empty again', /New agreement/.test(say('agree-pick')) && all('agree-pick-row').length === 3); await press('agree-pick-row', 1); check('with no words', all('agree-words')[0].props.value === '' && !all('agree-copied').length);

  CS.forgetMore(); db = makeDb(); r = await make(DANA, { people: [SAM] }); await AS.answerAgreement(db, KIM, r.id, 'agreed', '', {}); var boxOf = async function (who9) { var c9 = await CS.myChats(db, who9, false, clock + 7200000, AS.agreementsForMe(db, who9)); return (c9.boxes || []).map(function (x) { return x.start; }); };
  db.t.hub_chat_lines.filter(function (l) { return l.agreement_id; })[0].at = new Date(clock + 3600000).toISOString(); var was9 = [await boxOf(SAM), await boxOf(KIM)];
  check('somebody else cannot undo it', (await AS.takeAgreementBack(db, SAM, r.id)).why === 'not_yours' && !db.t.hub_agreement_answers.some(function (x) { return x.answer === 'withdrawn'; }));
  var u9 = await AS.takeAgreementBack(db, DANA, r.id); var again9 = await AS.takeAgreementBack(db, DANA, r.id); var kinds9 = async function (p) { return (await CS.openChat(db, p, C1, clock)).lines.map(function (l) { return l.kind + (l.agreement_id ? '*' : ''); }); };
  check('undone twice is one note; it comes back with the answer', u9.ok && u9.line.kind === 'withdrawn' && again9.ok && again9.already && db.t.hub_chat_lines.filter(function (l) { return l.kind === 'withdrawn'; }).length === 1, [u9, again9]);
  check('nobody gets a box to acknowledge an agreement that was removed', eq(was9, [[], ['Agreement - Container price']]) && eq([await boxOf(SAM), await boxOf(KIM)], [[], []]) && !(await AS.agreementsForMe(db, SAM)).length, [was9, await boxOf(SAM), await boxOf(KIM)]);
  var for9 = []; for (var w9 of [DANA, SAM, LEE, KIM]) { for9.push(await kinds9(w9)); } var look9 = (await CS.lookChat(db, SAM, C1, 0, false, clock, 5)).lines.map(function (l) { return l.kind; }); var around9 = await CF.linesAround(db, SAM, C1, { line: 5 });
  check('in the conversation there is only the note, for everybody: read afresh, looked at, found by the search', for9.every(function (k) { return eq(k, ['text', 'withdrawn*']); }) && eq(look9, ['withdrawn']) && eq(around9.lines.map(function (l) { return l.kind; }), ['text', 'withdrawn']), [for9, look9, around9]);
  var l9 = [await AS.myAgreements(db, DANA, null), await AS.myAgreements(db, SAM, null)]; check('it is on no list, and cannot be opened or answered, not by whoever wrote it either', l9.every(function (x) { return x.ok && !x.list.length; }) && eq(await AS.agreementsById(db, DANA, [r.id]), []) && (await AS.oneAgreement(db, DANA, r.id)).why === 'agree_undone' && (await AS.oneAgreement(db, SAM, r.id)).why === 'agree_undone' && (await AS.answerAgreement(db, SAM, r.id, 'agreed', '', {})).why === 'agree_gone', l9);
  var row9 = (await CS.myChats(db, KIM, false, clock, null)).list[0]; check('the list of conversations shows the message before it, and nothing new', row9.last && row9.last.text === 'hello' && !row9.fresh, row9);
  check('the record stays in the database: nothing was changed or deleted', db.t.hub_agreements.length === 1 && db.t.hub_agreement_answers.length >= 2 && !db.changed.some(function (c) { return /agreement|:delete/.test(c); }), db.changed);
  db = makeDb(); r = await make(DANA, {}); var all9 = db.from; db.from = function (n) { var q9 = all9(n); if (n === 'hub_agreement_answers') { q9.then = function (x, y) { return Promise.resolve({ data: null, error: { message: 'down' } }).then(x, y); }; } return q9; }; check('it cannot be read which ones were removed: the conversation is not shown wrong, it is read again', (await CS.openChat(db, SAM, C1, clock)).why === 'read' && (await CS.myChats(db, SAM, false, clock, null)).ok === false); db.from = all9;

  db = makeDb(); db.t.hub_chats.push(Object.assign({}, db.t.hub_chats[0], { id: C2, subject: 'News', last_line_id: 0 })); [DANA, SAM, LEE, KIM].forEach(function (p) { db.t.hub_chat_members.push({ chat_id: C2, person_id: p, read_line_id: 0, rang_line_id: 0, seen_at: null }); });
  r = await make(DANA, {}); var mv = await make(DANA, { chat: C2, key: 'a0b1c2d3-0000-4000-8000-000000000091', moves: r.id }); var back9 = db.t.hub_agreement_answers.filter(function (x) { return x.answer === 'withdrawn'; });
  check('moved: the new one is in the right conversation, the old one is removed from the wrong one, with its note there', mv.ok && !mv.stays && mv.chat === C2 && eq(back9.map(function (x) { return [x.agreement_id, x.person_id]; }), [[r.id, DANA]]) && eq(db.t.hub_chat_lines.filter(function (l) { return l.kind === 'withdrawn'; }).map(function (l) { return l.chat_id; }), [C1]) && eq((await AS.myAgreements(db, SAM, null)).list.map(function (x) { return [x.id, x.chat]; }), [[mv.id, C2]]), [mv, back9]);
  var mv2 = await make(DANA, { chat: C2, key: 'a0b1c2d3-0000-4000-8000-000000000091', moves: r.id }); check('the same move sent twice is one agreement', mv2.ok && mv2.id === mv.id && !mv2.stays && db.t.hub_agreements.length === 2, mv2);
  var r8 = await make(SAM, { key: 'a0b1c2d3-0000-4000-8000-000000000081', people: [DANA] }); check('nobody can move away what somebody else wrote', (await make(DANA, { chat: C2, key: 'a0b1c2d3-0000-4000-8000-000000000092', moves: r8.id })).why === 'not_yours' && db.t.hub_agreements.length === 3);
  await AS.answerAgreement(db, DANA, r8.id, 'agreed', '', {}); check('everybody agreed already: it is not moved, and no second one is written', (await make(SAM, { chat: C2, key: 'a0b1c2d3-0000-4000-8000-000000000093', moves: r8.id })).why === 'agree_done' && db.t.hub_agreements.length === 3);
  db = makeDb(); r = await make(DANA, {}); await AS.answerAgreement(db, SAM, r.id, 'not_agreed', 'Too far', {}); check('the Hub server removes one that somebody did not agree to', (await AS.takeAgreementBack(db, DANA, r.id)).ok && !(await AS.myAgreements(db, DANA, null)).list.length);
  check('who has the button', AG.canUndo({ state: 'not_agreed', by: DANA }, DANA) && !AG.canUndo({ state: 'replaced', by: DANA }, DANA) && AG.canUndo({ state: 'waiting', by: DANA }, DANA) && !AG.canUndo({ state: 'waiting', by: DANA }, SAM) && !AG.canUndo({ state: 'agreed', by: DANA }, DANA) && AG.removedLine('Agreement 14: Anything', 'You') === 'Agreement - Anything · removed by you' && AG.agreementLine('Any title') === 'Agreement - Any title');

  var seen = ['src/components/HubAgreements.jsx', 'src/lib/agreements.js', 'src/lib/agreements-server.js'].map(rd).join('\n').replace(/^\s*\/\/.*$/gm, '');
  check('no line promises that messages are private or legally binding, and nothing is written to a log', !/\b(private|confidential|encrypted|legally|binding|signature|only you can|admin can read|can be read by)\b/i.test(seen) && !/console\./.test(seen));
  check('rules and server are in the plain style the build needs', ['src/lib/agreements.js', 'src/lib/agreements-server.js'].every(function (x) { return !/`|=>|\blet\b|\bconst\b/.test(rd(x).replace(/\/\/.*$/gm, '')); }));

  finished = true; Date.now = realNow; process.exitCode = fail ? 1 : 0;
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(process.exitCode);
}()).catch(function (e) { console.log('STOPPED: ' + (e && e.stack)); process.exit(1); });

// Answer one message of a conversation — v55.83-AMD.
// Max 29 Dec 2026: "need to be able to reply a specific message in a message so they know what we areferencing if i send a message in a message thread. make
// sense? this is just an option"
// PROVES (the REAL rules, the REAL server code and the REAL door with a pretend database and a pretend store, the REAL screens running; no network, no live
// data; invented people):
//   1. the rules; 2. the server: only a message of the same conversation, only by somebody who is in it, never made up, read from the message itself,
//   removed = no word of it, the phones get nothing of it, ordinary messages as before; 3. the screen: Reply, X, Send, a failed send, a lost answer,
//   two conversations, a press on the quote (here, further back, not readable, not there); 4. where it is connected.
//   node __tests__/test-message-reply.cjs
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

global.URL.createObjectURL = function () { return 'blob:look'; }; global.URL.revokeObjectURL = function () { freed++; }; var freed = 0;
var guard = null; // who the door says is signed in
var loadReal = Module._load;
Module._load = function (n) { if (/route-guards$/.test(n)) { return { requireSignedIn: async function () { return guard; }, guardFail: function () { return Response.json({ ok: false }, { status: 401 }); } }; } return loadReal.apply(this, arguments); };

var F = require(path.join(ROOT, 'src/lib/chat-files.js')); var FS = require(path.join(ROOT, 'src/lib/chat-files-server.js'));
var CH = require(path.join(ROOT, 'src/lib/chats.js')); var CS = require(path.join(ROOT, 'src/lib/chats-server.js')); var CF = require(path.join(ROOT, 'src/lib/chat-find-server.js'));
var UI = require(path.join(ROOT, 'src/components/ChatFiles.jsx')); var HC = require(path.join(ROOT, 'src/components/HubChats.jsx')); var DOOR = require(path.join(ROOT, 'src/app/api/chats/route.js'));
var DANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', LEE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
var C1 = '11111111-1111-4111-8111-111111111111', C2 = '22222222-2222-4222-8222-222222222222';
var NAMES = {}; NAMES[DANA] = 'Dana'; NAMES[SAM] = 'Sam'; NAMES[LEE] = 'Lee'; var ENV = {};
function key(n) { return 'send-key-0000-' + ('0000' + n).slice(-4); }

/*DB*/
// ── a pretend database with the rules that count here (add-only, one key once, one record per mark) and a pretend private store
function makeDb() {
  var db = { t: { hub_chats: [], hub_chat_members: [], hub_chat_lines: [], hub_loop_events: [], hub_push_subscriptions: [], users: [], announcements: [], hub_agreements: [], hub_agreement_answers: [] }, order: [], failOn: {}, objects: {}, n: 500, signed: 0 };
  db.rpc = async function (name) { return name === 'hub_messages_version' ? { data: 1, error: null } : { data: [], error: null }; };
  var num = function (v) { return typeof v === 'number' ? v : /^\d+$/.test(String(v)) ? Number(v) : String(v); };
  db.from = function (table) {
    var q = { op: 'select', f: [], lim: 1e6, ord: null, cols: '' }; var api = {};
    var only = function (r) { if (!q.cols || q.cols === '*') { return Object.assign({}, r); } var o = {}; q.cols.split(',').forEach(function (c) { c = c.trim(); if (c) { o[c] = r[c] === undefined ? null : r[c]; } }); return JSON.parse(JSON.stringify(o)); };
    var run = function () {
      if (db.failOn[table + ':' + q.op]) { return { data: null, error: { message: 'pretend fault' } }; }
      var rows = db.t[table]; var hit = rows.filter(function (r) { return q.f.every(function (f) { return f(r); }); });
      if (q.op !== 'select') { db.order.push(table + ':' + q.op + ((q.p && q.p.kind) ? ':' + q.p.kind : '')); }
      if (q.op === 'insert' || q.op === 'upsert') {
        var made = []; var list = Array.isArray(q.p) ? q.p : [q.p];
        for (var i = 0; i < list.length; i++) {
          var p = Object.assign(table === 'hub_chats' ? { id: '3333333' + (++db.n) % 10 + '-3333-4333-8333-333333333333', started_at: new Date(Date.now()).toISOString(), closed_at: null, subject: null, last_line_id: 0, last_line_at: new Date(Date.now()).toISOString() } : table === 'hub_chat_members' ? { read_line_id: 0 } : { id: ++db.n, at: new Date(Date.now()).toISOString() }, list[i]);
          var twin = table === 'hub_loop_events' ? rows.some(function (r) { return r.token_hash === p.token_hash && r.kind === p.kind; }) : table === 'hub_chat_lines' ? !!p.send_key && rows.some(function (r) { return r.chat_id === p.chat_id && r.person_id === p.person_id && r.send_key === p.send_key; }) : table === 'hub_chat_members' && rows.some(function (r) { return r.chat_id === p.chat_id && r.person_id === p.person_id; });
          if (twin) { if (q.op === 'upsert') { continue; } return { data: null, error: { code: '23505', message: 'duplicate key' } }; }
          if (table === 'hub_chat_lines' && (String(p.body).length > 4000 || (p.kind === 'text' && !String(p.body).trim()))) { return { data: null, error: { code: '23514', message: 'check' } }; }
          rows.push(p); made.push(p);
        }
        return { data: made.map(only), error: null };
      }
      if (q.op === 'update') { hit.forEach(function (r) { Object.assign(r, q.p); }); return { data: hit.map(only), error: null }; }
      if (q.ord) { hit = hit.slice().sort(function (a, b) { var x = num(a[q.ord[0]]), y = num(b[q.ord[0]]); return (x < y ? -1 : x > y ? 1 : 0) * (q.ord[1] ? 1 : -1); }); }
      return { data: hit.slice(0, q.lim).map(only), error: null };
    };
    var w = function (fn) { return function (a, b) { q.f.push(fn(a, b)); return api; }; };
    Object.assign(api, { select: function (c) { q.cols = c || ''; return api; }, insert: function (p) { q.op = 'insert'; q.p = p; return api; }, upsert: function (p) { q.op = 'upsert'; q.p = p; return api; }, update: function (p) { q.op = 'update'; q.p = p; return api; },
      eq: w(function (k, v) { return function (r) { return String(r[k]) === String(v); }; }), neq: w(function (k, v) { return function (r) { return String(r[k]) !== String(v); }; }), is: w(function (k, v) { return function (r) { return (r[k] === undefined ? null : r[k]) === v; }; }),
      not: w(function (k) { return function (r) { return r[k] !== null && r[k] !== undefined; }; }), contains: w(function (k, v) { return function (r) { return v.every(function (x) { return (r[k] || []).indexOf(x) >= 0; }); }; }), in: w(function (k, v) { return function (r) { return v.map(String).indexOf(String(r[k])) >= 0; }; }),
      gt: w(function (k, v) { return function (r) { return num(r[k]) > num(v); }; }), gte: w(function (k, v) { return function (r) { return num(r[k]) >= num(v); }; }), lt: w(function (k, v) { return function (r) { return num(r[k]) < num(v); }; }), lte: w(function (k, v) { return function (r) { return num(r[k]) <= num(v); }; }),
      or: function () { q.f.push(function () { return false; }); return api; }, order: function (k, o) { q.ord = q.ord || [k, !!(o && o.ascending)]; return api; }, limit: function (n) { q.lim = n; return api; }, then: function (a, b) { return Promise.resolve().then(run).then(a, b); } });
    return api;
  };
  db.storage = { from: function (bucket) {
    if (bucket !== 'vault-private') { throw new Error('another store: ' + bucket); }
    return {
      createSignedUploadUrl: async function (p) { return db.failOn.upload ? { data: null, error: { message: 'fault' } } : { data: { token: 'token-of-' + p, path: p }, error: null }; },
      list: async function (folder, o) { if (db.failOn.list) { return { data: null, error: { message: 'fault' } }; } return { data: Object.keys(db.objects).filter(function (k) { return k.indexOf(folder + '/') === 0 && k.indexOf(o.search) > 0; }).map(function (k) { return { name: k.substring(folder.length + 1), metadata: db.objects[k] }; }), error: null }; },
      createSignedUrls: async function (paths) { db.signed++; return db.failOn.sign ? { data: null, error: { message: 'fault' } } : { data: paths.map(function (p) { return { path: p, error: db.objects[p] ? null : 'gone', signedUrl: db.objects[p] ? 'https://store.example/sign/' + p + '?token=t' + db.signed : null }; }), error: null }; },
    };
  } };
  [DANA, SAM, LEE].forEach(function (id) { db.t.users.push({ id: id, name: NAMES[id], active: true, created_at: '2026-01-01T00:00:00Z' }); });
  var chat = function (id, people, subject) { db.t.hub_chats.push({ id: id, started_by: people[0], started_at: '2026-12-20T10:00:00Z', people: people, people_key: CS.peopleKey(CH.peopleSorted(people, null)), about_message: null, subject: subject, closed_at: null, closed_by: null, last_line_id: 0, last_line_at: '2026-12-20T10:00:00Z' }); people.forEach(function (p) { db.t.hub_chat_members.push({ chat_id: id, person_id: p, read_line_id: 0 }); }); };
  chat(C1, [DANA, SAM], 'Container prices'); chat(C2, [SAM, LEE], 'Other');
  return db;
}
/*DB END*/
// somebody picked a file and it went up: the place the server gave, filled
async function upload(db, me, name, meta) { var s = await FS.startFile(db, me, { name: name, size: (meta && meta.size) || 2000 }); if (!s.ok) { throw new Error('upload refused: ' + s.why); } db.objects[s.path] = Object.assign({ size: 2000, mimetype: 'image/jpeg' }, meta); return { path: s.path, name: name }; }
async function door(db, me, b) { guard = { db: db, userId: me }; var r = await DOOR.POST({ json: async function () { return JSON.parse(JSON.stringify(b)); } }); return Object.assign({ status: r.status }, await r.json()); }

// ── behind the screen: the real door
var DB, calls, hold, tree, uploads, call2;
function call(b) { calls.push(b); if (hold && hold.action === b.action) { return hold.go(b); } return door(DB, DANA, b).then(function (j) { (j.lines || []).forEach(function (l) { (l.files || []).forEach(function (f) { if (ends) { f.lasts = ends / 1000; } }); }); return j; }); }
var ends = 0; // a test makes the links end sooner
var TEAM = [SAM, LEE].map(function (id) { return { id: id, name: NAMES[id], active: true }; });
function draw() { var n = 0; do { dirty = false; pend = []; tree = render(React.createElement(HC.default, { call: call, signedIn: true, myId: DANA, teamUsers: TEAM, fmtWhen: function (v) { return String(v).substring(5, 16); } }), 'root'); pend.forEach(function (f) { f(); }); n++; } while (dirty && n < 50); }
async function settle() { for (var i = 0; i < 6; i++) { await new Promise(function (r) { setImmediate(r); }); draw(); } }
function all(m, t, out) { out = out || []; t = t === undefined ? tree : t; if (Array.isArray(t)) { t.forEach(function (x) { all(m, x, out); }); } else if (t && typeof t === 'object') { if (t.props['data-hub-chats'] === m) { out.push(t); } all(m, t.props.children, out); } return out; }
function words(t) { if (t === null || t === undefined || typeof t === 'boolean') { return ''; } if (typeof t !== 'object') { return String(t); } if (Array.isArray(t)) { return t.map(words).join(''); } return words(t.props.children); }
function say(m, n) { var x = all(m)[n || 0]; return x ? words(x) : null; }
async function press(m, n) { var x = all(m)[n || 0]; if (!x) { throw new Error('not on the screen: ' + m); } if (x.props.disabled) { return false; } x.props.onClick(); await settle(); return true; }
async function type(m, v) { all(m)[0].props.onChange({ target: { value: v } }); draw(); await settle(); }
// the clock goes from one timer to the next
async function later(ms) { var end = clock + ms; for (;;) { var next = timers.map(function (t) { return t.at; }).filter(function (t) { return t <= end; }).sort(function (x, y) { return x - y; })[0]; if (next === undefined) { break; } clock = Math.max(clock, next); var due = timers.filter(function (t) { return t.at <= clock; }); for (var i = 0; i < due.length; i++) { var t = due[i]; if (timers.indexOf(t) < 0) { continue; } if (t.every) { t.at = clock + t.every; } else { timers = timers.filter(function (x) { return x !== t; }); } t.fn(); } await settle(); } clock = end; await settle(); }
function raw(name, type, size) { return { name: name, type: type || 'image/jpeg', size: size || 3000 }; }
// a pick goes through the real input of + Photo or + File
async function pick(list, which) {
  var box = all('add-files')[0]; var input = [].concat(box.props.children).flat(9).filter(function (x) { return x && x.type === 'input'; })[which === 'file' ? 1 : 0];
  input.props.onChange({ target: { files: list, value: 'x' } }); draw(); for (var i = 0; i < 5; i++) { await settle(); }
}
function tray() { return all('tray-file').map(function (x) { return x.props['data-state']; }); }
async function fresh() { HC.forgetChats(); stores = {}; timers = []; DB = makeDb(); calls = []; hold = null; uploads = 0; draw(); await settle(); await settle(); await later(100); await settle(); }
var says = function () { return calls.filter(function (c) { return c.action === 'say'; }); };

// what the phones are given is only noted down here
var rung = []; var PH = require(path.join(ROOT, 'src/lib/phone-alerts-server.js')); PH.ringPeople = async function () { rung.push(arguments[2]); return { ready: false }; };
var R = require(path.join(ROOT, 'src/lib/chat-reply.js')); var RU = require(path.join(ROOT, 'src/components/ChatReply.jsx'));
// the pretend page finds the drawn elements by their mark and their message number, and notes what was moved to or focused
var moved = [], focused = 0;
global.document.querySelector = function (sel) {
  if (/data-hub-chats="text"/.test(sel)) { return all('text')[0] ? { focus: function () { focused++; } } : null; }
  var n = Number((/data-line="(\d+)"/.exec(sel) || [])[1]); return n && lineAt(n) ? { scrollIntoView: function (o) { moved.push([n, o.block]); } } : null;
};
function lineAt(n) { return ['line-mine', 'line-theirs', 'system-line'].map(function (m) { return all(m).filter(function (x) { return Number(x.props['data-line']) === Number(n); })[0]; }).filter(Boolean)[0] || null; }
function inside(t, m) { return t ? all(m, t.props.children) : []; }
async function reply(n) { var b = inside(lineAt(n), 'reply')[0]; if (!b) { throw new Error('no Reply on message ' + n); } b.props.onClick(); await settle(); }
async function pressQuote(n) { var b = inside(lineAt(n), 'quote')[0]; if (!b || !b.props.onClick) { throw new Error('no quote to press on message ' + n); } b.props.onClick(); await settle(); await settle(); await settle(); }
function lastId() { return DB.t.hub_chat_lines[DB.t.hub_chat_lines.length - 1].id; }
function put(db, chat, who, kind, body, more) { var id = ++db.n; db.t.hub_chat_lines.push(Object.assign({ id: id, chat_id: chat, person_id: who, kind: kind, body: body, at: '2026-12-25T14:00:00Z', send_key: null, agreement_id: null }, more || {})); return id; }

(async function () {
  console.log('1. the rules');
  check('the number of the answered message stands at the end of the key, and is read back', R.keyWithQuote(key(1), 214) === key(1) + '-re214' && R.quotedIn(key(1) + '-re214') === 214 && R.quotedIn(key(1)) === 0 && R.quotedIn(null) === 0);
  check('a key that comes from a screen with such an end is no key', CH.cleanKey(key(1) + '-re214') === '' && CH.cleanKey(key(1)) === key(1) && R.keyWithQuote(key(1) + '-re5', 7) === '');
  check('the keys the screens make never look like that, on new and old browsers', (function () { var c = global.crypto; var ok = true; for (var i = 0; i < 300; i++) { ok = ok && CH.cleanKey(CH.newSendKey()) !== ''; } Object.defineProperty(global, 'crypto', { value: undefined, configurable: true, writable: true }); for (i = 0; i < 300; i++) { ok = ok && CH.cleanKey(CH.newSendKey()) !== ''; } Object.defineProperty(global, 'crypto', { value: c, configurable: true, writable: true }); return ok; })());
  check('the stored key keeps to what the database allows', /^[0-9a-z-]{16,64}$/.test(R.keyWithQuote(CH.newSendKey(), 9007199254740991)) && R.keyWithQuote('k'.repeat(60), 12345) === '' && R.keyWithQuote(key(1), 0) === '' && R.keyWithQuote(key(1), '1;2') === '');
  var may = function (k) { return R.mayAnswer({ id: 5, kind: k }); };
  check('every message and the notes that say something can be answered; "closed" and "opened again" not', ['text', 'agreed', 'not_agreed', 'withdrawn', 'ticket_made', 'ticket_closed', 'meeting_made'].every(may) && !['closed', 'reopened', 'subject', 'x', undefined].some(may) && !R.mayAnswer(null) && !R.mayAnswer({ kind: 'text' }));
  var long = R.quoteWords('The third container arrives on Friday morning and nobody has told the warehouse yet, so please call them today and then write here what they said.');
  check('a long message: its first words, cut at a word, with dots', long.length <= 91 && /…$/.test(long) && /^The third container/.test(long), long);
  check('a short one: all of it, in one line', R.quoteWords('Yes,\n  Friday') === 'Yes, Friday' && R.quoteWords('') === '');
  var ID = '88888888-8888-4888-8888-888888888888'; var L = function (w) { return w + ': https://hub.ktcus.com/?'; };
  check('a message from an order, a bill or a meeting: its words, without the long address', R.quoteWords('Is it paid?\n\n' + L('Open the bill') + 'bill=' + ID) === 'Is it paid?' && R.quoteWords(L('Open the order') + 'order=9301') === 'Order' && R.quoteWords('Can you come?\n\nMeeting: Prices\n' + L('Open the meeting') + 'meet=' + ID) === 'Can you come? Meeting: Prices', [R.quoteWords('Is it paid?\n\n' + L('Open the bill') + 'bill=' + ID), R.quoteWords(L('Open the order') + 'order=9301'), R.quoteWords('Can you come?\n\nMeeting: Prices\n' + L('Open the meeting') + 'meet=' + ID)]);
  var Q = function (q) { return R.quoteFiles(q); };
  check('photo and file have their word, in both languages', Q({ photos: 1, files: 0 }).en === 'Photo' && Q({ photos: 3 }).en === '3 photos' && Q({ files: 1 }).en === 'File' && Q({ photos: 1, files: 2 }).en === 'Photo and 2 files' && /صورة/.test(Q({ photos: 1 }).ar) && Q({ photos: 0, files: 0 }) === null);
  var qq = { id: 7, from: SAM, kind: 'text', text: 'Agreement', photos: 0, files: 0, name: '', agreement: 'ag-1' };
  check('an agreement that is removed while the screen is open is gone from the quote too', R.quoteNow(qq, []).text === 'Agreement' && eq(R.quoteNow(qq, [{ id: 9, kind: 'withdrawn', agreement_id: 'AG-1' }]), { id: 7, gone: true }) && R.quoteNow(null, []) === null);

  console.log('2. the server');
  var db = makeDb(); DB = db;
  var first = await door(db, SAM, { action: 'say', id: C1, text: 'Which day does the container arrive?', key: key(1) });
  var second = await door(db, SAM, { action: 'say', id: C1, text: 'And who pays the truck?', key: key(2) });
  rung = []; clock += 3 * 3600 * 1000; // three hours later: they are not talking back and forth right now, so the message gets its box
  var a1 = await door(db, DANA, { action: 'say', id: C1, text: 'Friday', key: key(3), quote: first.line.id });
  check('a reply is saved, and comes back with what it answers', a1.ok && a1.line.quote && a1.line.quote.id === first.line.id && a1.line.quote.from === SAM && a1.line.quote.text === 'Which day does the container arrive?' && a1.line.body === 'Friday', a1);
  check('nothing of the quote is saved: only the number, at the end of the key', (function () { var r = db.t.hub_chat_lines[2]; return r.body === 'Friday' && r.send_key === key(3) + '-re' + first.line.id && JSON.stringify(r).indexOf('Which day') < 0; })());
  var li = await door(db, SAM, { action: 'list' }); var bx = (li.boxes || [])[0];
  check('the box in the Hub says which message it answers', bx && bx.quote && bx.quote.text === 'Which day does the container arrive?' && JSON.stringify(li).indexOf('send_key') < 0, li.boxes);
  var seen = await door(db, SAM, { action: 'open', id: C1 }); var looked = await door(db, SAM, { action: 'look', id: C1, after: second.line.id, read: 0 });
  check('the other person sees it too, when opening and while it is open', seen.lines[2].quote.text === 'Which day does the container arrive?' && looked.lines.length === 1 && looked.lines[0].quote.id === first.line.id && !seen.lines[0].quote && !seen.lines[1].quote, [seen.lines, looked.lines]);
  check('the key never leaves the server', JSON.stringify([a1, seen, looked]).indexOf('send_key') < 0 && JSON.stringify([a1, seen, looked]).indexOf('-re' + first.line.id) < 0);
  check('the phones get the same as for any message: no word of the message, none of the quote', rung.length === 1 && !/Friday|Which day|arrive|truck/i.test(JSON.stringify(rung[0])) && !('quote' in rung[0]) && rung[0].title === 'KTC Hub · message from Dana' && rung[0].body === 'Subject: Container prices\nOpen it to read it and answer.', rung);
  var n0 = db.t.hub_chat_lines.length;
  var again = await door(db, DANA, { action: 'say', id: C1, text: 'Friday', key: key(3), quote: first.line.id });
  check('the same send twice (its answer was lost) is one message with its quote', again.ok && again.line.id === a1.line.id && again.line.quote.id === first.line.id && db.t.hub_chat_lines.length === n0, again);
  var other = put(db, C2, LEE, 'text', 'The secret price is 12'); db.t.hub_chats[1].last_line_id = other;
  var x1 = await door(db, DANA, { action: 'say', id: C1, text: 'hm', key: key(4), quote: other });
  check('a message of another conversation cannot be quoted: nothing is sent, and no word of it comes back', x1.ok === false && x1.why === 'quote_gone' && x1.status === 409 && db.t.hub_chat_lines.length === n0 + 1 && !/secret/.test(JSON.stringify(x1)), x1);
  // even a row that says so in the database (it can only come from the server itself) shows no word of the other conversation
  var forged = put(db, C1, DANA, 'text', 'hm', { send_key: key(5) + '-re' + other }); var fo = await door(db, DANA, { action: 'open', id: C1 });
  check('and it could not be read that way either', !/secret/.test(JSON.stringify(fo)) && eq(fo.lines.filter(function (l) { return l.id === forged; })[0].quote, { id: other, gone: true }), fo.lines);
  var tries = []; var list = [999999, 'abc', -1, 1.5, { id: 1 }, [first.line.id, other], '1 or 1=1', true];
  for (var i = 0; i < list.length; i++) { tries.push((await door(db, DANA, { action: 'say', id: C1, text: 'x', key: key(10 + i), quote: list[i] })).why); }
  check('a number that is none, or of no message, is refused', tries.slice(0, 7).every(function (w) { return w === 'quote_gone'; }) && tries[7] === 'quote_gone', tries);
  check('a made-up key with a quote in it is refused as a quote', (await door(db, DANA, { action: 'say', id: C1, text: 'made up', key: key(20) + '-re' + other })).ok === true && !/-re/.test(String(db.t.hub_chat_lines[db.t.hub_chat_lines.length - 1].send_key)), db.t.hub_chat_lines.slice(-1));
  check('a quote needs the key of its send', (await door(db, DANA, { action: 'say', id: C1, text: 'x', quote: first.line.id })).why === 'bad');
  var out = await door(db, LEE, { action: 'say', id: C1, text: 'let me in', key: key(21), quote: first.line.id });
  check('somebody who is not in the conversation cannot quote from it, and learns nothing', out.status === 404 && !/container arrive/.test(JSON.stringify(out)), out);
  var note = put(db, C1, SAM, 'closed', ''); check('"closed" is not a message to answer', (await door(db, DANA, { action: 'say', id: C1, text: 'x', key: key(22), quote: note })).why === 'quote_gone');
  // photos and files
  var pic = await upload(db, SAM, 'truck.jpg'); var doc = await upload(db, SAM, 'Bill 9001.pdf', { mimetype: 'application/pdf' });
  var f1 = await door(db, SAM, { action: 'say', id: C1, text: '', key: key(30), files: [pic] }); var f2 = await door(db, SAM, { action: 'say', id: C1, text: 'the bill', key: key(31), files: [doc] });
  var mine = await upload(db, DANA, 'mine.jpg'); var signed = db.signed;
  var r1 = await door(db, DANA, { action: 'say', id: C1, text: 'nice', key: key(32), quote: f1.line.id }); check('a photo is quoted as a photo, without its name and without a link', r1.ok && r1.line.quote.photos === 1 && r1.line.quote.text === '' && db.signed === signed && !/store\.example/.test(JSON.stringify(r1)), r1.line);
  var r2 = await door(db, DANA, { action: 'say', id: C1, text: '', key: key(33), quote: f2.line.id, files: [mine] });
  check('a file with its name; and the reply can have a photo of its own', r2.ok && r2.line.quote.files === 1 && r2.line.quote.name === 'Bill 9001.pdf' && r2.line.quote.text === 'the bill' && r2.line.files.length === 1 && r2.line.files[0].name === 'mine.jpg', r2.line);
  var r3 = await door(db, SAM, { action: 'say', id: C1, text: 'thanks', key: key(34), quote: r2.line.id }); check('a reply can be answered too: the quote says what THAT message says', r3.ok && r3.line.quote.photos === 1 && !r3.line.quote.quote && r3.line.quote.from === DANA, r3.line);
  // what was removed
  var AG = '99999999-9999-4999-8999-999999999999'; var ask1 = put(db, C1, SAM, 'text', 'We agree on 40 rolls', { agreement_id: AG }); var yes = put(db, C1, DANA, 'agreed', '40 rolls', { agreement_id: AG });
  await door(db, DANA, { action: 'say', id: C1, text: 'about this one', key: key(40), quote: ask1 }); await door(db, DANA, { action: 'say', id: C1, text: 'and this note', key: key(41), quote: yes });
  var before = await door(db, SAM, { action: 'open', id: C1 }); var tail = before.lines.slice(-2);
  check('an agreement and its note can be answered', tail[0].quote.text === 'We agree on 40 rolls' && tail[1].quote.kind === 'agreed', tail);
  db.t.hub_agreement_answers.push({ agreement_id: AG, person_id: SAM, answer: 'withdrawn' }); put(db, C1, SAM, 'withdrawn', '40 rolls', { agreement_id: AG });
  var after = await door(db, SAM, { action: 'open', id: C1 }); var qs = after.lines.filter(function (l) { return l.quote && (l.quote.id === ask1 || l.quote.id === yes); });
  check('it was removed: the quotes say so and show no word of it', qs.length === 2 && qs.every(function (l) { return l.quote.gone === true && Object.keys(l.quote).length === 2; }) && !/We agree on 40/.test(JSON.stringify(after)), qs);
  // what cannot be read
  db.failOn['hub_agreement_answers:select'] = true; var fq = await CS.withQuotes(db, C1, db.t.hub_chat_lines.filter(function (l) { return l.chat_id === C1; })); db.failOn = {};
  check('not readable right now: the message comes all the same and says so', fq.some(function (l) { return l.quote && l.quote.failed === true; }) && fq.filter(function (l) { return l.body === 'Friday'; })[0].quote.failed === true);
  db.failOn['hub_chat_lines:select'] = true; var ff = await door(db, DANA, { action: 'say', id: C1, text: 'x', key: key(50), quote: first.line.id }); db.failOn = {};
  check('the check of the quoted message cannot be made: nothing is sent, try again', ff.ok === false && ff.why === 'write' && /try again/i.test(ff.error), ff);
  db.failOn['hub_loop_events:select'] = true; var nf = await CS.withQuotes(db, C1, db.t.hub_chat_lines.filter(function (l) { return l.id === r2.line.id; })); db.failOn = {};
  check('what was deleted is not known now: no word of the quoted message is shown, it says that it could not be read', nf[0].quote && nf[0].quote.failed === true && !nf[0].quote.text, nf[0].quote);
  // an ordinary message: exactly as before
  var reads = 0; var count = { from: function (t) { reads++; return db.from(t); }, rpc: db.rpc }; var plain = [{ id: 1, kind: 'text', body: 'x', send_key: key(1) }];
  check('a conversation without a reply asks the database nothing extra', (await CS.withQuotes(count, C1, plain)) === plain && reads === 0);
  var o = await door(db, DANA, { action: 'say', id: C1, text: 'ordinary', key: key(60) }); check('an ordinary message is saved and answered as before', o.ok && !('quote' in o.line) && db.t.hub_chat_lines[db.t.hub_chat_lines.length - 1].send_key === key(60), o);

  console.log('3. the screen');
  await fresh(); var s1 = put(DB, C1, SAM, 'text', 'Which day does the container arrive?'); var s2 = put(DB, C1, SAM, 'text', 'And who pays the truck?'); var s3 = put(DB, C1, SAM, 'ticket_made', 'TKT-0001'); var s4 = put(DB, C1, SAM, 'closed', ''); put(DB, C1, SAM, 'reopened', ''); var s5 = put(DB, C1, DANA, 'text', 'I look it up'); DB.t.hub_chats[0].last_line_id = s5;
  HC.openChatHere(C1); await settle(); await later(1000);
  check('every message has its Reply, my own too, and the note of a ticket; "closed" has none', [s1, s2, s3, s5].every(function (n) { return inside(lineAt(n), 'reply').length === 1; }) && inside(lineAt(s4), 'reply').length === 0 && all('reply').length === 4);
  check('it is a real button with its words for a screen reader, in both languages', all('reply')[0].type === 'button' && /Reply to this message from Sam/.test(all('reply')[0].props['aria-label']) && /Reply/.test(say('reply')) && /رد/.test(say('reply')) && /from you/.test(inside(lineAt(s5), 'reply')[0].props['aria-label']));
  await type('text', 'ordinary'); await press('send'); await later(500);
  check('who does not use it notices nothing: the same call as before, no quote anywhere', eq(Object.keys(says()[0]).sort(), ['action', 'id', 'key', 'seen', 'text']) && all('quote').length === 0 && all('reply-bar').length === 0, says()[0]);
  var f0 = focused; await reply(s1);
  check('Reply: above the box stands who wrote it and the first words, and the person can type at once', /Reply to Sam/.test(say('reply-bar')) && /Which day does the container arrive\?/.test(say('reply-bar')) && focused === f0 + 1, say('reply-bar'));
  await press('reply-off'); check('the X takes it off, and what is typed stays', all('reply-bar').length === 0);
  await type('text', 'Friday'); await reply(s5); check('my own message can be answered too', /Reply to your own message/.test(say('reply-bar')) && all('text')[0].props.value === 'Friday'); await reply(s1);
  check('another one can be chosen: only that one counts', all('reply-bar').length === 1 && /Which day/.test(say('reply-bar')) && !/I look it up/.test(say('reply-bar')));
  await press('send'); await later(500); var my = lastId();
  check('Send: the message shows its quote on top, and the box is empty again', says()[1].quote === s1 && inside(lineAt(my), 'quote').length === 1 && /Sam/.test(words(inside(lineAt(my), 'quote')[0])) && /Which day/.test(words(inside(lineAt(my), 'quote')[0])) && all('reply-bar').length === 0 && all('text')[0].props.value === '', words(lineAt(my)));
  await type('text', 'next'); await press('send'); await later(500); check('the message after it is an ordinary one again', !('quote' in says()[2]) && inside(lineAt(lastId()), 'quote').length === 0);
  moved = []; await pressQuote(my);
  check('a press on the quote goes to its message and marks it', eq(moved.slice(-1), [[s1, 'center']]) && /3px solid/.test(lineAt(s1).props.style.outline) && !/3px solid/.test(String(lineAt(s2).props.style.outline)), moved);
  await later(R.QUOTE_MARK_MS + 100); check('only for a moment', !/3px solid/.test(String(lineAt(s1).props.style.outline)));
  await reply(s3); await type('text', 'good'); check('the note of a ticket in the bar, in words', /TKT-0001/.test(say('reply-bar')), say('reply-bar')); await press('send'); await later(500); await pressQuote(lastId()); check('and its quote goes to the note', eq(moved.slice(-1)[0], [s3, 'center']));

  // a send that failed, and one whose answer was lost
  hold = { action: 'say', go: function () { hold = null; return Promise.resolve({ ok: false, why: 'write', error: 'Nothing was sent: try again.' }); } }; await reply(s2); await type('text', 'We do'); await press('send'); await settle();
  check('it did not go out: the words AND the message it answers are back', all('text')[0].props.value === 'We do' && /who pays/.test(say('reply-bar') || '') && /Nothing was sent/.test(say('error')));
  var kk = says().slice(-1)[0].key; await press('send'); await later(500); check('Send again: the same send, with its quote', says().slice(-1)[0].key === kk && says().slice(-1)[0].quote === s2 && /who pays/.test(words(inside(lineAt(lastId()), 'quote')[0])) && all('reply-bar').length === 0);
  hold = { action: 'say', go: function () { hold = null; return Promise.resolve({ ok: false, why: 'write', error: 'Nothing was sent: try again.' }); } }; await reply(s2); await type('text', 'No'); await press('send'); await settle(); await reply(s1); await press('send'); await later(500);
  check('the same words to another message are another send', says().slice(-1)[0].key !== says().slice(-2)[0].key && says().slice(-1)[0].quote === s1);
  var c0 = DB.t.hub_chat_lines.length; hold = { action: 'say', go: function (b) { hold = null; return door(DB, DANA, b).then(function () { throw new Error('the answer was lost'); }); } };
  await reply(s2); await type('text', 'lost one'); await press('send'); await later(12000);
  check('the answer was lost but it was saved: it shows once with its quote, and the box is empty', DB.t.hub_chat_lines.length === c0 + 1 && inside(lineAt(lastId()), 'quote').length === 1 && all('reply-bar').length === 0 && all('text')[0].props.value === '' && !all('error')[0], [say('reply-bar'), all('text')[0].props.value, say('error')]);
  var letGo = null; hold = { action: 'say', go: function (b) { hold = null; return new Promise(function (ok) { letGo = function () { ok(door(DB, DANA, b)); }; }); } }; await reply(s1); await type('text', 'slow'); await press('send');
  check('while it is on its way it shows its quote, and the bar is free', /Which day/.test(say('line-pending')) && all('reply-bar').length === 0); await reply(s1); letGo(); await later(500);
  check('a message chosen meanwhile, even the same one, is for the next message', /Which day/.test(say('reply-bar') || '') && all('line-pending').length === 0); await press('reply-off');
  hold = { action: 'say', go: function () { hold = null; return Promise.resolve({ ok: false, why: 'quote_gone', error: 'The message you are replying to is not in this conversation. Nothing was sent. Press the X beside it, then press Send again.' }); } }; await reply(s1); await type('text', 'late'); await press('send'); await settle();
  check('the Hub refuses the quote: the X is there to take it off, and then it goes out', /Press the X/.test(say('error')) && all('reply-off').length === 1); await press('reply-off'); await press('send'); await later(500); check('as an ordinary message', !('quote' in says().slice(-1)[0]) && DB.t.hub_chat_lines[DB.t.hub_chat_lines.length - 1].body === 'late');

  // two conversations, and somebody else who signs in
  await fresh(); var C4 = '44444444-4444-4444-8444-444444444444'; DB.t.hub_chats.push(Object.assign({}, DB.t.hub_chats[0], { id: C4, people: [DANA, LEE], people_key: 'x', subject: 'Paper' })); var t1 = put(DB, C1, SAM, 'text', 'one'); put(DB, C4, LEE, 'text', 'two');
  HC.openChatHere(C1); await settle(); await later(500); await reply(t1); HC.openChatHere(C4); await settle(); await later(500); var there = all('reply-bar').length; await type('text', 'to Lee'); await press('send'); await later(500);
  check('the chosen message stays with its own conversation, and never goes with another', there === 0 && !('quote' in says().slice(-1)[0])); HC.openChatHere(C1); await settle(); await later(500); check('and is still there when the person comes back', /one/.test(say('reply-bar') || ''));

  // further back than what is on the screen
  await fresh(); var old = put(DB, C1, SAM, 'text', 'The very first question'); for (i = 0; i < 260; i++) { put(DB, C1, SAM, 'text', 'line ' + i); } var ans = put(DB, C1, SAM, 'text', 'here is the answer', { send_key: key(1) + '-re' + old }); DB.t.hub_chats[0].last_line_id = ans;
  HC.openChatHere(C1); await settle(); await later(1000); check('a long conversation: the quote is there though its message is not on the screen', !lineAt(old) && /The very first question/.test(words(inside(lineAt(ans), 'quote')[0])));
  var opens = function () { return calls.filter(function (c) { return c.action === 'open' && c.before; }).length; };
  hold = { action: 'open', go: function () { hold = null; return Promise.resolve({ ok: false }); } }; await pressQuote(ans); check('it cannot be read right now: it says so, and the press works again', /could not be opened right now/.test(say('note')) && !lineAt(old), say('note'));
  moved = []; await pressQuote(ans); await settle();
  check('a press reads the messages in between, goes there and marks it', !!lineAt(old) && eq(moved.slice(-1), [[old, 'center']]) && /3px solid/.test(lineAt(old).props.style.outline) && !say('note') && opens() === 3 && all('line-theirs').length === 262, [moved, say('note'), opens(), all('line-theirs').length]);
  var ids = all('line-theirs').map(function (x) { return x.props['data-line']; }); check('no message is missing or twice', ids.every(function (v, k) { return !k || v === ids[k - 1] + 1; })); await pressQuote(ans); check('the second time nothing is read again', opens() === 3);
  await fresh(); old = put(DB, C1, SAM, 'text', 'first'); for (i = 0; i < 150; i++) { put(DB, C1, SAM, 'text', 'l' + i); } ans = put(DB, C1, SAM, 'text', 'answer', { send_key: key(1) + '-re' + old }); DB.t.hub_chats[0].last_line_id = ans; HC.openChatHere(C1); await settle(); await later(1000);
  DB.t.hub_chat_lines = DB.t.hub_chat_lines.filter(function (l) { return l.id !== old; }); await pressQuote(ans); await settle(); check('it is not there after all: said plainly, never a dead press', /not in this conversation any more/.test(say('note')), say('note'));

  // removed while the conversation is open
  await fresh(); var w1 = put(DB, C1, SAM, 'text', 'We agree on 40 rolls', { agreement_id: AG }); var w2 = put(DB, C1, SAM, 'text', 'see above', { send_key: key(1) + '-re' + w1 }); DB.t.hub_chats[0].last_line_id = w2; HC.openChatHere(C1); await settle(); await later(1000); await reply(w1);
  DB.t.hub_agreement_answers.push({ agreement_id: AG, person_id: SAM, answer: 'withdrawn' }); put(DB, C1, SAM, 'withdrawn', '40 rolls', { agreement_id: AG }); await later(15000); await settle(); var gq = inside(lineAt(w2), 'quote')[0];
  check('removed while it is open: the quote and the bar say so, without a word of it, and there is nothing to press', /This message was removed/.test(words(gq)) && /This message was removed/.test(say('reply-bar')) && gq.type === 'div' && !gq.props.onClick && !/We agree on 40/.test(JSON.stringify(words(tree))), [words(gq), say('reply-bar')]);

  // the box of a message
  var box = function (q) { var t = render(HC.MessageBoxesView({ front: { id: 9, chat: C1, from: SAM, at: null, start: 'Friday', cut: false, group: false, problem: '', subject: 'Container prices', people: null, quote: q }, behind: [], waiting: 1, me: DANA, nameOf: function (v) { return NAMES[v] || ''; }, fmtWhen: function () { return ''; }, armed: true, onOpen: function () {}, onAck: function () {}, onLater: function () {}, onFront: function () {} }), 'b'); var x = all('box-quote', t)[0]; return x ? words(x) : ''; };
  check('the box says "Reply to your message" with its first words; without a reply it is as before', /^Reply to your message: Which day/.test(box({ id: 1, from: DANA, kind: 'text', text: 'Which day', photos: 0, files: 0, name: '' })) && box(undefined) === '' && box({ id: 1, failed: true }) === '' && /removed/.test(box({ id: 1, gone: true })) && /^Reply to Lee: /.test(box({ id: 1, from: LEE, kind: 'text', text: 'x' })), box({ id: 1, from: DANA, kind: 'text', text: 'Which day' }));

  console.log('4. where it is connected');
  var lib = rd('src/lib/chat-reply.js'), ui = rd('src/components/ChatReply.jsx'), hub = rd('src/components/HubChats.jsx');
  check('the text box stays 16px on a phone (no zoom), and a finger gets 44 points', /min-height:44px/.test(RU.REPLY_CSS) && /pointer:coarse/.test(RU.REPLY_CSS) && /<style>\{REPLY_CSS\}<\/style>/.test(hub));
  check('the words of the new files promise nothing about who can read', !/private|nobody else|only you|confidential|signature|secret|\bowner\b|\badmin/i.test(lib + ui));
  check('server files keep to plain var and joined strings', !/=>/.test(lib.replace(/\/\/[^\n]*/g, '')) && !/`/.test(lib) && !/^\s*(const|let) /m.test(lib));
  check('What\'s New, the build label and the runner list know it', /v55\.83-AMD/.test(rd('src/components/WhatsNewWidget.jsx')) && /v55\.83-AMD/.test(rd('src/app/page.jsx')) && /test-message-reply\.cjs/.test(rd('scripts/run-accounting-bank-regression.js')));
  finished = true; console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exitCode = fail ? 1 : 0; process.exit();
})().catch(function (e) { console.log('STOPPED: ' + (e && e.stack)); process.exit(1); });

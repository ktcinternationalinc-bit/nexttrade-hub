// A file or a photo with a message — v55.83-AKK.
// Max 26 Dec 2026: "I need the ability to attach a file or a photo on these messages as well."
// PROVES (the REAL rules, the REAL server code and the REAL door with a pretend database and a pretend store, the REAL screens running; no
// network, no live data; invented people):
//   1. the rules: names, sizes, programs refused, the words beside the names, which links are kept;
//   2. the server: only your own upload, only in your own conversation, the record before the line, the same send twice, nothing half sent,
//      the key and the place never leave the server, old lines as before;
//   3. the screen: pick, upload, remove, try again, Send waits, files only, a failed send, a lost answer, two conversations, a new one, paste.
//   node __tests__/test-chat-files.js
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

(async function () {
  console.log('1. the rules');
  check('a name: no path, no hidden direction sign, at most 100 letters with its ending', F.chatFileName('C:\\x\\Bill 9001.pdf') === 'Bill 9001.pdf' && F.chatFileName('photo\u202Egpj.exe') === 'photogpj.exe' && F.chatFileName('n'.repeat(150) + '.jpeg').length === 100 && /…\.jpeg$/.test(F.chatFileName('n'.repeat(150) + '.jpeg')) && F.chatFileName('..') === '' && F.chatFileName(null) === '');
  check('a name that was cut is not cut again (the screen and the server write the same words)', F.chatFileName(F.chatFileName('n'.repeat(150) + '.jpeg')) === F.chatFileName('n'.repeat(150) + '.jpeg'));
  check('programs and scripts are refused, whatever stands in front or behind', ['a.exe', 'a.pdf.EXE', 'a.bat', 'photo\u202Egpj.scr', 'x.js', 'x.lnk', 'x.exe.', 'x.exe '].every(function (n) { return F.chatFileRefused(n, 10) === 'file_kind'; }) && ['a.pdf', 'a.jpg', 'a.xlsx', 'a.docx', 'a.csv', 'a.zip', 'a', 'exe'].every(function (n) { return F.chatFileRefused(n, 10) === ''; }));
  check('empty and more than 25 MB are refused', F.chatFileRefused('a.pdf', 0) === 'file_empty' && F.chatFileRefused('a.pdf', undefined) === 'file_empty' && F.chatFileRefused('a.pdf', 25 * 1024 * 1024 + 1) === 'file_big' && F.chatFileRefused('a.pdf', 25 * 1024 * 1024) === '');
  var two = [{ name: 'a.jpg' }, { name: 'b.pdf' }];
  check('the words and the names, and back again', F.bodyWithFiles('See this', two) === 'See this\n📎 a.jpg\n📎 b.pdf' && F.bodyWithFiles('', two) === '📎 a.jpg\n📎 b.pdf' && F.bodyWithFiles('Hello', []) === 'Hello' && F.wordsOfLine({ body: 'See this\n📎 a.jpg\n📎 b.pdf', files: two }) === 'See this' && F.wordsOfLine({ body: '📎 a.jpg\n📎 b.pdf', files: two }) === '' && F.wordsOfLine({ body: 'typed 📎 a.jpg' }) === 'typed 📎 a.jpg');
  check('the longest words with ten long names still fit in one line of the database', F.bodyWithFiles('w'.repeat(CH.CHAT_LINE_MAX), Array(10).fill({ name: 'n'.repeat(100) })).length <= 4000);
  var old = [{ id: 1, files: [{ url: 'u1', until: 100 * 60000 }] }]; var again = [{ id: 1, files: [{ url: 'u2', until: 200 * 60000 }] }, { id: 2, body: 'x' }];
  check('a link that still works is kept, one that ends soon is taken new', F.keepLinks(old, again, 0)[0].files[0].url === 'u1' && F.keepLinks(old, again, 95 * 60000)[0].files[0].url === 'u2' && F.linksEnding(old, 95 * 60000) && !F.linksEnding(old, 0) && !F.linksEnding([{ id: 2 }, { id: 3, files: [] }], 1e15));
  check('words put back in the box: nothing is added for a message that had only files', CH.wordsBack('typed', '') === 'typed' && CH.wordsBack('', '') === '' && CH.wordsBack('b', 'a') === 'a\nb');

  console.log('2. the server');
  var db = makeDb(); var a = await upload(db, DANA, 'yard photo.jpg'); var b = await upload(db, DANA, 'Packing list 9001.pdf', { mimetype: 'application/pdf', size: 40000 });
  var s1 = await door(db, DANA, { action: 'say', id: C1, text: 'See these', key: key(1), files: [a, b] });
  check('words with a photo and a PDF: one message with both', s1.ok && s1.line.files.length === 2 && s1.line.files[0].picture === true && s1.line.files[1].picture === false && s1.line.files[1].size === 40000 && s1.line.body === 'See these\n📎 yard photo.jpg\n📎 Packing list 9001.pdf', s1);
  var rec = db.order.indexOf('hub_loop_events:insert:chat_file'); var lineAt = db.order.indexOf('hub_chat_lines:insert:text');
  check('the record of the files is written before the message', rec >= 0 && lineAt > rec, db.order);
  var o1 = await door(db, SAM, { action: 'open', id: C1 });
  check('the other person opens the conversation and gets both, with a link to open and one to save', o1.ok && o1.lines[0].files.length === 2 && /^https:\/\/store\.example\/sign\//.test(o1.lines[0].files[0].url) && /&download=Packing%20list%209001\.pdf$/.test(o1.lines[0].files[1].save), o1.lines);
  check('the key of a send never leaves the server', JSON.stringify([s1, o1]).indexOf('send_key') < 0 && JSON.stringify([s1, o1]).indexOf(key(1)) < 0);
  var l1 = await door(db, SAM, { action: 'look', id: C1, after: s1.line.id - 1, read: 0 });
  check('the look while it is open brings the files too', l1.ok && l1.lines.length === 1 && l1.lines[0].files.length === 2, l1);
  var f1 = await CF.linesAround(db, SAM, C1, { line: s1.line.id });
  check('a message that was found by the search shows its files', f1.ok && f1.lines[0].files.length === 2 && !('send_key' in f1.lines[0]), f1);
  var no1 = await door(db, LEE, { action: 'open', id: C1 }); var no2 = await door(db, LEE, { action: 'look', id: C1 }); var no3 = await CF.linesAround(db, LEE, C1, { line: s1.line.id });
  check('a person who is not in the conversation gets nothing', no1.status === 404 && no2.status === 404 && no3.ok === false && JSON.stringify([no1, no2, no3]).indexOf('store.example') < 0);
  var n0 = db.t.hub_chat_lines.length;
  var st = await door(db, SAM, { action: 'say', id: C1, text: 'mine', key: key(2), files: [a] });
  check('somebody else\'s upload cannot be attached', st.ok === false && st.why === 'file_gone' && db.t.hub_chat_lines.length === n0, st);
  var bad = []; var tries = ['chat/' + DANA + '/../' + SAM + '/x', 'vault-folder/file', '', null, 'chat/' + DANA + '/11111111-1111-4111-8111-111111111119', 'chat/' + DANA + '/'];
  for (var i = 0; i < tries.length; i++) { bad.push((await door(db, DANA, { action: 'say', id: C1, text: 'x', key: key(10 + i), files: [{ path: tries[i], name: 'a.jpg' }] })).why); }
  check('any other place, and a file that never arrived, are refused', bad.every(function (w) { return w === 'file_gone'; }) && db.t.hub_chat_lines.length === n0, bad);
  check('the same file twice in one message, more than ten, and a list that is none are refused', (await door(db, DANA, { action: 'say', id: C1, text: 'x', key: key(20), files: [a, a] })).why === 'file_gone' && (await door(db, DANA, { action: 'say', id: C1, text: 'x', key: key(21), files: Array(11).fill(a) })).why === 'file_many' && (await door(db, DANA, { action: 'say', id: C1, text: 'x', key: key(22), files: 'a' })).why === 'bad' && db.t.hub_chat_lines.length === n0);
  var big = await upload(db, DANA, 'big.pdf', { size: 30 * 1024 * 1024 }).catch(function (e) { return e.message; });
  var sly = await FS.startFile(db, DANA, { name: 'small.pdf', size: 5 }); db.objects[sly.path] = { size: 30 * 1024 * 1024, mimetype: 'application/pdf' };
  check('a file that is bigger than it said is refused when the message is sent', big === 'upload refused: file_big' && (await door(db, DANA, { action: 'say', id: C1, text: '', key: key(23), files: [{ path: sly.path, name: 'small.pdf' }] })).why === 'file_big');
  check('a program is refused at the start, and also when it was renamed for the send', (await door(db, DANA, { action: 'file', name: 'x.exe', size: 5 })).why === 'file_kind' && (await door(db, DANA, { action: 'say', id: C1, text: '', key: key(24), files: [{ path: a.path, name: 'x.exe' }] })).why === 'file_kind');
  var web = await upload(db, DANA, 'page.html', { mimetype: 'text/html' }); var s2 = await door(db, DANA, { action: 'say', id: C1, text: '', key: key(25), files: [web] });
  check('a web page is never opened in the browser: it can only be saved', s2.ok && s2.line.files[0].url === '' && /download=page\.html$/.test(s2.line.files[0].save) && s2.line.files[0].picture === false, s2);
  check('files without words are a message', s2.line.body === '📎 page.html');
  check('files need the key of the send', (await door(db, DANA, { action: 'say', id: C1, text: 'x', files: [a] })).why === 'bad' && (await door(db, DANA, { action: 'say', id: C1, text: '', key: key(26), files: [] })).why === 'empty');
  var c0 = await upload(db, DANA, 'image.jpg'); var n1 = db.t.hub_chat_lines.length; var r1 = await door(db, DANA, { action: 'say', id: C1, text: 'one', key: key(30), files: [c0] }); var r2 = await door(db, DANA, { action: 'say', id: C1, text: 'one', key: key(30), files: [c0] });
  check('the same send twice (its answer was lost) is one message with its file', r1.ok && r2.ok && r2.line.id === r1.line.id && r2.line.files.length === 1 && db.t.hub_chat_lines.length === n1 + 1, [r1, r2]);
  db.failOn['hub_loop_events:insert'] = true; var c1 = await upload(db, DANA, 'lost.jpg'); var r3 = await door(db, DANA, { action: 'say', id: C1, text: 'two', key: key(31), files: [c1] }); db.failOn = {};
  check('when the files cannot be recorded nothing is sent at all', r3.ok === false && r3.why === 'write' && !db.t.hub_chat_lines.some(function (l) { return /lost\.jpg/.test(l.body); }));
  var r4 = await door(db, DANA, { action: 'say', id: C1, text: 'two', key: key(31), files: [c1] });
  check('and pressing Send again sends it with its file', r4.ok && r4.line.files.length === 1);
  db.failOn['hub_chat_lines:insert'] = true; var c2 = await upload(db, DANA, 'later.jpg'); var r5 = await door(db, DANA, { action: 'say', id: C1, text: 'three', key: key(32), files: [c2] }); db.failOn = {}; var r6 = await door(db, DANA, { action: 'say', id: C1, text: 'three', key: key(32), files: [c2] });
  check('the message could not be saved: the same send again finds its record and goes through', r5.ok === false && r6.ok && r6.line.files.length === 1 && db.t.hub_loop_events.filter(function (e) { return e.kind === 'chat_file' && JSON.stringify(e.data).indexOf(c2.path) > 0; }).length === 1);
  db.failOn.sign = true; var r7 = await door(db, SAM, { action: 'open', id: C1 }); db.failOn = { 'hub_loop_events:select': true }; var r8 = await FS.withFiles(db, C1, db.t.hub_chat_lines); db.failOn = {};
  check('the files cannot be read right now: the messages come all the same, and say so', r7.ok && r7.lines[0].files_failed === true && !r7.lines[0].files && r8[0].files_failed === true && !('send_key' in r8[0]));
  var made = await door(db, DANA, { action: 'start', people: [LEE], text: '', subject: 'Damage', key: key(40), files: [await upload(db, DANA, 'damage.jpg')] }); var opened = await door(db, LEE, { action: 'open', id: made.id });
  check('a new conversation can start with only a photo', made.ok && opened.ok && opened.lines[0].files.length === 1, [made, opened]);
  var before = db.signed; await CS.sayInChat(db, DANA, C1, 'I typed 📎 myself', ENV, Date.now(), { key: key(41) }); var plain = await CS.sayInChat(db, DANA, C1, 'only words', ENV, Date.now(), {}); var op = await CS.openChat(db, SAM, C1);
  var typed = op.lines.filter(function (l) { return /myself/.test(l.body); })[0];
  check('a paper clip that somebody typed, and messages without a key, stay as they were', typed && !typed.files && !typed.files_failed && plain.ok && op.lines[op.lines.length - 1].body === 'only words' && !op.lines[op.lines.length - 1].files);
  db.t.hub_chat_lines = db.t.hub_chat_lines.filter(function (l) { return !/📎/.test(l.body); }); before = db.signed; await CS.openChat(db, SAM, C1); var ev = db.order.length;
  check('a conversation without files asks nothing extra', db.signed === before && ev === db.order.length);
  var li = await door(db, SAM, { action: 'list' });
  check('the list and the message box carry the file name, never a link', JSON.stringify(li).indexOf('store.example') < 0 && li.ok);
  check('the phone still says only who wrote', !/file|photo|📎/i.test(JSON.stringify(CH.chatPush(C1, 'Dana', { line: 1 }))));

  console.log('3. the screen');
  var put = 0; var putAnswers = []; UI.setPutForTests(async function (place, f) { put++; var x = putAnswers.length ? putAnswers.shift() : true; if (typeof x === 'function') { x = await x(); } if (x) { DB.objects[place.path] = { size: f.size, mimetype: f.type }; } return x; });
  await fresh(); HC.openChatHere(C1); await settle(); await later(1000);
  check('+ Photo and + File stand under the text box', !!all('add-photo')[0] && !!all('add-file')[0] && /\+ Photo/.test(say('add-photo')) && /\+ File/.test(say('add-file')) && all('send')[0].props.disabled === true);
  await pick([raw('image.jpg')]);
  check('a photo is picked: it goes up at once and Send opens, without words', tray().join() === 'ready' && all('send')[0].props.disabled === false && put === 1, tray());
  await press('send'); await later(500);
  check('Send: the message shows with its photo, and the tray is empty', says().length === 1 && says()[0].files.length === 1 && says()[0].text === '' && all('line-file').length === 1 && tray().length === 0 && DB.t.hub_chat_lines.length === 1, calls);
  await type('text', 'the damage'); await pick([raw('image.jpg', 'image/jpeg', 5000), raw('report.pdf', 'application/pdf')], 'file'); await press('send'); await later(6000);
  check('words with two files: one message; its words show without the names twice', DB.t.hub_chat_lines.length === 2 && all('line-mine').length === 2 && all('line-file').length === 3 && /the damage/.test(words(all('line-mine')[1])) && words(all('line-mine')[1]).split('report.pdf').length === 2, words(all('line-mine')[1]));
  putAnswers = [false]; await pick([raw('bad.jpg')]);
  check('it did not go up: it says so in red, Send stays shut, Try again is there', tray().join() === 'failed' && all('send')[0].props.disabled === true && !!all('tray-again')[0]);
  await type('text', 'words'); check('also with words typed: nothing is sent without its file silently', all('send')[0].props.disabled === true);
  await press('tray-again'); for (var w = 0; w < 5; w++) { await settle(); } check('Try again: it goes up and Send opens', tray().join() === 'ready' && all('send')[0].props.disabled === false);
  await press('tray-remove'); check('Remove takes it out, the words stay', tray().length === 0 && all('text')[0].props.value === 'words' && all('send')[0].props.disabled === false);
  await type('text', ''); await pick([raw('x.exe', 'application/octet-stream')], 'file');
  check('a program: said at once, no Try again, nothing goes up', tray().join() === 'failed' && !all('tray-again')[0] && /Programs/.test(say('tray')), say('tray'));
  await press('tray-remove'); await pick(Array(12).fill(0).map(function (x, k) { return raw('p' + k + '.jpg'); }));
  check('twelve photos: ten are taken, and it says so', tray().length === 10 && /At most 10/.test(say('tray')));
  for (w = 0; w < 10; w++) { await press('tray-remove'); }
  var letGo = null; putAnswers = [function () { return new Promise(function (ok) { letGo = ok; }); }]; await pick([raw('slow.jpg')]);
  check('while it goes up: Uploading, and Send waits', tray().join() === 'up' && /Uploading/.test(say('tray')) && all('send')[0].props.disabled === true);
  await press('tray-remove'); letGo(true); for (w = 0; w < 5; w++) { await settle(); } check('removed while it went up: it does not come back', tray().length === 0);

  // a send whose answer was lost
  await fresh(); HC.openChatHere(C1); await settle(); await later(1000); await pick([raw('image.jpg')]); await type('text', 'look');
  hold = { action: 'say', go: function (b) { hold = null; return door(DB, DANA, b).then(function () { throw new Error('the answer was lost'); }); } };
  await press('send'); await later(200); var stay = tray().length; await later(12000);
  check('the answer was lost but the message was saved: it shows once, and the words and the file leave the box', DB.t.hub_chat_lines.length === 1 && all('line-mine').length === 1 && all('line-file').length === 1 && tray().length === 0 && all('text')[0].props.value === '' && !all('error')[0], [stay, tray(), all('text')[0].props.value]);
  // a send that really failed
  await fresh(); HC.openChatHere(C1); await settle(); await later(1000); await pick([raw('image.jpg')]); await type('text', 'look');
  hold = { action: 'say', go: function () { hold = null; return Promise.resolve({ ok: false, why: 'write', error: 'Nothing was sent: try again.' }); } }; await press('send'); await settle();
  var k1 = says()[0].key; check('a send that failed: words and file are still there, with the reason', tray().join() === 'ready' && all('text')[0].props.value === 'look' && /Nothing was sent/.test(say('error')));
  await press('send'); await later(500); check('Send again: the same send, one message', says()[1].key === k1 && DB.t.hub_chat_lines.length === 1 && tray().length === 0);
  // failed, then another photo with the same name (every iPhone photo is "image.jpg")
  await pick([raw('image.jpg')]); hold = { action: 'say', go: function (b) { hold = null; return door(DB, DANA, b).then(function () { return { ok: false, why: 'read', error: 'Try again.' }; }); } }; await press('send'); await settle();
  await press('tray-remove'); await pick([raw('image.jpg', 'image/jpeg', 7777)]); await press('send'); await later(800); var sy = says();
  check('another photo with the same name is another message, never lost', sy.length === 4 && sy[3].key !== sy[2].key && sy[3].files[0].path !== sy[2].files[0].path && DB.t.hub_chat_lines.length === 3, sy);
  // the same person sends another photo with the same name from another device while this one failed
  await fresh(); HC.openChatHere(C1); await settle(); await later(1000); await pick([raw('image.jpg', 'image/jpeg', 5001)]);
  hold = { action: 'say', go: function () { hold = null; return Promise.resolve({ ok: false, why: 'write', error: 'Nothing was sent: try again.' }); } }; await press('send'); await settle();
  var other = await upload(DB, DANA, 'image.jpg', { size: 9009 }); await door(DB, DANA, { action: 'say', id: C1, text: '', key: key(90), files: [other] }); await later(15000);
  check('another photo with the same name came from my other device: the one that failed stays in the tray', all('line-mine').length === 1 && tray().join() === 'ready' && /Nothing was sent/.test(say('error') || ''), [tray(), say('error')]);
  await press('send'); await later(500); check('and it is sent when Send is pressed', DB.t.hub_chat_lines.length === 2 && tray().length === 0);
  // the tray belongs to its conversation
  await fresh(); DB.t.hub_chats.push(Object.assign({}, DB.t.hub_chats[0], { id: '44444444-4444-4444-8444-444444444444', people: [DANA, LEE], people_key: 'x', subject: 'Paper' })); HC.openChatHere(C1); await settle(); await later(1000); await pick([raw('for sam.jpg')]);
  HC.openChatHere('44444444-4444-4444-8444-444444444444'); await settle(); await later(500); var there = tray().length; HC.openChatHere(C1); await settle(); await later(500);
  check('a file that was not sent stays with its own conversation, and never goes to another', there === 0 && tray().length === 1);
  hold = { action: 'say', go: function () { hold = null; return Promise.resolve({ ok: false, why: 'write', error: 'Nothing was sent.' }); } }; await press('send'); await settle(); await press('to-list'); await settle();
  check('only a file, and the send failed: Messages says on top that it was not sent', /was not sent/.test(say('not-sent') || ''), say('not-sent')); await press('not-sent-open'); await later(500); check('and opening it brings the file back', tray().length === 1 && all('text')[0].props.value === '');
  // a new conversation
  await fresh(); HC.openChatsPanel(); await settle(); await press('new'); await press('choose-people'); all('pick')[0].props.children[0].props.onChange(); await settle(); await press('people-done'); await type('new-subject', 'Damage'); check('a new conversation needs words or a file', all('start')[0].props.disabled === true);
  await pick([raw('damage.jpg')]); check('with a photo it can start', all('start')[0].props.disabled === false); await press('start'); await later(800);
  check('it starts with the photo in it', calls.some(function (c) { return c.action === 'start' && c.files.length === 1; }) && all('line-file').length === 1 && tray().length === 0);
  // a screenshot pasted while the conversation is being started
  await fresh(); HC.openChatsPanel(); await settle(); await press('new'); await press('choose-people'); all('pick')[0].props.children[0].props.onChange(); await settle(); await press('people-done'); await type('new-subject', 'Quick'); await type('new-text', 'Hello');
  var goOn = null; hold = { action: 'start', go: function (b) { hold = null; return new Promise(function (r) { goOn = function () { r(door(DB, DANA, b)); }; }); } }; await press('start');
  all('new-text')[0].props.onPaste({ clipboardData: { files: [raw('image.png', 'image/png')], getData: function () { return ''; } }, preventDefault: function () {} }); for (w = 0; w < 5; w++) { await settle(); } goOn(); await later(800);
  check('a picture pasted while a conversation starts stays with that conversation', tray().join() === 'ready' && !!all('text')[0], tray()); await press('to-list'); await press('new'); check('and never waits in the next new one', tray().length === 0);
  await fresh(); await door(DB, DANA, { action: 'say', id: C1, text: 'with a photo', key: key(91), files: [await upload(DB, DANA, 'image.jpg')] }); HC.openChatHere(C1); await settle(); await later(1000);
  // the links
  var opens = function () { return calls.filter(function (c) { return c.action === 'open'; }).length; }; var o0 = opens(); await later(5 * 60000); var o5 = opens(); var src0 = all('file-open')[0].props.href; ends = 12 * 60000;
  await press('to-list'); HC.openChatHere(C1); await settle(); await later(1000); src0 = all('file-open')[0].props.href; var o6 = opens(); await later(5 * 60000 + 5000); var o11 = opens(); ends = 0;
  check('links that last are left alone; links that end soon are taken new, once each time', o5 === o0 && o11 - o6 === 2 && all('file-open')[0].props.href !== src0, [o0, o5, o6, o11]);
  // the clock of this computer is wrong by three hours: the links still count from when they came
  var F2 = F.linksCame({ lines: [{ id: 1, files: [{ lasts: 7200 }] }, { id: 2 }], line: { id: 3, files: [{ lasts: 7200 }] } }, 5e12); check('links count from when they came, by this computer\'s own clock', !F.linksEnding(F2.lines, 5e12 + 60000) && F.linksEnding(F2.lines, 5e12 + 115 * 60000) && F2.line.files[0].until === 5e12 + 7200000 && F.linksCame(null, 1) === null);
  // paste
  var stopped = 0; var paste = function (files, text) { return { clipboardData: { files: files, getData: function () { return text; } }, preventDefault: function () { stopped++; } }; };
  check('a copied picture is pasted as a file; copied words or cells stay words', UI.pastedFiles(paste([raw('image.png')], '')).length === 1 && stopped === 1 && UI.pastedFiles(paste([raw('image.png')], 'A1\tB1')) === null && UI.pastedFiles(paste([], '')) === null && stopped === 1);
  check('the words of an agreement made from a message leave the file names out', /line \? wordsOfLine\(line\)/.test(rd('src/components/HubChats.jsx')));
  check('What\'s New and the runner list know it', /AKK/.test(rd('src/components/WhatsNewWidget.jsx')) && /test-chat-files\.js/.test(rd('scripts/run-accounting-bank-regression.js')));
  check('server files keep to plain var and joined strings', ['src/lib/chat-files.js', 'src/lib/chat-files-server.js'].map(rd).every(function (t) { return !/=>/.test(t.replace(/\/\/[^\n]*/g, '')) && !/`/.test(t) && !/^\s*(const|let) /m.test(t); }));
  finished = true; console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exitCode = fail ? 1 : 0; process.exit();
})().catch(function (e) { console.log('STOPPED: ' + (e && e.stack)); process.exit(1); });

// Training videos (Max, 30 Dec 2026: "I need to have videos that it can be sorted and filtered out and organized ... make sure
// that there's enough capacity to hold videos"). RUNS the real rules, the real /api/training route and the real video stream on an
// in-memory fake database + fake file store (invented names and titles only — the repo is public), sign-in and permissions stubbed:
//   1  a video plays to the end the way a browser asks for it: many short pieces, past 10 minutes, after a long pause, jumping ahead
//   2  every piece checks the person again: switched off, made inactive, or the item archived → the next piece is refused
//   3  a run-out link: the player asks again ("resume"), carries on from the same byte, and that is not a new line in the record
//   4  All / Videos / Documents / Links, the counts and the four sort orders; "In the same folder"; "Add a video here" keeps the folder
//   5  the warning before a video that will not play, the browser check itself, the storage line (super admin only), the Vault button
var path = require('path'); var Module = require('module'); var fs = require('fs'); var crypto = require('crypto');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
require('sucrase/register');
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).slice(0, 600))); }
console.log('Training videos');

// ---------- stubs: sign-in and permissions answer for the person asked about ----------
var origResolve = Module._resolveFilename;
var bvPath = path.join(root, 'src/lib/bank-visibility.js'); var spPath = path.join(root, 'src/lib/server-permissions.js');
var stub = { bv: path.join(__dirname, '.tvid-bv-stub.js'), sp: path.join(__dirname, '.tvid-sp-stub.js'), sdk: path.join(__dirname, '.tvid-sdk-stub.js'), store: path.join(__dirname, '.tvid-store-stub.js'),
  hf: path.join(__dirname, '.tvid-hf-stub.js'), sb: path.join(__dirname, '.tvid-sb-stub.js') };
fs.writeFileSync(stub.store, 'module.exports = { createClient: function () { return global.__TV_DB; } };');
fs.writeFileSync(stub.bv, 'module.exports = { authorizeBankVisibility: function () { var w = global.__TV_WHO; if (!w) { var e = new Error("Sign in"); e.status = 401; return Promise.reject(e); } return Promise.resolve({ db: global.__TV_DB, profileId: w.id, isVerifiedSuperAdmin: w.role === "super_admin" }); } };');
fs.writeFileSync(stub.sp, 'module.exports = { loadUserPermissions: function (db, id) { var w = global.__TV_PEOPLE[id]; global.__TV_PERM_READS++; if (!w) { return Promise.resolve({ role: null, isSuperAdmin: false, mp: {}, deny: {} }); } return Promise.resolve({ role: w.role || "employee", isSuperAdmin: w.role === "super_admin", mp: w.on || {}, deny: {} }); } };');
fs.writeFileSync(stub.sdk, 'function A() { throw new Error("the real SDK must not be called in tests"); } A.BadRequestError = function () {}; module.exports = A; module.exports.default = A;');
fs.writeFileSync(stub.hf, 'module.exports = { hubFetch: function () { return Promise.reject(new Error("no network in tests")); } };');
fs.writeFileSync(stub.sb, 'module.exports = { supabase: { storage: { from: function () { return {}; } } } };');
global.__TV_PERM_READS = 0;
Module._resolveFilename = function (req, parent) {
  if (req === '@supabase/supabase-js') { return stub.store; }
  if (req === '@anthropic-ai/sdk') { return stub.sdk; }
  if (/lib\/hub-fetch$/.test(req)) { return stub.hf; }
  if (/lib\/supabase$/.test(req)) { return stub.sb; }
  var r = origResolve.apply(this, arguments);
  return r === bvPath ? stub.bv : r === spPath ? stub.sp : r;
};
function cleanup() { Object.keys(stub).forEach(function (k) { try { fs.unlinkSync(stub[k]); } catch (e) { /* gone */ } }); Module._resolveFilename = origResolve; }

// ---------- a tiny fake Supabase (tables + file store); nothing can be deleted ----------
function FakeDb() {
  var self = this;
  self.tables = { training_categories: [], training_items: [], training_events: [], users: [], vault_files: [] };
  self.files = {}; self.reads = 0;
  self.from = function (t) { return new Q(self, t); };
  self.storage = { from: function (bucket) { return {
    createSignedUploadUrl: function (p) { return Promise.resolve({ data: { path: p, token: 'tok-' + p }, error: null }); },
    list: function (folder, o) {
      var out = []; var pre = bucket + '/' + folder + '/'; var offset = o.offset || 0;
      Object.keys(self.files).sort().forEach(function (k) { if (k.indexOf(pre) === 0 && k.substring(pre.length).indexOf('/') < 0) { out.push({ name: k.substring(pre.length), metadata: { size: self.files[k].length } }); } });
      return Promise.resolve({ data: out.slice(offset, offset + (o.limit || 100)), error: null });
    },
    download: function (p) { self.reads++; var f = self.files[bucket + '/' + p]; return Promise.resolve(f ? { data: { arrayBuffer: function () { return Promise.resolve(f.buffer.slice(f.byteOffset, f.byteOffset + f.length)); } }, error: null } : { data: null, error: { message: 'not found' } }); },
    createSignedUrl: function (p, secs) { return Promise.resolve({ data: { signedUrl: 'https://store/sign/' + p + '?exp=' + secs }, error: null }); },
    remove: function () { throw new Error('nothing may be removed from the file store'); }
  }; } };
}
function Q(db, t) { this.db = db; this.t = t; this.f = []; this.op = 'select'; this.lim = null; this.one = null; this.cnt = false; this.ord = null; this.rng = null; }
Q.prototype.select = function (c, o) { if (o && o.head) { this.cnt = true; } return this; };
Q.prototype.insert = function (row) { this.op = 'insert'; this.row = row; return this; };
Q.prototype.update = function (row) { this.op = 'update'; this.row = row; return this; };
Q.prototype.delete = function () { throw new Error('nothing may be deleted (' + this.t + ')'); };
Q.prototype.eq = function (c, v) { this.f.push(function (r) { return r[c] === v; }); return this; };
Q.prototype.neq = function (c, v) { this.f.push(function (r) { return r[c] !== v; }); return this; };
Q.prototype.is = function (c, v) { this.f.push(function (r) { return (r[c] == null) === (v === null); }); return this; };
Q.prototype.not = function (c) { this.f.push(function (r) { return !(r[c] == null); }); return this; };
Q.prototype.in = function (c, list) { this.f.push(function (r) { return list.indexOf(r[c]) >= 0; }); return this; };
Q.prototype.ilike = function (c, pat) { var w = pat.replace(/%/g, '').toLowerCase(); this.f.push(function (r) { return String(r[c] || '').toLowerCase().indexOf(w) >= 0; }); return this; };
Q.prototype.contains = function (c, arr) { this.f.push(function (r) { return arr.every(function (a) { return (r[c] || []).indexOf(a) >= 0; }); }); return this; };
Q.prototype.or = function (expr) { var parts = expr.split(',').map(function (p) { return /^(\w+)\.eq\.(.+)$/.exec(p); }); this.f.push(function (r) { return parts.some(function (m) { return m && r[m[1]] === m[2]; }); }); return this; };
Q.prototype.order = function (c, o) { this.ord = this.ord || [c, o && o.ascending === false]; return this; };
Q.prototype.limit = function (n) { this.lim = n; return this; };
Q.prototype.range = function (a, b) { this.rng = [a, b]; return this; };
Q.prototype.maybeSingle = function () { this.one = 'maybe'; return this; };
Q.prototype.single = function () { this.one = 'single'; return this; };
Q.prototype.then = function (ok, bad) { return Promise.resolve().then(this.run.bind(this)).then(ok, bad); };
Q.prototype.run = function () {
  var rows = this.db.tables[this.t]; var self = this;
  if (!rows) { return { data: null, error: { code: '42P01', message: 'missing' } }; }
  function match(r) { return self.f.every(function (fn) { return fn(r); }); }
  if (this.op === 'insert') {
    var list = Array.isArray(this.row) ? this.row : [this.row];
    var made = list.map(function (r) { var row = Object.assign({ id: self.t === 'training_events' ? rows.length + 1 : crypto.randomUUID(), created_at: new Date().toISOString(), archived_at: null }, r); if (self.t === 'training_events') { row.at = new Date().toISOString(); } ['tags', 'audience'].forEach(function (k) { if (self.t === 'training_items' && !row[k]) { row[k] = []; } }); return row; });
    made.forEach(function (r) { rows.push(r); });
    return { data: this.one ? JSON.parse(JSON.stringify(made[0])) : made, error: null };
  }
  if (this.op === 'update') { var hit = rows.filter(match); hit.forEach(function (r) { Object.assign(r, JSON.parse(JSON.stringify(self.row))); }); return { data: this.one ? (hit[0] ? JSON.parse(JSON.stringify(hit[0])) : null) : hit, error: null }; }
  var out = rows.filter(match);
  if (this.cnt) { return { data: null, count: out.length, error: null }; }
  if (this.ord) { var c = this.ord[0], desc = this.ord[1]; out = out.slice().sort(function (a, b) { return (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (desc ? -1 : 1); }); }
  if (this.rng) { out = out.slice(this.rng[0], this.rng[1] + 1); }
  if (this.lim) { out = out.slice(0, this.lim); }
  out = JSON.parse(JSON.stringify(out));
  if (this.one) { return { data: out[0] || null, error: null }; }
  return { data: out, error: null };
};

(async function () {
  var realNow = Date.now;
  try {
    var L = require(path.join(root, 'src/lib/training-library.js'));
    var PARTS = require(path.join(root, 'src/lib/training-parts-server.js'));

    // ---------- 4. the pure rules ----------
    var it = function (x) { return Object.assign({ kind: 'file', created_at: '2026-12-01T10:00:00Z' }, x); };
    var sample = [it({ id: 'a', title: 'Banana handling', mime_type: 'video/mp4', file_name: 'a.mp4', size_bytes: 900, created_at: '2026-12-20T10:00:00Z' }),
      it({ id: 'b', title: 'apple rules', mime_type: 'application/pdf', file_name: 'b.pdf', size_bytes: 50, created_at: '2026-12-25T10:00:00Z' }),
      it({ id: 'c', kind: 'link', title: 'Cherry walk', link_url: 'https://example.com', created_at: '2026-12-05T10:00:00Z' }),
      it({ id: 'd', title: 'Dock sounds', mime_type: 'audio/mpeg', file_name: 'd.mp3', size_bytes: 300, created_at: '2026-12-10T10:00:00Z' }),
      it({ id: 'e', title: 'Old deck', mime_type: '', file_name: 'e.pptx', size_bytes: 5000, created_at: '2026-11-01T10:00:00Z' })];
    var kc = L.kindCounts(sample);
    check('kinds: a video and a sound file are Videos, a PDF and slides Documents, a link a Link; counts add up', kc.all === 5 && kc.video === 2 && kc.doc === 2 && kc.link === 1, kc);
    check('filter: Videos / Documents / Links / All', L.byKind(sample, 'video').map(function (x) { return x.id; }).join('') === 'ad' && L.byKind(sample, 'doc').map(function (x) { return x.id; }).join('') === 'be' && L.byKind(sample, 'link').length === 1 && L.byKind(sample, 'all').length === 5);
    var ids = function (how) { return L.sortItems(sample, how).map(function (x) { return x.id; }).join(''); };
    check('sort: newest first', ids('newest') === 'badce', ids('newest'));
    check('sort: oldest first', ids('oldest') === 'ecdab', ids('oldest'));
    check('sort: name A to Z, capitals ignored', ids('name') === 'bacde', ids('name'));
    check('sort: biggest first (a link has no size, so it is last)', ids('biggest') === 'eadbc', ids('biggest'));
    check('sorting never changes the list it was given', sample.map(function (x) { return x.id; }).join('') === 'abcde');
    var folder = [{ id: '1', title: 'Rules', category_id: 'C', subcategory_id: 'S', mime_type: 'application/pdf', file_name: 'r.pdf' },
      { id: '2', title: 'Part 2', category_id: 'C', subcategory_id: 'S', mime_type: 'video/mp4', file_name: '2.mp4' },
      { id: '3', title: 'Part 1', category_id: 'C', subcategory_id: 'S', mime_type: 'video/mp4', file_name: '1.mp4' },
      { id: '4', title: 'Same category, other folder', category_id: 'C', subcategory_id: null, mime_type: 'application/pdf' },
      { id: '5', title: 'Elsewhere', category_id: 'X', subcategory_id: 'S', mime_type: 'video/mp4' }];
    var near = L.sameFolder(folder[0], folder);
    check('same folder: the file shows its videos (videos first, by name), not itself, not other folders', near.map(function (x) { return x.id; }).join('') === '32', near);
    check('same folder: an item filed in a category without subcategory sits with the others like it only', L.sameFolder(folder[3], folder.concat([{ id: '6', title: 'x', category_id: 'C', subcategory_id: null }])).map(function (x) { return x.id; }).join('') === '6');
    check('same folder: an unfiled item has no folder', L.sameFolder({ id: '9' }, folder).length === 0);
    var w1 = L.videoWarning('Shift.avi', 'video/x-msvideo', null);
    var w2 = L.videoWarning('IMG_0412.mov', 'video/quicktime', { playable: false, seconds: 61 });
    check('warning: an .avi / .mkv is named and the fix given, before any check (no iPhone tip for an .avi)', /Shift\.avi \(AVI\) will not play/.test(w1) && /HandBrake/.test(w1) && !/Most Compatible/.test(w1) && /still upload/.test(w1) && /Download/.test(w1) && /will not play/.test(L.videoWarning('Talk.MKV', '', null)), w1);
    check('warning: a .mov the browser cannot show is called an iPhone video (HEVC), with the iPhone camera setting for next time', /iPhone video \(HEVC\)/.test(w2) && /Windows/.test(w2) && /Settings → Camera → Formats → Most Compatible/.test(w2), w2);
    check('no warning: a video that plays, a check that could not tell, or not a video', L.videoWarning('a.mp4', 'video/mp4', { playable: true }) === null && L.videoWarning('a.mov', 'video/quicktime', { playable: null }) === null && L.videoWarning('a.pdf', 'application/pdf', { playable: false }) === null);
    check('length in words', L.minutesLabel(42) === '42 sec' && L.minutesLabel(600) === '10 min' && L.minutesLabel(4000) === '1 h 7 min' && L.minutesLabel(null) === '');
    var line = L.storageLine({ training_bytes: 3 * 1073741824, training_files: 12, vault_bytes: 536870912, vault_files: 4, plan_bytes: 100 * 1073741824 });
    check('storage line: library, Vault, together, of the 100 GB, and where the exact total is', /Training library 3\.00 GB \(12 files\)/.test(line) && /Vault 512\.0 MB/.test(line) && /Training library 4\.4 MB/.test(L.storageLine({ training_bytes: 4.4 * 1048576, training_files: 10, plan_bytes: 100 * 1073741824 })) && /together 3\.50 GB of the 100 GB/.test(line) && /Supabase → Usage/.test(line), line);
    check('storage line: nothing when the numbers could not be read', L.storageLine(null) === '' && L.storageLine({ training_bytes: null }) === '');

    // ---------- 5. the browser check (a fake document with a scripted <video>) ----------
    var VC = require(path.join(root, 'src/lib/training-video-check.js'));
    function fakeDoc(script) {
      var revoked = [];
      var doc = { createElement: function () { var v = { removeAttribute: function () {}, load: function () {} }; Object.defineProperty(v, 'src', { set: function () { setTimeout(function () { script(v); }, 1); } }); return v; } };
      var url = { createObjectURL: function () { return 'blob:x'; }, revokeObjectURL: function (u) { revoked.push(u); } };
      return { doc: doc, url: url, revoked: revoked };
    }
    var good = fakeDoc(function (v) { v.duration = 754; v.videoWidth = 1280; v.onloadedmetadata(); v.onloadeddata(); });
    var r1 = await VC.checkVideoInBrowser({ name: 'a.mp4' }, good.doc, good.url, 500);
    check('browser check: a video with a picture plays; its length is read; the file is let go', r1.playable === true && r1.seconds === 754 && good.revoked.length === 1, r1);
    var hevc = fakeDoc(function (v) { v.duration = 61; v.videoWidth = 0; v.onloadedmetadata(); });
    var r2 = await VC.checkVideoInBrowser({ name: 'IMG.mov' }, hevc.doc, hevc.url, 500);
    check('browser check: sound but no picture (HEVC on Windows) = will not play', r2.playable === false && r2.seconds === 61, r2);
    var broken = fakeDoc(function (v) { v.onerror(); });
    check('browser check: an error = will not play', (await VC.checkVideoInBrowser({ name: 'x.mkv' }, broken.doc, broken.url, 500)).playable === false);
    var silent = fakeDoc(function () { /* the browser says nothing */ });
    check('browser check: no answer in time = could not tell (no warning)', (await VC.checkVideoInBrowser({ name: 'x.mp4' }, silent.doc, silent.url, 30)).playable === null);
    check('browser check: without a browser it never throws', (await VC.checkVideoInBrowser({ name: 'x.mp4' }, null, null)).playable === null);

    // ---------- the real route on a fake library ----------
    var db = new FakeDb(); global.__TV_DB = db;
    var BOSS = { id: crypto.randomUUID(), role: 'super_admin' };
    var WORKER = { id: crypto.randomUUID(), role: 'employee', on: {} };
    var TRAINER = { id: crypto.randomUUID(), role: 'employee', on: { 'training.upload': true } };
    var KEEPER = { id: crypto.randomUUID(), role: 'employee', on: { 'training.manage': true } };
    var BOOKS = { id: crypto.randomUUID(), role: 'accountant', on: {} };
    global.__TV_PEOPLE = {}; [BOSS, WORKER, TRAINER, KEEPER, BOOKS].forEach(function (p) { global.__TV_PEOPLE[p.id] = p; db.tables.users.push({ id: p.id, name: 'Person ' + p.role, active: true }); });
    var CAT = crypto.randomUUID(), SUB = crypto.randomUUID(), CAT2 = crypto.randomUUID(), OLD = crypto.randomUUID();
    db.tables.training_categories.push({ id: CAT, name: 'Warehouse & logistics', parent_id: null, sort_order: 20, archived_at: null }, { id: SUB, name: 'Forklift', parent_id: CAT, sort_order: 0, archived_at: null },
      { id: CAT2, name: 'Safety', parent_id: null, sort_order: 80, archived_at: null }, { id: OLD, name: 'Old', parent_id: null, sort_order: 90, archived_at: '2026-12-01T00:00:00Z' });
    var S = require(path.join(root, 'src/lib/training-library-server.js'));
    S.setTrainingAICallForTests(function () { return Promise.resolve({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({
      title: 'Forklift basics, part 2', summary: 'Turning and parking.', category: 'Safety', category_is_new: false, subcategory: '', tags: ['forklift'], audience: ['Warehouse'], level: 'beginner', search_digest: 'forklift turning', could_read_content: false }) }] }); });
    var route = require(path.join(root, 'src/app/api/training/route.js'));
    function post(who, body) { global.__TV_WHO = who; return route.POST(new Request('https://hub.test/api/training', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer a.b.c' }, body: JSON.stringify(body) })).then(function (r) { return r.json().then(function (j) { j.__status = r.status; return j; }); }); }
    function get(who, qs) { global.__TV_WHO = who; return route.GET(new Request('https://hub.test/api/training?' + qs, { headers: { authorization: 'Bearer a.b.c' } })).then(function (r) { return r.json().then(function (j) { j.__status = r.status; return j; }); }); }
    function piece(url, range) { global.__TV_WHO = null; return route.GET(new Request(new URL(url, 'https://hub.test'), { headers: range ? { Range: range } : {} })); }

    // an invented 40 MB video in 7 parts, each part a different byte so order mistakes show
    var W = L.TRAINING_PART_BYTES; var SIZE = W * 6 + 12345;
    var vid = 'parts-v1/' + TRAINER.id + '/' + crypto.randomUUID() + '/' + SIZE;
    var whole = Buffer.alloc(SIZE); for (var i = 0; i * W < SIZE; i++) { whole.fill(i + 1, i * W, Math.min(SIZE, (i + 1) * W)); db.files['training-library/' + vid + '/' + String(i).padStart(12, '0')] = whole.subarray(i * W, Math.min(SIZE, (i + 1) * W)); }
    whole.write('MIDDLE', Math.floor(SIZE / 2)); db.files['training-library/' + vid + '/' + String(Math.floor(Math.floor(SIZE / 2) / W)).padStart(12, '0')] = whole.subarray(Math.floor(Math.floor(SIZE / 2) / W) * W, Math.min(SIZE, (Math.floor(Math.floor(SIZE / 2) / W) + 1) * W));
    var video = { id: crypto.randomUUID(), kind: 'file', title: 'Forklift basics, part 1', category_id: CAT, subcategory_id: SUB, storage_bucket: 'training-library', storage_path: vid, file_name: 'forklift-basics-1.mp4', mime_type: 'video/mp4', size_bytes: SIZE,
      tags: [], audience: ['Warehouse'], level: 'beginner', ai_status: 'done', reviewed_at: '2026-12-29T00:00:00Z', created_by: TRAINER.id, created_at: '2026-12-29T10:00:00Z', archived_at: null };
    var rulesPdf = { id: crypto.randomUUID(), kind: 'file', title: 'Forklift safety rules', category_id: CAT, subcategory_id: SUB, storage_bucket: 'training-library', storage_path: 'u/x/rules.pdf', file_name: 'rules.pdf', mime_type: 'application/pdf', size_bytes: 2000000,
      tags: [], audience: [], ai_status: 'done', reviewed_at: '2026-12-20T00:00:00Z', created_by: BOSS.id, created_at: '2026-12-20T10:00:00Z', archived_at: null };
    db.tables.training_items.push(video, rulesPdf);
    db.tables.vault_files.push({ id: crypto.randomUUID(), size_bytes: 3000000 }, { id: crypto.randomUUID(), size_bytes: 1000000 });

    // ---------- 1. plays to the end, the way a browser asks ----------
    var cap = await post(WORKER, { action: 'open', id: video.id });
    check('open: a video gets an inline player link made for this person, good for 4 hours', cap.ok && cap.inline && cap.expires_in === 4 * 3600 && /view=file&ticket=/.test(cap.url), cap);
    check('open: the open is written to the training record once', db.tables.training_events.filter(function (e) { return e.action === 'open' && e.item_id === video.id; }).length === 1);
    var probe = await piece(cap.url, 'bytes=0-1');
    check('the player\'s first probe (bytes=0-1, as Safari / iPhone sends) gets exactly 2 bytes', probe.status === 206 && probe.headers.get('Content-Range') === 'bytes 0-1/' + SIZE && (await probe.arrayBuffer()).byteLength === 2);
    var got = Buffer.alloc(SIZE); var pos = 0; var answers = 0; var biggest = 0; var permBefore = global.__TV_PERM_READS;
    var clock = 0; Date.now = function () { return realNow() + clock; };
    while (pos < SIZE) {
      if (answers === 2) { clock += 11 * 60 * 1000; }      // past the old 10 minutes
      if (answers === 4) { clock += 2 * 60 * 60 * 1000; }  // paused for 2 hours
      var resp = await piece(cap.url, 'bytes=' + pos + '-');
      if (resp.status !== 206) { break; }
      var m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(resp.headers.get('Content-Range') || '');
      var buf = Buffer.from(await resp.arrayBuffer());
      if (!m || Number(m[1]) !== pos || buf.length !== Number(m[2]) - Number(m[1]) + 1) { break; }
      buf.copy(got, pos); pos += buf.length; answers++; biggest = Math.max(biggest, buf.length);
    }
    check('plays to the end: every byte arrives in order, also past 10 minutes and after a 2-hour pause', pos === SIZE && got.equals(whole), { pos: pos, size: SIZE, answers: answers });
    check('each answer is short (at most 2 parts = 12 MB), so no answer runs into the server time limit', biggest <= 2 * W && answers >= 4, { biggest: biggest, answers: answers });
    check('every piece checked the person again on the server', global.__TV_PERM_READS - permBefore >= answers, { reads: global.__TV_PERM_READS - permBefore, answers: answers });
    var jump = Math.floor(SIZE / 2);
    var seek = await piece(cap.url, 'bytes=' + jump + '-');
    var sb = Buffer.from(await seek.arrayBuffer());
    check('jumping ahead to the middle answers from that byte, with the right bytes', seek.status === 206 && sb.subarray(0, 6).toString() === 'MIDDLE' && sb.length <= 2 * W);
    var tail = await piece(cap.url, 'bytes=-100');
    check('the end of the file (players read it for the length) comes back exactly', tail.status === 206 && Buffer.from(await tail.arrayBuffer()).equals(whole.subarray(SIZE - 100)));
    var head = await route.GET(new Request(new URL(cap.url, 'https://hub.test'), { method: 'HEAD' }));
    check('HEAD answers the size without sending the file', head.status === 200 && head.headers.get('Content-Length') === String(SIZE) && head.headers.get('Accept-Ranges') === 'bytes');
    var dl = await post(WORKER, { action: 'open', id: video.id, download: true });
    var full = await piece(dl.url);
    var n = 0; var rd = full.body.getReader(); var x; while (!(x = await rd.read()).done) { n += x.value.byteLength; }
    check('a download (no range asked) still delivers the whole file as an attachment', full.status === 200 && n === SIZE && /^attachment;/.test(full.headers.get('Content-Disposition')));
    check('a tampered link is refused', (await piece(cap.url.replace('ticket=', 'ticket=x'), 'bytes=0-')).status === 403);

    // ---------- 2. every piece checks the person again ----------
    WORKER.on = { 'training.hidden': true };
    var off = await piece(cap.url, 'bytes=0-');
    check('switched off ("Hide the library") while watching → the next piece is refused', off.status === 403 && /no longer open/.test(await off.text()));
    WORKER.on = {};
    check('switched back on → it plays again', (await piece(cap.url, 'bytes=0-')).status === 206);
    db.tables.users.filter(function (u) { return u.id === WORKER.id; })[0].active = false;
    check('made inactive while watching → refused', (await piece(cap.url, 'bytes=0-')).status === 403);
    db.tables.users.filter(function (u) { return u.id === WORKER.id; })[0].active = true;
    var kcap = await post(KEEPER, { action: 'open', id: video.id });
    await post(BOSS, { action: 'archive', id: video.id, reason: 'replaced' });
    check('the item archived while a team member watches → refused', (await piece(cap.url, 'bytes=0-')).status === 403);
    check('…a person with Training: Manage may still play an archived item (as with Open)', (await piece(kcap.url, 'bytes=0-')).status === 206);
    await post(BOSS, { action: 'restore', id: video.id });
    check('restored → plays again', (await piece(cap.url, 'bytes=0-')).status === 206);
    var bcap = await post(BOOKS, { action: 'open', id: video.id });
    check('an accountant gets no link at all', !bcap.ok && bcap.__status === 403);
    var forged = await piece(cap.url.replace(/ticket=[^.]+/, 'ticket=' + Buffer.from(JSON.stringify({ path: vid, name: 'x', mime: 'video/mp4', expires: realNow() + 9e9, id: video.id, uid: BOSS.id })).toString('base64url')), 'bytes=0-');
    check('a link made for someone else cannot be rewritten to another person (the signature breaks)', forged.status === 403);

    // ---------- 3. a run-out link: carry on from the same byte, no new record line ----------
    clock += 5 * 60 * 60 * 1000;
    var dead = await piece(cap.url, 'bytes=' + jump + '-');
    check('after 4 hours the old link is refused', dead.status === 403);
    var opensBefore = db.tables.training_events.filter(function (e) { return e.action === 'open'; }).length;
    var again = await post(WORKER, { action: 'open', id: video.id, resume: true });
    var cont = await piece(again.url, 'bytes=' + jump + '-');
    check('the player asks again (resume) and carries on from the same byte', again.ok && cont.status === 206 && Buffer.from(await cont.arrayBuffer()).subarray(0, 6).toString() === 'MIDDLE');
    check('carrying on is not a new line in the training record', db.tables.training_events.filter(function (e) { return e.action === 'open'; }).length === opensBefore);
    WORKER.on = { 'training.hidden': true };
    check('…and asking again is refused once the person is switched off', (await post(WORKER, { action: 'open', id: video.id, resume: true })).__status === 403);
    WORKER.on = {};
    Date.now = realNow;
    var ticket = JSON.parse(Buffer.from(cap.url.split('ticket=')[1].split('.')[0], 'base64url').toString());
    check('the link holds the item and the person (signed), never a key', ticket.id === video.id && ticket.uid === WORKER.id && !/service-key/.test(cap.url));
    var oldStyle = PARTS.trainingPartsLink(video, true);
    check('a link made without a person (older code) still dies after 10 minutes', oldStyle.ok && oldStyle.expires_in === 600);

    // ---------- 4. library: folder list, storage line for the super admin only ----------
    var lib = await get(WORKER, 'view=library');
    check('library: every live, filed item comes as a light folder list (for "In the same folder")', lib.ok && lib.folder_items.length === 2 && lib.folder_items.every(function (f) { return f.id && f.title && f.category_id && !('content_text' in f) && !('storage_path' in f); }), lib.folder_items);
    check('library: a team member does not get the storage numbers', lib.storage === null);
    var blib = await get(BOSS, 'view=library');
    check('library: the super admin gets them (library and Vault sizes, 100 GB plan)', blib.storage && blib.storage.training_bytes === SIZE + 2000000 && blib.storage.training_files === 2 && blib.storage.vault_bytes === 4000000 && blib.storage.plan_bytes === 100 * 1073741824, blib.storage);

    // ---------- 4. "Add a video here": the folder is kept ----------
    var st = await post(TRAINER, { action: 'upload_start', file_name: 'part2.mp4' });
    db.files['training-library/' + st.path] = Buffer.from('tiny invented video');
    var fin = await post(TRAINER, { action: 'upload_finish', path: st.path, file_name: 'part2.mp4', mime_type: 'video/mp4', size_bytes: 19, note: 'turning and parking', folder_category_id: CAT, folder_subcategory_id: SUB });
    check('upload into a picked folder: filed there at once, still waiting for the AI and a person', fin.ok && fin.item.category_id === CAT && fin.item.subcategory_id === SUB && fin.item.ai_status === 'pending' && !fin.item.reviewed_at, fin);
    var an = await post(TRAINER, { action: 'analyze', id: fin.item.id });
    var row = db.tables.training_items.filter(function (x) { return x.id === fin.item.id; })[0];
    check('the AI fills title and summary but keeps the folder (it wanted Safety)', an.ok && row.title === 'Forklift basics, part 2' && row.category_id === CAT && row.subcategory_id === SUB && an.suggestion.category_id === CAT && an.suggestion.kept_folder === true, { row: row, s: an.suggestion });
    var hist = db.tables.training_events.filter(function (e) { return e.item_id === fin.item.id && e.action === 'ai_filed'; })[0];
    check('the history keeps what the AI itself picked', hist && hist.details.kept_folder === true && hist.details.suggestion.category_id === CAT2, hist && hist.details);
    var again2 = await post(TRAINER, { action: 'analyze', id: fin.item.id });
    check('asking the AI again (still not checked by a person) may move it: the person decides on Save', again2.ok && again2.suggestion.category_id === CAT2);
    var bad1 = await post(TRAINER, { action: 'upload_finish', path: st.path, file_name: 'p.mp4', size_bytes: 19, folder_category_id: OLD });
    var bad2 = await post(TRAINER, { action: 'add_link', url: 'https://example.com/v', folder_category_id: CAT2, folder_subcategory_id: SUB });
    var bad3 = await post(TRAINER, { action: 'add_link', url: 'https://example.com/v', folder_category_id: SUB });
    check('a folder that is archived, a subcategory under another category, or a subcategory given as the category is refused', bad1.__status === 409 && bad2.__status === 409 && bad3.__status === 409, [bad1, bad2, bad3]);
    var lk = await post(TRAINER, { action: 'add_link', url: 'https://example.com/forklift-video', note: 'part 3', folder_category_id: CAT, folder_subcategory_id: SUB });
    check('a link can go into the folder too', lk.ok && lk.item.category_id === CAT && lk.item.subcategory_id === SUB);
    check('without "Training: Upload" nothing can be added to a folder', (await post(WORKER, { action: 'add_link', url: 'https://example.com/x', folder_category_id: CAT })).__status === 403);
    var upL = require(path.join(root, 'src/lib/training-upload.js'));
    var sent = [];
    await upL.uploadTrainingFile({ name: 'clip.mp4', type: 'video/mp4', size: 10 }, 'n', { next: 0 }, function (b) { sent.push(b); return Promise.resolve(b.action === 'upload_start' ? { ok: true, path: 'u/p/clip.mp4' } : { ok: true, item: { id: 'i' } }); },
      function () { return Promise.resolve({ error: null }); }, function () {}, { folder_category_id: 'C', folder_subcategory_id: 'S', action: 'not-me' });
    check('the uploader sends the picked folder with the finish, and cannot be made to change the action', sent[1].action === 'upload_finish' && sent[1].folder_category_id === 'C' && sent[1].folder_subcategory_id === 'S' && !('folder_category_id' in sent[0]));

    // ---------- the screen ----------
    var React = require('react'); var RDS = require('react-dom/server'); var h = React.createElement; var noop = function () {};
    var TL = require(path.join(root, 'src/components/TrainingLibraryTab.jsx'));
    var html = RDS.renderToString(h(TL.TRAINING_PANELS_FOR_TESTS.AddPanel, { onClose: noop, onAdded: noop, folder: { category_id: CAT, subcategory_id: SUB, label: 'Warehouse & logistics › Forklift' } }));
    check('Add a video here: the panel says where it goes', /Add training material(<!-- -->)? here/.test(html) && /Goes into:/.test(html) && /Forklift/.test(html));
    html = RDS.renderToString(h(TL.TRAINING_PANELS_FOR_TESTS.Preview, { open: { url: '/api/training?view=file&ticket=t', title: 'T', mime_type: 'video/mp4', file_name: 'v.mp4' }, onClose: noop, onRefresh: noop }));
    check('preview: a video plays inside the Hub, inline on an iPhone too (playsinline), with controls', /<video/.test(html) && /playsinline/i.test(html) && /controls/.test(html) && /preload="metadata"/.test(html));
    html = RDS.renderToString(h(TL.TRAINING_PANELS_FOR_TESTS.Preview, { open: { url: '/x', title: 'T', mime_type: 'audio/mpeg', file_name: 'v.mp3' }, onClose: noop }));
    check('preview: a sound file gets the same player', /<audio/.test(html));
    // the main screen with a library in it: React's own useState is given the data the screen keeps after reading
    var realState = React.useState; var calls = 0;
    var srcTab = fs.readFileSync(path.join(root, 'src/components/TrainingLibraryTab.jsx'), 'utf8');
    var mainSrc = srcTab.substring(srcTab.indexOf('export default function TrainingLibraryTab'));
    var stateNames = (mainSrc.match(/var \[(\w+), set\w+\] = useState\(/g) || []).map(function (s) { return /\[(\w+)/.exec(s)[1]; });
    check('the screen keeps the library in its 1st state, then kind and sort (what this test feeds)', stateNames[0] === 'data' && stateNames.indexOf('kindF') > 0 && stateNames.indexOf('sortBy') === stateNames.indexOf('kindF') + 1, stateNames);
    blib = await get(BOSS, 'view=library');
    // no panel is open, so the main screen's own states come first, in the order they are written
    var drawn = (function () {
      calls = 0;
      React.useState = function (v) { calls++; if (calls === 1) { return [blib, noop]; } if (calls === stateNames.indexOf('kindF') + 1) { return ['video', noop]; } if (calls === stateNames.indexOf('sortBy') + 1) { return ['name', noop]; } return realState(v); };
      try { return RDS.renderToString(h(TL.default)); } finally { React.useState = realState; }
    })();
    check('screen: All / Videos / Documents / Links with their counts, and the Sort menu', /Videos/.test(drawn) && /Documents/.test(drawn) && /Links/.test(drawn) && /Newest first/.test(drawn) && /Biggest first/.test(drawn) && /aria-pressed="true"/.test(drawn));
    var cards = drawn.split('text-left font-semibold hover:underline').length - 1;
    var cardTitles = drawn.split('text-left font-semibold hover:underline">').slice(1).map(function (x) { return x.substring(0, x.indexOf('</button>')).replace(/<!-- -->/g, ''); });
    check('screen: with Videos picked only the 2 videos are cards (the PDF and the link are not), named A to Z', cards === 2 && /part 1/.test(cardTitles[0]) && /part 2/.test(cardTitles[1]), cardTitles);
    check('screen: "In the same folder" shows the file that belongs with the video, and "Add a video here"', /In the same folder/.test(drawn) && /Forklift safety rules/.test(drawn) && /Add a video here/.test(drawn));
    check('screen: the super admin sees the room line', /Room for files: Training library/.test(drawn) && /of the 100 GB your Supabase plan includes/.test(drawn));
    var wdrawn = (function () {
      calls = 0; var wlib = Object.assign({}, lib, { access: { view: true, upload: false, manage: false } });
      React.useState = function (v) { calls++; if (calls === 1) { return [wlib, noop]; } return realState(v); };
      try { return RDS.renderToString(h(TL.default)); } finally { React.useState = realState; }
    })();
    check('screen: a team member without upload sees "In the same folder" but no "Add a video here", and no room line', /In the same folder/.test(wdrawn) && !/Add a video here/.test(wdrawn) && !/Room for files/.test(wdrawn));
    // the player carries on: its own code asks for a fresh link, keeps the second and plays on (read from the component itself)
    check('player: on an error it asks the server again (resume) and goes on from the same second, at most 3 tries', /resume: true/.test(srcTab) && /resume\.current = \{ at: el\.currentTime/.test(srcTab) && /el\.currentTime = r\.at/.test(srcTab) && /tries\.current >= 3/.test(srcTab) && /onError: onError/.test(srcTab));

    // ---------- 5. Vault button, version, test list ----------
    var vault = fs.readFileSync(path.join(root, 'src/components/VaultTab.jsx'), 'utf8');
    var page = fs.readFileSync(path.join(root, 'src/app/page.jsx'), 'utf8');
    check('Vault: a video over 50 MB names the Training library and offers a button that opens it', /training videos go in the Training library/.test(vault) && /Open the Training library to upload the video/.test(vault) && /onOpenTraining=\{\(\) => setTab\('training'\)\}/.test(page));
    check('Vault: still 50 MB for everything else (unchanged)', /MAX_FILE_BYTES = 52428800/.test(fs.readFileSync(path.join(root, 'src/lib/vault-access.js'), 'utf8')));
    var wn = fs.readFileSync(path.join(root, 'src/components/WhatsNewWidget.jsx'), 'utf8');
    var mine = wn.indexOf("version: 'v55.83-ANA'"); var top = wn.substring(mine, wn.indexOf('] },', mine)); // its own entry: a later build stands above it
    check('What\'s New: the entry of this build, with an Arabic line, no SQL', /Training library: videos play to the end/.test(top) && /[\u0600-\u06FF]/.test(top) && /No SQL/.test(top));
    var runner = fs.readFileSync(path.join(root, 'scripts/run-accounting-bank-regression.js'), 'utf8');
    check('this test is on the whole test list', /test-training-videos\.js/.test(runner));
    var routeSrc = fs.readFileSync(path.join(root, 'src/app/api/training/route.js'), 'utf8');
    check('the file stream is handed the per-piece check', /streamTrainingParts\(req, u\.searchParams\.get\('ticket'\), createClient, trainingViewerStillAllowed\)/.test(routeSrc));
    check('no SQL file in this build', !fs.existsSync(path.join(root, 'sql/training-videos.sql')));
  } catch (e) {
    failN++; console.log('  ✗ FAIL: crashed: ' + (e && e.stack || e));
  } finally {
    Date.now = realNow;
    cleanup();
    console.log('\n' + pass + ' passed, ' + failN + ' failed');
    process.exit(failN ? 1 : 0);
  }
})();

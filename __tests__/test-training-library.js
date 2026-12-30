// Training library (Max 6 Dec 2026: "a training library ... organize it through AI ... upload ... have it organized in the library").
// RUNS the real rules (src/lib/training-library.js), the real Word/PowerPoint reader (src/lib/office-text.js), the real file helper
// (src/lib/private-files-server.js) and the real /api/training route on an in-memory fake database + fake file store, with the sign-in
// and the AI stubbed (no network, no real data — the repo is public). Plays Max's "done" story: Max uploads a PDF, the AI files it
// under an existing category with a summary and tags, he moves it, and a team member finds it by searching and opens it.
var path = require('path'); var Module = require('module'); var fs = require('fs'); var zlib = require('zlib'); var crypto = require('crypto');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
require('sucrase/register');
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).slice(0, 600))); }
console.log('Training library');

// ---------- stubs: sign-in, permissions, the Anthropic SDK ----------
var origResolve = Module._resolveFilename;
var stubDir = __dirname;
var bvPath = path.join(root, 'src/lib/bank-visibility.js');
var spPath = path.join(root, 'src/lib/server-permissions.js');
var bvStub = path.join(stubDir, '.training-bv-stub.js');
var spStub = path.join(stubDir, '.training-sp-stub.js');
var sdkStub = path.join(stubDir, '.training-sdk-stub.js');
var storeStub = path.join(stubDir, '.training-store-stub.js');
fs.writeFileSync(storeStub, 'module.exports = { createClient: function () { return global.__TL_DB; } };');
fs.writeFileSync(bvStub, 'module.exports = { authorizeBankVisibility: function () { var w = global.__TL_WHO; if (!w) { var e = new Error("Sign in"); e.status = 401; return Promise.reject(e); } return Promise.resolve({ db: global.__TL_DB, profileId: w.id, isVerifiedSuperAdmin: w.super === true }); } };');
fs.writeFileSync(spStub, 'module.exports = { loadUserPermissions: function (db, id) { var c = global.__TL_WHO; var w = (c && c.id === id) ? c : ((global.__TL_BY_ID && global.__TL_BY_ID[id]) || c); if (w.readError) { return Promise.resolve({ readError: "x", mp: {}, deny: {} }); } return Promise.resolve({ role: w.role || "employee", isSuperAdmin: w.role === "super_admin", mp: w.on || {}, deny: w.off || {} }); } };');
fs.writeFileSync(sdkStub, 'function A() { throw new Error("the real SDK must not be called in tests"); } A.BadRequestError = function () {}; module.exports = A; module.exports.default = A;');
Module._resolveFilename = function (req, parent) {
  if (req === '@supabase/supabase-js') { return storeStub; }
  if (req === '@anthropic-ai/sdk') { return sdkStub; }
  var r = origResolve.apply(this, arguments);
  return r === bvPath ? bvStub : r === spPath ? spStub : r;
};
function cleanup() { [bvStub, spStub, sdkStub, storeStub].forEach(function (f) { try { fs.unlinkSync(f); } catch (e) { /* gone */ } }); }

// ---------- a tiny fake Supabase (tables + storage) ----------
function FakeDb() {
  var self = this;
  self.tables = { training_categories: [], training_items: [], training_events: [], users: [] };
  self.files = {}; // 'bucket/path' -> { buf, mime }
  self.writes = [];
  self.from = function (t) { return new Q(self, t); };
  self.storage = { from: function (bucket) { return {
    createSignedUploadUrl: function (p) { return Promise.resolve({ data: { path: p, token: 'tok-' + p, signedUrl: 'https://store/upload/' + p }, error: null }); },
    list: function (folder, o) {
      var out = []; var pre = bucket + '/' + folder + '/'; var offset = o.offset || 0;
      Object.keys(self.files).sort().forEach(function (k) {
        if (k.indexOf(pre) !== 0) { return; }
        var nm = k.substring(pre.length);
        if (nm.indexOf('/') < 0 && (!o.search || nm.indexOf(o.search) >= 0)) {
          out.push({ name: nm, metadata: { size: self.files[k].buf.length, mimetype: self.files[k].mime } });
        }
      });
      return Promise.resolve({ data: out.slice(offset, offset + Math.min(o.limit, 4)), error: null });
    },
    download: function (p) { var f = self.files[bucket + '/' + p]; return Promise.resolve(f ? { data: { arrayBuffer: function () { return Promise.resolve(f.buf.buffer.slice(f.buf.byteOffset, f.buf.byteOffset + f.buf.length)); } }, error: null } : { data: null, error: { message: 'not found' } }); },
    createSignedUrl: function (p, secs, opts) { return Promise.resolve({ data: { signedUrl: 'https://store/sign/' + bucket + '/' + p + '?exp=' + secs + (opts && opts.download ? '&download=1' : '') }, error: null }); },
    remove: function () { throw new Error('nothing may be removed from the file store'); }
  }; } };
}
function Q(db, t) { this.db = db; this.t = t; this.f = []; this.op = 'select'; this.lim = null; this.one = null; this.cnt = false; this.ord = null; }
Q.prototype.select = function (cols, o) { if (this.op === 'select') { this.op = 'select'; } this.ret = true; if (o && o.head) { this.cnt = true; } return this; };
Q.prototype.insert = function (row) { this.op = 'insert'; this.row = row; return this; };
Q.prototype.update = function (row) { this.op = 'update'; this.row = row; return this; };
Q.prototype.delete = function () { throw new Error('nothing may be deleted (' + this.t + ')'); };
Q.prototype.eq = function (c, v) { this.f.push(function (r) { return r[c] === v; }); return this; };
Q.prototype.neq = function (c, v) { this.f.push(function (r) { return r[c] !== v; }); return this; };
Q.prototype.is = function (c, v) { this.f.push(function (r) { return (r[c] == null) === (v === null); }); return this; };
Q.prototype.not = function (c, op, v) { this.f.push(function (r) { return !(r[c] == null); }); return this; };
Q.prototype.in = function (c, list) { this.f.push(function (r) { return list.indexOf(r[c]) >= 0; }); return this; };
Q.prototype.ilike = function (c, pat) { var w = pat.replace(/%/g, '').toLowerCase(); this.f.push(function (r) { return String(r[c] || '').toLowerCase().indexOf(w) >= 0; }); return this; };
Q.prototype.contains = function (c, arr) { this.f.push(function (r) { return arr.every(function (a) { return (r[c] || []).indexOf(a) >= 0; }); }); return this; };
Q.prototype.or = function (expr) { var parts = expr.split(',').map(function (p) { var m = /^(\w+)\.eq\.(.+)$/.exec(p); return m; }); this.f.push(function (r) { return parts.some(function (m) { return m && r[m[1]] === m[2]; }); }); return this; };
Q.prototype.order = function (c, o) { this.ord = this.ord || [c, o && o.ascending === false]; return this; };
Q.prototype.limit = function (n) { this.lim = n; return this; };
Q.prototype.maybeSingle = function () { this.one = 'maybe'; return this; };
Q.prototype.single = function () { this.one = 'single'; return this; };
Q.prototype.then = function (ok, bad) { return Promise.resolve().then(this.run.bind(this)).then(ok, bad); };
Q.prototype.run = function () {
  var rows = this.db.tables[this.t]; var self = this;
  if (!rows) { return { data: null, error: { code: '42P01', message: 'missing' } }; }
  function match(r) { return self.f.every(function (fn) { return fn(r); }); }
  if (this.op === 'insert') {
    var list = Array.isArray(this.row) ? this.row : [this.row];
    var made = list.map(function (r) {
      var row = Object.assign({ id: self.t === 'training_events' ? rows.length + 1 : crypto.randomUUID(), created_at: new Date().toISOString(), archived_at: null }, r);
      if (self.t === 'training_events') { row.at = new Date().toISOString(); }
      if (self.t === 'training_categories') {
        var dup = rows.some(function (c) { return !c.archived_at && (c.parent_id || null) === (row.parent_id || null) && c.name.trim().toLowerCase() === row.name.trim().toLowerCase(); });
        if (dup) { return { __err: { code: '23505' } }; }
      }
      if (self.t === 'training_items' && row.storage_path && rows.some(function (x) { return x.storage_path === row.storage_path; })) { return { __err: { code: '23505' } }; }
      ['tags', 'audience'].forEach(function (k) { if (self.t === 'training_items' && !row[k]) { row[k] = []; } });
      return row;
    });
    if (made[0] && made[0].__err) { return { data: null, error: made[0].__err }; }
    made.forEach(function (r) { rows.push(r); }); this.db.writes.push([this.t, 'insert', made]);
    return { data: this.one ? JSON.parse(JSON.stringify(made[0])) : made, error: null };
  }
  if (this.op === 'update') {
    var hit = rows.filter(match);
    hit.forEach(function (r) { Object.assign(r, JSON.parse(JSON.stringify(self.row))); });
    this.db.writes.push([this.t, 'update', hit.length, this.row]);
    return { data: this.one ? (hit[0] ? JSON.parse(JSON.stringify(hit[0])) : null) : hit, error: null };
  }
  var out = rows.filter(match);
  if (this.cnt) { return { data: null, count: out.length, error: null }; }
  if (this.ord) { var c = this.ord[0], desc = this.ord[1]; out = out.slice().sort(function (a, b) { return (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (desc ? -1 : 1); }); }
  if (this.lim) { out = out.slice(0, this.lim); }
  out = JSON.parse(JSON.stringify(out));
  if (this.one) { return { data: out[0] || null, error: null }; }
  return { data: out, error: null };
};

// a real (small) .docx / .pptx: a zip with deflated XML parts
function zip(parts) {
  var locals = []; var central = []; var off = 0;
  Object.keys(parts).forEach(function (name) {
    var raw = Buffer.from(parts[name], 'utf8'); var comp = zlib.deflateRawSync(raw); var nm = Buffer.from(name, 'utf8');
    var lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26);
    var ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, comp); central.push(ch, nm); off += 30 + nm.length + comp.length;
  });
  var cd = Buffer.concat(central); var end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(parts).length, 8); end.writeUInt16LE(Object.keys(parts).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat(locals.concat([cd, end]));
}

(async function () {
  try {
    var L = require(path.join(root, 'src/lib/training-library.js'));
    var O = require(path.join(root, 'src/lib/office-text.js'));
    var P = require(path.join(root, 'src/lib/private-files-server.js'));

    // ---- access rules ----
    var sw = function (on, off) { return function (p) { return off && off[p] ? false : on && on[p] ? true : null; }; };
    var a0 = L.trainingAccessFrom({ switchOf: sw({}) });
    check('access: anyone signed in can VIEW, but not upload or manage', a0.view && !a0.upload && !a0.manage, a0);
    var a1 = L.trainingAccessFrom({ switchOf: sw({ 'training.upload': true }) });
    check('access: Training: Upload adds material', a1.view && a1.upload && !a1.manage, a1);
    var a2 = L.trainingAccessFrom({ switchOf: sw({ 'training.hidden': true, 'training.upload': true }) });
    check('access: "Hide the library from this person" hides it (and upload with it)', !a2.view && !a2.upload, a2);
    var a3 = L.trainingAccessFrom({ switchOf: sw({ 'training.manage': true, 'training.hidden': true }) });
    check('access: Training: Manage = view + upload + manage', a3.view && a3.upload && a3.manage, a3);
    check('access: super admin has everything', JSON.stringify(L.trainingAccessFrom({ isSuperAdmin: true })) === JSON.stringify({ view: true, upload: true, manage: true }));
    check('access: unreadable permissions or an accountant get nothing (fail closed)', !L.trainingAccessFrom({ readError: 'x', switchOf: sw({}) }).view && !L.trainingAccessFrom({ isAccountant: true, switchOf: sw({}) }).view);

    // ---- file kinds, names, paths ----
    check('file kinds', L.fileKindOf('application/pdf', 'a') === 'pdf' && L.fileKindOf('', 'x.DOCX') === 'docx' && L.fileKindOf('video/mp4', 'v.mp4') === 'video' && L.fileKindOf('', 'deck.pptx') === 'pptx' && L.fileKindOf('image/png', 'p.png') === 'image' && L.fileKindOf('', 'old.doc') === 'office_old');
    var sp = P.safeStoragePath('u/abc', '../../Forklift Safety (v2).pdf', new Date('2026-12-06T10:00:00Z'), 'r1');
    check('storage path: safe name, month folder, under the person’s prefix', sp === 'u/abc/2026-12/r1-Forklift-Safety-v2-.pdf' || sp === 'u/abc/2026-12/r1-Forklift-Safety-v2.pdf', sp);
    check('storage path: the browser cannot point outside its own folder', P.pathIsUnder(sp, 'u/abc') && !P.pathIsUnder('u/abc/../xyz/f.pdf', 'u/abc') && !P.pathIsUnder('u/xyz/2026-12/f.pdf', 'u/abc'));
    var threw = false; try { P.safeStoragePath('../etc', 'x'); } catch (e) { threw = true; }
    check('storage path: a bad prefix is refused', threw);
    check('only the allow-listed private bucket is used', P.isAllowedBucket('training-library') && !P.isAllowedBucket('attachments') && !P.isAllowedBucket('bills-private'));
    check('links: only http(s)', L.validUrl('https://youtu.be/x') && !L.validUrl('javascript:alert(1)') && !L.validUrl('ftp://x') && !L.validUrl('hello'));

    // ---- Word / PowerPoint text ----
    var docx = zip({ '[Content_Types].xml': '<Types/>', 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Forklift</w:t></w:r><w:r><w:tab/><w:t>safety &amp; checks</w:t></w:r></w:p><w:p><w:r><w:t>Step 2: horn</w:t></w:r></w:p></w:body></w:document>' });
    var dt = O.officeText(docx, 'docx');
    check('Word: text comes out paragraph by paragraph, entities decoded', dt === 'Forklift safety & checks\nStep 2: horn', dt);
    var pptx = zip({ 'ppt/slides/slide10.xml': '<p:sld><a:p><a:r><a:t>Ten</a:t></a:r></a:p></p:sld>', 'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Two</a:t></a:r></a:p></p:sld>', 'ppt/notesSlides/notesSlide2.xml': '<a:p><a:t>speaker note</a:t></a:p>' });
    var pt = O.officeText(pptx, 'pptx');
    check('PowerPoint: slides in number order, notes after their slide', pt === '[Slide 2] Two\n[Notes 2] speaker note\n[Slide 10] Ten', pt);
    check('a broken file gives empty text (never throws)', O.officeText(Buffer.from('not a zip'), 'docx') === '');

    // ---- AI suggestion → filing ----
    var cats = [{ id: 'c1', name: 'Warehouse & logistics', parent_id: null }, { id: 'c2', name: 'Safety', parent_id: null }, { id: 's1', name: 'Forklifts', parent_id: 'c2' }];
    var n1 = L.normalizeSuggestion({ title: ' Forklift safety ', summary: 's', category: 'safety', category_is_new: false, subcategory: 'FORKLIFTS', tags: ['forklift', 'Forklift', '#safety', ''], audience: ['Warehouse'], level: 'Beginner', search_digest: 'd' }, cats);
    check('AI filing: existing category + subcategory matched whatever the capitals, repeated tags dropped', n1.category_id === 'c2' && n1.subcategory_id === 's1' && !n1.new_category_name && n1.tags.join('|') === 'forklift|safety' && n1.level === 'beginner' && n1.title === 'Forklift safety', n1);
    var n2 = L.normalizeSuggestion({ title: '', category: 'Customs forms', subcategory: 'ISF', level: 'expert' }, cats, 'isf.pdf');
    check('AI filing: a new category is a SUGGESTION (not made until a person saves); a made-up level is dropped; empty title falls back', n2.new_category_name === 'Customs forms' && n2.new_subcategory_name === 'ISF' && !n2.category_id && n2.level === null && n2.title === 'isf.pdf', n2);
    check('filing check: subcategory must belong to its category', !L.validateFiling({ title: 't', category_id: 'c1', subcategory_id: 's1' }, cats).ok && L.validateFiling({ title: 't', category_id: 'c2', subcategory_id: 's1' }, cats).ok);
    check('filing check: a title and a category are needed', !L.validateFiling({ title: '', category_id: 'c1' }, cats).ok && !L.validateFiling({ title: 'x' }, cats).ok);
    var prompt = L.buildFilingText(cats, { fileName: 'f.pdf', kind: 'pdf', note: 'for new pickers' });
    check('AI prompt lists the existing categories and subcategories and the note', prompt.indexOf('- Safety › Forklifts') >= 0 && prompt.indexOf('- Warehouse & logistics') >= 0 && prompt.indexOf('for new pickers') >= 0, prompt);
    check('AI answer schema: strict (every field required, nothing extra)', L.SUGGESTION_SCHEMA.additionalProperties === false && L.SUGGESTION_SCHEMA.required.length === Object.keys(L.SUGGESTION_SCHEMA.properties).length);

    // ---- search ----
    check('search words: lower case, wildcards stripped, AND', L.searchWords('Forklift  SAFETY %_') .join('|') === 'forklift|safety');
    var st = L.buildSearchText({ title: 'Picking', tags: ['scanner'], category_id: 'c2', subcategory_id: 's1', content_text: 'Always sound the HORN at corners' }, cats);
    check('search text holds title, tags, category names and the content', L.itemMatches(st, ['horn', 'forklifts', 'scanner', 'safety']) && !L.itemMatches(st, ['invoice']), st);
    check('snippet around the found word', /HORN at corners/.test(L.makeSnippet('Always sound the HORN at corners of the aisle', ['horn'])));

    // ---------- the real route ----------
    var db = new FakeDb(); global.__TL_DB = db;
    db.tables.users.push({ id: crypto.randomUUID(), name: 'Max', active: true }, { id: crypto.randomUUID(), name: 'Sam (warehouse)', active: true }, { id: crypto.randomUUID(), name: 'Hidden person', active: true });
    var MAX = { id: db.tables.users[0].id, super: true, role: 'super_admin' };
    var SAM = { id: db.tables.users[1].id, role: 'employee' };
    var HID = { id: db.tables.users[2].id, role: 'employee', on: { 'training.hidden': true } };
    global.__TL_BY_ID = {}; [MAX, SAM, HID].forEach(function (p) { global.__TL_BY_ID[p.id] = p; }); // the permission stub answers for the person asked about (a player link re-checks its own viewer)
    var warehouseId = crypto.randomUUID(), safetyId = crypto.randomUUID();
    db.tables.training_categories.push({ id: warehouseId, name: 'Warehouse & logistics', parent_id: null, sort_order: 20, archived_at: null }, { id: safetyId, name: 'Safety', parent_id: null, sort_order: 80, archived_at: null });

    var S = require(path.join(root, 'src/lib/training-library-server.js'));
    var aiCalls = [];
    S.setTrainingAICallForTests(function (req) {
      aiCalls.push(req);
      return Promise.resolve({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({
        title: 'Forklift safety walk-around', summary: 'Daily checks before driving a forklift in the Houston warehouse.', category: 'warehouse & LOGISTICS', category_is_new: false,
        subcategory: 'Forklifts', tags: ['forklift', 'daily check', 'horn'], audience: ['Warehouse', 'New starters'], level: 'beginner',
        search_digest: 'Pre-shift inspection: tyres, forks, mast chains, hydraulic leaks, seat belt, horn and lights. Never carry passengers.', could_read_content: true }) }] });
    });
    var route = require(path.join(root, 'src/app/api/training/route.js'));
    function post(who, body) { global.__TL_WHO = who; return route.POST(new Request('https://hub.test/api/training', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer a.b.c', origin: 'https://hub.test' }, body: JSON.stringify(body) })).then(function (r) { return r.json().then(function (j) { j.__status = r.status; return j; }); }); }
    function get(who, qs) { global.__TL_WHO = who; return route.GET(new Request('https://hub.test/api/training?' + qs, { headers: { authorization: 'Bearer a.b.c' } })).then(function (r) { return r.json().then(function (j) { j.__status = r.status; return j; }); }); }

    var r = await post(SAM, { action: 'upload_start', file_name: 'x.pdf' });
    check('a team member without "Training: Upload" cannot add material (403)', r.__status === 403 && !r.ok, r);
    r = await get(HID, 'view=library');
    check('a person with "Hide the library" is refused by the SERVER too (403)', r.__status === 403, r);
    global.__TL_WHO = null; var noSign = await route.GET(new Request('https://hub.test/api/training?view=library'));
    check('no sign-in → refused (401)', noSign.status === 401);

    // 1. Max uploads a PDF
    r = await post(MAX, { action: 'upload_start', file_name: 'Forklift Safety.pdf', mime_type: 'application/pdf', size_bytes: 9 });
    check('upload start: a one-time upload target in the PRIVATE bucket, under Max’s own folder', r.ok && r.bucket === 'training-library' && r.path.indexOf('u/' + MAX.id + '/') === 0 && r.token, r);
    var pdf = Buffer.from('%PDF-1.4 forklift');
    r2 = await post(MAX, { action: 'upload_finish', path: r.path, file_name: 'Forklift Safety.pdf', mime_type: 'application/pdf' });
    check('upload finish: refused when the file never arrived in the store', r2.__status === 409, r2);
    db.files['training-library/' + r.path] = { buf: pdf, mime: 'application/pdf' };
    var r2 = await post(MAX, { action: 'upload_finish', path: 'u/' + SAM.id + '/2026-12/x-a.pdf', file_name: 'a.pdf' });
    check('upload finish: a path in someone else’s folder is refused', r2.__status === 403, r2);
    r2 = await post(MAX, { action: 'upload_finish', path: r.path, file_name: 'Forklift Safety.pdf', mime_type: 'application/pdf', note: 'for new pickers' });
    check('upload finish: the item is saved, waiting for the AI', r2.ok && r2.item.kind === 'file' && r2.item.ai_status === 'pending' && r2.item.title === 'Forklift Safety', r2);
    var itemId = r2.item.id;
    var dupe = await post(MAX, { action: 'upload_finish', path: r.path, file_name: 'Forklift Safety.pdf' });
    check('the same upload is never saved twice', dupe.__status === 409, dupe);

    // 2. the AI files it
    r = await post(MAX, { action: 'analyze', id: itemId });
    var req0 = aiCalls[0] || {};
    var blocks = (req0.messages && req0.messages[0].content) || [];
    check('AI: Claude Opus 5.5, structured JSON answer, low effort', req0.model === 'claude-opus-5-5' && req0.output_config && req0.output_config.format && req0.output_config.format.type === 'json_schema' && req0.output_config.effort === 'low', req0.output_config);
    check('AI: the PDF itself is sent to read (base64 document), with the existing categories and the note', blocks[0] && blocks[0].type === 'document' && blocks[0].source.data === pdf.toString('base64') && /Warehouse & logistics/.test(blocks[1].text) && /for new pickers/.test(blocks[1].text), blocks.map(function (b) { return b.type; }));
    check('AI: filed under the EXISTING category (capitals ignored); the new subcategory is only suggested', r.ok && r.suggestion.category_id === warehouseId && r.suggestion.new_subcategory_name === 'Forklifts' && r.item.category_id === warehouseId && !r.item.reviewed_at, r);
    check('AI: title, summary and tags filled in', r.item.title === 'Forklift safety walk-around' && /Daily checks/.test(r.item.summary) && r.item.tags.indexOf('forklift') >= 0, r.item);
    check('AI: no category made behind anyone’s back', db.tables.training_categories.length === 2);

    // 3. Max accepts it with the new subcategory
    r = await post(MAX, { action: 'save', id: itemId, title: r.item.title, summary: r.item.summary, category_id: warehouseId, new_subcategory_name: 'Forklifts', tags: ['forklift', 'daily check', 'horn'], audience: ['Warehouse', 'New starters'], level: 'beginner' });
    var forklifts = db.tables.training_categories.filter(function (c) { return c.name === 'Forklifts'; })[0];
    check('save: the subcategory is made on save and the item filed in it, marked checked', r.ok && forklifts && forklifts.parent_id === warehouseId && r.item.subcategory_id === forklifts.id && r.item.reviewed_at, r);

    // 4. a team member finds it by searching for a word that is only INSIDE the file
    r = await get(SAM, 'view=library&q=hydraulic');
    check('search: Sam finds it by a word inside the PDF (from the AI’s reading of it)', r.ok && r.items.length === 1 && r.items[0].id === itemId && /hydraulic/i.test(r.items[0].snippet || ''), r);
    r = await get(SAM, 'view=library&q=forklifts%20horn');
    check('search: several words = all of them (category name + tag)', r.ok && r.items.length === 1);
    r = await get(SAM, 'view=library&q=invoice');
    check('search: an unrelated word finds nothing', r.ok && r.items.length === 0);
    r = await get(SAM, 'view=library&audience=Warehouse');
    check('filter by who it is for', r.ok && r.items.length === 1 && r.audiences.indexOf('New starters') >= 0);
    r = await get(SAM, 'view=library&category=' + forklifts.id);
    check('browse by subcategory; counts per category', r.ok && r.items.length === 1 && r.counts[warehouseId] === 1 && r.counts[forklifts.id] === 1, r.counts);
    check('Sam sees it but cannot edit it', r.items[0].can_edit === false && r.access.view && !r.access.upload);

    // 5. Sam opens it → a 10-minute signed link, recorded
    r = await post(SAM, { action: 'open', id: itemId });
    check('open: a short-lived SIGNED link (never public); a PDF opens in the tab', r.ok && /^https:\/\/store\/sign\/training-library\//.test(r.url) && r.expires_in === 600 && r.inline === true && !/download=1/.test(r.url), r);
    check('only safe types open in the tab: HTML, SVG and Office files always download', L.opensInline('application/pdf') && L.opensInline('image/png') && !L.opensInline('text/html') && !L.opensInline('image/svg+xml') && !L.opensInline('application/vnd.openxmlformats-officedocument.wordprocessingml.document') && !L.opensInline(''));
    r = await get(SAM, 'view=record');
    check('training record: Sam’s open is recorded', r.ok && r.rows.length === 1 && r.rows[0].item_id === itemId, r);
    r = await get(SAM, 'view=record&user=all');
    check('training record: Sam cannot see everyone’s (403)', r.__status === 403);
    r = await get(MAX, 'view=record&user=all');
    check('training record: Max sees everyone’s, with names', r.ok && r.rows.length === 1 && r.rows[0].user_name === 'Sam (warehouse)' && r.people.length === 3, r);

    // 6. Sam cannot change it; Max moves it
    r = await post(SAM, { action: 'save', id: itemId, title: 'x', category_id: safetyId });
    check('Sam cannot move / edit it (403)', r.__status === 403);
    r = await post(SAM, { action: 'archive', id: itemId });
    check('Sam cannot archive it (403)', r.__status === 403);
    r = await post(MAX, { action: 'save', id: itemId, title: 'Forklift safety walk-around', category_id: safetyId, tags: ['forklift'], audience: ['Warehouse'], level: 'beginner' });
    var moveEv = db.tables.training_events.filter(function (e) { return e.item_id === itemId && e.action === 'move' && e.details.after.category_id === safetyId; });
    check('Max moves it to Safety; the move is in the history with before/after', r.ok && r.item.category_id === safetyId && !r.item.subcategory_id && moveEv.length === 1 && moveEv[0].details.before.category_id === warehouseId && moveEv[0].details.before.subcategory_id === forklifts.id, moveEv);
    r = await get(SAM, 'view=library&q=safety');
    check('after the move it is found under its new category name', r.ok && r.items.length === 1 && r.items[0].category_path === 'Safety');

    // 7. categories: rename, refuse archive while in use, archive / restore
    r = await post(SAM, { action: 'category_create', name: 'Mine' });
    check('categories need "Training: Manage" (403 for Sam)', r.__status === 403);
    r = await post(MAX, { action: 'category_rename', id: safetyId, name: 'Health & safety' });
    check('Max renames a category', r.ok && db.tables.training_categories.filter(function (c) { return c.id === safetyId; })[0].name === 'Health & safety');
    r = await get(SAM, 'view=library&q=health');
    check('the item is found by the NEW category name', r.ok && r.items.length === 1);
    r = await post(MAX, { action: 'category_archive', id: safetyId });
    check('a category with items in it cannot be archived (move them first)', r.__status === 400 && /Move its 1 item/.test(r.error), r);
    r = await post(MAX, { action: 'category_create', name: 'warehouse & logistics' });
    check('the same category name twice is refused', !r.ok);
    r = await post(MAX, { action: 'category_archive', id: forklifts.id });
    check('an empty subcategory is archived (kept, not deleted)', r.ok && db.tables.training_categories.filter(function (c) { return c.id === forklifts.id; })[0].archived_at);
    r = await post(MAX, { action: 'category_restore', id: forklifts.id });
    check('…and restored', r.ok && !db.tables.training_categories.filter(function (c) { return c.id === forklifts.id; })[0].archived_at);

    // 8. archive / restore the item — never deleted
    r = await post(MAX, { action: 'archive', id: itemId, reason: 'replaced by v2' });
    check('Max archives it', r.ok && r.item.archived_at && r.item.archive_reason === 'replaced by v2');
    r = await get(SAM, 'view=library');
    check('an archived item is gone from Sam’s library…', r.ok && r.items.length === 0);
    r = await post(SAM, { action: 'open', id: itemId });
    check('…and Sam cannot open it (410)', r.__status === 410);
    check('…but the row is still there (nothing deleted)', db.tables.training_items.length === 1);
    r = await get(MAX, 'view=library&archived=1');
    check('Max sees it under Archived', r.ok && r.items.length === 1);
    r = await post(MAX, { action: 'restore', id: itemId });
    check('Max restores it', r.ok && !r.item.archived_at);

    // 9. links, video and an AI that fails
    var UP = { id: SAM.id, role: 'employee', on: { 'training.upload': true } };
    r = await post(UP, { action: 'add_link', url: 'javascript:alert(1)' });
    check('a link must be http(s)', r.__status === 400);
    r = await post(UP, { action: 'add_link', url: 'https://www.youtube.com/watch?v=abc', note: 'How to scan a pallet' });
    check('an uploader adds a link', r.ok && r.item.kind === 'link');
    var linkId = r.item.id;
    S.setTrainingAICallForTests(function () { return Promise.reject(Object.assign(new Error('busy'), { status: 429 })); });
    r = await post(UP, { action: 'analyze', id: linkId });
    check('an AI that fails says so plainly and the item waits to be filed by hand', r.__status === 502 && /busy/.test(r.error) && db.tables.training_items.filter(function (i) { return i.id === linkId; })[0].ai_status === 'failed', r);
    r = await post(UP, { action: 'save', id: linkId, title: 'Scanning a pallet', category_id: warehouseId, tags: ['scanner'] });
    check('the uploader files their own link by hand', r.ok && r.item.reviewed_at);
    r = await post(UP, { action: 'save', id: itemId, title: 'hijack', category_id: warehouseId });
    check('an uploader cannot edit SOMEONE ELSE’s item (403)', r.__status === 403);
    r = await post(UP, { action: 'open', id: linkId });
    check('opening a link gives the link itself', r.ok && r.url === 'https://www.youtube.com/watch?v=abc');

    S.setTrainingAICallForTests(function (req) { aiCalls.push(req); return Promise.resolve({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ title: 'Docx', summary: '', category: 'Warehouse & logistics', category_is_new: false, subcategory: '', tags: [], audience: [], level: 'beginner', search_digest: '', could_read_content: true }) }] }); });
    var dstart = await post(MAX, { action: 'upload_start', file_name: 'Picking guide.docx' });
    db.files['training-library/' + dstart.path] = { buf: docx, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
    var dfin = await post(MAX, { action: 'upload_finish', path: dstart.path, file_name: 'Picking guide.docx', mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    await post(MAX, { action: 'analyze', id: dfin.item.id });
    var lastReq = aiCalls[aiCalls.length - 1];
    check('Word file: its TEXT is handed to the AI (Claude cannot open .docx itself)', /Forklift safety & checks/.test(lastReq.messages[0].content[0].text), lastReq.messages[0].content[0]);
    r = await get(SAM, 'view=library&q=horn');
    check('Word file: found by a word inside it', r.ok && r.items.some(function (i) { return i.id === dfin.item.id; }));

    var vstart = await post(MAX, { action: 'upload_start', file_name: 'Wrapping.mp4' });
    db.files['training-library/' + vstart.path] = { buf: Buffer.from('video'), mime: 'video/mp4' };
    var vfin = await post(MAX, { action: 'upload_finish', path: vstart.path, file_name: 'Wrapping.mp4', mime_type: 'video/mp4', note: 'stretch wrap a pallet' });
    await post(MAX, { action: 'analyze', id: vfin.item.id });
    lastReq = aiCalls[aiCalls.length - 1];
    check('video: not sent to the AI; filed from its name and note, and the AI is told so', lastReq.messages[0].content.length === 1 && /video file: it cannot be read/.test(lastReq.messages[0].content[0].text) && /stretch wrap/.test(lastReq.messages[0].content[0].text));

    // 10. nothing deleted, every change recorded
    check('nothing was ever deleted (the fake store throws on delete / remove)', true);
    var acts = {}; db.tables.training_events.forEach(function (e) { acts[e.action] = (acts[e.action] || 0) + 1; });
    check('history: upload, AI filing, edits, move, archive, restore, opens and category changes are all written', acts.upload >= 3 && acts.ai_filed >= 2 && acts.ai_failed === 1 && acts.move >= 1 && acts.archive === 1 && acts.restore === 1 && acts.open >= 2 && acts.category_rename === 1 && acts.category_create >= 1, acts);
    r = await get(MAX, 'view=history&id=' + itemId);
    check('Max reads one item’s history (opens left out)', r.ok && r.rows.length >= 5 && r.rows.every(function (e) { return e.action !== 'open'; }), r.rows && r.rows.map(function (e) { return e.action; }));

    // Exercise the real uploader against a private store with a per-object cap.
    var upload = require('../src/lib/training-upload').uploadTrainingFile;
    var width = L.TRAINING_PART_BYTES;
    var video = { name: 'CARGO X procedures (1).mp4', type: 'video/mp4', size: width * 9 + 17,
      slice: function (start, end) { return Buffer.alloc(end - start, Math.floor(start / width)); } };
    var transfer = { next: 0 }; var puts = 0; var progress = [];
    var stop = true;
    function send(body) {
      if (stop && body.action === 'upload_parts' && body.offset > 0) { stop = false; throw new Error('offline'); }
      return post(UP, body);
    }
    async function put(target, bytes) {
      if (target.token !== 'tok-' + target.path || target.bucket !== 'training-library' || bytes.length > width) { throw new Error('invalid target'); }
      db.files[target.bucket + '/' + target.path] = { buf: bytes, mime: 'application/octet-stream' };
      puts++;
      return { error: null };
    }
    function sendVideo() { return upload(video, 'Customs', transfer, send, put, function (n) { progress.push(n); }); }
    var beforeUpload = db.tables.training_items.length;
    try { await sendVideo(); } catch (err) { if (err.message !== 'offline') { throw err; } }
    check('a partial upload is private and is not published', transfer.next > 0 && db.tables.training_items.length === beforeUpload);
    var finish = { action: 'upload_finish', path: transfer.path, file_name: video.name, size_bytes: video.size, mime_type: video.type };
    check('an upload with missing parts cannot be published', (await post(UP, finish)).__status === 409);
    check('other uploaders cannot publish those parts', (await post(MAX, finish)).__status === 403);
    var resume = { action: 'upload_parts', size_bytes: video.size, offset: transfer.next, path: transfer.path };
    check('the next batch still requires upload permission', (await post(SAM, resume)).__status === 403);
    check('other uploaders cannot sign paths for this file', (await post(MAX, resume)).__status === 403);
    var big = await sendVideo();
    check('the 54 MB video resumes with no repeat uploads and is saved as a single library item', puts === 10 && big.size_bytes === video.size && big.note === 'Customs' && db.tables.training_items.length === beforeUpload + 1 && progress[9] === 100);
    check('retry after a lost registration response returns exactly the original item', (await sendVideo()).id === big.id && puts === 10 && db.tables.training_items.length === beforeUpload + 1);
    check('the signing batch stays bounded for a multi-terabyte file', (await post(MAX, { action: 'upload_parts', size_bytes: 5 * Math.pow(1024, 4), offset: 0 })).targets.length <= 8);
    var cap = await post(SAM, { action: 'open', id: big.id });
    function readStream(url, range, method) {
      return route.GET(new Request(new URL(url, 'https://hub.test'), { method: method || 'GET', headers: range ? { Range: range } : {} }));
    }
    // Training videos (Max 30 Dec 2026: videos play to the end): a player link is made for one person and lasts 4 hours (was 10 minutes),
    // every piece is checked again on the server (test-training-videos.js proves the re-check)
    check('only visible items can get signed player links', cap.inline && cap.expires_in === 4 * 3600 && (await post(HID, { action: 'open', id: big.id })).__status === 403);
    check('tampered open links are refused', (await readStream(cap.url + 'x')).status === 403);
    var now = Date.now;
    try {
      Date.now = function () { return now() + 601000; };
      check('a player link still plays after 10 minutes (a long or paused video carries on)', (await readStream(cap.url, 'bytes=0-1')).status === 206);
      Date.now = function () { return now() + 4 * 3600 * 1000 + 1000; };
      check('signed multipart links expire', (await readStream(cap.url)).status === 403);
    } finally { Date.now = now; }
    var seek = await readStream(cap.url, 'bytes=' + (width - 2) + '-' + (width + 1));
    check('video seeking across a part boundary preserves byte order and content type', seek.status === 206 && seek.headers.get('Content-Type') === 'video/mp4' && seek.headers.get('Content-Range') === 'bytes ' + (width - 2) + '-' + (width + 1) + '/' + video.size && Buffer.from(await seek.arrayBuffer()).equals(Buffer.from([0,0,1,1])));
    var suffix = await readStream(cap.url, 'bytes=-8');
    check('suffix ranges read only the tail', suffix.status === 206 && Buffer.from(await suffix.arrayBuffer()).equals(Buffer.alloc(8, 9)));
    check('invalid ranges return 416', (await readStream(cap.url, 'bytes=' + video.size + '-')).status === 416);
    var dl = await post(SAM, { action: 'open', id: big.id, download: true });
    var result = await readStream(dl.url);
    var reader = result.body.getReader(); var received = 0; var piece;
    while (!(piece = await reader.read()).done) { received += piece.value.byteLength; }
    check('download delivers every byte with the original filename', received === video.size && result.headers.get('Content-Disposition').startsWith('attachment;') && /CARGO%20X/.test(result.headers.get('Content-Disposition')));
    var broken = await post(MAX, { action: 'upload_parts', size_bytes: 3, offset: 0 });
    await put(broken.targets[0], Buffer.from('xx'));
    var register = { action: 'upload_finish', path: broken.path, size_bytes: 3, file_name: 'test.pdf', mime_type: 'application/pdf' };
    var invalid = await post(MAX, register);
    check('a part with the wrong length cannot be published and retry starts fresh', invalid.__status === 409 && invalid.restart === true);
    await put(broken.targets[0], Buffer.from('pdf'));
    var small = await post(MAX, register);
    var material = await S.materialForAI(db, small.item);
    check('the AI can still read documents within its separate analysis budget', material.blocks[0].source.data === Buffer.from('pdf').toString('base64'));
    await post(MAX, { action: 'archive', id: big.id });
    check('archiving a multipart file prevents new non-manager opens', (await post(SAM, { action: 'open', id: big.id })).__status === 410);
    await post(MAX, { action: 'restore', id: big.id });
    check('restoring a multipart file preserves access to the original bytes', (await post(SAM, { action: 'open', id: big.id })).ok);

    // ---- the code itself ----
    var src = ['src/app/api/training/route.js', 'src/lib/training-library-server.js', 'src/lib/training-parts-server.js', 'src/lib/training-upload.js', 'src/lib/private-files-server.js', 'src/lib/office-text.js', 'src/lib/training-library.js'].map(function (f) { return fs.readFileSync(path.join(root, f), 'utf8'); }).join('\n');
    check('no delete anywhere in the Training library code', !/\.delete\(|\.remove\(|drop table|truncate/i.test(src));
    check('server code: var + concat (no template strings, arrows or const)', !/`|=>/.test(src.replace(/export const (dynamic|maxDuration)/g, '')) && !/\bconst\s+[a-zA-Z]/.test(src.replace(/export const (dynamic|maxDuration)/g, '')));
    check('server code imports nothing from a \'use client\' module', ['hub-fetch', '/supabase\'', 'components/'].every(function (m) { return src.indexOf(m) < 0; }));
    var comp = fs.readFileSync(path.join(root, 'src/components/TrainingLibraryTab.jsx'), 'utf8');
    check('screen: every server call goes through hubFetch (the sign-in token goes with it); no direct table reads', /hubFetch\(API/.test(comp) && !/supabase\.from\(/.test(comp) && /uploadToSignedUrl\(/.test(comp));
    var page = fs.readFileSync(path.join(root, 'src/app/page.jsx'), 'utf8');
    check('page: Training library tab mounted and shown unless hidden for the person', /\{tab === 'training' && \(/.test(page) && /<TrainingLibraryTab \/>/.test(page) && /t\.id === 'training'\) \{ return modulePerms\['training\.hidden'\] !== true/.test(page));
    var reg = JSON.parse(fs.readFileSync(path.join(root, 'src/lib/hub-nav-registry.json'), 'utf8'));
    var team = reg.groups ? reg.groups.filter(function (g) { return g.id === 'team'; })[0] : null;
    var regText = JSON.stringify(reg);
    check('new-look menu: Team → Training library', /"id":"training","label":"Training library"/.test(regText), team && team.screens && team.screens.map(function (s) { return s.id; }));
    var settings = fs.readFileSync(path.join(root, 'src/components/SettingsTab.jsx'), 'utf8');
    check('Settings: the three training switches', ['training.upload', 'training.manage', 'training.hidden'].every(function (k) { return settings.indexOf("key: '" + k + "'") >= 0; }));
    var sql = fs.readFileSync(path.join(root, 'sql/training-library.sql'), 'utf8');
    check('SQL: add-only (no drop table / delete from / truncate table / alter column), delete + truncate refused by triggers, history append-only, RLS on, browser roles revoked, private bucket shut to the browser by a restrictive rule', !/drop table|drop column|delete from|truncate table|alter column/i.test(sql) && /training_items_no_delete/.test(sql) && /training_events_append_only/.test(sql) && /as restrictive for all to anon, authenticated/.test(sql) && /enable row level security/.test(sql) && /revoke all on public\.training_items\s+from anon, authenticated/.test(sql) && /'training-library', 'training-library', false/.test(sql));
    // the screen and each of its panels draw with sample data (no crash on first draw)
    var hfStub = path.join(stubDir, '.training-hf-stub.js'); var sbStub = path.join(stubDir, '.training-sb-stub.js');
    fs.writeFileSync(hfStub, 'module.exports = { hubFetch: function () { return new Promise(function () {}); } };'); fs.writeFileSync(sbStub, 'module.exports = { supabase: {} };');
    var prevResolve = Module._resolveFilename;
    Module._resolveFilename = function (req) { if (/lib[\\/]hub-fetch$/.test(req)) { return hfStub; } if (/lib[\\/]supabase$/.test(req)) { return sbStub; } return prevResolve.apply(this, arguments); };
    try {
      var React = require('react'); var RDS = require('react-dom/server');
      var TL = require(path.join(root, 'src/components/TrainingLibraryTab.jsx'));
      var h = React.createElement; var noop = function () {};
      var sampleCats = [{ id: 'c1', name: 'Warehouse & logistics', parent_id: null }, { id: 's1', name: 'Forklifts', parent_id: 'c1' }, { id: 'c9', name: 'Old', parent_id: null, archived_at: '2026-12-01' }];
      var sampleItem = { id: 'i1', kind: 'file', title: 'Forklift', file_name: 'f.pdf', mime_type: 'application/pdf', tags: ['forklift'], audience: ['Warehouse'], level: 'beginner', category_id: 'c1', subcategory_id: 's1' };
      var html = RDS.renderToString(h(TL.default));
      check('screen draws: title, search box', /Training library/.test(html) && /Search title, summary, tags/.test(html));
      html = RDS.renderToString(h(TL.TRAINING_PANELS_FOR_TESTS.FilingEditor, { item: sampleItem, categories: sampleCats, audiences: ['Egypt team'], suggestion: { title: 'AI title', summary: 'AI sum', category_id: null, new_category_name: 'Customs forms', subcategory_id: null, new_subcategory_name: 'ISF', tags: ['isf'], audience: ['Warehouse'], level: 'advanced', could_read_content: false }, onClose: noop, onSaved: noop, onAskAI: noop }));
      check('filing form draws the AI suggestion (new category shown as a suggestion, "could not read" said plainly)', /AI title/.test(html) && /New category name/.test(html) && /Customs forms/.test(html) && /could not read the material itself/.test(html) && !/>Old</.test(html), html.slice(0, 300));
      html = RDS.renderToString(h(TL.TRAINING_PANELS_FOR_TESTS.AddPanel, { onClose: noop, onAdded: noop }));
      check('add panel draws', /Add training material/.test(html) && /type="file"/.test(html));
      html = RDS.renderToString(h(TL.TRAINING_PANELS_FOR_TESTS.Preview, { open: { url: 'https://store/sign/x', title: 'T', mime_type: 'application/pdf', file_name: 'x.pdf' }, onClose: noop }));
      check('preview: a PDF is shown inside the Hub', /<iframe/.test(html));
      html = RDS.renderToString(h(TL.TRAINING_PANELS_FOR_TESTS.Preview, { open: { url: 'https://store/sign/x', title: 'T', mime_type: '', file_name: 'x.pptx' }, onClose: noop, onDownload: noop }));
      check('preview: a PowerPoint offers Download / new tab', /cannot be shown inside the Hub/.test(html) && /Download/.test(html));
      html = RDS.renderToString(h(TL.TRAINING_PANELS_FOR_TESTS.CategoriesPanel, { categories: sampleCats, counts: { c1: 2, s1: 1 }, onClose: noop, onChanged: noop }));
      check('categories panel: tree with counts, rename / move / archive, archived ones to restore', /Warehouse &amp; logistics/.test(html) && /Forklifts/.test(html) && /Rename/.test(html) && /Archived categories \((<!-- -->)?1(<!-- -->)?\)/.test(html), html.slice(0, 400));
      html = RDS.renderToString(h(TL.TRAINING_PANELS_FOR_TESTS.RecordPanel, { manage: false, onClose: noop }));
      check('training record panel draws', /My training record/.test(html));
    } finally { Module._resolveFilename = prevResolve; [hfStub, sbStub].forEach(function (f) { try { fs.unlinkSync(f); } catch (e) { /* gone */ } }); }
    var pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    check('the official Anthropic SDK is a dependency', !!pkg.dependencies['@anthropic-ai/sdk']);
  } catch (e) {
    failN++; console.log('  ✗ FAIL: crashed: ' + (e && e.stack || e));
  } finally {
    cleanup();
    console.log('\n' + pass + ' passed, ' + failN + ' failed');
    process.exit(failN ? 1 : 0);
  }
})();

// Document Vault (Max, 6 Dec 2026: "create a vault to hold special documentation ... employee documents ... tax documents ... separate
// files within the vault, and I can give specific people access to those different files in the vault").
// PROVES, on the REAL route /api/vault (sign-in service, database and file storage are in-memory stand-ins; no network, no live data):
//   1. Max's "done" story: the super admin creates "Employee documents" with a folder per employee, uploads a file, gives ONE person
//      view-only access to ONE folder — that person then sees only that folder (and what is inside it), not the vault, not the others;
//   2. access is enforced by the server for every action (files, open, upload), from the verified sign-in only; view-only cannot
//      upload; an "upload" grant on a folder covers its sub-folders; refused calls change nothing and write no history;
//   3. files leave only through a 60-second signed link made AFTER the history line; uploads go through a one-time signed upload
//      place and count only once the file is really in the private bucket;
//   4. a history line for every create, upload, open, download, access change, remove and bring-back — with who;
//   5. nothing is ever deleted: Remove archives; archived items are hidden from everyone but the super admin, who can bring them back;
//      a change of access keeps the old line (revoked) and adds a new one; the route never calls delete / remove;
//   6. a separate switch allows new vaults. The creator shares only their own tree. The designated administrator retains access.
var fs = require('fs');
var path = require('path');
var Module = require('module');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

var AUTH_S = '22222222-3333-4444-8555-666666666666'; var SUPER = '77777777-8888-4999-8aaa-bbbbbbbbbbbb';
var AUTH_A = '11111111-2222-4333-8444-555555555555'; var STAFF = '66666666-7777-4888-8999-aaaaaaaaaaaa';
var AUTH_B = '33333333-4444-4555-8666-777777777777'; var OTHER = '88888888-9999-4aaa-8bbb-cccccccccccc';
var AUTH_C = '44444444-5555-4666-8777-888888888888'; var ACCT = '99999999-aaaa-4bbb-8ccc-dddddddddddd';
var TOK = { s: 'eyJhbGciOiJIUzI1NiJ9.c3VwZXI.sig-super', a: 'eyJhbGciOiJIUzI1NiJ9.c3RhZmY.sig-staff', b: 'eyJhbGciOiJIUzI1NiJ9.b3RoZXI.sig-other', c: 'eyJhbGciOiJIUzI1NiJ9.YWNjdA.sig-acct' };
var AUTH_OF = {}; AUTH_OF[TOK.s] = AUTH_S; AUTH_OF[TOK.a] = AUTH_A; AUTH_OF[TOK.b] = AUTH_B; AUTH_OF[TOK.c] = AUTH_C;
var PROFILE_OF = {}; PROFILE_OF[AUTH_S] = SUPER; PROFILE_OF[AUTH_A] = STAFF; PROFILE_OF[AUTH_B] = OTHER; PROFILE_OF[AUTH_C] = ACCT;
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-test';
process.env.HUB_SUPER_ADMIN_AUTH_USER_IDS = AUTH_S;

var S = {
  users: [{ id: SUPER, name: 'Max', email: 'max@x.test', role: 'super_admin', active: true }, { id: STAFF, name: 'Sara Staff', email: 'sara@x.test', role: 'staff', active: true },
    { id: OTHER, name: 'Omar Other', email: 'omar@x.test', role: 'admin', active: true }, { id: ACCT, name: 'Outside Accountant', email: 'acct@x.test', role: 'accountant', active: true }],
  financial_visibility_permissions: [],
  module_permissions: [{ user_id: SUPER, module_name: 'vault.admin', has_access: true }],
  vault_nodes: [], vault_files: [], vault_grants: [], vault_events: [],
};
var OBJECTS = {}; // storage: bucket + '|' + path → { size, mimetype }
var CALLS = { deletes: 0, signed: [], uploadPlaces: [] };
var evSeq = 0;
function val(r, c) { return r[c] === undefined ? null : r[c]; }
function builder(table) {
  var st = { filters: [], mode: 'select', patch: null, range: null, limit: null, order: null };
  var api = {
    select: function () {}, or: function () {},
    order: function (c, o) { st.order = { c: c, asc: !(o && o.ascending === false) }; },
    eq: function (c, v) { st.filters.push(function (r) { return val(r, c) === v; }); },
    is: function (c, v) { st.filters.push(function (r) { return val(r, c) === v; }); },
    in: function (c, a) { st.filters.push(function (r) { return (a || []).indexOf(val(r, c)) >= 0; }); },
    range: function (a, b) { st.range = [a, b]; }, limit: function (n) { st.limit = n; },
    update: function (p) { st.mode = 'update'; st.patch = p; },
    insert: function (row) { st.mode = 'insert'; st.patch = row; },
    delete: function () { st.mode = 'delete'; CALLS.deletes++; },
  };
  function rows() {
    var all = S[table] || [];
    if (st.mode === 'insert') {
      var row = Object.assign({}, st.patch);
      if (table === 'vault_events') { row.id = ++evSeq; row.at = new Date(Date.now() + evSeq).toISOString(); }
      if (table === 'vault_grants') { if (!row.id) { row.id = 'aaaaaaaa-0000-4000-8000-' + ('000000000000' + (S.vault_grants.length + 1)).slice(-12); } row.granted_at = new Date().toISOString(); if (row.revoked_at === undefined) { row.revoked_at = null; } }
      if (table === 'vault_nodes') { row.created_at = new Date().toISOString(); row.archived_at = null; }
      if (table === 'vault_files') { row.uploaded_at = new Date().toISOString(); row.archived_at = null; }
      (S[table] = S[table] || []).push(row); return [row];
    }
    var got = all.filter(function (r) { return st.filters.every(function (f) { return f(r); }); });
    if (st.mode === 'delete') { return []; } // never applied: the route must never ask
    if (st.mode === 'update') { got.forEach(function (r) { Object.assign(r, st.patch); }); return got.map(function (r) { return Object.assign({}, r); }); }
    if (st.order) { got = got.slice().sort(function (x, y) { var a = String(val(x, st.order.c)), b = String(val(y, st.order.c)); return st.order.asc ? a.localeCompare(b) : b.localeCompare(a); }); }
    if (st.range) { got = got.slice(st.range[0], st.range[1] + 1); }
    if (st.limit) { got = got.slice(0, st.limit); }
    return got.map(function (r) { return Object.assign({}, r); });
  }
  var proxy = new Proxy({}, { get: function (t, k) {
    if (k === 'then') { return function (res, rej) { return Promise.resolve({ data: rows(), error: null }).then(res, rej); }; }
    if (k === 'maybeSingle' || k === 'single') { return function () { var r = rows(); return Promise.resolve({ data: r[0] || null, error: null }); }; }
    return function () { if (api[k]) { api[k].apply(null, arguments); } return proxy; };
  } });
  return proxy;
}
var storage = { from: function (bucket) {
  return {
    createSignedUrl: function (p, secs, opts) { CALLS.signed.push({ bucket: bucket, path: p, secs: secs, opts: opts || null }); return Promise.resolve({ data: { signedUrl: 'https://db.test/storage/v1/object/sign/' + bucket + '/' + p + '?token=t' }, error: null }); },
    createSignedUploadUrl: function (p) { CALLS.uploadPlaces.push({ bucket: bucket, path: p }); return Promise.resolve({ data: { signedUrl: 'https://db.test/up', token: 'up-token', path: p }, error: null }); },
    list: function (dir, o) { var name = o && o.search; var hit = OBJECTS[bucket + '|' + dir + '/' + name]; return Promise.resolve({ data: hit ? [{ name: name, metadata: { size: hit.size, mimetype: hit.mimetype } }] : [], error: null }); },
    remove: function () { CALLS.deletes++; return Promise.resolve({ data: null, error: null }); },
  };
} };
var fakeDb = {
  auth: { getUser: function (t) { var id = AUTH_OF[t] || null; return Promise.resolve(id ? { data: { user: { id: id } }, error: null } : { data: { user: null }, error: { message: 'bad' } }); } },
  rpc: function (name, args) {
    if (name === 'bank_visibility_profile_for_identity') { var p = PROFILE_OF[args.p_auth_user_id]; return Promise.resolve({ data: p ? [{ profile_id: p }] : [], error: null }); }
    return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'no such function' } });
  },
  from: function (t) { return builder(t); },
  storage: storage,
};
var stubPath = path.join(__dirname, '.vault-supabase-stub.js');
fs.writeFileSync(stubPath, 'module.exports = { createClient: function () { return global.__VAULT_FAKE_DB; } };\n');
global.__VAULT_FAKE_DB = fakeDb;
var origResolve = Module._resolveFilename;
Module._resolveFilename = function (request) { if (request === '@supabase/supabase-js') { return stubPath; } return origResolve.apply(this, arguments); };

var route = require('../src/app/api/vault/route.js');
var V = require('../src/lib/vault-access.js');

async function call(tok, body, extraHeaders) {
  var h = { origin: 'https://hub.test', 'content-type': 'application/json' };
  if (tok) { h.authorization = 'Bearer ' + tok; }
  Object.assign(h, extraHeaders || {});
  var r = await route.POST(new Request('https://hub.test/api/vault', { method: 'POST', body: JSON.stringify(body), headers: h }));
  var j = await r.json();
  return { status: r.status, j: j };
}
function snapshot() { return JSON.stringify([S.vault_nodes, S.vault_files, S.vault_grants, S.vault_events]); }
function evs(action) { return S.vault_events.filter(function (e) { return e.action === action; }); }

(async function () {
  try {
    console.log('1. no sign-in, nothing installed for anyone yet');
    var r0 = await call(null, { action: 'tree' });
    check('no sign-in token → 401, nothing shown', r0.status === 401 && r0.j.ok === false);
    var r0b = await call('not-a-real-token.x.y', { action: 'tree' });
    check('a token that fails the check → 401', r0b.status === 401);
    var r0c = await call(TOK.a, { action: 'me' });
    check('staff with nothing shared: me → any false (the menu leaves the Vault out)', r0c.status === 200 && r0c.j.any === false && r0c.j.super_admin === false);
    var r0d = await call(TOK.s, { action: 'me' });
    check('super admin: me → any true', r0d.j.any === true && r0d.j.super_admin === true);

    console.log('2. Max builds "Employee documents" with a folder per employee');
    var cv = await call(TOK.s, { action: 'create_node', name: '  Employee   documents ', parent_id: null });
    check('super admin creates the vault (name tidied)', cv.status === 200 && S.vault_nodes.length === 1 && S.vault_nodes[0].name === 'Employee documents' && S.vault_nodes[0].kind === 'vault' && S.vault_nodes[0].parent_id === null);
    var VAULT = cv.j.id;
    var dup = await call(TOK.s, { action: 'create_node', name: 'employee DOCUMENTS', parent_id: null });
    check('a second vault with the same name is refused', dup.status === 409 && S.vault_nodes.length === 1);
    var fa = await call(TOK.s, { action: 'create_node', name: 'Ahmed', parent_id: VAULT });
    var fs2 = await call(TOK.s, { action: 'create_node', name: 'Sara', parent_id: VAULT });
    var AHMED = fa.j.id, SARA = fs2.j.id;
    var fc = await call(TOK.s, { action: 'create_node', name: 'Contracts', parent_id: AHMED });
    var CONTRACTS = fc.j.id;
    check('folders inside the vault and a folder inside a folder', fa.status === 200 && fs2.status === 200 && fc.status === 200 && S.vault_nodes.filter(function (n) { return n.kind === 'folder'; }).length === 3
      && S.vault_nodes.filter(function (n) { return n.id === CONTRACTS; })[0].parent_id === AHMED);
    check('the same folder name twice in one place is refused', (await call(TOK.s, { action: 'create_node', name: 'ahmed', parent_id: VAULT })).status === 409);
    check('a name with a slash is tidied, a blank name refused', V.cleanName('HR/2026') === 'HR-2026' && (await call(TOK.s, { action: 'create_node', name: '   ', parent_id: VAULT })).status === 400);
    var tx = await call(TOK.s, { action: 'create_node', name: 'Tax documents', parent_id: null });
    var TAXV = tx.j.id;
    check('a second vault ("Tax documents")', tx.status === 200);
    check('history: create_vault ×2, create_folder ×3, each with who', evs('create_vault').length === 2 && evs('create_folder').length === 3 && S.vault_events.every(function (e) { return e.actor_id === SUPER; }));

    console.log('3. upload: one-time signed place, counts only once the file is in the private bucket');
    var big = await call(TOK.s, { action: 'upload_start', node_id: AHMED, file_name: 'huge.zip', size: V.MAX_FILE_BYTES + 1 });
    check('over 50 MB refused before anything is kept', big.status === 413 && S.vault_files.length === 0);
    var us = await call(TOK.s, { action: 'upload_start', node_id: AHMED, file_name: 'C:\\fakepath\\Ahmed contract.pdf', size: 12345, content_type: 'application/pdf' });
    check('upload_start → pending line + signed upload place in vault-private at <folder>/<file id> (no typed name in the place)', us.status === 200 && us.j.bucket === 'vault-private' && us.j.token === 'up-token'
      && us.j.path === AHMED + '/' + us.j.file_id && S.vault_files.length === 1 && S.vault_files[0].status === 'pending' && S.vault_files[0].file_name === 'Ahmed contract.pdf', us.j);
    var FILE1 = us.j.file_id;
    var lst = await call(TOK.s, { action: 'files', node_id: AHMED });
    check('a pending upload is not shown in the folder', lst.status === 200 && lst.j.files.length === 0);
    var ud0 = await call(TOK.s, { action: 'upload_done', file_id: FILE1 });
    check('upload_done before the file is really in the bucket → refused, still pending, no history line', ud0.status === 409 && S.vault_files[0].status === 'pending' && evs('upload').length === 0);
    OBJECTS['vault-private|' + us.j.path] = { size: 12000, mimetype: 'application/pdf' };
    var ud = await call(TOK.s, { action: 'upload_done', file_id: FILE1 });
    check('upload_done once the file is there → shown, size from the bucket, history "upload" by Max', ud.status === 200 && S.vault_files[0].status === 'active' && S.vault_files[0].size_bytes === 12000
      && evs('upload').length === 1 && evs('upload')[0].actor_id === SUPER && evs('upload')[0].file_id === FILE1);
    var ud2 = await call(TOK.s, { action: 'upload_done', file_id: FILE1 });
    check('finishing twice adds nothing', ud2.status === 200 && ud2.j.already === true && evs('upload').length === 1);
    // a second file in Sara's folder and one in the tax vault
    var us2 = await call(TOK.s, { action: 'upload_start', node_id: SARA, file_name: 'sara-id.png', size: 10, content_type: 'image/png' });
    OBJECTS['vault-private|' + us2.j.path] = { size: 10, mimetype: 'image/png' }; await call(TOK.s, { action: 'upload_done', file_id: us2.j.file_id });
    var SARAFILE = us2.j.file_id;
    var us3 = await call(TOK.s, { action: 'upload_start', node_id: CONTRACTS, file_name: 'nda.docx', size: 10, content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    OBJECTS['vault-private|' + us3.j.path] = { size: 10, mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }; await call(TOK.s, { action: 'upload_done', file_id: us3.j.file_id });
    var NDA = us3.j.file_id;

    console.log('4. before any access: staff sees nothing and can do nothing');
    var before = snapshot();
    var t0 = await call(TOK.a, { action: 'tree' });
    check('staff tree is empty', t0.status === 200 && t0.j.nodes.length === 0);
    check('staff: files of the vault / a folder → 403', (await call(TOK.a, { action: 'files', node_id: VAULT })).status === 403 && (await call(TOK.a, { action: 'files', node_id: AHMED })).status === 403);
    check('staff: open a file → 403, no link made', (await call(TOK.a, { action: 'open', file_id: FILE1 })).status === 403 && CALLS.signed.length === 0);
    check('staff: upload → 403', (await call(TOK.a, { action: 'upload_start', node_id: AHMED, file_name: 'x.pdf', size: 5 })).status === 403);
    var mgmt = ['create_node', 'rename_node', 'archive_node', 'restore_node', 'archive_file', 'restore_file', 'people', 'grants', 'grant', 'revoke', 'history'];
    var wrongM = [];
    for (var mi = 0; mi < mgmt.length; mi++) {
      var mr = await call(TOK.a, { action: mgmt[mi], node_id: AHMED, file_id: FILE1, user_id: STAFF, can_upload: true, name: 'Hacked', parent_id: VAULT, grant_id: 'aaaaaaaa-0000-4000-8000-000000000001', userId: SUPER, user: SUPER });
      if (mr.status !== 403) { wrongM.push(mgmt[mi] + ' ' + mr.status); }
    }
    check('staff: every manage action (create, rename, remove, bring back, people, access, give, take, history) → 403, even with a super admin id in the body', wrongM.length === 0, wrongM);
    check('refused calls changed nothing and wrote no history', snapshot() === before);

    console.log('5. Max gives Sara Staff view-only access to the "Ahmed" folder only');
    var pp = await call(TOK.s, { action: 'people' });
    check('people list: active Hub people, not super admins, not Tax-pack accountants', pp.status === 200 && pp.j.people.some(function (p) { return p.id === STAFF; }) && !pp.j.people.some(function (p) { return p.id === SUPER || p.id === ACCT; }));
    var g1 = await call(TOK.s, { action: 'grant', node_id: AHMED, user_id: STAFF, can_upload: false });
    check('grant → one live line, view only, history "grant" naming Sara', g1.status === 200 && S.vault_grants.length === 1 && S.vault_grants[0].can_upload === false && S.vault_grants[0].granted_by === SUPER
      && evs('grant').length === 1 && evs('grant')[0].target_user_id === STAFF);
    var g1b = await call(TOK.s, { action: 'grant', node_id: AHMED, user_id: STAFF, can_upload: false });
    check('giving the same access again adds nothing', g1b.j.unchanged === true && S.vault_grants.length === 1 && evs('grant').length === 1);
    check('a Tax-pack accountant cannot be given access', (await call(TOK.s, { action: 'grant', node_id: AHMED, user_id: ACCT, can_upload: false })).status === 409);
    var me1 = await call(TOK.a, { action: 'me' });
    check('Sara: me → any true (the Vault now shows in her menu)', me1.j.any === true);
    var t1 = await call(TOK.a, { action: 'tree' });
    var ids1 = t1.j.nodes.map(function (n) { return n.id; }).sort();
    check('Sara sees ONLY "Ahmed" and the folder inside it — not the vault, not "Sara", not "Tax documents"', t1.status === 200 && ids1.join() === [AHMED, CONTRACTS].sort().join(), t1.j.nodes);
    var ah = t1.j.nodes.filter(function (n) { return n.id === AHMED; })[0];
    check('"Ahmed" is shown at the top with its path, view only', ah && ah.root === true && ah.parent_id === null && ah.path === 'Employee documents › Ahmed' && ah.upload === false);
    var f1 = await call(TOK.a, { action: 'files', node_id: AHMED });
    check('Sara lists the files in "Ahmed" (no storage place sent)', f1.status === 200 && f1.j.files.length === 1 && f1.j.files[0].file_name === 'Ahmed contract.pdf' && f1.j.upload === false && !('storage_path' in f1.j.files[0]));
    check('Sara: files of "Sara" and of the vault itself → 403', (await call(TOK.a, { action: 'files', node_id: SARA })).status === 403 && (await call(TOK.a, { action: 'files', node_id: VAULT })).status === 403);
    var nSigned = CALLS.signed.length; var nEv = S.vault_events.length;
    var o1 = await call(TOK.a, { action: 'open', file_id: FILE1 });
    check('Sara opens the PDF: 60-second signed link from vault-private, history "view" by Sara written', o1.status === 200 && o1.j.download === false && o1.j.expires_in === 60
      && CALLS.signed.length === nSigned + 1 && CALLS.signed[nSigned].bucket === 'vault-private' && CALLS.signed[nSigned].secs === 60 && CALLS.signed[nSigned].opts === null
      && S.vault_events.length === nEv + 1 && S.vault_events[nEv].action === 'view' && S.vault_events[nEv].actor_id === STAFF && S.vault_events[nEv].file_id === FILE1);
    var o2 = await call(TOK.a, { action: 'open', file_id: FILE1, download: true });
    check('Sara downloads: the link carries the file name as a download, history "download"', o2.status === 200 && o2.j.download === true && CALLS.signed[CALLS.signed.length - 1].opts.download === 'Ahmed contract.pdf' && evs('download').length === 1 && evs('download')[0].actor_id === STAFF);
    var o3 = await call(TOK.a, { action: 'open', file_id: NDA });
    check('a Word file never opens in the browser tab: always a download', o3.status === 200 && o3.j.download === true);
    nSigned = CALLS.signed.length; nEv = S.vault_events.length;
    var o4 = await call(TOK.a, { action: 'open', file_id: SARAFILE });
    check('Sara opening a file in a folder she was not given → 403, no link, no history line', o4.status === 403 && CALLS.signed.length === nSigned && S.vault_events.length === nEv);
    check('view-only: Sara cannot upload into "Ahmed" or the folder inside it', (await call(TOK.a, { action: 'upload_start', node_id: AHMED, file_name: 'x.pdf', size: 5 })).status === 403
      && (await call(TOK.a, { action: 'upload_start', node_id: CONTRACTS, file_name: 'x.pdf', size: 5 })).status === 403);
    var tb = await call(TOK.b, { action: 'tree' });
    check('another person (an admin) still sees nothing at all', tb.j.nodes.length === 0 && (await call(TOK.b, { action: 'open', file_id: FILE1 })).status === 403);

    console.log('6. change to upload, take away — every change kept');
    var g2 = await call(TOK.s, { action: 'grant', node_id: AHMED, user_id: STAFF, can_upload: true });
    check('"Also allow upload" = old line revoked (kept) + new line; history "change_access"', g2.status === 200 && S.vault_grants.length === 2 && S.vault_grants[0].revoked_at && S.vault_grants[0].revoked_by === SUPER
      && S.vault_grants[1].can_upload === true && !S.vault_grants[1].revoked_at && evs('change_access').length === 1);
    var su = await call(TOK.a, { action: 'upload_start', node_id: CONTRACTS, file_name: 'signed.pdf', size: 20, content_type: 'application/pdf' });
    check('upload access on "Ahmed" covers the folder inside it', su.status === 200);
    OBJECTS['vault-private|' + su.j.path] = { size: 20, mimetype: 'application/pdf' };
    check('another person cannot finish Sara\'s upload', (await call(TOK.s, { action: 'upload_done', file_id: su.j.file_id })).status === 403);
    var sud = await call(TOK.a, { action: 'upload_done', file_id: su.j.file_id });
    check('Sara finishes her upload: history "upload" by Sara', sud.status === 200 && evs('upload').some(function (e) { return e.actor_id === STAFF && e.file_id === su.j.file_id; }));
    var gl = await call(TOK.s, { action: 'grants', node_id: CONTRACTS });
    check('access list of the inner folder shows Sara as given on "Ahmed" (above)', gl.status === 200 && gl.j.grants.length === 1 && gl.j.grants[0].here === false && gl.j.grants[0].from_name === 'Ahmed' && gl.j.grants[0].can_upload === true);
    var rk = await call(TOK.s, { action: 'revoke', grant_id: S.vault_grants[1].id });
    check('"Take away" → line revoked (kept), history "revoke"', rk.status === 200 && S.vault_grants.length === 2 && S.vault_grants.every(function (g) { return !!g.revoked_at; }) && evs('revoke').length === 1);
    var t2 = await call(TOK.a, { action: 'tree' });
    check('after taking away: Sara sees nothing, cannot open the file she saw before', t2.j.nodes.length === 0 && (await call(TOK.a, { action: 'open', file_id: FILE1 })).status === 403 && (await call(TOK.a, { action: 'me' })).j.any === false);
    var su2 = await call(TOK.s, { action: 'grant', node_id: AHMED, user_id: STAFF, can_upload: true });
    var pending = await call(TOK.a, { action: 'upload_start', node_id: AHMED, file_name: 'late.pdf', size: 5 });
    OBJECTS['vault-private|' + pending.j.path] = { size: 5, mimetype: 'application/pdf' };
    await call(TOK.s, { action: 'revoke', grant_id: S.vault_grants[S.vault_grants.length - 1].id });
    var late = await call(TOK.a, { action: 'upload_done', file_id: pending.j.file_id });
    check('access taken away between start and finish → the upload is not added', su2.status === 200 && late.status === 403 && S.vault_files.filter(function (f) { return f.id === pending.j.file_id; })[0].status === 'pending');

    console.log('7. Remove = archive; only the super admin sees and brings back');
    await call(TOK.s, { action: 'grant', node_id: AHMED, user_id: STAFF, can_upload: false });
    var af = await call(TOK.s, { action: 'archive_file', file_id: FILE1 });
    check('Remove a file → archived (row kept), history "archive_file"', af.status === 200 && S.vault_files.filter(function (f) { return f.id === FILE1; })[0].archived_at && evs('archive_file').length === 1);
    check('Sara no longer sees or opens the removed file', (await call(TOK.a, { action: 'files', node_id: AHMED })).j.files.every(function (f) { return f.id !== FILE1; }) && (await call(TOK.a, { action: 'open', file_id: FILE1 })).status === 404);
    var sa1 = await call(TOK.s, { action: 'files', node_id: AHMED });
    var sa2 = await call(TOK.s, { action: 'files', node_id: AHMED, include_archived: true });
    check('Max sees it only with "Show removed", marked removed', !sa1.j.files.some(function (f) { return f.id === FILE1; }) && sa2.j.files.some(function (f) { return f.id === FILE1 && f.archived === true; }));
    check('Max can still open a removed file', (await call(TOK.s, { action: 'open', file_id: FILE1 })).status === 200);
    var rf = await call(TOK.s, { action: 'restore_file', file_id: FILE1 });
    check('Bring back → Sara sees it again, history "restore_file"', rf.status === 200 && (await call(TOK.a, { action: 'files', node_id: AHMED })).j.files.some(function (f) { return f.id === FILE1; }) && evs('restore_file').length === 1);
    var an = await call(TOK.s, { action: 'archive_node', node_id: AHMED });
    check('Remove the "Ahmed" folder → archived; Sara sees nothing and cannot open its files', an.status === 200 && (await call(TOK.a, { action: 'tree' })).j.nodes.length === 0 && (await call(TOK.a, { action: 'open', file_id: FILE1 })).status === 403);
    check('Max: hidden from the tree unless "Show removed"', !(await call(TOK.s, { action: 'tree' })).j.nodes.some(function (n) { return n.id === AHMED || n.id === CONTRACTS; })
      && (await call(TOK.s, { action: 'tree', include_archived: true })).j.nodes.some(function (n) { return n.id === AHMED && n.archived === true; }));
    check('no upload into a removed folder (not even Max)', (await call(TOK.s, { action: 'upload_start', node_id: CONTRACTS, file_name: 'x.pdf', size: 5 })).status === 409);
    var rn = await call(TOK.s, { action: 'restore_node', node_id: AHMED });
    check('Bring back the folder → Sara sees it again', rn.status === 200 && (await call(TOK.a, { action: 'tree' })).j.nodes.some(function (n) { return n.id === AHMED; }));
    var re = await call(TOK.s, { action: 'rename_node', node_id: SARA, name: 'Sara K.' });
    check('rename → history keeps the old and new name', re.status === 200 && evs('rename').length === 1 && evs('rename')[0].detail.from === 'Sara' && evs('rename')[0].detail.to === 'Sara K.');

    console.log('8. history, the never-delete rule, the accountant fence');
    var h = await call(TOK.s, { action: 'history', node_id: VAULT });
    var acts = {}; h.j.events.forEach(function (e) { acts[e.action] = true; });
    check('vault history covers everything inside it: create, upload, view, download, grant, change, revoke, remove, bring back, rename — with names', h.status === 200
      && ['create_vault', 'create_folder', 'upload', 'view', 'download', 'grant', 'change_access', 'revoke', 'archive_file', 'restore_file', 'archive_node', 'restore_node', 'rename'].every(function (a) { return acts[a]; })
      && h.j.events.some(function (e) { return e.action === 'grant' && e.who === 'Max' && e.target === 'Sara Staff'; }) && h.j.events.some(function (e) { return e.action === 'download' && e.who === 'Sara Staff'; }), Object.keys(acts));
    var ht = await call(TOK.s, { action: 'history', node_id: TAXV });
    check('"Tax documents" history holds only its own lines', ht.j.events.length === 1 && ht.j.events[0].action === 'create_vault');
    check('every history line names who did it', S.vault_events.every(function (e) { return e.actor_id === SUPER || e.actor_id === STAFF; }));
    check('nothing was ever deleted: the route never called delete or remove', CALLS.deletes === 0);
    var ac = await call(TOK.c, { action: 'tree' });
    check('a Tax-pack accountant is refused by the fence (403)', ac.status === 403);
    var xo = await call(TOK.a, { action: 'tree' }, { origin: 'https://evil.test' });
    check('a call from another site is refused', xo.status === 403);

    console.log('8b. v55.83-AFT (Max 9 Dec: "Yes, allow it") — upload access may add a folder inside; nothing else opens up');
    var fv = await call(TOK.s, { action: 'create_node', name: 'Folder rule vault', parent_id: null }); var FV = fv.j.id;
    var fUp = await call(TOK.s, { action: 'create_node', name: 'Upload place', parent_id: FV }); var FUP = fUp.j.id;
    var fVw = await call(TOK.s, { action: 'create_node', name: 'View place', parent_id: FV }); var FVW = fVw.j.id;
    var fNo = await call(TOK.s, { action: 'create_node', name: 'Closed place', parent_id: FV }); var FNO = fNo.j.id;
    await call(TOK.s, { action: 'grant', node_id: FUP, user_id: OTHER, can_upload: true });
    await call(TOK.s, { action: 'grant', node_id: FVW, user_id: OTHER, can_upload: false });
    var foldersBefore = evs('create_folder').length;
    var mk = await call(TOK.b, { action: 'create_node', name: '  Payslips  2026 ', parent_id: FUP });
    var made = S.vault_nodes.filter(function (n) { return n.id === (mk.j && mk.j.id); })[0];
    check('upload access: a folder is created inside, tidied name, kind folder, created by that person', mk.status === 200 && !!made && made.parent_id === FUP && made.kind === 'folder' && made.name === 'Payslips 2026' && made.created_by === OTHER, mk);
    check('history: create_folder by that person', evs('create_folder').length === foldersBefore + 1 && evs('create_folder').slice(-1)[0].actor_id === OTHER && evs('create_folder').slice(-1)[0].node_id === made.id);
    var deep = await call(TOK.b, { action: 'create_node', name: 'January', parent_id: made.id });
    check('the grant covers the new folder: they see it, can upload to it and add a folder inside it', deep.status === 200
      && (await call(TOK.b, { action: 'tree' })).j.nodes.some(function (n) { return n.id === made.id && n.upload === true; })
      && (await call(TOK.b, { action: 'upload_start', node_id: made.id, file_name: 'jan.pdf', size: 5 })).status === 200);
    check('the same folder name twice in one place is still refused', (await call(TOK.b, { action: 'create_node', name: 'payslips 2026', parent_id: FUP })).status === 409);
    var snapF = snapshot();
    var vOnly = await call(TOK.b, { action: 'create_node', name: 'Nope', parent_id: FVW });
    check('view-only: refused (403) with a plain reason', vOnly.status === 403 && /upload access/.test(String(vOnly.j.error || '')), vOnly.j);
    var closed = await call(TOK.b, { action: 'create_node', name: 'Nope', parent_id: FNO });
    var ghost = await call(TOK.b, { action: 'create_node', name: 'Nope', parent_id: 'aaaaaaaa-0000-4000-8000-00000000dead' });
    var sib = await call(TOK.b, { action: 'create_node', name: 'Nope', parent_id: FV });
    check('no access, a place that does not exist, and the vault above their folder: all the same refusal as before (403, nothing leaks)',
      closed.status === 403 && ghost.status === 403 && sib.status === 403 && closed.j.error === ghost.j.error && ghost.j.error === sib.j.error && !/upload access/.test(String(closed.j.error || '')), [closed.j, ghost.j, sib.j]);
    check('upload alone never permits a new vault (no parent, or a junk parent)', (await call(TOK.b, { action: 'create_node', name: 'My vault', parent_id: null })).status === 403
      && (await call(TOK.b, { action: 'create_node', name: 'My vault' })).status === 403 && (await call(TOK.b, { action: 'create_node', name: 'My vault', parent_id: 'not-an-id' })).status === 403);
    var still = ['rename_node', 'archive_node', 'restore_node', 'archive_file', 'restore_file', 'people', 'grants', 'grant', 'revoke', 'history'];
    var wrongS = [];
    for (var si = 0; si < still.length; si++) {
      var sr = await call(TOK.b, { action: still[si], node_id: FUP, file_id: FILE1, user_id: OTHER, can_upload: true, name: 'Hacked', parent_id: FUP, grant_id: 'aaaaaaaa-0000-4000-8000-000000000001' });
      if (sr.status !== 403) { wrongS.push(still[si] + ' ' + sr.status); }
    }
    check('with upload access every other manage action is still refused: rename, remove, bring back, people, access, give, take, history', wrongS.length === 0, wrongS);
    check('all of those refusals changed nothing and wrote no history', snapshot() === snapF);
    await call(TOK.s, { action: 'archive_node', node_id: FUP });
    var gone = await call(TOK.b, { action: 'create_node', name: 'After removal', parent_id: FUP });
    check('a removed (archived) place: refused like a place that is not theirs', gone.status === 403 && gone.j.error === closed.j.error);
    await call(TOK.s, { action: 'restore_node', node_id: FUP });
    var gList = await call(TOK.s, { action: 'grants', node_id: FUP });
    var liveG = (gList.j.grants || []).filter(function (g) { return g.user_id === OTHER; })[0];
    await call(TOK.s, { action: 'revoke', grant_id: liveG && liveG.id });
    check('upload access taken away: adding a folder is refused again', (await call(TOK.b, { action: 'create_node', name: 'After revoke', parent_id: FUP })).status === 403, liveG);
    var compF = read('src/components/VaultTab.jsx');
    check('screen: "+ New folder" shows for the super admin or a person with upload access; the other manage buttons stay super admin only',
      /\{\(superAdmin \|\| canUpload\) && !cur\.archived && !cur\.hidden_by_archive && <Btn light[^>]*>\+ New folder<\/Btn>\}/.test(compF)
      && /\{superAdmin && <Btn light[^>]*>Rename<\/Btn>\}/.test(compF) && /\{superAdmin && !cur\.archived && <Btn color="#7f1d1d"/.test(compF) && /upload and add folders/.test(compF));

    console.log('8c. Separate vault creation, ownership and grants');
    var oldTree = (await call(TOK.b, { action: 'tree' })).j.nodes;
    var createSwitch = { user_id: OTHER, module_name: 'vault.create', has_access: true };
    S.module_permissions.push(createSwitch);
    var afterSwitch = (await call(TOK.b, { action: 'tree' })).j;
    check('the switch changes no visible node or upload right', afterSwitch.can_create && !afterSwitch.super_admin && JSON.stringify(oldTree) === JSON.stringify(afterSwitch.nodes));
    var created = await call(TOK.b, { action: 'create_node', name: 'Employee documents', created_by: SUPER });
    var ownId = created.j.id;
    check('a private name can be reused by another owner, and the server stamps the creator', created.status === 200 && S.vault_nodes.some(function (n) { return n.id === ownId && n.created_by === OTHER; }));
    var ownedChild = (await call(TOK.b, { action: 'create_node', parent_id: ownId, name: 'Inside' })).j.id;
    check('the creator can upload and share inside their vault', !!ownedChild && (await call(TOK.b, { action: 'upload_start', node_id: ownedChild, file_name: 'test.pdf', size: 10 })).status === 200 &&
      (await call(TOK.b, { action: 'tree' })).j.nodes.some(function (n) { return n.id === ownedChild && n.can_share; }));
    check('super admin automatically sees it too, other users cannot see it', (await call(TOK.s, { action: 'files', node_id: ownedChild })).status === 200 && (await call(TOK.a, { action: 'files', node_id: ownedChild })).status === 403);
    check('administrator can distinguish same-name vaults by creator', (await call(TOK.s, { action: 'tree' })).j.nodes.some(function (n) { return n.id === ownId && n.creator_name === 'Omar Other'; }));
    check('no new file or history access elsewhere', (await call(TOK.b, { action: 'open', file_id: FILE1 })).status === 403 && (await call(TOK.b, { action: 'history', node_id: VAULT })).status === 403);
    check('people picker is restricted to owned vaults and omits automatic access', (await call(TOK.b, { action: 'people', node_id: ownedChild })).j.people.every(function (p) { return p.id === STAFF; }) &&
      (await call(TOK.b, { action: 'people', node_id: FVW })).status === 403);
    check('creator shares their vault and the grant covers its folders', (await call(TOK.b, { action: 'grant', node_id: ownId, user_id: STAFF })).status === 200 &&
      (await call(TOK.a, { action: 'files', node_id: ownedChild })).j.upload === false);
    check('no delegation of sharing rights', (await call(TOK.a, { action: 'grant', node_id: ownedChild, user_id: STAFF })).status === 403);
    check('automatic access cannot be reduced to a view grant', (await call(TOK.b, { action: 'grant', node_id: ownId, user_id: SUPER })).status === 409 &&
      (await call(TOK.s, { action: 'grant', node_id: ownId, user_id: OTHER })).status === 409);
    var foreignGrant = (await call(TOK.s, { action: 'grants', node_id: FVW })).j.grants[0];
    check('a forged node ID cannot revoke a grant elsewhere', (await call(TOK.b, { action: 'revoke', node_id: ownId, grant_id: foreignGrant.id })).status === 403 &&
      (await call(TOK.b, { action: 'files', node_id: FVW })).status === 200);
    await call(TOK.s, { action: 'grant', node_id: FUP, user_id: OTHER, can_upload: true });
    check('even creating a folder in another vault never confers sharing rights', (await call(TOK.b, { action: 'grant', node_id: made.id, user_id: STAFF })).status === 403 &&
      (await call(TOK.b, { action: 'grants', node_id: made.id })).status === 403);
    var ownGrant = (await call(TOK.b, { action: 'grants', node_id: ownId })).j.grants[0];
    check('creator can revoke and the recipient loses access', (await call(TOK.b, { action: 'revoke', grant_id: ownGrant.id })).status === 200 &&
      (await call(TOK.a, { action: 'files', node_id: ownedChild })).status === 403);
    createSwitch.has_access = false;
    check('turning creation off keeps ownership but prevents another vault', (await call(TOK.b, { action: 'create_node', name: 'Another' })).status === 403 &&
      (await call(TOK.b, { action: 'grants', node_id: ownedChild })).status === 200);
    await call(TOK.s, { action: 'archive_node', node_id: ownId });
    check('archiving hides the entire tree even from the creator', (await call(TOK.b, { action: 'files', node_id: ownedChild })).status === 403 &&
      (await call(TOK.b, { action: 'grant', node_id: ownedChild, user_id: STAFF })).status === 403);
    S.users[2].role = 'super_admin';
    check('a different super admin has no automatic Vault access', (await call(TOK.b, { action: 'files', node_id: VAULT })).status === 403 &&
      (await call(TOK.b, { action: 'grant', node_id: VAULT, user_id: STAFF })).status === 403);
    S.users[2].role = 'admin';
    S.vault_grants = []; S.vault_nodes = []; createSwitch.has_access = true;
    check('creator sees the menu and New vault with zero existing grants', (await call(TOK.b, { action: 'me' })).j.any && (await call(TOK.b, { action: 'tree' })).j.can_create);
    S.module_permissions = [];
    check('missing administrator configuration fails closed', (await call(TOK.s, { action: 'tree' })).status === 503);

    console.log('9. the rules (pure) and the code');
    var byId = V.indexNodes([{ id: 'v', parent_id: null, name: 'V' }, { id: 'a', parent_id: 'v', name: 'A' }, { id: 'b', parent_id: 'a', name: 'B', archived_at: 'x' }, { id: 'c', parent_id: 'b', name: 'C' }]);
    var gm = V.grantMap([{ node_id: 'v', user_id: 'u', can_upload: false }, { node_id: 'a', user_id: 'u', can_upload: true }, { node_id: 'v', user_id: 'z', can_upload: true, revoked_at: 'x' }], 'u');
    check('a grant above covers below; upload from any covering grant; archived above hides', V.accessFor(byId, gm, 'a', false).upload === true && V.accessFor(byId, gm, 'v', false).upload === false && V.accessFor(byId, gm, 'c', false).view === false);
    check('a revoked grant never counts', V.accessFor(byId, V.grantMap([{ node_id: 'v', user_id: 'z', can_upload: true, revoked_at: 'x' }], 'z'), 'a', false).view === false);
    check('file names: no path, no quotes or control characters; ".." refused', V.cleanFileName('a/b\\c"d\u0001.pdf') === 'cd.pdf' && V.cleanFileName('..') === null && V.cleanFileName('') === null);
    check('open in the tab only PDF / pictures / plain text (never HTML or SVG)', V.opensInline('application/pdf') && V.opensInline('image/png') && !V.opensInline('text/html') && !V.opensInline('image/svg+xml'));
    var src = read('src/app/api/vault/route.js');
    var body = src.split('\n').filter(function (l) { return !/^\s*\/\//.test(l); }).join('\n');
    check('route: var + concat only (no arrows, template literals or const besides "export const dynamic")', body.indexOf('=>') < 0 && body.indexOf('`') < 0 && (body.match(/\bconst\b/g) || []).length === 1 && /export const dynamic/.test(body));
    check('route: never delete / remove; never a public link', !/\.delete\(|\.remove\(|getPublicUrl|public:\s*true/.test(body));
    check('route: identity from the verified sign-in (authorizeBankVisibility), no "use client" import', /authorizeBankVisibility\(req, createClient, process\.env\)/.test(src) && !/from '..\/..\/..\/components/.test(src));
    var lib = read('src/lib/vault-access.js');
    check('vault-access.js is a plain module (not "use client"), 60-second links, the vault-private bucket', lib.indexOf("'use client'") < 0 && V.SIGNED_LINK_SECONDS === 60 && V.VAULT_BUCKET === 'vault-private' && V.MAX_FILE_BYTES === 52428800);
    var comp = read('src/components/VaultTab.jsx');
    check('screen: calls /api/vault through hubFetch (sign-in token), uploads with uploadToSignedUrl, no browser pop-ups', /hubFetch\('\/api\/vault'/.test(comp) && /uploadToSignedUrl\(/.test(comp) && !/window\.(confirm|prompt|alert)\(|\balert\(/.test(comp));
    var page = read('src/app/page.jsx');
    check('menu: Vault tab, mounted, shown only by the server answer (vaultAccess), in its own DOCUMENTS group', /\{ id: 'vault', label: 'Vault/.test(page) && /tab === 'vault' && \(/.test(page) && /if \(t\.id === 'vault'\) \{ return vaultAccess === true; \}/.test(page)
      && /\{ group: 'DOCUMENTS', items: \['vault'\] \}/.test(page) && /vault:'Documents'/.test(page) && /action: 'me'/.test(page));
    var reg = JSON.parse(read('src/lib/hub-nav-registry.json'));
    check('new menu: Team → Vault', reg.groups.some(function (g) { return g.id === 'team' && g.screens.some(function (s) { return s.id === 'vault' && s.tabs[0].t === 'vault'; }); }));
  } catch (e) { fail++; console.log('  ✗ crashed: ' + (e && e.stack || e)); }
  try { fs.unlinkSync(stubPath); } catch (eU) { /* already gone */ }
  console.log('\nDocument Vault: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();

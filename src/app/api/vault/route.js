// Document Vault (Max, 6 Dec 2026: "We need to create a vault to hold special documentation ... one could be for employee documents,
// one could be for tax documents ... separate files within the vault, and I can give specific people access to those different files").
// ONE route, POST { action, ... }. Every call:
//   1. the caller = the VERIFIED sign-in token (authorizeBankVisibility: Supabase checks the token, the server maps it to one active Hub
//      person; a person id in the body is never used). Accountants limited to the Tax pack are refused by the accountant fence.
//   2. the super admin may do everything (create vaults / folders, upload anywhere, give / take access, remove, bring back, history).
//      Explicit vault.create lets a person start separate vaults. Only root ownership confers sharing on that tree.
//      Other access comes from grants on a node or above it, including upload when allowed.
//   3. files are never sent through the Hub: upload goes straight to the PRIVATE bucket "vault-private" through a one-time signed upload
//      place; opening / downloading is a 60-second signed link made only after the check AND after the history line is written.
//   4. a history line (vault_events) for every create, rename, upload, open, download, access change, remove and bring-back.
//   5. nothing is ever deleted: "Remove" = archived_at (only the super admin sees and restores archived items); the database refuses
//      any DELETE on the vault tables (vault.sql).
// Fails closed: no sign-in, unreadable grants or a missing table → refused, nothing shown. SWC-safe: var + string concat only.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { authorizeBankVisibility } from '../../../lib/bank-visibility';
import { vaultAdminId } from '../../../lib/vault-admin';
import { VAULT_BUCKET, MAX_FILE_BYTES, SIGNED_LINK_SECONDS, MAX_DEPTH, indexNodes, grantMap, ownsVault, accessFor, visibleTree, subtreeIds, chainOf, isHiddenByArchive,
  cleanName, cleanFileName, storagePathFor, isUuid, opensInline } from '../../../lib/vault-access';

export const dynamic = 'force-dynamic';
var HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' };
var PAGE = 1000;
var MAX_PAGES = 50;
function fail(msg, st) { return NextResponse.json({ ok: false, error: msg }, { status: st || 400, headers: HEADERS }); }
function done(body) { return NextResponse.json(Object.assign({ ok: true }, body || {}), { headers: HEADERS }); }
function missingTable(e) { return !!(e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || /does not exist|schema cache/i.test(String(e.message || '')))); }
function dbFail(e) { return missingTable(e) ? fail('The Vault is not installed yet (database update pending). Nothing was shown or changed.', 503) : fail('The Vault could not be read right now. Nothing was shown or changed — try again.', 503); }
var SUPER_ONLY = 'Only the super admin can do this.';
var NO_ACCESS = 'You do not have access to this vault or folder.';

// → { db, me, superAdmin } | { error, status }
async function whoIsAsking(req) {
  var access;
  try { access = await authorizeBankVisibility(req, createClient, process.env); }
  catch (e) { var st = (e && e.status) || 401; return { error: st === 401 ? 'Sign in again — your sign-in could not be verified.' : ((e && e.message) || 'Your sign-in could not be verified.'), status: st }; }
  if (!access || !access.db || !access.profileId) { return { error: 'Sign in again — your sign-in could not be verified.', status: 401 }; }
  var adminId = await vaultAdminId(access.db);
  if (!adminId) { return { error: 'Vault access could not be verified.', status: 503 }; }
  return { db: access.db, me: String(access.profileId), adminId: adminId,
    superAdmin: access.isVerifiedSuperAdmin === true && access.profileId === adminId };
}

async function readAll(db, table, cols, filter) {
  var all = [];
  for (var p = 0; p < MAX_PAGES; p++) {
    var q = db.from(table).select(cols);
    if (filter) { q = filter(q); }
    var r = await q.range(p * PAGE, p * PAGE + PAGE - 1);
    if (r.error) { return { error: r.error }; }
    var got = Array.isArray(r.data) ? r.data : [];
    all = all.concat(got);
    if (got.length < PAGE) { return { rows: all }; }
  }
  return { error: { message: 'too many rows' } };
}
var NODE_COLS = 'id, parent_id, kind, name, created_by, created_at, archived_at, archived_by';
var GRANT_COLS = 'id, node_id, user_id, can_upload, granted_by, granted_at, revoked_at, revoked_by';
var FILE_COLS = 'id, node_id, file_name, storage_path, content_type, size_bytes, status, uploaded_by, uploaded_at, archived_at, archived_by';

// nodes + this person's live grants (super admin: no grants needed)
async function loadWorld(db, who) {
  var n = await readAll(db, 'vault_nodes', NODE_COLS);
  if (n.error) { return { error: n.error }; }
  var g = { rows: [] };
  if (!who.superAdmin) {
    g = await readAll(db, 'vault_grants', GRANT_COLS, function (q) { return q.eq('user_id', who.me).is('revoked_at', null); });
    if (g.error) { return { error: g.error }; }
  }
  var byId = indexNodes(n.rows);
  return { nodes: n.rows, byId: byId, grants: g.rows, gm: grantMap(g.rows, who.me, n.rows) };
}

async function logEvent(db, row) {
  var r = await db.from('vault_events').insert({ actor_id: row.actor_id, action: row.action, node_id: row.node_id || null, file_id: row.file_id || null,
    target_user_id: row.target_user_id || null, detail: row.detail || {} });
  return r && r.error ? r.error : null;
}

async function peopleById(db, ids) {
  var want = ids.filter(function (x, i) { return x && ids.indexOf(x) === i; });
  var m = Object.create(null);
  if (!want.length) { return m; }
  var r = await db.from('users').select('id, name, email').in('id', want);
  ((r && r.data) || []).forEach(function (u) { m[u.id] = u.name || u.email || 'Someone'; });
  return m;
}

async function fileRow(db, id) {
  var r = await db.from('vault_files').select(FILE_COLS).eq('id', id).maybeSingle();
  if (r.error) { return { error: r.error }; }
  return { row: r.data || null };
}

export async function POST(req) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) { return fail('Server key missing.', 500); }
  var who = await whoIsAsking(req); if (who.error) { return fail(who.error, who.status); }
  var body; try { body = await req.json(); } catch (eJ) { return fail('Valid JSON is required.'); }
  if (!body || typeof body !== 'object') { return fail('Valid JSON is required.'); }
  var action = String(body.action || '');
  var db = who.db;
  var w;
  var canCreate = who.superAdmin;
  if (!canCreate && (action === 'me' || action === 'tree' || (action === 'create_node' && body.parent_id == null))) {
    var perm = await db.from('module_permissions').select('has_access').eq('user_id', who.me).eq('module_name', 'vault.create').maybeSingle();
    if (perm.error) { return dbFail(perm.error); }
    canCreate = !!(perm.data && perm.data.has_access === true);
  }

  // ── does this person have anything in the Vault? (the menu shows the Vault only then; the super admin always)
  if (action === 'me') {
    if (canCreate) { return done({ super_admin: who.superAdmin, any: true, can_create: true }); }
    w = await loadWorld(db, who); if (w.error) { return missingTable(w.error) ? done({ super_admin: false, any: false, installed: false }) : dbFail(w.error); }
    var any = Object.keys(w.gm).some(function (id) { return accessFor(w.byId, w.gm, id, false).view; });
    return done({ super_admin: false, any: any });
  }

  // ── the vaults / folders this person sees
  if (action === 'tree') {
    w = await loadWorld(db, who); if (w.error) { return dbFail(w.error); }
    var tree = visibleTree(w.nodes, w.grants, who.me, who.superAdmin, who.superAdmin && body.include_archived === true);
    if (who.superAdmin) {
      var lg = await readAll(db, 'vault_grants', 'node_id', function (q) { return q.is('revoked_at', null); });
      if (lg.error) { return dbFail(lg.error); }
      var cnt = Object.create(null); lg.rows.forEach(function (g) { cnt[g.node_id] = (cnt[g.node_id] || 0) + 1; });
      var creators = await peopleById(db, w.nodes.filter(function (n) { return !n.parent_id; }).map(function (n) { return n.created_by; }));
      tree.forEach(function (t) {
        t.people = cnt[t.id] || 0;
        var owner = w.byId[t.id].created_by;
        if (t.kind === 'vault' && owner && owner !== who.me) { t.creator_name = creators[owner] || 'Another creator'; }
      });
    }
    return done({ super_admin: who.superAdmin, can_create: canCreate, nodes: tree });
  }

  // ── the files in one vault / folder
  if (action === 'files') {
    if (!isUuid(body.node_id)) { return fail('Pick a vault or folder.'); }
    w = await loadWorld(db, who); if (w.error) { return dbFail(w.error); }
    var acc = accessFor(w.byId, w.gm, body.node_id, who.superAdmin);
    if (!acc.view) { return fail(NO_ACCESS, 403); }
    var fr = await readAll(db, 'vault_files', FILE_COLS, function (q) { return q.eq('node_id', body.node_id).eq('status', 'active'); });
    if (fr.error) { return dbFail(fr.error); }
    var showArchived = who.superAdmin && body.include_archived === true;
    var files = fr.rows.filter(function (f) { return showArchived || !f.archived_at; });
    var names = await peopleById(db, files.map(function (f) { return f.uploaded_by; }));
    return done({ upload: acc.upload, files: files.map(function (f) {
      return { id: f.id, file_name: f.file_name, content_type: f.content_type, size_bytes: f.size_bytes, uploaded_at: f.uploaded_at,
        uploaded_by_name: names[f.uploaded_by] || '', archived: !!f.archived_at, archived_at: f.archived_at || null, opens_inline: opensInline(f.content_type) };
    }).sort(function (a, b) { return String(b.uploaded_at).localeCompare(String(a.uploaded_at)); }) });
  }

  // ── open / download one file: check → history line → 60-second signed link
  if (action === 'open') {
    if (!isUuid(body.file_id)) { return fail('Pick a file.'); }
    var fo = await fileRow(db, body.file_id); if (fo.error) { return dbFail(fo.error); }
    var f0 = fo.row;
    if (!f0 || f0.status !== 'active') { return fail('That file was not found.', 404); }
    w = await loadWorld(db, who); if (w.error) { return dbFail(w.error); }
    if (!accessFor(w.byId, w.gm, f0.node_id, who.superAdmin).view) { return fail(NO_ACCESS, 403); }
    if (f0.archived_at && !who.superAdmin) { return fail('That file was not found.', 404); }
    var asDownload = body.download === true || !opensInline(f0.content_type);
    var le = await logEvent(db, { actor_id: who.me, action: asDownload ? 'download' : 'view', node_id: f0.node_id, file_id: f0.id, detail: { file_name: f0.file_name } });
    if (le) { return fail('The history line could not be written, so the file was not opened. Try again.', 503); }
    var sg = await db.storage.from(VAULT_BUCKET).createSignedUrl(f0.storage_path, SIGNED_LINK_SECONDS, asDownload ? { download: f0.file_name } : undefined);
    if (!sg || sg.error || !sg.data || !sg.data.signedUrl) { return fail('The file could not be opened right now. Try again.', 503); }
    return done({ url: sg.data.signedUrl, download: asDownload, expires_in: SIGNED_LINK_SECONDS });
  }

  // ── upload, step 1: check the upload right, keep a pending line, hand out a one-time signed upload place
  if (action === 'upload_start') {
    if (!isUuid(body.node_id)) { return fail('Pick a vault or folder.'); }
    var fname = cleanFileName(body.file_name); if (!fname) { return fail('The file needs a name (up to 255 characters).'); }
    var size = Number(body.size);
    if (!isFinite(size) || size <= 0) { return fail('That file is empty.'); }
    if (size > MAX_FILE_BYTES) { return fail('That file is bigger than 50 MB. Nothing was uploaded.', 413); }
    w = await loadWorld(db, who); if (w.error) { return dbFail(w.error); }
    var ua = accessFor(w.byId, w.gm, body.node_id, who.superAdmin);
    if (!ua.view) { return fail(NO_ACCESS, 403); }
    if (!ua.upload) { return fail('You may view this folder but not upload into it.', 403); }
    if (isHiddenByArchive(w.byId, body.node_id)) { return fail('This folder is removed (archived). Bring it back first.', 409); }
    var fid = randomUUID();
    var spath = storagePathFor(body.node_id, fid);
    var ctype = String(body.content_type || '').slice(0, 120) || 'application/octet-stream';
    var ins = await db.from('vault_files').insert({ id: fid, node_id: body.node_id, file_name: fname, storage_path: spath, content_type: ctype,
      size_bytes: Math.round(size), status: 'pending', uploaded_by: who.me });
    if (ins && ins.error) { return dbFail(ins.error); }
    var su = await db.storage.from(VAULT_BUCKET).createSignedUploadUrl(spath);
    if (!su || su.error || !su.data || !su.data.token) { return fail('The upload could not start. Try again.', 503); }
    return done({ file_id: fid, bucket: VAULT_BUCKET, path: spath, token: su.data.token });
  }

  // ── upload, step 2: the file must really be in the bucket; then it shows in the folder and the history line is written
  if (action === 'upload_done') {
    if (!isUuid(body.file_id)) { return fail('Pick a file.'); }
    var fu = await fileRow(db, body.file_id); if (fu.error) { return dbFail(fu.error); }
    var f1 = fu.row;
    if (!f1) { return fail('That upload was not found.', 404); }
    if (String(f1.uploaded_by) !== who.me) { return fail('Only the person who uploaded the file can finish the upload.', 403); }
    if (f1.status === 'active') { return done({ file_id: f1.id, already: true }); }
    w = await loadWorld(db, who); if (w.error) { return dbFail(w.error); }
    var ua2 = accessFor(w.byId, w.gm, f1.node_id, who.superAdmin);
    if (!ua2.upload) { return fail('Your upload access to this folder was taken away. The file was not added.', 403); }
    var slash = f1.storage_path.lastIndexOf('/');
    var ls = await db.storage.from(VAULT_BUCKET).list(f1.storage_path.substring(0, slash), { search: f1.storage_path.substring(slash + 1), limit: 10 });
    var obj = ls && !ls.error && Array.isArray(ls.data) ? ls.data.filter(function (o) { return o && o.name === f1.storage_path.substring(slash + 1); })[0] : null;
    if (!obj) { return fail('The file did not arrive in the Vault. Upload it again.', 409); }
    var meta = obj.metadata || {};
    var realSize = Number(meta.size); var realType = meta.mimetype ? String(meta.mimetype).slice(0, 120) : f1.content_type;
    var up = await db.from('vault_files').update({ status: 'active', size_bytes: isFinite(realSize) && realSize >= 0 ? Math.round(realSize) : f1.size_bytes, content_type: realType })
      .eq('id', f1.id).eq('status', 'pending');
    if (up && up.error) { return dbFail(up.error); }
    var le2 = await logEvent(db, { actor_id: who.me, action: 'upload', node_id: f1.node_id, file_id: f1.id, detail: { file_name: f1.file_name, size_bytes: isFinite(realSize) ? realSize : null } });
    if (le2) { return fail('The file was added, but its history line could not be written. Tell the super admin.', 500); }
    return done({ file_id: f1.id });
  }

  if (action === 'create_node') {
    var parent = body.parent_id == null ? null : body.parent_id;
    if (parent === null && !canCreate) { return fail('You need permission to create a vault.', 403); }
    if (parent !== null && !isUuid(parent)) { return fail(NO_ACCESS, 403); }
    var nm = cleanName(body.name); if (!nm) { return fail('Type a name (1 to 120 characters).'); }
    if (parent) {
      w = await loadWorld(db, who); if (w.error) { return dbFail(w.error); }
      var fAcc = accessFor(w.byId, w.gm, parent, who.superAdmin);
      if (!fAcc.view) { return fail(NO_ACCESS, 403); }
      if (!fAcc.upload) { return fail('Adding a folder here needs upload access.', 403); }
      if (!w.byId[parent]) { return fail('That vault or folder was not found.', 404); }
      if (isHiddenByArchive(w.byId, parent)) { return fail('That vault or folder is removed (archived). Bring it back first.', 409); }
      if (chainOf(w.byId, parent).length >= MAX_DEPTH) { return fail('Folders can go ' + MAX_DEPTH + ' levels deep at most.'); }
      var twin = w.nodes.some(function (x) { return x.parent_id === parent && !x.archived_at && String(x.name).toLowerCase() === nm.toLowerCase(); });
      if (twin) { return fail('A folder named "' + nm + '" is already there.', 409); }
    } else {
      // Private names in another person's vault list must not affect creation.
      var vr = await readAll(db, 'vault_nodes', 'id, name, archived_at', function (q) { return q.is('parent_id', null).eq('created_by', who.me); });
      if (vr.error) { return dbFail(vr.error); }
      if (vr.rows.some(function (x) { return !x.archived_at && String(x.name).toLowerCase() === nm.toLowerCase(); })) { return fail('A vault named "' + nm + '" already exists.', 409); }
    }
    var nid = randomUUID();
    var cr = await db.from('vault_nodes').insert({ id: nid, parent_id: parent, kind: parent ? 'folder' : 'vault', name: nm, created_by: who.me });
    if (cr && cr.error) { return dbFail(cr.error); }
    await logEvent(db, { actor_id: who.me, action: parent ? 'create_folder' : 'create_vault', node_id: nid, detail: { name: nm } });
    return done({ id: nid });
  }

  // Resolve a revoke from the stored grant. A caller-supplied node could belong to a different vault.
  var rg;
  if (action === 'revoke') {
    if (!isUuid(body.grant_id)) { return fail(NO_ACCESS, 403); }
    rg = await db.from('vault_grants').select(GRANT_COLS).eq('id', body.grant_id).maybeSingle();
    if (rg.error) { return dbFail(rg.error); }
    if (!rg.data) { return fail(NO_ACCESS, 403); }
  }
  if (!who.superAdmin) {
    if (['people', 'grants', 'grant', 'revoke'].indexOf(action) < 0) { return fail(SUPER_ONLY, 403); }
    var targetNode = rg ? rg.data.node_id : body.node_id;
    if (!isUuid(targetNode)) { return fail(NO_ACCESS, 403); }
    w = await loadWorld(db, who); if (w.error) { return dbFail(w.error); }
    if (!ownsVault(w.byId, w.gm, targetNode)) { return fail(NO_ACCESS, 403); }
  }

  if (action === 'rename_node') {
    if (!isUuid(body.node_id)) { return fail('Pick a vault or folder.'); }
    var nn = cleanName(body.name); if (!nn) { return fail('Type a name (1 to 120 characters).'); }
    w = await loadWorld(db, who); if (w.error) { return dbFail(w.error); }
    var rn = w.byId[body.node_id]; if (!rn) { return fail('That vault or folder was not found.', 404); }
    if (rn.name === nn) { return done({ unchanged: true }); }
    var rr = await db.from('vault_nodes').update({ name: nn }).eq('id', rn.id);
    if (rr && rr.error) { return dbFail(rr.error); }
    await logEvent(db, { actor_id: who.me, action: 'rename', node_id: rn.id, detail: { from: rn.name, to: nn } });
    return done({});
  }

  if (action === 'archive_node' || action === 'restore_node') {
    if (!isUuid(body.node_id)) { return fail('Pick a vault or folder.'); }
    w = await loadWorld(db, who); if (w.error) { return dbFail(w.error); }
    var an = w.byId[body.node_id]; if (!an) { return fail('That vault or folder was not found.', 404); }
    var arch = action === 'archive_node';
    if (arch === !!an.archived_at) { return done({ unchanged: true }); }
    var ar = await db.from('vault_nodes').update(arch ? { archived_at: new Date().toISOString(), archived_by: who.me } : { archived_at: null, archived_by: null }).eq('id', an.id);
    if (ar && ar.error) { return dbFail(ar.error); }
    await logEvent(db, { actor_id: who.me, action: action, node_id: an.id, detail: { name: an.name } });
    return done({});
  }

  if (action === 'archive_file' || action === 'restore_file') {
    if (!isUuid(body.file_id)) { return fail('Pick a file.'); }
    var fa = await fileRow(db, body.file_id); if (fa.error) { return dbFail(fa.error); }
    if (!fa.row || fa.row.status !== 'active') { return fail('That file was not found.', 404); }
    var archF = action === 'archive_file';
    if (archF === !!fa.row.archived_at) { return done({ unchanged: true }); }
    var af = await db.from('vault_files').update(archF ? { archived_at: new Date().toISOString(), archived_by: who.me } : { archived_at: null, archived_by: null }).eq('id', fa.row.id);
    if (af && af.error) { return dbFail(af.error); }
    await logEvent(db, { actor_id: who.me, action: action, node_id: fa.row.node_id, file_id: fa.row.id, detail: { file_name: fa.row.file_name } });
    return done({});
  }

  // The designated administrator and the creator already have access.
  if (action === 'people') {
    var omit = who.me;
    if (isUuid(body.node_id)) {
      w = w || await loadWorld(db, who); if (w.error) { return dbFail(w.error); }
      var path = chainOf(w.byId, body.node_id);
      if (path.length) { omit = path[path.length - 1].created_by; }
    }
    var pr = await db.from('users').select('id, name, email, role, active').order('name', { ascending: true });
    if (pr.error) { return dbFail(pr.error); }
    return done({ people: (pr.data || []).filter(function (u) { return u.active !== false && u.id !== who.adminId && u.id !== omit && u.role !== 'accountant'; })
      .map(function (u) { return { id: u.id, name: u.name || u.email || 'Someone', email: who.superAdmin ? u.email || '' : '' }; }) });
  }

  // who has access to one vault / folder: given here, and given above (which also covers it)
  if (action === 'grants') {
    if (!isUuid(body.node_id)) { return fail('Pick a vault or folder.'); }
    w = w || await loadWorld(db, who); if (w.error) { return dbFail(w.error); }
    if (!w.byId[body.node_id]) { return fail('That vault or folder was not found.', 404); }
    var chainIds = chainOf(w.byId, body.node_id).map(function (n) { return n.id; });
    var gr = await readAll(db, 'vault_grants', GRANT_COLS, function (q) { return q.in('node_id', chainIds).is('revoked_at', null); });
    if (gr.error) { return dbFail(gr.error); }
    var gNames = await peopleById(db, gr.rows.map(function (g) { return g.user_id; }).concat(gr.rows.map(function (g) { return g.granted_by; })));
    return done({ grants: gr.rows.map(function (g) {
      return { id: g.id, user_id: g.user_id, name: gNames[g.user_id] || 'Someone', can_upload: g.can_upload === true, granted_at: g.granted_at,
        granted_by_name: gNames[g.granted_by] || '', here: g.node_id === body.node_id, from_name: g.node_id === body.node_id ? '' : (w.byId[g.node_id] ? w.byId[g.node_id].name : '') };
    }) });
  }

  // give (or change) one person's access to one vault / folder — a change keeps the old line (revoked) and adds a new one
  if (action === 'grant') {
    if (!isUuid(body.node_id) || !isUuid(body.user_id)) { return fail('Pick a folder and a person.'); }
    var canUp = body.can_upload === true;
    w = w || await loadWorld(db, who); if (w.error) { return dbFail(w.error); }
    if (!w.byId[body.node_id]) { return fail('That vault or folder was not found.', 404); }
    var ancestors = chainOf(w.byId, body.node_id);
    if (who.adminId === body.user_id.toLowerCase()) { return fail('The Vault super admin already has access.', 409); }
    if (ancestors[ancestors.length - 1].created_by === body.user_id.toLowerCase()) { return fail('The vault creator already has access.', 409); }
    var pu = await db.from('users').select('id, name, email, role, active').eq('id', body.user_id).maybeSingle();
    if (pu.error) { return dbFail(pu.error); }
    if (!pu.data || pu.data.active === false) { return fail('That person was not found or is not active.', 404); }
    if (pu.data.role === 'accountant') { return fail('Accountants limited to the Tax pack cannot open the Vault yet.', 409); }
    var ex = await db.from('vault_grants').select(GRANT_COLS).eq('node_id', body.node_id).eq('user_id', body.user_id).is('revoked_at', null);
    if (ex.error) { return dbFail(ex.error); }
    var live = (ex.data || [])[0] || null;
    if (live && (live.can_upload === true) === canUp) { return done({ unchanged: true }); }
    if (live) {
      var rv = await db.from('vault_grants').update({ revoked_at: new Date().toISOString(), revoked_by: who.me }).eq('id', live.id).is('revoked_at', null);
      if (rv && rv.error) { return dbFail(rv.error); }
    }
    var gi = await db.from('vault_grants').insert({ node_id: body.node_id, user_id: body.user_id, can_upload: canUp, granted_by: who.me });
    if (gi && gi.error) { return dbFail(gi.error); }
    await logEvent(db, { actor_id: who.me, action: live ? 'change_access' : 'grant', node_id: body.node_id, target_user_id: body.user_id,
      detail: { can_upload: canUp, was_upload: live ? live.can_upload === true : null } });
    return done({});
  }

  if (action === 'revoke') {
    if (rg.data.revoked_at) { return done({ unchanged: true }); }
    var rk = await db.from('vault_grants').update({ revoked_at: new Date().toISOString(), revoked_by: who.me }).eq('id', rg.data.id).is('revoked_at', null);
    if (rk && rk.error) { return dbFail(rk.error); }
    await logEvent(db, { actor_id: who.me, action: 'revoke', node_id: rg.data.node_id, target_user_id: rg.data.user_id, detail: { can_upload: rg.data.can_upload === true } });
    return done({});
  }

  // the history of one vault / folder and everything under it (newest first)
  if (action === 'history') {
    if (!isUuid(body.node_id)) { return fail('Pick a vault or folder.'); }
    w = await loadWorld(db, who); if (w.error) { return dbFail(w.error); }
    if (!w.byId[body.node_id]) { return fail('That vault or folder was not found.', 404); }
    var ids = subtreeIds(w.nodes, body.node_id);
    var ev = await db.from('vault_events').select('id, at, actor_id, action, node_id, file_id, target_user_id, detail').in('node_id', ids).order('at', { ascending: false }).limit(500);
    if (ev.error) { return dbFail(ev.error); }
    var rows = ev.data || [];
    var hn = await peopleById(db, rows.map(function (e) { return e.actor_id; }).concat(rows.map(function (e) { return e.target_user_id; })));
    return done({ events: rows.map(function (e) {
      return { id: e.id, at: e.at, action: e.action, who: hn[e.actor_id] || 'Someone', target: e.target_user_id ? (hn[e.target_user_id] || 'Someone') : '',
        where: w.byId[e.node_id] ? w.byId[e.node_id].name : '', detail: e.detail || {} };
    }) });
  }

  return fail('Unknown action.');
}

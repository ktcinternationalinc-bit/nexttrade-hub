// Document Vault — the access rules, pure (no database, no React). Max, 6 Dec 2026: "create a vault ... employee documents ... tax
// documents ... separate files within the vault, and I can give specific people access to those different files in the vault."
// Shared by the Vault API and the accounting portal document list and download checks.
//   • a vault is a top-level node; folders sit inside a vault or another folder (any depth);
//   • a grant on a vault / folder covers that node and everything under it; nobody sees a node without a grant on it or above it;
//   • the creator of a top-level vault can upload and share throughout it. Creating a folder never confers ownership.
//   • an archived node hides itself and everything under it from everyone but the super admin;
//   • only the designated Vault super admin sees everything, archived included.
// SWC-safe: var + string concat, no arrows / const / template literals.

export var VAULT_BUCKET = 'vault-private';
export var MAX_FILE_BYTES = 52428800; // 50 MB = the bucket limit in the SQL
export var SIGNED_LINK_SECONDS = 60;
export var MAX_NAME = 120;
export var MAX_FILE_NAME = 255;
export var MAX_DEPTH = 12;

function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

// id → node
export function indexNodes(nodes) {
  var m = Object.create(null);
  (nodes || []).forEach(function (n) { if (n && n.id) { m[n.id] = n; } });
  return m;
}

// [the node, its parent, ..., the vault] — stops on a loop or a missing parent
export function chainOf(byId, id) {
  var out = []; var seen = Object.create(null); var cur = byId[id];
  while (cur && !seen[cur.id] && out.length <= MAX_DEPTH + 1) { out.push(cur); seen[cur.id] = 1; cur = cur.parent_id ? byId[cur.parent_id] : null; }
  return out;
}

// archived itself or anywhere above
export function isHiddenByArchive(byId, id) {
  return chainOf(byId, id).some(function (n) { return !!n.archived_at; });
}

export function depthOf(byId, id) { return chainOf(byId, id).length; }

// "Employee documents › Ahmed" (vault first)
export function pathLabel(byId, id) {
  return chainOf(byId, id).slice().reverse().map(function (n) { return n.name; }).join(' › ');
}

// node id → { view, upload } from this person's LIVE grants (revoked ones never count)
export function grantMap(grants, userId, nodes) {
  var m = Object.create(null);
  (nodes || []).forEach(function (n) {
    if (userId && n.kind === 'vault' && n.parent_id === null && n.created_by === userId) {
      m[n.id] = { view: true, upload: true, owner: true };
    }
  });
  (grants || []).forEach(function (g) {
    if (!g || g.revoked_at || String(g.user_id) !== String(userId)) { return; }
    var cur = m[g.node_id] || { view: false, upload: false };
    cur.view = true; if (g.can_upload === true) { cur.upload = true; }
    m[g.node_id] = cur;
  });
  return m;
}

export function ownsVault(byId, gm, nodeId) {
  var chain = chainOf(byId, nodeId);
  var root = chain[chain.length - 1];
  return !!(root && gm[root.id] && gm[root.id].owner && !isHiddenByArchive(byId, nodeId));
}

// What one person may do on one node: { view, upload, via } (via = the node id whose grant opens it)
export function accessFor(byId, gm, nodeId, isSuperAdmin) {
  if (!byId[nodeId]) { return { view: false, upload: false, via: null }; }
  if (isSuperAdmin === true) { return { view: true, upload: true, via: 'super_admin' }; }
  if (isHiddenByArchive(byId, nodeId)) { return { view: false, upload: false, via: null }; }
  var chain = chainOf(byId, nodeId);
  var view = false; var upload = false; var via = null;
  chain.forEach(function (n) {
    if (own(gm, n.id)) { view = true; if (!via) { via = n.id; } if (gm[n.id].upload) { upload = true; } }
  });
  return { view: view, upload: view && upload, via: via };
}

// The nodes one person sees: super admin → all (archived only when asked); others → each node they may view, with
// root = true on a node whose parent they may NOT view (it is shown at the top, with its path as the label).
export function visibleTree(nodes, grants, userId, isSuperAdmin, includeArchived) {
  var byId = indexNodes(nodes);
  var gm = grantMap(grants, userId, nodes);
  var out = [];
  (nodes || []).forEach(function (n) {
    var hidden = isHiddenByArchive(byId, n.id);
    if (isSuperAdmin === true) {
      if (hidden && includeArchived !== true) { return; }
      out.push({ id: n.id, parent_id: n.parent_id || null, kind: n.kind, name: n.name, archived: !!n.archived_at, hidden_by_archive: hidden,
        root: !n.parent_id, path: pathLabel(byId, n.id), upload: true, created_at: n.created_at || null });
      return;
    }
    var a = accessFor(byId, gm, n.id, false);
    if (!a.view) { return; }
    var parentSeen = n.parent_id ? accessFor(byId, gm, n.parent_id, false).view : false;
    out.push({ id: n.id, parent_id: parentSeen ? n.parent_id : null, kind: n.kind, name: n.name, archived: false, hidden_by_archive: false,
      root: !parentSeen, path: pathLabel(byId, n.id), upload: a.upload, can_share: ownsVault(byId, gm, n.id), created_at: n.created_at || null });
  });
  out.sort(function (x, y) { return String(x.path).localeCompare(String(y.path)); });
  return out;
}

// all node ids at and under one node
export function subtreeIds(nodes, rootId) {
  var kids = Object.create(null);
  (nodes || []).forEach(function (n) { if (n.parent_id) { (kids[n.parent_id] = kids[n.parent_id] || []).push(n.id); } });
  var out = []; var seen = Object.create(null); var stack = [rootId];
  while (stack.length) { var id = stack.pop(); if (seen[id]) { continue; } seen[id] = 1; out.push(id); (kids[id] || []).forEach(function (k) { stack.push(k); }); }
  return out;
}

// A vault / folder name: trimmed, inner spaces collapsed, no control characters or slashes; null when unusable.
export function cleanName(v) {
  var s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[\/\\]/g, '-').replace(/\s+/g, ' ').trim();
  if (!s || s.length > MAX_NAME) { return null; }
  return s;
}

// The file name kept for display / download: no path, no control characters; null when unusable.
export function cleanFileName(v) {
  var s = String(v == null ? '' : v).replace(/^.*[\/\\]/, '').replace(/[\u0000-\u001f\u007f"]/g, '').replace(/\s+/g, ' ').trim();
  if (!s || s === '.' || s === '..' || s.length > MAX_FILE_NAME) { return null; }
  return s;
}

// The bytes live at "<folder id>/<file id>" — no person-typed text in the storage place.
export function storagePathFor(nodeId, fileId) { return String(nodeId) + '/' + String(fileId); }

var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(v) { return typeof v === 'string' && UUID_RE.test(v); }

// Opening in the browser tab is allowed only for kinds a browser shows safely (PDF, pictures, plain text); anything else downloads.
var INLINE_TYPES = { 'application/pdf': 1, 'image/png': 1, 'image/jpeg': 1, 'image/gif': 1, 'image/webp': 1, 'text/plain': 1 };
export function opensInline(contentType) { return INLINE_TYPES[String(contentType || '').toLowerCase().split(';')[0].trim()] === 1; }

export function sizeLabel(n) {
  var b = Number(n);
  if (!isFinite(b) || b < 0) { return ''; }
  if (b < 1024) { return b + ' B'; }
  if (b < 1048576) { return (Math.round(b / 102.4) / 10) + ' KB'; }
  return (Math.round(b / 104857.6) / 10) + ' MB';
}

// The words shown for one history line
var ACTION_WORDS = {
  create_vault: 'created the vault', create_folder: 'created the folder', rename: 'renamed', archive_node: 'removed (archived)',
  restore_node: 'brought back', upload: 'uploaded', view: 'opened', download: 'downloaded', archive_file: 'removed (archived) the file',
  restore_file: 'brought back the file', grant: 'gave access to', change_access: 'changed the access of', revoke: 'took away the access of'
};
export function actionWords(a) { return ACTION_WORDS[a] || String(a || ''); }

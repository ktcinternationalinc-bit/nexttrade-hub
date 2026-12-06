// Private files — ONE shared way to put a file into a PRIVATE Supabase bucket and open it again (Training Library, Max 6 Dec 2026;
// written so the Document Vault can use the same helper instead of a second upload system).
//  • the browser never gets a public link and never writes to storage on its own: the SERVER checks the person, then hands out a
//    one-time signed UPLOAD target for one exact path (the browser sends the bytes straight to Supabase Storage, so big files such
//    as videos never pass through Vercel's 4.5 MB limit), and later a short-lived signed OPEN link for one exact path;
//  • only buckets on the allow-list below are ever touched;
//  • nothing here deletes a file (Max: never delete data) — there is no remove function on purpose.
// Server-only (service-role client passed in). SWC-safe: var + concat.

// bucket → what it is for. Add a line to share this helper with another screen (e.g. the Document Vault).
export var PRIVATE_BUCKETS = {
  'training-library': 'Training Library files'
};

export var OPEN_LINK_SECONDS = 600; // a signed open link works for 10 minutes

export function isAllowedBucket(bucket) { return Object.prototype.hasOwnProperty.call(PRIVATE_BUCKETS, String(bucket || '')); }

// A file name that is safe inside a storage path: letters, digits, dot, dash, underscore; keeps the extension; never empty.
export function safeFileName(name) {
  var s = String(name || '').replace(/\\/g, '/');
  s = s.substring(s.lastIndexOf('/') + 1);
  s = s.normalize ? s.normalize('NFKD') : s;
  s = s.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  if (s.length > 120) {
    var dot = s.lastIndexOf('.');
    var ext = dot > 0 && s.length - dot <= 10 ? s.substring(dot) : '';
    s = s.substring(0, 120 - ext.length) + ext;
  }
  return s || 'file';
}

// prefix/yyyy-mm/<random>-<safe name>. prefix must be plain path segments (no '..', no leading slash).
export function safeStoragePath(prefix, fileName, now, random) {
  var p = String(prefix || '').replace(/^\/+|\/+$/g, '');
  if (!p || /(^|\/)\.\.?(\/|$)/.test(p) || !/^[A-Za-z0-9._\/-]+$/.test(p)) { throw new Error('bad storage prefix'); }
  var d = now instanceof Date ? now : new Date();
  var month = d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2);
  var r = String(random || Math.random().toString(36).substring(2, 12)).replace(/[^A-Za-z0-9]/g, '').substring(0, 16) || 'x';
  return p + '/' + month + '/' + r + '-' + safeFileName(fileName);
}

// a path this helper could have made under prefix (used to check what the browser sends back)
export function pathIsUnder(path, prefix) {
  var s = String(path || ''); var p = String(prefix || '').replace(/\/+$/, '') + '/';
  if (s.indexOf(p) !== 0) { return false; }
  if (/(^|\/)\.\.?(\/|$)/.test(s) || !/^[A-Za-z0-9._\/-]+$/.test(s)) { return false; }
  return true;
}

// → { ok, bucket, path, token, signedUrl } | { ok:false, error }
export async function signedUploadTarget(db, bucket, path) {
  if (!isAllowedBucket(bucket)) { return { ok: false, error: 'That file store is not allowed.' }; }
  try {
    var r = await db.storage.from(bucket).createSignedUploadUrl(path);
    if (r.error || !r.data || !r.data.token) { return { ok: false, error: 'The file store did not give an upload link' + (r.error && r.error.message ? ' (' + r.error.message + ')' : '') + '.' }; }
    return { ok: true, bucket: bucket, path: r.data.path || path, token: r.data.token, signedUrl: r.data.signedUrl || null };
  } catch (e) {
    return { ok: false, error: 'The file store could not be reached (' + ((e && e.message) || 'error') + ').' };
  }
}

// → { ok, url } | { ok:false, error }. downloadName: optional, makes the browser save it under that name.
export async function signedOpenLink(db, bucket, path, seconds, downloadName) {
  if (!isAllowedBucket(bucket)) { return { ok: false, error: 'That file store is not allowed.' }; }
  try {
    var opts = downloadName ? { download: String(downloadName) } : undefined;
    var r = await db.storage.from(bucket).createSignedUrl(path, seconds || OPEN_LINK_SECONDS, opts);
    if (r.error || !r.data || !r.data.signedUrl) { return { ok: false, error: 'The file could not be opened' + (r.error && r.error.message ? ' (' + r.error.message + ')' : '') + '.' }; }
    return { ok: true, url: r.data.signedUrl };
  } catch (e) {
    return { ok: false, error: 'The file store could not be reached (' + ((e && e.message) || 'error') + ').' };
  }
}

// Does the file really exist (the browser said it uploaded it)? → { ok, size, mime } | { ok:false, error }
export async function fileInfo(db, bucket, path) {
  if (!isAllowedBucket(bucket)) { return { ok: false, error: 'That file store is not allowed.' }; }
  var slash = path.lastIndexOf('/');
  var folder = slash > 0 ? path.substring(0, slash) : '';
  var name = path.substring(slash + 1);
  try {
    var r = await db.storage.from(bucket).list(folder, { limit: 10, search: name });
    if (r.error) { return { ok: false, error: 'The file store could not be read (' + r.error.message + ').' }; }
    var hit = (r.data || []).filter(function (o) { return o && o.name === name; })[0];
    if (!hit) { return { ok: false, error: 'The upload did not arrive in the file store — try again.' }; }
    var meta = hit.metadata || {};
    return { ok: true, size: Number(meta.size || meta.contentLength || 0) || null, mime: meta.mimetype || null };
  } catch (e) {
    return { ok: false, error: 'The file store could not be reached (' + ((e && e.message) || 'error') + ').' };
  }
}

// The file's bytes (server use only, e.g. for the AI to read it). maxBytes guards memory. → { ok, buffer } | { ok:false, error, tooBig }
export async function readFileBytes(db, bucket, path, maxBytes) {
  if (!isAllowedBucket(bucket)) { return { ok: false, error: 'That file store is not allowed.' }; }
  try {
    var r = await db.storage.from(bucket).download(path);
    if (r.error || !r.data) { return { ok: false, error: 'The file could not be read (' + ((r.error && r.error.message) || 'no data') + ').' }; }
    var ab = await r.data.arrayBuffer();
    if (maxBytes && ab.byteLength > maxBytes) { return { ok: false, tooBig: true, error: 'The file is too big to read here.' }; }
    return { ok: true, buffer: Buffer.from(ab) };
  } catch (e) {
    return { ok: false, error: 'The file store could not be reached (' + ((e && e.message) || 'error') + ').' };
  }
}

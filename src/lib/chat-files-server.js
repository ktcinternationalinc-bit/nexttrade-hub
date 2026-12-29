// v55.83-AKK — files and photos in Messages, server side. Max 26 Dec 2026: "I need the ability to attach a file or a photo on these
// messages as well." Nothing new in the database:
//   the bytes    in the private store of the Document Vault (closed to every browser), under chat/<who uploaded it>/<file id>. Only this
//                server hands out a place to upload to, and a link to open, each for a short time;
//   the record   one line in the Hub's add-only alert record (kind 'chat_file'), written BEFORE the message, under the one key of that
//                send. A message is never seen without its files, and a file whose message was not saved is never seen by anybody.
// A link is given only with a line of a conversation the person is in (chats-server and chat-find-server check that first).
// Nothing is ever changed or deleted. Every function answers and never throws. Server only. SWC-safe: var + string concatenation only.
import { createHash, randomUUID } from 'crypto';
import { VAULT_BUCKET } from './vault-access';
import { CHAT_FILES_MAX, CHAT_FILE_LINK_SECONDS, chatFileName, chatFileRefused, isPicture, mayHaveFiles, opensHere } from './chat-files';

export var CHAT_FILE_RECORD = 'hub_loop_events';
export var CHAT_FILE_KIND = 'chat_file';
var ASKED_TOGETHER = 40; // marks in one question (a longer one makes too long an address)
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function ask(q) { try { var r = await q; return r || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }
function low(v) { return String(v || '').toLowerCase(); }
function folderOf(person) { return 'chat/' + low(person); }
function idIn(person, path) { // the id of a file this person uploaded, or ''
  var p = String(path || ''); var f = folderOf(person) + '/';
  var id = p.indexOf(f) === 0 ? p.substring(f.length) : '';
  return UUID.test(id) ? id : '';
}
export function markOf(chatId, person, key) { return createHash('sha256').update('chat-file|' + low(chatId) + '|' + low(person) + '|' + String(key)).digest('hex'); }

// Step 1: a place to put one file. x = { name, size }. Answers { ok, why, bucket, path, token }.
export async function startFile(db, me, x) {
  var f = x || {};
  var no = chatFileRefused(f.name, f.size); if (no) { return { ok: false, why: no }; }
  if (!UUID.test(low(me))) { return { ok: false, why: 'bad' }; }
  var path = folderOf(me) + '/' + randomUUID();
  var r = await ask(db.storage.from(VAULT_BUCKET).createSignedUploadUrl(path));
  if (r.error || !r.data || !r.data.token) { return { ok: false, why: 'file_failed' }; }
  return { ok: true, bucket: VAULT_BUCKET, path: path, token: r.data.token };
}

// Step 2, when the message is sent: the files it names. Each must be one this person uploaded and must really be there; its size and
// kind are read from the store, never from what the screen says. list = [{ path, name }]. Answers { ok, why, files }.
export async function takeFiles(db, me, list) {
  if (list === undefined || list === null) { return { ok: true, files: [] }; }
  if (!Array.isArray(list)) { return { ok: false, why: 'bad' }; }
  if (!list.length) { return { ok: true, files: [] }; }
  if (list.length > CHAT_FILES_MAX) { return { ok: false, why: 'file_many' }; }
  var ids = list.map(function (f) { return idIn(me, f && f.path); });
  if (ids.some(function (id, i) { return !id || ids.indexOf(id) !== i; })) { return { ok: false, why: 'file_gone' }; }
  var got = await Promise.all(ids.map(function (id) { return ask(db.storage.from(VAULT_BUCKET).list(folderOf(me), { search: id, limit: 5 })); }));
  if (got.some(function (r) { return !!r.error || !Array.isArray(r.data); })) { return { ok: false, why: 'write' }; }
  var files = []; var why = '';
  got.forEach(function (r, i) {
    var o = r.data.filter(function (x) { return x && x.name === ids[i]; })[0];
    var meta = (o && o.metadata) || {};
    if (!o) { why = why || 'file_gone'; return; }
    why = why || chatFileRefused(list[i].name, meta.size);
    files.push({ path: folderOf(me) + '/' + ids[i], name: chatFileName(list[i].name), size: Number(meta.size) || 0, type: String(meta.mimetype || 'application/octet-stream').toLowerCase().substring(0, 120) });
  });
  return why ? { ok: false, why: why } : { ok: true, files: files };
}

// The record of the files of one send, written before its line. The same send again finds it there already. Answers true when it is kept.
export async function keepFiles(db, me, chatId, key, files) {
  var r = await ask(db.from(CHAT_FILE_RECORD).insert({ subject: 'CHAT:' + low(chatId), kind: CHAT_FILE_KIND, actor_id: me, person_id: me, token_hash: markOf(chatId, me, key), data: { files: files } }));
  return !r.error || String(r.error.code || '') === '23505';
}

// v55.83-AKS: files of an agreement (agreement-extras-server.js), as a screen gets them
export async function openLinks(db, files) {
  if (!(files || []).length) { return []; }
  var s = await ask(db.storage.from(VAULT_BUCKET).createSignedUrls(files.map(function (f) { return f.path; }), CHAT_FILE_LINK_SECONDS)); var link = {};
  ((!s.error && s.data) || []).forEach(function (d) { if (d && d.path && d.signedUrl && !d.error) { link[d.path] = d.signedUrl; } });
  return files.map(function (f) { return shownFile(f, link[f.path] || ''); });
}
function shownFile(f, u) { return { name: f.name, size: Number(f.size) || 0, type: f.type || '', picture: !!u && isPicture(f.type), url: u && opensHere(f.type) ? u : '', save: u ? u + (u.indexOf('?') === -1 ? '?' : '&') + 'download=' + encodeURIComponent(f.name) : '', lasts: CHAT_FILE_LINK_SECONDS }; }

// v55.83-AMD — what went with these lines of ONE conversation (read with their send_key), for a quote: { line id: [{ name, type }] }. No link, no
// place. What cannot be read now is left out: the names stand in the words of the line anyway.
export async function filesNamed(db, chatId, lines) {
  var asked = {}; var out = {};
  (lines || []).forEach(function (l) { if (l && l.kind === 'text' && l.send_key && mayHaveFiles(l.body)) { asked[markOf(chatId, l.person_id, l.send_key)] = l; } });
  var marks = Object.keys(asked); var parts = [];
  for (var g = 0; g < marks.length; g += ASKED_TOGETHER) {
    parts.push(ask(db.from(CHAT_FILE_RECORD).select('token_hash, data').eq('subject', 'CHAT:' + low(chatId)).eq('kind', CHAT_FILE_KIND).in('token_hash', marks.slice(g, g + ASKED_TOGETHER)).limit(ASKED_TOGETHER)));
  }
  (await Promise.all(parts)).forEach(function (r) {
    ((!r.error && r.data) || []).forEach(function (row) {
      var l = asked[row.token_hash]; if (!l) { return; }
      out[l.id] = ((row.data && row.data.files) || []).filter(function (f) { return f && idIn(l.person_id, f.path); }).map(function (f) { return { name: String(f.name || ''), type: String(f.type || '') }; });
    });
  });
  return out;
}

// These lines of ONE conversation (read with their send_key) with their files: [{ name, size, type, picture, url, save, lasts }]. url opens it
// in the browser (only kinds a browser shows safely), save downloads it. The key never leaves the server. When the files cannot be read now,
// the line says files_failed and keeps their names.
export async function withFiles(db, chatId, lines) {
  var out = (lines || []).map(function (l) { var c = Object.assign({}, l); delete c.send_key; return c; });
  try {
    var asked = {}; // mark → where the line stands
    (lines || []).forEach(function (l, i) { if (l && l.kind === 'text' && l.send_key && mayHaveFiles(l.body)) { asked[markOf(chatId, l.person_id, l.send_key)] = i; } });
    var marks = Object.keys(asked);
    if (!marks.length) { return out; }
    var parts = [];
    for (var g = 0; g < marks.length; g += ASKED_TOGETHER) {
      parts.push(ask(db.from(CHAT_FILE_RECORD).select('token_hash, person_id, data').eq('subject', 'CHAT:' + low(chatId)).eq('kind', CHAT_FILE_KIND).in('token_hash', marks.slice(g, g + ASKED_TOGETHER)).limit(ASKED_TOGETHER)));
    }
    var got = await Promise.all(parts);
    var fail = function () { marks.forEach(function (m) { out[asked[m]].files_failed = true; }); return out; };
    if (got.some(function (r) { return !!r.error; })) { return fail(); }
    var found = []; var paths = [];
    got.forEach(function (r) {
      (r.data || []).forEach(function (row) {
        var i = asked[row.token_hash]; if (i === undefined) { return; }
        var files = ((row.data && row.data.files) || []).filter(function (f) { return f && idIn(lines[i].person_id, f.path); });
        if (files.length) { found.push({ at: i, files: files }); files.forEach(function (f) { paths.push(f.path); }); }
      });
    });
    if (!paths.length) { return out; } // somebody typed a paper clip themself
    var s = await ask(db.storage.from(VAULT_BUCKET).createSignedUrls(paths, CHAT_FILE_LINK_SECONDS));
    if (s.error || !Array.isArray(s.data)) { found.forEach(function (x) { out[x.at].files_failed = true; }); return out; }
    var link = {};
    s.data.forEach(function (d) { if (d && d.path && d.signedUrl && !d.error) { link[d.path] = d.signedUrl; } });
    found.forEach(function (x) {
      out[x.at].files = x.files.map(function (f) { return shownFile(f, link[f.path] || ''); });
    });
    return out;
  } catch (e) { return out; }
}

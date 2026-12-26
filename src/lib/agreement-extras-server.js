// v55.83-AKS — what goes with an agreement (files, links, invoices) and asking its writer for a change, server side. Rules: agreement-extras.js.
// Nothing new in the database: both are lines in the Hub's add-only record (hub_loop_events), like the files of a message.
//   what is attached   kind 'chat_file' under the one key of that send, written BEFORE the agreement: nobody ever sees the agreement without it.
//                      Nothing can be put in or taken out afterwards, so it is locked together with the words;
//   a change asked for kind 'agree_change', once per person; 'agree_edited' = this agreement took the place of an older one, and who had agreed to that.
// Every function answers and never throws. Server only. SWC-safe: var + string concatenation only.
import { createHash } from 'crypto';
import { CHAT_FILE_RECORD, CHAT_FILE_KIND, markOf, takeFiles, openLinks } from './chat-files-server';
import { CHAT_FILES_MAX } from './chat-files';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { AGREE_LINKS_MAX, AGREE_INVOICES_MAX, CHANGE_ASK, CHANGE_MADE, cleanLink, cleanInvoiceNo } from './agreement-extras';

async function ask(q) { try { var r = await q; return r || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }
function low(v) { return String(v === undefined || v === null ? '' : v).toLowerCase(); }
function twice(e) { return !!e && String(e.code || '') === '23505'; }
function subjectOf(id) { return 'AGR:' + low(id); }
function onceOf(kind, id, person) { return createHash('sha256').update(kind + '|' + low(id) + '|' + low(person)).digest('hex'); }

// What is attached to these agreements (rows with id, chat_id, made_by, send_key): { id: { files, links, invoices } }, without the ones that
// have nothing; null when it could not be read. The files carry their place in the store: seen() takes it out before anything leaves the Hub.
export async function attachedTo(db, rows) {
  var by = {}; (rows || []).forEach(function (a) { if (a && a.send_key) { by[markOf(a.chat_id, a.made_by, a.send_key)] = low(a.id); } });
  var marks = Object.keys(by); var out = {}; if (!marks.length) { return out; }
  var parts = []; for (var i = 0; i < marks.length; i += 40) { parts.push(ask(db.from(CHAT_FILE_RECORD).select('token_hash, data').eq('kind', CHAT_FILE_KIND).in('token_hash', marks.slice(i, i + 40)).limit(40))); }
  var got = await Promise.all(parts); if (got.some(function (r) { return r.error || !Array.isArray(r.data); })) { return null; }
  got.forEach(function (r) { r.data.forEach(function (e) { var d = e.data || {}; var id = by[e.token_hash]; if (id) { out[id] = { files: d.files || [], links: d.links || [], invoices: d.invoices || [] }; } }); });
  return out;
}
// as the screens get it: the files with a link that opens each for a short time, never their place in the store
export async function seen(db, x) {
  if (!x) { return { files: [], links: [], invoices: [] }; }
  return { files: await openLinks(db, x.files), links: x.links.map(function (l) { return { url: l.url }; }), invoices: x.invoices.map(function (i) { return { id: i.id, number: i.number }; }) };
}

// What the form sends: files = [{ path, name } = just uploaded, or { of, n } = file n of an agreement I may read, carried over], links = [text],
// invoices = [number]. from(id) reads that agreement for me: { ok, row } . Answers { ok, why, what, attached: { files, links, invoices } }.
export async function takeAttached(db, me, x, from) {
  var f = x || {}; var list = f.files || []; var urls = f.links || []; var nos = f.invoices || [];
  if (!Array.isArray(list) || !Array.isArray(urls) || !Array.isArray(nos)) { return { ok: false, why: 'bad' }; }
  if (list.length > CHAT_FILES_MAX) { return { ok: false, why: 'file_many' }; }
  if (urls.length > AGREE_LINKS_MAX) { return { ok: false, why: 'agree_links' }; }
  if (nos.length > AGREE_INVOICES_MAX) { return { ok: false, why: 'agree_invoices' }; }
  var links = []; for (var i = 0; i < urls.length; i++) { var u = cleanLink(urls[i]); if (!u) { return { ok: false, why: 'agree_link', what: String(urls[i]).substring(0, 80) }; } if (!links.some(function (l) { return l.url === u; })) { links.push({ url: u }); } }
  var numbers = []; for (var k = 0; k < nos.length; k++) { var no = cleanInvoiceNo(nos[k]); if (!no) { return { ok: false, why: 'agree_invoice', what: String(nos[k]).substring(0, 40) }; } if (numbers.indexOf(no) === -1) { numbers.push(no); } }
  var up = await takeFiles(db, me, list.filter(function (y) { return !(y && y.of); })); if (!up.ok) { return up; }
  var files = []; var next = 0; var kept = {};
  for (var n = 0; n < list.length; n++) {
    var y = list[n]; if (!(y && y.of)) { files.push(up.files[next++]); continue; }
    if (!kept[low(y.of)]) { var a = await from(y.of); if (!a.ok) { return a; } var had = await attachedTo(db, [a.row]); if (!had) { return { ok: false, why: 'read' }; } kept[low(y.of)] = (had[low(y.of)] || { files: [] }).files; }
    var one = kept[low(y.of)][Number(y.n)]; if (!one) { return { ok: false, why: 'file_gone' }; }
    files.push(one);
  }
  var invoices = [];
  if (numbers.length) {
    var r = await ask(db.from('accounting_invoices').select('id, invoice_number, record_status').eq('wave_business_id', US_WAVE_BUSINESS_ID).in('invoice_number', numbers).limit(50));
    if (r.error || !Array.isArray(r.data)) { return { ok: false, why: 'read' }; }
    for (var m = 0; m < numbers.length; m++) {
      var hits = r.data.filter(function (v) { return String(v.invoice_number) === numbers[m]; }); var hit = hits.filter(function (v) { return (v.record_status || 'active') === 'active'; })[0];
      if (!hit) { return { ok: false, why: 'agree_invoice', what: numbers[m] }; }
      invoices.push({ id: String(hit.id), number: String(hit.invoice_number) });
    }
  }
  return { ok: true, attached: { files: files, links: links, invoices: invoices } };
}
// Written before the agreement, under its key; the same send again finds it there. true = it is kept (or there is nothing to keep).
export async function keepAttached(db, me, chatId, key, x) {
  if (!x.files.length && !x.links.length && !x.invoices.length) { return true; }
  var w = await ask(db.from(CHAT_FILE_RECORD).insert({ subject: 'CHAT:' + low(chatId), kind: CHAT_FILE_KIND, actor_id: me, person_id: me, token_hash: markOf(chatId, me, key), data: x }));
  return !w.error || twice(w.error);
}

// Who asked for a change of these agreements, and which took the place of an older one: { id: { changes: [{ person, note, at }], edited: { agreed } } }; null = not read.
export async function changesOf(db, ids) {
  var out = {}; if (!ids.length) { return out; }
  var r = await ask(db.from(CHAT_FILE_RECORD).select('subject, kind, person_id, data, at').in('subject', ids.map(subjectOf)).in('kind', [CHANGE_ASK, CHANGE_MADE]).order('at', { ascending: true }).limit(500));
  if (r.error || !Array.isArray(r.data)) { return null; }
  r.data.forEach(function (e) {
    var o = out[String(e.subject).substring(4)] = out[String(e.subject).substring(4)] || { changes: [], edited: null }; var d = e.data || {};
    if (e.kind === CHANGE_ASK) { o.changes.push({ person: low(e.person_id), note: String(d.note || ''), at: e.at }); } else { o.edited = { agreed: (d.agreed || []).map(low) }; }
  });
  return out;
}
export async function keepChangeAsk(db, me, id, note) {
  var w = await ask(db.from(CHAT_FILE_RECORD).insert({ subject: subjectOf(id), kind: CHANGE_ASK, actor_id: me, person_id: me, token_hash: onceOf(CHANGE_ASK, id, me), data: { note: note } }));
  return !w.error ? 'new' : twice(w.error) ? 'had' : 'no';
}
// id = the new one, old = the one it took the place of, agreed = who had agreed to the old words
export async function keepEdited(db, me, id, old, agreed) {
  await ask(db.from(CHAT_FILE_RECORD).insert({ subject: subjectOf(id), kind: CHANGE_MADE, actor_id: me, person_id: me, token_hash: onceOf(CHANGE_MADE, id, ''), data: { from: low(old), agreed: agreed } }));
}

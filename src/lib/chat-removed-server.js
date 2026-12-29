// v55.83-AMF — which messages and conversations are deleted, server side: the one small read that everything that reads messages starts with.
// It only reads. Who deletes, and how, stands in chat-delete-server.js. SWC-safe: var + string concatenation only.
import { GONE_SUBJECT, goneFrom, chatGone, lineGone } from './chat-removed';
import { isMember } from './chats';

var RECORD = 'hub_loop_events';
var PAGE = 1000;
var MOST = 20; // pages; more than that is not read, and then it is not known

function notThere(error) { var c = String((error && error.code) || ''); return c === '42P01' || c === 'PGRST205'; }
// Answers { chats, lines, last, any } (goneFrom), or null when it could not be read: then nobody is shown anything that may be deleted.
export async function goneNow(db) {
  var rows = []; var last = 0;
  for (var i = 0; i < MOST; i++) {
    var r;
    try { r = await db.from(RECORD).select('id, kind, actor_id, at, note, data').eq('subject', GONE_SUBJECT).gt('id', last).order('id', { ascending: true }).limit(PAGE); } catch (e) { return null; }
    if (r && r.error && notThere(r.error)) { return goneFrom([]); } // no record at all: nothing was ever deleted
    if (!r || r.error || !Array.isArray(r.data)) { return null; }
    rows = rows.concat(r.data);
    if (r.data.length < PAGE) { return goneFrom(rows); }
    last = Number(r.data[r.data.length - 1].id);
  }
  return null;
}
// Can something still be made of this message (a ticket, a meeting)? '' = yes; 'line_gone' or 'chat_gone' = it was deleted, said only to somebody who is
// in that conversation; 'not_yours'; 'read' = not known now.
export async function goneWhy(db, me, chatId, line) {
  var gone = await goneNow(db); if (!gone) { return 'read'; }
  var chat = chatGone(gone, chatId); if (!chat && !lineGone(gone, line)) { return ''; }
  var c; try { c = await db.from('hub_chats').select('id, people').eq('id', String(chatId || '').toLowerCase()).limit(1); } catch (e) { return 'read'; }
  if (!c || c.error) { return 'read'; }
  return !isMember((c.data || [])[0], me) ? 'not_yours' : chat ? 'chat_gone' : 'line_gone';
}

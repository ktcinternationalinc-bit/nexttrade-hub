// v55.83-AMD — answer ONE message of a conversation: the rules, with no browser and no database in them (shared by the screen and the server).
// Max 29 Dec 2026: "need to be able to reply a specific message in a message so they know what we areferencing if i send a message in a message
// thread. make sense? this is just an option".
// Nothing new in the database. Every message is saved with the key of its send (send_key, see cleanKey in chats.js); a message that answers
// another one has the number of that one at the end of its key: "<key>-re214". Only the server writes that end, after it looked that message 214
// is in the same conversation; a key that comes from a screen with such an end is no key (cleanKey). A written message is never changed, so
// neither is what it answers.
// The quote itself is never saved: its words are read from the message each time, only within the same conversation. So nobody can make one up,
// and a message that was removed shows no word of what it said.
// SWC-safe: var + string concatenation only.
import { QUOTE_TAIL, cleanKey, linkParts, lineStart } from './chats';
import { wordsOfLine } from './chat-files';

export var QUOTE_LETTERS = 90;            // about this many letters of the message stand in the quote
export var QUOTE_MARK_MS = 2600;          // pressing a quote marks the message this long
export var QUOTE_PAGES = 40;              // and looks for it at most this many pages of older messages back

function lineNo(v) { var n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; }
function low(v) { return String(v || '').toLowerCase(); }
function isPhoto(f) { return /^image\//i.test(String((f && f.type) || '')); }

// The key a message that answers another one is saved with (line = the number of that one). '' = it cannot be saved that way.
export function keyWithQuote(key, line) {
  var k = cleanKey(key); var n = lineNo(line);
  var s = k && n ? k + '-re' + n : '';
  return s.length <= 64 ? s : '';
}
// the number of the message that one answers, or 0
export function quotedIn(sendKey) { var m = QUOTE_TAIL.exec(String(sendKey || '')); return m ? lineNo(m[1]) : 0; }

// What can be answered: every message, and the small notes that say something (an agreement, a ticket, a meeting). Not "closed", "opened again" and
// "set the subject".
var NOTES = { agreed: 1, not_agreed: 1, withdrawn: 1, ticket_made: 1, ticket_closed: 1, ticket_resolved: 1, ticket_reopened: 1, meeting_made: 1 };
export function mayAnswer(line) { return !!line && lineNo(line.id) > 0 && (line.kind === 'text' || NOTES[line.kind] === 1); }

// The first words of a message in one line: without the long address of an order, a bill, an invoice, an agreement or a meeting under it. Nothing but such an
// address: what it opens.
export function quoteWords(text) {
  var door = '';
  var typed = linkParts(text).map(function (x) {
    if (x.text !== undefined) { return x.text; }
    door = door || (x.order ? 'order' : x.bill ? 'bill' : x.invoice ? 'invoice' : x.agreement ? 'agreement' : x.word || 'meeting');
    return ' ';
  }).join('');
  return lineStart(typed, QUOTE_LETTERS).text || (door ? door.charAt(0).toUpperCase() + door.substring(1) : '');
}

// The quote of a message: { id, from, kind, text, photos, files, name, agreement }. files = what went with it ([{ name, type }]); name = of a single
// file that is no photo. For a small note text is what is kept of it (the screen says it in words, as in the conversation itself).
export function quoteOf(line, files) {
  var all = files || line.files || []; var photos = all.filter(isPhoto).length;
  var words = wordsOfLine({ body: line.body, files: all });
  return { id: lineNo(line.id), from: line.person_id || null, kind: line.kind || 'text', text: (line.kind || 'text') === 'text' ? quoteWords(words) : String(line.body || ''),
    photos: photos, files: all.length - photos, name: all.length === 1 && !photos ? String(all[0].name || '') : '', agreement: line.agreement_id || null };
}
// The quote as it stands now on this screen. lines = the conversation as it is loaded: a message that is there says it itself, and an agreement that
// was removed since the quote was read is gone from the quote too. { id, gone: true } = it was removed; { id, failed: true } = not known right now.
export function quoteNow(q, lines) {
  if (!q || !lineNo(q.id)) { return null; }
  var all = lines || [];
  if (q.gone || (q.agreement && q.kind !== 'withdrawn' && all.some(function (l) { return !!l && l.kind === 'withdrawn' && low(l.agreement_id) === low(q.agreement); }))) { return { id: q.id, gone: true }; }
  var here = all.filter(function (l) { return !!l && Number(l.id) === Number(q.id); })[0];
  if (here && here.kind === 'removed') { return { id: q.id, gone: true }; } // v55.83-AMF: it was deleted
  return here ? quoteOf(here) : q;
}
// "Photo", "3 photos", "File", "Photo and 2 files", with the Arabic beside it. Null = no file went with it.
export function quoteFiles(q) {
  var p = Number(q && q.photos) || 0; var f = Number(q && q.files) || 0;
  if (!p && !f) { return null; }
  var en = [p ? (p === 1 ? 'Photo' : p + ' photos') : '', f ? (f === 1 ? (p ? 'file' : 'File') : f + ' files') : ''].filter(Boolean).join(' and ');
  var ar = [p ? (p === 1 ? 'صورة' : p + ' صور') : '', f ? (f === 1 ? 'ملف' : f + ' ملفات') : ''].filter(Boolean).join(' و');
  return { en: en, ar: ar };
}

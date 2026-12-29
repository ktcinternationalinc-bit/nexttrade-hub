// v55.83-AMF — a message, or a whole conversation, that a super admin deleted: the rules, with no browser and no database in them (shared by the
// screen and the server). Max 29 Dec 2026: "i should as super admin have ability to delete a message or thread."
// Nothing of a message or a conversation is changed in the database. What was deleted is a line in the Hub's add-only record (hub_loop_events,
// all of them under one subject), "brought back" is one more line, and the newest line about a message or a conversation says how it stands.
// Everything that reads messages asks this first (chat-removed-server.js), so it is gone everywhere at the same moment.
// SWC-safe: var + string concatenation only.
export var GONE_SUBJECT = 'GONE:messages';
export var MSG_REMOVED = 'msg_removed';
export var MSG_BACK = 'msg_back';
export var CHAT_REMOVED = 'chat_removed';
export var CHAT_BACK = 'chat_back';
export var REMOVED = 'removed';           // the kind of the small grey note that stands where a deleted message was
export var REMOVE_REASON_MAX = 1000;
export var REMOVED_WORDS = { en: 'Message removed', ar: 'الرسالة اتشالت' };
export var CHAT_GONE_WORDS = { en: 'This conversation was removed.', ar: 'المحادثة دي اتشالت.' };

// why it could not be done, in plain words, and the status of the answer (the two routes say the same)
export var REMOVE_WHY = {
  chat_gone: [CHAT_GONE_WORDS.en + ' / ' + CHAT_GONE_WORDS.ar, 410],
  line_gone: ['That message was removed, so nothing can be made of it. / الرسالة دي اتشالت.', 409],
  remove_boss: ['Only a super admin can delete a message or a conversation. Nothing was changed.', 403],
  remove_agreement: ['This message asks for an agreement. Press the agreement and delete it there, with a reason.', 409],
  remove_kind: ['Only a message can be deleted, not one of the small notes between the messages.', 409],
  remove_write: ['It could not be saved right now. Press the button again: nothing is ever done twice.', 503],
  agree_reason: ['There is an agreement in this conversation. Write the reason why it is deleted. Nothing was changed.', 400],
  agree_note: ['The reason is too long: at most 1,000 letters. Nothing was changed.', 400],
  not_yours: ['That conversation is not one of yours.', 404],
  bad: ['That request is not complete.', 400],
  read: ['This could not be read right now. Nothing was changed. Try again.', 503],
};

function lineNo(v) { var n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; }
function low(v) { return String(v || '').toLowerCase(); }

// rows = the lines of the record: { id, kind, actor_id, at, note, data: { chat, line, was_open } }. Answers how everything stands now:
// { chats: { conversation: row }, lines: { message number: row }, last: { 'chat:<id>' | 'line:<n>': the number of the newest row about it }, any }
export function goneFrom(rows) {
  var out = { chats: {}, lines: {}, last: {}, any: false };
  (rows || []).slice().sort(function (a, b) { return Number(a.id) - Number(b.id); }).forEach(function (r) {
    var d = (r && r.data) || {}; var chat = low(d.chat); var line = lineNo(d.line);
    if (r.kind === CHAT_REMOVED || r.kind === CHAT_BACK) {
      if (!chat) { return; }
      out.last['chat:' + chat] = Number(r.id);
      if (r.kind === CHAT_REMOVED) { out.chats[chat] = r; } else { delete out.chats[chat]; }
    } else if (r.kind === MSG_REMOVED || r.kind === MSG_BACK) {
      if (!line) { return; }
      out.last['line:' + line] = Number(r.id);
      if (r.kind === MSG_REMOVED) { out.lines[line] = r; } else { delete out.lines[line]; }
    }
  });
  out.any = Object.keys(out.chats).length > 0 || Object.keys(out.lines).length > 0;
  return out;
}
export function chatGone(gone, chatId) { return !!gone && !!gone.chats[low(chatId)]; }
export function lineGone(gone, lineId) { return !!gone && !!gone.lines[lineNo(lineId)]; }
// the numbers of the deleted messages of one conversation, the oldest first
export function goneLinesOf(gone, chatId) {
  return Object.keys((gone && gone.lines) || {}).filter(function (n) { return low((gone.lines[n].data || {}).chat) === low(chatId); }).map(Number).sort(function (a, b) { return a - b; });
}

// What can be deleted by itself: a message. A message that asks for an agreement has its own button (the agreement is deleted, with a reason).
export function mayRemove(line) { return !!line && lineNo(line.id) > 0 && line.kind === 'text' && !line.agreement_id; }

// what stands in the place of a deleted message: its number and its time, never who wrote it, a word or a file
export function noteInPlace(line) { return { id: line.id, chat_id: line.chat_id, person_id: null, kind: REMOVED, body: '', at: line.at || null }; }
// The conversation as a screen has it, once the server said which messages are deleted (ids). Answers the very same list when nothing changed.
export function withRemoved(lines, ids) {
  var gone = {}; (ids || []).forEach(function (n) { gone[lineNo(n)] = true; }); var hit = false;
  var out = (lines || []).map(function (l) {
    if (l && l.kind === 'text' && gone[lineNo(l.id)]) { hit = true; return noteInPlace(l); }
    if (l && l.quote && !l.quote.gone && gone[lineNo(l.quote.id)]) { hit = true; return Object.assign({}, l, { quote: { id: l.quote.id, gone: true } }); } // a message that answers it
    return l;
  });
  return hit ? out : lines || [];
}
// a message whose note is on the screen was brought back: the screen has to read the conversation afresh
export function cameBack(lines, ids) {
  var gone = {}; (ids || []).forEach(function (n) { gone[lineNo(n)] = true; });
  return (lines || []).some(function (l) { return !!l && l.kind === REMOVED && !gone[lineNo(l.id)]; });
}

// Is this the message that a problem (chat-problem.js) stands on? Then the problem goes with it: it is the message about the order or the bill that
// the Hub looks at, or nothing else is left of what the one who called it a problem had written up to then. left = the messages of that person
// in the conversation that are not deleted, { id, at }.
var A_MOMENT = 60000; // the message and "this is about a problem" are saved one after the other
export function holdsProblem(problem, line, left) {
  if (!problem || !line) { return false; }
  if (problem.check && lineNo(problem.check.line) === lineNo(line.id)) { return true; }
  var until = Date.parse(problem.from) + A_MOMENT;
  if (low(line.person_id) !== low(problem.by) || !(Date.parse(line.at) <= until)) { return false; }
  return !(left || []).some(function (l) { return lineNo(l.id) !== lineNo(line.id) && Date.parse(l.at) <= until; });
}

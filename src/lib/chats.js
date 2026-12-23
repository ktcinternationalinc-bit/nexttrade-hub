// v55.83-AIH — conversations: the rules, with no browser and no database in them (so they can be tested and shared by the screen
// and the server). Max 21 Dec 2026: "If I send them a message, they can respond to it, and it returns to them ... like an instant
// messenger where you can talk to each other ... message back and forth until the conversation closes."
// A conversation has a fixed group of people. Anyone in it writes; anyone in it closes it; writing in a closed one opens it again.
// Nothing is deleted. The phone alert says only WHO wrote: what was written is read in the Hub.
// SWC-safe: var + string concatenation only.

export var CHAT_TABLE = 'hub_chats';
export var CHAT_MEMBERS = 'hub_chat_members';
export var CHAT_LINES = 'hub_chat_lines';
export var CHAT_COLS = 'id, started_by, started_at, about_message, people, closed_at, closed_by, last_line_id, last_line_at';
export var CHAT_MEMBER_COLS = 'chat_id, person_id, read_line_id, read_at, seen_at, rang_line_id, rang_ok, rang_at';
export var CHAT_LINE_COLS = 'id, chat_id, person_id, kind, body, at';

export var CHAT_MAX_OTHERS = 30;                 // a conversation has the starter and at most this many others
export var CHAT_LINE_MAX = 2000;                 // letters in one written line
export var CHAT_PAGE = 100;                      // opening a conversation shows its newest lines, this many
export var CHAT_TAIL = 30;                       // each look while it is open brings the newest lines again, this many
export var CHAT_OPEN_SHOWN = 60;                 // the list: at most this many open conversations
export var CHAT_CLOSED_SHOWN = 30;               //           and this many closed ones (the newest)
export var CHAT_LOOK_MS = 4000;                  // while a conversation is open on the screen, the Hub looks for new lines this often
export var CHAT_LOOK_SLOW_MS = 10000;            // and this often once nothing new came for a while
export var CHAT_QUIET_AFTER_MS = 2 * 60 * 1000;
export var CHAT_LIST_MS = 30000;                 // the list (and the number on the Messages button) is read this often
export var CHAT_HERE_MS = 15000;                 // the screen says "this conversation is on my screen" this often
export var CHAT_SEEN_MS = 30000;                 // a person who had it on screen this recently is not rung: they are reading it
export var CHAT_RING_RETRY_MS = 10 * 60 * 1000;  // a person whose phone was tried and did NOT take the alert is tried again on a later line, this much later
export var CHAT_OFF_RECHECK_MS = 10 * 60 * 1000; // while the Hub says conversations are switched off, it is asked again only this often
export var CHAT_COUNTED = 10;                    // "how many new lines" is counted for this many conversations (the rest just say there is something new)
export var CHAT_COUNT_MAX = 100;                 // and counted up to this many lines each
export var CHAT_IDLE_MS = 2 * 60 * 1000;         // no key, tap or mouse on the Hub this long: the person is taken as away from the screen
export var CHAT_TOUCH_BEFORE_MS = 5000;          // a line counts as seen when the Hub was touched after it came, or at most this long before
export var CHAT_LOCK_MS = 14000;                 // a phone locks by itself after 15 seconds at the earliest (an iPhone after 30): the Hub hidden sooner after a touch was hidden by the person
export var CHAT_LOCK_APPLE_MS = 29000;
export var CHAT_GLANCE_MS = 2000;                // and a line has to have been on the screen this long to count as seen that way
export var CHAT_OPEN_WAIT_MS = 20000;            // an opening with no answer after this long is tried again
export var CHAT_LOOK_AWAY_MS = 30000;            // an open conversation whose person is away is looked at only this often
export var CHAT_RELOAD_AFTER_MS = 60000;         // the screen was away longer than this: it reads the conversation afresh

var UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export var CHAT_LINK = new RegExp('^/\\?chat=(' + UUID + ')$', 'i'); // <hub>/?chat=<conversation id> opens that conversation
export function isChatId(v) { return new RegExp('^' + UUID + '$', 'i').test(String(v || '')); }
function lineNo(v) { var n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; }
function stamp(v) { var t = new Date(v).getTime(); return isFinite(t) ? t : 0; }

// What a person typed, made safe to keep: no control characters (a new line and a tab stay), no spaces around it, at most 2,000
// letters. '' = nothing to send.
export function cleanLine(text) {
  if (typeof text !== 'string') { return ''; } // only typed text is a line (never a list or an object turned into words)
  var s = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  s = s.replace(/^\s+|\s+$/g, '');
  return s.length > CHAT_LINE_MAX ? s.substring(0, CHAT_LINE_MAX) : s;
}

// One send has one key, made on the screen. Sending the same thing again after a lost answer carries the same key, and the Hub
// then answers with the line it already saved instead of saving it twice. '' = no usable key.
export function cleanKey(v) {
  var s = typeof v === 'string' ? v.toLowerCase() : '';
  return /^[0-9a-z-]{16,64}$/.test(s) ? s : '';
}
export function newSendKey() {
  try { if (typeof crypto !== 'undefined' && crypto.randomUUID) { return String(crypto.randomUUID()).toLowerCase(); } } catch (e) { /* an older browser */ }
  var s = 'k' + Date.now().toString(36);
  while (s.length < 24) { s += Math.random().toString(36).substring(2, 10); }
  return s.substring(0, 40);
}

// Which key a send carries. last = { what, key, at } of the send before (what = where it goes + its words). The same words to the
// same place within two minutes are a retry of that send (its answer was lost): the same key. Anything else is a new send.
export var CHAT_RETRY_KEY_MS = 2 * 60 * 1000;
export var CHAT_KEPT_KEY_MS = 30 * 60 * 1000; // a first line or a reply that failed stays in its box: Send there is the same send for longer
export function keyForSend(last, what, nowMs, keepMs) {
  var now = Number(nowMs) || 0;
  if (last && last.key && last.what === what && now >= Number(last.at) && now - Number(last.at) < (Number(keepMs) > 0 ? Number(keepMs) : CHAT_RETRY_KEY_MS)) { return { what: what, key: last.key, at: Number(last.at) }; }
  return { what: what, key: newSendKey(), at: now };
}

// The others in a new conversation: real ids only, each once, never the starter. [] = nobody to talk to. (The Hub server refuses
// more than CHAT_MAX_OTHERS.)
export function cleanOthers(ids, me) {
  var mine = String(me || '').toLowerCase();
  var out = [];
  (Array.isArray(ids) ? ids : []).forEach(function (id) {
    var v = String(id || '').toLowerCase();
    if (isChatId(v) && v !== mine && out.indexOf(v) === -1) { out.push(v); }
  });
  return out;
}
// Everybody in a conversation, always in the same order (the database finds "exactly these people" by it).
export function peopleSorted(others, me) {
  var all = cleanOthers(others, null);
  var mine = String(me || '').toLowerCase();
  if (isChatId(mine) && all.indexOf(mine) === -1) { all.push(mine); }
  return all.sort();
}
export function isMember(chat, personId) {
  var p = String(personId || '').toLowerCase();
  return !!p && !!chat && Array.isArray(chat.people) && chat.people.some(function (x) { return String(x || '').toLowerCase() === p; });
}

// Whose phone rings for a new line. Never the writer; never a person who has the conversation on their screen right now (they see
// the line in a few seconds); never a person who was already rung for this conversation and has not read it yet (one alert covers
// everything they have not read: a second line does not ring again).
export function whoToRing(members, writerId, nowMs) {
  var now = Number(nowMs) || 0;
  var writer = String(writerId || '').toLowerCase();
  var out = [];
  (members || []).forEach(function (m) {
    if (!m || !m.person_id) { return; }
    var id = String(m.person_id).toLowerCase();
    if (id === writer || out.indexOf(id) !== -1) { return; }
    var seen = stamp(m.seen_at);
    if (seen && now - seen >= -60000 && now - seen < CHAT_SEEN_MS) { return; }
    if (lineNo(m.rang_line_id) > lineNo(m.read_line_id)) {
      // already rung for something they have not read: not again. One exception: a phone was tried and did NOT take the alert (the
      // phone service failed that time; rang_at = when it was tried): a later line tries again, at most every ten minutes. A person
      // with no phone at all (no time of a try) is not tried again: their alert is already written down in the Hub.
      var rangAt = stamp(m.rang_at);
      if (m.rang_ok === true || !rangAt || now - rangAt < CHAT_RING_RETRY_MS) { return; }
    }
    out.push(id);
  });
  return out;
}

function personName(v) { return String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().substring(0, 40); }
// What the phone shows for a new line. Never what was written: only who wrote. f = { reply: it answers a team message, group: more
// than two people are in it, line: the number of the written line (the alert is completed when the person has read that far) }.
export function chatPush(chatId, fromName, f) {
  var x = f || {};
  var id = String(chatId || '').toLowerCase();
  var from = personName(fromName);
  var title = x.reply ? (from ? from + ' replied to your message' : 'a reply to your message')
    : 'message' + (from ? ' from ' + from : '') + (x.group ? ' (group)' : '');
  return { kind: 'chat_line', id: id, title: 'KTC Hub · ' + title, body: 'Open it to read it and answer.', tag: 'chat-' + id, urgent: false,
    url: '/?chat=' + id, line: lineNo(x.line) };
}

// The others in a conversation as words: "Dana" or "Sam, Lee, Kim". nameOf(id) gives a person's name ('' when not known).
export function chatTitle(chat, me, nameOf) {
  var mine = String(me || '').toLowerCase();
  var names = [];
  ((chat && chat.people) || []).forEach(function (id) {
    var v = String(id || '').toLowerCase();
    if (v === mine) { return; }
    var n = '';
    try { n = personName(nameOf ? nameOf(v) : ''); } catch (e) { n = ''; }
    names.push(n || 'Someone');
  });
  return names.length ? names.join(', ') : 'Only you';
}
export function isGroup(chat) { return !!chat && Array.isArray(chat.people) && chat.people.length > 2; }

// Lines known on the screen joined with lines just read: each once, in the order they were written.
export function mergeLines(known, fresh) {
  var byId = {};
  (known || []).concat(fresh || []).forEach(function (l) { if (l && lineNo(l.id)) { byId[lineNo(l.id)] = l; } });
  return Object.keys(byId).map(function (k) { return byId[k]; }).sort(function (a, b) { return lineNo(a.id) - lineNo(b.id); });
}
// The newest line number the screen shows (what "I have read up to here" is told with).
export function newestLine(lines) {
  var top = 0;
  (lines || []).forEach(function (l) { if (l && lineNo(l.id) > top) { top = lineNo(l.id); } });
  return top;
}

// The ticks under one of my own written lines, from how far the others have read and whether their phones were rung:
//   state 'opened'  everybody else has read it          'phone'  not read by all, and a phone of somebody who has not read it took the alert
//         'sent'    saved in the Hub, nothing more known
//   opened / of = how many of the others have read it; at = when (only with one other person, and only on the newest line they read)
export function lineTicks(line, members, me) {
  var mine = String(me || '').toLowerCase();
  var id = lineNo(line && line.id);
  var others = (members || []).filter(function (m) { return m && m.person_id && String(m.person_id).toLowerCase() !== mine; });
  var read = others.filter(function (m) { return lineNo(m.read_line_id) >= id; });
  var out = { state: 'sent', opened: read.length, of: others.length, at: null };
  if (!id || !others.length) { return out; }
  if (read.length === others.length) {
    out.state = 'opened';
    if (others.length === 1 && lineNo(others[0].read_line_id) === id && others[0].read_at) { out.at = others[0].read_at; }
    return out;
  }
  var rung = others.some(function (m) { return lineNo(m.read_line_id) < id && m.rang_ok === true && lineNo(m.rang_line_id) > lineNo(m.read_line_id); });
  if (rung) { out.state = 'phone'; }
  return out;
}
// the same as words
export function tickWords(t, fmtWhen) {
  var x = t || {};
  if (x.state === 'opened') {
    var when = '';
    try { when = x.at && fmtWhen ? fmtWhen(x.at) : ''; } catch (e) { when = ''; }
    return '✓ sent  ✓ opened' + (when ? ' ' + when : '');
  }
  var some = Number(x.opened) > 0 && Number(x.of) > 1 ? '  ✓ opened by ' + Number(x.opened) + ' of ' + Number(x.of) : '';
  if (x.state === 'phone') { return '✓ sent  ✓ on the phone' + some; }
  return '✓ sent' + some;
}

// The list of my conversations: open ones first (those with something new on top, then the newest line first), closed ones below
// (the last closed first). chats = the conversations I am in; mine = my own member lines; lastLines = the newest line of each;
// fresh = { chat id: how many lines of others I have not read }.
export function chatRows(chats, mine, lastLines, fresh, me) {
  var my = {}; var last = {};
  (mine || []).forEach(function (m) { if (m && m.chat_id) { my[String(m.chat_id)] = m; } });
  (lastLines || []).forEach(function (l) { if (l && l.chat_id) { var k = String(l.chat_id); if (!last[k] || lineNo(l.id) > lineNo(last[k].id)) { last[k] = l; } } });
  // a conversation with no written line (its first line could not be saved) is not listed: it shows once a line is in it
  var rows = (chats || []).filter(function (c) { return c && c.id && isMember(c, me) && lineNo(c.last_line_id) > 0; }).map(function (c) {
    var k = String(c.id); var l = last[k] || null;
    return { id: k, open: !c.closed_at, people: (c.people || []).slice(), about: !!c.about_message, started_by: c.started_by || null,
      closed_at: c.closed_at || null, closed_by: c.closed_by || null, last_line_at: c.last_line_at || c.started_at || null,
      last: l ? { person_id: l.person_id, kind: l.kind, text: String(l.body || '').replace(/\s+/g, ' ').substring(0, 120), at: l.at } : null,
      fresh: Math.max(0, Number((fresh || {})[k]) || 0),
      read_line_id: lineNo(my[k] && my[k].read_line_id) };
  });
  rows.sort(function (a, b) {
    if (a.open !== b.open) { return a.open ? -1 : 1; }
    if (a.open) {
      if ((a.fresh > 0) !== (b.fresh > 0)) { return a.fresh > 0 ? -1 : 1; }
      return stamp(b.last_line_at) - stamp(a.last_line_at);
    }
    return stamp(b.closed_at) - stamp(a.closed_at);
  });
  return rows;
}
// how many conversations have something new for me (the number on the Messages button)
export function chatsWithNew(rows) { return (rows || []).filter(function (r) { return r && r.fresh > 0; }).length; }

// Is the person at the screen? The Hub shows, and they touched it (a key, a tap, the mouse) in the last two minutes. Only then does
// an open conversation count as read and keep the phone quiet: a conversation left open on a desk nobody sits at does neither.
export function isHere(visible, lastInputMs, nowMs) {
  var gap = (Number(nowMs) || 0) - (Number(lastInputMs) || 0);
  return visible === true && gap >= 0 && gap < CHAT_IDLE_MS;
}

// Did the person see a line that came in while the conversation was open? Only when they touched the Hub after it came (or in the few
// seconds before). A person who wrote a line and walked off has not read the answer: it is not marked read, and when the Hub sees that
// they are gone it rings their phone for it (leaveChat).
export function touchedSince(lastInputMs, cameAtMs) { return (Number(lastInputMs) || 0) >= (Number(cameAtMs) || 0) - CHAT_TOUCH_BEFORE_MS; }

// The person put the Hub away themself (locked the phone, went to another program) while the conversation showed: they were there, so
// what had been on the screen for a moment is read, also without a touch. A phone that went dark by itself says nothing.
export function putAway(lastInputMs, cameAtMs, nowMs, apple) { var now = Number(nowMs) || 0; return now - (Number(lastInputMs) || 0) < (apple === true ? CHAT_LOCK_APPLE_MS : CHAT_LOCK_MS) && now - (Number(cameAtMs) || 0) >= CHAT_GLANCE_MS; }

// Words that could not be sent go back in the box, in front of anything typed since. body = the words, now = what the box holds.
export function wordsBack(now, body) { return now && now !== body ? body + '\n' + now : body; }

// How often the open conversation is looked at: often while lines come, slower once it went quiet, seldom while the person is away.
export function lookEvery(lastNewMs, nowMs, lastInputMs) {
  if (lastInputMs !== undefined && lastInputMs !== null && (Number(nowMs) || 0) - (Number(lastInputMs) || 0) >= CHAT_IDLE_MS) { return CHAT_LOOK_AWAY_MS; }
  var gap = (Number(nowMs) || 0) - (Number(lastNewMs) || 0);
  return gap >= 0 && gap < CHAT_QUIET_AFTER_MS ? CHAT_LOOK_MS : CHAT_LOOK_SLOW_MS;
}

// The team message a reply answers: who may reply to it. Only a person it was sent to (everyone, or them), never its sender, and
// only while it is active. Answers '' when the reply is fine, else why not.
export function replyRefused(message, me) {
  var a = message;
  if (!a || a.active === false) { return 'gone'; }
  if (!me || a.posted_by === me) { return 'own'; }
  if (a.target_user && a.target_user !== me) { return 'not_yours'; }
  if (!a.posted_by) { return 'no_sender'; }
  return '';
}

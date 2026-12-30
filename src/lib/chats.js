// v55.83-AIH — conversations: the rules, with no browser and no database in them (so they can be tested and shared by the screen
// and the server). Max 21 Dec 2026: "If I send them a message, they can respond to it, and it returns to them ... like an instant
// messenger where you can talk to each other ... message back and forth until the conversation closes."
// A conversation has a fixed group of people. Anyone in it writes; anyone in it closes it; writing in a closed one opens it again.
// Nothing is deleted. The phone alert says WHO wrote and the subject (v55.83-ALH): what was written is read in the Hub.
// SWC-safe: var + string concatenation only.

export var CHAT_TABLE = 'hub_chats';
export var CHAT_MEMBERS = 'hub_chat_members';
export var CHAT_LINES = 'hub_chat_lines';
export var CHAT_COLS = 'id, started_by, started_at, about_message, people, closed_at, closed_by, last_line_id, last_line_at';
export var CHAT_COLS_MORE = CHAT_COLS + ', subject';                // v55.83-AKF: once its database script was run
export var CHAT_MEMBER_COLS = 'chat_id, person_id, read_line_id, read_at, seen_at, rang_line_id, rang_ok, rang_at';
export var CHAT_LINE_COLS = 'id, chat_id, person_id, kind, body, at';

export var CHAT_LINE_COLS_MORE = CHAT_LINE_COLS + ', agreement_id'; // v55.83-AKF
export var CHAT_SUBJECT_MAX = 80;                // letters in the subject of a conversation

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

// v55.83-AKM — a message about an order ends with the door to it (order-message.js). Only the Hub's own two addresses, only an order.
export function orderLinkLine(id) { return 'Open the order: https://hub.ktcus.com/?order=' + id; }
var ORDER_LINK = /(?:Open the order: )?https:\/\/(?:hub\.ktcus\.com|nexttrade-hub\.vercel\.app)\/\?order=([1-9][0-9]{0,9})(?![0-9A-Za-z&%#=])/g;
// v55.83-AKR — and a message about a bill with the door to the bill (bill-message.js)
export function billLinkLine(id) { return 'Open the bill: https://hub.ktcus.com/?bill=' + id; }
var BILL_LINK = new RegExp('(?:Open the bill: )?https://(?:hub\\.ktcus\\.com|nexttrade-hub\\.vercel\\.app)/\\?bill=(' + UUID + ')(?![0-9A-Za-z&%#=-])', 'gi');
// the words of a line cut at those links: [{ text }, { order: '1724' }, { bill: its id }, ...]. Without a link: one piece, the words as they are.
// v55.83-AKS — and the door to one agreement (somebody asks for a change of it)
export function agreementLinkLine(id) { return 'Open the agreement: https://hub.ktcus.com/?agreement=' + id; }
var AGREE_LINK = new RegExp('(?:Open the agreement: )?https://(?:hub\\.ktcus\\.com|nexttrade-hub\\.vercel\\.app)/\\?agreement=(' + UUID + ')(?![0-9A-Za-z&%#=-])', 'gi');

// Max 30 Dec 2026 — and the door to one invoice (invoice-message.js)
export function invoiceLinkLine(id) { return 'Open the invoice: https://hub.ktcus.com/?inv=' + id; }
var INVOICE_DOOR = new RegExp('(?:Open the invoice: )?https://(?:hub\\.ktcus\\.com|nexttrade-hub\\.vercel\\.app)/\\?inv=(' + UUID + ')(?![0-9A-Za-z&%#=-])', 'gi');

// v55.83-ALY — and the door to one entry of the calendar (meeting-message.js): the meeting, visit, call ... alone, as it stands there now
export function meetLinkLine(id, word) { return 'Open the ' + (word || 'meeting') + ': https://hub.ktcus.com/?meet=' + id; }
var MEET_DOOR = new RegExp('(?:Open the (meeting|visit|call|task|reminder|deadline|entry): )?https://(?:hub\\.ktcus\\.com|nexttrade-hub\\.vercel\\.app)/\\?meet=(' + UUID + ')(?![0-9A-Za-z&%#=-])', 'gi');
// what a person typed, and under it what goes with it by itself; the door at its end is never cut off
export function withTail(text, tail) {
  var t = cleanLine(tail); var s = cleanLine(text); if (!t) { return s; }
  return (s ? cleanLine(s.substring(0, Math.max(0, CHAT_LINE_MAX - t.length - 2))) + '\n\n' : '') + t;
}

export function linkParts(text) {
  var s = String(text || ''); var parts = []; var at = 0; var doors = [];
  s.replace(ORDER_LINK, function (all, id, from) { doors.push({ from: from, to: from + all.length, door: { order: id } }); return all; });
  s.replace(BILL_LINK, function (all, id, from) { doors.push({ from: from, to: from + all.length, door: { bill: id.toLowerCase() } }); return all; });
  s.replace(AGREE_LINK, function (all, id, from) { doors.push({ from: from, to: from + all.length, door: { agreement: id.toLowerCase() } }); return all; });
  s.replace(INVOICE_DOOR, function (all, id, from) { doors.push({ from: from, to: from + all.length, door: { invoice: id.toLowerCase() } }); return all; });
  s.replace(MEET_DOOR, function (all, word, id, from) { doors.push({ from: from, to: from + all.length, door: { meeting: id.toLowerCase(), word: String(word || 'meeting').toLowerCase() } }); return all; });
  doors.sort(function (a, b) { return a.from - b.from; }).forEach(function (d) { if (d.from > at) { parts.push({ text: s.substring(at, d.from) }); } parts.push(d.door); at = d.to; });
  if (at < s.length || !parts.length) { parts.push({ text: s.substring(at) }); }
  return parts;
}

// What a person typed, made safe to keep: no control characters (a new line and a tab stay), no spaces around it, at most 2,000
// letters. '' = nothing to send.
export function cleanLine(text) {
  if (typeof text !== 'string') { return ''; } // only typed text is a line (never a list or an object turned into words)
  var s = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  s = s.replace(/^\s+|\s+$/g, '');
  return s.length > CHAT_LINE_MAX ? s.substring(0, CHAT_LINE_MAX) : s;
}

// v55.83-AKF — the subject of a conversation (Max 25 Dec 2026: "Maybe we should have a subject line"): one line, no control
// characters, at most 80 letters. '' = no subject.
export function cleanSubject(text, max) {
  if (typeof text !== 'string') { return ''; }
  return Array.from(text.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim()).slice(0, Number(max) || CHAT_SUBJECT_MAX).join('').trim();
}
// the same subject, whatever its capitals (the database allows one open conversation of the same people per subject)
export function sameSubject(a, b) { return String(a || '').toLowerCase() === String(b || '').toLowerCase(); }

// One send has one key, made on the screen. Sending the same thing again after a lost answer carries the same key, and the Hub
// then answers with the line it already saved instead of saving it twice. '' = no usable key.
// v55.83-AMD: the end "-re214" of a stored key says that the message answers message 214 (chat-reply.js). Only the server writes it, after it looked
// where that message is: a key that comes with such an end is not usable.
export var QUOTE_TAIL = /-re([1-9][0-9]{0,15})$/;
export function cleanKey(v) {
  var s = typeof v === 'string' ? v.toLowerCase() : '';
  return /^[0-9a-z-]{16,64}$/.test(s) && !QUOTE_TAIL.test(s) ? s : '';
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

// v55.83-AKL — an agreement that was undone is removed from the conversation: its line 'withdrawn' takes away every other line of that agreement
// and stays itself, as the note "Agreement - its title, removed by ...". The Hub server leaves them out too; this is for a screen that is open.
export function shownLines(lines) {
  var gone = {}; var some = false;
  (lines || []).forEach(function (l) { if (l && l.kind === 'withdrawn' && l.agreement_id) { gone[String(l.agreement_id).toLowerCase()] = true; some = true; } });
  return !some ? lines || [] : lines.filter(function (l) { return !l || !l.agreement_id || l.kind === 'withdrawn' || gone[String(l.agreement_id).toLowerCase()] !== true; });
}

// v55.83-AKL — a closed conversation, and an agreement is written in it: where can it go? The open ones of exactly the same people, the one
// written in last first. The closed one itself comes on top while it can open again (closed: true), so not when the same people have an open
// one with its subject. Nothing open = [] (it simply opens again). list = my conversations (chatRows).
export function openHomes(list, chat) {
  var key = function (c) { return peopleSorted((c && c.people) || [], null).join(','); };
  var about = !!chat.about_message;
  var open = (list || []).filter(function (r) { return r && r.open && String(r.id) !== String(chat.id) && key(r) === key(chat); }).sort(function (a, b) { return stamp(b.last_line_at) - stamp(a.last_line_at); });
  if (!open.length) { return []; }
  var taken = open.some(function (r) { return !about && !r.about && sameSubject(r.subject, chat.subject); });
  return (taken ? [] : [{ id: String(chat.id), subject: String(chat.subject || ''), closed: true }]).concat(open);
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

// v55.83-ALH — every alert about a conversation says what the conversation is about. Max 27 Dec 2026: "When the pop-ups come up that show you
// that somebody responded, it should have the topic of the conversation. Okay, what conversation we're talking about, because it just says
// open something up. I don't know what we're talking about. The topic should be there."
// So the subject, one line a person typed, is on the phone and on the computer too, also on a locked screen. Nothing else of the conversation
// is: not what was written, no file name, no title of an agreement.
// shownSubject = the subject on a screen of the Hub: one line, a very long one cut after a whole word, without the hidden marks that turn
// the direction of a text around. '' = no subject.
export function shownSubject(subject) {
  var s = cleanSubject(typeof subject === 'string' ? subject.replace(/[\u202a-\u202e\u2066-\u2069]/g, '') : '', 1000);
  var all = Array.from(s);
  if (all.length <= CHAT_SUBJECT_MAX) { return s; }
  var cut = all.slice(0, CHAT_SUBJECT_MAX - 1).join(''); var space = cut.lastIndexOf(' ');
  return (space > cut.length / 2 ? cut.substring(0, space) : cut).replace(/[\s,;:·-]+$/, '') + '…';
}
// phoneSubject = the subject on a phone. The one the Hub fills in for a message about an order, a bill or an invoice is "Order 1002-9301 · its customer"
// (order-message.js, bill-message.js, invoice-message.js): the name comes from the record and not from a person's hand, so a phone gets the part before it.
export function phoneSubject(subject) {
  var s = shownSubject(subject); var m = s.match(/^((?:Order|Bill|Invoice) [^·]*[^·\s])\s*·/);
  return m ? m[1] : s;
}
// an Arabic subject or name inside an English line keeps its own direction, with its brackets and numbers in their place
function ownWay(s) { return /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/.test(s) ? '\u2068' + s + '\u2069' : s; }
// A conversation without a subject: who is in it. from = the other person, names = everybody in it, count = how many they are.
export function noSubjectWords(from, names, count) {
  var short = function (v) { return Array.from(personName(v)).slice(0, 20).join('').trim(); };
  var all = (names || []).map(short).filter(Boolean); var n = Number(count) || all.length; var no = 'No subject yet.';
  if (n <= 2) { return no + (short(from) ? ' Your conversation with ' + ownWay(short(from)) + '.' : ''); }
  if (all.length < n) { return no + ' A group of ' + n + ' people.'; }
  var three = all.slice(0, 3).map(ownWay); var more = n - three.length;
  return no + ' Group: ' + (more ? three.join(', ') + ' and ' + more + ' more' : three.slice(0, -1).join(', ') + ' and ' + three[three.length - 1]) + '.';
}
// The first line of the alert on a phone. f = { subject, names, count }; subject: '' = it has none, not there at all = not known now: then
// nothing is said about it.
export function topicLine(from, f) {
  var x = f || {};
  if (typeof x.subject !== 'string') { return ''; }
  var s = phoneSubject(x.subject);
  return s ? 'Subject: ' + ownWay(s) : noSubjectWords(from, x.names, x.count);
}
// The words of an alert about a conversation: body = what a phone shows, the subject first. Inside the Hub the subject has its own place, in
// full: topic = that subject, inside = the words without it (both never leave the Hub, see ringDevices).
export function withTopic(push, from, f) {
  var line = topicLine(from, f); var full = f ? shownSubject(f.subject) : '';
  return Object.assign({}, push, line ? { body: line + '\n' + push.body } : {}, full ? { topic: full, inside: push.body } : {});
}

// What the phone shows for a new line. Never what was written: only who wrote, and the subject. f = { reply: it answers a team message, group:
// more than two people are in it, line: the number of the written line (the alert is completed when the person has read that far), subject,
// names, count: see topicLine; urgent (v55.83-AMG): it must be answered }.
export function chatPush(chatId, fromName, f) {
  var x = f || {};
  var id = String(chatId || '').toLowerCase();
  var from = personName(fromName);
  if (x.urgent) { // v55.83-AMG: URGENT, who wrote it and the subject. Nothing else, and it stays on the screen of a computer until it is pressed
    var hot = { kind: 'chat_line', id: id, title: 'KTC Hub · URGENT' + (from ? ' from ' + from : '') + (x.group ? ' (group)' : ''), body: topicLine(from, x) || 'Open it and answer.', tag: 'chat-' + id, urgent: true, url: '/?chat=' + id, line: lineNo(x.line) };
    return shownSubject(x.subject) ? Object.assign(hot, { topic: shownSubject(x.subject), inside: 'It must be answered.' }) : hot;
  }
  var agree = 'agreement' + (lineNo(x.number) ? ' ' + lineNo(x.number) : ''); // v55.83-AKF: who asks, or how it ended; never the title of the agreement or its words
  var title = x.asks ? (from ? from + ' asks you to agree' : 'you are asked to agree')
    : x.answered === 'agreed' ? 'everybody agreed to ' + agree : x.answered === 'not_agreed' ? (from || 'somebody') + ' did not agree to ' + agree
    : x.reply ? (from ? from + ' replied to your message' : 'a reply to your message')
    : 'message' + (from ? ' from ' + from : '') + (x.group ? ' (group)' : '');
  return withTopic({ kind: 'chat_line', id: id, title: 'KTC Hub · ' + title, body: x.answered ? 'Open it to see it.' : 'Open it to read it and answer.', tag: 'chat-' + id, urgent: false,
    url: '/?chat=' + id, line: lineNo(x.line) }, from, x);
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
    return { id: k, open: !c.closed_at, people: (c.people || []).slice(), about: !!c.about_message, subject: String(c.subject || ''), started_by: c.started_by || null,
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
export function wordsBack(now, body) { return !body ? now || '' : now && now !== body ? body + '\n' + now : body; }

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

// ---- v55.83-AJF — a box for every message, and what each person did with it (Max 24 Dec 2026: "if there's multiple messages ... you
// have multiple boxes cascading against each other. They have to respond to each one"; "if they acknowledge it, you send me that they
// acknowledge it. They didn't open it yet"; "the first 50 characters ... So you kind of get an idea of what that message is about") ----
// Two things are written down for a message, in the Hub's add-only alert record (subject CHAT:<conversation>): somebody pressed
// Acknowledge on its box ('chat_acked'), and somebody had the conversation on their screen ('chat_opened', from the line they had read
// before up to the line they read now). Acknowledge never counts as opened: the message stays new in their Messages.
export var CHAT_ACKED = 'chat_acked';
export var CHAT_OPENED = 'chat_opened';
export var CHAT_BOX_START = 50;                       // the box shows about this many letters of the message
export var CHAT_BOXES = 20;                           // at most this many boxes are sent to the screen (the newest)
export var CHAT_BOXES_DRAWN = 4;                      // and this many are drawn at once; the rest follow as these are answered
export var CHAT_BOX_ARM_MS = 900;                     // the buttons answer after this long, so a click already on its way presses nothing
export var CHAT_BOX_LATER_MS = 30 * 60 * 1000;        // "Remind me in 30 minutes"
export var CHAT_BOX_HOLD_MS = 90 * 1000;              // after Open and reply its boxes stay away this long, until the Hub knows it was read
export var CHAT_BOX_TYPING_MS = 4000;                 // boxes wait until the person stopped typing for this long
// Max, the same day: "if you've already acknowledged and then there's a conversation going back and forth, you don't need to pop up each
// time on the same conversation, but that sidebar should open and you should see it blinking there". Back and forth = a message that
// came within two hours after this person acknowledged, opened or wrote there. Two hours without an answer from them: its box comes.
export var CHAT_TALK_MS = 2 * 60 * 60 * 1000;
export var CHAT_LIVE_MS = 10 * 60 * 1000;             // this long after a person wrote, opened or acknowledged, the list is read
export var CHAT_LIVE_LIST_MS = 10000;                 // every 10 seconds instead of every 30
export var CHAT_SIDE_MIN_PX = 768;                    // on a narrower screen (a phone) the side would cover everything: there the Messages tab blinks

// The first letters of a message, for its box: one line, cut at a word where that is possible. cut = there is more than this. max (v55.83-AMD: for a
// quote) = another number of letters.
export function lineStart(body, max) {
  var most = Number(max) || CHAT_BOX_START;
  var all = Array.from(String(body || '').replace(/\s+/g, ' ').trim());
  if (all.length <= most) { return { text: all.join(''), cut: false }; }
  var s = all.slice(0, most).join('');
  var next = all[most];
  var at = s.lastIndexOf(' ');
  if (next !== ' ' && at >= Math.floor(most * 0.6)) { s = s.substring(0, at); }
  return { text: s.replace(/[\s,;:.\-]+$/, '') + '…', cut: true };
}

// What the Hub's record says about the messages of a conversation. rows = lines of the alert record. Anything else in it is left out.
export function chatMarks(rows) {
  var out = [];
  (rows || []).forEach(function (r) {
    if (!r || !r.person_id || (r.kind !== CHAT_ACKED && r.kind !== CHAT_OPENED)) { return; }
    var d = r.data && typeof r.data === 'object' ? r.data : {};
    var line = lineNo(d.line);
    if (!line) { return; }
    out.push({ chat_id: String(r.subject || '').replace(/^CHAT:/, '').toLowerCase(), person_id: String(r.person_id).toLowerCase(), kind: r.kind === CHAT_ACKED ? 'acked' : 'opened', line: line, from: lineNo(d.from), at: r.at || null });
  });
  return out;
}

// What ONE person did with one of my messages, the furthest step wins:
//   'replied'  they wrote in the conversation after it        'opened'  the conversation was on their screen with this message in it
//   'acked'    they pressed Acknowledge on its box, not opened yet     'none'  nothing yet (why: 'rang' their phone took the alert,
//              'no_phone' they have no phone or computer with alerts on, '' not known)
// line = my message, member = their line in the conversation, marks = chatMarks, lines = every message written since.
export function personFate(line, member, marks, lines) {
  var id = lineNo(line && line.id);
  var p = String((member && member.person_id) || '').toLowerCase();
  var out = { person_id: p, state: 'none', at: null, why: '' };
  if (!id || !p) { return out; }
  var reply = (lines || []).filter(function (l) { return l && l.kind === 'text' && lineNo(l.id) > id && String(l.person_id || '').toLowerCase() === p; })
    .sort(function (a, b) { return lineNo(a.id) - lineNo(b.id); })[0];
  if (reply) { out.state = 'replied'; out.at = reply.at || null; return out; }
  var mine = (marks || []).filter(function (m) { return m && m.person_id === p; });
  if (lineNo(member.read_line_id) >= id) {
    out.state = 'opened';
    out.acked = mine.some(function (m) { return m.kind === 'acked' && m.line >= id; }); // v55.83-AKM: and said they got it
    var seen = mine.filter(function (m) { return m.kind === 'opened' && m.from < id && m.line >= id; }).sort(function (a, b) { return stamp(a.at) - stamp(b.at); })[0];
    out.at = seen ? seen.at : lineNo(member.read_line_id) === id ? member.read_at || null : null;
    return out;
  }
  var ack = mine.filter(function (m) { return m.kind === 'acked' && m.line === id; })[0];
  if (ack) { out.state = 'acked'; out.at = ack.at; return out; }
  if (lineNo(member.rang_line_id) > lineNo(member.read_line_id)) { out.why = member.rang_ok === true ? 'rang' : !member.rang_at ? 'no_phone' : ''; }
  return out;
}
// v55.83-AKM — the newest message of somebody else that I did not answer in this conversation: { line, at } (at = when I acknowledged it,
// null = not yet), or null when I wrote last. The same answer counts for the work grade: a line, my yes or no to an agreement, Acknowledge.
export function toAck(lines, marks, me) {
  var mine = String(me || '').toLowerCase(); var last = 0; var line = null;
  (lines || []).forEach(function (l) { if (l && (l.kind === 'text' || l.kind === 'agreed' || l.kind === 'not_agreed') && String(l.person_id || '').toLowerCase() === mine && lineNo(l.id) > last) { last = lineNo(l.id); } });
  (lines || []).forEach(function (l) { if (l && l.kind === 'text' && String(l.person_id || '').toLowerCase() !== mine && lineNo(l.id) > last && (!line || lineNo(l.id) > lineNo(line.id))) { line = l; } });
  if (!line || !mine) { return null; }
  var ack = (marks || []).filter(function (m) { return m && m.kind === 'acked' && m.person_id === mine && m.line >= lineNo(line.id); })[0];
  return { line: line, at: ack ? ack.at || null : null, acked: !!ack };
}
var FATE_ORDER = { none: 0, acked: 1, opened: 2, replied: 3 };
// Everybody else in the conversation, the ones who did the least on top.
export function lineFates(line, members, marks, lines, me) {
  var mine = String(me || '').toLowerCase();
  return (members || []).filter(function (m) { return m && m.person_id && String(m.person_id).toLowerCase() !== mine; })
    .map(function (m) { return personFate(line, m, marks, lines); })
    .sort(function (a, b) { return FATE_ORDER[a.state] - FATE_ORDER[b.state]; });
}
export var FATE_WORDS = {
  none: { label: 'No answer', ar: 'لا رد', tone: 'red' }, acked: { label: 'Acknowledged', ar: 'أكد الاستلام', tone: 'blue' },
  opened: { label: 'Opened', ar: 'فتحها', tone: 'amber' }, replied: { label: 'Replied', ar: 'رد', tone: 'green' },
};
// the small words beside the block: when, and what did not happen yet
export function fateNote(f, fmtWhen) {
  var x = f || {};
  var when = '';
  try { when = x.at && fmtWhen ? fmtWhen(x.at) : ''; } catch (e) { when = ''; }
  if (x.state === 'none') { return x.why === 'rang' ? 'Not opened. The alert reached a phone or computer.' : x.why === 'no_phone' ? 'Not opened. No phone or computer with alerts on.' : 'Not acknowledged, not opened'; }
  var tail = x.state === 'acked' ? 'not opened yet' : x.state === 'opened' ? (x.acked ? 'acknowledged' : 'no reply yet') : '';
  return when + (when && tail ? ' · ' : '') + tail;
}
// v55.83-ALK — everybody in ONE short line, for under my message: { parts: [{ text, tone }], tone, ar, more } or null when nobody else is in it.
// The first part says how many have not opened it (red: nobody did anything with it; amber: some did) or that all did (green). Opened and
// replied are two things, so the second part says how many replied, or that nobody did yet. No alerts on is said here too: that person cannot
// know. tone of the line = tone of the first part; a part without a tone is plain. more = the names tell more than this line does.
export function fatesLine(fates, fmtWhen) {
  var all = fates || []; var n = all.length;
  if (!n) { return null; }
  var how = function (test) { return all.filter(test).length; };
  var replied = how(function (f) { return f.state === 'replied'; });
  var left = how(function (f) { return f.state === 'none' || f.state === 'acked'; });
  var acked = how(function (f) { return f.state === 'acked' || (f.state === 'opened' && f.acked === true); });
  var silent = how(function (f) { return f.state === 'none' && f.why === 'no_phone'; });
  var parts = [];
  if (n === 1) {
    var one = all[0]; var when = '';
    try { when = one.at && fmtWhen ? fmtWhen(one.at) : ''; } catch (e) { when = ''; }
    if (one.state === 'none') { return { parts: [{ text: 'Not opened', tone: 'red' }].concat(silent ? [{ text: 'alerts off', tone: 'red' }] : []), tone: 'red', ar: 'لسه ما اتفتحتش', more: true }; }
    var w = FATE_WORDS[one.state];
    parts.push({ text: w.label + (when ? ' ' + when : ''), tone: one.state === 'opened' ? 'green' : w.tone });
    if (one.state === 'acked') { parts.push({ text: 'not opened yet', tone: 'amber' }); }
    if (one.state === 'opened') { parts.push(acked ? { text: 'acknowledged', tone: '' } : { text: 'no reply yet', tone: 'amber' }); }
    return { parts: parts, tone: parts[0].tone, ar: one.state === 'opened' && !acked ? 'اتفتحت، لسه مفيش رد' : w.ar, more: false };
  }
  var tone = !left ? 'green' : left === n && !acked ? 'red' : 'amber';
  parts.push({ text: left ? left + ' of ' + n + ' not opened' : (n === 2 ? 'Both ' : 'All ' + n + ' ') + (replied === n ? 'replied' : 'opened it'), tone: tone });
  if (replied && replied < n) { parts.push({ text: replied + ' replied', tone: '' }); }
  if (acked) { parts.push({ text: acked + ' acknowledged', tone: '' }); }
  if (silent) { parts.push({ text: silent + (silent === 1 ? ' has' : ' have') + ' alerts off', tone: 'red' }); }
  if (!left && !replied && !acked) { parts.push({ text: 'no reply yet', tone: 'amber' }); }
  var ar = left === n ? 'لسه محدش فتحها' : left ? (left === 1 ? 'واحد من ' + n + ' لسه ما فتحهاش' : left + ' من ' + n + ' لسه ما فتحوهاش') : replied === n ? 'الكل رد' : !replied && !acked ? 'الكل فتحها، لسه مفيش رد' : 'الكل فتحها';
  return { parts: parts, tone: tone, ar: ar, more: true };
}
// One block for a whole conversation in the list, about the newest message I wrote in it: { state, n, of } or null when I wrote none.
// With one other person: what they did. In a group: how many replied; nobody yet, how many opened; nobody yet, how many acknowledged.
export function rowFate(fates) {
  var all = fates || [];
  if (!all.length) { return null; }
  var count = function (least) { return all.filter(function (f) { return FATE_ORDER[f.state] >= least; }).length; };
  var state = count(3) ? 'replied' : count(2) ? 'opened' : count(1) ? 'acked' : 'none';
  return { state: state, n: count(FATE_ORDER[state]), of: all.length };
}
export function rowFateWords(r) {
  if (!r || !FATE_WORDS[r.state]) { return null; }
  var w = FATE_WORDS[r.state];
  if (r.of < 2 || r.state === 'none') { return { label: w.label, tone: w.tone }; }
  return { label: r.n + ' of ' + r.of + ' ' + w.label.toLowerCase(), tone: r.state === 'replied' && r.n < r.of ? 'amber' : w.tone };
}

// Does this message belong to a conversation that is going back and forth now (then the side opens and blinks, and no box comes)?
// at = when it was written, touches = the moments this person acknowledged, opened or wrote in that conversation.
export function inTalk(at, touches, nowMs) {
  var a = stamp(at); var now = Number(nowMs) || 0;
  var t = (touches || []).map(stamp).filter(function (x) { return x > 0; });
  if (!a || !t.length || now - Math.max.apply(null, t) >= CHAT_TALK_MS) { return false; }
  return t.some(function (x) { return x <= a && a - x < CHAT_TALK_MS; });
}

// The boxes to show now, the newest first. boxes = what the Hub sent. f = { nowMs, later: { message: until }, done: { message: true },
// held: { conversation: until }, off: { upTo, until } = every message up to that one (null = every one there is) is put off until then, showing: the
// conversation that is on the screen now }.
function isOff(b, off) { return !!off && (off.upTo === null || lineNo(b.id) <= Number(off.upTo)); } // by the number of the message, never by a clock
export function boxesToShow(boxes, f) {
  var x = f || {};
  var now = Number(x.nowMs) || 0;
  var later = x.later || {}; var done = x.done || {}; var held = x.held || {};
  var showing = String(x.showing || '').toLowerCase();
  return (boxes || []).filter(function (b) {
    return !!b && !(isOff(b, x.off) && Number(x.off.until) > now) && lineNo(b.id) > 0 && done[b.id] !== true && !(Number(later[b.id]) > now) && !(Number(held[b.chat]) > now) && !(showing && b.chat === showing);
  }).sort(function (a, b) { return lineNo(b.id) - lineNo(a.id); });
}
// The newest message nobody could miss: not acknowledged, not opened, not in the conversation on the screen, not put off. When it is newer
// than the one the side was opened for last, the side opens again. f = { nowMs, off, showing }. 0 = none.
export function newsTop(rows, f) {
  var x = f || {};
  var top = 0;
  (rows || []).forEach(function (r) {
    var id = r && r.news ? lineNo(r.news.top) : 0;
    if (id > top && r.id !== x.showing && !(isOff({ id: id }, x.off) && Number(x.off.until) > Number(x.nowMs))) { top = id; }
  });
  return top;
}
// When the next box that was put off or held comes back, or 0.
export function nextBoxAt(boxes, f) {
  var x = f || {};
  var now = Number(x.nowMs) || 0;
  var next = 0;
  (boxes || []).forEach(function (b) {
    if (!b || (x.done || {})[b.id] === true) { return; }
    [Number((x.later || {})[b.id]), Number((x.held || {})[b.chat]), isOff(b, x.off) ? Number(x.off.until) : 0].forEach(function (t) { if (t > now && (!next || t < next)) { next = t; } });
  });
  return next;
}

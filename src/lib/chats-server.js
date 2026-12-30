// Conversations, server side — v55.83-AIH. The ONE place that reads and writes the three conversation tables (hub_chats,
// hub_chat_members, hub_chat_lines; sql/v55-83-AIH-conversations.sql). Max 21 Dec 2026: "If I send them a message, they can respond
// to it, and it returns to them ... message back and forth until the conversation closes."
// Rules kept here: a person reads and writes only the conversations they are in (the Hub checks it on every call, from its own
// record, never from what the screen says); a written line is never changed or deleted; closing only marks a conversation closed.
// Every function answers { ok, why, ... } and never throws. Where the tables are not there yet, it answers ready: false and nothing
// else in the Hub changes.
// Server only. SWC-safe: var + string concatenation only.
import { createHash } from 'crypto';
import { CHAT_TABLE, CHAT_MEMBERS, CHAT_LINES, CHAT_COLS, CHAT_MEMBER_COLS, CHAT_LINE_COLS, CHAT_MAX_OTHERS, CHAT_PAGE, CHAT_TAIL,
  CHAT_OPEN_SHOWN, CHAT_CLOSED_SHOWN, isChatId, cleanLine, cleanOthers, peopleSorted, isMember, whoToRing, chatPush, isGroup, chatRows,
  replyRefused } from './chats';
import { ringPeople } from './phone-alerts-server';
import { cleanKey, CHAT_COUNTED, CHAT_COUNT_MAX, CHAT_ACKED, CHAT_OPENED, CHAT_BOXES, lineStart, inTalk, chatMarks, lineFates, rowFate } from './chats';
import { isActiveUser } from './active-users';
import { CHAT_COLS_MORE, CHAT_LINE_COLS_MORE, cleanSubject, sameSubject } from './chats';
import { AGREE_ANSWERS } from './agreements';
import { bodyWithFiles } from './chat-files'; // v55.83-AKK
import { keepFiles, withFiles, filesNamed } from './chat-files-server';
import { keyWithQuote, quotedIn, quoteOf, mayAnswer } from './chat-reply'; // v55.83-AMD: a message that answers one message of the conversation
import { PROBLEM_ON, PROBLEM_OFF, PROBLEM_SOLVED, PROBLEM_NOT_SOLVED, PROBLEM_CONFIRMED, PROBLEM_KINDS, SOLVED_WORDS, NOT_SOLVED_WORDS, problemNow, newestOf, managesPerson, peopleList, samePeople, isResponsible, responsibleIds } from './chat-problem'; // v55.83-AKO
import { problemOnce, problemRow, problemLines, issueOf, checkOnPress } from './problem-check-server'; // v55.83-AKP
import { goneNow } from './chat-removed-server'; // v55.83-AMF: what a super admin deleted is gone for everybody
import { REMOVED, noteInPlace, chatGone, lineGone, goneLinesOf } from './chat-removed';
import { ticketsOfChat } from './chat-tickets-server'; // the tickets made of its messages (Max 27 Dec 2026)
import { eventsOfChat } from './chat-events-server'; // and the calendar entries made of them
import { URGENT_KINDS, urgentIn, urgentOf, urgentLine, stillToAnswer, isAnswer } from './chat-urgent'; // v55.83-AMG: a message that must be answered (Max 29 Dec 2026)
import { readUrgent, readUrgentForMe, urgentForMe, urgentPeople, keepUrgent, endUrgent, endAllUrgent, urgentWaits, urgentAnswered, urgentShown, urgentHolds } from './chat-urgent-server';

var ASKED_TOGETHER = 30;       // conversations in one question (a longer one makes too long an address)
var GONE_ROOM = 40;           // deleted conversations are closed ones: that many more closed ones are read, so that they never push others off the list
export var CHAT_RING_WAIT_MS = 4000; // the phones are rung while the writer waits, at most this long: a slow phone service never holds a line back

function lineNo(v) { var n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; }
// one question to the database: always an answer, never a throw
async function ask(q) {
  try { var r = await q; return r || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; }
}
// the tables are not there yet (the SQL of this build was not run)
export function tablesMissing(error) {
  if (!error) { return false; }
  var c = String(error.code || ''); var m = String(error.message || '');
  return c === '42P01' || c === 'PGRST205' || /does not exist|could not find the table|schema cache/i.test(m);
}
function twice(error) { return !!error && String(error.code || '') === '23505'; }

// ---- v55.83-AKF — was the script for search, subject and agreements run? The database is asked once; a "no" is asked again after a
// minute. Until it was run, everything here works as before, with the old columns only. Answers true, false (it was not run) or null: the
// database could not say right now. Null is never remembered and never taken for a no (offWhy): a new line must not land in the wrong conversation.
var MORE_AGAIN_MS = 60000;
var more = { yes: false, at: 0 };
export function forgetMore() { more = { yes: false, at: 0 }; } // for the tests
export async function hasMore(db) {
  if (!db || typeof db.rpc !== 'function') { return false; }
  if (more.yes) { return true; }
  if (more.at && Date.now() - more.at < MORE_AGAIN_MS) { return false; }
  var r = await ask(db.rpc('hub_messages_version'));
  if (r.error && !functionMissing(r.error)) { return null; }
  more = { yes: !r.error && Number(r.data) >= 1, at: Date.now(), n: Number(r.data) || 0 };
  return more.yes;
}
// What a super admin may delete, by the script that was run: 2 = an agreement that everybody agreed to (sql/v55-83-AKQ-delete-agreed.sql),
// 3 = any agreement (sql/v55-83-AKX-super-admin-deletes-any.sql), less = none. Below 3 it is asked again after a minute.
export async function deleteLevel(db) {
  if (!(await hasMore(db))) { return 0; }
  if (more.n >= 3 || Date.now() - more.at < MORE_AGAIN_MS) { return more.n; }
  var r = await ask(db.rpc('hub_messages_version'));
  if (!r.error) { more = { yes: true, at: Date.now(), n: Number(r.data) || 0 }; }
  return more.n;
}
function functionMissing(e) { return /^(PGRST202|42883)$/.test(String((e && e.code) || '')) || /could not find the function|function .*does not exist/i.test(String((e && e.message) || '')); }
// '' when search, subjects and agreements are there; else why not: 'more_off' (the script was not run) or 'read' (could not be asked now)
export async function offWhy(db) { var v = await hasMore(db); return v ? '' : v === null ? 'read' : 'more_off'; }
async function chatCols(db) { return (await hasMore(db)) ? CHAT_COLS_MORE : CHAT_COLS; }
async function lineCols(db) { return (await hasMore(db)) ? CHAT_LINE_COLS_MORE : CHAT_LINE_COLS; }
// The open conversation of exactly these people, about this team message (whatever its subject is now), or about none and with this subject (or none).
export async function openTwin(db, peopleKeyIs, aboutId, subject) {
  var full = await hasMore(db);
  if (full === null) { return { error: { message: 'not known now' }, chat: null, all: [] }; }
  var q = db.from(CHAT_TABLE).select(full ? CHAT_COLS_MORE : CHAT_COLS).eq('people_key', peopleKeyIs).is('closed_at', null);
  q = aboutId ? q.eq('about_message', aboutId) : q.is('about_message', null);
  var two = await Promise.all([ask(q.limit(full ? 500 : 1)), goneNow(db)]); var r = two[0]; var gone = two[1];
  if (r.error || !gone) { return { error: r.error || { message: 'not known now' }, chat: null, all: [] }; }
  // v55.83-AMF: a deleted conversation is nobody's open one. Should one still stand open, it is closed now, so that these people can start another
  var over = (r.data || []).filter(function (c) { return c && chatGone(gone, c.id); });
  if (over.length) { r = { data: r.data.filter(function (c) { return over.indexOf(c) === -1; }) }; await ask(db.from(CHAT_TABLE).update({ closed_at: new Date().toISOString() }).in('id', over.map(function (c) { return c.id; })).is('closed_at', null)); }
  return { error: null, all: (r.data || []).filter(Boolean), chat: (r.data || []).filter(function (c) { return c && (!full || !!aboutId || sameSubject(c.subject, subject)); })[0] || null };
}

// v55.83-AKL (Max 26 Dec 2026: "Should be totally removed. Only by the creator.") — the agreements of these lines that were undone, as
// { id: true }. Whoever shows lines leaves them out (keptLines). Null = could not be read: then the lines are not shown either.
// v55.83-AMF: and what a super admin deleted, as { 'line:<number>': true, 'chat:<conversation>': true }. removed = goneNow, when it was read already.
export async function undoneOf(db, lines, removed) {
  var ids = []; (lines || []).forEach(function (l) { var v = l && l.agreement_id ? String(l.agreement_id).toLowerCase() : ''; if (v && ids.indexOf(v) === -1) { ids.push(v); } });
  var gone = {}; var parts = [];
  var known = removed || !(lines || []).length ? removed || null : goneNow(db);
  for (var i = 0; i < ids.length; i += 100) { parts.push(ask(db.from(AGREE_ANSWERS).select('agreement_id').in('agreement_id', ids.slice(i, i + 100)).eq('answer', 'withdrawn').limit(100))); }
  var got = await Promise.all(parts);
  if (got.some(function (r) { return !!r.error; })) { return null; }
  known = await known; if ((lines || []).length && !known) { return null; }
  got.forEach(function (r) { (r.data || []).forEach(function (a) { gone[String(a.agreement_id).toLowerCase()] = true; }); });
  (lines || []).forEach(function (l) { if (l && lineGone(known, l.id)) { gone['line:' + lineNo(l.id)] = true; } if (l && l.chat_id && chatGone(known, l.chat_id)) { gone['chat:' + String(l.chat_id).toLowerCase()] = true; } });
  return gone;
}
// the lines without those; the line 'withdrawn' stays: the note in the conversation that it was removed, by whom and when
export function keptLines(lines, gone) {
  return (lines || []).filter(function (l) {
    if (!l || l.kind === REMOVED) { return true; } // the note in place of a deleted message (linesToShow)
    if (gone['line:' + lineNo(l.id)] === true || (l.chat_id && gone['chat:' + String(l.chat_id).toLowerCase()] === true)) { return false; }
    return !l.agreement_id || gone[String(l.agreement_id).toLowerCase()] !== true || l.kind === 'withdrawn';
  });
}
// v55.83-AMF: the lines as a conversation shows them: where a deleted message was stands the note "Message removed", with no word of it
export function linesToShow(lines, gone) { return keptLines((lines || []).map(function (l) { return l && gone['line:' + lineNo(l.id)] === true ? noteInPlace(l) : l; }), gone); }

// v55.83-AMD — these lines of ONE conversation (read with their send_key): a line that answers another one gets quote = who wrote that one and its first
// words, read now, and only from this very conversation. Removed, or not in this conversation: { id, gone: true }, no word of it. Not readable right
// now: { id, failed: true }; the message itself always comes. A conversation where nobody answers one message asks nothing extra.
export async function withQuotes(db, chatId, lines) {
  var of = function (l) { return l && l.kind === 'text' ? quotedIn(l.send_key) : 0; };
  var ids = []; (lines || []).forEach(function (l) { var n = of(l); if (n && ids.indexOf(n) === -1) { ids.push(n); } });
  if (!ids.length) { return lines || []; }
  var r = await ask(db.from(CHAT_LINES).select((await lineCols(db)) + ', send_key').eq('chat_id', chatId).in('id', ids).limit(ids.length));
  var gone = r.error ? null : await undoneOf(db, r.data);
  var by = {};
  if (gone) {
    var kept = keptLines(r.data, gone); var files = await filesNamed(db, chatId, kept);
    kept.forEach(function (l) { if (mayAnswer(l)) { by[lineNo(l.id)] = quoteOf(l, files[l.id] || []); } });
  }
  return lines.map(function (l) { var n = of(l); return n ? Object.assign({}, l, { quote: by[n] || (gone ? { id: n, gone: true } : { id: n, failed: true }) }) : l; });
}

// The fingerprint of a group of people: the same people always give the same one (the database allows one open conversation per
// fingerprint). people = their ids, sorted (peopleSorted).
export function peopleKey(people) {
  return createHash('sha256').update((people || []).map(function (p) { return String(p).toLowerCase(); }).join(',')).digest('hex');
}

// ---- v55.83-AJF — what each person did with a message, kept in the Hub's add-only alert record (nothing new in the database) ----
export var ALERT_RECORD = 'hub_loop_events';
var MARKS_MAX = 500;
// one mark per person and message: the database refuses the same one twice (two tabs, two presses)
function markOnce(kind, chatId, lineId, personId) { return createHash('sha256').update('chat-mark|' + kind + '|' + String(chatId).toLowerCase() + '|' + lineId + '|' + String(personId).toLowerCase()).digest('hex'); }
function markRow(kind, chatId, me, lineId, from) {
  var data = { line: lineId };
  if (from !== undefined) { data.from = from; }
  return { subject: 'CHAT:' + String(chatId).toLowerCase(), kind: kind, actor_id: me, person_id: me, token_hash: markOnce(kind, chatId, lineId, me), data: data };
}
// v55.83-AKO — the lines of the record about a problem in these conversations (null = not known now).
export async function problemsOf(db, chatIds) {
  if (!chatIds.length) { return []; }
  var r = await ask(db.from(ALERT_RECORD).select('id, subject, kind, person_id, data, at').in('subject', chatIds.map(function (id) { return 'CHAT:' + String(id).toLowerCase(); })).in('kind', PROBLEM_KINDS).order('id', { ascending: false }).limit(MARKS_MAX));
  return r.error ? null : problemLines(r.data);
}
// v55.83-AMG — one conversation that is on a screen: its problem and its urgent messages, from one question. { problems, urgent }, null = not known now.
async function recordOf(db, me, chatId) {
  var r = await ask(db.from(ALERT_RECORD).select('id, subject, kind, person_id, data, at').eq('subject', 'CHAT:' + String(chatId).toLowerCase()).in('kind', PROBLEM_KINDS.concat(URGENT_KINDS)).order('id', { ascending: false }).limit(MARKS_MAX));
  return r.error ? { problems: null, urgent: null } : { problems: problemLines(r.data), urgent: urgentShown(urgentIn(r.data), me) };
}
// is it about a problem that is not solved, and am I responsible for it? { conversation: { is: 'mine' | 'open' | '', who } }
async function problemOfChats(db, me, chatIds) {
  var rows = (await problemsOf(db, chatIds)) || []; var out = {};
  chatIds.forEach(function (k) { var x = problemNow(rows.filter(function (e) { return String(e.subject) === 'CHAT:' + String(k).toLowerCase(); })); out[String(k)] = !x || x.solved ? { is: '', who: [] } : { is: isResponsible(x, me) ? 'mine' : 'open', who: responsibleIds(x) }; });
  return out;
}
// The marks of these conversations. person = only this one's. Answers null when they could not be read (then nothing is said about them).
async function marksOf(db, chatIds, kinds, person) {
  if (!chatIds.length) { return []; }
  var q = db.from(ALERT_RECORD).select('id, subject, kind, person_id, data, at').in('subject', chatIds.map(function (id) { return 'CHAT:' + String(id).toLowerCase(); })).in('kind', kinds);
  if (person) { q = q.eq('person_id', person); }
  var r = await ask(q.order('id', { ascending: false }).limit(MARKS_MAX));
  return r.error ? null : chatMarks(r.data);
}
// This person now has read the conversation from one line up to another: written down with the time, so the sender sees when it was
// opened. It never holds anything up: when it cannot be noted, the sender still sees "opened", without the time.
async function noteOpened(db, chatId, me, from, upTo) { await ask(db.from(ALERT_RECORD).insert(markRow(CHAT_OPENED, chatId, me, upTo, from))); }

// Acknowledge on the box of one message: written down for the sender. It does NOT count as read: the message stays new in Messages.
// Only a message somebody else wrote, in a conversation I am in. Answers { ok, why, already }.
export async function ackLine(db, me, chatId, lineId) {
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: tablesMissing(found.error) ? 'not_ready' : 'read' }; }
  var chat = found.chat;
  if (found.gone || lineGone(found.removed, lineId)) { return { ok: true, already: true }; } // v55.83-AMF: deleted a moment ago: nothing to acknowledge, its box closes
  if (!chat || !lineNo(lineId)) { return { ok: false, why: 'not_yours' }; }
  var l = await ask(db.from(CHAT_LINES).select('id, chat_id, person_id, kind').eq('chat_id', chat.id).eq('id', lineNo(lineId)).limit(1));
  if (l.error) { return { ok: false, why: 'read' }; }
  var line = (l.data || [])[0];
  if (!line || line.kind !== 'text' || String(line.person_id).toLowerCase() === String(me).toLowerCase()) { return { ok: false, why: 'not_yours' }; }
  if (await urgentWaits(db, me, chat.id, line.id)) { return { ok: false, why: 'urgent_answer' }; } // v55.83-AMG: an urgent message is answered, not acknowledged
  var w = await ask(db.from(ALERT_RECORD).insert(markRow(CHAT_ACKED, chat.id, me, lineNo(line.id))));
  if (w.error) { return twice(w.error) ? { ok: true, already: true } : { ok: false, why: 'not_saved' }; }
  return { ok: true, already: false };
}

// The boxes: one for every message of somebody else that I have neither opened nor acknowledged, the newest first. unread = { conversation
// id: the numbers of those messages }, readAt = { conversation id: when I last read there }. A message of a conversation that is going
// back and forth gets no box (inTalk): it is only counted in news, for the side that opens and blinks.
// Answers { boxes, waiting, news: { conversation id: { n, top, asks } }, unseen } or null when it could not be read (the screen then keeps what it has).
// unseen (v55.83-ALW) = the messages news counts, for the list of what waits for me: { conversation id: [{ id, at, from, agreement }] }.
// own (v55.83-AKF) = the agreements that wait for my answer, as the screen was given them: they have their own box. Null = not known now: no
// box for any agreement this time. Every other line that asks for an agreement (I am not named in it) has a box like any line; one that was
// undone never comes here (myChats).
// urgent (v55.83-AMG) = { number of a message: 'waits' | 'over' }: the urgent ones I have to answer, or answered. They have a box of their own, never this one.
async function boxesFor(db, me, chats, unread, readAt, nowMs, own, urgent) {
  var hot = urgent || {};
  var has = own === null ? null : (own || []).filter(function (a) { return a && !a.ended; }).map(function (a) { return String(a.id).toLowerCase(); });
  var ownBox = function (l) { return !!l.agreement && (has === null || has.indexOf(String(l.agreement).toLowerCase()) !== -1); };
  var ids = Object.keys(unread).filter(function (k) { return unread[k].length; });
  if (!ids.length) { return { boxes: [], waiting: 0, news: {}, unseen: {} }; }
  var marks = await marksOf(db, ids, [CHAT_ACKED, CHAT_OPENED], me);
  if (!marks) { return null; }
  var acked = {};
  var touches = {};
  marks.forEach(function (m) { if (m.kind === 'acked') { acked[m.line] = true; } (touches[m.chat_id] = touches[m.chat_id] || []).push(m.at); });
  var open = []; var news = {}; var unseen = {};
  ids.forEach(function (k) {
    var mine = (touches[k.toLowerCase()] || []).concat(readAt[k] ? [readAt[k]] : []);
    var here = unread[k].filter(function (l) { return !acked[l.id] && hot[l.id] !== 'over'; });
    if (!here.length) { return; }
    unseen[k.toLowerCase()] = here;
    news[k] = { n: here.length, top: Math.max.apply(null, here.map(function (l) { return l.id; })) };
    var forMe = here.filter(ownBox).length; if (forMe) { news[k].asks = forMe; } // v55.83-ALD: that many of them ask for my answer to an agreement
    here.forEach(function (l) { if (!inTalk(l.at, mine, nowMs) && !ownBox(l) && !hot[l.id]) { open.push(l.id); } });
  });
  if (!open.length) { return { boxes: [], waiting: 0, news: news, unseen: unseen }; }
  open.sort(function (a, b) { return b - a; });
  var r = await ask(db.from(CHAT_LINES).select((await lineCols(db)) + ', send_key').in('id', open.slice(0, CHAT_BOXES)).order('id', { ascending: false }).limit(CHAT_BOXES));
  if (r.error) { return null; }
  // v55.83-AMD: a message that answers one of the conversation says which (the first words). Only the box in the Hub, never a phone.
  var quotes = {}; var inChat = {};
  (r.data || []).forEach(function (l) { if (l && quotedIn(l.send_key)) { (inChat[l.chat_id] = inChat[l.chat_id] || []).push(l); } });
  (await Promise.all(Object.keys(inChat).map(function (k) { return withQuotes(db, k, inChat[k]); }))).forEach(function (list) { list.forEach(function (l) { quotes[l.id] = l.quote; }); });
  var by = {};
  chats.forEach(function (c) { by[String(c.id)] = c; });
  // v55.83-AKO: is it about a problem that is not solved, and am I the one who is responsible? Read only when there is a box; not known now = not said
  var probs = (await problemsOf(db, (r.data || []).map(function (l) { return String(l.chat_id); }).filter(function (k, i, all) { return all.indexOf(k) === i; }))) || [];
  var probOf = function (k) { var x = problemNow(probs.filter(function (e) { return String(e.subject) === 'CHAT:' + k.toLowerCase(); })); return !x || x.solved ? { is: '', who: [] } : { is: isResponsible(x, me) ? 'mine' : 'open', who: responsibleIds(x) }; }; // who: v55.83-AME, everybody who is responsible
  return { waiting: open.length, news: news, unseen: unseen, boxes: (r.data || []).filter(function (l) { return l && by[String(l.chat_id)]; }).map(function (l) {
    var s = lineStart(l.body); var pr = probOf(String(l.chat_id));
    return { quote: quotes[l.id], id: lineNo(l.id), chat: String(l.chat_id), from: l.person_id, at: l.at || null, start: s.text, cut: s.cut, group: isGroup(by[String(l.chat_id)]), problem: pr.is, resp: pr.who, subject: String(by[String(l.chat_id)].subject || ''), people: 'subject' in by[String(l.chat_id)] ? (by[String(l.chat_id)].people || []).slice() : null }; // people (v55.83-ALH): said when it has no subject
  }) };
}
// What happened with the newest message I wrote in each of my open conversations: { conversation id: rowFate }. {} when not readable.
async function fatesFor(db, me, chats, removed) {
  var ids = chats.filter(function (c) { return !c.closed_at && lineNo(c.last_line_id) > 0; }).map(function (c) { return c.id; });
  if (!ids.length) { return {}; }
  var got = await Promise.all([
    ask(db.from(CHAT_LINES).select('id, chat_id, person_id, kind, at' + ((await hasMore(db)) ? ', agreement_id' : '')).in('chat_id', ids).eq('kind', 'text').order('id', { ascending: false }).limit(400)),
    ask(db.from(CHAT_MEMBERS).select(CHAT_MEMBER_COLS).in('chat_id', ids).limit(1000)),
    marksOf(db, ids, [CHAT_ACKED]),
  ]);
  if (got[0].error || got[1].error || !got[2]) { return {}; }
  var gone = await undoneOf(db, got[0].data, removed); if (!gone) { return {}; }
  got[0].data = keptLines(got[0].data, gone);
  var out = {};
  ids.forEach(function (id) {
    var here = function (x) { return x && String(x.chat_id) === String(id); };
    var lines = (got[0].data || []).filter(here);
    var mine = lines.filter(function (l) { return String(l.person_id).toLowerCase() === String(me).toLowerCase(); }).sort(function (a, b) { return lineNo(b.id) - lineNo(a.id); })[0];
    if (mine) { out[String(id)] = rowFate(lineFates(mine, (got[1].data || []).filter(here), got[2].filter(here), lines, me)); }
  });
  return out;
}

// Are conversations switched on (were the tables added)? Answers { ok, ready }.
export async function chatsReady(db) {
  var r = await ask(db.from(CHAT_TABLE).select('id').limit(1));
  if (r.error) { return { ok: !tablesMissing(r.error) ? false : true, ready: false }; }
  return { ok: true, ready: true };
}

// The member lines of one conversation. A line that is missing (it could not be saved when the conversation started) is added now,
// so every person in it can be rung and can mark what they read.
async function membersOf(db, chat) {
  var m = await ask(db.from(CHAT_MEMBERS).select(CHAT_MEMBER_COLS).eq('chat_id', chat.id).limit(100));
  if (m.error) { return null; }
  var rows = m.data || [];
  var have = {};
  rows.forEach(function (x) { if (x && x.person_id) { have[String(x.person_id).toLowerCase()] = true; } });
  var lack = (chat.people || []).filter(function (p) { return !have[String(p).toLowerCase()]; });
  if (lack.length) {
    var add = await ask(db.from(CHAT_MEMBERS).upsert(lack.map(function (p) { return { chat_id: chat.id, person_id: p }; }), { onConflict: 'chat_id,person_id', ignoreDuplicates: true }));
    if (!add.error) {
      var again = await ask(db.from(CHAT_MEMBERS).select(CHAT_MEMBER_COLS).eq('chat_id', chat.id).limit(100));
      if (!again.error) { rows = again.data || []; }
    }
  }
  return rows;
}
// One conversation, only when this person is in it. Answers the conversation or null (not there, or not theirs: the same answer).
// v55.83-AMF: gone = it was deleted (said only to somebody who was in it); removed = goneNow, for whoever reads its lines next.
export async function myChat(db, me, chatId) {
  if (!me || !isChatId(chatId)) { return { chat: null, error: null }; }
  var cols = await chatCols(db);
  var two = await Promise.all([ask(db.from(CHAT_TABLE).select(cols).eq('id', String(chatId).toLowerCase()).limit(1)), goneNow(db)]);
  var c = two[0];
  if (c.error || !two[1]) { return { chat: null, error: c.error || { message: 'not known now' } }; }
  var chat = (c.data || [])[0] || null;
  if (!chat || !isMember(chat, me)) { return { chat: null, error: null }; }
  return chatGone(two[1], chat.id) ? { chat: null, error: null, gone: true } : { chat: chat, error: null, removed: two[1] };
}
// why there is no conversation: 'chat_gone' = it was deleted
export function notThere(found) { return found && found.gone ? 'chat_gone' : 'not_yours'; }

// My conversations: the open ones and the newest closed ones, each with its newest line and how many lines I have not read.
// v55.83-AJF: and the boxes (boxesFor); with fates, also what happened with my newest message in each open one (asked while the list shows).
// Each row says how many of its new messages I have not even acknowledged, and the newest of them (news: the ones that blink).
// Answers { ok, ready, list, boxes, waiting, unseen }; boxes and unseen null = could not be read this time.
// urgent (v55.83-AMG) = the urgent messages that wait for my answer, in full (urgentForMe); null = not known now. Only with hotToo: a page from before it does
// not know them, and gets the ordinary box for them.
// asked (v55.83-AKF) = agreementsForMe, or its promise, when the screen knows agreements; an older page gets ordinary boxes for them.
export async function myChats(db, me, fates, nowMs, asked, hotToo) {
  if (!me) { return { ok: false, ready: true, list: [] }; }
  var full = await hasMore(db);
  if (full === null) { return { ok: false, ready: true, list: [] }; } // not known right now: the screen keeps what it has
  var cols = await chatCols(db); var lcols = await lineCols(db);
  var both = await Promise.all([
    ask(db.from(CHAT_TABLE).select(cols).contains('people', [me]).is('closed_at', null).order('last_line_at', { ascending: false }).limit(CHAT_OPEN_SHOWN)),
    ask(db.from(CHAT_TABLE).select(cols).contains('people', [me]).not('closed_at', 'is', null).order('closed_at', { ascending: false }).limit(CHAT_CLOSED_SHOWN + GONE_ROOM)),
    goneNow(db),
  ]);
  if (both[0].error || both[1].error) {
    var err = both[0].error || both[1].error;
    return tablesMissing(err) ? { ok: true, ready: false, list: [] } : { ok: false, ready: true, list: [] };
  }
  var removed = both[2]; if (!removed) { return { ok: false, ready: true, list: [] }; }
  var there = function (r) { return (r.data || []).filter(function (c) { return c && isMember(c, me) && !chatGone(removed, c.id); }); }; // v55.83-AMF: a deleted conversation is in nobody's list
  var chats = there(both[0]).concat(there(both[1]).slice(0, CHAT_CLOSED_SHOWN));
  if (!chats.length) { return { ok: true, ready: true, list: [], urgent: [], boxes: [], waiting: 0, unseen: {} }; }
  var ids = chats.map(function (c) { return c.id; });
  var hotRead = hotToo !== true ? null : readUrgentForMe(db, me, chats.filter(function (c) { return !c.closed_at; }).map(function (c) { return c.id; })); // v55.83-AMG: at the same time as the rest
  // Three small reads: how far I have read, the newest line each conversation names, and every line newer than that one. The third is
  // empty unless noting a line failed when it was written; the lines themselves decide, and what is behind is noted right on the way.
  var named = chats.map(function (c) { return lineNo(c.last_line_id); }).filter(function (n) { return n > 0; });
  var asks = [
    ask(db.from(CHAT_MEMBERS).select('chat_id, person_id, read_line_id, read_at').eq('person_id', me).in('chat_id', ids).limit(200)),
    named.length ? ask(db.from(CHAT_LINES).select(lcols).in('id', named).limit(200)) : { data: [] },
  ];
  for (var g = 0; g < chats.length; g += ASKED_TOGETHER) {
    asks.push(ask(db.from(CHAT_LINES).select(lcols).eq('kind', 'text').or(chats.slice(g, g + ASKED_TOGETHER).map(function (c) {
      return 'and(chat_id.eq.' + c.id + ',id.gt.' + lineNo(c.last_line_id) + ')';
    }).join(',')).order('id', { ascending: false }).limit(200)));
  }
  var got = await Promise.all(asks);
  if (got[0].error || got[1].error) { return { ok: false, ready: true, list: [] }; }
  var newer = []; got.slice(2).forEach(function (r) { newer = newer.concat(r.data || []); }); // could not be read: as the conversations say
  if (newer.length) { chats = await Promise.all(chats.map(function (c) { return healNewest(db, c, newer.filter(function (l) { return l && String(l.chat_id) === String(c.id); })); })); }
  var lastLines = (got[1].data || []).concat(newer);
  var gone = await undoneOf(db, lastLines, removed); if (!gone) { return { ok: false, ready: true, list: [] }; }
  var kept = keptLines(lastLines, gone);
  if (kept.length < lastLines.length) { // a conversation whose newest line was an agreement or a message that is gone shows the line before it
    var bare = chats.filter(function (c) { var here = function (l) { return String(l.chat_id) === String(c.id); }; return lastLines.some(here) && !kept.some(here); });
    var prev = await Promise.all(bare.map(function (c) { return ask(db.from(CHAT_LINES).select(lcols).eq('chat_id', c.id).eq('kind', 'text').order('id', { ascending: false }).limit(CHAT_TAIL)); }));
    if (prev.some(function (r) { return !!r.error; })) { return { ok: false, ready: true, list: [] }; }
    var older = []; prev.forEach(function (r) { older = older.concat(r.data || []); });
    var too = await undoneOf(db, older, removed); if (!too) { return { ok: false, ready: true, list: [] }; }
    lastLines = kept.concat(keptLines(older, too));
  }
  var mine = got[0].data || [];
  var readOf = {}; var readAt = {};
  mine.forEach(function (m) { readOf[String(m.chat_id)] = lineNo(m.read_line_id); readAt[String(m.chat_id)] = m.read_at || null; });
  // the conversations with a line newer than what I read: count the lines of others there
  var behind = chats.filter(function (c) { return lineNo(c.last_line_id) > (readOf[String(c.id)] || 0); });
  // Each conversation is counted by itself (one long unread conversation never hides another's new lines), from my own read
  // line on, and only so far: at most CHAT_COUNT_MAX lines each, for the CHAT_COUNTED conversations written in last. A
  // conversation beyond that still says it has something new.
  var fresh = {};
  var unread = {}; // v55.83-AJF: those messages, { id, at }
  if (behind.length) {
    var counted = behind.slice(0, CHAT_COUNTED);
    var counts = await Promise.all(counted.map(function (c) {
      return ask(db.from(CHAT_LINES).select(full ? 'id, at, person_id, agreement_id' : 'id, at, person_id').eq('chat_id', c.id).eq('kind', 'text').neq('person_id', me).gt('id', readOf[String(c.id)] || 0).order('id', { ascending: false }).limit(CHAT_COUNT_MAX));
    }));
    if (counts.some(function (n) { return !!n.error; })) { return { ok: false, ready: true, list: [] }; }
    var asked9 = []; counts.forEach(function (n) { asked9 = asked9.concat(n.data || []); });
    var off9 = await undoneOf(db, asked9, removed); if (!off9) { return { ok: false, ready: true, list: [] }; }
    counts = counts.map(function (n) { return { data: keptLines(n.data, off9) }; }); // what was undone is not new to anybody
    counted.forEach(function (c, i) { fresh[String(c.id)] = (counts[i].data || []).length; unread[String(c.id)] = (counts[i].data || []).map(function (l) { return { id: lineNo(l.id), at: l.at, from: l.person_id, agreement: l.agreement_id || null }; }); });
    behind.slice(CHAT_COUNTED).forEach(function (c) { fresh[String(c.id)] = 1; });
  }
  var urgent = await urgentForMe(db, me, chats, await hotRead, function (k) { return problemOfChats(db, me, k); }); var hot = {}; // v55.83-AMG
  if (urgent) { urgent.over.forEach(function (n) { hot[n] = 'over'; }); urgent.list.forEach(function (u) { hot[u.line] = 'waits'; }); }
  var extra = await Promise.all([boxesFor(db, me, chats, unread, readAt, Number(nowMs) || Date.now(), asked ? await asked : asked, hot), fates === true ? fatesFor(db, me, chats, removed) : null, fates === true ? problemsOf(db, ids) : null]);
  var rows = chatRows(chats, mine, lastLines, fresh, me);
  if (extra[0]) { rows.forEach(function (r) { r.news = extra[0].news[r.id] || null; }); }
  if (extra[1]) { rows.forEach(function (r) { r.fate = extra[1][r.id] || null; }); }
  if (extra[2]) { rows.forEach(function (r) { var p = problemNow(extra[2].filter(function (e) { return String(e.subject) === 'CHAT:' + String(r.id).toLowerCase(); })); r.problem = !!p && !p.solved; r.wasSolved = !!p && !!p.solved; r.resp = r.problem ? responsibleIds(p) : [];
    r.solved = !p || !p.solved ? '' : p.solved.how === 'waiting' ? (p.by === String(me).toLowerCase() ? 'confirm' : '') : (Number(nowMs) || Date.now()) - Date.parse(p.solved.at) < 2 * 86400000 ? 'yes' : ''; }); } // v55.83-AKO; AKP: what waits for my yes, and what was solved in the last two days
  // gone (v55.83-AMF) = the number of the newest line of the record about anything deleted or brought back: then what waits is looked up again
  return { ok: true, ready: true, list: rows, urgent: urgent ? urgent.list : hotToo === true ? null : undefined, boxes: extra[0] ? extra[0].boxes : null, waiting: extra[0] ? extra[0].waiting : 0, unseen: extra[0] ? extra[0].unseen : null, gone: Object.keys(removed.last).reduce(function (t, k) { return Math.max(t, removed.last[k]); }, 0) };
}

// Open one conversation: who is in it, how far each has read, its newest lines (or the ones before a line, for "earlier lines"),
// and the team message it answers when it answers one. Nothing is written. Answers { ok, why, chat, members, lines, more, about, marks }
// (marks, v55.83-AJF: who acknowledged and who opened which message, and when).
export async function openChat(db, me, chatId, before) {
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: tablesMissing(found.error) ? 'not_ready' : 'read' }; }
  var chat = found.chat;
  if (!chat) { return { ok: false, why: notThere(found) }; }
  var q = db.from(CHAT_LINES).select((await lineCols(db)) + ', send_key').eq('chat_id', chat.id); // send_key: only to find its files and what it answers (withFiles takes it off)
  if (lineNo(before)) { q = q.lt('id', lineNo(before)); }
  var got = await Promise.all([membersOf(db, chat), ask(q.order('id', { ascending: false }).limit(CHAT_PAGE)), marksOf(db, [chat.id], [CHAT_ACKED, CHAT_OPENED]), recordOf(db, me, chat.id), ticketsOfChat(db, me, chat.id), eventsOfChat(db, me, chat.id)]);
  if (!got[0] || got[1].error) { return { ok: false, why: 'read' }; }
  var gone = await undoneOf(db, got[1].data, found.removed); if (!gone) { return { ok: false, why: 'read' }; }
  chat = await healNewest(db, chat, got[1].data || []);
  var lines = await withFiles(db, chat.id, await withQuotes(db, chat.id, linesToShow((got[1].data || []).slice().reverse(), gone)));
  var about = null;
  if (chat.about_message) {
    var mid = String(chat.about_message);
    var a = await ask(db.from('announcements').select('id, title, body, posted_by, created_at').eq('id', /^[0-9]+$/.test(mid) ? Number(mid) : mid).limit(1));
    var msg = !a.error && (a.data || [])[0];
    if (msg) { about = { title: String(msg.title || '').substring(0, 300), body: String(msg.body || '').substring(0, 4000), posted_by: msg.posted_by || null, created_at: msg.created_at || null }; }
  }
  return { ok: true, chat: chat, members: got[0], lines: lines, more: (got[1].data || []).length === CHAT_PAGE, about: about, marks: got[2] || [], problem: got[3].problems ? problemNow(got[3].problems) : undefined, urgent: got[3].urgent || undefined, tickets: got[4].list || undefined, can_ticket: got[4].can, events: got[5].list || undefined, can_event: got[5].can };
}

// The look while a conversation is open on the screen: the lines newer than the ones the screen has (after = its newest line; with
// no "after", the newest CHAT_TAIL lines), how far everybody read, and whether it is open.
// read = "I have read up to this line"; here = "it is on my screen now" (so my phone is not rung for it). Those two are the only
// things written, and v55.83-AJF the time I read it. While it is on my screen the marks come along. Answers { ok, why, chat, members, lines, more, marks } (more = there are more new lines than one look brings: read it afresh).
export async function lookChat(db, me, chatId, read, here, nowMs, after) {
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: tablesMissing(found.error) ? 'not_ready' : 'read' }; }
  var chat = found.chat;
  if (!chat) { return { ok: false, why: notThere(found) }; }
  var from = lineNo(after);
  var lcols = (await lineCols(db)) + ', send_key';
  var tail = from > 0
    ? ask(db.from(CHAT_LINES).select(lcols).eq('chat_id', chat.id).gt('id', from).order('id', { ascending: true }).limit(CHAT_PAGE))
    : ask(db.from(CHAT_LINES).select(lcols).eq('chat_id', chat.id).order('id', { ascending: false }).limit(CHAT_TAIL));
  var got = await Promise.all([membersOf(db, chat), tail, here === true ? marksOf(db, [chat.id], [CHAT_ACKED, CHAT_OPENED]) : null, here === true ? recordOf(db, me, chat.id) : null]);
  if (!got[0] || got[1].error) { return { ok: false, why: 'read' }; }
  var members = got[0];
  var gone = await undoneOf(db, got[1].data, found.removed); if (!gone) { return { ok: false, why: 'read' }; }
  var more = from > 0 && (got[1].data || []).length === CHAT_PAGE;
  chat = await healNewest(db, chat, got[1].data || []);
  var lines = await withFiles(db, chat.id, await withQuotes(db, chat.id, linesToShow(from > 0 ? (got[1].data || []).slice() : (got[1].data || []).slice().reverse(), gone)));
  var newest = lineNo(chat.last_line_id);
  lines.forEach(function (l) { if (lineNo(l.id) > newest) { newest = lineNo(l.id); } });
  var mine = members.filter(function (m) { return m && m.person_id === me; })[0] || null;
  var upTo = Math.min(lineNo(read), newest); // never further than what was written
  var nowIso = new Date(Number(nowMs) || Date.now()).toISOString();
  if (mine && upTo > lineNo(mine.read_line_id)) {
    var patch = { read_line_id: upTo, read_at: nowIso };
    if (here === true) { patch.seen_at = nowIso; }
    var w = await ask(db.from(CHAT_MEMBERS).update(patch).eq('chat_id', chat.id).eq('person_id', me).lt('read_line_id', upTo));
    if (!w.error) { members = members.map(function (m) { return m === mine ? Object.assign({}, m, patch) : m; }); await noteOpened(db, chat.id, me, lineNo(mine.read_line_id), upTo); }
  } else if (mine && here === true) {
    var s = await ask(db.from(CHAT_MEMBERS).update({ seen_at: nowIso }).eq('chat_id', chat.id).eq('person_id', me));
    if (!s.error) { members = members.map(function (m) { return m === mine ? Object.assign({}, m, { seen_at: nowIso }) : m; }); }
  }
  var out = { ok: true, chat: chat, members: members, lines: lines, more: more, removed: goneLinesOf(found.removed, chat.id) }; // removed (v55.83-AMF): the numbers of its deleted messages, for the lines that are on the screen already
  if (got[2]) { out.marks = got[2]; }
  // solved and not solved write a line, so with a new line the strip on top changes at once, not only at the next "on my screen"
  var pr = got[3] || (from > 0 && lines.length ? await recordOf(db, me, chat.id) : null);
  if (pr && pr.problems) { out.problem = problemNow(pr.problems); }
  if (pr && pr.urgent) { out.urgent = pr.urgent; } // v55.83-AMG
  // how its tickets stand: with every "on my screen", and at once with a new line (closing a ticket writes one)
  if (here === true || (from > 0 && lines.length)) {
    var two = await Promise.all([ticketsOfChat(db, me, chat.id), eventsOfChat(db, me, chat.id)]); var tk = two[0], ev = two[1];
    if (ev.list) { out.events = ev.list; } if (ev.can !== undefined) { out.can_event = ev.can; }
    if (tk.list) { out.tickets = tk.list; } if (tk.can !== undefined) { out.can_ticket = tk.can; } }
  return out;
}

// The names of these people and who of them is active in the Hub. known = false: it could not be read.
async function teamOf(db, ids) {
  var out = { known: false, name: {}, active: {} };
  var u = await ask(db.from('users').select('id, name, active').in('id', ids).limit(100));
  if (u.error || !Array.isArray(u.data)) { return out; }
  out.known = true;
  u.data.forEach(function (x) { if (x && x.id) { var k = String(x.id).toLowerCase(); out.name[k] = String(x.name || ''); if (isActiveUser(x)) { out.active[k] = true; } } });
  return out;
}

// v55.83-ALH — the subject as the alerts want it: '' = it has none; undefined = not known (the subject was not read with this conversation)
function chatSubject(chat) { return chat && 'subject' in chat ? String(chat.subject || '') : undefined; }

// Ring the people a new line is for, and note on their member line that they were rung (so the next line does not ring them again
// until they have read). A person who is no longer active in the Hub is never rung. Never rejects; gives up after CHAT_RING_WAIT_MS (the line itself is already saved).
async function ringForLine(db, me, chat, members, line, env, nowMs, f) {
  var out = { people: 0, devices: 0, delivered: 0, ready: false };
  try {
    var to = whoToRing((members || []).filter(function (m) { return m && lineNo(m.read_line_id) < lineNo(line.id); }), me, nowMs); // never for a line they have read already (the same send again, later)
    if (!to.length) { return out; }
    var team = (f && f.team) || await teamOf(db, [me].concat(to, chat.people || []));
    if (team.known) { to = to.filter(function (p) { return team.active[p] === true; }); }
    out.people = to.length;
    if (!to.length) { return out; }
    var name = team.name[String(me).toLowerCase()] || '';
    var r = await ringPeople(db, to, chatPush(chat.id, name, { reply: !!(f && f.reply), group: isGroup(chat), line: line.id, asks: !!(f && f.asks), urgent: !!(f && f.urgent),
      subject: chatSubject(chat), names: (chat.people || []).map(function (p) { return team.name[String(p).toLowerCase()]; }), count: (chat.people || []).length }), env, { actorId: me }); // v55.83-ALH: what it is about
    out.ready = !!r.ready; out.devices = r.devices || 0; out.delivered = r.delivered || 0;
    if (!r.ready || r.noted !== true) { return out; } // nothing was written down: the next line tries again
    var took = {}; var tried = {};
    (r.per || []).forEach(function (d) {
      if (!d || !d.user_id) { return; }
      tried[String(d.user_id).toLowerCase()] = true;
      if (d.ok === true) { took[String(d.user_id).toLowerCase()] = true; }
    });
    var nowIso = new Date(Number(nowMs) || Date.now()).toISOString();
    var yes = to.filter(function (p) { return took[p]; });                 // a phone took it
    var no = to.filter(function (p) { return !took[p] && tried[p]; });     // a phone was tried and did not take it: tried again later (whoToRing)
    var none = to.filter(function (p) { return !tried[p]; });              // no phone: the alert is written down in the Hub, nothing to try again
    var marks = [];
    if (none.length) { marks.push(ask(db.from(CHAT_MEMBERS).update({ rang_line_id: line.id, rang_ok: false, rang_at: null }).eq('chat_id', chat.id).in('person_id', none).lt('rang_line_id', line.id))); }
    // never moved back: a ring for an older line that finishes late does not write over the mark of a newer one
    if (yes.length) { marks.push(ask(db.from(CHAT_MEMBERS).update({ rang_line_id: line.id, rang_ok: true, rang_at: nowIso }).eq('chat_id', chat.id).in('person_id', yes).lt('rang_line_id', line.id))); }
    if (no.length) { marks.push(ask(db.from(CHAT_MEMBERS).update({ rang_line_id: line.id, rang_ok: false, rang_at: nowIso }).eq('chat_id', chat.id).in('person_id', no).lt('rang_line_id', line.id))); }
    await Promise.all(marks);
    return out;
  } catch (e) { return out; }
}
function ringCapped(db, me, chat, members, line, env, nowMs, f, waitMs) {
  var t = null;
  var cap = new Promise(function (resolve) { t = setTimeout(function () { resolve({ people: 0, devices: 0, delivered: 0, ready: false, slow: true }); }, Number(waitMs) > 0 ? Number(waitMs) : CHAT_RING_WAIT_MS); });
  return Promise.race([ringForLine(db, me, chat, members, line, env, nowMs, f), cap]).then(function (v) { clearTimeout(t); return v; }, function () { clearTimeout(t); return { people: 0, devices: 0, delivered: 0, ready: false }; });
}

// Everybody a new line is for. v55.83-AKF: when it asks for an agreement (f.asked = who must agree), their phones say so, and ring also when an
// older message still waits for them; the others in the conversation get the ordinary alert. v55.83-AMG: the same for who must answer an urgent one (f.must).
async function ringAll(db, me, chat, members, line, env, nowMs, f) {
  var asked = Array.isArray(f.must) ? f.must : f.asked;
  if (!Array.isArray(asked)) { return ringCapped(db, me, chat, members, line, env, nowMs, f, f.waitMs); }
  var isAsked = function (m) { return !!m && asked.some(function (p) { return String(p).toLowerCase() === String(m.person_id || '').toLowerCase(); }); };
  var both = await Promise.all([
    ringCapped(db, me, chat, members.filter(isAsked).map(function (m) { return lineNo(m.rang_line_id) >= lineNo(line.id) ? m : Object.assign({}, m, { rang_line_id: 0 }); }), line, env, nowMs, Object.assign({}, f, Array.isArray(f.must) ? { urgent: true } : { asks: true }), f.waitMs),
    ringCapped(db, me, chat, members.filter(function (m) { return !isAsked(m); }), line, env, nowMs, f, f.waitMs),
  ]);
  return both[0];
}

// The conversation's newest line (never moved back): the lists show a conversation by it. Tried twice. Answers false when it could not
// be noted; then the conversation could be missing from the lists, so whoever reads it next (openChat, lookChat, myChats) notes it.
async function noteNewest(db, chatId, line, nowIso) {
  for (var i = 0; i < 2; i++) {
    var r = await ask(db.from(CHAT_TABLE).update({ last_line_id: line.id, last_line_at: line.at || nowIso }).eq('id', chatId).lt('last_line_id', line.id));
    if (!r.error) { return true; }
  }
  return false;
}
// lines = what was just read of this conversation: a newest line that was never noted is noted now. The answer goes by the lines, also
// when noting fails once more (then the next reading tries again).
async function healNewest(db, chat, lines) {
  var top = null;
  (lines || []).forEach(function (l) { if (l && l.kind === 'text' && lineNo(l.id) > lineNo(top && top.id)) { top = l; } });
  if (!top || lineNo(top.id) <= lineNo(chat.last_line_id)) { return chat; }
  await noteNewest(db, chat.id, top, new Date().toISOString());
  return Object.assign({}, chat, { last_line_id: lineNo(top.id), last_line_at: top.at || chat.last_line_at });
}
// After writing: how far the writer has read. Their own line counts only when nothing of somebody else sits unseen before it (seen =
// the newest line that was on their screen): a line they never saw stays unread, and its sender does not see "opened".
// box (v55.83-AMG) = the urgent messages whose box, with all their words, was answered: those were seen too.
async function readAfterWriting(db, chat, mine, me, line, seen, nowIso, box) {
  var inBox = (Array.isArray(box) ? box : []).map(lineNo).filter(Boolean).slice(0, 20);
  var have = lineNo(mine && mine.read_line_id);
  var saw = Math.max(have, Math.min(lineNo(seen), line.id));
  var gap = await ask(db.from(CHAT_LINES).select('id').eq('chat_id', chat.id).eq('kind', 'text').neq('person_id', me).gt('id', saw).lt('id', line.id).limit(1 + inBox.length));
  var upTo = !gap.error && !(gap.data || []).some(function (l) { return inBox.indexOf(lineNo(l.id)) === -1; }) ? line.id : saw;
  if (upTo <= have) { return; }
  await ask(db.from(CHAT_MEMBERS).update({ read_line_id: upTo, read_at: nowIso }).eq('chat_id', chat.id).eq('person_id', me).lt('read_line_id', upTo));
}

// Write one line in a conversation I am in. A closed conversation opens again (with a "reopened" line), unless the same people
// already have another open one: then nothing is written and the answer names that one. The others are rung.
// f = { reply: this line answers a team message (the alert says so), waitMs, key: the key of this send (see cleanKey), seen: the newest line on the writer's screen,
//       files: v55.83-AKK, the files that go with it, as takeFiles checked them (then words are not needed, and a key is),
//       quote: v55.83-AMD, the number of the message it answers: one of this conversation, else nothing is sent (why 'quote_gone'); it needs a key too }.
//       What it answers is for the conversation only: the phones never hear of it.
//       urgent: v55.83-AMG, everybody in it this person may ask that must answer it (urgentPeople; nobody = nothing is sent, why 'urgent_who'); box: the
//       numbers of the urgent messages it was typed under. The answer then says urgent (who must answer) or urgent_failed (sent, but not marked), and answered (the urgent ones it answered) or answer_failed (saved, but not noted as the answer: the same send again notes it) }.
// The same send arriving twice (the answer was lost and the person pressed Send again) is saved ONCE: the second time the Hub
// answers with the line it already has, and finishes what the first time left undone (why 'unlisted': the line is saved, but the
// conversation's newest line could not be noted). Answers { ok, why, line, reopened, rang, other, again }.
export async function sayInChat(db, me, chatId, text, env, nowMs, f) {
  var files = (f && f.files) || [];
  var body = bodyWithFiles(cleanLine(text), files);
  if (!body) { return { ok: false, why: 'empty' }; }
  var key = cleanKey(f && f.key);
  var quote = f && f.quote ? lineNo(f.quote) : 0;
  if (f && f.quote && !quote) { return { ok: false, why: 'quote_gone' }; }
  if ((files.length || quote) && !key) { return { ok: false, why: 'bad' }; }
  var shown = async function (l) { return files.length || quote ? (await withFiles(db, chat.id, await withQuotes(db, chat.id, [Object.assign({ person_id: me, kind: 'text' }, l, { send_key: key })])))[0] : l; };
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: tablesMissing(found.error) ? 'not_ready' : 'read' }; }
  var chat = found.chat;
  if (!chat) { return { ok: false, why: notThere(found) }; }
  if (quote) { // v55.83-AMD: the message it answers is looked up in THIS conversation, never taken from the screen
    var qt = await ask(db.from(CHAT_LINES).select('id, kind').eq('chat_id', chat.id).eq('id', quote).limit(1));
    if (qt.error) { return { ok: false, why: 'write' }; }
    if (!mayAnswer((qt.data || [])[0]) || lineGone(found.removed, quote)) { return { ok: false, why: 'quote_gone' }; }
    key = keyWithQuote(key, quote); if (!key) { return { ok: false, why: 'bad' }; }
  }
  var two = await Promise.all([membersOf(db, chat), teamOf(db, chat.people || [])]);
  var members = two[0]; var team = two[1];
  if (!members) { return { ok: false, why: 'read' }; }
  // nobody else in it can sign in to the Hub any more: nobody would ever read the line, so it is not taken
  if (team.known && !(chat.people || []).some(function (p) { var v = String(p).toLowerCase(); return v !== String(me).toLowerCase() && team.active[v] === true; })) { return { ok: false, why: 'nobody_left' }; }
  var must = null; // v55.83-AMG: before anything is written
  if (f && f.urgent) { must = await urgentPeople(db, me, chat.people); if (!must || !must.length) { return { ok: false, why: must ? 'urgent_who' : 'read' }; } }
  var reopened = false;
  var wasClosed = !!chat.closed_at;
  var again = false;
  var line = null;
  if (key && wasClosed) {
    // this send may already be saved (and the conversation closed since): then nothing is reopened and nothing is written
    var had = await ask(db.from(CHAT_LINES).select(CHAT_LINE_COLS).eq('chat_id', chat.id).eq('person_id', me).eq('send_key', key).limit(1));
    if (!had.error && (had.data || [])[0]) { if (!(await noteNewest(db, chat.id, (had.data || [])[0], new Date(Number(nowMs) || Date.now()).toISOString()))) { return { ok: false, why: 'unlisted' }; } return { ok: true, line: await shown((had.data || [])[0]), reopened: false, again: true, rang: { people: 0, devices: 0, delivered: 0, ready: false }, chat: chat.id }; }
  }
  if (files.length && !(await keepFiles(db, me, chat.id, key, files))) { return { ok: false, why: 'write' }; } // before the line: nobody ever sees it without its files
  if (chat.closed_at) {
    var ro = await ask(db.from(CHAT_TABLE).update({ closed_at: null, closed_by: null }).eq('id', chat.id).not('closed_at', 'is', null).select('id'));
    if (ro.error) {
      if (!twice(ro.error)) { return { ok: false, why: 'write' }; }
      // the same people have another open conversation: the line belongs there
      var k = await ask(db.from(CHAT_TABLE).select('people_key, about_message').eq('id', chat.id).limit(1));
      var mineKey = !k.error && (k.data || [])[0];
      var o = mineKey ? await openTwin(db, mineKey.people_key, mineKey.about_message, chat.subject) : null;
      var other = o && o.chat ? o.chat.id : null;
      return { ok: false, why: 'other_open', other: other };
    }
    if ((ro.data || []).length) {
      reopened = true;
      await ask(db.from(CHAT_LINES).insert({ chat_id: chat.id, person_id: me, kind: 'reopened', body: '' }));
    }
    chat = Object.assign({}, chat, { closed_at: null, closed_by: null });
  }
  var row = { chat_id: chat.id, person_id: me, kind: 'text', body: body };
  if (key) { row.send_key = key; }
  if (f && f.agreement) { row.agreement_id = f.agreement; } // v55.83-AKF: this line asks for an agreement (agreements-server)
  var w = await ask(db.from(CHAT_LINES).insert(row).select(CHAT_LINE_COLS));
  line = !w.error && (w.data || [])[0];
  if (!line && key && twice(w.error)) {
    // this very send is already saved: answer with that line. What follows (newest line, read, ring) is safe to do again.
    var was = await ask(db.from(CHAT_LINES).select(CHAT_LINE_COLS).eq('chat_id', chat.id).eq('person_id', me).eq('send_key', key).limit(1));
    line = !was.error && (was.data || [])[0];
    again = !!line;
  }
  if (!line || !lineNo(line.id)) { return { ok: false, why: 'write', reopened: reopened }; }
  var nowIso = new Date(Number(nowMs) || Date.now()).toISOString();
  var mine = members.filter(function (m) { return m && String(m.person_id || '').toLowerCase() === String(me).toLowerCase(); })[0] || null;
  var done = await Promise.all([
    // somebody closed the conversation in the moment this line was written: the line opens it again, as writing always does
    wasClosed ? Promise.resolve({ data: [] }) : ask(db.from(CHAT_TABLE).update({ closed_at: null, closed_by: null }).eq('id', chat.id).not('closed_at', 'is', null).select('id')),
    noteNewest(db, chat.id, line, nowIso),
    // Whether the conversation is on their screen is NOT taken from writing (a reply sent from
    // the message pop-up has no conversation on screen): only the screen itself says so, in its look.
    readAfterWriting(db, chat, mine, me, line, f && f.seen, nowIso, f && f.box),
    must ? keepUrgent(db, me, chat.id, lineNo(line.id), must) : null,
    isAnswer({ kind: 'text', body: body }) ? urgentAnswered(db, me, chat.id, lineNo(line.id), f && f.box, f && f.seen) : [],
  ]);
  if (done[0] && !done[0].error && (done[0].data || []).length) {
    reopened = true;
    await ask(db.from(CHAT_LINES).insert({ chat_id: chat.id, person_id: me, kind: 'reopened', body: '' }));
  }
  if (must && done[3] !== true) { must = null; }
  var rang = await ringAll(db, me, chat, members, line, env, nowMs, Object.assign({}, f, { team: team, must: must, urgent: false }));
  if (done[1] !== true) { return { ok: false, why: 'unlisted', reopened: reopened }; } // saved and rung, but the lists do not know it yet: the same send again notes it
  return { ok: true, line: await shown(line), reopened: reopened, rang: rang, chat: chat.id, again: again, answered: done[4] || [], answer_failed: done[4] === null, urgent: must || undefined, urgent_failed: !!(f && f.urgent && !must) };
}

// Start a conversation with these people and write its first line. When the same people already have an open one, the line goes
// there instead (one open conversation per group, and v55.83-AKF per subject: f.subject). about = the id of the team message it answers, or nothing.
// Answers { ok, why, id, line, existed, rang }.
export async function startChat(db, me, others, text, about, env, nowMs, f) {
  var body = cleanLine(text);
  if (!me) { return { ok: false, why: 'bad' }; }
  if (!body && !((f && f.files) || []).length) { return { ok: false, why: 'empty' }; }
  var ids = cleanOthers(others, me);
  if (!ids.length) { return { ok: false, why: 'nobody' }; }
  if (ids.length > CHAT_MAX_OTHERS) { return { ok: false, why: 'too_many' }; }
  var u = await ask(db.from('users').select('id, name, active').in('id', ids).limit(100));
  if (u.error) { return { ok: false, why: 'read' }; }
  var active = {};
  (u.data || []).forEach(function (x) { if (x && x.id && isActiveUser(x)) { active[String(x.id).toLowerCase()] = true; } });
  if (ids.some(function (id) { return !active[id]; })) { return { ok: false, why: 'inactive' }; }
  var people = peopleSorted(ids, me);
  if (f && f.urgent) { var must = await urgentPeople(db, me, people); if (!must || !must.length) { return { ok: false, why: must ? 'urgent_who' : 'read' }; } } // v55.83-AMG: no empty conversation is left behind
  var key = peopleKey(people);
  var aboutId = about === undefined || about === null || String(about) === '' ? null : String(about).substring(0, 80);
  var subject = cleanSubject(f && f.subject);
  if (subject && (await offWhy(db))) { return { ok: false, why: await offWhy(db) }; }
  var find = function () { return openTwin(db, key, aboutId, subject); };
  var have = await find();
  if (have.error) { return { ok: false, why: tablesMissing(have.error) ? 'not_ready' : 'read' }; }
  var chat = have.chat;
  var sendKey = cleanKey(f && f.key);
  if (sendKey && have.all.length && (await hasMore(db))) { // this very send is already in a conversation of these people whose subject changed since
    var sent = await ask(db.from(CHAT_LINES).select('chat_id').in('chat_id', have.all.map(function (c) { return c.id; })).eq('person_id', me).eq('send_key', sendKey).limit(1));
    if (sent.error) { return { ok: false, why: 'read' }; }
    var there = (sent.data || [])[0];
    if (there) { chat = have.all.filter(function (c) { return String(c.id) === String(there.chat_id); })[0] || chat; }
  }
  var existed = !!chat;
  if (!chat) {
    var row = { started_by: me, people: people, people_key: key, about_message: aboutId };
    if (subject) { row.subject = subject; }
    var made = await ask(db.from(CHAT_TABLE).insert(row).select(await chatCols(db)));
    if (made.error && twice(made.error)) {
      // somebody (or a second press) started the same conversation in the same moment: use that one
      var again = await find();
      chat = again.chat;
      existed = !!chat;
      if (!chat) { return { ok: false, why: 'write' }; }
    } else if (made.error || !(made.data || [])[0]) {
      return { ok: false, why: 'write' };
    } else {
      chat = (made.data || [])[0];
      await ask(db.from(CHAT_MEMBERS).upsert(people.map(function (p) { return { chat_id: chat.id, person_id: p }; }), { onConflict: 'chat_id,person_id', ignoreDuplicates: true }));
    }
  }
  var said = await sayInChat(db, me, chat.id, body, env, nowMs, f);
  if (!said.ok) { return { ok: false, why: said.why, id: chat.id, existed: existed }; }
  return { ok: true, id: chat.id, line: said.line, existed: existed, rang: said.rang, urgent: said.urgent, urgent_failed: said.urgent_failed };
}

// Reply to a team message: a conversation between me and its sender, about that message, with my reply as a line. Only a person
// the message was sent to can reply, never its sender. Answers as startChat (why also: gone, own, not_yours, no_sender).
export async function replyToMessage(db, me, messageId, text, env, nowMs, key) {
  var mid = messageId === undefined || messageId === null ? '' : String(messageId).substring(0, 80);
  if (!me || !mid) { return { ok: false, why: 'bad' }; }
  if (!cleanLine(text)) { return { ok: false, why: 'empty' }; }
  var a = await ask(db.from('announcements').select('id, title, posted_by, target_user, active').eq('id', /^[0-9]+$/.test(mid) ? Number(mid) : mid).limit(1));
  if (a.error) { return { ok: false, why: 'read' }; }
  var no = replyRefused((a.data || [])[0], me);
  if (no) { return { ok: false, why: no }; }
  var msg = (a.data || [])[0];
  return startChat(db, me, [msg.posted_by], text, String(msg.id), env, nowMs, { reply: true, key: key, subject: (await hasMore(db)) ? cleanSubject(String(msg.title || '')) : '' }); // v55.83-AKF: its subject is the title of that message
}

// "It is no longer on my screen" (the person closed it, left the Hub, or walked away): the next line rings their phone again.
// read = "I have read up to this line", as in a look. A line of somebody else that came while the conversation was on my screen did
// not ring me; when I leave without having read it, my own phone rings for it now, so it is never missed silently.
// Of the conversation only my own member line is written. Answers { ok, why, rang }.
export async function leaveChat(db, me, chatId, read, env, nowMs) {
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: tablesMissing(found.error) ? 'not_ready' : 'read' }; }
  var chat = found.chat;
  if (!chat) { return { ok: false, why: notThere(found) }; }
  var w = await ask(db.from(CHAT_MEMBERS).update({ seen_at: null }).eq('chat_id', chat.id).eq('person_id', me));
  if (w.error) { return { ok: false, why: 'write' }; }
  var nothing = { ok: true, rang: { people: 0, devices: 0, delivered: 0, ready: false } };
  var m = await ask(db.from(CHAT_MEMBERS).select(CHAT_MEMBER_COLS).eq('chat_id', chat.id).eq('person_id', me).limit(1));
  var mine = !m.error && (m.data || [])[0];
  if (!mine) { return nothing; }
  var have = lineNo(mine.read_line_id);
  var upTo = Math.min(lineNo(read), lineNo(chat.last_line_id)); // never further than what was written
  if (upTo > have) {
    var r = await ask(db.from(CHAT_MEMBERS).update({ read_line_id: upTo, read_at: new Date(Number(nowMs) || Date.now()).toISOString() }).eq('chat_id', chat.id).eq('person_id', me).lt('read_line_id', upTo));
    if (!r.error) { await noteOpened(db, chat.id, me, have, upTo); have = upTo; }
  }
  var l = await ask(db.from(CHAT_LINES).select(await lineCols(db)).eq('chat_id', chat.id).eq('kind', 'text').neq('person_id', me).gt('id', have).order('id', { ascending: false }).limit(5));
  var gone = l.error ? null : await undoneOf(db, l.data, found.removed);
  var kept = gone ? keptLines(l.data, gone) : []; // nobody's phone rings for an agreement that was undone, or a message that was deleted
  var wait = kept.length ? urgentOf(await readUrgent(db, [chat.id]), me) : []; var hot = kept.filter(function (x) { return !!urgentLine(wait, x.id); })[0]; // v55.83-AMG: the urgent one first
  var line = hot || kept[0];
  if (!line || !line.person_id) { return nothing; }
  var rang = await ringCapped(db, line.person_id, chat, [Object.assign({}, mine, { seen_at: null, read_line_id: have })], line, env, nowMs, hot ? { urgent: true } : {});
  return { ok: true, rang: rang };
}

// Close a conversation I am in. It is only marked closed (with a "closed" line that says who and when): every line stays, and
// writing in it opens it again. Answers { ok, why, already }.
export async function closeChat(db, me, chatId, nowMs, boss) {
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: tablesMissing(found.error) ? 'not_ready' : 'read' }; }
  var chat = found.chat;
  if (!chat) { return { ok: false, why: notThere(found) }; }
  if (chat.closed_at) { return { ok: true, already: true }; }
  if (!boss) { var held = await urgentHolds(db, me, chat.id); if (held !== false) { return { ok: false, why: held ? 'urgent_open' : 'read' }; } } // v55.83-AMG
  // v55.83-AKO: a problem ends with "It is solved", not with closing the conversation. The super admin, or the manager who wrote it, closing it means it is solved.
  var evs = await problemsOf(db, [chat.id]); if (!evs) { return { ok: false, why: 'read' }; }
  var prob = problemNow(evs);
  if (prob && !prob.solved) {
    if (!boss && prob.by !== String(me).toLowerCase()) { return { ok: false, why: 'problem_open' }; }
    var sv = await ask(db.from(ALERT_RECORD).insert(problemRow(PROBLEM_SOLVED, chat.id, me, null, newestOf(evs), { boss: true })));
    if (sv.error && !twice(sv.error)) { return { ok: false, why: 'write' }; }
  } else if (prob && prob.solved.how === 'waiting' && (boss || prob.by === String(me).toLowerCase())) {
    await ask(db.from(ALERT_RECORD).insert(problemRow(PROBLEM_CONFIRMED, chat.id, me, null, newestOf(evs)))); // v55.83-AKP: closing it is a yes too
  }
  var nowIso = new Date(Number(nowMs) || Date.now()).toISOString();
  var u = await ask(db.from(CHAT_TABLE).update({ closed_at: nowIso, closed_by: me }).eq('id', chat.id).is('closed_at', null).select('id'));
  if (u.error) { return { ok: false, why: 'write' }; }
  if (!(u.data || []).length) { return { ok: true, already: true }; }
  await ask(db.from(CHAT_LINES).insert({ chat_id: chat.id, person_id: me, kind: 'closed', body: '' }));
  await endAllUrgent(db, me, chat.id); // v55.83-AMG
  return { ok: true, already: false };
}

// ---- v55.83-AKO — a conversation about a problem (chat-problem.js) ----
// what = 'on' (who is responsible for it: one person or a list, always everybody who is from now on), 'off' (it is no problem after all), 'not_solved': the super admin (boss), or the
// manager of the person responsible, who then handles only what that manager wrote (never one the super admin wrote). 'solved': anybody
// in the conversation. Solved and not solved also write a line, so the others hear about it. Answers { ok, why, already, problem, line }.
// v55.83-AKP: a message written from a check is solved when the Hub sees it (f.look reads the Warehouse now); then why = 'problem_still' with
// still = what is still wrong, or 'problem_later'. 'confirm': the one who wrote it says yes to "It is solved".
// v55.83-AME, 'on': only who is added or taken off is looked up; who stays, stays with the own start. f.was = the people the screen showed as
// responsible (then somebody's change of a moment ago is never undone without a word: 'problem_changed'); f.one = a screen from before this build, which
// knows one person only: it cannot take several off; f.add = add these, take nobody off.
export async function markProblem(db, me, boss, chatId, what, person, env, nowMs, f) {
  var kind = { on: PROBLEM_ON, off: PROBLEM_OFF, solved: PROBLEM_SOLVED, not_solved: PROBLEM_NOT_SOLVED, confirm: PROBLEM_CONFIRMED }[what];
  if (!kind) { return { ok: false, why: 'bad' }; }
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: tablesMissing(found.error) ? 'not_ready' : 'read' }; }
  var chat = found.chat;
  if (!chat) { return { ok: false, why: notThere(found) }; }
  var who = what === 'on' ? peopleList(person) : null; var mine = String(me).toLowerCase();
  if (what === 'on' && !who.length) { return { ok: false, why: 'problem_who' }; }
  var got = await Promise.all([problemsOf(db, [chat.id]), what === 'on' ? issueOf(db, chat.id) : null]);
  var evs = got[0]; var check = got[1]; if (!evs || check === undefined) { return { ok: false, why: 'read' }; }
  var now = problemNow(evs); var last = newestOf(evs);
  var own = !!now && now.by === mine;
  if (!boss && what !== 'solved' && !own && !(what === 'on' && (!now || now.solved))) { return { ok: false, why: 'problem_boss' }; }
  var had = now && !now.solved ? responsibleIds(now) : [];
  if (what === 'on') {
    var stay = had.filter(function (id) { return (f && f.add) || who.indexOf(id) !== -1; }); var added = who.filter(function (id) { return had.indexOf(id) === -1; }); var gone = had.filter(function (id) { return stay.indexOf(id) === -1; });
    // never yourself, and never the one who wrote about it beside the others: that person says whether it is solved
    if (added.some(function (id) { return !isMember(chat, id) || id === mine || (stay.length > 0 && id === now.by); })) { return { ok: false, why: 'problem_who' }; }
    if (added.length || gone.length) {
      var u = await ask(db.from('users').select('id, name, role, active, reports_to').in('id', [mine].concat(added, gone)).limit(200));
      if (u.error || !Array.isArray(u.data)) { return { ok: false, why: 'read' }; }
      var row = function (id) { return u.data.filter(function (x) { return x && String(x.id).toLowerCase() === id; })[0]; };
      if (added.some(function (id) { return !row(id) || !isActiveUser(row(id)); })) { return { ok: false, why: 'problem_who' }; }
      if (!boss && added.concat(gone).some(function (id) { return !managesPerson(row(mine), row(id)); })) { return { ok: false, why: 'problem_boss' }; }
    }
    who = stay.concat(added);
  }
  if (what !== 'on' && what !== 'off' && !now) { return { ok: false, why: 'problem_none' }; }
  if (what === 'confirm' && !now.solved) { return { ok: false, why: 'problem_none' }; }
  var newer = !!check && !!now && !!now.check && check.line > now.check.line; // another issue was written about since
  var already = what === 'on' ? had.length > 0 && samePeople(had, who) && !newer : what === 'off' ? !now : what === 'solved' ? !!now.solved : what === 'confirm' ? now.solved.how !== 'waiting' : !now.solved;
  if (what === 'on' && !already && f && (Array.isArray(f.was) ? !samePeople(f.was, had) : f.one && had.length > 1)) { return { ok: false, why: 'problem_changed' }; }
  var more = what === 'on' && check ? { check: check } : what === 'solved' && boss ? { boss: true } : {}; var saw = null;
  if (what === 'solved' && !already && !boss && !own && now.check) {
    saw = await checkOnPress(db, now, f && f.look, Number(nowMs) || Date.now());
    if (saw.state === 'open' || saw.state === 'later') { return { ok: false, why: saw.state === 'open' ? 'problem_still' : 'problem_later', still: saw.words }; }
    if (saw.state === 'done') { more = { hub: true }; }
  }
  if (!already) {
    var w = await ask(db.from(ALERT_RECORD).insert(problemRow(kind, chat.id, me, who, last, more)));
    if (w.error && !twice(w.error)) { return { ok: false, why: 'write' }; }
    evs = await problemsOf(db, [chat.id]);
    if (evs) { now = problemNow(evs); }
  }
  var line = null;
  if ((what === 'solved' || what === 'not_solved') && !already) {
    var said = await sayInChat(db, me, chat.id, what === 'solved' ? SOLVED_WORDS + (saw && saw.state === 'done' ? '\nChecked by the Hub: ' + saw.words.join(' ') : '') : NOT_SOLVED_WORDS, env, nowMs, Object.assign({}, f, { key: problemOnce('line|' + kind, chat.id, null, last).substring(0, 40) }));
    line = said.ok ? said.line : null;
  }
  return { ok: true, already: already, problem: now, line: line };
}

// v55.83-AMG — "Make urgent" on a message I wrote before and that somebody did not answer yet (what = 'on'), and "Take urgent off" ('off'). Only the one
// who wrote it, in an open conversation; an agreement has a box of its own. It is urgent for the people this person may ask (urgentPeople) who did not
// answer it, and their phones ring. Answers { ok, why, already, urgent } (urgent = what the conversation says now, as in openChat).
export async function markUrgent(db, me, chatId, lineId, what, env, nowMs) {
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: tablesMissing(found.error) ? 'not_ready' : 'read' }; }
  var chat = found.chat; var n = lineNo(lineId); var mine = String(me).toLowerCase();
  if (!chat) { return { ok: false, why: notThere(found) }; }
  if (!n || (what !== 'on' && what !== 'off')) { return { ok: false, why: 'bad' }; }
  var all = await readUrgent(db, [chat.id], URGENT_KINDS); if (!all) { return { ok: false, why: 'read' }; }
  var is = urgentLine(all, n); var had = all.filter(function (u) { return u.line === n; })[0];
  var say = async function (already) { return { ok: true, already: already, urgent: (await recordOf(db, me, chat.id)).urgent || undefined }; };
  if (what === 'off') {
    if (!is) { return say(true); }
    if (is.by !== mine) { return { ok: false, why: 'urgent_line' }; }
    return (await endUrgent(db, me, chat.id, is)) ? say(false) : { ok: false, why: 'write' };
  }
  if (is) { return is.by === mine ? say(true) : { ok: false, why: 'urgent_line' }; }
  if (chat.closed_at) { return { ok: false, why: 'urgent_closed' }; }
  var l = await ask(db.from(CHAT_LINES).select(await lineCols(db)).eq('chat_id', chat.id).eq('id', n).limit(1));
  var gone = l.error ? null : await undoneOf(db, l.data, found.removed); if (!gone) { return { ok: false, why: 'read' }; }
  var line = keptLines(l.data, gone)[0];
  if (!line || line.kind !== 'text' || line.agreement_id || String(line.person_id).toLowerCase() !== mine) { return { ok: false, why: 'urgent_line' }; }
  var may = await urgentPeople(db, me, chat.people); if (!may) { return { ok: false, why: 'read' }; }
  if (!may.length) { return { ok: false, why: 'urgent_who' }; }
  var said = await ask(db.from(CHAT_LINES).select('id, person_id, kind, body').eq('chat_id', chat.id).in('person_id', may).in('kind', ['text', 'agreed', 'not_agreed']).gt('id', n).order('id', { ascending: false }).limit(300));
  if (said.error) { return { ok: false, why: 'read' }; }
  var must = stillToAnswer(n, may, said.data); if (!must.length) { return { ok: false, why: 'urgent_answered' }; }
  var members = await membersOf(db, chat); if (!members) { return { ok: false, why: 'read' }; }
  if (!(await keepUrgent(db, me, chat.id, n, must, had ? had.last : 0))) { return { ok: false, why: 'write' }; }
  // it rings again, also for who has read it already
  await ringCapped(db, me, chat, members.filter(function (m) { return m && must.indexOf(String(m.person_id).toLowerCase()) !== -1; }).map(function (m) { return Object.assign({}, m, { rang_line_id: 0, read_line_id: 0 }); }), line, env, nowMs, { urgent: true });
  return say(false);
}

// v55.83-AKF — give a conversation I am in a subject, or change it. Anyone in it may. The conversation keeps a small line that says who
// and when ("Dana set the subject: ..."); nobody's phone rings for it and nothing counts as new. Two open conversations of the same
// people never have the same subject: then nothing is changed and the answer names the other one. Answers { ok, why, subject, other }.
export async function nameChat(db, me, chatId, subject) {
  var off = await offWhy(db); if (off) { return { ok: false, why: off }; }
  var words = cleanSubject(subject);
  if (!words) { return { ok: false, why: 'no_subject' }; }
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: 'read' }; }
  var chat = found.chat;
  if (!chat) { return { ok: false, why: notThere(found) }; }
  if (String(chat.subject || '') === words) { return { ok: true, subject: words, already: true }; }
  var u = await ask(db.from(CHAT_TABLE).update({ subject: words }).eq('id', chat.id).select('id, people_key'));
  if (u.error) {
    if (!twice(u.error)) { return { ok: false, why: 'write' }; }
    var k = await ask(db.from(CHAT_TABLE).select('people_key').eq('id', chat.id).limit(1));
    var twin = !k.error && (k.data || [])[0] ? await openTwin(db, (k.data || [])[0].people_key, chat.about_message, words) : null;
    return { ok: false, why: 'same_subject', other: twin && twin.chat ? twin.chat.id : null };
  }
  if (!(u.data || []).length) { return { ok: false, why: 'write' }; }
  await ask(db.from(CHAT_LINES).insert({ chat_id: chat.id, person_id: me, kind: 'subject', body: words }));
  return { ok: true, subject: words };
}

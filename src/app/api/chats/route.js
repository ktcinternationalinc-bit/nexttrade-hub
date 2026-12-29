// /api/chats — v55.83-AIH, conversations (Max 21 Dec 2026: "If I send them a message, they can respond to it, and it returns to
// them ... message back and forth until the conversation closes."). The one door to the conversation tables.
// Every call needs the sign-in token; the person is the verified signed-in person, never an id from the screen. A person reads and
// writes only the conversations they are in.
//   POST { action: 'list', fates }                  -> { ok, ready, list, boxes, waiting, now } my conversations: open ones, then the newest closed ones; boxes = the messages I have neither opened nor acknowledged (v55.83-AJF); fates = also what happened with my own newest messages
//   v55.83-ALW: list also takes waits (the mark of the list the screen has, '' = none) and then answers waits: { mark, rows }, my messages that are not opened or not answered yet, when that
//   changed; ack also takes lines, the messages of one line of that list
//   POST { action: 'ack', id, line }                -> { ok, already }                          Acknowledge on the box of one message (it stays new in Messages)
//   POST { action: 'open', id, before }             -> { ok, chat, members, lines, more, about } one conversation: its newest lines (or the ones before a line)
//   POST { action: 'look', id, read, here, after }  -> { ok, chat, members, lines, more }       the lines after the one the screen has; read = I read up to this line, here = it is on my screen
//   POST { action: 'leave', id, read }              -> { ok }                                   it is no longer on my screen (my phone rings again for it, also for a line I left unread)
//   POST { action: 'say', id, text, seen }          -> { ok, line, reopened, rang }             write one line (a closed conversation opens again); seen = the newest line on my screen
//   POST { action: 'start', people, text }          -> { ok, id, line, existed, rang }          start a conversation with these people (or use their open one)
//   POST { action: 'reply', message, text }         -> { ok, id, line, existed, rang }          reply to a team message: a conversation with its sender
//   POST { action: 'close', id }                    -> { ok, already }                          close it (it stays readable; writing in it opens it again)
// v55.83-AKF (Max 25 Dec 2026: search, subject lines) — once sql/v55-83-AKF-message-search-subject-agreements.sql was run (list then says more: true):
//   POST { action: 'find', text, person, from, to, skip } -> { ok, words, near, chats, agreements, messages, total, more } only what this person may already read
//   POST { action: 'around', id, line | before | after }  -> { ok, chat, lines, older, newer }  the conversation around a message that was found (nothing counts as read)
//   POST { action: 'team', id }                           -> { ok, message }                    one team message that was found, in full
//   POST { action: 'subject', id, subject }               -> { ok, subject }                    give a conversation I am in a subject, or change it
//   POST { action: 'agreements', before }                 -> { ok, list, more }                 the agreements I am named in, the newest first
//   POST { action: 'agreement', id }                      -> { ok, agreement }                  one of them in full
//   POST { action: 'agree_make', chat, line, subject, words, people, belongs, replaces, moves, edits, files, links, invoices, key } -> { ok, id, number, chat, stays, same }  write one down and ask the others (same = it was asked before, so it was not sent again)
//   POST { action: 'agree_answer', id, answer, note }     -> { ok, state, already }             my own answer: 'agreed' or 'not_agreed', once
//   POST { action: 'agree_change', id, note }             -> { ok, already, chat, agreement }   ask whoever wrote it for a change (v55.83-AKS)
//   POST { action: 'agree_back', id, reason }             -> { ok, already, line }              a super admin deletes any agreement, with a reason: it is removed for everybody
//   POST { action: 'agree_seen', id }                     -> { ok }                             I read how one that I wrote ended: its box does not come again
// list then also says asks: the agreements that wait for my answer (null = could not be read this time).
// start also takes subject.
//   POST { action: 'file', name, size }                   -> { ok, bucket, path, token }        v55.83-AKK: a place to upload one file to
// say / start also take files: [{ path, name }], the ones that were uploaded there by this person. A line that is read then has files.
//   POST { action: 'problem', id, what, people, was }     -> { ok, already, problem, line }     v55.83-AKO: this conversation is about a problem ('on', people = everybody who is responsible from now on (AME; person = one, as before), was = the ones the screen showed), it is not ('off'), 'solved', 'not_solved', 'confirm' (AKP)
// start also takes problem: who is responsible, one person or a list (a super admin, or their manager). In a conversation that already had an open problem they are added to it. open / look then say problem, list says it per row, and boss.
//   POST { action: 'ticket_make', id, line, title, text, who, more, due, level, only, files, key } -> { ok, ticket, number, already, alone }  a ticket made of one message (sql/message-tickets.sql); more = who else does it (v55.83-ALY); alone = made, but the others could not be added; already = somebody made one of it before
//   POST { action: 'ticket_from', ticket }                -> { ok, from }                      on a ticket: the message it was made of (null = none); the way to the conversation only for the people in it
//   POST { action: 'event_make', id, line, what, title, text, date, time, clock, people, place, key } -> { ok, event, already }  a reminder or a meeting in the calendar, made of one message (sql/message-calendar.sql)
//   POST { action: 'event_from', event }                  -> { ok, from, about }                   on a calendar entry: the message it was made of; null also when this person is not in that conversation
// open / look then also say events and can_event, in the same way, and tickets (how the tickets of this conversation stand) and can_ticket (this person gets the button).
// say also takes quote (v55.83-AMD): the number of the message of this conversation that it answers. A line that is read then has quote: { id, from, kind,
// text, photos, files, name, agreement }, read from that message now; { id, gone: true } when it was removed. The phone alert never has any of it.
// v55.83-AMF (Max 29 Dec 2026: "i should as super admin have ability to delete a message or thread"): only for a super admin, looked up for every call.
//   POST { action: 'remove_ask', chat, line | whole: true } -> { ok, agreements, problem, done }  what the question has to name (whole: the conversation itself)
//   POST { action: 'remove', chat, line | whole, reason } -> { ok, already, problem }           delete it: gone for everybody, everywhere
//   POST { action: 'removed' }                            -> { ok, list, more }                 what was deleted, the newest first
//   POST { action: 'bring_back', chat, line | whole }     -> { ok, already, closed }            as it was before
// A deleted message is then a line { kind: 'removed' } without a word; look also says removed: the numbers of all of them. A deleted conversation: why = 'chat_gone'.
//   POST { action: 'urgent', id, line, what }             -> { ok, already, urgent }            v55.83-AMG: a message I wrote must be answered ('on'), or not any more ('off'). A super admin asks everybody, a manager that manager's own people
//   POST { action: 'urgent_seen', id, line }              -> { ok }                             its box stood on my screen
// say / start also take urgent: true (then nothing is sent when nobody in it may be asked; urgent_failed = sent, but not marked), and say takes box: the numbers of the urgent messages it
// was typed under (it answers those; answered = the ones that were waiting). list with urgent: true says urgent: the ones that wait for my answer, with all their words (null = could not be read this time); open / look: which messages are urgent and for whom.
// say / start / reply also take key: the key of that one send. The same send arriving twice is saved once.
// Nothing in the tables is ever changed or erased. The phone alert for a new line says who wrote and the subject, never what was written.
// Tables: sql/v55-83-AIH-conversations.sql (browsers have no access; only this route, with the server key). Until that SQL is run
// every answer says ready: false and the Hub shows no Messages button.
// SWC-safe: var + string concatenation only.
import { requireSignedIn, guardFail } from '../../../lib/route-guards';
import { myChats, ackLine, openChat, lookChat, leaveChat, sayInChat, startChat, replyToMessage, closeChat, nameChat, hasMore, markProblem, markUrgent } from '../../../lib/chats-server';
import { urgentSeen } from '../../../lib/chat-urgent-server'; // v55.83-AMG
import { findMessages, linesAround, teamMessage } from '../../../lib/chat-find-server';
import { startFile, takeFiles } from '../../../lib/chat-files-server';
import { FILE_WORDS } from '../../../lib/chat-files';
import { isChatId } from '../../../lib/chats';
import { myAgreements, agreementsForMe, agreementSeen, oneAgreement, makeAgreement, answerAgreement, takeAgreementBack, askAgreementChange } from '../../../lib/agreements-server';
import { EXTRA_WORDS } from '../../../lib/agreement-extras'; // v55.83-AKS
import { waitingNow, ackFromList } from '../../../lib/message-morning-server'; // v55.83-ALW: what waits for me, in Messages and on Home
import { ticketFromMessage, messageOfTicket } from '../../../lib/chat-tickets-server';
import { eventFromMessage, messageOfEvent, messagesAboutEvent } from '../../../lib/chat-events-server';
import { askRemove, removeIt, bringBack, removedList } from '../../../lib/chat-delete-server'; // v55.83-AMF
import { REMOVE_WHY } from '../../../lib/chat-removed';
import { ownerCheck } from '../../../lib/alert-rules-server';

export var dynamic = 'force-dynamic';
export var runtime = 'nodejs';
export var maxDuration = 60; // v55.83-AKP: "It is solved" looks at the order in the Warehouse first, about 15 seconds

var NO_STORE = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };
function answer(obj, status) { return Response.json(obj, { status: status || 200, headers: NO_STORE }); }

// why something was refused, in plain words, and the status that goes with it
var WHY = {
  not_ready: ['Conversations are not switched on in the Hub yet.', 503],
  not_yours: ['That conversation is not one of yours.', 404],
  read: ['This could not be read right now. Try again.', 503],
  write: ['This could not be saved right now. Nothing was sent: try again.', 503],
  unlisted: ['This could not be finished right now. Press Send again: your message is never sent twice.', 503],
  empty: ['Type a message first.', 400],
  quote_gone: ['The message you are replying to is not in this conversation. Nothing was sent. Press the X beside it, then press Send again.', 409],
  nobody: ['Pick at least one person.', 400],
  too_many: ['A conversation can have at most 30 other people.', 400],
  inactive: ['One of these people cannot be reached in the Hub (not an active person).', 400],
  other_open: ['You already have an open conversation with the same people. Your line belongs there.', 409],
  nobody_left: ['Nobody else in this conversation can sign in to the Hub any more, so nobody would read it. Nothing was sent.', 409],
  not_saved: ['This could not be saved right now. Press Acknowledge again.', 503],
  bad: ['That request is not complete.', 400],
  urgent_answer: ['This message is urgent: it needs a written answer. Open it and write back.', 409], // v55.83-AMG
  urgent_who: ['Only the owner, or the manager of that person, can mark a message urgent. Nothing was sent or changed.', 403],
  urgent_line: ['Only a message that you wrote yourself can be marked urgent. An agreement has its own box.', 409],
  urgent_closed: ['This conversation is closed. Write in it again to open it, then mark that message urgent.', 409],
  urgent_open: ['An urgent message in it still waits for an answer. It can be closed when it is answered, or by the one who wrote it.', 409],
  urgent_answered: ['Everybody answered this message already.', 409],
  more_off: ['This part of Messages is not switched on in the Hub yet.', 503],
  no_subject: ['Type the subject first.', 400],
  agree_not_yours: ['That agreement is not one of yours.', 404],
  agree_words: ['Type the exact words you agree on.', 400],
  agree_long: ['The words are too long: at most 4,000 letters. Nothing was saved.', 400],
  agree_note: ['The reason is too long: at most 1,000 letters. Nothing was saved.', 400],
  agree_nobody: ['Pick at least one person who must agree.', 400],
  agree_people: ['Somebody you picked is not in this conversation.', 400],
  agree_all: ['Everybody of the older agreement has to be asked again.', 400],
  agree_other: ['This conversation is closed, and the same people have another open one. A new version stays beside the older agreement: close the other conversation first, then press the button again. Your words are kept here.', 409],
  agree_waits: ['The older agreement still waits for answers. It has to be answered or undone first.', 409],
  agree_replaced: ['That agreement was already replaced by a newer one. Write the new version from the newest one.', 409],
  agree_newer: ['A newer version of this agreement already exists. Open that one: answer it, undo it, or write the new version from there.', 409],
  agree_line: ['The agreement could not be finished right now. Press the button again: it is never saved twice.', 503],
  agree_title: ['Give the agreement a title first.', 400],
  agree_undone: ['This agreement was removed.', 404],
  agree_gone: ['This agreement was removed, so it needs no answer any more. Nothing was saved.', 409],
  agree_refused: ['Somebody else did not agree, so this agreement is over. Nothing was saved.', 409],
  agree_already: ['You already gave the other answer. An answer cannot be changed.', 409],
  agree_done: ['Everybody agreed already, so it is locked. Only a super admin can delete it. After that you can write a new one.', 409],
  agree_reason: ['Write the reason why it is deleted. Nothing was changed.', 400],
  agree_move: ['Somebody agreed to it already, so it stays in this conversation. A super admin can delete it. Nothing was sent.', 409],
  agree_boss: ['Only a super admin can delete an agreement. Nothing was changed.', 403],
  agree_edit: ['Somebody agreed to it already, so its words are locked. They can be changed once somebody asks for a change.', 409],
  agree_change_words: ['Write what should be changed.', 400],
  agree_change_long: ['That is too long: at most 1,000 letters. Nothing was sent.', 400],
  agree_change_had: ['You already asked for a change of this agreement. Write the rest in the conversation.', 409],
  agree_change_line: ['Your request could not be sent right now. Press the button again: it is never sent twice.', 503],
  agree_link: [EXTRA_WORDS.agree_link, 400], agree_links: [EXTRA_WORDS.agree_links, 400], agree_invoice: [EXTRA_WORDS.agree_invoice, 404], agree_invoices: [EXTRA_WORDS.agree_invoices, 400],
  problem_boss: ['Only the owner, or the manager of that person, can do that.', 403],
  problem_who: ['Pick who is responsible: somebody else in this conversation who is active in the Hub, and not the one who wrote about the problem.', 400],
  problem_changed: ['Somebody changed who is responsible a moment ago, so nothing was saved. Look at it again, then change it.', 409], // v55.83-AME
  problem_still: ['The Hub checked now, and it is not solved yet.', 409], // v55.83-AKP, with what is still wrong
  problem_later: ['The Hub could not check it now, so nothing was changed. Press the button again in a few minutes. / السيستم ماقدرش يراجع دلوقتي. اضغط تاني بعد كام دقيقة.', 409],
  problem_none: ['This conversation is not about a problem any more.', 409],
  problem_open: ['This is about a problem that is not solved yet. Press "It is solved" first, then close it.', 409],
  ticket_title: ['Type the title of the ticket first.', 400],
  ticket_long: ['The words are too long: at most 4,000 letters. Nothing was saved.', 400],
  ticket_who: ['Choose who does it: somebody of the company who is active in the Hub.', 400],
  ticket_day: ['That due day is not a day. Choose it again.', 400],
  ticket_off: ['Tickets is switched off for you, so no ticket was made.', 403],
  ticket_line: ['A ticket cannot be made of that message.', 409],
  ticket_write: ['The ticket could not be saved right now. Press Create ticket again: it is never made twice.', 503],
  ticket_not_ready: ['Tickets from messages are not switched on in the Hub yet.', 503],
  event_title: ['Type a title first.', 400],
  event_when: ['Choose the day, the time and the clock.', 400],
  event_past: ['That time has passed already. Choose a later one.', 400],
  event_people: ['Choose who it is for: people of the company who are active in the Hub.', 400],
  event_long: ['The words are too long. Nothing was saved.', 400],
  event_off: ['The Calendar is switched off for you, so nothing was saved.', 403],
  event_line: ['This cannot be made of that message.', 409],
  event_write: ['It could not be saved right now. Press the button again: it is never made twice.', 503],
  event_not_ready: ['Reminders and meetings from messages are not switched on in the Hub yet.', 503],
  same_subject: ['The same people already have an open conversation with this subject.', 409],
  gone: ['That message is no longer active, so it cannot be answered.', 404],
  file_name: [FILE_WORDS.file_name, 400], file_kind: [FILE_WORDS.file_kind, 400], file_empty: [FILE_WORDS.file_empty, 400], file_big: [FILE_WORDS.file_big, 413],
  file_many: [FILE_WORDS.file_many, 400], file_gone: [FILE_WORDS.file_gone, 409], file_failed: ['The file could not be uploaded right now. Try again.', 503],
  own: ['This is your own message.', 400],
  not_yours_message: ['That message was not sent to you.', 404],
  no_sender: ['The sender of that message cannot be reached in the Hub.', 400],
  chat_gone: REMOVE_WHY.chat_gone, line_gone: REMOVE_WHY.line_gone, // v55.83-AMF
};
function refused(r, map) {
  var key = (map && map[r.why]) || r.why;
  var w = WHY[key] || WHY.read;
  var out = { ok: false, error: w[0], why: key };
  if (key === 'not_ready') { out.ready = false; }
  if (key === 'problem_still') { out.error = w[0] + ' ' + (r.still || []).join(' ') + ' Finish it, then press the button again. / السيستم راجع دلوقتي ولسه ماتحلتش. كمّلها واضغط تاني.'; }
  if (r.what) { out.error = r.what + ': ' + w[0]; } // v55.83-AKS: which link, which invoice
  if (r.other) { out.other = r.other; }
  if (r.id) { out.id = r.id; }
  return answer(out, w[1]);
}

// v55.83-AKP — the Warehouse orders are read now, by the same part of the Hub that reads them by itself. Answers true when it was done.
async function lookAtOrders() {
  var m = await import('../accounting/order-monitor/route');
  var r = await m.GET(new Request('https://hub.ktcus.com/api/accounting/order-monitor?job=look', { headers: { authorization: 'Bearer ' + process.env.CRON_SECRET } }));
  var j = await r.json(); return r.ok && j.ok === true;
}

export async function POST(req) {
  var who = await requireSignedIn(req);
  if (who.error) { return guardFail(who); }
  if (!who.userId) { return answer({ ok: false, error: 'This sign-in has no Hub person, so it has no conversations.' }, 403); }
  var body = {};
  try { body = await req.json(); } catch (eJ) { body = {}; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) { body = {}; } // "null", a number or a list is not a request
  var action = String(body.action || 'list');
  var db = who.db;
  var me = who.userId;
  var boss = who.role === 'super_admin'; // v55.83-AKO: says that a conversation is about a problem, of anybody; a manager only of the manager's own people (markProblem looks it up)

  if (action === 'list') {
    var asked = body.asks === true ? agreementsForMe(db, me) : []; // v55.83-AKF: a page from before it does not know them
    var both = await Promise.all([myChats(db, me, body.fates === true, Date.now(), asked, body.urgent === true), asked]);
    var l = both[0];
    if (!l.ok) { return refused({ why: 'read' }); }
    var waits = null; // v55.83-ALW: only when the screen asks, and only when something changed since
    if (typeof body.waits === 'string') { try { waits = await waitingNow(db, me, Date.now(), l, both[1], body.waits); } catch (eW) { waits = null; } }
    return answer({ ok: true, ready: l.ready, more: l.ready && (await hasMore(db)), list: l.list, urgent: l.urgent, boxes: l.boxes === undefined ? [] : l.boxes, waiting: l.waiting || 0, asks: both[1], waits: waits || undefined, boss: boss, now: Date.now() });
  }
  if (action === 'ack' && Array.isArray(body.lines)) { // v55.83-ALW: Acknowledge on a line of what waits: every message it stands for
    var al = await ackFromList(db, me, body.id, body.lines);
    return al.ok ? answer({ ok: true }) : refused({ why: al.why === 'not_mine' ? 'not_yours' : al.why === 'urgent_answer' ? al.why : 'not_saved' });
  }
  if (action === 'ack') {
    var ak = await ackLine(db, me, body.id, body.line);
    if (!ak.ok) { return refused(ak); }
    return answer({ ok: true, already: ak.already === true });
  }
  if (action === 'open') {
    var o = await openChat(db, me, body.id, body.before);
    if (!o.ok) { return refused(o); }
    return answer({ ok: true, chat: o.chat, members: o.members, lines: o.lines, more: o.more, about: o.about, marks: o.marks, problem: o.problem, urgent: o.urgent, tickets: o.tickets, can_ticket: o.can_ticket, events: o.events, can_event: o.can_event, now: Date.now() });
  }
  if (action === 'look') {
    var k = await lookChat(db, me, body.id, body.read, body.here === true, Date.now(), body.after);
    if (!k.ok) { return refused(k); }
    return answer({ ok: true, chat: k.chat, members: k.members, lines: k.lines, more: k.more === true, marks: k.marks, problem: k.problem, urgent: k.urgent, tickets: k.tickets, can_ticket: k.can_ticket, events: k.events, can_event: k.can_event, removed: k.removed, now: Date.now() });
  }
  if (action === 'leave') {
    var lv = await leaveChat(db, me, body.id, body.read, process.env, Date.now());
    if (!lv.ok) { return refused(lv); }
    return answer({ ok: true });
  }
  if (action === 'file') {
    var fl = await startFile(db, me, body);
    return fl.ok ? answer(fl) : refused(fl);
  }
  var files = [];
  if (action === 'say' || action === 'start') {
    var tf = await takeFiles(db, me, body.files);
    if (!tf.ok) { return refused(tf); }
    files = tf.files;
  }
  if (action === 'say') {
    var s = await sayInChat(db, me, body.id, body.text, process.env, Date.now(), { key: body.key, seen: body.seen, files: files, quote: body.quote, urgent: body.urgent === true, box: body.box });
    if (!s.ok) { return refused(s); }
    return answer({ ok: true, line: s.line, reopened: s.reopened, rang: s.rang, answered: s.answered, answer_failed: s.answer_failed || undefined, urgent: s.urgent, urgent_failed: s.urgent_failed || undefined });
  }
  if (action === 'start') {
    var st = await startChat(db, me, body.people, body.text, null, process.env, Date.now(), { key: body.key, subject: body.subject, files: files, urgent: body.urgent === true });
    if (!st.ok) { return refused(st); }
    var pr = body.problem ? await markProblem(db, me, boss, st.id, 'on', body.problem, process.env, Date.now(), { add: true }) : null; // the message is sent either way
    return answer({ ok: true, id: st.id, line: st.line, existed: st.existed, rang: st.rang, problem_failed: !!pr && !pr.ok, urgent_failed: st.urgent_failed || undefined });
  }
  if (action === 'reply') {
    var rp = await replyToMessage(db, me, body.message, body.text, process.env, Date.now(), body.key);
    if (!rp.ok) { return refused(rp, { not_yours: 'not_yours_message' }); }
    return answer({ ok: true, id: rp.id, line: rp.line, existed: rp.existed, rang: rp.rang });
  }
  if (action === 'close') {
    var c = await closeChat(db, me, body.id, Date.now(), boss);
    if (!c.ok) { return refused(c); }
    return answer({ ok: true, already: c.already === true });
  }
  if (action === 'problem') {
    var pb = await markProblem(db, me, boss, body.id, body.what, Array.isArray(body.people) ? body.people : body.person, process.env, Date.now(), { seen: body.seen, look: lookAtOrders, was: body.was, one: !Array.isArray(body.people) });
    if (!pb.ok) { return refused(pb); }
    return answer({ ok: true, already: pb.already, problem: pb.problem || null, line: pb.line });
  }
  if (action === 'urgent') {
    var ug = await markUrgent(db, me, body.id, body.line, body.what, process.env, Date.now());
    return ug.ok ? answer({ ok: true, already: ug.already === true, urgent: ug.urgent }) : refused(ug);
  }
  if (action === 'urgent_seen') {
    var us = isChatId(body.id) ? await urgentSeen(db, me, String(body.id).toLowerCase(), body.line) : { ok: false, why: 'not_yours' };
    return us.ok ? answer({ ok: true }) : refused(us);
  }
  if (action === 'find') {
    var f = await findMessages(db, me, body);
    if (!f.ok) { return refused(f); }
    return answer(f);
  }
  if (action === 'around') {
    var ar = await linesAround(db, me, body.id, body);
    if (!ar.ok) { return refused(ar); }
    return answer(ar);
  }
  if (action === 'team') {
    var tm = await teamMessage(db, me, body.id);
    if (!tm.ok) { return refused(tm, { not_yours: 'not_yours_message' }); }
    return answer(tm);
  }
  if (action === 'agreements') {
    var al = await myAgreements(db, me, body.before);
    return al.ok ? answer(al) : refused(al);
  }
  if (action === 'agreement') {
    var ao = await oneAgreement(db, me, body.id);
    return ao.ok ? answer(ao) : refused(ao, { not_yours: 'agree_not_yours' });
  }
  if (action === 'agree_make') {
    var am = await makeAgreement(db, me, body, process.env, Date.now());
    return am.ok ? answer(am) : refused(am, { no_subject: 'agree_title' });
  }
  if (action === 'agree_answer') {
    var aa = await answerAgreement(db, me, body.id, body.answer, body.note, process.env);
    return aa.ok ? answer(aa) : refused(aa, { not_yours: 'agree_not_yours' });
  }
  if (action === 'agree_change') {
    var ac = await askAgreementChange(db, me, body.id, body.note, process.env, Date.now());
    return ac.ok ? answer(ac) : refused(ac, { not_yours: 'agree_not_yours' });
  }
  if (action === 'agree_seen') {
    var as = await agreementSeen(db, me, body.id);
    return as.ok ? answer(as) : refused(as, { not_yours: 'agree_not_yours' });
  }
  if (action === 'agree_back') {
    if (!boss) { return refused({ ok: false, why: 'agree_boss' }); } // v55.83-AKX (Max: "Only the super admins can delete it")
    var ab = await takeAgreementBack(db, me, body.id, false, true, body.reason);
    return ab.ok ? answer(ab) : refused(ab, { not_yours: 'agree_not_yours' });
  }
  if (action === 'ticket_make') {
    var tkm = await ticketFromMessage(db, me, body, process.env, Date.now());
    return tkm.ok ? answer(tkm) : refused(tkm);
  }
  if (action === 'event_make') {
    var evm = await eventFromMessage(db, me, body, Date.now());
    return evm.ok ? answer(evm) : refused(evm);
  }
  if (action === 'event_from') {
    var evf = await Promise.all([messageOfEvent(db, me, body.event), messagesAboutEvent(db, me, body.event)]); // about (v55.83-ALY): the conversations about it that this person is in
    return evf[0].ok ? answer(Object.assign({}, evf[0], { about: evf[1] })) : refused(evf[0]);
  }
  if (action === 'ticket_from') {
    var tkf = await messageOfTicket(db, me, body.ticket);
    return tkf.ok ? answer(tkf) : refused(tkf);
  }
  if (action === 'subject') {
    var sj = await nameChat(db, me, body.id, body.subject);
    if (!sj.ok) { return refused(sj); }
    return answer({ ok: true, subject: sj.subject });
  }
  if (action === 'remove_ask' || action === 'remove' || action === 'bring_back' || action === 'removed') { // v55.83-AMF
    var may = { boss: boss, any: boss && (await ownerCheck(db, me)).ok === true }; // any = the owner: also what was deleted in a conversation the owner is not in
    var rm = action === 'remove_ask' ? await askRemove(db, me, body, may) : action === 'remove' ? await removeIt(db, me, body, may, Date.now()) : action === 'removed' ? await removedList(db, me, may) : await bringBack(db, me, body, may);
    var rw = REMOVE_WHY[rm.why] || REMOVE_WHY.read;
    return rm.ok ? answer(rm) : answer({ ok: false, error: rw[0], why: rm.why }, rw[1]);
  }
  return answer({ ok: false, error: 'Unknown action.' }, 400);
}

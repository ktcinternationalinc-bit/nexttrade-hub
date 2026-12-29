// v55.83-AMF — a super admin deletes a message or a whole conversation, and can bring it back. Max 29 Dec 2026: "i should as super admin have
// ability to delete a message or thread." The rules stand in chat-removed.js, the one read of what is deleted in chat-removed-server.js.
// Nothing is erased (his standing rule): deleting writes one line in the Hub's add-only record (hub_loop_events): who, when, which one. It needs no
// new table and no new column. Bringing it back writes one more line. The table of messages itself refuses any change and any deletion.
// may = { boss: a super admin, any: the owner (ownerCheck) }, looked up by the route for this very call, never taken from the screen. A super admin
// deletes in the conversations they are in; only the owner also in the others, from the page "Every message sent in the Hub".
// Every function answers { ok, why, ... } and never throws. Server only. SWC-safe: var + string concatenation only.
import { createHash } from 'crypto';
import { CHAT_TABLE, CHAT_LINES, isChatId, isMember, lineStart } from './chats';
import { ALERT_RECORD, hasMore, problemsOf } from './chats-server';
import { agreementsIn, takeAgreementBack } from './agreements-server';
import { PROBLEM_OFF, problemNow, newestOf } from './chat-problem';
import { problemRow } from './problem-check-server';
import { endAllUrgent } from './chat-urgent-server'; // v55.83-AMG
import { goneNow } from './chat-removed-server';
import { GONE_SUBJECT, MSG_REMOVED, MSG_BACK, CHAT_REMOVED, CHAT_BACK, REMOVE_REASON_MAX, chatGone, lineGone, mayRemove, holdsProblem } from './chat-removed';

export var REMOVED_SHOWN = 100;  // the list "Removed": the newest ones, at most this many
var AGREES_MAX = 60;             // agreements of one conversation that are deleted with it in one press; the rest with the next one
var ROW_WORDS = 160;

function lineNo(v) { var n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; }
function low(v) { return String(v || '').toLowerCase(); }
async function ask(q) { try { return (await q) || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }
function twice(error) { return !!error && String(error.code || '') === '23505'; }
function isoOf(nowMs) { return new Date(Number(nowMs) || Date.now()).toISOString(); }

// One line of the record. The same press twice, or two people at once, is written down once: the fingerprint has the number of the newest line about it.
function goneRow(kind, me, chat, line, last, more, reason) {
  var key = 'chat-gone|' + kind + '|' + (line ? 'line:' + line : 'chat:' + chat) + '|' + (Number(last) || 0);
  return { subject: GONE_SUBJECT, kind: kind, actor_id: me, person_id: null, token_hash: createHash('sha256').update(key).digest('hex'), note: reason || null, data: Object.assign({ chat: chat }, line ? { line: line } : {}, more || {}) };
}
async function write(db, row) { var w = await ask(db.from(ALERT_RECORD).insert(row)); return !w.error || twice(w.error); }

// The conversation, and the message (x.line), for somebody who may delete. The whole conversation only when x says so (x.whole === true): a request
// that lost the number of its message can never take the conversation with it. Answers { why } or { chat, line, gone }.
async function find(db, me, x, may) {
  if (!may || (may.boss !== true && may.any !== true)) { return { why: 'remove_boss' }; }
  if (!me || !isChatId(x && x.chat) || (x.whole === true) === (lineNo(x.line) > 0)) { return { why: 'bad' }; }
  var id = low(x.chat); var n = lineNo(x.line);
  var cols = 'id, people, people_key, about_message, started_by, started_at, closed_at' + ((await hasMore(db)) ? ', subject' : '');
  var got = await Promise.all([ask(db.from(CHAT_TABLE).select(cols).eq('id', id).limit(1)), goneNow(db),
    n ? ask(db.from(CHAT_LINES).select('id, chat_id, person_id, kind, at' + ((await hasMore(db)) ? ', agreement_id' : '')).eq('chat_id', id).eq('id', n).limit(1)) : { data: [] }]);
  if (got[0].error || !got[1] || got[2].error) { return { why: 'read' }; }
  var chat = (got[0].data || [])[0];
  if (!chat || (!isMember(chat, me) && may.any !== true)) { return { why: 'not_yours' }; }
  var line = (got[2].data || [])[0] || null;
  if (n && !line) { return { why: 'not_yours' }; }
  return { chat: chat, line: line, gone: got[1] };
}
// The problem that goes with this message, or null; undefined = not known now
async function problemOn(db, chat, line, gone) {
  var evs = await problemsOf(db, [chat.id]); if (!evs) { return undefined; }
  var p = problemNow(evs); if (!p) { return null; }
  var l = await ask(db.from(CHAT_LINES).select('id, at').eq('chat_id', chat.id).eq('kind', 'text').eq('person_id', p.by).order('id', { ascending: false }).limit(500));
  if (l.error) { return undefined; }
  return holdsProblem(p, line, (l.data || []).filter(function (x) { return !lineGone(gone, x.id); })) ? { problem: p, last: newestOf(evs) } : null;
}

// What the question has to say before anything is deleted: { ok, agreements: [their titles], problem: true when a problem goes with it, done: it is
// deleted already }. x = { chat, line } or { chat, whole: true }.
export async function askRemove(db, me, x, may) {
  var f = await find(db, me, x, may); if (f.why) { return { ok: false, why: f.why }; }
  if (f.line) {
    if (!mayRemove(f.line)) { return { ok: false, why: f.line.agreement_id ? 'remove_agreement' : 'remove_kind' }; }
    var on = await problemOn(db, f.chat, f.line, f.gone); if (on === undefined) { return { ok: false, why: 'read' }; }
    return { ok: true, agreements: [], problem: !!on, done: lineGone(f.gone, f.line.id) };
  }
  var two = await Promise.all([hasMore(db).then(function (yes) { return yes ? agreementsIn(db, f.chat.id) : []; }), problemsOf(db, [f.chat.id])]);
  if (!two[0] || !two[1]) { return { ok: false, why: 'read' }; }
  return { ok: true, agreements: two[0].map(function (a) { return a.subject; }), problem: !!problemNow(two[1]), done: chatGone(f.gone, f.chat.id) };
}

// Delete it. x = { chat, line } or { chat, whole: true }, and reason. A reason is needed only when an agreement goes with the conversation.
// Answers { ok, why, already, problem: true when a problem went with the message }.
export async function removeIt(db, me, x, may, nowMs) {
  var f = await find(db, me, x, may); if (f.why) { return { ok: false, why: f.why }; }
  var why = String((x && x.reason) || '').trim(); if (why.length > REMOVE_REASON_MAX) { return { ok: false, why: 'agree_note' }; }
  var id = low(f.chat.id);
  if (f.line) {
    var n = lineNo(f.line.id);
    if (!mayRemove(f.line)) { return { ok: false, why: f.line.agreement_id ? 'remove_agreement' : 'remove_kind' }; }
    var on = await problemOn(db, f.chat, f.line, f.gone); if (on === undefined) { return { ok: false, why: 'read' }; }
    var had = lineGone(f.gone, n);
    if (!had && !(await write(db, goneRow(MSG_REMOVED, me, id, n, f.gone.last['line:' + n], null, why)))) { return { ok: false, why: 'remove_write' }; }
    if (on && !(await write(db, problemRow(PROBLEM_OFF, id, me, null, on.last)))) { return { ok: false, why: 'remove_write' }; } // the same press again finishes it
    await endAllUrgent(db, me, id, n); // v55.83-AMG: nobody has to answer it any more, also not when it is brought back
    return { ok: true, already: had, problem: !!on };
  }
  var gone = chatGone(f.gone, id);
  if (!gone && (await hasMore(db))) { // its agreements first, by the rule that is there: only a super admin, with a reason, the newest version first
    for (var i = 0; i <= AGREES_MAX; i++) {
      var list = await agreementsIn(db, id); if (!list) { return { ok: false, why: 'read' }; }
      if (!list.length) { break; }
      if (!why) { return { ok: false, why: 'agree_reason' }; }
      var next = list.filter(function (a) { return a.state !== 'replaced'; })[0];
      if (!next || i === AGREES_MAX) { return { ok: false, why: 'remove_write' }; }
      var back = await takeAgreementBack(db, me, next.id, false, true, why); if (!back.ok) { return { ok: false, why: back.why }; }
    }
  }
  if (!gone && !(await write(db, goneRow(CHAT_REMOVED, me, id, 0, f.gone.last['chat:' + id], { was_open: !f.chat.closed_at }, why)))) { return { ok: false, why: 'remove_write' }; }
  // Closed as well, without a line that says so: then the same people can start another one with the same subject. Not saved now: openTwin does it later.
  await ask(db.from(CHAT_TABLE).update({ closed_at: isoOf(nowMs), closed_by: me }).eq('id', id).is('closed_at', null));
  await endAllUrgent(db, me, id); // v55.83-AMG
  return { ok: true, already: gone };
}

// Bring it back, as it was: everybody who was in it has it again, and what was not answered waits again from its own time. Agreements that were
// deleted with the conversation, and a problem that went with a message, do not come back. A conversation that was open is open again, unless the same
// people have another open one with the same subject by now: then it comes back closed (closed: true). Answers { ok, why, already, closed }.
export async function bringBack(db, me, x, may) {
  var f = await find(db, me, x, may); if (f.why) { return { ok: false, why: f.why }; }
  var id = low(f.chat.id);
  if (f.line) {
    var n = lineNo(f.line.id); if (!lineGone(f.gone, n)) { return { ok: true, already: true, closed: false }; }
    return (await write(db, goneRow(MSG_BACK, me, id, n, f.gone.last['line:' + n]))) ? { ok: true, already: false, closed: false } : { ok: false, why: 'remove_write' };
  }
  if (!chatGone(f.gone, id)) { return { ok: true, already: true, closed: false }; }
  var open = (f.gone.chats[id].data || {}).was_open === true;
  if (!(await write(db, goneRow(CHAT_BACK, me, id, 0, f.gone.last['chat:' + id])))) { return { ok: false, why: 'remove_write' }; }
  if (!open) { return { ok: true, already: false, closed: false }; }
  var r = await ask(db.from(CHAT_TABLE).update({ closed_at: null, closed_by: null }).eq('id', id));
  return { ok: true, already: false, closed: !!r.error };
}

// The list "Removed", the newest first: { ok, list, more }. A row = { chat, line (0 = the whole conversation), by (who deleted it), at, reason, subject,
// people, from and wrote (who wrote the message, when), text (its first words), n (how many messages are in the conversation) }.
export async function removedList(db, me, may) {
  if (!may || (may.boss !== true && may.any !== true)) { return { ok: false, why: 'remove_boss' }; }
  var gone = await goneNow(db); if (!gone) { return { ok: false, why: 'read' }; }
  var all = Object.keys(gone.chats).map(function (k) { return gone.chats[k]; }).concat(Object.keys(gone.lines).map(function (k) { return gone.lines[k]; })).sort(function (a, b) { return Number(b.id) - Number(a.id); });
  var chats = {}; var ids = all.map(function (r) { return low(r.data.chat); }).filter(function (v, i, a) { return a.indexOf(v) === i; });
  for (var i = 0; i < ids.length; i += 100) {
    var c = await ask(db.from(CHAT_TABLE).select('id, people' + ((await hasMore(db)) ? ', subject' : '')).in('id', ids.slice(i, i + 100)).limit(100)); if (c.error) { return { ok: false, why: 'read' }; }
    (c.data || []).forEach(function (x) { if (may.any === true || isMember(x, me)) { chats[low(x.id)] = x; } });
  }
  all = all.filter(function (r) { return chats[low(r.data.chat)]; });
  var rows = all.slice(0, REMOVED_SHOWN);
  var nums = rows.map(function (r) { return lineNo(r.data.line); }).filter(Boolean); var whole = rows.filter(function (r) { return !lineNo(r.data.line); });
  var got = await Promise.all([nums.length ? ask(db.from(CHAT_LINES).select('id, person_id, at, body').in('id', nums).limit(REMOVED_SHOWN)) : { data: [] }]
    .concat(whole.map(function (r) { return ask(db.from(CHAT_LINES).select('id, person_id, at, body').eq('chat_id', low(r.data.chat)).eq('kind', 'text').order('id', { ascending: false }).limit(1)); }))
    .concat(whole.map(function (r) { return ask(db.from(CHAT_LINES).select('id').eq('chat_id', low(r.data.chat)).eq('kind', 'text').limit(1000)); })));
  if (got.some(function (g) { return !!g.error; })) { return { ok: false, why: 'read' }; }
  var line = {}; (got[0].data || []).forEach(function (l) { line[lineNo(l.id)] = l; });
  return { ok: true, more: all.length > rows.length, list: rows.map(function (r) {
    var c = chats[low(r.data.chat)]; var n = lineNo(r.data.line); var w = whole.indexOf(r); var l = n ? line[n] : (got[1 + w].data || [])[0];
    return { chat: low(r.data.chat), line: n, by: low(r.actor_id), at: r.at, reason: String(r.note || ''), subject: String(c.subject || ''), people: (c.people || []).map(low),
      from: l ? low(l.person_id) : null, wrote: l ? l.at : null, text: l ? lineStart(l.body, ROW_WORDS).text : '', n: n ? 1 : (got[1 + whole.length + w].data || []).length };
  }) };
}

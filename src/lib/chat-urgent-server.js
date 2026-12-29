// v55.83-AMG — the record of urgent messages, server side (the rules: chat-urgent.js). Everything is kept in the Hub's add-only record
// (hub_loop_events), read by conversation, which is how that record is indexed. A person without an urgent message costs one small question.
// Marking one and ringing for it is in chats-server.js (markUrgent, sayInChat). SWC-safe: var + string concatenation only.
import { createHash } from 'crypto';
import { URGENT_ON, URGENT_OFF, URGENT_SEEN, URGENT_DONE, URGENT_KINDS, urgentIn, urgentOf, urgentLine, answerTo, mayUrgent } from './chat-urgent';
import { CHAT_LINES, CHAT_LINE_COLS, CHAT_LINE_COLS_MORE, isGroup } from './chats';
import { hasMore, undoneOf, keptLines, withQuotes } from './chats-server';
import { goneNow } from './chat-removed-server'; // v55.83-AMF: a deleted message holds nothing
import { lineGone } from './chat-removed';
import { withFiles } from './chat-files-server';
import { isActiveUser } from './active-users';

var RECORD = 'hub_loop_events';
var ROWS_MAX = 1000;
function low(v) { return String(v || '').toLowerCase(); }
async function ask(q) { try { return (await q) || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }
function twice(error) { return !!error && String(error.code || '') === '23505'; }

// one step per state, and one mark per person: the same press twice, or two tabs, is written down once
function once(kind, chatId, line, last) { return createHash('sha256').update('chat-urgent|' + kind + '|' + low(chatId) + '|' + line + '|' + last).digest('hex'); }
export function urgentRow(kind, chatId, me, line, last, more) {
  var data = Object.assign({ line: line }, more || {});
  return { subject: 'CHAT:' + low(chatId), kind: kind, actor_id: me, person_id: me, token_hash: once(kind, chatId, line, last), data: data };
}
async function keep(db, rows) { var w = await ask(db.from(RECORD).insert(rows)); return !w.error || twice(w.error); }

// What the record says about these conversations (urgentIn). null = not known now.
async function rowsOf(db, chatIds, kinds, person) {
  var q = db.from(RECORD).select('id, subject, kind, person_id, data, at').in('subject', chatIds.map(function (id) { return 'CHAT:' + low(id); })).in('kind', kinds);
  if (person) { q = q.eq('person_id', low(person)); }
  var r = await ask(q.order('id', { ascending: false }).limit(ROWS_MAX)); return r.error ? null : r.data || [];
}
export async function readUrgent(db, chatIds, kinds) {
  if (!chatIds.length) { return []; }
  var rows = await rowsOf(db, chatIds, kinds || [URGENT_ON, URGENT_OFF, URGENT_DONE]); return rows ? urgentIn(rows) : null;
}
// The same for the list of what waits for me, over all my open conversations: only the ones I must answer, with my own answers. The answers of the others are
// not read: many of them would push an old one of mine out of what is read. One question while nothing was ever urgent for me there, else two.
export async function readUrgentForMe(db, me, chatIds) {
  if (!chatIds.length) { return []; }
  var rows = await rowsOf(db, chatIds, [URGENT_ON, URGENT_OFF]); if (!rows) { return null; }
  var mine = urgentIn(rows).filter(function (u) { return u.on && u.people.indexOf(low(me)) !== -1; }).map(function (u) { return u.chat; }).filter(function (c, i, all) { return all.indexOf(c) === i; });
  if (!mine.length) { return []; }
  var done = await rowsOf(db, mine, [URGENT_DONE], me); return done ? urgentIn(rows.concat(done)) : null;
}
// Who of the others in these conversations this person may ask for an answer now: active, and by the rule of a problem. null = not known now.
export async function urgentPeople(db, me, people) {
  var u = await ask(db.from('users').select('id, name, role, active, reports_to').in('id', (people || []).map(low)).limit(200));
  if (u.error || !Array.isArray(u.data)) { return null; }
  var mine = u.data.filter(function (x) { return x && low(x.id) === low(me); })[0];
  return u.data.filter(function (x) { return x && isActiveUser(x) && mayUrgent(mine, x); }).map(function (x) { return low(x.id); });
}
// marked urgent for these people. last = its newest line in the record (0 = it was sent as urgent)
export function keepUrgent(db, me, chatId, line, people, last) { return keep(db, [urgentRow(URGENT_ON, chatId, me, line, Number(last) || 0, { people: people.map(low) })]); }
export function endUrgent(db, me, chatId, u) { return keep(db, [urgentRow(URGENT_OFF, chatId, me, u.line, u.last)]); }
// the conversation was closed or deleted: nothing in it is urgent any more, also when somebody opens it again. line = only this message, which was deleted
export async function endAllUrgent(db, me, chatId, line) {
  var all = await readUrgent(db, [chatId]);
  await Promise.all((all || []).filter(function (u) { return u.on && (!line || u.line === Number(line)); }).map(function (u) { return endUrgent(db, me, chatId, u); }));
}
// I wrote a line (answer) in this conversation. box = the urgent messages it was typed under: those are answered with it, and no other, so one that came in the same
// moment still waits. box not given = a screen that does not know them: every one up to the newest message it showed (seen). Answers the numbers it answered, or
// null: the line is saved, but it could not be noted as the answer (each step was tried twice). The same send again notes it then.
export async function urgentAnswered(db, me, chatId, answer, box, seen) {
  if (Array.isArray(box) ? !box.length : !(Number(seen) > 0)) { return []; }
  var all = (await readUrgent(db, [chatId])) || (await readUrgent(db, [chatId])); if (!all) { return null; }
  var mine = urgentOf(all, me).filter(function (u) { return u.line < Number(answer) && (Array.isArray(box) ? box.map(Number).indexOf(u.line) !== -1 : u.line <= Number(seen)); });
  var put = function (u) { return keep(db, [urgentRow(URGENT_DONE, chatId, me, u.line, low(me) + '|' + u.last, { answer: Number(answer) })]); };
  var did = await Promise.all(mine.map(async function (u) { return (await put(u)) || (await put(u)); }));
  return did.every(Boolean) ? mine.map(function (u) { return u.line; }) : null;
}
// Its box stood on my screen: the one who wrote it sees that. Only for a message that waits for me. Answers { ok }.
export async function urgentSeen(db, me, chatId, line) {
  var u = urgentLine(await readUrgent(db, [chatId], URGENT_KINDS), line);
  if (!u || u.people.indexOf(low(me)) === -1) { return { ok: false, why: 'not_yours' }; }
  return { ok: low(me) in u.seen || (await keep(db, [urgentRow(URGENT_SEEN, chatId, me, u.line, low(me))])), why: 'not_saved' };
}
// May this conversation not be closed by me now? While an urgent message of somebody else in it still waits for an answer, only the one who wrote it, or a super
// admin, closes it: closing is no way around the answer. A writer, or somebody who must answer, who does not work in the Hub any more holds nobody. null = not known now.
export async function urgentHolds(db, me, chatId) {
  var two = await Promise.all([readUrgent(db, [chatId]), goneNow(db)]); var rec = two[0]; if (!rec || !two[1]) { return null; }
  var wait = rec.filter(function (u) { return u.on && u.by !== low(me) && !lineGone(two[1], u.line); }).map(function (u) { return { by: u.by, people: u.people.filter(function (p) { return !(p in u.done); }) }; }).filter(function (w) { return w.people.length; });
  if (!wait.length) { return false; }
  var ids = []; wait.forEach(function (w) { [w.by].concat(w.people).forEach(function (p) { if (ids.indexOf(p) === -1) { ids.push(p); } }); });
  var u = await ask(db.from('users').select('id, name, active').in('id', ids).limit(200)); if (u.error) { return null; }
  var works = {}; (u.data || []).forEach(function (x) { if (x && isActiveUser(x)) { works[low(x.id)] = true; } });
  return wait.some(function (w) { return works[w.by] && w.people.some(function (p) { return works[p]; }); });
}
// does this message wait for my answer? For Acknowledge, which is none.
export async function urgentWaits(db, me, chatId, line) {
  return urgentOf(await readUrgent(db, [chatId]), me).some(function (u) { return u.line === Number(line); });
}

// The urgent messages that wait for me, in full, for the box: { list, over }. chats = my conversations, rec = readUrgent of the open ones. over = the lines
// that need nothing from me any more (I answered them). null = not known now: the screen keeps what it has.
export async function urgentForMe(db, me, chats, rec, problemOf) {
  if (!rec) { return null; }
  var open = {}; chats.forEach(function (c) { if (c && !c.closed_at) { open[low(c.id)] = c; } });
  var over = rec.filter(function (u) { return u.on && u.people.indexOf(low(me)) !== -1 && low(me) in u.done; }).map(function (u) { return u.line; });
  var mine = urgentOf(rec, me).filter(function (u) { return !!open[u.chat]; }).slice(0, 40);
  if (!mine.length) { return { list: [], over: over }; }
  var ids = mine.map(function (u) { return u.line; }); var uniq = function (v, i, all) { return all.indexOf(v) === i; };
  var inChats = mine.map(function (u) { return u.chat; }).filter(uniq);
  var got = await Promise.all([
    ask(db.from(CHAT_LINES).select(((await hasMore(db)) ? CHAT_LINE_COLS_MORE : CHAT_LINE_COLS) + ', send_key').in('id', ids).limit(ids.length)),
    // a yes or a no to an agreement since the oldest of them: an answer too
    ask(db.from(CHAT_LINES).select('id, chat_id, person_id, kind').in('chat_id', inChats).eq('person_id', me).in('kind', ['agreed', 'not_agreed']).gt('id', Math.min.apply(null, ids)).order('id', { ascending: false }).limit(300)),
    ask(db.from('users').select('id, name, active').in('id', mine.map(function (u) { return u.by; }).filter(uniq)).limit(100)),
  ]);
  if (got[0].error || got[1].error || got[2].error) { return null; }
  var gone = await undoneOf(db, got[0].data); if (!gone) { return null; }
  var line = {}; keptLines(got[0].data, gone).forEach(function (l) { if (l && l.kind === 'text') { line[Number(l.id)] = l; } });
  var works = {}; (got[2].data || []).forEach(function (x) { if (x && isActiveUser(x)) { works[low(x.id)] = true; } });
  var yesNo = function (u) { return answerTo(u.line, me, (got[1].data || []).filter(function (l) { return low(l.chat_id) === u.chat; }), true); };
  var answered = mine.filter(function (u) { return !!yesNo(u); });
  await Promise.all(answered.map(function (u) { return keep(db, [urgentRow(URGENT_DONE, u.chat, me, u.line, low(me) + '|' + u.last, { answer: Number(yesNo(u).id) })]); }));
  // nobody has to answer a person who does not work in the Hub any more (the Hub would not take the answer), or a message that was removed
  mine = mine.filter(function (u) { return answered.indexOf(u) === -1 && works[u.by] && line[u.line]; });
  var full = {};
  await Promise.all(mine.map(function (u) { return u.chat; }).filter(uniq).map(async function (k) {
    var some = mine.filter(function (u) { return u.chat === k; }).map(function (u) { return line[u.line]; });
    (await withFiles(db, k, await withQuotes(db, k, some))).forEach(function (l) { full[Number(l.id)] = l; });
  }));
  var probs = mine.length && problemOf ? await problemOf(mine.map(function (u) { return u.chat; }).filter(uniq)) : {};
  return { over: over.concat(answered.map(function (u) { return u.line; })), list: mine.map(function (u) {
    var l = full[u.line] || line[u.line]; var c = open[u.chat]; var p = (probs || {})[u.chat] || { is: '', who: [] };
    return { line: u.line, chat: u.chat, from: l.person_id, at: l.at || null, marked: u.at, body: String(l.body || ''), files: l.files || [], quote: l.quote || null, agreement: l.agreement_id || null,
      subject: String(c.subject || ''), people: (c.people || []).slice(), group: isGroup(c), problem: p.is, resp: p.who };
  }) };
}
// what a screen may know about the urgent messages of a conversation that is open on it: who has to answer, and for the one who wrote it who saw it
export function urgentShown(list, me) {
  return (list || []).filter(function (u) { return u.on; }).map(function (u) { var o = { line: u.line, on: true, by: u.by, at: u.at, people: u.people }; o.seen = u.by === low(me) ? u.seen : {}; o.done = u.by === low(me) ? u.done : low(me) in u.done ? { [low(me)]: u.done[low(me)] } : {}; return o; });
}

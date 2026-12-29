// v55.83-ALI — the morning reminder about messages. Max 27 Dec 2026: "any open message gets a reminder every morning, until it is
// acknowledged or responded to."
// One alert per person from 8 AM Eastern (until noon when the job was held up), every day but Sunday, for all messages that still wait for
// that person together. It opens the list below, with Open and Acknowledge beside every line. What counts as an answer is the rule of the
// Quality grade (answer-waiting.js): a reply, Acknowledge, a yes or no to an agreement, or the conversation is closed. Only opening it is no
// answer. An agreement waits until this person said yes or no, also when they wrote or acknowledged something meanwhile.
// Only the person who has not answered gets it, the owner about the owner's own messages too; nobody hears about somebody else's.
// Rung by the 10-minute job (alert-watch-server.js) with the same add-only marks as every other alert. The phone says how many and from
// whom, never a word or a subject that somebody typed.
// SWC-safe: var + string concatenation only.
import { answersWaiting } from './answer-waiting';
import { agreementsForMe } from './agreements-server';
import { ackLine, hasMore } from './chats-server';
import { CHAT_TABLE, CHAT_MEMBERS, isChatId } from './chats';
import { MARKS_TABLE, DAY_FROM_HOUR } from './alert-rules';
import { OUTSIDE } from './alert-rules-server';
import { MORNING_TO_HOUR, addDays, isSunday } from './ticket-reminders';
import { MESSAGES_LIST, openMark, openPush, openTitle } from './open-lists';
import { isActiveUser } from './active-users';
import { dayStart } from './work-quality';
import { createHash } from 'crypto';
import { etDateStr, etHour } from './et-time';

var DAY = 86400000;
export var LOOK_DAYS = [365, 60]; // how far back; the shorter look only when there is too much to read in the long one
export var FRESH_HOUR = 7;        // a message of the last hour before 8 AM is not reminded about: it is on the list the next morning
export var ROUND_MS = 55 * 60000; // everybody is reminded in one round; an hour after its first alert nothing more is looked up that day
export var ACK_AT_ONCE = 40;
async function ask(q) { try { var r = await q; return r && !r.error && Array.isArray(r.data) ? r.data : null; } catch (e) { return null; } }
function low(v) { return String(v || '').toLowerCase(); }
function oldestFirst(a, b) { return a.at - b.at || a.id.localeCompare(b.id); }

// What waits for these people, from the conversations that are open: { person: [row] }, the oldest first, or null when it is not known.
// A person who has a null instead of rows: what waits for that person is not known now.
// row = { kind: 'chat' | 'agreement', chat, id, subject, group, from: [people], at, last, lines: [message numbers] }
// before = only messages sent before that moment (0 = all).
export async function waitingFor(db, people, nowMs, before) {
  var out = {}; people.forEach(function (p) { out[low(p)] = []; });
  if (!people.length) { return out; }
  var named = await hasMore(db); if (named === null) { return null; }
  var open = null; var got = null;
  for (var i = 0; i < LOOK_DAYS.length && !got; i++) {
    var since = nowMs - LOOK_DAYS[i] * DAY;
    var q = db.from(CHAT_TABLE).select('id, people' + (named ? ', subject' : '')).is('closed_at', null).gte('last_line_at', new Date(since).toISOString());
    if (people.length === 1) { q = q.contains('people', [low(people[0])]); }
    open = await ask(q.order('last_line_at', { ascending: false }).limit(500));
    if (!open) { return null; }
    if (!open.length) { return out; }
    got = await answersWaiting(db, open.map(function (c) { return c.id; }), since);
  }
  if (!got) { return null; }
  var chatOf = {}; open.forEach(function (c) { chatOf[low(c.id)] = c; });
  await Promise.all(Object.keys(out).map(async function (p) {
    var mine = got.filter(function (c) { return c.people.some(function (x) { return low(x) === p; }); });
    if (!mine.length) { return; }
    var asks = null; try { asks = await agreementsForMe(db, p); } catch (e) { asks = null; }
    if (!asks) { out[p] = null; return; }
    asks = asks.filter(function (a) { return a && !a.ended && chatOf[low(a.chat)]; });
    var isAsk = {}; asks.forEach(function (a) { isAsk[low(a.id)] = true; });
    mine.forEach(function (c) {
      var who = Object.keys(c.waits).filter(function (x) { return low(x) === p; })[0];
      var lines = (who ? c.waits[who] : []).filter(function (m) { return !(c.deals[m.id] && isAsk[low(c.deals[m.id])]) && (!before || m.at < before); }); // an agreement that waits for this person has its own line
      if (!lines.length) { return; }
      var chat = chatOf[low(c.chat)] || {}; var from = [];
      lines.forEach(function (m) { if (from.indexOf(low(m.from)) === -1) { from.push(low(m.from)); } });
      out[p].push({ kind: 'chat', chat: low(c.chat), id: low(c.chat), subject: String(chat.subject || ''), group: c.people.length > 2, from: from, at: lines[0].at, last: lines[lines.length - 1].at, lines: lines.map(function (m) { return m.id; }) });
    });
    asks.forEach(function (a) {
      var at = Date.parse(a.at); if (!isFinite(at) || (before && at >= before)) { return; }
      out[p].push({ kind: 'agreement', chat: low(a.chat), id: low(a.id), subject: String(a.subject || ''), group: a.people.length > 2, from: [low(a.by)], at: at, last: at, lines: [] });
    });
    out[p].sort(oldestFirst);
  }));
  return out;
}
export function howMany(rows) { return rows.reduce(function (n, r) { return n + (r.kind === 'agreement' ? 1 : r.lines.length); }, 0); }

// THE MORNING. Answers how many people were reminded. ring(mark, to, push) = ringOnce of the job: it writes the mark first, then rings.
export async function messagesMorning(db, rules, now, ring, tooLate) {
  var hour = etHour(new Date(now)); var today = etDateStr(new Date(now));
  if (!(rules.messages_wait && rules.messages_wait.on) || hour < DAY_FROM_HOUR || hour >= MORNING_TO_HOUR || isSunday(today)) { return 0; }
  var start = openMark(MESSAGES_LIST, today) + ':';
  var got = await Promise.all([ask(db.from('users').select('id, name, role, active').limit(500)), ask(db.from(MARKS_TABLE).select('mark, at').like('mark', start + '%').limit(500))]);
  if (!got[0] || !got[1] || got[1].some(function (m) { return now - Date.parse(m.at) > ROUND_MS; })) { return 0; }
  var did = {}; got[1].forEach(function (m) { did[m.mark] = true; });
  var name = {}; got[0].forEach(function (u) { name[low(u.id)] = u.name; });
  var todo = got[0].filter(function (u) { return u && u.id && isActiveUser(u) && OUTSIDE.indexOf(u.role) === -1 && !did[start + low(u.id)]; }).map(function (u) { return low(u.id); });
  var waits = await waitingFor(db, todo, now, dayStart(today) + FRESH_HOUR * 3600000);
  if (!waits) { return 0; } // not known: looked at again in 10 minutes
  var n = 0;
  for (var i = 0; i < todo.length && !tooLate(); i++) {
    var rows = waits[todo[i]]; if (!rows || !rows.length) { continue; }
    var from = []; rows.forEach(function (r) { r.from.forEach(function (p) { if (from.indexOf(p) === -1) { from.push(p); } }); });
    var push = openPush('messages_wait', MESSAGES_LIST, howMany(rows), { from: from.map(function (p) { return name[p] || ''; }) });
    if (await ring({ mark: start + todo[i], what: 'messages_wait', subject: 'DAILY:' + MESSAGES_LIST }, [todo[i]], push)) { n++; }
  }
  return n;
}

// ── the box on the screen
var clock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
// "Since yesterday, 4:12 PM", "Since Friday, 10:31 AM", "Since Dec 12, 9:05 AM" (New York time, as everywhere in the Hub)
export function sinceWords(at, nowMs) {
  var day = etDateStr(new Date(at)); var today = etDateStr(new Date(nowMs)); var noon = new Date(day + 'T12:00:00Z');
  var as = function (o) { return new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: 'UTC' }, o)).format(noon); };
  var word = day >= today ? 'today' : day === addDays(today, -1) ? 'yesterday' : day > addDays(today, -7) ? as({ weekday: 'long' }) : as({ month: 'short', day: 'numeric' });
  return 'Since ' + word + ', ' + clock.format(new Date(at)).replace(/[\u202f\u00a0]/g, ' ');
}
// v55.83-ALW — the list that stands in Messages and on Home for everybody (waitingNow below): the rows above, and with them every message this
// person has not opened yet, also one that needs no answer (a reply, a thank you). unseen, chats = what myChats just read. One line for a
// conversation, one for an agreement that waits for a yes or a no.
function withUnseen(rows, unseen, chats) {
  var asks = {}; rows.forEach(function (r) { if (r.kind === 'agreement') { asks[r.id] = true; } });
  var by = {}; rows.forEach(function (r) { if (r.kind === 'chat') { by[r.chat] = r; } });
  Object.keys(unseen).forEach(function (k) {
    var c = chats.filter(function (x) { return low(x.id) === low(k); })[0];
    var lines = unseen[k].filter(function (l) { return isFinite(Date.parse(l.at)); });
    lines.forEach(function (l) { if (asks[low(l.agreement)]) { rows.forEach(function (r) { if (r.id === low(l.agreement)) { r.fresh = true; } }); } });
    lines = lines.filter(function (l) { return !asks[low(l.agreement)]; }); // the agreement has its own line
    if (!c || !lines.length) { return; }
    var r = by[low(k)];
    if (!r) { r = by[low(k)] = { kind: 'chat', chat: low(k), id: low(k), subject: String(c.subject || ''), group: c.people.length > 2, from: [], at: Infinity, last: 0, lines: [] }; rows.push(r); }
    r.fresh = true;
    lines.forEach(function (l) {
      var at = Date.parse(l.at); if (r.lines.indexOf(l.id) === -1) { r.lines.push(l.id); }
      if (r.from.indexOf(low(l.from)) === -1) { r.from.push(low(l.from)); }
      r.at = Math.min(r.at, at); r.last = Math.max(r.last, at);
    });
    r.lines.sort(function (a, b) { return a - b; });
  });
  return rows.sort(oldestFirst);
}
// What the screen has is still right when this did not change: nothing is looked up then. l = what myChats answered, asks = agreementsForMe
function waitsMark(l, asks) {
  return createHash('sha1').update(JSON.stringify([(l.urgent || []).map(function (u) { return u.line; }), l.list.map(function (r) { return [r.id, r.open, r.subject, r.last_line_at, r.fresh, r.read_line_id, r.news && r.news.n, r.news && r.news.top]; }), asks.map(function (a) { return [a.id, a.ended]; }), l.gone || 0])).digest('hex').substring(0, 20);
}
// { mark, rows } for the signed-in person, or null: nothing changed since `had` (the mark the screen has), or it is not known now.
export async function waitingNow(db, me, nowMs, l, asks, had) {
  if (!me || !l || !l.ready || !l.unseen || !asks) { return null; }
  var mark = waitsMark(l, asks); if (mark === had) { return null; }
  var got = await messagesListFor(db, me, nowMs, l);
  return got.ok ? { mark: mark, rows: got.rows.map(function (r) { return { id: r.id, kind: r.kind, chat: r.chat, no: r.no, what: r.what, opened: r.opened, ack: r.ack, urgent: r.urgent === true || undefined }; }) } : null;
}
// What waits for the signed-in person: { ok, list, today, title, under, rows } or { ok: false, why }.
// here (v55.83-ALW) = { unseen, list } of myChats: then with what is not opened yet (withUnseen)
export async function messagesListFor(db, me, nowMs, here) {
  if (!me) { return { ok: false, why: 'not_yours' }; }
  var got = await Promise.all([waitingFor(db, [me], nowMs, 0), ask(db.from('users').select('id, name').limit(500))]);
  var rows = got[0] && got[0][low(me)];
  if (!rows || !got[1]) { return { ok: false, why: 'read' }; }
  if (here) { rows = withUnseen(rows, here.unseen, here.list); }
  var hot = {}; ((here && here.urgent) || []).forEach(function (u) { hot[low(u.chat)] = true; }); // v55.83-AMG: it has to be answered, so no Acknowledge beside it
  var chats = rows.map(function (r) { return r.chat; }).filter(function (c, i, all) { return all.indexOf(c) === i; });
  var read = chats.length ? await ask(db.from(CHAT_MEMBERS).select('chat_id, read_at').eq('person_id', low(me)).in('chat_id', chats).limit(500)) : []; // not known: then it is not said
  var readAt = {}; (read || []).forEach(function (m) { readAt[low(m.chat_id)] = Date.parse(m.read_at); });
  var name = {}; got[1].forEach(function (u) { name[low(u.id)] = String(u.name || '').trim(); });
  var n = howMany(rows);
  return { ok: true, list: MESSAGES_LIST, today: etDateStr(new Date(nowMs)), title: openTitle(MESSAGES_LIST, n), under: n > rows.length ? 'In ' + rows.length + (rows.length === 1 ? ' conversation' : ' conversations') : '', rows: rows.map(function (r) {
    var opened = !r.fresh && readAt[r.chat] >= r.last;
    var who = r.from.map(function (p) { return name[p] || 'Somebody'; }).join(', ');
    return { id: r.id, kind: r.kind, open: r.id, chat: r.chat, no: (r.kind === 'agreement' ? 'Agreement · ' : '') + (r.subject || 'Message from ' + who), what: who + (r.group ? ' (group)' : '') + ' · ' + sinceWords(r.at, nowMs) + (r.lines.length > 1 ? ' · ' + r.lines.length + ' messages' : ''),
      opened: opened, note: opened ? 'You opened it, but did not answer' : '', urgent: (r.kind === 'chat' && hot[r.chat]) || undefined, ack: r.kind === 'chat' && hot[r.chat] ? [] : r.lines.slice(-ACK_AT_ONCE), amount: '', group: '', mark: '', at: r.at };
  }) };
}
// Acknowledge on a line of the list: every message that line stands for, exactly as the Acknowledge of Messages does it (ackLine checks each
// one: somebody else's message, in a conversation this person is in). Answers { ok, why }.
export async function ackFromList(db, me, chat, lines) {
  var ids = (Array.isArray(lines) ? lines : []).map(Number).filter(function (n, i, all) { return Number.isSafeInteger(n) && n > 0 && all.indexOf(n) === i; });
  if (!me || !isChatId(chat) || !ids.length || ids.length > ACK_AT_ONCE) { return { ok: false, why: 'bad' }; }
  var wrong = '';
  for (var i = 0; i < ids.length && !wrong; i += 10) {
    var did = await Promise.all(ids.slice(i, i + 10).map(function (id) { return ackLine(db, me, chat, id); }));
    did.forEach(function (d) { if (!d.ok && !wrong) { wrong = d.why; } }); // deleted meanwhile (v55.83-AMF): ackLine says ok, nothing is left to acknowledge
  }
  return wrong ? { ok: false, why: wrong === 'not_yours' ? 'not_mine' : wrong === 'urgent_answer' ? wrong : 'not_saved' } : { ok: true };
}

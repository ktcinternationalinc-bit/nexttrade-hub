// A reminder or a meeting in the calendar, made from a message (Max, 27 Dec 2026), server side. The one place that reads and writes which
// calendar entry came from which message (hub_chat_events, sql/message-calendar.sql). How the entry stands is always read from the calendar
// itself, so a meeting that is moved or called off there is moved or called off on the message too, whatever screen did it.
// Rules kept here: it is made only by somebody who is in that conversation and may use the Calendar; a personal reminder shows only to the
// people who are on it; the way from the calendar to the conversation is given only to the people in that conversation.
// Until the script was run: no button, nothing on the message, and nothing else changes. Every function answers { ok, why, ... } and never throws.
// Server only. SWC-safe: var + string concatenation only.
import { CHAT_LINES, CHAT_TABLE, isMember, cleanKey, isChatId, shownSubject } from './chats';
import { EVENT_KINDS, EVENT_TITLE_MAX, EVENT_TEXT_MAX, EVENT_PLACE_MAX, EVENT_PEOPLE_MAX, eventMissing, placeOrLink, shownEvent } from './chat-events';
import { cleanTitle } from './chat-tickets';
import { whenWords } from './meeting-clock';
import { computeReminderTimes } from './recurrence';
import { loadUserPermissions } from './server-permissions';
import { canUseModule } from './assistant-guard';
import { isActiveUser } from './active-users';
import { goneNow, goneWhy } from './chat-removed-server'; // v55.83-AMF
import { chatGone, lineGone } from './chat-removed';

export var CHAT_EVENTS = 'hub_chat_events';
var LINK_COLS = 'id, chat_id, line_id, event_id, what, made_by';
var ENTRY_COLS = 'id, title, event_date, event_time, time_zone, all_day, event_type, status, event_status, cancelled_at, completed, assigned_to, attendees, declined_by';
var OUTSIDE = ['accountant', 'client', 'customer', 'vendor'];
var AGAIN_MS = 60000;      // a database where the script was not run is asked again after a minute
var WAIT_MS = 4000;        // the e-mails go out while the person waits, at most this long: the entry itself is saved already

function low(v) { return String(v || '').toLowerCase(); }
async function ask(q) { try { return (await q) || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }
function notThere(e) { var c = String((e && e.code) || ''); return c === '42P01' || c === 'PGRST205' || c === 'PGRST202' || c === '42883'; }
var off = { at: 0 }; var may = {};
export function forgetEvents() { off = { at: 0 }; may = {}; } // for the tests
function isOffHere() { return off.at > 0 && Date.now() - off.at < AGAIN_MS; }
async function mayUse(db, me) {
  var k = low(me); var m = may[k];
  if (m && Date.now() - m.at < AGAIN_MS) { return m.can; }
  var ctx = await loadUserPermissions(db, me);
  if (!ctx || ctx.readError) { return undefined; } // not known now, never remembered
  if (Object.keys(may).length > 200) { may = {}; }
  may[k] = { at: Date.now(), can: canUseModule(ctx, 'Calendar') };
  return may[k].can;
}

// The calendar entries made of the messages of one conversation. The caller already knows that this person is in it. Answers { can, list }:
// can = this person gets the buttons; list = null when it could not be read now (the screen then keeps what it has).
export async function eventsOfChat(db, me, chatId) {
  if (isOffHere()) { return { can: false, list: [] }; }
  var got = await Promise.all([ask(db.from(CHAT_EVENTS).select(LINK_COLS).eq('chat_id', low(chatId)).order('id', { ascending: true }).limit(300)), mayUse(db, me)]);
  if (got[0].error) { if (notThere(got[0].error)) { off = { at: Date.now() }; return { can: false, list: [] }; } return { can: undefined, list: null }; }
  off = { at: 0 };
  var newest = {}; (got[0].data || []).forEach(function (l) { newest[l.line_id + '|' + l.what + (l.what === 'reminder' ? '|' + low(l.made_by) : '')] = l; });
  var links = Object.keys(newest).map(function (k) { return newest[k]; });
  if (!links.length) { return { can: got[1], list: [] }; }
  var r = await ask(db.from('calendar_events').select(ENTRY_COLS).in('id', links.map(function (l) { return l.event_id; })).limit(300));
  if (r.error) { return { can: got[1], list: null }; }
  var by = {}; (r.data || []).forEach(function (x) { by[low(x.id)] = x; });
  return { can: got[1], list: links.map(function (l) { return shownEvent(l, by[low(l.event_id)]); }).filter(function (e) {
    return e.what === 'meeting' || e.made_by === low(me) || (e.people || []).indexOf(low(me)) !== -1; // a reminder: only for who is on it
  }) };
}

function safe(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
// The same that the Calendar does for a new entry: the notes, an alert and an e-mail to everybody else on it (Max 28 Dec 2026: "even an invite to
// a meeting should have message or an alert"; before v55.83-ALQ only the e-mail), and for a meeting the three reminder e-mails.
// (A reminder needs none: it rings at its own time, see meeting-soon-server.js.)
async function after(db, me, id, row, nowMs) {
  var when = whenWords(row); var others = row.attendees.filter(function (p) { return p !== low(me); });
  var jobs = [ask(db.from('audit_log').insert({ table_name: 'calendar_events', record_id: id, action: 'create', new_values: { title: row.title, event_type: row.event_type, from_message: row.line }, changed_by: me })),
    ask(db.from('daily_log').insert({ user_id: me, entry_text: 'Created ' + row.event_type + ' from a message: ' + row.title + ' on ' + when, log_category: 'calendar', auto_generated: true, log_date: new Date(nowMs).toISOString().substring(0, 10) }))];
  if (row.event_type === 'meeting') {
    var times = computeReminderTimes(row.event_date, row.event_time, row.time_zone).filter(function (t) { return Date.parse(t.scheduled_for) > nowMs; });
    var mails = []; row.attendees.forEach(function (p) { times.forEach(function (t) {
      mails.push({ target_user_id: p, target_kind: 'event', target_id: id, scheduled_for: t.scheduled_for, remind_type: t.remind_type, created_by: me, subject_snapshot: 'Upcoming: ' + row.title, body_snapshot: '<p>Reminder: <strong>' + safe(row.title) + '</strong> on <strong>' + when + '</strong></p>' });
    }); });
    if (mails.length) { jobs.push(ask(db.from('scheduled_reminders').insert(mails))); }
  }
  // read only now: that file opens the e-mail connection as soon as it is read, and nothing else in Messages needs it
  if (others.length) { jobs.push(import('./calendar-change-server').then(function (n) { return n.tellInvited(db, me, Object.assign({ id: id, assigned_to: row.attendees[0], created_by: low(me) }, row), process.env, nowMs); })); }
  var t = null; var cap = new Promise(function (r) { t = setTimeout(r, WAIT_MS); });
  await Promise.race([Promise.all(jobs.map(function (j) { return Promise.resolve(j).catch(function () { return null; }); })), cap]);
  clearTimeout(t);
}

// Make it. b = { id (the conversation), line, what, title, text, date, time, clock, people, place, key }. Answers { ok, why, event, already }
// (already = this message has one already: that one is given back and no second one is made).
export async function eventFromMessage(db, me, b, nowMs) {
  var key = cleanKey(b.key); var line = Number(b.line); var what = String(b.what || ''); var title = cleanTitle(b.title); var text = String(b.text == null ? '' : b.text).trim();
  var people = (Array.isArray(b.people) ? b.people : []).map(low).filter(function (p, i, a) { return a.indexOf(p) === i; });
  var where = placeOrLink(b.place);
  if (!isChatId(b.id) || !Number.isSafeInteger(line) || line < 1 || !key || EVENT_KINDS.indexOf(what) === -1 || !people.every(isChatId) || people.length > EVENT_PEOPLE_MAX) { return { ok: false, why: 'bad' }; }
  if (text.length > EVENT_TEXT_MAX || title.length > EVENT_TITLE_MAX || (where.place + where.link).length > EVENT_PLACE_MAX) { return { ok: false, why: 'event_long' }; }
  var miss = eventMissing({ title: title, date: b.date, time: b.time, clock: b.clock, people: people }, nowMs);
  if (miss) { return { ok: false, why: { 'Type a title.': 'event_title', 'That time has passed already.': 'event_past', 'Choose who it is for.': 'event_people' }[miss] || 'event_when' }; }
  people.sort(function (x, y) { return (y === low(me) ? 1 : 0) - (x === low(me) ? 1 : 0); }); // the person who makes it stands first, when they are on it
  var got = await Promise.all([loadUserPermissions(db, me), ask(db.from('users').select('id, role, active').in('id', people).limit(EVENT_PEOPLE_MAX))]);
  if (!got[0] || got[0].readError || got[1].error) { return { ok: false, why: 'read' }; }
  if (!canUseModule(got[0], 'Calendar')) { return { ok: false, why: 'event_off' }; }
  var fine = (got[1].data || []).filter(function (u) { return isActiveUser(u) && OUTSIDE.indexOf(low(u.role)) === -1; });
  if (fine.length !== people.length) { return { ok: false, why: 'event_people' }; }
  var no = await goneWhy(db, me, b.id, line); if (no) { return { ok: false, why: no }; } // v55.83-AMF: of a deleted message nothing is made
  var r = await ask(db.rpc('hub_event_from_message', { p_me: me, p_chat: low(b.id), p_line: line, p_what: what, p_title: title, p_text: text, p_date: b.date, p_time: b.time, p_zone: b.clock, p_people: people, p_place: where.place, p_link: where.link, p_key: key }));
  if (r.error) {
    var m = String(r.error.message || '');
    return { ok: false, why: notThere(r.error) ? 'event_not_ready' : /event_not_yours/.test(m) ? 'not_yours' : /event_line/.test(m) ? 'event_line' : 'event_write' };
  }
  var made = Array.isArray(r.data) ? r.data[0] : r.data;
  if (!made || !made.event_id) { return { ok: false, why: 'event_write' }; }
  if (made.made === true) { await after(db, me, made.event_id, { title: title, event_date: b.date, event_time: b.time, time_zone: b.clock, event_type: what, attendees: people, line: line }, nowMs); }
  var all = await eventsOfChat(db, me, b.id);
  var e = (all.list || []).filter(function (x) { return x.id === low(made.event_id); })[0] || null;
  return { ok: true, event: e, already: made.made !== true && !!e && e.made_by !== low(me) };
}

// On a calendar entry: the message it was made of. Answers { ok, from }: from = null when it was not made of one, or this person is not in
// that conversation (the Calendar is read by many: it never says that there is a conversation they are not in).
export async function messageOfEvent(db, me, eventId) {
  if (!isChatId(eventId)) { return { ok: false, why: 'bad' }; }
  if (isOffHere()) { return { ok: true, from: null }; }
  var l = await ask(db.from(CHAT_EVENTS).select(LINK_COLS).eq('event_id', low(eventId)).limit(1));
  if (l.error) { if (notThere(l.error)) { off = { at: Date.now() }; return { ok: true, from: null }; } return { ok: false, why: 'read' }; }
  var link = (l.data || [])[0];
  if (!link) { return { ok: true, from: null }; }
  var two = await Promise.all([ask(db.from(CHAT_TABLE).select('id, people').eq('id', link.chat_id).limit(1)), ask(db.from(CHAT_LINES).select('id, person_id, at').eq('id', link.line_id).limit(1))]);
  if (two[0].error || two[1].error) { return { ok: false, why: 'read' }; }
  var chat = (two[0].data || [])[0]; var line = (two[1].data || [])[0];
  if (!chat || !line || !isMember(chat, me)) { return { ok: true, from: null }; }
  var gone = await goneNow(db); if (!gone) { return { ok: false, why: 'read' }; }
  if (chatGone(gone, link.chat_id) || lineGone(gone, link.line_id)) { return { ok: true, from: { by: low(line.person_id), at: line.at, removed: true } }; } // v55.83-AMF: the entry stays, the way to the message is gone
  return { ok: true, from: { chat: low(link.chat_id), line: Number(link.line_id), by: low(line.person_id), at: line.at } };
}

// v55.83-ALY — on a calendar entry: the conversations in which somebody wrote about it (its door stands in the message, meeting-message.js), newest
// first, at most five, and only those this person is in: of the others nothing is said. Answers a list, also when it could not be read ([]).
export async function messagesAboutEvent(db, me, eventId) {
  if (!me || !isChatId(eventId)) { return []; }
  var r = await ask(db.from(CHAT_LINES).select('id, chat_id, person_id, at').ilike('body', '%/?meet=' + low(eventId) + '%').order('id', { ascending: false }).limit(100));
  if (r.error || !(r.data || []).length) { return []; }
  var gone = await goneNow(db); if (!gone) { return []; }
  r.data = r.data.filter(function (l) { return !lineGone(gone, l.id) && !chatGone(gone, l.chat_id); }); if (!r.data.length) { return []; }
  var newest = {}; var ids = []; r.data.forEach(function (l) { var c = low(l.chat_id); if (!newest[c]) { newest[c] = l; ids.push(c); } });
  var c = await ask(db.from(CHAT_TABLE).select('*').in('id', ids)); if (c.error) { return []; }
  var mine = {}; (c.data || []).forEach(function (x) { if (isMember(x, me)) { mine[low(x.id)] = x; } });
  return ids.filter(function (id) { return mine[id]; }).slice(0, 5).map(function (id) {
    var l = newest[id]; return { chat: id, line: Number(l.id), by: low(l.person_id), at: l.at, subject: shownSubject(mine[id].subject), people: (mine[id].people || []).map(low).filter(function (p) { return p !== low(me); }) };
  });
}

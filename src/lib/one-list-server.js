// v55.83-AMQ — MY OPEN ITEMS, server side: everything that is open for one person (the rules and the words are in one-list.js). For everybody.
//   - every fact is about the signed-in person and comes from the records themselves, with the same helpers as the lists people know: messages (myChats),
//     agreements (messagesListFor), the calendar of today, tickets (ticket-reminders-server), vendor bills and Egypt invoices (open-lists-server), the open work of
//     Tasks and rules (openTasks), the owner's own alerts (ownForPerson), and the alerts (alertFacts);
//   - what cannot be read is said as "not known", never as done;
//   - reading the list changes nothing. Two small lines are written in the add-only record (LIST:<person>): the list was on the screen, and Remind me in 30 minutes;
//   - each daily alert of Alerts & messages is a part of the list: ON / OFF there says whether the part stands in it.
// SWC-safe: var + string concatenation only.
import { ALERT_LOG, ALERT_LOG_COLS, PUSH_TABLE, SLEPT, SLEPT_DONE, myAlertList, placesOn, settleAlerts } from './phone-alerts';
import { alertFacts } from './phone-alerts-server';
import { withStarts } from './alert-rules';
import { canGet, readRules } from './alert-rules-server';
import { openTasks } from './work-alerts-server';
import { ownForPerson, billsWaiting } from './own-alerts-server';
import { ownNeeds } from './own-alerts';
import { ownRows, egyptOpen, billsBoth, peopleOf } from './open-lists-server';
import { billDays, daysWords } from './open-lists';
import { messagesListFor, sinceWords } from './message-morning-server';
import { myChats } from './chats-server';
import { myTickets, listsStillOpen, ticketList } from './ticket-reminders-server';
import { addDays, dueWords, isDone, isSunday, listSubject as listTicketsOf } from './ticket-reminders';
import { agreementsForMe } from './agreements-server';
import { isActiveUser } from './active-users';
import { settleRequestsNow } from './invoice-settled';
import { settleConfirmers } from './settle-alert-server';
import { dayStart } from './work-quality';
import { etDateStr } from './et-time';
import { asksFor, isOver, timesFor } from './calendar-results';
import { isNotHeld, isOn, peopleOf as peopleOn, timeAsked, wasAsked } from './calendar-rules';
import { bothTimes, clockOf, hasTime, onClock, startOf, whenWords, CAIRO, NEW_YORK } from './meeting-clock';
import { LIST_LATER, LIST_SHOWN, LATER_MS, MINE_SUBJECT, listNow, listSubject, thingsOf } from './one-list';

var DAY = 86400000;
export var WORK_DAYS = 60; // an alert about work is looked at this long: it stays until the work is done
export var NEWS_DAYS = 14; // news leaves after two weeks, as in the list of alerts
export var BILLS_SHOWN = 60; // new bills of one day that stand line by line
var NEWS = ['ticket_reply', 'tickets_closed', 'tickets_soon', 'preload_answer', 'meeting_change'];
function low(v) { return String(v || '').toLowerCase(); }
async function ask(q) { try { var r = await q; return r || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'error' } }; } }
async function orNull(p) { try { var v = await p; return v === undefined ? null : v; } catch (e) { return null; } }

// The two reads that look at all orders or all invoices are shared for a short time, so an open list costs the Hub little.
var kept = {};
export function forgetKept() { kept = {}; }
function keep(key, forMs, make) {
  var k = kept[key]; var now = Date.now();
  if (k && now - k.at < forMs) { return k.v; }
  var v = orNull(make()).then(function (x) { if (x === null && kept[key] && kept[key].v === v) { delete kept[key]; } return x; });
  kept[key] = { at: now, v: v }; return v;
}

// ── the alert of the morning, and whether the list was seen since
// { on, rang, due, later, seen } of this person, or null when it is not known. on = the one alert is switched ON in Alerts & messages.
export async function listState(db, me, nowMs) {
  var from = dayStart(etDateStr(new Date(nowMs)));
  var got = await Promise.all([allRules(db), ask(db.from(ALERT_LOG).select('id, subject, kind, data, at').eq('person_id', me).in('subject', [MINE_SUBJECT, listSubject(me)]).gte('at', new Date(from - 4 * DAY).toISOString()).order('id', { ascending: false }).limit(80))]);
  if (!got[0] || got[1].error || !Array.isArray(got[1].data)) { return null; }
  return Object.assign({ on: got[0].my_items.on === true }, listNow(got[1].data, nowMs, from));
}
// the rules of the alerts, with those that are ON from the start; shared for a minute
export function allRules(db) { return keep('rules', 60000, async function () { var r = await readRules(db); return r.known || r.missing ? withStarts(r.rules || {}) : null; }); }
async function write(db, me, kind, data) {
  var w = await ask(db.from(ALERT_LOG).insert({ subject: listSubject(me), kind: kind, actor_id: me, person_id: me, data: Object.assign({ via: 'hub' }, data || {}) }));
  return !w.error;
}
// The person's own presses: Remind me in 30 minutes, and "the list was on the screen".
export async function ownPress(db, me, what, x, nowMs) {
  var until = nowMs + LATER_MS; var num = function (v) { return Math.max(0, Math.min(9999, Math.round(Number(v) || 0))); };
  if (what === 'later') { return await write(db, me, LIST_LATER, { until: until }) ? { ok: true, later: until } : { ok: false, why: 'write' }; }
  return await write(db, me, LIST_SHOWN, { n: num(x && x.n), groups: num(x && x.groups) }) ? { ok: true } : { ok: false, why: 'write' };
}

// ── the facts
function isNews(a, nowMs) { return nowMs - Date.parse(a.at) < NEWS_DAYS * DAY; }
function entryOf(a) { var m = a.what === 'meeting_change' ? /^CHNG:([0-9a-f-]{36})$/i.exec(String(a.subject || '')) : null; return m ? low(m[1]) : ''; }
// The calendar entries an alert told this person about: does one wait for their yes or no, or for their word about another time? The rules are those of
// "Can you come?" on Home (calendar-results.js). { entry: { what: 'come' | 'time' | '', title, sub } }, or null. An entry that asks nobody is left out.
export async function calendarAsksOf(db, me, ids, nowMs) {
  var out = {};
  for (var i = 0; i < ids.length; i += 100) {
    var r = await ask(db.from('calendar_events').select('*').in('id', ids.slice(i, i + 100)).limit(100)); if (r.error || !Array.isArray(r.data)) { return null; }
    r.data.filter(wasAsked).forEach(function (ev) {
      var come = asksFor([ev], me, nowMs).length > 0; var time = come ? null : timesFor([ev], me, nowMs)[0];
      out[low(ev.id)] = { what: come ? 'come' : time ? 'time' : '', title: String(ev.title || '').trim() || 'An entry in the calendar', sub: time ? 'Asked for: ' + whenWords(timeAsked(time.time)) : whenWords(ev) };
    });
  }
  return out;
}
// This person's alerts, settled by the Hub's own records. Alerts about work are read back for two months, news for two weeks.
export async function listAlerts(db, me, nowMs) {
  var lines = []; var full = true;
  for (var i = 0; full && i < 4; i++) { // the database answers 1000 lines at most: an old one that is still open must not fall out
    var q = db.from(ALERT_LOG).select(ALERT_LOG_COLS).eq('person_id', me).in('kind', ['rang', 'opened', SLEPT, SLEPT_DONE]).not('subject', 'like', 'CHAT:%').gte('at', new Date(nowMs - WORK_DAYS * DAY).toISOString());
    if (lines.length) { q = q.lt('id', lines[lines.length - 1].id); }
    var r = await ask(q.order('id', { ascending: false }).limit(1000));
    if (r.error || !Array.isArray(r.data)) { return null; }
    lines = lines.concat(r.data); full = r.data.length === 1000;
  }
  var part = {}; lines.forEach(function (e) { var k = String(e.subject); (part[k] = part[k] || []).push(e); }); // myAlertList answers the newest 30: asked for each record alone, none pushes another out
  var list = []; Object.keys(part).forEach(function (k) { list = list.concat(myAlertList(part[k], me)); });
  list = list.filter(function (a) { return NEWS.indexOf(a.what) === -1 || entryOf(a) || isNews(a, nowMs); }).sort(function (a, b) { return b.id - a.id; });
  return settleAlerts(list, await alertFacts(db, me, list));
}
function names(db) { return keep('names', 600000, async function () { var r = await ask(db.from('users').select('id, name, active').limit(500)); if (r.error || !Array.isArray(r.data)) { return null; } var out = {}; r.data.forEach(function (u) { out[low(u.id)] = String(u.name || '').trim() || 'Somebody'; }); return out; }); }
// THE MESSAGES of one person, by the owner's rule of 30 Dec 2026: "you are responsible for this until it's marked closed".
//   not opened yet                                             unread (once it was opened, the next lines decide)
//   a problem that is not solved, and I am responsible         problem
//   somebody says it is solved, and I wrote it                 confirm
//   nobody is named as responsible (not marked as a problem)   mine: everybody it was sent to, until the conversation is closed; never the one who started it
// l = what myChats answered. Closed conversations, and problems of somebody else, are not on it.
export function chatsOnList(l, me, name, nowMs) {
  var who = function (id) { return name[low(id)] || 'Somebody'; }; me = low(me);
  return l.list.filter(function (r) { return r.open; }).map(function (r) {
    var by = low(r.started_by); var named = (r.resp || []).map(low); var resp = r.problem ? named.indexOf(me) !== -1 : !r.wasSolved && by !== me;
    var state = r.fresh > 0 ? 'unread' : r.solved === 'confirm' ? 'confirm' : r.problem && resp ? 'problem' : resp ? 'mine' : '';
    if (!state) { return null; }
    var at = Date.parse(r.last_line_at) || nowMs; var from = state === 'unread' && r.last ? low(r.last.person_id) : by; if (from === me) { from = low((r.people || []).filter(function (p) { return low(p) !== me; })[0]); }
    var others = named.filter(function (p) { return p !== me; }).map(who);
    var words = [(state === 'unread' ? 'From ' : 'Started by ') + (from === me ? 'you' : who(from)) + (r.people.length > 2 ? ' (group)' : ''), state === 'unread' && r.fresh > 1 ? r.fresh + ' new messages' : '', state === 'unread' ? sinceWords(at, nowMs) : 'Last message ' + sinceWords(at, nowMs).replace(/^Since /, ''), r.problem && resp && others.length ? 'Together with ' + others.join(', ') : ''];
    return { chat: low(r.id), subject: String(r.subject || '') || 'Message from ' + who(from), state: state, resp: resp, problem: r.problem === true && resp, sub: words.filter(Boolean).join(' · '), at: at };
  }).filter(Boolean);
}
// { chats, agrees }, each null when it is not known
async function myMessages(db, me, nowMs) {
  var got = await Promise.all([orNull(myChats(db, me, true, nowMs, undefined, true)), names(db)]); var l = got[0];
  if (!l || !l.ok || !got[1]) { return { chats: null, agrees: null }; }
  if (!l.ready) { return { chats: [], agrees: [] }; }
  var m = await orNull(messagesListFor(db, me, nowMs, l.unseen ? l : undefined));
  return { chats: chatsOnList(l, me, got[1], nowMs), agrees: m && m.ok ? m.rows.filter(function (r) { return r.kind === 'agreement'; }).map(function (r) { return { id: r.id, chat: r.chat, title: String(r.no || '').replace(/^Agreement · /, ''), sub: r.what, at: r.at }; }) : null };
}
// THE CALENDAR of today: every entry this person is on that is not called off, not done and not over, each on the day of its own clock.
export async function calendarToday(db, me, nowMs) {
  var days = [CAIRO, NEW_YORK].map(function (z) { return onClock(nowMs, z).date; });
  var r = await ask(db.from('calendar_events').select('*').in('event_date', days[0] === days[1] ? [days[0]] : days).limit(500));
  if (r.error || !Array.isArray(r.data)) { return null; }
  return r.data.filter(function (ev) {
    if (!isOn(ev, me) || ev.completed || isNotHeld(ev) || ev.event_date !== onClock(nowMs, clockOf(ev)).date) { return false; }
    return ['meeting', 'visit', 'call'].indexOf(ev.event_type) === -1 || !isOver(ev, nowMs);
  }).map(function (ev) {
    return { id: low(ev.id), type: ev.event_type, title: String(ev.title || '').trim() || 'An entry in the calendar', sub: hasTime(ev) ? bothTimes(ev) : 'Today, no time set', start: hasTime(ev) ? startOf(ev) : 0, people: peopleOn(ev).length };
  });
}
async function devicesOfMe(db, me) { var r = await ask(db.from(PUSH_TABLE).select('user_id, device_label, active').eq('user_id', me).eq('active', true).limit(50)); return r.error || !Array.isArray(r.data) ? null : placesOn(r.data); }
function sumWords(b) { return [String(b.vendor_name || '').trim().substring(0, 80) || 'No vendor', (Number(b.total_amount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + (b.currency || 'USD'), b.release_number ? 'Release ' + String(b.release_number) : ''].filter(Boolean).join(' · '); }
// The invoices somebody marked settled that wait for this person's Yes: only for whoever confirms them (settle-alert-server.js), else undefined.
async function settlesFor(db, me, ctx) {
  if (!ctx || ctx.isSuperAdmin !== true) { return undefined; }
  var to = await keep('settlers', 600000, function () { return settleConfirmers(db).then(function (s) { return s.ok ? s.people : null; }); });
  if (to && to.indexOf(me) === -1) { return undefined; } if (!to) { return null; }
  var r = await settleRequestsNow(db, null); if (!r.ok) { return null; }
  return Object.keys(r.by).filter(function (id) { return r.by[id].state === 'open'; }).map(function (id) { return { id: id, no: r.by[id].no, who: r.by[id].who, at: r.by[id].at }; });
}
// Tickets an alert told this person about and somebody else has: { id: still open? }, or null. A private one is not shown.
async function ticketsOf(db, ids) {
  if (!ids.length) { return {}; }
  var out = {}; ids.forEach(function (id) { out[id] = false; });
  for (var i = 0; i < ids.length; i += 200) {
    var r = await ask(db.from('tickets').select('id, status, is_private').in('id', ids.slice(i, i + 200)).limit(200)); if (r.error || !Array.isArray(r.data)) { return null; }
    r.data.forEach(function (t) { out[low(t.id)] = !isDone(t) && t.is_private !== true; });
  }
  return out;
}
// THE LIST. Answers { ok, now, things, asleep, lost } or { ok: false }. ctx = the person's rights (server-permissions).
export async function myOneList(db, me, ctx, nowMs) {
  me = low(me); var today = etDateStr(new Date(nowMs)); var rules = await allRules(db); if (!rules) { return { ok: false }; }
  var on = function (kind) { return !!(rules[kind] && rules[kind].on); }; var none = Promise.resolve(undefined);
  var isMine = function (kind) { return keep('to:' + kind, 600000, function () { return peopleOf(db, kind, rules[kind]); }).then(function (to) { return to === null ? null : to.map(low).indexOf(me) !== -1; }); };
  var got = await Promise.all([orNull(listAlerts(db, me, nowMs)), myMessages(db, me, nowMs), orNull(calendarToday(db, me, nowMs)), orNull(myTickets(db, me, nowMs)), orNull(agreementsForMe(db, me)),
    on('bills_new') && canGet('bills', ctx) ? isMine('bills_new') : false, on('egypt_invoices') && canGet('egypt', ctx) ? isMine('egypt_invoices') : false,
    on('setup_both') ? orNull(devicesOfMe(db, me)) : none, on('tickets_closed') && canGet('ticket', ctx) ? orNull(ticketList(db, me, false, 'closed', '', nowMs)) : none,
    settlesFor(db, me, ctx).catch(function () { return null; })]);
  var alerts = got[0]; if (!alerts) { return { ok: false }; }
  var tickets = got[3];
  if (tickets && !canGet('ticket', ctx)) { tickets = { today: [], late: [], soon: [], nodate: [], open: tickets.open }; } // the Tickets screen is switched off for this person: it would only be a closed door
  if (tickets) { tickets = Object.assign({}, tickets, on('tickets_today') ? {} : { today: [] }, on('tickets_late') ? {} : { late: [] }, on('tickets_soon') ? {} : { soon: [] }); }
  var fresh = alerts.filter(function (a) { return !a.done_at; });
  var copies = []; fresh.forEach(function (a) { var m = /^TKT:([0-9a-f-]{36})$/i.exec(a.subject); if (m && (a.what === 'ticket_assigned' || a.what === 'ticket_late') && !(got[3] && got[3].open[low(m[1])]) && copies.indexOf(low(m[1])) === -1) { copies.push(low(m[1])); } });
  var theirs = fresh.filter(function (a) { var l = listTicketsOf(a.subject); return l && l.of !== me && l.list !== 'closed'; }).map(function (a) { return a.subject; });
  var entries = alerts.map(entryOf).filter(function (e, i, all) { return e && all.indexOf(e) === i; });
  var has = function (test) { return alerts.some(test); };
  var may = function (rule) { return canGet(ownNeeds(rule), ctx); };
  var more = await Promise.all([
    has(function (a) { return /^task_/.test(a.what); }) ? keep('tasks', 60000, function () { return openTasks(db, nowMs, true); }) : {},
    orNull(ownForPerson(db, me, alerts.filter(function (a) { return /^OWN:/.test(a.subject); }).map(function (a) { return a.subject; }), nowMs, may)),
    has(function (a) { return a.what === 'bill_check'; }) ? keep('waiting', 60000, function () { return billsWaiting(db); }) : undefined,
    got[6] ? keep('egypt', 600000, function () { return egyptOpen(db, today).then(function (e) { return e && e.invoices.length; }); }) : undefined,
    orNull(ticketsOf(db, copies)), theirs.length ? orNull(listsStillOpen(db, theirs, nowMs)) : {}, entries.length ? orNull(calendarAsksOf(db, me, entries, nowMs)) : {},
    got[5] ? keep('bills:' + today, 60000, function () { return billsBoth(db, today); }) : undefined
  ]);
  alerts = alerts.filter(function (a) { var e = entryOf(a); return !e || isNews(a, nowMs) || !more[6] || (more[6][e] && more[6][e].what); }); // an old change is no news any more; an old invitation still waits
  var tasks = null; if (more[0] instanceof Map) { tasks = {}; more[0].forEach(function (v, k) { tasks[k] = true; }); } else if (more[0]) { tasks = more[0]; }
  var own = more[1] ? {} : null; Object.keys(more[1] || {}).forEach(function (k) {
    var o = more[1][k];
    own[k] = o.state === 'open' ? { state: 'open', rows: ownRows(o, today).map(function (r, i) { return Object.assign(r, { at: o.items[i].late || o.items[i].by }); }) } : { state: o.state };
  });
  var bills = more[7]; var days = billDays(today); var lostBills = got[5] === null || bills === null; var last = bills && bills.old.length ? bills.old[bills.old.length - 1] : null;
  var closed = got[8]; var yesterday = addDays(today, -1);
  var messagesOn = on('messages_wait'); // switched off: the messages stand in Messages and on Home, not in this list
  var t = thingsOf({ alerts: alerts, chats: messagesOn ? got[1].chats : [], agrees: messagesOn ? got[1].agrees : [], today: got[2], tickets: tickets, tasks: tasks, own: own, bills: more[2],
    egypt: got[6] === null ? null : more[3], settles: got[9], me: me, others: more[4], lists: more[5], asks: more[6], setup: got[7],
    closed: closed === undefined ? undefined : closed === null || !closed.ok ? null : closed.rows.filter(function (r) { return r.day === yesterday && !r.looked; }).length,
    newBills: lostBills ? null : bills ? bills.fresh.slice(0, BILLS_SHOWN).map(function (b) { return { id: b.id, no: String(b.bill_number || '').substring(0, 40), sub: sumWords(b) }; }) : undefined, days: isSunday(yesterday) ? daysWords(days) : '',
    oldBills: lostBills ? null : bills ? { n: bills.old.length, oldest: last && last.created_at ? dueWords(etDateStr(new Date(last.created_at))) : '' } : undefined,
    ended: got[4] && got[4].filter(function (a) { return a && a.ended; }).map(function (a) { return { id: a.id, chat: a.chat, subject: a.subject, ended: a.ended, at: a.endedAt }; }) }, nowMs);
  return { ok: true, now: nowMs, things: t.items, asleep: t.asleep, lost: t.lost };
}

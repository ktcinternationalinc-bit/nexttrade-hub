// v55.83-ALX — ONE LIST of what waits for a person, server side (the rules and the words are in one-list.js). A trial: switched off for everybody
// until the owner turns it on for somebody (Alerts & messages). Reading the list changes nothing.
//   - every fact is about the signed-in person and is read with the same helpers as the lists people know: messages (messagesListFor), tickets
//     (ticket-reminders-server), the open work of Tasks and rules (openTasks), the owner's own alerts (ownForPerson), the alerts (alertFacts);
//   - what cannot be read is said as "not known", never as done;
//   - the switch is a line in the Hub's add-only record (hub_loop_events, LIST:<person>): nothing new in the database, nothing deleted.
// SWC-safe: var + string concatenation only.
import { ALERT_LOG, ALERT_LOG_COLS, SLEPT, SLEPT_DONE, myAlertList, settleAlerts } from './phone-alerts';
import { alertFacts } from './phone-alerts-server';
import { OUTSIDE, canGet } from './alert-rules-server';
import { openTasks } from './work-alerts-server';
import { ownForPerson, billsWaiting } from './own-alerts-server';
import { ownNeeds } from './own-alerts';
import { ownRows, egyptOpen } from './open-lists-server';
import { messagesListFor } from './message-morning-server';
import { myChats } from './chats-server';
import { myTickets, listsStillOpen } from './ticket-reminders-server';
import { isDone, listSubject as listTicketsOf } from './ticket-reminders';
import { agreementsForMe } from './agreements-server';
import { problemLines } from './problem-check-server';
import { goneNow } from './chat-removed-server'; // v55.83-AMF
import { chatGone } from './chat-removed';
import { PROBLEM_ON, PROBLEM_KINDS, problemNow, isResponsible, responsibleIds } from './chat-problem';
import { CHAT_TABLE, isMember } from './chats';
import { isActiveUser } from './active-users';
import { etDateStr } from './et-time';
import { asksFor, timesFor } from './calendar-results';
import { timeAsked, wasAsked } from './calendar-rules';
import { whenWords } from './meeting-clock';
import { SWITCH_KINDS, LIST_LATER, LIST_SHOWN, LATER_MS, listSubject, switchOf, thingsOf } from './one-list';

var DAY = 86400000;
export var WORK_DAYS = 60; // an alert about work is looked at this long: it stays until the work is done
export var NEWS_DAYS = 14; // news leaves after two weeks, as in the list of alerts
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

// ── the switch
export async function listSwitch(db, me) {
  var newest = function (kinds) { return ask(db.from(ALERT_LOG).select('id, kind, data').eq('subject', listSubject(me)).in('kind', kinds).order('id', { ascending: false }).limit(1)); };
  var r = await newest(SWITCH_KINDS); if (r.error || !Array.isArray(r.data)) { return null; }
  var s = switchOf(r.data); if (s.state !== 'on') { return s; } // everybody without the list: this one small look
  var l = await newest([LIST_LATER]); return l.error || !Array.isArray(l.data) ? null : switchOf(r.data.concat(l.data));
}
async function write(db, actor, person, kind, data) {
  var w = await ask(db.from(ALERT_LOG).insert({ subject: listSubject(person), kind: kind, actor_id: actor, person_id: person, data: Object.assign({ via: 'hub' }, data || {}) }));
  return !w.error;
}
// The person's own presses: back to the old way, to the list again, Remind me in 30 minutes, and "the box came by itself" (only counted).
export async function ownPress(db, me, what, x, nowMs) {
  var s = await listSwitch(db, me);
  if (!s) { return { ok: false, why: 'read' }; }
  if (s.state === 'off') { return { ok: false, why: 'off' }; } // only the owner gives it to somebody
  if (what === 'old' || what === 'new') {
    if (s.state === (what === 'old' ? 'may' : 'on')) { return { ok: true, state: s.state }; }
    return await write(db, me, me, what === 'old' ? 'list_old' : 'list_new') ? { ok: true, state: what === 'old' ? 'may' : 'on' } : { ok: false, why: 'write' };
  }
  var until = nowMs + LATER_MS;
  if (what === 'later') { return await write(db, me, me, LIST_LATER, { until: until }) ? { ok: true, state: s.state, later: until } : { ok: false, why: 'write' }; }
  return await write(db, me, me, LIST_SHOWN, { n: Math.max(0, Math.min(999, Math.round(Number(x && x.n) || 0))), lines: Math.max(0, Math.min(99, Math.round(Number(x && x.lines) || 0))) }) ? { ok: true, state: s.state } : { ok: false, why: 'write' };
}
// For the owner: everybody on the team, and who has the list. null = not known.
export async function listPeople(db) {
  var u = await ask(db.from('users').select('id, name, role, active').order('name').limit(500));
  if (u.error || !Array.isArray(u.data)) { return null; }
  var team = u.data.filter(function (p) { return p && p.id && isActiveUser(p) && OUTSIDE.indexOf(p.role) === -1; });
  var out = [];
  for (var i = 0; i < team.length; i += 40) {
    var part = team.slice(i, i + 40);
    var r = await ask(db.from(ALERT_LOG).select('id, subject, kind, data').in('subject', part.map(function (p) { return listSubject(p.id); })).in('kind', SWITCH_KINDS).order('id', { ascending: false }).limit(1000));
    if (r.error || !Array.isArray(r.data)) { return null; }
    part.forEach(function (p) { out.push({ id: p.id, name: String(p.name || '').trim() || 'No name', state: switchOf(r.data.filter(function (e) { return e.subject === listSubject(p.id); })).state }); });
  }
  return out;
}
export async function giveList(db, owner, person, on) {
  var people = await listPeople(db); if (!people) { return { ok: false, why: 'read' }; }
  var p = people.filter(function (x) { return low(x.id) === low(person); })[0]; if (!p) { return { ok: false, why: 'who' }; }
  if ((p.state !== 'off') === !!on && !(on && p.state === 'may')) { return { ok: true, people: people }; }
  if (!await write(db, owner, p.id, on ? 'list_on' : 'list_off')) { return { ok: false, why: 'write' }; }
  p.state = on ? 'on' : 'off'; return { ok: true, people: people };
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
// The messages that wait: the very lines that stand on top of Messages (v55.83-ALW), so a message never waits in one place and is gone in the other.
async function myMessages(db, me, nowMs) {
  var l = await myChats(db, me, false, nowMs, undefined, true); if (!l || !l.ok) { return null; }
  return l.ready ? await messagesListFor(db, me, nowMs, l.unseen ? l : undefined) : { ok: true, rows: [] };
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
// The problems this person is responsible for and that are not solved: { conversation: { subject, by, at } }, or null.
export async function myProblems(db, me) {
  var mine = function () { return db.from(ALERT_LOG).select('subject').eq('kind', PROBLEM_ON); };
  var on = await Promise.all([ask(mine().eq('data->>person', me).order('id', { ascending: false }).limit(200)), ask(mine().contains('data', { people: [me] }).order('id', { ascending: false }).limit(200))]); // v55.83-AME: one of several
  if (on.some(function (r) { return r.error || !Array.isArray(r.data); })) { return null; }
  var ids = []; on[0].data.concat(on[1].data).forEach(function (e) { if (ids.indexOf(e.subject) === -1) { ids.push(e.subject); } });
  if (!ids.length) { return {}; }
  var got = await Promise.all([
    ask(db.from(ALERT_LOG).select('id, subject, kind, person_id, data, at').in('subject', ids).in('kind', PROBLEM_KINDS).order('id', { ascending: false }).limit(1000)),
    ask(db.from(CHAT_TABLE).select('id, subject, people, closed_at').in('id', ids.map(function (s) { return s.replace(/^CHAT:/, ''); })).limit(200)),
    ask(db.from('users').select('id, name').limit(500))
  ]);
  if (got.some(function (g) { return g.error || !Array.isArray(g.data); })) { return null; }
  var gone = await goneNow(db); if (!gone) { return null; }
  got[1].data = got[1].data.filter(function (c) { return !chatGone(gone, c.id); }); // a conversation that was deleted is nobody's problem
  var name = {}; got[2].data.forEach(function (u) { name[low(u.id)] = String(u.name || '').trim(); });
  var lines = problemLines(got[0].data); var out = {};
  got[1].data.forEach(function (c) {
    var id = low(c.id); var p = problemNow(lines.filter(function (e) { return low(e.subject) === 'chat:' + id; }));
    if (p && !p.solved && isResponsible(p, me) && !c.closed_at && isMember(c, me)) { out[id] = { subject: String(c.subject || ''), by: name[p.by] || '', at: p.people.filter(function (x) { return x.person === low(me); })[0].from, with: responsibleIds(p).filter(function (x) { return x !== low(me); }).map(function (x) { return name[x] || 'Someone'; }) }; }
  });
  return out;
}

// THE LIST. Answers { ok, now, things, asleep, lost } or { ok: false }. ctx = the person's rights (server-permissions).
export async function myOneList(db, me, ctx, nowMs) {
  me = low(me);
  var got = await Promise.all([orNull(listAlerts(db, me, nowMs)), orNull(myMessages(db, me, nowMs)), orNull(myProblems(db, me)), orNull(myTickets(db, me, nowMs)), orNull(agreementsForMe(db, me))]);
  var alerts = got[0]; if (!alerts) { return { ok: false }; }
  var fresh = alerts.filter(function (a) { return !a.done_at; });
  var copies = []; fresh.forEach(function (a) { var m = /^TKT:([0-9a-f-]{36})$/i.exec(a.subject); if (m && (a.what === 'ticket_assigned' || a.what === 'ticket_late') && !(got[3] && got[3].open[low(m[1])]) && copies.indexOf(low(m[1])) === -1) { copies.push(low(m[1])); } });
  var theirs = fresh.filter(function (a) { var l = listTicketsOf(a.subject); return l && l.of !== me && l.list !== 'closed'; }).map(function (a) { return a.subject; });
  var entries = alerts.map(entryOf).filter(function (e, i, all) { return e && all.indexOf(e) === i; });
  var today = etDateStr(new Date(nowMs)); var has = function (test) { return alerts.some(test); };
  var may = function (rule) { return canGet(ownNeeds(rule), ctx); };
  var more = await Promise.all([
    has(function (a) { return /^task_/.test(a.what); }) ? keep('tasks', 60000, function () { return openTasks(db, nowMs, true); }) : {},
    orNull(ownForPerson(db, me, alerts.filter(function (a) { return /^OWN:/.test(a.subject); }).map(function (a) { return a.subject; }), nowMs, may)),
    has(function (a) { return a.what === 'bill_check' || a.what === 'bills_new'; }) ? keep('bills', 60000, function () { return billsWaiting(db); }) : undefined,
    has(function (a) { return a.what === 'egypt_invoices'; }) ? keep('egypt', 600000, function () { return egyptOpen(db, today).then(function (e) { return e && e.invoices.length; }); }) : undefined,
    orNull(ticketsOf(db, copies)), theirs.length ? orNull(listsStillOpen(db, theirs, nowMs)) : {}, entries.length ? orNull(calendarAsksOf(db, me, entries, nowMs)) : {}
  ]);
  alerts = alerts.filter(function (a) { var e = entryOf(a); return !e || isNews(a, nowMs) || !more[6] || (more[6][e] && more[6][e].what); }); // an old change is no news any more; an old invitation still waits
  var tasks = null; if (more[0] instanceof Map) { tasks = {}; more[0].forEach(function (v, k) { tasks[k] = true; }); } else if (more[0]) { tasks = more[0]; }
  var own = more[1] ? {} : null; Object.keys(more[1] || {}).forEach(function (k) {
    var o = more[1][k];
    own[k] = o.state === 'open' ? { state: 'open', rows: ownRows(o, today).map(function (r, i) { return Object.assign(r, { at: o.items[i].late || o.items[i].by }); }) } : { state: o.state };
  });
  var t = thingsOf({ alerts: alerts, messages: got[1] && got[1].ok ? got[1].rows : null, problems: got[2], tickets: got[3], tasks: tasks, own: own, bills: more[2], egypt: more[3],
    me: me, others: more[4], lists: more[5], asks: more[6], ended: got[4] && got[4].filter(function (a) { return a && a.ended; }).map(function (a) { return { id: a.id, chat: a.chat, subject: a.subject, ended: a.ended, at: a.endedAt }; }) }, nowMs);
  return { ok: true, now: nowMs, things: t.items, asleep: t.asleep, lost: t.lost };
}

// v55.83-AJG — the four daily ticket reminders, server side: ringing them from the 10-minute job (alert-watch-server.js), and the lists
// themselves for the box on the screen (/api/ticket-lists). The rules are in ticket-reminders.js.
// Nothing here changes a ticket. Each list rings once per person and morning: the same add-only marks as every other alert.
// SWC-safe: var + string concatenation only.
import { createHash } from 'node:crypto';
import { ALERT_LOG, isRecordId } from './phone-alerts';
import { MARKS_TABLE, DAY_FROM_HOUR, startRule } from './alert-rules';
import { mayHave, mayGet, readRules } from './alert-rules-server';
import { etDateStr, etHour } from './et-time';
import { LOOKED, CLOSED_DAYS, MORNING_TO_HOUR, TICKET_COLS, kindOf, listTickets, ringsFor, listTitle, listPush, listMark, listSubject, linkOf, holders, addDays, daysBetween, dayOf, isSunday, isDone, closingWords } from './ticket-reminders';

// the order they ring in: the box on the screen shows the newest first, so the overdue ones come on top
var ORDER = ['closed', 'soon', 'today', 'late'];
var PAGE = 1000; var PAGES = 4; var MARKS_AT_ONCE = 40;
async function ask(q) { try { var r = await q; return r || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'error' } }; } }
function closedDay(iso) { return etDateStr(new Date(iso)); }
async function pages(make) { // null = it could not be read
  var out = [];
  for (var i = 0; i < PAGES; i++) {
    var r = await ask(make().order('id', { ascending: true }).range(i * PAGE, i * PAGE + PAGE - 1));
    if (r.error || !Array.isArray(r.data)) { return null; }
    out = out.concat(r.data);
    if (r.data.length < PAGE) { return out; }
  }
  return out;
}
// The tickets these lists are made of, and the people: { tickets, active, names } or null.
async function facts(db, lists, today) {
  var due = lists.some(function (l) { return l !== 'closed'; }); var closed = lists.indexOf('closed') !== -1;
  var got = await Promise.all([
    due ? pages(function () { return db.from('tickets').select(TICKET_COLS).neq('status', 'Closed').lte('due_date', addDays(today, 1)); }) : [],
    closed ? pages(function () { return db.from('tickets').select(TICKET_COLS).gte('closed_at', addDays(today, -CLOSED_DAYS - 1) + 'T00:00:00Z'); }) : [],
    ask(db.from('users').select('id, name, active').limit(500)),
  ]);
  if (!got[0] || !got[1] || got[2].error || !Array.isArray(got[2].data)) { return null; }
  var active = {}; var names = {}; var seen = {};
  got[2].data.forEach(function (u) { if (u && u.id) { names[u.id] = String(u.name || '').trim(); if (u.active !== false) { active[u.id] = true; } } });
  return { active: active, names: names, tickets: got[0].concat(got[1]).filter(function (t) { if (!t || seen[t.id]) { return false; } seen[t.id] = true; return true; }) };
}

// THE MORNING. Answers how many people were rung. ring(mark, to, push) = ringOnce of the job: it writes the mark first, then rings.
export async function ticketMorning(db, rules, now, ring, tooLate) {
  var hour = etHour(new Date(now)); var today = etDateStr(new Date(now));
  if (hour < DAY_FROM_HOUR || hour >= MORNING_TO_HOUR) { return 0; }
  var lists = ORDER.filter(function (l) { var r = rules[kindOf(l)]; return r && r.on && !(l === 'late' && isSunday(today)); });
  if (!lists.length) { return 0; }
  var f = await facts(db, lists, today);
  if (!f) { return 0; } // not known: looked at again in 10 minutes
  var todo = [];
  for (var i = 0; i < lists.length; i++) {
    var list = lists[i]; var rule = rules[kindOf(list)];
    var may = rule.people && rule.people.length ? await mayGet(db, kindOf(list), rule.people) : {};
    if (!may) { continue; }
    var added = (rule.people || []).filter(function (id) { return may[id] === true; });
    var people = [];
    f.tickets.forEach(function (t) { (list === 'closed' ? [t.created_by] : holders(t, f.active)).forEach(function (id) { if (id && f.active[id] && people.indexOf(id) === -1) { people.push(id); } }); });
    added.forEach(function (id) { if (people.indexOf(id) === -1) { people.push(id); } });
    people.sort().forEach(function (id) {
      var of = added.indexOf(id) !== -1 ? 'team' : id;
      var x = { of: of, viewer: id, today: today, active: f.active, closedDay: closedDay };
      var rows = ringsFor(list, listTickets(list, f.tickets, x), x);
      if (rows.length) { todo.push({ list: list, person: id, of: of, rows: rows, mark: listMark(list, today, id) }); }
    });
  }
  var did = {};
  for (var g = 0; g < todo.length; g += MARKS_AT_ONCE) {
    var m = await ask(db.from(MARKS_TABLE).select('mark').in('mark', todo.slice(g, g + MARKS_AT_ONCE).map(function (d) { return d.mark; })).limit(MARKS_AT_ONCE));
    if (m.error || !Array.isArray(m.data)) { return 0; }
    m.data.forEach(function (r) { did[r.mark] = true; });
  }
  todo = todo.filter(function (d) { return !did[d.mark]; });
  if (!todo.length) { return 0; }
  // the Tickets screen is switched off for somebody who has a ticket: this list would only be a closed door
  var can = await mayHave(db, 'ticket', todo.map(function (d) { return d.person; }));
  if (!can) { return 0; }
  var n = 0;
  for (var k = 0; k < todo.length && !tooLate(); k++) {
    var d = todo[k];
    if (can[d.person] !== true) { continue; }
    if (await ring({ mark: d.mark, what: kindOf(d.list), subject: 'TKTS:' + d.list + ':' + d.of }, [d.person], listPush(d.list, d.rows, d.of, d.of === 'team' ? 'team' : ''))) { n++; }
  }
  return n;
}

// v55.83-ALX — the open tickets of one person, for the one list (one-list-server.js): { today, late, soon, nodate, open: { id: true } }, or null when
// they could not be read. open = every ticket this person has that is not finished, whatever its date.
export async function myTickets(db, me, nowMs) {
  var today = etDateStr(new Date(nowMs));
  var got = await Promise.all([pages(function () { return db.from('tickets').select(TICKET_COLS).neq('status', 'Closed'); }), ask(db.from('users').select('id, active').limit(500))]);
  if (!got[0] || got[1].error || !Array.isArray(got[1].data)) { return null; }
  var active = {}; got[1].data.forEach(function (u) { if (u && u.id && u.active !== false) { active[u.id] = true; } });
  var out = { open: {} };
  ['today', 'late', 'soon', 'nodate'].forEach(function (list) {
    out[list] = listTickets(list, got[0], { of: me, viewer: me, today: today, active: active, closedDay: closedDay }).map(function (t) {
      var due = dayOf(t.due_date);
      return { id: String(t.id).toLowerCase(), number: String(t.ticket_number || ''), title: String(t.title || '').substring(0, 200), days: due && due < today ? daysBetween(due, today) : 0 };
    });
  });
  got[0].forEach(function (t) { if (t && !isDone(t) && holders(t, active).indexOf(me) !== -1) { out.open[String(t.id).toLowerCase()] = true; } });
  return out;
}

// Nobody opened a list in 2 hours: is there still something in it, and what does the next person read? { subject: { title, url } }, or
// null when it could not be read. The next person opens THAT person's list.
export async function listsStillOpen(db, subjects, now) {
  var asked = subjects.map(function (s) { return { s: s, x: listSubject(s) }; }).filter(function (a) { return a.x; });
  if (!asked.length) { return {}; }
  var today = etDateStr(new Date(now));
  var f = await facts(db, asked.map(function (a) { return a.x.list; }), today);
  if (!f) { return null; }
  var out = {};
  asked.forEach(function (a) {
    var team = a.x.of === 'team';
    var x = { of: a.x.of, viewer: '', today: today, active: f.active, closedDay: closedDay }; // viewer '': a confidential ticket is not passed on
    var rows = ringsFor(a.x.list, listTickets(a.x.list, f.tickets, x), x);
    if (rows.length) { out[a.s] = { title: 'KTC Hub · ' + listTitle(a.x.list, rows.length, team ? 'team' : f.names[a.x.of] || 'Somebody'), url: linkOf(a.x.list, a.x.of) }; }
  });
  return out;
}

// ── the box on the screen
// One list as this person may read it: { ok, list, of, who, today, rows } or { ok: false, why }. of = '' my own, 'team', or a person.
// Somebody else's list: only for a super admin, or for a name on that alert's row in Alerts & messages.
export async function ticketList(db, me, isSuper, list, of, nowMs) {
  var kind = kindOf(list); var mine = !of || of === me;
  if (!kind || !(mine || of === 'team' || isRecordId(of))) { return { ok: false, why: 'bad' }; }
  if (!mine && !isSuper) {
    var saved = await readRules(db);
    if (!saved.known) { return { ok: false, why: 'read' }; }
    var rule = saved.rules[kind] || startRule(kind, saved.rules);
    if (!rule || (rule.people || []).concat(rule.next).indexOf(me) === -1) { return { ok: false, why: 'not_yours' }; }
  }
  var today = etDateStr(new Date(nowMs));
  var f = await facts(db, [list], today);
  if (!f) { return { ok: false, why: 'read' }; }
  var tickets = listTickets(list, f.tickets, { of: mine ? me : of, viewer: me, today: today, active: f.active, closedDay: closedDay });
  var words = {}; var looked = {};
  if (list === 'closed' && tickets.length) {
    var ids = tickets.map(function (t) { return t.id; }).slice(0, 100);
    var more = await Promise.all([
      ask(db.from('ticket_comments').select('ticket_id, comment_text, created_at').in('ticket_id', ids).like('comment_text', '🔒 CLOSED by%').order('created_at', { ascending: false }).limit(300)),
      ask(db.from(ALERT_LOG).select('subject, data').eq('person_id', me).eq('kind', LOOKED).in('subject', ids.map(function (id) { return 'TKT:' + String(id).toLowerCase(); })).limit(300)),
    ]);
    (more[0].error ? [] : more[0].data || []).forEach(function (c) { if (words[c.ticket_id] === undefined) { words[c.ticket_id] = closingWords(c.comment_text); } });
    (more[1].error ? [] : more[1].data || []).forEach(function (e) { looked[e.subject + '|' + Date.parse(((e.data || {}).closed) || '')] = true; });
  }
  var name = function (id) { return f.names[id] || 'somebody who left'; };
  return { ok: true, list: list, of: mine ? '' : of, who: mine ? '' : of === 'team' ? 'team' : name(of), today: today, rows: tickets.map(function (t) {
    var row = { id: String(t.id).toLowerCase(), number: String(t.ticket_number || ''), title: String(t.title || '').substring(0, 200), status: String(t.status || '') };
    if (list === 'closed') {
      row.day = closedDay(t.closed_at); row.closed_at = t.closed_at; row.closed_by = name(t.closed_by); row.words = words[t.id] || '';
      row.looked = looked['TKT:' + row.id + '|' + Date.parse(t.closed_at)] === true;
      if (!mine) { row.has = name(t.created_by); }
    } else {
      row.due = dayOf(t.due_date); row.days = daysBetween(row.due, today);
      if (!mine) { row.has = holders(t, f.active).map(name).join(', '); }
    }
    return row;
  }) };
}
// "I looked at it": one line in the add-only history, once per closing. Only the person who opened the ticket, or an added reader, has it in a list.
export async function lookedAt(db, me, id) {
  if (!isRecordId(id)) { return { ok: false, why: 'bad' }; }
  var tid = String(id).toLowerCase();
  var r = await ask(db.from('tickets').select('id, status, closed_at, created_by, is_private').eq('id', tid).limit(1));
  if (r.error || !Array.isArray(r.data)) { return { ok: false, why: 'read' }; }
  var t = r.data[0];
  if (!t || !isDone(t) || !t.closed_at || t.is_private === true) { return { ok: false, why: 'bad' }; }
  var at = new Date(t.closed_at).toISOString();
  var w = await ask(db.from(ALERT_LOG).insert({ subject: 'TKT:' + tid, kind: LOOKED, actor_id: me, person_id: me, data: { closed: at }, token_hash: createHash('sha256').update('tkt-looked|' + me + '|' + tid + '|' + at).digest('hex') }));
  if (w.error && String(w.error.code || '') !== '23505') { return { ok: false, why: 'write' }; }
  return { ok: true };
}

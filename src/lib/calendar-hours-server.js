// v55.83-ALT — working hours and days off (Max 28 Dec 2026, calendar step 2).
// Hours: only a super admin sets them, for everybody (v55.83-AMN, Max 29 Dec 2026: "I can only change the working hours, but they should be listed there in the
// calendar"). The work grade measures with them, so nobody moves their own. Whoever has none has the hours of the team (TEAM_HOURS) and is never shown as off.
// They stand in calendar_hours (sql/calendar-screen.sql), which only the server reads and writes. Before the script was run everything answers
// { ready: false } and the screen shows nothing of it.
// Days off: there is ONE list in the Hub, "Weekly days off & vacation" of Attendance (attendance_calendar_30), which the work grades read too.
// The calendar reads and writes the same marks, so nobody is off here and loses points there. Only a super admin sets them, here as there;
// everybody else asks for them (days-off-ask.js). A day that is not marked is a workday; the free day of the week is the marked one, else Sunday.
// Taking days off back takes the mark away, as Attendance does. The marks are first written to the log; without that nothing is taken away.
// Whoever is concerned is told, with an alert and an e-mail, never the person who pressed.
// Server only. Every function answers { ok, ... } and never throws. SWC-safe: var + string concatenation only.
import { cleanClock, dayWords, onClock, NEW_YORK } from './meeting-clock';
import { addDays } from './recurrence';
import { isActiveUser } from './active-users';
import { daysWords, entriesOnDays, hoursWords, rangesOf } from './calendar-time';
import { TEAM_HOURS, notThere } from './calendar-rules';
import { OUTSIDE } from './alert-rules-server';
import { tellPeople } from './calendar-change-server';

export { notThere };
export var MARKS = 'attendance_calendar_30';
export var BACK_DAYS = 35; export var AHEAD_DAYS = 400; // what the calendar reads of the marks, and what can be set here
var ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var PAGE = 1000; var MOST = 5000;
var WHY = { bad: 'Something is missing. Please open it again.', read: 'It could not be read. Nothing was changed. Please try again.', write: 'It could not be saved. Nothing was changed. Please try again.',
  not_ready: 'Working hours are not switched on yet.', not_yours: 'Only a super admin can change the working hours.', not_owner: 'Only a super admin can set days off. You can ask for them.', time: 'Choose from when to when.', clock: 'Say which clock it is: New York or Cairo.',
  date: 'Choose the first and the last day.', end: 'The last day is before the first one.', far: 'Choose days from a month ago to a year from now.', many: 'That is too much at once. Choose fewer people or fewer days.', person: 'Choose somebody who works here now.',
  half: 'Only a part of the days was changed. Please look at them again.', log: 'The old days could not be written to the log, so nothing was changed. Please try again.' };
function no(why) { return { ok: false, why: why, error: WHY[why] || WHY.write }; }
function low(v) { return String(v || '').toLowerCase(); }
async function ask(q) { try { return (await q) || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }
// every line there is, a thousand at a time: the database gives no more in one answer
async function pages(make) {
  var all = [];
  for (var at = 0; at < 60000; at += PAGE) { var r = await ask(make().range(at, at + PAGE - 1)); if (r.error) { return { error: r.error }; } all = all.concat(r.data || []); if ((r.data || []).length < PAGE) { return { data: all }; } }
  return { error: { message: 'too many lines' } };
}
function time(v) { var m = String(v || '').match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/); return m && +m[1] < 24 && +m[2] < 60 ? ('0' + m[1]).slice(-2) + ':' + m[2] + ':00' : ''; }
function isDay(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && addDays(v, 0) === v; }
function works(u) { return isActiveUser(u) && OUTSIDE.indexOf(u.role) === -1; }

// Everything the calendar needs in one reading: { ok, ready, hours, off, free }. off = days off, neighbouring days joined; free = the free day of a
// week, where one was marked. Only of people who work here now, and never who marked it.
export async function readHours(db, nowMs) {
  var today = onClock(nowMs, NEW_YORK).date; var from = addDays(today, -BACK_DAYS); var to = addDays(today, AHEAD_DAYS);
  var r = await Promise.all([ask(db.from('calendar_events').select('length_min').limit(1)), ask(db.from('calendar_hours').select('person_id, time_zone, from_time, to_time, is_set').eq('is_set', true).limit(1000)),
    ask(db.from('users').select('id, role, active').limit(1000)), pages(function () { return db.from(MARKS).select('person, kind, day').gte('day', from).lte('day', to).order('day').order('person').order('kind'); })]);
  if (r[0].error || r[1].error) { return [r[0], r[1]].some(function (x) { return x.error && notThere(x.error); }) ? { ok: true, ready: false, hours: [], off: [], free: [] } : no('read'); }
  if (r[2].error || r[3].error) { return no('read'); }
  var here = {}; (r[2].data || []).forEach(function (u) { if (works(u)) { here[u.id] = true; } }); var marks = r[3].data.filter(function (m) { return here[m.person]; });
  return { ok: true, ready: true, hours: (r[1].data || []).filter(function (h) { return here[h.person_id]; }), off: rangesOf(marks.filter(function (m) { return m.kind === 'vacation'; })),
    free: marks.filter(function (m) { return m.kind === 'off'; }).map(function (m) { return { person_id: m.person, day: m.day }; }) };
}

async function people(db, ids) { var u = await ask(db.from('users').select('id, name, role, active').in('id', ids).limit(100)); return u.error ? null : (u.data || []).filter(works); }
function safe(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function html(lines) { return lines.filter(Boolean).map(function (x) { return '<p>' + safe(x) + '</p>'; }).join(''); }
function names(list) { return list.length > 3 ? list.slice(0, 2).join(', ') + ' and ' + (list.length - 2) + ' more' : list.join(', ').replace(/, ([^,]*)$/, ' and $1'); }
function note(db, me, action, rows) { return ask(db.from('audit_log').insert(rows.map(function (x) { return { table_name: x.table, record_id: x.id, action: action, changed_by: me, old_values: x.before || null, new_values: x.now || null }; }))); }

// ---- working hours ----
// What the person reads. On a locked phone only these fixed words, never the hours.
var HOURS_TITLE = 'Your working hours in the calendar were changed'; var HOURS_AR = 'مواعيد شغلك في الكالندر اتغيرت.';
function hoursTold(p, said) {
  return { to: [p], say: function (by) { return { id: 'hours', title: HOURS_TITLE, body: 'Open it to see them.\n' + HOURS_AR, inside: said + ' By ' + by + '.\n' + HOURS_AR, tag: 'calendar-hours', url: '/?cal=hours', subject: HOURS_TITLE,
    html: html([said, 'By ' + by + '.', 'You can see them in the Hub: Calendar, under Working hours.']) }; } };
}
// b = { person, clock, from, to } or { person, clear: true } = the hours of the team again
export async function saveHours(db, who, b, env) {
  var me = low(who && who.id); var p = low((b && b.person) || me); if (!ID.test(me) || !ID.test(p)) { return no('bad'); } if (who.role !== 'super_admin') { return no('not_yours'); }
  var old = await ask(db.from('calendar_hours').select('*').eq('person_id', p).limit(1)); if (old.error) { return no(notThere(old.error) ? 'not_ready' : 'read'); } var was = (old.data || [])[0] || null;
  if (b.clear === true) {
    if (!was || was.is_set === false) { return { ok: true, same: true, told: 0 }; }
    var c = await ask(db.from('calendar_hours').update({ is_set: false, updated_by: me, updated_at: new Date().toISOString() }).eq('person_id', p).select('person_id')); if (c.error || !(c.data || []).length) { return no('write'); }
    await note(db, me, 'update', [{ table: 'calendar_hours', id: p, before: was, now: { is_set: false } }]);
    var one = ((await people(db, [p])) || [])[0]; return { ok: true, told: await tellPeople(db, me, [hoursTold(p, one && one.role === 'super_admin' ? 'Your working hours were taken out of the calendar.' : 'Your working hours are again those of the whole team: ' + hoursWords(TEAM_HOURS) + '.')], env) };
  }
  var from = time(b.from); var to = time(b.to); if (!from || !to || from === to) { return no('time'); } if (!cleanClock(b.clock)) { return no('clock'); }
  if (was && was.is_set !== false && was.time_zone === b.clock && time(was.from_time) === from && time(was.to_time) === to) { return { ok: true, same: true, told: 0 }; }
  var here = await people(db, [p]); if (!here) { return no('read'); } if (here.length !== 1) { return no('person'); }
  var row = { person_id: p, time_zone: b.clock, from_time: from, to_time: to, is_set: true, updated_by: me, updated_at: new Date().toISOString() };
  var w = await ask(db.from('calendar_hours').upsert(row, { onConflict: 'person_id' }).select('person_id')); if (w.error) { return no('write'); }
  await note(db, me, was ? 'update' : 'create', [{ table: 'calendar_hours', id: p, before: was, now: row }]);
  return { ok: true, told: await tellPeople(db, me, [hoursTold(p, 'Your working hours in the calendar are now ' + hoursWords(row) + '.')], env) };
}

// ---- days off ----
var DAYS_TITLE = 'Your days off in the calendar were changed'; var DAYS_AR = 'أيام أجازتك في الكالندر اتغيرت.';
var AWAY_TITLE = 'Somebody on your meeting has a day off'; var AWAY_AR = 'حد معاك في ميعاد عنده أجازة.';
function entryWords(list, n) { return list.slice(0, n).map(function (x) { var t = String(x.ev.title || 'Entry').trim(); return (t.length > 40 ? t.substring(0, 39) + '…' : t) + ' (' + dayWords(x.day) + ')'; }).join(', ') + (list.length > n ? ' and ' + (list.length - n) + ' more' : ''); }
function range(b) {
  var from = b && b.from; var to = (b && b.to) || from; if (!isDay(from) || !isDay(to)) { return no('date'); }
  return to < from ? no('end') : { ok: true, from: from, to: to };
}
// The entries still to come on those days, for the people who are off then. null = they could not be read.
async function entriesThen(db, ids, from, to, now) {
  var r = await Promise.all([pages(function () { return db.from('calendar_events').select('*').gte('event_date', addDays(from, -1)).lte('event_date', addDays(to, 1)).order('event_date').order('id'); }), ask(db.from('calendar_hours').select('person_id, time_zone, from_time, to_time, is_set').in('person_id', ids).limit(100))]);
  return r[0].error ? null : entriesOnDays(r[0].data, ids, from, to, { hours: r[1].error ? [] : r[1].data || [], zone: NEW_YORK }, now);
}
// b = { people: [ids], from, to }
export async function addDaysOff(db, who, b, env, nowMs) {
  var me = low(who && who.id); var now = Number(nowMs) || Date.now(); var ids = (Array.isArray(b && b.people) ? b.people : []).map(low).filter(function (x, i, a) { return a.indexOf(x) === i; });
  if (!ID.test(me) || !ids.length || ids.length > 60 || !ids.every(function (x) { return ID.test(x); })) { return no('bad'); } if (who.role !== 'super_admin') { return no('not_owner'); }
  var d = range(b); if (!d.ok) { return d; } var today = onClock(now, NEW_YORK).date; if (d.from < addDays(today, -BACK_DAYS) || d.to > addDays(today, AHEAD_DAYS)) { return no('far'); }
  var here = await people(db, ids); if (!here) { return no('read'); } if (here.length !== ids.length) { return no('person'); }
  var there = await pages(function () { return db.from(MARKS).select('person, day').eq('kind', 'vacation').in('person', ids).gte('day', d.from).lte('day', d.to).order('day').order('person'); }); if (there.error) { return no('read'); }
  var has = {}; there.data.forEach(function (m) { has[m.person + m.day] = true; }); var rows = []; var fresh = []; var iso = new Date(now).toISOString();
  ids.forEach(function (p) { for (var day = d.from; day <= d.to; day = addDays(day, 1)) { if (!has[p + day]) { rows.push({ person: p, day: day, kind: 'vacation', period: day, changed_by: me, changed_at: iso }); if (fresh.indexOf(p) === -1) { fresh.push(p); } } } });
  if (!rows.length) { return { ok: true, same: true, days: 0, told: 0, makers: 0 }; } if (rows.length > MOST) { return no('many'); }
  var w = await ask(db.from(MARKS).upsert(rows, { onConflict: 'person,kind,period' })); if (w.error) { return no('write'); } // all of it or nothing
  await note(db, me, 'create', fresh.map(function (p) { return { table: MARKS, id: p, now: { kind: 'vacation', days: rows.filter(function (x) { return x.person === p; }).map(function (x) { return x.day; }) } }; }));
  var on = (await entriesThen(db, fresh, d.from, d.to, now)) || []; var nameOf = function (p) { return (here.filter(function (u) { return u.id === p; })[0] || {}).name || 'Somebody'; }; var when = daysWords(d.from, d.to);
  var list = fresh.map(function (p) {
    var mine = on.filter(function (x) { return x.people.indexOf(p) !== -1 || x.ev.created_by === p; }); var said = 'You are off: ' + when + '.'; var still = function (n) { return mine.length ? 'Still in the calendar then: ' + entryWords(mine, n) + '. Open each one to move it, or to say that you cannot come.' : ''; };
    return { to: [p], say: function (by) { return { id: 'off-' + d.from, title: DAYS_TITLE, body: 'Open it to see them.\n' + DAYS_AR, inside: said + ' By ' + by + '.' + (mine.length ? ' ' + still(2) : '\n' + DAYS_AR), tag: 'calendar-off-' + d.from, url: '/?cal=off-' + d.from, subject: DAYS_TITLE, html: html([said, 'By ' + by + '.', still(30)]) }; } };
  });
  // whoever made an entry that somebody of them is on: one alert for all of it. A maker who is off now reads it in the own alert above.
  var makers = []; on.forEach(function (x) { var m = x.ev.created_by; if (m && m !== me && fresh.indexOf(m) === -1 && makers.indexOf(m) === -1) { makers.push(m); } });
  makers.forEach(function (m) {
    var made = on.filter(function (x) { return x.ev.created_by === m; }); var off = fresh.filter(function (p) { return made.some(function (x) { return x.people.indexOf(p) !== -1; }); });
    var said = names(off.map(nameOf)) + (off.length === 1 ? ' is' : ' are') + ' off: ' + when + '.';
    list.push({ to: [m], say: function (by) { return { id: 'away-' + d.from + '-' + off[0].substring(0, 8), title: AWAY_TITLE, body: 'Open it to see the day.\n' + AWAY_AR, inside: said + ' Your entries on these days: ' + entryWords(made, 2) + '. By ' + by + '.\n' + AWAY_AR, tag: 'calendar-away-' + d.from, url: '/?cal=' + made[0].day, subject: AWAY_TITLE,
      html: html([said, 'Your entries on these days: ' + entryWords(made, 30) + '.', 'They stay as they are. Move them in the Calendar if you need to.', 'By ' + by + '.']) }; } });
  });
  return { ok: true, days: rows.length, people: fresh.length, told: await tellPeople(db, me, list, env), makers: makers.length };
}
// b = { person, from, to }: these days are workdays again
export async function takeDaysOffBack(db, who, b, env) {
  var me = low(who && who.id); var p = low(b && b.person); if (!ID.test(me) || !ID.test(p)) { return no('bad'); } if (who.role !== 'super_admin') { return no('not_owner'); }
  var d = range(b); if (!d.ok) { return d; } if (addDays(d.from, 500) < d.to) { return no('far'); }
  var r = await ask(db.from(MARKS).select('*').eq('person', p).eq('kind', 'vacation').gte('day', d.from).lte('day', d.to).order('day').limit(1000)); if (r.error) { return no('read'); }
  var marks = r.data || []; if (!marks.length) { return { ok: true, same: true, days: 0, told: 0 }; } var days = marks.map(function (m) { return m.day; });
  var l = await note(db, me, 'delete', [{ table: MARKS, id: p, before: { marks: marks } }]); if (l.error) { return no('log'); } // first the log: from it the marks can be put back
  for (var k = 0; k < days.length; k += 200) { // only the days that stand in the log
    var x = await ask(db.from(MARKS).delete().eq('person', p).eq('kind', 'vacation').in('day', days.slice(k, k + 200))); if (x.error) { await note(db, me, 'update', [{ table: MARKS, id: p, now: { not_taken_away: days.slice(k) } }]); return no(k ? 'half' : 'write'); }
  }
  var said = 'You work again on these days: ' + rangesOf(marks).map(function (o) { return daysWords(o.first_day, o.last_day); }).join(', ') + '.';
  return { ok: true, days: days.length, told: await tellPeople(db, me, [{ to: [p], say: function (by) { return { id: 'off-' + d.from, title: DAYS_TITLE, body: 'Open it to see them.\n' + DAYS_AR, inside: said + ' By ' + by + '.\n' + DAYS_AR, tag: 'calendar-off-' + d.from, url: '/?cal=off-' + d.from, subject: DAYS_TITLE, html: html([said, 'By ' + by + '.']) }; } }], env) };
}

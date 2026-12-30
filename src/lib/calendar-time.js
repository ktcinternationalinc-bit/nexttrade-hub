// v55.83-ALT — how long an entry takes, who has something at the same time, and when everybody is free (Max 28 Dec 2026, calendar step 2).
// calendar_events.length_min = minutes (sql/calendar-screen.sql); empty = nobody said how long it takes. A meeting or a visit without a length
// counts as one hour, a visit to a customer as three (v55.83-AMM) and a call as half an hour when the Hub looks who is busy, and the screen says so. A task, a reminder and a deadline
// make nobody busy, unless they have a length.
// Working hours are what a super admin saved for somebody, days off are the marks of Attendance. Without them nothing is shown as off: the hours of the
// whole team (TEAM_HOURS) are listed, but they close no time in "Who is free".
// Pure: no browser, no database. SWC-safe: var + string concatenation only.
import { CLOCKS, NEW_YORK, CAIRO, bothTimes, cleanClock, clockName, clockTime, dayWords, hasTime, momentOf, onClock, otherClock, startOf } from './meeting-clock';
import { CUSTOMER_VISIT, TEAM_HOURS, cleanLength, hasLength, isCalledOff, isPostponed, lengthWords, peopleOf, saidNo } from './calendar-rules';
import { addDays } from './recurrence';

export { cleanLength, hasLength, lengthWords };
export var MIN = 60000; export var STEP = 15;
export var LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240, 480];
var ASSUMED = { meeting: 60, visit: 60, call: 30 };
var LEAST = 15;
export var DAY_FROM = '07:00'; export var DAY_TO = '22:00'; // the part of a day that is looked at for somebody who gave no working hours

export function lengthOf(ev) { return ev && hasTime(ev) ? cleanLength(ev.length_min) : 0; }
// the minutes it counts for when the Hub looks who is busy
export function busyMinutes(ev) { return !hasTime(ev) || ev.event_type === 'reminder' || ev.event_type === 'deadline' ? 0 : lengthOf(ev) || (ev.event_type === 'visit' && ev.customer_id ? CUSTOMER_VISIT : ASSUMED[ev.event_type]) || 0; }
export function endOf(ev) { return lengthOf(ev) ? startOf(ev) + lengthOf(ev) * MIN : NaN; }
// the length between two times on the same clock, over midnight too: "23:00", "01:00" → 120
export function lengthBetween(from, to) {
  var p = function (t) { var m = String(t || '').match(/^(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : NaN; }; var a = p(from); var b = p(to);
  return !isFinite(a) || !isFinite(b) || a === b ? 0 : cleanLength((b - a + 1440) % 1440);
}

// "2:00 to 3:00 PM" / "11:30 AM to 1:00 PM"
export function rangeWords(from, to, zone) {
  var a = onClock(from, zone); var b = onClock(to, zone); if (!a || !b) { return ''; }
  var x = clockTime(a.time); var y = clockTime(b.time);
  return (x.slice(-2) === y.slice(-2) && a.date === b.date ? x.slice(0, -3) : x) + ' to ' + y + (a.date !== b.date ? ' (' + b.day + ')' : '');
}
// on both clocks, `first` before the other one. date = the day that stands beside it; a clock on which it is another day says which one.
export function bothRanges(from, to, first, date) {
  var order = first === CAIRO ? [CLOCKS[1], CLOCKS[0]] : CLOCKS; var day = date || onClock(from, order[0].zone).date;
  return order.map(function (c) { var w = onClock(from, c.zone); return rangeWords(from, to, c.zone) + ' ' + c.name + (w.date !== day ? ' (' + w.day + ')' : ''); }).join(' · ');
}
// "Tue, Dec 29 · 2:00 to 3:00 PM New York · 9:00 to 10:00 PM Cairo"; without a length only when it starts
export function timeWords(ev) { return lengthOf(ev) ? bothRanges(startOf(ev), endOf(ev), NEW_YORK, ev.event_date) : bothTimes(ev); }
export function fromWords(ms, first, date) {
  var a = first === CAIRO ? CAIRO : NEW_YORK; var b = otherClock(a); var x = onClock(ms, a); var y = onClock(ms, b); if (!x) { return ''; } var d = date || x.date;
  return clockTime(x.time) + ' ' + clockName(a) + (x.date !== d ? ' (' + x.day + ')' : '') + ' · ' + clockTime(y.time) + ' ' + clockName(b) + (y.date !== d ? ' (' + y.day + ')' : '');
}

// The day an entry falls on for the person who looks: 11 PM in New York is already tomorrow in Cairo.
export function dayHere(ev, zone) { var at = startOf(ev); return isFinite(at) ? onClock(at, zone).date : ev.event_date; }

// ---- who is busy ----
// All entries that make somebody busy, once, in order: [{ ev, from, to, least, people }]. least = until when it surely lasts: without a length only the
// first quarter of an hour is sure, so a meeting at 9:15 that has no end is no CLASH with a call at 10:00, only "may still be busy".
export function busyList(events) {
  var out = [];
  (events || []).forEach(function (ev) {
    if (!ev || ev._ticket || isCalledOff(ev) || isPostponed(ev)) { return; }
    var n = busyMinutes(ev); if (!n) { return; } var at = startOf(ev); if (!isFinite(at)) { return; }
    var who = peopleOf(ev).filter(function (p) { return !saidNo(ev, p); }); if (who.length) { out.push({ ev: ev, from: at, to: at + n * MIN, least: at + (lengthOf(ev) || LEAST) * MIN, people: who, sure: !!lengthOf(ev) }); }
  });
  return out.sort(function (a, b) { return a.from - b.from; });
}
// what one person has between two moments. not = the entry that is being changed, and with it the other days of the same repeating entry
export function busyWith(list, person, from, to, not) {
  return (list || []).filter(function (x) { return x.from < to && x.to > from && x.people.indexOf(person) !== -1 && !(not && (x.ev.id === not.id || (not.series_id && x.ev.series_id === not.series_id))); });
}
// the entries of a list that surely lie over each other for somebody: { id: [ids] }
export function clashMap(list) {
  var out = {};
  for (var i = 0; i < list.length; i++) {
    for (var k = i + 1; k < list.length && list[k].from < list[i].to; k++) {
      if (list[k].from < list[i].least && list[i].people.some(function (p) { return list[k].people.indexOf(p) !== -1; })) { (out[list[i].ev.id] = out[list[i].ev.id] || []).push(list[k].ev.id); (out[list[k].ev.id] = out[list[k].ev.id] || []).push(list[i].ev.id); }
    }
  }
  return out;
}

// ---- working hours and days off ----
// around.hours = [{ person_id, time_zone, from_time, to_time, is_set }]
// around.off   = days off (the vacation of Attendance, neighbouring days joined): [{ id, person_id, first_day, last_day }]
// around.free  = the free day of a week where somebody marked one in Attendance: [{ person_id, day }]; not marked = Sunday. Weeks go from Monday to Sunday.
// Whoever gave working hours works on every day but the free one and the days off. For whoever gave none only a marked day counts, never a Sunday.
export function hoursFor(hours, person) { return (hours || []).filter(function (h) { return h && h.person_id === person && h.is_set !== false && cleanClock(h.time_zone); })[0] || null; }
export function weekDay(date) { return new Date(date + 'T12:00:00Z').getUTCDay(); }
export function offOn(off, person, date) { return (off || []).filter(function (o) { return o && o.person_id === person && o.first_day <= date && o.last_day >= date; })[0] || null; }
export function mondayOf(date) { return addDays(date, -((weekDay(date) + 6) % 7)); }
// the free day of that week that was marked in Attendance, or ''
export function markedFree(free, person, date) { var m = mondayOf(date); var f = (free || []).filter(function (x) { return x && x.person_id === person && x.day >= m && x.day <= addDays(m, 6); })[0]; return f ? f.day : ''; }
export function isFreeDay(free, person, date) { return (markedFree(free, person, date) || addDays(mondayOf(date), 6)) === date; }
export function daysWords(from, to) { return dayWords(from) + (to && to !== from ? ' to ' + dayWords(to) : ''); }
// marks of single days → [{ id, person_id, first_day, last_day }], neighbouring days of one person joined
export function rangesOf(marks) {
  var out = []; (marks || []).slice().sort(function (a, b) { return a.person < b.person ? -1 : a.person > b.person ? 1 : a.day < b.day ? -1 : 1; }).forEach(function (m) {
    var l = out[out.length - 1]; if (l && l.person_id === m.person && m.day <= addDays(l.last_day, 1)) { l.last_day = m.day; } else { out.push({ id: m.person + ' ' + m.day, person_id: m.person, first_day: m.day, last_day: m.day }); }
  });
  return out.sort(function (a, b) { return a.first_day < b.first_day ? -1 : a.first_day > b.first_day ? 1 : 0; });
}
// The entries still to come that these people are on between two days (not those they said no to): [{ ev, people, day }]. The day is the one on
// the person's own clock, when they gave hours. The screen shows it before days off are saved, the server tells whoever made them.
export function entriesOnDays(events, people, from, to, around, nowMs) {
  var today = onClock(nowMs, around.zone || NEW_YORK).date; var out = [];
  (events || []).forEach(function (ev) {
    if (!ev || ev._ticket || ev.completed || isCalledOff(ev) || isPostponed(ev)) { return; }
    var at = startOf(ev); if (isFinite(at) ? at <= nowMs : ev.event_date < today) { return; } var day = '';
    var who = peopleOf(ev).filter(function (p) {
      if (people.indexOf(p) === -1 || saidNo(ev, p)) { return false; }
      var h = isFinite(at) ? hoursFor(around.hours, p) : null; var d = h ? onClock(at, h.time_zone).date : ev.event_date; if (d < from || d > to) { return false; } day = day || d; return true;
    });
    if (who.length) { out.push({ ev: ev, people: who, day: day, at: isFinite(at) ? at : momentOf(ev.event_date, '00:00', NEW_YORK) }); }
  });
  return out.sort(function (a, b) { return a.at - b.at; });
}
// when the person works between two moments: [[from, to]], or null when they gave no hours
export function workTimes(around, person, from, to) {
  var h = hoursFor(around.hours, person); if (!h) { return null; }
  var out = []; var d = addDays(onClock(from, h.time_zone).date, -1); var last = onClock(to, h.time_zone).date;
  for (; d <= last; d = addDays(d, 1)) {
    if (isFreeDay(around.free, person, d) || offOn(around.off, person, d)) { continue; }
    var a = momentOf(d, h.from_time, h.time_zone); var b = momentOf(d, h.to_time, h.time_zone); if (b <= a) { b = momentOf(addDays(d, 1), h.to_time, h.time_zone); }
    if (a < to && b > from) { out.push([a, b]); }
  }
  return out;
}
// the days off and the marked free days as moments, on the person's own clock (or the reader's, when they gave no hours)
export function offTimes(around, person, from, to) {
  var h = hoursFor(around.hours, person); var z = h ? h.time_zone : around.zone;
  var days = (around.off || []).concat((around.free || []).map(function (x) { return { person_id: x.person_id, first_day: x.day, last_day: x.day, weekly: true }; }));
  return days.filter(function (o) { return o && o.person_id === person; }).map(function (o) { return [momentOf(o.first_day, '00:00', z), momentOf(addDays(o.last_day, 1), '00:00', z), o]; }).filter(function (x) { return x[0] < to && x[1] > from; });
}
// How one person stands from a moment on, for so many minutes: { state: free | busy | maybe | off | out, with: [busy entries], until }
// off = a day off or the marked free day of the week; out = outside the working hours they gave, or the Sunday; maybe = only because nobody said how long one of the two takes.
// around = { list (busyList), hours, off, free, zone }; sure = somebody said how long the new one takes
export function standing(around, person, from, minutes, sure, not) {
  var to = from + minutes * MIN; var end = sure ? to : from + Math.min(minutes, LEAST) * MIN; var with_ = busyWith(around.list, person, from, to, not); var day = offTimes(around, person, from, to)[0];
  if (day) { return { state: 'off', with: with_, day: day[2] }; }
  if (with_.length) { return { state: with_.some(function (x) { return x.from < end && x.least > from; }) ? 'busy' : 'maybe', with: with_, until: with_.reduce(function (m, x) { return Math.max(m, x.to); }, 0) }; }
  var work = workTimes(around, person, from, to); var h = hoursFor(around.hours, person);
  if (work && !work.some(function (w) { return w[0] <= from && w[1] >= to; })) { return { state: 'out', with: [], hours: h, free: isFreeDay(around.free, person, onClock(from, h.time_zone).date) }; }
  return { state: 'free', with: [] };
}
export function hoursWords(h) { return h ? clockTime(String(h.from_time).substring(0, 5)) + ' to ' + clockTime(String(h.to_time).substring(0, 5)) + ' ' + clockName(h.time_zone) : ''; }

// v55.83-AMN — the list of the working hours. hours = the saved ones, users = [{ id, name, role }], date = the day whose clocks count (summer time).
// Whoever has no hours of their own has those of the team; a super admin without saved hours has none and is not in the list.
// → [{ id, name, own, h, cairo: '3:00 PM to 12:00 AM', newYork: '8:00 AM to 5:00 PM' }], the reader first, then by name.
export function shownHours(hours, user) { return hoursFor(hours, user && user.id) || (!user || user.role === 'super_admin' ? null : TEAM_HOURS); }
export function hoursOnClock(h, date, zone) {
  var from = String(h.from_time).substring(0, 5); var to = String(h.to_time).substring(0, 5); var words = function (day, t) { return clockTime(onClock(momentOf(day, t, h.time_zone), zone).time); };
  return words(date, from) + ' to ' + words(to <= from ? addDays(date, 1) : date, to);
}
export function hoursList(hours, users, me, date) {
  var name = function (u) { return String(u.name || '').trim(); };
  return (users || []).map(function (u) { var h = shownHours(hours, u); return h ? { id: u.id, name: name(u), own: h !== TEAM_HOURS, h: h, cairo: hoursOnClock(h, date, CAIRO), newYork: hoursOnClock(h, date, NEW_YORK) } : null; }).filter(Boolean)
    .sort(function (a, b) { return (b.id === me) - (a.id === me) || a.name.localeCompare(b.name); });
}

function cut(ranges, a, b) { var out = []; ranges.forEach(function (r) { if (b <= r[0] || a >= r[1]) { out.push(r); return; } if (a > r[0]) { out.push([r[0], a]); } if (b < r[1]) { out.push([b, r[1]]); } }); return out; }
function meet(x, y) { var out = []; x.forEach(function (r) { y.forEach(function (s) { var a = Math.max(r[0], s[0]); var b = Math.min(r[1], s[1]); if (b > a) { out.push([a, b]); } }); }); return out; }
function up(ms) { var q = STEP * MIN; return Math.ceil(ms / q) * q; }
// When all of them are free between two moments, at least so many minutes long: [[from, to]]
export function freeBetween(around, people, from, to, minutes, nowMs, not) {
  var free = [[Math.max(from, up(Number(nowMs) || 0)), to]]; if (free[0][0] >= to) { return []; }
  (people || []).forEach(function (p) {
    var work = workTimes(around, p, from, to); if (work) { free = meet(free, work); }
    offTimes(around, p, from, to).forEach(function (o) { free = cut(free, o[0], o[1]); });
    busyWith(around.list, p, from, to, not).forEach(function (b) { free = cut(free, b.from, b.to); });
  });
  return free.map(function (r) { return [up(r[0]), r[1]]; }).filter(function (r) { return r[1] - r[0] >= (minutes || STEP) * MIN; }).sort(function (a, b) { return a[0] - b[0]; });
}
// the free hours of one day of the reader, from 7 AM to 10 PM. When everybody gave working hours: whatever these are.
export function freeOnDay(around, people, date, minutes, nowMs, not) {
  var all = people.length > 0 && people.every(function (p) { return !!hoursFor(around.hours, p); });
  return freeBetween(around, people, momentOf(date, all ? '00:00' : DAY_FROM, around.zone), all ? momentOf(addDays(date, 1), '00:00', around.zone) : momentOf(date, DAY_TO, around.zone), minutes, nowMs, not);
}
// The clocks that count for a time somebody asked for: those on which it is itself between 8 AM and 10 PM. 10 AM in Cairo is the night in New York:
// then only Cairo counts. 10 AM in New York is 5 PM in Cairo: both. On none of them: the clock it was typed on.
export function clocksFor(ms, typed) {
  var day = [NEW_YORK, CAIRO].filter(function (z) { var w = onClock(ms, z); return w && w.time >= '08:00' && w.time < '22:00'; }); return day.length ? day : [typed === CAIRO ? CAIRO : NEW_YORK];
}
// The first time from a moment on when all are free. For those who gave no working hours: only between 8 AM and 10 PM, on the clocks that count for
// the time that was asked for, so that the Hub never offers the middle of the night. typed = the clock it was typed on.
// Looks three weeks ahead; null when there is none.
export function firstFree(around, people, fromMs, minutes, nowMs, not, typed) {
  var start = Math.max(fromMs, nowMs || 0); var some = people.some(function (p) { return !hoursFor(around.hours, p); }); var z = clocksFor(fromMs, typed || around.zone); var on = function (d, t) { return z.map(function (x) { return momentOf(d, t, x); }); };
  for (var d = onClock(start, NEW_YORK).date, k = 0; k < 22; k++, d = addDays(d, 1)) {
    var a = some ? Math.max.apply(null, on(d, '08:00')) : momentOf(d, '00:00', NEW_YORK); var b = some ? Math.min.apply(null, on(d, '22:00')) : momentOf(addDays(d, 1), '00:00', NEW_YORK);
    a = Math.max(a, start); if (a >= b) { continue; }
    var r = freeBetween(around, people, a, b, minutes, nowMs, not)[0]; if (r) { return r[0]; }
  }
  return null;
}
// the times somebody can press inside a free piece: every half hour, every hour when it is long
export function startsIn(range, minutes) {
  var step = range[1] - range[0] > 5 * 60 * MIN ? 60 : 30; var out = []; var last = range[1] - minutes * MIN;
  for (var t = range[0]; t <= last && out.length < 16; t += step * MIN) { out.push(t); if (t === range[0] && (t / MIN) % step) { t -= ((t / MIN) % step) * MIN; } }
  return out;
}
// The hours in which both offices work, on one day of the reader: only from the hours people gave, and only when both offices gave some.
export function bothOffices(around, date, zone) {
  var a = momentOf(date, '00:00', zone); var b = momentOf(addDays(date, 1), '00:00', zone);
  var office = function (z) {
    var all = []; (around.hours || []).forEach(function (h) { if (h.is_set !== false && h.time_zone === z) { all = all.concat(workTimes(around, h.person_id, a, b) || []); } });
    return all.sort(function (x, y) { return x[0] - y[0]; }).reduce(function (o, r) { var l = o[o.length - 1]; if (l && r[0] <= l[1]) { l[1] = Math.max(l[1], r[1]); } else { o.push(r.slice()); } return o; }, []);
  };
  return meet(meet(office(NEW_YORK), office(CAIRO)), [[a, b]]);
}

// ---- where the entries stand on a day of the week view: side by side when they lie over each other ----
// items = [{ from, to, ... }] → the same with col (0, 1, ...) and cols (how many stand side by side)
export function sideBySide(items) {
  var list = items.slice().sort(function (a, b) { return a.from - b.from || b.to - a.to; }); var group = []; var end = 0;
  var close = function () { var n = group.reduce(function (m, x) { return Math.max(m, x.col + 1); }, 0); group.forEach(function (x) { x.cols = n; }); group = []; };
  var out = list.map(function (x) { return Object.assign({}, x); });
  out.forEach(function (x) {
    if (x.from >= end) { close(); end = 0; }
    var taken = group.filter(function (g) { return g.to > x.from; }).map(function (g) { return g.col; }); x.col = 0; while (taken.indexOf(x.col) !== -1) { x.col++; }
    group.push(x); end = Math.max(end, x.to);
  });
  close(); return out;
}

// ---- search ----
// All words must be somewhere in the title, the text, the place, the customer or the people. To come first, the nearest first; then what is over.
// A repeating entry is one line: its next day, or its last one.
export function plain(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 1632); });
}
export function searchEvents(events, words, nameOf, customerOf, today) {
  var w = plain(words).split(/\s+/).filter(Boolean); if (!w.length) { return []; }
  var hit = (events || []).filter(function (e) {
    var t = plain([e.title, e.description, e.location, e.customer_id ? customerOf(e.customer_id) : ''].concat(peopleOf(e).concat([e.created_by]).map(function (p) { return p ? nameOf(p) : ''; })).join(' \n '));
    return w.every(function (x) { return t.indexOf(x) !== -1; });
  }).sort(function (a, b) { return a.event_date < b.event_date ? -1 : a.event_date > b.event_date ? 1 : (startOf(a) || 0) - (startOf(b) || 0); });
  var come = hit.filter(function (e) { return e.event_date >= today; }); var over = hit.filter(function (e) { return e.event_date < today; }).reverse(); var seen = {};
  return come.concat(over).filter(function (e) { if (!e.series_id) { return true; } if (seen[e.series_id]) { return false; } seen[e.series_id] = true; return true; });
}

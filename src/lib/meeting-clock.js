// v55.83-ALK — the clock of a calendar entry. Max 27 Dec 2026, asked on which clock a daily 9:15 AM meeting is: "both times".
// The team works in New York and in Cairo, so every time in the calendar is shown on both clocks:
//   bothTimes(event) = "9:15 AM New York · 4:15 PM Cairo"
// calendar_events.time_zone says on which clock the time was typed. Entries from before that column do not say it: they are read as
// Cairo time, the way the Hub always read them, until the person who made the entry says which clock they meant (clockSaid = false).
// Real time zones (Intl), never a fixed number of hours: Cairo is 7 hours ahead most of the year and 6 for some weeks in spring and autumn.
// Pure: no browser, no database. SWC-safe: var + string concatenation only.

export var CAIRO = 'Africa/Cairo';
export var NEW_YORK = 'America/New_York';
export var CLOCKS = [{ zone: NEW_YORK, name: 'New York', ar: 'نيويورك' }, { zone: CAIRO, name: 'Cairo', ar: 'القاهرة' }];

export function cleanClock(v) { return v === CAIRO || v === NEW_YORK ? v : ''; }
export function clockName(zone) { return zone === NEW_YORK ? 'New York' : 'Cairo'; }
export function otherClock(zone) { return zone === NEW_YORK ? CAIRO : NEW_YORK; }
export function hasTime(ev) { return !!ev && !ev.all_day && !!timeParts(ev.event_time); }
export function clockOf(ev) { return cleanClock(ev && ev.time_zone) || CAIRO; }
export function clockSaid(ev) { return !!cleanClock(ev && ev.time_zone); }

function timeParts(t) {
  var m = String(t || '').match(/^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/);
  return m && +m[1] < 24 && +m[2] < 60 ? { h: +m[1], m: +m[2] } : null;
}
function dateParts(d) {
  var m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31 ? { y: +m[1], m: +m[2], d: +m[3] } : null;
}
function two(n) { return (n < 10 ? '0' : '') + n; }

var makers = {};
function maker(said) {
  var zone = said || CAIRO; // no clock said (an old entry) = Cairo, as everywhere: an empty clock given to the browser would stop the whole screen
  if (!makers[zone]) {
    makers[zone] = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' });
  }
  return makers[zone];
}
// what the clock on that wall says at that moment: { date: 'YYYY-MM-DD', time: 'HH:MM', day: 'Tue' }
export function onClock(ms, zone) {
  var n = Number(ms); if (!isFinite(n)) { return null; }
  var p = {}; maker(zone).formatToParts(new Date(n)).forEach(function (x) { p[x.type] = x.value; });
  return { date: p.year + '-' + two(+p.month) + '-' + two(+p.day), time: two(+p.hour % 24) + ':' + two(+p.minute), day: p.weekday,
    asUtc: Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) };
}
// the moment (milliseconds) of a day and a time on one of the two clocks; NaN when the day or the time cannot be read
export function momentOf(date, time, zone) {
  var d = dateParts(date); var t = timeParts(time);
  if (!d || !t) { return NaN; }
  var wall = Date.UTC(d.y, d.m - 1, d.d, t.h, t.m, 0);
  var ahead = function (ms) { return onClock(ms, zone).asUtc - ms; };
  var at = wall - ahead(wall);
  return wall - ahead(at); // looked at once more: the clock may have changed between the two
}
export function startOf(ev) { return hasTime(ev) ? momentOf(ev.event_date, ev.event_time, clockOf(ev)) : NaN; }

// "9:15 AM"
export function clockTime(hhmm) {
  var t = timeParts(hhmm); if (!t) { return ''; }
  return (t.h % 12 || 12) + ':' + two(t.m) + ' ' + (t.h < 12 ? 'AM' : 'PM');
}
// "Tue, Dec 29"
export function dayWords(date) {
  var d = dateParts(date); if (!d) { return ''; }
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(Date.UTC(d.y, d.m - 1, d.d, 12)));
}
// The time on both clocks, New York first. A clock on which it is another day says which one: "9:00 PM New York · 4:00 AM Cairo (Wed)".
export function timesAt(ms, date) {
  return CLOCKS.map(function (c) {
    var w = onClock(ms, c.zone); if (!w) { return ''; }
    return clockTime(w.time) + ' ' + c.name + (w.date !== date ? ' (' + w.day + ')' : '');
  }).filter(Boolean).join(' · ');
}
export function bothTimes(ev) {
  var ms = startOf(ev);
  return isFinite(ms) ? timesAt(ms, ev.event_date) : '';
}
// "Tue, Dec 29 · 9:15 AM New York · 4:15 PM Cairo", or the day alone
export function whenWords(ev) {
  var day = dayWords(ev && ev.event_date); var t = bothTimes(ev);
  return day + (t ? ' · ' + t : '');
}
// the same time on the other clock, for the form: "= 4:15 PM Cairo"
export function otherTime(date, time, zone) {
  var ms = momentOf(date, time, zone); if (!isFinite(ms)) { return ''; }
  var z = otherClock(zone); var w = onClock(ms, z);
  return clockTime(w.time) + ' ' + clockName(z) + (w.date !== date ? ' (' + w.day + ')' : '');
}

// The clock of the computer or phone the form is on. In Egypt: Cairo. Anywhere else in the world: the one of the two that is nearer.
export function hereClock(zone, nowMs) {
  var z = zone; if (!z) { try { z = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { z = ''; } }
  if (z === CAIRO || z === 'Egypt') { return CAIRO; }
  if (/^(America|US|Canada)\//.test(String(z || ''))) { return NEW_YORK; }
  try {
    var now = Number(nowMs) || Date.now(); var gap = function (a) { return Math.abs(onClock(now, z).asUtc - onClock(now, a).asUtc); };
    return gap(CAIRO) < gap(NEW_YORK) ? CAIRO : NEW_YORK;
  } catch (e2) { return NEW_YORK; }
}

// Who says which clock an old entry was typed on: the person who made it (with no maker known: the person it is given to), and the owner.
export function maySayClock(ev, me, role) {
  if (!ev || !me) { return false; }
  return role === 'super_admin' || (ev.created_by ? ev.created_by === me : ev.assigned_to === me);
}
// The entries a person still has to say the clock of, one line per repeating entry (its next day): only their own, only what is still to come.
export function clocksToSay(events, me, today) {
  var seen = {};
  return (events || []).filter(function (e) {
    return e && !e._ticket && hasTime(e) && !clockSaid(e) && e.event_date >= today && e.status !== 'cancelled' && !e.completed && maySayClock(e, me, '');
  }).sort(function (a, b) { return a.event_date < b.event_date ? -1 : a.event_date > b.event_date ? 1 : 0; }).filter(function (e) {
    var k = e.series_id || e.id; if (seen[k]) { return false; } seen[k] = true; return true;
  });
}

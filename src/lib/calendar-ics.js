// v55.83-ALV — calendar entries as a standard calendar file (.ics, RFC 5545 and 5546), for the e-mail of an invitation and for the private
// link of the phone's own calendar (Max 28 Dec 2026, calendar step 4).
//
// HOW A REPEATING ENTRY IS WRITTEN, and why. In an e-mail: ONE entry with a rule (RRULE), the days that are called off as EXDATE, and a day that
// was moved alone as one more part that says which day it stands for (RECURRENCE-ID). Not as single days: one file may only hold one entry
// (one UID), so 26 Mondays would be 26 e-mails, and they would end after half a year although the entry goes on. Its time is written on its own
// clock with that clock's changes to and from summer time beside it: written in UTC a rule would be an hour off after the clocks change.
// Everything that does not repeat is written in UTC. In the private link: single days in UTC, each for itself. That file is read again as a
// whole every time, so whatever is moved or called off is simply right at the next reading.
//
// ONE NAME PER ENTRY (UID): the id of the entry; of a repeating one the id of its first day. When "this one and all after it" makes a new
// repeating entry of the days from now on, the name goes with it (calendar_events.phone_uid), so the phone moves what it has.
// SEQUENCE: the seconds since 1 January 2026. Every later message has a higher number, without a counter that has to be kept.
// Nothing but the title, the time and the link to the entry: no text, no place, no customer, no other person's address.
// Pure: no browser, no database. SWC-safe: var + string concatenation only.
import { clockOf, hasTime, momentOf, onClock, startOf, NEW_YORK } from './meeting-clock';
import { addDays } from './recurrence';
import { isCalledOff, isPostponed, peopleOf, repeats, rhythmDay, saidNo, saidYes } from './calendar-rules';
import { rhythmFrom, HORIZON_DAYS } from './calendar-series';
import { busyMinutes, lengthOf } from './calendar-time';

export var HOST = 'hub.ktcus.com';
var BACK = 31; // the days that are over and still stand in a file
var NL = '\r\n';

// ---- the pieces ----
export function icsText(s) { return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n|\r/g, '\\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ''); }
function param(s) { return '"' + String(s == null ? '' : s).replace(/["\r\n\u0000-\u001f\u007f]/g, ' ').trim() + '"'; }
// a line is at most 75 bytes; an Arabic letter has two of them and is never cut in the middle
export function fold(line) {
  var out = ''; var n = 0;
  Array.from(String(line)).forEach(function (c) { var k = c.codePointAt(0); var b = k < 128 ? 1 : k < 2048 ? 2 : k < 65536 ? 3 : 4; if (n + b > 74) { out += NL + ' '; n = 1; } out += c; n += b; });
  return out;
}
export function utcStamp(ms) { return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); }
function dateStamp(d) { return String(d).replace(/-/g, ''); }
function wall(date, time) { return dateStamp(date) + 'T' + String(time).substring(0, 5).replace(':', '') + '00'; }
export function sequenceOf(ms) { return Math.max(0, Math.floor((ms - Date.UTC(2026, 0, 1)) / 1000)); }
export function calendarFile(method, blocks, name) {
  var head = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//KTC Hub//Calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:' + method].concat(name ? ['X-WR-CALNAME:' + icsText(name), 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'] : []);
  return blocks.reduce(function (all, b) { return all.concat(b); }, head).concat(['END:VCALENDAR']).map(fold).join(NL) + NL;
}

// ---- a clock with its changes to and from summer time ----
function ahead(ms, zone) { return onClock(ms, zone).asUtc - Math.floor(ms / 1000) * 1000; }
function shifts(zone, from, to) {
  var out = []; var day = 86400000; var was = ahead(from, zone);
  for (var t = from; t < to; t += day) {
    var next = ahead(t + day, zone); if (next === was) { continue; }
    var a = t; var b = t + day; while (b - a > 1000) { var m = Math.floor((a + b) / 2000) * 1000; if (ahead(m, zone) === was) { a = m; } else { b = m; } }
    out.push({ at: b, was: was, now: next }); was = next;
  }
  return out;
}
function offset(ms) { var m = Math.round(Math.abs(ms) / 60000); return (ms < 0 ? '-' : '+') + ('0' + Math.floor(m / 60)).slice(-2) + ('0' + m % 60).slice(-2); }
export function zoneLines(zone, from, to) {
  var all = shifts(zone, from - 400 * 86400000, to); var before = all.filter(function (x) { return x.at <= from; }).pop(); var use = (before ? [before] : []).concat(all.filter(function (x) { return x.at > from; })); var out = ['BEGIN:VTIMEZONE', 'TZID:' + zone];
  if (!before) { var o = offset(ahead(from, zone)); out.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:' + o, 'TZOFFSETTO:' + o, 'END:STANDARD'); }
  use.forEach(function (x) { var k = x.now > x.was ? 'DAYLIGHT' : 'STANDARD'; out.push('BEGIN:' + k, 'DTSTART:' + utcStamp(x.at + x.was).slice(0, -1), 'TZOFFSETFROM:' + offset(x.was), 'TZOFFSETTO:' + offset(x.now), 'END:' + k); });
  return out.concat(['END:VTIMEZONE']);
}

// ---- one entry ----
function timed(ev) { return hasTime(ev) && isFinite(startOf(ev)); }
function hhmm(ev) { return String(ev.event_time).substring(0, 5); }
// when it starts and how long it takes: a whole day, in UTC, or on its own clock (zone)
function times(ev, zone) {
  if (!timed(ev)) { return ['DTSTART;VALUE=DATE:' + dateStamp(ev.event_date)]; }
  return [zone ? 'DTSTART;TZID=' + zone + ':' + wall(ev.event_date, hhmm(ev)) : 'DTSTART:' + utcStamp(startOf(ev))].concat(lengthOf(ev) ? ['DURATION:PT' + lengthOf(ev) + 'M'] : []);
}
// o = { uid, seq, stamp, off, zone, extra: [lines], who: { mail, name, yes }, from (the Hub's own address) }
function block(ev, o) {
  return ['BEGIN:VEVENT', 'UID:' + o.uid + '@' + HOST, 'DTSTAMP:' + utcStamp(o.stamp)].concat(o.seq === undefined ? [] : ['SEQUENCE:' + o.seq], times(ev, o.zone), o.extra || [], ['SUMMARY:' + icsText(String(ev.title || 'Entry').trim().substring(0, 200)), 'URL:https://' + HOST + '/?meet=' + ev.id,
    'STATUS:' + (o.off ? 'CANCELLED' : 'CONFIRMED'), 'TRANSP:' + (busyMinutes(ev) ? 'OPAQUE' : 'TRANSPARENT')],
    o.from ? ['ORGANIZER;CN=' + param('KTC Hub') + ':mailto:' + o.from, 'ATTENDEE;CN=' + param(o.who.name || o.who.mail) + ';ROLE=REQ-PARTICIPANT;PARTSTAT=' + (o.who.yes ? 'ACCEPTED' : 'NEEDS-ACTION') + ';RSVP=FALSE:mailto:' + o.who.mail] : [], ['END:VEVENT']);
}

// ---- a repeating entry ----
// phone_uid = the name it has in the phones, when it is not its own (sql/calendar-links.sql)
function firstRow(rows) { var l = rows.slice().sort(function (a, b) { return rhythmDay(a) < rhythmDay(b) ? -1 : 1; }); return l.filter(function (r) { return r.is_series_master; })[0] || l[0]; }
export function uidOf(rows, ev) { var r = repeats(ev) && rows && rows.length ? firstRow(rows) : ev; return r.phone_uid || r.id; }
function shape(r) { return [timed(r) ? hhmm(r) : '', timed(r) ? clockOf(r) : '', lengthOf(r), r.title].join('|'); }
function slot(r) { return timed(r) ? hhmm(r) + '|' + clockOf(r) : ''; }
function most(rows, name) { var n = {}; var best = null; rows.forEach(function (r) { var k = name(r); n[k] = (n[k] || 0) + 1; if (!best || n[k] > n[name(best)]) { best = r; } }); return { row: best, n: best ? n[name(best)] : 0 }; }
// What most of its days are like: that is what the rule says, and a day that is different is written on its own. First the time, then the rest.
// sure = more than two of three days stand on that time. Then a day that is changed alone can be sent alone: the phone still knows it under this time.
// When it is not sure, the whole entry is sent, so what the phone has and what is reckoned here never drift apart.
function usual(rows) {
  var l = rows.filter(function (r) { return !isCalledOff(r); }); if (!l.length) { l = rows; } var t = most(l, slot);
  return { row: most(l.filter(function (r) { return slot(r) === slot(t.row); }), shape).row, sure: t.n * 3 > l.length * 2 };
}
export function ruleOf(ev, first, u) {
  var n = Number(ev.recurrence_interval) >= 1 ? Math.floor(Number(ev.recurrence_interval)) : 1; var d = Number(String(first).slice(8)); var by = '';
  if (ev.recurring === 'monthly') { by = ';BYMONTHDAY=' + (d <= 28 ? d : [28, 29, 30, 31].slice(0, d - 27).join(',') + ';BYSETPOS=-1'); } // the 31st is the last day of a shorter month, as in the Hub
  var end = ev.recurring_end ? ';UNTIL=' + (timed(u) ? utcStamp(momentOf(ev.recurring_end, hhmm(u), clockOf(u))) : dateStamp(ev.recurring_end)) : '';
  return 'RRULE:FREQ=' + { daily: 'DAILY', weekly: 'WEEKLY', biweekly: 'WEEKLY', monthly: 'MONTHLY' }[ev.recurring] + ';INTERVAL=' + (ev.recurring === 'biweekly' ? n * 2 : n) + by + end;
}
function dayLine(name, u, days) { var t = timed(u); return name + (t ? ';TZID=' + clockOf(u) : ';VALUE=DATE') + ':' + days.map(function (d) { return t ? wall(d, hhmm(u)) : dateStamp(d); }).join(','); }
function onIt(r, p) { return peopleOf(r).indexOf(p) !== -1 && !saidNo(r, p) && !isCalledOff(r) && !isPostponed(r); }

// The file for one person after a change. rows = all days of the entry as they are now (one day: [ev]). ev = the day somebody pressed on.
// o = { one: only that day was changed, was: that day before the change, off: it was called off, postponed, or the person was taken off it, now, who, from }
// → { method: 'REQUEST' | 'CANCEL', text, uid } or null when there is nothing to say
export function inviteFile(rows, ev, person, o) {
  var all = rows && rows.length ? rows : [ev]; var many = repeats(ev); var uid = uidOf(all, ev); var seq = sequenceOf(o.now); var who = Object.assign({ yes: saidYes(ev, person) || ev.created_by === person }, o.who);
  var put = function (r, x) { return block(r, Object.assign({ uid: uid, seq: seq, stamp: o.now, who: who, from: o.from }, x)); };
  var give = function (method, blocks) { return { method: method, uid: uid, text: calendarFile(method, blocks) }; };
  if (!many) { return o.off || onIt(ev, person) ? give(o.off ? 'CANCEL' : 'REQUEST', [put(ev, { off: !!o.off })]) : null; }
  var today = onClock(o.now, NEW_YORK).date; var now = o.one && o.was ? usual(all.map(function (r) { return r.id === ev.id ? o.was : r; })) : usual(all); var alone = !!o.one && now.sure && (!o.was || onIt(o.was, person)); if (!alone && o.one) { now = usual(all); } var u = now.row; var zone = timed(u) ? clockOf(u) : ''; var first = firstRow(all);
  var span = function (from) { return momentOf(from, '00:00', zone || NEW_YORK); };
  var clocks = function (from, to) { return zone ? [zoneLines(zone, span(from), span(to))] : []; };
  // one day of it: that day alone, with the day it stands for in the phone
  if (alone) {
    if (!o.off && !onIt(ev, person)) { return null; } var place = rhythmDay(ev); var own = timed(ev) && zone ? clockOf(ev) : '';
    return give(o.off ? 'CANCEL' : 'REQUEST', clocks(place, addDays(place, 400)).concat(own && own !== zone ? [zoneLines(own, span(ev.event_date), span(addDays(ev.event_date, 400)))] : [], [put(ev, { off: !!o.off, zone: own, extra: [dayLine('RECURRENCE-ID', u, [place])] })]));
  }
  var live = all.filter(function (r) { return onIt(r, person) && r.event_date >= addDays(today, -BACK); }).sort(function (a, b) { return rhythmDay(a) < rhythmDay(b) ? -1 : 1; });
  var coming = live.filter(function (r) { return r.event_date >= today; }); var on = all.filter(function (r) { return !isCalledOff(r) && !isPostponed(r); }).map(rhythmDay).sort().pop() || ''; var end = '';
  if (!coming.length) { return give('CANCEL', clocks(rhythmDay(first), addDays(rhythmDay(first), 400)).concat([put(Object.assign({}, u, { event_date: rhythmDay(first), id: first.id }), { off: true, zone: zone })])); }
  var by = {}; live.forEach(function (r) { by[rhythmDay(r)] = r; }); var start = rhythmDay(live[0]); var mine = Object.keys(by).sort().pop(); if (mine < on) { end = mine; } // not on the last days any more: for this person it ends with the last own day
  var stop = end || coming[coming.length - 1].recurring_end || ''; if (stop && stop > mine && stop < addDays(today, HORIZON_DAYS - 10)) { stop = mine; } // all days up to the end stand there: it ends with the last of them
  var last = all.map(rhythmDay).sort().pop(); if (stop && stop < last) { last = stop; } var rhythm = rhythmFrom(rhythmDay(first), first.recurring, Number(first.recurrence_interval) >= 1 ? Math.floor(Number(first.recurrence_interval)) : 1, last).by;
  if (rhythm[start] === undefined) { start = Object.keys(rhythm).filter(function (d) { return d >= start; }).sort()[0] || start; }
  var gone = Object.keys(rhythm).filter(function (d) { return d >= start && !by[d]; }).sort(); var more = Object.keys(by).filter(function (d) { return rhythm[d] === undefined; }).sort();
  var other = live.filter(function (r) { return r.event_date !== rhythmDay(r) || shape(r) !== shape(u); });
  var main = Object.assign({}, first, { id: coming[0].id, event_date: start, event_time: u.event_time, time_zone: u.time_zone, all_day: u.all_day, title: u.title, recurring_end: stop || null, event_type: u.event_type }, u.length_min === undefined ? {} : { length_min: u.length_min });
  var extra = [ruleOf(main, rhythmDay(first), u)].concat(gone.length ? [dayLine('EXDATE', u, gone)] : [], more.length ? [dayLine('RDATE', u, more)] : []);
  var blocks = [put(main, { zone: zone, extra: extra })].concat(other.map(function (r) { return put(r, { zone: timed(r) ? clockOf(r) : '', extra: [dayLine('RECURRENCE-ID', u, [rhythmDay(r)])] }); }));
  var zones = zone ? [zone] : []; other.forEach(function (r) { var z = timed(r) ? clockOf(r) : ''; if (z && zones.indexOf(z) === -1) { zones.push(z); } });
  return give('REQUEST', zones.map(function (z) { return zoneLines(z, momentOf(start, '00:00', z), momentOf(addDays(today, 1100), '00:00', z)); }).concat(blocks));
}

// ---- the private link: single days, each for itself, in UTC ----
export function linkFile(rows, nowMs) {
  return calendarFile('PUBLISH', rows.map(function (r) { var at = Date.parse(r.updated_at || r.created_at || ''); return block(r, { uid: 'day-' + r.id, stamp: isFinite(at) ? at : nowMs }); }), 'KTC Hub');
}

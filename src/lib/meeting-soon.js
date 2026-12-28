// v55.83-ALI — an alert 15 minutes before a meeting in the calendar. Max 27 Dec 2026: "the alert should also remind you if there's a
// meeting scheduled. Okay, you get an alert before 15 minutes before the meeting."
// Which entries ring, who gets it and what it says. The job that rings is meeting-soon-server.js, once a minute, always from the calendar
// as it is at that moment: a meeting that was moved rings before its new time, one that was called off does not ring at all.
// Pure: no browser, no database. SWC-safe: var + string concatenation only.
import { startOf, hasTime, bothTimes, dayWords, onClock, NEW_YORK } from './meeting-clock';

export var MEETING_SOON = 'meeting_soon';
export var REMINDER_NOW = 'calendar_reminder'; // a reminder somebody put in the calendar (made from a message): it rings at its own time
export function soonKind(ev) { return ev && ev.event_type === 'reminder' ? REMINDER_NOW : MEETING_SOON; }
export function isCalendarAlert(what) { return what === MEETING_SOON || what === REMINDER_NOW; }
export var SOON_MIN = 15;                 // minutes before the start
export var SOON_EARLY_MS = 30 * 1000;     // the job runs once a minute: the run nearest to 15 minutes before rings (14 and a half to 15 and a half)
export var OVER_AFTER_MS = 30 * 60 * 1000; // this long after the start an unopened alert closes by itself
export var LEADS = { meeting: SOON_MIN, reminder: 0 }; // which kinds of entries ring, and how many minutes before
export var LATE_MS = 20 * 60 * 1000; // a reminder that could not ring at its time still rings up to 20 minutes later; a meeting that started does not

var OFF = ['cancelled', 'canceled', 'postponed'];
export function isOff(ev) { return !ev || !!ev.cancelled_at || OFF.indexOf(String(ev.status || '').toLowerCase()) !== -1 || OFF.indexOf(String(ev.event_status || '').toLowerCase()) !== -1; }
export function ringsBefore(ev) { return !!ev && Object.prototype.hasOwnProperty.call(LEADS, ev.event_type) && hasTime(ev) && !isOff(ev) && !ev.completed; }

// everybody invited, each once, without those who declined
export function invited(ev) {
  var out = []; var no = Array.isArray(ev && ev.declined_by) ? ev.declined_by : [];
  (Array.isArray(ev && ev.attendees) ? ev.attendees : []).concat([ev && ev.assigned_to]).forEach(function (id) { if (id && out.indexOf(id) === -1 && no.indexOf(id) === -1) { out.push(id); } });
  return out;
}
// what is due now. A meeting made less than 15 minutes before its start rings at once; one that has started does not ring any more.
export function dueNow(events, nowMs) {
  return (events || []).filter(function (ev) {
    if (!ringsBefore(ev)) { return false; }
    var left = startOf(ev) - nowMs;
    return left > (ev.event_type === 'reminder' ? -LATE_MS : 0) && left <= LEADS[ev.event_type] * 60000 + SOON_EARLY_MS;
  });
}
// the days to look at: today in New York and in Cairo are at most one day apart
export function daysToLook(nowMs) { return [onClock(nowMs - 86400000, NEW_YORK).date, onClock(nowMs + 86400000, NEW_YORK).date]; }

// One name for "this person, this meeting, this start": a moved meeting has another start, so it rings again.
export function soonId(ev) { return String(ev.id).toLowerCase() + ':' + Math.round(startOf(ev) / 60000); }
export function soonMark(ev, person) { return 'meet:' + soonId(ev) + ':' + String(person).toLowerCase(); }

function minutesLeft(ev, nowMs) { return Math.max(1, Math.round((startOf(ev) - nowMs) / 60000)); }
export function soonPush(ev, names, nowMs) {
  if (soonKind(ev) === REMINDER_NOW) {
    return { kind: REMINDER_NOW, id: soonId(ev), title: 'KTC Hub · Reminder: ' + String(ev.title || 'Reminder').trim().substring(0, 90), body: bothTimes(ev) + '\nتذكير في ميعاده.',
      tag: 'meet-' + ev.id, urgent: true, url: '/?meet=' + String(ev.id).toLowerCase() };
  }
  var n = minutesLeft(ev, nowMs); var left = Math.ceil((startOf(ev) - nowMs) / 1000);
  var who = (names || []).filter(Boolean); var withWho = who.slice(0, 3).join(', ') + (who.length > 3 ? ' and ' + (who.length - 3) + ' more' : '');
  return { kind: MEETING_SOON, id: soonId(ev), title: 'KTC Hub · Meeting in ' + n + (n === 1 ? ' minute: ' : ' minutes: ') + String(ev.title || 'Meeting').trim().substring(0, 70),
    body: bothTimes(ev) + (withWho ? '\nWith ' + withWho + '.' : '') + '\nعندك اجتماع بعد ' + n + ' دقيقة.',
    tag: 'meet-' + ev.id, urgent: true, good_for: Math.max(60, left), url: '/?meet=' + String(ev.id).toLowerCase() };
}
// The headline in the Hub's box, where the minutes go on: "Meeting in 6 minutes: ...", then "Meeting started: ..."
export function startOfAlert(a) { var m = String((a && a.subject) || '').match(/^MEET:[0-9a-f-]{36}:(\d{6,10})$/); return m ? Number(m[1]) * 60000 : 0; }
export function soonTitle(a, nowMs) {
  var at = startOfAlert(a); var t = String((a && a.title) || '').replace(/^KTC Hub · /, ''); if (!at) { return t; }
  var left = Math.round((at - nowMs) / 60000);
  return t.replace(/^Meeting in \d+ minutes?: /, left >= 1 ? 'Meeting in ' + left + (left === 1 ? ' minute: ' : ' minutes: ') : 'Meeting started: ');
}

// Is such an alert finished without being opened? ev = the entry as it is now (null = it is no longer there). '' = no, else the words.
export function soonOver(ev, person, startMs, nowMs) {
  if (ev && ev.event_type === 'reminder') {
    if (isOff(ev)) { return 'Closed: the reminder was called off'; }
    if (ev.completed) { return 'Closed: the reminder is done'; }
    if (Math.abs(startOf(ev) - startMs) > 60000 || !hasTime(ev)) { return 'Closed: the reminder was moved'; }
    return invited(ev).indexOf(person) === -1 ? 'Closed: this reminder is not for you any more' : ''; // it waits until it is opened or done
  }
  if (!ev) { return 'Closed: it was taken out of the calendar'; }
  if (isOff(ev)) { return 'Closed: the meeting was called off'; }
  if (Math.abs(startOf(ev) - startMs) > 60000 || !hasTime(ev)) { return 'Closed: the meeting was moved'; }
  if (invited(ev).indexOf(person) === -1) { return 'Closed: you are not coming to this meeting'; }
  return nowMs > startMs + OVER_AFTER_MS ? 'Closed: the meeting has started' : '';
}

function safe(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
// The e-mail about an entry (the evening before, that morning, 30 minutes before): the words from the entry as it is now, or { skip: why }.
export function eventMail(ev, person, type, nowMs) {
  if (isOff(ev)) { return { skip: 'the entry was called off' }; }
  if (Array.isArray(ev.declined_by) && ev.declined_by.indexOf(person) !== -1) { return { skip: 'this person declined' }; }
  var at = bothTimes(ev);
  if (type === '30min_before' && at && startOf(ev) < nowMs) { return { skip: 'it has started' }; }
  return { subject: 'Upcoming: ' + (ev.title || 'Event'), body: '<p>Reminder: <strong>' + safe(ev.title || 'Event') + '</strong> on <strong>' + dayWords(ev.event_date) + '</strong>' + (at ? ' at <strong>' + at + '</strong>' : '') + '</p>' };
}

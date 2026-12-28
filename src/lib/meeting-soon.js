// v55.83-ALK — an alert 15 minutes before a meeting in the calendar. Max 27 Dec 2026: "the alert should also remind you if there's a
// meeting scheduled. Okay, you get an alert before 15 minutes before the meeting."
// Which entries ring, who gets it and what it says. The job that rings is meeting-soon-server.js, once a minute, always from the calendar
// as it is at that moment: a meeting that was moved rings before its new time, one that was called off does not ring at all.
// v55.83-ALM — Max 28 Dec 2026: "Reminders also need pop 15 minutes before scheduled". So a reminder rings 15 minutes before AND at its own time
// (not the second time when it is done). Calls and visits ring 15 minutes before like a meeting, once somebody said which clock their time is on:
// the old ones got 9:00 by themselves and would ring in the night.
// Pure: no browser, no database. SWC-safe: var + string concatenation only.
import { startOf, hasTime, bothTimes, clockSaid, dayWords, onClock, NEW_YORK, CAIRO } from './meeting-clock';

export var MEETING_SOON = 'meeting_soon';
export var REMINDER_NOW = 'calendar_reminder'; // a reminder in the calendar
export function soonKind(ev) { return ev && ev.event_type === 'reminder' ? REMINDER_NOW : MEETING_SOON; }
export function isCalendarAlert(what) { return what === MEETING_SOON || what === REMINDER_NOW; }
export var SOON_MIN = 15;                 // minutes before the start
export var SOON_EARLY_MS = 30 * 1000;     // the job runs once a minute: the run nearest to 15 minutes before rings (14 and a half to 15 and a half)
export var OVER_AFTER_MS = 30 * 60 * 1000; // this long after the start an unopened alert closes by itself
export var LEADS = { meeting: SOON_MIN, call: SOON_MIN, visit: SOON_MIN, reminder: SOON_MIN }; // which kinds of entries ring, and how many minutes before
export var EARLY_LAST_MIN = 5; // a reminder set for less than 5 minutes from now rings only at its time
export var LATE_MS = 20 * 60 * 1000; // a reminder that could not ring at its time still rings up to 20 minutes later; a meeting that started does not

var OFF = ['cancelled', 'canceled', 'postponed'];
export function isOff(ev) { return !ev || !!ev.cancelled_at || OFF.indexOf(String(ev.status || '').toLowerCase()) !== -1 || OFF.indexOf(String(ev.event_status || '').toLowerCase()) !== -1; }
export function ringsBefore(ev) { return !!ev && Object.prototype.hasOwnProperty.call(LEADS, ev.event_type) && hasTime(ev) && !isOff(ev) && !ev.completed && ((ev.event_type !== 'call' && ev.event_type !== 'visit') || clockSaid(ev)); }

// everybody invited, each once, without those who declined
export function invited(ev) {
  var out = []; var no = Array.isArray(ev && ev.declined_by) ? ev.declined_by : [];
  (Array.isArray(ev && ev.attendees) ? ev.attendees : []).concat([ev && ev.assigned_to]).forEach(function (id) { if (id && out.indexOf(id) === -1 && no.indexOf(id) === -1) { out.push(id); } });
  return out;
}
// what is due now. A meeting made less than 15 minutes before its start rings at once; one that has started does not ring any more.
// Which ring is it now? 'early' = 15 minutes before, 'time' = a reminder at its own time, '' = none.
export function ringOf(ev, nowMs) {
  if (!ringsBefore(ev)) { return ''; }
  var left = startOf(ev) - nowMs; var early = left <= LEADS[ev.event_type] * 60000 + SOON_EARLY_MS;
  if (ev.event_type !== 'reminder') { return left > 0 && early ? 'early' : ''; }
  return left > -LATE_MS && left <= SOON_EARLY_MS ? 'time' : left > EARLY_LAST_MIN * 60000 && early ? 'early' : '';
}
export function dueNow(events, nowMs) { return (events || []).filter(function (ev) { return !!ringOf(ev, nowMs); }); }
// the days to look at: today in New York and in Cairo are at most one day apart
export function daysToLook(nowMs) { return [onClock(nowMs - 86400000, NEW_YORK).date, onClock(nowMs + 86400000, NEW_YORK).date]; }

// One name for "this person, this meeting, this start": a moved meeting has another start, so it rings again.
export function soonId(ev) { return String(ev.id).toLowerCase() + ':' + Math.round(startOf(ev) / 60000); }
export function soonMark(ev, person, ring) { return 'meet:' + soonId(ev) + (ring === 'early' && ev.event_type === 'reminder' ? ':early' : '') + ':' + String(person).toLowerCase(); }

function minutesLeft(ev, nowMs) { return Math.max(1, Math.round((startOf(ev) - nowMs) / 60000)); }
export function soonPush(ev, names, nowMs) {
  var title = String(ev.title || '').trim(); var n = minutesLeft(ev, nowMs); var left = Math.ceil((startOf(ev) - nowMs) / 1000); var inMin = ' in ' + n + (n === 1 ? ' minute' : ' minutes');
  if (soonKind(ev) === REMINDER_NOW && ringOf(ev, nowMs) === 'early') {
    return { kind: REMINDER_NOW, id: soonId(ev), title: 'KTC Hub · Reminder' + inMin + ': ' + (title || 'Reminder').substring(0, 70), body: bothTimes(ev) + '\nتذكير بعد ' + n + ' دقيقة.',
      tag: 'meet-' + ev.id, urgent: true, good_for: Math.max(60, left), url: '/?meet=' + String(ev.id).toLowerCase() };
  }
  if (soonKind(ev) === REMINDER_NOW) {
    return { kind: REMINDER_NOW, id: soonId(ev), title: 'KTC Hub · Reminder: ' + (title || 'Reminder').substring(0, 90), body: bothTimes(ev) + '\nتذكير في ميعاده.',
      tag: 'meet-' + ev.id, urgent: true, url: '/?meet=' + String(ev.id).toLowerCase() };
  }
  var who = (names || []).filter(Boolean); var withWho = who.slice(0, 3).join(', ') + (who.length > 3 ? ' and ' + (who.length - 3) + ' more' : '');
  var kind = ev.event_type === 'call' ? ['Call', 'مكالمة'] : ev.event_type === 'visit' ? ['Visit', 'زيارة'] : ['Meeting', 'اجتماع']; var isMeeting = kind[0] === 'Meeting';
  var body = bothTimes(ev) + (withWho ? '\nWith ' + withWho + '.' : '') + '\nعندك ' + kind[1] + ' بعد ' + n + ' دقيقة.';
  // the title of a call or a visit names the customer: it is read in the Hub, never on a locked phone (only the title of a meeting may stand there)
  return { kind: MEETING_SOON, id: soonId(ev), title: 'KTC Hub · ' + kind[0] + inMin + (isMeeting ? ': ' + (title || 'Meeting').substring(0, 70) : ''),
    body: body, inside: isMeeting ? undefined : (title ? title.substring(0, 120) + '\n' : '') + body,
    tag: 'meet-' + ev.id, urgent: true, good_for: Math.max(60, left), url: '/?meet=' + String(ev.id).toLowerCase() };
}
// The headline in the Hub's box, where the minutes go on: "Meeting in 6 minutes: ...", then "Meeting started: ..."
export function startOfAlert(a) { var m = String((a && a.subject) || '').match(/^MEET:[0-9a-f-]{36}:(\d{6,10})$/); return m ? Number(m[1]) * 60000 : 0; }
export function soonTitle(a, nowMs) {
  var at = startOfAlert(a); var t = String((a && a.title) || '').replace(/^KTC Hub · /, ''); if (!at) { return t; }
  var left = Math.round((at - nowMs) / 60000);
  return t.replace(/^(Meeting|Call|Visit|Reminder) in \d+ minutes?(?=:|$)/, function (all, kind) { return left >= 1 ? kind + ' in ' + left + (left === 1 ? ' minute' : ' minutes') : kind === 'Reminder' ? 'Reminder' : kind + ' started'; });
}
// The ring 15 minutes before of a reminder: it goes when the time has come, because then the reminder rings itself.
export function isEarlyReminder(a) { return !!a && a.what === REMINDER_NOW && /Reminder in \d+ minute/.test(String(a.title || '')); }
export function earlyOver(a, nowMs) { return isEarlyReminder(a) && startOfAlert(a) && nowMs >= startOfAlert(a) - SOON_EARLY_MS ? 'Closed: the time has come' : ''; }

// Is such an alert finished without being opened? ev = the entry as it is now (null = it is no longer there). '' = no, else the words.
export function soonOver(ev, person, startMs, nowMs) {
  if (ev && ev.event_type === 'reminder') {
    if (isOff(ev)) { return 'Closed: the reminder was called off'; }
    if (ev.completed) { return 'Closed: the reminder is done'; }
    if (Math.abs(startOf(ev) - startMs) > 60000 || !hasTime(ev)) { return 'Closed: the reminder was moved'; }
    return invited(ev).indexOf(person) === -1 ? 'Closed: this reminder is not for you any more' : ''; // it waits until it is opened or done
  }
  if (!ev) { return 'Closed: it was taken out of the calendar'; }
  var what = ev.event_type === 'call' || ev.event_type === 'visit' ? ev.event_type : 'meeting';
  if (isOff(ev)) { return 'Closed: the ' + what + ' was called off'; }
  if (ev.completed && what !== 'meeting') { return 'Closed: the ' + what + ' is done'; }
  if (Math.abs(startOf(ev) - startMs) > 60000 || !hasTime(ev)) { return 'Closed: the ' + what + ' was moved'; }
  if (invited(ev).indexOf(person) === -1) { return what === 'meeting' ? 'Closed: you are not coming to this meeting' : 'Closed: you are not on this ' + what; }
  return nowMs > startMs + OVER_AFTER_MS ? 'Closed: the ' + what + ' has started' : '';
}

// Which of the three e-mails (the evening before, that morning, 30 minutes before) an entry gets. One that repeats gets ONE a day: 30 minutes
// before, or that morning when it has no time. (28 Dec 2026: of 174 reminder e-mails in 30 days, 167 were about entries that repeat.)
export function wantedReminder(ev, type) {
  if (!ev || type === 'custom' || !ev.series_id || !ev.recurring || ev.recurring === 'none') { return true; }
  return ev.event_time && !ev.all_day ? type === '30min_before' : type === 'day_of';
}
// An e-mail that waits was planned for the day and the time the entry had then. Is that still so?
function stillPlanned(ev, type, at) {
  if (!isFinite(at)) { return true; }
  if (type === '30min_before') { return !hasTime(ev) || Math.abs(startOf(ev) - 30 * 60000 - at) < 120000; }
  if (type !== 'day_before' && type !== 'day_of') { return true; }
  var day = type === 'day_of' ? at : at + 86400000;
  return [NEW_YORK, CAIRO].some(function (z) { return onClock(day, z).date === ev.event_date; });
}

function safe(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
// The e-mail about an entry (the evening before, that morning, 30 minutes before): the words from the entry as it is now, or { skip: why }.
// v55.83-ALM — also skipped: the entry was moved (its new day has e-mails of its own), the person is no longer on it, or it repeats and this is not its one e-mail.
export function eventMail(ev, person, type, nowMs, plannedAt) {
  if (isOff(ev)) { return { skip: 'the entry was called off' }; }
  if (Array.isArray(ev.declined_by) && ev.declined_by.indexOf(person) !== -1) { return { skip: 'this person declined' }; }
  if (person && Array.isArray(ev.attendees) && ev.attendees.length && ev.assigned_to !== person && ev.attendees.indexOf(person) === -1) { return { skip: 'this person is no longer on it' }; }
  if (ev.completed) { return { skip: 'it is done' }; }
  if (!wantedReminder(ev, type)) { return { skip: 'one e-mail a day for an entry that repeats' }; }
  if (plannedAt && !stillPlanned(ev, type, Date.parse(plannedAt))) { return { skip: 'the entry was moved' }; }
  var at = bothTimes(ev);
  if (type === '30min_before' && at && startOf(ev) < nowMs) { return { skip: 'it has started' }; }
  return { subject: 'Upcoming: ' + (ev.title || 'Event'), body: '<p>Reminder: <strong>' + safe(ev.title || 'Event') + '</strong> on <strong>' + dayWords(ev.event_date) + '</strong>' + (at ? ' at <strong>' + at + '</strong>' : '') + '</p>' };
}

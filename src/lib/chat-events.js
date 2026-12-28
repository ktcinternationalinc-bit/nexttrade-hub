// A reminder or a meeting in the calendar, made from a message (Max, 27 Dec 2026: "add reminder to calendar, or create meeting in calendar ...
// right from that message"). The words and the small rules of it, for the screens and the server. Nothing here reads or writes anything.
import { cleanDay } from './chat-tickets';
import { cleanClock, momentOf, startOf, bothTimes, dayWords } from './meeting-clock';
import { isOff } from './meeting-soon';

export var EVENT_KINDS = ['meeting', 'reminder'];
export var EVENT_TITLE_MAX = 200;
export var EVENT_TEXT_MAX = 4000;
export var EVENT_PLACE_MAX = 300;
export var EVENT_PEOPLE_MAX = 40;
export var FIRST_TIME = '09:00'; // a reminder stands at 9 in the morning until another time is chosen

function low(v) { return String(v || '').toLowerCase(); }
export function kindWord(what) { return what === 'reminder' ? 'Reminder' : 'Meeting'; }

// What stands in the form when it opens. A meeting: everybody in the conversation, the day and the time are chosen. A reminder: only me.
export function firstPeople(what, people, me) {
  if (what === 'reminder') { return [low(me)]; }
  var out = [low(me)]; (people || []).forEach(function (p) { var v = low(p); if (v && out.indexOf(v) === -1) { out.push(v); } });
  return out;
}
// one field "where, or the link": an address of the internet is the link to join, anything else is the place
export function placeOrLink(v) {
  var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return /^https?:\/\/\S+$/i.test(s) ? { place: '', link: s } : { place: s, link: '' };
}
// Is it complete? '' = yes; else what is missing, in a few words, for under the button.
export function eventMissing(f, nowMs) {
  if (!String(f.title || '').trim()) { return 'Type a title.'; }
  if (!cleanDay(f.date)) { return 'Choose the day.'; }
  if (!f.time) { return 'Choose the time.'; }
  if (!cleanClock(f.clock)) { return 'Choose the clock.'; }
  var at = momentOf(f.date, f.time, f.clock);
  if (!isFinite(at)) { return 'Choose the time.'; }
  if (at <= nowMs) { return 'That time has passed already.'; }
  return (f.people || []).length ? '' : 'Choose who it is for.';
}

// How it stands now. e = { state: 'here' | 'gone', off, done, date, time, zone }: gone = taken out of the calendar
export function eventState(e, nowMs) {
  if (!e || e.state === 'gone') { return 'gone'; }
  if (e.off) { return 'off'; }
  if (e.done) { return 'done'; }
  return startOf(rowOf(e)) > nowMs ? 'on' : 'past';
}
export function rowOf(e) { return { event_date: e.date, event_time: e.time, time_zone: e.zone, all_day: e.all_day === true }; }
export function eventBlock(e, nowMs) {
  var s = eventState(e, nowMs); var w = kindWord(e.what);
  return { on: { label: w, tone: 'blue' }, off: { label: w + ' called off', tone: 'red' }, done: { label: w + ' done', tone: 'green' }, past: { label: w, tone: 'grey' }, gone: { label: w + ' taken out', tone: 'grey' } }[s];
}
// "Tue, Dec 29 · 9:15 AM New York · 4:15 PM Cairo"
export function eventWhen(e) { if (!e || e.state === 'gone') { return ''; } var t = bothTimes(rowOf(e)); return dayWords(e.date) + (t ? ' · ' + t : ''); }

export function eventsOf(events, lineId) { return (events || []).filter(function (e) { return e && Number(e.line) === Number(lineId); }); }
// may another one be made of this message? A message has one meeting at a time, and each person one reminder of it at a time
export function mayMakeEvent(events, lineId, what, me, nowMs) {
  return !eventsOf(events, lineId).some(function (e) { return e.what === what && (what === 'meeting' || e.made_by === low(me)) && eventState(e, nowMs) === 'on'; });
}
// a calendar entry as the screens may know it. row undefined = it was taken out of the calendar
export function shownEvent(link, row) {
  var out = { line: Number(link.line_id), id: low(link.event_id), what: link.what, made_by: low(link.made_by), state: row ? 'here' : 'gone' };
  if (!row) { return out; }
  var no = (row.declined_by || []).map(low);
  out.date = row.event_date; out.time = row.event_time || null; out.zone = cleanClock(row.time_zone) || null; out.all_day = row.all_day === true;
  out.off = isOff(row); out.done = row.completed === true; out.no = no;
  out.people = (row.attendees || []).concat([row.assigned_to]).filter(Boolean).map(low).filter(function (p, i, a) { return a.indexOf(p) === i; });
  return out;
}
// the small line in the conversation
export function eventWords(kind) { return kind === 'meeting_made' ? 'put a meeting in the calendar' : ''; }

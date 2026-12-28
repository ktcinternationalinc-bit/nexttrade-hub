// v55.83-ALU — meetings with a result (Max 28 Dec 2026, step 3 of the calendar plan he approved). What waits for an answer, what is over and
// nobody said if it took place, how an entry with a customer ended, and the numbers per person and week. Everything is worked out from the
// calendar entries themselves; nothing is kept a second time. Used by Home, the Calendar, the box of a meeting, the page of a customer and the
// server. Pure: no browser, no database. SWC-safe: var + string concatenation only.
import { startOf, clockOf, momentOf, onClock, NEW_YORK } from './meeting-clock';
import { MIN, lengthOf, mondayOf } from './calendar-time';
import { addDays } from './recurrence';
import { ASKED_KINDS, peopleOf, saidNo, isCalledOff, isPostponed, isNotHeld, isHiddenDay, waitsForMe, otherTimeOf, hasAnswers } from './calendar-rules';

export var RESULTS_FROM = '2026-12-29'; // what was over before this day is not asked about any more
export var RESULTS_BACK = 14;           // days: after two weeks the question goes away by itself
export var NO_LENGTH = 60;              // minutes, when nobody said how long it takes

// The moment it is over. Without a time: when its day ends on the clock of the entry.
export function overAt(ev) { var at = startOf(ev); return isFinite(at) ? at + (lengthOf(ev) || NO_LENGTH) * MIN : momentOf(addDays(ev.event_date, 1), '00:00', clockOf(ev)); }
export function isOver(ev, nowMs) { var at = overAt(ev); return isFinite(at) && at <= nowMs; }
function withSomebody(ev) { var all = peopleOf(ev); return !!ev.customer_id || all.length > 1 || (all.length === 1 && !!ev.created_by && all[0] !== ev.created_by); }

// Did it take place? Asked about a meeting, a visit or a call with people or a customer that is over and that nobody marked. Not a task or a reminder.
export function needsResult(ev, nowMs) {
  return !!ev && ASKED_KINDS.indexOf(ev.event_type) !== -1 && !ev.completed && !isNotHeld(ev) && !isCalledOff(ev) && !isPostponed(ev) && withSomebody(ev) && isOver(ev, nowMs)
    && ev.event_date >= RESULTS_FROM && ev.event_date >= addDays(onClock(nowMs, NEW_YORK).date, -RESULTS_BACK);
}
// The person who made it and the first person on it are asked; one answer is enough for both.
export function saysResult(ev, me) { return !!ev && !!me && (ev.created_by === me || (ev.assigned_to === me && !saidNo(ev, me))); }
function byStart(a, b) { var x = startOf(a), y = startOf(b); return a.event_date < b.event_date ? -1 : a.event_date > b.event_date ? 1 : (isFinite(x) ? x : 0) - (isFinite(y) ? y : 0); }
export function resultsFor(events, me, nowMs) { return (events || []).filter(function (e) { return e && hasAnswers(e) && saysResult(e, me) && needsResult(e, nowMs); }).sort(byStart).reverse(); }

// What waits for my Yes or No. A repeating entry stands here once, with its first day that has no answer.
export function asksFor(events, me, nowMs) {
  var seen = {};
  return (events || []).filter(function (e) { return waitsForMe(e, me, nowMs); }).sort(byStart).filter(function (e) { if (!e.series_id) { return true; } if (seen[e.series_id]) { return false; } seen[e.series_id] = true; return true; });
}
// Who asks for another time, for the person who made the entry and the first person on it: [{ ev, person, time }]. The same wish for all days once.
export function timesFor(events, me, nowMs) {
  var out = []; var seen = {};
  (events || []).filter(function (e) { return e && e.other_times && saysResult(e, me) && !isCalledOff(e) && !isPostponed(e) && !e.completed && !isOver(e, nowMs); }).sort(byStart).forEach(function (e) {
    peopleOf(e).forEach(function (p) {
      var t = otherTimeOf(e, p); if (!t || p === me || saidNo(e, p)) { return; }
      var k = t.scope === 'following' && e.series_id ? e.series_id + '|' + p + '|' + t.date + '|' + t.time : e.id + '|' + p; if (seen[k]) { return; } seen[k] = true; out.push({ ev: e, person: p, time: t });
    });
  });
  return out;
}

// How it ended, in one word and a colour: for the page of a customer and the boxes.
export function resultOf(ev, nowMs) {
  if (isCalledOff(ev)) { return { key: 'off', label: 'Called off', tone: 'red' }; }
  if (ev.completed) { return { key: 'held', label: ev.event_type === 'call' ? 'Done' : 'Held', tone: 'green' }; }
  if (isNotHeld(ev)) { return { key: 'not', label: 'Did not take place', tone: 'red' }; }
  if (isPostponed(ev)) { return { key: 'late', label: 'Postponed', tone: 'amber' }; }
  return isOver(ev, nowMs) ? { key: 'open', label: 'No result yet', tone: 'amber' } : { key: 'plan', label: 'Planned', tone: 'blue' };
}
// The meetings, visits and calls with one customer: { next: what is to come (a repeating one once), past: what was, the newest first }.
export function customerEntries(rows, nowMs) {
  var all = (rows || []).filter(function (e) { return e && ASKED_KINDS.indexOf(e.event_type) !== -1 && !isHiddenDay(e); }).sort(byStart); var seen = {};
  var past = all.filter(function (e) { return e.completed || isNotHeld(e) || isOver(e, nowMs); }).reverse();
  var next = all.filter(function (e) { return past.indexOf(e) === -1; }).filter(function (e) { if (!e.series_id || isCalledOff(e)) { return true; } if (seen[e.series_id]) { return false; } seen[e.series_id] = true; return true; });
  return { next: next, past: past };
}

// ---- the numbers (read only; no grade is changed by them) ----
// When was it put into the calendar: 'before' = on an earlier day, 'same' = on that day, 'later' = after it. By the clock of the entry.
export function enteredWhen(ev) { var at = Date.parse((ev && ev.created_at) || ''); if (!isFinite(at)) { return ''; } var d = onClock(at, clockOf(ev)).date; return d < ev.event_date ? 'before' : d === ev.event_date ? 'same' : 'later'; }
// The meetings and visits with a customer that took place in one week (Monday to Sunday), for everybody who was on them:
// [{ person, meetings, visits, before, same, later, list }], the most first.
export function customerWork(events, day) {
  var from = mondayOf(day); var to = addDays(from, 6); var by = {};
  (events || []).forEach(function (e) {
    if (!e || !e.customer_id || !e.completed || isCalledOff(e) || (e.event_type !== 'meeting' && e.event_type !== 'visit') || e.event_date < from || e.event_date > to) { return; }
    peopleOf(e).filter(function (p) { return !saidNo(e, p); }).forEach(function (p) {
      var r = by[p] || (by[p] = { person: p, meetings: 0, visits: 0, before: 0, same: 0, later: 0, list: [] }); r[e.event_type === 'meeting' ? 'meetings' : 'visits']++; var w = enteredWhen(e); if (w) { r[w]++; } r.list.push(e);
    });
  });
  return Object.keys(by).map(function (p) { by[p].list.sort(byStart); return by[p]; }).sort(function (a, b) { return b.list.length - a.list.length || (a.person < b.person ? -1 : 1); });
}

// ---- the one reminder to somebody who did not answer ----
var HOUR = 60 * MIN; export var REMIND_BEFORE = 24 * HOUR; export var REMIND_LAST = 20 * HOUR; export var REMIND_AFTER = 6 * HOUR;
// A day before it starts, and not when they were asked less than six hours ago.
export function remindsNow(ev, nowMs) { var at = startOf(ev); var asked = Math.max(Date.parse(ev.created_at || '') || 0, Date.parse(ev.updated_at || '') || 0); return isFinite(at) && at - nowMs <= REMIND_BEFORE && at - nowMs > REMIND_LAST && nowMs - asked >= REMIND_AFTER; }
// One name for "this person, this question": a repeating entry once for all its days; an entry with a new time is a new question.
export function askMark(ev, person) { return 'ask:' + String(ev.series_id || ev.id).toLowerCase() + (ev.series_id ? '' : ':' + Math.round(startOf(ev) / MIN)) + ':' + String(person).toLowerCase(); }

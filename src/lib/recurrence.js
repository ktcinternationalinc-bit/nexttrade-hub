// ============================================================
// src/lib/recurrence.js
// Pure recurrence math + reminder-time computation.
// No Supabase, no React, no side effects — so the tests can
// call these functions directly with synthetic inputs.
//
// Calendar date strings everywhere are 'YYYY-MM-DD'.
// Times are 'HH:mm' or 'HH:mm:ss'.
// ============================================================
import { wantedReminder } from './meeting-soon';
import { CAIRO, cleanClock, momentOf } from './meeting-clock'; // v55.83-ALK: real time zones, summer time included

// ------------------------------------------------------------
// Date helpers
// ------------------------------------------------------------

// Parse 'YYYY-MM-DD' into numeric { y, m, d } — no Date object involved
// so we sidestep timezone-at-midnight ambiguity.
export function parseDateStr(s) {
  if (!s || typeof s !== 'string') return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return { y: +m[1], m: +m[2], d: +m[3] };
}

export function formatDateStr(y, m, d) {
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  return y + '-' + mm + '-' + dd;
}

export function daysInMonth(y, m) {
  // m is 1-indexed (1=Jan, 12=Dec)
  return new Date(y, m, 0).getDate();
}

export function addDays(dateStr, n) {
  const p = parseDateStr(dateStr);
  if (!p) return null;
  // Use UTC Date arithmetic so we don't pick up timezone DST nonsense
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return formatDateStr(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

// Add N months, clamping the day to the last day of the target month.
// Example: addMonthsClamp('2026-01-31', 1) = '2026-02-28' (not 2026-03-03).
//          addMonthsClamp('2024-01-31', 1) = '2024-02-29' (leap year).
export function addMonthsClamp(dateStr, n) {
  const p = parseDateStr(dateStr);
  if (!p) return null;
  const totalMonths = (p.y * 12 + (p.m - 1)) + n;
  const ny = Math.floor(totalMonths / 12);
  const nm = (totalMonths % 12) + 1;
  const maxDay = daysInMonth(ny, nm);
  const nd = Math.min(p.d, maxDay);
  return formatDateStr(ny, nm, nd);
}

// Compare two 'YYYY-MM-DD' strings lexicographically — works correctly because
// the format is ISO-8601 zero-padded. Returns -1, 0, or 1.
export function cmpDate(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

// ------------------------------------------------------------
// Recurrence core
// ------------------------------------------------------------

// Valid patterns. 'custom' is reserved for future per-day-of-week rules.
export const VALID_PATTERNS = ['none', 'daily', 'weekly', 'biweekly', 'monthly', 'custom'];

// Given a current occurrence date and a recurrence spec, return the next date.
// Returns null if pattern is 'none' or 'custom' (custom has no default stepping).
// Interval defaults to 1 if missing/invalid. Biweekly is weekly×2 internally.
export function nextOccurrence(currentDateStr, pattern, interval) {
  const p = parseDateStr(currentDateStr);
  if (!p) return null;
  const iv = Number.isFinite(+interval) && +interval >= 1 ? Math.floor(+interval) : 1;
  if (pattern === 'daily')    return addDays(currentDateStr, iv);
  if (pattern === 'weekly')   return addDays(currentDateStr, iv * 7);
  if (pattern === 'biweekly') return addDays(currentDateStr, iv * 14);
  if (pattern === 'monthly')  return addMonthsClamp(currentDateStr, iv);
  // 'none' or 'custom' or unknown → no stepping
  return null;
}

// Generate dates strictly AFTER `fromDateStr`, up to AND INCLUDING `untilDateStr`
// (or the master's recurrence_end if earlier). Capped at maxN to prevent runaway.
// Returns string[] — dates in ascending order.
//
// The "master" object here is the calendar_events row: shape matters.
//   { event_date, original_event_date, recurring, recurrence_interval, recurring_end }
// v55.83-ALQ — the days are counted from the FIRST day of the entry (its place in the rhythm), never from the last day that happens to be
// there: a last day that was moved to a Wednesday no longer moves every later Monday, and "the 31st" is the 31st again after February.
// (A master without a day of its own is counted from fromDateStr, as before.)
export function generateOccurrences(master, fromDateStr, untilDateStr, maxN) {
  if (!master) return [];
  const pattern = master.recurring;
  if (!pattern || pattern === 'none' || pattern === 'custom') return [];
  const interval = Number.isFinite(+master.recurrence_interval) && +master.recurrence_interval >= 1
    ? Math.floor(+master.recurrence_interval)
    : 1;
  const seriesEnd = master.recurring_end || null;
  const hardCeiling = seriesEnd && seriesEnd < untilDateStr ? seriesEnd : untilDateStr;
  const cap = Number.isFinite(+maxN) && +maxN > 0 ? Math.floor(+maxN) : 366;
  const own = master.original_event_date || master.event_date;
  const first = parseDateStr(own) ? own : fromDateStr;

  const out = [];
  for (let k = 1; k <= 20000 && out.length < cap; k++) {
    const nxt = nthOccurrence(first, pattern, interval, k);
    if (!nxt) break;
    if (cmpDate(nxt, hardCeiling) > 0) break;
    if (cmpDate(nxt, fromDateStr) > 0) out.push(nxt);
  }
  return out;
}
// the k-th day after the first one (k = 0 is the first day itself)
export function nthOccurrence(firstDateStr, pattern, interval, k) {
  if (k === 0) return parseDateStr(firstDateStr) ? firstDateStr : null;
  return nextOccurrence(firstDateStr, pattern, (Number.isFinite(+interval) && +interval >= 1 ? Math.floor(+interval) : 1) * k);
}

// ------------------------------------------------------------
// Cairo ⇄ UTC conversion
// ------------------------------------------------------------
// v55.83-ALK — by the real clock of Cairo, summer time included (it was a fixed UTC+2, an hour off from the end of April to the end of
// October: "30 minutes before" came 30 minutes after the start).
// Given a Cairo local 'YYYY-MM-DD' + optional 'HH:mm', return the UTC ISO string.
// If time missing, uses 00:00 local.
export function cairoToUTC(dateStr, timeStr) {
  const p = parseDateStr(dateStr);
  if (!p) return null;
  let h = 0, mm = 0;
  if (timeStr) {
    const tm = String(timeStr).match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (tm) { h = +tm[1]; mm = +tm[2]; }
  }
  const utcMs = momentOf(dateStr, String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0'), CAIRO);
  return Number.isFinite(utcMs) ? new Date(utcMs).toISOString() : null;
}

function clockToUTC(dateStr, timeStr, zone) {
  if (!cleanClock(zone) || zone === CAIRO) return cairoToUTC(dateStr, timeStr);
  const ms = momentOf(dateStr, timeStr, zone);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

// ------------------------------------------------------------
// Reminder time computation
// ------------------------------------------------------------
// For a given event, produce the 3 reminder timestamps. If the event has no
// time, `30min_before` is omitted (no precise moment to anchor to).
//
// Convention:
//   day_before    = (event_date - 1 day) at 18:00 on the clock of the entry (evening "tomorrow..." ping)
//   day_of        =  event_date          at 08:00 on the clock of the entry (morning "today..." ping)
//   (v55.83-ALQ: it was always the clock of Cairo, so the morning e-mail about a New York meeting left at 1 AM New York)
//   30min_before  =  event_datetime - 30 minutes          (if event_time exists)
// zone (v55.83-ALK) = the clock the event's time was typed on (calendar_events.time_zone); empty = Cairo, as before.
export function computeReminderTimes(eventDateStr, eventTimeStr, zone) {
  if (!parseDateStr(eventDateStr)) return [];
  const result = [];

  // day_before at 18:00 Cairo
  const dayBeforeDate = addDays(eventDateStr, -1);
  if (dayBeforeDate) {
    result.push({
      remind_type: 'day_before',
      scheduled_for: clockToUTC(dayBeforeDate, '18:00', zone),
    });
  }

  // day_of at 08:00 Cairo
  result.push({
    remind_type: 'day_of',
    scheduled_for: clockToUTC(eventDateStr, '08:00', zone),
  });

  // 30min_before — only if event has a time
  if (eventTimeStr) {
    const eventMs = momentOf(eventDateStr, eventTimeStr, cleanClock(zone) || CAIRO);
    if (Number.isFinite(eventMs)) {
      const thirtyMinEarlier = new Date(eventMs - 30 * 60 * 1000).toISOString();
      result.push({
        remind_type: '30min_before',
        scheduled_for: thirtyMinEarlier,
      });
    }
  }

  return result;
}

// v55.83-ALQ — the reminder e-mails an entry really gets (wantedReminder: one that repeats gets one a day, not three)
export function reminderTimesOf(ev) {
  if (!ev) return [];
  return computeReminderTimes(ev.event_date, ev.all_day ? null : ev.event_time, ev.time_zone).filter(t => wantedReminder(ev, t.remind_type));
}

// ------------------------------------------------------------
// UUID shim — use crypto.randomUUID() when available
// (Node 14.17+ and all modern browsers). Fallback is best-effort.
// ------------------------------------------------------------
export function newUUID() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch (e) { /* fall through */ }
  // RFC4122 v4 fallback — not cryptographically strong but fine for a series_id
  const hex = '0123456789abcdef';
  let s = '';
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) { s += '-'; continue; }
    if (i === 14) { s += '4'; continue; }
    if (i === 19) { s += hex[8 + Math.floor(Math.random() * 4)]; continue; }
    s += hex[Math.floor(Math.random() * 16)];
  }
  return s;
}

// v55.83-ALQ — a change to "this one and all that come after it" of a repeating entry (Max 28 Dec 2026, calendar step 1).
// Before: moving a repeating entry moved ONE day whatever was chosen, the new days that the Hub adds every night were copied from the very
// first day (the old title, time and people came back), and a repeating entry that was called off grew new days.
// Now: the days from the chosen one on become a repeating entry of their own, with the chosen day as its first; the days before it stay
// exactly as they were and end the day before. planFollowing works all of that out as ONE list of lines; the server writes them in one
// statement, so either everything is changed or nothing.
// Pure: no browser, no database. SWC-safe: var + string concatenation only.
import { nthOccurrence, addDays } from './recurrence';
import { REPEATS, REPLACED, NOT_HELD, rhythmDay, isCalledOff, hasLength, hasAnswers, hasPhoneName, saidYes } from './calendar-rules';

export var HORIZON_DAYS = 180; // this far ahead the days of a repeating entry stand in the calendar (the nightly job adds the next ones)
var MOST = 20000;

function every(x) { return Number(x) >= 1 ? Math.floor(Number(x)) : 1; }
// day → its number in the rhythm (0 = the first day), for all days up to `until`
export function rhythmFrom(first, pattern, interval, until) {
  var by = {}; var list = [];
  for (var k = 0; k <= MOST; k++) { var d = nthOccurrence(first, pattern, interval, k); if (!d || d > until) { break; } by[d] = k; list.push(d); }
  return { by: by, list: list };
}
export function horizonOf(today) { return addDays(today, HORIZON_DAYS); }

// The columns every line of the plan carries (one statement needs the same columns on every line).
export var PLAN_COLS = ['id', 'title', 'event_date', 'event_time', 'time_zone', 'all_day', 'event_type', 'customer_id', 'location', 'join_link', 'description', 'attendees', 'assigned_to',
  'recurring', 'recurrence_interval', 'recurring_end', 'series_id', 'is_series_master', 'original_event_date', 'status', 'event_status', 'cancelled_at', 'cancelled_by', 'cancellation_reason', 'declined_by', 'decline_reasons'];
// v55.83-ALT — how long it takes goes along only where the calendar has that column (sql/calendar-screen.sql): before the script was run no line names it.
export function planLine(row) { var o = {}; PLAN_COLS.forEach(function (c) { o[c] = row[c] === undefined ? null : row[c]; }); if (o.all_day === null) { o.all_day = false; } if (hasLength(row)) { o.length_min = row.length_min || null; }
  if (hasAnswers(row)) { o.accepted_by = Array.isArray(row.accepted_by) ? row.accepted_by : null; o.other_times = row.other_times || null; o.not_held_reason = row.not_held_reason || null; } // step 3, the same way (sql/calendar-results.sql)
  if (hasPhoneName(row)) { o.phone_uid = row.phone_uid || null; } // step 4 (sql/calendar-links.sql)
  return o; }

// An entry with a new time: nobody has said yes or no to it yet, and nobody has said that it did not take place.
export function askedAgain(ev) { return Object.assign({ declined_by: [], decline_reasons: {} }, hasAnswers(ev) ? { accepted_by: [], other_times: {}, not_held_reason: null } : {}); }

// rows = all days of the entry; ev = the chosen day; patch = the changed columns; ctx = { today, now (ISO), me, newId, phone (the name it has in the phones) }.
// Answers { ok, why } or { ok: true, lines (what is written), pivot (the chosen day as it will be), series, days (how many days it takes), gone (days taken away) }.
export function planFollowing(rows, ev, patch, ctx) {
  var all = (rows || []).slice().sort(function (a, b) { return a.event_date < b.event_date ? -1 : a.event_date > b.event_date ? 1 : 0; });
  if (REPEATS.indexOf(ev.recurring) === -1 || ev.event_date < ctx.today) { return { ok: false, why: 'over' }; }
  var now = Object.assign({}, ev, patch);
  var pattern = now.recurring; var step = every(now.recurrence_interval);
  if (REPEATS.indexOf(pattern) === -1) { return { ok: false, why: 'repeat' }; }
  var moves = now.event_date !== ev.event_date;
  var newRhythm = pattern !== ev.recurring || step !== every(ev.recurrence_interval);
  var end = now.recurring_end || null; var newEnd = end !== (ev.recurring_end || null);
  if (end && end < now.event_date) { return { ok: false, why: 'end' }; }
  var before = all.filter(function (r) { return r.event_date < ev.event_date; });
  var mine = all.filter(function (r) { return r.event_date >= ev.event_date && r.id !== ev.id; });
  var onlyEnd = Object.keys(patch).every(function (k) { return k === 'recurring_end'; });
  // moved days need a name of their own too: in one repeating entry a day can stand only once, also for the blink in which they change places
  var series = !onlyEnd && (before.length || newRhythm || moves) ? ctx.newId : ev.series_id;
  var far = [horizonOf(ctx.today), end || '', now.event_date].concat(mine.map(rhythmDay)).sort().pop();
  var oldFirst = rhythmDay(ev); var was = rhythmFrom(oldFirst, ev.recurring, every(ev.recurrence_interval), far);
  var first = moves || newRhythm ? now.event_date : oldFirst;
  var will = rhythmFrom(first, pattern, step, addDays(far, 62));
  // what changes on every day: everything but the day itself
  var fields = Object.assign({}, patch); delete fields.event_date;
  var timeMoves = moves || ['event_time', 'time_zone', 'all_day'].some(function (k) { return Object.prototype.hasOwnProperty.call(patch, k); });
  var reset = timeMoves ? askedAgain(ev) : {}; // moved: everybody is asked again
  var taken = {}; var lines = []; var gone = 0; var days = 1;
  var pivot = Object.assign({}, ev, fields, reset, { event_date: now.event_date, series_id: series, is_series_master: series === ctx.newId || !before.length ? true : !!ev.is_series_master,
    original_event_date: moves || newRhythm ? null : ev.original_event_date || null, recurring_end: end }, {});
  if (hasPhoneName(ev) && ctx.phone && pivot.is_series_master) { pivot.phone_uid = ctx.phone === pivot.id ? null : ctx.phone; }
  if (moves && (ev.event_status === 'postponed' || ev.event_status === NOT_HELD)) { pivot.event_status = null; }
  taken[pivot.event_date] = true;
  mine.forEach(function (r) {
    var day = r.event_date; var keep = true;
    if (newRhythm) { keep = will.by[day] !== undefined && !taken[day]; }
    else if (moves) { var k = was.by[rhythmDay(r)]; if (k === undefined || k < 1) { return; } day = will.list[k]; if (!day || taken[day]) { return; } }
    if (!keep) { // the new rhythm does not have this day: it goes, and is not shown crossed out one by one
      gone += isCalledOff(r) ? 0 : 1;
      lines.push(isCalledOff(r) ? Object.assign({}, r, { is_series_master: false }) : Object.assign({}, r, { is_series_master: false, status: 'cancelled', cancelled_at: ctx.now, cancelled_by: ctx.me, cancellation_reason: REPLACED }));
      return;
    }
    taken[day] = true;
    // a day that was called off with an end of its own keeps that end (it comes back with it), unless the last day itself is what changes
    var next = Object.assign({}, r, onlyEnd ? {} : fields, reset, { event_date: day, series_id: series, recurring_end: isCalledOff(r) && !newEnd ? r.recurring_end || null : end, is_series_master: onlyEnd ? !!r.is_series_master : false });
    if (moves || newRhythm) { next.original_event_date = null; }
    if (moves && next.event_status === 'postponed') { next.event_status = null; }
    if (end && day > end) { // after the new last day
      if (!isCalledOff(r)) { gone++; Object.assign(next, { status: 'cancelled', cancelled_at: ctx.now, cancelled_by: ctx.me, cancellation_reason: REPLACED }); }
    } else {
      var why = String(r.cancellation_reason || ''); var beyond = !!ev.recurring_end && r.event_date > ev.recurring_end; // called off together with an earlier day, after the old last day: a later last day brings it back
      if (newEnd && isCalledOff(r) && will.by[day] !== undefined && (why.indexOf(REPLACED) === 0 || (beyond && why.indexOf('[series]') === 0))) { Object.assign(next, { status: 'scheduled', cancelled_at: null, cancelled_by: null, cancellation_reason: null }); } // an earlier last day had taken it away
      if (!isCalledOff(next)) { days++; }
    }
    lines.push(next);
  });
  // the days before stay what they were; they only end the day before
  before.forEach(function (r) {
    var last = onlyEnd ? end : addDays(ev.event_date, -1);
    if (series !== ev.series_id || onlyEnd) { if ((r.recurring_end || null) !== last) { lines.push(Object.assign({}, r, { recurring_end: last })); } }
  });
  return { ok: true, lines: [pivot].concat(lines).map(planLine), pivot: pivot, series: series, days: days, gone: gone };
}

// The days that are still missing in a repeating entry. gaps = also between the days that are there (after a change); without it only
// after the last one (every night). A day that was moved alone keeps its place, so it is not made a second time.
export function missingDays(rows, today, gaps) {
  var list = rows || []; var master = list.filter(function (r) { return r.is_series_master; })[0] || list.slice().sort(function (a, b) { return rhythmDay(a) < rhythmDay(b) ? -1 : 1; })[0];
  if (!master || REPEATS.indexOf(master.recurring) === -1) { return { master: master || null, days: [] }; }
  var there = {}; var last = '';
  list.forEach(function (r) { there[r.event_date] = true; there[rhythmDay(r)] = true; if (rhythmDay(r) > last) { last = rhythmDay(r); } });
  var until = horizonOf(today); if (master.recurring_end && master.recurring_end < until) { until = master.recurring_end; }
  return { master: master, days: rhythmFrom(rhythmDay(master), master.recurring, every(master.recurrence_interval), until).list.filter(function (d) { return !there[d] && (gaps ? d >= today : d > last); }).slice(0, 400) };
}

// Who said no to all that is to come: they are not invited again on the days that are added later.
export function saidNoToAll(rows, today) {
  var coming = (rows || []).filter(function (r) { return r.event_date >= today && !isCalledOff(r); });
  if (coming.length < 2) { return []; }
  return (coming[0].declined_by || []).filter(function (p) { return coming.every(function (r) { return (r.declined_by || []).indexOf(p) !== -1; }); });
}
// The same for Yes: who said yes to all that is to come has said it for the days that are added later too. undefined = nobody was asked in this one.
export function saidYesToAll(rows, today) {
  var coming = (rows || []).filter(function (r) { return r.event_date >= today && !isCalledOff(r); }); var last = coming[coming.length - 1];
  if (!last || !Array.isArray(last.accepted_by)) { return undefined; }
  return coming.length < 2 ? [] : last.accepted_by.filter(function (p) { return coming.every(function (r) { return saidYes(r, p); }); });
}

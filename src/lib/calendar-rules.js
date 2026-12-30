// v55.83-ALQ — the rules of the calendar in one place (Max 28 Dec 2026: "Examine calendar. Look for gaps ..."; "All").
// Who may change an entry, who is on it, which days of a repeating entry a change takes, when it is over, and what the people on it are told.
// Used by the screen, by Home, by the assistant and by the server (calendar-change-server.js). Pure: no browser, no database.
// SWC-safe: var + string concatenation only.
import { dayWords, whenWords, startOf } from './meeting-clock';
import { isActiveUser } from './active-users';

export var KINDS = ['meeting', 'visit', 'call', 'task', 'reminder', 'deadline'];
export var KIND_WORD = { meeting: 'Meeting', visit: 'Visit', call: 'Call', task: 'Task', reminder: 'Reminder', deadline: 'Deadline' };
export var KIND_AR = { meeting: 'اجتماع', visit: 'زيارة', call: 'مكالمة', task: 'مهمة', reminder: 'تذكير', deadline: 'ميعاد نهائي' };
export var REPEATS = ['daily', 'weekly', 'biweekly', 'monthly'];
export var TITLE_MAX = 200; export var TEXT_MAX = 4000; export var PLACE_MAX = 500; export var PEOPLE_MAX = 40;

// How long an entry takes, in minutes (calendar_events.length_min, sql/calendar-screen.sql); empty = nobody said it. An entry read with all its
// columns says by itself if the column is there, so the new parts stay hidden until the script was run.
export var LENGTH_LEAST = 5; export var LENGTH_MOST = 1440;
export function cleanLength(v) { var n = Number(v); return Number.isInteger(n) && n >= LENGTH_LEAST && n <= LENGTH_MOST ? n : 0; }
export function hasLength(ev) { return !!ev && Object.prototype.hasOwnProperty.call(ev, 'length_min'); }
export function lengthWords(n) {
  var m = cleanLength(n); if (!m) { return ''; }
  var h = Math.floor(m / 60); var r = m % 60;
  return (h ? h + (h === 1 ? ' hour' : ' hours') : '') + (h && r ? ' ' : '') + (r ? r + ' minutes' : '');
}
// v55.83-AMM — the minutes a checked-in entry counts for when nobody said how long it takes (Max 29 Dec 2026: "we give 1 hour active time for
// meetings by default or whatever meeting time is set", "visit to customer counts as 3 hours of active time"). The work grade counts with them and
// the box "Check in" starts with them, so both say the same. A visit with a customer on it is a visit to a customer. kind = when it is not its type.
// v55.83-AMN — the hours of the whole team (Max 29 Dec 2026: 3 PM to midnight in Egypt, "Same for all"). They count for everybody a super admin gave no other
// hours. The calendar lists them and the work grade measures with them (NORMAL in grade5-rules.js): one place, so the two cannot differ.
export var TEAM_HOURS = { time_zone: 'Africa/Cairo', from_time: '15:00', to_time: '00:00' };
export var CUSTOMER_VISIT = 180; export var COUNTS = { meeting: 60, visit: 90, call: 15 };
export function countedMinutes(ev, kind) { return cleanLength(ev && ev.length_min) || ((kind || (ev && ev.event_type)) === 'visit' && ev.customer_id ? CUSTOMER_VISIT : COUNTS[kind || (ev && ev.event_type)] || 60); }
// what the box starts with: the server takes 1 to 480
export function checkInMinutes(ev) { return Math.min(480, countedMinutes(ev)); }
// v55.83-ALV — the name a repeating entry has in the phones, when it is the one of the entry it was cut from (calendar_events.phone_uid, sql/calendar-links.sql)
export function hasPhoneName(ev) { return !!ev && Object.prototype.hasOwnProperty.call(ev, 'phone_uid'); }
// ", 1 hour" after the time in what people are told; nothing when nobody said it
function takes(ev) { return ev && !ev.all_day && ev.event_time && cleanLength(ev.length_min) ? ' · ' + lengthWords(ev.length_min) : ''; }

function list(v) { return Array.isArray(v) ? v.filter(Boolean) : []; }
function low(v) { return String(v || '').toLowerCase(); }
// v55.83-ALT — the table or the column is not there: the script (sql/calendar-screen.sql) was not run, or was taken back
export function notThere(e) { return /^(42P01|42703|PGRST204|PGRST205)$/.test(String((e && e.code) || '')) || /does not exist|schema cache/i.test(String((e && e.message) || '')); }

// everybody on it: the people invited and the person it is given to, each once (also those who said no)
export function peopleOf(ev) {
  var out = []; list(ev && ev.attendees).concat([ev && ev.assigned_to]).forEach(function (p) { if (p && out.indexOf(p) === -1) { out.push(p); } });
  return out;
}
// what the Hub will do with the time, said under the form
export function ringWords(type, time) {
  return !time ? '' : type === 'meeting' || type === 'call' || type === 'visit' ? 'Everybody on it gets an alert 15 minutes before.' : type === 'reminder' ? 'It rings 15 minutes before, and again at its time.' : '';
}
// who can be put on an entry: whoever works here now; the outside accountant has no calendar
export function canBeOn(u) { return isActiveUser(u) && u.role !== 'accountant'; }
export function saidNo(ev, me) { return list(ev && ev.declined_by).indexOf(me) !== -1; }
// on my calendar: I am invited, it is given to me, or I made it; not what I said no to
export function isMine(ev, me) { return !!ev && !!me && !saidNo(ev, me) && (ev.created_by === me || peopleOf(ev).indexOf(me) !== -1); }

var OFF = ['cancelled', 'canceled'];
export function isCalledOff(ev) { return !!ev && (!!ev.cancelled_at || OFF.indexOf(low(ev.status)) !== -1 || OFF.indexOf(low(ev.event_status)) !== -1); }
export function isPostponed(ev) { return !!ev && !isCalledOff(ev) && low(ev.event_status) === 'postponed'; } // it has no new date yet
// what Home and the lists show as "to come": mine, not called off, not waiting for a new date
export function isOn(ev, me) { return isMine(ev, me) && !isCalledOff(ev) && !isPostponed(ev); }

// Who may change, move or call off an entry: the person who made it, the person it is given to, a manager and the owner.
// Everybody else on it says Yes or No, checks in and writes notes.
export function mayChange(ev, me, role) {
  if (!ev || !me) { return false; }
  return role === 'super_admin' || role === 'admin' || role === 'owner' || ev.created_by === me || ev.assigned_to === me;
}
export function mayAnswer(ev, me) { return !!ev && !!me && ev.created_by !== me && peopleOf(ev).indexOf(me) !== -1; }

// ---- Yes, No, another time (step 3, sql/calendar-results.sql) ----
// No stays where it always was (declined_by, decline_reasons). New beside it: accepted_by = who said yes; other_times = who asks for another time,
// { person: { date, time, clock, words, scope, at } }. An entry read with all its columns says by itself if they are there: until the script was
// run everything goes on as before. accepted_by empty (not a list) = an entry from before: nobody was asked, so nobody "did not answer".
export var ASKED_KINDS = ['meeting', 'visit', 'call']; // nobody is invited to a task, a reminder or a deadline
export function hasAnswers(ev) { return !!ev && Object.prototype.hasOwnProperty.call(ev, 'accepted_by'); }
export function wasAsked(ev) { return !!ev && Array.isArray(ev.accepted_by); }
export function saidYes(ev, me) { return list(ev && ev.accepted_by).indexOf(me) !== -1; }
export function otherTimeOf(ev, me) { var o = ev && ev.other_times; var t = o && typeof o === 'object' && !Array.isArray(o) ? o[me] : null; return t && t.date && t.time && t.clock ? t : null; }
export function timeAsked(t) { return { event_date: t.date, event_time: t.time, time_zone: t.clock, all_day: false }; } // like an entry, for whenWords and startOf
// what this person said: 'no' | 'yes' | 'time' | '' (nothing yet). The person who made it and is on it comes, without a question.
export function answerOf(ev, p) { return saidNo(ev, p) ? 'no' : saidYes(ev, p) ? 'yes' : otherTimeOf(ev, p) ? 'time' : ev && ev.created_by === p ? 'yes' : ''; }
// → { yes: [], no: [], time: [], open: [] }, everybody on it once
export function answersOf(ev) { var out = { yes: [], no: [], time: [], open: [] }; peopleOf(ev).forEach(function (p) { out[answerOf(ev, p) || 'open'].push(p); }); return out; }
// may this person answer now? Only before it starts, and not while it is called off or waits for a new day
export function canAnswerNow(ev, me, nowMs) {
  if (!mayAnswer(ev, me) || ASKED_KINDS.indexOf(ev.event_type) === -1 || isCalledOff(ev) || isPostponed(ev) || ev.completed) { return false; }
  var at = startOf(ev); return isFinite(at) ? at > nowMs : ev.event_date >= new Date(nowMs).toISOString().substring(0, 10);
}
export function waitsForMe(ev, me, nowMs) { return wasAsked(ev) && canAnswerNow(ev, me, nowMs) && !answerOf(ev, me); }

// It did not take place: event_status 'not_held', with a short reason. That it did is what it always was: completed.
export var NOT_HELD = 'not_held';
export function isNotHeld(ev) { return !!ev && !ev.completed && low(ev.event_status) === NOT_HELD; }
// "I am here": a meeting always, a visit once the script was run (then the database takes it too)
export function checksIn(ev) { return !!ev && (ev.event_type === 'meeting' || (ev.event_type === 'visit' && hasAnswers(ev))); }

// ---- repeating entries ----
export function repeats(ev) { return !!ev && !!ev.series_id && REPEATS.indexOf(ev.recurring) !== -1; }
// the day an entry has in its rhythm: a day that was moved alone keeps its own place there
export function rhythmDay(ev) { return (ev && (ev.original_event_date || ev.event_date)) || ''; }
// Called off together with the day somebody pressed on, or taken away by a new rhythm: such a day is not shown crossed out one by one.
export var WITH_SERIES = '[series] ';
export var REPLACED = '[replaced]';
export function isHiddenDay(ev) { var r = String((ev && ev.cancellation_reason) || ''); return isCalledOff(ev) && (r.indexOf('[series]') === 0 || r.indexOf(REPLACED) === 0); }
export function reasonWords(ev) { return String((ev && ev.cancellation_reason) || '').replace(/^\[(series|replaced)\] ?/, ''); }
// The days a change takes: only this one, or this one and all that come after it. Days that are over keep what they were.
export function daysOf(rows, ev, scope, today) {
  if (scope !== 'following' || !ev.series_id) { return [ev]; }
  return (rows || []).filter(function (r) { return r.event_date >= ev.event_date && r.event_date >= today; })
    .sort(function (a, b) { return a.event_date < b.event_date ? -1 : a.event_date > b.event_date ? 1 : 0; });
}
// What one press called off carries one moment (cancelled_at) on all its days. Only that comes back together: a day that was called off alone,
// or an earlier "this one and all after it", stays as it is.
export function sameCancel(a, b) { return isCalledOff(a) && isCalledOff(b) && !!a.cancelled_at && a.cancelled_at === b.cancelled_at; }
// A repeating entry that was called off makes no new days. "This one and all after it" leaves its mark on the last day; before v55.83-ALQ
// there was no mark: then it is over when everything still to come is called off. One single day called off does not end it.
// With a last day only the days up to it count: what was called off after it says nothing about the days before.
export function seriesIsOver(rows, today) {
  var all = (rows || []).slice().sort(function (a, b) { return rhythmDay(a) < rhythmDay(b) ? 1 : -1; });
  var first = all.filter(function (r) { return r.is_series_master; })[0] || all[all.length - 1]; var end = (first && first.recurring_end) || '';
  var list = all.filter(function (r) { return !end || rhythmDay(r) <= end; });
  if (!list.length) { return true; }
  if (!isCalledOff(list[0])) { return false; }
  if (String(list[0].cancellation_reason || '').indexOf('[series]') === 0 || list.every(isCalledOff)) { return true; }
  var coming = list.filter(function (r) { return r.event_date >= today; });
  return coming.length > 1 && coming.every(isCalledOff);
}
export function repeatWords(ev) {
  if (!ev || REPEATS.indexOf(ev.recurring) === -1) { return ''; }
  var n = Number(ev.recurrence_interval) >= 1 ? Math.floor(Number(ev.recurrence_interval)) : 1;
  var w = { daily: ['Every day', 'days'], weekly: ['Every week', 'weeks'], biweekly: ['Every 2 weeks', 'weeks'], monthly: ['Every month', 'months'] }[ev.recurring];
  var s = n === 1 ? w[0] : 'Every ' + (ev.recurring === 'biweekly' ? n * 2 : n) + ' ' + w[1];
  return s + (ev.recurring_end ? ' until ' + dayWords(ev.recurring_end) : '');
}

// ---- what changed ----
export function moved(before, after) {
  var a = startOf(before); var b = startOf(after);
  return before.event_date !== after.event_date || (isFinite(a) ? a : 0) !== (isFinite(b) ? b : 0);
}
export function whoCameAndWent(before, after) {
  var a = peopleOf(before); var b = peopleOf(after);
  return { added: b.filter(function (p) { return a.indexOf(p) === -1; }), removed: a.filter(function (p) { return b.indexOf(p) === -1; }) };
}

// What else changed, beside the day, the time and the people: [[short name, for a locked phone], [the line read in the Hub]]. o = before, n = the change.
export function changeParts(o, n) {
  var p = []; var ch = function (k) { return n[k] !== undefined && (n[k] || null) !== (o[k] || null); };
  if (ch('all_day') && !moved(o, Object.assign({}, o, n))) { p.push(['the time', n.all_day ? 'It is for the whole day' : 'It has a time now']); }
  if (ch('length_min') && !n.all_day) { p.push(['how long it takes', cleanLength(n.length_min) ? 'It takes ' + lengthWords(n.length_min) + ' now' : 'It has no end time any more']); }
  if (ch('title')) { p.push(['the title', 'New title: ' + n.title]); }
  if (ch('recurring')) { p.push(['how it repeats', REPEATS.indexOf(n.recurring) === -1 ? 'It does not repeat any more' : 'It repeats: ' + repeatWords(Object.assign({}, o, n)).toLowerCase()]); }
  else if (ch('recurring_end')) { p.push(['how it repeats', n.recurring_end ? 'It repeats until ' + dayWords(n.recurring_end) : 'It repeats without an end']); }
  else if (ch('recurrence_interval')) { p.push(['how it repeats', 'It repeats: ' + repeatWords(Object.assign({}, o, n)).toLowerCase()]); }
  if (ch('location')) { p.push(['the place', n.location ? 'Place: ' + n.location : 'No place']); }
  if (ch('join_link')) { p.push(['the link', n.join_link ? 'New link' : 'No link']); }
  if (ch('description')) { p.push(['what it is about', 'Changed what it is about']); }
  if (ch('event_type')) { p.push(['the kind', 'It is a ' + low(KIND_WORD[n.event_type] || n.event_type)]); }
  if (ch('customer_id')) { p.push(['the customer', 'Changed the customer']); }
  if (ch('assigned_to')) { p.push(['who has it', 'Somebody else has it now']); }
  return p;
}

// a note that was taken out: these words stand in its place, its own words are kept in the log
export var NOTE_OUT = 'This note was taken out.';

// ---- what people are told ----
// Max 28 Dec 2026: "Any calendar update that affects any attendees must come with message and or alert".
// what = moved | changed | off | on | added | removed | postponed | done | note | no | yes. Answers { title, body, inside, subject, html }.
// title and body = what a locked phone may show: the title of a MEETING (Max 28 Dec 2026: "Meeting title can appear on alerts on phone"),
// the day and the time. A visit or a call often has a customer in its title, so the phone says only "Visit". The reason somebody typed and the
// title of a visit are read in the Hub (inside).
var SAYS = {
  moved: ['moved', 'اتغير ميعاد'], off: ['called off', 'اتلغى'], on: ['is on again', 'رجع تاني'], added: ['you are invited', 'انت معزوم على'], removed: ['you are no longer on it', 'مبقتش معاهم في'],
  comes: ['is coming', 'هييجي'], time: ['asks for another time', 'طالب ميعاد تاني'], kept: ['it stays at this time', 'الميعاد زي ما هو في'], all: ['Everybody answered', 'كله رد على'], not_held: ['did not take place', 'محصلش'], ask: ['can you come?', 'هتيجي؟'],
  changed: ['changed', 'فيه تغيير في'], done: ['is done', 'خلصت'], note: ['new note', 'ملحوظة جديدة في'], postponed: ['postponed, no new date yet', 'اتأجل ومفيش ميعاد جديد لسه'], no: ['cannot come', 'مش هيقدر ييجي'], yes: ['is coming after all', 'هييجي']
};
function safe(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
export function tellWords(what, d) {
  var ev = d.after || d.before; var kind = KIND_WORD[ev.event_type] || 'Entry'; var says = what === 'note' && d.note ? [d.note.words, 'ملحوظة في'] : SAYS[what]; var parts = what === 'moved' || what === 'changed' ? d.parts || [] : []; var title = String(ev.title || kind).trim();
  var shown = ev.event_type === 'meeting' ? ': ' + title.substring(0, 80) : '';
  var by = String(d.by || 'Someone'); var all = d.all ? '\nThis counts for this day and all days after it.' : '';
  var mine = ['task', 'reminder', 'deadline'].indexOf(ev.event_type) !== -1; // nobody is invited to a task: it is for that person
  var lines = []; var one = ['no', 'yes', 'comes', 'time'].indexOf(what) !== -1; // what one person said
  if (what === 'time') { lines.push('It is on ' + whenWords(ev)); lines.push('Asked for: ' + whenWords(timeAsked(d.time))); }
  else if (what === 'kept') { lines.push(whenWords(ev)); lines.push('You asked for: ' + whenWords(timeAsked(d.time))); lines.push('Can you come?'); }
  else if (what === 'all') { lines.push(whenWords(ev)); lines.push(d.count); }
  else if (what === 'moved') { lines.push('Before: ' + whenWords(d.before) + takes(d.before)); lines.push('Now: ' + whenWords(d.after) + takes(d.after)); }
  else if (one || what === 'ask') { lines.push(whenWords(ev)); }
  else { lines.push((what === 'off' || what === 'postponed' || what === 'not_held' ? 'It was on ' : '') + whenWords(ev) + takes(ev)); }
  var head = what === 'all' ? says[0] + (shown || ': ' + kind.toLowerCase()) : one ? by + ' ' + says[0] + (shown || ': ' + kind.toLowerCase()) : what === 'added' ? (mine ? 'New ' + kind.toLowerCase() + ' for you' : kind + shown + ' · ' + says[0]) : what === 'removed' || what === 'note' || what === 'kept' || what === 'ask' ? kind + shown + ' · ' + says[0] : kind + ' ' + says[0] + shown;
  var quiet = one || what === 'all' || what === 'ask'; // the headline says already who it is, or nobody did it
  var ar = one ? '' : what === 'ask' ? '\n' + says[1] + ' ' + (KIND_AR[ev.event_type] || '') : '\n' + (what === 'added' && mine ? 'عندك' : says[1]) + ' ' + (KIND_AR[ev.event_type] || '') + (what === 'added' && mine ? ' جديد' + (ev.event_type === 'task' ? 'ة' : '') : '') + '.';
  var short = parts.length ? '\n' + (what === 'moved' ? 'Also changed: ' : 'Changed: ') + parts.map(function (x) { return x[0]; }).join(', ') + '.' : ''; // a locked phone: what changed, never the typed words
  var more = parts.map(function (x) { return x[1].substring(0, 140); }).concat(what === 'note' && d.note ? [String(d.note.text || '').substring(0, 160)] : []);
  var full = (shown ? '' : title + '\n') + lines.join('\n') + (quiet ? '' : '\nBy ' + by + '.') + all + (d.reason ? '\nWhy: ' + String(d.reason).substring(0, 160) : '')
    + (more.length ? '\n' + more.join('\n') : '');
  return {
    title: 'KTC Hub · ' + head, body: lines.join('\n') + short + all + ar, inside: full + ar,
    subject: (what === 'all' ? says[0] : what === 'ask' ? 'Can you come?' : what === 'kept' ? 'It stays at this time' : one ? by + ' ' + says[0] : what === 'added' ? (mine ? 'New ' + kind.toLowerCase() + ' for you' : 'You are invited') : what === 'removed' ? 'You are no longer on it' : what === 'note' ? kind + ', ' + says[0] : kind + ' ' + says[0]) + ': ' + title,
    html: '<p><strong>' + safe(title) + '</strong></p><p>' + lines.map(safe).join('<br>') + '</p>' + (all ? '<p>' + safe(all.trim()) + '</p>' : '')
      + (parts.length || (what === 'note' && d.note) ? '<p>' + (what === 'note' ? [d.note.text] : parts.map(function (x) { return x[1]; })).map(safe).join('<br>') + '</p>' : '')
      + (quiet ? '' : '<p>By ' + safe(by) + '.</p>') + (d.reason ? '<p>Why: ' + safe(d.reason) + '</p>' : '')
  };
}
// one line of the history of an entry, for the box: "Moved from Wed, Jan 13 · 10:00 AM ... to ..."
export function historyLine(h, nameOf) {
  var o = (h && h.old_values) || {}; var n = (h && h.new_values) || {}; var all = n.scope === 'following' ? ' (this day and all after it)' : '';
  var w = String(n.what || (h && h.action) || '');
  if (w === 'create') { return 'Made it' + (n.from_message ? ' from a message' : ''); }
  if (w === 'cancel') { return 'Called it off' + all + (n.reason ? ': ' + n.reason : ''); }
  if (w === 'restore') { return 'Put it back' + all; }
  if (w === 'postpone') { return 'Postponed it, no new date yet'; }
  if (w === 'done') { return 'Marked it done'; }
  if (w === 'clock') { return 'Said which clock it is: ' + (n.time_zone === 'America/New_York' ? 'New York' : 'Cairo') + ' time' + all; }
  if (w === 'note') { return String(n.words || 'note').replace(/^./, function (c) { return c.toUpperCase(); }); }
  if (w === 'answer' && n.answer === 'time') { return 'Asked for another time' + (n.time ? ': ' + whenWords(timeAsked(n.time)) : '') + all + (n.time && n.time.words ? '. ' + n.time.words : ''); }
  if (w === 'answer' && n.answer === 'yes' && !n.after_no) { return 'Is coming' + all; }
  if (w === 'kept') { return 'Kept the time that it has' + all; }
  if (w === 'not_held') { return 'It did not take place' + (n.reason ? ': ' + n.reason : ''); }
  if (w === 'held') { return 'It took place'; }
  if (w === 'ticket') { return 'Made ticket ' + String(n.ticket_number || '') + ' of a note'; }
  if (w === 'answer') { return n.yes ? 'Is coming after all' : 'Said no' + (n.reason ? ': ' + n.reason : ''); }
  var parts = [];
  if (n.event_date !== undefined || n.event_time !== undefined || n.time_zone !== undefined || n.all_day !== undefined) {
    var b = Object.assign({}, o); var a = Object.assign({}, o, n);
    if (b.event_date && moved(b, a)) { parts.push('Moved it from ' + whenWords(b) + ' to ' + whenWords(a)); }
  }
  var names = function (ids) { return (ids || []).map(function (p) { return (nameOf && nameOf(p)) || 'somebody'; }).join(', '); };
  if (n.added && n.added.length) { parts.push('Added ' + names(n.added)); }
  if (n.removed && n.removed.length) { parts.push('Took off ' + names(n.removed)); }
  changeParts(o, n).forEach(function (x) { if (!(x[0] === 'who has it' && ((n.added && n.added.length) || (n.removed && n.removed.length)))) { parts.push(x[1]); } });
  if (n.completed === true) { parts.push('Marked it done'); }
  return (parts.join('. ') || 'Changed it') + (parts.length ? all : '');
}

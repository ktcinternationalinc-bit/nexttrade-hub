// v55.83-ALQ — every change of a calendar entry in one place (Max 28 Dec 2026: "All", step 1, the repairs). The Calendar screen, the box of a
// meeting and the assistant all come here, so the same things always happen: it is checked who may do it, the change is written in one go, the
// reminder e-mails follow it, the people on it are told, and it is written down who changed what.
//   changeEntry(db, who, b, env, nowMs)   who = { id, role }   b = { id, action, scope, change, date, yes, reason }
//     action: save | cancel | restore | postpone | answer | done | note      scope: one | following (this day and all that come after it)
//     step 3 (sql/calendar-results.sql): answer with b.answer = yes | no | time · take | keep { person } (another time that somebody asked for) ·
//     held (the same as done) | not_held { reason }
//   addEntry(db, who, b, env, nowMs)      a new entry, also a repeating one and the follow-up of a customer
//   fillSeries(db, seriesId, nowMs, gaps) the days of a repeating entry that are still missing (also the job of every night)
//   clockSaid(db, me, ev, zone, env, now) after somebody said which clock an old entry is on: its hour may be another one now
//   entryHistory(db, id)                  who changed what
// Whatever changes, the people on it are told: an alert and an e-mail (Max 28 Dec 2026: "Any calendar update that affects any attendees must come
// with message and or alert"). Never the person who made the change, never anybody who is not on it.
// Nothing is ever deleted: called off is a mark and can be put back. Every function answers { ok, why, ... } and never throws.
// Server only. SWC-safe: var + string concatenation only.
import { reminderTimesOf, addDays, newUUID } from './recurrence';
import { bothTimes, dayWords, cleanClock, startOf, onClock, whenWords, momentOf, NEW_YORK } from './meeting-clock';
import { invited, isOff } from './meeting-soon';
import { KINDS, REPEATS, TITLE_MAX, TEXT_MAX, PLACE_MAX, PEOPLE_MAX, WITH_SERIES, mayChange, mayAnswer, peopleOf, saidNo, isCalledOff, repeats, sameCancel, NOTE_OUT, repeatWords, seriesIsOver, moved, changeParts, whoCameAndWent, tellWords, hasLength, cleanLength, notThere, hasAnswers, saidYes, otherTimeOf, answersOf, NOT_HELD, ASKED_KINDS, hasPhoneName } from './calendar-rules';
import { inviteFile, uidOf } from './calendar-ics'; // v55.83-ALV: the calendar file in the e-mail
import { planFollowing, missingDays, saidNoToAll, saidYesToAll, askedAgain, planLine } from './calendar-series';
import { isActiveUser } from './active-users';
import { OUTSIDE, readRule } from './alert-rules-server';
import { alertIsOn } from './alert-rules';

export var CHANGE_ALERT = 'meeting_change';
var ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var WAIT_MS = 6000; // telling people goes on while the person waits, at most this long: the change itself is saved already

// what a refusal says on the screen
export var WHY = {
  bad: 'Something is missing. Please open it again.', gone: 'This entry is no longer in the calendar.', read: 'The calendar could not be read. Nothing was changed. Please try again.',
  write: 'It could not be saved. Nothing was changed. Please try again.', not_yours: 'Only the person who made it, the person it is given to, or a manager can change this.',
  title: 'Type a title.', date: 'Choose the day.', time: 'Choose the time.', length: 'It can take from 5 minutes to 24 hours.', clock: 'Say which clock this time is on: New York or Cairo.', past: 'That time has passed already.', people: 'Choose who is on it, from the people who work here now.',
  end: 'The last day is before the first one.', link: 'The link must start with https://', long: 'That is too long.', taken: 'This repeating entry already has a day on that date. Choose another day.', over: 'This day is over. Open the next one to change all that come after it.',
  repeat: 'To change how it repeats, choose “This one and all that come after it”.', off: 'It was called off. Put it back first.', on: 'It is not called off.', nothing: 'Nothing was changed.', not_invited: 'You are not on this one.', customer: 'This customer was not found.', note: 'Type the note first.', note_gone: 'This note is no longer there.', note_yours: 'Only the person who wrote it, or a manager, can change this note.',
  time_gone: 'This was answered already.', same_time: 'That is the time it has now.', early: 'It has not started yet. To take it out, call it off.', reason: 'Say in a few words why it did not take place.', held: 'It is marked as done already.', not_ready: 'This is not switched on yet.'
};
export function whySays(why) { return WHY[why] || WHY.write; }

function low(v) { return String(v || '').toLowerCase(); }
async function ask(q) { try { return (await q) || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }
function no(why) { return { ok: false, why: why, error: whySays(why) }; }
function isDay(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !!dayWords(v) && addDays(v, 0) === v; }
export function cleanTime(v) { var m = String(v || '').match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/); return m && +m[1] < 24 && +m[2] < 60 ? ('0' + m[1]).slice(-2) + ':' + m[2] + ':00' : ''; }
function sameTime(a, b) { return (cleanTime(a) || null) === (cleanTime(b) || null); }
export function todayOf(nowMs) { return onClock(nowMs, NEW_YORK).date; }
function cleanLink(v) { var s = String(v || '').trim(); if (!s || /^https?:\/\/\S+$/i.test(s)) { return s; } return /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(s) ? 'https://' + s : null; }
function words(v) { return String(v == null ? '' : v).replace(/\r/g, '').trim(); }

// What really changes: { ok, patch } with only the columns that are different, or { ok: false, why }.
export function cleanChange(ev, c) {
  var p = {}; var has = function (k) { return Object.prototype.hasOwnProperty.call(c || {}, k); };
  if (has('title')) { var t = words(c.title).replace(/\s+/g, ' '); if (!t) { return no('title'); } if (t.length > TITLE_MAX && t !== ev.title) { return no('long'); } if (t !== ev.title) { p.title = t; } }
  if (has('event_date')) { if (!isDay(c.event_date)) { return no('date'); } if (c.event_date !== ev.event_date) { p.event_date = c.event_date; } }
  if (has('all_day') && !!c.all_day !== !!ev.all_day) { p.all_day = !!c.all_day; }
  var allDay = has('all_day') ? !!c.all_day : !!ev.all_day;
  if (allDay) { if (ev.event_time) { p.event_time = null; } }
  else if (has('event_time')) { var tm = c.event_time ? cleanTime(c.event_time) : null; if (tm === '') { return no('time'); } if (!sameTime(tm, ev.event_time)) { p.event_time = tm; } }
  if (has('time_zone') && c.time_zone) { if (!cleanClock(c.time_zone)) { return no('clock'); } if (c.time_zone !== ev.time_zone && !allDay && (p.event_time || ev.event_time)) { p.time_zone = c.time_zone; } }
  if (hasLength(ev)) { // v55.83-ALT: only when the calendar has this column (sql/calendar-screen.sql)
    var len = ev.length_min || null; if (allDay || (p.event_time === null && !p.all_day)) { len = null; } else if (has('length_min')) { len = c.length_min ? cleanLength(c.length_min) : null; if (len === 0) { return no('length'); } }
    if (len && !(p.event_time || ev.event_time)) { len = null; } if (len !== (ev.length_min || null)) { p.length_min = len; }
  }
  if (has('event_type')) { if (KINDS.indexOf(c.event_type) === -1) { return no('bad'); } if (c.event_type !== ev.event_type) { p.event_type = c.event_type; } }
  if (has('customer_id')) { var cu = c.customer_id ? low(c.customer_id) : null; if (cu && !ID.test(cu)) { return no('customer'); } if (cu !== (ev.customer_id || null)) { p.customer_id = cu; } }
  if (has('location')) { var pl = words(c.location); if (pl.length > PLACE_MAX) { return no('long'); } if (pl !== words(ev.location)) { p.location = pl || null; } }
  if (has('join_link') && words(c.join_link) !== words(ev.join_link)) { var l = cleanLink(c.join_link); if (l === null) { return no('link'); } if (l.length > PLACE_MAX) { return no('long'); } p.join_link = l || null; }
  if (has('description')) { var d = words(c.description); if (d.length > TEXT_MAX) { return no('long'); } if (d !== words(ev.description)) { p.description = d || null; } }
  if (has('people')) {
    var ids = (Array.isArray(c.people) ? c.people : []).map(low).filter(function (x, i, a) { return a.indexOf(x) === i; });
    if (!ids.length || ids.length > PEOPLE_MAX || !ids.every(function (x) { return ID.test(x); })) { return no('people'); }
    var now = peopleOf(ev); var same = now.length === ids.length && now.every(function (x) { return ids.indexOf(x) !== -1; });
    var main = has('main') && ids.indexOf(low(c.main)) !== -1 ? low(c.main) : ids.indexOf(ev.assigned_to) !== -1 ? ev.assigned_to : ids[0];
    if (!same) { p.attendees = ids; }
    if (main !== ev.assigned_to) { p.assigned_to = main; }
  }
  if (has('recurring')) { if (c.recurring !== 'none' && REPEATS.indexOf(c.recurring) === -1) { return no('bad'); } if (c.recurring !== (ev.recurring || 'none')) { p.recurring = c.recurring; } }
  if (has('recurrence_interval')) { var n = Math.min(99, Math.max(1, Math.floor(Number(c.recurrence_interval)) || 1)); if (n !== (ev.recurrence_interval || 1)) { p.recurrence_interval = n; } }
  if (has('recurring_end')) { var e = c.recurring_end || null; if (e && !isDay(e)) { return no('date'); } if (e !== (ev.recurring_end || null)) { p.recurring_end = e; } }
  if ((p.recurring || ev.recurring || 'none') === 'none' && !p.recurring) { delete p.recurrence_interval; delete p.recurring_end; }
  return { ok: true, patch: p };
}

// ---- the reminder e-mails ----
// Only added, never taken away: an e-mail that waits for the old day is passed over when its time comes (meeting-soon.js eventMail).
export async function queueMails(db, rows, by, nowMs, only) {
  var mails = [];
  (rows || []).forEach(function (ev) {
    if (isOff(ev) || ev.completed) { return; }
    var times = reminderTimesOf(ev).filter(function (t) { return Date.parse(t.scheduled_for) > nowMs; }); if (!times.length) { return; }
    var at = bothTimes(ev); var body = '<p>Reminder: <strong>' + safe(ev.title || 'Event') + '</strong> on <strong>' + dayWords(ev.event_date) + '</strong>' + (at ? ' at <strong>' + at + '</strong>' : '') + '</p>';
    invited(ev).filter(function (p) { return !only || only.indexOf(p) !== -1; }).forEach(function (p) { times.forEach(function (t) {
      mails.push({ target_user_id: p, target_kind: 'event', target_id: ev.id, scheduled_for: t.scheduled_for, remind_type: t.remind_type, created_by: by || null, subject_snapshot: 'Upcoming: ' + (ev.title || 'Event'), body_snapshot: body });
    }); });
  });
  var ok = true;
  for (var i = 0; i < mails.length; i += 500) {
    var r = await ask(db.from('scheduled_reminders').upsert(mails.slice(i, i + 500), { onConflict: 'target_kind,target_id,target_user_id,remind_type,scheduled_for', ignoreDuplicates: true }));
    if (r.error) { ok = false; }
  }
  return { ok: ok, mails: mails.length };
}
function safe(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

// ---- the days of a repeating entry ----
export async function fillSeries(db, seriesId, nowMs, gaps) {
  var out = { series_id: seriesId, inserted: 0, skipped: 0, error: null };
  var rows = await theDays(db, { series_id: seriesId });
  if (!rows) { out.error = 'the calendar could not be read'; return out; } if (!rows.length) { out.error = 'series not found'; return out; }
  var today = todayOf(nowMs); var miss = missingDays(rows, today, gaps); var master = miss.master;
  if (!master || REPEATS.indexOf(master.recurring) === -1) { out.error = 'master is not recurring'; return out; }
  if (seriesIsOver(rows, today)) { out.over = true; return out; } // it was called off: no new days
  if (miss.days.length) {
    // people who left are not invited any more; with nobody left who works here, the entry makes no new days
    var all = peopleOf(master); var u = await ask(db.from('users').select('id, role, active').in('id', all).limit(200));
    if (u.error) { out.error = 'the team could not be read'; return out; }
    var here = all.filter(function (p) { return (u.data || []).some(function (x) { return x.id === p && isActiveUser(x); }); });
    if (!here.length) { out.nobody = true; return out; }
    var declined = saidNoToAll(rows, today).filter(function (p) { return here.indexOf(p) !== -1; }); var clock = cleanClock(master.time_zone); var yes = saidYesToAll(rows, today);
    var made = miss.days.map(function (d) {
      return Object.assign(clock ? { time_zone: clock } : {}, hasLength(master) ? { length_min: master.length_min || null } : {}, yes ? { accepted_by: yes.filter(function (p) { return here.indexOf(p) !== -1; }) } : {}, { title: master.title, event_date: d, event_time: master.event_time, event_type: master.event_type, recurring: master.recurring, recurring_end: master.recurring_end,
        recurrence_interval: master.recurrence_interval, assigned_to: here.indexOf(master.assigned_to) !== -1 ? master.assigned_to : here[0], customer_id: master.customer_id, created_by: master.created_by, series_id: seriesId, is_series_master: false,
        attendees: here, declined_by: declined, description: master.description || null, location: master.location || null, join_link: master.join_link || null, all_day: !!master.all_day });
    });
    // a day that is there already is passed over by the database itself (one day once in a repeating entry)
    var w = await ask(db.from('calendar_events').upsert(made, { onConflict: 'series_id,event_date', ignoreDuplicates: true }).select('*'));
    if (w.error) { out.error = w.error.message || 'write'; return out; }
    out.inserted = (w.data || []).length; out.skipped = made.length - out.inserted;
    await queueMails(db, w.data || [], master.created_by, nowMs);
  }
  await ask(db.from('calendar_events').update({ recurrence_horizon_until: addDays(today, 180) }).eq('id', master.id));
  return out;
}

// ---- telling the people ----
// list = [{ to: [ids], mail, say: function (by) → { id, title, body, inside, url, tag, urgent, subject, html }, files }]. Each person: an alert in the Hub
// (files: function (person) → the calendar file for that person's e-mail, or null; words = the line about it; quiet = only an e-mail)
// and on the phone, and an e-mail. Never the one who made the change. title and body stand on a locked phone, inside is only read in the Hub.
export async function tellPeople(db, me, list, env) {
  var ids = []; list.forEach(function (x) { x.to = x.to.filter(function (p, i, a) { return p && p !== me && a.indexOf(p) === i; }); x.to.forEach(function (p) { if (ids.indexOf(p) === -1) { ids.push(p); } }); });
  if (!ids.length) { return 0; }
  var got = await Promise.all([ask(db.from('users').select('id, name, role, active').in('id', ids.concat([me])).limit(200)), readRule(db, CHANGE_ALERT)]);
  if (got[0].error) { return 0; }
  var name = ''; var fine = {}; (got[0].data || []).forEach(function (u) { if (u.id === me) { name = u.name || ''; } else if (isActiveUser(u) && OUTSIDE.indexOf(u.role) === -1) { fine[u.id] = true; } });
  var ring = alertIsOn(CHANGE_ALERT, got[1] && got[1].rule); var told = {}; var jobs = [];
  var bell = ring ? await import('./phone-alerts-server') : null; var post = await import('./notify-server');
  list.forEach(function (x) {
    var to = x.to.filter(function (p) { return fine[p]; }); if (!to.length) { return; }
    to.forEach(function (p) { told[p] = true; });
    var w = x.say(name || 'Someone');
    if (bell && !x.quiet) { jobs.push(bell.ringPeople(db, to, { kind: CHANGE_ALERT, id: w.id, title: w.title, body: w.body, inside: w.inside, tag: w.tag, urgent: !!w.urgent, url: w.url }, env, { actorId: me })); }
    var has = x.files ? to.filter(function (p) { return !!x.files(p, { email: 'x' }, ''); }) : []; var plain = to.filter(function (p) { return has.indexOf(p) === -1; });
    if (plain.length && !x.quiet) { jobs.push(post.notifyServer(x.mail || 'event_scheduled', plain, w.subject, w.html, me)); }
    if (has.length) { jobs.push(post.notifyServer(x.mail || 'event_scheduled', has, w.subject, w.html + (x.words || ''), me, function (u) { return [x.files(low(u.id), u, post.fromAddress ? post.fromAddress() : '')]; })); }
  });
  var t = null; var cap = new Promise(function (r) { t = setTimeout(r, WAIT_MS); });
  await Promise.race([Promise.all(jobs.map(function (j) { return Promise.resolve(j).catch(function () { return null; }); })), cap]);
  clearTimeout(t);
  return Object.keys(told).length;
}
// ---- the calendar file of an e-mail (calendar-ics.js) ----
// For an invitation, a move, a change and a calling off: it lands in the phone's own calendar and moves there too. Only for whoever is on the entry.
var PUTS = ['added', 'moved', 'changed', 'on']; var TAKES = ['off', 'removed', 'postponed'];
var IN_WORDS = '<p>The file in this e-mail puts it into the calendar of your phone. Say yes or no in the Hub: an answer from the mail program does not reach anybody.</p>';
var OUT_WORDS = '<p>The file in this e-mail takes it out of the calendar of your phone.</p>';
function fileOf(rows, ev, one, off, now, was) {
  return function (p, u, from) {
    var f = inviteFile(rows, ev, p, { one: one, was: was, off: off, now: now, who: { mail: (u && u.email) || '', name: (u && u.name) || '' }, from: from });
    return f ? { name: f.method === 'CANCEL' ? 'cancel.ics' : 'invite.ics', type: 'text/calendar; charset=utf-8; method=' + f.method, text: f.text } : null;
  };
}
// ALL days of a repeating entry as the phones know it. When only the people or the text changed from a day on, the Hub has two entries and the
// phone still has one: both carry the same name (phone_uid of their first day). → { name, rows } or null when it could not be read
async function inPhones(db, name, days) {
  var m = await ask(db.from('calendar_events').select('*').eq('is_series_master', true).or('id.eq.' + name + ',phone_uid.eq.' + name).limit(50)); if (m.error) { return null; }
  var known = days && days.length ? low(days[0].series_id) : ''; var ids = {}; (m.data || []).forEach(function (r) { if (r.series_id && low(r.phone_uid || r.id) === name && low(r.series_id) !== known) { ids[low(r.series_id)] = true; } });
  var more = await Promise.all(Object.keys(ids).map(function (id) { return theDays(db, { series_id: id }); })); if (more.some(function (x) { return !x; })) { return null; }
  return { name: name, parts: (days ? [days] : []).concat(more) };
}
async function entryInPhones(db, ev, now) {
  if (!repeats(ev) || !ev.series_id) { return { name: low(ev.phone_uid || ev.id), rows: [ev] }; }
  var days = await theDays(db, ev); if (!days || !days.length) { return null; } var g = await inPhones(db, low(uidOf(days, ev)), days); return g && { name: g.name, own: days, rows: joined(g.parts, days, now) };
}
function joined(parts, own, now) { var today = todayOf(now); return parts.filter(function (p) { return p === own || p.some(function (r) { return r.event_date >= today && !isCalledOff(r); }); }).reduce(function (all, p) { return all.concat(p); }, []); }
// Which file goes with what is told; and when a changed entry got a name of its own and days of the old one are still to come, a second e-mail that
// ends the old one in the phone (one file holds one entry). Before sql/calendar-links.sql was run there are no files, and every e-mail is as before.
// list = as in tell → the same with files, and what else is to be sent.
async function withFiles(db, list, now) {
  var want = list.filter(function (x) { return PUTS.indexOf(x.what) !== -1 || TAKES.indexOf(x.what) !== -1; }); if (!want.length) { return list; }
  var b = want[0].d.before; var id = (want[0].d.after || b).id;
  var r = await ask(db.from('calendar_events').select('*').eq('id', id).limit(1)); var a = !r.error && (r.data || [])[0]; if (!a || !hasPhoneName(a)) { return list; }
  var g = await entryInPhones(db, a, now); if (!g) { return list; } // the days could not be read: the e-mail goes without a file
  var was = want[0].d.phone || g.name; var two = was !== g.name; var old = null; if (two) { var o = await inPhones(db, was, null); if (!o) { return list; } old = joined(o.parts, null, now); }
  var out = list.map(function (x) {
    if (want.indexOf(x) === -1) { return x; } var off = TAKES.indexOf(x.what) !== -1; var one = repeats(a) && x.d.one === true;
    if (off && two) { return Object.assign({}, x, old.length ? { files: fileOf(old, old[0], false, false, now), words: OUT_WORDS } : {}); }
    return Object.assign({}, x, { files: fileOf(g.rows, x.what === 'removed' && !repeats(a) ? Object.assign({}, a, { event_date: b.event_date, event_time: b.event_time, time_zone: b.time_zone, all_day: b.all_day }) : a, one, off, now, one ? b : null), words: off ? OUT_WORDS : IN_WORDS });
  });
  if (two && old.length) {
    var to = []; want.forEach(function (x) { if (x.what === 'moved' || x.what === 'changed') { to = to.concat(x.to); } });
    var quiet = function (who, rows, words) { if (who.length) { out.push({ to: who, quiet: true, files: fileOf(rows, rows[0], false, false, now), words: '', say: function () { var t = String(b.title || 'Entry').trim(); return { subject: 'For the calendar of your phone: ' + t, html: '<p><strong>' + safe(t) + '</strong></p><p>' + words + ' There is nothing else to do.</p>' }; } }); } };
    quiet(to, old, 'The file in this e-mail takes the old days out of the calendar of your phone. The days before the change stay as they were.');
    var stay = []; want.forEach(function (x) { if (TAKES.indexOf(x.what) !== -1) { stay = stay.concat(x.to.filter(function (p) { return g.rows.some(function (d) { return d.event_date >= todayOf(now) && !isCalledOff(d) && onIt(d).indexOf(p) !== -1; }); })); } });
    quiet(stay, g.rows, 'The file in this e-mail puts the days that you are still on into the calendar of your phone.');
  }
  return out;
}
// the same for a change of an entry: list = [{ to: [ids], what, d }]
async function tell(db, me, list, env, nowMs) {
  var all = list; try { all = await withFiles(db, list, nowMs); } catch (e) { all = list; } // the people are told either way
  return tellPeople(db, me, all.map(function (x) {
    if (x.say) { return x; }
    var ev = x.d.after || x.d.before; var at = startOf(ev); var soon = ['note', 'done', 'not_held', 'comes', 'all'].indexOf(x.what) === -1 && isFinite(at) && at > nowMs && at - nowMs < 86400000;
    return { to: x.to, files: x.files, words: x.words, mail: x.what === 'no' || x.what === 'time' ? 'event_declined' : 'event_scheduled', say: function (by) { var w = tellWords(x.what, Object.assign({}, x.d, { by: by })); return { id: low(ev.id), title: w.title, body: w.body, inside: w.inside, tag: 'meet-change-' + ev.id, urgent: soon, url: '/?meet=' + low(ev.id), subject: w.subject, html: w.html }; } };
  }), env);
}
// an entry that was made somewhere else (from a message, chat-events-server.js): the same invitation as from the Calendar
export async function tellInvited(db, me, ev, env, nowMs) {
  if (peopleOf(ev).some(function (p) { return p !== low(me); })) { try { await db.from('calendar_events').update({ accepted_by: [] }).eq('id', ev.id).is('accepted_by', null); } catch (e) { /* the invitation goes out either way */ } } // they are asked if they can come; before the script was run nothing happens here
  return tell(db, low(me), [{ to: peopleOf(ev), what: 'added', d: { before: ev, after: ev } }], env, Number(nowMs) || Date.now());
}
// everybody on it who is still coming, and the person who made it
function onIt(ev) { return invited(ev).concat(ev.created_by && !saidNo(ev, ev.created_by) ? [ev.created_by] : []); }
function toCome(ev, nowMs) { var at = startOf(ev); return isFinite(at) ? at > nowMs : ev.event_date >= todayOf(nowMs); }

// ---- who changed what ----
var OLD_COLS = ['title', 'event_date', 'event_time', 'time_zone', 'all_day', 'event_type', 'customer_id', 'location', 'join_link', 'description', 'attendees', 'assigned_to', 'recurring', 'recurrence_interval', 'recurring_end', 'status', 'event_status', 'length_min'];
function writeDown(db, me, ev, changed, said, nowMs) {
  var old = {}; OLD_COLS.forEach(function (k) { if (ev[k] !== undefined && ev[k] !== null) { old[k] = ev[k]; } });
  return Promise.all([
    ask(db.from('audit_log').insert({ table_name: 'calendar_events', record_id: ev.id, action: 'update', changed_by: me, old_values: old, new_values: changed })),
    ask(db.from('daily_log').insert({ user_id: me, entry_text: said.substring(0, 400), log_category: 'calendar', auto_generated: true, log_date: todayOf(nowMs) }))
  ]);
}
export async function entryHistory(db, id) {
  if (!ID.test(low(id))) { return no('bad'); }
  var e = await ask(db.from('calendar_events').select('id, series_id').eq('id', low(id)).limit(1)); if (e.error) { return no('read'); }
  var ev = (e.data || [])[0]; if (!ev) { return no('gone'); }
  var ids = [ev.id]; var first = '';
  if (ev.series_id) { var m = await ask(db.from('calendar_events').select('id').eq('series_id', ev.series_id).eq('is_series_master', true).limit(1)); first = !m.error && m.data && m.data[0] ? m.data[0].id : ''; if (first && first !== ev.id) { ids.push(first); } }
  var h = await ask(db.from('audit_log').select('id, record_id, action, changed_by, old_values, new_values, created_at').eq('table_name', 'calendar_events').in('record_id', ids).order('created_at', { ascending: false }).limit(60));
  if (h.error) { return no('read'); }
  return { ok: true, list: (h.data || []).filter(function (x) { return x.record_id === ev.id || x.action === 'create' || (x.new_values || {}).scope === 'following'; }) };
}

async function theDays(db, ev) {
  if (!ev.series_id) { return [ev]; }
  // the newest thousand (the database gives no more in one answer), and the first day, from which all are counted
  var r = await Promise.all([ask(db.from('calendar_events').select('*').eq('series_id', ev.series_id).order('event_date', { ascending: false }).limit(1000)), ask(db.from('calendar_events').select('*').eq('series_id', ev.series_id).eq('is_series_master', true).limit(5))]);
  if (r[0].error || r[1].error) { return null; }
  var rows = r[0].data || []; (r[1].data || []).forEach(function (m) { if (!rows.some(function (x) { return x.id === m.id; })) { rows.push(m); } });
  return rows;
}
async function writeLines(db, lines) { return ask(db.from('calendar_events').upsert(lines, { onConflict: 'id' }).select('id')); }
function takenAlready(e) { return String((e && e.code) || '') === '23505'; }
// the follow-up on the customer's page and its entry in the calendar are one thing: they have the same id (CRMTab.jsx)
async function followUpToo(db, ev) { return ask(db.from('follow_ups').update({ due_date: ev.event_date, due_time: ev.event_time || null, assigned_to: ev.assigned_to || null }).eq('id', ev.id)); }

// v55.83-ALV — "this one and all after it" also touches whoever is only on one of the later days: they are told by their own first day of these.
// was = the days as they were, now = the lines that were written, ev = the chosen day (its own people are told already), known = who that is
function laterPeople(was, lines, ev, known, today, words) {
  var by = {}; lines.forEach(function (l) { by[low(l.id)] = l; }); var had = {}; var out = [];
  was.filter(function (r) { return r.id !== ev.id && r.event_date > ev.event_date && r.event_date >= today && by[low(r.id)]; }).sort(function (a, b) { return a.event_date < b.event_date ? -1 : 1; }).forEach(function (r) {
    var n = Object.assign({}, r, by[low(r.id)]); var what = words(r, n); if (!what) { return; }
    var to = onIt(what === 'on' ? n : r).filter(function (p) { return known.indexOf(p) === -1 && !had[p]; }); if (!to.length) { return; }
    var off = to.filter(function (p) { return what !== 'off' && onIt(n).indexOf(p) === -1; }); var stay = to.filter(function (p) { return off.indexOf(p) === -1; });
    if (off.length) { out.push({ to: off, what: 'removed', d: { before: r, after: n, all: true } }); } if (stay.length && what !== 'people') { out.push({ to: stay, what: what, d: { before: r, after: n, all: true } }); }
    to.forEach(function (p) { if (what !== 'people' || off.indexOf(p) !== -1) { had[p] = true; } });
  });
  return out;
}

// The name of a changed repeating entry in the phones: it keeps the one it has when only the people or the text changed, or when no other day of that
// name is still to come. Else it gets a new one, and the other days keep the old one. → { was, name } or null (no such column yet, or not read)
var RHYTHM = ['event_date', 'event_time', 'time_zone', 'all_day', 'recurring', 'recurrence_interval', 'title', 'length_min'];
async function phoneName(db, rows, ev, patch, today) {
  if (!hasPhoneName(ev)) { return null; } var g = await inPhones(db, low(uidOf(rows, ev)), rows); if (!g) { return null; }
  var others = g.parts.some(function (p) { return p.some(function (r) { return r.event_date >= today && !isCalledOff(r) && !(low(r.series_id) === low(ev.series_id) && r.event_date >= ev.event_date); }); });
  return { was: g.name, name: others && RHYTHM.some(function (k) { return Object.prototype.hasOwnProperty.call(patch, k); }) ? newUUID() : g.name };
}

export async function changeEntry(db, who, b, env, nowMs) {
  var me = low(who && who.id); var now = Number(nowMs) || Date.now(); var today = todayOf(now); var iso = new Date(now).toISOString();
  var id = low(b && b.id); var action = String((b && b.action) || ''); var following = b && b.scope === 'following';
  if (!ID.test(id) || !ID.test(me)) { return no('bad'); }
  if (action === 'done') { return finish(db, me, who, id, b, now, iso, env); }
  var got = await ask(db.from('calendar_events').select('*').eq('id', id).limit(1)); if (got.error) { return no('read'); }
  var ev = (got.data || [])[0]; if (!ev) { return no('gone'); }
  if (action === 'answer') { return answer(db, me, ev, b, following && repeats(ev), env, now, today); }
  if (action === 'note') { return noteOn(db, me, who, ev, b, env, now, iso); }
  if (!mayChange(ev, me, who.role)) { return no('not_yours'); }
  if (action === 'take') { return takeTime(db, who, ev, b, env, now); }
  if (action === 'keep') { return keepTime(db, me, ev, b, env, now, today); }
  if (action === 'held') { return hasStarted(ev, now) ? finish(db, me, who, id, b, now, iso, env) : no('early'); }
  if (action === 'not_held') { return notHeld(db, me, ev, b, env, now, iso); }
  var reason = words(b.reason).substring(0, 500);
  following = following && repeats(ev);
  if (following && ev.event_date < today) { return no('over'); }
  if (action === 'cancel') { return callOff(db, me, ev, reason, following, env, now, iso); }
  if (action === 'restore') { return putBack(db, me, ev, following, env, now, today); }
  if (action !== 'save' && action !== 'postpone') { return no('bad'); }
  if (isCalledOff(ev)) { return no('off'); }
  if (action === 'postpone' && !b.date) { return postpone(db, me, ev, reason, env, now); }

  var clean = cleanChange(ev, action === 'postpone' ? Object.assign({ event_date: b.date }, b.change || {}) : b.change || {});
  if (!clean.ok) { return clean; }
  var patch = clean.patch; var keys = Object.keys(patch);
  if (!keys.length && ev.event_status !== 'postponed') { return Object.assign(no('nothing'), { same: true }); }
  var after = Object.assign({}, ev, patch); var move = moved(ev, after);
  if (after.event_time && !after.all_day && move && !cleanClock(after.time_zone)) { return no('clock'); }
  if (move && toCome(ev, now) && !toCome(after, now)) { return no('past'); }
  var rhythm = ['recurring', 'recurrence_interval', 'recurring_end'].filter(function (k) { return patch[k] !== undefined; });
  if (patch.attendees || patch.assigned_to) {
    var came = peopleOf(after).filter(function (p) { return peopleOf(ev).indexOf(p) === -1; });
    if (came.length) {
      var u = await ask(db.from('users').select('id, role, active').in('id', came).limit(PEOPLE_MAX)); if (u.error) { return no('read'); }
      if ((u.data || []).filter(function (x) { return isActiveUser(x) && OUTSIDE.indexOf(x.role) === -1; }).length !== came.length) { return no('people'); }
    }
  }
  if (patch.customer_id) { var c = await ask(db.from('customers').select('id').eq('id', patch.customer_id).limit(1)); if (c.error) { return no('read'); } if (!(c.data || []).length) { return no('customer'); } }
  var days = 1; var starts = false; var phone = null; var series = ev.series_id || null; var changedRows = []; var cameBack = []; var extra = {};

  if (repeats(ev) && rhythm.length && !following) { return no('repeat'); }
  if (following && patch.recurring === 'none') { patch = Object.assign({}, patch, { recurring_end: after.event_date }); delete patch.recurring; } // "does not repeat any more" = this is the last day
  if (following) {
    var rows = await theDays(db, ev); if (!rows) { return no('read'); }
    phone = await phoneName(db, rows, ev, patch, today); var plan = planFollowing(rows, ev, patch, { today: today, now: iso, me: me, newId: newUUID(), phone: phone ? phone.name : undefined }); if (!plan.ok) { return no(plan.why); }
    var w = await writeLines(db, plan.lines); if (w.error) { return no(takenAlready(w.error) ? 'taken' : 'write'); }
    after = plan.pivot; days = plan.days; series = plan.series; extra.gone = plan.gone; changedRows = plan.lines.filter(function (l) { return l.series_id === series && l.event_date >= after.event_date; });
    var wasOff = {}; rows.forEach(function (r) { if (isCalledOff(r)) { wasOff[r.id] = true; } }); cameBack = changedRows.filter(function (l) { return wasOff[l.id] && !isCalledOff(l); });
    if (move || rhythm.length) { var f = await fillSeries(db, series, now, true); days += f.inserted; }
  } else {
    if (repeats(ev) && patch.event_date && !ev.original_event_date) { patch.original_event_date = ev.event_date; } // it keeps its place in the rhythm
    if (move) { Object.assign(patch, askedAgain(ev)); } // moved: everybody is asked again
    else if (patch.attendees && Array.isArray(ev.accepted_by)) { patch.accepted_by = ev.accepted_by.filter(function (p) { return peopleOf(after).indexOf(p) !== -1; }); } // who is taken off and comes back later is asked again
    if ((ev.event_status === 'postponed' && (move || action === 'postpone')) || (ev.event_status === NOT_HELD && move)) { patch.event_status = null; }
    starts = !repeats(ev) && patch.recurring && patch.recurring !== 'none';
    if (starts) { if (after.recurring_end && after.recurring_end < after.event_date) { return no('end'); } series = newUUID(); Object.assign(patch, { series_id: series, is_series_master: true, original_event_date: null, recurrence_interval: after.recurrence_interval || 1 }); }
    if (!Object.keys(patch).length) { return Object.assign(no('nothing'), { same: true }); }
    var one = await ask(db.from('calendar_events').update(Object.assign({ updated_at: iso }, patch)).eq('id', ev.id).select('id'));
    if (one.error) { return no(takenAlready(one.error) ? 'taken' : 'write'); } if (!(one.data || []).length) { return no('gone'); }
    after = Object.assign({}, ev, patch); changedRows = [after];
    if (starts) { var g = await fillSeries(db, series, now, true); days += g.inserted; }
    if (move) { await followUpToo(db, after); }
  }
  var people = whoCameAndWent(ev, after); var by = { before: ev, after: after, all: following && days > 1, one: !following && !starts, phone: phone ? phone.was : '', reason: action === 'postpone' ? reason : '', parts: changeParts(ev, clean.patch) }; var list = [];
  if (by.parts.length && (people.added.length || people.removed.length)) { by.parts = by.parts.filter(function (x) { return x[0] !== 'who has it'; }); }
  { // every change, whatever it is
    var still = onIt(after).filter(function (p) { return people.added.indexOf(p) === -1; });
    if (move) { list.push({ to: still, what: 'moved', d: by }); }
    else if (by.parts.length) { list.push({ to: still, what: 'changed', d: by }); }
    if (people.added.length) { list.push({ to: people.added, what: 'added', d: by }); }
    if (people.removed.length) { list.push({ to: people.removed, what: 'removed', d: by }); }
  }
  if (following) { // and who is only on one of the later days
    var parted = by.parts; laterPeople(rows, plan.lines, ev, onIt(ev).concat(people.added, onIt(after)), today, function (r, n) { return isCalledOff(r) ? '' : isCalledOff(n) ? 'off' : moved(r, n) ? 'moved' : parted.length ? 'changed' : 'people'; }).forEach(function (x) { Object.assign(x.d, { phone: by.phone, parts: x.what === 'changed' || x.what === 'moved' ? parted : [], reason: by.reason }); list.push(x); });
  }
  var note = Object.assign({}, clean.patch, { what: action === 'postpone' ? 'save' : action, scope: following ? 'following' : 'one', days: days, series: series }, people.added.length ? { added: people.added } : {}, people.removed.length ? { removed: people.removed } : {}, reason ? { reason: reason } : {});
  var done = await Promise.all([move || people.added.length || patch.all_day !== undefined ? queueMails(db, changedRows, me, now, move ? null : people.added) : null, cameBack.length && !move ? queueMails(db, cameBack, me, now) : null, tell(db, me, list, env, now),
    writeDown(db, me, ev, note, 'Changed ' + (after.event_type || 'entry') + ': ' + after.title + ' → ' + whenWords(after) + (following ? ' and all after it' : ''), now)]);
  return Object.assign({ ok: true, id: ev.id, event: after, days: days, told: done[2] || 0 }, extra);
}

async function callOff(db, me, ev, reason, following, env, now, iso) {
  var already = isCalledOff(ev); if (already && !following) { return no('off'); }
  // one press = one moment on all its days (sameCancel): putBack brings back these and no others. A day that is off already keeps its own moment, and the days after it join it.
  var off = { status: 'cancelled', cancelled_at: (already && ev.cancelled_at) || iso, cancelled_by: me, updated_at: iso }; var days = 1; var w;
  if (following) {
    // this day, all that come after it and the new last day of the ones before it: ONE statement, so all of it is written or nothing
    var all = await theDays(db, ev); if (!all) { return no('read'); }
    var last = addDays(ev.event_date, -1); var later = all.filter(function (r) { return r.event_date > ev.event_date && !isCalledOff(r); });
    if (already && !later.length) { return no('off'); }
    var before = all.filter(function (r) { return r.event_date < ev.event_date && (!r.recurring_end || r.recurring_end > last); }); // an earlier end stays
    w = await writeLines(db, [offLine(ev, already ? { cancelled_at: off.cancelled_at } : Object.assign({ cancellation_reason: reason || null }, off))]
      .concat(later.map(function (r) { return offLine(r, Object.assign({ cancellation_reason: WITH_SERIES + reason }, off)); }), before.map(function (r) { return offLine(r, { recurring_end: last }); })));
    if (w.error) { return no('write'); } days += later.length;
  } else {
    w = await ask(db.from('calendar_events').update(Object.assign({ cancellation_reason: reason || null }, off)).eq('id', ev.id).select('id'));
    if (w.error) { return no('write'); } if (!(w.data || []).length) { return no('gone'); }
  }
  var list = [{ to: onIt(ev), what: 'off', d: { before: ev, after: ev, all: following && days > 1, one: !following, reason: reason } }];
  if (following) { list = list.concat(laterPeople(all, later.map(function (r) { return Object.assign({ id: r.id }, off); }), ev, onIt(ev), todayOf(now), function (r) { return isCalledOff(r) ? '' : 'off'; }).map(function (x) { x.d.after = x.d.before; x.d.reason = reason; return x; })); }
  var done = await Promise.all([tell(db, me, list, env, now), writeDown(db, me, ev, Object.assign({ what: 'cancel', scope: following ? 'following' : 'one', days: days, series: ev.series_id || null }, reason ? { reason: reason } : {}),
    'Called off ' + (ev.event_type || 'entry') + ': ' + ev.title + ' on ' + whenWords(ev) + (following ? ' and all after it' : ''), now)]);
  return { ok: true, id: ev.id, event: Object.assign({}, ev, off, { cancellation_reason: reason || null }), days: days, told: done[0] || 0 };
}

// only the columns a calling off touches (with the two that every line needs): everything else of the day stays as it is now
function offLine(r, x) { return Object.assign({ id: r.id, title: r.title, event_date: r.event_date, recurring_end: r.recurring_end || null, status: r.status || 'scheduled', cancelled_at: r.cancelled_at || null, cancelled_by: r.cancelled_by || null, cancellation_reason: r.cancellation_reason || null, updated_at: r.updated_at || null }, x); }

async function putBack(db, me, ev, following, env, now, today) {
  if (!isCalledOff(ev)) { return no('on'); }
  var back = { status: 'scheduled', cancelled_at: null, cancelled_by: null, cancellation_reason: null, updated_at: new Date(now).toISOString() }; var rows = [ev]; var event_status = ev.event_status === 'cancelled' || ev.event_status === 'canceled' ? null : ev.event_status;
  if (following) {
    var all = await theDays(db, ev); if (!all) { return no('read'); }
    var mine = all.filter(function (r) { return r.id !== ev.id && r.event_date > ev.event_date && r.event_date >= today && sameCancel(r, ev) && (!ev.recurring_end || r.event_date <= ev.recurring_end); }); // only what was called off with this day, up to its own end
    var before = all.filter(function (r) { return r.event_date < ev.event_date && (r.recurring_end || null) !== (ev.recurring_end || null); });
    rows = rows.concat(mine);
    var w = await writeLines(db, [planLine(Object.assign({}, ev, back, { event_status: event_status || null }))].concat(mine.map(function (r) { return planLine(Object.assign({}, r, back)); }), before.map(function (r) { return planLine(Object.assign({}, r, { recurring_end: ev.recurring_end || null })); })));
    if (w.error) { return no('write'); }
    await fillSeries(db, ev.series_id, now, false);
  } else {
    var o = await ask(db.from('calendar_events').update(Object.assign({}, back, { event_status: event_status || null })).eq('id', ev.id).select('id')); if (o.error) { return no('write'); } if (!(o.data || []).length) { return no('gone'); }
  }
  var after = Object.assign({}, ev, back, { event_status: event_status || null });
  var list = [{ to: onIt(ev), what: 'on', d: { before: ev, after: after, all: rows.length > 1, one: !following } }]; if (following) { list = list.concat(laterPeople(mine, mine.map(function (r) { return Object.assign({ id: r.id }, back); }), ev, onIt(ev), today, function () { return 'on'; })); }
  var done = await Promise.all([tell(db, me, list, env, now), queueMails(db, rows.map(function (r) { return Object.assign({}, r, back, { event_status: null }); }), me, now),
    writeDown(db, me, ev, { what: 'restore', scope: following ? 'following' : 'one', days: rows.length, series: ev.series_id || null }, 'Put back ' + (ev.event_type || 'entry') + ': ' + ev.title + ' on ' + whenWords(ev), now)]);
  return { ok: true, id: ev.id, event: after, days: rows.length, told: done[0] || 0 };
}

// postponed with no new day yet: it stands on its old day, marked, rings nobody, and waits for a new date
async function postpone(db, me, ev, reason, env, now) {
  if (ev.event_status === 'postponed') { return no('nothing'); }
  var w = await ask(db.from('calendar_events').update({ event_status: 'postponed', updated_at: new Date(now).toISOString() }).eq('id', ev.id).select('id')); if (w.error) { return no('write'); } if (!(w.data || []).length) { return no('gone'); }
  var done = await Promise.all([tell(db, me, [{ to: onIt(ev), what: 'postponed', d: { before: ev, after: ev, one: true, reason: reason } }], env, now), writeDown(db, me, ev, Object.assign({ what: 'postpone', scope: 'one' }, reason ? { reason: reason } : {}), 'Postponed ' + (ev.event_type || 'entry') + ': ' + ev.title + ', no new date yet', now)]);
  return { ok: true, id: ev.id, event: Object.assign({}, ev, { event_status: 'postponed' }), days: 1, told: done[0] || 0 };
}

// Another time that somebody asks for: { ok, time } or { ok: false, why }.
export function cleanOther(ev, b, nowMs) {
  var date = String(b.date || ''); var time = cleanTime(b.time); var clock = cleanClock(b.clock); var say = words(b.words != null ? b.words : b.reason).replace(/\s+/g, ' ').substring(0, 200);
  if (!isDay(date)) { return no('date'); } if (!time) { return no('time'); } if (!clock) { return no('clock'); }
  var at = momentOf(date, time, clock); if (!isFinite(at)) { return no('time'); } if (at <= nowMs) { return no('past'); } if (at === startOf(ev)) { return no('same_time'); }
  return { ok: true, time: Object.assign({ date: date, time: time.substring(0, 5), clock: clock, scope: b.scope === 'following' && repeats(ev) ? 'following' : 'one', at: new Date(nowMs).toISOString() }, say ? { words: say } : {}) };
}
// this day, or this one and all after it, as far as the person is on them
async function daysFor(db, ev, person, following) {
  if (!following) { return [ev]; } var all = await theDays(db, ev);
  return all && [ev].concat(all.filter(function (r) { return r.event_date > ev.event_date && r.id !== ev.id && !isCalledOff(r) && peopleOf(r).indexOf(person) !== -1; }));
}
// One person's answer is written by the database in one go (public.calendar_answer), so two people who press at the same moment both stay.
function writeAnswer(db, person, rows, what, reason, time) { return ask(db.rpc('calendar_answer', { p_person: person, p_ids: rows.map(function (r) { return r.id; }), p_answer: what, p_reason: reason || null, p_time: time || null })); }

// Yes, No or another time, of a person who is invited
async function answer(db, me, ev, b, following, env, now, today) {
  if (!mayAnswer(ev, me)) { return no('not_invited'); }
  if (isCalledOff(ev)) { return no('off'); }
  if (ev.event_date < today) { return no('past'); }
  var ready = hasAnswers(ev); var what = b.answer === 'time' ? 'time' : b.answer === 'yes' || (b.answer === undefined && b.yes === true) ? 'yes' : 'no'; var yes = what === 'yes'; var reason = what === 'no' ? words(b.reason).substring(0, 300) : ''; var time = null;
  if (what === 'time') {
    if (!ready) { return no('not_ready'); } if (ASKED_KINDS.indexOf(ev.event_type) === -1) { return no('bad'); } if (hasStarted(ev, now)) { return no('past'); }
    var t = cleanOther(ev, Object.assign({}, b, { scope: following ? 'following' : 'one' }), now); if (!t.ok) { return t; } time = t.time;
  }
  var rows = await daysFor(db, ev, me, following); if (!rows) { return no('read'); }
  var change = rows.filter(function (r) { return what === 'time' ? true : saidNo(r, me) === yes || !!otherTimeOf(r, me) || (yes && ready && !saidYes(r, me)) || (!yes && reason && (r.decline_reasons || {})[me] !== reason); });
  if (!change.length) { return Object.assign(no('nothing'), { same: true }); }
  var wasNo = change.filter(function (r) { return saidNo(r, me); }); var after = ev; var w;
  if (ready) {
    w = await writeAnswer(db, me, change, what, reason, time); if (w.error) { return no('write'); }
    var now1 = (Array.isArray(w.data) ? w.data : []).filter(function (x) { return x && x.id === ev.id; })[0]; if (now1) { after = Object.assign({}, ev, now1); }
  } else { // before the script: only Yes and No, as it was
    var next = change.map(function (r) {
      var why = Object.assign({}, r.decline_reasons || {}); delete why[me]; if (!yes && reason) { why[me] = reason; }
      return { id: r.id, title: r.title, event_date: r.event_date, declined_by: (r.declined_by || []).filter(function (p) { return p !== me; }).concat(yes ? [] : [me]), decline_reasons: why };
    });
    w = await writeLines(db, next); if (w.error) { return no('write'); }
    var mine = next.filter(function (n) { return n.id === ev.id; })[0]; if (mine) { after = Object.assign({}, ev, mine); }
  }
  // Who made it hears every No, every other time and every "after all". A plain Yes rings once: when the last one has answered.
  var d = { before: ev, after: after, all: change.length > 1, reason: reason }; var say = what;
  if (what === 'time') { d.time = time; d.reason = time.words || ''; }
  if (yes && !wasNo.length) {
    var a = answersOf(after); var asked = peopleOf(after).filter(function (p) { return p !== ev.created_by; }); say = a.open.length || !Array.isArray(after.accepted_by) ? '' : asked.length === 1 ? 'comes' : 'all';
    var out = asked.filter(function (p) { return a.no.indexOf(p) !== -1; }).length; var others = asked.filter(function (p) { return a.time.indexOf(p) !== -1; }).length;
    d.count = 'Yes: ' + (asked.length - out - others) + ' · No: ' + out + (others ? ' · Another time: ' + others : '');
  }
  var done = await Promise.all([say ? tell(db, me, [{ to: [ev.created_by, ev.assigned_to], what: say, d: d }], env, now) : 0,
    yes && wasNo.length ? queueMails(db, wasNo.map(function (r) { return Object.assign({}, r, { declined_by: (r.declined_by || []).filter(function (p) { return p !== me; }) }); }), me, now, [me]) : null,
    writeDown(db, me, ev, Object.assign({ what: 'answer', answer: what, yes: yes, scope: following ? 'following' : 'one', days: change.length }, reason ? { reason: reason } : {}, time ? { time: time } : {}, yes && wasNo.length ? { after_no: true } : {}),
      (yes ? 'Accepted: ' : time ? 'Asked for another time: ' : 'Declined: ') + ev.title + ' on ' + whenWords(ev), now)]);
  return { ok: true, id: ev.id, event: after, days: change.length, told: done[0] || 0 };
}
function hasStarted(ev, nowMs) { var at = startOf(ev); return isFinite(at) ? at <= nowMs : ev.event_date <= todayOf(nowMs); }

// "Move it to this time": the same as moving it in the calendar, so everybody is told and asked again. Who asked for that time comes.
async function takeTime(db, who, ev, b, env, now) {
  var p = low(b.person); var t = otherTimeOf(ev, p); if (!t) { return no('time_gone'); } var following = t.scope === 'following' && repeats(ev);
  var r = await changeEntry(db, who, { id: ev.id, action: 'save', scope: following ? 'following' : 'one', change: { event_date: t.date, event_time: t.time, time_zone: t.clock, all_day: false } }, env, now);
  if (!r.ok) { return r; }
  var rows = await daysFor(db, r.event, p, following); if (rows) { await writeAnswer(db, p, rows, 'yes'); } // if this one fails they are only asked once more
  return r;
}
// "Keep it": it stays, and who asked for another time is told and says Yes or No
async function keepTime(db, me, ev, b, env, now, today) {
  var p = low(b.person); var t = otherTimeOf(ev, p); if (!t) { return no('time_gone'); }
  var rows = await daysFor(db, ev, p, t.scope === 'following' && repeats(ev)); if (!rows) { return no('read'); }
  var w = await writeAnswer(db, p, rows, 'open'); if (w.error) { return no('write'); }
  var mine = (Array.isArray(w.data) ? w.data : []).filter(function (x) { return x && x.id === ev.id; })[0]; var after = mine ? Object.assign({}, ev, mine) : ev;
  var done = await Promise.all([ev.event_date >= today ? tell(db, me, [{ to: [p], what: 'kept', d: { before: ev, after: after, all: rows.length > 1, time: t } }], env, now) : 0,
    writeDown(db, me, ev, { what: 'kept', person: p, time: t, scope: rows.length > 1 ? 'following' : 'one', days: rows.length }, 'Kept the time of ' + ev.title + ': ' + whenWords(ev), now)]);
  return { ok: true, id: ev.id, event: after, days: rows.length, told: done[0] || 0 };
}

// It did not take place. (That it did is "done", see finish.) The reason stands on the entry; "Held" after it takes this back.
async function notHeld(db, me, ev, b, env, now, iso) {
  var reason = words(b.reason).replace(/\s+/g, ' ').substring(0, 300);
  if (!hasAnswers(ev)) { return no('not_ready'); } if (isCalledOff(ev)) { return no('off'); } if (ev.completed) { return no('held'); } if (!hasStarted(ev, now)) { return no('early'); } if (!reason) { return no('reason'); }
  if (ev.event_status === NOT_HELD && ev.not_held_reason === reason) { return Object.assign(no('nothing'), { same: true }); }
  var next = { event_status: NOT_HELD, not_held_reason: reason, updated_at: iso };
  var w = await ask(db.from('calendar_events').update(next).eq('id', ev.id).select('id')); if (w.error) { return no('write'); } if (!(w.data || []).length) { return no('gone'); }
  var done = await Promise.all([tell(db, me, [{ to: onIt(ev), what: 'not_held', d: { before: ev, after: ev, reason: reason } }], env, now), writeDown(db, me, ev, { what: 'not_held', reason: reason }, 'Did not take place: ' + ev.title + ' on ' + whenWords(ev) + ': ' + reason, now)]);
  return { ok: true, id: ev.id, event: Object.assign({}, ev, next), days: 1, told: done[0] || 0 };
}

// It is done: an entry that is not a meeting (a meeting has its own check-in), and the follow-up on the customer's page together with it,
// from whichever of the two it was pressed. crm = the person may work on the customers' page.
async function finish(db, me, who, id, b, now, iso, env) {
  var got = await Promise.all([ask(db.from('calendar_events').select('*').eq('id', id).limit(1)), ask(db.from('follow_ups').select('*').eq('id', id).limit(1))]);
  if (got[0].error || got[1].error) { return no('read'); }
  var ev = (got[0].data || [])[0]; var fu = (got[1].data || [])[0]; if (!ev && !fu) { return no('gone'); }
  if (!(fu && (who.crm || fu.assigned_to === me || fu.created_by === me)) && !(ev && (mayChange(ev, me, who.role) || peopleOf(ev).indexOf(me) !== -1))) { return no('not_yours'); }
  var rows = ev ? [ev] : [];
  if (!ev && fu.customer_id && fu.due_date) { // from before v55.83-ALQ: the entry (or two of them) of its own, found by its title
    var old = await ask(db.from('calendar_events').select('*').eq('customer_id', fu.customer_id).eq('event_date', fu.due_date).eq('completed', false).limit(50));
    rows = (old.data || []).filter(function (r) { return String(r.title || '').replace(/^\[Assigned\] /, '').indexOf('Follow-up: ' + fu.task + ' (') === 0; });
  }
  if (ev && isCalledOff(ev) && !fu) { return no('off'); }
  var ids = rows.filter(function (r) { return !r.completed && !isCalledOff(r); }).map(function (r) { return r.id; });
  if (ids.length) {
    // a meeting counts as a check-in only for somebody who was on it: the person who made it for others was not there
    var there = !(ev && ev.event_type === 'meeting') || (peopleOf(ev).indexOf(me) !== -1 && !saidNo(ev, me));
    var its1 = Object.assign({ completed: true, event_status: 'attended', updated_at: iso }, there && !(ev && ev.checked_in_at) ? { checked_in_at: iso, checked_in_by: me } : {}, rows.some(function (r) { return r.not_held_reason; }) ? { not_held_reason: null } : {});
    var w = await ask(db.from('calendar_events').update(its1).in('id', ids).select('id')); if (w.error) { return no('write'); }
  }
  if (fu && !fu.completed) { var f = await ask(db.from('follow_ups').update({ completed: true, completed_at: iso }).eq('id', id).select('id')); if (f.error) { return no('write'); } }
  if (!ids.length && !(fu && !fu.completed)) { return Object.assign(no('nothing'), { same: true }); }
  var told = 0; if (rows.length) {
    var its = []; rows.forEach(function (r) { its = its.concat(onIt(r)); });
    var quiet = b.action === 'held' && rows[0].event_type === 'meeting'; // like a check-in: whoever was there knows it
    told = (await Promise.all([quiet ? 0 : tell(db, me, [{ to: its, what: 'done', d: { before: rows[0], after: rows[0] } }], env, now), writeDown(db, me, rows[0], { what: b.action === 'held' ? 'held' : 'done', completed: true }, (b.action === 'held' ? 'Took place: ' : 'Done: ') + rows[0].title, now)]))[0];
  }
  return { ok: true, id: id, event: ev ? Object.assign({}, ev, ids.length ? its1 : { completed: true }) : null, days: 1, told: told };
}

// The notes of an entry. b.op: add { text, kind } | edit { note, text } | tick { note, done } | out { note }. Taking a note out keeps its words
// in the log (never deleted); only the person who wrote it, or a manager, changes or takes it out.
var NOTE_NEW = { note: 'new note', decision: 'new decision', action_item: 'new job' };
async function noteOn(db, me, who, ev, b, env, now, iso) {
  var op = String(b.op || 'add'); var text = words(b.text); var kind = NOTE_NEW[b.kind] ? b.kind : 'note'; var said = ''; var shown = text; var old = null;
  if ((op === 'add' || op === 'edit') && !text) { return no('note'); } if (text.length > 8000) { return no('long'); }
  if (op !== 'add') {
    if (['edit', 'tick', 'out'].indexOf(op) === -1 || !ID.test(low(b.note))) { return no('bad'); }
    var got = await ask(db.from('meeting_notes').select('*').eq('id', low(b.note)).eq('event_id', ev.id).limit(1)); if (got.error) { return no('read'); }
    old = (got.data || [])[0]; if (!old) { return no('note_gone'); }
    if (old.note_text === NOTE_OUT) { return no('note_gone'); }
    if (op !== 'tick' && old.author_id !== me && who.role !== 'admin' && who.role !== 'super_admin') { return no('note_yours'); }
  }
  var w;
  if (op === 'add') { said = NOTE_NEW[kind]; w = await ask(db.from('meeting_notes').insert({ event_id: ev.id, author_id: me, note_text: text, note_kind: kind }).select('id')); }
  else {
    var next = op === 'tick' ? { is_completed: b.done === true, completed_at: b.done === true ? iso : null, completed_by: b.done === true ? me : null } : { note_text: op === 'out' ? NOTE_OUT : text, updated_at: iso };
    if (op !== 'tick') { // the old words first: without them nothing is changed
      var kept = await ask(db.from('audit_log').insert({ table_name: 'meeting_notes', record_id: old.id, action: 'update', changed_by: me, old_values: { note_text: old.note_text, note_kind: old.note_kind, author_id: old.author_id }, new_values: Object.assign({ what: op }, next) })); if (kept.error) { return no('write'); }
    }
    said = op === 'edit' ? 'note changed' : op === 'out' ? 'note taken out' : b.done === true ? 'job is done' : 'job is open again'; shown = op === 'out' ? '' : op === 'tick' ? old.note_text : text;
    w = await ask(db.from('meeting_notes').update(next).eq('id', old.id).select('id'));
  }
  if (w.error) { return no('write'); } if (!(w.data || []).length) { return no('note_gone'); }
  var done = await Promise.all([tell(db, me, [{ to: onIt(ev), what: 'note', d: { before: ev, after: ev, note: { words: said, text: shown } } }], env, now), writeDown(db, me, ev, { what: 'note', words: said }, said.replace(/^./, function (c) { return c.toUpperCase(); }) + ': ' + ev.title + (shown ? ': ' + shown.substring(0, 200) : ''), now)]);
  return { ok: true, id: ev.id, event: ev, note: w.data[0].id, days: 1, told: done[0] || 0 };
}

// Somebody said on which clock the time of an old entry is (public.calendar_clock_set wrote it already). Until then it was read as Cairo time, so
// "New York time" means another hour for everybody on it: they are told.
export async function clockSaid(db, me, ev, zone, env, nowMs) {
  var now = Number(nowMs) || Date.now(); var after = Object.assign({}, ev, { time_zone: zone }); var move = moved(ev, after); var all = repeats(ev);
  var done = await Promise.all([move && !isCalledOff(ev) ? tell(db, low(me), [{ to: onIt(ev), what: 'moved', d: { before: ev, after: after, all: all } }], env, now) : 0,
    writeDown(db, low(me), ev, { what: 'clock', time_zone: zone, scope: all ? 'following' : 'one' }, 'Said the clock of ' + ev.title + ': ' + whenWords(after), now)]);
  return done[0] || 0;
}

// A new entry: the Calendar, the page of a customer and the assistant all make them this way. Its maker, its clock, the people on it told, the
// e-mails waiting, the days of a repeating one in the calendar at once, and written down.
//   b = { id, title, date, time, clock, length (minutes), type, about, place, link, customer, people (the first is the main one), repeat, every, until, task }
//   id   = chosen by the screen: pressed twice, or sent again after a lost answer, it is still one entry
//   task = a follow-up: it also stands on the page of the customer, under the same id
export async function addEntry(db, who, b, env, nowMs) {
  var me = low(who && who.id); var now = Number(nowMs) || Date.now(); var given = low(b.id); if (!ID.test(me) || (given && !ID.test(given))) { return no('bad'); }
  var people = (Array.isArray(b.people) && b.people.length ? b.people : [me]).map(low).filter(function (p, i, a) { return a.indexOf(p) === i; });
  var many = REPEATS.indexOf(b.repeat) !== -1; if (b.repeat && b.repeat !== 'none' && !many) { return no('bad'); }
  var blank = { title: '', event_date: '', event_type: '', attendees: [], assigned_to: null, all_day: false };
  if (b.length) { var col = await ask(db.from('calendar_events').select('length_min').limit(1)); if (!col.error) { blank.length_min = null; } else if (!notThere(col.error)) { return no('read'); } } // only when the script was not run yet it is saved without a length
  var asks = false; if (people.some(function (p) { return p !== me; })) { var col2 = await ask(db.from('calendar_events').select('accepted_by').limit(1)); asks = !col2.error; } // the others are asked if they can come (sql/calendar-results.sql)
  var c = cleanChange(blank, Object.assign({ title: b.title, event_date: b.date, event_time: b.time || null, time_zone: b.clock || null, event_type: KINDS.indexOf(b.type) === -1 ? 'meeting' : b.type, length_min: b.length || null, description: b.about || '', location: b.place || '', join_link: b.link || '',
    customer_id: b.customer || null, people: people }, many ? { recurring: b.repeat, recurrence_interval: b.every || 1, recurring_end: b.until || null } : {}));
  if (!c.ok) { return c; }
  if (c.patch.event_time && !cleanClock(c.patch.time_zone) && b.from !== 'assistant') { return no('clock'); } // the assistant: nobody said it, so the Hub asks the person in the calendar
  if (many && c.patch.recurring_end && c.patch.recurring_end < c.patch.event_date) { return no('end'); }
  var u = await ask(db.from('users').select('id, role, active').in('id', people).limit(PEOPLE_MAX)); if (u.error) { return no('read'); }
  if ((u.data || []).filter(function (x) { return isActiveUser(x) && OUTSIDE.indexOf(x.role) === -1; }).length !== people.length) { return no('people'); }
  if (c.patch.customer_id) { var cu = await ask(db.from('customers').select('id').eq('id', c.patch.customer_id).limit(1)); if (cu.error) { return no('read'); } if (!(cu.data || []).length) { return no('customer'); } }
  var row = Object.assign({ id: given || newUUID(), created_by: me, status: 'scheduled', recurring: 'none', all_day: !c.patch.event_time }, c.patch, { attendees: people, assigned_to: people[0] }, many ? { series_id: newUUID(), is_series_master: true, recurrence_interval: c.patch.recurrence_interval || 1 } : {}, asks ? { accepted_by: [] } : {});
  var task = words(b.task).substring(0, 500); var fresh = null;
  if (task) {
    if (!row.customer_id) { return no('customer'); }
    var f = await ask(db.from('follow_ups').insert({ id: row.id, customer_id: row.customer_id, task: task, due_date: row.event_date, due_time: row.event_time || null, assigned_to: people[0], created_by: me }));
    if (f.error && !takenAlready(f.error)) { return no('write'); }
  }
  var w = await ask(db.from('calendar_events').insert(row));
  if (w.error) {
    if (!takenAlready(w.error)) { return no('write'); }
    var there = await ask(db.from('calendar_events').select('*').eq('id', row.id).limit(1)); fresh = !there.error && (there.data || [])[0];
    return fresh && fresh.created_by === me ? { ok: true, id: row.id, event: fresh, days: 1, told: 0, again: true } : no('write');
  }
  var days = 1; if (many) { var g = await fillSeries(db, row.series_id, now, true); days += g.inserted; }
  var done = await Promise.all([tell(db, me, toCome(row, now) ? [{ to: people, what: 'added', d: { before: row, after: row, all: days > 1 } }] : [], env, now), queueMails(db, [row], me, now),
    ask(db.from('audit_log').insert({ table_name: 'calendar_events', record_id: row.id, action: 'create', changed_by: me, new_values: Object.assign({}, c.patch, b.from ? { made_by: b.from } : {}) })),
    ask(db.from('daily_log').insert({ user_id: me, entry_text: ('Created ' + row.event_type + ': ' + row.title + ' on ' + whenWords(row) + (days > 1 ? ' (' + repeatWords(row).toLowerCase() + ')' : '')).substring(0, 400), log_category: 'calendar', auto_generated: true, log_date: todayOf(now) }))]);
  return { ok: true, id: row.id, event: row, days: days, told: done[0] || 0 };
}

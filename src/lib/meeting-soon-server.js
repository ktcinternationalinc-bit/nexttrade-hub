// v55.83-ALK — rings everybody invited 15 minutes before a meeting (meeting-soon.js says which, who and what). Once a minute, from
// /api/meetings/soon. One small read of three days of the calendar; nothing more when no meeting is near.
// Each person is rung ONCE per start: one line is added to hub_alert_marks first, and the database refuses the same line twice.
// v55.83-ALQ: calls and visits too; a reminder 15 minutes before and at its own time.
// It changes no meeting and never throws. SWC-safe: var + string concatenation only.
import { pushKeys, ringPeople, devicesOf } from './phone-alerts-server';
import { MARKS_TABLE, alertIsOn } from './alert-rules';
import { readRule, OUTSIDE } from './alert-rules-server';
import { isActiveUser } from './active-users';
import { LEADS, soonKind, daysToLook, dueNow, invited, ringOf, soonId, soonMark, soonPush } from './meeting-soon';

export var SOON_COLS = 'id, title, event_date, event_time, time_zone, event_type, status, event_status, cancelled_at, completed, all_day, assigned_to, attendees, declined_by';
async function ask(q) { try { var r = await q; return r && !r.error && Array.isArray(r.data) ? r.data : null; } catch (e) { return null; } }

export async function ringMeetingsSoon(db, env, nowMs) {
  var out = { ok: true, meetings: 0, people: 0 }; var now = Number(nowMs) || Date.now();
  try {
    if (!pushKeys(env).ready) { return Object.assign(out, { note: 'no phone alerts here' }); }
    var days = daysToLook(now);
    var rows = await ask(db.from('calendar_events').select(SOON_COLS).in('event_type', Object.keys(LEADS)).gte('event_date', days[0]).lte('event_date', days[1]).limit(300));
    if (!rows) { return { ok: false, note: 'the calendar could not be read' }; }
    var due = dueNow(rows, now);
    if (!due.length) { return out; }
    var ids = []; due.forEach(function (ev) { invited(ev).forEach(function (p) { if (ids.indexOf(p) === -1) { ids.push(p); } }); });
    var got = await Promise.all([ask(db.from('users').select('id, name, role, active').in('id', ids).limit(300)),
      ask(db.from('meeting_checkins_21').select('event_id, person').in('event_id', due.map(function (ev) { return ev.id; })).limit(500)), Promise.all(due.map(function (ev) { return soonKind(ev); }).filter(function (k, i, a) { return a.indexOf(k) === i; }).map(async function (k) { return [k, (await readRule(db, k)).rule]; }))]);
    if (!got[0]) { return { ok: false, note: 'the team could not be read' }; }
    var on = {}; got[2].forEach(function (x) { on[x[0]] = alertIsOn(x[0], x[1]); });
    due = due.filter(function (ev) { return on[soonKind(ev)]; });
    if (!due.length) { return Object.assign(out, { note: 'switched off' }); }
    var who = {}; got[0].forEach(function (u) { if (isActiveUser(u) && OUTSIDE.indexOf(u.role) === -1) { who[u.id] = u.name || ''; } });
    var here = {}; (got[1] || []).forEach(function (c) { here[c.event_id + '|' + c.person] = true; });
    var jobs = [];
    due.forEach(function (ev) {
      var all = invited(ev).filter(function (p) { return who[p] !== undefined; });
      all.filter(function (p) { return !here[ev.id + '|' + p]; }).forEach(function (p) {
        jobs.push({ ev: ev, to: p, names: all.filter(function (x) { return x !== p; }).map(function (x) { return who[x]; }) });
      });
    });
    var rang = await Promise.all(jobs.map(async function (j) {
      var dev = await devicesOf(db, [j.to]);
      if (!dev.ok) { return null; } // not known: the next minute tries again
      var w = await db.from(MARKS_TABLE).insert({ mark: soonMark(j.ev, j.to, ringOf(j.ev, now)), what: soonKind(j.ev), subject: 'MEET:' + soonId(j.ev), people: [j.to] });
      if (!w || w.error) { return null; } // rung already
      await ringPeople(db, [j.to], soonPush(j.ev, j.names, now), env, { subs: dev.subs });
      return j;
    }));
    rang = rang.filter(Boolean);
    out.people = rang.length; out.meetings = rang.map(function (j) { return j.ev.id; }).filter(function (id, i, a) { return a.indexOf(id) === i; }).length;
    return out;
  } catch (err) { return { ok: false, note: 'error' }; }
}

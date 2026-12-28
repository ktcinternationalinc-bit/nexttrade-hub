// v55.83-ALU — one reminder to somebody who was invited and did not answer yet (Max 28 Dec 2026, step 3; "no nagging"). A day before it starts,
// once for each person and entry (a repeating one: once for all its days), never when it was called off, moved away or answered. The same
// timer as the alerts before a meeting calls it (/api/meetings/soon), every five minutes. It changes no entry and never throws.
// Server only. SWC-safe: var + string concatenation only.
import { pushKeys, ringPeople, devicesOf } from './phone-alerts-server';
import { MARKS_TABLE, alertIsOn } from './alert-rules';
import { readRule, OUTSIDE } from './alert-rules-server';
import { isActiveUser } from './active-users';
import { ASKED_KINDS, peopleOf, tellWords, waitsForMe } from './calendar-rules';
import { askMark, remindsNow } from './calendar-results';
import { onClock, NEW_YORK } from './meeting-clock';
import { addDays } from './recurrence';

export var ASK_EVERY_MIN = 5;
async function read(q) { try { var r = await q; return r && !r.error && Array.isArray(r.data) ? r.data : null; } catch (e) { return null; } }

export async function askAgain(db, env, nowMs) {
  var out = { ok: true, people: 0 }; var now = Number(nowMs) || Date.now();
  try {
    if (Math.floor(now / 60000) % ASK_EVERY_MIN !== 0 || !pushKeys(env).ready) { return out; }
    var today = onClock(now, NEW_YORK).date;
    var rows = await read(db.from('calendar_events').select('*').in('event_type', ASKED_KINDS).gte('event_date', today).lte('event_date', addDays(today, 2)).limit(300));
    if (!rows) { return { ok: false, note: 'the calendar could not be read' }; }
    var jobs = [];
    rows.filter(function (ev) { return remindsNow(ev, now); }).forEach(function (ev) { peopleOf(ev).forEach(function (p) { if (waitsForMe(ev, p, now)) { jobs.push({ ev: ev, to: p }); } }); });
    if (!jobs.length) { return out; }
    var ids = jobs.map(function (j) { return j.to; }).filter(function (p, i, a) { return a.indexOf(p) === i; });
    var got = await Promise.all([read(db.from('users').select('id, role, active').in('id', ids).limit(300)), readRule(db, 'meeting_change')]);
    if (!got[0]) { return { ok: false, note: 'the team could not be read' }; } if (!alertIsOn('meeting_change', got[1] && got[1].rule)) { return Object.assign(out, { note: 'switched off' }); }
    var fine = {}; got[0].forEach(function (u) { if (isActiveUser(u) && OUTSIDE.indexOf(u.role) === -1) { fine[u.id] = true; } });
    var rang = await Promise.all(jobs.filter(function (j) { return fine[j.to]; }).map(async function (j) {
      var dev = await devicesOf(db, [j.to]); if (!dev.ok) { return 0; } // not known: five minutes later it is tried again
      var id = String(j.ev.id).toLowerCase(); var w = await db.from(MARKS_TABLE).insert({ mark: askMark(j.ev, j.to), what: 'meeting_change', subject: 'CHNG:' + id, people: [j.to] });
      if (!w || w.error) { return 0; } // reminded already
      var say = tellWords('ask', { before: j.ev, after: j.ev });
      await ringPeople(db, [j.to], { kind: 'meeting_change', id: id, title: say.title, body: say.body, inside: say.inside, tag: 'meet-change-' + id, url: '/?meet=' + id }, env, { subs: dev.subs });
      return 1;
    }));
    out.people = rang.reduce(function (n, x) { return n + x; }, 0);
    return out;
  } catch (err) { return { ok: false, note: 'error' }; }
}

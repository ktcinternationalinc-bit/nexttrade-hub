// v55.83-AKN — the daily reminder for a person whose phone or computer does not get alerts yet. Max 26 Dec 2026: "gets alerts and
// instructions until he has downloaded in both places. And reminders to those who have not done in both places."
// Once a day from 8 AM Eastern (until noon when the job was held up), every day but Sunday, until a phone AND a computer of that person get
// alerts. Only that person gets it, never the owner about somebody else. It rings where alerts reach them already; with no device it waits
// as a box in the Hub. Rung by the 10-minute job (alert-watch-server.js); the same add-only marks as every other alert. It changes nothing.
// SWC-safe: var + string concatenation only.
import { PUSH_TABLE, placesOn, setupPush } from './phone-alerts';
import { MARKS_TABLE, DAY_FROM_HOUR } from './alert-rules';
import { OUTSIDE } from './alert-rules-server';
import { MORNING_TO_HOUR, isSunday } from './ticket-reminders';
import { filterActiveUsers } from './active-users';
import { etDateStr, etHour } from './et-time';

async function ask(q) { try { var r = await q; return r && !r.error && Array.isArray(r.data) ? r.data : null; } catch (e) { return null; } }
export function setupMark(day, person) { return 'setup:' + day + ':' + String(person).toLowerCase(); }

// Answers how many people were reminded. ring(mark, to, push) = ringOnce of the job: it writes the mark first, then rings.
export async function setupMorning(db, rules, now, ring, tooLate) {
  var hour = etHour(new Date(now)); var today = etDateStr(new Date(now));
  if (!(rules.setup_both && rules.setup_both.on) || hour < DAY_FROM_HOUR || hour >= MORNING_TO_HOUR || isSunday(today)) { return 0; }
  var got = await Promise.all([ask(db.from('users').select('id, role, active').limit(500)), ask(db.from(PUSH_TABLE).select('user_id, device_label, active').eq('active', true).limit(2000)),
    ask(db.from(MARKS_TABLE).select('mark').like('mark', 'setup:' + today + ':%').limit(500))]);
  if (!got[0] || !got[1] || !got[2]) { return 0; } // not known: looked at again in 10 minutes
  var did = {}; got[2].forEach(function (m) { did[m.mark] = true; });
  var todo = filterActiveUsers(got[0]).filter(function (u) { return u.id && OUTSIDE.indexOf(u.role) === -1 && !did[setupMark(today, u.id)]; }).map(function (u) {
    return { id: u.id, places: placesOn(got[1].filter(function (s) { return s.user_id === u.id; })) };
  }).filter(function (u) { return !(u.places.phone && u.places.computer); });
  var n = 0;
  for (var i = 0; i < todo.length && !tooLate(); i++) {
    if (await ring({ mark: setupMark(today, todo[i].id), what: 'setup_both', subject: 'SETUP:both' }, [todo[i].id], setupPush(todo[i].places))) { n++; }
  }
  return n;
}

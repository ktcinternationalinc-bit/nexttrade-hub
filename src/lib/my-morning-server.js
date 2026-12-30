// v55.83-AMQ — THE ONE ALERT OF THE MORNING. Max 30 Dec 2026: "there should be an alert for all your open issues, a reminder, and then listed on one alert";
// "build it and put it live for everyone ... it starts today at the time it's built, and it's sent to everyone".
//   - at 8 AM New York (3 PM Egypt; until noon when the job was held up) every active person of the team gets one alert with the number of the own open items.
//     It opens the list (one-list.js, OneList.jsx). It takes the place of the separate daily alerts: tickets, bills, Egypt invoices, messages, alerts that are
//     not on yet, and the daily lists of the owner's own alerts (alert-watch-server.js does not ring those while this one is ON);
//   - nothing open at that moment: no alert that day. What could not be read is looked at again 10 minutes later;
//   - on a Sunday only what belongs to that very day: reminders, meetings, tickets due today, and the Egypt invoices;
//   - on the first day (START_DAY) it goes to everybody once as soon as this version is live, also with nothing open, and says that it is new;
//   - nobody opened the list in 2 hours: what the daily alerts did before stays. The person after the late tickets (Alerts & messages) hears about that
//     person's late tickets, and the next person of an own alert hears about its list, once a day.
// Rung by the 10-minute job, with the same add-only marks as every other alert. It changes no ticket, message, bill or order.
// SWC-safe: var + string concatenation only.
import { ALERT_LOG, passedPush } from './phone-alerts';
import { MARKS_TABLE, DAY_FROM_HOUR, DAY_TO_HOUR } from './alert-rules';
import { OUTSIDE, canGet, mayGet, mayHave } from './alert-rules-server';
import { MORNING_TO_HOUR, isSunday } from './ticket-reminders';
import { listsStillOpen } from './ticket-reminders-server';
import { ownForPerson, readOwn, quiet } from './own-alerts-server';
import { ownNeeds, whenRow } from './own-alerts';
import { openLinkOf, openTitle } from './open-lists';
import { loadUserPermissions } from './server-permissions';
import { arrange, listSubject, morningPush, sundayPart, LIST_SHOWN, MINE_SUBJECT } from './one-list';
import { myOneList } from './one-list-server';
import { isActiveUser } from './active-users';
import { dayStart } from './work-quality';
import { etDateStr, etHour } from './et-time';

export var START_DAY = '2026-12-30';
export var PASS_AFTER_MS = 2 * 3600000;
var AT_ONCE = 4;
var FULL_HOUR = 8.5; // until half past eight a list that is not complete is looked at once more
async function ask(q) { try { var r = await q; return r && !r.error && Array.isArray(r.data) ? r.data : null; } catch (e) { return null; } }
function low(v) { return String(v || '').toLowerCase(); }
export function mineMark(day, person) { return 'mine:' + day + ':' + low(person); }
export function minePassMark(day, what, person) { return 'minepass:' + day + ':' + what + (person ? ':' + low(person) : ''); }

// Answers how many people were rung. ring(mark, to, push) = ringOnce of the job: it writes the mark first, then rings.
export async function myMorning(db, rules, now, ring, tooLate) {
  var hour = etHour(new Date(now)); var today = etDateStr(new Date(now)); var start = today === START_DAY; var sunday = isSunday(today);
  if (!(rules.my_items && rules.my_items.on) || hour < DAY_FROM_HOUR || hour >= (start ? DAY_TO_HOUR : MORNING_TO_HOUR)) { return 0; }
  var got = await Promise.all([ask(db.from('users').select('id, role, active').limit(500)), ask(db.from(MARKS_TABLE).select('mark').like('mark', 'mine:' + today + ':%').limit(500))]);
  if (!got[0] || !got[1]) { return 0; }
  var did = {}; got[1].forEach(function (m) { did[m.mark] = true; });
  var todo = got[0].filter(function (u) { return u && u.id && isActiveUser(u) && OUTSIDE.indexOf(u.role) === -1 && !did[mineMark(today, u.id)]; }).map(function (u) { return low(u.id); });
  var n = 0;
  var one = async function (id) {
    var l = null; try { var ctx = await loadUserPermissions(db, id); l = ctx && !(ctx.readError && ctx.isSuperAdmin !== true) ? await myOneList(db, id, ctx, now) : null; } catch (e) { l = null; }
    if (!l || !l.ok || tooLate()) { return; }
    if (l.lost.length && now < dayStart(today) + FULL_HOUR * 3600000) { return; }
    var f = arrange(sunday && !start ? sundayPart(l.things) : l.things); var some = f.n || f.apart.some(function (g) { return g.key !== 'news'; });
    if (!some && !start) { // nothing is open: no alert. That is written down (with nobody in it), so what comes in later this morning rings by itself and not twice
      if (!l.lost.length) { await ask(db.from(MARKS_TABLE).insert({ mark: mineMark(today, id), what: 'my_items', subject: MINE_SUBJECT, people: [] })); }
      return;
    }
    if (await ring({ mark: mineMark(today, id), what: 'my_items', subject: MINE_SUBJECT }, [id], morningPush(f, start))) { n++; }
  };
  for (var i = 0; i < todo.length && !tooLate(); i += AT_ONCE) { await Promise.all(todo.slice(i, i + AT_ONCE).map(one)); }
  return n;
}

// Nobody opened the list in 2 hours. Answers how many alerts went to a next person.
export async function passMine(db, rules, now, ring, tooLate) {
  var today = etDateStr(new Date(now)); var hour = etHour(new Date(now));
  if (!(rules.my_items && rules.my_items.on) || hour < DAY_FROM_HOUR || hour >= DAY_TO_HOUR || isSunday(today)) { return 0; }
  var from = new Date(dayStart(today)).toISOString();
  var marks = await ask(db.from(MARKS_TABLE).select('mark, people, at').or('mark.like.mine:' + today + ':%,mark.like.minepass:' + today + ':%').limit(500));
  if (!marks) { return 0; }
  var did = {}; marks.forEach(function (m) { did[m.mark] = true; });
  var rung = marks.filter(function (m) { return /^mine:/.test(m.mark) && (m.people || []).length > 0 && now - Date.parse(m.at) >= PASS_AFTER_MS; }).map(function (m) { return low(m.mark.split(':')[2]); });
  if (!rung.length) { return 0; }
  var seen = await ask(db.from(ALERT_LOG).select('person_id, subject, kind').in('subject', [MINE_SUBJECT].concat(rung.map(listSubject))).in('kind', ['opened', LIST_SHOWN]).gte('at', from).limit(1000));
  if (!seen) { return 0; }
  var silent = rung.filter(function (p) { return !seen.some(function (e) { return low(e.person_id) === p; }); });
  if (!silent.length) { return 0; }
  var n = 0; var late = rules.tickets_late;
  if (late && late.on && (late.next || []).length) {
    var who = silent.filter(function (p) { return !did[minePassMark(today, 'late', p)]; });
    var open = who.length ? await listsStillOpen(db, who.map(function (p) { return 'TKTS:late:' + p; }), now) : {}; var may = who.length ? await mayGet(db, 'tickets_late', late.next) : {};
    for (var i = 0; open && may && i < who.length && !tooLate(); i++) {
      var s = 'TKTS:late:' + who[i]; var x = open[s]; var to = late.next.filter(function (id) { return may[id] === true && low(id) !== who[i]; });
      if (!x || !to.length) { continue; }
      if (await ring({ mark: minePassMark(today, 'late', who[i]), what: 'tickets_late', subject: s }, to, passedPush({ kind: 'tickets_late', id: 'late:' + who[i], title: x.title, body: 'Open the list to see them.', hours: 2, url: x.url }))) { n++; }
    }
  }
  var own = await readOwn(db); var list = own.known ? own.list.filter(function (a) { return a.on && a.next.length && whenRow(a.rule.when).group !== 'time' && !quiet(a.rule, now) && !did[minePassMark(today, a.alert)] && a.people.length && a.people.every(function (p) { return silent.indexOf(low(p)) !== -1; }); }) : [];
  for (var k = 0; k < list.length && !tooLate(); k++) {
    var a = list[k]; var can = await mayHave(db, ownNeeds(a.rule), a.next); if (!can) { continue; }
    var next = a.next.filter(function (id) { return can[id] === true && a.people.indexOf(id) === -1; }); if (!next.length) { continue; }
    var o = await ownForPerson(db, low(a.people[0]), [], now, function () { return true; }).catch(function () { return null; }); var mine = o && o[a.alert]; // the same list for everybody on it
    if (!mine || mine.state !== 'open' || !mine.items.length) { continue; }
    if (await ring({ mark: minePassMark(today, a.alert), what: a.alert, subject: 'OWN:' + a.alert + ':list' }, next, passedPush({ kind: a.alert, id: a.alert + ':list', title: 'KTC Hub · ' + openTitle(a.alert, mine.items.length, { not: a.rule.not, group: mine.group }), body: 'Open the list to finish them.', hours: 2, url: openLinkOf(a.alert) }))) { n++; }
  }
  return n;
}

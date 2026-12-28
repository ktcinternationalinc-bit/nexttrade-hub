// v55.83-AKO — a message nobody answered for 48 hours. Max 26 Dec 2026: "If something hasn't been answered in 48 hours, you should
// automatically send them an alert, also telling them that it'll affect your quality. Okay? But only at that point." And: "Manager who
// received message should also be punished if not answered within 48 hours": the manager of that person, when the message went to the manager
// too, is told as well.
// Once per message and person, by the clock (Sunday counts as hours, but nothing rings on a Sunday or at night: it rings the next morning at 8).
// Groups and agreements too. Never the owner. The words about Quality stand only on messages the grade counts (from answersStart on).
// Rung by the 10-minute job (alert-watch-server.js) with the same add-only marks as every other alert. It changes nothing.
// SWC-safe: var + string concatenation only.
import { answersWaiting } from './answer-waiting';
import { managesPerson } from './chat-problem';
import { answerLatePush } from './phone-alerts';
import { MARKS_TABLE, DAY_FROM_HOUR, DAY_TO_HOUR } from './alert-rules';
import { OUTSIDE } from './alert-rules-server';
import { answersStart, answerLateHours, etDay } from './work-quality';
import { isSunday } from './ticket-reminders';
import { isActiveUser } from './active-users';
import { etDateStr, etHour } from './et-time';

var DAY = 86400000;
export var LATE_LOOK_DAYS = 14; // a message older than this is not rung about any more
export var ANSWERS_AT_ONCE = 30; // the rest 10 minutes later
async function ask(q) { try { var r = await q; return r && !r.error && Array.isArray(r.data) ? r.data : null; } catch (e) { return null; } }
function low(v) { return String(v || '').toLowerCase(); }
export function answerMark(line, person, team) { return 'answer48:' + line + ':' + low(person) + (team ? ':team' : ''); }

// Who has to be told now: [{ to, chat, line, team, from, late, counts }]. chats = answersWaiting; users = id, name, role, active, reports_to.
export function lateAnswers(chats, users, nowMs) {
  var out = []; var row = {};
  (users || []).forEach(function (u) { if (u && u.id) { row[low(u.id)] = u; } });
  var told = function (id) { var u = row[low(id)]; return !!u && isActiveUser(u) && u.role !== 'super_admin' && OUTSIDE.indexOf(u.role) === -1; };
  (chats || []).forEach(function (c) {
    // the first message each person still has to answer; only the first: the ones after it are the same silence
    var late = Object.keys(c.waits).map(function (p) { return { person: p, m: c.waits[p][0] }; }).filter(function (x) {
      var age = nowMs - x.m.at; return told(x.person) && age >= answerLateHours * 3600000 && age <= LATE_LOOK_DAYS * DAY;
    });
    late.forEach(function (x) { out.push({ to: x.person, chat: c.chat, line: x.m.id, team: false, from: x.m.from, late: [], counts: etDay(x.m.at) >= answersStart }); });
    c.people.filter(told).forEach(function (boss) {
      if (late.some(function (x) { return low(x.person) === low(boss); })) { return; } // has the same alert already
      var mine = late.filter(function (x) { return low(x.m.from) !== low(boss) && managesPerson(row[low(boss)], row[low(x.person)]); });
      if (!mine.length) { return; }
      var first = mine.slice().sort(function (a, b) { return a.m.id - b.m.id; })[0].m;
      out.push({ to: boss, chat: c.chat, line: first.id, team: true, from: first.from, late: mine.filter(function (x) { return x.m.id === first.id; }).map(function (x) { return x.person; }), counts: etDay(first.at) >= answersStart });
    });
  });
  return out;
}

// Answers how many alerts rang. ring(mark, to, push) = ringOnce of the job: it writes the mark first, then rings.
export async function answerLate(db, rules, now, ring, tooLate) {
  var hour = etHour(new Date(now));
  if (!(rules.answer_late && rules.answer_late.on) || hour < DAY_FROM_HOUR || hour >= DAY_TO_HOUR || isSunday(etDateStr(new Date(now)))) { return 0; }
  var since = now - (LATE_LOOK_DAYS + 7) * DAY; // seven days more, so that the first message of a silence does not fall out of sight while it may still ring
  var open = await ask(db.from('hub_chats').select('id').is('closed_at', null).gte('last_line_at', new Date(since).toISOString()).order('last_line_at', { ascending: false }).limit(500));
  if (!open || !open.length) { return 0; } // not known, or nothing: looked at again in 10 minutes
  var got = await Promise.all([answersWaiting(db, open.map(function (c) { return c.id; }), since), ask(db.from('users').select('id, name, role, active, reports_to').limit(500)),
    ask(db.from(MARKS_TABLE).select('mark').like('mark', 'answer48:%').gte('at', new Date(since).toISOString()).limit(1000))]);
  if (!got[0] || !got[1] || !got[2]) { return 0; }
  var did = {}; got[2].forEach(function (m) { did[m.mark] = true; });
  var name = function (id) { var u = got[1].filter(function (x) { return low(x.id) === low(id); })[0]; return u ? u.name : ''; };
  var todo = lateAnswers(got[0], got[1], now).filter(function (x) { return !did[answerMark(x.line, x.to, x.team)]; }).slice(0, ANSWERS_AT_ONCE);
  if (!todo.length) { return 0; }
  // v55.83-ALH: what each conversation is about, read only when somebody is told; could not be read = the alert goes without it
  var about = await ask(db.from('hub_chats').select('id, subject').in('id', todo.map(function (x) { return x.chat; }))) || [];
  var n = 0;
  for (var i = 0; i < todo.length && !tooLate(); i++) {
    var x = todo[i]; var id = low(x.chat) + ':' + x.line + (x.team ? ':team' : '');
    var it = about.filter(function (c) { return low(c.id) === low(x.chat); })[0]; var inIt = (got[0].filter(function (c) { return low(c.chat) === low(x.chat); })[0] || {}).people || [];
    var push = answerLatePush({ id: id, chat: x.chat, team: x.team, from: name(x.from), late: name(x.late[0]), more: x.late.length - 1, counts: x.counts, subject: it ? String(it.subject || '') : undefined, names: inIt.map(name), count: inIt.length });
    if (await ring({ mark: answerMark(x.line, x.to, x.team), what: 'answer_late', subject: 'ANSW:' + id }, [x.to], push)) { n++; }
  }
  return n;
}

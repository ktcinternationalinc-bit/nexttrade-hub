// v55.83-AKO — a conversation about a problem. Max 26 Dec 2026: "Issues I send dealing with problems to be resolved. Must be answered and
// resolved promptly", and "if I have to send a message because of issue with order or bill or whatever, it is a negative to the owner and
// slightly affects the manager". "The owner" there is the person responsible for that piece of work.
//   - a super admin marks a conversation as a problem and says who is responsible. So does a manager, about that manager's own people only
//     (managesPerson; Max the same day: "should only be shown to super admin or manager of those he is sending items to");
//   - anybody in it says "It is solved"; the super admin, or the manager who wrote it, may answer "Not solved": then it is as if that was never pressed;
//   - "Not a problem" takes it back: nothing of it counts.
// v55.83-AKP — solved is said by the one who knows. A message written from a check: the Hub, which found the issue, looks again
// (problem-check-server.js). Any other: the one who wrote it confirms. solved.how = 'hub' | 'writer' | 'waiting' (somebody pressed it, not
// confirmed yet; meanwhile no time runs, and "Not solved" makes it as if it was never pressed).
// v55.83-AME — several people can be responsible for one problem (Max 29 Dec 2026: "i should be able to add more than 1 person to a problem ...
// they all should be penalized or rewarded"). One line of the record says all of them from then on (people; person = the first of them, for the
// lines of before and for an older copy of the Hub). Each has an own start: who was in it already keeps it, who is added later starts then, who
// is taken off loses nothing. "It is solved" ends it for all of them.
// It is kept in the Hub's add-only record (hub_loop_events, CHAT:<conversation>): nothing new in the database, nothing changed or deleted.
// Pure. SWC-safe: var + string concatenation only.
export var PROBLEM_ON = 'chat_problem';
export var PROBLEM_OFF = 'chat_problem_off';
export var PROBLEM_SOLVED = 'chat_solved';
export var PROBLEM_NOT_SOLVED = 'chat_not_solved';
export var PROBLEM_CONFIRMED = 'chat_confirmed';
export var PROBLEM_KINDS = [PROBLEM_ON, PROBLEM_OFF, PROBLEM_SOLVED, PROBLEM_NOT_SOLVED, PROBLEM_CONFIRMED];
export var SOLVED_WORDS = '✓ It is solved. / اتحلت.';
export var NOT_SOLVED_WORDS = '✗ This is not solved yet. Please solve it. / لسه ماتحلتش. من فضلك حلها.';

function low(v) { return String(v || '').toLowerCase(); }
// Is boss the manager of person? Both are lines of users: { id, role, reports_to }. A super admin is, of everybody else. Otherwise the one
// the person reports to; for a person of the team with nobody filled in there, the manager (role admin). Nobody is of a super admin.
export function managesPerson(boss, person) {
  var b = boss || {}; var p = person || {};
  if (!b.id || !p.id || low(b.id) === low(p.id)) { return false; }
  if (b.role === 'super_admin') { return true; }
  if (p.role === 'super_admin') { return false; }
  if (p.reports_to) { return low(p.reports_to) === low(b.id); }
  return b.role === 'admin' && p.role !== 'admin';
}
// a list of people as the record keeps it: small letters, each once
export function peopleList(v) {
  var out = []; [].concat(v || []).forEach(function (x) { var id = typeof x === 'string' ? low(x).trim() : ''; if (id && out.indexOf(id) === -1) { out.push(id); } });
  return out;
}
export function samePeople(a, b) { return peopleList(a).sort().join() === peopleList(b).sort().join(); }
// is this person one of the responsible ones of this problem?
export function responsible(problem) { return !problem ? [] : problem.people || (problem.person ? [{ person: low(problem.person), from: problem.from }] : []); } // one person only: an answer of the copy of before
export function responsibleIds(problem) { return responsible(problem).map(function (x) { return x.person; }); }
export function isResponsible(problem, id) { return responsibleIds(problem).indexOf(low(id)) !== -1; }

// Every problem of one conversation, the oldest first: { id, people, person, by, from, check, solved: { at, by, how } | null, last }. events = its lines
// of the record: { id, kind, person_id, at, person, people, check, hub, boss } (person or people = who is responsible, check = the issue the Hub can look at). Taken back = not in the list. last = the newest line seen.
// people of a problem = [{ person, from, line }]: since when, and the name of that person's line in the grade ("Does not count" is per line). person = the first.
export function problemsIn(events) {
  var done = []; var now = null; var last = 0;
  (events || []).filter(function (e) { return e && PROBLEM_KINDS.indexOf(e.kind) !== -1; }).sort(function (a, b) { return Number(a.id) - Number(b.id); }).forEach(function (e) {
    last = Number(e.id);
    var set = e.kind === PROBLEM_ON ? peopleList(e.people && e.people.length ? e.people : e.person) : [];
    if (set.length) {
      if (now && now.solved) { done.push(now); now = null; }
      var stay = now ? now.people.filter(function (x) { return set.indexOf(x.person) !== -1; }) : [];
      // nobody of before is left: somebody else is responsible after all. The time starts now, and the ones of before lose nothing
      if (!stay.length) { now = { id: Number(e.id), people: [], person: null, by: low(e.person_id), from: e.at, check: e.check || null, solved: null }; }
      else if (e.check) { now.check = e.check; } // a newer message from a check in the same conversation: that issue
      var more = set.filter(function (id) { return !stay.some(function (x) { return x.person === id; }); });
      now.people = stay.concat(more.map(function (id) { return { person: id, from: e.at, line: 'problem|' + Number(e.id) + (more.length > 1 ? '|' + id : '') }; }));
      now.person = now.people[0].person;
    } else if (e.kind === PROBLEM_OFF) { now = null; }
    else if (e.kind === PROBLEM_SOLVED) { if (now && !now.solved) { var by = low(e.person_id); now.solved = { at: e.at, by: by, how: e.hub ? 'hub' : e.boss || by === now.by ? 'writer' : 'waiting' }; } }
    else if (e.kind === PROBLEM_CONFIRMED) { if (now && now.solved && now.solved.how === 'waiting') { now.solved.how = 'writer'; } }
    // the Hub saw it solved and the one who wrote it says no: from now on that person confirms it, not the Hub
    else if (now) { if (now.solved && now.solved.how === 'hub') { now.check = null; } now.solved = null; }
  });
  if (now) { done.push(now); }
  return done.map(function (x) { x.last = last; return x; });
}
// the number of its newest line in the record, also when the problem was taken back
export function newestOf(events) { return (events || []).reduce(function (n, e) { return e && PROBLEM_KINDS.indexOf(e.kind) !== -1 ? Math.max(n, Number(e.id) || 0) : n; }, 0); }
// the one the screen shows: the newest problem of the conversation, or null
export function problemNow(events) { var all = problemsIn(events); return all.length ? all[all.length - 1] : null; }

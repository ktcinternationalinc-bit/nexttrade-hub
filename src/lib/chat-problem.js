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
// Every problem of one conversation, the oldest first: { id, person, by, from, check, solved: { at, by, how } | null, last }. events = its lines
// of the record: { id, kind, person_id, at, person, check, hub, boss } (person = who is responsible, check = the issue the Hub can look at). Taken back = not in the list. last = the newest line seen.
export function problemsIn(events) {
  var done = []; var now = null; var last = 0;
  (events || []).filter(function (e) { return e && PROBLEM_KINDS.indexOf(e.kind) !== -1; }).sort(function (a, b) { return Number(a.id) - Number(b.id); }).forEach(function (e) {
    last = Number(e.id);
    if (e.kind === PROBLEM_ON && e.person) {
      if (now && now.solved) { done.push(now); now = null; }
      // somebody else is responsible after all: the time starts for that person, and the first one loses nothing
      if (!now || low(now.person) !== low(e.person)) { now = { id: Number(e.id), person: low(e.person), by: low(e.person_id), from: e.at, check: e.check || null, solved: null }; }
      else if (e.check) { now.check = e.check; } // a newer message from a check in the same conversation: that issue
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

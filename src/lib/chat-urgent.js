// v55.83-AMG — an urgent message. Max 29 Dec 2026: "able to mark something urgent. meaning they must answer it if alert on their desktop and not
// say remind me later."
//   - who may: a super admin for everybody, a manager for that manager's own people (the same rule as for a problem). See URGENT_BY;
//   - whoever is asked gets a box over every screen that ends only with an answer: words or a file, or a yes or a no to an agreement. In a group
//     each person answers alone: the answer of one does not free the others;
//   - "Look it up first" folds the box into a red strip on top of the screen. It never leaves the screen, and the box comes back by itself;
//   - the one who wrote it takes "Urgent" off again; closing the conversation ends it too.
// It is kept in the Hub's add-only record (hub_loop_events, CHAT:<conversation>): nothing new in the database, nothing changed or deleted. The
// grades do not know it.
// Pure. SWC-safe: var + string concatenation only.
import { managesPerson } from './chat-problem';

export var URGENT_ON = 'chat_urgent';        // person_id = who marked it, data { line, people: who must answer }
export var URGENT_OFF = 'chat_urgent_off';   // data { line }: taken off, or its conversation was closed
export var URGENT_SEEN = 'chat_urgent_seen'; // person_id = whose screen showed its box, data { line }
export var URGENT_DONE = 'chat_urgent_done'; // person_id = who answered it, data { line, answer: the line that says it }. Written with the answer, and only for a message that stood on
                                             // the screen of the one who answered: what came in the same moment still waits
export var URGENT_KINDS = [URGENT_ON, URGENT_OFF, URGENT_SEEN, URGENT_DONE];

export var URGENT_BY = 'managers';               // 'everybody' = anybody in the Hub may mark a message urgent, for anybody
export var URGENT_LOOK_MS = 5 * 60 * 1000;       // "Look it up first": the box comes back after this long
export var URGENT_PAUSE_MS = 4000;               // the box waits until nothing was typed for this long ...
export var URGENT_WAIT_MS = 30 * 1000;           // ... but never longer than this
export var URGENT_SEND_MS = 20 * 1000;           // an answer that is sent and hears nothing back: the box can be used again after this
export var URGENT_ARM_MS = 900;                  // a press or an Enter that was on its way already does nothing in it

function low(v) { return String(v || '').toLowerCase(); }
function num(v) { var n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; }
function when(v) { var t = Date.parse(v || ''); return isFinite(t) ? t : 0; }

// May boss ask person to answer an urgent message? Both are lines of users: { id, role, reports_to }
export function mayUrgent(boss, person, by) {
  if (!boss || !person || !boss.id || !person.id || low(boss.id) === low(person.id)) { return false; }
  return (by || URGENT_BY) === 'everybody' ? true : managesPerson(boss, person);
}
// real words: at least one letter or number, in any language. Spaces, dots and a lone smiley are none.
export function realWords(text) { return /[\p{L}\p{N}]/u.test(String(text || '')); }
// Can this line of a conversation be an answer? A yes or a no to an agreement, words, or a file (its name stands in the line)
export function isAnswer(l) { return !!l && (l.kind === 'agreed' || l.kind === 'not_agreed' || (l.kind === 'text' && realWords(l.body))); }
// the first line of this person after that message that can be an answer, or null. onlyYesNo = only a yes or a no to an agreement
export function answerTo(line, person, lines, onlyYesNo) {
  var n = num(line); var p = low(person); var best = null;
  (lines || []).forEach(function (l) { if (l && low(l.person_id) === p && num(l.id) > n && isAnswer(l) && !(onlyYesNo && l.kind === 'text') && (!best || num(l.id) < num(best.id))) { best = l; } });
  return best;
}

// The lines of the record as they are kept → every message that was ever marked, the oldest message first:
// { chat, line, on, by, at, people: [who must answer], seen: { person: when }, done: { person: when }, last } on = it is urgent now, last = its newest line in the record
export function urgentIn(rows) {
  var all = {};
  (rows || []).filter(function (r) { return r && URGENT_KINDS.indexOf(r.kind) !== -1; }).sort(function (a, b) { return Number(a.id) - Number(b.id); }).forEach(function (r) {
    var d = r.data && typeof r.data === 'object' ? r.data : {}; var line = num(d.line); if (!line) { return; }
    var chat = low(String(r.subject || '').replace(/^CHAT:/, '')); var k = chat + '|' + line;
    var u = all[k] = all[k] || { chat: chat, line: line, on: false, by: '', at: null, people: [], seen: {}, done: {}, last: 0 };
    if (r.kind === URGENT_ON) { u.on = true; u.by = low(r.person_id); u.at = r.at || null; u.people = (Array.isArray(d.people) ? d.people : []).map(low).filter(Boolean); u.last = num(r.id); u.done = {}; }
    else if (r.kind === URGENT_OFF) { u.on = false; u.last = num(r.id); }
    else if (r.kind === URGENT_SEEN) { if (!u.seen[low(r.person_id)]) { u.seen[low(r.person_id)] = r.at || null; } }
    else if (!(low(r.person_id) in u.done)) { u.done[low(r.person_id)] = r.at || null; }
  });
  return Object.keys(all).map(function (k) { return all[k]; }).sort(function (a, b) { return a.line - b.line; });
}
// the ones this person has to answer, as far as the record knows
export function urgentOf(list, me) { var p = low(me); return (list || []).filter(function (u) { return u.on && u.people.indexOf(p) !== -1 && !(p in u.done); }); }
// who a message can still be marked urgent for: these people, without the ones who wrote something after it
export function stillToAnswer(line, people, lines) { return (people || []).map(low).filter(function (p) { return !answerTo(line, p, lines); }); }

// What the one who wrote it sees, person by person, who did the least on top: { person, state: 'none' | 'seen' | 'answered', at }.
// members = how far each has read, marks = chatMarks (when a conversation was opened)
export function urgentStates(u, lines, members, marks) {
  var order = { none: 0, seen: 1, answered: 2 };
  return (u ? u.people : []).map(function (p) {
    if (p in u.done) { return { person: p, state: 'answered', at: u.done[p] }; }
    var a = answerTo(u.line, p, lines, true); if (a) { return { person: p, state: 'answered', at: a.at || null }; }
    var m = (members || []).filter(function (x) { return x && low(x.person_id) === p; })[0]; var read = !!m && num(m.read_line_id) >= u.line;
    var o = read ? (marks || []).filter(function (x) { return x && low(x.person_id) === p && x.kind === 'opened' && num(x.from) < u.line && num(x.line) >= u.line; }).sort(function (x, y) { return when(x.at) - when(y.at); })[0] : null;
    var times = [u.seen[p], o && o.at].filter(Boolean).sort(function (x, y) { return when(x) - when(y); });
    return read || p in u.seen ? { person: p, state: 'seen', at: times[0] || null } : { person: p, state: 'none', at: null };
  }).sort(function (a, b) { return order[a.state] - order[b.state]; });
}

// ── what the screen shows now. list = the urgent messages that wait for me: [{ line, chat, … }]. The ones of one conversation stand in one box together:
// one answer is for all of them. f = { nowMs, done: { line: true }, later: { conversation: { until, top } } (a super admin's "Remind me"; a newer
// urgent message there does not wait), fold: until when it is folded ("Look it up first"), typedAt: the last key anywhere, first: { line: when this
// screen first had it }, showing: the conversation that is open here, typedHere: the last key typed in it, up: the one whose box is on the screen, front: the one whose alert was tapped }
// Answers { chat, items, state, n, at }: 'box' over everything, 'strip' on top of the screen, 'wait' = the box comes at the next pause of the
// keyboard, '' = nothing. n = how many conversations wait, at = when to look again (0 = not by itself).
export function urgentNow(list, f) {
  var x = f || {}; var now = Number(x.nowMs) || 0; var later = x.later || {}; var done = x.done || {};
  var all = []; (list || []).filter(function (u) { return u && !done[u.line]; }).slice().sort(function (a, b) { return a.line - b.line; }).forEach(function (u) {
    var g = all.filter(function (y) { return y.chat === u.chat; })[0]; if (g) { g.items.push(u); } else { all.push({ chat: u.chat, items: [u] }); }
  });
  var off = function (g) { var l = later[g.chat]; return l && Number(l.until) > now && g.items[g.items.length - 1].line <= Number(l.top) ? Number(l.until) : 0; };
  var due = all.filter(function (g) { return !off(g); });
  if (!due.length) { return { chat: null, items: [], state: '', n: 0, at: all.length ? Math.min.apply(null, all.map(off)) : 0 }; }
  var one = function (id) { return id ? due.filter(function (g) { return g.chat === id; })[0] : null; };
  // the box that is on the screen stays until it is answered; else the one that was tapped; else the oldest
  var g = one(x.up) || one(x.front) || due[0]; var is = function (state, at) { return { chat: g.chat, items: g.items, state: state, n: due.length, at: at }; };
  // Is its conversation open here, it can be answered there: no box over what is being typed in it
  var typedAt = Number(x.typedAt) || 0; var up = x.up === g.chat;
  var fold = Math.max(Number(x.fold) || 0, !up && g.chat === x.showing && Number(x.typedHere) ? Number(x.typedHere) + URGENT_LOOK_MS : 0);
  if (fold > now) { return is('strip', fold); }
  if (!up) {
    var since = Math.max(Number((x.first || {})[g.items[0].line]) || now, fold, later[g.chat] ? Number(later[g.chat].until) || 0 : 0);
    var until = Math.min(typedAt + URGENT_PAUSE_MS, since + URGENT_WAIT_MS);
    if (until > now) { return is('wait', until); }
  }
  return is('box', 0);
}
// is this message marked urgent now?  list = urgentIn, or what the Hub said about one conversation
export function urgentLine(list, line) { return (list || []).filter(function (u) { return u && u.on && Number(u.line) === Number(line); })[0] || null; }
// names: "Sam", "Sam and Lee", "Sam, Lee and Kim"; more than three = "4 people"
export function namesShort(ids, nameOf) {
  var all = (ids || []).map(function (id) { return nameOf(id) || 'Someone'; }); if (all.length > 3) { return all.length + ' people'; }
  return all.length > 1 ? all.slice(0, -1).join(', ') + ' and ' + all[all.length - 1] : all[0] || '';
}

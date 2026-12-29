// v55.83-AKO — which messages still wait for an answer, and from whom. The same rule as the Quality grade (answersOwed in
// work-responses.js): a reply, Acknowledge, a yes or no to an agreement, or closing the conversation is an answer; opening it is not.
// Read from the Hub's own records; the words are looked at only for "does it ask something" and "is it just a thank you". Changes nothing.
// SWC-safe: var + string concatenation only.
import { answersOwed, asksSomething, onlyThanks } from './work-responses';
import { managesPerson } from './chat-problem';
import { goneNow } from './chat-removed-server'; // v55.83-AMF
import { chatGone, lineGone } from './chat-removed';

var PAGE = 1000;
var MOST = 10; // pages; more than that is not read, and then it is not known
function low(v) { return String(v || '').toLowerCase(); }
// every row, or null when one page could not be read. make(from, to) = that page
async function all(make) {
  var out = [];
  for (var i = 0; i < MOST; i++) {
    var r; try { r = await make(i * PAGE, (i + 1) * PAGE - 1); } catch (e) { return null; }
    if (!r || r.error || !Array.isArray(r.data)) { return null; }
    out = out.concat(r.data);
    if (r.data.length < PAGE) { return out; }
  }
  return null;
}
async function inParts(ids, make) {
  var out = [];
  for (var i = 0; i < ids.length; i += 100) {
    var part = ids.slice(i, i + 100);
    var rows = await all(function (a, b) { return make(part).range(a, b); });
    if (!rows) { return null; }
    out = out.concat(rows);
  }
  return out;
}

// Answers [{ chat, people, waits: { person: [{ id, at, from }] } }] for these conversations, or null when it is not known.
// at = the time as a number; id = the number of the message. Messages before `since` are not looked at.
// deals (v55.83-ALI) = { number of a message: the agreement it asks for }
export async function answersWaiting(db, chatIds, since) {
  if (!chatIds.length) { return []; }
  var from = new Date(since).toISOString();
  // v55.83-AMF: a message that was deleted asks nobody any more, and neither does a deleted conversation. Whoever answered somebody with a message that
  // was deleted since did answer: such a line still counts as that, like a plain thank you.
  var gone9 = await goneNow(db); if (!gone9) { return null; }
  var got = await Promise.all([
    inParts(chatIds, function (part) { return db.from('hub_chat_lines').select('id, chat_id, person_id, kind, at, agreement_id, body').in('chat_id', part).gte('at', from).order('id'); }),
    inParts(chatIds, function (part) { return db.from('hub_chat_members').select('chat_id, person_id').in('chat_id', part).order('chat_id').order('person_id'); }),
    inParts(chatIds.map(function (id) { return 'CHAT:' + id; }), function (part) { return db.from('hub_loop_events').select('id, subject, person_id, at, line:data->>line').eq('kind', 'chat_acked').in('subject', part).gte('at', from).order('id'); })
  ]);
  if (!got[0] || !got[1] || !got[2]) { return null; }
  var deals = {}; got[0].forEach(function (l) { if (l.agreement_id) { deals[l.agreement_id] = true; } });
  var gone = await inParts(Object.keys(deals), function (part) { return db.from('hub_agreement_answers').select('agreement_id').eq('answer', 'withdrawn').in('agreement_id', part).order('id'); });
  if (!gone) { return null; }
  var undone = {}; gone.forEach(function (a) { undone[a.agreement_id] = true; }); // an agreement that was taken back asks nobody
  return chatIds.map(function (chat) {
    var people = got[1].filter(function (m) { return low(m.chat_id) === low(chat); }).map(function (m) { return m.person_id; });
    var lines = got[0].filter(function (l) { return low(l.chat_id) === low(chat) && !undone[l.agreement_id] && !chatGone(gone9, chat); }).map(function (l) {
      if (lineGone(gone9, l.id)) { return { id: l.id, person_id: l.person_id, kind: l.kind, at: l.at, agreement_id: null, asks: false, small: true }; }
      return { id: l.id, person_id: l.person_id, kind: l.kind, at: l.at, agreement_id: l.agreement_id, asks: asksSomething(l.body), small: onlyThanks(l.body) };
    });
    var acks = got[2].filter(function (e) { return low(e.subject) === 'chat:' + low(chat); });
    var waits = {};
    answersOwed(lines, people, acks, function () {}).forEach(function (list, person) { if (list.length) { waits[person] = list; } });
    var asks = {}; lines.forEach(function (l) { if (l.agreement_id) { asks[l.id] = l.agreement_id; } });
    return { chat: chat, people: people, waits: waits, deals: asks };
  });
}

// v55.83-AKO — the alerts about a message without an answer that are finished: { id: true }. An id is <conversation>:<message>, with
// ':team' for the manager's one, which is finished when nobody of that manager's people still has to answer it.
// Not known = {} (then the alert waits).
export var ANSWER_ID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([1-9][0-9]{0,14})(:team)?$/i;
export async function answeredNow(db, me, ids, nowMs) {
  var asked = ids.map(function (id) { var m = String(id).match(ANSWER_ID); return m ? { id: id, chat: low(m[1]), line: Number(m[2]), team: !!m[3] } : null; }).filter(Boolean);
  if (!asked.length || !me) { return {}; }
  var chats = []; asked.forEach(function (a) { if (chats.indexOf(a.chat) === -1) { chats.push(a.chat); } });
  var got = await answersWaiting(db, chats, nowMs - 45 * 86400000);
  if (!got) { return {}; }
  var team = [];
  if (asked.some(function (a) { return a.team; })) {
    var u; try { u = await db.from('users').select('id, role, reports_to').limit(500); } catch (e) { return {}; }
    if (!u || u.error || !Array.isArray(u.data)) { return {}; }
    team = u.data;
  }
  var row = function (id) { return team.filter(function (x) { return low(x.id) === low(id); })[0] || { id: id }; };
  var out = {};
  asked.forEach(function (a) {
    var c = got.filter(function (x) { return low(x.chat) === a.chat; })[0]; if (!c) { return; }
    var still = Object.keys(c.waits).some(function (p) {
      return c.waits[p].some(function (m) { return m.id === a.line; }) && (a.team ? managesPerson(row(me), row(p)) : low(p) === low(me));
    });
    if (!still) { out[a.id] = true; }
  });
  return out;
}

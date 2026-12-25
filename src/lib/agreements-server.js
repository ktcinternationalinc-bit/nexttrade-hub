// v55.83-AKF — agreements in Messages, server side (tables hub_agreements and hub_agreement_answers, script
// sql/v55-83-AKF-message-search-subject-agreements.sql). Max 25 Dec 2026: "This is what we use for agreements"; "3: all of it".
// me is always the verified signed-in person. Only the people named in an agreement can open it, and each of them answers for themselves,
// once. Nothing is ever changed or deleted here: an agreement and its answers are only added (the database refuses anything else, and
// checks who may answer once more by itself).
// Every function answers { ok, why, ... } and never throws. Server only. SWC-safe: var + string concatenation only.
import { CHAT_LINES, isChatId, cleanKey, cleanOthers, cleanSubject, peopleSorted, chatPush } from './chats';
import { hasMore, myChat, sayInChat, openTwin, ackLine, peopleKey } from './chats-server';
import { ringPeople } from './phone-alerts-server';
import { isActiveUser } from './active-users';
import { AGREE_TABLE, AGREE_ANSWERS, AGREE_SUBJECT_MAX, AGREE_WORDS_MAX, AGREE_BELONGS_MAX, AGREE_NOTE_MAX, AGREE_PAGE, AGREE_ASKED, cleanWords, tooLong, agreementLine, agreementState } from './agreements';

var ROW_COLS = 'id, number, chat_id, made_by, people, names, subject, belongs_to, replaces, made_at';
var RING_WAIT_MS = 6000;
var TOGETHER = 30; // 30 agreements with at most 31 people each: every answer fits in one reading

async function ask(q) { try { var r = await q; return r || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }
function low(v) { return String(v === undefined || v === null ? '' : v).toLowerCase(); }
function twice(e) { return !!e && String(e.code || '') === '23505'; }
function said(e, word) { return !!e && String(e.message || '').indexOf(word) !== -1; } // the database's own refusal
function named(a, me) { return !!a && (a.people || []).some(function (p) { return low(p) === low(me); }); }

// the answers of these agreements, by agreement: { id: [answers] }, or null
async function answersOf(db, ids, cols) {
  var parts = [];
  for (var i = 0; i < ids.length; i += TOGETHER) { parts.push(ask(db.from(AGREE_ANSWERS).select(cols || 'agreement_id, person_id, answer, at').in('agreement_id', ids.slice(i, i + TOGETHER)).order('id', { ascending: true }).limit(1000))); }
  var got = await Promise.all(parts); var out = {};
  if (got.some(function (r) { return r.error; })) { return null; }
  got.forEach(function (r) { (r.data || []).forEach(function (a) { var k = low(a.agreement_id); (out[k] = out[k] || []).push(a); }); });
  return out;
}
// The rows of a list: each agreement with where it stands. Null when it could not be read.
async function rowsOf(db, list) {
  if (!list.length) { return []; }
  var ids = list.map(function (a) { return a.id; }); var olds = list.map(function (a) { return a.replaces; }).filter(Boolean);
  var got = await Promise.all([answersOf(db, ids), ask(db.from(AGREE_TABLE).select('id, number, people, replaces').in('replaces', ids).order('number', { ascending: true }).limit(500)), olds.length ? ask(db.from(AGREE_TABLE).select('id, number').in('id', olds).limit(200)) : { data: [] }]);
  if (!got[0] || got[1].error || got[2].error) { return null; }
  var next = got[1].data || []; var theirs = next.length ? await answersOf(db, next.map(function (n) { return n.id; })) : {};
  if (!theirs) { return null; }
  return list.map(function (a) {
    var newer = next.filter(function (n) { return low(n.replaces) === low(a.id) && agreementState(n.people, theirs[low(n.id)], null).state === 'agreed'; })[0] || null;
    var old = (got[2].data || []).filter(function (o) { return low(o.id) === low(a.replaces); })[0] || null;
    var st = agreementState(a.people, got[0][low(a.id)], newer && newer.number);
    return { id: String(a.id), number: Number(a.number), chat: String(a.chat_id), by: a.made_by, at: a.made_at, subject: a.subject, belongs: a.belongs_to || '', people: a.people || [], names: a.names || {},
      state: st.state, waiting: st.waiting, newer: newer ? Number(newer.number) : null, newerId: newer ? String(newer.id) : null, replaces: old ? Number(old.number) : null, replacesId: old ? String(old.id) : null };
  });
}

// My agreements, the newest first, or the ones older than a number: { ok, list, more }. A person sees only the ones they are named in.
export async function myAgreements(db, me, before) {
  if (!(await hasMore(db))) { return { ok: false, why: 'more_off' }; }
  if (!me) { return { ok: false, why: 'bad' }; }
  var q = db.from(AGREE_TABLE).select(ROW_COLS).contains('people', [me]);
  if (Number.isSafeInteger(Number(before)) && Number(before) > 0) { q = q.lt('number', Number(before)); }
  var r = await ask(q.order('number', { ascending: false }).limit(AGREE_PAGE + 1));
  if (r.error) { return { ok: false, why: 'read' }; }
  var list = await rowsOf(db, (r.data || []).slice(0, AGREE_PAGE).filter(function (a) { return named(a, me); }));
  return list ? { ok: true, list: list, more: (r.data || []).length > AGREE_PAGE } : { ok: false, why: 'read' };
}
// these agreements of mine, in this order (what the search found); null when it could not be read
export async function agreementsById(db, me, ids) {
  if (!ids.length) { return []; }
  var r = await ask(db.from(AGREE_TABLE).select(ROW_COLS).in('id', ids).limit(100));
  if (r.error) { return null; }
  var by = {}; (r.data || []).forEach(function (a) { if (named(a, me)) { by[low(a.id)] = a; } });
  return rowsOf(db, ids.map(function (id) { return by[low(id)]; }).filter(Boolean));
}
// The ones that wait for my answer, with their words, for the box. Null = could not be read this time (the screen keeps what it has).
export async function agreementsForMe(db, me) {
  if (!me || !(await hasMore(db))) { return []; }
  var r = await ask(db.rpc('hub_agreements_waiting', { p_me: me }));
  if (r.error || !Array.isArray(r.data)) { return null; }
  return r.data.filter(function (a) { return named(a, me); }).slice(0, AGREE_ASKED).map(function (a) {
    return { id: String(a.id), number: Number(a.number), chat: String(a.chat_id), by: a.made_by, at: a.made_at, subject: a.subject, words: a.words, belongs: a.belongs_to || '', people: a.people || [], names: a.names || {} };
  });
}
// One agreement in full: its words, every answer, who left. Only for a person named in it.
export async function oneAgreement(db, me, id) {
  if (!(await hasMore(db))) { return { ok: false, why: 'more_off' }; }
  if (!me || !isChatId(id)) { return { ok: false, why: 'not_yours' }; }
  var r = await ask(db.from(AGREE_TABLE).select(ROW_COLS + ', words, from_line_id').eq('id', low(id)).limit(1));
  if (r.error) { return { ok: false, why: 'read' }; }
  var a = (r.data || [])[0];
  if (!named(a, me)) { return { ok: false, why: 'not_yours' }; }
  var got = await Promise.all([rowsOf(db, [a]), answersOf(db, [a.id], 'agreement_id, person_id, answer, note, at'), ask(db.from('users').select('id, name, active').in('id', a.people).limit(100))]);
  if (!got[0] || !got[1] || got[2].error) { return { ok: false, why: 'read' }; }
  var here = {}; (got[2].data || []).forEach(function (u) { if (isActiveUser(u)) { here[low(u.id)] = true; } });
  return { ok: true, agreement: Object.assign({}, got[0][0], { words: a.words, answers: (got[1][low(a.id)] || []).map(function (x) { return { person_id: x.person_id, answer: x.answer, note: x.note || '', at: x.at }; }), left: a.people.filter(function (p) { return !here[low(p)]; }) }) };
}

// Write an agreement down and ask the others. f = { chat, line: the message its words came from, subject, words, people: who must agree
// (without me), belongs, replaces: the id of the one it is a new version of, key: the key of this send }. A line "Agreement 14: ..." goes in the
// conversation, and the phones of the people asked say who asks (never the subject, never the words). The same send arriving twice is saved
// once, and the second time finishes what the first left undone. Answers { ok, why, id, number, chat, other }.
export async function makeAgreement(db, me, f, env, nowMs) {
  if (!(await hasMore(db))) { return { ok: false, why: 'more_off' }; }
  var x = f || {}; var key = cleanKey(x.key); var words = cleanWords(x.words); var subject = cleanSubject(x.subject, AGREE_SUBJECT_MAX); var belongs = cleanSubject(x.belongs, AGREE_BELONGS_MAX);
  if (!me || !key) { return { ok: false, why: 'bad' }; }
  if (!subject) { return { ok: false, why: 'no_subject' }; }
  if (!words) { return { ok: false, why: 'agree_words' }; }
  if (tooLong(words, AGREE_WORDS_MAX)) { return { ok: false, why: 'agree_long' }; } // never cut: these are the exact words
  var others = cleanOthers(x.people, me);
  if (!others.length) { return { ok: false, why: 'agree_nobody' }; }
  var found = await myChat(db, me, x.chat);
  if (found.error) { return { ok: false, why: 'read' }; }
  var chat = found.chat;
  if (!chat) { return { ok: false, why: 'not_yours' }; }
  if (others.some(function (p) { return !named(chat, p); })) { return { ok: false, why: 'agree_people' }; }
  var people = peopleSorted(others, me);
  var had = await ask(db.from(AGREE_TABLE).select('id, number, subject').eq('made_by', me).eq('send_key', key).limit(1)); // this very send, already saved
  if (had.error) { return { ok: false, why: 'read' }; }
  var made = (had.data || [])[0] || null;
  if (!made) {
    if (chat.closed_at) { // writing opens it again, unless the same people have another open one with this subject
      var twin = await openTwin(db, peopleKey(chat.people), chat.about_message, chat.subject);
      if (twin.error) { return { ok: false, why: 'read' }; }
      if (twin.chat) { return { ok: false, why: 'other_open', other: twin.chat.id }; }
    }
    var u = await ask(db.from('users').select('id, name, active').in('id', chat.people).limit(100));
    if (u.error) { return { ok: false, why: 'read' }; }
    var names = {}; var here = {};
    (u.data || []).forEach(function (p) { var k = low(p.id); names[k] = String(p.name || '').trim(); if (isActiveUser(p)) { here[k] = true; } });
    if (people.some(function (p) { return !here[low(p)]; })) { return { ok: false, why: 'inactive' }; }
    var only = {}; people.forEach(function (p) { only[low(p)] = names[low(p)] || 'Someone'; });
    var row = { chat_id: chat.id, made_by: me, people: people, names: only, subject: subject, words: words, belongs_to: belongs || null, send_key: key };
    var line = Number(x.line); if (Number.isSafeInteger(line) && line > 0) { row.from_line_id = line; }
    if (x.replaces) {
      var old = await oneAgreement(db, me, x.replaces);
      if (!old.ok) { return old; }
      if (old.agreement.chat !== String(chat.id)) { return { ok: false, why: 'not_yours' }; }
      if (old.agreement.state === 'waiting') { return { ok: false, why: 'agree_waits' }; }
      if (old.agreement.state === 'replaced') { return { ok: false, why: 'agree_replaced' }; }
      // everybody of the old one has to be asked again (who left the Hub cannot be): nobody's agreement is replaced behind their back
      if (old.agreement.people.some(function (p) { return here[low(p)] && !named({ people: people }, p); })) { return { ok: false, why: 'agree_all' }; }
      row.replaces = old.agreement.id;
    }
    var w = await ask(db.from(AGREE_TABLE).insert(row).select('id, number, subject'));
    made = !w.error && (w.data || [])[0];
    if (!made && twice(w.error)) { var again = await ask(db.from(AGREE_TABLE).select('id, number, subject').eq('made_by', me).eq('send_key', key).limit(1)); made = !again.error && (again.data || [])[0]; }
    if (!made) { return { ok: false, why: said(w.error, 'agreement_people') ? 'agree_people' : said(w.error, 'agreement_line') || said(w.error, 'agreement_replaces') ? 'bad' : 'write' }; }
  }
  var told = await sayInChat(db, me, chat.id, agreementLine(made.number, made.subject), env, nowMs, { key: key, seen: x.seen, agreement: made.id, asked: people });
  // the agreement is saved and its box waits for everybody asked, also when the line did not get in: the same send again puts it in
  if (!told.ok) { return { ok: false, why: told.why === 'unlisted' ? 'unlisted' : 'agree_line', id: made.id }; }
  return { ok: true, id: String(made.id), number: Number(made.number), chat: String(chat.id) };
}

function ringMaker(db, a, me, how, line, env) {
  var t = null; var cap = new Promise(function (resolve) { t = setTimeout(resolve, RING_WAIT_MS); });
  var ring = ask(db.from('users').select('id, name, active').in('id', [a.made_by, me]).limit(2)).then(function (u) {
    var of = function (id) { return (u.data || []).filter(function (p) { return low(p.id) === low(id); })[0]; };
    if (u.error || !of(a.made_by) || !isActiveUser(of(a.made_by))) { return null; }
    return ringPeople(db, [low(a.made_by)], chatPush(a.chat_id, (of(me) || {}).name, { answered: how, number: a.number, line: line }), env, { actorId: me });
  }).catch(function () { return null; });
  return Promise.race([ring, cap]).then(function () { clearTimeout(t); });
}

// My answer: answer = 'agreed' or 'not_agreed' (then note = why, if they want to say). Once, for good. The conversation gets a small line,
// and the writer's phone rings when somebody does not agree, or when the last one agreed. Answers { ok, why, state, already }.
export async function answerAgreement(db, me, id, answer, note, env) {
  if (!(await hasMore(db))) { return { ok: false, why: 'more_off' }; }
  if (!me || !isChatId(id) || (answer !== 'agreed' && answer !== 'not_agreed')) { return { ok: false, why: 'bad' }; }
  var why = answer === 'not_agreed' ? cleanWords(note) : '';
  if (tooLong(why, AGREE_NOTE_MAX)) { return { ok: false, why: 'agree_note' }; }
  var r = await ask(db.from(AGREE_TABLE).select('id, number, chat_id, made_by, people, subject').eq('id', low(id)).limit(1));
  if (r.error) { return { ok: false, why: 'read' }; }
  var a = (r.data || [])[0];
  if (!named(a, me)) { return { ok: false, why: 'not_yours' }; }
  var w = await ask(db.from(AGREE_ANSWERS).insert({ agreement_id: a.id, person_id: me, answer: answer, note: why }));
  var already = false;
  if (w.error) {
    if (said(w.error, 'agreement_withdrawn')) { return { ok: false, why: 'agree_gone' }; }
    if (said(w.error, 'agreement_refused') || twice(w.error)) {
      var mine = await answersOf(db, [a.id]); var had = mine && (mine[low(a.id)] || []).filter(function (x) { return low(x.person_id) === low(me) && x.answer !== 'withdrawn'; })[0];
      if (!had) { return { ok: false, why: mine && said(w.error, 'agreement_refused') ? 'agree_refused' : 'write' }; }
      if (had.answer !== answer) { return { ok: false, why: 'agree_already' }; }
      already = true; // the same answer again: its first answer was lost on the way
    } else { return { ok: false, why: said(w.error, 'agreement_not_yours') ? 'not_yours' : 'write' }; }
  }
  var l = await ask(db.from(CHAT_LINES).select('id').eq('chat_id', a.chat_id).eq('agreement_id', a.id).eq('kind', 'text').order('id', { ascending: true }).limit(1));
  var line = !l.error && (l.data || [])[0] ? Number(l.data[0].id) : 0;
  var after = await Promise.all([
    line ? ackLine(db, me, a.chat_id, line) : null, // answering it is also answering that message (the box, the work grades)
    already ? null : ask(db.from(CHAT_LINES).insert({ chat_id: a.chat_id, person_id: me, kind: answer, body: agreementLine(a.number, a.subject) })),
    answersOf(db, [a.id]),
  ]);
  var state = after[2] ? agreementState(a.people, after[2][low(a.id)], null).state : '';
  if (!already && (state === 'agreed' || state === 'not_agreed')) { await ringMaker(db, a, me, state, line, env); }
  return { ok: true, state: state, already: already };
}

// The writer takes an agreement back, while somebody still has to answer or after somebody did not agree. It stays in the list, as taken back.
export async function takeAgreementBack(db, me, id) {
  if (!(await hasMore(db))) { return { ok: false, why: 'more_off' }; }
  if (!me || !isChatId(id)) { return { ok: false, why: 'bad' }; }
  var r = await ask(db.from(AGREE_TABLE).select('id, number, chat_id, made_by, people, subject').eq('id', low(id)).limit(1));
  if (r.error) { return { ok: false, why: 'read' }; }
  var a = (r.data || [])[0];
  if (!named(a, me) || low(a.made_by) !== low(me)) { return { ok: false, why: 'not_yours' }; }
  var w = await ask(db.from(AGREE_ANSWERS).insert({ agreement_id: a.id, person_id: me, answer: 'withdrawn', note: '' }));
  if (w.error) {
    if (said(w.error, 'agreement_withdrawn') || twice(w.error)) { return { ok: true, already: true }; }
    return { ok: false, why: said(w.error, 'agreement_done') ? 'agree_done' : said(w.error, 'agreement_not_yours') ? 'not_yours' : 'write' };
  }
  await ask(db.from(CHAT_LINES).insert({ chat_id: a.chat_id, person_id: me, kind: 'withdrawn', body: agreementLine(a.number, a.subject) }));
  return { ok: true, already: false };
}

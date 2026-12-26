// v55.83-AKF — agreements in Messages, server side (tables hub_agreements and hub_agreement_answers, script
// sql/v55-83-AKF-message-search-subject-agreements.sql). Max 25 Dec 2026: "This is what we use for agreements"; "3: all of it".
// me is always the verified signed-in person. Only the people named in an agreement can open it, and each of them answers for themselves,
// once. Nothing is ever changed or deleted here: an agreement and its answers are only added (the database refuses anything else, and
// checks who may answer once more by itself).
// Every function answers { ok, why, ... } and never throws. Server only. SWC-safe: var + string concatenation only.
import { CHAT_LINES, CHAT_LINE_COLS_MORE, isChatId, cleanKey, cleanOthers, cleanSubject, peopleSorted, chatPush } from './chats';
import { offWhy, myChat, sayInChat, openTwin, ackLine, peopleKey } from './chats-server';
import { ringPeople } from './phone-alerts-server';
import { isActiveUser } from './active-users';
import { AGREE_TABLE, AGREE_ANSWERS, AGREE_SUBJECT_MAX, AGREE_WORDS_MAX, AGREE_BELONGS_MAX, AGREE_NOTE_MAX, AGREE_PAGE, cleanWords, tooLong, agreementLine, agreementState } from './agreements';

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
  for (var i = 0; i < ids.length; i += TOGETHER) { parts.push(ask(db.from(AGREE_ANSWERS).select(cols || 'agreement_id, person_id, answer, at').in('agreement_id', ids.slice(i, i + TOGETHER)).neq('answer', 'seen').order('id', { ascending: true }).limit(1000))); }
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
    var after = function (state) { return next.filter(function (n) { return low(n.replaces) === low(a.id) && agreementState(n.people, theirs[low(n.id)], null).state === state; })[0] || null; };
    var newer = after('agreed'); var coming = after('waiting');
    var old = (got[2].data || []).filter(function (o) { return low(o.id) === low(a.replaces); })[0] || null;
    var st = agreementState(a.people, got[0][low(a.id)], newer && newer.number);
    return { id: String(a.id), number: Number(a.number), chat: String(a.chat_id), by: a.made_by, at: a.made_at, subject: a.subject, belongs: a.belongs_to || '', people: a.people || [], names: a.names || {},
      state: st.state, waiting: st.waiting, newer: newer ? Number(newer.number) : null, newerId: newer ? String(newer.id) : null, coming: coming ? Number(coming.number) : null, replaces: old ? Number(old.number) : null, replacesId: old ? String(old.id) : null };
  });
}

// v55.83-AKL: one that was undone is on no list and cannot be opened, not by whoever wrote it either
function stands(a) { return a.state !== 'withdrawn'; }

// My agreements, the newest first, or the ones older than a number: { ok, list, more }. A person sees only the ones they are named in.
export async function myAgreements(db, me, before) {
  var off = await offWhy(db); if (off) { return { ok: false, why: off }; }
  if (!me) { return { ok: false, why: 'bad' }; }
  var q = db.from(AGREE_TABLE).select(ROW_COLS).contains('people', [me]);
  if (Number.isSafeInteger(Number(before)) && Number(before) > 0) { q = q.lt('number', Number(before)); }
  var r = await ask(q.order('number', { ascending: false }).limit(AGREE_PAGE + 1));
  if (r.error) { return { ok: false, why: 'read' }; }
  var list = await rowsOf(db, (r.data || []).slice(0, AGREE_PAGE).filter(function (a) { return named(a, me); }));
  return list ? { ok: true, list: list.filter(stands), more: (r.data || []).length > AGREE_PAGE } : { ok: false, why: 'read' };
}
// these agreements of mine, in this order (what the search found); null when it could not be read
export async function agreementsById(db, me, ids) {
  if (!ids.length) { return []; }
  var r = await ask(db.from(AGREE_TABLE).select(ROW_COLS).in('id', ids).limit(100));
  if (r.error) { return null; }
  var by = {}; (r.data || []).forEach(function (a) { if (named(a, me)) { by[low(a.id)] = a; } });
  var rows = await rowsOf(db, ids.map(function (id) { return by[low(id)]; }).filter(Boolean));
  return rows && rows.filter(stands);
}
// For the boxes: the ones that wait for my answer, with their words, and the ones I wrote that ended and I have not seen yet (ended =
// 'agreed' or 'not_agreed', endedBy, note, endedAt). Null = could not be read this time (the screen keeps what it has).
export async function agreementsForMe(db, me) {
  var off = me ? await offWhy(db) : 'more_off';
  if (off) { return off === 'read' ? null : []; }
  var r = await ask(db.rpc('hub_agreements_for_me', { p_me: me }));
  if (r.error || !Array.isArray(r.data)) { return null; }
  return r.data.filter(function (a) { return named(a, me); }).map(function (a) {
    return { id: String(a.id), number: Number(a.number), chat: String(a.chat_id), by: a.made_by, at: a.made_at, subject: a.subject, words: a.words, belongs: a.belongs_to || '', people: a.people || [], names: a.names || {},
      ended: a.ended || null, endedBy: a.ended_by || null, note: a.ended_note || '', endedAt: a.ended_at || null };
  });
}
// The writer has read how it ended: its box does not come again. Answers { ok, why }.
export async function agreementSeen(db, me, id) {
  var off = await offWhy(db); if (off) { return { ok: false, why: off }; }
  if (!me || !isChatId(id)) { return { ok: false, why: 'bad' }; }
  var w = await ask(db.from(AGREE_ANSWERS).insert({ agreement_id: low(id), person_id: me, answer: 'seen', note: '' }));
  return !w.error || twice(w.error) ? { ok: true } : { ok: false, why: said(w.error, 'agreement_not_yours') ? 'not_yours' : 'write' };
}
// One agreement in full: its words, every answer, who left. Only for a person named in it.
export async function oneAgreement(db, me, id) {
  var off = await offWhy(db); if (off) { return { ok: false, why: off }; }
  if (!me || !isChatId(id)) { return { ok: false, why: 'not_yours' }; }
  var r = await ask(db.from(AGREE_TABLE).select(ROW_COLS + ', words, from_line_id').eq('id', low(id)).limit(1));
  if (r.error) { return { ok: false, why: 'read' }; }
  var a = (r.data || [])[0];
  if (!named(a, me)) { return { ok: false, why: 'not_yours' }; }
  var got = await Promise.all([rowsOf(db, [a]), answersOf(db, [a.id], 'agreement_id, person_id, answer, note, at'), ask(db.from('users').select('id, name, active').in('id', a.people).limit(100))]);
  if (!got[0] || !got[1] || got[2].error) { return { ok: false, why: 'read' }; }
  if (!stands(got[0][0])) { return { ok: false, why: 'agree_undone' }; }
  var here = {}; (got[2].data || []).forEach(function (u) { if (isActiveUser(u)) { here[low(u.id)] = true; } });
  return { ok: true, agreement: Object.assign({}, got[0][0], { words: a.words, answers: (got[1][low(a.id)] || []).map(function (x) { return { person_id: x.person_id, answer: x.answer, note: x.note || '', at: x.at }; }), left: a.people.filter(function (p) { return !here[low(p)]; }) }) };
}

// Write an agreement down and ask the others. f = { chat, line: the message its words came from, subject, words, people: who must agree
// (without me), belongs, replaces: the id of the one it is a new version of, moves: the id of one of mine that is undone once this one is saved (it was put in
// the wrong conversation; the answer says stays: true when that did not work), key: the key of this send }. A line "Agreement - its title" goes in the
// conversation, and the phones of the people asked say who asks (never the subject, never the words). The same send arriving twice is saved
// once, and the second time finishes what the first left undone. Answers { ok, why, id, number, chat, other }.
// v55.83-AKL (Max 26 Dec 2026: "I should be able to add an agreement to an open existing conversation"): written in a closed conversation
// that cannot open again, because the same people have an open one with this subject, it goes into that open one (chat in the answer says
// where it is). A new version has to stay beside the older agreement, so that one is refused with the way out (agree_other).
export async function makeAgreement(db, me, f, env, nowMs) {
  var off = await offWhy(db); if (off) { return { ok: false, why: off }; }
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
  var had = await ask(db.from(AGREE_TABLE).select('id, number, subject, chat_id').eq('made_by', me).eq('send_key', key).limit(1)); // this very send, already saved
  if (had.error) { return { ok: false, why: 'read' }; }
  var made = (had.data || [])[0] || null; var moved = false;
  if (!made && x.moves) { // one of mine that is in the wrong conversation: it is removed there once this one is saved
    var wrong = await oneAgreement(db, me, x.moves);
    if (!wrong.ok && wrong.why !== 'agree_undone') { return wrong; }
    if (wrong.ok && low(wrong.agreement.by) !== low(me)) { return { ok: false, why: 'not_yours' }; }
    if (wrong.ok && wrong.agreement.state !== 'waiting') { return { ok: false, why: wrong.agreement.state === 'agreed' || wrong.agreement.state === 'replaced' ? 'agree_done' : 'agree_over' }; }
  }
  if (!made) {
    if (chat.closed_at) { // writing opens it again, unless the same people have another open one with this subject
      var twin = await openTwin(db, peopleKey(chat.people), chat.about_message, chat.subject);
      if (twin.error) { return { ok: false, why: 'read' }; }
      if (twin.chat && x.replaces) { return { ok: false, why: 'agree_other', other: twin.chat.id }; }
      if (twin.chat) { chat = twin.chat; moved = true; }
    }
    var u = await ask(db.from('users').select('id, name, active').in('id', chat.people).limit(100));
    if (u.error) { return { ok: false, why: 'read' }; }
    var names = {}; var here = {};
    (u.data || []).forEach(function (p) { var k = low(p.id); names[k] = String(p.name || '').trim(); if (isActiveUser(p)) { here[k] = true; } });
    if (people.some(function (p) { return !here[low(p)]; })) { return { ok: false, why: 'inactive' }; }
    var only = {}; people.forEach(function (p) { only[low(p)] = names[low(p)] || 'Someone'; });
    var row = { chat_id: chat.id, made_by: me, people: people, names: only, subject: subject, words: words, belongs_to: belongs || null, send_key: key };
    var line = Number(x.line); if (!moved && Number.isSafeInteger(line) && line > 0) { row.from_line_id = line; } // a line of the closed one is not in this one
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
    var w = await ask(db.from(AGREE_TABLE).insert(row).select('id, number, subject, chat_id'));
    made = !w.error && (w.data || [])[0];
    if (!made && twice(w.error)) { var again = await ask(db.from(AGREE_TABLE).select('id, number, subject, chat_id').eq('made_by', me).eq('send_key', key).limit(1)); made = !again.error && (again.data || [])[0]; }
    if (!made) { return { ok: false, why: said(w.error, 'agreement_people') ? 'agree_people' : said(w.error, 'agreement_newer') ? 'agree_newer' : said(w.error, 'agreement_line') || said(w.error, 'agreement_replaces') ? 'bad' : 'write' }; }
  }
  var off9 = x.moves ? await takeAgreementBack(db, me, x.moves) : null;
  var home = String(made.chat_id || chat.id); // where it was saved, also when this is the second time the same send comes
  var told = await sayInChat(db, me, home, agreementLine(made.subject), env, nowMs, { key: key, seen: x.seen, agreement: made.id, asked: people });
  // the agreement is saved and its box waits for everybody asked, also when the line did not get in: the same send again puts it in
  if (!told.ok) { return { ok: false, why: told.why === 'unlisted' || told.why === 'other_open' ? told.why : 'agree_line', id: made.id, other: told.other || null }; }
  return { ok: true, id: String(made.id), number: Number(made.number), chat: home, stays: !!off9 && !off9.ok };
}

// "Sam agreed. Agreement 14: ..." in the conversation, once per person and agreement
function smallLine(a, me, kind) { return { chat_id: a.chat_id, person_id: me, kind: kind, body: agreementLine(a.subject), agreement_id: a.id, send_key: (kind === 'withdrawn' ? 'back-' : 'answer-') + low(a.id) }; }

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
  var off = await offWhy(db); if (off) { return { ok: false, why: off }; }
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
      already = true; // the same answer again: the Hub's answer to the first was lost on the way. What it left undone is done now.
    } else { return { ok: false, why: said(w.error, 'agreement_not_yours') ? 'not_yours' : 'write' }; }
  }
  var l = await ask(db.from(CHAT_LINES).select('id').eq('chat_id', a.chat_id).eq('agreement_id', a.id).eq('kind', 'text').order('id', { ascending: true }).limit(1));
  var line = !l.error && (l.data || [])[0] ? Number(l.data[0].id) : 0;
  var after = await Promise.all([
    line ? ackLine(db, me, a.chat_id, line) : null, // answering it is also answering that message (the box, the work grades)
    ask(db.from(CHAT_LINES).insert(smallLine(a, me, answer))), // its own key: the same answer never makes two
    answersOf(db, [a.id]),
  ]);
  var all = (after[2] && after[2][low(a.id)]) || [];
  var state = after[2] ? agreementState(a.people, all, null).state : '';
  // the writer's phone rings once, for the answer that ended it: my refusal, or my "I agree" when it was the last one (the database's clock says)
  var mineAt = (all.filter(function (x) { return low(x.person_id) === low(me); })[0] || {}).at;
  var last = answer === 'agreed' && !!mineAt && !all.some(function (x) { return String(x.at) > String(mineAt); });
  if ((!already || !after[1].error) && state === answer && (answer === 'not_agreed' || last)) { await ringMaker(db, a, me, state, line, env); }
  return { ok: true, state: state, already: already };
}

// Undo agreement: whoever wrote it, while somebody still has to answer or after somebody did not agree. From then on no screen shows it (undoneOf,
// stands); the record stays in the database, locked. Its line 'withdrawn' is the note that stays in the conversation: "Agreement -
// its title, removed by ..." (Max 26 Dec 2026: "Agreement removed. As like an audit in the chat tree"). Answers { ok, why, already, line: that note }.
export async function takeAgreementBack(db, me, id) {
  var off = await offWhy(db); if (off) { return { ok: false, why: off }; }
  if (!me || !isChatId(id)) { return { ok: false, why: 'bad' }; }
  var r = await ask(db.from(AGREE_TABLE).select('id, number, chat_id, made_by, people, subject').eq('id', low(id)).limit(1));
  if (r.error) { return { ok: false, why: 'read' }; }
  var a = (r.data || [])[0];
  if (!named(a, me) || low(a.made_by) !== low(me)) { return { ok: false, why: 'not_yours' }; }
  var w = await ask(db.from(AGREE_ANSWERS).insert({ agreement_id: a.id, person_id: me, answer: 'withdrawn', note: '' }));
  var already = !!w.error && (said(w.error, 'agreement_withdrawn') || twice(w.error));
  if (w.error && !already) { return { ok: false, why: said(w.error, 'agreement_done') ? 'agree_done' : said(w.error, 'agreement_not_yours') ? 'not_yours' : 'write' }; }
  var note = await ask(db.from(CHAT_LINES).insert(smallLine(a, me, 'withdrawn')).select(CHAT_LINE_COLS_MORE));
  if (note.error && !twice(note.error)) { note = await ask(db.from(CHAT_LINES).insert(smallLine(a, me, 'withdrawn')).select(CHAT_LINE_COLS_MORE)); } // the note must be there: once more
  return { ok: true, already: already, line: (!note.error && (note.data || [])[0]) || null };
}

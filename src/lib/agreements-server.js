// v55.83-AKF — agreements in Messages, server side (tables hub_agreements and hub_agreement_answers, script
// sql/v55-83-AKF-message-search-subject-agreements.sql). Max 25 Dec 2026: "This is what we use for agreements"; "3: all of it".
// me is always the verified signed-in person. Only the people named in an agreement can open it, and each of them answers for themselves,
// once. Nothing is ever changed or deleted here: an agreement and its answers are only added (the database refuses anything else, and
// checks who may answer once more by itself).
// Every function answers { ok, why, ... } and never throws. Server only. SWC-safe: var + string concatenation only.
import { CHAT_TABLE, CHAT_LINES, CHAT_LINE_COLS_MORE, isChatId, cleanKey, cleanOthers, cleanSubject, peopleSorted, chatPush } from './chats';
import { offWhy, myChat, notThere, sayInChat, openTwin, ackLine, peopleKey, deleteLevel } from './chats-server';
import { ringPeople } from './phone-alerts-server';
import { isActiveUser } from './active-users';
import { attachedTo, seen, takeAttached, keepAttached, changesOf, keepChangeAsk, keepEdited } from './agreement-extras-server'; // v55.83-AKS
import { attachKey, changeMessage, mayAskChange, CHANGE_QUIET_MS } from './agreement-extras';
import { AGREE_TABLE, AGREE_ANSWERS, AGREE_SUBJECT_MAX, AGREE_WORDS_MAX, AGREE_BELONGS_MAX, AGREE_NOTE_MAX, AGREE_PAGE, cleanWords, tooLong, agreementLine, agreementState, canUndo, canTakeBack, canMove, canEdit, needsReason, sameAgreement, CHANGED, REASON } from './agreements';

var ROW_COLS = 'id, number, chat_id, made_by, people, names, subject, belongs_to, replaces, made_at, send_key'; // send_key finds what is attached; it never leaves the server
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
// v55.83-AKQ — the others that are the same agreement as a (a = its row with words, people, belongs_to, and made_by and send_key, or att = attachKey of what is attached), with where each stands (rowsOf), the
// oldest first; or null when that could not be read. inside = also one that asks more people than a.
async function copiesOf(db, a, inside) {
  var r = await ask(db.from(AGREE_TABLE).select(ROW_COLS + ', words').eq('chat_id', a.chat_id).eq('subject', a.subject).order('number', { ascending: true }).limit(50));
  if (r.error || !Array.isArray(r.data)) { return null; }
  var plain = Object.assign({}, a, { att: '' }); var like = r.data.filter(function (x) { return low(x.id) !== low(a.id) && sameAgreement(x, plain, inside); });
  if (!like.length) { return []; }
  var had = await attachedTo(db, a.send_key ? like.concat([a]) : like); if (!had) { return null; } // v55.83-AKS: the same words with another file are another agreement
  var att = a.send_key ? attachKey(had[low(a.id)]) : a.att || '';
  return rowsOf(db, like.filter(function (x) { return attachKey(had[low(x.id)]) === att; }));
}
// The rows of a list: each agreement with where it stands. Null when it could not be read.
async function rowsOf(db, list) {
  if (!list.length) { return []; }
  var ids = list.map(function (a) { return a.id; }); var olds = list.map(function (a) { return a.replaces; }).filter(Boolean);
  var got = await Promise.all([answersOf(db, ids), ask(db.from(AGREE_TABLE).select('id, number, people, replaces').in('replaces', ids).order('number', { ascending: true }).limit(500)), olds.length ? ask(db.from(AGREE_TABLE).select('id, number').in('id', olds).limit(200)) : { data: [] }]);
  if (!got[0] || got[1].error || got[2].error) { return null; }
  var next = got[1].data || []; var theirs = next.length ? await answersOf(db, next.map(function (n) { return n.id; })) : {};
  if (!theirs) { return null; }
  var two = await Promise.all([deleteLevel(db), changesOf(db, ids)]); var free = two[0] >= 2; var any = two[0] >= 3; var asked = two[1] || {}; // a change nobody could read is asked for once more, never lost
  return list.map(function (a) {
    var after = function (state) { return next.filter(function (n) { return low(n.replaces) === low(a.id) && agreementState(n.people, theirs[low(n.id)], null).state === state; })[0] || null; };
    var newer = after('agreed'); var coming = after('waiting');
    var old = (got[2].data || []).filter(function (o) { return low(o.id) === low(a.replaces); })[0] || null;
    var st = agreementState(a.people, got[0][low(a.id)], newer && newer.number);
    // v55.83-AKS: who asked for a change and did not agree since
    var x = asked[low(a.id)] || { changes: [], edited: null }; var changes = x.changes.filter(function (c) { return !(got[0][low(a.id)] || []).some(function (y) { return y.answer === 'agreed' && low(y.person_id) === c.person && Date.parse(y.at) > Date.parse(c.at); }); });
    return { id: String(a.id), number: Number(a.number), chat: String(a.chat_id), by: a.made_by, at: a.made_at, subject: a.subject, belongs: a.belongs_to || '', people: a.people || [], names: a.names || {}, changes: changes, edited: x.edited,
      approved: (got[0][low(a.id)] || []).filter(function (x) { return x.answer === 'agreed' && low(x.person_id) !== low(a.made_by); }).length, free: free, any: any, state: st.state, waiting: st.waiting, newer: newer ? Number(newer.number) : null, newerId: newer ? String(newer.id) : null, coming: coming ? Number(coming.number) : null, replaces: old ? Number(old.number) : null, replacesId: old ? String(old.id) : null };
  });
}

// v55.83-AKL: one that was undone is on no list and cannot be opened, not by whoever wrote it either
function stands(a) { return a.state !== 'withdrawn'; }
// v55.83-AMF: the agreements that still stand in one conversation, the newest first, or null (chat-delete-server.js: they are deleted before it is)
export async function agreementsIn(db, chatId) {
  var r = await ask(db.from(AGREE_TABLE).select(ROW_COLS).eq('chat_id', low(chatId)).order('number', { ascending: false }).limit(200));
  var list = r.error ? null : await rowsOf(db, r.data || []);
  return list && list.filter(stands);
}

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
  // v55.83-AKQ: the same agreement sent more than once asks once (copies = how many), and the answer counts for all of them
  // v55.83-AKS: with what is attached (attach_failed = that could not be read: nobody agrees to something without knowing it), without the ones I
  // asked a change of since yesterday, and saying so when the words were changed after I agreed
  var mine = r.data.filter(function (a) { return named(a, me); }); var first = []; var n = {}; if (!mine.length) { return []; }
  var ids = mine.map(function (a) { return a.id; }); var more = await Promise.all([ask(db.from(AGREE_TABLE).select('id, chat_id, made_by, send_key').in('id', ids).limit(100)).then(function (k) { return k.error ? null : attachedTo(db, k.data || []); }), changesOf(db, ids)]);
  var with_ = more[0] || {}; var asked = more[1] || {}; mine = mine.map(function (a) { return Object.assign({}, a, { att: attachKey(with_[low(a.id)]) }); });
  var quiet = function (a) { return !a.ended && ((asked[low(a.id)] || {}).changes || []).some(function (c) { return c.person === low(me) && Date.now() - Date.parse(c.at) < CHANGE_QUIET_MS; }); };
  var still = mine.filter(quiet); mine = mine.filter(function (a) { return a.ended || !still.some(function (q) { return sameAgreement(q, a); }); });
  mine.forEach(function (a) { var f = first.filter(function (x) { return (x.ended || '') === (a.ended || '') && sameAgreement(x, a); })[0]; if (f) { n[f.id]++; } else { first.push(a); n[a.id] = 1; } });
  return first.map(function (a) {
    return { id: String(a.id), number: Number(a.number), chat: String(a.chat_id), by: a.made_by, at: a.made_at, subject: a.subject, words: a.words, belongs: a.belongs_to || '', people: a.people || [], names: a.names || {},
      attached: shown(with_[low(a.id)]), attach_failed: !more[0], edited: (asked[low(a.id)] || {}).edited || null,
      copies: n[a.id], ended: a.ended || null, endedBy: a.ended_by || null, note: a.ended_note || '', endedAt: a.ended_at || null };
  });
}
// for a box: what is attached, by name only; the links that open the files are read once, by the box itself (they work for a short time)
function shown(x) { return { files: ((x && x.files) || []).map(function (f) { return { name: f.name, size: f.size, type: f.type }; }), links: (x && x.links) || [], invoices: (x && x.invoices) || [] }; }
// The writer has read how it ended: its box does not come again. Answers { ok, why }.
export async function agreementSeen(db, me, id) {
  var off = await offWhy(db); if (off) { return { ok: false, why: off }; }
  if (!me || !isChatId(id)) { return { ok: false, why: 'bad' }; }
  var w = await ask(db.from(AGREE_ANSWERS).insert({ agreement_id: low(id), person_id: me, answer: 'seen', note: '' }));
  if (w.error && !twice(w.error)) { return { ok: false, why: said(w.error, 'agreement_not_yours') ? 'not_yours' : 'write' }; }
  var r = await ask(db.from(AGREE_TABLE).select('id, chat_id, made_by, send_key, people, subject, words, belongs_to').eq('id', low(id)).limit(1)); // v55.83-AKQ: its copies that ended too
  var same = !r.error && (r.data || [])[0] ? await copiesOf(db, r.data[0]) : null;
  await Promise.all((same || []).filter(function (c) { return low(c.by) === low(me) && (c.state === 'agreed' || c.state === 'not_agreed'); }).map(function (c) { return ask(db.from(AGREE_ANSWERS).insert({ agreement_id: c.id, person_id: me, answer: 'seen', note: '' })); }));
  return { ok: true };
}
// One agreement in full: its words, every answer, who left. Only for a person named in it.
export async function oneAgreement(db, me, id) {
  var off = await offWhy(db); if (off) { return { ok: false, why: off }; }
  if (!me || !isChatId(id)) { return { ok: false, why: 'not_yours' }; }
  var r = await ask(db.from(AGREE_TABLE).select(ROW_COLS + ', words, from_line_id').eq('id', low(id)).limit(1));
  if (r.error) { return { ok: false, why: 'read' }; }
  var a = (r.data || [])[0];
  if (!named(a, me)) { return { ok: false, why: 'not_yours' }; }
  return inFull(db, a);
}
// v55.83-AKQ — agreements in full for the owner's own screen "Every message sent in the Hub" (its route lets only the owner through; nothing here
// asks who reads): { id: agreement }, or null. One that was deleted is left out.
export async function readAgreements(db, ids) {
  if (!ids.length) { return {}; }
  var r = await ask(db.from(AGREE_TABLE).select(ROW_COLS + ', words, from_line_id').in('id', ids).limit(200));
  if (r.error) { return null; }
  var got = await Promise.all((r.data || []).map(function (a) { return inFull(db, a); })); var out = {};
  if (got.some(function (g) { return !g.ok && g.why === 'read'; })) { return null; }
  got.forEach(function (g) { if (g.ok) { out[low(g.agreement.id)] = g.agreement; } });
  return out;
}
async function inFull(db, a) {
  var got = await Promise.all([rowsOf(db, [a]), answersOf(db, [a.id], 'agreement_id, person_id, answer, note, at'), ask(db.from('users').select('id, name, active').in('id', a.people).limit(100)), attachedTo(db, [a])]);
  if (!got[0] || !got[1] || got[2].error || !got[3]) { return { ok: false, why: 'read' }; }
  if (!stands(got[0][0])) { return { ok: false, why: 'agree_undone' }; }
  var here = {}; (got[2].data || []).forEach(function (u) { if (isActiveUser(u)) { here[low(u.id)] = true; } });
  return { ok: true, agreement: Object.assign({}, got[0][0], { words: a.words, attached: await seen(db, got[3][low(a.id)]), answers: (got[1][low(a.id)] || []).map(function (x) { return { person_id: x.person_id, answer: x.answer, note: x.note || '', at: x.at }; }), left: a.people.filter(function (p) { return !here[low(p)]; }) }) };
}

// Write an agreement down and ask the others. f = { chat, line: the message its words came from, subject, words, people: who must agree
// (without me), belongs, replaces: the id of the one it is a new version of, moves: the id of one of mine that is undone once this one is saved (it was put in
// the wrong conversation; the answer says stays: true when that did not work), edits: the id of one of mine that nobody agreed to yet, and that this one
// takes the place of (v55.83-AKQ), files, links, invoices: what goes with it (v55.83-AKS, takeAttached), key: the key of this send }. A line "Agreement - its title" goes in the
// conversation, and the phones of the people asked say who asks and the subject of the conversation (never the title of the agreement, never its words). The same send arriving twice is saved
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
  if (!chat) { return { ok: false, why: notThere(found) }; }
  if (others.some(function (p) { return !named(chat, p); })) { return { ok: false, why: 'agree_people' }; }
  var people = peopleSorted(others, me);
  var had = await ask(db.from(AGREE_TABLE).select('id, number, subject, chat_id').eq('made_by', me).eq('send_key', key).limit(1)); // this very send, already saved
  if (had.error) { return { ok: false, why: 'read' }; }
  var made = (had.data || [])[0] || null; var moved = false; var same = null;
  var out = x.moves || x.edits || null; var wrong = null;
  if (!made && out) { // one of mine that is in the wrong conversation, or that I edit: it is removed once this one is saved
    wrong = await oneAgreement(db, me, out);
    if (!wrong.ok && wrong.why !== 'agree_undone') { return wrong; }
    if (wrong.ok && low(wrong.agreement.by) !== low(me)) { return { ok: false, why: 'not_yours' }; }
    if (wrong.ok && x.edits && wrong.agreement.state !== 'agreed' && !canEdit(wrong.agreement, me)) { return { ok: false, why: 'agree_edit' }; }
    if (wrong.ok && (wrong.agreement.state === 'agreed' || !canTakeBack(wrong.agreement, me))) { return { ok: false, why: 'agree_done' }; }
    if (wrong.ok && x.moves && !canMove(wrong.agreement, me)) { return { ok: false, why: 'agree_move' }; } // somebody agreed: moving would delete it
  }
  if (!made) {
    var bring = await takeAttached(db, me, x, async function (id) { // a file of an agreement I may read goes along to its new version
      var o = await ask(db.from(AGREE_TABLE).select('id, chat_id, made_by, send_key, people').eq('id', low(id)).limit(1)); if (o.error) { return { ok: false, why: 'read' }; }
      return named((o.data || [])[0], me) ? { ok: true, row: o.data[0] } : { ok: false, why: 'file_gone' };
    });
    if (!bring.ok) { return bring; }
    if (chat.closed_at) { // writing opens it again, unless the same people have another open one with this subject
      var twin = await openTwin(db, peopleKey(chat.people), chat.about_message, chat.subject);
      if (twin.error) { return { ok: false, why: 'read' }; }
      if (twin.chat && x.replaces) { return { ok: false, why: 'agree_other', other: twin.chat.id }; }
      if (twin.chat) { chat = twin.chat; moved = true; }
    }
    var u = await ask(db.from('users').select('id, name, active').in('id', chat.people).limit(100));
    if (u.error) { return { ok: false, why: 'read' }; }
    // v55.83-AKQ (Max 26 Dec 2026: "it needs to prevent you from sending the same agreement multiple times. It should not let you do that"): the same one
    // waits for answers, or was agreed: it is not sent a second time. One that was refused or deleted can be asked again.
    var asked = { id: '', chat_id: chat.id, subject: subject, words: words, belongs_to: belongs || null, people: people, att: attachKey(bring.attached) };
    if (x.edits && wrong.ok && sameAgreement(Object.assign({}, wrong.agreement, { att: attachKey(wrong.agreement.attached) }), asked)) { return { ok: true, id: wrong.agreement.id, number: wrong.agreement.number, chat: wrong.agreement.chat, stays: false, same: { unchanged: true } }; }
    var before = await copiesOf(db, asked, true);
    if (!before) { return { ok: false, why: 'read' }; }
    same = before.filter(function (c) { return low(c.id) !== low(x.edits) && (c.state === 'waiting' || c.state === 'agreed'); })[0] || null;
    if (same) {
      var gone = x.moves && low(same.id) !== low(x.moves) ? await takeAgreementBack(db, me, x.moves) : null;
      return { ok: true, id: same.id, number: same.number, chat: same.chat, stays: !!gone && !gone.ok, same: { by: same.by, at: same.at, waiting: same.waiting } };
    }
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
      if (old.agreement.state === 'agreed') { return { ok: false, why: 'agree_done' }; } // v55.83-AKQ: locked, until a super admin deletes it
      if (old.agreement.state === 'replaced') { return { ok: false, why: 'agree_replaced' }; }
      // everybody of the old one has to be asked again (who left the Hub cannot be): nobody's agreement is replaced behind their back
      if (old.agreement.people.some(function (p) { return here[low(p)] && !named({ people: people }, p); })) { return { ok: false, why: 'agree_all' }; }
      row.replaces = old.agreement.id;
    }
    // a new version that is edited: the database never keeps two newer versions side by side, so the old words go first
    if (x.edits && x.replaces && wrong.ok) { var first = await takeAgreementBack(db, me, x.edits, true); if (!first.ok) { return first; } }
    if (!(await keepAttached(db, me, chat.id, key, bring.attached))) { return { ok: false, why: 'write' }; } // before the agreement: nobody ever sees it without them
    var w = await ask(db.from(AGREE_TABLE).insert(row).select('id, number, subject, chat_id'));
    made = !w.error && (w.data || [])[0];
    if (!made && twice(w.error)) { var again = await ask(db.from(AGREE_TABLE).select('id, number, subject, chat_id').eq('made_by', me).eq('send_key', key).limit(1)); made = !again.error && (again.data || [])[0]; }
    if (!made) { return { ok: false, why: said(w.error, 'agreement_people') ? 'agree_people' : said(w.error, 'agreement_newer') ? 'agree_newer' : said(w.error, 'agreement_line') || said(w.error, 'agreement_replaces') ? 'bad' : 'write' }; }
  }
  if (x.edits && wrong && wrong.ok) { // v55.83-AKS: whoever agreed to the older words is told why it asks again; and copies of the older words go too
    var was = wrong.agreement; await keepEdited(db, me, made.id, was.id, was.answers.filter(function (y) { return y.answer === 'agreed' && low(y.person_id) !== low(me); }).map(function (y) { return low(y.person_id); }));
    var rest = await copiesOf(db, { id: was.id, chat_id: was.chat, subject: was.subject, words: was.words, belongs_to: was.belongs, people: was.people, att: attachKey(was.attached) });
    for (var c9 = 0; c9 < (rest || []).length; c9++) { if (low(rest[c9].by) === low(me) && rest[c9].state === 'waiting') { await takeAgreementBack(db, me, rest[c9].id, true); } }
  }
  var off9 = out ? await takeAgreementBack(db, me, out, !!x.edits) : null;
  var home = String(made.chat_id || chat.id); // where it was saved, also when this is the second time the same send comes
  var told = await sayInChat(db, me, home, agreementLine(made.subject), env, nowMs, { key: key, seen: x.seen, agreement: made.id, asked: people });
  // the agreement is saved and its box waits for everybody asked, also when the line did not get in: the same send again puts it in
  if (!told.ok) { return { ok: false, why: told.why === 'unlisted' || told.why === 'other_open' ? told.why : 'agree_line', id: made.id, other: told.other || null }; }
  return { ok: true, id: String(made.id), number: Number(made.number), chat: home, stays: !!off9 && !off9.ok };
}

// "Sam agreed. Agreement 14: ..." in the conversation, once per person and agreement
function smallLine(a, me, kind, changed, why) { return { chat_id: a.chat_id, person_id: me, kind: kind, body: (changed ? CHANGED : '') + agreementLine(a.subject) + (why ? REASON + why : ''), agreement_id: a.id, send_key: (kind === 'withdrawn' ? 'back-' : 'answer-') + low(a.id) }; }

function ringMaker(db, a, me, how, line, env) {
  var t = null; var cap = new Promise(function (resolve) { t = setTimeout(resolve, RING_WAIT_MS); });
  // v55.83-ALH: and what the conversation is about; could not be read = the alert goes without it
  var ring = Promise.all([ask(db.from('users').select('id, name, active').in('id', [a.made_by, me]).limit(2)), ask(db.from(CHAT_TABLE).select('id, subject, people').eq('id', a.chat_id).limit(1))]).then(function (two) {
    var u = two[0]; var chat = (!two[1].error && (two[1].data || [])[0]) || null;
    var of = function (id) { return (u.data || []).filter(function (p) { return low(p.id) === low(id); })[0]; };
    if (u.error || !of(a.made_by) || !isActiveUser(of(a.made_by))) { return null; }
    return ringPeople(db, [low(a.made_by)], chatPush(a.chat_id, (of(me) || {}).name, { answered: how, number: a.number, line: line, subject: chat ? String(chat.subject || '') : undefined, count: chat ? (chat.people || []).length : 0 }), env, { actorId: me });
  }).catch(function () { return null; });
  return Promise.race([ring, cap]).then(function () { clearTimeout(t); });
}

// My answer: answer = 'agreed' or 'not_agreed' (then note = why, if they want to say). Once, for good. The conversation gets a small line,
// and the writer's phone rings when somebody does not agree, or when the last one agreed. v55.83-AKQ: the same agreement sent more than once gets
// the same answer everywhere, without another line. Answers { ok, why, state, already, agreement: who answered and when }.
export async function answerAgreement(db, me, id, answer, note, env) {
  var off = await offWhy(db); if (off) { return { ok: false, why: off }; }
  if (!me || !isChatId(id) || (answer !== 'agreed' && answer !== 'not_agreed')) { return { ok: false, why: 'bad' }; }
  var why = answer === 'not_agreed' ? cleanWords(note) : '';
  if (tooLong(why, AGREE_NOTE_MAX)) { return { ok: false, why: 'agree_note' }; }
  var r = await ask(db.from(AGREE_TABLE).select('id, number, chat_id, made_by, send_key, people, subject, words, belongs_to').eq('id', low(id)).limit(1));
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
  await answerCopies(db, a, me, answer, why);
  var now = await oneAgreement(db, me, a.id);
  return { ok: true, state: state, already: already, agreement: now.ok ? now.agreement : null };
}
// my answer on the copies of a that still wait for me; their messages are answered too. One that fails asks again by itself.
async function answerCopies(db, a, me, answer, note) {
  var same = ((await copiesOf(db, a)) || []).filter(function (c) { return c.state === 'waiting' && c.waiting.indexOf(low(me)) !== -1; });
  if (!same.length) { return; }
  var l = await ask(db.from(CHAT_LINES).select('id, agreement_id').eq('chat_id', a.chat_id).eq('kind', 'text').in('agreement_id', same.map(function (c) { return c.id; })).order('id', { ascending: true }).limit(50));
  await Promise.all(same.map(async function (c) {
    var w = await ask(db.from(AGREE_ANSWERS).insert({ agreement_id: c.id, person_id: me, answer: answer, note: note }));
    var line = !w.error && !l.error && (l.data || []).filter(function (x) { return low(x.agreement_id) === low(c.id); })[0];
    if (line) { await ackLine(db, me, a.chat_id, Number(line.id)); }
  }));
}

// v55.83-AKS — I ask whoever wrote it for a change (Max 26 Dec 2026: "you can request that the original owner opens it again"). It goes in the
// conversation as an ordinary message of mine, so they get its box and its alert, and from then on they can open the agreement again although
// somebody agreed. Once per person; its box stays away from me for a day. Answers { ok, why, already, chat, agreement }.
export async function askAgreementChange(db, me, id, note, env, nowMs) {
  var words = cleanWords(note);
  if (!words) { return { ok: false, why: 'agree_change_words' }; }
  if (tooLong(words, AGREE_NOTE_MAX)) { return { ok: false, why: 'agree_change_long' }; }
  var a = await oneAgreement(db, me, id); if (!a.ok) { return a; }
  var row = a.agreement; var mine = row.changes.filter(function (c) { return c.person === low(me); })[0];
  if (low(row.by) === low(me)) { return { ok: false, why: 'bad' }; }
  if (row.state !== 'waiting') { return { ok: false, why: row.state === 'not_agreed' ? 'agree_refused' : 'agree_done' }; }
  if (mine ? mine.note !== words : !mayAskChange(row, me)) { return { ok: false, why: 'agree_change_had' }; }
  var kept = mine ? 'had' : await keepChangeAsk(db, me, row.id, words);
  if (kept === 'no') { return { ok: false, why: 'write' }; }
  var told = await sayInChat(db, me, row.chat, changeMessage(row.subject, words, low(row.id)), env, nowMs, { key: 'change-' + low(row.id) });
  if (!told.ok) { return { ok: false, why: told.why === 'other_open' ? 'other_open' : 'agree_change_line', other: told.other || null }; } // the same press again puts it in
  var now = await oneAgreement(db, me, row.id);
  return { ok: true, already: kept === 'had', chat: row.chat, agreement: now.ok ? now.agreement : null };
}

// Delete agreement: a super admin (boss) any of them (v55.83-AKX). Its writer only by changing or moving it (makeAgreement), never with the button: the two doors ask who it is. From then on no screen shows it (undoneOf,
// stands); the record stays in the database, locked. Its line 'withdrawn' is the note that stays in the conversation: "Agreement -
// its title, removed by ..." (Max 26 Dec 2026: "Agreement removed. As like an audit in the chat tree"). changed = it is edited, and the note says so.
// Answers { ok, why, already, line: that note }.
export async function takeAgreementBack(db, me, id, changed, boss, reason) {
  var off = await offWhy(db); if (off) { return { ok: false, why: off }; }
  if (!me || !isChatId(id)) { return { ok: false, why: 'bad' }; }
  var r = await ask(db.from(AGREE_TABLE).select('id, number, chat_id, made_by, people, subject').eq('id', low(id)).limit(1));
  if (r.error) { return { ok: false, why: 'read' }; }
  var a = (r.data || [])[0];
  var mine = named(a, me) && low(a.made_by) === low(me);
  if (!a || (!mine && boss !== true)) { return { ok: false, why: 'not_yours' }; }
  // v55.83-AKQ (Max 26 Dec 2026: "once all the parties agree to it, you cannot delete it unless a super admin comes in and deletes it"): the database
  // checks both once more.
  var at = await rowsOf(db, [a]);
  if (!at) { return { ok: false, why: 'read' }; }
  if (at[0].state === 'replaced') { return { ok: false, why: 'agree_replaced' }; }
  if (at[0].state !== 'withdrawn' && !canTakeBack(at[0], mine ? me : null) && !canUndo(at[0], mine ? me : null, boss)) { return { ok: false, why: at[0].state === 'agreed' ? 'agree_done' : 'not_yours' }; }
  var why = cleanWords(reason); // kept whenever there is one
  if (at[0].state !== 'withdrawn' && needsReason(at[0], me) && !why) { return { ok: false, why: 'agree_reason' }; }
  if (tooLong(why, AGREE_NOTE_MAX)) { return { ok: false, why: 'agree_note' }; }
  var w = await ask(db.from(AGREE_ANSWERS).insert({ agreement_id: a.id, person_id: me, answer: 'withdrawn', note: why }));
  var already = !!w.error && (said(w.error, 'agreement_withdrawn') || twice(w.error));
  if (w.error && !already) { return { ok: false, why: said(w.error, 'agreement_reason') ? 'agree_reason' : said(w.error, 'agreement_done') ? 'agree_done' : said(w.error, 'agreement_not_yours') ? 'not_yours' : 'write' }; }
  if (already) { // somebody else was first: their note is there, and it stays the only one
    var all = await answersOf(db, [a.id], 'agreement_id, person_id, answer, note, at'); var first = all && (all[low(a.id)] || []).filter(function (x) { return x.answer === 'withdrawn'; })[0];
    if (first && low(first.person_id) !== low(me)) { return { ok: true, already: true, line: null }; }
    if (first) { why = String(first.note || ''); }
  }
  var note = await ask(db.from(CHAT_LINES).insert(smallLine(a, me, 'withdrawn', changed, why)).select(CHAT_LINE_COLS_MORE));
  if (note.error && !twice(note.error)) { note = await ask(db.from(CHAT_LINES).insert(smallLine(a, me, 'withdrawn', changed, why)).select(CHAT_LINE_COLS_MORE)); } // the note must be there: once more
  return { ok: true, already: already, line: (!note.error && (note.data || [])[0]) || null };
}

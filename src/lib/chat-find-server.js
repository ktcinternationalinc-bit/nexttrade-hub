// v55.83-AKF — search in Messages, server side. Max 25 Dec 2026: "a search engine that we can search for certain keywords or search for
// certain people that we sent it to ... find certain topics, agreements, whatever the case is".
// The search itself is ONE function in the database (hub_find_messages, sql/v55-83-AKF-message-search-subject-agreements.sql). It gets
// the verified signed-in person and answers only what that person may already read: conversations they are in, team messages sent to
// them, to everybody since they joined, or by them, and agreements they are named in. Nothing here is written, nothing counts as read.
// Every function answers { ok, why, ... } and never throws. Server only. SWC-safe: var + string concatenation only.
import { CHAT_TABLE, CHAT_LINES, CHAT_LINE_COLS_MORE, isChatId } from './chats';
import { offWhy, myChat, notThere, undoneOf, linesToShow } from './chats-server';
import { goneNow } from './chat-removed-server'; // v55.83-AMF: what a super admin deleted is never found
import { chatGone, lineGone } from './chat-removed';
import { agreementsById } from './agreements-server';
import { withFiles } from './chat-files-server'; // v55.83-AKK
import { FIND_PAGE, FIND_DEEP, FIND_MIN, findWords, findMarks, findSnippet } from './chat-find';

export var FIND_AROUND = 40; // lines shown before and after the one that was found
var NEAR_LOOKED = 50;        // the closest ones the database names; the ones that really are close are kept

function lineNo(v) { var n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; }
async function ask(q) { try { var r = await q; return r || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }
function moment(v) { var t = typeof v === 'string' && v ? Date.parse(v) : NaN; return isFinite(t) ? new Date(t).toISOString() : null; }
function same(a, b) { return String(a || '').toLowerCase() === String(b || '').toLowerCase(); }

// st = where the results stand (standing): closed: true = its conversation is closed, off: true = a team message that was archived
function hitOf(r, words, near, st) {
  var shut = !!st && r.kind !== 'team' && st.closed[String(r.chat_id).toLowerCase()] === true;
  if (r.kind === 'chat') { var c = { kind: 'chat', chat: String(r.chat_id), at: r.at, people: r.people || [], subject: r.subject || '' }; if (shut) { c.closed = true; } return c; }
  var out = { kind: r.kind, id: String(r.id), at: r.at, from: r.from_id || null, subject: r.subject || '', text: findSnippet(r.body, words, near) };
  if (r.kind === 'team') { out.to = r.to_id || null; if (st && st.off[String(r.id).toLowerCase()] === true) { out.off = true; } } else { out.chat = String(r.chat_id); out.people = r.people || []; if (shut) { out.closed = true; } }
  return out;
}
// v55.83-AMB (Max 28 Dec 2026: "should be greyed out if closed"): where the results stand now. Only what the search already found for this
// person is looked at, and only whether it is closed: { closed: { conversation: true }, off: { team message: true } }, or null when it
// could not be read (then the search says that it did not work, so nothing closed is ever shown as open).
async function standing(db, rows) {
  var ids = function (list) { var had = {}; return list.map(function (v) { return String(v || '').toLowerCase(); }).filter(function (v) { if (!v || had[v]) { return false; } had[v] = true; return true; }); };
  var chats = ids(rows.filter(function (h) { return h.kind !== 'team'; }).map(function (h) { return h.chat_id; }));
  var teams = ids(rows.filter(function (h) { return h.kind === 'team'; }).map(function (h) { return h.id; }));
  var got = await Promise.all([
    chats.length ? ask(db.from(CHAT_TABLE).select('id, closed_at').in('id', chats).limit(200)) : { data: [] },
    teams.length ? ask(db.from('announcements').select('id, active').in('id', teams).limit(200)) : { data: [] },
  ]);
  if (got[0].error || got[1].error) { return null; }
  var out = { closed: {}, off: {} };
  (got[0].data || []).forEach(function (c) { if (c && c.closed_at) { out.closed[String(c.id).toLowerCase()] = true; } });
  (got[1].data || []).forEach(function (a) { if (a && a.active === false) { out.off[String(a.id).toLowerCase()] = true; } });
  return out;
}

// q = { text, person, from, to, skip }. Answers { ok, words, near, chats, agreements, messages, total, more }: total = how many messages
// there are altogether; near = nothing has exactly these words, these come closest. Without words, a person or a date: idle.
export async function findMessages(db, me, q) {
  var off = await offWhy(db); if (off) { return { ok: false, why: off }; }
  var x = q || {};
  var words = findWords(typeof x.text === 'string' ? x.text : '');
  if (words.join('').length < FIND_MIN) { words = []; }
  var person = isChatId(x.person) ? String(x.person).toLowerCase() : null;
  var from = moment(x.from); var to = moment(x.to);
  var none = { ok: true, words: words, near: false, chats: [], agreements: [], messages: [], total: 0, more: false };
  if (!me || (!words.length && !person && !from && !to)) { return Object.assign(none, { idle: true }); }
  var skip = Math.min(lineNo(x.skip), FIND_DEEP);
  var gone = await goneNow(db); if (!gone) { return { ok: false, why: 'read' }; }
  var there = function (h) { return !!h && !(h.chat_id && chatGone(gone, h.chat_id)) && !(h.kind === 'line' && lineGone(gone, h.id)); };
  var run = function (near, at, take) { return ask(db.rpc('hub_find_messages', { p_me: me, p_words: words, p_near: near, p_person: person, p_from: from, p_to: to, p_skip: at === undefined ? skip : at, p_take: take || (near ? NEAR_LOOKED : FIND_PAGE) })); };
  var r = await (gone.any ? runKept(run, there, skip) : run(false));
  if (r.error || !Array.isArray(r.data)) { return { ok: false, why: 'read' }; }
  var rows = r.data; var near = false;
  if (!rows.length && !skip && words.some(function (w) { return w.length >= 4 && !/[0-9]/.test(w); })) {
    var n = await run(true);
    var u = n.error ? n : await ask(db.from('users').select('id, name, name_ar').limit(1000));
    if (!n.error && Array.isArray(n.data) && !u.error) { near = true; rows = n.data.filter(function (h) { return there(h) && closeEnough(h, words, u.data || [], me); }); }
  }
  var of = function (kind) { return rows.filter(function (h) { return h && h.kind === kind; }); };
  var found = rows.filter(function (h) { return h && (h.kind === 'line' || h.kind === 'team'); });
  var total = near ? Math.min(found.length, FIND_PAGE) : found.length ? Number(found[0].total) || found.length : 0;
  var shown = found.slice(0, FIND_PAGE);
  var two = await Promise.all([agreementsById(db, me, of('agreement').map(function (h) { return String(h.id); })), standing(db, shown.concat(of('chat')))]); // with where each one stands
  var agreed = two[0]; var st = two[1];
  if (!agreed || !st) { return { ok: false, why: 'read' }; }
  var hit = function (h) { return hitOf(h, words, near, st); };
  return { ok: true, words: words, near: near && rows.length > 0, chats: of('chat').map(hit), agreements: agreed,
    messages: shown.map(hit), total: total, more: !near && skip + found.length < total && skip + FIND_PAGE <= FIND_DEEP };
}
// v55.83-AMF: the same page of results without what was deleted. The database counts it, so the page is put together from the first result on, 50 at
// a time; total = without the deleted ones that were seen on the way. there(result) = it is not deleted.
var AT_ONCE = 50;
async function runKept(run, there, skip) {
  var kept = []; var others = []; var total = 0; var cut = 0;
  for (var at = 0; at <= FIND_DEEP * 2; at += AT_ONCE) {
    var r = await run(false, at, AT_ONCE); if (r.error || !Array.isArray(r.data)) { return { error: r.error || { message: 'read' } }; }
    var found = r.data.filter(function (h) { return h && (h.kind === 'line' || h.kind === 'team'); });
    if (!at) { others = r.data.filter(function (h) { return found.indexOf(h) === -1 && there(h); }); }
    if (found.length) { total = Number(found[0].total) || found.length; }
    var fine = found.filter(there); cut += found.length - fine.length; kept = kept.concat(fine);
    if (found.length < AT_ONCE || kept.length > skip + FIND_PAGE) { break; }
  }
  return { data: kept.slice(skip, skip + FIND_PAGE).map(function (h) { return Object.assign({}, h, { total: total - cut }); }).concat(skip ? [] : others) };
}
// the database is generous with "nearly": every word has to be really close to one in the text, the subject or a name
function closeEnough(h, words, users, me) {
  var who = (h.people || []).concat([h.from_id, h.to_id]);
  var names = users.filter(function (u) { return u && !same(u.id, me) && who.some(function (p) { return same(p, u.id); }); }).map(function (u) { return String(u.name || '') + ' ' + String(u.name_ar || ''); });
  var all = [h.subject || '', h.body || ''].concat(names).join(' \n ');
  return words.every(function (w) { return findMarks(all, [w], true).length > 0; });
}

// The conversation around one message that was found (x.line), or the lines before (x.before) or after (x.after) what shows. Only a
// conversation this person is in. It is only looked at: nothing counts as read, nobody sees "opened".
// Answers { ok, why, chat, lines, older, newer }.
export async function linesAround(db, me, chatId, x) {
  var off = await offWhy(db); if (off) { return { ok: false, why: off }; }
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: 'read' }; }
  if (!found.chat) { return { ok: false, why: notThere(found) }; }
  var id = found.chat.id; var at = lineNo(x && x.line); var before = lineNo(x && x.before); var after = lineNo(x && x.after);
  if (!at && !before && !after) { return { ok: false, why: 'bad' }; }
  var read = function () { return db.from(CHAT_LINES).select(CHAT_LINE_COLS_MORE + ', send_key').eq('chat_id', id); };
  var none = Promise.resolve({ data: [] });
  var got = await Promise.all([
    at ? ask(read().lte('id', at).order('id', { ascending: false }).limit(FIND_AROUND + 1)) : before ? ask(read().lt('id', before).order('id', { ascending: false }).limit(FIND_AROUND + 1)) : none,
    at ? ask(read().gt('id', at).order('id', { ascending: true }).limit(FIND_AROUND + 1)) : after ? ask(read().gt('id', after).order('id', { ascending: true }).limit(FIND_AROUND + 1)) : none,
  ]);
  if (got[0].error || got[1].error) { return { ok: false, why: 'read' }; }
  var old = got[0].data || []; var next = got[1].data || [];
  if (at && (!old[0] || lineNo(old[0].id) !== at)) { return { ok: false, why: 'not_yours' }; }
  var gone = await undoneOf(db, old.concat(next), found.removed); if (!gone) { return { ok: false, why: 'read' }; }
  if (at && !linesToShow([old[0]], gone).length) { return { ok: false, why: 'not_yours' }; }
  return { ok: true, chat: found.chat, lines: await withFiles(db, id, linesToShow(old.slice(0, FIND_AROUND).reverse().concat(next.slice(0, FIND_AROUND)), gone)), older: old.length > FIND_AROUND, newer: next.length > FIND_AROUND };
}

// One team message that was found, to read it in full. The same rule as the search: sent to me, by me, or to everybody since I joined.
export async function teamMessage(db, me, id) {
  if (!me || !isChatId(id)) { return { ok: false, why: 'not_yours' }; }
  var got = await Promise.all([
    ask(db.from('announcements').select('id, title, body, posted_by, target_user, active, created_at').eq('id', String(id).toLowerCase()).limit(1)),
    ask(db.from('users').select('id, created_at').eq('id', me).limit(1)),
  ]);
  if (got[0].error || got[1].error) { return { ok: false, why: 'read' }; }
  var a = (got[0].data || [])[0]; var mine = (got[1].data || [])[0];
  var toAll = a && !a.target_user && mine && mine.created_at && Date.parse(a.created_at) >= Date.parse(mine.created_at);
  if (!a || !(same(a.target_user, me) || same(a.posted_by, me) || toAll)) { return { ok: false, why: 'not_yours' }; }
  return { ok: true, message: { id: String(a.id), title: String(a.title || ''), text: String(a.body || ''), from: a.posted_by || null, to: a.target_user || null, at: a.created_at || null, off: a.active === false } };
}

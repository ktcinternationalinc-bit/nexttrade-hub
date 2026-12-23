// Conversations, server side — v55.83-AIH. The ONE place that reads and writes the three conversation tables (hub_chats,
// hub_chat_members, hub_chat_lines; sql/v55-83-AIH-conversations.sql). Max 21 Dec 2026: "If I send them a message, they can respond
// to it, and it returns to them ... message back and forth until the conversation closes."
// Rules kept here: a person reads and writes only the conversations they are in (the Hub checks it on every call, from its own
// record, never from what the screen says); a written line is never changed or deleted; closing only marks a conversation closed.
// Every function answers { ok, why, ... } and never throws. Where the tables are not there yet, it answers ready: false and nothing
// else in the Hub changes.
// Server only. SWC-safe: var + string concatenation only.
import { createHash } from 'crypto';
import { CHAT_TABLE, CHAT_MEMBERS, CHAT_LINES, CHAT_COLS, CHAT_MEMBER_COLS, CHAT_LINE_COLS, CHAT_MAX_OTHERS, CHAT_PAGE, CHAT_TAIL,
  CHAT_OPEN_SHOWN, CHAT_CLOSED_SHOWN, isChatId, cleanLine, cleanOthers, peopleSorted, isMember, whoToRing, chatPush, isGroup, chatRows,
  replyRefused } from './chats';
import { ringPeople } from './phone-alerts-server';
import { cleanKey, CHAT_COUNTED, CHAT_COUNT_MAX } from './chats';
import { isActiveUser } from './active-users';

var ASKED_TOGETHER = 30;       // conversations in one question (a longer one makes too long an address)
export var CHAT_RING_WAIT_MS = 4000; // the phones are rung while the writer waits, at most this long: a slow phone service never holds a line back

function lineNo(v) { var n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; }
// one question to the database: always an answer, never a throw
async function ask(q) {
  try { var r = await q; return r || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; }
}
// the tables are not there yet (the SQL of this build was not run)
export function tablesMissing(error) {
  if (!error) { return false; }
  var c = String(error.code || ''); var m = String(error.message || '');
  return c === '42P01' || c === 'PGRST205' || /does not exist|could not find the table|schema cache/i.test(m);
}
function twice(error) { return !!error && String(error.code || '') === '23505'; }

// The fingerprint of a group of people: the same people always give the same one (the database allows one open conversation per
// fingerprint). people = their ids, sorted (peopleSorted).
export function peopleKey(people) {
  return createHash('sha256').update((people || []).map(function (p) { return String(p).toLowerCase(); }).join(',')).digest('hex');
}

// Are conversations switched on (were the tables added)? Answers { ok, ready }.
export async function chatsReady(db) {
  var r = await ask(db.from(CHAT_TABLE).select('id').limit(1));
  if (r.error) { return { ok: !tablesMissing(r.error) ? false : true, ready: false }; }
  return { ok: true, ready: true };
}

// The member lines of one conversation. A line that is missing (it could not be saved when the conversation started) is added now,
// so every person in it can be rung and can mark what they read.
async function membersOf(db, chat) {
  var m = await ask(db.from(CHAT_MEMBERS).select(CHAT_MEMBER_COLS).eq('chat_id', chat.id).limit(100));
  if (m.error) { return null; }
  var rows = m.data || [];
  var have = {};
  rows.forEach(function (x) { if (x && x.person_id) { have[String(x.person_id).toLowerCase()] = true; } });
  var lack = (chat.people || []).filter(function (p) { return !have[String(p).toLowerCase()]; });
  if (lack.length) {
    var add = await ask(db.from(CHAT_MEMBERS).upsert(lack.map(function (p) { return { chat_id: chat.id, person_id: p }; }), { onConflict: 'chat_id,person_id', ignoreDuplicates: true }));
    if (!add.error) {
      var again = await ask(db.from(CHAT_MEMBERS).select(CHAT_MEMBER_COLS).eq('chat_id', chat.id).limit(100));
      if (!again.error) { rows = again.data || []; }
    }
  }
  return rows;
}
// One conversation, only when this person is in it. Answers the conversation or null (not there, or not theirs: the same answer).
async function myChat(db, me, chatId) {
  if (!me || !isChatId(chatId)) { return { chat: null, error: null }; }
  var c = await ask(db.from(CHAT_TABLE).select(CHAT_COLS).eq('id', String(chatId).toLowerCase()).limit(1));
  if (c.error) { return { chat: null, error: c.error }; }
  var chat = (c.data || [])[0] || null;
  return { chat: chat && isMember(chat, me) ? chat : null, error: null };
}

// My conversations: the open ones and the newest closed ones, each with its newest line and how many lines I have not read.
// Answers { ok, ready, list }.
export async function myChats(db, me) {
  if (!me) { return { ok: false, ready: true, list: [] }; }
  var both = await Promise.all([
    ask(db.from(CHAT_TABLE).select(CHAT_COLS).contains('people', [me]).is('closed_at', null).order('last_line_at', { ascending: false }).limit(CHAT_OPEN_SHOWN)),
    ask(db.from(CHAT_TABLE).select(CHAT_COLS).contains('people', [me]).not('closed_at', 'is', null).order('closed_at', { ascending: false }).limit(CHAT_CLOSED_SHOWN)),
  ]);
  if (both[0].error || both[1].error) {
    var err = both[0].error || both[1].error;
    return tablesMissing(err) ? { ok: true, ready: false, list: [] } : { ok: false, ready: true, list: [] };
  }
  var chats = (both[0].data || []).concat(both[1].data || []).filter(function (c) { return c && isMember(c, me); });
  if (!chats.length) { return { ok: true, ready: true, list: [] }; }
  var ids = chats.map(function (c) { return c.id; });
  // Three small reads: how far I have read, the newest line each conversation names, and every line newer than that one. The third is
  // empty unless noting a line failed when it was written; the lines themselves decide, and what is behind is noted right on the way.
  var named = chats.map(function (c) { return lineNo(c.last_line_id); }).filter(function (n) { return n > 0; });
  var asks = [
    ask(db.from(CHAT_MEMBERS).select('chat_id, person_id, read_line_id, read_at').eq('person_id', me).in('chat_id', ids).limit(200)),
    named.length ? ask(db.from(CHAT_LINES).select(CHAT_LINE_COLS).in('id', named).limit(200)) : { data: [] },
  ];
  for (var g = 0; g < chats.length; g += ASKED_TOGETHER) {
    asks.push(ask(db.from(CHAT_LINES).select(CHAT_LINE_COLS).eq('kind', 'text').or(chats.slice(g, g + ASKED_TOGETHER).map(function (c) {
      return 'and(chat_id.eq.' + c.id + ',id.gt.' + lineNo(c.last_line_id) + ')';
    }).join(',')).order('id', { ascending: false }).limit(200)));
  }
  var got = await Promise.all(asks);
  if (got[0].error || got[1].error) { return { ok: false, ready: true, list: [] }; }
  var newer = []; got.slice(2).forEach(function (r) { newer = newer.concat(r.data || []); }); // could not be read: as the conversations say
  if (newer.length) { chats = await Promise.all(chats.map(function (c) { return healNewest(db, c, newer.filter(function (l) { return l && String(l.chat_id) === String(c.id); })); })); }
  var lastLines = (got[1].data || []).concat(newer);
  var mine = got[0].data || [];
  var readOf = {};
  mine.forEach(function (m) { readOf[String(m.chat_id)] = lineNo(m.read_line_id); });
  // the conversations with a line newer than what I read: count the lines of others there
  var behind = chats.filter(function (c) { return lineNo(c.last_line_id) > (readOf[String(c.id)] || 0); });
  // Each conversation is counted by itself (one long unread conversation never hides another's new lines), from my own read
  // line on, and only so far: at most CHAT_COUNT_MAX lines each, for the CHAT_COUNTED conversations written in last. A
  // conversation beyond that still says it has something new.
  var fresh = {};
  if (behind.length) {
    var counted = behind.slice(0, CHAT_COUNTED);
    var counts = await Promise.all(counted.map(function (c) {
      return ask(db.from(CHAT_LINES).select('id').eq('chat_id', c.id).eq('kind', 'text').neq('person_id', me).gt('id', readOf[String(c.id)] || 0).limit(CHAT_COUNT_MAX));
    }));
    if (counts.some(function (n) { return !!n.error; })) { return { ok: false, ready: true, list: [] }; }
    counted.forEach(function (c, i) { fresh[String(c.id)] = (counts[i].data || []).length; });
    behind.slice(CHAT_COUNTED).forEach(function (c) { fresh[String(c.id)] = 1; });
  }
  return { ok: true, ready: true, list: chatRows(chats, mine, lastLines, fresh, me) };
}

// Open one conversation: who is in it, how far each has read, its newest lines (or the ones before a line, for "earlier lines"),
// and the team message it answers when it answers one. Nothing is written. Answers { ok, why, chat, members, lines, more, about }.
export async function openChat(db, me, chatId, before) {
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: tablesMissing(found.error) ? 'not_ready' : 'read' }; }
  var chat = found.chat;
  if (!chat) { return { ok: false, why: 'not_yours' }; }
  var q = db.from(CHAT_LINES).select(CHAT_LINE_COLS).eq('chat_id', chat.id);
  if (lineNo(before)) { q = q.lt('id', lineNo(before)); }
  var got = await Promise.all([membersOf(db, chat), ask(q.order('id', { ascending: false }).limit(CHAT_PAGE))]);
  if (!got[0] || got[1].error) { return { ok: false, why: 'read' }; }
  var lines = (got[1].data || []).slice().reverse();
  chat = await healNewest(db, chat, lines);
  var about = null;
  if (chat.about_message) {
    var mid = String(chat.about_message);
    var a = await ask(db.from('announcements').select('id, title, body, posted_by, created_at').eq('id', /^[0-9]+$/.test(mid) ? Number(mid) : mid).limit(1));
    var msg = !a.error && (a.data || [])[0];
    if (msg) { about = { title: String(msg.title || '').substring(0, 300), body: String(msg.body || '').substring(0, 4000), posted_by: msg.posted_by || null, created_at: msg.created_at || null }; }
  }
  return { ok: true, chat: chat, members: got[0], lines: lines, more: (got[1].data || []).length === CHAT_PAGE, about: about };
}

// The look while a conversation is open on the screen: the lines newer than the ones the screen has (after = its newest line; with
// no "after", the newest CHAT_TAIL lines), how far everybody read, and whether it is open.
// read = "I have read up to this line"; here = "it is on my screen now" (so my phone is not rung for it). Those two are the only
// things written. Answers { ok, why, chat, members, lines, more } (more = there are more new lines than one look brings: read it afresh).
export async function lookChat(db, me, chatId, read, here, nowMs, after) {
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: tablesMissing(found.error) ? 'not_ready' : 'read' }; }
  var chat = found.chat;
  if (!chat) { return { ok: false, why: 'not_yours' }; }
  var from = lineNo(after);
  var tail = from > 0
    ? ask(db.from(CHAT_LINES).select(CHAT_LINE_COLS).eq('chat_id', chat.id).gt('id', from).order('id', { ascending: true }).limit(CHAT_PAGE))
    : ask(db.from(CHAT_LINES).select(CHAT_LINE_COLS).eq('chat_id', chat.id).order('id', { ascending: false }).limit(CHAT_TAIL));
  var got = await Promise.all([membersOf(db, chat), tail]);
  if (!got[0] || got[1].error) { return { ok: false, why: 'read' }; }
  var members = got[0];
  var lines = from > 0 ? (got[1].data || []).slice() : (got[1].data || []).slice().reverse();
  var more = from > 0 && lines.length === CHAT_PAGE;
  chat = await healNewest(db, chat, lines);
  var newest = lineNo(chat.last_line_id);
  lines.forEach(function (l) { if (lineNo(l.id) > newest) { newest = lineNo(l.id); } });
  var mine = members.filter(function (m) { return m && m.person_id === me; })[0] || null;
  var upTo = Math.min(lineNo(read), newest); // never further than what was written
  var nowIso = new Date(Number(nowMs) || Date.now()).toISOString();
  if (mine && upTo > lineNo(mine.read_line_id)) {
    var patch = { read_line_id: upTo, read_at: nowIso };
    if (here === true) { patch.seen_at = nowIso; }
    var w = await ask(db.from(CHAT_MEMBERS).update(patch).eq('chat_id', chat.id).eq('person_id', me).lt('read_line_id', upTo));
    if (!w.error) { members = members.map(function (m) { return m === mine ? Object.assign({}, m, patch) : m; }); }
  } else if (mine && here === true) {
    var s = await ask(db.from(CHAT_MEMBERS).update({ seen_at: nowIso }).eq('chat_id', chat.id).eq('person_id', me));
    if (!s.error) { members = members.map(function (m) { return m === mine ? Object.assign({}, m, { seen_at: nowIso }) : m; }); }
  }
  return { ok: true, chat: chat, members: members, lines: lines, more: more };
}

// The names of these people and who of them is active in the Hub. known = false: it could not be read.
async function teamOf(db, ids) {
  var out = { known: false, name: {}, active: {} };
  var u = await ask(db.from('users').select('id, name, active').in('id', ids).limit(100));
  if (u.error || !Array.isArray(u.data)) { return out; }
  out.known = true;
  u.data.forEach(function (x) { if (x && x.id) { var k = String(x.id).toLowerCase(); out.name[k] = String(x.name || ''); if (isActiveUser(x)) { out.active[k] = true; } } });
  return out;
}

// Ring the people a new line is for, and note on their member line that they were rung (so the next line does not ring them again
// until they have read). A person who is no longer active in the Hub is never rung. Never rejects; gives up after CHAT_RING_WAIT_MS (the line itself is already saved).
async function ringForLine(db, me, chat, members, line, env, nowMs, f) {
  var out = { people: 0, devices: 0, delivered: 0, ready: false };
  try {
    var to = whoToRing((members || []).filter(function (m) { return m && lineNo(m.read_line_id) < lineNo(line.id); }), me, nowMs); // never for a line they have read already (the same send again, later)
    if (!to.length) { return out; }
    var team = (f && f.team) || await teamOf(db, [me].concat(to));
    if (team.known) { to = to.filter(function (p) { return team.active[p] === true; }); }
    out.people = to.length;
    if (!to.length) { return out; }
    var name = team.name[String(me).toLowerCase()] || '';
    var r = await ringPeople(db, to, chatPush(chat.id, name, { reply: !!(f && f.reply), group: isGroup(chat), line: line.id }), env, { actorId: me });
    out.ready = !!r.ready; out.devices = r.devices || 0; out.delivered = r.delivered || 0;
    if (!r.ready || r.noted !== true) { return out; } // nothing was written down: the next line tries again
    var took = {}; var tried = {};
    (r.per || []).forEach(function (d) {
      if (!d || !d.user_id) { return; }
      tried[String(d.user_id).toLowerCase()] = true;
      if (d.ok === true) { took[String(d.user_id).toLowerCase()] = true; }
    });
    var nowIso = new Date(Number(nowMs) || Date.now()).toISOString();
    var yes = to.filter(function (p) { return took[p]; });                 // a phone took it
    var no = to.filter(function (p) { return !took[p] && tried[p]; });     // a phone was tried and did not take it: tried again later (whoToRing)
    var none = to.filter(function (p) { return !tried[p]; });              // no phone: the alert is written down in the Hub, nothing to try again
    var marks = [];
    if (none.length) { marks.push(ask(db.from(CHAT_MEMBERS).update({ rang_line_id: line.id, rang_ok: false, rang_at: null }).eq('chat_id', chat.id).in('person_id', none).lt('rang_line_id', line.id))); }
    // never moved back: a ring for an older line that finishes late does not write over the mark of a newer one
    if (yes.length) { marks.push(ask(db.from(CHAT_MEMBERS).update({ rang_line_id: line.id, rang_ok: true, rang_at: nowIso }).eq('chat_id', chat.id).in('person_id', yes).lt('rang_line_id', line.id))); }
    if (no.length) { marks.push(ask(db.from(CHAT_MEMBERS).update({ rang_line_id: line.id, rang_ok: false, rang_at: nowIso }).eq('chat_id', chat.id).in('person_id', no).lt('rang_line_id', line.id))); }
    await Promise.all(marks);
    return out;
  } catch (e) { return out; }
}
function ringCapped(db, me, chat, members, line, env, nowMs, f, waitMs) {
  var t = null;
  var cap = new Promise(function (resolve) { t = setTimeout(function () { resolve({ people: 0, devices: 0, delivered: 0, ready: false, slow: true }); }, Number(waitMs) > 0 ? Number(waitMs) : CHAT_RING_WAIT_MS); });
  return Promise.race([ringForLine(db, me, chat, members, line, env, nowMs, f), cap]).then(function (v) { clearTimeout(t); return v; }, function () { clearTimeout(t); return { people: 0, devices: 0, delivered: 0, ready: false }; });
}

// The conversation's newest line (never moved back): the lists show a conversation by it. Tried twice. Answers false when it could not
// be noted; then the conversation could be missing from the lists, so whoever reads it next (openChat, lookChat, myChats) notes it.
async function noteNewest(db, chatId, line, nowIso) {
  for (var i = 0; i < 2; i++) {
    var r = await ask(db.from(CHAT_TABLE).update({ last_line_id: line.id, last_line_at: line.at || nowIso }).eq('id', chatId).lt('last_line_id', line.id));
    if (!r.error) { return true; }
  }
  return false;
}
// lines = what was just read of this conversation: a newest line that was never noted is noted now. The answer goes by the lines, also
// when noting fails once more (then the next reading tries again).
async function healNewest(db, chat, lines) {
  var top = null;
  (lines || []).forEach(function (l) { if (l && l.kind === 'text' && lineNo(l.id) > lineNo(top && top.id)) { top = l; } });
  if (!top || lineNo(top.id) <= lineNo(chat.last_line_id)) { return chat; }
  await noteNewest(db, chat.id, top, new Date().toISOString());
  return Object.assign({}, chat, { last_line_id: lineNo(top.id), last_line_at: top.at || chat.last_line_at });
}
// After writing: how far the writer has read. Their own line counts only when nothing of somebody else sits unseen before it (seen =
// the newest line that was on their screen): a line they never saw stays unread, and its sender does not see "opened".
async function readAfterWriting(db, chat, mine, me, line, seen, nowIso) {
  var have = lineNo(mine && mine.read_line_id);
  var saw = Math.max(have, Math.min(lineNo(seen), line.id));
  var gap = await ask(db.from(CHAT_LINES).select('id').eq('chat_id', chat.id).eq('kind', 'text').neq('person_id', me).gt('id', saw).lt('id', line.id).limit(1));
  var upTo = !gap.error && !(gap.data || []).length ? line.id : saw;
  if (upTo <= have) { return; }
  await ask(db.from(CHAT_MEMBERS).update({ read_line_id: upTo, read_at: nowIso }).eq('chat_id', chat.id).eq('person_id', me).lt('read_line_id', upTo));
}

// Write one line in a conversation I am in. A closed conversation opens again (with a "reopened" line), unless the same people
// already have another open one: then nothing is written and the answer names that one. The others are rung.
// f = { reply: this line answers a team message (the alert says so), waitMs, key: the key of this send (see cleanKey), seen: the newest line on the writer's screen }.
// The same send arriving twice (the answer was lost and the person pressed Send again) is saved ONCE: the second time the Hub
// answers with the line it already has, and finishes what the first time left undone (why 'unlisted': the line is saved, but the
// conversation's newest line could not be noted). Answers { ok, why, line, reopened, rang, other, again }.
export async function sayInChat(db, me, chatId, text, env, nowMs, f) {
  var body = cleanLine(text);
  if (!body) { return { ok: false, why: 'empty' }; }
  var key = cleanKey(f && f.key);
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: tablesMissing(found.error) ? 'not_ready' : 'read' }; }
  var chat = found.chat;
  if (!chat) { return { ok: false, why: 'not_yours' }; }
  var two = await Promise.all([membersOf(db, chat), teamOf(db, chat.people || [])]);
  var members = two[0]; var team = two[1];
  if (!members) { return { ok: false, why: 'read' }; }
  // nobody else in it can sign in to the Hub any more: nobody would ever read the line, so it is not taken
  if (team.known && !(chat.people || []).some(function (p) { var v = String(p).toLowerCase(); return v !== String(me).toLowerCase() && team.active[v] === true; })) { return { ok: false, why: 'nobody_left' }; }
  var reopened = false;
  var wasClosed = !!chat.closed_at;
  var again = false;
  var line = null;
  if (key && wasClosed) {
    // this send may already be saved (and the conversation closed since): then nothing is reopened and nothing is written
    var had = await ask(db.from(CHAT_LINES).select(CHAT_LINE_COLS).eq('chat_id', chat.id).eq('person_id', me).eq('send_key', key).limit(1));
    if (!had.error && (had.data || [])[0]) { if (!(await noteNewest(db, chat.id, (had.data || [])[0], new Date(Number(nowMs) || Date.now()).toISOString()))) { return { ok: false, why: 'unlisted' }; } return { ok: true, line: (had.data || [])[0], reopened: false, again: true, rang: { people: 0, devices: 0, delivered: 0, ready: false }, chat: chat.id }; }
  }
  if (chat.closed_at) {
    var ro = await ask(db.from(CHAT_TABLE).update({ closed_at: null, closed_by: null }).eq('id', chat.id).not('closed_at', 'is', null).select('id'));
    if (ro.error) {
      if (!twice(ro.error)) { return { ok: false, why: 'write' }; }
      // the same people have another open conversation: the line belongs there
      var k = await ask(db.from(CHAT_TABLE).select('people_key, about_message').eq('id', chat.id).limit(1));
      var mineKey = !k.error && (k.data || [])[0];
      var other = null;
      if (mineKey) {
        var oq = db.from(CHAT_TABLE).select('id').eq('people_key', mineKey.people_key).is('closed_at', null);
        oq = mineKey.about_message ? oq.eq('about_message', mineKey.about_message) : oq.is('about_message', null);
        var o = await ask(oq.limit(1));
        other = !o.error && (o.data || [])[0] ? (o.data || [])[0].id : null;
      }
      return { ok: false, why: 'other_open', other: other };
    }
    if ((ro.data || []).length) {
      reopened = true;
      await ask(db.from(CHAT_LINES).insert({ chat_id: chat.id, person_id: me, kind: 'reopened', body: '' }));
    }
    chat = Object.assign({}, chat, { closed_at: null, closed_by: null });
  }
  var row = { chat_id: chat.id, person_id: me, kind: 'text', body: body };
  if (key) { row.send_key = key; }
  var w = await ask(db.from(CHAT_LINES).insert(row).select(CHAT_LINE_COLS));
  line = !w.error && (w.data || [])[0];
  if (!line && key && twice(w.error)) {
    // this very send is already saved: answer with that line. What follows (newest line, read, ring) is safe to do again.
    var was = await ask(db.from(CHAT_LINES).select(CHAT_LINE_COLS).eq('chat_id', chat.id).eq('person_id', me).eq('send_key', key).limit(1));
    line = !was.error && (was.data || [])[0];
    again = !!line;
  }
  if (!line || !lineNo(line.id)) { return { ok: false, why: 'write', reopened: reopened }; }
  var nowIso = new Date(Number(nowMs) || Date.now()).toISOString();
  var mine = members.filter(function (m) { return m && String(m.person_id || '').toLowerCase() === String(me).toLowerCase(); })[0] || null;
  var done = await Promise.all([
    // somebody closed the conversation in the moment this line was written: the line opens it again, as writing always does
    wasClosed ? Promise.resolve({ data: [] }) : ask(db.from(CHAT_TABLE).update({ closed_at: null, closed_by: null }).eq('id', chat.id).not('closed_at', 'is', null).select('id')),
    noteNewest(db, chat.id, line, nowIso),
    // Whether the conversation is on their screen is NOT taken from writing (a reply sent from
    // the message pop-up has no conversation on screen): only the screen itself says so, in its look.
    readAfterWriting(db, chat, mine, me, line, f && f.seen, nowIso),
  ]);
  if (done[0] && !done[0].error && (done[0].data || []).length) {
    reopened = true;
    await ask(db.from(CHAT_LINES).insert({ chat_id: chat.id, person_id: me, kind: 'reopened', body: '' }));
  }
  var rang = await ringCapped(db, me, chat, members, line, env, nowMs, Object.assign({}, f, { team: team }), f && f.waitMs);
  if (done[1] !== true) { return { ok: false, why: 'unlisted', reopened: reopened }; } // saved and rung, but the lists do not know it yet: the same send again notes it
  return { ok: true, line: line, reopened: reopened, rang: rang, chat: chat.id, again: again };
}

// Start a conversation with these people and write its first line. When the same people already have an open one, the line goes
// there instead (one open conversation per group). about = the id of the team message it answers, or nothing.
// Answers { ok, why, id, line, existed, rang }.
export async function startChat(db, me, others, text, about, env, nowMs, f) {
  var body = cleanLine(text);
  if (!me) { return { ok: false, why: 'bad' }; }
  if (!body) { return { ok: false, why: 'empty' }; }
  var ids = cleanOthers(others, me);
  if (!ids.length) { return { ok: false, why: 'nobody' }; }
  if (ids.length > CHAT_MAX_OTHERS) { return { ok: false, why: 'too_many' }; }
  var u = await ask(db.from('users').select('id, name, active').in('id', ids).limit(100));
  if (u.error) { return { ok: false, why: 'read' }; }
  var active = {};
  (u.data || []).forEach(function (x) { if (x && x.id && isActiveUser(x)) { active[String(x.id).toLowerCase()] = true; } });
  if (ids.some(function (id) { return !active[id]; })) { return { ok: false, why: 'inactive' }; }
  var people = peopleSorted(ids, me);
  var key = peopleKey(people);
  var aboutId = about === undefined || about === null || String(about) === '' ? null : String(about).substring(0, 80);
  var find = function () {
    var q = db.from(CHAT_TABLE).select(CHAT_COLS).eq('people_key', key).is('closed_at', null);
    q = aboutId ? q.eq('about_message', aboutId) : q.is('about_message', null);
    return ask(q.limit(1));
  };
  var have = await find();
  if (have.error) { return { ok: false, why: tablesMissing(have.error) ? 'not_ready' : 'read' }; }
  var chat = (have.data || [])[0] || null;
  var existed = !!chat;
  if (!chat) {
    var made = await ask(db.from(CHAT_TABLE).insert({ started_by: me, people: people, people_key: key, about_message: aboutId }).select(CHAT_COLS));
    if (made.error && twice(made.error)) {
      // somebody (or a second press) started the same conversation in the same moment: use that one
      var again = await find();
      chat = !again.error && (again.data || [])[0] ? (again.data || [])[0] : null;
      existed = !!chat;
      if (!chat) { return { ok: false, why: 'write' }; }
    } else if (made.error || !(made.data || [])[0]) {
      return { ok: false, why: 'write' };
    } else {
      chat = (made.data || [])[0];
      await ask(db.from(CHAT_MEMBERS).upsert(people.map(function (p) { return { chat_id: chat.id, person_id: p }; }), { onConflict: 'chat_id,person_id', ignoreDuplicates: true }));
    }
  }
  var said = await sayInChat(db, me, chat.id, body, env, nowMs, f);
  if (!said.ok) { return { ok: false, why: said.why, id: chat.id, existed: existed }; }
  return { ok: true, id: chat.id, line: said.line, existed: existed, rang: said.rang };
}

// Reply to a team message: a conversation between me and its sender, about that message, with my reply as a line. Only a person
// the message was sent to can reply, never its sender. Answers as startChat (why also: gone, own, not_yours, no_sender).
export async function replyToMessage(db, me, messageId, text, env, nowMs, key) {
  var mid = messageId === undefined || messageId === null ? '' : String(messageId).substring(0, 80);
  if (!me || !mid) { return { ok: false, why: 'bad' }; }
  if (!cleanLine(text)) { return { ok: false, why: 'empty' }; }
  var a = await ask(db.from('announcements').select('id, posted_by, target_user, active').eq('id', /^[0-9]+$/.test(mid) ? Number(mid) : mid).limit(1));
  if (a.error) { return { ok: false, why: 'read' }; }
  var no = replyRefused((a.data || [])[0], me);
  if (no) { return { ok: false, why: no }; }
  var msg = (a.data || [])[0];
  return startChat(db, me, [msg.posted_by], text, String(msg.id), env, nowMs, { reply: true, key: key });
}

// "It is no longer on my screen" (the person closed it, left the Hub, or walked away): the next line rings their phone again.
// read = "I have read up to this line", as in a look. A line of somebody else that came while the conversation was on my screen did
// not ring me; when I leave without having read it, my own phone rings for it now, so it is never missed silently.
// Of the conversation only my own member line is written. Answers { ok, why, rang }.
export async function leaveChat(db, me, chatId, read, env, nowMs) {
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: tablesMissing(found.error) ? 'not_ready' : 'read' }; }
  var chat = found.chat;
  if (!chat) { return { ok: false, why: 'not_yours' }; }
  var w = await ask(db.from(CHAT_MEMBERS).update({ seen_at: null }).eq('chat_id', chat.id).eq('person_id', me));
  if (w.error) { return { ok: false, why: 'write' }; }
  var nothing = { ok: true, rang: { people: 0, devices: 0, delivered: 0, ready: false } };
  var m = await ask(db.from(CHAT_MEMBERS).select(CHAT_MEMBER_COLS).eq('chat_id', chat.id).eq('person_id', me).limit(1));
  var mine = !m.error && (m.data || [])[0];
  if (!mine) { return nothing; }
  var have = lineNo(mine.read_line_id);
  var upTo = Math.min(lineNo(read), lineNo(chat.last_line_id)); // never further than what was written
  if (upTo > have) {
    var r = await ask(db.from(CHAT_MEMBERS).update({ read_line_id: upTo, read_at: new Date(Number(nowMs) || Date.now()).toISOString() }).eq('chat_id', chat.id).eq('person_id', me).lt('read_line_id', upTo));
    if (!r.error) { have = upTo; }
  }
  var l = await ask(db.from(CHAT_LINES).select(CHAT_LINE_COLS).eq('chat_id', chat.id).eq('kind', 'text').neq('person_id', me).gt('id', have).order('id', { ascending: false }).limit(1));
  var line = !l.error && (l.data || [])[0];
  if (!line || !line.person_id) { return nothing; }
  var rang = await ringCapped(db, line.person_id, chat, [Object.assign({}, mine, { seen_at: null, read_line_id: have })], line, env, nowMs, {});
  return { ok: true, rang: rang };
}

// Close a conversation I am in. It is only marked closed (with a "closed" line that says who and when): every line stays, and
// writing in it opens it again. Answers { ok, why, already }.
export async function closeChat(db, me, chatId, nowMs) {
  var found = await myChat(db, me, chatId);
  if (found.error) { return { ok: false, why: tablesMissing(found.error) ? 'not_ready' : 'read' }; }
  var chat = found.chat;
  if (!chat) { return { ok: false, why: 'not_yours' }; }
  if (chat.closed_at) { return { ok: true, already: true }; }
  var nowIso = new Date(Number(nowMs) || Date.now()).toISOString();
  var u = await ask(db.from(CHAT_TABLE).update({ closed_at: nowIso, closed_by: me }).eq('id', chat.id).is('closed_at', null).select('id'));
  if (u.error) { return { ok: false, why: 'write' }; }
  if (!(u.data || []).length) { return { ok: true, already: true }; }
  await ask(db.from(CHAT_LINES).insert({ chat_id: chat.id, person_id: me, kind: 'closed', body: '' }));
  return { ok: true, already: false };
}

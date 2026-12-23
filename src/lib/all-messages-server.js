// v55.83-AIJ — "Every message sent in the Hub", server side: reads only. There is no insert, no update and no delete in this file, so
// reading somebody's message here cannot mark it as read, and nobody is told. The one caller is /api/alerts-messages, which lets only
// the owner's own sign-in through (ownerCheck) before it calls anything here.
// Small reads: a page is 20 lines; each source is asked for the next few only, never for everything.
// What cannot be read is said ("read"): a list with a source missing is never shown as if it were complete.
// SWC-safe: var + string concatenation only.
import { alertFacts } from './phone-alerts-server';
import { ALERT_LOG, settleAlerts } from './phone-alerts';
import { ASK_TABLE, DRAFT_TABLE } from './preload-ask';
import { CHAT_TABLE, CHAT_MEMBERS, CHAT_LINES, CHAT_COLS, CHAT_LINE_COLS } from './chats';
import { tablesMissing } from './chats-server';
import { MSG_PAGE, messageKey, before, newestFirst, cleanQuery, wanted, chatItem, teamItem, teamPeople, askItem, ringsOfAsk, autoItem, ringGroups, openedBy, phoneCell, ms } from './all-messages';

var ONE = MSG_PAGE + 1;         // from each source, this many at a time
var RANG = 200;                 // "rang" history lines at a time (one per person of a ring)
var ROUNDS = 5;                 // with a filter on: at most this many steps back in one press; then "look further back"
var DETAIL_LINES = 100;         // lines of a conversation shown at once
var EVENT_COLS = 'id, subject, kind, actor_id, person_id, data, at';
var ANN_COLS = 'id, title, body, priority, target_user, posted_by, active, created_at';
var ASK_COLS = 'id, order_id, asked_by, asked_at, note, answer, answer_note, answered_by, answered_at, closed_at, closed_reason';

async function ask(q) { try { var r = await q; return r || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'error' } }; } }
function Unread() { this.unread = true; }
async function rows(q) { var r = await ask(q); if (r.error || !Array.isArray(r.data)) { throw new Unread(); } return r.data; }
// conversations may not be switched on yet: then there are none
async function chatRowsOf(q) { var r = await ask(q); if (r.error && tablesMissing(r.error)) { return []; } if (r.error || !Array.isArray(r.data)) { throw new Unread(); } return r.data; }
function inList(ids) { return ids.filter(function (v, i, a) { return v !== undefined && v !== null && a.indexOf(v) === i; }); }

async function team(db) { return rows(db.from('users').select('id, name, role, active, created_at').limit(500)); }
export function nameMap(users) { var m = {}; (users || []).forEach(function (u) { if (u && u.id) { m[u.id] = String(u.name || '').trim() || 'No name'; } }); return m; }

// The next lines of every source below the cursor. Answers { items, more, floor }: below `floor` a source may have more than was read,
// so only what is newer than that is certain to be complete.
async function step(db, cur, q, users) {
  var top = cur ? new Date(cur.ms + 1).toISOString() : null; // times are kept to the microsecond: one millisecond more, the cursor itself decides
  var under = function (qr, col) { return top ? qr.lte(col, top) : qr; };
  var on = function (k) { return !q.kind || q.kind === k; };
  var got = await Promise.all([
    on('chat') ? chatRowsOf(under(db.from(CHAT_TABLE).select(CHAT_COLS), 'last_line_at').order('last_line_at', { ascending: false }).limit(ONE)) : [],
    on('team') ? rows(under(db.from('announcements').select(ANN_COLS), 'created_at').order('created_at', { ascending: false }).limit(ONE)) : [],
    on('ask') ? rows(under(db.from(ASK_TABLE).select(ASK_COLS), 'asked_at').order('asked_at', { ascending: false }).limit(ONE)) : [],
    on('auto') ? rows(under(db.from(ALERT_LOG).select(EVENT_COLS).eq('kind', 'rang').not('subject', 'like', 'MSG:%').not('subject', 'like', 'CHAT:%').not('subject', 'like', 'ASK:%'), 'at').order('at', { ascending: false }).limit(RANG)) : [],
  ]);
  var floor = 0;
  var sink = function (list, size, col) { if (list.length >= size) { floor = Math.max(floor, ms(list[list.length - 1][col])); } };
  sink(got[0], ONE, 'last_line_at'); sink(got[1], ONE, 'created_at'); sink(got[2], ONE, 'asked_at'); sink(got[3], RANG, 'at');
  if (cur && floor && floor === cur.ms) { floor = floor - 1; } // more lines at one single moment than one step reads: take them as they are and go on
  var keep = function (col) { return function (r) { return ms(r[col]) > floor; }; };
  var chats = got[0].filter(function (c) { return Number(c.last_line_id) > 0; }).filter(keep('last_line_at'));
  var anns = got[1].filter(keep('created_at')); var asks = got[2].filter(keep('asked_at')); var groups = ringGroups(got[3].filter(keep('at')));
  // what the lines need to say how far each message got
  var cids = chats.map(function (c) { return c.id; });
  var subjects = inList(asks.map(function (a) { return 'ASK:' + Number(a.order_id); }).concat(groups.map(function (g) { return g[0].subject; })));
  var more = await Promise.all([
    cids.length ? rows(db.from(CHAT_MEMBERS).select('chat_id, person_id, read_line_id, read_at').in('chat_id', cids).limit(1000)) : [],
    cids.length ? rows(db.from(CHAT_LINES).select('id, chat_id, person_id, kind, at').in('chat_id', cids).order('id', { ascending: false }).limit(1000)) : [],
    anns.length ? rows(db.from('announcement_acks').select('announcement_id, user_id, acked_at').in('announcement_id', anns.map(function (a) { return a.id; })).limit(1000)) : [],
    asks.length ? rows(db.from(DRAFT_TABLE).select('order_id, invoice_number, release_number, status').in('order_id', inList(asks.map(function (a) { return Number(a.order_id); }))).limit(100)) : [],
    subjects.length ? rows(db.from(ALERT_LOG).select(EVENT_COLS).in('subject', subjects).in('kind', asks.length ? ['rang', 'opened'] : ['opened']).order('id', { ascending: false }).limit(1000)) : [],
  ]);
  var draftOf = {}; more[3].forEach(function (d) { draftOf[String(Number(d.order_id))] = d; });
  var owners = users.filter(function (u) { return u.role === 'super_admin' && u.active !== false; }).map(function (u) { return u.id; });
  var wires = groups.map(function (g) { return { subject: g[0].subject, what: String((g[0].data || {}).what || ''), at: g[0].at, done_at: null }; });
  var settled = settleAlerts(wires, await alertFacts(db, null, wires.filter(function (w) { return /^WIRE:/.test(w.subject); })));
  var items = chats.map(function (c) { return chatItem(c, more[0].filter(function (m) { return m.chat_id === c.id; }), more[1].filter(function (l) { return l.chat_id === c.id; }), more[1].length >= 1000); })
    .concat(anns.map(function (a) { return teamItem(a, more[2], users); }))
    .concat(asks.map(function (a) { return askItem(a, draftOf[String(Number(a.order_id))], more[4], owners); }))
    .concat(groups.map(function (g, i) { return autoItem(g, more[4], settled[i]); }));
  return { items: items.filter(function (it) { return before(it, cur); }).sort(newestFirst), more: floor > 0, floor: floor };
}

// One page: { ok, list, next, names } — next = where the following page starts, null = that was everything.
export async function listMessages(db, body) {
  try {
    var q = cleanQuery(body);
    var users = await team(db);
    var cur = q.before; var out = []; var next = null;
    for (var i = 0; i < ROUNDS; i++) {
      var s = await step(db, cur, q, users);
      var full = false;
      for (var j = 0; j < s.items.length; j++) {
        if (out.length === MSG_PAGE) { full = true; break; }
        cur = { ms: s.items[j].ms, key: s.items[j].key };
        if (wanted(s.items[j], q)) { out.push(s.items[j]); }
      }
      if (full) { next = cur; break; }
      if (!s.more) { next = null; break; }
      // everything newer than the floor was looked at; the next step starts at the floor itself
      cur = { ms: s.floor, key: '~' };
      next = cur;
      if (out.length === MSG_PAGE) { break; }
    }
    return { ok: true, list: out.map(function (it) { return { key: it.key, kind: it.kind, at: it.at, from: it.from, to: it.to, title: it.title, detail: it.detail, status: it.status, waiting: it.waiting }; }), next: next, names: nameMap(users) };
  } catch (e) { return { ok: false, why: 'read' }; }
}

function rangOf(events, id) { return events.filter(function (e) { return e.kind === 'rang' && e.person_id === id; }).sort(function (a, b) { return Number(a.id) - Number(b.id); }); }
function person(id, sent, rang, opened, answered, words) { var p = phoneCell(rang); return { id: id, sent: sent, phone: p.at, phone_why: p.at ? '' : p.why, opened: opened || null, answered: answered || null, words: words || '' }; }

async function oneChat(db, id, beforeLine, users) {
  var c = (await rows(db.from(CHAT_TABLE).select(CHAT_COLS).eq('id', id).limit(1)))[0];
  if (!c) { return null; }
  var lq = db.from(CHAT_LINES).select(CHAT_LINE_COLS).eq('chat_id', id);
  var b = Number(beforeLine); if (Number.isSafeInteger(b) && b > 0) { lq = lq.lt('id', b); }
  var got = await Promise.all([
    rows(lq.order('id', { ascending: false }).limit(DETAIL_LINES)),
    rows(db.from(CHAT_MEMBERS).select('chat_id, person_id, read_line_id, read_at').eq('chat_id', id).limit(100)),
    rows(db.from(ALERT_LOG).select(EVENT_COLS).eq('subject', 'CHAT:' + id).eq('kind', 'rang').order('id', { ascending: true }).limit(500)),
    rows(db.from(CHAT_LINES).select('id, person_id, at').eq('chat_id', id).eq('kind', 'text').neq('person_id', c.started_by).order('id', { ascending: true }).limit(300)),
    c.about_message ? rows(db.from('announcements').select('id, title, body, posted_by, created_at').eq('id', String(c.about_message)).limit(1)) : [],
  ]);
  var to = (c.people || []).filter(function (p) { return p !== c.started_by; });
  var about = got[4][0];
  return { kind: 'chat', from: c.started_by, to: to, at: c.started_at, closed_at: c.closed_at || null, closed_by: c.closed_by || null, last_line_id: Number(c.last_line_id) || 0,
    lines: got[0].slice().reverse().map(function (l) { return { id: Number(l.id), by: l.person_id, at: l.at, kind: l.kind, text: String(l.body || '') }; }), more: got[0].length === DETAIL_LINES,
    about: about ? { by: about.posted_by, at: about.created_at, title: String(about.title || ''), text: String(about.body || '') } : null,
    table: to.map(function (p) {
      var m = got[1].filter(function (x) { return x.person_id === p; })[0] || {};
      var first = got[3].filter(function (l) { return l.person_id === p; })[0];
      var read = Number(m.read_line_id) || 0;
      return person(p, c.started_at, rangOf(got[2], p), read > 0 ? m.read_at : null, first ? first.at : null, read > 0 && read < Number(c.last_line_id) ? 'has not read the last lines' : '');
    }) };
}
async function oneTeam(db, id, users) {
  var a = (await rows(db.from('announcements').select(ANN_COLS).eq('id', id).limit(1)))[0];
  if (!a) { return null; }
  var got = await Promise.all([
    rows(db.from('announcement_acks').select('announcement_id, user_id, acked_at').eq('announcement_id', id).limit(500)),
    rows(db.from(ALERT_LOG).select(EVENT_COLS).eq('subject', 'MSG:' + id).in('kind', ['rang', 'opened']).order('id', { ascending: true }).limit(500)),
    chatRowsOf(db.from(CHAT_TABLE).select('id, started_by, started_at').eq('about_message', String(id)).limit(100)),
  ]);
  var to = teamPeople(a, got[0], users);
  var opened = openedBy(got[1].filter(function (e) { return e.kind === 'rang'; }), got[1]);
  return { kind: 'team', from: a.posted_by, to: a.target_user ? to : 'everyone', at: a.created_at, title: String(a.title || ''), off: a.active === false, level: String(a.priority || ''),
    lines: [{ id: 1, by: a.posted_by, at: a.created_at, kind: 'text', text: String(a.body || '') }], more: false, about: null,
    table: to.map(function (p) {
      var k = got[0].filter(function (x) { return x.user_id === p; }).sort(function (x, y) { return ms(x.acked_at) - ms(y.acked_at); })[0];
      var r = got[2].filter(function (c) { return c.started_by === p; })[0];
      var line = person(p, a.created_at, rangOf(got[1], p), opened[p] || (k ? k.acked_at : null), k ? k.acked_at : null, k ? 'acknowledged' : '');
      if (r) { line.reply = 'chat:' + r.id; }
      return line;
    }) };
}
async function oneAsk(db, id, users) {
  var a = (await rows(db.from(ASK_TABLE).select(ASK_COLS).eq('id', id).limit(1)))[0];
  if (!a) { return null; }
  var got = await Promise.all([
    rows(db.from(DRAFT_TABLE).select('order_id, invoice_number, release_number, status').eq('order_id', Number(a.order_id)).limit(1)),
    rows(db.from(ALERT_LOG).select(EVENT_COLS).eq('subject', 'ASK:' + Number(a.order_id)).in('kind', ['rang', 'opened']).order('id', { ascending: true }).limit(500)),
  ]);
  var owners = users.filter(function (u) { return u.role === 'super_admin' && u.active !== false; }).map(function (u) { return u.id; });
  var it = askItem(a, got[0][0], got[1], owners);
  var rings = ringsOfAsk(a, got[1]); var opened = openedBy(rings, got[1]);
  var answered = a.answer === 'looks_good' || a.answer === 'changes';
  var to = it.to.slice(); if (answered && a.answered_by && to.indexOf(a.answered_by) === -1) { to.push(a.answered_by); }
  var lines = [{ id: 1, by: a.asked_by, at: a.asked_at, kind: 'text', text: String(a.note || '') || '(asked for a second look; no words typed)' }];
  if (answered) { lines.push({ id: 2, by: a.answered_by, at: a.answered_at, kind: 'text', text: (a.answer === 'looks_good' ? 'Looks good.' : 'Changes asked.') + (a.answer_note ? '\n' + String(a.answer_note) : '') }); }
  return { kind: 'ask', from: a.asked_by, to: it.to, at: a.asked_at, detail: it.detail, status: it.status, lines: lines, more: false, about: null,
    table: to.map(function (p) { return person(p, a.asked_at, rings.filter(function (e) { return e.person_id === p; }), opened[p] || (answered && a.answered_by === p ? a.answered_at : null), answered && a.answered_by === p ? a.answered_at : null, ''); }) };
}
async function oneAuto(db, id) {
  var first = (await rows(db.from(ALERT_LOG).select(EVENT_COLS).eq('id', id).eq('kind', 'rang').limit(1)))[0];
  if (!first || /^(MSG|CHAT|ASK):/.test(first.subject)) { return null; }
  var all = await rows(db.from(ALERT_LOG).select(EVENT_COLS).eq('subject', first.subject).in('kind', ['rang', 'opened']).gte('id', id).order('id', { ascending: true }).limit(500));
  var ring = String((first.data || {}).ring || '');
  var group = all.filter(function (e) { return e.kind === 'rang' && String((e.data || {}).ring || '') === ring; });
  if (!group.length) { group = [first]; }
  var what = String((first.data || {}).what || ''); var rid = first.subject.replace(/^[A-Z]{2,6}:/, '');
  var to = inList(group.map(function (e) { return e.person_id; })); var opened = openedBy(group, all);
  var did = {}; var settled = null;
  if (what === 'wire_sign_1' || what === 'wire_sign_2') {
    var w = (await rows(db.from('wire_packages').select('id, status, signoff1_by, signoff1_at, signoff2_by, signoff2_at, updated_at').eq('id', rid).limit(1)))[0];
    settled = settleAlerts([{ subject: first.subject, what: what, at: first.at, done_at: null }], { wires: w ? [w] : [], wires_asked: [rid] })[0];
    var by = w && (what === 'wire_sign_2' ? w.signoff2_by : w.signoff1_by); var at = w && (what === 'wire_sign_2' ? w.signoff2_at : w.signoff1_at);
    if (by && ms(at) >= ms(first.at) - 5000) { did[by] = { at: at, words: 'signed' }; if (to.indexOf(by) === -1) { to.push(by); } }
  } else if (/^TKT:/.test(first.subject)) {
    (await rows(db.from('ticket_comments').select('created_by, created_at, is_system').eq('ticket_id', rid).in('created_by', to).gte('created_at', first.at).order('created_at', { ascending: true }).limit(200)))
      .forEach(function (c) { if (!did[c.created_by]) { did[c.created_by] = { at: c.created_at, words: c.is_system === true ? 'worked on the ticket' : 'wrote on the ticket' }; } });
  }
  var it = autoItem(group, all, settled);
  return { kind: 'auto', from: first.actor_id || null, to: to, at: first.at, title: it.title, detail: it.detail, status: it.status, opens: String((first.data || {}).url || ''),
    lines: [{ id: 1, by: null, at: first.at, kind: 'text', text: String((first.data || {}).title || '').replace(/^KTC Hub · /, '') + '\n' + String((first.data || {}).body || '') }], more: false, about: null,
    table: to.map(function (p) { var r = group.filter(function (e) { return e.person_id === p; }); return person(p, r.length ? first.at : null, r, opened[p] || null, did[p] ? did[p].at : null, did[p] ? did[p].words : ''); }) };
}

// One message in full: { ok, one, names } | { ok: false, why: 'bad' | 'gone' | 'read' }. beforeLine = "earlier lines" of a conversation.
export async function oneMessage(db, key, beforeLine) {
  var k = messageKey(key);
  if (!k) { return { ok: false, why: 'bad' }; }
  try {
    var users = await team(db);
    var one = k.kind === 'chat' ? await oneChat(db, k.id, beforeLine, users) : k.kind === 'team' ? await oneTeam(db, k.id, users) : k.kind === 'ask' ? await oneAsk(db, k.id, users) : await oneAuto(db, k.id);
    if (!one) { return { ok: false, why: 'gone' }; }
    one.key = k.kind + ':' + k.id;
    return { ok: true, one: one, names: nameMap(users) };
  } catch (e) { return { ok: false, why: 'read' }; }
}

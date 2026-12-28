// A ticket made from a message. Max 27 Dec 2026: "from the messaging, I should have an option of creating a ticket from the message itself ...
// it'll link the ticket to the message ... when the ticket gets closed, the message also updates that the ticket was closed".
// PROVES (the REAL rules, server code, door and screens; a pretend database; invented people; no network, no live data):
//   1. the words and small rules; 2. making it: who may, what is refused, the same press twice, the alerts; 3. what the message shows, also to
//   somebody who may not open the ticket; 4. the way back from the ticket; 5. the small lines are never an answer and ring nobody;
//   6. the screens; 7. where it is connected. The script itself runs on a real database: sql-message-tickets.mjs.
//   node __tests__/test-message-ticket.cjs
var fs = require('fs'); var path = require('path'); require('sucrase/register');
var ROOT = process.env.HUB_ROOT || path.join(__dirname, '..'); process.exitCode = 1; var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 600) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
function put(rel, exports) { var p = path.join(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports: exports }; }
var DANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', LEE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', KIM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', LEFT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', BOSS = 'ffffffff-ffff-4fff-8fff-ffffffffffff', OUT = 'abababab-abab-4bab-8bab-abababababab';
var CHAT = '11111111-2222-4333-8444-555555555555', T0 = Date.parse('2026-12-28T15:00:00Z');
// the alert and the email are only noted down here
var rang = [], mailed = []; var slow = false;
put('src/lib/record-alerts-server.js', { ringTicketEvent: async function (db, me, id, what) { rang.push([me, id, what]); if (slow) { throw new Error('the phone service is down'); } return { ok: true }; } });
put('src/lib/notify-server.js', { notifyTicketAssignedServer: async function (who, words, me) { mailed.push([who, words, me]); } });
var WHO = null;
put('src/lib/route-guards.js', Object.assign({}, { requireSignedIn: async function () { return WHO; }, guardFail: function (w) { return Response.json({ ok: false, error: w.error }, { status: w.status || 401 }); } }));

function makeDb() {
  var db = { failOn: {}, calls: [], n: 0, t: { hub_chats: [], hub_chat_members: [], hub_chat_lines: [], hub_chat_tickets: [], hub_loop_events: [], hub_push_subscriptions: [], tickets: [], module_permissions: [], audit_log: [], daily_log: [], announcements: [],
    users: [{ id: DANA, name: 'Dana', role: 'admin', active: true }, { id: SAM, name: 'Sam', role: 'sales', active: true }, { id: LEE, name: 'Lee', role: 'sales', active: true }, { id: KIM, name: 'Kim', role: 'sales', active: true }, { id: LEFT, name: 'Left', role: 'sales', active: false }, { id: BOSS, name: 'Boss', role: 'super_admin', active: true }, { id: OUT, name: 'Outside', role: 'accountant', active: true }] } };
  db.from = function (table) {
    var q = { op: 'select', f: [], lim: 1e6, ord: null, back: false };
    var run = function () {
      db.calls.push(table + ':' + q.op);
      if (db.failOn[table + ':' + q.op]) { return { data: null, error: { message: 'pretend fault' } }; }
      if (!db.t[table]) { return { data: null, error: { code: 'PGRST205', message: 'Could not find the table' } }; }
      var hit = db.t[table].filter(function (r) { return q.f.every(function (g) { return g(r); }); });
      if (q.op === 'insert') { var made = [].concat(q.p).map(function (p) { var r = Object.assign({ id: ++db.n + 500, at: new Date(T0 + db.n * 1000).toISOString() }, table === 'hub_chat_lines' ? { kind: 'text' } : {}, p); db.t[table].push(r); return r; }); return { data: q.back ? made : null, error: null }; }
      if (q.op === 'update') { hit.forEach(function (r) { Object.assign(r, q.p); }); return { data: q.back ? hit : null, error: null }; }
      if (q.ord) { hit = hit.slice().sort(function (a, b) { return (a[q.ord.c] < b[q.ord.c] ? -1 : a[q.ord.c] > b[q.ord.c] ? 1 : 0) * (q.ord.a ? 1 : -1); }); }
      return { data: hit.slice(0, q.lim).map(function (r) { return Object.assign({}, r); }), error: null };
    };
    var api = { then: function (a, b) { return Promise.resolve().then(run).then(a, b); }, select: function () { q.back = true; return api; }, insert: function (p) { q.op = 'insert'; q.p = p; return api; }, upsert: function (p) { q.op = 'insert'; q.p = p; return api; }, update: function (p) { q.op = 'update'; q.p = p; return api; }, limit: function (n) { q.lim = n; return api; }, order: function (c, x) { q.ord = { c: c, a: !(x && x.ascending === false) }; return api; }, not: function () { return api; }, or: function () { return api; } };
    var add = function (name, test) { api[name] = function (c, v) { q.f.push(function (r) { return test(r[c], v); }); return api; }; };
    add('eq', function (a, b) { return String(a) === String(b); }); add('neq', function (a, b) { return String(a) !== String(b); }); add('in', function (a, b) { return b.map(String).indexOf(String(a)) >= 0; }); add('is', function (a) { return a == null; });
    add('gt', function (a, b) { return a > b; }); add('lt', function (a, b) { return a < b; }); add('gte', function (a, b) { return a >= b; }); add('lte', function (a, b) { return a <= b; }); add('contains', function (a, b) { return b.every(function (x) { return (a || []).indexOf(x) >= 0; }); });
    return api;
  };
  // what the script does, in short (the real one is proven by sql-message-tickets.mjs)
  db.rpc = function (name, p) {
    db.calls.push('rpc:' + name);
    return Promise.resolve().then(function () {
      if (name === 'hub_messages_version') { return { data: 3, error: null }; }
      if (name !== 'hub_ticket_from_message' || db.failOn[name]) { return { data: null, error: { code: name === 'hub_ticket_from_message' && db.failOn[name] === 'gone' ? 'PGRST202' : 'P0001', message: String(db.failOn[name] || 'no such function') } }; }
      db.asked = p; var links = db.t.hub_chat_tickets;
      if (!db.t.hub_chats.some(function (c) { return c.id === p.p_chat && c.people.indexOf(p.p_me) >= 0; })) { return { data: null, error: { code: 'P0001', message: 'ticket_not_yours' } }; }
      var had = links.filter(function (l) { return (l.made_by === p.p_me && l.send_key === p.p_key) || (l.line_id === p.p_line && db.t.tickets.some(function (t) { return t.id === l.ticket_id; })); })[0];
      if (had) { return { data: [{ ticket_id: had.ticket_id, ticket_number: had.ticket_number, made: false }], error: null }; }
      if (!db.t.hub_chat_lines.some(function (l) { return l.id === p.p_line && l.chat_id === p.p_chat && l.kind === 'text'; })) { return { data: null, error: { code: 'P0001', message: 'ticket_line' } }; }
      var n = db.t.tickets.length + 1; var t = { id: '77777777-7777-4777-8777-' + ('000000000000' + n).slice(-12), ticket_number: 'TKT-' + ('000' + n).slice(-4), title: p.p_title, description: p.p_text, status: 'New', priority: p.p_level, assigned_to: p.p_who, created_by: p.p_me, due_date: p.p_due, is_confidential: p.p_only, is_private: false, private_to: null, additional_assignees: null, closed_by: null, closed_at: null };
      db.t.tickets.push(t); links.push({ id: links.length + 1, chat_id: p.p_chat, line_id: p.p_line, ticket_id: t.id, ticket_number: t.ticket_number, made_by: p.p_me, with_files: p.p_files, done: null, done_by: null, done_at: null, send_key: p.p_key });
      db.t.hub_chat_lines.push({ id: ++db.n + 500, chat_id: p.p_chat, person_id: p.p_me, kind: 'ticket_made', body: t.ticket_number, at: new Date(T0 + db.n * 1000).toISOString() });
      return { data: [{ ticket_id: t.id, ticket_number: t.ticket_number, made: true }], error: null };
    });
  };
  db.t.hub_chats.push({ id: CHAT, started_by: DANA, started_at: new Date(T0).toISOString(), people: [DANA, SAM, LEE], people_key: 'a', subject: 'Count', closed_at: null, closed_by: null, last_line_id: 12, last_line_at: new Date(T0).toISOString(), last_line_by: DANA });
  [DANA, SAM, LEE].forEach(function (p) { db.t.hub_chat_members.push({ id: p, chat_id: CHAT, person_id: p, read_line_id: 12, rang_line_id: 0, added_at: new Date(T0).toISOString() }); });
  [[11, DANA, '12 pallets are missing.'], [12, SAM, 'We count again.']].forEach(function (l) { db.t.hub_chat_lines.push({ id: l[0], chat_id: CHAT, person_id: l[1], kind: 'text', body: l[2], at: new Date(T0 - 60000).toISOString(), agreement_id: null }); });
  db.close = function (t, how, by) { t.status = how === 'closed' ? 'Closed' : 'Resolved'; t.closed_by = by; var l = db.t.hub_chat_tickets.filter(function (x) { return x.ticket_id === t.id; })[0]; Object.assign(l, { done: how, done_by: by, done_at: new Date(T0 + 9e6).toISOString() }); };
  return db;
}
var keyN = 0; function key() { return 'press-' + ('0000000000000000' + (++keyN)).slice(-16); }

(async function () {
  console.log('\n1. The words and small rules');
  var CT = require(path.join(ROOT, 'src/lib/chat-tickets.js'));
  check('the title: the subject; without one the first words of the message, cut at a word', CT.firstTitle(' Count  the load ', 'x') === 'Count the load' && CT.firstTitle('', '\n12 pallets are missing.\nCall me') === '12 pallets are missing.' && CT.firstTitle(null, new Array(40).join('word ')).length <= 80 && /word$/.test(CT.firstTitle(null, new Array(40).join('word '))));
  check('who does it: the one other person; in a group nobody until chosen', CT.firstFor([DANA, SAM], DANA) === SAM && CT.firstFor([DANA, SAM, LEE], DANA) === '');
  check('days: today and in a week in the calendar of whoever looks, also over the end of a year', CT.dayFrom(new Date(2026, 11, 28, 23, 30), 0) === '2026-12-28' && CT.dayFrom(new Date(2026, 11, 28, 23, 30), 7) === '2027-01-04' && CT.dayWords('2027-01-04') === 'Jan 4' && CT.cleanDay('2026-02-30') === null && CT.cleanDay('soon') === null);
  check('the block: open, the status, closed, resolved, deleted', ['open New Open', 'open Blocked Blocked', 'closed Closed Closed', 'resolved Resolved Resolved', 'gone  Deleted'].every(function (s) { var p = s.split(' '); return CT.ticketBlock({ state: p[0], status: p[1] }).label === p[2]; }));
  check('one ticket for a message; after it was deleted a new one may be made', CT.mayMake([], 11) && !CT.mayMake([{ line: 11, state: 'closed' }], 11) && CT.mayMake([{ line: 11, state: 'gone' }], 11) && CT.mayMake([{ line: 12, state: 'open' }], 11));
  check('the small lines have words, and other kinds are left alone', CT.TICKET_LINE_KINDS.every(function (k) { return CT.ticketWords(k, 'TKT-0001').indexOf('TKT-0001') > 0; }) && CT.ticketWords('closed', 'x') === '');

  console.log('\n2. Making it');
  var S = require(path.join(ROOT, 'src/lib/chat-tickets-server.js')); var ROUTE = require(path.join(ROOT, 'src/app/api/chats/route.js'));
  var post = async function (db, me, body) { WHO = { userId: me, db: db }; var r = await ROUTE.POST(new Request('http://hub.test/api/chats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })); var j = await r.json(); j.status = r.status; return j; };
  var form = function (o) { return Object.assign({ action: 'ticket_make', id: CHAT, line: 11, title: ' Count   again ', text: '12 pallets are missing.', who: SAM, due: '2026-12-30', level: 'high', only: false, files: false, key: key() }, o); };
  var db = makeDb(); var o = await post(db, DANA, { action: 'open', id: CHAT });
  check('open says that this person gets the button, and that there is no ticket yet', o.ok && o.can_ticket === true && JSON.stringify(o.tickets) === '[]', o);
  var m = await post(db, DANA, form());
  check('the ticket is made with what stands in the form', m.ok && m.number === 'TKT-0001' && db.asked.p_title === 'Count again' && db.asked.p_text === '12 pallets are missing.' && db.asked.p_who === SAM && db.asked.p_due === '2026-12-30' && db.asked.p_level === 'high' && db.asked.p_only === false && db.asked.p_me === DANA, m);
  check('the answer has the ticket for the message', m.ticket.line === 11 && m.ticket.state === 'open' && m.ticket.who[0] === SAM && m.ticket.due === '2026-12-30' && m.already === false, m);
  check('it is the ordinary ticket alert and the ordinary email, to who does it, once', rang.length === 1 && rang[0][2] === 'assigned' && rang[0][1] === m.ticket.id && JSON.stringify(mailed) === JSON.stringify([[[SAM], 'TKT-0001 Count again', DANA]]), [rang, mailed]);
  check('the audit trail and the daily log have it, as from the Tickets screen', db.t.audit_log.length === 1 && db.t.audit_log[0].changed_by === DANA && db.t.audit_log[0].table_name === 'tickets' && db.t.daily_log.length === 1 && /^Created TKT-0001/.test(db.t.daily_log[0].entry_text) && db.t.daily_log[0].auto_generated === true);
  var K = key(); var one = await post(db, DANA, form({ line: 12, key: K })); mailed = []; var two = await post(db, DANA, form({ line: 12, key: K }));
  check('the same press again (its answer was lost): the same ticket, no second email or note, and nobody is told that somebody was first', one.ok && two.ok && two.number === one.number && two.already === false && db.t.tickets.length === 2 && mailed.length === 0 && db.t.daily_log.length === 2, two);
  var late = await post(db, LEE, form({ line: 12 })); check('somebody else presses it later: they get that ticket, and are told so', late.ok && late.number === one.number && late.already === true && db.t.tickets.length === 2);
  mailed = []; await post(makeDb(), DANA, form({ who: DANA })); check('a ticket for myself: no email to me', mailed.length === 0);
  var no = async function (d, me, f, why, status) { var had = d.t.tickets.length; var r = await post(d, me, form(f)); return r.ok === false && r.why === why && r.status === status && typeof r.error === 'string' && r.error.length > 20 && d.t.tickets.length === had ? '' : JSON.stringify([why, r]); };
  var bad = [await no(db, DANA, { title: '   ' }, 'ticket_title', 400), await no(db, DANA, { text: new Array(4002).join('x') }, 'ticket_long', 400), await no(db, DANA, { who: '' }, 'ticket_who', 400), await no(db, DANA, { who: LEFT }, 'ticket_who', 400), await no(db, DANA, { who: OUT }, 'ticket_who', 400), await no(db, DANA, { due: '2026-02-30' }, 'ticket_day', 400), await no(db, DANA, { level: 'soon' }, 'bad', 400), await no(db, DANA, { key: 'x' }, 'bad', 400), await no(db, DANA, { line: 'x' }, 'bad', 400), await no(db, DANA, { line: 999 }, 'ticket_line', 409)].filter(Boolean);
  check('refused with plain words, and nothing made: no title, too long, nobody, somebody who left, an outside person, no day, a line that is no message', bad.length === 0, bad);
  check('somebody who is not in the conversation cannot make one of its messages', (await no(db, KIM, {}, 'not_yours', 404)) === '');
  db.t.module_permissions.push({ user_id: LEE, module_name: 'Tickets', has_access: false }); S.forgetTickets();
  check('Tickets switched off for a person: no button, and the Hub refuses', (await post(db, LEE, { action: 'open', id: CHAT })).can_ticket === false && (await no(db, LEE, {}, 'ticket_off', 403)) === '');
  slow = true; var up = makeDb(); var still = await post(up, DANA, form()); slow = false; check('the alert service is down: the ticket is made all the same', still.ok && up.t.tickets.length === 1);
  var lost = makeDb(); lost.failOn.hub_ticket_from_message = 'connection lost'; check('it could not be saved: said plainly, to be pressed again', (await no(lost, DANA, {}, 'ticket_write', 503)) === '');

  // v55.83-ALY (Max, 28 Dec 2026: "I should be able to add more than one person as an assignee")
  S.forgetTickets(); db = makeDb(); mailed = []; rang.length = 0; var K3 = key(); m = await post(db, DANA, form({ who: SAM, more: [LEE, SAM, KIM, DANA], key: K3 })); var t3 = db.t.tickets[0];
  check('several people: the first is who it is assigned to, the others are on it, each once, as the Tickets screen keeps them', m.ok && m.alone === false && t3.assigned_to === SAM && t3.additional_assignees === JSON.stringify([LEE, KIM, DANA]) && JSON.stringify(m.ticket.who) === JSON.stringify([SAM, LEE, KIM, DANA]), [m, t3]);
  check('everybody on it gets the email, only not the one who made it; the alert is asked for after they were added', JSON.stringify(mailed.map(function (x) { return x[0]; })) === JSON.stringify([[SAM, LEE, KIM]]) && rang.length === 1 && db.calls.indexOf('tickets:update') > 0, mailed);
  t3.additional_assignees = null; mailed = []; m = await post(db, DANA, form({ who: SAM, more: [LEE], key: K3 })); check('the same press again, when the first answer was lost before they were added: they are added now', m.ok && t3.additional_assignees === JSON.stringify([LEE]) && db.t.tickets.length === 1 && mailed.length === 0, t3);
  t3.additional_assignees = JSON.stringify([KIM]); await post(db, DANA, form({ who: SAM, more: [LEE], key: K3 })); check('what somebody changed on the ticket since then stays', t3.additional_assignees === JSON.stringify([KIM]));
  t3.additional_assignees = null; m = await post(db, LEE, form({ who: SAM, more: [DANA] })); check('somebody else made one of this message already: that ticket is not touched', m.ok && m.already === true && t3.additional_assignees === null && db.t.tickets.length === 1, m);
  bad = [await no(db, DANA, { line: 12, more: [LEFT] }, 'ticket_who', 400), await no(db, DANA, { line: 12, more: [OUT] }, 'ticket_who', 400), await no(db, DANA, { line: 12, more: ['x'] }, 'ticket_who', 400), await no(db, DANA, { line: 12, more: new Array(25).fill(0).map(function (x, i) { return '99999999-9999-4999-8999-' + ('000000000000' + i).slice(-12); }) }, 'ticket_who', 400)].filter(Boolean);
  check('one of them has left, is from outside, is nobody, or there are too many: refused, nothing made', bad.length === 0, bad);
  db = makeDb(); db.failOn['tickets:update'] = true; mailed = []; m = await post(db, DANA, form({ more: [LEE] })); check('the others could not be added: the ticket stands, the answer says so, and only who is on it is told', m.ok && m.alone === true && m.ticket.who.join() === SAM && JSON.stringify(mailed[0][0]) === JSON.stringify([SAM]) && db.calls.filter(function (c) { return c === 'tickets:update'; }).length === 2, m);
  db = makeDb(); m = await post(db, DANA, form()); check('one person, or a page from before: exactly as it was', m.ok && m.alone === false && db.t.tickets[0].additional_assignees === null && db.calls.indexOf('tickets:update') === -1);

  console.log('\n3. What the message shows');
  S.forgetTickets(); db = makeDb(); await post(db, DANA, form()); var t = db.t.tickets[0]; var see = async function (me) { return (await post(db, me, { action: 'open', id: CHAT })).tickets[0]; };
  db.close(t, 'closed', SAM); var c = await see(LEE); check('closed: by whom and when, for everybody in the conversation', c.state === 'closed' && c.by === SAM && /^2026-12-28/.test(c.at), c);
  var lk = await post(db, SAM, { action: 'look', id: CHAT, read: 0, here: true }); check('it changes while the conversation is on the screen', lk.ok && lk.tickets[0].state === 'closed' && lk.can_ticket === true);
  var idle = db.calls.length; await post(db, SAM, { action: 'look', id: CHAT, read: 0, after: 900 }); check('looking for new lines when there are none asks nothing about tickets', db.calls.slice(idle).indexOf('hub_chat_tickets:select') < 0, db.calls.slice(idle));
  t.status = 'Reopened'; Object.assign(db.t.hub_chat_tickets[0], { done: null, done_by: null, done_at: null }); c = await see(LEE); check('opened again: open, nobody closed it', c.state === 'open' && c.status === 'Reopened' && c.by === null && c.at === null);
  t.is_confidential = true; c = await see(LEE); var dn = await see(SAM), bs = await S.ticketsOfChat(db, BOSS, CHAT);
  check('a confidential ticket: somebody who is not on it sees the number and open or closed, and no way in', c.hidden === true && c.number === 'TKT-0001' && c.state === 'open' && c.id === null && c.who.length === 0 && c.due === null && c.status === '' && JSON.stringify(c).indexOf(t.id) < 0, c);
  check('whoever is on it sees all of it', dn.id === t.id && !dn.hidden && bs.list[0].id === t.id);
  t.is_confidential = false; t.is_private = true; t.private_to = DANA; check('a private ticket the same', (await see(SAM)).hidden === true && (await see(DANA)).id === t.id);
  db.t.tickets = []; c = await see(DANA); check('the ticket was deleted: the message says so', c.state === 'gone' && c.id === null && c.number === 'TKT-0001');
  db.failOn['tickets:select'] = true; o = await post(db, DANA, { action: 'open', id: CHAT }); check('the tickets cannot be read right now: the conversation opens all the same, and nothing wrong is shown', o.ok && o.tickets === undefined && o.lines.length > 0, o); db.failOn = {};
  S.forgetTickets(); var old = makeDb(); delete old.t.hub_chat_tickets; o = await post(old, DANA, { action: 'open', id: CHAT }); check('before the script was run: no button, everything else as before', o.ok && o.can_ticket === false && o.lines.length === 2);
  var asked = old.calls.length; await post(old, DANA, { action: 'open', id: CHAT }); check('and it is not asked again every time', old.calls.slice(asked).indexOf('hub_chat_tickets:select') < 0); S.forgetTickets();

  console.log('\n4. From the ticket back to the message');
  db = makeDb(); await post(db, DANA, form({ who: KIM })); t = db.t.tickets[0]; var from = async function (me) { return (await post(db, me, { action: 'ticket_from', ticket: t.id })); };
  var a = await from(DANA), k = await from(KIM);
  check('somebody in the conversation gets the way to that message', a.ok && a.from.chat === CHAT && a.from.line === 11 && a.from.by === DANA, a);
  check('somebody who got the ticket but is not in the conversation: who wrote it, and no way in, not a word of the message', k.ok && k.from.by === DANA && !('chat' in k.from) && !('line' in k.from) && JSON.stringify(k).indexOf('pallets') < 0 && JSON.stringify(k).indexOf(CHAT) < 0, k);
  check('and the Hub refuses them the conversation itself', (await post(db, KIM, { action: 'open', id: CHAT })).status === 404);
  t.is_confidential = true; check('a ticket that a person may not open says nothing', (await from(LEE)).from === null); t.is_confidential = false;
  check('a ticket that was not made of a message shows nothing', (await post(db, DANA, { action: 'ticket_from', ticket: KIM })).from === null && (await post(db, DANA, { action: 'ticket_from', ticket: 'x' })).ok === false);
  check('files go along only when that was ticked', !('files' in k.from) && /if \(link\.with_files === true\)/.test(rd('src/lib/chat-tickets-server.js')));

  console.log('\n5. Its small lines are no messages');
  var CS = require(path.join(ROOT, 'src/lib/chats-server.js')); var before = await CS.myChats(db, SAM, false, T0 + 1e6);
  db.t.hub_chat_lines.push({ id: 990, chat_id: CHAT, person_id: KIM, kind: 'ticket_closed', body: 'TKT-0001', at: new Date(T0 + 5e5).toISOString() }); var after = await CS.myChats(db, SAM, false, T0 + 1e6);
  check('nothing new for anybody: the counts and the boxes stay', before.ok && after.ok && after.waiting === before.waiting && JSON.stringify(after.boxes) === JSON.stringify(before.boxes) && after.list[0].fresh === before.list[0].fresh, [before.waiting, after.waiting, after.list[0]]);
  var WR = require(path.join(ROOT, 'src/lib/work-responses.js')); var owe = function (more) {
    var lines = [{ id: 1, chat_id: 'c', person_id: DANA, kind: 'text', at: '2026-12-28T15:00:00Z', asks: true, small: false }].concat(more).map(function (l) { return Object.assign({ chat_id: 'c', at: '2026-12-28T16:00:00Z' }, l); });
    var got = []; WR.answersOwed(lines, [DANA, SAM], [], function () { got.push(JSON.stringify([].slice.call(arguments))); });
    return got.join() + JSON.stringify(Array.from(WR.responseFacts({ events: [], lines: lines, members: [DANA, SAM].map(function (p) { return { chat_id: 'c', person_id: p, read_line_id: 0 }; }) }, { now: T0 + 2 * 86400000, works: function () { return true; }, counts: function () { return true; } })));
  };
  var small = CT.TICKET_LINE_KINDS.map(function (k, n) { return { id: 2 + n, person_id: n % 2 ? DANA : SAM, kind: k, body: 'TKT-0001' }; });
  check('grades and the 48-hour rule: a ticket made, closed or opened again is no answer and starts no question', owe([]) === owe(small) && owe([]) !== owe([{ id: 2, person_id: SAM, kind: 'text' }]) && owe([]).length > 100, [owe([]).slice(0, 300), owe(small).slice(0, 300)]);
  check('no phone rings for them: only the database writes them', !/ringForLine|ringPeople|chatPush/.test(rd('src/lib/chat-tickets-server.js')));

  console.log('\n6. The screens');
  var R = require('react'); var D = require('react-dom/server'); var UI = require(path.join(ROOT, 'src/components/ChatTicket.jsx')); var draw = function (x, p) { return D.renderToStaticMarkup(R.createElement(x, p)); }; var names = {}; names[DANA] = 'Dana'; names[SAM] = 'Sam'; names[KIM] = 'Kim'; var nameOf = function (id) { return names[id]; };
  var start = { chat: CHAT, line: 11, from: 'Dana', title: 'Count', text: '12 pallets are missing.', who: '', people: [{ id: SAM, name: 'Sam' }, { id: DANA, name: 'Dana' }], team: [{ id: KIM, name: 'Kim' }], files: 2 };
  var f = draw(UI.TicketForm, { start: start, me: DANA, onMake: function () {}, onBack: function () {} });
  check('the form is filled in, and Create ticket waits until somebody is chosen', /value="Count"/.test(f) && f.indexOf('12 pallets are missing.') > 0 && /<button[^>]*data-hub-chats="ticket-make"[^>]*disabled/.test(f) && f.indexOf('Choose who does it.') > 0 && f.indexOf('>Me<') > 0, f.slice(0, 300));
  f = draw(UI.TicketForm, { start: Object.assign({}, start, { who: SAM }), me: DANA }); check('with the person chosen it can be pressed', !/<button[^>]*data-hub-chats="ticket-make"[^>]*disabled/.test(f) && f.indexOf('data-hub-chats="ticket-files"') > 0);
  f = draw(UI.TicketForm, { start: Object.assign({}, start, { who: [SAM, DANA, KIM] }), me: DANA }); check('several people: each with its tick, also who is not in the conversation, and it says who is first', (f.match(/✓ /g) || []).length === 3 && /✓ Sam/.test(f) && /✓ Me/.test(f) && /✓ Kim/.test(f) && f.indexOf('It is assigned to Sam first, with you, Kim on it too.') > 0 && !/<button[^>]*data-hub-chats="ticket-make"[^>]*disabled/.test(f), f.slice(1500, 3500));
  var card = function (t, more) { return draw(UI.TicketCard, Object.assign({ t: t, me: DANA, nameOf: nameOf, fmtWhen: function () { return 'Dec 28 3:10 PM'; }, onOpen: function () {} }, more)).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'); };
  check('open: for whom and until when', card({ number: 'TKT-0001', id: 'x', state: 'open', status: 'New', who: [SAM], due: '2026-12-30' }) === '|TKT-0001|Open|For Sam · due Dec 30|Open ticket|', card({ number: 'TKT-0001', id: 'x', state: 'open', status: 'New', who: [SAM], due: '2026-12-30' }));
  check('open for several: all of them stand there', card({ number: 'TKT-0001', id: 'x', state: 'open', status: 'New', who: [SAM, DANA, KIM] }).indexOf('|For Sam, you, Kim|') > 0);
  check('closed: by whom and when', card({ number: 'TKT-0001', id: 'x', state: 'closed', who: [SAM], by: SAM, at: 'x' }) === '|TKT-0001|Closed|Closed by Sam · Dec 28 3:10 PM|Open ticket|');
  check('closed while the conversation is still a problem: it says how the problem ends', card({ number: 'TKT-0001', id: 'x', state: 'closed', who: [], by: SAM, at: 'x' }, { problem: true }).indexOf('The problem is still open. It ends with “It is solved” on top.') > 0 && card({ number: 'TKT-0001', id: 'x', state: 'open', who: [] }, { problem: true }).indexOf('problem') < 0);
  check('hidden or deleted: no button', card({ number: 'TKT-0001', id: null, hidden: true, state: 'open', who: [] }).indexOf('Open ticket') < 0 && card({ number: 'TKT-0001', id: null, state: 'gone', who: [] }) === '|TKT-0001|Deleted|The ticket was deleted.|');
  var ui = rd('src/components/ChatTicket.jsx'); check('no line promises that something is private, or says who else can read', !/only you|nobody else|private|super.?admin|owner/i.test(ui.replace(/\/\/[^\n]*/g, '')));
  check('nothing reads a day or time as an ordinary date without the Hub’s own words', !/toLocale/.test(ui));

  console.log('\n7. Where it is connected');
  var hc = rd('src/components/HubChats.jsx'), pg = rd('src/app/page.jsx'), tt = rd('src/components/TicketsTab.jsx'), rt = rd('src/app/api/chats/route.js'), sv = rd('src/lib/chat-tickets-server.js');
  check('the page connects both ways, on both places where Tickets is drawn', pg.indexOf('onTicket={openTicketOfMessage}') > 0 && (pg.match(/<TicketsTab toast=[^\n]* onMessage=\{openChatHere\} /g) || []).length === 2 && (pg.match(/<TicketsTab\b/g) || []).length === 2);
  check('the ticket has the strip, and a ticket made just now opens too', tt.indexOf('<TicketFrom ') > 0 && tt.indexOf("if (!t && readAgainFor.current !== openTicketId) { readAgainFor.current = openTicketId; loadTickets(); return; }") > 0);
  check('the button stands only where the Hub’s server allows it', hc.indexOf('onTicket={thread.canTicket ? writeTicket : null}') > 0 && hc.indexOf("(onTicket && mayMake(tickets, id) ? ['ticket'] : [])") > 0);
  check('the super admin’s reading list has words for the small lines', rd('src/components/AlertsMessages.jsx').indexOf('ticketWords(l.kind, l.text)') > 0);
  check('the assistant notes who closed or reopened a ticket', rd('src/app/api/ask/route.js').indexOf('if (up.status) up.updated_by = userId;') > 0);
  check('server files keep to plain var and joined strings', [rt, sv, rd('src/lib/chat-tickets.js')].every(function (s) { return !/=>/.test(s.replace(/\/\/[^\n]*/g, '')) && !/`/.test(s) && !/^\s*(const|let) /m.test(s); }));
  var sql = rd('sql/message-tickets.sql').replace(/--[^\n]*/g, ''); check('the script deletes and changes no row that is there', !/\bDELETE\b|\bTRUNCATE\b|DROP TABLE|DROP COLUMN/i.test(sql) && (sql.match(/\bUPDATE public\./g) || []).length === 1 && /UPDATE public\.hub_chat_tickets SET done/.test(sql));
  var args = sql.match(/hub_ticket_from_message\(([^)]*)\)\s*RETURNS TABLE/)[1].split(',').map(function (x) { return x.trim().split(' ')[0]; }).sort().join(); var given = sv.match(/rpc\('hub_ticket_from_message', \{([^}]*)\}/)[1].match(/\bp_[a-z]+(?=:)/g).sort().join();
  var table = sql.match(/hub_chat_tickets \(([\s\S]*?)\n\);/)[1]; var cols = sv.match(/LINK_COLS = '([^']*)'/)[1].split(', ');
  check('the server and the script use the same names: every value of the function, every column it reads', args === given && args.split(',').length === 11 && cols.length === 10 && cols.every(function (c) { return new RegExp('^\\s*' + c + '\\s', 'm').test(table); }), [args, given, cols]);
  var badge = pg.match(/\{\/\* (v55\.83-[A-Z]{3}(?:\.\d+)?) — newest build/), top = rd('src/components/WhatsNewWidget.jsx').match(/export const BUILD_HISTORY = \[\s*\{ version: '([^']+)'/);
  check('the badge and What’s New agree, and What’s New tells it', !!badge && !!top && badge[1] === top[1] && /choose: Create ticket/.test(rd('src/components/WhatsNewWidget.jsx')));
  check('the runner list has this test', rd('scripts/run-accounting-bank-regression.js').indexOf("'test-message-ticket.cjs'") > 0);
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exitCode = fail ? 1 : 0;
})().catch(function (e) { console.log('TEST CRASHED: ' + (e && e.stack || e)); });

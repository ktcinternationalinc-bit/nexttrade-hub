// Assistant lock-down (Max 8 Dec 2026: "Yes, start step 1") — Nadia / Jenna / Sara may only show or do what the signed-in person's
// own screens allow, every change waits for the person's Yes, and the sign-in log is read from its real column.
// PROVES (pure rules + the REAL /api/ask and /api/ask-v2 route handlers on an in-memory database with stand-in sign-in and a
// stand-in AI; no network, no live data, no SQL):
//   1. read rules = the menu: Tickets / Calendar on unless switched OFF; money screens only with an explicit ON (admin too);
//      private / confidential tickets follow the Tickets screen; a failed permission read or an accountant sees nothing;
//   2. change rules: tickets, calendar, whole-team reminders (Post Reminders; named teammates open to all), shipping rates (admins), invoice flags (Sales /
//      Edit Invoices), one-person team messages; editing someone else's ticket / event refused; unknown change refused;
//   3. a Yes (body.action) is checked AGAIN on the server: refused = 403 + nothing written + audit line; allowed = written once,
//      created_by = the verified person, audit line; a private ticket of someone else is "not found"; a time clash books nothing
//      and offers "book anyway" as a new Yes;
//   4. the dashboard chat (greeter) and the AI Assistant chat never write: they return proposals (pending_actions) or a plain refusal;
//   5. the chat's money totals are added up only from what the person may see (no invoice total leaks without Sales);
//   6. "who logged in": login_events is read by occurred_at; a read error is told to the AI, never hidden;
//   7. /api/ask-v2: write tools only propose; read tools refuse outside the person's screens; private tickets and other people's
//      alerts are filtered;
//   8. the screens: the dashboard chat shows a "Check before I change anything" card with Yes / No, the Yes goes to /api/ask.
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var Module = require('module');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }

var id = function (n) { return '20000000-0000-4000-8000-0000000000' + String(n).padStart(2, '0'); };
var SUPER = id(1), ADMIN = id(2), STAFF = id(3), OTHER = id(4), POSTER = id(5), SALESP = id(6), NOTIX = id(7), ACCT = id(8);

// ---------- in-memory database ----------
var store, queries, failLogin;
function seed() {
  failLogin = false;
  queries = [];
  store = {
    users: [
      { id: SUPER, name: 'Owner Person', role: 'super_admin' }, { id: ADMIN, name: 'Admin Person', role: 'admin' },
      { id: STAFF, name: 'Staff Person', role: 'team' }, { id: OTHER, name: 'Other Person', role: 'team' },
      { id: POSTER, name: 'Poster Person', role: 'team' }, { id: SALESP, name: 'Sales Person', role: 'team' },
      { id: NOTIX, name: 'No Tickets', role: 'team' }, { id: ACCT, name: 'Outside Accountant', role: 'accountant' },
    ],
    module_permissions: [
      { user_id: POSTER, module_name: 'Post Reminders', has_access: true },
      { user_id: SALESP, module_name: 'Sales', has_access: true }, { user_id: SALESP, module_name: 'Treasury', has_access: true }, // AFJ: Sales needs the Egypt Treasury switch too (Max 9 Dec)
      { user_id: NOTIX, module_name: 'Tickets', has_access: false },
      { user_id: NOTIX, module_name: 'Calendar', has_access: false },
    ],
    tickets: [
      { id: 't1', ticket_number: 'TKT-0001', title: 'Other person ticket', status: 'New', created_by: OTHER, assigned_to: OTHER, created_at: '2026-12-01T10:00:00Z' },
      { id: 't2', ticket_number: 'TKT-0002', title: 'Staff own ticket', status: 'New', created_by: STAFF, assigned_to: null, created_at: '2026-12-01T10:00:00Z' },
      { id: 't3', ticket_number: 'TKT-0003', title: 'SECRETPRIVATE salary talk', status: 'New', created_by: OTHER, is_private: true, private_to: OTHER, created_at: '2026-12-01T10:00:00Z' },
      { id: 't4', ticket_number: 'TKT-0004', title: 'Helper ticket', status: 'New', created_by: OTHER, assigned_to: OTHER, additional_assignees: JSON.stringify([STAFF]), created_at: '2026-12-01T10:00:00Z' },
    ],
    calendar_events: [
      { id: 'e1000000-0000-4000-8000-000000000001', title: 'Other person call', event_date: '2026-12-10', event_time: '10:00', assigned_to: OTHER, created_by: OTHER },
      { id: 'e1000000-0000-4000-8000-000000000002', title: 'Staff call', event_date: '2026-12-10', event_time: '11:00', assigned_to: STAFF, created_by: STAFF },
    ],
    invoices: [{ id: 'i1', order_number: 'ORD-77', customer_name: 'Made Up Buyer', invoice_date: '2026-11-01', total_amount: 987654, total_collected: 0, outstanding: 987654 }],
    login_events: [
      { user_id: STAFF, event_type: 'login', occurred_at: new Date(Date.now() - 3600e3).toISOString() },
      { user_id: STAFF, event_type: 'login', occurred_at: new Date(Date.now() - 7200e3).toISOString() },
      { user_id: OTHER, event_type: 'login', occurred_at: new Date(Date.now() - 86400e3).toISOString() },
    ],
    ai_alerts: [
      { id: 'a1', target_user_id: STAFF, subject: 'Staff alert', resolved_at: null, created_at: '2026-12-08T00:00:00Z' },
      { id: 'a2', target_user_id: OTHER, subject: 'OTHERALERT private', resolved_at: null, created_at: '2026-12-08T00:00:00Z' },
    ],
  };
}
function rowsOf(t) { if (!store[t]) store[t] = []; return store[t]; }
function matches(row, f) {
  if (f.k === 'eq') return String(row[f.c]) === String(f.v);
  if (f.k === 'neq') return String(row[f.c]) !== String(f.v);
  if (f.k === 'ilike') { var pat = String(f.v).toLowerCase().split('%').filter(Boolean); var val = String(row[f.c] || '').toLowerCase(); var at = 0; return pat.every(function (p) { var i = val.indexOf(p, at); if (i < 0) return false; at = i + p.length; return true; }); }
  if (f.k === 'is') return f.v === null ? (row[f.c] == null) : row[f.c] === f.v;
  if (f.k === 'in') return f.v.indexOf(row[f.c]) >= 0;
  return true; // gte / lte / order / or: not needed to decide these tests
}
function from(t) {
  var q = { t: t, op: 'select', cols: '*', f: [], payload: null, single: false, head: false };
  queries.push(q);
  var chain = {
    select: function (cols, opts) { if (q.op === 'select') { q.cols = cols || '*'; } if (opts && opts.head) { q.head = true; } return chain; },
    insert: function (p) { q.op = 'insert'; q.payload = p; return chain; },
    update: function (p) { q.op = 'update'; q.payload = p; return chain; },
    upsert: function (p) { q.op = 'upsert'; q.payload = p; return chain; },
    delete: function () { q.op = 'delete'; return chain; },
    maybeSingle: function () { q.single = true; return chain; }, single: function () { q.single = true; return chain; },
    then: function (res, rej) { return Promise.resolve(run(q)).then(res, rej); },
  };
  ['eq', 'neq', 'gte', 'lte', 'lt', 'gt', 'ilike', 'in', 'is', 'or', 'order', 'limit', 'range', 'not', 'contains'].forEach(function (k) {
    chain[k] = function (c, v) { q.f.push({ k: k, c: c, v: v }); return chain; };
  });
  return chain;
}
function run(q) {
  var rows = rowsOf(q.t);
  if (q.op === 'insert' || q.op === 'upsert') {
    var list = Array.isArray(q.payload) ? q.payload : [q.payload];
    list.forEach(function (r) { rows.push(Object.assign({ id: q.t + '-' + (rows.length + 1) }, r)); });
    return { data: q.single ? list[0] : list, error: null };
  }
  var hit = rows.filter(function (r) { return q.f.every(function (f) { return matches(r, f); }); });
  if (q.op === 'update') { hit.forEach(function (r) { Object.assign(r, q.payload); }); return { data: hit, error: null }; }
  if (q.op === 'delete') { store[q.t] = rows.filter(function (r) { return hit.indexOf(r) < 0; }); return { data: null, error: null }; }
  if (q.t === 'login_events') {
    if (failLogin) return { data: null, error: { message: 'login log offline' } };
    if (/created_at/.test(String(q.cols)) || q.f.some(function (f) { return f.c === 'created_at'; })) return { data: null, error: { message: 'column login_events.created_at does not exist' } };
  }
  if (q.head) return { data: null, count: hit.length, error: null };
  return { data: q.single ? (hit[0] || null) : hit, error: null };
}
var fakeDb = { from: from };
function writes(t) { return queries.filter(function (q) { return q.t === t && q.op !== 'select'; }); }
function audits(action) { return rowsOf('hub_audit_log').filter(function (r) { return !action || r.action === action; }); }

// ---------- stand-ins: sign-in, revenue switch, notifications, AI ----------
var signedAs = STAFF;
var realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@supabase/supabase-js') { return { createClient: function () { return fakeDb; } }; }
  if (/lib\/verified-caller$/.test(request)) {
    return { verifiedCaller: async function (req, body) {
      if (!signedAs) return { error: 'Sign in again — your sign-in could not be verified.', status: 401 };
      if (body && body.user_id && body.user_id !== signedAs) return { error: 'The user in the request is not the signed-in user.', status: 403 };
      return { userId: signedAs, authUserId: 'auth-' + signedAs };
    } };
  }
  if (/lib\/phone-auth$/.test(request)) {
    var real = realLoad.apply(this, arguments);
    return Object.assign({}, real, { requireUser: async function () { return signedAs ? { user: { id: 'auth-' + signedAs } } : null; } });
  }
  if (/lib\/revenue-visibility$/.test(request)) { return { revenueScope: async function () { return { canSee: true }; }, AI_REFUSAL: 'no assistant' }; }
  if (/lib\/notify-server$/.test(request)) {
    var noop = function () { return Promise.resolve(); };
    return { notifyTicketAssignedServer: noop, notifyTicketReassignedServer: noop, notifyEventScheduledServer: noop, notifyReminderServer: noop, notifyTeamMessageServer: noop, notifyShippingRateServer: noop };
  }
  if (/lib\/decision-engine$/.test(request)) { return { detectIntent: function () { return 'unknown'; }, runDecisionEngine: async function () { return null; } }; }
  if (/lib\/ai-memory$/.test(request)) {
    return { loadMemorySettings: async function () { return {}; }, loadMemoryForUser: async function () { return []; }, buildMemoryContext: async function () { return { prompt: '', settings: {} }; }, extractMemoryCandidates: async function () { return []; }, persistMemoryCandidates: async function () {} };
  }
  return realLoad.apply(this, arguments);
};
var aiReplies = [];   // queue of AI answers (text or full content arrays)
var aiCalls = [];     // every request body sent to the AI
var realFetch = global.fetch;
global.fetch = async function (url, init) {
  if (String(url).indexOf('anthropic.com') >= 0) {
    var b = JSON.parse(init.body); aiCalls.push(b);
    if (Array.isArray(b.system)) { b.system = b.system.map(function (x) { return x.text; }).join(''); } // since 30 Dec 2026 the rules go as a block with a cache mark
    var next = aiReplies.length ? aiReplies.shift() : 'OK.';
    var content = typeof next === 'string' ? [{ type: 'text', text: next }] : next;
    var stop = content.some(function (c) { return c.type === 'tool_use'; }) ? 'tool_use' : 'end_turn';
    return { ok: true, status: 200, json: async function () { return { content: content, stop_reason: stop }; }, text: async function () { return ''; } };
  }
  return { ok: false, status: 404, json: async function () { return {}; }, text: async function () { return ''; } };
};
process.env.ANTHROPIC_API_KEY = 'test-key';
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://db.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'svc';

var guard = require('../src/lib/assistant-guard');
var askRoute = require('../src/app/api/ask/route');
var askV2 = require('../src/app/api/ask-v2/route');
function req(body) { return { headers: new Map(), url: 'http://hub.test/api/ask', json: async function () { return body; } }; }
req.headersGet = null;
function mkReq(body) { var r = req(body); r.headers.get = function () { return ''; }; return r; }
async function ask(as, body) { signedAs = as; var r = await askRoute.POST(mkReq(body)); return { status: r.status, body: await r.json() }; }
async function askv2(as, body) { signedAs = as; var r = await askV2.POST(mkReq(body)); return { status: r.status, body: await r.json() }; }

function ctxOf(role, mp, deny, extra) { return Object.assign({ role: role, isSuperAdmin: role === 'super_admin', mp: mp || {}, deny: deny || {} }, extra || {}); }

async function main() {
  seed();
  console.log('1. read rules = the menu');
  var s = guard.readScope(ctxOf('team'));
  check('staff, no switches: Tickets + Calendar shown, Sales / Treasury / Checks / Customers / Debts / Inventory hidden', s.tickets && s.calendar && !s.sales && !s.treasury && !s.checks && !s.customers && !s.debts && !s.inventory, s);
  check('admin role, no switches: money still hidden (only the switches Max turns on)', guard.readScope(ctxOf('admin')).sales === false);
  check('Sales + the Egypt Treasury switch ON → sales shown', guard.readScope(ctxOf('team', { Sales: true, Treasury: true })).sales === true);
  check('AFJ (Max 9 Dec): Sales ON but NO Egypt Treasury switch → sales, checks, debts hidden', guard.readScope(ctxOf('team', { Sales: true, Checks: true, Debts: true })).sales === false && guard.readScope(ctxOf('team', { Sales: true, Checks: true, Debts: true })).checks === false && guard.readScope(ctxOf('team', { Sales: true, Checks: true, Debts: true })).debts === false);
  check('Treasury ON → checks shown too (the Checks screen lives under Treasury)', guard.readScope(ctxOf('team', { Treasury: true })).checks === true);
  check('Tickets switched OFF → no tickets', guard.readScope(ctxOf('team', {}, { Tickets: true })).tickets === false);
  var sup = guard.readScope(ctxOf('super_admin', {}, { Tickets: true }));
  check('super admin sees everything (an OFF row does not apply)', sup.tickets && sup.sales && sup.treasury && sup.team);
  var broken = guard.readScope(ctxOf('team', { Sales: true }, {}, { readError: 'module_permissions: down' }));
  check('failed permission read → nothing shown (fail closed)', !broken.tickets && !broken.sales && !broken.calendar, broken);
  var acct = guard.readScope(ctxOf('accountant', { Sales: true, Tickets: true }));
  check('outside accountant → nothing from the assistant', !acct.tickets && !acct.sales, acct);
  check('private ticket: only its owner', guard.canSeeTicket({ is_private: true, private_to: OTHER }, STAFF, false) === false && guard.canSeeTicket({ is_private: true, private_to: OTHER }, OTHER, false) === true);
  check('confidential ticket: creator or any assignee (extra assignees too)', guard.canSeeTicket({ is_confidential: true, created_by: OTHER, additional_assignees: JSON.stringify([STAFF]) }, STAFF, false) === true && guard.canSeeTicket({ is_confidential: true, created_by: OTHER }, STAFF, false) === false);
  check('super admin sees private tickets', guard.canSeeTicket({ is_private: true, private_to: OTHER }, SUPER, true) === true);

  console.log('2. change rules');
  var st = ctxOf('team');
  check('staff may propose a ticket', guard.changeRule(st, { type: 'create_ticket', title: 'x' }, STAFF).ok === true);
  check('Tickets OFF → ticket refused', guard.changeRule(ctxOf('team', {}, { Tickets: true }), { type: 'create_ticket', title: 'x' }, STAFF).ok === false);
  check('reminder for yourself: allowed', guard.changeRule(st, { type: 'create_reminder', task: 'x', target_users: STAFF }, STAFF).ok === true);
  check('reminder for a named teammate: allowed (Max: everyone can send to everyone)', guard.changeRule(st, { type: 'create_reminder', task: 'x', target_users: [OTHER, STAFF] }, STAFF).ok === true);
  var rAll = guard.changeRule(st, { type: 'create_reminder', task: 'x', target_users: 'all' }, STAFF);
  check('reminder for the whole team without "Post Reminders": refused in plain words', rAll.ok === false && /Post Reminders/.test(rAll.error), rAll);
  check('reminder with no one named (= whole team) without the switch: refused', guard.changeRule(st, { type: 'create_reminder', task: 'x' }, STAFF).ok === false);
  check('"Post Reminders" ON → reminder for others allowed', guard.changeRule(ctxOf('team', { 'Post Reminders': true }), { type: 'create_reminder', task: 'x', target_users: 'all' }, POSTER).ok === true);
  check('shipping rate: staff refused, admin allowed', guard.changeRule(st, { type: 'create_rate' }, STAFF).ok === false && guard.changeRule(ctxOf('admin'), { type: 'create_rate' }, ADMIN).ok === true);
  check('invoice flag: staff refused, Sales ON allowed, Edit Invoices ON allowed', guard.changeRule(st, { type: 'flag_invoice' }, STAFF).ok === false && guard.changeRule(ctxOf('team', { Sales: true, Treasury: true }), { type: 'flag_invoice' }, SALESP).ok === true && guard.changeRule(ctxOf('team', { 'Edit Invoices': true, Treasury: true }), { type: 'flag_invoice' }, SALESP).ok === true);
  var noEg = guard.changeRule(ctxOf('team', { Sales: true, 'Edit Invoices': true }), { type: 'flag_invoice' }, SALESP);
  check('AFJ: invoice flag with Sales / Edit Invoices but NO Egypt Treasury switch → refused, no invoices.edit fallback', noEg.ok === false && noEg.status === 403 && !noEg.tryPerm, noEg);
  check('team message must name one person (not "all")', guard.changeRule(st, { type: 'send_team_message', target_user_id: 'all' }, STAFF).ok === false && guard.changeRule(st, { type: 'send_team_message', target_user_id: OTHER }, STAFF).ok === true);
  check('unknown change refused', guard.changeRule(st, { type: 'drop_table' }, STAFF).ok === false);
  var rb = guard.changeRule(ctxOf('team', {}, {}, { readError: 'x' }), { type: 'create_ticket' }, STAFF);
  check('failed permission read → change refused 503', rb.ok === false && rb.status === 503, rb);
  check('ticket edit: other person\'s ticket refused, own allowed, extra assignee allowed, admin allowed',
    guard.canChangeTicket(st, store.tickets[0], STAFF).ok === false && guard.canChangeTicket(st, store.tickets[1], STAFF).ok === true &&
    guard.canChangeTicket(st, store.tickets[3], STAFF).ok === true && guard.canChangeTicket(ctxOf('admin'), store.tickets[0], ADMIN).ok === true);
  check('event change: someone else\'s refused, own allowed', guard.canChangeEvent(st, store.calendar_events[0], STAFF).ok === false && guard.canChangeEvent(st, store.calendar_events[1], STAFF).ok === true);
  var sum = guard.summarizeLoginEvents(store.login_events);
  check('sign-in summary counts logins per person and keeps the newest time', sum[STAFF].logins === 2 && sum[OTHER].logins === 1 && sum[STAFF].last_seen === store.login_events[0].occurred_at, sum);
  check('plain words for the Yes card', /Create ticket “Fix the gate” for Other Person, due 2026-12-09/.test(guard.describeAssistantAction({ type: 'create_ticket', title: 'Fix the gate', assigned_to: OTHER, due_date: '2026-12-09' }, store.users)));

  console.log('3. the Yes is checked again on the server (/api/ask body.action)');
  seed();
  var tBefore = store.tickets.length;
  var ok1 = await ask(STAFF, { action: { type: 'create_ticket', title: 'Gate is broken', assigned_to: OTHER, created_by: SUPER } });
  check('staff Yes on a ticket → created once', ok1.status === 200 && ok1.body.action_result === 'success' && store.tickets.length === tBefore + 1, ok1);
  var made = store.tickets[store.tickets.length - 1];
  check('created_by = the verified person (a created_by in the request is ignored)', made.created_by === STAFF, made);
  check('audit line for the done change (who, what)', audits('assistant_action').some(function (a) { return a.actor_id === STAFF && a.entity_id === 'create_ticket'; }), audits());
  seed();
  var no1 = await ask(NOTIX, { action: { type: 'create_ticket', title: 'Should not exist' } });
  check('Tickets OFF → 403, plain "Not done", nothing written', no1.status === 403 && no1.body.action_result === 'refused' && /^⛔ Not done — /.test(no1.body.answer) && writes('tickets').length === 0, no1);
  check('refusal is on the audit trail', audits('assistant_action_refused').length === 1);
  seed();
  var no2 = await ask(STAFF, { action: { type: 'create_reminder', task: 'Call bank', target_users: 'all', due_date: '2026-12-09' } });
  check('reminder for the whole team without the switch → 403, nothing written', no2.status === 403 && writes('team_reminders').length === 0, no2);
  var yes2 = await ask(POSTER, { action: { type: 'create_reminder', task: 'Call bank', target_users: 'all', due_date: '2026-12-09' } });
  check('with "Post Reminders" → written', yes2.status === 200 && writes('team_reminders').length === 1, yes2);
  var yes2b = await ask(STAFF, { action: { type: 'create_reminder', task: 'Call bank', target_users: OTHER, due_date: '2026-12-09' } });
  var remOf = function (t) { return (store.calendar_events || []).filter(function (e) { return e.event_type === 'reminder' && e.title === t; })[0] || {}; };
  check('reminder for one named teammate, no switch → in their calendar (v55.83-ALQ; everyone can send to everyone)', yes2b.status === 200 && writes('team_reminders').length === 1 && remOf('Call bank').assigned_to === OTHER && remOf('Call bank').created_by === STAFF && remOf('Call bank').all_day === true && /does not ring/.test(yes2b.body.answer), yes2b);
  var yes2c = await ask(STAFF, { action: { type: 'create_personal_reminder', task: 'Send the price list', due_date: '2099-12-29', due_time: '15:00', time_zone: 'America/New_York' } });
  check('"remind me" → really saved (it never was: the columns do not exist), on its clock, and it says when it rings', yes2c.status === 200 && remOf('Send the price list').assigned_to === STAFF && remOf('Send the price list').event_time === '15:00:00' && remOf('Send the price list').time_zone === 'America/New_York' && /3:00 PM New York · 10:00 PM Cairo. It rings 15 minutes before, and again at its time/.test(yes2c.body.answer) && writes('reminders').length === 0, yes2c);
  seed();
  var no3 = await ask(STAFF, { action: { type: 'update_ticket', ticket_number: 'TKT-0001', status: 'Closed' } });
  check('editing someone else\'s ticket → 403, ticket unchanged', no3.status === 403 && store.tickets[0].status === 'New' && writes('tickets').length === 0, no3);
  var yes3 = await ask(STAFF, { action: { type: 'update_ticket', ticket_number: 'TKT-0002', status: 'Closed' } });
  check('own ticket → changed + closed_by set + system comment', yes3.status === 200 && store.tickets[1].status === 'Closed' && store.tickets[1].closed_by === STAFF && rowsOf('ticket_comments').length === 1, yes3);
  var no4 = await ask(STAFF, { action: { type: 'update_ticket', ticket_number: 'TKT-0003', status: 'Closed' } });
  check('someone else\'s PRIVATE ticket → "not found" (its existence is not shown), unchanged', no4.status === 404 && /not found/i.test(no4.body.answer) && store.tickets[2].status === 'New', no4);
  seed();
  var no5 = await ask(STAFF, { action: { type: 'delete_event', event_id: 'e1000000-0000-4000-8000-000000000001' } });
  check('cancelling someone else\'s event → 403, event still there', no5.status === 403 && store.calendar_events.some(function (e) { return e.id === 'e1000000-0000-4000-8000-000000000001'; }), no5);
  var yes5 = await ask(STAFF, { action: { type: 'delete_event', event_id: 'e1000000-0000-4000-8000-000000000002' } });
  check('own event → called off (v55.83-ALQ: marked, never deleted), and the audit keeps what it was', yes5.status === 200 && store.calendar_events.some(function (e) { return e.id === 'e1000000-0000-4000-8000-000000000002' && e.status === 'cancelled' && !!e.cancelled_at && e.cancelled_by === STAFF; }) && audits('assistant_action').some(function (a) { return a.details && a.details.details && a.details.details.cancelled && a.details.details.cancelled.title === 'Staff call'; }), audits());
  seed();
  var clash = await ask(STAFF, { action: { type: 'create_event', title: 'Clash', event_date: '2026-12-10', event_time: '11:00' } });
  check('time clash → nothing booked, a new Yes "book anyway" offered', clash.body.action_result === 'conflict' && writes('calendar_events').length === 0 && clash.body.pending_actions && clash.body.pending_actions[0].action.force === true, clash);
  seed();
  var no6 = await ask(STAFF, { action: { type: 'create_rate', vendor_name: 'V', origin: 'A', destination: 'B', rate_amount: 100 } });
  var yes6 = await ask(ADMIN, { action: { type: 'create_rate', vendor_name: 'V', origin: 'A', destination: 'B', rate_amount: 100 } });
  check('shipping rate: staff 403, admin written', no6.status === 403 && yes6.status === 200 && rowsOf('shipping_rates').length === 1, [no6, yes6]);
  seed();
  var no7 = await ask(STAFF, { action: { type: 'flag_invoice', invoice_id: 'i1' } });
  check('invoice flag without Sales / Edit Invoices → 403, invoice unchanged', no7.status === 403 && store.invoices[0].at_risk === undefined, no7);
  var yes7 = await ask(SALESP, { action: { type: 'flag_invoice', invoice_id: 'i1' } });
  check('with Sales ON → flagged', yes7.status === 200 && store.invoices[0].at_risk === true, yes7);
  seed();
  var no8 = await ask(ACCT, { action: { type: 'create_ticket', title: 'x' } });
  check('outside accountant → refused, nothing written', no8.status >= 400 && writes('tickets').length === 0, no8);
  var spoof = await ask(STAFF, { userId: SUPER, action: { type: 'create_rate', vendor_name: 'V', origin: 'A', destination: 'B', rate_amount: 1 } });
  check('someone else\'s user id in the body → refused, nothing written', spoof.status === 403 && rowsOf('shipping_rates').length === 0, spoof);
  var unk = await ask(SUPER, { action: { type: 'drop_everything' } });
  check('unknown action → 400, nothing written', unk.status === 400 && writes('tickets').length === 0, unk);

  console.log('4. the chats never write — they propose');
  seed();
  aiReplies = ['Sure — I can open that.\n---ACTION_START---\n{"type":"create_ticket","title":"Pallet count short","assigned_to":"' + OTHER + '"}\n---ACTION_END---'];
  var g1 = await ask(STAFF, { question: 'open a ticket', mode: 'greeter', systemOverride: 'You are Nadia.' });
  check('dashboard chat: a ticket action → proposal only, nothing written', g1.status === 200 && writes('tickets').length === 0 && g1.body.pending_actions.length === 1 && g1.body.pending_actions[0].action.type === 'create_ticket', g1.body);
  check('the reply says it waits for the Yes (never "Done")', /Waiting for your Yes: Create ticket “Pallet count short” for Other Person/.test(g1.body.answer) && g1.body.answer.indexOf('ACTION_START') < 0, g1.body.answer);
  check('the AI is told actions only propose', aiCalls.length > 0 && /does NOT do anything by itself/.test(aiCalls[aiCalls.length - 1].system));
  seed();
  aiReplies = ['---ACTION_START---\n{"type":"create_ticket","title":"x"}\n---ACTION_END---'];
  var g2 = await ask(NOTIX, { question: 'open a ticket', mode: 'greeter', systemOverride: 'You are Nadia.' });
  check('dashboard chat: not allowed → plain refusal, no proposal, nothing written', /Not done — the Tickets screen is switched off/.test(g2.body.answer) && g2.body.pending_actions.length === 0 && writes('tickets').length === 0, g2.body);
  seed();
  aiReplies = ['Proposing.\n---ACTION_START---\n{"type":"create_event","title":"Visit","event_date":"2026-12-11"}\n---ACTION_END---'];
  var c1 = await ask(STAFF, { question: 'book a visit', history: [] });
  check('AI Assistant chat: change → pending_action (Yes / No card), nothing written', c1.body.pending_action && c1.body.pending_action.type === 'create_event' && writes('calendar_events').length === 0 && /Waiting for your Yes/.test(c1.body.answer), c1.body);

  console.log('4b. v55.83-ALQ: reminders, moves and notes of the assistant go through the calendar door, and still only after the Yes');
  var MINE = 'e1000000-0000-4000-8000-000000000002', THEIRS = 'e1000000-0000-4000-8000-000000000001'; var REM = { type: 'create_personal_reminder', task: 'Send the list', due_date: '2099-12-29', due_time: '15:00', time_zone: 'America/New_York' };
  var touchedCal = function () { return ['calendar_events', 'meeting_notes', 'reminders', 'team_reminders', 'scheduled_reminders'].filter(function (t) { return writes(t).length > 0; }).join(); };
  var asks = [REM, { type: 'create_reminder', task: 'Call bank', target_users: OTHER, due_date: '2099-12-29' }, { type: 'update_event', event_id: MINE, new_event_time: '13:00' }, { type: 'add_meeting_notes', event_id: MINE, notes: 'Bring the list' }, { type: 'delete_event', event_id: MINE }]; var open = [];
  for (var ai = 0; ai < asks.length; ai++) {
    seed(); aiReplies = ['Fine.\n---ACTION_START---\n' + JSON.stringify(asks[ai]) + '\n---ACTION_END---']; var ga = await ask(STAFF, { question: 'do it', mode: 'greeter', systemOverride: 'You are Nadia.' });
    if (touchedCal() || ga.body.pending_actions.length !== 1) { open.push(['greeter', asks[ai].type, touchedCal(), ga.body]); }
    seed(); aiReplies = ['Fine.\n---ACTION_START---\n' + JSON.stringify(asks[ai]) + '\n---ACTION_END---']; var ca = await ask(STAFF, { question: 'do it', history: [] });
    if (touchedCal() || !ca.body.pending_action) { open.push(['chat', asks[ai].type, touchedCal(), ca.body]); }
  }
  check('a reminder, a move, a note, calling off: both chats only propose, nothing is written in the calendar', !open.length, open);
  seed(); aiCalls = []; aiReplies = [[{ type: 'tool_use', id: 'u9', name: 'create_reminder', input: { task: 'Send the list', due_date: '2099-12-29', due_time: '15:00', time_zone: 'America/New_York' } }], 'Press Yes.']; var va = await askv2(STAFF, { question: 'remind me' });
  check('ask-v2: the same, and the card says the day, the time and the clock', !touchedCal() && va.body.pending_actions.length === 1 && va.body.pending_actions[0].action.due_time === '15:00' && /Reminder in your calendar: .*2099-12-29 at 15:00 New York time/.test(JSON.stringify(va.body)), va.body);
  var got403 = []; var theirs = [{ type: 'update_event', event_id: THEIRS, new_event_time: '13:00' }, { type: 'add_meeting_notes', event_id: THEIRS, notes: 'x' }, { type: 'delete_event', event_id: THEIRS }];
  for (var ti = 0; ti < theirs.length; ti++) { seed(); var tr = await ask(STAFF, { action: theirs[ti] }); if (tr.status !== 403 || touchedCal()) { got403.push([theirs[ti].type, tr.status, touchedCal(), tr.body]); } }
  check('the Yes on an entry of somebody else: refused, nothing written (move, note, calling off)', !got403.length, got403);
  seed(); var okN = await ask(STAFF, { action: { type: 'add_meeting_notes', event_id: MINE, notes: 'Bring the list' } }); check('the Yes on my own entry: the note is written once, under my name', okN.status === 200 && rowsOf('meeting_notes').length === 1 && rowsOf('meeting_notes')[0].author_id === STAFF, okN);
  seed(); var spoof2 = await ask(STAFF, { action: Object.assign({ user_id: OTHER, created_by: OTHER, role: 'super_admin' }, REM) }); var made2 = (store.calendar_events || []).filter(function (e) { return e.title === 'Send the list'; })[0] || {}; check('a name or a role inside the request changes nothing: it is the reminder of the person who is signed in', spoof2.status === 200 && made2.created_by === STAFF && made2.assigned_to === STAFF && (made2.attendees || []).join() === STAFF, made2);

  console.log('5. money totals only from what the person may see');
  seed(); aiCalls = []; aiReplies = ['fine'];
  await ask(STAFF, { question: 'how are sales', history: [] });
  var staffPrompt = aiCalls.length ? aiCalls[aiCalls.length - 1].system : '';
  check('staff without Sales: the invoice total (987,654) is not in what the AI sees', staffPrompt.length > 0 && staffPrompt.indexOf('987,654') < 0 && staffPrompt.indexOf('987654') < 0, staffPrompt.slice(0, 200));
  check('staff: someone else\'s PRIVATE ticket is not in what the AI sees', staffPrompt.indexOf('SECRETPRIVATE') < 0);
  aiCalls = []; aiReplies = ['fine'];
  await ask(SALESP, { question: 'how are sales', history: [] });
  var salesPrompt = aiCalls.length ? aiCalls[aiCalls.length - 1].system : '';
  check('with Sales ON the total is there', salesPrompt.indexOf('987,654') >= 0);

  console.log('6. who logged in');
  seed(); aiCalls = []; aiReplies = ['ok'];
  await ask(SUPER, { question: 'who logged in', mode: 'greeter', systemOverride: 'You are Nadia.' });
  var lq = queries.filter(function (q) { return q.t === 'login_events'; });
  check('login_events is read by occurred_at (never created_at)', lq.length > 0 && lq.every(function (q) { return /occurred_at/.test(q.cols) && !/created_at/.test(q.cols); }), lq);
  var supPrompt = aiCalls.length ? aiCalls[aiCalls.length - 1].system : '';
  check('the AI sees the sign-ins: Staff Person 2 logins this week', /Staff Person: last activity \d+ min ago \| 2 logins this week/.test(supPrompt), supPrompt.slice(supPrompt.indexOf('TEAM ACTIVITY'), supPrompt.indexOf('TEAM ACTIVITY') + 300));
  seed(); failLogin = true; aiCalls = []; aiReplies = ['ok'];
  await ask(SUPER, { question: 'who logged in', mode: 'greeter', systemOverride: 'You are Nadia.' });
  var errPrompt = aiCalls.length ? aiCalls[aiCalls.length - 1].system : '';
  check('a read error is told to the AI ("could not be read — never guess"), not hidden', /sign-in log could not be read just now/.test(errPrompt));
  seed(); failLogin = true; aiCalls = []; aiReplies = ['ok'];
  await ask(SUPER, { question: 'who logged in', history: [] });
  check('same in the AI Assistant chat', /sign-in log could not be read just now/.test(aiCalls.length ? aiCalls[aiCalls.length - 1].system : ''));
  seed(); aiCalls = []; aiReplies = ['ok'];
  await ask(STAFF, { question: 'who logged in', mode: 'greeter', systemOverride: 'You are Nadia.' });
  check('staff: no sign-in data at all (super admin only, unchanged)', queries.filter(function (q) { return q.t === 'login_events'; }).length === 0);

  console.log('7. /api/ask-v2 (opt-in tool version)');
  seed(); aiCalls = [];
  aiReplies = [[{ type: 'tool_use', id: 'u1', name: 'create_ticket', input: { title: 'From v2' } }], 'Press Yes to create it.'];
  var v1 = await askv2(STAFF, { question: 'make a ticket' });
  check('write tool only proposes: nothing written, pending_actions returned', v1.body.ok === true && writes('tickets').length === 0 && v1.body.pending_actions.length === 1 && v1.body.pending_actions[0].action.type === 'create_ticket', v1.body);
  seed();
  aiReplies = [[{ type: 'tool_use', id: 'u2', name: 'flag_invoice', input: { invoice_id: 'i1' } }], 'ok'];
  var v2 = await askv2(STAFF, { question: 'flag it' });
  check('flag without Sales → refused, nothing proposed or written', v2.body.pending_actions.length === 0 && store.invoices[0].at_risk === undefined && /Not done/.test(JSON.stringify(v2.body.tool_calls)), v2.body);
  seed();
  aiReplies = [[{ type: 'tool_use', id: 'u3', name: 'query_invoices', input: {} }], 'ok'];
  var v3 = await askv2(STAFF, { question: 'invoices?' });
  check('invoice search without Sales → "Not your access", no invoice read', /Not your access/.test(JSON.stringify(v3.body.tool_calls)) && queries.filter(function (q) { return q.t === 'invoices'; }).length === 0, v3.body.tool_calls);
  seed();
  aiReplies = [[{ type: 'tool_use', id: 'u4', name: 'search_tickets', input: { status: 'all' } }], 'ok'];
  var v4 = await askv2(STAFF, { question: 'tickets?' });
  check('ticket search: someone else\'s private ticket filtered out', JSON.stringify(v4.body.tool_calls).indexOf('SECRETPRIVATE') < 0 && JSON.stringify(v4.body.tool_calls).indexOf('Other person ticket') >= 0, v4.body.tool_calls);
  seed();
  aiReplies = [[{ type: 'tool_use', id: 'u5', name: 'get_ai_alerts', input: {} }], 'ok'];
  var v5 = await askv2(STAFF, { question: 'alerts?' });
  check('alerts: only the person\'s own', JSON.stringify(v5.body.tool_calls).indexOf('OTHERALERT') < 0 && JSON.stringify(v5.body.tool_calls).indexOf('Staff alert') >= 0, v5.body.tool_calls);

  console.log('7b. the opening greeting carries the person\'s own watcher alerts (they never showed before: read before it was set)');
  seed(); aiCalls = []; aiReplies = ['Good morning.'];
  await ask(STAFF, { question: 'Greet the user after sign-in.', isGreeting: true, mode: 'greeter', systemOverride: 'You are Nadia.' }); // what AIGreeter sends at sign-in
  var greetPrompt = aiCalls.length ? aiCalls[aiCalls.length - 1].system : '';
  check('opening greeting: the AI sees the person\'s own alert', /RECENT ALERTS FROM THE PROACTIVE WATCHER/.test(greetPrompt) && greetPrompt.indexOf('Staff alert') >= 0, greetPrompt.slice(-400));
  check('opening greeting: someone else\'s alert is not there', greetPrompt.indexOf('OTHERALERT') < 0);
  seed(); aiCalls = []; aiReplies = ['ok'];
  await ask(STAFF, { question: 'open a ticket for the gate', mode: 'greeter', systemOverride: 'You are Nadia.' });
  check('a normal question does not repeat the alerts', (aiCalls.length ? aiCalls[aiCalls.length - 1].system : 'x').indexOf('RECENT ALERTS FROM THE PROACTIVE WATCHER') < 0);
  var routeNow = fs.readFileSync(path.join(ROOT, 'src/app/api/ask/route.js'), 'utf8');
  check('the route decides "opening greeting" before the alerts block reads it', routeNow.indexOf('var isFirstGreeting') >= 0 && routeNow.indexOf('var isFirstGreeting') < routeNow.indexOf('if (isFirstGreeting && userId)'));

  console.log('8. the screens');
  var greeter = fs.readFileSync(path.join(ROOT, 'src/components/AIGreeter.jsx'), 'utf8');
  check('dashboard chat: "Check before I change anything" card with Yes / No under the reply', /Check before I change anything/.test(greeter) && /Yes, do it/.test(greeter) && /renderPendingPanel\(lastMsg\)/.test(greeter) && /renderPendingPanel\(m\)/.test(greeter));
  check('the Yes sends only that action to /api/ask through hubFetch (the sign-in goes with it)', /hubFetch\('\/api\/ask', \{ method: 'POST'[^\n]*action: p\.action/.test(greeter));
  check('No = cancelled, nothing changed', /Cancelled — nothing was changed\./.test(greeter));
  check('the card is a dark panel with set colours (no light bg-*-50 box)', !/bg-[a-z]+-50/.test(greeter.slice(greeter.indexOf('function renderPendingPanel'), greeter.indexOf('var uiColor'))));
  var assistant = fs.readFileSync(path.join(ROOT, 'src/components/AIAssistant.jsx'), 'utf8');
  check('AI Assistant tab: the existing card says "CHECK BEFORE I CHANGE ANYTHING" + "Yes, do it"', /CHECK BEFORE I CHANGE ANYTHING/.test(assistant) && /Yes, do it/.test(assistant));
  var routeSrc = fs.readFileSync(path.join(ROOT, 'src/app/api/ask/route.js'), 'utf8');
  var code = routeSrc.split('\n').filter(function (l) { return !/^\s*\/\//.test(l); }).join('\n');
  check('the route no longer tells the AI that actions run immediately', !/execute IMMEDIATELY/.test(code) && !/say "Done" or "Created" confidently/.test(code));
  check('no login_events read by created_at anywhere in the route', !/from\('login_events'\)[\s\S]{0,120}created_at/.test(code));
  check('the only writes to tickets / calendar / reminders / messages / rates / invoices are inside executeChange', (function () {
    var outside = code.replace(/async function executeChange[\s\S]*?\nfunction canSeeTicketFor/, '');
    return !/from\('(tickets|calendar_events|team_reminders|reminders|shipping_rates|invoices)'\)\.(insert|update|delete)/.test(outside) && !/from\('ai_memory'\)\.insert/.test(outside) && !/(addEntry|changeEntry|reminderEntry)\(/.test(outside) && /changeEntry\(/.test(code); // v55.83-ALQ: the calendar door too
  })());
  var runner = fs.readFileSync(path.join(ROOT, 'scripts/run-accounting-bank-regression.js'), 'utf8');
  check('this test is in the regression runner', /test-assistant-lockdown\.js/.test(runner));
}

main().catch(function (e) { fail++; console.log('  ✗ crashed: ' + (e && e.stack)); }).finally(function () {
  Module._load = realLoad; global.fetch = realFetch;
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
});

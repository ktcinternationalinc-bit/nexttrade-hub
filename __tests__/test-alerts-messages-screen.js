// Alerts & messages: who gets which automatic alert, and every message sent in the Hub, for the owner's own sign-in — v55.83-AIJ.
// Max 23 Dec 2026: "I need for certain alerts to come up for certain people ... where I can select who that message goes to originally
// ... and I look at all the acknowledgments ... an admin portal where I see all the messages that are sent ... Like only me".
// PROVES (the REAL rules, the REAL server code with a pretend database and pretend phones, the REAL screen drawn to text, and the text
// of the changed files; no network, no live data; invented people and numbers):
//   1. the rules: who gets an alert, what may be saved, the words of a change;
//   2. the alerts that ring today: nothing saved, no tables, or a table that cannot be read = the same people as before; with a list,
//      the list; a list that leaves nobody = back to the same people as before;
//   3. saving: who may be picked, two windows, nothing ever changed or deleted;
//   4. the 10-minute job: passing on after 2 hours, new bills, late tickets; each thing once; never a fault for the reminders;
//   5. the one door: the owner only, on every call (another super admin is refused);
//   6. every message in one list, and one message in full; reading changes nothing;
//   7. the screen, the page, the menu;
//   8. deliberate breaks: fifteen wrong versions of this code, each one must be caught;
//   9. the database script, What's New, the runner list, no real names.
//   node __tests__/test-alerts-messages-screen.js
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var Module = require('module');
require('sucrase/register');
var sucrase = require('sucrase');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0, finished = false;
process.exitCode = 1; // a test that stops before its last line must not leave quietly
process.on('exit', function () { if (!finished) { console.log('TEST STOPPED BEFORE ITS END'); } });
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 900) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
function j(x) { return JSON.stringify(x); }

var AR = require('../src/lib/alert-rules');
var AS = require('../src/lib/alert-rules-server');
// v55.83-AJG: the four daily ticket lists are ON from the start and have a test of their own (test-ticket-reminders.js). For the job of this
// test the owner switched them off, so what is looked at here is the older alerts alone; AWALL is the job as it is.
var AWALL = require('../src/lib/alert-watch-server');
function oldOnly(mod) {
  var one = function (name) { return async function (db) { db.dailyOff = (db.dailyOff || 0) + 1; try { return await mod[name].apply(null, arguments); } finally { db.dailyOff--; } }; };
  return Object.assign({}, mod, { watchAlerts: one('watchAlerts'), watchAlertsSoon: one('watchAlertsSoon') });
}
var AW = oldOnly(AWALL);
var AM = require('../src/lib/all-messages');
var MS = require('../src/lib/all-messages-server');
var PA = require('../src/lib/phone-alerts');
var RS = require('../src/lib/record-alerts-server');
var WP = require('../src/lib/web-push-lite');
var React = require('react');
var RDS = require('react-dom/server');

function uid(c) { return c.repeat(8) + '-' + c.repeat(4) + '-4' + c.repeat(3) + '-8' + c.repeat(3) + '-' + c.repeat(12); }
var BOSS = uid('f'), REX = uid('e'), DANA = uid('a'), SAM = uid('b'), LEE = uid('c'), KIM = uid('d'), GONE = uid('9'), BOOKS = uid('8'), PAT = uid('7');
var NAMES = {}; NAMES[BOSS] = 'Boss'; NAMES[REX] = 'Rex'; NAMES[DANA] = 'Dana'; NAMES[SAM] = 'Sam'; NAMES[LEE] = 'Lee'; NAMES[KIM] = 'Kim'; NAMES[GONE] = 'Left'; NAMES[BOOKS] = 'Books'; NAMES[PAT] = 'Pat';
var T0 = Date.parse('2026-12-16T16:00:00Z'); // 11 AM Eastern
var MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
function iso(ms) { return new Date(ms).toISOString(); }
var REALNOW = Date.now; var NOW = T0; Date.now = function () { return NOW; };
var TKT = '12121212-1212-4212-8212-121212121212', TKT2 = '13131313-1313-4313-8313-131313131313', WIRE = '14141414-1414-4414-8414-141414141414';
var TYPED = 'the blue rolls go to the back door'; // what a person typed: must never be in an alert

// a pretend key pair and pretend phones
function serverKeys() {
  var jwk = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
  return { HUB_PUSH_PRIVATE_KEY: jwk.d, HUB_PUSH_PUBLIC_KEY: WP.b64u(Buffer.concat([Buffer.from([4]), WP.fromB64u(jwk.x), WP.fromB64u(jwk.y)])) };
}
var ENV = serverKeys();
function phoneRow(id, userId) {
  var ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  return { id: id, user_id: userId, endpoint: 'https://fcm.googleapis.com/fcm/send/pretend-' + id, p256dh: WP.b64u(ecdh.getPublicKey()), auth: WP.b64u(crypto.randomBytes(16)), active: true, device_label: 'iPhone' };
}
var sent = [];
global.fetch = function (url) { sent.push(String(url)); return Promise.resolve({ ok: true, status: 201, text: async function () { return ''; } }); };

// A pretend database that answers like the real client and keeps the rules the database script sets: rules and marks are add-only,
// two lines cannot replace the same line, a mark is there once, hub_owner can only be read.
// o.missing = the new tables are not there; db.failOn['table:op'] = that call fails.
var DAILY_OFF = AR.ALERT_ROWS.filter(function (r) { return r.daily; }).map(function (r) { return { id: 0, kind: r.kind, is_on: false, people: null, next_people: [], on_since: null, next_since: null, replaces: 0, changed_by: null, changed_at: null }; });
var NEW_TABLES = ['hub_owner', 'hub_alert_rules', 'hub_alert_rules_now', 'hub_alert_marks'];
function makeDb(o) {
  o = o || {};
  var db = { missing: !!o.missing, failOn: {}, calls: [], forbidden: [], writes: [], ids: { ev: 0, rule: 0 }, tables: {
    users: [], module_permissions: [], tickets: [], ticket_comments: [], wire_packages: [], vendor_bills: [], announcements: [], announcement_acks: [], hub_loop_events: [], hub_push_subscriptions: [],
    preload_invoice_asks_1: [], preload_invoice_drafts_27: [], hub_chats: [], hub_chat_members: [], hub_chat_lines: [], hub_owner: [], hub_alert_rules: [], hub_alert_marks: [] } };
  var cmp = function (a, b) {
    if (typeof a === 'number' || typeof b === 'number') { return Number(a) - Number(b); }
    var x = String(a), y = String(b);
    if (/^\d{4}-\d\d-\d\dT/.test(x) && /^\d{4}-\d\d-\d\dT/.test(y)) { return Date.parse(x) - Date.parse(y); }
    return x < y ? -1 : x > y ? 1 : 0;
  };
  var same = function (a, b) { return a !== null && a !== undefined && String(a) === String(b); };
  db.from = function (table) {
    var q = { op: 'select', f: [], from: 0, lim: 100000, ord: [], cols: null, back: false, payload: null };
    var match = function (r) {
      return q.f.every(function (f) {
        var v = r[f[1]]; var none = v === null || v === undefined;
        if (f[0] === 'eq') { return same(v, f[2]); }
        if (f[0] === 'neq') { return !none && !same(v, f[2]); }
        if (f[0] === 'in') { return f[2].some(function (x) { return same(v, x); }); }
        if (f[0] === 'isnull') { return none; }
        if (f[0] === 'notlike') { return !none && String(v).indexOf(f[2].replace(/%$/, '')) !== 0; }
        if (none) { return false; }
        var c = cmp(v, f[2]);
        return f[0] === 'gt' ? c > 0 : f[0] === 'gte' ? c >= 0 : f[0] === 'lt' ? c < 0 : c <= 0;
      });
    };
    var run = function () {
      db.calls.push({ table: table, op: q.op, lim: q.lim });
      if (db.missing && NEW_TABLES.indexOf(table) !== -1) { return { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public." + table + "' in the schema cache" } }; }
      if (db.failOn[table + ':' + q.op]) { return { data: null, error: { message: 'pretend fault' } }; }
      if (q.op === 'update' || q.op === 'delete' || q.op === 'upsert') { db.forbidden.push(q.op + ' ' + table); return { data: null, error: { code: '42501', message: 'permission denied' } }; }
      if (q.op === 'insert') {
        if (table === 'hub_owner' || table === 'hub_alert_rules_now') { db.forbidden.push('insert ' + table); return { data: null, error: { code: '42501', message: 'permission denied' } }; }
        var made = [];
        var list = Array.isArray(q.payload) ? q.payload : [q.payload];
        for (var i = 0; i < list.length; i++) {
          var p = Object.assign({}, list[i]);
          if (table === 'hub_alert_rules') {
            if (db.tables.hub_alert_rules.some(function (r) { return r.kind === p.kind && Number(r.replaces) === Number(p.replaces); })) { return { data: null, error: { code: '23505', message: 'duplicate key' } }; }
            p = Object.assign({ id: ++db.ids.rule, changed_at: iso(NOW) }, p);
          } else if (table === 'hub_alert_marks') {
            if (db.tables.hub_alert_marks.some(function (r) { return r.mark === p.mark; })) { return { data: null, error: { code: '23505', message: 'duplicate key' } }; }
            p = Object.assign({ at: iso(NOW) }, p);
          } else if (table === 'hub_loop_events') { p = Object.assign({ id: ++db.ids.ev, at: iso(NOW) }, p); }
          db.tables[table].push(p); made.push(p); db.writes.push(table);
        }
        return { data: q.back ? made : null, error: null };
      }
      var rows = table === 'hub_alert_rules_now' ? db.tables.hub_alert_rules.filter(function (r) { return !db.tables.hub_alert_rules.some(function (x) { return x.kind === r.kind && x.id > r.id; }); }).concat(db.dailyOff ? DAILY_OFF : []) : db.tables[table];
      if (!rows) { return { data: null, error: { code: '42P01', message: 'relation "' + table + '" does not exist' } }; }
      var hit = rows.filter(match);
      if (q.ord.length) { hit = hit.slice().sort(function (a, b) { for (var s = 0; s < q.ord.length; s++) { var d = q.ord[s][1] * cmp(a[q.ord[s][0]], b[q.ord[s][0]]); if (d) { return d; } } return 0; }); }
      return { data: hit.slice(q.from, q.from + q.lim).map(function (r) {
        if (!q.cols || q.cols === '*') { return Object.assign({}, r); }
        var out = {}; String(q.cols).split(',').forEach(function (c) { c = c.trim(); if (c) { out[c] = r[c] === undefined ? null : r[c]; } }); return out;
      }), error: null };
    };
    var api = {};
    api.select = function (c) { if (q.op === 'select') { q.cols = c; } else { q.back = true; } return api; };
    ['insert', 'update', 'upsert'].forEach(function (op) { api[op] = function (v) { q.op = op; q.payload = v; return api; }; });
    api.delete = function () { q.op = 'delete'; return api; };
    ['eq', 'neq', 'in', 'gt', 'gte', 'lt', 'lte'].forEach(function (k) { api[k] = function (c, v) { q.f.push([k, c, v]); return api; }; });
    api.is = function (c, v) { if (v !== null) { throw new Error('is() only with null'); } q.f.push(['isnull', c]); return api; };
    api.not = function (c, op, v) { if (op !== 'like') { throw new Error('not() only with like'); } q.f.push(['notlike', c, v]); return api; };
    api.order = function (c, x) { q.ord.push([c, x && x.ascending === false ? -1 : 1]); return api; };
    api.limit = function (n) { q.lim = n; return api; };
    api.range = function (a, b) { q.from = a; q.lim = b - a + 1; return api; };
    api.maybeSingle = function () { q.one = true; return api; }; api.single = api.maybeSingle;
    api.then = function (a, b) { var r; try { r = run(); if (q.one && !r.error) { r = { data: (r.data || [])[0] || null, error: null }; } } catch (e) { return Promise.reject(e).then(a, b); } return Promise.resolve(r).then(a, b); };
    return api;
  };
  return db;
}
function give(db, who, list) { list.forEach(function (m) { db.tables.module_permissions.push({ user_id: who, module_name: m, has_access: true }); }); }
// the pretend Hub: Boss (the owner) and Rex are both super admins; Sam and Lee may sign wires; Dana may open invoices; Kim may check
// bills; Pat has Tickets switched off; Left is not active any more; Books is the outside accountant
function hub(o) {
  var db = makeDb(o);
  db.tables.users = [[BOSS, 'super_admin'], [REX, 'super_admin'], [DANA, 'team'], [SAM, 'team'], [LEE, 'team'], [KIM, 'team'], [PAT, 'team'], [GONE, 'team', false], [BOOKS, 'accountant']]
    .map(function (x) { return { id: x[0], name: NAMES[x[0]], role: x[1], active: x[2] !== false, created_at: iso(T0 - 90 * DAY) }; });
  db.tables.hub_owner = [{ only_one: true, person_id: BOSS }];
  [SAM, LEE, GONE].forEach(function (p) { give(db, p, ['accounting.clickbooks.access', 'accounting.view', 'wires.signoff']); });
  give(db, DANA, ['accounting.clickbooks.access', 'accounting.view', 'invoices.view']);
  give(db, KIM, ['accounting.clickbooks.access', 'accounting.view', 'bills.manage']);
  db.tables.module_permissions.push({ user_id: PAT, module_name: 'Tickets', has_access: false });
  db.tables.hub_push_subscriptions = [phoneRow('p-sam', SAM), phoneRow('p-dana', DANA), phoneRow('p-boss', BOSS)];
  return db;
}
function rule(db, kind, r) {
  var prev = db.tables.hub_alert_rules.filter(function (x) { return x.kind === kind; }).pop();
  db.tables.hub_alert_rules.push(Object.assign({ id: ++db.ids.rule, kind: kind, is_on: true, people: null, next_people: [], on_since: iso(T0 - DAY), next_since: r.next_people && r.next_people.length ? iso(T0 - DAY) : null, replaces: prev ? prev.id : 0, changed_by: BOSS, changed_at: iso(T0 - DAY) }, r));
}
function rang(db) { return db.tables.hub_loop_events.filter(function (e) { return e.kind === 'rang'; }); }
function rangTo(db, what) { return rang(db).filter(function (e) { return !what || e.data.what === what; }).map(function (e) { return NAMES[e.person_id]; }).sort().join(','); }
function ticket(o) { return Object.assign({ id: TKT, ticket_number: 'TKT-0412', title: 'Forklift', status: 'New', priority: 'High', assigned_to: LEE, additional_assignees: null, created_by: DANA, created_at: iso(T0 - MIN), due_date: null, is_private: false, is_confidential: false }, o || {}); }
function wire(o) { return Object.assign({ id: WIRE, seq: 37, status: 'draft', created_by: KIM, signoff1_by: null, signoff1_at: null, signoff2_by: null, signoff2_at: null, updated_at: iso(T0) }, o || {}); }
function wireMay() { var m = {}; m[SAM] = true; m[LEE] = true; m[BOSS] = true; return m; }

(async function () {
  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n1. The rules');
  check('twenty-five alerts (30 Dec 2026: + an invoice marked settled that needs the super admin; Canada invoice, AMQ: + My open items, the one alert of the morning, ON from the start; ALQ: + a meeting was moved, called off, or you were added or taken off; AKN: + alerts are not set up yet; AKO: + a message not answered for 48 hours; AKZ: + new bills and Egypt invoices, one list a day; ALI: + messages without an answer, every morning; ALK: + a meeting starts in 15 minutes, + a reminder in the calendar), in the order of the drawing; the five of today and the four daily ticket lists start ON, the two new ones and the three of Tasks and rules OFF', AR.ALERT_ROWS.map(function (r) { return r.kind + (r.starts ? '+' : '-'); }).join(' ') === 'wire_sign_1+ wire_sign_2+ settle_confirm+ preload_ask+ ticket_assigned+ ticket_reply+ bill_check- ticket_late- my_items+ tickets_soon+ tickets_today+ tickets_late+ tickets_closed+ bills_new+ egypt_invoices+ setup_both+ answer_late+ messages_wait+ meeting_soon+ meeting_change+ calendar_reminder+ task_started- task_due_soon- task_late- canada_invoice+');
  var R = function (o) { return AR.ruleOf(Object.assign({ id: 5, kind: 'wire_sign_1', is_on: true, people: null, next_people: [] }, o)); };
  var today = [SAM, LEE, BOSS];
  check('nothing saved: today\'s people, for every alert that works today', ['wire_sign_1', 'wire_sign_2', 'preload_ask', 'ticket_assigned', 'ticket_reply'].every(function (k) { var g = AR.whoGets(k, null, today, {}); return g.on && j(g.people) === j(today) && g.from === 'today'; }));
  check('nothing saved: a new alert goes to nobody', ['bill_check', 'ticket_late'].every(function (k) { var g = AR.whoGets(k, null, today, {}); return !g.on && !g.people.length; }));
  var g = AR.whoGets('wire_sign_1', R({ people: [LEE] }), today, { may: wireMay() });
  check('a list: only the people on it', g.from === 'list' && j(g.people) === j([LEE]));
  g = AR.whoGets('wire_sign_1', R({ people: [GONE, DANA] }), today, { may: wireMay() });
  check('a list on which nobody can get it any more: today\'s people, never nobody', g.on && g.from === 'fallback' && j(g.people) === j(today), g);
  g = AR.whoGets('wire_sign_1', R({ people: [LEE] }), today, { may: null });
  check('who may get it could not be read: today\'s people', g.from === 'fallback' && j(g.people) === j(today));
  g = AR.whoGets('wire_sign_2', R({ kind: 'wire_sign_2', people: [SAM] }), [LEE, BOSS], { may: wireMay(), skip: [SAM] });
  check('2nd signature, and the only name on the list signed first: the others who may sign get it, not the first signer', g.from === 'fallback' && j(g.people) === j([LEE, BOSS]));
  g = AR.whoGets('ticket_reply', R({ kind: 'ticket_reply', people: [KIM, LEE, GONE] }), [LEE], { may: (function () { var m = {}; m[KIM] = true; m[LEE] = true; return m; })() });
  check('a ticket alert: the people of the ticket first, the added names behind them, each once, nobody who left', g.from === 'plus' && j(g.people) === j([LEE, KIM]));
  check('OFF is nobody', AR.whoGets('preload_ask', R({ kind: 'preload_ask', is_on: false }), today, {}).on === false);
  g = AR.whoGets('bill_check', R({ kind: 'bill_check', people: [GONE] }), [], { may: {}, last: [BOSS] });
  check('a new alert whose list has nobody left goes to the owner', g.on && j(g.people) === j([BOSS]));
  check('an alert the Hub does not have: no line of it is a rule, it is never ON by itself, and a saved line of it changes nobody', AR.ruleOf({ id: 1, kind: 'task_lost', is_on: true, people: [KIM], next_people: [] }) === null && AR.alertIsOn('task_lost', { on: true }) === false && j(AR.whoGets('task_lost', { on: true, people: [KIM], next: [] }, today, { may: wireMay() }).people) === j(today));
  check('a damaged saved line is not a rule', AR.ruleOf({ kind: 'wire_sign_1', is_on: 'yes' }) === null && AR.ruleOf({ kind: 'nonsense', is_on: true }) === null && AR.ruleOf(null) === null);
  var bad = [
    [{ kind: 'nonsense', on: true, people: null, next: [] }, 'not one of the alerts'], [{ kind: 'wire_sign_1', on: 'yes', people: null, next: [] }, 'ON or OFF'],
    [{ kind: 'wire_sign_1', on: true, next: [] }, 'did not arrive'], [{ kind: 'wire_sign_1', on: true, people: null }, 'did not arrive'],
    [{ kind: 'wire_sign_1', on: true, people: ['everyone'], next: [] }, 'not a person'], [{ kind: 'wire_sign_1', on: true, people: [], next: [] }, 'must stay'],
    [{ kind: 'bill_check', on: true, people: null, next: [] }, 'Add at least one person'], [{ kind: 'wire_sign_1', on: true, people: null, next: Array.from({ length: 11 }, function (x, i) { return '00000000-0000-4000-8000-0000000000' + (10 + i); }) }, 'too many'],
  ].map(function (x) { var c = AR.checkChange(x[0], {}); return !c.ok && c.error.indexOf(x[1]) !== -1; });
  check('what makes no sense cannot be saved, and says why in plain words (8 kinds)', bad.every(Boolean), bad);
  check('taking off the last added name of a ticket alert is fine: only the people of the ticket', AR.checkChange({ kind: 'ticket_reply', on: true, people: [], next: [] }, {}).rule.people === null);
  var line = AR.nextLine('ticket_late', R({ kind: 'ticket_late', on_since: iso(T0 - DAY) }), { on: true, people: [KIM], next: [BOSS] }, BOSS, iso(T0));
  check('one more name does not make the job forget: "ON since" stays, "next since" starts now', line.on_since === iso(T0 - DAY) && line.next_since === iso(T0) && line.replaces === 5 && line.changed_by === BOSS);
  line = AR.nextLine('ticket_late', R({ kind: 'ticket_late', is_on: false }), { on: true, people: null, next: [] }, BOSS, iso(T0));
  check('switched ON now = only what happens from now', line.on_since === iso(T0) && line.next_since === null);
  var nm = function (id) { return NAMES[id]; };
  check('a change in words', AR.changeWords('wire_sign_1', null, R({ people: [LEE] }), nm) === 'list: Lee' && AR.changeWords('wire_sign_1', R({ people: [LEE] }), R({ people: [SAM], next_people: [BOSS] }), nm) === 'added Sam · took off Lee · after 2 hours it goes to Boss' &&
    AR.changeWords('wire_sign_1', R({ people: [LEE] }), R({ is_on: false }), nm) === 'switched OFF · back to the people the Hub picks' && AR.changeWords('bill_check', null, R({ kind: 'bill_check', people: [KIM] }), nm) === 'switched ON · list: Kim');
  check('8 AM to 8 PM Eastern', !AR.inTheDay(7) && AR.inTheDay(8) && AR.inTheDay(19) && !AR.inTheDay(20));
  var late = function (o) { return AR.ticketIsLate(ticket(Object.assign({ due_date: '2026-12-15' }, o)), '2026-12-16', '2026-12-10'); };
  check('late: due before today, open, not private, and it became late after the alert was switched on', late({}) && !late({ due_date: '2026-12-16' }) && !late({ due_date: '2026-12-09' }) && !late({ status: 'Closed' }) && !late({ status: 'Resolved' }) && !late({ is_private: true }) && !late({ due_date: null }));

  console.log('\n   What the new alerts say');
  var pushes = [PA.ticketCopyPush('assigned', ticket({ title: TYPED, client_name: 'Test Customer' }), 'Dana', 'Lee'), PA.ticketCopyPush('reply', ticket({ title: TYPED }), 'Dana', 'Lee'), PA.ticketLatePush(ticket({ title: TYPED, due_date: '2026-12-15' })), PA.billsPush(3), PA.billsPush(1)];
  check('titles', j(pushes.map(function (p) { return p.title; })) === j(['KTC Hub · ticket TKT-0412 was given to Lee by Dana', PA.ticketPush('reply', ticket(), 'Dana').title, 'KTC Hub · ticket TKT-0412 is past its due date', 'KTC Hub · 3 new bills wait to be checked', 'KTC Hub · a new bill waits to be checked']), pushes.map(function (p) { return p.title; }));
  check('never what was typed, never a customer, never an amount', j(pushes).indexOf('blue rolls') < 0 && j(pushes).indexOf('Test Customer') < 0 && !/\$/.test(j(pushes)));
  check('each one is written in the history and opens its record', pushes.every(function (p) { var l = PA.alertLines(p, [SAM], [], DANA, T0, 'x')[0]; return l && PA.alertOpens(l.data.url) === l.data.url && l.data.url !== '/'; }) && PA.alertSubject(PA.billsPush(2)) === 'BILLS:check' && PA.alertSubject(pushes[2]) === 'TKT:' + TKT);
  var pp = PA.passedPush({ kind: 'wire_sign_1', title: 'KTC Hub · wire WP-0037 waits', body: 'Open it to sign.', url: '/?wire=' + WIRE, id: WIRE });
  check('passed on: the same alert, and it says that nobody opened it in 2 hours', pp.title === 'KTC Hub · wire WP-0037 waits' && pp.body.indexOf('Nobody opened this alert in 2 hours. ') === 0 && PA.alertSubject(pp) === 'WIRE:' + WIRE && PA.alertLines(pp, [BOSS], [], null, T0, 'x')[0].data.via === 'passed');
  check('the older alerts are written down exactly as before (no new field)', PA.alertLines(PA.ticketPush('reply', ticket(), 'Dana'), [SAM], [], DANA, T0, 'x')[0].data.via === undefined);

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n2. The alerts that ring today');
  // each road once on a fresh Hub; answers who was rung
  var roads = {
    assigned: async function (db, t) { db.tables.tickets = [ticket(t)]; var r = await RS.ringTicketEvent(db, DANA, TKT, 'assigned', ENV, NOW); return rangTo(db) + (r.note ? '(' + r.note + ')' : ''); },
    reply: async function (db, t) { db.tables.tickets = [ticket(t)]; db.tables.ticket_comments = [{ id: 'k1', ticket_id: TKT, comment_text: TYPED, created_by: LEE, created_at: iso(NOW - MIN), is_system: false }]; var r = await RS.ringTicketEvent(db, LEE, TKT, 'reply', ENV, NOW); return rangTo(db) + (r.note ? '(' + r.note + ')' : ''); },
    wire1: async function (db) { db.tables.wire_packages = [wire()]; var r = await RS.ringWireSigners(db, wire(), 1, KIM, ENV, NOW); return rangTo(db) + (r.note ? '(' + r.note + ')' : ''); },
    wire2: async function (db) { var w = wire({ signoff1_by: SAM, signoff1_at: iso(NOW) }); db.tables.wire_packages = [w]; var r = await RS.ringWireSigners(db, w, 2, SAM, ENV, NOW); return rangTo(db) + (r.note ? '(' + r.note + ')' : ''); },
  };
  var LIVE = { assigned: 'Lee', reply: 'Dana', wire1: 'Boss,Lee,Rex,Sam', wire2: 'Boss,Lee,Rex' };
  var states = {
    'nothing saved': function () { return hub(); },
    'the tables are not there': function () { return hub({ missing: true }); },
    'the rules cannot be read': function () { var d = hub(); rule(d, 'wire_sign_1', { people: [LEE] }); rule(d, 'ticket_reply', { people: [KIM], is_on: false }); d.failOn['hub_alert_rules_now:select'] = true; return d; },
    'lists on which nobody is left': function () { var d = hub(); ['wire_sign_1', 'wire_sign_2'].forEach(function (k) { rule(d, k, { people: [GONE, DANA] }); }); ['ticket_assigned', 'ticket_reply'].forEach(function (k) { rule(d, k, { people: [GONE] }); }); return d; },
  };
  for (var sname in states) {
    var got = {}; for (var rk in roads) { got[rk] = await roads[rk](states[sname]()); }
    check(sname + ': all four go to the same people as on live today', j(got) === j(LIVE), got);
  }
  var d1 = hub(); rule(d1, 'wire_sign_1', { people: [LEE] });
  check('a list for the 1st signature: only Lee', await roads.wire1(d1) === 'Lee', rangTo(d1));
  d1 = hub(); rule(d1, 'wire_sign_2', { people: [SAM, LEE] });
  check('the 2nd signature: Sam signed first, so of Sam and Lee only Lee', await roads.wire2(d1) === 'Lee', rangTo(d1));
  d1 = hub(); rule(d1, 'wire_sign_1', { people: [DANA, LEE] });
  check('a person who may not sign any more is skipped, the other one gets it', await roads.wire1(d1) === 'Lee');
  d1 = hub(); rule(d1, 'ticket_assigned', { people: [KIM, LEE, DANA, PAT] });
  check('a ticket given to Lee, with Kim added: both; not Dana (she gave it), not Pat (Tickets is off for Pat)', await roads.assigned(d1) === 'Kim,Lee', rangTo(d1));
  var texts = {}; rang(d1).forEach(function (e) { texts[NAMES[e.person_id]] = e.data; });
  check('Lee reads "is assigned to you", Kim reads who it was given to', /is assigned to you by Dana$/.test(texts.Lee.title) && /was given to Lee by Dana$/.test(texts.Kim.title) && texts.Kim.via === 'copy' && texts.Lee.via === undefined, texts);
  d1 = hub(); rule(d1, 'ticket_reply', { people: [KIM] });
  check('a reply: the people on the ticket and Kim', await roads.reply(d1) === 'Dana,Kim' && j(rang(d1)).indexOf('blue rolls') < 0);
  d1 = hub(); rule(d1, 'ticket_reply', { people: [KIM] });
  check('a private ticket alerts nobody, added names included', await roads.reply(d1, { is_private: true }) === '(nobody)');
  d1 = hub(); rule(d1, 'ticket_assigned', { people: [KIM] });
  check('a confidential ticket: only its own people', await roads.assigned(d1, { is_confidential: true }) === 'Lee');
  var offs = {}; for (var ok2 in roads) { var dz = hub(); ['wire_sign_1', 'wire_sign_2', 'ticket_assigned', 'ticket_reply'].forEach(function (k) { rule(dz, k, { is_on: false }); }); offs[ok2] = await roads[ok2](dz); }
  check('OFF: nobody is rung, and the reason is written in the answer', Object.keys(offs).every(function (k) { return offs[k] === '(off)'; }), offs);
  d1 = hub(); d1.failOn['module_permissions:select'] = true; rule(d1, 'ticket_reply', { people: [KIM] });
  check('who may get it cannot be read: the ticket still rings its own people', await roads.reply(d1) === 'Dana');

  console.log('\n   Ask Max (the route)');
  var askSrc = rd('src/app/api/accounting/preload-invoices/ask/route.js');
  var iFn = askSrc.indexOf('async function ring(db, userIds, alert, push, asker) {'); var fnText = askSrc.slice(iFn, askSrc.indexOf('\n}\n', iFn) + 3);
  var makeRing = new Function('alertPeople', 'ringPeople', 'rows', 'return ' + fnText);
  var askRing = async function (db, push, who) {
    var bell = []; var phones = [];
    var bdb = { from: function (t) { if (t !== 'notifications') { return db.from(t); } return { insert: function (l) { [].concat(l).forEach(function (x) { bell.push(x.user_id); }); var a = { select: function () { return a; }, then: function (y, n) { return Promise.resolve({ data: [].concat(l), error: null }).then(y, n); } }; return a; } }; } };
    await makeRing(AS.alertPeople, async function (x, ids) { phones = ids; }, function (r) { return r && r.data; })(bdb, who, { title: 'x', body: 'y' }, push, DANA);
    var n = function (l) { return l.map(nm).sort().join(','); };
    return n(bell) + ' | ' + n(phones);
  };
  var ownersNow = [BOSS, REX];
  check('nothing saved: the owners get the bell and the phone, as today', await askRing(hub(), { kind: 'preload_ask' }, ownersNow) === 'Boss,Rex | Boss,Rex', await askRing(hub(), { kind: 'preload_ask' }, ownersNow));
  d1 = hub(); rule(d1, 'preload_ask', { people: [BOSS, KIM] });
  check('a list with Boss and Kim: Kim cannot open invoices, so only Boss', await askRing(d1, { kind: 'preload_ask' }, ownersNow) === 'Boss | Boss');
  d1 = hub(); rule(d1, 'preload_ask', { is_on: false });
  check('OFF: no bell and no phone; and the ANSWER to a question is never touched by this', await askRing(d1, { kind: 'preload_ask' }, ownersNow) === ' | ' && await askRing(d1, { kind: 'preload_answer' }, [DANA]) === 'Dana | Dana');
  check('the route hands over who asked (v55.83-AJA: and who answered, for the ticks); the list of people is still only for the question', askSrc.indexOf('askPush(draft, askerName), actor);') > 0 && askSrc.indexOf('answerPush(draft, body.answer), actor);') > 0 && askSrc.indexOf("push && push.kind === 'preload_ask' ? (await alertPeople(") > 0);

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n3. Saving');
  var sdb = hub();
  var v = await AS.rulesView(sdb);
  var row = function (view, k) { return view.rows.filter(function (r) { return r.kind === k; })[0]; };
  check('nothing saved: the screen shows the people the Hub picks today', v.ok && j(row(v, 'wire_sign_1').today.map(nm).sort()) === j(['Boss', 'Lee', 'Rex', 'Sam']) && row(v, 'wire_sign_1').people === null && j(row(v, 'preload_ask').today.map(nm).sort()) === j(['Boss', 'Rex']) && row(v, 'bill_check').on === false && row(v, 'ticket_late').on === false);
  check('who can be picked: signers for a wire, invoice people for Ask Max, bill people for bills; not the accountant, nobody who left', j(row(v, 'wire_sign_1').may.map(nm).sort()) === j(['Boss', 'Lee', 'Rex', 'Sam']) && j(row(v, 'preload_ask').may.map(nm).sort()) === j(['Boss', 'Dana', 'Rex']) && j(row(v, 'bill_check').may.map(nm).sort()) === j(['Boss', 'Kim', 'Rex']) && row(v, 'ticket_reply').may.indexOf(PAT) < 0 && row(v, 'ticket_reply').may.indexOf(GONE) < 0 && row(v, 'ticket_reply').may.indexOf(BOOKS) < 0, v.rows.map(function (r) { return r.kind + ': ' + r.may.map(nm).join(); }));
  var s1 = await AS.saveRule(sdb, BOSS, { kind: 'wire_sign_1', on: true, people: [LEE], next: [BOSS], was: 0 }, T0);
  check('saved as one new line, by whom', s1.ok && sdb.tables.hub_alert_rules.length === 1 && sdb.tables.hub_alert_rules[0].changed_by === BOSS && sdb.tables.hub_alert_rules[0].replaces === 0);
  var s2 = await AS.saveRule(sdb, BOSS, { kind: 'wire_sign_1', on: true, people: [SAM], next: [], was: 0 }, T0);
  check('a second window that still shows the old row is told to look again', !s2.ok && s2.status === 409 && s2.stale === true && sdb.tables.hub_alert_rules.length === 1);
  var odd = ['task_lost', 'WIRE_SIGN_1', 'wire_sign_1 ', 'constructor', '', null, undefined, 7, ['wire_sign_1'], { kind: 'wire_sign_1' }]; var oddDb = hub(); oddDb.calls = []; var oddGot = [];
  for (var od = 0; od < odd.length; od++) { oddGot.push(await AS.saveRule(oddDb, BOSS, { kind: odd[od], on: true, people: [KIM], next: [], was: 0 }, T0)); }
  check('an alert the Hub does not have cannot be saved (' + odd.length + ' kinds of name): refused before anything is read', oddGot.every(function (x) { return x.ok === false && x.status === 400 && /not one of the alerts/.test(x.error); }) && !oddDb.calls.length && !oddDb.tables.hub_alert_rules.length, oddGot);
  var laterDb = hub(); rule(laterDb, 'task_lost', { people: [KIM], next_people: [BOSS] }); var laterView = await AS.rulesView(laterDb); var laterCh = await AS.ruleChanges(laterDb); var laterRules = await AS.readRules(laterDb);
  check('a line of an alert the Hub does not have, already in the table: passed over everywhere (rules, screen, list of changes, job)', laterRules.known && j(laterRules.rules) === '{}' && laterView.rows.length === 25 && laterView.rows.every(function (x) { return !x.saved; }) && laterCh.ok && !laterCh.list.length && (rule(laterDb, 'my_items', { is_on: false }), (await AWALL.watchAlerts(laterDb, ENV, T0)).note === '') && await roads.wire1(laterDb) === LIVE.wire1, [laterRules, laterCh]);
  var raceDb = hub(); var both = await Promise.all([AS.saveRule(raceDb, BOSS, { kind: 'wire_sign_1', on: true, people: [LEE], next: [], was: 0 }, T0), AS.saveRule(raceDb, BOSS, { kind: 'wire_sign_1', on: true, people: [SAM], next: [], was: 0 }, T0)]);
  check('two windows in the same moment: one is saved, one is told', both.filter(function (x) { return x.ok; }).length === 1 && both.filter(function (x) { return x.stale; }).length === 1 && raceDb.tables.hub_alert_rules.length === 1);
  s2 = await AS.saveRule(sdb, BOSS, { kind: 'wire_sign_1', on: true, people: [LEE, DANA], next: [], was: s1.id }, T0);
  check('a person who may not sign cannot be put on a wire list', !s2.ok && s2.status === 400 && /may sign wires/.test(s2.error) && sdb.tables.hub_alert_rules.length === 1, s2);
  s2 = await AS.saveRule(sdb, BOSS, { kind: 'wire_sign_1', on: true, people: [LEE], next: [DANA], was: s1.id }, T0);
  check('nor as the next one', !s2.ok && s2.status === 400);
  s2 = await AS.saveRule(sdb, BOSS, { kind: 'wire_sign_1', on: false, people: [LEE], next: [BOSS], was: s1.id }, T0);
  check('OFF: a second line, the first one stays as it was', s2.ok && sdb.tables.hub_alert_rules.length === 2 && sdb.tables.hub_alert_rules[0].is_on === true && Number(sdb.tables.hub_alert_rules[1].replaces) === s1.id);
  check('nothing was ever changed or deleted', sdb.forbidden.length === 0 && raceDb.forbidden.length === 0);
  var ch = await AS.ruleChanges(sdb);
  check('the list of changes, newest first, with names', ch.ok && ch.list.length === 2 && /switched OFF/.test(ch.list[0].words) && ch.list[1].words === 'list: Lee · after 2 hours it goes to Boss' && ch.list[0].by === 'Boss', ch);
  sdb.failOn['hub_alert_rules_now:select'] = true;
  s2 = await AS.saveRule(sdb, BOSS, { kind: 'wire_sign_1', on: true, people: [LEE], next: [], was: s1.id }, T0);
  check('the saved rule cannot be read: nothing is saved', !s2.ok && s2.status === 503 && sdb.tables.hub_alert_rules.length === 2);
  var wdb = hub(); rule(wdb, 'wire_sign_1', { people: [GONE] }); rule(wdb, 'wire_sign_2', { people: [LEE] }); rule(wdb, 'bill_check', { people: [DANA] });
  v = await AS.rulesView(wdb);
  check('the screen is told: nobody left on the list; one signer only; nobody left for bills; and who is skipped', row(v, 'wire_sign_1').warn === 'nobody_today' && row(v, 'wire_sign_2').warn === 'one_signer' && row(v, 'bill_check').warn === 'nobody_owner' && j(row(v, 'wire_sign_1').cannot) === j([GONE]) && v.gone[GONE] === 'Left');
  s2 = await AS.saveRule(wdb, BOSS, { kind: 'wire_sign_1', on: true, people: [GONE, LEE], next: [], was: row(v, 'wire_sign_1').id }, T0);
  check('a name that was already there may stay while another one is added', s2.ok);

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n4. The 10-minute job');
  var quiet = hub(); rule(quiet, 'my_items', { is_on: false }); quiet.calls = []; // v55.83-AMQ: with the one alert of the morning OFF, the daily alerts of before
  var w0 = await AWALL.watchAlerts(quiet, ENV, T0);
  check('nothing else saved, in the morning: the rules, the tickets and people of the daily lists (AJG), the people and devices of the set-up reminder (AKN), the open conversations (AKO), what rang of the two lists (AKZ), the people of the morning reminder (ALI), the owner\'s own alerts, who has the job of the two lists, and it stops', w0.note === '' && quiet.calls.map(function (c) { return c.table + ' ' + c.lim; }).join() === 'hub_alert_rules_now 50,tickets 1000,tickets 1000,users 500,users 500,hub_push_subscriptions 2000,hub_chats 500,hub_alert_marks 2,users 500,hub_own_alerts_now 40,app_settings 1' && !quiet.writes.length, quiet.calls);
  quiet.calls = []; w0 = await AWALL.watchAlerts(quiet, ENV, T0 + 3 * HOUR);
  check('nothing saved, in the afternoon: three small reads (AKO: + the open conversations) and it stops', w0.note === '' && quiet.calls.map(function (c) { return c.table + ' ' + c.lim; }).join() === 'hub_alert_rules_now 50,hub_chats 500,hub_own_alerts_now 40' && !quiet.writes.length, quiet.calls);
  check('no tables: it stops the same way', (await AW.watchAlerts(hub({ missing: true }), ENV, T0)).note === 'not_ready');
  // Dana's question to Boss was rung at T0 - 2h05; nobody opened it; Rex is next
  var passHub = function (agoMin, o) {
    var d = hub(); NOW = T0 - agoMin * MIN; o = o || {};
    d.tables.wire_packages = [wire(o.wire)]; rule(d, 'wire_sign_1', Object.assign({ people: [SAM], next_people: [BOSS] }, o.rule));
    return RS.ringWireSigners(d, wire(), 1, KIM, ENV, NOW).then(function () { NOW = T0; return d; });
  };
  var pd = await passHub(125);
  sent = [];
  var pr = await AW.watchAlerts(pd, ENV, T0);
  var passed = rang(pd).filter(function (e) { return e.data.via === 'passed'; });
  check('nobody opened it in 2 hours: it goes to the next person, once, and says so', pr.passed === 1 && passed.length === 1 && passed[0].person_id === BOSS && /^Nobody opened this alert in 2 hours\./.test(passed[0].data.body) && passed[0].data.url === '/?wire=' + WIRE && sent.length === 1, [pr, passed]);
  NOW = T0 + 10 * MIN; pr = await AW.watchAlerts(pd, ENV, NOW); NOW = T0 + 5 * HOUR; var pr2 = await AW.watchAlerts(pd, ENV, NOW); NOW = T0;
  check('ten minutes later, and five hours later: not again', pr.passed === 0 && pr2.passed === 0 && rang(pd).length === 2);
  pd = await passHub(125); var two = await Promise.all([AW.watchAlerts(pd, ENV, T0), AW.watchAlerts(pd, ENV, T0)]);
  check('two jobs in the same moment: it rings once', two[0].passed + two[1].passed === 1 && rang(pd).length === 2);
  // at night no phone rings: what waits then goes out at 8 AM
  var nd = hub(); var nine = Date.parse('2026-12-17T02:05:00Z'); NOW = nine; nd.tables.wire_packages = [wire({ updated_at: iso(nine) })]; rule(nd, 'wire_sign_1', { people: [SAM], next_people: [BOSS] }); await RS.ringWireSigners(nd, wire(), 1, KIM, ENV, NOW);
  NOW = nine + 125 * MIN; var n1 = await AW.watchAlerts(nd, ENV, NOW); NOW = Date.parse('2026-12-17T13:04:00Z'); var n2 = await AW.watchAlerts(nd, ENV, NOW); NOW = T0;
  check('rung at 9:05 PM, nobody opened it: nothing at 11:10 PM, the next person at 8 AM', n1.passed === 0 && n1.note === 'night' && n2.passed === 1 && rangTo(nd) === 'Boss,Sam', [n1, n2, rangTo(nd)]);
  pd = await passHub(110);
  check('110 minutes: not yet', (await AW.watchAlerts(pd, ENV, T0)).passed === 0);
  pd = await passHub(125); pd.tables.hub_loop_events.push({ id: ++pd.ids.ev, subject: 'WIRE:' + WIRE, kind: 'opened', person_id: SAM, data: {}, at: iso(T0 - HOUR) });
  check('it was opened: not passed on', (await AW.watchAlerts(pd, ENV, T0)).passed === 0);
  pd = await passHub(125); pd.tables.wire_packages = [wire({ signoff1_by: LEE, signoff1_at: iso(T0 - HOUR), updated_at: iso(T0 - HOUR) })];
  check('it was signed without opening the alert: not passed on', (await AW.watchAlerts(pd, ENV, T0)).passed === 0);
  pd = await passHub(125, { rule: { next_since: iso(T0 - HOUR) } });
  check('"next" was chosen after the alert rang: old alerts are left alone', (await AW.watchAlerts(pd, ENV, T0)).passed === 0);
  pd = await passHub(125, { rule: { next_people: [DANA, SAM] } });
  check('the next person may not sign, or had it already: nobody, and nothing is written down as done', (await AW.watchAlerts(pd, ENV, T0)).passed === 0 && pd.tables.hub_alert_marks.length === 0);
  pd = await passHub(25 * 60);
  check('older than a day: not any more', (await AW.watchAlerts(pd, ENV, T0)).passed === 0);
  // the 2nd signature: the next person is the one who signed first
  var p2 = hub(); rule(p2, 'wire_sign_2', { people: [LEE], next_people: [SAM, REX] }); NOW = T0 - 125 * MIN; var wx = wire({ signoff1_by: SAM, signoff1_at: iso(NOW), updated_at: iso(NOW) }); p2.tables.wire_packages = [wx]; await RS.ringWireSigners(p2, wx, 2, SAM, ENV, NOW); NOW = T0;
  await AW.watchAlerts(p2, ENV, T0);
  check('the 2nd signature is never passed on to the first signer', rang(p2).filter(function (e) { return e.data.via === 'passed'; }).map(function (e) { return NAMES[e.person_id]; }).join() === 'Rex', rang(p2));
  // Ask Max
  var askHub = async function (o) { var d = hub(); rule(d, 'preload_ask', { people: [BOSS], next_people: [REX, DANA] }); d.tables.preload_invoice_asks_1 = [Object.assign({ id: 1, order_id: 9001, asked_by: DANA, asked_at: iso(T0 - 126 * MIN), answer: null, closed_at: null }, o)];
    NOW = T0 - 125 * MIN; await require('../src/lib/phone-alerts-server').ringPeople(d, [BOSS], { kind: 'preload_ask', id: 9001, title: 'KTC Hub · Dana asks about invoice TEST 9001', body: 'Open it to answer.', url: '/?ask=9001', tag: 'x' }, ENV, {}); NOW = T0; await AW.watchAlerts(d, ENV, T0); return d; };
  var a1 = await askHub(); var a2 = await askHub({ answer: 'looks_good', answered_at: iso(T0 - HOUR) });
  check('a question to Max: passed on to Rex, not back to Dana who asked it; an answered one to nobody', rangTo(a1) === 'Boss,Rex' && rangTo(a2) === 'Boss');
  // tickets
  var tk = async function (t, comments, r) { var d = hub(); rule(d, 'ticket_assigned', Object.assign({ next_people: [KIM] }, r)); d.tables.tickets = [ticket(Object.assign({ created_at: iso(T0 - 126 * MIN) }, t))]; NOW = T0 - 125 * MIN; await RS.ringTicketEvent(d, DANA, TKT, 'assigned', ENV, NOW); NOW = T0; d.tables.ticket_comments = comments || []; await AW.watchAlerts(d, ENV, T0); return d; };
  var t1 = await tk();
  check('a ticket given to Lee: after 2 hours Kim is told that it was given to Lee (not "assigned to you")', rangTo(t1) === 'Kim,Lee' && /was given to Lee by Dana$/.test(rang(t1)[1].data.title), rang(t1).map(function (e) { return e.data.title; }));
  check('Lee wrote on it without opening the alert: not passed on', rangTo(await tk({}, [{ id: 'k', ticket_id: TKT, created_by: LEE, created_at: iso(T0 - HOUR), is_system: false }])) === 'Lee');
  check('closed, or confidential: not passed on', rangTo(await tk({ is_confidential: true })) === 'Lee' && await (async function () { var d = hub(); rule(d, 'ticket_assigned', { next_people: [KIM] }); d.tables.tickets = [ticket({ created_at: iso(T0 - 126 * MIN) })]; NOW = T0 - 125 * MIN; await RS.ringTicketEvent(d, DANA, TKT, 'assigned', ENV, NOW); NOW = T0; d.tables.tickets[0].status = 'Closed'; await AW.watchAlerts(d, ENV, T0); return rangTo(d) === 'Lee'; })());

  console.log('\n   New bills');
  var bill = function (n, ago, o) { return Object.assign({ id: '20000000-0000-4000-8000-0000000000' + (10 + n), created_by: DANA, created_at: iso(T0 - ago), record_status: 'active', validation_status: 'pending', disputed: false }, o || {}); };
  var bd = hub(); rule(bd, 'bill_check', { people: [KIM], on_since: iso(T0 - 3 * HOUR) });
  bd.tables.vendor_bills = [bill(1, 4 * HOUR), bill(2, 2 * HOUR), bill(3, HOUR), bill(4, HOUR, { validation_status: 'validated' }), bill(5, HOUR, { record_status: 'void' }), bill(6, HOUR, { disputed: true }), bill(7, 10000)];
  var b1 = await AW.watchAlerts(bd, ENV, T0);
  check('two new bills in one alert to Kim: not the old one, the checked one, the void one, the disputed one, nor the one saved this second', b1.bills === 2 && rangTo(bd) === 'Kim' && rang(bd)[0].data.title === 'KTC Hub · 2 new bills wait to be checked', [b1, rang(bd)]);
  bd.tables.vendor_bills.push(bill(8, -5 * MIN)); NOW = T0 + 30 * MIN; var b2 = await AW.watchAlerts(bd, ENV, NOW); NOW = T0 + 125 * MIN; var b3 = await AW.watchAlerts(bd, ENV, NOW); NOW = T0;
  check('half an hour later: quiet (one alert in 2 hours at most); after 2 hours the two that came since, the last-second one included', b2.bills === 0 && b3.bills === 2 && rang(bd).length === 2, [b2, b3]);
  bd = hub(); rule(bd, 'bill_check', { people: [KIM] }); bd.tables.vendor_bills = [bill(1, HOUR)]; var night = Date.parse('2026-12-17T03:00:00Z');
  NOW = night; var b4 = await AW.watchAlerts(bd, ENV, night); NOW = Date.parse('2026-12-17T13:05:00Z'); var b5 = await AW.watchAlerts(bd, ENV, NOW); NOW = T0;
  check('at 10 PM: nothing; at 8:05 AM: it rings', b4.bills === 0 && b5.bills === 1);
  bd = hub(); rule(bd, 'bill_check', { people: [KIM, REX] }); bd.tables.vendor_bills = [bill(1, HOUR, { created_by: KIM })]; await AW.watchAlerts(bd, ENV, T0);
  check('the person who typed the bill is not told about their own bill when somebody else is on the list', rangTo(bd) === 'Rex');
  bd = hub(); rule(bd, 'bill_check', { people: [GONE] }); bd.tables.vendor_bills = [bill(1, HOUR)]; await AW.watchAlerts(bd, ENV, T0);
  check('nobody left on the list: the owner is told', rangTo(bd) === 'Boss');
  bd = hub(); rule(bd, 'bill_check', { is_on: false, people: [KIM] }); bd.tables.vendor_bills = [bill(1, HOUR)]; await AW.watchAlerts(bd, ENV, T0);
  check('OFF: nothing', rang(bd).length === 0);

  var bp = async function (o, unreadable) { var d = hub(); rule(d, 'bill_check', { people: [KIM], next_people: [REX], on_since: iso(T0 - DAY), next_since: iso(T0 - DAY) }); d.tables.vendor_bills = [bill(1, 4 * HOUR)];
    NOW = T0 - 125 * MIN; await AW.watchAlerts(d, ENV, NOW); NOW = T0; Object.assign(d.tables.vendor_bills[0], o || {}); if (unreadable) { var f = d.from; d.from = function (x) { if (x === 'vendor_bills') { throw new Error('not now'); } return f(x); }; } await AW.watchAlerts(d, ENV, T0); return rangTo(d); };
  var bps = [await bp(), await bp({ validation_status: 'validated' }), await bp({ disputed: true }), await bp({}, true)];
  check('nobody opened the alert about the bills: the next person hears it only while a bill still waits', bps[0] === 'Kim,Rex' && bps[1] === 'Kim' && bps[2] === 'Kim' && bps[3] === 'Kim', bps);

  console.log('\n   Late tickets');
  var ld = hub(); rule(ld, 'ticket_late', { people: [REX], on_since: iso(T0 - 3 * DAY) });
  ld.tables.tickets = [ticket({ due_date: '2026-12-15' }), ticket({ id: TKT2, ticket_number: 'TKT-0413', due_date: '2026-12-01' }), ticket({ id: uid('5'), due_date: '2026-12-15', is_private: true }), ticket({ id: uid('6'), due_date: '2026-12-16' })];
  var l1 = await AW.watchAlerts(ld, ENV, T0); NOW = T0 + DAY / 8; var l2 = await AW.watchAlerts(ld, ENV, NOW); NOW = T0;
  check('one ticket went past its date: Lee (has it) and Rex (added), once; not the old one, the private one, nor the one due today', l1.late === 1 && l2.late === 0 && rangTo(ld) === 'Lee,Rex' && rang(ld)[0].data.title === 'KTC Hub · ticket TKT-0412 is past its due date', [l1, l2, rang(ld)]);
  ld.tables.tickets[0].due_date = '2026-12-16'; NOW = T0 + DAY; var l3 = await AW.watchAlerts(ld, ENV, NOW); NOW = T0;
  check('a new due date that passes rings again (with the one that was due that day)', l3.late === 2);
  ld = hub(); rule(ld, 'ticket_late', { people: null }); ld.tables.tickets = [ticket({ due_date: '2026-12-15', assigned_to: GONE })]; await AW.watchAlerts(ld, ENV, T0);
  // v55.83-AJK (Max 24 Dec 2026: "I should only get the tickets that I've been assigned to ... not the ones I open"): the person who
  // opened it is no longer told in their place; the names added on the row still are
  var goneNobody = rangTo(ld);
  ld = hub(); rule(ld, 'ticket_late', { people: [REX] }); ld.tables.tickets = [ticket({ due_date: '2026-12-15', assigned_to: GONE })]; await AW.watchAlerts(ld, ENV, T0);
  check('the person who has it left: the one who opened it is not told in their place, the added names are', goneNobody === '' && rangTo(ld) === 'Rex', [goneNobody, rangTo(ld)]);
  ld = hub(); rule(ld, 'ticket_late', { people: [REX] }); ld.tables.tickets = [ticket({ due_date: '2026-12-15', is_confidential: true })]; await AW.watchAlerts(ld, ENV, T0);
  check('a confidential ticket: only the person who has it', rangTo(ld) === 'Lee');
  ld = hub(); rule(ld, 'ticket_late', { people: null }); for (var li = 0; li < 27; li++) { ld.tables.tickets.push(ticket({ id: '30000000-0000-4000-8000-0000000000' + (10 + li), due_date: '2026-12-15' })); }
  l1 = await AW.watchAlerts(ld, ENV, T0); l2 = await AW.watchAlerts(ld, ENV, T0 + 10 * MIN);
  check('27 at once: 20 now, the other 7 ten minutes later', l1.late === 20 && l2.late === 7);

  // a slow phone service: nothing new is begun near the end, so nothing is written down as rung that never rang
  var realNow = Date.now; var slow = 0; ld = hub(); rule(ld, 'ticket_late', { people: null }); for (li = 0; li < 5; li++) { ld.tables.tickets.push(ticket({ id: '40000000-0000-4000-8000-0000000000' + (10 + li), due_date: '2026-12-15' })); }
  var realFrom = ld.from; ld.from = function (x) { if (x === 'hub_push_subscriptions') { slow += 10000; } return realFrom(x); }; Date.now = function () { return realNow() + slow; };
  l1 = await AW.watchAlerts(ld, ENV, T0); Date.now = realNow; var marked = ld.tables.hub_alert_marks.length; ld.from = realFrom; l2 = await AW.watchAlerts(ld, ENV, T0 + 10 * MIN);
  check('each ring takes 10 seconds: it stops beginning new ones after 25, and the others ring in the next run', l1.late >= 2 && l1.late < 5 && marked === l1.late && l1.late + l2.late === 5 && rang(ld).length === 5, [l1, marked, l2]);
  check('the job has the time: the route may run 60 seconds, the alerts answer after 45 and begin nothing after 25', AW.WATCH_WAIT_MS === 45000 && AW.WATCH_START_MS === 25000 && /export var maxDuration = 60;/.test(rd('src/app/api/reminders/dispatch/route.js')));

  ld.tables.hub_alert_marks = []; ld.tables.hub_loop_events = [];
  l1 = await AW.watchAlertsSoon(ld, ENV, 0, T0, Date.now() - 26000);
  check('the reminders before it took 26 seconds: the alerts wait for the next run, nothing is written down', l1.note === 'no_time' && !ld.tables.hub_alert_marks.length && !rang(ld).length, l1);
  l1 = await AW.watchAlertsSoon(ld, ENV, 0, T0, Date.now() - 5000);
  check('they took 5 seconds: the alerts are looked at', l1.late === 5 && rang(ld).length === 5, l1);

  console.log('\n   What must not get lost (Codex, 23 Dec)');
  var mins = function (n) { return T0 + n * MIN; };
  var lost = [];
  // the list of phones cannot be read: nothing is written down as rung, and ten minutes later it rings, once
  var lateDb = hub(); rule(lateDb, 'ticket_late', { people: [REX] }); lateDb.tables.tickets = [ticket({ due_date: '2026-12-15' })];
  var billDb = hub(); rule(billDb, 'bill_check', { people: [KIM] }); billDb.tables.vendor_bills = [bill(1, HOUR)];
  var passDb = await passHub(125);
  for (var [ldb, had] of [[lateDb, 0], [billDb, 0], [passDb, 1]]) {
    ldb.failOn['hub_push_subscriptions:select'] = true; NOW = T0; await AW.watchAlerts(ldb, ENV, T0); var after1 = [rang(ldb).length - had, ldb.tables.hub_alert_marks.length];
    delete ldb.failOn['hub_push_subscriptions:select']; NOW = mins(10); await AW.watchAlerts(ldb, ENV, NOW); var after2 = [rang(ldb).length - had > 0, ldb.tables.hub_alert_marks.length]; var rung2 = rang(ldb).length;
    NOW = mins(20); await AW.watchAlerts(ldb, ENV, NOW); NOW = T0; lost.push(j([after1, after2, rang(ldb).length === rung2]));
  }
  check('the list of phones cannot be read: a late ticket, new bills and a passed-on alert are not written down as rung, and ring ten minutes later, once', lost.every(function (x) { return x === '[[0,0],[true,1],true]'; }), lost);
  // more late tickets than one look can take
  var many = hub(); rule(many, 'ticket_late', { people: null }); for (var mt = 0; mt < 201; mt++) { many.tables.tickets.push(ticket({ id: '50000000-0000-4000-8000-000000000' + (100 + mt), ticket_number: 'TKT-' + (1000 + mt), due_date: '2026-12-15' })); }
  var sum = 0; for (mt = 0; mt < 13; mt++) { NOW = mins(10 * mt); sum += (await AW.watchAlerts(many, ENV, NOW)).late; } NOW = T0;
  check('201 tickets late at once: every one of them rings, once', sum === 201 && many.tables.hub_alert_marks.length === 201 && rang(many).length === 201 && rang(many).map(function (e) { return e.subject; }).filter(function (s, i, a) { return a.indexOf(s) === i; }).length === 201, [sum, many.tables.hub_alert_marks.length]);
  // who opened it: only the people that alert rang for
  var ringAt = function (d, id, what, who, minutesAgo, o) { d.tables.hub_loop_events.push(Object.assign({ id: id, subject: 'TKT:' + TKT, kind: 'rang', actor_id: DANA, person_id: who, data: Object.assign({ ring: 'r' + minutesAgo, what: what, title: 'KTC Hub · TKT-0412', body: '', url: '/?tkt=' + TKT }, o), at: iso(T0 - minutesAgo * MIN) })); d.ids.ev = Math.max(d.ids.ev, id); };
  var openAt = function (d, id, who, minutesAgo, ofRing) { d.tables.hub_loop_events.push({ id: id, subject: 'TKT:' + TKT, kind: 'opened', actor_id: who, person_id: who, data: { via: 'hub', rang: ofRing }, at: iso(T0 - minutesAgo * MIN) }); d.ids.ev = Math.max(d.ids.ev, id); };
  var twoReplies = async function (then) { var d = hub(); rule(d, 'ticket_reply', { next_people: [KIM] }); d.tables.tickets = [ticket({ created_at: iso(T0 - DAY), additional_assignees: [SAM] })];
    ringAt(d, 10, 'ticket_reply', SAM, 180); ringAt(d, 11, 'ticket_reply', LEE, 180); openAt(d, 12, LEE, 170, 11); ringAt(d, 13, 'ticket_reply', LEE, 130); if (then) { then(d); } await AW.watchAlerts(d, ENV, T0); return rang(d).filter(function (e) { return e.data.via === 'passed'; }).map(function (e) { return NAMES[e.person_id]; }).join(); };
  var tr3 = [await twoReplies(), await twoReplies(function (d) { openAt(d, 14, SAM, 120, 10); }), await twoReplies(function (d) { openAt(d, 14, LEE, 120, 13); })];
  check('the newest reply rang only for Lee: Sam opening an older alert about that ticket does not count, Lee opening it does', j(tr3) === j(['Kim', 'Kim', '']), tr3);
  // the people of a ticket and the added names: one alert, although it rings in two parts
  var twoParts = async function (who) { var d = hub(); rule(d, 'ticket_assigned', { people: [KIM], next_people: [REX] }); d.tables.tickets = [ticket({ created_at: iso(T0 - 126 * MIN) })]; NOW = T0 - 125 * MIN; await RS.ringTicketEvent(d, DANA, TKT, 'assigned', ENV, NOW); NOW = T0;
    if (who) { d.tables.hub_loop_events.push({ id: ++d.ids.ev, subject: 'TKT:' + TKT, kind: 'opened', person_id: who, data: {}, at: iso(T0 - HOUR) }); } var p0 = await AW.watchAlerts(d, ENV, T0); return p0.passed + ' ' + rangTo(d); };
  var tp = [await twoParts(), await twoParts(LEE), await twoParts(KIM)];
  check('a ticket given to Lee with a copy to Kim: one of them opened it = opened; nobody = passed on to Rex, once', j(tp) === j(['1 Kim,Lee,Rex', '0 Kim,Lee', '0 Kim,Lee']), tp);
  // the ticket got a new due date, or somebody else has it now, after the alert rang
  var moved = async function (o) { var d = hub(); rule(d, 'ticket_late', { people: null, next_people: [KIM], on_since: iso(T0 - 3 * DAY), next_since: iso(T0 - 3 * DAY) }); d.tables.tickets = [ticket({ due_date: '2026-12-15', created_at: iso(T0 - 5 * DAY) })];
    NOW = T0 - 125 * MIN; await AW.watchAlerts(d, ENV, NOW); NOW = T0; Object.assign(d.tables.tickets[0], o || {}); await AW.watchAlerts(d, ENV, T0); return rangTo(d); };
  var mv = [await moved(), await moved({ due_date: '2026-12-20' }), await moved({ due_date: '2026-12-16' }), await moved({ due_date: null }), await tk({ }, [], {}).then(function (d) { return rangTo(d); })];
  check('a late ticket nobody opened goes to Kim; not when its due date was moved to a later day, to today, or taken off', j(mv) === j(['Kim,Lee', 'Lee', 'Lee', 'Lee', 'Kim,Lee']), mv);
  var other = hub(); rule(other, 'ticket_assigned', { next_people: [KIM] }); other.tables.tickets = [ticket({ created_at: iso(T0 - 126 * MIN) })]; NOW = T0 - 125 * MIN; await RS.ringTicketEvent(other, DANA, TKT, 'assigned', ENV, NOW); NOW = T0; other.tables.tickets[0].assigned_to = SAM; await AW.watchAlerts(other, ENV, T0);
  check('the ticket was given to somebody else since: the old alert is not passed on', rangTo(other) === 'Lee');

  // an ordinary exchange on a ticket: each alert waits for its own answer
  var talk = async function (then) { var d = hub(); rule(d, 'ticket_reply', { next_people: [KIM] }); d.tables.tickets = [ticket({ created_at: iso(T0 - DAY) })];
    ringAt(d, 20, 'ticket_reply', LEE, 180); d.tables.ticket_comments.push({ id: 'k1', ticket_id: TKT, created_by: LEE, created_at: iso(T0 - 130 * MIN), is_system: false }); ringAt(d, 21, 'ticket_reply', DANA, 129, { url: '/?tkt=' + TKT }); d.tables.hub_loop_events[1].actor_id = LEE;
    if (then) { then(d); } await AW.watchAlerts(d, ENV, T0); return rang(d).filter(function (e) { return e.data.via === 'passed'; }).map(function (e) { return NAMES[e.person_id]; }).join(); };
  var tk4 = [await talk(), await talk(function (d) { d.tables.ticket_comments.push({ id: 'k2', ticket_id: TKT, created_by: DANA, created_at: iso(T0 - HOUR), is_system: false }); }), await talk(function (d) { d.failOn['ticket_comments:select'] = true; })];
  check('Lee answered Dana on the ticket, Dana never opened that answer: after 2 hours Kim hears of it; not when Dana wrote back, nor when that cannot be read', j(tk4) === j(['Kim', '', '']), tk4);
  var onward = hub(); rule(onward, 'ticket_assigned', { next_people: [KIM] }); onward.tables.tickets = [ticket({ created_at: iso(T0 - DAY), assigned_to: SAM })];
  ringAt(onward, 30, 'ticket_assigned', LEE, 180); onward.tables.ticket_comments.push({ id: 'k3', ticket_id: TKT, created_by: LEE, created_at: iso(T0 - 126 * MIN), is_system: true }); ringAt(onward, 31, 'ticket_assigned', SAM, 125); onward.tables.hub_loop_events[1].actor_id = LEE; await AW.watchAlerts(onward, ENV, T0);
  check('Lee gave the ticket on to Sam, and Sam never opened it: Kim hears of it', rang(onward).filter(function (e) { return e.data.via === 'passed'; }).map(function (e) { return NAMES[e.person_id]; }).join() === 'Kim');
  // late tickets whose people have all left the company
  var gone = hub(); rule(gone, 'ticket_late', { people: null, on_since: iso(T0 - 9 * DAY) }); for (mt = 0; mt < 65; mt++) { gone.tables.tickets.push(ticket({ id: '51000000-0000-4000-8000-000000000' + (100 + mt), due_date: '2026-12-15', assigned_to: GONE, created_by: GONE })); }
  gone.tables.tickets.push(ticket({ due_date: '2026-12-10' })); await AW.watchAlerts(gone, ENV, T0);
  check('65 late tickets with nobody left to ring do not keep the ticket of Lee from ringing', rangTo(gone) === 'Lee' && gone.tables.hub_alert_marks.length === 1, [rangTo(gone)]);

  console.log('\n   The reminders come first');
  var bdb = hub(); rule(bdb, 'bill_check', { people: [KIM] }); bdb.tables.vendor_bills = [bill(1, HOUR)]; bdb.from = function () { throw new Error('the database is down'); };
  var wd = await AW.watchAlertsSoon(bdb, ENV, 200, T0);
  check('the database is down: an answer, never a fault', wd && wd.passed === 0 && wd.bills === 0);
  var hang = { from: function () { var a = {}; ['select', 'eq', 'limit', 'in', 'gte', 'order'].forEach(function (k) { a[k] = function () { return a; }; }); a.then = function () { return new Promise(function () { }); }; return a; } };
  wd = await AW.watchAlertsSoon(hang, ENV, 60, T0);
  check('the database never answers: it stops waiting', wd.note === 'slow');
  var disp = rd('src/app/api/reminders/dispatch/route.js'); var iGet = disp.indexOf('export async function GET(req) {'); var getText = disp.slice(iGet, disp.indexOf('\n}\n', iGet));
  check('the job: reminders first, then the alerts, only on the timer\'s own call, never on a person\'s', getText.indexOf('var began = Date.now();') > 0 && getText.indexOf('var began = Date.now();') < getText.indexOf('await runDispatch()') && getText.indexOf('if (isCronCall(req, process.env)) { summary.alerts = await lookAtAlerts(began); }') > getText.indexOf('await runDispatch()') && disp.slice(disp.indexOf('export async function POST(')).indexOf('lookAtAlerts') < 0);
  check('what goes wrong there is caught before it reaches the reminders', /async function lookAtAlerts\(began\) \{\n  try \{[\s\S]{0,400}\} catch \(e\) \{ return \{ ok: false, note: 'error' \}; \}\n\}/.test(disp));

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n5. The one door');
  check('Boss, named in hub_owner: yes', (await AS.ownerCheck(hub(), BOSS)).ok === true);
  var no = [];
  no.push((await AS.ownerCheck(hub(), REX)).why); no.push((await AS.ownerCheck(hub(), DANA)).why); no.push((await AS.ownerCheck(hub(), '')).why);
  var e1 = hub(); e1.tables.hub_owner = []; no.push((await AS.ownerCheck(e1, BOSS)).why);
  var e2 = hub(); e2.tables.hub_owner = [{ person_id: BOSS }, { person_id: REX }]; no.push((await AS.ownerCheck(e2, BOSS)).why);
  var e3 = hub(); e3.tables.users[0].role = 'admin'; no.push((await AS.ownerCheck(e3, BOSS)).why);
  var e4 = hub(); e4.tables.users[0].active = false; no.push((await AS.ownerCheck(e4, BOSS)).why);
  no.push((await AS.ownerCheck(hub({ missing: true }), BOSS)).why);
  var e5 = hub(); e5.failOn['hub_owner:select'] = true; no.push((await AS.ownerCheck(e5, BOSS)).why);
  var e6 = hub(); e6.failOn['users:select'] = true; no.push((await AS.ownerCheck(e6, BOSS)).why);
  check('no: the other super admin, a team member, nobody; an empty table; two names in it; the owner no longer super admin, no longer active; no table; not readable (twice)', j(no) === j(['not_owner', 'not_owner', 'not_owner', 'not_owner', 'not_owner', 'not_owner', 'not_owner', 'not_ready', 'read', 'read']), no);

  var guardPath = require.resolve('../src/lib/route-guards'); var WHO = null;
  require.cache[guardPath] = { id: guardPath, filename: guardPath, loaded: true, exports: {
    requireSignedIn: async function () { return WHO || { error: 'Sign in first.', status: 401 }; },
    guardFail: function (g2) { return Response.json({ ok: false, error: g2.error }, { status: g2.status || 401 }); } } };
  var ROUTE = require('../src/app/api/alerts-messages/route.js');
  var post = async function (body) { var res = await ROUTE.POST(new Request('http://hub.test/api/alerts-messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : j(body) })); return { status: res.status, json: await res.json(), cache: res.headers.get('cache-control') }; };
  var mdb = hub(); // the pretend Hub of section 6
  var CH1 = '40000000-0000-4000-8000-000000000001', CH2 = '40000000-0000-4000-8000-000000000002', AN1 = '50000000-0000-4000-8000-000000000001', AN2 = '50000000-0000-4000-8000-000000000002';
  var ln = function (id, chat, who, body, ago, kind) { return { id: id, chat_id: chat, person_id: who, kind: kind || 'text', body: body, at: iso(T0 - ago) }; };
  mdb.tables.hub_chats = [
    { id: CH1, started_by: DANA, started_at: iso(T0 - 3 * HOUR), about_message: null, people: [DANA, SAM], people_key: 'x', closed_at: null, closed_by: null, last_line_id: 12, last_line_at: iso(T0 - 2 * HOUR) },
    { id: CH2, started_by: KIM, started_at: iso(T0 - 2 * DAY), about_message: AN1, people: [BOSS, KIM], people_key: 'y', closed_at: null, closed_by: null, last_line_id: 20, last_line_at: iso(T0 - 2 * DAY) }];
  mdb.tables.hub_chat_lines = [ln(10, CH1, DANA, 'Did the truck leave?', 3 * HOUR), ln(11, CH1, SAM, 'Yes, at 1:40.', 2.5 * HOUR), ln(12, CH1, DANA, TYPED, 2 * HOUR), ln(20, CH2, KIM, 'I will be there.', 2 * DAY)];
  mdb.tables.hub_chat_members = [{ chat_id: CH1, person_id: DANA, read_line_id: 12, read_at: iso(T0 - 2 * HOUR) }, { chat_id: CH1, person_id: SAM, read_line_id: 11, read_at: iso(T0 - 2.4 * HOUR) }, { chat_id: CH2, person_id: KIM, read_line_id: 20, read_at: iso(T0 - 2 * DAY) }, { chat_id: CH2, person_id: BOSS, read_line_id: 0, read_at: null }];
  mdb.tables.announcements = [{ id: AN1, title: 'Holiday hours', body: 'We close at 2 PM.', priority: 'info', target_user: null, posted_by: BOSS, active: true, created_at: iso(T0 - 3 * DAY) }, { id: AN2, title: 'For Lee', body: 'Call me.', priority: 'urgent', target_user: LEE, posted_by: BOSS, active: true, created_at: iso(T0 - 30 * MIN) }];
  mdb.tables.announcement_acks = [{ announcement_id: AN1, user_id: DANA, acked_at: iso(T0 - 2 * DAY) }, { announcement_id: AN1, user_id: SAM, acked_at: iso(T0 - 2 * DAY) }];
  mdb.tables.preload_invoice_asks_1 = [{ id: 1, order_id: 9001, asked_by: DANA, asked_at: iso(T0 - 5 * HOUR), note: 'Is the price right?', answer: 'looks_good', answer_note: 'Yes', answered_by: BOSS, answered_at: iso(T0 - 4 * HOUR), closed_at: null }, { id: 2, order_id: 9002, asked_by: DANA, asked_at: iso(T0 - 49 * HOUR), note: '', answer: null, answered_by: null, answered_at: null, closed_at: null }];
  mdb.tables.preload_invoice_drafts_27 = [{ order_id: 9001, invoice_number: 'TEST 9001', release_number: '1002-9001', status: 'draft' }, { order_id: 9002, invoice_number: 'TEST 9002', release_number: '1002-9002', status: 'draft' }];
  mdb.tables.wire_packages = [wire({ status: 'draft', signoff1_by: LEE, signoff1_at: iso(T0 - 5 * HOUR), updated_at: iso(T0 - 5 * HOUR) })];
  mdb.tables.tickets = [ticket()];
  var ev = function (subject, kind, who, ago, data, actor) { mdb.tables.hub_loop_events.push({ id: ++mdb.ids.ev, subject: subject, kind: kind, person_id: who, actor_id: actor || null, data: data || {}, at: iso(T0 - ago) }); };
  ev('TKT:' + TKT, 'rang', LEE, 50 * HOUR, { ring: 'r1', what: 'ticket_assigned', title: 'KTC Hub · ticket TKT-0412 is assigned to you by Dana', body: 'Open it.', url: '/?tkt=' + TKT, devices: 1, delivered: 1 }, DANA);
  ev('WIRE:' + WIRE, 'rang', SAM, 6 * HOUR, { ring: 'r2', what: 'wire_sign_1', title: 'KTC Hub · wire WP-0037 waits for the 1st signature', body: 'Open it.', url: '/?wire=' + WIRE, devices: 1, delivered: 1 }, KIM);
  ev('WIRE:' + WIRE, 'rang', LEE, 6 * HOUR, { ring: 'r2', what: 'wire_sign_1', title: 'KTC Hub · wire WP-0037 waits for the 1st signature', body: 'Open it.', url: '/?wire=' + WIRE, devices: 0, delivered: 0 }, KIM);
  ev('WIRE:' + WIRE, 'opened', LEE, 5.5 * HOUR); ev('CHAT:' + CH1, 'rang', SAM, 3 * HOUR, { ring: 'r3', what: 'chat_line', title: 'x', devices: 1, delivered: 1, line: 10 }, DANA);
  ev('ASK:9001', 'rang', BOSS, 5 * HOUR, { ring: 'r4', what: 'preload_ask', title: 'x', devices: 2, delivered: 1 }, DANA); ev('MSG:' + AN1, 'rang', SAM, 3 * DAY, { ring: 'r5', what: 'team_message', title: 'x', devices: 1, delivered: 0 }, BOSS);

  var all = ['rules', 'changes', 'list', 'one', 'save', 'nonsense'].map(function (a) { return { action: a, key: 'chat:' + CH1, kind: a === 'save' ? 'wire_sign_1' : '', on: true, people: [LEE], next: [], was: 0, userId: BOSS, me: BOSS, person_id: BOSS }; });
  var r0 = []; for (var i0 = 0; i0 < all.length; i0++) { r0.push(await post(all[i0])); }
  check('no sign-in: refused before anything is read', r0.every(function (x) { return x.status === 401; }) && mdb.calls.length === 0);
  WHO = { userId: REX, db: mdb }; r0 = []; for (i0 = 0; i0 < all.length; i0++) { r0.push(await post(all[i0])); }
  var me0 = await post({ action: 'me' });
  check('the other super admin: refused on every action, whatever id the screen sends; nothing of a message in the answers, nothing saved', r0.every(function (x) { return x.status === 403 && Object.keys(x.json).sort().join() === 'error,ok'; }) && j(r0).indexOf('truck') < 0 && !mdb.writes.length && me0.status === 200 && me0.json.owner === false, r0.map(function (x) { return x.status; }));
  WHO = { userId: BOSS, db: (function () { var d = hub(); d.failOn['hub_owner:select'] = true; return d; })() }; r0 = [await post({ action: 'list' }), await post({ action: 'me' })];
  check('who the owner is cannot be read: refused (503), and "me" says no', r0[0].status === 503 && !r0[0].json.list && r0[1].json.owner === false);
  WHO = { userId: BOSS, db: mdb };
  me0 = await post({ action: 'me' });
  check('the owner: the menu line shows, and no browser keeps the answer', me0.json.owner === true && /no-store/.test(me0.cache));
  r0 = await post({ action: 'save', kind: 'ticket_reply', on: true, people: [KIM], next: [], was: 0 });
  check('saving answers the rows as they are now', r0.status === 200 && r0.json.ok && r0.json.rows.length === 25 && j(r0.json.rows[5].people) === j([KIM]) && r0.json.names[KIM] === 'Kim');
  r0 = [await post({ action: 'save', kind: 'ticket_reply', on: true, people: [LEE], next: [], was: 0 }), await post({ action: 'one', key: 'nonsense' }), await post({ action: 'one', key: 'chat:' + uid('1') }), await post({ action: 'nonsense' }), await post('not json')];
  check('refusals: changed in another window 409, not a message 400, not there 404, unknown action 400, junk 400', r0.map(function (x) { return x.status; }).join() === '409,400,404,400,400' && r0[0].json.stale === true, r0.map(function (x) { return x.status; }));
  var src5 = rd('src/app/api/alerts-messages/route.js'); var iCheck = src5.indexOf('var own = await ownerCheck(db, me);');
  check('the check stands before every action, and only POST is there', iCheck > 0 && ['rulesView(', 'saveRule(', 'ruleChanges(', 'listMessages(', 'oneMessage('].every(function (s) { return src5.indexOf(s, src5.indexOf('export async function POST')) > iCheck; }) && !/export (async )?function (GET|PUT|PATCH|DELETE)/.test(src5) && ROUTE.revalidate === 0 && ROUTE.fetchCache === 'force-no-store');

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n6. Every message sent in the Hub');
  mdb.writes = []; mdb.forbidden = [];
  var L = (await post({ action: 'list' })).json;
  var short = L.list.map(function (x) { return x.kind + ' ' + x.status.word + ' ' + x.status.tone; });
  check('everything in one list, newest first, each with where it stands', L.ok && L.next === null && j(short) === j(['team Not acknowledged red', 'chat Not opened red', 'ask Answered: looks good green', 'auto Signed green', 'chat Not opened red', 'ask Not answered red', 'auto Not opened red', 'team 2 of 7 acknowledged amber']), short);
  check('the automatic list has no chat, no team message and no question twice', L.list.filter(function (x) { return x.kind === 'auto'; }).length === 2);
  check('the list never carries what was written in a conversation', j(L).indexOf('truck') < 0 && j(L).indexOf('blue rolls') < 0);
  var f = async function (q) { var x = (await post(Object.assign({ action: 'list' }, q))).json; return x.list.map(function (y) { return y.key.split(':')[0]; }).join(); };
  check('the filters: kind, person, not answered yet, and together', await f({ kind: 'chat' }) === 'chat,chat' && await f({ kind: 'auto' }) === 'auto,auto' && await f({ person: SAM }) === 'chat,auto,team' && await f({ waiting: true }) === 'team,chat,chat,ask,auto,team' && await f({ kind: 'ask', waiting: true }) === 'ask' && await f({ kind: 'chat', person: BOSS }) === 'chat', [await f({ person: SAM }), await f({ waiting: true })]);
  var c1 = (await post({ action: 'one', key: 'chat:' + CH1 })).json.one;
  check('a conversation: every line with who and when; Sam: sent, on the phone, opened, answered with times; and that he has not read the last line', c1.lines.length === 3 && c1.lines[2].text === TYPED && c1.table.length === 1 && c1.table[0].id === SAM && !!c1.table[0].sent && !!c1.table[0].phone && c1.table[0].opened === iso(T0 - 2.4 * HOUR) && c1.table[0].answered === iso(T0 - 2.5 * HOUR) && /last lines/.test(c1.table[0].words), c1);
  var t9 = (await post({ action: 'one', key: 'team:' + AN1 })).json.one; var tr = {}; t9.table.forEach(function (x) { tr[NAMES[x.id]] = x; });
  check('a team message: 7 people it went to (not its sender, nobody who left); acknowledged, no phone, not reached; and Kim\'s reply can be opened', t9.table.length === 7 && !tr.Boss && !tr.Left && !!tr.Dana.answered && tr.Sam.phone === null && tr.Sam.phone_why === 'not reached' && tr.Lee.phone_why === 'not rung' && tr.Kim.reply === 'chat:' + CH2 && !tr.Kim.answered, tr);
  var q1 = (await post({ action: 'one', key: 'ask:1' })).json.one;
  check('a question to Max: the question, the answer, and when', q1.lines.length === 2 && q1.lines[0].text === 'Is the price right?' && /Looks good\.\nYes/.test(q1.lines[1].text) && q1.table[0].id === BOSS && q1.table[0].answered === iso(T0 - 4 * HOUR) && q1.detail.invoice === 'TEST 9001', q1);
  var wk = L.list.filter(function (x) { return x.title === 'Wire WP-0037'; })[0]; var w1 = (await post({ action: 'one', key: wk.key })).json.one; var wt = {}; w1.table.forEach(function (x) { wt[NAMES[x.id]] = x; });
  check('a wire alert: both people of the ring; Lee opened it and signed, Sam did not', w1.table.length === 2 && !!wt.Lee.opened && wt.Lee.answered === iso(T0 - 5 * HOUR) && wt.Lee.words === 'signed' && wt.Lee.phone_why === 'no phone' && !wt.Sam.opened && !wt.Sam.answered && !!wt.Sam.phone, w1);
  check('all of that reading wrote nothing: nothing marked as read, nobody told', mdb.writes.length === 0 && mdb.forbidden.length === 0);
  var srvText = rd('src/lib/all-messages-server.js');
  check('the server file that reads messages has no way to write', !/\.(insert|update|upsert|delete|rpc)\(/.test(srvText) && !/ringPeople|noteRing|markAlertOpened|ringDevices/.test(srvText));
  check('what is only an alert history name cannot open a message of another kind', (await post({ action: 'one', key: 'auto:5' })).status === 404); // line 5 is the conversation's own ring
  // pages
  var big = hub(); for (var bi = 0; bi < 75; bi++) { big.tables.announcements.push({ id: '60000000-0000-4000-8000-0000000000' + (10 + bi), title: 'T' + bi, body: '', priority: 'info', target_user: bi % 25 === 24 ? LEE : SAM, posted_by: BOSS, active: true, created_at: iso(T0 - (bi >= 30 && bi < 34 ? 30 : bi) * MIN) }); }
  for (bi = 0; bi < 30; bi++) { big.tables.hub_loop_events.push({ id: 100 + bi * 2, subject: 'TKT:' + TKT, kind: 'rang', person_id: LEE, data: { ring: 'a' + bi, what: 'ticket_reply', title: 'KTC Hub · TKT-0412' }, at: iso(T0 - bi * MIN - 30000) }); }
  WHO = { userId: BOSS, db: big }; var keys = []; var next = null; var pages = 0; var biggest = 0;
  do { big.calls = []; var pg = (await post({ action: 'list', before: next })).json; keys = keys.concat(pg.list.map(function (x) { return x.key; })); next = pg.next; pages++; biggest = Math.max(biggest, big.calls.length); } while (next && pages < 20);
  check('page after page: all 105 once, none twice, none missing, 20 at a time', keys.length === 105 && keys.filter(function (k, i, a) { return a.indexOf(k) === i; }).length === 105 && pages === 6, [keys.length, pages]);
  check('a page is a handful of small reads', biggest <= 30 && big.calls.every(function (c) { return c.lim <= 1000; }), biggest);
  keys = []; next = null; pages = 0; do { pg = (await post({ action: 'list', person: LEE, kind: 'team', before: next })).json; keys = keys.concat(pg.list); next = pg.next; pages++; } while (next && pages < 20);
  check('a filter that finds few: it looks further back and finds all three', keys.length === 3);
  // many lines written in the very same moment, in every source (Codex, 23 Dec)
  var tie = hub(); var same = '2026-12-16T15:00:00.123456+00:00'; var tail = function (n) { return ('000000000000' + n).slice(-12); };
  for (bi = 0; bi < 45; bi++) {
    tie.tables.announcements.push({ id: '61000000-0000-4000-8000-' + tail(bi), title: 'S' + bi, body: '', priority: 'info', target_user: SAM, posted_by: BOSS, active: true, created_at: same });
    tie.tables.hub_chats.push({ id: '62000000-0000-4000-8000-' + tail(bi), started_by: BOSS, started_at: same, about_message: null, people: [BOSS, SAM], closed_at: null, closed_by: null, last_line_id: 1000 + bi, last_line_at: same });
    tie.tables.preload_invoice_asks_1.push({ id: 1 + bi, order_id: 9100 + bi, asked_by: DANA, asked_at: same, answer: null, closed_at: null });
    tie.tables.hub_loop_events.push({ id: 5000 + bi, subject: 'TKT:' + TKT, kind: 'rang', person_id: LEE, data: { ring: 's' + bi, what: 'ticket_reply', title: 'KTC Hub · TKT-0412' }, at: same });
  }
  tie.tables.announcements.push({ id: '61000000-0000-4000-8000-' + tail(900), title: 'older', body: '', priority: 'info', target_user: SAM, posted_by: BOSS, active: true, created_at: iso(T0 - 2 * HOUR) });
  WHO = { userId: BOSS, db: tie };
  var walk = async function (q) { var k = []; var nx = null; var n = 0; do { var x = (await post(Object.assign({ action: 'list', before: nx }, q))).json; if (!x.ok) { return ['?']; } k = k.concat(x.list.map(function (y) { return y.key; })); nx = x.next; n++; } while (nx && n < 40); return [k.length, k.filter(function (v, i, a) { return a.indexOf(v) === i; }).length, k[k.length - 1] === 'team:61000000-0000-4000-8000-' + tail(900)]; };
  var w4 = [await walk({}), await walk({ kind: 'team' }), await walk({ kind: 'chat' }), await walk({ kind: 'ask' }), await walk({ kind: 'auto' })];
  check('45 lines of every kind written in the same moment: page after page each one once, none missing, the older one last', j(w4) === j([[181, 181, true], [46, 46, true], [45, 45, false], [45, 45, false], [45, 45, false]]), w4);
  check('a place in the list that is not one is refused, and starts at the newest', AM.cleanCursor({ team: { at: "x' or 1=1", id: 'y' } }) === null && AM.cleanCursor({ team: { at: same, id: 'not an id' } }) === null && AM.cleanCursor('end') === null && j(AM.cleanCursor({ team: { at: same, id: AN1 }, auto: 'end', other: 'end' })) === j({ team: { at: same, id: AN1.toLowerCase() }, auto: 'end' }));
  // who was alerted about a question to Max: only what the history says
  var askDb = hub(); var askRow = function (n, ago, o) { return Object.assign({ id: n, order_id: 9200 + n, asked_by: DANA, asked_at: iso(T0 - ago), answer: null, closed_at: null }, o); };
  askDb.tables.preload_invoice_asks_1 = [askRow(1, 5 * HOUR), askRow(2, 3 * HOUR), askRow(3, HOUR)];
  rule(askDb, 'preload_ask', { is_on: false, people: [BOSS], changed_at: iso(T0 - 4 * HOUR) }); rule(askDb, 'preload_ask', { people: [BOSS], changed_at: iso(T0 - 2 * HOUR) });
  askDb.tables.hub_loop_events.push({ id: 7000, subject: 'ASK:9203', kind: 'rang', person_id: BOSS, data: { ring: 'q', what: 'preload_ask', title: 'x' }, at: iso(T0 - HOUR + 1000) });
  WHO = { userId: BOSS, db: askDb }; var asked = (await post({ action: 'list', kind: 'ask' })).json.list; var one2 = (await post({ action: 'one', key: 'ask:2' })).json.one;
  var say = function (x) { return require('../src/components/AlertsMessages.jsx').messageWords(x, function (id) { return NAMES[id]; }).top; };
  check('Ask Max: the person it rang for; nobody while the alert was OFF; and "not known" when nothing was written down — never today\'s super admins in their place', j(asked.map(say)) === j(['Dana → Boss', 'Dana → nobody (this alert was OFF)', 'Dana → not known who was alerted']) && one2.to.length === 0 && one2.table.length === 0 && one2.detail.rung === 'off', [asked.map(say), one2 && one2.table]);
  askDb.failOn['hub_alert_rules:select'] = true; asked = (await post({ action: 'list', kind: 'ask' })).json.list;
  check('the switch cannot be read: "not known", never a guess', say(asked[1]) === 'Dana → not known who was alerted');
  WHO = { userId: BOSS, db: big };
  big.failOn['announcements:select'] = true;
  check('one source cannot be read: it says so, and never shows a list with something missing', (await post({ action: 'list' })).status === 503);
  WHO = { userId: BOSS, db: (function () { var d = hub(); d.tables.hub_chats = null; return d; })() };
  check('conversations are not switched on yet: the rest still shows', (await post({ action: 'list' })).status === 200);
  delete require.cache[guardPath];

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n7. The screen, the page, the menu');
  var SC = require('../src/components/AlertsMessages.jsx');
  var draw = function (el) { return RDS.renderToStaticMarkup(el); };
  var view = await AS.rulesView(wdb); var fmt = function () { return 'Dec 16 9:14 AM'; };
  var rr = function (k, o) { return draw(React.createElement(SC.RuleRow, Object.assign({ r: Object.assign({}, row(view, k)), view: view, nameOf: function (id) { return id === BOSS ? 'You' : NAMES[id] || '?'; }, fmtWhen: fmt, onChange: function () { }, onUndo: function () { } }, o))); };
  var h1 = rr('wire_sign_2'); var h2 = rr('ticket_reply'); var h3 = rr('bill_check', { r: Object.assign({}, row(view, 'bill_check'), { on: false, people: null, warn: '', cannot: [] }) }); var hG = rr('wire_sign_1', { r: Object.assign({}, row(view, 'wire_sign_1'), { people: [GONE], cannot: [GONE], warn: 'nobody_today' }) });
  check('a wire row: the names with ×, + add with only those who may sign, ON', />Lee<\/span>/.test(h1) && h1.indexOf('aria-label="Take off Lee"') > 0 && h1.indexOf('+ add') > 0 && h1.indexOf('>Dana</option>') < 0 && h1.indexOf('>Sam</option>') > 0 && /aria-checked="true"/.test(h1) && h1.indexOf('If this person signs first') > 0);
  check('a ticket row: the people of the ticket are fixed (no ×)', h2.indexOf('data-am="fixed"') > 0 && h2.indexOf('the people on that ticket') > 0 && h2.indexOf('Take off the people') < 0 && h2.indexOf('nobody') > 0);
  check('a new row: marked NEW, OFF, and says that nothing is sent', h3.indexOf('data-am="new"') > 0 && /aria-checked="false"/.test(h3) && h3.indexOf('this alert is not sent') > 0);
  check('a list that is not used any more says so, and who is skipped', hG.indexOf('so it goes to the people the Hub picks, as before') > 0 && hG.indexOf('Skipped, because they cannot open this in the Hub any more: Left.') > 0);
  check('every row has a short Arabic line', AR.ALERT_ROWS.every(function (x) { return /[؀-ۿ]{3,}/.test(x.ar); }) && h1.indexOf('dir="rtl"') > 0);
  var nOf = function (id) { return id === BOSS ? 'You' : NAMES[id] || 'Somebody who left'; };
  var words = L.list.map(function (x) { var y = SC.messageWords(x, nOf); return y.top + ' / ' + y.under; });
  check('the lines of the list read like the drawing', words[0] === 'You → Lee / Team message · “For Lee”' && words[1] === 'Dana → Sam / Conversation · 3 lines' && words[2] === 'Dana → You / Ask Max · draft invoice TEST 9001' && words[3] === 'Wire WP-0037 / Automatic · 1st signature · to Sam, Lee' && words[6] === 'Ticket TKT-0412 / Automatic · given to Lee' && words[7] === 'You → everyone / Team message · “Holiday hours”', words);
  var card = draw(React.createElement(SC.MessageCard, { one: c1, nameOf: nOf, fmtWhen: fmt, onEarlier: function () { }, onOpenKey: function () { } }));
  check('one message: the lines, the five columns, and no box to write in', ['First sent to', 'Sent', 'On the phone', 'Opened', 'Answered'].every(function (x) { return card.indexOf('>' + x + '</th>') > 0; }) && card.indexOf(TYPED) > 0 && !/<textarea|<input|contenteditable/i.test(card));
  var jsx = rd('src/components/AlertsMessages.jsx');
  check('the screen has no timer: it reads when opened, on a filter and on Refresh', !/setInterval|setTimeout|pollWhenVisible/.test(jsx) && jsx.indexOf('data-am') > 0 && (jsx.match(/go\(\{ action: 'rules' \}\)/g) || []).length === 1);
  check('no button edits a message; an agreement is deleted with a reason (v55.83-AKX), a message or a conversation with one question (v55.83-AMF)', !/Edit message/.test(jsx) && (jsx.match(/<RemoveAsk/g) || []).length === 1 && (jsx.match(/go \? <DeleteHere|go \? <div style=\{\{ margin(Bottom|Top): \d+ \}\}><DeleteHere/g) || []).length === 2 && (jsx.match(/action: 'agree_back'/g) || []).length === 1 && /go && bossDeletes\(row\)/.test(jsx) && !/action: '(delete|edit|update)'/.test(jsx));
  check('no near-white text on white: this screen has no white box', !/#ffffff'?, color: '?#f|background: '#fff/.test(jsx) && jsx.indexOf('nt-light') < 0);
  var page = rd('src/app/page.jsx');
  check('the page asks the server who the owner is, once per sign-in, and only for a super admin', /if \(!userProfile\?\.id \|\| userProfile\?\.role !== 'super_admin'\) return undefined;[\s\S]{0,300}\/api\/alerts-messages[\s\S]{0,260}j\.owner === true/.test(page) && (page.match(/setAlertsOwner\(!!/g) || []).length === 1);
  check('the menu line: not for another super admin, not for anybody else', page.indexOf("if (userProfile?.role === 'super_admin' && alertsOwner !== true) return TABS.filter(t => t.id !== 'alertsmessages');") > 0 && page.indexOf("if (t.id === 'alertsmessages') { return false; }") > 0 && page.indexOf("if (userProfile?.role === 'super_admin' && alertsOwner !== true)") < page.indexOf("if (userProfile?.role === 'super_admin') return TABS; // super admin sees all"));
  check('the screen itself is drawn only then', page.indexOf("{tab === 'alertsmessages' && isSuperAdmin && alertsOwner && (") > 0);
  var reg = JSON.parse(rd('src/lib/hub-nav-registry.json')); var setup = reg.groups.filter(function (x) { return x.id === 'setup'; })[0]; var mine = setup.screens.filter(function (x) { return x.id === 'alertsmessages'; })[0];
  check('left menu → Set-up → Alerts & messages, with an Arabic name', !!mine && mine.label === 'Alerts & messages' && mine.tabs[0].t === 'alertsmessages' && mine.tabs[0].only === 'super_admin' && /[؀-ۿ]{3,}/.test(mine.ar));
  var kept = function (search) { var box = {}; global.window = { location: { pathname: '/', search: search }, localStorage: { setItem: function (k, v2) { box[k] = v2; }, getItem: function () { return null; }, removeItem: function () { } } }; var u = require('../src/components/PhoneAlerts.jsx').keepAddressTap(); delete global.window; var w2 = Object.keys(box).map(function (k) { return JSON.parse(box[k]).url; }).join(); return u === w2 ? u : 'different: ' + u + ' / ' + w2; }; // the REAL keeper of a tapped link
  check('the alert about bills opens Accounting where bills wait, from an open Hub, a closed one, and through the sign-in page', page.indexOf("openRecordAlert('bills', 'check'); return;") > 0 && page.indexOf("if (billsToCheck) { setAcctDeepLink({ sub: 'waiting' }); } else {") > 0 && page.indexOf("searchParams.delete('bills')") > 0 && kept('?bills=check') === '/?bills=check' && kept('?bills=all') === '' && kept('?tkt=' + TKT) === '/?tkt=' + TKT);

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n8. Deliberate breaks: each wrong version must be caught');
  // The real file with one thing changed, loaded beside the real one. with = other files (by path end) it should use instead.
  function wrong(rel, from, to, withMods) {
    var file = path.join(ROOT, rel); var text = rd(rel);
    if (text.split(from).length !== 2) { throw new Error('the text to break is not there once: ' + from.slice(0, 60)); }
    var m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
    var real = m.require.bind(m);
    m.require = function (id) { var k = Object.keys(withMods || {}).filter(function (x) { return id.replace(/^.*\//, '').replace(/\.js$/, '') === x; })[0]; return k ? withMods[k] : real(id); };
    m._compile(sucrase.transform(text.replace(from, function () { return to; }), { transforms: ['jsx', 'imports'], production: true, filePath: file }).code, file);
    return m.exports;
  }
  // each probe answers true when the code is right
  var P = {
    unknownSaved: async function (S) { var d = hub(); var x = await S.saveRule(d, BOSS, { kind: 'task_lost', on: true, people: [KIM], next: [], was: 0 }, T0); return x.ok === false && x.status === 400 && !d.tables.hub_alert_rules.length; },
    unknownRead: async function (S) { var d = hub(); rule(d, 'task_lost', { people: [KIM] }); return j((await S.readRules(d)).rules) === '{}'; },
    unknownListed: async function (S) { var d = hub(); rule(d, 'task_lost', { people: [KIM] }); return (await S.ruleChanges(d)).list.length === 0; },
    otherSuper: async function (S) { return (await S.ownerCheck(hub(), REX)).ok !== true; },
    unreadableOwner: async function (S) { var d = hub(); d.failOn['hub_owner:select'] = true; return (await S.ownerCheck(d, BOSS)).ok !== true; },
    ownerDemoted: async function (S) { var d = hub(); d.tables.users[0].role = 'admin'; return (await S.ownerCheck(d, BOSS)).ok !== true; },
    neverNobody: async function (RU) { var x = RU.whoGets('wire_sign_1', RU.ruleOf({ kind: 'wire_sign_1', id: 1, is_on: true, people: [GONE] }), [SAM], { may: {} }); return x.people.length === 1; },
    firstSigner: async function (RU) { return RU.whoGets('wire_sign_2', RU.ruleOf({ kind: 'wire_sign_2', id: 1, is_on: true, people: [SAM, LEE] }), [LEE], { may: wireMay(), skip: [SAM] }).people.indexOf(SAM) < 0; },
    newStartsOff: async function (RU) { return RU.whoGets('bill_check', null, [KIM], {}).on === false; },
    onlySigners: async function (S) { var d = hub(); return !(await S.saveRule(d, BOSS, { kind: 'wire_sign_1', on: true, people: [DANA], next: [], was: 0 }, T0)).ok && !d.tables.hub_alert_rules.length; },
    onceOnly: async function (W) { var d = await passHub(125); var x = await Promise.all([W.watchAlerts(d, ENV, T0), W.watchAlerts(d, ENV, T0)]); return x[0].passed + x[1].passed === 1; },
    notWhenOpened: async function (W) { var d = await passHub(125); d.tables.hub_loop_events.push({ id: ++d.ids.ev, subject: 'WIRE:' + WIRE, kind: 'opened', person_id: SAM, data: {}, at: iso(T0 - HOUR) }); return (await W.watchAlerts(d, ENV, T0)).passed === 0; },
    noFlood: async function (W) { var d = hub(); rule(d, 'ticket_late', { on_since: iso(T0 - DAY) }); d.tables.tickets = [ticket({ due_date: '2026-11-20' })]; return (await W.watchAlerts(d, ENV, T0)).late === 0; },
    confidential: async function (S) { return (await S.ticketCopies((function () { var d = hub(); rule(d, 'ticket_reply', { people: [KIM] }); return d; })(), 'ticket_reply', { is_confidential: true }, DANA, [LEE])).people.length === 0; },
    unreadableRules: async function (S) { var d = hub(); d.failOn['hub_alert_rules_now:select'] = true; var x = await S.alertPeople(d, 'wire_sign_1', [SAM, LEE], {}); return x.on === true && x.people.length === 2; },
  };
  var F = { r: 'src/lib/alert-rules.js', s: 'src/lib/alert-rules-server.js', w: 'src/lib/alert-watch-server.js' };
  var good = { unknownSaved: AS, unknownRead: AS, unknownListed: AS, otherSuper: AS, unreadableOwner: AS, ownerDemoted: AS, neverNobody: AR, firstSigner: AR, newStartsOff: AR, onlySigners: AS, onceOnly: AW, notWhenOpened: AW, noFlood: AW, confidential: AS, unreadableRules: AS };
  var OPEN = "export async function saveRule("; // the server file as it is, beside a wrong rules file
  var breaks = [
    ['any name of an alert can be saved', 'unknownSaved', function () { return wrong(F.s, OPEN, OPEN, { 'alert-rules': wrong(F.r, 'return r.kind === kind; })[0] || null; }', "return r.kind === kind; })[0] || { kind: kind, mode: 'list', needs: 'ticket', starts: false }; }") }); }],
    ['a saved line of an alert the Hub does not have counts as a rule', 'unknownRead', function () { return wrong(F.s, OPEN, OPEN, { 'alert-rules': wrong(F.r, "!row || !alertRow(row.kind) || typeof row.is_on", "!row || typeof row.is_on") }); }],
    ['the list of changes shows alerts the Hub does not have', 'unknownListed', function () { return wrong(F.s, ".in('kind', ALERT_ROWS.map(function (x) { return x.kind; }))", ''); }],
    ['any super admin opens it', 'otherSuper', function () { return wrong(F.s, "  if (String(named[0].person_id || '').toLowerCase() !== String(userId).toLowerCase()) { return { ok: false, why: 'not_owner' }; }\n", ''); }],
    ['who the owner is cannot be read, and it opens', 'unreadableOwner', function () { return wrong(F.s, "  if (both[0].error) { return { ok: false, why: rulesMissing(both[0].error) ? 'not_ready' : 'read' }; }", '  if (both[0].error) { return { ok: true }; }'); }],
    ['the role is not looked at', 'ownerDemoted', function () { return wrong(F.s, " || me.role !== 'super_admin') { return { ok: false, why: 'not_owner' }; }", ") { return { ok: false, why: 'not_owner' }; }"); }],
    ['a dead list loses the alert', 'neverNobody', function () { return wrong(F.r, "  if (base.length) { return { on: true, people: base, from: 'fallback' }; }\n", ''); }],
    ['the first signer gets the 2nd one', 'firstSigner', function () { return wrong(F.r, 'return x.may[id] === true && skip.indexOf(id) === -1; });', 'return x.may[id] === true; });'); }],
    ['a new alert is ON by itself', 'newStartsOff', function () { return wrong(F.r, "  { kind: 'bill_check', mode: 'list', needs: 'bills', starts: false,", "  { kind: 'bill_check', mode: 'list', needs: 'bills', starts: true,"); }],
    ['anybody can be put on a wire list', 'onlySigners', function () { return wrong(F.s, '    if (fresh.some(function (id) { return may[id] !== true; })) {', '    if (false) {'); }],
    ['it rings before it is written down', 'onceOnly', function () { return wrong(F.w, '  if (!(await claim(db, m.mark, m.what, m.subject, to, m.at))) { return false; }', '  await claim(db, m.mark, m.what, m.subject, to, m.at);'); }],
    ['an opened alert is passed on', 'notWhenOpened', function () { return wrong(F.w, 'indexOf(e.subject) !== -1; }), o.data, rules, now, acted)', 'indexOf(e.subject) !== -1; }), [], rules, now, acted)'); }],
    ['old late tickets all ring at once', 'noFlood', function () { return wrong(F.w, ".lt('due_date', today).gte('due_date', since)", ".lt('due_date', today)", { 'alert-rules': Object.assign({}, AR, { ticketIsLate: function (t, td) { return String(t.due_date) < td; } }) }); }],
    ['a confidential ticket goes to added names', 'confidential', function () { return wrong(F.s, 't.is_private === true || t.is_confidential === true', 't.is_private === true'); }],
    ['rules that cannot be read stop the alert', 'unreadableRules', function () { return wrong(F.s, 'if (!got.known || !got.rule || got.rule.on !== true || got.rule.people === null) {', "if (!got.known) { return { on: false, people: [], from: 'off' }; }\n    if (!got.rule || got.rule.on !== true || got.rule.people === null) {"); }],
  ];
  for (var bk = 0; bk < breaks.length; bk++) {
    var right = await P[breaks[bk][1]](good[breaks[bk][1]]); var brokenMod = breaks[bk][2](); var still = await P[breaks[bk][1]](brokenMod.watchAlerts ? oldOnly(brokenMod) : brokenMod);
    check('caught: ' + breaks[bk][0], right === true && still === false, { right: right, broken: still });
  }

  // ─────────────────────────────────────────────────────────────────────────────────────
  console.log('\n9. The database script, What\'s New, the runner list, no real names');
  var sql = rd('sql/v55-83-AIJ-alert-rules.sql'); var code = sql.replace(/^\s*--.*$/gm, '').replace(/--.*$/gm, '');
  check('it only adds: three tables, one view, indexes, one guard; no old table is changed, nothing dropped but its own triggers, no line put in', (code.match(/CREATE TABLE IF NOT EXISTS public\.hub_/g) || []).length === 3 && !/ALTER TABLE public\.(?!hub_owner|hub_alert_rules|hub_alert_marks)/.test(code) && !/DROP (TABLE|VIEW|INDEX|COLUMN|FUNCTION)/i.test(code) && !/\b(INSERT INTO|UPDATE public|DELETE FROM|TRUNCATE public)/i.test(code) && (code.match(/DROP TRIGGER IF EXISTS hub_alert_/g) || []).length === 4);
  check('rows are locked for browsers: row security on for all three, no policy, every right taken back first', (code.match(/ENABLE ROW LEVEL SECURITY/g) || []).length === 3 && !/CREATE POLICY/i.test(code) && (code.match(/REVOKE ALL ON public\.hub_/g) || []).length === 4);
  check('the server may read and add, never change or delete; hub_owner it may only read', j(code.match(/GRANT [^;]+;/g)) === j(['GRANT SELECT ON public.hub_owner TO service_role;', 'GRANT SELECT, INSERT ON public.hub_alert_rules TO service_role;', 'GRANT SELECT, INSERT ON public.hub_alert_marks TO service_role;', 'GRANT SELECT ON public.hub_alert_rules_now TO service_role;']));
  var shape = (code.match(/kind\s+text NOT NULL CHECK \(kind ~ '([^']+)'\)/) || [])[1];
  check('the script checks only the shape of an alert name, so a later alert needs no SQL; the twenty-five of today fit it, and no alert is named in it', shape === '^[a-z][a-z0-9_]{2,39}$' && AR.ALERT_ROWS.every(function (x) { return new RegExp(shape).test(x.kind) && code.indexOf("'" + x.kind + "'") < 0; }) && AR.ALERT_ROWS.length === 25 && AR.RULE_COLS.split(', ').every(function (c2) { return new RegExp('\\n  ' + c2 + ' ').test(code); }));
  check('no person is named in the script or the code', !new RegExp('[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}', 'i').test(sql) && !/@[a-z]+\.com/.test(sql + rd('src/lib/alert-rules-server.js') + src5));
  var news = rd('src/components/WhatsNewWidget.jsx'); var top = news.slice(news.indexOf("{ version: 'v55.83-AIJ'"), news.indexOf("{ version: 'v55.83-AIH'"));
  var guideRows = JSON.parse(rd('src/lib/menu-guide-data.json')).inside.filter(function (row) { return row.d === 'alertsmessages'; });
  check('the shared guide retains alert settings and omits the message history section', guideRows.some(function (row) { return /Who gets which alert/.test(row.t); }) && !guideRows.some(function (row) { return /Every message sent|Filters: conversations|One message in full/i.test(row.t); }));
  check('What\'s New: in the list, plain words, Arabic, the technical note for the super admin only, and no owner-reading notice or promise of privacy', /^\{ version: 'v55\.83-AIJ', date: '2026-12-2[0-9]'/.test(top) && /[؀-ۿ]{3,}/.test(top) && /superAdminOnly: true/.test(top) && /The owner|the owner/.test(top) && /choose who gets each automatic alert/.test(top) && !/can read every message|owner has one list|بكل الرسائل اللي اتبعتت|يقراها هو بس|only the two of you|private conversation|nobody else/i.test(top));
  check('the earlier builds are still listed', ['AIH', 'AII', 'AIG', 'AIC.3', 'AIB'].every(function (x) { return news.indexOf("version: 'v55.83-" + x + "'") > 0; }));
  check('this test is in the runner list', rd('scripts/run-accounting-bank-regression.js').indexOf("{ f: 'test-alerts-messages-screen.js', label: 'new'") > 0);
  check('the server files are in the plain style the build needs', [F.r, F.s, F.w, 'src/lib/all-messages.js', 'src/lib/all-messages-server.js', 'src/app/api/alerts-messages/route.js'].every(function (x) { return !/=>|`|\bconst\s|\blet\s/.test(rd(x).replace(/^\s*\/\/.*$/gm, '')); }));
  var files = [F.r, F.s, F.w, 'src/lib/all-messages.js', 'src/lib/all-messages-server.js', 'src/app/api/alerts-messages/route.js', 'src/components/AlertsMessages.jsx', 'sql/v55-83-AIJ-alert-rules.sql', '__tests__/test-alerts-messages-screen.js'].map(rd).join('\n') + top;
  check('no real staff member, customer or account is named in the new files', !new RegExp(['Yas' + 'meen', 'Jas' + 'mine', 'Hai' + 'tham', 'Lo' + 'gan', 'Ta' + 'mer', 'Mah' + 'moud', 'Kro' + 'nos', 'Pre' + 'mier', 'nex' + 'pac'].join('|'), 'i').test(files));

  Date.now = REALNOW;
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  finished = true;
  process.exitCode = fail ? 1 : 0;
})().catch(function (e) { console.log('TEST CRASHED: ' + (e && e.stack || e)); });

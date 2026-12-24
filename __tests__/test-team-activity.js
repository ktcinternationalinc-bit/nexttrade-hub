// Team activity report (Max 6 Dec 2026): in/out per day + Hub + NT warehouse actions per person; a manager sees only the people under
// them (direct and below), never their own report; super admin sees everyone; anyone else is refused. Enforced on the SERVER.
// PROVES (pure functions + the REAL route handler with an in-memory database and stand-in sign-in; no network, no live data, no SQL):
//   1. who-under-whom walks every level, survives a reports_to loop, skips inactive people but keeps their team under the manager;
//   2. access: super admin → anyone; manager → people under them only; own report refused; non-manager refused; bad / unknown id 404;
//   3. hours: overlapping sign-ins count once, 16h cap, no sign-out uses last seen and says so, Hub idle sign-out labelled;
//   4. Hub actions show WHAT and WHEN only — never old/new values or money; payroll-type tables hidden from non-super-admins;
//   5. NT warehouse: missing address (404) says plainly it needs Max's warehouse change; wrong copy / wrong person refused;
//   6. the route: no sign-in refused; body user_id must be the signed-in person; the screen calls it through hubFetch.
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var Module = require('module');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 600) : '')); } }

var id = function (n) { return '10000000-0000-4000-8000-0000000000' + String(n).padStart(2, '0'); };
var SUPER = id(1), MGR = id(2), REP = id(3), SECOND = id(4), OUT = id(5), INACT = id(6), UNDER_INACT = id(7), LOOP_A = id(8), LOOP_B = id(9), LONER = id(10);
var users = [
  { id: SUPER, name: 'Owner', email: 'owner@hub.test', role: 'super_admin', active: true },
  { id: MGR, name: 'Manager', email: 'mgr@hub.test', role: 'admin', active: true, reports_to: SUPER },
  { id: REP, name: 'Report', email: 'rep@hub.test', role: 'team', active: true, reports_to: MGR },
  { id: SECOND, name: 'Second level', email: 'second@hub.test', role: 'team', active: true, reports_to: REP },
  { id: OUT, name: 'Outsider', email: 'out@hub.test', role: 'admin', active: true },
  { id: INACT, name: 'Gone', email: 'gone@hub.test', role: 'team', active: false, reports_to: MGR },
  { id: UNDER_INACT, name: 'Under gone', email: 'ug@hub.test', role: 'team', active: true, reports_to: INACT },
  { id: LOOP_A, name: 'Loop A', email: 'a@hub.test', role: 'team', active: true, reports_to: LOOP_B },
  { id: LOOP_B, name: 'Loop B', email: 'b@hub.test', role: 'team', active: true, reports_to: LOOP_A },
  { id: LONER, name: 'Loner', email: 'loner@hub.test', role: 'team', active: null },
];
function u(x) { return users.find(function (p) { return p.id === x; }); }

var lib = require('../src/lib/team-activity-server');

async function run() {
  console.log('1. who is under whom');
  var under = lib.peopleUnder(users, MGR).sort();
  check('manager: direct + second level + the team of an inactive report, not the inactive person, not themselves', JSON.stringify(under) === JSON.stringify([REP, SECOND, UNDER_INACT].sort()), under);
  check('a reports_to loop ends (each sees the other, never themselves)', JSON.stringify(lib.peopleUnder(users, LOOP_A)) === JSON.stringify([LOOP_B]));
  check('nobody under a plain team member', lib.peopleUnder(users, SECOND).length === 0);

  console.log('2. access');
  check('super admin → anyone', lib.activityAccess(users, u(SUPER), OUT).ok === true);
  check('super admin → own report allowed (sees everyone)', lib.activityAccess(users, u(SUPER), SUPER).ok === true);
  check('manager → direct report', lib.activityAccess(users, u(MGR), REP).ok === true);
  check('manager → second level', lib.activityAccess(users, u(MGR), SECOND).ok === true);
  var own = lib.activityAccess(users, u(MGR), MGR);
  check('manager → OWN report refused 403', own.ok === false && own.status === 403 && /own/.test(own.error), own);
  var outside = lib.activityAccess(users, u(MGR), OUT);
  check('manager → someone not under them refused 403', outside.ok === false && outside.status === 403, outside);
  var boss = lib.activityAccess(users, u(REP), MGR);
  check('report → their own manager refused', boss.ok === false && boss.status === 403, boss);
  var nonMgr = lib.activityAccess(users, u(SECOND), null);
  check('non-manager refused even for the people list', nonMgr.ok === false && nonMgr.status === 403 && /managers only/.test(nonMgr.error), nonMgr);
  var adminNoTeam = lib.activityAccess(users, u(OUT), REP);
  check('admin role with nobody under them is refused (role alone is not enough)', adminNoTeam.ok === false && adminNoTeam.status === 403, adminNoTeam);
  check('inactive person → 404', lib.activityAccess(users, u(MGR), INACT).status === 404);
  check('bad id → 404', lib.activityAccess(users, u(SUPER), 'x; drop').status === 404);
  check('inactive viewer refused', lib.activityAccess(users, u(INACT), UNDER_INACT).ok === false);
  check('null-active viewer refused', lib.activityAccess(users, u(LONER), null).ok === false);
  var listM = lib.peopleForViewer(users, u(MGR)).map(function (p) { return p.id; });
  check('manager list = only the people under them (no self)', listM.indexOf(MGR) < 0 && listM.indexOf(OUT) < 0 && listM.indexOf(REP) >= 0 && listM.length === 3, listM);
  var listS = lib.peopleForViewer(users, u(SUPER)).map(function (p) { return p.id; });
  check('super admin list = every active person', listS.indexOf(INACT) < 0 && listS.indexOf(LONER) < 0 && listS.indexOf(OUT) >= 0 && listS.indexOf(SUPER) >= 0, listS);

  console.log('3. dates and hours');
  check('default range = last 7 days', JSON.stringify(lib.cleanRange(null, null, '2026-12-06')) === JSON.stringify({ from: '2026-11-30', to: '2026-12-06', days: 7 }));
  check('more than 31 days refused', !!lib.cleanRange('2026-10-01', '2026-12-06').error);
  check('start after end refused', !!lib.cleanRange('2026-12-07', '2026-12-06').error);
  var days = lib.workdays([
    { id: 'a', date: '2026-12-05', login_at: '2026-12-05T13:00:00Z', logout_at: '2026-12-05T17:00:00Z', logout_reason: 'manual' },
    { id: 'b', date: '2026-12-05', login_at: '2026-12-05T15:00:00Z', logout_at: '2026-12-05T18:00:00Z', logout_reason: 'auto_timeout' },
    { id: 'c', date: '2026-12-05', login_at: '2026-12-05T20:00:00Z', logout_at: null, last_seen: '2026-12-05T20:30:00Z', last_active: '2026-12-05T20:45:00Z' },
    { id: 'd', date: '2026-12-04', login_at: '2026-12-04T01:00:00Z', logout_at: '2026-12-05T03:00:00Z', logout_reason: 'manual' },
    { id: 'e', date: '2026-12-03', login_at: '2026-12-03T10:00:00Z', logout_at: null, last_seen: null },
  ]);
  var d5 = days[0];
  check('newest day first', days.map(function (d) { return d.date; }).join(',') === '2026-12-05,2026-12-04,2026-12-03');
  check('overlapping sign-ins counted once: 13–18 (5h) + 20:00–20:45 = 5h45m', d5.minutes === 345, d5.minutes);
  check('first in / last out', d5.first_in === '2026-12-05T13:00:00.000Z' && d5.last_out === '2026-12-05T20:45:00.000Z' && d5.last_out_kind === 'no_sign_out', d5);
  check('idle sign-out by the Hub labelled timed_out', d5.sessions[1].out_kind === 'timed_out');
  check('26h session capped at 16h and marked', days[1].minutes === 960 && days[1].sessions[0].capped === true, days[1]);
  check('no sign-out and never seen → 0 minutes, out unknown', days[2].minutes === 0 && days[2].last_out === null, days[2]);
  // the real 5 Dec shape: the Hub signed them out at 17:36 for idleness, last activity 16:09 → hours end at 16:09
  var idle = lib.workdays([{ id: 'i', date: '2026-12-05', login_at: '2026-12-05T13:08:00Z', logout_at: '2026-12-05T17:36:00Z', last_active: '2026-12-05T16:09:00Z', logout_reason: 'auto_timeout' }]);
  check('Hub idle sign-out: hours stop at the last activity (13:08–16:09 = 3h01m), sign-out time still shown', idle[0].minutes === 181 && idle[0].last_out === '2026-12-05T17:36:00.000Z' && idle[0].sessions[0].idle_from === '2026-12-05T16:09:00.000Z', idle[0]);
  var manualLate = lib.workdays([{ id: 'm', date: '2026-12-05', login_at: '2026-12-05T13:00:00Z', logout_at: '2026-12-05T17:00:00Z', last_active: '2026-12-05T15:00:00Z', logout_reason: 'manual' }]);
  check('own sign-out: hours run to the sign-out they pressed', manualLate[0].minutes === 240, manualLate[0]);

  console.log('4. Hub actions');
  var ev = lib.hubEvent('audit_log', { table_name: 'accounting_invoices', action: 'UPDATE', created_at: '2026-12-05T14:00:00Z', new_values: { invoice_number: 'INV-77', total: 123456.78 }, old_values: { total: 1 } });
  check('audit row → "Changed invoice — INV-77", no amounts', ev.text === 'Changed invoice — INV-77' && JSON.stringify(ev).indexOf('123456') < 0, ev);
  check('payroll table hidden from a manager', lib.hubEvent('audit_log', { table_name: 'warehouse_payroll', action: 'INSERT', created_at: 'x' }, { superAdmin: false }) === null);
  check('payroll table shown to the super admin', !!lib.hubEvent('audit_log', { table_name: 'warehouse_payroll', action: 'INSERT', created_at: 'x' }, { superAdmin: true }));
  check('daily_log login lines skipped (already the IN column)', lib.hubEvent('daily_log', { log_category: 'login', entry_text: 'Logged in', created_at: 'x' }) === null);
  check('vendor bill event → readable', lib.hubEvent('vendor_bill_events', { kind: 'validated', created_at: 'x' }).text === 'Bill — validated');

  console.log('5. NT warehouse');
  var env = { NEXTRADE_FEED_URL: 'https://nextradeindustries.com/api/hub-feed/shipping', NEXTRADE_FEED_TOKEN: 'tok', NEXTRADE_FEED_ALLOW_LIVE: 'yes' };
  check('activity address sits beside the shipping feed', lib.warehouseActivityUrl(env.NEXTRADE_FEED_URL) === 'https://nextradeindustries.com/api/hub-feed/activity');
  var range = { from: '2026-12-01', to: '2026-12-06' };
  var asked = null;
  var r404 = await lib.fetchWarehouseActivity(env, 'Rep@Hub.test ', range, async function (url, init) { asked = { url: url, init: init }; return { status: 404, ok: false }; });
  check('not installed yet → plain message naming Max\'s approval', r404.ok === false && r404.not_installed === true && /Max/.test(r404.error), r404);
  check('token goes in the header, never the address; e-mail lower-cased', asked && asked.init.headers['X-Hub-Feed-Token'] === 'tok' && asked.url.indexOf('tok') < 0 && asked.url.indexOf('email=rep%40hub.test') > 0, asked && asked.url);
  check('redirects refused (token never follows a redirect)', asked && asked.init.redirect === 'error');
  var good = await lib.fetchWarehouseActivity(env, 'rep@hub.test', range, async function () {
    return { status: 200, ok: true, json: async function () { return { ok: true, source: 'nextrade-live', user: { email: 'rep@hub.test' }, events: [
      { at: '2026-12-05T15:00:00Z', module: 'scan_out', action: 'submit', ref: '1002-55' }, { at: '2026-11-01T15:00:00Z', module: 'scan_in', action: 'save' }] }; } };
  });
  check('warehouse events read and kept inside the days asked', good.ok === true && good.events.length === 1 && good.events[0].text === 'scan out — submit · 1002-55' && good.events[0].source === 'NT warehouse', good);
  var wrongCopy = await lib.fetchWarehouseActivity(env, 'rep@hub.test', range, async function () { return { status: 200, ok: true, json: async function () { return { ok: true, source: 'nextrade-staging', events: [] }; } }; });
  check('answer from the wrong warehouse copy refused', wrongCopy.ok === false, wrongCopy);
  var wrongPerson = await lib.fetchWarehouseActivity(env, 'rep@hub.test', range, async function () { return { status: 200, ok: true, json: async function () { return { ok: true, source: 'nextrade-live', user: { email: 'other@hub.test' }, events: [] }; } }; });
  check('answer for a different person refused', wrongPerson.ok === false && /different person/.test(wrongPerson.error), wrongPerson);
  var notSet = await lib.fetchWarehouseActivity({}, 'rep@hub.test', range, async function () { throw new Error('must not be called'); });
  check('feed not set up → says so, nothing sent', notSet.ok === false && /not set up/.test(notSet.error));

  console.log('6. the real route');
  var signedAs = null;
  var dbCalls = [];
  function table(name) {
    var q = { _t: name, _eq: {} };
    var chain = {
      select: function () { return chain; },
      eq: function (c, v) { q._eq[c] = v; return chain; },
      gte: function () { return chain; }, lt: function () { return chain; }, lte: function () { return chain; },
      order: function () { return chain; }, limit: function () { return chain; }, range: function () { return chain; },
      then: function (res, rej) {
        dbCalls.push(q);
        var data = [];
        if (name === 'users') { data = users; }
        if (name === 'session_supervisor_summary_30') { data = [{ id: q._eq.id, days: [{date:'2026-12-05',logged:28800,active:null,idle:null,timeouts:0}] }]; }
        if (name === 'user_sessions' && q._eq.user_id === REP) { data = [{ user_id: REP, id: 's1', date: '2026-12-05', login_at: '2026-12-05T13:00:00Z', logout_at: '2026-12-05T21:00:00Z', logout_reason: 'manual' }]; }
        if (name === 'audit_log' && q._eq.changed_by === REP) { data = [{ table_name: 'tickets', action: 'INSERT', created_at: '2026-12-05T14:00:00Z', new_values: { ticket_number: 'T-9' } }]; }
        return Promise.resolve({ data: data, error: null }).then(res, rej);
      },
    };
    return chain;
  }
  var fakeDb = { from: table, rpc: table };
  var realLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (/lib\/route-guards$/.test(request)) {
      return {
        requireSignedIn: async function () { return signedAs ? { userId: signedAs, authUserId: 'auth-' + signedAs, role: u(signedAs).role, db: fakeDb } : { error: 'Sign in first', status: 401 }; },
        sameCaller: function (who, c) { return !c || String(c).toLowerCase() === String(who.userId).toLowerCase(); },
        guardFail: function (r) { return Response.json({ ok: false, error: r.error }, { status: r.status || 401 }); },
      };
    }
    return realLoad.apply(this, arguments);
  };
  process.env.NEXTRADE_FEED_URL = env.NEXTRADE_FEED_URL; process.env.NEXTRADE_FEED_TOKEN = 'tok'; process.env.NEXTRADE_FEED_ALLOW_LIVE = 'yes';
  var realFetch = global.fetch;
  global.fetch = async function () { return { status: 404, ok: false }; };
  var route = require('../src/app/api/admin/team-activity/route');
  function call(body) { return route.POST({ headers: new Map(), json: async function () { return body; } }).then(async function (r) { return { status: r.status, body: await r.json() }; }); }
  try {
    signedAs = null;
    check('no sign-in → 401', (await call({ action: 'people' })).status === 401);
    signedAs = MGR;
    var ppl = await call({ action: 'people' });
    check('manager people list from the server = people under them', ppl.status === 200 && ppl.body.people.map(function (p) { return p.id; }).sort().join() === [REP, SECOND, UNDER_INACT].sort().join(), ppl.body);
    check('manager opening own report → 403', (await call({ action: 'report', person_id: MGR })).status === 403);
    check('manager opening an outsider → 403', (await call({ action: 'report', person_id: OUT })).status === 403);
    check('someone else\'s user id in the body → 403', (await call({ action: 'report', person_id: REP, user_id: SUPER })).status === 403);
    var rep = await call({ action: 'report', person_id: REP, from: '2026-12-01', to: '2026-12-06' });
    check('manager → report of their report: 200', rep.status === 200 && rep.body.ok === true, rep.body);
    check('report has the day with 8h', rep.body.days && rep.body.days[0].minutes === 480, rep.body.days);
    check('unmeasured day retains login estimate, never zero idle', rep.body.days[0].legacy && rep.body.days[0].idle_seconds === null);
    check('report has the Hub action and the in/out in one timeline', rep.body.timeline && rep.body.timeline.some(function (e) { return e.text === 'Added ticket — T-9'; }) && rep.body.timeline.some(function (e) { return e.source === 'Clock'; }), rep.body.timeline);
    check('warehouse not installed is reported, not hidden', rep.body.warehouse && rep.body.warehouse.ok === false && rep.body.warehouse.not_installed === true, rep.body.warehouse);
    check('every Hub read was filtered to that one person', dbCalls.filter(function (q) { return q._t !== 'users'; }).every(function (q) { return Object.keys(q._eq).length === 1 && q._eq[Object.keys(q._eq)[0]] === REP; }), dbCalls);
    signedAs = SECOND;
    check('non-manager → 403', (await call({ action: 'people' })).status === 403);
    signedAs = OUT;
    check('admin role with nobody under them → 403', (await call({ action: 'report', person_id: REP })).status === 403);
    signedAs = SUPER;
    check('super admin → anyone: 200', (await call({ action: 'report', person_id: OUT })).status === 200);
  } finally { Module._load = realLoad; global.fetch = realFetch; }

  console.log('7. code rules');
  var routeSrc = fs.readFileSync(path.join(ROOT, 'src/app/api/admin/team-activity/route.js'), 'utf8');
  var code = routeSrc.split('\n').filter(function (l) { return !/^\s*\/\//.test(l); }).join('\n');
  check('route: var + concat only (no const/let/arrow/template)', !/\b(const|let)\s/.test(code) && code.indexOf('=>') < 0 && code.indexOf('`') < 0);
  check('route: sign-in checked first', routeSrc.indexOf('requireSignedIn(req)') > 0);
  var panel = fs.readFileSync(path.join(ROOT, 'src/components/TeamActivityPanel.jsx'), 'utf8');
  check('screen calls the route through hubFetch (sends the sign-in)', /hubFetch\('\/api\/admin\/team-activity'/.test(panel) && panel.indexOf('fetch(\'/api/admin/team-activity') < 0);
  var admin = fs.readFileSync(path.join(ROOT, 'src/components/AdminTab.jsx'), 'utf8');
  check('Admin tab imports and mounts the panel', admin.indexOf("import TeamActivityPanel from './TeamActivityPanel'") >= 0 && admin.indexOf('<TeamActivityPanel />') > 0);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) { process.exit(1); }
}
run().catch(function (e) { console.error(e); process.exit(1); });

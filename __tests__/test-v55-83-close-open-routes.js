// Close the open routes (Max, 5 Dec 2026: "Yes, close them now"). Before this build 22 Hub API routes answered anyone who had the
// address, with no sign-in at all; Ask and the conversation log still served a caller with no session ("soft mode").
// PROVES, by CALLING THE REAL ROUTE HANDLERS (the sign-in service, database, Google / Twilio / AI calls are in-memory stand-ins;
// no network, no live data, no SQL):
//   1. no sign-in → 401 (or 403) on all 22 + Ask + conversation log, every method they export;
//   2. the scheduled jobs: CRON_SECRET → let in; a wrong secret, or a person's sign-in on a scheduler-only route → refused;
//   3. the right signed-in person → let through the door (not 401 / 403); the wrong person (other user id, missing role or permission,
//      a table outside the Translation panel list) → refused; a Tax pack accountant → refused everywhere here;
//   4. Gmail connect only with a signed 15-minute link from /api/gmail/connect-start; the callback refuses any other state;
//   5. Twilio-only answers need a valid X-Twilio-Signature; /api/plaid/match stays 410 Gone with no data;
//   6. the screens send the sign-in (hubFetch / token header) to every one of these routes.
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var Module = require('module');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

var AUTH = '11111111-2222-4333-8444-555555555555';   // the sign-in id
var PROF = '66666666-7777-4888-8999-aaaaaaaaaaaa';   // the Hub user id (differs on purpose)
var OTHER = '99999999-8888-4777-8666-555555555555';  // someone else
var TOKEN = 'eyJhbGciOiJIUzI1NiJ9.dGVzdA.sig-person';
var CRON = 'test-cron-secret-0123456789abcdef';
var TW_TOKEN = 'twilio-test-token';
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-test';
process.env.CRON_SECRET = CRON;
process.env.GOOGLE_CLIENT_ID = 'gid.test';
process.env.GOOGLE_CLIENT_SECRET = 'google-client-secret-test';
process.env.GOOGLE_REDIRECT_URI = 'https://hub.test/api/gmail/callback';
process.env.TWILIO_AUTH_TOKEN = TW_TOKEN;
process.env.ANTHROPIC_API_KEY = 'sk-test';
process.env.OPENAI_API_KEY = 'sk-test';
delete process.env.SKIP_TWILIO_SIGNATURE;
delete process.env.NEXT_PUBLIC_APP_URL;

// ---- in-memory database: every query chain works; rows come from `state`; every call is recorded
var state = { role: 'team', grants: [], memRow: null, ackRow: null };
var calls = [];
function rowsFor(table) {
  if (table === 'users') { return [{ id: PROF, role: state.role, name: 'Test Person', email: 't@hub.test' }]; }
  if (table === 'module_permissions') { return state.grants.map(function (g) { return { module_name: g, has_access: true }; }); }
  if (table === 'ai_memory') { return state.memRow ? [state.memRow] : []; }
  if (table === 'team_reminders') { return state.ackRow ? [state.ackRow] : []; }
  return [];
}
function chain(table) {
  var p = new Proxy(function () {}, {
    get: function (t, k) {
      if (k === 'then') { return function (res, rej) { return Promise.resolve({ data: rowsFor(table), error: null, count: 0 }).then(res, rej); }; }
      if (k === 'maybeSingle' || k === 'single') { return function () { calls.push({ table: table, m: k }); return Promise.resolve({ data: rowsFor(table)[0] || null, error: null }); }; }
      return function () { calls.push({ table: table, m: String(k), args: Array.prototype.slice.call(arguments) }); return p; };
    }
  });
  return p;
}
var fakeDb = {
  auth: { getUser: function (t) { return Promise.resolve(t === TOKEN ? { data: { user: { id: AUTH, email: 't@hub.test' } }, error: null } : { data: { user: null }, error: { message: 'bad token' } }); } },
  rpc: function (name) { return Promise.resolve(name === 'bank_visibility_profile_for_identity' ? { data: [{ profile_id: PROF }], error: null } : { data: null, error: null }); },
  from: function (t) { return chain(t); },
  storage: { from: function () { return { upload: function () { return Promise.resolve({ data: null, error: null }); } }; } },
};
global.__CLOSE_FAKE_CLIENT = function () { return fakeDb; };

// @supabase/supabase-js + no-store-db → the stand-in (stub written to this folder, removed at the end)
var stubPath = path.join(__dirname, '.close-open-routes-db-stub.js');
fs.writeFileSync(stubPath, 'var f = function () { return global.__CLOSE_FAKE_CLIENT.apply(null, arguments); };\nmodule.exports = { createClient: f, createNoStoreClient: f };\n');
var noStorePath = path.join(ROOT, 'src', 'lib', 'no-store-db.js');
var origResolve = Module._resolveFilename;
Module._resolveFilename = function (request) {
  if (request === '@supabase/supabase-js') { return stubPath; }
  var r = origResolve.apply(this, arguments);
  return r === noStorePath ? stubPath : r;
};

// ---- every outside call (Google, Twilio, AI, mail) answered here; never the network
var outside = [];
global.fetch = function (url) {
  outside.push(String(url));
  return Promise.resolve(new Response(JSON.stringify({ content: [{ type: 'text', text: '{}' }], choices: [{ message: { content: '{}' } }], access_token: 'x', messages: [], id: 'x' }), { status: 200, headers: { 'content-type': 'application/json' } }));
};

function route(p) { return require(path.join(ROOT, 'src', 'app', 'api', p, 'route.js')); }
function mkReq(p, o) {
  o = o || {};
  var h = Object.assign({ 'user-agent': 'Mozilla/5.0 test', origin: 'https://hub.test' }, o.headers || {});
  if (o.token) { h.authorization = 'Bearer ' + o.token; }
  if (o.cron) { h.authorization = 'Bearer ' + o.cron; }
  var init = { method: o.method || 'GET', headers: h };
  if (o.body !== undefined) { init.body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body); if (!h['content-type']) { h['content-type'] = 'application/json'; } }
  return new Request('https://hub.test' + p, init);
}
async function call(p, method, o) {
  o = o || {};
  var mod = route(p);
  var fn = mod[method];
  if (typeof fn !== 'function') { return { status: -1, body: 'no ' + method }; }
  var url = '/api/' + p + (o.query || '');
  var res;
  try { res = await fn(mkReq(url, Object.assign({ method: method }, o))); } catch (e) { return { status: -2, body: 'threw: ' + (e && e.message) }; }
  var text = ''; try { text = await res.text(); } catch (e2) { text = ''; }
  return { status: res.status, body: text, headers: res.headers };
}
function refused(r) { return r.status === 401 || r.status === 403; }
function letIn(r) { return r.status !== 401 && r.status !== 403 && r.status > 0; }

// ---- the routes and what each one exports (checked against the files below)
var CLOSED = [
  ['ask/diag', ['GET']], ['categorize', ['GET', 'POST']], ['categorize-sales', ['GET', 'POST']], ['email/send', ['POST']],
  ['events/generate-occurrences', ['GET', 'POST']], ['gmail/inbox', ['GET']], ['gmail/send', ['POST']], ['hr-report/coach', ['GET', 'POST']],
  ['hr-report/review', ['POST']], ['hr/performance-review', ['POST']], ['login-event', ['GET', 'POST']], ['memory', ['GET', 'POST']],
  ['nadia/acknowledge', ['GET', 'POST']], ['nadia/watch', ['GET', 'POST']], ['nexpac-match', ['POST']], ['phone/health', ['GET', 'POST']],
  ['plaid/env', ['GET']], ['reminders/dispatch', ['GET', 'POST']], ['social/dispatch', ['GET', 'POST']], ['translate', ['POST']],
  ['ask', ['GET', 'POST']], ['conversation-log', ['GET']], ['gmail/connect-start', ['POST']]
];
// the two Gmail OAuth hops (a browser popup / Google's redirect carry no sign-in header: a signed state instead) + the 410 stub
var STATE_SIGNED = ['gmail/connect', 'gmail/callback'];
var GONE = ['plaid/match'];

(async function () {
  try {
    console.log('0. the list is complete');
    CLOSED.forEach(function (c) {
      var s = read('src/app/api/' + c[0] + '/route.js');
      var exported = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].filter(function (m) { return new RegExp('export (async )?function ' + m + '\\b').test(s); });
      check(c[0] + ': exports exactly ' + c[1].join('+'), exported.join() === c[1].join(), exported);
    });

    console.log('1. no sign-in → refused (every method)');
    var noSess = [];
    for (var i = 0; i < CLOSED.length; i++) {
      for (var j = 0; j < CLOSED[i][1].length; j++) {
        var m = CLOSED[i][1][j];
        var body = m === 'GET' ? undefined : (CLOSED[i][0] === 'ask' ? { question: 'hello', userId: PROF } : { user_id: PROF, userId: PROF, action: 'predict', op: 'create', content: 'x', texts: [{ text: 'x' }] });
        var r = await call(CLOSED[i][0], m, { body: body, query: CLOSED[i][0] === 'conversation-log' ? '?userId=' + PROF : '' });
        if (!refused(r)) { noSess.push(CLOSED[i][0] + ' ' + m + ' → ' + r.status + ' ' + r.body.slice(0, 80)); }
      }
    }
    check('all ' + CLOSED.length + ' routes refuse a caller with no sign-in (401/403), every method', noSess.length === 0, noSess);
    var wrongTok = await call('memory', 'GET', { token: 'not-a-real-token', query: '?userId=' + PROF });
    check('a made-up token is refused (401)', wrongTok.status === 401, wrongTok);

    console.log('2. scheduled jobs');
    var CRON_GET = ['categorize', 'events/generate-occurrences', 'nadia/watch', 'reminders/dispatch', 'social/dispatch'];
    for (var c1 = 0; c1 < CRON_GET.length; c1++) {
      var withSecret = await call(CRON_GET[c1], 'GET', { cron: CRON });
      var wrongSecret = await call(CRON_GET[c1], 'GET', { cron: CRON + 'x' });
      check(CRON_GET[c1] + ' GET: CRON_SECRET → in (' + withSecret.status + '); wrong secret → refused (' + wrongSecret.status + ')', letIn(withSecret) && refused(wrongSecret), [withSecret.body.slice(0, 120), wrongSecret.body.slice(0, 120)]);
    }
    var vj = JSON.parse(read('vercel.json'));
    var crons = (vj.crons || []).map(function (c) { return c.path.split('?')[0]; });
    check('the timers in vercel.json for these routes are all GET routes that take CRON_SECRET', ['/api/categorize', '/api/events/generate-occurrences', '/api/reminders/dispatch', '/api/nadia/watch'].every(function (p) { return crons.indexOf(p) >= 0; }) && crons.indexOf('/api/social/dispatch') < 0, crons);
    state.role = 'super_admin';
    var nwUser = await call('nadia/watch', 'GET', { token: TOKEN });
    var sdUser = await call('social/dispatch', 'GET', { token: TOKEN });
    var sdUserPost = await call('social/dispatch', 'POST', { token: TOKEN, body: {} });
    var sdCronPost = await call('social/dispatch', 'POST', { cron: CRON, body: {} });
    check('scheduler-only: nadia/watch GET and social/dispatch GET + POST refuse even a super admin sign-in; CRON_SECRET POST is let in', nadiaRefusedAll([nwUser, sdUser, sdUserPost]) && letIn(sdCronPost), [nwUser.status, sdUser.status, sdUserPost.status, sdCronPost.status]);
    var cronAsPerson = await call('memory', 'GET', { cron: CRON, query: '?userId=' + PROF });
    check('the CRON_SECRET is not a sign-in on person routes (memory → 401)', cronAsPerson.status === 401, cronAsPerson);

    console.log('3. the right person is let in, the wrong one refused');
    state.role = 'team'; state.grants = [];
    var teamIn = [
      ['categorize', 'GET', {}], ['categorize-sales', 'POST', { body: { action: 'predict', invoice_id: 'x' } }], ['email/send', 'POST', { body: { to: 'a@b.test', subject: 's', html: 'b', userId: OTHER } }],
      ['events/generate-occurrences', 'GET', {}], ['events/generate-occurrences', 'POST', { body: {} }], ['gmail/inbox', 'GET', { query: '?maxResults=1&userId=' + OTHER }],
      ['gmail/send', 'POST', { body: { to: 'a@b.test', subject: 'x', body: 'y', userId: OTHER } }], ['hr-report/coach', 'GET', {}], ['hr-report/coach', 'POST', { body: { name: 'A' } }],
      ['login-event', 'POST', { body: { user_id: OTHER, event_type: 'heartbeat' } }], ['memory', 'GET', { query: '?userId=' + PROF }], ['memory', 'GET', { query: '?userId=' + AUTH }],
      ['nadia/acknowledge', 'GET', { query: '?user_id=' + PROF }], ['nadia/watch', 'POST', { body: {} }], ['nexpac-match', 'POST', { body: { expected: [], actual: [] } }],
      ['plaid/env', 'GET', {}], ['reminders/dispatch', 'GET', {}], ['reminders/dispatch', 'POST', { body: { limit: 5 } }], ['translate', 'POST', { body: { action: 'batch_translate', texts: [{ text: 'x' }] } }],
      ['translate', 'POST', { body: { action: 'get_stats' } }], ['conversation-log', 'GET', { query: '?userId=' + PROF }], ['conversation-log', 'GET', { query: '?userId=' + AUTH }],
      ['gmail/connect-start', 'POST', { body: {} }], ['ask', 'POST', { body: { question: 'hello', userId: PROF } }]
    ];
    var notIn = [];
    for (var t = 0; t < teamIn.length; t++) {
      var rr = await call(teamIn[t][0], teamIn[t][1], Object.assign({ token: TOKEN }, teamIn[t][2]));
      if (!letIn(rr)) { notIn.push(teamIn[t][0] + ' ' + teamIn[t][1] + ' → ' + rr.status + ' ' + rr.body.slice(0, 160)); }
    }
    check('a signed-in team member gets through the door on the ' + teamIn.length + ' everyday calls (incl. Ask and conversation log with a sign-in id ≠ Hub id)', notIn.length === 0, notIn);

    var teamOut = [
      ['ask/diag', 'GET', {}, 'super admin only'], ['ask', 'GET', {}, 'status page: super admin only'], ['categorize', 'POST', {}, 'admin only'], ['categorize-sales', 'GET', {}, 'super admin only'],
      ['categorize-sales', 'POST', { body: { action: 'backfill' } }, 'backfill writes categories: super admin only'], ['hr-report/review', 'POST', { body: {} }, 'needs the HR Report permission'],
      ['hr/performance-review', 'POST', { body: { requester_id: OTHER, user_id: PROF } }, 'requester must be the signed-in person'],
      ['hr/performance-review', 'POST', { body: { requester_id: PROF, user_id: PROF, period_start: '2026-11-01', period_end: '2026-11-30' } }, 'manager-level only (unchanged rule)'],
      ['login-event', 'GET', { query: '?summary=1' }, 'online list is admin only'], ['memory', 'GET', { query: '?userId=' + OTHER }, 'someone else’s memory'],
      ['memory', 'GET', { query: '?settings=1&userId=' + PROF }, 'settings: super admin only'], ['memory', 'POST', { body: { op: 'save_settings', userId: PROF, settings: {} } }, 'save settings: super admin only'],
      ['memory', 'POST', { body: { op: 'create', userId: OTHER, content: 'x' } }, 'write as someone else'], ['memory', 'POST', { body: { op: 'create', userId: PROF, owner_user_id: OTHER, content: 'x' } }, 'save for someone else'],
      ['nadia/acknowledge', 'GET', { query: '?user_id=' + OTHER }, 'someone else’s list'], ['nadia/watch', 'POST', { body: { user_id: OTHER } }, 'scan someone else'],
      ['phone/health', 'GET', {}, 'settings page: super admin only'], ['conversation-log', 'GET', { query: '?userId=' + OTHER }, 'someone else’s conversation'],
      ['translate', 'POST', { body: { action: 'fetch_untranslated', table: 'treasury' } }, 'reading records: admin only'],
      ['translate', 'POST', { body: { action: 'batch_translate', texts: [{ id: 1, text: 'x' }], table: 'treasury', column: 'description' } }, 'writing records: admin only'],
      ['ask', 'POST', { body: { question: 'hello', userId: OTHER } }, 'Ask as someone else']
    ];
    var leaks = [];
    for (var u = 0; u < teamOut.length; u++) {
      var ro = await call(teamOut[u][0], teamOut[u][1], Object.assign({ token: TOKEN }, teamOut[u][2]));
      if (!refused(ro)) { leaks.push(teamOut[u][0] + ' ' + teamOut[u][1] + ' (' + teamOut[u][3] + ') → ' + ro.status + ' ' + ro.body.slice(0, 120)); }
    }
    check('a team member is refused on the ' + teamOut.length + ' calls that need a role, a permission or their own id', leaks.length === 0, leaks);

    state.memRow = { id: 'm1', user_id: OTHER, target_user_id: null, created_by: OTHER };
    var dis1 = await call('memory', 'POST', { token: TOKEN, body: { op: 'dismiss', id: 'm1', userId: PROF } });
    var upd1 = await call('memory', 'POST', { token: TOKEN, body: { op: 'update', id: 'm1', userId: PROF, content: 'x' } });
    state.memRow = { id: 'm2', user_id: OTHER, target_user_id: PROF, created_by: OTHER };
    var ack2 = await call('memory', 'POST', { token: TOKEN, body: { op: 'acknowledge', id: 'm2', userId: PROF } });
    check('memory: someone else’s item cannot be dismissed / changed (403); an item sent to me can be acknowledged', dis1.status === 403 && upd1.status === 403 && letIn(ack2), [dis1.status, upd1.status, ack2.status]);
    state.memRow = { id: 'm3', user_id: OTHER, target_user_id: OTHER };
    var nack1 = await call('nadia/acknowledge', 'POST', { token: TOKEN, body: { table: 'ai_memory', id: 'm3', user_id: PROF } });
    var nack2 = await call('nadia/acknowledge', 'POST', { token: TOKEN, body: { table: 'ai_memory', id: 'm3', user_id: OTHER } });
    state.memRow = { id: 'm4', user_id: OTHER, target_user_id: PROF };
    var nack3 = await call('nadia/acknowledge', 'POST', { token: TOKEN, body: { table: 'ai_memory', id: 'm4', user_id: PROF } });
    state.ackRow = { id: 'r1', assigned_to: null, target_users: 'all' };
    var nack4 = await call('nadia/acknowledge', 'POST', { token: TOKEN, body: { table: 'team_reminders', id: 'r1', user_id: PROF } });
    state.ackRow = { id: 'r2', assigned_to: OTHER, target_users: OTHER };
    var nack5 = await call('nadia/acknowledge', 'POST', { token: TOKEN, body: { table: 'team_reminders', id: 'r2', user_id: PROF } });
    state.memRow = null; state.ackRow = null;
    check('Nadia acknowledge: not my item → 403, as someone else → 403; my item / an all-team reminder → in; someone else’s reminder → 403', nack1.status === 403 && nack2.status === 403 && letIn(nack3) && letIn(nack4) && nack5.status === 403, [nack1.status, nack2.status, nack3.status, nack4.status, nack5.status]);

    calls = [];
    await call('login-event', 'POST', { token: TOKEN, body: { user_id: OTHER, event_type: 'login' } });
    var ins = calls.filter(function (c) { return c.table === 'login_events' && (c.m === 'insert' || c.m === 'upsert'); });
    var insText = JSON.stringify(ins);
    check('login-event writes the row for the SIGNED-IN person, never the user_id in the body', ins.length > 0 && insText.indexOf(PROF) >= 0 && insText.indexOf(OTHER) < 0, ins);

    calls = [];
    await call('gmail/inbox', 'GET', { token: TOKEN, query: '?userId=' + OTHER });
    await call('gmail/send', 'POST', { token: TOKEN, body: { to: 'a@b.test', subject: 'x', body: 'y', userId: OTHER } });
    var mail = calls.filter(function (c) { return c.table === 'email_accounts'; });
    var mailText = JSON.stringify(mail);
    check('Gmail inbox / send look up the SIGNED-IN person’s mailbox only (the userId sent is ignored)', mail.length >= 2 && mailText.indexOf(OTHER) < 0 && mailText.indexOf(PROF) >= 0 && mail.filter(function (c) { return c.m === 'in'; }).length >= 2, mail.map(function (c) { return c.m; }));

    state.grants = ['HR Report'];
    var hrOk = await call('hr-report/review', 'POST', { token: TOKEN, body: {} });
    state.grants = [];
    check('HR Report review: let in once the HR Report permission is on', letIn(hrOk), hrOk.status + ' ' + hrOk.body.slice(0, 120));

    state.role = 'admin';
    var adminIn = [
      ['categorize', 'POST', {}], ['login-event', 'GET', { query: '?summary=1' }], ['hr/performance-review', 'POST', { body: { requester_id: PROF, user_id: PROF, period_start: '2026-11-01', period_end: '2026-11-30' } }],
      ['translate', 'POST', { body: { action: 'fetch_untranslated', table: 'treasury', arCol: 'description', enCol: 'description_en' } }],
      ['translate', 'POST', { body: { action: 'batch_translate', texts: [{ id: 1, text: 'x' }], table: 'customers', column: 'name' } }]
    ];
    var adminNotIn = [];
    for (var a = 0; a < adminIn.length; a++) {
      var ra = await call(adminIn[a][0], adminIn[a][1], Object.assign({ token: TOKEN }, adminIn[a][2]));
      if (!letIn(ra)) { adminNotIn.push(adminIn[a][0] + ' ' + adminIn[a][1] + ' → ' + ra.status + ' ' + ra.body.slice(0, 120)); }
    }
    check('an admin is let in on the admin calls', adminNotIn.length === 0, adminNotIn);
    var badT1 = await call('translate', 'POST', { token: TOKEN, body: { action: 'fetch_untranslated', table: 'users', arCol: 'email', enCol: 'password' } });
    var badT2 = await call('translate', 'POST', { token: TOKEN, body: { action: 'batch_translate', texts: [{ id: 1, text: 'x' }], table: 'users', column: 'role' } });
    var badT3 = await call('translate', 'POST', { token: TOKEN, body: { action: 'fetch_untranslated', table: 'treasury', arCol: 'description', enCol: 'description_en.is.null,id.gt.0' } });
    check('translate: a table / column outside the Translation panel list is refused (400), even for an admin', badT1.status === 400 && badT2.status === 400 && badT3.status === 400, [badT1.status, badT2.status, badT3.status]);

    state.role = 'super_admin';
    var superIn = [
      ['ask/diag', 'GET', {}], ['ask', 'GET', {}], ['categorize-sales', 'GET', {}], ['categorize-sales', 'POST', { body: { action: 'learn' } }], ['phone/health', 'GET', {}],
      ['memory', 'GET', { query: '?settings=1&userId=' + PROF }], ['memory', 'GET', { query: '?all=1&userId=' + PROF }], ['nadia/watch', 'POST', { body: { user_id: OTHER } }]
    ];
    var superNotIn = [];
    for (var s1 = 0; s1 < superIn.length; s1++) {
      var rs = await call(superIn[s1][0], superIn[s1][1], Object.assign({ token: TOKEN }, superIn[s1][2]));
      if (!letIn(rs)) { superNotIn.push(superIn[s1][0] + ' ' + superIn[s1][1] + ' → ' + rs.status + ' ' + rs.body.slice(0, 120)); }
    }
    check('the super admin is let in on the super-admin calls', superNotIn.length === 0, superNotIn);
    state.memRow = { id: 'm5', user_id: OTHER, target_user_id: OTHER, created_by: OTHER };
    var supDis = await call('memory', 'POST', { token: TOKEN, body: { op: 'dismiss', id: 'm5', userId: PROF } });
    state.memRow = null;
    check('the super admin can still dismiss anyone’s memory item', letIn(supDis), supDis.status);

    state.role = 'accountant';
    var acctLeaks = [];
    var acctTry = [['memory', 'GET', { query: '?userId=' + PROF }], ['plaid/env', 'GET', {}], ['translate', 'POST', { body: { action: 'get_stats' } }], ['login-event', 'POST', { body: {} }],
      ['gmail/inbox', 'GET', {}], ['email/send', 'POST', { body: { to: 'a@b.test' } }], ['conversation-log', 'GET', { query: '?userId=' + PROF }], ['reminders/dispatch', 'GET', {}],
      ['hr-report/coach', 'GET', {}], ['nexpac-match', 'POST', { body: {} }], ['gmail/connect-start', 'POST', { body: {} }], ['ask', 'POST', { body: { question: 'hi' } }]];
    for (var q = 0; q < acctTry.length; q++) {
      var rq = await call(acctTry[q][0], acctTry[q][1], Object.assign({ token: TOKEN }, acctTry[q][2]));
      if (rq.status !== 403) { acctLeaks.push(acctTry[q][0] + ' ' + acctTry[q][1] + ' → ' + rq.status); }
    }
    check('a Tax pack accountant is refused (403) on these routes too (the fence sits in the same sign-in check)', acctLeaks.length === 0, acctLeaks);
    state.role = 'team';

    console.log('4. Gmail connect: a signed 15-minute link only');
    var GS = require('../src/lib/gmail-oauth-state.js');
    var start = await call('gmail/connect-start', 'POST', { token: TOKEN, body: {} });
    var startJ = {}; try { startJ = JSON.parse(start.body); } catch (e) { startJ = {}; }
    var st = startJ.url ? decodeURIComponent(startJ.url.split('state=')[1] || '') : '';
    check('connect-start gives a link whose state is the signed-in person’s sign-in id', start.status === 200 && GS.readState(st, GS.stateSecret(process.env), Date.now()) === AUTH, startJ);
    var c0 = await call('gmail/connect', 'GET', {});
    var c1 = await call('gmail/connect', 'GET', { query: '?userId=' + OTHER });
    var c2 = await call('gmail/connect', 'GET', { query: '?state=' + encodeURIComponent(st.slice(0, -2) + 'xx') });
    var c3 = await call('gmail/connect', 'GET', { query: '?state=' + encodeURIComponent(GS.signState(AUTH, GS.stateSecret(process.env), Date.now() - 16 * 60000)) });
    var c4 = await call('gmail/connect', 'GET', { query: '?state=' + encodeURIComponent(st) });
    var loc = (c4.headers && c4.headers.get('location')) || '';
    check('connect: no state / a typed user id / a changed state / an expired state → 403; the signed link → Google, same state passed on', c0.status === 403 && c1.status === 403 && c2.status === 403 && c3.status === 403 && (c4.status === 307 || c4.status === 302) && loc.indexOf('accounts.google.com') >= 0 && loc.indexOf('state=' + encodeURIComponent(st)) >= 0, [c0.status, c1.status, c2.status, c3.status, c4.status, loc.slice(0, 60)]);
    outside = [];
    var cb1 = await call('gmail/callback', 'GET', { query: '?code=abc&state=' + OTHER });
    var cbOutside = outside.length;
    var cb2 = await call('gmail/callback', 'GET', { query: '?code=abc&state=' + encodeURIComponent(st) });
    check('callback: a state that is not our signed one is refused BEFORE the code is exchanged; the signed one goes on', cb1.status === 403 && cbOutside === 0 && cb2.status !== 403, [cb1.status, cbOutside, cb2.status]);

    console.log('5. Twilio-only answers + the 410 stub');
    function twSig(url, form) { var d = url; Object.keys(form).sort().forEach(function (k) { d += k + form[k]; }); return crypto.createHmac('sha1', TW_TOKEN).update(Buffer.from(d, 'utf-8')).digest('base64'); }
    var hUrl = 'https://hub.test/api/phone/health';
    var form = { CallSid: 'CA1', From: '+15550000000' };
    var fBody = Object.keys(form).map(function (k) { return k + '=' + encodeURIComponent(form[k]); }).join('&');
    var tw1 = await call('phone/health', 'POST', { body: fBody, headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': twSig(hUrl, form), 'user-agent': 'TwilioProxy/1.1' } });
    var tw2 = await call('phone/health', 'POST', { body: fBody, headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': 'forged', 'user-agent': 'TwilioProxy/1.1' } });
    var tw3 = await call('phone/health', 'GET', { headers: { 'x-twilio-signature': twSig(hUrl, {}), 'user-agent': 'TwilioProxy/1.1' } });
    var tw4 = await call('phone/health', 'GET', { headers: { 'user-agent': 'TwilioProxy/1.1' } });
    check('phone health: valid Twilio signature → TwiML (GET + POST); forged / missing → refused', tw1.status === 200 && tw1.body.indexOf('<Response>') >= 0 && tw2.status === 403 && tw3.status === 200 && tw3.body.indexOf('<Response>') >= 0 && refused(tw4), [tw1.status, tw2.status, tw3.status, tw4.status]);
    var g1 = await call('plaid/match', 'POST', { body: {} });
    var g2 = await call('plaid/match', 'DELETE', {});
    var gj = {}; try { gj = JSON.parse(g1.body); } catch (e) { gj = {}; }
    check('plaid/match stays 410 Gone and returns no data (error + disabled only)', g1.status === 410 && g2.status === 410 && Object.keys(gj).sort().join() === 'disabled,error', gj);
    STATE_SIGNED.concat(GONE).forEach(function (p) { check(p + ' exists', fs.existsSync(path.join(ROOT, 'src/app/api', p, 'route.js'))); });

    console.log('6. the screens send the sign-in');
    var srcFiles = [];
    (function walk(d) { fs.readdirSync(d, { withFileTypes: true }).forEach(function (e) { var p = path.join(d, e.name); if (e.isDirectory()) { if (p.indexOf(path.join('src', 'app', 'api')) < 0) { walk(p); } } else if (/\.(jsx|js)$/.test(e.name)) { srcFiles.push(p); } }); })(path.join(ROOT, 'src'));
    var NAMES = CLOSED.map(function (c) { return c[0]; }).filter(function (n) { return n !== 'ask'; });
    var plain = [];
    srcFiles.forEach(function (f) {
      var s = fs.readFileSync(f, 'utf8');
      var re = /(^|[^A-Za-z_])fetch\(\s*['"`]\/api\/([a-z0-9\-\/]+)/g; var mm;
      while ((mm = re.exec(s)) !== null) {
        var target = mm[2].replace(/\/$/, '');
        if (NAMES.indexOf(target) >= 0 || target === 'ask') {
          var around = s.slice(mm.index, mm.index + 400);
          if (!(target === 'login-event' && /authHeaderNow\(\)|Authorization: 'Bearer ' \+ s\.access_token/.test(around))) { plain.push(path.relative(ROOT, f) + ' → /api/' + target); }
        }
      }
      if (/sendBeacon\(\s*['"]\/api\/login-event/.test(s)) { plain.push(path.relative(ROOT, f) + ' → sendBeacon login-event'); }
    });
    check('no screen calls these routes with a plain fetch / beacon (hubFetch, or the token header on the closing-page events)', plain.length === 0, plain);
    var sc = read('src/components/SettingsTab.jsx') + read('src/components/CommunicationsTab.jsx');
    check('Connect Gmail buttons use the signed link (openGmailConnect), never ?userId=', (sc.match(/openGmailConnect\(\)/g) || []).length >= 2 && sc.indexOf("'/api/gmail/connect'") < 0);
    var pg = read('src/app/page.jsx');
    check('page: the closing-page log-out events use fetch keepalive + the token', /fetch\('\/api\/login-event', \{ method: 'POST', headers: Object\.assign\(\{ 'Content-Type': 'application\/json' \}, authHeaderNow\(\)\)[^\n]*keepalive: true/.test(pg) && /import \{ authHeaderNow \} from '\.\.\/lib\/session-token'/.test(pg));
  } catch (e) {
    fail++; console.log('  ✗ test crashed: ' + (e && e.stack));
  } finally {
    try { fs.unlinkSync(stubPath); } catch (e3) { /* gone */ }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();

function nadiaRefusedAll(list) { return list.every(function (r) { return refused(r); }); }

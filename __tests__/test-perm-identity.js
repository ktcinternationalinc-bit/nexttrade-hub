// perm-identity (GM job, 4 Dec — security / data integrity). assertPermission trusted the userId a route passed in, and 13 routes
// pass the id the browser puts in the request body (e.g. /api/wave/import-customers takes body.userId), so anyone who knew a super
// admin's id could act as them. Now: a sign-in token present → the caller is the VERIFIED person, a different id is refused; no token →
// REFUSED 403 since step 3 (counted + logged per route; ACT/ACW only logged it); the CRON bearer is unchanged. Runs the REAL server-permissions.js and the REAL
// import-customers route on the in-memory db (no network: the token check and Wave are stand-ins). No live data, no SQL.
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
require('sucrase/register');
var FakeDb = require('./fake-supabase').FakeDb;

var SUPER = 'aaaaaaaa-0000-4000-8000-000000000001';
var STAFF = 'bbbbbbbb-0000-4000-8000-000000000002';
var OTHER = 'cccccccc-0000-4000-8000-000000000003';
var JWT_SUPER = 'eyJhbGciOiJIUzI1NiJ9.c3VwZXI.sig-super';
var JWT_STAFF = 'eyJhbGciOiJIUzI1NiJ9.c3RhZmY.sig-staff';
var JWT_BAD = 'eyJhbGciOiJIUzI1NiJ9.YmFk.sig-bad';
var JWT_DOWN = 'eyJhbGciOiJIUzI1NiJ9.ZG93bg.sig-down';
var CRON = 'cron-secret-for-perm-identity-tests';

var db = new FakeDb();
db.t.users = [{ id: SUPER, role: 'super_admin' }, { id: STAFF, role: 'team' }, { id: OTHER, role: 'team' }];
db.t.module_permissions = [
  { user_id: STAFF, module_name: 'wave.settings.manage', has_access: true },
  { user_id: OTHER, module_name: 'wave.import.run', has_access: true },
];
db.t.businesses = [{ id: 'biz-1', created_at: '2026-01-01' }];
db.t.accounting_customers = [];

// stand-ins: Supabase client = the in-memory db; Wave answers one customer page
function stub(p, exportsValue) { var id = require.resolve(p); require.cache[id] = { id: id, filename: id, loaded: true, exports: exportsValue }; }
stub('@supabase/supabase-js', { createClient: function () { return db; } });
var waveCalls = 0;
global.fetch = function () {
  waveCalls++;
  return Promise.resolve({ status: 200, ok: true, json: function () { return Promise.resolve({ data: { business: { customers: { pageInfo: { currentPage: 1, totalPages: 1, totalCount: 1 }, edges: [{ node: { id: 'wave-cust-1', name: 'Test Customer', email: null, phone: null } }] } } } }); } });
};
process.env.CRON_SECRET = CRON;
process.env.WAVE_ACCESS_TOKEN = 'wave-test-token';
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.invalid';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-test';

var sp = require('../src/lib/server-permissions');
var bv = require('../src/lib/bank-visibility');
var verifierCalls = 0;
sp.setPermissionIdentityVerifierForTests(function (token) {
  verifierCalls++;
  if (token === JWT_SUPER) { return { profileId: SUPER.toUpperCase() }; } // case must not matter
  if (token === JWT_STAFF) { return { profileId: STAFF }; }
  if (token === JWT_DOWN) { var e5 = new Error('down'); e5.status = 503; throw e5; }
  var e = new Error('bad'); e.status = 401; throw e;
});
var warnings = [];
var realWarn = console.warn;
console.warn = function (line) { warnings.push(String(line)); };

function req(url, bearer, body) {
  var h = { 'content-type': 'application/json' };
  if (bearer) { h.authorization = 'Bearer ' + bearer; }
  return new Request('https://hub.test' + url, { method: 'POST', headers: h, body: JSON.stringify(body || {}) });
}
var passed = 0;
function ok(label, cond) { assert.ok(cond, label); passed++; console.log('✓ ' + label); }

(async function () {
  try {
    var r;
    // ---- 1. a sign-in token decides who the caller is ----
    r = await sp.assertPermission(db, STAFF, 'wave.settings.manage', req('/api/wave/bind-business', JWT_STAFF));
    ok('1a token + the same id → allowed by the person\'s own switch', r.ok === true && r.via === 'permission');
    r = await sp.assertPermission(db, SUPER, 'wave.settings.manage', req('/api/wave/bind-business', JWT_STAFF));
    ok('1b token of staff + body id of the super admin → refused 403 (the reported hole)', r.ok === false && r.status === 403 && /not the signed-in user/.test(r.error));
    r = await sp.assertPermission(db, null, 'wave.settings.manage', req('/api/wave/bind-business', JWT_STAFF));
    ok('1c token + no id → the verified person is used', r.ok === true && r.via === 'permission');
    r = await sp.assertPermission(db, null, 'wave.import.run', req('/api/wave/import-customers', JWT_STAFF));
    ok('1d token + no id + a switch the person lacks → refused (never upgraded)', r.ok === false && r.status === 403);
    r = await sp.assertPermission(db, SUPER.toLowerCase(), 'wave.import.run', req('/api/wave/import-customers', JWT_SUPER));
    ok('1e id compared without case', r.ok === true && r.via === 'super_admin');
    r = await sp.assertPermission(db, SUPER, 'wave.settings.manage', req('/api/wave/bind-business', JWT_BAD));
    ok('1f a token that fails the check → refused 401 even with the super admin id', r.ok === false && r.status === 401 && /Sign in again/.test(r.error));
    r = await sp.assertPermission(db, SUPER, 'wave.settings.manage', req('/api/wave/bind-business', JWT_DOWN));
    ok('1g the check cannot run → refused 503, nothing shown or changed', r.ok === false && r.status === 503);

    // ---- 2. the token is checked ONCE per request ----
    var one = req('/api/accounting/wires', JWT_STAFF); verifierCalls = 0;
    await sp.assertPermission(db, STAFF, 'wave.settings.manage', one);
    await sp.assertPermission(db, STAFF, 'wires.view', one);
    await sp.assertPermission(db, STAFF, 'bills.view', one);
    ok('2a three permission checks on one request → one token check', verifierCalls === 1);
    // a request the route already verified (authorizeBankIdentity → verifiedCaller) is reused, never checked again
    var seen = new Request('https://hub.test/api/accounting/bills', { method: 'GET', headers: { authorization: 'Bearer some-session-token' } });
    var fakeAuth = { auth: { getUser: function () { return Promise.resolve({ data: { user: { id: '11111111-0000-4000-8000-000000000009' } } }); } },
      rpc: function () { return Promise.resolve({ data: [{ profile_id: STAFF }] }); }, from: db.from };
    var idn = await bv.authorizeBankIdentity(seen, function () { return fakeAuth; }, process.env);
    ok('2b authorizeBankIdentity still returns the verified profile', idn.profileId === STAFF);
    verifierCalls = 0;
    r = await sp.assertPermission(db, SUPER, 'wave.settings.manage', seen);
    ok('2c a request already verified as staff + super admin id → refused, no second token check', r.ok === false && r.status === 403 && verifierCalls === 0);
    r = await sp.assertPermission(db, STAFF, 'wave.settings.manage', seen);
    ok('2d same request, its own id → allowed', r.ok === true);
    ok('2e remembered identity is per request object only', bv.rememberedRequestIdentity(req('/x', null)) === null && bv.rememberedRequestIdentity(seen).profileId === STAFF);

    // ---- 3. no sign-in token → REFUSED (step 3, GM GO 4 Dec, after the production logs showed 0 such calls since ACW) ----
    // CHANGED ON PURPOSE (step 3): 3a / 3e / 3f used to pin "no token → today's behaviour, allowed for now". They now pin the refusal.
    sp.resetUnverifiedPermissionCountsForTests(); warnings = []; verifierCalls = 0;
    var nb = req('/api/wave/default-bank-account', null);
    r = await sp.assertPermission(db, SUPER, 'wave.settings.manage', nb);
    ok('3a no token + super admin id → refused 403 (a body id alone never decides who is calling)', r.ok === false && r.status === 403 && r.error === sp.NO_SIGN_IN_MESSAGE && /Sign in again/.test(r.error));
    r = await sp.assertPermission(db, SUPER, 'wave.import.run', nb);
    ok('3a2 the same request asked for another permission → refused again', r.ok === false && r.status === 403);
    r = await sp.assertPermission(db, STAFF, 'wave.import.run', req('/api/wave/default-bank-account', null));
    ok('3b no token + a person without the switch → refused', r.ok === false && r.status === 403);
    var counts = sp.unverifiedPermissionCounts();
    ok('3c each refused request counted once, per route', counts['/api/wave/default-bank-account no-bearer'] === 2);
    ok('3d one log line per refused request, naming route + permission + count', warnings.length === 2 && /^\[perm-identity\] refused no-bearer route=\/api\/wave\/default-bank-account perm=wave\.settings\.manage count=1$/.test(warnings[0]));
    r = await sp.assertPermission(db, STAFF, 'wave.settings.manage', req('/api/wave/categories', 'x'));
    ok('3e a bearer that is not a sign-in token (and not the CRON secret) → refused, logged as non-token-bearer', r.ok === false && r.status === 403 && sp.unverifiedPermissionCounts()['/api/wave/categories non-token-bearer'] === 1);
    r = await sp.assertPermission(db, null, 'wave.settings.manage', req('/api/wave/registry-flags', null));
    ok('3f no token + no id → refused', r.ok === false && r.status === 403 && r.error === sp.NO_SIGN_IN_MESSAGE);
    r = await sp.assertPermission(db, SUPER, 'wave.settings.manage', undefined);
    ok('3f2 no request at all + super admin id → refused (fails closed)', r.ok === false && r.status === 403);
    ok('3f3 a refused call never reaches the token check', verifierCalls === 0);
    var counted = sp.unverifiedPermissionCounts(); counted['x'] = 1;
    ok('3g the count read-out is a copy', sp.unverifiedPermissionCounts()['x'] === undefined);

    // ---- 4. the CRON bearer is unchanged ----
    sp.resetUnverifiedPermissionCountsForTests(); verifierCalls = 0;
    r = await sp.assertPermission(db, null, 'wave.import.run', req('/api/wave/import-customers', CRON));
    ok('4a CRON + a job permission → allowed via cron', r.ok === true && r.via === 'cron');
    r = await sp.assertPermission(db, SUPER, 'wave.settings.manage', req('/api/wave/bind-business', CRON));
    ok('4b CRON + any other permission → today\'s path (the id decides)', r.ok === true && r.via === 'super_admin');
    r = await sp.assertPermission(db, null, 'wave.settings.manage', req('/api/wave/bind-business', CRON));
    ok('4c CRON + other permission + no id → refused as before', r.ok === false && r.status === 403);
    ok('4d CRON never goes to the token check and is not logged', verifierCalls === 0 && Object.keys(sp.unverifiedPermissionCounts()).length === 0);

    // ---- 5. the team work feed (route already verified the caller, looks at a team member's switches) ----
    r = await sp.assertPermission(db, OTHER, 'wave.import.run', req('/api/accounting/profitability', JWT_STAFF), { subjectIsNotCaller: true });
    ok('5a subjectIsNotCaller → the team member\'s own switches are checked', r.ok === true && r.via === 'permission');
    r = await sp.assertPermission(db, OTHER, 'wave.import.run', req('/api/accounting/profitability', JWT_STAFF), { subjectIsNotCaller: 'yes' });
    ok('5b only exactly true opts out', r.ok === false && r.status === 403);
    r = await sp.assertPermission(db, OTHER, 'wave.import.run', req('/api/accounting/profitability', JWT_BAD), { subjectIsNotCaller: true });
    ok('5c a bad token is still refused with the opt-out', r.ok === false && r.status === 401);

    // ---- 6. the REAL import-customers route (the route the GM named) ----
    var route = require('../src/app/api/wave/import-customers/route');
    waveCalls = 0;
    var res = await route.POST(req('/api/wave/import-customers', JWT_STAFF, { businessId: 'wave-biz', userId: SUPER }));
    var jb = await res.json();
    ok('6a staff token + super admin userId → 403, Wave never read, no customer written', res.status === 403 && jb.ok === false && waveCalls === 0 && db.t.accounting_customers.length === 0);
    res = await route.POST(req('/api/wave/import-customers', JWT_SUPER, { businessId: 'wave-biz', userId: SUPER }));
    jb = await res.json();
    ok('6b super admin token + own id → import runs (1 customer created by the super admin)', res.status === 200 && jb.ok === true && jb.report.created === 1 && db.t.accounting_customers[0].created_by === SUPER);
    sp.resetUnverifiedPermissionCountsForTests(); waveCalls = 0;
    var custBefore = JSON.stringify(db.t.accounting_customers);
    res = await route.POST(req('/api/wave/import-customers', null, { businessId: 'wave-biz', userId: SUPER }));
    jb = await res.json();
    // CHANGED ON PURPOSE (step 3): 6c used to pin "no token → still runs"; a call with only a body id is now refused before Wave is read
    ok('6c no token + super admin userId → 403, Wave never read, nothing written, the refusal is counted', res.status === 403 && jb.ok === false && waveCalls === 0 && JSON.stringify(db.t.accounting_customers) === custBefore && sp.unverifiedPermissionCounts()['/api/wave/import-customers no-bearer'] === 1);
    res = await route.POST(req('/api/wave/import-customers', 'not-a-sign-in-token', { businessId: 'wave-biz', userId: SUPER }));
    jb = await res.json();
    ok('6c2 a made-up bearer + super admin userId → 403, Wave never read', res.status === 403 && jb.ok === false && waveCalls === 0);
    res = await route.POST(req('/api/wave/import-customers', CRON, { businessId: 'wave-biz' }));
    jb = await res.json();
    ok('6d scheduled pull (CRON bearer, no user) → runs exactly as before', jb.ok === true && jb.report.updated === 1 && waveCalls > 0);
    ok('6e still one customer row (updated, never duplicated or deleted)', db.t.accounting_customers.length === 1);

    // ---- 8. the REAL token check (no test stand-in): Supabase getUser + the profile RPC, loaded only when a token arrives ----
    sp.setPermissionIdentityVerifierForTests(null);
    var supaStub = require.cache[require.resolve('@supabase/supabase-js')].exports;
    var getUserCalls = 0;
    supaStub.createClient = function (url, key) {
      return { from: db.from,
        auth: { getUser: function (t) { getUserCalls++; return Promise.resolve(t === JWT_STAFF ? { data: { user: { id: '22222222-0000-4000-8000-000000000002' } } } : { data: { user: null }, error: { message: 'invalid' } }); } },
        rpc: function (name, args) { return Promise.resolve(key === 'service-test' && name === 'bank_visibility_profile_for_identity' && args.p_auth_user_id === '22222222-0000-4000-8000-000000000002' ? { data: [{ profile_id: STAFF }] } : { data: [], error: null }); } };
    };
    r = await sp.assertPermission(db, SUPER, 'wave.settings.manage', req('/api/wave/bind-business', JWT_STAFF));
    ok('8a real check: staff token + super admin id → refused 403', r.ok === false && r.status === 403 && getUserCalls === 1);
    r = await sp.assertPermission(db, STAFF, 'wave.settings.manage', req('/api/wave/bind-business', JWT_STAFF));
    ok('8b real check: staff token + own id → allowed', r.ok === true && r.via === 'permission');
    r = await sp.assertPermission(db, SUPER, 'wave.settings.manage', req('/api/wave/bind-business', JWT_BAD));
    ok('8c real check: a token Supabase rejects → refused 401', r.ok === false && r.status === 401);
    var oldUrl = process.env.NEXT_PUBLIC_SUPABASE_URL; delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    r = await sp.assertPermission(db, STAFF, 'wave.settings.manage', req('/api/wave/bind-business', JWT_STAFF));
    process.env.NEXT_PUBLIC_SUPABASE_URL = oldUrl;
    ok('8d real check: server not configured → refused 503 (fails closed)', r.ok === false && r.status === 503);

    // ---- 7. wiring + code style ----
    var root = path.join(__dirname, '..');
    var spSrc = fs.readFileSync(path.join(root, 'src', 'lib', 'server-permissions.js'), 'utf8');
    var pr = fs.readFileSync(path.join(root, 'src', 'app', 'api', 'accounting', 'profitability', 'route.js'), 'utf8');
    var ce = fs.readFileSync(path.join(root, 'src', 'lib', 'cost-entry-server.js'), 'utf8');
    ok('7a the opt-out is used once: profitability team feed only', (pr.match(/subjectIsNotCaller/g) || []).length === 1 && /costEntry\(db, req, team\.scopeId, body, \{ subjectIsNotCaller: true \}\)/.test(pr) && /costEntry\(db, req, userId, body\)/.test(pr));
    ok('7b costEntry passes the opt-out only when exactly true', /opts && opts\.subjectIsNotCaller === true \? \{ subjectIsNotCaller: true \} : undefined/.test(ce));
    var others = 0;
    (function walk(d) { fs.readdirSync(d).forEach(function (f) { var p = path.join(d, f); if (fs.statSync(p).isDirectory()) { walk(p); } else if (/\.jsx?$/.test(f) && p.indexOf('server-permissions.js') < 0 && p.indexOf('cost-entry-server.js') < 0 && p.indexOf(path.join('profitability', 'route.js')) < 0) { if (/subjectIsNotCaller/.test(fs.readFileSync(p, 'utf8'))) { others++; } } }); })(path.join(root, 'src'));
    ok('7c no other file uses the opt-out', others === 0);
    var block = spSrc.slice(spSrc.indexOf('// perm-identity (GM job'), spSrc.lastIndexOf('if (!userId) {'));
    ok('7d new server code is var + concatenation (no let/const/arrow/template)', block.length > 1000 && !/\blet\s|\bconst\s|=>|`/.test(block));
    ok('7e the bank balance check is untouched (comes first, still from the verified token)', spSrc.indexOf("if (perm === 'bank_balances.view')") < spSrc.indexOf('var isCronBearer'));
    // step 3: the refusal sits inside "not the CRON bearer", right where the old code only logged; nothing in src can switch it off
    ok('7f no-token refusal: only for non-CRON calls, returned right after the log line', /if \(!isCronBearer\) \{[\s\S]*?noteUnverifiedCall\(request, perm, authHeader \? 'non-token-bearer' : 'no-bearer'\);\s*return \{ ok: false, status: 403, error: NO_SIGN_IN_MESSAGE \};/.test(spSrc));
    var setters = 0;
    (function walk(d) { fs.readdirSync(d).forEach(function (f) { var p = path.join(d, f); if (fs.statSync(p).isDirectory()) { walk(p); } else if (/\.jsx?$/.test(f) && p.indexOf('server-permissions.js') < 0) { if (/setPermissionIdentityVerifierForTests/.test(fs.readFileSync(p, 'utf8'))) { setters++; } } }); })(path.join(root, 'src'));
    ok('7g the token-check stand-in is set by tests only (no file in src calls it)', setters === 0);
  } finally {
    console.warn = realWarn;
  }
  console.log('\nperm-identity: ' + passed + ' checks passed');
})().catch(function (e) { console.warn = realWarn; console.error('✗ ' + (e && e.message)); process.exit(1); });

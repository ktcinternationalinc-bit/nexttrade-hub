// perm-identity step 2 (GM GO, 4 Dec). The 5 Wave screens called 12 Wave routes with a plain fetch (Content-Type only), so those calls
// carried no sign-in and the server still trusted the user id in the body (logged as "unverified no-bearer" since ACT). Now every one of
// them goes through hubFetch, which adds the signed-in person's token; the bodies are unchanged. Runs the REAL hubFetch and the REAL
// assertPermission; reads the 5 screens as text. No network, no live data, no SQL.
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
require('sucrase/register');
var FakeDb = require('./fake-supabase').FakeDb;
var root = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(root, rel), 'utf8'); }
var passed = 0;
function ok(label, cond) { assert.ok(cond, label); passed++; console.log('✓ ' + label); }

var ROUTES = ['account-feed-owner', 'bind-business', 'categories', 'default-bank-account', 'import-customers', 'payment-account-setup',
  'preflight-schema', 'product-setup', 'refresh-names', 'registry-flags', 'sync-categories', 'sync-products'];
var ROUTE_RE = ROUTES.join('|');
var EXPECTED = { 'WaveSyncCenter.jsx': 14, 'WaveConnectionTab.jsx': 4, 'WaveImportTab.jsx': 2, 'BankReviewTab.jsx': 2, 'ExpenseRulesTab.jsx': 1 };

// ---- 1. the screens ----
var total = 0; var seenRoutes = {};
Object.keys(EXPECTED).forEach(function (f) {
  var src = read('src/components/' + f);
  var plain = src.match(new RegExp("(^|[^A-Za-z_$.])fetch\\(\\s*['\"`]/api/wave/(" + ROUTE_RE + ")['\"`]", 'g')) || [];
  var viaHub = src.match(new RegExp("hubFetch\\(\\s*['\"]/api/wave/(" + ROUTE_RE + ")['\"]", 'g')) || [];
  viaHub.forEach(function (m) { seenRoutes[/\/api\/wave\/([a-z-]+)/.exec(m)[1]] = 1; });
  total += viaHub.length;
  ok('1 ' + f + ': no plain fetch left to these Wave routes, ' + EXPECTED[f] + ' through hubFetch', plain.length === 0 && viaHub.length === EXPECTED[f]);
  ok('1 ' + f + ': hubFetch is imported from ../lib/hub-fetch', /import \{ hubFetch \} from '\.\.\/lib\/hub-fetch'/.test(src));
});
ok('1x 23 calls in all, covering all 12 routes', total === 23 && Object.keys(seenRoutes).length === 12);
var leftovers = [];
(function walk(d) { fs.readdirSync(d).forEach(function (f) { var p = path.join(d, f); if (fs.statSync(p).isDirectory()) { walk(p); } else if (/\.(jsx?|tsx?)$/.test(f)) { if (new RegExp("(^|[^A-Za-z_$.])fetch\\(\\s*['\"`]/api/wave/(" + ROUTE_RE + ")['\"`]").test(fs.readFileSync(p, 'utf8'))) { leftovers.push(p); } } }); })(path.join(root, 'src'));
ok('1y no file anywhere in src calls these 12 routes with a plain fetch', leftovers.length === 0);
ok('1z the bodies still name the person the same way (user_id / userId kept, e.g. import-customers, registry-flags)',
  /hubFetch\('\/api\/wave\/import-customers', \{ method: 'POST', headers: \{ 'Content-Type': 'application\/json' \}, body: JSON\.stringify\(\{ businessId: active, userId: uid \}\) \}\)/.test(read('src/components/WaveSyncCenter.jsx')) &&
  /hubFetch\('\/api\/wave\/registry-flags', \{ method: 'POST', headers: \{ 'Content-Type': 'application\/json' \}, body: JSON\.stringify\(\{ waveBusinessId: active, field: field, value: val, user_id: \(userProfile && userProfile\.id\) \|\| null \}\) \}\)/.test(read('src/components/WaveSyncCenter.jsx')));

// ---- 2. the unused helper is marked, kept, and imported by nobody ----
var wra = read('src/lib/wave-route-auth.js');
var importers = [];
(function walk(d) { fs.readdirSync(d).forEach(function (f) { var p = path.join(d, f); if (fs.statSync(p).isDirectory()) { walk(p); } else if (/\.(jsx?|tsx?)$/.test(f) && f !== 'wave-route-auth.js') { if (/from ['"][^'"]*wave-route-auth['"]|require\(['"][^'"]*wave-route-auth/.test(fs.readFileSync(p, 'utf8'))) { importers.push(p); } } }); })(path.join(root, 'src'));
ok('2a wave-route-auth.js is kept, marked UNUSED and says not to use it', /^\/\/ UNUSED/.test(wra) && /DO NOT use it/.test(wra) && /export async function assertWaveAuthorized/.test(wra));
ok('2b no file imports it', importers.length === 0);

// ---- 3. the REAL hubFetch: adds the sign-in token, body and Content-Type unchanged ----
var session = { data: { session: { access_token: 'eyJhbGciOiJIUzI1NiJ9.c3RhZmY.sig-staff' } } };
var supaId = require.resolve('../src/lib/supabase');
require.cache[supaId] = { id: supaId, filename: supaId, loaded: true, exports: { supabase: { auth: { getSession: function () { return Promise.resolve(session); } } } } };
var hub = require('../src/lib/hub-fetch');
var sent = [];
global.fetch = function (url, init) { sent.push({ url: url, init: init }); return Promise.resolve({ ok: true, json: function () { return Promise.resolve({ ok: true }); } }); };

var STAFF = 'bbbbbbbb-0000-4000-8000-000000000002';
var db = new FakeDb();
db.t.users = [{ id: STAFF, role: 'team' }, { id: 'aaaaaaaa-0000-4000-8000-000000000001', role: 'super_admin' }];
db.t.module_permissions = [{ user_id: STAFF, module_name: 'wave.settings.manage', has_access: true }];
var sp = require('../src/lib/server-permissions');
sp.setPermissionIdentityVerifierForTests(function (token) { if (token === session.data.session.access_token) { return { profileId: STAFF }; } var e = new Error('bad'); e.status = 401; throw e; });
var realWarn = console.warn; console.warn = function () {};

(async function () {
  try {
    var body = JSON.stringify({ waveBusinessId: 'biz', field: 'push_enabled', value: true, user_id: STAFF });
    await hub.hubFetch('/api/wave/registry-flags', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body });
    var s = sent[0];
    ok('3a hubFetch sends the sign-in token', s.init.headers.Authorization === 'Bearer ' + session.data.session.access_token);
    ok('3b same URL, method, Content-Type and the exact same body', s.url === '/api/wave/registry-flags' && s.init.method === 'POST' && s.init.headers['Content-Type'] === 'application/json' && s.init.body === body);

    // what the server now does with such a call (real assertPermission): verified, not counted as "no token"
    sp.resetUnverifiedPermissionCountsForTests();
    var asReq = new Request('https://hub.test' + s.url, { method: 'POST', headers: s.init.headers, body: s.init.body });
    var r = await sp.assertPermission(db, JSON.parse(s.init.body).user_id, 'wave.settings.manage', asReq);
    ok('3c the server takes the person from the token: allowed, nothing logged as unverified', r.ok === true && Object.keys(sp.unverifiedPermissionCounts()).length === 0);
    var forged = JSON.stringify({ waveBusinessId: 'biz', field: 'push_enabled', value: true, user_id: 'aaaaaaaa-0000-4000-8000-000000000001' });
    await hub.hubFetch('/api/wave/registry-flags', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: forged });
    var s2 = sent[1];
    r = await sp.assertPermission(db, JSON.parse(s2.init.body).user_id, 'wave.settings.manage', new Request('https://hub.test' + s2.url, { method: 'POST', headers: s2.init.headers, body: s2.init.body }));
    ok('3d a body naming the super admin from a staff sign-in is now refused 403', r.ok === false && r.status === 403);

    // signed out (no session): hubFetch still sends the call, exactly as the plain fetch did; the server keeps today's path + logs it
    session = { data: { session: null } };
    await hub.hubFetch('/api/wave/sync-categories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    var s3 = sent[2];
    ok('3e no session → the call still goes out, with no Authorization header (as before)', s3.url === '/api/wave/sync-categories' && !('Authorization' in s3.init.headers) && s3.init.headers['Content-Type'] === 'application/json');
    // step 3 (GM GO 4 Dec): the server now refuses such a signed-out call, whatever id the body names
    r = await sp.assertPermission(db, STAFF, 'wave.settings.manage', new Request('https://hub.test' + s3.url, { method: 'POST', headers: s3.init.headers, body: s3.init.body }));
    ok('3f …and the server refuses that signed-out call (403, sign in again)', r.ok === false && r.status === 403 && /Sign in again/.test(r.error));
  } finally { console.warn = realWarn; }
  console.log('\nperm-identity screens: ' + passed + ' checks passed');
})().catch(function (e) { console.warn = realWarn; console.error('✗ ' + (e && e.message)); process.exit(1); });

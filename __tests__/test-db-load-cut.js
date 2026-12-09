// Database load cut (Max, 7 Dec 2026). The Hub database ran out of its disk allowance and stopped answering for 20 minutes
// (22:01–22:21 UTC). Four cuts to the constant background load, none of which changes a number or a rule:
//   1. the office worker is no longer handed finished Warehouse requests to ask about every minute;
//   2. a sign-in token verified moments ago is remembered for 30 seconds on the live Hub (never a refusal, never past its expiry,
//      the accountant fence still applied to every call);
//   3. the reminders list stops repeating a read the database refuses (missing column) for 10 minutes;
//   4. the bell, the pending-messages list and the voicemail badge refresh only while the tab is on screen.
// The reminder and announcement checks that RING stay exactly as they were.
// Real modules, synthetic stand-ins, no network, no live data. Run: node __tests__/test-db-load-cut.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { transform } = require('sucrase');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
function load(file, stubs) {
  const code = transform(read(file), { transforms: ['imports'] }).code;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => {
    const base = path.basename(name).replace(/\.js$/, '');
    if (stubs && stubs[base]) return stubs[base];
    throw new Error('unexpected import ' + name);
  }, mod, mod.exports);
  return mod.exports;
}

// ───────────────────────── 1. finished Warehouse requests are not handed to the worker ─────────────────────────
const RC = load('src/lib/release-claimable.js', {});
const req = (id, item, action) => ({ id, item_id: item, action: action || 'go', scope: 'warehouse', detail: { execution: 'warehouse-worker-v1' } });

test('a request that was claimed once is left out; the newest untouched request stays', () => {
  const rows = [req(1, 'a'), req(6, 'b'), req(21, 'c')];
  const out = RC.claimableRequests(rows, [{ request_id: 1 }, { request_id: 6 }], [{ id: 22, item_id: 'd' }, { id: 21, item_id: 'c' }, { id: 7, item_id: 'b' }, { id: 6, item_id: 'b' }, { id: 2, item_id: 'a' }, { id: 1, item_id: 'a' }]);
  assert.deepEqual(out.map(r => r.id), [21]);
});

test('a request that is no longer the newest entry for its change is left out (release_claim refuses it: latest <> request)', () => {
  const out = RC.claimableRequests([req(10, 'x'), req(14, 'y')], [], [{ id: 15, item_id: 'x' }, { id: 14, item_id: 'y' }, { id: 10, item_id: 'x' }]);
  assert.deepEqual(out.map(r => r.id), [14]);
});

test('on any doubt the request is handed out as before: unknown change, or a request newer than anything read', () => {
  assert.deepEqual(RC.claimableRequests([req(30, 'never-seen')], [], [{ id: 5, item_id: 'other' }]).map(r => r.id), [30]);
  assert.deepEqual(RC.claimableRequests([req(40, 'x')], [], [{ id: 12, item_id: 'x' }]).map(r => r.id), [40]); // heads read was behind
  assert.deepEqual(RC.claimableRequests([req(3, 'x')], null, null).map(r => r.id), [3]);
  assert.deepEqual(RC.claimableRequests(null, [], []), []);
});

function claimDb(answers) {
  const seen = [];
  return { seen, from(table) {
    const q = { select() { return q; }, eq() { return q; }, order(col, o) { q.asc = o && o.ascending; return q; }, limit() { return q; },
      then(resolve, reject) { seen.push({ table, asc: q.asc }); const a = answers[table]; return (a === 'throw' ? Promise.reject(new Error('down')) : Promise.resolve(a)).then(resolve, reject); } };
    return q;
  } };
}

test('the two extra reads are newest-first, and a failed / odd / thrown read hands the list out untouched', async () => {
  const rows = [req(1, 'a'), req(21, 'c')];
  const good = claimDb({ release_execution: { data: [{ request_id: 1 }] }, release_signoffs: { data: [{ id: 21, item_id: 'c' }, { id: 1, item_id: 'a' }] } });
  assert.deepEqual((await RC.onlyClaimable(good, rows)).map(r => r.id), [21]);
  assert.deepEqual(good.seen, [{ table: 'release_execution', asc: false }, { table: 'release_signoffs', asc: false }]);
  assert.equal(await RC.onlyClaimable(claimDb({ release_execution: { error: { message: 'x' } } }), rows), rows);
  assert.equal(await RC.onlyClaimable(claimDb({ release_execution: { data: [] }, release_signoffs: { data: null } }), rows), rows);
  assert.equal(await RC.onlyClaimable(claimDb({ release_execution: { data: { request_id: 1 } } }), rows), rows);
  assert.equal(await RC.onlyClaimable(claimDb({ release_execution: 'throw' }), rows), rows);
  const none = claimDb({});
  assert.deepEqual(await RC.onlyClaimable(none, []), []); assert.equal(none.seen.length, 0); // nothing to filter → no extra reads
});

test('the worker route filters only the "requests" answer; the claim step and release_claim are untouched', () => {
  const route = read('src/app/api/releases/worker/route.js');
  assert.match(route, /import \{ onlyClaimable \} from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/release-claimable'/);
  const block = route.slice(route.indexOf("case 'requests'"), route.indexOf("case 'authorized'"));
  assert.match(block, /\.in\('action', \['go', 'rollback'\]\)/);
  assert.match(block, /if \(!result\.error && Array\.isArray\(result\.data\)\) result = \{ data: await onlyClaimable\(db, result\.data\) \};/);
  assert.equal(route.split('onlyClaimable(').length - 1, 1);
  assert.match(route, /result = await db\.rpc\('release_claim', \{ p_request: body\.request, p_worker: worker \}\)/);
  assert.match(route, /if \(\(await readReleasePause\(db\)\)\.paused\) return response\(\{ data: false, paused: true \}\)/);
  // the rule this mirrors is still the one in the database function
  const sql = read('sql/warehouse-release-execution.sql');
  assert.match(sql, /phase IN \('running','attention'\) OR request_id=p_request\) THEN RETURN false/);
  assert.match(sql, /IF latest <> s\.id THEN RETURN false/);
});

// ───────────────────────── 2. a sign-in token verified moments ago is remembered ─────────────────────────
const FENCE = load('src/lib/accountant-fence.js', {});
const AUTH = '11111111-1111-4111-8111-111111111111', PROFILE = '22222222-2222-4222-8222-222222222222';
const BASE_ENV = { NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic.supabase.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' };
const LIVE = Object.assign({ VERCEL: '1' }, BASE_ENV);
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jwt = (expSeconds, tag) => 'eyJhbGciOiJIUzI1NiJ9.' + b64({ sub: AUTH, exp: expSeconds, tag: tag || 't' }) + '.sig';
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;
const at = p => ({ url: 'https://hub.test' + p });
function freshBV() { return load('src/lib/bank-visibility.js', { 'permission-aliases': { effectiveSwitch: () => false }, 'accountant-fence': FENCE }); }
function supa(opts) {
  const o = opts || {}; const n = { getUser: 0, rpc: 0, role: 0 };
  const createClient = () => ({
    auth: { getUser: async () => { n.getUser++; return o.reject ? { data: { user: null }, error: { name: 'AuthApiError', status: 403, message: 'invalid JWT' } } : { data: { user: { id: AUTH } }, error: null }; } },
    rpc: async () => { n.rpc++; return { data: [{ profile_id: PROFILE }], error: null }; },
    from() { const q = { select() { return q; }, eq() { return q; }, maybeSingle: async () => { n.role++; return { data: { role: o.role || 'team' }, error: null }; } }; return q; },
  });
  createClient.n = n; return createClient;
}

test('off the live Hub nothing is remembered: every call asks Supabase (tests and local runs behave as before)', async () => {
  const BV = freshBV(); const c = supa(); const tok = jwt(inAnHour());
  assert.equal(BV.identityCacheSeconds(BASE_ENV), 0);
  await BV.identityFromBearerToken(tok, c, BASE_ENV, at('/api/x')); await BV.identityFromBearerToken(tok, c, BASE_ENV, at('/api/x'));
  assert.deepEqual(c.n, { getUser: 2, rpc: 2, role: 2 });
});

test('on the live Hub the second call with the same token asks Supabase nothing and gets the same person', async () => {
  const BV = freshBV(); const c = supa(); const tok = jwt(inAnHour());
  assert.equal(BV.identityCacheSeconds(LIVE), 30);
  const a = await BV.identityFromBearerToken(tok, c, LIVE, at('/api/x'));
  const b = await BV.identityFromBearerToken(tok, c, LIVE, at('/api/y'));
  assert.deepEqual(c.n, { getUser: 1, rpc: 1, role: 1 });
  assert.deepEqual([b.authUserId, b.profileId, b.role], [a.authUserId, a.profileId, a.role]);
  assert.equal(b.profileId, PROFILE); assert.ok(b.db && typeof b.db.rpc === 'function');
  // another token is its own question
  await BV.identityFromBearerToken(jwt(inAnHour(), 'other'), c, LIVE, at('/api/x'));
  assert.equal(c.n.getUser, 2);
});

test('the setting: 0 switches it off, a number sets the length, never above 120 seconds', () => {
  const BV = freshBV();
  assert.equal(BV.identityCacheSeconds(Object.assign({}, LIVE, { HUB_IDENTITY_CACHE_SECONDS: '0' })), 0);
  assert.equal(BV.identityCacheSeconds(Object.assign({}, LIVE, { HUB_IDENTITY_CACHE_SECONDS: 'off' })), 0);
  assert.equal(BV.identityCacheSeconds(Object.assign({}, LIVE, { HUB_IDENTITY_CACHE_SECONDS: '-5' })), 0);
  assert.equal(BV.identityCacheSeconds(Object.assign({}, LIVE, { HUB_IDENTITY_CACHE_SECONDS: '10' })), 10);
  assert.equal(BV.identityCacheSeconds(Object.assign({}, LIVE, { HUB_IDENTITY_CACHE_SECONDS: '99999' })), 120);
  assert.equal(BV.identityCacheSeconds(Object.assign({}, BASE_ENV, { HUB_IDENTITY_CACHE_SECONDS: '15' })), 15);
  assert.equal(BV.identityCacheSeconds(Object.assign({}, LIVE, { HUB_IDENTITY_CACHE_SECONDS: '' })), 30);
  assert.equal(BV.identityCacheSeconds(undefined), 0);
});

test('switched off on the live Hub → every call asks again', async () => {
  const BV = freshBV(); const c = supa(); const tok = jwt(inAnHour()); const off = Object.assign({}, LIVE, { HUB_IDENTITY_CACHE_SECONDS: '0' });
  await BV.identityFromBearerToken(tok, c, off, at('/api/x')); await BV.identityFromBearerToken(tok, c, off, at('/api/x'));
  assert.equal(c.n.getUser, 2);
});

test('a refusal is never remembered', async () => {
  const BV = freshBV(); const tok = jwt(inAnHour()); const bad = supa({ reject: true });
  await assert.rejects(() => BV.identityFromBearerToken(tok, bad, LIVE, at('/api/x')), e => e.status === 401);
  await assert.rejects(() => BV.identityFromBearerToken(tok, bad, LIVE, at('/api/x')), e => e.status === 401);
  assert.equal(bad.n.getUser, 2);
  const good = supa();
  assert.equal((await BV.identityFromBearerToken(tok, good, LIVE, at('/api/x'))).profileId, PROFILE);
  assert.equal(good.n.getUser, 1);
});

test('never past the token\'s own expiry; a token whose expiry cannot be read is not remembered', async () => {
  const realNow = Date.now;
  try {
    let BV = freshBV(); let c = supa(); const start = realNow();
    const soon = jwt(Math.floor(start / 1000) + 10); // expires in 10 s, shorter than the 30 s length
    await BV.identityFromBearerToken(soon, c, LIVE, at('/api/x'));
    Date.now = () => start + 5000; await BV.identityFromBearerToken(soon, c, LIVE, at('/api/x'));
    assert.equal(c.n.getUser, 1);
    Date.now = () => start + 11000; await BV.identityFromBearerToken(soon, c, LIVE, at('/api/x'));
    assert.equal(c.n.getUser, 2);
    Date.now = realNow;
    BV = freshBV(); c = supa();
    for (const odd of ['plain-token', 'a.b', 'aaa.%%%.ccc', jwt(Math.floor(realNow() / 1000) - 60), 'eyJhbGciOiJIUzI1NiJ9.' + b64({ sub: AUTH }) + '.sig']) {
      await BV.identityFromBearerToken(odd, c, LIVE, at('/api/x')); await BV.identityFromBearerToken(odd, c, LIVE, at('/api/x'));
    }
    assert.equal(c.n.getUser, 10);
  } finally { Date.now = realNow; }
});

test('after the 30 seconds the next call asks Supabase again; a shorter setting takes effect at once', async () => {
  const realNow = Date.now;
  try {
    const BV = freshBV(); const c = supa(); const start = realNow(); const tok = jwt(Math.floor(start / 1000) + 3600);
    await BV.identityFromBearerToken(tok, c, LIVE, at('/api/x'));
    Date.now = () => start + 29000; await BV.identityFromBearerToken(tok, c, LIVE, at('/api/x'));
    assert.equal(c.n.getUser, 1);
    Date.now = () => start + 31000; await BV.identityFromBearerToken(tok, c, LIVE, at('/api/x'));
    assert.equal(c.n.getUser, 2);
    Date.now = () => start + 40000; // 9 s after the second check: inside 30 s, outside a 5 s setting
    await BV.identityFromBearerToken(tok, c, Object.assign({}, LIVE, { HUB_IDENTITY_CACHE_SECONDS: '5' }), at('/api/x'));
    assert.equal(c.n.getUser, 3);
  } finally { Date.now = realNow; }
});

test('the accountant fence applies to every call, remembered or not', async () => {
  const BV = freshBV(); const c = supa({ role: 'accountant' }); const tok = jwt(inAnHour());
  const ok = await BV.identityFromBearerToken(tok, c, LIVE, at('/api/accounting/tax-pack'));
  assert.equal(ok.role, 'accountant');
  await assert.rejects(() => BV.identityFromBearerToken(tok, c, LIVE, at('/api/accounting/bills')), e => e.status === 403 && e.message === FENCE.ACCOUNTANT_REFUSED);
  assert.equal((await BV.identityFromBearerToken(tok, c, LIVE, at('/api/accounting/tax-pack'))).profileId, PROFILE);
  assert.equal(c.n.getUser, 1); // the refusal came from the remembered role, with no question to Supabase
  // first seen on a refused route: refused, and nothing is remembered from a refusal
  const BV2 = freshBV(); const c2 = supa({ role: 'accountant' });
  await assert.rejects(() => BV2.identityFromBearerToken(tok, c2, LIVE, at('/api/accounting/bills')), e => e.status === 403);
  await BV2.identityFromBearerToken(tok, c2, LIVE, at('/api/accounting/tax-pack'));
  assert.equal(c2.n.getUser, 2);
});

test('fenceRole gives the answer fenceProfile gives once the role is read', async () => {
  const dbFor = role => ({ from() { const q = { select() { return q; }, eq() { return q; }, maybeSingle: async () => ({ data: { role }, error: null }) }; return q; } });
  for (const role of ['accountant', 'team', 'super_admin', '']) {
    for (const p of ['/api/accounting/tax-pack', '/api/accounting/accountant', '/api/accounting/ktc-wave-archive', '/api/accounting/bills', '/api/ask']) {
      assert.deepEqual(FENCE.fenceRole(role, at(p)), await FENCE.fenceProfile(dbFor(role), PROFILE, at(p)), role + ' ' + p);
    }
  }
  assert.deepEqual(FENCE.fenceRole(null, null), { ok: true, role: '' });
});

test('what a person may DO is still read fresh: the permission loader and the bank grant read are not behind the memory', () => {
  const bv = read('src/lib/bank-visibility.js');
  const keep = bv.slice(bv.indexOf('function keepIdentity'), bv.indexOf('// perm-identity — the token check on its own'));
  assert.ok(keep.includes('authUserId: authUserId, profileId: profileId, role: role'));
  assert.ok(!/module_permissions|financial_visibility_permissions|canViewBankBalances/.test(keep));
  assert.match(bv, /db\.from\('financial_visibility_permissions'\)\.select\('can_view_dashboard,can_view_bank_balances'\)\.eq\('auth_user_id', authUserId\)/);
  const sp = read('src/lib/server-permissions.js');
  assert.match(sp, /db\.from\('module_permissions'\)\.select\('module_name, has_access'\)\.eq\('user_id', userId\)/);
  assert.ok(!/identityCacheSeconds|rememberedIdentity/.test(sp));
});

// ───────────────────────── 3. the reminders list stops repeating a refused read ─────────────────────────
function nadiaRoute(remindersAnswer) {
  const n = { ai_memory: 0, team_reminders: 0 };
  const createClient = () => ({ from(table) {
    const q = { select() { return q; }, eq() { return q; }, is() { return q; }, gte() { return q; }, or() { return q; }, order() { return q; }, limit() { return q; },
      then(resolve, reject) { n[table]++; return Promise.resolve(table === 'team_reminders' ? remindersAnswer() : { data: [{ id: 'm1', content: 'hello' }], error: null }).then(resolve, reject); } };
    return q;
  } });
  const R = load('src/app/api/nadia/acknowledge/route.js', {
    'supabase-js': { createClient },
    'route-guards': { requireSignedIn: async () => ({ userId: PROFILE }), sameCaller: () => true, guardFail: w => w },
  });
  return { R, n, get: async () => (await R.GET({ url: 'https://hub.test/api/nadia/acknowledge?user_id=' + PROFILE })).json() };
}

test('missing acknowledged_at column: asked once, then not again for 10 minutes — the answer shown is the same', async () => {
  const realNow = Date.now;
  try {
    const start = realNow();
    const r = nadiaRoute(() => ({ data: null, error: { message: 'column team_reminders.acknowledged_at does not exist' } }));
    const a = await r.get(); const b = await r.get(); const c = await r.get();
    assert.equal(r.n.team_reminders, 1); assert.equal(r.n.ai_memory, 3);
    for (const out of [a, b, c]) { assert.deepEqual(out.reminders, []); assert.equal(out.messages.length, 1); assert.equal(out.total, 1); }
    Date.now = () => start + 9 * 60 * 1000; await r.get(); assert.equal(r.n.team_reminders, 1);
    Date.now = () => start + 11 * 60 * 1000; await r.get(); assert.equal(r.n.team_reminders, 2); // tries again: the list appears by itself once the column exists
  } finally { Date.now = realNow; }
});

test('a working reminders read, or any other error, is asked every time as before', async () => {
  const today = new Date().toISOString().substring(0, 10);
  const ok = nadiaRoute(() => ({ data: [{ id: 'r1', title: 'Call the bank', reminder_date: today, created_at: today + 'T08:00:00Z' }], error: null }));
  assert.equal((await ok.get()).reminders.length, 1); assert.equal((await ok.get()).total, 2); assert.equal(ok.n.team_reminders, 2);
  const other = nadiaRoute(() => ({ data: null, error: { message: 'canceling statement due to statement timeout' } }));
  await other.get(); await other.get(); assert.equal(other.n.team_reminders, 2);
});

// ───────────────────────── 4. badges refresh only while the tab is on screen ─────────────────────────
test('pollWhenVisible: skipped while hidden, runs on the timer when shown, and at once on coming back', () => {
  const realSet = global.setInterval, realClear = global.clearInterval, hadDoc = 'document' in global, realDoc = global.document;
  try {
    let tick = null; let cleared = 0; const listeners = {};
    global.setInterval = (fn, ms) => { tick = fn; assert.equal(ms, 60000); return 77; };
    global.clearInterval = id => { assert.equal(id, 77); cleared++; };
    global.document = { hidden: false, addEventListener: (ev, fn) => { listeners[ev] = fn; }, removeEventListener: (ev, fn) => { if (listeners[ev] === fn) delete listeners[ev]; } };
    const P = load('src/lib/poll-when-visible.js', {});
    let runs = 0; const stop = P.pollWhenVisible(() => { runs++; }, 60000);
    assert.equal(runs, 0); // the caller does its own first load
    tick(); assert.equal(runs, 1);
    global.document.hidden = true; tick(); tick(); listeners.visibilitychange(); assert.equal(runs, 1); assert.equal(P.tabHidden(), true);
    global.document.hidden = false; listeners.visibilitychange(); assert.equal(runs, 2); tick(); assert.equal(runs, 3);
    stop(); assert.equal(cleared, 1); assert.equal(listeners.visibilitychange, undefined);
    delete global.document; assert.equal(P.tabHidden(), false);
    const stop2 = P.pollWhenVisible(() => { runs++; }, 60000); tick(); assert.equal(runs, 4); stop2(); // no document (server render): plain timer
  } finally { global.setInterval = realSet; global.clearInterval = realClear; if (hadDoc) global.document = realDoc; else delete global.document; }
});

test('the three look-at refreshes use it, each still does its first load, and each imports the helper', () => {
  const bell = read('src/components/NotificationBell.jsx');
  assert.match(bell, /import \{ pollWhenVisible \} from '\.\.\/lib\/poll-when-visible';/);
  assert.match(bell, /useEffect\(\(\) => \{ load\(\); return pollWhenVisible\(load, 60000\); \}, \[load\]\);/);
  const pending = read('src/components/PendingNadiaMessages.jsx');
  assert.match(pending, /import \{ pollWhenVisible \} from '\.\.\/lib\/poll-when-visible';/);
  assert.match(pending, /useEffect\(function \(\) \{ load\(\); \}, \[load\]\);/);
  assert.match(pending, /return pollWhenVisible\(load, 60000\);/);
  const page = read('src/app/page.jsx');
  assert.match(page, /import \{ pollWhenVisible \} from '\.\.\/lib\/poll-when-visible';/);
  assert.match(page, /fetchCount\(\);\s*\/\/[^\n]*\s*var stopCount = pollWhenVisible\(fetchCount, 30 \* 1000\);\s*return function \(\) \{ cancelled = true; stopCount\(\); \};/);
});

test('the checks that RING are untouched: reminders and announcements still poll every 60 seconds whatever the tab is doing', () => {
  const page = read('src/app/page.jsx');
  const rem = page.slice(page.indexOf('const pollReminders = setInterval(async () => {'), page.indexOf('return () => clearInterval(pollReminders);'));
  assert.ok(rem.length > 100); assert.match(rem, /from\('team_reminders'\)/); assert.match(rem, /\}, 60000\);/); assert.ok(!/tabHidden|pollWhenVisible|document\.hidden/.test(rem));
  const ann = page.slice(page.indexOf('const pollAnn = setInterval(async () => {'), page.indexOf('return () => clearInterval(pollAnn);'));
  assert.ok(ann.length > 100); assert.match(ann, /from\('announcements'\)/); assert.match(ann, /from\('announcement_acks'\)/); assert.match(ann, /\}, 60000\);/); assert.ok(!/tabHidden|pollWhenVisible|document\.hidden/.test(ann));
  assert.match(page, /const heartbeat = setInterval\(heartbeatTick, 2 \* 60 \* 1000\);/); // the in/out heartbeat too
});

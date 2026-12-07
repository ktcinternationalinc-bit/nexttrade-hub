// Max, 7 Dec 2026: pressing Disputed in the warehouse check said "Sign in again — your sign-in could not be verified" while he was
// signed in. Cause: the Supabase sign-in service itself answered 504 (timed out) at 17:15 UTC. Now: a slow / unreachable sign-in
// service is tried once more; still down → 503 "not answering ... nothing was saved ... you do not need to sign in again".
// A token Supabase REJECTS is still 401 "sign in again". Synthetic stand-ins only; no network.
// Run: node __tests__/test-signin-service-timeout.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { transform } = require('sucrase');

const ROOT = path.resolve(__dirname, '..');
function load(file, stubs) {
  const code = transform(fs.readFileSync(path.join(ROOT, file), 'utf8'), { transforms: ['imports'] }).code;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => {
    const base = path.basename(name).replace(/\.js$/, '');
    if (stubs[base]) return stubs[base];
    throw new Error('unexpected import ' + name);
  }, mod, mod.exports);
  return mod.exports;
}
const BV = load('src/lib/bank-visibility.js', {
  'permission-aliases': { effectiveSwitch: () => false },
  'accountant-fence': { fenceProfile: async () => ({ ok: true, role: 'staff' }) },
});
const VC = load('src/lib/verified-caller.js', { 'bank-visibility': BV });

const AUTH = '11111111-1111-4111-8111-111111111111', PROFILE = '22222222-2222-4222-8222-222222222222';
const env = { NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic.supabase.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' };
Object.assign(process.env, env); // verifiedCaller reads process.env
function client(answers) {
  let calls = 0;
  const createClient = () => ({
    auth: { getUser: async () => { const a = answers[Math.min(calls, answers.length - 1)]; calls++; if (a === 'throw') throw new TypeError('fetch failed'); return a; } },
    rpc: async () => ({ data: [{ profile_id: PROFILE }], error: null }),
  });
  createClient.calls = () => calls;
  return createClient;
}
const ok = { data: { user: { id: AUTH } }, error: null };
const timeout = { data: { user: null }, error: { name: 'AuthRetryableFetchError', status: 504, message: 'Gateway Timeout' } };
const rejected = { data: { user: null }, error: { name: 'AuthApiError', status: 403, message: 'invalid JWT' } };

test('a sign-in service timeout is tried once more and then works', async () => {
  const c = client([timeout, ok]);
  const who = await BV.identityFromBearerToken('tok', c, env, null);
  assert.equal(who.profileId, PROFILE); assert.equal(c.calls(), 2);
});

test('still timing out → 503 "not answering, nothing saved, no need to sign in again" — never "sign in again"', async () => {
  const c = client([timeout, timeout]);
  await assert.rejects(() => BV.identityFromBearerToken('tok', c, env, null), e => e.status === 503 && /not answering/.test(e.message) && /do not need to sign in again/.test(e.message));
  assert.equal(c.calls(), 2);
  const t = client(['throw', 'throw']);
  await assert.rejects(() => BV.identityFromBearerToken('tok', t, env, null), e => e.status === 503);
});

test('a token Supabase rejects is still 401 "sign in again", with no retry', async () => {
  const c = client([rejected]);
  await assert.rejects(() => BV.identityFromBearerToken('tok', c, env, null), e => e.status === 401 && /Sign in again/.test(e.message));
  assert.equal(c.calls(), 1);
});

test('the routes say the same through verifiedCaller', async () => {
  const req = new Request('https://hub.test/api/x', { method: 'POST', headers: { authorization: 'Bearer tok', origin: 'https://hub.test', 'content-type': 'application/json' } });
  const down = await VC.verifiedCaller(req, {}, client([timeout, timeout]));
  assert.equal(down.status, 503); assert.match(down.error, /not answering/); assert.doesNotMatch(down.error, /^Sign in again/);
  const bad = await VC.verifiedCaller(req, {}, client([rejected]));
  assert.equal(bad.status, 401); assert.match(bad.error, /^Sign in again/);
  const good = await VC.verifiedCaller(req, {}, client([ok]));
  assert.equal(good.userId, PROFILE);
});

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

const MINUTE = 60_000;
const start = Date.parse('2026-12-14T15:00:00Z');
const source = readFileSync(join(__dirname, '../src/lib/use-session-activity.js'), 'utf8')
  .replace(/^import .+;$/gm, '')
  .replace(/^export /gm, '');
const makeHook = new Function('useRef', 'useState', 'useEffect', 'useCallback', 'supabase', 'window', 'document', 'BroadcastChannel', 'Date', 'fetch', `${source}\nreturn useSessionActivity;`);

function harness(options = {}) {
  let now = start;
  let lastActivity = options.lastActivity ?? now;
  let ended = null;
  let tick;
  let clock;
  let bridgeCount = 0;
  const requests = [];
  const timeouts = [];
  const inputListeners = new Map();
  const documentListeners = new Map();
  const document = {
    visibilityState: 'visible',
    addEventListener(name, callback) { documentListeners.set(name, callback); },
  };
  const window = {
    addEventListener(name, callback) { inputListeners.set(name, callback); },
    setInterval(callback) { tick = callback; },
  };
  const testToken = `header.${Buffer.from(JSON.stringify({ session_id: 'verified-browser-session' })).toString('base64url')}.signature`;
  const fakeSupabase = { auth: { getSession: async () => ({ data: { session: { access_token: testToken } } }) } };
  const fakeFetch = async (url, request) => {
    assert.equal(url, '/api/session-activity');
    assert.equal(request.headers.Authorization, 'Bearer ' + testToken);
    const body = JSON.parse(request.body);
    requests.push(body);
    if (options.offlineAt != null && now >= options.offlineAt) throw new Error('Network unavailable');
    const deadline = lastActivity + 45 * MINUTE;
    if (ended == null && now >= deadline) ended = 'auto_timeout';
    if (ended == null && body.action === 'activity') lastActivity = Math.max(lastActivity, Date.parse(body.activity_at));
    if (ended == null && body.action === 'logout') ended = 'manual';
    const iso = timestamp => new Date(timestamp).toISOString();
    return {
      ok: true,
      json: async () => ({
        server_at: iso(now),
        last_activity_at: iso(lastActivity),
        expires_at: iso(lastActivity + 45 * MINUTE),
        ended_at: ended ? iso(now) : null,
        logout_reason: ended,
      }),
    };
  };
  class MockDate extends Date { static now() { return now; } }
  const useHook = makeHook(
    current => ({ current }),
    value => [value, update => { clock = typeof update === 'function' ? update(clock) : update; }],
    effect => effect(),
    callback => callback,
    fakeSupabase, window, document, undefined, MockDate, fakeFetch,
  );
  const hook = useHook({ enabled: true, onActivity: () => bridgeCount++, onTimeout: reason => timeouts.push(reason) });
  const wait = () => new Promise(resolve => setImmediate(resolve));
  return {
    ...hook, requests, timeouts, wait,
    get clock() { return clock; },
    get bridgeCount() { return bridgeCount; },
    setLastActivity(timestamp) { lastActivity = timestamp; },
    advanceWithoutTick(ms) { now = start + ms; },
    async jump(ms) { now = start + ms; tick(); await wait(); },
    async input(name, event) { inputListeners.get(name)({ type: name, ...event }); await wait(); },
    async visibility(state) { document.visibilityState = state; documentListeners.get('visibilitychange')(); await wait(); },
  };
}

test('idle begins at five minutes and automatic sign-out stays at 45', async () => {
  const session = harness();
  await session.wait();
  await session.jump(5 * MINUTE - 1);
  assert.equal(session.clock, null);
  await session.jump(5 * MINUTE);
  assert.deepEqual(session.clock, { idle: true, elapsedSeconds: 0, secondsUntilSignOut: 2400 });
  await session.jump(10 * MINUTE);
  assert.deepEqual(session.clock, { idle: true, elapsedSeconds: 300, secondsUntilSignOut: 2100 });
  await session.jump(45 * MINUTE - 1);
  assert.deepEqual(session.timeouts, []);
  await session.jump(45 * MINUTE);
  assert.deepEqual(session.timeouts, ['auto_timeout']);
});

test('only genuine pointer movement ends idle and a second five-minute pause starts a fresh interval', async () => {
  const session = harness();
  await session.wait();
  await session.jump(6 * MINUTE);
  await session.input('pointermove', { isTrusted: false, movementX: 2 });
  await session.input('pointermove', { isTrusted: true, movementX: 0, movementY: 0 });
  assert.equal(session.clock.elapsedSeconds, 60);
  await session.input('pointermove', { isTrusted: true, movementY: 3 });
  assert.equal(session.clock, null);
  await session.jump(11 * MINUTE);
  assert.equal(session.clock.elapsedSeconds, 0);
});

test('ignores artificial and hidden input, and does not echo a confirmed Warehouse interaction', async () => {
  const session = harness();
  await session.wait();
  await session.jump(12 * MINUTE);
  await session.input('click', { isTrusted: false });
  await session.visibility('hidden');
  await session.input('keydown', { isTrusted: true });
  await session.visibility('visible');
  assert.equal(session.requests.some(body => body.action === 'activity'), false);
  assert.equal(session.clock.idle, true);
  session.recordActivity();
  await session.wait();
  assert.equal(session.requests.at(-1).action, 'activity');
  assert.equal(session.clock, null);
  assert.equal(session.bridgeCount, 0);
  await session.input('keydown', { isTrusted: true });
  assert.equal(session.bridgeCount, 1);
});

test('a stale tab checks the server before timing out and honors another tab’s fresh input', async () => {
  const session = harness();
  await session.wait();
  session.setLastActivity(start + 44 * MINUTE);
  await session.jump(45 * MINUTE);
  assert.equal(session.requests.at(-1).action, 'status');
  assert.equal(session.clock, null);
  assert.deepEqual(session.timeouts, []);
});

test('reload keeps the authenticated session’s previous inactivity clock', async () => {
  const session = harness({ lastActivity: start - 15 * MINUTE });
  await session.wait();
  assert.deepEqual(session.clock, { idle: true, elapsedSeconds: 600, secondsUntilSignOut: 1800 });
  assert.deepEqual(session.requests, [{ action: 'start' }]);
});

test('the first click after an elapsed deadline is stopped before confirming timeout', async () => {
  const session = harness();
  await session.wait();
  session.advanceWithoutTick(45 * MINUTE + 1);
  let prevented = false;
  let propagated = true;
  await session.input('click', {
    type: 'click', isTrusted: true, cancelable: true,
    preventDefault() { prevented = true; },
    stopImmediatePropagation() { propagated = false; },
  });
  assert.equal(prevented, true);
  assert.equal(propagated, false);
  assert.deepEqual(session.timeouts, ['auto_timeout']);
  assert.equal(session.requests.some(body => body.action === 'activity'), false);
});

test('times out locally after the last known input if the network is unavailable', async () => {
  const session = harness({ offlineAt: start + 44 * MINUTE });
  await session.wait();
  await session.jump(45 * MINUTE);
  assert.deepEqual(session.timeouts, ['auto_timeout']);
});

test('records manual sign-out without generating a timeout', async () => {
  const session = harness();
  await session.wait();
  await session.endSession();
  assert.equal(session.requests.at(-1).action, 'logout');
  await session.jump(46 * MINUTE);
  assert.deepEqual(session.timeouts, []);
});

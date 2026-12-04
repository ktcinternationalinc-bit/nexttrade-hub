// Maintenance window for Warehouse database releases (Max, 4 Dec 2026): state, permit, worker steps, Hub routes.
// Executed (not grep): runs the real window logic, the real worker window steps against a fake server, and the
// real worker + window routes against a fake database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
require('sucrase/register');
const win = require('../release-management/lib/window');
const register = require('../release-management/release-register.json');
const rolls = register.items.find(item => item.id === 'wh-oq-rolls');
let passed = 0;
function ok(name, fn) { fn(); passed++; }

// ---- 1) window state machine
const t = (id, action, extra = {}) => ({ id, request_id: 27, action, created_at: '2026-12-04T10:0' + (id % 10) + ':00Z', detail: {}, ...extra });
ok('empty history is idle', () => { const s = win.windowState([]); assert.equal(s.phase, 'idle'); assert.equal(s.head, 0); });
ok('open -> opening', () => { const s = win.windowState([t(1, 'open')]); assert.equal(s.phase, 'opening'); assert.equal(s.requestId, 27); assert.deepEqual(win.pendingWork(s), { kind: 'open', rowId: 1, requestId: 27 }); });
ok('opened -> open, no work', () => { const s = win.windowState([t(1, 'open'), t(2, 'opened', { ref_id: 1, detail: { expiresAt: 'x' } })]); assert.equal(s.phase, 'open'); assert.equal(s.expiresAt, 'x'); assert.equal(win.pendingWork(s), null); assert.equal(s.head, 2); });
ok('open_failed (reopened) -> idle with note', () => { const s = win.windowState([t(1, 'open'), t(2, 'open_failed', { ref_id: 1, detail: { note: 'lock', warehouseDown: false } })]); assert.equal(s.phase, 'idle'); assert.equal(s.lastClosed.failed, true); });
ok('open_failed while still down -> open (Reopen shows)', () => { const s = win.windowState([t(1, 'open'), t(2, 'open_failed', { ref_id: 1, detail: { note: 'x', warehouseDown: true } })]); assert.equal(s.phase, 'open'); });
ok('close -> closing -> closed', () => {
  const rows = [t(1, 'open'), t(2, 'opened', { ref_id: 1 }), t(3, 'close')];
  assert.deepEqual(win.pendingWork(win.windowState(rows)), { kind: 'close', rowId: 3, requestId: 27 });
  const s = win.windowState(rows.concat(t(4, 'closed', { ref_id: 3, detail: { note: 'Warehouse reopened.' } })));
  assert.equal(s.phase, 'idle'); assert.equal(s.lastClosed.note, 'Warehouse reopened.');
});
ok('close_failed -> back to open', () => { const s = win.windowState([t(1, 'open'), t(2, 'opened', { ref_id: 1 }), t(3, 'close'), t(4, 'close_failed', { ref_id: 3, detail: { note: 'no' } })]); assert.equal(s.phase, 'open'); assert.equal(s.problem, 'no'); });
ok('a second open while one is open is ignored', () => { const s = win.windowState([t(1, 'open'), t(2, 'opened', { ref_id: 1 }), t(3, 'open', { request_id: 99 })]); assert.equal(s.requestId, 27); assert.equal(s.phase, 'open'); });
ok('result for the wrong row or wrong kind is refused', () => {
  const s = win.windowState([t(1, 'open')]);
  assert.equal(win.resultAllowed(s, 1, 'opened'), true);
  assert.equal(win.resultAllowed(s, 1, 'closed'), false);
  assert.equal(win.resultAllowed(s, 2, 'opened'), false);
  assert.equal(win.resultAllowed(win.windowState([]), 1, 'opened'), false);
});

// ---- 2) which request may get a window
const goRow = { id: 27, item_id: 'wh-oq-rolls', scope: 'warehouse', action: 'go', detail: { execution: 'warehouse-worker-v1', candidate: rolls } };
ok('the approved Rolls release qualifies', () => assert.equal(win.requestProblem(goRow, [goRow]), ''));
ok('a replaced / finished request does not', () => assert.match(win.requestProblem(goRow, [goRow, { id: 30, item_id: 'wh-oq-rolls', action: 'moved' }]), /replaced, withdrawn or already finished/));
ok('a code-only change does not', () => { const code = register.items.find(i => !i.dataChange && i.manifest); assert.match(win.requestProblem({ ...goRow, item_id: code.id, detail: { execution: 'warehouse-worker-v1', candidate: code } }, []), /does not need/); });
ok('a rollback request does not', () => assert.match(win.requestProblem({ ...goRow, action: 'rollback' }, [goRow]), /Only an approved/));

// ---- 3) the permit and shell steps
ok('permit matches what the release program checks', () => {
  const now = new Date('2026-12-04T10:00:00Z');
  const c = win.openCommands(goRow, now);
  assert.equal(c.permit.requestId, 27); assert.equal(c.permit.build, rolls.manifest.sha); assert.equal(c.permit.phase, 'writers-paused');
  const minutes = (Date.parse(c.permit.expiresAt) - now.getTime()) / 60000; assert.ok(minutes > 30 && minutes < 60);
  assert.match(c.write, /umask 077/); assert.match(c.write, /chmod 600/); assert.match(c.write, /request-27\.json/);
  assert.match(c.write, /superseded-/); assert.doesNotMatch(c.write + c.down + c.up, /\brm\b/);
  const b64 = /printf '%s' '([A-Za-z0-9+/=]+)'/.exec(c.write)[1];
  assert.deepEqual(JSON.parse(Buffer.from(b64, 'base64').toString()), c.permit);
  assert.match(c.down, /artisan down --retry=60/); assert.match(c.check, /\.release-lock/);
});
ok('close retires the permit by moving it, never deleting', () => { const c = win.closeCommands(27); assert.match(c.retire, /mv .*request-27\.completed-/); assert.doesNotMatch(Object.values(c).join(' '), /\brm\b/); });
ok('bad request numbers refused', () => { assert.throws(() => win.closeCommands('1; rm -rf ~')); assert.throws(() => win.openCommands({ ...goRow, id: -1 })); });

// ---- 4) worker steps against a fake live server
const { handleWindow } = require('../release-management/deploy/window-worker');
const config = { live: { appRoot: '~/public_html', backupRoot: '~/code-backups', checkUrl: 'https://nextradeindustries.com/admin' } };
function fakeRunner(fail = {}) {
  const ran = [];
  return { ran, run(cmd) { ran.push(cmd); for (const [k, code] of Object.entries(fail)) if (cmd.includes(k)) return { code, out: 'refused' }; return { code: 0, out: cmd.includes('verify-build') ? 'ALL 55 FILES MATCH build x' : '' }; },
    status() { return 200; } };
}
function fakeDb(rows, extra = {}) {
  const saved = [];
  return { saved, windows: async () => ({ installed: true, rows, running: false, paused: false, ...extra }), history: async () => [goRow],
    windowResult: async (ref, action, detail) => { saved.push({ ref, action, detail }); return { data: { id: 99 } }; } };
}
(async () => {
  let db = fakeDb([t(1, 'open')]); let r = fakeRunner();
  let step = await handleWindow(db, config, r);
  assert.equal(step.action, 'opened'); assert.equal(db.saved[0].ref, 1); assert.ok(db.saved[0].detail.expiresAt);
  assert.ok(r.ran.some(c => c.includes('artisan down')) && r.ran.some(c => c.includes('request-27.json')) && r.ran.some(c => c.includes('php')));
  passed++;

  db = fakeDb([t(1, 'open')]); r = fakeRunner({ 'artisan down': 1 });
  step = await handleWindow(db, config, r);
  assert.equal(step.action, 'open_failed'); assert.ok(r.ran.some(c => c.includes('artisan up'))); assert.equal(db.saved[0].detail.warehouseDown, false);
  passed++;

  db = fakeDb([t(1, 'open')]); r = fakeRunner({ 'base64 -d': 1 });
  step = await handleWindow(db, config, r);
  assert.equal(step.action, 'open_failed'); assert.ok(r.ran.some(c => c.includes('artisan up')), 'a half-open window is brought back up');
  passed++;

  db = fakeDb([t(1, 'open')], { paused: true }); r = fakeRunner();
  step = await handleWindow(db, config, r);
  assert.equal(step.action, 'open_failed'); assert.equal(r.ran.length, 0, 'stop switch: nothing touched on the server');
  passed++;

  db = fakeDb([t(1, 'open')], { running: true }); r = fakeRunner();
  step = await handleWindow(db, config, r); assert.equal(step.action, 'open_failed'); assert.equal(r.ran.length, 0);
  passed++;

  const openRows = [t(1, 'open'), t(2, 'opened', { ref_id: 1 }), t(3, 'close')];
  db = fakeDb(openRows, { running: true }); r = fakeRunner();
  step = await handleWindow(db, config, r); assert.equal(step.action, 'waiting'); assert.equal(db.saved.length, 0); assert.equal(r.ran.length, 0, 'never reopen while a release runs');
  passed++;

  db = fakeDb(openRows); r = fakeRunner();
  step = await handleWindow(db, config, r);
  assert.equal(step.action, 'closed'); assert.equal(db.saved[0].detail.checks.buildMatches, true); assert.equal(db.saved[0].detail.checks.http, 200);
  assert.ok(r.ran.some(c => c.includes('artisan up')) && r.ran.some(c => c.includes('.completed-')));
  passed++;

  db = fakeDb(openRows); r = fakeRunner({ 'artisan up': 1 });
  step = await handleWindow(db, config, r); assert.equal(step.action, 'close_failed');
  passed++;

  db = fakeDb([], {}); r = fakeRunner();
  assert.equal(await handleWindow(db, config, r), null); assert.equal(r.ran.length, 0);
  db = { windows: async () => ({ installed: false }) };
  assert.equal(await handleWindow(db, config, r), null);
  passed++;

  // ---- 5) poll: a reopen is the only step of its poll; an open is followed by the request loop
  const worker = require('../release-management/deploy/worker');
  const remote = require('../release-management/lib/remote');
  const realSwitch = remote.liveSwitch; remote.liveSwitch = () => ({ on: true, why: [] });
  let requestReads = 0;
  const pollDb = (rows) => ({ ...fakeDb(rows), from(table) {
    const q = { select() { return q; }, eq() { return q; }, order() { return q; }, limit() { return q; }, in() { return q; }, upsert() { return q; },
      then(res, rej) { if (table === 'release_signoffs') requestReads++; return Promise.resolve({ data: table === 'release_signoffs' ? [] : null }).then(res, rej); } };
    return q; }, rpc: async () => ({ data: false }) });
  let result = await worker.poll(pollDb(openRows), config, '.', 'office-test', fakeRunner());
  assert.equal(result.state, 'window'); assert.equal(result.window, 'closed'); assert.equal(requestReads, 0);
  requestReads = 0;
  result = await worker.poll(pollDb([t(1, 'open')]), config, '.', 'office-test', fakeRunner());
  assert.equal(result.window, 'opened'); assert.equal(requestReads, 1, 'after opening, the same poll looks for the release');
  remote.liveSwitch = realSwitch;
  passed++;

  // ---- 6) Hub routes against a fake database
  let rowsNow = []; let inserted = []; let role = 'super_admin'; let workerSeen = new Date().toISOString(); let signoffs = [goRow]; let pause = null; let execution = [];
  const db2 = { from(table) {
    let ins = null; let single = false;
    const q = { select() { return q; }, eq() { return q; }, order() { return q; }, limit() { return q; }, in() { return q; }, maybeSingle() { single = true; return q; }, single() { single = true; return q; },
      insert(row) { ins = row; return q; },
      then(res, rej) {
        let data;
        if (ins) { const id = rowsNow.length + 100; inserted.push({ table, ...ins }); rowsNow.push({ id, ...ins, created_at: new Date().toISOString() }); data = { id }; }
        else if (table === 'release_windows') data = rowsNow;
        else if (table === 'release_execution') data = execution;
        else if (table === 'app_settings') data = pause ? [{ key: 'warehouse_release_pause', value: pause }] : [];
        else if (table === 'release_worker_status') data = { enabled: true, last_seen: workerSeen, version: 'warehouse-worker-v2-schema-releases' };
        else if (table === 'release_worker_credentials') data = { worker: 'office-worker', enabled: true };
        else if (table === 'release_signoffs') data = signoffs;
        else if (table === 'users') data = single ? { role, active: true } : [{ id: 'u1', name: 'Max', role }];
        else data = [];
        return Promise.resolve({ data, error: null }).then(res, rej);
      } };
    return q; } };
  const orig = Module._load;
  Module._load = function (name) {
    if (name === 'next/server') return { NextResponse: { json: (body, opts) => ({ body, status: opts?.status || 200 }) } };
    if (name === '@supabase/supabase-js') return { createClient: () => db2 };
    if (/verified-caller$/.test(name)) return { verifiedCaller: async () => ({ userId: '11111111-1111-1111-1111-111111111111' }) };
    if (/server-permissions$/.test(name)) return { loadUserPermissions: async () => ({ role, isSuperAdmin: role === 'super_admin' }), userHasPermission: () => true };
    return orig.apply(this, arguments);
  };
  const { POST: windowPost } = require('../src/app/api/releases/window/route');
  const ask = body => windowPost({ json: async () => body, headers: new Headers() });
  let res = await ask({ action: 'open', request_id: 27, head: 0, confirm: 'pause' });
  assert.equal(res.status, 400, 'exact confirmation word');
  res = await ask({ action: 'open', request_id: 27, head: 5, confirm: 'PAUSE' });
  assert.equal(res.status, 409, 'stale screen refused');
  role = 'admin'; res = await ask({ action: 'open', request_id: 27, head: 0, confirm: 'PAUSE' }); assert.equal(res.status, 403, 'super admin only'); role = 'super_admin';
  workerSeen = '2026-01-01T00:00:00Z'; res = await ask({ action: 'open', request_id: 27, head: 0, confirm: 'PAUSE' }); assert.equal(res.status, 409, 'worker must be online'); workerSeen = new Date().toISOString();
  pause = { paused: true, by_name: 'Max' }; res = await ask({ action: 'open', request_id: 27, head: 0, confirm: 'PAUSE' }); assert.equal(res.status, 409, 'stop switch'); pause = null;
  res = await ask({ action: 'close', request_id: 27, head: 0, confirm: 'REOPEN' }); assert.equal(res.status, 409, 'nothing to reopen');
  res = await ask({ action: 'open', request_id: 27, head: 0, confirm: 'PAUSE' });
  assert.equal(res.status, 200, JSON.stringify(res.body)); assert.equal(inserted.at(-1).action, 'open'); assert.equal(inserted.at(-1).after_id, 0);
  res = await ask({ action: 'open', request_id: 27, head: win.windowState(rowsNow).head, confirm: 'PAUSE' }); assert.equal(res.status, 409, 'one window at a time');
  passed++;

  const { POST: workerPost } = require('../src/app/api/releases/worker/route');
  const wsend = body => workerPost({ headers: new Headers({ authorization: 'Bearer ' + 'a'.repeat(64) }), json: async () => body });
  res = await wsend({ op: 'windows' }); assert.equal(res.body.data.rows.length, 1); assert.equal(res.body.data.installed, true);
  const openId = rowsNow[0].id;
  res = await wsend({ op: 'window_result', ref: openId, action: 'closed', detail: {} }); assert.equal(res.status, 409, 'wrong result kind');
  res = await wsend({ op: 'window_result', ref: openId + 1, action: 'opened', detail: {} }); assert.equal(res.status, 409, 'wrong row');
  res = await wsend({ op: 'window_result', ref: openId, action: 'opened', detail: { note: 'x'.repeat(5000) } }); assert.equal(res.status, 400, 'size limit');
  res = await wsend({ op: 'window_result', ref: openId, action: 'opened', detail: { note: 'ok' } }); assert.equal(res.status, 200);
  assert.equal(inserted.at(-1).recorded_by, 'office-worker'); assert.equal(inserted.at(-1).request_id, 27);
  execution = [{ request_id: 27, phase: 'running' }];
  res = await ask({ action: 'close', request_id: 27, head: win.windowState(rowsNow).head, confirm: 'REOPEN' }); assert.equal(res.status, 409, 'not while the release runs');
  execution = [];
  res = await ask({ action: 'close', request_id: 27, head: win.windowState(rowsNow).head, confirm: 'REOPEN' }); assert.equal(res.status, 200);
  assert.equal(win.windowState(rowsNow).phase, 'closing');
  passed++;

  // ---- 7) the SQL is add-only
  const sql = fs.readFileSync(path.join(__dirname, '../sql/release-maintenance-window.sql'), 'utf8');
  assert.doesNotMatch(sql, /\bdrop\s+(table|column|function|index)\b|\btruncate\s+table\b|\bdelete\s+from\b|\balter\s+table\s+public\.release_signoffs\b/i);
  assert.match(sql, /enable row level security/); assert.match(sql, /rso_guard/);
  passed++;
  Module._load = orig;
  console.log('test-release-maintenance-window: ' + passed + ' checks passed');
})().catch(err => { console.error(err); process.exit(1); });

// ---- 8) the screen pieces render in every state (server-side render; the browser walk is test-release-screen.cjs)
(async () => {
  await new Promise(r => setTimeout(r, 50));
  const React = require('react'); const { renderToStaticMarkup } = require('react-dom/server');
  const origLoad = Module._load;
  Module._load = function (name) { if (/lib\/supabase$/.test(name)) return { supabase: { auth: { getSession: async () => ({}) } } }; return origLoad.apply(this, arguments); };
  const { WindowBar, WindowStart } = require('../src/components/MaintenanceWindowBar.jsx');
  Module._load = origLoad;
  const html = el => renderToStaticMarkup(React.createElement(el.type, el.props));
  const base = { workerOnline: true, worker: { last_seen: new Date().toISOString(), enabled: true } };
  const mw = (state, extra = {}) => ({ ...base, maintenanceWindow: { installed: true, canManage: true, paused: false, state, recent: [], ...extra } });
  let out = html({ type: WindowBar, props: { data: mw({ phase: 'idle', head: 0 }) } });
  assert.match(out, /Live Warehouse open/); assert.match(out, /Office worker last checked in/);
  out = html({ type: WindowBar, props: { data: mw({ phase: 'open', requestId: 27, openedAt: '2026-12-04T10:00:00Z', head: 2 }) } });
  assert.match(out, /LIVE WAREHOUSE PAUSED for request #27/); assert.match(out, /Reopen warehouse/);
  out = html({ type: WindowBar, props: { data: mw({ phase: 'open', requestId: 27, head: 2 }, { canManage: false }) } });
  assert.doesNotMatch(out, /<button/); assert.match(out, /Only a super admin can reopen/);
  out = html({ type: WindowBar, props: { data: { ...base, maintenanceWindow: { installed: false } } } });
  assert.match(out, /last checked in/); assert.doesNotMatch(out, /PAUSED/);
  const sign = { requiresMaintenanceWindow: true, kind: 'go', requestId: 27, canOpenWindow: true };
  out = html({ type: WindowStart, props: { sign, data: mw({ phase: 'idle', head: 0 }) } });
  assert.match(out, /Pause Warehouse and start this release/);
  out = html({ type: WindowStart, props: { sign: { ...sign, canOpenWindow: false }, data: mw({ phase: 'idle', head: 0 }, { canManage: false }) } });
  assert.match(out, /A super admin starts this release/); assert.doesNotMatch(out, /<button/);
  out = html({ type: WindowStart, props: { sign, data: mw({ phase: 'opening', requestId: 27, head: 1 }) } });
  assert.match(out, /Pause asked/);
  out = html({ type: WindowStart, props: { sign: { ...sign, requiresMaintenanceWindow: false }, data: mw({ phase: 'idle', head: 0 }) } });
  assert.equal(out, '');
  console.log('test-release-maintenance-window: screen pieces render in all states');
})().catch(err => { console.error(err); process.exit(1); });

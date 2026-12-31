const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { runInNewContext } = require('node:vm');
const { test } = require('node:test');
require('sucrase/register');
const { pressedAt } = require('../src/lib/attendance-summary');
const { inScope } = require('../src/lib/attendance-table');

const source = readFileSync(resolve(__dirname, '../src/app/api/session-activity/route.js'), 'utf8');
const url = 'https://hub.example.test/api/session-activity';
const profileId = 'a8833f1b-6d36-4001-9896-8c575eeb27b9';
const sessionId = 'a873323b-18cf-4699-a967-2093494f0e66';
const ledId = 'b1111111-6d36-4001-9896-8c575eeb27b9', otherId = 'c2222222-6d36-4001-9896-8c575eeb27b9', everybody = [profileId, ledId, otherId];
const claims = Buffer.from(JSON.stringify({ sub: profileId, session_id: sessionId })).toString('base64url');

function routeFor({ role = 'team', hasAdminModule = false, supervisesStaff = false } = {}) {
  const calls = [];
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: profileId, email: 'staff@example.test' } } }) },
    rpc(name, args) {
      calls.push({ name, args });
      if (name === 'session_activity_profile') return Promise.resolve({ data: [{ id: profileId, role, active: true }] });
      if (name === 'session_activity_presence') {
        return Promise.resolve({ data: [{
          id: profileId, name: 'Team member', status: 'idle', last_activity_at: '2026-12-15T14:00:00Z',
          today: { logged_in_seconds: 600, idle_seconds: 120 },
        }] });
      }
      if (name === 'session_activity_days') return { range: async () => ({ data: everybody.map(user_id => ({ user_id, idle_seconds: 120 })) }) };
      if (name==='session_activity_log') return {range:async()=>({data:everybody.map(user_id=>({user_id,idle_periods:[{seconds:900}]}))})};
      if (name==='meeting_audit_31') return Promise.resolve({data:[]});
      if (name==='session_activity_day_details') return Promise.resolve({data:everybody.map(user_id=>({user_id,idle_periods:[{seconds:120}]}))});
      throw new Error('Unexpected query ' + name);
    },
    from(name) {
      return {
        select() { return this; },
        eq() { return this; },
        limit() {
          const allowed = name === 'module_permissions' ? hasAdminModule : supervisesStaff;
          return Promise.resolve({ data: allowed ? [{ id: profileId }] : [] });
        },
      };
    },
  };
  const script = source.replace(/^import .*\r?\n/gm, '').replace(/^export /gm, '');
  const GET = runInNewContext(script + '\nGET', {
    createClient: () => db, pressedAt, inScope,
    // Whose hours: test-attendance-table has the real rule. Here: everybody for a super admin, otherwise the one person who is led.
    scopeOf: async (_, profile) => ({ ids: profile.role === 'super_admin' ? null : new Set([ledId]) }),
    attendanceTable: async (_, profile, period) => { calls.push({ name: 'table', profile, period }); return { members: [] }; },
    workDays: async (_, profile) => { calls.push({ name: 'work', profile }); return { rows: [] }; }, Request, Response, URL, Buffer, console,
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://db.example.test', SUPABASE_SERVICE_ROLE_KEY: 'fixture' } },
  });
  function request(query, authenticated = true) {
    const headers = authenticated ? { Authorization: 'Bearer fixture.' + claims + '.sig' } : {};
    return GET(new Request(url + query, { headers }));
  }
  return { calls, request };
}

const dateRange = '?from=2026-12-09&to=2026-12-15';
const audit='?sessions=1&combined=1&from=2026-12-15&to=2026-12-15';

test('team dashboard returns names and statuses without timestamps or durations', async () => {
  const { calls, request } = routeFor();
  assert.equal((await request('?presence=1', false)).status, 401);
  const response = await request('?presence=1');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { team: [{ id: profileId, name: 'Team member', status: 'idle' }] });
  assert.ok(!calls.some(call => call.name === 'session_activity_days'));
});

test('ordinary staff and unsupervised Admin-module users cannot get detailed history', async () => {
  for (const permissions of [{}, { hasAdminModule: true }, { supervisesStaff: true }]) {
    const { calls, request } = routeFor(permissions);
    assert.equal((await request(dateRange)).status, 403);
    assert.equal((await request('?report=1')).status, 403);
    assert.equal((await request('?report=1&from=2026-12-16&to=2026-12-16')).status,403);
    assert.equal((await request('?work=1')).status, 403);
    assert.equal((await request('?work=1',false)).status, 401);
    assert.equal((await request(audit)).status,403);
    assert.ok(!calls.some(call=>call.name==='session_activity_day_details'));
    assert.ok(!calls.some(call => call.name === 'table' || call.name === 'work'));
    assert.ok(!calls.some(call => call.name === 'session_activity_days'));
  }
});

test('detailed history: everybody for a super admin, only the own people for everybody else', async () => {
  for (const permissions of [{ hasAdminModule: true, supervisesStaff: true }, { role: 'admin' }, { role: 'super_admin' }]) {
    const { calls, request } = routeFor(permissions), all = permissions.role === 'super_admin', people = all ? everybody : [ledId];
    const response = await request(dateRange);
    assert.equal(response.status, 200);
    const days = await response.json();
    assert.deepEqual(days.days.map(d => d.user_id), people);
    assert.equal(days.days[0].idle_seconds, 120);
    assert.deepEqual(days.scope, all ? undefined : people);
    assert.equal((await request('?report=1')).status, 400);
    assert.equal((await request('?report=1&from=2026-12-14&to=2026-12-16')).status, 200);
    assert.equal((await request('?work=1')).status, all ? 200 : 403);
    assert.equal(calls.some(call => call.name === 'work'), all);
    assert.equal((await request('?report=1&from=2026-12-16&to=2026-12-15')).status,400);
    const day=await (await request(audit)).json();
    assert.equal(day.combined[0].idle_periods[0].seconds,120);
    assert.equal(day.sessions[0].idle_periods,undefined);
    assert.deepEqual(day.combined.map(d=>d.user_id),people);
    assert.deepEqual(day.sessions.map(d=>d.user_id),people);
    assert.equal(calls.filter(call => call.name === 'table').length, 1);
    assert.deepEqual({ ...calls.find(call => call.name === 'table').period }, { from: '2026-12-14', to: '2026-12-16', since: 0 });
  }
});

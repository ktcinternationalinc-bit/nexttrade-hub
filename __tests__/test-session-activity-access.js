const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { runInNewContext } = require('node:vm');
const { test } = require('node:test');
require('sucrase/register');
const { attendanceSummary, pressedAt } = require('../src/lib/attendance-summary');

const source = readFileSync(resolve(__dirname, '../src/app/api/session-activity/route.js'), 'utf8');
const url = 'https://hub.example.test/api/session-activity';
const profileId = 'a8833f1b-6d36-4001-9896-8c575eeb27b9';
const sessionId = 'a873323b-18cf-4699-a967-2093494f0e66';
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
      if (name === 'session_activity_days') return { range: async () => ({ data: [{ user_id: profileId, idle_seconds: 120 }] }) };
      if (name === 'session_supervisor_summary_30') return Promise.resolve({ data: [{ id: profileId, days: [] }] });
      if (name==='session_activity_log') return {range:async()=>({data:[{user_id:profileId,idle_periods:[{seconds:900}]}]})};
      if (name==='meeting_audit_31') return Promise.resolve({data:[]});
      if (name==='session_activity_day_details') return Promise.resolve({data:[{user_id:profileId,idle_periods:[{seconds:120}]}]});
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
    createClient: () => db, attendanceSummary, pressedAt, Request, Response, URL, Buffer, console,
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
    assert.ok(!calls.some(call => call.name === 'session_supervisor_summary_30'));
    assert.ok(!calls.some(call => call.name === 'session_activity_days'));
  }
});

test('detailed history preserves manager and admin report scope', async () => {
  for (const permissions of [{ hasAdminModule: true, supervisesStaff: true }, { role: 'admin' }, { role: 'super_admin' }]) {
    const { calls, request } = routeFor(permissions);
    const response = await request(dateRange);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).days[0].idle_seconds, 120);
    assert.equal((await request('?report=1')).status, 200);
    assert.equal((await request('?report=1&from=2026-12-16&to=2026-12-15')).status,400);
    const day=await (await request(audit)).json();
    assert.equal(day.combined[0].idle_periods[0].seconds,120);
    assert.equal(day.sessions[0].idle_periods,undefined);
    assert.equal(calls.find(c=>c.name==='meeting_audit_31').args.p_reporter,permissions.role==='super_admin'?null:profileId);
    assert.equal(calls.find(c=>c.name==='session_activity_day_details').args.p_reporter,permissions.role==='super_admin'?null:profileId);
    assert.equal(calls.find(call => call.name === 'session_supervisor_summary_30').args.p_reporter,
      permissions.role === 'super_admin' ? null : profileId);
    assert.equal(calls.find(call => call.name === 'session_activity_days').args.p_reporter,
      permissions.role === 'super_admin' ? null : profileId);
  }
});

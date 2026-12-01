const assert = require('node:assert/strict');
const Module = require('node:module');
require('sucrase/register');

const { feedActivity, feedWork } = require('../src/lib/work-feed-activity');
const { audit } = require('../src/lib/audit-server');

function stub(file, exports) {
  const id = require.resolve(file);
  const module = new Module(id);
  module.filename = id;
  module.loaded = true;
  module.exports = exports;
  require.cache[id] = module;
}

async function run() {
  const origin = feedWork({ key: 'wire_sign:wire-1', target: { id: 'wire-1' } });
  assert.deepEqual(origin, { task: 'wire_sign', record: 'wire-1' });
  assert.equal(feedActivity(origin, 'wire_sign', 'wire-2', 'Wire 2', 'Signed', true), undefined);
  assert.equal(feedActivity(origin, 'wire_send', 'wire-1', 'Wire 1', 'Sent', true), undefined);
  assert.equal(feedWork({ key: 'shipping_quotes_missing:nextrade-live:1', target: { href: 'https://example.com' } }), undefined);
  const work = feedActivity(origin, 'wire_sign', 'wire-1', 'Wire 1', 'Signed', true, true);
  assert.equal(work.outcome, 'completed');
  const update = feedActivity(origin, 'wire_sign', 'wire-1', 'Wire 1', 'Updated', false);
  assert.equal(update.outcome, 'updated');
  assert.equal(work.restricted, true);
  const writes = [];
  const db = { from: () => ({ insert: async row => writes.push(row) }) };
  await audit(db, 'verified-person', 'wire_signed', 'wire_package', 'wire-1', { fingerprint: 'private' }, work);
  await audit(db, null, 'auto_matched', 'wire_package', 'wire-1', {}, work);
  await audit(db, 'verified-person', 'regular_edit', 'wire_package', 'wire-1', { text: 'ordinary' });
  assert.equal(writes[0].actor_id, 'verified-person');
  assert.deepEqual(writes[0].details, { fingerprint: 'private', work_feed: work });
  assert.equal(writes[1].details.work_feed, undefined, 'Background work never gets personal credit');
  assert.equal(writes[2].details.work_feed, undefined, 'Ordinary edits never become Feed activity');

  const queries = [];
  const viewer = { role: 'manager', isSuperAdmin: false };
  const historyDb = { from: table => ({
    select(columns, options) {
      const calls = [];
      queries.push({ table, columns, options, calls });
      const chain = {};
      for (const method of ['eq', 'in', 'gte', 'order', 'range']) {
        chain[method] = (...args) => { calls.push([method, ...args]); return chain; };
      }
      chain.then = resolve => {
        const outcome = calls.find(([, column]) => column === 'details->work_feed->>outcome')?.[2];
        return Promise.resolve(options?.head ? { count: outcome === 'completed' ? 12 : 3 } : {
          data: [{ id: 'entry-1', at: '2026-12-01T18:00:00.000Z', activity: update }],
        }).then(resolve);
      };
      return chain;
    },
  }) };
  stub('@supabase/supabase-js', { createClient: () => historyDb });
  stub('../src/lib/verified-caller', { verifiedCaller: async () => ({ userId: 'manager' }) });
  stub('../src/lib/server-permissions', { loadUserPermissions: async () => viewer });
  stub('../src/lib/team-work-feed-server', {
    teamFeedScope: async (_db, _caller, subject) => subject === 'report' ? { viewer } : { error: 'Unavailable', status: 404 },
    canReadWorkFeedSource: (_viewer, source) => source === 'wires',
  });
  stub('../src/lib/payroll-bills', { payrollBillScope: async () => ({}), payrollFilteredDb: value => value });
  stub('../src/lib/visibility-window-server', { windowFloorFor: async () => ({ floor: '2026-10-01' }) });
  const { GET } = require('../src/app/api/work-feed/activity/route');
  assert.equal((await GET(new Request('https://example.com/api/work-feed/activity?user=outsider'))).status, 404);
  assert.equal(queries.length, 0, 'A denied actor never triggers an activity read');
  const response = await GET(new Request('https://example.com/api/work-feed/activity?user=report&offset=25'));
  const result = await response.json();
  assert.deepEqual([result.completed, result.updated, result.rows.length], [12, 3, 1]);
  assert.ok(queries.every(query => query.calls.some(call => call.join('|') === 'eq|actor_id|report')));
  assert.ok(queries.every(query => query.calls.some(call => call.join('|') === 'eq|details->work_feed->>restricted|false')));
  assert.ok(queries.every(query => query.calls.some(call => call.join('|') === 'gte|at|2026-10-01')));
  assert.ok(queries[0].calls.some(call => call.join('|') === 'range|25|49'));
  assert.ok(queries[0].columns.endsWith('activity:details->work_feed'), 'Do not return unrelated audit details');
  console.log('Work activity attribution, scope, counts and paging checks passed.');
}

run().catch(error => { console.error(error); process.exitCode = 1; });

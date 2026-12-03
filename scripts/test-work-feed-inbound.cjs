const assert = require('node:assert/strict');
const Module = require('node:module');
require('sucrase/register');
require.extensions['.css'] = module => { module.exports = {}; };
const originalLoad = Module._load;
Module._load = function(name, ...args) {
  if (name === '@supabase/supabase-js') return { createClient: () => ({}) };
  return originalLoad.call(this, name, ...args);
};
const { inboundFeedState, buildFeed, compareFeed, addResolved } = require('../src/lib/work-feed');
const { feedAccess, feedShowsTask, sortMineFirst, mergeInvoices, keepLastGoodInvoices } = require('../src/components/WorkFeed');
const { INBOUND_FEED_PERMISSIONS, FEED_TASKS } = require('../src/lib/work-feed-tasks');
const source = 'nextrade-live', userId = 'fixture-user';
const clone = x => JSON.parse(JSON.stringify(x));
function item(id = 'r1', group = 'inbound_bill_missing') {
  return { key: `${group}:${source}:${id}`, group, state: 'bill_not_linked', priority: 'high',
    title: 'Inbound receipt ' + id, target: { kind: 'inbound_cost_mapping', source, receipt_id: id, candidate_bill_ids: ['bill1'] } };
}
function response() {
  return { ok: true, installed: true, setup_needed: false, unavailable: false, stale: false, read_complete: true,
    scope_invalidated: false, source, scope: { user_id: userId, key: 'caller|history|payroll', history_floor: null, payroll_excluded: false },
    snapshot: { id: 'fixture-read', source, scope_key: 'caller|history|payroll', read_started_at: '2026-12-03T15:00:00Z',
      read_finished_at: '2026-12-03T15:00:01Z', receipt_population: 'stored_receipts_only', warehouse_read: false, as_of_snapshot: true },
    receipt_population: 'stored_receipts_only', warehouse_read: false,
    tasks: [item()], backfill: [item('old1', 'inbound_bill_backfill')], skipped: [], coverage: [],
    verified_receipt_keys: [source + '|r1'], resolvable_receipt_keys: [], candidate_search_complete: false };
}
function resolvedResponse(state = 'covered') {
  return { ...response(), tasks: [], backfill: [], resolvable_receipt_keys: [source + '|r1'], coverage: [{ key: source + '|r1',
    source, receipt_id: 'r1', receipt_version: 7, receipt_hash: 'fixture-hash', state, can_resolve: true,
    source_scanned_weight_lb: 400, covered_weight_lb: 400, remaining_estimate_weight_lb: 0, remaining_estimate_cents: 0,
    review_required: state === 'needs_review' }] };
}
let pass = 0, fail = 0;
function test(name, fn) { try { fn(); pass++; console.log('PASS ' + name); } catch (e) { fail++; console.error('FAIL ' + name + '\n' + e.stack); } }
const beforeState = inboundFeedState(response(), null, userId), before = buildFeed({ inbound: beforeState });
test('daily and historic counts separate; incomplete search is explicit', () => {
  assert.equal(before.total, 1); assert.equal(before.backfillTotal, 1); assert.equal(before.payTotal, 0);
  assert.match(beforeState.notice, /not proof that a bill is missing/);
});
test('no automatic bill_missing task, no candidate-free tasks', () => {
  const r = response(); r.tasks = [{ ...item(), state: 'bill_missing' }, { ...item('r2'), target: { ...item('r2').target, candidate_bill_ids: [] } }];
  assert.equal(inboundFeedState(r, null, userId).tasks.length, 0);
});
test('duplicate task IDs cannot inflate counts', () => {
  const r = response(); r.tasks.push(clone(r.tasks[0])); assert.equal(inboundFeedState(r, null, userId).tasks.length, 1);
});
test('disappearance without explicit resolution retains stale task', () => {
  const after = buildFeed({ inbound: inboundFeedState({ ...response(), tasks: [] }, beforeState, userId) });
  assert.equal(after.total, 1); assert.equal(after.inbound.tasks[0].stale, true); assert.equal(compareFeed(before, after).fixed.length, 0);
});
for (const mode of ['cannot_assess', 'failed', 'uninstalled', 'stale', 'scopechanged', 'sourcechanged', 'denied']) test(mode + ' never resolves', () => {
  const r = resolvedResponse();
  if (mode === 'cannot_assess') r.skipped = [{ source, receipt_id: 'r1', state: mode }];
  if (mode === 'failed') r.ok = false;
  if (mode === 'uninstalled') r.installed = false;
  if (mode === 'stale') r.stale = true;
  if (mode === 'scopechanged') r.scope.key = 'changed-window';
  if (mode === 'sourcechanged') r.source = 'nextrade-staging';
  if (mode === 'denied') { r.ok = false; r.status = 403; }
  const after = buildFeed({ inbound: inboundFeedState(r, beforeState, userId) });
  assert.equal(compareFeed(before, after).fixed.length, 0);
  if (['denied', 'scopechanged', 'sourcechanged'].includes(mode)) assert.equal(after.total, 0);
});
for (const state of ['covered', 'needs_review']) test('explicit complete ' + state + ' resolves coverage only', () => {
  const after = buildFeed({ inbound: inboundFeedState(resolvedResponse(state), beforeState, userId) });
  const fixed = compareFeed(before, after).fixed;
  assert.equal(fixed.length, 1); assert.equal(addResolved([], fixed, after).length, 1);
  assert.equal(after.inbound.tasks.length, 0); assert.equal(after.inbound.backfill.length, 1);
  assert.equal('validated' in after.inbound, false);
});
for (const mode of ['no_verified', 'no_coverage', 'uncovered', 'still_open']) test(mode + ' blocks explicit resolution', () => {
  const r = resolvedResponse();
  if (mode === 'no_verified') r.verified_receipt_keys = [];
  if (mode === 'no_coverage') r.coverage = [];
  if (mode === 'uncovered') r.coverage[0].state = 'uncovered';
  if (mode === 'still_open') r.tasks = [item()];
  assert.equal(compareFeed(before, buildFeed({ inbound: inboundFeedState(r, beforeState, userId) })).fixed.length, 0);
});
test('malformed key objects and null coverage do not crash or resolve', () => {
  const r = resolvedResponse(); r.coverage = [null]; r.resolvable_receipt_keys = [null, {}, 8];
  const state = inboundFeedState(r, beforeState, userId); assert.deepEqual(state.resolvable, []);
});
test('failed reload reopens prior resolved evidence as unverified', () => {
  const after = buildFeed({ inbound: inboundFeedState(resolvedResponse(), beforeState, userId) });
  const done = addResolved([], compareFeed(before, after).fixed, after);
  const failed = buildFeed({ inbound: inboundFeedState({ ok: false }, after.inbound, userId) });
  assert.equal(addResolved(done, [], failed).length, 0);
});
test('permission loss/new caller cannot retain another scope', () => {
  assert.equal(inboundFeedState({ ok: false }, beforeState, 'different-user').tasks.length, 0);
  assert.equal(inboundFeedState({ ok: true, status: 403 }, beforeState, userId).tasks.length, 0);
});
for (const value of [false, undefined]) test('read_complete ' + value + ' cannot accept or resolve an incomplete read', () => {
  const r = resolvedResponse(); r.read_complete = value;
  const after = buildFeed({ inbound: inboundFeedState(r, beforeState, userId) });
  assert.equal(after.inbound.ok, false); assert.equal(after.inbound.tasks[0].stale, true);
  assert.equal(compareFeed(before, after).fixed.length, 0);
});
for (const value of [false, undefined]) test('coverage.can_resolve ' + value + ' cannot resolve even when named explicitly', () => {
  const r = resolvedResponse(); r.coverage[0].can_resolve = value;
  const after = buildFeed({ inbound: inboundFeedState(r, beforeState, userId) });
  assert.deepEqual(after.inbound.resolvable, []); assert.equal(after.total, 1);
  assert.equal(compareFeed(before, after).fixed.length, 0);
});
test('scope-invalidated generic503 purges cached tasks, backfill, resolution and scope evidence', () => {
  const after = buildFeed({ inbound: inboundFeedState(resolvedResponse(), beforeState, userId) });
  const done = addResolved([], compareFeed(before, after).fixed, after);
  assert.equal(done.length, 1);
  const failure = { ok: false, status: 503, installed: null, source: null, scope: null, scope_invalidated: true };
  for (const previous of [beforeState, after.inbound]) {
    const invalid = inboundFeedState(failure, previous, userId), failed = buildFeed({ inbound: invalid });
    assert.equal(invalid.scopeInvalidated, true); assert.deepEqual(invalid.tasks, []); assert.deepEqual(invalid.backfill, []);
    assert.deepEqual(invalid.resolvable, []); assert.equal(invalid.scopeKey, undefined); assert.equal(invalid.snapshot, undefined);
    assert.equal(addResolved(done, [], failed).length, 0);
  }
});
test('ordinary evidence outage with unchanged verified scope retains stale tasks only', () => {
  const failed = inboundFeedState({ ok: false, status: 503, scope_invalidated: false, source, scope: response().scope }, beforeState, userId);
  assert.equal(failed.tasks.length, 1); assert.equal(failed.backfill.length, 1); assert.equal(failed.tasks[0].stale, true);
  assert.deepEqual(failed.resolvable, []);
});
test('direct addResolved does not accept an unverified inbound completion', () => {
  assert.equal(addResolved([], [{ item: item() }], buildFeed({})).length, 0);
});
test('exact mapping permission gate, KTC only, no ordinary admin bypass', () => {
  const perms = Object.fromEntries(['accounting.clickbooks.access', ...INBOUND_FEED_PERMISSIONS].map(p => [p, true]));
  assert.equal(feedAccess(false, perms, 'staff').canInbound, true);
  for (const permission of INBOUND_FEED_PERMISSIONS) assert.equal(feedAccess(false, { ...perms, [permission]: false }, 'admin').canInbound, false, permission);
  assert.equal(feedAccess(false, { ...perms, 'accounting.clickbooks.access': false, 'accounting.wavehub.access': true }, 'admin').canInbound, false);
  assert.equal(feedAccess(true, {}, 'super_admin').canInbound, true);
  assert.equal(feedShowsTask({ canInbound: false }, 'inbound_bill_missing'), false);
  assert.equal(FEED_TASKS.find(t => t.key === 'inbound_bill_missing').needs.length, 9);
});
test('daily priority outranks assignments; assignments do not grant visibility', () => {
  const groups = [{ key: 'bill_validate' }, before.groups[0]];
  assert.equal(sortMineFirst(groups, { bill_validate: 'primary' })[0].key, 'inbound_bill_missing');
  assert.equal(feedAccess(false, {}, 'staff').canInbound, false);
});
test('invoice update and failed invoice reload preserve inbound scope and counts', () => {
  const f = mergeInvoices(before, [{ id: 'i1', total_pending_bank: 40 }]);
  assert.equal(f.inbound.scopeKey, beforeState.scopeKey); assert.equal(f.total, 2);
  const kept = keepLastGoodInvoices(mergeInvoices(f, []), f);
  assert.equal(kept.total, 2); assert.equal(kept.backfillTotal, 1); assert.equal(kept.inbound.scopeKey, beforeState.scopeKey);
});
console.log(`\n${pass} passed, ${fail} failed`); process.exitCode = fail ? 1 : 0;

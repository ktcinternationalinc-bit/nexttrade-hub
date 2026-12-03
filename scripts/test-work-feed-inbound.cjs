const assert = require('node:assert/strict');
const Module = require('node:module');
require('sucrase/register');
require.extensions['.css'] = module => { module.exports = {}; };
const originalLoad = Module._load;
Module._load = function(name, ...args) {
  if (name === '@supabase/supabase-js') return { createClient: () => ({}) };
  return originalLoad.call(this, name, ...args);
};
const { inboundFeedState, inboundCoverageLine, buildFeed, compareFeed, addResolved } = require('../src/lib/work-feed');
const { feedAccess, feedShowsTask, sortMineFirst, mergeInvoices, keepLastGoodInvoices } = require('../src/components/WorkFeed');
const { INBOUND_FEED_PERMISSIONS, INBOUND_INTAKE_FEED_PERMISSIONS, FEED_TASKS, meetsTask } = require('../src/lib/work-feed-tasks');
const source = 'nextrade-live', userId = 'fixture-user';
const clone = x => JSON.parse(JSON.stringify(x));
function item(id = 'r1', group = 'inbound_bill_missing') {
  return { key: `${group}:${source}:${id}`, group, state: 'bill_not_linked', priority: 'high', tier: 'mapping',
    title: 'Inbound receipt ' + id, target: { kind: 'inbound_cost_mapping', source, receipt_id: id, candidate_bill_ids: ['bill1'] } };
}
function review(id = 'r1', group = 'inbound_bill_missing', tier = 'mapping') {
  return { key: `${group}:${source}:${id}`, group, state: 'bill_review', priority: 'high', tier, title: 'Load ' + id + ' - no trucking bill linked',
    amount: tier === 'mapping' ? '$20.00 estimate' : null, target: { kind: 'acct', sub: 'bills', source, receipt_id: id } };
}
function intake(r = response()) {
  return { ...r, tier: 'intake', scope: { ...r.scope, tier: 'intake', key: 'caller|history|payroll|intake' }, tasks: [review('r1', 'inbound_bill_missing', 'intake')],
    backfill: [{ ...review('old1', 'inbound_bill_backfill', 'intake'), state: 'bill_not_linked', target: { kind: 'bill', id: 'bill1', bill_number: 'TRK-1', title: 't', section: '', source, receipt_id: 'old1' } }] };
}
function response() {
  return { ok: true, installed: true, setup_needed: false, unavailable: false, stale: false, read_complete: true,
    scope_invalidated: false, source, tier: 'mapping', read_only: false,
    scope: { user_id: userId, key: 'caller|history|payroll', history_floor: null, payroll_excluded: false, tier: 'mapping', subject_id: null },
    receipt_coverage: { population: 'stored_receipts_only', count: 116, assessed: 116, cannot_assess: 0, newest_stored_at: '2026-12-01T09:30:00.000Z',
      oldest_stored_at: '2026-11-25T10:00:00.000Z', stored_at_known_for_all: true, is_warehouse_watermark: false },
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
test('daily and historic counts separate; what was checked is said in plain words', () => {
  assert.equal(before.total, 1); assert.equal(before.backfillTotal, 1); assert.equal(before.payTotal, 0);
  assert.equal(beforeState.notice, ''); assert.equal(beforeState.tier, 'mapping'); assert.equal(beforeState.readOnly, false);
  assert.equal(beforeState.coverageLine, 'Checked the 116 warehouse loads stored in the Hub; the newest stored copy is from 1 Dec 2026, 09:30 UTC. '
    + 'A load that was never fetched, or that changed at the warehouse since its copy was stored, is not checked here. To fetch loads: Accounting, Bills, Warehouse check (needs Warehouse check: Validate).');
  assert.equal(before.groups[0].area, 'Inbound trucking'); assert.equal(before.groups[0].title, 'Warehouse loads with no trucking bill linked');
});
test('coverage line never calls the stored copy the warehouse, and says so when nothing or nothing known was checked', () => {
  assert.match(inboundCoverageLine({ population: 'stored_receipts_only', count: 0 }), /^No warehouse loads are stored in the Hub for the dates you may see, so none were checked\./);
  assert.match(inboundCoverageLine({ population: 'stored_receipts_only', count: 1, newest_stored_at: null }), /^Checked the 1 warehouse load stored in the Hub\. A load that was never fetched/);
  for (const bad of [null, {}, { population: 'warehouse', count: 5 }, { population: 'stored_receipts_only', count: -1 }, { population: 'stored_receipts_only', count: '5' }]) {
    assert.equal(inboundCoverageLine(bad), 'Which warehouse loads were checked could not be confirmed.');
  }
  assert(!/up to date|all loads|every load|complete/i.test(beforeState.coverageLine));
});
test('loads that could not be checked are named with a plain reason, not counted in silence', () => {
  const r = response(); r.skipped = [{ source, receipt_id: '2073', state: 'cannot_assess', reason: 'receipt_not_ready' },
    { source, receipt_id: '2080', state: 'cannot_assess', reason: 'coverage_evidence_unavailable' }];
  const state = inboundFeedState(r, null, userId);
  assert.equal(state.notice, '2 stored loads could not be checked and are not in this list: load 2073 (the stored warehouse load is a draft or is incomplete); '
    + 'load 2080 (a bill linked to this load is outside what you may see). This does not say whether a bill is linked.');
  r.skipped = Array.from({ length: 11 }, (_, i) => ({ source, receipt_id: String(3000 + i), state: 'cannot_assess', reason: 'receipt_not_ready' }));
  assert.match(inboundFeedState(r, null, userId).notice, /^11 stored loads could not be checked .*load 3007 \([^)]+\); and 3 more\. /);
  assert(!/_/.test(inboundFeedState(r, null, userId).notice));
});
test('a load with no candidate bill is a real task that opens Bills, in both tiers', () => {
  const r = response(); r.tasks = [review()]; r.backfill = [review('old1', 'inbound_bill_backfill')];
  const state = inboundFeedState(r, null, userId), feed = buildFeed({ inbound: state });
  assert.equal(state.tasks.length, 1); assert.equal(state.backfill.length, 1); assert.equal(feed.total, 1); assert.equal(feed.backfillTotal, 1);
  assert.deepEqual(state.tasks[0].target, { kind: 'acct', sub: 'bills', source, receipt_id: 'r1' }); assert.equal(state.tasks[0].stale, false);
  const low = inboundFeedState(intake(), null, userId);
  assert.equal(low.tier, 'intake'); assert.equal(low.tasks.length, 1); assert.equal(low.backfill.length, 1); assert.equal(low.backfill[0].target.kind, 'bill');
  assert.equal(low.tasks[0].amount, null);
});
test('a review task only resolves on explicit coverage, exactly like a candidate task', () => {
  const r = response(); r.tasks = [review()]; const open = inboundFeedState(r, null, userId), feed = buildFeed({ inbound: open });
  const gone = buildFeed({ inbound: inboundFeedState({ ...r, tasks: [] }, open, userId) });
  assert.equal(gone.total, 1); assert.equal(gone.inbound.tasks[0].stale, true); assert.equal(compareFeed(feed, gone).fixed.length, 0);
  const done = buildFeed({ inbound: inboundFeedState(resolvedResponse(), open, userId) });
  assert.equal(compareFeed(feed, done).fixed.length, 1); assert.equal(done.inbound.tasks.length, 0);
});
test('an intake answer carrying money, an editor target or the wrong tier is refused, never trimmed', () => {
  for (const change of [x => { x.amount = '$20.00 estimate'; }, x => { x.estimate_cents = 2000; }, x => { x.sold_estimate_cents = 0; }, x => { x.releases = []; },
    x => { x.target = item().target; x.state = 'bill_not_linked'; }, x => { x.tier = 'mapping'; }, x => { x.target = { ...x.target, sub: 'wires' }; }, x => { x.read_only = true; }]) {
    const r = intake(); change(r.tasks[0]); assert.equal(inboundFeedState(r, null, userId).tasks.length, 0);
  }
  const mixed = intake(); mixed.scope.tier = 'mapping'; assert.equal(inboundFeedState(mixed, null, userId).ok, false);
  const unknown = response(); unknown.tier = 'admin'; unknown.scope.tier = 'admin'; assert.equal(inboundFeedState(unknown, null, userId).ok, false);
  const none = response(); delete none.tier; assert.equal(inboundFeedState(none, null, userId).ok, false);
  const wrong = response(); wrong.tasks = [{ ...item(), target: { kind: 'bill', id: 'bill1', source, receipt_id: 'r1' } }];
  assert.equal(inboundFeedState(wrong, null, userId).tasks.length, 0); // a mapping answer never sends a candidate to plain Bills
});
test('losing the cost switches is a new scope: nothing with dollars is carried over', () => {
  const low = inboundFeedState(intake(), beforeState, userId);
  assert.equal(low.changedScope, true); assert.equal(low.tasks.length, 1); assert(low.tasks.concat(low.backfill).every(x => x.tier === 'intake' && !x.stale));
  assert(!JSON.stringify(low.tasks.concat(low.backfill)).includes('inbound_cost_mapping'));
  const failed = inboundFeedState({ ok: false, status: 503, scope_invalidated: false, source, scope: intake().scope }, beforeState, userId);
  assert.deepEqual(failed.tasks, []); assert.deepEqual(failed.backfill, []);
});
test('team view: read only, nothing kept from before, nothing resolves, and a personal answer is not accepted as a team one', () => {
  const subject = 'fixture-report';
  const team = r => ({ ...r, read_only: true, scope: { ...r.scope, subject_id: subject, key: r.scope.key + '|team' },
    tasks: r.tasks.map(x => ({ ...x, read_only: true })), backfill: r.backfill.map(x => ({ ...x, read_only: true })) });
  const state = inboundFeedState(team(response()), beforeState, userId, subject);
  assert.equal(state.ok, true); assert.equal(state.readOnly, true); assert.equal(state.tasks.length, 1); assert.equal(state.changedScope, false);
  const done = inboundFeedState(team(resolvedResponse()), state, userId, subject);
  assert.deepEqual(done.resolvable, []); assert.equal(done.tasks.length, 0);
  assert.equal(inboundFeedState(response(), null, userId, subject).ok, false);
  assert.equal(inboundFeedState(team(response()), null, userId).ok, false);
  assert.equal(inboundFeedState(team(response()), null, userId, 'someone-else').ok, false);
  const failed = inboundFeedState({ ok: false, status: 503 }, state, userId, subject);
  assert.deepEqual(failed.tasks, []); assert.deepEqual(failed.backfill, []);
  const unmarked = team(response()); unmarked.tasks[0].read_only = false; assert.equal(inboundFeedState(unmarked, null, userId, subject).tasks.length, 0);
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
test('a failed answer from the route keeps the earlier list only when it names the same verified scope', () => {
  const failed = extra => ({ ok: false, status: 503, unavailable: true, stale: true, read_complete: false, tasks: [], backfill: [], skipped: [], coverage: [],
    verified_receipt_keys: [], resolvable_receipt_keys: [], ...extra });
  const nothingKept = state => { assert.equal(state.ok, false); assert.deepEqual(state.tasks, []); assert.deepEqual(state.backfill, []);
    assert.deepEqual(state.resolvable, []); assert.equal(state.scopeKey, undefined); assert.equal(state.scope, undefined); assert.equal(state.tier, undefined);
    assert(!/\$|estimate|inbound_cost_mapping/.test(JSON.stringify({ ...state, notice: '' }))); };
  // The route answered, the read failed and no scope is named: nothing is kept, flag or no flag.
  for (const scope_invalidated of [false, undefined, true]) nothingKept(inboundFeedState(failed({ scope_invalidated, source: null, scope: null }), beforeState, userId));
  // It names a narrower scope: the margin switch was taken away after the list with dollars was read.
  nothingKept(inboundFeedState(failed({ scope_invalidated: false, source, scope: intake().scope }), beforeState, userId));
  // It names another person, a scope with no usable key, or another warehouse source.
  for (const scope of [{ ...response().scope, user_id: 'someone-else' }, { ...response().scope, key: undefined }, { ...response().scope, key: '' }, { ...response().scope, key: 7 }])
    nothingKept(inboundFeedState(failed({ scope_invalidated: false, source, scope }), beforeState, userId));
  nothingKept(inboundFeedState(failed({ scope_invalidated: false, source: 'nextrade-staging', scope: response().scope }), beforeState, userId));
  // Same verified scope: the list stays, marked unverified, and nothing resolves.
  const same = inboundFeedState(failed({ scope_invalidated: false, source, scope: response().scope }), beforeState, userId);
  assert.equal(same.tasks.length, 1); assert.equal(same.backfill.length, 1); assert(same.tasks.concat(same.backfill).every(x => x.stale === true)); assert.deepEqual(same.resolvable, []);
  // The request never reached the route (network, gateway): nothing was said about scope, so the list stays as unverified.
  for (const lost of [{ ok: false, error: 'could not reach the server (network)' }, { ok: false, status: 504, error: 'the server did not answer properly (HTTP 504)' }]) {
    const state = inboundFeedState(lost, beforeState, userId);
    assert.equal(state.tasks.length, 1); assert(state.tasks.every(x => x.stale === true)); assert.deepEqual(state.resolvable, []);
  }
  // 401 and 403 keep nothing, as before.
  for (const status of [401, 403]) nothingKept(inboundFeedState({ ok: false, status, error: 'refused' }, beforeState, userId));
});
test('the editor level in the browser follows the server revenue rule: on by default with P&L: View, only an explicit OFF removes it', () => {
  const others = INBOUND_FEED_PERMISSIONS.filter(permission => permission !== 'pnl.view_revenue');
  const perms = Object.fromEntries(['accounting.clickbooks.access', ...others].map(p => [p, true]));
  assert.equal(Object.hasOwn(perms, 'pnl.view_revenue'), false);
  for (const role of ['staff', 'admin']) { assert.equal(feedAccess(false, perms, role).canInboundMapping, true, role); assert.equal(feedAccess(false, perms, role).canInbound, true, role); }
  for (const empty of [undefined, null]) assert.equal(feedAccess(false, { ...perms, 'pnl.view_revenue': empty }, 'staff').canInboundMapping, true);
  // an explicit OFF is a researcher: no editor and no list
  const off = feedAccess(false, { ...perms, 'pnl.view_revenue': false }, 'staff'); assert.equal(off.canInboundMapping, false); assert.equal(off.canInbound, false);
  // no other switch became optional, and the default needs P&L: View itself
  for (const permission of others) { const less = { ...perms }; delete less[permission]; assert.equal(feedAccess(false, less, 'staff').canInboundMapping, false, permission); }
  assert.equal(feedAccess(false, { ...perms, 'accounting.clickbooks.access': false, 'accounting.wavehub.access': true }, 'staff').canInboundMapping, false);
});
test('direct addResolved does not accept an unverified inbound completion', () => {
  assert.equal(addResolved([], [{ item: item() }], buildFeed({})).length, 0);
});
test('two access levels, KTC only, no ordinary admin bypass: eight switches open the editor, Bills: Manage + Warehouse check: View show the load', () => {
  const perms = Object.fromEntries(['accounting.clickbooks.access', ...INBOUND_FEED_PERMISSIONS].map(p => [p, true]));
  assert.equal(feedAccess(false, perms, 'staff').canInbound, true); assert.equal(feedAccess(false, perms, 'staff').canInboundMapping, true);
  for (const permission of INBOUND_FEED_PERMISSIONS) assert.equal(feedAccess(false, { ...perms, [permission]: false }, 'admin').canInboundMapping, false, permission);
  const low = Object.fromEntries(['accounting.clickbooks.access', ...INBOUND_INTAKE_FEED_PERMISSIONS].map(p => [p, true]));
  for (const role of ['staff', 'admin', 'owner']) {
    assert.equal(feedAccess(false, low, role).canInbound, true, role); assert.equal(feedAccess(false, low, role).canInboundMapping, false, role);
    for (const permission of INBOUND_INTAKE_FEED_PERMISSIONS) assert.equal(feedAccess(false, { ...low, [permission]: false }, role).canInbound, false, permission);
    assert.equal(feedAccess(false, {}, role).canInbound, false, role);
  }
  // a researcher ("See sales & revenue" off) has no Bills, so no inbound list either
  assert.equal(feedAccess(false, { ...low, 'pnl.view_revenue': false }, 'staff').canInbound, false);
  assert.equal(feedAccess(false, { ...perms, 'accounting.clickbooks.access': false, 'accounting.wavehub.access': true }, 'admin').canInbound, false);
  assert.equal(feedAccess(false, { ...low, 'accounting.clickbooks.access': false, 'accounting.wavehub.access': true }, 'admin').canInbound, false);
  assert.equal(feedAccess(true, {}, 'super_admin').canInbound, true); assert.equal(feedAccess(true, {}, 'super_admin').canInboundMapping, true);
  assert.equal(feedShowsTask({ canInbound: false }, 'inbound_bill_missing'), false); assert.equal(feedShowsTask({ canInbound: true }, 'inbound_bill_backfill'), true);
  for (const key of ['inbound_bill_missing', 'inbound_bill_backfill']) {
    const task = FEED_TASKS.find(t => t.key === key);
    assert.equal(task.needs.length, 3); assert.equal(meetsTask(task, p => low[p] === true), true); assert.equal(meetsTask(task, p => p === 'bills.manage'), false);
    assert.match(task.needsWords, /Bills: Manage \+ Warehouse check: View/); assert(!/mapping|backfill|Historic/.test(task.label));
  }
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

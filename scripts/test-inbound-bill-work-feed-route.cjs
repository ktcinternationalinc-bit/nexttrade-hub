// Actual POST + auth, permission, payroll, history, parser and server helpers.
// Run: D:/NODE.JS/node.exe scripts/test-inbound-bill-work-feed-route.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, seedReceipt, seedBill, seedMapping, noResolution, ACTOR, AUTH, BILL, SOURCE, REQUIRED, EVIDENCE, ORIGIN } = require('./test-inbound-bill-work-feed-server.cjs');
const noEvidence = h => assert(!h.calls.some(call => call.kind === 'query' && EVIDENCE.includes(call.table)));
const invalidated = out => {
  assert.equal(out.scope_invalidated, true); assert.equal(out.ok, false); assert.equal(out.read_complete, false);
  for (const field of ['tasks', 'backfill', 'skipped', 'coverage', 'verified_receipt_keys', 'resolvable_receipt_keys']) assert.deepEqual(out[field], []);
  for (const field of ['source', 'scope', 'snapshot', 'totals']) assert.equal(out[field], null);
  assert(!JSON.stringify(out).includes('PRIVATE'));
};

test('actual authenticated self feed returns the agreed scoped stored-only contract without writes', async () => {
  const h = harness(); seedReceipt(h); seedBill(h); const before = structuredClone(h.tables), out = await h.post();
  assert.equal(out.ok, true); assert.equal(out.installed, true); assert.equal(out.unavailable, false); assert.equal(out.stale, false);
  assert.equal(out.scope_invalidated, false);
  assert.equal(out.scope.user_id, ACTOR); assert.equal(out.scope.history_floor, '2026-06-01'); assert.equal(out.scope.payroll_excluded, true);
  assert.equal(out.snapshot.receipt_population, 'stored_receipts_only'); assert.equal(out.snapshot.warehouse_read, false);
  assert.equal(out.snapshot.source, out.source); assert.equal(out.snapshot.scope_key, out.scope.key);
  assert.equal(out.tasks.length, 1); noResolution(out); assert.deepEqual(h.tables, before); assert.deepEqual(h.violations, []);
});
test('absent/bad/anonymous/inactive identities cannot reach evidence', async () => {
  for (const [options, headers, status] of [[{}, { authorization: '' }, 401], [{}, { authorization: 'Bearer bad' }, 401],
    [{ authUser: { id: AUTH, is_anonymous: true } }, {}, 401], [{ authUser: { id: AUTH, deleted_at: '2026-01-01' } }, {}, 403],
    [{ profiles: [] }, {}, 403], [{ profiles: [{ profile_id: ACTOR }, { profile_id: BILL }] }, {}, 403]]) {
    const h = harness(options), out = await h.post(h.request({ action: 'list' }, headers), status); noEvidence(h); noResolution(out); invalidated(out);
  }
});
test('spoofed caller and cross-origin requests are rejected before evidence reads', async () => {
  for (const request of [h => h.request({ action: 'list', user_id: BILL }), h => h.request({ action: 'list' }, { origin: 'https://other.invalid' }),
    h => h.request({ action: 'list' }, { origin: '' })]) {
    const h = harness(); invalidated(await h.post(request(h), 403)); noEvidence(h);
  }
});
test('feed_for is explicitly rejected even when null, empty, self or false', async () => {
  for (const feed_for of [null, '', false, ACTOR, BILL]) {
    const h = harness(); await h.post({ action: 'list', feed_for }, 400); assert.deepEqual(h.calls, []);
  }
});
test('every exact mapping read/manage permission is enforced before evidence', async () => {
  for (const permission of REQUIRED) {
    const h = harness(); h.deny(permission); invalidated(await h.post({ action: 'list' }, 403)); noEvidence(h);
  }
});
test('admin and owner roles do not grant mapping permissions; verified superadmin still needs readable scope', async () => {
  for (const role of ['admin', 'owner']) {
    const h = harness(); h.tables.users[0].role = role; h.tables.module_permissions = [];
    await h.post({ action: 'list' }, 403); noEvidence(h);
  }
  const h = harness(); h.tables.users[0].role = 'super_admin'; h.tables.module_permissions = [];
  assert.equal((await h.post()).scope.payroll_excluded, false);
  h.state.errors.module_permissions = { message: 'PRIVATE' }; await h.post({ action: 'list' }, 503);
});
test('Bills view alone, cost entry alone and warehouse view alone never grant this feed', async () => {
  for (const permissions of [['bills.view', 'accounting.clickbooks.access'], ['accounting.cost_entry'], ['bills.weight_check.view']]) {
    const h = harness(); h.tables.module_permissions = permissions.map(module_name => ({ user_id: ACTOR, module_name, has_access: true }));
    await h.post({ action: 'list' }, 403); noEvidence(h);
  }
});
test('payroll, permissions and history read failures expose no private error or resolution', async () => {
  for (const table of ['users', 'module_permissions', 'expense_categories', 'app_settings']) {
    const h = harness(); h.state.errors[table] = { message: 'PRIVATE-DETAIL', code: '42501' };
    const out = await h.post({ action: 'list' }, 503); noEvidence(h); noResolution(out); invalidated(out);
  }
});
test('source is server-configured and denied configuration never reaches evidence or a warehouse network', async () => {
  for (const [patch, body, status] of [[{}, { action: 'list', source: 'nextrade-staging' }, 409],
    [{ NEXTRADE_RECEIPTS_URL: 'https://other.invalid/receipts' }, { action: 'list' }, 503],
    [{ NEXTRADE_RECEIPTS_ALLOW_LIVE: 'no' }, { action: 'list' }, 503],
    [{ SUPABASE_SERVICE_ROLE_KEY: '' }, { action: 'list' }, 503]]) {
    const h = harness(); Object.assign(h.state.env, patch); invalidated(await h.post(body, status)); noEvidence(h);
  }
});
test('configured staging source cannot return live candidates, receipt coverage or resolutions', async () => {
  const h = harness(); seedReceipt(h); seedBill(h);
  h.state.env.NEXTRADE_RECEIPTS_URL = 'https://nextrade-staging.com/api/hub-feed/receipts';
  const out = await h.post(); assert.equal(out.source, 'nextrade-staging'); assert.equal(out.tasks.length, 0); noResolution(out);
});
test('payroll candidate bills and line descriptions remain absent from every response field', async () => {
  const h = harness(); seedReceipt(h); seedBill(h, { vendor_name: 'PRIVATE payroll carrier' }, { description: 'Payroll LOAD-11-ABC' });
  const out = await h.post(); assert.equal(out.tasks.length, 0); noResolution(out);
  assert(!JSON.stringify(out).includes(BILL)); assert(!JSON.stringify(out).includes('PRIVATE'));
});
test('hidden payroll mapping blocks coverage without leaking hidden bill metadata', async () => {
  const h = harness(), r = seedReceipt(h), b = seedBill(h, { vendor_name: 'PRIVATE payroll carrier' }); seedMapping(h, r, b);
  const out = await h.post(); noResolution(out); assert.equal(out.skipped[0].reason, 'coverage_evidence_unavailable');
  assert(!JSON.stringify(out).includes(BILL)); assert(!JSON.stringify(out).includes('PRIVATE'));
});
test('history and business filters hide candidates and never turn absence into a missing bill', async () => {
  for (const patch of [{ bill_date: '2026-05-01' }, { wave_business_id: 'OTHER-BUSINESS' }]) {
    const h = harness(); seedReceipt(h); seedBill(h, { ...patch, vendor_name: 'PRIVATE-CARRIER' });
    const out = await h.post(); assert.equal(out.tasks.length, 0); noResolution(out);
    assert(!JSON.stringify(out).includes(BILL)); assert(!JSON.stringify(out).includes('PRIVATE'));
  }
});
test('missing mapping or receipt SQL returns unavailable/setup-needed rather than installed complete emptiness', async () => {
  for (const table of EVIDENCE) for (const code of ['42P01', 'PGRST205', '42703', 'PGRST204']) {
    const h = harness(); h.state.errors[table] = { code, message: 'PRIVATE SQL' };
    const out = await h.post({ action: 'list' }, 503);
    assert.equal(out.installed, false); assert.equal(out.setup_needed, true); assert.equal(out.unavailable, true); assert.equal(out.stale, true);
    assert.equal(out.scope_invalidated, false);
    assert.equal(out.read_complete, false); noResolution(out); assert(!JSON.stringify(out).includes('PRIVATE'));
  }
});
test('permission/timeout/null/throwing evidence failures are unavailable, not misreported missing SQL', async () => {
  for (const mode of ['42501', '57014', 'null', 'throw']) {
    const h = harness();
    h.state.hook = call => {
      if (call.table !== 'pnl_inbound_cost_versions') return;
      if (mode === 'throw') throw new Error('PRIVATE');
      return { data: null, error: mode === 'null' ? null : { code: mode, message: 'PRIVATE' } };
    };
    const out = await h.post({ action: 'list' }, 503); assert.equal(out.installed, null); assert.equal(out.setup_needed, false);
    assert.equal(out.scope_invalidated, false);
    noResolution(out); assert(!JSON.stringify(out).includes('PRIVATE'));
  }
});
test('complete pending coverage has exact explicit resolution key, never validation or payment claims', async () => {
  const h = harness(), r = seedReceipt(h); seedMapping(h, r, seedBill(h, { validation_status: 'pending' }));
  const out = await h.post(); assert.deepEqual(out.resolvable_receipt_keys, [SOURCE + '|11']);
  assert.equal(out.coverage[0].state, 'needs_review'); assert.equal(out.coverage[0].review_required, true); assert.equal(out.tasks.length, 0);
  assert.deepEqual(h.violations, []);
});
test('permission revocation before returning the snapshot suppresses all evidence', async () => {
  const h = harness(); seedReceipt(h); seedBill(h); let reads = 0;
  h.state.hook = call => { if (call.table === 'wc_receipt_versions' && ++reads === 2) h.deny('bills.manage'); };
  const out = await h.post({ action: 'list' }, 403); assert.equal(out.tasks.length, 0); noResolution(out); invalidated(out);
});
test('history scope changed during assembly is not accepted as the old scope', async () => {
  const h = harness(); seedReceipt(h); seedBill(h); let reads = 0;
  h.state.hook = call => { if (call.table === 'wc_receipt_versions' && ++reads === 2) h.tables.app_settings[0].value.customFrom = '2026-07-01'; };
  const out = await h.post({ action: 'list' }, 503); noResolution(out); invalidated(out);
});
test('failed refresh after a covered response never returns earlier resolution keys', async () => {
  const h = harness(), r = seedReceipt(h); seedMapping(h, r, seedBill(h)); assert.equal((await h.post()).resolvable_receipt_keys.length, 1);
  h.state.errors.wc_receipt_versions = { code: '57014', message: 'PRIVATE' };
  const out = await h.post({ action: 'list' }, 503); noResolution(out); assert.equal(out.snapshot, null); assert.equal(out.scope_invalidated, false);
});
test('unsupported writes, injected scope/candidates and malformed or oversized requests do nothing', async () => {
  for (const body of [{ action: 'save' }, { action: 'refresh' }, { action: 'list', floor: null },
    { action: 'list', candidate_search: { complete: true } }, { action: 'list', receipt_ids: [11] }]) {
    const h = harness(); await h.post(body, 400); assert.deepEqual(h.calls, []);
  }
  for (const [body, status] of [['{', 400], ['null', 400], ['[]', 400], [JSON.stringify({ action: 'list', padding: 'x'.repeat(128001) }), 413]]) {
    const h = harness(); await h.post(new Request(ORIGIN, { method: 'POST', body, headers: { 'content-type': 'application/json' } }), status);
    assert.deepEqual(h.calls, []);
  }
});
test('staging reads preserve positive candidates only for configured staging receipt IDs', async () => {
  const h = harness(); h.state.env.NEXTRADE_RECEIPTS_URL = 'https://nextrade-staging.com/api/hub-feed/receipts';
  seedReceipt(h, { source: 'nextrade-staging' }); seedBill(h); const out = await h.post();
  assert.equal(out.tasks.length, 1); assert.equal(out.tasks[0].target.source, 'nextrade-staging');
  assert.equal(out.snapshot.source, 'nextrade-staging'); assert.deepEqual(out.verified_receipt_keys, ['nextrade-staging|11']); noResolution(out);
});
test('unknown scope metadata results invalidate prior state before any evidence read', async () => {
  for (const table of ['users', 'module_permissions', 'expense_categories', 'app_settings']) for (const mode of ['throw', 'null', 'null-data', 'malformed']) {
    const h = harness();
    h.state.hook = call => {
      if (call.table !== table) return;
      if (mode === 'throw') throw new Error('PRIVATE scope details');
      return mode === 'null' ? null : { data: mode === 'null-data' ? null : {}, error: null };
    };
    invalidated(await h.post({ action: 'list' }, 503)); noEvidence(h);
  }
});
test('scope metadata failures after evidence assembly explicitly invalidate old tasks and resolutions', async () => {
  for (const table of ['users', 'module_permissions', 'expense_categories', 'app_settings']) for (const mode of ['error', 'throw', 'null-data']) {
    const h = harness(), r = seedReceipt(h); seedMapping(h, r, seedBill(h)); let reads = 0, finished = false;
    h.state.hook = call => {
      if (call.table === 'wc_receipt_versions' && ++reads === 2) finished = true;
      if (!finished || call.table !== table) return;
      if (mode === 'throw') throw new Error('PRIVATE scope details');
      return { data: null, error: mode === 'error' ? { code: '57014', message: 'PRIVATE' } : null };
    };
    invalidated(await h.post({ action: 'list' }, 503));
  }
});
test('payroll restriction introduced mid-read invalidates the old feed without leaking the bill', async () => {
  const h = harness(); seedReceipt(h); seedBill(h); let reads = 0;
  h.state.hook = call => { if (call.table === 'wc_receipt_versions' && ++reads === 2) h.tables.vendor_bills[0].vendor_name = 'PRIVATE payroll'; };
  invalidated(await h.post({ action: 'list' }, 503));
});
test('evidence outage cannot mask concurrent permission, history, payroll or source invalidation', async () => {
  for (const kind of ['permission', 'history', 'payroll', 'source', 'unknown-scope']) {
    const h = harness(); seedReceipt(h); seedBill(h);
    h.state.hook = call => {
      if (call.table !== 'pnl_inbound_cost_versions') return;
      if (kind === 'permission') h.deny('bills.manage');
      if (kind === 'history') h.tables.app_settings[0].value.customFrom = '2026-07-01';
      if (kind === 'payroll') h.tables.vendor_bills[0].vendor_name = 'PRIVATE payroll';
      if (kind === 'source') h.state.env.NEXTRADE_RECEIPTS_URL = 'https://nextrade-staging.com/api/hub-feed/receipts';
      if (kind === 'unknown-scope') h.state.errors.app_settings = { code: '57014', message: 'PRIVATE' };
      return { data: null, error: { code: '57014', message: 'PRIVATE evidence timeout' } };
    };
    invalidated(await h.post({ action: 'list' }, kind === 'permission' ? 403 : 503));
  }
});
test('evidence-only outage permits stale retention only after successful final scope verification', async () => {
  const h = harness(); seedReceipt(h); seedBill(h);
  assert.equal((await h.post()).tasks.length, 1); h.calls.length = 0;
  h.state.errors.pnl_inbound_cost_versions = { code: '57014', message: 'PRIVATE' };
  const out = await h.post({ action: 'list' }, 503);
  assert.equal(out.scope_invalidated, false); assert.equal(out.stale, true); noResolution(out);
  const failedRead = h.calls.findIndex(call => call.table === 'pnl_inbound_cost_versions');
  assert(h.calls.slice(failedRead + 1).some(call => call.table === 'app_settings'));
});
test('unverifiable re-authentication and malformed history invalidate cached feed state', async () => {
  for (const options of [{ authError: { message: 'PRIVATE' } }, { profileError: { message: 'PRIVATE' } }]) {
    const h = harness(options); invalidated(await h.post({ action: 'list' }, options.authError ? 401 : 503)); noEvidence(h);
  }
  const h = harness(); h.tables.app_settings[0].value.customFrom = '2026-02-30';
  invalidated(await h.post({ action: 'list' }, 503)); noEvidence(h);
});

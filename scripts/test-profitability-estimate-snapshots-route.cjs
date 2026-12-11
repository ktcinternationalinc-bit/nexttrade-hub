// Actual POST, authentication, authorization, snapshot server and strict loaders.
// Run: D:/NODE.JS/node.exe scripts/test-profitability-estimate-snapshots-route.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, seed, intent, writes, financeReads, uuid, ACTOR, AUTH, REQUEST, BASE, TABLE, RPC, ORIGIN, SERVER } = require('./test-profitability-estimate-snapshots-server.cjs');
const noSnapshotRead = h => assert(!h.calls.some(call => call.table === TABLE));
const privateSafe = out => { assert(!JSON.stringify(out).includes('PRIVATE')); assert(!JSON.stringify(out).includes('synthetic-service')); };

test('actual authenticated list and preview use verified Hub profile and no mutations', async () => {
  const h = harness(); seed(h); assert.deepEqual((await h.post()).snapshots, []);
  const out = await h.post({ action: 'preview', user_id: ACTOR });
  assert(out.document.current.rows.length > 0); assert.equal(out.scope_invalidated, false); assert.equal(writes(h).length, 0); assert.notEqual(ACTOR, AUTH);
});
test('missing, invalid, anonymous, inactive or ambiguous identities are denied before snapshot reads', async () => {
  for (const [options, headers, status] of [[{}, { authorization: '' }, 401], [{}, { authorization: 'Bearer invalid' }, 401],
    [{ authUser: null }, {}, 401], [{ authUser: { id: AUTH, is_anonymous: true } }, {}, 401],
    [{ authUser: { id: AUTH, deleted_at: '2026-01-01' } }, {}, 403], [{ profiles: [] }, {}, 403],
    [{ profiles: [{ profile_id: ACTOR }, { profile_id: uuid('other') }] }, {}, 403]]) {
    const h = harness(options), out = await h.post({}, status, headers); assert.equal(out.scope_invalidated, true); noSnapshotRead(h); assert.equal(financeReads(h).length, 0);
  }
});
test('spoofed profile and cross-origin requests cannot read or capture evidence', async () => {
  for (const [body, headers] of [[{ user_id: AUTH }, {}], [{}, { origin: 'https://other.invalid' }], [{}, { origin: '' }]]) {
    const h = harness(); assert.equal((await h.post(body, 403, headers)).scope_invalidated, true); noSnapshotRead(h);
  }
});
test('all actions require superadmin even when staff has every report grant', async () => {
  for (const role of ['staff', 'owner', 'admin']) for (const action of ['list', 'preview', 'detail', 'capture', 'outcome']) {
    const h = harness(); h.tables.users[0].role = role;
    h.tables.module_permissions = ['accounting.clickbooks.access', 'pnl.view', 'pnl.view_margin', 'pnl.view_revenue',
      'accounting.view_totals', 'accounting.view_invoicing', 'accounting.change_dates'].map(module_name => ({ user_id: ACTOR, module_name, has_access: true }));
    const body = { action, ...(action === 'detail' ? { id: uuid('snapshot') } : action === 'outcome' ? { request_id: REQUEST }
      : action === 'capture' ? { request_id: REQUEST, expected_revision: 0, preview_hash: 'a'.repeat(64), reason: 'Reviewed' } : {}) };
    assert.equal((await h.post(body, 403)).scope_invalidated, true); noSnapshotRead(h); assert.equal(writes(h).length, 0);
  }
});
test('unknown permission results never grant superadmin bypass or leak raw errors', async () => {
  for (const table of ['users', 'module_permissions']) for (const mode of ['error', 'null', 'throw']) {
    const h = harness(); h.state.hook = call => {
      if (call.table !== table) return;
      if (mode === 'throw') throw new Error('PRIVATE permissions');
      return { data: null, error: mode === 'error' ? { code: '42501', message: 'PRIVATE' } : null };
    };
    const out = await h.post({}, 503); assert.equal(out.scope_invalidated, true); privateSafe(out); noSnapshotRead(h);
  }
});
test('browser documents, actor, history overrides, updates and malformed bounded inputs are rejected', async () => {
  for (const body of [{ document: {} }, { actor: ACTOR }, { floor: null }, { captured_at: '2026-01-01' }, { action: 'delete' },
    { action: 'update' }, { company_id: 'NEXTRADE_BOOKS' }, { currency: 'CAD' }, { month: '2026-13' },
    { action: 'detail', id: 'bad' }, { action: 'outcome', request_id: 'bad' },
    { action: 'detail', id: [uuid('snapshot')] }, { action: 'outcome', request_id: [REQUEST] },
    { action: 'capture', request_id: REQUEST, expected_revision: -1, preview_hash: 'a'.repeat(64), reason: 'ok' }]) {
    const h = harness(); await h.post(body, 400); assert.deepEqual(h.calls, []);
  }
  for (const [body, status] of [['{', 400], ['null', 400], ['[]', 400], [JSON.stringify({ padding: 'x'.repeat(9000) }), 413]]) {
    const h = harness(); await h.post(new Request(ORIGIN, { method: 'POST', body }), status); assert.deepEqual(h.calls, []);
  }
});
test('missing storage returns honest setup-needed for list and preview', async () => {
  for (const action of ['list', 'preview']) for (const code of ['42P01', 'PGRST205', '42703']) {
    const h = harness(); h.state.errors[TABLE] = { code, message: 'PRIVATE SQL' };
    const out = await h.post({ action }, 503); assert.equal(out.setup_needed, true); assert.equal(out.scope_invalidated, false);
    assert.equal(out.snapshots, undefined); assert.equal(out.document, undefined); privateSafe(out);
  }
});
test('failed source read remains unavailable, never empty preview, and raw errors stay private', async () => {
  for (const table of ['accounting_invoices', 'vendor_bill_lines', 'pl_line_costs', 'profitability_report_selections']) {
    const h = harness(); seed(h); h.state.errors[table] = { code: '57014', message: 'PRIVATE query details' };
    const out = await h.post({ action: 'preview' }, 503); privateSafe(out); assert.equal(out.document, undefined); assert.equal(writes(h).length, 0);
  }
});
test('real capture assigns actor from verified profile and records only one append RPC', async () => {
  const h = harness(); seed(h); const p = await h.post({ action: 'preview' });
  const out = await h.post({ action: 'capture', user_id: ACTOR, expected_revision: p.expected_revision,
    preview_hash: p.preview_hash, request_id: REQUEST, reason: 'Reviewed synthetic monthly evidence' });
  assert.equal(out.snapshot.actor, ACTOR); assert.notEqual(out.snapshot.actor, AUTH); assert.equal(out.replayed, false); assert.equal(writes(h).length, 1);
  assert.equal(writes(h)[0].args.p.actor, ACTOR); assert(!h.calls.some(call => call.name && ![RPC, 'bank_visibility_profile_for_identity'].includes(call.name)));
});
test('lost capture response supports read-only outcome then same-payload replay without current reads', async () => {
  const h = harness(); seed(h); const body = await intent(h);
  h.state.rpc = p => { h.commit(p); throw new Error('PRIVATE timeout after commit'); };
  const uncertain = await h.post(body, 503); assert.equal(uncertain.outcome_unknown, true); privateSafe(uncertain);
  h.state.rpc = null; h.state.errors.accounting_invoices = { code: '57014', message: 'PRIVATE' }; h.calls.length = 0;
  const outcome = await h.post({ action: 'outcome', request_id: REQUEST }); assert.equal(outcome.status, 'committed');
  const replay = await h.post(body); assert.equal(replay.replayed, true); assert.deepEqual(replay.snapshot, outcome.snapshot);
  assert.equal(writes(h).length, 0); assert.equal(financeReads(h).length, 0);
});
test('manual retry after never-arrived not_found uses same intent and appends exactly once', async () => {
  const h = harness(); seed(h); const body = await intent(h);
  const outcome = await h.post({ action: 'outcome', request_id: REQUEST }); assert.equal(outcome.status, 'not_found'); assert.equal(outcome.absence_confirmed, false);
  await h.post(body); assert.equal((await h.post(body)).replayed, true); assert.equal(writes(h).length, 1);
});
test('stale preview and revision conflicts reject without automatic retry', async () => {
  const h = harness(); seed(h); const body = await intent(h); h.tables.pl_group_costs[0].cost_per_lb = 0.5;
  const out = await h.post(body, 409); assert.equal(out.code, 'preview_changed'); assert.equal(out.outcome_unknown, false); assert.equal(writes(h).length, 0);
});
test('deactivating the Hub identity during preview suppresses the saved comparison', async () => {
  const h = harness(); seed(h);
  h.state.hook = call => { if (call.table === 'accounting_invoices') h.state.profiles = []; };
  const out = await h.post({ action: 'preview' }, 403);
  assert.equal(out.scope_invalidated, true); assert.equal(out.document, undefined); assert.equal(writes(h).length, 0);
});

test('permission loss during preview clears scope and suppresses all values', async () => {
  const h = harness(); seed(h); let reads = 0;
  h.state.hook = call => { if (call.table === 'accounting_invoices' && ++reads === 2) h.tables.users[0].role = 'staff'; };
  const out = await h.post({ action: 'preview' }, 403); assert.equal(out.scope_invalidated, true); assert.equal(out.document, undefined); assert.equal(writes(h).length, 0);
});
test('permission loss before RPC prevents capture', async () => {
  const h = harness(); seed(h); const body = await intent(h); let reads = 0;
  h.state.hook = call => { if (call.table === 'accounting_invoices' && ++reads === 2) h.tables.users[0].role = 'staff'; };
  const out = await h.post(body, 403); assert.equal(out.scope_invalidated, true); assert.equal(out.outcome_unknown, false); assert.equal(writes(h).length, 0);
});
test('permission loss after commit reports uncertain outcome without exposing saved costs', async () => {
  const h = harness(); seed(h); const body = await intent(h);
  h.state.rpc = p => { const out = h.commit(p); h.tables.users[0].role = 'staff'; return out; };
  const out = await h.post(body, 403); assert.equal(out.scope_invalidated, true); assert.equal(out.outcome_unknown, true); assert.equal(out.snapshot, undefined);
  assert.equal(h.tables[TABLE].length, 1); assert.equal(writes(h).length, 1);
});
test('old immutable detail remains unchanged after current source changes and is scope-bound', async () => {
  const h = harness(); seed(h); const saved = (await h.post(await intent(h))).snapshot; h.calls.length = 0;
  h.tables.pl_group_costs[0].cost_per_lb = 9; h.state.errors.accounting_invoices = { message: 'PRIVATE' };
  assert.deepEqual((await h.post({ action: 'detail', id: saved.id })).snapshot, saved);
  await h.post({ action: 'detail', id: saved.id, month: '2026-07' }, 404); assert.equal(financeReads(h).length, 0);
});
test('another profile cannot replay or inspect this request outcome', async () => {
  const h = harness(); seed(h); const body = await intent(h); await h.post(body);
  const other = uuid('other'); h.state.profiles = [{ profile_id: other }]; h.tables.users = [{ id: other, role: 'super_admin' }];
  const out = await h.post({ action: 'outcome', request_id: REQUEST }, 409); assert.equal(out.snapshot, undefined);
  await h.post(body, 409); assert.equal(writes(h).length, 1);
});
test('pre-June KTC month is not a blanket cutoff or tax-ready claim', async () => {
  const h = harness(); seed(h, '2026-05'); const out = await h.post({ action: 'preview', month: '2026-05' });
  assert.deepEqual(out.warnings, ['historic_cost_coverage_review']); assert.equal(out.document.coverage.tax_ready, false);
  assert.equal(out.document.coverage.month_close, false); assert.equal(out.document.period.from, '2026-05-01');
});
test('RPC rejects denied actor and missing schema without raw details or hidden snapshot', async () => {
  for (const [code, message, status] of [['PT403', 'PRIVATE forbidden', 403], ['PGRST202', 'PRIVATE missing RPC', 503], ['PT400', 'PRIVATE invalid', 400]]) {
    const h = harness(); seed(h); const body = await intent(h); h.state.rpc = () => ({ data: null, error: { code, message } });
    const out = await h.post(body, status); privateSafe(out); assert.equal(out.snapshot, undefined);
    if (code === 'PT403') assert.equal(out.scope_invalidated, true);
    if (code === 'PGRST202') assert.equal(out.setup_needed, true);
  }
});
test('failed outcome verification after a concurrent request conflict signals uncertainty', async () => {
  const h = harness(); seed(h); const body = await intent(h);
  h.state.rpc = p => { h.commit(p); h.state.errors[TABLE] = { code: '57014', message: 'PRIVATE' }; return { error: { code: 'PT409', message: 'ESTIMATE_CONFLICT: REQUEST_ID' } }; };
  const out = await h.post(body, 503); assert.equal(out.outcome_unknown, true); assert.equal(out.snapshot, undefined); privateSafe(out); assert.equal(writes(h).length, 1);
});

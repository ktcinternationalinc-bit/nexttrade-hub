// Actual POST + auth, permission, payroll, history, parser and server helpers.
// Run: D:/NODE.JS/node.exe scripts/test-inbound-bill-work-feed-route.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, seedReceipt, seedBill, seedMapping, rehash, noResolution, ACTOR, AUTH, BILL, SOURCE, REQUIRED, INTAKE, MONEY, EVIDENCE, ORIGIN } = require('./test-inbound-bill-work-feed-server.cjs');
const SUBJECT = '55555555-5555-4555-8555-555555555555';
const money = out => MONEY.test(JSON.stringify(out).replaceAll('remaining_estimate_weight_lb', 'uncovered_lb'));
const only = (h, permissions, user = ACTOR) => { h.tables.module_permissions = h.tables.module_permissions.filter(row => row.user_id !== user)
  .concat(permissions.map(module_name => ({ user_id: user, module_name, has_access: true }))); };
const report = (h, permissions, extra = {}) => { h.tables.users.push({ id: SUBJECT, role: 'staff', active: true, reports_to: ACTOR, ...extra }); only(h, permissions, SUBJECT); };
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
test('a malformed feed_for is refused before any read; self, a stranger and a non-person are unavailable without evidence', async () => {
  for (const feed_for of [null, '', false, 0, 'everyone', [SUBJECT], { id: SUBJECT }]) {
    const h = harness(); await h.post({ action: 'list', feed_for }, 400); assert.deepEqual(h.calls, []);
  }
  for (const feed_for of [ACTOR, BILL]) { const h = harness(); seedReceipt(h); invalidated(await h.post({ action: 'list', feed_for }, 404)); noEvidence(h); }
});
test('tier matrix: the eight switches give the mapping tier; Bills: Manage + Warehouse check: View give the redacted intake tier; less gives nothing', async () => {
  // "See sales & revenue" switched OFF makes a researcher: the existing rule refuses Bills for them, so they get no tier at all.
  const mappingOnly = REQUIRED.filter(permission => !INTAKE.includes(permission) && permission !== 'pnl.view_revenue');
  const researcher = harness(); seedReceipt(researcher); researcher.deny('pnl.view_revenue'); invalidated(await researcher.post({ action: 'list' }, 403)); noEvidence(researcher);
  const researcherIntake = harness(); seedReceipt(researcherIntake); only(researcherIntake, INTAKE); researcherIntake.deny('pnl.view_revenue');
  invalidated(await researcherIntake.post({ action: 'list' }, 403)); noEvidence(researcherIntake);
  // No row for it at all is the default (on with P&L: View): still the mapping tier.
  const unset = harness(); seedReceipt(unset); only(unset, REQUIRED.filter(permission => permission !== 'pnl.view_revenue')); assert.equal((await unset.post()).tier, 'mapping');
  for (const permission of mappingOnly) {
    const h = harness(); seedReceipt(h); seedBill(h); h.deny(permission); const out = await h.post();
    assert.equal(out.tier, 'intake', permission); assert.equal(out.scope.tier, 'intake'); assert.equal(out.tasks.length, 1);
    assert(!money(out), permission); assert.equal(out.tasks[0].target.kind, 'bill'); assert.equal(out.tasks[0].amount, null); noResolution(out);
  }
  for (const permission of INTAKE) {
    const h = harness(); seedReceipt(h); h.deny(permission); invalidated(await h.post({ action: 'list' }, 403)); noEvidence(h);
    const bare = harness(); seedReceipt(bare); only(bare, INTAKE.filter(key => key !== permission)); invalidated(await bare.post({ action: 'list' }, 403)); noEvidence(bare);
  }
  const h = harness(); seedReceipt(h); only(h, INTAKE); const out = await h.post();
  assert.equal(out.tier, 'intake'); assert.equal(out.tasks.length, 1); assert.equal(out.tasks[0].state, 'bill_review'); assert(!money(out));
  assert.deepEqual(out.tasks[0].target, { kind: 'acct', sub: 'bills', source: SOURCE, receipt_id: '11' });
  const full = harness(); seedReceipt(full); const all = await full.post();
  assert.equal(all.tier, 'mapping'); assert(money(all)); assert.equal(all.tasks[0].state, 'bill_review'); assert.equal(all.tasks[0].amount, '$20.00 estimate');
  assert.notEqual(all.scope.key, out.scope.key);
});
test('a cost switch removed or added while the feed is read invalidates it instead of mixing tiers', async () => {
  for (const change of [h => h.deny('pnl.view_margin'), h => only(h, REQUIRED)]) {
    const h = harness(); seedReceipt(h); seedBill(h); if (change.length && change.toString().includes('REQUIRED')) only(h, INTAKE);
    let reads = 0; h.state.hook = call => { if (call.table === 'wc_receipt_versions' && ++reads === 2) change(h); };
    const out = await h.post({ action: 'list' }, 503); invalidated(out); assert(!money(out));
  }
});
test('team view: a manager sees a report\'s loads read only at the lower tier, with the report\'s history floor', async () => {
  for (const [viewer, subject, tier] of [[REQUIRED, INTAKE, 'intake'], [INTAKE, REQUIRED, 'intake'], [REQUIRED, REQUIRED, 'mapping'], [INTAKE, INTAKE, 'intake']]) {
    const h = harness(); seedReceipt(h); seedBill(h); only(h, viewer); report(h, subject); const before = structuredClone(h.tables);
    const out = await h.post({ action: 'list', feed_for: SUBJECT });
    assert.equal(out.ok, true); assert.equal(out.tier, tier); assert.equal(out.read_only, true); assert.equal(out.scope.user_id, ACTOR); assert.equal(out.scope.subject_id, SUBJECT);
    assert.equal(out.scope.history_floor, '2026-06-01'); assert.equal(out.scope.payroll_excluded, true);
    assert.equal(out.tasks.length, 1); assert(out.tasks.every(item => item.read_only === true && item.tier === tier));
    assert.equal(money(out), tier === 'mapping'); assert.deepEqual(h.tables, before); assert.deepEqual(h.violations, []);
    assert.notEqual(out.scope.key, (await h.post()).scope.key);
  }
});
test('team view: a super admin looking at staff keeps the staff floor and payroll scope; old loads stay hidden', async () => {
  const h = harness(); seedReceipt(h); seedReceipt(h, { id: '12', date: '2026-05-01' }); h.tables.users[0].role = 'super_admin'; h.tables.module_permissions = []; report(h, INTAKE);
  const own = await h.post(); assert.equal(own.scope.history_floor, null); assert.equal(own.backfill.length, 1); assert.equal(own.tier, 'mapping');
  const out = await h.post({ action: 'list', feed_for: SUBJECT });
  assert.equal(out.tier, 'intake'); assert.equal(out.scope.history_floor, '2026-06-01'); assert.equal(out.scope.payroll_excluded, true);
  assert.equal(out.backfill.length, 0); assert.equal(out.tasks.length, 1); assert.equal(out.receipt_coverage.count, 1); assert(!money(out));
  assert(!JSON.stringify(out).includes('LOAD-12'));
});
// Codex 16:17 UTC: recursive redaction of the whole answer, reason strings and candidate details included, own feed and team view.
test('intake answers are redacted at every depth: no money key, no money number, no release, no bill amount, fixed reason codes', async () => {
  const REASONS = ['receipt_not_ready', 'receipt_hash_unverified', 'receipt_identity_unverified', 'receipt_date_unverified',
    'coverage_evidence_unavailable', 'coverage_evidence_unverified', 'incomplete_candidate_search'];
  const KEYS = /cent|dollar|usd|price|cost|margin|revenue|profit|sales|release|allocation|mapping|revision|bill_snapshot|source_total|sold_|estimate(?!_weight_lb)/i;
  function walk(value, path, seen) {
    if (Array.isArray(value)) return value.forEach((entry, i) => walk(entry, path + '[' + i + ']', seen));
    if (value && typeof value === 'object') {
      for (const [key, entry] of Object.entries(value)) {
        const here = path + '.' + key;
        if (key === 'amount') assert.equal(entry, null, here);
        else assert(!KEYS.test(key), 'money key ' + here);
        walk(entry, here, seen);
      }
      return;
    }
    if (typeof value === 'string') {
      assert(!/\$|estimate|profit|margin|revenue|1002-1159|391|211\.5|21150|39127|8\.74|874/i.test(value),'money text at ' + path + ': ' + value);
      if (/\.reason$/.test(path)) assert(REASONS.includes(value), 'free-text reason at ' + path + ': ' + value);
      seen.strings++;
    }
    // 391.27 / 211.50 are the bill amounts, 874 / 2000 the estimate cents of the 437 lb and 1,000 lb loads below
    if (typeof value === 'number') { assert(![391.27, 39127, 211.5, 21150, 874, 8.74, 2000, 20, 1126, 11.26, 12500].includes(value), 'money number at ' + path + ': ' + value); seen.numbers++; }
  }
  for (const team of [false, true]) {
    const h = harness(); only(h, team ? REQUIRED : INTAKE); if (team) report(h, INTAKE);
    seedReceipt(h);                                                                   // 11: no bill at all
    const b = seedReceipt(h, { id: '12' }); b.data.logs[0].weight = 437; rehash(h, b);  // 12: candidate bill entered, not linked
    seedBill(h, { id: 'bill-12', bill_number: 'TRK-77', other_reference: 'LOAD-12-ABC', validation_status: 'pending' }, { id: 'line-12', amount: 391.27, cost_amount: 391.27 });
    const c = seedReceipt(h, { id: '13' });                                           // 13: fully covered
    seedMapping(h, c, seedBill(h, { id: 'bill-13', other_reference: 'X13' }, { id: 'line-13', amount: 211.5, cost_amount: 211.5 }), { id: 'm13', cents: 21150 });
    const d = seedReceipt(h, { id: '14' });                                           // 14: bill covers only part
    seedMapping(h, d, seedBill(h, { id: 'bill-14', other_reference: 'X14' }, { id: 'line-14' }), { id: 'm14', weight: 437, cents: 12500 });
    const e = seedReceipt(h, { id: '15' }); e.data.is_draf = 1; rehash(h, e);           // 15: draft, cannot be checked
    seedReceipt(h, { id: '16', sold: false });                                        // 16: not shipped yet
    const out = await h.post(team ? { action: 'list', feed_for: SUBJECT } : { action: 'list' });
    assert.equal(out.tier, 'intake'); assert.equal(out.read_only, team);
    assert.deepEqual(out.tasks.map(item => [item.receipt.id, item.state, item.priority]).sort(),
      [['11', 'bill_review', 'high'], ['12', 'bill_not_linked', 'high'], ['14', 'bill_review', 'high'], ['16', 'bill_review', 'normal']]);
    assert.deepEqual(out.resolvable_receipt_keys, [SOURCE + '|13']); assert.deepEqual(out.skipped.map(row => [row.receipt_id, row.reason]), [['15', 'receipt_not_ready']]);
    assert.deepEqual(out.tasks.find(item => item.receipt.id === '12').candidate_bills, [{ bill_id: 'bill-12', bill_number: 'TRK-77', vendor: 'Synthetic carrier' }]);
    assert.deepEqual(out.totals, { loads: 4, weight_lb: 3000, missing: 0, not_linked: 1, review: 3 });
    const seen = { strings: 0, numbers: 0 }; walk(out, 'answer', seen); assert(seen.strings > 40 && seen.numbers > 10);
    assert.deepEqual(h.violations, []);
    // the same loads at the mapping tier do carry the money, so the walk above is not passing on an empty answer
    const full = harness(); for (const table of Object.keys(h.tables)) full.tables[table] = structuredClone(h.tables[table]); only(full, REQUIRED);
    const all = await full.post(team ? { action: 'list', feed_for: SUBJECT } : { action: 'list' });
    if (team) { assert.equal(all.tier, 'intake'); continue; }
    assert.equal(all.tier, 'mapping'); assert.throws(() => walk(all, 'answer', { strings: 0, numbers: 0 }), /money/);
    assert.equal(all.totals.estimate_cents, 6000);
  }
});
test('team view is unavailable, with no evidence read, for a non-report, an inactive person, or a person without the feed', async () => {
  for (const [permissions, extra, status] of [[INTAKE, { reports_to: BILL }, 404], [INTAKE, { reports_to: null }, 404], [INTAKE, { active: false }, 404],
    [['accounting.clickbooks.access', 'bills.view'], {}, 403], [['accounting.clickbooks.access', 'bills.manage'], {}, 403], [[], {}, 403]]) {
    const h = harness(); seedReceipt(h); seedBill(h); report(h, permissions, extra);
    const out = await h.post({ action: 'list', feed_for: SUBJECT }, status); invalidated(out); noEvidence(h); assert(!money(out));
  }
  const h = harness(); seedReceipt(h); only(h, ['accounting.clickbooks.access', 'bills.view']); report(h, INTAKE);
  invalidated(await h.post({ action: 'list', feed_for: SUBJECT }, 403)); noEvidence(h);
});
test('team view: a report losing the feed, or leaving the manager, while it is read invalidates the answer', async () => {
  for (const change of [h => only(h, ['bills.view'], SUBJECT), h => { h.tables.users[1].reports_to = BILL; }, h => only(h, REQUIRED, SUBJECT)]) {
    const h = harness(); seedReceipt(h); seedBill(h); report(h, INTAKE); let reads = 0;
    h.state.hook = call => { if (call.table === 'wc_receipt_versions' && ++reads === 2) change(h); };
    const response = await h.load('src/app/api/work-feed/inbound-bills/route.js').POST(h.request({ action: 'list', feed_for: SUBJECT }));
    assert([403, 404, 503].includes(response.status)); invalidated(await response.json());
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
  const out = await h.post(); assert.equal(out.tasks.length, 1); assert.equal(out.tasks[0].state, 'bill_review'); assert.deepEqual(out.tasks[0].candidate_bills, []); noResolution(out);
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
    const out = await h.post(); assert.equal(out.tasks.length, 1); assert.equal(out.tasks[0].state, 'bill_review'); assert.deepEqual(out.tasks[0].candidate_bills, []); noResolution(out);
    assert.match(out.tasks[0].issue, /That is not proof that none exists/);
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
test('a failed read names the verified current scope, so a list read under wider switches cannot be kept', async () => {
  const h = harness(); seedReceipt(h); seedBill(h);
  const before = await h.post(); assert.equal(before.tier, 'mapping'); assert.equal(before.tasks.length, 1); assert(money(before));
  // Same switches, the read fails: the same scope and key come back, with no evidence.
  h.state.errors.wc_receipt_versions = { code: '57014', message: 'PRIVATE' };
  const same = await h.post({ action: 'list' }, 503);
  assert.equal(same.scope_invalidated, false); assert.equal(same.unavailable, true); assert.equal(same.source, before.source);
  assert.deepEqual(same.scope, before.scope); assert.equal(same.read_only, false); assert.equal(same.snapshot, null); assert.equal(same.totals, null);
  for (const field of ['tasks', 'backfill', 'skipped', 'coverage', 'verified_receipt_keys', 'resolvable_receipt_keys']) assert.deepEqual(same[field], []);
  assert(!money(same)); assert(!JSON.stringify(same).includes('PRIVATE')); noResolution(same);
  // The margin switch is taken away and the read still fails: the answer names the narrower scope.
  h.deny('pnl.view_margin');
  const narrowed = await h.post({ action: 'list' }, 503);
  assert.equal(narrowed.scope_invalidated, false); assert.equal(narrowed.scope.user_id, ACTOR); assert.equal(narrowed.scope.tier, 'intake');
  assert.notEqual(narrowed.scope.key, before.scope.key); assert.deepEqual(narrowed.tasks, []); assert(!money(narrowed)); noResolution(narrowed);
  // A later history window is a different scope as well.
  const moved = harness(); seedReceipt(moved); seedBill(moved); const first = await moved.post();
  moved.state.errors.wc_receipt_versions = { code: '57014', message: 'PRIVATE' }; moved.tables.app_settings[0].value.customFrom = '2026-07-01';
  const later = await moved.post({ action: 'list' }, 503);
  assert.equal(later.scope_invalidated, false); assert.equal(later.scope.history_floor, '2026-07-01'); assert.notEqual(later.scope.key, first.scope.key);
  // A manager's failed look at a report names the team scope: read only, never the manager's own scope.
  const team = harness(); seedReceipt(team); seedBill(team); report(team, REQUIRED); const own = await team.post();
  team.state.errors.wc_receipt_versions = { code: '57014', message: 'PRIVATE' };
  const look = await team.post({ action: 'list', feed_for: SUBJECT }, 503);
  assert.equal(look.scope_invalidated, false); assert.equal(look.read_only, true); assert.equal(look.scope.subject_id, SUBJECT);
  assert.notEqual(look.scope.key, own.scope.key); assert.deepEqual(look.tasks, []); assert(!money(look));
});
test('a bill that becomes payroll changes the scope key, so a failed read cannot keep it on screen', async () => {
  const h = harness(); seedReceipt(h); seedBill(h);
  const before = await h.post(); assert.equal(before.tasks.length, 1); assert.equal(before.scope.payroll_excluded, true); assert(JSON.stringify(before).includes(BILL));
  const steady = await h.post(); assert.equal(steady.scope.key, before.scope.key); // nothing changed: the same key on every read
  // the candidate bill is reclassified as payroll, and the next read fails on the receipt read
  h.tables.vendor_bills[0].vendor_name = 'PRIVATE payroll carrier';
  h.state.errors.wc_receipt_versions = { code: '57014', message: 'PRIVATE' };
  const failed = await h.post({ action: 'list' }, 503);
  assert.equal(failed.scope_invalidated, false); assert.equal(failed.scope.payroll_excluded, true); assert.equal(failed.scope.tier, before.scope.tier);
  assert.equal(failed.scope.history_floor, before.scope.history_floor); assert.notEqual(failed.scope.key, before.scope.key);
  assert.deepEqual(Object.keys(failed.scope).sort(), Object.keys(before.scope).sort()); // no new field carries the excluded rows
  assert(!JSON.stringify(failed).includes(BILL)); assert(!JSON.stringify(failed).includes('PRIVATE')); assert.deepEqual(failed.tasks, []); noResolution(failed);
  // a second failed read under the new payroll scope is steady again: an ordinary outage, same key
  assert.equal((await h.post({ action: 'list' }, 503)).scope.key, failed.scope.key);
  // the read works again: the bill is gone and the key is the one the failure named
  delete h.state.errors.wc_receipt_versions;
  const after = await h.post(); assert.equal(after.scope.key, failed.scope.key); assert(!JSON.stringify(after).includes(BILL)); assert(!JSON.stringify(after).includes('PRIVATE'));
  // it stops being payroll: the first key comes back
  h.tables.vendor_bills[0].vendor_name = 'Fixture Carrier';
  assert.equal((await h.post()).scope.key, before.scope.key);
  // the super admin has nothing excluded: reclassifying does not change the key
  const boss = harness(); seedReceipt(boss); seedBill(boss); boss.tables.users.find(row => row.id === ACTOR).role = 'super_admin';
  const all = await boss.post(); assert.equal(all.scope.payroll_excluded, false);
  boss.tables.vendor_bills[0].vendor_name = 'PRIVATE payroll carrier'; assert.equal((await boss.post()).scope.key, all.scope.key);
});
test('a failure that names no scope is always scope-invalidated', async () => {
  // refused before the scope could be verified: nothing to keep under
  const h = harness(); seedReceipt(h); h.deny('bills.manage'); invalidated(await h.post({ action: 'list' }, 403));
});
test('unverifiable re-authentication and malformed history invalidate cached feed state', async () => {
  for (const options of [{ authError: { message: 'PRIVATE' } }, { profileError: { message: 'PRIVATE' } }]) {
    const h = harness(options); invalidated(await h.post({ action: 'list' }, options.authError ? 401 : 503)); noEvidence(h);
  }
  const h = harness(); h.tables.app_settings[0].value.customFrom = '2026-02-30';
  invalidated(await h.post({ action: 'list' }, 503)); noEvidence(h);
});

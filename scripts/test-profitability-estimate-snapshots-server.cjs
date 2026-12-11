// Actual server, pure projection and strict report loaders; synthetic database only.
// Run: D:/NODE.JS/node.exe scripts/test-profitability-estimate-snapshots-server.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { transform } = require('sucrase');
const ROOT = path.resolve(__dirname, '..');
const SERVER = 'src/lib/profitability-estimate-snapshots-server.js';
const ROUTE = 'src/app/api/accounting/profitability-estimate-snapshots/route.js';
const TABLE = 'pnl_estimate_snapshots', RPC = 'hub_capture_pnl_estimate_snapshot';
const ORIGIN = 'https://synthetic.invalid', NOW = Date.parse('2026-12-03T15:00:00Z');
const uuid = value => { const h = crypto.createHash('sha256').update(value).digest('hex'); return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-8' + h.slice(17, 20) + '-' + h.slice(20, 32); };
const ACTOR = uuid('actor'), AUTH = uuid('auth'), REQUEST = uuid('request'), INVOICE = uuid('invoice'), LINE = uuid('line');
const BASE = { company_id: 'KTC', month: '2026-06', currency: 'USD' };
const clone = value => structuredClone(value), compiled = new Map();

function harness(extra = {}) {
  const calls = [], violations = [], modules = new Map();
  const tables = Object.fromEntries(['pl_product_groups', 'pl_group_names', 'pl_name_units', 'pl_line_units', 'pl_unit_factors',
    'pl_invoice_terms', 'pl_line_release_pounds', 'pl_release_estimates', 'pl_name_kinds', 'pl_customer_terms', 'pl_line_costs', 'pl_line_cost_corrections',
    'pl_group_costs', 'pl_release_part_estimates', 'pl_free_bill_names', 'pl_warehouse_shipping', 'accounting_invoices',
    'accounting_customers', 'accounting_invoice_items', 'vendor_bills', 'vendor_bill_lines', 'profitability_report_selections',
    'expense_categories', 'company_categories', 'recurring_bills', 'company_bill_links', 'wire_package_lines', TABLE].map(t => [t, []]));
  Object.assign(tables, { users: [{ id: ACTOR, role: 'super_admin' }], module_permissions: [],
    app_settings: [{ key: 'accounting_visibility_window', value: { window: 'custom', customFrom: '2026-06-01' } }],
    pl_warehouse_settings: [{ key: 'active_source', value: 'nextrade-staging' }] });
  const state = { now: NOW, errors: {}, authUser: { id: AUTH }, profiles: [{ profile_id: ACTOR }],
    env: { NEXT_PUBLIC_SUPABASE_URL: ORIGIN, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-anon', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service',
      VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40) }, ...extra };
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [state.now])); } static now() { return state.now; } }
  function forbidden(value) { violations.push(value); throw new Error('Forbidden ' + value); }
  function query(table) {
    if (!Object.hasOwn(tables, table)) return forbidden('table ' + table);
    const call = { kind: 'query', table, filters: [], sorts: [] }; let execution;
    function match(row, op, field, value) {
      if (op === 'eq') return row[field] === value;
      if (op === 'gte') return row[field] != null && row[field] >= value;
      if (op === 'lte') return row[field] != null && row[field] <= value;
      if (op === 'in') return value.includes(row[field]);
      if (op === 'ilike') return String(row[field] || '').toLowerCase().includes(value.replaceAll('%', '').toLowerCase());
      if (op === 'or') return value.split(',').some(part => {
        const [key, mode, ...rest] = part.split('.'), raw = rest.join('.');
        if (mode === 'is' && raw === 'null') return row[key] == null;
        if (mode === 'eq') return row[key] === (raw === 'false' ? false : raw === 'true' ? true : raw);
        if (mode === 'ilike') return match(row, 'ilike', key, raw);
        return forbidden('or ' + mode);
      });
      return forbidden('filter ' + op);
    }
    async function execute() {
      calls.push(call);
      if (state.hook) { const out = await state.hook(call, h); if (out !== undefined) return clone(out); }
      if (state.errors[table]) return { data: null, error: clone(state.errors[table]) };
      let rows = clone(tables[table].filter(row => call.filters.every(([op, field, value]) => match(row, op, field, value))));
      const count = rows.length;
      rows.sort((a, b) => { for (const [field, options] of call.sorts) { const v = a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0; if (v) return options?.ascending === false ? -v : v; } return 0; });
      if (call.range) rows = rows.slice(call.range[0], call.range[1] + 1);
      if (call.limit !== undefined) rows = rows.slice(0, call.limit);
      if (call.columns !== '*') rows = rows.map(row => Object.fromEntries(call.columns.split(',').map(f => f.trim().split(':')[0]).map(f => [f, row[f] ?? null])));
      return { data: call.single ? rows[0] || null : rows, error: null, ...(call.count ? { count } : {}) };
    }
    const q = { select(columns = '*', options = {}) { call.columns = columns; call.count = options.count; return q; }, order(field, opts) { call.sorts.push([field, opts]); return q; },
      range(start, end) { call.range = [start, end]; return q; }, limit(n) { call.limit = n; return q; }, maybeSingle() { call.single = true; return q; },
      then(resolve, reject) { execution ||= execute(); return execution.then(resolve, reject); } };
    for (const op of ['eq', 'gte', 'lte', 'in', 'ilike']) q[op] = (field, value) => { call.filters.push([op, field, clone(value)]); return q; };
    q.or = value => { call.filters.push(['or', null, value]); return q; };
    for (const op of ['insert', 'update', 'delete', 'upsert']) q[op] = () => forbidden(table + '.' + op);
    return q;
  }
  function commit(p) {
    const prior = tables[TABLE].find(row => row.request_id === p.request_id);
    if (prior) {
      if (prior.actor === p.actor && prior.content_hash === p.content_hash && prior.revision === p.expected_revision + 1
        && prior.month === p.month && prior.reason === p.reason && JSON.stringify(prior.document) === JSON.stringify(p.document)) return { data: { ok: true, replayed: true, snapshot: clone(prior) }, error: null };
      return { data: null, error: { code: 'PT409', message: 'ESTIMATE_CONFLICT: REQUEST_ID' } };
    }
    const revision = Math.max(0, ...tables[TABLE].filter(row => row.month === p.month).map(row => row.revision));
    if (p.expected_revision !== revision) return { data: null, error: { code: 'PT409', message: 'ESTIMATE_CONFLICT: REVISION' } };
    const row = { id: uuid('snapshot-' + tables[TABLE].length), company_id: p.company_id, month: p.month, currency: p.currency,
      revision: revision + 1, request_id: p.request_id, actor: p.actor, captured_at: new Date(state.now).toISOString(),
      content_hash: p.content_hash, document: clone(p.document), reason: p.reason };
    tables[TABLE].push(row); return { data: { ok: true, replayed: false, snapshot: clone(row) }, error: null };
  }
  const db = { from: query, async rpc(name, args) {
    calls.push({ kind: 'rpc', name, args: clone(args) });
    if (name === 'bank_visibility_profile_for_identity') { assert.equal(args.p_auth_user_id, AUTH); return { data: clone(state.profiles), error: state.profileError || null }; }
    if (name !== RPC) return forbidden('rpc ' + name);
    if (state.rpc) return state.rpc(args.p, h);
    return commit(args.p);
  } };
  function createClient(url, key) {
    calls.push({ kind: 'client', key }); assert.equal(url, ORIGIN);
    if (key === 'synthetic-anon') return { auth: { async getUser(token) {
      calls.push({ kind: 'auth' }); return { data: { user: token === 'synthetic-bearer' ? clone(state.authUser) : null }, error: state.authError || null };
    } } };
    assert.equal(key, 'synthetic-service'); return db;
  }
  function load(relative) {
    const file = path.resolve(ROOT, relative);
    assert(file.startsWith(path.join(ROOT, 'src') + path.sep));
    if (modules.has(file)) return modules.get(file).exports;
    if (!compiled.has(file)) compiled.set(file, transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'] }).code);
    const mod = { exports: {} }; modules.set(file, mod);
    function req(name) {
      if (name === 'crypto' || name === 'node:crypto') return crypto;
      if (name === '@supabase/supabase-js') return { createClient };
      if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name.endsWith('.js') ? name : name + '.js'));
      return forbidden('import ' + name);
    }
    new Function('require', 'module', 'exports', 'process', 'fetch', 'Date', compiled.get(file))(
      req, mod, mod.exports, { env: state.env }, () => forbidden('network'), Clock);
    return mod.exports;
  }
  const h = { tables, state, calls, violations, db, load, commit,
    run(body = {}, options = {}) { return load(SERVER).runEstimateSnapshotAction(db, { ...BASE, action: 'list', ...body }, {
      actor: ACTOR, today: '2026-12-03', floor: null, buildCommit: state.env.VERCEL_GIT_COMMIT_SHA, beforeWrite: async () => {}, ...options }); },
    request(body = {}, headers = {}) { return new Request(ORIGIN + '/api/accounting/profitability-estimate-snapshots', {
      method: 'POST', headers: { authorization: 'Bearer synthetic-bearer', origin: ORIGIN, 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ ...BASE, action: 'list', ...body }) }); },
    async post(body = {}, status = 200, headers = {}) {
      const response = await load(ROUTE).POST(body instanceof Request ? body : h.request(body, headers));
      const out = await response.json(); assert.equal(response.status, status, JSON.stringify(out));
      assert.equal(response.headers.get('cache-control'), 'private, no-store'); assert.deepEqual(violations, []); return out;
    },
  };
  return h;
}
function seed(h, month = '2026-06') {
  const business = h.load('src/lib/business-of.js').US_WAVE_BUSINESS_ID;
  const name = h.load('src/lib/profitability.js').nameKey('Plastic film');
  Object.assign(h.tables, {
    accounting_invoices: [{ id: INVOICE, invoice_number: 'SYNTHETIC-1', invoice_date: month + '-03', release_number: '1002-101',
      record_status: 'active', currency: 'USD', wave_business_id: business, accounting_customer_id: uuid('customer'), total_amount: 1000 }],
    accounting_invoice_items: [{ id: LINE, invoice_id: INVOICE, description: 'Plastic film', quantity: 1000, unit_price: 1 }],
    accounting_customers: [{ id: uuid('customer'), company_name: 'Synthetic customer' }],
    pl_product_groups: [{ id: uuid('group'), display_name: 'Plastic film', active: true }],
    pl_group_names: ['invoice', 'bill'].map(source => ({ id: uuid(source), group_id: uuid('group'), source, name_key: name, raw_name: 'Plastic film', active: true })),
    pl_line_units: [{ invoice_item_id: LINE, unit: 'lb' }],
    pl_group_costs: [{ group_id: uuid('group'), cost_per_lb: 0.25, commission_per_lb: 0.01, cost_unit: 'lb' }],
    pl_invoice_terms: [{ invoice_id: INVOICE, basis: 'EXW', shipping_terms: 'EXW' }],
  });
}
async function intent(h, overrides = {}) {
  const scope = Object.fromEntries(['company_id', 'month', 'currency'].filter(key => Object.hasOwn(overrides, key)).map(key => [key, overrides[key]]));
  const preview = await h.run({ action: 'preview', ...scope });
  return { ...BASE, action: 'capture', request_id: REQUEST, reason: 'Synthetic reviewed current evidence',
    expected_revision: preview.expected_revision, preview_hash: preview.preview_hash, ...overrides };
}
const writes = h => h.calls.filter(call => call.name === RPC);
const financeReads = h => h.calls.filter(call => call.kind === 'query' && call.table.startsWith('pl_'));
module.exports = { harness, seed, intent, writes, financeReads, uuid, ACTOR, AUTH, REQUEST, INVOICE, LINE, BASE, TABLE, RPC, ORIGIN, SERVER };

if (require.main === module) {
  test('empty immutable history performs no finance reads or writes', async () => {
    const h = harness(), out = await h.run(); assert.deepEqual(out.snapshots, []); assert.equal(out.latest_revision, 0);
    assert.equal(financeReads(h).length, 0); assert.equal(writes(h).length, 0);
  });
  test('preview executes real strict loaders twice and produces clock-free hash without writes', async () => {
    const h = harness(); seed(h); const before = clone(h.tables), out = await h.run({ action: 'preview' });
    assert.equal(out.document.current.rows.length > 0, true); assert.equal(out.document.original_estimate.available, false);
    assert.equal(out.preview_hash, h.load(SERVER).estimateSnapshotHash(out.document)); assert.equal(out.document.capture_context, undefined);
    assert.equal(out.read_interval.atomic, false); assert.equal(out.expected_revision, 0);
    assert.equal(h.calls.filter(call => call.table === 'accounting_invoices').length, 2); assert.deepEqual(h.tables, before); assert.equal(writes(h).length, 0);
  });
  test('capture appends only through service RPC with verified profile, build and read interval', async () => {
    const h = harness(); seed(h); const body = await intent(h), before = clone(h.tables); const out = await h.run(body);
    assert.equal(writes(h).length, 1); assert.equal(out.snapshot.actor, ACTOR); assert.notEqual(ACTOR, AUTH);
    assert.equal(out.snapshot.revision, 1); assert.equal(out.snapshot.document.capture_context.build.commit_sha, 'a'.repeat(40));
    assert.equal(out.snapshot.content_hash, h.load(SERVER).estimateSnapshotHash(out.snapshot.document));
    for (const [table, rows] of Object.entries(before)) if (table !== TABLE) assert.deepEqual(h.tables[table], rows);
    assert.deepEqual(h.violations, []);
  });
  test('committed request is replayed before changed or unavailable current source recalculation', async () => {
    const h = harness(); seed(h); const body = await intent(h), first = await h.run(body); h.calls.length = 0;
    h.state.now += 60000; h.state.errors.accounting_invoices = { message: 'PRIVATE source outage' };
    const out = await h.run(body); assert.equal(out.replayed, true); assert.deepEqual(out.snapshot, first.snapshot);
    assert.equal(financeReads(h).length, 0); assert.equal(writes(h).length, 0);
  });
  test('replay rejects different actor, month, revision, hash or reason without writes', async () => {
    const h = harness(); seed(h); const body = await intent(h); await h.run(body); h.calls.length = 0;
    for (const patch of [{ reason: 'Different intent' }, { preview_hash: 'f'.repeat(64) }, { expected_revision: 1 }, { month: '2026-07' }]) {
      await assert.rejects(h.run({ ...body, ...patch }), error => error.code === 'request_conflict');
    }
    await assert.rejects(h.run(body, { actor: uuid('other') }), error => error.code === 'request_conflict');
    assert.equal(writes(h).length, 0); assert.equal(financeReads(h).length, 0);
  });
  test('outcome not_found does not prove absence; manual same intent can recover a request never delivered', async () => {
    const h = harness(); seed(h); const body = await intent(h);
    const missing = await h.run({ action: 'outcome', request_id: REQUEST }); assert.equal(missing.status, 'not_found'); assert.equal(missing.absence_confirmed, false);
    const saved = await h.run(body), found = await h.run({ action: 'outcome', request_id: REQUEST });
    assert.equal(found.status, 'committed'); assert.deepEqual(found.snapshot, saved.snapshot); assert.equal(writes(h).length, 1);
  });
  test('response lost after commit is uncertain and retry returns original immutable record', async () => {
    const h = harness(); seed(h); const body = await intent(h);
    h.state.rpc = p => { h.commit(p); throw new Error('PRIVATE timeout'); };
    await assert.rejects(h.run(body), error => error.outcomeUnknown === true);
    h.state.rpc = null; h.tables.pl_group_costs[0].cost_per_lb = 9;
    const out = await h.run(body); assert.equal(out.replayed, true); assert.equal(h.tables[TABLE].length, 1); assert.equal(writes(h).length, 1);
  });
  test('source change after preview cannot capture old intent', async () => {
    const h = harness(); seed(h); const body = await intent(h); h.tables.pl_group_costs[0].cost_per_lb = 0.75;
    await assert.rejects(h.run(body), error => error.code === 'preview_changed'); assert.equal(writes(h).length, 0);
  });
  test('source mutation between canonical reads rejects a mixed snapshot', async () => {
    const h = harness(); seed(h); let reads = 0;
    h.state.hook = call => { if (call.table === 'pl_product_groups' && ++reads === 2) h.tables.pl_group_costs[0].cost_per_lb = 0.75; };
    await assert.rejects(h.run({ action: 'preview' }), error => error.code === 'source_changed'); assert.equal(writes(h).length, 0);
  });
  test('saved selection revisions and decisions participate in the preview hash', async () => {
    const h = harness(); seed(h); const body = await intent(h);
    h.tables.profitability_report_selections = [{ ...BASE, basis: 'profitability', revision: 1, decisions: { categories: {}, items: {} } }];
    await assert.rejects(h.run(body), error => error.code === 'preview_changed'); assert.equal(writes(h).length, 0);
  });
  test('latest revision conflict prevents appending and existing replay still works after newer version', async () => {
    const h = harness(); seed(h); const body = await intent(h); const first = await h.run(body);
    await assert.rejects(h.run({ ...body, request_id: uuid('other-request') }), error => error.code === 'revision_conflict');
    const next = await intent(h, { request_id: uuid('next-request'), reason: 'Reviewed correction' }); await h.run(next);
    assert.deepEqual((await h.run(body)).snapshot, first.snapshot); assert.equal(h.tables[TABLE].length, 2);
  });
  test('authorization callback immediately before RPC can stop capture without a write', async () => {
    const h = harness(); seed(h); const body = await intent(h);
    await assert.rejects(h.run(body, { beforeWrite: async () => { throw new Error('revoked'); } }), /revoked/); assert.equal(writes(h).length, 0);
  });
  test('missing snapshot storage is setup-needed rather than complete empty history or preview', async () => {
    for (const action of ['list', 'preview', 'detail', 'outcome']) {
      const h = harness(); h.state.errors[TABLE] = { code: '42P01', message: 'PRIVATE' };
      const body = { action, ...(action === 'detail' ? { id: uuid('row') } : action === 'outcome' ? { request_id: REQUEST } : {}) };
      await assert.rejects(h.run(body), error => error.setupNeeded === true); assert.equal(financeReads(h).length, 0);
    }
  });
  test('strict receipt reads find the live mapping beyond a capped page and reject incomplete counts', async () => {
    const h = harness();
    const { loadInboundMappingEvidence } = h.load('src/lib/profitability-inbound-mappings-server.js');
    const versions = [
      { id: 'first', bill_line_id: 'one', revision: 1, source: 'nextrade-staging' },
      { id: 'later', bill_line_id: 'two', bill_id: 'bill', revision: 1, source: 'nextrade-live' }
    ];
    h.tables.pnl_inbound_cost_versions = versions;
    h.tables.pnl_inbound_cost_parts = [];
    h.tables.wc_receipt_versions = [];
    h.tables.vendor_bills = [{ id: 'bill', bill_date: '2026-06-02', currency: 'USD' }];
    h.state.hook = call => {
      if (call.table !== 'pnl_inbound_cost_versions') return;
      assert.equal(call.count, 'exact');
      return { data: versions.slice(call.range[0], call.range[0] + 1), count: versions.length };
    };
    const scope = { source: 'nextrade-live', strict: true };
    const evidence = await loadInboundMappingEvidence(h.db, scope);
    assert.deepEqual(evidence.mappings.map(mapping => mapping.id), ['later']);
    h.state.hook = call => call.table === 'pnl_inbound_cost_versions' ? { data: [], count: versions.length } : undefined;
    await assert.rejects(loadInboundMappingEvidence(h.db, scope), /incomplete/);
    assert.equal(writes(h).length, 0);
  });

  test('strict source failure rejects optional schema fallbacks and null data', async () => {
    for (const table of ['pl_name_units', 'pl_invoice_terms', 'pl_line_costs', 'pl_line_cost_corrections', 'accounting_customers', 'pl_warehouse_settings', 'vendor_bill_lines']) {
      const h = harness(); seed(h); h.state.errors[table] = { code: '42703', message: 'PRIVATE missing source column' };
      await assert.rejects(h.run({ action: 'preview' })); assert.equal(writes(h).length, 0);
    }
    const h = harness(); h.state.hook = call => call.table === 'accounting_invoices' ? { data: null, error: null } : undefined;
    await assert.rejects(h.run({ action: 'preview' }));
  });
  test('live report can use its receipt fallback while a capture requires a verified receipt read', async () => {
    const h = harness(); seed(h); h.state.env.PNL_INBOUND_RECEIPT_COSTS = 'yes';
    const report = await h.load('src/lib/profitability-cash-source.js').loadCashProfitability(h.db, {
      from: '2026-06-01', to: '2026-06-30', floor: null, includeNexttradeSales: false, reportSelections: []
    });
    assert.match(report.inbound_note, /default/);
    await assert.rejects(h.run({ action: 'preview' }));
    assert.equal(writes(h).length, 0);
  });
  test('immutable detail and list never recalculate current source values', async () => {
    const h = harness(); seed(h); const saved = (await h.run(await intent(h))).snapshot; h.calls.length = 0;
    h.state.errors.accounting_invoices = { message: 'PRIVATE' }; h.tables.pl_group_costs[0].cost_per_lb = 9;
    assert.deepEqual((await h.run({ action: 'detail', id: saved.id })).snapshot, saved);
    assert.equal((await h.run()).snapshots[0].content_hash, saved.content_hash); assert.equal(financeReads(h).length, 0);
  });
  test('tampered saved document hash or schema is never returned as trusted evidence', async () => {
    for (const rehash of [false, true]) {
      const h = harness(); seed(h); const saved = (await h.run(await intent(h))).snapshot;
      h.tables[TABLE][0].document.company_id = 'OTHER';
      if (rehash) h.tables[TABLE][0].content_hash = h.load(SERVER).estimateSnapshotHash(h.tables[TABLE][0].document);
      await assert.rejects(h.run({ action: 'detail', id: saved.id }), error => error.code === 'invalid_stored_snapshot');
    }
  });
  test('history over the cap and failed later page never return partial results', async () => {
    const h = harness(); seed(h); const saved = (await h.run(await intent(h))).snapshot;
    h.tables[TABLE] = Array.from({ length: 1001 }, (_, i) => ({ ...saved, id: uuid('row-' + i), request_id: uuid('req-' + i), revision: i + 1 }));
    await assert.rejects(h.run(), error => error.code === 'history_limit');
    h.state.hook = call => call.table === TABLE && call.range?.[0] === 100 ? { data: null, error: { message: 'PRIVATE' } } : undefined;
    await assert.rejects(h.run(), error => error.code === 'read_unavailable');
  });
  test('whole month history gate rejects partial permitted months and accepts pre-June KTC with warning', async () => {
    const h = harness(); seed(h, '2026-05');
    await assert.rejects(h.run({ action: 'preview' }, { floor: '2026-06-15' }), error => error.status === 403); assert.equal(financeReads(h).length, 0);
    const out = await h.run({ action: 'preview', month: '2026-05' }); assert.deepEqual(out.warnings, ['historic_cost_coverage_review']);
    assert.equal(out.document.coverage.tax_ready, false); assert.equal(out.document.period.from, '2026-05-01');
  });
  test('current month stops today and future months do not read sources', async () => {
    const h = harness(); seed(h, '2026-12');
    const out = await h.run({ action: 'preview', month: '2026-12' }); assert.equal(out.document.period.to, '2026-12-03');
    h.calls.length = 0; await assert.rejects(h.run({ action: 'preview', month: '2027-01' }), error => error.status === 400); assert.equal(h.calls.length, 0);
  });
  test('unknown or malformed RPC response is never reported as confirmed capture', async () => {
    for (const mode of ['null', 'error', 'malformed']) {
      const h = harness(); seed(h); const body = await intent(h);
      h.state.rpc = () => mode === 'null' ? null : mode === 'error' ? { error: { message: 'PRIVATE' } } : { data: { ok: true, replayed: false, snapshot: {} } };
      await assert.rejects(h.run(body), error => error.outcomeUnknown === true); assert.equal(writes(h).length, 1);
    }
  });
  test('same-intent concurrent capture with a different read interval replays immutable winner', async () => {
    const h = harness(); seed(h); const body = await intent(h);
    h.state.rpc = p => {
      const winner = clone(p); winner.document.capture_context.read_started_at = new Date(NOW - 5000).toISOString();
      winner.content_hash = h.load(SERVER).estimateSnapshotHash(winner.document); h.commit(winner);
      return { error: { code: 'PT409', message: 'ESTIMATE_CONFLICT: REQUEST_ID' } };
    };
    const out = await h.run(body); assert.equal(out.replayed, true); assert.equal(h.tables[TABLE].length, 1);
    assert.equal(out.snapshot.document.capture_context.read_started_at, new Date(NOW - 5000).toISOString()); assert.equal(writes(h).length, 1);
  });
  test('different concurrent intent is rejected, never silently reused', async () => {
    const h = harness(); seed(h); const body = await intent(h);
    h.state.rpc = p => { h.commit({ ...p, reason: 'Different concurrent intent' }); return { error: { code: 'PT409', message: 'ESTIMATE_CONFLICT: REQUEST_ID' } }; };
    await assert.rejects(h.run(body), error => error.code === 'request_conflict'); assert.equal(writes(h).length, 1);
  });
  test('failed outcome read following request conflict stays uncertain without retry', async () => {
    const h = harness(); seed(h); const body = await intent(h);
    h.state.rpc = p => { h.commit(p); h.state.errors[TABLE] = { code: '57014', message: 'PRIVATE' }; return { error: { code: 'PT409', message: 'ESTIMATE_CONFLICT: REQUEST_ID' } }; };
    await assert.rejects(h.run(body), error => error.outcomeUnknown === true); assert.equal(writes(h).length, 1); assert.equal(h.tables[TABLE].length, 1);
  });
  test('preview timestamp changes do not alter hash while captures retain their own interval', async () => {
    const h = harness(); seed(h); const first = await h.run({ action: 'preview' }); h.state.now += 60000;
    const next = await h.run({ action: 'preview' }); assert.equal(first.preview_hash, next.preview_hash);
    assert.notEqual(first.read_interval.started_at, next.read_interval.started_at);
    const out = await h.run({ action: 'capture', request_id: REQUEST, reason: 'Reviewed', preview_hash: first.preview_hash, expected_revision: 0 });
    assert.equal(out.snapshot.document.capture_context.read_started_at, next.read_interval.started_at);
  });
  test('saved metadata and capture context do not forward unexpected properties', async () => {
    const h = harness(); seed(h); const saved = (await h.run(await intent(h))).snapshot;
    h.tables[TABLE][0].private_key = 'PRIVATE'; assert(!JSON.stringify(await h.run()).includes('PRIVATE'));
    h.tables[TABLE][0].document.capture_context.private_key = 'PRIVATE';
    h.tables[TABLE][0].content_hash = h.load(SERVER).estimateSnapshotHash(h.tables[TABLE][0].document);
    await assert.rejects(h.run({ action: 'detail', id: saved.id }), error => error.code === 'invalid_stored_snapshot');
  });
}

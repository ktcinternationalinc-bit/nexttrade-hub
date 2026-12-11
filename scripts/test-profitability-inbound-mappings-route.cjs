// Run: D:/NODE.JS/node.exe scripts/test-profitability-inbound-mappings-route.cjs
// Actual route/helpers, synthetic services only. No SDK, network, SQL or live env.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const babel = require('next/dist/compiled/babel/core');
const commonjs = require('next/dist/compiled/babel/plugin-transform-modules-commonjs');

const ROOT = path.resolve(__dirname, '..');
const ROUTE = 'src/app/api/accounting/inbound-cost-mappings/route.js';
const SERVER = 'src/lib/profitability-inbound-mappings-server.js';
const ORIGIN = 'https://synthetic.invalid';
const ACTOR = '11111111-1111-4111-8111-111111111111';
const SPOOF = '99999999-9999-4999-8999-999999999999';
const BILL = '22222222-2222-4222-8222-222222222222';
const LINE = '33333333-3333-4333-8333-333333333333';
const PAYROLL_BILL = '44444444-4444-4444-8444-444444444444';
const PAYROLL_LINE = '55555555-5555-4555-8555-555555555555';
const VERSION = '66666666-6666-4666-8666-666666666666';
const SOURCE = 'nextrade-live';
const FLOOR = '2026-06-01';
const RPC = 'hub_save_pnl_inbound_cost_mapping';
const LIST = { action: 'list', from: '2026-01-01', to: '2026-06-30' };
const VIEW = ['accounting.clickbooks.access', 'pnl.view', 'pnl.view_margin', 'pnl.view_revenue',
  'accounting.view_totals', 'bills.weight_check.view', 'bills.view'];
const MANAGE = ['pnl.edit_costs', 'bills.manage', 'bills.weight_check.validate'];
const TABLES = ['vendor_bills', 'vendor_bill_lines', 'pnl_inbound_cost_versions', 'pnl_inbound_cost_parts', 'wc_receipt_versions'];
const clone = value => structuredClone(value);
const compiled = new Map();

// Like the existing route harnesses, inject dependencies per evaluation instead
// of changing require.cache, Module._load, global.fetch or the real process.env.
function load(file, dependencies = {}, runtime = {}) {
  const forbidden = runtime.forbidden || (name => { throw new Error('Unexpected dependency: ' + name); });
  if (!compiled.has(file)) {
    compiled.set(file, babel.transformSync(fs.readFileSync(path.join(ROOT, file), 'utf8'), {
      filename: file, babelrc: false, configFile: false, plugins: [commonjs],
    }).code);
  }
  const module = { exports: {} };
  const localRequire = name => Object.hasOwn(dependencies, name) ? dependencies[name] : forbidden('import ' + name);
  new Function('require', 'module', 'exports', 'process', 'fetch', compiled.get(file))(
    localRequire, module, module.exports, { env: runtime.env || {} }, () => forbidden('network fetch'));
  return module.exports;
}

const business = load('src/lib/business-of.js').US_WAVE_BUSINESS_ID;
const server = load(SERVER, {
  './profitability-inbound-evidence': load('src/lib/profitability-inbound-evidence.js'),
  './weight-check': load('src/lib/weight-check.js'),
  './profitability-inbound-costs': load('src/lib/profitability-inbound-costs.js'),
  './business-of': { US_WAVE_BUSINESS_ID: business },
  './profitability-report-selections-server': load('src/lib/profitability-report-selections-server.js'),
});
const perms = load('src/lib/server-permissions.js', {
  './accountant-fence.js': load('src/lib/accountant-fence.js'),
  './accountant-access.js': load('src/lib/accountant-access.js'),
  './permission-aliases.js': load('src/lib/permission-aliases.js'),
  './bank-visibility.js': { BankVisibilityError: Error },
  './work-feed-tasks.js': { COST_ENTRY_PERMISSION: 'pnl.record_costs' },
});
const payroll = load('src/lib/payroll-bills.js', {
  './server-permissions': perms, './nextrade-bill-splits': { NEXTRADE_BILL_SPLITS: {} },
});
const accounting = load('src/lib/accounting-access.js');

function fixtureBill(extra = {}) {
  return { id: BILL, bill_number: 'SYNTHETIC-INBOUND', vendor_name: 'Synthetic carrier', bill_date: '2026-06-10',
    wave_business_id: business, bill_type: 'freight', shipment_direction: 'inbound', release_number: 'SYNTHETIC-RECEIPT',
    record_status: 'active', currency: 'USD', disputed: false, validation_status: 'validated', ...extra };
}
function fixtureLine(extra = {}) {
  return { id: LINE, bill_id: BILL, line_kind: 'charge', description: 'Synthetic inbound freight',
    qty: 1, unit: 'load', amount: 125, cost_amount: 125, ...extra };
}
function fixtureReceipt(source = SOURCE) {
  return { source, id: 'receipt-1', state: 'present', read_complete: true, is_draf: 0,
    warehouse: { id: 'warehouse-1', name: 'Synthetic US warehouse' }, log_count: 1,
    logs: [{ id: 'scan-1', weight: 1000, unit: 'W', is_scan_out: 0, out_count: 0,
      out_order_id: null, out_release_number: null, out_status: null, out_in_house: null, out_draft: null }] };
}
function fixtureSave(extra = {}, bill = fixtureBill(), line = fixtureLine()) {
  return { action: 'save', bill_line_id: line.id, revision: 0, source: SOURCE,
    bill_snapshot: server.inboundBillSnapshot(bill, line), reason: '  Reviewed inbound allocation  ',
    parts: [{ receipt_id: 'receipt-1', receipt_version: 1, receipt_hash: 'receipt-hash-1', amount_cents: 12500,
      covered_weight_lb: '1,000.000000', coverage_kind: 'full_receipt' }], ...extra };
}
function fixtureRpcData(p, billId = BILL) {
  return { version: { id: VERSION, bill_line_id: p.bill_line_id, bill_id: billId,
    revision: p.revision + 1, source: p.source, actor_id: p.actor },
  parts: p.parts.map((part, index) => ({ ...clone(part), version_id: VERSION,
    id: '77777777-7777-4777-8777-' + String(index + 1).padStart(12, '0') })) };
}
function fixtureTables() {
  const data = fixtureReceipt();
  return { vendor_bills: [fixtureBill()], vendor_bill_lines: [fixtureLine()],
    pnl_inbound_cost_versions: [], pnl_inbound_cost_parts: [],
    wc_receipt_versions: [{ id: 'receipt-version-1', source: SOURCE, receipt_id: data.id, version_no: 1,
      content_hash: 'receipt-hash-1', state: 'present', data, fetched_at: '2026-06-10T00:00:00Z' }] };
}
function paginatedTables(count = 251) {
  const tables = Object.fromEntries(TABLES.map(table => [table, []]));
  for (let i = 0; i < count; i++) {
    const suffix = String(i).padStart(4, '0');
    const bill = fixtureBill({ id: 'page-bill-' + suffix });
    const line = fixtureLine({ id: 'page-line-' + suffix, bill_id: bill.id });
    const receipt = { ...fixtureReceipt(), id: 'page-receipt-' + suffix };
    const version = { id: 'page-mapping-' + suffix, bill_id: bill.id, bill_line_id: line.id,
      revision: 1, source: SOURCE, actor_id: ACTOR, source_hash: 'page-hash-' + suffix,
      source_total_cents: 12500, bill_snapshot: server.inboundBillSnapshot(bill, line) };
    tables.vendor_bills.push(bill); tables.vendor_bill_lines.push(line);
    tables.pnl_inbound_cost_versions.push(version);
    tables.pnl_inbound_cost_parts.push({ id: 'page-part-' + suffix, version_id: version.id,
      receipt_id: receipt.id, receipt_basis: server.inboundReceiptBasis(receipt), receipt_hash: 'receipt-hash-' + suffix,
      amount_cents: 12500, covered_weight_lb: 1000, coverage_kind: 'full_receipt' });
    tables.wc_receipt_versions.push({ id: 'page-receipt-version-' + suffix, source: SOURCE, receipt_id: receipt.id,
      version_no: 1, content_hash: 'receipt-hash-' + suffix, state: 'present', data: receipt });
  }
  return tables;
}

function harness(options = {}) {
  const calls = [], violations = [];
  const state = { caller: { userId: ACTOR }, ctx: { isSuperAdmin: false, role: 'staff',
    mp: Object.fromEntries([...VIEW, ...MANAGE].map(key => [key, true])), deny: {} },
  window: { floor: FLOOR }, feed: { source: SOURCE }, payrollError: null,
  tables: fixtureTables(), hiddenPayroll: [PAYROLL_BILL], rpcResult: undefined, ...options };
  const env = { NEXT_PUBLIC_SUPABASE_URL: ORIGIN, SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-key' };
  function forbidden(name) {
    violations.push(name);
    throw new Error('Forbidden side effect/dependency: ' + name);
  }
  function query(table) {
    if (!TABLES.includes(table)) return forbidden('table ' + table);
    const call = { kind: 'query', table, ops: [] }; calls.push(call);
    const q = {
      select(columns) { call.columns = columns; return q; },
      in(field, values) { call.ops.push(['in', field, clone(values)]); return q; },
      eq(field, value) { call.ops.push(['eq', field, value]); return q; },
      not(field, op, value) {
        assert.equal(op, 'in');
        // Payroll's quoted UUID list is a JSON array inside SQL-style parentheses.
        call.ops.push(['notIn', field, JSON.parse('[' + value.slice(1, -1) + ']')]); return q;
      },
      order(field, opts) { call.ops.push(['order', field, opts]); return q; },
      async range(start, end) {
        call.range = [start, end];
        if (state.queryError?.table === table) return { data: null, error: clone(state.queryError.error) };
        if (state.queryResult?.table === table && (state.queryResult.start === undefined || state.queryResult.start === start)) {
          return clone(state.queryResult.result);
        }
        let rows = clone(state.tables[table]);
        for (const [op, field, value] of call.ops) {
          if (op === 'eq') rows = rows.filter(row => row[field] === value);
          if (op === 'in') rows = rows.filter(row => value.includes(row[field]));
          if (op === 'notIn') rows = rows.filter(row => row[field] != null && !value.includes(row[field]));
        }
        const orders = call.ops.filter(op => op[0] === 'order');
        rows.sort((a, b) => {
          for (const [, field, opts] of orders) {
            const n = a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0;
            if (n) return opts?.ascending === false ? -n : n;
          }
          return 0;
        });
        rows = rows.slice(start, end + 1);
        if (call.columns !== '*') rows = rows.map(row => Object.fromEntries(call.columns.split(',').map(key => [key, row[key]])));
        call.returnedIds = rows.map(row => row.id);
        return { data: rows, error: null };
      },
    };
    for (const method of ['insert', 'update', 'upsert', 'delete']) q[method] = () => forbidden(table + '.' + method);
    return q;
  }
  const db = { from: query, async rpc(name, args) {
    calls.push({ kind: 'rpc', name, args: clone(args) });
    if (name !== RPC) return forbidden('rpc ' + name);
    if (state.rpcResult !== undefined) return clone(typeof state.rpcResult === 'function' ? state.rpcResult(args.p) : state.rpcResult);
    const line = state.tables.vendor_bill_lines.find(row => row.id === args.p.bill_line_id);
    return { data: fixtureRpcData(args.p, line.bill_id), error: null };
  } };
  const scope = () => ({ isSuper: false, canSeeLines: true, pay: {
    ids: Object.fromEntries(state.hiddenPayroll.map(id => [id, ['synthetic payroll']])), packages: {}, recurring: {},
  } });
  const filteredDb = () => payroll.payrollFilteredDb(db, scope());
  const route = load(ROUTE, {
    'next/server': { NextResponse: { json: (data, opts) => Response.json(data, opts) } },
    '@supabase/supabase-js': { createClient(url, key, opts) {
      calls.push({ kind: 'client' }); assert.equal(url, ORIGIN); assert.equal(key, 'synthetic-service-key');
      assert.deepEqual(opts, { auth: { persistSession: false } }); return db;
    } },
    '../../../../lib/verified-caller': { async verifiedCaller(request) {
      calls.push({ kind: 'auth' });
      return request.headers.get('authorization') === 'Bearer synthetic-token' ? clone(state.caller) : { error: 'Unauthorized', status: 401 };
    } },
    '../../../../lib/server-permissions': { ...perms, async loadUserPermissions(raw, actor) {
      calls.push({ kind: 'permissions', actor }); assert.equal(raw, db); assert.equal(actor, ACTOR); return clone(state.ctx);
    } },
    '../../../../lib/accounting-access': accounting,
    '../../../../lib/payroll-bills': { async payrollBillScope(raw, actor) {
      calls.push({ kind: 'payroll', actor }); assert.equal(raw, db); assert.equal(actor, ACTOR);
      return state.payrollError ? { error: state.payrollError } : scope();
    }, payrollFilteredDb(raw, resolvedScope) {
      calls.push({ kind: 'filter' }); assert.equal(raw, db); assert.deepEqual(resolvedScope, scope());
      return payroll.payrollFilteredDb(raw, resolvedScope);
    } },
    '../../../../lib/visibility-window-server': { async windowFloorFor(raw, ctx) {
      calls.push({ kind: 'history' }); assert.equal(raw, db); assert.deepEqual(ctx, state.ctx); return clone(state.window);
    } },
    '../../../../lib/weight-check-feed-server': { receiptsFeedConfig(receivedEnv) {
      calls.push({ kind: 'feed' }); assert.equal(receivedEnv, env); return clone(state.feed);
    } },
    '../../../../lib/profitability-inbound-mappings-server': server,
  }, { env, forbidden });
  function request(body, headers = {}) {
    return new Request(ORIGIN + '/api/accounting/inbound-cost-mappings', { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer synthetic-token', ...headers }, body: JSON.stringify(body) });
  }
  function assertSafe() { assert.deepEqual(violations, [], 'Unexpected network, report, financial-table or writer access'); }
  async function post(body = LIST, status = 200) {
    const response = await route.POST(body instanceof Request ? body : request(body));
    assertSafe();
    const out = await response.json();
    assert.equal(response.status, status, JSON.stringify(out));
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(out.ok, status === 200, JSON.stringify(out));
    return out;
  }
  return { state, env, db, calls, filteredDb, post, request, assertSafe,
    dataCalls: () => calls.filter(call => ['query', 'rpc'].includes(call.kind)),
    rpcs: () => calls.filter(call => call.kind === 'rpc') };
}

function noData(h) { assert.deepEqual(h.dataCalls(), []); }
function noRpc(h) { assert.deepEqual(h.rpcs(), []); }
function onlySave(h, count = 1) {
  h.assertSafe();
  assert.equal(h.rpcs().length, count);
  assert(h.rpcs().every(call => call.name === RPC));
  assert.deepEqual(h.calls.filter(call => call.kind === 'query').map(call => call.table),
    Array.from({ length: count }, () => ['vendor_bill_lines', 'vendor_bills']).flat(),
    'Saving must not load a report, read other financial tables or persist source bills');
}
function streamRequest(chunks, headers = {}) {
  let index = 0;
  const events = { pulls: 0, cancels: 0 };
  const body = new ReadableStream({
    pull(controller) {
      events.pulls++;
      if (index === chunks.length) controller.close();
      else controller.enqueue(Buffer.from(chunks[index++]));
    },
    cancel() { events.cancels++; },
  }, { highWaterMark: 0 });
  const request = new Request(ORIGIN, { method: 'POST', body, duplex: 'half',
    headers: { authorization: 'Bearer synthetic-token', ...headers } });
  return { request, events };
}

test('unauthenticated list/save stop before client creation, permissions or data', async () => {
  for (const body of [LIST, fixtureSave()]) {
    const h = harness(); await h.post(h.request(body, { authorization: '' }), 401);
    assert.deepEqual(h.calls, [{ kind: 'auth' }]); noData(h);
  }
});

test('failed verified caller cannot be replaced by body identity', async () => {
  const h = harness({ caller: { error: 'Invalid session', status: 401 } });
  await h.post({ ...fixtureSave(), actor: ACTOR, user_id: ACTOR }, 401); noData(h);
  assert.deepEqual(h.calls, [{ kind: 'auth' }]);
});

test('missing synthetic service configuration fails before auth or reads', async () => {
  for (const key of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
    const h = harness(); delete h.env[key]; await h.post(LIST, 503); assert.deepEqual(h.calls, []);
  }
});

test('permission read failure blocks list/save, including a purported super admin', async () => {
  for (const isSuperAdmin of [false, true]) for (const body of [LIST, fixtureSave()]) {
    const h = harness(); h.state.ctx = { ...h.state.ctx, isSuperAdmin, readError: 'synthetic private failure' };
    const out = await h.post(body, 503); noData(h);
    assert.equal(out.error, 'Permissions could not be verified.');
    assert(!h.calls.some(call => call.kind === 'payroll'));
  }
});

for (const permission of ['pnl.view_margin', 'accounting.view_totals']) {
  test('missing sensitive grant is not supplied by admin role: ' + permission, async () => {
    for (const body of [LIST, fixtureSave()]) {
      const h = harness(); h.state.ctx.role = 'admin'; delete h.state.ctx.mp[permission];
      await h.post(body, 403); noData(h);
    }
  });
}

test('all view gates and explicit revenue denial block access before payroll/data', async () => {
  for (const permission of VIEW.filter(key => key !== 'bills.view')) {
    const h = harness(); delete h.state.ctx.mp[permission]; h.state.ctx.deny[permission] = true;
    await h.post(LIST, 403); noData(h); assert(!h.calls.some(call => call.kind === 'payroll'));
  }
  const h = harness(); delete h.state.ctx.mp['bills.view']; delete h.state.ctx.mp['bills.manage'];
  await h.post(LIST, 403); noData(h);
});

for (const permission of MANAGE) {
  test('view remains allowed but save is denied without ' + permission, async () => {
    const h = harness(); delete h.state.ctx.mp[permission]; h.state.ctx.deny[permission] = true;
    const out = await h.post(); assert.equal(out.can_manage, false); assert.equal(out.lines.length, 1); noRpc(h);
    h.calls.length = 0; await h.post(fixtureSave(), 403); noData(h);
    assert(!h.calls.some(call => call.kind === 'payroll'));
  });
}

test('bill management also grants list access when bills.view is absent', async () => {
  const h = harness(); delete h.state.ctx.mp['bills.view'];
  const out = await h.post(); assert.equal(out.can_manage, true); assert.equal(out.lines.length, 1); noRpc(h);
});

test('payroll scope failure blocks list/save before filtered reads, history or source', async () => {
  for (const body of [LIST, fixtureSave()]) {
    const h = harness({ payrollError: 'synthetic payroll failure' });
    await h.post(body, 503); noData(h);
    assert(!h.calls.some(call => ['filter', 'history', 'feed'].includes(call.kind)));
  }
});

test('permitted history failure blocks list/save before source or data', async () => {
  for (const body of [LIST, fixtureSave()]) {
    const h = harness({ window: { error: 'synthetic history failure' } });
    await h.post(body, 503); noData(h); assert(!h.calls.some(call => call.kind === 'feed'));
  }
});

test('source errors and unsupported source identities allow no evidence read or RPC', async () => {
  for (const feed of [{ source: SOURCE, error: 'synthetic feed failure' }, { source: 'untrusted-source' }, {}]) {
    for (const body of [LIST, fixtureSave()]) {
      const h = harness({ feed }); await h.post(body, 503); noData(h);
    }
  }
});

test('body source spoof or stale configured source returns 409 before any evidence read', async () => {
  for (const body of [LIST, fixtureSave()]) for (const source of ['nextrade-staging', 'untrusted-source', null]) {
    const h = harness(); await h.post({ ...body, source }, 409); noData(h);
  }
});

test('guessed payroll-filtered bill-line ID returns 404 with NO RPC', async () => {
  const bill = fixtureBill({ id: PAYROLL_BILL }), line = fixtureLine({ id: PAYROLL_LINE, bill_id: PAYROLL_BILL });
  const h = harness(); h.state.tables.vendor_bills.push(bill); h.state.tables.vendor_bill_lines.push(line);
  await h.post(fixtureSave({}, bill, line), 404); noRpc(h);
  assert.equal(h.dataCalls().length, 1);
  assert.equal(h.dataCalls()[0].table, 'vendor_bill_lines');
  assert.deepEqual(h.dataCalls()[0].returnedIds, []);
  assert(h.dataCalls()[0].ops.some(op => op[0] === 'notIn' && op[1] === 'bill_id' && op[2].includes(PAYROLL_BILL)));
});

test('nonexistent line and missing parent bill return 404 without RPC', async () => {
  for (const table of ['vendor_bill_lines', 'vendor_bills']) {
    const h = harness(); h.state.tables[table] = []; await h.post(fixtureSave(), 404); noRpc(h);
  }
});

test('verified history floor hides an old bill for both allocation and retirement', async () => {
  const bill = fixtureBill({ bill_date: '2026-05-31' });
  for (const parts of [fixtureSave().parts, []]) {
    const h = harness(); h.state.tables.vendor_bills = [bill];
    await h.post(fixtureSave({ parts, floor: '1900-01-01' }, bill), 404); noRpc(h);
  }
});

test('foreign-company bill cannot be saved even with a matching snapshot', async () => {
  const bill = fixtureBill({ wave_business_id: 'other-company' });
  const h = harness(); h.state.tables.vendor_bills = [bill];
  await h.post(fixtureSave({}, bill), 404); noRpc(h);
});

test('invalid JSON, non-object bodies and unknown actions fail before auth', async () => {
  for (const raw of ['{', '', 'null', '[]', '42', '{}', '{"action":"report"}', '{"action":"delete"}']) {
    const h = harness(); const { request } = streamRequest([raw]);
    await h.post(request, 400); assert.deepEqual(h.calls, []); assert.equal(request.body.locked, false);
  }
});

test('missing body and oversized content-length reject without reading/authenticating', async () => {
  const h = harness(); await h.post(new Request(ORIGIN, { method: 'POST' }), 413);
  const { request, events } = streamRequest(['{"action":"list"}'], { 'content-length': String(server.INBOUND_MAPPING_LIMITS.bytes + 1) });
  await h.post(request, 413); assert.equal(events.pulls, 0); assert.deepEqual(h.calls, []);
});

test('stream byte limit cannot be bypassed by absent or understated content-length', async () => {
  for (const headers of [{}, { 'content-length': '1' }]) {
    const h = harness();
    const { request, events } = streamRequest([Buffer.alloc(64000, 32), Buffer.alloc(64001, 32), 'unread'], headers);
    await h.post(request, 413); assert.equal(events.cancels, 1); assert.equal(events.pulls, 2);
    assert.equal(request.body.locked, false); assert.deepEqual(h.calls, []);
  }
});

test('actual request helper accepts exact byte limit and split UTF-8 chunks', async () => {
  const body = { action: 'list', pad: '' };
  body.pad = 'x'.repeat(server.INBOUND_MAPPING_LIMITS.bytes - Buffer.byteLength(JSON.stringify(body)));
  const exact = streamRequest([JSON.stringify(body)]);
  assert.deepEqual(await server.readInboundMappingRequest(exact.request), body);
  assert.equal(exact.request.body.locked, false);
  const unicode = { ...LIST, reason: 'caf\u00e9' };
  const chunks = Array.from(Buffer.from(JSON.stringify(unicode)), byte => Buffer.from([byte]));
  const streamed = streamRequest(chunks);
  assert.deepEqual(await server.readInboundMappingRequest(streamed.request), unicode);
  assert.equal(streamed.request.body.locked, false); assert.equal(streamed.events.cancels, 0);
  const h = harness(); const out = await h.post(streamRequest(chunks).request); assert.equal(out.lines.length, 1);
});

test('request helper releases reader lock when the underlying stream fails', async () => {
  const failure = new Error('synthetic interrupted stream');
  const request = new Request(ORIGIN, { method: 'POST', duplex: 'half', body: new ReadableStream({
    pull(controller) { controller.error(failure); },
  }) });
  await assert.rejects(() => server.readInboundMappingRequest(request), error => error === failure);
  assert.equal(request.body.locked, false);
});

test('invalid save fields and oversized parts fail before DB access', async () => {
  const part = fixtureSave().parts[0];
  for (const patch of [{ bill_line_id: 'bad-id' }, { revision: -1 }, { revision: 0.5 }, { revision: 2147483647 },
    { bill_snapshot: null }, { parts: null }, { reason: 'no' }, { reason: 'x'.repeat(1001) },
    { parts: Array.from({ length: server.INBOUND_MAPPING_LIMITS.parts + 1 }, () => part) },
    { parts: [part, part] }, { parts: [{ ...part, covered_weight_lb: 0 }] }, { parts: [{ ...part, amount_cents: 1.5 }] }]) {
    const h = harness();
    // Direct helper testing keeps the part-count limit separate from the byte limit.
    await assert.rejects(() => server.saveInboundCostMapping(h.filteredDb(), fixtureSave(patch),
      { source: SOURCE, floor: FLOOR, userId: ACTOR }), error => error.status === 400);
    noData(h); h.assertSafe();
  }
});

test('stale bill/line snapshots reject new allocations before RPC', async () => {
  for (const patch of [{ amount: 126 }, { cost_amount: 126 }, { qty: 2 }, { description: 'Changed freight' }]) {
    const h = harness(); Object.assign(h.state.tables.vendor_bill_lines[0], patch);
    await h.post(fixtureSave(), 409); noRpc(h);
  }
  const h = harness(); h.state.tables.vendor_bills[0].vendor_name = 'Changed carrier';
  await h.post(fixtureSave(), 409); noRpc(h);
});

test('ineligible active allocations reject before RPC even with current snapshots', async () => {
  for (const patch of [{ disputed: true }, { record_status: 'void' }, { currency: 'CAD' }]) {
    const h = harness(), bill = fixtureBill(patch); h.state.tables.vendor_bills = [bill];
    await h.post(fixtureSave({}, bill), 409); noRpc(h);
  }
});

test('valid save passes only verified actor/floor/config source and normalized allocation to the dedicated RPC', async () => {
  const h = harness(), before = clone(h.state.tables);
  const body = fixtureSave({ actor: SPOOF, user_id: SPOOF, userId: SPOOF, floor: '1900-01-01',
    scope: { source: 'nextrade-staging', userId: SPOOF, floor: null }, report: true, persist: true,
    bill: { validation_status: 'validated' } });
  body.parts[0].actor = SPOOF; body.parts[0].source = 'untrusted-source';
  const out = await h.post(body); assert.equal(out.can_manage, true); assert.equal(out.version.revision, 1);
  onlySave(h);
  assert.deepEqual(h.rpcs()[0].args, { p: { bill_line_id: LINE, revision: 0, source: SOURCE,
    bill_snapshot: fixtureSave().bill_snapshot, parts: [{ receipt_id: 'receipt-1', receipt_version: 1,
      receipt_hash: 'receipt-hash-1', amount_cents: 12500, covered_weight_lb: 1000, coverage_kind: 'full_receipt' }],
    actor: ACTOR, floor: FLOOR, reason: 'Reviewed inbound allocation' } });
  assert.deepEqual(out, { ok: true, ...fixtureRpcData(h.rpcs()[0].args.p), can_manage: true,
    history_floor: FLOOR, payroll_excluded: true, report_cost_replacement_active: false });
  assert.deepEqual(h.state.tables, before);
});

test('report activation status comes only from server configuration, not a requested flag', async () => {
  const h = harness();
  const off = await h.post({ ...LIST, report_cost_replacement_active: true });
  assert.equal(off.report_cost_replacement_active, false);
  h.env.PNL_INBOUND_RECEIPT_COSTS = 'yes';
  const on = await h.post({ ...LIST, report_cost_replacement_active: false });
  assert.equal(on.report_cost_replacement_active, true);
  assert.equal(h.rpcs().length, 0);
});

test('omitted request source uses configured staging source and absent verified floor becomes null', async () => {
  const h = harness({ feed: { source: 'nextrade-staging' }, window: {} });
  const body = fixtureSave({ floor: '1900-01-01' }); delete body.source;
  const out = await h.post(body); onlySave(h);
  assert.equal(h.rpcs()[0].args.p.source, 'nextrade-staging'); assert.equal(h.rpcs()[0].args.p.floor, null);
  assert.equal(out.version.source, 'nextrade-staging'); assert.equal(out.version.actor_id, ACTOR);
  assert.equal(out.history_floor, null); assert.equal(out.payroll_excluded, true);
});

test('actual save helper ignores spoofed actor/floor/source in favor of its trusted scope', async () => {
  const h = harness();
  const result = await server.saveInboundCostMapping(h.filteredDb(), fixtureSave({ actor: SPOOF, source: 'untrusted-source', floor: '1900-01-01' }),
    { source: SOURCE, floor: FLOOR, userId: ACTOR });
  onlySave(h);
  assert.equal(h.rpcs()[0].args.p.actor, ACTOR); assert.equal(h.rpcs()[0].args.p.floor, FLOOR);
  assert.equal(h.rpcs()[0].args.p.source, SOURCE);
  assert.deepEqual(result, fixtureRpcData(h.rpcs()[0].args.p));
});

test('unreviewed bill may receive a cost mapping without wire/payment permissions or bill validation writes', async () => {
  const h = harness(); h.state.tables.vendor_bills[0].validation_status = 'unreviewed';
  const before = clone(h.state.tables);
  // Snapshot intentionally predates the validation-only status change.
  const body = fixtureSave();
  assert.equal(Object.keys(h.state.ctx.mp).some(key => /^(wires|payments)\./.test(key)), false);
  const listed = await h.post(); assert.equal(listed.lines[0].eligible, true);
  assert.equal(listed.lines[0].bill.validation_status, 'unreviewed');
  h.calls.length = 0; await h.post(body); onlySave(h); assert.deepEqual(h.state.tables, before);
});

test('retirement permits empty parts on a changed/void/disputed source without modifying that bill', async () => {
  const h = harness(); h.state.tables.vendor_bills[0] = fixtureBill({ record_status: 'void', disputed: true });
  h.state.tables.vendor_bill_lines[0].cost_amount = 150;
  const before = clone(h.state.tables);
  const out = await h.post(fixtureSave({ parts: [], revision: 2, reason: 'Retire outdated mapping' })); onlySave(h);
  assert.deepEqual(h.rpcs()[0].args.p.parts, []); assert.equal(h.rpcs()[0].args.p.revision, 2);
  assert.equal(out.version.revision, 3); assert.deepEqual(out.parts, []);
  assert.deepEqual(out.version, fixtureRpcData(h.rpcs()[0].args.p).version);
  assert.deepEqual(h.state.tables, before);
});

test('stale receipt/revision RPC conflicts return sanitized 409 without retries or other writes', async () => {
  for (const code of ['INBOUND_RECEIPT_CHANGED', 'INBOUND_REVISION_CONFLICT']) {
    const h = harness({ rpcResult: { data: null, error: { message: code + ': private SQL detail' } } });
    const out = await h.post(fixtureSave(), 409); onlySave(h);
    assert(out.error.includes(code)); assert(!out.error.includes('private SQL detail'));
  }
});

test('RPC not-found/forbidden and transport failures do not confirm a save or leak DB details', async () => {
  for (const [message, status] of [['INBOUND_NOT_FOUND private detail', 404], ['INBOUND_FORBIDDEN private detail', 404],
    ['private transport detail', 503]]) {
    const h = harness({ rpcResult: { data: null, error: { message } } });
    const out = await h.post(fixtureSave(), status); onlySave(h); assert(!out.error.includes('private'));
    for (const key of ['saved', 'version', 'parts', 'revision']) assert.equal(out[key], undefined);
  }
});

const invalidRpcResponses = [
  ['null data', () => null],
  ['array data', () => []],
  ['scalar data', () => 'private malformed result'],
  ['empty object', () => ({})],
  ['legacy success shape', () => ({ revision: 1, saved: true })],
  ['missing version', data => { delete data.version; return data; }],
  ['null version', data => ({ ...data, version: null })],
  ['array version', data => ({ ...data, version: [] })],
  ['missing version ID', data => { delete data.version.id; return data; }],
  ['invalid version ID', data => ({ ...data, version: { ...data.version, id: 'not-a-uuid' } })],
  ['missing parts', data => { delete data.parts; return data; }],
  ['null parts', data => ({ ...data, parts: null })],
  ['non-array parts', data => ({ ...data, parts: {} })],
  ['too few parts', data => ({ ...data, parts: [] })],
  ['too many parts', data => ({ ...data, parts: [...data.parts, data.parts[0]] })],
  ...Object.entries({ bill_line_id: SPOOF, bill_id: SPOOF, source: 'nextrade-staging', actor_id: SPOOF,
    revision: 0 }).map(([field, value]) => ['mismatched ' + field, data => ({ ...data, version: { ...data.version, [field]: value } })]),
  ['skipped revision', data => ({ ...data, version: { ...data.version, revision: 2 } })],
  ['string revision', data => ({ ...data, version: { ...data.version, revision: '1' } })],
];
for (const [name, change] of invalidRpcResponses) {
  test('RPC success with ' + name + ' is 503, never confirms success and never retries', async () => {
    const options = { rpcResult: p => ({ data: change(fixtureRpcData(p)), error: null }) };
    const h = harness(options);
    const out = await h.post(fixtureSave(), 503); onlySave(h);
    assert.equal(out.ok, false);
    for (const key of ['saved', 'version', 'parts', 'revision', 'can_manage']) assert.equal(out[key], undefined);
    assert(!out.error.includes('private malformed result'));
    // A route-level catch alone must not hide a helper which still resolves bad data.
    const direct = harness(options);
    await assert.rejects(() => server.saveInboundCostMapping(direct.filteredDb(), fixtureSave(),
      { source: SOURCE, floor: FLOOR, userId: ACTOR }), error => error.status === 503);
    onlySave(direct);
  });
}

test('retirement rejects a response with the old revision or nonempty parts without retrying', async () => {
  for (const change of [data => ({ ...data, version: { ...data.version, revision: 2 } }),
    data => ({ ...data, parts: [{ id: 'unexpected-retirement-part' }] })]) {
    const h = harness({ rpcResult: p => ({ data: change(fixtureRpcData(p)), error: null }) });
    const out = await h.post(fixtureSave({ parts: [], revision: 2 }), 503); onlySave(h);
    assert.equal(out.version, undefined); assert.equal(out.parts, undefined); assert.equal(out.saved, undefined);
  }
});

test('actual list helper exposes no raw payroll, history-hidden, foreign-company or out-of-period bill mappings', async () => {
  const h = harness();
  const hidden = [
    [fixtureBill({ id: PAYROLL_BILL, vendor_name: 'PRIVATE-PAYROLL' }), fixtureLine({ id: PAYROLL_LINE, bill_id: PAYROLL_BILL })],
    [fixtureBill({ id: 'old-bill', bill_date: '2026-05-31', vendor_name: 'PRIVATE-HISTORY' }), fixtureLine({ id: 'old-line', bill_id: 'old-bill' })],
    [fixtureBill({ id: 'foreign-bill', wave_business_id: 'foreign-company', vendor_name: 'PRIVATE-COMPANY' }), fixtureLine({ id: 'foreign-line', bill_id: 'foreign-bill' })],
    [fixtureBill({ id: 'future-bill', bill_date: '2026-07-01', vendor_name: 'PRIVATE-PERIOD' }), fixtureLine({ id: 'future-line', bill_id: 'future-bill' })],
  ];
  for (const [bill, line] of hidden) { h.state.tables.vendor_bills.push(bill); h.state.tables.vendor_bill_lines.push(line); }
  const pairs = [[fixtureBill(), fixtureLine()], ...hidden];
  for (const [bill, line] of pairs) {
    const versionId = 'mapping-' + line.id;
    h.state.tables.pnl_inbound_cost_versions.push({ id: versionId, bill_id: bill.id, bill_line_id: line.id,
      revision: 1, source: SOURCE, source_hash: 'hash-' + line.id, source_total_cents: 12500,
      bill_snapshot: server.inboundBillSnapshot(bill, line) });
    h.state.tables.pnl_inbound_cost_parts.push({ id: 'part-' + line.id, version_id: versionId, receipt_id: 'receipt-1',
      receipt_basis: server.inboundReceiptBasis(fixtureReceipt()), receipt_hash: 'receipt-hash-1',
      amount_cents: 12500, covered_weight_lb: 1000, coverage_kind: 'full_receipt' });
  }
  const foreignReceipt = fixtureReceipt('nextrade-staging'); foreignReceipt.id = 'PRIVATE-STAGING-RECEIPT';
  h.state.tables.wc_receipt_versions.push({ id: 'private-staging-version', source: 'nextrade-staging',
    receipt_id: foreignReceipt.id, version_no: 1, state: 'present', data: foreignReceipt });
  const out = await h.post({ ...LIST, floor: '1900-01-01', actor: SPOOF,
    history_floor: '1900-01-01', payroll_excluded: false });
  assert.deepEqual(out.lines.map(line => line.id), [LINE]);
  assert.equal(out.from, FLOOR); assert.equal(out.source, SOURCE); assert.equal(out.installed, true);
  assert.equal(out.history_floor, FLOOR); assert.equal(out.payroll_excluded, true);
  assert.equal(out.receipt_population, 'stored_receipts_only'); assert.equal(out.warehouse_read, false);
  assert.equal(out.lines[0].mapping.id, 'mapping-' + LINE); assert.deepEqual(out.lines[0].mapping.flags, []);
  assert.deepEqual(out.receipts.map(receipt => receipt.id), ['receipt-1']);
  assert.equal(out.receipts[0].content_hash, 'receipt-hash-1');
  for (const key of ['bills', 'mappings', 'parts', 'receiptVersions', 'calculated']) assert.equal(out[key], undefined);
  const serialized = JSON.stringify(out);
  for (const [bill, line] of hidden) {
    for (const marker of [bill.id, bill.vendor_name, line.id, 'mapping-' + line.id, 'part-' + line.id]) {
      assert(!serialized.includes(marker), 'Unauthorized evidence escaped: ' + marker);
    }
  }
  assert(!serialized.includes(foreignReceipt.id)); noRpc(h);
  const mappingRead = h.dataCalls().find(call => call.table === 'pnl_inbound_cost_versions');
  assert.equal(mappingRead.returnedIds.length, pairs.length, 'Fixture must include unauthorized raw mapping rows');
  const billRead = h.dataCalls().find(call => call.table === 'vendor_bills');
  assert(!billRead.returnedIds.includes(PAYROLL_BILL));
});

test('list read errors return no partial evidence or raw database details', async () => {
  for (const table of ['pnl_inbound_cost_versions', 'vendor_bills', 'vendor_bill_lines', 'wc_receipt_versions']) {
    const h = harness({ queryError: { table, error: { message: 'private database detail', code: 'XX000' } } });
    const out = await h.post(LIST, 503); noRpc(h);
    assert.equal(out.lines, undefined); assert.equal(out.receipts, undefined); assert(!out.error.includes('private database detail'));
  }
});

for (const table of TABLES) {
  test('list rejects null/non-array data with no DB error from ' + table, async () => {
    for (const data of [null, {}, 'private malformed rows']) {
      const h = harness({ tables: paginatedTables(1), queryResult: { table, result: { data, error: null } } });
      const out = await h.post(LIST, 503); noRpc(h);
      for (const key of ['lines', 'receipts', 'installed']) assert.equal(out[key], undefined);
      assert(!out.error.includes('private malformed rows'));
      assert.equal(h.dataCalls().at(-1).table, table, 'Do not continue reading after an invalid page');
    }
  });
}

test('list returns all 251 bills, mappings, parts and receipts across pages and ID batches', async () => {
  const tables = paginatedTables(), h = harness({ tables });
  const out = await h.post(); noRpc(h);
  assert.equal(out.lines.length, 251); assert.equal(out.receipts.length, 251);
  assert.deepEqual(out.lines.map(line => line.id), tables.vendor_bill_lines.map(line => line.id));
  assert.deepEqual(out.receipts.map(receipt => receipt.id), tables.wc_receipt_versions.map(row => row.receipt_id));
  assert.deepEqual(out.lines.map(line => line.mapping.id), tables.pnl_inbound_cost_versions.map(row => row.id));
  assert.deepEqual(out.lines.flatMap(line => line.mapping.parts.map(part => part.id)), tables.pnl_inbound_cost_parts.map(row => row.id));
  for (const table of ['vendor_bills', 'pnl_inbound_cost_versions', 'wc_receipt_versions']) {
    assert.deepEqual(h.dataCalls().filter(call => call.table === table).map(call => call.range), [[0, 249], [250, 499]]);
  }
  for (const table of ['vendor_bill_lines', 'pnl_inbound_cost_parts']) {
    const queries = h.dataCalls().filter(call => call.table === table);
    assert.deepEqual(queries.map(call => call.ops.find(op => op[0] === 'in')[2].length), [100, 100, 51]);
    assert.equal(queries.reduce((total, call) => total + call.returnedIds.length, 0), 251);
  }
});

test('null second list page fails closed instead of returning the first 250 rows', async () => {
  for (const table of ['vendor_bills', 'pnl_inbound_cost_versions', 'wc_receipt_versions']) {
    const h = harness({ tables: paginatedTables(), queryResult: { table, start: 250, result: { data: null, error: null } } });
    const out = await h.post(LIST, 503); noRpc(h);
    assert.equal(out.lines, undefined); assert.equal(out.receipts, undefined); assert.equal(out.installed, undefined);
    const reads = h.dataCalls().filter(call => call.table === table);
    assert.deepEqual(reads.map(call => call.range), [[0, 249], [250, 499]]);
    assert.equal(reads[0].returnedIds.length, 250);
    assert.equal(h.dataCalls().at(-1), reads[1]);
  }
});

test('isolated dependency injection restores normal behavior after failing/denied harnesses', async () => {
  const denied = harness({ payrollError: 'unavailable' }); await denied.post(fixtureSave(), 503); noData(denied);
  const allowed = harness(); await allowed.post(fixtureSave()); onlySave(allowed);
  await denied.post(fixtureSave(), 503); noData(denied);
});

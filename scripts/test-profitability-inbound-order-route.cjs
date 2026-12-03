// Actual route, authorization, parser, persistence and resolver code. Synthetic
// SDK/database/warehouse boundaries only; no real env, network, or file writes.
// Run: D:/NODE.JS/node.exe scripts/test-profitability-inbound-order-route.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { transform } = require('sucrase');

const ROOT = path.resolve(__dirname, '..');
const ROUTE = 'src/app/api/accounting/inbound-order-evidence/route.js';
const SERVER = 'src/lib/profitability-inbound-order-server.js';
const SOURCE = 'nextrade-live';
const ORIGIN = 'https://synthetic.invalid';
const ACTOR = '11111111-1111-4111-8111-111111111111';
const AUTH = '22222222-2222-4222-8222-222222222222';
const OTHER = '99999999-9999-4999-8999-999999999999';
const NOW = Date.parse('2026-12-03T14:00:00Z');
const FLOOR = '2026-06-01';
const LIST = { action: 'list', from: '2026-01-01', to: '2026-12-31' };
const REFRESH = { ...LIST, action: 'refresh', order_ids: [101] };
const VIEW = ['accounting.clickbooks.access', 'pnl.view', 'pnl.view_margin', 'pnl.view_revenue',
  'accounting.view_totals', 'bills.weight_check.view', 'bills.view'];
const MANAGE = ['pnl.edit_costs', 'bills.manage', 'bills.weight_check.validate'];
const EVIDENCE = ['pnl_inbound_order_reads', 'wc_receipt_versions', 'wc_receipt_seen', 'wc_fetch_runs'];
const clone = value => structuredClone(value);
const compiled = new Map();

function shipping(extra = {}) {
  return { source: SOURCE, section: 'main', order_id: '101', release_number: '1002-1159',
    customer_name: 'Synthetic customer', status: 'shipped', shipped_date: '2026-06-24',
    conflict: false, flags: [], in_latest_feed: true, superseded: false, ...extra };
}
function warehouse(now = NOW, source = SOURCE) {
  return { ok: true, mode: 'order_ids', source, site: source === SOURCE ? 'nextradeindustries.com' : 'nextrade-staging.com',
    generated_at: new Date(now).toISOString(), truncated: false, truncated_ids: [], not_found_ids: [], items: [], lookups: {},
    order_manifests: [{ order_id: 101, section: 'main', state: 'present', release_number: '1002-1159', status: 'shipped',
      shipped_date: '2026-06-24', is_draft: 0, in_house_order: 0, updated_at: '2026-06-24T12:00:00Z',
      link_count: 1, read_complete: true, links: [{ link_id: 501, scan_in_id: 1001, receipt_id: 11 }] }],
    receipts: [{ id: 11, receipt_date: '2026-05-20', is_draf: 0, log_count: 2, item_count: 0,
      warehouse: { id: 1, name: 'Synthetic USA warehouse' } }],
    logs: [{ id: 1001, scan_in_inventory_id: 11, weight: 100, is_scan_out: 1, out_count: 1, out_order_id: 101,
      out_release_number: '1002-1159', out_status: 'shipped', out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0 },
    { id: 1002, scan_in_inventory_id: 11, weight: 200, is_scan_out: 0, out_count: 0 }] };
}

function harness(options = {}) {
  const calls = [], violations = [], modules = new Map();
  const tables = { users: [{ id: ACTOR, role: 'staff' }],
    module_permissions: [...VIEW, ...MANAGE].map(module_name => ({ user_id: ACTOR, module_name, has_access: true })),
    app_settings: [{ key: 'accounting_visibility_window', value: { window: 'custom', customFrom: FLOOR } }],
    pl_warehouse_shipping: [shipping()], ...Object.fromEntries(EVIDENCE.map(table => [table, []])) };
  const state = { now: NOW, tables, errors: {}, authUser: { id: AUTH }, profiles: [{ profile_id: ACTOR }],
    env: { NEXT_PUBLIC_SUPABASE_URL: ORIGIN, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-anon',
      SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service', NEXTRADE_RECEIPTS_URL: 'https://nextradeindustries.com/api/hub-feed/shipping',
      NEXTRADE_RECEIPTS_TOKEN: 'synthetic-warehouse-token', NEXTRADE_RECEIPTS_ALLOW_LIVE: 'yes' }, ...options };
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [state.now])); }
    static now() { return state.now; }
  }
  function forbidden(name) { violations.push(name); throw new Error('Forbidden boundary: ' + name); }
  const writesAllowed = { pnl_inbound_order_reads: ['insert'], wc_receipt_versions: ['insert'],
    wc_receipt_seen: ['insert'], wc_fetch_runs: ['insert', 'update'] };
  function query(table) {
    if (!Object.hasOwn(tables, table)) return forbidden('table ' + table);
    const call = { kind: 'query', table, operation: 'select', filters: [], sorts: [] };
    let execution;
    async function execute() {
      calls.push(call);
      if (call.operation !== 'select' && !writesAllowed[table]?.includes(call.operation)) return forbidden(table + '.' + call.operation);
      if (state.hook) { const result = await state.hook(call, h); if (result !== undefined) return clone(result); }
      const error = state.errors[table + '.' + call.operation] || state.errors[table];
      if (error) return { data: null, error: clone(error) };
      const matches = row => call.filters.every(([op, field, value]) => {
        if (op === 'eq') return row[field] === value;
        if (op === 'is') return (row[field] ?? null) === value;
        if (op === 'in') return value.includes(row[field]);
        if (op === 'overlaps') return Array.isArray(row[field]) && row[field].some(v => value.includes(v));
        if (op === 'gte') return row[field] != null && row[field] >= value;
        if (op === 'lte') return row[field] != null && row[field] <= value;
        if (op === 'or') return value.split(',').some(part => { const [key, operator, ...rest] = part.split('.');
          assert.equal(operator, 'eq'); return row[key] === rest.join('.'); });
        return forbidden('filter ' + op);
      });
      let rows;
      if (call.operation === 'insert') {
        rows = (Array.isArray(call.payload) ? call.payload : [call.payload]).map(row => ({ ...clone(row) }));
        if (table === 'wc_receipt_versions' && rows.some(row => tables[table].some(old => old.source === row.source
          && old.receipt_id === row.receipt_id && old.version_no === row.version_no))) {
          return { data: null, error: { code: '23505', message: 'duplicate receipt version' } };
        }
        let serial = Math.max(0, ...tables[table].map(row => Number(row.id) || 0));
        rows.forEach(row => {
          if (row.id === undefined) row.id = ++serial;
          if (table === 'pnl_inbound_order_reads') row.created_at ??= new Clock().toISOString();
          if (table === 'wc_fetch_runs') { row.started_at ??= new Clock().toISOString(); row.finished_at ??= null; }
          if (table === 'wc_receipt_versions') row.fetched_at ??= new Clock().toISOString();
        });
        tables[table].push(...clone(rows));
      } else {
        rows = tables[table].filter(matches);
        if (call.operation === 'update') rows.forEach(row => Object.assign(row, clone(call.payload)));
      }
      rows = clone(rows);
      rows.sort((a, b) => {
        for (const [field, opts] of call.sorts) {
          const result = a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0;
          if (result) return opts?.ascending === false ? -result : result;
        }
        return 0;
      });
      if (call.range) rows = rows.slice(call.range[0], call.range[1] + 1);
      if (call.limit !== undefined) rows = rows.slice(0, call.limit);
      call.returned = rows.length;
      if (call.columns && call.columns !== '*') rows = rows.map(row => Object.fromEntries(call.columns.split(',').map(k => [k.trim(), row[k.trim()]])));
      if (call.single) return rows.length === 1 ? { data: rows[0], error: null }
        : { data: null, error: { code: 'PGRST116', message: 'Expected one row' } };
      return { data: call.operation !== 'select' && !call.columns ? null : rows, error: null };
    }
    const q = { select(columns = '*') { call.columns = columns; return q; },
      order(field, opts) { call.sorts.push([field, opts]); return q; },
      range(start, end) { call.range = [start, end]; return q; }, limit(n) { call.limit = n; return q; },
      single() { call.single = true; return q; }, maybeSingle() { call.single = true; return q; },
      then(resolve, reject) { execution ||= execute(); return execution.then(resolve, reject); } };
    for (const op of ['eq', 'is', 'in', 'overlaps', 'gte', 'lte']) q[op] = (field, value) => { call.filters.push([op, field, clone(value)]); return q; };
    q.or = value => { call.filters.push(['or', null, value]); return q; };
    for (const operation of ['insert', 'update', 'upsert', 'delete']) q[operation] = payload => {
      call.operation = operation; call.payload = clone(payload); return q;
    };
    return q;
  }
  const db = { from: query, async rpc(name, args) {
    calls.push({ kind: 'rpc', name, args: clone(args) });
    if (name !== 'bank_visibility_profile_for_identity') return forbidden('rpc ' + name);
    assert.equal(args.p_auth_user_id, AUTH);
    return { data: clone(state.profiles), error: state.profileError || null };
  } };
  async function fetchWarehouse(url, opts) {
    calls.push({ kind: 'warehouse', url, opts });
    assert.equal(opts.method, 'GET'); assert.equal(opts.redirect, 'error'); assert.equal(opts.cache, 'no-store');
    assert.equal(opts.headers['X-Hub-Feed-Token'], state.env.NEXTRADE_RECEIPTS_TOKEN);
    assert(new URL(url).searchParams.has('order_ids'));
    if (state.warehouseFetch) return state.warehouseFetch(url, opts, h);
    return Response.json(state.answer || warehouse(state.now));
  }
  function createClient(url, key) {
    calls.push({ kind: 'client', key }); assert.equal(url, ORIGIN);
    if (key === 'synthetic-anon') return { auth: { async getUser(token) {
      calls.push({ kind: 'auth', token });
      return token === 'synthetic-token' ? { data: { user: clone(state.authUser) }, error: state.authError || null }
        : { data: { user: null }, error: { message: 'bad token' } };
    } } };
    assert.equal(key, 'synthetic-service'); return db;
  }
  function load(file) {
    file = path.resolve(ROOT, file);
    assert(file.startsWith(path.join(ROOT, 'src') + path.sep), 'Only local application helpers may execute');
    if (modules.has(file)) return modules.get(file).exports;
    if (!compiled.has(file)) compiled.set(file, transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'], filePath: file }).code);
    const mod = { exports: {} }; modules.set(file, mod);
    function requireLocal(name) {
      if (name === 'crypto' || name === 'node:crypto') return crypto;
      if (name === 'next/server') return { NextResponse: { json: (body, opts) => Response.json(body, opts) } };
      if (name === '@supabase/supabase-js') return { createClient };
      if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name.endsWith('.js') ? name : name + '.js'));
      return forbidden('import ' + name);
    }
    new Function('require', 'module', 'exports', 'process', 'fetch', 'Date', compiled.get(file))(
      requireLocal, mod, mod.exports, { env: state.env }, fetchWarehouse, Clock);
    return mod.exports;
  }
  const h = { state, tables, db, calls, violations, load,
    get server() { return load(SERVER); },
    request(body = LIST, headers = {}) { return new Request(ORIGIN + '/api/accounting/inbound-order-evidence', {
      method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', authorization: 'Bearer synthetic-token', ...headers },
      body: JSON.stringify(body) }); },
    async post(body = LIST, expected = 200) {
      const response = await load(ROUTE).POST(body instanceof Request ? body : h.request(body));
      const result = await response.json();
      assert.deepEqual(violations, []); assert.equal(response.status, expected, JSON.stringify(result));
      assert.equal(response.headers.get('cache-control'), 'private, no-store'); return result;
    },
    writes() { return calls.filter(c => c.kind === 'query' && c.operation !== 'select'); },
    network() { return calls.filter(c => c.kind === 'warehouse'); },
    deny(permission) { tables.module_permissions = tables.module_permissions.filter(r => r.module_name !== permission);
      tables.module_permissions.push({ user_id: ACTOR, module_name: permission, has_access: false }); },
    resolve(orderIds = [101]) { return h.server.resolveInboundOrderEvidence({ reads: tables.pnl_inbound_order_reads,
      receiptVersions: tables.wc_receipt_versions, source: SOURCE, orderIds }); },
  };
  return h;
}

function seedProof(h, { source = SOURCE, id = 1, started = NOW - 2000, created = NOW - 1000 } = {}) {
  const feed = h.load('src/lib/profitability-inbound-order-feed.js');
  const result = feed.normaliseInboundOrderAnswer(warehouse(started, source), { source }, [101], { now: started });
  assert.equal(result.complete, true);
  const weight = h.load('src/lib/weight-check-server.js');
  const versions = result.receipts.map(data => ({ source, receipt_id: data.id, version_no: 1,
    content_hash: weight.receiptHash(data), state: 'present', data: clone(data) }));
  const read = { id, source, requested_order_ids: ['101'], actor_id: ACTOR, started_at: new Date(started).toISOString(),
    created_at: new Date(created).toISOString(), generated_at: new Date(started).toISOString(), ok: true,
    orders: clone(result.orders), receipt_versions: versions.map(({ receipt_id, version_no, content_hash }) => ({ receipt_id, version_no, content_hash })) };
  h.tables.wc_receipt_versions.push(...versions); h.tables.pnl_inbound_order_reads.push(read);
  return { read, versions, result };
}
function noWarehouseOrWrites(h) { assert.equal(h.network().length, 0); assert.equal(h.writes().length, 0); }
function noEvidenceAccess(h) { noWarehouseOrWrites(h); assert(!h.calls.some(c => c.kind === 'query' && EVIDENCE.includes(c.table))); }

function orderWarehouse(id, now = NOW, receiptCount = 1) {
  const answer = warehouse(now), manifest = answer.order_manifests[0];
  manifest.order_id = Number(id); manifest.links = []; manifest.link_count = receiptCount;
  answer.receipts = []; answer.logs = [];
  for (let n = 0; n < receiptCount; n++) {
    const receiptId = Number(id) * 1000 + n, scanId = receiptId * 10;
    manifest.links.push({ link_id: scanId, scan_in_id: scanId, receipt_id: receiptId });
    answer.receipts.push({ ...warehouse().receipts[0], id: receiptId });
    answer.logs.push({ ...warehouse().logs[0], id: scanId, scan_in_inventory_id: receiptId, out_order_id: Number(id) },
      { ...warehouse().logs[1], id: scanId + 1, scan_in_inventory_id: receiptId });
  }
  return answer;
}
function batchHarness(ids) {
  const h = harness(); h.tables.pl_warehouse_shipping = ids.map(id => shipping({ order_id: String(id) }));
  h.state.warehouseFetch = async url => {
    const selected = new URL(url).searchParams.get('order_ids').split(',');
    assert.equal(selected.length, 1, 'Every warehouse request must contain exactly one order');
    h.state.now += 1000;
    return Response.json(orderWarehouse(selected[0], h.state.now));
  };
  return h;
}

test('six authorized refresh orders are rejected before warehouse fetch or evidence writes', async () => {
  const ids = [101, 102, 103, 104, 105, 106], h = batchHarness(ids);
  const out = await h.post({ ...REFRESH, order_ids: ids }, 400);
  assert.match(out.error, /1 and 5/); noWarehouseOrWrites(h);
});

test('timestamp warehouse refresh is persisted and stays usable after date-only order list reload', async () => {
  const h = harness();
  h.state.warehouseFetch = async () => {
    const answer = warehouse(h.state.now);
    answer.order_manifests[0].shipped_date = '2026-06-24 06:28:00';
    answer.logs.filter(log => log.out_order_id).forEach(log => { log.out_shipped_date = '2026-06-24 06:28:00'; });
    return Response.json(answer);
  };
  const out = await h.post(REFRESH);
  assert.equal(out.complete, true);
  assert.equal(out.orders[0].shipped_date, '2026-06-24');
  const listed = await h.post(LIST);
  assert.equal(listed.orders[0].evidence.usable_for_costing, true);
  assert.equal(listed.orders[0].evidence.read_id, out.read_id);
  assert(h.tables.wc_receipt_versions.some(row => row.data.logs.some(log => log.out_shipped_date === '2026-06-24 06:28:00')));
});

test('five orders sharing customer/release labels get sequential individual proofs, not a merged 345-receipt snapshot', async () => {
  const ids = [105, 101, 103, 102, 104], h = batchHarness(ids);
  h.state.warehouseFetch = async url => {
    const selected = new URL(url).searchParams.get('order_ids').split(',');
    assert.equal(selected.length, 1);
    const completed = h.tables.pnl_inbound_order_reads.length;
    assert.equal(selected[0], String(ids[completed]), 'Previous proof must be saved before the next fetch');
    assert.equal(h.tables.wc_fetch_runs.filter(row => row.finished_at && row.ok).length, completed);
    h.state.now += 1000;
    return Response.json(orderWarehouse(selected[0], h.state.now, completed === 0 ? 193 : 38));
  };
  const out = await h.post({ ...REFRESH, order_ids: ids });
  assert.equal(out.complete, true); assert.equal(out.read_id, undefined); assert.equal(out.generated_at, undefined);
  assert.equal(h.network().length, 5); assert.equal(h.tables.wc_receipt_versions.length, 345);
  assert.deepEqual(out.attempted_order_ids, ids.map(String)); assert.deepEqual(out.completed_order_ids, ids.map(String));
  assert.equal(h.tables.pnl_inbound_order_reads.length, 5); assert.equal(new Set(out.results.map(row => row.read_id)).size, 5);
  assert.equal(new Set(out.results.map(row => row.generated_at)).size, 5);
  assert.deepEqual(out.results.map(row => row.order_id), ids.map(String));
  for (const [index, result] of out.results.entries()) {
    const read = h.tables.pnl_inbound_order_reads[index];
    assert.deepEqual(read.requested_order_ids, [String(ids[index])]); assert.equal(read.orders.length, 1);
    assert.equal(read.generated_at, result.generated_at); assert.equal(read.created_at, result.checked_at);
    assert.deepEqual(result.order, read.orders[0]); assert.equal(result.usable_for_costing, true);
    assert.equal(read.receipt_versions.length, index === 0 ? 193 : 38);
  }
  assert(h.resolve(ids).every(row => row.usable_for_costing));
});

test('individual truncation is unusable without an aggregate fetch, automatic retry, or false complete', async () => {
  const h = batchHarness([101, 102]); seedProof(h);
  h.state.warehouseFetch = async url => {
    const id = new URL(url).searchParams.get('order_ids'); assert(!id.includes(','));
    h.state.now += 1000; const answer = orderWarehouse(id, h.state.now);
    if (id === '101') { answer.truncated = true; answer.truncated_ids = [answer.receipts[0].id]; }
    return Response.json(answer);
  };
  const out = await h.post({ ...REFRESH, order_ids: [101, 102] });
  assert.equal(out.complete, false); assert.equal(out.results[0].usable_for_costing, false);
  assert.equal(out.results[1].usable_for_costing, true); assert.equal(h.resolve([101, 102])[0].usable_for_costing, false);
  assert.equal(h.network().length, 2); assert.equal(h.tables.pnl_inbound_order_reads.filter(r => r.requested_order_ids.includes('101')).length, 2);
});

test('middle failure invalidates only its order and returns previous and later successes without retrying writes', async () => {
  const ids = [102, 101, 103], h = batchHarness(ids); seedProof(h);
  h.state.warehouseFetch = async url => {
    const id = new URL(url).searchParams.get('order_ids'); assert(!id.includes(',')); h.state.now += 1000;
    return id === '101' ? new Response('', { status: 503 }) : Response.json(orderWarehouse(id, h.state.now));
  };
  const out = await h.post({ ...REFRESH, order_ids: ids });
  assert.equal(out.complete, false); assert.deepEqual(out.results.map(row => row.ok), [true, false, true]);
  assert.deepEqual(out.attempted_order_ids, ['102', '101', '103']); assert.deepEqual(out.completed_order_ids, ['102', '103']);
  const failed = out.results[1]; assert.equal(failed.order_id, '101'); assert.equal(failed.order, null);
  assert.equal(failed.generated_at, null); assert.equal(failed.usable_for_costing, false);
  assert.deepEqual(failed.flags, ['latest_order_check_failed']); assert.match(failed.error, /could not be verified/);
  assert.equal(h.network().length, 3); assert.equal(h.tables.pnl_inbound_order_reads.length, 4);
  assert.equal(h.tables.pnl_inbound_order_reads.filter(row => !row.ok).length, 1);
  assert.deepEqual(h.resolve(ids).map(row => row.usable_for_costing), [true, false, true]);
  assert.equal(h.tables.pnl_inbound_order_reads.find(row => row.id === failed.read_id).created_at, failed.checked_at);
});

test('uncertain order proof save appends one failure marker, never retries that save, and continues other orders', async () => {
  const h = batchHarness([101, 102]); seedProof(h);
  h.state.hook = call => {
    if (call.table === 'pnl_inbound_order_reads' && call.operation === 'insert' && call.payload.ok
      && call.payload.requested_order_ids.includes('101')) return { data: null, error: { message: 'PRIVATE save failure' } };
  };
  const out = await h.post({ ...REFRESH, order_ids: [101, 102] });
  assert.deepEqual(out.results.map(row => row.ok), [false, true]); assert.equal(out.complete, false);
  assert.deepEqual(out.attempted_order_ids, ['101', '102']); assert.deepEqual(out.completed_order_ids, ['102']);
  assert(!JSON.stringify(out).includes('PRIVATE')); assert.equal(h.resolve()[0].usable_for_costing, false);
  const attempts = h.writes().filter(call => call.table === 'pnl_inbound_order_reads' && call.payload.requested_order_ids.includes('101'));
  assert.deepEqual(attempts.map(call => call.payload.ok), [true, false]); assert.equal(h.network().length, 2);
});

test('unrecordable partial failure aborts the batch explicitly without retrying or erasing earlier successful proof', async () => {
  const h = batchHarness([102, 101, 103]), originalFetch = h.state.warehouseFetch;
  h.state.warehouseFetch = async url => new URL(url).searchParams.get('order_ids') === '101'
    ? new Response('', { status: 503 }) : originalFetch(url);
  h.state.hook = call => {
    if (call.table === 'pnl_inbound_order_reads' && call.operation === 'insert' && call.payload.ok === false) {
      return { data: null, error: { message: 'failed marker' } };
    }
  };
  const out = await h.post({ ...REFRESH, order_ids: [102, 101, 103] }, 503);
  assert.match(out.error, /failure could not be recorded/); assert.equal(out.complete, undefined);
  assert.equal(h.network().length, 2); assert.equal(h.tables.pnl_inbound_order_reads.length, 1);
  assert.equal(h.resolve([102])[0].usable_for_costing, true);
});

test('later shared receipt changes invalidate earlier batch result without changing its saved snapshot', async () => {
  const h = batchHarness([101, 102]);
  h.state.warehouseFetch = async url => {
    const id = new URL(url).searchParams.get('order_ids'); h.state.now += 1000;
    const answer = warehouse(h.state.now);
    if (id === '102') {
      Object.assign(answer.logs[1], answer.logs[0], { id: 1002, out_order_id: 102, weight: 200 });
      answer.order_manifests[0].order_id = 102;
      answer.order_manifests[0].links = [{ link_id: 502, scan_in_id: 1002, receipt_id: 11 }];
    }
    return Response.json(answer);
  };
  const out = await h.post({ ...REFRESH, order_ids: [101, 102] });
  assert.equal(out.complete, false); assert.deepEqual(out.results.map(row => row.usable_for_costing), [false, true]);
  assert(out.results[0].flags.includes('order_receipt_evidence_changed'));
  assert.equal(out.orders[0].source_scanned_weight_lb, null); assert.equal(out.orders[0].usable_for_costing, false);
  assert.equal(out.results[0].order.usable_for_costing, true, 'Original manifest must not be rewritten');
  assert.deepEqual(out.results[0].order, h.tables.pnl_inbound_order_reads[0].orders[0]);
  assert.equal(out.results[0].generated_at, h.tables.pnl_inbound_order_reads[0].generated_at);
});

test('slow batch stops starting warehouse reads and records remaining orders as failures', async () => {
  const h = batchHarness([101, 102, 103]);
  h.state.warehouseFetch = async url => {
    const id = new URL(url).searchParams.get('order_ids'); h.state.now += 35000;
    return Response.json(orderWarehouse(id, h.state.now));
  };
  const out = await h.post({ ...REFRESH, order_ids: [101, 102, 103] });
  assert.equal(out.complete, false); assert.deepEqual(out.results.map(row => row.ok), [true, true, false]);
  assert.deepEqual(out.attempted_order_ids, ['101', '102']); assert.deepEqual(out.completed_order_ids, ['101', '102']);
  assert.equal(out.results[2].attempted, false);
  assert.match(out.results[2].error, /time limit.*not checked/); assert.equal(h.network().length, 2);
  assert.equal(h.resolve([103])[0].usable_for_costing, false);
});

test('actual identity helper rejects absent/bad/anonymous/inactive tokens before evidence or warehouse access', async () => {
  for (const [options, headers, status] of [[{}, { authorization: '' }, 401], [{}, { authorization: 'Bearer bad' }, 401],
    [{ authUser: { id: AUTH, is_anonymous: true } }, {}, 401], [{ authUser: { id: AUTH, deleted_at: '2026-01-01' } }, {}, 403],
    [{ profiles: [] }, {}, 403], [{ profiles: [{ profile_id: ACTOR }, { profile_id: OTHER }] }, {}, 403]]) {
    const h = harness(options); await h.post(h.request(REFRESH, headers), status); noEvidenceAccess(h);
  }
});
test('cross-origin and caller user_id spoofing fail actual authorization before any reporting access', async () => {
  for (const request of [h => h.request(REFRESH, { origin: 'https://foreign.invalid' }), h => h.request({ ...REFRESH, user_id: OTHER })]) {
    const h = harness(); await h.post(request(h), 403); noEvidenceAccess(h);
  }
});
test('every view switch and bill visibility gate denies before warehouse or evidence access', async () => {
  for (const permission of VIEW) {
    const h = harness(); h.deny(permission);
    if (permission === 'bills.view') h.deny('bills.manage');
    await h.post(REFRESH, 403); noEvidenceAccess(h);
  }
});
test('each refresh-only switch is required but does not block a permitted list', async () => {
  for (const permission of MANAGE) {
    const h = harness(); h.deny(permission);
    await h.post(REFRESH, 403); noEvidenceAccess(h);
    const result = await h.post(LIST); assert.equal(result.can_refresh, false); noWarehouseOrWrites(h);
  }
});
test('permission and history read failures fail closed, including superadmin permission read errors', async () => {
  for (const table of ['users', 'module_permissions', 'app_settings']) {
    const h = harness(); h.state.errors[table] = { code: '42P01', message: 'PRIVATE-DATABASE-DETAIL' };
    const out = await h.post(REFRESH, 503); assert(!out.error.includes('PRIVATE')); noEvidenceAccess(h);
  }
  const h = harness(); h.tables.users[0].role = 'super_admin'; h.state.errors.module_permissions = { message: 'failed' };
  await h.post(REFRESH, 503); noEvidenceAccess(h);
});
test('configuration and source mismatches never send a warehouse token', async () => {
  for (const [patch, body, status] of [
    [{ SUPABASE_SERVICE_ROLE_KEY: '' }, REFRESH, 503],
    [{ NEXTRADE_RECEIPTS_URL: 'https://foreign.invalid/receipts' }, REFRESH, 503],
    [{ NEXTRADE_RECEIPTS_ALLOW_LIVE: 'no' }, REFRESH, 503],
    [{}, { ...REFRESH, source: 'nextrade-staging' }, 409]
  ]) { const h = harness(); Object.assign(h.state.env, patch); await h.post(body, status); noEvidenceAccess(h); }
});
test('list scope applies trusted floor, source, main section, latest, superseded and test-order filters', async () => {
  const h = harness();
  h.tables.pl_warehouse_shipping.push(...[
    { order_id: '102', shipped_date: '2026-05-31' }, { order_id: '103', source: 'nextrade-staging' },
    { order_id: '104', section: 'obsolete' }, { order_id: '105', in_latest_feed: false },
    { order_id: '106', superseded: true }, { order_id: '107', flags: ['test_order_not_used'] },
    { order_id: '108', shipped_date: '2027-01-01' }, { order_id: '109', conflict: true }
  ].map(patch => shipping(patch)));
  const result = await h.post({ ...LIST, floor: null, userId: OTHER });
  assert.equal(result.from, FLOOR); assert.equal(result.history_floor, FLOOR);
  assert.deepEqual(result.orders.map(r => r.order_id), ['101', '109']); assert.equal(result.orders[1].eligible, false);
  for (const id of [102, 103, 104, 105, 106, 107, 108, 109, 999]) await h.post({ ...REFRESH, order_ids: [id] }, 404);
  noWarehouseOrWrites(h);
});
test('invalid periods and requested order IDs never fetch or write', async () => {
  for (const patch of [{ from: '2026-02-30' }, { to: '2025-01-01' }, { from: '2018-01-01' }, { to: '2040-01-01' }]) {
    const h = harness(); await h.post({ ...REFRESH, ...patch }, 400); noWarehouseOrWrites(h);
  }
  for (const order_ids of [[], [0], [101, '101'], ['release-101'], Array.from({ length: 101 }, (_, i) => i + 1)]) {
    const h = harness(); await h.post({ ...REFRESH, order_ids }, 400); noWarehouseOrWrites(h);
  }
});
test('missing proof/receipt/shipping tables stop refresh before network and return no partial rows', async () => {
  for (const table of ['pl_warehouse_shipping', 'pnl_inbound_order_reads', 'wc_receipt_versions']) {
    const h = harness(); seedProof(h); h.state.errors[table] = { code: '42P01', message: 'PRIVATE missing ' + table };
    const out = await h.post(REFRESH, 503); assert(!out.error.includes('PRIVATE')); assert(!out.orders); noWarehouseOrWrites(h);
  }
});
test('actual refresh persists only evidence, uses verified actor and configured source, and never changes shipping/accounting', async () => {
  const h = harness(), originalShipping = clone(h.tables.pl_warehouse_shipping);
  const out = await h.post({ ...REFRESH, actor_id: OTHER, userId: OTHER, floor: null, receipt_ids: [999] });
  assert.equal(out.complete, true); assert.equal(out.warehouse_read, true);
  assert.equal(h.network().length, 1);
  const read = h.tables.pnl_inbound_order_reads[0];
  assert.equal(read.actor_id, ACTOR); assert.equal(read.source, SOURCE); assert.deepEqual(read.requested_order_ids, ['101']);
  assert.equal(h.tables.wc_receipt_versions[0].data.logs.length, 2); assert.equal(h.tables.wc_receipt_seen.length, 1);
  assert.equal(h.tables.wc_fetch_runs[0].ok, true); assert.equal(h.resolve()[0].usable_for_costing, true);
  assert.deepEqual(h.tables.pl_warehouse_shipping, originalShipping);
  assert(h.writes().every(c => EVIDENCE.includes(c.table)));
  assert(h.calls.findIndex(c => c.kind === 'auth') < h.calls.findIndex(c => c.kind === 'warehouse'));
  assert(h.calls.findIndex(c => c.table === 'pl_warehouse_shipping') < h.calls.findIndex(c => c.kind === 'warehouse'));
});
test('warehouse mismatch/failure appends a failed read and blocks previous proof without receipt writes', async () => {
  for (const mode of ['wrong-source', 'http', 'throw', 'stale']) {
    const h = harness(); seedProof(h);
    h.state.warehouseFetch = async () => {
      if (mode === 'http') return new Response('', { status: 503 });
      if (mode === 'throw') throw new Error('PRIVATE-WAREHOUSE-TOKEN');
      return Response.json(warehouse(mode === 'stale' ? NOW - 300001 : NOW, mode === 'wrong-source' ? 'nextrade-staging' : SOURCE));
    };
    const out = await h.post(REFRESH, 503); assert(!out.error.includes('PRIVATE'));
    assert.equal(h.tables.pnl_inbound_order_reads.at(-1).ok, false);
    assert.equal(h.resolve()[0].usable_for_costing, false); assert(h.resolve()[0].flags.includes('latest_order_check_failed'));
    assert(h.writes().every(c => c.table === 'pnl_inbound_order_reads'));
  }
});
test('reverse-membership rejection cannot persist a usable proof', async () => {
  const h = harness(); h.state.answer = warehouse();
  Object.assign(h.state.answer.logs[1], { ...h.state.answer.logs[0], id: 1002, weight: 200 });
  const out = await h.post(REFRESH);
  assert.equal(out.complete, false); assert.equal(out.orders[0].usable_for_costing, false);
  assert.equal(h.resolve()[0].usable_for_costing, false);
});
test('later warehouse metadata changes create a new receipt version and invalidate old proofs', async () => {
  const h = harness(); seedProof(h);
  const old = clone(h.tables.pnl_inbound_order_reads);
  const answer = h.load('src/lib/profitability-inbound-order-feed.js').normaliseInboundOrderAnswer(warehouse(), { source: SOURCE }, [101], { now: NOW });
  answer.receipts[0].warehouse = { id: '2', name: 'Canada' };
  const shared = h.load('src/lib/weight-check-server.js');
  await shared.storeAnswer(h.db, 99, { ...answer, not_found_ids: [] });
  assert.equal(h.tables.wc_receipt_versions.at(-1).version_no, 2);
  assert.notEqual(h.tables.wc_receipt_versions[0].content_hash, h.tables.wc_receipt_versions.at(-1).content_hash);
  assert.equal(h.resolve()[0].usable_for_costing, false); assert.deepEqual(h.tables.pnl_inbound_order_reads, old);
});
test('receipt insertion and readback races append failure and never return confirmed evidence', async () => {
  for (const mode of ['insert-conflict', 'changed-readback']) {
    const h = harness(); let reads = 0;
    h.state.hook = call => {
      if (mode === 'insert-conflict' && call.table === 'wc_receipt_versions' && call.operation === 'insert') {
        return { data: null, error: { code: '23505', message: 'duplicate version' } };
      }
      if (mode === 'changed-readback' && call.table === 'wc_receipt_versions' && call.operation === 'select' && ++reads === 2) {
        const latest = clone(h.tables.wc_receipt_versions[0]); latest.version_no++; latest.content_hash = 'changed-concurrently';
        h.tables.wc_receipt_versions.push(latest);
      }
    };
    await h.post(REFRESH, 503); assert.equal(h.tables.pnl_inbound_order_reads.at(-1).ok, false);
    assert.equal(h.resolve()[0].usable_for_costing, false);
  }
});
test('proof insert and fetch-run completion errors record a newer failed read', async () => {
  for (const mode of ['proof', 'finish']) {
    const h = harness(); seedProof(h);
    h.state.hook = call => {
      if ((mode === 'proof' && call.table === 'pnl_inbound_order_reads' && call.payload?.ok === true)
        || (mode === 'finish' && call.table === 'wc_fetch_runs' && call.operation === 'update' && call.payload.ok === true)) {
        return { data: null, error: { message: 'synthetic save failure' } };
      }
    };
    await h.post(REFRESH, 503); assert.equal(h.tables.pnl_inbound_order_reads.at(-1).ok, false);
    assert.equal(h.resolve()[0].usable_for_costing, false);
  }
});
test('failure-marker persistence failure returns explicit unavailable, never success', async () => {
  const h = harness(); h.state.warehouseFetch = async () => new Response('', { status: 503 });
  h.state.errors['pnl_inbound_order_reads.insert'] = { message: 'failed marker' };
  const out = await h.post(REFRESH, 503); assert.match(out.error, /failure could not be recorded/);
  assert.equal(out.complete, undefined); assert.equal(out.read_id, undefined);
});
test('refresh DB errors do not leak database details into API responses or saved failure messages', async () => {
  const h = harness(); h.state.errors['wc_receipt_seen.insert'] = { message: 'PRIVATE-DB-DETAIL synthetic-service' };
  const out = await h.post(REFRESH, 503);
  assert(!JSON.stringify(out).includes('PRIVATE-DB-DETAIL'), 'Raw DB error escaped route');
  assert(!JSON.stringify(h.tables.pnl_inbound_order_reads).includes('PRIVATE-DB-DETAIL'), 'Raw DB error persisted for later readers');
});
test('latest failed read wins by ID regardless of input order, source, or older success', () => {
  const h = harness(); seedProof(h);
  h.tables.pnl_inbound_order_reads.push({ id: 2, source: SOURCE, requested_order_ids: ['101'], ok: false,
    started_at: new Date(NOW).toISOString(), created_at: new Date(NOW).toISOString(), orders: [], receipt_versions: [], error: 'failed' });
  h.tables.pnl_inbound_order_reads.unshift({ ...clone(h.tables.pnl_inbound_order_reads[0]), id: 999, source: 'nextrade-staging' });
  const result = h.resolve()[0]; assert.equal(result.read_id, 2); assert.equal(result.usable_for_costing, false);
  assert(result.flags.includes('latest_order_check_failed'));
});
test('overlapping completion histories are unusable, while truly sequential successful reads resolve', () => {
  const h = harness(), { read } = seedProof(h);
  const next = { ...clone(read), id: 2, started_at: new Date(NOW - 1500).toISOString(), created_at: new Date(NOW).toISOString() };
  h.tables.pnl_inbound_order_reads.push(next);
  assert(h.resolve()[0].flags.includes('overlapping_order_checks'));
  next.started_at = new Date(NOW - 500).toISOString();
  assert.equal(h.resolve()[0].usable_for_costing, true);
});
test('latest receipt versions, removals, incomplete reads and source/ID mismatches invalidate references', () => {
  for (const patch of [r => { r.version_no = 2; }, r => { r.content_hash = 'changed'; }, r => { r.state = 'removed'; },
    r => { r.data.read_complete = false; }, r => { r.data.source = 'nextrade-staging'; }, r => { r.data.id = '99'; }]) {
    const h = harness(), { versions } = seedProof(h); patch(versions[0]);
    assert.equal(h.resolve()[0].usable_for_costing, false);
  }
});
test('saved proof replay rechecks reverse membership instead of trusting a historic usable flag', () => {
  const h = harness(), { versions, read } = seedProof(h);
  const receipt = versions[0].data;
  Object.assign(receipt.logs[1], { ...receipt.logs[0], id: 1002, weight: 200 });
  versions[0].content_hash = h.load('src/lib/weight-check-server.js').receiptHash(receipt);
  read.receipt_versions[0].content_hash = versions[0].content_hash;
  assert.equal(h.resolve()[0].usable_for_costing, false, 'Persisted true flag bypassed reverse membership');
});
test('empty saved links/receipt references cannot certify a shipped order using only a true flag', () => {
  const h = harness(), { read } = seedProof(h); read.orders[0].links = []; read.orders[0].link_count = 0; read.receipt_versions = [];
  assert.equal(h.resolve()[0].usable_for_costing, false, 'Empty proof is vacuously accepted');
});
test('saved receipt data must still match its content hash, including warehouse metadata', () => {
  const h = harness(), { versions } = seedProof(h); versions[0].data.warehouse.name = 'Canada';
  assert.equal(h.resolve()[0].usable_for_costing, false, 'Changed warehouse metadata trusted under stale stored hash');
});
test('a shipping order changed since the saved proof cannot remain eligible for actual costs', async () => {
  const h = harness(); seedProof(h); h.tables.pl_warehouse_shipping[0].release_number = '1002-REASSIGNED';
  h.tables.pl_warehouse_shipping[0].status = 'loading';
  const out = await h.post(LIST);
  assert.equal(out.orders[0].evidence.usable_for_costing, false, 'Current shipping row was never reconciled with saved membership');
});

test('status, release and shipped date changes independently invalidate current cost evidence', async () => {
  for (const patch of [{ status: 'closed' }, { release_number: 'new-release' }, { shipped_date: '2026-06-25' }, { conflict: true }]) {
    const h = harness(); seedProof(h); Object.assign(h.tables.pl_warehouse_shipping[0], patch);
    const out = await h.post(LIST);
    assert.equal(out.orders[0].evidence.usable_for_costing, false);
    assert(out.orders[0].evidence.flags.includes('current_order_evidence_changed'));
    noWarehouseOrWrites(h);
  }
  const h = harness(); seedProof(h); h.tables.pl_warehouse_shipping[0].status = 'loading';
  assert.equal((await h.post(LIST)).orders[0].eligible, false);
  await h.post(REFRESH, 404); noWarehouseOrWrites(h);
});

test('stored proof replay retains full receipts and snapshot time without an implicit reuse TTL', async () => {
  const h = harness(), { read } = seedProof(h);
  h.state.now += 365 * 86400000;
  const before = clone(h.tables);
  const result = await h.server.loadStoredInboundOrderProofs(h.db, { source: SOURCE, orderIds: [101],
    receiptVersions: h.tables.wc_receipt_versions });
  assert.equal(result[0].usable_for_costing, true); assert.equal(result[0].as_of_snapshot, true);
  assert.equal(result[0].generated_at, read.generated_at); assert.deepEqual(h.tables, before);
  assert(!h.calls.some(call => call.table === 'wc_receipt_versions')); noWarehouseOrWrites(h);
});

test('replay rejects ambiguous, draft, incomplete and misattributed receipts even with recomputed hashes', () => {
  for (const change of [receipt => { receipt.is_draf = 1; }, receipt => { receipt.log_count = 3; },
    receipt => { receipt.logs[0].out_order_id = 999; },
    receipt => { receipt.logs[1].out_count = 2; receipt.logs[1].out_ambiguous = [{ order_id: 101 }, { order_id: 999 }]; },
    receipt => { receipt.logs[1].out_count = 1; delete receipt.logs[1].out_order_id; }]) {
    const h = harness(), { versions, read } = seedProof(h); change(versions[0].data);
    versions[0].content_hash = h.load('src/lib/weight-check-server.js').receiptHash(versions[0].data);
    read.receipt_versions[0].content_hash = versions[0].content_hash;
    assert.equal(h.resolve()[0].usable_for_costing, false);
  }
});

test('saved manifest fields, weights and requested scope must survive actual parser replay', () => {
  for (const change of [read => { read.orders[0].source_scanned_weight_lb = 999; },
    read => { read.orders[0].links[0].scan_in_weight_lb = 999; }, read => { read.orders[0].release_number = 'other'; },
    read => { read.orders[0].status = 'closed'; }, read => { read.orders[0].shipped_date = '2026-06-25'; },
    read => { read.requested_order_ids.push('101'); }, read => { read.orders[0].source = 'nextrade-staging'; }]) {
    const h = harness(), { read } = seedProof(h); change(read); assert.equal(h.resolve()[0].usable_for_costing, false);
  }
});

test('refresh readback rejects altered raw receipt data even under an unchanged claimed hash', async () => {
  const h = harness(); let reads = 0;
  h.state.hook = call => {
    if (call.table === 'wc_receipt_versions' && call.operation === 'select' && ++reads === 2) {
      h.tables.wc_receipt_versions[0].data.warehouse.name = 'Changed without hashing';
    }
  };
  await h.post(REFRESH, 503); assert.equal(h.tables.pnl_inbound_order_reads.at(-1).ok, false);
  assert.equal(h.resolve()[0].usable_for_costing, false);
});

test('thrown read/store/failure-marker errors stay private and cannot claim success', async () => {
  for (const target of ['pl_warehouse_shipping', 'wc_receipt_seen', 'pnl_inbound_order_reads']) {
    const h = harness();
    if (target === 'pnl_inbound_order_reads') h.state.warehouseFetch = async () => new Response('', { status: 503 });
    h.state.hook = call => {
      if (call.table === target && (target === 'pl_warehouse_shipping' || call.operation === 'insert')) throw new Error('PRIVATE secret');
    };
    const out = await h.post(REFRESH, 503);
    assert(!JSON.stringify(out).includes('PRIVATE')); assert(!JSON.stringify(h.tables).includes('PRIVATE'));
  }
});

test('order-read cap is aggregate across ID batches, including repeated rows, with no partial result', async () => {
  for (const perBatch of [10000, 10001]) {
    const h = harness(); let received = 0;
    h.state.hook = call => {
      if (call.table !== 'pnl_inbound_order_reads') return;
      const ids = call.filters.find(filter => filter[0] === 'overlaps')[2];
      const [start, end] = call.range;
      const data = Array.from({ length: Math.max(0, Math.min(end + 1, perBatch) - start) }, (_, i) => ({
        id: start + i + 1, source: SOURCE, requested_order_ids: ['1', '101'],
        ok: false, orders: [], receipt_versions: [], error: 'failed', created_at: new Date(NOW).toISOString() }));
      assert(ids.length <= 100); received += data.length; return { data, error: null };
    };
    const load = () => h.server.loadStoredInboundOrderProofs(h.db, { source: SOURCE,
      orderIds: Array.from({ length: 101 }, (_, i) => i + 1) });
    if (perBatch === 10000) assert.equal((await load()).length, 101);
    else await assert.rejects(load, error => error.status === 413 && /Order evidence exceeded/.test(error.message));
    assert.equal(received, perBatch === 10000 ? 20000 : 20001); noWarehouseOrWrites(h);
  }
});

test('receipt-version cap is aggregate across receipt batches, not reset for each 100 IDs', async () => {
  const h = harness(), { read } = seedProof(h);
  read.receipt_versions = Array.from({ length: 101 }, (_, i) => ({ receipt_id: String(i + 1), version_no: 1, content_hash: 'hash' }));
  let received = 0;
  h.state.hook = call => {
    if (call.table !== 'wc_receipt_versions') return;
    const [start, end] = call.range;
    const data = Array.from({ length: Math.max(0, Math.min(end + 1, 10001) - start) }, (_, i) => ({
      source: SOURCE, receipt_id: '1', version_no: start + i + 1, content_hash: 'hash', state: 'present', data: {} }));
    received += data.length; return { data, error: null };
  };
  await assert.rejects(() => h.server.loadStoredInboundOrderProofs(h.db, { source: SOURCE, orderIds: [101] }),
    error => error.status === 413 && /Receipt versions exceeded/.test(error.message));
  assert.equal(received, 20001); noWarehouseOrWrites(h);
});

test('supplied versions are bounded, missing versions fail closed, and loader scopes cannot duplicate across batches', async () => {
  const h = harness(); seedProof(h);
  await assert.rejects(() => h.server.loadStoredInboundOrderProofs(h.db, { source: SOURCE, orderIds: [101],
    receiptVersions: Array(20001).fill({}) }), error => error.status === 413);
  const result = await h.server.loadStoredInboundOrderProofs(h.db, { source: SOURCE, orderIds: [101], receiptVersions: [] });
  assert.equal(result[0].usable_for_costing, false);
  await assert.rejects(() => h.server.loadStoredInboundOrderProofs(h.db, { source: SOURCE,
    orderIds: [...Array.from({ length: 100 }, (_, i) => i + 1), 1] }), /repeat/);
  assert.deepEqual(await h.server.loadStoredInboundOrderProofs(h.db, { source: SOURCE, orderIds: [] }), []);
  noWarehouseOrWrites(h);
});
test('conflicting duplicate proof IDs fail closed independent of array order', () => {
  const h = harness(), { read } = seedProof(h);
  h.tables.pnl_inbound_order_reads.push({ ...clone(read), ok: false, orders: [], receipt_versions: [], error: 'conflicting ID' });
  const safe = () => { try { return h.resolve()[0].usable_for_costing === false; } catch { return true; } };
  assert(safe()); h.tables.pnl_inbound_order_reads.reverse(); assert(safe());
});
test('batched lists return all 251 permitted orders without fetching or exposing other reads', async () => {
  const h = harness(); h.tables.pl_warehouse_shipping = Array.from({ length: 251 }, (_, i) => shipping({ order_id: String(i + 1) }));
  const out = await h.post(LIST); assert.equal(out.orders.length, 251); noWarehouseOrWrites(h);
  assert(out.orders.every(row => row.evidence.flags.includes('order_membership_not_checked')));
  assert.deepEqual(h.calls.filter(c => c.table === 'pl_warehouse_shipping').map(c => c.range), [[0, 249], [250, 499]]);
});
test('second-page failure cannot return a partial order list', async () => {
  const h = harness(); h.tables.pl_warehouse_shipping = Array.from({ length: 251 }, (_, i) => shipping({ order_id: String(i + 1) }));
  h.state.hook = call => call.table === 'pl_warehouse_shipping' && call.range?.[0] === 250 ? { data: null, error: null } : undefined;
  const out = await h.post(LIST, 503); assert(!out.orders); noWarehouseOrWrites(h);
});

test('configured staging source is used consistently without caller-supplied source or actor authority', async () => {
  const h = harness(); h.state.env.NEXTRADE_RECEIPTS_URL = 'https://nextrade-staging.com/api/hub-feed/shipping';
  h.tables.pl_warehouse_shipping[0].source = 'nextrade-staging';
  h.state.answer = warehouse(NOW, 'nextrade-staging');
  const out = await h.post({ ...REFRESH, actor_id: OTHER });
  assert.equal(out.source, 'nextrade-staging'); assert.equal(out.complete, true);
  assert(h.tables.wc_receipt_versions.every(row => row.source === 'nextrade-staging' && row.data.source === 'nextrade-staging'));
  assert(h.tables.pnl_inbound_order_reads.every(row => row.source === 'nextrade-staging' && row.actor_id === ACTOR));
  const proofs = h.server.resolveInboundOrderEvidence({ reads: h.tables.pnl_inbound_order_reads,
    receiptVersions: h.tables.wc_receipt_versions, source: 'nextrade-staging', orderIds: [101] });
  assert.equal(proofs[0].usable_for_costing, true);
  assert.equal(h.resolve()[0].usable_for_costing, false, 'Staging proof cannot become live evidence');
});
test('a fresh successful read after a completed failed refresh recovers without rewriting history', async () => {
  const h = harness(); seedProof(h); h.state.warehouseFetch = async () => new Response('', { status: 503 });
  await h.post(REFRESH, 503);
  const failed = clone(h.tables.pnl_inbound_order_reads.at(-1));
  h.state.now += 1000; delete h.state.warehouseFetch;
  await h.post(REFRESH);
  assert.equal(h.resolve()[0].usable_for_costing, true);
  assert.deepEqual(h.tables.pnl_inbound_order_reads.find(row => row.id === failed.id), failed);
  assert.equal(h.tables.pnl_inbound_order_reads.length, 3);
});
test('simultaneous actual refresh helpers never silently accept last-writer-wins receipt evidence', async () => {
  const h = harness(); let arrived = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  h.state.warehouseFetch = async () => { if (++arrived === 2) release(); await gate; return Response.json(warehouse()); };
  const refresh = () => h.server.refreshInboundOrderEvidence(h.db, h.state.env, { source: SOURCE, userId: ACTOR, orderIds: [101] });
  const results = await Promise.allSettled([refresh(), refresh()]);
  assert.equal(arrived, 2); assert(results.some(result => result.status === 'fulfilled'));
  assert.equal(h.resolve()[0].usable_for_costing, false);
  assert(h.resolve()[0].flags.some(flag => ['latest_order_check_failed', 'overlapping_order_checks'].includes(flag)));
  assert(h.tables.pnl_inbound_order_reads.length >= 2); assert.deepEqual(h.violations, []);
});
test('malformed and oversized bodies are rejected before identity, database or warehouse work', async () => {
  for (const [body, status] of [['{', 400], ['null', 400], ['[]', 400], ['{"action":"delete"}', 400],
    [JSON.stringify({ action: 'refresh', padding: 'x'.repeat(128001) }), 413]]) {
    const h = harness(); const request = new Request(ORIGIN, { method: 'POST', body, headers: { origin: ORIGIN, 'content-type': 'application/json' } });
    await h.post(request, status); assert.deepEqual(h.calls, []);
  }
});

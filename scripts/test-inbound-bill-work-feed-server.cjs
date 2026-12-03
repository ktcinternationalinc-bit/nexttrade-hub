// Actual server, engine, receipt parser/hash and route dependencies; synthetic DB only.
// Run: D:/NODE.JS/node.exe scripts/test-inbound-bill-work-feed-server.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { transform } = require('sucrase');
const ROOT = path.resolve(__dirname, '..');
const SERVER = 'src/lib/inbound-bill-work-feed-server.js';
const ROUTE = 'src/app/api/work-feed/inbound-bills/route.js';
const SOURCE = 'nextrade-live', NOW = Date.parse('2026-12-03T14:00:00Z');
const ORIGIN = 'https://synthetic.invalid';
const ACTOR = '11111111-1111-4111-8111-111111111111';
const AUTH = '22222222-2222-4222-8222-222222222222';
const BILL = '33333333-3333-4333-8333-333333333333';
const LINE = '44444444-4444-4444-8444-444444444444';
const REQUIRED = ['accounting.clickbooks.access', 'pnl.view', 'pnl.view_margin', 'pnl.view_revenue',
  'accounting.view_totals', 'bills.weight_check.view', 'pnl.edit_costs', 'bills.manage', 'bills.weight_check.validate'];
const EVIDENCE = ['pnl_inbound_cost_versions', 'pnl_inbound_cost_parts', 'wc_receipt_versions'];
const clone = value => structuredClone(value), compiled = new Map();

function harness(options = {}) {
  const calls = [], violations = [], modules = new Map();
  const tables = { users: [{ id: ACTOR, role: 'staff' }],
    module_permissions: REQUIRED.map(module_name => ({ user_id: ACTOR, module_name, has_access: true })),
    app_settings: [{ key: 'accounting_visibility_window', value: { window: 'custom', customFrom: '2026-06-01' } }],
    expense_categories: [], company_categories: [], company_bill_links: [], wire_package_lines: [], recurring_bills: [],
    vendor_bills: [], vendor_bill_lines: [], pnl_inbound_cost_versions: [], pnl_inbound_cost_parts: [], wc_receipt_versions: [] };
  const state = { now: NOW, errors: {}, authUser: { id: AUTH }, profiles: [{ profile_id: ACTOR }],
    env: { NEXT_PUBLIC_SUPABASE_URL: ORIGIN, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-anon', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service',
      NEXTRADE_RECEIPTS_URL: 'https://nextradeindustries.com/api/hub-feed/receipts', NEXTRADE_RECEIPTS_TOKEN: 'synthetic-token', NEXTRADE_RECEIPTS_ALLOW_LIVE: 'yes' }, ...options };
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [state.now])); }
    static now() { return state.now; }
  }
  function forbidden(name) { violations.push(name); throw new Error('Forbidden: ' + name); }
  function query(table) {
    if (!Object.hasOwn(tables, table)) return forbidden('table ' + table);
    const call = { kind: 'query', table, filters: [], sorts: [] };
    let execution;
    function match(row, op, field, value) {
      if (op === 'eq') return row[field] === value;
      if (op === 'gte') return row[field] != null && row[field] >= value;
      if (op === 'in') return value.includes(row[field]);
      if (op === 'notIn') return row[field] != null && !value.includes(row[field]);
      if (op === 'ilike') return String(row[field] || '').toLowerCase().includes(value.replaceAll('%', '').toLowerCase());
      if (op === 'or') return value.split(',').some(part => {
        const [key, mode, ...rest] = part.split('.');
        if (mode === 'is' && rest.join('.') === 'null') return row[key] == null;
        if (mode === 'eq') return row[key] === rest.join('.');
        if (mode === 'ilike') return match(row, 'ilike', key, rest.join('.'));
        return forbidden('or filter ' + mode);
      });
      return forbidden('filter ' + op);
    }
    async function execute() {
      calls.push(call);
      if (state.hook) { const result = await state.hook(call, h); if (result !== undefined) return clone(result); }
      if (state.errors[table]) return { data: null, error: clone(state.errors[table]) };
      let rows = clone(tables[table].filter(row => call.filters.every(([op, field, value]) => match(row, op, field, value))));
      rows.sort((a, b) => {
        for (const [field, options] of call.sorts) {
          const result = a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0;
          if (result) return options?.ascending === false ? -result : result;
        }
        return 0;
      });
      if (call.range) rows = rows.slice(call.range[0], call.range[1] + 1);
      if (call.limit !== undefined) rows = rows.slice(0, call.limit);
      if (call.columns !== '*') rows = rows.map(row => Object.fromEntries(call.columns.split(',').map(field => field.trim()).map(field => [field, row[field]])));
      call.returned = rows.length;
      if (call.single) return { data: rows.length === 1 ? rows[0] : null, error: rows.length > 1 ? { message: 'duplicate' } : null };
      return { data: rows, error: null };
    }
    const q = { select(columns = '*') { call.columns = columns; return q; }, order(field, options) { call.sorts.push([field, options]); return q; },
      range(start, end) { call.range = [start, end]; return q; }, limit(value) { call.limit = value; return q; },
      maybeSingle() { call.single = true; return q; }, then(resolve, reject) { execution ||= execute(); return execution.then(resolve, reject); } };
    for (const op of ['eq', 'gte', 'in', 'ilike']) q[op] = (field, value) => { call.filters.push([op, field, clone(value)]); return q; };
    q.or = value => { call.filters.push(['or', null, value]); return q; };
    q.not = (field, op, value) => { assert.equal(op, 'in'); call.filters.push(['notIn', field, JSON.parse('[' + value.slice(1, -1) + ']')]); return q; };
    for (const op of ['insert', 'update', 'upsert', 'delete']) q[op] = () => forbidden(table + '.' + op);
    return q;
  }
  const db = { from: query, async rpc(name, args) {
    calls.push({ kind: 'rpc', name });
    if (name !== 'bank_visibility_profile_for_identity') return forbidden('rpc ' + name);
    assert.equal(args.p_auth_user_id, AUTH);
    return { data: clone(state.profiles), error: state.profileError || null };
  } };
  function createClient(url, key) {
    calls.push({ kind: 'client', key }); assert.equal(url, ORIGIN);
    if (key === 'synthetic-anon') return { auth: { async getUser(token) {
      calls.push({ kind: 'auth', token });
      return token === 'synthetic-bearer' ? { data: { user: clone(state.authUser) }, error: state.authError || null }
        : { data: { user: null }, error: { message: 'bad' } };
    } } };
    assert.equal(key, 'synthetic-service'); return db;
  }
  function load(file) {
    file = path.resolve(ROOT, file);
    assert(file.startsWith(path.join(ROOT, 'src') + path.sep));
    if (modules.has(file)) return modules.get(file).exports;
    if (!compiled.has(file)) compiled.set(file, transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'] }).code);
    const mod = { exports: {} }; modules.set(file, mod);
    function requireLocal(name) {
      if (name === 'crypto' || name === 'node:crypto') return crypto;
      if (name === '@supabase/supabase-js') return { createClient };
      if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name.endsWith('.js') ? name : name + '.js'));
      return forbidden('import ' + name);
    }
    new Function('require', 'module', 'exports', 'process', 'fetch', 'Date', compiled.get(file))(
      requireLocal, mod, mod.exports, { env: state.env }, () => forbidden('network'), Clock);
    return mod.exports;
  }
  const h = { state, tables, calls, violations, db, load,
    direct(extra = {}) { return load(SERVER).loadInboundBillWorkFeed(db, { source: SOURCE, userId: ACTOR, floor: null, payrollExcluded: false, ...extra }); },
    request(body = { action: 'list' }, headers = {}) { return new Request(ORIGIN + '/api/work-feed/inbound-bills', {
      method: 'POST', headers: { authorization: 'Bearer synthetic-bearer', origin: ORIGIN, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body) }); },
    async post(body = { action: 'list' }, status = 200) {
      const response = await load(ROUTE).POST(body instanceof Request ? body : h.request(body));
      const result = await response.json(); assert.equal(response.status, status, JSON.stringify(result));
      assert.equal(response.headers.get('cache-control'), 'private, no-store'); assert.deepEqual(violations, []);
      return result;
    },
    deny(permission) { tables.module_permissions = tables.module_permissions.filter(row => row.module_name !== permission);
      tables.module_permissions.push({ user_id: ACTOR, module_name: permission, has_access: false }); },
  };
  return h;
}

function seedReceipt(h, { id = '11', date = '2026-06-20', source = SOURCE, sold = true, extra = {} } = {}) {
  const log = { id: Number(id) * 100, scan_in_inventory_id: id, weight: 1000, is_scan_out: sold ? 1 : 0, out_count: sold ? 1 : 0 };
  if (sold) Object.assign(log, { out_order_id: 101, out_release_number: '1002-1159', out_status: 'shipped',
    out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0 });
  const raw = { ok: true, source, receipts: [{ id, receipt_date: date, is_draf: 0, log_count: 1, item_count: 0,
    reference_number: 'LOAD-' + id + '-ABC', warehouse: { id: '1', name: 'USA' }, ...extra }], logs: [log], items: [], truncated: false };
  const data = h.load('src/lib/weight-check-feed-server.js').normaliseAnswer(raw, { source }, 'ids', [id]).receipts[0];
  const version = { id: 'rv-' + id, source, receipt_id: id, version_no: 1, content_hash: h.load('src/lib/weight-check-server.js').receiptHash(data),
    state: 'present', data, fetched_at: new Date(NOW - 60000).toISOString() };
  h.tables.wc_receipt_versions.push(version); return version;
}
function seedBill(h, extra = {}, lineExtra = {}) {
  const business = h.load('src/lib/business-of.js').US_WAVE_BUSINESS_ID;
  const bill = { id: BILL, bill_number: 'SYNTHETIC-125', vendor_name: 'Synthetic carrier', bill_date: '2026-06-21',
    wave_business_id: business, bill_type: 'freight', shipment_direction: 'inbound', release_number: null,
    other_reference: 'LOAD-11-ABC', record_status: 'active', currency: 'USD', disputed: false, validation_status: 'validated', ...extra };
  const line = { id: LINE, bill_id: bill.id, line_kind: 'charge', description: 'Inbound trucking', qty: 1, unit: 'load', amount: 125, cost_amount: 125, ...lineExtra };
  h.tables.vendor_bills.push(bill); h.tables.vendor_bill_lines.push(line); return { bill, line };
}
function seedMapping(h, receipt, { bill, line }, { weight = 1000, cents = 12500, id = 'mapping-1' } = {}) {
  const lib = h.load('src/lib/profitability-inbound-evidence.js');
  const version = { id, bill_id: bill.id, bill_line_id: line.id, revision: 1, source: receipt.source,
    source_hash: 'synthetic-source-hash', source_total_cents: Math.round((line.cost_amount ?? line.amount) * 100), bill_snapshot: lib.inboundBillSnapshot(bill, line) };
  const part = { id: 'part-' + id, version_id: id, receipt_id: receipt.receipt_id, receipt_basis: lib.inboundReceiptBasis(receipt.data),
    receipt_hash: receipt.content_hash, amount_cents: cents, covered_weight_lb: weight, coverage_kind: weight === 1000 ? 'full_receipt' : 'partial_weight' };
  h.tables.pnl_inbound_cost_versions.push(version); h.tables.pnl_inbound_cost_parts.push(part); return { version, part };
}
function rehash(h, row) { row.content_hash = h.load('src/lib/weight-check-server.js').receiptHash(row.data); }
function noResolution(out) { assert.deepEqual(out.resolvable_receipt_keys, []); assert(out.tasks.every(row => row.state !== 'bill_missing')); }
module.exports = { harness, seedReceipt, seedBill, seedMapping, rehash, noResolution, ACTOR, AUTH, BILL, LINE, SOURCE, NOW, REQUIRED, EVIDENCE, ORIGIN };

if (require.main === module) {
  test('positive authorized reference makes one editor-targeted item, never actual coverage or missing', async () => {
    const h = harness(); seedReceipt(h); seedBill(h); const before = clone(h.tables), out = await h.direct();
    assert.equal(out.tasks.length, 1); assert.equal(out.tasks[0].state, 'bill_not_linked');
    assert.equal(out.tasks[0].key, 'inbound_bill_missing:nextrade-live:11');
    assert.deepEqual(out.tasks[0].target, { kind: 'inbound_cost_mapping', source: SOURCE, receipt_id: '11', candidate_bill_ids: [BILL] });
    assert.match(out.tasks[0].steps[0], /mapping editor/); assert(!out.tasks[0].steps.join(' ').includes('Bills opens'));
    assert.equal(out.coverage[0].remaining_estimate_weight_lb, 1000); assert.equal(out.coverage[0].remaining_estimate_cents, 2000);
    assert.equal(out.candidate_search_complete, false); noResolution(out); assert.deepEqual(h.tables, before); assert.deepEqual(h.violations, []);
  });
  test('empty, unmatched and pending candidates do not imply missing', async () => {
    for (const variant of ['empty', 'unmatched', 'pending']) {
      const h = harness(); seedReceipt(h);
      if (variant !== 'empty') seedBill(h, { other_reference: variant === 'unmatched' ? 'OTHER' : 'LOAD-11-ABC', validation_status: 'pending' });
      const out = await h.direct(); noResolution(out);
      if (variant === 'pending') assert.equal(out.tasks.length, 1);
      else { assert.equal(out.tasks.length, 0); assert.equal(out.skipped[0].reason, 'incomplete_candidate_search'); }
    }
  });
  test('candidate reader includes other_reference and full line descriptions, without exposing descriptions', async () => {
    const h = harness(); seedReceipt(h); seedBill(h, { other_reference: '' }, { description: 'Freight for LOAD-11-ABC / PRIVATE-NOTE' });
    const out = await h.direct(); assert.equal(out.tasks.length, 1); assert(!JSON.stringify(out).includes('PRIVATE-NOTE'));
    assert(h.calls.some(call => call.table === 'vendor_bills' && call.columns.includes('other_reference')));
    assert(h.calls.some(call => call.table === 'vendor_bill_lines' && call.columns.includes('description')));
  });
  test('reference substring collisions are not positive description evidence', async () => {
    const h = harness(); seedReceipt(h); seedBill(h, { other_reference: '' }, { description: 'LOAD-11-ABCD' });
    assert.equal((await h.direct()).tasks.length, 0);
  });
  test('full confirmed coverage emits only the exact same-source resolvable receipt key', async () => {
    const h = harness(), receipt = seedReceipt(h); seedMapping(h, receipt, seedBill(h)); const out = await h.direct();
    assert.deepEqual(out.resolvable_receipt_keys, [SOURCE + '|11']); assert.deepEqual(out.verified_receipt_keys, [SOURCE + '|11']);
    assert.equal(out.coverage[0].state, 'covered'); assert.equal(out.coverage[0].receipt_hash, receipt.content_hash);
    assert.equal(out.tasks.length, 0); assert.equal(out.skipped.length, 0);
  });
  test('full unreviewed coverage resolves only the coverage queue and retains Bills review state', async () => {
    const h = harness(), receipt = seedReceipt(h); seedMapping(h, receipt, seedBill(h, { validation_status: 'pending' }));
    const out = await h.direct(); assert.deepEqual(out.resolvable_receipt_keys, [SOURCE + '|11']);
    assert.equal(out.coverage[0].state, 'needs_review'); assert.equal(out.coverage[0].review_required, true); assert.equal(out.tasks.length, 0);
  });
  test('partial mapped coverage is not resolved or mislabelled as an unlinked bill', async () => {
    const h = harness(), receipt = seedReceipt(h); seedMapping(h, receipt, seedBill(h), { weight: 600, cents: 7500 });
    const out = await h.direct(); noResolution(out); assert.equal(out.tasks.length, 0); assert.equal(out.coverage[0].remaining_estimate_weight_lb, 400);
  });
  test('draft, incomplete, unknown, removed and raw hash mismatch receipts cannot resolve or generate tasks', async () => {
    for (const change of [r => { r.data.is_draf = 1; }, r => { delete r.data.is_draf; }, r => { r.data.read_complete = false; },
      r => { r.state = 'removed'; }, r => { r.data.log_count = 2; }, r => { r.data.logs[0].scan_in_inventory_id = '99'; },
      r => { r.data.warehouse.name = 'Changed without hashing'; }]) {
      const h = harness(), receipt = seedReceipt(h); seedMapping(h, receipt, seedBill(h)); change(receipt);
      const out = await h.direct(); noResolution(out); assert.equal(out.tasks.length, 0); assert.equal(out.skipped[0].state, 'cannot_assess');
    }
  });
  test('recomputed hashes cannot make incomplete weights, duplicate scans or draft receipts ready', async () => {
    for (const change of [r => { r.data.is_draf = 1; }, r => { r.data.logs[0].weight = null; },
      r => { r.data.logs.push(clone(r.data.logs[0])); r.data.log_count = 2; }]) {
      const h = harness(), receipt = seedReceipt(h); seedBill(h); change(receipt); rehash(h, receipt);
      const out = await h.direct(); noResolution(out); assert.equal(out.tasks.length, 0); assert.equal(out.coverage.length, 0);
    }
  });
  test('rejected/changed bill and receipt bases remain skipped instead of missing or resolved', async () => {
    for (const change of [(h, r, b) => { b.bill.disputed = true; }, (h, r, b) => { b.bill.record_status = 'void'; },
      (h, r, b) => { b.line.cost_amount = 999; }, (h, r) => { r.data.logs[0].weight = 900; rehash(h, r); }]) {
      const h = harness(), r = seedReceipt(h), b = seedBill(h); seedMapping(h, r, b); change(h, r, b);
      const out = await h.direct(); noResolution(out); assert.equal(out.skipped.length, 1); assert.equal(out.tasks.length, 0);
    }
  });
  test('unavailable mapped bills block apparent zero coverage without leaking their identity', async () => {
    const h = harness(), r = seedReceipt(h), b = seedBill(h, { bill_date: '2026-05-01', vendor_name: 'PRIVATE-CARRIER' });
    seedMapping(h, r, b); const out = await h.direct({ floor: '2026-06-01' });
    noResolution(out); assert.equal(out.skipped[0].reason, 'coverage_evidence_unavailable');
    assert(!JSON.stringify(out).includes(BILL)); assert(!JSON.stringify(out).includes('PRIVATE-CARRIER'));
  });
  test('historic sold stock is separate backfill; old unsold stock is not a daily task', async () => {
    const h = harness(); seedReceipt(h, { date: '2026-05-01' }); seedBill(h);
    seedReceipt(h, { id: '12', date: '2026-05-01', sold: false }); seedBill(h, { id: 'b2', other_reference: 'LOAD-12-ABC' }, { id: 'l2' });
    const out = await h.direct(); assert.equal(out.tasks.length, 0); assert.equal(out.backfill.length, 1); assert.equal(out.totals.loads, 0);
    assert.equal(out.backfill[0].key, 'inbound_bill_backfill:nextrade-live:11'); noResolution(out);
  });
  test('receipt history scope hides old IDs rather than exposing them as skipped or resolved', async () => {
    const h = harness(); seedReceipt(h, { date: '2026-05-01' }); seedBill(h);
    const out = await h.direct({ floor: '2026-06-01' }); assert.equal(out.backfill.length, 0); assert.equal(out.skipped.length, 0);
    assert.equal(out.coverage.length, 0); noResolution(out);
  });
  test('Canada and exempt 1001/1003 pounds never count as tasks or new resolution evidence', async () => {
    for (const mode of ['canada', '1001', '1003']) {
      const h = harness(), r = seedReceipt(h);
      if (mode === 'canada') r.data.warehouse.name = 'Canada'; else r.data.logs[0].out_release_number = mode + '-11';
      rehash(h, r); seedMapping(h, r, seedBill(h)); const out = await h.direct();
      assert.equal(out.tasks.length, 0); assert.equal(out.totals.weight_lb, 0); noResolution(out);
    }
  });
  test('latest global mapping source prevents resurrection of earlier live coverage', async () => {
    const h = harness(), r = seedReceipt(h), b = seedBill(h); const m = seedMapping(h, r, b);
    h.tables.pnl_inbound_cost_versions.push({ ...clone(m.version), id: 'new', revision: 2, source: 'nextrade-staging' });
    noResolution(await h.direct());
  });
  test('new receipt versions and conflicting same-version histories cannot certify old coverage', async () => {
    const h = harness(), r = seedReceipt(h); seedMapping(h, r, seedBill(h));
    h.tables.wc_receipt_versions.push({ ...clone(r), id: 'rv2', version_no: 2, state: 'removed' }); noResolution(await h.direct());
    h.tables.wc_receipt_versions.push({ ...clone(r), id: 'duplicate', content_hash: 'different' });
    await assert.rejects(() => h.direct(), /conflicts/);
  });
  test('stored-only snapshot is stable for unchanged evidence and scope changes its key', async () => {
    const h = harness(); seedReceipt(h); seedBill(h); const a = await h.direct(), b = await h.direct();
    assert.equal(a.snapshot.id, b.snapshot.id); assert.equal(a.snapshot.as_of_snapshot, true);
    assert.equal(a.warehouse_read, false); assert.equal(a.receipt_population, 'stored_receipts_only');
    assert.notEqual(a.scope.key, (await h.direct({ floor: '2026-06-01' })).scope.key);
    assert.notEqual(a.scope.key, (await h.direct({ payrollExcluded: true })).scope.key);
  });
  test('evidence changing between reads fails closed, including bill references and descriptions', async () => {
    for (const table of ['vendor_bills', 'vendor_bill_lines', 'pnl_inbound_cost_versions', 'wc_receipt_versions']) {
      const h = harness(); seedReceipt(h); seedBill(h); let seen = 0;
      h.state.hook = call => {
        if (call.table === table && ++seen === 2) {
          if (table === 'vendor_bills') h.tables[table][0].other_reference = 'CHANGED';
          if (table === 'vendor_bill_lines') h.tables[table][0].description = 'CHANGED';
          if (table === 'wc_receipt_versions') h.tables[table][0].data.reference_number = 'CHANGED';
          if (table === 'pnl_inbound_cost_versions') h.tables[table].push({ id: 'new', bill_line_id: LINE, revision: 1, source: SOURCE });
        }
      };
      await assert.rejects(() => h.direct(), /changed during/);
    }
  });
  test('empty SQL tables are probed and missing parts schema is not successful emptiness', async () => {
    const h = harness(); h.state.errors.pnl_inbound_cost_parts = { code: '42P01', message: 'PRIVATE' };
    await assert.rejects(() => h.direct(), error => error.setupNeeded === true && !error.message.includes('PRIVATE'));
  });
  test('20k row limit rejects overflows and never silently truncates a result', async () => {
    const h = harness(); let received = 0;
    h.state.hook = call => {
      if (call.table !== 'pnl_inbound_cost_versions') return;
      const [start, end] = call.range; const data = Array.from({ length: Math.min(end + 1, 20001) - start }, (_, i) => ({ id: start + i }));
      received += data.length; return { data, error: null };
    };
    await assert.rejects(() => h.direct(), error => error.status === 413); assert.equal(received, 20001);
  });
  test('candidate line cap is aggregate across bill batches', async () => {
    const h = harness(); for (let i = 0; i < 101; i++) seedBill(h, { id: 'b-' + i }, { id: 'l-' + i });
    let received = 0;
    h.state.hook = call => {
      if (call.table !== 'vendor_bill_lines') return;
      const [start, end] = call.range; const data = Array.from({ length: Math.max(0, Math.min(end + 1, 10001) - start) }, (_, i) => ({ id: start + i }));
      received += data.length; return { data, error: null };
    };
    await assert.rejects(() => h.direct(), error => error.status === 413); assert.equal(received, 20001);
  });
  test('candidate search includes paid/unreviewed bills and does not turn suggestions into approved allocations', async () => {
    const h = harness(); seedReceipt(h); seedBill(h, { payment_status: 'paid', validation_status: 'unreviewed' });
    const out = await h.direct(); assert.equal(out.tasks.length, 1); assert.equal(out.totals.not_linked, 1);
    assert.equal(out.totals.missing, 0); assert.equal(out.coverage[0].covered_weight_lb, 0); noResolution(out);
  });
  test('skipped receipts can never enter explicit resolutions alongside a different covered receipt', async () => {
    const h = harness(), a = seedReceipt(h), b = seedReceipt(h, { id: '12' });
    seedMapping(h, a, seedBill(h)); seedMapping(h, b, seedBill(h, { id: 'b2' }, { id: 'l2' }), { id: 'm2' });
    b.data.is_draf = 1; rehash(h, b);
    const out = await h.direct(); assert.deepEqual(out.resolvable_receipt_keys, [SOURCE + '|11']);
    assert(out.skipped.some(row => row.key === SOURCE + '|12'));
    assert(out.resolvable_receipt_keys.every(k => !out.skipped.some(row => row.key === k)));
  });
  test('a tiny uncovered amount is not rounded into resolved evidence', async () => {
    const h = harness(), r = seedReceipt(h); seedMapping(h, r, seedBill(h), { weight: 999.999999, cents: 12500 });
    const out = await h.direct(); noResolution(out); assert(out.coverage[0].remaining_estimate_weight_lb > 0);
  });
  test('missing candidate projection column returns setup-needed and no inferred absence', async () => {
    const h = harness(); seedReceipt(h);
    h.state.hook = call => call.table === 'vendor_bills' && call.columns.includes('other_reference')
      ? { data: null, error: { code: '42703', message: 'PRIVATE column detail' } } : undefined;
    await assert.rejects(() => h.direct(), error => error.setupNeeded === true && !error.message.includes('PRIVATE'));
  });
  test('second-page failure cannot return a partial candidate list', async () => {
    const h = harness(); seedReceipt(h);
    for (let i = 0; i < 251; i++) seedBill(h, { id: 'b' + i }, { id: 'l' + i });
    h.state.hook = call => call.table === 'vendor_bills' && call.range?.[0] === 250 ? { data: null, error: null } : undefined;
    await assert.rejects(() => h.direct(), /incomplete/);
  });
}

// Real route, match server, payroll query wrapper and pure costing with synthetic readers/RPC recorder.
// Report source loading and original invoice capture are fixture adapters; no network or real writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { transform } = require('sucrase');
require('sucrase/register');
require.extensions['.css'] = module => { module.exports = new Proxy({}, { get: (_, key) => String(key) }); };
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://synthetic.invalid';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'synthetic';
const pure = require('../src/lib/nextrade-exact-cost');
const { buildNexttradeProductCosts } = require('../src/lib/profitability-cash-source');
const { payrollFilteredDb } = require('../src/lib/payroll-bills');
const { orderStatus, orderInFilter, candidateForRanking } = require('../src/components/NextradeCostMatchPanel');
const { US_WAVE_BUSINESS_ID } = require('../src/lib/business-of');
const root = path.resolve(__dirname, '..');
const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ACTOR = U(99), INV = U(1), BILL = U(2), LINE = U(3), MATCH = U(4);
const NT = 'ab963999-2347-4d70-9c92-1795c39c6f21';
let passed = 0;

function harness(options = {}) {
  const state = { shared: false, hidden: false, manage: true, view: true, floor: null, ...options };
  const calls = { rpc: [], payroll: 0, source: 0 };
  const invoice = { id: INV, company_id: 'NEXTRADE_BOOKS', source_business_id: NT, source_hash: 'h1', source_key: 'wave:1',
    revision: 1, included: true, invoice_number: '1001-1581', invoice_date: '2026-06-10', customer: 'Synthetic customer',
    currency: 'USD', status: 'POSTED', subtotal: 1200, tax: 0, total: 1200,
    line_items: [{ position: 1, line_kind: 'product', product_code: 'ARPC', description: 'ARPC', quantity: 6000, unit: 'lb', amount: 1200 }] };
  const bill = { id: BILL, bill_number: '14353', vendor_name: 'Synthetic supplier', bill_date: '2026-06-08', currency: 'USD',
    record_status: 'active', validation_status: 'pending', disputed: false, wave_business_id: US_WAVE_BUSINESS_ID, ...state.bill };
  const line = { id: LINE, bill_id: BILL, line_kind: 'item', description: 'Cambridge PVC (LBS)', qty: 6000, unit: 'LBS', amount: 600, ...state.line };
  const match = { id: MATCH, company_id: 'NEXTRADE_BOOKS', nextrade_invoice_id: INV, invoice_source_hash: 'h1',
    line_position: 1, product_code: 'ARPC', sold_quantity: 6000, unit: 'lb', bill_id: BILL, bill_line_id: LINE,
    quantity: 6000, bill_line_qty: 6000, bill_line_unit: 'lb', bill_line_cost: 600, bill_line_description: 'Cambridge PVC (LBS)', state: 'active', ...state.match };
  const tables = { nextrade_sales_invoices: [invoice], nextrade_cost_matches: state.noMatch ? [] : [match],
    vendor_bills: [bill], vendor_bill_lines: [line], nextrade_cost_mappings: [], pl_group_names: [] };
  function query(table) {
    assert.ok(table in tables, `Unexpected table ${table}`);
    const filters = []; let single = false, span = null;
    const q = {
      select() { return q; }, order() { return q; },
      eq(k, v) { filters.push(row => row[k] === v); return q; },
      in(k, v) { filters.push(row => v.includes(row[k])); return q; },
      not(k, op, v) { assert.equal(op, 'in'); const values = JSON.parse('[' + v.slice(1, -1) + ']'); filters.push(row => !values.includes(row[k])); return q; },
      gte(k, v) { filters.push(row => row[k] >= v); return q; },
      or(expression) { assert.equal(expression, 'wave_business_id.is.null,wave_business_id.eq.' + US_WAVE_BUSINESS_ID);
        filters.push(row => !row.wave_business_id || row.wave_business_id === US_WAVE_BUSINESS_ID); return q; },
      lte(k, v) { filters.push(row => row[k] <= v); return q; },
      range(a, b) { span = [a, b]; return q; }, maybeSingle() { single = true; return q; },
      then(resolve, reject) { return Promise.resolve().then(() => {
        if (state.readError === table) return { data: null, error: state.dbError || { message: 'synthetic read error' } };
        let rows = structuredClone(tables[table]).filter(row => filters.every(fn => fn(row)));
        if (span) rows = rows.slice(span[0], span[1] + 1);
        return { data: single ? rows[0] || null : rows, error: null };
      }).then(resolve, reject); },
    };
    return q;
  }
  const db = { from: query, rpc: async (name, args) => {
    calls.rpc.push({ name, args }); return { data: { ...match, state: name.includes('remove') ? 'removed' : 'active' }, error: null };
  } };
  const scope = { isSuper: !!state.super, canSeeLines: true, pay: { ids: state.hidden ? { [BILL]: true } : {}, packages: {}, recurring: {} } };
  const ktcCells = state.shared ? [{ cost_sources: [{ bill_id: BILL, description: line.description }] }] : [];
  const mocks = {
    'next/server': { NextResponse: { json: (body, init) => new Response(JSON.stringify(body), { status: init.status, headers: init.headers }) } },
    '@supabase/supabase-js': { createClient: () => db },
    'verified-caller': { verifiedCaller: async () => ({ userId: ACTOR }) },
    'server-permissions': { loadUserPermissions: async () => ({ isSuperAdmin: !!state.super, role: 'staff', mp: {} }),
      userHasPermission: (_, key) => key === 'company.nextrade.manage' ? state.manage : state.view },
    'accounting-access': { acctAccess: () => ({ access: true }) },
    'visibility-window-server': { windowFloorFor: async () => ({ floor: state.floor }) },
    'payroll-bills': { payrollFilteredDb, payrollBillScope: async () => { calls.payroll++; return state.scopeError ? { error: 'failed' } : scope; } },
    'nextrade-invoice-evidence': { NEXTRADE_EVIDENCE_BUSINESS: NT,
      loadNextradeInvoicesForCosts: async (_, invoices) => ({ invoices, results: invoices.map(() => ({ applied: true })) }) },
    'profitability-cash-source': { loadCashProfitability: async scoped => {
      calls.source++; const result = await scoped.from('vendor_bill_lines').select('*').eq('id', LINE).maybeSingle();
      if (state.sourceError || result.error) throw Error('source read failed');
      assert.equal(!!result.data, !state.hidden || !!state.super, 'source reads must use the payroll-scoped client');
      return ktcCells;
    }, nexttradeKtcSourceKeys: cells => pure.ktcCostSourceKeys(cells) },
  };
  if (state.realSource) {
    delete mocks['profitability-cash-source'];
    tables.product_costs = [];
    const { nameKey } = require('../src/lib/profitability');
    mocks['profitability-load-server'] = {
      fetchAllRows: async build => { const r = await build(); if (r.error) throw Error('source failure'); return r.data; },
      loadProfitabilityInput: async scoped => {
        const bs = await scoped.from('vendor_bills').select('*'), ls = await scoped.from('vendor_bill_lines').select('*');
        return { input: { groups: [{ id: 'pvc', display_name: 'PVC', active: true }],
          groupNames: [{ group_id: 'pvc', source: 'invoice', name_key: nameKey('PVC') },
            { group_id: 'pvc', source: 'bill', name_key: nameKey(line.description) }],
          nameUnits: [{ name_key: nameKey('PVC'), unit: 'lb' }], bills: bs.data, billLines: ls.data,
          invoices: state.shared ? [{ id: 'ktc', invoice_date: '2026-06-10', release_number: '1001-1500', currency: 'USD' }] : [],
          items: [{ id: 'ktc-line', invoice_id: 'ktc', description: 'PVC', quantity: 100, unit_price: 1 }] } };
      },
    };
  }
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} }; cache.set(file, module);
    const code = transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'] }).code;
    const localRequire = name => {
      if (mocks[name]) return mocks[name];
      if (mocks[path.basename(name)]) return mocks[path.basename(name)];
      if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name + '.js'));
      return require(name);
    };
    new Function('require', 'module', 'exports', 'process', 'Buffer', code)(localRequire, module, module.exports,
      { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic.invalid', SUPABASE_SERVICE_ROLE_KEY: 'synthetic' } }, Buffer);
    return module.exports;
  }
  const { POST } = load(path.join(root, 'src/app/api/accounting/nextrade-cost-match/route.js'));
  const send = async body => {
    const response = await POST(new Request('https://synthetic.invalid/api/accounting/nextrade-cost-match', { method: 'POST', body: JSON.stringify(body) }));
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return { status: response.status, body: await response.json() };
  };
  const list = () => send({ action: 'list', from: '2026-06-01', to: '2026-06-30' });
  const save = extra => send({ action: 'match', invoice_id: INV, source_hash: 'h1', line_position: 1, bill_line_id: LINE, quantity: 6000, ...extra });
  const remove = extra => send({ action: 'remove', match_id: MATCH, reason: 'Wrong supplier line', ...extra });
  const report = () => buildNexttradeProductCosts([invoice], { bills: [bill], billLines: [line], groups: [], groupNames: [], nameUnits: [] }, [],
    { exactMatches: [match], ktcCells, billReviews: new Map([[BILL, bill.validation_status]]) })[0];
  return { state, calls, tables, list, save, remove, report };
}

async function test(name, fn) { await fn(); passed++; console.log('PASS ' + name); }
(async () => {
  await test('usable full match: list and report both cost 60000 cents; pending bill does not imply payment validation', async () => {
    const h = harness(); const r = await h.list(); assert.equal(r.status, 200);
    const line = r.body.orders[0].lines[0]; assert.equal(line.status, 'matched'); assert.equal(line.cost_cents, 60000);
    assert.equal(line.cost_cents, h.report().cost_cents); assert.equal(r.body.candidates[0].review_status, 'pending');
    assert.equal(h.calls.rpc.length, 0);
  });
  await test('shared KTC bill: quantity matched, cost blocked in both list and report; remains actionable', async () => {
    const h = harness({ shared: true }); const r = await h.list(); const order = r.body.orders[0], line = order.lines[0];
    assert.equal(line.quantity_status, 'matched'); assert.equal(line.status, 'blocked'); assert.equal(line.cost_cents, null);
    assert.equal(line.cost_blocked_reason, h.report().reason); assert.equal(line.matches[0].cents, null);
    assert.equal(orderStatus(order), 'blocked'); assert.equal(orderInFilter({ ...order, state: orderStatus(order) }, 'not_matched'), true);
    assert.equal(pure.rankCandidates({ unit: 'lb', release: order.release }, r.body.candidates.map(candidateForRanking)).length, 0);
    const save = await h.save(); assert.equal(save.status, 409); assert.equal(h.calls.rpc.length, 0);
  });
  for (const [name, change, reason] of [
    ['disputed bill', { bill: { disputed: true } }, /disputed/],
    ['voided bill', { bill: { record_status: 'voided' } }, /not active/],
    ['unit change', { line: { unit: 'YDS' } }, /Units differ/],
    ['description change', { line: { description: 'Cambridge Seconds (LBS)' } }, /line changed/],
    ['quantity change', { line: { qty: 7000 } }, /line changed/],
    ['line no longer product', { line: { line_kind: 'trucking' } }, /Only product/],
    ['invoice hash change', { match: { invoice_source_hash: 'old' } }, /invoice changed/],
  ]) await test(name + ': current authorized evidence is visible and blocked, not silently completed', async () => {
    const h = harness(change); const r = await h.list(); assert.equal(r.status, 200); const order = r.body.orders[0], line = order.lines[0];
    assert.equal(line.status, 'blocked'); assert.equal(line.cost_cents, null); assert.match(line.cost_blocked_reason, reason);
    assert.equal(line.matches[0].hidden, false); assert.equal(line.matches[0].bill_number, '14353');
    assert.equal(h.report().cost_cents, null); assert.ok(h.report().reason);
    assert.ok(orderInFilter({ ...order, state: orderStatus(order) }, 'not_matched'));
  });
  await test('amount-only change follows current bill once in list and report', async () => {
    const h = harness({ line: { amount: 700 } }); const r = await h.list(); const line = r.body.orders[0].lines[0];
    assert.equal(line.status, 'matched'); assert.equal(line.cost_cents, 70000); assert.equal(h.report().cost_cents, 70000);
    assert.equal(line.matches[0].bill_changed, 'amount');
  });
  for (const action of ['save', 'remove']) {
    await test(action + ': hidden payroll ID gets 404, no RPC, no cost or description leak', async () => {
      const h = harness({ hidden: true }); const r = await h[action](); assert.equal(r.status, 404);
      assert.equal(h.calls.payroll, 1); assert.equal(h.calls.rpc.length, 0);
      assert.doesNotMatch(JSON.stringify(r.body), /Cambridge|60000|Synthetic supplier/);
    });
    await test(action + ': scope failure fails closed before RPC', async () => {
      const h = harness({ scopeError: true }); const r = await h[action](); assert.equal(r.status, 503); assert.equal(h.calls.rpc.length, 0);
    });
    await test(action + ': read-only user cannot mutate', async () => {
      const h = harness({ manage: false }); const r = await h[action](); assert.equal(r.status, 403); assert.equal(h.calls.rpc.length, 0);
    });
    await test(action + ': super-admin retains authorized payroll access', async () => {
      const h = harness({ super: true, hidden: true }); const r = await h[action](); assert.equal(r.status, 200);
      assert.equal(h.calls.payroll, 1); assert.equal(h.calls.rpc.length, 1); assert.equal(h.calls.rpc[0].args.p.actor, ACTOR);
    });
    await test(action + ': history floor hides old bill target', async () => {
      const h = harness({ floor: '2026-06-09' }); const r = await h[action](); assert.equal(r.status, 404); assert.equal(h.calls.rpc.length, 0);
    });
    await test(action + ': failed bill lookup fails closed', async () => {
      const h = harness({ readError: 'vendor_bills' }); const r = await h[action](); assert.equal(r.status, 503); assert.equal(h.calls.rpc.length, 0);
    });
  }
  await test('hidden match remains reviewable but exposes no private bill evidence', async () => {
    const h = harness({ hidden: true }); const r = await h.list(); assert.equal(r.status, 200); const line = r.body.orders[0].lines[0];
    assert.equal(line.status, 'blocked'); assert.equal(line.matches[0].hidden, true); assert.equal(line.matches[0].description, null);
    assert.equal(line.matches[0].bill_number, null); assert.equal(r.body.candidates.length, 0);
  });
  await test('source-ownership read failure never reports a cost or saves', async () => {
    const h = harness({ sourceError: true }); assert.equal((await h.list()).status, 503); assert.equal((await h.save()).status, 503);
    assert.equal(h.calls.rpc.length, 0);
  });
  await test('permission or timeout errors naming the match table cannot masquerade as uninstalled SQL', async () => {
    for (const code of ['42501', '57014']) {
      const h = harness({ readError: 'nextrade_cost_matches', dbError: { code, message: 'nextrade_cost_matches read failed' } });
      assert.equal((await h.list()).status, 503); assert.equal(h.calls.rpc.length, 0);
    }
  });
  await test('only missing-table codes expose explicit uninstalled state', async () => {
    for (const code of ['42P01', 'PGRST205']) {
      const h = harness({ readError: 'nextrade_cost_matches', dbError: { code, message: 'nextrade_cost_matches missing' } });
      const result = await h.list(); assert.equal(result.status, 200); assert.equal(result.body.installed, false);
    }
  });
  await test('unrelated missing IDs are indistinguishable from hidden IDs', async () => {
    const h = harness(); assert.equal((await h.save({ bill_line_id: U(88) })).status, 404);
    assert.equal((await h.remove({ match_id: U(88) })).status, 404); assert.equal(h.calls.rpc.length, 0);
  });
  await test('view permission failure stops all reads/actions', async () => {
    const h = harness({ view: false }); assert.equal((await h.list()).status, 403); assert.equal(h.calls.payroll, 0); assert.equal(h.calls.rpc.length, 0);
  });
  await test('real report-source assembly detects a KTC purchase-pool claim without a mocked ownership set', async () => {
    const h = harness({ realSource: true, shared: true }); const r = await h.list(); assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.orders[0].lines[0].status, 'blocked'); assert.match(r.body.orders[0].lines[0].cost_blocked_reason, /shared KTC/);
    assert.equal((await h.save()).status, 409); assert.equal(h.calls.rpc.length, 0);
  });
  console.log(`${passed} server/route checks passed (synthetic only).`);
})().catch(error => { console.error(error); process.exitCode = 1; });

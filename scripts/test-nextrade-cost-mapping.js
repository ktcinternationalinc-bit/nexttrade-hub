// Synthetic API fixtures and disposable PostgreSQL only; no live credentials or writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
require('sucrase/register');
const server = require('../src/lib/nextrade-cost-mapping-server');
const { unitKey } = require('../src/lib/profitability');
const { prepareNextradeInvoiceEvidence } = require('../src/lib/nextrade-invoice-evidence');
const babel = require('next/dist/compiled/babel/core');
const actor = '11111111-1111-4111-8111-111111111111';
const group = '22222222-2222-4222-8222-222222222222';
const otherGroup = '33333333-3333-4333-8333-333333333333';
const company = 'NEXTRADE_BOOKS', business = 'ab963999-2347-4d70-9c92-1795c39c6f21';
const scope = { from: '2026-06-01', to: '2026-07-31' };
const save = { action: 'set', ...scope, product_code: 'AFOC', unit: 'lb', group_id: group, revision: 0 };
const mapping = extra => ({ company_id: company, product_code: 'AFOC', unit: 'lb', group_id: group, revision: 1, ...extra });
const invoice = extra => ({ id: '44444444-4444-4444-8444-444444444444', company_id: company, source_business_id: business, invoice_number: 'NT-1',
  source_key: 'wave:' + business + ':invoice:NT-1', source_hash: 'a'.repeat(64), revision: 1, customer: 'Original customer',
  status: 'POSTED', subtotal: 40, tax: 0, total: 40, invoice_date: '2026-06-10', currency: 'USD', included: true,
  line_items: [{ product_code: 'AFOC', line_kind: 'product', description: 'Original product description', unit: 'lbs', quantity: 20, amount: 40 }], ...extra });
function evidence(inv = invoice(), lines = [{ description: 'AFOC\nOriginal product description', quantity: 20, unit_price: 2, amount: 40, unit: 'lbs', line_kind: 'product' }]) {
  const observed = { ...inv, observed_url: 'https://next.waveapps.com/' + business + '/invoices/native-original', observed_date: '2026-12-01',
    source_kind: 'wave_rendered_table', original_table: { invoice_number: inv.invoice_number, wave_invoice_id: 'native-original',
      columns: ['description', 'quantity', 'unit_price', 'amount'], rows: lines.map(l => [l.description, l.quantity, l.unit_price, l.amount]) },
    lines: lines.map(l => ({ ...l, unit_provenance: l.unit ? { kind: 'user_confirmation', actor_id: actor, confirmed_date: '2026-12-01',
      statement: 'Confirmed original invoice unit', reference: 'Synthetic user confirmation' } : { kind: 'source_document' } })) };
  return { ...prepareNextradeInvoiceEvidence(inv, observed, { actor }), id: '55555555-5555-4555-8555-555555555555', evidence_hash: 'b'.repeat(64) };
}
let count = 0;
async function test(name, fn) { await fn(); count++; console.log('PASS ' + name); }
function fakeDb(tables = {}) {
  const calls = [], db = { calls, tables, fail: null, rpcResult: { data: { row: mapping() } },
    from(table) {
      calls.push(['from', table]);
      const filters = [], q = {};
      for (const method of ['select', 'eq', 'gte', 'lte', 'in', 'order']) q[method] = (...args) => {
        calls.push([method, ...args]);
        if (['eq', 'gte', 'lte', 'in'].includes(method)) filters.push([method, ...args]);
        return q;
      };
      q.range = async (start, end) => {
        calls.push(['range', start, end]);
        if (db.fail?.table === table && (db.fail.start === undefined || db.fail.start === start)) return { error: { message: 'synthetic failure' } };
        const data = (tables[table] || []).filter(row => filters.every(([m, k, v]) => m === 'eq' ? row[k] === v
          : m === 'gte' ? row[k] >= v : m === 'lte' ? row[k] <= v : v.includes(row[k])));
        return { data: data.slice(start, end + 1) };
      };
      return q;
    },
    async rpc(name, args) { calls.push(['rpc', name, args]); return db.rpcResult; },
  };
  return db;
}

async function helperTests() {
  await test('strict bounded request parsing rejects actions, foreign company and streamed oversize', async () => {
    const request = value => new Request('http://localhost/test', { method: 'POST', body: JSON.stringify(value) });
    for (const body of [null, [], { action: 'delete' }, { action: 'list', company_id: 'KTC' }]) await assert.rejects(() => server.readNextradeCostMappingRequest(request(body)), { status: 400 });
    await assert.rejects(() => server.readNextradeCostMappingRequest(request({ action: 'list', payload: 'x'.repeat(8192) })), { status: 413 });
    assert.equal((await server.readNextradeCostMappingRequest(request(save))).unit, 'lb');
  });
  await test('evidence distinguishes exact code plus original unit, selected counts and native currency', () => {
    const input = [invoice({ line_items: [...invoice().line_items, { product_code: 'AFOC', line_kind: 'product', unit: 'yards', quantity: 5, amount: 10, description: 'Yard version' },
      { product_code: 'afoc', line_kind: 'product', unit: 'lb', amount: 7 }, { description: 'AFOC', unit: 'lb', amount: 999 }] }),
    invoice({ id: 'two', included: false, currency: 'CAD' }), invoice({ id: 'three', line_items: [{ product_code: 'AFOC', line_kind: 'product', amount: 9 }] })];
    const before = structuredClone(input), products = server.nextradeProductEvidence(input, scope);
    const pounds = products.find(p => p.product_code === 'AFOC' && p.unit === 'lb');
    assert.equal(pounds.invoice_count, 2); assert.equal(pounds.included_invoice_count, 1);
    assert.deepEqual(pounds.revenue_cents, { USD: 4000, CAD: 4000 });
    assert.deepEqual(pounds.included_revenue_cents, { USD: 4000 });
    assert.deepEqual(pounds.units, ['lbs']);
    assert.deepEqual(pounds.description_examples, ['Original product description']);
    assert.equal(products.find(p => p.unit === 'yd').revenue_cents.USD, 1000);
    assert.equal(products.find(p => p.unit === null).revenue_cents.USD, 900);
    assert.equal(products.length, 4); assert.deepEqual(input, before);
  });
  await test('history, company, restricted evidence and missing money never leak or become zero', () => {
    const products = server.nextradeProductEvidence([invoice({ id: 'old', invoice_date: '2026-05-31' }), invoice({ id: 'foreign', company_id: 'KTC' }),
      invoice({ id: 'foreign-business', source_business_id: actor }), invoice({ id: 'payroll', line_items: [{ product_code: 'SECRET', unit: 'lb', amount: 900, payroll_restricted: true }] }),
      invoice({ line_items: [{ product_code: 'AFOC', line_kind: 'product', unit: 'lb', amount: null }] })], scope);
    assert.equal(products.length, 1); assert.equal(products[0].revenue_cents.USD, null);
    assert(!JSON.stringify(products).includes('SECRET'));
    assert.throws(() => server.nextradeProductEvidence([invoice(), invoice()], scope), { status: 503 });
  });
  await test('list clamps history and exposes only visible mappings and active group names, no rates', async () => {
    const db = fakeDb({ nextrade_sales_invoices: [invoice({ line_items: [{ description: 'Ledger revenue', amount: 40, quantity: null }] }), invoice({ id: 'old', invoice_date: '2026-05-01' })],
      nextrade_invoice_evidence: [evidence()],
      nextrade_cost_mappings: [mapping({ group_id: null }), mapping({ product_code: 'HIDDEN' })],
      pl_product_groups: [{ id: group, display_name: 'Active group', active: true }, { id: otherGroup, display_name: 'Inactive', active: false }] });
    const result = await server.listNextradeCostMappings(db, { from: '2026-01-01', to: scope.to }, '2026-06-01');
    assert.equal(result.from, '2026-06-01'); assert.equal(result.products.length, 1);
    assert.equal(result.products[0].mapping.group_id, null); assert.equal(result.products[0].mapping.revision, 1);
    assert.deepEqual(result.products[0].description_examples, ['AFOC\nOriginal product description']);
    assert.equal(result.evidence_scope.enriched_invoice_count, 1);
    assert.equal(result.groups.length, 1);
    assert(db.calls.some(c => c[0] === 'gte' && c[1] === 'invoice_date' && c[2] === '2026-06-01'));
    assert(!db.calls.some(c => c[0] === 'from' && /costs|payroll|vendor|accounting/.test(c[1])));
    assert(db.calls.some(c => c[0] === 'select' && c[1] === 'id,display_name'));
    assert.deepEqual(await server.listNextradeCostMappings(db, { from: '2026-01-01', to: '2026-02-01' }, '2026-06-01'),
      { from: '2026-06-01', to: '2026-02-01', products: [], groups: [] });
  });
  await test('bounded pagination fails closed on a later page and absent mapping storage', async () => {
    const db = fakeDb({ nextrade_sales_invoices: Array.from({ length: 201 }, (_, n) => invoice({ id: 'inv-' + n })) });
    db.fail = { table: 'nextrade_sales_invoices', start: 200 };
    await assert.rejects(() => server.listNextradeCostMappings(db, scope), { status: 503 });
    db.tables.nextrade_sales_invoices = [invoice()]; db.tables.nextrade_invoice_evidence = [evidence()];
    db.fail = { table: 'nextrade_cost_mappings' };
    await assert.rejects(() => server.listNextradeCostMappings(db, scope), { status: 503 });
    const empty = fakeDb(); assert.deepEqual(await server.loadNextradeCostMappings(empty, { productCodes: [] }), []);
    assert.equal(empty.calls.length, 0);
  });
  await test('same-name cost groups show existing product aliases instead of indistinguishable options', async () => {
    const db = fakeDb({ pl_product_groups: [
      { id: group, display_name: 'Grade A Seconds', active: true },
      { id: otherGroup, display_name: 'Grade A Seconds', active: true }],
      pl_group_names: [{ group_id: group, raw_name: 'AF2C', active: true },
        { group_id: otherGroup, raw_name: 'Different product', active: true }] });
    const result = await server.listNextradeCostMappings(db, scope);
    assert.deepEqual(result.groups.map(g => g.display_label), ['Grade A Seconds - AF2C', 'Grade A Seconds - Different product']);
  });
  await test('list uses nonempty originals, omits services, preserves unknown units and refuses stale enrichment', async () => {
    const inv = invoice({ line_items: [{ description: 'Ledger-only journal', quantity: null, amount: 40 }] });
    const observed = evidence(inv, [
      { description: 'AFOC\nPounds', quantity: 10, unit_price: 2, amount: 20, unit: 'lb', line_kind: 'product' },
      { description: 'AFOC\nYards', quantity: 5, unit_price: 2, amount: 10, unit: 'yard', line_kind: 'product' },
      { description: 'ARPC\nUnknown unit', quantity: 2, unit_price: 2, amount: 4, unit: null, line_kind: 'product' },
      { description: 'Service charge', quantity: 1, unit_price: 6, amount: 6, unit: null, line_kind: 'service' }]);
    const db = fakeDb({ nextrade_sales_invoices: [inv], nextrade_invoice_evidence: [observed] });
    const result = await server.listNextradeCostMappings(db, scope);
    assert.equal(result.products.length, 3);
    assert.deepEqual(result.products.filter(p => p.product_code === 'AFOC').map(p => p.unit).sort(), ['lb', 'yd']);
    assert.equal(result.products.find(p => p.product_code === 'ARPC').unit, null);
    assert(result.products.every(p => p.mapping === null));
    db.tables.nextrade_invoice_evidence[0] = { ...observed, invoice_source_hash: 'c'.repeat(64) };
    const stale = await server.listNextradeCostMappings(db, scope);
    assert.deepEqual(stale.products, []); assert.equal(stale.evidence_scope.unresolved_invoice_count, 1);
    db.fail = { table: 'nextrade_invoice_evidence' };
    await assert.rejects(() => server.listNextradeCostMappings(db, scope), { status: 503 });
  });
  await test('mapping input rejects guessed units/prototypes and forwards atomic history-scoped CAS', async () => {
    const db = fakeDb();
    for (const patch of [{ unit: null }, { unit: 'yards' }, { product_code: '__proto__' }, { revision: -1 }, { group_id: undefined }]) {
      await assert.rejects(() => server.setNextradeCostMapping(db, { ...save, ...patch }, actor), { status: 400 });
    }
    const result = await server.setNextradeCostMapping(db, save, actor, '2026-06-05');
    assert.equal(result.row.revision, 1);
    const rpc = db.calls.find(c => c[0] === 'rpc');
    assert.equal(rpc[1], 'hub_set_nextrade_cost_mapping'); assert.equal(rpc[2].p.floor, '2026-06-05'); assert.equal(rpc[2].p.from, '2026-06-05');
    for (const [message, status] of [['NT_MAPPING_CONFLICT', 409], ['NT_MAPPING_EVIDENCE', 403], ['NT_MAPPING_GROUP', 400], ['missing table', 503]]) {
      db.rpcResult = { error: { message } }; await assert.rejects(() => server.setNextradeCostMapping(db, save, actor), { status });
    }
    db.rpcResult = { data: { row: mapping({ revision: 2 }) } };
    await assert.rejects(() => server.setNextradeCostMapping(db, save, actor), { status: 503 });
  });
}

async function routeTests() {
  const code = babel.transformSync(fs.readFileSync(path.join(__dirname, '../src/app/api/accounting/nextrade-cost-mapping/route.js'), 'utf8'), {
    babelrc: false, configFile: false, plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')],
  }).code;
  const keys = ['accounting.clickbooks.access', 'company.nextrade.view', 'company.nextrade.manage', 'pnl.view', 'pnl.view_margin',
    'pnl.view_revenue', 'accounting.view_totals', 'accounting.view_invoicing', 'accounting.change_dates'];
  const grants = Object.fromEntries(keys.map(k => [k, true]));
  let ctx = { mp: { ...grants } }, caller = { userId: actor }, window = { floor: null };
  const db = fakeDb({ nextrade_sales_invoices: [invoice()], nextrade_invoice_evidence: [evidence()] });
  const dependencies = {
    'next/server': { NextResponse: { json: (data, opts) => Response.json(data, opts) } },
    '@supabase/supabase-js': { createClient: () => db },
    '../../../../lib/verified-caller': { verifiedCaller: async () => caller },
    '../../../../lib/server-permissions': { loadUserPermissions: async () => ctx, userHasPermission: (c, k) => c.isSuperAdmin || c.mp?.[k] === true },
    '../../../../lib/accounting-access': require('../src/lib/accounting-access'),
    '../../../../lib/visibility-window-server': { windowFloorFor: async () => window },
    '../../../../lib/nextrade-cost-mapping-server': server,
    // NT typed line costs (Max 4 Dec) — the route's new line_cost action; its own checks are in test-nextrade-line-costs.js.
    '../../../../lib/nextrade-line-costs-server': require('../src/lib/nextrade-line-costs-server'),
  };
  const route = {}; new Function('require', 'exports', code)(name => dependencies[name] || require(name), route);
  const old = [process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY];
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://synthetic.invalid'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic';
  const post = async (body, status = 200) => {
    const result = await route.POST(new Request('http://localhost/test', { method: 'POST', body: JSON.stringify(body) }));
    const data = await result.json(); assert.equal(result.status, status, JSON.stringify(data));
    assert.equal(result.headers.get('cache-control'), 'private, no-store'); return data;
  };
  try {
    await test('route verifies caller and every financial/company gate before evidence access', async () => {
      caller = { error: 'Unauthorized', status: 401 }; await post({ action: 'list', ...scope }, 401); caller = { userId: actor };
      ctx = { readError: true }; await post({ action: 'list', ...scope }, 503);
      for (const key of keys.filter(k => !['company.nextrade.manage', 'accounting.change_dates'].includes(k))) {
        ctx = { mp: { ...grants, [key]: false } }; await post({ action: 'list', ...scope }, 403);
      }
      assert.equal(db.calls.length, 0);
    });
    await test('view-only can list but cannot save; history failure blocks reads and writes', async () => {
      ctx = { mp: { ...grants, 'company.nextrade.manage': false } };
      assert.equal((await post({ action: 'list', ...scope })).can_manage, false);
      await post(save, 403);
      ctx = { mp: { ...grants } }; window = { error: true };
      db.calls.length = 0; await post({ action: 'list', ...scope }, 503); await post(save, 503); assert.equal(db.calls.length, 0);
    });
    await test('route applies history to list and atomic save; super-admin retains unrestricted scope', async () => {
      window = { floor: '2026-06-15' };
      assert.equal((await post({ action: 'list', ...scope })).products.length, 0);
      await post(save); assert.equal(db.calls.findLast(c => c[0] === 'rpc')[2].p.floor, '2026-06-15');
      ctx = { isSuperAdmin: true }; window = { floor: null };
      assert.equal((await post({ action: 'list', ...scope })).products.length, 1);
    });
  } finally {
    ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'].forEach((k, n) => { if (old[n] === undefined) delete process.env[k]; else process.env[k] = old[n]; });
  }
}

async function sqlTests() {
  let PGlite;
  try { ({ PGlite } = require('@electric-sql/pglite')); }
  catch { ({ PGlite } = createRequire(path.resolve(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'))('@electric-sql/pglite')); }
  const db = new PGlite();
  const query = async (sql, params = []) => (await db.query(sql, params)).rows;
  const set = async (extra = {}) => (await query('select public.hub_set_nextrade_cost_mapping($1::jsonb) result',
    [JSON.stringify({ ...save, actor, company_id: company, floor: null, ...extra })]))[0].result.row;
  const snapshot = async () => ({ maps: await query('select * from public.nextrade_cost_mappings order by product_code,unit'),
    events: await query('select * from public.nextrade_cost_mapping_events order by product_code,unit,revision') });
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role;
      create table public.pl_product_groups(id uuid primary key,display_name text,active boolean);
      create table public.nextrade_sales_invoices(id uuid primary key,company_id text,source_business_id uuid,invoice_date date,included boolean,line_items jsonb,
        source_key text,source_hash text,invoice_number text,customer text,currency text,subtotal numeric,tax numeric,total numeric,status text,revision integer);
      create table public.nextrade_invoice_evidence(invoice_id uuid,company_id text,source_business_id uuid,invoice_source_hash text,
        source_key text,invoice_number text,invoice_date date,customer text,currency text,subtotal numeric,tax numeric,total numeric,lines jsonb);
      create table public.accounting_invoices(id int,marker text); insert into public.accounting_invoices values(1,'unchanged');
      create function public.nextrade_cost_unit_projection(public.nextrade_invoice_evidence) returns jsonb language sql as 'select null::jsonb';
      grant select on public.pl_product_groups,public.nextrade_sales_invoices,public.nextrade_invoice_evidence to service_role;
      insert into public.pl_product_groups values('${group}','Pounds group',true),('${otherGroup}','Yards group',true);`);
    const original = invoice({ subtotal: 64, total: 64, line_items: [{ description: 'Ledger income', amount: 64, quantity: null }] });
    const observed = evidence(original, [
      { description: 'AFOC\nPounds product', quantity: 20, unit_price: 2, amount: 40, unit: 'lbs', line_kind: 'product' },
      { description: 'AFOC\nYards product', quantity: 8, unit_price: 3, amount: 24, unit: 'yard', line_kind: 'product' }]);
    await query('insert into public.nextrade_sales_invoices select * from jsonb_populate_record(null::public.nextrade_sales_invoices,$1::jsonb)', [JSON.stringify(original)]);
    await query('insert into public.nextrade_invoice_evidence select * from jsonb_populate_record(null::public.nextrade_invoice_evidence,$1::jsonb)', [JSON.stringify(observed)]);
    const beforeInvoices = await query('select * from public.nextrade_sales_invoices');
    const sql = fs.readFileSync(path.join(__dirname, '../sql/nextrade-cost-mapping.sql'), 'utf8');
    await test('additive SQL installs and replays in disposable PostgreSQL', async () => { await db.exec(sql); await db.exec(sql); });
    await db.exec('set role service_role');
    await test('SQL unit normalization matches canonical explicit units, never infers description', async () => {
      for (const unit of ['lbs', 'pounds', 'kg', 'kilogrammes', 'metric tonnes', 'yards', 'linear meters', 'BOX', '', null]) {
        assert.equal((await query('select public.nextrade_cost_mapping_unit($1) unit', [unit]))[0].unit, unitKey(unit) || null);
      }
    });
    await test('atomic CAS and separate lb/yd mappings retain audit and explicit clearing revisions', async () => {
      await assert.rejects(() => set({ revision: 1 }), /NT_MAPPING_CONFLICT/);
      assert.equal((await set()).revision, 1);
      const yards = await set({ unit: 'yd', group_id: otherGroup }); assert.equal(yards.revision, 1);
      await assert.rejects(() => set(), /NT_MAPPING_CONFLICT/);
      const cleared = await set({ revision: 1, group_id: null }); assert.equal(cleared.group_id, null); assert.equal(cleared.revision, 2);
      const state = await snapshot(); assert.equal(state.maps.length, 2); assert.equal(state.events.length, 3);
      const audit = state.events.filter(e => e.unit === 'lb');
      assert.equal(audit[0].before_row, null); assert.equal(audit[1].before_row.group_id, group);
      assert.equal(audit[1].after_row.group_id, null); assert.equal(audit[1].actor_id, actor);
    });
    await test('SQL rejects stale/foreign/prototype/unknown-unit and unauthorized-history changes atomically', async () => {
      const before = await snapshot();
      for (const patch of [{ company_id: 'KTC' }, { product_code: '__proto__' }, { unit: 'yard' }, { revision: '2' }, { floor: undefined }, { group_id: undefined }]) {
        await assert.rejects(() => set({ revision: 2, ...patch }), /NT_MAPPING_INVALID/);
      }
      for (const patch of [{ floor: '2026-06-11' }, { from: '2026-07-01' }, { product_code: 'afoc' }, { unit: 'kg' }, { product_code: 'PRIVATE' }]) {
        await assert.rejects(() => set({ revision: 2, ...patch }), /NT_MAPPING_EVIDENCE/);
      }
      await assert.rejects(() => set({ revision: 1 }), /NT_MAPPING_CONFLICT/);
      await assert.rejects(() => set({ revision: 2, group_id: actor }), /NT_MAPPING_GROUP/);
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(await query('select * from public.nextrade_sales_invoices'), beforeInvoices);
    });
    await test('audit insert failure rolls back mapping update; source selections remain unchanged', async () => {
      await db.exec('reset role; revoke insert on public.nextrade_cost_mapping_events from service_role; set role service_role');
      const before = await snapshot(); await assert.rejects(() => set({ revision: 2 }), /permission denied/);
      assert.deepEqual(await snapshot(), before);
      await db.exec('reset role; grant insert on public.nextrade_cost_mapping_events to service_role; set role service_role');
      assert.deepEqual(await query('select * from public.nextrade_sales_invoices'), beforeInvoices);
    });
    await test('atomic save rejects deselection, changed import hash, inactive group and service evidence', async () => {
      const before = await snapshot();
      for (const statement of [
        'update public.nextrade_sales_invoices set included=false',
        "update public.nextrade_sales_invoices set source_hash=repeat('c',64)",
        "update public.nextrade_sales_invoices set status='VOID'",
        "update public.nextrade_invoice_evidence set lines=jsonb_set(lines,'{0,line_kind}','\"service\"'::jsonb)",
        `update public.pl_product_groups set active=false where id='${group}'`,
      ]) {
        await db.exec('reset role; begin');
        await db.exec(statement); await db.exec('set local role service_role');
        await assert.rejects(() => set({ revision: 2 }), /NT_MAPPING_EVIDENCE|NT_MAPPING_GROUP/);
        await db.exec('rollback; set role service_role');
        assert.deepEqual(await snapshot(), before);
      }
      assert.deepEqual(await query('select * from public.nextrade_sales_invoices'), beforeInvoices);
    });
    await test('service-only RLS/privileges prohibit anon/auth access and service deletes or source writes', async () => {
      await assert.rejects(() => db.exec('delete from public.nextrade_cost_mappings'), /permission denied/);
      await assert.rejects(() => db.exec('update public.nextrade_sales_invoices set included=false'), /permission denied/);
      await assert.rejects(() => db.exec("update public.pl_product_groups set display_name='changed'"), /permission denied/);
      for (const role of ['anon', 'authenticated']) {
        await db.exec('reset role; set role ' + role);
        await assert.rejects(() => db.exec('select * from public.nextrade_cost_mappings'), /permission denied/);
        await assert.rejects(() => set(), /permission denied/);
      }
      await db.exec('reset role');
      assert((await query("select relrowsecurity from pg_class where relname in ('nextrade_cost_mappings','nextrade_cost_mapping_events')")).every(r => r.relrowsecurity));
      assert.deepEqual(await query('select * from public.accounting_invoices'), [{ id: 1, marker: 'unchanged' }]);
    });
  } finally { await db.close(); }
}

(async () => { await helperTests(); await routeTests(); await sqlTests(); console.log(`\n${count} NextTrade cost-mapping tests passed; disposable local fixtures only.`); })()
  .catch(e => { console.error(e); process.exitCode = 1; });

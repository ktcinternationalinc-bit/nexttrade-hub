// NextTrade typed line costs (Max 4 Dec 2026). Synthetic fixtures + a disposable PGlite database only; no live reads or writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('sucrase/register');
const lib = require('../src/lib/nextrade-line-costs');
const server = require('../src/lib/nextrade-line-costs-server');
const { buildNexttradeProductCosts } = require('../src/lib/profitability-cash-source');

let count = 0;
async function test(name, fn) { await fn(); count++; console.log('PASS ' + name); }
const actor = '11111111-1111-4111-8111-111111111111';
const INV = id => id.padEnd(8, '0') + '-0000-4000-8000-000000000000';

async function pureTests() {
  await test('keys: product code first, else the first description line; same rule as the SQL name key', () => {
    assert.equal(lib.ntLineKey({ product_code: 'AFOT', description: 'AFOT\n\nOBSOLETE PVC LEATHER' }), 'afot');
    assert.equal(lib.ntLineKey({ description: 'Rolls Rewinding\n\nRewinding to 30 yards roll' }), 'rolls rewinding');
    assert.equal(lib.ntLineKey({ description: '  Freight   Cost ' }), 'freight cost');
    assert.equal(lib.ntLineUnit(null), 'each'); assert.equal(lib.ntLineUnit('lb'), 'lb'); assert.equal(lib.ntLineUnit('bags'), 'each');
  });
  const rows = [
    { id: 'r1', invoice_id: 'A', line_index: 1, line_key: 'rolls rewinding', unit: 'each', cost_per_unit: 0.1, created_at: '2026-12-04T10:00:00Z', invoice_number: '1001-1589', invoice_date: '2026-09-04' },
    { id: 'r2', invoice_id: 'A', line_index: 1, line_key: 'rolls rewinding', unit: 'each', cost_per_unit: 0.12, created_at: '2026-12-04T11:00:00Z', invoice_number: '1001-1589', invoice_date: '2026-09-04' },
    { id: 'r3', invoice_id: 'B', line_index: 2, line_key: 'freight cost', unit: 'each', cost_per_unit: 563, created_at: '2026-12-04T11:00:00Z', invoice_number: '1001-1641', invoice_date: '2026-09-25' },
    { id: 'r4', invoice_id: 'B', line_index: 2, line_key: 'freight cost', unit: 'each', cost_per_unit: null, created_at: '2026-12-04T12:00:00Z', invoice_number: '1001-1641', invoice_date: '2026-09-25' }];
  const index = lib.indexNtLineCosts(rows);
  await test('this line: the newest typed cost wins; a cleared entry means nothing typed', () => {
    assert.deepEqual(pick(index, 'A', 1, 'rolls rewinding', '2026-09-04'), { kind: 'line', rate: 0.12, id: 'r2' });
    assert.equal(pick(index, 'B', 2, 'freight cost', '2026-09-25'), null, 'cleared freight falls back to nothing (no other freight typed)');
    assert.equal(lib.ntLineLatestId(index, 'B', 2), 'r4'); assert.equal(lib.ntLineLatestId(index, 'C', 0), null);
  });
  await test('last typed: same name + unit from an invoice dated on or before this one; a later invoice never changes an earlier month', () => {
    assert.deepEqual(pick(index, 'C', 0, 'rolls rewinding', '2026-10-01'), { kind: 'last', rate: 0.12, id: 'r2' });
    assert.equal(pick(index, 'C', 0, 'rolls rewinding', '2026-08-31'), null);
    assert.equal(pick(index, 'C', 0, 'rolls rewinding', '2026-10-01', 'lb'), null, 'unit must match');
    const last = lib.pickNtLineCost(index, { invoice_id: 'C', line_index: 0, key: 'rolls rewinding', unit: 'each', invoice_date: '2026-10-01' });
    assert.equal(last.from_invoice, '1001-1589'); assert.equal(last.from_date, '2026-09-04');
  });
  await test('a line whose name changed since it was typed does not use its old cost', () => {
    assert.equal(pick(index, 'A', 1, 'freight cost', '2026-09-04'), null);
  });
  await test('window: a rate typed on an invoice before the floor is used, but its invoice is not named', () => {
    const hidden = lib.pickNtLineCost(index, { invoice_id: 'C', line_index: 0, key: 'rolls rewinding', unit: 'each', invoice_date: '2026-10-01', floor: '2026-10-01' });
    assert.equal(hidden.rate, 0.12); assert.equal(hidden.from_invoice, null); assert.equal(hidden.from_date, null); assert.equal(hidden.history_hidden, true);
  });
}
function pick(index, invoice_id, line_index, key, invoice_date, unit = 'each') {
  const found = lib.pickNtLineCost(index, { invoice_id, line_index, key, unit, invoice_date });
  return found ? { kind: found.kind, rate: found.rate, id: found.row.id } : null;
}

// ---------- costing ----------
const invoice = (id, date, lines) => ({ id, source_key: 'wave:invoice:' + id, revision: 1, company_id: 'NEXTRADE_BOOKS',
  source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21', invoice_number: id, invoice_date: date, customer: 'COAST TO COAST LEATHER',
  currency: 'USD', status: 'POSTED', included: true, subtotal: lines.reduce((n, l) => n + l.amount, 0), tax: 0, total: lines.reduce((n, l) => n + l.amount, 0),
  line_items: lines });
const nt1641 = invoice('1001-1641', '2026-09-25', [
  { line_kind: 'product', product_code: 'AFOT', description: 'AFOT\n\nOBSOLETE PVC LEATHER', quantity: 1241, unit_price: 2.75, amount: 3412.75, unit: 'lb' },
  { line_kind: 'service', description: 'Freight Cost', quantity: 1, unit_price: 650, amount: 650 },
  { line_kind: 'service', description: 'Customs brokerage', quantity: 1, unit_price: 100, amount: 100 }]);
const nt1700 = invoice('1001-1700', '2026-10-20', [
  { line_kind: 'service', description: 'Freight Cost', quantity: 1, unit_price: 700, amount: 700 },
  { line_kind: 'product', product_code: 'AFOT', description: 'AFOT', quantity: 100, unit_price: 2.75, amount: 275, unit: 'lb' }]);
const data = () => ({ groups: [], groupNames: [], nameUnits: [],
  bills: [{ id: 'gp', bill_number: 'I036843', vendor_name: 'Grand Porter Logistics', bill_date: '2026-09-25', total_amount: 563, record_status: 'active',
    release_number: '1001-1641', bill_type: 'trucking', validation_status: 'validated', disputed: false }], billLines: [] });
const run = lineCosts => buildNexttradeProductCosts([nt1641, nt1700], data(), [], { billReviews: new Map(), nexttradeMappings: [], ...(lineCosts === undefined ? {} : { lineCosts }) });
const strip = records => JSON.parse(JSON.stringify(records.map(r => { const { typed_line, release_bills, ...rest } = r; return rest; })));

async function costingTests() {
  await test('nothing typed (table missing, empty) → every figure identical to before; service lines stay $0', () => {
    const before = run(undefined);
    assert.deepEqual(strip(run([])), strip(before));
    assert.deepEqual(before.filter(r => r.line_kind === 'service').map(r => r.cost_cents), [0, 0, 0]);
    assert.equal(before.find(r => r.invoice_id === '1001-1641' && r.line_index === 0).cost_cents, null, 'unmapped AFOT stays missing');
  });
  await test('typed freight on 1001-1641 = $563; brokerage untouched; the Grand Porter bill on that release is shown, not applied', () => {
    const typed = [{ id: 'f1', invoice_id: '1001-1641', line_index: 1, line_key: 'freight cost', unit: 'each', cost_per_unit: 563,
      created_at: '2026-12-04T12:00:00Z', invoice_number: '1001-1641', invoice_date: '2026-09-25' }];
    const out = run(typed);
    const freight = out.find(r => r.invoice_id === '1001-1641' && r.line_index === 1);
    assert.equal(freight.cost_cents, 56300); assert.equal(freight.cost_evidence.method, 'nextrade_typed_line'); assert.equal(freight.cost_evidence.estimate, true);
    assert.deepEqual(freight.allocations, [], 'a typed cost claims no bill');
    assert.deepEqual(freight.release_bills.map(b => [b.vendor, b.amount_cents, b.review_status]), [['Grand Porter Logistics', 56300, 'validated']]);
    assert.equal(out.find(r => r.invoice_id === '1001-1641' && r.line_index === 2).cost_cents, 0);
    // "next time you see that, use the same manual": the October freight line uses the last typed freight cost
    const october = out.find(r => r.invoice_id === '1001-1700' && r.line_index === 0);
    assert.equal(october.cost_cents, 56300); assert.equal(october.cost_evidence.method, 'nextrade_last_typed');
    assert.equal(october.typed_line.from_invoice, '1001-1641');
  });
  await test('unmapped product: typed cost per lb on AFOT is used there and carried to the next AFOT invoice; a mapped code never uses it', () => {
    const typed = [{ id: 'a1', invoice_id: '1001-1641', line_index: 0, line_key: 'afot', unit: 'lb', cost_per_unit: 1.1,
      created_at: '2026-12-04T12:00:00Z', invoice_number: '1001-1641', invoice_date: '2026-09-25' }];
    const out = run(typed);
    const afot = out.find(r => r.invoice_id === '1001-1641' && r.line_index === 0);
    assert.equal(afot.cost_cents, 136510); assert.equal(afot.reason, null); assert(Math.abs(afot.cost_evidence.rate_per_unit - 1.1) < 1e-9);
    const next = out.find(r => r.invoice_id === '1001-1700' && r.line_index === 1);
    assert.equal(next.cost_cents, 11000); assert.equal(next.cost_evidence.method, 'nextrade_last_typed');
    const mapped = buildNexttradeProductCosts([nt1641], data(), [], { billReviews: new Map(), lineCosts: typed,
      nexttradeMappings: [{ product_code: 'AFOT', unit: 'lb', group_id: null, nt_group_id: null, revision: 1 }, { product_code: 'AFOT', unit: 'lb', group_id: 'g2', revision: 1 }] });
    assert.notEqual(mapped[0].cost_evidence?.method, 'nextrade_typed_line', 'conflicting mappings stay a review, never a typed cost');
  });
}

// ---------- SQL (disposable PGlite) ----------
async function sqlTests() {
  let PGlite;
  try { ({ PGlite } = require('@electric-sql/pglite')); }
  catch { ({ PGlite } = require('node:module').createRequire(path.resolve(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'))('@electric-sql/pglite')); }
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role;
    create table public.nextrade_sales_invoices (id uuid primary key, company_id text, invoice_date date, invoice_number text);
    create or replace function public.hub_nt_name_key(s text) returns text language sql immutable as $f$
      select btrim(regexp_replace(regexp_replace(lower(coalesce(s, '')), '[^a-z0-9&]+', ' ', 'g'), '\\s+', ' ', 'g')) $f$;
    create or replace function public.hub_nt_uuid_ok(s text) returns boolean language sql immutable as $f$
      select coalesce(s, '') ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' $f$;
    insert into public.nextrade_sales_invoices values ('${INV('a')}', 'NEXTRADE_BOOKS', '2026-09-25', '1001-1641'), ('${INV('b')}', 'NEXTRADE_BOOKS', '2026-05-20', '1001-1000'),
      ('${INV('c')}', 'KTC', '2026-09-25', 'K-1');`);
  await db.exec(fs.readFileSync(path.join(__dirname, '../sql/nextrade-line-costs.sql'), 'utf8'));
  await db.exec(fs.readFileSync(path.join(__dirname, '../sql/nextrade-line-costs.sql'), 'utf8')); // re-runnable
  const call = async p => { try { return (await db.query('select public.hub_add_nextrade_line_cost($1::jsonb) as r', [JSON.stringify(p)])).rows[0].r.row; }
    catch (e) { return /NT_LINE_COST_[A-Z_]+/.exec(e.message)?.[0] || e.message; } };
  const base = { actor, invoice_id: INV('a'), line_index: 1, line_key: 'Freight Cost', unit: 'each', cost_per_unit: '563', expected_latest: null, floor: null };
  await test('SQL: save, conflict when someone saved in between, clear, cut-off, window, other company, bad input', async () => {
    const first = await call(base);
    assert.equal(first.line_key, 'freight cost'); assert.equal(Number(first.cost_per_unit), 563); assert.equal(first.created_by, undefined);
    assert.equal(await call(base), 'NT_LINE_COST_CONFLICT');
    const cleared = await call({ ...base, cost_per_unit: null, expected_latest: first.id });
    assert.equal(cleared.cost_per_unit, null);
    assert.equal(await call({ ...base, invoice_id: INV('b') }), 'NT_LINE_COST_OUTSIDE');
    assert.equal(await call({ ...base, floor: '2026-10-01', expected_latest: cleared.id }), 'NT_LINE_COST_OUTSIDE');
    assert.equal(await call({ ...base, invoice_id: INV('c') }), 'NT_LINE_COST_NOT_FOUND');
    for (const bad of [{ cost_per_unit: '-1' }, { cost_per_unit: 5 }, { cost_per_unit: '1.1234567' }, { unit: 'bags' }, { line_key: '  ' }, { line_index: '1' }, { actor: 'x' }]) {
      assert.equal(await call({ ...base, expected_latest: cleared.id, ...bad }), 'NT_LINE_COST_INVALID', JSON.stringify(bad));
    }
    assert.equal((await db.query('select count(*)::int n from public.nextrade_line_costs')).rows[0].n, 2, 'append-only: 2 rows kept');
  });
  await test('SQL privileges: anon / signed-in see nothing; service role can read and insert but not update or delete', async () => {
    const grants = (await db.query(`select grantee, string_agg(privilege_type, ',' order by privilege_type) p from information_schema.role_table_grants
      where table_name = 'nextrade_line_costs' group by grantee`)).rows;
    assert.deepEqual(grants.filter(g => ['anon', 'authenticated'].includes(g.grantee)), []);
    assert.equal(grants.find(g => g.grantee === 'service_role').p, 'INSERT,SELECT');
  });
}

// ---------- server ----------
async function serverTests() {
  await test('server: refuses bad input before the database; maps database codes to plain messages; not installed says which SQL', async () => {
    const calls = [];
    const db = reply => ({ rpc: async (name, args) => { calls.push([name, args.p]); return reply; } });
    const body = { invoice_id: INV('a'), line_index: 1, line_key: 'Freight Cost', unit: 'each', cost_per_unit: '563', expected_latest: null };
    await assert.rejects(server.saveNtLineCost(db({}), { ...body, cost_per_unit: '1e3' }, actor, null), /plain number/);
    assert.equal(calls.length, 0);
    const saved = await server.saveNtLineCost(db({ data: { row: { id: 'x' } } }), body, actor, '2026-06-01');
    assert.deepEqual(saved, { line_cost: { id: 'x' } });
    assert.deepEqual(calls[0], ['hub_add_nextrade_line_cost', { actor, invoice_id: INV('a'), line_index: 1, line_key: 'freight cost', unit: 'each',
      cost_per_unit: '563', expected_latest: null, floor: '2026-06-01', note: null }]);
    await assert.rejects(server.saveNtLineCost(db({ error: { message: 'NT_LINE_COST_CONFLICT' } }), body, actor, null), err => err.status === 409 && /Refresh/.test(err.message));
    await assert.rejects(server.saveNtLineCost(db({ error: { code: '42P01', message: 'missing' } }), body, actor, null), /nextrade-line-costs.sql/);
    const missing = { from: () => ({ select: () => ({ eq: () => ({ order: () => ({ range: async () => ({ error: { code: 'PGRST205' } }) }) }) }) }) };
    assert.equal(await server.loadNtLineCosts(missing), null);
  });
}

(async () => {
  await pureTests(); await costingTests(); await serverTests(); await sqlTests();
  console.log('\n' + count + ' NextTrade typed line-cost checks passed; synthetic and disposable only.');
})().catch(error => { console.error(error); process.exit(1); });

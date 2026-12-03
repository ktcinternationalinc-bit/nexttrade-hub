// Synthetic fixtures only: actual SQL in disposable, in-memory PostgreSQL.
// D:/NODE.JS/node.exe scripts/test-profitability-inbound-mappings-sql.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { transform } = require('sucrase');
const { PGlite } = require(process.env.PGLITE_MODULE_PATH || 'D:/GITHUB/_test-tools/pglite/node_modules/@electric-sql/pglite');

// Compile the actual parent helpers and their pure local dependencies in memory.
// No register hook, server startup, database client, environment file or network.
const jsModules = new Map();
function loadJs(filename) {
  if (jsModules.has(filename)) return jsModules.get(filename).exports;
  const compiled = new Module(filename, module);
  compiled.filename = filename;
  compiled.paths = Module._nodeModulePaths(path.dirname(filename));
  compiled.require = request => {
    assert.ok(request.startsWith('./'), `Unexpected nonlocal helper dependency: ${request}`);
    return loadJs(path.resolve(path.dirname(filename), request + '.js'));
  };
  jsModules.set(filename, compiled);
  compiled._compile(transform(fs.readFileSync(filename, 'utf8'), { transforms: ['imports'], filePath: filename }).code, filename);
  return compiled.exports;
}
const js = loadJs(path.resolve(__dirname, '../src/lib/profitability-inbound-mappings-server.js'));

const US = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
const actor = '00000000-0000-4000-8000-000000000001';
const admin = '00000000-0000-4000-8000-000000000002';
let serial = 10;
let count = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`;
const clone = value => JSON.parse(JSON.stringify(value));
const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203133221_pnl_inbound_cost_mappings.sql'), 'utf8');

async function main() {
  const db = new PGlite();
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  const scalar = async (sql, args = []) => Object.values((await rows(sql, args))[0])[0];
  const test = async (name, fn) => { await fn(); console.log(`ok ${++count} - ${name}`); };
  const save = p => scalar('select public.hub_save_pnl_inbound_cost_mapping($1::jsonb)', [JSON.stringify(p)]);
  const basis = d => scalar('select public.hub_pnl_inbound_receipt_basis($1::jsonb)', [JSON.stringify(d)]);
  const snapshot = line => scalar(`select public.hub_pnl_inbound_bill_snapshot(to_jsonb(b),to_jsonb(l))
    from public.vendor_bill_lines l join public.vendor_bills b on b.id=l.bill_id where l.id=$1`, [line]);
  const history = () => scalar(`select jsonb_build_object(
    'versions',(select coalesce(jsonb_agg(to_jsonb(v) order by id),'[]') from public.pnl_inbound_cost_versions v),
    'parts',(select coalesce(jsonb_agg(to_jsonb(p) order by id),'[]') from public.pnl_inbound_cost_parts p))`);
  const finances = () => scalar(`select jsonb_build_object(
    'bills',(select jsonb_agg(to_jsonb(b) order by id) from public.vendor_bills b),
    'lines',(select jsonb_agg(to_jsonb(l) order by id) from public.vendor_bill_lines l),
    'payments',(select jsonb_agg(to_jsonb(p) order by id) from public.vendor_bill_payments p),
    'warehouse',(select jsonb_agg(to_jsonb(w) order by id) from public.wc_receipt_versions w))`);
  const owner = async fn => {
    await db.exec('reset role');
    try { return await fn(); } finally { await db.exec('set role service_role'); }
  };
  const temporary = async (setup, fn) => {
    await db.exec('reset role; begin');
    try { await setup(); await db.exec('set local role service_role'); await fn(); }
    finally { await db.exec('rollback; set role service_role'); }
  };
  const reject = async (p, error) => {
    const before = await history();
    await assert.rejects(() => save(p), error);
    assert.deepEqual(await history(), before, 'failed save must not append any history');
  };
  const insertReceipt = async (id, version = 1, data = {}, source = 'nextrade-live', state = 'present') => {
    const d = { id, source, state, read_complete: true, is_draf: 0,
      warehouse_id: 'wh-1', warehouse: { id: 'wh-1', name: 'United States' }, log_count: 2,
      logs: [{ id: `${id}-b`, weight: 60 }, { id: `${id}-a`, weight: 40 }], ...data };
    const hash = `${source}:${id}:${version}`;
    await owner(() => rows(`insert into public.wc_receipt_versions(source,receipt_id,version_no,content_hash,state,data)
      values($1,$2,$3,$4,$5,$6::jsonb)`, [source, id, version, hash, state, JSON.stringify(d)]));
    return { d, hash, version };
  };
  const fixture = async (billPatch = {}, linePatch = {}) => {
    const billId = uuid(), lineId = uuid(), receiptId = `receipt-${serial}`;
    const bill = { id: billId, bill_date: '2026-06-15', wave_business_id: US, vendor_name: 'Synthetic carrier',
      bill_number: `B-${serial}`, bill_type: 'trucking', shipment_direction: 'inbound', release_number: 'R-42',
      record_status: 'active', currency: 'USD', disputed: false, validation_status: 'pending',
      total_amount: 100, category: 'transport', ...billPatch };
    const line = { id: lineId, bill_id: billId, line_kind: 'charge', description: 'Reviewed trucking',
      qty: 1, unit: 'load', amount: 100, cost_amount: 10, ...linePatch };
    await owner(async () => {
      await rows('insert into public.vendor_bills select * from jsonb_populate_record(null::public.vendor_bills,$1::jsonb)', [JSON.stringify(bill)]);
      await rows('insert into public.vendor_bill_lines select * from jsonb_populate_record(null::public.vendor_bill_lines,$1::jsonb)', [JSON.stringify(line)]);
    });
    const r = await insertReceipt(receiptId);
    return { bill, line, receipt: r.d, p: { bill_line_id: lineId, revision: 0, source: 'nextrade-live',
      bill_snapshot: await snapshot(lineId), actor, floor: null, reason: 'Reviewed synthetic trucking allocation',
      parts: [{ receipt_id: receiptId, receipt_version: 1, receipt_hash: r.hash,
        amount_cents: 1000, covered_weight_lb: 100, coverage_kind: 'full_receipt' }] } };
  };

  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      grant usage on schema public to anon, authenticated, service_role;
      create table public.users(id uuid primary key,role text);
      insert into public.users values('${actor}','admin'),('${admin}','super_admin');
      create table public.vendor_bills(id uuid primary key,bill_date date,wave_business_id text,vendor_name text,
        bill_number text,bill_type text,shipment_direction text,release_number text,record_status text,currency text,
        disputed boolean,validation_status text,total_amount numeric,category text);
      create table public.vendor_bill_lines(id uuid primary key,bill_id uuid references public.vendor_bills(id),
        line_kind text,description text,qty numeric,unit text,amount numeric,cost_amount numeric);
      create table public.vendor_bill_payments(id int primary key,amount numeric);
      insert into public.vendor_bill_payments values(1,123.45);
      create table public.wc_receipt_versions(id bigserial primary key,source text not null,receipt_id text not null,
        version_no int not null,content_hash text not null,state text not null,data jsonb,
        fetched_at timestamptz not null default now(),unique(source,receipt_id,version_no));
      create schema hub_private;
      create function hub_private.bill_is_payroll(billid uuid) returns boolean language sql security invoker as $$
        select exists(select 1 from public.vendor_bills where id=billid and category='payroll')
      $$;
      revoke all on schema hub_private from public;
      grant usage on schema hub_private to service_role;
      revoke all on function hub_private.bill_is_payroll(uuid) from public;
      grant execute on function hub_private.bill_is_payroll(uuid) to service_role;
      grant select on public.users,public.vendor_bills,public.vendor_bill_lines,public.vendor_bill_payments,public.wc_receipt_versions to service_role;
      -- Row locking needs UPDATE on at least one column; no financial write grants.
      grant update(id) on public.vendor_bills,public.vendor_bill_lines to service_role;
    `);

    await test('migration installs twice with actual tables/functions/triggers', async () => {
      await db.exec(migration); await db.exec(migration); await db.exec('set role service_role');
      assert.equal(await scalar("select count(*)::int from pg_trigger where tgname like 'pnl_inbound_cost%_no_%'"), 4);
    });

    await test('bill snapshot exact keys, empty strings, numeric/null, and validation independence', async () => {
      const empty = await scalar("select public.hub_pnl_inbound_bill_snapshot('{}','{}')");
      assert.deepEqual(empty, { bill_id: '', bill_date: '', wave_business_id: '', vendor_name: '', bill_number: '',
        bill_type: '', shipment_direction: '', release_number: '', record_status: '', currency: '', disputed: false,
        line_id: '', line_kind: '', description: '', qty: null, unit: '', amount: null, cost_amount: null });
      const a = await scalar(`select public.hub_pnl_inbound_bill_snapshot(
        '{"id":"b","validation_status":"pending","disputed":null}',
        '{"id":"l","qty":"1.500000","amount":12.30,"cost_amount":"10.00"}')`);
      assert.deepEqual(a, { ...empty, bill_id: 'b', line_id: 'l', qty: 1.5, amount: 12.3, cost_amount: 10 });
      assert.deepEqual(a, await scalar(`select public.hub_pnl_inbound_bill_snapshot(
        '{"id":"b","validation_status":"validated"}',
        '{"id":"l","qty":1.5,"amount":12.3,"cost_amount":10}')`));
    });

    await test('receipt basis uses sorted original scan weights and ignores shipping/tare/invoice evidence', async () => {
      const d = { id: 23, source: 'nextrade-live', state: 'present', read_complete: true, is_draf: '0', log_count: '2',
        warehouse_id: 'ignored', warehouse: { id: 'wh', name: 'USA' },
        logs: [{ id: 2, weight: '1,234.123456' }, { id: 10, weight: 4 }] };
      const expected = { source: 'nextrade-live', receipt_id: '23', warehouse_id: 'wh', warehouse_name: 'USA',
        is_draf: false, logs: [{ id: '10', weight: 4 }, { id: '2', weight: 1234.123456 }] };
      assert.deepEqual(await basis(d), expected);
      const shipped = clone(d);
      shipped.logs.reverse(); shipped.updated_at = '2026-12-03'; shipped.invoice_weight = 99999;
      shipped.logs.forEach(l => Object.assign(l, { is_scan_out: 1, out_order_id: 'order', out_count: 1,
        out_status: 'shipped', out_shipped_date: '2026-12-03', tare_weight: 500, invoice_weight: 999 }));
      assert.deepEqual(await basis(shipped), expected);
      for (const patch of [{ warehouse: { id: 'other', name: 'USA' } }, { warehouse: { id: 'wh', name: 'Other' } },
        { logs: [{ id: 2, weight: 1235 }, { id: 10, weight: 4 }] }, { logs: [{ id: 3, weight: 1234.123456 }, { id: 10, weight: 4 }] }]) {
        assert.notDeepEqual(await basis({ ...d, ...patch }), expected);
      }
      for (const is_draf of [false, 0, '0']) assert.deepEqual(await basis({ ...d, is_draf }), expected);
    });

    await test('receipt helper fails closed on incomplete, duplicate, malformed and non-finite scans', async () => {
      const f = await fixture();
      for (const patch of [null, [], { id: '' }, { source: '' }, { id: {} }, { state: 'removed' },
        { read_complete: false }, { read_complete: 'true' }, { is_draf: null }, { is_draf: true }, { is_draf: 'false' },
        { logs: [] }, { logs: null }, { log_count: 1 }, { log_count: '2oops' },
        { logs: [{ id: 'a', weight: 1 }, { id: 'a', weight: 2 }] }, { logs: [{ id: '', weight: 1 }, { id: 'b', weight: 2 }] }]) {
        await assert.rejects(() => basis(patch === null || Array.isArray(patch) ? patch : { ...f.receipt, ...patch }), /INBOUND_RECEIPT_INVALID/);
      }
      for (const weight of [0, -1, null, true, {}, '', 'NaN', 'Infinity', '-Infinity', '1,00', '12,34,567', '1234,567',
        '1,234,56', '1,,000', '1e3', '0.0000001', '1.0000000', '1.2.3']) {
        await assert.rejects(() => basis({ ...f.receipt, logs: [{ id: 'a', weight }, { id: 'b', weight: 1 }] }), /INBOUND_RECEIPT_INVALID/);
      }
      assert.deepEqual((await basis({ ...f.receipt, log_count: undefined })).logs, (await basis(f.receipt)).logs);
      assert.deepEqual(await basis({ ...f.receipt, log_count: null }), await basis(f.receipt));
    });

    await test('actual JS-to-SQL snapshot parity includes numeric precision and JSON null normalization', async () => {
      const f = await fixture();
      const examples = [[{}, {}], [f.bill, f.line],
        [{ id: 12, disputed: true, vendor_name: null }, { id: 44, qty: '1.5000', amount: '10.005', cost_amount: null }],
        [{ disputed: 'true', validation_status: 'validated' }, { qty: '', amount: '90071992547409.91', cost_amount: 0 }],
        [{ disputed: null }, { qty: 'NaN', amount: 'Infinity', cost_amount: '-Infinity' }]];
      for (const [bill, line] of examples) {
        assert.deepEqual(await scalar('select public.hub_pnl_inbound_bill_snapshot($1::jsonb,$2::jsonb)',
          [JSON.stringify(bill), JSON.stringify(line)]), clone(js.inboundBillSnapshot(bill, line)));
      }
    });

    await test('actual JS-to-SQL receipt basis parity covers accepted shapes and strict identity/weight rejection', async () => {
      const f = await fixture();
      const accepted = [f.receipt, { ...f.receipt, log_count: null }, { ...f.receipt, log_count: undefined },
        { ...f.receipt, log_count: '2.0' }, { ...f.receipt, log_count: '2e0' }, { ...f.receipt, log_count: ' 2 ' },
        { ...f.receipt, id: 123, is_draf: false }, { ...f.receipt, is_draf: '0' },
        { ...f.receipt, id: 'x'.repeat(120), source: 's'.repeat(120) },
        { ...f.receipt, warehouse_id: 'ignored', warehouse: { id: 12, name: 'Nested USA' } },
        { ...f.receipt, warehouse_id: 'ignored', warehouse: 'ignored string warehouse' },
        { ...f.receipt, warehouse: null }, { ...f.receipt, warehouse: {} },
        { ...f.receipt, logs: [{ id: 2, weight: ' \t1,234.123456\u00a0' }, { id: 10, weight: '0.000001' }] },
        { ...f.receipt, logs: [{ id: 'b', weight: '9007199254.740990' }, { id: 'a', weight: 1 }] }];
      for (const receipt of accepted) assert.deepEqual(await basis(receipt), js.inboundReceiptBasis(receipt));
      const rejected = [{ ...f.receipt, log_count: 'not-a-count' }, { ...f.receipt, log_count: 1 },
        { ...f.receipt, read_complete: false }, { ...f.receipt, state: 'removed' }, { ...f.receipt, is_draf: null },
        { ...f.receipt, logs: [] }, { ...f.receipt, logs: [{ id: 'a', weight: 1 }, { id: 'a', weight: 1 }] },
        { ...f.receipt, source: 123 }];
      for (const bad of [true, false, {}, [], ['id'], null]) {
        rejected.push({ ...f.receipt, id: bad }, { ...f.receipt, source: bad },
          { ...f.receipt, logs: [{ id: bad, weight: 1 }, { id: 'valid', weight: 1 }] });
      }
      for (const bad of ['', ' leading', 'trailing ', '\tleading', 'a\nb', '\u00a0space', 'space\ufeff', 'x'.repeat(121)]) {
        rejected.push({ ...f.receipt, id: bad }, { ...f.receipt, source: bad },
          { ...f.receipt, logs: [{ id: bad, weight: 1 }, { id: 'valid', weight: 1 }] });
      }
      for (const weight of [0, -1, null, true, '1,00', '1.0000001', '0.0000001', 'NaN', 'Infinity',
        '9007199254.740991', '9007199254.740992', 10000000000]) {
        rejected.push({ ...f.receipt, logs: [{ id: 'a', weight }, { id: 'b', weight: 1 }] });
      }
      for (const receipt of rejected) {
        assert.throws(() => js.inboundReceiptBasis(receipt));
        await assert.rejects(() => basis(receipt), /INBOUND_RECEIPT_INVALID/);
      }
    });

    await test('full/partial multi-receipt line stores reviewed cents, remainder and server-derived evidence', async () => {
      const f = await fixture();
      const second = await insertReceipt('multi-second');
      f.p.parts[0].amount_cents = 600;
      f.p.parts.push({ receipt_id: 'multi-second', receipt_version: 1, receipt_hash: second.hash,
        amount_cents: 300, covered_weight_lb: '20.000001', coverage_kind: 'partial_weight' });
      const before = await finances();
      const result = await save({ ...f.p, source_hash: 'untrusted', source_total_cents: 999999 });
      assert.equal(result.version.revision, 1);
      assert.equal(result.version.bill_line_id, f.line.id);
      assert.equal(result.version.bill_id, f.bill.id);
      assert.equal(result.version.actor_id, actor);
      assert.equal(result.version.source_total_cents, 1000);
      assert.equal(result.version.source_hash, await scalar('select md5($1::jsonb::text)', [JSON.stringify(f.p.bill_snapshot)]));
      assert.equal(result.version.source_total_cents - result.parts.reduce((n, p) => n + p.amount_cents, 0), 100);
      assert.equal(result.parts.length, 2);
      for (const part of result.parts) {
        assert.equal(part.version_id, result.version.id); assert.equal(part.receipt_version, 1);
        assert.equal(part.receipt_basis.source, f.p.source); assert.ok(part.id);
      }
      assert.deepEqual(result.version, await scalar('select to_jsonb(v) from public.pnl_inbound_cost_versions v where id=$1', [result.version.id]));
      assert.deepEqual(await finances(), before, 'no source financial or warehouse edits');
      const h = await history(); await owner(() => db.exec(migration)); assert.deepEqual(await history(), h);
    });

    await test('authoritative cents use cost first, amount fallback, rounding and safe integer boundary', async () => {
      for (const [line, amount] of [[{ cost_amount: null, amount: 10.005 }, 1001], [{ cost_amount: 0 }, 0],
        [{ cost_amount: '90071992547409.91' }, Number.MAX_SAFE_INTEGER]]) {
        const f = await fixture({}, line); f.p.parts[0].amount_cents = amount;
        assert.equal((await save(f.p)).version.source_total_cents, amount);
      }
      for (const cost_amount of [null, -1, 'NaN', 'Infinity', '-Infinity', '90071992547409.92']) {
        const f = await fixture({}, { cost_amount, amount: null });
        await reject(f.p, /INBOUND_BILL: INVALID_AMOUNT/);
      }
    });

    await test('one-cent over-allocation, duplicate receipts and invalid coverage append nothing', async () => {
      const f = await fixture();
      await reject({ ...f.p, parts: [{ ...f.p.parts[0], amount_cents: 1001 }] }, /INBOUND_AMOUNT_OVERALLOCATED/);
      await reject({ ...f.p, parts: [f.p.parts[0], f.p.parts[0]] }, /INBOUND_INVALID: DUPLICATE_RECEIPT/);
      for (const [covered_weight_lb, coverage_kind] of [[99, 'full_receipt'], [101, 'partial_weight']]) {
        await reject({ ...f.p, parts: [{ ...f.p.parts[0], covered_weight_lb, coverage_kind }] }, /INBOUND_RECEIPT_INVALID: COVERAGE/);
      }
      const r = await insertReceipt('over-cent-second');
      await reject({ ...f.p, parts: [{ ...f.p.parts[0], amount_cents: 1000 }, { ...f.p.parts[0],
        receipt_id: r.d.id, receipt_hash: r.hash, amount_cents: 1 }] }, /INBOUND_AMOUNT_OVERALLOCATED/);
    });

    await test('global cross-line weight capacity includes stale/void and out-of-date-scope sources', async () => {
      const old = await fixture({ bill_date: '2025-01-01' });
      old.p.parts[0] = { ...old.p.parts[0], covered_weight_lb: 60, coverage_kind: 'partial_weight' };
      const oldResult = await save(old.p);
      await owner(() => rows("update public.vendor_bills set record_status='void' where id=$1", [old.bill.id]));
      const next = await fixture(); next.p.floor = '2026-06-01';
      next.p.parts = [{ ...old.p.parts[0], covered_weight_lb: 40.000001 }];
      await reject(next.p, /INBOUND_WEIGHT_OVERALLOCATED/);
      next.p.parts[0].covered_weight_lb = 40;
      await save(next.p);
      const third = await fixture(); third.p.parts = [{ ...old.p.parts[0], covered_weight_lb: 0.000001 }];
      await reject(third.p, /INBOUND_WEIGHT_OVERALLOCATED/);
      await save({ ...old.p, revision: oldResult.version.revision, parts: [] });
      await save(third.p);
    });

    await test('global CAS replaces the entire set, preserves history and never sums its own old parts', async () => {
      const f = await fixture();
      await reject({ ...f.p, revision: 1 }, /INBOUND_CONFLICT/);
      const first = await save(f.p);
      await reject(f.p, /INBOUND_CONFLICT/);
      const second = await save({ ...f.p, revision: 1, parts: [{ ...f.p.parts[0], amount_cents: 500 }] });
      assert.equal(second.version.revision, 2); assert.notEqual(first.version.id, second.version.id);
      assert.equal(await scalar('select count(*)::int from public.pnl_inbound_cost_parts where version_id=$1', [first.version.id]), 1);
      const cleared = await save({ ...f.p, revision: 2, parts: [] });
      assert.equal(cleared.version.revision, 3); assert.deepEqual(cleared.parts, []);
      assert.equal(await scalar('select count(*)::int from public.pnl_inbound_cost_versions where bill_line_id=$1', [f.line.id]), 3);
      const other = await fixture(); other.p.parts = f.p.parts; await save(other.p);
      await reject({ ...f.p, revision: 3 }, /INBOUND_WEIGHT_OVERALLOCATED/);
      await reject({ ...(await fixture()).p, parts: [] }, /INBOUND_NOT_FOUND: MAPPING_TO_RETIRE/);
    });

    await test('active source switch is rejected, retirement then switch has no old-source ghost', async () => {
      const f = await fixture(); await save(f.p);
      const staged = await insertReceipt(f.p.parts[0].receipt_id, 1, {}, 'nextrade-staging');
      const switched = { ...f.p, revision: 1, source: 'nextrade-staging',
        parts: [{ ...f.p.parts[0], receipt_hash: staged.hash }] };
      await reject(switched, /INBOUND_SOURCE_CHANGED: RETIRE_BEFORE_SOURCE_SWITCH/);
      await reject({ ...switched, parts: [] }, /INBOUND_SOURCE_CHANGED/);
      await save({ ...f.p, revision: 1, parts: [] });
      await reject(switched, /INBOUND_CONFLICT/);
      assert.equal((await save({ ...switched, revision: 2 })).version.revision, 3);
      const reuseLive = await fixture(); reuseLive.p.parts = f.p.parts; await save(reuseLive.p);
      const collideStaging = await fixture(); collideStaging.p.source = 'nextrade-staging'; collideStaging.p.parts = switched.parts;
      await reject(collideStaging.p, /INBOUND_WEIGHT_OVERALLOCATED/);
    });

    await test('changed bill snapshots reject; pending/validated alone never changes price identity', async () => {
      const f = await fixture(); await save(f.p);
      await owner(() => rows("update public.vendor_bills set validation_status='validated' where id=$1", [f.bill.id]));
      assert.deepEqual(await snapshot(f.line.id), f.p.bill_snapshot);
      await save({ ...f.p, revision: 1 });
      await owner(() => rows('update public.vendor_bill_lines set cost_amount=11 where id=$1', [f.line.id]));
      await reject({ ...f.p, revision: 2 }, /INBOUND_SOURCE_CHANGED/);
      await save({ ...f.p, revision: 2, bill_snapshot: await snapshot(f.line.id) });
      const fresh = await fixture();
      for (const key of Object.keys(fresh.p.bill_snapshot)) {
        const altered = { ...fresh.p.bill_snapshot, [key]: fresh.p.bill_snapshot[key] === null ? 1 : null };
        await reject({ ...fresh.p, bill_snapshot: altered }, /INBOUND_SOURCE_CHANGED/);
      }
    });

    await test('nonempty saves reject void/disputed/foreign/currency/non-charge bills; null US identity is allowed', async () => {
      for (const b of [{ record_status: 'void' }, { record_status: 'pending' }, { record_status: null },
        { disputed: true }, { wave_business_id: 'foreign-company' }, { wave_business_id: '' }, { currency: 'CAD' }, { currency: null }]) {
        await reject((await fixture(b)).p, /INBOUND_BILL/);
      }
      for (const line_kind of ['item', 'product', 'commission', null]) await reject((await fixture({}, { line_kind })).p, /INBOUND_BILL/);
      await save((await fixture({ wave_business_id: null, disputed: null, bill_type: null,
        shipment_direction: null, vendor_name: 'No inference from vendor' })).p);
    });

    await test('date and actor rights apply to allocation and retirement', async () => {
      const f = await fixture();
      await reject({ ...f.p, floor: '2026-06-16' }, /INBOUND_FORBIDDEN: DATE_FLOOR/);
      await reject({ ...f.p, actor: uuid() }, /INBOUND_FORBIDDEN: ACTOR/);
      await reject((await fixture({ bill_date: null })).p, /INBOUND_BILL: DATE_REQUIRED/);
      await save({ ...f.p, floor: '2026-06-15' });
      await reject({ ...f.p, revision: 1, parts: [], floor: '2026-06-16' }, /INBOUND_FORBIDDEN: DATE_FLOOR/);
      await reject({ ...f.p, revision: 1, parts: [], actor: uuid() }, /INBOUND_FORBIDDEN: ACTOR/);
      await save({ ...f.p, revision: 1, parts: [], floor: '2026-06-15' });
    });

    await test('payroll requires users.role super_admin, including retirement', async () => {
      const f = await fixture({ category: 'payroll' });
      await reject(f.p, /INBOUND_FORBIDDEN: PAYROLL/);
      await save({ ...f.p, actor: admin });
      await reject({ ...f.p, revision: 1, parts: [] }, /INBOUND_FORBIDDEN: PAYROLL/);
      await save({ ...f.p, revision: 1, actor: admin, parts: [] });
    });

    await test('missing/inaccessible/null payroll prerequisite and missing user schema fail closed', async () => {
      const f = await fixture();
      for (const sql of [
        'drop function hub_private.bill_is_payroll(uuid)',
        'revoke execute on function hub_private.bill_is_payroll(uuid) from service_role',
        'revoke usage on schema hub_private from service_role',
        'alter table public.users rename to users_unavailable',
        'alter table public.users rename column role to role_unavailable',
        'revoke select on public.users from service_role',
        `create or replace function hub_private.bill_is_payroll(billid uuid) returns boolean language sql as $$ select null::boolean $$`,
      ]) {
        await temporary(() => db.exec(sql), () => assert.rejects(() => save({ ...f.p, actor: admin }), /INBOUND_FORBIDDEN/));
      }
    });

    await test('latest receipt version/hash must match at save, even when the costing basis is unchanged', async () => {
      const f = await fixture(); await save(f.p);
      const d = clone(f.receipt); d.logs.forEach(l => { l.is_scan_out = 1; l.out_order_id = 'shipped-order'; });
      const newest = await insertReceipt(d.id, 2, d);
      await reject({ ...f.p, revision: 1 }, /INBOUND_RECEIPT_CHANGED/);
      await reject({ ...f.p, revision: 1, parts: [{ ...f.p.parts[0], receipt_version: 2 }] }, /INBOUND_RECEIPT_CHANGED/);
      const next = await save({ ...f.p, revision: 1, parts: [{ ...f.p.parts[0], receipt_version: 2, receipt_hash: newest.hash }] });
      assert.equal(next.parts[0].receipt_version, 2); assert.equal(next.parts[0].receipt_hash, newest.hash);
      assert.deepEqual(next.parts[0].receipt_basis, await basis(f.receipt));
      await reject({ ...f.p, revision: 2, parts: [{ ...f.p.parts[0], receipt_hash: 'changed' }] }, /INBOUND_RECEIPT_CHANGED/);
    });

    await test('RPC rejects missing/removed/unready/identity-mismatched receipts and original-weight changes', async () => {
      for (const patch of [{ state: 'removed' }, { read_complete: false }, { is_draf: 1 }, { log_count: 99 },
        { id: 'different' }, { source: 'nextrade-staging' }, { logs: [{ id: 'a', weight: 1 }, { id: 'b', weight: 1 }] }]) {
        const f = await fixture(); const r = await insertReceipt(f.receipt.id, 2, patch, f.p.source, patch.state || 'present');
        await reject({ ...f.p, parts: [{ ...f.p.parts[0], receipt_version: 2, receipt_hash: r.hash }] }, /INBOUND_RECEIPT_INVALID/);
      }
      const f = await fixture();
      await reject({ ...f.p, parts: [{ ...f.p.parts[0], receipt_id: 'missing-receipt' }] }, /INBOUND_RECEIPT_INVALID: MISSING/);
    });

    await test('warehouse row state overlays data state exactly as the JS evidence loader', async () => {
      const f = await fixture();
      const r = await insertReceipt(f.receipt.id, 2, { state: 'removed' });
      const result = await save({ ...f.p, parts: [{ ...f.p.parts[0], receipt_version: 2, receipt_hash: r.hash }] });
      assert.deepEqual(result.parts[0].receipt_basis, js.inboundReceiptBasis({ ...r.d, state: 'present' }));
      const prepared = js.prepareInboundMappingEvidence({ versions: [result.version], parts: result.parts,
        bills: [f.bill], lines: [f.line], source: f.p.source,
        receiptVersions: [{ source: f.p.source, receipt_id: f.receipt.id, version_no: 2, content_hash: r.hash, state: 'present', data: r.d }] });
      assert.deepEqual(prepared.mappings[0].parts[0].flags, []);
      const removed = await insertReceipt(f.receipt.id, 3, { state: 'present' }, f.p.source, 'removed');
      await reject({ ...f.p, revision: 1, parts: [{ ...f.p.parts[0], receipt_version: 3, receipt_hash: removed.hash }] }, /INBOUND_RECEIPT_INVALID: REMOVED/);
    });

    await test('stale/void retirement retains review evidence, needs no receipt and frees capacity', async () => {
      const f = await fixture(); const first = await save(f.p);
      await owner(async () => {
        await rows("update public.vendor_bills set record_status='void',disputed=true,currency='CAD' where id=$1", [f.bill.id]);
        await rows("update public.vendor_bill_lines set cost_amount='NaN' where id=$1", [f.line.id]);
      });
      await insertReceipt(f.receipt.id, 2, { state: 'removed' }, f.p.source, 'removed');
      await reject({ ...f.p, revision: 0, parts: [] }, /INBOUND_CONFLICT/);
      const retired = await save({ ...f.p, revision: 1, parts: [], bill_snapshot: {} });
      assert.deepEqual(retired.version.bill_snapshot, first.version.bill_snapshot);
      assert.equal(retired.version.source_total_cents, first.version.source_total_cents);
      assert.deepEqual(retired.parts, []);
      const present = await insertReceipt(f.receipt.id, 3);
      const other = await fixture(); other.p.parts = [{ ...f.p.parts[0], receipt_version: 3, receipt_hash: present.hash }];
      await save(other.p);
    });

    await test('request bounds/types, explicit floor, UUIDs and malformed values reject without writes', async () => {
      const f = await fixture();
      const patches = [{ bill_line_id: undefined }, { bill_line_id: null }, { bill_line_id: 'bad' }, { actor: 'bad' },
        { actor: null }, { revision: '0' }, { revision: -1 }, { revision: 0.5 }, { revision: 2147483647 },
        { source: 'other' }, { bill_snapshot: null }, { bill_snapshot: [] }, { parts: null },
        { parts: Array(501).fill(f.p.parts[0]) }, { floor: undefined }, { floor: false }, { floor: '2026-2-01' },
        { floor: '2026-02-30' }, { reason: 'tiny' }, { reason: '     ' }, { reason: 'x'.repeat(1001) },
        { padding: 'x'.repeat(131072) }];
      for (const patch of patches) await reject({ ...f.p, ...patch }, /INBOUND_INVALID/);
      for (const p of [null, [], 1, 'bad']) await reject(p, /INBOUND_INVALID/);
      for (const patch of [{ receipt_id: '' }, { receipt_id: 1 }, { receipt_id: ' spaced ' }, { receipt_id: 'a\nb' },
        { receipt_id: 'x'.repeat(121) }, { receipt_hash: '' }, { receipt_hash: 1 }, { receipt_hash: ' hash ' },
        { receipt_hash: 'x'.repeat(121) },
        { receipt_version: 0 }, { receipt_version: '1' }, { receipt_version: 1.5 }, { receipt_version: 2147483648 },
        { amount_cents: -1 }, { amount_cents: '1' }, { amount_cents: 0.5 }, { amount_cents: 9007199254740992 },
        { covered_weight_lb: 0 }, { covered_weight_lb: -1 }, { covered_weight_lb: 'NaN' }, { covered_weight_lb: 'Infinity' },
        { covered_weight_lb: '0.0000001' }, { covered_weight_lb: '1,000' }, { covered_weight_lb: '1000000000000' },
        { coverage_kind: null }, { coverage_kind: 'whole_bill' }]) {
        await reject({ ...f.p, parts: [{ ...f.p.parts[0], ...patch }] }, /INBOUND_INVALID/);
      }
      await reject({ ...f.p, bill_line_id: uuid() }, /INBOUND_NOT_FOUND/);
    });

    await test('a part insert failure rolls back its version and leaves financial rows untouched', async () => {
      const f = await fixture(), before = await history(), sources = await finances();
      await owner(() => db.exec('revoke insert on public.pnl_inbound_cost_parts from service_role'));
      await assert.rejects(() => save(f.p), /permission denied/);
      assert.deepEqual(await history(), before); assert.deepEqual(await finances(), sources);
      await owner(() => db.exec('grant insert on public.pnl_inbound_cost_parts to service_role'));
    });

    await test('single transaction advisory lock and bill/line locks exist; stale isolation fails closed', async () => {
      const f = await fixture();
      await db.exec('begin');
      try {
        await save(f.p);
        const locks = await rows("select classid::text,objid::text,mode from pg_locks where locktype='advisory' and granted");
        assert.deepEqual(locks, [{ classid: '20261203', objid: '133221', mode: 'ExclusiveLock' }]);
        const relations = await rows(`select relation::regclass::text name from pg_locks where mode='RowShareLock'
          and relation in ('public.vendor_bills'::regclass,'public.vendor_bill_lines'::regclass) order by name`);
        assert.equal(relations.length, 2);
      } finally { await db.exec('rollback'); }
      for (const level of ['repeatable read', 'serializable']) {
        await db.exec(`begin isolation level ${level}`);
        try { await assert.rejects(() => save(f.p), /INBOUND_INVALID: READ_COMMITTED_REQUIRED/); }
        finally { await db.exec('rollback'); }
      }
    });

    await test('immutable tables reject owner update/delete/truncate as well as service mutations', async () => {
      const f = await fixture(); await save(f.p); const before = await history();
      for (const table of ['pnl_inbound_cost_versions', 'pnl_inbound_cost_parts']) {
        for (const sql of [`update public.${table} set id=id`, `delete from public.${table}`, `truncate public.${table} cascade`]) {
          await assert.rejects(() => db.exec(sql), /permission denied/);
          await owner(() => assert.rejects(() => db.exec(sql), /INBOUND_FORBIDDEN: IMMUTABLE_HISTORY/));
        }
      }
      assert.deepEqual(await history(), before);
      await assert.rejects(() => db.exec('update public.vendor_bills set total_amount=0'), /permission denied/);
      await assert.rejects(() => db.exec('update public.vendor_bill_lines set amount=0'), /permission denied/);
    });

    await test('RLS, no policies/browser grants, least service grants and invoker-only functions', async () => {
      const tables = ['pnl_inbound_cost_versions', 'pnl_inbound_cost_parts'];
      const signatures = ['hub_save_pnl_inbound_cost_mapping(jsonb)', 'hub_pnl_inbound_bill_snapshot(jsonb,jsonb)',
        'hub_pnl_inbound_receipt_basis(jsonb)', 'hub_pnl_inbound_refuse_change()'];
      for (const table of tables) {
        assert.equal(await scalar('select relrowsecurity from pg_class where oid=$1::regclass', [`public.${table}`]), true);
        assert.equal(await scalar('select count(*)::int from pg_policies where schemaname=$1 and tablename=$2', ['public', table]), 0);
        for (const permission of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
          assert.equal(await scalar('select has_table_privilege($1,$2,$3)', ['service_role', `public.${table}`, permission]), ['SELECT', 'INSERT'].includes(permission));
          for (const role of ['anon', 'authenticated']) {
            assert.equal(await scalar('select has_table_privilege($1,$2,$3)', [role, `public.${table}`, permission]), false);
          }
        }
      }
      for (const signature of signatures) {
        assert.equal(await scalar('select prosecdef from pg_proc where oid=$1::regprocedure', [`public.${signature}`]), false);
        for (const role of ['anon', 'authenticated', 'service_role']) {
          assert.equal(await scalar('select has_function_privilege($1,$2,$3)', [role, `public.${signature}`, 'EXECUTE']), role === 'service_role');
        }
      }
      // grantee=0 is PUBLIC, which is not itself a role accepted by privilege helpers.
      assert.equal(await scalar(`select count(*)::int from pg_class c cross join lateral aclexplode(c.relacl) a
        where c.relname in ('pnl_inbound_cost_versions','pnl_inbound_cost_parts') and a.grantee=0`), 0);
      assert.equal(await scalar(`select count(*)::int from pg_proc p cross join lateral aclexplode(p.proacl) a
        where (p.proname like 'hub_pnl_inbound_%' or p.proname='hub_save_pnl_inbound_cost_mapping') and a.grantee=0`), 0);
      const f = await fixture();
      for (const role of ['anon', 'authenticated']) {
        await db.exec(`reset role; set role ${role}`);
        for (const table of tables) {
          await assert.rejects(() => db.exec(`select * from public.${table}`), /permission denied/);
          await assert.rejects(() => db.exec(`insert into public.${table} default values`), /permission denied/);
        }
        await assert.rejects(() => save(f.p), /permission denied/);
        await assert.rejects(() => basis(f.receipt), /permission denied/);
        await assert.rejects(() => snapshot(f.line.id), /permission denied/);
      }
      await db.exec('reset role; set role service_role');
    });

    console.log(`\n${count} inbound mapping SQL tests passed; disposable synthetic PGlite only.`);
  } finally { await db.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

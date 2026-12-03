// Execute the complete checked-in migration in disposable in-memory PostgreSQL.
// No live connection, credentials, migration rewrite, generated files or network.
// Run: D:/NODE.JS/node.exe scripts/test-profitability-inbound-order-sql.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { before, after, test } = require('node:test');
require('sucrase/register');
const { normaliseInboundOrderAnswer } = require('../src/lib/profitability-inbound-order-feed');
const { PGlite } = require(process.env.PGLITE_MODULE_PATH || 'D:/GITHUB/_test-tools/pglite/node_modules/@electric-sql/pglite');
const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203133221_pnl_inbound_cost_mappings.sql'), 'utf8');
const ACTOR = '11111111-1111-4111-8111-111111111111';
const BILL = '22222222-2222-4222-8222-222222222222';
const LINE = '33333333-3333-4333-8333-333333333333';
const SOURCE = 'nextrade-live';
let db;
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
const scalar = async (sql, params = []) => Object.values((await rows(sql, params))[0])[0];
const originalTables = () => scalar(`select jsonb_build_object(
  'bills',(select jsonb_agg(to_jsonb(b) order by id) from public.vendor_bills b),
  'lines',(select jsonb_agg(to_jsonb(l) order by id) from public.vendor_bill_lines l),
  'payments',(select jsonb_agg(to_jsonb(p) order by id) from public.vendor_bill_payments p),
  'receipts',(select jsonb_agg(to_jsonb(r) order by id) from public.wc_receipt_versions r))`);
const order = (id = '101') => ({ source: SOURCE, section: 'main', order_id: id, state: 'present',
  release_number: '1002-1159', status: 'shipped', shipped_date: '2026-06-24', is_draft: false, in_house_order: false,
  link_count: 1, read_complete: true, usable_for_costing: true, flags: [], source_scanned_weight_lb: 100,
  links: [{ link_id: '501', scan_in_id: '1001', receipt_id: '11', scan_in_weight_lb: 100 }] });
function proof(patch = {}) {
  return { source: SOURCE, requested_order_ids: ['101'], actor_id: ACTOR,
    started_at: '2026-12-03T14:00:00Z', generated_at: '2026-12-03T14:00:01Z', ok: true,
    orders: [order()], receipt_versions: [{ receipt_id: '11', version_no: 1, content_hash: 'synthetic-receipt-hash' }],
    error: null, ...patch };
}
async function insert(value) {
  return rows(`insert into public.pnl_inbound_order_reads
    (source,requested_order_ids,actor_id,started_at,generated_at,ok,orders,receipt_versions,error)
    values($1,$2::text[],$3::uuid,$4::timestamptz,$5::timestamptz,$6,$7::jsonb,$8::jsonb,$9) returning *`,
  [value.source, value.requested_order_ids, value.actor_id, value.started_at, value.generated_at,
    value.ok, JSON.stringify(value.orders), JSON.stringify(value.receipt_versions), value.error]);
}
async function asRole(role, fn) {
  assert(['anon', 'authenticated', 'service_role'].includes(role));
  await db.exec('set role ' + role);
  try { return await fn(); } finally { await db.exec('reset role'); }
}
async function rejectInsert(value) {
  await db.exec('begin; set local role service_role');
  try {
    await assert.rejects(() => insert(value), error => ['23502', '23514', '22023', '22P02'].includes(error.code),
      'Malformed proof was accepted by the actual schema');
  } finally { await db.exec('rollback'); }
}

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    -- Model a pre-existing public-schema sequence default grant. The migration
    -- must revoke unwanted grants, not assume a brand-new installation's ACLs.
    alter default privileges in schema public grant usage, select on sequences to anon, authenticated;
    create table public.users(id uuid primary key, role text);
    insert into public.users values('${ACTOR}', 'staff');
    create table public.vendor_bills(id uuid primary key, total_amount numeric, validation_status text);
    create table public.vendor_bill_lines(id uuid primary key, bill_id uuid references public.vendor_bills(id), amount numeric);
    create table public.vendor_bill_payments(id integer primary key, amount numeric);
    create table public.wc_receipt_versions(id bigserial primary key, source text not null, receipt_id text not null,
      version_no integer not null, content_hash text not null, state text not null, data jsonb,
      unique(source,receipt_id,version_no));
    insert into public.vendor_bills values('${BILL}', 125, 'unreviewed');
    insert into public.vendor_bill_lines values('${LINE}', '${BILL}', 125);
    insert into public.vendor_bill_payments values(1, 25);
    insert into public.wc_receipt_versions(source,receipt_id,version_no,content_hash,state,data)
      values('${SOURCE}','11',1,'synthetic-receipt-hash','present','{"id":"11","source":"nextrade-live"}');
    grant select on public.vendor_bills,public.vendor_bill_lines,public.vendor_bill_payments,public.wc_receipt_versions to service_role;
  `);
  await db.exec(migration);
});
after(async () => { if (db) await db.close(); });

test('entire real migration installs idempotently with the order-proof table, RLS, indexes and immutability triggers', async () => {
  await db.exec(migration);
  assert.equal(await scalar("select relrowsecurity from pg_class where oid='public.pnl_inbound_order_reads'::regclass"), true);
  const triggers = await rows("select tgname from pg_trigger where tgrelid='public.pnl_inbound_order_reads'::regclass and not tgisinternal order by tgname");
  assert.deepEqual(triggers.map(row => row.tgname), ['pnl_inbound_order_reads_no_change', 'pnl_inbound_order_reads_no_truncate']);
  const indexes = await rows("select indexname,indexdef from pg_indexes where tablename='pnl_inbound_order_reads'");
  assert(indexes.some(row => /source, id DESC/.test(row.indexdef)));
  assert(indexes.some(row => /USING gin \(requested_order_ids\)/.test(row.indexdef)));
  assert.equal(await scalar("select count(*)::int from pg_policy where polrelid='public.pnl_inbound_order_reads'::regclass"), 0);
});
test('anon and authenticated have no table privileges, including SELECT and INSERT', async () => {
  for (const role of ['anon', 'authenticated']) {
    for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
      assert.equal(await scalar('select has_table_privilege($1,\'public.pnl_inbound_order_reads\',$2)', [role, privilege]), false, role + ' ' + privilege);
    }
    await asRole(role, async () => {
      await assert.rejects(() => rows('select * from public.pnl_inbound_order_reads'), /permission denied/);
      await assert.rejects(() => insert(proof()), /permission denied/);
    });
  }
});
test('service role has only SELECT/INSERT on proof rows and no UPDATE/DELETE/TRUNCATE privilege', async () => {
  for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
    assert.equal(await scalar('select has_table_privilege(\'service_role\',\'public.pnl_inbound_order_reads\',$1)', [privilege]),
      ['SELECT', 'INSERT'].includes(privilege), privilege);
  }
  assert.equal(await scalar("select has_sequence_privilege('service_role','public.pnl_inbound_order_reads_id_seq','USAGE')"), true);
  assert.equal(await scalar("select has_sequence_privilege('service_role','public.pnl_inbound_order_reads_id_seq','SELECT')"), true);
  assert.equal(await scalar("select has_sequence_privilege('service_role','public.pnl_inbound_order_reads_id_seq','UPDATE')"), false);
});
test('sequence privilege defaults do not let anon/authenticated inspect or advance proof IDs', async () => {
  for (const role of ['anon', 'authenticated']) {
    await asRole(role, async () => {
      await assert.rejects(() => rows("select nextval('public.pnl_inbound_order_reads_id_seq')"), /permission denied/,
        role + ' can advance the proof sequence despite having no table access');
    });
    for (const privilege of ['USAGE', 'SELECT', 'UPDATE']) {
      assert.equal(await scalar('select has_sequence_privilege($1,\'public.pnl_inbound_order_reads_id_seq\',$2)', [role, privilege]), false,
        role + ' inherited ' + privilege + ' on proof sequence');
    }
  }
});
test('successful and failed evidence inserts are allowed without touching bills, payments or receipt history', async () => {
  const before = await originalTables();
  await asRole('service_role', async () => {
    const good = (await insert(proof()))[0];
    const failed = (await insert(proof({ ok: false, generated_at: null, orders: [], receipt_versions: [], error: 'Synthetic failed refresh' })))[0];
    assert(Number(failed.id) > Number(good.id)); assert.equal(good.ok, true); assert.equal(failed.ok, false);
    assert.equal(good.actor_id, ACTOR); assert.equal(good.source, SOURCE);
    assert.equal(good.receipt_versions[0].content_hash, 'synthetic-receipt-hash');
    assert(good.created_at); assert.equal((await rows('select * from public.pnl_inbound_order_reads where id=$1', [good.id])).length, 1);
  });
  assert.deepEqual(await originalTables(), before);
});

test('real warehouse timestamp format survives parser then actual service-role proof INSERT', async () => {
  const sourceDate = '2026-06-24 06:28:00';
  const feed = { ok: true, mode: 'order_ids', source: SOURCE, site: 'nextradeindustries.com',
    generated_at: '2026-12-03T14:00:01Z', truncated: false, truncated_ids: [], not_found_ids: [], items: [], lookups: {},
    order_manifests: [{ ...order(), shipped_date: sourceDate, is_draft: 0, in_house_order: 0 }],
    receipts: [{ id: 11, reference_number: 'TEST-LOAD', receipt_date: '2026-05-20', is_draf: 0,
      log_count: 1, item_count: 0, warehouse: { id: 1, name: 'Houston' } }],
    logs: [{ id: 1001, scan_in_inventory_id: 11, weight: 100, is_scan_out: 1, out_count: 1,
      out_order_id: 101, out_release_number: '1002-1159', out_status: 'shipped',
      out_shipped_date: sourceDate, out_in_house: 0, out_draft: 0 }] };
  const parsed = normaliseInboundOrderAnswer(feed, { source: SOURCE, host: feed.site }, ['101'],
    { now: Date.parse(feed.generated_at) });
  assert.equal(parsed.ok, true); assert.equal(parsed.complete, true);
  await asRole('service_role', async () => {
    const saved = (await insert(proof({ orders: parsed.orders, generated_at: parsed.generated_at })))[0];
    assert.equal(saved.orders[0].shipped_date, '2026-06-24');
    assert.equal(saved.orders[0].source_scanned_weight_lb, 100);
  });
  assert.equal(feed.order_manifests[0].shipped_date, sourceDate, 'Original feed is unchanged');
  assert.equal(parsed.receipts[0].logs[0].out_shipped_date, sourceDate, 'Raw receipt evidence is retained');
});
test('immutability triggers stop owner UPDATE, DELETE and TRUNCATE, not just low-privilege callers', async () => {
  const saved = (await insert(proof()))[0];
  const before = await rows('select * from public.pnl_inbound_order_reads order by id');
  for (const sql of ["update public.pnl_inbound_order_reads set error='rewritten' where id=" + saved.id,
    'delete from public.pnl_inbound_order_reads where id=' + saved.id, 'truncate public.pnl_inbound_order_reads']) {
    await assert.rejects(() => db.exec(sql), /INBOUND_FORBIDDEN: IMMUTABLE_HISTORY/);
    assert.deepEqual(await rows('select * from public.pnl_inbound_order_reads order by id'), before);
  }
});
test('service role cannot update/delete/truncate proof rows', async () => {
  await asRole('service_role', async () => {
    for (const sql of ["update public.pnl_inbound_order_reads set error='rewrite'", 'delete from public.pnl_inbound_order_reads',
      'truncate public.pnl_inbound_order_reads']) await assert.rejects(() => db.exec(sql), /permission denied/);
  });
});

for (const [label, patch] of [
  ['unknown source', { source: 'other-source' }], ['no requested orders', { requested_order_ids: [] }],
  ['more than 100 requested orders', { requested_order_ids: Array.from({ length: 101 }, (_, i) => String(i + 1)) }],
  ['missing actor', { actor_id: null }], ['missing start time', { started_at: null }], ['missing ok', { ok: null }],
  ['non-array orders', { orders: {} }], ['non-array receipt references', { receipt_versions: {} }],
  ['successful proof without snapshot time', { generated_at: null }], ['wrong number of orders', { orders: [] }],
  ['success carrying an error', { error: 'contradictory success' }],
  ['failure carrying orders', { ok: false, error: 'failed' }],
  ['failure carrying receipt references', { ok: false, orders: [], error: 'failed' }],
  ['failure without error', { ok: false, orders: [], receipt_versions: [] }]
]) test('schema rejects ' + label, async () => rejectInsert(proof(patch)));

for (const requested_order_ids of [[null], [''], ['0'], ['1002-1159'], ['101abc'], ['9007199254740992']]) {
  test('requested ID elements must be canonical safe positive numbers: ' + JSON.stringify(requested_order_ids), async () => {
    await rejectInsert(proof({ requested_order_ids }));
  });
}
test('requested IDs cannot repeat within one read', async () => {
  await rejectInsert(proof({ requested_order_ids: ['101', '101'], orders: [order(), order()] }));
});
test('positive proof cannot contain an empty order object with no identity or membership', async () => {
  await rejectInsert(proof({ orders: [{}] }));
});
for (const [label, stored] of [['wrong requested ID', order('999')], ['wrong source', { ...order(), source: 'nextrade-staging' }],
  ['wrong section', { ...order(), section: 'obsolete' }]]) {
  test('stored order identity must match request scope: ' + label, async () => {
    await rejectInsert(proof({ orders: [stored] }));
  });
}
test('usable order membership cannot have no receipt-version references', async () => {
  await rejectInsert(proof({ receipt_versions: [] }));
});

test('successful but unusable diagnostic reads and explicit missing orders remain appendable', async () => {
  await asRole('service_role', async () => {
    const diagnostic = { ...order(), usable_for_costing: false, read_complete: false, link_count: 2,
      flags: ['order_membership_incomplete'], source_scanned_weight_lb: null };
    assert.equal((await insert(proof({ orders: [diagnostic] })))[0].ok, true);
    const missing = { ...diagnostic, state: 'not_found', links: [], link_count: 0, release_number: null, status: null,
      shipped_date: null, is_draft: null, in_house_order: null, flags: ['order_not_found'] };
    assert.equal((await insert(proof({ orders: [missing], receipt_versions: [] })))[0].orders[0].usable_for_costing, false);
  });
});

test('scope constraints also apply to failed reads and reject noncanonical or multidimensional IDs', async () => {
  for (const requested_order_ids of [['01'], [' 101'], ['+101'], [['101']], [null]]) {
    await rejectInsert(proof({ requested_order_ids, ok: false, orders: [], receipt_versions: [], error: 'failed' }));
  }
});

test('receipt reference identities, versions, hashes, uniqueness and membership are checked', async () => {
  const ref = proof().receipt_versions[0];
  for (const receipt_versions of [[null], [{ ...ref, receipt_id: '0' }], [{ ...ref, version_no: '1' }],
    [{ ...ref, version_no: 0 }], [{ ...ref, version_no: 1.5 }], [{ ...ref, content_hash: null }],
    [{ ...ref, content_hash: ' ' }], [ref, ref], [{ ...ref, receipt_id: '99' }], [ref, { ...ref, receipt_id: '99' }]]) {
    await rejectInsert(proof({ receipt_versions }));
  }
});

test('usable orders cannot have empty, incomplete, duplicate, malformed or unreferenced memberships', async () => {
  const base = order(), link = base.links[0];
  for (const patch of [{ links: [], link_count: 0 }, { link_count: 2 }, { read_complete: false },
    { links: [link, link], link_count: 2 }, { links: [{ ...link, receipt_id: '99' }] },
    { links: [{ ...link, scan_in_id: null }] }, { links: [{ ...link, link_id: '0' }] }, { links: [null] }]) {
    await rejectInsert(proof({ orders: [{ ...base, ...patch }] }));
  }
});

test('usable orders require shipped, dated, non-draft, non-in-house evidence', async () => {
  for (const patch of [{ state: 'not_found' }, { is_draft: true }, { in_house_order: null }, { status: 'loading' },
    { release_number: '' }, { shipped_date: null }, { shipped_date: '2026-02-30' }]) {
    await rejectInsert(proof({ orders: [{ ...order(), ...patch }] }));
  }
});

test('two requested orders cannot duplicate order identities or claim the same usable pallet', async () => {
  await rejectInsert(proof({ requested_order_ids: ['101', '102'], orders: [order(), order()] }));
  await rejectInsert(proof({ requested_order_ids: ['101', '102'], orders: [order(), order('102')] }));
});

test('new validation functions are invoker-only and not executable by browser roles', async () => {
  for (const signature of ['public.hub_pnl_inbound_order_id_valid(text)',
    'public.hub_pnl_inbound_order_proof_valid(text,text[],boolean,jsonb,jsonb)']) {
    assert.equal(await scalar('select prosecdef from pg_proc where oid=$1::regprocedure', [signature]), false);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      assert.equal(await scalar("select has_function_privilege($1,$2,'EXECUTE')", [role, signature]), role === 'service_role');
    }
  }
});

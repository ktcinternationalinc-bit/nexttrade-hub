// Executes the real migration against disposable PGlite. No hosted DB or env files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const migrationPath = path.join(__dirname, '../supabase/migrations/20261203160940_pnl_estimate_snapshots.sql');
const migration = fs.readFileSync(migrationPath, 'utf8');
const actor = '00000000-0000-4000-8000-000000000001';
const otherActor = '00000000-0000-4000-8000-000000000002';
const staff = '00000000-0000-4000-8000-000000000003';
const setup = `create role anon; create role authenticated; create role service_role bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create table public.users(id uuid primary key,role text);
  insert into public.users values('${actor}','super_admin'),('${otherActor}','super_admin'),('${staff}','staff');
  create table public.vendor_bills(id int primary key,amount numeric); insert into public.vendor_bills values(1,123.45);
  create table public.vendor_bill_payments(id int primary key,amount numeric); insert into public.vendor_bill_payments values(1,100.00);
  create table public.wc_receipt_versions(id int primary key,weight numeric); insert into public.wc_receipt_versions values(1,5000);
  create table public.accounting_entries(id int primary key,amount numeric); insert into public.accounting_entries values(1,600.00);`;
const document = (month = '2026-06') => ({ schema_version: 1, kind: 'current_as_of', company_id: 'KTC', basis: 'profitability',
  currency: 'USD', month, period: { from: month + '-01', to: month + '-28' }, calculation_version: 'ktc-order-costs-v1',
  original_estimate: { available: false, reason: 'not_captured_contemporaneously' }, selection_revisions: [],
  current: { rows: [{ id: 'synthetic-order', cost_cents: null }], totals: { cost_cents: null }, orders: [] },
  reconstructed_baseline: { kind: 'reconstructed_current_rules', rows: [], totals: {}, orders: [] },
  capture_context: { read_started_at: '2026-12-03T15:00:00Z', read_finished_at: '2026-12-03T15:00:01Z' } });
const hash = d => createHash('sha256').update(JSON.stringify(d)).digest('hex');
const payload = (month = '2026-06', patch = {}) => {
  const d = document(month);
  return { company_id: 'KTC', month, currency: 'USD', expected_revision: 0, request_id: randomUUID(), actor,
    content_hash: hash(d), document: d, reason: 'Reviewed current-as-of monthly estimate', ...patch };
};
const financesSQL = `select jsonb_build_object(
  'users',(select jsonb_agg(to_jsonb(x) order by id) from public.users x),
  'bills',(select jsonb_agg(to_jsonb(x) order by id) from public.vendor_bills x),
  'payments',(select jsonb_agg(to_jsonb(x) order by id) from public.vendor_bill_payments x),
  'receipts',(select jsonb_agg(to_jsonb(x) order by id) from public.wc_receipt_versions x),
  'books',(select jsonb_agg(to_jsonb(x) order by id) from public.accounting_entries x)) result`;
module.exports = { migration, migrationPath, actor, otherActor, staff, setup, document, hash, payload, financesSQL };

async function main() {
  const { PGlite } = require(process.env.PGLITE_MODULE_PATH || 'D:/GITHUB/_test-tools/pglite/node_modules/@electric-sql/pglite');
  const db = new PGlite(); let count = 0;
  const scalar = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0])[0];
  const save = p => scalar('select public.hub_capture_pnl_estimate_snapshot($1::jsonb)', [JSON.stringify(p)]);
  const rows = () => scalar("select coalesce(jsonb_agg(to_jsonb(s) order by month,revision),'[]') from public.pnl_estimate_snapshots s");
  const owner = async fn => { await db.exec('reset role'); try { return await fn(); } finally { await db.exec('set role service_role'); } };
  const reject = async (p, code, message) => {
    const before = await rows();
    await assert.rejects(() => save(p), error => error.code === code && (!message || message.test(error.message)));
    assert.deepEqual(await rows(), before, 'rejected call cannot append or mutate snapshots');
  };
  const test = async (name, fn) => { await fn(); console.log(`PASS ${++count}: ${name}`); };
  try {
    await db.exec(setup);
    const beforeFinances = await scalar(financesSQL);
    await test('migration installs twice with no source-table changes', async () => {
      await db.exec(migration); await db.exec(migration);
      assert.deepEqual(await scalar(financesSQL), beforeFinances);
      assert.equal(await scalar("select count(*)::int from pg_trigger where tgname like 'pnl_estimate_snapshots_%'"), 3);
      await db.exec('set role service_role');
    });
    const first = payload(); let stored;
    await test('service RPC stores revision one, original-null evidence and authoritative capture time', async () => {
      const start = Date.now(); stored = await save(first);
      assert.equal(stored.ok, true); assert.equal(stored.replayed, false); assert.equal(stored.snapshot.revision, 1);
      assert.equal(stored.snapshot.actor, actor); assert.equal(stored.snapshot.request_id, first.request_id);
      assert.deepEqual(stored.snapshot.document, first.document); assert.equal(stored.snapshot.content_hash, first.content_hash);
      assert.ok(Date.parse(stored.snapshot.captured_at) >= start - 1000);
      assert.match(stored.snapshot.id, /^[a-f0-9-]{36}$/);
    });
    await test('same request before revision gate returns identical stored row', async () => {
      const replay = await save(first); assert.equal(replay.replayed, true); assert.deepEqual(replay.snapshot, stored.snapshot);
      assert.equal((await rows()).length, 1);
    });
    await test('new request advances revision; original retry still returns first after later capture', async () => {
      const second = await save(payload('2026-06', { expected_revision: 1 }));
      assert.equal(second.snapshot.revision, 2); assert.notEqual(second.snapshot.id, stored.snapshot.id);
      assert.deepEqual((await save(first)).snapshot, stored.snapshot);
    });
    await test('stale revision conflicts without modifying evidence', () => reject(payload(), 'PT409', /REVISION/));
    for (const [name, patch] of [
      ['actor', { actor: otherActor }], ['reason', { reason: 'Different reason' }], ['hash', { content_hash: 'a'.repeat(64) }],
      ['document', { document: { ...first.document, current: { ...first.document.current, totals: { cost_cents: 500 } } } }],
      ['expected revision', { expected_revision: 1 }],
      ['month', { month: '2026-07', document: document('2026-07') }]
    ]) await test('same request with changed ' + name + ' conflicts', () => reject({ ...first, ...patch }, 'PT409', /REQUEST_ID/));
    await test('second month has independent revision sequence', async () => assert.equal((await save(payload('2026-07'))).snapshot.revision, 1));
    for (const [name, change] of [
      ['wrong company', p => { p.company_id = 'NT'; }], ['wrong currency', p => { p.currency = 'CAD'; }],
      ['invalid month', p => { p.month = '2026-13'; }], ['missing document', p => { delete p.document; }],
      ['array document', p => { p.document = []; }], ['schema mismatch', p => { p.document.schema_version = 2; }],
      ['string schema', p => { p.document.schema_version = '1'; }], ['document identity', p => { p.document.month = '2026-07'; }],
      ['original estimate fiction', p => { p.document.original_estimate.available = true; }],
      ['schema missing rows', p => { delete p.document.current.rows; }], ['null orders', p => { p.document.current.orders = null; }],
      ['cash basis', p => { p.document.basis = 'cash'; }], ['invalid actual date', p => { p.document.period.to = '2026-06-31'; }],
      ['outside month', p => { p.document.period.to = '2026-07-01'; }], ['partial month start', p => { p.document.period.from = '2026-06-02'; }],
      ['short hash', p => { p.content_hash = 'a'; }], ['empty reason', p => { p.reason = '  '; }],
      ['overlong reason', p => { p.reason = 'a'.repeat(2001); }], ['negative revision', p => { p.expected_revision = -1; }],
      ['fraction revision', p => { p.expected_revision = 0.5; }], ['string revision', p => { p.expected_revision = '0'; }],
      ['overflow revision', p => { p.expected_revision = 2147483647; }], ['missing revision', p => { delete p.expected_revision; }],
      ['invalid actor', p => { p.actor = 'not-an-id'; }], ['invalid request', p => { p.request_id = 'not-an-id'; }],
      ['client timestamp', p => { p.captured_at = '2025-01-01'; }]
    ]) await test('reject ' + name, async () => { const p = payload(); change(p); await reject(p, 'PT400'); });
    await test('document 3MiB bound counts UTF-8 bytes, not characters', async () => {
      const p = payload(); p.document.capture_context.notes = String.fromCodePoint(0x20ac).repeat(1048576);
      await reject(p, 'PT400');
    });
    await test('document exactly 3MiB accepted; one additional byte rejected', async () => {
      const p = payload('2026-08'); p.document.capture_context.notes = '';
      const size = await scalar('select octet_length($1::jsonb::text)', [JSON.stringify(p.document)]);
      p.document.capture_context.notes = 'a'.repeat(3145728 - size); p.content_hash = hash(p.document);
      assert.equal((await save(p)).snapshot.revision, 1);
      p.document.capture_context.notes += 'a'; p.content_hash = hash(p.document); p.request_id = randomUUID(); p.expected_revision = 1;
      await reject(p, 'PT400');
    });
    await test('null, array and scalar RPC requests cannot create rows', async () => {
      for (const input of [null, [], 'invalid', 1]) await reject(input, 'PT400');
    });
    await test('non-superadmin and unknown actor denied even for service caller', async () => {
      await reject(payload('2026-08', { actor: staff }), 'PT403');
      await reject(payload('2026-08', { actor: randomUUID() }), 'PT403');
    });
    await test('service cannot directly insert, update, delete or truncate snapshots', async () => {
      for (const sql of ["insert into public.pnl_estimate_snapshots default values", "update public.pnl_estimate_snapshots set reason='tamper'",
        'delete from public.pnl_estimate_snapshots', 'truncate public.pnl_estimate_snapshots']) {
        await assert.rejects(() => db.exec(sql), e => e.code === '42501');
      }
    });
    await test('anon/auth cannot read or call RPC; RLS still denies after accidental SELECT grant', async () => {
      for (const role of ['anon', 'authenticated']) {
        await db.exec('reset role; set role ' + role);
        await assert.rejects(() => rows(), e => e.code === '42501');
        await assert.rejects(() => save(payload()), e => e.code === '42501');
        await db.exec('reset role; begin; grant select on public.pnl_estimate_snapshots to ' + role + '; set local role ' + role);
        assert.deepEqual(await rows(), []); await db.exec('rollback');
      }
      await db.exec('set role service_role');
    });
    await test('even table owner cannot update, delete or truncate retained evidence', async () => {
      const before = await rows();
      await owner(async () => {
        for (const sql of ["update public.pnl_estimate_snapshots set reason='tamper'", 'delete from public.pnl_estimate_snapshots', 'truncate public.pnl_estimate_snapshots'])
          await assert.rejects(() => db.exec(sql), e => e.code === 'PT409' && /IMMUTABLE/.test(e.message));
      });
      assert.deepEqual(await rows(), before);
    });
    await test('DB insert stamp overrides a backdated timestamp even for owner', async () => {
      const p = payload('2026-09'); const start = Date.now();
      const captured = await owner(() => scalar(`insert into public.pnl_estimate_snapshots
        (company_id,month,currency,revision,request_id,actor,captured_at,content_hash,document,reason)
        values('KTC',$1,'USD',1,$2,$3,'2025-01-01',$4,$5::jsonb,$6) returning captured_at`,
        [p.month,p.request_id,p.actor,p.content_hash,JSON.stringify(p.document),p.reason]));
      assert.ok(Date.parse(captured) >= start - 1000);
    });
    await test('capture function is hardened and privileged execution granted only to service', async () => {
      const info = await owner(() => scalar(`select jsonb_build_object('definer',prosecdef,'config',proconfig,
        'anon',has_function_privilege('anon',oid,'EXECUTE'),'auth',has_function_privilege('authenticated',oid,'EXECUTE'),
        'service',has_function_privilege('service_role',oid,'EXECUTE')) from pg_proc where proname='hub_capture_pnl_estimate_snapshot'`));
      assert.equal(info.definer, true); assert.deepEqual(info.config, ['search_path=""']);
      assert.equal(info.anon, false); assert.equal(info.auth, false); assert.equal(info.service, true);
    });
    await test('all financial, warehouse and user source rows remain identical', async () => assert.deepEqual(await owner(() => scalar(financesSQL)), beforeFinances));
    console.log(`${count} passed; 0 failed. Actual PGlite SQL; no hosted writes.`);
  } finally { await db.close(); }
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });

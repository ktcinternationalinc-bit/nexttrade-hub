// Actual multi-connection PostgreSQL, synthetic data only. Never accepts a URL
// or existing data directory. The local cluster is stopped; evidence is retained.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { randomUUID, randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { Client } = require('D:/GITHUB/_test-tools/epg/node_modules/pg');
const bin = 'D:/GITHUB/_test-tools/epg/node_modules/@embedded-postgres/windows-x64/native/bin';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pnl-inbound-concurrency-'));
const log = path.join(dir, 'postgres.log');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const output = text => fs.appendFileSync(log, String(text));
const source = 'nextrade-live';
const business = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
function command(name, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(path.join(bin, name + '.exe'), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', output); child.stderr.on('data', output);
    const timer = setTimeout(() => { child.kill(); reject(new Error(name + ' timed out')); }, 60000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(name + ' exit ' + code)); });
  });
}
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve)); return port;
}
async function main() {
  let server, admin, one, two, started = false, count = 0;
  const actor = randomUUID(), password = randomBytes(24).toString('hex');
  const data = path.join(dir, 'data'), pwfile = path.join(dir, 'synthetic-password');
  fs.writeFileSync(pwfile, password, { mode: 0o600 });
  const port = await freePort();
  const config = { host: '127.0.0.1', port, user: 'postgres', password, database: 'postgres', connectionTimeoutMillis: 1000 };
  const connect = async () => { const client = new Client(config); await client.connect(); return client; };
  const q = (client, sql, args = []) => client.query(sql, args);
  const save = (client, payload) => q(client, 'select public.hub_save_pnl_inbound_cost_mapping($1::jsonb) result', [JSON.stringify(payload)]);
  const latest = async () => (await q(admin, `select coalesce(jsonb_agg(to_jsonb(v) order by id),'[]') result
    from public.pnl_inbound_cost_versions v`)).rows[0].result;
  const finances = async () => (await q(admin, `select jsonb_build_object(
    'bills',(select jsonb_agg(to_jsonb(b) order by id) from vendor_bills b),
    'lines',(select jsonb_agg(to_jsonb(l) order by id) from vendor_bill_lines l),
    'receipts',(select jsonb_agg(to_jsonb(r) order by id) from wc_receipt_versions r)) result`)).rows[0].result;
  const test = async (name, run) => { await run(); console.log(`PASS ${++count}: ${name}`); };
  try {
    await command('initdb', ['-D', data, '-U', 'postgres', '--auth=scram-sha-256', '--pwfile=' + pwfile, '--encoding=UTF8', '--locale=C']);
    server = spawn(path.join(bin, 'postgres.exe'), ['-D', data, '-h', '127.0.0.1', '-p', String(port), '-c', 'fsync=off'],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', output); server.stderr.on('data', output);
    let startupError; server.once('error', error => { startupError = error; });
    for (let i = 0; i < 100; i++) {
      if (startupError) throw startupError;
      try { admin = await connect(); started = true; break; } catch { await wait(100); }
    }
    assert(admin, 'Local PostgreSQL did not start');
    console.log((await q(admin, 'select version()')).rows[0].version);
    await q(admin, `create role anon; create role authenticated; create role service_role bypassrls;
      grant usage on schema public to anon, authenticated, service_role;
      create table users(id uuid primary key,role text); insert into users values('${actor}','super_admin');
      create table vendor_bills(id uuid primary key,bill_date date,wave_business_id text,vendor_name text,
        bill_number text,bill_type text,shipment_direction text,release_number text,record_status text,currency text,
        disputed boolean,validation_status text,total_amount numeric,category text);
      create table vendor_bill_lines(id uuid primary key,bill_id uuid references vendor_bills(id),line_kind text,
        description text,qty numeric,unit text,amount numeric,cost_amount numeric);
      create table wc_receipt_versions(id bigserial primary key,source text,receipt_id text,version_no int,
        content_hash text,state text,data jsonb,fetched_at timestamptz default now(),unique(source,receipt_id,version_no));
      create schema hub_private;
      create function hub_private.bill_is_payroll(id uuid) returns boolean language sql as $$select false$$;
      revoke all on schema hub_private from public; grant usage on schema hub_private to service_role;
      revoke all on function hub_private.bill_is_payroll(uuid) from public;
      grant execute on function hub_private.bill_is_payroll(uuid) to service_role;
      grant select on users,vendor_bills,vendor_bill_lines,wc_receipt_versions to service_role;
      grant update(id) on vendor_bills,vendor_bill_lines to service_role;`);
    const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203133221_pnl_inbound_cost_mappings.sql'), 'utf8');
    await q(admin, migration); await q(admin, migration);
    one = await connect(); two = await connect();
    for (const client of [one, two]) await q(client, "set role service_role; set statement_timeout='10s'");
    const pid2 = (await q(two, 'select pg_backend_pid() pid')).rows[0].pid;
    const fixture = async (receiptId = randomUUID(), pounds = 60) => {
      const bill = randomUUID(), line = randomUUID(), hash = receiptId + '-v1';
      await q(admin, `insert into vendor_bills values($1,'2026-06-15',$2,'Synthetic carrier','TEST','trucking','inbound','R','active','USD',false,'pending',100,'transport')`, [bill, business]);
      await q(admin, `insert into vendor_bill_lines values($1,$2,'charge','Synthetic load',1,'load',100,100)`, [line, bill]);
      const receipt = { source, id: receiptId, state: 'present', read_complete: true, is_draf: 0,
        warehouse: { id: 'wh', name: 'USA' }, log_count: 1, logs: [{ id: receiptId + '-scan', weight: 100 }] };
      await q(admin, `insert into wc_receipt_versions(source,receipt_id,version_no,content_hash,state,data)
        values($1,$2,1,$3,'present',$4) on conflict do nothing`, [source, receiptId, hash, receipt]);
      const snapshot = (await q(admin, `select hub_pnl_inbound_bill_snapshot(to_jsonb(b),to_jsonb(l)) s
        from vendor_bills b join vendor_bill_lines l on l.bill_id=b.id where l.id=$1`, [line])).rows[0].s;
      return { bill_line_id: line, revision: 0, source, bill_snapshot: snapshot, actor, floor: null,
        reason: 'Synthetic concurrent allocation test', parts: [{ receipt_id: receiptId, receipt_version: 1,
          receipt_hash: hash, amount_cents: pounds * 100, covered_weight_lb: pounds, coverage_kind: pounds === 100 ? 'full_receipt' : 'partial_weight' }] };
    };
    const waiting = async () => {
      for (let i = 0; i < 100; i++) {
        const row = (await q(admin, 'select wait_event_type,wait_event from pg_stat_activity where pid=$1', [pid2])).rows[0];
        if (row?.wait_event_type === 'Lock') return row;
        await wait(20);
      }
      throw new Error('Second connection never waited on an actual database lock');
    };
    const race = async (first, second, expectedError) => {
      const before = await finances();
      await q(one, 'begin'); await save(one, first);
      const pending = save(two, second).then(value => ({ value }), error => ({ error }));
      try { assert.equal((await waiting()).wait_event, 'advisory'); }
      finally { await q(one, 'commit'); }
      const result = await pending;
      if (expectedError) assert.match(result.error?.message || '', expectedError);
      else assert.equal(result.error, undefined);
      assert.deepEqual(await finances(), before, 'Cost mappings must not edit source financial or receipt rows');
    };
    await test('two connections editing the same revision serialize and stale writer fails', async () => {
      const first = await fixture(); const before = (await latest()).length;
      await race(first, first, /INBOUND_CONFLICT: REVISION/);
      assert.equal((await latest()).length, before + 1);
    });
    await test('different bill lines cannot concurrently claim 120 lb of a 100 lb receipt', async () => {
      const id = randomUUID(), first = await fixture(id, 60), second = await fixture(id, 60);
      const before = (await latest()).length;
      await race(first, second, /INBOUND_WEIGHT_OVERALLOCATED/);
      assert.equal((await latest()).length, before + 1);
    });
    await test('valid 60/40 receipt split succeeds after lock and conserves full 100 lb', async () => {
      const id = randomUUID(), first = await fixture(id, 60), second = await fixture(id, 40);
      const before = (await latest()).length; await race(first, second);
      assert.equal((await latest()).length, before + 2);
      const totals = (await q(admin, `select sum(covered_weight_lb)::text pounds,sum(amount_cents)::text cents
        from pnl_inbound_cost_parts where receipt_id=$1`, [id])).rows[0];
      assert.deepEqual(totals, { pounds: '100.000000', cents: '10000' });
    });
    await test('rollback releases capacity without leaving partial history', async () => {
      const id = randomUUID(), first = await fixture(id, 60), second = await fixture(id, 100);
      const before = (await latest()).length; await q(one, 'begin'); await save(one, first);
      const pending = save(two, second).then(value => ({ value }), error => ({ error }));
      try { await waiting(); } finally { await q(one, 'rollback'); }
      assert.equal((await pending).error, undefined); assert.equal((await latest()).length, before + 1);
    });
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ passed: count, source: 'synthetic local PostgreSQL16', hostedWrites: false, port, stoppedOnExit: true }, null, 2));
    console.log(`${count} actual concurrent-writer checks passed. Evidence: ${dir}`);
  } finally {
    for (const client of [one, two, admin]) if (client) await client.end().catch(() => {});
    if (started) await command('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
    else if (server && server.exitCode === null) server.kill();
  }
}
main().catch(error => { console.error(error); console.error('Evidence: ' + dir); process.exitCode = 1; });

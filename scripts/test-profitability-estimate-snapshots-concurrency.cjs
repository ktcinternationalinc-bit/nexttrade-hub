// Real concurrent connections to a new loopback-only temporary PostgreSQL cluster.
// Never accepts hosted URLs or existing data directories. The cluster is stopped
// on exit and retained with its logs as test evidence.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { randomUUID, randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { Client } = require('D:/GITHUB/_test-tools/epg/node_modules/pg');
const { migration, setup, payload, otherActor, financesSQL } = require('./test-profitability-estimate-snapshots-sql.cjs');
const bin = 'D:/GITHUB/_test-tools/epg/node_modules/@embedded-postgres/windows-x64/native/bin';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pnl-estimate-concurrency-'));
const output = data => fs.appendFileSync(path.join(dir, 'postgres.log'), String(data));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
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
  const socket = net.createServer();
  await new Promise((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
  const port = socket.address().port; await new Promise(resolve => socket.close(resolve)); return port;
}
async function main() {
  const records = []; let server, admin, one, two, started = false;
  const data = path.join(dir, 'data'), pwfile = path.join(dir, 'synthetic-password');
  const password = randomBytes(24).toString('hex'); fs.writeFileSync(pwfile, password, { mode: 0o600 });
  const port = await freePort();
  const config = { host: '127.0.0.1', port, user: 'postgres', password, database: 'postgres', connectionTimeoutMillis: 1000 };
  const connect = async () => { const client = new Client(config); await client.connect(); return client; };
  const q = (client, sql, args = []) => client.query(sql, args);
  const save = async (client, p) => (await q(client, 'select public.hub_capture_pnl_estimate_snapshot($1::jsonb) result', [JSON.stringify(p)])).rows[0].result;
  const snapshots = async () => (await q(admin, "select coalesce(jsonb_agg(to_jsonb(s) order by month,revision),'[]') result from public.pnl_estimate_snapshots s")).rows[0].result;
  const test = async (name, fn) => { await fn(); records.push({ name, passed: true }); console.log('PASS ' + records.length + ': ' + name); };
  try {
    await command('initdb', ['-D', data, '-U', 'postgres', '--auth=scram-sha-256', '--pwfile=' + pwfile, '--encoding=UTF8', '--locale=C']);
    server = spawn(path.join(bin, 'postgres.exe'), ['-D', data, '-h', '127.0.0.1', '-p', String(port), '-c', 'fsync=off'],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', output); server.stderr.on('data', output);
    let startupError; server.once('error', error => { startupError = error; });
    for (let n = 0; n < 100; n++) {
      if (startupError) throw startupError;
      try { admin = await connect(); started = true; break; } catch { await wait(100); }
    }
    assert.ok(admin, 'Temporary PostgreSQL did not start');
    const version = (await q(admin, 'select version()')).rows[0].version; console.log(version);
    await q(admin, setup); await q(admin, migration); await q(admin, migration);
    const beforeFinances = (await q(admin, financesSQL)).rows[0].result;
    one = await connect(); two = await connect();
    for (const client of [one, two]) await q(client, "set role service_role; set statement_timeout='10s'");
    const pid = (await q(two, 'select pg_backend_pid() pid')).rows[0].pid;
    const waiting = async () => {
      for (let n = 0; n < 100; n++) {
        const row = (await q(admin, 'select wait_event_type,wait_event from pg_stat_activity where pid=$1', [pid])).rows[0];
        if (row?.wait_event_type === 'Lock') { assert.equal(row.wait_event, 'advisory'); return; }
        await wait(20);
      }
      throw new Error('Competing connection did not reach an actual advisory-lock wait');
    };
    const race = async (a, b, rollback = false) => {
      await q(one, 'begin'); const first = await save(one, a);
      const pending = save(two, b).then(result => ({ result }), error => ({ error }));
      try { await waiting(); } finally { await q(one, rollback ? 'rollback' : 'commit'); }
      return { first, second: await pending };
    };
    await test('same month/CAS, different requests: one captured and stale concurrent writer PT409', async () => {
      const before = (await snapshots()).length;
      const { second } = await race(payload('2026-01'), payload('2026-01'));
      assert.equal(second.error?.code, 'PT409'); assert.match(second.error.message, /REVISION/);
      assert.equal((await snapshots()).length, before + 1);
    });
    await test('simultaneous exact request retries return one identical immutable snapshot', async () => {
      const p = payload('2026-02'), before = (await snapshots()).length;
      const { first, second } = await race(p, p);
      assert.equal(second.error, undefined); assert.equal(second.result.replayed, true);
      assert.deepEqual(second.result.snapshot, first.snapshot); assert.equal((await snapshots()).length, before + 1);
    });
    await test('simultaneous duplicate request with different actor rejects, never replays private evidence', async () => {
      const p = payload('2026-03'), before = (await snapshots()).length;
      const { second } = await race(p, { ...p, actor: otherActor });
      assert.equal(second.error?.code, 'PT409'); assert.match(second.error.message, /REQUEST_ID/);
      assert.equal((await snapshots()).length, before + 1);
    });
    await test('same request with different month serializes globally and rejects conflict', async () => {
      const p = payload('2026-04'), before = (await snapshots()).length;
      const { second } = await race(p, payload('2026-05', { request_id: p.request_id }));
      assert.equal(second.error?.code, 'PT409'); assert.match(second.error.message, /REQUEST_ID/);
      assert.equal((await snapshots()).length, before + 1);
      assert.equal((await snapshots()).filter(row => row.month === '2026-05').length, 0);
    });
    await test('rollback releases request/month locks and leaves no ghost revision', async () => {
      const p = payload('2026-06'), before = (await snapshots()).length;
      const { second } = await race(p, p, true);
      assert.equal(second.error, undefined); assert.equal(second.result.replayed, false);
      assert.equal(second.result.snapshot.revision, 1); assert.equal((await snapshots()).length, before + 1);
    });
    await test('explicit next revision can follow a concurrent first commit without overwriting it', async () => {
      const { first, second } = await race(payload('2026-07'), payload('2026-07', { expected_revision: 1 }));
      assert.equal(second.error, undefined); assert.equal(first.snapshot.revision, 1); assert.equal(second.result.snapshot.revision, 2);
      assert.notEqual(first.snapshot.id, second.result.snapshot.id);
    });
    await test('different months do not block one another', async () => {
      await q(one, 'begin'); await save(one, payload('2026-08'));
      try {
        await q(two, "set statement_timeout='1s'");
        assert.equal((await save(two, payload('2026-09'))).snapshot.revision, 1);
      } finally { await q(one, 'commit'); await q(two, "set statement_timeout='10s'"); }
    });
    await test('native PostgreSQL role/immutability protections reject direct edits', async () => {
      const before = await snapshots();
      await assert.rejects(() => q(one, "update public.pnl_estimate_snapshots set reason='altered'"), e => e.code === '42501');
      await assert.rejects(() => q(admin, 'delete from public.pnl_estimate_snapshots'), e => e.code === 'PT409');
      await assert.rejects(() => q(admin, 'truncate public.pnl_estimate_snapshots'), e => e.code === 'PT409');
      await q(two, 'reset role; set role authenticated');
      await assert.rejects(() => save(two, payload('2026-10')), e => e.code === '42501');
      await assert.rejects(() => q(two, 'select * from public.pnl_estimate_snapshots'), e => e.code === '42501');
      await q(two, 'reset role; set role service_role'); assert.deepEqual(await snapshots(), before);
    });
    await test('all source financial, receipt and actor rows unchanged after concurrent operations', async () => {
      assert.deepEqual((await q(admin, financesSQL)).rows[0].result, beforeFinances);
    });
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ version, passed: records.length, failed: 0, tests: records,
      hostedWrites: false, loopbackOnly: true, port, stoppedOnExit: true }, null, 2));
    console.log(`${records.length} passed; 0 failed. Actual simultaneous PostgreSQL connections. Evidence: ${dir}`);
  } finally {
    for (const client of [one, two, admin]) if (client) await client.end().catch(() => {});
    if (started) await command('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
    else if (server && server.exitCode === null) server.kill();
  }
}
main().catch(error => { console.error(error); console.error('Evidence: ' + dir); process.exitCode = 1; });

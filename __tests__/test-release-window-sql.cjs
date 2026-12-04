// Maintenance window SQL (Max, 4 Dec 2026) executed on a throwaway PGlite database together with the real
// release history SQL: runs twice, append-only, one request per state, one result per request, browser roles locked out.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const root = path.join(__dirname, '..');
let count = 0;
function ok(value, label) { assert.ok(value, label); console.log('PASS ' + label); count++; }
(async () => {
  const db = new PGlite();
  try {
    await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;");
    await db.exec(fs.readFileSync(path.join(root, 'sql/v55-83-YJ-release-signoffs.sql'), 'utf8'));
    await db.exec(fs.readFileSync(path.join(root, 'sql/warehouse-release-execution.sql'), 'utf8'));
    const sql = fs.readFileSync(path.join(root, 'sql/release-maintenance-window.sql'), 'utf8');
    await db.exec(sql); await db.exec(sql);
    ok(true, 'window SQL runs twice');
    const q = async (text, args = []) => (await db.query(text, args)).rows;
    const user = '00000000-0000-0000-0000-000000000001';
    await db.exec('SET ROLE service_role');
    const go = await q("select * from release_enqueue($1::jsonb, $2::jsonb)", [JSON.stringify([{ item_id: 'wh-oq-rolls', action: 'go', sha: 'a'.repeat(40), approval_text: 'Approved: deploy exact build', signed_by: user, signed_by_name: 'Max', detail: { execution: 'warehouse-worker-v1' } }]), JSON.stringify({ 'wh-oq-rolls': 0 })]);
    const reqId = go[0].id;
    const open = await q("insert into release_windows (request_id, action, after_id, signed_by, signed_by_name) values ($1,'open',0,$2,'Max') returning id", [reqId, user]);
    ok(open.length === 1, 'super admin request saved');
    await assert.rejects(q("insert into release_windows (request_id, action, after_id, signed_by) values ($1,'open',0,$2)", [reqId, user]), /duplicate key/);
    ok(true, 'second request from the same screen state refused');
    await assert.rejects(q("insert into release_windows (request_id, action, after_id) values ($1,'open',1)", [reqId]), /rw_who/);
    ok(true, 'request without a signer refused');
    await assert.rejects(q("insert into release_windows (request_id, action, ref_id) values ($1,'opened',$2)", [reqId, open[0].id]), /rw_who/);
    ok(true, 'result without the worker name refused');
    await q("insert into release_windows (request_id, action, ref_id, recorded_by, detail) values ($1,'opened',$2,'office-worker','{\"note\":\"ok\"}')", [reqId, open[0].id]);
    await assert.rejects(q("insert into release_windows (request_id, action, ref_id, recorded_by) values ($1,'open_failed',$2,'office-worker')", [reqId, open[0].id]), /duplicate key/);
    ok(true, 'only one result per request row');
    await assert.rejects(q("insert into release_windows (request_id, action, after_id, signed_by) values ($1,'reboot',5,$2)", [reqId, user]), /rw_action_ok/);
    ok(true, 'unknown action refused');
    await assert.rejects(q("insert into release_windows (request_id, action, after_id, signed_by) values (999999,'close',5,$1)", [user]), /foreign key/);
    ok(true, 'must name a real release request');
    await assert.rejects(q("update release_windows set detail='{}'::jsonb"), /RELEASE_SIGNOFF_LOCKED/);
    await assert.rejects(q("delete from release_windows"), /RELEASE_SIGNOFF_LOCKED/);
    ok(true, 'rows are never changed or deleted');
    await db.exec('RESET ROLE; SET ROLE authenticated');
    await assert.rejects(q('select * from release_windows'), /permission denied/);
    await assert.rejects(q("insert into release_windows (request_id, action, after_id, signed_by) values (1,'open',9,$1)", [user]), /permission denied/);
    ok(true, 'signed-in browser role cannot read or write');
    await db.exec('RESET ROLE; SET ROLE anon');
    await assert.rejects(q('select * from release_windows'), /permission denied/);
    ok(true, 'anonymous role cannot read');
    await db.exec('RESET ROLE');
    const before = await q("select count(*)::int n from release_signoffs");
    ok(before[0].n === 1, 'release history untouched by the window SQL');
    console.log(count + ' window SQL checks passed');
  } finally { await db.close(); }
})().catch(err => { console.error(err); process.exit(1); });

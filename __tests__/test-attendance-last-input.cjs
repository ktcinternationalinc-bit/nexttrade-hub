// The real PostgreSQL engine is not part of the Hub's packages: it stands in the test tools folder (or in PGLITE_DIR).
const {PGlite} = require('node:module').createRequire(require('node:path').join(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'))('@electric-sql/pglite');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const id = n => "'00000000-0000-4000-8000-" + String(n).padStart(12,'0') + "'";
const [boss,person,other] = [1,2,3].map(id);
async function test() {
  const db = new PGlite();
  try {
    await db.exec(`
      create role service_role; create role anon; create role authenticated;
      create schema hub_private;
      create table public.users(id uuid, reports_to uuid, active boolean);
      create table hub_private.attendance_sessions(source text,id uuid,user_id uuid,started_at timestamptz,ended_at timestamptz,logout_reason text);
      create table hub_private.attendance_windows(source text,session_id uuid,last_activity_at timestamptz);
      grant usage on schema hub_private to service_role;
      grant select on public.users,hub_private.attendance_windows,hub_private.attendance_sessions to service_role;
      insert into users values (${boss},null,true),(${person},${boss},true),(${other},null,true);
      insert into hub_private.attendance_sessions values
        ('hub',${person},${person},'2024-12-17 14:00Z','2024-12-17 22:00Z','auto_timeout'),
        ('warehouse',${person},${person},'2024-12-17 14:30Z','2024-12-17 21:00Z','manual'),
        ('hub',${other},${other},'2024-12-17 13:00Z',null,null),
        ('hub',${boss},${person},'2024-12-19 04:30Z','2024-12-19 05:55Z','auto_timeout');
      insert into hub_private.attendance_windows values
        ('hub',${person},'2024-12-17 21:15Z'),('warehouse',${person},'2024-12-17 20:55Z'),
        ('hub',${other},'2024-12-17 22:15Z'),('hub',${boss},'2024-12-19 04:55Z'),('hub',${boss},'2024-12-19 05:10Z');
    `);
    await db.exec(fs.readFileSync('supabase/attendance-last-input.sql','utf8'));
    const read = async (reporter, to='2024-12-19') => (await db.query(`
      select date::text as day, to_char(last_input_at at time zone 'America/New_York','HH24:MI') as last
      from public.attendance_last_input('2024-12-17','${to}',${reporter}) order by date
    `)).rows;
    for (const role of ['anon','authenticated']) {
      await db.exec('set role '+role);
      await assert.rejects(read('null'),/permission denied/);
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    assert.deepEqual(await read(boss),[
      {day:'2024-12-17',last:'16:15'},{day:'2024-12-18',last:'23:55'},{day:'2024-12-19',last:'00:10'}
    ]);
    assert.equal((await read('null')).length,4);
    assert.equal((await read(boss,'2024-12-18')).length,2);
    console.log('PASS input vs timeout, concurrent sources, midnight, reporting scope and grants');
  } finally { await db.close(); }
}
test().catch(e=>{console.error(e);process.exitCode=1;});

// The attendance reading that took 5 seconds: the faster one must give exactly the same numbers, and the undo must bring the old one back.
// Real PostgreSQL in memory (PGlite), invented people. Run with NODE_PATH pointing to a folder that has @electric-sql/pglite.
const assert=require('node:assert/strict');
let pglite=null;
try { pglite=require('@electric-sql/pglite'); } catch { console.log('SKIP test-attendance-speed-db: PGlite is not here'); }
const {PEOPLE,open,world,fill,speed,undo,DAY}=require('./helpers/attendance-db');
const day=t=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(t);
let checks=0; const ok=(value,name)=>{ assert.ok(value,name); checks++; };

async function main() {
  const db=await open(pglite), one=async (q,args=[])=>(await db.query(q,args)).rows[0], now=Date.now();
  const text=async ()=>one("select md5(p.prosrc) days,md5(pg_get_viewdef('hub_private.graded_windows_31'::regclass)) windows,(select count(*)::int from pg_indexes where indexname='session_activity_sessions_signed_out') idx from pg_proc p where p.oid='public.session_activity_day_details(date,date,uuid)'::regprocedure");
  const older=await one("select md5(pg_get_viewdef('hub_private.older_windows'::regclass)) v");
  const before=await text();
  ok(before.days==='435a070546e14b1a0723b04c49b56c3d','the undo holds the reading exactly as it was live on 31 December 2026');
  ok(before.windows===older.v,'the copy under another name is the same reading');

  await db.exec(speed());
  const after=await text();
  ok(after.days!==before.days && after.windows!==before.windows && after.idx===1,'the script changes both readings and adds the index');
  await db.exec(speed());
  ok(JSON.stringify(await text())===JSON.stringify(after),'it can be run a second time');

  const same=async (fresh,old)=>one(`with a as materialized (select * from ${fresh}), b as materialized (select * from ${old}) select (select count(*)::int from a) n,
    (select count(*)::int from (select * from a except all select * from b) x)+(select count(*)::int from (select * from b except all select * from a) y) other`);
  const ranges=[['2000-01-01',day(now)],[day(now),day(now)],[day(now-DAY),day(now-DAY)],[day(now-DAY),day(now)],[day(now-6*DAY),day(now-2*DAY)]];
  const seen={rows:0,logins:0,signedOut:0,covered:0,meetings:0};
  for(let seed=1;seed<=24;seed++) {
    await fill(db,world(seed));
    const who=[null,...PEOPLE.map(p=>p.id)];
    for(const [i,[from,to]] of ranges.entries()) for(const person of i ? [null,who[1+seed%4]] : who) {
      const args="('"+from+"','"+to+"',"+(person ? "'"+person+"'" : 'null')+')', r=await same('session_activity_day_details'+args,'older_day_details'+args);
      ok(r.other===0,'same days, world '+seed+' '+args); seen.rows+=r.n;
      const l=await same('session_activity_log'+args,'older_log'+args); ok(l.other===0,'same sign-ins, world '+seed+' '+args); seen.logins+=l.n;
    }
    for(const person of who) { const args='('+(person ? "'"+person+"'" : 'null')+')', r=await same('session_supervisor_summary_30'+args,'older_summary_30'+args); ok(r.other===0 && r.n>0,'same summary, world '+seed+' '+args); }
    const r=await same('hub_private.graded_windows_31','hub_private.older_windows'); ok(r.other===0,'same active time with meetings, world '+seed);
    const c=await one(`select (select coalesce(sum(signed_out_sessions),0)::int from session_activity_day_details('2000-01-01','${day(now)}',null)) out_n,
      (select count(distinct (user_id,least(coalesce(ended_at,last_activity_at+interval '45 minutes'),now())))::int from hub_private.attendance_sessions where coalesce(ended_at,last_activity_at+interval '45 minutes')<=now()) all_n,
      (select count(*)::int from hub_private.meeting_periods_31) m`);
    seen.signedOut+=c.out_n; seen.covered+=c.all_n-c.out_n; seen.meetings+=c.m;
  }
  ok(seen.rows>1000 && seen.signedOut>200 && seen.covered>200 && seen.meetings>15,'the invented weeks really hold what is compared: '+JSON.stringify(seen));

  // the edge itself: ends in the moment another one starts, ends together with another one, lies inside another one
  const p=PEOPLE[3].id, s=(n,a,b)=>['hub','00000009-0000-4000-8000-00000000000'+n,p,'2026-12-20T'+a+'Z','2026-12-20T'+a+'Z','2026-12-20T'+b+'Z','manual'];
  await fill(db,{sessions:[s(1,'14:00:00','15:00:00'),s(2,'15:00:00','16:00:00'),s(3,'15:30:00','16:00:00'),s(4,'17:00:00','18:00:00'),s(5,'17:10:00','17:20:00')],windows:[],inputs:[],older:[],events:[],checkins:[],lengths:[]});
  const edge=await one("select signed_out_sessions::int n,logged_in_seconds::int l from session_activity_day_details('2026-12-20','2026-12-20',null)"), edgeBefore=await one("select signed_out_sessions::int n,logged_in_seconds::int l from older_day_details('2026-12-20','2026-12-20',null)");
  assert.deepEqual(edge,edgeBefore); assert.deepEqual(edge,{n:2,l:10800}); checks++;

  // people who can read it: only the server
  const rights=await one("select has_function_privilege('service_role','public.session_supervisor_summary_30(uuid)','execute') s,has_function_privilege('authenticated','public.session_supervisor_summary_30(uuid)','execute') a");
  ok(rights.s && !rights.a,'only the server may read it');

  // Copied from a Windows file the lines end in another way: running it again and taking it back must work all the same.
  const windows=text=>text.replace(/\n/g,String.fromCharCode(13)+'\n');
  await db.exec(windows(speed())); await db.exec(windows(speed())); await db.exec(windows(undo())); checks++;
  await db.exec(speed());
  await db.exec(undo());
  ok(JSON.stringify(await text())===JSON.stringify(before),'the undo brings back exactly what was there');
  await db.exec(speed());
  await db.exec("create or replace function public.session_activity_day_details(p_from date,p_to date,p_reporter uuid default null) returns table(user_id uuid,date date,logged_in_seconds bigint,active_seconds bigint,idle_seconds bigint,last_activity_at timestamptz,signed_out_sessions bigint,automatic_sign_outs bigint,idle_periods jsonb) language sql stable set search_path='' as $$ select null::uuid,null::date,0::bigint,0::bigint,0::bigint,null::timestamptz,0::bigint,0::bigint,'[]'::jsonb $$");
  for(const script of [speed(),undo()]) { await assert.rejects(db.exec(script),/changed in the meantime/); await db.exec('rollback'); checks++; }
  await db.close();
  console.log('PASS test-attendance-speed-db: '+checks+' checks, '+JSON.stringify(seen));
}
if(pglite) main().catch(e=>{ console.error('FAIL',e.message,e.where||''); process.exit(1); });

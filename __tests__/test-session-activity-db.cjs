// In-memory PostgreSQL test with synthetic Hub and Warehouse sessions.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
(async () => {
  const db=new PGlite();
  const user='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', other='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create table users(id uuid primary key,name text,role text,email text,active boolean,reports_to uuid);
    create table user_sessions(user_id uuid,login_at timestamptz,last_active timestamptz,last_seen timestamptz,logout_at timestamptz);
    insert into users values ('${user}','Team','employee','employee@example.test',true,null);`);
  await db.exec(fs.readFileSync('supabase/session-activity.sql','utf8'));
  const first=async query=>(await db.query(query)).rows[0];
  const status=async ()=>(await first('select * from session_activity_presence()')).status;
  const record=async (source,action)=>first(`select * from record_session_activity('${source}','${source==='hub'?user:other}','${user}','${action}',null)`);
  assert.equal(await status(),'signed_out');
  await db.exec(`insert into user_sessions values ('${user}',now()-interval '20 min',now(),now(),null)`);
  assert.equal(await status(),'active');
  await db.exec("update user_sessions set last_active=now()-interval '12 min'");
  assert.equal(await status(),'idle');
  await db.exec("update user_sessions set last_active=now()");
  await record('hub','start');
  assert.equal(await status(),'active');
  const age=async n=>db.exec(`update session_activity_sessions set started_at=now()-interval '${n} min',last_activity_at=now()-interval '${n} min';
    update session_activity_windows set started_at=now()-interval '${n} min',last_activity_at=now()-interval '${n} min'`);
  await age(4);
  assert.equal(await status(),'active');
  await age(5);
  assert.equal(await status(),'idle');
  await record('warehouse','start');
  assert.equal(await status(),'active');
  await age(46);
  assert.equal(await status(),'signed_out');
  assert.equal((await record('hub','activity')).logout_reason,'auto_timeout');
  const period="(current_date-2,current_date+1,null)";
  assert.equal((await first('select count(*)::int n from session_activity_log'+period)).n,2);
  assert.equal((await first('select count(*)::int n from session_activity_log(current_date-2,current_date+1,\''+other+'\')')).n,0);
  const totals=await first('select sum(logged_in_seconds)::int l,sum(active_seconds)::int a,sum(idle_seconds)::int i from session_activity_days'+period);
  assert.deepEqual(totals,{l:2700,a:300,i:2400});
  assert.equal((await first('select sum(automatic_sign_outs)::int n from session_activity_days'+period)).n,1);
  const timedOut=await first('select * from session_activity_log'+period);
  assert.equal(timedOut.logout_reason,'auto_timeout');
  assert.equal(timedOut.idle_periods[0].seconds,2400);
  assert.equal(timedOut.idle_periods[0].returned_at,null);
  await db.exec("update session_activity_sessions set ended_at=null,logout_reason=null");
  await age(15);
  await record('hub','activity');
  const back=await first("select * from session_activity_log"+period+" where source='hub'");
  assert.equal(back.idle_periods.length,1);
  assert.ok(back.idle_periods[0].returned_at && Math.abs(back.idle_periods[0].seconds-600)<3);
  assert.equal((await record('hub','logout')).logout_reason,'manual');
  await db.exec("alter table users add column created_at timestamptz default now();alter table user_sessions add column date date, add column logout_reason text");
  await db.exec(fs.readFileSync('supabase/session-supervisor-summary.sql','utf8'));
  await db.exec(`insert into user_sessions(user_id,date,login_at,logout_at,logout_reason)
    values ('${user}','2025-01-06','2025-01-06 14:00Z','2025-01-06 16:00Z','auto_timeout'),
           ('${user}','2025-01-06','2025-01-06 15:00Z','2025-01-06 17:00Z','manual')`);
  // Two simultaneous apps, two separate idle intervals (15 + 27 minutes).
  await db.exec(`insert into session_activity_sessions(source,id,user_id,started_at,last_activity_at,ended_at,logout_reason)
    select app,'cccccccc-cccc-4ccc-accc-cccccccccccc','${user}','2025-05-08 13:00Z','2025-05-08 13:52Z','2025-05-08 13:53Z','manual'
    from unnest(array['hub','warehouse']) app`);
  await db.exec(`insert into session_activity_windows(source,session_id,started_at,last_activity_at)
    select s.source,s.id,t,t from session_activity_sessions s
    cross join unnest(array['2025-05-08 13:00Z','2025-05-08 13:20Z','2025-05-08 13:52Z']::timestamptz[]) t
    where s.id='cccccccc-cccc-4ccc-accc-cccccccccccc'`);
  const daily=await first("select * from session_activity_days('2025-05-08','2025-05-08',null)");
  assert.equal(daily.idle_seconds,42*60);
  assert.equal(daily.logged_in_seconds,53*60);
  const detail=await first("select * from session_activity_log('2025-05-08','2025-05-08',null)");
  assert.deepEqual(detail.idle_periods.map(p=>p.seconds),[900,1620]);
  const summary=await first('select * from session_supervisor_summary(null)');
  assert.equal(summary.days.find(d=>d.date==='2025-05-08').idle,2520);
  assert.equal(summary.days[0].logged,10800);
  assert.equal(summary.days[0].idle,null);
  assert.equal(summary.days[0].timeouts,1);
  // A fractional return time followed by more work must not round idle up.
  await db.exec("update session_activity_windows set started_at=started_at+interval '0.75 seconds',last_activity_at=last_activity_at+interval '0.75 seconds' where started_at='2025-05-08 13:52Z'");
  const readDay=()=>first("select * from session_activity_days('2025-05-08','2025-05-08',null)");
  assert.equal((await readDay()).idle_seconds,2520);
  await db.exec("update session_activity_sessions set ended_at=ended_at+interval '0.9 seconds' where id='cccccccc-cccc-4ccc-accc-cccccccccccc'");
  const worked=await readDay();
  assert.equal(worked.idle_seconds,2520);
  assert.equal(worked.active_seconds+worked.idle_seconds,worked.logged_in_seconds);
  await db.exec("update session_activity_windows set started_at=started_at+interval '0.9 seconds',last_activity_at=last_activity_at+interval '0.9 seconds' where started_at='2025-05-08 13:20Z'");
  const fractions=await first("select * from session_activity_day_details('2025-05-08','2025-05-08',null)");
  assert.equal(fractions.idle_periods.reduce((sum,p)=>sum+p.seconds,0),fractions.idle_seconds);
  // Two distinct Hub sessions. One device times out while another works.
  await db.exec(`insert into session_activity_sessions(source,id,user_id,started_at,last_activity_at,ended_at,logout_reason) values
    ('hub','dddddddd-dddd-4ddd-addd-dddddddddddd','${user}','2025-06-09 13:00Z','2025-06-09 13:00Z','2025-06-09 13:45Z','auto_timeout'),
    ('hub','eeeeeeee-eeee-4eee-aeee-eeeeeeeeeeee','${user}','2025-06-09 13:00Z','2025-06-09 13:55Z','2025-06-09 14:00Z','manual');
    insert into session_activity_windows(source,session_id,started_at,last_activity_at)
      select source,id,started_at,last_activity_at from session_activity_sessions where started_at='2025-06-09 13:00Z'`);
  const overlap=()=>first("select * from session_activity_day_details('2025-06-09','2025-06-09',null)");
  const multi=await overlap();
  assert.deepEqual([multi.logged_in_seconds,multi.active_seconds,multi.idle_seconds,multi.signed_out_sessions,multi.automatic_sign_outs],[3600,3600,0,1,0]);
  assert.deepEqual(multi.idle_periods,[]);
  await db.exec(`update session_activity_windows set last_activity_at='2025-06-09 13:15Z' where session_id='eeeeeeee-eeee-4eee-aeee-eeeeeeeeeeee';
    insert into session_activity_windows(source,session_id,started_at,last_activity_at) values
      ('hub','eeeeeeee-eeee-4eee-aeee-eeeeeeeeeeee','2025-06-09 13:30Z','2025-06-09 13:55Z')`);
  const shared=await overlap();
  assert.equal(shared.idle_seconds,600);
  assert.deepEqual(shared.idle_periods.map(p=>[p.seconds,p.outcome]),[[600,'returned']]);
  assert.equal((await first("select has_function_privilege('authenticated','session_activity_day_details(date,date,uuid)','execute') ok")).ok,false);
  assert.equal((await first("select count(*)::int n from session_supervisor_summary('"+other+"')")).n,0);
  assert.equal((await first("select has_function_privilege('authenticated','session_supervisor_summary(uuid)','execute') ok")).ok,false);
  console.log('PASS: Hub and Warehouse status, 5/45 boundaries, scoped login pairs and overlapping daily time',totals);
  await db.close();
})().catch(e=>{console.error(e.message,e.detail,e.where,e.stack?.split('\n').slice(1,4));process.exitCode=1;});

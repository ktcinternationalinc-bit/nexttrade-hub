const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
(async()=>{
 const db=new PGlite();
 const id='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',manager='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table users(id uuid primary key,name text,role text,email text,active boolean,reports_to uuid,created_at timestamptz);
 create table user_sessions(user_id uuid,date date,login_at timestamptz,last_active timestamptz,last_seen timestamptz,logout_at timestamptz,logout_reason text);
 insert into users values ('${id}','test','employee','employee@example.test',true,'${manager}','2023-01-01');
 insert into user_sessions(user_id,date,login_at,logout_at) values ('${id}','2024-01-01','2024-01-01 12:00Z','2024-01-01 13:00Z');`);
 await db.exec(fs.readFileSync('supabase/session-activity.sql','utf8'));
 const summary=fs.readFileSync('supabase/session-supervisor-summary.sql','utf8');
 await db.exec(summary);await db.exec(summary);
 let index=0;
 async function add(source,day,start,end,last=end){
   const sid='dddddddd-dddd-4ddd-addd-'+String(++index).padStart(12,'0');
   const t=x=>"'2024-02-0"+day+" "+x+":00-05'::timestamptz";
   await db.exec(`insert into session_activity_sessions values('${source}','${sid}','${id}',${t(start)},${t(last)}-interval '5 minutes',${t(end)},'manual');
   insert into session_activity_windows(source,session_id,started_at,last_activity_at) values('${source}','${sid}',${t(start)},${t(last)}-interval '5 minutes');`);
 }
 await add('hub',1,'08','17','16');
 await add('hub',2,'08','13','12');await add('warehouse',2,'13','17');
 await add('hub',3,'08','12');await add('warehouse',3,'13','18');await add('hub',3,'14','18');
 await add('warehouse',4,'09','17');
 const rows=(await db.query("select * from session_supervisor_summary('"+manager+"')")).rows[0].days;
 assert.deepEqual(rows.map(d=>d.overtime_active),[null,0,3600,3600,0]);
 assert.deepEqual(rows.map(d=>d.logged),[3600,32400,32400,32400,28800]);
 assert.deepEqual(rows.map(d=>d.idle),[null,3600,3600,0,0]);
 assert.equal((await db.query("select * from session_supervisor_summary('cccccccc-cccc-4ccc-accc-cccccccccccc')")).rows.length,0);
 await db.close();console.log('PASS overtime counts only active seconds after eight merged hours, breaks and duplicate sessions excluded, old login and supervisor scope preserved');
})().catch(e=>{console.error(e.message);process.exitCode=1});

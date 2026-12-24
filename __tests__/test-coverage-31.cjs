const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
require('sucrase/register');
const {workReport}=require('../src/lib/work-grades');
const sql=f=>fs.readFileSync('supabase/'+f+'.sql','utf8');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const me=id(1), other=id(2), event=id(3);
async function test(){
 const db=new PGlite();
 const query=async(q,args=[])=>(await db.query(q,args)).rows;
 try{
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema hub_private; grant usage on schema hub_private to service_role;
    create table users(id uuid primary key,active boolean,role text,name text,reports_to uuid);
    create table calendar_events(id uuid primary key,event_type text,event_date date,cancelled_at timestamptz,status text,event_status text,assigned_to uuid,created_by uuid,attendees uuid[],declined_by uuid[],completed boolean,checked_in_by uuid,checked_in_at timestamptz);
    create table hub_audit_log(actor_id uuid, at timestamptz, entity text,entity_id text,action text,details jsonb);
    create function work_grade_days_24(date,date,uuid[]) returns table(person uuid,day date,kind text,n bigint) language sql as $$ select null::uuid,null::date,null::text,null::bigint where false $$;
    create table hub_private.attendance_sessions(source text,id uuid,user_id uuid,started_at timestamptz,last_activity_at timestamptz,ended_at timestamptz,logout_reason text);
    create table hub_private.attendance_windows(source text,session_id uuid,started_at timestamptz,last_activity_at timestamptz,idle_after interval);
    grant select on users,hub_audit_log,hub_private.attendance_sessions,hub_private.attendance_windows to service_role;
    grant select,update on calendar_events to service_role;
    insert into users values ('${me}',true,'team','A'),('${other}',true,'team','B');
    insert into calendar_events(id,event_type,event_date,assigned_to,completed) values ('${event}','meeting',(now() at time zone 'America/New_York')::date,'${me}',false);
  `);
  const base=sql('session-activity');
  for(const [start,end] of [['session_activity_day_details','REVOKE ALL ON FUNCTION public.session_activity_day_details'],['session_activity_log','REVOKE ALL ON FUNCTION public.session_activity_log']]){
    const f=base.slice(base.indexOf('CREATE OR REPLACE FUNCTION public.'+start),base.indexOf(end));
    await db.exec(f.replaceAll('public.session_activity_sessions','hub_private.attendance_sessions').replaceAll('public.session_activity_windows','hub_private.attendance_windows'));
  }
  await db.exec(sql('meeting-checkins-21'));
  await db.exec(sql('meeting-coverage-31'));
  await db.exec(sql('tax-work-31'));
  await db.exec('set role service_role');
  const check=async(person,action,n)=>(await query('select meeting_checkin_31($1,$2,$3,$4) result',[event,person,action,n]))[0].result;
  assert.equal(await check(other,'checkin',60),null);
  assert.equal(await check(me,'checkin',0),null);
  const entered=await check(me,'checkin',30);
  assert.ok(entered.meetingUntil);
  assert.equal((await check(me,'checkin',90)).meetingUntil,entered.meetingUntil);
  assert.equal((await check(me,'leave',60)).meetingUntil,null);
  assert.equal((await check(me,'checkin',60)).meetingUntil,null);
  await db.exec(`reset role;
    insert into hub_private.attendance_sessions values
      ('hub','${me}','${me}','2026-12-15 14:00Z','2026-12-15 14:40Z','2026-12-15 15:00Z','manual'),
      ('warehouse','${other}','${me}','2026-12-15 14:15Z','2026-12-15 14:20Z','2026-12-15 14:45Z','manual');
    insert into hub_private.attendance_windows values
      ('hub','${me}','2026-12-15 14:00Z','2026-12-15 14:00Z','5 min'),
      ('warehouse','${other}','2026-12-15 14:15Z','2026-12-15 14:20Z','5 min');
    insert into calendar_events(id,event_type,event_date,assigned_to,completed) values ('${id(4)}','meeting','2026-12-15','${me}',true),('${id(5)}','meeting','2026-12-15','${me}',true);
    insert into meeting_checkins_21 values ('${id(4)}','${me}','2026-12-15 14:10Z'),('${id(5)}','${me}','2026-12-15 14:30Z');
    insert into hub_private.meeting_duration_31 values ('${id(4)}','${me}',60,'2026-12-15 14:35Z'),('${id(5)}','${me}',15,null);
    insert into hub_audit_log values
    ('${me}','2026-12-15 14:00Z','category_rule','rule','category_rule_saved','{"after":"new"}'),
    ('${me}','2026-12-15 14:01Z','category_rule','rule','category_rule_saved','{"after":"new"}'),
    ('${me}','2026-12-15 14:01Z','bank_transaction','line','category_change','{"screen":"rules","after":"sale"}'),
    ('${me}','2026-12-15 14:01Z','bank_transaction','line2','category_change','{"screen":"portal_transactions","after":"sale"}'),
    ('${me}','2026-12-15 14:01Z','bank_transaction','line2','bank_classify','{"classification":"sale"}');
    set role service_role;`);
  const [d]=await query("select * from session_activity_day_details('2026-12-15','2026-12-15',null)");
  assert.equal(Number(d.logged_in_seconds),3600);
  assert.equal(Number(d.idle_seconds),1200);
  assert.equal(Number(d.active_seconds),2400);
  assert.equal(d.idle_periods.length,2);
  assert.equal((await query("select * from meeting_audit_31('2026-12-15','2026-12-15',$1)",[other])).length,0);
  const rows=await query("select kind,n::int from work_grade_days_31('2026-12-15','2026-12-16',$1)",[[me]]);
  assert.deepEqual(rows,[{kind:'tax_rule',n:1}]);
  const date='2026-12-15';
  for(const days of [[],[{date,logged:28800,active:24000}]]){
    const r=workReport({id:me,days},{score:{}},[{date,person:me,source:'hub',kind:'tax_rule',n:1}],date,date,'2026-12-16',true,[]);
    assert.equal(r.sample.productivity.credits,5);
    assert.ok(Math.abs(r.scores.productivity-100*5/15)<1e-9);
  }
  console.log('PASS meeting overlap, early exit, repeated requests, scope, tax deduplication and scores');
 }finally{await db.close()}
}
test().catch(e=>{console.error(e.message,e.where,e.stack?.slice(0,400));process.exitCode=1});

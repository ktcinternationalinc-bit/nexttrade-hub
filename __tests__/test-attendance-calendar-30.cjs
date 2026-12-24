const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite');
require('sucrase/register');
const {memberTime,shift,monday,excusedDay}=require('../src/lib/supervisor-time');
const {workReport}=require('../src/lib/work-grades');
const week='2026-12-21',day=n=>shift(week,n),today=day(7);
const id='10000000-0000-4000-8000-000000000001',boss='10000000-0000-4000-8000-000000000002';
const user={id,since:day(-2),weeklyTarget:2,calendar:{off:{},vacation:{}},days:[]};
const dates=new Set(Array.from({length:7},(_,i)=>day(i)));
for(let i=-1;i<7;i++)user.days.push({date:day(i),logged:28800,active:28800,idle:0,
  times:{first:Date.parse(day(i)+'T14:00Z'),final:Date.parse(day(i)+'T22:00Z')}});
const summary=()=>memberTime(user,'7',today,dates);
assert.equal(summary().expected,6);
assert.equal(summary().score.count,6);
assert.equal(summary().days[0].excused,'Day off');
user.calendar.off[week]=day(2);
assert.equal(summary().days[0].score.points,100);
assert.equal(summary().days[4].excused,'Day off');
assert.equal(excusedDay(user,day(9)),null);
assert.equal(excusedDay(user,day(13)),'Day off');
assert.equal(monday('2027-01-03'),'2026-12-28');
user.days=user.days.filter(d=>d.date!==day(6));
assert.equal(summary().score.missed,1);
user.calendar.vacation[day(6)]=true;
assert.equal(summary().score.missed,0);
assert.equal(summary().target,5*28800);
assert.equal(summary().attendancePct,100);
assert.equal(summary().score.points,100);
user.calendar.vacation[day(5)]=true;
const one=memberTime(user,{from:day(5),to:day(5)},today,dates);
assert.equal(one.score.count,0);
assert.equal(one.target,0);
assert.ok(one.days[0].row.times.first);
assert.equal(workReport(user,one,[],day(5),day(5),today).scores.productivity,null);
assert.equal(summary().target,4*28800);
const script=fs.readFileSync('src/app/api/session-activity/route.js','utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'');
const token=Buffer.from(JSON.stringify({sub:boss,session_id:id})).toString('base64url');
const writes=[];
let role='admin';
const fake={auth:{getUser:async()=>({data:{user:{id:boss}}})},rpc:async()=>({data:[{id:boss,role,active:true}]}),
  from(name){
    if(name==='users') return {select(){return this},eq(){return this},maybeSingle(){return {data:{id}}}};
    assert.equal(name,'attendance_calendar_30');
    return {upsert(row){writes.push(row);return {}},delete(){const row={};writes.push(row);return {eq(k,v){row[k]=v;return this}}}};
  }};
const patch=vm.runInNewContext(script+'\nPATCH',{createClient:()=>fake,process:{env:{NEXT_PUBLIC_SUPABASE_URL:'demo',SUPABASE_SERVICE_ROLE_KEY:'demo'}},Buffer,Response,URL,monday});
const request=body=>patch(new Request('https://example.test',{method:'PATCH',headers:{Authorization:'Bearer t.'+token+'.s'},body:JSON.stringify({action:'calendar',person:id,enabled:true,kind:'off',day:day(2),...body})}));
(async()=>{
  assert.equal((await request()).status,403);
  role='super_admin';
  assert.equal((await request({day:'2026-02-31'})).status,400);
  assert.equal((await request({kind:'off',enabled:false})).status,400);
  assert.equal((await request()).status,200);
  assert.equal(writes[0].period,week);
  assert.equal(writes[0].changed_by,boss);
  assert.equal((await request({kind:'vacation',enabled:false})).status,200);
  assert.deepEqual(writes[1],{kind:'vacation',person:id,period:day(2)});
  const db=new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table public.users(id uuid primary key);
    insert into public.users values ('${id}'),('${boss}');
    create function public.session_supervisor_summary(p_reporter uuid)
      returns table(id uuid,name text,since date,days jsonb) language sql as $$
      select id,'Test'::text,current_date,'[]'::jsonb from public.users where p_reporter is null or id=p_reporter $$;`);
  await db.exec(fs.readFileSync('supabase/attendance-calendar-30.sql','utf8'));
  await db.exec(`insert into public.attendance_calendar_30(person,kind,period,day,changed_by) values
    ('${id}','off','${week}','${day(2)}','${boss}'),('${id}','vacation','${day(3)}','${day(3)}','${boss}');`);
  const rows=(await db.query(`select * from session_supervisor_summary_30('${id}')`)).rows;
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0].calendar,{off:{[week]:day(2)},vacation:{[day(3)]:true}});
  assert.equal((await db.query("select has_function_privilege('authenticated','session_supervisor_summary_30(uuid)','execute') ok")).rows[0].ok,false);
  assert.equal((await db.query("select has_table_privilege('anon','attendance_calendar_30','select') ok")).rows[0].ok,false);
  await assert.rejects(db.exec(`insert into attendance_calendar_30 values ('${id}','off','${week}','${day(5)}','${boss}',now())`));
  await db.close();
  console.log('PASS six-day weeks, vacation, day off, scoped writes, SQL constraints and supervisor calendar access');
})().catch(e=>{console.error(e);process.exitCode=1});

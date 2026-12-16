const fs=require('node:fs');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
require('sucrase/register');
const {workReport}=require('../src/lib/work-grades');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [owner,helper]=[1,2].map(id);
(async()=>{
 const db=new PGlite();
 try {
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table tickets(id uuid primary key,status text,assigned_to uuid,due_date date,
  is_private boolean,is_confidential boolean,private_to uuid);
 create table ticket_comments(ticket_id uuid,created_by uuid,created_at timestamptz,comment_text text,is_system boolean);
 create table audit_log(record_id uuid,table_name text,action text,changed_by uuid,created_at timestamptz,new_values jsonb,old_values jsonb);
 create function public.work_grade_days_21(date,date,uuid[]) returns table(person uuid, day date, kind text,n bigint)
 language sql as $$select * from (values ('${helper}'::uuid,'2026-12-16'::date,'ticket_closed',1::bigint),
 ('${owner}'::uuid,'2026-12-16'::date,'team_timely_fail',1::bigint),('${helper}'::uuid,'2026-12-16'::date,'team_timely_fail',1::bigint))
 x(p,d,k,n) where p=any($3) and d between $1 and $2$$;
 insert into tickets values('${id(10)}','New','${owner}','2026-12-16',false,false,null);
 create function public.clock_22() returns timestamptz language sql stable as $$select current_setting('test.now')::timestamptz$$;
 set test.now='2026-12-15 19:30Z';`);
 await db.exec(fs.readFileSync('supabase/ticket-accountability-22.sql','utf8').replaceAll('statement_timestamp()','public.clock_22()'));
 const now=day=>db.exec("set test.now='2026-12-"+day+" 12:00-05'");
 const q=(from='2026-12-15',to='2026-12-31',people=[owner,helper])=>db.query(
   'select person,day::text,kind,n::int from work_grade_days_22($1,$2,$3) order by day,kind,person',[from,to,people]).then(r=>r.rows);
 const check=async(day,expect,person=owner)=>assert.deepEqual(
  (await q('2026-12-'+day,'2026-12-'+day,[person])).map(r=>[r.kind,r.n]),expect,'day '+day+' for '+person);
 const add=async(n,due=null,who=owner)=>db.query("insert into tickets values ($1,'New',$2,$3,false,false,null)",[id(n),who,due]);
 const update=async(n,changes)=>db.exec("update tickets set "+changes+" where id='"+id(n)+"'");
 const comment=(n,by,body,system=false)=>db.query("insert into ticket_comments values ($1,$2,public.clock_22(),$3,$4)",[id(n),by,body,system]);
 const rights=(await db.query("select has_function_privilege('authenticated','public.work_grade_days_22(date,date,uuid[])','execute') as report,has_table_privilege('authenticated','public.ticket_grade_states_22','select') as raw")).rows[0];
 assert.deepEqual(rights,{report:false,raw:false});
 await add(11,'2026-12-16');
 await add(12,null);
 await add(13,null);
 await add(14,'2026-12-16',null);
 await add(15,'2026-12-16');await update(15,'is_private=true');
 await add(16,'2026-12-16');await update(16,'is_confidential=true');
 await add(17,'2026-12-16');await update(17,"private_to='"+owner+"'");
 await now(16);
 await update(10,"status='Closed'"); // helper closed on time
 await comment(12,helper,'I can help');
 await comment(12,owner,'generated',true);await comment(12,owner,'<br> &nbsp; ');
 await comment(13,owner,'Progress');await comment(13,owner,'Second note');
 await check(16,[]); // no failed or passed deadlines until full day ends
 await now(17);
 await check(16,[['ticket_due_fail',1],['ticket_due_pass',1],['ticket_update_pass',1]]);
 await check(16,[['ticket_closed',1]],helper);
 await update(11,"status='Closed'"); // still missed exactly once
 await now(18);
 await check(17,[['ticket_update_fail',1]]);
 await check(17,[],helper);
 await update(12,"assigned_to='"+helper+"'");
 await db.exec(`insert into audit_log values('${id(13)}','tickets','update','${owner}',public.clock_22(),'{"status":"Review"}','{"status":"New"}')`);
 await update(13,"status='Review'");
 await now(19);
 await check(18,[['ticket_update_pass',1]]);
 await check(18,[],helper);
 await now(21); // Sat counts, Sun excluded
 await check(19,[],helper);await check(20,[],helper);
 await check(19,[]);await check(20,[]);
 await now(22);
 await check(21,[['ticket_update_fail',1]],helper);
 await check(21,[['ticket_update_fail',1]]);
 await update(12,"status='Closed'");await update(13,"status='Closed'");
 await now(23);await check(22,[]);await check(22,[],helper);
 await update(12,"status='Reopened'");
 await now(25);await check(24,[],helper);
 await now(26);await check(25,[['ticket_update_fail',1]],helper);
 const all=await q();
 assert.equal(all.filter(r=>r.kind==='ticket_due_fail').length,1);
 assert.equal(all.filter(r=>r.kind.startsWith('team_')).length,0);
 const member=person=>workReport({id:person,days:[]},{score:{points:90}},
  all.map(r=>({...r,date:r.day,source:'hub'})),'2026-12-16','2026-12-17','2026-12-26');
 assert.equal(member(owner).scores.timely,50);
 assert.equal(member(owner).total,0);
 assert.equal(member(helper).scores.timely,null);
 assert.equal(member(helper).total,1);
 console.log('PASS primary assignee, helper close, one deadline, two-day cadence, ET, no Sunday, no-date updates, ownership changes, private exclusions, permissions');
 }finally{await db.close()}
})().catch(e=>{console.error(e.message,e.position,e.stack?.slice(0,550));process.exitCode=1});

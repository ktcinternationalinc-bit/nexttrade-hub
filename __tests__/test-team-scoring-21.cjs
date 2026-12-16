const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
require('sucrase/register');
const {workReport,teamActivities}=require('../src/lib/work-grades');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [a,b,c]=[1,2,3].map(id);
const read=n=>fs.readFileSync('supabase/'+n+'.sql','utf8');
(async()=>{
 const db=new PGlite();
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create table users(id uuid primary key,active boolean,created_at timestamptz,name text);
 insert into users values ('${a}',true,'2026-01-01','Mahmoud Aman'),('${b}',true,'2026-01-01','B'),('${c}',true,'2026-12-20','C');
 create table tickets(id uuid primary key,created_at timestamptz default '2026-12-15 10:00Z',status text,
   due_date date,closed_at timestamptz,closed_by uuid,is_private bool,is_confidential bool,private_to uuid,
   ticket_number text,created_by uuid);
 create table audit_log(table_name text,record_id uuid,changed_by uuid,action text,created_at timestamptz,old_values jsonb,new_values jsonb);
 create table hub_audit_log(entity text,entity_id text,action text,actor_id uuid,at timestamptz,details jsonb);
 create table calendar_events(id uuid,event_type text,event_date date,checked_in_by uuid,checked_in_at timestamptz,
   cancelled_at timestamptz,status text,event_status text);
 create table meeting_checkins_21(event_id uuid,person uuid,checked_at timestamptz);
 create table meeting_notes(event_id uuid,author_id uuid,created_at timestamptz,note_text text);
 create table accounting_invoices(id uuid,created_by uuid);
 create table accounting_proforma_invoice_links(proforma_id uuid,invoice_id uuid,linked_by uuid,linked_at timestamptz,removed_at timestamptz);
 create table old_counts(person uuid,day date,kind text,n bigint);
 create function work_grade_days_20(date,date,uuid[]) returns table(person uuid,day date,kind text,n bigint)
 language sql as 'select * from public.old_counts where day between $1 and $2 and person=any($3)';
 create table work_difficulty_versions(version integer primary key,ratings jsonb,owners jsonb,co_owners jsonb,changed_by uuid,saved_via text);
 insert into work_difficulty_versions values(6,'{"meeting_checkin":6,"quote_entered":7,"rate_entered":5}',
   '{"quote_entered":"${a}","ticket_closed":"${b}","bill_validated":"${b}"}','{"ticket_closed":"${a}","bill_validated":"${a}"}','${a}','hub');
 `);
 await db.exec(read('work-settings-21'));await db.exec(read('work-settings-21'));
 const saved=(await db.query('select * from work_difficulty_versions order by version desc')).rows;
 assert.equal(saved.length,2);
 assert.deepEqual(saved[0].ratings,{meeting_checkin:10,quote_entered:7,rate_entered:5});
 assert.deepEqual(saved[0].owners,{rate_entered:a,rate_update:a,rate_import:a,quote_entered:a,quote_update:a,bill_validated:b});
 assert.deepEqual(saved[0].co_owners,{bill_validated:a});
 assert.equal(saved[1].ratings.meeting_checkin,6);
 assert.deepEqual(teamActivities,['ticket_created','ticket_action','ticket_closed','work_feed_closed','approval']);
 await db.exec(read('work-grades-21').replaceAll('statement_timestamp()',"(timestamptz '2026-12-18 04:45:00Z')"));
 const rights=(await db.query("select has_function_privilege('authenticated','public.work_grade_days_21(date,date,uuid[])','execute') as direct")).rows[0];
 assert.equal(rights.direct,false);
 const audit=async(tbl,item,who,ts,prev,v,act='update')=>db.query('insert into audit_log values($1,$2,$3,$4,$5,$6,$7)',
  [tbl,item?id(item):null,who,act,ts,JSON.stringify(prev),JSON.stringify(v)]);
 const early='2026-12-17 04:59Z', late='2026-12-17 05:01Z', due='2026-12-16';
 const ticket=(n,state,stamp=null,deadline=due,priv=false)=>db.query(
  'insert into tickets(id,status,closed_at,closed_by,due_date,is_private) values($1,$2,$3,$4,$5,$6)',
  [id(n),state,stamp,stamp?a:null,deadline,priv]);
 const before={status:'In Progress',due_date:due};
 await ticket(10,'Closed',early); // normal, just before ET midnight
 await audit('tickets',10,a,early,before,{status:'Closed'});
 await ticket(11,'Closed',late); // missed and then closed
 await audit('tickets',11,a,late,before,{status:'Closed'});
 await ticket(12,'New'); // overdue and open
 await ticket(13,'Closed'); // bulk close with no stamp
 await audit('tickets',13,b,early,before,{status:'Closed'});
 await ticket(14,'Reopened',early); // reopened after deadline
 await audit('tickets',14,a,early,before,{status:'Closed'});
 await audit('tickets',14,b,late,{...before,status:'Closed'},{status:'Reopened'});
 await ticket(15,'Review',null,'2026-12-25'); // moving the date after a miss
 await audit('tickets',15,b,late,before,{due_date:'2026-12-25'});
 await ticket(16,'New',null,due,true);await ticket(17,'New',null,null);
 await ticket(18,'New',null,'2026-12-17'); // date still in progress
 await ticket(19,'Closed'); // no reliable evidence
 await ticket(20,'New',null,'2026-12-01'); // impossible deadline
 await ticket(21,'New',null,'2026-12-25');
 await audit('tickets',21,b,early,before,{due_date:'2026-12-25'});
 await ticket(22,'New'); await ticket(23,'New');
 await db.exec(`update tickets set is_confidential=true where id='${id(22)}';
 update tickets set private_to='${b}' where id='${id(23)}';
 insert into old_counts values ('${a}','2026-12-14','timely_pass',1),('${a}','${due}','ticket_closed',2),
 ('${a}','${due}','timely_pass',2),('${a}','${due}','meeting_checkin',2),
 ('${a}','${due}','quote_entered',2),('${a}','${due}','invoice_created',1),('${a}','${due}','rate_entered',1);
 insert into calendar_events values ('${id(41)}','meeting','${due}','${a}','${early}',null,'scheduled','attended'),
 ('${id(42)}','meeting','${due}',null,null,null,'scheduled','scheduled');
 insert into meeting_checkins_21 values ('${id(41)}','${a}','${early}'),('${id(41)}','${b}','${early}');
 insert into meeting_notes values ('${id(41)}','${a}','${early}','combined'),('${id(42)}','${a}','${early}','note');
 insert into accounting_invoices values ('${id(50)}','${a}');
 insert into accounting_proforma_invoice_links values ('${id(51)}','${id(50)}','${b}','${late}',null),
 ('${id(52)}','${id(53)}','${b}','${early}',null);`);
 await audit('accounting_invoices',50,a,early,{}, {},'create');
 await audit('accounting_proformas',51,a,early,{}, {created_by:a,source:'hub'},'create');
 await audit('accounting_proformas',51,a,early,{}, {updated_by:a,status:'converted',converted_invoice_id:id(50)});
 await audit('accounting_proformas',51,a,early,{terms:'a'},{terms:'b'});
 await audit('shipping_quotes',55,b,early,{client_total:2},{client_total:3});
 for(const price of [20,25])await audit('shipping_rates',54,a,early,{rate_amount:10},{rate_amount:price});
 await audit('shipping_rates',56,b,early,{rate_amount:10},{rate_amount:10});
 for(const added of [0,200])await audit('shipping_rates',null,a,early,{}, {added,source:'shipping-rate-import'},'bulk_import');
 const result=async(from,to,people)=> (await db.query('select person,day::text,kind,n::integer from work_grade_days_21($1,$2,$3)',[from,to,people])).rows;
 const rows=await result('2026-12-14','2026-12-17',[a,b,c]);
 const totals=(who,date)=>Object.fromEntries(rows.filter(r=>r.person===who&&r.day===date).map(r=>[r.kind,r.n]));
 const shared={team_timely_pass:3,team_timely_fail:3};
 assert.deepEqual(totals(a,due),{...shared,ticket_closed:2,meeting_checkin:1,meeting_note:1,quote_entered:1,rate_entered:1,
   rate_update:1,rate_import:1,proforma_created:1,proforma_update:1,proforma_linked:1});
 assert.deepEqual(totals(b,due),{...shared,ticket_closed:1,meeting_checkin:1,quote_update:1,proforma_linked:1});
 assert.deepEqual(totals(a,'2026-12-17'),{ticket_closed:1});
 assert.deepEqual(totals(a,'2026-12-14'),{timely_pass:1});
 assert.ok(!rows.some(r=>r.person===c));
 assert.deepEqual(await result(due,due,[b]),rows.filter(r=>r.person===b&&r.day===due));
 const report=(list,points)=>workReport({id:b,days:[]},{score:{points}},list.map(r=>({...r,date:r.day,source:'hub'})),
  due,due,'2026-12-17',true,[],{history:[{effective:due,ratings:saved[0].ratings}]});
 const graded=report(rows,90);
 assert.equal(graded.scores.timely,null,'v22 ignores all superseded team checks');
 assert.equal(graded.total,4);assert.equal(graded.sample.productivity.credits,25);
 const onlyTeam=rows.filter(r=>r.kind.startsWith('team_'));
 assert.equal(report(onlyTeam,null).overall,null);assert.equal(report(onlyTeam,90).overall,90);
 assert.equal(report(onlyTeam.filter(r=>r.kind.endsWith('fail')),90).overall,90);
 console.log('PASS shared ET deadlines, private exclusions, late closures, bulk actions, rates, quotes, PI integration, meeting points, settings and access');
 await db.close();
})().catch(e=>{console.error(e.message,e.position,e.stack?.slice(0,520));process.exitCode=1});

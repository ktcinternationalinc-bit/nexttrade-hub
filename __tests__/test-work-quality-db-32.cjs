// supabase/work-quality-32.sql on a PostgreSQL in memory. Invented rows and local roles only.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const sql=fs.readFileSync(path.join(__dirname,'../supabase/work-quality-32.sql'),'utf8');
const [ADA,BEN,NOBODY]=[1,2,7].map(n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'));

(async()=>{
  const db=new PGlite();
  const rows=async (q,args=[])=>(await db.query(q,args)).rows;
  const as=async (role,run)=>{ await db.exec('set role '+role); try { return await run(); } finally { await db.exec('reset role'); } };
  let checks=0;
  const fails=async (code,q,args,what)=>{ await assert.rejects(rows(q,args),e=>{ assert.equal(e.code,code,(what||q)+' '+e.message); return true; },what||q); checks++; };
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
    alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
    create table public.users(id uuid primary key,name text); insert into public.users values('${ADA}','Ada'),('${BEN}','Ben');
    create table public.untouched(id int); insert into public.untouched values(1);`);
  const objects=()=>rows(`select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where nspname='public' and relkind in ('r','v','m') order by 1`);
  const before=(await objects()).map(o=>o.relname);
  await db.exec(sql);
  const tables=['work_task_rules_32','work_day_ratings_32','work_mistakes_32','work_order_facts_32','work_order_looks_32','work_done_32','work_excused_32','work_report_cards_32','work_card_replies_32','work_settings_32'];
  assert.deepEqual((await objects()).map(o=>o.relname).filter(n=>!before.includes(n)),[...tables].sort(),'ten tables and nothing else');
  await assert.rejects(db.exec(sql),'a second run changes nothing'); await db.exec('rollback').catch(()=>{});
  assert.equal((await rows('select count(*)::int n from public.untouched'))[0].n,1);

  // who may do what
  for(const t of tables) {
    assert.equal((await rows('select relrowsecurity r from pg_class where oid=$1::regclass',['public.'+t]))[0].r,true,t);
    for(const role of ['anon','authenticated']) for(const p of ['select','insert','update','delete','truncate']) { assert.equal((await rows('select has_table_privilege($1,$2,$3) y',[role,'public.'+t,p]))[0].y,false,role+' '+p+' '+t); checks++; }
    const allowed=(await rows(`select string_agg(p,',' order by p) y from unnest(array['delete','insert','select','truncate','update']) p where has_table_privilege('service_role',$1,p)`,['public.'+t]))[0].y;
    assert.equal(allowed,t.startsWith('work_order_') ? 'select' : 'insert,select',t); checks++;
  }
  for(const role of ['anon','authenticated']) assert.equal((await rows(`select has_function_privilege($1,'public.observe_work_orders_32(timestamptz,jsonb)','execute') y`,[role]))[0].y,false);

  // the Hub server adds lines, and nobody can change or delete one
  const add=async (table,row)=>{ const keys=Object.keys(row); return as('service_role',()=>rows(`insert into public.${table}(${keys}) values(${keys.map((_,i)=>'$'+(i+1))}) returning *`,Object.values(row).map(v=>v && typeof v==='object' ? JSON.stringify(v) : v))); };
  const refuse=async (code,table,row,what)=>{ await assert.rejects(add(table,row),e=>{ assert.equal(e.code,code,table+' '+(what||JSON.stringify(row).slice(0,120))+' '+e.message); return true; },table+' '+JSON.stringify(row).slice(0,120)); checks++; };
  const by={changed_by:BEN};
  const rule={task:'crm',version:1,rule:{name:'x'},effective:'2026-12-14',...by};
  await add('work_task_rules_32',rule); await refuse('23505','work_task_rules_32',rule); await refuse('23514','work_task_rules_32',{...rule,version:2,effective:'2026-12-13'}); await refuse('23514','work_task_rules_32',{...rule,task:'No'}); await refuse('23514','work_task_rules_32',{...rule,version:0}); await refuse('23514','work_task_rules_32',{...rule,version:2,rule:[]}); await refuse('23503','work_task_rules_32',{...rule,version:2,changed_by:NOBODY});
  const rating={person:ADA,day:'2026-12-14',version:1,points:-20,...by};
  await add('work_day_ratings_32',rating); await refuse('23505','work_day_ratings_32',rating); await refuse('23514','work_day_ratings_32',{...rating,version:2,points:7}); await refuse('23514','work_day_ratings_32',{...rating,day:'2026-12-13'}); await refuse('23514','work_day_ratings_32',{...rating,version:2,note:'x'.repeat(501)});
  // the manager's score 0 to 10: a second, small file
  await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/work-day-score.sql'),'utf8'));
  for(let score=0;score<=10;score++) await add('work_day_ratings_32',{...rating,version:2+score,points:(score-5)*5});
  for(const points of [-30,30,7,-1]) await refuse('23514','work_day_ratings_32',{...rating,version:20,points});
  assert.deepEqual(await rows(`select points from public.work_day_ratings_32 where version=1`),[{points:-20}],'an earlier rating stays as it was');
  const mistake={event:5,invoice:ADA,day:'2026-12-20',version:1,answer:'ours',person:ADA,...by};
  await add('work_mistakes_32',mistake); await refuse('23514','work_mistakes_32',{...mistake,version:2,person:null}); await refuse('23514','work_mistakes_32',{...mistake,version:2,answer:'maybe'}); await refuse('23505','work_mistakes_32',mistake);
  const done={task:'own_photos',day:'2027-01-01',version:1,state:'done',person:ADA,changed_by:ADA};
  await add('work_done_32',done); await refuse('23505','work_done_32',done); await refuse('23514','work_done_32',{...done,version:2,state:'confirmed'},'nobody confirms their own work'); await refuse('23514','work_done_32',{...done,version:2,changed_by:BEN},'nobody presses Done for somebody else');
  await add('work_done_32',{...done,version:2,state:'confirmed',changed_by:BEN}); await refuse('23514','work_done_32',{...done,version:3,state:'late',changed_by:BEN});
  const excused={line:'ticket|T-1',name:'T-1',version:1,counts:false,note:'port closed',...by};
  await add('work_excused_32',excused); await refuse('23505','work_excused_32',excused); await refuse('23514','work_excused_32',{...excused,line:'x'}); await refuse('23514','work_excused_32',{...excused,line:'x'.repeat(161)});
  const card={person:ADA,first_day:'2026-12-14',last_day:'2026-12-31',version:1,card:{name:'Ada'},...by};
  const [sent]=await add('work_report_cards_32',card); await refuse('23505','work_report_cards_32',card); await refuse('23514','work_report_cards_32',{...card,version:2,last_day:'2026-12-01'}); await refuse('23514','work_report_cards_32',{...card,version:2,card:[]});
  await add('work_report_cards_32',{...card,version:2});
  await add('work_card_replies_32',{card:sent.id,kind:'read',changed_by:ADA}); const [no]=await add('work_card_replies_32',{card:sent.id,kind:'disagree',line:'a line',words:'why',changed_by:ADA});
  await refuse('23514','work_card_replies_32',{card:sent.id,kind:'answer',changed_by:BEN},'an answer needs a question'); await refuse('23514','work_card_replies_32',{card:sent.id,kind:'read',answers:no.id,accepted:true,changed_by:BEN}); await refuse('23503','work_card_replies_32',{card:99,kind:'read',changed_by:ADA});
  await add('work_card_replies_32',{card:sent.id,kind:'answer',answers:no.id,accepted:true,...by}); await refuse('23505','work_card_replies_32',{card:sent.id,kind:'answer',answers:no.id,accepted:false,...by},'one answer');
  await add('work_card_replies_32',{card:sent.id,kind:'read',changed_by:ADA}); // two lines without an answer do not block each other
  await add('work_settings_32',{version:1,own_view:true,...by}); await refuse('23505','work_settings_32',{version:1,own_view:false,...by});

  // the 15-minute order check
  const look=(ago,list)=>as('service_role',()=>rows(`select public.observe_work_orders_32(now()-($1||' minutes')::interval,$2::jsonb) n`,[ago,JSON.stringify(list)])).then(r=>r[0].n);
  const order=(id,facts)=>({id,facts:{ended:'',...facts}});
  assert.equal(await look(25,[order(41,{stage:'pending',load:''}),order(42,{stage:'preload'})]),5);
  assert.equal(await look(20,[order(41,{stage:'pending',load:'2026-12-29 09:00'}),order(42,{stage:'preload'})]),1,'only what changed'); assert.equal(await look(20,[order(41,{stage:'pending',load:'2026-12-29 09:00'}),order(42,{stage:'preload'})]),0);
  assert.equal(await look(28,[order(41,{stage:'x'}),order(42,{stage:'x'})]),0,'an older look changes nothing'); assert.equal(await look(15,[order(41,{stage:'pending',secret:'x'}),order(42,{})]),0,'other fields are dropped');
  // The newest look counts also when it found nothing new: an older one that comes in late changes nothing, for any order.
  assert.equal(await look(14,[order(41,{stage:'preload'}),order(42,{})]),1); assert.equal(await look(12,[order(41,{stage:'preload'}),order(42,{})]),0,'nothing new, and still the newest look');
  const saved=await rows('select * from public.work_order_facts_32 order by 1,2,3'), looks=await rows('select * from public.work_order_looks_32');
  assert.equal(await look(13,[order(41,{stage:'pending',load:'2026-12-30 09:00'}),order(42,{}),order(43,{stage:'pending'})]),0,'late and older than the last look'); assert.equal(await look(13,[]),0);
  assert.deepEqual([await rows('select * from public.work_order_facts_32 order by 1,2,3'),await rows('select * from public.work_order_looks_32')],[saved,looks]);
  assert.equal(await look(10,[order(41,{stage:'preload'})]),1,'an order that left the list ends'); assert.equal(await look(5,[]),1);
  await assert.rejects(look(45,[])); await assert.rejects(look(-5,[])); await assert.rejects(look(1,{})); checks+=13;
  // The three names of the owner's own alerts are kept, any other name is dropped. An order that never sends them reads the same.
  assert.equal(await look(4,[{id:77,facts:{stage:'shipped',queue:'2',te:'1',boxes:'x',ended:'',other:'1'}}]),5);
  assert.deepEqual((await rows('select fact,value from public.work_order_facts_32 where order_id=77 order by fact')).map(r=>r.fact+'='+r.value),['boxes=x','ended=','queue=2','stage=shipped','te=1']); checks+=2;
  await assert.rejects(as('service_role',()=>rows('insert into public.work_order_looks_32 values(now())')),e=>e.code==='42501');
  await assert.rejects(as('service_role',()=>rows(`insert into public.work_order_facts_32 values(1,'stage',now(),'x')`)),e=>e.code==='42501');

  for(const t of tables) {
    for(const q of ['delete from public.'+t,'truncate public.'+t+(t==='work_report_cards_32' ? ' cascade' : ''),`update public.${t} set ${{work_order_facts_32:"value='x'",work_order_looks_32:'seen_at=seen_at'}[t]??'changed_by=changed_by'}`]) {
      await assert.rejects(rows(q),/never changed or deleted/,'even the database owner: '+q); await assert.rejects(as('service_role',()=>rows(q)),e=>e.code==='42501',q); checks+=2;
    }
  }
  for(const role of ['anon','authenticated']) for(const t of tables) { await assert.rejects(as(role,()=>rows('select * from public.'+t)),e=>e.code==='42501'); checks++; }
  assert.equal((await rows('select count(*)::int n from public.work_report_cards_32'))[0].n,2);
  await db.close();
  console.log('PASS work-quality-32.sql: ten add-only tables, '+checks+' checks');
})().catch(error=>{ console.error(error); process.exit(1); });

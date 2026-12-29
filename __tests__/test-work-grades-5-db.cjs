// sql/work-grades-5.sql on a PostgreSQL in memory. Invented rows and local roles only.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const sql=fs.readFileSync(process.env.WORK_GRADES_SQL||path.join(__dirname,'../sql/work-grades-5.sql'),'utf8');
const [ADA,BEN]=[1,2].map(n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'));

(async()=>{
  const db=new PGlite();
  let checks=0;
  const rows=async (q,args=[])=>(await db.query(q,args)).rows, as=async (role,run)=>{ await db.exec('set role '+role); try { return await run(); } finally { await db.exec('reset role'); } };
  const fails=async (code,q,args)=>{ await assert.rejects(rows(q,args),e=>{ assert.equal(e.code,code,q+' '+e.message); return true; },q); checks++; };
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
    alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
    create table public.users(id uuid primary key,name text); insert into public.users values('${ADA}','Ada'),('${BEN}','Ben');
    create table public.untouched(id int); insert into public.untouched values(1);
    create function public.work_add_only_32() returns trigger language plpgsql set search_path='' as $$ begin raise exception 'These records are never changed or deleted. Add a new line instead.'; end $$;`);
  const objects=async ()=>(await rows(`select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where nspname='public' and relkind in ('r','v','m') order by 1`)).map(o=>o.relname);
  const before=await objects(), tables=['work_grade5_months','work_grade5_notes','work_grade5_settings'];
  await db.exec(sql);
  assert.deepEqual((await objects()).filter(n=>!before.includes(n)),tables,'three tables and nothing else');
  const first=(await rows('select count(*)::int n from public.work_grade5_settings'))[0].n;
  await as('service_role',()=>rows(`insert into public.work_grade5_settings(version,settings,changed_by) values(7,'{"show":"owner"}','${ADA}')`));
  await db.exec(sql);
  assert.equal((await rows('select count(*)::int n from public.work_grade5_settings'))[0].n,first+1,'a second run keeps everything and adds nothing'); checks+=2;
  const note=`insert into public.work_grade5_notes(kind,person,month,line,name,words,answers,accepted,changed_by) values($1,'${BEN}','2027-01','o1|left','Order 1','Truck came early',$2,$3,$4) returning id`;
  await as('service_role',async ()=>{
    await fails('23505',`insert into public.work_grade5_settings(version,settings) values(7,'{}')`);
    await fails('23514',`insert into public.work_grade5_settings(version,settings) values(8,'[]')`);
    await rows(`insert into public.work_grade5_months(month,version,snapshot) values('2026-12',1,'{"people":[]}')`);
    await fails('23505',`insert into public.work_grade5_months(month,version,snapshot) values('2026-12',1,'{}')`);
    await fails('23514',`insert into public.work_grade5_months(month,version,snapshot) values('2026-11',1,'{}')`);
    const [{id}]=await rows(note,['wrong',null,null,BEN]);
    await fails('23514',note,['answer',null,true,ADA]); await fails('23514',note,['answer',id,null,ADA]); await fails('23514',note,['wrong',id,null,BEN]); await fails('23514',note,['other',null,null,BEN]);
    await rows(note,['answer',id,false,ADA]);
    await fails('23505',note,['answer',id,true,ADA]);
    await fails('23503',note,['ended',999,null,BEN]);
    for(const t of tables) { await fails('42501',`update public.${t} set created_at=now()`); await fails('42501',`delete from public.${t}`); await fails('42501',`truncate public.${t}`); }
  });
  for(const t of tables) { await fails('P0001',`update public.${t} set created_at=now()`); await fails('P0001',`delete from public.${t}`); await fails('P0001',`truncate public.${t} cascade`); }
  for(const role of ['anon','authenticated']) await as(role,async ()=>{ for(const t of tables) { await fails('42501',`select * from public.${t}`); await fails('42501',`insert into public.${t} default values`); } });
  assert.deepEqual(await rows('select id from public.untouched'),[{id:1}]);
  console.log('PASS '+checks+' checks: three tables, a second run, double saves, no change, no delete, no access from the browser');
})().catch(error=>{ console.error(error); process.exit(1); });

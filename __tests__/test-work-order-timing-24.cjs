// Offline PostgreSQL regression. The clock and all data live only in this PGlite instance.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
require('sucrase/register');
const {deliveryFacts24}=require('../src/lib/order-delivery-24');
const {observeOrderTiming}=require('../src/lib/observe-delivery-24');
const [shipOwner,docOwner,other]=[1,2,3].map(n=>'00000000-0000-4000-8000-00000000000'+n);
const start='2026-12-16T15:00:00Z';
const shipped='2026-12-19T04:50:00Z'; // Dec 18, 11:50 p.m. ET
const due='2026-12-21T04:50:00Z';     // Dec 20, 11:50 p.m. ET
const plus=(time,min)=>new Date(Date.parse(time)+60000*min).toISOString();
const order=(id,values={})=>({
  id,release:'SAMPLE-'+id,ref:'000'+id,stage:'shipped',stamp:'2026-12-18 23:50:00',
  ship_at:shipped,load_day:'2026-12-18',ship:'on_time',
  docs:'pending',val:'no',marked:null,due,...values
});

(async()=>{
  const db=new PGlite();
  const read=async(sql,params=[])=> (await db.query(sql,params)).rows;
  const now=time=>read("select set_config('test.now',$1,false)",[time]);
  const submit=(seen,rows)=>read('select public.observe_work_delivery_24($1,$2::jsonb) as n',[seen,JSON.stringify(rows)]).then(r=>r[0].n);
  const observe=async(seen,...rows)=>{await now(seen);return submit(seen,rows);};
  const report=(from='2026-12-01',to='2027-04-01',users=[shipOwner,docOwner,other])=>read(
    'select person,day::text,kind,n::int from public.work_order_timing_days_24($1,$2,$3) order by day,kind,person',
    [from,to,users]);
  const combined=users=>read(
    "select person,day::text,kind,n::int from public.work_grade_days_24('2026-12-18','2026-12-18',$1) order by kind",
    [users]);
  const expected=(day,kind,n=1)=>({person:kind.startsWith('ship_day')?shipOwner:docOwner,day,kind,n});
  const reset=()=>db.exec('reset role; truncate public.work_delivery_24,public.warehouse_reference_index_24; set role service_role;');
  const stored=async id=>(await read('select * from public.work_delivery_24 where order_id=$1',[id]))[0];
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table public.users(id uuid primary key,active boolean,name text);
      insert into public.users values ('${shipOwner}',true,'Mahmoud Aman'),('${docOwner}',true,'Yasmeen Mahmoud'),('${other}',true,'Other');
      create table public.work_difficulty_versions(version bigint,owners jsonb);
      insert into public.work_difficulty_versions values (1,'{"order_status":"${shipOwner}"}');
      set timezone='UTC';
      set test.now='${start}';
      create function public.clock_24() returns timestamptz language sql stable
        as $$select current_setting('test.now')::timestamptz$$;
      create function public.work_grade_days_22(p_from date,p_to date,p_users uuid[])
        returns table(person uuid,day date,kind text,n bigint) language sql stable as $$
          select '${shipOwner}'::uuid,date '2026-12-18','shipping_timely_pass'::text,2::bigint
          where '${shipOwner}'::uuid=any(p_users) and date '2026-12-18' between p_from and p_to
        $$;
    `);
    const sql=fs.readFileSync(path.join(__dirname,'../supabase/work-order-timing-24.sql'),'utf8');
    await db.exec(sql.replaceAll('now()','public.clock_24()'));
    const tables=['work_delivery_owners_24','work_delivery_24','warehouse_reference_index_24'];
    for(const role of ['anon','authenticated','service_role']) {
      const service=role==='service_role';
      const rights=await read(`select
        has_function_privilege($1,'public.observe_work_delivery_24(timestamptz,jsonb)','execute') as observe,
        has_function_privilege($1,'public.work_order_timing_days_24(date,date,uuid[])','execute') as report,
        has_function_privilege($1,'public.work_grade_days_24(date,date,uuid[])','execute') as combined`,[role]);
      assert.deepEqual(rights,[{observe:service,report:service,combined:service}],role);
      for(const name of tables) {
        const grants=await read(`select relrowsecurity as rls,has_table_privilege($1,oid,'select') as visible,
          has_table_privilege($1,oid,'insert,update,delete') as writable
          from pg_class where oid=$2::regclass`,[role,'public.'+name]);
        assert.deepEqual(grants,[{rls:true,visible:service,writable:false}],role+' '+name);
      }
      await db.exec('set role '+role);
      if(!service) {
        await assert.rejects(report(),/permission denied/i);
        await assert.rejects(combined([shipOwner]),/permission denied/i);
        await assert.rejects(submit(start,[]),/permission denied/i);
        await assert.rejects(read('select * from public.warehouse_reference_index_24'),/permission denied/i);
      }
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    assert.deepEqual(await read('select duty,person from public.work_delivery_owners_24 order by duty'),[
      {duty:'client_docs',person:docOwner},{duty:'ship_day',person:shipOwner}]);
    await assert.rejects(submit(plus(start,-31),[]),/invalid observation/);
    await assert.rejects(submit(plus(start,3),[]),/invalid observation/);
    await assert.rejects(submit(start,{}),/invalid observation/);

    // No retrospective grades, even if the first observation arrives after launch.
    await observe(plus(start,1),
      order(1,{ship_at:plus(start,-1),load_day:'2026-12-16',due:plus(start,2879),docs:'on_time',val:'yes',marked:start}),
      order(2,{ship_at:start,load_day:'2026-12-15',ship:'late',docs:'unverified'}),
      order(3,{ship_at:null,ship:'pending',docs:'unverified'}),
      order(4,{ship_at:plus(start,2),load_day:'2026-12-16'}));
    assert.deepEqual(await report(),[]);
    await observe(plus(start,2),order(5,{ship_at:start,load_day:'2026-12-16',due:plus(start,2880),docs:'on_time',val:'yes',marked:start}));
    assert.deepEqual(await report(),[expected('2026-12-16','client_docs_pass'),expected('2026-12-16','ship_day_pass')]);
    await reset();

    // ET determines the reporting dates. Preserve the first verified Yes through subsequent edits.
    const marked=plus(shipped,20);
    const done=order(11,{docs:'on_time',val:'yes',marked});
    assert.equal(await observe(marked,done,order(12),order(13,{ship:'late',load_day:'2026-12-17',docs:'unverified'})),3);
    assert.equal(await submit(marked,[done]),0);
    await observe(plus(marked,5),{...done,marked:plus(marked,4),ref:'UPDATED'});
    assert.equal(await submit(marked,[{...done,ref:'STALE',val:'no',docs:'pending'}]),0);
    assert.equal(new Date((await stored(11)).first_yes).toISOString(),marked);
    assert.deepEqual(await read('select america_reference from public.warehouse_reference_index_24 where order_id=11'),[{america_reference:'UPDATED'}]);
    assert.deepEqual(await report(),[
      expected('2026-12-18','ship_day_fail'),expected('2026-12-18','ship_day_pass',2),expected('2026-12-19','client_docs_pass')]);
    assert.deepEqual(await combined([shipOwner]),[
      expected('2026-12-18','ship_day_fail'),expected('2026-12-18','ship_day_pass',2),
      {person:shipOwner,day:'2026-12-18',kind:'shipping_timely_pass',n:2}]);
    assert.deepEqual(await combined([docOwner]),[]);
    assert.deepEqual(await report('2026-12-18','2026-12-18',[docOwner]),[]);
    assert.deepEqual(await report('2026-12-19','2026-12-19',[docOwner,docOwner]),[expected('2026-12-19','client_docs_pass')]);
    assert.deepEqual(await report(undefined,undefined,[other]),[]);
    assert.deepEqual(await report(undefined,undefined,[]),[]);
    await reset();

    // Unknown fields, NA, non-Yes, invalid clocks, contradictory loads and unverified states cannot earn credit.
    await observe(plus(due,5),
      order(21,{ship:'review',docs:'review',val:null}),
      order(22,{ship:'review',docs:'na',val:'na'}),
      order(23,{ship:'review',docs:'on_time',val:'no',marked:shipped}),
      order(24,{ship:'review',docs:'on_time',val:'yes',marked:plus(shipped,-1)}),
      order(25,{ship:'review',docs:'on_time',val:'yes',marked:plus(due,6)}),
      order(26,{ship:'review',docs:'on_time',val:'yes',marked:due,due:plus(due,1)}),
      order(27,{ship:'review',docs:'late',val:'yes',marked:plus(due,1)}),
      order(28,{ship:'on_time',load_day:'2026-12-19',docs:'review'}),
      {id:29});
    assert.deepEqual(await report(),[]);
    await reset();

    // A Yes exactly at 48 hours qualifies. A late first sighting alone proves nothing.
    await observe(plus(due,-1),order(30),order(31));
    await observe(due,order(30,{docs:'on_time',val:'yes',marked:due}),order(31));
    assert.deepEqual(await report(undefined,undefined,[docOwner]),[expected('2026-12-20','client_docs_pass')]);
    await observe(plus(due,1),order(31,{docs:'overdue'}),order(32,{docs:'overdue',val:null}),
      order(33,{docs:'late',val:'yes',marked:plus(due,1)}));
    const docResults=[expected('2026-12-20','client_docs_fail',2),expected('2026-12-20','client_docs_pass')];
    assert.deepEqual(await report(undefined,undefined,[docOwner]),docResults);
    const late=order(31,{docs:'late',val:'yes',marked:plus(due,2)});
    await observe(plus(due,3),late);
    await observe(plus(due,9),late);
    assert.equal(new Date((await stored(31)).last_open).toISOString(),plus(due,1));
    assert.equal(new Date((await stored(31)).first_yes).toISOString(),plus(due,2));
    assert.deepEqual(await report(undefined,undefined,[docOwner]),docResults);
    assert.deepEqual(await report('2026-12-21','2026-12-21',[docOwner]),[]);
    await reset();

    // Exercise the actual mapper against an in-memory RPC. A poll after midnight sees a Yes
    // updated before the deadline, another with no proof, and an inconsistent recorded load.
    const polled=plus(due,30);
    await now(polled);
    const sample=(id,updated,load='2026-12-18')=>{
      const o={id,status:'shipped',shipped_date:'2026-12-18',release_number:'SAMPLE-'+id};
      const stages={shipping_in_process:{load_date:load},
        post_loading_documentation:{customer_email_all_paper_work:'yes',updated_at:updated}};
      const history=[{order_id:id,previous_status:'shipping_in_process',changed_to:'shipped',created_at:'2026-12-18 23:50:00'}];
      return {order:o,...deliveryFacts24(o,stages,history,Date.parse(polled))};
    };
    const orders=[sample(34,'2026-12-20 23:45:00'),sample(35,'2026-12-21 00:10:00'),
      sample(36,'2026-12-21 00:10:00','2026-12-17')];
    assert.equal(orders[0].client_docs.proven_by,plus(due,-5));
    assert.equal(orders[0].client_docs.marked_at,polled);
    const localDb={rpc(name,args){
      assert.equal(name,'observe_work_delivery_24');
      return {abortSignal:async()=>({data:await submit(args.p_seen,args.p_rows)})};
    }};
    await observeOrderTiming(localDb,{cfg:{source:'nextrade-live',host:'nextradeindustries.com'},
      feed:{ok:true,source:'nextrade-live',requirements:[],status_history:[]},orders,generated_at:polled},'production');
    assert.deepEqual(await report(),[expected('2026-12-18','ship_day_pass',2),expected('2026-12-20','client_docs_pass')]);
    assert.equal(new Date((await stored(34)).first_yes).toISOString(),plus(due,-5));
    await reset();

    // Changed load or shipment invalidates both checks, even after reverting to the original dates.
    await observe(marked,done,{...done,id:12});
    await observe(plus(marked,3),{...done,ship_at:plus(shipped,1),due:plus(due,1)},
      {...done,id:12,load_day:'2026-12-17',ship:'late'});
    await observe(plus(marked,5),done,{...done,id:12});
    assert.equal((await stored(11)).invalidated,true);
    assert.equal((await stored(12)).invalidated,true);
    assert.deepEqual(await report(),[]);
    await reset();

    // The March clock change must not shorten the elapsed document window.
    const spring='2027-03-13T15:00:00Z',limit=plus(spring,2880);
    await observe(limit,order(40,{ship_at:spring,load_day:'2027-03-13',due:limit,docs:'on_time',val:'yes',marked:limit}));
    assert.deepEqual(await report(),[expected('2027-03-13','ship_day_pass'),expected('2027-03-15','client_docs_pass')]);
    console.log('PASS order timing SQL, rollout, grants, ET days, owner isolation, exact 48h, stale polls, proof and invalidation');
  } finally {await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

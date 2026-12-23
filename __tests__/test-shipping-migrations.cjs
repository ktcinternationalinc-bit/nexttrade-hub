// Run with node __tests__/test-shipping-migrations.cjs. In-memory PostgreSQL only.
// Real AHT and AHU drafts. The existing invoice writers are stand-ins that make
// observable writes, so rollback checks exercise PostgreSQL transaction boundaries.
const { strict: assert } = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const lookup = [root, process.env.PGLITE_PATH, path.resolve(root,'../_test-tools/pglite'),
  path.resolve(root,'../../_test-tools/pglite')].filter(Boolean);
const { PGlite } = require(require.resolve('@electric-sql/pglite',{paths:lookup}));
const migration = name => fs.readFileSync(path.join(root,'sql',name),'utf8');
const aht = migration('v55-83-AHT-invoice-who-pays.sql');
const ahu = migration('v55-83-AHU-bill-estimate-reviews.sql');
const id = '00000000-0000-4000-8000-000000000001';
const actor = '00000000-0000-4000-8000-000000000002';
const setup = `
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  create table users(id uuid primary key, active boolean);
  create table accounting_invoices(id uuid primary key, release_number text, edits integer default 0);
  create table pl_invoice_terms(invoice_id uuid primary key, shipping_terms text, shipping_cost_estimate numeric(14,2),
    customer_does_trucking boolean not null default false, customer_does_freight boolean not null default false);
  create table pl_release_part_estimates(release_key text,part text,amount numeric(14,2),primary key(release_key,part));
  create table warehouse_reference_index_24(order_id bigint primary key);
  create table preload_invoice_drafts_27(order_id bigint primary key, status text, invoice_id uuid);
  create table stub_credit_log(note text);
  grant select,insert,update on all tables in schema public to service_role;
  insert into users values ('${actor}',true);
  insert into accounting_invoices (id,release_number) values ('${id}','8123-1');
  insert into pl_invoice_terms values ('${id}','EXW',null,true,false);
  insert into warehouse_reference_index_24 values(73);
  insert into preload_invoice_drafts_27 values(73,'draft','${id}');

  create function public.stub_header(i uuid, shipping jsonb) returns void language plpgsql as $$
  begin
    update public.accounting_invoices set edits=edits+1 where id=i;
    update public.pl_invoice_terms set shipping_terms=shipping->>'shipping_terms',
      shipping_cost_estimate=case when shipping->>'shipping_terms'='EXW' then null
        else (shipping->>'shipping_cost_estimate')::numeric end where invoice_id=i;
  end $$;
  create function public.hub_edit_us_invoice(uuid,uuid,timestamptz,date,date,text,text,text,jsonb,jsonb,jsonb)
  returns void language plpgsql as $$
  begin perform public.stub_header($1,$11->'shipping'); end $$;
  create function public.hub_edit_us_invoice_v2(uuid,uuid,timestamptz,date,date,text,text,text,jsonb,jsonb,jsonb,text,numeric)
  returns jsonb language plpgsql as $$
  begin
    perform public.stub_header($1,$11->'shipping');
    insert into public.stub_credit_log values($12);
    return jsonb_build_object('credit',$13);
  end $$;
  create function public.write_preload_invoice_direct_1(bigint,integer,text,uuid,jsonb,jsonb)
  returns jsonb language plpgsql as $$
  declare d public.preload_invoice_drafts_27%rowtype;
  begin
    select * into strict d from public.preload_invoice_drafts_27 where order_id=$1;
    if d.status <> 'confirmed' then
      update public.preload_invoice_drafts_27 set status='confirmed' where order_id=$1;
      perform public.stub_header(d.invoice_id,$5);
    end if;
    return jsonb_build_object('status','confirmed','invoice_id',d.invoice_id);
  end $$;
`;

async function main() {
  const db = new PGlite();
  const query = async (sql,args=[]) => (await db.query(sql,args)).rows;
  const one = async (sql,args) => (await query(sql,args))[0];
  const view = async () => one(`select t.*,i.edits,d.status,(select count(*) from stub_credit_log) credits
    from pl_invoice_terms t join accounting_invoices i on i.id=t.invoice_id join preload_invoice_drafts_27 d using(invoice_id)`);
  const edit = (shipping, credit=false, expected=true) => one(`select hub_edit_us_invoice_shipping_1(
    $1,$2,now(),null,null,null,null,null,'[]','[]',$3 ${credit ? ",'adjustment',19.25" : ''}) as result`,
    [id,actor,JSON.stringify({shipping,...(expected?{shipping_expected:null}:{})})]);
  const confirm = (shipping,action='confirm') => one(`select write_preload_invoice_shipping_1(73,1,$1,$2,$3,'[]') as result`,
    [action,actor,JSON.stringify(shipping)]);
  const unchanged = async (operation, message) => {
    const before = await view();
    await assert.rejects(operation(),message);
    assert.deepEqual(await view(),before,'an invalid edit must roll back the entire writer');
  };
  const cnf = { shipping_terms:'CNF_INCLUDED',shipping_cost_estimate:100,
    customer_does_trucking:false,customer_does_trucking_answered:true,trucking_cost_estimate:20,
    customer_does_freight:false,customer_does_freight_answered:true,freight_cost_estimate:80 };
  const exw = { ...cnf,shipping_terms:'EXW',shipping_cost_estimate:null,customer_does_freight:true,
    customer_does_trucking:true,freight_cost_estimate:null,trucking_cost_estimate:null };
  const rejected = (promise,code) => assert.rejects(promise,e=>e.code===code);
  const review = (reason='Detention charge',fingerprint='a'.repeat(64),part='freight') => one(`
    insert into bill_estimate_reviews(warning_key,fingerprint,part,reason,seen_by,bill_cents,estimate_cents)
    values('source:81231:freight',$1,$2,$3,$4,10001,10000) returning id`,[fingerprint,part,reason,actor]);
  try {
    await db.exec(setup);
    await db.exec(aht);
    await db.exec(ahu);
    const legacy = await view();
    assert.equal(legacy.customer_does_trucking,true);
    assert.equal(legacy.customer_does_freight,false);
    assert.equal(legacy.customer_does_trucking_answered,false);
    assert.equal(legacy.customer_does_freight_answered,false);
    assert.equal(legacy.trucking_cost_estimate,null);
    assert.equal(legacy.freight_cost_estimate,null);
    assert.equal(legacy.edits,0);
    assert.equal((await one("select relrowsecurity as rls from pg_class where oid='public.bill_estimate_reviews'::regclass")).rls,true);
    const procedures=await query(`select oid, proname from pg_proc where pronamespace='public'::regnamespace and
      proname in ('apply_invoice_payers_1','write_preload_invoice_shipping_1','hub_edit_us_invoice_shipping_1')`);
    assert.equal(procedures.length,3);
    for (const role of ['anon','authenticated','service_role']) {
      for (const p of procedures) assert.equal((await one("select has_function_privilege($1,$2::oid,'EXECUTE') can",[role,p.oid])).can,role==='service_role');
      await db.exec('set role '+role);
      if(role!=='service_role') {
        await rejected(edit(cnf),'42501');
        await rejected(confirm(cnf),'42501');
        await rejected(review(),'42501');
        await rejected(query('select * from bill_estimate_reviews'),'42501');
        await db.exec('reset role');
      }
    }
    console.log('PASS migration syntax, preservation of previous answers, RLS and execution grants');

    await edit(cnf);
    assert.equal((await view()).trucking_cost_estimate,'20.00');
    assert.equal((await view()).freight_cost_estimate,'80.00');
    const mixed={...cnf,shipping_terms:'CNF_SEPARATE',customer_does_trucking:true,trucking_cost_estimate:null,shipping_cost_estimate:80};
    assert.deepEqual((await edit(mixed,true)).result,{credit:19.25});
    assert.equal((await view()).trucking_cost_estimate,null);
    assert((await view()).customer_does_trucking);
    await edit(exw);
    assert.equal((await view()).shipping_cost_estimate,null);
    await edit({...exw,customer_does_freight:false,freight_cost_estimate:88});
    assert.equal((await view()).shipping_cost_estimate,null);
    assert.equal((await view()).freight_cost_estimate,'88.00');
    await unchanged(()=>edit(cnf,false,false),/shipping terms changed/);
    for(const fields of [{customer_does_trucking_answered:false},{customer_does_freight_answered:null},
      {customer_does_trucking:'false'},{shipping_terms:'FOB'},{customer_does_trucking:true},
      {trucking_cost_estimate:null},{trucking_cost_estimate:-1},{freight_cost_estimate:80.001},
      {freight_cost_estimate:10000001},{freight_cost_estimate:10000000},{shipping_cost_estimate:99.99},
      {...exw,shipping_terms:'CNF_INCLUDED',shipping_cost_estimate:1}]) {
      await unchanged(()=>edit({...cnf,...fields},true),/Choose shipping|Check the shipping/);
    }
    await unchanged(()=>edit({...cnf,customer_does_freight:true}),/Check the shipping/);
    await unchanged(()=>confirm(mixed,'save'),/Choose Confirm/);
    await unchanged(()=>confirm({...cnf,freight_cost_estimate:null}),/Check the shipping/);
    assert.equal((await confirm(cnf)).result.invoice_id,id);
    assert.equal((await view()).status,'confirmed');
    await edit(mixed);
    const updated=await view();
    await confirm(cnf);
    assert.deepEqual(await view(),updated,'retry overwrote a later edit');
    console.log('PASS per-part choices, EXW and CNF, regular, credit and Preload rollback, confirmed retry');

    await db.exec(`update accounting_invoices set release_number='8123-1 AND 8123-2';
      insert into pl_release_part_estimates values ('81231','trucking',50),('81231','freight',40),
      ('81231','other',3),('81231','bond',1000),('81232','trucking',20)`);
    await edit(cnf);
    await unchanged(()=>edit({...cnf,shipping_cost_estimate:113}),/Check the shipping cost/);
    await db.exec("insert into pl_release_part_estimates values ('81232','freight',7)");
    await unchanged(()=>edit({...cnf,shipping_cost_estimate:119.99}),/Check the shipping cost/);
    await edit({...cnf,shipping_cost_estimate:120});
    await edit({...cnf,shipping_cost_estimate:121});
    assert.equal((await view()).shipping_cost_estimate,'121.00');
    assert.equal((await view()).freight_cost_estimate,'80.00');
    await db.exec("update pl_release_part_estimates set amount=0 where release_key='81232' and part='freight'");
    await edit({...cnf,shipping_cost_estimate:113});
    console.log('PASS incomplete vs complete release breakdowns, zero, other costs, bond exclusion, higher markup basis');

    await review();
    await rejected(review(),'23505');
    await review('Rechecked','b'.repeat(64));
    for(const invalid of [review.bind(null,'   '),review.bind(null,'x'.repeat(501)),review.bind(null,'valid','short'),review.bind(null,'valid','x'.repeat(64),'other')]) {
      await rejected(invalid(),'23514');
    }
    await rejected(query('update bill_estimate_reviews set reason=$1',['Replace reason']),'42501');
    await rejected(query('delete from bill_estimate_reviews'),'42501');
    const after=await view(), history=await query('select * from bill_estimate_reviews order by id');
    assert.equal(history.length,2);
    await db.exec('reset role');
    await db.exec(aht);
    await db.exec(ahu);
    assert.deepEqual(await view(),after);
    assert.deepEqual(await query('select * from bill_estimate_reviews order by id'),history);
    console.log('PASS insert-only reviews, reason/part/fingerprint constraints, uniqueness and both migrations rerun');
  } finally { await db.close(); }
}
main().catch(e=>{console.error(e.message,e.code || '',e.stack?.split('\n').slice(1,4).join('\n'));process.exitCode=1;});

// Local, isolated PostgreSQL. No Warehouse writes, customer data or network.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const us='QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const migration=name=>fs.readFileSync(path.join(__dirname,'../supabase',name+'.sql'),'utf8');
const direct=fs.readFileSync(path.join(__dirname,'../sql/preload-direct-confirmation.sql'),'utf8');

(async()=>{
  const db=new PGlite();
  const query=async(sql,args=[])=> (await db.query(sql,args)).rows;
  const one=async(sql,args)=>(await query(sql,args))[0];
  const count=async(table)=> (await one('select count(*)::int as n from public.'+table)).n;
  const list=async()=> (await one('select public.list_preload_invoices_27() as result')).result;
  const get=async n=>(await list()).find(r=>r.order_id===n);
  const add=(n,release,number,po=null,wave=null,business=us)=>query(`
    insert into accounting_invoices(id,wave_business_id,currency,invoice_number,release_number,source,po_so_number,wave_invoice_id)
    values($1,$2,'USD',$3,$4,$5,$6,$7)`,[id(n),business,number,release,wave?'wave_import':'hub',po,wave]);
  const warehouse=(n,release,num,stage='preload')=>query(`
    insert into warehouse_reference_index_24(order_id,release,stage,america_reference,observed_at)
    values($1,$2,$3,$4,now()) on conflict(order_id) do update set release=excluded.release,stage=excluded.stage,
      america_reference=excluded.america_reference,observed_at=now()`,[n,release,stage,String(num)]);
  const mirror=(n,release,name='Maa Kirpa')=>query(`
    insert into pl_warehouse_shipping (order_id,release_number,customer_name,order_created)
    values($1,$2,$3,'2026-12-15')`,[n,release,name]);
  const observe=async rows=>(await one('select public.observe_preload_customers_27($1) as n',[JSON.stringify(rows)])).n;
  const h={accounting_customer_id:id(20),invoice_date:'2026-12-16',due_date:'2027-01-02',shipping_terms:'EXW',
    notes:'Final details',customer_does_trucking:true,customer_does_freight:false};
  const items=[{description:'Material',quantity:1.005,unit_price:1},
    {description:'Handling',quantity:2,unit_price:10.01},{description:'Discount',quantity:0.5,unit_price:-1.01}];
  const write=async(n,v,action,header=h,lines=items,actor=1)=>(await one(
    'select public.write_preload_invoice_direct_1($1,$2,$3,$4,$5,$6) as d',
    [n,v,action,id(actor),JSON.stringify(header),JSON.stringify(lines)])).d;
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table users(id uuid primary key,active boolean,name text);
      create table accounting_customers(id uuid primary key,company_name text,wave_business_id text,
        record_status text default 'active',status text default 'active',merged_into uuid);
      create table accounting_invoices(
        id uuid primary key,business_id uuid,wave_business_id text,currency text,invoice_number text,
        release_number text,wave_invoice_id text,record_status text,notes text,source text default 'hub',po_so_number text,
        accounting_customer_id uuid,invoice_date date,due_date date,terms text,total_amount numeric(14,2),
        amount_paid numeric(14,2),balance_due numeric(14,2),payment_status text,approval_status text,
        ready_for_wave bool default false,wave_sync_status text default 'not_synced',
        approved_by uuid,approved_at timestamptz,created_by uuid,updated_by uuid);
      create table accounting_invoice_items(
        id uuid primary key default gen_random_uuid(),invoice_id uuid not null,business_id uuid,wave_business_id text,
        description text,quantity numeric(14,3),unit_price numeric(14,2),line_total numeric(14,2),sku text,product_ref text,
        sort_order int,wave_product_id text,wave_product_name text,wave_product_source text);
      create table pl_invoice_terms(invoice_id uuid primary key,basis text,shipping_terms text,shipping_cost_estimate numeric,updated_by text);
      create table pl_release_part_estimates(release_key text,part text,amount numeric);
      create table pl_warehouse_shipping(
        order_id int primary key,source text default 'nextrade-live',section text default 'main',release_number text,
        customer_name text,order_created date,status text,superseded bool default false,conflict bool default false);
      create table hub_audit_log(actor_id uuid,action text not null,entity text,entity_id text,details jsonb);
      create table warehouse_reference_index_24(
        order_id bigint primary key check(order_id>0),release text,stage text,
        america_reference text,stamp text,observed_at timestamptz not null);
      grant select,insert,update on accounting_invoices to authenticated,service_role;
      grant select on warehouse_reference_index_24 to service_role;
      alter table warehouse_reference_index_24 enable row level security;
      insert into users values ('${id(1)}',true,'Editor'), ('${id(2)}',true,'Approver'), ('${id(3)}',false,'Inactive');
      insert into accounting_customers(id,company_name,wave_business_id) values
        ('${id(20)}',' MAA KIRPA ','${us}'),('${id(21)}','M/S MAA KIRPA','${us}'),
        ('${id(22)}','MAA KIRPA','other'),('${id(23)}','Acme','${us}'),('${id(24)}','ACME','${us}');
      insert into accounting_customers(id,company_name,wave_business_id,status,merged_into) values
        ('${id(25)}','Inactive','${us}','inactive',null),('${id(26)}','Merged','${us}','active','${id(20)}');
    `);
    await db.exec(migration('america-invoice-25'));
    for(const [oid,rel,num] of [[1718,'1002-1229',1884],[1752,'1002-1241',1885],[98,'1002-1300',1998]]) {
      await mirror(oid,rel);
      await warehouse(oid,rel,num);
    }
    await db.exec(migration('preload-invoice-27'));
    // No Wave product catalog or connection exists in this database.
    await db.exec('alter default privileges in schema public grant all on tables to anon,authenticated,service_role');
    await db.exec('alter default privileges in schema public grant all on sequences to anon,authenticated,service_role');
    await db.exec(direct);
    assert.deepEqual((await list()).map(r=>r.order_id).sort(),[1718,1752]);
    assert.equal((await get(1718)).header.accounting_customer_id,id(20));
    assert.equal((await get(1718)).order_created,'2026-12-15');
    assert.equal((await get(1752)).warehouse_customer,'Maa Kirpa');
    assert.equal((await get(1752)).invoice_number,'AMERICA 1885');
    const initial=await get(1718);
    await warehouse(98,'1002-1300',1998);
    assert.equal(await get(98),undefined);
    for(const role of ['anon','authenticated']) {
      await db.exec('set role '+role);
      await assert.rejects(list(),/permission denied/);
      await assert.rejects(write(1718,1,'confirm'),/permission denied/);
      await assert.rejects(observe([]),/permission denied/);
      await assert.rejects(count('preload_invoice_drafts_27'),/permission denied/);
      await assert.rejects(count('preload_invoice_history_1'),/permission denied/);
      await assert.rejects(query("select nextval('public.preload_invoice_history_1_id_seq')"),/permission denied/);
      if(role==='authenticated') {
        await assert.rejects(add(5,'1002-1229',null),/Preload draft/);
        await assert.rejects(add(6,null,'AMERICA 1884','1002-1229','W'),/Preload draft/);
      }
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    await assert.rejects(query("select public.write_preload_invoice_27(1718,1,'save',$1,'{}','[]')",[id(1)]),/permission denied/);
    for(const privilege of ['INSERT','UPDATE','DELETE','TRUNCATE']) {
      assert.equal((await one("select has_table_privilege(current_user,'public.preload_invoice_history_1',$1) as ok",[privilege])).ok,false);
    }
    await assert.rejects(query("update preload_invoice_drafts_27 set status='confirmed'"),/permission denied/);
    for(const oldAction of ['review','reopen']) await assert.rejects(write(1718,1,oldAction),{code:'P0001'});
    await assert.rejects(write(1718,1,'save',{},[],3),/active Hub user/);
    await assert.rejects(write(1718,1,'save',{release_number:'fake'},[]),/cannot be edited/);
    await assert.rejects(write(1718,1,'confirm',{...h,ready_for_wave:true}),/cannot be edited/);
    await assert.rejects(write(1718,1,'confirm',{...h,customer_does_trucking:'true'}),/trucking/);
    await assert.rejects(write(1718,1,'save',{...h,customer_does_freight:1}),/freight/);
    const partial=await write(1718,1,'save',{notes:'Incomplete'},[]);
    assert.equal(partial.status,'draft');
    assert.equal(partial.revision,2);
    const saved=await one('select * from preload_invoice_history_1');
    assert.equal(saved.action,'preload_invoice_save');
    assert.equal(saved.order_id,1718);
    assert.equal(saved.invoice_id,null);
    assert.equal(saved.actor_name,'Editor');
    assert.equal(saved.actor_id,id(1));
    assert.deepEqual(saved.details.before,{header:initial.header,items:[],status:'draft',revision:1});
    assert.deepEqual(saved.details.after,{header:{notes:'Incomplete'},items:[],status:'draft',revision:2});
    await assert.rejects(write(1718,1,'confirm'),/draft changed/);
    for(const rejectedCustomer of [22,25,26]) {
      await assert.rejects(write(1718,2,'confirm',{...h,accounting_customer_id:id(rejectedCustomer)}),/KTC US customer/);
    }
    await assert.rejects(write(1718,2,'confirm',{...h,due_date:'2026-01-02'}),/due date/);
    await assert.rejects(write(1718,2,'confirm',{...h,shipping_terms:'CNF_INCLUDED'}),/shipping cost/);
    await assert.rejects(write(1718,2,'confirm',h,[]),/invoice line/);
    await assert.rejects(write(1718,2,'confirm',h,[{...items[0],quantity:1.0005}]),/quantity/);
    await assert.rejects(write(1718,2,'confirm',h,[{...items[0],unit_price:0}]),/total must be positive/);
    await assert.rejects(write(1718,2,'confirm',h,[items[2]]),/total must be positive/);
    await assert.rejects(write(1718,2,'confirm',h,[items[1],{...items[2],unit_price:-1.001}]),{code:'P0001'});
    await db.exec('reset role');
    assert.equal(await count('accounting_invoices'),0);
    assert.equal(await count('accounting_invoice_items'),0);
    assert.equal(await count('pl_invoice_terms'),0);
    // Stale reads, ineligible orders and changed identities must keep the submitted work intact.
    await query("update warehouse_reference_index_24 set observed_at=now()-interval '41 minutes' where order_id=1718");
    await assert.rejects(write(1718,2,'confirm'),/current Warehouse/);
    await warehouse(1718,'1002-1229',1884,'cancelled');
    assert.match((await get(1718)).blocked_reason,/eligible stage/);
    await assert.rejects(write(1718,2,'confirm'),/eligible stage/);
    await warehouse(1718,'1002-1229',1888);
    await assert.rejects(write(1718,2,'confirm'),/reference has changed/);
    await warehouse(1718,'1002-1229','AMERICA 1884');
    await assert.rejects(write(1718,2,'confirm'),/reference has changed/);
    await warehouse(1718,'1002-1229',1884,'shipped');
    await warehouse(89,'1002-9999',1884);
    await assert.rejects(write(1718,2,'confirm'),/More than one/);
    await warehouse(89,'1002-9999',2001,'ineligible');
    // Losing the audit write rolls back the header, details, terms and status together.
    await db.exec("alter table hub_audit_log add constraint fail_test check(action<>'invoice_approved')");
    await assert.rejects(write(1718,2,'confirm'),/fail_test/);
    const rolledBack=await get(1718);
    assert.equal(rolledBack.revision,2);
    assert.equal(rolledBack.header.notes,'Incomplete');
    assert.deepEqual(rolledBack.items,[]);
    assert.equal(await count('accounting_invoices'),0);
    assert.equal(await count('accounting_invoice_items'),0);
    assert.equal(await count('pl_invoice_terms'),0);
    await db.exec("alter table hub_audit_log drop constraint fail_test");
    // Private version history is part of the same transaction as posting.
    await db.exec("alter table preload_invoice_history_1 add constraint fail_history check(action<>'preload_invoice_confirm')");
    await assert.rejects(write(1718,2,'confirm'),/fail_history/);
    assert.equal((await get(1718)).revision,2);
    assert.equal(await count('accounting_invoices'),0);
    assert.equal(await count('preload_invoice_history_1'),1);
    await db.exec("alter table preload_invoice_history_1 drop constraint fail_history; set role service_role");
    const posted=await write(1718,2,'confirm',h,items,2);
    assert.equal(posted.status,'confirmed');
    assert.equal(posted.revision,3);
    // Re-enter the locked branch as a simultaneous confirmer would. Only the
    // same actor retrying identical contents and revision can receive success.
    assert.equal((await write(1718,2,'confirm',h,items,2)).invoice_id,posted.invoice_id);
    await assert.rejects(write(1718,2,'confirm',{...h,notes:'Unsaved change'},items,2),/This draft changed/);
    await assert.rejects(write(1718,2,'confirm',h,items.slice(0,2),2),/This draft changed/);
    await assert.rejects(write(1718,2,'confirm',h,items,1),/This draft changed/);
    await assert.rejects(write(1718,1,'confirm',h,items,2),/This draft changed/);
    await assert.rejects(write(1718,3,'confirm',h,items,2),/This draft changed/);
    await assert.rejects(write(1718,3,'save'),{code:'P0001'});
    assert.equal(await get(1718),undefined);
    await db.exec('reset role');
    assert.equal(await count('accounting_invoices'),1);
    const i=await one('select * from accounting_invoices');
    assert.equal(i.invoice_number,'AMERICA 1884');
    assert.equal(i.release_number,'1002-1229');
    assert.equal(i.notes,h.notes);
    assert.equal(i.created_by,id(1));
    assert.equal(i.approved_by,id(2));
    assert.equal(i.approval_status,'approved');
    assert.equal(i.payment_status,'unpaid');
    assert.equal(i.source,'hub_preload');
    assert.equal(i.ready_for_wave,false);
    assert.equal(i.wave_sync_status,'not_synced');
    assert.equal(Number(i.total_amount),20.52);
    assert.equal(Number(i.balance_due),20.52);
    assert.equal(i.wave_invoice_id,null);
    const terms=await one('select * from pl_invoice_terms');
    assert.equal(terms.basis,'EXW');
    assert.equal(terms.customer_does_trucking,true);
    assert.equal(terms.customer_does_freight,false);
    const lines=await query('select * from accounting_invoice_items order by sort_order');
    assert.deepEqual(lines.map(l=>Number(l.line_total)),[1.01,20.02,-0.51]);
    assert.ok(lines.every(l=>l.wave_product_id===null && l.wave_product_name===null && l.wave_product_source===null));
    const approval=await query("select actor_id,details from hub_audit_log where action='invoice_approved'");
    assert.equal(approval.length,1);
    assert.equal(approval[0].actor_id,id(2));
    assert.equal(approval[0].details.total_amount,20.52);
    const versions=await query('select * from preload_invoice_history_1 order by id desc');
    assert.equal(versions.length,2);
    const latest=versions[0];
    assert.equal(latest.actor_name,'Approver');
    assert.equal(latest.actor_id,id(2));
    assert.equal(latest.action,'preload_invoice_confirm');
    assert.equal(latest.invoice_id,posted.invoice_id);
    assert.equal(latest.details.invoice_id,posted.invoice_id);
    assert.equal(latest.details.warehouse_order_id,1718);
    assert.equal(latest.details.invoice_number,'AMERICA 1884');
    assert.equal(latest.details.release_number,'1002-1229');
    assert.deepEqual(latest.details.before,saved.details.after);
    assert.deepEqual(latest.details.after,{header:h,items,status:'confirmed',revision:3});
    assert.equal((await query("select * from hub_audit_log where details ?| array['before','after','header','items']")).length,0);
    await query("update accounting_invoices set approval_status='internal_review',ready_for_wave=false");
    await query("update accounting_invoices set approval_status='approved',ready_for_wave=true");
    assert.equal((await one('select ready_for_wave from accounting_invoices')).ready_for_wave,false);
    await assert.rejects(query("update accounting_invoices set source='hub'"),/source/);
    await assert.rejects(add(7,'1002-1229',null),/already on an invoice/);
    await assert.rejects(add(8,null,'OTHER','1002-9000 + 1002-1229'),/already has an invoice/);
    await assert.rejects(add(9,'1002-1241','AMERICA 1884'),/requires invoice number/);
    await assert.rejects(query("update accounting_invoices set release_number=null,invoice_number='other'"),/Keep the confirmed/);
    // Audit an override only with actual cost components recorded.
    await query("insert into pl_release_part_estimates values('10021241','freight',90),('10021241','trucking',10)");
    const cnf={...h,shipping_terms:'CNF_SEPARATE',shipping_cost_estimate:100,customer_does_trucking:false,customer_does_freight:true};
    const shipping=[{description:'Freight',quantity:1,unit_price:95}];
    await assert.rejects(write(1752,1,'confirm',cnf,shipping),/override/);
    // Confirm a brand-new order without any prior save.
    const fresh=await write(1752,1,'confirm',{...cnf,markup_override_note:'Approved reduced rate'},shipping);
    assert.equal(fresh.status,'confirmed');
    assert.equal(fresh.revision,2);
    const shippingTerms=await one('select * from pl_invoice_terms where invoice_id=$1',[fresh.invoice_id]);
    assert.equal(shippingTerms.customer_does_trucking,false);
    assert.equal(shippingTerms.customer_does_freight,true);
    assert.equal((await one("select details from hub_audit_log where action='shipping_markup_override'")).details.reason,'Approved reduced rate');
    // A feed snapshot can precede the P&L job. Unknown customers stay unassigned.
    await warehouse(90,'1002-1301',1886,'shipping_in_process');
    const snap={order_id:90,release:'1002-1301',stage:'shipping_in_process',america_reference:'1886',customer_name:'ACME'};
    assert.equal(await observe([{...snap,america_reference:'9999'}]),0);
    assert.equal(await observe([snap,snap]),1);
    assert.equal(await observe([snap]),0);
    assert.equal((await get(90)).warehouse_customer,'ACME');
    assert.equal((await get(90)).header.accounting_customer_id,undefined);
    await write(90,1,'save');
    await db.exec('set role service_role');
    await add(99,null,'AMERICA 1886','1002-1301','W-1');
    await db.exec('reset role');
    await assert.rejects(write(90,2,'confirm'),/invoice already uses/);
    assert.match((await get(90)).blocked_reason,/invoice already uses/);
    await add(101,'1002-1302 / 1002-1303','STANDARD');
    await add(102,null,'OTHER','1002-1304; 1002-13050');
    assert.equal((await one('update accounting_invoices set ready_for_wave=true where id=$1 returning ready_for_wave',[id(101)])).ready_for_wave,true);
    for(const [n,stage] of [[2,'preload'],[3,'preload'],[4,'preload'],[5,'shipped'],[6,'pending'],[7,'ineligible'],[8,'preload']]) {
      await mirror(100+n,'1002-130'+n,n===8?'Test account':'Client');
      await warehouse(100+n,'1002-130'+n,1886+n,stage);
      assert.equal(!!(await get(100+n)),n===5);
    }
    await warehouse(106,'1002-1306',1892);
    assert.equal((await get(106)).status,'draft');
    await warehouse(106,'1002-1306',1892);
    assert.equal((await get(106)).revision,1);
    await warehouse(106,'1002-1306',1892,'closed');
    assert.equal((await get(106)).blocked_reason,null);
    await mirror(110,'1002-1310');
    await warehouse(110,'1002-1310',1950,'closed');
    assert.equal(await get(110),undefined);
    await warehouse(110,'1002-1310','1002-1310-1950');
    assert.equal(await get(110),undefined);
    await assert.rejects(add(110,null,'1002-1306-1892'),/Preload draft/);
    assert.equal(await count('accounting_invoices'),5);
    // Simulate two pre-upgrade rows with old product selections. One is edited and
    // saved first, the other can be confirmed as soon as the user opens it.
    for(const n of [201,202]) {
      const release='1002-'+(1200+n);
      await mirror(n,release);await warehouse(n,release,2000+n);
      await query("update preload_invoice_drafts_27 set status='review',header=$1,items=$2 where order_id=$3",
        [JSON.stringify({...h,notes:'Old version'}),JSON.stringify([{...items[0],wave_product_id:'obsolete'}]),n]);
      assert.equal((await get(n)).status,'review');
      await assert.rejects(write(n,1,'reopen'),{code:'P0001'});
    }
    // Reapplying the upgrade preserves open drafts, posted invoices, and audit history.
    const before=await list(),auditCount=await count('hub_audit_log');
    await db.exec(direct);
    assert.deepEqual(await list(),before);
    assert.equal(await count('accounting_invoices'),5);
    assert.equal(await count('hub_audit_log'),auditCount);
    await db.exec('set role service_role');
    await assert.rejects(query("select public.write_preload_invoice_27(202,1,'confirm',$1,null,null)",[id(1)]),/permission denied/);
    await db.exec('reset role');
    const changed=await write(201,1,'save',{...h,notes:'Edited'},items);
    assert.equal(changed.status,'draft');
    assert.equal(changed.header.notes,'Edited');
    assert.equal(changed.items[2].unit_price,-1.01);
    await assert.rejects(write(201,1,'confirm'),/draft changed/);
    const legacy=await write(201,2,'confirm',changed.header,changed.items);
    assert.equal(legacy.status,'confirmed');
    const oldReview=await write(202,1,'confirm',h,[items[0]]);
    assert.equal(oldReview.status,'confirmed');
    assert.equal((await one('select notes from accounting_invoices where id=$1',[oldReview.invoice_id])).notes,h.notes);
    assert.equal((await one('select wave_product_id from accounting_invoice_items where invoice_id=$1',[oldReview.invoice_id])).wave_product_id,null);
    assert.equal(await count('accounting_invoices'),7);
    assert.deepEqual(await query('select source,count(*)::int as n from accounting_invoices group by source order by source'),
      [{source:'hub',n:2},{source:'hub_preload',n:4},{source:'wave_import',n:1}]);
    await require('./helpers/preload-invoice-history-1.cjs')({db,query,one,count,mirror,warehouse,write,id,us,h,items});
    // The live database gets all three parts as ONE transaction (sql/v55-83-AHX-preload-confirm-install.sql).
    // That file must be exactly the three tested files stitched together, and must run cleanly, twice, changing no row.
    const source=name=>fs.readFileSync(path.join(__dirname,'../sql',name),'utf8').split('\r\n').join('\n');
    const install=source('v55-83-AHX-preload-confirm-install.sql');
    const statements=text=>text.split('\n').filter(line=>!['begin;','commit;'].includes(line.trim()) && !line.startsWith('-- ') && line.trim()).join('\n');
    const three=['preload-direct-confirmation.sql','invoice-change-history.sql','preload-ask-max.sql'].map(source);
    assert.equal(statements(install),three.map(statements).join('\n'),'the install file is out of step with its three source files');
    assert.equal(install.split('\n').filter(line=>line.trim()==='begin;').length,1);
    assert.equal(install.split('\n').filter(line=>line.trim()==='commit;').length,1);
    const tables=['preload_invoice_history_1','accounting_invoices','accounting_invoice_items','preload_invoice_drafts_27','hub_audit_log'];
    const sizes=async()=>Promise.all(tables.map(count));
    const beforeInstall=await sizes();
    await db.exec(install);await db.exec(install);
    assert.deepEqual(await sizes(),beforeInstall,'installing again must not add or change rows');
    assert.equal(await count('preload_invoice_asks_1'),0);
    // Still working afterwards: a new draft saved through the writer is recorded once more in the history.
    await warehouse(9901,'1002-9901',1990);await mirror(9901,'1002-9901','Sample Buyer');
    assert.equal(await observe([{order_id:9901,customer_name:'Sample Buyer',stage:'preload',release:'1002-9901',america_reference:'1990'}]),1);
    const afterInstall=await write(9901,1,'save');
    assert.deepEqual([afterInstall.status,afterInstall.revision],['draft',2]);
    assert.equal((await one("select action from preload_invoice_history_1 where order_id=9901 order by id desc limit 1")).action,'preload_invoice_save');
    console.log('PASS one-transaction install file: equal to its three sources, runs twice, changes no row, writer and history still work.');
    console.log('PASS Preload queue, permissions, conflicts, discounts, direct and legacy confirmation, shipping terms, retries and audit.');
  } finally { await db.close(); }
})().catch(e=>{console.error(e.message,e.where||e.stack);process.exitCode=1;});

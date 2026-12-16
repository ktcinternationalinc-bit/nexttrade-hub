// Local, isolated PostgreSQL. No Warehouse writes, customer data or network.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const us='QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const migration=name=>fs.readFileSync(path.join(__dirname,'../supabase',name+'.sql'),'utf8');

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
  const h={accounting_customer_id:id(20),invoice_date:'2026-12-16',due_date:'2027-01-02',shipping_terms:'EXW',notes:'Review me'};
  const items=[{description:'Material',quantity:1.005,unit_price:1,wave_product_id:'p',wave_product_name:'Fabric'},
    {description:'Handling',quantity:2,unit_price:10.01}];
  const write=async(n,v,action,header=h,lines=items,actor=1)=>(await one(
    'select public.write_preload_invoice_27($1,$2,$3,$4,$5,$6) as d',
    [n,v,action,id(actor),JSON.stringify(header),JSON.stringify(lines)])).d;
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table users(id uuid primary key,active boolean);
      create table accounting_customers(id uuid primary key,company_name text,wave_business_id text,
        record_status text default 'active',status text default 'active',merged_into uuid);
      create table accounting_invoices(
        id uuid primary key,business_id uuid,wave_business_id text,currency text,invoice_number text,
        release_number text,wave_invoice_id text,record_status text,notes text,source text,po_so_number text,
        accounting_customer_id uuid,invoice_date date,due_date date,terms text,total_amount numeric(14,2),
        amount_paid numeric(14,2),balance_due numeric(14,2),payment_status text,approval_status text,
        ready_for_wave bool,approved_by uuid,approved_at timestamptz,created_by uuid,updated_by uuid);
      create table accounting_invoice_items(
        id uuid primary key default gen_random_uuid(),invoice_id uuid not null,business_id uuid,wave_business_id text,
        description text,quantity numeric(14,3),unit_price numeric(14,2),line_total numeric(14,2),sku text,product_ref text,
        sort_order int,wave_product_id text,wave_product_name text,wave_product_source text);
      create table pl_invoice_terms(invoice_id uuid primary key,basis text,shipping_terms text,shipping_cost_estimate numeric,updated_by text);
      create table pl_release_part_estimates(release_key text,part text,amount numeric);
      create table wave_products(wave_business_id text,wave_product_id text,name text,is_archived bool,primary key(wave_business_id,wave_product_id));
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
      insert into users values ('${id(1)}',true), ('${id(2)}',true), ('${id(3)}',false);
      insert into accounting_customers(id,company_name,wave_business_id) values
        ('${id(20)}',' MAA KIRPA ','${us}'),('${id(21)}','M/S MAA KIRPA','${us}'),
        ('${id(22)}','MAA KIRPA','other'),('${id(23)}','Acme','${us}'),('${id(24)}','ACME','${us}');
      insert into wave_products values ('${us}','p','Fabric',false), ('other','f','Fabric',false);
    `);
    await db.exec(migration('america-invoice-25'));
    for(const [oid,rel,num] of [[1718,'1002-1229',1884],[1752,'1002-1241',1885],[98,'1002-1300',1998]]) {
      await mirror(oid,rel);
      await warehouse(oid,rel,num);
    }
    await db.exec(migration('preload-invoice-27'));
    assert.deepEqual((await list()).map(r=>r.order_id).sort(),[1718,1752]);
    assert.equal((await get(1718)).header.accounting_customer_id,id(20));
    assert.equal((await get(1718)).order_created,'2026-12-15');
    assert.equal((await get(1752)).warehouse_customer,'Maa Kirpa');
    assert.equal((await get(1752)).invoice_number,'AMERICA 1885');
    await warehouse(98,'1002-1300',1998);
    assert.equal(await get(98),undefined);
    for(const role of ['anon','authenticated']) {
      await db.exec('set role '+role);
      await assert.rejects(list(),/permission denied/);
      await assert.rejects(write(1718,1,'confirm'),/permission denied/);
      await assert.rejects(observe([]),/permission denied/);
      await assert.rejects(count('preload_invoice_drafts_27'),/permission denied/);
      if(role==='authenticated') {
        await assert.rejects(add(5,'1002-1229',null),/Preload draft/);
        await assert.rejects(add(6,null,'AMERICA 1884','1002-1229','W'),/Preload draft/);
      }
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    await assert.rejects(query("update preload_invoice_drafts_27 set status='confirmed'"),/permission denied/);
    await assert.rejects(write(1718,1,'confirm'),/reviewed invoice/);
    await assert.rejects(write(1718,1,'save',{},[],3),/active Hub user/);
    await assert.rejects(write(1718,1,'save',{release_number:'fake'},[]),/cannot be edited/);
    const partial=await write(1718,1,'save',{notes:'Incomplete'},[]);
    assert.equal(partial.status,'draft');
    assert.equal(partial.revision,2);
    await assert.rejects(write(1718,1,'review'),/draft changed/);
    await assert.rejects(write(1718,2,'review',{...h,accounting_customer_id:id(22)}),/KTC US customer/);
    await assert.rejects(write(1718,2,'review',{...h,due_date:'2026-01-02'}),/due date/);
    await assert.rejects(write(1718,2,'review',{...h,shipping_terms:'CNF_INCLUDED'}),/shipping cost/);
    await assert.rejects(write(1718,2,'review',h,[]),/invoice line/);
    await assert.rejects(write(1718,2,'review',h,[{...items[0],wave_product_id:'f'}]),/KTC US product/);
    await assert.rejects(write(1718,2,'review',h,[{...items[0],quantity:1.0005}]),/quantity/);
    await assert.rejects(write(1718,2,'review',h,[{...items[0],unit_price:0}]),/total must be positive/);
    const rev=await write(1718,2,'review');
    assert.equal(rev.status,'review');
    await assert.rejects(write(1718,3,'save'),/reviewed invoice/);
    assert.equal((await write(1718,3,'reopen',{},[])).items.length,2);
    await write(1718,4,'review');
    await db.exec('reset role');
    assert.equal(await count('accounting_invoices'),0);
    assert.equal(await count('accounting_invoice_items'),0);
    assert.equal(await count('pl_invoice_terms'),0);
    // Stale reads, ineligible orders and changed identities must keep the submitted work intact.
    await query("update warehouse_reference_index_24 set observed_at=now()-interval '41 minutes' where order_id=1718");
    await assert.rejects(write(1718,5,'confirm'),/current Warehouse/);
    await warehouse(1718,'1002-1229',1884,'cancelled');
    assert.match((await get(1718)).blocked_reason,/eligible stage/);
    await assert.rejects(write(1718,5,'confirm'),/eligible stage/);
    await warehouse(1718,'1002-1229',1888);
    await assert.rejects(write(1718,5,'confirm'),/reference has changed/);
    await warehouse(1718,'1002-1229','AMERICA 1884');
    await assert.rejects(write(1718,5,'confirm'),/reference has changed/);
    await warehouse(1718,'1002-1229',1884,'shipped');
    await warehouse(89,'1002-9999',1884);
    await assert.rejects(write(1718,5,'confirm'),/More than one/);
    await warehouse(89,'1002-9999',2001,'ineligible');
    // Losing the audit write rolls back the header, details, terms and status together.
    await db.exec("alter table hub_audit_log add constraint fail_test check(action<>'invoice_approved')");
    await assert.rejects(write(1718,5,'confirm'),/fail_test/);
    assert.equal((await get(1718)).revision,5);
    assert.equal(await count('accounting_invoices'),0);
    assert.equal(await count('accounting_invoice_items'),0);
    assert.equal(await count('pl_invoice_terms'),0);
    await db.exec("alter table hub_audit_log drop constraint fail_test; set role service_role");
    const posted=await write(1718,5,'confirm',{notes:'Do not trust this'},[],2);
    assert.equal(posted.status,'confirmed');
    assert.equal((await write(1718,5,'confirm')).invoice_id,posted.invoice_id);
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
    assert.equal(i.ready_for_wave,true);
    assert.equal(Number(i.total_amount),21.03);
    assert.equal(Number(i.balance_due),21.03);
    assert.equal(i.wave_invoice_id,null);
    assert.equal((await one('select * from pl_invoice_terms')).basis,'EXW');
    assert.equal(await count('accounting_invoice_items'),2);
    await assert.rejects(add(7,'1002-1229',null),/already on an invoice/);
    await assert.rejects(add(8,null,'OTHER','1002-9000 + 1002-1229'),/already has an invoice/);
    await assert.rejects(add(9,'1002-1241','AMERICA 1884'),/requires invoice number/);
    await assert.rejects(query("update accounting_invoices set release_number=null,invoice_number='other'"),/Keep the confirmed/);
    // Audit an override only with actual cost components recorded.
    await query("insert into pl_release_part_estimates values('10021241','freight',90),('10021241','trucking',10)");
    const cnf={...h,shipping_terms:'CNF_SEPARATE',shipping_cost_estimate:100};
    const shipping=[{description:'Freight',quantity:1,unit_price:95}];
    await assert.rejects(write(1752,1,'review',cnf,shipping),/override/);
    await write(1752,1,'review',{...cnf,markup_override_note:'Approved reduced rate'},shipping);
    await write(1752,2,'confirm');
    assert.equal((await one("select details from hub_audit_log where action='shipping_markup_override'")).details.reason,'Approved reduced rate');
    // A feed snapshot can precede the P&L job. Unknown customers stay unassigned.
    await warehouse(90,'1002-1301',1886,'shipping_in_process');
    const snap={order_id:90,release:'1002-1301',stage:'shipping_in_process',america_reference:'1886',customer_name:'ACME'};
    assert.equal(await observe([{...snap,america_reference:'9999'}]),0);
    assert.equal(await observe([snap,snap]),1);
    assert.equal(await observe([snap]),0);
    assert.equal((await get(90)).warehouse_customer,'ACME');
    assert.equal((await get(90)).header.accounting_customer_id,undefined);
    await write(90,1,'review');
    await db.exec('set role service_role');
    await add(99,null,'AMERICA 1886','1002-1301','W-1');
    await db.exec('reset role');
    await assert.rejects(write(90,2,'confirm'),/invoice already uses/);
    assert.match((await get(90)).blocked_reason,/invoice already uses/);
    await add(101,'1002-1302 / 1002-1303','STANDARD');
    await add(102,null,'OTHER','1002-1304; 1002-13050');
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
    console.log('PASS AHS.27: isolated Preload queue, permissions, conflicts, partial saves, revision checks, review, atomic confirmation, retries and audit.');
  } finally { await db.close(); }
})().catch(e=>{console.error(e.message,e.where||e.stack);process.exitCode=1;});

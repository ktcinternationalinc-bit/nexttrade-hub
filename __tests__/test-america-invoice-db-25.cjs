// Fresh in-memory PostgreSQL. No connected database or provider calls.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
require('sucrase/register');
const {US_WAVE_BUSINESS_ID:us}=require('../src/lib/business-of');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');

(async()=>{
  const db=new PGlite();
  const query=async(sql,args=[])=> (await db.query(sql,args)).rows;
  const first=async(sql,args)=>(await query(sql,args))[0];
  const add=(n,release,number,options={})=>first(`
    insert into public.accounting_invoices(id,wave_business_id,currency,invoice_number,release_number,wave_invoice_id,record_status,source,po_so_number)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning invoice_number,release_number,wave_invoice_id`,
    [id(n),options.business??us,options.currency??'USD',number,release,options.wave??null,options.state??'active',options.source??'hub',options.po??null]);
  const lookup=async(release,invoice=null)=>(await first(
    'select public.invoice_reference_lookup_25($1,$2) as result',[release,invoice])).result;
  const refresh=(oid,release,number,stage='shipped',seconds=0)=>query(
    "select public.refresh_america_ref_25($1,$2,$3,$4,now()+($5::int*interval '1 second'))",
    [oid,release,stage,number,seconds]);
  const invoice=n=>first('select invoice_number,release_number,wave_invoice_id from public.accounting_invoices where id=$1',[id(n)]);
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table public.accounting_invoices(
        id uuid primary key,wave_business_id text,currency text,invoice_number text,
        release_number text,wave_invoice_id text,record_status text,notes text,source text,po_so_number text);
      grant select,insert,update on public.accounting_invoices to authenticated,service_role;
      create table public.warehouse_reference_index_24(
        order_id bigint primary key check(order_id>0),release text,stage text,
        america_reference text,stamp text,observed_at timestamptz not null);
      alter table public.warehouse_reference_index_24 enable row level security;
      revoke all on public.warehouse_reference_index_24 from public,anon,authenticated;
      grant select on public.warehouse_reference_index_24 to service_role;
    `);
    // Existing legacy collisions are allowed to remain, including archived rows.
    await add(1,'1001-1000','AMERICA 1567');
    await add(2,'1001-1001','America #01567',{state:'archived',wave:'123456789012345'});
    await add(3,'1001-1002','AMERICA 1890',{state:'archived'});
    await add(4,'1001-1003','AMERICA 1884',{business:'another-company'});
    await add(5,'1001-1004','AMERICA 1884',{currency:'EGP'});
    const old=await query('select * from public.accounting_invoices order by id');
    const sql=fs.readFileSync(path.join(__dirname,'../supabase/america-invoice-25.sql'),'utf8');
    await db.exec(sql);
    assert.deepEqual(await query('select * from public.accounting_invoices order by id'),old);
    for(const role of ['anon','authenticated','service_role']) {
      const service=role==='service_role';
      const rights=await first(`select
        has_function_privilege($1,'public.invoice_reference_lookup_25(text,uuid)','execute') as lookup,
        has_function_privilege($1,'public.refresh_america_ref_25(bigint,text,text,text,timestamptz)','execute') as refresh,
        has_table_privilege($1,'public.warehouse_reference_index_24','select') as raw`,[role]);
      assert.deepEqual(rights,{lookup:service,refresh:service,raw:service},role);
      await db.exec('set role '+role);
      if(!service) {
        await assert.rejects(lookup('1001-1698'),/permission denied/i);
        await assert.rejects(refresh(1,'1001-1698','1884'),/permission denied/i);
        await assert.rejects(query('select * from public.warehouse_reference_index_24'),/permission denied/i);
      }
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    for(const [v,release,expected] of [
      ['1884',null,'1884'],['  AMERICA 01884 ',null,'1884'],['america #1884',null,'1884'],
      ['AMERICA-1884',null,'1884'],['1001-1698-01884','1001-1698','1884'],
      ['1001-1698-1884','1698',null],['1001-1698-1884','1002-1698',null],
      ['1001-1698-1884',null,null],['1001-1698-1884-A','1001-1698',null],
      ['R-1884',null,null],['1884 and 1885',null,null],['1234567890123',null,null],[null,null,null]
    ]) {
      const result=await first('select public.america_number_25($1,$2)::text as n',[v,release]);
      assert.equal(result.n,expected,String(v)+' for '+release);
    }
    const release='1001-1698';
    await refresh(100,release,'1884');
    await refresh(100,release,'1789','shipped',-20);
    await refresh(100,release,'1788','shipped',300);
    await refresh(101,'1001-1699','1001-1699-1885');
    await refresh(102,'1001-1700','1002-1700-1886');
    await refresh(103,'1001-1701','1887','cancelled');
    await refresh(104,'1001-1702','1888');
    await refresh(105,'1001-1703','1001-1703-01888');
    await refresh(106,'1001-1704','1890');
    await refresh(107,'1001-1705','1891');
    await refresh(108,'1001-1705','1892');
    await refresh(109,'1001-1706','1001-1706-1567');
    await refresh(110,'1001-1707','1893');
    await refresh(111,'1001-1708','1894');
    await refresh(112,'1001-1709','1001-1709-1630');
    await refresh(113,'1001-1710','1895');
    await refresh(114,'1001-1711','1896');
    await refresh(115,'1001-1712','1897');
    for(const [rel,num,raw] of [[release,'1884','1884'],['1001-1699','1885','1001-1699-1885'],
      ['1001-1709','1630','1001-1709-1630']]) {
      const result=await lookup(rel);
      assert.equal(result.invoice_number,'AMERICA '+num);
      assert.equal(result.warehouse_reference,raw);
      assert.equal(result.release_number,rel);
      assert.ok(result.observed_at);
    }
    for(const rel of ['1698','1001-1700','1001-1701','1001-0000',null]) {
      assert.deepEqual(await lookup(rel),{empty:true},String(rel));
    }
    for(const rel of ['1001-1702','1001-1703','1001-1704','1001-1705','1001-1706']) {
      assert.ok((await lookup(rel)).conflict,rel);
    }
    await refresh(116,'1001-9001',null);
    await refresh(117,'1001-9002',null,'pending');
    const warehouse=await query('select * from public.warehouse_reference_index_24 order by order_id');

    // A normal, authenticated direct save must still respect the protected Warehouse index.
    await db.exec('reset role; set role authenticated');
    assert.deepEqual(await add(10,release,null),{invoice_number:'AMERICA 1884',release_number:release,wave_invoice_id:null});
    assert.equal((await add(11,'1001-1699','  ')).invoice_number,'AMERICA 1885');
    assert.equal((await add(12,'1001-1707','AMERICA 1893',{wave:'123456789012345'})).wave_invoice_id,'123456789012345');
    await assert.rejects(add(13,'1001-1708',null,{wave:'12345'}),/requires invoice number/i);
    await assert.rejects(add(14,'1001-1708','manual'),/requires invoice number/i);
    await assert.rejects(add(15,'1001-1708','AMERICA 1899'),/requires invoice number/i);
    await assert.rejects(add(16,null,'AMERICA 1901'),/not confirmed/i);
    await assert.rejects(add(17,'1001-1702',null),/more than one/i);
    await assert.rejects(add(18,'1001-1705','AMERICA 1891'),/multiple warehouse/i);
    await assert.rejects(add(19,'1001-1704','AMERICA 1890'),/already on an invoice|duplicate key/i);
    await assert.rejects(add(20,release,'america #01884'),/already on an invoice|duplicate key/i);
    await assert.rejects(add(21,release,'AMERICA 1884'),/already on an invoice|duplicate key/i);
    await assert.rejects(add(22,'1001-0000','america #01567'),/already on an invoice/i);
    assert.equal((await add(23,release,'manual',{business:'another-company'})).invoice_number,'manual');
    assert.equal((await add(24,release,'AMERICA 1884',{currency:'EGP'})).invoice_number,'AMERICA 1884');
    assert.equal((await add(25,'1001-2222','ordinary')).invoice_number,'ordinary');
    assert.equal((await add(26,'1001-2223','1884')).invoice_number,'1884');
    assert.equal((await add(27,'1001-2224',null)).invoice_number,null);
    // v55.83-AKV — a shipped order without an America number is saved with its own number by the same direct save the form uses.
    // An America number the Warehouse never gave stays refused, and an order that has one still needs it.
    await assert.rejects(add(40,'1001-9001','AMERICA 1899'),/not confirmed/i);
    assert.deepEqual(await add(40,'1001-9001','1001-9001'),{invoice_number:'1001-9001',release_number:'1001-9001',wave_invoice_id:null});
    await query("update public.accounting_invoices set release_number='1001-9001',invoice_number='1001-9001',notes='changed' where id=$1",[id(40)]);
    assert.equal((await invoice(40)).invoice_number,'1001-9001');
    await assert.rejects(add(41,'1001-1708','1001-1708'),/requires invoice number AMERICA 1894/i);
    await query("update public.accounting_invoices set notes='reviewed',invoice_number=invoice_number where id=$1",[id(2)]);
    assert.equal((await invoice(2)).invoice_number,'America #01567');
    await assert.rejects(query("update public.accounting_invoices set invoice_number='AMERICA 1894' where id=$1",[id(10)]),
      /requires invoice number/i);
    assert.equal((await invoice(10)).release_number,release);
    await db.exec('reset role; set role service_role');
    assert.ok((await lookup(release)).conflict);
    assert.equal((await lookup(release,id(10))).invoice_number,'AMERICA 1884');
    assert.deepEqual(await query('select * from public.warehouse_reference_index_24 order by order_id'),warehouse);
    await db.exec('reset role; set role authenticated');
    await assert.rejects(query("update public.accounting_invoices set release_number='1001-1708' where id=$1",[id(10)]),
      /requires invoice number|reference|does not match/i);
    await assert.rejects(query('update public.accounting_invoices set release_number=null where id=$1',[id(10)]),/not confirmed/i);
    assert.equal((await invoice(10)).release_number,release);
    await query("update public.accounting_invoices set release_number='1001-2225' where id=$1",[id(1)]);
    assert.deepEqual(await invoice(1),{invoice_number:'AMERICA 1567',release_number:'1001-2225',wave_invoice_id:null});
    for (const n of [1,25,26,27]) {
      const before=await invoice(n);
      await assert.rejects(query("update public.accounting_invoices set release_number='1001-1708' where id=$1",[id(n)]),
        /requires invoice number AMERICA 1894/i);
      assert.deepEqual(await invoice(n),before);
    }
    await query("update public.accounting_invoices set release_number='1001-2226' where id=$1",[id(25)]);
    assert.equal((await invoice(25)).invoice_number,'ordinary');
    await query("update public.accounting_invoices set release_number='1001-1708',invoice_number='AMERICA 1894' where id=$1",[id(25)]);
    assert.deepEqual(await invoice(25),{invoice_number:'AMERICA 1894',release_number:'1001-1708',wave_invoice_id:null});
    // A real Wave import with the order in its PO field can save the exact
    // Warehouse number. Hub invoices and absent Wave IDs cannot use that fallback.
    const wave={source:'wave_import',wave:'imported-42',po:' 1001-1710 '};
    await assert.rejects(add(30,null,'AMERICA 1895',{...wave,source:'hub'}),/not confirmed/i);
    for(const value of [null,'','   ']) {
      await assert.rejects(add(30,null,'AMERICA 1895',{...wave,wave:value}),/not confirmed/i);
    }
    await assert.rejects(add(30,null,null,wave),/requires invoice number AMERICA 1895/i);
    await assert.rejects(add(30,'1001-1711','AMERICA 1895',wave),/requires invoice number AMERICA 1896/i);
    await db.exec('reset role; set role service_role');
    assert.deepEqual(await add(30,null,'AMERICA 1895',wave),{invoice_number:'AMERICA 1895',release_number:null,wave_invoice_id:wave.wave});
    assert.equal((await add(31,'  ','AMERICA 1896',{...wave,wave:'imported-43',po:'1001-1711'})).release_number,'  ');
    await assert.rejects(query("update public.accounting_invoices set po_so_number='1001-1712' where id=$1",[id(30)]),
      /requires invoice number AMERICA 1897/i);
    await assert.rejects(query("update public.accounting_invoices set po_so_number=null where id=$1",[id(30)]),/not confirmed/i);
    assert.deepEqual(await first('select po_so_number,release_number from public.accounting_invoices where id=$1',[id(30)]),
      {po_so_number:wave.po,release_number:null});
    await add(32,null,'ordinary',{...wave,wave:'imported-44',po:'1001-2225'});
    await assert.rejects(query("update public.accounting_invoices set po_so_number='1001-1712' where id=$1",[id(32)]),
      /requires invoice number AMERICA 1897/i);
    assert.equal((await add(33,'1001-1712','AMERICA 1897',{...wave,wave:'imported-45'})).release_number,'1001-1712');
    await query("update public.accounting_invoices set po_so_number='1001-1711' where id=$1",[id(33)]);
    assert.equal((await invoice(33)).release_number,'1001-1712');
    assert.deepEqual(await query('select * from public.warehouse_reference_index_24 order by order_id'),warehouse);
    console.log('PASS America invoice SQL, grants, exact release, legacy moves, Wave import PO checks, company scope, archived and normalized duplicates, unchanged releases');
  } finally {await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

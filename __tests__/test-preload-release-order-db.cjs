// v55.83-AHX release rehearsal, in the order the release is run on the live database.
// Local, isolated PostgreSQL. No Warehouse writes, customer data or network.
//
//   today  : the database as it is live today (the AHS.27 Preload flow with its own writer)
//   step 1 : sql/v55-83-AHX-release-step1-before-code.sql   everything new; the code live today must keep working
//   step 2 : sql/v55-83-AHX-release-step2-after-code.sql    the one switch-off; the new writer takes over
//   undo   : sql/v55-83-AHX-preload-confirm-rollback.sql    the old writer is back, every row is kept
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const us='QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const file=(dir,name)=>fs.readFileSync(path.join(__dirname,'..',dir,name),'utf8').split('\r\n').join('\n');
const statements=text=>text.split('\n').filter(line=>line.trim() && !line.startsWith('-- ') && !['begin;','commit;'].includes(line.trim()));
const install=file('sql','v55-83-AHX-preload-confirm-install.sql');
const step1=file('sql','v55-83-AHX-release-step1-before-code.sql');
const step2=file('sql','v55-83-AHX-release-step2-after-code.sql');
const undo=file('sql','v55-83-AHX-preload-confirm-rollback.sql');
const oldWriter='public.write_preload_invoice_27(bigint,integer,text,uuid,jsonb,jsonb)';
const switchOff=['revoke all on function '+oldWriter,'  from public,anon,authenticated,service_role;'];
const historyTriggers=['invoice_change_history_1','invoice_item_change_history_1','invoice_terms_change_history_1',
  'invoice_cost_change_history_1','preload_history_created_1'];

// ---- The files themselves: the two steps are the tested install, split in two, and nothing in them removes data.
const whole=statements(install);
const at=whole.indexOf(switchOff[0]);
assert.ok(at>0 && whole[at+1]===switchOff[1],'the switch-off statement must be in the install file');
assert.deepEqual(statements(step1),whole.filter((_,i)=>i!==at && i!==at+1),'step 1 = the install without the switch-off, same order');
assert.deepEqual(statements(step2),[...switchOff,"notify pgrst, 'reload schema';"],'step 2 = the switch-off alone');
assert.ok(!statements(step1).some(line=>line.includes('write_preload_invoice_27')),'step 1 must leave the live writer alone');
for(const text of [step1,step2,undo]) {
  assert.equal(text.split('\n').filter(line=>line.trim()==='begin;').length,1);
  assert.equal(text.split('\n').filter(line=>line.trim()==='commit;').length,1);
  const lines=statements(text).join('\n');
  assert.ok(!/\b(drop\s+(table|column|function|schema|index)|truncate|delete\s+from)\b/i.test(lines),'no table, column, function or row is removed');
}
const ownTriggers=[...historyTriggers,'keep_preload_invoice_local_1','keep_preload_invoice_link_1','preload_invoice_ask_guard_1'];
for(const line of statements(step1+'\n'+undo).filter(line=>/^drop trigger/.test(line))) {
  assert.ok(ownTriggers.some(name=>line.startsWith('drop trigger if exists '+name+' on public.')),'only this release\'s own triggers are dropped: '+line);
}

const liveGuards=[
  ['hub_guard_invoice_approval','insert or update of approval_status,ready_for_wave,approved_by,approved_at','002a87d8d5fb35d9b01ea6a8561e46fc',
    "\nbegin\n  if current_user not in ('anon', 'authenticated') then\n    return new;\n  end if;\n\n  if tg_op = 'INSERT' then\n    if lower(trim(coalesce(new.approval_status, ''))) = 'approved'\n      or new.ready_for_wave is true\n      or new.approved_by is not null\n      or new.approved_at is not null then\n      raise insufficient_privilege using message = 'Invoice approval goes through the Hub.';\n    end if;\n    return new;\n  end if;\n\n  if (new.approval_status is distinct from old.approval_status\n      and (lower(trim(coalesce(old.approval_status, ''))) = 'approved'\n        or lower(trim(coalesce(new.approval_status, ''))) = 'approved'))\n    or (new.ready_for_wave is true and new.ready_for_wave is distinct from old.ready_for_wave)\n    or new.approved_by is distinct from old.approved_by\n    or new.approved_at is distinct from old.approved_at then\n    raise insufficient_privilege using message = 'Invoice approval and reopening go through the Hub.';\n  end if;\n\n  return new;\nend;\n"],
  ['hub_guard_invoice_closed','insert or update','6cc8dce894e5ac0a02d008d86617fe4c',
    "\nbegin\n  if current_user in ('anon', 'authenticated') then\n    if tg_op = 'INSERT' then\n      if new.closed_reason is not null or new.closed_amount is not null or new.closed_at is not null then\n        raise exception 'HUB_GUARD: an invoice is closed as paid only by the super admin''s database change.';\n      end if;\n    elsif new.closed_reason is distinct from old.closed_reason\n       or new.closed_amount is distinct from old.closed_amount\n       or new.closed_at is distinct from old.closed_at then\n      raise exception 'HUB_GUARD: an invoice is closed as paid only by the super admin''s database change.';\n    end if;\n  end if;\n  return new;\nend\n"],
  ['hub_guard_invoice_settled','insert or update','e345d76f6173af658399272e4dc5c743',
    "\nbegin\n  if current_user in ('anon', 'authenticated') then\n    if tg_op = 'INSERT' then\n      if new.settled_at is not null then\n        raise exception 'HUB_GUARD: an invoice is marked settled only through the Hub (the \u201cMark invoices settled\u201d switch).';\n      end if;\n    elsif new.settled_at is distinct from old.settled_at then\n      raise exception 'HUB_GUARD: an invoice is marked settled only through the Hub (the \u201cMark invoices settled\u201d switch).';\n    end if;\n  end if;\n  return new;\nend\n"],
  ['hub_guard_invoice_status','update','8ce6bb7d070074aac0ddafccab02bf55',
    "\r\nBEGIN\r\n  IF current_user IN ('anon', 'authenticated') AND (\r\n       to_jsonb(NEW)->'record_status' IS DISTINCT FROM to_jsonb(OLD)->'record_status'\r\n    OR to_jsonb(NEW)->'archived_at' IS DISTINCT FROM to_jsonb(OLD)->'archived_at'\r\n    OR to_jsonb(NEW)->'archived_by' IS DISTINCT FROM to_jsonb(OLD)->'archived_by'\r\n    OR to_jsonb(NEW)->'void_reason' IS DISTINCT FROM to_jsonb(OLD)->'void_reason') THEN\r\n    RAISE EXCEPTION 'HUB_GUARD: void, cancel, archive and restore go through the Hub (the \u201cDelete / void invoices\u201d switch).';\r\n  END IF;\r\n  RETURN NEW;\r\nEND "],
  ['trg_ai_updated','update','a27bb088c067b7b77a9f0707b0048e40'," BEGIN NEW.updated_at = now(); RETURN NEW; END; "]
];

(async()=>{
  const db=new PGlite();
  const query=async(sql,args=[])=> (await db.query(sql,args)).rows;
  const one=async(sql,args)=>(await query(sql,args))[0];
  const count=async(table,where='true')=> (await one('select count(*)::int as n from public.'+table+' where '+where)).n;
  const draft=async n=>one('select status,revision,invoice_id,header,items from preload_invoice_drafts_27 where order_id=$1',[n]);
  const arrive=async(n,release,num)=>{
    await query(`insert into pl_warehouse_shipping(order_id,release_number,customer_name,order_created) values($1,$2,'Sample Buyer LLC','2026-12-15')`,[n,release]);
    await query(`insert into warehouse_reference_index_24(order_id,release,stage,america_reference,observed_at) values($1,$2,'preload',$3,now())`,[n,release,String(num)]);
  };
  // The Hub server and a signed-in browser, as the database sees them.
  const asServer=async fn=>{ await db.exec('set role service_role'); try { return await fn(); } finally { await db.exec('reset role'); } };
  const asBrowser=async fn=>{
    await db.exec(`set role authenticated; set request.jwt.claim.sub='${id(300)}'`);
    try { return await fn(); } finally { await db.exec("reset role; set request.jwt.claim.sub=''"); }
  };
  const call=(name,n,v,action,header,lines,actor=1)=>asServer(async()=>(await one(
    'select public.'+name+'($1,$2,$3,$4,$5::jsonb,$6::jsonb) as d',
    [n,v,action,id(actor),header?JSON.stringify(header):null,lines?JSON.stringify(lines):null])).d);
  const oldWrite=(...args)=>call('write_preload_invoice_27',...args);
  const newWrite=(...args)=>call('write_preload_invoice_direct_1',...args);
  const mayRunOld=async()=>(await one(`select has_function_privilege('service_role','${oldWriter}','execute') as ok`)).ok;
  const triggers=async()=>(await query(`select t.tgname from pg_trigger t where not t.tgisinternal and t.tgname=any($1) order by 1`,[historyTriggers])).map(r=>r.tgname);
  const h={accounting_customer_id:id(20),invoice_date:'2026-12-16',due_date:'2027-01-02',shipping_terms:'EXW',notes:'As agreed',terms:'Net 15'};
  const oldLines=[{description:'Material',quantity:10,unit_price:2.5,sku:'',product_ref:'',wave_product_id:null,wave_product_name:null},
    {description:'Handling',quantity:1,unit_price:5,sku:'',product_ref:'',wave_product_id:null,wave_product_name:null}];
  const newLines=[{description:'Material',quantity:10,unit_price:2.5},{description:'Handling',quantity:1,unit_price:5}];
  try {
    // ---- today: the tables with the columns the live ones have for this work, and the live Preload flow.
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
      $$;
      grant usage on schema auth to anon,authenticated,service_role;
      create table users(id uuid primary key,active boolean,name text,email text);
      create table accounting_customers(id uuid primary key,company_name text,wave_business_id text,
        record_status text default 'active',status text default 'active',merged_into uuid);
      create table accounting_invoices(
        id uuid primary key default gen_random_uuid(),business_id uuid,wave_business_id text,currency text default 'USD',invoice_number text,
        release_number text,wave_invoice_id text,record_status text default 'active',notes text,source text default 'hub',po_so_number text,
        accounting_customer_id uuid,invoice_date date,due_date date,terms text,total_amount numeric(14,2) default 0,
        amount_paid numeric(14,2) default 0,balance_due numeric(14,2),payment_status text default 'unpaid',approval_status text default 'draft',
        ready_for_wave bool default false,wave_sync_status text default 'not_synced',
        approved_by uuid,approved_at timestamptz,created_by uuid,updated_by uuid,
        created_at timestamptz default now(),updated_at timestamptz default now(),archived_at timestamptz,archived_by uuid,
        void_reason text,closed_reason text,closed_amount numeric,closed_at timestamptz,settled_at timestamptz);
      create table accounting_invoice_items(
        id uuid primary key default gen_random_uuid(),invoice_id uuid not null,business_id uuid,wave_business_id text,
        description text,quantity numeric(14,3) default 1,unit_price numeric(14,2) default 0,line_total numeric(14,2) default 0,sku text,product_ref text,
        sort_order int default 0,created_at timestamptz default now(),wave_product_id text,wave_product_name text,wave_product_source text);
      create table pl_invoice_terms(invoice_id uuid primary key,basis text,embedded_transport numeric,updated_by text,
        updated_at timestamptz not null default now(),shipping_terms text,shipping_cost_estimate numeric,
        customer_does_trucking boolean not null default false,customer_does_freight boolean not null default false);
      create table pl_release_part_estimates(release_key text not null,part text not null,amount numeric,note text,
        updated_by text,updated_at timestamptz not null default now());
      create table pl_warehouse_shipping(
        order_id int primary key,source text default 'nextrade-live',section text default 'main',release_number text,
        customer_name text,order_created date,status text,superseded bool default false,conflict bool default false);
      create table hub_audit_log(actor_id uuid,action text not null,entity text,entity_id text,details jsonb);
      create table warehouse_reference_index_24(
        order_id bigint primary key check(order_id>0),release text,stage text,
        america_reference text,stamp text,observed_at timestamptz not null);
      create table wave_products(wave_business_id text,wave_product_id text,name text,is_archived boolean default false);
      grant select,insert,update,delete on accounting_invoices,accounting_invoice_items,pl_invoice_terms,pl_release_part_estimates
        to authenticated,service_role;
      grant select,insert,update on warehouse_reference_index_24 to service_role;
      alter table warehouse_reference_index_24 enable row level security;
      insert into users values ('${id(1)}',true,'Editor','editor@example.test'), ('${id(2)}',true,'Approver','approver@example.test');
      insert into auth.users(id,email,email_confirmed_at) values ('${id(300)}','EDITOR@example.test',now());
      insert into accounting_customers(id,company_name,wave_business_id) values ('${id(20)}','Sample Buyer LLC','${us}');
    `);
    await db.exec(file('sql','bank-balance-visibility.sql').match(/create or replace function public\.bank_visibility_identity_map\(\)[\s\S]*?\$\$;/i)[0]);
    await db.exec(file('supabase','america-invoice-25.sql'));
    await db.exec(file('supabase','preload-invoice-27.sql'));
    // The five older checks that sit on the live invoice table (read from the live catalog on 19 Dec 2026, code only).
    // Each body is compared with its live fingerprint, so a typing slip here fails the test.
    for(const [name,events,md5,body] of liveGuards) {
      await db.exec('create function public.'+(name==='trg_ai_updated'?'set_updated_at':name)+'() returns trigger language plpgsql as $guard$'+body+'$guard$');
      await db.exec('create trigger '+name+' before '+events+' on public.accounting_invoices for each row execute function public.'+(name==='trg_ai_updated'?'set_updated_at':name)+'()');
      assert.equal((await one('select md5(p.prosrc) as md5 from pg_proc p where p.proname=$1',[name==='trg_ai_updated'?'set_updated_at':name])).md5,md5,name+' must be the body that is live');
    }
    await db.exec('alter default privileges in schema public grant all on tables to anon,authenticated,service_role');
    await db.exec('alter default privileges in schema public grant all on sequences to anon,authenticated,service_role');
    if(process.env.PRINT_FINGERPRINTS==='1') {
      for(const row of await query(`select p.proname,length(p.prosrc) as len,md5(p.prosrc) as md5 from pg_proc p join pg_namespace s on s.oid=p.pronamespace
          where s.nspname='public' and (p.proname ~ '_(25|27)$' or p.proname='bank_visibility_identity_map') order by 1`)) console.log('FINGERPRINT',row.proname,row.len,row.md5);
    }
    for(const [n,ref] of [[601,2601],[602,2602],[603,2603],[604,2604]]) await arrive(n,'1002-'+(1000+n),ref);
    assert.equal(await count('preload_invoice_drafts_27',"status='draft'"),4);
    assert.equal((await draft(601)).header.accounting_customer_id,id(20));
    // The flow that is live today: Save, Send for review. Order 602 is left in review, as a row the old flow can leave behind.
    assert.deepEqual([(await oldWrite(601,1,'save',h,oldLines)).status,(await draft(601)).revision],['draft',2]);
    assert.equal((await oldWrite(602,1,'review',h,oldLines)).status,'review');

    // ---- step 1: everything new, twice. Nothing that exists changes, and the live writer stays callable.
    const before=[await count('preload_invoice_drafts_27'),await count('accounting_invoices'),await count('hub_audit_log')];
    const draftsBefore=JSON.stringify(await query('select * from preload_invoice_drafts_27 order by order_id'));
    await db.exec(step1);await db.exec(step1);
    assert.deepEqual([await count('preload_invoice_drafts_27'),await count('accounting_invoices'),await count('hub_audit_log')],before);
    assert.equal(JSON.stringify(await query('select * from preload_invoice_drafts_27 order by order_id')),draftsBefore,'step 1 must not touch a draft');
    assert.deepEqual([await count('preload_invoice_history_1'),await count('preload_invoice_asks_1')],[0,0]);
    assert.equal(await mayRunOld(),true,'after step 1 the Hub server can still run the writer that is live today');
    assert.deepEqual(await triggers(),[...historyTriggers].sort());
    if(process.env.PRINT_FINGERPRINTS==='1') {   // to compare what a live install created with what was tested here
      for(const row of await query(`select p.proname,length(p.prosrc) as len,md5(p.prosrc) as md5 from pg_proc p join pg_namespace s on s.oid=p.pronamespace
          where s.nspname='public' and p.proname ~ '_1$' order by 1`)) console.log('NEW FUNCTION',row.proname,row.len,row.md5);
      for(const row of await query(`select c.relname,md5(pg_get_triggerdef(t.oid)) as md5 from pg_trigger t join pg_class c on c.oid=t.tgrelid
          where not t.tgisinternal and t.tgname ~ '_1$' order by t.tgname`)) console.log('NEW TRIGGER',row.relname,row.md5);
    }

    // ---- between step 1 and the code: the code that is live today, with the new parts already installed.
    await arrive(605,'1002-1605',2605);                                   // a new Preload order arrives
    assert.equal((await draft(605)).status,'draft');
    assert.deepEqual(await query("select order_id,action,actor_name from preload_invoice_history_1"),
      [{order_id:605,action:'preload_invoice_created',actor_name:'Warehouse'}]);
    // The other database calls the Preload screen that is live today makes: note the order, note its customer, list the drafts.
    await asServer(async()=>{
      await query("select public.refresh_america_ref_25(606,'1002-1606','preload','2606',now())");
      const seen=[{order_id:606,release:'1002-1606',stage:'preload',america_reference:'2606',customer_name:'Sample Buyer LLC'}];
      assert.equal((await one('select public.observe_preload_customers_27($1::jsonb) as n',[JSON.stringify(seen)])).n,1);
      const listed=(await one('select public.list_preload_invoices_27() as result')).result;
      assert.deepEqual(listed.map(row=>Number(row.order_id)).sort(),[601,602,603,604,605,606]);
    });
    assert.equal(await count('preload_invoice_history_1',"order_id=606 and action='preload_invoice_created'"),1);
    assert.equal((await oldWrite(601,2,'save',{...h,notes:'Second save'},oldLines)).revision,3);     // Save draft
    assert.equal((await oldWrite(601,3,'review',h,oldLines)).status,'review');                       // Send for review
    assert.equal((await oldWrite(601,4,'reopen')).status,'draft');                                   // Return to draft
    assert.equal((await oldWrite(601,5,'review',h,oldLines)).status,'review');
    const posted=await oldWrite(601,6,'confirm',null,null,2);                                        // Confirm invoice
    assert.equal(posted.status,'confirmed');
    const made=await one('select source,ready_for_wave,approval_status,total_amount::text as total from accounting_invoices where id=$1',[posted.invoice_id]);
    assert.deepEqual(made,{source:'hub',ready_for_wave:true,approval_status:'approved',total:'30.00'},'the old Confirm still posts exactly as it does today');
    assert.equal(await count('accounting_invoice_items',`invoice_id='${posted.invoice_id}'`),2);
    assert.equal(await count('pl_invoice_terms',`invoice_id='${posted.invoice_id}'`),1);

    // Ordinary invoice work, by the server and by a signed-in browser, keeps working with the history recording on.
    const other='egypt-business';
    await asServer(async()=>{
      await db.exec(`
        insert into accounting_invoices(id,wave_business_id,currency,invoice_number,total_amount,updated_by) values
          ('${id(701)}','${us}','USD','T-701',100,'${id(1)}'),
          ('${id(702)}','${other}','EGP','E-702',900,'${id(1)}'),
          ('${id(703)}',null,'USD','N-703',50,null);
        begin;
        insert into accounting_invoice_items(invoice_id,wave_business_id,description,quantity,unit_price,line_total,sort_order) values
          ('${id(701)}','${us}','Goods',4,25,100,0),('${id(702)}','${other}','Goods',9,100,900,0),('${id(703)}',null,'Goods',1,50,50,0);
        update accounting_invoices set total_amount=total_amount+1,notes='Edited',updated_by='${id(2)}',updated_at=now();
        commit;
        insert into pl_invoice_terms(invoice_id,basis,shipping_terms,updated_by) values
          ('${id(701)}','EXW','EXW','${id(1)}'),('${id(702)}','EXW','EXW','${id(1)}');
        update pl_invoice_terms set customer_does_trucking=true;
        insert into pl_release_part_estimates(release_key,part,amount) values ('10021605','trucking',400),('10029999','freight',900);
        update pl_release_part_estimates set amount=amount+1;
        update accounting_invoice_items set description='Goods, corrected';
        delete from accounting_invoice_items where invoice_id in ('${id(702)}','${id(703)}');
        delete from accounting_invoices where id in ('${id(702)}','${id(703)}');
        delete from pl_release_part_estimates where release_key='10029999';
      `);
    });
    await asBrowser(()=>db.exec(`update accounting_invoices set notes='Edited in the browser' where id='${id(701)}'`));
    const byBrowser=await one("select actor_name,details->>'actor_source' as source from preload_invoice_history_1 where invoice_id=$1 order by id desc limit 1",[id(701)]);
    assert.deepEqual(byBrowser,{actor_name:'Editor',source:'verified_user'});
    assert.equal(await count('preload_invoice_history_1',`invoice_id in ('${id(702)}','${id(703)}')`),0,'another business is never recorded');
    assert.ok(await count('preload_invoice_history_1',`invoice_id='${id(701)}'`)>=4);
    assert.equal(await count('preload_invoice_history_1',"order_id=605 and action like 'invoice_cost_%'"),2);

    // ---- step 2: the one switch-off, twice. The function stays installed; the new writer takes over.
    await db.exec(step2);await db.exec(step2);
    assert.equal(await mayRunOld(),false);
    assert.ok((await one(`select to_regprocedure('${oldWriter}') is not null as there`)).there,'the old writer stays installed for the undo');
    await assert.rejects(oldWrite(603,1,'save',h,oldLines),/permission denied/);
    // A draft the old flow left in review opens, saves and posts with the new writer.
    const left=await draft(602);
    assert.deepEqual([left.status,left.revision],['review',2]);
    assert.deepEqual([(await newWrite(602,2,'save',left.header,newLines)).status,(await draft(602)).revision],['draft',3]);
    const direct=await newWrite(602,3,'confirm',left.header,newLines,2);
    assert.equal(direct.status,'confirmed');
    assert.deepEqual(await one('select source,ready_for_wave,approval_status,total_amount::text as total from accounting_invoices where id=$1',[direct.invoice_id]),
      {source:'hub_preload',ready_for_wave:false,approval_status:'approved',total:'30.00'});
    // The live approval guard is on: a browser cannot insert an approved invoice or approve one by itself,
    // while Confirm through the Hub (above and below) posts an approved invoice.
    await assert.rejects(asBrowser(()=>db.exec(`insert into accounting_invoices(wave_business_id,currency,invoice_number,approval_status) values ('${us}','USD','B-1','approved')`)),/Invoice approval goes through the Hub/);
    await assert.rejects(asBrowser(()=>db.exec(`update accounting_invoices set approval_status='draft' where id='${direct.invoice_id}'`)),/go through the Hub/);
    await assert.rejects(asBrowser(()=>db.exec(`update accounting_invoices set record_status='void' where id='${direct.invoice_id}'`)),/HUB_GUARD/);
    // An untouched draft posts in one step.
    assert.equal((await newWrite(603,1,'confirm',h,newLines)).status,'confirmed');
    assert.deepEqual((await query("select action from preload_invoice_history_1 where order_id in (602,603) order by id")).map(r=>r.action),
      ['preload_invoice_save','preload_invoice_confirm','preload_invoice_confirm']);

    // ---- undo: the old writer is callable again, the history recording is off, every table and row is kept.
    const kept=[await count('preload_invoice_history_1'),await count('accounting_invoices'),await count('preload_invoice_drafts_27')];
    await db.exec(undo);await db.exec(undo);
    assert.equal(await mayRunOld(),true);
    assert.deepEqual(await triggers(),[]);
    assert.deepEqual([await count('preload_invoice_history_1'),await count('accounting_invoices'),await count('preload_invoice_drafts_27')],kept);
    assert.equal((await oldWrite(604,1,'save',h,oldLines)).revision,2);
    await asServer(()=>db.exec(`update accounting_invoices set notes='After the undo' where id='${id(701)}'`));
    assert.equal(await count('preload_invoice_history_1'),kept[0],'nothing is recorded while the recording is off');
    // The undo run alone, with the new code live: the new writer keeps working and still writes its own history row.
    assert.equal((await newWrite(604,2,'save',h,newLines)).revision,3);
    assert.equal(await count('preload_invoice_history_1'),kept[0]+1);
    // Both steps again switch everything back on.
    await db.exec(step1);await db.exec(step2);
    assert.deepEqual([await mayRunOld(),(await triggers()).length],[false,5]);
    assert.equal((await newWrite(604,3,'save',h,newLines)).revision,4);
    console.log('PASS release order: step 1 leaves the live Preload flow and ordinary invoice work running, step 2 switches over, undo keeps every row.');
  } finally { await db.close(); }
})().catch(e=>{console.error(e.message,e.where||e.stack);process.exitCode=1;});

// The invoice history recording must never get in the way of ordinary invoice work.
// It fires on every change of four tables the whole Hub writes to, so this test builds those tables with the
// column lists and constraints the live database has (read from its catalog on 19 Dec 2026; structure only,
// no business data) and pushes every kind of write through them, for the US business, another business,
// rows with no business at all, as the Hub server, as a signed-in browser and as the database owner.
// Local, isolated PostgreSQL. No network.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const us='QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
const other='another-business';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const file=(dir,name)=>fs.readFileSync(path.join(__dirname,'..',dir,name),'utf8').split('\r\n').join('\n');
const timings=[];

(async()=>{
  const db=new PGlite();
  const query=async(sql,args=[])=> (await db.query(sql,args)).rows;
  const one=async(sql,args)=>(await query(sql,args))[0];
  const rows=async(where='true')=>(await one('select count(*)::int as n from public.preload_invoice_history_1 where '+where)).n;
  const actions=async invoice=>(await query('select distinct action from preload_invoice_history_1 where invoice_id=$1 order by 1',[invoice])).map(r=>r.action);
  const people={
    server:["set role service_role","reset role"],
    browser:[`set role authenticated; set request.jwt.claim.sub='${id(300)}'`,"reset role; set request.jwt.claim.sub=''"],
    stranger:[`set role authenticated; set request.jwt.claim.sub='${id(999)}'`,"reset role; set request.jwt.claim.sub=''"],
    owner:["select 1","select 1"]
  };
  // The Hub sends one request at a time: a single statement, or a whole begin ... commit block. Each is its own transaction.
  const requests=sql=>{
    const out=[]; let block=null;
    for(const part of sql.split(/;\s*\n/).map(s=>s.trim()).filter(Boolean)) {
      if(block) { block.push(part); if(/^(commit|rollback)$/i.test(part)) { out.push(block.join(';\n')+';'); block=null; } }
      else if(/^begin$/i.test(part)) block=[part];
      else out.push(part+';');
    }
    assert.equal(block,null,'a begin without its commit');
    return out;
  };
  const as=async(who,sql)=>{
    await db.exec(people[who][0]);
    try { for(const request of requests(sql)) await db.exec(request); } finally { await db.exec(people[who][1]); }
  };
  const timed=async(label,who,sql)=>{ const t=Date.now(); await as(who,sql); timings.push([label,Date.now()-t]); };
  try {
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
      create table users(id uuid not null default gen_random_uuid() primary key,email text not null,name text not null,name_ar text,
        role text not null default 'viewer',active boolean default true,created_at timestamptz default now(),updated_at timestamptz default now(),
        reports_to uuid,language_access text default 'ar',phone text,ai_memory text default '',greeter_personality text default 'friendly',
        greeter_language text default 'en',greeter_enabled boolean default true,forwarding_number text,
        phone_routing text not null default 'browser_cell',phone_vacation_mode boolean not null default false);
      create table accounting_invoices(
        id uuid not null default gen_random_uuid() primary key,business_id uuid,invoice_number text,accounting_customer_id uuid,
        invoice_date date,due_date date,notes text,terms text,total_amount numeric(14,2) default 0,amount_paid numeric(14,2) default 0,
        balance_due numeric(14,2),payment_status text default 'unpaid',approval_status text default 'draft',ready_for_wave boolean default false,
        approved_by uuid,approved_at timestamptz,created_by uuid,updated_by uuid,created_at timestamptz default now(),
        updated_at timestamptz default now(),wave_invoice_id text,wave_sync_status text default 'not_synced',source text default 'hub',
        is_historical boolean default false,wave_imported_paid numeric default 0,record_status text default 'active',archived_at timestamptz,
        archived_by uuid,void_reason text,last_synced_at timestamptz,last_synced_hash text,wave_status text,currency text default 'USD',
        wave_business_id text,release_number text,po_so_number text,closed_reason text,closed_amount numeric,closed_at timestamptz,
        settled_at timestamptz);
      create table accounting_invoice_items(
        id uuid not null default gen_random_uuid() primary key,business_id uuid,invoice_id uuid not null,description text,
        quantity numeric(14,3) default 1,unit_price numeric(14,2) default 0,line_total numeric(14,2) default 0,sku text,product_ref text,
        sort_order integer default 0,created_at timestamptz default now(),wave_business_id text,wave_product_id text,
        wave_product_name text,wave_product_source text);
      create table pl_invoice_terms(
        invoice_id uuid not null primary key,basis text check (basis is null or basis in ('EXW','CNF','TRUCKING_INCLUDED')),
        embedded_transport numeric check (embedded_transport is null or embedded_transport>=0),updated_by text,
        updated_at timestamptz not null default now(),
        shipping_terms text check (shipping_terms is null or shipping_terms in ('EXW','CNF_INCLUDED','CNF_SEPARATE')),
        shipping_cost_estimate numeric check (shipping_cost_estimate is null or shipping_cost_estimate>=0),
        customer_does_trucking boolean not null default false,customer_does_freight boolean not null default false);
      create table pl_release_part_estimates(
        release_key text not null,part text not null check (part in ('trucking','freight','bond','other')),
        amount numeric check (amount is null or amount>=0),note text,updated_by text,updated_at timestamptz not null default now(),
        primary key (release_key,part));
      create table preload_invoice_drafts_27(
        order_id bigint not null primary key check (order_id>0),invoice_number text not null unique check (invoice_number ~ '^AMERICA [0-9]+$'),
        release_number text not null check (btrim(release_number)<>''),warehouse_customer text not null check (btrim(warehouse_customer)<>''),
        status text not null default 'draft' check (status in ('draft','review','confirmed')),revision integer not null default 1 check (revision>0),
        header jsonb not null default '{}' check (jsonb_typeof(header)='object'),items jsonb not null default '[]' check (jsonb_typeof(items)='array'),
        invoice_id uuid unique,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),updated_by uuid,
        check ((status='confirmed')=(invoice_id is not null)));
      grant select,insert,update,delete on accounting_invoices,accounting_invoice_items,pl_invoice_terms,pl_release_part_estimates
        to authenticated,service_role;
      -- Stands in for the Preload writer that is live today. Only its name matters here: the undo file gives it back to the server.
      create function public.write_preload_invoice_27(bigint,integer,text,uuid,jsonb,jsonb) returns jsonb language sql as $$ select null::jsonb $$;
      insert into users(id,email,name) values ('${id(1)}','editor@example.test','Editor'),('${id(2)}','approver@example.test','Approver');
      insert into auth.users(id,email,email_confirmed_at) values ('${id(300)}','EDITOR@example.test',now());
    `);
    await db.exec(file('sql','bank-balance-visibility.sql').match(/create or replace function public\.bank_visibility_identity_map\(\)[\s\S]*?\$\$;/i)[0]);
    // Step 1 of the release is everything new. It installs on these tables as they are.
    await db.exec(file('sql','v55-83-AHX-release-step1-before-code.sql'));
    assert.equal(await rows(),0);

    // ---- One invoice of every kind, through its whole life, by every kind of writer.
    // kinds: the US business, another business in EGP, no business at all, the US business id with EGP currency.
    const kinds=[[us,'USD',true],[other,'EGP',false],[null,'USD',false],[null,null,false],[us,'EGP',false]];
    let n=1000;
    for(const who of Object.keys(people)) for(const [business,currency,recorded] of kinds) {
      n+=10;
      const inv=id(n),moved=id(n+1),biz=business===null?'null':`'${business}'`,cur=currency===null?'null':`'${currency}'`;
      await as(who,`
        insert into accounting_invoices(id,wave_business_id,currency) values ('${inv}',${biz},${cur});
        insert into accounting_invoices(id,wave_business_id,currency,invoice_number,release_number,po_so_number,invoice_date,due_date,
            accounting_customer_id,notes,terms,total_amount,amount_paid,balance_due,payment_status,approval_status,record_status,
            created_by,updated_by,wave_imported_paid,closed_amount)
          values ('${moved}',${biz},${cur},'INV ${n}','1002-${n}','PO ${n}','2026-12-01','2026-12-31','${id(50)}',
            repeat('Long note with Arabic فاتورة and symbols <>&"'' ',400),'Net 30',99999999999.99,0,99999999999.99,'unpaid','approved','active',
            '${id(1)}','${id(1)}',0.000001,12345678901234567890.123456789);
        begin;
        insert into accounting_invoice_items(invoice_id,wave_business_id,description,quantity,unit_price,line_total,sku,product_ref,sort_order)
          values ('${inv}',${biz},'First line',99999999999.999,-999999999999.99,0,'SKU','REF',0),('${inv}',${biz},null,null,null,null,null,null,null),
                 ('${moved}',${biz},'Other invoice',1,1,1,null,null,0);
        update accounting_invoices set invoice_number='INV ${n} A',total_amount=10,balance_due=10,notes=null,updated_by='${id(2)}',updated_at=now() where id='${inv}';
        commit;
        update accounting_invoices set wave_sync_status='synced',last_synced_at=now(),last_synced_hash='x',ready_for_wave=true where id='${inv}';
        update accounting_invoices set payment_status='paid',amount_paid=10,balance_due=0,settled_at=now(),closed_reason='paid',closed_at=now() where id='${inv}';
        update accounting_invoice_items set description='Edited',unit_price=2,line_total=2 where invoice_id='${inv}';
        update accounting_invoice_items set wave_product_id='P1',wave_product_name='Product',wave_product_source='selected' where invoice_id='${inv}';
        update accounting_invoice_items set invoice_id='${moved}' where invoice_id='${inv}' and description='Edited' and sort_order=0;
        insert into accounting_invoice_items(invoice_id,description) values ('${id(n+5)}','Line of an invoice that does not exist');
        update accounting_invoice_items set description='Still no invoice' where invoice_id='${id(n+5)}';
        delete from accounting_invoice_items where invoice_id='${id(n+5)}';
        insert into pl_invoice_terms(invoice_id,basis,shipping_terms,shipping_cost_estimate,updated_by) values ('${inv}','CNF','CNF_SEPARATE',1850,'${id(1)}'),('${id(n+5)}','EXW','EXW',null,null);
        update pl_invoice_terms set customer_does_trucking=true,embedded_transport=0,updated_at=now() where invoice_id in ('${inv}','${id(n+5)}');
        update pl_invoice_terms set updated_by='someone' where invoice_id='${inv}';
        delete from pl_invoice_terms where invoice_id in ('${inv}','${id(n+5)}');
        update accounting_invoices set record_status='void',void_reason='Test',archived_at=now(),archived_by='${id(2)}' where id='${inv}';
        update accounting_invoices set wave_business_id='${other}',currency='EGP' where id='${moved}';
        update accounting_invoices set wave_business_id='${us}',currency='USD' where id='${moved}';
        begin;
        delete from accounting_invoices where id='${inv}';
        delete from accounting_invoice_items where invoice_id='${inv}';
        commit;
        begin;
        delete from accounting_invoice_items where invoice_id='${moved}';
        delete from accounting_invoices where id='${moved}';
        commit;
        begin;
        insert into accounting_invoices(id,wave_business_id,currency) values ('${id(n+6)}',${biz},${cur});
        insert into accounting_invoice_items(invoice_id,description) values ('${id(n+6)}','Rolled back');
        rollback;
        begin;
        set constraints all immediate;
        insert into accounting_invoices(id,wave_business_id,currency) values ('${id(n+7)}',${biz},${cur});
        insert into accounting_invoice_items(invoice_id,description) values ('${id(n+7)}','Checked at once');
        delete from accounting_invoice_items where invoice_id='${id(n+7)}';
        delete from accounting_invoices where id='${id(n+7)}';
        commit;
      `);
      const seen=await actions(inv);
      if(recorded) {
        assert.deepEqual(seen,['invoice_delete','invoice_insert','invoice_item_delete','invoice_item_insert','invoice_item_update',
          'invoice_terms_delete','invoice_terms_insert','invoice_terms_update','invoice_update'],who+': a US invoice is recorded through its whole life');
      } else {
        assert.deepEqual(seen,[],who+' / '+business+' / '+currency+': nothing of another business, or of no business, is recorded');
      }
      assert.equal(await rows(`invoice_id in ('${id(n+5)}','${id(n+6)}')`),0,'no invoice, or a rolled-back one: nothing recorded');
    }
    assert.equal(await rows("details::text like '%another-business%'"),0);
    // Who is named: the Hub server by its own record, a signed-in person by sign-in, anyone else as unknown. Never a failure.
    assert.deepEqual((await query(`select distinct details->>'actor_source' as source from preload_invoice_history_1 order by 1`)).map(r=>r.source),
      ['same_transaction_invoice','service_record','unknown','verified_user']);

    // ---- Release costs: no draft, one draft, two drafts that collapse to the same key, a changed key.
    await db.exec(`insert into preload_invoice_drafts_27(order_id,invoice_number,release_number,warehouse_customer) values
      (801,'AMERICA 801','1002-1801','Sample Buyer'),(802,'AMERICA 802','1002-1802','Sample Buyer'),(803,'AMERICA 803','10021-802','Sample Buyer')`);
    assert.equal(await rows("action='preload_invoice_created'"),3);
    const costsBefore=await rows("action like 'invoice_cost_%'");
    for(const who of Object.keys(people)) await as(who,`
      insert into pl_release_part_estimates(release_key,part,amount,note) values
        ('10021801','trucking',400,'One draft'),('10021802','freight',900,'Two drafts share this key'),('10027777','bond',200,null),('10021801','other',null,null);
      update pl_release_part_estimates set amount=coalesce(amount,0)+1,updated_by='x',updated_at=now();
      update pl_release_part_estimates set release_key='10021801',part='bond' where release_key='10027777';
      update pl_release_part_estimates set part='freight' where release_key='10021801' and part='other';
      delete from pl_release_part_estimates;
    `);
    assert.equal(await rows("action like 'invoice_cost_%' and order_id is distinct from 801"),0,'a cost is only ever recorded on the one draft it clearly belongs to');
    assert.ok(await rows("action like 'invoice_cost_%' and order_id=801")-costsBefore>=4*6);

    // ---- Many rows in one statement, as an import or a bulk change does it.
    const bulk=(tag,business,currency)=>[
      ['insert 2,000 invoices',`insert into accounting_invoices(id,wave_business_id,currency,invoice_number,total_amount,balance_due,updated_by,source)
          select ('00000000-0000-4000-9${tag}00-'||lpad(g::text,12,'0'))::uuid,'${business}','${currency}','B${tag}-'||g,g,g,'${id(1)}','wave_import' from generate_series(1,2000) g`],
      ['insert 6,000 lines',`insert into accounting_invoice_items(invoice_id,wave_business_id,description,quantity,unit_price,line_total,sort_order)
          select ('00000000-0000-4000-9${tag}00-'||lpad(g::text,12,'0'))::uuid,'${business}','Line '||k,1,g,g,k from generate_series(1,2000) g,generate_series(0,2) k`],
      ['mark 2,000 invoices paid',`update accounting_invoices set payment_status='paid',amount_paid=total_amount,balance_due=0,updated_by='${id(2)}',updated_at=now() where invoice_number like 'B${tag}-%'`],
      ['sync stamp on 2,000 invoices',`update accounting_invoices set wave_sync_status='synced',last_synced_at=now() where invoice_number like 'B${tag}-%'`],
      ['change 6,000 lines',`update accounting_invoice_items set unit_price=unit_price+1,line_total=line_total+1 where description like 'Line %' and wave_business_id='${business}'`],
      ['delete 6,000 lines',`delete from accounting_invoice_items where description like 'Line %' and wave_business_id='${business}'`],
      ['delete 2,000 invoices',`delete from accounting_invoices where invoice_number like 'B${tag}-%'`]
    ];
    const expected=[2000,6000,2000,0,6000,6000,2000];
    let at=await rows(),i=0;
    for(const [label,sql] of bulk('1',us,'USD')) {
      await timed('recording on, US: '+label,'server',sql);
      const now=await rows();
      assert.equal(now-at,expected[i++],label+': one history row per real change, none for a change nobody would see');
      at=now;
    }
    for(const [label,sql] of bulk('2',other,'EGP')) await timed('recording on, other business: '+label,'server',sql);
    assert.equal(await rows(),at,'a bulk change in another business records nothing');
    // The same work with the recording switched off (the undo file), to show what the recording costs.
    await db.exec(file('sql','v55-83-AHX-preload-confirm-rollback.sql'));
    for(const [label,sql] of bulk('3',us,'USD')) await timed('recording off, US: '+label,'server',sql);
    assert.equal(await rows(),at,'the undo switches the recording off and keeps every history row');
    if(process.env.PRINT_TIMINGS==='1') for(const [label,ms] of timings) console.log('TIMING',String(ms).padStart(6)+' ms',label);
    console.log('PASS invoice history on live-shaped tables: every kind of write by every kind of writer goes through; only US invoices are recorded; bulk changes hold.');
  } finally { await db.close(); }
})().catch(e=>{console.error(e.message,e.where||e.stack);process.exitCode=1;});

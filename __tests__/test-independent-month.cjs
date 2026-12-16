// Run with @electric-sql/pglite available. Entirely in-memory and synthetic.
const { PGlite } = require('@electric-sql/pglite');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const sql = name => fs.readFileSync('sql/'+name+'.sql','utf8').replace(/\r\n/g,'\n');
(async () => {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text);
    create table public.users(id uuid,name text);
    create table public.bank_connections(id int,institution_name text);
    create table public.plaid_accounts(connection_id int,plaid_account_id text,wave_business_id text,type text,mask text,
      iso_currency text,is_private boolean,name text,excluded_wave_business_id text,hide_unlinked_transactions boolean);
    create table public.bank_transactions(id uuid primary key,wave_business_id text,account_id text,date date,posted_date date,
      amount_abs numeric,direction text,review_status text,pending boolean,iso_currency text,name text,merchant_name text,
      category text,hub_category text,company_category text,classification text,wave_category_name text);
    create table public.hub_audit_log(actor_id uuid,action text,entity text,entity_id text,details jsonb);`);
  await db.exec(sql('accounting-portal-statements').replace("'void', 'open_file', 'add_account'", "'void', 'open_file', 'add_account', 'line_fix'"));
  await db.exec(sql('statement-auto-atomic'));
  await db.exec(sql('statement-line-corrections'));
  // A database owner can read the view even when the production API role cannot.
  await db.exec('grant select on public.bank_transactions,public.plaid_accounts,public.bank_connections to service_role');
  await db.exec(sql('statement-comparison-access'));
  const sid='11111111-1111-4111-8111-111111111111', id='22222222-2222-4222-8222-222222222222', user='33333333-3333-4333-8333-333333333333';
  const value = async q => Object.values((await db.query(q)).rows[0])[0];
  await db.exec(`insert into bank_connections values(1,'Bank');
    insert into plaid_accounts values(1,'feed','NEXTRADE_BOOKS','checking','1234','USD',false,'Test',null,false);
    insert into users values('${user}','Admin');
    insert into bank_transactions(id,wave_business_id,account_id,date,amount_abs,direction,iso_currency)
      values('${id}','NEXTRADE_BOOKS','feed','2025-02-03',10,'in','USD');
`);
  await db.exec(sql('statement-independent'));
  const save = (from,to,closing,hash) => value(`select acct_stmt_file_add('NEXTRADE_BOOKS',acct_stmt_feed_key('NEXTRADE_BOOKS','feed'),false,null,'${from}','${to}',${closing},'read',gen_random_uuid(),'nextrade/'||gen_random_uuid()::text||'.pdf',repeat('${hash}',64),1024,'${user}')`);
  const jan = await save('2025-01-01','2025-01-31',100,'a');
  const feb = await save('2025-02-01','2025-02-28',1100,'b');
  assert.ok(jan.ok && feb.ok);
  const rev = await value(`select revision from acct_stmt_statements where id='${feb.statement_id}'`);
  const base = `'${feb.statement_id}',${rev},'${user}',false`;
  const lines = [{id,amount:1000,date:'2025-02-03'}];
  const auto = (rows=lines,file=feb.file_id,opening=100) => value(`select acct_stmt_auto_independent(${base},'${JSON.stringify(rows)}'::jsonb,${opening},1100,'${jan.statement_id}','${file}')`);
  assert.equal(await value("select has_function_privilege('service_role','acct_stmt_verified_finish(uuid,integer,uuid,boolean)','EXECUTE')"),false);
  assert.equal(await value("select has_function_privilege('authenticated','acct_stmt_auto_independent(uuid,integer,uuid,boolean,jsonb,bigint,bigint,uuid,uuid)','EXECUTE')"),false);
  assert.equal((await value(`select acct_stmt_reconcile(${base})`)).error,'prior_open');
  assert.equal((await value(`select acct_stmt_auto_reconcile(${base},'${JSON.stringify(lines)}',100,1100)`)).error,'prior_open');
  assert.equal((await auto([],feb.file_id)).error,'independent_rows');
  assert.equal((await auto(lines,jan.file_id)).error,'independent_source');
  assert.equal((await auto(lines,feb.file_id,99)).error,'chain_break');
  assert.equal((await auto([{id,amount:1000,date:'2025-02-04'}])).error,'changed');
  assert.equal((await auto([{id,amount:-1000,date:'2025-02-03'}])).error,'changed');
  for (const expr of ["closing_source='typed'","period_to='2025-01-30'"]) {
    await db.exec(`begin; update acct_stmt_statements set ${expr} where id='${jan.statement_id}'`);
    assert.equal((await auto()).error,'independent_source');
    await db.exec('rollback');
  }
  await db.exec(`begin; update acct_stmt_statements set period_from='2025-01-02' where id='${jan.statement_id}'`);
  assert.equal((await auto()).error,'independent_source');
  await db.exec('rollback');
  await db.exec(`begin; update bank_transactions set amount_abs=12 where id='${id}'`);
  assert.equal((await auto([{id,amount:1200,date:'2025-02-03'}])).error,'difference');
  assert.equal(Number(await value('select count(*) from acct_stmt_cleared')),0);
  await db.exec('rollback');
  const result = await auto();
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.equal(await value(`select acct_stmt_effective('${jan.statement_id}')`),'open');
  assert.equal(await value(`select acct_stmt_effective('${feb.statement_id}')`),'reconciled');
  assert.equal(await value(`select exists(select 1 from acct_stmt_events where actor='${user}' and at is not null and action='reconcile' and after->>'prior_open_id'='${jan.statement_id}')`),true);
  await db.exec(`update acct_stmt_statements set closing_minor=200 where id='${jan.statement_id}'`);
  assert.equal(await value(`select acct_stmt_effective('${feb.statement_id}')`),'recheck');
  await db.close();
  require('sucrase/register');
  const { autoReconcilePlan }=require('../src/lib/statement-reconcile');
  const d={account:{kind:'bank',last_four:'1234'},statement:{status:'open',period_from:'2025-02-01',period_to:'2025-02-28',closing_minor:1100,closing_source:'read'},prior:{status:'open',effective:'open',period_to:'2025-01-31',verified_pdf:true,closing_minor:100},files:[{id:feb.file_id}],sum:{opening:100},lines:[{...lines[0],in_period:true}]};
  const read={opening:100,closing:1100,checked:true,periodFrom:d.statement.period_from,periodTo:d.statement.period_to,kind:'bank',lastFour:'1234',lines};
  assert.equal(autoReconcilePlan(read,d).independent,true);
  for(const bad of [{checked:false},{opening:200},{lines:[{...lines[0],date:'2025-02-04'}]},{lines:[...lines,...lines]},{unread:true}]) assert.equal(autoReconcilePlan({...read,...bad},d).ok,false);
  for(const bad of [{gap:true},{chain_break:true},{prior:{...d.prior,verified_pdf:false}},{statement:{...d.statement,opening_source:'typed'}},{lines:[{...d.lines[0],cleared:true}]},{lines:[...d.lines,{...d.lines[0],pending:true}]}]) assert.equal(autoReconcilePlan(read,{...d,...bad}).ok,false);
  console.log('PASS independent PDF month, access, signed entries, prior, drift, atomic rollback, audit, JS refusals');
})().catch(e=>{console.error(e.message,e.where);process.exitCode=1;});

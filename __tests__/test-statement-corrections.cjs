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
      values('${id}','NEXTRADE_BOOKS','feed','2025-01-03',10,'in','USD');
    insert into acct_stmt_statements(id,company_id,account_key,period_from,period_to,opening_minor,opening_source,opening_by,opening_approved_by,
      opening_approved_at,closing_minor,closing_source,created_by)
      values('${sid}','NEXTRADE_BOOKS',acct_stmt_feed_key('NEXTRADE_BOOKS','feed'),'2025-01-01','2025-01-31',100,'typed','${user}','${user}',now(),1200,'read','${user}');`);
  const correct = (rev,mode,oldDay=3,oldCents=1000,oldState='null') => value(`select acct_stmt_correct_line('${sid}',${rev},'${user}',false,
    '${id}','${mode}','2025-01-04',1100,'2025-01-0${oldDay}',${oldCents},${oldState},'Synthetic test only',null)`);
  const line = () => value(`select acct_stmt_detail('${sid}',false,null)->'lines'->0`);
  assert.equal((await line()).amount,1000);
  async function apiFeed() {
    await db.exec('set role service_role');
    try {
      return (await db.query("select date::text, amount_abs, review_status from acct_stmt_feed where wave_business_id='NEXTRADE_BOOKS' and account_id in ('feed') and date between '2025-01-01' and '2025-01-31' order by date,id limit 1000")).rows[0];
    } finally { await db.exec('reset role'); }
  }
  assert.equal(Number((await apiFeed()).amount_abs),10);
  for (const role of ['anon','authenticated']) {
    assert.equal(await value("select has_table_privilege('"+role+"','acct_stmt_feed','select')"),false);
    assert.equal(await value("select has_function_privilege('"+role+"','acct_stmt_feed_key(text,text)','execute')"),false);
  }
  await db.exec('alter table hub_audit_log add constraint reject_audit check(false)');
  await assert.rejects(correct(1,'edit'),/reject_audit/);
  assert.equal((await line()).amount,1000);
  assert.equal(await value('select count(*)::int from acct_stmt_events'),0);
  await db.exec('alter table hub_audit_log drop constraint reject_audit');
  assert.equal((await correct(1,'edit')).revision,2);
  assert.equal((await line()).amount,1100);
  assert.equal((await line()).date,'2025-01-04');
  assert.equal((await line()).correction,'edited');
  const edited = await apiFeed();
  assert.equal(edited.date, '2025-01-04');
  assert.equal(Number(edited.amount_abs),11);
  assert.equal((await correct(1,'remove')).error,'revision');
  assert.equal((await correct(2,'remove',4,1100,"'edited'")).revision,3);
  assert.equal((await line()).duplicate,true);
  assert.equal((await line()).correction,'removed');
  assert.equal((await apiFeed()).review_status,'duplicate');
  assert.equal((await correct(3,'restore',4,1100,"'removed'")).revision,4);
  assert.equal(Number((await apiFeed()).amount_abs),10);
  assert.equal((await line()).amount,1000);
  assert.equal(await value('select count(*)::int from acct_stmt_events'),3);
  assert.equal(await value('select count(*)::int from hub_audit_log'),3);
  assert.equal((await correct(4,'edit')).revision,5);
  assert.equal(await value('select amount_abs::int from bank_transactions'),10);
  const done = await value(`select acct_stmt_auto_reconcile('${sid}',5,'${user}',false,'[{"id":"${id}","date":"2025-01-04","amount":1100}]',100,1200)`);
  assert.equal(done.ok,true,JSON.stringify(done));
  assert.equal(await value(`select acct_stmt_changed_lines('${sid}')`),0);
  await db.exec('update bank_transactions set amount_abs=15');
  assert.equal(await value(`select acct_stmt_changed_lines('${sid}')`),1);
  console.log('PASS: atomic audit, edit, stale update, remove, restore, re-reconcile and source drift');
  await db.exec(`alter table bank_connections add column wave_business_id text;
    alter table bank_transactions add column connection_id int;
    create function public.hub_caller_is_super_admin() returns boolean language sql as $$select false$$;
    alter table bank_connections enable row level security;
    create policy base_select on bank_connections for select to authenticated using(true);
    grant select on bank_connections to authenticated;`);
  await db.exec(sql('bank-company-directory'));
  await db.exec(sql('bank-company-directory'));
  const first = await value("select id from acct_bank_companies where label='786 Ventures LLC'");
  const second = await value("select id from acct_bank_companies where label='Premier Executive Consulting LLC'");
  assert.ok(first && second && first !== second);
  await db.exec(`insert into acct_bank_companies(label,created_by) values('Demo Holding','${user}')`);
  await assert.rejects(db.exec("insert into acct_bank_companies(label) values('Demo  HOLDING')"));
  await db.exec(`insert into bank_connections values(2,'Bank','${first}'),(3,'Bank','${second}');
    insert into plaid_accounts values(2,'extra1','${first}','checking','1234','USD',false,'Test',null,false),
      (3,'extra2','${second}','checking','1234','USD',false,'Test',null,false);`);
  assert.equal(await value("select count(*)::int from plaid_accounts where is_private"),2);
  assert.equal(await value(`select feed_ids[1] from acct_stmt_account_list(array['${first}'],true)`),'extra1');
  assert.equal(await value(`select count(*)::int from acct_stmt_account_list(array['${first}'],false)`),0);
  await assert.rejects(db.exec(`update plaid_accounts set wave_business_id='${second}' where connection_id=2`));
  await assert.rejects(db.exec(`update bank_connections set wave_business_id='RTM_BOOKS' where id=2`));
  await assert.rejects(db.exec(`insert into bank_transactions(id,connection_id,wave_business_id) values(gen_random_uuid(),2,'RTM_BOOKS')`));
  await db.exec('set role authenticated');
  assert.equal(await value("select count(*)::int from bank_connections"),1);
  await assert.rejects(db.exec('select * from acct_bank_companies'));
  await db.exec('reset role');
  const man = await value(`select acct_stmt_add_manual_account(gen_random_uuid(),'${second}','bank','0100','Other','USD',true,'${user}')`);
  assert.ok(man.ok,JSON.stringify(man));
  console.log('PASS: private companies, duplicate refusal, account assignment, RLS and same-mask isolation');
  await db.close();
})().catch(e => { console.error(e.message,e.detail,e.where,e.stack?.split('\n').slice(1,3));process.exitCode=1; });

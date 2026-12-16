const assert=require('node:assert/strict'), fs=require('node:fs'),{test}=require('node:test');
require('sucrase/register');
const {PGlite}=require('@electric-sql/pglite');
const {historyWindow,cardGroups,getPages,planHistory,cardHistory}=require('../src/lib/card-history');
const {FakeDb}=require('./fake-supabase');
const card={id:'a',plaid_account_id:'a',connection_id:'x',mask:'8888',type:'credit',subtype:'credit card',wave_business_id:'one'};
const c={id:'x',institution_name:'Bank',status:'active',created_at:'2026-05-31',wave_business_id:'other',access_token:'fake'};
const tx=i=>({account_id:'a',transaction_id:'id-'+i,date:'2025-02-20',pending:false,amount:45,iso_currency_code:'USD'});
test('requests full lifetime of link and handles ET midnight',()=>{
  const r=historyWindow(new Date('2026-12-16T01:00Z'));
  assert.deepEqual(r,{start:'1900-01-01',end:'2026-12-15',twoYears:'2024-12-15'});
  assert.match(fs.readFileSync('src/app/api/plaid/link/route.js','utf8'),/days_requested: 730/);
});
test('card company overrides link, skips checking and excluded accounts, groups older links only within company',()=>{
 const groups=cardGroups([card,{...card,type:'depository'},{...card,excluded_wave_business_id:'one'},
  {...card,connection_id:'y',plaid_account_id:'b'},{...card,connection_id:'z',plaid_account_id:'d',wave_business_id:'another'}],
  [c,{...c,id:'y',created_at:'2025-01-01'},{...c,id:'z'}]);
 assert.equal(groups.length,2);assert.deepEqual(groups[0].ids,['a','b']);assert.equal(groups[0].company,'one');
});
test('reads all pages and rejects repeated, incomplete or foreign data before writes',async()=>{
 const range=historyWindow(new Date('2026-01-01T12:00Z'));
 const call=async(_,body)=>{
   assert.deepEqual(body.options.account_ids,['a']);
   return {accounts:[{...card,account_id:'a'}],transactions:Array.from({length:Math.min(500,1100-body.options.offset)},(_,i)=>tx(i+body.options.offset)),total_transactions:1100};
 };
 assert.equal((await getPages(call,card,range)).length,1100);
 for(const bad of [[tx(1),tx(1)],[],[{...tx(1),account_id:'other'}]])
   await assert.rejects(getPages(async()=>({accounts:[{...card,account_id:'a'}],transactions:bad,total_transactions:2}),card,range),/retry_pages/);
});
test('counted alias matches, exact repeat, pending replacement, direction, currency and company isolation',()=>{
 const line={plaid_transaction_id:'1',wave_business_id:'one',date:'2026-01-01',amount_abs:12,direction:'in',iso_currency:'USD'};
 const copy={...line,plaid_transaction_id:'old'};
 const second={...line,plaid_transaction_id:'2'};
 const first=planHistory([line,second],[copy],'one');
 assert.deepEqual(first.insert,[second]);
 assert.equal(planHistory([second,line],[copy,second],'one').insert.length,0);
 for(const change of [{wave_business_id:'two'},{direction:'out'},{iso_currency:'CAD'},{pending:true},{review_status:'duplicate'}]){
  assert.equal(planHistory([line],[{...copy,...change}],'one').insert.length,1);
 }
 assert.equal(planHistory([{...line,pending_transaction_id:'old'}],[{...copy,pending:true}],'one').held,1);
});
test('cron waits for historical readiness then verifies import and a second pass adds zero',async()=>{
 const db=new FakeDb();db.t.plaid_accounts=[card];db.t.bank_connections=[c];db.t.plaid_card_history=[];db.t.bank_transactions=[];
 db.rpc=async(name,args)=>{
  if(name==='claim_card_history'){db.t.plaid_card_history=[{id:'a',run_id:args.p_run,company:'one'}];return {data:true};}
  assert.equal(name,'insert_card_history');
  db.t.bank_transactions.push(...args.p_rows.map(r=>({...r,id:r.plaid_transaction_id})));
  return {data:args.p_rows.length};
 };
 let ready=false;
 global.fetch=async(url,opts)=>{
   if(url.endsWith('/sync')) return Response.json({transactions_update_status:ready?'HISTORICAL_UPDATE_COMPLETE':'INITIAL_UPDATE_COMPLETE'});
   assert.equal(JSON.parse(opts.body).start_date,'1900-01-01');
   return Response.json({accounts:[{...card,account_id:'a'}],transactions:[tx(1),tx(2),{...tx(3),pending:true}],total_transactions:3});
 };
 assert.equal((await cardHistory(db,'cron'))[0].state,'preparing');
 assert.equal(db.t.bank_transactions.length,0);
 ready=true;db.t.plaid_card_history[0].retry_at='2020-01-01';
 const [result]=await cardHistory(db,'cron');
 assert.equal(result.added,2,JSON.stringify(result));
 assert.equal(result.held,0);assert.equal(db.t.bank_transactions[0].wave_business_id,'one');
 assert.equal((await cardHistory(db,'manual'))[0].added,0);
 assert.equal(db.t.bank_transactions.length,2);
});
test('database claims, company fence, idempotent write and rejection after a company move',async()=>{
 const db=new PGlite();
 try{
 const sql=fs.readFileSync('supabase/credit-card-history.sql','utf8');
 const fields=sql.split('insert into public.bank_transactions (')[1].split(')')[0].split(',').map(x=>x.trim());
 await db.exec("create role anon;create role authenticated;create role service_role;create table plaid_accounts(id uuid primary key,plaid_account_id text,connection_id uuid,wave_business_id text,excluded_wave_business_id text,type text,subtype text);create table bank_connections(id uuid primary key,status text,wave_business_id text);create table bank_transactions("+fields.map(x=>x+' text'+(x==='plaid_transaction_id'?' unique':'')).join(',')+")");
 await db.exec(sql);
 const uid='11111111-1111-4111-8111-111111111111', run='22222222-2222-4222-8222-222222222222';
 await db.exec("insert into bank_connections values ('"+uid+"','active','two');insert into plaid_accounts values ('"+uid+"','acct','"+uid+"','one',null,'credit','credit card')");
 const claim=async()=> (await db.query('select claim_card_history($1,$2,$3,false) ok',[uid,'one',run])).rows[0].ok;
 assert(await claim());assert.equal(await claim(),false);
 const add=async()=> (await db.query('select insert_card_history($1,$2,$3) n',[uid,run,JSON.stringify([{connection_id:uid,wave_business_id:'one',account_id:'acct',pending:false,account_type:'credit',plaid_transaction_id:'t'}])])).rows[0].n;
 assert.equal(await add(),1);assert.equal(await add(),0);
 await db.exec("update plaid_accounts set wave_business_id='two'");await assert.rejects(add());
 assert.equal((await db.query("select has_function_privilege('authenticated','insert_card_history(uuid,uuid,jsonb)','execute') ok")).rows[0].ok,false);
 }finally{await db.close()}
});

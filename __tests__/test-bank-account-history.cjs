const assert=require('node:assert/strict'), fs=require('node:fs'),{test}=require('node:test');
require('sucrase/register');
const {PGlite}=require('@electric-sql/pglite');
const {historyWindow,cardGroups,getPages,planHistory,cardHistory}=require('../src/lib/card-history');
const {FakeDb}=require('./fake-supabase');
const card={id:'a',plaid_account_id:'a',connection_id:'x',mask:'8888',type:'depository',subtype:'checking',wave_business_id:'one'};
const c={id:'x',institution_id:'bank',institution_name:'Bank',status:'active',created_at:'2026-05-31',wave_business_id:'other',access_token:'fake'};
const tx=i=>({account_id:'a',transaction_id:'id-'+i,date:'2025-02-20',pending:false,amount:45,iso_currency_code:'USD'});
test('selects one authenticated connection, compares old links, keeps manual-only accounts apart',()=>{
 const groups=cardGroups([card,{...card,type:'investment'},{...card,excluded_wave_business_id:'one'},
  {...card,connection_id:'y',plaid_account_id:'b'},{...card,connection_id:'z',plaid_account_id:'d',wave_business_id:'another'},
  {...card,connection_id:'m',plaid_account_id:'m',mask:'8800'}],
  [c,{...c,id:'y',status:'archived'},{...c,id:'z',status:'archived'},{...c,id:'m',status:'manual'}],'depository');
 assert.equal(groups.length,2);assert.deepEqual(groups[0].ids,['a','b']);assert.equal(groups[0].company,'one');
 assert.deepEqual(groups[0].foreign,['d']);assert.equal(groups[1].link.status,'manual');
});
test('duplicate tombstones match against their keeper only once, and an old foreign copy can never clear another company',()=>{
 const line={plaid_transaction_id:'1',wave_business_id:'one',date:'2026-01-01',amount_abs:12,direction:'in',iso_currency:'USD',name:'example'};
 const copy={...line,plaid_transaction_id:'old'};
 const second={...line,plaid_transaction_id:'2'};
 const plan=planHistory([line,second],[copy,{...line,review_status:'duplicate'}],'one');
 assert.deepEqual(plan.insert,[second]);assert.equal(plan.matched,1);
 assert.equal(planHistory([line],[{...line,review_status:'duplicate'}],'one').held,1);
 const hold=planHistory([line],[{...copy,wave_business_id:'other'}],'one');
 assert.equal(hold.held,1);assert.equal(hold.crossHeld,1);assert.equal(hold.insert.length,0);assert.equal(hold.matched,0);
 const wrong=planHistory([line],[{...copy,wave_business_id:'other',name:'unrelated'}],'one');
 assert.equal(wrong.insert.length,1);
});
test('bank-only pull preserves manual rows, ignores pending, keeps repeats and rechecks at zero',async()=>{
 const db=new FakeDb();db.t.plaid_accounts=[card,{...card,id:'b',plaid_account_id:'b',connection_id:'m',mask:'2244'}];db.t.bank_connections=[c,{...c,id:'m',status:'manual'}];db.t.plaid_card_history=[];
 const imported={id:'old',plaid_transaction_id:'manual-1',account_id:'a',posted_date:'2025-02-20',direction:'out',amount_abs:45,iso_currency:'USD',wave_business_id:'one'};
 db.t.bank_transactions=[imported,{...imported,id:'previous',account_id:'b',posted_date:'2021-01-08'}];
 db.rpc=async(name,args)=>{
  assert.equal(args.p_id,'a');
  if(name==='claim_card_history'){db.t.plaid_card_history=[{id:'a',run_id:args.p_run,company:'one'}];return {data:true};}
  assert.equal(name,'insert_deposit_history');
  db.t.bank_transactions.push(...args.p_rows.map(r=>({...r,id:r.plaid_transaction_id})));
  return {data:args.p_rows.length};
 };
 global.fetch=async(url,opts)=>{
   if(url.endsWith('/sync')) return Response.json({transactions_update_status:'HISTORICAL_UPDATE_COMPLETE'});
   assert.deepEqual(JSON.parse(opts.body).options.account_ids,['a']);
   return Response.json({accounts:[{...card,account_id:'a'}],transactions:[tx(1),tx(2),{...tx(3),pending:true}],total_transactions:3});
 };
 const [first]=await cardHistory(db,'cron','depository');
 assert.equal(first.added,1,JSON.stringify(first));assert.equal(first.matched,1);
 assert.equal(db.t.bank_transactions.length,3);
 const results=await cardHistory(db,'manual','depository');
 assert.equal(results.length,2);
 assert.equal(results.find(x=>x.state==='manual').hubFirst,'2021-01-08');
 const live=results.find(x=>x.mask==='8888');assert.equal(live.added,0);
 assert.equal(live.hubCount,2);assert.equal(live.hubFirst,'2025-02-20');
 assert.equal(live.matched,2);assert.equal(live.held,0);
});
test('database claims, company fence, idempotent write and rejection after a company move',async()=>{
 const db=new PGlite();
 try{
 const sql=fs.readFileSync('supabase/credit-card-history.sql','utf8');
 const fields=sql.split('insert into public.bank_transactions (')[1].split(')')[0].split(',').map(x=>x.trim());
 await db.exec("create role anon;create role authenticated;create role service_role;create table plaid_accounts(id uuid primary key,plaid_account_id text,connection_id uuid,wave_business_id text,excluded_wave_business_id text,type text,subtype text);create table bank_connections(id uuid primary key,status text,wave_business_id text);create table bank_transactions("+fields.map(x=>x+' text'+(x==='plaid_transaction_id'?' unique':'')).join(',')+")");
 await db.exec(sql);
 await db.exec(fs.readFileSync('supabase/deposit-history.sql','utf8'));
 const uid='11111111-1111-4111-8111-111111111111', run='22222222-2222-4222-8222-222222222222';
 await db.exec("insert into bank_connections values ('"+uid+"','active','two');insert into plaid_accounts values ('"+uid+"','acct','"+uid+"','one',null,'depository','checking')");
 const claim=async()=> (await db.query('select claim_card_history($1,$2,$3,false) ok',[uid,'one',run])).rows[0].ok;
 assert(await claim());assert.equal(await claim(),false);
 const add=async()=> (await db.query('select insert_deposit_history($1,$2,$3) n',[uid,run,JSON.stringify([{connection_id:uid,wave_business_id:'one',account_id:'acct',pending:false,account_type:'depository',plaid_transaction_id:'t'}])])).rows[0].n;
 assert.equal(await add(),1);assert.equal(await add(),0);
 await db.exec("update plaid_accounts set wave_business_id='two'");await assert.rejects(add());
 assert.equal((await db.query("select has_function_privilege('authenticated','insert_deposit_history(uuid,uuid,jsonb)','execute') ok")).rows[0].ok,false);
 }finally{await db.close()}
});

// KTC book display only. Run with node __tests__/test-ktc-portal-canonical-bank.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('sucrase/register');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fixture.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'fixture';
const { ktcWaveMonth, ktcBookPeriod, followKtcToWave, followWaveToHub } = require('../src/lib/category-hub-server');
const { applyCashPicks } = require('../src/lib/ktc-cash-server');
const { combineKtcSources } = require('../src/lib/ktc-cash-reconciliation');
const { ktcAmexDisplayCopies } = require('../src/lib/ktc-amex-display');
const { US_WAVE_BUSINESS_ID } = require('../src/lib/business-of');
const { CATEGORY_SYNC_LAST_DAY } = require('../src/lib/category-hub');
const route = fs.readFileSync(path.join(__dirname, '../src/app/api/accounting/accountant/route.js'), 'utf8');
const begin = route.indexOf('var out = [];', route.indexOf("if (action === 'bank_lines')"));
const end = route.indexOf('// the lines marked as duplicates', begin);
assert(begin > 0 && end > begin);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const project = new AsyncFunction('ktcBookPeriod','ktcWaveMonth','ktcAmexDisplayCopies','US_WAVE_BUSINESS_ID','CATEGORY_SYNC_LAST_DAY',
  'pv','ac','useFrom','to','floor','body',
  "var company='ktc', COMPANY_IDS={ktc:US_WAVE_BUSINESS_ID}, who={payroll:true,privateAll:false}, PAGE=1000, MAX_LINES=10000, LINE_COLS='id';" +
  "var label={vendor_payment:'Vendor Payment'}, categoryOfLine=function(c,l){return l.classification||null};" +
  'var matchedByPayments=function(){return {}},followByHub=function(){return {}},readHubSettings=function(){return {sync:{}}};' +
  'function clampFrom(d,f){return f && f>d ? f:d;} function fail(msg){throw Error(msg);}' +
  route.slice(begin,end) + 'return lines;');
const acc = {account_name:'Fixture Bank (704)',account_type:'Cash and Bank'};
const bank = {id:'statement',account_id:'a',wave_business_id:US_WAVE_BUSINESS_ID,amount_abs:55,direction:'out',
  bank_source:'[CSV] PNC',date:'2026-10-01',posted_date:'2026-09-30',classification:'vendor_payment',category_verified:true};
const alias = {...bank,id:'alias',bank_source:'PNC',posted_date:null,classification:null,category_verified:false};
function archive(date, n=1, amount=55) {
  return {...acc,posted_date:date,month_start:date.slice(0,7)+'-01',source_row:n,credit_minor:100*amount,debit_minor:0};
}
function query(data) {
  let rows=data;
  return {
    select(){return this}, in(){return this}, eq(){return this}, order(){return this}, range(){return this},
    gte(col,val){rows=rows.filter(r=>r[col]>=val);return this},
    or(condition){
      if(condition.startsWith('review_status')) return this;
      const range=/^and\(posted_date.gte.([\d-]+),posted_date.lte.([\d-]+)\),and\(posted_date.is.null,date.gte.\1,date.lte.\2\)$/.exec(condition);
      assert(range,condition);
      rows=rows.filter(r=>(r.posted_date||r.date)>=range[1] && (r.posted_date||r.date)<=range[2]);
      return this;
    },
    then(resolve){resolve({data:rows})}
  };
}
function read(from,to,feed=[bank,alias],history=[archive('2026-10-01')],options={}) {
  const db = {
    from(t) {
      if(t==='plaid_accounts') return query([{plaid_account_id:'a',mask:'9704',type:'depository'}]);
      assert.equal(t,'bank_transactions');
      return query(feed);
    },
    rpc(name,a) {
      if(name==='wave_history_ledger_totals') return {data:[acc]};
      assert.equal(name,'wave_history_ledger_lines');
      return {data:history.filter(r=>r.posted_date>=a.p_from && r.posted_date<=a.p_to)};
    }
  };
  const ac = {hidden:{},private:options.private||{},masks:new Map([['a','9704']]),labels:{a:'Fixture'}};
  return project(ktcBookPeriod,ktcWaveMonth,ktcAmexDisplayCopies,US_WAVE_BUSINESS_ID,CATEGORY_SYNC_LAST_DAY,
    {db},ac,from,to,options.floor||null,{view:options.view||'book'});
}
(async function () {
  const september = await read('2026-09-01','2026-09-30');
  assert.deepEqual(september.map(r=>[r.id,r.source,r.date,r.category_key,r.category,r.not_in_wave]),
    [['statement','feed','2026-09-30','vendor_payment','Vendor Payment',undefined]]);
  assert.deepEqual(await read('2026-10-01','2026-10-31'),[]);
  const combined=await read('2026-09-01','2026-10-31',undefined,[archive('2026-10-01'),archive('2026-10-03',2,99)]);
  assert.deepEqual(combined.map(r=>[r.id,r.amount]),[['w:2026-10-01:2',99],['statement',55]]);
  const transaction={...archive('2026-10-01'),wave_transaction_id:'fixture'};
  const clearing={...transaction,source_row:2,account_type:'Transfers',account_name:'Transfer Clearing'};
  const transfer=await read('2026-09-01','2026-10-31',[{...bank,classification:null},alias],[transaction,clearing]);
  assert.deepEqual(transfer.map(r=>[r.id,r.tax_transfer,r.tax_transfer_account]),[['statement',true,'Transfer Clearing']]);
  const part={...clearing,account_group:'Expense',account_type:'Expense',account_name:'Fixture A'};
  const settings={sync:{on:true},ties:{vendor_payment:{account_name:'Fixture A',account_key:'fixture'}}};
  const db={
    from(table){
      if(table==='plaid_accounts')return query([{plaid_account_id:'a',mask:'9704',type:'depository'}]);
      if(table==='hub_audit_log')return query([{entity_id:bank.id,details:{company:'ktc',after:'vendor_payment',cash_pick:true}}]);
      assert.equal(table,'bank_transactions');return query([bank,alias]);
    },
    rpc(name) {
      if(name==='wave_history_ledger_totals')return {data:[acc]};
      assert.equal(name,'wave_history_ledger_lines');return {data:[transaction,part]};
    }
  };
  const reverse=await followWaveToHub(db,{settings,month:transaction.month_start,row:2,account:'Fixture A'});
  assert.equal(reverse.hub_id,'statement');assert.equal(reverse.same,1);
  const forward=await followKtcToWave(db,{settings,key:'vendor_payment',lines:[bank,...Array.from({length:151},(_,i)=>({...bank,id:'other'+i}))]});
  assert.deepEqual([forward.same,forward.unmatched,forward.left],[1,151,0]);
  const pick={...bank,category_verified:false,category_source:'classification'},stale={...alias,category_source:'classification',classification:'other_expense'};
  await applyCashPicks(db,[pick,stale]);
  assert(pick.cashPick && !stale.cashPick && !pick.category_verified);
  const projectCash=rows=>combineKtcSources(rows,[pick],{labels:{a:'Bank 9704'}},true,CATEGORY_SYNC_LAST_DAY);
  const cashBank={...transaction,account_name:'Business Checking Plus (704)'};
  assert.deepEqual(projectCash([cashBank,part]).bank,[pick]);
  assert.equal(projectCash([cashBank,part,{...part,source_row:3}]).bank.length,0);
  const tied=await read('2026-09-01','2026-10-31',undefined,[transaction,part]);
  assert.deepEqual(tied.map(r=>[r.id,r.source,r.category_key,r.tax_kind,r.tax_account]),
    [['statement','feed','vendor_payment','one','Fixture A']]);
  const split=await read('2026-09-01','2026-10-31',undefined,[transaction,part,{...part,source_row:3,account_name:'Fixture B'}]);
  assert.deepEqual(split.map(r=>[r.source,r.hub_id,r.tax_kind,r.date]),[['wave','statement','split','2026-09-30']]);
  const reviewed=await read('2026-09-01','2026-10-31',[bank,{...alias,category_verified:true}],[]);
  assert.equal(reviewed.length,2);
  assert.deepEqual(await read('2026-09-01','2026-10-31',undefined,undefined,{private:{a:true}}),[]);
  const saved={...bank,id:'corrected',bank_source:'PNC',posted_date:'2025-12-31',date:'2026-01-01'};
  const old=[archive('2026-01-01')];
  assert.equal((await read('2025-01-01','2025-12-31',[saved],old))[0].id,'corrected');
  assert.deepEqual(await read('2026-01-01','2026-01-31',[saved],old),[]);
  assert.deepEqual(await read('2026-01-01','2026-01-31',[{...alias,date:'2025-12-31',posted_date:'2026-01-01'}],[],{floor:'2026-01-01'}),[]);
  const later={...saved,posted_date:'2026-11-01',date:'2026-10-31'};
  assert.deepEqual(await read('2026-10-01','2026-10-31',[later],[archive('2026-10-31')]),[]);
  assert.equal((await read('2026-11-01','2026-11-30',[later],[]))[0].date,'2026-11-01');
  console.log('KTC portal canonical bank display tests passed');
})().catch(e=>{ console.error(e);process.exitCode=1; });

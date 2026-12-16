const assert = require('node:assert/strict');
require('sucrase/register');
const {dedupeImportedRows} = require('../src/lib/bank-import-dedupe');
const {readOverlap} = require('../src/lib/bank-overlap-server');
const {accountTwins} = require('../src/lib/account-twins-server');
const incoming = {plaid_transaction_id:'A', account_id:'current', wave_business_id:'one', posted_date:'2026-03-01', amount_abs:1000, direction:'in'};
const second = {...incoming,plaid_transaction_id:'B'};
const manual = {...incoming,account_id:'manual',plaid_transaction_id:'manual-1'};
const old = {...incoming,account_id:'old',plaid_transaction_id:'previous'};
const aliases = {old:'current',manual:'current'};
const run = (rows,seen,known={}) => dedupeImportedRows(rows,seen,aliases,known);
assert.deepEqual(run([incoming,second],[manual,old]).rows,[second]);
assert.deepEqual(run([second,incoming],[manual,old],{B:true}).rows,[second]);
assert.equal(run([incoming,second],[manual,{...manual,plaid_transaction_id:'manual-2'}]).skipped,2);
for(const change of [{pending:true},{review_status:'duplicate'},{wave_business_id:'two'},{direction:'out'},{posted_date:'2026-03-02'},{iso_currency:'CAD'}]){
  assert.equal(run([incoming],[{...manual,...change}]).skipped,0);
}
(async()=>{
  const page = fn=>()=>({order(){return this},range:fn});
  const all=Array.from({length:1100},(_,i)=>({id:'r'+i}));
  assert.equal((await readOverlap(page((i,j)=>({data:all.slice(i,j+1),count:1100})))).length,1100);
  for(const fail of [{error:{}},{data:[]},{count:1100,data:[]},{count:1099,data:all.slice(500,1000)},{count:1100,data:all.slice(0,500)}]){
    await assert.rejects(readOverlap(page((i,j)=>i===0?{data:all.slice(i,j+1),count:1100}:fail)));
  }
  await assert.rejects(accountTwins({from(){throw Error('unavailable')}},['current'],true));
  console.log('PASS overlap checks, count, retry, paging and failure handling');
})().catch(e=>{console.error(e);process.exitCode=1});

// In-memory comparison and conflict tests. Never connect to an account.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const path = require('node:path')
const read = file => fs.readFileSync(path.join(__dirname,'../src',file),'utf8')
const code = read('lib/category-hub-server.js')
const start = code.indexOf('export async function decideCategory(')
const end = code.indexOf('\n}', start) + 2
assert.ok(start > 0 && end > start)
const expected = {account_id:'account', date:'2026-05-12', direction:'out', amount:500, hub_key:'customer_payment', hub_account:'Sales', wave_account:'Old cost', wave_date:'2026-05-13'}
const bank = {account_id:expected.account_id, id:'entry', classification:expected.hub_key, direction:'out', amount_abs:'500.00', date:expected.date, wave_business_id:'fixture'}
const match = {side:{kind:'one',account:expected.wave_account,lines:[{source_row:1,month_start:'2026-05-01'}]},wave:{posted_date:expected.wave_date}}
const db = {from(table){ return {select(){return table === 'expense_categories' ? {data:[{key:'customer_payment',label:'Payment'}, {key:'old',label:'Old cost'}]} : this},eq(){return this},maybeSingle(){return {data:bank}}} }}
const writes = []
const dep = {
  readHubSettings: async()=>({ties:{customer_payment:{account_name:'Sales'}}}), HUB_COLS:'', US_WAVE_BUSINESS_ID:'fixture',
  CATEGORY_SYNC_LAST_DAY:'2026-10-31', lineDate:x=>x.date, ktcWaveAccounts:async()=>({}), matchKtcLines:async()=>({byHub:{entry:match}}),
  waveId:()=> 'ref', payrollName:()=>false, lineRef:()=> 'fixture', auditRow:async()=>{},
  moveWaveSide:async(db,o)=>{writes.push(o.to.account_name);return {ok:true,moved:1}},
  setKtcLine:async(db,by,line,key)=>{writes.push(key);return {ok:true}},recordCategoryChange:async()=>({change_id:'fixture'})
}
const decide = Function(...Object.keys(dep),code.slice(start,end).replace(/^export /,'')+'\nreturn decideCategory')(...Object.values(dep))
async function check(){
  const action = {use:'hub',by:'test',hub_id:'entry',wave_ref:'ref',expected}
  for(const use of ['hub','wave']){
    for(const k of Object.keys(expected)){
      const bad = {...expected,[k]:k==='amount'?600:'different'}
      const result = await decide(db,{...action,use,category_key:'old',expected:bad})
      assert.equal(result.status,409,k)
    }
  }
  assert.equal((await decide(db,{...action,expected:null})).status,409)
  assert.equal((await decide(db,{...action,visible:()=>false})).status,404)
  assert.equal((await decide(db,{...action,wave_ref:'old'})).status,409)
  assert.deepEqual(writes,[])
  assert.equal((await decide(db,action)).ok,true)
  assert.equal((await decide(db,{...action,use:'wave',category_key:'old'})).ok,true)
  assert.deepEqual(writes,['Sales','old'])
  for (const route of ['categories','accountant']) assert.match(read('app/api/accounting/'+route+'/route.js'),/await decideCategory\([^\n]+expected: body\.expected/)
  console.log('Passed both decision directions, 16 stale comparisons, missing data, permissions, mismatched reference, both routes.')
}
check().catch(e=>{console.error(e);process.exitCode=1})

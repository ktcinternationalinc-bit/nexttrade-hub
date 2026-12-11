// Exercise the request used by Bank Review, including a successful DB commit
// whose HTTP reply never reaches the caller. Synthetic account and storage only.
require('sucrase/register');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { beginCredit, pendingCredit, finishCredit } = require('../src/lib/bank-credit-intent');
const { requestRemainderCredit } = require('../src/lib/bank-remainder-credit-server');
const actor=randomUUID(), deposit=randomUUID(), customer=randomUUID();
const record=new Map();
const storage={ getItem:k=>record.get(k) || null, setItem:(k,v)=>record.set(k,v), removeItem:k=>record.delete(k) };
const intent=beginCredit(storage,actor,deposit,customer,12.34);
assert.deepEqual(beginCredit(storage,actor,deposit,customer,100),intent);
assert.equal(pendingCredit(storage,randomUUID(),deposit),null);
const rows={
  users:[{id:actor,role:'employee'}], module_permissions:[], plaid_accounts:[],
  bank_transactions:{ id:deposit,date:'2026-06-16',account_id:'checked-account' }, app_settings:[]
};
let mode='lost', completed=null, writes=0, calls=0;
const db={
  from(table) {
    const chain={};
    for(const m of ['select','eq','or','limit','maybeSingle']) chain[m]=()=>chain;
    chain.then=resolve=>resolve({data:rows[table]});
    return chain;
  },
  async rpc(name,args) {
    calls++; assert.equal(name,'hub_remainder_to_credit'); assert.equal(args.p_actor,actor);
    assert.equal(args.p_account,'checked-account'); assert.equal(args.p_tx,deposit);
    if(mode==='missing') return {error:{code:'PGRST202'}};
    if(mode==='refused') return {error:{code:'P0001',message:'Choose a valid amount.'}};
    if(mode==='bad-data') return {data:{ok:true}};
    if(mode==='http-failure') return {error:{code:'502'}};
    if(!completed && args.p_check_only) return {data:{ok:true,recorded:false,request_id:args.p_request}};
    if(!completed) { writes++; completed={ok:true,recorded:true,credit_id:randomUUID(),amount:Number(args.p_amount),request_id:args.p_request}; }
    if(mode==='lost') throw new Error('unconfirmed network response');
    return {data:completed};
  }
};
async function run() {
  const request=(change={})=>requestRemainderCredit(db,actor,{...intent,...change},{isSuperAdmin:false});
  for (const change of [{request_id:''},{amount:-1},{amount:'0.001'},{bank_transaction_id:'invalid'}]) {
    assert.equal((await request(change)).status,400);
  }
  rows.plaid_accounts=[{plaid_account_id:'checked-account',is_private:true}];
  assert.equal((await request()).status,404); rows.plaid_accounts=[];
  rows.app_settings=[{value:{window:'custom',customFrom:'2026-07-01'}}];
  assert.equal((await request()).status,404); rows.app_settings=[];
  assert.equal(calls,0);
  for (const [response,outcome] of [['missing','unconfirmed'],['http-failure','unconfirmed'],['bad-data','unconfirmed'],['refused','rejected']]) {
    mode=response; assert.equal((await request()).body.outcome,outcome);
  }
  mode='ok'; assert.equal((await request({check_only:true})).body.recorded,false); assert.equal(writes,0);
  mode='lost'; assert.equal((await request()).body.outcome,'unconfirmed'); assert.equal(writes,1);
  const persisted=pendingCredit(storage,actor,deposit);
  assert.deepEqual(persisted,intent); mode='ok';
  for(const check of [true,false]) {
    const saved=await requestRemainderCredit(db,actor,{...persisted,check_only:check},{isSuperAdmin:false});
    assert.equal(saved.body.credit_id,completed.credit_id);
    assert.equal(saved.body.amount,12.34); assert.equal(writes,1);
  }
  finishCredit(storage,actor,{...intent,request_id:randomUUID()}); assert.deepEqual(pendingCredit(storage,actor,deposit),intent);
  finishCredit(storage,actor,intent); assert.equal(pendingCredit(storage,actor,deposit),null);
  assert.notEqual(beginCredit(storage,actor,deposit,customer,12.34).request_id,intent.request_id);
  console.log('PASS credit request scopes, outcomes, original ID after reload, read-only status and lost-response retry');
}
run().catch(e=>{console.error(e);process.exitCode=1;});

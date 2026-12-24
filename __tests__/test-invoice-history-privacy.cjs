const assert=require('node:assert/strict');
const Module=require('node:module');
require('sucrase/register');
const lib='../src/lib/';
const {US_WAVE_BUSINESS_ID}=require(lib+'business-of');
function fake(name,exports) {
  const id=require.resolve(lib+name), stub=new Module(id);
  stub.loaded=true;stub.exports=exports;require.cache[id]=stub;
}
const uuid='12345678-1234-4444-8888-123456789012';
const invoice={id:uuid,invoice_date:'2026-12-22',record_status:'active',currency:'USD',wave_business_id:US_WAVE_BUSINESS_ID};
const events=['invoice_item_update','invoice_terms_update','preload_invoice_update'].map((action,index)=>({
  id:index+1,actor_name:'Tester',at:'2026-12-23T00:00:00Z',action,details:{
    reason:'private reason',before:{},after:{unit_price:792.25,embedded_transport:792.25,
      header:{notes:'private note'},items:[{unit_price:792.25,description:'private description'}]}}
}));
const db={from(table){return {
  select(){return this},eq(){return this},is(){return this},order(){return this},or(){return this},
  async maybeSingle(){return {data:table==='accounting_invoices'?invoice:{order_id:77,status:'draft'}}},
  async limit(){return {data:events}}
}}};
let roles=[];
fake('no-store-db',{createNoStoreClient:()=>db});
fake('verified-caller',{verifiedCaller:async()=>({userId:uuid})});
fake('server-permissions',{loadUserPermissions:async()=>({role:'staff'}),userHasPermission:(_,key)=>roles.includes(key)});
fake('visibility-window-server',{windowFloorFor:async()=>({floor:null})});
const {GET}=require('../src/app/api/accounting/invoice-history/route');
async function read(draft=false) {
  return GET(new Request('https://example.test/?'+(draft?'order_id=77':'invoice_id='+uuid)));
}
async function verify(allowed,draft=false){
  const r=await read(draft);
  assert.equal(r.status,200);
  const body=await r.json(), json=JSON.stringify(body);
  assert.equal(body.events.length,3);
  assert.match(json,/Tester/);
  for(const event of body.events){
    assert.ok(event.changes.length>0);
    if(!allowed) for(const change of event.changes)assert.deepEqual(Object.keys(change).sort(),['field','restricted']);
  }
  if(allowed){assert.match(json,/792\.25/);assert.match(json,/private reason/)}
  else assert.doesNotMatch(json,/792|private|before|after/);
}
(async()=>{
  roles=['invoices.view'];assert.equal((await read()).status,403);
  roles.push('audit.view');await verify(false);await verify(false,true);
  roles=['invoices.view','invoices.us.edit'];await verify(true);await verify(false,true);
  invoice.record_status='archived';await verify(false);
  invoice.record_status='active';
  for(const role of ['invoices.create','invoices.edit','invoices.approve']){
    roles=['invoices.view',role];await verify(true);await verify(true,true);
  }
  console.log('PASS invoice history value permissions, active US scope, draft and audit restrictions');
})().catch(e=>{console.error(e);process.exitCode=1});

const assert=require('node:assert/strict');
const Module=require('node:module');
require('sucrase/register');
const lib='../src/lib/';
function fake(mod,exports) {
  const id=require.resolve(mod), stub=new Module(id);
  stub.loaded=true;stub.exports=exports;require.cache[id]=stub;
}
const header={accounting_customer_id:'12345678-abcd-1234-1234-1234567890ab',invoice_date:'2026-12-16',shipping_terms:'EXW'};
const items=[{description:'Goods',quantity:'1.5',unit_price:'20.31'}];
const row={order_id:10,revision:1,release_number:'1002-1111',invoice_number:'AMERICA 1890',warehouse_customer:'Customer',
  status:'draft',header,items,created_at:'2026-12-16'};
let role=[],floor=null,actor='trusted',draft=row,feed=[{order_id:10,customer_name:'Customer',stage:'preload',release:row.release_number,america_reference:'1890'}];
const writes=[];
const db={
  rpc:async (name,args)=>{
    if(name==='list_preload_invoices_27') return {data:[draft,{...draft,status:'confirmed',order_id:11}]};
    writes.push([name,args]);
    if(name==='write_preload_invoice_27') return {data:{...draft,invoice_id:args.p_action==='confirm'?'newid':null}};
    return {data:1};
  },
  from:()=>({select(){return this},eq(){return this},in:async()=>({data:[]})})
};
fake('@supabase/supabase-js',{createClient:()=>db});
fake(lib+'verified-caller',{verifiedCaller:async()=>({userId:actor})});
fake(lib+'server-permissions',{loadUserPermissions:async()=>({role:'staff'}),userHasPermission:(_,key)=>role.includes(key)});
fake(lib+'visibility-window-server',{windowFloorFor:async()=>({floor})});
fake(lib+'preload-warehouse-27',{readPreloadOrders:async()=>feed});
fake(lib+'warehouse-feed-config',{warehouseFeedConfig:()=>({source:'nextrade-live',token:'fixture'})});
const {POST,GET}=require('../src/app/api/accounting/preload-invoices/route');
const request=(body,token='')=>new Request('https://example.test/',body?{method:'POST',headers:{'x-hub-feed-token':token},body:JSON.stringify(body)}:{});
const post=async(action,code,more={})=>{
  const r=await POST(request({order_id:10,revision:1,action,header,items,...more})),b=await r.json();
  assert.equal(r.status,code,JSON.stringify(b));return b;
};
(async()=>{
  actor=null;assert.equal((await GET(request())).status,401);
  actor='verified';assert.equal((await GET(request())).status,403);
  role=['invoices.view'];
  const list=await (await GET(request())).json();
  assert.equal(list.drafts.length,1);assert.equal(list.canWrite,false);assert.equal(list.canConfirm,false);
  await post('save',403);
  role.push('invoices.create');
  floor='2026-12-17';assert.equal((await (await GET(request())).json()).drafts.length,0);
  await post('save',404);floor=null;
  await post('review',400,{items:[]});await post('review',400,{header:{}});
  await post('review',400,{items:[{...items[0],unit_price:'1.001'}]});
  await post('review',400,{items:[{...items[0],wave_product_id:'not-us'}]});
  await post('review',400,{header:{...header,invoice_date:'2026-02-30'}});
  await post('review',400,{header:{...header,shipping_terms:null}});
  await post('review',400,{items:[{description:'tiny',quantity:0.001,unit_price:1},{description:'tiny',quantity:0.001,unit_price:4}]});
  await post('review',409,{revision:2});await post('confirm',403);
  assert.equal(writes.length,0);
  await post('save',200,{actor:'forged',items:[{description:'partial'}],header:{invoice_number:'wrong',approval_status:'approved'}});
  assert.equal(writes[0][1].p_actor,'verified');assert.equal(writes[0][1].p_header.invoice_number,undefined);
  assert.equal(writes[0][1].p_items[0].unit_price,null);
  await post('review',200);
  draft={...row,status:'review'};await post('save',409);await post('reopen',200,{header:{}});
  role=['invoices.view','invoices.approve'];await post('review',403);
  draft.blocked_reason='Customer changed';await post('confirm',409);delete draft.blocked_reason;
  feed[0].customer_name='Other';await post('confirm',409);feed[0].customer_name='Customer';
  feed[0].america_reference='1891';await post('confirm',409);feed[0].america_reference='1890';
  const ok=await post('confirm',200,{header:{},items:[{unit_price:100000000}]});
  assert.equal(ok.draft.invoice_id,'newid');assert.equal(writes.length,4);
  assert.equal(writes[3][1].p_header,null);assert.equal(writes[3][1].p_items,null);
  const event={event:'america_reserved',order_id:10,america_reference:'1',action:'confirm'};
  process.env.VERCEL_ENV='preview';assert.equal((await POST(request(event,'fixture'))).status,401);
  process.env.VERCEL_ENV='production';assert.equal((await POST(request(event,'invalid'))).status,401);
  assert.equal((await POST(request(event,'fixture'))).status,200);
  assert.equal(writes.length,6);assert.equal(writes[4][1].p_ref,'1890');assert.deepEqual(writes[5][1].p_orders,feed);
  console.log('PASS AHS.27 permissions, partial, billing, stored review, stale, customer, number and callback boundaries');
})().catch(e=>{console.error(e);process.exitCode=1});

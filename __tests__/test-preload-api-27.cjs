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
let parts=[],writeError=null,warehouseReads=0,payersReady=false;
const closedAsks=[];
let previous=null, posted=null;
const db={
  rpc:async (name,args)=>{
    if(name==='list_preload_invoices_27') return {data:[draft,{...draft,status:'confirmed',order_id:11}]};
    writes.push([name,args]);
    if(name==='write_preload_invoice_direct_1' || name==='write_preload_invoice_shipping_1') {
      if(writeError) return {error:writeError};
      const confirmed=args.p_action==='confirm';
      return {data:{...draft,status:confirmed?'confirmed':'draft',revision:draft.revision+1,
        header:args.p_header,items:args.p_items,invoice_id:confirmed?'newid':null}};
    }
    return {data:1};
  },
  from:table=>{
    if(['preload_invoice_drafts_27','accounting_invoices'].includes(table)) {
      let record=table==='preload_invoice_drafts_27'?previous:posted;
      return {select(){return this},eq(key,value){if(record?.[key]!==value)record=null;return this},
        maybeSingle:async()=>({data:record})};
    }
    if(table==='pl_invoice_terms') return {select(){return this;},limit:async()=>payersReady?{data:[]}:{error:{code:'42703'}}};
    // Ask Max: a confirmed invoice closes its questions (best effort, after the posting).
    if(table==='preload_invoice_asks_1') return {update(v){closedAsks.push(v);return this},eq(){return this},is(){return this},select:async()=>({data:[]})};
    assert.equal(table,'pl_release_part_estimates');
    return {select(){return this},in:async()=>({data:parts})};
  }
};
fake('@supabase/supabase-js',{createClient:()=>db});
fake(lib+'verified-caller',{verifiedCaller:async()=>({userId:actor})});
fake(lib+'server-permissions',{loadUserPermissions:async()=>({role:'staff'}),userHasPermission:(_,key)=>role.includes(key)});
fake(lib+'visibility-window-server',{windowFloorFor:async()=>({floor})});
fake(lib+'preload-warehouse-27',{readPreloadOrders:async()=>{warehouseReads++;return feed;}});
fake(lib+'warehouse-feed-config',{warehouseFeedConfig:()=>({source:'nextrade-live',token:'fixture'})});
const {POST,GET}=require('../src/app/api/accounting/preload-invoices/route');
const request=(body,token='')=>new Request('https://example.test/',body?{method:'POST',headers:{'x-hub-feed-token':token},body:JSON.stringify(body)}:{});
const post=async(action,code,more={})=>{
  const r=await POST(request({order_id:10,revision:1,action,header,items,...more})),b=await r.json();
  assert.equal(r.status,code,JSON.stringify(b));return b;
};
const stored={header:undefined,items:undefined};
const discount={description:'Discount',quantity:1,unit_price:'-3.50'};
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
  await post('review',400);await post('reopen',400);
  await post('save',400,stored);await post('save',409,{revision:2});
  await post('confirm',403);await post('confirm',403,stored);
  await post('save',400,{header:{...header,customer_does_trucking:'false'}});
  await post('save',400,{header:{...header,customer_does_freight:1}});
  assert.equal(writes.length,0);
  await post('save',200,{actor:'forged',items:[{description:'partial'}],header:{invoice_number:'wrong',approval_status:'approved'}});
  assert.equal(writes[0][1].p_actor,'verified');assert.equal(writes[0][1].p_header.invoice_number,undefined);
  assert.equal(writes[0][1].p_items[0].unit_price,null);
  assert.equal(writes[0][1].p_header.customer_does_trucking,false);
  role.push('invoices.approve');
  await post('confirm',400,{items:[]});await post('confirm',400,{header:{}});
  await post('confirm',400,{items:undefined});await post('confirm',400,{header:undefined});
  await post('confirm',400,{items:[{...items[0],unit_price:'1.001'}]});
  await post('confirm',400,{items:[{...items[0],quantity:-1},...items]});
  await post('confirm',400,{items:[discount]});
  await post('confirm',400,{items:[...items,{...discount,unit_price:'-1.001'}]});
  await post('confirm',400,{items:[...items,{...discount,unit_price:'-1000000000000'}]});
  await post('confirm',400,{header:{...header,invoice_date:'2026-02-30'}});
  await post('confirm',400,{header:{...header,due_date:'2026-12-15'}});
  await post('confirm',400,{header:{...header,shipping_terms:null}});
  await post('confirm',400,{header:{...header,shipping_terms:'CNF_INCLUDED',shipping_cost_estimate:-1}});
  await post('confirm',400,{items:[{description:'tiny',quantity:0.001,unit_price:1},{description:'tiny',quantity:0.001,unit_price:4}]});
  // PostgreSQL rounds the half-cent discount away from zero. The total here is zero.
  await post('confirm',400,{items:[{description:'Goods',quantity:1,unit_price:0.01},{...discount,quantity:0.5,unit_price:-0.01}]});
  await post('confirm',409,{revision:2});
  await post('confirm',404,{order_id:11});
  const lookup=()=>GET(new Request('https://example.test/?confirmed_order_id=11'));
  previous={...row,order_id:11,status:'confirmed',invoice_id:'bound',invoice_date:header.invoice_date};
  posted={id:'bound',invoice_date:header.invoice_date,source:'hub_preload',currency:'USD',record_status:'active',
    wave_business_id:require(lib+'business-of').US_WAVE_BUSINESS_ID,invoice_number:row.invoice_number,release_number:row.release_number};
  const beforeReplay=writes.length;
  const replay=await post('confirm',200,{order_id:11,items:[{unit_price:999}]});
  assert.equal(replay.draft.already_confirmed,true);
  assert.equal(replay.draft.invoice_id,'bound');
  assert.equal(replay.draft.items,undefined);
  assert.deepEqual(await (await lookup()).json(),replay);
  const roles=role;role=['invoices.view'];assert.equal((await lookup()).status,403);role=roles;
  floor='2026-12-17';assert.equal((await lookup()).status,404);floor=null;
  for(const key of ['id','source','wave_business_id','currency','record_status','invoice_number','release_number']){
    const value=posted[key];posted[key]='wrong';assert.equal((await lookup()).status,404);posted[key]=value;
  }
  assert.equal(writes.length,beforeReplay);
  assert.equal(closedAsks.length,0);
  previous=null;posted=null;
  floor='2026-12-01';await post('confirm',403,{header:{...header,invoice_date:'2026-11-30'}});floor=null;
  draft={...row};
  draft.blocked_reason='Customer changed';await post('confirm',409);delete draft.blocked_reason;
  assert.equal(warehouseReads,0,'Invalid, stale, already confirmed and blocked drafts must stop before reading Warehouse');
  feed[0].customer_name='Other';await post('confirm',409);feed[0].customer_name='Customer';
  feed[0].america_reference='1891';await post('confirm',409);feed[0].america_reference='1890';
  feed[0].release='1002-2222';await post('confirm',409);feed[0].release=row.release_number;
  const order=feed.pop();await post('confirm',409);feed.push(order);
  assert.equal(writes.length,1);

  // An editor with approval access confirms their changes in one write.
  const edited={header:{...header,notes:' Latest ',customer_does_trucking:true,customer_does_freight:false,
    invoice_number:'X',release_number:'Y',approval_status:'approved',ready_for_wave:true},
    items:[{...items[0],wave_product_id:'legacy',wave_product_name:'ignored',line_total:999},discount]};
  const ok=await post('confirm',200,edited);
  assert.equal(ok.draft.invoice_id,'newid');assert.equal(writes.length,2);
  assert.equal(writes.at(-1)[0],'write_preload_invoice_direct_1');
  const direct=writes.at(-1)[1];
  assert.equal(direct.p_action,'confirm');assert.equal(direct.p_revision,1);
  assert.deepEqual(direct.p_items,[{description:'Goods',quantity:1.5,unit_price:20.31,sku:'',product_ref:''},
    {description:'Discount',quantity:1,unit_price:-3.5,sku:'',product_ref:''}]);
  assert.deepEqual(direct.p_header,{...header,notes:'Latest',due_date:null,terms:'',shipping_cost_estimate:null,
    markup_override_note:'',customer_does_trucking:true,customer_does_freight:false});
  const cnf={...header,shipping_terms:'CNF_SEPARATE',shipping_cost_estimate:100,customer_does_freight:true};
  const shipping=[{description:'Shipping',quantity:1,unit_price:100}];
  parts=['trucking','freight'].map(part=>({release_key:'10021111',part,amount:50}));
  await post('confirm',400,{header:cnf,items:shipping});
  await post('confirm',200,{header:{...cnf,markup_override_note:'Approved special rate'},items:shipping});
  assert.equal(writes.at(-1)[1].p_header.customer_does_freight,true);
  writeError={code:'P0001',message:'Select an active KTC US customer.'};
  assert.equal((await post('confirm',409)).error,writeError.message);writeError=null;
  writeError={code:'P0001',message:'This draft changed. Another confirmation was saved. Check the posted invoice before making further edits.'};
  assert.equal((await post('confirm',409,edited)).error,writeError.message);writeError=null;

  // Existing review rows can be saved as drafts or confirmed directly.
  draft={...row,status:'review'};
  writeError={code:'PGRST202',message:'Missing function'};
  const beforeUpgrade=writes.length;
  assert.match((await post('confirm',503,edited)).error,/database upgrade/);
  assert.deepEqual(writes.slice(beforeUpgrade).map(([name])=>name),['write_preload_invoice_direct_1']);
  writeError=null;
  assert.equal((await post('save',200,edited)).draft.status,'draft');
  assert.equal(writes.at(-1)[1].p_items[1].unit_price,-3.5);
  assert.equal((await post('confirm',200,edited)).draft.status,'confirmed');
  role=['invoices.view','invoices.approve'];
  const before=writes.length;
  await post('save',403);await post('confirm',403);
  await post('confirm',403,{...stored,items:null});await post('confirm',403,{...stored,header:{}});
  await post('confirm',409,{...stored,revision:2});
  draft={...row,items:[]};await post('confirm',400,stored);
  assert.equal(writes.length,before);
  for(const status of ['draft','review']) {
    draft={...row,status,items:[{...items[0],wave_product_id:'old'}]};
    assert.equal((await post('confirm',200,stored)).draft.status,'confirmed');
    assert.deepEqual(writes.at(-1)[1].p_items,[direct.p_items[0]]);
    assert.equal(writes.at(-1)[1].p_header.accounting_customer_id,header.accounting_customer_id);
  }
  const beforeEvent=writes.length;
  const event={event:'america_reserved',order_id:10,america_reference:'1',action:'confirm'};
  process.env.VERCEL_ENV='preview';assert.equal((await POST(request(event,'fixture'))).status,401);
  process.env.VERCEL_ENV='production';assert.equal((await POST(request(event,'invalid'))).status,401);
  assert.equal((await POST(request(event,'fixture'))).status,200);
  assert.equal(writes.length,beforeEvent+2);assert.equal(writes.at(-2)[1].p_ref,'1890');assert.deepEqual(writes.at(-1)[1].p_orders,feed);
  // Ask Max questions are closed only by a posted confirmation, never by a save or a refused request.
  const confirms=writes.filter(w=>w[0]==='write_preload_invoice_direct_1' && w[1].p_action==='confirm').length;
  assert.ok(closedAsks.length>0 && closedAsks.length<=confirms);
  assert.ok(closedAsks.every(v=>v.closed_reason==='confirmed' && v.closed_at));
  // An upgraded server needs real answers even when an approver confirms the stored revision.
  payersReady=true;
  assert.equal((await (await GET(request())).json()).who_pays_ready,true);
  const originalWrites=writes.length;
  await post('confirm',400,stored);
  assert.equal(writes.length,originalWrites);
  role.push('invoices.create');
  await post('save',200);
  assert.equal(writes.at(-1)[1].p_header.customer_does_freight_answered,false);
  const answers={...cnf,customer_does_trucking:false,customer_does_trucking_answered:true,trucking_cost_estimate:60};
  await post('confirm',400,{header:{...answers,trucking_cost_estimate:0}});
  await post('confirm',400,{header:{...answers,trucking_cost_estimate:'123.456'}});
  await post('confirm',400,{header:{...answers,shipping_cost_estimate:10},items:shipping}); // actual cost 100, 7% markup still applies
  await post('confirm',200,{header:{...answers,shipping_cost_estimate:10,markup_override_note:'Agreed shipping rate'},items:shipping});
  assert.equal(writes.at(-1)[1].p_header.shipping_cost_estimate,100);
  assert.equal(writes.at(-1)[1].p_header.trucking_cost_estimate,60);
  parts=[];
  draft={...row,header:answers};
  role=['invoices.view','invoices.approve'];
  const beforeShipping=writes.length;
  await post('confirm',200,stored);
  assert.equal(writes.length,beforeShipping+1);
  assert.equal(writes.at(-1)[0],'write_preload_invoice_shipping_1');
  assert.equal(writes.at(-1)[1].p_header.shipping_cost_estimate,60);
  assert.equal(writes.at(-1)[1].p_header.customer_does_freight_answered,true);
  assert.equal(writes.at(-1)[1].p_header.freight_cost_estimate,null);
  writeError={code:'PGRST202'};
  await post('confirm',503,stored);
  assert.equal(writes.length,beforeShipping+2,'No fallback to the older confirmation routine');
  console.log('PASS Preload save and direct confirmation, access, billing, discounts, legacy drafts, warehouse and callback boundaries');
})().catch(e=>{console.error(e);process.exitCode=1});

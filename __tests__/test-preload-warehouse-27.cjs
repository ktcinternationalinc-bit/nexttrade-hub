const assert = require('node:assert/strict');
require('sucrase/register');
const {readPreloadOrders, eligiblePreloadOrder, excludedPreloadOrder} = require('../src/lib/preload-warehouse-27');
const env = {
  VERCEL_ENV:'production', NEXTRADE_FEED_ALLOW_LIVE:'yes',
  NEXTRADE_FEED_URL:'https://nextradeindustries.com/api/hub-feed/shipping', NEXTRADE_FEED_TOKEN:'dummy'
};
const order = { id:'10', status:'preload', release_number:'1002-1234', customer_name:'Alpha', customer_id:67,
  is_draft:'0', in_house_order:0 };
const shipping = { order_id:10, order_status:'shipping_in_process', america_reference:'1884' };
const fixture = { ok:true, source:'nextrade-live', orders:[order], requirements:[shipping] };
const get = x => readPreloadOrders(env,async () => Response.json({...fixture,...x}));
const expect = [{order_id:10,release:'1002-1234',stage:'preload',america_reference:'1884',customer_name:'Alpha'}];
const error = /^Error: Could not verify the live Warehouse orders\. Please try again\.$/;
(async () => {
  assert.deepEqual(await readPreloadOrders(env,async (url,opts)=>{
    assert.equal(url,env.NEXTRADE_FEED_URL+'?shipped_since=2024-01-01');
    assert.equal(opts.headers['X-Hub-Feed-Token'],'dummy');
    assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');assert.ok(opts.signal);
    return Response.json(fixture);
  }),expect);
  for(const status of ['preload','shipping_in_process','shipped','post_loading_documentation','end_stage','closed']){
    assert.ok(eligiblePreloadOrder({...order,status}));
  }
  assert.equal(excludedPreloadOrder({status:'pending'}),false);
  for (const patch of [{customer_name:' test client'},{release_number:'IH-0001'}, {is_draft:'1'},{is_draft:true},
    {in_house_order:'true'}, {in_house_order:1}]) assert.ok(excludedPreloadOrder({...order,...patch}));
  for(const patch of [{status:'pending'},{status:'cancelled'},{status:'unknown'},{customer_name:null},
    {release_number:'bad'},{is_draft:1},{in_house_order:1},{customer_name:'TEST LLC'}]){
    assert.deepEqual(await get({orders:[{...order,...patch}]}),[]);
  }
  for(const id of [0,-1,'001','123.0',true,undefined,Number.MAX_SAFE_INTEGER+1]){
    assert.equal(eligiblePreloadOrder({...order,id}),false);
  }
  for(const value of ['1883','AMERICA 1884','1002-1234-1884',null,'001884',1884.5]){
    assert.deepEqual(await get({requirements:[{...shipping,america_reference:value}]}),[]);
  }
  assert.deepEqual(await get({requirements:[]}),[]);
  // Older stage notes may carry just an order ID. They must neither spoil a
  // different order nor become positive evidence for an invoice number.
  const old=Array.from({length:239},(_,i)=>({order_id:200+i,order_status:i%2===0?null:''}));
  assert.deepEqual(await get({requirements:[...old,shipping]}),expect);
  assert.deepEqual(await get({requirements:[{...shipping,order_status:null}]}),[]);
  assert.deepEqual(await get({requirements:[shipping,{order_id:20,order_status:null,america_reference:'1884'}]}),[]);
  assert.deepEqual(await get({requirements:[shipping,{...shipping,america_reference:'1885'}]}),[]);
  assert.deepEqual(await get({orders:[order,{...order,id:15,status:'cancelled'}]}),[]);
  assert.deepEqual(await get({orders:[order,{...order,release_number:'1002-1235'}]}),[]);
  const other = {...order, id:15, release_number:'1001-1726',status:'closed'};
  for(const value of ['1884','AMERICA  1884','1001-1726-1884','1002-1111–1884']){
    assert.deepEqual(await get({orders:[order,other],requirements:[shipping,{...shipping,order_id:15,america_reference:value}]}),[]);
  }
  for(const customer_id of [undefined,67,'67'])assert.deepEqual(await get({obsolete_orders:[{...order,customer_id}]}),expect);
  assert.deepEqual(await get({obsolete_orders:[{...order,customer_id:78}]}),[]);
  assert.deepEqual(await get({obsolete_orders:[order,order]}),[]);
  for(const patch of [{ok:false},{source:'nextrade-staging'},{orders:null},{orders:[null]},{requirements:[{}]}]){
    await assert.rejects(get(patch),error);
  }
  let called = false;
  for(const patch of [{VERCEL_ENV:'preview'},{NEXTRADE_FEED_ALLOW_LIVE:'no'}, {NEXTRADE_FEED_TOKEN:''},
    {NEXTRADE_FEED_URL:'https://nextrade-staging.com/x'},{NEXTRADE_FEED_URL:'https://nextradeindustries.com.invalid/x'}]){
    await assert.rejects(readPreloadOrders({...env,...patch},async()=>{called=true}),error);
  }
  assert.equal(called,false);
  await assert.rejects(readPreloadOrders(env,async()=>{throw Error('private')}),error);
  await assert.rejects(readPreloadOrders(env,async()=>new Response('malformed')),error);
  await assert.rejects(readPreloadOrders(env,async()=>({ok:true,redirected:true,json:async()=>fixture})),error);
  console.log('Verified production feed guard, scoped Preload orders, duplicate and mixed-load checks, sanitized failures.');
})().catch(error=>{console.error(error);process.exitCode=1});

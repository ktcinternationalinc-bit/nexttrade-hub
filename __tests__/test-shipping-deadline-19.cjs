const assert=require('node:assert/strict');
const fs=require('node:fs');
require('sucrase/register');
const {deadlineState}=require('../src/lib/order-lifecycle');
const {shippingObservations,observeShippingDeadlines}=require('../src/lib/work-shipping-deadline');

const now='2027-03-13T11:00:00.000Z';
const schedule='2027-03-14 16:00:00'; // on the other side of spring forward
const source='nextrade-live';
const transition={order_id:7,previous_status:'preload',changed_to:'shipping_in_process',created_at:'2027-03-13 08:00:00'};
function snapshot({status='preload',observed=now,stage={},history=[],order={},untracked=[]}={}) {
  const o={id:7,status,...order};
  const requirement={order_id:7,order_status:'shipping_in_process',load_date:schedule,
    load_time_known:1,updated_at:'2027-03-11 11:30:00',...stage};
  const deadline=deadlineState(o,requirement,history,Date.parse(observed),Object.fromEntries(untracked.map(k=>[k,true])));
  return {cfg:{source,host:'nextradeindustries.com'},generated_at:observed,
    feed:{ok:true,source,status_history:history,requirements:[requirement],obsolete_orders:[{id:42}]},
    untracked,orders:[{order:o,deadline}]};
}
const row=opts=>shippingObservations(snapshot(opts))[0];
const baseline={order_id:'7',scheduled:'2027-03-14T20:00:00.000Z',due:'2027-03-13T14:00:00.000Z',reached:null,eligible:true};
const reset={order_id:'7',scheduled:null,due:null,reached:null,eligible:false};
assert.deepEqual(row(),baseline);
assert.deepEqual(row({observed:baseline.due}),{...baseline,eligible:false});
assert.deepEqual(row({observed:'2027-03-13T18:00:00.000Z'}),{...baseline,eligible:false});
assert.deepEqual(row({stage:{updated_at:'2027-03-13 11:00:00'},observed:'2027-03-13T16:00:00.000Z'}),{...baseline,eligible:false});
const completed={status:'shipped',observed:'2027-03-15T16:00:00.000Z',history:[
  {...transition,created_at:'2027-03-13 09:00:00'},
  {...transition,previous_status:'shipping_in_process',created_at:'2027-03-13 07:00:00'},
  transition,{...transition,order_id:99,created_at:'2027-03-12 12:00:00'}]};
for(const status of ['shipping_in_process','shipped','closed']) {
  assert.deepEqual(row({...completed,status}),{...baseline,reached:'2027-03-13T13:00:00.000Z',eligible:false});
}
assert.deepEqual(row({...completed,history:[{...transition,changed_to:'shipped',created_at:'2027-03-13 11:15:00'}]}),
  {...baseline,reached:'2027-03-13T16:15:00.000Z',eligible:false});
for(const status of ['cancelled','unknown','preload']) assert.deepEqual(row({...completed,status}),reset);
for(const order of [{is_draft:1},{canada_domestic:true},{customer_name:'Test account'}]) assert.deepEqual(row({order}),reset);
for(const stage of [{load_time_known:0},{load_time_known:null},{load_date:null},{load_date:'2027-03-14'},
  {load_date:'2027-02-29 10:00:00'},{load_date:'2027-03-14 02:30:00'},{load_date:'2027-11-07 01:30:00'}]) {
  assert.deepEqual(row({stage}),reset);
}
assert.deepEqual(row({stage:{load_time_known:null},untracked:['load_time_known']}),baseline);
assert.deepEqual(row({stage:{load_time_known:null,load_date:'2027-03-15 00:00:00'},untracked:['load_time_known']}),reset);
assert.equal(row({stage:{load_date:'2027-03-15 00:00:00'}}).scheduled,'2027-03-15T04:00:00.000Z');
for(const history of [[],[{...transition,previous_status:'shipping_in_process'}],[{...transition,previous_status:null}],
   [{...transition,created_at:'2027-03-16 11:00:00'}],[{...transition,created_at:'not a date'}]]) {
  assert.deepEqual(row({...completed,history}),reset);
}
const changed=snapshot();
changed.feed.requirements[0].load_date='2027-03-15 16:00:00';
assert.deepEqual(shippingObservations(changed),[reset],'inconsistent snapshots are not proof of a deadline');
const missing=snapshot();
delete missing.feed.status_history;
assert.deepEqual(shippingObservations(missing),[]);
const calls=[];
const db={rpc(name,payload){calls.push({name,payload});return {abortSignal:async signal=>{
  assert.equal(signal.aborted,false);return {error:null};
}}}};
(async()=>{
  const live=snapshot();
  for(const env of ['preview','development']) await observeShippingDeadlines(db,live,env);
  for(const all of [{...live,cfg:{...live.cfg,source:'nextrade-staging'}},{...live,feed:{...live.feed,source:'nextrade-staging'}},
    {...live,cfg:{...live.cfg,host:'nextrade-staging.com'}},{...live,feed:{...live.feed,ok:false}},missing]) {
    await observeShippingDeadlines(db,all,'production');
  }
  assert.equal(calls.length,0);
  await observeShippingDeadlines(db,live,'production');
  assert.deepEqual(calls,[{name:'work_shipping_observe_19',payload:{p_observed:now,p_rows:[baseline]}}]);
  await assert.rejects(observeShippingDeadlines({rpc(){return {abortSignal:async()=>({error:true})}}},live,'production'));
  const route=fs.readFileSync(require.resolve('../src/app/api/accounting/order-monitor/route.js'),'utf8');
  const hook=route.indexOf('try { await observeShippingDeadlines(db, all); } catch');
  assert.ok(hook>route.indexOf('resolved++;') && hook<route.indexOf('var summary = { orders: all.orders.length, alerting:'));
  console.log('PASS prospective shipping deadlines, confirmed times, DST, real transitions, exclusions, production-only bounded RPC, isolated hook');
})().catch(e=>{console.error(e);process.exitCode=1});

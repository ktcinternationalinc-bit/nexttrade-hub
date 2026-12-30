// v55.83-AMZ: orders inside Canada in the work grades. The owner, 30 December 2026: "if they're domestic ... orders, then they shouldn't get anything off".
// From Codex's offline comparison (grade5-canada-v2), with two changes: the tick of the Warehouse is read as everywhere in the Hub (true, 1 or '1'), and
// the six box checks of 30 December are taken out in work-quality.js, so in the grade of the staff as well.
// Invented orders and customers, no database. Run: node __tests__/test-grade5-canada.cjs
require('sucrase/register');
const assert=require('node:assert/strict');
const {buildRecords,toRow,comparable,rowComparable,diffComparable}=require('../src/lib/warehouse-shipping');
const {ordersOf}=require('../src/lib/grade5-server');
const {teamLines}=require('../src/lib/grade5-people');
const {liveLines,orderLines,linePoints}=require('../src/lib/grade5-jobs');
const {duties}=require('../src/lib/grade5-rules');
const {orderItems}=require('../src/lib/work-quality');
const {orderFacts}=require('../src/lib/work-order-facts');
let n=0; const ok=(name,f)=>{ f(); n++; console.log('ok  '+name); };
const now=Date.parse('2026-12-30T17:00:00Z'), since=Date.parse('2026-12-14T05:00:00Z'), sweep=Date.parse('2026-12-30T16:30:22.126Z'), DAY=86400000;
const domestic={id:9061,release_number:'1001-9061',customer_name:'Maple Test Co',warehouse_name:'CANADA',status:'shipped',country:null,shipped_date:'2026-12-29 09:36:24',canada_domestic:true,canada_domestic_set:null};
const abroad={...domestic,id:9056,release_number:'1001-9056',customer_name:'Border Test Co',country:'United States',shipped_date:'2026-12-17 16:44:00',canada_domestic:false};
// The whole way: the Warehouse feed, the shipping list as it is stored, the order as the grade reads it, the lines of the person.
const mirror=o=>{
  const [rec]=buildRecords({orders:[o],stages:[]},{source:'nextrade-live'}), row=toRow(rec,new Date(now).toISOString(),'test');
  assert.deepEqual(diffComparable(rowComparable(row),comparable(rec)),{},'no price, flag, match or history of a price changes');
  return row;
};
function run(o,edit=x=>x) {
  const row=edit(mirror(o)), id=String(o.id);
  const facts=orderFacts({feed:{requirements:[],status_history:[{order_id:o.id,previous_status:'pending',changed_to:'shipped',created_at:o.shipped_date}]},
    orders:[{order:o,open_by_stage:{source:'warehouse',items:[],canada_domestic:o.canada_domestic}}],generated_at:new Date(now).toISOString()})[0].facts;
  assert.ok(facts.ship && facts.left===facts.ship && facts.sip===facts.ship,'straight from Pending to Shipped');
  const [order]=ordersOf([row],[],[],new Map([[id,Object.fromEntries(Object.entries(facts).map(([k,value])=>[k,[{value,at:now}]]))]]),since);
  const lines=teamLines({orders:[order],seen:now},{duties:[{from:'',of:{status_before:['owner'],quotes:['owner'],status_after:['owner']}}]},now);
  const points=lines.filter(l=>l.k==='status_before').map(l=>linePoints(l,now));
  return {order,row,steps:lines.map(l=>l.line.split('|')[1]),points,jobs:duties(points.map(p=>({k:'status_before',w:1,p})))[0].n};
}
const ca=run(domestic), far=run(abroad);

ok('an order inside Canada: only Shipped. Another order from Canada: every step, as before',()=>{
  assert.deepEqual([ca.points,ca.jobs,ca.steps],[[2],1,['ship']]);
  assert.deepEqual([far.points,far.jobs,far.steps],[[-4,-4,2],3,['left','sip','ship','post','end','closed']]);
  assert.deepEqual([ca.row.detail.canada_domestic,far.row.detail.canada_domestic],[true,false]);
  const quote=r=>({...r,freight_kind:'missing',trucking_kind:'missing'});
  assert.ok(run(abroad,quote).steps.includes('quote') && !run(domestic,quote).steps.includes('quote'),'no quote either');
  assert.deepEqual(orderLines({...ca.order,ended:true},now),[]); assert.deepEqual(orderLines({...ca.order,shipday:'2026-12-01',ship:null},now),[],'shipped before 14 December: nothing left to bring to Post Loading'); });

ok('the tick, however it is written; nothing else makes an order domestic',()=>{
  for(const t of [true,1,'1','yes']) assert.deepEqual(run({...domestic,canada_domestic:t}).points,[2],JSON.stringify(t));
  for(const x of [{canada_domestic:undefined},{canada_domestic:null},{canada_domestic:0},{canada_domestic:'0'},{canada_domestic:''},{canada_domestic:'no'},{canada_domestic:false,country:'Canada',canada_domestic_set:0},{canada_domestic_set:'0'},
    {country:'United States'},{warehouse_name:'USA'},{is_bonded_order:1}]) assert.deepEqual(run({...domestic,...x}).points,far.points,JSON.stringify(x));
  for(const x of [{in_house_order:1},{is_draft:1}]) assert.equal(mirror({...domestic,...x}).detail.canada_domestic,false,'no real order');
  assert.ok(!('canada_domestic' in run({...domestic,canada_domestic:undefined}).row.detail),'not sent: not written down as No');
  for(const edit of [r=>({...r,detail:{}}),r=>({...r,country:'Egypt'}),r=>({...r,detail:{canada_domestic:'true'}})]) assert.deepEqual(run(domestic,edit).points,far.points,'the list as it was before the first refresh, or with another country');
  assert.deepEqual(run({...domestic,release_number:'R-100',canada_domestic_set:1,country:'Canada'}).points,[2]); });

ok('Closed: never late while only the money of the customer is missing',()=>{
  const paid=run(domestic,r=>({...r,detail:{...r.detail,final_payment:'paid'}})), late=now+61*DAY;
  assert.deepEqual(paid.steps,['ship','closed']); assert.ok(linePoints(orderLines(paid.order,late).find(l=>l.line.endsWith('|closed')),late)<0,'paid and not closed: late after 60 days');
  assert.equal(orderLines(ca.order,late).length,1,'not paid: nobody loses');
  const done=orderLines({...ca.order,status:'closed',stages:[{at:now-DAY,value:'shipped'},{at:now,value:'closed'}]},now+1).find(l=>l.line.endsWith('|closed')); assert.ok(linePoints(done,now+1)>0,'closed: it counts for the person'); });

const start=Date.parse('2026-12-27T15:00:00Z'), order={id:'9061',canadaDomestic:true,ended:null,shippedDay:'2026-12-27',shipped:start,sent:start,papersNotNeeded:true,invoiced:start+3600000,orange:[{at:start,value:'21'},{at:sweep,value:'0'}]};
const line=(task,x={})=>({task,line:task+'|o9061',start,due:start+DAY,done:start+3600000,label:task,...x});
const live=(o,items)=>liveLines(items,{orders:new Map([['9061',o]]),missed:new Set()}).map(i=>i.k);
ok('no deposit. The invoice, the payment and the boxes of later stay',()=>{
  const list=[line('deposit_answer'),line('invoice_docs'),line('deposit_in',{line:'deposit_in|p701'}),line('orange')];
  assert.deepEqual(live(order,list),['papers','payments','boxes']); assert.deepEqual(live({...order,canadaDomestic:false},list),['deposits','papers','payments','boxes']);
  const rule={starts:'shipped',hours:48,done:'invoice_docs'}; assert.deepEqual([orderItems(order,rule,now)[0].done,orderItems({...order,invoiced:null},rule,now)[0].done],[order.invoiced,null],'the invoice is still owed'); });

ok('the six box checks that ended when the Warehouse took the boxes off, and no other one',()=>{
  const rule={starts:'shipped',hours:24,done:'orange'}, items=(orange,until=now)=>orderItems({...order,orange},rule,until), at=start;
  for(const before of ['1','21']) assert.deepEqual(items([{at,value:before},{at:sweep,value:'0'}]),[]);
  assert.deepEqual(items([{at,value:'21'},{at:sweep,value:'0'}],sweep-DAY),[],'also in a grade as it stood before');
  for(const list of [[{at,value:'4'},{at:sweep-1,value:'0'}],[{at,value:'4'},{at:sweep+1,value:'0'}],[{at,value:'21'},{at:sweep,value:'4'}],[{at,value:'21'}]]) assert.equal(items(list).length,1,JSON.stringify(list));
  const again=sweep+3600000, fixed=again+2*DAY; assert.deepEqual(items([{at,value:'21'},{at:sweep,value:'0'},{at:again,value:'1'},{at:fixed,value:'0'}],fixed+1).map(i=>i.done),[fixed],'a box that opens later counts');
  assert.deepEqual(items([{at,value:'1'},{at:start+3600000,value:'0'},{at:start+2*3600000,value:'3'},{at:sweep,value:'0'}]).map(i=>i.done),[start+3600000],'filled in time, opened again, taken off: the first one stays'); });
console.log(n+' checks passed');

const assert = require('node:assert/strict');
require('sucrase/register');
const { deliveryFacts24 } = require('../src/lib/order-delivery-24');

const field = 'customer_email_all_paper_work';
const ship = '2027-03-13T15:00:00.000Z'; // 10:00 New York
const due = '2027-03-15T15:00:00.000Z'; // 11:00 New York after DST
const after = '2027-03-16T12:00:00.000Z';
const event = {order_id:7, previous_status:'shipping_in_process', changed_to:'shipped', created_at:'2027-03-13 10:00:00'};
const yes = {[field]:'yes'};
const historyOf = change => [{...event,...change}];
function facts({order={},load='2027-03-13 09:00:00',history=[event],post,now=due,prior=null,stages={}}={}) {
  return deliveryFacts24({id:7,status:'shipped',shipped_date:'2027-03-13',...order}, {
    shipping_in_process:{load_date:load},post_loading_documentation:post,...stages,
  }, history, Date.parse(now), prior);
}
const docs = opts => facts(opts).client_docs;
const done = (opts={}) => docs({post:yes, now:after, ...opts});
const verified = {shipped_at:ship,first_yes:null,last_open:null};
const none = {ship_day:null,client_docs:null,ship_at:null};

assert.deepEqual(facts(), {
  ship_at:ship,ship_day:{owner:'Mahmoud Aman',date:'2027-03-13',state:'on_time',marked_at:ship},
  client_docs:{owner:'Yasmeen Mahmoud',state:'pending',value:null,shipped_at:ship,due_at:due,marked_at:null,proven_by:null},
});
assert.equal(facts({order:{status:'closed'}}).ship_day.state,'on_time');
assert.equal(facts({order:{status:'end_stage'}}).ship_day.state,'on_time');
assert.equal(facts({load:'2027-03-13'}).ship_day.state,'on_time');
for (const load of [null,'','2027-02-29','2027-03-13 24:00:00','2027-03-12 20:00:00','2027-03-14 02:01:00']) {
  const r = facts({load});
  assert.equal(r.ship_day.state,'review');
  assert.equal(r.client_docs.state,'pending','client SLA runs from verified shipment independently of load schedule');
}
const nextDay = facts({history:historyOf({created_at:'2027-03-14 00:01:00'})});
assert.equal(nextDay.ship_at,'2027-03-14T05:01:00.000Z');
assert.equal(nextDay.ship_day.state,'late');
assert.equal(nextDay.client_docs.state,'unverified');
assert.equal(nextDay.client_docs.due_at,null);
assert.equal(facts({history:historyOf({created_at:'2027-03-12 23:59:59'})}).ship_day.state,'review');
for (const shipped_date of [null,'2027-03-14','2027-03-13T00:00Z','2027-02-29','2027-03-13 25:00:00']) {
  const r = facts({order:{shipped_date}});
  assert.equal(r.ship_at,ship);
  assert.equal(r.ship_day.state,'review');
  assert.equal(r.client_docs.state,'unverified');
}
for (const order of [{status:'cancelled'},{status:'unknown'},{is_draft:'1'},{is_draft:true},{customer_name:'  TEST account'}]) {
  assert.deepEqual(facts({order}),none);
}
const pending = facts({order:{status:'shipping_in_process'},history:[]});
assert.equal(pending.ship_day.state,'pending');
assert.equal(pending.client_docs,null);
assert.equal(pending.ship_at,null);
const save = {...event,previous_status:'shipped',created_at:'2027-03-13 11:00:00'};
assert.equal(facts({history:[save,event,{...event,order_id:777}]}).ship_at,ship);
for (const history of [[], null,[save],[event,event],historyOf({order_id:11}),historyOf({previous_status:null}),
  historyOf({changed_to:'post_loading_documentation'}),historyOf({created_at:'2027-03-13'}),
  historyOf({created_at:'2027-03-13T15:00:00Z'}),historyOf({created_at:'2027-11-07 01:15:00'}),
  historyOf({created_at:'2027-03-14 02:00:00'}),historyOf({created_at:'2027-03-16 10:00:00'}),
  [event,{...save,changed_to:'preload'}]]) {
  const r = facts({history});
  assert.equal(r.ship_at,null);
  assert.equal(r.ship_day.state,'review');
  assert.equal(r.client_docs.state,'unverified');
}
const fall = facts({order:{shipped_date:'2027-11-06'},load:'2027-11-06',now:'2027-11-10T12:00:00Z',
  history:historyOf({created_at:'2027-11-06 10:00:00'})});
assert.equal(fall.client_docs.due_at,'2027-11-08T14:00:00.000Z');
assert.equal(facts({order:{shipped_date:'2027-11-07'},load:'2027-11-07',now:'2027-11-10T12:00:00Z',
  history:historyOf({created_at:'2027-11-07 01:15:00'})}).ship_at,null);
assert.equal(facts({history:historyOf({created_at:'2027-03-13 23:55:00'})}).ship_day.state,'on_time',
  'late evening local time can be next day UTC');

for (const post of [undefined,null,{[field]:null},{[field]:''},{[field]:'   '},{[field]:'NO'}]) {
  assert.equal(docs({post}).state,'pending','deadline is inclusive');
  assert.equal(docs({post,now:'2027-03-15T15:00:00.001Z'}).state,'overdue');
  assert.equal(docs({post,now:after,prior:{...verified,first_yes:due}}).state,'overdue','current open answer supersedes prior yes');
}
for (const post of [{},{ktc_report_sent:'yes'},{[field]:undefined},{[field]:true},{[field]:'sent'},
  {[field]:'no',updated_at:'2027-03-14 02:30:00'},{[field]:'',updated_at:'2027-03-20 12:00:00'}]) {
  assert.equal(docs({post,now:after}).state,'review');
}
assert.equal(docs({stages:{capabilities:{requirement_columns:['ktc_report_sent']}}}).state,'review');
for (const capabilities of [null,undefined,{}, {requirement_columns:null}]) {
  assert.equal(docs({stages:{capabilities}, now:after}).state,'review');
}
assert.equal(docs({stages:{capabilities:{requirement_columns:[field]}}}).state,'pending');
for (const post of [undefined, {[field]:'no'}, yes]) {
  const domestic = facts({order:{canada_domestic:true},post,now:after});
  assert.deepEqual(domestic.client_docs, {state:'na',value:'na',due_at:null});
  assert.equal(domestic.ship_at, ship);
}
for (const value of ['na','N/A',' NA ']) assert.equal(done({post:{[field]:value}}).state,'na');

assert.equal(done({now:due}).state,'on_time');
assert.equal(done({now:due}).proven_by,due);
assert.equal(done({now:'2027-03-15T15:00:00.001Z'}).state,'review');
assert.equal(done().state,'review','a first late observation is not proof of a late update');
assert.equal(done({post:{...yes,updated_at:'2027-03-15 11:00:01'}}).state,'review');
assert.equal(done({prior:{...verified,last_open:due}}).state,'late');
assert.equal(done({prior:{...verified,last_open:'2027-03-15T14:59:59Z'}}).state,'review');
assert.equal(done({prior:{...verified,first_yes:due}}).state,'on_time');
const proved = done({post:{...yes,updated_at:'2027-03-15 11:00:00'}});
assert.equal(proved.state,'on_time');
assert.equal(proved.proven_by,due);
assert.equal(proved.marked_at,after);
const saved = done({prior:{...verified,shipped_at:'2027-03-13T15:00:00+00:00',first_yes:proved.proven_by},
  post:{...yes,updated_at:'2027-03-16 05:00:00'}});
assert.equal(saved.state,'on_time');
assert.equal(saved.proven_by,due,'unrelated later edits do not erase proof');
for (const prior of [{shipped_at:due,first_yes:due},{shipped_at:null,last_open:due},
  {...verified,first_yes:'2027-03-13T09:00:00Z'},{...verified,first_yes:'2027-03-15 10:00:00'},
  {...verified,last_open:'2027-03-20T12:00:00Z'},{...verified,last_open:due,first_yes:due}]) {
  assert.equal(done({prior}).state,'review');
}
for (const updated_at of ['2027-03-13 09:59:59','2027-03-14 02:20:00','2027-03-16 13:00:00','invalid']) {
  const result = done({now:due,post:{...yes,updated_at}});
  assert.equal(result.state,'review');
  assert.equal(result.proven_by,null);
  assert.equal(result.marked_at,null);
}
assert.equal(done({now:due,post:{...yes,created_at:'2027-03-12 12:00:00'}}).state,'review');
console.log('PASS shipment transitions, load day, 48-hour ET/DST, checklist scope and prior evidence');

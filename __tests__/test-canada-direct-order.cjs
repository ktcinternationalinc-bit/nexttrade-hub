// Offline regression using invented orders, stale Warehouse fields, and real Hub rules.
require('sucrase/register');
const assert = require('node:assert/strict');
const { evaluateOrder } = require('../src/lib/order-lifecycle');
const { nextMove } = require('../src/lib/order-next-move');
const { openByStage } = require('../src/lib/order-open-items');
const { orderWorkFeed } = require('../src/lib/order-work-feed');
const { alertFacts, orderFacts, orangeValue } = require('../src/lib/work-order-facts');
const { pointNow } = require('../src/lib/order-point');
const { wrongStatus } = require('../src/lib/order-status-watch');
const { deliveryFacts24 } = require('../src/lib/order-delivery-24');
const { buildOrder, ruleItems } = require('../src/lib/work-quality-server');

const now = Date.parse('2026-12-30T16:00:00Z');
const oldBoxes = ['deposit_received','deposit_amount','freight_forwarder','best_rate_received','shipping_line','booking_completed',
  'booking_number','erd','sailing_date','load_date','truker_name','trucker_quote','release_notes','arrival_date','america_reference',
  'acid_received','acid_number','shipping_doc_type','order_payment_type','cbp_form_7501_number','seal_number'];
const open_items = oldBoxes.map(key => ({ key, label:key, stage:key.startsWith('deposit') ? 'preload' : 'shipping_in_process' }));
const order = { id:9309, release_number:'1001-9309', customer_name:'Fixture Customer', country:'Canada', status:'shipped',
  shipped_date:'2026-12-22', created_at:'2026-12-18', canada_domestic:true, open_items };
const rows = { preload:{ deposit_received:'no', deposit_amount:'500' }, shipping_in_process:{load_date:'2026-12-22 11:00:00'},
  shipped:{item_shipped_scanned_out:'yes'}, post_loading_documentation:{customer_email_all_paper_work:'no'} };
const invoice = { id:'A', number:'Q-101', total:500, paid:500, approval_status:'approved' };
function run(fields={}, extra={}) {
  const x = { order:{...order,...fields}, rows, obsolete:true, depositHub:{status:'required'}, ...extra };
  const ev = evaluateOrder(x, now);
  ev.next_move = nextMove(ev, x.rows, {});
  ev.open_by_stage = openByStage(x.order, { rows:x.rows, items:ev.items, stage_fields:true });
  ev.alert_facts = alertFacts(ev, x.rows);
  return ev;
}
const old = run({canada_domestic:false});
assert.equal(orangeValue(old.open_by_stage), '21');
assert.equal(old.deposit.blocked, true);
assert.equal(run({canada_domestic:undefined}).alert_facts.boxes.length, 21);
const current = run();
assert.equal(orangeValue(current.open_by_stage), '0');
assert.equal(current.deposit.status, 'not_required');
assert.equal(current.deposit.blocked, false);
assert.equal(current.deposit.complete, true);
assert.equal(current.next_move.next.section, 'hub');
assert.deepEqual(current.outstanding.map(i=>i.key), ['ktc_invoice_created']);
assert.equal(current.invoice.state, 'missing_overdue');
assert.equal(current.shipped_outstanding, true);
assert.equal(current.closure.eligible, false);
assert.match(current.next_action, /Create the KTC invoice/);
assert.deepEqual(current.alert_facts, { boxes:[], te:[], deposit:'na', queue:null });
const report = { ...current, canada_domestic:true };
for (const key of ['deposit','boxes','te','docs','in_process','load_date']) assert.equal(pointNow(key,report).state,'done');
assert.deepEqual(pointNow('invoice_docs', report).parts,['invoice']);
assert.equal(run({release_number:'1002-9309',canada_domestic:'1',open_items:undefined}).alert_facts.boxes.length,0);
for (const status of ['pending','preload','shipping_in_process']) {
  const before = run({status, shipped_date:null}, {rows:{...rows,shipped:{}}});
  assert.equal(before.deadline.state, 'not_applicable');
  assert.equal(before.deadline.alert, undefined);
  assert.equal(before.next_move.next.stage, 'shipped');
  assert.equal(before.closure.eligible, false);
  assert.equal(before.shipped_outstanding, false);
  assert.deepEqual(wrongStatus([{...order,stage:status,scheduled:rows.shipping_in_process.load_date}], now),[]);
}
assert.equal(run({status:'preload',canada_domestic:false}).deadline.alert, true);
const due = run({}, {invoices:[{...invoice,paid:200}], exw:true});
assert.equal(due.shipped_outstanding, false);
assert.deepEqual(due.closure.missing,['invoice Q-101 not fully paid ($300.00 open)']);
const bill = {bill_type:'trucking', total:100, paid:0, number:'TB1'};
assert.match(run({}, {invoices:[invoice],exw:true,bills:[bill]}).closure.missing.join(),/TB1/);
assert.equal(run({}, {invoices:[invoice],exw:true}).closure.eligible,true);
assert.equal(run({}, {invoices:[invoice]}).closure.eligible,false,'existing bill controls remain in force');
assert.equal(run({}, {invoices:[invoice],exw:true,closeOverride:{kind:'keep_open'}}).closure.eligible,false);
assert.equal(run({customer_name:''}, {invoices:[invoice],exw:true}).closure.eligible,false);
for(const value of [undefined,'no','na']) {
  const scan = run({}, {invoices:[invoice],exw:true,rows:{...rows,shipped:{item_shipped_scanned_out:value}}});
  assert.equal(scan.closure.eligible,false);
  assert.deepEqual(scan.outstanding.map(i=>i.key),['item_shipped_scanned_out']);
}
assert.equal(run({shipped_date:null},{invoices:[invoice],exw:true}).closure.eligible,false);
const source = 'nextrade-staging';
const taskKeys = ['order_paperwork','order_no_invoice','order_load_stage','order_preload'];
const checks = taskKeys.map(task=>[task,source,order.id,order.release_number].join(':'));
const options = {source,taskKeys,checks,now,archived:()=>false,invoiceReviewed:()=>false};
const result = orderWorkFeed([{...current,client_docs:{state:'overdue',due_at:'2026-12-24T05:00:00Z'}}], options);
assert.deepEqual(result.resolved.sort(),[checks[0],checks[2],checks[3]].sort());
assert.deepEqual(result.tasks.map(t=>t.key),[checks[1]]);
assert.doesNotMatch(JSON.stringify(result.tasks),/paperwork checkbox|customer paperwork|client documents|deposit/i);
assert.deepEqual(orderWorkFeed([due], options).tasks,[]);
const history = [{order_id:order.id, previous_status:'shipping_in_process', changed_to:'shipped', created_at:'2026-12-22 11:00:00'}];
const timing = deliveryFacts24(order,rows,history,now);
const feed = {status_history:history,requirements:Object.entries(rows).map(([order_status,row])=>({...row,order_status,order_id:order.id}))};
const observation = orderFacts({feed,orders:[current],generated_at:new Date(now).toISOString()})[0];
assert.equal(observation.facts.orange,'0');
assert.equal(observation.facts.deposit,'na');
assert.equal(observation.facts.load,'');
assert.equal(observation.facts.shipday,order.shipped_date);
const facts = Object.fromEntries(Object.entries(observation.facts).map(([k,value])=>[k,[{at:now, value}]]));
facts.orange.unshift({at:now-86400000,value:'21'});
const tracked = buildOrder(String(order.id),facts,{doc_value:timing.client_docs.value},order.release_number,null);
const urgent = done=>ruleItems({task:done},{starts:'shipped',done,hours:48,people:[]},{orders:[tracked]},[],now).filter(i=>i.by!=null);
assert.deepEqual(urgent('orange'),[]);
assert.deepEqual(urgent('docs'),[]);
assert.equal(urgent('invoice_docs').length,1);
console.log('PASS 21 stale boxes cleared, invoice retained, shipment and debt protected, deadlines and saved alert checks verified');

// Reading and saving for the Quality grade, on a small in-memory copy of the tables. Invented people only.
const assert=require('node:assert/strict');
const Module=require('node:module');
require('sucrase/register');

// A minimal stand-in for the database client: the same calls, the same answers.
function database(tables,{fail=[],rpc={}}={}) {
  const get=(row,path)=>path.split(/->>?/).reduce((v,k)=>v==null ? v : v[k],row);
  const keysOf={work_task_rules_32:['task','version'],work_day_ratings_32:['person','day','version'],work_mistakes_32:['event','version'],work_done_32:['task','day','version'],
    work_excused_32:['line','version'],work_report_cards_32:['person','first_day','last_day','version'],work_settings_32:['version'],hub_alert_marks:['mark']};
  const client={tables,from(name) {
    const tests=[]; let single=false, top=null, sorts=[], range=null, adding=null, changing=null;
    const run=()=>{
      if((client.fail||fail).includes(name)) return {data:null,error:{code:'XX000'}};
      if(!tables[name]) return {data:null,error:{code:'PGRST205'}};
      if(Array.isArray(adding)) { for(const x of adding) tables[name].push({id:tables[name].length+1,at:'2026-12-29T15:00:00Z',...structuredClone(x)}); return {data:null,error:null}; }
      if(adding) {
        const keys=keysOf[name]||(adding.answers!=null ? ['answers'] : ['id']);
        if(tables[name].some(r=>keys.every(k=>r[k]!==undefined && String(r[k])===String(adding[k])))) return {data:null,error:{code:'23505'}};
        const row={id:tables[name].length+1,effective:adding.effective??'2026-12-29',created_at:'2026-12-29T15:00:00Z',...structuredClone(adding)};
        tables[name].push(row);
        return {data:[row],error:null};
      }
      let rows=tables[name].filter(r=>tests.every(t=>t(r)));
      if(changing) { rows.forEach(r=>Object.assign(r,changing)); return {data:null,error:null}; }
      for(const [key,up] of sorts.reverse()) rows=[...rows].sort((a,b)=>(a[key]>b[key]?1:a[key]<b[key]?-1:0)*(up?1:-1));
      if(range) rows=rows.slice(range[0],range[1]+1);
      if(top) rows=rows.slice(0,top);
      return {data:single ? rows[0]??null : structuredClone(rows),error:null};
    };
    const q={select(){return q},insert(row){adding=row;return q},update(row){changing=row;return q},not(k,_,v){const p=v.replace(/%/g,'');tests.push(r=>!String(get(r,k)).startsWith(p));return q},
      eq(k,v){tests.push(r=>String(get(r,k))===String(v));return q},neq(k,v){tests.push(r=>get(r,k)!=null && String(get(r,k))!==String(v));return q},lte(k,v){tests.push(r=>get(r,k)!=null && String(get(r,k))<=String(v));return q},gt(k,v){tests.push(r=>Number(get(r,k))>Number(v));return q},gte(k,v){tests.push(r=>get(r,k)!=null && String(get(r,k))>=String(v));return q},
      in(k,list){tests.push(r=>list.includes(get(r,k)));return q},or(){tests.push(r=>r.voided!==true);return q},
      order(k,o){sorts.push([k,o?.ascending!==false]);return q},range(a,b){range=[a,b];return q},limit(n){top=n;return q},maybeSingle(){single=true;return q},
      then(ok,no){return Promise.resolve().then(run).then(ok,no)}};
    return q;
  },rpc(name,args){return rpc[name](args)}};
  return client;
}
const {once,withWarnings,wireDay,papersSeen,openWork,qualityFacts,readTasks,saveTask,saveRating,saveAnswer,buildOrder,taskItems}=require('../src/lib/work-quality-server');
const {workDays}=require('../src/lib/work-grade-server');
const id=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12);
const [ADA,BEN,CAM,BOSS]=[1,2,3,9].map(id);
const now=Date.parse('2026-12-29T20:00:00Z');   // Tuesday 3 PM Eastern
const et=(date,clock)=>new Date(Date.parse(date+'T'+clock+':00Z')+5*3600000).toISOString();
const share=(...list)=>list.map(([person,n])=>({id:person,share:n}));
const base={hours:0,rate:2,rateAfter:4,people:[],kinds:[],on:true};
const wire=(id,seq,planned_send_date,extra={})=>({id,seq,planned_send_date,created_at:et('2026-12-22','09:00'),signoff1_at:et('2026-12-23','09:00'),signoff2_at:null,cancelled_at:null,reversed_at:null,after_the_fact:false,...extra});
function world() {
  const fact=(order_id,fact,date,clock,value)=>({order_id,fact,seen_at:et(date,clock),value});
  return {
    users:[ADA,BEN,CAM].map((u,i)=>({id:u,name:['Ada Reed','Ben Cole','Cam Diaz'][i],active:true,role:'team',reports_to:BOSS,email:u[0]+'@example.org'})).concat({id:BOSS,name:'Bo Lane',active:true,role:'super_admin',email:'boss@example.org'}),
    hub_owner:[{person_id:BOSS}],work_done_32:[],work_excused_32:[],work_settings_32:[],work_report_cards_32:[],work_card_replies_32:[],order_alerts:[],work_order_looks_32:[],attendance_calendar_30:[],
    shipping_rates:[],shipping_quotes:[],shipping_bookings:[],
    work_task_rules_32:[{id:1,task:'invoice_docs',version:1,effective:'2026-12-23',created_at:et('2026-12-23','09:00'),changed_by:BOSS,
      rule:{...base,name:'Invoice and client documents',starts:'shipped',done:'invoice_docs',hours:48,people:share([ADA,70],[BEN,30])}}],
    work_difficulty_versions:[{version:3,effective:'2026-12-16',ratings:{},co_owners:{},owners:{bank_match:ADA,crm_update:CAM,wire_signoff_2:BEN}}],
    work_delivery_owners_24:[{duty:'client_docs',person:ADA}],
    work_day_ratings_32:[{id:1,person:CAM,day:'2026-12-24',version:1,points:10,note:'first',changed_by:BOSS,created_at:'2026-12-24T15:00:00Z'},{id:2,person:CAM,day:'2026-12-24',version:2,points:5,note:'private words',changed_by:BOSS}],
    work_mistakes_32:[{id:1,event:71,invoice:'i1',day:'2026-12-24',version:1,answer:'ours',person:ADA}],
    ticket_grade_states_22:[{seq:1,ticket:'t1',recorded:et('2026-12-23','10:00'),owner_id:ADA,due:'2026-12-30',phase:'open'},
      {seq:2,ticket:'t2',recorded:et('2026-12-23','10:00'),owner_id:BEN,due:'2026-12-30',phase:'open'},{seq:3,ticket:'t2',recorded:et('2026-12-24','10:00'),owner_id:BEN,due:'2026-12-30',phase:'closed'},
      {seq:4,ticket:'t2',recorded:et('2026-12-28','10:00'),owner_id:BEN,due:'2027-01-05',phase:'open'},{seq:5,ticket:'t3',recorded:et('2026-12-23','10:00'),owner_id:ADA,due:null,phase:'open'}],
    tickets:[{id:'t1',ticket_number:'T-1',priority:'high',created_at:et('2026-12-23','10:00'),title:'secret title'},{id:'t2',ticket_number:'T-2',priority:'low',created_at:et('2026-12-23','10:00')},
      {id:'t3',ticket_number:'T-3',priority:'low',created_at:et('2026-12-23','10:00'),is_private:true}],
    ticket_comments:[{id:1,ticket_id:'t1',created_by:ADA,created_at:et('2026-12-26','12:00'),comment_text:'<p>&nbsp;</p>',is_system:false},{id:2,ticket_id:'t1',created_by:ADA,created_at:et('2026-12-28','12:00'),comment_text:'Called the port',is_system:false},
      {id:3,ticket_id:'t1',created_by:ADA,created_at:et('2026-12-29','12:00'),comment_text:'📎 Attached: x',is_system:false}],
    audit_log:[{id:1,table_name:'tickets',action:'update',record_id:'t1',changed_by:ADA,created_at:et('2026-12-24','12:00'),old_values:{updated_by:null},new_values:{updated_by:ADA}},
      {id:2,table_name:'tickets',action:'update',record_id:'t1',changed_by:ADA,created_at:et('2026-12-25','12:00'),old_values:{status:'New'},new_values:{status:'In Progress'}}],
    work_order_facts_32:[fact(41,'stage','2026-12-23','09:00','shipped'),fact(41,'load','2026-12-23','09:00','2026-12-23 08:00'),fact(41,'ship','2026-12-23','09:00',et('2026-12-23','08:30')),
      fact(41,'shipday','2026-12-23','09:00','2026-12-23'),fact(41,'ended','2026-12-23','09:00',''),fact(41,'orange','2026-12-23','09:00','x')],
    work_delivery_24:[{order_id:41,shipped_at:et('2026-12-23','08:30'),first_yes:et('2026-12-26','14:30'),seen_at:et('2026-12-29','14:45'),doc_state:'late',doc_value:'yes',invalidated:false}],
    warehouse_reference_index_24:[{order_id:41,release:'1009-41'}],
    accounting_invoices:[{id:'i1',release_number:'1009-41',record_status:'active',created_at:et('2026-12-22','09:00'),created_by:ADA,approved_at:et('2026-12-24','09:00'),approval_status:'approved',invoice_number:'INV 7'}],
    bank_transactions:[{id:'b1',classification:'customer_payment',date:'2026-12-23',created_at:et('2026-12-23','19:00')},{id:'b2',classification:'customer_payment',date:'2026-12-26',created_at:et('2026-12-26','19:00')}],
    accounting_invoice_payments:[{id:'p1',bank_transaction_id:'b1',accounting_invoice_id:'i1',created_at:et('2026-12-24','10:00')},{id:'p2',bank_transaction_id:'b2',accounting_invoice_id:'i1',created_at:et('2026-12-28','09:00'),voided:true,voided_at:et('2026-12-28','10:00')}],
    order_deposit_links:[],vendor_bills:[],
    wire_packages:[wire('w1',7,'2026-12-24',{signoff2_at:et('2026-12-24','16:00')}),wire('w2',8,'2026-12-28',{signoff2_at:et('2026-12-29','09:00')})],
    preload_invoice_history_1:[{id:71,at:et('2026-12-24','11:00'),invoice_id:'i1',details:{before:{approval_status:'approved'},after:{approval_status:'internal_review'}}},{id:72,at:et('2026-12-28','11:00'),invoice_id:'i1',details:{before:{approval_status:'approved'},after:{approval_status:'internal_review'}}},
      {id:73,at:et('2026-12-28','12:00'),invoice_id:'i1',details:{before:{terms:'a'},after:{terms:'b'}}}],
    hub_audit_log:[{id:1,at:et('2026-12-01','09:00'),actor_id:BEN,action:'bill_validated',entity_id:'v1'},{id:2,at:et('2026-12-24','09:00'),actor_id:ADA,action:'bill_validation_reopened',entity_id:'v1'},{id:3,at:et('2026-12-24','10:00'),actor_id:BEN,action:'bill_validated',entity_id:'v1'}]
  };
}
const people=[ADA,BEN,CAM].map(p=>({id:p,days:[],calendar:{off:{},vacation:p===CAM?{'2026-12-26':true}:{}}}));
const rows=[{person:CAM,date:'2026-12-24',kind:'crm_update',n:3},{person:CAM,date:'2026-12-29',kind:'crm_update',n:1},
  {person:ADA,date:'2026-12-24',kind:'accuracy_pass',n:2},{person:BEN,date:'2026-12-24',kind:'quality_fail',n:1},{person:BEN,date:'2026-12-12',kind:'quality_fail',n:9}];

module.exports={database,world,people,rows,now,et,id,share,base,ADA,BEN,CAM,BOSS};
if(require.main!==module) return;

(async()=>{
  const facts=await qualityFacts(database(world()),people,rows,now), {[ADA]:ada,[BEN]:ben,[CAM]:cam}=facts.people;
  // tickets: private ones stay out, empty or automatic comments and "updated by" alone are no update
  assert.ok(!JSON.stringify(facts).match(/secret|T-3|Called|Attached/));
  const one=Object.fromEntries(ada.tickets.map(([d,,list])=>[d.slice(5),list[0].score]));
  assert.deepEqual(one,{'12-23':100,'12-24':85,'12-25':100,'12-26':85,'12-28':100,'12-29':85});
  assert.equal(ada.tickets[0][1],92.5);
  assert.ok(ben.bad.some(b=>b.kind==='ticket_reopened' && b.label==='Ticket T-2') && ben.good.length>=2);
  // documents: shipped 8:30 on the 23rd, 48 hours end 8:30 on the 25th, both done at 2:30 PM on the 26th
  const docs=q=>q.items.filter(i=>i.task==='invoice_docs');
  assert.deepEqual(docs(ada)[0].days,[['2026-12-25',69,0.7],['2026-12-26',28,0.7]]);
  assert.equal(docs(ben)[0].days[0][2],0.3); assert.equal(docs(ada)[0].label,'Order 1009-41'); assert.equal(docs(cam).length,0);
  // money: matched in time. A cancelled match was on time, and gives a new clock from the moment it was cancelled.
  const money=ada.items.filter(i=>i.task==='deposit_in');
  assert.deepEqual(money.map(i=>[i.label,i.days]),[['Customer payment of 2026-12-23 for order 1009-41',[['2026-12-24',100,1]]],
    ['Customer payment of 2026-12-26',[['2026-12-28',100,1]]],['Customer payment of 2026-12-26',[['2026-12-29',90,1]]]]);
  assert.deepEqual(money.map(i=>i.line),['deposit_in|pb1','deposit_in|pb2','deposit_in|pb2'],'the key is the record, not its words');
  // CRM: every workday, not on a vacation day, not on Sunday, and today only when it is done
  assert.deepEqual(cam.items.filter(i=>i.task==='crm').map(i=>[i.label.slice(5),i.days[0][1]]),[...['14','15','16','17','18','19','21','22'].map(d=>['12-'+d,0]),['12-23',0],['12-24',100],['12-25',0],['12-28',0],['12-29',100]]);
  assert.deepEqual(ben.items.filter(i=>i.task==='wire_final').map(i=>i.days[0].slice(0,2)),[['2026-12-24',100],['2026-12-28',0]]);
  // mistakes: the person who validated it, only answered invoices, never the days before
  assert.deepEqual(ben.bad.map(b=>b.kind).sort(),['bill_reopened','check_failed','ticket_reopened']); const opened=ben.bad.find(b=>b.kind==='bill_reopened'); assert.ok(opened.bill && opened.key!=='bill '+opened.bill,'the bill itself opens, not the line of the log');
  assert.deepEqual(ada.bad,[{date:'2026-12-24',kind:'invoice_reopened',label:'Invoice INV 7'}]);
  assert.deepEqual(facts.events.map(e=>[e.event,e.answer]),[['71','ours'],['72','undecided']]);
  assert.deepEqual(cam.ratings,[{date:'2026-12-24',points:5,note:'private words',version:2,was:[{points:10,note:'first',at:'2026-12-24T15:00:00Z'}]}]);
  assert.deepEqual(facts.watched,{orders:1,hidden:1});
  // A ticket that was late long before the rules is late on the first day: no new days for it. Nobody changed it until the Hub wrote its owner down on the 15th.
  const old=(moved)=>{ const w=world(); w.tickets.push({id:'t9',ticket_number:'T-9',priority:'high',created_at:et('2026-11-02','10:00'),title:'Old'});
    w.ticket_grade_states_22.push({seq:9,ticket:'t9',recorded:et('2026-12-15','14:57'),owner_id:BEN,due:'2026-12-01',phase:'open'});
    if(moved) w.audit_log.push({id:9,table_name:'tickets',action:'update',record_id:'t9',changed_by:BOSS,created_at:et('2026-12-14','12:00'),old_values:{assigned_to:ADA},new_values:{assigned_to:BEN}});
    return qualityFacts(database(w),people,rows,now).then(f=>f.people[BEN].tickets.flatMap(([d,,l])=>l.filter(t=>t.ticket==='T-9').map(t=>[d.slice(5),t.score,t.late]))); };
  assert.deepEqual((await old()).slice(0,3),[['12-14',65,1],['12-15',45,2],['12-16',0,3]]);
  assert.equal((await old(true))[0][0],'12-15','somebody changed it before: only what was seen counts');
  // Load dates before the Hub wrote them down come from its own warnings.
  assert.deepEqual(withWarnings([{at:500,value:'2026-12-22 09:00'}],[{first_seen_at:new Date(300).toISOString(),scheduled:'2026-12-20 08:00:00'},{first_seen_at:new Date(100).toISOString(),scheduled:'2026-12-18 08:00:00'},
    {first_seen_at:new Date(200).toISOString(),scheduled:'2026-12-18 08:00'},{first_seen_at:new Date(900).toISOString(),scheduled:'2026-12-01 08:00'},{first_seen_at:new Date(50).toISOString(),scheduled:null}]),
    [{at:100,value:'2026-12-18 08:00'},{at:300,value:'2026-12-20 08:00'},{at:500,value:'2026-12-22 09:00'}]);
  // An order at Shipped without a clear warehouse time (it was reopened): the Hub uses the moment it saw it, and never calls it "not marked".
  const at=(day,clock,value)=>({at:Date.parse(et(day,clock)),value});
  const shipDay=[{task:'ship_day',history:[{version:0,effective:'2026-12-23',rule:{...base,name:'Marked Shipped',starts:'loading',done:'shipped',dayEnd:true,people:share([ADA,100])}}]}];
  const order=(stage,load)=>taskItems(shipDay,{orders:[buildOrder('5',{load:[load],stage,ship:[at('2026-12-23','09:00','')]},null,'1009-5',null)],money:[],bills:[]},[],now).map(i=>i.scores);
  const loaded=at('2026-12-23','09:00','2026-12-24');
  assert.deepEqual(order([at('2026-12-23','09:00','preload'),at('2026-12-24','16:00','shipped')],loaded),[[['2026-12-24',100]]],'seen on the loading day');
  assert.ok(order([at('2026-12-23','09:00','preload'),at('2026-12-26','09:00','shipped')],loaded)[0][0][1]<100,'seen two days later');
  assert.deepEqual(order([at('2026-12-23','09:00','shipped')],at('2026-12-23','09:00','2026-12-18')),[],'already shipped at the first look: nobody is graded');
  assert.ok(order([at('2026-12-23','09:00','preload')],loaded)[0].length>1,'never marked: it counts every workday');
  // The Hub's own warnings know older load dates. That does not tell when somebody pressed Shipped.
  const look=et('2026-12-23','09:00'), gone=(load,facts={},rule={name:'Shipped',starts:'loading',done:'shipped',dayEnd:true})=>taskItems([{task:'x',history:[{version:0,effective:'2026-12-14',rule:{...base,...rule,people:share([ADA,100])}}]}],
    {orders:[buildOrder('6',{load,stage:[{at:Date.parse(look),value:'shipped'}],...facts},null,'1009-6',null)],money:[],bills:[]},[],now);
  const early=[at('2026-12-14','08:00','2026-12-15 09:00')];
  assert.deepEqual(gone(early),[],'shipped before the first look: nobody knows when');
  assert.deepEqual(gone(early,{},{name:'Pending',starts:'load_date',done:'left_pending',hours:8}),[]);
  assert.deepEqual(gone(early,{},{name:'In process',starts:'load_date',done:'in_process',hours:12}),[]);
  const papers={name:'Papers',starts:'shipped',done:'invoice_docs',hours:48};
  assert.deepEqual(gone(undefined,{},papers),[],'an old order without any date is not "shipped now"');
  assert.deepEqual(gone(undefined,{shipday:[{at:Date.parse(look),value:'2026-06-10'}]},papers),[]);
  assert.equal(gone(undefined,{shipday:[{at:Date.parse(look),value:'2026-12-21'}]},papers).length,1,'the shipping day is known: the papers count');
  // A wrong date in the past, put right the same day, is no miss. Left until the next day it is one.
  const wrong=(day,clock)=>gone([at('2026-12-14','08:00','2026-12-20 09:00'),at('2026-12-15','13:15','2026-12-01 09:00'),at(day,clock,'2026-12-17 09:00')],{ship:[at(day,clock,et('2026-12-17','15:00'))]}).map(i=>i.scores.every(([,s])=>s===100));
  assert.deepEqual(wrong('2026-12-15','13:30'),[true]); assert.deepEqual(wrong('2026-12-16','10:00'),[false,true]);
  // Reopened for a correction, or an invoice made again: what was on time stays on time.
  const again=buildOrder('5',{load:[loaded],stage:[at('2026-12-23','09:00','preload'),at('2026-12-24','16:00','shipped'),at('2026-12-28','09:00','preload'),at('2026-12-29','09:00','shipped')],
    ship:[at('2026-12-23','09:00',''),at('2026-12-24','16:00',et('2026-12-24','15:50')),at('2026-12-28','09:00','')]},null,'1009-5',null);
  assert.deepEqual([again.shipped,again.sent,again.unseen,again.back.shipped],[Date.parse(et('2026-12-24','15:50')),Date.parse(et('2026-12-29','09:00')),['left'],[[Date.parse(et('2026-12-28','09:00')),Date.parse(et('2026-12-29','09:00'))]]]);
  assert.deepEqual(taskItems(shipDay,{orders:[again],money:[],bills:[]},[],now).map(i=>i.scores),[[['2026-12-24',100]]]);
  const remade=world(); remade.accounting_invoices[0]={...remade.accounting_invoices[0],created_at:et('2026-12-28','09:00')};
  const paperDays=async w=>(await qualityFacts(database(w),people,rows,now)).people[ADA].items.find(i=>i.task==='invoice_docs').days.length, lateInvoice=await paperDays(remade);
  remade.accounting_invoices.push({id:'i0',release_number:'1009-41',record_status:'void',created_at:et('2026-12-22','09:00')}); assert.ok(await paperDays(remade)<lateInvoice,'the cancelled first invoice was in time');
  // Lines the bank has not settled, and second copies, are no money that arrived.
  const bank=world(); bank.bank_transactions[0].pending=true; bank.bank_transactions[1].review_status='duplicate';
  assert.equal((await qualityFacts(database(bank),people,rows,now)).people[ADA].items.filter(i=>i.task==='deposit_in').length,0);
  // A validated bill that is opened again gets a new clock, and the first check stays on time.
  const checked=world(); checked.work_task_rules_32.push({id:5,task:'own_bills',version:1,effective:'2026-12-14',created_at:et('2026-12-23','09:00'),rule:{...base,name:'Check bills',starts:'bill_in',done:'bill_validated',hours:24,people:share([BEN,100])}});
  checked.vendor_bills.push({id:'v9',record_status:'active',created_at:et('2026-12-22','09:00'),validation_status:'validated',validated_at:et('2026-12-29','13:00')});
  checked.hub_audit_log.push({id:20,at:et('2026-12-22','11:00'),actor_id:BEN,action:'bill_validated',entity_id:'v9'},{id:21,at:et('2026-12-28','11:00'),actor_id:ADA,action:'bill_validation_reopened',entity_id:'v9'},{id:22,at:et('2026-12-29','13:00'),actor_id:BEN,action:'bill_validated',entity_id:'v9'});
  const billDays=async w=>(await qualityFacts(database(w),people,rows,now)).people[BEN].items.filter(i=>i.task==='own_bills').map(i=>i.days.map(d=>d.slice(0,2)));
  assert.deepEqual(await billDays(checked),[[['2026-12-22',100]],[['2026-12-29',96]]]);
  checked.vendor_bills[0]={...checked.vendor_bills[0],validation_status:'pending'}; checked.hub_audit_log.pop(); assert.deepEqual(await billDays(checked),[[['2026-12-22',100]],[['2026-12-29',92]]]);
  // Vacation: nobody there, so no late hour. Finished on time on a day off: the credit still counts.
  const off=people.map(p=>p.id===ADA ? {...p,calendar:{off:{},vacation:{'2026-12-24':true,'2026-12-25':true}}} : p), solo=world();
  solo.work_task_rules_32[0].rule={...solo.work_task_rules_32[0].rule,people:share([ADA,100])};
  const oneDoc=(await qualityFacts(database(solo),off,rows,now)).people[ADA].items.find(i=>i.task==='invoice_docs');
  assert.deepEqual([oneDoc.due,oneDoc.days],[Date.parse(et('2026-12-26','08:30')),[['2026-12-26',88,1]]],'due on a vacation day: the same hour of the first day back');
  solo.work_delivery_24[0].first_yes=et('2026-12-24','10:00'); assert.deepEqual((await qualityFacts(database(solo),off,rows,now)).people[ADA].items.find(i=>i.task==='invoice_docs').days,[['2026-12-24',100,1]]);
  // A task that counts Sundays keeps its Sunday results.
  const sundays=world(); sundays.work_task_rules_32[0].rule={...sundays.work_task_rules_32[0].rule,sunday:true}; sundays.work_delivery_24[0].first_yes=et('2026-12-28','10:00');
  assert.ok((await qualityFacts(database(sundays),people,rows,now)).people[ADA].items.find(i=>i.task==='invoice_docs').days.some(d=>d[0]==='2026-12-27'));
  // A wire belongs to its planned day and its own number. The day of the signature moves nothing.
  const wires=async (list,log=[],when=now,team=people)=>{ const w=world(); w.wire_packages=list; w.hub_audit_log.push(...log); const f=await qualityFacts(database(w),team,rows,when);
    return {score:f.people[BEN].items.filter(i=>i.task==='wire_final').map(i=>[i.line.split('|')[1],i.days[0][0].slice(2),i.days[0][1]]),open:f.open.filter(i=>i.task==='wire_final').map(i=>[i.label,i.late,i.url])}; };
  const january=Date.parse('2027-01-02T20:00:00Z'), signed=(day,clock)=>({signoff2_at:et(day,clock)});
  assert.deepEqual(await wires([wire('w3',9,'2026-12-31',signed('2027-01-02','09:00'))],[],january),{score:[['ww3','26-12-31',0]],open:[]},'approved in January, planned for December: a December miss');
  assert.deepEqual(await wires([wire('w4',10,'2026-12-28'),wire('w5',11,'2026-12-28'),wire('w6',12,'2026-12-29')]),{score:[['ww4','26-12-28',0],['ww5','26-12-28',0]],open:[['Wire WP-0010',true,'/?wire=w4'],['Wire WP-0011',true,'/?wire=w5'],['Wire WP-0012',false,'/?wire=w6']]},'nobody signed: a miss for each wire, and today is still open');
  assert.deepEqual((await wires([wire('w7',13,'2026-12-24',{cancelled_at:et('2026-12-23','12:00')}),wire('w8',14,'2026-12-24',{reversed_at:et('2026-12-28','12:00')}),wire('w9',15,'2026-12-24',{after_the_fact:true}),wire('wa',16,'2026-12-24',{signoff1_at:null}),
    wire('wb',17,'2026-12-24',{signoff1_at:et('2026-12-26','09:00')}),wire('wc',18,null),wire('wd',19,'2026-12-12',{created_at:et('2026-12-10','09:00'),signoff1_at:et('2026-12-10','10:00')})])).score,[],'stopped, written down later, or never ready for the final approval in time');
  const moved=(at,from,to,action='wire_date_changed')=>({id:'m'+at,at,entity_id:'we',action,details:action==='wire_date_changed' ? {from,to} : {changes:{wire_date:{from,to}}}});
  const day=(planned,extra,...log)=>wires([wire('we',20,planned,extra)],log).then(r=>r.score.map(s=>s.slice(1)));
  assert.deepEqual(await day('2026-12-28',signed('2026-12-28','15:00'),moved(et('2026-12-24','10:00'),'2026-12-24','2026-12-28')),[['26-12-28',100]],'moved before the day was over');
  assert.deepEqual(await day('2026-12-28',signed('2026-12-28','15:00'),moved(et('2026-12-26','10:00'),'2026-12-24','2026-12-28','wire_package_updated')),[['26-12-24',0]],'moved after it was over: the miss stays');
  assert.deepEqual(await day('2026-12-28',signed('2026-12-24','15:00'),moved(et('2026-12-26','10:00'),'2026-12-24','2026-12-28')),[['26-12-24',100]],'approved in time, moved later');
  assert.deepEqual(await day('2026-12-28',signed('2026-12-28','15:00'),moved(et('2026-12-23','10:00'),null,'2026-12-28'),{...moved(et('2026-12-23','11:00')),id:'mx',details:{changes:{memo:{}}},action:'wire_package_updated'}),[['26-12-28',100]],'the first date was typed later');
  assert.deepEqual(await wires([wire('w3',9,'2026-12-28')],[],now,people.map(p=>p.id===BEN ? {...p,calendar:{off:{},vacation:{'2026-12-28':true}}} : p)).then(r=>r.score),[],'nobody was there that day');
  assert.equal(wireDay(wire('w',1,'2026-12-24'),[]),'2026-12-24');
  assert.deepEqual([await day('2026-12-24',signed('2026-12-25','00:00')),await day('2026-12-24',{signoff2_at:'2026-12-25T04:59:59.999Z'}),await day('2026-12-24',signed('2026-12-24','00:00'))],[[['26-12-24',0]],[['26-12-24',100]],[['26-12-24',100]]],'midnight itself is the next day');
  const longAgo={created_at:et('2026-09-01','09:00'),signoff1_at:et('2026-09-02','09:00')};
  assert.deepEqual([await day('2026-12-24',{...longAgo,...signed('2026-12-24','15:00')}),await day('2026-12-24',longAgo)],[[['26-12-24',100]],[['26-12-24',0]]],'entered long before the day it is planned for');
  assert.deepEqual(await day('2026-12-24',{...longAgo,...signed('2026-12-24','15:00')},moved(et('2026-10-20','10:00'),'2026-10-15','2026-12-24')),[],'its own day had passed in October: that miss is from before the rules');
  // Client documents: an empty box is a miss only when the Hub saw the box.
  const box=async (row,{looks=[],others=[],ended=false}={})=>{ const w=world(), own=w.work_delivery_24[0]; w.work_delivery_24=(row ? [{...own,first_yes:null,...row}] : []).concat(others); w.work_order_looks_32=looks.map(seen_at=>({seen_at}));
    if(ended) w.work_order_facts_32.push({order_id:41,fact:'ended',seen_at:et('2026-12-29','10:00'),value:'1'}); const db=database(w), mine=i=>i.task==='invoice_docs' && i.label.includes('1009-41');
    return [(await qualityFacts(db,people,rows,now)).people[ADA].items.filter(mine).map(i=>i.days.map(d=>d[1]).at(-1)),(await openWork(db,people,rows,now)).open.filter(mine).length]; };
  const lastSeen=et('2026-12-29','14:45'), later=[et('2026-12-29','14:30'),et('2026-12-29','15:00')], other={order_id:55,shipped_at:et('2026-12-28','09:00'),first_yes:null,seen_at:lastSeen,doc_state:'pending',doc_value:null,invalidated:false};
  const miss=[[0],1], none=[[],0];
  assert.deepEqual(await box({doc_state:'overdue',doc_value:null}),miss); assert.deepEqual(await box({doc_state:'review',doc_value:'no'}),miss,'it says No');
  assert.deepEqual([await box(null),await box({doc_state:'review',doc_value:null}),await box({doc_state:null,doc_value:null}),await box({doc_state:'unverified',doc_value:null})],[none,none,none,none],'no record, a box the Warehouse does not send, or no answer to rely on');
  // What another order shows, today or days ago, is no proof for this one. First the real observation of an order without a shipping history, from a Warehouse that does not send the box.
  const {deliveryFacts24}=require('../src/lib/order-delivery-24'), blind=deliveryFacts24({id:41,status:'shipped',shipped_date:'2026-12-23'},{capabilities:{requirement_columns:[]},post_loading_documentation:{}},[],now).client_docs;
  assert.deepEqual([blind.state,blind.value],['unverified',null]); const same={doc_state:blind.state,doc_value:blind.value}, newest=[lastSeen];
  for(const others of [[],[other],[{...other,shipped_at:et('2026-12-24','09:00'),seen_at:et('2026-12-25','09:00')}],[{...other,doc_state:'overdue'}]]) { assert.deepEqual(await box(same,{others,looks:newest}),none); assert.deepEqual(await box(same,{others}),none); assert.deepEqual(await box(null,{others}),none); }
  assert.deepEqual(await box({doc_state:'unverified',doc_value:'no'},{looks:newest}),miss,'the hour is not sure, but this box says No');
  assert.deepEqual(await box({doc_state:'overdue',doc_value:null},{looks:later}),none,'the last look missed this record'); assert.deepEqual(await box({doc_state:'overdue',doc_value:null},{looks:[lastSeen]}),miss);
  assert.deepEqual(await box({doc_state:'overdue',doc_value:null},{ended:true}),none,'the order left the list');
  assert.deepEqual([(await box({doc_state:'late',doc_value:'yes',first_yes:et('2026-12-26','14:30')},{looks:later}))[0].length,(await box({doc_state:'na',doc_value:'na'},{looks:later}))[0].length],[1,1],'done stays done');
  assert.equal(papersSeen(null,null),false);
  // The Warehouse did not answer: a task on Warehouse work calls nobody late. With an answer it does.
  const scans=world(); scans.work_task_rules_32.push({id:6,task:'own_scans',version:1,effective:'2026-12-14',rule:{...base,name:'Scan the yard',starts:'workday',done:'work',kinds:['scan_in'],people:share([BEN,100])}});
  const scanDays=async (more,blind)=>(await qualityFacts(database(scans),people,[...rows,...more],now,blind)).people[BEN].items.filter(i=>i.task==='own_scans').map(i=>i.days[0].slice(0,2)), seen=[{person:BEN,date:'2026-12-22',kind:'scan_in',n:4}];
  assert.deepEqual(await scanDays(seen,new Set([BEN])),[['2026-12-22',100]]); assert.equal((await scanDays(seen)).length,13);
  assert.equal((await qualityFacts(database(world()),people,rows,now,new Set([CAM]))).people[CAM].items.filter(i=>i.task==='crm').length,13,'CRM work is Hub work: it needs no Warehouse');
  console.log('PASS facts from tickets, orders, documents, money, calendar work, wires, mistakes and ratings');

  assert.equal(await qualityFacts(database(world()),people,rows,Date.parse('2026-12-13T20:00:00Z')),null,'nothing before the first day');
  const {work_task_rules_32,...before}=world();
  assert.equal(await qualityFacts(database(before),people,rows,now),null,'before the tables exist the grade stays as it was');
  await assert.rejects(qualityFacts(database(world(),{fail:['bank_transactions']}),people,rows,now),'an unreadable record is never a miss');

  // only the owner gets the older grade, the notes, the rules and the reopened list
  const summary={session_supervisor_summary_30:()=>({data:people}),work_grade_days_31:()=>({order(){return this},range:()=>({data:rows.filter(r=>r.date<='2026-12-14').map(r=>({...r,day:r.date}))})})};
  const Real=Date; global.Date=class extends Real{constructor(...a){super(...(a.length?a:[now]))} static now(){return now}};
  try {
    const db=database({...world(),users:world().users.map(u=>u.id===CAM?{...u,reports_to:BEN}:u)},{rpc:summary});
    const quiet=async()=>{throw Error('no feed')};
    const mine=await workDays(db,{id:BEN,role:'admin'},{},quiet);
    assert.ok(!('quality' in mine) && !/private words/.test(JSON.stringify(mine)),'a manager is sent nothing of the older grade');
    const all=await workDays(db,{id:BOSS,role:'super_admin'},{},quiet);
    assert.equal(all.quality.tasks.length,14); assert.ok(/private words/.test(JSON.stringify(all)));
    // another super admin neither: the grades are for the owner alone
    const second=await workDays(database({...world(),hub_owner:[{person_id:CAM}]},{rpc:summary}),{id:BOSS,role:'super_admin'},{},quiet);
    assert.ok(!('quality' in second) && second.scope.length && !/private words/.test(JSON.stringify(second)));
    const broken=await workDays(database(world(),{rpc:summary,fail:['tickets']}),{id:BOSS,role:'super_admin'},{},quiet);
    assert.equal(broken.qualityFailed,true); assert.ok(!broken.quality && broken.scope.length);
  } finally { global.Date=Real; }
  // The long records are read once in 5 minutes on the live Hub. A failed read is tried again at once.
  let reads=0; const get=async()=>{ reads++; if(reads===1) throw Error('down'); return reads; };
  await assert.rejects(once('a',get,'production')); await new Promise(r=>setTimeout(r)); assert.equal(await once('a',get,'production'),2); assert.equal(await once('a',get,'production'),2); assert.equal(await once('a',get,''),3,'a test always reads');
  const clock=Date.now; Date.now=()=>clock()+301000; assert.equal(await once('a',get,'production'),4); Date.now=clock;
  console.log('PASS scope, missing tables and unreadable records');

  // saving
  const db=database(world()), T=db.tables;
  const list=await readTasks(db), docsRule=list.find(t=>t.task==='invoice_docs');
  const change={task:'invoice_docs',version:1,rule:{...docsRule.rule,people:share([ADA,60],[BEN,40])}};
  let r=await saveTask(db,BOSS,change);
  assert.equal(r.status,200); assert.equal(T.work_task_rules_32.length,2); assert.equal(T.work_task_rules_32[0].rule.people[0].share,70,'the old line stays');
  assert.equal(r.tasks.find(t=>t.task==='invoice_docs').history.length,3);
  assert.equal((await saveTask(db,BOSS,change)).status,409,'a second window');
  for(const [from,status] of [['2026-12-13',400],['2026-12-30',400],['x',400]]) assert.equal((await saveTask(db,BOSS,{...change,version:2,from},now)).status,status,from);
  r=await saveTask(db,BOSS,{...change,version:2,from:'2026-12-14'},now); assert.equal(r.status,200); assert.equal(T.work_task_rules_32.at(-1).effective,'2026-12-14','the owner can let it count from the first day');
  r=await saveTask(db,BOSS,{task:null,rule:{...docsRule.rule,name:'Call the port'}}); assert.equal(r.task,'own_call_the_port');
  assert.equal((await saveTask(db,BOSS,{task:'nothing',version:0,rule:docsRule.rule})).status,404);
  assert.equal((await saveTask(db,BOSS,{task:'crm',version:0,rule:{...docsRule.rule,people:share([id(7),100])}})).status,400);
  const rate=x=>saveRating(db,BOSS,{member:ADA,day:'2026-12-28',points:-10,note:' late \n again ',version:0,...x},now);
  assert.deepEqual((await rate({})).rating,{date:'2026-12-28',points:-10,note:'late again',version:1});
  for(const [x,status] of [[{},409],[{day:'2026-12-13'},400],[{day:'2026-12-30'},400],[{points:7},400],[{points:-30},400],[{points:30},400],[{points:2.5},400],[{points:'5'},400],[{points:undefined},400],[{member:'x'},400],[{member:id(7)},400],[{note:'x'.repeat(501)},400]]) assert.equal((await rate(x)).status,status,JSON.stringify(x));
  assert.equal((await rate({version:1,points:0})).status,200); assert.equal(T.work_day_ratings_32.length,4,'a change is a new line');
  for(const [n,points] of [-25,-20,-15,-10,-5,5,10,15,20,25].entries()) assert.equal((await rate({day:'2026-12-22',points,version:n})).status,200,'score '+points);
  assert.equal((await saveAnswer(db,BOSS,{event:'72',answer:'ours',version:0})).status,200); assert.equal(T.work_mistakes_32.at(-1).person,ADA);
  assert.equal((await saveAnswer(db,BOSS,{event:'72',answer:'changed',version:1})).status,200);
  for(const [x,status] of [[{event:'73',answer:'ours'},404],[{event:'999',answer:'ours'},404],[{event:'72',answer:'ours',version:0},409],[{event:72,answer:'ours'},400],[{event:'72',answer:'maybe'},400]]) assert.equal((await saveAnswer(db,BOSS,x)).status,status,JSON.stringify(x));
  console.log('PASS saving tasks, ratings and answers: every change is a new line, two windows cannot overwrite each other');

  // the door: no sign-in, a manager, the owner
  let who={error:'Sign in first',status:401}; const load=Module._load;
  Module._load=function(name,...rest) { return name.endsWith('route-guards') ? {requireSignedIn:async()=>who} : load.call(this,name,...rest); };
  const {POST}=require('../src/app/api/work-tasks/route'); Module._load=load;
  const post=(body,raw)=>POST({text:async()=>raw??JSON.stringify(body)}).then(x=>x.status), lines=T.work_day_ratings_32.length;
  const body={action:'rating',member:BEN,day:'2026-12-23',points:5,note:'',version:0};
  assert.equal(await post(body),401); who={userId:BEN,role:'admin',db}; assert.equal(await post(body),403);
  who={userId:null,role:'super_admin',db}; assert.equal(await post(body),403); assert.equal(T.work_day_ratings_32.length,lines,'nothing saved');
  T.hub_owner=[{person_id:CAM}]; who={userId:BOSS,role:'super_admin',db}; assert.equal(await post(body),403,'a super admin who is not the owner'); assert.equal(T.work_day_ratings_32.length,lines);
  delete T.hub_owner; assert.equal(await post(body),503,'without the owner list nobody can save'); T.hub_owner=[{person_id:BOSS}];
  assert.equal(await post({action:'toString'}),400); assert.equal(await post(null,'{'),400); assert.equal(await post(null,'x'.repeat(200001)),413); assert.equal(await post(body),200);
  console.log('PASS only the owner can save');
})().catch(error=>{ console.error(error); process.exit(1); });

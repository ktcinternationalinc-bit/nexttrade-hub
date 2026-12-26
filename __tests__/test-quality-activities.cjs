const assert=require('node:assert/strict');
require('sucrase/register');
const {database,world,people,rows,now,et,ADA,BEN,CAM}=require('./test-work-quality-server-32.cjs');
const {ticketScore,qualityPeriod,qualityWeights,orderItems,resultDays,dayStart,withOkay}=require('../src/lib/work-quality');
const {qualityFacts,openWork,egyptItems}=require('../src/lib/work-quality-server');
const {responseScore,responseDays,responseFacts}=require('../src/lib/work-responses');
const {startingRules,checkRule,startsFor}=require('../src/lib/work-tasks');
const {alertSubject,taskPush}=require('../src/lib/phone-alerts');
const {buildCard}=require('../src/lib/work-cards');
const React=global.React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const Quality=require('../src/components/QualityGrade').default;
const mon='2026-12-28', tue='2026-12-29', ms=(d,h)=>Date.parse(et(d,h));
const blank={tickets:[],items:[],good:[],bad:[],ratings:[]};
const grade=(sample,from=mon,to=tue)=>qualityPeriod({...blank,...sample},from,to);
const ticket=(late,silent,closed)=>{
  const score=ticketScore({late,silent,updated:!silent});
  return [mon,withOkay([score]),[{ticket:'T',score,late,silent,closed}]];
};
assert.deepEqual(qualityWeights,{attendance:35,productivity:30,quality:35});
const early=grade({tickets:[ticket(0,0,true)]});
const slow=grade({tickets:[ticket(1,0,true)]});
const neglected=grade({tickets:[ticket(1,3,false)]});
assert.equal(early.deadline,100);
assert.equal(slow.deadline,50);
assert.equal(neglected.deadline,0);
assert.ok(early.score>slow.score && slow.score>neglected.score);
assert.ok(grade({tickets:[ticket(0,0,true)],bad:[{date:tue,kind:'ticket_reopened'}]}).score<early.score);
assert.equal(grade({tickets:[ticket(1,3,false)]},tue).score,null);
const rules=startingRules({bank_match:ADA,egypt_bank_match:CAM,egypt_check:CAM,egypt_sale:CAM,egypt_treasury:CAM});
for(const task of [rules.egypt_sales_review,rules.egypt_treasury_review]) {
  assert.equal(task.on,false);
  assert.equal(task.people[0].id,CAM);
  assert.equal(checkRule({...task,on:true}).rule.done,'pressed');
}
assert.equal(rules.deposit_answer.people[0].id,ADA);
assert.equal(rules.egypt_receipt.people[0].id,CAM);
assert.ok(checkRule({...rules.egypt_receipt,list:'us'}).error);
assert.ok(!startsFor('egypt').includes('money_in') && !startsFor('us').includes('egypt_due'));
const deposit=checkRule({...rules.deposit_answer,hours:10,dayEnd:true}).rule;
assert.equal(deposit.hours,0);
assert.equal(deposit.dayEnd,undefined);
assert.equal(orderItems({load:[{at:ms(mon,'08:00'),value:'2026-12-12'}]},deposit,now).length,0);
assert.equal(orderItems({load:[{at:ms(mon,'08:00'),value:tue+' 10:00'},{at:ms(tue,'07:00'),value:tue+' 15:00'}]},deposit,now).length,1);
for(const value of [tue,tue+' 08:00',tue+' 23:30']) {
  const first=ms(mon,'08:00');
  const check=at=>orderItems({load:[{at:first,value}],deposit:[{at:first,value:''},{at,value:'yes'}]},deposit,now)[0];
  const due=dayStart(tue);
  assert.equal(check(due-1).due,due);
  assert.equal(resultDays({...check(due-1),now})[0][1],100);
  assert.ok(resultDays({...check(due),now})[0][1]<100);
  assert.ok(resultDays({...check(due+3600000),now})[0][1]<100);
}
const works=(id,day)=>day!=='2026-12-27' && day!==mon;
assert.equal(responseDays(ADA,ms('2026-12-26','16:55'),ms(tue,'09:10'),now,works).at(-1).minutes,15);
assert.equal(responseScore(15),100);
assert.equal(responseScore(60),85);
assert.equal(responseScore(60,true),null);
assert.equal(responseScore(480),0);
for(let i=16;i<=480;i++) assert.ok(responseScore(i)<responseScore(i-1));
// Conversations before 28 December 2026: opening is enough, between two people only. The later rule: test-message-answers.cjs.
const old='2026-12-21';
const line=(id,person_id,h,kind='text')=>({id,person_id,chat_id:'chat',at:et(old,h),kind,body:'PRIVATE'});
const lines=[line(1,BEN,'09:00'),line(2,BEN,'09:05'),line(3,ADA,'11:00'),line(4,BEN,'12:00','closed')];
const members=[{chat_id:'chat',person_id:ADA,read_line_id:2},{chat_id:'chat',person_id:BEN,read_line_id:3}];
const mark={id:5,kind:'chat_opened',subject:'CHAT:chat',person_id:ADA,from_line:'0',line:'2',at:et(old,'09:10')};
const ticketHistory={number:'1',history:[{phase:'open',owner:ADA,at:ms(mon,'08:00')}],actions:[{person:BEN,at:ms(mon,'09:01')},{person:ADA,at:ms(mon,'10:30')}]};
const ctx={now,works:()=>true,counts:()=>true,items:[],tickets:new Map([['x',ticketHistory]])};
const ring={id:6,subject:'TKT:x',person_id:ADA,kind:'rang',at:et(mon,'09:00'),delivered:'1',what:'ticket_assigned'};
const received=e=>({...e,kind:'opened',id:100+e.id,rang:e.id});
const repeat={...ring,id:7,at:et(mon,'09:20')}, other={...ring,person_id:BEN,id:8};
const eventRows=[mark,ring,received(ring),repeat,received(repeat),other,received(other)];
const run=(events=eventRows,extra={},env={})=>responseFacts({lines,members,events,...extra},{...ctx,...env});
const wire={...ring,id:60,what:'wire_sign_1',subject:'WIRE:w'};
// Everybody in this file who can get a message or a question. Ada and Cam are owners here.
const users=[{id:ADA,role:'super_admin',active:true,created_at:et('2026-01-05','09:00')},{id:CAM,role:'super_admin',active:true,created_at:et('2026-01-05','09:00')},
  {id:BEN,role:'team',active:true,created_at:et('2026-01-05','09:00')}];
const ask={id:17,asked_by:BEN,asked_at:et(mon,'08:30')};
const response=run(undefined,{users,asks:[{...ask,answered_by:ADA,answered_at:et(mon,'10:30')}]}).get(ADA);
for(const what of ['wire_sign_1','wire_sign_2']){
  const e={...wire,what};
  for(const record of [{id:'w'},{id:'w',signoff1_by:ADA,signoff1_at:et(tue,'10:30'),planned_send_date:'2026-12-28'}]){
    assert.equal(run([e,received(e)],{lines:[],signatures:[record]}).size,0,'wire alert does not grade every recipient or override the send date');
  }
}
// No answer costs at least as much as a late one, whether an alert was opened or not. An owner's question runs for each owner except the one who asked.
const asked=(row,env)=>run([],{lines:[],users,asks:[{...ask,...row}]},env);
const silent=asked({}), last1=r=>r.at(-1);
assert.deepEqual([...silent.keys()].sort(),[ADA,CAM].sort(),'nobody but an owner can answer, so nobody else is timed');
for(const who of [ADA,CAM]) assert.deepEqual([last1(silent.get(who)).score,last1(silent.get(who)).pending],[0,true]);
for(const hour of ['09:10','12:00','16:30']){
  const late=asked({answered_by:ADA,answered_at:et(mon,hour)});
  assert.deepEqual([...late.keys()],[ADA],'an answer frees the other owner');
  assert.ok(last1(late.get(ADA)).score>last1(silent.get(ADA)).score,'answering at '+hour+' is better than silence');
}
assert.deepEqual([...asked({asked_by:CAM}).keys()],[ADA],'nobody waits for an answer of their own');
const shut=asked({closed_at:et(mon,'13:00')}).get(ADA);
assert.deepEqual(shut.map(r=>[r.date,r.minutes,r.pending]),[[mon,240,false]],'closed without an answer: the clock stops and the wait stays');
assert.ok(shut[0].score<85 && shut[0].label==='Draft question closed without an answer');
assert.equal(asked({closed_at:et(mon,'09:20')}).size,0,'closed within the hour: no loss and no credit');
assert.equal(asked({},{now:ms(mon,'09:50')}).size,0,'nothing is lost in the first work hour');
// A team message, with no alert and no open at all.
const note={id:'m1',posted_by:CAM,target_user:null,active:true,created_at:et(mon,'08:00')};
const told=(row={},acks=[],people=users)=>run([],{lines:[],users:people,messages:[{...note,...row}],acks:acks.map(([user_id,h])=>({announcement_id:'m1',user_id,acked_at:et(mon,h)}))});
assert.deepEqual([...told().keys()].sort(),[ADA,BEN].sort(),'everybody except the sender');
assert.deepEqual([last1(told().get(BEN)).score,last1(told().get(BEN)).pending,last1(told().get(BEN)).part],[0,true,'messages']);
assert.deepEqual([...told({target_user:BEN}).keys()],[BEN]);
for(const twice of [[[BEN,'11:00'],[BEN,'09:10']],[[BEN,'09:10'],[BEN,'11:00']]]) assert.deepEqual(told({target_user:BEN},twice).get(BEN).map(r=>[r.minutes,r.score]),[[10,100]],'the first acknowledgement counts');
assert.ok(last1(told({},[[BEN,'16:30']]).get(BEN)).score>last1(told().get(BEN)).score);
assert.deepEqual([...told({active:false},[[BEN,'12:00']]).keys()],[BEN],'taken off the screen: only a real acknowledgement stays');
const newcomer=users.map(u=>u.id===BEN?{...u,created_at:et(tue,'09:30')}:u);
assert.ok(!told({},[],newcomer).get(BEN)?.some(r=>r.date===mon),'a newcomer does not answer for a day before joining');
assert.deepEqual([...run([],{lines:[],users,messages:[note]},{counts:l=>l!=='team|m1|'+BEN}).keys()],[ADA],'taking a line off frees that person only');
// Opening a batch ends that turn even if the recipient never writes back.
const nextBatch=[...lines.slice(0,2),line(3,BEN,'10:00'),line(4,BEN,'10:02')];
const nextOpen={...mark,id:500,from_line:'2',line:'4',at:et(old,'10:30')};
assert.deepEqual(run([mark,nextOpen],{lines:nextBatch}).get(ADA).map(r=>r.minutes),[10,30]);
const waiting=run([mark],{lines:nextBatch}).get(ADA);
assert.equal(waiting.at(-1).pending,true);
assert.deepEqual([...new Set(waiting.map(r=>r.line))],['read|1','read|3']);
const separate=[1,2].map(id=>({...mark,id,kind:'chat_acked',line:id}));
assert.equal(run(separate,{lines:lines.slice(0,2)}).get(ADA).length,1,'one result even when two consecutive messages are acknowledged separately');
assert.deepEqual(response.map(r=>[r.label,r.minutes]),[['Message opened or acknowledged',10],['Draft question answered',90]]);
assert.ok(!run().has(BEN));
assert.equal(run([mark],{members:[...members,{chat_id:'chat',person_id:CAM}]}).size,0);
assert.equal(run([{...ring,delivered:0}],{lines:[]}).size,0);
assert.equal(run([ring],{lines:[]}).size,0,'a push service accepting a message is not proof of receipt');
assert.equal(run([{...ring,what:'ticket_late'},received(ring)],{lines:[]}).size,0);
assert.equal(run(undefined,{}, {counts:()=>false}).size,0);
const item={task:'orange',line:'orange|o1',start:ms(mon,'08:00'),done:ms(mon,'09:45'),rule:{people:[{id:ADA}]}};
const taskRing={...ring,subject:alertSubject(taskPush('task_late',item,'',0)),what:'task_started'};
for(const what of ['task_started','task_due_soon']){
  const future={...item,due:ms('2026-12-28','17:00'),done:null};
  const e={...taskRing,what};
  for(const task of [item,future,{...future,done:future.due}]){
    assert.equal(run([e,received(e)],{lines:[]},{items:[task]}).size,0,'no alert penalty before a deadline or after an on-time task');
  }
}
for(const what of ['ticket_assigned','ticket_reply']){
  const e={...ring,what};
  const onTime={...ticketHistory,actions:[{person:ADA,at:ms(tue,'10:00')}]};
  assert.equal(run([e,received(e)],{lines:[]},{tickets:new Map([['x',onTime]])}).size,0,'next-workday ticket update uses only the ticket rules');
}
const last={...line(1,BEN,'09:00'),body:'thanks'};
const openedOnly=run([mark],{lines:[last]}).get(ADA);
assert.equal(openedOnly.length,1);
assert.equal(openedOnly[0].score,100,'no reply needed after reading');
const unread=members.map(m=>({...m,read_line_id:0}));
for(const who of [ADA,BEN]){
  const closed=run([],{members:unread,lines:[last,line(2,who,'09:10','closed')]}).get(ADA);
  assert.ok(closed.at(-1).pending && closed.at(-1).score===0,'closing by either party leaves unread work');
}
assert.equal(run([{...mark,kind:'chat_acked',line:1}],{lines:[last],members:unread}).get(ADA).length,1);
const pending=run([],{lines:[last],members:unread}).get(ADA);
assert.equal(pending.at(-1).pending,true);
assert.equal(pending.at(-1).score,0);
assert.equal(grade({responses:pending}).responses.length,1);
assert.equal(grade({responses:pending},old,old).responses[0].minutes,480);
assert.equal(grade({responses:pending}).score,null);
const lateOpen=run([{...mark,at:et(old,'11:00')}]).get(ADA);
const sample={tickets:[ticket(0,0,true)],responses:[...lateOpen,...response.filter(r=>r.part==='alerts')]};
const q=grade(sample,old);
assert.equal(q.shares.tickets,85);
assert.equal(q.shares.alerts,10);
assert.equal(q.shares.messages,5);
assert.equal(q.weight,100);
const person={idle:{missed:[],quiet:[],unread:[],scheduled:[]},days:[],id:ADA,name:'Member',scores:{quality:q.score},weights:qualityWeights,sample:{productivity:{n:0},quality:q},quality:sample,overall:q.score};
const html=renderToStaticMarkup(React.createElement(Quality,{p:person}));
for(const label of ['Draft question answered','Message opened or acknowledged','Work minutes','Closure deadlines','Messages · 5%']) assert.ok(html.includes(label),label);
assert.ok(!html.includes('PRIVATE'));
const card=buildCard(person,{days:[]},{period:{kind:'month',name:'December',from:'2026-12-14',to:'2026-12-31'}});
assert.ok(card.lowered.some(r=>r.area==='Messages'));
assert.ok(card.lowered.some(r=>r.area==='Alert updates'));
assert.ok(!JSON.stringify(card).includes('PRIVATE'));
const credit={id:'abc',amount:10,created_at:et('2026-12-23','09:00')};
const check={id:'def',created_at:et('2026-12-23','09:00'),due_date:mon,status:'pending'};
const records=egyptItems([credit,...[{amount:-1},{hidden:true},{deleted_at:'x'},{is_owner_deposit:true},{matched_invoice_id:'i'}].map(x=>({...credit,...x}))],
  [check,...[{status:'cancelled'},{replaced_by_id:'x'},{due_date:'2026-12-11'},{status:'deposited'},{created_at:et(tue,'09:00')}].map(x=>({...check,...x}))],[]);
assert.deepEqual([records.receipts.length,records.instruments.length],[1,1]);
(async()=>{
  const t=world();
  Object.assign(t.work_difficulty_versions[0].owners,{egypt_bank_match:CAM,egypt_check:CAM});
  Object.assign(t,{egypt_bank_transactions:[credit],checks:[check],hub_chat_lines:lines,hub_chat_members:members,hub_loop_events:[mark],
    preload_invoice_asks_1:[{...ask,answered_at:null,closed_at:null,note:'PRIVATE'}],announcements:[{...note,target_user:CAM,posted_by:ADA,body:'PRIVATE'}],announcement_acks:[]});
  const all=await qualityFacts(database(t),people,rows,now);
  const egypt=p=>p.items.filter(i=>i.task.startsWith('egypt_'));
  assert.equal(egypt(all.people[CAM]).length,2);
  assert.ok(egypt(all.people[CAM]).every(i=>i.days.at(-1)[1]<100));
  assert.ok(egypt(all.people[ADA]).length===0 && egypt(all.people[BEN]).length===0);
  assert.deepEqual(all.people[ADA].responses.map(r=>r.label),['Message opened or acknowledged']);
  assert.deepEqual([...new Set(all.people[CAM].responses.map(r=>r.label+(r.pending?' · waiting':'')))],['Team message acknowledged · waiting'],'read from the messages themselves, with no alert');
  assert.ok(Object.values(all.people).flatMap(p=>p.responses||[]).every(r=>!r.label.startsWith('Draft')),'no employee is timed for a question only an owner can answer');
  const owner=t.users.find(u=>u.role==='super_admin').id;
  const withOwner=await qualityFacts(database(t),[...people,{...people[0],id:owner}],rows,now);
  assert.ok(withOwner.people[owner].responses.some(r=>r.part==='alerts' && r.pending && r.score===0),'an owner is');
  assert.ok(!JSON.stringify(all).includes('PRIVATE'));
  const open=await openWork(database(t),people,rows,now);
  assert.equal(open.open.filter(i=>i.task.startsWith('egypt_') && i.late).length,2);
  const noData=await qualityFacts(database(t,{fail:['hub_chat_members']}),people,rows,now);
  assert.ok(noData.people[ADA].responseFailed && !noData.people[ADA].responses);
  credit.matched_at=et('2026-12-23','11:00');
  credit.matched_treasury_id='treasury';
  check.status='deposited';
  t.audit_log.push({id:30,table_name:'checks',record_id:'def',action:'update',previous:'pending',status:'deposited',created_at:et(mon,'09:00')});
  const completed=await qualityFacts(database(t),people,rows,now);
  assert.ok(egypt(completed.people[CAM]).length===2 && egypt(completed.people[CAM]).every(i=>i.days[0][1]===100));
  console.log('PASS quality activity scoring, timing, privacy, ownership, cards, screens and server reads');
})().catch(e=>{console.error(e);process.exitCode=1;});

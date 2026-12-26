// Answers to messages in the Quality grade (Max, 26 December 2026: "Answering messages on time. Part of quality algorithm", "Group messages
// must count as well. This should be worth more than 5% of quality"). Invented people and conversations only.
const assert=require('node:assert/strict');
require('sucrase/register');
const {database,world,people,rows,et,ADA,BEN,CAM}=require('./test-work-quality-server-32.cjs');
const {qualityPeriod,ticketScore,withOkay,qualityWeights,answersStart,answersShare,responseShares}=require('../src/lib/work-quality');
const {responseFacts,answerScore,responseScore,asksSomething,onlyThanks}=require('../src/lib/work-responses');
const {qualityFacts}=require('../src/lib/work-quality-server');
const {buildCard}=require('../src/lib/work-cards');
const React=global.React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const {default:Quality,QualityRules}=require('../src/components/QualityGrade');
const mon='2026-12-28', tue='2026-12-29', sat='2026-12-26';
const now=Date.parse(et(tue,'16:00'));
const DAN='dddddddd-0000-4000-8000-00000000000d';
let next=0;
const say=(who,h,extra={},day=mon)=>({id:++next,person_id:who,chat_id:'c',at:et(day,h),kind:'text',...extra});
const ack=(who,line,h,day=mon)=>({id:1000+(++next),kind:'chat_acked',subject:'CHAT:c',person_id:who,line:String(line),at:et(day,h)});
const open=(who,line,h,day=mon)=>({...ack(who,line,h,day),kind:'chat_opened',from_line:'0'});
const run=(members,lines,events=[],env={})=>responseFacts({lines,events,members:members.map(person_id=>({chat_id:'c',person_id,read_line_id:0}))},{now,works:()=>true,counts:()=>true,...env});
const last=(facts,who)=>facts.get(who)?.at(-1);
const results=(facts,who)=>[...new Map((facts.get(who)||[]).map(r=>[r.line,r])).values()].map(r=>[r.minutes,Math.round(r.score),r.pending]);

// 1. The score
assert.equal(answersStart,'2026-12-28');
for(const m of [0,1,30,60]) assert.equal(answerScore(m),100);
assert.equal(answerScore(60,true),null,'the first work hour costs nothing');
assert.equal(answerScore(270),50);
assert.equal(answerScore(480),0);
for(let m=61;m<=480;m++) { assert.ok(answerScore(m)<answerScore(m-1)); assert.equal(answerScore(m,true),answerScore(m),'waiting never costs less than a late answer'); }

// 2. Two people: a reply or Acknowledge counts, opening does not
{ const a=say(ADA,'09:00');
  assert.deepEqual(results(run([ADA,BEN],[a,say(BEN,'09:40')]),BEN),[[40,100,false]]);
  assert.deepEqual(results(run([ADA,BEN],[a],[ack(BEN,a.id,'13:30')]),BEN),[[270,50,false]]);
  const only=run([ADA,BEN],[a],[open(BEN,a.id,'09:05')]);
  assert.deepEqual([last(only,BEN).pending,last(only,BEN).score],[true,0],'opened but never answered');
  assert.ok(!only.has(ADA),'the sender is not timed'); }

// 3. A group: everyone it was sent to, each on their own
{ const a=say(ADA,'09:00');
  const g=run([ADA,BEN,CAM,DAN],[a,say(BEN,'09:30')],[ack(CAM,a.id,'11:00')]);
  assert.deepEqual(results(g,BEN),[[30,100,false]]);
  assert.deepEqual(results(g,CAM),[[120,86,false]]);
  assert.deepEqual([last(g,DAN).pending,last(g,DAN).score],[true,0],'one person’s answer does not answer for another');
  assert.ok(!g.has(ADA),'the answer to my own message needs none from me');
  assert.equal(new Set(['BEN','CAM','DAN'].map((n,i)=>last(g,[BEN,CAM,DAN][i]).line)).size,3,'the owner can take one person’s line off without freeing the others');
  assert.ok(!run([ADA,BEN,CAM,DAN],[a],[],{counts:l=>l!=='answer|'+a.id+'|'+DAN}).has(DAN)); }

// 4. Several messages in a row are one result, timed from the first; Acknowledge covers the ones before it, not the ones after it
{ const a=say(ADA,'09:00'), b=say(ADA,'09:20'), c=say(ADA,'12:00');
  assert.deepEqual(results(run([ADA,BEN],[a,b,say(BEN,'09:50')]),BEN),[[50,100,false]]);
  assert.deepEqual(results(run([ADA,BEN],[a,b],[ack(BEN,b.id,'09:30'),ack(BEN,a.id,'09:31')]),BEN),[[30,100,false]],'message boxes are acknowledged newest first');
  assert.deepEqual(results(run([ADA,BEN],[a,b,c],[ack(BEN,b.id,'09:30'),ack(BEN,c.id,'13:00')]),BEN),[[30,100,false],[60,100,false]]); }

// 5. A reply needs an answer only when it asks something, and only from the person it replied to
{ const a=say(ADA,'09:00');
  assert.ok(!run([ADA,BEN],[a,say(BEN,'09:10'),say(BEN,'09:12')]).has(ADA),'a reply in two lines asks nothing');
  const back=run([ADA,BEN,CAM],[a,say(BEN,'09:10',{asks:true}),say(ADA,'09:50')],[ack(CAM,a.id,'09:05')]);
  assert.deepEqual(results(back,ADA),[[40,100,false]]);
  assert.deepEqual(results(back,CAM),[[5,100,false]],'the answer to a question back asks nothing of the others');
  assert.deepEqual(results(run([ADA,BEN,CAM],[a,say(BEN,'09:10',{asks:true})],[ack(CAM,a.id,'09:05')]),CAM),[[5,100,false]],'a question back is not a question to the whole group');
  const fresh=run([ADA,BEN],[a,say(BEN,'09:10'),say(BEN,'12:00')]);
  assert.deepEqual([last(fresh,ADA).pending,last(fresh,ADA).minutes>60],[true,true],'hours later it is a new message');
  const acked=run([ADA,BEN],[a,say(BEN,'10:00')],[ack(BEN,a.id,'09:05')]);
  assert.ok(!acked.has(ADA),'Acknowledge first and the words later: still the reply'); }

// 6. A plain thank you needs no answer, and it is an answer itself
{ const a=say(ADA,'09:00');
  const t=run([ADA,BEN],[a,say(BEN,'09:30',{small:true}),say(ADA,'14:00',{small:true})]);
  assert.deepEqual(results(t,BEN),[[30,100,false]]);
  assert.ok(!t.has(ADA)); }

// 7. Closing: by the person who owes the answer = an answer; by somebody else = the clock stops and earns nothing
{ const a=say(ADA,'09:00');
  assert.deepEqual(results(run([ADA,BEN],[a,say(BEN,'09:30',{kind:'closed'})]),BEN),[[30,100,false]]);
  const shut=run([ADA,BEN,CAM],[a,say(ADA,'13:30',{kind:'closed'})]);
  assert.deepEqual(results(shut,BEN),[[270,50,false]]);
  assert.equal(last(shut,CAM).label,'Conversation closed without an answer');
  assert.ok(!run([ADA,BEN],[a,say(ADA,'09:30',{kind:'closed'})]).has(BEN),'closed within the hour: no loss and no credit');
  assert.deepEqual(results(run([ADA,BEN],[a,say(ADA,'09:30',{kind:'closed'}),say(ADA,'10:00',{kind:'reopened'}),say(ADA,'10:00'),say(BEN,'10:20')]),BEN),[[20,100,false]],'opened again: a new clock'); }

// 8. Agreements: yes and no are answers, asked of everybody, even when it is written as a reply
{ const a=say(ADA,'09:00',{agreement_id:'g',small:true});
  const g=run([ADA,BEN,CAM,DAN],[a,say(BEN,'09:10',{kind:'agreed',agreement_id:'g'}),say(CAM,'11:00',{kind:'not_agreed',agreement_id:'g'})]);
  assert.deepEqual([results(g,BEN)[0],results(g,CAM)[0],last(g,DAN).pending],[[10,100,false],[120,86,false],true]);
  assert.ok(!g.has(ADA),'a yes needs no answer'); }

// 9. The clock: 9 to 5 on that person's workdays only
{ const a=say(ADA,'16:30');
  assert.deepEqual(results(run([ADA,BEN],[a,say(BEN,'09:30',{},tue)]),BEN),[[60,100,false]]);
  assert.deepEqual(results(run([ADA,BEN],[say(ADA,'22:00'),say(BEN,'09:45',{},tue)]),BEN),[[45,100,false]]);
  assert.ok(!run([ADA,BEN],[a],[],{works:()=>false}).has(BEN),'on vacation nothing is counted'); }

// 10. Nothing sent before Monday 28 December is counted by the new rule, and the old one no longer touches what comes after
{ const a=say(ADA,'09:00',{},sat);
  assert.ok(!run([ADA,BEN,CAM],[a]).size,'an earlier group message stays out');
  const old=run([ADA,BEN],[a]).get(BEN);
  assert.ok(old.length && old.every(r=>r.line.startsWith('read|')),'an earlier direct message keeps the earlier rule');
  const both=run([ADA,BEN],[a,say(ADA,'09:00'),say(BEN,'09:30')],[open(BEN,a.id,'10:00',sat)]);
  assert.deepEqual([...new Set(both.get(BEN).map(r=>r.line.split('|')[0]))].sort(),['answer','read']);
  assert.equal(both.get(BEN).filter(r=>r.line.startsWith('answer')).at(-1).minutes,30,'timed from the first message of Monday, not from Saturday'); }

// 11. Team messages from that day on use the same clock
{ const users=[{id:ADA,role:'super_admin',active:true,created_at:et('2026-01-05','09:00')},{id:BEN,role:'team',active:true,created_at:et('2026-01-05','09:00')}];
  const told=(day)=>responseFacts({events:[],lines:[],members:[],users,messages:[{id:'m',posted_by:ADA,target_user:BEN,active:true,created_at:et(day,'09:00')}],acks:[{announcement_id:'m',user_id:BEN,acked_at:et(day,'09:45')}]},{now,works:()=>true,counts:()=>true}).get(BEN)[0].score;
  assert.equal(told(mon),100);
  assert.equal(told('2026-12-21'),responseScore(45)); }

// 12. The words: only two questions about them
for(const t of ['Where is it?','Please call the trucker','Pls check','وصل؟','ممكن تراجع الفاتورة','Need this ASAP','Confirm the hour']) assert.ok(asksSomething(t),t);
for(const t of ['It is in the folder','Pleased to hear it','The trucker comes at 9','Confirmation number 12']) assert.ok(!asksSomething(t),t);
for(const t of ['Ok','Thanks!','thank you so much 👍','👍','تمام','شكراً','Noted, thanks']) assert.ok(onlyThanks(t),t);
for(const t of ['','Ok?','Ok, the truck is late','Thanks, and send me the bill','Order 9001','📎 done.pdf']) assert.ok(!onlyThanks(t),t);

// 13. The share of Quality: 15% as soon as the period holds results from that day on, 5% before
const blank={tickets:[[mon,withOkay([ticketScore({late:0,silent:0,updated:true})]),[{ticket:'T',score:100,late:0,silent:0,closed:true}]]],items:[],good:[],bad:[],ratings:[]};
const slow=run([ADA,BEN,CAM],[say(ADA,'09:00'),say(BEN,'15:00')]).get(BEN);
const q=qualityPeriod({...blank,responses:slow},mon,tue);
assert.deepEqual([q.shares.messages,q.shares.tickets,q.weight],[answersShare,85,100]);
assert.ok(answersShare>responseShares.messages);
const quick=qualityPeriod({...blank,responses:run([ADA,BEN,CAM],[say(ADA,'09:00'),say(BEN,'09:20')]).get(BEN)},mon,tue);
assert.ok(quick.score>q.score,'a late answer lowers Quality');
assert.equal(qualityPeriod({tickets:[],items:[],good:[],bad:[],ratings:[],responses:slow},mon,tue).score,null,'messages alone never decide the grade');

// 14. What people read
const person={idle:{missed:[],quiet:[],unread:[],scheduled:[]},days:[],id:BEN,name:'Member',scores:{quality:q.score},weights:qualityWeights,sample:{productivity:{n:0},quality:q},quality:blank,overall:q.score};
const html=renderToStaticMarkup(React.createElement(Quality,{p:person}));
assert.ok(html.includes('Message answered') && html.includes('Messages · 15%'));
const card=buildCard(person,{days:[]},{period:{kind:'month',name:'December',from:mon,to:'2026-12-31'}});
assert.ok(JSON.stringify(card).includes('in groups too: write back or press Acknowledge'));
const words=renderToStaticMarkup(React.createElement(QualityRules)).replace(/<[^>]+>/g,'');
for(const w of ['messages take 15%','Until December 28, 2026, messages take 5%','in groups as well as between two people','Opening it is not an answer','within one work hour earns 100']) assert.ok(words.includes(w),w);
for(const w of ['You do not have to reply','Group chats are excluded','never the words.']) assert.ok(!words.includes(w),w);

(async()=>{
  const t=world(); const b='PRIVATE please';
  Object.assign(t,{hub_chat_lines:[{id:1,chat_id:'c',person_id:ADA,kind:'text',at:et(mon,'09:00'),body:b},{id:2,chat_id:'c',person_id:BEN,kind:'text',at:et(mon,'09:30'),body:'PRIVATE it is done'}],
    hub_chat_members:[ADA,BEN,CAM].map(person_id=>({chat_id:'c',person_id,read_line_id:0})),hub_loop_events:[],announcements:[],announcement_acks:[],preload_invoice_asks_1:[]});
  const all=await qualityFacts(database(t),people,rows,now);
  assert.deepEqual([all.people[BEN].responses.at(-1).score,all.people[CAM].responses.at(-1).pending,all.people[ADA].responses],[100,true,undefined]);
  assert.ok(!JSON.stringify(all).includes('PRIVATE'),'no word of a message reaches the grade');
  console.log('PASS answers to messages: people, groups, batches, replies, closing, agreements, hours, start date, share, privacy, words on screen');
})().catch(e=>{console.error(e);process.exitCode=1;});

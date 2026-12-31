// Report cards, the Done button, "does not count", rates for a ticket, the employees' own page and the task alerts. Invented people only.
const assert=require('node:assert/strict');
const Module=require('node:module');
const {database,world,people,rows,now,et,base,share,ADA,BEN,CAM,BOSS}=require('./test-work-quality-server-32.cjs');
const {cardPeriods,buildCard,cleanCard,cardLines}=require('../src/lib/work-cards');
const {asksForRate,answers,firstAnswer,openTimes}=require('../src/lib/work-rates');
const {checkRule,taskList}=require('../src/lib/work-tasks');
const {dueDays,qualityFacts,openWork}=require('../src/lib/work-quality-server');
const cards=require('../src/lib/work-cards-server');
const {workReport}=require('../src/lib/work-grades');
const {addManagement}=require('../src/lib/work-management');
const {memberTime}=require('../src/lib/supervisor-time');
const {taskAlerts,ringing,taskMark}=require('../src/lib/work-alerts-server');
const near=(a,b,what,room=.051)=>assert.ok(Math.abs(a-b)<=room,(what||'')+' '+a+' is not '+b);
const id0='88888888-8888-4888-8888-888888888888';
const late=Date.parse('2027-01-04T15:00:00Z');   // Monday, January 4, 2027: the December cards can go out

(async()=>{
  // ── which months and quarters ──
  const list=cardPeriods('2027-04-02');
  assert.deepEqual(list.map(p=>p.name),['Quarter 2 of 2027','April 2027','March 2027','February 2027','Quarter 1 of 2027','January 2027','December 2026 (from 14 December)'].sort((a,b)=>list.findIndex(p=>p.name===a)-list.findIndex(p=>p.name===b)));
  const [dec,q1]=[list.find(p=>p.from==='2026-12-14'),list.find(p=>p.name==='Quarter 1 of 2027')];
  assert.deepEqual([dec.to,dec.ready,dec.done],['2026-12-31','2027-01-01',true]); assert.deepEqual([q1.from,q1.to,q1.ready,q1.done],['2027-01-01','2027-03-31','2027-04-01',true]);
  assert.equal(cardPeriods('2027-01-31').find(p=>p.name==='January 2027').ready,'2027-02-01'); assert.equal(cardPeriods('2027-03-01').find(p=>p.name==='February 2027').ready,'2027-03-01');
  assert.equal(cardPeriods('2026-12-13').length,0); assert.equal(cardPeriods('2027-10-31').find(p=>p.name==='October 2027').ready,'2027-11-01','a Sunday is skipped');
  assert.equal(cardPeriods('2027-02-01').find(p=>p.name==='January 2027').done,true);

  // ── which tickets ask for a rate ──
  for(const t of ['Need shipping rate to Oporto','Booking for Oporto 2x40','BK Oporto','OCEAN FREIGHT Oporto','Quote for a container to Oporto','حجز أوبورتو','سعر الشحن إلى أوبورتو']) assert.ok(asksForRate(t),t);
  for(const t of ['Exchange rate is wrong','Tax rate for the invoice','Rate the customer card','Quote of the day','Printer is broken','Celebrate the launch','Accelerated report',null]) assert.ok(!asksForRate(t),String(t));
  const line=(at,places,texts=[])=>({at,places,texts}), ask={number:'TKT-0412',title:'Shipping rate to Port Ottawwa'};
  assert.ok(answers(line(1,['Ottawa, Canada']),ask),'double letters count once'); assert.ok(answers(line(1,[null],['see tkt 0412']),ask));
  assert.ok(!answers(line(1,['Port of Halifax']),ask),'"port" alone is no place'); assert.ok(!answers(line(1,['']),{number:'',title:''}));
  for(const [text,yes] of [['TKT-04123',false],['XTKT-0412',false],['see TKT0412.',true],['TKT-0412 / TKT-0999',true],['PO 10412',false]]) assert.equal(answers(line(1,[],[text]),ask),yes,text);
  assert.ok(answers(line(1,[],['tkt 20261223-007']),{number:'TKT-20261223-007',title:''}) && !answers(line(1,[],['TKT-20261223-0071']),{number:'TKT-20261223-007',title:''}));
  assert.ok(!answers(line(1,['Shipping door, South Haven']),{number:'TKT-1',title:'Shipping rate needed to Bergen'}),'the common words stay out, also with a double letter'); assert.ok(answers(line(1,['Hull, United Kingdom']),{number:'TKT-1',title:'Rate to Hull'}));
  assert.deepEqual(openTimes(5,[{at:3,phase:'open'},{at:9,phase:'closed'},{at:12,phase:'closed'},{at:20,phase:'excluded'},{at:30,phase:'open'},{at:31,phase:'closed'}]),[[5,9],[20,31]]); assert.deepEqual(openTimes(5),[[5,null]]);
  assert.equal(firstAnswer([line(50,['Ottawa']),line(20,['Ottawa']),line(5,['Ottawa'])],ask,10),20);

  // ── Done, confirmed by a second person ──
  const pressed={...base,name:'Weekly yard photos',starts:'weekly',when:5,done:'pressed',people:share([ADA,100]),checker:BEN};
  assert.equal(checkRule(pressed,new Set([ADA,BEN])).rule.checker,BEN);
  assert.ok(checkRule({...pressed,checker:ADA},new Set([ADA,BEN])).error,'nobody confirms their own work'); assert.ok(checkRule({...pressed,checker:CAM},new Set([ADA,BEN])).error);
  assert.equal(checkRule({...pressed,checker:''},new Set([ADA])).rule.checker,undefined);
  assert.deepEqual(dueDays(pressed,'2026-12-29'),[['2026-12-12','2026-12-18'],['2026-12-19','2026-12-25'],['2026-12-26','2027-01-01']]);
  assert.deepEqual(dueDays({...pressed,done:'work'},'2026-12-29').length,2);
  const start=(extra={})=>{ const w=world(); w.work_task_rules_32.push({id:2,task:'own_photos',version:1,effective:'2026-12-14',created_at:et('2026-12-23','09:00'),changed_by:BOSS,rule:pressed}); return database({...w,...extra}); };
  let db=start(), T=db.tables;
  const photos=async who=>(await qualityFacts(db,people,rows,now)).people[who].items.filter(i=>i.task==='own_photos').map(i=>[i.label,i.days[0][1]]);
  assert.deepEqual(await photos(ADA),[['2026-12-18',0],['2026-12-25',0]],'not pressed and the day is over');
  const done=(who,x,at=now)=>cards.saveDone(db,who,{task:'own_photos',day:'2027-01-01',version:0,note:'All 12 taken',...x},at).then(r=>r.status);
  assert.equal(await done(BEN),403); assert.equal(await done(ADA,{day:'2026-12-25'}),400,'too late for last week'); assert.equal(await done(ADA,{day:'2027-01-08'}),400); assert.equal(await done(ADA,{task:'crm'}),404);
  assert.equal(await done(ADA,{day:null}),400); assert.equal(await done(ADA),200); assert.equal(await done(ADA),409); assert.equal(await done(ADA,{version:1}),409);
  let facts=await qualityFacts(db,people,rows,now);
  assert.deepEqual(facts.waiting.map(w=>[w.name,w.day,w.person,w.checker]),[['Weekly yard photos','2027-01-01',ADA,BEN]]);
  assert.deepEqual(await photos(ADA),[['2026-12-18',0],['2026-12-25',0]],'waiting: nobody gains or loses');
  assert.equal(await done(ADA,{version:1,undo:true}),200); assert.equal(await done(ADA,{version:2}),200);
  const say=(who,x,owner)=>cards.saveConfirm(db,who,{task:'own_photos',day:'2027-01-01',version:3,yes:true,...x},owner).then(r=>r.status);
  assert.equal(await say(ADA),403); assert.equal(await say(CAM),403); assert.equal(await say(BEN,{yes:'yes'}),400); assert.equal(await say(BEN,{yes:false}),400,'No needs a reason'); assert.equal(await say(BEN,{version:2}),409);
  // Another person confirms from today on: also the Done of an earlier day.
  T.work_task_rules_32.push({id:9,task:'own_photos',version:2,effective:'2027-01-02',created_at:et('2026-12-29','09:00'),changed_by:BOSS,rule:{...pressed,checker:CAM}}); assert.equal(await say(BEN),403); assert.equal(await say(CAM,{yes:false}),400,'only the reason is missing'); T.work_task_rules_32.pop();
  assert.equal(await say(BEN,{yes:false,note:'Two are missing'}),200); assert.equal((await openWork(db,people,rows,now)).open.find(i=>i.task==='own_photos').state,'refused');
  assert.equal(await done(ADA,{version:4}),200); assert.equal(await say(BOSS,{version:5},true),200); assert.equal(await done(ADA,{version:6}),409,'confirmed stays confirmed');
  assert.deepEqual(await photos(ADA),[['2026-12-18',0],['2026-12-25',0],['2027-01-01',100]]);
  assert.equal(T.work_done_32.length,6,'every press is a new line');

  // ── this does not count ──
  db=start(); T=db.tables;
  const before=(await qualityFacts(db,people,rows,now)).people, docs=q=>q.items.filter(i=>i.task==='invoice_docs').length;
  assert.equal(docs(before[ADA])+docs(before[BEN]),2);
  const excuse=x=>cards.saveExcuse(db,BOSS,{line:'invoice_docs|o41',name:'Invoice: Order 1009-41',counts:false,note:'The port was closed',version:0,...x}).then(r=>r.status);
  for(const [x,status] of [[{note:''},400],[{line:'x'},400],[{line:'DROP|x'},400],[{line:null},400],[{counts:'no'},400],[{counts:true},400],[{version:3},409]]) assert.equal(await excuse(x),status,JSON.stringify(x));
  assert.equal(await excuse({}),200); assert.equal(await excuse({}),409);
  facts=await qualityFacts(db,people,rows,now); assert.equal(docs(facts.people[ADA])+docs(facts.people[BEN]),0,'nobody loses for it'); assert.equal(facts.excused.length,1);
  assert.ok(!(await openWork(db,people,rows,now)).open.some(i=>i.label==='Order 1009-41' && i.task==='invoice_docs'));
  assert.equal(await excuse({counts:true,note:'',version:1}),200); assert.equal(docs((await qualityFacts(db,people,rows,now)).people[ADA]),1);
  assert.equal(await excuse({line:'ticket|T-1',name:'T-1'}),200); assert.equal(await excuse({line:'mistake|bill 2',name:'Bill'}),200);
  facts=await qualityFacts(db,people,rows,now); assert.equal(facts.people[ADA].tickets.length,0); assert.ok(!facts.people[BEN].bad.some(b=>b.kind==='bill_reopened'));

  // ── a rate for a ticket ──
  const rateRule={...base,name:'Shipping rate or booking for a ticket',starts:'rate_ticket',done:'rate_saved',hours:48,people:share([CAM,100])};
  const ticket=(id,title,made)=>({id,ticket_number:'TKT-'+id,title,priority:'low',status:'New',created_at:made});
  const rated=(extra={})=>{ const w=world(); w.work_task_rules_32.push({id:3,task:'rates',version:1,effective:'2026-12-14',rule:rateRule});
    w.tickets.push(ticket('0501','Rate to Ottawa',et('2026-12-21','10:00')),ticket('0502','Booking to Halifax',et('2026-12-24','10:00')),ticket('0503','Freight to Oporto',et('2026-11-05','10:00')),{...ticket('0504','Secret rate to Lyon',et('2026-12-15','10:00')),is_private:true},{...ticket('0505','Booking to Bergen',et('2026-12-21','10:00')),status:'Closed'});
    for(const t of w.tickets.slice(-5)) w.ticket_grade_states_22.push({seq:100+Number(t.id),ticket:t.id,recorded:t.created_at<et('2026-12-15','14:57') ? et('2026-12-15','14:57') : t.created_at,owner_id:ADA,due:null,phase:'open'});
    w.ticket_grade_states_22.push({seq:900,ticket:'0505',recorded:et('2026-12-22','09:00'),owner_id:ADA,due:null,phase:'closed'});
    w.shipping_rates.push({id:1,created_at:et('2026-12-22','10:00'),destination:'Ottawa',notes:''}); w.shipping_bookings.push({id:1,created_at:et('2026-12-28','14:00'),notes:'for tkt-0502'}); return database({...w,...extra}); };
  db=rated(); facts=await qualityFacts(db,people,rows,now);
  const asked=facts.people[CAM].items.filter(i=>i.task==='rates');
  assert.deepEqual(asked.map(i=>[i.label,i.days.map(d=>d[1])]),[['Ticket TKT-0501',[100]],['Ticket TKT-0502',[92]],['Ticket TKT-0503',[52,...Array(asked[2].days.length-1).fill(0)]]]);
  // 0502 was due on Saturday the 26th, a vacation day of the only person: it moves to Monday, the same hour.
  assert.equal(asked[2].days[0][0],'2026-12-16','an old ticket starts with a full clock on December 14'); assert.ok(!/Lyon|Secret|Bergen/.test(JSON.stringify(facts)),'no title leaves the server');
  assert.deepEqual((await openWork(db,people,rows,now)).open.filter(i=>i.task==='rates').map(i=>[i.label,i.url,i.late]),[['Ticket TKT-0503','/?tkt=0503',true]]);
  // A ticket that was closed without a rate: nothing that is saved later earns credit. Opened again: a new clock, unless the rate was there already.
  const bergen=async (rate,...states)=>{ const d=rated(); d.tables.shipping_rates.push({id:7,created_at:rate,destination:'Bergen',notes:''}); states.forEach(([recorded,phase],i)=>d.tables.ticket_grade_states_22.push({seq:901+i,ticket:'0505',recorded,owner_id:ADA,due:null,phase}));
    if(states.at(-1)?.[1]==='open') d.tables.tickets.find(t=>t.id==='0505').status='Open';
    const days=(await qualityFacts(d,people,rows,now)).people[CAM].items.filter(i=>i.label==='Ticket TKT-0505').map(i=>i.days.map(x=>[x[0].slice(5),x[1]])), open=(await openWork(d,people,rows,now)).open.filter(i=>i.label==='Ticket TKT-0505').map(i=>i.by); return [days,open]; };
  assert.deepEqual(await bergen(et('2026-12-22','08:30')),[[[['12-22',100]]],[]],'half an hour before it was closed'); assert.deepEqual(await bergen(et('2026-12-22','10:00')),[[],[]],'an hour after it was closed');
  assert.deepEqual(await bergen(et('2026-12-22','10:00'),[et('2026-12-28','09:00'),'open']),[[],[]],'opened again: the rate was there already');
  assert.deepEqual(await bergen(et('2026-12-28','15:00'),[et('2026-12-28','09:00'),'open']),[[[['12-28',100]]],[]],'a new clock from the day it was opened again');
  assert.deepEqual(await bergen(et('2026-12-01','15:00'),[et('2026-12-28','09:00'),'open']),[[],[Date.parse(et('2026-12-30','09:00'))]],'the grade and the list of today say the same');

  // ── one report card: the numbers add up to the grade ──
  const dayRow=(date,logged,score)=>({date,logged,active:logged,idle:0,times:{first:Date.parse(et(date,'10:05')),final:Date.parse(et(date,'16:10'))},...score});
  const member={id:ADA,name:'Ada Reed',since:'2026-11-01',calendar:{off:{},vacation:{}},days:['14','15','16','17','18','19','21','22','23','24','26','28','29'].map((d,i)=>dayRow('2026-12-'+d,(i%3 ? 8 : 6)*3600))};
  const w=world(); w.work_day_ratings_32.push({id:3,person:ADA,day:'2026-12-23',version:1,points:-20,note:'never shown',changed_by:BOSS}); w.work_task_rules_32.push({id:2,task:'own_photos',version:1,effective:'2026-12-14',rule:pressed});
  w.tickets.push({id:'t9',ticket_number:'T-9',priority:'high',created_at:et('2026-11-02','10:00'),title:'Old',status:'New'}); w.ticket_grade_states_22.push({seq:9,ticket:'t9',recorded:et('2026-12-15','14:57'),owner_id:ADA,due:'2026-12-01',phase:'open'});
  facts=await qualityFacts(database(w),people,rows,now);
  const period={...dec,to:'2026-12-31'}, person=memberTime(member,{from:period.from,to:period.to},'2027-01-04');
  const work=[...rows,...member.days.map((d,i)=>({person:ADA,date:d.date,kind:'ticket_action',n:2+i%4,source:'hub'}))];
  const row=workReport(member,person,work,period.from,period.to,'2027-01-04',true,[],{quality:facts.people[ADA]});
  assert.ok(row.beforeRating!=null && row.overall<row.beforeRating);
  const sums=card=>{ near(card.lowered.reduce((s,l)=>s+l.cost,0),100-card.grade,'what lowered it',.35); near(card.parts.reduce((s,x)=>s+x.earned,0),card.grade,'points earned',.25); near(card.parts.reduce((s,x)=>s+x.weight,0),100,'weights',.15);
    for(const l of card.lowered) { const sum=l.examples.reduce((s,e)=>s+e.cost,0); assert.ok(sum<=l.cost+.06*l.examples.length+.1,l.area+' '+sum+' of '+l.cost); } };
  const card=buildCard(row,person,{period,tasks:facts.tasks});
  assert.deepEqual(card.parts.map(x=>[x.name,x.weight]),[['Attendance and activity',35],['Productivity',30],['Quality',35]]); assert.ok(!/efficiency/i.test(JSON.stringify(card)));
  sums(card); assert.equal(card.grade,row.beforeRating,'without the rating'); assert.ok(Math.abs(card.parts.find(x=>x.key==='quality').score-row.sample.quality.score)<=.05 && row.scores.quality===row.sample.quality.score,'Quality on the card is the work itself'); assert.deepEqual(card.ratings,[]); assert.ok(!/never shown|private words|Ben|Cam/.test(JSON.stringify(card)));
  assert.match(card.lowered.find(l=>l.area==='Tickets').examples[0].text,/^T-9: \d+ workdays past its due date \(Tue, Dec 1\), no update for \d+ workdays$/); assert.match(card.next[0],/^Close or update T-9\. It loses points every workday\.$/); const paper=card.lowered.find(l=>l.area==='Invoice and client documents');
  assert.match(paper.examples[0].text,/^Order 1009-41: Due Dec 25, 8:30 AM\. Finished Dec 26, 2:30 PM$/); assert.equal(paper.examples[0].line,'invoice_docs|o41'); assert.match(paper.note,/your share is 70%/);
  assert.ok(card.next.some(t=>t.startsWith('Weekly yard photos: Press Done in My tasks')) && card.next.length<=5); assert.ok(/^Mon, Dec 14: started at 10:05 AM, finished at 4:10 PM, 6\.0 hours logged instead of 8$/.test(card.lowered.find(l=>l.area==='Attendance and activity').examples.find(e=>e.text.includes('Dec 14')).text));
  const open=buildCard(row,person,{period,tasks:facts.tasks,showRating:true});
  assert.equal(open.grade,row.overall); assert.deepEqual(open.ratings,[{date:'2026-12-23',points:-20}]); near(open.rated,row.overall-row.beforeRating);
  assert.ok(!/never shown/.test(JSON.stringify(open)));
  // the manager's card keeps the 80/20 rule
  const boss={...row,id:'m',overall:row.beforeRating,beforeRating:undefined}; addManagement([boss,{...row,id:'t'}],{id:'m',team:['t']});
  const lead=buildCard(boss,person,{period}); near(lead.grade,.8*lead.team.own+.2*lead.team.score,'80/20',.11);
  // a manager with a score of their own: the card says what it did to the grade at the top, 80% of the personal move
  const chief={...row,id:'m2',overall:80,beforeRating:100,management:{personal:80,score:50}}, shown=buildCard(chief,person,{period,showRating:true}), hidden=buildCard(chief,person,{period});
  assert.equal(shown.grade,74); assert.equal(hidden.grade,90); assert.equal(shown.rated,-16); assert.equal(shown.team.own,80); assert.equal(hidden.rated,0); assert.deepEqual(hidden.ratings,[]);
  // two scores that cancel each other
  const even=buildCard({...row,beforeRating:undefined,sample:{...row.sample,quality:{...row.sample.quality,adjustment:0,ratings:[{date:'2026-12-22',points:-10},{date:'2026-12-23',points:10}]}}},person,{period,showRating:true});
  assert.equal(even.rated,0); assert.equal(even.ratings.length,2); assert.equal(even.grade,row.overall);
  // what is saved is only what a card may hold
  assert.deepEqual(cleanCard({...card,secret:'x',grade:950,parts:[{...card.parts[0],note:'x'}]}).grade,100); assert.ok(!('secret' in cleanCard({...card,secret:'x'})));
  assert.equal(cleanCard({...card,from:'x'}),null); assert.equal(cleanCard(null),null); assert.equal(cleanCard({...card,name:'<img onerror=1>'}).name,'img onerror=1');
  assert.deepEqual(cleanCard(card),card,'cleaning twice changes nothing');
  assert.ok(cardLines(card).every(l=>l.sentence)); assert.equal(new Set(cardLines(card).map(l=>l.sentence)).size,cardLines(card).length);
  // Two daily tasks on one day, and two payments of one day, read the same: each line still belongs to one piece of work.
  const twin=(line,text='Tue, Dec 15: Not done that day')=>({line,text,cost:1}), twins=cleanCard({...card,lowered:[{area:'Calls',note:'',cost:2,examples:[twin('own_a|2026-12-15')]},{area:'Mail',note:'',cost:2,examples:[twin('own_b|2026-12-15')]},
    {area:'Money',note:'',cost:2,examples:[twin('deposit_in|p1','Customer payment'),twin('deposit_in|p2','Customer payment')]},{area:'Mail',note:'',cost:2,examples:[twin('own_c|2026-12-15')]}]});
  assert.deepEqual(cardLines(twins).map(l=>[l.sentence,l.line]),[['Calls: Tue, Dec 15: Not done that day','own_a|2026-12-15'],['Mail: Tue, Dec 15: Not done that day','own_b|2026-12-15'],['Money: Customer payment','deposit_in|p1'],['Money: Customer payment (2)','deposit_in|p2'],['Mail (2): Tue, Dec 15: Not done that day','own_c|2026-12-15']]);
  assert.deepEqual(cleanCard(twins),twins);

  // ── sending, reading, disagreeing, answering ──
  db=database(w); T=db.tables;
  const send=(x,at=late)=>cards.saveCard(db,BOSS,{card,note:'Good start.\nMore speed on papers.',version:0,...x},at).then(r=>r.status);
  assert.equal(await send({},now),400,'not before the period is over'); assert.equal(await send({card:{...card,to:'2026-12-20'}}),400); assert.equal(await send({card:{...card,person:BOSS}}),400); assert.equal(await send({card:{}}),400);
  assert.equal(await send({}),200); assert.equal(await send({}),409); assert.equal(await send({version:1,note:'Corrected'}),200);
  assert.equal(T.work_report_cards_32.length,2); assert.equal(T.work_report_cards_32[0].note,'Good start.\nMore speed on papers.','the sent card is untouched');
  const text='Invoice and client documents: '+paper.examples[0].text, reply=(who,x)=>cards.saveReply(db,who,{card:2,kind:'disagree',line:text,words:'The customer asked us to wait',...x}).then(r=>r.status);
  assert.equal(await reply(BEN),404,'never another person’s card'); assert.equal(await reply(ADA,{line:'made up'}),400); assert.equal(await reply(ADA,{line:paper.examples[0].text}),400,'the task belongs to the sentence'); assert.equal(await reply(ADA,{words:'no'}),400); assert.equal(await reply(ADA,{card:'2'}),404); assert.equal(await reply(ADA),200); assert.equal(await reply(ADA),409);
  assert.equal(await reply(ADA,{kind:'read'}),200); assert.equal(await reply(ADA,{kind:'read'}),200); assert.equal(T.work_card_replies_32.length,2,'read is saved once');
  const id=T.work_card_replies_32.find(r=>r.kind==='disagree').id, answer=x=>cards.answerReply(db,BOSS,{reply:id,accepted:true,words:'You are right',...x}).then(r=>r.status);
  assert.equal(await answer({accepted:'yes'}),400); assert.equal(await answer({reply:99}),404); assert.equal(await answer({}),200); assert.equal(await answer({}),409);
  const all=(await cards.allCards(db)).cards; assert.deepEqual(all.map(c=>[c.version,c.newest,c.replies.length]),[[2,true,3],[1,false,0]]);

  // ── the own page: only this person ──
  const summary={session_supervisor_summary_30:()=>({data:people}),work_grade_days_31:()=>({order(){return this},range:()=>({data:rows.filter(r=>r.date>='2026-12-14').map(r=>({...r,day:r.date}))})})};
  const realWarn=console.warn; global.fetch=async()=>{throw Error('no feed')};
  const page=async (tables,who)=>cards.ownPage(database(tables,{rpc:summary}),who,now);
  let own=await page(T,ADA); assert.ok(!('quality' in own),'no older grade, whatever the owner switched on'); assert.equal(own.cards.length,2); assert.ok(own.open.some(i=>i.task==='own_photos' && i.state===undefined));
  assert.ok(!/Ben|Cam|private words|never shown/.test(JSON.stringify(own))); assert.ok(!JSON.stringify(own).includes(BEN) && !JSON.stringify(own).includes(CAM),'no other person at all');
  assert.equal((await page(T,BEN)).cards.length,0); assert.equal((await page(T,BEN)).confirm.length,0);
  T.work_done_32.push({id:1,task:'own_photos',day:'2027-01-01',version:1,state:'done',person:ADA,note:'ok'}); assert.equal((await page(T,BEN)).confirm.length,1); assert.equal((await page(T,CAM)).confirm.length,0);
  assert.equal(await cards.hasOwnPage(db,BEN,'team'),true); assert.equal(await cards.hasOwnPage(db,CAM,'team'),false);
  assert.equal((await cards.saveSettings(db,BOSS,{ownView:true,version:0})).status,200); assert.equal((await cards.saveSettings(db,BOSS,{ownView:true,version:0})).status,409); assert.equal((await cards.saveSettings(db,BOSS,{ownView:1})).status,400);
  assert.equal(await cards.hasOwnPage(db,CAM,'team'),true); assert.equal(await cards.hasOwnPage(db,BOSS,'super_admin'),false,'the owner answers for no task'); assert.equal(await cards.hasOwnPage(db,CAM,'super_admin'),true,'a super admin who does');
  // The menu, the page and the owner's switch say the same: with the switch off, a timed task shows in none of them.
  const timed=who=>({users:world().users.map(u=>u.id===BOSS ? {...u} : u),work_task_rules_32:[...world().work_task_rules_32,{id:3,task:'own_orders',version:1,effective:'2026-12-14',rule:{...base,name:'Take the load date out or go on',starts:'load_date',done:'left_pending',hours:8,people:share([who,100])}}],
    work_difficulty_versions:[],work_delivery_owners_24:[],module_permissions:[],work_order_facts_32:[71,72,73].flatMap(o=>[['stage','2026-12-26','09:00','pending'],['load','2026-12-26','09:00',''],['load','2026-12-28','09:00','2026-12-30 09:00'],['ended','2026-12-26','09:00','']].map(([fact,d,c,value])=>({order_id:o,fact,seen_at:et(d,c),value}))),
    ...Object.fromEntries(['hub_owner','work_done_32','work_excused_32','work_settings_32','work_report_cards_32','work_card_replies_32'].map(t=>[t,t==='hub_owner' ? [{person_id:BOSS}] : []]))});
  const only=(x={})=>({...world(),...timed(CAM),...x}), sees=async t=>[await cards.hasOwnPage(database(t),CAM,'team'),(await page(t,CAM)).open.length], on={work_settings_32:[{version:1,own_view:true}]};
  assert.deepEqual(await sees(only()),[false,0]); assert.deepEqual(await sees(only(on)),[true,3]);
  assert.deepEqual((await page(only(on),CAM)).open.map(i=>i.url),[undefined,undefined,undefined],'no button to a screen this person cannot open');
  assert.deepEqual((await page(only({...on,module_permissions:['accounting.view','orders.monitor'].map(module_name=>({user_id:CAM,module_name,has_access:true}))}),CAM)).open.map(i=>i.url),['/?order=71','/?order=72','/?order=73']);
  own=await page(T,ADA); assert.ok(own.ownView && own.open.length); assert.ok(!('quality' in own) && !/"(score|points|ratings|minus|good|bad)"/.test(JSON.stringify({...own,cards:[]})) && !JSON.stringify(own).includes(BEN),'the switch opens the open tasks, never the older grade');
  const {work_task_rules_32,work_settings_32,work_report_cards_32,...none}=world(); assert.equal(await cards.hasOwnPage(database(none),ADA,'team'),false,'before the tables exist there is no menu line');
  console.warn=realWarn;

  // ── the door of /api/my-work ──
  let who={error:'Sign in first',status:401}; const load=Module._load;
  Module._load=function(name,...rest) { return name.endsWith('route-guards') ? {requireSignedIn:async()=>who} : load.call(this,name,...rest); };
  const route=require('../src/app/api/my-work/route'); Module._load=load;
  const post=body=>route.POST({text:async()=>JSON.stringify(body)}).then(r=>r.status), get=q=>route.GET({url:'https://x.test/api/my-work'+q}).then(async r=>[r.status,await r.json()]);
  assert.equal(await post({action:'done'}),401); assert.equal((await get('?me=1'))[0],401);
  for(const role of ['accountant','client','customer','vendor']) { who={userId:ADA,role,db}; assert.equal((await get('?me=1'))[0],403,role); assert.equal(await post({action:'reply',card:1,kind:'read'}),403); }
  who={userId:CAM,role:'team',db}; assert.deepEqual(await get('?me=1'),[200,{show:true}]); assert.equal(await post({action:'reply',card:1,kind:'read',person:ADA}),404,'a name sent by the page is ignored'); assert.equal(await post({action:'constructor'}),400);

  // ── task alerts: off until switched on, once for each piece of work, never for the time before ──
  const item={task:'x',line:'x|o5',label:'Order 5',start:100,by:200*3600000,starts:'shipped'};
  assert.equal(ringing('task_started',[item],0,1000).length,1); assert.equal(ringing('task_started',[item],101,1000).length,0,'started before the alert was switched on'); assert.equal(ringing('task_due_soon',[item],0,197*3600000).length,0);
  assert.equal(ringing('task_due_soon',[item],0,199*3600000).length,1); assert.equal(ringing('task_late',[item],0,199*3600000).length,0); assert.equal(ringing('task_late',[item],0,201*3600000).length,1);
  assert.equal(ringing('task_late',[{...item,starts:'weekly'}],0,201*3600000).length,0,'calendar work does not ring'); assert.notEqual(taskMark('task_late',item),taskMark('task_late',{...item,by:1}));
  db=rated({hub_alert_marks:[],hub_push_subscriptions:[]});
  assert.equal(await taskAlerts(db,{task_late:{on:false,on_since:et('2026-12-14','00:00')}},{},now,async()=>true),0); assert.equal(await taskAlerts(db,{},{},now,async()=>true),0);
  const claimed=[], claim=async(d,mark,kind,subject,to)=>{ claimed.push([mark.slice(0,40),kind,subject,to]); return false; };
  assert.equal(await taskAlerts(db,{task_late:{on:true,on_since:et('2026-12-15','00:00'),people:null,next:[]}},{},now,claim,()=>true),0); assert.equal(claimed.length,0,'the job has no time left: nothing is written down as rung');
  await taskAlerts(db,{task_late:{on:true,on_since:et('2026-12-15','00:00'),people:null,next:[]}},{},now,claim);
  const rate=claimed.find(c=>c[2]==='TASK:rates'); assert.ok(rate,JSON.stringify(claimed)); assert.deepEqual([...rate[3]].sort(),[CAM,BOSS].sort(),'the person responsible, and the owner');
  assert.ok(claimed.length<=20);
  // One without anybody to ring never blocks the others, and more than 100 marks are read in parts.
  const crowd=rated({hub_alert_marks:[],hub_push_subscriptions:[]}); for(let i=0;i<150;i++) crowd.tables.tickets.push(ticket('07'+String(i).padStart(3,'0'),'Freight to Oporto',et('2026-12-15','10:00')));
  crowd.tables.work_task_rules_32.find(r=>r.task==='rates').rule={...rateRule,people:share([id0,100])};
  const nobody=[]; await taskAlerts(crowd,{task_late:{on:true,on_since:et('2026-12-15','00:00'),people:null,next:[]}},{},now,async(d,mark,k,subject,to)=>{ nobody.push(to); return false; }); assert.ok(nobody.length>150 && nobody.every(to=>to.includes(BOSS)));
  db.tables.attendance_calendar_30.push({person:CAM,kind:'vacation',period:'2026-12-29',day:'2026-12-29'}); claimed.length=0;
  await taskAlerts(db,{task_late:{on:true,on_since:et('2026-12-15','00:00'),people:null,next:[]}},{},now,claim); assert.deepEqual(claimed.find(c=>c[2]==='TASK:rates')[3],[BOSS],'nobody rings on a vacation day');

  // ── the same alerts through the real 10-minute job, down to the phone ──
  const {watchAlerts}=require('../src/lib/alert-watch-server'), {openTasks}=require('../src/lib/work-alerts-server'), {createECDH,randomBytes}=require('node:crypto');
  const key=()=>{ const e=createECDH('prime256v1'); e.generateKeys(); return e; }, server=key(), env={HUB_PUSH_PUBLIC_KEY:server.getPublicKey('base64url'),HUB_PUSH_PRIVATE_KEY:server.getPrivateKey('base64url')};
  const calls=[], realFetch=global.fetch; global.fetch=async url=>{ calls.push(String(url)); return {ok:true,status:201,text:async()=>''}; };
  const phone=person=>({id:'p'+person[0],user_id:person,endpoint:'https://push.example.org/'+person[0],p256dh:key().getPublicKey('base64url'),auth:randomBytes(16).toString('base64url'),active:true,device_label:'Phone'});
  const watched=(fail=[],next=[])=>{ const d=rated({hub_alert_marks:[],hub_loop_events:[],module_permissions:[],hub_push_subscriptions:[phone(CAM),phone(BOSS),phone(ADA)],
    hub_alert_rules_now:[{id:1,kind:'task_late',is_on:true,people:null,next_people:next,on_since:et('2026-12-15','00:00'),next_since:next.length ? et('2026-12-15','00:00') : null},{id:2,kind:'my_items',is_on:false,people:null,next_people:[],on_since:null,next_since:null}]}); d.fail=fail; return d; }; // v55.83-AMQ: with the one alert of the morning they do not ring one by one before 8 AM (test-my-morning.cjs)
  let hub=watched(['hub_push_subscriptions']); assert.ok(!(await watchAlerts(hub,env,now,Date.now())).tasks); assert.equal(hub.tables.hub_alert_marks.length+calls.length,0,'the phones could not be read: nothing is written down, it rings 10 minutes later');
  hub.fail=[]; const first=await watchAlerts(hub,env,now,Date.now()); assert.ok(first.tasks>0,JSON.stringify(first)); assert.ok(calls.splice(0).some(u=>u.endsWith('/'+CAM[0])));
  const about=(d,test=()=>true)=>d.tables.hub_loop_events.filter(e=>e.kind==='rang' && e.subject.endsWith(':rates') && test(e)), names=list=>[...new Set(list.map(e=>e.person_id))].sort();
  assert.deepEqual(names(about(hub)),[CAM,BOSS].sort(),'the person responsible and the owner, nobody else');
  await watchAlerts(hub,env,now+600000,Date.now()); assert.equal(calls.length,0,'once for each piece of work');
  // Nobody opened it in 2 hours: the next person hears it only while the work is still open.
  const waiting=async done=>{ const d=watched([],[ADA]); d.tables.hub_alert_marks=[]; await watchAlerts(d,env,now-3*3600000,Date.now()); calls.length=0; for(const e of d.tables.hub_loop_events) e.at=new Date(now-3*3600000).toISOString();
    if(done) d.tables.shipping_rates.push({id:9,created_at:et('2026-12-29','14:00'),destination:'Oporto',notes:''}); const open=await openTasks(d,now), r=await watchAlerts(d,env,now,Date.now()); return [r.passed,new Set(about(d,e=>e.data.via==='passed' && e.person_id===ADA).map(e=>e.subject)).size,[...open.keys()].filter(s=>s.endsWith(':rates')).length]; };
  const [still,finished]=[await waiting(false),await waiting(true)]; assert.ok(still[0]>0 && still[1]>0,JSON.stringify(still)); assert.equal(finished[2],still[2]-1); assert.equal(finished[1],still[1]-1,'a finished task is not passed on');
  // Two payments of one day are two alerts, from the first ring to the next person. The link is the one each person can open.
  const {taskPush}=require('../src/lib/phone-alerts'), {taskSubject,taskLinks}=require('../src/lib/work-alerts-server');
  const pay=(n,start=now)=>({task:'deposit_in',line:'deposit_in|p'+id0.slice(0,-1)+n,label:'Customer payment of 2026-12-28',name:'Deposit arrived: enter it',start,by:now,people:[CAM],team:[CAM]});
  const [one,two]=[1,2].map(n=>taskPush('task_late',pay(n),'',now)); assert.ok(one.id!==two.id && one.tag!==two.tag && one.id.length<=80 && one.tag.length<=60); assert.notEqual(taskSubject(pay(1)),taskSubject(pay(1,now+1)),'opened again later: another piece of work');
  const longest={...pay(1),task:'own_'+'a'.repeat(28)+'_60'}; longest.line=longest.task+'|p'+id0; assert.match(taskSubject(longest),/^TASK:p[0-9a-f]{32}:[0-9a-z]{8}:own_a+_60$/);
  assert.deepEqual(['/?order=5','/?work=today','/?bills=check','','https://example.org/'].map(u=>taskPush('task_late',pay(1),u,now).url),['/?order=5','/?work=today','/?bills=check','/','/']);
  const money=(done,...next)=>{ const d=watched([],next); d.tables.work_task_rules_32=d.tables.work_task_rules_32.filter(r=>r.task!=='rates').concat({id:8,task:'deposit_in',version:1,effective:'2026-12-14',rule:{...base,name:'Deposit arrived: enter it',starts:'money_in',done:'matched',hours:1,people:share([CAM,100])}});
    d.tables.bank_transactions=['b7','b8'].map((id,i)=>({id,classification:'customer_payment',date:'2026-12-29',created_at:et('2026-12-29',i ? '09:40' : '09:10')})); d.tables.accounting_invoice_payments=[]; d.tables.order_deposit_links=[]; return d; };
  const rang=(d,test=()=>true)=>d.tables.hub_loop_events.filter(e=>e.kind==='rang' && e.data.what==='task_late' && /Customer payment/.test(e.data.title) && test(e));
  const pays=money(false,ADA); await watchAlerts(pays,env,now-3*3600000,Date.now()); assert.equal(new Set(rang(pays).map(e=>e.subject)).size,2,'two payments, two alerts in the list'); assert.ok(rang(pays).every(e=>e.data.url==='/'),'the page is not switched on: the alert is read on Home');
  for(const e of pays.tables.hub_loop_events) e.at=new Date(now-3*3600000).toISOString(); pays.tables.accounting_invoice_payments.push({id:'p7',bank_transaction_id:'b7',accounting_invoice_id:'i1',created_at:et('2026-12-29','13:00')});
  await watchAlerts(pays,env,now,Date.now()); const passed=rang(pays,e=>e.data.via==='passed'); assert.deepEqual(passed.map(e=>[e.person_id,/ 10:40 AM/.test(e.data.body)]),[[ADA,true]],'only the payment that still waits, with its own time '+JSON.stringify(passed.map(e=>e.data.body)));
  // The owner can open the order, the next person cannot: the next person never gets a link to a closed door.
  const orders=money(false,ADA); Object.assign(orders.tables,timed(CAM)); orders.tables.bank_transactions=[]; orders.tables.hub_loop_events=[]; orders.tables.work_task_rules_32=orders.tables.work_task_rules_32.filter(r=>r.task==='own_orders');
  const about71=d=>d.tables.hub_loop_events.filter(e=>e.kind==='rang' && e.data.what==='task_late' && e.data.title.includes('#71')); await watchAlerts(orders,env,now-3*3600000,Date.now());
  assert.deepEqual(about71(orders).map(e=>[e.person_id,e.data.url]).sort(),[[CAM,'/'],[BOSS,'/?order=71']].sort()); assert.equal(new Set(about71(orders).map(e=>e.data.event)).size,1,'two links, one alert');
  for(const e of orders.tables.hub_loop_events) e.at=new Date(now-3*3600000).toISOString(); await watchAlerts(orders,env,now,Date.now());
  assert.deepEqual(about71(orders).filter(e=>e.data.via==='passed').map(e=>[e.person_id,e.data.url]),[[ADA,'/']]);
  assert.deepEqual(await taskLinks(orders,{...pay(1),url:'/?order=71',ownView:true},[CAM,ADA,BOSS]),[['/?work=today',[CAM]],['/',[ADA]],['/?order=71',[BOSS]]]);
  // The time runs out while the phones are read: nothing is written down as rung, and it rings 10 minutes later.
  const slow=watched(), wrote=[]; let over=false; const from=slow.from; slow.from=name=>{ if(name==='hub_push_subscriptions') over=true; return from(name); };
  assert.equal(await taskAlerts(slow,{task_late:{on:true,on_since:et('2026-12-15','00:00'),people:null,next:[]}},env,now,async(...x)=>{ wrote.push(x); return true; },()=>over),0); assert.ok(over && !wrote.length);
  global.fetch=realFetch;
  console.log('PASS report cards, Done and confirm, does not count, rates for tickets, own page, task alerts');
})().catch(error=>{ console.error(error); process.exit(1); });

// No work earns no points, idle time counts once, and one plain line says why. Invented people only.
const assert=require('node:assert/strict'), Module=require('node:module');
require('sucrase/register');
const React=global.React=require('react'), {renderToStaticMarkup}=require('react-dom/server');
const {dailyScore,memberTime,trackedDates,shift}=require('../src/lib/supervisor-time');
const {workReport,idleDays,qualityWithout}=require('../src/lib/work-grades');
const {ticketScore,ticketDay,freeTicket,untouched}=require('../src/lib/work-quality');
const {addManagement}=require('../src/lib/work-management');
const {gradeReasons,gradeWhy}=require('../src/lib/grade-why');
const {dailyLines}=require('../src/lib/individual-attendance');
const {buildCard,cleanCard}=require('../src/lib/work-cards');
const near=(a,b,why)=>assert.ok(Math.abs(a-b)<1e-6,(why||'')+' '+a+' vs '+b);
const tests=[], test=(name,run)=>tests.push([name,run]);

// Two weeks: Monday 14 December to Friday 25 December 2026. Today is the 25th.
const FROM='2026-12-14', TO='2026-12-24', TODAY='2026-12-25', calendar=()=>({off:{},vacation:{}});
const day=(date,x={})=>({date,logged:28800,active:21600,idle:7200,timeouts:0,times:{first:Date.parse(date+'T14:00Z'),final:Date.parse(date+'T22:00Z')},...x});
const work=['15','16','17','18','19','21','22','23','24'].map(d=>'2026-12-'+d);      // nine scheduled days, Sunday the 20th is off
const ada={id:'ada',name:'Ada Reed',since:'2026-04-01',calendar:calendar(),days:work.map(d=>day(d))};
const step=(date,person='ben',source='hub',kind='bill_created')=>({kind,n:3,date,person,source});
const ticket=(date,score,x={})=>[date,score,[{ticket:'T-1',score,updated:score===100,silent:1,late:0,due:'2026-12-30',...x}]];
const facts=(score=80)=>({tickets:work.map(d=>ticket(d,score)),items:[],good:[],bad:[],ratings:[]});
function grade(member,rows=[],{from=FROM,to=TO,today=TODAY,complete=true,quality=facts()}={}) {
  const team=[member,ada], person=memberTime(member,{from,to},today,trackedDates(team));
  return {person,p:workReport(member,person,rows,from,to,today,complete,[],{quality})};
}
const worth=p=>p.days.reduce((n,d)=>n+(d.metrics.productivity.points??0),0);
const ben=(days=[],x={})=>({id:'ben',name:'Ben Cole',since:'2026-04-01',calendar:calendar(),days,...x});

test('nobody signed in: every part is 0, never "not graded"',()=>{
  const {p,person}=grade(ben());
  assert.deepEqual([p.scores.attendance,p.scores.productivity,p.scores.quality,p.overall,p.coverage],[0,0,0,0,100]);
  assert.equal(person.score.missed,9); assert.equal(p.sample.quality.base,80);
  assert.equal(gradeWhy(p,person),'No login on any of the 9 workdays, so every part is 0.');
  const none=grade(ben(),[],{quality:{tickets:[],items:[],good:[],bad:[],ratings:[]}}).p; assert.deepEqual([none.scores.quality,none.overall],[0,0],'also with nothing to check in Quality');
});
test('one missed day takes one full day off each part',()=>{
  const all=work.map(d=>step(d)), full=grade(ben(work.map(d=>day(d))),all).p, less=grade(ben(work.slice(1).map(d=>day(d))),all.slice(1));
  near(less.p.scores.quality,80-100/9); near(less.p.scores.attendance,Math.round(full.scores.attendance*8/9*100)/100); near(less.p.scores.productivity,worth(less.p)/9);
  assert.ok(less.p.overall<full.overall); assert.equal(less.p.idle.missed.length,1);
  const [first]=gradeReasons(less.p,less.person); assert.equal(first.text,'no login on 1 of 9 workdays');
  near(qualityWithout({score:60},1,8).score,47.5); near(qualityWithout({score:60},1,26).score,60-100/26); assert.equal(qualityWithout({score:20},4,8).score,0,'Quality stops at 0');
  assert.equal(qualityWithout({score:null},1,8).score,null,'nothing to check stays ungraded while the person worked'); assert.equal(qualityWithout(null,1,8),null); assert.equal(qualityWithout({score:70},0,8).score,70);
});
test('missing a day is never better than being there, for any grade',()=>{
  for(const quality of [0,35,80,100]) for(let n=0;n<=9;n++) {
    const rows=work.map(d=>step(d)), here=k=>grade(ben(work.slice(k).map(d=>day(d,{active:3600,idle:25200}))),rows.slice(k),{quality:facts(quality)}).p.overall;
    if(n) assert.ok(here(n)<=here(n-1),quality+' '+n+': '+here(n)+' after '+here(n-1));
  }
});
test('never a zero: vacation, the day off, a Sunday, a day nobody was tracked, a day before the start, today',()=>{
  const one=(date,member,today=TODAY)=>grade(member,[],{from:date,to:date,today,quality:null});
  const away=ben(); away.calendar.vacation['2026-12-22']=true; away.calendar.off['2026-12-14']='2026-12-16';
  for(const d of ['2026-12-22','2026-12-16','2026-12-20']) { const {p,person}=one(d,away); assert.deepEqual([p.overall,person.score.missed,p.idle.missed.length,p.idle.scheduled.length],[null,0,0,0],d); }
  assert.equal(one('2026-12-21',away).p.overall,0,'a normal workday of the same person is a zero');
  assert.equal(one('2026-12-14',ben()).p.overall,null,'tracking began on December 15');
  const lonely=memberTime(ben(),{from:'2026-12-17',to:'2026-12-17'},TODAY,new Set(['2026-12-16'])); assert.equal(lonely.score.missed,0,'nobody was tracked that day');
  assert.equal(memberTime(ben([],{since:'2026-12-23'}),{from:FROM,to:TO},TODAY,trackedDates([ada])).score.missed,0,'a new account that never signed in');
  const fresh=grade(ben([day('2026-12-22'),day('2026-12-24')],{since:'2026-12-17'}),[step('2026-12-22'),step('2026-12-24')]); assert.deepEqual(fresh.p.idle.missed,['2026-12-23'],'only after the first login of a new account');
  const now=one('2026-12-24',ben(),'2026-12-24'); assert.equal(now.p.idle.missed.length,0); assert.equal(now.person.score.missed,0,'the day is not over');
});
test('today without a login is no grade yet, not a Quality grade',()=>{
  const {p,person}=grade(ben(),[],{from:'2026-12-24',to:'2026-12-24',today:'2026-12-24'});
  assert.equal(p.overall,null); assert.equal(gradeWhy(p,person),'Not signed in yet today. The day counts when it is over.');
  const in2=grade(ben([day('2026-12-24')]),[],{from:'2026-12-24',to:'2026-12-24',today:'2026-12-24'}); assert.ok(in2.p.overall>0 && in2.p.idle.quiet.length===0,'signed in, no work so far: not a zero before the day is over');
});
test('signed in without recorded work: 0 in Productivity, and nothing else',()=>{
  const days=work.map(d=>day(d)), rows=work.slice(2).map(d=>step(d)), {p,person}=grade(ben(days),rows), full=grade(ben(days),work.map(d=>step(d))).p;
  assert.deepEqual([...p.idle.quiet].sort(),work.slice(0,2)); near(p.scores.productivity,worth(p)/9); assert.equal(p.days.filter(d=>d.metrics.productivity.points===0).length,2); assert.equal(p.scores.quality,80); assert.equal(p.scores.attendance,full.scores.attendance);
  assert.ok(gradeWhy(p,person).includes('no recorded work on 2 signed-in days'));
  assert.equal(grade(ben([day('2026-12-15',{logged:3500,active:3500,idle:0})]),[],{from:'2026-12-15',to:'2026-12-15'}).p.idle.quiet.length,0,'under an hour');
  const sunday=grade(ben([day('2026-12-20')]),[],{from:'2026-12-20',to:'2026-12-20'}).p; assert.equal(sunday.scores.productivity,null,'a voluntary Sunday');
  const house=grade(ben(days),work.map(d=>step(d,'ben','warehouse','scan_out'))).p; assert.equal(house.idle.quiet.length,0,'Warehouse work is work');
});
test('work records that could not be read are "not known", never 0',()=>{
  const {p,person}=grade(ben([day('2026-12-15'),day('2026-12-16')]),[step('2026-12-15')],{complete:false});
  assert.deepEqual([p.idle.missed.length,p.idle.quiet.length,p.idle.unread.length],[0,0,8]); assert.equal(p.scores.quality,80); assert.ok(p.scores.productivity>0); assert.equal(p.provisional,true);
  assert.ok(gradeWhy(p,person).endsWith('8 days with no recorded work are not counted yet: the work records could not be read.'));
  assert.equal(idleDays({days:undefined},()=>false,true).missed.length,0);
});
test('recorded work on a day without a login still counts as work',()=>{
  const {p}=grade(ben(),work.map(d=>step(d,'ben','warehouse','scan_out')));
  assert.equal(p.scores.attendance,0); assert.ok(p.scores.productivity>0); assert.equal(p.scores.quality,80); assert.equal(p.idle.missed.length,0);
});
test('idle time counts once, and staying longer never lowers a day',()=>{
  const at=(hours,active)=>dailyScore({date:'2026-12-16',logged:hours*3600,active:active*3600,idle:(hours-active)*3600,times:{first:Date.parse('2026-12-16T14:00Z'),final:Date.parse('2026-12-16T14:00Z')+hours*3600000}});
  assert.equal(at(8,7).points,92.5); assert.equal(at(8,7).deduction,0); assert.equal(at(8,8).points,100);
  for(let active=0;active<=8;active+=.5) for(let hours=Math.max(8,active);hours<14;hours+=.25) assert.ok(at(hours+.25,active).raw>=at(hours,active).raw-1e-9,active+' active, '+hours);
  for(let active=0;active<8;active+=.25) assert.ok(at(9,active+.25).raw>at(9,active).raw,'more active time is always better');
  const before=dailyScore({date:'2026-12-14',logged:43200,active:21600,idle:21600}); assert.ok(before.deduction>0 && before.activity===30,'days before December 15 keep their own rule');
});
test('a late ticket nobody touched earns nothing, a touched one keeps the built-in ticket',()=>{
  assert.deepEqual([untouched({late:1,silent:3}),untouched({late:1,silent:2}),untouched({late:0,silent:9})],[true,false,false]);
  assert.equal(ticketScore({updated:false,late:1,silent:3}),0); assert.equal(ticketScore({updated:false,late:0,silent:3}),60); assert.equal(ticketScore({updated:true,late:1,silent:0}),80); assert.equal(ticketScore({updated:false,late:1,silent:2}),65);
  const dead={score:0,late:4,silent:5}, alive={score:0,late:6,silent:0};
  assert.equal(ticketDay([dead,dead]),0); near(ticketDay([dead,alive]),85/3); near(ticketDay([alive]),42.5,'updated every day, but late'); assert.equal(ticketDay([]),null); assert.equal(freeTicket([]),false);
});
test('the zeros of the team lower the part of its manager',()=>{
  const rows=work.map(d=>step(d,'boss')), boss=()=>grade({...ada,id:'boss'},rows).p, mate=grade(ben(work.map(d=>day(d))),work.map(d=>step(d))).p, gone=grade(ben()).p;
  const [a]=addManagement([boss(),mate],{id:'boss',team:['ben']}), [b]=addManagement([boss(),gone],{id:'boss',team:['ben']});
  assert.equal(b.management.score,0); assert.ok(b.overall<a.overall);
});
test('the reasons add up to the points that are missing',()=>{
  const q={...facts(40),items:[{task:'orange',line:'orange|1',name:'Orange boxes after shipping',label:'Order 1',days:[['2026-12-21',30,1]]}],good:[['2026-12-21',9]],bad:[{date:'2026-12-22',kind:'bill_reopened',label:'Bill 7'}],ratings:[{date:'2026-12-22',points:-10}]};
  const {p,person}=grade(ben(work.slice(2).map(d=>day(d))),work.slice(3).map(d=>step(d)),{quality:q}), sum=gradeReasons(p,person).reduce((n,r)=>n+r.cost,0);
  assert.ok(Math.abs(100-p.overall-sum)<.2,sum+' and '+p.overall); assert.ok(gradeReasons(p,person).some(r=>r.text==='the manager’s scores of the day')); assert.ok(!gradeReasons(p,person,{rating:false}).some(r=>/manager/.test(r.text)));
  addManagement([p,grade(ben([],{id:'cam'})).p],{id:'ben',team:['cam']}); const more=gradeReasons(p,person); assert.ok(more.some(r=>r.text==='the results of the team'));
  assert.ok(Math.abs(100-p.overall-more.reduce((n,r)=>n+r.cost,0))<.3);
});
test('the same figure in the table, the daily report, the report card and My tasks',async()=>{
  const member=ben(work.slice(3).map(d=>day(d))), rows=work.slice(3).map(d=>step(d)), {p,person}=grade(member,rows,{today:'2026-12-31'});
  const lines=new Map(dailyLines(person,p,'2026-12-31').map(l=>[l.day.date,l.line])), missed=lines.get('2026-12-15');
  assert.deepEqual([missed.Status,missed.Productivity,missed['Quality & accuracy'],missed['Personal grade']],['No-show',0,0,0]); assert.ok(lines.get('2026-12-19')['Personal grade']>50);
  const period={kind:'month',name:'December 2026',from:FROM,to:TO}, card=buildCard(p,person,{period});
  assert.equal(card.grade,p.overall); assert.equal(card.why,gradeWhy(p,person,{rating:false})); assert.deepEqual(card.parts.map(x=>x.score),['attendance','productivity','quality'].map(k=>Math.round(p.scores[k]*10+1e-10)/10));
  const line=card.lowered.find(l=>l.area==='Workdays without a login'); assert.equal(line.examples.length,3); assert.ok(line.note.startsWith('3 of 9 workdays'));
  assert.ok(Math.abs(card.lowered.reduce((n,l)=>n+l.cost,0)-(100-p.overall))<.6,'the card adds up'); assert.ok(card.lowered.find(l=>l.area==='Productivity').examples.some(e=>e.text.endsWith('no login on a workday')));
  assert.equal(cleanCard({...card,why:undefined}).why,'','a card sent before this build still opens');
  const all=grade(ben(),[],{today:'2026-12-31'}), zero=buildCard(all.p,all.person,{period}); assert.equal(zero.grade,0); assert.ok(Math.abs(zero.lowered.reduce((n,l)=>n+l.cost,0)-100)<.6);
  const Panel=require('../src/components/WorkGrades').default, people=[member,ada].map(m=>memberTime(m,{from:FROM,to:TO},'2026-12-31',trackedDates([member,ada])));
  const html=renderToStaticMarkup(React.createElement(Panel,{data:{scope:['ben','ada'],rows,incomplete:[],benchmarks:[],history:[],hub:true,warehouse:true,historyReady:true,quality:{people:{ben:facts(),ada:facts()}}},report:[member,ada],members:people,from:FROM,to:TO,today:'2026-12-31'}));
  const plain=html.replace(/&#x27;/g,"'"); assert.ok(plain.includes(gradeWhy(p,person))); assert.ok(plain.includes(String(p.overall))); assert.ok(plain.includes('No login −33.3')); assert.equal((plain.match(/Lowered most by/g)||[]).length,2,'one line for each person');
});
test('a manager and the owner count the same days',async()=>{
  const {workDays}=require('../src/lib/work-grade-server'), users=[{id:'boss',email:'boss@example.org',role:'admin'},{id:'ben',email:'ben@example.org',reports_to:'boss'},{id:'ada',email:'ada@example.org',role:'team'}];
  const db={from:name=>name==='users' ? {select:()=>({eq:()=>({data:users})})} : {select(){return this},order(){return this},eq(){return this},limit(){return this},range:()=>({data:[]}),then:done=>done({data:[]})},
    rpc:name=>name==='session_supervisor_summary_30' ? {data:[ben(),ada]} : {order(){return this},range:()=>({data:[]})}}, warn=console.warn; console.warn=()=>{};
  const out=await workDays(db,{id:'boss',role:'admin'},{},async()=>{throw Error('no feed')}); console.warn=warn;
  assert.deepEqual([...out.tracked].sort(),work); assert.equal(trackedDates([ben()]).size,0,'the own reports alone would hide the missed days');
});
test('My tasks reads the same missed days from the server',async()=>{
  const server=require('./test-work-quality-server-32.cjs'), {ownPage}=require('../src/lib/work-cards-server'), {qualityPeriod}=require('../src/lib/work-quality');
  const {BEN,ADA}=server, w=server.world(), members=[{...ben(work.slice(2).map(d=>day(d))),id:BEN},{...ada,id:ADA}], sent=work.slice(2).map(d=>({person:BEN,day:d,kind:'bill_created',n:2}));
  w.users=[BEN,ADA].map((id,i)=>({id,email:'p'+i+'@example.org',active:true})); w.work_settings_32=[{version:1,own_view:true}]; w.work_report_cards_32=[]; w.work_card_replies_32=[]; w.work_excused_32=[]; w.work_done_32=[]; w.module_permissions=[];
  const db=server.database(w,{rpc:{session_supervisor_summary_30:()=>({data:structuredClone(members)}),work_grade_days_31:()=>({order(){return this},range:()=>({data:sent})})}}), before={fetch:global.fetch,env:{...process.env}}, warn=console.warn;
  Object.assign(process.env,{NEXTRADE_FEED_URL:'https://nextradeindustries.com/api/hub-feed/shipping',NEXTRADE_FEED_TOKEN:'test',NEXTRADE_FEED_ALLOW_LIVE:'yes'}); console.warn=()=>{};
  const read=async ok=>{ global.fetch=async()=>({ok,json:async()=>({version:'16',source:'nextrade-live',ok:true,skipped:[],ambiguous:[],days:[]})}); return (await ownPage(db,BEN,Date.parse('2026-12-25T15:00:00Z'))).quality; };
  try {
    const good=await read(true), blind=await read(false); assert.deepEqual([[...good.missed].sort(),good.scheduled.length],[work.slice(0,2),9]); assert.deepEqual(blind.missed,[],'the Warehouse could not be read: nobody loses for it');
    const screen=workReport(members[0],memberTime(members[0],{from:FROM,to:TODAY},TODAY,trackedDates(members)),sent.map(r=>({...r,date:r.day,source:'hub'})),FROM,TODAY,TODAY,true,[],{quality:good});
    near(qualityWithout(qualityPeriod(good,FROM,TODAY),good.missed.length,good.scheduled.length).score,screen.scores.quality);
  } finally { global.fetch=before.fetch; console.warn=warn; for(const k of ['NEXTRADE_FEED_URL','NEXTRADE_FEED_TOKEN','NEXTRADE_FEED_ALLOW_LIVE']) if(before.env[k]===undefined) delete process.env[k]; else process.env[k]=before.env[k]; }
});

(async()=>{ for(const [name,run] of tests) { try { await run(); } catch(e) { console.error('FAIL '+name); throw e; } } console.log('PASS '+tests.length+' groups: no login, no recorded work, idle time once, untouched tickets, not known, the same figure and the reason line'); })().catch(e=>{ console.error(e); process.exitCode=1; });

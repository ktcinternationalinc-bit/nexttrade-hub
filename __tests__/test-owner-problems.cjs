// v55.83-AKO — problems the owner has to write about (Max 26 Dec 2026: "Issues I send dealing with problems to be resolved. Must be answered
// and resolved promptly"; "if I have to send a message because of issue with order or bill or whatever, it is a negative to the owner and
// slightly affects the manager"), and several people responsible for one (v55.83-AME, Max 29 Dec 2026). Real rules, real server code and real screens with a pretend database. Invented people only.
//   node __tests__/test-owner-problems.cjs
const assert=require('node:assert/strict'), fs=require('fs'), path=require('path');
require('sucrase/register');
const React=global.React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const ROOT=path.join(__dirname,'..'), rd=f=>fs.readFileSync(path.join(ROOT,f),'utf8').replace(/\r\n/g,'\n');
const P=require('../src/lib/chat-problem'), CS=require('../src/lib/chats-server'), Q=require('../src/lib/work-quality');
const {problemDays,problemFacts,responseFacts,asksSomething,onlyThanks}=require('../src/lib/work-responses');
const {scoredGrade}=require('../src/lib/work-grades'), {buildCard}=require('../src/lib/work-cards'), {gradeReasons}=require('../src/lib/grade-why');
const {database,world,people,rows,et,ADA,BEN,CAM}=require('./test-work-quality-server-32.cjs');
const {qualityFacts}=require('../src/lib/work-quality-server');
const {ProblemChoice,ProblemStrip,whoIsResponsible,responsibleWords,BoxResponsible}=require('../src/components/ChatProblem');
const {ChatNewView,ChatListView,MessageBoxesView}=require('../src/components/HubChats');
const {default:Quality,QualityRules}=require('../src/components/QualityGrade');
let n=0; const ok=(name,fn)=>{ const r=fn(); n++; return r; };
const BOSS='eeeeeeee-0000-4000-8000-00000000000e', SAM='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', LEE='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', MGR='cccccccc-cccc-4ccc-8ccc-cccccccccccc', KIM='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const C1='11111111-1111-4111-8111-111111111111', C2='22222222-2222-4222-8222-222222222222';
const mon='2026-12-28',tue='2026-12-29',wed='2026-12-30',thu='2026-12-31',sat='2026-12-26';
const t=(d,h)=>Date.parse(et(d,h)), always=()=>true;
let id=0; const ev=(kind,by,at,person,more)=>({id:++id,kind,person_id:by,at,...(Array.isArray(person) ? {person:person[0],people:person} : {person}),subject:'CHAT:'+C1,...more});

// 1. the record: what is open, what was solved, what was taken back
ok('states',()=>{
  const a=ev('chat_problem',BOSS,et(mon,'09:00'),SAM);
  assert.deepEqual(P.problemsIn([]),[]); assert.equal(P.problemNow([{id:1,kind:'chat_acked',person_id:SAM}]),null);
  assert.deepEqual([P.problemNow([a]).person,P.problemNow([a]).solved],[SAM,null]);
  const s=ev('chat_solved',SAM,et(mon,'11:00')); assert.equal(P.problemNow([s,a]).solved.by,SAM,'in the order of the record, not of the list');
  const no=ev('chat_not_solved',BOSS,et(mon,'12:00')); assert.equal(P.problemNow([a,s,no]).solved,null); assert.equal(P.problemNow([a,s,no]).from,a.at,'the time goes on from the start');
  assert.equal(P.problemsIn([a,s,ev('chat_problem',BOSS,et(tue,'09:00'),SAM)]).length,2,'after a solved one, a new one');
  assert.equal(P.problemsIn([a,ev('chat_problem',BOSS,et(tue,'09:00'),SAM)]).length,1,'still open: the same one');
  const other=P.problemsIn([a,ev('chat_problem',BOSS,et(tue,'09:00'),LEE)]); assert.deepEqual([other.length,other[0].person,other[0].from],[1,LEE,et(tue,'09:00')],'somebody else after all: the first person loses nothing');
  assert.equal(P.problemsIn([a,ev('chat_problem_off',BOSS,et(tue,'09:00'))]).length,0);
  for(const k of P.PROBLEM_KINDS) assert.match(k,/^[a-z_]{2,30}$/,'the database takes it without a change'); });
ok('the words are an answer that asks nothing; "not solved" asks for one',()=>{ assert.ok(!asksSomething(P.SOLVED_WORDS)); assert.ok(!onlyThanks(P.SOLVED_WORDS)); assert.ok(asksSomething(P.NOT_SOLVED_WORDS)); });

// 2. the days it costs
const days=(from,solved,now,works=always)=>problemDays(SAM,from,solved,now,works).map(d=>d.date);
ok('days',()=>{
  assert.deepEqual(days(t(mon,'09:00'),t(mon,'10:00'),t(thu,'12:00')),[mon],'solved the same day: only the day he had to write');
  assert.deepEqual(days(t(mon,'09:00'),null,t(mon,'17:00')),[mon]);
  assert.deepEqual(days(t(mon,'09:00'),t(tue,'08:50'),t(thu,'12:00')),[mon],'eight work hours are free, the night does not count');
  assert.deepEqual(days(t(mon,'09:00'),t(tue,'11:40'),t(thu,'12:00')),[mon],'from eight work hours on it rises (3c); the first day has it all until it is more than that'); assert.deepEqual(days(t(mon,'09:00'),t(tue,'11:41'),t(thu,'12:00')),[mon,tue]);
  assert.deepEqual(days(t(mon,'16:00'),t(tue,'15:30'),t(thu,'12:00')),[mon]);
  assert.deepEqual(days(t(mon,'16:00'),t(tue,'16:30'),t(thu,'12:00')),[mon]); assert.deepEqual(days(t(mon,'16:00'),t(wed,'12:00'),t(thu,'12:00')),[mon,wed]);
  assert.deepEqual(days(t(mon,'09:00'),null,t(thu,'12:00')),[mon,tue,wed,thu],'not solved: every workday');
  assert.deepEqual(days(t(mon,'09:00'),null,t(thu,'12:00'),(p,d)=>d!==tue),[mon,wed,thu],'a day off costs nothing');
  assert.deepEqual(days(t(mon,'20:00'),t(mon,'21:00'),t(tue,'12:00'),(p,d)=>d!==mon),[tue],'written on a day off: it counts on the next workday');
  assert.deepEqual(days(t(sat,'09:00'),null,t(thu,'12:00')),[],'nothing before Sunday 27 December'); assert.deepEqual(days(t(sat,'23:59'),null,t(thu,'12:00')),[]);
  const week=(p,d)=>d!=='2026-12-27', sun='2026-12-27'; assert.deepEqual(days(t(sun,'00:00'),null,t(wed,'12:00'),week),[mon,tue,wed],'written on Sunday 27 December: it costs from Monday (Max 29 Dec: from dec 27th for all)');
  assert.deepEqual(problemDays(SAM,t(sun,'18:00'),t(mon,'10:00'),t(thu,'12:00'),week,true).map(d=>[d.date,d.cost,d.back]),[[mon,10,40]],'and the Sunday is no work time'); assert.equal(Q.problemsStart,sun); assert.equal(Q.answersStart,mon,'messages keep their own first day');
  assert.deepEqual(days(t(thu,'09:00'),null,t(mon,'12:00')),[],'nothing in the future'); });

// 3. who pays: the person responsible, and a quarter for the manager
const users=[{id:BOSS,role:'super_admin'},{id:MGR,role:'admin'},{id:SAM,role:'team'},{id:LEE,role:'team',reports_to:BOSS}];
const facts=(events,env={})=>problemFacts({events,users},{now:t(wed,'17:00'),works:always,counts:always,...env});
ok('who',()=>{
  const a=ev('chat_problem',BOSS,et(mon,'09:00'),SAM), f=facts([a]);
  assert.deepEqual([...f.keys()].sort(),[SAM,MGR].sort());
  assert.deepEqual(f.get(SAM).map(r=>[r.date,r.cost]),[[mon,50],[tue,50],[wed,50]]); assert.deepEqual(f.get(MGR).map(r=>r.cost),[12.5,12.5,12.5]);
  assert.ok(!JSON.stringify([...f]).includes(C1),'the grade names no conversation');
  assert.equal(f.get(SAM)[0].label,'The owner had to write about a problem');
  const own=facts([ev('chat_problem',MGR,et(mon,'09:00'),SAM)]); assert.deepEqual([[...own.keys()],own.get(SAM)[0].label],[[SAM],'The manager had to write about a problem'],'the manager who wrote it himself loses nothing');
  assert.deepEqual([...facts([ev('chat_problem',BOSS,et(mon,'09:00'),LEE)]).keys()],[LEE],'only the manager of that person: Lee reports to the owner');
  const m=facts([ev('chat_problem',BOSS,et(mon,'09:00'),MGR)]); assert.deepEqual([[...m.keys()],m.get(MGR).map(r=>r.cost)],[[MGR],[50,50,50]],'the manager responsible: the full loss once, no quarter on top');
  assert.ok(!facts([a],{works:(p,d)=>p!==MGR}).has(MGR),'the manager on vacation loses nothing');
  assert.equal(facts([a],{counts:l=>l!=='problem|'+a.id}).size,0,'"Does not count" takes it off for both');
  assert.equal(facts([a,ev('chat_problem_off',BOSS,et(mon,'09:05'))]).size,0,'"Not a problem": nothing counts');
  assert.equal(facts([{...a,kind:'chat_acked'}]).size,0); });

ok('whose manager',()=>{ const M=(b,p)=>P.managesPerson({id:MGR,role:'admin',...b},{id:SAM,role:'team',...p});
  assert.ok(M({},{reports_to:MGR}) && M({},{}) && M({},{reports_to:MGR.toUpperCase()})); assert.ok(!M({},{reports_to:BOSS}),'reports to somebody else'); assert.ok(!M({},{id:MGR}) && !M({},{role:'super_admin'}) && !M({},{role:'admin'}));
  assert.ok(!M({role:'team'},{}) && M({role:'team'},{reports_to:MGR}),'a person of the team manages only who reports to that person'); assert.ok(M({role:'super_admin'},{reports_to:LEE}) && M({role:'super_admin'},{role:'super_admin'})); assert.ok(!P.managesPerson(null,{id:SAM}) && !P.managesPerson({id:MGR,role:'admin'},null)); });

// 3b. v55.83-AME: several people responsible for one problem (Max 29 Dec 2026: "i should be able to add more than 1 person to a problem ... they all should be
// penalized or rewarded")
const who=p=>p.people.map(x=>[x.person,x.from,x.line]);
ok('several: the record',()=>{
  const a=ev('chat_problem',BOSS,et(mon,'09:00'),[SAM,LEE]), one=P.problemNow([a]);
  assert.deepEqual([one.person,who(one)],[SAM,[[SAM,a.at,'problem|'+a.id+'|'+SAM],[LEE,a.at,'problem|'+a.id+'|'+LEE]]],'each has an own line, so that one can be taken off without the other');
  const s=ev('chat_problem',BOSS,et(mon,'09:00'),SAM), b=ev('chat_problem',BOSS,et(tue,'10:00'),[SAM,LEE]), both=P.problemNow([s,b]);
  assert.deepEqual([both.id,both.from,both.by,who(both)],[s.id,s.at,BOSS,[[SAM,s.at,'problem|'+s.id],[LEE,b.at,'problem|'+b.id]]],'added later: the time starts then, and the first one keeps the own time');
  const off=P.problemNow([s,b,ev('chat_problem',BOSS,et(wed,'10:00'),LEE)]); assert.deepEqual([off.id,off.person,who(off).length,off.people[0].from],[s.id,LEE,1,b.at],'taken off: gone, the other one stays as it was');
  const back=P.problemNow([s,b,ev('chat_problem',BOSS,et(wed,'10:00'),LEE),ev('chat_problem',BOSS,et(wed,'11:00'),[LEE,SAM])]); assert.equal(back.people[1].from,et(wed,'11:00'),'added again: from then');
  const other=P.problemsIn([s,b,ev('chat_problem',BOSS,et(wed,'10:00'),[KIM])]); assert.deepEqual([other.length,other[0].from,other[0].person],[1,et(wed,'10:00'),KIM],'nobody of before is left: as with one person before');
  const n=P.problemsIn([a,ev('chat_solved',BOSS,et(mon,'10:00')),ev('chat_problem',BOSS,et(tue,'09:00'),SAM)]); assert.deepEqual(n.map(p=>[p.people.length,!!p.solved]),[[2,true],[1,false]],'solved ends it for all; then a new one');
  assert.deepEqual(P.problemNow([ev('chat_problem',BOSS,et(mon,'09:00'),[SAM.toUpperCase(),SAM,LEE])]).people.map(x=>x.person),[SAM,LEE],'each once');
  assert.ok(P.isResponsible(both,LEE.toUpperCase()) && !P.isResponsible(both,KIM) && !P.isResponsible(null,SAM)); assert.deepEqual(P.responsibleIds({person:SAM}),[SAM],'an answer of the copy of before'); });
const row=require('../src/lib/problem-check-server').problemRow, linesOf=require('../src/lib/problem-check-server').problemLines;
ok('several: how it is kept',()=>{ assert.deepEqual(row('chat_problem',C1,BOSS,SAM,3).data,{person:SAM},'one person is written exactly as before'); assert.deepEqual(row('chat_problem',C1,BOSS,[SAM],3),row('chat_problem',C1,BOSS,SAM,3));
  const r=row('chat_problem',C1,BOSS,[SAM,LEE],3); assert.deepEqual(r.data,{person:SAM,people:[SAM,LEE]}); assert.equal(r.token_hash,row('chat_problem',C1,BOSS,[LEE,SAM],3).token_hash); assert.match(r.token_hash,/^[0-9a-f]{64}$/); assert.notEqual(r.token_hash,row('chat_problem',C1,BOSS,SAM,3).token_hash);
  assert.deepEqual(linesOf([{...r,id:4,at:et(mon,'09:00')}])[0].people,[SAM,LEE]); });
ok('several: every one pays the full points, the manager once',()=>{
  const u=[{id:BOSS,role:'super_admin'},{id:MGR,role:'admin'},{id:SAM,role:'team'},{id:LEE,role:'team'}], f=(events,env={})=>problemFacts({events,users:u},{now:t(wed,'17:00'),works:always,counts:always,...env}), cost=(m,p)=>(m.get(p)||[]).map(r=>[r.date,r.cost]);
  const a=ev('chat_problem',BOSS,et(mon,'09:00'),[SAM,LEE]), all=f([a]), days3=[mon,tue,wed];
  assert.deepEqual([cost(all,SAM),cost(all,LEE),cost(all,MGR)],[days3.map(d=>[d,50]),days3.map(d=>[d,50]),days3.map(d=>[d,12.5])],'not divided, and one quarter for both');
  const m=f([ev('chat_problem',BOSS,et(mon,'09:00'),[SAM,MGR])]); assert.deepEqual([cost(m,SAM),cost(m,MGR)],[days3.map(d=>[d,50]),days3.map(d=>[d,50])],'the manager is one of them: the full points once, nothing on top');
  const w=f([ev('chat_problem',MGR,et(mon,'09:00'),[SAM,LEE])]); assert.deepEqual([...w.keys()].sort(),[SAM,LEE].sort(),'the manager wrote it');
  const s=ev('chat_problem',BOSS,et(mon,'09:00'),SAM), b=ev('chat_problem',BOSS,et(tue,'10:00'),[SAM,LEE]), later=f([s,b]); assert.deepEqual([cost(later,SAM).length,cost(later,LEE).map(x=>x[0]),cost(later,MGR)],[3,[tue,wed],days3.map(d=>[d,12.5])],'added on Tuesday: loses from Tuesday');
  const off=f([s,b,ev('chat_problem',BOSS,et(tue,'11:00'),LEE)]); assert.deepEqual([off.has(SAM),cost(off,LEE).length],[false,2],'taken off: loses nothing');
  // "Does not count", person by person
  const no=x=>f([a],{counts:l=>!x.includes(l)}), k=p=>'problem|'+a.id+'|'+p;
  assert.deepEqual([no([k(SAM)]).has(SAM),cost(no([k(SAM)]),LEE).length,cost(no([k(SAM)]),MGR).length],[false,3,3],'only that one'); assert.deepEqual([...no([k(SAM),k(LEE)]).keys()],[],'both excused: nothing for the manager'); assert.deepEqual([...no([k(MGR)]).keys()].sort(),[SAM,LEE].sort(),'the manager alone');
  assert.deepEqual([...f([a,ev('chat_problem',BOSS,et(tue,'09:00'),LEE)],{counts:l=>l!==k(MGR)}).keys()],[LEE],'and it stays so when one person is left');
  for(const l of [k(SAM),k(MGR)]) assert.match(l,/^[a-z][a-z0-9_]{1,47}\|.{1,110}$/,'the owner can take it off with the button of today');
  const lee2=[...u.filter(x=>x.id!==LEE),{id:LEE,role:'team',reports_to:KIM},{id:KIM,role:'team'}], two=problemFacts({events:[a],users:lee2},{now:t(mon,'12:00'),works:always,counts:always}); assert.deepEqual([cost(two,MGR),cost(two,KIM)],[[[mon,12.5]],[[mon,12.5]]],'two managers: each for the own person'); });
ok('solved quickly: a part comes back',()=>{
  const u=[{id:BOSS,role:'super_admin'},{id:MGR,role:'admin'},{id:SAM,role:'team'},{id:LEE,role:'team'}], f=(...events)=>problemFacts({events,users:u},{now:t(thu,'17:00'),works:always,counts:always}), on=(at,p=SAM)=>ev('chat_problem',BOSS,at,p), done=(at,more)=>ev('chat_solved',SAM,at,undefined,more), yes=at=>ev('chat_confirmed',BOSS,at), c=(m,p=SAM)=>(m.get(p)||[]).map(r=>r.cost);
  assert.deepEqual(Q.problemBack,[[2,40],[8,25]]); assert.ok(Q.problemBack.every(([,p])=>p<Q.problemCost),'a problem never pays');
  const nine=et(mon,'09:00');
  assert.deepEqual(c(f(on(nine),done(et(mon,'10:00')))),[50],'pressed, not confirmed: nothing yet'); assert.equal(f(on(nine),done(et(mon,'10:00'))).get(SAM)[0].waits,true);
  const q=f(on(nine),done(et(mon,'10:00')),yes(et(tue,'15:00'))); assert.deepEqual([c(q),c(q,MGR)],[[10],[2.5]],'the time of the press counts, not the time of the yes; the manager in the same way'); assert.deepEqual([q.get(SAM)[0].back,q.get(SAM)[0].within,q.get(MGR)[0].back],[40,2,10]);
  assert.deepEqual(c(f(on(nine),done(et(mon,'11:00'),{hub:'true'}))),[10],'the Hub saw it, two work hours exactly'); assert.deepEqual(c(f(on(nine),done(et(mon,'11:01'),{hub:true}))),[25]); assert.deepEqual(c(f(on(nine),done(et(mon,'17:00'),{hub:true}))),[25],'eight work hours'); assert.deepEqual(c(f(on(nine),done(et(tue,'08:50'),{hub:true}))),[25],'the night does not count');
  assert.deepEqual(c(f(on(nine),done(et(tue,'09:32'),{hub:true}))),[30],'later: a little less comes back with every minute (3c)'); assert.deepEqual(c(f(on(nine),ev('chat_solved',BOSS,et(mon,'10:00'),undefined,{boss:true}))),[10],'the one who wrote it says it is solved'); assert.deepEqual(c(f(on(et(mon,'20:00')),done(et(mon,'21:00'),{hub:true}))),[10]);
  assert.deepEqual(c(f(on(nine),done(et(mon,'10:00')),yes(et(mon,'10:05')),ev('chat_not_solved',BOSS,et(mon,'12:00')))),[50,50,50,50],'"Not solved" takes it back'); assert.deepEqual(c(f(on(nine),done(et(mon,'10:00'),{hub:true}),ev('chat_not_solved',BOSS,et(mon,'12:00')),done(et(mon,'15:00')),yes(et(mon,'16:00')))),[25],'solved again: the whole time from the start');
  assert.deepEqual(c(f(on(nine))),[50,50,50,50]); assert.deepEqual([...f(on(nine),ev('chat_problem_off',BOSS,et(mon,'10:00'))).keys()],[]);
  const two=f(on(nine),on(et(mon,'13:00'),[SAM,LEE]),done(et(mon,'14:00')),yes(et(mon,'14:30'))); assert.deepEqual([c(two),c(two,LEE),c(two,MGR)],[[25],[10],[6.25]],'each from the own start; the manager a quarter of the one who loses more');
  const same=f(on(nine,[SAM,LEE]),done(et(mon,'10:00')),yes(et(mon,'10:30'))); assert.deepEqual([c(same),c(same,LEE),c(same,MGR)],[[10],[10],[2.5]],'the same for each');
  for(const at of ['09:00','10:00','16:00','20:00']) for(const until of ['09:30','12:00','17:00','23:00']) for(const r of f(on(et(mon,at)),done(et(tue,until),{hub:true})).get(SAM)) assert.ok(r.cost>0 && r.cost<=50,'never more back than was taken');
  assert.equal(Q.problemState({cost:10,back:40,within:2,solved:true}),'solved within 2 work hours: 40 of 50 points came back'); assert.equal(Q.problemState({cost:3.125,back:9.375,within:8,solved:true}),'solved within 8 work hours: 9.38 of 12.5 points came back'); assert.equal(Q.problemState({cost:30,back:20,after:8.6,solved:true}),'solved after 8.6 work hours: 20 of 50 points came back'); });

// 3c. v55.83-AMZ: after eight work hours it rises evenly. Before: 25 points at 480 minutes, 100 one minute later (Max 30 Dec 2026: "letting it rise gradually over another period of 8 hours")
ok('the line: no jump after eight work hours, and waiting never makes it cheaper',()=>{
  assert.deepEqual([0,60,120,121,480,512,640,720,960,1200,1440,1920].map(Q.problemPoints),[10,10,10,25,25,30,50,62.5,100,125,150,200],'two whole days cost 100 as before, and three 150');
  for(let m=1;m<=2400;m++) { const step=Q.problemPoints(m)-Q.problemPoints(m-1); assert.ok(step>=0,'cheaper after '+m+' minutes'); if(m>480) assert.ok(step>0 && step<.2,'a jump at '+m); assert.ok(Q.problemOpen(m)>=Q.problemPoints(m) && Q.problemOpen(m)>=Q.problemOpen(m-1) && Q.problemOpen(m)-Q.problemOpen(m-1)<.2); }
  // the days together are always that line, whenever it began, in the morning, at night and over a day off
  const sum=rows=>rows.reduce((n,r)=>n+r.cost,0), week=(p,d)=>d!==tue, H=3600000, worked=(a,b,works)=>{ let n=0; for(const d of [mon,tue,wed,thu]) if(works(SAM,d)) n+=Math.max(0,Math.min(b,t(d,'17:00'))-Math.max(a,t(d,'09:00')))/60000; return n; };
  for(const works of [always,week]) for(const from of [t(mon,'07:00'),t(mon,'09:00'),t(mon,'13:20'),t(mon,'16:59'),t(mon,'20:00')]) { let before=0;
    for(let x=from+600000;x<=t(thu,'17:00');x+=20*60000) { const m=worked(from,x,works), sure=problemDays(SAM,from,x,t(thu,'20:00'),works,true), press=problemDays(SAM,from,x,t(thu,'20:00'),works), open=problemDays(SAM,from,null,x,works);
      assert.ok(Math.abs(sum(sure)-Q.problemPoints(m))<1e-9,'solved after '+m); assert.ok(Math.abs(sum(press)-Q.problemOpen(m))<1e-9,'pressed, not confirmed'); assert.ok(Math.abs(sum(open)-Q.problemOpen(m))<1e-9,'open'); assert.ok(sum(open)>=sum(sure)-1e-9,'solving it never costs more than leaving it'); assert.ok(sum(sure)>=before-1e-9,'waiting never makes it cheaper'); before=sum(sure);
      assert.ok(sure.every(r=>r.cost>0 && works(SAM,r.date)) && sure.filter(r=>r.first).length===1 && (sure[0].back>0)===(m<640)); } }
  const night=x=>sum(problemDays(SAM,t(mon,'12:00'),null,x,always)); assert.equal(night(t(wed,'08:59')),night(t(tue,'17:00')),'nothing overnight, and nothing at midnight'); assert.ok(night(t(wed,'09:01'))-night(t(wed,'08:59'))<.2,'nor when the workday begins'); });
ok('the line: the manager pays a quarter of it, once, also for several people who began at different times',()=>{
  const u=[{id:BOSS,role:'super_admin'},{id:MGR,role:'admin'},{id:SAM,role:'team'},{id:LEE,role:'team'}], f=(now,...events)=>problemFacts({events,users:u},{now,works:always,counts:always}), sum=(m,p)=>(m.get(p)||[]).reduce((n,r)=>n+r.cost,0);
  const one=ev('chat_problem',BOSS,et(mon,'13:00'),SAM), both=ev('chat_problem',BOSS,et(tue,'13:00'),[SAM,LEE]);
  for(const [d,h] of [[mon,'15:00'],[tue,'12:00'],[tue,'17:00'],[wed,'11:00'],[wed,'17:00'],[thu,'17:00']]) { const m=f(t(d,h),one,...(t(d,h)>t(tue,'13:00') ? [both] : [])); assert.ok(Math.abs(sum(m,MGR)-Math.max(sum(m,SAM),sum(m,LEE))/4)<1e-9,d+' '+h+': a quarter of the one who lost most'); }
  const x=f(t(thu,'17:00'),one,both,ev('chat_solved',BOSS,et(wed,'11:00'),undefined,{boss:true})); assert.deepEqual([sum(x,SAM),sum(x,LEE),sum(x,MGR)],[Q.problemPoints(840),25,Q.problemPoints(840)/4],'solved: each by the own time'); assert.ok(x.get(MGR).every((r,i)=>r.label.includes(i ? 'still not solved' : 'had to write') && r.label.endsWith('(as the manager)')));
  const late=f(t(tue,'17:00'),ev('chat_problem',BOSS,et(mon,'09:00'),SAM),ev('chat_solved',BOSS,et(tue,'09:32'),undefined,{boss:true})); assert.deepEqual([late.get(SAM)[0].cost,late.get(SAM)[0].back,late.get(SAM)[0].after,late.get(MGR)[0].cost,late.get(MGR)[0].back,late.get(MGR)[0].after],[30,20,8.6,7.5,5,8.6]); });

// 4. the grade: only ever down, spread over the period, never below zero
const good={tickets:[[mon,90,[{ticket:'TKT-0412',score:90,late:0,silent:0,closed:true}]]],items:[],good:[],bad:[],ratings:[]};
const f1=facts([ev('chat_problem',BOSS,et(mon,'09:00'),SAM),ev('chat_solved',SAM,et(mon,'10:00'))]);
ok('grade',()=>{
  const day=x=>Q.qualityPeriod({...good,...x},mon,mon,1), week=x=>Q.qualityPeriod({...good,...x},mon,'2027-01-02',6);
  const base=day({}).score, sam=day({problems:f1.get(SAM)}), mgr=day({problems:f1.get(MGR)});
  assert.deepEqual([base-sam.score,base-mgr.score],[50,12.5]); assert.ok(Math.abs(week({}).score-week({problems:f1.get(SAM)}).score-50/6)<1e-9);
  assert.equal(day({problems:[]}).score,base); assert.deepEqual([day({}).problemLoss,day({}).wholeLoss],[0,0],'without a problem everything is as before');
  const three=[1,2,3].flatMap(i=>f1.get(SAM).map(r=>({...r,line:'problem|'+i}))); assert.equal(day({problems:three}).score,0); assert.equal(day({problems:three}).problemLoss,base,'never below zero');
  // nothing else of Quality: the same points come off the whole grade, and it is never a new part that lifts it
  const bare=Q.qualityPeriod({tickets:[],items:[],good:[],bad:[],ratings:[],problems:f1.get(SAM)},mon,mon,1);
  assert.deepEqual([bare.score,bare.wholeLoss,bare.adjustment],[null,17.5,0]);
  assert.equal(scoredGrade({attendance:80,productivity:60},bare).overall,scoredGrade({attendance:80,productivity:60},{...bare,wholeLoss:0}).overall-17.5);
  for(const a of [0,40,100]) for(const s of [0,55,100]) for(const l of [0,12.5,50,100]) { const q=Q.qualityPeriod({...good,tickets:[[mon,s,[]]],problems:l?[{line:'x',date:mon,cost:l}]:[]},mon,mon,1);
    assert.ok(scoredGrade({attendance:a,quality:q.score},q).overall<=scoredGrade({attendance:a,quality:s},{...q,wholeLoss:0}).overall,'never lifts a grade'); } });

// 5. what the person and the owner read
ok('screens of the grade',()=>{
  const q=Q.qualityPeriod({...good,problems:f1.get(SAM)},mon,mon,1);
  const p={idle:{missed:[],quiet:[],unread:[],scheduled:[mon]},days:[],id:SAM,name:'Sam',scores:{quality:q.score},weights:Q.qualityWeights,sample:{productivity:{n:0},quality:q},quality:good,overall:q.score};
  const text=x=>renderToStaticMarkup(x).replace(/<[^>]+>/g,' ');
  const mine=text(React.createElement(Quality,{p})); assert.match(mine,/The owner had to write about a problem · −50 that day/); assert.ok(!mine.includes('Does not count'));
  assert.ok(text(React.createElement(Quality,{p,excuse(){}})).includes('Does not count'));
  const card=buildCard(p,{days:[]},{period:{kind:'month',name:'December',from:mon,to:'2026-12-31'}});
  const line=card.lowered.find(l=>l.area==='Problems the owner or the manager had to write about'); assert.equal(line.cost,50); assert.match(line.examples[0].line,/^problem\|\d+$/);
  assert.ok(Math.abs(card.lowered.reduce((s,l)=>s+l.cost,0)-(100-q.score))<.2,'the list adds up to the grade'); assert.ok(card.next.some(x=>x.includes('It is solved')));
  assert.ok(gradeReasons(p,{days:[]}).some(r=>r.text==='a problem the owner or the manager had to write about' && Math.abs(r.cost-50)<.01));
  const rules=text(React.createElement(QualityRules)); for(const w of ['From December 27, 2026','loses 50 points',Q.problemWords,'a quarter of it (12.5 points of the first 50)']) assert.ok(rules.includes(w),w); });

// 6. the server: who may do what, once each, and nothing is changed or deleted
function makeDb() {
  const db={t:{hub_chats:[],hub_chat_members:[],hub_chat_lines:[],hub_loop_events:[],hub_push_subscriptions:[],users:[]},n:100,fail:{},now:Date.parse('2026-12-28T14:00:00Z')};
  db.from=table=>{ const q={f:[],lim:1e6,op:'select'}, get=(r,c)=>r[c]; let one;
    const run=()=>{ db.now+=1000; const all=db.t[table]||[]; if(db.fail[table+':'+q.op]) return {data:null,error:{message:'pretend fault'}};
      let hit=all.filter(r=>q.f.every(f=>f(r)));
      if(q.op==='insert'||q.op==='upsert') { const made=[]; for(const x of [].concat(q.p)) { const r={id:++db.n,at:new Date(db.now).toISOString(),...x};
          if(table==='hub_loop_events' && all.some(e=>e.token_hash===r.token_hash && e.kind===r.kind)) return {data:null,error:{code:'23505'}};
          if(table==='hub_chat_lines' && r.send_key && all.some(l=>l.send_key===r.send_key && l.chat_id===r.chat_id)) return {data:null,error:{code:'23505'}};
          if(table==='hub_chat_members') { if(all.some(m=>m.chat_id===r.chat_id && m.person_id===r.person_id)) continue; Object.assign(r,{read_line_id:0,rang_line_id:0,...x}); }
          if(table==='hub_chats') Object.assign(r,{id:C2,closed_at:null,last_line_id:0,...x}); all.push(r); made.push({...r}); } return {data:made,error:null}; }
      if(q.op==='update') { assert.ok(!['hub_loop_events','hub_chat_lines'].includes(table),table+' is add-only'); hit.forEach(r=>Object.assign(r,q.p)); return {data:hit.map(r=>({...r})),error:null}; }
      if(q.ord) hit=[...hit].sort((a,b)=>(a[q.ord]>b[q.ord]?1:-1)*(q.asc?1:-1));
      return {data:hit.slice(0,q.lim).map(r=>({...r})),error:null}; };
    const w=f=>{ q.f.push(f); return api; }, low=v=>v==null?v:String(v).toLowerCase();
    const api={select:()=>api,insert:p=>{q.op='insert';q.p=p;return api;},upsert:p=>{q.op='upsert';q.p=p;return api;},update:p=>{q.op='update';q.p=p;return api;},
      eq:(c,v)=>w(r=>low(get(r,c))===low(v)),neq:(c,v)=>w(r=>low(get(r,c))!==low(v)),in:(c,l)=>w(r=>l.map(low).includes(low(get(r,c)))),is:(c,v)=>w(r=>(get(r,c)??null)===v),not:(c,o,v)=>w(r=>(get(r,c)??null)!==v),
      lt:(c,v)=>w(r=>Number(get(r,c)||0)<Number(v)),gt:(c,v)=>w(r=>Number(get(r,c)||0)>Number(v)),gte:()=>api,contains:(c,l)=>w(r=>l.every(x=>(get(r,c)||[]).includes(x))),ilike:(c,v)=>w(r=>new RegExp(String(v).split('%').map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('.*'),'is').test(String(get(r,c)??''))),or:()=>w(()=>false),
      order:(c,o)=>{q.ord=c;q.asc=o?.ascending!==false;return api;},limit:x=>{q.lim=x;return api;},maybeSingle:async()=>{const r=run();return {data:r.data?.[0]||null,error:r.error};},then:(a,b)=>Promise.resolve().then(run).then(a,b)};
    return api; };
  db.t.users=[[BOSS,'super_admin'],[SAM,'team'],[LEE,'team'],[MGR,'admin'],[KIM,'team']].map(([i,role])=>({id:i,name:i.slice(0,3),role,active:i!==KIM,reports_to:i===LEE?BOSS:null}));
  db.t.hub_chats=[{id:C1,people:[BOSS,SAM,LEE,KIM].sort(),people_key:'k',started_by:BOSS,closed_at:null,last_line_id:50,subject:'Order 1002-9001'}];
  db.t.hub_chat_members=[BOSS,SAM,LEE,KIM].map(p=>({chat_id:C1,person_id:p,read_line_id:50,rang_line_id:0}));
  db.t.hub_chat_lines=[{id:50,chat_id:C1,person_id:BOSS,kind:'text',body:'Please advise on this matter.',at:'2026-12-28T14:00:00Z'}];
  return db; }
const env={}, NOW=Date.parse('2026-12-28T15:00:00Z');
const mark=(db,me,what,person,boss=me===BOSS)=>CS.markProblem(db,me,boss,C1,what,person,env,NOW,{waitMs:50});
const kinds=db=>db.t.hub_loop_events.filter(e=>P.PROBLEM_KINDS.includes(e.kind)).map(e=>e.kind);

const nameOf=x=>({[SAM]:'Sam',[LEE]:'Lee',[BOSS]:'Boss'})[x]||'', has=(h,m)=>h.includes('data-hub-chats="'+m+'"');
(async()=>{
  await ok('mark',async()=>{ const db=makeDb();
    assert.equal((await mark(db,SAM,'on',LEE)).why,'problem_boss'); assert.equal((await mark(db,SAM,'off')).why,'problem_boss'); assert.equal((await mark(db,LEE,'not_solved')).why,'problem_boss');
    assert.equal((await mark(db,MGR,'solved')).why,'not_yours','somebody who is not in it'); assert.equal((await mark(db,SAM,'solved')).why,'problem_none');
    for(const who of [BOSS,MGR,KIM,'',null]) assert.equal((await mark(db,BOSS,'on',who)).why,'problem_who',String(who));
    assert.equal((await mark(db,BOSS,'nonsense')).why,'bad'); assert.deepEqual(kinds(db),[]);
    const r=await mark(db,BOSS,'on',SAM); assert.deepEqual([r.ok,r.already,r.problem.person,r.problem.solved],[true,false,SAM,null]);
    assert.equal((await mark(db,BOSS,'on',SAM)).already,true); assert.deepEqual(kinds(db),['chat_problem'],'a second press is not a second problem');
    assert.equal(db.t.hub_chat_lines.length,1,'marking it writes no message'); });

  await ok('a manager',async()=>{ const db=makeDb(); for(const list of [db.t.hub_chats[0].people]) list.push(MGR); db.t.hub_chat_members.push({chat_id:C1,person_id:MGR,read_line_id:50,rang_line_id:0});
    assert.equal((await mark(db,MGR,'on',LEE)).why,'problem_boss','Lee reports to somebody else'); assert.equal((await mark(db,MGR,'on',BOSS)).why,'problem_boss'); assert.equal((await mark(db,MGR,'on',KIM)).why,'problem_who'); assert.equal((await mark(db,SAM,'on',LEE)).why,'problem_boss'); assert.deepEqual(kinds(db),[]);
    const r=await mark(db,MGR,'on',SAM); assert.deepEqual([r.ok,r.problem.person,r.problem.by],[true,SAM,MGR]); assert.equal((await mark(db,SAM,'off')).why,'problem_boss'); await mark(db,SAM,'solved'); assert.equal((await mark(db,MGR,'not_solved')).problem.solved,null); assert.equal((await mark(db,MGR,'off')).problem,null);
    await mark(db,BOSS,'on',SAM); for(const [what,who] of [['off'],['on',SAM]]) { const x=await mark(db,MGR,what,who); assert.equal(x.why,'problem_boss','a problem the owner wrote about stays: '+what); }
    assert.equal((await CS.closeChat(db,MGR,C1,NOW,false)).why,'problem_open'); await mark(db,SAM,'solved'); assert.equal((await mark(db,MGR,'not_solved')).why,'problem_boss'); assert.equal((await mark(db,MGR,'on',SAM)).ok,true,'solved: a new one of the manager');
    assert.equal((await CS.closeChat(db,MGR,C1,NOW,false)).ok,true,'the manager who wrote it may close it, and that solves it');
    const db2=makeDb(); db2.fail['users:select']=true; assert.equal((await mark(db2,BOSS,'on',SAM)).why,'read'); });

  await ok('several: who may add and take off',async()=>{ const db=makeDb(), set=(me,list,f,boss=me===BOSS)=>CS.markProblem(db,me,boss,C1,'on',list,env,NOW,{waitMs:50,...f}), now=r=>[r.ok,r.already,P.responsibleIds(r.problem)]; db.t.users.find(u=>u.id===KIM).active=true;
    for(const l of [[],[''],[null],undefined]) assert.equal((await set(BOSS,l)).why,'problem_who','at least one'); assert.equal((await set(BOSS,[SAM,BOSS])).why,'problem_who'); assert.equal((await set(BOSS,[SAM,MGR])).why,'problem_who','not in this conversation'); assert.deepEqual(kinds(db),[]);
    assert.deepEqual(now(await set(BOSS,[SAM,LEE])),[true,false,[SAM,LEE]]); assert.equal((await set(BOSS,[LEE,SAM])).already,true,'the same two in another order'); assert.equal(kinds(db).length,1); assert.deepEqual(db.t.hub_loop_events[0].data,{person:SAM,people:[SAM,LEE]});
    const more=await set(BOSS,[KIM,SAM,LEE],{was:[SAM,LEE]}); assert.deepEqual(now(more),[true,false,[SAM,LEE,KIM]]); assert.ok(Date.parse(more.problem.people[2].from)>Date.parse(more.problem.people[0].from),'since now');
    assert.equal((await set(BOSS,[SAM],{was:[SAM,LEE]})).why,'problem_changed','a screen from before Kim was added takes nobody off'); assert.equal(kinds(db).length,2); assert.equal((await set(BOSS,[SAM,LEE,KIM],{was:[SAM]})).already,true,'nothing to change is no error');
    db.t.users.find(u=>u.id===KIM).active=false; assert.deepEqual(now(await set(BOSS,[SAM,KIM],{was:[SAM,LEE,KIM]})),[true,false,[SAM,KIM]],'who stays is not asked again'); assert.deepEqual(now(await set(BOSS,[SAM],{was:[KIM,SAM]})),[true,false,[SAM]],'somebody who left the company can be taken off'); assert.equal((await set(BOSS,[SAM,KIM])).why,'problem_who');
    assert.deepEqual(now(await set(BOSS,LEE,{one:true})),[true,false,[LEE]],'a screen of the copy of before: one person'); assert.deepEqual(now(await set(BOSS,[SAM],{add:true})),[true,false,[LEE,SAM]],'a new message about it adds, and takes nobody off'); assert.equal((await set(BOSS,[SAM],{add:true})).already,true); assert.equal((await set(BOSS,KIM,{one:true})).why,'problem_who'); assert.equal((await set(BOSS,SAM,{one:true})).why,'problem_changed','a screen that knows one person only does not take the others off');
    assert.equal(db.t.hub_chat_lines.length,1,'it writes no message'); assert.equal((await mark(db,LEE,'solved')).ok,true); assert.equal((await mark(db,BOSS,'confirm')).problem.solved.how,'writer','one press and one yes for all of them'); });
  await ok('several: a manager',async()=>{ const db=makeDb(), set=(me,list,f,boss=me===BOSS)=>CS.markProblem(db,me,boss,C1,'on',list,env,NOW,{waitMs:50,...f}), now=r=>P.responsibleIds(r.problem); db.t.users.find(u=>u.id===KIM).active=true; db.t.hub_chats[0].people.push(MGR); db.t.hub_chat_members.push({chat_id:C1,person_id:MGR,read_line_id:50,rang_line_id:0});
    assert.equal((await set(MGR,[SAM,LEE])).why,'problem_boss','Lee reports to somebody else'); assert.deepEqual(kinds(db),[]); assert.deepEqual(now(await set(MGR,[SAM,KIM])),[SAM,KIM]);
    assert.deepEqual(now(await set(BOSS,[SAM,KIM,LEE])),[SAM,KIM,LEE],'the owner adds Lee to it'); assert.equal((await set(BOSS,[SAM,KIM,LEE,MGR])).why,'problem_who','the one who wrote it does not stand beside them');
    assert.equal((await set(MGR,[SAM,KIM])).why,'problem_boss','and cannot take Lee off'); assert.deepEqual(now(await set(MGR,[SAM,LEE])),[SAM,LEE],'but the own people'); assert.equal((await set(SAM,[LEE])).why,'problem_boss');
    const r=await set(MGR,[SAM,LEE],{}); assert.equal(r.problem.by,MGR,'it is still the problem that manager wrote about');
    const db2=makeDb(); db2.fail['users:select']=true; assert.equal((await CS.markProblem(db2,BOSS,true,C1,'on',[SAM,LEE],env,NOW,{})).why,'read'); });
  await ok('several: the lists and the pop-up',async()=>{ const db=makeDb(); db.t.users.find(u=>u.id===KIM).active=true; await mark(db,BOSS,'on',[SAM,LEE]); db.t.hub_chat_members.forEach(m=>{ m.read_line_id=m.person_id===BOSS?50:0; }); db.t.hub_chat_lines[0].at=new Date(NOW-3600000).toISOString();
    for(const [me,is] of [[SAM,'mine'],[LEE,'mine'],[KIM,'open']]) { const m=await CS.myChats(db,me,true,NOW,[]); assert.deepEqual([m.boxes[0].problem,m.boxes[0].resp,m.list[0].problem,m.list[0].resp],[is,[SAM,LEE],true,[SAM,LEE]]); }
    await mark(db,LEE,'solved'); const after=await CS.myChats(db,SAM,true,NOW,[]); assert.deepEqual([after.list[0].problem,after.list[0].resp],[false,[]]); });

  await ok('solved, not solved, taken back',async()=>{ const db=makeDb(); await mark(db,BOSS,'on',SAM);
    const both=await Promise.all([mark(db,SAM,'solved'),mark(db,LEE,'solved')]); assert.ok(both.every(r=>r.ok));
    assert.deepEqual(kinds(db),['chat_problem','chat_solved'],'two people at once: written down once');
    const s=db.t.hub_chat_lines.filter(l=>l.body===P.SOLVED_WORDS); assert.ok(s.length>=1); assert.equal((await mark(db,SAM,'solved')).already,true);
    const before=db.t.hub_chat_lines.length, no=await mark(db,BOSS,'not_solved'); assert.equal(no.problem.solved,null); assert.equal(no.line.body,P.NOT_SOLVED_WORDS); assert.equal(db.t.hub_chat_lines.length,before+1);
    assert.equal((await mark(db,SAM,'solved')).problem.solved.by,SAM,'solved a second time is written again'); assert.deepEqual(kinds(db),['chat_problem','chat_solved','chat_not_solved','chat_solved']);
    const off=await mark(db,BOSS,'off'); assert.equal(off.problem,null); assert.equal((await mark(db,BOSS,'off')).already,true); });

  await ok('closing',async()=>{ const db=makeDb(); await mark(db,BOSS,'on',SAM);
    assert.equal((await CS.closeChat(db,SAM,C1,NOW,false)).why,'problem_open'); assert.equal(db.t.hub_chats[0].closed_at,null);
    assert.equal((await CS.closeChat(db,BOSS,C1,NOW,true)).ok,true); assert.deepEqual(kinds(db),['chat_problem','chat_solved'],'the owner closing it = solved');
    const db2=makeDb(); assert.equal((await CS.closeChat(db2,SAM,C1,NOW,false)).ok,true,'an ordinary conversation closes as before'); assert.deepEqual(kinds(db2),[]);
    const db3=makeDb(); await mark(db3,BOSS,'on',SAM); db3.fail['hub_loop_events:select']=true; assert.equal((await CS.closeChat(db3,SAM,C1,NOW,false)).why,'read','not known = nothing is closed'); });

  await ok('reading',async()=>{ const db=makeDb(); assert.equal((await CS.openChat(db,SAM,C1)).problem,null); await mark(db,BOSS,'on',SAM);
    assert.equal((await CS.openChat(db,LEE,C1)).problem.person,SAM); assert.equal((await CS.lookChat(db,LEE,C1,50,true,NOW,50)).problem.person,SAM); assert.ok(!('problem' in await CS.lookChat(db,LEE,C1,50,false,NOW,50))); await mark(db,SAM,'solved'); assert.equal((await CS.lookChat(db,LEE,C1,50,false,NOW,50)).problem.solved.by,SAM,'with the line the strip changes at once'); await mark(db,BOSS,'not_solved');
    const list=async()=>(await CS.myChats(db,SAM,true,NOW,[])).list[0].problem; assert.equal(await list(),true); await mark(db,SAM,'solved'); assert.equal(await list(),false);
    db.fail['hub_loop_events:select']=true; assert.equal((await CS.openChat(db,LEE,C1)).problem,undefined,'not known now is not "no problem"'); });

  await ok('the pop-up of the message says so',async()=>{ const db=makeDb(); db.t.hub_chat_members.forEach(m=>{ m.read_line_id=m.person_id===BOSS?50:0; }); db.t.hub_chat_lines[0].at=new Date(NOW-3600000).toISOString();
    const box=async me=>(await CS.myChats(db,me,false,NOW,[])).boxes[0].problem; assert.equal(await box(SAM),''); await mark(db,BOSS,'on',SAM); assert.equal(await box(SAM),'mine'); assert.equal(await box(LEE),'open');
    const see=problem=>renderToStaticMarkup(React.createElement(MessageBoxesView,{front:{id:50,chat:C1,from:BOSS,at:null,start:'Please advise',cut:false,group:true,subject:'Order',problem},behind:[],waiting:1,nameOf,fmtWhen:()=>'',armed:true,busy:false,error:'',onOpen(){},onAck(){},onLater(){},onFront(){}}));
    assert.ok(see('mine').includes('You are responsible')); assert.ok(has(see('open'),'box-problem') && !see('open').includes('You are responsible')); assert.ok(!has(see(''),'box-problem'));
    await mark(db,LEE,'solved'); assert.equal((await CS.myChats(db,SAM,false,NOW,[])).boxes.find(b=>b.id===50).problem,'','solved: no red any more'); });

  await ok('the whole way into the grade',async()=>{ const w=world(); Object.assign(w,{users:[...(w.users||[]).filter(u=>![ADA,BEN,CAM].includes(u.id)),{id:ADA,role:'super_admin',active:true,created_at:et('2026-01-05','09:00')},{id:BEN,role:'team',active:true,created_at:et('2026-01-05','09:00')},{id:CAM,role:'admin',active:true,created_at:et('2026-01-05','09:00')}],
      hub_chat_lines:[],hub_chat_members:[],announcements:[],announcement_acks:[],preload_invoice_asks_1:[],hub_loop_events:[{id:7,kind:'chat_problem',subject:'CHAT:'+C1,person_id:ADA,at:et(mon,'09:00'),person:BEN,data:{person:BEN}}]});
    const all=await qualityFacts(database(w),people,rows,t(mon,'16:00')); assert.deepEqual([all.people[BEN].problems.map(r=>r.cost),all.people[CAM].problems.map(r=>r.cost),all.people[ADA].problems],[[50],[12.5],undefined]); });

  // 7. the screens of Messages
  ok('who is responsible',()=>{ assert.deepEqual(whoIsResponsible([SAM],[]),[SAM]); assert.deepEqual(whoIsResponsible([SAM,LEE],[]),[]); assert.deepEqual(whoIsResponsible([SAM,LEE],[LEE]),[LEE]); assert.deepEqual(whoIsResponsible([SAM,LEE,KIM],[KIM,SAM]),[SAM,KIM]); assert.deepEqual(whoIsResponsible([SAM,LEE],[MGR]),[],'no longer ticked'); assert.deepEqual(whoIsResponsible([],[SAM]),[]); });
  const ppl=[{id:SAM,name:'Sam'},{id:LEE,name:'Lee'}];
  const strip=o=>renderToStaticMarkup(React.createElement(ProblemStrip,{problem:null,boss:false,me:SAM,nameOf,fmtWhen:()=>'Dec 28 9:00 AM',people:ppl,busy:false,onMark(){},...o}));
  ok('strip',()=>{ const open={id:1,person:SAM,by:BOSS,from:et(mon,'09:00'),solved:null}, done={...open,solved:{at:et(mon,'10:00'),by:SAM}};
    assert.equal(strip({people:[]}),'','no problem and nobody of mine: nothing'); assert.ok(has(strip({me:MGR}),'problem-mark') && !has(strip({me:MGR}),'problem-off'),'the manager of somebody in it may say it'); assert.ok(has(strip({boss:true,me:BOSS}),'problem-mark'));
    const mine=strip({problem:open,people:[]}); assert.ok(mine.includes('You are responsible') && has(mine,'problem-solve') && !has(mine,'problem-off') && !has(mine,'problem-again')); assert.ok(!/Quality|الجودة/.test(mine),'what it does to a grade is said only after 48 hours without an answer'); assert.ok(!has(strip({problem:open,me:MGR}),'problem-mark') && has(strip({problem:done,me:MGR}),'problem-mark'),'a manager: a new one only after the owner’s is solved');
    assert.ok(strip({problem:open,me:LEE}).includes('Responsible: Sam'));
    const boss=strip({problem:open,boss:true,me:BOSS}); for(const m of ['problem-solve','problem-who-else','problem-off']) assert.ok(has(boss,m),m);
    const d=strip({problem:done,boss:true,me:BOSS}); assert.ok(d.includes('Problem solved') && has(d,'problem-again') && !has(d,'problem-solve')); assert.ok(!has(strip({problem:done}),'problem-again')); });
  const start=o=>renderToStaticMarkup(React.createElement(ChatNewView,{people:ppl,picked:{[SAM]:true,[LEE]:true},text:'Please advise',subject:'Order',onSubject(){},busy:false,error:'',onToggle(){},onText(){},onStart(){},onBack(){},...o}));
  const off=h=>/data-hub-chats="start"[^>]*disabled/.test(h);
  ok('new conversation',()=>{ assert.ok(!start({}).includes('problem-choice'),'only for the owner'); assert.ok(!off(start({})));
    assert.ok(off(start({problem:{on:true,who:[]},onProblem(){}})),'first say who is responsible'); assert.ok(!off(start({problem:{on:true,who:[LEE]},onProblem(){}}))); assert.ok(!off(start({problem:{on:false,who:[]},onProblem(){}})));
    const two=start({owner:true,problem:{on:true,who:[LEE,SAM]},onProblem(){}}); assert.ok(!off(two)); assert.equal((two.match(/type="checkbox"[^>]*checked/g)||[]).length>=3,true,'both are ticked'); assert.ok(!two.includes('type="radio"') && two.includes('Tick one or more') && two.includes('each person who is responsible'));
    assert.ok(!off(start({picked:{[SAM]:true},problem:{on:true,who:[]},onProblem(){}})),'one person ticked is the one'); });
  ok('new conversation of a manager',()=>{ const mgr=o=>start({owner:false,mayMark:id=>id===SAM,onProblem(){},problem:{on:false,who:[]},...o});
    assert.ok(mgr({}).includes('problem-choice')); assert.ok(!mgr({picked:{[LEE]:true}}).includes('problem-choice'),'nobody of his ticked: he does not see it'); assert.ok(!mgr({picked:{}}).includes('problem-choice')); assert.ok(!mgr({mayMark:()=>false}).includes('problem-choice'),'the team never sees it');
    assert.ok(!off(mgr({problem:{on:true,who:[]}})),'only Sam can be the one'); assert.ok(!off(mgr({picked:{[LEE]:true},problem:{on:true,who:[]}})),'not on the screen, so it does not hold the message'); assert.ok(!mgr({problem:{on:true,who:[]}}).includes('a little against the manager') && start({owner:true,onProblem(){},problem:{on:true,who:[SAM]}}).includes('a little against the manager'));
    assert.ok(start({owner:true,onProblem(){},problem:{on:false,who:[]},picked:{}}).includes('problem-choice')); assert.ok(!/Quality|الجودة/.test(start({owner:true,onProblem(){},problem:{on:true,who:[SAM]}}))); });
  ok('several: the screens',()=>{ const p=(list,more)=>({id:1,person:list[0][0],people:list.map(([person,from])=>({person,from:from||et(mon,'09:00'),line:'x'})),by:BOSS,from:et(mon,'09:00'),solved:null,...more}), both=p([[SAM],[LEE]]), clock=v=>v===et(tue,'10:00') ? 'Dec 29 10:00 AM' : 'Dec 28 9:00 AM', text=h=>h.replace(/<[^>]+>/g,'');
    assert.equal(responsibleWords([SAM,LEE],SAM,nameOf),'You and Lee are responsible'); assert.equal(responsibleWords([SAM,LEE],LEE,nameOf),'You and Sam are responsible'); assert.equal(responsibleWords([SAM,LEE],BOSS,nameOf),'Responsible: Sam and Lee'); assert.equal(responsibleWords([SAM],SAM,nameOf),'You are responsible'); assert.equal(responsibleWords([],SAM,nameOf),''); assert.equal(responsibleWords([KIM],SAM,()=>'Youssef'),'Responsible: Youssef');
    const mine=strip({problem:both,me:LEE,people:[]}); assert.ok(mine.includes('You and Sam are responsible') && mine.includes('ends it for all of you') && !/Quality|الجودة|points/.test(mine)); assert.ok(!has(mine,'problem-who-else'));
    const late=text(strip({problem:p([[SAM],[LEE,et(tue,'10:00')]]),me:LEE,people:[],fmtWhen:clock})); assert.ok(late.includes('since Dec 28 9:00 AM · you since Dec 29 10:00 AM'),late); assert.ok(!text(strip({problem:both,me:LEE,fmtWhen:clock})).includes('you since'));
    const boss=strip({problem:both,boss:true,owner:true,me:BOSS}); assert.ok(boss.includes('Responsible: Sam and Lee') && has(boss,'problem-who-else') && boss.includes('Add or take off people'));
    assert.ok(has(strip({problem:p([[KIM]]),boss:true,owner:true,me:BOSS,people:[{id:SAM,name:'Sam'}]}),'problem-who-else'),'one that can be added'); assert.ok(!has(strip({problem:p([[SAM]]),boss:true,owner:true,me:BOSS,people:[{id:SAM,name:'Sam'}]}),'problem-who-else'),'nobody to add or take off');
    const over=strip({problem:p([[SAM],[LEE]],{solved:{at:et(mon,'10:00'),by:LEE,how:'waiting'}}),boss:true,owner:true,me:BOSS}); assert.ok(over.includes('Responsible: Sam and Lee') && has(over,'problem-confirm'),'the one who confirms it sees for whom'); assert.ok(!has(strip({problem:p([[SAM]],{solved:{at:et(mon,'10:00'),by:SAM,how:'waiting'}}),boss:true,owner:true,me:BOSS}),'problem-were'));
    const pop=(box,me)=>text(renderToStaticMarkup(React.createElement(BoxResponsible,{box,me,nameOf}))); assert.ok(pop({problem:'mine',resp:[SAM,LEE]},SAM).startsWith('You and Lee are responsible')); assert.equal(pop({problem:'open',resp:[SAM,LEE]},KIM),'Responsible: Sam and Lee'); assert.ok(pop({problem:'mine'},SAM).startsWith('You are responsible')); assert.equal(pop({problem:'open'},SAM),'');
    const line=renderToStaticMarkup(React.createElement(ChatListView,{rows:[{id:C1,open:true,people:[BOSS,SAM,LEE],subject:'Order 1002-9001',fresh:0,last:null,problem:true,resp:[SAM,LEE]}],me:LEE,nameOf,fmtWhen:()=>'',known:true,onOpen(){},onNew(){},onName(){}})); assert.ok(has(line,'row-resp') && line.includes('You and Sam are responsible'));
    const rules=text(renderToStaticMarkup(React.createElement(QualityRules))); for(const w of ['each the full points','Solved within 2 work hours, 40 of them come back: it cost 10 in all. Solved within 8 work hours, 25 of them come back: it cost 25 in all. After that it costs a little more with every work minute, evenly: 62.5 in all after 12 work hours, 100 after 16, and 50 more for every further 8 work hours','One day never loses more than 100 points','once for the problem and not once per person','loses nothing']) assert.ok(rules.includes(w),w);
    const five=text(renderToStaticMarkup(React.createElement(require('../src/components/GradeRules5').default))); for(const w of ['Problems count from December 27, 2026, for everybody','Solved within 2 work hours, 40 of them come back: it cost 10 in all. Solved within 8 work hours, 25 of them come back: it cost 25 in all. After that it costs a little more with every work minute, evenly: 62.5 in all after 12 work hours, 100 after 16, and 50 more for every further 8 work hours','Each of them loses the full points']) assert.ok(five.includes(w),w);
    assert.ok(five.includes('once for the problem and not once per person'));
    const q=Q.qualityPeriod({...good,problems:[{line:'problem|9',date:mon,cost:10,back:40,within:2,label:'The owner had to write about a problem',solved:true}]},mon,mon,1), card={idle:{missed:[],quiet:[],unread:[],scheduled:[mon]},days:[],id:SAM,name:'Sam',scores:{quality:q.score},weights:Q.qualityWeights,sample:{productivity:{n:0},quality:q},quality:good,overall:q.score};
    assert.ok(text(renderToStaticMarkup(React.createElement(Quality,{p:card}))).includes('−10 that day · solved within 2 work hours: 40 of 50 points came back')); assert.ok(buildCard(card,{days:[]},{period:{kind:'month',name:'December',from:mon,to:'2026-12-31'}}).lowered.find(l=>l.area.startsWith('Problems')).examples[0].text.includes('40 of 50 points came back')); });
  ok('list',()=>{ const row=problem=>renderToStaticMarkup(React.createElement(ChatListView,{rows:[{id:C1,open:true,people:[BOSS,SAM],subject:'Order 1002-9001',fresh:0,last:null,problem}],me:SAM,nameOf,fmtWhen:()=>'',known:true,onOpen(){},onNew(){},onName(){}})); assert.ok(has(row(true),'row-problem')); assert.ok(!has(row(false),'row-problem') && !has(row(undefined),'row-problem')); });

  ok('wiring',()=>{ const route=rd('src/app/api/chats/route.js'), hc=rd('src/components/HubChats.jsx');
    assert.ok(route.includes("var boss = who.role === 'super_admin';"),'the role comes from the verified sign-in'); assert.ok(!/body\.boss/.test(route));
    assert.ok(hc.includes("prob: { on: box.boss && /^(order|bill):/.test(next), who: [] }"),'ticked by itself only for the owner'); assert.ok(hc.includes('onProblem={setProb} mayMark={mayMark} owner={s.boss}')); assert.ok(hc.includes('return s.boss || managesPerson(row(myId), row(id));'));
    assert.ok(/var resp = isProblem \? whoIsResponsible\(mark, prob\.who\) : null; if \(isProblem && !resp\.length\) \{ return; \}\n    working\.current = true;/.test(hc),'nothing is held before it is known who is responsible'); });
  ok('several: wiring',()=>{ const hc=rd('src/components/HubChats.jsx'), route=rd('src/app/api/chats/route.js'); assert.ok(hc.includes('who ? { people: who, person: who[0], was: was || [] } : {}')); assert.ok(route.includes("'on', body.problem, process.env, Date.now(), { add: true })") && route.includes('was: body.was, one: !Array.isArray(body.people)')); assert.ok(route.includes('problem_changed:')); assert.ok(rd('src/lib/work-quality-server.js').includes('people:data->people,hub:data->>hub'),'the grade reads who, and whether the Hub saw it'); });
  ok("What's New and the runner list",()=>{ assert.ok(rd('src/components/WhatsNewWidget.jsx').includes("v55.83-AKO")); assert.ok(rd('scripts/run-accounting-bank-regression.js').includes('test-owner-problems.cjs')); });
  console.log('PASS '+n+' groups: problems the owner writes about');
})().catch(e=>{ console.error(e); process.exit(1); });

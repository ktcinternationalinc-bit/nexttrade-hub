// The new work grade, 0 to 10: the rules, the jobs, the grade of one person, who sees what, the saves, closing a month and the screen. Invented people only.
const assert=require('node:assert/strict'), path=require('node:path');
require('sucrase/register');
const React=global.React=require('react'), {renderToStaticMarkup}=require('react-dom/server');
const R=require('../src/lib/grade5-rules'), J=require('../src/lib/grade5-jobs'), P=require('../src/lib/grade5-people');
let checks=0; const wrong=[], is=(ok,text)=>{ checks++; if(!ok) wrong.push(text+(Error().stack.split('\n').find((l,i)=>i>2 && l.includes('test-work-grades-5'))||'').replace(/.*cjs:/,'  line ')); };
const near=(a,b,what,by=.05)=>is(Math.abs(a-b)<=by,what+': '+a+' is not '+b), yes=(x,what='yes')=>is(!!x,what), same=(a,b,what='')=>{ let ok=true; try { assert.deepEqual(a,b); } catch { ok=false; } is(ok,what+': '+JSON.stringify(a)+' is not '+JSON.stringify(b)); };
const at=s=>Date.parse(s), ny=(d,h,m=0)=>at(d+'T05:00:00Z')+(h*60+m)*60000;

// ── attendance: 8 hours signed in, 6 of them active ──
const full={signed:8,worked:6,onTime:1};
near(R.attendanceDay(full),100,'a full day'); near(R.attendanceDay({...full,signed:4,worked:3}),50,'half a day'); near(R.attendanceDay({...full,worked:3}),80,'only 3 active hours');
yes(R.attendanceDay({signed:1,worked:.5,onTime:0})>R.attendanceDay({missed:true}),'late is always better than not coming');
near(R.attendanceDay({signed:10,worked:7.5,onTime:1}),120,'two extra hours'); near(R.attendanceDay({signed:14,worked:10.5,onTime:1}),130,'at most three extra hours');
same([0,5,65,180].map(m=>Math.round(100*R.onTime(m/60))),[100,100,0,0],'five minutes are free, an hour and five is the end'); near(R.onTime(35/60),.5,'half way');
near(R.attendanceDay({part:true,signed:5,worked:3.75}),100,'a day of 5 hours'); near(R.attendanceDay({part:true,missed:true}),-50,'a missing one');
same([0,1,2,3].map(h=>R.gone({signed:h})),[1,.5,0,0],'under two hours is partly missed');
// ── a missed day, extra hours and the limits ──
const busy={...full,kept:20,blocks:6}, jobs=Array.from({length:10},()=>({k:'a',p:2,w:1})), g=(days,f={})=>R.grade(days,{jobs,...f});
const month=(missed,f)=>g([...Array.from({length:26-missed},()=>busy),...Array.from({length:missed},()=>({missed:true}))],f).total;
near(month(0),100,'everything done'); near(month(1),month(0)-10-30/26,'one missed day: 10 straight off and its own hours missing'); near(month(1)-month(2),11.15,'every missed day is another 10'); near(month(4)-month(5),11.15,'and another');
const extra=g([...Array.from({length:25},()=>busy),{...busy,signed:10,worked:7.5}]).total; yes(extra>100 && extra<101,'extra hours are extra credit');
near(g([busy,busy],{own:[125],workdays:26}).total-100,125/26,'a 10 from the owner'); near(100-g([busy,busy],{own:[-125],workdays:26}).total,125/26,'a 0 hurts exactly as much');
same([R.DAY_SCORE.length,R.DAY_SCORE[0]+R.DAY_SCORE[10]],[11,0],'the scale of the day score'); same([R.DAY_SCORE[6],R.DAY_SCORE[7],R.oldDayScore(5)],[0,0,0],'6 and 7 change nothing');
yes(g(Array.from({length:26},()=>({missed:true}))).total===0,'nobody came: 0'); yes(g([{signed:.3,worked:.1,onTime:1},...Array.from({length:25},()=>({missed:true}))]).total>=1,'whoever came shows at least 0.1');
near(R.quality({jobs},[{signed:8,worked:6,kept:0,blocks:0}]).score,100,'quality alone'); near(g([{...full,kept:0,blocks:0}]).parts.quality,40,'very little work cannot have a high Quality');
// ── the shown number and its word ──
same([100,107,59.4,60,49.9,80,.4,0,-3].map(R.shown),[10,10,5.9,6,5,8,.1,0,0],'shown'); same([100,85,60,55,49].map(R.word),['Far above standards','Above standards','Meets standards','Below standards','Far below standards'],'words');
// ── jobs ──
same([0,.5,5,20,40].map(R.jobPoints),[2,-1,-2,-4,-6],'by lateness'); near(R.jobScore([2,2,2]),100,'all in time'); near(R.jobScore([-6,-6,-6,-6]),0,'all very late',1);
same(R.meetingWeek(['on','on','on']).points+R.meetingWeek(['on','on','on']).plus,3,'three meetings planned and entered'); same([R.meetingWeek([]).points,R.meetingWeek(['late','late','late']).points,R.meetingWeek(['today']).points],[-12,-6,-8],'missing, late, one of three');
const week=n=>R.ignored(Array.from({length:10},(_,i)=>({k:'a',w:1,due:0,done:i<n ? null : 0})),[30*R.DAY]).points; near(week(10),-12,'nothing done in a week: 12'); near(week(5),-6,'half of it: 6'); near(week(0),0,'all done');
near(R.ignored([{k:'a',w:1,due:0,done:null},{k:'b',w:1,due:0,done:0}],[30*R.DAY]).points,-2,'one single job of one of two responsibilities: a third of its 6');
near(R.ignored([{k:'a',w:1,due:29*R.DAY,done:null}],[30*R.DAY],0,[],1,30*R.DAY).points,0,'late for less than 7 days only warns'); yes(R.ignored([{k:'a',w:1,due:29*R.DAY,done:null}],[30*R.DAY],0,[],1,30*R.DAY).waiting<0,'the warning');
near(R.ignored(Array.from({length:3},()=>({k:'a',w:1,due:0,done:null})),Array.from({length:5},(_,i)=>(30+7*i)*R.DAY)).points,-48,'48 is the most in a month');
const bill=(x,set)=>J.billLines({id:'b1',no:'7',vendor:'Oak Freight',date:'2027-01-04',made:ny('2027-01-05',10),checked:null,wired:null,...x},set), dueDay=l=>new Date(l.due-1-5*3600000).toISOString().slice(0,10);
same(bill({}).map(l=>l.k+' '+dueDay(l)),['bills_checked 2027-01-12','bills 2027-01-12'],'5 business days'); same(dueDay(bill({date:'2026-05-02',made:ny('2026-12-01',9)})[0]),'2027-01-27','dated before June: one month'); same(dueDay(bill({date:'2026-08-02',made:ny('2026-11-01',9)})[0]),'2026-12-27','dated since June and entered long ago: late from 28 December');
same(bill({checked:ny('2027-01-12',15)}).map(l=>l.k),['bills_checked','bills_wire','bills'],'the wire is asked for once it is checked'); same(bill({disputed:true}),[],'a disputed bill waits'); same(bill({},{no:['b']}),[],'no bill at all'); same(bill({checked:1},{bank:['oak']}).map(l=>l.k+' '+(l.done??'')),['bills_checked 1','bills 1'],'paid from the bank: only the check');
const order=x=>J.orderLines({id:'9',release:'R-9',load:[{at:ny('2027-01-04',9),value:'2027-01-07 10:00'}],left:null,sip:null,ship:null,shipday:'',arrival:'',stages:[],exw:true,...x},ny('2027-01-20',12)).map(l=>[l.line.split('|')[1],l.points??(l.done==null ? 'open' : l.done<=l.due ? 'in time' : 'late')].join(' '));
same(order({left:ny('2027-01-06',9),sip:ny('2027-01-06',9),ship:ny('2027-01-07',16),shipday:'2027-01-07'}).slice(0,3),['left in time','sip in time','ship in time'],'the statuses in time'); same(order({ship:ny('2027-01-07',16),shipday:'2027-01-07'}).slice(0,2),['left -4','sip -4'],'skipped');
yes(order({exw:false,needTruck:true,truck:{ok:false}}).some(l=>l==='quote open'),'an order that is not EXW needs its quote'); yes(!order({}).some(l=>/quote/.test(l)),'EXW needs none');
same(J.excuseKey('b12ab|wire'),'b12ab','a bill is taken off as a whole'); same(J.excuseKey('o12|left'),'o12|left','a status alone');
// ── productivity: at most 5 points in any 60 minutes, spread over the day ──
const units=(n,step)=>Array.from({length:n},(_,i)=>({kind:'bill_validated',at:i*step*60000}));
near(P.hoursOfDay(units(20,1)).reduce((s,h)=>s+h.kept,0),5,'20 bills in 20 minutes'); near(P.hoursOfDay(units(20,24)).reduce((s,h)=>s+h.kept,0),20,'20 bills over 8 hours',1.1);
near(R.productivityDay({...full,kept:20,blocks:6}),100,'spread over 6 hours'); near(R.productivityDay({...full,kept:20,blocks:3}),85,'over 3 hours');

// ── the six corrections of 28 December 2026 ──
// 1. A meeting that was entered as a follow-up counts as a meeting.
for(const t of ['Follow-up: Meeting with the owner (Elm Boats)','Follow-up: Metting (Elm (North))','Follow-up: An interview with the manager (Elm)','Visited the factory','Meeting to arrange the prices','Follow-up: زيارة المصنع (علي)','اجتماع مع المهندس']) yes(J.saysMeeting(t),'a meeting: '+t);
for(const t of ['Follow-up: Arrange a meeting with the officer (Elm)','Follow-up: CALL (Meeting Point Ltd)','Follow-up: Deliver the samples (Meeting Point (North))','Call after the visit','Follow-up: Meeting postponed (Elm)','Send the samples before the meeting','Set up a meeting','Metal samples','Meets the deadline','Follow-up: ترتيب اجتماع (علي)','']) yes(!J.saysMeeting(t),'no meeting: '+t);
const entry=(date,title,more={})=>({id:date+title,event_type:'call',event_date:date,event_time:'11:00:00',title,assigned_to:'p',created_at:new Date(ny(date,9)).toISOString(),checked_in_at:new Date(ny(date,12)).toISOString(),completed:true,status:'scheduled',...more});
const looks=(...list)=>J.calendarOf(list,'p').map(e=>e.kind+' '+e.state), metElm='Follow-up: Meeting (Elm)';
same(looks(entry('2026-12-21',metElm)),['meeting today'],'entered on its day'); same(looks(entry('2026-12-21',metElm,{created_at:new Date(ny('2026-12-23',9)).toISOString()})),['meeting new'],'written on a later day'); same(looks(entry('2026-12-21','Follow-up: Arrange a meeting (Elm)')),['call today'],'arranging one stays a call');
same(looks(entry('2027-01-05',metElm)),['call today'],'from January on the person has chosen'); same(looks(entry('2027-01-05',metElm,{event_type:'meeting'})),['meeting today']);
same([J.calendarLine(J.calendarOf([entry('2026-12-21','Meeting',{event_type:'task',checked_in_at:null,completed:false})],'p')[0],'calendar',new Set()),J.calendarLine(J.calendarOf([entry('2026-12-21','Meeting',{event_type:'task'})],'p')[0],'calendar',new Set()).points>0],[null,true],'a task named meeting never costs anything');
same(looks(entry('2026-12-21',metElm),entry('2026-12-21','Elm Boats',{event_type:'visit',checked_in_at:null,completed:false})),['meeting today'],'the same meeting twice counts once, the better one'); same(looks(entry('2026-12-21',metElm),entry('2026-12-21','Elm Boats',{event_type:'visit'})),['visit today'],'as the person chose, when both are as good'); same(looks(entry('2026-12-21',metElm),entry('2026-12-21','Oak',{event_type:'visit',event_time:'15:00:00'})).length,2,'another hour is another meeting'); same(looks(entry('2026-12-21','a',{event_type:'visit'}),entry('2026-12-21','b',{event_type:'visit'})).length,2,'entries nobody guessed stay as they are');
// 2. Work on a day off only adds.
const plainDay={...full,kept:10,blocks:6}, twoDays=[plainDay,plainDay];
near(g(twoDays,{more:10}).parts.productivity-g(twoDays).parts.productivity,10,'extra productivity of a day off'); yes(g(twoDays,{more:10}).total>g(twoDays).total,'and a better grade');
// 3 and 4. Old tickets and disputed bills. One ticket of a person who works Monday to Saturday.
const ticket=(states,more={})=>require('../src/lib/work-quality').ticketDays({made:'2026-11-02',priority:'medium',states:states.map(([day,due,phase='open',owner='p'])=>({day,due,phase,owner})),updates:new Set(),works:(_,d)=>new Date(d+'T12:00:00Z').getUTCDay()!==0,today:'2027-01-09',...more}).map(d=>[d.date.slice(5),d.late,d.silent,d.closed ? 'closed '+d.score : Math.round(d.score)].join(' '));
const later=J.OLD_TICKETS, old=[['2026-12-13','2026-11-20']];
same(later,{before:'2026-12-14',due:'2027-01-04'}); yes(ticket(old).length===24 && ticket(old)[0].startsWith('12-14 1 '),'without the rule everything is as before');
same(ticket(old,{later}).map(x=>x.split(' ').slice(0,3).join(' ')),['01-04 0 1','01-05 1 2','01-06 2 3','01-07 3 4','01-08 4 5','01-09 5 5'],'an old ticket counts from January 4, and is late from the 5th');
same(ticket([['2026-12-13',null]],{later}).length,6,'the day it would have got by itself also counts as old'); same(ticket([['2026-12-13','2026-12-14']],{later}),ticket([['2026-12-13','2026-12-14']]),'due on the 14th is not old');
same(ticket([...old,['2026-12-22','2026-11-20','closed']],{later}),['12-22 0 0 closed 100'],'closing it before that is on time'); yes(ticket([...old,['2027-01-07','2026-11-20','closed']],{later}).at(-1).startsWith('01-07 3 0 closed'),'closing it after that is late');
same(ticket([['2026-12-13','2026-11-20'],['2026-12-21','2026-12-23']],{later})[0].split(' ').slice(0,2),['12-21','0'],'a new date from the person is the date'); yes(ticket([['2026-12-13','2026-11-20'],['2026-12-21','2026-12-23']],{later}).find(x=>x.startsWith('12-24')).startsWith('12-24 1 '),'and it is late after it');
yes(ticket([['2026-12-15','2026-11-20']],{later})[0].startsWith('01-04'),'also when it was handed over later');
const dispute=J.disputesOf([{id:'b1',disputed:true,active:true},{id:'b2',disputed:false,active:true,changed:9},{id:'b3',disputed:false,active:true,changed:70},{id:'b4',disputed:true,active:false,changed:80}],[{bill:'b1',kind:'disputed',at:1,ticket:'BILL-1'},{bill:'b2',kind:'disputed',at:2,ticket:'BILL-2'},{bill:'b2',kind:'dispute_resolved',at:5},{bill:'b3',kind:'disputed',at:6,ticket:'BILL-3'},{bill:'b4',kind:'disputed',at:7,ticket:'BILL-4'},{bill:'b9',kind:'deleted',at:8}]);
same([...dispute],[['BILL-1',[[1,null]]],['BILL-2',[[2,5]]],['BILL-3',[[6,70]]],['BILL-4',[[7,80]]]],'from the dispute until it is settled, taken off or the bill is gone');
const span=[[ny('2026-12-15',10),ny('2026-12-29',15)]], rests=d=>J.disputedOn(span,d); same(['2026-12-14','2026-12-15','2026-12-29','2026-12-30'].map(rests),[false,true,true,false],'every day of the dispute'); same(J.disputedOn([[1,null]],'2027-01-05'),true); same(J.disputedOn(undefined,'2027-01-05'),false);
same(ticket([['2026-12-15','2026-12-18']],{rests}).slice(0,3).map(x=>x.split(' ').slice(0,3).join(' ')),['12-30 1 1','12-31 2 2','01-01 3 3'],'a disputed bill: no day counts, and after it the clock begins again'); yes(ticket([['2026-12-15','2026-12-18']])[4].startsWith('12-19 1 '),'without the dispute it is late');
same(ticket([['2026-12-15','2026-12-18'],['2026-12-26','2026-12-18','closed']],{rests}),['12-26 0 0 closed 100'],'closed during the dispute: on time');
// 5. A pile of one vendor that was entered on one day.
const pile={later:[{vendor:'oak',made:'2026-12-12',due:'2027-01-04'}]}, fromPile=x=>bill({date:'2026-12-01',made:ny('2026-12-12',8),...x},x?.set??pile).map(l=>l.k+' '+dueDay(l));
same(fromPile(),['bills_checked 2027-01-04','bills 2027-01-04'],'the whole pile'); same(fromPile({checked:ny('2026-12-28',9)}),['bills_checked 2027-01-04','bills_wire 2027-01-04','bills 2027-01-04'],'its wire too'); same(fromPile({checked:ny('2027-01-04',9)})[1],'bills_wire 2027-01-06','two days for the wire stay');
same(fromPile({set:{}})[0],'bills_checked 2026-12-18','without the setting as before'); same([fromPile({vendor:'Elm Trucks'})[0],fromPile({made:ny('2026-12-14',8)})[0]],['bills_checked 2026-12-18','bills_checked 2026-12-21'],'another vendor and another day stay'); same(bill({date:'2026-05-02',made:ny('2026-12-12',8)},pile).map(dueDay)[0],'2027-01-27','a later date is never shortened');
// 6. One day weighs the same on the 5th and on the 30th.
same(['2026-12-15','2027-01-31','2027-02-01'].map(J.monthDays),[27,26,24],'the workdays of a whole month'); near(g([busy,busy],{own:[-125],workdays:J.monthDays('2026-12-15')}).total,100-125/27,'a 0 after two days');

// ── a small company in memory ──
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'), [BOSS,OTHER,MAN,ADA,BEN]=[1,2,3,4,5].map(id);
const days=(from,n)=>Array.from({length:n},(_,i)=>new Date(at(from+'T12:00:00Z')+i*R.DAY).toISOString().slice(0,10));
function company() {
  const users=[[BOSS,'Olga Owner','super_admin'],[OTHER,'Sam Second','super_admin'],[MAN,'Mia Manager','admin'],[ADA,'Ada Reed','user'],[BEN,'Ben Cole','user']].map(([id,name,role])=>({id,name,role,email:name.split(' ')[0].toLowerCase()+'@example.com',active:true,created_at:'2026-01-01T00:00:00Z',reports_to:null}));
  const log=[], put=(who,date,h,signed)=>log.push({user_id:who,source:'hub',login_at:new Date(ny(date,h)).toISOString(),logout_at:new Date(ny(date,h+signed)).toISOString(),logout_reason:'user',idle_periods:[]});
  for(const d of days('2026-12-15',60)) if(new Date(d+'T12:00:00Z').getUTCDay()) { put(ADA,d,9,8); put(MAN,d,9,6); if(d!=='2026-12-22' && d!=='2026-12-23') put(BEN,d,11,4); }
  const T={users,preload_boss:[],work_grade_profiles_20:[{person:MAN,overall_manager:true}],work_difficulty_versions:[{id:1,version:1,effective:'2026-12-14',owners:{bill_validated:ADA,crm_update:BEN,wire_signoff_2:MAN},co_owners:{},ratings:{},created_at:'2026-12-14T00:00:00Z'}],
    vendor_bills:Array.from({length:6},(_,i)=>({id:'b'+i+'000000',bill_number:'N-'+i,vendor_name:'Oak Freight',bill_date:i===5 ? '2026-06-20' : '2026-12-14',created_at:'2026-12-14T15:00:00Z',validated_at:i<3 ? '2026-12-16T15:00:00Z' : null,validation_status:i<3 ? 'validated' : 'pending',disputed:false,total_amount:100,record_status:'active'})),
    follow_ups:[{id:'f1',due_date:'2026-12-18',assigned_to:BEN,customer_id:'c1',completed:false,completed_at:null,created_at:'2026-12-10T00:00:00Z'}],customers:[{id:'c1',name:'Elm Boats',restricted:false}]};
  const own=new Set(['work_grade5_settings','work_grade5_months','work_grade5_notes']); let gone=false;
  const query=name=>{
    let list=[...(T[name]||[])], one=false; const q={}, keep=fn=>{ list=list.filter(fn); return q; }, value=(r,k)=>r[k];
    Object.assign(q,{select:()=>q,eq:(k,v)=>keep(r=>value(r,k)===v),neq:(k,v)=>keep(r=>value(r,k)!==v),gte:(k,v)=>keep(r=>value(r,k)>=v),lte:(k,v)=>keep(r=>value(r,k)<=v),gt:(k,v)=>keep(r=>value(r,k)>v),lt:(k,v)=>keep(r=>value(r,k)<v),in:(k,v)=>keep(r=>v.includes(value(r,k))),is:(k,v)=>keep(r=>(value(r,k)??null)===v),
      not:(k,op,v)=>keep(r=>op==='is' ? (value(r,k)??null)!==v : true),or:()=>q,ilike:()=>q,contains:()=>q,order:(k,o)=>{ if(o?.ascending===false) list.reverse(); return q; },limit:n=>{ list=list.slice(0,n); return q; },range:(a,b)=>{ list=list.slice(a,b+1); return q; },maybeSingle:()=>{ one=true; return q; },single:()=>{ one=true; return q; },
      insert:row=>{ if(gone && own.has(name)) return Promise.resolve({error:{code:'42P01',message:'does not exist'}}); const all=T[name]??=[]; if(row.version && all.some(r=>r.version===row.version && r.month===row.month && r.line===row.line && r.person===row.person && r.day===row.day)) return Promise.resolve({error:{code:'23505'}}); all.push({id:all.length+1,created_at:db.stamp,...row}); return Promise.resolve({error:null}); },
      then:(ok,no)=>Promise.resolve(gone && own.has(name) ? {data:null,error:{code:'42P01',message:'relation does not exist'}} : {data:one ? list[0]??null : list.map(r=>({...r})),error:null}).then(ok,no)});
    return q;
  };
  const summary=()=>users.filter(u=>u.role!=='super_admin').map(u=>({id:u.id,name:u.name,since:'2026-01-01',days:days('2026-12-15',60).map(date=>{ const l=log.filter(x=>x.user_id===u.id && x.login_at.slice(0,10)===date), sec=l.reduce((s,x)=>s+(at(x.logout_at)-at(x.login_at))/1000,0); return {date,logged:sec,active:sec*.8,idle:sec*.2,sessions:l.length}; }),calendar:{vacation:{}}}));
  const db={T,stamp:'2026-12-28T12:00:00Z',lose:x=>{ gone=x; },from:query,rpc:name=>{ const answer=list=>{ const q=query('none'), r={data:list,error:null}; q.then=(ok,no)=>Promise.resolve(r).then(ok,no); q.range=(a,b)=>{ r.data=list.slice(a,b+1); return q; }; return q; }; return answer(name==='session_supervisor_summary_30' ? summary() : name==='session_activity_log' ? log : []); }};
  return db;
}
const S=require('../src/lib/grade5-server');
const feed={env:{},fetchImpl:async()=>{ throw Error('no Warehouse here'); }}, NOW=ny('2026-12-28',12), owner={id:BOSS,owner:true};

(async()=>{
  const db=company();
  const read=(who,more={})=>S.gradesFor(db,who,{now:NOW,...feed,...more});
  // ── before the tables are there, and before the first settings line ──
  db.lose(true); same([(await read(owner)).ready,(await read(owner)).sees,(await read({id:ADA})).sees],[false,true,false],'without the tables nobody sees a grade'); same(await S.hasOwnGrade(db,ADA),false); same(await S.closeMonths(db,{now:ny('2027-01-09',1),...feed}),[]);
  db.lose(false); same((await read(owner)).ready,false,'an empty table is still off');
  db.T.work_grade5_settings=[{version:1,settings:{show:'owner'},changed_by:null,created_at:'2026-12-28T00:00:00Z'}];
  // ── the owner: everybody, best to worst ──
  const all=await read(owner), of=n=>all.people.find(p=>p.name.startsWith(n));
  same([all.month,all.from,all.to,all.last,all.official],['2026-12','2026-12-14','2026-12-31','2026-12-27',false],'December from the 14th, today not yet'); same(all.people.length,3,'everybody who answers for something');
  yes(all.people.every((p,i)=>!i || all.people[i-1].total>=p.total),'best to worst'); same(all.people.map(p=>p.place),[1,2,3],'places'); yes(of('Ada').shown>of('Ben').shown,'full days beat short and missed ones');
  near(of('Ben').numbers.missedDays,3,'the 14th, the 22nd and the 23rd'); same(of('Ada').days.filter(d=>d.missed).map(d=>d.date),['2026-12-14'],'nobody signed in on the 14th here');
  for(const p of all.people) { const n=p.numbers, sum=.4*p.parts.quality+.3*p.parts.productivity+.3*p.parts.attendance-n.missed+n.ignored+n.meetings+n.up-n.down+n.hidden; near(sum,p.own,'the parts add up to the grade of '+p.name,.4); }
  near(of('Mia').total,.8*of('Mia').own+.2*(of('Ada').own+of('Ben').own)/2,'a manager: 80% own work, 20% the team',.15);
  const bills=of('Ada').duties.find(d=>d.k==='bills_checked'); same([bills.n,bills.plus,bills.lines.map(l=>l.label+' '+l.url)[0]],[6,3,'Bill N-3 · Oak /?bill=b3000000'],'every minus names its bill and opens it'); same(of('Ben').duties.find(d=>d.k==='followups').lines[0].label,'Follow-up with Elm Boats, due Dec 18');
  same(all.late.map(b=>[b.line,b.days]),[['bb5000000',177]],'bills entered long after their date');
  // ── who sees what ──
  same([(await read({id:MAN})).sees,(await read({id:ADA})).sees,(await read({id:OTHER})).sees,(await read(owner,{self:true})).sees],[false,false,false,false],'a trial is only for the owner');
  db.T.work_day_ratings_32=[{id:1,person:ADA,day:'2026-12-18',version:1,points:-10,note:'secret reason',changed_by:BOSS,created_at:'2026-12-19T00:00:00Z'}];
  same(await S.saveSet5(db,BOSS,{version:1,show:'managers'},NOW),{status:200,version:2}); same((await S.saveSet5(db,BOSS,{version:1,show:'all'},NOW)).status,409,'two windows');
  const man=await read({id:MAN}); same(man.people.map(p=>p.name),['Ada Reed','Ben Cole','Mia Manager'],'a manager: by name'); yes(!JSON.stringify(man).includes('secret reason') && man.people.every(p=>!('place' in p)) && !man.settings && !man.late,'no places, no reasons, no settings');
  same([(await read({id:ADA})).sees,(await read({id:OTHER})).sees],[false,false],'the others not yet, also not a second super admin');
  await S.saveSet5(db,BOSS,{version:2,show:'all'},NOW);
  const ada=await read({id:ADA}); same(ada.people.map(p=>p.name),['Ada Reed'],'everybody only themselves'); yes(!('place' in ada.people[0]) && ada.people[0].ratings[0].score===3 && !JSON.stringify(ada).includes('secret reason'),'a note from before the switch stays with the owner, the score is part of the grade'); near(ada.people[0].ratings[0].worth,R.oldDayScore(3)/27,'a score from before the switch keeps its meaning'); same(await S.hasOwnGrade(db,ADA),true); same((await read({id:OTHER})).sees,false);
  same((await read({id:MAN},{self:true})).people.map(p=>p.name),['Mia Manager']);
  same(db.T.work_grade5_settings.at(-1).settings.switched,new Date(NOW).toISOString(),'the new scale of the day scores begins when others see the grade');
  // ── the saves ──
  same((await S.saveScore5(db,BOSS,{person:BEN,day:'2026-12-24',score:10,note:'',version:0},NOW)).status,400,'a score needs its reason');
  const before=(await read(owner)).people.find(p=>p.id===BEN); db.stamp='2026-12-28T17:30:00Z'; same((await S.saveScore5(db,BOSS,{person:BEN,day:'2026-12-24',score:10,note:'Saved a customer',version:0},NOW)).status,200);
  same((await read({id:BEN})).people[0].ratings.map(r=>r.note),['Saved a customer'],'the reason of a new score is read by the person'); yes(!JSON.stringify(await read({id:MAN})).includes('Saved a customer'),'and not by the manager');
  near((await read(owner)).people.find(p=>p.id===BEN).numbers.up-before.numbers.up,125/27,'a 10 on the new scale, divided by all 27 workdays of December',.1);
  const up=(await read(owner)).people.find(p=>p.id===BEN); await S.saveScore5(db,BOSS,{person:BEN,day:'2026-12-28',score:10,note:'Today was great',version:0},NOW); const now=(await read(owner)).people.find(p=>p.id===BEN); same([now.numbers.up,now.ratings.at(-1).later,now.ratings.length],[up.numbers.up,true,up.ratings.length+1],'a score for today is shown and counts when the day is over');
  const line=bills.lines[0].line; same((await S.saveNote5(db,ADA,{kind:'wrong',month:'2026-12',line,name:'Bill N-3',words:'x'},NOW)).status,400); same((await S.saveNote5(db,ADA,{kind:'wrong',month:'2026-12',line,name:'Bill N-3',words:'It came twice'},NOW)).status,200); same((await S.saveNote5(db,ADA,{kind:'wrong',month:'2026-12',line,name:'Bill N-3',words:'It came twice'},NOW)).status,409,'once is enough');
  same((await S.saveNote5(db,OTHER,{kind:'wrong',month:'2026-12',line,name:'x',words:'not mine'},NOW)).status,403); same((await S.saveNote5(db,ADA,{kind:'wrong',month:'2026-12',line:'<b>',name:'x',words:'strange'},NOW)).status,400);
  same([(await read({id:BEN})).notes.length,(await read({id:MAN})).notes.length,(await read(owner)).notes.length],[0,0,1],'nobody but the owner reads the notes of somebody else'); same((await S.answerNote(db,BOSS,{note:1,accepted:false,words:''})).status,400,'a No needs its reason'); same((await S.answerNote(db,BOSS,{note:1,accepted:true,words:'Right'})).status,200); same((await S.answerNote(db,BOSS,{note:1,accepted:true,words:'Right'})).status,409);
  const after=(await read(owner)).people.find(p=>p.id===ADA); same(after.duties.find(d=>d.k==='bills_checked').n,5,'the bill is off the list, with both of its steps'); same((await read(owner)).excused.map(e=>e.line),['bb3000000']);
  same((await S.saveExcuse5(db,BOSS,{line:'bb3000000',name:'Bill N-3',counts:true})).status,200); same((await read(owner)).people.find(p=>p.id===ADA).duties.find(d=>d.k==='bills_checked').n,6,'and back again');
  db.stamp='2026-12-17T12:00:00Z'; same((await S.saveNote5(db,ADA,{kind:'waiting',month:'2026-12',line:'bb4000000',name:'Bill N-4',words:'The vendor sends a new one'},NOW)).status,200); same((await read(owner)).people.find(p=>p.id===ADA).duties.find(d=>d.k==='bills_checked').lines.length,2,'the clock of a waiting job stands still');
  const wait=db.T.work_grade5_notes.at(-1).id; same((await S.endWaiting(db,BEN,{note:wait})).status,404); db.stamp='2026-12-28T17:00:00Z'; same((await S.endWaiting(db,ADA,{note:wait})).status,200); same((await S.endWaiting(db,ADA,{note:wait})).status,409);
  same((await S.saveSet5(db,BOSS,{version:3,managed:[MAN]},NOW)).status,400,'nobody is in the own team'); same((await S.saveSet5(db,BOSS,{version:3,managed:[ADA]},NOW)).status,200); near((await read(owner)).people.find(p=>p.id===MAN).team,(await read(owner)).people.find(p=>p.id===ADA).own,'the team is who the owner chose',.1);
  same((await S.saveSet5(db,BOSS,{version:4,duty:'bills_checked',people:[BEN]},ny('2027-01-10',12))).status,200); same(db.T.work_grade5_settings.at(-1).settings.duties.map(d=>[d.from,d.of.bills_checked]),[['2026-12-14',[ADA]],['2027-02-01',[BEN]]],'a new responsible person counts from the next month'); same((await S.saveSet5(db,BOSS,{version:5,duty:'constructor',people:[]},NOW)).status,400);
  // ── closing ── on the 8th, once, and never while the Warehouse is silent
  same(await S.closeMonths(db,{now:ny('2027-01-07',23),...feed}),[],'late entries still count on the 7th'); same((await S.closeMonths(db,{now:ny('2027-01-08',1),...feed})).map(r=>r.month+' '+r.status),['2026-12 200']); same(await S.closeMonths(db,{now:ny('2027-01-09',1),...feed}),[],'once');
  const kept=db.T.work_grade5_months[0].snapshot; yes(!('notes' in kept) && kept.people.length===3,'the closed month'); db.T.vendor_bills[3].validated_at='2027-01-20T12:00:00Z'; db.T.vendor_bills[3].validation_status='validated';
  const closed=await read(owner,{now:ny('2027-01-21',12),month:'2026-12'}); same(closed.people.map(p=>p.total),[...kept.people].sort((a,b)=>b.total-a.total).map(p=>p.total),'nothing changes any more'); yes(closed.closed,'and the page says so');
  for(const save of [S.saveNote5(db,ADA,{kind:'wrong',month:'2026-12',line:'bb5000000',name:'x',words:'too late'},ny('2027-01-21',12)),S.saveScore5(db,BOSS,{person:BEN,day:'2026-12-26',score:9,note:'too late',version:0},ny('2027-01-21',12))]) same((await save).status,409,'a closed month takes no more saves');
  same((await S.closeAgain(db,BOSS,{month:'2026-12',version:1,note:''},feed)).status,400); same((await S.closeAgain(db,BOSS,{month:'2026-12',version:1,note:'The Hub was down on the 18th'},feed)).status,200); same(db.T.work_grade5_months.map(m=>m.version),[1,2],'the old one stays');
  const blind=company(); blind.T.work_grade5_settings=[{version:1,settings:{show:'owner'},created_at:''}]; const rpc=blind.rpc; blind.rpc=(n,p)=>{ if(n!=='session_activity_log') return rpc(n,p); const q=rpc(n,p), r=q.range; q.range=(a,b)=>{ const x=r(a,b), t=x.then; x.then=(ok,no)=>t(v=>ok({...v,data:v.data.map(l=>l.user_id===ADA ? {...l,source:'warehouse'} : l)}),no); return x; }; return q; };
  // Money entries whose amounts are hidden in the record still count as work: only who, when and which line are read. The same line twice counts once.
  const cash=company(); cash.T.work_grade5_settings=[{version:1,settings:{show:'owner'},changed_by:null,created_at:'2026-12-28T00:00:00Z'}]; cash.T.audit_log=['m1','m2','m3','m3'].map((r,i)=>({id:i+1,created_at:new Date(ny('2026-12-16',12+i/2)).toISOString(),changed_by:BEN,table_name:'treasury',action:'create',record_id:r,old_values:null,new_values:{cash_in:'***'}}));
  const work=async d=>(await S.gradesFor(d,owner,{now:NOW,...feed})).people.find(p=>p.id===BEN).days.find(x=>x.date==='2026-12-16'), plain=company(); plain.T.work_grade5_settings=cash.T.work_grade5_settings; const [w0,w1]=[await work(plain),await work(cash)];
  same([w0.counts.egypt_treasury??0,w1.counts.egypt_treasury],[0,3],'money entries with hidden amounts count, each once'); yes(w1.p>w0.p,'and give productivity');
  const half=await S.gradesFor(blind,owner,{now:NOW+1,...feed}); if(half.people.find(p=>p.id===ADA)?.waiting) { same([half.people.map(p=>p.place),half.complete],[[null,null,null],false],'Warehouse work that cannot be read: the grade waits, and nobody has a place'); yes(half.people.every((p,i)=>!i || half.people[i-1].total>=p.total),'still best to worst'); same((await S.closeMonths(blind,{now:ny('2027-01-09',2),...feed}))[0].status,503,'and the month stays open'); } else throw Error('the Warehouse case did not run');

  // ── the six corrections, from the records to the page ──
  const with6=async change=>{ const d=company(); d.T.work_grade5_settings=[{version:1,settings:{show:'owner'},changed_by:null,created_at:'2026-12-28T00:00:00Z'}]; change?.(d.T); const r=await S.gradesFor(d,owner,{now:NOW,...feed}); return n=>r.people.find(p=>p.name.startsWith(n)); };
  const base6=await with6(), stampAt=(d,h)=>new Date(ny(d,h)).toISOString();
  const sunday=await with6(T=>{ T.audit_log=['m1','m2','m3','m4','m5','m6'].map((r,i)=>({id:i+1,created_at:stampAt('2026-12-20',11+i),changed_by:BEN,table_name:'treasury',action:'create',record_id:r,old_values:null,new_values:{cash_in:'***'}})); }), off=sunday('Ben').days.find(d=>d.date==='2026-12-20');
  same([off.off,off.missed,off.counts.egypt_treasury],[true,false,6],'the Sunday is on the page as a day off'); near(sunday('Ben').parts.productivity-base6('Ben').parts.productivity,off.p/12,'its work is shared over the 12 workdays so far',.1); yes(off.p>0 && sunday('Ben').own>=base6('Ben').own && !base6('Ben').days.some(d=>d.off),'it only adds, and nobody owes a Sunday'); same(sunday('Ben').numbers.missedDays,base6('Ben').numbers.missedDays);
  const holds=(T,number,due,day='2026-12-15')=>{ const n=(T.tickets??=[]).length+1; T.tickets.push({id:'t'+n,ticket_number:number,title:'Ask for the papers',status:'Open',priority:'medium',created_at:stampAt(day,9),assigned_to:BEN}); (T.ticket_grade_states_22??=[]).push({seq:n,ticket:'t'+n,recorded:stampAt(day,9),owner_id:BEN,due,phase:'open'}); };
  const count=async f=>(await with6(f))('Ben').tickets;
  same([(await count(T=>holds(T,'TKT-1','2026-12-18'))).map(t=>t.label),await count(T=>holds(T,'TKT-1','2026-12-01'))],[['Ticket TKT-1'],[]],'an old ticket does not count before January 4');
  const quarrel=T=>{ holds(T,'BILL-1','2026-12-18'); T.vendor_bills[4].dispute_ticket_id='t1'; T.vendor_bills[4].disputed=true; T.vendor_bill_events=[{id:1,bill_id:T.vendor_bills[4].id,kind:'disputed',ticket:'BILL-1',created_at:stampAt('2026-12-15',9)}]; };
  same([(await count(quarrel)).length,(await count(T=>{ quarrel(T); T.vendor_bills[4].disputed=false; T.vendor_bill_events.push({id:2,bill_id:T.vendor_bills[4].id,kind:'dispute_resolved',ticket:null,created_at:stampAt('2026-12-22',12)}); })).length],[0,1],'a disputed bill: its ticket counts again once it is settled');
  const piled=await with6(T=>{ T.work_grade5_settings[0].settings.later=[{vendor:'Oak',made:'2026-12-14',due:'2027-01-04'}]; }), due=p=>p('Ada').duties.find(d=>d.k==='bills_checked'); yes(due(base6).lines.length>0 && !due(piled)?.lines.length,'a pile with its own date is not late yet');
  const talk=type=>T=>{ T.calendar_events=[{...entry('2026-12-21',metElm,{assigned_to:BEN}),event_type:type}]; }, plus6=p=>p('Ben').duties.map(d=>d.k+' '+d.plus).join(); same(plus6(await with6(talk('call'))),plus6(await with6(talk('meeting'))),'a follow-up that was a meeting counts like one');

  // ── the page behind /api/grades ──
  let who={userId:ADA,role:'user',db}; const guard=require.resolve('../src/lib/route-guards'), own=require.resolve('../src/lib/alert-rules-server');
  require.cache[guard]={id:guard,filename:guard,loaded:true,exports:{requireSignedIn:async()=>who,isCronCall:()=>false}}; require.cache[own]={id:own,filename:own,loaded:true,exports:{ownerCheck:async(d,x)=>({ok:x===BOSS})}};
  const route=require('../src/app/api/grades/route'), post=body=>route.POST(new Request('http://x/api/grades',{method:'POST',body:JSON.stringify(body)})).then(async r=>[r.status,await r.json()]), get=q=>route.GET(new Request('http://x/api/grades'+q)).then(async r=>[r.status,await r.json()]);
  for(const action of ['score','excuse','answer','settings','again']) same((await post({action}))[0],403,action+' is only for the owner'); same((await post({action:'constructor'}))[0],400); same((await post([]))[0],400);
  who={userId:OTHER,role:'super_admin',db}; same((await post({action:'settings',version:1,show:'all'}))[0],403,'a second super admin is not the owner'); who={userId:ADA,role:'accountant',db}; same((await get(''))[0],403); who={error:'Sign in',status:401}; same((await get(''))[0],401);

  // ── the screen ──
  const Screen=require('../src/components/Grades5').default, {Person}=require('../src/components/Grades5'), draw=(first,more)=>renderToStaticMarkup(React.createElement(Screen,{first,...more}));
  const fresh=company(); fresh.T.work_grade5_settings=[{version:1,settings:{show:'all'},created_at:''}]; const page=(w,m)=>S.gradesFor(fresh,w,{now:NOW+2,...feed,...m}), big=await page(owner), mine=await page({id:ADA},{self:true}), team=await page({id:MAN});
  const html=draw(big); for(const t of ['Only you see this order','Ada Reed','Ben Cole','Mia Manager','Best to worst','Your','Settings','Bills entered long after their date · 1','December is practice']) yes(html.includes(t),t); yes(html.indexOf(big.people[0].name)<html.indexOf(big.people[1].name),'the best first');
  const m=draw(team); yes(m.includes('By name') && !m.includes('Only you see') && !m.includes('Settings<'),'a manager sees no order and no settings'); const s=draw(mine,{self:true}); yes(s.includes('My grade') && s.includes('How this grade is made') && !s.includes('Ben Cole') && !s.includes('Give a score'),'the own page'); same(draw({...big,sees:false}),'','nothing to see, nothing drawn');
  const every=renderToStaticMarkup(React.createElement(Person,{p:big.people.find(p=>p.id===ADA),ctx:{data:big,self:false,workdays:12,save(){},onOpen(){}}})); for(const t of ['Missed days without an excuse','Together, out of 100','Give a score for one day','Day by day']) yes(every.includes(t),t); yes(!/undefined|NaN|\[object/.test(html+m+s+every),'no broken words');
  const rules=renderToStaticMarkup(React.createElement(require('../src/components/GradeRules5').default)); yes(rules.includes('40% Quality, 30% Productivity and 30% Attendance') && !/undefined|NaN/.test(rules),'the rules in words'); for(const t of ['December 14, 2026','January 4, 2027','disputed bill','Sunday','all workdays of the month']) yes(rules.includes(t),'the rules name: '+t); const lazy=renderToStaticMarkup(React.createElement(Person,{p:sunday('Ben'),ctx:{data:big,self:false,workdays:27,save(){},onOpen(){}}})); yes(lazy.includes('Day off, extra') && !/undefined|NaN/.test(lazy),'a day off in Day by day'); yes(!/employees? can read|admin can read/i.test(html+rules));
  if(wrong.length) { console.log(wrong.join('\n')); console.log(wrong.length+' of '+checks+' wrong'); process.exit(1); }
  console.log('PASS '+checks+' checks: rules, jobs, the six corrections, one month of a small company, who sees what, saves, closing, route and screen');
  process.exit(0);
})().catch(error=>{ console.error(error); process.exit(1); });

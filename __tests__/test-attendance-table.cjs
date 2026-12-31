// v55.83-AND: the one attendance screen. The real answers of the server for every kind of person, the same numbers as in the grade, and the real screen. Invented people only.
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const {who,company,server,cairo}=require('./helpers/attendance-company.js');
const React=global.React=require('react'), {renderToStaticMarkup}=require('react-dom/server'), {transform}=require('sucrase');
const R=require('../src/lib/grade5-rules');
let n=0; const yes=(x,m)=>{ assert.ok(x,m); n++; }, same=(a,b,m)=>{ assert.deepEqual(a,b,m); n++; };
const src=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8').replace(/\r\n/g,'\n'), H=3600, first=l=>l.map(x=>x.name.split(' ')[0]).sort();
const report=(from,to)=>'session-activity?report=1&from='+from+'&to='+to, ALL=report('2026-12-14','2026-12-30');
// Every key anywhere in an answer.
const keys=x=>x && typeof x==='object' ? (Array.isArray(x) ? [] : Object.keys(x)).concat(...Object.values(x).map(keys)) : [];
const graded=x=>[...new Set(keys(x))].filter(k=>/score|grade|points|rating|quality|productiv|place|minus|bonus/i.test(k));

(async()=>{
  const db=company(), ask=server(db), all=await ask(who.OLGA,ALL), of=(r,k)=>r.members.find(m=>m.id===who[k]), day=(p,d)=>p.days.find(x=>x.date===d);

  // ── the owner: everybody, one score from 0 to 10, and it is the attendance of the grade ──
  same([all.status,all.owner,all.from,all.last,all.today,all.blank],[200,true,'2026-12-14','2026-12-29','2026-12-30',[]]); same(all.members.length,10);
  const month=await ask(who.OLGA,'grades'); same(month.people.length,5);
  for(const g of month.people) { const p=all.members.find(m=>m.id===g.id); same(p.score,R.shown(Math.max(0,g.parts.attendance)),'the screen and the grade say the same about '+g.name); same(p.total.owed,g.days.filter(d=>!d.off && !d.vacation).length,'and count the same days'); }
  yes(all.members.filter(m=>m.score!=null).every(m=>m.score>=0 && m.score<=10)); same(first(all.members.filter(m=>m.score!=null)),['Ada','Ben','Cal','Ivy','Mia'],'only who is graded has a score');
  // ── every percent is of the hours a person owes ──
  const ada=of(all,'ADA').total, ben=of(all,'BEN').total, cal=of(all,'CAL'), ivy=of(all,'IVY'), mia=of(all,'MIA');
  same([ben.days,ben.owed,ben.hours/H,ben.visits/H],[4,14,112,2],'four days of fourteen: the percent is of 112 hours, not of the hours somebody was there'); same(ben.signed/H,12.5); yes(ben.active<ben.signed);
  same([ada.owed,ada.hours/H,ada.activeOf/H,ada.unmeasured],[14,112,104,1],'a day without recorded movements leaves the active percent, not the hours');
  const whole=await ask(who.OLGA,report('2026-12-01','2026-12-30')); same([mia.total.owed,mia.before,of(whole,'MIA').total,of(whole,'MIA').before],[13,undefined,mia.total,{days:1,signed:7*H}],'vacation owes nothing, and the hours from before December 14 stand apart');
  same([ivy.seven,ivy.total.owed,ivy.total.hours/H,ivy.total.extraDays],[true,3,15,2],'seven days a month of five hours, up to the last Sunday that is over, and the days above them on top');
  same([of(all,'SAM').judged,of(all,'SAM').total.days,of(all,'ART').total.days],[undefined,3,0],'the owners and the accountant owe no hours');
  // ── the clock of one day ── waiting for the automatic sign-out is no time at work
  const d=day(cal,'2026-12-29'); same([d.kind,d.signed/H,d.waited/60,d.auto,d.timeouts],['work',9.25,45,true,1],'ten hours signed in, the last 45 minutes were waiting'); same(d.late,undefined); same(day(cal,'2026-12-28').late,30); same(day(cal,'2026-12-25').kind,'missed'); same([day(cal,'2026-12-27').kind,day(mia,'2026-12-22').kind],['off','vacation']);
  const visit=day(of(all,'BEN'),'2026-12-23'); same([visit.visits/H,visit.signed/H],[2,5],'a visit outside of the sign-in counts, signed in and active'); same([visit.first,visit.late],[cairo('2026-12-23',16),60],'and it is the beginning of the day');
  for(const p of all.members.filter(m=>m.judged)) { const list=p.days.filter(x=>x.kind==='work' && x.date!==all.today); same([p.total.days,Math.round(p.total.signed/60)],[list.length,Math.round(list.reduce((s,x)=>s+x.signed,0)/60)],'the days of '+p.name+' add up to the line above them'); }
  // ── today stands apart ──
  const now=await ask(who.OLGA,report('2026-12-30','2026-12-30')); yes(now.members.every(m=>m.score==null && m.days.every(x=>x.score==null)),'no score before the day is over'); same([of(now,'CAL').live,of(now,'CAL').total.days,of(now,'BEN').total.days,of(now,'BEN').days[0].kind],[true,1,0,'open'],'somebody who is not here yet has not missed the day'); same(mia.today,{signed:3.75*H,active:mia.today.active});
  same(all.members.find(m=>m.id===who.CAL).days[0].date,'2026-12-30'); same(cal.total.signed,(await ask(who.OLGA,report('2026-12-14','2026-12-29'))).members.find(m=>m.id===who.CAL).total.signed,'the running day is in no total');
  // before and at the start of the normal hours (3 PM in Egypt): whoever is early is not late
  for(const [h,here,late] of [[14.5,13,undefined],[15.05,13,undefined],[15.5,null,undefined],[17,16,60]]) { const morning=company({now:cairo('2026-12-30',h)}); for(let i=morning.log.length;i--;) if(morning.log[i].user_id===who.ADA && morning.log[i].login_at.startsWith('2026-12-30')) morning.log.splice(i,1); if(here) morning.log.push({user_id:who.ADA,source:'hub',login_at:new Date(cairo('2026-12-30',here)).toISOString(),logout_at:null,logout_reason:null,idle_periods:[]});
    const p=of(await server(morning)(who.OLGA,report('2026-12-30','2026-12-30')),'ADA'); same([p.days[0].late,p.days[0].kind],[late,here ? 'work' : 'open'],'today at '+h); }
  // ── days nobody can be judged for ──
  const early=await ask(who.OLGA,report('2026-12-07','2026-12-12')); same([of(early,'MIA').judged,of(early,'MIA').total.signed/H,of(early,'MIA').score,of(early,'ADA').total.days],[undefined,7,undefined,0],'before December 14: only the hours');
  const quiet=company(); for(let i=quiet.log.length;i--;) if(quiet.log[i].login_at.startsWith('2026-12-17')) quiet.log.splice(i,1);
  const none=await server(quiet)(who.OLGA,ALL); same(none.blank,['2026-12-17']); same([day(of(none,'ADA'),'2026-12-17').kind,of(none,'ADA').total.owed],['blank',13],'a day the Hub recorded nobody costs nobody');
  // a sign-in of the evening before that was only closed after midnight is nobody at work
  { const left=company(); for(let i=left.log.length;i--;) if(left.log[i].login_at.startsWith('2026-12-17')) left.log.splice(i,1); left.log.push({user_id:who.NED,source:'hub',login_at:'2026-12-17T03:00:00.000Z',logout_at:'2026-12-17T05:20:00.000Z',logout_reason:'idle_timeout',idle_periods:[{idle_at:'2026-12-17T04:35:00.000Z',returned_at:null,seconds:2700}]}); const r=await server(left)(who.OLGA,ALL); same([r.blank,of(r,'ADA').total.owed],[['2026-12-17'],13],'the waiting for the automatic sign-out is not somebody who came'); same((await server(left)(who.OLGA,'grades')).blank,['2026-12-17'],'and the grade says the same'); }
  quiet.T.work_grade5_settings[0].settings.counted=['2026-12-17']; const counted=await server(quiet)(who.OLGA,ALL); same([counted.blank,day(of(counted,'ADA'),'2026-12-17').kind,of(counted,'ADA').total.owed],[[],'missed',14],'until the owner says that it was a workday');
  // ── over midnight in New York: both days have their part, once ──
  const night=company(); night.log.push({user_id:who.NED,source:'hub',login_at:'2026-12-29T03:00:00.000Z',logout_at:'2026-12-29T07:00:00.000Z',logout_reason:'user',idle_periods:[]}); const ned=of(await server(night)(who.OLGA,ALL),'NED'); same(['2026-12-28','2026-12-29'].map(x=>[day(ned,x).signed/H,!!day(ned,x).continues,!!day(ned,x).overnight]),[[10,true,false],[10,false,true]]);

  // ── who sees what: the answers of the server, not only the screen ──
  const second=await ask(who.SAM,ALL), man=await ask(who.MIA,ALL), lead=await ask(who.ROB,ALL);
  same([second.status,second.owner,second.members.length,graded(second)],[200,false,10,[]],'another super admin: the hours of everybody, no score');
  same([man.status,man.owner,man.canEditCalendar,first(man.members),graded(man)],[200,false,false,['Ada','Ben','Cal'],[]],'the manager: the hours of the own three people, no score anywhere');
  same(man.members.map(m=>[m.total.signed,m.total.active]),man.members.map(m=>{ const o=all.members.find(x=>x.id===m.id).total; return [o.signed,o.active]; }),'the same hours the owner sees');
  same([lead.status,first(lead.members),graded(lead)],[200,['Ned'],[]],'any other supervisor: the own people'); yes(!JSON.stringify(man).includes('Mia') && !JSON.stringify(man).includes('Ivy') && !JSON.stringify(lead).includes('Ada'),'no other name');
  for(const [k,expected] of [['ADA',403],['BEN',403],['NED',403],['IVY',403],['ART',403]]) for(const p of [ALL,'session-activity?work=1','session-activity?from=2026-12-28&to=2026-12-30','session-activity?sessions=1&from=2026-12-28&to=2026-12-28','session-activity?sessions=1&combined=1&from=2026-12-28&to=2026-12-28']) { const r=await ask(who[k],p); same([r.status,Object.keys(r)],[expected,['status','error']],k+' '+p); }
  same((await ask(null,ALL)).status,401,'nobody without a sign-in'); same([(await ask(who.MIA,'session-activity?work=1')).status,(await ask(who.ROB,'session-activity?work=1')).status],[403,403],'the counts behind the older grade are not for a manager');
  const tools=await ask(who.OLGA,'session-activity?work=1'), other=await ask(who.SAM,'session-activity?work=1'); yes(tools.quality?.tasks && !('quality' in other),'the older grade and its lists: only the owner');
  // the tabs beside it: the same people, no more
  const lists=async k=>{ const a=await ask(who[k],'session-activity?from=2026-12-28&to=2026-12-30'), b=await ask(who[k],'session-activity?sessions=1&from=2026-12-28&to=2026-12-30'), c=await ask(who[k],'session-activity?sessions=1&combined=1&from=2026-12-28&to=2026-12-28'); same(graded([a,b,c]),[]); return [a.scope?.length,new Set([...a.days,...b.sessions,...c.sessions,...c.combined,...c.meetings].map(r=>r.user_id)).size]; };
  same([await lists('MIA'),await lists('ROB'),await lists('SAM')],[[3,3],[1,1],[undefined,10]]);
  // the grades and the own page
  for(const k of ['SAM','MIA','ROB','ADA','IVY']) { const g=await ask(who[k],'grades'); same([g.status,g.sees,g.people],[200,false,undefined],'while it is a trial nobody else gets a grade: '+k); }
  db.T.work_settings_32=[{version:1,own_view:true}]; const page=await ask(who.ADA,'my-work'); same([page.status,page.ownView,graded(page)],[200,true,[]],'My tasks sends no older grade, also with the old switch on'); same((await ask(who.ART,'my-work')).status,403); same((await ask(who.ART,'grades')).status,403);
  // wrong dates
  same([(await ask(who.OLGA,'session-activity?report=1')).status,(await ask(who.OLGA,report('2026-12-30','2026-12-29'))).status,(await ask(who.OLGA,report('2026-13-01','2026-12-29'))).status],[400,400,400]);
  // a record that cannot be read is a failed answer, never a low number
  for(const name of ['session_supervisor_summary_30','session_activity_log','calendar_events','calendar_hours','users']) { const bad=company(); bad.down=x=>x===name; const r=await server(bad)(who.OLGA,ALL); same([r.status,!!r.members],[503,false],name); }

  // ── the screen ──
  const load=(file,swap={})=>{ const mod={}; new Function('require','exports',transform(src('src/components/'+file+'.jsx'),{transforms:['jsx','imports'],jsxRuntime:'automatic'}).code)(x=>swap[x]??(x==='../lib/supabase' ? {} : x.startsWith('./') ? require('../src/components/'+x.slice(2)) : x.startsWith('../lib') ? require('../src/'+x.slice(3)) : require(x)),mod); return mod; };
  const T=load('AttendanceTable'), draw=(what,props,states=[])=>{ const real=React.useState; let i=0; React.useState=v=>real(states[i++] ?? v); try { return renderToStaticMarkup(React.createElement(what,props)).replace(/<style>[\s\S]*?<\/style>/g,''); } finally { React.useState=real; } }, words=h=>h.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
  const snapshot=[{id:who.CAL,status:'active'},{id:who.ADA,status:'idle'}], mine=words(draw(T.default,{data:whole,snapshot,audit:()=>null})), theirs=words(draw(T.default,{data:man,snapshot,audit:()=>null}));
  for(const x of ['only you see it','of 10','4 of 14','12h 30m of 112h','11%','Logged in now','own rule: 7 days a month of 5 hours','Today so far: not here yet.','On top of the days owed: 8h 15m on 2 days.','Before December 14, 2026: 7h signed in on 1 day.','not graded']) yes(mine.includes(x),x);
  yes(!mine.includes('Olga') && !mine.includes('Art Count'),'nobody without hours who owes none'); yes(!/of 10\b|score|grade|only you/i.test(theirs) && theirs.includes('Ada Reed') && theirs.includes('12h 30m of 112h'),'the manager reads hours only');
  const open=(data,id,date)=>words(draw(T.default,{data,snapshot,audit:(p,x)=>'BEHIND '+p+x},[id,...(date ? [date] : [])])), days=open(all,who.CAL);
  for(const x of ['Cal Stone, day by day','Tue, Dec 29','9h 15m','by the Hub','Did not come','Day off','30m','Still signed in']) yes(days.includes(x),x); yes(/2:00 PM|3:00 PM/.test(days) && !/ ET\b/.test(days),'the times are on the clock of Egypt');
  yes(!/Attendance|score|grade/i.test(open(man,who.CAL).replace(/^.*?Late/,'')),'no score in the days of the manager\'s screen');
  same(T.tableLines(all).filter(l=>l['Team member']==='Ben Cole').map(l=>[l.Days,l['Days owed'],l['Signed in, hours'],l['Hours owed'],l['Signed in %'],'Attendance of 10' in l]),[[4,14,12.5,112,11,true]]); yes([...T.tableLines(man),...T.dayLines(man)].every(l=>!('Attendance of 10' in l)),'nor in the files the manager saves'); same(T.dayLines(all).filter(l=>l['Team member']==='Cal Stone').length,17);
  same([T.hm(0),T.hm(59*60),T.hm(3600),T.hm(114.25*H),T.hm(null)],['0m','59m','1h','114h 15m','–']); same([T.percent(3,0),T.percent(null,5),T.percent(6,5)],[null,null,120]); same(T.at(Date.parse('2026-12-29T22:30:00Z'),'2026-12-29'),'12:30 AM (Wed)','after midnight in Egypt it is still the same day in New York');
  // the whole box: for the owner with the grades and the tools behind it, for the manager the hours alone
  const Screen=load('SupervisorTime',{'./Grades5':{__esModule:true,default:()=>'THE GRADES'},'./WorkTools':{__esModule:true,default:()=>'THE TOOLS'}}).default, params='report=1&from='+require('../src/lib/et-time').todayET()+'&to='+require('../src/lib/et-time').todayET(), box=(data,...rest)=>words(draw(Screen,{snapshot},['today',0,{...data,params,at:new Date()},...rest]));
  const boss=box(all,{params:'work=1',scope:[],quality:{}}), manager=box(man); yes(boss.includes('THE TOOLS') && boss.includes('Save every day') && !manager.includes('THE TOOLS')); yes(manager.includes('every percent is of the hours the person owes') && manager.includes('How the hours are counted') && !/score|grade\b|points|quality/i.test(manager.replace('THE GRADES','')),'not a word about grades on the manager\'s screen');
  yes(box({...all,blank:['2026-12-17']}).includes('recorded nobody at all on Dec 17, 2026') && box({...man,blank:['2026-12-17']}).includes('It counts for nobody.'));
  // access taken away: everything leaves at once, the grades below too
  const closed=words(draw(Screen,{snapshot},['today',0,{params,refused:true}])); yes(closed.includes('can only be read by a supervisor') && !closed.includes('THE GRADES') && !closed.includes('THE TOOLS') && boss.includes('THE GRADES'));
  // what left the screens, kept for the past in its own files
  const screens=['SupervisorTime','MyTasks','WorkTools','LoginHistoryV2'].map(f=>src('src/components/'+f+'.jsx')).join('\n'); yes(!/WorkGrades'|IndividualReport|from '\.\/QualityGrade'|What lowered my grade|How the activity grade works|8h target|Activity score/.test(screens)); for(const f of ['WorkGrades','QualityGrade','ReportCards','AttendanceComparison']) yes(fs.existsSync(path.join(__dirname,'../src/components/'+f+'.jsx')),f+' stays in the Hub');
  // the class names of this screen belong to it alone
  const own=[...new Set(src('src/components/AttendanceTable.jsx').match(/\bhu-[a-z]+/g))]; for(const f of fs.readdirSync(path.join(__dirname,'../src/components')).filter(f=>/\.jsx?$/.test(f) && f!=='AttendanceTable.jsx')) { const text=src('src/components/'+f); if(/\bhu-/.test(text)) yes(!own.some(c=>new RegExp('\\b'+c+'\\b').test(text)),f); } yes(own.length>10);
  // the one button that saves who does what keeps the older numbers as they are
  const D=require('../src/components/ActivityDifficulty').default, does=words(draw(D,{effort:false,members:[{id:who.ADA,name:'Ada Reed'}],owners:{bill_validated:who.ADA},coOwners:{},ratings:{bill_validated:7},version:'1',onSave(){}},[])); yes(does.includes('Who does what') && !/rated|difficult|easy/i.test(does));
  console.log('PASS test-attendance-table: '+n+' checks');
})().catch(e=>{ console.error('FAIL',e); process.exit(1); });

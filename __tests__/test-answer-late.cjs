// v55.83-AKO — a message nobody answered for 48 hours. Max 26 Dec 2026: "If something hasn't been answered in 48 hours, you should
// automatically send them an alert, also telling them that it'll affect your quality. Okay? But only at that point"; "It should continue to
// lose points until resolved. Manager who received message should also be punished if not answered within 48 hours".
// The real rules, the real job and the real screens' words with a pretend database and pretend phones. Invented people only.
//   node __tests__/test-answer-late.cjs
const assert=require('node:assert/strict'), fs=require('fs'), path=require('path'), Module=require('module');
require('sucrase/register');
const ROOT=path.join(__dirname,'..'), rd=f=>fs.readFileSync(path.join(ROOT,f),'utf8').replace(/\r\n/g,'\n');
const uid=c=>c.repeat(8)+'-'+c.repeat(4)+'-4'+c.repeat(3)+'-8'+c.repeat(3)+'-'+c.repeat(12);
const [BOSS,MGR,DANA,SAM,LEE,REX,GONE]=['f','c','a','b','d','e','9'].map(uid), C1=uid('1'), C2=uid('2');
const NAMES={[BOSS]:'Boss',[MGR]:'Kim',[DANA]:'Dana',[SAM]:'Sam',[LEE]:'Lee',[REX]:'Rex',[GONE]:'Gone'};
const et=(date,clock)=>Date.parse(date+'T'+clock+':00-05:00'), iso=(d,c)=>new Date(et(d,c)).toISOString();
const [fri,sat,sun,mon,tue,wed,thu]=['2026-12-25','2026-12-26','2026-12-27','2026-12-28','2026-12-29','2026-12-30','2026-12-31'], sat2='2027-01-02', mon2='2027-01-04';
// Kim is the manager (admin) of Dana and Sam; Lee reports to the owner; Rex is the outside accountant; Gone has left.
const users=()=>[[BOSS,'super_admin',null],[MGR,'admin',BOSS],[DANA,'team',MGR],[SAM,'team',null],[LEE,'team',BOSS],[REX,'accountant',null],[GONE,'team',MGR]].map(([id,role,reports_to])=>({id,name:NAMES[id],role,reports_to,active:id!==GONE}));
let no=100;
const line=(chat,who,d,c,extra={})=>({id:++no,chat_id:chat,person_id:who,kind:'text',at:iso(d,c),agreement_id:null,body:'PRIVATE words',...extra});
const ack=(chat,who,l,d,c)=>({id:++no,kind:'chat_acked',subject:'CHAT:'+chat,person_id:who,at:iso(d,c),line:String(l.id)});
function database(people,lines,more={}) { // people = { chat: [ids] }
  const t={users:users(),hub_chats:Object.keys(people).map(id=>({id,closed_at:null,last_line_at:lines.filter(l=>l.chat_id===id).map(l=>l.at).sort().at(-1)||iso(mon,'09:00')})),
    hub_chat_members:Object.entries(people).flatMap(([chat_id,l])=>l.map(person_id=>({chat_id,person_id}))),hub_chat_lines:lines,hub_loop_events:[],hub_agreement_answers:[],hub_alert_marks:[],...more};
  const db={t,broken:'',reads:0,wrote:0,from(name){ const f=[]; let lim=1e9, a=0, b=1e9; const w=x=>{f.push(x);return q;}; const q={select:()=>q,order:()=>q,limit:n=>{lim=n;return q;},range:(x,y)=>{a=x;b=y;return q;},
    eq:(k,v)=>w(r=>r[k]===v),is:(k,v)=>w(r=>(r[k]??null)===v),in:(k,l)=>w(r=>l.includes(r[k])),gt:(k,v)=>w(r=>Number(r[k])>v),gte:(k,v)=>w(r=>r[k]===undefined || Date.parse(r[k])>=Date.parse(v)),like:(k,v)=>w(r=>String(r[k]).startsWith(v.replace(/%$/,''))),
    insert(){db.wrote++;return q;},update(){db.wrote++;return q;},delete(){db.wrote++;return q;},
    then(ok,bad){ db.reads++; return Promise.resolve(db.broken===name ? {data:null,error:{message:'pretend fault'}} : {data:(t[name]||[]).filter(r=>f.every(x=>x(r))).slice(a,b+1).slice(0,lim),error:null}).then(ok,bad); }}; return q; }};
  return db; }

async function rules(m) {
  const bad=[]; const ok=(n,v,info)=>{ if(!v) bad.push(n+(info===undefined?'':' '+JSON.stringify(info).slice(0,300))); };
  const A=m.lib('answer-late-server'), W=m.lib('answer-waiting'), P=m.lib('phone-alerts'), R=m.lib('alert-rules'), PT=m.lib('alert-point'), AS=m.lib('phone-alerts-server');
  const run=async(db,d,c,saved={})=>{ const got=[]; const n=await A.answerLate(db,R.withStarts(saved),et(d,c),async(mark,to,push)=>{ if(db.t.hub_alert_marks.some(x=>x.mark===mark.mark)) return false; db.t.hub_alert_marks.push({mark:mark.mark,at:iso(d,c)});
      got.push({who:NAMES[to[0]],n:to.length,mark,push}); return true; },()=>false); return Object.assign(got,{s:got.map(g=>g.who+(g.push.id.endsWith(':team')?' team':'')).sort().join(),n}); };
  const say=async(db,d,c,saved)=>(await run(db,d,c,saved)).s;

  // 1 · when, and to whom
  const m1=line(C1,BOSS,mon,'10:00'), two=()=>database({[C1]:[BOSS,DANA]},[m1]);
  ok('before 48 hours: nothing',await say(two(),wed,'09:50')==='');
  let db=two(), r=await run(db,wed,'10:00'); ok('at 48 hours: the person who did not answer, alone',r.s==='Dana' && r.n===1 && r[0].n===1,r);
  const again=await run(db,wed,'10:10'); ok('once, and not even tried again',again.s==='' && db.t.hub_alert_marks.length===1 && await say(db,thu,'10:10')===''); { const seen=[]; await A.answerLate(db,R.withStarts({}),et(wed,'10:20'),async x=>{ seen.push(x.mark); return false; },()=>false); ok('what rang is known before anything is tried',!seen.length,seen); }
  ok('the first message counts, not the last one of the same silence',await say(database({[C1]:[BOSS,DANA]},[m1,line(C1,BOSS,wed,'09:00')]),wed,'10:00')==='Dana');
  ok('not at night: the next morning at 8',await say(database({[C1]:[BOSS,DANA]},[line(C1,BOSS,mon,'21:00')]),wed,'21:05')==='' && await say(database({[C1]:[BOSS,DANA]},[line(C1,BOSS,mon,'21:00')]),thu,'07:50')==='' && await say(database({[C1]:[BOSS,DANA]},[line(C1,BOSS,mon,'21:00')]),thu,'08:00')==='Dana');
  const f1=line(C1,BOSS,fri,'13:00'); ok('48 hours are over on a Sunday: Monday',await say(database({[C1]:[BOSS,DANA]},[f1]),sun,'14:00')==='' && await say(database({[C1]:[BOSS,DANA]},[f1]),mon,'08:00')==='Dana');
  ok('nothing about a message of more than two weeks',await say(two(),'2027-01-11','09:50')==='Dana' && await say(two(),'2027-01-11','10:10')==='');
  ok('switched OFF is OFF',await say(two(),wed,'10:00',{answer_late:{on:false}})==='');
  // 2 · what is an answer
  const done=[['a reply',l=>[line(C1,DANA,tue,'10:00')],[]],['Acknowledge',()=>[],[ack(C1,DANA,m1,tue,'10:00')]],['closed by somebody',()=>[line(C1,BOSS,tue,'10:00',{kind:'closed'})],[]]];
  for(const [n,l,e] of done) ok(n+' in time: nothing',await say(database({[C1]:[BOSS,DANA]},[m1,...l()],{hub_loop_events:e}),wed,'10:00')==='');
  ok('a plain thank you asks nothing',await say(database({[C1]:[BOSS,DANA]},[line(C1,BOSS,mon,'10:00',{body:'Thank you'})]),wed,'10:00')==='');
  ok('a closed conversation is not looked at',await say(database({[C1]:[BOSS,DANA]},[m1],{hub_chats:[{id:C1,closed_at:iso(tue,'09:00'),last_line_at:iso(mon,'10:00')}]}),wed,'10:00')==='');
  ok('answered, and a new message later: a new 48 hours',await say(database({[C1]:[BOSS,DANA]},[m1,line(C1,DANA,mon,'11:00'),line(C1,BOSS,tue,'12:00')]),wed,'10:00')==='' && await say(database({[C1]:[BOSS,DANA]},[m1,line(C1,DANA,mon,'11:00'),line(C1,BOSS,tue,'12:00')]),thu,'12:00')==='Dana');
  const deal=line(C1,BOSS,mon,'10:00',{agreement_id:'g1',body:'Agreement'}); ok('an agreement asks for an answer; one that was taken back does not',await say(database({[C1]:[BOSS,DANA]},[deal]),wed,'10:00')==='Dana' && await say(database({[C1]:[BOSS,DANA]},[deal],{hub_agreement_answers:[{agreement_id:'g1',answer:'withdrawn'}]}),wed,'10:00')==='');
  // 3 · groups and the manager
  const g=(people,extra=[],ev=[])=>database({[C1]:people},[m1,...extra],{hub_loop_events:ev});
  ok('a group: everyone who did not answer; never the owner, an outside accountant or somebody who left',await say(g([BOSS,DANA,LEE,REX,GONE]),wed,'10:00')==='Dana,Lee');
  ok('the manager who has it too and did not answer: the same alert as the others, once',await say(g([BOSS,DANA,MGR]),wed,'10:00')==='Dana,Kim');
  ok('the manager answered, his people did not: the manager is told about them',await say(g([BOSS,DANA,SAM,MGR],[],[ack(C1,MGR,m1,mon,'10:30')]),wed,'10:00')==='Dana,Kim team,Sam');
  ok('Lee is not one of Kim\'s people',await say(g([BOSS,LEE,MGR],[],[ack(C1,MGR,m1,mon,'10:30')]),wed,'10:00')==='Lee');
  ok('the manager wrote it: only the person',await say(database({[C1]:[MGR,DANA]},[line(C1,MGR,mon,'10:00')]),wed,'10:00')==='Dana');
  ok('the manager did not receive it: only the person',await say(g([BOSS,DANA,LEE],[line(C1,LEE,mon,'10:20')]),wed,'10:00')==='Dana');
  ok('the owner did not answer: nobody is told',await say(database({[C1]:[BOSS,DANA]},[line(C1,DANA,mon,'10:00')]),wed,'10:00')==='');
  // 4 · the words
  r=await run(g([BOSS,DANA,MGR],[],[ack(C1,MGR,m1,mon,'10:30')]),wed,'10:00'); const own=r.find(x=>x.who==='Dana').push, team=r.find(x=>x.who==='Kim').push;
  ok('the person: who wrote, and what it does to Quality, in English and Arabic',/not answer a message for 48 hours/.test(own.title) && /A message from Boss still waits for your answer/.test(own.body) && /lowers your Quality grade/.test(own.body) && /الجودة/.test(own.body),own);
  ok('the manager: who did not answer',/^No subject yet\. Group: Boss, Dana and Kim\.\nDana did not answer a message from Boss\. You received it too\. It lowers your Quality grade\./.test(team.body) && /فريقك/.test(team.body) && /الجودة/.test(team.body),team);
  r=await run(database({[C1]:[BOSS,DANA]},[f1]),mon,'08:00'); ok('a message from before 28 December does not count, so nothing is said about Quality',!/Quality|الجودة/.test(r[0].push.body) && /48/.test(r[0].push.title),r[0]);
  ok('nothing of what was written, no order, no amount',!JSON.stringify([own,team]).includes('PRIVATE')); ok('it fits a phone with long names, and with a long subject on top or none',[false,true].every(t=>[{},{subject:'\u0645'.repeat(80)},{subject:'',names:Array(31).fill('W'.repeat(60)),count:31}].every(s=>P.answerLatePush({id:C1+':5',chat:C1,from:'W'.repeat(60),late:'W'.repeat(60),more:12,team:t,counts:true,...s}).body.length<=P.ALERT_BODY_MAX)));
  ok('a tap opens that conversation; every message has its own line in the list',own.url==='/?chat='+C1 && P.alertOpens(own.url)===own.url && P.alertSubject(own)==='ANSW:'+C1+':'+m1.id && P.alertSubject(team)==='ANSW:'+C1+':'+m1.id+':team');
  const box=x=>PT.boxWords({what:'answer_late',subject:P.alertSubject(x),body:x.body}).how; ok('what to do stands under it',/Write back, or press Acknowledge/.test(box(own)) && /Make sure they write back/.test(box(team)) && /[؀-ۿ]/.test(box(own)));
  // 5 · until it is answered
  const al=(sub,o={})=>({id:1,what:'answer_late',subject:'ANSW:'+C1+':'+m1.id+sub,at:iso(wed,'10:00'),opened_at:iso(wed,'10:01'),done_at:null,...o}), over=async(d,who,sub)=>!!P.settleAlerts([al(sub)],await AS.alertFacts(d,who,[al(sub)]))[0].done_at;
  const oldNow=Date.now; Date.now=()=>et(wed,'11:00'); try {
    ok('opened is not answered',!(await over(g([BOSS,DANA,MGR]),DANA,'')) && P.alertsAtLogin([al('')]).length===1);
    ok('answered: it goes away; somebody else\'s answer does not do it',await over(g([BOSS,DANA,MGR],[line(C1,DANA,wed,'10:30')]),DANA,'') && !(await over(g([BOSS,DANA,MGR],[line(C1,MGR,wed,'10:30')]),DANA,'')));
    ok('acknowledged, or closed: it goes away',await over(g([BOSS,DANA],[],[ack(C1,DANA,m1,wed,'10:30')]),DANA,'') && await over(g([BOSS,DANA],[line(C1,BOSS,wed,'10:30',{kind:'closed'})]),DANA,''));
    ok('the manager\'s one goes when the manager\'s people answered',!(await over(g([BOSS,DANA,SAM,MGR],[line(C1,MGR,mon,'10:30'),line(C1,DANA,wed,'10:30')]),MGR,':team')) && await over(g([BOSS,DANA,LEE,MGR],[line(C1,MGR,mon,'10:30'),line(C1,DANA,wed,'10:30')]),MGR,':team'));
    db=g([BOSS,DANA],[line(C1,DANA,wed,'10:30')]); db.broken='hub_chat_lines'; ok('not known: it waits',!(await over(db,DANA,''))); db=g([BOSS,DANA,MGR],[line(C1,DANA,wed,'10:30')]); db.broken='users'; ok('the people cannot be read: the manager\'s one waits',!(await over(db,MGR,':team')));
  } finally { Date.now=oldNow; }
  // 6 · a fault never tells somebody something wrong
  for(const name of ['hub_chats','hub_chat_lines','hub_chat_members','hub_loop_events','users','hub_alert_marks']) { db=two(); db.broken=name; ok(name+' cannot be read: nothing rings',await say(db,wed,'10:00')===''); }
  db=database({[C1]:[BOSS,DANA]},[deal]); db.broken='hub_agreement_answers'; ok('taken back or not is not known: nothing rings',await say(db,wed,'10:00')===''); ok('it changes nothing itself',db.wrote===0);
  const many=[]; for(let i=0;i<1100;i++) many.push(line(C2,BOSS,mon,'09:30',{body:'ok'})); db=database({[C1]:[BOSS,DANA],[C2]:[BOSS,LEE]},[m1,...many,line(C1,DANA,mon,'11:00')]); { const x=await say(db,wed,'12:00'); ok('more than one page of messages is read to the end',x==='',x); }
  ok('one switch, ON from the start, no other names',R.alertRow('answer_late').alone===true && R.withStarts({}).answer_late.on===true && R.checkChange({kind:'answer_late',on:false,people:null,next:[]},{}).ok && !R.checkChange({kind:'answer_late',on:true,people:[LEE],next:[]},{}).ok);

  // 7 · the grade: one more zero on every further workday until it is answered, and the manager after 48 hours
  const RS=m.lib('work-responses'), Q=m.lib('work-quality'); const days=d=>new Date(d+'T12:00:00Z').getUTCDay();
  const facts=(people,lines,events,now,o={})=>RS.responseFacts({lines:lines.map(l=>({...l,asks:false,small:false})),events,members:people.map(person_id=>({chat_id:C1,person_id,read_line_id:0})),users:users()},{now,works:(p,d)=>days(d)!==0,counts:()=>true,...o});
  const rows=(f,who)=>(f.get(who)||[]).map(x=>x.date.slice(5)+' '+Math.round(x.score)+(x.again?'+':'')+(x.weight?'*'+x.weight:'')).join(' ');
  const noAnswer=facts([BOSS,DANA],[m1],[],et(sat2,'12:00')); ok('no answer: down to zero, then one more zero on every workday',rows(noAnswer,DANA)==='12-28 14 12-29 0 12-30 0+ 12-31 0+ 01-01 0+ 01-02 0+',rows(noAnswer,DANA));
  const late=facts([BOSS,DANA],[m1,line(C1,DANA,thu,'10:00')],[],et(sat2,'12:00')); ok('answered on Thursday: nothing more from Thursday on',rows(late,DANA)==='12-28 14 12-29 0 12-30 0+ 12-31 0',rows(late,DANA));
  const quick=facts([BOSS,DANA],[m1,line(C1,DANA,mon,'10:50')],[],et(sat2,'12:00')); ok('answered within the hour: 100, once',rows(quick,DANA)==='12-28 100');
  const blank={tickets:[],items:[],good:[[mon,10]],bad:[],ratings:[]}, week=(f,who)=>Q.qualityPeriod({...blank,responses:f.get(who)||[]},mon,sat2,6), part=(f,who)=>Math.round(week(f,who).parts.messages);
  ok('every further day costs more in the week',part(quick,DANA)>part(late,DANA) && part(late,DANA)>part(noAnswer,DANA),[part(quick,DANA),part(late,DANA),part(noAnswer,DANA)]);
  ok('the same day read twice counts once',Q.qualityPeriod({...blank,responses:[...noAnswer.get(DANA),...noAnswer.get(DANA)]},mon,sat2,6).parts.messages===week(noAnswer,DANA).parts.messages);
  const acked=[ack(C1,MGR,m1,mon,'10:30')], team4=facts([BOSS,DANA,SAM,MGR],[m1],acked,et(sat2,'12:00'));
  ok('the manager: nothing before 48 hours, then a quarter on every workday, once for the message',rows(team4,MGR)==='12-28 100 12-30 0*0.25 12-31 0+*0.25 01-01 0+*0.25 01-02 0+*0.25',rows(team4,MGR));
  ok('it lowers the manager\'s grade, less than the person\'s',week(team4,MGR).score<week(facts([BOSS,DANA,SAM,MGR],[m1],acked,et(tue,'16:00')),MGR).score && week(team4,DANA).score<week(team4,MGR).score,[week(team4,MGR).score,week(team4,DANA).score]);
  ok('they answered on Wednesday at 9: 48 hours were not over',rows(facts([BOSS,DANA,MGR],[m1,line(C1,DANA,wed,'09:00')],acked,et(sat2,'12:00')),MGR)==='12-28 100');
  ok('answered after 48 hours: that day, and no more',rows(facts([BOSS,DANA,MGR],[m1,line(C1,DANA,wed,'15:00')],acked,et(sat2,'12:00')),MGR)==='12-28 100 12-30 0*0.25');
  ok('not the manager of Lee; not a manager who did not receive it; not one who wrote it; never the owner',rows(facts([BOSS,LEE,MGR],[m1],acked,et(sat2,'12:00')),MGR)==='12-28 100' && !facts([BOSS,DANA],[m1],[],et(sat2,'12:00')).has(MGR) && !facts([MGR,DANA],[line(C1,MGR,mon,'10:00')],[],et(sat2,'12:00')).has(MGR) && !team4.has(BOSS));
  const f2=line(C1,BOSS,thu,'16:50'); ok('days off in between: answered within one work hour costs nobody anything, although 48 hours are over',rows(facts([BOSS,DANA,MGR],[f2,line(C1,DANA,mon2,'09:20')],[ack(C1,MGR,f2,thu,'16:55')],et(mon2,'16:00'),{works:(p,d)=>d===thu || d===mon2}),MGR)==='12-31 100');
  ok('the person is on vacation: the manager loses nothing',rows(facts([BOSS,DANA,MGR],[m1],acked,et(sat2,'12:00'),{works:(p,d)=>p!==DANA && days(d)!==0}),MGR)==='12-28 100');
  ok('"Does not count" on the person\'s line frees both',rows(facts([BOSS,DANA,MGR],[m1],acked,et(sat2,'12:00'),{counts:l=>l!=='answer|'+m1.id+'|'+DANA}),MGR)==='12-28 100');
  const only=facts([BOSS,DANA,MGR],[m1,line(C1,MGR,mon,'10:05',{kind:'x'})],[],et(sat2,'12:00')); ok('the manager who did not answer either loses both',/12-30 0\+/.test(rows(only,MGR)) && /0\*0\.25/.test(rows(only,MGR)),rows(only,MGR));
  const lightOnly={responses:team4.get(MGR).filter(x=>x.weight)}; const plain=Q.qualityPeriod({...blank},mon,sat2,6).score, hit=Q.qualityPeriod({...blank,...lightOnly},mon,sat2,6).score; ok('it can only lower the grade, also when it is the only message result, or when the rest is low',hit<plain && Q.qualityPeriod({...blank,good:[[mon,1]],bad:[{kind:'bill_reopened',date:mon},{kind:'bill_reopened',date:mon},{kind:'bill_reopened',date:mon}],...lightOnly},mon,sat2,6).score<=Q.qualityPeriod({...blank,good:[[mon,1]],bad:[{kind:'bill_reopened',date:mon},{kind:'bill_reopened',date:mon},{kind:'bill_reopened',date:mon}]},mon,sat2,6).score,[plain,hit]);
  return bad;
}
function copy(changes) { // the same files, loaded apart, with deliberate faults
  const load=Module._load, copies=new Map(), compile=s=>require('sucrase').transform(s,{transforms:['jsx','imports'],production:true}).code;
  const need=f=>{ if(copies.has(f)) return copies.get(f).exports; const m=new Module(f); m.filename=f; m.paths=Module._nodeModulePaths(path.dirname(f)); copies.set(f,m);
    let s=fs.readFileSync(f,'utf8').replace(/\r\n/g,'\n'); for(const [a,b] of changes[path.basename(f,'.js')]||[]) { if(s.split(a).length!==2) throw Error('break not found once: '+a); s=s.split(a).join(b); }
    m.require=n=>{ const g=n.startsWith('.') ? path.resolve(path.dirname(f),n).replace(/(\.js)?$/,'.js') : null; return g && fs.existsSync(g) ? need(g) : load(n,m,false); }; m._compile(compile(s),f); return m.exports; };
  return {lib:n=>need(path.join(ROOT,'src/lib',n+'.js'))}; }
const L='answer-late-server', BREAKS=[
  ['it rings on Sunday',L,' || isSunday(etDateStr(new Date(now)))',''],['it rings at night',L,'hour < DAY_FROM_HOUR || hour >= DAY_TO_HOUR || ',''],['the switch does nothing',L,'!(rules.answer_late && rules.answer_late.on) || ',''],
  ['one hour is enough',L,'answerLateHours * 3600000','3600000'],['for ever',L,' && age <= LATE_LOOK_DAYS * DAY',''],['the owner gets it',L,"u.role !== 'super_admin' && ",''],['the accountant gets it',L," && OUTSIDE.indexOf(u.role) === -1",''],['somebody who left gets it',L,'isActiveUser(u) && ',''],
  ['the manager of somebody else',L,' && managesPerson(row[low(boss)], row[low(x.person)])',''],['the writer is told about the silence',L,'low(x.m.from) !== low(boss) && ',''],['the manager twice',L,"if (late.some(function (x) { return low(x.person) === low(boss); })) { return; }",''],
  ['it always says Quality',L,'late: [], counts: etDay(x.m.at) >= answersStart','late: [], counts: true'],['again every ten minutes',L,'return !did[answerMark(x.line, x.to, x.team)];','return true;'],
  ['taken back agreements ask on','answer-waiting',' && !undone[l.agreement_id]',''],['only the first page','answer-waiting','if (r.data.length < PAGE) { return out; }','return out;'],
  ['opening it finishes it','phone-alerts',"if (w === 'answer_late') { return 'answered'; }",''],['the manager\'s one goes when the manager answered','answer-waiting','a.team ? managesPerson(row(me), row(p)) : ',''],
  ['no more zeros after the first','work-responses',"zero && (closed==null","false && (closed==null"],['the manager pays from the first hour','work-responses','if(end<=due || ','if('],['every manager pays','work-responses',"!managesPerson(m,who) || ",''],['the manager pays for a vacation','work-responses',"if(!responseDays(person,first.at,answered,Math.min(closed??now,now),works,answerScore,clock).some(d=>d.score<100)) return;",''],
  ['the manager pays in full','work-quality','export const answerManager=0.25','export const answerManager=1'],['one line, one result, whatever the day','work-quality',"r.again ? r.line+' '+r.date : r.line",'r.line'],
];
(async()=>{
  let pass=0, fail=0; const check=(n,v,info)=>{ if(v) { pass++; console.log('  ✓ '+n); } else { fail++; console.log('  ✗ '+n+(info===undefined?'':'  → '+JSON.stringify(info).slice(0,900))); } };
  let bad=await rules({lib:n=>require('../src/lib/'+n)}); check('the real rules pass every step',!bad.length,bad);
  for(const [name,file,a,b] of BREAKS) { let found; try { found=await rules(copy({[file]:[[a,b]]})); } catch(e) { found=/break not found/.test(e.message) ? [] : [e.message]; if(!found.length) console.log('     · '+e.message); } check('caught: '+name,found.length>0); }
  bad=await rules(copy({})); check('and the unbroken copy passes',!bad.length,bad);
  // the job calls it, and the screens know it
  const w=rd('src/lib/alert-watch-server.js'); check('the 10-minute job runs it, waits for it, and says how many rang',/var silent = answerLate\(db, rules, now, ring, tooLate\)\.catch/.test(w) && w.includes('var unanswered = await silent;') && w.includes('out.answers = unanswered') && w.includes('&& !unanswered && !daily && '));
  check('a name in All messages',/answer_late: 'not answered'/.test(rd('src/lib/all-messages.js')));
  const React=global.React=require('react'), RDS=require('react-dom/server'), PA=require('../src/components/PhoneAlerts'), P=require('../src/lib/phone-alerts'), {QualityRules}=require('../src/components/QualityGrade');
  const x=P.answerLatePush({id:C1+':5',chat:C1,from:'Boss',counts:true}); const card=RDS.renderToStaticMarkup(React.createElement(PA.AlertPopupCard,{alert:{id:1,what:'answer_late',subject:'ANSW:'+C1+':5',title:x.title,body:x.body,url:x.url,at:iso(wed,'10:00')},count:1,armed:true,onOpen(){},onLater(){}}));
  check('the box: what is wrong, what it does, what to do',/not answer a message for 48 hours/.test(card) && /lowers your Quality grade/.test(card) && /Write back, or press Acknowledge/.test(card) && /الجودة/.test(card),card.slice(0,400));
  const words=RDS.renderToStaticMarkup(React.createElement(QualityRules)).replace(/<[^>]+>/g,''); check('the rules people can read say it',/one more zero on every further workday until it is answered/.test(words) && /After 48 hours without an answer/.test(words) && /25% of the weight/.test(words));
  check('before the 48 hours nothing in Messages speaks about Quality',!/Quality|الجودة/.test(rd('src/components/ChatProblem.jsx').replace(/^\s*\/\/.*$/gm,'')) && !/Quality grade|الجودة/.test(rd('src/components/HubChats.jsx').replace(/\/\/.*$/gm,'')));
  const news=rd('src/components/WhatsNewWidget.jsx'), top=news.slice(news.indexOf("{ version: 'v55.83-AKO'"),news.indexOf("{ version: 'v55.83-AKN'")); check("What's New says it, and the runner knows this test",/48 hours/.test(top) && rd('scripts/run-accounting-bank-regression.js').includes('test-answer-late.cjs'));
  console.log('\n'+pass+' passed, '+fail+' failed'); process.exitCode=fail?1:0;
})().catch(e=>{ console.error(e); process.exit(1); });

// v55.83-ALI — the morning reminder about messages. Max 27 Dec 2026: "any open message gets a reminder every morning, until it is
// acknowledged or responded to."
// The real rules, the real 10-minute round, the real box and the real route with a pretend database and pretend phones. Invented people only.
//   node __tests__/test-message-morning.cjs
const fs=require('fs'), path=require('path'), Module=require('module');
require('sucrase/register');
const ROOT=path.join(__dirname,'..'), rd=f=>fs.readFileSync(path.join(ROOT,f),'utf8').replace(/\r\n/g,'\n');
const uid=c=>c.repeat(8)+'-'+c.repeat(4)+'-4'+c.repeat(3)+'-8'+c.repeat(3)+'-'+c.repeat(12);
const [BOSS,DANA,SAM,LEE,KIM,REX,GONE]=['f','a','b','d','c','e','9'].map(uid), [C1,C2,C3]=['1','2','3'].map(uid), G1=uid('7');
const NAMES={[BOSS]:'Boss',[DANA]:'Dana',[SAM]:'Sam',[LEE]:'Lee',[KIM]:'Kim',[REX]:'Rex',[GONE]:'Gone'};
const et=(date,clock)=>Date.parse(date+'T'+clock+':00-05:00'), iso=(d,c)=>new Date(et(d,c)).toISOString();
const [fri,sat,sun,mon,tue,wed]=['2026-12-25','2026-12-26','2026-12-27','2026-12-28','2026-12-29','2026-12-30'];
const users=()=>[[BOSS,'super_admin'],[DANA,'team'],[SAM,'team'],[LEE,'team'],[KIM,'admin'],[REX,'accountant'],[GONE,'team']].map(([id,role])=>({id,name:NAMES[id]+' Example',role,active:id!==GONE}));
let no=100;
const line=(chat,who,d,c,extra={})=>({id:++no,chat_id:chat,person_id:who,kind:'text',at:iso(d,c),agreement_id:null,body:'PRIVATE words',...extra});
const ack=(chat,who,l,d,c)=>({id:++no,kind:'chat_acked',subject:'CHAT:'+chat,person_id:who,at:iso(d,c),data:{line:l.id},token_hash:'x'+no});
const deal=(o={})=>({id:G1,number:4,chat_id:C1,made_by:SAM,made_at:iso(fri,'11:00'),subject:'New price list',words:'PRIVATE agreement',belongs_to:'',people:[SAM,DANA],names:{},ended:null,...o});
// chats = { chat: { people, subject, closed_at } or [ids] }; asks = { person: [agreements that wait for that person] }
function database(chats,lines,more={}) {
  const of=x=>Array.isArray(x) ? {people:x} : x;
  const t={users:users(),hub_chats:Object.entries(chats).map(([id,x])=>({id,subject:'PRIVATE subject',closed_at:null,opened_at:iso(fri,'08:00'),last_line_at:lines.filter(l=>l.chat_id===id).map(l=>l.at).sort().at(-1)||iso(fri,'09:00'),...of(x)})),
    hub_chat_members:Object.entries(chats).flatMap(([chat_id,x])=>of(x).people.map(person_id=>({chat_id,person_id,read_at:null}))),hub_chat_lines:lines,hub_loop_events:[],hub_agreements:[],hub_agreement_answers:[],hub_alert_marks:[],...more};
  const asks=more.asks||{}; delete t.asks;
  const db={t,broken:'',reads:0,wrote:[],rpc:async(name,p)=>{ db.reads++; if(db.broken===name) return {data:null,error:{message:'pretend fault'}}; return name==='hub_messages_version' ? {data:3,error:null} : name==='hub_agreements_for_me' ? {data:structuredClone(asks[p.p_me]||[]),error:null} : {data:null,error:{message:'not here'}}; },
    from(name){ const f=[]; let lim=1e9, a=0, b=1e9, add=null, cols=''; const sorts=[]; const at=(r,k)=>r[k]===undefined ? null : r[k], w=x=>{f.push(x);return q;};
      const run=()=>{ db.reads++; if(db.broken===name) return {data:null,error:{message:'pretend fault'}};
        if(add) { db.wrote.push([name,add]); if((t[name]||[]).some(r=>r.token_hash && r.token_hash===add.token_hash)) return {data:null,error:{code:'23505',message:'duplicate key'}}; (t[name]=t[name]||[]).push({id:++no,at:new Date(db.now||0).toISOString(),...add}); return {data:null,error:null}; }
        let rows=(t[name]||[]).filter(r=>f.every(x=>x(r))); for(const [k,up] of [...sorts].reverse()) rows=[...rows].sort((x,y)=>(x[k]>y[k] ? 1 : x[k]<y[k] ? -1 : 0)*(up ? 1 : -1));
        rows=rows.slice(a,b+1).slice(0,Math.min(lim,1000)); if(/line:data->>line/.test(cols)) rows=rows.map(r=>({...r,line:String(r.data?.line)})); return {data:structuredClone(rows),error:null}; };
      const q={select:c=>{cols=c||'';return q;},order:(k,o)=>{sorts.push([k,o?.ascending!==false]);return q;},limit:n=>{lim=n;return q;},range:(x,y)=>{a=x;b=y;return q;},abortSignal:()=>q,
        eq:(k,v)=>w(r=>at(r,k)===v),is:(k,v)=>w(r=>at(r,k)===v),in:(k,l)=>w(r=>l.includes(at(r,k))),gt:(k,v)=>w(r=>Number(r[k])>v),gte:(k,v)=>w(r=>Date.parse(r[k])>=Date.parse(v)),like:(k,v)=>w(r=>String(r[k]).startsWith(v.replace(/%$/,''))),contains:(k,v)=>w(r=>v.every(x=>(r[k]||[]).includes(x))),
        insert(x){add=x;return q;},update(){db.wrote.push([name,'changed']);return q;},delete(){db.wrote.push([name,'deleted']);return q;},then(ok,bad){return Promise.resolve().then(run).then(ok,bad);}}; return q; }};
  return db; }

async function rules(m) {
  const bad=[]; const ok=(n,v,info)=>{ if(!v) bad.push(n+(info===undefined?'':' '+JSON.stringify(info).slice(0,400))); };
  const M=m.lib('message-morning-server'), R=m.lib('alert-rules'), P=m.lib('phone-alerts'); m.lib('chats-server').forgetMore();
  const run=async(db,d,c,saved={})=>{ const got=[]; db.now=et(d,c); const n=await M.messagesMorning(db,R.withStarts(saved),et(d,c),async(mark,to,push)=>{ if(db.t.hub_alert_marks.some(x=>x.mark===mark.mark)) return false; db.t.hub_alert_marks.push({mark:mark.mark,at:iso(d,c)}); got.push({who:NAMES[to[0]],n:to.length,mark,push}); return true; },()=>false);
    return Object.assign(got,{s:got.map(g=>g.who).sort().join(),n}); };
  const say=async(db,d,c,saved)=>(await run(db,d,c,saved)).s;
  // 1 · every morning until it is answered
  const m1=line(C1,SAM,fri,'16:12'), two=(l=[],e=[],o={})=>database({[C1]:[SAM,DANA]},[m1,...l],{hub_loop_events:e,...o});
  let db=two(), r=await run(db,sat,'08:00'); ok('at 8 in the morning: the person who has not answered, alone',r.s==='Dana' && r.n===1 && r[0].n===1,r);
  ok('once that morning',await say(db,sat,'08:10')===''); ok('not on a Sunday',await say(db,sun,'08:05')===''); ok('and again on Monday, and on Tuesday',await say(db,mon,'08:00')==='Dana' && await say(db,tue,'08:05')==='Dana');
  ok('not before 8, not after noon; until noon when the job was held up',await say(two(),sat,'07:50')==='' && await say(two(),sat,'12:00')==='' && await say(two(),sat,'11:50')==='Dana');
  ok('opening it does not stop it',await say(two([],[],{hub_chat_members:[{chat_id:C1,person_id:SAM,read_at:null},{chat_id:C1,person_id:DANA,read_at:iso(fri,'17:00')}]}),sat,'08:00')==='Dana');
  ok('a reply stops it; it is not asked of the writer then',await say(two([line(C1,DANA,fri,'17:00',{body:'ok'})]),sat,'08:00')==='');
  ok('Acknowledge stops it',await say(two([],[ack(C1,DANA,m1,fri,'17:00')]),sat,'08:00')===''); ok('closed: it stops',(await Promise.all([[],[line(C1,SAM,fri,'18:00',{kind:'closed'})]].map(l=>say(database({[C1]:{people:[SAM,DANA],closed_at:iso(fri,'18:00')}},[m1,...l]),sat,'08:00')))).join('')==='');
  ok('a plain thank you asks nothing',await say(database({[C1]:[SAM,DANA]},[line(C1,SAM,fri,'10:00',{body:'Thank you'})]),sat,'08:00')==='');
  const old=line(C1,SAM,'2026-05-04','10:00'); ok('a message of seven months ago still comes',await say(database({[C1]:[SAM,DANA]},[old]),sat,'08:00')==='Dana');
  if(m.heavy) { const many=[]; for(let i=0;i<10050;i++) many.push(line(C2,SAM,'2026-06-01','09:30',{body:'ok'})); db=database({[C1]:[SAM,DANA],[C2]:{people:[SAM,LEE]}},[...many,m1]); ok('too much to read in a year: the last two months are read instead',await say(db,sat,'08:00')==='Dana'); }
  ok('sent before 7 that morning: it comes; sent after 7: the next morning',await say(database({[C1]:[SAM,DANA]},[line(C1,SAM,sat,'06:50')]),sat,'08:00')==='Dana' && await say(database({[C1]:[SAM,DANA]},[line(C1,SAM,sat,'07:10')]),sat,'11:00')==='' && await say(database({[C1]:[SAM,DANA]},[line(C1,SAM,sat,'07:10')]),mon,'08:00')==='Dana');
  ok('switched OFF is OFF',await say(two(),sat,'08:00',{messages_wait:{on:false}})==='');
  // 2 · to whom
  ok('a group: everybody who has not answered; the outside accountant and somebody who left never',await say(database({[C1]:[SAM,DANA,LEE,REX,GONE]},[m1]),sat,'08:00')==='Dana,Lee');
  ok('in a group only the one who answered is free',await say(database({[C1]:[SAM,DANA,LEE]},[m1],{hub_loop_events:[ack(C1,LEE,m1,fri,'17:00')]}),sat,'08:00')==='Dana');
  ok('the owner about a message to the owner, and never about somebody else\'s',await say(database({[C1]:[DANA,BOSS]},[line(C1,DANA,fri,'10:00')]),sat,'08:00')==='Boss' && await say(database({[C1]:[BOSS,DANA]},[line(C1,BOSS,fri,'10:00')]),sat,'08:00')==='Dana');
  // 3 · the round: light on the database, and nobody is lost
  db=two(); await run(db,sat,'08:00'); db.reads=0; await run(db,sat,'09:10'); ok('an hour after the round nothing more is looked up that day',db.reads===2,db.reads);
  db=database({[C1]:[SAM,DANA,LEE]},[m1]); { const got=[]; await M.messagesMorning(db,R.withStarts({}),et(sat,'08:00'),async(mark,to)=>{ got.push(NAMES[to[0]]); db.t.hub_alert_marks.push({mark:mark.mark,at:iso(sat,'08:00')}); return true; },()=>got.length>0); r=await run(db,sat,'08:10'); ok('held up after the first one: the others get it ten minutes later',got.length===1 && got.concat(r.map(x=>x.who)).sort().join()==='Dana,Lee',[got,r.s]); }
  for(const name of ['users','hub_alert_marks','hub_chats','hub_chat_lines','hub_chat_members','hub_messages_version','hub_agreements_for_me']) { db=name==='hub_loop_events' ? two([],[ack(C1,DANA,m1,fri,'17:00')]) : two(); db.broken=name; m.lib('chats-server').forgetMore(); ok(name+' cannot be read: nothing rings and nothing is marked',await say(db,sat,'08:00')==='' && !db.t.hub_alert_marks.length); db.broken=''; ok('and it comes ten minutes later',await say(db,sat,'08:10')==='Dana'); }
  db=two([],[ack(C1,DANA,m1,fri,'17:00')]); db.broken='hub_loop_events'; ok('acknowledged or not is not known: nothing rings',await say(db,sat,'08:00')==='');
  // 4 · an agreement waits for a yes or a no
  const g1=line(C1,SAM,fri,'11:00',{agreement_id:G1,body:'Agreement'}), gdb=(l=[],o={})=>database({[C1]:[SAM,DANA]},[g1,...l],{hub_agreements:[deal()],asks:{[DANA]:[deal()]},...o});
  ok('an agreement: every morning',await say(gdb(),sat,'08:00')==='Dana'); ok('writing something else is no yes or no: it still comes',await say(gdb([line(C1,DANA,fri,'12:00',{body:'I will look'})]),sat,'08:00')==='Dana');
  ok('answered: it stops',await say(gdb([line(C1,DANA,fri,'12:00',{kind:'agreed'})],{asks:{}}),sat,'08:00')===''); ok('taken back: it stops',await say(gdb([],{asks:{},hub_agreement_answers:[{id:1,agreement_id:G1,answer:'withdrawn'}]}),sat,'08:00')==='');
  ok('over, and only to be read: it is no question',await say(gdb([line(C1,DANA,fri,'12:00',{body:'ok'})],{asks:{[DANA]:[deal({ended:'refused'})]}}),sat,'08:00')==='');
  // 5 · the phone
  const lots=()=>database({[C1]:{people:[SAM,DANA],subject:'PRIVATE one'},[C2]:{people:[LEE,DANA,KIM],subject:''},[C3]:{people:[DANA,BOSS]}},[m1,line(C1,SAM,fri,'16:20'),line(C2,LEE,sat,'06:05'),line(C3,BOSS,fri,'09:00')]);
  r=await run(lots(),sat,'08:00'); const p=r.find(x=>x.who==='Dana').push;
  ok('one alert for all of them: how many, and from whom',p.title==='KTC Hub · 4 messages wait for your answer' && /^From Boss Example, Sam Example and Lee Example\. Open the list to answer them\./.test(p.body) && /[؀-ۿ]/.test(p.body),p);
  ok('never a word or a subject',!JSON.stringify(r).includes('PRIVATE')); ok('one: the words for one',/^KTC Hub · 1 message waits for your answer$/.test((await run(two(),sat,'08:00'))[0].push.title));
  ok('it opens the list; one line in the history',p.url==='/?list=messages' && P.alertOpens(p.url)===p.url && P.alertSubject(p)==='DAILY:messages' && p.urgent===false,[p.url,P.alertSubject(p)]);
  ok('it fits a phone with long names',m.lib('open-lists').openPush('messages_wait','messages',12,{from:['W','V','X','Y','Z'].map(c=>c.repeat(60))}).body.length<=200);
  // 6 · the list
  const list=async(d,who,date=sat,clock='08:05')=>M.messagesListFor(d,who,et(date,clock));
  r=await list(lots(),DANA); ok('one line for each conversation, the oldest first; 4 messages in 3 conversations',r.ok && r.title==='4 messages wait for your answer' && r.under==='In 3 conversations' && r.rows.map(x=>x.open).join()===[C3,C1,C2].join() && r.rows.every(x=>x.kind==='chat'),r);
  ok('the subject, who, since when, how many',r.rows[1].no==='PRIVATE one' && r.rows[1].what==='Sam Example · Since yesterday, 4:12 PM · 2 messages' && r.rows[1].ack.length===2 && r.rows[1].note==='',r.rows[1]);
  ok('no subject: from whom; a group is said; today',r.rows[2].no==='Message from Lee Example' && r.rows[2].what==='Lee Example (group) · Since today, 6:05 AM',r.rows[2]); ok('never the message itself',!JSON.stringify(r).includes('PRIVATE words'));
  ok('only my own: Sam has nothing, Kim one, somebody without a sign-in nothing at all',(await list(lots(),SAM)).rows.length===0 && (await list(lots(),KIM)).rows.length===1 && !(await list(lots(),'')).ok);
  db=lots(); db.t.hub_chat_members.find(x=>x.chat_id===C1 && x.person_id===DANA).read_at=iso(fri,'16:30'); r=await list(db,DANA); ok('opened and not answered is said; only on that one',r.rows.map(x=>x.note).join('|')==='|You opened it, but did not answer|',r.rows);
  db.t.hub_chat_members.find(x=>x.chat_id===C1 && x.person_id===DANA).read_at=iso(fri,'16:15'); ok('opened before the last one came: not said',(await list(db,DANA)).rows.every(x=>!x.note)); db.t.hub_chat_lines.push(line(C1,SAM,sat,'08:04')); ok('the list has also what came just now',/5 messages/.test((await list(db,DANA)).title));
  r=await list(gdb(),DANA); ok('an agreement: its name, and only Open',r.rows.length===1 && r.rows[0].kind==='agreement' && r.rows[0].no==='Agreement · New price list' && r.rows[0].open===G1 && r.rows[0].chat===C1 && !r.rows[0].ack.length && r.title==='1 message waits for your answer' && r.under==='',r);
  r=await list(gdb([m1]),DANA); ok('a message beside an agreement: two lines',r.rows.map(x=>x.kind).join()==='agreement,chat' && r.rows[1].ack.join()===String(m1.id),r.rows);
  ok('an agreement I am not named in is a message',(await list(gdb([],{asks:{}}),DANA)).rows.map(x=>x.kind).join()==='chat'); db=two(); db.broken='hub_chat_lines'; ok('not known: it says so, never "nothing waits"',(await list(db,DANA)).why==='read');
  // 7 · Acknowledge
  db=lots(); r=await list(db,DANA); const row=r.rows[1]; db.now=et(sat,'08:06'); ok('Acknowledge on a line: all its messages, in the name of that person',(await M.ackFromList(db,DANA,row.chat,row.ack)).ok && db.wrote.length===2 && db.wrote.every(([t,x])=>t==='hub_loop_events' && x.kind==='chat_acked' && x.person_id===DANA && x.actor_id===DANA && x.subject==='CHAT:'+C1),db.wrote);
  r=await list(db,DANA); ok('and the line is gone, the others stay',r.rows.map(x=>x.open).join()===[C3,C2].join() && r.title==='2 messages wait for your answer' && r.under==='',r); ok('pressed twice: fine, nothing twice',(await M.ackFromList(db,DANA,row.chat,row.ack)).ok && db.t.hub_loop_events.length===2);
  db=lots(); ok('somebody who is not in it cannot',(await M.ackFromList(db,LEE,C1,[m1.id])).why==='not_mine' && !db.t.hub_loop_events.length); ok('nor the writer; nor a message of another conversation',!(await M.ackFromList(db,SAM,C1,[m1.id])).ok && !(await M.ackFromList(db,DANA,C2,[m1.id])).ok && !db.t.hub_loop_events.length);
  ok('nonsense is refused',(await Promise.all([[DANA,'x',[1]],[DANA,C1,[]],[DANA,C1,'1'],[DANA,C1,[-1,0,'a']],['',C1,[m1.id]],[DANA,C1,Array.from({length:41},(x,i)=>i+1)]].map(a=>M.ackFromList(db,...a)))).every(x=>x.why==='bad')); db.broken='hub_loop_events'; ok('not saved is said',(await M.ackFromList(db,DANA,C1,[m1.id])).why==='not_saved');
  ok('the reminder itself changes nothing',await (async()=>{ const d=lots(); await run(d,sat,'08:00'); await list(d,DANA); return !d.wrote.length; })());
  return bad;
}
function copy(changes) { // the same files, loaded apart, with deliberate faults
  const load=Module._load, copies=new Map(), compile=s=>require('sucrase').transform(s,{transforms:['jsx','imports'],production:true}).code;
  const need=f=>{ if(copies.has(f)) return copies.get(f).exports; const m=new Module(f); m.filename=f; m.paths=Module._nodeModulePaths(path.dirname(f)); copies.set(f,m);
    let s=fs.readFileSync(f,'utf8').replace(/\r\n/g,'\n'); for(const [a,b] of changes[path.basename(f,'.js')]||[]) { if(s.split(a).length!==2) throw Error('break not found once: '+a); s=s.split(a).join(b); }
    m.require=n=>{ const g=n.startsWith('.') ? path.resolve(path.dirname(f),n).replace(/(\.js)?$/,'.js') : null; return g && fs.existsSync(g) ? need(g) : load(n,m,false); }; m._compile(compile(s),f); return m.exports; };
  return {lib:n=>need(path.join(ROOT,'src/lib',n+'.js'))}; }
const L='message-morning-server', BREAKS=[
  ['on Sunday too',L,' || isSunday(today)',''],['all day long',L,' || hour >= MORNING_TO_HOUR',''],['at night',L,'hour < DAY_FROM_HOUR || ',''],['the switch does nothing',L,'!(rules.messages_wait && rules.messages_wait.on) || ',''],
  ['the accountant gets it',L,' && OUTSIDE.indexOf(u.role) === -1',''],['somebody who left gets it',L,'isActiveUser(u) && ',''],['only the last days',L,'LOOK_DAYS = [365, 60]','LOOK_DAYS = [14, 7]'],['no shorter look',L,'LOOK_DAYS = [365, 60]','LOOK_DAYS = [365]'],
  ['closed ones too',L,".is('closed_at', null)",''],['what came a minute ago rings',L,'dayStart(today) + FRESH_HOUR * 3600000','now'],['it looks all morning',L,'now - Date.parse(m.at) > ROUND_MS','false'],['the round ends at once',L,'now - Date.parse(m.at) > ROUND_MS','true'],
  ['a reply answers an agreement',L,'asks.forEach(function (a) {\n      var at','[].forEach(function (a) {\n      var at'],['an agreement stands there twice',L,'!(c.deals[m.id] && isAsk[low(c.deals[m.id])]) && ',''],['agreements that are over ask on',L,'a && !a.ended && ','a && '],
  ['agreements not known: silent',L,'if (!asks) { out[p] = null; return; }','if (!asks) { asks = []; }'],['the newest first',L,'return a.at - b.at ||','return b.at - a.at ||'],['opened is said too early',L,'>= r.last','>= r.at'],['only the last message is acknowledged',L,'r.lines.slice(-ACK_AT_ONCE)','r.lines.slice(-1).concat([])'],
  ['a failed Acknowledge says saved',L,"if (!d.ok && !wrong) { wrong = d.why; }",''],['conversations are counted, not messages',L,'r.lines.length); }, 0)','1); }, 0)'],['the subject goes to the phone','open-lists',"'From ' + fromWords(o.from) + '. Open","'From ' + fromWords(o.from) + ' PRIVATE. Open"],
  ['deals are not known','answer-waiting','if (l.agreement_id) { asks[l.id] = l.agreement_id; }',''],['the link is not one of the Hub','phone-alerts','bills|messages|mine|own_','bills|mine|own_'],
];
(async()=>{
  let pass=0, fail=0; const check=(n,v,info)=>{ if(v) { pass++; console.log('  ✓ '+n); } else { fail++; console.log('  ✗ '+n+(info===undefined?'':'  → '+JSON.stringify(info).slice(0,1500))); } };
  let bad=await rules({heavy:true,lib:n=>require('../src/lib/'+n)}); check('the real rules pass every step',!bad.length,bad);
  for(const [name,file,a,b] of BREAKS) { let found; try { found=await rules({heavy:/shorter/.test(name),...copy({[file]:[[a,b]]})}); } catch(e) { found=/break not found/.test(e.message) ? [] : [e.message]; if(!found.length) console.log('     · '+e.message); } check('caught: '+name,found.length>0); }
  bad=await rules({heavy:true,...copy({})}); check('and the unbroken copy passes',!bad.length,bad);

  // the 10-minute job, the switch and the names
  const w=rd('src/lib/alert-watch-server.js'); check('the 10-minute job runs it, waits for it, and says how many',/var letters = one \? zero : messagesMorning\(db, rules, now, ring, tooLate\)\.catch/.test(w) && w.includes('var waiting = await letters;') && w.includes('out.messages = waiting') && w.includes('&& !daily && !waiting &&'));
  const A=require('../src/lib/alert-rules'), rowA=A.alertRow('messages_wait'); check('one switch on Alerts & messages, ON from the start, always to the person concerned: no other names',rowA.starts && rowA.alone && rowA.daily && A.checkChange({kind:'messages_wait',on:false,people:null,next:[]},{}).ok && !A.checkChange({kind:'messages_wait',on:true,people:[LEE],next:[]},{}).ok && /[؀-ۿ]/.test(rowA.ar));
  check('a name in All messages',/messages_wait: 'messages waiting'/.test(rd('src/lib/all-messages.js')));

  // the route: the person comes from the sign-in
  const S=require('../src/lib/chats-server'), load=Module._load; S.forgetMore(); let who=DANA, db=database({[C1]:[SAM,DANA]},[line(C1,SAM,fri,'10:00')]); db.now=Date.now();
  Module._load=function(n,p,x) { if(/route-guards$/.test(n)) return {requireSignedIn:async()=>who ? {db,userId:who} : {error:'no',status:401},guardFail:()=>Response.json({ok:false},{status:401})}; if(/server-permissions$/.test(n) && /open-lists/.test(p.filename)) return {...load(n,p,x),loadUserPermissions:async(d,id)=>({role:id===REX ? 'accountant' : 'team',deny:{},perms:{}})}; return load(n,p,x); };
  const route=require('../src/app/api/open-lists/route'); Module._load=load; const post=async b=>{ const r=await route.POST({json:async()=>b}); return {status:r.status,...await r.json()}; };
  let j=await post({action:'list',list:'messages',person:SAM,userId:SAM}); check('the route: my own list, whoever the screen says',j.ok && j.rows.length===1 && j.rows[0].open===C1,j);
  who=SAM; j=await post({action:'list',list:'messages',person:DANA,userId:DANA}); check('and nobody else\'s',j.ok && !j.rows.length,j);
  j=await post({action:'ack',chat:C1,lines:db.t.hub_chat_lines.map(l=>l.id),person:DANA}); check('nobody can acknowledge for somebody else',!j.ok && !db.t.hub_loop_events.length,j);
  who=DANA; j=await post({action:'ack',chat:C1,lines:db.t.hub_chat_lines.map(l=>l.id)}); check('Acknowledge is saved, and the list is empty',j.ok && (await post({action:'list',list:'messages'})).rows.length===0,j);
  who=REX; check('the outside accountant has no such list',(await post({action:'list',list:'messages'})).status===403); who=''; check('no sign-in: nothing',(await post({action:'list',list:'messages'})).status===401 && (await post({action:'ack',chat:C1,lines:[1]})).status===401);

  // the box
  const React=global.React=require('react'), RDS=require('react-dom/server'), OL=require('../src/components/OpenLists'), draw=p=>RDS.renderToStaticMarkup(React.createElement(OL.OpenListCard,{list:'messages',ready:true,seen:{},acking:'',wrong:'',onOpen(){},onAck(){},onDone(){},onLater(){},onClose(){},onAgain(){},...p}));
  const rows=[{id:C1,kind:'chat',open:C1,chat:C1,no:'Blue samples',what:'Dana · Since yesterday, 4:12 PM',note:'You opened it, but did not answer',ack:[4,5]},{id:G1,kind:'agreement',open:G1,chat:C2,no:'Agreement · New price list',what:'Sam · Since Friday, 10:31 AM',note:'',ack:[]}], data={ok:true,list:'messages',title:'2 messages wait for your answer',under:'',rows}, n=(s,x)=>s.split(x).length-1;
  let c=draw({pop:true,data,count:1}); check('the box: Open on each line, Acknowledge on the messages, not on the agreement',n(c,'data-ol="open"')===2 && n(c,'data-ol="ack"')===1 && /You opened it, but did not answer/.test(c) && /رسايل مستنية ردك/.test(c) && /Close for today/i.test(c) && /Remind me/i.test(c),c.slice(0,600));
  check('it says what stops it',/Write back or press Acknowledge/.test(c)); check('one line: the same buttons, no big one that hides Acknowledge',(x=>n(x,'data-ol="ack"')===1 && !/data-ol="main"/.test(x))(draw({pop:true,data:{...data,rows:[rows[0]]}})));
  c=draw({data,acking:C1}); check('while it is saved nothing can be pressed twice',/SAVING/.test(c) && (c.match(/data-ol="(ack|open)" disabled=""/g)||[]).length===3,c.match(/data-ol="(ack|open)"[^>]{0,30}/g)); check('not saved: it says so',/could not be saved/.test(draw({data,wrong:'It could not be saved right now. Press Acknowledge again.'})));
  check('all answered: it says so',/Nothing waits for your answer any more/.test(draw({data:{...data,rows:[]}})));
  const page=rd('src/app/page.jsx'), hc=rd('src/components/HubChats.jsx'), ol=rd('src/components/OpenLists.jsx');
  check('Open: the conversation or the agreement itself; Messages closed again: the list comes back',/if \(row\.kind === 'agreement'\) openAskHere\(row\.open, row\.chat\); else openRecordAlert\('chat', row\.open\);/.test(page) && /from=\{listChat\?\.n \|\| 0\} onLeft=\{listChatLeft\}/.test(page) && /cameFor\.current = 0; onLeft\(\);/.test(hc));
  check('an order or a bill opened from the message: the list does not come over it',/away === true \|\|/.test(page) && /cameFor\.current = 0; onLeft\(true\);/.test(hc) && (hc.match(/goRecord\(on(Order|Bill), v\)/g)||[]).length===4); // v55.83-AMG: two more, from the box of an urgent message
  check('acknowledged on the list: the Messages tab counts again at once',/b\.action === 'ack' && j && j\.ok\) loadMyChats\(true\)/.test(page)); check('one person\'s messages are never kept for the next person',/if \(list !== MESSAGES_LIST\) \{ kept = /.test(ol));
  check('nothing says that others can or cannot read messages',!/private|only you can|admin can|owner can/i.test(draw({pop:true,data,count:1})));
  const news=rd('src/components/WhatsNewWidget.jsx'), at=news.indexOf("{ version: 'v55.83-ALI'"); check("What's New says it, and the runner knows this test",at>0 && /every morning/i.test(news.slice(at,at+3000)) && rd('scripts/run-accounting-bank-regression.js').includes('test-message-morning.cjs'));
  console.log('\n'+pass+' passed, '+fail+' failed'); process.exitCode=fail?1:0;
})().catch(e=>{ console.error(e); process.exit(1); });

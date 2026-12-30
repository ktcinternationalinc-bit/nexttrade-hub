// v55.83-ALW — the messages that still wait for a person, as a list that is always there: on top of Messages and on Home. Max 28 Dec 2026:
// "For all users. Is there a place for them that keeps open messages that have not been conceded and opened ... Should that be built."
// PROVES, with the REAL route and server code on a pretend database, and the REAL screens running: 1. who sees what, and when a message leaves the
// list; 2. the number on the tab = the lines of the list; 3. Messages; 4. Home: once each, until it is answered; 5. light on the database;
// 6. nothing of one person stays for the next; 7. what is not opened blinks in Messages (v55.83-AMV); What's New and the runner list. Invented people only, no network, no live data.
//   node __tests__/test-messages-waiting.cjs
const fs=require('fs'), path=require('path'), Module=require('module');
const ROOT=process.env.HUB_ROOT || path.join(__dirname,'..'), rd=f=>fs.readFileSync(path.join(ROOT,f),'utf8').replace(/\r\n/g,'\n');
let pass=0, fail=0; const check=(n,v,info)=>{ if(v) { pass++; console.log('  ✓ '+n); } else { fail++; console.log('  ✗ '+n+(info===undefined?'':'  → '+JSON.stringify(info).slice(0,900))); } };
const uid=c=>c.repeat(8)+'-'+c.repeat(4)+'-4'+c.repeat(3)+'-8'+c.repeat(3)+'-'+c.repeat(12);
const [BOSS,DANA,SAM,LEE]=['f','a','b','d'].map(uid), [C1,C2,C3,C4]=['1','2','3','4'].map(uid), G1=uid('7');
const NAMES={[BOSS]:'Boss',[DANA]:'Dana',[SAM]:'Sam',[LEE]:'Lee'}, TEAM=Object.keys(NAMES).map(id=>({id,name:NAMES[id],role:id===BOSS?'super_admin':'team',active:true}));
let clock=Date.parse('2026-12-28T10:00:00-05:00'); const iso=t=>new Date(t).toISOString(), ago=h=>clock-h*3600000; Date.now=()=>clock;

// ── a small pretend React that keeps the hooks of every component, and a pretend page
let stores={}, cur=null, dirty=false, effects=[], seen={}, timers=[], tn=0; const real={soon:setImmediate};
const hook=make=>{ const i=cur.i++; if(!cur.h[i]) cur.h[i]=make(); return cur.h[i]; };
const R={Fragment:'fragment',createElement:(type,p,...kids)=>({type,key:p&&p.key,props:{...p,children:kids}}),
  useState:v=>{ const x=hook(()=>({v:typeof v==='function'?v():v})); return [x.v,n=>{ const w=typeof n==='function'?n(x.v):n; if(!Object.is(w,x.v)) { x.v=w; dirty=true; } }]; },
  useRef:v=>hook(()=>({current:v})), createContext:v=>({v}), useContext:c=>c.v, useMemo:f=>{ hook(()=>0); return f(); }, useCallback:f=>{ hook(()=>0); return f; },
  useEffect:(fn,deps)=>{ const x=hook(()=>({})); if(!x.deps || !deps || deps.some((y,i)=>!Object.is(y,x.deps[i]))) { x.deps=deps||[]; effects.push(()=>{ if(x.off) x.off(); x.off=fn(); }); } }};
R.default=R; R.__esModule=true;
let who=null, db=null; const load=Module._load;
Module._load=function(n) { if(n==='react') return R; if(n==='react-dom') return {createPortal:x=>x};
  if(/route-guards$/.test(n)) return {requireSignedIn:async()=>who ? {db,userId:who,role:(TEAM.find(u=>u.id===who)||{}).role} : {error:'no',status:401},guardFail:()=>Response.json({ok:false},{status:401})}; return load.apply(this,arguments); };
require('sucrase/register');
global.document={visibilityState:'visible',body:{},addEventListener(){},removeEventListener(){},querySelector:()=>null}; global.window={innerWidth:420,addEventListener(){},removeEventListener(){}};
global.setInterval=(fn,ms)=>{ timers.push({id:++tn,fn,ms}); return tn; }; global.clearInterval=id=>{ timers=timers.filter(t=>t.id!==id); };
const T=require(path.join(ROOT,'src/lib/side-tabs.js')), CS=require(path.join(ROOT,'src/lib/chats-server.js')), route=require(path.join(ROOT,'src/app/api/chats/route.js'));
const HC=require(path.join(ROOT,'src/components/HubChats.jsx')), PH=require(path.join(ROOT,'src/components/PhoneAlerts.jsx')), W=require(path.join(ROOT,'src/components/WaitingMessages.jsx')).default;

// ── a pretend database. It adds and changes rows, never deletes; every question is counted
let no=100;
function database() {
  const t={users:TEAM,hub_chats:[],hub_chat_members:[],hub_chat_lines:[],hub_loop_events:[],hub_agreements:[],hub_agreement_answers:[]}; const d={t,asks:{},reads:0,broken:'',asked:[]};
  d.rpc=async(name,p)=>{ d.reads++; return d.broken===name ? {data:null,error:{message:'pretend fault'}} : name==='hub_messages_version' ? {data:3,error:null} : name==='hub_agreements_for_me' ? {data:structuredClone(d.asks[p.p_me]||[]),error:null} : {data:null,error:{message:'no '+name}}; };
  d.from=name=>{ const f=[], sorts=[]; let lim=1e9, a=0, b=1e9, add=null, put=null, cols=''; const at=(r,k)=>r[k]===undefined?null:r[k], num=v=>/^\d+$/.test(String(v))?Number(v):/^\d{4}-\d\d-\d\dT/.test(String(v))?Date.parse(v):v;
    const run=()=>{ d.reads++; d.asked.push(name); if(d.broken===name) return {data:null,error:{message:'pretend fault'}}; const rows=t[name]||[];
      if(add) { for(const x of [].concat(add)) { if(x.token_hash && rows.some(r=>r.token_hash===x.token_hash && r.kind===x.kind)) return {data:null,error:{code:'23505',message:'duplicate key'}}; rows.push({id:++no,at:iso(clock),...x}); } return {data:null,error:null}; }
      let hit=rows.filter(r=>f.every(x=>x(r))); if(put) { hit.forEach(r=>Object.assign(r,put)); return {data:structuredClone(hit),error:null}; }
      for(const [k,up] of [...sorts].reverse()) hit=[...hit].sort((x,y)=>(num(x[k])>num(y[k])?1:num(x[k])<num(y[k])?-1:0)*(up?1:-1));
      hit=hit.slice(a,b+1).slice(0,Math.min(lim,1000)); if(/line:data->>line/.test(cols)) hit=hit.map(r=>({...r,line:String(r.data?.line)})); return {data:structuredClone(hit),error:null}; };
    const w=x=>{ f.push(x); return q; };
    const q={select:c=>{ cols=c||''; return q; },order:(k,o)=>{ sorts.push([k,o?.ascending!==false]); return q; },limit:n=>{ lim=n; return q; },range:(x,y)=>{ a=x; b=y; return q; },abortSignal:()=>q,
      eq:(k,v)=>w(r=>String(at(r,k))===String(v)),neq:(k,v)=>w(r=>at(r,k)!==v),is:(k,v)=>w(r=>at(r,k)===v),not:(k,o,v)=>w(r=>at(r,k)!==v),in:(k,l)=>w(r=>l.map(String).includes(String(at(r,k)))),gt:(k,v)=>w(r=>num(r[k])>num(v)),gte:(k,v)=>w(r=>num(r[k])>=num(v)),lt:(k,v)=>w(r=>num(r[k])<num(v)),lte:(k,v)=>w(r=>num(r[k])<=num(v)),
      contains:(k,v)=>w(r=>v.every(x=>(r[k]||[]).includes(x))),or:s=>w(r=>[...s.matchAll(/chat_id\.eq\.([0-9a-f-]+),id\.gt\.(\d+)/g)].some(m=>r.chat_id===m[1] && r.id>Number(m[2]))),
      insert(x) { add=x; return q; },update(x) { put=x; return q; },delete() { throw Error('nothing is deleted'); },then:(ok,bad)=>Promise.resolve().then(run).then(ok,bad)}; return q; };
  return d; }
const chat=(id,people,subject,more={})=>{ db.t.hub_chats.push({id,people,subject,started_by:people[0],about_message:null,closed_at:null,closed_by:null,last_line_id:0,last_line_at:iso(ago(90)),started_at:iso(ago(90)),...more}); people.forEach(p=>db.t.hub_chat_members.push({chat_id:id,person_id:p,read_line_id:0,read_at:null,rang_line_id:0,seen_at:null})); };
const write=(id,by,body,t,more={})=>{ const l={id:++no,chat_id:id,person_id:by,kind:'text',body,at:iso(t),agreement_id:null,send_key:null,...more}; db.t.hub_chat_lines.push(l); const c=db.t.hub_chats.find(x=>x.id===id); c.last_line_id=l.id; c.last_line_at=l.at; read(id,by,t); return l; };
const read=(id,p,t)=>Object.assign(db.t.hub_chat_members.find(m=>m.chat_id===id && m.person_id===p),{read_line_id:db.t.hub_chats.find(c=>c.id===id).last_line_id,read_at:iso(t)});
// Dana: not opened (C1, two messages of Sam), opened without an answer (C2, of Lee, in a group), a thank you not opened (C3), all answered (C4)
let m1, m2, m3, thanks;
const world=()=>{ db=database(); CS.forgetMore(); chat(C1,[SAM,DANA],'Blue samples'); chat(C2,[LEE,DANA,SAM],'Truck list'); chat(C3,[BOSS,DANA],'Old price'); chat(C4,[SAM,DANA],'Finished');
  m3=write(C2,LEE,'Can you check the truck list?',ago(50)); read(C2,DANA,ago(49)); read(C2,SAM,ago(49)); write(C4,SAM,'Did it leave?',ago(40)); write(C4,DANA,'Yes',ago(39)); read(C4,SAM,ago(38));
  m1=write(C1,SAM,'Did the samples come?',ago(5)); m2=write(C1,SAM,'I need them today.',ago(4)); write(C3,DANA,'I sent the file.',ago(3)); thanks=write(C3,BOSS,'Thank you',ago(2)); };
const post=async(b,p=DANA)=>{ who=p; const r=await route.POST({json:async()=>b}); return {status:r.status,...await r.json()}; };
const list=async(p,had='')=>post({action:'list',asks:true,waits:had},p), say=j=>j.waits.rows.map(r=>r.no+(r.kind==='agreement'?'!':'')+(r.opened?' opened':' new')).join(', ');

// ── the screens, running against that route
let tree=null, calls=[], shown=0;
const expand=(t,at)=>{ if(!t || typeof t!=='object') return t; if(Array.isArray(t)) return t.map((x,i)=>expand(x,at+'.'+(x&&x.key!=null?x.key:i)));
  if(typeof t.type==='function') { const k=at+'/'+t.type.name; seen[k]=true; const was=cur; cur=stores[k]=stores[k]||{h:[]}; cur.i=0; const out=t.type(t.props); cur=was; return expand(out,k); }
  return {type:t.type,props:{...t.props,children:expand(t.props.children,at+'<')}}; };
const call=async b=>{ calls.push(b); return post(b,shown); };
const draw=()=>{ let n=0; do { dirty=false; effects=[]; seen={}; tree=expand(R.createElement('page',{},R.createElement(HC.default,{call,signedIn:!!shown,myId:shown||undefined,teamUsers:TEAM,fmtWhen:v=>v}),R.createElement(PH.PhoneAlertsFeed,{fmtWhen:v=>v})),'p'+shown);
  Object.keys(stores).forEach(k=>{ if(!seen[k]) { stores[k].h.forEach(x=>{ if(x && x.off) x.off(); }); delete stores[k]; } }); effects.forEach(f=>f()); } while(dirty && ++n<60); };
const settle=async()=>{ for(let i=0;i<40;i++) { await new Promise(r=>real.soon(r)); if(i%4===3) draw(); } };
const find=(k,v,t=tree,out=[])=>{ if(Array.isArray(t)) t.forEach(x=>find(k,v,x,out)); else if(t && typeof t==='object') { if(t.props[k]!==undefined && (v===null || t.props[k]===v)) out.push(t); find(k,v,t.props.children,out); } return out; };
const words=t=>t==null || typeof t==='boolean' ? '' : typeof t!=='object' ? String(t) : Array.isArray(t) ? t.map(words).join(' ') : words(t.props.children), clean=t=>words(t).replace(/\s+/g,' ').trim();
const inPanel=()=>find('data-hub-chats','list')[0], home=()=>find('data-phone-alerts','feed')[0], rowsIn=t=>t ? find('data-wait','row',t) : [], ids=t=>rowsIn(t).map(r=>r.props['data-id']).join();
const tabN=()=>{ const n=find('data-hub-chats','tab-new')[0]; return n ? clean(n) : ''; }, press=async t=>{ t.props.onClick({preventDefault(){},stopPropagation(){}}); draw(); await settle(); }, inRow=(t,id,b)=>find('data-wait',b,rowsIn(t).find(r=>r.props['data-id']===id))[0];
const enter=async p=>{ shown=p; draw(); await settle(); };

(async()=>{
  console.log('\n1. Who sees what'); world(); let j=await list(DANA);
  check('not opened, and opened without an answer; the oldest first; what is answered is not there',say(j)==='Truck list opened, Blue samples new, Old price new',j.waits);
  check('the subject, who, since when, how many',j.waits.rows[1].what==='Sam · Since today, 5:00 AM · 2 messages' && j.waits.rows[0].what==='Lee (group) · Since Saturday, 8:00 AM',j.waits.rows);
  check('never what somebody wrote',!/samples come|truck list\?|Thank you/.test(JSON.stringify(j.waits))); check('only these facts go to the screen',Object.keys(j.waits.rows[0]).join()==='id,kind,chat,no,what,opened,ack',Object.keys(j.waits.rows[0]));
  check('Sam: the group Sam opened; Lee and the owner answered everything: nothing',say(await list(SAM))==='Truck list opened' && say(await list(LEE))==='' && say(await list(BOSS))==='',[say(await list(SAM)),say(await list(LEE)),say(await list(BOSS))]);
  check('the person comes from the sign-in, whatever the screen says',(who=SAM,say(await post({action:'list',asks:true,waits:'',person:DANA,userId:DANA},SAM)))==='Truck list opened'); check('no sign-in: nothing',(await post({action:'list',waits:''},'')).status===401);
  j=await list(DANA); const M=require(path.join(ROOT,'src/lib/message-morning-server.js')), eight=await M.messagesListFor(db,DANA,clock); check('the same rule as the list of 8 AM: every line of it is here; more is only what is not opened',eight.rows.map(r=>r.no).join()==='Truck list,Blue samples' && j.waits.rows.filter(r=>!eight.rows.some(e=>e.id===r.id)).every(r=>!r.opened),eight.rows);
  read(C1,DANA,clock); check('opened: it stays, in the other part',say(await list(DANA))==='Truck list opened, Blue samples opened, Old price new',say(await list(DANA))); read(C3,DANA,clock); check('a thank you leaves when it is opened',say(await list(DANA))==='Truck list opened, Blue samples opened');
  write(C1,SAM,'Are you there?',clock+60000); check('a new message in it: not opened again, since the oldest one',say(await list(DANA))==='Truck list opened, Blue samples new' && /5:00 AM · 3 messages/.test((await list(DANA)).waits.rows[1].what),(await list(DANA)).waits.rows);
  write(C1,DANA,'Yes, they came.',clock+120000); check('a reply: gone',say(await list(DANA))==='Truck list opened'); j=await post({action:'ack',id:C2,lines:[m3.id]}); check('Acknowledge: gone, for me alone',j.ok && say(await list(DANA))==='' && say(await list(SAM))==='Truck list opened, Blue samples new',[j,say(await list(DANA)),say(await list(SAM))]);
  world(); Object.assign(db.t.hub_chat_members.find(m=>m.chat_id===C1 && m.person_id===DANA),{read_line_id:m1.id,read_at:iso(clock)}); check('I was in the conversation after it came, but never saw it: not opened',/Blue samples new/.test(say(await list(DANA))),say(await list(DANA)));
  world(); db.t.hub_chats[0].closed_at=iso(clock); write(C1,SAM,'',clock,{kind:'closed'}); read(C1,DANA,clock); check('the conversation was closed, and I saw it: gone',say(await list(DANA))==='Truck list opened, Old price new',say(await list(DANA)));
  world(); check('for somebody else nobody can acknowledge, and a message of another conversation neither',!(await post({action:'ack',id:C1,lines:[m1.id]},LEE)).ok && !(await post({action:'ack',id:C1,lines:[m3.id]})).ok && !db.t.hub_loop_events.length); check('nonsense is refused',!(await post({action:'ack',id:C1,lines:[]})).ok && !(await post({action:'ack',id:'x',lines:[1]})).ok);
  j=await post({action:'ack',id:C1,lines:[m1.id,m2.id]}); check('Acknowledge on a line: all its messages; it stays unread in the conversation, as before',j.ok && db.t.hub_loop_events.length===2 && say(await list(DANA))==='Truck list opened, Old price new' && (await list(DANA)).list.find(c=>c.id===C1).fresh===2);
  const deal={id:G1,number:4,chat_id:C4,made_by:SAM,made_at:iso(ago(1)),subject:'New price list',words:'PRIVATE',belongs_to:'',people:[SAM,DANA],names:{},ended:null}; world(); db.t.hub_agreements.push({...deal,send_key:'k'}); write(C4,SAM,'Agreement',ago(1),{agreement_id:G1}); db.asks={[DANA]:[deal]};
  j=await list(DANA); check('an agreement that waits for my yes or no: one line of its own, no Acknowledge',say(j)==='Truck list opened, Blue samples new, Old price new, Agreement · New price list! new' && !j.waits.rows[3].ack.length && j.waits.rows[3].chat===C4 && !/PRIVATE/.test(JSON.stringify(j.waits)),j.waits.rows);
  read(C4,DANA,clock); check('opened, no yes or no: it stays',/New price list! opened$/.test(say(await list(DANA))),say(await list(DANA))); db.asks={}; write(C4,DANA,'',clock,{kind:'agreed',agreement_id:G1}); check('answered: gone',!/New price/.test(say(await list(DANA))),say(await list(DANA)));
  check('the wider list never reaches the alert of 8 AM',!/withUnseen|unseen/.test(rd('src/lib/message-morning-server.js').split('export async function messagesMorning')[1].split('// ── the box on the screen')[0]));

  console.log('\n2. Light on the database'); world(); j=await list(DANA); const mark=j.waits.mark, first=db.reads; db.reads=0; let k=await list(DANA,mark); const again=db.reads;
  check('nothing changed: it is not looked up again, and the screen keeps its list',k.ok && k.waits===undefined && again<=first-5,[first,again]); write(C2,LEE,'And the second one?',clock); k=await list(DANA,mark); check('something changed: it is',k.waits && k.waits.mark!==mark && say(k)==='Truck list new, Blue samples new, Old price new',k.waits);
  db.reads=0; await list(DANA,k.waits.mark); const known=db.reads; db.reads=0; k=await post({action:'list',asks:true}); check('a page from before this build does not get it, and costs nothing more',k.ok && k.waits===undefined && db.reads===known,[db.reads,known]);
  for(const t of ['hub_agreements_for_me','users']) { world(); db.broken=t; k=await list(DANA); check('not known ('+t+'): the messages come, and no list that says too little',k.ok && k.list.length===4 && k.waits===undefined,k.waits); }

  console.log('\n3. Messages, running'); world(); await enter(DANA);
  check('the tab says as many as the list has lines, and blinks',tabN()==='3 WAITING' && find('data-hub-blink','tab').length===1,tabN()); check('Home has the same lines',ids(home())===[C1,C3,C2].join(),ids(home()));
  await press(find('data-hub-chats','tab')[0]); check('Messages: the list on top, first what is not opened',ids(inPanel())===[C1,C3,C2].join() && /^\+ New conversation .*Messages waiting for you · 3 .*Not opened · 2 .*Opened, no answer yet · 1 .*Other open conversations · 1 /.test(clean(inPanel())),clean(inPanel()));
  check('a conversation stands there once: only the answered one is below',find('data-hub-chats','row',inPanel()).map(r=>r.props['data-chat-id']).join()===C4,find('data-hub-chats','row',inPanel()).map(r=>r.props['data-chat-id'])); check('its newest words show in Messages, not on Home',/I need them today/.test(clean(inPanel())) && !/I need them today/.test(clean(home())));
  calls=[]; const busy=inRow(inPanel(),C1,'ack'); busy.props.onClick(); busy.props.onClick(); draw(); check('while it is saved nothing can be pressed twice',/SAVING/.test(clean(inPanel())) && find('data-wait','ack',inPanel()).concat(find('data-wait','open',inPanel()),find('data-wait','ack',home())).every(b=>b.props.disabled===true)); await settle();
  check('Acknowledge: one call with all its messages, and the line leaves both places',calls.filter(c=>c.action==='ack').length===1 && calls.find(c=>c.action==='ack').lines.join()===[m1.id,m2.id].join() && ids(inPanel())===[C3,C2].join() && ids(home())===[C3,C2].join(),[calls,ids(inPanel())]);
  db.broken='hub_loop_events'; await press(inRow(inPanel(),C2,'ack')); check('not saved: it says so, and the line stays',/could not be saved/.test(clean(find('data-wait','wrong',inPanel())[0])) && ids(inPanel())===[C3,C2].join(),clean(inPanel())); db.broken='';
  await press(inRow(inPanel(),C2,'ack')); check('pressed again: saved',ids(inPanel())===C3 && !find('data-wait','wrong').length); await press(inRow(inPanel(),C3,'open')); check('OPEN: that conversation',calls.some(c=>c.action==='open' && c.id===C3) && !inPanel());
  read(C3,DANA,clock); const back=find('data-hub-chats','back').concat(find('data-hub-chats','thread-back'))[0]; HC.openChatsPanel(); draw(); await settle(); check('nothing waits: Messages says so, and every conversation stands below',/No message waits for you\./.test(clean(inPanel())) && find('data-hub-chats','row',inPanel()).length===4 && /Open · 4/.test(clean(inPanel())),clean(inPanel()));
  HC.closeChatsPanel(); draw(); await settle(); check('and the tab no longer blinks (acknowledged and not opened: only NEW); Home shows nothing',tabN()==='1 NEW' && !find('data-hub-blink','tab').length && !rowsIn(home()).length,[tabN(),ids(home())]);

  console.log('\n4. Home, running'); write(C1,SAM,'One more thing?',clock); await HC.loadMyChats(true); draw(); await settle(); check('a new message stands on Home and on the tab',ids(home())===C1 && tabN()==='1 WAITING',[ids(home()),tabN()]);
  read(C1,DANA,clock); await HC.loadMyChats(true); draw(); await settle(); check('opened and not answered: it stays, and the tab goes on',ids(home())===C1 && /Opened, no answer yet · 1/.test(clean(home())) && tabN()==='1 WAITING',clean(home()));
  calls=[]; await press(inRow(home(),C1,'open')); check('OPEN on Home: Messages at that conversation',calls.some(c=>c.action==='open' && c.id===C1)); HC.closeChatsPanel(); draw(); await settle();
  clock+=31000; calls=[]; await HC.loadMyChats(false); check('by itself it asks with the mark it has',calls.length===1 && /^[0-9a-f]{20}$/.test(calls[0].waits),calls); draw(); check('and keeps the list',ids(home())===C1); clock+=5*60000; calls=[]; await HC.loadMyChats(false); check('after five minutes it looks again',calls[0].waits==='',calls);
  db.broken='users'; await HC.loadMyChats(true); check('the list cannot be read right now: the one it has stays',HC.waitingRows().length===1); clock+=31000; calls=[]; await HC.loadMyChats(false); check('and it is asked again with every look, until it is known',calls[0].waits==='',calls); db.broken='';
  await press(inRow(home(),C1,'ack')); check('Acknowledge on Home: gone',ids(home())==='' && tabN()==='',[ids(home()),tabN()]);
  world(); db.t.hub_agreements.push({...deal,send_key:'k'}); write(C4,SAM,'Agreement',ago(1),{agreement_id:G1}); db.asks={[DANA]:[deal]}; await HC.loadMyChats(true); draw(); HC.putMessageBoxesOff(); draw(); await settle();
  check('an agreement stands on Home, with OPEN alone',rowsIn(home()).length===4 && !inRow(home(),G1,'ack') && !/PRIVATE/.test(clean(tree)),clean(home())); await press(inRow(home(),G1,'open')); check('OPEN: the agreement itself comes up, with its words and the answers',/PRIVATE/.test(clean(tree)) && /agree/i.test(clean(tree)),clean(tree).slice(0,600));
  world(); await HC.loadMyChats(true); draw(); check('three wait again',HC.waitingRows().length===3); db.broken='users'; await enter(SAM); check('another person signs in and the list is not known: nothing of Dana shows',HC.waitingRows()===null && !rowsIn(tree).length,HC.waitingRows()); db.broken=''; await enter(DANA); check('Dana again',HC.waitingRows().length===3); await enter(LEE); check('another person on the same page: nothing of Dana stays',!rowsIn(tree).length && !(HC.waitingRows()||[]).length && !/Blue samples|Old price/.test(clean(tree)),clean(tree)); await enter(0); check('signed out: nothing is known',HC.waitingRows()===null && !rowsIn(tree).length);

  console.log('\n5. Home: a message stands there once');
  const al=(id,what,subject,o={})=>({id,what,subject,title:'KTC Hub · '+what+' '+id,body:'',url:'/?chat='+C1,at:iso(ago(1)),times:1,devices:1,delivered:1,on:[],opened_at:null,done_at:null,done_how:'',...o}), rows=[{id:C1,kind:'chat',chat:C1,no:'Blue samples',what:'Sam · Since today, 5:00 AM',opened:true,ack:[1]}];
  const alerts=[al(1,'chat_line','CHAT:'+C1,{done_at:iso(ago(0)),done_how:'You read it'}),al(2,'chat_line','CHAT:'+C3),al(3,'answer_late','ANSW:'+C1+':55'),al(4,'answer_late','ANSW:'+C1+':55:team'),al(5,'messages_wait','DAILY:messages'),al(6,'ticket_assigned','TKT:'+uid('9'))], left=(a,w)=>T.alertsBeside(a,w).map(a=>a.id).join();
  check('an alert about a message on the list is not beside it, nor under Completed; a manager\'s alert and all others stay',left(alerts,rows)==='2,4,6',left(alerts,rows)); check('nothing waits, or not known: every alert as before',left(alerts,[])==='1,2,3,4,5,6' && left(alerts,null)==='1,2,3,4,5,6');
  const feed=p=>{ cur={h:[],i:0}; return expand(R.createElement(PH.PhoneAlertsList,{list:alerts,view:'waiting',fmtWhen:()=>'9:00',...p}),'f'); }; let f=feed({waits:rows});
  check('the messages on top, then the other alerts; the number counts both',/^Messages and alerts · 3 new .*Waiting for you \( ?4 ?\).*Completed \( ?0 ?\).*Messages waiting for you · 1 .*Other alerts · 3 /.test(clean(f)),clean(f)); f=feed({waits:rows,list:[]}); check('only a message: no "nothing is waiting" under it',rowsIn(f).length===1 && !find('data-phone-alerts','feed-empty',f).length);
  f=feed({waits:rows,view:'done'}); check('Completed shows no message that waits',!rowsIn(f).length && find('data-phone-alerts','feed-empty',f).length===1); f=feed({waits:[]}); check('nothing waits: the box as it was, all alerts',!rowsIn(f).length && find('data-phone-alerts','feed-row',f).length===5 && !/Other alerts/.test(clean(f)),clean(f));
  check('not known: exactly the old box',/^Phone alerts · 5 new /.test(clean(feed({waits:null})))); check('it says nothing about who else can read, and promises nothing',!/private|only you can|admin|owner/i.test(rd('src/components/WaitingMessages.jsx').split('export default')[1]+clean(feed({waits:rows}))));

  console.log('\n6. The number on the tab'); const tab=(...a)=>{ const s=T.tabState(...a); return [s.waits,s.ask?s.ask.id:'-'].join(); }, ask=[{id:G1,chat:C4}], gRow={id:G1,kind:'agreement',chat:C4};
  check('as many as the list has lines',tab([],[],{},rows)==='1,-' && tab([],ask,{},[...rows,gRow])==='2,-'); check('only an agreement: the tab opens it',tab([],ask,{},[gRow])==='1,'+G1); check('not known yet: as before',tab([{id:C1,fresh:1,news:{n:1}}],[],{},null)==='1,-');
  check('answered here just now: its line is gone at once',T.stillWaits([...rows,gRow],{[G1]:true}).length===1 && T.stillWaits(null,{})===null); check('the page has one drawing of it in Messages and one on Home',(rd('src/components/HubChats.jsx').match(/<WaitingMessages /g)||[]).length===1 && (rd('src/components/PhoneAlerts.jsx').match(/<WaitingMessages /g)||[]).length===1);
  check('Home draws the box for everybody, without a condition',/<GetPhoneFeedLine \/>\{[^\n]*\}\n\s*<OneListHome>[^\n]*\n\s*<PhoneAlertsFeed onOpenLink/.test(rd('src/app/page.jsx')));

  console.log('\n7. The conversation with something new blinks in Messages (v55.83-AMV, Max 30 Dec 2026)');
  const blinks=()=>find('data-hub-blink','row',inPanel()).map(r=>r.props['data-id']||r.props['data-chat-id']).sort().join(), head=()=>find('data-hub-chats','head-new')[0], all=(...a)=>[...a].sort().join();
  const poll=async()=>{ clock+=31000; timers.filter(t=>t.ms===30000).forEach(t=>t.fn()); await settle(); }, goList=async()=>{ HC.openChatsPanel(); draw(); await settle(); };
  world(); await enter(DANA); check('Home stands still',rowsIn(home()).length===3 && !find('data-hub-blink','row',home()).length); await goList();
  check('every conversation with a message that is not opened blinks; the one I opened and the answered one do not',blinks()===all(C1,C3) && ids(inPanel())===[C1,C3,C2].join(),blinks());
  check('the number on top, which never scrolls away, blinks too',head().props['data-hub-blink']==='block' && clean(head())==='2 new',head()&&clean(head()));
  write(C4,DANA,'My own words',clock); await poll(); check('what I wrote myself never makes it blink',blinks()===all(C1,C3),blinks());
  write(C2,LEE,'And the second one?',clock); await poll(); check('somebody answers while the list is open: that conversation starts to blink by itself',blinks()===all(C1,C2,C3) && /Not opened · 3/.test(clean(inPanel())),blinks());
  await press(inRow(inPanel(),C1,'open')); check('inside a conversation the number on top stands still',!inPanel() && find('data-hub-chats','thread').length===1 && !(head() && head().props['data-hub-blink']));
  await poll(); await goList(); check('opened: it stands still, the others go on',blinks()===all(C2,C3) && /Opened, no answer yet · 1/.test(clean(inPanel())),[blinks(),clean(inPanel())]);
  await press(inRow(inPanel(),C3,'ack')); check('acknowledged: it stands still, below',blinks()===C2 && find('data-hub-chats','row',inPanel()).some(r=>r.props['data-chat-id']===C3),blinks());
  await press(inRow(inPanel(),C2,'ack')); check('nothing new left: nothing blinks, not the number either',blinks()==='' && !(head() && head().props['data-hub-blink']),blinks());
  HC.closeChatsPanel(); await enter(0); world(); db.broken='users'; await enter(DANA); await goList(); check('the list of what waits is not known: the conversations blink as they stand',HC.waitingRows()===null && blinks()===all(C1,C3),blinks()); db.broken=''; await enter(0);
  const css=rd('src/components/HubChats.jsx'), look=require(path.join(ROOT,'src/components/chat-look.jsx')).C, lum=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255).map(v=>v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4).reduce((t,v,i)=>t+v*[0.2126,0.7152,0.0722][i],0), contrast=(a,b)=>{ const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p); return (x+0.05)/(y+0.05); };
  check('it changes between dark red and black, and the words are easy to read on both',css.includes('@keyframes hub-chats-row{0%,55%{background:'+look.news+'}56%,100%{background:'+look.panel+'}}') && [look.news,look.panel].every(b=>[look.text,look.body,look.sub].every(t=>contrast(b,t)>=6.5)),[look.sub,look.body].map(t=>contrast(look.news,t)));
  cur={h:[],i:0}; const still=find('data-wait','row',expand(R.createElement(W,{blink:true,rows:[{...rows[0],opened:false},{...rows[0],id:C2,opened:true}]}),'s')); check('for a person whose device asks for less movement it stays dark red',still[0].props.style.background===look.news && still[1].props.style.background===look.panel && /prefers-reduced-motion: reduce\)\{\[data-hub-blink\]\{animation:none\}\}/.test(css));
  check("What's New says it",/version: 'v55\.83-AMV'[^\n]*blink/.test(rd('src/components/WhatsNewWidget.jsx')));

  const news=rd('src/components/WhatsNewWidget.jsx'), n0=news.indexOf("{ version: 'v55.83-ALW'"), mine=news.slice(n0,news.indexOf('{ version:',n0+5)); check("What's New says it in plain words, and the runner knows this test",n0>0 && /Messages waiting for you/.test(mine) && !/can read|private/i.test(mine) && rd('scripts/run-accounting-bank-regression.js').includes('test-messages-waiting.cjs'));
  console.log('\n'+pass+' passed, '+fail+' failed'); process.exit(fail?1:0);
})().catch(e=>{ console.error(e); process.exit(1); });

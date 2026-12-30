// The four daily ticket reminders — v55.83-AJG. Max 24 Dec 2026: "I need to put an alert now for overdue tickets ... the day before a
// ticket is due ... the day of ... and then a daily one with all of their overdue tickets ... Those should be pop-ups as well", and "if you
// are the opener, anybody that closed the ticket that you opened, you will get that message".
// PROVES, on the REAL files with a pretend database and pretend phones (no network, no live data, invented people and numbers):
//   1. which ticket is in whose list, day by day; private and confidential tickets; helpers; people who left;
//   2. the morning, from the real 10-minute job: one alert per person and list, 8 AM Eastern, once, not on Sunday (late), not at night;
//      nothing of a title or a comment on the phone;
//   3. the old alert about late tickets does not say the same thing twice; OFF is OFF; added names get the whole team;
//   4. nobody opened it: the next person gets that person's list, only while something is still in it;
//   5. the list for the screen: whose it is, who may read somebody else's, who closed it and with which words, "looked at";
//   6. the box on the screen, the way to the ticket and back, and every way in (tapped alert, Home, address);
//   7. deliberate breaks: every wrong version of this code must be caught.
//   node __tests__/test-ticket-reminders.js
const fs=require('fs'), path=require('path'), crypto=require('crypto'), Module=require('module');
require('sucrase/register');
const ROOT=path.join(__dirname,'..'), rd=f=>fs.readFileSync(path.join(ROOT,f),'utf8').replace(/\r\n/g,'\n');
let pass=0, fail=0, finished=false; process.exitCode=1;
process.on('exit',()=>{ if(!finished) console.log('TEST STOPPED BEFORE ITS END'); });
const check=(name,ok,info)=>{ if(ok) pass++; else { fail++; console.log('  ✗ '+name+(info!==undefined ? '  → '+JSON.stringify(info).slice(0,700) : '')); } };
const same=(name,a,b)=>check(name,JSON.stringify(a)===JSON.stringify(b),{got:a,want:b});

const T=require('../src/lib/ticket-reminders'), S=require('../src/lib/ticket-reminders-server'), W=require('../src/lib/alert-watch-server');
const P=require('../src/lib/phone-alerts'), A=require('../src/lib/alert-rules'), WP=require('../src/lib/web-push-lite'), AM=require('../src/lib/all-messages');
const uid=c=>c.repeat(8)+'-'+c.repeat(4)+'-4'+c.repeat(3)+'-8'+c.repeat(3)+'-'+c.repeat(12);
const [BOSS,DANA,SAM,LEE,KIM,REX,GONE]=['f','a','b','c','d','e','9'].map(uid);
const names={[BOSS]:'Boss',[DANA]:'Dana',[SAM]:'Sam',[LEE]:'Lee',[KIM]:'Kim',[REX]:'Rex',[GONE]:'Left'};
const HOUR=3600000, et=(date,clock)=>Date.parse(date+'T'+clock+':00-05:00'), iso=ms=>new Date(ms).toISOString();
let NOW=et('2026-12-23','08:05'); Date.now=()=>NOW;   // a Wednesday
const DAY='2026-12-23';

// ── a pretend database: add and read only
const VIEWS={hub_alert_rules_now:['hub_alert_rules','kind','id'],hub_own_alerts_now:['hub_own_alerts','alert','version']};
function database(t) {
  const db={t,broken:[],wrong:[],log:[],from(name) {
    const tests=[], sorts=[]; let top=1e6, from=0, adding=null, bad=false, cols='*';
    const run=()=>{
      db.log.push(name+(adding ? ':insert' : ''));
      if(db.broken.includes(name+(adding ? ':insert' : ''))) return {data:null,error:{message:'pretend fault'}};
      if(bad && name==='hub_push_subscriptions') return {data:null,error:null};
      if(bad) { db.wrong.push(name); return {data:null,error:{code:'42501',message:'permission denied'}}; }
      const real=VIEWS[name]?.[0]||name;
      if(!t[real]) return {data:null,error:{code:'42P01',message:'relation "'+name+'" does not exist'}};
      if(adding) {
        for(const x of [].concat(adding)) {
          const key={hub_alert_marks:['mark'],hub_loop_events:x.token_hash ? ['kind','token_hash'] : null}[name];
          if(key && t[name].some(r=>key.every(k=>String(r[k])===String(x[k])))) return {data:null,error:{code:'23505',message:'duplicate key'}};
          t[name].push({id:t[name].length+1,at:iso(NOW),...structuredClone(x)});
        }
        return {data:null,error:null};
      }
      let rows=t[real];
      if(name==='hub_alert_rules_now' && !rows.some(r=>r.kind==='my_items')) rows=rows.concat([{id:0,kind:'my_items',is_on:false,people:null,next_people:[],on_since:null,next_since:null,replaces:0,changed_by:null,changed_at:null}]);   // v55.83-AMQ: these are the alerts of before; the one alert of the morning (ON for everybody) has its own test, test-my-morning.cjs
      if(VIEWS[name]) { const [,k,v]=VIEWS[name]; rows=rows.filter(r=>!rows.some(x=>x[k]===r[k] && Number(x[v])>Number(r[v]))); }
      rows=rows.filter(r=>tests.every(f=>f(r)));
      for(const [k,up] of [...sorts].reverse()) rows=[...rows].sort((a,b)=>(a[k]>b[k] ? 1 : a[k]<b[k] ? -1 : 0)*(up ? 1 : -1));
      return {data:structuredClone(rows.slice(from,from+top)).map(r=>cols==='*' ? r : Object.fromEntries(cols.split(',').map(c=>c.trim()).filter(Boolean).map(c=>[c,r[c]??null]))),error:null};
    };
    const val=(r,k)=>k.split(/->>?/).reduce((v,p)=>v==null ? v : v[p],r), big=v=>typeof v==='string' && /^\d{4}-\d\d-\d\d(T|$)/.test(v) ? Date.parse(v) : v;
    const cmp=(k,v,f)=>{ tests.push(r=>val(r,k)!=null && f(big(val(r,k)),big(v))); return q; };
    const q={select(c){cols=c||'*';return q},insert(x){adding=x;return q},update(){bad=true;return q},delete(){bad=true;return q},upsert(){bad=true;return q},abortSignal:()=>q,
      eq(k,v){tests.push(r=>String(val(r,k))===String(v));return q},neq(k,v){tests.push(r=>val(r,k)!=null && String(val(r,k))!==String(v));return q},
      in(k,l){tests.push(r=>l.some(x=>String(x)===String(val(r,k))));return q},is(k){tests.push(r=>val(r,k)==null);return q},
      gte:(k,v)=>cmp(k,v,(a,b)=>a>=b),gt:(k,v)=>cmp(k,v,(a,b)=>a>b),lte:(k,v)=>cmp(k,v,(a,b)=>a<=b),lt:(k,v)=>cmp(k,v,(a,b)=>a<b),
      like(k,v){const p=String(v).replace(/%$/,'');tests.push(r=>String(val(r,k)).startsWith(p));return q},not(k,op,v){const p=String(v).replace(/%/g,'');tests.push(r=>!String(val(r,k)).startsWith(p));return q},
      or(){return q},order(k,o){sorts.push([k,o?.ascending!==false]);return q},range(a,b){from=a;top=Math.min(1000,b-a+1);return q},limit(n){top=n;return q},
      maybeSingle(){return {then:(ok,no)=>Promise.resolve().then(run).then(r=>({...r,data:r.data?.[0]??null})).then(ok,no)}},single(){return q.maybeSingle()},
      then(ok,no){return Promise.resolve().then(run).then(ok,no)}};
    return q;
  },rpc:async()=>({data:null,error:{message:'not here'}})};
  return db;
}
const jwk=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({format:'jwk'});
const ENV={HUB_PUSH_PRIVATE_KEY:jwk.d,HUB_PUSH_PUBLIC_KEY:WP.b64u(Buffer.concat([Buffer.from([4]),WP.fromB64u(jwk.x),WP.fromB64u(jwk.y)]))};
// v55.83-AKN: the daily reminder to set up alerts rings in the same minute; it has its own test (test-alerts-both-places.js) and is left out here
const phones=[]; WP.sendWebPush=async(sub,text)=>{ if(!String(text).includes('setup=both')) phones.push({to:sub.endpoint.split('/').pop(),text:String(text)}); return {ok:true,status:201}; };
let made=0;
const ticket=(o={})=>{ made++; return {id:'10000000-0000-4000-8000-'+String(made).padStart(12,'0'),ticket_number:'TKT-0'+(400+made),title:'Fix the blue forklift',status:'In Progress',priority:'high',due_date:null,assigned_to:LEE,additional_assignees:'[]',created_by:DANA,
  closed_by:null,closed_at:null,is_private:false,is_confidential:false,created_at:iso(et('2026-11-01','09:00')),...o}; };
const closed=(o={})=>ticket({status:'Closed',closed_by:LEE,closed_at:iso(et('2026-12-22','15:00')),...o});
// Boss is the owner; Rex a super admin too; the Tickets screen is switched off for Kim; Left does not work here any more
function hub(tickets=[],more={}) {
  return database({
    users:Object.keys(names).map(id=>({id,name:names[id],role:[BOSS,REX].includes(id) ? 'super_admin' : 'team',active:id!==GONE,created_at:'2026-01-01T00:00:00Z'})),
    module_permissions:[{user_id:KIM,module_name:'Tickets',has_access:false}],hub_owner:[{person_id:BOSS}],
    hub_push_subscriptions:Object.keys(names).map(id=>({id:'dev-'+names[id],user_id:id,endpoint:'https://push.example/'+names[id],p256dh:'x',auth:'y',active:true,device_label:'iPhone'})),
    hub_loop_events:[],hub_alert_marks:[],hub_alert_rules:[],hub_own_alerts:[],tickets,ticket_comments:[],wire_packages:[],vendor_bills:[],preload_invoice_asks_1:[],preload_invoice_drafts_27:[],...more});
}
const rule=(db,kind,o={})=>db.t.hub_alert_rules.push({id:db.t.hub_alert_rules.length+1,kind,is_on:true,people:null,next_people:[],on_since:iso(et('2026-12-10','09:00')),next_since:(o.next_people||[]).length ? iso(et('2026-12-10','09:00')) : null,replaces:0,changed_by:BOSS,changed_at:iso(0),...o});
const rang=db=>db.t.hub_loop_events.filter(e=>e.kind==='rang' && !['setup_both','answer_late'].includes(e.data.what)), marks=db=>db.t.hub_alert_marks.filter(m=>!['setup_both','answer_late'].includes(m.what));
const at=async(db,date,clock,mod=W)=>{ NOW=et(date,clock); phones.length=0; const n=rang(db).length; const out=await mod.watchAlerts(db,ENV,NOW,NOW); NOW=et(DAY,'08:05'); return {out,rows:rang(db).slice(n).map(e=>names[e.person_id]+' '+e.data.what+' '+e.subject.split(':')[1]).sort().join(' | '),phones:phones.slice()}; };
const F={today:DAY,active:Object.fromEntries(Object.keys(names).filter(id=>id!==GONE).map(id=>[id,true])),closedDay:i=>new Date(Date.parse(i)-5*HOUR).toISOString().slice(0,10)};
const mine=(M,list,t,of,viewer=of)=>M.listTickets(list,t,{...F,of,viewer}).map(x=>x.ticket_number).join();

// Every step that a broken copy must fail. m = { rules, server, watch }
async function run(m={rules:T,server:S,watch:W}) {
  const bad=[], ok=(name,x,info)=>{ if(!x) bad.push(name+(info===undefined ? '' : ' '+JSON.stringify(info).slice(0,300))); };
  const R=m.rules, SV=m.server, WA=m.watch; made=0; let db, r;
  // ── 1. who has what
  const yesterday=ticket({due_date:'2026-12-22'}), today=ticket({due_date:DAY}), tomorrow=ticket({due_date:'2026-12-24'}), later=ticket({due_date:'2026-12-25'}), none=ticket();
  const all=[yesterday,today,tomorrow,later,none];
  ok('late = before today',mine(R,'late',all,LEE)==='TKT-0401',mine(R,'late',all,LEE)); ok('today',mine(R,'today',all,LEE)==='TKT-0402'); ok('soon = tomorrow',mine(R,'soon',all,LEE)==='TKT-0403');
  ok('the person who opened it does not get a ticket somebody else has',mine(R,'late',all,DANA)==='');
  ok('a done ticket is in no due list',['Closed','Resolved'].every(s=>mine(R,'late',[ticket({due_date:'2026-12-01',status:s})],LEE)===''));
  const helped=ticket({due_date:'2026-12-01',additional_assignees:JSON.stringify([SAM])}), left=ticket({due_date:'2026-12-01',assigned_to:GONE}), alone=ticket({due_date:'2026-12-01',assigned_to:null});
  ok('a helper has it too',mine(R,'late',[helped],SAM)===helped.ticket_number && mine(R,'late',[helped],LEE)===helped.ticket_number);
  // v55.83-AJK (Max 24 Dec: "I should only get the tickets that I've been assigned to ... not the ones I open")
  ok('nobody there any more: NOT the person who opened it, and still on the team list',mine(R,'late',[left],DANA)==='' && mine(R,'late',[alone],DANA)==='' && mine(R,'late',[left,alone],'team',BOSS)===left.ticket_number+','+alone.ticket_number,[mine(R,'late',[left],DANA),mine(R,'late',[left,alone],'team',BOSS)]);
  ok('a ticket I opened and gave to somebody is theirs, on every due list',['late','today','soon'].every(l=>mine(R,l,all,DANA)===''));
  const secret=ticket({due_date:'2026-12-01',is_private:true}), conf=ticket({due_date:'2026-12-01',is_confidential:true});
  ok('a private ticket is in no list',mine(R,'late',[secret],LEE)==='' && mine(R,'late',[secret],'team',BOSS)==='');
  ok('a confidential one only for the people on it',mine(R,'late',[conf],LEE)===conf.ticket_number && mine(R,'late',[conf],'team',BOSS)==='' && mine(R,'late',[conf],'team',DANA)===conf.ticket_number);
  ok('oldest first',mine(R,'late',[ticket({due_date:'2026-12-20',ticket_number:'TKT-9'}),ticket({due_date:'2026-12-02',ticket_number:'TKT-11'}),ticket({due_date:'2026-12-20',ticket_number:'TKT-8'})],LEE)==='TKT-11,TKT-8,TKT-9');
  // closed by somebody else, for the opener
  const c1=closed(), byMe=closed({closed_by:DANA}), unknown=closed({closed_by:null}), now=closed({closed_at:iso(et(DAY,'07:30'))}), old=closed({closed_at:iso(et('2026-12-16','10:00'))}), older=closed({closed_at:iso(et('2026-12-15','23:30'))});
  const cl=[c1,byMe,unknown,now,old,older];
  ok('closed: the opener sees what others closed in the last 7 days, the newest first; not their own, not today',mine(R,'closed',cl,DANA)===c1.ticket_number+','+old.ticket_number,mine(R,'closed',cl,DANA));
  ok('closed: not for the person who closed it',mine(R,'closed',cl,LEE)==='');
  const night=closed({closed_at:'2026-12-23T04:30:00Z'}); ok('11:30 PM Eastern counts for that day',R.ringsFor('closed',[night,old],F).length===1 && R.ringsFor('closed',[night],F).length===1);
  ok('opened again: not closed any more',mine(R,'closed',[closed({status:'Reopened'})],DANA)==='');

  // ── 2. the morning
  const team=()=>[ticket({due_date:'2026-12-01'}),ticket({due_date:'2026-12-20'}),ticket({due_date:DAY}),ticket({due_date:'2026-12-24',assigned_to:SAM}),closed({assigned_to:LEE}),closed({assigned_to:LEE,closed_by:SAM})];
  db=hub(team()); r=await at(db,DAY,'07:50',WA); ok('before 8: nothing',!r.rows && !r.phones.length,r);
  r=await at(db,DAY,'08:05',WA); ok('8 AM: one alert per person and list',r.rows==='Dana tickets_closed closed | Lee tickets_late late | Lee tickets_today today | Sam tickets_soon soon' && r.out.lists===4,r.rows);
  ok('the phone says how many; never a title or a name',r.phones.length===4 && r.phones.every(p=>!/forklift|Dana|Lee|Sam/i.test(p.text)) && r.phones.some(p=>/you have 2 overdue tickets/.test(p.text)) && r.phones.some(p=>/2 tickets you opened were closed yesterday/.test(p.text)),r.phones.map(p=>p.text));
  ok('it opens the list',rang(db).every(e=>/^\/\?tickets=(late|today|soon|closed)$/.test(e.data.url)),rang(db).map(e=>e.data.url));
  r=await at(db,DAY,'08:15',WA); ok('once that morning',!r.rows,r.rows);
  r=await at(db,'2026-12-24','08:05',WA); ok('the next day again: all of the late ones',/Lee tickets_late late/.test(r.rows) && r.phones.some(p=>/3 overdue tickets/.test(p.text)) && !/closed/.test(r.rows),r.rows);
  db=hub(team()); r=await at(db,'2026-12-27','08:05',WA); ok('Sunday: no late list',!/late/.test(r.rows),r.rows);
  db=hub([ticket({due_date:'2026-12-28'}),ticket({due_date:'2026-12-27',assigned_to:SAM})]); r=await at(db,'2026-12-27','08:05',WA); ok('Sunday: due today and tomorrow still ring',r.rows==='Lee tickets_soon soon | Sam tickets_today today',r.rows);
  db=hub(team()); r=await at(db,DAY,'11:50',WA); ok('held up: until noon',r.out.lists===4,r.out); db=hub(team()); r=await at(db,DAY,'12:05',WA); ok('not after noon',!r.rows,r.rows);
  db=hub([closed({closed_at:iso(et('2026-12-18','10:00'))})]); r=await at(db,DAY,'08:05',WA); ok('closed days ago: no new alert',!r.rows,r.rows);
  db=hub([ticket({due_date:'2026-12-01',assigned_to:KIM})]); r=await at(db,DAY,'08:05',WA); ok('no alert for somebody whose Tickets screen is switched off',!r.rows && !marks(db).length,r.rows);
  db=hub(team()); db.broken=['tickets']; r=await at(db,DAY,'08:05',WA); ok('tickets cannot be read: nothing',!r.rows); db.broken=[]; r=await at(db,DAY,'08:15',WA); ok('and ten minutes later all of them',r.out.lists===4,r.out);
  db=hub(team()); db.broken=['hub_push_subscriptions']; r=await at(db,DAY,'08:05',WA); ok('phones cannot be read: nothing written down',!db.t.hub_alert_marks.length); db.broken=[]; r=await at(db,DAY,'08:15',WA); ok('and they ring after that',r.out.lists===4,r.out);
  db=hub(team()); { NOW=et(DAY,'08:05'); const two=await Promise.all([WA.watchAlerts(db,ENV,NOW,NOW),WA.watchAlerts(db,ENV,NOW,NOW)]); ok('two jobs at the same moment: once',rang(db).length===4,[two,rang(db).length]); }
  ok('nothing is changed or deleted',!db.wrong.length,db.wrong);

  // ── 3. the rules of the owner
  db=hub(team()); rule(db,'tickets_late',{is_on:false}); rule(db,'tickets_closed',{is_on:false}); r=await at(db,DAY,'08:05',WA); ok('OFF is OFF',r.rows==='Lee tickets_today today | Sam tickets_soon soon',r.rows);
  db=hub(team()); rule(db,'tickets_late',{people:[REX]}); r=await at(db,DAY,'08:05',WA); ok('an added name gets the list of the team',/Rex tickets_late late/.test(r.rows) && rang(db).some(e=>e.person_id===REX && e.data.url==='/?tickets=late&of=team' && e.subject==='TKTS:late:team') && rang(db).some(e=>e.person_id===LEE && e.data.url==='/?tickets=late'),r.rows);
  db=hub([ticket({due_date:'2026-12-22'})]); rule(db,'ticket_late',{next_people:[SAM]}); r=await at(db,DAY,'08:05',WA); ok('the old alert about late tickets does not come on top of the list',r.rows==='Lee tickets_late late',r.rows);
  db=hub([ticket({due_date:'2026-12-22'})]); rule(db,'ticket_late',{people:[REX,LEE]}); r=await at(db,DAY,'08:05',WA); ok('its added names still get it, the person who has it does not',/Rex ticket_late/.test(r.rows) && !/Lee ticket_late/.test(r.rows),r.rows);
  db=hub([ticket({due_date:'2026-12-22'})]); rule(db,'ticket_late'); rule(db,'tickets_late',{is_on:false}); r=await at(db,DAY,'08:05',WA); ok('with the daily list OFF it works as before',/^Lee ticket_late/.test(r.rows) && !/tickets_late/.test(r.rows),r.rows);

  // ── 4. nobody opened it
  const waiting=async(o={})=>{ const d=hub([ticket({due_date:'2026-12-01',title:'Lift'}),...(o.tickets||[])]); if(!o.own) rule(d,'ticket_late',{next_people:[SAM]}); else rule(d,'tickets_late',{next_people:[SAM]}); await at(d,DAY,'08:05',WA); if(o.then) o.then(d); return d; };
  db=await waiting(); r=await at(db,DAY,'09:50',WA); ok('not before 2 hours',!r.rows,r.rows);
  r=await at(db,DAY,'10:10',WA); const passed=rang(db).at(-1); ok('after 2 hours the next person of the old alert gets that person\'s list',r.rows==='Sam tickets_late late' && passed.data.url==='/?tickets=late&of='+LEE && /Lee has 1 overdue ticket/.test(passed.data.title) && !/Lift/.test(phones.map(p=>p.text).join()+passed.data.body),passed);
  r=await at(db,DAY,'12:30',WA); ok('passed on once',!r.rows,r.rows);
  r=await at(db,'2026-12-24','08:05',WA); ok('the next morning Lee gets it again',r.rows==='Lee tickets_late late',r.rows);
  db=await waiting({then:d=>d.t.hub_loop_events.push({id:99,at:iso(et(DAY,'09:00')),subject:'TKTS:late:'+LEE,kind:'opened',person_id:LEE,data:{}})}); r=await at(db,DAY,'10:10',WA); ok('opened: not passed on',!r.rows,r.rows);
  db=await waiting({then:d=>{ d.t.tickets[0].status='Closed'; }}); r=await at(db,DAY,'10:10',WA); ok('nothing left in it: not passed on',!r.rows,r.rows);
  db=await waiting({then:d=>{ d.t.tickets[0].is_confidential=true; }}); r=await at(db,DAY,'10:10',WA); ok('confidential: not passed on',!r.rows,r.rows);
  db=await waiting({own:true}); r=await at(db,DAY,'10:10',WA); ok('its own next person',r.rows==='Sam tickets_late late',r.rows);

  // ── 5. the list for the screen
  const words='🔒 CLOSED by Lee\n\nCounted again, 42 pallets <b>ok</b>.', shop=()=>hub([ticket({due_date:'2026-12-01'}),ticket({due_date:'2026-12-20',assigned_to:SAM}),c1,old],{ticket_comments:[{id:1,ticket_id:c1.id,comment_text:words,created_at:iso(et('2026-12-22','15:00'))},{id:2,ticket_id:c1.id,comment_text:'any other words',created_at:iso(et('2026-12-22','16:00'))}]});
  const list=(d,me,sup,l,of='')=>SV.ticketList(d,me,sup,l,of,NOW);
  db=shop(); r=await list(db,LEE,false,'late'); ok('my list',r.ok && r.rows.length===1 && r.rows[0].days===22 && r.rows[0].due==='2026-12-01' && r.rows[0].title==='Fix the blue forklift' && r.of==='' && !('has' in r.rows[0]),r);
  r=await list(db,DANA,false,'closed'); ok('who closed it, when and with which words',r.rows.length===2 && r.rows[0].closed_by==='Lee' && r.rows[0].words==='Counted again, 42 pallets ok .' && r.rows[0].day==='2026-12-22' && r.rows[1].words==='' && r.rows.every(x=>x.looked===false),r.rows);
  ok('somebody else\'s list: refused',(await list(db,LEE,false,'late',SAM)).why==='not_yours' && (await list(db,LEE,false,'late','team')).why==='not_yours');
  r=await list(db,REX,true,'late','team'); ok('a super admin may, with the names',r.ok && r.rows.length===2 && r.who==='team' && r.rows.map(x=>x.has).join()==='Lee,Sam',r);
  rule(db,'ticket_late',{next_people:[SAM]}); r=await list(db,SAM,false,'late',LEE); ok('the next person may read it',r.ok && r.who==='Lee' && r.rows.length===1,r); ok('only that list',(await list(db,SAM,false,'closed',DANA)).why==='not_yours');
  ok('asked for myself by number: it is mine',(await list(db,LEE,false,'late',LEE)).who==='');
  ok('nonsense is refused',(await list(db,LEE,true,'all')).why==='bad' && (await list(db,LEE,true,'late','x')).why==='bad' && (await list(db,LEE,true,'constructor')).why==='bad');
  db.broken=['tickets']; ok('not readable: said so',(await list(db,LEE,false,'late')).why==='read'); db.broken=[];
  r=await SV.lookedAt(db,DANA,c1.id); const again=await SV.lookedAt(db,DANA,c1.id); const l2=await list(db,DANA,false,'closed');
  ok('looked at: written once, shown on the list',r.ok && again.ok && db.t.hub_loop_events.filter(e=>e.kind==='tkt_looked').length===1 && l2.rows[0].looked===true && l2.rows[1].looked===false,[r,again,l2.rows.map(x=>x.looked)]);
  ok('only for me',(await list(db,REX,true,'closed',DANA)).rows.every(x=>!x.looked));
  c1.closed_at=iso(et('2026-12-22','18:00')); db.t.tickets.find(t=>t.id===c1.id).closed_at=c1.closed_at; ok('closed a second time: new again',(await list(db,DANA,false,'closed')).rows[0].looked===false); await SV.lookedAt(db,DANA,c1.id); ok('and looked at again',(await list(db,DANA,false,'closed')).rows[0].looked===true); c1.closed_at=iso(et('2026-12-22','15:00'));
  ok('an open or private ticket cannot be marked',(await SV.lookedAt(db,LEE,db.t.tickets[0].id)).why==='bad' && (await SV.lookedAt(db,LEE,'x')).why==='bad');
  ok('nothing was changed in the tickets',!db.wrong.length && !db.log.some(x=>/^(tickets|ticket_comments):insert/.test(x)),db.wrong);
  return bad;
}

// wrong copies: { file: [[a, b]] } → the same three files, loaded apart
const compile=s=>require('sucrase').transform(s,{transforms:['jsx','imports'],production:true}).code;
function wrong(changes) {
  const load=Module._load, copies=new Map(), keep=['web-push-lite'];
  const file=(name,from)=>name.startsWith('.') ? path.resolve(path.dirname(from),name).replace(/(\.js)?$/,'.js') : null;
  const need=f=>{
    if(copies.has(f)) return copies.get(f).exports;
    const m=new Module(f); m.filename=f; m.paths=Module._nodeModulePaths(path.dirname(f)); copies.set(f,m);
    let s=fs.readFileSync(f,'utf8').replace(/\r\n/g,'\n');
    for(const [a,b] of changes[path.basename(f,'.js')]||[]) { if(s.split(a).length!==2) throw Error('break not found once in '+path.basename(f)+': '+a.slice(0,70)); s=s.split(a).join(b); }
    m.require=n=>{ const g=file(n,f); return g && fs.existsSync(g) && !keep.includes(path.basename(g,'.js')) ? need(g) : load(n.startsWith('.') ? g : n,m,false); };
    m._compile(compile(s),f); return m.exports;
  };
  const lib=n=>need(path.join(ROOT,'src/lib',n+'.js'));
  return {rules:lib('ticket-reminders'),server:lib('ticket-reminders-server'),watch:lib('alert-watch-server')};
}
const BREAKS=[
  ['a ticket due today counts as late','ticket-reminders','due < x.today :','due <= x.today :'],
  ['done tickets stay in the lists','ticket-reminders','if (isDone(t) || !due ||','if (!due ||'],
  ['the opener gets a ticket nobody has','ticket-reminders',"  return ticketPeople(t, null, 'assigned').filter(on);","  var own = ticketPeople(t, null, 'assigned').filter(on); return own.length ? own : ticketPeople({ created_by: t && t.created_by }, null, 'reply').filter(on);"],
  ['a private ticket shows','ticket-reminders','!!t && t.is_private !== true &&','!!t &&'],
  ['a confidential ticket shows to everybody','ticket-reminders','(t.is_confidential !== true || ticketPeople(t, null, \'reply\').indexOf(viewer) !== -1)','true'],
  ['what I closed myself comes to me','ticket-reminders',' || t.closed_by === t.created_by) {',') {'],
  ['the closer gets it, not the opener','ticket-reminders','(team || t.created_by === x.of)','(team || t.closed_by === x.of)'],
  ['today\'s closings come at once','ticket-reminders','day < x.today && day >=','day >='],
  ['old closings ring every morning','ticket-reminders',"return list === 'closed' ? rows.filter(","return false ? rows.filter("],
  ['the title is on the phone','ticket-reminders',"var nums = rows.map(function (t) { return String(t.ticket_number || ''); }).filter(function (s) { return /^TKT-[0-9]{1,8}$/.test(s); });","var nums = rows.map(function (t) { return String(t.title || ''); });"],
  ['it rings at night','ticket-reminders-server','hour < DAY_FROM_HOUR || hour >= MORNING_TO_HOUR','false'],
  ['the late list rings on Sunday',"ticket-reminders-server"," && !(l === 'late' && isSunday(today))",''],
  ['OFF still rings','ticket-reminders-server','return r && r.on &&','return r &&'],
  ['a closed door rings','ticket-reminders-server','    if (can[d.person] !== true) { continue; }\n',''],
  ['it rings every ten minutes','ticket-reminders','function listMark(list, day, person) { return \'tkts:\' + list + \':\' + day','function listMark(list, day, person) { return \'tkts:\' + list + \':\' + day + Date.now()'],
  ['once and never again','ticket-reminders',"return 'tkts:' + list + ':' + day + ':' +","return 'tkts:' + list + ':' +"],
  ['anybody reads anybody\'s list','ticket-reminders-server','  if (!mine && !isSuper) {','  if (false) {'],
  ['passed on although it is empty','ticket-reminders-server','    if (rows.length) { out[a.s] =','    if (true) { out[a.s] ='],
  ['a confidential ticket is passed on','ticket-reminders-server',"viewer: '', today","viewer: a.x.of, today"],
  ['the next person gets their own list','ticket-reminders-server','url: linkOf(a.x.list, a.x.of) };',"url: linkOf(a.x.list, '') };"],
  ['looked at is the same for every closing','ticket-reminders-server',"'|' + tid + '|' + at).digest","'|' + tid).digest"],
  ['the old alert comes on top','alert-watch-server','tooLate, rules.tickets_late.on)','tooLate, false)'],
  ['the old alert is lost with the list OFF','alert-watch-server','tooLate, rules.tickets_late.on)','tooLate, true)'],
  ['the next person of the old alert is forgotten','alert-rules',"nextOf: 'ticket_late', ",''],
  ['they start OFF','alert-rules',"if (!row || !row.daily || !row.starts) { return null; }","if (row) { return { id: 0, kind: kind, on: false, people: null, next: [], on_since: null, next_since: null }; }"],
  ['the team is not in the link','ticket-reminders',"linkOf(list, who === '' ? '' : of)","linkOf(list, '')"],
];

(async()=>{
  const bad=await run(); check('the real files pass every step',!bad.length,bad); bad.forEach(b=>console.log('     · '+b));
  for(const [name,file,a,b] of BREAKS) { let found; try { found=await run(wrong({[file]:[[a,b]]})); } catch(e) { found=/break not found/.test(e.message) ? [] : ['stopped: '+e.message]; if(!found.length) console.log('     · '+e.message); } check('caught: '+name,found.length>0); }
  const clean=await run(wrong({})); check('and the unbroken copy passes, so the breaks are what was caught',!clean.length,clean);

  // ── words and links
  same('the words',['soon','today','late','closed'].flatMap(l=>[1,4].map(n=>T.listTitle(l,n,''))),['1 of your tickets is due tomorrow','4 of your tickets are due tomorrow','1 of your tickets is due today','4 of your tickets are due today','You have 1 overdue ticket','You have 4 overdue tickets','1 ticket you opened was closed yesterday','4 tickets you opened were closed yesterday']);
  same('somebody else\'s',[T.listTitle('late',3,'Dana'),T.listTitle('today',1,'Dana'),T.listTitle('closed',1,'Dana'),T.listTitle('late',3,'team')],['Dana has 3 overdue tickets','Dana has 1 ticket due today','1 ticket opened by Dana was closed yesterday','Team: 3 overdue tickets']);
  same('the links',[T.listLink('/?tickets=late'),T.listLink('/?tickets=closed&of=team'),T.listLink('/?tickets=late&of='+LEE),T.listLink('/?tickets=lates'),T.listLink('/?tickets=late&of=x'),T.listLink('https://x.example/?tickets=late'),T.listLink('/?ticket='+LEE)],[{list:'late',of:''},{list:'closed',of:'team'},{list:'late',of:LEE},null,null,null,null]);
  check('a tapped alert opens it; the history knows the list',P.alertOpens('/?tickets=late&of='+LEE)==='/?tickets=late&of='+LEE && P.alertOpens('/?tickets=late&x=1')==='' && P.alertSubject({kind:'tickets_late',id:'late:'+LEE,url:'/?tickets=late'})==='TKTS:late:'+LEE);
  const four=A.ALERT_ROWS.filter(x=>x.daily && !x.alone && !x.job); same('four rows on Alerts & messages, ON from the start',four.map(x=>x.kind+' '+x.starts+' '+x.mode+' '+x.needs),['soon','today','late','closed'].map(l=>'tickets_'+l+' true plus ticket'));
  check('each with its words, also in Arabic, and a name in All messages',four.every(x=>x.name && x.note && x.short && /[؀-ۿ]/.test(x.ar) && T.kindOf(T.listOf(x.kind))===x.kind) && four.every(x=>rd('src/lib/all-messages.js').includes(x.kind+':')));
  check('no closing words, no words',T.closingWords('Dana wrote something')==='' && T.closingWords('🔒 CLOSED by Lee\n\n')==='' && T.closingWords(null)==='');

  // ── the box
  const React=require('react'), D=require('react-dom/server'), C=require('../src/components/TicketLists.jsx');
  const draw=x=>D.renderToStaticMarkup(x), card=o=>draw(React.createElement(C.TicketListCard,{ready:true,seen:{},fmtWhen:()=>'Dec 22 3:00 PM',...o}));
  const late={list:'late',of:'',who:'',today:DAY,rows:[{id:LEE,number:'TKT-0401',title:'Lift',due:'2026-12-01',days:22},{id:SAM,number:'TKT-0402',title:'Door',due:'2026-12-22',days:1}]};
  let h=card({pop:true,list:'late',of:'',data:late,count:3,when:'8:00 AM'});
  check('all of them, each with its days and its own OPEN',/You have 2 overdue tickets/.test(h) && /22 days late/.test(h) && /1 day late/.test(h) && (h.match(/data-tl="open"/g)||[]).length===2 && /Open my tickets/i.test(h) && /Remind me in 30 minutes/i.test(h) && /1 OF 3/.test(h),h.slice(0,300));
  check('three buttons: open my tickets, remind me in 30 minutes, or close for today',(h.match(/data-tl="(main|later|done)"/g)||[]).join()==='data-tl="main",data-tl="later",data-tl="done"' && /Close for today/i.test(h) && /until tomorrow morning/.test(h),(h.match(/data-tl="(main|later|done|close)"/g)||[]));
  h=card({pop:true,list:'today',of:'',data:{...late,list:'today',rows:[{id:LEE,number:'TKT-0401',title:'Lift',due:DAY,days:0}]}}); check('one ticket: the big button opens it',/Open the ticket</i.test(h) && /1 of your tickets is due today/.test(h));
  const done={list:'closed',of:'',who:'',today:DAY,rows:[{id:LEE,number:'TKT-0405',title:'Lift',day:'2026-12-22',closed_at:iso(0),closed_by:'Lee',words:'Counted <again>',looked:false},{id:SAM,number:'TKT-0406',title:'Door',day:'2026-12-18',closed_at:iso(0),closed_by:'Sam',words:'',looked:true}]};
  h=card({pop:true,list:'closed',of:'',data:done}); check('closed: by whom, with which words, new or looked at, by day',/Closed by Lee/.test(h) && /Counted &lt;again&gt;/.test(h) && /data-tl="new"/.test(h) && /data-tl="looked"/.test(h) && /Yesterday/.test(h) && /Close for today/i.test(h) && (h.match(/data-tl="(main|later|done)"/g)||[]).length===2 && /1 ticket you opened was closed yesterday/.test(h),h.slice(0,300));
  h=card({pop:true,list:'closed',of:'',data:done,seen:{[LEE]:true}}); check('after I opened it: looked at',!/data-tl="new"/.test(h));
  h=card({list:'late',of:'',data:late}); check('opened by hand: Close instead of the reminder',/>Close</i.test(h) && !/Remind me/i.test(h) && !/Close for today/i.test(h));
  h=card({pop:true,list:'late',of:'',data:null,error:'The list could not be read right now.'}); check('not readable: said, with Try again, and the tickets are still one press away',/could not be read/.test(h) && /TRY AGAIN/.test(h) && /Open my tickets/i.test(h));
  h=card({pop:true,list:'late',of:'team',data:{...late,of:'team',who:'team',rows:late.rows.map((x,i)=>({...x,has:['Lee','Sam'][i]}))}}); check('the team: by person',/Lee · 1/.test(h) && /Sam · 1/.test(h) && /Team: 2 overdue tickets/.test(h));

  // ── the page
  const page=rd('src/app/page.jsx'), pop=rd('src/components/PhoneAlerts.jsx'), tab=rd('src/components/TicketsTab.jsx'), route=rd('src/app/api/ticket-lists/route.js');
  const list1=page.split('const openTicketFromList =')[1].split('const showTicketsOfList')[0];
  check('the box says that OPEN TICKET shows the whole ticket with every message',/OPEN TICKET shows the whole ticket: every message and how it was closed/.test(card({pop:true,list:'closed',of:'',data:done})) && />OPEN TICKET</.test(card({pop:true,list:'late',of:'',data:late})));
  const whole=tab.split('// Auto-open ticket from dashboard click')[1].split('}, [openTicketId, tickets]);')[0];
  check('and it is the whole ticket: the Tickets screen opens it with its messages',/if \(t\) \{ setSel\(t\); loadComments\(t\.id\); setStatusF\('all'\); \}/.test(whole));
  check('OPEN goes to the ticket and remembers the list; a closed one is marked as looked at',/setTab\('tickets'\); setOpenTicketId\(row\.id\)/.test(list1) && /setTicketBack\(\{ list: where\.list/.test(list1) && /where\.list === 'closed'\) \{ ticketListCall\(\{ action: 'looked'/.test(list1));
  check('Back on the ticket brings the list again, before anything else',/onTicketModalClosed=\{\(\) => \{ leftRecord\(\);\s*if \(ticketBack\) \{ backToTicketList\(true\); return; \}/.test(page));
  check('one list at a time',/busy: !!\(ticketBox \|\| ticketBack\)/.test(page) && /ticketLists\.busy\) \{ due = due\.filter/.test(pop));
  check('both are mounted with the windows that open on every screen',/<PhoneAlertsPopup [^\n]* ticketLists=\{ticketLists\} openLists=\{openLists\} \/>\n      <OneList [^\n]*\/>\n      \{ticketListBox\}\n/.test(page));
  check('every way in: tapped alert, address, Home, and a signed-out tap',/const tl = listLink\(link\)/.test(page) && /listLink\('\/' \+ window\.location\.search\)/.test(page) && /My tickets that others closed/.test(page) && /var tl = listLink\('\/' \+ String\(window\.location\.search/.test(pop));
  check('Close for today = the alert is opened and gone until the next morning; it never comes back after 30 minutes',/onDone=\{seen\} onLater=\{later\}/.test(pop) && /var seen = function \(\) \{ alertsBox\.done\[a\.id\] = true;/.test(pop) && P.alertCloses('tickets_late')==='open' && P.alertCloses('tickets_closed')==='open');
  check('the box pops up in place of the plain one',/import \{ TicketListPop \} from '\.\/TicketLists'/.test(pop) && /\{where \? <TicketListPop/.test(pop));
  check('Tickets screen: my open ones, by due date',/setStatusF\(show\.f\); setSortBy\('due'\)/.test(tab));
  check('the door: signed in, the Tickets screen not switched off, the person from the sign-in only',/requireSignedIn\(req\)/.test(route) && /canGet\('ticket', ctx\)/.test(route) && !/body\.(me|user|person)/.test(route) && /ticketList\(who\.db, who\.userId, ctx\.isSuperAdmin === true/.test(route));

  // ── this release
  const news=rd('src/components/WhatsNewWidget.jsx'), files=['src/lib/ticket-reminders.js','src/lib/ticket-reminders-server.js','src/components/TicketLists.jsx','src/app/api/ticket-lists/route.js'].map(rd).join('\n');
  check('What\'s New and the runner list have it',/version: 'v55\.83-AJG'/.test(news) && /test-ticket-reminders\.js/.test(rd('scripts/run-accounting-bank-regression.js')));
  check('no real numbers in the new files',!/@[a-z0-9-]+\.com|\d{3}-\d{3}-\d{4}/i.test(files));
  finished=true; process.exitCode=fail ? 1 : 0; console.log((fail ? '✗ ' : '✓ ')+pass+' passed, '+fail+' failed');
})();

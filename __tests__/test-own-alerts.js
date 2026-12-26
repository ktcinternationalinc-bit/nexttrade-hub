// The owner's own alerts (Set-up → Alerts & messages, box 1) — v55.83-AIP. Max 23 Dec 2026: "I should be able to create alerts and
// messages myself. The rules."
// PROVES, on the REAL files with a pretend database and pretend phones (no network, no live data, invented people and numbers):
//   1. the form: what may be saved, and every wrong shape refused;
//   2. the facts of an order: the order queue, the T&E and the boxes after loading, and "not known" is never "not done";
//   3. his four order rules, hour by hour, Sundays, and the bill and calendar alerts;
//   4. ringing from the real 10-minute job: once per order, new ones only, the old ones only when he says so, quiet at night and on
//      Sunday, his own words never on the phone;
//   5. passing on after his own number of hours, never when it was opened or the work is done;
//   6. saving: who may be on it, two windows, nothing changed or deleted; the list of changes;
//   7. without the new table every other alert goes on; the door is the owner's only;
//   8. deliberate breaks: every wrong version of this code must be caught.
//   node __tests__/test-own-alerts.js
const fs=require('fs'), path=require('path'), crypto=require('crypto'), Module=require('module');
require('sucrase/register');
const ROOT=path.join(__dirname,'..'), rd=f=>fs.readFileSync(path.join(ROOT,f),'utf8').replace(/\r\n/g,'\n');
let pass=0, fail=0, finished=false; process.exitCode=1;
process.on('exit',()=>{ if(!finished) console.log('TEST STOPPED BEFORE ITS END'); });
const check=(name,ok,info)=>{ if(ok) pass++; else { fail++; console.log('  ✗ '+name+(info!==undefined ? '  → '+JSON.stringify(info).slice(0,700) : '')); } };
const same=(name,a,b)=>check(name,JSON.stringify(a)===JSON.stringify(b),{got:a,want:b});

const O=require('../src/lib/own-alerts'), S=require('../src/lib/own-alerts-server'), W=require('../src/lib/alert-watch-server'), F=require('../src/lib/work-order-facts');
const P=require('../src/lib/phone-alerts'), WP=require('../src/lib/web-push-lite'), AM=require('../src/lib/all-messages');
const uid=c=>c.repeat(8)+'-'+c.repeat(4)+'-4'+c.repeat(3)+'-8'+c.repeat(3)+'-'+c.repeat(12);
const [BOSS,DANA,SAM,LEE,KIM,REX,GONE]=['f','a','b','c','d','e','9'].map(uid);
const HOUR=3600000, et=(date,clock)=>Date.parse(date+'T'+clock+':00-05:00'), iso=ms=>new Date(ms).toISOString();
let NOW=et('2026-12-23','15:00'); Date.now=()=>NOW;   // a Wednesday
const etToday=()=>new Date(NOW-5*HOUR).toISOString().slice(0,10);

// ── a pretend database: it answers like the real one, and it keeps what the SQL script keeps (add and read only, one line per version)
const DAILY_OFF=require('../src/lib/alert-rules').ALERT_ROWS.filter(function (r) { return r.daily; }).map(function (r) { return { id: 0, kind: r.kind, is_on: false, people: null, next_people: [], on_since: null, next_since: null, replaces: 0, changed_by: null, changed_at: null }; });
const VIEWS={hub_own_alerts_now:['hub_own_alerts','alert','version'],hub_alert_rules_now:['hub_alert_rules','kind','id']};
function database(t) {
  Object.defineProperty(t,'work_order_looks_32',{get:()=>db.look===false ? [] : [{seen_at:iso(db.look??NOW-60000)}]});
  const db={t,gone:[],broken:[],wrong:[],log:[],from(name) {
    const tests=[], sorts=[]; let top=1e6, from=0, adding=null, one=false, bad=false;
    const run=()=>{
      db.log.push(name+(adding ? ':insert' : ''));
      const real=VIEWS[name]?.[0]||name;
      if(db.gone.includes(real)) return {data:null,error:{code:'PGRST205',message:"Could not find the table 'public."+name+"' in the schema cache"}};
      if(db.broken.includes(name)) return {data:null,error:{message:'pretend fault'}};
      if(bad && name==='hub_push_subscriptions') return {data:null,error:null};   // the Hub notes on each phone when an alert last arrived, as always
      if(bad) { db.wrong.push(name); return {data:null,error:{code:'42501',message:'permission denied'}}; }
      if(!t[real]) return {data:null,error:{code:'42P01',message:'relation "'+name+'" does not exist'}};
      if(adding) {
        for(const x of [].concat(adding)) {
          const key={hub_alert_marks:['mark'],hub_own_alerts:['alert','version']}[name];
          if(key && t[name].some(r=>key.every(k=>String(r[k])===String(x[k])))) return {data:null,error:{code:'23505',message:'duplicate key'}};
          t[name].push({id:t[name].length+1,at:iso(NOW),changed_at:iso(NOW),...structuredClone(x)});
        }
        return {data:null,error:null};
      }
      let rows=t[real];
      // v55.83-AJG: the four daily ticket lists are ON from the start and have a test of their own; here the owner switched them off
      if(name==='hub_alert_rules_now') rows=rows.concat(DAILY_OFF);
      if(VIEWS[name]) { const [,k,v]=VIEWS[name]; rows=rows.filter(r=>!rows.some(x=>x[k]===r[k] && Number(x[v])>Number(r[v]))); }
      rows=rows.filter(r=>tests.every(f=>f(r)));
      for(const [k,up] of [...sorts].reverse()) rows=[...rows].sort((a,b)=>(a[k]>b[k] ? 1 : a[k]<b[k] ? -1 : 0)*(up ? 1 : -1));
      rows=structuredClone(rows.slice(from,from+top));
      return {data:one ? rows[0]??null : rows,error:null};
    };
    const val=(r,k)=>k.split(/->>?/).reduce((v,p)=>v==null ? v : v[p],r), big=v=>typeof v==="string" && /^\d{4}-\d\d-\d\d(T|$)/.test(v) ? Date.parse(v) : v;
    const q={select:()=>q,insert(x){adding=x;return q},update(){bad=true;return q},delete(){bad=true;return q},upsert(){bad=true;return q},abortSignal:()=>q,
      eq(k,v){tests.push(r=>String(val(r,k))===String(v));return q},neq(k,v){tests.push(r=>val(r,k)!=null && String(val(r,k))!==String(v));return q},
      in(k,l){tests.push(r=>l.some(x=>String(x)===String(val(r,k))));return q},is(k){tests.push(r=>val(r,k)==null);return q},
      gte(k,v){tests.push(r=>val(r,k)!=null && big(val(r,k))>=big(v));return q},gt(k,v){tests.push(r=>val(r,k)!=null && big(val(r,k))>big(v));return q},
      lte(k,v){tests.push(r=>val(r,k)!=null && big(val(r,k))<=big(v));return q},lt(k,v){tests.push(r=>val(r,k)!=null && big(val(r,k))<big(v));return q},
      or(){tests.push(r=>r.voided!==true);return q},not(k,op,v){const p=String(v).replace(/%/g,'');tests.push(r=>!String(val(r,k)).startsWith(p));return q},
      order(k,o){sorts.push([k,o?.ascending!==false]);return q},range(a,b){from=a;top=b-a+1;return q},limit(n){top=n;return q},maybeSingle(){one=true;return q},single(){one=true;return q},
      then(ok,no){return Promise.resolve().then(run).then(ok,no)}};
    return q;
  },rpc:async()=>({data:null,error:{message:'not here'}})};
  return db;
}
const jwk=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({format:'jwk'});
const ENV={HUB_PUSH_PRIVATE_KEY:jwk.d,HUB_PUSH_PUBLIC_KEY:WP.b64u(Buffer.concat([Buffer.from([4]),WP.fromB64u(jwk.x),WP.fromB64u(jwk.y)]))};
// v55.83-AKZ: the daily list of what is still open has its own test (test-open-lists.js); here it is counted apart
const phones=[], listed=[]; WP.sendWebPush=async(sub,text)=>{ (/"url":"\/\?list=/.test(text) ? listed : phones).push({to:sub.endpoint.split('/').pop(),text:String(text)}); return {ok:true,status:201}; };
const names={[BOSS]:'Boss',[DANA]:'Dana',[SAM]:'Sam',[LEE]:'Lee',[KIM]:'Kim',[REX]:'Rex',[GONE]:'Left'};
// Boss is the owner; Rex is a super admin too; Dana, Sam and Lee open orders; Kim opens bills only; Left is not active any more
function hub() {
  const give=(id,...l)=>l.map(module_name=>({user_id:id,module_name,has_access:true})), device=id=>({id:'dev-'+names[id],user_id:id,endpoint:'https://push.example/'+names[id],p256dh:'x',auth:'y',active:true,device_label:'iPhone'});
  return database({
    users:Object.keys(names).map(id=>({id,name:names[id],role:[BOSS,REX].includes(id) ? 'super_admin' : 'team',active:id!==GONE,created_at:'2026-01-01T00:00:00Z'})),
    module_permissions:[...[DANA,SAM,LEE].flatMap(id=>give(id,'accounting.view','orders.monitor')),...give(KIM,'accounting.view','bills.manage')],
    hub_owner:[{person_id:BOSS}],hub_push_subscriptions:[BOSS,DANA,SAM,LEE,KIM].map(device),hub_loop_events:[],hub_alert_marks:[],hub_alert_rules:[],hub_own_alerts:[],
    work_order_facts_32:[],work_delivery_24:[],warehouse_reference_index_24:[],accounting_invoices:[],order_alerts:[],vendor_bills:[],vendor_bill_lines:[],expense_categories:[],company_categories:[],company_bill_links:[],wire_package_lines:[],recurring_bills:[],accounting_audit_log:[],hub_audit_log:[],tickets:[],
    ticket_comments:[],wire_packages:[],preload_invoice_asks_1:[],preload_invoice_drafts_27:[]});
}
const fact=(db,order,name,date,clock,value)=>db.t.work_order_facts_32.push({id:db.t.work_order_facts_32.length+1,order_id:String(order),fact:name,seen_at:iso(et(date,clock)),value:String(value)});
// the first look at an order: its box was empty then, so what comes later was seen as it was typed
const seen=(db,order,date='2026-12-15')=>{ for(const [f,v] of [['stage','preload'],['load',''],['left',''],['sip',''],['ship','']]) fact(db,order,f,date,'09:00',v); };
const LOAD={when:'load_date',not:'in_process',hours:12,pass:2,words:'',sooner:true}, QUEUE={when:'load_date',not:'queue',hours:1,pass:2,words:''};
const BOXES={when:'shipped',not:'boxes',hours:24,pass:2,words:''}, SENT={when:'shipped',not:'docs',hours:48,pass:2,words:''};
const alert=(db,rule,{on=true,people=[DANA,SAM],next=[LEE],since=et('2026-12-16','09:00')}={},key='own_'+String(db.t.hub_own_alerts.length+1).padStart(6,'a'))=>{
  const r=O.checkOwnRule(rule); if(r.error) throw Error(r.error);
  db.t.hub_own_alerts.push({id:db.t.hub_own_alerts.length+1,alert:key,version:1,is_on:on,put_away:false,rule:r.rule,people,next_people:next,on_since:on ? iso(since) : null,next_since:on && next.length ? iso(since) : null,changed_by:BOSS,changed_at:iso(since)});
  return key;
};
const at=async(db,date,clock,mod=W)=>{ NOW=et(date,clock); phones.length=0; const out=await mod.watchAlerts(db,ENV,NOW,NOW); return {out,to:[...new Set(phones.map(p=>p.to))].sort().join(),n:phones.length}; };
const rang=db=>db.t.hub_loop_events.filter(e=>e.kind==='rang');

async function run(sv=S,watch=W) {
  const bad=[], ok=(name,x,info)=>{ if(!x) bad.push(name+(info===undefined ? '' : ' '+JSON.stringify(info).slice(0,300))); };
  // ── ringing, from the real 10-minute job
  let db=hub(); seen(db,41); alert(db,{...LOAD,words:'Call the blue warehouse door'}); fact(db,41,'load','2026-12-21','09:00','2026-12-24 08:00');
  let r=await at(db,'2026-12-21','20:30',watch); ok('nothing before the 12 hours',r.n===0,r);
  r=await at(db,'2026-12-21','21:30',watch); ok('late at 9 PM: no phone at night',r.n===0 && !rang(db).length,r);
  r=await at(db,'2026-12-22','08:05',watch); ok('it rings in the morning, both people',r.to==='Dana,Sam' && r.out.own===1,r);
  ok('the phone never gets his own words',phones.length===2 && phones.every(p=>!/blue|warehouse door|inside/.test(p.text)),phones[0]);
  ok('the Hub shows them',rang(db).length===2 && rang(db).every(e=>/Call the blue warehouse door/.test(e.data.body) && e.data.url==='/?order=41' && e.subject.startsWith('OWN:own_') && !/blue/.test(e.data.title+e.data.push)),rang(db)[0]);
  r=await at(db,'2026-12-22','08:15',watch); ok('the same order never rings twice',r.n===0,r);
  r=await at(db,'2026-12-22','10:00',watch); ok('not passed on before 2 hours',r.n===0,r);
  r=await at(db,'2026-12-22','10:10',watch); ok('nobody opened it: Lee after 2 hours',r.to==='Lee' && r.out.passed===1,r);
  ok('and it says so, his words still off the phone',/Nobody opened this alert in 2 hours/.test(phones[0]?.text||'') && !/blue/.test(phones[0]?.text||'') && /blue/.test(rang(db).at(-1).data.body),phones[0]);
  r=await at(db,'2026-12-22','10:30',watch); ok('passed on once',r.n===0,r);
  // opened, or done meanwhile
  db=hub(); seen(db,41); const k=alert(db,LOAD); fact(db,41,'load','2026-12-21','09:00','2026-12-24 08:00'); await at(db,'2026-12-22','08:05',watch);
  db.t.hub_loop_events.push({id:90,kind:'opened',subject:'OWN:'+k+':o41',person_id:DANA,actor_id:DANA,at:iso(et('2026-12-22','09:00')),data:{what:k}}); r=await at(db,'2026-12-22','10:20',watch); ok('one of them opened it: nobody else hears it',r.n===0,r);
  db=hub(); seen(db,41); alert(db,LOAD); fact(db,41,'load','2026-12-21','09:00','2026-12-24 08:00'); await at(db,'2026-12-22','08:05',watch); fact(db,41,'sip','2026-12-22','09:00',iso(et('2026-12-22','09:00'))); fact(db,41,'stage','2026-12-22','09:00','shipping_in_process');
  r=await at(db,'2026-12-22','10:20',watch); ok('done meanwhile: not passed on',r.n===0,r);
  db=hub(); seen(db,41); alert(db,{...LOAD,pass:5}); fact(db,41,'load','2026-12-21','09:00','2026-12-24 08:00'); await at(db,'2026-12-22','08:05',watch);
  r=await at(db,'2026-12-22','12:30',watch); ok('his own hours: not after 4',r.n===0,r); r=await at(db,'2026-12-22','13:10',watch); ok('but after 5, and it says 5',r.to==='Lee' && /in 5 hours/.test(phones[0].text),r);
  // new ones only, unless he says so
  db=hub(); seen(db,41); fact(db,41,'load','2026-12-16','09:00','2026-12-24 08:00'); alert(db,LOAD,{since:et('2026-12-21','09:00')}); r=await at(db,'2026-12-21','10:00',watch); ok('late before it was switched on: quiet',r.n===0,r);
  db=hub(); seen(db,41); fact(db,41,'load','2026-12-16','09:00','2026-12-24 08:00'); alert(db,{...LOAD,old:true},{since:et('2026-12-21','09:00')}); r=await at(db,'2026-12-21','10:00',watch); ok('unless he asked for the old ones too',r.to==='Dana,Sam',r);
  // Sunday
  db=hub(); seen(db,41); alert(db,LOAD); fact(db,41,'load','2026-12-19','19:00','2026-12-24 08:00'); r=await at(db,'2026-12-20','12:00',watch); ok('Sunday is quiet',r.n===0,r);
  r=await at(db,'2026-12-21','08:05',watch); ok('Saturday 7 PM + 12 working hours is Monday 7 AM',r.to==='Dana,Sam',r);
  db=hub(); seen(db,41); alert(db,{...LOAD,sunday:true}); fact(db,41,'load','2026-12-19','19:00','2026-12-24 08:00'); r=await at(db,'2026-12-20','08:05',watch); ok('Sundays count when he says so',r.to==='Dana,Sam',r);
  // OFF, nobody left, a person who lost the right
  db=hub(); seen(db,41); alert(db,LOAD,{on:false}); alert(db,QUEUE); fact(db,41,'load','2026-12-21','09:00','2026-12-24 08:00'); r=await at(db,'2026-12-22','09:00',watch); ok('OFF: nothing',r.n===0,r);
  db=hub(); seen(db,41); alert(db,LOAD,{people:[KIM,SAM]}); fact(db,41,'load','2026-12-21','09:00','2026-12-24 08:00'); r=await at(db,'2026-12-22','09:00',watch); ok('who cannot open orders is skipped',r.to==='Sam',r);
  db=hub(); seen(db,41); alert(db,LOAD,{people:[KIM,GONE]}); fact(db,41,'load','2026-12-21','09:00','2026-12-24 08:00'); r=await at(db,'2026-12-22','09:00',watch); ok('nobody left on it: the owner hears it',r.to==='Boss',r);
  db=hub(); seen(db,41); alert(db,LOAD,{next:[KIM]}); fact(db,41,'load','2026-12-21','09:00','2026-12-24 08:00'); await at(db,'2026-12-22','08:05',watch); r=await at(db,'2026-12-22','10:20',watch); ok('never passed on to a closed door',r.n===0,r);
  // the reminder
  db=hub(); alert(db,{when:'weekly',day:1,hour:9,pass:2,words:'Send me the open orders list'},{people:[KIM],next:[]}); r=await at(db,'2026-12-21','08:50',watch); ok('Monday 8:50: not yet',r.n===0,r); r=await at(db,'2026-12-21','09:05',watch);
  ok('Monday 9: it rings, the words are in the Hub only',r.to==='Kim' && !/open orders/.test(phones[0].text) && rang(db)[0].data.body==='Send me the open orders list',r); r=await at(db,'2026-12-21','11:00',watch); ok('once that day',r.n===0,r);
  r=await at(db,'2026-12-22','09:05',watch); ok('not on Tuesday',r.n===0,r); r=await at(db,'2026-12-28','09:05',watch); ok('again next Monday',r.to==='Kim',r);
  // the table is not there, or it cannot be read
  db=hub(); db.gone=['hub_own_alerts']; r=await at(db,'2026-12-22','09:00',watch); ok('no table: the job goes on',r.out.ok!==false && r.n===0,r.out);
  db=hub(); db.t.hub_alert_rules.push({id:1,kind:'ticket_late',is_on:true,people:null,next_people:[],on_since:iso(et('2026-12-10','09:00')),next_since:null,replaces:0,changed_by:BOSS,changed_at:iso(0)}); db.broken=['hub_own_alerts_now'];
  db.t.tickets.push({id:uid('1'),ticket_number:'TKT-0412',status:'Open',priority:'Normal',due_date:'2026-12-21',assigned_to:DANA,additional_assignees:'[]',created_by:SAM,is_private:false,is_confidential:false});
  r=await at(db,'2026-12-22','09:00',watch); ok('cannot be read: the other alerts still ring',r.out.late===1,r);
  db=hub(); seen(db,41); alert(db,LOAD); fact(db,41,'load','2026-12-21','09:00','2026-12-24 08:00'); db.broken=['work_order_facts_32']; r=await at(db,'2026-12-22','09:00',watch); ok('orders cannot be read: nothing rings, nothing is marked',r.n===0 && !db.t.hub_alert_marks.length && r.out.ok!==false,r);
  db.broken=[]; r=await at(db,'2026-12-22','09:10',watch); ok('and it rings 10 minutes later',r.n===2,r);
  // many at once
  db=hub(); alert(db,LOAD,{next:[]}); for(let i=100;i<130;i++) { seen(db,i); fact(db,i,'load','2026-12-21','09:00','2026-12-24 08:00'); } r=await at(db,'2026-12-22','09:00',watch); ok('20 in one run',r.out.own===20,r.out); r=await at(db,'2026-12-22','09:10',watch); ok('the rest 10 minutes later',r.out.own===10,r.out);
  ok('nothing was changed or deleted in the database',!db.wrong.length,db.wrong);

  // ── his four rules, on the clock
  const items=(rule,d,now)=>sv.ownFacts(d,[rule]).then(f=>sv.ownItems('own_preview',O.checkOwnRule(rule).rule,f,now)), late=(l,now)=>l.filter(i=>i.by<=now).map(i=>i.ref).join();
  db=hub(); const now=et('2026-12-23','15:00');
  seen(db,51); fact(db,51,'load','2026-12-22','10:00','2026-12-22 14:00');                      // loads the same afternoon
  let l=await items(LOAD,db,now); ok('the loading hour comes before the 12 hours',l.length===1 && l[0].by===et('2026-12-22','14:00'),l); l=await items({...LOAD,sooner:false},db,now); ok('unless he took that off',l[0].by===et('2026-12-22','22:00'),l);
  db=hub(); for(const n of [61,62,63,64,65]) { seen(db,n); fact(db,n,'load','2026-12-22','10:00','2026-12-24 08:00'); }
  fact(db,61,'queue','2026-12-15','09:00','0'); fact(db,62,'queue','2026-12-15','09:00','0'); fact(db,62,'queue','2026-12-22','10:30','4'); fact(db,64,'queue','2026-12-15','09:00','0'); fact(db,64,'ship','2026-12-23','09:00',iso(et('2026-12-23','09:00'))); fact(db,64,'sip','2026-12-23','08:00',iso(et('2026-12-23','08:00'))); fact(db,64,'stage','2026-12-23','09:00','shipped'); fact(db,64,'shipday','2026-12-23','09:00','2026-12-23');
  fact(db,65,'queue','2026-12-15','09:00','2'); fact(db,65,'queue','2026-12-22','12:00','0');
  l=await items(QUEUE,db,now); ok('queue: 61 has nothing in it, 65 was emptied; 62 is in, 64 left, 63 is not known',late(l,now).split(',').sort().join()==='o61,o65',l);
  db=hub(); const ship=(n,day,clock,boxes,te)=>{ seen(db,n); fact(db,n,'load','2026-12-16','09:00','2026-12-17 08:00'); fact(db,n,'sip','2026-12-16','10:00',iso(et('2026-12-16','10:00'))); fact(db,n,'ship',day,clock,iso(et(day,clock))); fact(db,n,'stage',day,clock,'shipped'); fact(db,n,'shipday',day,clock,day); if(boxes!=null) fact(db,n,'orange',day,clock,boxes); if(te!=null) fact(db,n,'te',day,clock,te); db.t.work_delivery_24.push({order_id:n,shipped_at:iso(et(day,clock)),first_yes:null,seen_at:iso(NOW),doc_state:'pending',doc_value:null,invalidated:false}); };
  ship(71,'2026-12-22','09:00',2,1); ship(72,'2026-12-22','09:00',0,0); ship(73,'2026-12-22','09:00','x','x'); ship(74,'2026-12-23','09:00',2,1); ship(75,'2026-12-22','09:00'); ship(76,'2026-12-22','09:00',1,0); ship(77,'2026-12-22','09:00',3,1); fact(db,77,'orange','2026-12-22','18:00',0); fact(db,77,'te','2026-12-22','18:00',0);
  l=await items(BOXES,db,now); ok('boxes 24 hours after shipping: 71 and 76; not known is never late; 74 has time',late(l,now).split(',').sort().join()==='o71,o76',l.map(i=>[i.ref,iso(i.by)]));
  l=await items({...BOXES,not:'te'},db,now); ok('only the T&E: 71',late(l,now)==='o71',l.map(i=>i.ref));
  l=await items(SENT,db,now); ok('48 hours for the invoice: nobody is late yet',late(l,now)==='' && l.length>0,l.map(i=>[i.ref,iso(i.by)])); ok('and all of them the day after, Christmas counts',late(l,et('2026-12-24','09:01')).split(',').length>=6,l.map(i=>[i.ref,iso(i.by)]));

  // ── found by the second reader, 23 Dec 2026: each of these was wrong once
  const typed=(d,n,date,clock,value='2026-12-30 08:00')=>{ seen(d,n); fact(d,n,'load',date,clock,value); };
  db=hub(); typed(db,41,'2026-12-21','09:00'); fact(db,41,'queue','2026-12-21','08:00','0'); fact(db,41,'queue','2026-12-21','09:30','4'); fact(db,41,'queue','2026-12-22','12:00','0'); fact(db,41,'sip','2026-12-22','14:00',iso(et('2026-12-22','14:00'))); fact(db,41,'ship','2026-12-22','15:00',iso(et('2026-12-22','15:00'))); fact(db,41,'stage','2026-12-22','15:00','shipped'); fact(db,41,'shipday','2026-12-22','15:00','2026-12-22');
  alert(db,QUEUE); r=await at(db,'2026-12-23','08:05',watch); ok('the queue emptied and then it shipped: quiet',r.n===0,phones[0]);
  // the first look of the Hub is not the beginning
  const fresh=async (n,rule,put,when=['2026-12-23','09:05'])=>{ const d=hub(); alert(d,rule,{next:[],since:et('2026-12-22','09:00')}); for(let i=1;i<=n;i++) put(d,300+i); const a=await at(d,when[0],when[1],watch); return {n:new Set(phones.map(p=>JSON.parse(p.text).id)).size,text:phones[0]?.text,late:(await sv.ownView(d,NOW)).rows[0].now.n}; };
  const longGone=(d,n)=>{ for(const [f,v] of [['stage','shipped'],['load','2026-12-04 08:00'],['sip',iso(et('2026-12-04','08:00'))],['ship',iso(et('2026-12-04','09:00'))],['shipday','2026-12-04'],['orange','2']]) fact(d,n,f,'2026-12-23','09:00',v); };
  r=await fresh(45,BOXES,longGone); ok('45 orders shipped long ago, seen for the first time: no phone, all on the screen',r.n===0 && r.late===45,r);
  r=await fresh(45,{...BOXES,old:true},longGone); ok('not even when he said "these too"',r.n===0 && r.late===45,r); r=await fresh(3,{...BOXES,old:true},longGone); ok('three old ones, and he said so',r.n===3,r); r=await fresh(3,BOXES,longGone); ok('three old ones, and he did not',r.n===0,r);
  const thereAlready=(d,n)=>{ for(const [f,v] of [['stage','preload'],['load','2026-12-30 08:00'],['left',''],['sip',''],['ship','']]) fact(d,n,f,'2026-12-22','10:00',v); };
  r=await fresh(12,LOAD,thereAlready); ok('12 load dates that were there at the first look: no flood',r.n===0 && r.late===12,r); r=await fresh(3,LOAD,thereAlready); ok('three: they ring, and the words are true',r.n===3 && /was already in on Tue, Dec 22/.test(r.text) && !/is in since/.test(r.text),r);
  const queueLater=(d,n)=>{ typed(d,n,'2026-12-22','10:00'); fact(d,n,'queue','2026-12-23','09:00','0'); }; r=await fresh(12,QUEUE,queueLater); ok('the day the Warehouse starts to send the queue: no flood',r.n===0 && r.late===12,r); r=await fresh(2,QUEUE,queueLater); ok('two: they ring',r.n===2,r);
  // the Hub did not look at the orders lately
  db=hub(); typed(db,41,'2026-12-21','09:00'); alert(db,LOAD); db.look=et('2026-12-22','06:00'); r=await at(db,'2026-12-22','08:05',watch); ok('the last look was two hours ago: quiet',r.n===0 && !db.t.hub_alert_marks.length,r); let v0=await sv.ownView(db,NOW); ok('and the screen says when it was',v0.looked===db.look,v0.looked);
  db.look=et('2026-12-22','08:00'); r=await at(db,'2026-12-22','08:15',watch); ok('it looked again: it rings',r.n===2,r); v0=await sv.ownView(db,NOW); ok('nothing about it on the screen now',v0.looked===null,v0.looked);
  db.look=et('2026-12-22','08:30'); r=await at(db,'2026-12-22','10:20',watch); ok('and nothing is passed on without a look',r.n===0,r); db.look=null; r=await at(db,'2026-12-22','10:30',watch); ok('with one it is',r.to==='Lee',r);
  db=hub(); typed(db,41,'2026-12-22','07:00','2026-12-22 14:00'); alert(db,LOAD); db.look=et('2026-12-22','13:45'); r=await at(db,'2026-12-22','14:00',watch); ok('the loading hour came after the last look: wait for the next one',r.n===0,r); db.look=et('2026-12-22','14:00'); r=await at(db,'2026-12-22','14:10',watch); ok('then it rings',r.n===2,r);
  // passed on only while it is still late
  db=hub(); typed(db,41,'2026-12-21','09:00'); alert(db,LOAD); await at(db,'2026-12-22','08:05',watch); fact(db,41,'load','2026-12-22','09:00','2027-01-04 08:00'); r=await at(db,'2026-12-22','10:20',watch); ok('the load date moved, so it has time again: not passed on',r.n===0,phones[0]);
  // the shipping day is corrected later
  const gone=(d,n,day,clock,boxes=2)=>{ seen(d,n); fact(d,n,'ship',day,clock,iso(et(day,clock))); fact(d,n,'stage',day,clock,'shipped'); fact(d,n,'shipday',day,clock,day); fact(d,n,'orange',day,clock,boxes); };
  db=hub(); alert(db,BOXES); gone(db,41,'2026-12-17','09:00'); r=await at(db,'2026-12-18','09:10',watch); ok('a day after it shipped',r.n===2,r); fact(db,41,'shipday','2026-12-18','11:00','2026-12-16'); r=await at(db,'2026-12-18','11:10',watch); ok('the shipping day corrected: not a second time',r.out.own===undefined,r);
  // "sent to the client" and "no invoice": only when the Hub knows
  db=hub(); for(const n of [41,42,43,44]) gone(db,n,'2026-12-17','09:00'); const paper=(n,doc_state,doc_value=null)=>db.t.work_delivery_24.push({order_id:n,shipped_at:null,first_yes:null,seen_at:iso(NOW),doc_state,doc_value,invalidated:false}); paper(42,'review'); paper(43,'unverified');
  l=await items(SENT,db,now); ok('never seen, or a box the Warehouse does not send: not known',late(l,now)==='',l.map(i=>i.ref)); paper(44,'overdue'); l=await items(SENT,db,now); ok('the box of this order was seen empty: late; what other orders show is no proof for one that is not sure',late(l,now)==='o44',l.map(i=>i.ref));
  paper(41,'unverified','no'); l=await items(SENT,db,now); ok('not sure of the hour, but the box says No: late',late(l,now).split(',').sort().join()==='o41,o44',l.map(i=>i.ref));
  db.t.warehouse_reference_index_24.push({order_id:41,release:'1002-9041'}); l=await items({...SENT,not:'invoice'},db,now); ok('no invoice: only for an order whose number is known',late(l,now)==='o41',l.map(i=>i.ref));
  // the loading hour
  db=hub(); typed(db,41,'2026-12-16','09:00','2026-12-19 17:00'); const LOADED={when:'loading',not:'shipped',hours:24,pass:2,words:''}; l=await items(LOADED,db,now); ok('Saturday 5 PM and 24 working hours: Monday 5 PM',l[0].by===et('2026-12-21','17:00'),l.map(i=>iso(i.by))); l=await items({...LOADED,sunday:true},db,now); ok('Sundays count: Sunday 5 PM',l[0].by===et('2026-12-20','17:00'),l.map(i=>iso(i.by)));
  // bills
  db=hub(); const bill=(n,more)=>db.t.vendor_bills.push({id:uid(String(n)),release_number:'1002-90'+n,created_at:iso(et('2026-12-21','09:00')),validated_at:null,validation_status:'pending',record_status:'active',disputed:false,...more}); bill(1); bill(2,{disputed:true}); bill(3,{validation_status:'validated',validated_at:iso(et('2026-12-21','12:00'))}); alert(db,{when:'bill_in',not:'bill_validated',hours:24,pass:2,words:''},{people:[KIM],next:[BOSS]});
  r=await at(db,'2026-12-22','09:10',watch); ok('a bill: once, not the disputed one, not the validated one',r.to==='Kim' && r.out.own===1 && /1002-901 entered/.test(phones[0].text),phones); r=await at(db,'2026-12-22','09:20',watch); ok('a bill never twice',r.n===0,r); db.t.vendor_bills[0].validation_status='validated'; db.t.vendor_bills[0].validated_at=iso(NOW); r=await at(db,'2026-12-22','11:30',watch); ok('validated meanwhile: not passed on',r.n===0,r);
  db=hub(); bill(1,{release_number:'Blue Trucks 5551234'}); alert(db,{when:'bill_in',not:'bill_validated',hours:24,pass:2,words:''},{people:[KIM],next:[]}); r=await at(db,'2026-12-22','09:10',watch); ok('a name typed in the number box stays off the phone',r.n===1 && !/Blue|Trucks/.test(phones[0].text),phones[0]);
  // ── the second reading
  // a box the Hub could not see at first, and then sees on many orders at once
  const blindBox=(d,n)=>{ for(const [f,v] of [['stage','shipped'],['load','2026-12-16 08:00'],['sip',iso(et('2026-12-16','08:00'))],['ship',iso(et('2026-12-17','09:00'))],['shipday','2026-12-17'],['te','x'],['orange','x']]) fact(d,n,f,'2026-12-17','09:00',v); fact(d,n,'te','2026-12-23','09:00','1'); fact(d,n,'orange','2026-12-23','09:00','2'); };
  for(const not of ['te','boxes']) { db=hub(); const a=alert(db,{...BOXES,not},{next:[],since:et('2026-12-16','09:00')}); for(let i=1;i<=45;i++) blindBox(db,300+i); r=await at(db,'2026-12-23','09:05',watch); ok('45 boxes that become visible at once: no flood ('+not+')',r.n===0,r); v0=(await sv.ownView(db,NOW)).rows.find(x=>x.alert===a); ok('and the screen says that they were not sent',v0.now.n===45 && v0.now.held===45 && v0.now.rang===0,v0.now); }
  // held back once: they do not come later, and they do not hold back a new one
  db=hub(); const h12=alert(db,LOAD,{next:[],since:et('2026-12-21','09:00')}); for(let i=1;i<=12;i++) for(const [f,v] of [['stage','preload'],['load','2026-12-30 08:00'],['left',''],['sip',''],['ship','']]) fact(db,300+i,f,'2026-12-21','10:00',v);
  r=await at(db,'2026-12-22','09:00',watch); ok('12 at the first look: held back',r.n===0,r); const sip=(d,n,day,clock)=>{ fact(d,n,'sip',day,clock,iso(et(day,clock))); fact(d,n,'stage',day,clock,'shipping_in_process'); }; sip(db,301,'2026-12-23','09:00'); sip(db,302,'2026-12-23','09:00'); r=await at(db,'2026-12-23','09:10',watch); ok('two are done, ten are left: still quiet',r.n===0,r);
  typed(db,41,'2026-12-22','09:00'); r=await at(db,'2026-12-23','09:20',watch); ok('a new one rings alone',r.out.own===1 && /1002-|order/i.test(phones[0].text),r); v0=(await sv.ownView(db,NOW)).rows[0]; ok('11 late, one rang, ten held back',v0.now.n===11 && v0.now.rang===1 && v0.now.held===10,v0.now);
  let z=await sv.saveOwn(db,BOSS,{alert:h12,was:1,on:false,rule:LOAD,people:[DANA],next:[]},NOW); z=await sv.saveOwn(db,BOSS,{alert:h12,was:2,on:true,rule:{...LOAD,old:true},people:[DANA],next:[]},NOW); r=await at(db,'2026-12-23','09:30',watch); ok('ON again, and "these 10 too": the ten ring, the one that rang does not',z.ok && r.out.own===10,[z,r]);
  // other hours, when many rang already
  db=hub(); const m11=alert(db,LOAD,{next:[]}); for(let i=1;i<=11;i++) typed(db,300+i,'2026-12-21','09:00'); await at(db,'2026-12-22','09:00',watch); typed(db,41,'2026-12-22','09:00'); NOW=et('2026-12-22','20:30'); let t0=await sv.tryOwn(db,{...LOAD,hours:11},NOW,m11); ok('11 rang, one is new with the other hours: the form counts it so',t0.now.n===12 && t0.now.rang===11,t0.now);
  z=await sv.saveOwn(db,BOSS,{alert:m11,was:1,on:true,rule:{...LOAD,hours:11,old:true},people:[DANA],next:[]},NOW); r=await at(db,'2026-12-23','08:05',watch); ok('and only that one rings',z.ok && r.n===1,[z,r]);
  // the reminder is moved to a later hour of the same day
  db=hub(); NOW=et('2026-12-23','08:00'); const once=(hour,more)=>sv.saveOwn(db,BOSS,{alert:'',was:0,on:true,rule:{when:'once',date:'2026-12-23',hour,pass:2,words:'Call them'},people:[KIM],next:[],...more},NOW); z=await once(9); r=await at(db,'2026-12-23','09:10',watch); ok('9 AM: it rings',r.to==='Kim',r); NOW=et('2026-12-23','11:00'); z=await once(16,{alert:z.alert,was:1}); r=await at(db,'2026-12-23','15:50',watch); ok('moved to 4 PM: not yet',z.ok && r.n===0,[z,r]);
  r=await at(db,'2026-12-23','16:10',watch); ok('and at 4 PM it rings again',r.to==='Kim',r); r=await at(db,'2026-12-23','16:20',watch); ok('once',r.n===0,r);
  // the orders cannot be read: the reminder and the bill still ring
  db=hub(); db.broken=['work_order_facts_32']; alert(db,{when:'workday',hour:9,pass:2,words:'abc'},{people:[SAM],next:[]}); alert(db,{when:'bill_in',not:'bill_validated',hours:24,pass:2,words:''},{people:[KIM],next:[]}); alert(db,LOAD); typed(db,41,'2026-12-21','09:00'); bill(1); r=await at(db,'2026-12-22','09:10',watch); ok('orders cannot be read: the reminder and the bill ring',r.to==='Kim,Sam' && r.out.own===2,r);
  v0=await sv.ownView(db,NOW); ok('and the screen says that something is missing',v0.unread===true && v0.rows[2].now===null && v0.rows[1].now.n===1,v0); db.broken=['work_order_looks_32']; v0=await sv.ownView(db,NOW); ok('the last look cannot be read: not "never looked", not "nothing is late"',v0.unread===true && v0.looked===null && v0.rows[2].now===null,v0); db.broken=[]; db.look=false; v0=await sv.ownView(db,NOW); ok('it never looked: it says so',v0.unread===false && v0.looked===0 && v0.rows[2].now===null,v0);
  // the clock started again: the next person waits from the new ring
  db=hub(); typed(db,41,'2026-12-21','09:00'); alert(db,LOAD); await at(db,'2026-12-22','08:05',watch); fact(db,41,'load','2026-12-22','09:00','2026-12-31 08:00'); r=await at(db,'2026-12-23','08:05',watch); ok('the new time is over: only the first two hear it',r.to==='Dana,Sam',r); r=await at(db,'2026-12-23','09:50',watch); ok('and nobody else before 2 hours',r.n===0,r); r=await at(db,'2026-12-23','10:15',watch); ok('then Lee',r.to==='Lee' && /Dec 22, 9:00 AM/.test(phones[0].text),phones[0]);
  db=hub(); typed(db,41,'2026-12-21','09:00'); const more=alert(db,LOAD); await at(db,'2026-12-22','08:05',watch); NOW=et('2026-12-22','09:00'); z=await sv.saveOwn(db,BOSS,{alert:more,was:1,on:true,rule:{...LOAD,hours:36},people:[DANA,SAM],next:[LEE]},NOW); r=await at(db,'2026-12-22','10:20',watch); ok('he gave it more hours, so it has time again: not passed on',z.ok && r.n===0,[z,phones[0]]);
  // late, but new to him
  db=hub(); alert(db,BOXES,{next:[],since:et('2026-12-22','09:00')}); seen(db,41); fact(db,41,'ship','2026-12-22','14:00',iso(et('2026-12-22','14:00'))); fact(db,41,'stage','2026-12-22','14:00','shipped'); fact(db,41,'shipday','2026-12-22','14:00','2026-12-18'); fact(db,41,'orange','2026-12-22','14:00','2'); r=await at(db,'2026-12-22','14:20',watch); ok('Shipped pressed today with a day of last week: it rings',r.n===2,r);
  const gap=async (n,old)=>{ const d=hub(); for(let i=1;i<=n;i++) typed(d,300+i,'2026-12-21','09:00'); for(const [f,v] of [['queue','0']]) for(let i=1;i<=n;i++) fact(d,300+i,f,'2026-12-21','08:00',v); typed(d,41,'2026-12-22','13:55'); fact(d,41,'queue','2026-12-22','13:00','0'); d.look=et('2026-12-22','14:45'); NOW=et('2026-12-22','15:00'); const seenNow=(await sv.tryOwn(d,QUEUE,NOW)).now.n, w=await sv.saveOwn(d,BOSS,{alert:'',was:0,on:true,rule:{...QUEUE,...(old ? {old} : {})},people:[DANA],next:[]},NOW); d.look=et('2026-12-22','15:00'); const a=await at(d,'2026-12-22','15:10',watch); return {ok:w.ok,seenNow,own:a.out.own||0}; };
  r=await gap(0); ok('late between the last look and Save: it rings',r.ok && r.seenNow===0 && r.own===1,r); r=await gap(10,true); ok('"these 10 too" and one more in that gap: all 11',r.ok && r.seenNow===10 && r.own===11,r);
  db=hub(); NOW=et('2026-12-22','15:00'); await sv.saveOwn(db,BOSS,{alert:'',was:0,on:true,rule:LOAD,people:[DANA],next:[],look:et('2026-12-22','14:30')},NOW); await sv.saveOwn(db,BOSS,{alert:'',was:0,on:true,rule:LOAD,people:[DANA],next:[],look:et('2026-12-22','09:00')},NOW); ok('his screen of half an hour ago counts, one of this morning does not',db.t.hub_own_alerts[0].on_since===iso(et('2026-12-22','14:30')) && db.t.hub_own_alerts[1].on_since===iso(NOW-60000),db.t.hub_own_alerts.map(x=>x.on_since));
  // papers: a line that missed the last look
  db=hub(); for(const n of [41,42]) gone(db,n,'2026-12-17','09:00'); db.look=et('2026-12-23','14:00'); for(const [n,clock] of [[41,'14:00'],[42,'12:00']]) db.t.work_delivery_24.push({order_id:n,shipped_at:null,first_yes:null,seen_at:iso(et('2026-12-23',clock)),doc_state:'overdue',doc_value:null,invalidated:false}); l=await items(SENT,db,now); ok('papers that missed the last look: not known',late(l,now)==='o41',l.map(i=>i.ref));
  // a read that never ends: the other alerts go on
  db=hub(); db.t.hub_alert_rules.push({id:1,kind:'ticket_late',is_on:true,people:null,next_people:[],on_since:iso(et('2026-12-10','09:00')),next_since:null,replaces:0,changed_by:BOSS,changed_at:iso(0)}); db.t.tickets.push({id:uid('1'),ticket_number:'TKT-0412',status:'Open',priority:'Normal',due_date:'2026-12-21',assigned_to:DANA,additional_assignees:'[]',created_by:SAM,is_private:false,is_confidential:false}); alert(db,LOAD); typed(db,41,'2026-12-21','09:00');
  const from=db.from, wait=setTimeout; db.from=n=>n!=='work_order_facts_32' ? from(n) : new Proxy({},{get:(_,k)=>k==='then' ? () => {} : ()=>db.from(n)}); global.setTimeout=(f,ms,...a)=>wait(f,ms===8000 ? 30 : ms,...a);
  r=await Promise.race([at(db,'2026-12-22','09:00',watch),new Promise(k=>wait(()=>k({out:{}}),4000))]); global.setTimeout=wait; ok('orders that never answer: the ticket alert still rings, and the job ends',r.out.late===1 && !r.out.own,r);

  // ── what the second reader found
  const late1=d=>{ d.t.hub_alert_rules.push({id:1,kind:'ticket_late',is_on:true,people:null,next_people:[],on_since:iso(et('2026-12-10','09:00')),next_since:null,replaces:0,changed_by:BOSS,changed_at:iso(0)}); d.t.tickets.push({id:uid('1'),ticket_number:'TKT-0412',status:'Open',priority:'Normal',due_date:'2026-12-21',assigned_to:DANA,additional_assignees:'[]',created_by:SAM,is_private:false,is_confidential:false}); };
  // 1 · nobody on the list is left: the owner hears it only while he may open orders himself
  const alone=async change=>{ const d=hub(); typed(d,41,'2026-12-21','09:00'); alert(d,LOAD,{people:[GONE],next:[]}); change(d.t.users.find(u=>u.id===BOSS),d); return [await at(d,'2026-12-22','08:05',watch),d]; };
  let [o1]=await alone(()=>{}); ok('nobody left on the list: the owner',o1.to==='Boss',o1);
  for(const [name,change] of [['an owner who is not active',u=>{u.active=false}],['nothing said about active',u=>{u.active=null}],['an owner who may not open orders any more',u=>{u.role='team'}]]) { const [q,d]=await alone(change); ok(name+': no phone, and nothing written down as rung',q.n===0 && !d.t.hub_alert_marks.length,q); }
  db=hub(); typed(db,41,'2026-12-21','09:00'); alert(db,LOAD,{next:[]}); db.t.users.find(u=>u.id===SAM).active=null; r=await at(db,'2026-12-22','08:05',watch); ok('only people who are marked active',r.to==='Dana',r);
  // 2 · the read of his alerts is slow, or never ends: the ticket alert has its full time
  db=hub(); late1(db); alert(db,LOAD); typed(db,41,'2026-12-21','09:00'); const slowly=(d,answer)=>{ const real=d.from; d.from=n=>n!=='hub_own_alerts_now' ? real(n) : new Proxy({},{get:(_,k)=>k==='then' ? answer : ()=>d.from(n)}); return ()=>{ d.from=real; }; };
  let back=slowly(db,yes=>{ wait(()=>{ NOW+=26000; yes({data:[],error:null}); },40); }); r=await at(db,'2026-12-22','09:00',watch); back(); ok('his alerts take 26 seconds to read: the late ticket still rings',r.out.late===1,r);
  db=hub(); late1(db); alert(db,LOAD); typed(db,41,'2026-12-21','09:00'); back=slowly(db,()=>{}); global.setTimeout=(f,ms,...a)=>wait(f,ms===8000 ? 30 : ms,...a); r=await Promise.race([at(db,'2026-12-22','09:00',watch),new Promise(k=>wait(()=>k({out:{}}),4000))]); global.setTimeout=wait; back(); ok('his alerts never answer: the late ticket rings, and the job ends',r.out.late===1 && r.out.ok!==false && !r.out.own,r);
  r=await at(db,'2026-12-22','09:10',watch); ok('and 10 minutes later his own ring',r.out.own===1 && r.to==='Dana,Sam',r);
  // 3 · a reminder that rang is moved to a later hour: the next person waits from the new ring
  db=hub(); NOW=et('2026-12-23','08:00'); const call=(hour,more)=>sv.saveOwn(db,BOSS,{alert:'',was:0,on:true,rule:{when:'workday',hour,pass:2,words:'Call them'},people:[KIM],next:[LEE],...more},NOW); z=await call(9); await at(db,'2026-12-23','09:05',watch); NOW=et('2026-12-23','09:30'); z=await call(10,{alert:z.alert,was:1}); r=await at(db,'2026-12-23','10:05',watch); ok('moved from 9 to 10: Kim hears it again',z.ok && r.to==='Kim',[z,r]);
  r=await at(db,'2026-12-23','11:15',watch); ok('11:15, one hour after the new ring: nobody else',r.n===0,r); r=await at(db,'2026-12-23','12:10',watch); ok('12:10: Lee, once',r.to==='Lee' && r.out.passed===1,r); r=await at(db,'2026-12-23','12:20',watch); ok('and not again for the old hour',r.n===0,r);
  db=hub(); NOW=et('2026-12-23','08:00'); z=await call(9); await at(db,'2026-12-23','09:05',watch); NOW=et('2026-12-23','09:30'); z=await call(16,{alert:z.alert,was:1}); r=await at(db,'2026-12-23','11:15',watch); ok('moved from 9 to 4 PM: the 9 AM ring goes to nobody else',z.ok && r.n===0,[z,r]);
  db=hub(); NOW=et('2026-12-23','08:00'); z=await call(9); await at(db,'2026-12-23','09:05',watch); NOW=et('2026-12-23','09:30'); z=await call(9,{alert:z.alert,was:1,rule:{when:'workday',hour:9,pass:2,words:'Call them all'}}); r=await at(db,'2026-12-23','11:15',watch); ok('only other words: Lee after 2 hours as before',z.ok && r.to==='Lee',[z,r]);
  // 4 · Sunday: a one-time reminder of Saturday evening waits until Monday; one that was put on that Sunday does not
  const one=date=>({when:'once',date,hour:19,pass:2,words:'Lock the gate'}); db=hub(); alert(db,one('2026-12-26'),{people:[KIM]}); r=await at(db,'2026-12-26','19:05',watch); ok('Saturday 7 PM: it rings',r.to==='Kim',r); r=await at(db,'2026-12-27','08:05',watch); ok('Sunday morning: nobody',r.n===0,r); r=await at(db,'2026-12-28','08:05',watch); ok('Monday 8 AM: Lee',r.to==='Lee',r);
  db=hub(); alert(db,{...one('2026-12-27'),hour:9},{people:[KIM]}); r=await at(db,'2026-12-27','09:05',watch); ok('put on this Sunday: it rings',r.to==='Kim',r); r=await at(db,'2026-12-27','11:15',watch); ok('and goes to the next person that day',r.to==='Lee',r);
  // 5 · "Orders: Manage" alone does not open the Order Monitor
  db=hub(); typed(db,41,'2026-12-21','09:00'); alert(db,LOAD,{next:[]}); db.t.module_permissions=db.t.module_permissions.map(m=>m.user_id===SAM && m.module_name==='orders.monitor' ? {...m,module_name:'orders.manage'} : m); r=await at(db,'2026-12-22','08:05',watch); ok('may manage orders but not open the Order Monitor: no alert',r.to==='Dana',r);
  z=await sv.saveOwn(db,BOSS,{alert:'',was:0,on:true,rule:LOAD,people:[SAM],next:[]},NOW); ok('and cannot be put on the list',!z.ok && /cannot open orders/.test(z.error),z); ok('nor picked on the screen',!(await sv.ownView(db,NOW)).may.orders.includes(SAM));
  // 6 · payroll bills are for the super admin only: no alert speaks of them, not the first one and not the passed-on one
  const PAY={when:'bill_in',not:'bill_validated',hours:24,pass:2,words:''}; db=hub(); bill(1); bill(2,{vendor_name:'ADP Payroll'}); bill(4,{vendor_name:'Warehouse staff week 51'}); bill(5,{category:'wages'}); bill(6); db.t.expense_categories.push({key:'wages',label:'Payroll taxes'}); db.t.vendor_bill_lines.push({id:1,bill_id:uid('6'),description:'December payroll'}); alert(db,PAY,{people:[KIM],next:[BOSS]});
  r=await at(db,'2026-12-22','09:10',watch); ok('payroll bills (by vendor, staff, category or line) ring nobody; the other one does',r.out.own===1 && phones.length===1 && /1002-901 entered/.test(phones[0].text),phones); ok('they are not counted on the screen',(await sv.ownView(db,NOW)).rows[0].now.n===1 && (await sv.tryOwn(db,PAY,NOW)).now.n===1);
  db.t.vendor_bills[0].vendor_name='Payroll service'; r=await at(db,'2026-12-22','11:30',watch); ok('found to be payroll after it rang: not passed on',r.n===0,r); db.t.vendor_bills[0].vendor_name=''; db.broken=['company_categories']; bill(7); r=await at(db,'2026-12-22','11:40',watch); ok('payroll cannot be read: no bill rings and none is passed on',r.n===0,r); db.broken=[]; r=await at(db,'2026-12-22','11:50',watch); ok('and with it they do',r.n===2,r);

  // 7 · it begins at 19:59:56 and the reading takes 9 seconds: nothing rings after 8 PM, neither his alert nor the ticket; in the morning both do
  for(const [secs,wants,name] of [[-4,0,'begun 4 seconds before 8 PM'],[-60,3,'begun a minute before 8 PM']]) {
    db=hub(); late1(db); typed(db,41,'2026-12-21','19:00'); alert(db,{...LOAD,hours:24},{next:[]}); const real=db.from; db.from=n=>{ const q=real(n); if(n!=='hub_push_subscriptions') return q; const then=q.then; return new Proxy(q,{get:(t,k)=>k==='then' ? (yes,no)=>then(v=>{ NOW=Math.max(NOW,et('2026-12-22','20:00')+secs*1000+9000); yes(v); },no) : (...a)=>{ t[k](...a); return new Proxy(t,{get:(_,j)=>j==='then' ? (yes,no)=>then(v=>{ NOW=Math.max(NOW,et('2026-12-22','20:00')+secs*1000+9000); yes(v); },no) : t[j]}); }}); };
    NOW=et('2026-12-22','20:00')+secs*1000; phones.length=0; const begun=NOW; let out=await watch.watchAlerts(db,ENV,begun,begun); ok(name+': '+wants+' phones',phones.length===wants && db.t.hub_alert_marks.length===(wants ? 2 : 0),[phones.length,out,db.t.hub_alert_marks]); db.from=real;
    if(!wants) { r=await at(db,'2026-12-23','08:05',watch); ok('and at 8 AM they ring',r.out.own===1 && r.out.late===1,r); }
  }

  // ── the calendar
  const rem=(rule,date,clock)=>sv.ownItems('own_preview',O.checkOwnRule({pass:2,words:'abc',hour:9,...rule}).rule,{orders:[],bills:[]},et(date,clock)).length;
  ok('every day but Sunday',rem({when:'workday'},'2026-12-19','10:00')===1 && rem({when:'workday'},'2026-12-20','10:00')===0); ok('the 20th is a Sunday: on Monday',rem({when:'monthly',day:20},'2026-12-20','10:00')===0 && rem({when:'monthly',day:20},'2026-12-21','10:00')===1 && rem({when:'monthly',day:20},'2026-12-22','10:00')===0);
  ok('one time',rem({when:'once',date:'2026-12-27'},'2026-12-27','10:00')===1 && rem({when:'once',date:'2026-12-27'},'2026-12-28','10:00')===0 && !sv.quiet({when:'once',date:'2026-12-27'},et('2026-12-27','10:00')) && sv.quiet({when:'once',date:'2026-12-26'},et('2026-12-27','10:00')) && sv.quiet({when:'workday'},et('2026-12-27','10:00')));

  // ── saving
  db=hub(); NOW=now; const send=c=>sv.saveOwn(db,BOSS,{alert:'',was:0,on:true,away:false,rule:LOAD,people:[DANA,SAM],next:[LEE],...c},NOW);
  let x=await send({}); ok('saved',x.ok && /^own_[a-z0-9]{8}$/.test(x.alert) && db.t.hub_own_alerts.length===1,x); const key=x.alert, first=db.t.hub_own_alerts[0].next_since;
  x=await send({people:[KIM]}); ok('a person who cannot open orders is refused',!x.ok && x.status===400 && /cannot open orders/.test(x.error),x); x=await send({people:[GONE]}); ok('and one who left',!x.ok,x);
  x=await send({rule:{when:'bill_in',not:'bill_validated',hours:24,pass:2,words:''},people:[KIM],next:[]}); ok('bills: Kim may',x.ok,x); x=await send({alert:'own_nothere1',was:1}); ok('an alert that is not there',x.status===404,x);
  NOW+=HOUR; x=await send({alert:key,was:1,rule:{...LOAD,hours:18}}); let line=db.t.hub_own_alerts.at(-1); ok('other hours: a new line, ON again from now, and the next person waits as before',x.ok && line.version===2 && line.on_since===iso(NOW-60000) && line.next_since===first && line.rule.hours===18,line);
  x=await send({alert:key,was:1}); ok('an older window is told to look again',x.status===409 && x.stale,x);
  const again=line.on_since; NOW+=HOUR; x=await send({alert:key,was:2,rule:{...LOAD,hours:18,words:'Soon',pass:4},people:[DANA]}); line=db.t.hub_own_alerts.at(-1); ok('other names, words or next hours: ON as before',x.ok && line.on_since===again,line);
  x=await send({alert:key,was:3,rule:QUEUE}); line=db.t.hub_own_alerts.at(-1); ok('another question starts from the last look',x.ok && line.on_since===iso(NOW-60000) && line.next_since===iso(NOW),line); x=await send({alert:key,was:4,on:false,away:true}); ok('put away',x.ok && db.t.hub_own_alerts.at(-1).put_away===true,x);
  ok('nothing was changed or deleted',!db.wrong.length && db.t.hub_own_alerts.length===6,db.wrong);
  for(let i=1;i<=12;i++) { seen(db,200+i); fact(db,200+i,'load','2026-12-16','09:00','2026-12-17 08:00'); }
  x=await send({rule:{...LOAD,old:true}}); ok('12 old ones at once: refused',!x.ok && /12 alerts at once/.test(x.error),x); x=await send({rule:{when:'once',date:'2026-12-22',hour:9,pass:2,words:'abc'},people:[KIM],next:[]}); ok('a date that is over: refused',!x.ok && /time is over/.test(x.error),x);
  x=await send({rule:{when:'once',date:etToday(),hour:9,pass:2,words:'abc'},people:[KIM],next:[]}); ok('today, but the hour is over: refused',!x.ok && /time is over/.test(x.error),x); x=await send({rule:{when:'once',date:etToday(),hour:19,pass:2,words:'abc'},people:[KIM],next:[]}); ok('later today: saved',x.ok,x);
  // the answer of a save was lost, and he presses Save again
  const twice={key:'own_abcdefgh',rule:{...LOAD,words:'Twice'}}; x=await send(twice); const count=db.t.hub_own_alerts.length; let y=await send(twice); ok('the same new alert sent twice is one alert',x.ok && y.ok && y.alert==='own_abcdefgh' && db.t.hub_own_alerts.length===count,y); y=await send({...twice,people:[SAM]}); ok('changed in between: told that it is there',y.status===409 && /saved already/.test(y.error) && db.t.hub_own_alerts.length===count,y);
  for(let i=0;i<37;i++) alert(db,LOAD,{},'own_full'+String(i).padStart(3,'0')); x=await send({}); ok('no more than 40',!x.ok && /40 alerts/.test(x.error),x);
  db=hub(); db.gone=['hub_own_alerts']; x=await sv.saveOwn(db,BOSS,{alert:'',was:0,on:true,rule:LOAD,people:[DANA],next:[]},NOW); ok('no table: refused in plain words',x.status===503 && /not there yet/.test(x.error),x);

  // ── the screen's data and the changes
  db=hub(); NOW=now; seen(db,41); fact(db,41,'load','2026-12-16','09:00','2026-12-17 08:00'); alert(db,LOAD,{people:[DANA,GONE]}); alert(db,QUEUE,{on:false}); let v=await sv.ownView(db,NOW);
  ok('each alert says what is late now',v.ok && v.rows[0].now.n===1 && v.rows[0].now.list[0].url==='/?order=41' && v.rows[0].cannot.join()===GONE,v.rows); ok('and what the Hub is not told',v.blind.join()==='queue,boxes,te',v.blind); ok('who may be picked',v.may.orders.length===5 && v.may.bills.length===3 && !v.may.orders.includes(KIM),v.may);
  fact(db,41,'queue','2026-12-23','09:00','0'); v=await sv.ownView(db,NOW); ok('told about the queue: not blind any more',v.blind.join()==='boxes,te',v.blind);
  db.broken=['work_order_facts_32']; v=await sv.ownView(db,NOW); ok('orders cannot be read: the alerts still show',v.ok && v.unread && v.rows.length===2 && v.rows[0].now===null,v); db.broken=[];
  x=await sv.tryOwn(db,QUEUE,NOW); ok('try: one is late, before it is saved',x.ok && x.now.n===1 && x.blind===false,x); x=await sv.tryOwn(db,{when:'load_date'},NOW); ok('try: half a rule is refused',!x.ok && x.status===400,x);
  db=hub(); x=await sv.saveOwn(db,BOSS,{alert:'',was:0,on:true,rule:LOAD,people:[DANA],next:[LEE]},NOW); await sv.saveOwn(db,BOSS,{alert:x.alert,was:1,on:false,rule:{...LOAD,pass:3,words:'Hurry'},people:[DANA,SAM],next:[]},NOW); const c=await sv.ownChanges(db);
  ok('the changes in words, newest first',c.ok && c.list.length===2 && /switched OFF/.test(c.list[0].words) && /your words: “Hurry”/.test(c.list[0].words) && /goes on after 3 hours/.test(c.list[0].words) && /added Sam/.test(c.list[0].words) && /next person: took off Lee/.test(c.list[0].words) && /made, ON · goes to Dana · then to Lee/.test(c.list[1].words) && c.list[0].by==='Boss',c.list);
  return bad;
}

// a wrong version of some files: every file that needs them gets the wrong ones too
const compiled=new Map(), compile=s=>{ if(!compiled.has(s)) compiled.set(s,require('sucrase').transform(s,{transforms:['imports']}).code); return compiled.get(s); };
function wrong(changes) {
  const load=Module._load, made=new Map(), keep=['web-push-lite'];
  const file=(name,from)=>name.startsWith('.') ? path.resolve(path.dirname(from),name).replace(/(\.js)?$/,'.js') : null;
  const need=f=>{
    if(made.has(f)) return made.get(f).exports;
    const m=new Module(f); m.filename=f; m.paths=Module._nodeModulePaths(path.dirname(f)); made.set(f,m);
    let s=fs.readFileSync(f,'utf8').replace(/\r\n/g,'\n'); const edits=changes[path.basename(f,'.js')]||[];
    for(const [a,b] of edits) { if(s.split(a).length!==2) throw Error('break not found once in '+path.basename(f)+': '+a.slice(0,70)); s=s.split(a).join(b); }
    m.require=n=>{ const g=file(n,f); return g && fs.existsSync(g) && !keep.includes(path.basename(g,'.js')) ? need(g) : load(n.startsWith('.') ? g : n,m,false); };
    m._compile(compile(s),f); return m.exports;
  };
  const lib=n=>need(path.join(ROOT,'src/lib',n+'.js'));
  return [lib('own-alerts-server'),lib('alert-watch-server')];
}
const BREAKS=[
  ['it rings after 8 PM','alert-watch-server'," || !inTheDay(etHour(new Date(now + Date.now() - started + NIGHT_MARGIN_MS)))",""],
  ['an owner who may not open it hears it','own-alerts-server',"to=owner && ownerMay.get(needs)?.[owner] ? [owner] : [];","to=owner ? [owner] : [];"],
  ['nothing said about active counts as active','alert-rules-server',"x.active === true; }).map(","x.active !== false; }).map("],
  ['his alerts are read before the others start','alert-watch-server',"    var others = !has ? [] : [","    await readOwn(db); var others = !has ? [] : ["],
  ['no time limit on reading his alerts','own-alerts-server',"ask(inTime((all ? q : q.eq('is_on',true)).order('alert').limit(all ? 500 : OWN_MAX)))","ask((all ? q : q.eq('is_on',true)).order('alert').limit(all ? 500 : OWN_MAX))"],
  ['the ring of the old hour is passed on','own-alerts-server',"  return !!date && reminder(rule,hourOf(date,hour))[0]?.ref===ref;","  return true;"],
  ['a one-time reminder of Saturday goes on on Sunday','own-alerts-server',"(rule.when==='once' && rule.date===etDay(now))","rule.when==='once'"],
  ['"Orders: Manage" alone is enough','alert-rules-server',"userHasPermission(ctx, 'orders.monitor'); }","(userHasPermission(ctx, 'orders.monitor') || userHasPermission(ctx, 'orders.manage')); }"],
  ['a payroll bill rings','own-alerts-server'," && !payroll.ids[b.ref.slice(1)]",""],
  ['payroll that cannot be read counts as none','own-alerts-server',"if(payroll.error || !payroll.ids) throw Error('payroll not known');","if(payroll.error || !payroll.ids) payroll.ids={};"],
  ['the phone gets his own words','phone-alerts-server',"delete payload.inside;",""],
  ['a second ring for the same order','own-alerts',"':' + item.ref + (rule.not","':' + item.ref + Date.now() + (rule.not"],
  ['old ones ring without being asked','own-alerts-server',"!wasLate(a,i) || a.rule.old===true","true"],
  ['OFF alerts ring','own-alerts-server',"list.filter(a=>a.on && a.on_since && ","list.filter(a=>","q.eq('is_on',true)","q"],   // it is blocked in two places
  ['Sunday rings','own-alerts-server',"isSunday(etDay(now)) && !(rule.sunday","false && !(rule.sunday"],
  ['his hours for the next person are ignored','own-alerts-server',"pass_ms:a.rule.pass*3600000","pass_ms:7200000"],
  ['passed on although it is done','alert-watch-server',"if (/^OWN:/.test(p.subject) && !(ownOpen && ownOpen(p.subject, p.rang, rules[p.what].pass_ms))) { return; }",""],
  ['rings a person who cannot open it','own-alerts-server',"let to=a.people.filter(id=>can[id]);","let to=a.people;"],
  ['"not known" counts as an empty queue','own-alerts-server',"if(!order.queue?.length) return null;","if(!order.queue?.length) return {...order,inProcess:null};"],
  ['the queue still matters after it left','own-alerts-server',"times=[hit?.at,left].filter(m=>m!=null)","times=[hit?.at].filter(m=>m!=null)"],
  ['the T&E rule looks at all boxes','own-alerts-server',"{...order,orange:order.te}","order"],
  ['two windows both save','own-alerts-server',"if((prev?.version||0)!==(Number(change.was)||0))","if(false)"],
  ['anybody may be put on it','own-alerts-server',"if(fresh.some(id=>!may[id]))","if(false)"],
  ['one more name starts it again','own-alerts',"var goesOn = still && sameClock(prev.rule, c.rule);","var goesOn = false;"],
  ['other hours keep the old ON since','own-alerts',"var goesOn = still && sameClock(prev.rule, c.rule);","var goesOn = still;"],
  ['the queue rings after it shipped','own-alerts-server',".map(([from,to])=>[from,left!=null && (to==null || to>left) ? left : to])",""],
  ['a flood on the first day','own-alerts-server',".filter(f=>!(f.old && many.has(f.a.alert)))",""],
  ['what the Hub learns late counts as new','own-alerts-server',"|| item.found===true",""],
  ['the shipping of long ago counts as new','own-alerts-server',"item.late=Math.max(Math.min(i.by,addHours(i.start,rule.hours,rule.sunday===true)),item.mark??0);","item.late=i.by;"],
  ['it rings without a look at the orders','own-alerts-server',">=now-freshFor;\n",">=0;\n"],
  ['late after the last look counts','own-alerts-server',"Math.min(now,facts.look??0) : now","now : now"],
  ['passed on although it has time again','own-alerts-server',"if(i.by<=knownTo(a.rule,facts,now)) { open.set","{ open.set"],
  ['a corrected shipping day rings again','own-alerts-server',"item.mark=pressedAt(order,i);",""],
  ['papers nobody saw count as not sent','work-quality',"if(order.papersUnseen && papers==null) return [];",""],
  ['an order without a number has no invoice','own-alerts-server',"return order.release ? order : null;","return order;"],
  ['Sunday counts for the loading hour','own-alerts-server',"restsSunday:rule.sunday!==true","restsSunday:false"],
  ['a disputed bill rings','own-alerts-server',"!b.disputed && ",""],
  ['a typed name goes to the phone','own-alerts',"  if (!m) { return label; }","  return label;"],
  ['a save sent twice makes two alerts','own-alerts-server',"twin=key ? own.list.find(a=>a.alert===key) : null;","twin=null;","ownLine(prev?.alert||key||newOwnKey(","ownLine(prev?.alert||newOwnKey("],
  ['a reminder for an hour that is over','own-alerts-server',"hourOf(c.rule.date,c.rule.hour)<=now","c.rule.date<etDay(now)"],
  ['a flood of old ones','own-alerts-server',"wait>OWN_OLD_MAX","false"],
  ['a fault in his alerts stops the others','alert-watch-server',"    var has = Object","    if (!(await readOwn(db)).known) { return out; }\n    var has = Object"],
  ['marked as rung although the orders were not read','own-alerts-server',"  const facts=await ownFacts(db,on.map(a=>a.rule));\n  const today","  await claim(db,'own:x:y','own_x','OWN:x',[]);\n  const facts=await ownFacts(db,on.map(a=>a.rule));\n  const today"],
  ['a box that becomes visible counts as seen before','own-alerts-server',"?.find(v=>v.value!=='x')?.at","?.[0]?.at"],
  ['a moved reminder stays silent','own-alerts-server',"ref:today+'-'+rule.hour","ref:today+'-9'"],
  ['one unreadable list silences all','own-alerts-server',".catch(()=>{ lost.add(group); return empty; })",""],
  ['the next person hears the old ring','own-alerts-server',"open.get(subject)<=at(rang) && ",""],
  ['the next person does not wait from the new ring','own-alerts-server',"<=at(rang) && now-at(rang)>=wait","<=at(rang) && true","open.get(subject)<=at(rang)","true"],
  ['a shipping day of last week is too old','own-alerts-server',",item.mark??0); }",",0); }"],
  ['what came late before Save is lost','own-alerts-server',"if(looks.length && ","if(false && "],
  ['held back ones come later','own-alerts-server',"if(rows.length && !tooLate())","if(false)"],
  ['held back for ever','own-alerts',"'held:' + (Date.parse(since) || 0) + ':'","'held:'"],
  ['what rang already counts as new','own-alerts-server',"seen.now.n-seen.now.rang","seen.now.n"],
  ['old papers count','work-quality-server',"time(delivery.seen_at)<look","false"],
  ['a look that cannot be read is "never"','work-quality-server',"  if(error || !Array.isArray(data)) throw error || Error('Unreadable');\n  return time(data[0]?.seen_at);","  return time(data?.[0]?.seen_at);"],
];

(async()=>{
  // 1 · the form
  const good=(n,r)=>{ const c=O.checkOwnRule(r); check('allowed: '+n,!c.error,c); return c.rule; }, no=(n,r)=>check('refused: '+n,!!O.checkOwnRule(r).error,O.checkOwnRule(r));
  same('what does not belong is dropped',good('load date',{...LOAD,day:3,extra:'x',sunday:false}),{when:'load_date',pass:2,words:'',not:'in_process',hours:12,sooner:true});
  same('words are cleaned',good('words',{...SENT,words:'  a <b>\n c '}).words,'a b c');
  for(const w of O.WHENS) for(const n of w.not||[]) good(w.key+' / '+n,{when:w.key,not:n,hours:5,pass:2,words:''});
  [['nothing',null],['a list',[]],['an unknown start',{...LOAD,when:'moon'}],['a "not done" of another start',{...LOAD,not:'docs'}],['no hours',{...LOAD,hours:NaN}],['0 hours',{...LOAD,hours:0}],['half an hour',{...LOAD,hours:1.5}],['hours as text',{...LOAD,hours:'12'}],['too many hours',{...LOAD,hours:721}],
    ['0 hours to the next',{...LOAD,pass:0}],['too many words',{...LOAD,words:'x'.repeat(161)}],['a reminder with no words',{when:'workday',hour:9,pass:2,words:''}],['a reminder at 3 AM',{when:'workday',hour:3,pass:2,words:'abc'}],['the 31st',{when:'monthly',day:31,hour:9,pass:2,words:'abc'}],['30 February',{when:'once',date:'2026-02-30',hour:9,pass:2,words:'abc'}]].forEach(([n,r])=>no(n,r));
  check('0 hours is fine at the loading hour',!O.checkOwnRule({when:'loading',not:'shipped',hours:0,pass:2,words:''}).error);
  const whole=c=>O.checkOwn({on:true,rule:LOAD,people:[DANA],next:[],...c});
  check('people: nobody, twice, not a person, also next',!whole({people:[]}).ok && !whole({people:[DANA,DANA]}).ok && !whole({people:['x']}).ok && !whole({next:[DANA]}).ok && !whole({on:'yes'}).ok && !whole({away:true}).ok && whole({}).ok);
  check('a broken saved line is no alert',O.ownOf({alert:'own_aaaaaa',is_on:true,rule:{when:'moon'}})===null && O.ownOf({alert:'wire_sign_1',is_on:true,rule:LOAD})===null && O.ownOf(null)===null);
  check('names of alerts',/^own_[a-z0-9]{8}$/.test(O.newOwnKey(()=>0)) && /^own_[a-z0-9]{8}$/.test(O.newOwnKey(()=>0.999999)) && O.isOwnKind('own_abcdefgh') && !O.isOwnKind('wire_sign_1') && !O.isOwnKind('own_'));
  same('in words',O.ownWords(LOAD),{title:'Load date, not in Shipping In Process',under:'12 hours after the load date is typed, or at the loading hour if that comes first. Sundays do not count.'});
  same('a reminder in words',O.ownWords({when:'monthly',day:2,hour:12,words:'Pay the rent list'}),{title:'Reminder: “Pay the rent list”',under:'Every month on the 2nd (a Sunday moves to Monday), 12:00 PM'});

  // 2 · the facts of an order, from the Warehouse list
  const open=(items,more)=>({source:'warehouse',items,unknown:[],...more}), item=(stage,key)=>({stage,key,label:key});
  const both=o=>({te:F.teValue(o),boxes:F.orangeValue(o)}); same('T&E and seal blank after shipping',both(open([item('post_loading_documentation','cbp_form_7501_number'),item('post_loading_documentation','seal_number'),item('shipped','customer_email_all_paper_work')])),{te:'1',boxes:'2'});
  same('all filled',both(open([item('end_stage','final_payment')])),{te:'0',boxes:'0'}); same('the Hub guesses only: not known',both(open([],{source:'hub'})),{te:'x',boxes:'x'}); same('one box not visible: the boxes are not known, the T&E is',both(open([],{unknown:[item('shipped','seal_number')]})),{te:'0',boxes:'x'}); same('T&E not visible',F.teValue(open([],{unknown:[item('shipped','cbp_form_7501_number')]})),'x'); same('nothing sent',both(null),{te:'x',boxes:'x'});
  const feed=q=>F.orderFacts({generated_at:'2026-12-23T18:00:00Z',feed:{status_history:[],requirements:[]},orders:[{order:{id:41,status:'preload',release_number:'1002-41',...q}}]})[0].facts;
  check('the order queue number, only when it is sent',feed({queue_lines:0}).queue==='0' && feed({queue_lines:3}).queue==='3' && !('queue' in feed({})) && !('queue' in feed({queue_lines:null})) && !('queue' in feed({queue_lines:'3'})) && !('te' in feed({})));

  // 3 to 7 · everything above, on the real files
  const bad=await run(); check('the real files pass every step',!bad.length,bad); bad.forEach(b=>console.log('     · '+b));
  const p=O.ownPush('own_aaaaaa',{...LOAD,words:'private'},{ref:'o41',label:'Order 1002-41',url:'/?order=41',start:et('2026-12-22','09:00'),by:0}); same('the words of an alert',[p.title,p.body,p.url,P.alertSubject(p)],['KTC Hub · Order 1002-41: not in Shipping In Process','Its load date is in since Tue, Dec 22, 9:00 AM. Open it to finish it.','/?order=41','OWN:own_aaaaaa:o41']);
  const w=AM.autoItem([{id:5,at:iso(NOW),subject:'OWN:own_aaaaaa:o41',person_id:DANA,actor_id:null,data:{...p,what:'own_aaaaaa',hours:3,via:'passed'}}],[],null); check('in "every message" it is named and says its hours',w.title==='Order 1002-41: not in Shipping In Process' && w.detail.what==='your own alert' && w.detail.hours===3,w);
  const phoneSays=label=>O.ownPush('own_aaaaaa',LOAD,{ref:'o41',label,url:'/?order=41',start:et('2026-12-22','09:00'),by:0}).title.replace('KTC Hub · ','').replace(': not in Shipping In Process','');
  same('only the numbers of a typed number reach the phone',['Order 1002-9001','Order 1002-9001, 1002-9002-A','Order 1002-9001 A2','Order 1002-9001-AcmeFoam','Order 9001AcmeFoam','Order 1002-9001 Rev 2','Order Blue Trucks','Order 41'].map(phoneSays),['Order 1002-9001','Order 1002-9001, 1002-9002-A','Order 1002-9001, A2','Order 1002-9001','Order 9001','Order 1002-9001','An order','Order 41']);
  same('the other alerts still say 2 hours',P.passedPush({kind:'wire_sign_1',id:uid('1'),title:'t',body:'b',url:'/?wire='+uid('1')}).body,'Nobody opened this alert in 2 hours. b');
  const route=rd('src/app/api/alerts-messages/route.js'); const door=route.indexOf('ownerCheck('); check('the owner check stands before every action',door>0 && ["'own_try'","'own_save'","'own_changes'"].every(a=>route.indexOf("action === "+a)>route.lastIndexOf('ownerCheck(')),door);
  const sql=rd('sql/v55-83-AIP-own-alerts.sql').replace(/--[^\n]*/g,''); check('the script adds, and touches nothing that is there',!/\b(DROP TABLE|ALTER TABLE public\.(?!hub_own_alerts)|UPDATE public|DELETE FROM|INSERT INTO|TRUNCATE public)\b/.test(sql) && /REVOKE ALL ON public\.hub_own_alerts FROM PUBLIC, anon, authenticated, service_role/.test(sql) && /GRANT SELECT, INSERT ON public\.hub_own_alerts TO service_role/.test(sql));
  const mine=['src/lib/own-alerts.js','src/lib/own-alerts-server.js','src/components/OwnAlerts.jsx','src/components/alerts-ui.jsx','sql/v55-83-AIP-own-alerts.sql'].map(rd).join('\n'); const print=w=>crypto.createHash('sha256').update('hub-name:'+w).digest('hex').slice(0,16), people=new Set(['5c20ce39228c5a15','1902e7e217421c82','442584ab742053a6','1d816a4496d4b0f6','da54dc6fcd40353c','d89c48be375082f2','00cda2ed3db83dfd','fedb9660649c4384']), real={test:t=>/@[a-z]+\.com|100[12]-(?!9)\d/i.test(t) || t.toLowerCase().match(/[a-z]{4,}/g).some(w=>people.has(print(w)))}; check('no real names, numbers or accounts in the public files',!real.test(mine),(mine.match(real)||[])[0]);

  // 8 · deliberate breaks
  for(const [name,file,a,b,c,d] of BREAKS) { let found; try { found=await run(...wrong({[file]:c ? [[a,b],[c,d]] : [[a,b]]})); } catch(error) { found=/break not found/.test(error.message) ? [] : ['stopped: '+error.message]; if(!found.length) console.log('     · '+error.message); } check('caught: '+name,found.length>0); }
  const clean=await run(...wrong({})); check('and the unbroken copy passes, so the breaks are what was caught',!clean.length,clean);
  finished=true; process.exitCode=fail ? 1 : 0; console.log((fail ? '✗ ' : '✓ ')+pass+' passed, '+fail+' failed');
})().catch(e=>{ console.log('STOPPED:',e); process.exitCode=1; });

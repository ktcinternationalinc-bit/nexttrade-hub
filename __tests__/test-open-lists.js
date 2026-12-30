// The daily lists of work that is still open — v55.83-AKZ. Max 26 Dec 2026: "those 19 other orders, he has to get those alerts. Even if
// it happened, the change was after the fact, that he still has to get it if it's still happening, if it's still open"; "an alert for any
// invoices on the Egypt side ... Just one alert per day ... reminding him when there are invoices that have not been attached to
// transactions"; "any new bills from the previous day ... that have not been validated ... Just for one reminder. And it should list the bills".
// PROVES, on the REAL files with a pretend database and pretend phones (no network, no live data, invented people and numbers):
//   1. which bill and which invoice is on a list; the words; nothing of a customer, a vendor or an amount on the phone;
//   2. his own alerts: what was late before they were switched on comes as one list a day until it is done; a new one still rings alone;
//      not on Sunday, not at night, not when the Hub did not look at the orders; nobody opened it: the next person;
//   3. the two lists at 8 AM: who gets them (Work assignments, or the names chosen), once a day, OFF is OFF, Sundays;
//   4. the route: whose list it is, and what each line says;
//   5. the box, the way to the record and back, and every way in;
//   6. deliberate breaks: every wrong version of this code must be caught.
//   node __tests__/test-open-lists.js
const fs=require('fs'), path=require('path'), crypto=require('crypto'), Module=require('module');
require('sucrase/register');
const ROOT=path.join(__dirname,'..'), rd=f=>fs.readFileSync(path.join(ROOT,f),'utf8').replace(/\r\n/g,'\n');
let pass=0, fail=0, finished=false; process.exitCode=1;
process.on('exit',()=>{ if(!finished) console.log('TEST STOPPED BEFORE ITS END'); });
const check=(name,ok,info)=>{ if(ok) pass++; else { fail++; console.log('  ✗ '+name+(info!==undefined ? '  → '+JSON.stringify(info).slice(0,900) : '')); } };
const same=(name,a,b)=>check(name,JSON.stringify(a)===JSON.stringify(b),{got:a,want:b});

const L=require('../src/lib/open-lists'), S=require('../src/lib/open-lists-server'), W=require('../src/lib/alert-watch-server'), O=require('../src/lib/own-alerts');
const P=require('../src/lib/phone-alerts'), A=require('../src/lib/alert-rules'), AS=require('../src/lib/alert-rules-server'), AP=require('../src/lib/alert-point'), WP=require('../src/lib/web-push-lite'), SP=require('../src/lib/server-permissions');
const uid=c=>c.repeat(8)+'-'+c.repeat(4)+'-4'+c.repeat(3)+'-8'+c.repeat(3)+'-'+c.repeat(12);
const [BOSS,DANA,SAM,LEE,KIM,REX,PAT,GONE]=['f','a','b','c','d','e','1','9'].map(uid);
const names={[BOSS]:'Boss',[DANA]:'Dana',[SAM]:'Sam',[LEE]:'Lee',[KIM]:'Kim',[REX]:'Rex',[PAT]:'Pat',[GONE]:'Left'};
const HOUR=3600000, et=(date,clock)=>Date.parse(date+'T'+clock+':00-05:00'), iso=ms=>new Date(ms).toISOString();
let NOW=et('2026-12-23','08:05'); Date.now=()=>NOW;   // a Wednesday
const etDay=i=>new Date(Date.parse(i)-5*HOUR).toISOString().slice(0,10);

// ── a pretend database: add and read only, at most 1,000 lines an answer
const VIEWS={hub_alert_rules_now:['hub_alert_rules','kind','id'],hub_own_alerts_now:['hub_own_alerts','alert','version']};
const OFF=A.ALERT_ROWS.filter(r=>r.daily && !r.job).map(r=>({id:0,kind:r.kind,is_on:false,people:null,next_people:[],on_since:null,next_since:null,replaces:0,changed_by:null,changed_at:null}));   // the ticket lists and the set-up reminder have their own tests
function database(t) {
  Object.defineProperty(t,'work_order_looks_32',{get:()=>db.look===false ? [] : [{seen_at:iso(db.look??NOW-60000)}]});
  const db={t,broken:[],wrong:[],log:[],from(name) {
    const tests=[], sorts=[]; let top=1000, from=0, adding=null, one=false, bad=false;
    const run=()=>{
      db.log.push(name+(adding ? ':insert' : ''));
      if(db.broken.includes(name)) return {data:null,error:{message:'pretend fault'}};
      if(bad && name==='hub_push_subscriptions') return {data:null,error:null};
      if(bad) { db.wrong.push(name); return {data:null,error:{code:'42501',message:'permission denied'}}; }
      const real=VIEWS[name]?.[0]||name;
      if(!t[real]) return {data:null,error:{code:'42P01',message:'relation "'+name+'" does not exist'}};
      if(adding) {
        for(const x of [].concat(adding)) {
          if(name==='hub_alert_marks') {
            if(t[name].some(r=>r.mark===x.mark)) return {data:null,error:{code:'23505',message:'duplicate key'}};
            if(!/^[a-z_0-9]{2,40}$/.test(x.what) || x.mark.length<5 || x.mark.length>200 || x.subject.length<3 || x.subject.length>100) return {data:null,error:{code:'23514',message:'check '+JSON.stringify(x)}};
          }
          if(name==='hub_loop_events' && !/^[A-Z]{2,6}:.{1,80}$/.test(x.subject)) return {data:null,error:{code:'23514',message:'check '+x.subject}};
          t[name].push({id:t[name].length+1,at:iso(NOW),...structuredClone(x)});
        }
        return {data:null,error:null};
      }
      let rows=t[real];
      if(name==='hub_alert_rules_now') rows=rows.concat(OFF);
      if(VIEWS[name]) { const [,k,v]=VIEWS[name]; rows=rows.filter(r=>!rows.some(x=>x[k]===r[k] && Number(x[v])>Number(r[v]))); }
      rows=rows.filter(r=>tests.every(f=>f(r)));
      for(const [k,up] of [...sorts].reverse()) rows=[...rows].sort((a,b)=>(a[k]>b[k] ? 1 : a[k]<b[k] ? -1 : 0)*(up ? 1 : -1));
      rows=structuredClone(rows.slice(from,from+Math.min(top,1000)));
      return {data:one ? rows[0]??null : rows,error:null};
    };
    const val=(r,k)=>k.split(/->>?/).reduce((v,p)=>v==null ? v : v[p],r), big=v=>typeof v==='string' && /^\d{4}-\d\d-\d\d(T|$)/.test(v) ? Date.parse(v) : v;
    const cmp=(k,v,f)=>{ tests.push(r=>val(r,k)!=null && f(big(val(r,k)),big(v))); return q; };
    const q={select:()=>q,insert(x){adding=x;return q},update(){bad=true;return q},delete(){bad=true;return q},upsert(){bad=true;return q},abortSignal:()=>q,
      eq(k,v){tests.push(r=>String(val(r,k))===String(v));return q},neq(k,v){tests.push(r=>val(r,k)!=null && String(val(r,k))!==String(v));return q},
      in(k,l){tests.push(r=>l.some(x=>String(x)===String(val(r,k))));return q},is(k){tests.push(r=>val(r,k)==null);return q},
      gte:(k,v)=>cmp(k,v,(a,b)=>a>=b),gt:(k,v)=>cmp(k,v,(a,b)=>a>b),lte:(k,v)=>cmp(k,v,(a,b)=>a<=b),lt:(k,v)=>cmp(k,v,(a,b)=>a<b),
      like(k,v){const p=String(v).replace(/%$/,'');tests.push(r=>String(val(r,k)).startsWith(p));return q},not(k,op,v){const p=String(v).replace(/%/g,'');tests.push(r=>!String(val(r,k)).startsWith(p));return q},
      or(){return q},order(k,o){sorts.push([k,o?.ascending!==false]);return q},range(a,b){from=a;top=b-a+1;return q},limit(n){top=n;return q},maybeSingle(){one=true;return q},single(){one=true;return q},
      then(ok,no){return Promise.resolve().then(run).then(ok,no)}};
    return q;
  },rpc:async()=>({data:null,error:{message:'not here'}})};
  return db;
}
const jwk=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({format:'jwk'});
const ENV={HUB_PUSH_PRIVATE_KEY:jwk.d,HUB_PUSH_PUBLIC_KEY:WP.b64u(Buffer.concat([Buffer.from([4]),WP.fromB64u(jwk.x),WP.fromB64u(jwk.y)]))};
const phones=[]; WP.sendWebPush=async(sub,text)=>{ phones.push({to:sub.endpoint.split('/').pop(),...JSON.parse(text)}); return {ok:true,status:201}; };

// Boss owns the Hub, Rex is a super admin too. Dana, Sam and Lee open orders; Kim checks bills; Pat has the Egypt Treasury; Left has gone.
// The jobs, as Boss set them in Work assignments: bills to validate = Kim, Egypt invoices = Pat.
function hub(more={}) {
  const give=(id,...l)=>l.map(module_name=>({user_id:id,module_name,has_access:true}));
  const job=id=>({primary:id,backup:null}), tasks={bill_validate:job(KIM),invoice_bank:job(PAT)};
  return database({
    users:Object.keys(names).map(id=>({id,name:names[id],role:[BOSS,REX].includes(id) ? 'super_admin' : 'team',active:id!==GONE,created_at:'2026-01-01T00:00:00Z'})),
    module_permissions:[...[DANA,SAM,LEE].flatMap(id=>give(id,'accounting.view','orders.monitor')),...give(KIM,'accounting.view','bills.manage'),...give(PAT,'Treasury','Sales')],
    app_settings:[{key:'work_feed_assignments',value:{version:1,tasks}}],
    hub_owner:[{person_id:BOSS}],hub_push_subscriptions:Object.keys(names).map(id=>({id:'dev-'+names[id],user_id:id,endpoint:'https://push.example/'+names[id],p256dh:'x',auth:'y',active:true,device_label:'iPhone'})),
    hub_loop_events:[],hub_alert_marks:[],hub_alert_rules:[],hub_own_alerts:[],hub_chats:[],hub_chat_lines:[],
    work_order_facts_32:[],work_delivery_24:[],warehouse_reference_index_24:[],accounting_invoices:[],order_alerts:[],vendor_bills:[],vendor_bill_lines:[],expense_categories:[],company_categories:[],company_bill_links:[],wire_package_lines:[],recurring_bills:[],accounting_audit_log:[],hub_audit_log:[],
    tickets:[],ticket_comments:[],wire_packages:[],preload_invoice_asks_1:[],preload_invoice_drafts_27:[],invoices:[],treasury:[],egypt_bank_transactions:[],checks:[],...more});
}
let made=0; const id=()=>'10000000-0000-4000-8000-'+String(++made).padStart(12,'0');
const inv=(o={})=>({id:id(),order_number:'9'+String(made).padStart(3,'0'),customer_name:'Blue Buyer',customer_name_en:'',invoice_date:'2026-11-02',total_amount:1000,outstanding:1000,total_collected:0,created_at:iso(et('2026-12-01','10:00')),...o});
const bill=(o={})=>({id:id(),vendor_name:'Example Haulers',bill_number:'TEST '+(9000+made),bill_date:'2026-12-20',currency:'USD',total_amount:450.5,release_number:'1002-9001',created_at:iso(et('2026-12-22','15:00')),validation_status:'pending',record_status:'active',disputed:false,category:'freight',...o});
const rule=(db,kind,o={})=>db.t.hub_alert_rules.push({id:db.t.hub_alert_rules.length+1,kind,is_on:true,people:null,next_people:[],on_since:iso(et('2026-12-10','09:00')),next_since:(o.next_people||[]).length ? iso(et('2026-12-10','09:00')) : null,replaces:0,changed_by:BOSS,changed_at:iso(0),...o});
const fact=(db,order,name,date,clock,value)=>db.t.work_order_facts_32.push({id:db.t.work_order_facts_32.length+1,order_id:String(order),fact:name,seen_at:iso(et(date,clock)),value:String(value)});
const BOXES={when:'shipped',not:'boxes',hours:24,pass:2,words:'blue words'};
const alert=(db,r0,{on=true,people=[DANA,SAM],next=[LEE],since=et('2026-12-22','09:00')}={},key='own_boxes1')=>{ const r=O.checkOwnRule(r0); if(r.error) throw Error(r.error);
  db.t.hub_own_alerts.push({id:db.t.hub_own_alerts.length+1,alert:key,version:1,is_on:on,put_away:false,rule:r.rule,people,next_people:next,on_since:on ? iso(since) : null,next_since:on && next.length ? iso(since) : null,changed_by:BOSS,changed_at:iso(since)}); return key; };
// an order that shipped on a day, with so many boxes open; the Hub has known it since the 1st
const shipped=(db,order,date,n)=>{ for(const [f,v] of [['stage','preload'],['load',''],['left',''],['sip',''],['ship','']]) fact(db,order,f,'2026-12-01','09:00',v); fact(db,order,'load','2026-12-02','09:00','2026-12-03 08:00'); fact(db,order,'sip','2026-12-02','10:00',iso(et('2026-12-02','10:00'))); fact(db,order,'left','2026-12-02','10:00',iso(et('2026-12-02','10:00'))); fact(db,order,'ship',date,'10:00',iso(et(date,'10:00'))); fact(db,order,'shipday',date,'10:00',date); fact(db,order,'stage',date,'10:00','shipped'); fact(db,order,'orange',date,'10:05',n); };
const at=async(db,date,clock,mod=W)=>{ NOW=et(date,clock); phones.length=0; const out=await mod.watchAlerts(db,ENV,NOW,NOW); const lists=phones.filter(p=>/^\/\?list=/.test(p.url)); return {out,to:lists.map(p=>p.to).sort().join(),lists,single:phones.filter(p=>/^\/\?order=/.test(p.url))}; };
const rang=db=>db.t.hub_loop_events.filter(e=>e.kind==='rang');
const opened=(db,e)=>db.t.hub_loop_events.push({id:db.t.hub_loop_events.length+1,at:iso(NOW),kind:'opened',subject:e.subject,person_id:e.person_id,actor_id:e.person_id,data:{what:e.data.what}});
module.exports={hub};

async function run(sv=S,watch=W) {
  const bad=[], ok=(name,x,info)=>{ if(!x) bad.push(name+(info===undefined ? '' : ' '+JSON.stringify(info).slice(0,500))); };
  // ── his own alerts: three orders were late long before the alert was switched on
  let db=hub(), r; [101,102,103].forEach((o,i)=>shipped(db,o,'2026-12-1'+(4+i),2)); alert(db,BOXES);
  r=await at(db,'2026-12-23','13:40',watch); ok('late before the alert was switched on: one list the same day, to its people, no order alone',r.to==='Dana,Sam' && !r.single.length && r.out.own===1,r);
  ok('it says how many and which question, with the numbers, and none of his words',r.lists[0]?.title==='KTC Hub · 3 orders: the T&E or an orange box is still open' && r.lists[0]?.url==='/?list=own_boxes1' && !/blue/.test(JSON.stringify(r.lists)),r.lists[0]);
  r=await at(db,'2026-12-23','13:50',watch); ok('once that day',!r.lists.length,r);
  r=await at(db,'2026-12-24','07:50',watch); ok('not before 8 in the morning',!r.lists.length,r);
  rang(db).forEach(e=>opened(db,e));
  r=await at(db,'2026-12-24','08:05',watch); ok('opened and not done: it comes back the next morning',r.to==='Dana,Sam',r);
  fact(db,101,'orange','2026-12-24','11:00',0); fact(db,102,'orange','2026-12-24','11:00',0);
  r=await at(db,'2026-12-25','08:05',watch); ok('two are done: one is left on it',r.lists[0]?.title==='KTC Hub · 1 order: the T&E or an orange box is still open',r.lists[0]);
  r=await at(db,'2026-12-27','10:05',watch); ok('never on a Sunday',!r.lists.length,r);
  fact(db,103,'orange','2026-12-27','11:00',0); r=await at(db,'2026-12-28','08:05',watch); ok('all done: it stops',!r.lists.length,r);
  // a new one rings alone the first day, and joins the list the next day
  db=hub(); shipped(db,104,'2026-12-22',1); alert(db,BOXES,{since:et('2026-12-20','09:00')});
  r=await at(db,'2026-12-24','09:05',watch); ok('a new one rings alone, with no list beside it',r.single.length===2 && !r.lists.length,r);
  r=await at(db,'2026-12-24','09:15',watch); ok('and nothing more that day',!r.single.length && !r.lists.length,r);
  r=await at(db,'2026-12-25','08:05',watch); ok('still open the next morning: the list, not alone again (only the next person hears about the one nobody opened)',r.single.map(x=>x.to).join()==='Lee' && r.to==='Dana,Sam',r);
  // what the Hub does not know, it does not say
  db=hub(); shipped(db,105,'2026-12-14',2); alert(db,BOXES); db.look=et('2026-12-23','08:00'); r=await at(db,'2026-12-23','12:00',watch); ok('the last look at the orders is old: nothing goes out',!r.lists.length,r);
  delete db.look; r=await at(db,'2026-12-23','12:10',watch); ok('and it goes out after the next look',r.to==='Dana,Sam',r);
  r=await at(db,'2026-12-23','14:20',watch); ok('nobody opened it in his 2 hours: the next person gets the list',r.to==='Lee' && /Nobody opened this alert in 2 hours/.test(r.lists[0].body),r);
  db=hub(); shipped(db,106,'2026-12-14',2); alert(db,BOXES); await at(db,'2026-12-23','12:00',watch); fact(db,106,'orange','2026-12-23','13:00',0); r=await at(db,'2026-12-23','14:20',watch); ok('done meanwhile: not passed on',!r.lists.length,r);
  db=hub(); shipped(db,107,'2026-12-14',2); alert(db,BOXES,{on:false}); r=await at(db,'2026-12-23','12:00',watch); ok('an alert that is OFF has no list',!r.lists.length,r);
  db=hub(); alert(db,{when:'workday',hour:9,pass:2,words:'Send the list'},{since:et('2026-12-20','09:00')}); await at(db,'2026-12-23','09:05',watch); r=await at(db,'2026-12-23','10:05',watch); ok('a reminder has no list',!r.lists.length,r);

  // ── Egypt invoices
  const linked=inv(), bank=inv(), mirror=inv({order_number:'9777'}), note=inv({order_number:'9778'}), paid=inv({outstanding:0}), today=inv({created_at:iso(et('2026-12-23','07:30'))}), old=inv({order_number:'9100',invoice_date:'2019-04-01'}), undone=inv({order_number:'9779'}), ck=inv({order_number:'9780'}), ck2=inv({order_number:'9781'});
  const egypt=(o={})=>hub({invoices:[linked,bank,mirror,note,paid,today,old,undone,ck,ck2],treasury:[{id:1,linked_invoice_id:linked.id,dedup_sibling_id:null,description:'x'},{id:2,linked_invoice_id:mirror.id,dedup_sibling_id:id(),description:'x'},{id:3,linked_invoice_id:note.id,dedup_sibling_id:null,description:'x [bank confirmation 12]'}],
    egypt_bank_transactions:[{id:1,matched_invoice_id:bank.id,deleted_at:null},{id:2,matched_invoice_id:undone.id,deleted_at:iso(0)}],checks:[{id:1,invoice_id:ck.id,status:'pending'},{id:2,invoice_id:ck2.id,status:'bounced'}],...o});
  db=egypt(); r=await at(db,'2026-12-23','08:05',watch); ok('Egypt: at 8 to the person who has the job, nobody else',r.to==='Pat' && r.out.open===1,r);
  ok('how many, in English and Arabic, and no customer, number or amount',r.lists[0]?.title==='KTC Hub · 6 Egypt invoices with no transaction attached' && /[؀-ۿ]/.test(r.lists[0].body) && !/Blue|97\d\d|1000/.test(JSON.stringify({t:r.lists[0].title,b:r.lists[0].body})),r.lists[0]);
  r=await at(db,'2026-12-23','08:15',watch); ok('once a day',!r.lists.length,r);
  r=await at(db,'2026-12-24','08:05',watch); ok('and again the next day',r.to==='Pat',r);
  r=await at(db,'2026-12-27','08:05',watch); ok('also on a Sunday',r.to==='Pat',r);
  db=egypt(); r=await at(db,'2026-12-23','12:05',watch); ok('not after noon',!r.lists.length,r); r=await at(db,'2026-12-24','07:55',watch); ok('not before 8',!r.lists.length,r);
  db=egypt(); db.broken=['treasury']; r=await at(db,'2026-12-23','08:05',watch); ok('the treasury cannot be read: nothing goes out',!r.lists.length && !db.t.hub_alert_marks.some(m=>/^list:egypt/.test(m.mark)),r); db.broken=[]; r=await at(db,'2026-12-23','08:15',watch); ok('and it goes out ten minutes later',r.to==='Pat',r);
  db=egypt(); db.broken=['app_settings']; r=await at(db,'2026-12-23','08:05',watch); ok('who has the job cannot be read: nothing goes out',!r.lists.length,r);
  db=egypt({app_settings:[{key:'work_feed_assignments',value:{version:1,tasks:{invoice_bank:{primary:DANA,backup:null}}}}]}); r=await at(db,'2026-12-23','08:05',watch); ok('the person who has the job cannot open the Egypt Treasury: they do not get it',!r.lists.length,r);
  db=egypt(); rule(db,'egypt_invoices',{is_on:false}); r=await at(db,'2026-12-23','08:05',watch); ok('switched OFF: nothing',!r.lists.length,r);
  db=egypt(); rule(db,'egypt_invoices',{people:[REX,DANA]}); r=await at(db,'2026-12-23','08:05',watch); ok('names chosen on Alerts & messages: they get it instead, and never somebody without the Treasury',r.to==='Rex',r);
  db=egypt(); rule(db,'egypt_invoices',{next_people:[REX]}); await at(db,'2026-12-23','08:05',watch); r=await at(db,'2026-12-23','10:15',watch); ok('a next person was chosen: they get it after 2 hours',r.to==='Rex',r);
  db=hub({invoices:[linked],treasury:[{id:1,linked_invoice_id:linked.id,dedup_sibling_id:null,description:null}]}); r=await at(db,'2026-12-23','08:05',watch); ok('every invoice has a transaction: nothing goes out',!r.lists.length,r);
  const many=Array.from({length:1207},(x,i)=>inv({order_number:String(20000+i)})); db=hub({invoices:many}); r=await at(db,'2026-12-23','08:05',watch); ok('more than one page of invoices: all are counted',/ 1207 Egypt/.test(r.lists[0]?.title||''),r.lists[0]);

  // ── new bills. Wednesday the 23rd: the bills of Tuesday
  const b1=bill(), b2=bill({created_at:iso(et('2026-12-22','00:10'))}), late=bill({created_at:iso(et('2026-12-22','23:50'))}), done=bill({validation_status:'validated'}), quarrel=bill({disputed:true}), before=bill({created_at:iso(et('2026-12-21','23:50'))}), now=bill({created_at:iso(et('2026-12-23','00:10'))}), void1=bill({record_status:'void'}), pay=bill({vendor_name:'Payroll office',category:'payroll'}), none=bill({validation_status:null});
  const bills=(o={})=>hub({vendor_bills:[b1,b2,late,done,quarrel,before,now,void1,pay,none],...o});
  db=bills(); r=await at(db,'2026-12-23','08:05',watch); ok('new bills: at 8 to the person who has the job',r.to==='Kim',r);
  ok('only the bills of the day before that wait for a check; no vendor, number or amount',r.lists[0]?.title==='KTC Hub · 4 new bills not validated yet' && r.lists[0]?.body==='Entered Tue, Dec 22. Open the list to validate them.' && !/Example|TEST|450/.test(JSON.stringify([r.lists[0].title,r.lists[0].body])),r.lists[0]);
  r=await at(db,'2026-12-24','08:05',watch); ok('the next day only the bill of that day: each bill comes once',r.lists[0]?.title==='KTC Hub · 1 new bill not validated yet',r.lists[0]);
  r=await at(db,'2026-12-25','08:05',watch); ok('no new bill: no alert',!r.lists.length,r);
  db=hub({vendor_bills:[bill({created_at:iso(et('2026-12-26','11:00'))}),bill({created_at:iso(et('2026-12-27','11:00'))}),bill({created_at:iso(et('2026-12-25','11:00'))})]});
  r=await at(db,'2026-12-27','08:05',watch); ok('not on a Sunday',!r.lists.length,r); r=await at(db,'2026-12-28','08:05',watch); ok('Monday has Saturday and Sunday',/ 2 new bills/.test(r.lists[0]?.title||'') && /Sat, Dec 26 and Sun, Dec 27/.test(r.lists[0].body),r.lists[0]);
  db=bills(); db.broken=['expense_categories']; r=await at(db,'2026-12-23','08:05',watch); ok('payroll cannot be told apart: nothing goes out',!r.lists.length,r);
  db=bills({invoices:[inv()]}); r=await at(db,'2026-12-23','08:05',watch); ok('both on one morning: two alerts, never US and Egypt together',r.lists.length===2 && r.to==='Kim,Pat' && r.out.open===2,r);
  ok('nothing was changed anywhere',!db.wrong.length,db.wrong);

  // ── what the box says, and who may read it
  const ctx=async(d,who)=>SP.loadUserPermissions(d,who), list=async(d,who,name,date='2026-12-23',clock='09:00')=>{ NOW=et(date,clock); return sv.openListFor(d,await ctx(d,who),name,NOW); };
  db=egypt(); r=await list(db,PAT,'egypt'); ok('Egypt: newest first, by year, each opens its invoice',r.ok && r.rows.length===6 && r.rows.at(-1).no==='9100' && r.rows.at(-1).group==='2019' && r.rows[0].group==='2026' && r.rows.every(x=>x.kind==='invoice' && x.open===x.id && x.amount==='1,000.00 EGP'),r);
  ok('a check on file is said, a bounced one is not',/a check is on file/.test(r.rows.find(x=>x.no==='9780')?.note||'') && !/check/.test(r.rows.find(x=>x.no==='9781')?.note||'x check'),r.rows);
  ok('only the Egypt Treasury switch opens it: not Kim, not Dana; a super admin may',(await list(db,KIM,'egypt')).why==='not_yours' && (await list(db,DANA,'egypt')).why==='not_yours' && (await list(db,REX,'egypt')).ok);
  db=bills(); r=await list(db,KIM,'bills'); ok('bills: vendor, number, release, amount, each opens its bill',r.ok && r.rows.length===4 && r.rows[0].what==='Example Haulers' && /^TEST /.test(r.rows[0].no) && r.rows[0].amount==='450.50 USD' && /Release 1002-9001/.test(r.rows[0].note) && r.rows.every(x=>x.kind==='bill' && x.open===x.id) && r.under==='Entered Tue, Dec 22',r);
  ok('not for somebody who may not check bills',(await list(db,PAT,'bills')).why==='not_yours' && (await list(db,DANA,'bills')).why==='not_yours');
  db=hub(); [101,102].forEach((o,i)=>shipped(db,o,'2026-12-1'+(4+i),2)); alert(db,BOXES); r=await list(db,DANA,'own_boxes1'); ok('orders: the oldest first, how late, the question for the top of the order page',r.ok && r.rows.length===2 && r.rows[0].open==='101' && r.rows[0].kind==='order' && /2 boxes still open/.test(r.rows[0].note) && r.rows[0].point==='boxes' && !!r.rows[0].why && r.rows[0].what==='Shipped Mon, Dec 14' && r.rows[0].mark==='8 days late' && !/blue/.test(JSON.stringify(r)),r);
  ok('not for somebody who cannot open orders; a list that is not there; no look at all',(await list(db,PAT,'own_boxes1')).why==='not_yours' && (await list(db,DANA,'own_nobody1')).why==='gone' && (await list(db,DANA,'moon')).why==='bad');
  db.look=false; ok('the Hub never looked at the orders: not known, never "nothing is open"',(await list(db,DANA,'own_boxes1')).why==='read');
  return bad;
}
// Each break: what it is, the file, the right text, the wrong text.
const BREAKS=[
  ['the list ignores what was late before','own-alerts-server',"!marks.has(openMark(a.alert,today)) && items.some(i=>!news.has(ownMark(a.alert,a.rule,i)))","false"],
  ['the list comes beside a new one','own-alerts-server',"items.some(i=>!news.has(ownMark(a.alert,a.rule,i)))","true"],
  ['the list comes only once ever','own-alerts-server',"!marks.has(openMark(a.alert,today)) &&","!marks.size &&"],
  ['a finished list is passed on','own-alerts-server',"subject.endsWith(':list') ? lists.has(subject)","subject.endsWith(':list') ? true"],
  ['a list is never passed on','own-alerts-server',"subject.endsWith(':list') ? lists.has(subject)","subject.endsWith(':list') ? false && lists.has(subject)"],
  ['old looks count','own-alerts-server',"on.filter(a=>fresh(a.rule,facts,now)).map(a=>({a","on.map(a=>({a"],
  ['copies in the treasury count as a transaction','open-lists',"!!t && !t.dedup_sibling_id &&","!!t &&"],
  ['bank notes count as a transaction','open-lists',"&& String(t.description || '').indexOf('[bank confirmation') < 0",""],
  ['invoices with nothing open are on it','open-lists',"if (!(open > 0.5)) { return false; }","if (false) { return false; }"],
  ['invoices of today are on it','open-lists',"return !v.created_at || etDay(v.created_at) < today;","return true;"],
  ['bank lines do not count','open-lists-server',"if (!b.deleted_at) { attached[b.matched_invoice_id] = true; }",""],
  ['a bank line that was taken out counts','open-lists-server',"if (!b.deleted_at) {","if (true) {"],
  ['only the first page is read','open-lists-server',"if (r.data.length < PAGE) { return out; }","return out;"],
  ['no Treasury switch needed to read it','open-lists-server',"if (!canGet('egypt', ctx)) { return no('not_yours'); }",""],
  ['no bills right needed to read it','open-lists-server',"if (!canGet('bills', ctx)) { return no('not_yours'); }",""],
  ['no orders right needed to read it','own-alerts-server',"if(!may(a.rule)) return {ok:false,why:'not_yours'};",""],
  ['no look means nothing is open','own-alerts-server',"  if(facts.lost.has(group) || (group==='order' && facts.look===null)) return {ok:false,why:'read'};",""],
  ['disputed bills are on it','open-lists',"|| b.disputed === true",""],
  ['payroll is on it','open-lists',"|| !payroll || payroll[b.id]",""],
  ['older bills come again','open-lists',"return day >= d.from && day <= d.to;","return day <= d.to;"],
  ['Monday forgets Saturday','open-lists',"isSunday(y) ? addDays(y, -1) : y","y"],
  ['new bills on Sunday','open-lists-server',"&& !(k === 'bills_new' && isSunday(today))",""],
  ['it rings after noon','open-lists-server',"|| hour >= MORNING_TO_HOUR",""],
  ['it rings to people without the right','open-lists-server',"base.filter(function (id) { return may[id] === true; })","base"],
  ['it rings when who has the job is not known','open-lists-server',"if (!jobs && !rule.people) { return null; }","if (!jobs) { jobs = { invoice_bank: rule.people || '"+PAT+"' }; }"],
  ['the job does not matter: everybody with the right','open-lists-server',"var base = jobs && jobs[row.job] ? [jobs[row.job]] : [];","var base = ['"+REX+"','"+PAT+"','"+KIM+"'];"],
];
// the same files with one thing wrong in them
const FILES=['open-lists','own-alerts-server','open-lists-server','alert-watch-server'];
function wrong(change) {
  const mods={}, load=name=>{
    if(mods[name]) return mods[name].exports;
    let code=rd('src/lib/'+name+'.js');
    for(const [a,b] of change[name]||[]) { if(code.split(a).length!==2) throw Error('break not found once in '+name+'.js: '+a); code=code.replace(a,()=>b); }
    const m=mods[name]=new Module(name), file=path.join(ROOT,'src/lib/'+name+'.js'); m.filename=file; m.paths=Module._nodeModulePaths(path.dirname(file));
    m.require=x=>{ const n=x.replace(/^\.\//,''); return FILES.includes(n) ? load(n) : require(x.startsWith('.') ? path.join(path.dirname(file),x) : x); };
    m._compile(require('sucrase').transform(code,{transforms:['imports','jsx']}).code,file+'.wrong.js'); return m.exports;
  };
  return [load('open-lists-server'),load('alert-watch-server')];
}

(async()=>{
  // 1 · the words and the links
  same('the links',[L.openLink('/?list=egypt'),L.openLink('/?list=bills'),L.openLink('/?list=own_boxes1'),L.openLink('/?list=own_'),L.openLink('/?list=other'),L.openLink('/?list=egypt&x=1'),L.openLink('https://x.example/?list=egypt')],['egypt','bills','own_boxes1','','','','']);
  same('a tapped alert opens it',[P.alertOpens('/?list=egypt'),P.alertOpens('/?list=own_boxes1'),P.alertOpens('/?list=moon')],['/?list=egypt','/?list=own_boxes1','']);
  same('the history: one entry for each list',[['egypt_invoices','egypt'],['bills_new','bills'],['own_boxes1','own_boxes1']].map(([k,l])=>P.alertSubject(L.openPush(k,l,3,{not:'boxes',group:'order'}))),['DAILY:egypt','DAILY:bills','OWN:own_boxes1:list']);
  const push=L.openPush('own_boxes1','own_boxes1',19,{not:'boxes',group:'order',numbers:[]}); check('the box knows which question it is about',AP.alertPoint({subject:'OWN:own_boxes1:list',title:push.title})==='boxes' && /^KTC Hub · 19 orders: /.test(push.title),push);
  check('up to three numbers on the phone, never a part of them',/^#1, #2\. /.test(L.openPush('own_boxes1','own_boxes1',2,{not:'boxes',group:'order',numbers:['#1','#2']}).body) && !/#1/.test(L.openPush('own_boxes1','own_boxes1',3,{not:'boxes',group:'order',numbers:['#1','#2']}).body));
  same('the mark of a day',L.openMark('own_boxes1','2026-12-23'),'list:own_boxes1:2026-12-23');
  same('Tuesday to Saturday: the day before; Monday: Saturday and Sunday',[L.billDays('2026-12-23'),L.billDays('2026-12-28')],[{from:'2026-12-22',to:'2026-12-22'},{from:'2026-12-26',to:'2026-12-27'}]);
  const rows=A.ALERT_ROWS.filter(x=>x.job); same('two rows on Alerts & messages, ON from the start, with the job they follow',rows.map(x=>[x.kind,x.starts,x.mode,x.needs,x.job].join(' ')),['bills_new true list bills bill_validate','egypt_invoices true list egypt invoice_bank']);
  check('each with its words, also in Arabic, and a name in All messages',rows.every(x=>x.name && x.note && x.short && /[؀-ۿ]/.test(x.ar) && rd('src/lib/all-messages.js').includes(x.kind+':') && /^[a-z][a-z0-9_]{2,39}$/.test(x.kind)));

  // 2 to 4 · on the real files
  const bad=await run(); check('the real files pass every step',!bad.length,bad); bad.forEach(b=>console.log('     · '+b));
  // the owner's screen says who gets it now
  let v=await AS.rulesView(hub()); const rowOf=(view,k)=>view.rows.find(x=>x.kind===k);
  same('the screen shows the person who has the job',[rowOf(v,'bills_new').today,rowOf(v,'egypt_invoices').today,rowOf(v,'egypt_invoices').warn||null],[[KIM],[PAT],null]);
  same('who can be picked for Egypt: the Treasury switch, and the super admins',[...rowOf(v,'egypt_invoices').may].sort(),[BOSS,PAT,REX].sort());
  v=await AS.rulesView(hub({app_settings:[]})); check('nobody has the job: the row says that nobody gets it',rowOf(v,'egypt_invoices').warn==='no_job' && !rowOf(v,'egypt_invoices').today.length,rowOf(v,'egypt_invoices'));

  // 5 · the box
  const React=global.React=require('react'), RDS=require('react-dom/server'), OL=require('../src/components/OpenLists'), h=React.createElement, draw=(p)=>RDS.renderToStaticMarkup(h(OL.OpenListCard,{list:'bills',ready:true,seen:{},onOpen(){},onDone(){},onLater(){},onClose(){},onAgain(){},...p}));
  const line=(o={})=>({id:'x1',kind:'bill',open:'x1',no:'TEST 9001',what:'Example Haulers',note:'Release 1002-9001',amount:'450.50 USD',group:'',mark:'Not validated',...o}), data={ok:true,list:'bills',today:'2026-12-23',title:'2 new bills not validated yet',under:'Entered Tue, Dec 22',rows:[line(),line({id:'x2',open:'x2',no:'TEST 9002'})]};
  let c=draw({pop:true,data,count:3}); check('the box: title, every line with OPEN, Close for today and Remind me; how many wait behind it',/2 new bills not validated yet/.test(c) && (c.match(/data-ol="open"/g)||[]).length===2 && /450\.50 USD/.test(c) && /data-ol="done"/.test(c) && /data-ol="later"/.test(c) && /1 OF 3/.test(c) && /[؀-ۿ]/.test(c));
  c=draw({pop:true,data:{...data,rows:[line()]}}); check('one record: the big button opens it',/data-ol="main"/.test(c) && /Open the bill/.test(c));
  c=draw({data,seen:{'bills|x1':true}}); check('opened by the person: Close; the one they looked at is marked',/data-ol="close"/.test(c) && !/data-ol="later"/.test(c) && (c.match(/You looked at it/g)||[]).length===1);
  c=draw({data:{...data,rows:[]}}); check('nothing left: it says so',/Nothing is open here any more/.test(c)); c=draw({error:'The list could not be read right now. Try again.'}); check('an error is said, with TRY AGAIN, never an empty list',/TRY AGAIN/.test(c) && !/Nothing is open/.test(c));
  c=draw({list:'egypt',data:{ok:true,title:'2 Egypt invoices with no transaction attached',rows:[line({kind:'invoice',group:'2026'}),line({id:'x3',kind:'invoice',group:'2025'})]}}); check('Egypt stands by year',/2026 · 1/.test(c) && /2025 · 1/.test(c));
  const page=rd('src/app/page.jsx'), pa=rd('src/components/PhoneAlerts.jsx');
  check('the pop-up shows the list itself; one list at a time',/list \? <OpenListPop key=\{a\.id\}/.test(pa) && /openLists\.busy\) \{ due = due\.filter/.test(pa) && /openLists=\{openLists\} \/>/.test(page));
  check('a tap that opened the Hub is kept through the sign-in',/m2 = \['', 'list', ol\]/.test(pa) && /openLinkOf\(ol\)\); \} catch/.test(page) && /boxThenOpen\(openLinkOf\(m\)\)/.test(page));
  check('OPEN goes to that record alone, and Back brings the list again',/openBillHere\(row\.open, back\)/.test(page) && /openRecordAlert\('order', row\.open, back\)/.test(page) && /setSelectedInvoice\(inv\); goInto\('invoice ' \+ inv\.id, 'sales'\);\n    \} else if \(row\.kind === 'bill'\)/.test(page) && (page.match(/setOpenListBox\(\{ list: r0\.openList, n: Date\.now\(\) \}\); return; \}/g)||[]).length===2 && /'← Back to the list'/.test(page));
  check('the top of the order page says what is open',/hereBecause\('\/\?order=' \+ row\.open/.test(page));
  const route=rd('src/app/api/open-lists/route.js'); check('the route: the sign-in first, the person from it, and it changes nothing',route.indexOf('requireSignedIn(req)')<route.indexOf('openListFor(who.db') && !/body\.(user|person)/.test(route) && !/\.(insert|update|delete|upsert|rpc)\(/.test(route+rd('src/lib/open-lists-server.js')) && /private, no-store/.test(route));
  const own=rd('src/components/OwnAlerts.jsx'); check('his screen tells the truth: the late ones come in one list until they are done',/What is still open comes back in one list every morning until it is done/.test(own) && !/These are not sent/.test(own) && !/only new ones/.test(own));

  // 6 · deliberate breaks, a few at a time
  const jobs=[...BREAKS];
  for(const [name,file,a,b] of jobs) { let found; try { found=await run(...wrong({[file]:[[a,b]]})); } catch(error) { found=/break not found/.test(error.message) ? [] : ['stopped: '+error.message]; if(!found.length) console.log('     · '+error.message); } check('caught: '+name,found.length>0); }
  const clean=await run(...wrong({})); check('and the unbroken copy passes, so the breaks are what was caught',!clean.length,clean);
  finished=true; process.exitCode=fail ? 1 : 0; console.log((fail ? '✗ ' : '✓ ')+pass+' passed, '+fail+' failed');
})().catch(e=>{ console.log('STOPPED:',e); process.exitCode=1; });

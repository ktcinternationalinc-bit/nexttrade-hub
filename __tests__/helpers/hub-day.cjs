// v55.83-AMQ — a pretend Hub for the tests of the 10-minute job: a database that only reads and adds, seven invented people with their rights and jobs, and
// phones that write down what rang. The same people as in test-open-lists.js. Used by test-my-morning.cjs.
const crypto=require('node:crypto');
require('sucrase/register');
const O=require('../../src/lib/own-alerts'), WP=require('../../src/lib/web-push-lite');
const uid=c=>c.repeat(8)+'-'+c.repeat(4)+'-4'+c.repeat(3)+'-8'+c.repeat(3)+'-'+c.repeat(12);
const [BOSS,DANA,SAM,LEE,KIM,REX,PAT,GONE]=['f','a','b','c','d','e','1','9'].map(uid);
const names={[BOSS]:'Boss',[DANA]:'Dana',[SAM]:'Sam',[LEE]:'Lee',[KIM]:'Kim',[REX]:'Rex',[PAT]:'Pat',[GONE]:'Left'};
const HOUR=3600000, et=(date,clock)=>Date.parse(date+'T'+clock+':00-05:00'), iso=ms=>new Date(ms).toISOString();
let NOW=et('2026-12-23','08:05'); Date.now=()=>NOW;   // a Wednesday
const etDay=i=>new Date(Date.parse(i)-5*HOUR).toISOString().slice(0,10);

// ── a pretend database: add and read only, at most 1,000 lines an answer
const VIEWS={hub_alert_rules_now:['hub_alert_rules','kind','id'],hub_own_alerts_now:['hub_own_alerts','alert','version']};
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
      contains(k,l){tests.push(r=>[].concat(l).every(x=>(val(r,k)||[]).includes(x)));return q},in(k,l){tests.push(r=>l.some(x=>String(x)===String(val(r,k))));return q},is(k){tests.push(r=>val(r,k)==null);return q},
      gte:(k,v)=>cmp(k,v,(a,b)=>a>=b),gt:(k,v)=>cmp(k,v,(a,b)=>a>b),lte:(k,v)=>cmp(k,v,(a,b)=>a<=b),lt:(k,v)=>cmp(k,v,(a,b)=>a<b),
      like(k,v){const p=String(v).replace(/%$/,'');tests.push(r=>String(val(r,k)).startsWith(p));return q},not(k,op,v){ if(op==='is') { tests.push(r=>val(r,k)!=null); return q; } const p=String(v).replace(/%/g,'');tests.push(r=>!String(val(r,k)).startsWith(p));return q},
      or(text){ if(/^and\(chat_id/.test(text)) { const g=String(text).split('),and(').map(x=>{ const m=/chat_id\.eq\.([0-9a-f-]+),id\.gt\.(\d+)/.exec(x); return {c:m[1],n:Number(m[2])}; }); tests.push(r=>g.some(x=>r.chat_id===x.c && r.id>x.n)); return q; } const parts=String(text).split(',').map(p=>{ const m=/^([a-z_]+)\.(like|is|neq|eq)\.(.*)$/.exec(p); return m && {k:m[1],op:m[2],v:m[3]}; }); if(parts.every(Boolean)) tests.push(r=>parts.some(p=>p.op==='like' ? String(r[p.k]).startsWith(p.v.replace(/%$/,'')) : p.op==='is' ? r[p.k]==null : p.op==='neq' ? r[p.k]!=null && String(r[p.k])!==p.v : String(r[p.k])===p.v)); return q; },order(k,o){sorts.push([k,o?.ascending!==false]);return q},range(a,b){from=a;top=b-a+1;return q},limit(n){top=n;return q},maybeSingle(){one=true;return q},single(){one=true;return q},
      then(ok,no){return Promise.resolve().then(run).then(ok,no)}};
    return q;
  },rpc:async name=>name==='hub_messages_version' ? {data:3,error:null} : name==='hub_agreements_for_me' ? {data:[],error:null} : {data:null,error:{message:'not here'}}};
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
    hub_loop_events:[],hub_alert_marks:[],hub_alert_rules:[],hub_own_alerts:[],hub_chats:[],hub_chat_lines:[],hub_chat_members:[],hub_agreements:[],hub_agreement_answers:[],calendar_events:[],
    work_order_facts_32:[],work_delivery_24:[],warehouse_reference_index_24:[],accounting_invoices:[],order_alerts:[],vendor_bills:[],vendor_bill_lines:[],expense_categories:[],company_categories:[],company_bill_links:[],wire_package_lines:[],recurring_bills:[],accounting_audit_log:[],hub_audit_log:[],accounting_invoice_settlements:[],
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
const at=async(db,date,clock,mod)=>{ NOW=et(date,clock); phones.length=0; const out=await mod.watchAlerts(db,ENV,NOW,NOW); return {out,rung:phones.slice()}; };
const rang=db=>db.t.hub_loop_events.filter(e=>e.kind==='rang');
const opened=(db,e)=>db.t.hub_loop_events.push({id:db.t.hub_loop_events.length+1,at:iso(NOW),kind:'opened',subject:e.subject,person_id:e.person_id,actor_id:e.person_id,data:{what:e.data.what}});
module.exports={hub,at,rule,alert,fact,shipped,bill,inv,opened,rang,phones,names,id,et,iso,HOUR,BOSS,DANA,SAM,LEE,KIM,REX,PAT,GONE,setNow:ms=>{ NOW=ms; }};

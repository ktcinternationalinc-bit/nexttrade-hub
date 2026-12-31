// An invented company for the attendance screen: its database in memory, and the real /api/session-activity, /api/grades and /api/my-work in front of it.
// Everybody and every number here is made up.
const Module=require('node:module'), {readFileSync}=require('node:fs');
require('sucrase/register');
const H=3600000, M=60000, DAY=24*H, iso=ms=>new Date(ms).toISOString();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const who={OLGA:id(1),SAM:id(2),MIA:id(3),ADA:id(4),BEN:id(5),CAL:id(6),IVY:id(7),ART:id(8),ROB:id(9),NED:id(10)};
const NOW=Date.parse('2026-12-30T18:00:00Z');                                // Wednesday, 1 PM in New York, 8 PM in Egypt
const cairo=(d,h)=>Date.parse(d+'T00:00:00Z')+(h-2)*H, ny=ms=>iso(ms-5*H).slice(0,10), midnight=d=>Date.parse(d+'T05:00:00Z');
const dates=(from,to)=>{ const out=[]; for(let t=Date.parse(from+'T12:00:00Z');iso(t).slice(0,10)<=to;t+=DAY) out.push(iso(t).slice(0,10)); return out; }, sunday=d=>!new Date(d+'T12:00:00Z').getUTCDay();

function company({now=NOW,settings={}}={}) {
  const users=[['OLGA','Olga Owner','super_admin'],['SAM','Sam Second','super_admin'],['MIA','Mia Manager','admin'],['ADA','Ada Reed','user','MIA'],['BEN','Ben Cole','user','MIA'],['CAL','Cal Stone','user'],['IVY','Ivy Long','user','SAM'],['ART','Art Count','accountant'],['ROB','Rob Lead','user'],['NED','Ned Park','user','ROB']]
    .map(([k,name,role,boss])=>({id:who[k],name,role,email:k.toLowerCase()+'@example.test',active:true,created_at:'2026-01-05T12:00:00Z',reports_to:boss ? who[boss] : null}));
  const log=[], old=[], meetings=[], today=ny(now);
  // A sign-in from h (Egypt) for so many hours, idle = [[after so many hours, for so many minutes]]. auto = the Hub signed out after 45 idle minutes.
  const put=(k,d,h,long,idle=[],{auto=false,source='hub'}={})=>{
    const a=cairo(d,h), b=a+long*H, done=b<=now, end=done ? b : now;
    if(a>=now) return;
    const list=idle.map(([after,min])=>[a+after*H,a+after*H+min*M]).filter(([i])=>i<end).map(([i,r])=>({idle_at:iso(i),returned_at:r<end ? iso(r) : null}));
    if(auto && done) list.push({idle_at:iso(b-45*M),returned_at:null});
    log.push({user_id:who[k],source,login_at:iso(a),logout_at:done ? iso(b) : null,logout_reason:done ? auto ? 'auto_timeout' : 'user' : null,idle_periods:list});
  };
  for(const d of dates('2026-12-15',today)) if(!sunday(d)) {
    const n=+d.slice(8);
    if(n!==26) { put('ADA',d,15,4.5,[[1.5,20],[3,25]]); put('ADA',d,20,3.75,[[1,30]]); }
    if(n!==22) put('MIA',d,n%3 ? 14.5 : 16.25,n===17 ? 12 : 9.5,[[2,50],[4.5,70],[8,30]],{auto:n%4===0});
    if([16,18,23,29].includes(n)) put('BEN',d,n===23 ? 21 : 13,n===18 ? 1.5 : 3,[[.5,35]]);
    if(n!==19 && n!==25) { put('CAL',d,n%2 ? 15 : 15.5,10,[[.7,140],[4,150],[7,120]],{auto:true}); put('CAL',d,17.5,1,[],{source:'warehouse'}); }
    if([16,18,19,23,28].includes(n)) put('IVY',d,18,n===28 ? 3 : 5.25,[[2,40]]);
    if(n!==24) put('NED',d,15,8,[[3,90]]);
    if(n>27) put('SAM',d,16,1);
  }
  old.push({id:1,user_id:who.ADA,date:'2026-12-14',login_at:iso(cairo('2026-12-14',15)),logout_at:iso(cairo('2026-12-14',23)),logout_reason:'user'},{id:2,user_id:who.MIA,date:'2026-12-11',login_at:iso(cairo('2026-12-11',15)),logout_at:iso(cairo('2026-12-11',22)),logout_reason:'user'});
  const vacation={[who.MIA]:{'2026-12-22':true}};
  // What the database works out from the sign-ins, cut at midnight in New York.
  const pieces=(s,d)=>{ const a=Math.max(Date.parse(s.login_at),midnight(d)), b=Math.min(s.logout_at ? Date.parse(s.logout_at) : now,midnight(d)+DAY); return b>a ? [a,b] : null; };
  const idles=(s,d)=>s.idle_periods.map(p=>[Date.parse(p.idle_at),p.returned_at ? Date.parse(p.returned_at) : s.logout_at ? Date.parse(s.logout_at) : now,!!p.returned_at]).map(([a,b,r])=>[Math.max(a,midnight(d)),Math.min(b,midnight(d)+DAY),r]).filter(([a,b])=>b>a);
  const cover=(list)=>{ let n=0,at=0; for(const [a,b] of [...list].sort((x,y)=>x[0]-y[0])) { if(b>at) { n+=b-Math.max(a,at); at=b; } } return n; };
  const working=(s,d)=>{ const p=pieces(s,d), out=[]; if(!p) return out; let at=p[0]; for(const [a,b] of idles(s,d)) { if(a>at) out.push([at,a]); at=Math.max(at,b); } if(p[1]>at) out.push([at,p[1]]); return out; };
  const dayOf=(u,d)=>{ const l=log.filter(s=>s.user_id===u.id && pieces(s,d)); if(!l.length) return null; const logged=cover(l.map(s=>pieces(s,d)))/1000, active=cover(l.flatMap(s=>working(s,d)))/1000;
    return {date:d,logged,active,idle:logged-active,sessions:l.length,timeouts:l.filter(s=>s.logout_reason==='auto_timeout' && ny(Date.parse(s.logout_at))===d).length,overtime_active:0}; };
  const summary=()=>users.map(u=>({id:u.id,name:u.name,since:'2026-01-05',calendar:{vacation:vacation[u.id]||{}},
    days:[...old.filter(s=>s.user_id===u.id).map(s=>({date:s.date,logged:(Date.parse(s.logout_at)-Date.parse(s.login_at))/1000,active:null,idle:null,sessions:1,timeouts:0})),...dates('2026-12-15',today).map(d=>dayOf(u,d)).filter(Boolean)]}));
  const T={users,hub_owner:[{person_id:who.OLGA}],work_grade5_settings:[{version:1,settings:{show:'owner',manager:who.MIA,managed:[who.ADA,who.BEN,who.CAL],team:[who.ADA,who.BEN,who.CAL,who.IVY],seven:[who.IVY],...settings},changed_by:who.OLGA,created_at:'2026-12-28T00:00:00Z'}],
    work_difficulty_versions:[{id:1,version:1,effective:'2026-12-14',owners:{bill_validated:who.ADA,crm_update:who.BEN,wire_signoff_2:who.MIA,order_status:who.CAL,quote_entered:who.CAL,egypt_treasury:who.IVY},co_owners:{},ratings:{},created_at:'2026-12-14T00:00:00Z'}],
    module_permissions:[who.MIA,who.ROB].map(user_id=>({user_id,module_name:'Admin',has_access:true})),user_sessions:old,
    vendor_bills:Array.from({length:14},(_,i)=>({id:'b'+i+'000000',bill_number:'N-'+i,vendor_name:'Oak Freight',bill_date:'2026-12-14',created_at:iso(cairo('2026-12-'+(14+i),17)),validated_at:i<9 ? iso(cairo('2026-12-'+(15+i),18)) : null,validation_status:i<9 ? 'validated' : 'pending',disputed:false,total_amount:100+i,record_status:'active'})),
    customers:[{id:'c1',name:'Elm Boats',restricted:false}],follow_ups:[{id:'f1',due_date:'2026-12-18',assigned_to:who.BEN,customer_id:'c1',completed:false,completed_at:null,created_at:'2026-12-10T00:00:00Z'}],
    calendar_events:[{id:'e1',title:'Visit to Elm Boats',event_type:'visit',event_date:'2026-12-23',event_time:'16:00:00',end_time:'18:00:00',time_zone:'Africa/Cairo',created_by:who.BEN,assigned_to:who.BEN,attendees:[who.BEN],declined_by:[],created_at:iso(cairo('2026-12-22',15))}],
    meeting_checkins_21:[{event_id:'e1',person:who.BEN,checked_at:iso(cairo('2026-12-23',16))}]};
  meetings.push({user_id:who.BEN,checked_at:iso(cairo('2026-12-23',16)),ends_at:iso(cairo('2026-12-23',18))});
  const calls=[], db={T,now,today,calls,down:null,log,summary};
  const query=(rows,name)=>{
    let list=[...rows], one=false; const q={}, keep=fn=>{ list=list.filter(fn); return q; }, value=(r,k)=>{ const [x,y]=k.split('->>'); return y ? (r[x]?.[y]==null ? null : String(r[x][y])) : r[k]; };
    Object.assign(q,{select:()=>q,eq:(k,v)=>keep(r=>value(r,k)===v),neq:(k,v)=>keep(r=>value(r,k)!==v),gte:(k,v)=>keep(r=>value(r,k)>=v),lte:(k,v)=>keep(r=>value(r,k)<=v),gt:(k,v)=>keep(r=>value(r,k)>v),lt:(k,v)=>keep(r=>value(r,k)<v),in:(k,v)=>keep(r=>v.includes(value(r,k))),is:(k,v)=>keep(r=>(value(r,k)??null)===v),
      not:(k,op,v)=>keep(r=>op==='is' ? (value(r,k)??null)!==v : true),or:()=>q,ilike:()=>q,contains:()=>q,overlaps:()=>q,order:(k,o)=>{ if(o?.ascending===false) list.reverse(); return q; },limit:n=>{ list=list.slice(0,n); return q; },range:(a,b)=>{ list=list.slice(a,b+1); return q; },maybeSingle:()=>{ one=true; return q; },single:()=>{ one=true; return q; },
      insert:row=>{ (T[name]??=[]).push({id:(T[name]?.length||0)+1,created_at:iso(now),...row}); return Promise.resolve({error:null}); },
      then:(ok,no)=>Promise.resolve(db.down?.(name) ? {data:null,error:{code:'57014',message:'too slow'}} : {data:one ? list[0]??null : structuredClone(list),error:null}).then(ok,no)});
    return q;
  };
  const inDays=(s,p)=>{ const a=ny(Date.parse(s.login_at)), b=s.logout_at ? ny(Date.parse(s.logout_at)-1) : today; return a<=p.p_to && b>=p.p_from; };
  db.from=name=>query(T[name]||[],name);
  db.rpc=(name,p={})=>{ calls.push([name,p.p_reporter]); return query({
    session_activity_profile:()=>users.filter(u=>u.id===p.p_auth_id),bank_visibility_profile_for_identity:()=>users.filter(u=>u.id===p.p_auth_user_id).map(u=>({profile_id:u.id,role:u.role,profile_role:u.role})),session_supervisor_summary_30:summary,session_supervisor_summary:summary,session_activity_presence:()=>users.map(u=>({id:u.id,name:u.name,status:log.some(s=>s.user_id===u.id && !s.logout_at) ? 'active' : 'signed_out'})),
    session_activity_log:()=>log.filter(s=>inDays(s,p)),session_activity_days:()=>summary().flatMap(u=>u.days.filter(d=>d.idle!=null && d.date>=p.p_from && d.date<=p.p_to).map(d=>({user_id:u.id,date:d.date,logged_in_seconds:d.logged,idle_seconds:d.idle,auto_logouts:d.timeouts}))),
    session_activity_day_details:()=>users.map(u=>({user_id:u.id,idle_periods:log.filter(s=>s.user_id===u.id).flatMap(s=>idles(s,p.p_from).map(([a,b,r])=>({idle_at:iso(a),end_at:iso(b),seconds:(b-a)/1000,outcome:r ? 'returned' : s.logout_at ? 'signed_out' : 'ongoing'})))})),
    attendance_last_input:()=>users.flatMap(u=>dates(p.p_from,p.p_to).map(d=>{ const w=log.filter(s=>s.user_id===u.id).flatMap(s=>working(s,d)).map(x=>x[1]); return w.length ? {user_id:u.id,date:d,last_input_at:iso(Math.max(...w)-5*M)} : null; }).filter(Boolean)),
    meeting_audit_31:()=>meetings.filter(m=>ny(Date.parse(m.checked_at))>=p.p_from && ny(Date.parse(m.checked_at))<=p.p_to)}[name]?.()||[],name); };
  db.auth={getUser:async token=>{ try { const c=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()), u=users.find(x=>x.id===c.sub); return u ? {data:{user:{id:u.id,email:u.email}}} : {data:{user:null},error:{message:'no'}}; } catch { return {data:{user:null},error:{message:'no'}}; } }};
  return db;
}
// The real routes with this database behind them. Their clock stands still at `now`.
let current=null;
const load=Module._load;
Module._load=function(name,...rest) { return name==='@supabase/supabase-js' ? {createClient:()=>current} : load.call(this,name,...rest); };
process.env.NEXT_PUBLIC_SUPABASE_URL='http://pretend.local'; process.env.SUPABASE_SERVICE_ROLE_KEY='pretend'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY='pretend';
const token=person=>'x.'+Buffer.from(JSON.stringify({sub:person,session_id:id(99)})).toString('base64url')+'.x';
function server(db) {
  const routes=Object.fromEntries(['session-activity','grades','my-work'].map(r=>[r,require('../../src/app/api/'+r+'/route.js')]));
  return async (person,path,{method='GET',body}={})=>{
    const real=Date.now, silent=console.error, name=path.split('?')[0]; current=db; Date.now=()=>db.now; console.error=()=>{};
    try { const res=await routes[name][method](new Request('http://hub.test/api/'+path,{method,headers:person ? {authorization:'Bearer '+token(person)} : {},...(body ? {body:JSON.stringify(body)} : {})})); return {status:res.status,...await res.json()}; }
    finally { Date.now=real; console.error=silent; }
  };
}
module.exports={who,company,server,token,NOW,cairo,ny,readSource:f=>readFileSync(require('node:path').join(__dirname,'../..',f),'utf8')};

import { createHash } from 'node:crypto';
import { warehouseFeedConfig, feedIdentityProblem } from './warehouse-feed-config';
import { readDifficulty } from './work-difficulty';
import { evidence, labels, peerBenchmarks, teamMeans } from './work-grades';
import { todayET } from './et-time';
import { qualityFacts } from './work-quality-server';
import { rolloutDate, trackedDates } from './supervisor-time';
import { ownerCheck } from './alert-rules-server';

function addressKey(email) {
  return email && createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}
async function warehouse(env,from,to,fetchImpl) {
  const config=warehouseFeedConfig(env);
  if(config.error || (env.VERCEL_ENV==='production' && config.source!=='nextrade-live')) throw Error('Feed disabled');
  const url=new URL('/api/hub-feed/work-grades',config.url);
  url.searchParams.set('from',from); url.searchParams.set('to',to);
  const res=await fetchImpl(url,{headers:{'X-Hub-Feed-Token':config.token,Accept:'application/json'},
    signal:AbortSignal.timeout(12000),cache:'no-store',redirect:'error'});
  if(!res.ok) throw Error('Warehouse unavailable');
  const body=await res.json();
  if(feedIdentityProblem(body,config) || body.ok!==true || body.version!=='16' ||
    !Array.isArray(body.days) || !Array.isArray(body.skipped) || body.skipped.length || !Array.isArray(body.ambiguous)) throw Error('Incomplete feed');
  return body;
}

export async function hubDays(db,from,to,ids) {
  const all=[];
  for(let i=0;;i+=500) {
    const result=await db.rpc('work_grade_days_31',{p_from:from,p_to:to,p_users:ids})
      .order('person').order('day').order('kind').range(i,i+499);
    if(result.error || !Array.isArray(result.data)) throw Error('Daily counts unavailable');
    all.push(...result.data);
    if(result.data.length<500) return all;
  }
}

// One Quality grade from December 14, 2026. If a record cannot be read, nobody gets points off for it: the grade says so instead.
// Before its tables exist nothing is added here and every grade works as before.
async function qualityScope(db,profile,members,rows,ids,blind) {
  try {
    if(!members) throw Error('Counts or calendar unavailable');
    const all=await qualityFacts(db,members,rows,Date.now(),new Set(blind));
    if(!all) return {};
    // The rules, the notes and the report cards are for the owner's own sign-in, not for every super admin.
    const owner=profile.role==='super_admin' && (await ownerCheck(db,profile.id)).ok;
    const people=Object.fromEntries(Object.entries(all.people).filter(([id])=>ids.has(id)).map(([id,q])=>[id,
      owner ? q : {...q,ratings:q.ratings.map(({date,points})=>({date,points}))}]));
    return {quality:{people,...(owner ? {tasks:all.tasks,events:all.events,watched:all.watched,waiting:all.waiting,excused:all.excused,settings:all.settings} : {})}};
  } catch(error) {
    console.warn('Quality facts unavailable',error?.code ?? error?.name);
    return {qualityFailed:true};
  }
}

// The daily counts of the whole team since the first day of the Quality grade, for an employee's own page. Same sources and names as below.
// blind = the people whose Warehouse work could not be read, so nobody is called late for it.
export async function qualityRows(db,from,to,env=process.env,fetchImpl=fetch) {
  const {data:people,error}=await db.from('users').select('id,email').eq('active',true);
  if(error || !Array.isArray(people)) throw Error('Team unavailable');
  const [h,w]=await Promise.all([hubDays(db,from,to,people.map(u=>u.id)),warehouse(env,from,to,fetchImpl).catch(()=>null)]);
  const mapping=new Map();
  for(const u of people) {
    const key=addressKey(u.email);
    if(key) mapping.set(key,mapping.has(key) ? null : u.id);
  }
  const named=key=>!!mapping.get(key) && !w.ambiguous.includes(key);
  return {rows:[...h.map(r=>({person:r.person,date:r.day,kind:r.kind,n:Number(r.n),source:'hub'})),
    ...(w?.days||[]).filter(r=>named(r.emailHash)).map(r=>({person:mapping.get(r.emailHash),date:r.date,kind:r.kind,n:r.n,source:'warehouse'}))],
    blind:new Set(people.filter(u=>!w || !named(addressKey(u.email))).map(u=>u.id))};
}

// Only call after verified authentication and activity-history authorization.
// Derive scope server-side and never return an address, hash or underlying record.
export async function workDays(db,profile,env=process.env,fetchImpl=fetch) {
  const {data:people,error}=await db.from('users').select('id,email,reports_to,role').eq('active',true);
  if(error || !Array.isArray(people) || people.length>=1000) throw Error('Team scope unavailable');
  const allowed=people.filter(u=>profile.role==='super_admin' || (u.reports_to===profile.id && u.id!==profile.id));
  const ids=new Set(allowed.map(u=>u.id));
  if(!ids.size) return {rows:[],scope:[],incomplete:[],warehouse:false};
  const mapping=new Map();
  for(const u of people) {
    const key=addressKey(u.email);
    if(key) mapping.set(key,mapping.has(key)?null:u.id);
  }
  const from='2000-01-01', to=todayET();
  const team=new Set(people.map(u=>u.id));
  const [ratings,h,w,history]=await Promise.all([
    readDifficulty(db,profile.role==='super_admin'),
    hubDays(db,from,to,[...team]).catch(()=>null),
    warehouse(env,from,to,fetchImpl).catch(()=>null),
    Promise.resolve(db.rpc('session_supervisor_summary_30',{p_reporter:null})).catch(()=>null)
  ]);
  const incomplete=people.filter(u=>{
    const key=addressKey(u.email);
    return !h || !w || !key || mapping.get(key)!==u.id || w.ambiguous.includes(key);
  }).map(u=>u.id);
  const rows=[], seen=new Set();
  const add=(person,date,kind,n,source)=>{
    if(!team.has(person)) return;
    const id=[person,date,kind,source].join('/');
    if(!/^\d{4}-\d\d-\d\d$/.test(date) || date<from || date>to ||
      !Number.isSafeInteger(n) || n<=0 || (!Object.hasOwn(labels,kind)&&!evidence.has(kind)) || seen.has(id))
      throw Error('Inconsistent daily summary');
    seen.add(id); rows.push({person,date,kind,n,source});
  };
  for(const r of h||[]) add(r.person,r.day,r.kind,Number(r.n),'hub');
  for(const r of w?.days||[]) {
    const id=mapping.get(r.emailHash);
    if(id && !w.ambiguous.includes(r.emailHash)) add(id,r.date,r.kind,r.n,'warehouse');
  }
  const historyReady=!history?.error && Array.isArray(history?.data);
  const benchmarks=historyReady ? peerBenchmarks(history.data,rows,incomplete,ids) : [];
  return {...await qualityScope(db,profile,h && historyReady ? history.data : null,rows,ids,incomplete),rows:rows.filter(r=>ids.has(r.person)),scope:[...ids],incomplete:incomplete.filter(id=>ids.has(id)),
    ...(historyReady && profile.role!=='super_admin' ? {tracked:[...trackedDates(history.data)].filter(d=>d>=rolloutDate)} : {}),
    ...(profile.role==='super_admin'?{team:people.filter(u=>u.role!=='super_admin' && u.role!=='accountant').map(u=>u.id)}:{}),
    history:ratings,means:teamMeans(rows,incomplete,ratings,ids),
    warehouse:!!w,hub:!!h,historyReady,benchmarks,fullTeam:profile.role==='super_admin'};
}

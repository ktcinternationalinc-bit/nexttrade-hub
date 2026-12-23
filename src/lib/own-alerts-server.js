// v55.83-AIP — the owner's own alerts, server side: reading and saving them, what they find right now, and ringing (from the same
// 10-minute job as every other alert, alert-watch-server.js). The clocks are the ones of Tasks and rules, on the facts the 15-minute
// order check writes down (work_order_facts_32): nothing here asks the Warehouse, and nothing changes an order or a bill.
import { ruleItems, orderFacts, billFacts, readIn } from './work-quality-server';
import { firstDone, etDay, isSunday, addHours, dayEnd } from './work-quality';
import { nyLocalToUtcMs } from './order-lifecycle';
import { shift } from './supervisor-time';
import { MARKS_TABLE } from './alert-rules';
import { mayHave, ownerId, teamWithRights, rulesMissing } from './alert-rules-server';
import { devicesOf, ringPeople } from './phone-alerts-server';
import { alertSubject } from './phone-alerts';
import { OWN_TABLE, OWN_NOW, OWN_COLS, OWN_MAX, OWN_OLD_MAX, OWN_PASS_WITHIN_MS, whenRow, isOwnKind, newOwnKey, checkOwn, checkOwnRule, ownOf, ownNeeds, ownLine, ownPush, ownMark, ownWords, ownChangeWords, sameAlert } from './own-alerts';
import { randomInt } from 'node:crypto';

const atOnce=20;                       // alerts rung in one run; the rest 10 minutes later
const shownNow=12;                     // orders named under an alert on the screen
const freshFor=45*60000;               // the Hub looks at the orders every 15 minutes; after three missed looks nothing about an order is said
const readFor=8000;                    // his alerts wait for the orders only this long, so a slow read never holds up the other alerts
const at=value=>Date.parse(value||'')||0;
const missing=error=>rulesMissing(error) || /hub_own_alerts/.test(String(error?.message||'')) && /does not exist|could not find|schema cache/i.test(error.message);
const inTime=promise=>{ let t; return Promise.race([promise,new Promise((_,no)=>{ t=setTimeout(()=>no(Error('too slow')),readFor); t.unref?.(); })]).finally(()=>clearTimeout(t)); };
const ask=async q=>{ try { return await q || {error:{message:'no answer'}}; } catch(error) { return {error}; } };

// {known,missing,list}. The 10-minute job reads only the ones that are ON; the screen reads all of them, also the ones he took out of the list.
export async function readOwn(db,all=false) {
  const q=db.from(OWN_NOW).select(OWN_COLS), {data,error}=await ask((all ? q : q.eq('is_on',true)).order('alert').limit(all ? 500 : OWN_MAX));
  if(error || !Array.isArray(data)) return {known:false,missing:missing(error),list:[]};
  return {known:true,missing:false,list:data.map(ownOf).filter(Boolean)};
}
// The same alerts in the shape of the other rules, so "nobody opened it" is one piece of code for all of them.
export const asRules=list=>Object.fromEntries(list.filter(a=>a.on).map(a=>[a.alert,{id:a.version,kind:a.alert,on:true,people:a.people,next:a.next,on_since:a.on_since,next_since:a.next_since,
  pass_ms:a.rule.pass*3600000,within_ms:OWN_PASS_WITHIN_MS,own:a}]));
export async function ownFacts(db,rules) {
  const groups=new Set(rules.map(r=>whenRow(r.when).group));
  const [o,bills]=await Promise.all([groups.has('order') ? orderFacts(db) : {orders:[]},groups.has('bill') ? billFacts(db) : []]);
  return {orders:o.orders,look:o.look??null,since:o.since??Infinity,bills:bills.filter(b=>!b.disputed)};   // a disputed bill waits for the vendor, not for a check
}
// Up to when the Hub knows: for an order, its last look at the Warehouse. What became late after that may have been done meanwhile.
const knownTo=(rule,facts,now)=>whenRow(rule.when).group==='order' ? Math.min(now,facts.look??0) : now;
const fresh=(rule,facts,now)=>whenRow(rule.when).group!=='order' || (facts.look??0)>=now-freshFor;

// ── what an alert finds
// The clocks of Tasks and rules know "Shipping In Process" and "orange boxes". The order queue runs on the first clock, the T&E on the
// second one. null = the Hub was never told about this order, so nobody is alerted for it.
const clockOf={queue:'in_process',boxes:'orange',te:'orange'};
const seenIn={queue:'queue',boxes:'orange',te:'te'};                       // where the Hub writes down what the alert asks about
function asOrder(order,not) {
  if(not==='boxes') return order.orange?.length ? order : null;
  if(not==='te') return order.te?.length ? {...order,orange:order.te} : null;
  if(not==='docs') return order.papersKnown ? order : null;                // the box itself was never seen
  if(not==='invoice') return order.release ? order : null;                 // without its number no invoice can be found
  if(not!=='queue') return order;
  if(!order.queue?.length) return null;
  const hit=firstDone(order.queue,v=>Number(v)>0), left=order.shipped, times=[hit?.at,left].filter(m=>m!=null);   // once it left, the queue no longer matters
  return {...order,inProcess:times.length ? Math.min(...times) : null,unseen:[...(order.unseen||[]).filter(n=>n!=='inProcess'),...(hit && !hit.proven ? ['inProcess'] : [])],
    back:{...order.back,inProcess:(hit?.back||[]).filter(([from])=>left==null || from<left).map(([from,to])=>[from,left!=null && (to==null || to>left) ? left : to])}};
}
const hourOf=(date,hour)=>nyLocalToUtcMs(date+' '+String(hour).padStart(2,'0')+':00:00');
function reminder(rule,now) {
  const today=etDay(now), weekday=date=>new Date(date+'T12:00:00Z').getUTCDay(), day=date=>Number(date.slice(8)), before=shift(today,-1);
  const hit={workday:()=>!isSunday(today),weekly:()=>weekday(today)===rule.day,once:()=>today===rule.date,
    monthly:()=>isSunday(today) ? false : day(today)===rule.day || (isSunday(before) && day(before)===rule.day)}[rule.when]();
  const start=hourOf(today,rule.hour);
  return hit ? [{ref:today,label:'Reminder',url:'/',start,by:start}] : [];
}
// The moment Shipped was pressed, when the clock of this item started with the shipping: it stays when the shipping day is corrected.
function pressedAt(order,item) {
  const pressed=order.shippedDay===etDay(order.shipped??0) ? order.shipped : order.sent??order.shipped, byDate=order.shippedDay ? dayEnd(order.shippedDay) : null;
  return pressed!=null && item.start===(byDate==null ? pressed : Math.min(pressed,byDate)) ? pressed : null;
}
// Every record that is still open for this rule: {ref,label,url,start,by,...}. by = when the alert is due, also in the future.
// late = when its time really ended (by is never before the Hub saw the box). found = it was so before the Hub first knew about it: true, but
// it may come for many orders at the same time. early = its beginning is not known. mark = the name of this start, when it is not start.
export function ownItems(alert,rule,facts,now) {
  const when=whenRow(rule.when);
  if(when.group==='time') return reminder(rule,now);
  const clock={starts:rule.when,done:clockOf[rule.not]||rule.not,hours:rule.hours,sunday:rule.sunday===true,restsSunday:rule.sunday!==true,beforeLoading:rule.sooner===true,people:[]};
  const orders=when.group==='order' ? facts.orders.map(o=>asOrder(o,rule.not)).filter(Boolean) : [], byRef=new Map(), orderOf=new Map(orders.map(o=>['o'+o.id,o]));
  for(const i of ruleItems({task:alert},clock,{orders,bills:facts.bills||[],money:[],rates:[]},[],now)) {
    if(i.by==null) continue;
    const ref=i.line.slice(alert.length+1), before=byRef.get(ref);
    if(before && i.start<=before.start) continue;
    const item={ref,label:i.label,url:i.url||(when.group==='bill' ? '/?bills=check' : '/'),start:i.start,by:i.by}, order=orderOf.get(ref);
    if(order) {
      const told=order[seenIn[rule.not]]?.[0]?.at;
      if(rule.when==='shipped') { item.late=Math.min(i.by,addHours(i.start,rule.hours,rule.sunday===true)); item.mark=pressedAt(order,i); }
      else item.early=i.start<=facts.since;
      item.found=!!item.early || told>=(item.late??i.by);
    }
    byRef.set(ref,item);
  }
  return [...byRef.values()].sort((a,b)=>a.by-b.by);
}
export const ownSubject=(alert,rule,item)=>alertSubject(ownPush(alert,rule,item));
// Sundays stay quiet, unless Sundays count for this alert or it was put on that very day.
export const quiet=(rule,now)=>isSunday(etDay(now)) && !(rule.sunday || rule.when==='once' || (rule.when==='weekly' && rule.day===0));

// Is what it rang about still open, and still late? For passing on. What could not be read counts as not known: nothing is passed on now.
export async function ownStillOpen(db,rules,subjects,now) {
  const list=Object.values(rules).filter(r=>r.own && subjects.some(s=>s.startsWith('OWN:'+r.kind+':'))).map(r=>r.own), isTime=a=>whenRow(a.rule.when).group==='time';
  const open=new Set(), reminders=new Set(list.filter(isTime).map(a=>a.alert)), records=list.filter(a=>!isTime(a));   // a reminder is done when somebody opens it
  if(records.length) try {
    const facts=await inTime(ownFacts(db,records.map(a=>a.rule)));
    for(const a of records) if(fresh(a.rule,facts,now)) for(const i of ownItems(a.alert,a.rule,facts,now)) if(i.by<=knownTo(a.rule,facts,now)) open.add(ownSubject(a.alert,a.rule,i));   // a clock that started again has time again
  } catch { /* it could not be read, or not in time: looked at again in 10 minutes */ }
  return subject=>open.has(subject) || reminders.has(subject.split(':')[1]);
}

// ── ringing. Each record rings once per alert. Answers how many alerts went out.
export async function ringOwn(db,list,env,now,claim,tooLate=()=>false) {
  const on=list.filter(a=>a.on && a.on_since && !quiet(a.rule,now));
  if(!on.length) return 0;
  const facts=await inTime(ownFacts(db,on.map(a=>a.rule)));
  const wasLate=(a,i)=>(i.late??i.by)<at(a.on_since), found=on.filter(a=>fresh(a.rule,facts,now)).flatMap(a=>ownItems(a.alert,a.rule,facts,now)
    .filter(i=>i.by<=knownTo(a.rule,facts,now) && (!wasLate(a,i) || a.rule.old===true)).map(item=>({a,item,mark:ownMark(a.alert,a.rule,item),old:wasLate(a,item) || item.found===true})));
  if(!found.length) return 0;
  const marks=await readIn(new Set(found.map(f=>f.mark)),part=>db.from(MARKS_TABLE).select('mark').in('mark',part).order('mark'),30);
  const rung=new Set(marks.map(m=>m.mark)), left=found.filter(f=>!rung.has(f.mark)), may=new Map();
  // Old ones, and what the Hub learns about many orders at the same time, never come in a flood: the screen shows them, no phone rings.
  const many=new Set(on.filter(a=>left.filter(f=>f.a===a && f.old).length>OWN_OLD_MAX).map(a=>a.alert));
  const next=left.filter(f=>!(f.old && many.has(f.a.alert))).sort((x,y)=>x.item.by-y.item.by);
  let count=0, owner=null;
  for(const {a,item,mark} of next) {
    if(count>=atOnce || tooLate()) break;
    if(!may.has(a.alert)) may.set(a.alert,await mayHave(db,ownNeeds(a.rule),a.people));
    const can=may.get(a.alert);
    if(!can) continue;                                                       // not known who may open it: 10 minutes later
    let to=a.people.filter(id=>can[id]);
    if(!to.length) { owner??=await ownerId(db); to=owner ? [owner] : []; }   // nobody on the list can open it any more: the owner hears it
    if(!to.length) continue;
    const devices=await devicesOf(db,to), push=ownPush(a.alert,a.rule,item);
    if(!devices.ok || tooLate() || !(await claim(db,mark,a.alert,alertSubject(push),to))) continue;   // written down as rung only when there is still time to ring
    await ringPeople(db,to,push,env,{subs:devices.subs});
    count++;
  }
  return count;
}

// ── the screen
const nowOf=(alert,rule,facts,now)=>{
  if(whenRow(rule.when).group==='time') return {n:0,list:[]};
  const late=ownItems(alert,rule,facts,now).filter(i=>i.by<=knownTo(rule,facts,now));
  return {n:late.length,list:late.slice(0,shownNow).map(i=>({label:i.label,url:i.url,start:i.start,by:i.by}))};
};
// Which facts the Hub is told about at all. Without them the alert can be saved, and it starts by itself when they arrive.
const blindTo=orders=>[['queue','queue'],['boxes','orange'],['te','te']].filter(([,k])=>!orders.some(o=>o[k]?.some(v=>v.value!=='x'))).map(([name])=>name);
// looked = when the Hub last saw the orders, only when that is too long ago (0 = never).
export async function ownView(db,now=Date.now()) {
  const [team,own]=await Promise.all([teamWithRights(db),readOwn(db,true)]);
  if(!team.ok || !own.known) return {ok:false,why:own.missing ? 'not_ready' : 'read'};
  let facts=null;
  try { facts=await ownFacts(db,[{when:'load_date'},...own.list.filter(a=>!a.away).map(a=>a.rule)]); } catch { facts=null; }   // the list still shows
  const may={};
  for(const needs of ['orders','bills','work']) may[needs]=team.people.filter(p=>p.can[needs]).map(p=>p.id);
  const rows=own.list.map(a=>({alert:a.alert,version:a.version,on:a.on,away:a.away,rule:a.rule,people:a.people,next:a.next,changed_at:a.changed_at,
    cannot:[...a.people,...a.next].filter(id=>!may[ownNeeds(a.rule)].includes(id)),now:facts && !a.away ? nowOf(a.alert,a.rule,facts,now) : null}));
  return {ok:true,rows,may,blind:facts ? blindTo(facts.orders) : [],unread:!facts,looked:facts && !(facts.look>=now-freshFor) ? facts.look||0 : null,people:team.people.map(p=>({id:p.id,name:p.name})),names:Object.fromEntries(Object.entries(team.all).map(([id,p])=>[id,p.name]))};
}
// "If it were on now": what a rule finds before it is saved.
export async function tryOwn(db,raw,now=Date.now()) {
  const {rule,error}=checkOwnRule(raw);
  if(error) return {ok:false,status:400,error};
  try {
    const facts=await ownFacts(db,[rule]), order=whenRow(rule.when).group==='order';
    return {ok:true,now:nowOf('own_preview',rule,facts,now),blind:order && blindTo(facts.orders).includes(rule.not)};
  } catch { return {ok:false,status:503,error:'The orders could not be read right now. You can still save it.'}; }
}
const changed='This alert was changed in another window. Look at it as it is now, then change it.';
// change = {alert ('' = a new one),key (the name the screen gave a new one),was (the version the screen shows),on,away,rule,people,next}
export async function saveOwn(db,me,change,now=Date.now()) {
  const c=checkOwn(change), refuse=(status,error,more)=>({ok:false,status,error,...more});
  if(!c.ok) return refuse(400,c.error);
  const own=await readOwn(db,true);
  if(!own.known) return refuse(503,own.missing ? 'The list of your own alerts is not there yet.' : 'The saved alerts could not be read, so nothing was changed. Try again.');
  const isNew=!change.alert, key=isNew && isOwnKind(change.key) ? change.key : null, twin=key ? own.list.find(a=>a.alert===key) : null;
  if(twin) return sameAlert(twin,c) ? {ok:true,alert:key,version:twin.version} : refuse(409,'It was saved already: this alert is in the list. Close this form and change it there.',{stale:true});   // sent twice: the first answer was lost
  const prev=isNew ? null : own.list.find(a=>a.alert===change.alert);
  if(!isNew && !prev) return refuse(404,'That alert is not in the list. Press Refresh.');
  if((prev?.version||0)!==(Number(change.was)||0)) return refuse(409,changed,{stale:true});
  if(!c.away && (isNew || prev.away) && own.list.filter(a=>!a.away).length>=OWN_MAX) return refuse(400,'You have '+OWN_MAX+' alerts. Put one away first.');
  if(c.rule.when==='once' && c.on && hourOf(c.rule.date,c.rule.hour)<=now) return refuse(400,'That time is over. Choose a later one.');
  // Every new name must be able to open what the alert is about. A name that was there before may stay: it is skipped, and the row says so.
  const needs=ownNeeds(c.rule), before=prev && ownNeeds(prev.rule)===needs ? [...prev.people,...prev.next] : [], fresh=[...c.people,...c.next].filter(id=>!before.includes(id));
  if(fresh.length) {
    const may=await mayHave(db,needs,fresh);
    if(!may) return refuse(503,'The Hub could not check who may get this alert, so nothing was changed. Try again.');
    if(fresh.some(id=>!may[id])) return refuse(400,'One of these people cannot open '+(needs==='bills' ? 'bills' : 'orders')+' in the Hub, so the alert would lead nowhere. Give them access first (Settings & access).');
  }
  const line=ownLine(prev?.alert||key||newOwnKey(()=>randomInt(1000000)/1000000),prev,c,me,new Date(now).toISOString());
  if(line.rule.old && line.on_since===new Date(now).toISOString()) {            // it is being switched on now, with the ones that are late already
    const seen=await tryOwn(db,c.rule,now);
    if(!seen.ok) return refuse(seen.status,seen.error);
    if(seen.now.n>OWN_OLD_MAX) return refuse(400,'That would send '+seen.now.n+' alerts at once. Switch it on for new ones only.');
  }
  const {error}=await ask(db.from(OWN_TABLE).insert(line));
  if(error) return error.code==='23505' ? refuse(409,changed,{stale:true}) : refuse(503,'This could not be saved right now. Nothing was changed.');
  return {ok:true,alert:line.alert,version:line.version};
}
// Who changed what, newest first: {ok,list:[{id,title,at,by,words}]}
export async function ownChanges(db) {
  const [r,u]=await Promise.all([ask(db.from(OWN_TABLE).select(OWN_COLS).order('id',{ascending:false}).limit(300)),ask(db.from('users').select('id,name').limit(500))]);
  if(r.error || u.error || !Array.isArray(r.data)) return {ok:false,list:[]};
  const names=Object.fromEntries((u.data||[]).map(p=>[p.id,String(p.name||'').trim()||'No name'])), nameOf=id=>names[id]||'somebody who left';
  const byKey=new Map(r.data.map(x=>[x.alert+'/'+x.version,x]));
  return {ok:true,list:r.data.slice(0,50).map(x=>{
    const after=ownOf(x), before=byKey.get(x.alert+'/'+(x.version-1));
    return {id:Number(x.id),title:after ? ownWords(after.rule).title : 'An alert',at:x.changed_at,by:nameOf(x.changed_by),words:Number(x.version)>1 && !before ? (x.is_on ? 'ON' : 'OFF') : ownChangeWords(ownOf(before),after,nameOf)};
  })};
}

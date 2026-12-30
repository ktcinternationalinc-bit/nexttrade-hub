// v55.83-AIP — the owner's own alerts, server side: reading and saving them, what they find right now, and ringing (from the same
// 10-minute job as every other alert, alert-watch-server.js). The clocks are the ones of Tasks and rules, on the facts the 15-minute
// order check writes down (work_order_facts_32): nothing here asks the Warehouse, and nothing changes an order or a bill.
import { ruleItems, orderFacts, billFacts, readIn } from './work-quality-server';
import { firstDone, etDay, isSunday, addHours, dayEnd, dayStart, loadMoment } from './work-quality';
import { nyLocalToUtcMs } from './order-lifecycle';
import { shift } from './supervisor-time';
import { MARKS_TABLE } from './alert-rules';
import { mayHave, ownerId, teamWithRights, rulesMissing } from './alert-rules-server';
import { devicesOf, ringPeople } from './phone-alerts-server';
import { loadPayrollBills } from './payroll-bills';
import { alertSubject } from './phone-alerts';
import { openMark, openPush } from './open-lists';
import { OWN_TABLE, OWN_NOW, OWN_COLS, OWN_MAX, OWN_OLD_MAX, OWN_PASS_WITHIN_MS, whenRow, isOwnKind, newOwnKey, checkOwn, checkOwnRule, ownOf, ownNeeds, ownLine, ownPush, ownMark, heldMark, loadsWords, ownWords, ownChangeWords, sameAlert } from './own-alerts';
import { randomInt } from 'node:crypto';

const atOnce=20;                       // alerts rung in one run; the rest 10 minutes later
const shownNow=12;                     // orders named under an alert on the screen
const freshFor=45*60000;               // the Hub looks at the orders every 15 minutes; after three missed looks nothing about an order is said
const readFor=8000;                    // his alerts wait for the orders only this long, so a slow read never holds up the other alerts
const at=value=>Date.parse(value||'')||0;
const missing=error=>rulesMissing(error) || /hub_own_alerts/.test(String(error?.message||'')) && /does not exist|could not find|schema cache/i.test(error.message);
export const inTime=(promise,ms=readFor)=>{ let t; return Promise.race([promise,new Promise((_,no)=>{ t=setTimeout(()=>no(Error('too slow')),ms); t.unref?.(); })]).finally(()=>clearTimeout(t)); };
const ask=async q=>{ try { return await q || {error:{message:'no answer'}}; } catch(error) { return {error}; } };

// {known,missing,list}. The 10-minute job reads only the ones that are ON; the screen reads all of them, also the ones he took out of the list.
export async function readOwn(db,all=false) {
  const q=db.from(OWN_NOW).select(OWN_COLS), {data,error}=await ask(inTime((all ? q : q.eq('is_on',true)).order('alert').limit(all ? 500 : OWN_MAX)));
  if(error || !Array.isArray(data)) return {known:false,missing:missing(error),list:[]};
  return {known:true,missing:false,list:data.map(ownOf).filter(Boolean)};
}
// The same alerts in the shape of the other rules, so "nobody opened it" is one piece of code for all of them.
export const asRules=list=>Object.fromEntries(list.filter(a=>a.on).map(a=>[a.alert,{id:a.version,kind:a.alert,on:true,people:a.people,next:a.next,on_since:a.on_since,next_since:a.next_since,
  pass_ms:a.rule.pass*3600000,within_ms:OWN_PASS_WITHIN_MS,own:a}]));
// {orders,look,since,bills,lost}. lost = what could not be read, the last look included, or not in time: only the alerts about that wait
// for the next run. look null = the Hub has never looked.
// Bills an alert may speak of: a disputed one waits for the vendor, not for a check, and a payroll bill is for the super admin only.
async function billsToCheck(db) {
  const [bills,payroll]=await Promise.all([billFacts(db),loadPayrollBills(db)]);
  if(payroll.error || !payroll.ids) throw Error('payroll not known');         // then no bill rings
  return bills.filter(b=>!b.disputed && !payroll.ids[b.ref.slice(1)]);
}
export const billsWaiting=async db=>(await billsToCheck(db)).length;          // v55.83-ALX: how many, for the one list
export async function ownFacts(db,rules) {
  const groups=new Set(rules.map(r=>whenRow(r.when).group)), lost=new Set(), none={orders:[],look:null};
  const get=(group,read,empty)=>groups.has(group) ? inTime(read(db)).catch(()=>{ lost.add(group); return empty; }) : empty;
  const [o,bills]=await Promise.all([get('order',orderFacts,none),get('bill',billsToCheck,[])]);
  return {orders:lost.has('order') ? [] : o.orders,look:o.look??null,since:o.since??Infinity,bills,lost};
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
  return hit ? [{ref:today+'-'+rule.hour,label:'Reminder',url:'/',start,by:start}] : [];   // its day and its hour: put on another hour, it is a new one
}
// A reminder that rang goes on to the next person only while the alert still stands on that day and hour.
function stillSet(rule,ref) {
  const [,date,hour]=/^(\d{4}-\d\d-\d\d)-(\d{1,2})$/.exec(ref)||[];
  return !!date && reminder(rule,hourOf(date,hour))[0]?.ref===ref;
}
// The moment Shipped was pressed, when the clock of this item started with the shipping: it stays when the shipping day is corrected.
function pressedAt(order,item) {
  const pressed=order.shippedDay===etDay(order.shipped??0) ? order.shipped : order.sent??order.shipped, byDate=order.shippedDay ? dayEnd(order.shippedDay) : null;
  return pressed!=null && item.start===(byDate==null ? pressed : Math.min(pressed,byDate)) ? pressed : null;
}
// v55.83-AMQ (Max 30 Dec 2026, about an order whose load date was typed at 10 AM for 10 AM the same day: "there should be an alert if something's loading
// within 24 hours and there is no order queue"): the last 24 hours before the loading hour, the Sunday between not counted. In them an order with nothing in
// the order queue rings at once, whatever the hours of the alert say, and once more when it rang about it days before.
const lastDay=24*3600000;
export function loadsSoon(order,now) {
  const v=order.load?.at(-1)?.value, loading=v ? loadMoment(v) : null;
  if(!Number.isFinite(loading)) return null;
  let from=loading-lastDay; if(isSunday(etDay(from))) from-=lastDay;
  return now>=from ? {loading,from} : null;
}
// Every record that is still open for this rule: {ref,label,url,start,by,...}. by = when the alert is due, also in the future.
// late = when its time really ended (by is never before the Hub saw the box), and never before Shipped was pressed. found = it was so before the Hub first knew about it: true, but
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
      if(rule.not==='boxes') item.count=Number(order.orange.at(-1).value)||0;   // how many boxes are open, for the daily list
      const told=order[seenIn[rule.not]]?.find(v=>v.value!=='x')?.at;
      if(rule.when==='shipped') { item.mark=pressedAt(order,i); item.late=Math.max(Math.min(i.by,addHours(i.start,rule.hours,rule.sunday===true)),item.mark??0); }
      else item.early=i.start<=facts.since;
      item.found=!!item.early || told>=(item.late??i.by);
      const soon=rule.not==='queue' && rule.when==='load_date' ? loadsSoon(order,now) : null;
      if(soon) { item.by=Math.max(i.start,soon.from); item.late=item.by; item.mark='h24-'+soon.loading; item.loads=loadsWords(soon.loading,now); item.found=false; }
    }
    byRef.set(ref,item);
  }
  return [...byRef.values()].sort((a,b)=>a.by-b.by);
}
export const ownSubject=(alert,rule,item)=>alertSubject(ownPush(alert,rule,item));
// Sundays stay quiet, unless Sundays count for this alert or it was put on that very day (a one-time reminder of Saturday was not).
export const quiet=(rule,now)=>isSunday(etDay(now)) && !(rule.sunday || (rule.when==='once' && rule.date===etDay(now)) || (rule.when==='weekly' && rule.day===0));

// Is what it rang about still open, and still late? For passing on. What could not be read counts as not known: nothing is passed on now.
export async function ownStillOpen(db,rules,subjects,now) {
  const list=Object.values(rules).filter(r=>r.own && subjects.some(s=>s.startsWith('OWN:'+r.kind+':'))).map(r=>r.own), isTime=a=>whenRow(a.rule.when).group==='time';
  const open=new Map(), lists=new Set(), reminders=new Map(list.filter(isTime).map(a=>[a.alert,a.rule])), records=list.filter(a=>!isTime(a));   // a reminder is done when somebody opens it
  const facts=records.length ? await ownFacts(db,records.map(a=>a.rule)) : null;
  for(const a of records) if(fresh(a.rule,facts,now)) for(const i of ownItems(a.alert,a.rule,facts,now)) if(i.by<=knownTo(a.rule,facts,now)) { open.set(ownSubject(a.alert,a.rule,i),i.start); lists.add('OWN:'+a.alert+':list'); }
  // rang = when it rang last. A clock that started again after that ring has its own ring, and his hours count from there.
  return (subject,rang,wait)=>subject.endsWith(':list') ? lists.has(subject) && now-at(rang)>=wait : reminders.has(subject.split(':')[1]) ? stillSet(reminders.get(subject.split(':')[1]),subject.split(':')[2]) : (open.has(subject) && open.get(subject)<=at(rang) && now-at(rang)>=wait);
}

// { mark: when it was written down }
const readMarks=async (db,marks)=>new Map((await readIn(new Set(marks),part=>db.from(MARKS_TABLE).select('mark, at').in('mark',part).order('mark'),30)).map(m=>[m.mark,at(m.at)]));

// ── ringing. Each record rings once per alert, when it becomes late. v55.83-AKZ (Max 26 Dec 2026: "those 19 other orders, he has to get those
// alerts. Even if ... the change was after the fact, he still has to get it if it's still happening, if it's still open"): everything that is still
// open and did not ring for the first time today comes as ONE list, once a day, until it is done. That is what was late before the alert was
// switched on, what was held back, and what somebody opened and did not finish. Answers how many alerts went out.
// one (v55.83-AMQ) = the one alert of the morning is ON: no list of an alert rings by itself, and what fell due before 8 AM of this day is on the list of the
// morning: it is written down, and no phone rings for it. An order that loads within 24 hours always rings.
export async function ringOwn(db,list,env,now,claim,tooLate=()=>false,one=false) {
  const on=list.filter(a=>a.on && a.on_since && !quiet(a.rule,now));
  if(!on.length) return 0;
  const facts=await ownFacts(db,on.map(a=>a.rule));
  const today=etDay(now), wasLate=(a,i)=>(i.late??i.by)<at(a.on_since);
  const late=on.filter(a=>fresh(a.rule,facts,now)).map(a=>({a,items:ownItems(a.alert,a.rule,facts,now).filter(i=>i.by<=knownTo(a.rule,facts,now))})).filter(x=>x.items.length);
  const found=late.flatMap(({a,items})=>items.filter(i=>!wasLate(a,i) || a.rule.old===true).map(item=>{ const mark=ownMark(a.alert,a.rule,item); return {a,item,mark,held:heldMark(mark,a.on_since),old:wasLate(a,item) || item.found===true}; }));
  if(!late.length) return 0;
  const marks=await readMarks(db,[...late.map(x=>openMark(x.a.alert,today)),...found.flatMap(f=>[f.mark,f.held])]), left=found.filter(f=>!marks.has(f.mark) && !marks.has(f.held)), may=new Map();
  // Old ones, and what the Hub learns about many orders at the same time, never come in a flood: the screen shows them, no phone rings.
  // They are written down as held back, so they do not come later either, when some of them are done.
  const many=new Set(on.filter(a=>left.filter(f=>f.a===a && f.old).length>OWN_OLD_MAX).map(a=>a.alert));
  const next=left.filter(f=>!(f.old && many.has(f.a.alert))).sort((x,y)=>x.item.by-y.item.by);
  for(const alert of many) {   // in one piece: all of them are written down, or none
    const rows=left.filter(f=>f.old && f.a.alert===alert).map(f=>({mark:f.held,what:alert,subject:ownSubject(alert,f.a.rule,f.item),people:[]}));
    if(rows.length && !tooLate()) await ask(db.from(MARKS_TABLE).insert(rows));
  }
  // The list of an alert: once a day, when something on it is not new today.
  const news=new Set(found.filter(f=>!marks.has(f.held) && !(marks.has(f.mark) && etDay(marks.get(f.mark))<today)).map(f=>f.mark));
  const lists=one ? [] : late.filter(({a,items})=>whenRow(a.rule.when).group!=='time' && !marks.has(openMark(a.alert,today)) && items.some(i=>!news.has(ownMark(a.alert,a.rule,i))));
  let count=0, owner=null, ownerMay=new Map(); const eight=dayStart(today)+8*3600000;
  const toOf=async a=>{   // who gets it now; null = not known who may open it: 10 minutes later
    if(!may.has(a.alert)) may.set(a.alert,await mayHave(db,ownNeeds(a.rule),a.people));
    const can=may.get(a.alert);
    if(!can) return null;
    let to=a.people.filter(id=>can[id]);
    if(!to.length) {                                                         // nobody on the list can open it any more: the owner hears it, if he can open it
      const needs=ownNeeds(a.rule); owner??=await ownerId(db);
      if(owner && !ownerMay.get(needs)) ownerMay.set(needs,await mayHave(db,needs,[owner]));
      to=owner && ownerMay.get(needs)?.[owner] ? [owner] : [];
    }
    return to.length ? to : null;
  };
  for(const {a,item,mark} of next) {
    if(count>=atOnce || tooLate()) break;
    const to=await toOf(a);
    if(!to) continue;
    const quietly=one && !item.loads && item.by<eight, devices=await devicesOf(db,to), push=quietly ? {...ownPush(a.alert,a.rule,item),inlist:true} : ownPush(a.alert,a.rule,item);
    if(!devices.ok || tooLate() || !(await claim(db,mark,a.alert,alertSubject(push),to))) continue;   // written down as rung only when there is still time to ring
    await ringPeople(db,to,push,env,{subs:quietly ? [] : devices.subs});
    count++;
  }
  for(const {a,items} of lists) {
    if(tooLate()) break;
    const to=await toOf(a);
    if(!to) continue;
    const group=whenRow(a.rule.when).group, push=openPush(a.alert,a.alert,items.length,{not:a.rule.not,group,numbers:group==='order' ? items.map(i=>numberOf(a.rule,i)).filter(Boolean) : []}), devices=await devicesOf(db,to);
    if(!devices.ok || tooLate() || !(await claim(db,openMark(a.alert,today),a.alert,alertSubject(push),to))) continue;
    await ringPeople(db,to,push,env,{subs:devices.subs});
    count++;
  }
  return count;
}

// the order number as it may stand on a phone (own-alerts.js takes out everything a person typed beside it)
const numberOf=(rule,item)=>/· Order (.+?): /.exec(ownPush('own_number',rule,item).title)?.[1]||'';
// v55.83-AKZ — one alert as a list, for the box on the screen: {ok,rule,group,items} or {ok:false,why}. may(rule) = this person can open such records.
export async function ownOpenNow(db,alert,now,may) {
  const own=await readOwn(db,true), a=own.list.find(x=>x.alert===alert && !x.away), group=a && whenRow(a.rule.when).group;
  if(!own.known) return {ok:false,why:'read'};
  if(!a || group==='time') return {ok:false,why:'gone'};
  if(!may(a.rule)) return {ok:false,why:'not_yours'};
  const facts=await ownFacts(db,[a.rule]);
  if(facts.lost.has(group) || (group==='order' && facts.look===null)) return {ok:false,why:'read'};
  return {ok:true,rule:a.rule,group,items:ownItems(a.alert,a.rule,facts,now).filter(i=>i.by<=knownTo(a.rule,facts,now))};
}

// v55.83-ALX — for the one list: the alerts of the owner that go to this person, and what each one still finds. subjects = the names of the alerts
// that rang for this person. {alert:{state:'open',rule,group,items}|{state:'time'|'gone'|'lost'}}, or null when it could not be read. A person who only
// got it because nobody else opened it (the next person) has the records that rang for them; the whole list only when the list itself rang.
export async function ownForPerson(db,me,subjects,now,may) {
  const rung=new Set(subjects.map(s=>/^OWN:([a-z0-9_]+):/.exec(s)?.[1]).filter(Boolean)), own=await readOwn(db);
  if(!own.known) return own.missing ? {} : null;
  const mine=a=>(a.people||[]).some(p=>String(p).toLowerCase()===me), out={}, isTime=a=>whenRow(a.rule.when).group==='time';
  for(const k of rung) out[k]={state:'gone'};
  const list=own.list.filter(a=>rung.has(a.alert) || mine(a)), records=list.filter(a=>!isTime(a) && may(a.rule));
  for(const a of list) if(isTime(a)) out[a.alert]={state:'time'};
  if(!records.length) return out;
  const facts=await ownFacts(db,records.map(a=>a.rule));
  for(const a of records) {
    const group=whenRow(a.rule.when).group;
    if(facts.lost.has(group) || (group==='order' && facts.look===null)) { out[a.alert]={state:'lost'}; continue; }
    const items=ownItems(a.alert,a.rule,facts,now).filter(i=>i.by<=knownTo(a.rule,facts,now) && (mine(a) || subjects.includes('OWN:'+a.alert+':list') || subjects.includes(ownSubject(a.alert,a.rule,i))));
    out[a.alert]={state:'open',rule:a.rule,group,items};
  }
  return out;
}

// ── the screen
// What is late right now, or null when that is not known. rang = how many of them rang already, held = how many were kept off the phones.
const lateNow=(alert,rule,facts,now)=>{
  const group=whenRow(rule.when).group;
  if(group==='time') return [];
  if(facts.lost.has(group) || (group==='order' && facts.look===null)) return null;
  return ownItems(alert,rule,facts,now).filter(i=>i.by<=knownTo(rule,facts,now)).map(i=>({...i,name:ownMark(alert,rule,i)}));
};
const screenMarks=async (db,names)=>names.length ? readMarks(db,names).catch(()=>new Set()) : new Set();
const nowOf=(late,marks,since)=>late && {n:late.length,rang:late.filter(i=>marks.has(i.name)).length,held:late.filter(i=>!marks.has(i.name) && marks.has(heldMark(i.name,since))).length,
  list:late.slice(0,shownNow).map(i=>({label:i.label,url:i.url,start:i.start,by:i.by}))};
// Which facts the Hub is told about at all. Without them the alert can be saved, and it starts by itself when they arrive.
const blindTo=orders=>[['queue','queue'],['boxes','orange'],['te','te']].filter(([,k])=>!orders.some(o=>o[k]?.some(v=>v.value!=='x'))).map(([name])=>name);
// looked = when the Hub last saw the orders, only when that is too long ago (0 = never).
export async function ownView(db,now=Date.now()) {
  const [team,own]=await Promise.all([teamWithRights(db),readOwn(db,true)]);
  if(!team.ok || !own.known) return {ok:false,why:own.missing ? 'not_ready' : 'read'};
  const facts=await ownFacts(db,[{when:'load_date'},...own.list.filter(a=>!a.away).map(a=>a.rule)]), may={};   // the list still shows when they cannot be read
  for(const needs of ['orders','bills','work']) may[needs]=team.people.filter(p=>p.can[needs]).map(p=>p.id);
  const late=new Map(own.list.filter(a=>!a.away).map(a=>[a.alert,lateNow(a.alert,a.rule,facts,now)])), marks=await screenMarks(db,own.list.flatMap(a=>(late.get(a.alert)||[]).flatMap(i=>[i.name,heldMark(i.name,a.on_since)])));
  const rows=own.list.map(a=>({alert:a.alert,version:a.version,on:a.on,away:a.away,rule:a.rule,people:a.people,next:a.next,changed_at:a.changed_at,
    cannot:[...a.people,...a.next].filter(id=>!may[ownNeeds(a.rule)].includes(id)),now:nowOf(late.get(a.alert)||null,marks,a.on_since)}));
  return {ok:true,rows,may,blind:facts.lost.has('order') || facts.look===null ? [] : blindTo(facts.orders),unread:facts.lost.size>0,look:facts.look,looked:facts.lost.has('order') || facts.look>=now-freshFor ? null : facts.look||0,
    people:team.people.map(p=>({id:p.id,name:p.name})),names:Object.fromEntries(Object.entries(team.all).map(([id,p])=>[id,p.name]))};
}
// "If it were on now": what a rule finds before it is saved. alert = the one that is being changed, so what rang already is not counted as new.
export async function tryOwn(db,raw,now=Date.now(),alert='') {
  const {rule,error}=checkOwnRule(raw);
  if(error) return {ok:false,status:400,error};
  const facts=await ownFacts(db,[rule]), late=lateNow(isOwnKind(alert) ? alert : 'own_preview',rule,facts,now);
  if(!late) return {ok:false,status:503,error:facts.lost.size ? 'What is late could not be read right now. You can still save it.' : 'The Hub has not looked at the orders yet. You can still save it.'};
  return {ok:true,now:nowOf(late,isOwnKind(alert) ? await screenMarks(db,late.map(i=>i.name)) : new Set()),blind:whenRow(rule.when).group==='order' && blindTo(facts.orders).includes(rule.not),look:facts.look};
}
const changed='This alert was changed in another window. Look at it as it is now, then change it.';
// change = {alert ('' = a new one),key (the name the screen gave a new one),was (the version the screen shows),on,away,rule,people,next,
// look (the last look at the orders the screen counted with)}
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
  const nowIso=new Date(now).toISOString(), line=ownLine(prev?.alert||key||newOwnKey(()=>randomInt(1000000)/1000000),prev,c,me,nowIso);
  if(line.on_since===nowIso && whenRow(c.rule.when).group!=='time') {            // it is being switched on now
    const seen=await tryOwn(db,c.rule,now,line.alert), wait=seen.ok ? seen.now.n-seen.now.rang : 0;
    if(line.rule.old && !seen.ok) return refuse(seen.status,seen.error);          // with the ones that are late already
    if(line.rule.old && wait>OWN_OLD_MAX) return refuse(400,'That would send '+wait+' alerts at once. Switch it on for new ones only.');
    // What the Hub learns after the look his screen counted with is new to him: ON counts from that look (a screen of more than an hour ago does not count).
    const looks=[[seen.look,24],[change.look,1]].filter(([t,h])=>Number.isFinite(t) && t>now-h*3600000 && t<now).map(([t])=>t);
    if(looks.length && whenRow(c.rule.when).group==='order') line.on_since=new Date(Math.min(...looks)).toISOString();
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

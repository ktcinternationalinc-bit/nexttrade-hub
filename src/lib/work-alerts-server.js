// The three alerts of the Tasks and Rules, from the same 10-minute job as the other alerts (alert-watch-server.js). They are switched on or
// off, and people are added, only in Set-up → Alerts & messages. All three start switched off, and nothing is read while they are off.
//   task_started   the clock of a piece of work started: its people hear how long they have
//   task_due_soon  less than 2 hours left
//   task_late      its time is over: its people and the owner
// Each piece of work rings once per alert. Work on a calendar day (a CRM update, a pressed Done) is on "My tasks" and does not ring.
import { openWork, readCalendars, readIn, readSettings, worksOf } from './work-quality-server';
import { doorOf, timed } from './work-tasks';
import { MARKS_TABLE, whoGets } from './alert-rules';
import { canGet, mayGet, ownerId } from './alert-rules-server';
import { loadUserPermissions } from './server-permissions';
import { devicesOf, ringPeople } from './phone-alerts-server';
import { alertSubject, taskPush } from './phone-alerts';
import { dayStart, dueShown, etDay } from './work-quality';

export const taskKinds=['task_started','task_due_soon','task_late'];
export const soonMs=2*3600000;
const atOnce=20;
const at=value=>Date.parse(value||'')||0;
export const taskMark=(kind,item)=>(kind+':'+item.line+':'+(kind==='task_started' ? item.start : item.by)).slice(0,200);

// Which pieces of work ring now. Nothing from before the alert was switched on.
export function ringing(kind,items,since,now) {
  return items.filter(i=>timed(i.starts) && (kind==='task_started' ? i.start<=now && i.start>=since && i.by>now :
    kind==='task_due_soon' ? i.by>now && i.by-now<=soonMs && i.by>=since : i.by<=now && i.by>=since));
}
// What an alert about this piece of work is called in the list of alerts.
export const taskSubject=item=>alertSubject(taskPush('task_late',item,'',0));
// The work that is still open, by that name: only this is passed on to the next person. null = it could not be read.
// strict (v55.83-AJK): also null when the open work itself could not be read. Without it that case answers an empty list, which is
// safe for passing on (nothing is passed on) but would close every sleeping alert.
export async function openTasks(db,now,strict) {
  try {
    const [work,{ownView}]=await Promise.all([readCalendars(db).then(people=>openWork(db,people,[],now)),readSettings(db)]);
    if(strict && !work) return null;
    return new Map((work?.open||[]).map(item=>[taskSubject(item),{...item,ownView}]));
  } catch { return null; }
}
// Where the alert leads for each of these people: the record itself, or My tasks when their page shows this work, or Home. [[link, people]]
export async function taskLinks(db,item,ids) {
  const door=doorOf(item.url), groups=new Map();
  const opens=await Promise.all(ids.map(id=>door ? loadUserPermissions(db,id).then(c=>canGet(door,c),()=>false) : false));
  ids.forEach((id,i)=>{
    const link=opens[i] ? item.url : item.ownView && item.people.includes(id) ? '/?work=today' : '/';
    groups.set(link,[...(groups.get(link)||[]),id]);
  });
  return [...groups];
}

// one (v55.83-AMQ) = the one alert of the morning is ON: what started, came near or became late before 8 AM of this day is on that list. It is written down
// (the list reads it there), and no phone rings for it one by one.
const rangAt=(kind,item)=>kind==='task_started' ? item.start : kind==='task_due_soon' ? item.by-soonMs : item.by;
export async function taskAlerts(db,rules,env,now,claim,tooLate=()=>false,one=false) {
  const on=taskKinds.filter(k=>rules[k]?.on && rules[k].on_since);
  if(!on.length) return 0;
  const people=await readCalendars(db), [work,{ownView}]=await Promise.all([openWork(db,people,[],now),readSettings(db)]);
  if(!work) return 0;
  const found=on.flatMap(kind=>ringing(kind,work.open,at(rules[kind].on_since),now).map(item=>({kind,item,mark:taskMark(kind,item)})));
  if(!found.length) return 0;
  const marks=await readIn(new Set(found.map(f=>f.mark)),part=>db.from(MARKS_TABLE).select('mark').in('mark',part).order('mark'),30);   // 30 keep the address short
  const rung=new Set(marks.map(m=>m.mark)), fresh=found.filter(f=>!rung.has(f.mark));
  if(!fresh.length) return 0;
  const owner=await ownerId(db), works=worksOf(people), today=etDay(now), may={};
  for(const kind of on) may[kind]=rules[kind].people ? await mayGet(db,kind,rules[kind].people) : {};
  let count=0;
  for(const {kind,item,mark} of fresh) {
    if(count>=atOnce || tooLate()) break;                                 // the rest rings 10 minutes later
    if(!may[kind]) continue;
    const own=item.team.filter(id=>works(id,today,true)), base=kind==='task_late' && owner && !own.includes(owner) ? [...own,owner] : own;
    const to=whoGets(kind,rules[kind],base,{may:may[kind]}).people;
    if(!to.length) continue;
    // Everything is read first: a read that fails, or takes too long, leaves nothing written down, and it rings 10 minutes later.
    const [devices,links]=await Promise.all([devicesOf(db,to),taskLinks(db,{...item,ownView},to)]);
    if(tooLate()) break;
    if(!devices.ok || !(await claim(db,mark,kind,'TASK:'+item.task,to))) continue;
    const quietly=one && kind!=='task_due_soon' && rangAt(kind,item)<dayStart(today)+8*3600000;   // less than 2 hours left always rings
    const event=now+'-'+count;                                            // several links, one alert: opened by one of them is opened
    for(const [link,ids] of links)
      await ringPeople(db,ids,{...taskPush(kind,{...item,by:dueShown(item.by)},link,now),event,...(quietly ? {inlist:true} : {})},env,{subs:quietly ? [] : devices.subs.filter(s=>ids.includes(s.user_id))});
    count++;
  }
  return count;
}

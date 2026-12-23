// The three alerts of the Tasks and Rules, from the same 10-minute job as the other alerts (alert-watch-server.js). They are switched on or
// off, and people are added, only in Set-up → Alerts & messages. All three start switched off, and nothing is read while they are off.
//   task_started   the clock of a piece of work started: its people hear how long they have
//   task_due_soon  less than 2 hours left
//   task_late      its time is over: its people and the owner
// Each piece of work rings once per alert. Work on a calendar day (a CRM update, a pressed Done) is on "My tasks" and does not ring.
import { openWork, readCalendars, readIn, worksOf } from './work-quality-server';
import { timed } from './work-tasks';
import { MARKS_TABLE, whoGets } from './alert-rules';
import { canGet, mayGet, ownerId } from './alert-rules-server';
import { loadUserPermissions } from './server-permissions';
import { devicesOf, ringPeople } from './phone-alerts-server';
import { alertSubject, taskPush } from './phone-alerts';
import { etDay } from './work-quality';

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
export async function openTasks(db,now) {
  try {
    const work=await openWork(db,await readCalendars(db),[],now);
    return work ? new Set(work.open.map(taskSubject)) : new Set();
  } catch { return null; }
}
// Who can open the order itself. Everybody else gets the same alert with a link to their own page.
async function opensOrders(db,ids) {
  const list=await Promise.all(ids.map(id=>loadUserPermissions(db,id).then(c=>canGet('orders',c) ? id : null,()=>null)));
  return new Set(list.filter(Boolean));
}

export async function taskAlerts(db,rules,env,now,claim,tooLate=()=>false) {
  const on=taskKinds.filter(k=>rules[k]?.on && rules[k].on_since);
  if(!on.length) return 0;
  const people=await readCalendars(db), work=await openWork(db,people,[],now);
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
    // First which phones: a read that fails leaves nothing written down, and it rings 10 minutes later.
    const devices=await devicesOf(db,to);
    if(!devices.ok || !(await claim(db,mark,kind,'TASK:'+item.task,to))) continue;
    const of=ids=>({subs:devices.subs.filter(s=>ids.includes(s.user_id))});
    const orders=/^\/\?order=/.test(item.url||'') ? await opensOrders(db,to) : null;
    const direct=orders ? to.filter(id=>orders.has(id)) : to, rest=orders ? to.filter(id=>!orders.has(id)) : [];
    const event=now+'-'+count;                                            // two links, one alert: opened by one of them is opened
    if(direct.length) await ringPeople(db,direct,{...taskPush(kind,item,item.url,now),event},env,of(direct));
    if(rest.length) await ringPeople(db,rest,{...taskPush(kind,item,'',now),event},env,of(rest));
    count++;
  }
  return count;
}

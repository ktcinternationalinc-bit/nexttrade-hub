// The three alerts of the Tasks and Rules, from the same 10-minute job as the other alerts (alert-watch-server.js). They are switched on or
// off, and people are added, only in Set-up → Alerts & messages. All three start switched off, and nothing is read while they are off.
//   task_started   the clock of a piece of work started: its people hear how long they have
//   task_due_soon  less than 2 hours left
//   task_late      its time is over: its people and the owner
// Each piece of work rings once per alert. Work on a calendar day (a CRM update, a pressed Done) is on "My tasks" and does not ring.
import { openWork } from './work-quality-server';
import { timed } from './work-tasks';
import { MARKS_TABLE, whoGets } from './alert-rules';
import { canGet, mayGet, ownerId } from './alert-rules-server';
import { loadUserPermissions } from './server-permissions';
import { ringPeople } from './phone-alerts-server';
import { taskPush } from './phone-alerts';
import { etDay } from './work-quality';

export const taskKinds=['task_started','task_due_soon','task_late'];
export const soonMs=2*3600000;
const atOnce=20;
const at=value=>Date.parse(value||'')||0;
export const taskMark=(kind,item)=>(kind+':'+item.task+'|'+item.label+':'+(kind==='task_started' ? item.start : item.by)).slice(0,200);

// Which pieces of work ring now. Nothing from before the alert was switched on.
export function ringing(kind,items,since,now) {
  return items.filter(i=>timed(i.starts) && (kind==='task_started' ? i.start<=now && i.start>=since && i.by>now :
    kind==='task_due_soon' ? i.by>now && i.by-now<=soonMs && i.by>=since : i.by<=now && i.by>=since));
}
// Who can open the order itself. Everybody else gets the same alert with a link to their own page.
async function opensOrders(db,ids) {
  const list=await Promise.all(ids.map(id=>loadUserPermissions(db,id).then(c=>canGet('orders',c) ? id : null,()=>null)));
  return new Set(list.filter(Boolean));
}

export async function taskAlerts(db,rules,env,now,claim,tooLate=()=>false) {
  const on=taskKinds.filter(k=>rules[k]?.on && rules[k].on_since);
  if(!on.length) return 0;
  const work=await openWork(db,[],[],now);
  if(!work) return 0;
  const found=on.flatMap(kind=>ringing(kind,work.open,at(rules[kind].on_since),now).map(item=>({kind,item,mark:taskMark(kind,item)})));
  if(!found.length) return 0;
  const {data:marks,error}=await db.from(MARKS_TABLE).select('mark').in('mark',found.map(f=>f.mark)).limit(1000);
  if(error || !Array.isArray(marks)) return 0;
  const rung=new Set(marks.map(m=>m.mark)), fresh=found.filter(f=>!rung.has(f.mark)).slice(0,atOnce);
  if(!fresh.length) return 0;
  const ids=[...new Set(fresh.flatMap(f=>f.item.team))];
  const [people,away,owner]=await Promise.all([
    db.from('users').select('id').eq('active',true).in('id',ids).limit(300),
    db.from('attendance_calendar_30').select('person').eq('day',etDay(now)).limit(300),
    ownerId(db)
  ]);
  if(people.error || away.error || !Array.isArray(people.data) || !Array.isArray(away.data)) return 0;
  const gone=new Set(away.data.map(a=>a.person)), here=new Set(people.data.map(p=>p.id).filter(id=>!gone.has(id)));
  const may={};
  for(const kind of on) may[kind]=rules[kind].people ? await mayGet(db,kind,rules[kind].people) : {};
  let count=0;
  for(const {kind,item,mark} of fresh) {
    if(tooLate()) break;                                                  // the rest rings 10 minutes later
    if(!may[kind]) continue;
    const own=item.team.filter(id=>here.has(id)), base=kind==='task_late' && owner && !own.includes(owner) ? [...own,owner] : own;
    const to=whoGets(kind,rules[kind],base,{may:may[kind]}).people;
    if(!to.length || !(await claim(db,mark,kind,'TASK:'+item.task,to))) continue;
    const orders=/^\/\?order=/.test(item.url||'') ? await opensOrders(db,to) : null;
    const direct=orders ? to.filter(id=>orders.has(id)) : to, rest=orders ? to.filter(id=>!orders.has(id)) : [];
    if(direct.length) await ringPeople(db,direct,taskPush(kind,item,item.url,now),env,{});
    if(rest.length) await ringPeople(db,rest,taskPush(kind,item,'',now),env,{});
    count++;
  }
  return count;
}

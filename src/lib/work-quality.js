// One Quality grade (quality, accuracy and timeliness together), from December 14, 2026. Pure rules: no database, no current time.
// Earlier dates keep the separate grades in work-grades.js. Nothing here changes a grade that ends before the start date.
import { nyLocalToUtcMs } from './order-lifecycle';
import { shift } from './supervisor-time';

export const qualityStart='2026-12-14';
export const startWords=new Date(qualityStart+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long',day:'numeric',year:'numeric'});
// The owner's shares of 25 December 2026, for every period from the start date. Efficiency left on 24 December, because Productivity covers it.
export const qualityWeights={attendance:35,productivity:30,quality:35};
export const qualityParts={tickets:35,duties:35,mistakes:30};
export const responseShares={alerts:10,messages:5};
// Max, 26 December 2026: "Answering messages on time. Part of quality ... Group messages must count as well. This should be worth more than 5%".
// For messages sent from this day (Eastern) on; earlier ones keep the rule they were sent under, so nobody loses for a rule that did not exist.
export const answersStart='2026-12-28';
export const answersShare=15;
// Max, the same day: "It should continue to lose points until resolved. Manager who received message should also be punished if not answered
// within 48 hours". A message that is still not answered is one more zero on every further workday. After 48 hours (by the clock) the manager
// of that person, when the message went to the manager too, gets a zero as well, with a quarter of the weight of a message.
export const answerLateHours=48;
export const answerManager=0.25;
// Max, 26 December 2026: "if I have to send a message because of issue with order or bill or whatever, it is a negative to the owner and
// slightly affects the manager". Points off Quality on the day of the message, and more and more once a full workday of eight work hours has
// passed, until it is solved. The manager loses his share of the same points.
// Max, 29 December 2026, asked whether the problems of 27 December cost points too: "from dec 27th for all". (Messages keep their own first day.)
export const problemsStart='2026-12-27';
export const problemCost=50;
export const problemManager=0.25;
// Max, 29 December 2026: "i should be able to add more than 1 person to a problem ... they all should be penalized or rewarded for fixing". Everybody who is
// responsible loses the full points. Solved quickly, a part of the first day's points comes back, for each of them: [work hours, points]. The numbers are
// here and nowhere else. They stay below problemCost, so having a problem never pays.
export const problemBack=[[2,40],[8,25]];
export const pointsBack=minutes=>problemBack.find(([hours])=>minutes<=hours*60) ?? null;
// v55.83-AMZ. Solved after 8 work hours it cost 25 points, one minute later 100. Max, 30 December 2026: "letting it rise gradually over another period of
// 8 hours". So this is what a solved problem costs in all, by the work minutes until it was solved: 10, then 25, from 8 work hours on evenly more with
// every minute, 100 at 16 work hours (what two whole days always cost), and 50 more for every further 8 work hours, evenly as well.
export function problemPoints(minutes) {
  const back=pointsBack(minutes);
  if(back) return problemCost-back[1];
  const [hours,points]=problemBack.at(-1), full=hours*60, least=problemCost-points;
  return minutes<2*full ? least+(2*problemCost-least)*(minutes-full)/full : problemCost*minutes/full;
}
// While it is open the first day costs the whole problemCost, and more only when the line above is higher than that. Solving it never costs more than leaving it open.
export const problemOpen=minutes=>Math.max(problemCost,problemPoints(minutes));
// The same rule in words, for every page that explains it.
const slow=problemBack.at(-1)[0];
export const problemWords='While it is open, the first day costs '+problemCost+' points. '+problemBack.map(([hours,points])=>'Solved within '+hours+' work hours, '+points+' of them come back: it cost '+(problemCost-points)+' in all.').join(' ')
  +' After that it costs a little more with every work minute, evenly: '+problemPoints(slow*90)+' in all after '+1.5*slow+' work hours, '+problemPoints(slow*120)+' after '+2*slow+', and '+problemCost+' more for every further '+slow+' work hours. Nights, Sundays and days off do not count.';
// what the grade pages say behind the points of such a day
export const problemState=r=>r.back ? 'solved '+(r.within ? 'within '+r.within : 'after '+r.after)+' work hours: '+Math.round(r.back*100)/100+' of '+Math.round((r.cost+r.back)*100)/100+' points came back' : !r.solved ? 'still open' : r.waits ? 'waiting to be confirmed' : 'solved';
export const partNames={tickets:'Tickets',duties:'Responsibilities',mistakes:'Mistakes',alerts:'Alert updates',messages:'Messages'};
// Everyone starts with one item handled acceptably, so ten good items beat one and a single bad item cannot ruin a grade.
export const okayScore=85;
// Workdays allowed for a ticket without a due date.
export const priorityDays={critical:1,high:3,medium:5,low:10};
export const mistakeCost={bill_reopened:5,invoice_reopened:10,check_failed:5};
export const minimumChecks=5;
// The manager's score for one person on one day, 0 to 10. No score, or 5, changes nothing.
// Saved as (score - 5) x 5. The owner wants a score he takes the time to give to count five times as much:
// every step away from 5 moves that day's whole grade by 25 points.
export const scoreStrength=5;
export const gradeMove=points=>points*scoreStrength;
export const scoreOf=points=>points/5+5;
export const pointsOf=score=>(score-5)*5;
export const isDayPoints=points=>Number.isInteger(points) && Math.abs(points)<=25 && points%5===0;

const HOUR=3600000;
const wall=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',hourCycle:'h23',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});

// Eastern calendar helpers. A date is always 'YYYY-MM-DD', a moment is always milliseconds.
export function etDay(ms) { return wall.format(ms).slice(0,10); }
export function etHour(ms) { const [h,m]=wall.format(ms).slice(11).split(':').map(Number); return h+m/60; }
// The end of a day is shown as 11:59 PM of that day, not as midnight of the next one.
export function dueShown(ms) { return ms===dayStart(etDay(ms)) ? ms-60000 : ms; }
// The same few days are asked thousands of times for one page, and each answer is slow to work out: remember it.
const starts=new Map();
export function dayStart(date) {
  let at=starts.get(date);
  if(at===undefined) {
    if(starts.size>=4000) starts.clear();
    starts.set(date,at=nyLocalToUtcMs(date+' 00:00:00'));
  }
  return at;
}
export function dayEnd(date) { return dayStart(shift(date,1)); }
export function isSunday(date) { return new Date(date+'T12:00:00Z').getUTCDay()===0; }

const everyDay=()=>true;
// Elapsed hours. Sunday's hours are left out unless the rule counts them, and so is a day when nobody who answers for the work was there.
export function hoursBetween(from,to,sunday=false,here=everyDay) {
  if(!(to>from)) return 0;
  let total=0, at=from;
  while(at<to) {
    const date=etDay(at), end=Math.min(to,dayEnd(date));
    if((sunday || !isSunday(date)) && here(date)) total+=end-at;
    at=end;
  }
  return total/HOUR;
}
export function addHours(from,hours,sunday=false) {
  if(sunday) return from+hours*HOUR;
  let left=hours*HOUR, at=from;
  for(;;) {
    const date=etDay(at), end=dayEnd(date);
    if(isSunday(date)) { at=end; continue; }
    if(left<=end-at) return at+left;
    left-=end-at;
    at=end;
  }
}
// A short clock that runs out in the evening or at night ends at 10 AM instead.
export function daytime(ms,sunday=false) {
  const hour=etHour(ms);
  if(hour>=10 && hour<19) return ms;
  let date=etDay(ms);
  if(hour>=19) date=shift(date,1);
  if(!sunday && isSunday(date)) date=shift(date,1);
  return nyLocalToUtcMs(date+' 10:00:00');
}

// The time ends on a day when nobody who answers for it is there: it ends at the same hour of the next day somebody is there.
export function dueWith(due,here=everyDay,sunday=false) {
  if(!Number.isFinite(due)) return due;
  const midnight=due===dayStart(etDay(due)), date=midnight ? shift(etDay(due),-1) : etDay(due);
  if(here(date) || (!sunday && isSunday(date))) return due;
  for(let next=shift(date,1), i=0;i<60;next=shift(next,1), i++)
    if(here(next) && (sunday || !isSunday(next))) return midnight ? dayEnd(next) : due+dayStart(next)-dayStart(date);
  return due;
}

// Points come off every hour until the work is done, faster after the first day.
export function lateScore(hours,rate=2,rateAfter=4) {
  if(!(hours>0)) return 100;
  const slow=Math.min(24,hours);
  return Math.max(0,100-rate*slow-rateAfter*(hours-slow));
}

// One result per day. Finished on time earns one full result. Late work earns a lower result each day until it is done.
// Work finished on a Sunday or a day off, before any hour counted as late, is on time.
export function resultDays({due,done,now,sunday=false,rate,rateAfter,here=everyDay,beforeDay=false}) {
  if(!Number.isFinite(due)) return [];
  const floor=dayStart(qualityStart);
  if(done!=null && (beforeDay ? done<due : done<=due || (due>=floor && done<=now && !hoursBetween(due,done,sunday,here)))) return done>=floor ? [[etDay(done),100]] : [];
  if(beforeDay && done===due && done>=floor && here(etDay(done))) return [[etDay(done),lateScore(1,rate,rateAfter)]];
  const stop=done!=null && done<=now ? done : now, start=Math.max(due,floor);
  const out=[];
  if(!(stop>start)) return out;
  for(let date=etDay(start);dayStart(date)<stop;date=shift(date,1)) {
    if((!sunday && isSunday(date)) || !here(date)) continue;
    const at=Math.min(stop,dayEnd(date));
    if(at>start) out.push([date,lateScore(Math.max(beforeDay ? 1 : 0,hoursBetween(start,at,sunday,here)),rate,rateAfter)]);
  }
  return out;
}

export function average(list) { return list.length ? list.reduce((a,b)=>a+b,0)/list.length : null; }
export function withOkay(list) { return list.length ? (list.reduce((a,b)=>a+b,0)+okayScore)/(list.length+1) : null; }
// The built-in ticket of a day. It is left out when every ticket of that day is late and untouched: doing nothing earns nothing.
export const freeTicket=list=>list.length>0 && !list.every(untouched);
export function ticketDay(list) { return freeTicket(list) ? withOkay(list.map(t=>t.score)) : average(list.map(t=>t.score)); }
function weighted(parts,weights) {
  let sum=0, weight=0;
  for(const [key,w] of Object.entries(weights)) {
    if(!Number.isFinite(parts[key])) continue;
    sum+=parts[key]*w;
    weight+=w;
  }
  return {weight,points:weight ? sum/weight : null};
}

// ── tickets ──
// Late, and no update for more than the two workdays allowed: nobody touched it, so it earns nothing.
export const untouched=t=>t.late>0 && t.silent>2;
export function ticketScore({updated,silent,late}) {
  if(untouched({silent,late})) return 0;
  const base=updated ? 100 : silent<=2 ? 85 : Math.max(0,85-25*(silent-2));
  return late && silent>2 ? 0 : Math.max(0,base-20*late);
}
export function deadlineScore(t) {
  if(!t.late) return t.closed ? 100 : null;
  return t.silent>2 ? 0 : Math.max(0,60-10*t.late);
}
export function workdayAfter(date,count,works=d=>!isSunday(d)) {
  let left=count;
  while(left>0) { date=shift(date,1); if(works(date)) left--; }
  return date;
}
export function workdaysBetween(from,to,works=d=>!isSunday(d)) {
  let count=0;
  for(let date=shift(from,1);date<=to;date=shift(date,1)) if(works(date)) count++;
  return count;
}

// states = every recorded owner, due date and phase of one ticket, oldest first: {day,owner,due,phase}.
// updates = Set of 'person/day' with real work by that person. works(person,date) = that person is scheduled that day.
// A due date can be moved until it passes. After that the ticket stays late until it is closed or gets another owner.
// A new owner, or a reopened ticket, gets the normal days for its priority when the old due date has already passed.
// "Resolved" is not "Closed": the ticket still needs its owner (it is recorded as excluded, but keeps the owner's name).
// Two rules of the new grade only (grade5-server.js); without them everything is as before:
//   later = {before,due}: a due date before the one day is taken as the other. Until then the ticket only counts when it is closed, as closed in time.
//   rests(date) = the ticket waits for somebody outside that day, a vendor who has to answer. It does not count, and its clock begins after it.
export function ticketDays({made,priority,states,updates,works,today,later=null,rests=()=>false}) {
  const out=[];
  const allowed=priorityDays[String(priority||'').toLowerCase()]??priorityDays.medium;
  const fallback=workdayAfter(made,allowed);
  let owner=null, phase=null, since=null, due=null, last=null, moved=false, rested='';
  const changes=new Map();
  for(const s of states) {
    if(!changes.has(s.day)) changes.set(s.day,[]);
    changes.get(s.day).push(s);
  }
  const first=states[0]?.day;
  if(!first) return out;
  const opening=shift(qualityStart,-1);
  for(let date=first;date<=today;date=shift(date,1)) {
    // Who closed it that day, with the dates of that moment: opening it again later the same day changes nothing for them.
    const closings=new Map(), before=out.at(-1);
    for(const s of changes.get(date)||[]) {
      const own=s.due||fallback, old=!!later && own<later.before, next=old ? later.due : own, now=s.phase==='excluded' && s.owner ? 'open' : s.phase;
      if(phase==='open' && now==='closed') { if(owner && !closings.has(owner)) closings.set(owner,{due,since,last,moved}); }
      else if(s.owner!==owner || (phase!=='open' && now==='open')) {
        owner=s.owner; since=date; last=date;
        moved=old && !(next<date);
        due=next<date && date>=qualityStart ? workdayAfter(date,allowed) : next;
      } else if(now==='open' && !(due<date)) { due=next; moved=old; }
      phase=now;
    }
    const answers=closings.size ? [...closings].map(([person,then])=>({person,closed:true,...then})) : phase==='open' && owner ? [{person:owner,closed:false,due,since,last,moved}] : [];
    for(const a of answers) {
      const updated=a.closed || updates.has(a.person+'/'+date) || a.since===date;
      if(updated && !a.closed) last=date;
      if((a.moved && date<later.due) || rests(date)) {
        if(!a.closed) { rested=date; continue; }
        if(a.due<date) a.due=date;
      }
      if(date<qualityStart || !works(a.person,date)) {
        // Closed on a Sunday or a day off: finished work. On time it counts as such, late it ends the late days without a new one.
        if(a.closed && date>=qualityStart) {
          if(date<=a.due) out.push({person:a.person,date,due:a.due,updated:true,silent:0,late:0,closed:true,last:date,score:100});
          else if(before?.person===a.person) before.closed=true;
        }
        continue;
      }
      // An old ticket starts clean on the first graded day. A ticket handed over late starts clean for the new owner.
      const scheduled=d=>works(a.person,d), seen=updated ? date : [a.last,opening,rested].sort().at(-1);
      const base=[a.due,a.since<qualityStart ? opening : a.since,rested].sort().at(-1);
      const late=date>a.due ? workdaysBetween(base,date,scheduled) : 0, silent=workdaysBetween(seen,date,scheduled);
      // Today is still open: a missing update only counts once the day has ended.
      const waiting=date===today && !updated;
      // A missed deadline is already known when the next workday starts. Updating it
      // today must never make its score worse than leaving it alone.
      const facts={updated,silent:waiting ? Math.max(0,silent-1) : silent,late};
      out.push({person:a.person,date,due:a.due,...facts,closed:a.closed,last:seen,score:ticketScore(facts)});
    }
  }
  return out;
}

// ── orders: one clock per order, built from what the Hub saw every 15 minutes ──
// A load value is 'YYYY-MM-DD HH:MM', or only the date when no hour was typed (then the whole day counts).
export function loadMoment(value) {
  if(!value) return null;
  return value.length>10 ? nyLocalToUtcMs(value+':00') : dayEnd(value);
}
// Turn a list of changes into periods: {value, from, to, first}. first = already there when the Hub looked the first time.
export function spans(changes=[]) {
  return changes.map((c,i)=>({value:c.value||'',from:c.at,to:changes[i+1]?.at??null,first:i===0}));
}
// The first moment a step was done, and whether that moment was really seen. A correction later never takes the first time away.
// back = each time it was put back: [from, until it was done again or null].
export function firstDone(changes,ok) {
  let hit=null;
  for(const s of spans(changes)) {
    const open=hit?.back.at(-1), away=open && open[1]===null;
    if(ok(s.value)) { if(!hit) hit={at:s.from,proven:!s.first,back:[]}; else if(away) open[1]=s.from; }
    else if(hit && !away) hit.back.push([s.from,null]);
  }
  return hit;
}
// The load dates from one moment on, as if the one of that moment was typed then.
function loadSince(load,from) {
  const value=spans(load).findLast(s=>s.from<=from)?.value||'';
  return [{at:0,value:''},{at:from,value},...(load||[]).filter(c=>c.at>from)];
}
const missed=item=>item.done==null || item.done>item.due;
const clockDue=(rule,start)=>{
  const due=addHours(start,rule.hours,rule.sunday);
  return rule.night ? daytime(due,rule.sunday) : due;
};
const depositDone=v=>v==='yes' || v==='na';

// The clock stands still while the customer has not paid: it starts again when the deposit is in. until = done, or the date was changed: what
// happens after that moment changes nothing. A wait that begins when the time is already over (out) does not take the miss away.
function depositHold(order,rule,start,until,last) {
  let due=Math.min(clockDue(rule,start),last);
  for(const s of spans(order.deposit)) {
    if(s.value!=='no' || (s.to!=null && s.to<=start)) continue;
    if(s.from>=until) break;
    if(s.from>=due && s.from>start) return {due,out:s.from};
    if(s.to==null) return {due:last};
    due=Math.min(clockDue(rule,s.to),last);
  }
  return {due};
}

// Walk the load dates of one order. finished = the moment the work was done, or null.
function loadClock(order,rule,finished,{moving,hold}) {
  const items=[], list=spans(order.load);
  let start=null;
  for(let i=0;i<list.length;i++) {
    const s=list[i];
    if(!s.value) { start=null; continue; }
    start??=s.from;
    const deposit=rule.done==='deposit_answer';
    const loading=deposit ? dayStart(s.value.slice(0,10)) : loadMoment(s.value);
    // Done before the Hub wrote down any load date of this order: nobody knows when it was typed, so only the loading hour can be checked.
    if(s.first && rule.starts!=='loading' && finished!=null && finished<=s.from)
      return finished<=loading ? [{start:finished,due:loading,done:finished}] : [];
    const end=order.ended!=null && (s.to==null || order.ended<s.to) ? order.ended : s.to;
    let due, out=null;
    if(rule.starts==='loading') {
      due=deposit ? loading : rule.dayEnd ? dayEnd(s.value.slice(0,10)) : rule.restsSunday ? addHours(loading,rule.hours) : loading+rule.hours*HOUR;
      // Already past when it was typed. The clock never ends before that: a wrong date put right the same day costs nothing.
      // First look of the Hub: nobody knows what stood there before.
      if(!deposit && due<s.from) {
        if(s.first && finished!=null && finished>due && finished<=s.from) return items;
        if(finished==null || finished>due) due=rule.dayEnd && !s.first ? dayEnd(etDay(s.from)) : s.from;
      }
    } else {
      const last=rule.beforeLoading && loading>start ? loading : Infinity;
      if(hold) ({due,out=null}=depositHold(order,rule,start,Math.min(finished??Infinity,end??Infinity),last));
      else due=Math.min(clockDue(rule,start),last);
    }
    if(out!=null) { items.push({start,due,done:out}); start=out; i--; continue; }   // late, and then the customer had to pay first: a new clock from there
    const removed=end!=null && (i===list.length-1 || !list[i+1].value || end===order.ended);
    if(finished!=null && (end==null || finished<=end)) {
      items.push({start,due,done:Math.max(finished,start<due ? start : 0)});
      return items;
    }
    if(end==null) { if(Number.isFinite(due)) items.push({start,due,done:null}); return items; }
    if(moving && (deposit ? end<due : end<=due)) { if(removed) start=null; continue; }          // the date was moved in time
    if(moving) { items.push({start,due,done:end}); start=null; continue; } // moved too late: the miss stays, a new clock starts
    if(removed) { if(end>due) items.push({start,due,done:end}); start=null; continue; }  // out in time: no miss, no credit
    if(end>due) { items.push({start,due,done:finishedLater(list,i,finished,order)}); return items; }
  }
  return items;
}
// The work stays open across later changes of the date: it ends when it is done or when the date is taken out.
function finishedLater(list,i,finished,order) {
  let out=null;
  for(let k=i+1;k<list.length;k++) if(!list[k].value) { out=list[k].from; break; }
  if(order.ended!=null && (out==null || order.ended<out)) out=order.ended;
  return finished!=null && (out==null || finished<out) ? finished : out;
}

// order = {load,deposit,orange:[{at,value}], left, inProcess, shipped, unseen, back, sent, shippedDay, invoiced, papers, papersNotNeeded, papersUnproven, papersUnseen, ended}
// left, inProcess, shipped = the first time. back = when a step was put back. sent = the last time it shipped, null while it is put back.
// v55.83-AMZ: on 30 December 2026, 11:30 AM New York, the Warehouse stopped asking orders inside Canada for the export boxes, and the Hub saw six orders lose
// them in one moment. Nobody had to fill in those boxes, so a check that ended in that very moment counts for nobody. Every other box check stays.
const boxesTakenOff=Date.parse('2026-12-30T16:30:22.126Z');
export function orderItems(order,rule,now) {
  const known=m=>m!=null && m<=now ? m : null;
  const step={left_pending:'left',in_process:'inProcess',shipped:'shipped'}[rule.done], unseen=name=>!!order.unseen?.includes(name);
  // Done before the Hub's first look at this order, nobody knows when: it can be on time, never late.
  if(step && unseen(step)) return orderItems({...order,unseen:order.unseen.filter(n=>n!==step)},rule,now).filter(i=>!(i.done===order[step] && i.done>i.due));
  // Put back later: a new clock from that moment, never shorter than that day. Only a miss counts, because the first time already earned its result.
  // Shipped is asked again only when the loading day was still to come.
  const again=(back,options)=>(back||[]).flatMap(([from,to])=>{
    const end=dayEnd(etDay(from));
    return loadClock({...order,load:loadSince(order.load,from)},rule,known(to),options)
      .filter(i=>rule.done!=='shipped' || i.due>end).map(i=>({...i,due:Math.max(i.due,end)})).filter(missed);
  });
  if(['load_date','loading'].includes(rule.starts)) {
    if(rule.done==='left_pending') return [...loadClock(order,rule,known(order.left),{moving:false}),...again(order.back?.left,{moving:false})];
    if(rule.done==='in_process') {
      const hold=!!rule.waitsDeposit;
      return [...loadClock(order,rule,known(order.inProcess),{moving:true,hold}),...again(order.back?.inProcess,{moving:true,hold})];
    }
    if(rule.done==='shipped') return [...loadClock(order,rule,known(order.shipped),{moving:true}),...again(order.back?.shipped,{moving:true})];
    if(rule.done==='deposit_answer') {
      // Moving the truck to a different hour on the same date does not open a second clock.
      const load=(order.load||[]).map(s=>({...s,value:s.value?.slice(0,10)||''}))
        .filter((s,i,list)=>!i || s.value!==list[i-1].value);
      const answer=firstDone((order.deposit||[]).filter(d=>d.at<=now),depositDone);
      const items=loadClock({...order,load},rule,answer?.at??null,{moving:true})
        .filter(item=>!(answer && !answer.proven && answer.at>=item.due));   // already filled when the Hub first looked
      // A correction on the load date does not give a second, later deadline.
      const undone=(answer?.back||[]).flatMap(([from,to])=>loadClock({...order,load:loadSince(load,from)},rule,known(to),{moving:true}))
        .filter(i=>i.start<i.due && (i.done==null || i.done>=i.due));
      return [...items,...undone].filter(item=>{
        if(item.due<dayStart(qualityStart)) return false;
        // "No" is an honest answer while the order waits. It becomes a miss only when the order leaves without the deposit.
        const then=spans(order.deposit).findLast(s=>s.from<item.due)?.value, left=known(order.shipped);
        return !(then==='no' && (left==null || left>(item.done??Infinity)));
      }).map(item=>({...item,beforeDay:true}));
    }
    return [];
  }
  if(rule.starts==='shipped') {
    if(order.ended!=null) return [];                                       // cancelled, or no longer in the warehouse list
    if(order.sent===null) return [];                                       // put back: not shipped now
    // Put back and shipped again on paper only, with the same shipping day: the clock of the first time goes on.
    const same=order.shipped!=null && order.shippedDay===etDay(order.shipped);
    const pressed=known(same ? order.shipped : order.sent??order.shipped);
    const byDate=order.shippedDay ? dayEnd(order.shippedDay) : null;
    if((pressed==null || unseen('shipped')) && (byDate==null || byDate>now)) return [];   // not shipped, or nobody knows when
    const start=Math.min(...[pressed,byDate].filter(m=>m!=null));
    if(start<dayStart(rule.shippedSince||'2026-12-01')) return [];
    let due=addHours(start,rule.hours,rule.sunday);
    const papers=order.papersNotNeeded ? start : known(order.papers);
    let done=null, back=[], taken=false;
    if(rule.done==='orange') {
      if(!order.orange?.length || order.orange.at(-1).value==='x') return [];
      const filled=firstDone(order.orange,v=>v==='0');
      if(filled && !filled.proven && filled.at>due) return [];
      due=Math.max(due,order.orange[0].at);                                // the Hub never saved these boxes before its first look
      done=known(filled?.at??null);
      taken=filled?.at===boxesTakenOff;
      back=(filled?.back??[]).filter(([,to])=>to!==boxesTakenOff);
    } else if(rule.done==='invoice') done=known(order.invoiced);
    else {
      if(order.papersUnproven) return [];                                  // marked Yes, but nobody saw when
      if(order.papersUnseen && papers==null) return [];                    // the Hub cannot see this box: nobody loses for that
      if(rule.done==='docs') done=papers;
      else if(rule.done==='invoice_docs') done=papers!=null && known(order.invoiced)!=null ? Math.max(papers,order.invoiced) : null;
      else return [];
    }
    return [...(taken ? [] : [{start,due,done:done==null ? null : Math.max(done,start)}]),
      ...back.map(([from,to])=>({start:from,due:addHours(from,rule.hours,rule.sunday),done:known(to)})).filter(missed)];
  }
  return [];
}

// Money or a bill that arrived. loading = the loading moment of its order, when there is one.
export function arrivalItem({arrived,done,loading},rule) {
  let due=addHours(arrived,rule.hours,rule.sunday);
  if(rule.beforeLoading && loading!=null && loading>arrived) due=Math.min(due,loading);
  return {start:arrived,due,done:done??null};
}
// The same, and once more for each time it was undone. A quick correction neither costs nor earns anything.
export function arrivalItems(r,rule) {
  return [arrivalItem(r,rule),...(r.back||[]).map(([from,to])=>arrivalItem({arrived:from,done:to},rule)).filter(missed)];
}
// Several pieces of proof, each {at,gone}: when it was covered for the first time, and every stretch without any.
export function covered(proofs) {
  const parts=[];
  for(const p of [...proofs].filter(p=>p.at!=null).sort((a,b)=>a.at-b.at)) {
    const last=parts.at(-1), gone=p.gone==null ? null : Math.max(p.gone,p.at);
    if(!last || (last[1]!==null && p.at>last[1])) parts.push([p.at,gone]);
    else if(last[1]!==null) last[1]=gone===null ? null : Math.max(last[1],gone);
  }
  return {done:parts[0]?.[0]??null,back:parts.filter(p=>p[1]!==null).map(p=>[p[1],parts[parts.indexOf(p)+1]?.[0]??null])};
}

// ── people: each person loses only their own share of the lost points ──
export function sharedScore(score,share) { return 100-share*(100-score); }
// When someone is away their share moves to the others for that day. With nobody there the day does not count.
export function sharesOn(people,date,away) {
  const here=(people||[]).filter(p=>p.share>0 && !away(p.id,date));
  const total=here.reduce((sum,p)=>sum+p.share,0);
  return total ? here.map(p=>({id:p.id,share:p.share/total})) : [];
}

// ── the grade for a period ──
// q = one person's data: {tickets:[[date,average score,tickets]], items:[{task,label,start,due,done,days:[[date,score,share,through?]]}],
//      good:[[date,count]], bad:[{date,kind,label}], ratings:[{date,points,note}]}
function inside(date,from,to) { return date<=to && (!from || date>=from); }
function openDays(day,from,to) {
  const [date,score,share,through]=day;
  if(!through) return inside(date,from,to) ? [[date,score,share]] : [];
  const out=[];
  for(let d=from && from>date ? from : date;d<=through && d<=to;d=shift(d,1)) if(!isSunday(d)) out.push([d,score,share]);
  return out;
}
export function qualityPeriod(q,from,to,workdays=0) {
  if(!q || !(to>=qualityStart)) return null;
  const tickets=q.tickets.filter(([date])=>inside(date,from,to)), tasks=new Map(), examples=[];
  for(const item of q.items) {
    const days=item.days.flatMap(day=>openDays(day,from,to));
    if(!days.length) continue;
    const score=average(days.map(d=>d[1])), share=average(days.map(d=>d[2]));
    if(!tasks.has(item.task)) tasks.set(item.task,[]);
    tasks.get(item.task).push({score,share,name:item.name});
    examples.push({...item,score,share,first:days[0][0]});
  }
  const lines=[...tasks].map(([task,list])=>{
    const team=withOkay(list.map(i=>i.score)), share=average(list.map(i=>i.share));
    return {task,name:list[0].name,items:list.length,onTime:list.filter(i=>i.score===100).length,team,share,score:sharedScore(team,share)};
  });
  const shareTotal=lines.reduce((sum,l)=>sum+l.share,0);
  const good=q.good.filter(([date])=>inside(date,from,to)).reduce((sum,[,n])=>sum+n,0);
  const bad=q.bad.filter(b=>inside(b.date,from,to));
  const cost=bad.reduce((sum,b)=>sum+(mistakeCost[b.kind]??5),0);
  const reopens=bad.filter(b=>b.kind==='ticket_reopened').length;
  const daily=average(tickets.map(([,score])=>score));
  // Count one outcome per closure, plus any overdue ticket still outstanding at period end.
  const latest=new Map(), outcomes=[];
  for(const [,,list] of tickets) for(const t of list||[]) {
    latest.set(t.ticket,t);
    if(t.closed) outcomes.push(t);
  }
  for(const t of latest.values()) if(!t.closed && t.late) outcomes.push(t);
  const deadline=average(outcomes.map(deadlineScore));
  const parts={
    tickets:deadline==null ? daily : (daily+deadline)/2,
    duties:shareTotal ? lines.reduce((sum,l)=>sum+l.score*l.share,0)/shareTotal : null,
    mistakes:good+bad.length>=minimumChecks ? 100*good/(good+cost) :
      reopens ? 100*(minimumChecks-1)/(minimumChecks-1+5*reopens) : null
  };
  const responses=[...new Map((q.responses||[]).filter(r=>inside(r.date,from,to)).map(r=>[r.again ? r.line+' '+r.date : r.line,r])).values()];
  const shares={...qualityParts};
  const {weight:core,points:others}=weighted(parts,qualityParts);
  let reserve=0;
  for(const [key,w] of Object.entries(responseShares)) {
    const rows=responses.filter(r=>r.part===key);
    if(!rows.length) continue;
    // A manager's zero for somebody else's message has a part of the weight and can only lower the grade.
    const own=rows.filter(r=>r.weight==null), light=rows.reduce((sum,r)=>sum+(r.weight??0),0);
    parts[key]=(own.length ? withOkay(own.map(r=>r.score)) : Math.min(okayScore,others??okayScore))*(own.length+1)/(own.length+1+light);
    shares[key]=key==='messages' && rows.some(r=>r.date>=answersStart) ? answersShare : w;
    reserve+=shares[key];
  }
  if(reserve && core) for(const key of Object.keys(qualityParts)) shares[key]*=(100-reserve)/core;
  // A message alone must never decide the entire Quality grade.
  const {weight,points}=weighted(parts,shares), byTicket=new Map();
  for(const [,,list] of tickets) for(const t of list||[]) {
    if(!byTicket.has(t.ticket)) byTicket.set(t.ticket,[]);
    byTicket.get(t.ticket).push(t);
  }
  const ticketList=[...byTicket.values()].map(list=>{
    const results=list.filter((t,i)=>t.closed || (i===list.length-1 && t.late)).map(deadlineScore);
    return {...list.at(-1),days:list.length,average:average(list.map(t=>t.score)),deadline:average(results),outcomes:results.length};
  })
    .sort((a,b)=>a.average-b.average);
  // Problems the owner had to write about only ever take points away. Like his score for a day, they are spread over the workdays of the period.
  // Without any other result of Quality the same points come off the whole grade, at the weight of Quality.
  const problems=(q.problems||[]).filter(r=>inside(r.date,from,to)), hit=new Map();
  for(const r of problems) hit.set(r.date,Math.min(100,(hit.get(r.date)||0)+r.cost));
  const problemLoss=hit.size ? [...hit.values()].reduce((a,b)=>a+b,0)/Math.max(hit.size,workdays) : 0;
  const ratings=(q.ratings||[]).filter(r=>r.points && inside(r.date,from,to));
  const total=ratings.reduce((sum,r)=>sum+r.points,0);
  return {score:core ? Math.max(0,points-problemLoss) : null,problems,problemLoss:core ? Math.min(points,problemLoss) : 0,wholeLoss:core ? 0 : problemLoss*qualityWeights.quality/100,weight,parts,shares,responses,responseFailed:q.responseFailed,daily,deadline,lines,examples,good,bad,ticketDays:tickets.length,ticketList,
    ratings,adjustment:ratings.length ? gradeMove(total)/Math.max(ratings.length,workdays) : 0};
}

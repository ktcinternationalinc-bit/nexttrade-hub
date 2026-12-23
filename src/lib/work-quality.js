// One Quality grade (quality, accuracy and timeliness together), from December 14, 2026. Pure rules: no database, no current time.
// Earlier dates keep the five separate grades in work-grades.js. Nothing here changes a grade that ends before the start date.
import { nyLocalToUtcMs } from './order-lifecycle';
import { shift } from './supervisor-time';

export const qualityStart='2026-12-14';
export const startWords=new Date(qualityStart+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long',day:'numeric',year:'numeric'});
export const qualityWeights={attendance:35,productivity:30,efficiency:10,quality:25};
export const qualityParts={tickets:35,duties:35,mistakes:30};
export const partNames={tickets:'Tickets',duties:'Responsibilities',mistakes:'Mistakes'};
// Everyone starts with one item handled acceptably, so ten good items beat one and a single bad item cannot ruin a grade.
export const okayScore=85;
// Workdays allowed for a ticket without a due date.
export const priorityDays={critical:1,high:3,medium:5,low:10};
export const mistakeCost={bill_reopened:5,invoice_reopened:10,check_failed:5};
export const minimumChecks=5;
export const ratingChoices=[[10,'Great'],[5,'Good'],[0,'Nothing'],[-10,'Bad'],[-20,'Very bad']];

const HOUR=3600000;
const wall=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',hourCycle:'h23',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});

// Eastern calendar helpers. A date is always 'YYYY-MM-DD', a moment is always milliseconds.
export function etDay(ms) { return wall.format(ms).slice(0,10); }
export function etHour(ms) { const [h,m]=wall.format(ms).slice(11).split(':').map(Number); return h+m/60; }
export function dayStart(date) { return nyLocalToUtcMs(date+' 00:00:00'); }
export function dayEnd(date) { return dayStart(shift(date,1)); }
export function isSunday(date) { return new Date(date+'T12:00:00Z').getUTCDay()===0; }

// Elapsed hours. Sunday's hours are left out unless the rule counts them.
export function hoursBetween(from,to,sunday=false) {
  if(!(to>from)) return 0;
  if(sunday) return (to-from)/HOUR;
  let total=0, at=from;
  while(at<to) {
    const date=etDay(at), end=Math.min(to,dayEnd(date));
    if(!isSunday(date)) total+=end-at;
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

// Points come off every hour until the work is done, faster after the first day.
export function lateScore(hours,rate=2,rateAfter=4) {
  if(!(hours>0)) return 100;
  const slow=Math.min(24,hours);
  return Math.max(0,100-rate*slow-rateAfter*(hours-slow));
}

// One result per day. Finished on time earns one full result. Late work earns a lower result each day until it is done.
export function resultDays({due,done,now,sunday=false,rate,rateAfter}) {
  if(!Number.isFinite(due)) return [];
  const floor=dayStart(qualityStart);
  if(done!=null && done<=due) return done>=floor ? [[etDay(done),100]] : [];
  const stop=done!=null && done<=now ? done : now, start=Math.max(due,floor);
  const out=[];
  if(!(stop>start)) return out;
  for(let date=etDay(start);dayStart(date)<stop;date=shift(date,1)) {
    if(!sunday && isSunday(date)) continue;
    const at=Math.min(stop,dayEnd(date));
    if(at>start) out.push([date,lateScore(hoursBetween(start,at,sunday),rate,rateAfter)]);
  }
  return out;
}

export function average(list) { return list.length ? list.reduce((a,b)=>a+b,0)/list.length : null; }
export function withOkay(list) { return list.length ? (list.reduce((a,b)=>a+b,0)+okayScore)/(list.length+1) : null; }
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
export function ticketScore({updated,silent,late}) {
  const base=updated ? 100 : silent<=2 ? 85 : Math.max(0,85-25*(silent-2));
  return Math.max(0,base-20*late);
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
export function ticketDays({made,priority,states,updates,works,today}) {
  const out=[];
  const allowed=priorityDays[String(priority||'').toLowerCase()]??priorityDays.medium;
  const fallback=workdayAfter(made,allowed);
  let owner=null, phase=null, since=null, due=null, last=null;
  const changes=new Map();
  for(const s of states) {
    if(!changes.has(s.day)) changes.set(s.day,[]);
    changes.get(s.day).push(s);
  }
  const first=states[0]?.day;
  if(!first) return out;
  for(let date=first;date<=today;date=shift(date,1)) {
    let closed=null;
    for(const s of changes.get(date)||[]) {
      const next=s.due||fallback, now=s.phase==='excluded' && s.owner ? 'open' : s.phase;
      if(phase==='open' && now==='closed') closed=owner;
      else if(s.owner!==owner || (phase!=='open' && now==='open')) {
        owner=s.owner; since=date; last=date;
        due=next<date && date>=qualityStart ? workdayAfter(date,allowed) : next;
      } else if(now==='open' && !(due<date)) due=next;
      phase=now;
    }
    const answerable=closed || (phase==='open' ? owner : null);
    if(!answerable || date<qualityStart || !works(answerable,date)) {
      if(answerable && updates.has(answerable+'/'+date)) last=date;
      continue;
    }
    // An old ticket starts clean on the first graded day. A ticket handed over late starts clean for the new owner.
    const opening=shift(qualityStart,-1), scheduled=d=>works(answerable,d);
    if(last<opening) last=opening;
    const updated=!!closed || updates.has(answerable+'/'+date) || since===date;
    if(updated) last=date;
    const base=[due,since<qualityStart ? opening : since].sort().at(-1);
    const late=date>due ? workdaysBetween(base,date,scheduled) : 0, silent=workdaysBetween(last,date,scheduled);
    // Today is still open: a missing update only counts once the day has ended.
    const waiting=date===today && !updated;
    const facts={updated,silent:waiting ? Math.max(0,silent-1) : silent,late:waiting && late>0 ? late-1 : late};
    out.push({person:answerable,date,due,...facts,closed:!!closed,last,score:ticketScore(facts)});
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
// The moment a value began to be acceptable for the last time, and whether that moment was really seen.
export function settled(changes,ok) {
  let hit=null;
  for(const s of spans(changes)) {
    if(!ok(s.value)) hit=null;
    else if(!hit) hit={at:s.from,proven:!s.first};
  }
  return hit;
}
const clockDue=(rule,start)=>{
  const due=addHours(start,rule.hours,rule.sunday);
  return rule.night ? daytime(due,rule.sunday) : due;
};
const depositDone=v=>v==='yes' || v==='na';

// Walk the load dates of one order. finished = the moment the work was done, or null.
function loadClock(order,rule,finished,{moving,hold}) {
  const items=[], list=spans(order.load);
  let start=null;
  for(let i=0;i<list.length;i++) {
    const s=list[i];
    if(!s.value) { start=null; continue; }
    start??=s.from;
    const loading=loadMoment(s.value);
    // Done before the Hub wrote down any load date of this order: nobody knows when it was typed, so only the loading hour can be checked.
    if(s.first && rule.starts!=='loading' && finished!=null && finished<=s.from)
      return finished<=loading ? [{start:finished,due:loading,done:finished}] : [];
    const end=order.ended!=null && (s.to==null || order.ended<s.to) ? order.ended : s.to;
    let due;
    if(rule.starts==='loading') {
      due=rule.dayEnd ? dayEnd(s.value.slice(0,10)) : loading+rule.hours*HOUR;
      // Already past when it was typed. The clock never ends before that: a wrong date put right the same day costs nothing.
      // First look of the Hub: nobody knows what stood there before.
      if(due<s.from) {
        if(s.first && finished!=null && finished>due && finished<=s.from) return items;
        if(finished==null || finished>due) due=rule.dayEnd && !s.first ? dayEnd(etDay(s.from)) : s.from;
      }
    } else {
      due=clockDue(rule,start);
      if(hold) {
        const paused=hold(start);
        due=paused==null ? Infinity : paused>start ? clockDue(rule,paused) : due;
      }
      if(rule.beforeLoading && loading>start) due=Math.min(due,loading);
    }
    const removed=end!=null && (i===list.length-1 || !list[i+1].value || end===order.ended);
    if(finished!=null && (end==null || finished<=end)) {
      items.push({start,due,done:Math.max(finished,start<due ? start : 0)});
      return items;
    }
    if(end==null) { if(Number.isFinite(due)) items.push({start,due,done:null}); return items; }
    if(moving && end<=due) { if(removed) start=null; continue; }          // the date was moved in time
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

// order = {load,deposit,orange:[{at,value}], left, inProcess, shipped, unseen, shippedDay, invoiced, papers, papersNotNeeded, ended}
export function orderItems(order,rule,now) {
  const known=m=>m!=null && m<=now ? m : null;
  const step={left_pending:'left',in_process:'inProcess',shipped:'shipped'}[rule.done], unseen=name=>!!order.unseen?.includes(name);
  // Done before the Hub's first look at this order, nobody knows when: it can be on time, never late.
  if(step && unseen(step)) return orderItems({...order,unseen:order.unseen.filter(n=>n!==step)},rule,now).filter(i=>!(i.done>=order[step] && i.done>i.due));
  if(['load_date','loading'].includes(rule.starts)) {
    if(rule.done==='left_pending') return loadClock(order,rule,known(order.left),{moving:false});
    if(rule.done==='in_process') {
      const hold=rule.waitsDeposit ? start=>{
        const open=spans(order.deposit).filter(s=>s.value==='no' && (s.to==null || s.to>start));
        return !open.length ? start : open.at(-1).to==null ? null : open.at(-1).to;
      } : null;
      return loadClock(order,rule,known(order.inProcess),{moving:true,hold});
    }
    if(rule.done==='shipped') return loadClock(order,rule,known(order.shipped),{moving:true});
    if(rule.done==='deposit_answer') {
      const answer=settled(order.deposit,depositDone);
      const items=loadClock(order,rule,answer?.at??null,{moving:true});
      return items.filter(item=>{
        if(answer && !answer.proven && answer.at>item.due) return false;   // already filled when the Hub first looked
        // "No" is an honest answer while the order waits. It becomes a miss only when the order leaves without the deposit.
        const then=spans(order.deposit).findLast(s=>s.from<=item.due)?.value, left=known(order.shipped);
        return !(then==='no' && (left==null || left>(item.done??Infinity)));
      });
    }
    return [];
  }
  if(rule.starts==='shipped') {
    if(order.ended!=null) return [];                                       // cancelled, or no longer in the warehouse list
    const pressed=known(order.shipped);
    const byDate=order.shippedDay ? dayEnd(order.shippedDay) : null;
    if((pressed==null || unseen('shipped')) && (byDate==null || byDate>now)) return [];   // not shipped, or nobody knows when
    const start=Math.min(...[pressed,byDate].filter(m=>m!=null));
    if(start<dayStart(rule.shippedSince||'2026-12-01')) return [];
    let due=addHours(start,rule.hours,rule.sunday);
    const papers=order.papersNotNeeded ? start : known(order.papers);
    let done=null;
    if(rule.done==='orange') {
      if(!order.orange?.length || order.orange.at(-1).value==='x') return [];
      const filled=settled(order.orange,v=>v==='0');
      if(filled && !filled.proven && filled.at>due) return [];
      due=Math.max(due,order.orange[0].at);                                // the Hub never saved these boxes before its first look
      done=known(filled?.at??null);
    } else if(rule.done==='invoice') done=known(order.invoiced);
    else {
      if(order.papersUnproven) return [];                                  // marked Yes, but nobody saw when
      if(rule.done==='docs') done=papers;
      else if(rule.done==='invoice_docs') done=papers!=null && known(order.invoiced)!=null ? Math.max(papers,order.invoiced) : null;
      else return [];
    }
    return [{start,due,done:done==null ? null : Math.max(done,start)}];
  }
  return [];
}

// Money or a bill that arrived. loading = the loading moment of its order, when there is one.
export function arrivalItem({arrived,done,loading},rule) {
  let due=addHours(arrived,rule.hours,rule.sunday);
  if(rule.beforeLoading && loading!=null && loading>arrived) due=Math.min(due,loading);
  return {start:arrived,due,done:done??null};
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
  const parts={
    tickets:average(tickets.map(([,score])=>score)),
    duties:shareTotal ? lines.reduce((sum,l)=>sum+l.score*l.share,0)/shareTotal : null,
    mistakes:good+bad.length>=minimumChecks ? 100*good/(good+cost) : null
  };
  const {weight,points}=weighted(parts,qualityParts), byTicket=new Map();
  for(const [,,list] of tickets) for(const t of list||[]) {
    if(!byTicket.has(t.ticket)) byTicket.set(t.ticket,[]);
    byTicket.get(t.ticket).push(t);
  }
  const ticketList=[...byTicket.values()].map(list=>({...list.at(-1),days:list.length,average:average(list.map(t=>t.score))}))
    .sort((a,b)=>a.average-b.average);
  const ratings=(q.ratings||[]).filter(r=>r.points && inside(r.date,from,to));
  const total=ratings.reduce((sum,r)=>sum+r.points,0);
  return {score:points,weight,parts,lines,examples,good,bad,ticketDays:tickets.length,ticketList,
    ratings,adjustment:ratings.length ? total/Math.max(ratings.length,workdays) : 0};
}

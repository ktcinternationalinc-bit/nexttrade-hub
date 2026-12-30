// One person's report card for a month or a quarter: the grade, what helped, what lowered it with every example, and what each one cost.
// Pure: no database, no current time. The numbers are the ones of the grade screen. Nothing here calculates a second grade.
import { grade, names, rounded, weights } from './work-grades';
import { dueShown, freeTicket, mistakeCost, problemState, qualityParts, qualityStart } from './work-quality';
import { minuteET, shift } from './supervisor-time';
import { gradeWhy } from './grade-why';

const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const dayWords=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'});
const plural=(n,word)=>n+' '+word+(n===1?'':'s');
const clockOf=minutes=>((Math.floor(minutes/60)+11)%12+1)+':'+String(Math.floor(minutes%60)).padStart(2,'0')+(minutes>=720?' PM':' AM');
const isDate=d=>/^\d{4}-\d\d-\d\d$/.test(d??'');
const monthEnd=(y,m)=>new Date(Date.UTC(y,m,0)).toISOString().slice(0,10);     // m = 1 to 12
const readyDay=last=>{ let d=shift(last,1); if(new Date(d+'T12:00:00Z').getUTCDay()===0) d=shift(d,1); return d; };

// The months and quarters a card can cover, the newest first. The one that is still running is only a preview.
// The first quarter starts in January 2027: the last days of December 2026 are the December card.
export function cardPeriods(today) {
  const out=[];
  for(let [y,m]=qualityStart.split('-').map(Number);;m===12 ? (y++,m=1) : m++) {
    const start=y+'-'+String(m).padStart(2,'0')+'-01', from=start<qualityStart ? qualityStart : start, to=monthEnd(y,m);
    if(from>today) break;
    out.push({kind:'month',from,to,name:months[m-1]+' '+y+(from>start ? ' (from '+Number(from.slice(8))+' '+months[m-1]+')' : ''),ready:readyDay(to),done:to<today});
  }
  for(let y=2027,q=1;;q===4 ? (y++,q=1) : q++) {
    const from=y+'-'+String(q*3-2).padStart(2,'0')+'-01', to=monthEnd(y,q*3);
    if(from>today) break;
    out.push({kind:'quarter',from,to,name:'Quarter '+q+' of '+y,ready:readyDay(to),done:to<today});
  }
  return out.sort((a,b)=>b.from.localeCompare(a.from) || a.kind.localeCompare(b.kind));
}

function ticketState(t) {
  if(t.closed) return 'Closed '+(t.late ? plural(t.late,'workday')+' late' : 'on time, after days without an update');
  const words=[];
  if(t.late) words.push(plural(t.late,'workday')+' past its due date ('+dayWords(t.due)+')');
  if(t.silent) words.push('no update for '+plural(t.silent,'workday'));
  return words.join(', ')||'Up to date now, but late or silent on earlier days';
}
function workState(e) {
  if(e.due==null) return 'Not done that day';
  return 'Due '+clock.format(dueShown(e.due))+'. '+(e.done==null ? 'Still open at the end of this period' : 'Finished '+clock.format(e.done));
}
const reasons={invoice_reopened:'invoice reopened because of our mistake',bill_reopened:'validated bill had to be reopened',check_failed:'check not passed',ticket_reopened:'closed ticket was opened again'};

// person = the attendance of the same period (its days with their points).
function attendanceLines(person,cost) {
  const days=person.days.filter(d=>d.score && Number.isFinite(d.score.raw) && !d.partial && (!d.off || person.days.length===1));
  const lost=days.reduce((sum,d)=>sum+Math.max(0,100-d.score.raw),0);
  return days.filter(d=>d.score.raw<100).sort((a,b)=>a.score.raw-b.score.raw || a.date.localeCompare(b.date)).map(d=>{
    const r=d.row, t=r?.times||{}, words=[];
    if(d.score.missed) words.push('no login on a workday');
    else {
      const start=Number.isFinite(t.first) && !t.overnight ? minuteET(t.first) : null, end=Number.isFinite(t.final) && !t.open && !t.continues ? minuteET(t.final) : null;
      if(start!=null && start>=541) words.push('started at '+clockOf(start));
      if(end!=null && end<1019) words.push('finished at '+clockOf(end));
      if(r.logged<8*3600) words.push((r.logged/3600).toFixed(1)+' hours logged instead of 8');
      if(r.idle>=300) words.push(Math.round(r.idle/60)+' idle minutes');
    }
    return {text:dayWords(d.date)+': '+(words.join(', ')||'the schedule was not complete'),cost:cost*(100-d.score.raw)/lost};
  });
}
function dayLines(p,key,cost) {
  const days=p.days.filter(d=>!d.partial && Number.isFinite(d.metrics[key]?.points));
  const lost=days.reduce((sum,d)=>sum+Math.max(0,100-d.metrics[key].points),0);
  return days.filter(d=>d.metrics[key].points<100).sort((a,b)=>a.metrics[key].points-b.metrics[key].points).slice(0,8)
    .map(d=>({text:dayWords(d.date)+': '+({missed:'no login on a workday',quiet:'signed in, but no recorded work'}[d.metrics[key].nothing] ?? rounded(d.metrics[key].points)+' out of 100'),cost:cost*(100-d.metrics[key].points)/lost}));
}

const problemArea='Problems the owner or the manager had to write about';
const problemLines=(q,cost)=>({area:problemArea,note:'On the day of the message, and more with every work hour after the first eight, until it was solved',cost,
  examples:q.problems.map(r=>({line:r.line,text:dayWords(r.date)+' · '+r.label+(r.back || r.waits ? ' · '+problemState(r) : ''),cost:cost*r.cost/q.problems.reduce((sum,x)=>sum+x.cost,0)}))});
function qualityLines(q,cost,missedDays) {
  const out=[], part=key=>cost*((q.shares||qualityParts)[key]/q.weight)*(100-q.parts[key])/(100-q.score);
  for(const key of ['alerts','messages']) if(q.parts[key]!=null) {
    const rows=q.responses.filter(r=>r.part===key && r.score<100);
    const down=r=>(100-r.score)*(r.weight??1), lost=rows.reduce((sum,r)=>sum+down(r),15);
    if(rows.length) out.push({area:key==='alerts'?'Alert updates':'Messages',note:'Time to act during work hours',cost:part(key),
      examples:rows.map(r=>({line:r.line,text:dayWords(r.date)+' · '+r.label+(r.minutes==null?'':' · '+r.minutes+' work minutes')+(r.pending?' waiting':''),cost:part(key)*down(r)/lost}))});
  }
  if(q.parts.duties!=null) {
    const total=q.lines.reduce((sum,l)=>sum+l.share*(100-l.score),0);
    for(const l of q.lines) {
      const examples=q.examples.filter(e=>e.task===l.task && e.score<100).sort((a,b)=>a.score-b.score);
      const lost=q.examples.filter(e=>e.task===l.task).reduce((sum,e)=>sum+100-e.score,15), line=total ? part('duties')*l.share*(100-l.score)/total : 0;
      if(examples.length) out.push({area:l.name,note:l.onTime+' of '+l.items+' on time'+(l.share<.995 ? ' · your share is '+Math.round(l.share*100)+'%' : ''),cost:line,
        examples:examples.map(e=>({line:e.line,text:(isDate(e.label) ? dayWords(e.label) : e.label)+': '+workState(e),cost:line*(100-e.score)/lost}))});
    }
  }
  if(q.parts.tickets!=null && q.parts.tickets<100) {
    const byTicket=new Map(), days=q.ticketDaysList.length, outcomes=q.ticketList.reduce((n,t)=>n+(t.outcomes||0),0);
    for(const [,,list] of q.ticketDaysList) for(const t of list) {
      const share=(100-t.score)/(list.length+(freeTicket(list)?1:0))/days/(outcomes ? 2 : 1);
      byTicket.set(t.ticket,(byTicket.get(t.ticket)||0)+share);
    }
    const examples=q.ticketList.filter(t=>t.average<85 || (t.deadline??100)<100).map(t=>{
      const missed=t.outcomes ? (100-t.deadline)*t.outcomes/(2*outcomes) : 0;
      const share=(byTicket.get(t.ticket)||0)+missed;
      return {line:'ticket|'+t.ticket,text:t.ticket+': '+ticketState(t),cost:part('tickets')*share/(100-q.parts.tickets)};
    });
    if(examples.length) out.push({area:'Tickets',note:'An update at least every 2 workdays, and closed on time',cost:part('tickets'),examples:examples.sort((a,b)=>b.cost-a.cost)});
  }
  if(q.parts.mistakes!=null && q.bad.length) {
    const sum=q.bad.reduce((n,b)=>n+(mistakeCost[b.kind]??5),0);
    out.push({area:'Mistakes',note:plural(q.good,'good piece')+' of work and '+plural(q.bad.length,'mistake'),cost:part('mistakes'),
      examples:q.bad.map(b=>({line:b.key ? 'mistake|'+b.key : undefined,text:dayWords(b.date)+': '+b.label+', '+reasons[b.kind],cost:part('mistakes')*(mistakeCost[b.kind]??5)/sum}))});
  }
  if(q.problemLoss) out.push(problemLines(q,cost*q.problemLoss/(100-q.score)));
  if(q.missed) {
    const each=cost*((q.base??100)-q.score)/(100-q.score);
    out.push({area:'Workdays without a login',note:q.missed+' of '+plural(q.scheduled,'workday')+'. Each one takes a full day off Quality',cost:each,
      examples:missedDays.map(d=>({text:dayWords(d)+': no login',cost:each/missedDays.length}))});
  }
  return out;
}

const advice={
  left_pending:'Move an order out of Pending as soon as you type its load date.',
  in_process:'Set the order to Shipping In Process within 12 hours after the load date is typed, and always before the loading hour.',
  deposit_answer:'Fill the deposit answer (Yes with the amount, or Not needed) by 11:59 PM Eastern the day before loading.',
  matched:'Match customer money to its invoice or order on the day it arrives.',
  egypt_matched:'Match incoming Egypt bank credits to an invoice or treasury entry.',
  egypt_status:'Record the status of each Egypt check by the end of its due date.',
  shipped:'Press Shipped on the loading day.',
  orange:'Fill the orange boxes the day after the order ships.',
  invoice_docs:'Make the invoice the day after shipping, and answer "Customer Email and all paperwork completed" as soon as the documents go out.',
  invoice:'Make the invoice the day after shipping.',docs:'Answer "Customer Email and all paperwork completed" as soon as the documents go out.',
  bill_validated:'Check new bills every day.',wire_approved:'Give the final approval of a wire by its planned day.',
  rate_saved:'Enter the rate or booking in Shipping within 2 days after a ticket asks for it.',
  work:'Do this work in the Hub every time it is due.',pressed:'Press Done in My tasks as soon as the work is finished.'
};

// p = one row of the grade screen (workReport, and addManagement for the manager). tasks = the owner's list, for the advice.
// showRating = the owner allows the person to see the manager's score of each day. If not, the card shows the grade without it, so the numbers add up.
export function buildCard(p,person,{period,tasks=[],showRating=false}) {
  // The parts and the lost points are always the work itself. The manager's score is one sentence of its own.
  const q=p.sample.quality, shares=p.weights??weights, keys=Object.keys(shares).filter(k=>Number.isFinite(p.scores[k]));
  const ownBase=p.management?.personal??p.overall, own=!showRating && p.beforeRating!=null ? p.beforeRating : ownBase;
  const team=p.management?.score!=null ? p.management.score : null;
  const mixed=n=>n==null ? null : rounded(team==null ? n : (80*n+20*team)/100), final=mixed(own);
  const total=keys.reduce((sum,k)=>sum+shares[k],0);
  const parts=keys.map(k=>{
    const weight=100*shares[k]/total;
    return {key:k,name:names[k]&&k!=='quality' ? names[k] : 'Quality',score:rounded(p.scores[k]),weight:rounded(weight),earned:rounded(weight*p.scores[k]/100)};
  });
  const lost=k=>{ const x=parts.find(i=>i.key===k); return x ? Math.max(0,100*shares[k]/total*(100-p.scores[k])/100) : 0; };
  const lowered=[], add=(area,note,cost,examples)=>{ if(cost>=.05) lowered.push({area,note,cost,examples}); };
  add(names.attendance,'Showing up, 9 AM to 5 PM, and 8 active hours',lost('attendance'),lost('attendance') ? attendanceLines(person,lost('attendance')) : []);
  add('Productivity','Days without finished work, or with less than usual or less than the others',lost('productivity'),lost('productivity') ? dayLines(p,'productivity',lost('productivity')) : []);
  if(q?.score!=null && lost('quality')>=.05) {
    const lines=qualityLines({...q,ticketDaysList:(p.quality?.tickets||[]).filter(([d])=>d>=period.from && d<=period.to)},lost('quality'),p.idle?.missed ?? []).filter(l=>l.cost>=.05);
    lowered.push(...lines);
    // Work that was on time still leaves a little: said here, so the list adds up to the grade.
    add('Quality, smaller amounts','A ticket updated every second day counts 85, and every task starts with one result of 85. More work done on time makes this smaller.',lost('quality')-lines.reduce((sum,l)=>sum+l.cost,0),[]);
  }
  if(q?.wholeLoss>=.05) lowered.push(problemLines(q,q.wholeLoss));
  lowered.sort((a,b)=>b.cost-a.cost);

  const helped=[];
  for(const x of parts) if(x.score>=90) helped.push(x.name+' is an A ('+x.score+').');
  for(const l of q?.lines||[]) if(l.items>=2 && l.onTime/l.items>=.8) helped.push(l.name+': '+l.onTime+' of '+l.items+' on time.');
  const closed=(q?.ticketList||[]).filter(t=>t.closed && !t.late).length;
  if(closed) helped.push(plural(closed,'ticket')+' closed on time.');
  if(q?.good>=5) helped.push(q.good+' good pieces of work'+(q.bad.length ? '' : ', and no mistake')+'.');
  const best=Object.entries(p.counts||{}).sort((a,b)=>b[1]-a[1])[0];
  if(best) helped.push(p.total+' recorded steps of work in this period.');

  const next=[], open=(q?.ticketList||[]).filter(t=>!t.closed && (t.average<85 || t.late)).slice(0,3).map(t=>t.ticket);
  if(open.length) next.push('Close or update '+open.join(', ').replace(/, ([^,]*)$/,' and $1')+'. '+(open.length===1 ? 'It loses' : 'They lose')+' points every workday.');
  for(const l of lowered) {
    if(next.length>=5) break;
    const task=tasks.find(t=>t.rule.name===l.area);
    if(task) next.push(l.area+': '+(advice[task.rule.done]??'Finish it in time.'));
    else if(l.area==='Alert updates') next.push('Act on assigned alerts promptly. Opening an alert alone leaves the work waiting.');
    else if(l.area==='Messages') next.push('Answer messages within a work hour, in groups too: write back or press Acknowledge.');
    else if(l.area===problemArea) next.push('Solve a problem the owner or the manager writes about the same day, then press "It is solved" in that conversation.');
    else if(l.area===names.attendance) next.push('Start by 9 AM, stay signed in for 8 hours, and check in to meetings so they count as active time.');
    else if(l.area==='Workdays without a login') next.push('Sign in on every workday. If you are away, ask for the day to be marked as vacation in the weekly calendar.');
    else if(l.area==='Mistakes') next.push('Check the numbers once more before you validate or approve. One mistake costs as much as '+mistakeCost.bill_reopened+' good pieces of work.');
  }
  const ratings=showRating ? (q?.ratings||[]).map(r=>({date:r.date,points:r.points})) : [];
  return cleanCard({person:p.id,name:p.name,kind:period.kind,title:period.name,from:period.from,to:period.to,grade:final,parts,lowered,helped,next,why:gradeWhy(p,person,{rating:showRating}),
    team:team==null || own==null ? null : {score:team,own:rounded(own)},ratings,rated:ratings.length && final!=null && p.beforeRating!=null ? rounded(final-mixed(p.beforeRating)) : 0});
}

const words=(value,limit)=>typeof value==='string' ? value.replace(/[\u0000-\u001f\u007f<>]/g,' ').replace(/\s+/g,' ').trim().slice(0,limit) : '';
const number=(n,low=0,high=100)=>typeof n==='number' && Number.isFinite(n) ? Math.min(high,Math.max(low,Math.round(n*10)/10)) : null;
const list=(value,most)=>Array.isArray(value) ? value.slice(0,most) : [];
// Two payments of one day can read the same. Each sentence gets its own words, so an answer always belongs to one of them.
function apart(lines,key) {
  const seen=new Set();
  return lines.map(l=>{
    let name=l[key];
    for(let n=2;seen.has(name);n++) name=l[key]+' ('+n+')';
    seen.add(name);
    return {...l,[key]:name};
  });
}
export const sentenceOf=(area,text)=>text ? area+': '+text : area;
// Only these fields are ever saved or shown. Used when a card is built and again on the server before it is saved.
export function cleanCard(raw) {
  if(!raw || typeof raw!=='object' || !isDate(raw.from) || !isDate(raw.to) || !['month','quarter'].includes(raw.kind)) return null;
  const card={person:words(raw.person,40),name:words(raw.name,80),kind:raw.kind,title:words(raw.title,60),from:raw.from,to:raw.to,
    grade:number(raw.grade),letter:number(raw.grade)==null ? '' : grade(number(raw.grade)),
    parts:list(raw.parts,8).map(x=>({key:words(x?.key,20),name:words(x?.name,40),score:number(x?.score,0,105),weight:number(x?.weight),earned:number(x?.earned,0,105)})),
    lowered:apart(list(raw.lowered,40).map(l=>({area:words(l?.area,90),note:words(l?.note,160),cost:number(l?.cost),
      examples:apart(list(l?.examples,80).map(e=>({...(words(e?.line,160) ? {line:words(e.line,160)} : {}),text:words(e?.text,240),cost:number(e?.cost)})),'text')})),'area'),
    helped:list(raw.helped,20).map(t=>words(t,200)).filter(Boolean),next:list(raw.next,8).map(t=>words(t,300)).filter(Boolean),
    why:words(raw.why,400),team:raw.team ? {score:number(raw.team.score),own:number(raw.team.own)} : null,
    ratings:list(raw.ratings,100).filter(r=>isDate(r?.date)).map(r=>({date:r.date,points:number(r.points,-25,25)})),rated:number(raw.rated,-100,100)??0};
  return card.name && card.title && card.parts.length ? card : null;
}
// Every sentence of a card a person can disagree with, and the piece of work behind it.
export function cardLines(card) {
  return card.lowered.flatMap(l=>l.examples.length ? l.examples.map(e=>({sentence:sentenceOf(l.area,e.text),line:e.line||''})) : [{sentence:l.area,line:''}]);
}

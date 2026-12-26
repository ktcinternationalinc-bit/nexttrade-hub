// One plain line for each person: what lowered this grade the most, with the points each reason cost.
// Pure: it reads the numbers of the grade screen and calculates no second grade.
import { rounded, weights } from './work-grades';
import { qualityParts, untouched } from './work-quality';

const plural=(n,word)=>n+' '+word+(n===1?'':'s');
const sum=list=>list.reduce((a,b)=>a+b,0);

// p = one row of the grade screen, person = the attendance of the same period. rating = mention the manager's scores too.
export function gradeReasons(p,person,{rating=true}={}) {
  const shares=p.weights??weights, scored=k=>Number.isFinite(p.scores[k]), covered=sum(Object.keys(shares).filter(scored).map(k=>shares[k]));
  if(!covered) return [];
  const weight=k=>scored(k) ? shares[k]/covered : 0, lost=k=>scored(k) ? weight(k)*Math.max(0,100-p.scores[k]) : 0;
  const idle=p.idle, out=[], add=(cost,text,first=false)=>{ if(cost>=.05) out.push({cost,text,first}); };

  const missed=person.score?.missed||0, absent=person.score?.count ? weight('attendance')*100*missed/person.score.count : 0;
  const days=(p.sample.productivity.n||0)+idle.missed.length+idle.quiet.length, zero=n=>days ? weight('productivity')*100*n/days : 0;
  const q=p.sample.quality, base=q?.missed ? q.base??100 : q?.score, off=q?.missed && scored('quality') ? weight('quality')*(base-q.score) : 0;
  add(absent+zero(idle.missed.length)+off,'no login on '+(missed===idle.scheduled.length ? plural(missed,'workday') : missed+' of '+plural(idle.scheduled.length,'workday')),true);

  const here=(person.days||[]).filter(d=>d.score && !d.score.missed && d.row?.active!=null && (!d.off || person.days.length===1)), over=here.filter(d=>!d.partial), there=over.length ? over : here;
  add(lost('attendance')-absent,there.length ? 'only '+rounded(sum(there.map(d=>d.row.active))/there.length/3600)+' active hours'+(over.length ? there.length>1 ? ' a day' : '' : ' so far today')+' out of 8' : 'attendance');
  add(zero(idle.quiet.length),'no recorded work on '+plural(idle.quiet.length,'signed-in day'));
  add(lost('productivity')-zero(idle.missed.length+idle.quiet.length),'less finished work than a full day');

  if(q?.parts && scored('quality') && q.weight) {
    const piece=k=>q.parts[k]==null ? 0 : weight('quality')*(100-q.parts[k])*(q.shares||qualityParts)[k]/q.weight;
    add(piece('alerts'),'delayed responses to assigned alerts');
    add(piece('messages'),'messages answered late or not at all');
    const open=q.ticketList.filter(t=>!t.closed), dead=open.filter(untouched).length;
    add(piece('tickets'),dead ? (dead===open.length ? dead===1 ? 'the open ticket' : 'all '+dead+' open tickets' : dead+' of '+open.length+' open tickets')+' late and not updated' : 'tickets late or not updated');
    const worst=[...q.lines].sort((a,b)=>b.share*(100-b.score)-a.share*(100-a.score))[0];
    add(piece('duties'),worst ? worst.name+' '+worst.onTime+' of '+worst.items+' on time'+(q.lines.length>1 ? ', and other tasks' : '') : 'tasks');
    add(piece('mistakes'),plural(q.bad.length,'mistake'));
    add(weight('quality')*(q.problemLoss||0),'a problem the owner or the manager had to write about');
  } else if(!q) for(const k of ['quality','timely']) add(lost(k),k==='timely' ? 'work that was late' : 'checks not passed');
  add(q?.wholeLoss||0,'a problem the owner or the manager had to write about');
  if(rating && p.beforeRating!=null) add(p.beforeRating-(p.management?.personal??p.overall),'the manager’s scores of the day');
  if(p.management?.adjustment<0) add(-p.management.adjustment,'the results of the team');
  return out.sort((a,b)=>b.first-a.first || b.cost-a.cost);
}

export function gradeWhy(p,person,options) {
  const idle=p.idle, q=p.sample.quality, unread=idle.unread.length ? ' '+plural(idle.unread.length,'day')+' with no recorded work '+(idle.unread.length===1?'is':'are')+' not counted yet: the work records could not be read.' : '';
  if(q?.waiting) return 'Not signed in yet today. The day counts when it is over.';
  if(p.overall==null) return 'Nothing to grade in this period yet.'+unread;
  if(idle.missed.length && idle.missed.length===idle.scheduled.length)
    return 'No login on '+(idle.missed.length===1 ? 'this workday' : 'any of the '+idle.missed.length+' workdays')+', so every part is 0.';
  const reasons=gradeReasons(p,person,options).filter((r,i)=>r.first || r.cost>=1 || !i).slice(0,3);
  if(!reasons.length) return 'Nothing lowered this grade.'+unread;
  const text=reasons.map(r=>r.text+' (−'+rounded(r.cost)+')').join(', ');
  return 'Lowered most by '+text+'.'+unread;
}

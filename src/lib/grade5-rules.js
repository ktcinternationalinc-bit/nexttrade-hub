// The new work grade, version 5. The owner approved the plan on 28 December 2026. Pure numbers: no database, no names, no current time.
// The page "How the grades are calculated" describes every line of this file. A number that is changed here changes that page too.
//
//   Grade = 40% Quality + 30% Productivity + 30% Attendance
//           - 10 for every missed day - missing meetings - ignored jobs + meetings gone to, and the owner's own day scores.
//   Of 100. People see it divided by 10: 0.0 to 10.0.
export const DAY=86400000;
export const HOUR_MS=3600000;
export const average=list=>list.length ? list.reduce((a,b)=>a+b,0)/list.length : null;
export const clamp=(x,low=0,high=100)=>Math.max(low,Math.min(high,x));
const total=list=>list.reduce((a,b)=>a+b,0);

export const WEIGHTS={quality:40,productivity:30,attendance:30};
export const QUALITY={jobs:60,tickets:15,answers:15,correct:10};
// Max, 29 December 2026: 4 customer updates a day for whoever answers for them, 25 points each, none = 0. A big part of that person's Quality.
// share = that part, of 100. Max gave no number, 40 is a proposal: the four parts above then share the other 60. words = letters an update needs.
// from: Max, 29 December: "start from dec 20". That is a Sunday, so Monday the 21st is the first day that counts.
export const UPDATES={day:4,share:40,from:'2026-12-20',words:20};
export const updatesScore=n=>Math.min(100,n*100/UPDATES.day);
// Extra credit on top of Quality, never a loss: the daily log, something planned before its day, jobs done in the first half of their time.
export const EXTRA={log:4,planned:3,fast:3};
export const HALF=.5;                                                       // a second person, and the checked-in meetings of somebody without a weekly number

// ── own jobs ──
// One scale for every job with a time limit. skipped = a status that was never entered before shipping.
export const JOB={on:2,day:-1,week:-2,month:-4,old:-6,skipped:-4};
export const VISIT={on:2,late:-2,never:-4};                                // entered that day, entered on a later day, never entered
export const jobPoints=late=>late<=0 ? JOB.on : late<=1 ? JOB.day : late<=7 ? JOB.week : late<=30 ? JOB.month : JOB.old;
export const EVEN=40;                                                       // plus and minus in balance = 40 of 100
export const FEW=5;                                                         // a responsibility with 1 job counts one fifth, from 5 jobs on in full; the same for checked work
// 31 December 2026: the first official day. The week of the first January Saturday begins here, because the days before it were practice, and the owner's
// day scores follow the approved scale from here on.
export const OFFICIAL='2027-01-01';
export const SETTLING=10;                                                   // the first workdays of a month: the number still moves a lot, so nobody has a place
export function jobScore(list) {
  if(!list.length) return null;
  const mean=(total(list)+JOB.on)/(list.length+1);                         // one good result is built in
  return clamp(EVEN+(mean>=0 ? (100-EVEN)/JOB.on*mean : EVEN/4*mean));
}
// Every responsibility has its own score. jobs = [{k,p,w}]: the responsibility, the points, its weight.
export function duties(jobs) {
  const by=new Map();
  for(const j of jobs||[]) {
    if(!by.has(j.k)) by.set(j.k,{k:j.k,w:j.w??1,list:[]});
    by.get(j.k).list.push(j.p);
  }
  return [...by.values()].map(x=>({k:x.k,w:x.w*Math.min(1,x.list.length/FEW),full:x.w,n:x.list.length,plus:x.list.filter(p=>p>0).length,sum:total(x.list),score:jobScore(x.list)}));
}
export const dutyScore=list=>list.length ? total(list.map(x=>x.w*x.score))/total(list.map(x=>x.w)) : null;

// ── 3 meetings or visits a week ──
// 'on' = on the calendar before its day and entered that day, 'today' = not planned before and entered that day, 'late' = entered on a later day,
// 'never' = planned and never entered, 'new' = added to the calendar after its day, with the customer and what came of it, 'bare' = added like that
// without them: it is missing. Straight on and off the grade, added up over the month.
export const MEETINGS=3;
export const MEETING={missing:-4,late:-2,added:-3,on:1,today:.5,most:5,month:12};
export function meetingWeek(list,need=MEETINGS) {
  const count=(...kinds)=>list.filter(x=>kinds.includes(x)).length;
  const on=Math.min(need,count('on','today')), late=Math.min(need-on,count('late')), added=Math.min(need-on-late,count('new')), missing=need-on-late-added;
  const planned=Math.min(MEETING.most,count('on')), other=Math.min(MEETING.most-planned,count('today'));
  return {need,on,late,added,missing,points:MEETING.missing*missing+MEETING.late*late+MEETING.added*added+0,plus:MEETING.on*planned+MEETING.today*other};
}

// ── attendance ──
export const STRIKE={unopened:15,unanswered:10,problem:50,day:100};         // day = all problems of one day together never take more than this
export const FULL={signed:8,worked:6,points:20,presence:4,hours:6};
export const PART={signed:5,worked:3.75,points:12.5,presence:3,hours:4};    // somebody who owes 7 days a month of 5 hours
export const SLOPE=.5;                                                      // the last half hour before 5 hours leads from 0 to the full points
const fullOf=d=>d.part ? PART : FULL;
export const ABSENT=10;                                            // a missed day: 10 points straight off. Under 2 hours they come in step by step
export const SHORT=2;
export const ATT={signed:45,active:40,onTime:15};
export const BONUS=10;                                  // an extra hour: 10 points of that day, at most 3 hours a day, 8 on the day off
// The owner, 29 December 2026: "extra credit given to those actively working outside their normal hours". An active hour outside them is an extra hour too.
// "normal hours are 3pm to 12 am egypt hours", and the same for all. They hold for everybody a super admin gave no other hours in the calendar, always on the clock
// of Cairo. They stand in calendar-rules.js, because the calendar lists them.
export { TEAM_HOURS as NORMAL } from './calendar-rules';
export const MOST=3;
export const MOST_OFF=8;
const inside=d=>d.signed+(d.away||0);

// The hours of one day that count. away = checked-in meetings, visits and calls outside the sign-in; awayActive = the part that was not active anyway.
export function dayHours(d) {
  if(d.missed) return {signed:0,active:0,raw:0};
  const f=fullOf(d), raw=inside(d), signed=Math.min(raw,f.signed);
  return {raw,signed,active:d.worked==null ? signed/f.signed*f.worked : Math.min(raw,d.worked+(d.awayActive??d.away??0),f.worked)};
}
// How much of a missed day this is: 1 = nobody came, 0 = 2 hours or more.
export const gone=d=>d.missed ? 1 : Math.max(0,1-inside(d)/SHORT);
export const pace=(hours,active,f=FULL)=>active==null ? 1 : hours>0 ? Math.min(1,active/hours/(f.worked/f.signed)) : 0;
// extraActive = the active hours after the full day, when the Hub measured them. Without them the pace of the whole day is used.
// beyond = the active hours outside the own normal hours; apart = those of them in the first 8 hours of the day. The others are
// hours above 8 as well and count once. Activity not measured: nobody knows whether the hours were work.
// The owner, 30 December 2026 ("Build them"): hours outside count as far as the normal hours of that day were worked. A day moved to other hours is an
// ordinary day, a full day and two hours at night is a day with two extra hours. covered = the normal hours somebody was there.
export const coverage=d=>d.covered==null ? 1 : clamp(d.covered/fullOf(d).signed,0,1);
export const extraHours=d=>d.missed || d.worked==null ? 0 : Math.min(MOST,Math.max(longDay(d)+(d.apart||0)*coverage(d),(d.beyond||0)*coverage(d)));
function longDay(d) {
  const f=fullOf(d), raw=inside(d), more=Math.max(0,raw-f.signed);
  if(d.extraActive!=null) return Math.min(MOST,more,d.extraActive/(f.worked/f.signed));
  return Math.min(MOST,more*pace(raw,Math.min(raw,Math.min(d.worked,d.signed)+(d.awayActive??d.away??0)),f));
}
export const dayOffPoints=(hours,active)=>BONUS*Math.min(MOST_OFF,hours*pace(hours,active));
export function attendanceParts(d) {
  if(d.missed) return {plus:0,minus:d.part ? 50 : 0};
  const f=fullOf(d), h=dayHours(d), share=h.signed/f.signed, line=f.signed-SLOPE;
  if(d.part && h.signed<=line) return {plus:0,minus:50*(1-h.signed/line)};  // under 4 and a half hours is below zero for somebody who owes 5
  const up=d.part ? clamp((h.signed-line)/SLOPE,0,1) : 1;
  return {plus:up*(ATT.signed*share+ATT.active*h.active/f.worked+ATT.onTime*clamp(d.onTime??1,0,1)*share)+BONUS*extraHours(d),minus:0};
}
export const attendanceDay=d=>{ const x=attendanceParts(d); return x.plus-x.minus; };
// 5 minutes late are fine, then it goes down evenly to 0 at an hour and 5 minutes. late = hours after the start.
export const onTime=late=>clamp(1-(late-5/60),0,1);

// What the problems of one person cost, [[date,points]]: all of one day together never more than STRIKE.day.
export function struck(rows) {
  const by=new Map();
  for(const [date,points] of rows) by.set(date,(by.get(date)||0)+points);
  return total([...by.values()].map(x=>Math.min(STRIKE.day,x)));
}
// A week belongs to the month of its Saturday, so no week is cut in two. Monday to Saturday; days before the period are included.
export function weeksOf(from,to) {
  const out=[], iso=t=>new Date(t).toISOString().slice(0,10);
  for(let t=Date.parse(from+'T12:00:00Z');t<=Date.parse(to+'T12:00:00Z');t+=DAY)
    if(new Date(t).getUTCDay()===6) out.push(Array.from({length:6},(_,i)=>iso(t-(5-i)*DAY)));
  return out;
}

// ── productivity ──
export const HOUR=5;                                            // no hour counts more than 5 points; 30% depend on how many hours had work in them
export const SPREAD=.3;
const LEVEL={
  .5:['order_updated','obsolete_order_updated','invoice_update','proforma_update','quote_update','rate_update','ticket_action','category','bill_reviewed','warehouse_match','history_reconciled','wire_sent','work_feed_closed','wire_check_run','tax_category','tax_tie','tax_apply','tax_archive','shipping_terms','extra_answered'],
  1:['order_created','deposit','order_update','rate_entered','rate_import','obsolete_order_created','obsolete_bond_review','audit_reviewed','inventory','bill_validated','bill_imported','bill_paid','bill_issue_decision','bill_lines_saved','bill_duplicate_dismissed','vendor_credit','wire_signoff_1','wire_link','bank_match','invoice_approved','invoice_confirmed','invoice_freight','cost_entered','proforma_linked','ticket_created','approval','rule_created','egypt_treasury','egypt_bank_match','egypt_check','call','crm_followup','crm_update','tax_rule','tax_review','tax_journal'],
  2:['papers_sent','order_status','scan_in','scan_out','obsolete_scan_in','obsolete_scan_out','audit_submitted','bill_created','wire_prepared','wire_signoff_2','invoice_created','proforma_created','quote_entered','customer_created','ticket_closed','meeting_note','statement_reconciled','egypt_sale'],
  3:['visit']
};
export const POINTS=Object.fromEntries(Object.entries(LEVEL).flatMap(([points,kinds])=>kinds.map(k=>[k,Number(points)])));
export const worth=counts=>total(Object.entries(counts||{}).map(([kind,n])=>n*(POINTS[kind]??0)));
// d.hours = {hour:{kind:n}} from the real clock times. Without them the work is spread evenly over the hours somebody was active.
export function hourList(d) {
  const timed=d.hours ? Object.values(d.hours).map(worth).filter(x=>x>0) : [], all=worth(d.counts);
  if(d.hours && (timed.length || all-total(timed)<1e-9)) return timed;
  const hours=Math.max(1,Math.round((d.worked==null ? d.signed*.6 : d.worked)+(d.away||0)));
  return all ? Array.from({length:hours},()=>all/hours) : [];
}
// kept, blocks = already counted from the exact moments (grade5-people.js): at most 5 points in any 60 minutes, and the hours with work or a visit in them.
export const dayPoints=d=>d.kept??total(hourList(d).map(x=>Math.min(HOUR,x)));
// Different hours with work in them. An hour of a visit counts too, the same hour never twice.
export function workHours(d) {
  if(d.blocks!=null) return d.blocks;
  const done=hourList(d).length;
  return done+(d.awayExtra??[...new Set(d.awayHours||[])].filter(h=>!(worth((d.hours||{})[h])>0)).length);
}
export const spread=d=>1-SPREAD+SPREAD*clamp(workHours(d)/fullOf(d).hours,0,1);
export const productivityDay=d=>d.missed ? 0 : Math.min(100,100*dayPoints(d)/fullOf(d).points*spread(d));

// ── quality ──
export const presence=d=>d.missed ? 0 : clamp(inside(d)/fullOf(d).presence,0,1);
export const extraDay=d=>d.missed ? 0 : presence(d)*(EXTRA.log*(d.log ? 1 : 0)+EXTRA.planned*(d.planned ? 1 : 0)+EXTRA.fast*(d.fast?.n ? d.fast.early/d.fast.n : 0));
// The average over the days somebody was there. A day under 2 hours counts in part, a missed day not at all: it has its own minus.
export function mean(days,value) {
  const w=total(days.map(d=>1-gone(d)));
  return w ? total(days.map(d=>(1-gone(d))*value(d)))/w : 0;
}
export const MARGIN=40;                                          // Quality is never more than Productivity + 40
export const OKAY=100;
export const withPerfect=list=>list.length ? (total(list)+OKAY)/(list.length+1) : null;
export function quality(f,days) {
  // Work done right = what was right of everything that was checked. One check says little: its weight grows until there are FEW of them.
  const own=duties(f.jobs), good=f.good||0, wrong=f.mistakes??(f.cost||0)/5, checks=good+wrong;
  const parts={jobs:dutyScore(own),tickets:f.tickets??null,answers:withPerfect(f.answers||[]),correct:checks>0 ? 100*good/checks : null}, weights={...QUALITY,correct:QUALITY.correct*Math.min(1,checks/FEW)};
  let sum=0, weight=0;
  for(const k of Object.keys(QUALITY)) if(parts[k]!=null) { sum+=parts[k]*weights[k]; weight+=weights[k]; }
  // f.updates = the customer updates of each day somebody was there and owed them, f.owed = all days that owed them: a missed day has its own minus, and it
  // does not make this part smaller. In the month the rule began, only its own days weigh.
  const updates=f.updates?.length ? average(f.updates.map(updatesScore)) : null, share=updates==null ? 0 : UPDATES.share/100*Math.min(1,(f.owed??f.updates.length)/days.length), four=weight ? sum/weight : null;
  const base=updates==null ? four : four==null ? updates : four*(1-share)+updates*share, there=mean(days,presence), extra=mean(days,extraDay);
  const lost=days.length ? Math.min(100,((f.struck??(f.problems||0)*STRIKE.problem)+(f.unopened||0)*STRIKE.unopened+(f.unanswered||0)*STRIKE.unanswered)/days.length) : 0;
  // Customer updates alone, or fewer than FEW jobs, tickets, answers and checks together, say too little about a month: such a grade is shown and is not final.
  const checked=(f.jobs||[]).length+(f.ticketCount??(parts.tickets==null ? 0 : 1))+(f.answers||[]).length+checks, thin=checked<FEW;
  return {parts:{...parts,updates},checks,checked,weights,share,own,base,there,extra,lost,nothing:base==null,thin,score:base==null ? null : clamp(base*there+extra-lost,0,100+EXTRA.log+EXTRA.planned+EXTRA.fast)};
}

// ── ignored jobs ──
// Every Saturday evening, for every responsibility: 12 points x weight / all weights x ignored jobs / all jobs of the month so far. Straight off the grade.
// Ignored = the time is up, still not done that Saturday, and not finished within the 7 days after the deadline either. During those 7 days it only waits.
// job = {k,w,due,done,half,skip,part}: done null = open; half = the first of two steps is done, counts half; skip = can never be done any more, counts once.
// part = how much of that day somebody was there (1 = 2 hours or more), so coming for some minutes never costs more than staying away.
// share = the part of each week somebody was scheduled. sum = all weights of the person together.
// What can never be done any more counts once, in its own week and against the jobs of that week: the same miss costs the same in every week of the month.
// One responsibility never takes more than its part of the 12. since = the end of the Saturday before the first one: a week belongs to the month of its
// Saturday, also its days in the month before.
export const WEEK=12;
export const MONTH=48;
export const GRACE=7;
export const LEAST=3;
export function ignored(jobs,ends,start=-Infinity,share=[],sum=null,now=Infinity,since=-Infinity) {
  const by=new Map();
  for(const j of jobs) { if(!by.has(j.k)) by.set(j.k,[]); by.get(j.k).push(j); }
  const all=sum??total([...by.values()].map(l=>l[0].w??1)), lines=[], wait=[];
  let points=0, waiting=0;
  for(const [k,list] of by) ends.forEach((end,week)=>{
    const what=[], warn=[], before=week ? ends[week-1] : since, most=WEEK*(list[0].w??1)/all*(share[week]??1);
    let n=0, own=0, bad=0, once=0, soon=0, cost=0;
    for(const j of list) {
      const due=Math.max(j.due,start), ready=j.done!=null && j.done<=end, grace=due+GRACE*DAY;
      if(due>end) { if(ready) n++; continue; }
      n++;
      if(due>before) own++;
      if(j.skip) { if(due>before) { once+=j.part??1; what.push(j); } continue; }
      if(ready || (j.done!=null && j.done<=grace)) continue;
      const part=j.half!=null && j.half<=end ? .5 : 1;
      if(j.done==null && now<=grace) { soon+=part; warn.push(j); } else { bad+=part; what.push(j); }
    }
    const one=-most/Math.max(LEAST,n);
    if(bad || once) {
      cost=Math.max(-most,one*bad-most/Math.max(LEAST,own)*once);
      points+=cost;
      lines.push({k,week,bad:bad+once,n:bad ? n : own,points:cost,jobs:what});
    }
    if(soon) {
      const more=Math.max(one*soon,-most-cost);
      waiting+=more;
      wait.push({k,week,n:soon,points:more,jobs:warn});
    }
  });
  return {points:Math.max(-MONTH,points),waiting,lines,wait};
}

// ── the grade ──
export const KEEP=.25;                               // a quarter of what was earned always stays, and whoever came shows at least 0.1
export const LOWEST=1;
export const HIGHEST=107;
// The owner's own score for one day, 0 to 10. No score, 6 or 7 changes nothing. A 10 helps exactly as much as a 0 hurts.
export const DAY_SCORE=[-125,-100,-80,-60,-40,-20,0,0,40,80,125];
// The scores for the days of December 2026 keep their meaning: 5 is the middle, every step is 25 points. The day decides, not who sees the grades.
export const oldDayScore=score=>(score-5)*25;
export const dayScore=(date,score)=>date>=OFFICIAL ? DAY_SCORE[score] : oldDayScore(score);
export const shown=grade=>grade<=0 ? 0 : Math.min(10,Math.max(1,Math.round(grade))/10);
export const WORDS=[[10,'Far above standards'],[8,'Above standards'],[6,'Meets standards'],[5,'Below standards'],[0,'Far below standards']];
export const word=grade=>WORDS.find(([from])=>shown(grade)>=from)[1];

// days = the scheduled days: {missed,part,signed,worked,away,awayActive,extraActive,beyond,apart,covered,onTime,counts,hours,log,planned,fast}.
// f = {jobs,updates,owed,tickets,answers,good,cost,mistakes,problems,unopened,unanswered,struck,over,more,meetings,meetingPlus,ignored,own,workdays,months}.
// over, more = the extra attendance and the extra productivity of days off, shared over the scheduled days. They only add.
// own = the owner's day scores, workdays = all workdays of the calendar month, so one day weighs the same on the 5th and on the 30th.
export function grade(days,f,weights=WEIGHTS) {
  const n=days.length;
  if(!n) return null;
  const parts0=days.map(attendanceParts), a=average(parts0.map(x=>x.plus-x.minus))+(f.over||0), p=mean(days,productivityDay)+(f.more||0), q=quality(f,days);
  q.free=q.score;
  // Nothing to measure: the amount of work stands in, minus the problems. Such a grade is not final.
  q.score=q.score==null ? Math.max(0,p-q.lost) : Math.min(q.score,p+MARGIN);
  const sum=total(Object.values(weights)), months=Math.max(1,f.months||1);
  const meetings=Math.max(-MONTH,(f.meetings||0)/months), left=Math.max(-MONTH,(f.ignored||0)/months), meetingPlus=Math.min(MEETING.month,(f.meetingPlus||0)/months);
  // One missed day takes 10 points, or what a day is worth when that is more: coming is always better than staying away.
  const dayWorth=Math.max(ABSENT,HIGHEST*months/n), missedDays=total(days.map(gone)), missed=dayWorth*missedDays/months;
  const zero=average(parts0.map(x=>x.minus)), below=zero*weights.attendance/sum, here=1-missedDays/n;
  const own=(f.own||[]).map(x=>x/(f.workdays||n)), up=total(own.filter(x=>x>0))+meetingPlus, down=-total(own.filter(x=>x<0));
  const att=(a+zero)*weights.attendance/sum, work=(q.score*(weights.quality||0)+p*(weights.productivity||0))/sum;
  const earned=work+att, stays=KEEP*(work*here+att), minus=missed+below-meetings-left+down;
  // under = the number without the quarter that always stays. It shows whether somebody gets better, also when the grade cannot show it yet.
  const came=days.some(d=>!d.missed && inside(d)>0), floor=Math.max(stays,came ? LOWEST : 0);
  return {total:Math.min(HIGHEST,Math.max(floor,earned-minus)+up),parts:{quality:q.score,productivity:p,attendance:a},q,
    earned,minus,stays,up,down,missed,missedDays,dayWorth,below,here,meetings,meetingPlus,ignored:left,hidden:Math.max(0,floor-(earned-minus)),under:earned-minus+up,final:!q.nothing && !q.thin};
}

// Somebody who owes 7 days a month: days = the days with a sign-in, need = the full days owed, weeks = lists of dates.
// A week without a full day is filled with its best short day, or with a missed day. More days than owed: the best ones count, and every week keeps one.
export function owedDays(days,need,weeks) {
  const full=days.filter(d=>inside(d)>=PART.signed), short=days.filter(d=>!full.includes(d)).sort((a,b)=>b.signed-a.signed), out=[...full];
  const take=fits=>{ const i=short.findIndex(fits); out.push(i<0 ? {missed:true,part:true} : short.splice(i,1)[0]); };
  for(const w of weeks) if(!full.some(d=>w.includes(d.date))) take(d=>w.includes(d.date));
  while(out.length<need) take(()=>true);
  // By the hours alone: the work of a day above the owed ones counts just as much, and the attendance screen, which knows no work, picks the same days.
  const value=d=>attendanceDay({...d,part:true}), weekOf=d=>weeks.findIndex(w=>w.includes(d.date));
  const list=[...out].sort((a,b)=>value(a)-value(b) || (a.signed||0)-(b.signed||0) || (a.date<b.date ? -1 : 1));
  while(list.length>need) {
    const i=list.findIndex(d=>!d.missed && list.some(e=>e!==d && weekOf(e)===weekOf(d)));
    if(i<0) break;
    list.splice(i,1);
  }
  return list.map(d=>({...d,part:true}));
}

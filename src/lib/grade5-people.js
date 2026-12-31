// One grade per person from what the server has read. Pure: no database, no current time, no names of people.
// raw = the records (grade5-server.js), set = who answers for what and since when, period = {from,to,now}. Times are milliseconds.
import { etDay, dayStart, dayEnd, isSunday, qualityStart, freeTicket, deadlineScore, average } from './work-quality';
import { dayOff, monday, shift, rolloutDate, dailyScore } from './supervisor-time';
import { momentOf, onClock, CAIRO, NEW_YORK } from './meeting-clock';
import { HOUR_MS, HOUR, FULL, PART, NORMAL, MOST_OFF, MEETINGS, POINTS, STRIKE, OFFICIAL, OKAY, UPDATES, updatesScore, gone, clamp, onTime, dayOffPoints, productivityDay, owedDays, weeksOf, meetingWeek, ignored, struck, grade, dayScore, shown, word } from './grade5-rules';
import { DUTIES, said, excuseKey, weightOf, groupOf, nameOf, linePoints, inPeriod, paused, orderLines, billLines, wireLine, egyptLines, liveLines, followLine, calendarOf, calendarLine, tells, updateKey, updateLine, monthDays, lastOf, firstDay } from './grade5-jobs';

const MINUTE=60000, total=list=>list.reduce((a,b)=>a+b,0);
const datesOf=(from,to)=>{ const out=[]; for(let d=from;d<=to;d=shift(d,1)) out.push(d); return out; };

// ── pieces of time ── a piece is [from,to]
export function union(list) {
  const out=[];
  for(const [a,b] of [...list].filter(([a,b])=>b>a).sort((x,y)=>x[0]-y[0])) out.length && a<=out.at(-1)[1] ? out.at(-1)[1]=Math.max(out.at(-1)[1],b) : out.push([a,b]);
  return out;
}
const cut=(list,from,to)=>list.map(([a,b])=>[Math.max(a,from),Math.min(b,to)]).filter(([a,b])=>b>a);
export const lengthOf=list=>total(union(list).map(([a,b])=>b-a));
// The part of the first list that the second one does not cover.
export const outside=(list,cover)=>lengthOf([...list,...cover])-lengthOf(cover);

// The pieces of the first list without the ones of the second.
export function without(list,cover) {
  let out=union(list);
  for(const [a,b] of union(cover)) out=out.flatMap(([x,y])=>b<=x || a>=y ? [[x,y]] : [[x,a],[b,y]].filter(([p,q])=>q>p));
  return out;
}
// The sign-ins as pieces of time: signed in, active in them, and the active part in the Warehouse. An open sign-in lasts until now. old = the older list, from before
// the movements were recorded: it only knows the sign-ins. who = the people it is for.
export function piecesOf(log,old,who,now) {
  const signs={}, active={}, warehouse={}, ms=v=>{ const at=Date.parse(v||''); return Number.isFinite(at) ? at : null; }, push=(map,id,piece)=>(map[id]??=[]).push(piece);
  for(const s of log) {
    const a=ms(s.login_at), b=ms(s.logout_at)??now;
    if(!who.has(s.user_id) || s.logout_reason==='presence_duplicate' || a==null || b<=a) continue;
    push(signs,s.user_id,[a,b]);
    let at=a;
    for(const idle of s.idle_periods||[]) { const i=ms(idle.idle_at), r=ms(idle.returned_at)??b; if(i>at) { push(active,s.user_id,[at,i]); if(s.source==='warehouse') push(warehouse,s.user_id,[at,i]); } at=Math.max(at,r); }
    if(b>at) { push(active,s.user_id,[at,b]); if(s.source==='warehouse') push(warehouse,s.user_id,[at,b]); }
  }
  for(const s of old) { const a=ms(s.login_at), b=ms(s.logout_at); if(who.has(s.user_id) && b>a) push(signs,s.user_id,[a,b]); }
  for(const map of [signs,active,warehouse]) for(const id of Object.keys(map)) map[id]=union(map[id]);
  return {signs,active,warehouse};
}
// ── days nobody was there ── A workday on which the Hub recorded nobody of the whole company: closed, or out of order, and nobody can tell which. It costs nobody
// anything until the owner says that it was a workday (set.counted). It is taken out like a day off, for the hours, the tickets and the messages alike.
// signs, active = the pieces of everybody: a sign-in that only ran over midnight without a movement is nobody at work.
export function blankDays(people,from,today,counted=[],{signs={},active={}}={}) {
  const here=(id,d)=>d.logged>0 && (d.active==null || d.date<rolloutDate || !signs[id] || stayed(signs[id],active[id]||[],dayStart(d.date),dayEnd(d.date)).length>0);
  const came=new Set(people.flatMap(p=>p.days.filter(d=>here(p.id,d)).map(d=>d.date)));
  return datesOf(from,shift(today,-1)).filter(d=>!isSunday(d) && !came.has(d) && !counted.includes(d));
}
export const freeOn=(people,dates)=>dates.length ? people.map(p=>({...p,calendar:{...p.calendar,vacation:{...p.calendar?.vacation,...Object.fromEntries(dates.map(d=>[d,true]))}}})) : people;
// The time both lists cover.
export const shared=(list,cover)=>lengthOf(list)-lengthOf(without(list,cover));
// The pieces after the first hours of a list. long = milliseconds.
export const after=(list,long)=>union(list).flatMap(([a,b])=>{ const n=Math.min(long,b-a); long-=n; return b>a+n ? [[a+n,b]] : []; });

// ── the end of a day ── 31 December 2026: a day ends with its last movement or meeting (the 5 minutes after a movement are in the active piece). Whoever leaves
// without signing out is signed out by the Hub 45 minutes later, and that waiting is no time at work. A pause in the middle of a day stays: it costs active
// time already. Still signed in when the day begins and not moved again: that is the end of the day before and no new day.
// signs, active = all pieces of one person, spans = the meetings of that day. → the pieces of that day somebody was there.
export function stayed(signs,active,start,end,spans=[]) {
  const moved=(a,b)=>active.some(([x,y])=>x<b && (x>=a || y>a+5*MINUTE)), last=Math.max(-Infinity,...[...cut(active,start,end),...spans].map(([,b])=>b));
  return cut(signs.flatMap(([a,b])=>a<start && !moved(start,b) ? [] : [[a,b>end && moved(end,b) ? b : Math.min(b,last)]]),start,end);
}
// Late, in hours: from the start of the normal hours until somebody is there and still there 5 minutes later, less what was worked that day before the start.
// So a minute at 14:55 is not being there at 15:00, and whoever began early is not late for a pause. Never there after the start: what the hours before it
// lack to a full day, and as long as the day runs no more than the time since the start. pieces = [[from,to]] of that day.
export function lateBy(pieces,start,now=Infinity) {
  const list=[...pieces].sort((a,b)=>a[0]-b[0]), before=lengthOf(cut(list,-Infinity,start))/HOUR_MS, there=list.find(([a,b])=>b>Math.max(a,start)+5*MINUTE);
  return Math.max(0,(there ? Math.max(0,there[0]-start)/HOUR_MS : clamp((now-start)/HOUR_MS,0,FULL.signed))-before);
}

// ── work on the clock ──
// The daily count of the Hub is the truth. Saving the same record again that day is one action. acts = [{at,kind,ref}] of that day.
export function countedOnce(counts,acts) {
  const out={...counts}, by=new Map();
  for(const a of acts) { if(!by.has(a.kind)) by.set(a.kind,[]); by.get(a.kind).push(a); }
  for(const [kind,list] of by) {
    const n=out[kind]??0, own=new Set(list.map(a=>a.ref)).size;
    if(n>0) out[kind]=Math.min(n,Math.max(own,n-(list.length-own)));
  }
  return out;
}
// Every action gets a moment: the one from the log, otherwise spread evenly over the time the person was active. pieces = {all,warehouse}
// The same record saved again that day has one moment, the first: ten saves of one record never spread the work of the others over the day.
export function placed(counts,acts,pieces,warehouseKind=()=>false) {
  const out=[], times=new Map(), known=new Set();
  for(const a of [...acts].sort((a,b)=>a.at-b.at)) {
    const key=a.kind+'|'+a.ref;
    if(a.ref!=null && known.has(key)) continue;
    known.add(key);
    if(!times.has(a.kind)) times.set(a.kind,[]);
    times.get(a.kind).push(a.at);
  }
  for(const [kind,n] of Object.entries(counts)) {
    if(!(n>0) || !POINTS[kind]) continue;
    const list=times.get(kind), over=list ? null : warehouseKind(kind) && pieces.warehouse?.length ? pieces.warehouse : pieces.all, length=over ? total(over.map(([a,b])=>b-a)) : 0;
    for(let i=0;i<n;i++) {
      if(list) { out.push({at:list[Math.floor(i*list.length/n)],kind}); continue; }
      let left=(i+.5)/n*length, at=over?.[0]?.[0]??0;
      for(const [a,b] of over||[]) { if(left<=b-a) { at=a+left; break; } left-=b-a; }
      out.push({at,kind});
    }
  }
  return out.sort((a,b)=>a.at-b.at);
}
// At most 5 points in any 60 minutes, so work cannot be split over two minutes. One more action never lowers the sum.
export function keptPoints(units) {
  const counted=[];
  for(const u of units) {
    const now=total(counted.filter(c=>c.at>u.at-HOUR_MS).map(c=>c.p)), p=Math.min(POINTS[u.kind],HOUR-now);
    if(p>0) counted.push({at:u.at,p});
  }
  return counted;
}
// The day in hours of 60 minutes, each from the first action or visit after the last one. away = the visits, meetings and calls of that day.
export function hoursOfDay(units,away=[]) {
  const kept=keptPoints(units), out=[];
  for(let end=-Infinity;;) {
    const next=Math.min(...units.filter(u=>u.at>=end).map(u=>u.at),...away.filter(([,b])=>b>end).map(([a])=>Math.max(a,end)));
    if(!Number.isFinite(next)) break;
    end=next+HOUR_MS;
    const what={};
    for(const u of units) if(u.at>=next && u.at<end) what[u.kind]=(what[u.kind]||0)+1;
    out.push({at:next,what,raw:total(units.filter(u=>u.at>=next && u.at<end).map(u=>POINTS[u.kind])),kept:total(kept.filter(c=>c.at>=next && c.at<end).map(c=>c.p))});
  }
  return out;
}

// ── who answers for what ── set.duties = [{from,of:{duty:[ids]}}], the oldest first
export const ownersOn=(set,k,date)=>{ let of=null; for(const v of set.duties||[]) if(!of || v.from<=date) of=v.of; return of?.[k]||[]; };
const DAILY=new Set(['calendar','calls','meetings']);
// The responsibilities of one person with their weights. The 12 points of a week are divided over all of them, also when one had no jobs.
export function groupsOf(set,person,date,found=[]) {
  const out=new Map(), add=k=>{ if(DUTIES[k]?.ignored!==false) out.set(groupOf(k),Math.max(out.get(groupOf(k))??0,weightOf(k))); };
  for(const k of Object.keys(DUTIES)) if(!DAILY.has(k) && ownersOn(set,k,date).includes(person)) add(k);
  if(ownersOn(set,'meetings',date).includes(person)) { add('meetings'); add('calls'); } else if(!(set.seven||[]).includes(person)) add('calendar');
  for(const k of found) add(k);
  return out;
}

// ── all jobs of the team, as things stood at the moment t ──
// raw.orders, bills, wires, egypt = the records. seen = when the Hub last looked at the orders: when the feed is down, nobody gets later by waiting.
export function teamLines(raw,set,t) {
  const out=[], started=dayStart(qualityStart), look=Math.min(t,raw.seen==null ? t : raw.seen+15*MINUTE);
  const give=(l,k=l.k,more)=>{ const when=l.points!=null ? l.at : Math.min(l.due,l.done??Infinity); for(const who of ownersOn(set,k,etDay(Math.max(when,started)))) out.push({...l,...more,who}); };
  for(const o of raw.orders||[]) for(const l of orderLines(o,look)) give({...l,t:look});
  for(const b of raw.bills||[]) for(const l of billLines(b,set)) {
    give(l,l.k==='bills' ? 'bills_checked' : l.k);
    if(l.k==='bills_checked') give(l,'bills_second',{k:'bills_second',line:l.line});
  }
  for(const w of raw.wires||[]) give(wireLine(w));
  for(const l of egyptLines(raw.egypt||{})) give(l,l.k==='egypt_entries' ? 'egypt_money' : l.k);
  for(const f of raw.follow||[]) out.push({...followLine(f),who:f.assigned_to});
  return out;
}

// ── tickets ── like the Hub's live grade, with a built-in ticket of 100
export function ticketsPart(tickets,from,to) {
  const inside=(tickets||[]).filter(([date])=>date>=from && date<=to), latest=new Map(), outcomes=[];
  const daily=average(inside.map(([,,list])=>average([...list.map(t=>t.score),...(freeTicket(list) ? [OKAY] : [])])));
  for(const [,,list] of inside) for(const t of list) { latest.set(t.ticket,t); if(t.closed) outcomes.push(t); }
  for(const t of latest.values()) if(!t.closed && t.late) outcomes.push(t);
  const ended=average(outcomes.map(deadlineScore));
  return daily==null ? null : ended==null ? daily : (daily+ended)/2;
}

// The tickets that cost something, the worst first: one line for each, as it stood last.
export function ticketLines(tickets,from,to) {
  const by=new Map();
  for(const [date,,list] of tickets||[]) if(date>=from && date<=to) for(const t of list) { if(!by.has(t.ticket)) by.set(t.ticket,[]); by.get(t.ticket).push({...t,date}); }
  return [...by.values()].map(list=>{ const t=list.at(-1); return {line:'ticket|'+t.ticket,label:'Ticket '+t.ticket,url:t.id ? '/?tkt='+t.id : undefined,date:t.date,due:t.due,late:t.late,silent:t.silent,closed:!!t.closed,score:average(list.map(x=>x.score))}; })
    .filter(t=>t.score<85 || t.late).sort((a,b)=>a.score-b.score);
}

// ── messages and alerts ──
const FULLDAY=480;
export const answerPoints=minutes=>minutes<=60 ? 100 : clamp(100*(FULLDAY-minutes)/420);
// rows = the days of each message (work-responses.js). One score for each message, and a strike for every workday it waited longer than a full one.
export function messageLines(rows,from,last,today,opened) {
  const by=new Map();
  for(const r of rows||[]) if(r.weight==null && r.date>=from && r.date<=today) { if(!by.has(r.line)) by.set(r.line,[]); by.get(r.line).push(r); }
  return [...by.values()].map(list=>{
    const end=list.at(-1), days=list.filter(r=>r.pending && r.minutes>=FULLDAY && r.date<=last), closed=days.filter(r=>!opened(r)).length;
    return {line:end.line,label:end.label,date:end.date,minutes:end.minutes,score:end.score,pending:end.pending,unopened:closed,unanswered:days.length-closed};
  });
}
// Messages have their own line, a meeting reminder needs no answer, and the one list of the morning (v55.83-AMQ) only shows work that is counted by itself.
const AWARE=/^(CHAT|TEST|MEET)(:|$)|^DAILY:mine$/;
// loops = [{subject,kind,at}] of one person: an alert rang, and later it was opened. minutes(from,to) = the work time in between.
// v55.83-AMZ: the alert that an order inside Canada needs an invoice asks for one thing. The owner, 30 December 2026: "if she does it, then it's considered
// closing the alert ... it depends how long it takes". So the invoice answers it as well, opened or not: whichever came first.
// answered = subject -> {made: when the invoice was made} or {off: the order was cancelled or is not inside Canada any more, so nothing is asked}.
// now = the end of the last day that counts, until = the moment up to which an answer is looked for: later than now only while the month waits to be closed.
export function alertLines(loops,from,last,now,minutes,works,answered,until=now) {
  const first=new Map(), out=[];
  for(const e of loops||[]) if(e.kind==='rang' && e.inlist!=='true' && !AWARE.test(e.subject) && !first.has(e.subject)) first.set(e.subject,e.at); // inlist = nothing rang, it only stands in the list of the morning
  for(const [subject,at] of first) {
    if(etDay(at)<from || at>=now) continue;
    const seen=loops.find(e=>e.subject===subject && e.at>=at && e.at<=until && ['opened','tapped','slept','refused','tkt_looked','chat_opened','chat_acked'].includes(e.kind))?.at??null, {made,off}=answered?.get(subject)??{};
    const done=made!=null && made<=now ? Math.min(seen??Infinity,Math.max(at,made)) : seen, n=minutes(at,done??now);
    if(done==null && (n<FULLDAY || off<=now)) continue;
    let unopened=0;
    if(done==null) for(let date=shift(etDay(at),1);date<=last;date=shift(date,1)) if(works(date) && minutes(at,dayEnd(date))>=FULLDAY) unopened++;
    out.push({line:'alert|'+subject,label:'Alert of '+said(etDay(at)),date:etDay(at),minutes:Math.round(n),score:done!=null ? answerPoints(n) : 0,pending:done==null,unopened,unanswered:0});
  }
  return out;
}

// ── the calendar ──
// What shows that a meeting or a visit took place: a note on its day, what was written about it, and who marked it as held.
export function proofOf(events,remarks,presses) {
  const both=stamp=>{ const at=Date.parse(stamp||''); return [etDay(at),onClock(at,CAIRO).date]; }, dayOf=new Map(events.map(e=>[e.id,e.event_date])), held=new Map();
  const noteDays=remarks.filter(n=>!dayOf.has(n.event_id) || both(n.created_at).includes(dayOf.get(n.event_id))), key=n=>n.event_id+'|'+n.author_id;
  for(const p of presses) { if(!held.has(p.record_id)) held.set(p.record_id,[]); held.get(p.record_id).push([p.changed_by,p.created_at]); }
  return {noted:new Set(noteDays.map(key)),wrote:new Set(remarks.filter(n=>tells(n.note_text)).map(key)),held,noteDays};
}
// An entry of the calendar the owner took off the list (ev + its number) has no point, no minus and no time, for nobody.
export const calendarsOf=(raw,people=raw.people)=>new Map(people.map(p=>[p.id,calendarOf(raw.events||[],p.id,raw.proof,raw.came).map(e=>raw.excused?.has('ev'+e.id) ? {...e,out:true} : e)]));

// ── one person ──
const zoneOf=h=>/cairo/i.test(h?.time_zone||'') ? CAIRO : NEW_YORK;
// The normal hours of a person: the own ones a super admin saved in the calendar ("Hours and days off"), otherwise those of the whole team. One pair for both, being on time
// and work outside of them.
const clockAt=t=>{ const at=/^\d{2}:\d{2}/.exec(t||'')?.[0]; return at==='24:00' ? '00:00' : at; };
// raw.hours = {person: [{from,...hours}]}, the oldest first: new hours count from their day, the days before it keep the hours they had. Without from: always.
export const hoursOf=(raw,person,date)=>{ const h=[raw.hours?.[person]].flat().findLast(h=>h && (!h.from || h.from<=date)); return clockAt(h?.from_time) && clockAt(h?.to_time) ? h : NORMAL; };
const startOfDay=(h,date)=>momentOf(date,clockAt(h.from_time),zoneOf(h));
// The same hours around one day, from clock to clock: in the night when a clock changes they are an hour longer or shorter. An end at or before the start is
// on the next day. They are never shorter than a full day, so nobody makes normal work extra with short hours.
export function normalHours(h,date,least=FULL.signed) {
  const next=clockAt(h.to_time)<=clockAt(h.from_time) ? 1 : 0;
  return [-1,0,1].map(n=>[startOfDay(h,shift(date,n)),momentOf(shift(date,n+next),clockAt(h.to_time),zoneOf(h))]).map(([a,b])=>[a,Math.max(b,a+least*HOUR_MS)]);
}
const offices=new Map(), office=date=>{ if(!offices.has(date)) { if(offices.size>800) offices.clear(); offices.set(date,[momentOf(date,'09:00',NEW_YORK),momentOf(date,'17:00',NEW_YORK)]); } return offices.get(date); };
// When a message has to be answered that day: 9 to 5 in New York. For somebody with own hours the part of it both share, and when they share nothing the own ones.
export function answerHours(raw,person,date) {
  const h=hoursOf(raw,person,date);
  if(h===NORMAL) return [office(date)];
  const own=union(normalHours(h,date,0)), both=cut(own,...office(date));
  return both.length ? both : cut(own,dayStart(date),dayEnd(date));
}
export function personDays(raw,set,member,{from,last,now}) {
  const id=member.id, seven=(set.seven||[]).includes(id), signs=raw.signs?.[id]||[], active=raw.active?.[id]||[], events=raw.calendars.get(id), rows=new Map(member.days.map(d=>[d.date,d]));
  const work=new Map(), acts=new Map(), put=(map,date,x)=>{ if(!map.has(date)) map.set(date,[]); map.get(date).push(x); };
  for(const r of raw.rows||[]) if(r.person===id && r.date>=from && r.date<=last) put(work,r.date,r);
  for(const a of raw.acts||[]) if(a.who===id) put(acts,etDay(a.at),a);
  // Somebody who is new answers from the day after the first sign-in. An older account answers from the first day of the grade.
  const first=member.days.reduce((f,d)=>dailyScore(d) && (!f || d.date<f) ? d.date : f,null);
  const begin=member.since<rolloutDate ? from : first ? shift(first,1) : null, out=[], free=new Map(), extra=[];
  if(!begin || begin>last) return {days:[],free,extra,all:[],unknown:true,begin};   // nobody can say yet how this person works
  // The work of one day: what was done, when, and how much of it counts.
  const doneOn=(date,{start,end,mine,spans,signed})=>{
    const list=acts.get(date)||[], counts={}, there=new Set();               // there = done in the Warehouse
    for(const r of work.get(date)||[]) { counts[r.kind]=(counts[r.kind]||0)+r.n; if(r.source==='warehouse') there.add(r.kind); }
    for(const a of list) if(a.own) counts[a.kind]=(counts[a.kind]||0)+1;                       // actions the daily count does not have
    const least=(kind,n)=>{ if(n>(counts[kind]||0)) counts[kind]=n; };
    for(const kind of ['meeting_note','egypt_treasury']) least(kind,new Set(list.filter(a=>a.kind===kind).map(a=>a.ref)).size);
    const met=mine.filter(e=>e.seen && e.kind!=='meeting');                 // whoever only came to it (guest) has the time, not the point
    for(const kind of ['visit','call']) least(kind,met.filter(e=>e.kind===kind).length);
    const once=countedOnce(counts,list), all=cut(active,start,end), whole=all.length ? all : cut(signs,start,end), base=whole.length ? whole : [[start+9*HOUR_MS,start+9*HOUR_MS+Math.max(1,signed)*HOUR_MS]];
    const units=placed(once,[...list,...met.map(e=>({kind:e.kind,at:e.at,ref:e.id}))],{all:base,warehouse:cut(raw.warehouse?.[id]||[],start,end)},kind=>there.has(kind)), slots=hoursOfDay(units,spans);
    return {counts:once,slots,kept:total(slots.map(s=>s.kept)),blocks:slots.length};
  };
  // The hours of one day. there = the pieces somebody was at the computer, without the waiting at the end of the day (only where movements were recorded).
  const clockOf=date=>{
    const row=rows.get(date), fixed=set.times?.[date]?.[id], start=dayStart(date), end=dayEnd(date), mine=events.filter(e=>e.date===date && !e.out), spans=cut(union(mine.filter(e=>e.span).map(e=>e.span)),start,end), measured=row?.active!=null && !fixed && date>=rolloutDate;
    const all=cut(signs,start,end), there=measured ? stayed(signs,active,start,end,spans) : all, worked=row?.active==null ? null : row.active/3600;
    return {row,fixed,start,end,mine,spans,measured,there,worked,signed:Math.max(there.length ? worked||0 : 0,(row?.logged||0)/3600-(lengthOf(all)-lengthOf(there))/HOUR_MS)};
  };
  const full=seven ? PART.signed : FULL.signed;
  for(const date of datesOf(from>begin ? from : begin,last)) {
    const {row,fixed,start,end,mine,spans,measured,there,...hour}=clockOf(date), usual=hoursOf(raw,id,date);
    let {signed,worked}=hour;
    if(measured && !there.length && signed<1/60) { signed=0; worked=null; }   // only the end of the day before
    // The recording began in the middle of 15 December 2026: the whole day comes from the older list, as active as the rest of it.
    if(fixed && signed>0) { const whole=Math.max(signed,Math.min(8,(Date.parse(fixed[1])-Date.parse(fixed[0]))/HOUR_MS)); if(worked!=null) worked=worked/signed*whole; signed=whole; }
    const away=Math.min(8,outside(spans,there)/HOUR_MS), busy=cut(active,start,end);
    // One meeting counts once. Attendance counts its time as active from the check-in, while signed in. When that is not the planned hour, the idle part
    // of it (as idle as the rest of the day) is taken off the planned hour. twice = that time, idle = how much of it nobody worked.
    const told=without(mine.filter(e=>e.here).map(e=>e.here),spans), twice=cut(without(told,without(told,there)),start,end), rest=lengthOf(without(there,twice)), idle=rest>0 ? Math.max(0,1-lengthOf(without(busy,twice))/rest) : 1;
    const awayActive=clamp((outside(spans,busy)-idle*lengthOf(twice))/HOUR_MS,0,8);
    if(!seven && dayOff(member,date)) {                                     // a day off: the hours and the work are extra, nothing is owed
      if(signed+away>0) { const w=monday(date), f=free.get(w)??[0,0]; free.set(w,[f[0]+signed+away,f[1]+(worked||0)+awayActive]); }
      const day={date,off:true,signed,worked,away,awayActive,spans,...doneOn(date,{start,end,mine,spans,signed})};
      if(signed+away>0 || day.kept>0) extra.push(day);
      continue;
    }
    if(seven && member.calendar?.vacation?.[date] && !(signed+away>0)) { out.push({date,vacation:true}); continue; }
    const missed=!(signed+away>0);
    const day={date,missed,signed,worked:signed>0 || worked!=null ? worked : missed ? null : 0,away,awayActive,spans};
    // The active time after a full day, from all sign-ins of that day. The database only knows the ones of the browser and misses those seen from the movements.
    if(row?.overtime_active!=null) day.extraActive=(measured ? shared(busy,after(there,full*HOUR_MS))/HOUR_MS : row.overtime_active/3600)+away;
    // Extra credit for active work outside the own normal hours, early, late or after midnight. Only active time and checked-in meetings, never being signed in.
    if(!missed) {
      const normal=normalHours(usual,date,full), hours=cover=>Math.max(0,lengthOf(without([...busy,...spans],cover))-idle*lengthOf(without(twice,cover)))/HOUR_MS;
      day.beyond=hours(normal);
      day.apart=hours([...normal,...after([...there,...spans],full*HOUR_MS)]);
      const was=[...there,...spans];                          // the normal hours somebody was there: the hours outside count as far as these were worked
      day.covered=(lengthOf(was)-lengthOf(without(was,normal)))/HOUR_MS;
    }
    // On time: there when the normal hours begin and still there, or having worked before (lateBy). A visit written down after it began counts from the moment it
    // was written.
    const begins=startOfDay(usual,date), proved=[...(fixed ? [[Date.parse(fixed[0]),Date.parse(fixed[1])]] : []),...there,...mine.filter(e=>e.span).map(e=>{ const a=e.written<=begins ? e.span[0] : Math.max(e.span[0],e.written); return [a,Math.max(a+6*MINUTE,e.span[1])]; })], came=Math.min(...proved.map(([a])=>a));
    day.first=Number.isFinite(came) ? came : null;
    const late=seven || day.first==null ? 0 : lateBy(proved,begins,now);
    day.onTime=onTime(late);
    if(day.onTime<1) day.late=late;
    Object.assign(day,doneOn(date,{start,end,mine,spans,signed}));
    day.log=(raw.logs?.[id]||[]).includes(date);
    day.planned=(raw.events||[]).some(e=>e.event_date===date && (e.assigned_to||e.created_by)===id && !e.cancelled_at && etDay(Date.parse(e.created_at))<date) || (raw.follow||[]).some(f=>f.assigned_to===id && f.due_date===date && etDay(Date.parse(f.created_at))<date);
    out.push(day);
  }
  // The hours of the days off, week by week, shared over the days that count.
  if(!seven) return {days:out,free,extra,all:out,over:out.length ? total([...free.values()].map(([h,a])=>dayOffPoints(Math.min(MOST_OFF,h),a)))/out.length : 0};
  // 7 days a month of 5 hours: the best ones count, at least one in every full week. A week belongs to the month of its Saturday.
  // A week is judged when its Sunday is over: a day on Sunday still counts for it. So the days of a week that still runs are not owed yet.
  const until=shift(monday(last),6)<etDay(now) ? last : shift(monday(last),-1);
  const there=out.filter(d=>!d.vacation && !d.missed), owed=out.filter(d=>!d.vacation && d.date<=until).length, need=Math.round(7*owed/Number(lastOf(from).slice(8,10)));
  const fullDay=date=>clockOf(date).signed>=PART.signed;
  const weeks=weeksOf(from,last).map(w=>[...w,shift(w[5],1)]).filter(w=>w[6]<etDay(now) && !w.some(d=>(d<from || d>last) && fullDay(d)) && !w.slice(0,6).every(d=>d<from || member.calendar?.vacation?.[d]));
  // Days above the ones owed are extra, with their hours and with their work.
  const days=owedDays(there,need,weeks), rest=there.filter(d=>!days.some(x=>x.date===d.date)).map(d=>({...d,part:true,more:true}));
  return {days,free,extra:rest,all:there,over:days.length ? total(rest.map(d=>dayOffPoints(d.signed+d.away,(d.worked||0)+d.awayActive)))/days.length : 0};
}

export function gradePerson(raw,set,member,lines,period) {
  const {from,to,now,today,last,end,cutoff,close}=period, id=member.id, seven=(set.seven||[]).includes(id), weekly=ownersOn(set,'meetings',last).includes(id), q=raw.quality.people[id]||{items:[],tickets:[],good:[],bad:[],ratings:[]};
  const {days,free,extra,all,over,unknown,begin}=personDays(raw,set,member,period), missed=new Set(days.filter(d=>d.missed && d.date).map(d=>d.date)), counts=line=>!raw.excused?.has(line) && !raw.excused?.has(excuseKey(line));
  if(!days.length) return {id,grade:null,unknown:!!unknown && (begin||member.since)<=to};   // unknown = no day of this person can be graded yet. Otherwise nothing was owed, or the person came after this month
  // One closing time for everything: the end of the last day that is over. What was done or went wrong today counts tomorrow, like the hours of today.
  // later = the same for what is still finished before the month is closed.
  const at=cutoff, later=Math.min(dayStart(today),close);
  // ── customer updates ── whoever answers for them owes 4 every workday. A day the owner took off the list is left out.
  const owes=date=>date>=UPDATES.from && ownersOn(set,'crm',date).includes(id) && counts(updateKey(id,date));
  // A missed day has its own minus: it is shown and left out of the average.
  const told=date=>{ const list=(raw.updates||[]).filter(u=>u.who===id && u.date===date).map(({at,customer,name,same})=>({at,customer,name,...(same ? {same} : {})})); return {date,line:updateKey(id,date),list,score:updatesScore(list.length)}; };
  const updates=days.filter(d=>d.date && owes(d.date)).map(d=>({...told(d.date),missed:!!d.missed}));
  // ── the end of the month before ── its days after its last Saturday belong to the first week of this month, for what was never done
  const first=firstDay(from), early0=first<from ? personDays(raw,set,member,{from:first,last:shift(from,-1),now}).all.filter(d=>d.date) : [];
  for(const d of early0) if(d.missed) missed.add(d.date);
  // The meetings and visits of the last days of December stay with the practice: the first official month begins on 1 January. Jobs keep their dates.
  const since=from===OFFICIAL ? from : first;
  // ── own jobs ──
  const pauses=l=>raw.waiting?.get(excuseKey(l.line));
  // On a day off nobody has to work: only what was really done counts.
  const entries=raw.calendars.get(id).filter(e=>!e.guest && !e.out && !(['never','late'].includes(e.state) && dayOff(member,e.date))), calendar=entries.filter(e=>e.date>=(e.kind==='call' ? first : since) && e.date<=last);
  const own=[...liveLines(q.items,{firstLook:raw.firstLook,orders:raw.orderById,missed,no:set.no}),
    ...[...early0.filter(d=>!d.missed && owes(d.date)).map(d=>told(d.date)),...updates.filter(u=>!u.missed)].map(u=>updateLine(id,u)),
    ...calendar.filter(e=>!weekly || e.kind==='call').map(e=>calendarLine(e,weekly ? 'calls' : 'calendar',missed)).filter(Boolean)];
  const mine=t=>[...lines(t).filter(l=>l.who===id),...own].filter(l=>counts(l.line)).map(l=>pauses(l) ? {...l,pauses:pauses(l)} : l);
  const start=dayStart(from), jobs=[], show=[], stood=mine(at), early=stood.filter(l=>l.only!=='ignored' && l.k!=='bills_second' && l.start!=null && l.points==null && l.done!=null && l.done<=at && l.due>l.start);
  for(const l of stood) {
    if(l.only==='ignored' || !inPeriod(l,start,end)) continue;
    const p=linePoints(l,l.t??at);
    if(p==null) continue;
    jobs.push({k:l.k,p,w:weightOf(l.k)});
    show.push({k:l.k,line:l.line,label:l.label,url:l.url,p,due:l.due,done:l.done!=null && l.done<=at ? l.done : null,skip:l.skip});
  }
  // extra credit: finished in the first half of its time
  for(const d of all) {
    const list=early.filter(l=>etDay(l.done)===d.date);
    d.fast={n:list.length,early:list.filter(l=>l.done-l.start<=(l.due-l.start)/2).length};
  }
  for(const d of [...days,...extra]) if(!d.fast) d.fast=all.find(x=>x.date===d.date)?.fast;
  // ── ignored jobs ── every Saturday that is over
  const there=new Map([...early0,...days].filter(d=>d.date && !d.missed).map(d=>[d.date,1-gone(d)]));
  const saturdays=weeksOf(from,to).filter(w=>dayEnd(w[5])<=now), ends=saturdays.map(w=>dayEnd(w[5]));
  const table=mine(later).filter(l=>l.only!=='quality' && DUTIES[l.k]?.ignored!==false && (l.points!=null ? l.skip || l.done!=null : true) && inPeriod(l,dayStart(first),end))
    .filter(l=>l.points!=null || l.done!=null || l.due<at).map(l=>({k:groupOf(l.k),w:weightOf(l.k),line:l.line,label:l.label,url:l.url,due:l.due+(l.points!=null ? 0 : paused(l.pauses,l.done??later)),done:l.done!=null && l.done<=later ? l.done : null,half:l.half,skip:l.skip,part:there.get(l.day)??1}));
  const groups=groupsOf(set,id,last,table.map(l=>l.k)), sum=total([...groups.values()]);
  const share=saturdays.map(w=>w.filter(d=>!dayOff(member,d)).length/w.filter(d=>!isSunday(d)).length), left=ignored(table,ends,dayStart(qualityStart),seven ? [] : share,sum,later,first>qualityStart ? dayStart(first) : -Infinity);
  // ── meetings ── the week of a Saturday, with the Sunday before it
  // The first official week begins on 1 January: the days of practice before it bring no meetings and owe none.
  const weeks=weekly ? saturdays.map((w,i)=>{
    const own=from===OFFICIAL && w[0]<OFFICIAL ? w.filter(d=>d>=OFFICIAL) : w, begins=own===w ? shift(w[0],-1) : own[0], part=own===w ? share[i] : own.filter(d=>!dayOff(member,d)).length/6;
    const week=e=>!e.guest && e.kind!=='call' && e.date>=begins && e.date<=w[5], list=entries.filter(week), out=raw.calendars.get(id).filter(e=>e.out && week(e)), need=Math.round((set.weekly??MEETINGS)*part);
    return {from:own[0],to:w[5],...meetingWeek(list.map(e=>e.state),need),list:[...list,...out].sort((a,b)=>a.date<b.date ? -1 : a.date>b.date ? 1 : 0).map(e=>({id:e.id,line:'ev'+e.id,date:e.date,kind:e.kind,title:e.title,state:e.out ? 'out' : e.state,made:e.made}))};
  }) : [];
  // ── messages and alerts ──
  const works=date=>seven ? all.some(d=>d.date===date) : !dayOff(member,date) && !isSunday(date);
  const minutes=(a,b)=>{ let n=0; for(let d=etDay(a);d<=etDay(b);d=shift(d,1)) { const l=seven ? cut(raw.signs?.[id]||[],Math.max(a,dayStart(d)),Math.min(b,dayEnd(d))) : works(d) ? cut(answerHours(raw,id,d),a,b) : []; n+=lengthOf(l)/MINUTE; } return n; };
  const loops=raw.loops?.[id]||[], opened=r=>{ const m=/^answer\|(\d+)\|/.exec(r.line); return r.line.startsWith('team|') || (!!m && loops.some(e=>e.kind==='chat_opened' && Number(e.from)<Number(m[1]) && Number(e.line)>=Number(m[1]) && etDay(e.at)<=r.date)); };
  const messages=[...messageLines(q.responses,from,last,last,opened),...alertLines(loops,from,last,at,minutes,works,raw.answered,later)].filter(m=>counts(m.line));
  const dated=(list,a,b)=>(list||[]).filter(x=>(x.date??x[0])>=a && (x.date??x[0])<=b), inside=list=>dated(list,from,last), running=today<=to ? today : last, tomorrow=list=>last<running ? dated(list,running,running) : [];
  const team=inside(q.responses).filter(r=>r.weight!=null), mistake=b=>b.kind!=='ticket_reopened', bad=inside(q.bad).filter(mistake), problems=inside(q.problems), given=dated(q.ratings,from,running), ratings=given.filter(r=>r.date<=last);
  const soon={problems:tomorrow(q.problems),bad:tomorrow(q.bad).filter(mistake)};   // of today: shown apart, counted when the day is over
  // The day decides the scale. Who may read the note depends on when it was written: before the switch it was for the owner alone.
  const scoreOf=r=>r.points/5+5, open=r=>!!set.switched && Date.parse(r.at??0)>=Date.parse(set.switched), points=r=>dayScore(r.date,scoreOf(r));
  const f={jobs,updates:updates.filter(u=>!u.missed).map(u=>u.list.length),owed:updates.length,struck:struck(problems.map(p=>[p.date,p.cost])),tickets:ticketsPart(q.tickets,from,last),ticketCount:new Set(inside(q.tickets).flatMap(([,,l])=>l.map(t=>t.ticket))).size,answers:messages.map(m=>m.score),good:total(inside(q.good).map(([,n])=>n)),cost:total(bad.map(b=>({bill_reopened:5,invoice_reopened:10}[b.kind]??5))),mistakes:bad.length,
    problems:total(problems.map(p=>p.cost))/STRIKE.problem,unopened:total(messages.map(m=>m.unopened)),unanswered:total(messages.map(m=>m.unanswered))+total(team.map(r=>r.weight)),
    over:over||0,
    more:days.length ? total(extra.map(productivityDay))/days.length : 0,
    meetings:total(weeks.map(w=>w.points)),meetingPlus:total(weeks.map(w=>w.plus)),ignored:left.points,own:ratings.map(points),workdays:monthDays(to),months:1};
  const g=grade(days,f);
  return {id,hours:hoursOf(raw,id,last),grade:g,first,days,extra,f,free:Object.fromEntries(free),lines:show,updates,soon,updatesToday:today>last && today>=from && today<=to && works(today) && owes(today) ? told(today) : null,tickets:ticketLines(q.tickets,from,last),ignored:left,groups:[...groups].map(([k,w])=>({k,w,name:nameOf(k)})),weeks,messages,bad,problems,
    ratings:given.map(r=>({...r,...(open(r) ? {open:true} : {}),...(r.date>last ? {later:true} : {}),score:scoreOf(r),worth:points(r)/monthDays(to)}))};
}

// ── the whole team ──
// raw.lacks(id) = what could not be read for this person: ['messages','hours','manager','warehouse']. Such a grade is not final and has no place.
export function gradeTeam(raw,set,{from,to,now,close=Infinity}) {
  const today=etDay(now), last=to<today ? to : shift(today,-1);             // today counts when it is over
  if(last<from) return {from,to,last,people:[]};
  const period={from,to,now,today,last,end:dayEnd(to),cutoff:dayEnd(last),close}, kept=new Map();
  const lines=t=>{ if(!kept.has(t)) kept.set(t,teamLines(raw,set,t)); return kept.get(t); };
  raw={...raw,calendars:calendarsOf(raw)};
  const everybody=raw.people.filter(p=>set.team.includes(p.id) || p.id===set.manager).map(p=>gradePerson(raw,set,p,lines,period)), people=everybody.filter(p=>p.grade);
  // The manager: 80% the own grade, 20% the average of the team. Somebody of the team who was off for the whole time leaves the average to the others. Somebody
  // nobody can grade yet does not: without that grade the manager's is not final.
  const boss=people.find(p=>p.id===set.manager), mine=(set.managed||set.team).filter(id=>id!==set.manager), team=people.filter(p=>mine.includes(p.id));
  const absent=mine.filter(id=>!team.some(p=>p.id===id) && (everybody.find(p=>p.id===id)?.unknown??true));
  for(const p of people) { p.lacks=raw.lacks?.(p.id)||[]; p.final=p.grade.final && !p.lacks.length; }
  // As long as one grade of the team is not final, the own work of the manager stands alone and the team's part waits: leaving that person out would quietly
  // change the team.
  for(const p of people) {
    p.total=p.grade.total;
    if(p===boss && (team.length || absent.length)) {
      const waits=[...team.filter(x=>!x.final).map(x=>x.id),...absent];
      if(!waits.length) { p.team=average(team.map(x=>x.grade.total)); p.total=SHARE*p.grade.total+(1-SHARE)*p.team; } else { p.teamOpen=true; p.teamWaits=waits; p.final=false; }
    }
    p.shown=shown(p.total);
    p.word=word(p.total);
  }
  return {from,to,last,people};
}
export const SHARE=.8;

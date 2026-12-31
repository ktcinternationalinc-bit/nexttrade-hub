// The one attendance screen: the hours of any period, from the same calculation as the attendance of the work grade (personDays), so the two never differ.
// Every percent is of the hours a person owes: 8 on a workday, 5 on each of 7 days a month for whoever has that rule. Today is shown apart, a day counts when it is over.
// Who sees what is decided here, on the server. The owner: everybody, with the score. Another super admin: the hours of everybody. The manager: the hours of the people
// the owner named (settings.managed). Any other supervisor: the hours of the own people. Nobody but the owner is ever sent a score.
import { attendanceSummary } from './attendance-summary';
import { addSessionTimes } from './attendance-times';
import { loadLastInput } from './attendance-input';
import { ownerCheck } from './alert-rules-server';
import { hoursWords } from './calendar-time';
import { dayOff, shift, rolloutDate } from './supervisor-time';
import { average, etDay, qualityStart } from './work-quality';
import { once, readAll, readExcused } from './work-quality-server';
import { FULL, NORMAL, PART, attendanceDay } from './grade5-rules';
import { blankDays, calendarsOf, freeOn, hoursOf, personDays, piecesOf, proofOf } from './grade5-people';
import { readCalendar, readHours, readLog, readSet, startingSet } from './grade5-server';

const seconds=hours=>hours==null ? null : Math.round(hours*3600);
// 0 to 10 like the grade. Extra hours show in the percent and count whole in the grade.
const outOfTen=points=>Math.min(10,Math.max(0,Math.round(points)/10));
const sum=(list,of)=>list.reduce((n,x)=>n+(of(x)||0),0);

// ── who sees whom ── ids = null: everybody
export async function scopeOf(db,profile) {
  const kept=await readSet(db), {set,users}=await startingSet(db,kept.saved), all=profile.role==='super_admin';
  const ids=all ? null : new Set(profile.id===set.manager ? set.managed : users.filter(u=>u.reports_to===profile.id).map(u=>u.id));
  ids?.delete(profile.id);
  return {all,owner:all && (await ownerCheck(db,profile.id)).ok,ids,set,users};
}
export const inScope=(scope,rows)=>scope.ids ? rows.filter(r=>scope.ids.has(r.user_id)) : rows;

// ── one person ── raw and set as for the grade. from, to = the period, scored = the owner looks and this person is graded, owes = false for the owners of the company
export function personTable(raw,set,member,{from,to,now,scored=false,owes=true}) {
  const today=etDay(now), end=to<today ? to : today, seven=(set.seven||[]).includes(member.id), rows=new Map(member.days.map(d=>[d.date,d])), nothing={days:[],extra:[],all:[]};
  const start=from<qualityStart ? qualityStart : from, last=end<today ? end : shift(today,-1), counted=end>=start, days=(a,b)=>owes && a<=b ? personDays(raw,set,member,{from:a,last:b,now}) : nothing;
  const past=days(start,last), running=end===today ? days(today,today) : nothing, live=counted && start>last, main=live ? running : past, entries=new Map([...past.all,...past.days,...past.extra,...running.days,...running.extra].filter(d=>d.date).map(d=>[d.date,d]));
  const line=date=>{
    const d=entries.get(date), row=rows.get(date), t=row?.times, vacation=!!member.calendar?.vacation?.[date], blank=raw.blank?.includes(date);
    const kind=d && !d.vacation ? d.off ? 'off' : d.more ? 'more' : d.missed ? date===today ? 'open' : 'missed' : 'work' : blank ? 'blank' : vacation ? 'vacation' : row?.logged>0 ? 'plain' : (d || owes && !seven && date>=start && dayOff(member,date)) ? 'off' : null;
    if(!kind) return null;
    const judged=d && !d.vacation, signed=judged ? d.signed : (row?.logged||0)/3600, measured=row?.active!=null, away=judged ? d.away : 0;
    return {date,kind,signed:seconds(signed+away),active:judged ? d.missed ? 0 : d.worked==null ? null : seconds(d.worked+d.awayActive) : measured ? row.active : null,visits:judged ? seconds(d.awayActive) : 0,
      idle:measured && signed>0 ? seconds(Math.max(0,signed-(judged ? d.worked||0 : row.active/3600))) : null,waited:judged && measured ? Math.max(0,row.logged-seconds(signed)) : 0,
      ...(d?.late>0 ? {late:Math.round(d.late*60)} : {}),...(row?.timeouts ? {timeouts:row.timeouts} : {}),first:d?.first??t?.first??null,move:row?.lastInput??null,out:t?.final??null,
      ...(t?.automatic ? {auto:true} : {}),...(t?.open ? {open:true} : {}),...(t?.continues ? {continues:true} : {}),...(t?.overnight ? {overnight:true} : {}),
      ...(scored && kind==='work' && date!==today ? {score:outOfTen(attendanceDay(d))} : {}),...(scored && kind==='missed' ? {score:0} : {})};
  };
  const list=[], first=member.days[0]?.date??start, begin=[from,first<start ? first : start].sort().at(-1);
  for(let date=end;date>=begin;date=shift(date,-1)) { const l=line(date); if(l) list.push(l); }
  // A person who owes nothing, or whom nobody can judge yet, has the plain hours.
  const judged=owes && counted && !main.unknown, plain=list.filter(l=>l.kind==='plain'), full=d=>d.part ? PART.signed : FULL.signed, came=main.days.filter(d=>!d.missed), timed=main.days.filter(d=>d.missed || d.worked!=null);
  const extra=judged ? main.extra : [], total=judged ? {days:came.length,owed:main.days.length,hours:sum(main.days,full)*3600,signed:seconds(sum(came,d=>d.signed+d.away)),active:timed.length || !main.days.length ? seconds(sum(came,d=>d.worked==null ? 0 : d.worked+d.awayActive)) : null,
    activeOf:sum(timed,full)*3600,visits:seconds(sum(came,d=>d.awayActive)),late:came.filter(d=>d.onTime<1).length,unmeasured:came.filter(d=>d.worked==null).length,extra:seconds(sum(extra,d=>d.signed+d.away)),extraDays:extra.filter(d=>d.signed+d.away>0).length} :
    {days:plain.length,signed:sum(plain,l=>l.signed),active:plain.some(l=>l.active!=null) ? sum(plain,l=>l.active) : null,unmeasured:plain.filter(l=>l.active==null).length};
  const usual=hoursOf(raw,member.id,end), now0=running.days[0]??running.extra[0];
  return {id:member.id,name:member.name,since:member.since,calendar:member.own??member.calendar,...(seven ? {seven:true} : {}),...(usual!==NORMAL ? {hours:hoursWords(usual)} : {}),...(judged ? {judged:true} : {}),...(live && judged ? {live:true} : {}),total,
    // the hours from before the first counted day: only sign-ins were recorded then
    ...(judged && plain.length ? {before:{days:plain.length,signed:sum(plain,l=>l.signed)}} : {}),
    ...(judged && !live && end===today ? {today:now0 && !now0.missed ? {signed:seconds(now0.signed+now0.away),active:now0.worked==null ? null : seconds(now0.worked+now0.awayActive),...(now0.off ? {off:true} : {})} : running.days.length ? {signed:0} : null} : {}),
    ...(scored && judged && !live && main.days.length ? {score:outOfTen(average(main.days.map(attendanceDay))+(main.over||0))} : {}),days:list};
}

// ── what the screen gets ──
export async function attendanceTable(db,profile,{from,to,since=0,now=Date.now()}) {
  const scope=await scopeOf(db,profile), {set,users}=scope, today=etDay(now), end=to<today ? to : today, start=from<qualityStart ? qualityStart : from;
  // A week of the 7-days rule reaches over the first and the last day.
  const back=shift(start,-8)<qualityStart ? qualityStart : shift(start,-8), until=shift(end,7)<today ? shift(end,7) : today, keep=(name,read)=>once('attendance '+name+' '+back,read);
  const [everybody,hours,log,calendar,excused]=await Promise.all([attendanceSummary(db,null,{since}),readHours(db,keep),until<rolloutDate ? [] : readLog(db,from<back ? from : back,until),keep('calendar',()=>readCalendar(db,back,today)),readExcused(db)]);
  if(!hours) throw Error('The normal hours could not be read');
  const shown=everybody.filter(p=>!scope.ids || scope.ids.has(p.id)), who=new Set(shown.map(p=>p.id)), [events,remarks,presses,came]=calendar;
  // Days without recorded movements come from the older list of sign-ins.
  const legacy=shown.filter(p=>p.days.some(d=>d.idle==null && d.date>=from && d.date<=end)).map(p=>p.id);
  const old=legacy.length || back<rolloutDate ? await readAll(()=>db.from('user_sessions').select('user_id,date,login_at,logout_at,logout_reason').gte('date',from<back ? from : back).lte('date',end).order('id')) : [];
  addSessionTimes(shown,log,from,end,false,new Date(now));
  addSessionTimes(shown,old,from,end,true,new Date(now));
  const inputReady=await loadLastInput(db,shown,null,from,end);
  const older=old.filter(s=>s.date>=qualityStart && s.date<rolloutDate);
  const blank=blankDays(everybody,back,until<today ? shift(until,1) : today,set.counted,piecesOf(log,older,new Set(everybody.map(p=>p.id)),now)), people=freeOn(shown,blank).map((p,i)=>({...p,own:shown[i].calendar}));
  const raw={...piecesOf(log,older,who,now),people,events,proof:proofOf(events,remarks,presses),came,hours,blank,excused:new Set(excused.filter(e=>!e.counts).map(e=>e.line))};
  raw.calendars=calendarsOf(raw);
  const role=new Map(users.map(u=>[u.id,u.role])), graded=new Set([...set.team,set.manager]);
  return {inputReady,canEditCalendar:scope.all,owner:scope.owner,from:start,to:end,last:end<today ? end : shift(today,-1),today,hours:hoursWords(NORMAL),blank:blank.filter(d=>d>=from && d<=end),
    members:people.map(p=>personTable(raw,set,p,{from,to:end,now,scored:scope.owner && graded.has(p.id),owes:!['super_admin','accountant'].includes(role.get(p.id))}))};
}

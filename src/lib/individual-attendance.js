import { combine, labels, rounded, scoreChecks } from './work-grades';
import { qualityPeriod, qualityStart, qualityWeights } from './work-quality';
import { activityShares, minuteET, percentage, targetSeconds } from './supervisor-time';

const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit',second:'2-digit'});
const number=n=>Number.isFinite(n)?Math.round(n*100)/100:null;
const time=s=>s==null ? null : [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,'0')).join(':');
const counts=s=>s?.n ? s.pass+' of '+s.n : null;

export function dailyLines(person,work,today) {
  const byDate=new Map(work?.days.map(d=>[d.date,d]));
  return person.days.map(day=>{
    const {date,score:s,row:r,excused}=day;
    const t=r?.times, w=byDate.get(date);
    const present=r!=null, measured=r?.idle!=null;
    const first=t?.first, last=t?.final;
    const late=first!=null&&!t.overnight ? Math.max(0,Math.round((minuteET(first)-540)*60)) : null;
    const early=last!=null&&!t.continues&&!(t.today&&t.asOfMinute<1020) ? Math.max(0,Math.round((1020-minuteET(last))*60)) : null;
    const status=excused || (day.off?'Day off':s?.missed?'No-show':date===today?'In progress':
      !present?'No tracking':s?.checks?.missing?'Times unverified':measured?'Logged in':'Login only');
    const workCounts=Object.entries(w?.counts||{});
    const detail=workCounts.map(([k,n])=>labels[k]+' '+n+' × '+(w.ratings[k]??5)+' = '+n*(w.ratings[k]??5)).join(' | ');
    const tax=workCounts.filter(([k])=>k.startsWith('tax_')).reduce((sum,[k,n])=>sum+n*(w.ratings[k]??5),0);
    const scores={attendance:s?.points,productivity:w?.metrics.productivity.points,efficiency:w?.metrics.efficiency.points};
    const sample={};
    if(w) scoreChecks(w.checks,work.complete,scores,sample);
    // One Quality grade from December 23, 2026. Earlier dates keep their own two grades.
    const quality=date>=qualityStart ? qualityPeriod(work?.quality,date,date,1) : null;
    if(quality) {
      delete scores.timely;
      scores.quality=quality.score;
    }
    let {coverage,overall}=combine(scores,quality ? qualityWeights : undefined);
    if(quality?.adjustment && overall!=null) overall=rounded(Math.min(100,Math.max(0,overall+quality.adjustment)));
    const shares=activityShares(r?.active,r?.idle);
    const line={
      'Date ET':date,Status:status,'First login ET':t?.overnight?'Already signed in':first!=null?clock.format(first):null,
      'Late by':time(late),'Final logout ET':t?.open?'Still signed in':t?.continues?'Continued overnight':last!=null?clock.format(last):null,
      'Left early by':time(early),'Logout type':last==null?null:t.automatic?'Automatic':'Recorded',
      'Attendance /100':s?.points,'Personal grade':overall,'Coverage %':coverage,
      Logged:time(r?.logged),'8h target %':day.off?null:s?.missed?0:!present||r.logged==null?null:percentage(Math.min(targetSeconds,r.logged),targetSeconds),
      Active:time(r?.active),'Active %':shares.activePct,Idle:time(r?.idle),'Idle %':shares.idlePct,
      'Sign-in pts':s?.signIn,'Schedule pts':number(s?.punctuality),'Start adjustment':number(s?.checks?.start),
      'Finish adjustment':number(s?.checks?.end),'Hours pts':number(s?.login),'Active pts':number(s?.activity),
      'Idle deduction':number(s?.deduction),'Overtime pts':number(s?.bonus),'Idle logouts':r?.timeouts,
      'Work records':!work?'Unavailable':!work.complete?'Incomplete':'Available',
      'Work steps':w?.steps,'Difficulty points':w?.credits,'Tax points':w?tax:null,
      Productivity:rounded(scores.productivity),Efficiency:rounded(scores.efficiency),
      'Team comparison':rounded(w?.metrics.efficiency.parts.team),'Target comparison':rounded(w?.metrics.efficiency.parts.target),
      'History comparison':rounded(w?.metrics.efficiency.parts.personal),
      Timeliness:rounded(scores.timely),'On time':quality?null:counts(sample.timely),'Quality & accuracy':rounded(scores.quality),
      'Passed checks':quality?null:counts(sample.quality),'Work calculation':detail
    };
    return {day,line};
  });
}

export function individualCsv(name,lines) {
  if(!lines.length) return '';
  const quote=value=>{
    let raw=String(value??'');
    if(typeof value==='string' && /^\s*[=+@-]/.test(raw)) raw="'"+raw;
    return '"'+raw.replace(/[\r\n]+/g,' ').replaceAll('"','""')+'"';
  };
  const headers=Object.keys(lines[0].line);
  return '\uFEFF'+[['Team member',...headers],...lines.map(({line})=>[name,...headers.map(h=>line[h])])]
    .map(row=>row.map(quote).join(',')).join('\r\n');
}

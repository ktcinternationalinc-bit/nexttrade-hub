export const periods = [
  ['today','Today'], ['yesterday','Yesterday'], ['3','Previous 3 days'], ['7','Previous 7 days'],
  ['14','Previous 14 days'], ['30','Previous 30 days'], ['all','Overall']
];

// The same dates are asked a million times for one grade page, and each answer is slow to write out: remember it.
const moved=new Map();
export function shift(date, days) {
  let by=moved.get(days);
  if(!by) { if(moved.size>=800) moved.clear(); moved.set(days,by=new Map()); }
  let to=by.get(date);
  if(to===undefined) {
    to=new Date(Date.parse(date + 'T12:00:00Z') + 86400000 * days).toISOString().slice(0, 10);
    if(by.size>=4000) by.clear();
    by.set(date,to);
  }
  return to;
}

export function periodRange(period, today) {
  if (period && typeof period === 'object') {
    const valid = d=>/^\d{4}-\d{2}-\d{2}$/.test(d) && d>='2000-01-01' && d<=today &&
      Number.isFinite(Date.parse(d+'T12:00:00Z')) && shift(d,0)===d;
    return valid(period.from) && valid(period.to) && period.from<=period.to ? [period.from,period.to] : [null,null];
  }
  if (period === 'today') return [today, today];
  if (period === 'week') return [monday(today), today];
  if (period === 'last-week') return [shift(monday(today), -7), shift(monday(today), -1)];
  if (period === 'month') return [today.slice(0,7)+'-01', today];
  if (period === 'last-month') {
    const end = shift(today.slice(0,7)+'-01', -1);
    return [end.slice(0,7)+'-01', end];
  }
  if (period === 'all') return [null, today];
  return [shift(today, -(period === 'yesterday' ? 1 : Number(period))), shift(today, -1)];
}

// A daily snapshot uses combined person-time, never a sum of parallel sessions.
export const targetSeconds = 8 * 3600;
function graded(raw,precise=false) {
  const points = Math.min(105, Math.max(0, precise ? Math.round(raw*100)/100 : Math.round(raw)));
  return { points, grade: points >= 90 ? 'A' : points >= 80 ? 'B' : points >= 70 ? 'C' : points >= 60 ? 'D' : 'F' };
}
// Include seconds so a 9:00:01 login is already late.
const clockET=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
export function minuteET(stamp) {
  const [hours,minutes,seconds]=clockET.format(stamp).split(':').map(Number);
  return hours*60+minutes+seconds/60;
}
const adjustment=minutes=>minutes<0 ? -1+minutes/60 : Math.min(1,minutes/60);
export function scheduleChecks(row) {
  if(!row || !(row.date>=rolloutDate) || row.idle==null) return null;
  const t=row.times;
  if(!t) return {start:null,end:null,earned:0,missing:true};
  const start=Number.isFinite(t.first) ? adjustment(9*60-minuteET(t.first)) : t.overnight ? 1 : null;
  // A break is not an early finish. Recalculate from the latest measured session
  // after 5 PM, including time so far if the person is still signed in.
  const pending=t.today && t.asOfMinute<17*60;
  const finish=t.open ? t.asOfMinute : Number.isFinite(t.final) ? minuteET(t.final) : null;
  const end=t.continues ? 1 : pending || !Number.isFinite(finish) ? null : adjustment(finish-17*60);
  const missing=start==null || (end==null && !pending);
  const change=start+(end??0);
  // Five points per boundary. The combined daily deduction is still capped at five.
  const earned=missing ? 0 : (end==null ? 5 : 10) + Math.max(-5,change);
  return {start,end,earned,missing,capped:change < -5};
}
export function dailyScore(row) {
  if (!row || ![row.logged,row.active,row.idle].every(n=>Number.isFinite(n) && n>=0) ||
      row.logged<=0 || Math.abs(row.logged-row.active-row.idle)>2) return null;
  const fraction = Math.min(1,row.logged / targetSeconds);
  const ratio = Math.min(1,row.active / row.logged);
  const checks=scheduleChecks(row);
  const login = (checks ? 20 : 25) * fraction;
  // From Dec 15 idle time counts once: only the active hours earn points, against 8 hours. Staying longer never lowers a day.
  // The database already removes checked-in meetings from the idle time of these days.
  const activity = 60 * (checks ? Math.min(1,row.active / targetSeconds) : fraction * ratio);
  const idleSharePoints = checks ? 0 : 18 * Math.min(1,row.idle / row.logged);
  const idleTimePoints = checks ? 0 : 12 * Math.min(1,row.idle / targetSeconds);
  const deduction = idleSharePoints + idleTimePoints;
  const extraSeconds = Math.max(0, Math.min(row.active, row.logged-targetSeconds, row.overtime_active ?? 0));
  // Preserve pre-rollout results. Missing times keep provisional base credit.
  const signIn=checks ? 10 : 15;
  const punctuality=checks ? (checks.missing ? 10 : checks.earned) : 0;
  const scheduleBonus=checks && !checks.missing ? Math.max(0,checks.start)+Math.max(0,checks.end??0) : 0;
  const bonus=Math.min(5-scheduleBonus,2.5*extraSeconds/3600);
  const raw = Math.min(105,Math.max(0,signIn + punctuality + login + activity - deduction + bonus));
  return { ...graded(raw,signIn===10), raw, ratio, signIn, punctuality, checks, login, activity, idleSharePoints, idleTimePoints, deduction, bonus };
}
// Only a date with measured activity in the permitted report can establish tracking coverage.
export function trackedDates(report) {
  return new Set(report.flatMap(p=>p.days.filter(d=>dailyScore(d)).map(d=>d.date)));
}
export const rolloutDate = '2026-12-15';
export function periodScore(days,today,coverage,firstMeasured) {
  let missed=0, unknown=0;
  for (const d of days) {
    if(d.excused) continue;
    d.score = dailyScore(d.row);
    d.partial = d.date===today;
    if (d.off && !(days.length===1 && d.score)) continue;
    if (!d.score) {
      if (d.row || !firstMeasured || d.date<=firstMeasured || !coverage.has(d.date)) { unknown++; continue; }
      if (d.partial) continue;
      d.score = { ...graded(0), raw:0, missed:true };
      missed++;
    }
  }
  const eligible = days.filter(d=>d.score && (!d.off || days.length===1));
  const complete = eligible.filter(d=>!d.partial);
  return averageScore(complete.length ? complete : eligible,missed,unknown);
}

function averageScore(scored,missed,unknown,provisional=false) {
  const totals = {signIn:0, punctuality:0, login:0, activity:0, idleSharePoints:0, idleTimePoints:0, deduction:0, bonus:0};
  let sum=0, count=0,precise=false;
  for (const d of scored) {
    if (!d.score.missed) {
      for (const key of Object.keys(totals)) totals[key]+=d.score[key];
      if(d.score.signIn===10) precise=true;
      if(d.score.checks?.missing) provisional=true;
    }
    sum+=d.score.raw;
    count++;
    if (d.partial) provisional=true;
  }
  if (count) for(const key of Object.keys(totals)) totals[key]/=count;
  return { ...(count ? graded(sum/count,precise) : {}), ...totals, count, missed, unknown, provisional };
}

// Dates are already Eastern calendar dates. Offset by calendar days, including
// Sundays, so the change to or from daylight saving cannot move a boundary.
export function monday(date) {
  return shift(date,-((new Date(date+'T12:00:00Z').getUTCDay()+6)%7));
}

export function offDate(member,week) {
  return member.calendar?.off?.[week] ?? shift(week,6);
}
export function excusedDay(member,date) {
  if(member.calendar?.vacation?.[date]) return 'Vacation';
  if(member.calendar && date>=rolloutDate && offDate(member,monday(date))===date) return 'Day off';
  return null;
}

function flexibleDays(days,today,coverage,lookup,firstMeasured,goal) {
  const weeks=new Map(),scored=[];
  let missed=0,unknown=0,credited=0,provisional=false,progress=null;
  for(const d of days) {
    const start=monday(d.date);
    if(!weeks.has(start)) weeks.set(start,[]);
    weeks.get(start).push(d);
    d.score=d.date>=rolloutDate ? dailyScore(d.row) : null;
    d.partial=d.date===today;
    if(d.row && !d.score) unknown++;
  }
  for(const [start,week] of weeks) {
    // Limit score contributions to the dates on screen. Use the whole week up
    // to the report's end solely to check weekly attendance and any shortfall.
    const end=shift(start,6),through=week[0].date;
    const closed=through===end && end<today;
    let tracked=0,present=0,uncertain=false;
    for(let date=start;date<=through;date=shift(date,1)) {
      const row=lookup.get(date);
      if(row) {
        present++;
        if(!dailyScore(row)) uncertain=true;
      }
      if(coverage.has(date)) tracked++;
    }
    const known=firstMeasured && start>=firstMeasured && start>rolloutDate && tracked>=goal && !uncertain;
    if(!progress) progress={start,through,closed,present:Math.min(goal,present)};
    const best=week.filter(d=>d.score).sort((a,b)=>b.score.raw-a.score.raw || a.date.localeCompare(b.date)).slice(0,goal);
    for(const d of best) {
      d.flexSelected=true;
      scored.push(d);
      credited+=Math.min(targetSeconds,d.row.logged);
    }
    // Weekly shortfalls belong to Sunday, never a specific absent weekday.
    // A logged Sunday can still close a week one day short.
    const shortfall=closed && known ? Math.max(0,goal-present) : 0;
    if(shortfall) {
      week[0].flexMissed=shortfall;
      missed+=shortfall;
      for(let i=0;i<shortfall;i++) scored.push({score:{raw:0,missed:true}});
    }
    if(through>=rolloutDate && (!closed || (present<goal && !known))) provisional=true;
  }
  const score=averageScore(scored,missed,unknown,provisional);
  return {score,attended:score.count-missed,expected:score.count,credited,progress};
}

export function percentage(part,total) {
  return total>0 && Number.isFinite(part) ? Math.round(10000*part/total)/100 : null;
}
export function activityShares(active,idle) {
  const activePct = percentage(active,active+idle);
  return {activePct,idlePct:activePct==null ? null : Math.round(100*(100-activePct))/100};
}
// A day nobody expects this person: vacation, the weekly day off, or a Sunday from before the calendar.
export function dayOff(member,date) {
  return !!excusedDay(member,date) || ((!member.calendar || date<rolloutDate) && new Date(date+'T12:00:00Z').getUTCDay()===0);
}
export function memberTime(member, period, today, coverage=trackedDates([member])) {
  const [from, through] = periodRange(period, today);
  const start = !from || member.since > from ? member.since : from;
  const lookup = new Map(member.days.map(d => [d.date,d]));
  const days = [];
  let expected = 0, attended = 0, sundays = 0, logged = 0, active = 0, idle = 0, timeouts = 0;
  let measured = 0, timed = 0, longest = null;
  for (let date = through; date && date >= start; date = shift(date, -1)) {
    const sunday = new Date(date + 'T12:00:00Z').getUTCDay() === 0;
    const row = lookup.get(date);
    const excused=excusedDay(member,date);
    const off=dayOff(member,date);
    if (!off) expected++;
    days.push({ date, sunday, row,off,excused });
    if (!row) continue;
    if (off) sundays++; else attended++;
    if (row.logged != null) {
      logged += row.logged;
      timed++;
      if (!longest || longest.logged < row.logged) longest = row;
    }
    if (row.idle != null) { measured++; active += row.active; idle += row.idle; }
    timeouts += row.timeouts || 0;
  }
  const flexible=!member.calendar && member.weeklyTarget===2;
  const firstLogin = member.days.reduce((first,d)=>(!flexible || d.date>=rolloutDate) && dailyScore(d) && (!first || d.date<first) ? d.date : first,null);
  // An account made before tracking began answers for every workday from Dec 15, also when nobody ever signed in with it.
  // A newer account answers from the day after its first login: the days before somebody started are never a zero.
  const firstMeasured = member.since<rolloutDate && !(firstLogin && firstLogin<rolloutDate) ? shift(rolloutDate,-1) : firstLogin;
  const logins = attended + sundays;
  const flex=flexible ? flexibleDays(days,today,coverage,lookup,member.weeklySince||firstLogin,member.weeklyTarget) : null;
  if(flex) { expected=flex.expected; attended=flex.attended; }
  const target = expected * targetSeconds;
  const credited = flex ? flex.credited : days.reduce((sum,d)=>sum+(d.off ? 0 : Math.min(targetSeconds,d.row?.logged || 0)),0);
  const targetKnown = flexible || !days.some(d=>!d.off && d.row && d.row.logged==null);
  const shares = activityShares(active,idle);
  return { ...member, days, target, credited:targetKnown ? credited : null,
    attendancePct:percentage(attended,expected), targetPct:targetKnown ? percentage(credited,target) : null,
    ...shares, ...(flex ? {weekProgress:flex.progress} : {}), score:flex ? flex.score : periodScore(days,today,coverage,firstMeasured), start, expected, attended, sundays, logins, measured, timed, longest,
    estimated: timed > measured, logged: timed ? logged : null, timeouts,
    active: measured ? active : null, idle: measured ? idle : null,
    average: timed ? Math.round(logged / timed) : null,
    idleAverage: measured ? Math.round(idle / measured) : null };
}

import { activityShares, percentage } from './supervisor-time';
import { dailyLines } from './individual-attendance';

function sum(values) {
  const known = values.filter(Number.isFinite);
  return known.length ? known.reduce((a,b) => a+b, 0) : null;
}

function mean(values) {
  const known = values.filter(Number.isFinite);
  return known.length ? Math.round(100 * sum(known) / known.length) / 100 : null;
}

// Compare like units. Attendance is based on scheduled person-days, active
// share on measured seconds, and each scored person has one vote in a mean.
export function comparison(members, workRows) {
  const byId = new Map(workRows.map(w => [w.id, w]));
  const rows = members.map(p => {
    const w = byId.get(p.id);
    return {
      id:p.id, name:p.name || 'Team member', attended:p.attended, expected:p.expected, missed:p.score.missed,
      logins:p.logins, measured:p.measured, timed:p.timed, timeouts:p.measured ? p.timeouts : null,
      logged:p.logged, active:p.active, idle:p.idle, activePct:p.activePct, attendancePct:p.attendancePct,
      activity:p.score.points, combined:w?.overall, coverage:w?.coverage, steps:w?.complete ? w.total : null,
      provisional:!!(p.score.provisional || w?.provisional || (w && (!w.complete || w.coverage<100)))
    };
  });
  const total = {name:'Team'};
  for (const key of ['attended','expected','missed','logins','measured','timed','timeouts','logged','active','idle','steps']) {
    total[key] = sum(rows.map(r => r[key]));
  }
  total.attendancePct = percentage(total.attended, total.expected);
  total.activePct = activityShares(total.active, total.idle).activePct;
  for (const key of ['activity','combined','coverage']) total[key] = mean(rows.map(r => r[key]));
  total.provisional = rows.some(r => r.provisional);
  return { rows, total };
}

export function comparisonLines(rows, from, to) {
  const hours = seconds => seconds == null ? null : Math.round(seconds/36)/100;
  return rows.map(r => ({
    'Team member':r.name, 'From ET':from, 'Through ET':to,
    'Attended days':r.attended, 'Expected days':r.expected, 'Attendance %':r.attendancePct,
    'Missed days':r.missed, 'Logged hours':hours(r.logged), 'Active hours':hours(r.active),
    'Idle hours':hours(r.idle), 'Active %':r.activePct, 'Activity score':r.activity,
    'Combined grade':r.combined, 'Grade coverage %':r.coverage, 'Provisional':r.provisional?'Yes':'No',
    'Work steps':r.steps, 'Idle logouts':r.timeouts, 'Login days':r.logins, 'Days with duration':r.timed,
    'Measured days':r.measured, 'Estimated days':r.timed-r.measured
  }));
}

export function teamDays(members, workRows, today) {
  const byId = new Map(workRows.map(w => [w.id, w]));
  return members.flatMap(p => dailyLines(p, byId.get(p.id), today).map(({day,line}) => ({
    id:p.id, day, line:{'Team member':p.name || 'Team member', ...line}
  }))).sort((a,b) => b.day.date.localeCompare(a.day.date) || a.line['Team member'].localeCompare(b.line['Team member']));
}

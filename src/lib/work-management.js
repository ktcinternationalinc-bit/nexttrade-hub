import { rounded } from './work-grades';

const earlier = { attendance:40, productivity:35, timely:25 };
// Timeliness is part of the one Quality grade from December 14, 2026.
const current = { attendance:40, productivity:35, quality:25 };
const bounded = n => Math.min(100,Math.max(0,n));

// The server supplies the one manager and permitted team IDs for this report.
// Only original grades contribute, never another manager's adjusted overall.
export function addManagement(rows,management) {
  if(!management?.id || !Array.isArray(management.team)) return rows;
  const manager=rows.find(p=>p.id===management.id);
  if(!manager) return rows;
  const measures=manager.weights && !Object.hasOwn(manager.weights,'timely') ? current : earlier;
  const team=new Set(management.team.filter(id=>id && id!==manager.id));
  const members=new Map();
  for(const row of rows) {
    if(team.has(row.id) && !members.has(row.id)) members.set(row.id,row);
  }

  const contributors=new Set(), parts={};
  let coverage=0, weighted=0, provisional=false;
  for(const [key,weight] of Object.entries(measures)) {
    let sum=0, count=0;
    for(const member of members.values()) {
      // The owner's daily score stays with the person who got it: the manager's part uses Quality without it.
      const grade=key==='quality' && member.beforeRating!=null && member.sample?.quality ? member.sample.quality.score : member.scores?.[key];
      if(!Number.isFinite(grade)) continue;
      // A measured zero counts. Overtime bonuses cannot offset another
      // person's missed attendance beyond the full 100 points.
      sum+=bounded(grade);
      count++;
      contributors.add(member.id);
      if(member.provisional || member.complete===false) provisional=true;
    }
    const score=count ? sum/count : null;
    parts[key]={score,count,weight};
    if(count<team.size) provisional=true;
    if(count) {
      coverage+=weight;
      weighted+=score*weight;
    }
  }
  const raw=coverage ? weighted/coverage : null;
  const original=manager.management ? manager.management.personal : manager.overall;
  const personal=Number.isFinite(original) ? bounded(original) : null;
  const both=personal!=null && raw!=null;
  provisional=provisional || contributors.size<2 || coverage<100;
  if(raw!=null) {
    // Preserve the original grade and coverage. Round only the displayed results.
    manager.overall=rounded(both ? (80*personal+20*raw)/100 : raw);
    manager.provisional=Boolean(manager.provisional || manager.complete===false ||
      manager.coverage<100 || personal==null || provisional);
  }
  manager.management={
    score:rounded(raw),personal,
    adjustment:both ? rounded(manager.overall-personal) : null,
    teamCount:team.size,contributors:contributors.size,parts,coverage,provisional
  };
  return rows;
}

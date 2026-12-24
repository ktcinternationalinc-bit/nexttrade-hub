import { shift, rolloutDate, targetSeconds, excusedDay, dayOff } from './supervisor-time';
import { qualityPeriod, qualityWeights } from './work-quality';

export const weights = { attendance:35, productivity:30, efficiency:20, quality:5, timely:10 };
export const names = { attendance:'Attendance & activity', productivity:'Productivity', efficiency:'Efficiency',
  quality:'Quality & Accuracy', timely:'Timeliness' };
export const labels = {
  tax_category:'Tax Portal and shared transaction categories',tax_tie:'Tax category mappings',
  tax_rule:'Tax rules saved or changed',tax_apply:'Tax rule runs',tax_archive:'Tax archive changes',
  tax_journal:'Tax journal entries',tax_review:'Tax journal decisions',tax_document:'Tax documents opened',
  invoice_update:'Invoices updated',invoice_freight:'Shipping costs entered on invoices',wire_link:'Wires linked to bank entries',
  egypt_sale:'Egypt sales entries and edits',egypt_treasury:'Egypt treasury entries and edits',
  egypt_bank_match:'Egypt bank matches',egypt_check:'Egypt checks entered or updated',
  ticket_created:'Tickets created', ticket_action:'Ticket actions', crm_update:'CRM updates', crm_followup:'CRM follow-ups',
  calendar_entry:'Calendar entries and date changes', meeting_checkin:'Meeting check-ins',meeting_note:'Meeting notes without check-in',
  warehouse_match:'Warehouse matches confirmed', work_feed_closed:'Work Feed resolutions',
  bill_created:'Bills entered', bill_imported:'Bill import runs', bill_validated:'Bills validated', bill_paid:'Payments recorded',
  bill_reviewed:'Bills reviewed for wire', wire_prepared:'Wires prepared', wire_signoff_1:'First signoffs',
  wire_signoff_2:'Second signoffs', wire_sent:'Wires confirmed sent', approval:'Other approvals & checks',
  order_update:'Hub order updates', category:'Manual categorizations', bank_match:'Bank matches',
  statement_reconciled:'Reconciliation runs', invoice_created:'Invoices created', customer_created:'Customers created',
  rate_entered:'Freight rates found and entered',rate_update:'Freight rates updated',rate_import:'Freight rate imports',
  quote_entered:'Quotes created',quote_update:'Quotes updated',proforma_created:'PIs created',
  proforma_update:'PIs updated',proforma_linked:'PIs linked or converted to invoices',ticket_closed:'Tickets closed',
  inventory:'Inventory entries', cost_entered:'Costs entered', rule_created:'Rules created',
  order_status:'Order stages', order_updated:'Order changes', order_created:'Orders created', scan_in:'Receiving actions',
  scan_out:'Scan-out actions', obsolete_order_created:'Obsolete orders created', obsolete_order_updated:'Obsolete order changes',
  obsolete_scan_in:'Obsolete receiving', obsolete_scan_out:'Obsolete scan-out', obsolete_bond_review:'Obsolete bond reviews',
  audit_submitted:'Pallet audits submitted', audit_reviewed:'Pallet audits reviewed'
};
export const evidenceKeys = ['quality','timely'];
// Anyone can earn the steps. Only the specific ticket owner answers for timing.
export const teamActivities = ['ticket_created','ticket_action','ticket_closed','work_feed_closed','approval'];
// Timing results are evidence for the responsible person. The work itself earns step credit separately.
const timingChecks=['shipping_timely','ship_day','client_docs','wire_timely','ticket_due','ticket_update'];
export const evidence = new Set(['bill_files','statement_months','work_feed_already_counted','order_fields','obsolete_order_fields',
  ...['accuracy',...evidenceKeys,...timingChecks].flatMap(k=>[k+'_pass',k+'_fail'])]);
export function grade(n) {
  return n == null ? '—' : n>=90?'A':n>=80?'B':n>=70?'C':n>=60?'D':'F';
}
export function rounded(n) { return n==null ? null : Math.round(n*10+1e-10)/10; }
export function combine(scores,shares=weights) {
  let weighted=0, coverage=0;
  for (const [key,w] of Object.entries(shares)) {
    if (!Number.isFinite(scores[key])) continue;
    weighted+=scores[key]*w;
    coverage+=w;
  }
  return { coverage, overall:coverage>0
    ? rounded(Math.min(100,Math.max(0,weighted/coverage))) : null };
}
// The grade with the manager's score in it. The score moves Quality, which stays between 0 and 100, by as much as the whole grade has to move:
// the same for everybody, also when only some parts are measured, and less only when Quality reaches 0 or 100.
// Without a Quality grade there is nothing to move there, so the grade itself moves.
export function scoredGrade(scores,quality) {
  const shares=quality ? qualityWeights : weights, plain=combine(scores,shares), kept=n=>Math.min(100,Math.max(0,n));
  if(!quality?.adjustment || plain.overall==null) return {...plain,scores};
  if(scores.quality==null) return {...plain,scores,beforeRating:plain.overall,overall:rounded(kept(plain.overall+quality.adjustment))};
  const moved={...scores,quality:kept(scores.quality+quality.adjustment*plain.coverage/qualityWeights.quality)};
  return {...combine(moved,shares),scores:moved,beforeRating:plain.overall};
}
function median(list) {
  if (!list.length) return null;
  const x=[...list].sort((a,b)=>a-b), m=Math.floor(x.length/2);
  return x.length%2 ? x[m] : (x[m-1]+x[m])/2;
}
export function relative(value,base) {
  if (value==null || !(base>0)) return null;
  const ratio=value/base;
  return Math.min(100, ratio<=1 ? 85*ratio : 85+60*(ratio-1));
}
function mean(list) { return list.length ? list.reduce((a,b)=>a+b,0)/list.length : null; }

// Calculate benchmarks server-side, before limiting the output to the supervisor's
// team. Only medians and sample sizes may cross that boundary, never a peer's rows.
export function peerBenchmarks(people,rows,incomplete,allowed) {
  const unavailable=new Set(incomplete);
  const map=new Map();
  for (const p of people) {
    if (unavailable.has(p.id)) continue;
    for (const d of p.days) {
      if (Number.isFinite(d.logged) && d.logged>=3600) map.set(p.id+'/'+d.date,{person:p.id,date:d.date,logged:d.logged,estimated:d.active==null,counts:{}});
    }
  }
  for (const r of rows) {
    if (!Object.hasOwn(labels,r.kind) || !(r.n>0)) continue;
    const d=map.get(r.person+'/'+r.date);
    if(d) d.counts[r.kind]=(d.counts[r.kind]||0)+r.n;
  }
  const byKind=new Map(), out=[];
  for(const d of [...map.values()].sort((a,b)=>a.date.localeCompare(b.date))) {
    const tasks=Object.keys(d.counts);
    if(!tasks.length) continue;
    d.variety=tasks.length;
    const start=shift(d.date,-60);
    for(const kind of tasks) {
      if(!byKind.has(kind)) byKind.set(kind,[]);
      const prior=byKind.get(kind);
      while(prior.length && prior[0].date<start) prior.shift();
      if(allowed.has(d.person)) {
        const group=new Map();
        let days=0, estimated=d.estimated;
        for(const t of prior) {
          if(t.date>=d.date || t.person===d.person || Math.abs(t.variety-d.variety)>1 ||
            Math.abs(t.logged-d.logged)>d.logged/4) continue;
          if(!group.has(t.person)) group.set(t.person,[]);
          group.get(t.person).push(t.counts[kind]); days++;
          if(t.estimated) estimated=true;
        }
        if(group.size>=3 && days>=5) {
          out.push({person:d.person,date:d.date,kind,peers:group.size,days,
            base:median([...group.values()].map(median)), ...(estimated ? {estimated:true} : {})});
        }
      }
      // The tracking launch day has a full day of events but only a partial clock.
      prior.push(d);
    }
  }
  return out;
}

export function volumeScore(value,base) {
  if(!(base>0) || !(value>=0)) return null;
  const ratio=value/base;
  return Math.min(100,ratio<=1 ? 85*ratio : 85+15*(ratio-1));
}

// The rating effective on the work date is used for that day, including its
// reference sample. Repricing that sample prevents a rating edit from looking
// like a sudden change in the amount accomplished.
export function ratingsOn(history,date) {
  return history?.find(h=>h.effective<=date)?.ratings ?? {};
}
function credits(counts,ratings) {
  return Object.entries(counts).reduce((sum,[k,n])=>sum+n*(ratings[k]??5),0);
}

// Only publish an aggregate for dates on which the supervisor has a contributor.
// At least four contributors across any tasks keeps a lone coworker's total private.
export function teamMeans(rows,incomplete,history,scope) {
  const byDate=new Map(),skip=new Set(incomplete),out={};
  for(const r of rows) {
    if(!Object.hasOwn(labels,r.kind) || skip.has(r.person)) continue;
    if(!byDate.has(r.date)) byDate.set(r.date,{people:new Set(),total:0,ratings:ratingsOn(history,r.date)});
    const d=byDate.get(r.date);
    d.people.add(r.person);
    d.total+=r.n*(d.ratings[r.kind]??5);
  }
  for(const [date,d] of byDate) {
    if(d.people.size>=4 && [...d.people].some(id=>scope.has(id))) out[date]=d.total/d.people.size;
  }
  return out;
}

export const productivityWeights={output:50,workload:35,peers:15};
export const efficiencyWeights={team:50,target:40,personal:10};
export const efficiencyTarget=100;

function weightedScore(parts,weights) {
  let weight=0,points=0;
  for(const [key,w] of Object.entries(weights)) {
    if(!Number.isFinite(parts[key])) continue;
    weight+=w;
    points+=parts[key]*w;
  }
  return {weight,points:weight ? points/weight : null};
}
export function productivityScore(parts) {
  return weightedScore(parts,productivityWeights);
}

// Logged time includes idle time. Never extrapolate a short day to eight hours.
function outputForDay(d,points) {
  if(d.date<rolloutDate || !Number.isFinite(d.logged) || d.logged<3600 ||
    !Number.isFinite(d.active) || d.active<0 || d.active>d.logged) return null;
  return points*targetSeconds/Math.max(targetSeconds,d.logged);
}

// Server only. Keep the other employees' measurements out of supervisor responses.
// Each coworker has one vote, regardless of how many days they worked.
export function efficiencyBenchmarks(people,rows,incomplete,scope,history) {
  const skip=new Set(incomplete), totals=new Map(), dates=new Map(), result={};
  for(const r of rows) {
    if(skip.has(r.person) || !Object.hasOwn(labels,r.kind) || r.date<rolloutDate) continue;
    const key=r.person+'/'+r.date;
    const rating=ratingsOn(history,r.date)[r.kind]??5;
    totals.set(key,(totals.get(key)??0)+r.n*rating);
  }
  for(const p of people) {
    if(skip.has(p.id)) continue;
    for(const d of p.days) {
      if(excusedDay(p,d.date)) continue;
      const value=outputForDay(d,totals.get(p.id+'/'+d.date)??0);
      if(value==null) continue;
      if(!dates.has(d.date)) dates.set(d.date,new Map());
      dates.get(d.date).set(p.id,value);
    }
  }
  const prior=new Map();
  for(const date of [...dates.keys()].sort()) {
    const medians=[...prior].map(([id,values])=>({id,value:median(values)}));
    for(const id of dates.get(date).keys()) {
      if(!scope.has(id)) continue;
      const peers=medians.filter(p=>p.id!==id).map(p=>p.value);
      if(peers.length>=3) {
        result[id]??={};
        result[id][date]={base:median(peers),peers:peers.length};
      }
    }
    // Add today's measurements only after every comparison for that date.
    for(const [id,value] of dates.get(date)) {
      const days=prior.get(id)??[];
      days.push(value);
      if(days.length>30) days.shift();
      prior.set(id,days);
    }
  }
  return result;
}

function dayEfficiency(d,prior,team,complete) {
  const measured=complete ? outputForDay(d,d.credits) : null;
  // Portal-only work can lack a tracked Hub session. Compare verified points
  // to the fixed target only, without inventing hours or influencing peer history.
  const portalOnly=complete && measured==null && d.date>=rolloutDate &&
    Object.keys(d.counts).some(k=>k.startsWith('tax_'));
  const value=portalOnly ? d.credits : measured;
  const bases={team:team?.base??null,target:efficiencyTarget,
    personal:prior.length>=5 ? median(prior.map(p=>p.value)) : null};
  const parts=Object.fromEntries(Object.entries(bases).map(([k,base])=>[k,portalOnly && k!=='target' ? null : relative(value,base)]));
  return {value,portalOnly,parts,bases,n:prior.length,peers:team?.peers,...weightedScore(parts,efficiencyWeights)};
}

// Average each comparison separately so the period keeps the agreed 50/40/10 split.
function periodEfficiency(selected) {
  const valid=selected.filter(d=>d.metrics.efficiency.points!=null);
  const finished=valid.filter(d=>!d.partial);
  const used=finished.length ? finished : valid;
  const parts={}, scores={};
  for(const d of used) d.metrics.efficiency.used=true;
  for(const key of Object.keys(efficiencyWeights)) {
    const values=used.map(d=>d.metrics.efficiency.parts[key]).filter(Number.isFinite);
    scores[key]=mean(values);
    parts[key]={days:values.length,score:scores[key]};
  }
  const combined=weightedScore(scores,efficiencyWeights);
  return {...combined,parts,n:used.length,latest:selected.at(-1)?.metrics.efficiency,
    current:used.some(d=>d.partial),limited:used.some(d=>d.metrics.efficiency.weight<100)};
}

export function scoreChecks(checks,complete,scores,sample) {
  for(const k of evidenceKeys) {
    const sources=k==='timely'?[k,...timingChecks]:['accuracy','quality'];
    const total=outcome=>sources.reduce((n,source)=>n+(checks[source+'_'+outcome]||0),0);
    const pass=total('pass'), n=pass+total('fail');
    sample[k]={pass,n};
    scores[k]=n>=(k==='timely'?1:5) && (complete || k!=='quality') ? 100*pass/n : null;
  }
}

function dayProductivity(d,prior,meanCredit,peer,complete) {
  const own=d.credits;
  // One maximum-difficulty step earns half the output scale. Each additional
  // point increases the score without a fixed quota or a perfect score for one task.
  const direct=own>0 ? 100*own/(own+10) : null;
  const team=complete && own>0 && meanCredit>0 ? volumeScore(own,meanCredit) : null;
  const output=team==null ? direct : (direct+team)/2;
  const similar=complete && d.logged>=3600 ? prior.filter(p=>Math.abs(d.logged-p.logged)<=d.logged/4) : [];
  const usual=similar.length>=5 ? median(similar.map(p=>credits(p.counts,d.ratings))) : null;
  const workload=own>0 && usual>0 ? volumeScore(own,usual) : null;
  const parts={output,workload,peers:peer};
  const estimated=workload!=null && (d.active==null || similar.some(p=>p.active==null));
  return {...productivityScore(parts),...parts,direct,team,meanCredit,usual,prior:similar.length,estimated};
}

// The days a person was expected in a period. The owner's daily rating moves one day, so it is spread over these.
function scheduledDays(member,from,to) {
  let count=0;
  for(let date=from;date && date<=to;date=shift(date,1)) if(!dayOff(member,date)) count++;
  return count;
}

export function workReport(member,person,rows,from,to,today,complete=true,benchmarks=[],settings={}) {
  const days=new Map();
  function day(date) {
    if(!days.has(date)) days.set(date,{date,hub:0,warehouse:0,counts:{},checks:{}});
    return days.get(date);
  }
  for (const r of member.days) if (r.date<=to) Object.assign(day(r.date),{logged:r.logged,active:r.active});
  for (const r of rows) {
    if(r.date>to || r.person!==member.id) continue;
    const d=day(r.date);
    if(evidence.has(r.kind)) {
      d.checks[r.kind]=(d.checks[r.kind]||0)+r.n;
    } else if(Object.hasOwn(labels,r.kind)) {
      d[r.source]+=r.n;
      d.counts[r.kind]=(d.counts[r.kind]||0)+r.n;
    }
  }
  const history=[], workloadHistory=[], selected=[], counts={}, checks={};
  const comparisons=new Map(benchmarks.filter(b=>b.person===member.id).map(b=>[b.date+'/'+b.kind,b]));
  let hub=0,warehouse=0;
  for (const d of [...days.values()].sort((a,b)=>a.date.localeCompare(b.date))) {
    d.steps=d.hub+d.warehouse;
    d.partial=d.date===today;
    const since=shift(d.date,-60);
    while(history.length && history[0].date<since) history.shift();
    d.ratings=ratingsOn(settings.history,d.date);
    d.credits=credits(d.counts,d.ratings);
    d.excused=excusedDay(member,d.date);
    const efficiency=dayEfficiency(d,history,settings.efficiency?.[d.date],complete && !d.excused);
    d.metrics={efficiency};
    if(!d.partial && efficiency.value!=null && !efficiency.portalOnly) history.push({date:d.date,value:efficiency.value});
    while(workloadHistory.length && workloadHistory[0].date<since) workloadHistory.shift();
    const remember=()=>{ if(!d.partial && d.logged>=3600 && d.steps>0) workloadHistory.push(d); };
    if(from && d.date<from) { remember(); continue; }
    d.matches={};
    let comparable=0, points=0, weight=0;
    if(complete && d.logged>=3600) {
      for(const [kind,n] of Object.entries(d.counts)) {
        const b=comparisons.get(d.date+'/'+kind);
        if(!b || !(b.base>0)) continue;
        // A fixed weight for each comparison keeps the score monotone as output grows.
        // Square roots soften the influence of very high-volume tasks.
        const w=Math.sqrt(b.base)*(d.ratings[kind]??5), score=volumeScore(n,b.base);
        d.matches[kind]={...b,points:score,weight:w};
        points+=w*score;
        weight+=w;
        comparable+=n;
      }
    }
    const matches=Object.values(d.matches);
    for(const match of matches) match.weight/=weight;
    const peer=weight && comparable*2>=d.steps ? points/weight : null;
    const daily=dayProductivity(d,workloadHistory,settings.means?.[d.date],peer,complete);
    d.metrics.productivity={...daily,n:matches.length,comparable,
      estimated:daily.estimated || (peer!=null && matches.some(m=>m.estimated))};
    remember();
    selected.push(d);
    hub+=d.hub; warehouse+=d.warehouse;
    for(const [k,n] of Object.entries(d.counts)) counts[k]=(counts[k]||0)+n;
    for(const [k,n] of Object.entries(d.checks)) checks[k]=(checks[k]||0)+n;
  }
  const scores={attendance:person.score.points??null}, sample={};
  // A specialist receives the full available weight even without comparable peers.
  // Every day with verified work contributes, including a day still in progress.
  const work=selected.filter(d=>d.metrics.productivity.points!=null);
  const metrics=work.map(d=>d.metrics.productivity);
  scores.productivity=mean(metrics.map(m=>m.points));
  sample.productivity={
    n:work.length,current:work.some(d=>d.partial),estimated:metrics.some(m=>m.estimated),
    credits:selected.reduce((n,d)=>n+d.credits,0),
    matched:metrics.reduce((n,m)=>n+m.comparable,0),
    limited:metrics.some(m=>m.weight<100),
    parts:Object.fromEntries(Object.keys(productivityWeights).map(key=>{
      const measured=metrics.filter(m=>m[key]!=null);
      return [key,{days:measured.length,score:mean(measured.map(m=>m[key])),
        influence:metrics.length ? metrics.reduce((n,m)=>n+(m[key]==null?0:productivityWeights[key]*100/m.weight),0)/metrics.length : 0}];
    }))
  };
  sample.efficiency=periodEfficiency(selected);
  scores.efficiency=sample.efficiency.points;
  scoreChecks(checks,complete,scores,sample);
  // From December 14, 2026 one Quality grade replaces Timeliness and Quality & Accuracy. Earlier periods keep the five grades.
  const since=person.start || from || selected[0]?.date || to;
  const quality=qualityPeriod(settings.quality,from,to,scheduledDays(member,from && from>since ? from : since,to));
  if(quality) {
    delete scores.timely;
    scores.quality=quality.score;
    sample.quality=quality;
  }
  const result=scoredGrade(scores,quality);
  return {id:member.id,name:member.name,hub,warehouse,total:hub+warehouse,counts,checks,sample,
    ...(quality ? {weights:qualityWeights,quality:settings.quality} : {}),
    complete, ...result, days:selected.reverse(), provisional:to===today || person.score.provisional || (!quality && sample.timely.n>0 && sample.timely.n<5) || sample.efficiency.current || sample.efficiency.limited ||
      (scores.productivity!=null && (!complete || sample.productivity.current || sample.productivity.estimated || sample.productivity.limited))};
}

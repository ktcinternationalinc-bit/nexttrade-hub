'use client';
import { useRef, useState } from 'react';
import ManagementGrade from './ManagementGrade';
import { addManagement } from '../lib/work-management';
import ActivityDifficulty from './ActivityDifficulty';
import WorkTasks, { saveWork } from './WorkTasks';
import QualityGrade, { QualityRules, qualityWords } from './QualityGrade';
import { qualityStart } from '../lib/work-quality';
import { efficiencyWeights, efficiencyTarget } from '../lib/work-grades';
import { rolloutDate } from '../lib/supervisor-time';
import { teamMeans, teamActivities, productivityWeights, weights, names, labels, grade, rounded, workReport, evidenceKeys } from '../lib/work-grades';

const secondary={color:'#c2d2e6',fontSize:12,fontWeight:400,lineHeight:1.5};
const cell={textAlign:'right',padding:'10px 11px',borderBottom:'1px solid #2e4259',fontSize:13,whiteSpace:'nowrap',fontVariantNumeric:'tabular-nums'};
const left={...cell,textAlign:'left'};
const table={borderCollapse:'collapse',width:'100%'};
const link={color:'#bae1ff',background:'transparent',cursor:'pointer',textAlign:'left',fontWeight:700,padding:'4px 0'};
// Periods from December 14, 2026 use one Quality grade and their own weights. Earlier periods keep these five.
const weightsOf=p=>p?.weights??weights;
const keysOf=p=>Object.keys(weightsOf(p));
const nameOf=(p,k)=>p?.weights && k==='quality' ? 'Quality' : names[k];
const facts={
  quality:'Every verified check counts once. We look at independently validated bill entries, wire packages accepted without a revision and confirmed Warehouse pallet audits. Five checks in total are required.',
  timely:'From December 16, 2026, only the primary assignee is graded on public ticket deadlines and updates. Any teammate can close a ticket on time. Each verified deadline counts once when the Eastern due day ends, including a miss if still open. The owner must update every open ticket at least once every two workdays, even without a due date. Earlier grades keep the previous rules. The order status owner is responsible for Shipping In Process at least 30 hours before scheduled loading and Shipped on the recorded load day (ET). The client paperwork owner must mark documents sent in Post-loading within 48 elapsed hours of the recorded shipment. Final wire approval uses the planned send date when the first approval was in time, the date stayed unchanged and the two approvers differ. Cancelled, reversed and after-the-fact wires are excluded.'
};
function Combined({person:p}) {
  const keys=keysOf(p), included=keys.filter(k=>Number.isFinite(p.scores[k]));
  if(!included.length && p.management?.score==null) return <span style={secondary}>No grade yet</span>;
  const one=included.length===1 ? included[0] : null;
  const source=one==='attendance'?'Attendance & activity':nameOf(p,one);
  return <>
    <Mark value={p.overall} main partial={p.provisional || p.coverage<100}/>
    {(p.provisional || p.coverage<100) && <div style={{...secondary,color:'#93c5fd'}}>Provisional</div>}
    {p.management?.score!=null && <div style={{...secondary,color:'#8ae8d1'}}>Management {p.management.score}{p.management.adjustment!=null?' ('+(p.management.adjustment>0?'+':'')+p.management.adjustment+')':''}</div>}
    <div style={secondary}>{p.management?'Personal · ':''}{p.coverage}% coverage</div>
    {p.beforeRating!=null && <div style={{...secondary,color:'#fcd34d'}}>{p.management?'Personal · ':''}Manager’s score {(p.management?.personal??p.overall)<p.beforeRating?'−':'+'}{rounded(Math.abs((p.management?.personal??p.overall)-p.beforeRating))}</div>}
    {one && p.management?.score==null && <div style={{...secondary,whiteSpace:'normal'}}>{source} only</div>}
    {!one && included.length>0 && p.coverage<100 && <div style={secondary}>{included.length} of {keys.length} grades</div>}
  </>;
}
function Mark({value,main,partial}) {
  if(value==null) return <span style={{color:'#adc2d9',fontSize:13}}>Pending</span>;
  const v=rounded(value);
  return <span style={{color:partial?'#93c5fd':v>=80?'#8ce8c5':v>=60?'#ffda7d':'#ffaaa9',fontWeight:750,fontSize:main?19:15}}>{v}{partial?' so far':' · '+grade(v)}</span>;
}
function description(p,k) {
  const s=p.sample[k];
  if(p.weights && k==='quality') return qualityWords(s);
  if((k==='attendance'||k==='efficiency') && p.days.length===1 && p.days[0].excused) return p.days[0].excused;
  if(k==='attendance') return p.scores[k]==null?'No measured days':'Activity grade below';
  if(k==='productivity') {
    if(!p.total) return p.complete?'No recorded steps':'Incomplete source';
    return s.credits+' difficulty points · '+(!p.complete?'partial counts':!s.parts.peers.days && !s.parts.workload.days?'completed work only':s.n+' scored '+(s.n===1?'day':'days'));
  }
  if(p.hubAvailable===false || (k==='quality' && !p.complete)) return 'Incomplete source';
  if(k==='timely') return s.n?s.pass+' / '+s.n+' on time'+(s.n<5?' · provisional':''):'No verified timing checks';
  if(evidenceKeys.includes(k)) return s.n?s.pass+' / '+s.n+(s.n<5?' · need 5':''):'No eligible checks';
  if(!p.complete) return 'Incomplete source';
  if(s.n) return s.weight===40?'Target only':s.n+' scored '+(s.n===1?'day':'days');
  if(!s.latest) return 'No days';
  return p.days[0].date<rolloutDate?'Before full tracking':'Need 1h measured login';
}
const efficiencyLabels={team:'Team output',target:'Eight-hour target',personal:'Personal history'};
function Metric({m,partial}) {
  if(m.value==null) return <span style={secondary}>Pending</span>;
  return <><Mark value={m.points} partial={partial || m.weight<100}/>
    <div style={secondary}>{rounded(m.value)} points per 8h{!m.used?' · partial day excluded':''}</div></>;
}
export function Efficiency({p}) {
  const s=p.sample.efficiency;
  const days=p.days.filter(d=>d.metrics.efficiency.used);
  const latest=days[0]?.metrics.efficiency;
  return <section aria-label={'Efficiency breakdown for '+p.name} style={{background:'#101f33',padding:14,color:'#e2edf9',fontSize:13,lineHeight:1.6,whiteSpace:'normal',textAlign:'left'}}>
    <b style={{fontSize:16}}>{p.name} · Efficiency {s.points==null?'pending':rounded(s.points)+' out of 100'}</b>
    <span style={secondary}> · {weightsOf(p).efficiency}% of the work grade{s.current?' · Day in progress':s.limited?' · Provisional':''}</span>
    {days.some(d=>d.metrics.efficiency.portalOnly) && <div>Tax Portal work without a full measured hour earns provisional credit against the fixed target. It stays out of team and personal history.</div>}
    {days.map(d=>{const tax=Object.entries(d.counts||{}).filter(([k])=>k.startsWith('tax_'));
      return tax.length ? <div key={d.date}>{d.date} · {tax.map(([k,n])=>labels[k]+' '+n+' × '+(d.ratings[k]??5)+' = '+n*(d.ratings[k]??5)).join(' · ')}</div> : null;})}
    {!s.n ? <div>{description(p,'efficiency')}. We need complete work records and at least one measured hour on or after December 15, 2026.</div> :
      <p style={{margin:'6px 0'}}>{s.n===1?<>This person earned <b>{days[0].credits} work points</b>{latest.portalOnly?' with limited login data. Only the fixed target counts.':' in '+rounded(days[0].logged/3600)+' hours.'} {days[0].logged>28800?'Adjusted to eight hours, that is '+rounded(latest.value)+' points.':'We use the points earned so far without projecting the rest of the shift.'}</>:
        <>We averaged each comparison over its available days. The table below shows the daily numbers for {s.n} days.</>}</p>}
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:12,margin:'10px 0'}}>
      {Object.entries(efficiencyWeights).map(([key,w])=>{
        const part=s.parts[key];
        const base=latest?.bases[key];
        const possible=part.days?w*100/s.weight:w;
        const earned=part.score*possible/100;
        const pending=key==='target'?'Needs a measured day':key==='team'?'Needs at least 3 other coworkers':'Needs 5 prior days. '+(latest?.n??0)+' available.';
        const reference=key==='target'?'The target is':key==='team'?'The team typically earns':'This person usually earns';
        return <div key={key} style={{background:'#192d44',borderRadius:6,padding:12}}>
          <b>{efficiencyLabels[key]} · {w}%</b>
          {part.days?<><div style={{fontWeight:750,fontSize:18,color:'#8ce8c5'}}>{rounded(earned)} of {rounded(possible)} points earned</div>
            <div style={{height:5,background:'#39516b',margin:'6px 0 10px',borderRadius:4}}><div style={{height:'100%',background:'#8ce8c5',borderRadius:4,width:part.score+'%'}}/></div>
            {s.n===1?<div>{reference} <b>{rounded(base)}</b> points. This person earned <b>{rounded(latest.value)}</b>, {rounded(latest.value/base*100)}% of that amount.</div>:
            <div>Average comparison score over {part.days} {part.days===1?'day':'days'} was {rounded(part.score)} out of 100.</div>}
            <div style={secondary}>{s.n===1?'A score of '+rounded(part.score)+' out of 100 earns '+rounded(earned)+' of the '+rounded(possible)+' available points.':null}</div>
          </>:<><div style={{color:'#ffda7d'}}>Pending</div><div>{base===0?'The comparison needs a value above zero.':pending}</div></>}
        </div>;
      })}
    </div>
    {s.n>0 && <div style={{marginBottom:6}}><b>Efficiency total · {rounded(s.points)} out of 100</b> · We add the points earned in each comparison, then round the total.
      {s.weight<100 && <div style={{color:'#ffda7d'}}>Only {s.weight}% of the comparisons are ready. We spread the 100 points across the available comparisons. A pending comparison costs no points.</div>}</div>}
    <div style={secondary}>Matching the usual output or target earns 85 out of 100. Half earns 42.5. Beating it by 25% earns 100. Logged time includes idle time. Only days longer than eight hours are adjusted down.</div>
    {days.length>0 && <div style={{overflow:'auto',maxHeight:265,marginTop:8}}>
      <table style={table} aria-label="Daily efficiency comparisons"><thead style={{background:'#192d44',position:'sticky',top:0}}><tr>
        {['Date · ET','Points','Logged h','8h output','Team usual → score','Target → score','Personal usual → score','Efficiency'].map((title,i)=><th style={i?cell:left} key={title}>{title}</th>)}
      </tr></thead><tbody>{days.map(d=>{
        const m=d.metrics.efficiency;
        return <tr key={d.date}><td style={left}>{d.date}{d.partial?' · so far':''}</td><td style={cell}>{d.credits}</td>
          <td style={cell}>{Number.isFinite(d.logged)?(d.logged/3600).toFixed(2):'Unmeasured'}</td><td style={cell}>{rounded(m.value)}</td>
          {Object.keys(efficiencyWeights).map(k=><td style={cell} key={k}>{m.parts[k]==null?'Pending':rounded(m.bases[k])+' pts → '+rounded(m.parts[k])+'/100'}</td>)}
          <td style={cell}><Mark value={m.points} partial={d.partial || m.weight<100}/></td></tr>;
      })}</tbody></table>
    </div>}
    <div style={secondary}>We compare with at least three other coworkers. Each coworker counts equally, using their typical output over up to 30 measured workdays. Personal history uses the median of at least five measured days in the prior 60 days. Both exclude the day being graded.</div>
  </section>;
}
const partsLabel={output:'Completed work',workload:'Usual workload',peers:'Similar coworkers'};
function Productivity({p}) {
  const s=p.sample.productivity;
  if(!s.n) return <div style={secondary}>No recorded work to grade in this period.</div>;
  return <div style={{background:'#101f33',padding:12,margin:'10px 0',borderRadius:7}}>
    <b>Productivity · {rounded(p.scores.productivity)}/100</b> · {s.credits} difficulty points · {s.n} {s.n===1?'day':'days'} with work
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(185px,1fr))',gap:10,margin:'8px 0'}}>
      {Object.entries(s.parts).map(([key,v])=><div key={key} style={{borderLeft:'3px solid '+(v.days?'#7dd3fc':'#64748b'),paddingLeft:10}}>
        <b>{partsLabel[key]} · {productivityWeights[key]}%</b>
        <div style={{color:'#bce4ff'}}>{v.days ? rounded(v.score)+'/100' : 'Excluded'}</div>
        <div style={secondary}>{v.days ? v.days+' of '+s.n+' days · '+rounded(v.influence)+'% effective weight' :
          key==='workload'?'Needs five similar workdays':'Needs comparable tasks from three coworkers'}</div>
      </div>)}
    </div>
    <div style={secondary}>Each day uses only available parts. The period averages the daily scores. Expand a date to check the ratings and exact calculation.{s.estimated?' Some comparisons use estimated hours.':''}</div>
  </div>;
}
function DayCalculation({day:d}) {
  const m=d.metrics.productivity;
  if(m.points==null) return null;
  return <div style={{...secondary,whiteSpace:'normal',maxWidth:390,marginTop:8}}>
    <div>{d.credits} difficulty points · {rounded(m.direct)} direct credit{m.team!=null?' averaged with '+rounded(m.team)+' for contribution (team average '+rounded(m.meanCredit)+' points)':' · direct work only'}</div>
    <div>{m.prior} similar prior workdays{m.usual!=null?' · usual '+rounded(m.usual)+' points':''}</div>
    <div>{m.comparable} of {d.steps} steps matched similar coworkers{m.peers==null?' · peer score excluded':''}</div>
    <b style={{color:'#e0f2fe'}}>{Object.entries(productivityWeights).filter(([k])=>m[k]!=null)
      .map(([k,w])=>partsLabel[k]+' '+rounded(m[k])+' × '+w).join(' + ')} · divide by {m.weight} = {rounded(m.points)}</b>
  </div>;
}
function TicketChecks({checks,daily=false}) {
  return <>
    {(!daily || checks.ticket_due_pass || checks.ticket_due_fail) ?
      <div style={{color:checks.ticket_due_fail?'#ffb1a8':'#a6daff'}}>Ticket deadlines · {checks.ticket_due_pass||0} on time · {checks.ticket_due_fail||0} missed</div> : null}
    {(!daily || checks.ticket_update_pass || checks.ticket_update_fail) ?
      <div style={{color:checks.ticket_update_fail?'#ffb1a8':'#a6daff'}}>Ticket updates · {checks.ticket_update_pass||0} on time · {checks.ticket_update_fail||0} missed</div> : null}
    {(checks.timely_pass || checks.timely_fail) ?
      <div style={secondary}>Earlier ticket deadlines · {checks.timely_pass||0} on time · {checks.timely_fail||0} late</div> : null}
  </>;
}
const shippingChecks=[
  ['shipping_timely','Shipping In Process','At least 30 hours before scheduled loading'],
  ['ship_day','Shipped','On the recorded load day (ET)'],
  ['client_docs','Client documents','Marked sent in Post-loading within 48 elapsed hours of the recorded shipment']
];
function ShippingChecks({checks,daily=false}) {
  const results=shippingChecks.map(([key,label,rule])=>{
    const pass=checks[key+'_pass']||0, fail=checks[key+'_fail']||0;
    if(daily && !pass && !fail) return null;
    return <div key={key} style={{...secondary,whiteSpace:'normal',minWidth:210}}>
      <b style={{color:'#e0f2fe'}}>{label}</b> · <span style={{color:fail?'#ffb1a8':pass?'#a6daff':secondary.color}}>
        {pass+fail ? <>{pass} on time · {fail} late{key==='shipping_timely' && !daily?' · verified loads only':''}</> : 'No verified checks'}
      </span>
      {!daily && <div>{rule}</div>}
    </div>;
  });
  if(daily) return <>{results}</>;
  return <div style={{margin:'10px 0',padding:'10px 12px',background:'#13283c',borderRadius:6}}>
    <b>Shipping and client paperwork</b>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,225px),1fr))',gap:10,margin:'6px 0'}}>{results}</div>
    <div style={secondary}>Only verified checks count toward timeliness. The Post-loading checklist records when documents were marked sent. It does not confirm delivery to the client’s inbox.</div>
  </div>;
}
function Breakdown({p,excuse}) {
  const keys=keysOf(p), weights=weightsOf(p), current=!!p.weights;
  return <div style={{background:'#0a1422',padding:14,fontSize:13,lineHeight:1.6}}>
    <strong>{p.name} · {p.complete?p.total+' recorded steps':'Partial counts · one or more sources unavailable'}</strong>
    {p.share!=null && <div style={{color:'#93c5fd'}}>Team volume · {p.total} of {p.teamSteps} steps ({p.share}%). Daily contribution uses difficulty points.</div>}
    <div style={{marginTop:8}}>Combined grade · {keys.filter(k=>Number.isFinite(p.scores[k])).map(k=>nameOf(p,k)+' '+rounded(p.scores[k])+' × '+weights[k]+'%').join(' + ') || 'No scored categories yet'}{p.coverage>0 && p.coverage<100?' · divided by '+p.coverage+'% available weight':''}</div>
    {p.beforeRating!=null && <div style={{color:'#fcd34d'}}>Manager’s score · {p.sample.quality.score==null?'':'Quality '+rounded(p.sample.quality.score)+' becomes '+rounded(p.scores.quality)+', '}{p.sample.quality.score==null?'The ':'the '}{p.management?'personal grade ':'grade '}{p.beforeRating} becomes {p.management?.personal??p.overall}</div>}
    <ManagementGrade p={p}/>
    <Productivity p={p}/>
    <Efficiency p={p}/>
    {current && <QualityGrade p={p} excuse={excuse}/>}
    {!!p.assigned?.length && <div style={{margin:'8px 0 12px'}}><b>Current responsibilities</b><div style={secondary}>This person’s recorded steps in this period are shown for each activity. A blank count cannot establish whether work was assigned or due.</div><div style={{display:'flex',flexWrap:'wrap',gap:6,marginTop:6}}>{p.assigned.map(a=><span key={a.kind} style={{background:'#14323d',color:'#c4f7e8',padding:'4px 8px',borderRadius:4}}>{labels[a.kind]} · {p.counts[a.kind]||'—'}{a.shared?' · shared':''}</span>)}</div></div>}
    {p.hubAvailable && <><div style={secondary}>Daily matching · {p.counts.bank_match||0} bank · {p.counts.warehouse_match||0} Warehouse · {p.counts.egypt_bank_match||0} Egypt · {p.days.filter(d=>d.counts.bank_match || d.counts.warehouse_match || d.counts.egypt_bank_match).length} days with matches</div>
    <div style={{margin:'10px 0',padding:'10px 12px',background:'#13283c',borderRadius:6}}>
      <b>Tickets, tasks and approvals</b>
      <div>Personal credit · {p.counts.ticket_created||0} created · {p.counts.ticket_action||0} actions · {p.counts.ticket_closed||0} closed · {p.counts.work_feed_closed||0} separate Work Feed resolutions · {p.counts.approval||0} approvals and checks</div>
      {!current && <><TicketChecks checks={p.checks}/>
      <div style={secondary}>Only the ticket’s primary assignee gets these timing checks. Helpers earn credit for their actions without a late penalty.</div>
      <div style={secondary}>The clock starts on the first full workday after assignment or reopening, starting December 16. An owner comment or substantive change earns one update check per ticket that day and restarts the clock. Every two workdays without an update counts as one miss. Sundays do not advance the clock. Checks stop while closed. Times are Eastern.</div></>}
    </div>
    {!current && <><ShippingChecks checks={p.checks}/>
    <div style={secondary}>Final wire approval · {p.checks.wire_timely_pass||0} on time · {p.checks.wire_timely_fail||0} late</div></>}</>}
    {p.hubAvailable && <div style={secondary}>Work Feed · {(p.counts.work_feed_closed||0)+(p.checks.work_feed_already_counted||0)} recorded completions including {p.checks.work_feed_already_counted||0} counted under the underlying action</div>}
    {p.complete && <div style={secondary}>Changed Warehouse order fields · {p.checks.order_fields||0} regular · {p.checks.obsolete_order_fields||0} obsolete</div>}
    {(p.checks.statement_months || p.checks.bill_files) ? <div style={secondary}>{p.checks.statement_months||0} statements reconciled · {p.checks.bill_files||0} bill files imported · grouped into runs for scoring</div>:null}
    <div style={{display:'flex',gap:8,flexWrap:'wrap',margin:'10px 0'}}>
      {Object.entries(p.counts).sort((a,b)=>b[1]-a[1]).map(([k,n])=>
        <span key={k} style={{background:'#192d44',padding:'4px 9px',borderRadius:4}}>{labels[k]} <b>{n}</b>{p.complete && <span style={secondary}> of {p.teamCounts[k]} team</span>}</span>)}
    </div>
    {!current && <div style={{display:'grid',gap:10,gridTemplateColumns:'repeat(auto-fit,minmax(215px,1fr))'}}>
      {evidenceKeys.map(k=><div key={k} style={{borderLeft:'2px solid #496c8e',paddingLeft:10}}>
        <b>{names[k]} · {description(p,k)}</b><div style={secondary}>{facts[k]}</div>
      </div>)}
    </div>}
    <p style={{margin:'12px 0 4px'}}>{p.management?'Personal grade':'Combined grade'} · {keys.filter(k=>p.scores[k]!=null).map(k=>nameOf(p,k)+' '+rounded(p.scores[k])+' × '+weights[k]+'%').join(' + ')||'Awaiting measurements'}
      {p.coverage>0 && <b> · divided by {p.coverage}% = {(p.scores.quality==null ? p.beforeRating : null)??p.management?.personal??p.overall}</b>}</p>
    <div style={secondary}>Expand a date for the types of work and checks counted. Sign-ins and idle periods are below in the attendance table.</div>
    <div style={{maxHeight:320,overflow:'auto',marginTop:8}}>
      <table style={table}><thead style={{background:'#192d44',position:'sticky',top:0}}><tr>
        {['Date · ET','Hub','Warehouse','Matches','Active hours','Productivity','Efficiency'].map((n,i)=><th key={n} style={i?cell:left}>{n}</th>)}
      </tr></thead><tbody>
        {p.days.map(d=><tr key={d.date}>
          <td style={left}><details><summary style={link}>{d.date}</summary>
            {Object.entries(d.counts).map(([k,n])=>{
              const match=d.matches[k];
              return <div key={k} style={{...secondary,whiteSpace:'normal',minWidth:210}}>{labels[k]} · {n} × {d.ratings[k]??5} = {n*(d.ratings[k]??5)} points{d.ratings[k]==null?' (default)':''}
                {match ? <div style={{color:'#93c5fd'}}>vs {match.base} typical · {match.peers} peers · {match.days} days · {rounded(match.points)} pts · {rounded(100*match.weight)}% of peer score{match.estimated?' · estimated hours':''}</div> :
                  <div>{!p.complete?'Incomplete source':d.logged>=3600?'Peer comparison unavailable':'Under 1h or unmeasured'}</div>}
              </div>;
            })}
            {(d.checks.order_fields||d.checks.obsolete_order_fields) ? <div style={secondary}>Warehouse fields changed · {(d.checks.order_fields||0)+(d.checks.obsolete_order_fields||0)}</div>:null}
            {d.checks.work_feed_already_counted>0 && <div style={secondary}>Work Feed closures included in other steps · {d.checks.work_feed_already_counted}</div>}
            {!d.steps && <div style={secondary}>{p.complete?'No recorded steps':'Incomplete source'}</div>}
            {current && d.date>=qualityStart ? null : <><TicketChecks checks={d.checks} daily/>
            {(d.checks.wire_timely_pass || d.checks.wire_timely_fail) ? <div style={secondary}>Wire approval · {d.checks.wire_timely_pass||0} on time · {d.checks.wire_timely_fail||0} late</div>:null}
            <ShippingChecks checks={d.checks} daily/></>}
            {['accuracy','quality'].map(k=>{const yes=d.checks[k+'_pass']||0,n=yes+(d.checks[k+'_fail']||0);
              return n>0?<div key={k} style={secondary}>{k==='accuracy'?'Bill accuracy':'First-pass reviews'} · {yes} / {n}</div>:null;})}
            <DayCalculation day={d}/>
          </details></td>
          <td style={cell}>{p.hubAvailable?d.hub:'—'}</td><td style={cell}>{p.warehouseAvailable?d.warehouse:'—'}</td>
          <td style={cell}>{p.hubAvailable?(d.counts.bank_match||0)+(d.counts.warehouse_match||0)+(d.counts.egypt_bank_match||0):'—'}</td>
          <td style={cell}>{d.active==null?'—':(d.active/3600).toFixed(2)}</td>
          <td style={cell}><Mark value={d.metrics.productivity.points} partial={d.partial || d.metrics.productivity.estimated || d.metrics.productivity.weight<100}/><div style={secondary}>{d.credits} difficulty points</div></td>
          <td style={cell}><Metric m={d.metrics.efficiency} partial={d.partial}/></td>
        </tr>)}
      </tbody></table>
    </div>
  </div>;
}

export default function WorkGrades({data:fresh,report,members,from,to,today,attendanceDetail,individualReport,refresh}) {
  const [open,setOpen]=useState(null);
  const [saved,setSaved]=useState([]);
  // One failed read keeps the last good numbers on the screen, and what the owner is typing.
  const good=useRef(null);
  if(fresh?.scope && !fresh.qualityFailed) good.current=fresh;
  const stale=!!good.current && !!(fresh?.failed || (fresh?.qualityFailed && good.current.quality));
  const data=!stale ? fresh : fresh.failed ? good.current : {...fresh,quality:good.current.quality,qualityFailed:false};
  // The owner takes one late line off a grade. It is a new line in the list, and it can be put back.
  const excuse=data?.quality?.tasks && (async (line,name,note)=>{
    await saveWork({action:'excuse',line,name,note,counts:false,version:data.quality.excused?.find(e=>e.line===line)?.version??0});
    refresh?.();
  });
  const newer=(saved[0]?.version??0)>(data?.history?.[0]?.version??0);
  const history=newer ? saved : data?.history??[];
  const means=newer && data?.fullTeam ? teamMeans(data.rows,data.incomplete,history,new Set(data.scope)) : data?.means;
  async function saveRatings(ratings,version,owners,coOwners) {
    const {supabase}=await import('../lib/supabase');
    const {data:session}=await supabase.auth.getSession();
    if(!session?.session?.access_token) throw Error('Sign in to save the ratings.');
    const res=await fetch('/api/session-activity?work=1',{method:'PATCH',
      headers:{Authorization:'Bearer '+session.session.access_token,'Content-Type':'application/json'},
      body:JSON.stringify({ratings,version,owners,coOwners}),cache:'no-store'});
    const result=await res.json();
    if(Array.isArray(result.history)) setSaved(result.history);
    if(!res.ok || !result.history?.length) throw Error(result.error||'Unable to confirm the save. Refresh and check the ratings.');
  }
  const rows=data?.scope ? members.filter(m=>data.scope.includes(m.id)).map(person=>
    workReport(report.find(r=>r.id===person.id),person,data.rows,from,to,today,!data.incomplete.includes(person.id),data.benchmarks,{history,means,efficiency:data.efficiency?.[person.id],quality:data.quality?.people[person.id]})) : [];
  const keys=keysOf(rows[0]), shares=weightsOf(rows[0]), current=!!rows[0]?.weights;
  if(data?.fullTeam) addManagement(rows,{id:report.find(m=>m.overallManager)?.id,team:data.team});
  const available=rows.filter(p=>p.complete);
  const teamSteps=available.reduce((sum,p)=>sum+p.total,0);
  const teamCounts={};
  for(const p of available) for(const [k,v] of Object.entries(p.counts)) teamCounts[k]=(teamCounts[k]||0)+v;
  for(const p of rows) {
    if(data.fullTeam) p.assigned=Object.keys(labels).filter(k=>!teamActivities.includes(k) && (history[0]?.owners?.[k]===p.id || history[0]?.co_owners?.[k]===p.id))
      .map(kind=>({kind,shared:!!history[0].co_owners?.[kind]}));
    p.hubAvailable=data.hub!==false;
    p.warehouseAvailable=data.warehouse && (p.complete || data.hub===false);
    p.teamSteps=teamSteps;
    p.teamCounts=teamCounts;
    p.share=p.complete && teamSteps>0 ? rounded(100*p.total/teamSteps) : null;
  }
  return <section aria-label="Work grades" style={{background:'#0c1a2b',border:'1px solid #3b536e',borderRadius:8,padding:14,margin:'12px 0 20px'}}>
    {individualReport?.(rows)}
    <div style={{display:'flex',alignItems:'baseline',flexWrap:'wrap',gap:12}}>
      <h4 style={{fontSize:17,fontWeight:750}}>Work grades</h4>
      <span style={secondary}>Hub + Warehouse · Same period as attendance · {to===today?'In progress':'Completed days'}
      {data?.at && ' · Updated '+data.at.toLocaleTimeString('en-US',{timeZone:'America/New_York'})+' ET'}</span>
    </div>
    <p style={{...secondary,margin:'6px 0 10px'}}>The combined score uses available grades only. Coverage shows how much of the 100% weighting is included. Select a name for the daily calculations. Compare similar tasks and coverage. Ratings reflect typical difficulty. Available assignments and offline work may differ.</p>
    {data?.fullTeam && <ActivityDifficulty coOwners={history[0]?.co_owners??{}} owners={history[0]?.owners??{}} members={members} ratings={history[0]?.ratings??{}} version={String(history[0]?.version??0)} counts={teamCounts} onSave={saveRatings}/>}
    {data?.fullTeam && data.quality?.tasks && <WorkTasks quality={data.quality} members={members} today={today} refresh={refresh} data={data} history={history} means={means}/>}
    {!data ? <p role="status">Loading work history…</p> : data.failed ?
      <p role="alert" style={{color:'#ffda7d'}}>Work grades unavailable. Check supervisor access or use Refresh. Attendance is separate.</p> :
      <>
      {stale && <p role="alert" style={{color:'#ffda7d'}}>The last update did not arrive. {fresh.failed ? 'These are the numbers from before' : 'The Quality grade is the one from before'}. The page tries again every minute.</p>}
      {data.qualityFailed && to>=qualityStart && <p role="alert" style={{color:'#ffda7d'}}>The new Quality checks could not be read right now. Nobody loses points for this. Use Refresh.</p>}
      {data.hub===false && <p role="alert" style={{color:'#ffda7d'}}>Hub work counts unavailable. Verified Warehouse work still earns provisional credit.</p>}
      {data.historyReady===false && <p role="alert" style={{color:'#ffda7d'}}>Peer comparisons are temporarily unavailable. Other available grades still count.</p>}
      {!!teamSteps && <p style={{fontSize:13,lineHeight:1.6,marginBottom:8}}><b>{teamSteps} recorded steps</b> · {data.fullTeam?'Whole team':'Your reports'}{available.length<rows.length?' with complete sources':''} · Productivity uses completed work (50%), usual workload (35%) and similar coworkers (15%).</p>}
      {!data.warehouse && data.hub!==false && <p role="alert" style={{color:'#ffda7d'}}>Warehouse totals unavailable. Verified Hub work still earns provisional credit.</p>}
      <div style={{overflowX:'auto'}}><table style={table}><thead style={{background:'#192d44'}}><tr>
        <th style={left}>Team member</th><th style={cell}>Combined</th><th style={cell}>Work steps</th>
        {keys.map(k=><th key={k} style={{...cell,whiteSpace:'normal'}}>{nameOf(rows[0],k)}<div style={secondary}>{shares[k]}%</div></th>)}
      </tr></thead>
      {rows.map(p=><tbody key={p.id}><tr style={{background:p.id===open?'#233955':undefined}}>
        <th scope="row" style={left}><button type="button" aria-expanded={p.id===open} style={link} onClick={()=>setOpen(p.id===open?null:p.id)}>
          {p.id===open?'−':'+ '} {p.name}</button>
          {!p.complete && data.warehouse && data.hub!==false && <div style={{...secondary,color:'#ffda7d'}}>Check Warehouse identity</div>}
        </th>
        <td style={{...cell,background:'#091421'}}><button type="button" style={link} aria-expanded={open===p.id} onClick={()=>setOpen(open===p.id?null:p.id)}><Combined person={p}/></button></td>
        <td style={cell}><button type="button" style={link} aria-expanded={open===p.id} onClick={()=>setOpen(open===p.id?null:p.id)}><b>{p.complete?p.total:'—'}</b></button>{p.share!=null && <div style={{...secondary,color:'#93c5fd'}}>{p.share}% of team</div>}<div style={secondary}>{data.hub===false?'—':p.hub} Hub · {data.warehouse && (p.complete||data.hub===false)?p.warehouse:'—'} Warehouse</div></td>
        {keys.map(k=><td key={k} style={{...cell,whiteSpace:'normal',minWidth:94}}>
          {k==='efficiency'?<button type="button" aria-label={'Efficiency breakdown for '+p.name} aria-expanded={open==='efficiency-'+p.id}
            style={{...link,textAlign:'right',width:'100%'}} onClick={()=>setOpen(open==='efficiency-'+p.id?null:'efficiency-'+p.id)}>
            <Mark value={p.scores[k]} partial={p.sample.efficiency.current || p.sample.efficiency.limited}/>
            <span style={{display:'block',fontSize:12}}>{open==='efficiency-'+p.id?'Hide':'View'} details</span>
          </button>:<button type="button" style={link} aria-label={nameOf(p,k)+' breakdown for '+p.name}
            aria-expanded={open===(k==='attendance'||(current && k==='quality')?k+'-'+p.id:p.id)}
            onClick={()=>{const key=k==='attendance'||(current && k==='quality')?k+'-'+p.id:p.id;setOpen(open===key?null:key);}}>
            <Mark value={p.scores[k]} partial={p.provisional}/></button>}
          <div style={secondary}>{description(p,k)}</div></td>)}
      </tr>
      {open==='attendance-'+p.id && <tr><td colSpan={3+keys.length} style={{whiteSpace:'normal'}}>{attendanceDetail?.(p.id)}</td></tr>}
      {current && open==='quality-'+p.id && <tr><td colSpan={3+keys.length}><QualityGrade p={p} excuse={excuse}/></td></tr>}
      {open==='efficiency-'+p.id && <tr><td colSpan={3+keys.length}><Efficiency p={p}/></td></tr>}
      {p.id===open && <tr><td colSpan={3+keys.length} style={{whiteSpace:'normal'}}><Breakdown p={p} excuse={excuse}/></td></tr>}</tbody>)}
      </table></div></>}
    <details style={{marginTop:10,fontSize:13,lineHeight:1.65}}>
      <summary style={link}>How work grades are calculated</summary>
      <p>A step is a recorded action such as entering a bill, validating it, signing off a wire or changing an order stage. A saved order change counts even if the stage stays the same. One save can change multiple fields. A recorded Work Feed completion counts once, including when the underlying action resolves it. A claim or a task disappearing on refresh alone earns no credit. Separate people get credit for separate steps. Counts are tied to recorded actions. File imports by one person and reconciliations by one person on one account count as a single run when successive items are within two minutes on the same day. A scan-out can cover many pallets. A wire confirmation records who confirmed it in the Hub.</p>
      <p>Public ticket creation and closure count separately. Substantive comments and changes count once per person, ticket and day. CRM edits and notes count once per customer per person per day. An original calendar entry or a date or time change counts once per event, person and day. Each attendee earns one check-in per meeting, regardless of duration. Notes without check-in are scored separately. Invitations alone earn no credit. A confirmed Warehouse match counts once under matching.</p>
      <p>Saving a freight rate, creating a quote and creating a pro forma invoice (PI) are separate steps. Edits count once per person, record and day. Each successful rate import counts once. Linking or converting a PI counts once per invoice pair, including the invoice created automatically by conversion.</p>
      <p>For Egypt, we count manual sales and treasury entries and edits once per record and person each day. Bank matches and checks are separate. Automated balance changes and accounting mirrors are excluded. A manual wire link takes precedence over a simultaneous bank-generated send confirmation. Invoice freight costs require a saved change to the shipping cost field. No lateness is inferred from an invoice date, a payment date or an empty matching queue.</p>
      <p><b>Productivity</b> averages the scores of days with recorded work. Missing parts drop out for that day. For example, without a peer comparison, completed work counts for 50/85 and usual workload for 35/85. With neither comparison, completed work counts for 100%. A day with no recorded work has no productivity score.</p>
      <p><b>Completed work · 50%</b> Each step earns its difficulty rating from 1 to 10. Unrated activities earn 5. For P difficulty points, direct credit is 100 × P ÷ (P + 10). Ten points earn 50, and 50 earn 83.3. Each extra point adds credit. With at least four contributors across any jobs that day, we average direct credit with the score for that person’s volume against the team’s average difficulty points, including the person being scored. Otherwise we use direct credit alone.</p>
      <p><b>Usual workload · 35%</b> We use the person’s median difficulty points on at least five previous days with recorded work during the last 60 days. Both days need one logged hour or more, with logged time within 25% of the day being scored. Each comparison uses that day’s difficulty ratings for both sets of tasks. This estimates a typical workload without assigning a quota. Ratings apply starting on the Eastern date they are saved. Past dates retain their ratings.</p>
      <p><b>Similar coworkers · 15%</b> We compare the same tasks across the whole team over the previous 60 days. The same hours rule applies and the number of different tasks must be within one. We require three coworkers and five qualifying days between them. We take each coworker’s median count, then the median across coworkers. At least half the day’s steps must match. Each matched task is weighted by difficulty times the square root of its typical count.</p>
      <p>For each volume comparison, zero earns zero, half the reference earns 42.5, matching earns 85 and double earns 100. The raw share shown in the table uses unweighted steps for the visible team with complete sources. The daily contribution calculation uses difficulty points across all contributors with complete sources.</p>
      <p>Select an Efficiency grade to see team output (50%), the eight-hour target of {efficiencyTarget} difficulty points (40%) and personal history (10%). Each uses points earned over at least eight hours, including idle time. Short days get no projection. Longer days are scaled back to eight hours. Each comparison earns 85 at its benchmark and 100 at 125% of that benchmark, with straight lines between zero, 85 and 100.</p>
      {current ? <QualityRules/> : evidenceKeys.map(k=><p key={k}><b>{names[k]} · </b>{facts[k]}</p>)}
      <p>{!current && 'Reviews count on the decision date. Quality and accuracy share one grade. Divide all passed checks by all eligible checks once there are at least five. Timeliness is the percentage of verified ticket, shipping, client paperwork and wire checks completed on time. It starts with one verified check and stays provisional until five. Changes alone do not prove an error. '}Pending grades carry no weight. Coverage shows the share of weights available. Scores are provisional for partial days, estimated comparisons or incomplete coverage. The combined score starts with the first available grade, even if it is zero. For example, 82 in attendance alone gives 82 so far at 35% coverage. More grades join automatically as evidence becomes available. We divide by the available weight, cap the combined grade at 100 and round once to one decimal with halves rounded up. Attendance can reach 105 with schedule and overtime bonuses.</p>
    </details>
  </section>;
}

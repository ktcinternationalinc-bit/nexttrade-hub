'use client';

import { rounded } from '../lib/work-grades';

const categories=[
  ['attendance','Attendance and activity',40],
  ['productivity','Productivity',35],
  ['timely','Timeliness',25],
  ['quality','Quality',25]
];
const detail={fontSize:12,color:'#c2d2e6',lineHeight:1.55};
const line={display:'flex',alignItems:'baseline',flexWrap:'wrap',gap:'4px 12px'};
const format=n=>Number.isFinite(n) ? rounded(n)+'/100' : 'Unavailable';

export default function ManagementGrade({p}) {
  const m=p.management;
  if(!m) return null;
  const parts=categories.filter(([key])=>key!==(m.parts?.quality ? 'timely' : 'quality')).map(([key,label,weight])=>{
    const part=m.parts?.[key];
    const count=part?.count??0;
    const included=count>0 && Number.isFinite(part?.score);
    return {key,label,weight:part?.weight??weight,count,included,score:part?.score};
  });
  const coverage=m.coverage??parts.reduce((sum,a)=>sum+(a.included?a.weight:0),0);
  const hasTeam=coverage>0 && Number.isFinite(m.score);
  const hasPersonal=Number.isFinite(m.personal);
  const combined=hasPersonal && hasTeam && Number.isFinite(p.overall);
  const adjustment=combined ? rounded(m.adjustment??(p.overall-m.personal)) : null;

  return <section aria-label="Management grade" style={{margin:'12px 0',padding:12,border:'1px solid #405b78',borderRadius:8,background:'#101f33',color:'#edf5ff',fontVariantNumeric:'tabular-nums'}}>
    <div style={line}>
      <b style={{fontSize:15}}>Management grade · {hasTeam?format(m.score):'Awaiting team grades'}</b>
      {(m.provisional || coverage<100 || !combined) && <strong style={{color:'#fcd34d'}}>Provisional</strong>}
      <span style={{...detail,marginLeft:'auto'}}>{coverage}% of management weight covered · {m.contributors??0} of {m.teamCount??0} eligible team members contributed</span>
    </div>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,205px),1fr))',gap:8,margin:'10px 0'}}>
      {parts.map(a=><div key={a.key} style={{padding:'7px 10px',background:'#192e47',borderRadius:5}}>
        <b>{a.label} · {a.weight}%</b>
        <div style={{...line,marginTop:4}}>
          <strong style={{color:a.included?'#a4ddff':'#c2d2e6'}}>{a.included?format(a.score):'Excluded'}</strong>
          <span style={detail}>{a.included && coverage>0?a.count+' '+(a.count===1?'person':'people')+' · '+rounded(100*a.weight/coverage)+'% effective weight':'No eligible grades'}</span>
        </div>
      </div>)}
    </div>
    <p style={detail}>Each person with a grade counts equally within that category. The manager and super admins are excluded. Missing categories carry no weight. Available categories share the full management grade.</p>
    <div style={{...line,borderTop:'1px solid #405b78',marginTop:10,paddingTop:8}}>
      {combined ? <>
        <span>80% personal × {rounded(m.personal)} + 20% management × {rounded(m.score)}</span>
        <b>Overall · {format(p.overall)}</b>
        <strong style={{color:adjustment>0?'#86efca':adjustment<0?'#fecaca':'#c2d2e6'}}>Adjustment · {adjustment>0?'+':adjustment<0?'−':''}{Math.abs(adjustment)} pts</strong>
      </> : <>
        <b>Overall · {Number.isFinite(p.overall)?format(p.overall):'No grade yet'}</b>
        <span style={detail}>{hasPersonal?'Personal grade only. No management adjustment.':hasTeam?'Personal grade unavailable.':'Waiting for personal and team grades.'} The full calculation uses 80% personal and 20% management.</span>
      </>}
    </div>
  </section>;
}

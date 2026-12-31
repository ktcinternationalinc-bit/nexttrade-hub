'use client';

// The attendance of a period: one line per person on a computer, one card per person on a phone. It only draws what /api/session-activity sends, and the server decides
// who gets whom and that nobody but the owner gets a score. Every percent is of the hours a person owes. All times are on the clock of the normal hours, Egypt.
import { Fragment, useState } from 'react';
import { CAIRO, clockTime, onClock } from '../lib/meeting-clock';
import { FULL, PART } from '../lib/grade5-rules';
import { shift } from '../lib/supervisor-time';

const C={sub:'#c9d2dc',line:'#303a46',green:'#34d399',amber:'#fbbf24',red:'#f87171',rest:'#334155'};
const GOAL=100*FULL.worked/FULL.signed;                                      // 6 active hours of 8, and 3.75 of 5
export const hm=s=>{ if(s==null) return '–'; const m=Math.round(s/60), h=Math.floor(m/60); return h ? h.toLocaleString('en-US')+'h'+(m%60 ? ' '+m%60+'m' : '') : m+'m'; };
export const percent=(part,whole)=>part==null || !(whole>0) ? null : Math.round(100*part/whole);
const say=n=>n==null ? '–' : n+'%';
const times=(n,word)=>n+' '+word+(n===1 ? '' : 's');
export const dayName=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'});
export const toneOf=s=>s>=6 ? C.green : s>=5 ? C.amber : C.red;
// A moment on the clock of Egypt. Another day than the one it is counted for says which.
export function at(ms,date) { const w=onClock(ms,CAIRO); return !w ? '–' : clockTime(w.time)+(date && w.date!==date ? ' ('+w.day+')' : ''); }

const STATUS={active:['Logged in now',C.green],idle:['Idle',C.amber],signed_out:['Logged out',C.sub]};
const KIND={off:'Day off',vacation:'Vacation',blank:'The Hub recorded nobody',missed:'Did not come',open:'Not here yet',more:'More than the days owed',plain:'Only the hours, nothing is judged'};
const outOf=d=>d.open ? 'Still signed in' : d.continues ? 'Past midnight New York' : d.out==null ? '–' : at(d.out,d.date)+(d.auto ? ', by the Hub' : '');

function Bar({active,signed}) {
  const a=Math.min(100,active??0), s=Math.max(a,Math.min(100,signed??0));
  return <span className="hu-bar" aria-hidden="true"><i style={{width:s+'%',background:C.amber}}/><i style={{width:a+'%',background:C.green}}/><u style={{left:GOAL+'%'}}/></span>;
}
// One number of a person: label, hours, percent. On a computer the label stands in the head of the table.
const Cell=({name,label,swatch,main,sub})=><div role="cell" className={'hu-c k-'+name}><span className={swatch ? 'hu-l' : 'hu-l hu-in'}>{swatch && <i style={{background:swatch}}/>}{label}</span><b className="hu-n">{main}</b><span className="hu-h">{sub}</span></div>;

function DayLine({d,score,open,onOpen,children}) {
  const word=KIND[d.kind], cell=(label,value,style)=><span role="cell" className="hu-v" style={style}><i className="hu-l">{label} </i>{value}</span>;
  const worked=d.signed>0 || d.active>0;
  return <Fragment><div role="row" className="hu-d" onClick={onOpen}>
    <span role="cell" className="hu-day"><button type="button" aria-expanded={open} className="hu-link">{open ? '− ' : '+ '}{dayName(d.date)}</button>{word && <em style={{color:d.kind==='missed' ? C.red : d.kind==='more' || (d.kind==='off' && worked) ? C.green : C.sub}}>{word}{d.kind==='off' && worked ? ', extra' : ''}</em>}</span>
    {score && cell('Attendance',d.score==null ? '–' : d.score.toFixed(1),{fontWeight:750,color:d.score==null ? C.sub : toneOf(d.score)})}
    {cell('Signed in',worked ? hm(d.signed) : '–')}{cell('Active',!worked ? '–' : d.active==null ? 'not recorded' : hm(d.active))}{cell('Idle',!worked ? '–' : d.idle==null ? 'not recorded' : hm(d.idle))}
    {cell('Visits, meetings',d.visits>0 ? hm(d.visits) : '–')}{cell('There from',d.first==null ? '–' : at(d.first,d.date))}{cell('Last movement',d.move==null ? '–' : at(d.move,d.date))}{cell('Signed out',outOf(d))}
    {cell('Late',d.late ? hm(d.late*60) : '–',d.late ? {color:C.amber} : undefined)}
  </div>{open && <div className="hu-audit">{d.waited>60 && <p>{hm(d.waited)} from the last movement until the Hub signed out by itself. This is no time at work and is not in the hours above.</p>}
    {d.timeouts>0 && <p>Signed out by the Hub {times(d.timeouts,'time')} that day, 45 minutes after the last movement.</p>}{children}</div>}</Fragment>;
}
function Days({p,score,audit}) {
  const [open,setOpen]=useState(null), more=p.total.owed>p.days.filter(d=>d.kind==='work' || d.kind==='missed' || d.kind==='open').length;
  return <div className="hu-days" data-score={score ? '' : undefined}>
    <p>{p.name}, day by day. Open a day for the idle times, the sign-ins and the meetings. A day runs from midnight to midnight in New York, times are Egypt time.</p>
    {more && <p style={{color:C.red}}>{times(p.total.owed-p.total.days,'day')} owed and not worked.</p>}
    <div role="table" aria-label={'Days of '+p.name}>
      <div role="row" className="hu-d hu-dh">{['Day',...(score ? ['Attendance'] : []),'Signed in','Active','Idle','Visits, meetings','There from','Last movement','Signed out','Late'].map(h=><span role="columnheader" key={h}>{h}</span>)}</div>
      {p.days.map(d=><DayLine key={d.date} d={d} score={score} open={open===d.date} onOpen={()=>setOpen(open===d.date ? null : d.date)}>{audit(p.id,d.date)}</DayLine>)}
      {!p.days.length && <p>Nothing in this period.</p>}
    </div></div>;
}
// What stands under the numbers of one person, only when there is something to say.
function notes(p) {
  const t=p.total;
  return [p.today && (p.today.off ? 'Today, on a day off: ' : 'Today so far: ')+(p.today.signed ? hm(p.today.signed)+' signed in, '+(p.today.active==null ? 'movements not recorded' : hm(p.today.active)+' active') : 'not here yet')+'.',
    t.extra>0 && 'On top of the days owed: '+hm(t.extra)+' on '+times(t.extraDays,'day')+'.',
    p.judged && t.unmeasured>0 && times(t.unmeasured,'day')+' without recorded movements: the active percent leaves '+(t.unmeasured===1 ? 'it' : 'them')+' out.',
    p.before && 'Before December 14, 2026: '+hm(p.before.signed)+' signed in on '+times(p.before.days,'day')+'.'].filter(Boolean);
}
function Person({p,score,status,open,onOpen,audit}) {
  const t=p.total, signed=percent(t.signed,t.hours), active=percent(t.active,t.activeOf), [word,tone]=STATUS[status]||['Checking…',C.sub];
  const came=!p.judged ? <><b>{t.days}</b></> : p.live ? <b>{t.days ? 'Here' : t.owed ? 'Not yet' : p.seven ? '–' : 'Day off'}</b> : t.owed ? <><b>{t.days}</b> of {t.owed}</> : '–';
  return <article className="hu-p" data-open={open || undefined}><div role="row" className="hu-r" onClick={onOpen}>
    <div role="cell" className="hu-who"><button type="button" aria-expanded={open} className="hu-link">{open ? '− ' : '+ '}{p.name}</button>
      <span><b style={{color:tone,fontWeight:600}}>{word}</b>{p.seven ? ' · own rule: 7 days a month of '+PART.signed+' hours' : ''}{p.hours ? ' · own hours: '+p.hours : ''}{p.judged ? '' : ' · owes no hours in this period'}</span></div>
    {score && <div role="cell" className="hu-score">{p.score==null ? <span className="hu-h">{p.live && p.judged ? 'when the day is over' : 'not graded'}</span> : <><b className="hu-n" style={{color:toneOf(p.score)}}>{p.score.toFixed(1)}</b> <span className="hu-h">of 10</span></>}<span className="hu-l">Attendance</span></div>}
    <div role="cell" className="hu-barcell">{p.judged && t.hours>0 && <Bar active={active} signed={signed}/>}</div>
    <Cell name="days" label="Days" main="" sub={came}/>
    <Cell name="signed" label="Signed in" swatch={C.amber} main={p.judged ? say(signed) : ''} sub={hm(t.signed)+(p.judged && t.hours>0 ? ' of '+hm(t.hours) : '')}/>
    <Cell name="active" label="Active" swatch={C.green} main={p.judged ? say(active) : ''} sub={t.active==null ? 'not recorded' : hm(t.active)}/>
    <Cell name="visits" label="of it visits, meetings" main="" sub={t.visits>0 ? hm(t.visits) : '–'}/>
    <Cell name="late" label="Late" main="" sub={!t.late ? '–' : p.live ? hm((p.days[0]?.late||0)*60) : times(t.late,'day')}/>
    {notes(p).length>0 && <div role="cell" className="hu-notes">{notes(p).map(n=><span key={n}>{n}</span>)}</div>}
  </div>{open && <Days p={p} score={score} audit={audit}/>}</article>;
}
export default function AttendanceTable({data,snapshot,audit}) {
  const [open,setOpen]=useState(null), score=!!data.owner, people=data.members.filter(p=>p.judged || p.total.days || p.days.length).sort((a,b)=>!!b.judged-!!a.judged);
  return <div className="hu-at" data-score={score ? '' : undefined}><style>{CSS}</style>
    <div role="table" aria-label="Attendance">
      <div role="row" className="hu-r hu-head"><span role="columnheader">Team member</span>{score && <span role="columnheader">Attendance<small>only you see it</small></span>}{['Days','Signed in','Active','','Visits, meetings','Late'].map(h=><span role="columnheader" key={h} aria-label={h ? undefined : 'Hours as a bar'}>{h}</span>)}</div>
      {people.map(p=><Person key={p.id} p={p} score={score} status={snapshot?.find(m=>m.id===p.id)?.status} open={open===p.id} onOpen={()=>setOpen(open===p.id ? null : p.id)} audit={audit}/>)}
      {!people.length && <p style={{padding:12}}>{data.members.length ? 'Nothing was recorded in this period.' : 'Nobody is in your team.'}</p>}
    </div></div>;
}

// ── the files to save ── hours with two decimals, so they add up in a spreadsheet
const hours=s=>s==null ? '' : Math.round(s/36)/100;
export function tableLines(data) {
  return data.members.map(p=>{ const t=p.total; return {'Team member':p.name,From:data.from,Through:p.live ? data.to : data.last,Days:t.days,'Days owed':t.owed??'','Signed in, hours':hours(t.signed),'Hours owed':hours(t.hours),'Signed in %':percent(t.signed,t.hours)??'','Active, hours':hours(t.active),'Active %':percent(t.active,t.activeOf)??'',
    'Visits and meetings, hours':hours(t.visits),'Late, days':t.late??'','On top, hours':hours(t.extra),...(data.owner ? {'Attendance of 10':p.score??''} : {})}; });
}
export function dayLines(data) {
  return data.members.flatMap(p=>p.days.map(d=>({'Team member':p.name,Date:d.date,Day:KIND[d.kind]??'Workday','Signed in, hours':hours(d.signed),'Active, hours':hours(d.active),'Idle, hours':hours(d.idle),'Visits and meetings, hours':hours(d.visits),'There from (Egypt)':d.first==null ? '' : at(d.first,d.date),'Last movement (Egypt)':d.move==null ? '' : at(d.move,d.date),
    'Signed out (Egypt)':outOf(d)==='–' ? '' : outOf(d),'Late, minutes':d.late??'','Signed out by the Hub':d.timeouts??'',...(data.owner ? {'Attendance of 10':d.score??''} : {})})));
}
export const rangeWords=(from,to)=>from===to ? dayName(to) : dayName(from)+' to '+dayName(to);
export const lastDay=today=>shift(today,-1);

const CSS=`
.hu-at{container-type:inline-size;color:#fff;font-size:14px;line-height:1.45;font-variant-numeric:tabular-nums}
.hu-at p{margin:0 0 8px;color:${C.sub};font-size:13px}
.hu-at .hu-link{background:none;border:0;padding:0;min-height:0;color:#fff;font:inherit;font-weight:750;cursor:pointer;text-align:left}
.hu-at button:focus-visible{outline:2px solid #f5b800;outline-offset:2px}
.hu-at .hu-p{background:#0b0f14;border:1px solid #3a4756;margin-bottom:12px}
.hu-at .hu-r{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 14px;padding:14px 13px;cursor:pointer}
.hu-at .hu-who .hu-link{font-size:18px}
.hu-at .hu-who span{display:block;color:${C.sub};font-size:13px}
.hu-at .hu-score{text-align:right;line-height:1.2}
.hu-at .hu-score .hu-n{font-size:30px;font-weight:800}
.hu-at .hu-score .hu-l{display:block;font-size:13px;color:${C.sub}}
.hu-at .hu-score .hu-h{color:${C.sub};font-size:13px}
.hu-at .hu-barcell{grid-column:1/-1;padding:6px 0}
.hu-at .hu-barcell:empty{display:none}
.hu-bar{display:block;position:relative;height:16px;background:${C.rest}}
.hu-bar i{position:absolute;left:0;top:0;bottom:0}
.hu-bar u{position:absolute;top:-4px;bottom:-4px;width:2px;margin-left:-1px;background:#fff}
.hu-at .hu-c{grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1fr) auto 44px;gap:0 8px;align-items:baseline}
.hu-at .hu-c .hu-l{color:#fff}
.hu-at .hu-c .hu-l i{display:inline-block;width:11px;height:11px;margin-right:8px}
.hu-at .hu-in{padding-left:19px}
.hu-at .hu-c .hu-n{order:3;text-align:right}
.hu-at .hu-c .hu-h{font-size:13px;white-space:nowrap}
.hu-at .hu-notes{grid-column:1/-1;padding-top:4px;color:${C.sub};font-size:13px}
.hu-at .hu-notes span{display:block}
.hu-at .hu-days{border-top:1px solid #3a4756;padding:12px 16px;background:#000}
.hu-at .hu-d{display:flex;flex-wrap:wrap;gap:2px 14px;padding:9px 0;border-top:1px solid ${C.line};cursor:pointer;font-size:13px}
.hu-at .hu-day{flex:1 0 100%}
.hu-at .hu-day em{font-style:normal;margin-left:8px}
.hu-at .hu-v .hu-l{font-style:normal;color:${C.sub}}
.hu-at .hu-audit{padding:10px 14px;margin:0 0 10px;background:#0b0f14;border:1px solid ${C.line};font-size:13px;line-height:1.7}
.hu-at .hu-head,.hu-at .hu-dh{display:none}
@container (min-width:860px){
 .hu-at .hu-p{background:#000;border:0;border-bottom:1px solid #4b5563;margin:0}
 .hu-at .hu-p[data-open]{background:#0b0f14}
 .hu-at .hu-r{grid-template-columns:minmax(150px,1.35fr) 62px 124px 70px minmax(110px,1fr) 78px 70px;gap:2px 16px;padding:13px 12px;align-items:start}
 .hu-at[data-score] .hu-r{grid-template-columns:minmax(150px,1.35fr) 104px 62px 124px 70px minmax(110px,1fr) 78px 70px}
 .hu-at .hu-head{display:grid;background:#1f2937;color:#fff;font-weight:700;font-size:13px;text-align:right;align-items:end;cursor:default}
 .hu-at .hu-head span:first-child{text-align:left}
 .hu-at .hu-head small{display:block;font-size:12px;font-weight:600}
 .hu-at .hu-who .hu-link{font-size:15px}
 .hu-at .hu-score .hu-n{font-size:16px}
 .hu-at .hu-score .hu-l{display:none}
 .hu-at .hu-c{grid-column:auto;display:block;text-align:right}
 .hu-at .hu-c .hu-l{display:none}
 .hu-at .hu-c .hu-n,.hu-at .hu-c .hu-h{display:block}
 .hu-at .hu-c .hu-h{font-size:14px}
 .hu-at .k-signed .hu-h,.hu-at .k-active .hu-h{color:${C.sub};font-size:13px}
 .hu-at .hu-barcell,.hu-at .hu-barcell:empty{display:block;grid-column:auto;padding:4px 0}
 .hu-at .k-days{order:1}.hu-at .k-signed{order:2}.hu-at .k-active{order:3}.hu-at .hu-barcell{order:4}.hu-at .k-visits{order:5}.hu-at .k-late{order:6}.hu-at .hu-notes{order:7}
 .hu-at .hu-notes{padding-top:2px}
 .hu-at .hu-d{display:grid;grid-template-columns:minmax(150px,1.5fr) repeat(8,minmax(64px,1fr));gap:2px 12px;text-align:right}
 .hu-at .hu-days[data-score] .hu-d{grid-template-columns:minmax(150px,1.5fr) repeat(9,minmax(60px,1fr))}
 .hu-at .hu-dh{color:${C.sub};font-weight:650;cursor:default;border-top:0;align-items:end}
 .hu-at .hu-d>span:first-child{text-align:left}
 .hu-at .hu-day em{display:block;margin:0}
 .hu-at .hu-v .hu-l{display:none}
}`;

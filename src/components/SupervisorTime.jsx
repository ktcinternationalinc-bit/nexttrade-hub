'use client';

import WorkGrades from './WorkGrades';
import WideTable from './WideTable';
import Grades5 from './Grades5';
import AttendanceComparison, { saveAttendance } from './AttendanceComparison';
import { dailyLines, individualCsv } from '../lib/individual-attendance';
import { qualityStart, qualityWeights } from '../lib/work-quality';
import { gradeWhy } from '../lib/grade-why';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { LIVE, SLOW, inTurn, keepReading, latestOf } from '../lib/steady-read';
import { todayET, fmtET } from '../lib/et-time';
import { memberTime, periods, periodRange, trackedDates, targetSeconds, percentage, activityShares, rolloutDate, monday, shift, offDate } from '../lib/supervisor-time';

// Until the new grade is switched on for people, the older one stays where it was. After that it is one click away, for comparing.
function Older({on,children}) {
  return on ? <details style={{border:'1px solid #3b536e',padding:'10px 14px',margin:'0 0 18px'}}><summary style={{cursor:'pointer',fontWeight:700}}>The older grade, for comparing</summary>{children}</details> : children;
}
function duration(sec) {
  if (sec == null) return '—';
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60;
  return (h ? h + 'h ' : '') + m + 'm ' + String(sec % 60).padStart(2,'0') + 's';
}
function minutes(sec) {
  if (sec == null) return '—';
  const total = Math.floor(sec / 60).toLocaleString('en-US') + ' min';
  return sec >= 3600 ? duration(sec) + ' (' + total + ')' : total + ' ' + String(sec % 60).padStart(2,'0') + 's';
}
function label(date) {
  return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
}

const th = { textAlign: 'right', padding: '10px 12px', fontSize: 12, whiteSpace: 'nowrap' };
const td = { ...th, fontSize: 13, borderTop: '1px solid #324154', fontVariantNumeric: 'tabular-nums' };
const pinned = { position: 'sticky', left: 0, zIndex: 1 }; // the name stays while the table moves sideways
const small = { fontSize: 11, fontWeight: 400, color: '#b7c6d9', marginTop: 3 };
const table = { width: '100%', borderCollapse: 'collapse' };
const button = { background: '#1c293c', color: '#e2e8f0', border: '1px solid #46556b', padding: '7px 11px', borderRadius: 5, fontSize: 13, fontWeight: 650, cursor: 'pointer' };

async function reportData(params) {
  const { data } = await supabase.auth.getSession();
  if (!data?.session?.access_token) throw new Error('Session required');
  const r = await fetch('/api/session-activity?' + params, {
    headers: { Authorization: 'Bearer ' + data.session.access_token }, cache: 'no-store'
  });
  if (!r.ok) throw Object.assign(new Error('Report unavailable'),{status:r.status});
  const answer = await r.json();
  if (!Array.isArray(params.startsWith('report=1') ? answer.members : params.startsWith('work=1') ? answer.rows : answer.sessions)) throw new Error('Invalid report');
  return answer;
}
const clock = at => at.toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'})+' ET';

// every = how often it is read again after an answer, null = closed days, read once. rank = its place in the line of long readings, null = a short one.
// A failed reading never takes the numbers off the screen. retry = Refresh was pressed or something was saved: everything is asked again.
function useReport(params, every, retry = 0, rank = null) {
  const [result,setResult] = useState(null);
  const seen = useRef({retry,answers:new Map()}), {answers} = seen.current;
  useEffect(() => {
    const again = seen.current.retry !== retry, pressed = Date.now();
    if (again) { seen.current.retry = retry; for (const key of answers.keys()) if (key !== params) answers.delete(key); }
    const put = value => { answers.delete(params); answers.set(params,value); if (answers.size > 12) answers.delete(answers.keys().next().value); setResult(value); };
    let newer = again;
    const read = () => reportData(params + (newer ? '&newer=' + (Date.now()-pressed) : ''));
    return keepReading({ every, at: again ? 0 : +(answers.get(params)?.at ?? 0),
      read: gone => rank == null ? read() : inTurn(read,{rank,gone}),
      onData: (data,at) => { newer = false; put({ ...data, params, at:new Date(at) }); },
      onFail: (error,fails) => put(latestOf(answers.get(params),params,error,fails)) });
  }, [params,every,retry,rank]); // eslint-disable-line react-hooks/exhaustive-deps
  return result?.params === params ? result : answers.get(params) ?? null;
}
// One small line instead of a red fault, as long as there are numbers to look at.
const Behind = ({at,what='numbers'}) => <p role="status" style={{fontSize:13,color:'#fcd34d',margin:'0 0 8px'}}>These {what} are from {clock(at)}. A newer reading did not come through. The Hub tries again by itself.</p>;
const Waiting = ({result,what}) => result?.refused ? <p role="alert">{what} can only be read by a supervisor. Sign in again or ask for access.</p> :
  !result?.failed ? <p role="status">Loading {what.toLowerCase()}…</p> :
  result.fails < 3 ? <p role="status">Loading {what.toLowerCase()} takes longer than usual. The Hub keeps trying by itself.</p> :
  <p role="alert" style={{color:'#fcd34d'}}>{what} could not be read just now. Nothing is lost. The Hub tries again every minute.</p>;

function DayAudit({ member, date, row, score }) {
  const result = useReport('sessions=1&combined=1&from=' + date + '&to=' + date, date===todayET() ? LIVE : null);
  const rows = result?.failed ? false : result?.sessions.filter(s=>s.user_id===member) ?? null;
  if (rows === null) return 'Loading session history…';
  if (!rows) return result.refused ? 'The sign-ins of this day can only be read by a supervisor.' : 'The sign-ins of this day could not be read yet. The Hub tries again by itself.';
  const periods = result.combined?.find(item=>item.user_id===member)?.idle_periods;
  return <div style={{ lineHeight: 1.8 }}>
    {result.behind && <Behind at={result.at} what="sign-ins"/>}
    {score?.missed ? <strong>Scheduled day with no recorded login · 0/100</strong> :
      score?.checks && <div style={{marginBottom:8}}>
        <strong>How this day adds up · {score.points}/100</strong>
        <div>Showing up +{score.signIn} · Schedule +{pts(score.punctuality)} {score.checks.missing?'(provisional)':score.checks.end==null?'(finish pending)':'(first login and final logout above)'}</div>
        <div>Logged {duration(row.logged)} · 2.5 points per hour up to 8 hours = {pts(score.login)} points</div>
        <div>Active {duration(row.active)} · 7.5 points per active hour up to 8 hours = {pts(score.activity)} points</div>
        <div>Idle {duration(row.idle)} · earns no active points, nothing else is taken off</div>
        {score.bonus>0 && <div>Active overtime {duration(row.overtime_active)} · +{pts(score.bonus)} after the daily bonus limit</div>}
      </div>}
    <strong>Meeting check-ins · Eastern time</strong>
    {result.meetings?.some(m=>m.user_id===member) ? <>
      {result.meetings.filter(m=>m.user_id===member).map((m,i)=><div key={i}>{fmtET(m.checked_at,'datetime')} to {fmtET(m.ends_at,'datetime')}</div>)}
      <div style={small}>Only elapsed, signed-in time is covered. Overlapping meetings count once. Idle periods below exclude that time.</div>
    </> : <div>No meeting check-in recorded.</div>}
    <strong>Idle across all logins · Eastern time</strong>
    {!periods ? <div>Combined history unavailable.</div> : !periods.length ? <div>No idle time recorded.</div> :
      periods.map((p,i)=><div key={i} style={{color:'#fcd34d'}}>
        {fmtET(p.idle_at,'time')} · {duration(p.seconds)} · {p.outcome==='ongoing'?'Still idle':
          p.outcome==='day_end'?'End of day':(p.outcome==='returned'?'Returned ':'Signed out ')+fmtET(p.end_at,'time')}
      </div>)}
    <strong>Individual sessions</strong>
    <div style={small}>A session can time out while another stays open. Only the last session ending signs the person out.</div>
    {!rows.length && <div>No tracked sessions for this date. Earlier login records are in Sessions.</div>}
    {rows.map((s,i) => <div key={i}>
      <b>{s.source === 'warehouse' ? 'Warehouse' : 'Hub'}</b> · Signed in {fmtET(s.login_at,'datetime')}
      {s.logout_at ? ' · ' + (s.logout_reason === 'auto_timeout' ? 'Automatic logout ' : 'Signed out ') + fmtET(s.logout_at,'datetime') : ' · Session open'}
    </div>)}
  </div>;
}

function pct(value) { return value==null ? '—' : value+'%'; }
function shortTime(seconds) {
  if(seconds==null) return '—';
  return Math.floor(seconds/3600)+'h '+Math.floor(seconds/60%60)+'m';
}
function pts(value) { return Number(value.toFixed(2)); }
function deduction(value) { return '−'+pts(value)+' pts'; }
// Days before December 15, 2026 only. Since then idle time earns no active points and nothing more is taken off.
function IdleBreakdown({ score }) {
  return score.deduction>0 && <span style={{...small,display:'block',color:'#fcd34d',marginTop:4}}>Includes earlier idle rules</span>;
}
function Grade({ score, live=false, flexible=false }) {
  if (score?.points == null) return <span style={small}>—</span>;
  const color = live ? '#93c5fd' : score.points>=80 ? '#6ee7b7' : score.points>=60 ? '#fcd34d' : '#fca5a5';
  return <div style={{fontVariantNumeric:'tabular-nums'}}>
    <b style={{fontSize:18,color}}>{score.points}/100{live?' so far':' · '+score.grade}</b>
    {score.bonus>0 && <div style={{...small,color:'#6ee7b7'}}>Includes +{pts(score.bonus)} extra</div>}
    {live && <div style={small}>{flexible?'Provisional · flexible schedule':'In progress · partial day'}</div>}
  </div>;
}

function ScheduleChange({value,morning,missing}) {
  if(value==null) return <div style={small}>{missing?'Unverified':'Pending until 5 PM'}</div>;
  const label=value===0?'On time':morning?(value>0?'Early login':'Late login'):(value>0?'Stayed late':'Left early');
  return <div style={{...small,color:value<0?'#ffb1a8':value>0?'#8ce8c5':'#b7c6d9'}}>
    {label} · {value===0?'no change':(value>0?'+':'−')+(pts(Math.abs(value))||'<0.01')+' pt'}
  </div>;
}

const clockFormat=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit',second:'2-digit'});
function clockTime(stamp) {
  return new Date(stamp).getUTCSeconds()===0?fmtET(stamp,'time'):clockFormat.format(stamp)+' ET';
}
function LoginTimes({row,live,score}) {
  const checks=score?.checks;
  const t=row?.times;
  const missing=row?'Not recorded':'—';
  return <>
    <td style={td}>{t?.first!=null?clockTime(t.first):t?.overnight?'Already signed in':missing}
      {t?.overnight && t.first!=null && <div style={small}>Also signed in overnight</div>}
      {checks && <ScheduleChange value={checks.start} morning missing={checks.missing}/>}</td>
    <td style={td}>{row?.lastInput!=null?clockTime(row.lastInput):missing}</td>
    <td style={td}>{t?.open?<b style={{color:'#6ee7b7'}}>Still signed in</b>:t?.continues?'Continued overnight':
      t?.final!=null?<>{clockTime(t.final)}<div style={small}>{t.automatic?'Automatic timeout':live?'Latest today':'Signed out'}</div></>:missing}
      {checks && <ScheduleChange value={checks.end} missing={checks.missing}/>}</td>
  </>;
}

async function saveCalendar(change) {
  const {data}=await supabase.auth.getSession();
  if(!data?.session?.access_token) throw Error('Sign in again to save.');
  const response=await fetch('/api/session-activity',{method:'PATCH',
    headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({action:'calendar',...change})});
  const result=await response.json();
  if(!response.ok || !result.saved) throw Error(result.error||'Save could not be confirmed.');
}

const weekdays=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
function WeeklyCalendar({report,canEdit,refresh,initial}) {
  const [week,setWeek]=useState(()=>monday(initial));
  const [saving,setSaving]=useState(false);
  const [message,setMessage]=useState('');
  const dates=weekdays.map((_,i)=>shift(week,i));
  async function change(person,kind,day,enabled) {
    if(saving || !canEdit) return;
    setSaving(true);
    setMessage('');
    try {
      await saveCalendar({person:person.id,kind,day,enabled});
      setMessage(person.name+' · '+label(day)+' · '+(kind==='off'?'Day off saved':enabled?'Vacation saved':'Vacation removed'));
      refresh();
    } catch(error) { setMessage(error.message||'Unable to save. Refresh and try again.'); }
    finally { setSaving(false); }
  }
  function go(date) { if(/^\d{4}-\d{2}-\d{2}$/.test(date) && date>='2000-01-01' && date<='9999-12-25') {setWeek(monday(date));setMessage('');} }
  return <details style={{padding:12,margin:'12px 0',background:'#0a1727',borderRadius:8}}>
    <summary style={{cursor:'pointer',fontWeight:700,color:'#bae1ff'}}>Weekly days off &amp; vacation</summary>
    <p style={{fontSize:13}}>Each person works six days per week. Sunday is the default day off. Changes apply only to the week shown. Vacation removes a workday from attendance and the eight-hour target.</p>
    <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
      <button type="button" style={button} disabled={saving} onClick={()=>go(shift(week,-7))}>Previous week</button>
      <b>{label(week)} – {label(dates[6])}</b>
      <button type="button" style={button} disabled={saving} onClick={()=>go(shift(week,7))}>Next week</button>
      <input type="date" aria-label="Choose a date in the week" style={{...button,colorScheme:'dark'}} disabled={saving} value={week} onChange={e=>go(e.target.value)}/>
      <button type="button" style={button} disabled={saving} onClick={()=>go(todayET())}>This week</button>
    </div>
    {canEdit && <p style={{fontSize:13}}>Choose a day off from the list. Select a workday to mark vacation, or select Vacation to remove it. Changes save immediately.</p>}
    <div role="status" style={{color:'#fcd34d',fontSize:13}}>{saving?'Saving…':message}</div>
    <WideTable label="Days off and vacation"><table style={table}><thead><tr>
      <th style={{...th,textAlign:'left'}}>Employee</th><th style={th}>Day off</th>
      {dates.map((d,i)=><th style={th} key={d}>{weekdays[i].slice(0,3)} {Number(d.slice(-2))}</th>)}
    </tr></thead><tbody>{report.map(p=>{
      const off=offDate(p,week);
      return <tr key={p.id}><th scope="row" style={{...td,textAlign:'left'}}>{p.name}</th>
        <td style={td}>{canEdit?<select style={button} aria-label={'Day off for '+p.name} disabled={saving} value={off}
          onChange={e=>change(p,'off',e.target.value,true)}>
          {dates.map((d,i)=><option value={d} key={d}>{weekdays[i]}</option>)}</select>:weekdays[dates.indexOf(off)]}</td>
        {dates.map(day=>{
          const vacation=!!p.calendar?.vacation?.[day];
          const title=vacation?'Vacation':day===off?'Day off':'Workday';
          return <td key={day} style={td}>{canEdit && (day!==off || vacation)?
            <button type="button" style={{...button,color:vacation?'#ffda7d':'#bce4ff'}} disabled={saving}
              aria-label={(vacation?'Remove vacation for ':'Mark vacation for ')+p.name+' '+label(day)}
              onClick={()=>change(p,'vacation',day,!vacation)}>{title}</button>:title}</td>;
        })}
      </tr>;
    })}</tbody></table></WideTable>
  </details>;
}

function Days({ person }) {
  const [audit,setAudit] = useState(person.days.length===1 ? person.days[0].date : null);
  const flexible=person.weeklyTarget===2;
  return <div style={{ background: '#091421', padding: 12 }}>
    <strong>{person.name} · Daily breakdown</strong>
    {flexible && <p style={{...small,fontSize:13}}>2 days/week · The two highest measured daily scores in each Monday–Sunday week count within this range. Extra days still appear in the time and work totals. A verified weekly shortfall appears on Sunday after the week closes.</p>}
    <div style={{fontSize:13,marginTop:5}}>
      {person.score.count} days scored · {person.score.missed} missed · {person.score.unknown} without sufficient tracking
    </div>
    {person.score.count>0 && <p style={{margin:'8px 0',fontSize:14,fontWeight:650}}>
      Average points · {pts(person.score.signIn)} sign-in + {pts(person.score.punctuality)} schedule + {pts(person.score.login)} hours + {pts(person.score.activity)} active
      {person.score.deduction>0 && <span style={{color:'#fca5a5'}}> − {pts(person.score.deduction)} idle</span>}
      <span style={{color:'#6ee7b7'}}> + {pts(person.score.bonus)} overtime</span> ≈ {person.score.points}/100
      <IdleBreakdown score={person.score}/>
    </p>}
    <div style={{ ...small, marginBottom: 8 }}>Select a tracked day to see sign-ins, idle periods, returns and sign-outs. Overlapping Hub and Warehouse time counts once.</div>
    <div style={{ overflow: 'auto', maxHeight: 340 }}>
      <table style={table}><thead style={{ position: 'sticky', top: 0, background: '#1d2b3d' }}><tr>
        {['Day','First login','Last activity','Final logout','Attendance','Activity grade','Points breakdown','Logged in','Active','Idle','Idle logouts'].map((key,i) => <th key={key} style={{ ...th, textAlign: i ? 'right' : 'left' }}>{key}</th>)}
      </tr></thead>
      {person.days.map(({date,off,excused,row,score,flexSelected,flexMissed}) => <tbody key={date}>
        <tr style={{cursor:'pointer'}} title="View times and calculation" onClick={()=>setAudit(audit===date?null:date)}>
          <td style={{ ...td, textAlign: 'left' }}>{<button type="button" style={{ color: '#93c5fd', textDecoration: 'underline', cursor: 'pointer' }}
            aria-expanded={audit===date}>{audit===date?'−': '+'} {label(date)}</button>}</td>
          <LoginTimes row={row} score={score} live={date===todayET()}/>
          <td style={td}>{excused || (flexible ? (flexSelected?'Counted':score?'Extra day':row?'Login only':'Flexible day') : off ? 'Day off' : row ? 'Logged in' : 'No login recorded')}
            {flexMissed>0 && <div style={{...small,color:'#fcd34d'}}>Week short by {flexMissed} · {flexMissed} × 0 pts</div>}</td>
          <td style={td}><Grade score={score} live={date===todayET()}/></td>
          <td style={{...td,fontSize:12}}>{score?.missed?'No login':score ?
            <>{score.signIn} sign-in {score.checks && <>+ {pts(score.punctuality)} schedule{score.checks.missing?' (provisional)':''} </>}+ {pts(score.login)} time + {pts(score.activity)} active{score.deduction>0 && <span style={{color:'#fcd34d'}}> − {pts(score.deduction)} idle</span>}{score.bonus>0 && <span style={{color:"#6ee7b7"}}> + {pts(score.bonus)} overtime</span>}
              {score.checks?.capped && <div style={small}>Schedule deduction capped at 5 points</div>}
              <IdleBreakdown score={score}/></> : excused?'Excused':'—'}</td>
          <td style={td}>{(flexible || !off) && row?.logged!=null && <div><b>{pct(percentage(Math.min(row.logged,targetSeconds),targetSeconds))}</b> of 8h</div>}{row?.logged != null && row.idle == null ? '≈ ' : ''}{duration(row?.logged)}</td>
          <td style={td}><b style={{color:'#6ee7b7'}}>{pct(activityShares(row?.active,row?.idle).activePct)}</b><div>{duration(row?.active)}</div></td>
          <td style={{ ...td, color:'#fcd34d' }}><div><b>{pct(activityShares(row?.active,row?.idle).idlePct)}</b></div>{row && row.idle==null ? 'Not tracked' : minutes(row?.idle)}</td>
          <td style={td}>{row?.timeouts ?? '—'}</td>
        </tr>
        {audit===date && <tr><td colSpan={11} style={{ ...td, textAlign:'left',whiteSpace:'normal' }}><DayAudit member={person.id} date={date} row={row} score={score}/></td></tr>}
      </tbody>)}
    </table></div>
  </div>;
}

export function IndividualReport({members,workRows,selected,onSelect,today,from,to,stale}) {
  const [openDate,setDate]=useState(null);
  const person=members.find(m=>m.id===selected);
  const work=workRows.find(w=>w.id===selected);
  const lines=person ? dailyLines(person,work,today) : [];
  const headers=lines.length ? Object.keys(lines[0].line) : [];
  function download() {
    saveAttendance('Attendance-'+person.name.replace(/[^a-z0-9_-]+/gi,'-')+'-'+(from||person.start)+'-to-'+to,individualCsv(person.name,lines));
  }
  return <section aria-label="Attendance reports" style={{marginBottom:18,paddingBottom:14,borderBottom:'1px solid #3b536e'}}>
    <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}}>
      <label style={{fontSize:16,fontWeight:700}}>Attendance report{' '}
        <select aria-label="Team member for daily report" style={{...button,colorScheme:'dark'}} value={person?.id||''}
          onChange={e=>{setDate(null);onSelect(e.target.value)}}>
          <option value="">All team members</option>
          {members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      {lines.length>0 && <button type="button" style={button} onClick={download}>Download CSV</button>}
    </div>
    {!person ? <AttendanceComparison members={members} workRows={workRows} today={today} from={from} to={to} onSelect={onSelect} button={button} stale={stale}/> : <>
      <button type="button" style={{...button,marginTop:8}} onClick={()=>{setDate(null);onSelect('')}}>Back to team</button>
      <div style={{margin:'9px 0'}}>{person.name} · {from||person.start} to {to} ET · {person.attended} of {person.expected} scheduled days attended · {person.score.missed} missed · Attendance {person.score.points??'—'}{work ? ' · Work grade '+(work.overall??'—') : ''}</div>
      {work && <div style={{fontSize:13,marginBottom:6}}>{gradeWhy(work,person)}</div>}
      <div style={{...small,fontSize:12,marginBottom:8}}>Select a row for recorded times and calculations. Scroll right for all columns. Durations use hours, minutes and seconds. Grades use available evidence. Today and unverified times are provisional. Daily personal grades exclude management adjustments.</div>
      {!work?.complete && <div style={{color:'#fcd34d'}}>Work data is incomplete. Attendance is shown separately.</div>}
      {!lines.length ? 'No dates in this period after tracking began.' :
        <WideTable label="Daily attendance and performance" maxHeight={455} style={{border:'1px solid #324154',borderRadius:6}}>
          <table style={table} aria-label="Daily attendance and performance">
            <thead style={{position:'sticky',top:0,zIndex:2,background:'#203650'}}><tr>
              {headers.map((h,i)=><th key={h} style={{...th,...(!i?{position:'sticky',left:0,background:'#203650'}:{})}}>{h}</th>)}
            </tr></thead>
            {lines.map(({day,line})=>{
              const expanded=openDate===day.date;
              const toggle=()=>setDate(expanded?null:day.date);
              return <tbody key={day.date}>
                <tr style={{cursor:'pointer',background:expanded?'#1b3751':undefined}} onClick={toggle}>
                  {headers.map((h,i)=><td key={h} style={{...td,...(!i?{position:'sticky',left:0,background:'#16283e'}:{}),
                    ...(h==='Work calculation'?{whiteSpace:'normal',minWidth:280,textAlign:'left'}:{})}}>
                    {!i ? <button type="button" aria-expanded={expanded} style={{color:'#93c5fd',fontWeight:700}}>{expanded?'−':'+'} {day.date}</button> : line[h]??'—'}
                  </td>)}
                </tr>
                {expanded && <tr><td colSpan={headers.length} style={{...td,textAlign:'left',whiteSpace:'normal'}}>
                  <div style={{position:'sticky',left:12,maxWidth:'min(720px,74vw)'}}>
                    <strong>{day.date} · {line.Status}</strong>
                    <DayAudit member={person.id} date={day.date} row={day.row} score={day.score}/>
                    {line['Work calculation'] && <p>Work points · {line['Work calculation']}</p>}
                    <p>Personal grade weights · {day.date>=qualityStart && workRows?.some(r=>r.id===person.id && r.quality) ? `${qualityWeights.attendance}% attendance and activity, ${qualityWeights.productivity}% productivity and ${qualityWeights.quality}% quality` : '35% attendance and activity, 30% productivity, 10% timeliness and 5% quality & accuracy'}. Missing categories are excluded.</p>
                  </div>
                </td></tr>}
              </tbody>;
            })}
          </table>
        </WideTable>}
    </>}
  </section>;
}

export default function SupervisorTime({ snapshot, onOpenLink }) {
  const [period,setPeriod] = useState('today');
  const [open,setOpen] = useState(null);
  const [retry,setRetry] = useState(0);
  const custom = typeof period === 'object';
  const today = todayET();
  const [from,to] = periodRange(period,today);
  const live = to===today;
  const single=!!to && from===to;
  const result = useReport(to?'report=1&from='+(from||'2000-01-01')+'&to='+to:'report=1',live ? LIVE : null,retry,1);
  const work = useReport('work=1',SLOW,retry,3);
  const [selected,setSelected]=useState('');
  const [newGrade,setNewGrade] = useState(false); // the new grade, 0 to 10, is what people see now: the older one is folded away
  const report = result?.members;
  // A manager sees only their own reports. The days somebody in the company was tracked come from the server, so both see the same grade.
  const coverage = new Set([...trackedDates(report || []),...(work?.tracked || [])]);
  const members = (to && report || []).map(p => memberTime(p,period,today,coverage));
  return <section aria-label="Supervisor attendance" style={{ color:'#e7effb', background:'#101c2c', border:'1px solid #36475f', padding:16, borderRadius:9 }}>
    <div style={{ display:'flex', alignItems:'baseline', flexWrap:'wrap', gap:10 }}>
      <h3 style={{ fontSize:18, fontWeight:750 }}>Attendance &amp; idle time</h3>
      <span style={{ color:'#bccee4', fontSize:13 }}>{!to ? 'Choose a valid date range' : from ? (from===to ? label(to) : label(from)+' – '+label(to)) : 'All available records through '+label(to)} · Eastern time</span>
      <button type="button" style={{ ...button, marginLeft:'auto' }} onClick={() => setRetry(x=>x+1)}>Refresh</button>
    </div>
    <div style={{ display:'flex', flexWrap:'wrap', gap:6, margin:'12px 0' }} aria-label="Reporting period">
      <button type="button" style={button} onClick={()=>setPeriod({from:shift(today,-1),to:today})}>Yesterday + today</button>
      {[['week','This week'],['last-week','Last week'],['month','This month'],['last-month','Last month'],...periods].map(([key,title]) => <button key={key} type="button" aria-pressed={key===period}
        style={key===period ? {...button, color:'#201200',background:'#fbbf24',borderColor:'#fbbf24'} : button}
        onClick={() => setPeriod(key)}>{title}</button>)}
      <button type="button" aria-pressed={custom} style={custom ? {...button,color:'#201200',background:'#fbbf24'} : button}
        onClick={()=>!custom && setPeriod({from:from || periodRange('30',today)[0],to})}>Custom dates</button>
    </div>
    {custom && <div style={{display:'flex',gap:14,alignItems:'center',flexWrap:'wrap',marginBottom:12,fontSize:14}}>
      {['from','to'].map(key=><label key={key}>{key==='from'?'From':'Through'}{' '}
        <input type="date" aria-label={key==='from'?'From date':'Through date'} min="2000-01-01" max={today} value={period[key]}
          style={{colorScheme:'dark',border:'1px solid #64748b',padding:'6px 9px',borderRadius:4}}
          onChange={e=>setPeriod({...period,[key]:e.target.value})}/></label>)}
      <span style={{color:'#dbeafe'}}>Both dates included · Eastern time</span>
    </div>}
    {!to ? <p role="alert" style={{color:'#fcd34d'}}>Choose both dates in order, through today or earlier.</p> : <>
    <p style={{ fontSize:13, marginBottom:6, color:live?'#6ee7b7':'#fcd34d' }}>
      {live ? 'Includes ongoing idle time · Refreshes every '+LIVE/1000+' seconds' : 'Completed days only · Select Today to see current idle totals'}
      {result?.at && ' · Updated ' + result.at.toLocaleTimeString('en-US',{timeZone:'America/New_York'}) + ' ET'}
    </p>
    <p style={{ fontSize:13, marginBottom:10 }}>Weeks run Monday through Sunday. Current periods run through today. Last activity is the latest recorded sign-in or input in Hub or Warehouse. Automatic logout can be 45 minutes later. Meeting credit and idle allowances affect active hours only. A dash means no record is available.</p>
    {result?.behind && <Behind at={result.at}/>}
    {result?.inputReady===false && <p role="alert" style={{color:'#fcd34d'}}>Last activity is unavailable. A blank in that column does not mean someone stopped working. Login, logout and attendance reports are still available.</p>}
    {result?.timesReady===false && <p role="alert" style={{color:'#fcd34d'}}>Some login and logout times are unavailable. Refresh to retry.</p>}
    {report && <WeeklyCalendar key={to} initial={to} report={report} canEdit={result.canEditCalendar} refresh={()=>setRetry(x=>x+1)}/>}
    {members.some(p=>p.weeklyTarget===2) && <p style={{fontSize:13,marginBottom:10,color:'#bae1ff'}}>2 days/week · Any two days from Monday through Sunday count, including Sunday. Partial weeks show progress. Shortfalls count only after Sunday ends, using the whole week to check attendance even when the selected range starts midweek.</p>}
    {from==null || from<=rolloutDate ? <p style={{color:'#fcd34d',fontSize:13,marginBottom:8}}>
      Activity tracking began December 15, 2026. Earlier records show login history only. A dash means no grade is available.
    </p> : null}
    <Grades5 onOpen={onOpenLink} onShown={setNewGrade}/>
    {report && <Older on={newGrade}><WorkGrades rate={!newGrade} refresh={()=>setRetry(x=>x+1)} individualReport={(workRows,stale)=><IndividualReport key={String(from)+to} members={members} workRows={workRows} selected={selected} onSelect={setSelected} today={today} from={from} to={to} stale={stale}/>} attendanceDetail={id=><Days key={id+from+to} person={members.find(m=>m.id===id)}/>} data={work} report={report} members={members} from={from} to={to} today={today}/></Older>}
    <h4 style={{fontSize:17,fontWeight:750,marginBottom:8}}>Attendance &amp; activity</h4>
    <p style={small}>Select any number to see the days behind it. Select a day for the calculation, login sessions, meetings and idle periods.</p>
    <p style={{fontSize:13,marginBottom:8}}>The schedule is 9 AM to 5 PM Eastern. Each late start or early finish costs 1 point immediately, plus 0.5 per half hour, prorated by time. Early starts and late finishes earn up to 1 point each. The daily schedule penalty and total daily bonus are each capped at 5 points.</p>
    <details style={{fontSize:13,marginBottom:12,background:'#091421',padding:'9px 12px',lineHeight:1.65}}>
      <summary style={{cursor:'pointer',fontWeight:700,color:'#93c5fd'}}>How the activity grade works · 8-hour target</summary>
      <p>Starting December 15, 2026, earn 10 points for showing up, 10 for the 9 AM to 5 PM Eastern schedule, up to 20 for logged hours and up to 60 for active time. A confirmed no-show earns zero for the day.</p>
      <p>Each of the first 8 logged hours earns 2.5 points. Each active hour earns another 7.5 points, up to 60 points for 8 active hours. The active hours of a longer day all count, so staying longer never lowers the score.</p>
      <p><b>Idle time counts once.</b> An idle hour earns no active points. Nothing more is taken off. Time in a checked-in meeting counts as active while signed in, until you leave or the selected duration ends.</p>
      <p>For example, a 9 AM to 5 PM day with 7 active hours and 1 idle hour earns 10 + 10 + 20 + 52.5 = 92.5/100.</p>
      <p>We use the first login and final logout across Hub and Warehouse. The start and finish are worth 5 points each. An 8:30 AM start adds 0.5. A 9:30 AM start or 4:30 PM finish costs 1.5 points each. Both together leave 7 of the 10 schedule points. The finish stays pending until 5 PM. After that, an open session earns credit through the latest refresh. An automatic timeout uses the recorded logout time. If a login is recorded but the times cannot be verified, the 10 schedule points are provisional.</p>
      <p>After 8 logged hours, each additional active hour earns 2.5 bonus points, up to 5. Breaks while logged out and overlapping sessions do not add time. Schedule and overtime bonuses together add at most 5 points. The highest attendance score is 105. A starts at 90, B at 80, C at 70 and D at 60. Below 60 is F.</p>
      <p>Daily scores have a minimum of zero. The activity score averages daily scores before rounding. Partial days show points earned toward the full eight-hour target without assigning a letter grade. A scheduled workday without a login counts as zero from December 15, 2026, also for somebody who never signed in. For an account made after that date it counts from the day after the first login. Days nobody was tracked, vacation and scheduled days off are excluded from attendance grades. Today is provisional and shown separately when complete days exist.</p>
      {members.some(p=>p.weeklyTarget===2) && <p>On the flexible schedule, each counted day has an 8-hour target. In each calendar week, we use up to two of the highest measured daily scores in the selected range. A missing day adds a zero only when the range includes the closed Sunday, tracking covered at least two dates, the person was eligible all week and there are no unmeasured logins that week. Week progress includes earlier days in that week, even outside this range.</p>}
      <p>Attendance counts scheduled days with a login. Target hours count up to 8 hours per scheduled day. Active and idle percentages divide the measured login time, including activity on days off. Estimated login time is excluded from these two percentages. This measures Hub and Warehouse activity. Calls and offline work without a meeting check-in can appear idle.</p>
    </details>
    {!report ? <Waiting result={result} what="Attendance"/> :
      <WideTable label="Attendance and activity"><table style={table}>
        <thead style={{ background:'#1d2b3d',color:'#c5d6ec' }}><tr>
          {['Team member',...(single?['First login','Last activity','Final logout']:[]),'Activity score','Attendance','8h target','Active','Idle','Logged in','Idle logouts','Avg login / day','Longest day','Avg idle / day'].map((title,i) =>
            <th key={title} scope="col" style={{ ...th, textAlign:i?'right':'left', ...(i?{}:{...pinned,background:'#1d2b3d'}) }}>{title}</th>)}
        </tr></thead>
        {members.map(p => {
          const status = snapshot?.find(m=>m.id===p.id)?.status;
          const approx = p.estimated ? '≈ ' : '';
          return <tbody key={p.id}>
            <tr title="View daily attendance details" onClick={()=>setOpen(open===p.id?null:p.id)} style={{cursor:'pointer',background:open===p.id?'#21334b':undefined}}>
              <th scope="row" style={{ ...td, textAlign:'left', ...pinned, background:open===p.id?'#21334b':'#101d30' }}>
                <button type="button" aria-expanded={open===p.id} style={{ color:'#f8fafc', cursor:'pointer', fontWeight:700 }}
                  title="View daily attendance details">{open===p.id?'−':'+'} {p.name}</button>
                {single && p.days[0]?.excused && <div style={{...small,color:'#fcd34d'}}>{p.days[0].excused}</div>}
                <div style={{ ...small,color:status==='active'?'#6ee7b7':status==='idle'?'#fcd34d':'#b7c6d9' }}>{status==='active'?'Logged in now':status==='idle'?'Idle now':status==='signed_out'?'Logged out':'Checking status…'}</div>
              </th>
              {single && <LoginTimes row={p.days[0]?.row} score={p.days[0]?.score} live={live}/>}
              <td style={{...td,background:'#091421'}}><Grade score={p.score} live={p.score.provisional} flexible={p.weeklyTarget===2}/>
                {period!=='today' && period!=='yesterday' && <div style={small}>{p.score.count} days scored</div>}</td>
              <td style={td}>{p.weeklyTarget===2 ? <>
                <b style={{color:'#bae1ff'}}>2 days/week</b>
                {p.weekProgress && <div style={small}>Week of {label(p.weekProgress.start)} · {p.weekProgress.present}/2 {p.weekProgress.closed?'logged':'so far'}</div>}
                <div style={small}>{p.expected ? pct(p.attendancePct)+' · '+p.attended+' / '+p.expected+' counted days' : 'No scored days in range'}</div>
              </> : <><b>{pct(p.attendancePct)}</b><div style={small}>{p.expected ? p.attended+' / '+p.expected+' days' : single?p.days[0]?.excused||'Day off':'No scheduled days'}</div></>}</td>
              <td style={td}><b>{p.estimated && p.targetPct!=null?'≈ ':''}{pct(p.targetPct)}</b>
                <div style={small}>{p.target ? shortTime(p.credited)+' / '+p.target/3600+'h' : 'No target'}</div></td>
              <td style={{...td,color:'#6ee7b7'}}><b>{pct(p.activePct)}</b><div style={small}>{duration(p.active)}</div></td>
              <td style={{...td,color:'#fcd34d'}}><b>{p.measured ? pct(p.idlePct) : p.logins ? 'Not tracked' : 'No login'}</b>
                {p.measured>0 && <div style={small}>{minutes(p.idle)}</div>}
                {p.score.deduction>0 && <div style={small}>{deduction(p.score.deduction)+(p.score.count>1?' / day':'')} · earlier rules</div>}
                {period!=='today' && p.logins>0 && <div style={small}>{p.measured} of {p.logins} login days measured</div>}
              </td>
              <td style={td}>{approx}{duration(p.logged)}<div style={small}>{p.logins} login {p.logins===1?'day':'days'}{p.sundays?' incl. '+p.sundays+' on days off':''}</div></td>
              <td style={td}>{p.timeouts}</td>
              <td style={td}>{approx}{duration(p.average)}</td>
              <td style={td}>{p.longest && p.longest.idle==null?'≈ ':''}{duration(p.longest?.logged)}<div style={small}>{p.longest && label(p.longest.date)}</div></td>
              <td style={td}>{minutes(p.idleAverage)}</td>
            </tr>
            {open===p.id && <tr><td colSpan={single?14:11}><Days key={String(from)+to} person={p}/></td></tr>}
          </tbody>;
        })}
      </table></WideTable>}
    <p style={{ ...small, fontSize:12, marginTop:12 }}>Total idle includes all measured time. Idle time already reduces active hours. It is counted only once under the current rules. ≈ includes estimated login time from earlier records. A dash means time was unavailable. Login averages use days with recorded duration. Active and idle figures only cover measured days. Idle time starts after 5 minutes without movement or input. The first 5 minutes are excluded from idle time. Automatic logout occurs 45 minutes after the last activity. Earlier records retain the original 10-minute rule.</p></>}
  </section>;
}

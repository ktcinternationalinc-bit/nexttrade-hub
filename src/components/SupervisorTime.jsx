'use client';

// "Attendance & idle time" (Admin → Logins): the hours of any period against the hours each person owes, in one table. The numbers and who may see whom come from
// /api/session-activity. The owner also has the score from 0 to 10, the grades and the tools for the tasks here. Nobody else is sent a score.
import WideTable from './WideTable';
import Grades5 from './Grades5';
import WorkTools from './WorkTools';
import AttendanceTable, { at, dayLines, hm, rangeWords, tableLines } from './AttendanceTable';
import { teamHours } from './GradeRules5';
import { saveAttendance } from './AttendanceComparison';
import { attendanceCsv } from '../lib/individual-attendance';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { LIVE, SLOW, inTurn, keepReading, latestOf, refusedBy } from '../lib/steady-read';
import { todayET } from '../lib/et-time';
import { periods, periodRange, monday, shift, offDate } from '../lib/supervisor-time';

function label(date) {
  return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
}

const th = { textAlign: 'right', padding: '10px 12px', fontSize: 12, whiteSpace: 'nowrap' };
const td = { ...th, fontSize: 13, borderTop: '1px solid #303a46', fontVariantNumeric: 'tabular-nums' };
const small = { fontSize: 13, color: '#c9d2dc' };
const table = { width: '100%', borderCollapse: 'collapse' };
const box = { padding: '10px 14px', margin: '12px 0', background: '#0b0f14', border: '1px solid #303a46', borderRadius: 2 };
const button = { background: '#000', color: '#fff', border: '1px solid #5a6573', padding: '7px 11px', borderRadius: 2, fontSize: 13, fontWeight: 650, cursor: 'pointer' };
const chosen = { ...button, color: '#000', background: '#f5b800', borderColor: '#f5b800' };
const amber = { fontSize: 13, color: '#fcd34d', margin: '0 0 8px' };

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
// params null = nothing to read. A failed reading never takes the numbers off the screen, a refused one takes all of them away.
// retry = Refresh was pressed or something was saved: everything is asked again.
function useReport(params, every, retry = 0, rank = null) {
  const [result,setResult] = useState(null);
  const seen = useRef({retry,answers:new Map()}), {answers} = seen.current;
  useEffect(() => {
    if (!params) return;
    const again = seen.current.retry !== retry, pressed = Date.now();
    if (again) { seen.current.retry = retry; for (const key of answers.keys()) if (key !== params) answers.delete(key); }
    const put = value => { answers.delete(params); answers.set(params,value); if (answers.size > 12) answers.delete(answers.keys().next().value); setResult(value); };
    let newer = again;
    const read = () => reportData(params + (newer ? '&newer=' + (Date.now()-pressed) : ''));
    return keepReading({ every, at: again ? 0 : +(answers.get(params)?.at ?? 0),
      read: gone => rank == null ? read() : inTurn(read,{rank,gone}),
      onData: (data,at) => { newer = false; put({ ...data, params, at:new Date(at) }); },
      onFail: (error,fails) => { const before = answers.get(params); if (refusedBy(error)) answers.clear(); put(latestOf(before,params,error,fails)); } });
  }, [params,every,retry,rank]); // eslint-disable-line react-hooks/exhaustive-deps
  return result?.params === params ? result : answers.get(params) ?? null;
}
// One small line instead of a red fault, as long as there are numbers to look at.
const Behind = ({at,what='numbers'}) => <p role="status" style={amber}>These {what} are from {clock(at)}. A newer reading did not come through. The Hub tries again by itself.</p>;
const Waiting = ({result,what}) => result?.refused ? <p role="alert">{what} can only be read by a supervisor. Sign in again or ask for access.</p> :
  !result?.failed ? <p role="status">Loading {what.toLowerCase()}…</p> :
  result.fails < 3 ? <p role="status">Loading {what.toLowerCase()} takes longer than usual. The Hub keeps trying by itself.</p> :
  <p role="alert" style={{color:'#fcd34d'}}>{what} could not be read just now. Nothing is lost. The Hub tries again every minute.</p>;

// Behind one day of one person: every idle time, sign-in and meeting check-in.
function DayAudit({ member, date }) {
  const result = useReport('sessions=1&combined=1&from=' + date + '&to=' + date, date===todayET() ? LIVE : null);
  const rows = result?.failed ? false : result?.sessions.filter(s=>s.user_id===member) ?? null;
  if (rows === null) return 'Loading the sign-ins…';
  if (!rows) return result.refused ? 'The sign-ins of this day can only be read by a supervisor.' : 'The sign-ins of this day could not be read yet. The Hub tries again by itself.';
  const idle = result.combined?.find(item=>item.user_id===member)?.idle_periods, met = result.meetings?.filter(m=>m.user_id===member) ?? [], time = stamp => at(Date.parse(stamp),date);
  return <>
    {result.behind && <Behind at={result.at} what="sign-ins"/>}
    <b>Idle times</b>
    {!idle ? <div>Not recorded.</div> : !idle.length ? <div>None.</div> :
      idle.map((p,i)=><div key={i} style={{color:'#fcd34d'}}>{time(p.idle_at)} · {hm(p.seconds)} · {p.outcome==='ongoing' ? 'still idle' : p.outcome==='day_end' ? 'until the end of the day' : (p.outcome==='returned' ? 'back at ' : 'signed out at ')+time(p.end_at)}</div>)}
    <b>Meetings and visits checked in</b>
    {met.length ? met.map((m,i)=><div key={i}>{time(m.checked_at)} to {time(m.ends_at)}</div>) : <div>None.</div>}
    <b>Sign-ins</b>
    <div style={small}>One device can be signed out while another one stays open. Only the last one ends the day.</div>
    {!rows.length && <div>None recorded for this day. Sign-ins before December 15, 2026 are under Sessions.</div>}
    {rows.map((s,i) => <div key={i}><b>{s.source === 'warehouse' ? 'Warehouse' : 'Hub'}</b> · from {time(s.login_at)}{s.logout_at ? ' to ' + time(s.logout_at) + (s.logout_reason === 'auto_timeout' ? ', signed out by the Hub after 45 minutes without a movement' : '') : ' · still open'}</div>)}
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
  return <details style={box}>
    <summary style={{cursor:'pointer',fontWeight:700}}>Weekly days off &amp; vacation</summary>
    <p style={{fontSize:13}}>Each person works six days per week. Sunday is the default day off. Changes apply only to the week shown. Vacation takes the day out of the hours the person owes.</p>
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

export default function SupervisorTime({ snapshot, onOpenLink }) {
  const [period,setPeriod] = useState('today');
  const [retry,setRetry] = useState(0);
  const custom = typeof period === 'object';
  const today = todayET();
  const [from,to] = periodRange(period,today);
  const live = to===today;
  const result = useReport(to ? 'report=1&from='+(from||'2000-01-01')+'&to='+to : null,live ? LIVE : null,retry,1);
  const report = result?.members, again = () => setRetry(x=>x+1);
  const work = useReport(result?.canEditCalendar ? 'work=1' : null,SLOW,retry,3);
  const save = (what,lines) => saveAttendance('Attendance-'+what+'-'+(from||'all')+'-to-'+to,attendanceCsv(lines));
  // Only today: the numbers so far. A longer period counts the days that are over, today stands apart.
  const words = !to ? 'Choose a valid date range' : !from ? 'Since '+label(result?.from||'2026-12-14') : from===to ? (live ? 'Today so far, ' : '')+rangeWords(to,to) : rangeWords(from,live ? shift(to,-1) : to)+(live ? ', today is shown apart' : '');
  return <section aria-label="Supervisor attendance" style={{ color:'#fff', background:'#000', border:'1px solid #303a46', padding:16, borderRadius:2 }}>
    <div style={{ display:'flex', alignItems:'center', flexWrap:'wrap', gap:10 }}>
      <h3 style={{ fontSize:20, fontWeight:750, margin:0 }}>Attendance</h3>
      {result?.at && <span style={small}>Updated {clock(result.at)}</span>}
      <button type="button" style={{ ...button, marginLeft:'auto' }} onClick={again}>Refresh</button>
    </div>
    <div style={{ display:'flex', flexWrap:'wrap', gap:6, margin:'12px 0' }} aria-label="Reporting period">
      <button type="button" style={button} onClick={()=>setPeriod({from:shift(today,-1),to:today})}>Yesterday + today</button>
      {[['week','This week'],['last-week','Last week'],['month','This month'],['last-month','Last month'],...periods].map(([key,title]) => <button key={key} type="button" aria-pressed={key===period}
        style={key===period ? chosen : button} onClick={() => setPeriod(key)}>{title}</button>)}
      <button type="button" aria-pressed={custom} style={custom ? chosen : button}
        onClick={()=>!custom && setPeriod({from:from || periodRange('30',today)[0],to})}>Custom dates</button>
    </div>
    {custom && <div style={{display:'flex',gap:14,alignItems:'center',flexWrap:'wrap',marginBottom:12,fontSize:14}}>
      {['from','to'].map(key=><label key={key}>{key==='from'?'From':'Through'}{' '}
        <input type="date" aria-label={key==='from'?'From date':'Through date'} min="2000-01-01" max={today} value={period[key]}
          style={{colorScheme:'dark',border:'1px solid #5a6573',background:'#000',color:'#fff',padding:'6px 9px',borderRadius:2}}
          onChange={e=>setPeriod({...period,[key]:e.target.value})}/></label>)}
      <span style={small}>Both dates included</span>
    </div>}
    {!to ? <p role="alert" style={{color:'#fcd34d'}}>Choose both dates in order, through today or earlier.</p> : <>
    <p style={{...small,margin:'0 0 10px'}}>{words} · {teamHours} · every percent is of the hours the person owes · white line = the goal for active hours</p>
    {result?.behind && <Behind at={result.at}/>}
    {result?.inputReady===false && <p role="alert" style={amber}>The time of the last movement could not be read. The hours are right.</p>}
    {result?.blank?.length>0 && <p style={amber}>The Hub recorded nobody at all on {result.blank.map(label).join(', ')}. {result.blank.length===1 ? 'It counts' : 'They count'} for nobody{result.owner ? ', until you say in the grades below that it was a workday' : ''}.</p>}
    {(!from || from<'2026-12-14') && <p style={amber}>The hours are judged since December 14, 2026. For earlier days the Hub only knows the sign-ins.</p>}
    {!report ? <Waiting result={result} what="Attendance"/> : <>
      <AttendanceTable key={String(from)+to} data={result} snapshot={snapshot} audit={(member,date)=><DayAudit member={member} date={date}/>}/>
      <div style={{display:'flex',flexWrap:'wrap',gap:8,margin:'12px 0'}}>
        <button type="button" style={button} onClick={()=>save('people',tableLines(result))}>Save the table (CSV)</button>
        <button type="button" style={button} disabled={!report.some(p=>p.days.length)} onClick={()=>save('days',dayLines(result))}>Save every day (CSV)</button>
      </div>
      <details style={box}><summary style={{cursor:'pointer',fontWeight:700}}>How the hours are counted</summary>
        <div style={{...small,lineHeight:1.65,paddingTop:8}}>
          <p>A workday owes 8 hours signed in, 6 of them active. Whoever has the rule of 7 days a month owes 5 hours on each of them, 3 hours 45 minutes active. The percent is always of these hours, so somebody who comes for one hour and works all of it has 13%, not 100%. Hours above 8 count too, so it can be more than 100%.</p>
          <p>Active means a movement or an entry in the Hub or the Warehouse. After 5 minutes without one the time is idle, after 45 more the Hub signs the person out. The waiting between the last movement of a day and this sign-out is no time at work. Meetings and customer visits that were checked in or entered on their day count as active, also outside the sign-in.</p>
          <p>Two devices at the same time count once. Late means not there 5 minutes after the start of the normal hours, unless the same hours were worked before it. A day belongs to the date in New York: midnight there is early morning in Egypt.</p>
          <p>Days off and vacation owe nothing. Work on them stands on top. Today counts when it is over.</p>
        </div></details>
      <WeeklyCalendar key={to} initial={to} report={report} canEdit={result.canEditCalendar} refresh={again}/>
    </>}
    </>}
    {!result?.refused && <Grades5 onOpen={onOpenLink}/>}
    {work && result?.canEditCalendar && <WorkTools data={work} members={(report||[]).map(({id,name})=>({id,name}))} today={today} refresh={again}/>}
  </section>;
}

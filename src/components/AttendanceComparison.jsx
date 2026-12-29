'use client';

import { useState } from 'react';
import WideTable from './WideTable';
import { comparison, comparisonLines, teamDays } from '../lib/attendance-comparison';
import { attendanceCsv } from '../lib/individual-attendance';

const dash = '—';
const pct = n => n == null ? dash : n + '%';
const hours = n => n == null ? dash : Math.floor(n/3600)+'h '+String(Math.floor(n/60)%60).padStart(2,'0')+'m';
const small = {fontSize:12, color:'#bdcde0', lineHeight:1.6};
const action = {color:'#bae1ff',cursor:'pointer',fontWeight:700};
const cell = {borderBottom:'1px solid #31465e',padding:'9px 12px',textAlign:'right',whiteSpace:'nowrap'};
const pin = {...cell, position:'sticky',left:0,textAlign:'left',background:'#172c43'};
const pageSize = 80;

export function saveAttendance(filename, csv) {
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;
  link.download=filename+'.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

const summaryHeaders = ['Team member','Attended','Missed','Logged in','Active','Idle','Active %','Activity score','Combined grade','Work steps','Idle logouts','Measured days'];
const dayHeaders = ['Team member','Date ET','Status','First login ET','Last activity ET','Final logout ET','Logout type','Logged','Active','Idle','Active %','Attendance /100','Personal grade','Coverage %','Work steps','Idle logouts','Time tracking'];

export default function AttendanceComparison({members,workRows,today,from,to,onSelect,button,stale}) {
  const [daily,setDaily] = useState(false);
  const [page,setPage] = useState(0);
  const [sort,setSort] = useState('name');
  const {rows,total} = comparison(members,workRows);
  if (!rows.length) return <p>No team members available.</p>;
  const start = from || members.map(m=>m.start).sort()[0];
  const dates = start+'-to-'+to;
  rows.sort((a,b) => (sort==='name' ? 0 : (b[sort]??-1)-(a[sort]??-1)) || a.name.localeCompare(b.name));
  const days = daily ? teamDays(members,workRows,today) : [];
  const offset = Math.min(page,Math.max(0,Math.ceil(days.length/pageSize)-1))*pageSize;
  const headers = daily ? dayHeaders : summaryHeaders;
  const summary = [...rows,total];
  function exportDays() {
    const all = daily ? days : teamDays(members,workRows,today);
    saveAttendance('Team-daily-'+dates,attendanceCsv(all.map(r=>r.line)));
  }
  function person(id,name) {
    return <button type="button" style={action} onClick={()=>onSelect(id)}>{name}</button>;
  }
  return <div style={{marginTop:12,fontSize:13,fontVariantNumeric:'tabular-nums'}}>
    <div style={{display:'flex',alignItems:'center',flexWrap:'wrap',gap:8}}>
      {['Compare team','Daily log'].map((title,i)=><button type="button" key={title} aria-pressed={daily===!!i}
        style={daily===!!i?{...button,background:'#bae1ff',color:'#102033'}:button}
        onClick={()=>{setDaily(!!i);setPage(0)}}>{title}</button>)}
      {!daily && <label>Sort by{' '}<select style={{...button,colorScheme:'dark'}} value={sort} onChange={e=>setSort(e.target.value)}>
        <option value="name">Name</option><option value="logged">Logged hours</option><option value="active">Active hours</option>
        <option value="activity">Activity score</option><option value="combined">Combined grade</option>
      </select></label>}
      <button type="button" style={{...button,marginLeft:'auto'}} onClick={()=>saveAttendance('Team-summary-'+dates,attendanceCsv(comparisonLines(summary,start,to)))}>Summary CSV</button>
      <button type="button" style={button} disabled={!members.some(m=>m.days.length)} onClick={exportDays}>Daily CSV</button>
    </div>
    <p style={{...small,margin:'8px 0'}}>Select a name for the individual report. {daily ?
      'Times are Eastern. Durations use hours, minutes and seconds. The daily CSV includes every page and all score details.' :
      'Team hours and days are totals. Scores average the available member scores. Active % uses measured time. * Provisional.'}</p>
    {stale && <p role="alert">Work grades use the last available update.</p>}
    {rows.some(r=>r.steps==null) && <p style={{color:'#fcd34d'}}>Work data is incomplete. Team steps include only members with complete records.</p>}
    {total.measured<total.logins && <p style={{color:'#fcd34d'}}>Active and idle hours cover {total.measured} of {total.logins} login days. ≈ includes estimated login time.</p>}
    <WideTable label={daily?'Team daily attendance':'Team period comparison'} maxHeight={440} style={{borderRadius:6,border:'1px solid #31465e'}}>
      <table aria-label={daily?'Team daily attendance':'Team period comparison'} style={{width:'100%',borderCollapse:'separate',borderSpacing:0}}>
        <thead style={{position:'sticky',top:0,zIndex:2,background:'#203650'}}><tr>
          {headers.map((title,i)=><th scope="col" style={i?cell:pin} key={title}>{title}</th>)}
        </tr></thead>
        <tbody>
          {daily ? days.slice(offset,offset+pageSize).map(({id,day,line})=>
            <tr key={id+day.date}>
              <th scope="row" style={pin}>{person(id,line['Team member'])}</th>
              {headers.slice(1).map(h=><td style={cell} key={h}>{line[h]??dash}</td>)}
            </tr>) : summary.map(r=>
            <tr key={r.id||'total'} style={r.id?{}:{background:'#203650',fontWeight:750}}>
              <th scope="row" style={pin}>{r.id?person(r.id,r.name):'Team · '+rows.length}</th>
              <td style={cell}>{r.attended} / {r.expected}<div style={small}>{pct(r.attendancePct)}</div></td>
              <td style={cell}>{r.missed}</td>
              <td style={cell}>{r.timed>r.measured?'≈ ':''}{hours(r.logged)}</td>
              <td style={{...cell,color:'#6ee7b7'}}>{hours(r.active)}</td>
              <td style={{...cell,color:'#fcd34d'}}>{hours(r.idle)}</td>
              <td style={cell}>{pct(r.activePct)}</td>
              <td style={cell}>{r.activity??dash}{r.provisional && r.activity!=null?'*':''}</td>
              <td style={cell}>{r.combined??dash}{r.provisional && r.combined!=null?'*':''}
                {r.coverage!=null && <div style={small}>{pct(r.coverage)} coverage</div>}</td>
              <td style={cell}>{r.steps??dash}</td><td style={cell}>{r.timeouts??dash}</td>
              <td style={cell}>{r.measured} / {r.logins}</td>
            </tr>)}
        </tbody>
      </table>
    </WideTable>
    {daily && !days.length && <p>No dates in this period after tracking began.</p>}
    {daily && days.length>pageSize && <div style={{marginTop:8}}>
      <button type="button" style={button} disabled={!offset} onClick={()=>setPage(offset/pageSize-1)}>Previous</button>
      {' '}{offset+1}–{Math.min(offset+pageSize,days.length)} of {days.length}{' '}
      <button type="button" style={button} disabled={offset+pageSize>=days.length} onClick={()=>setPage(offset/pageSize+1)}>Next</button>
    </div>}
  </div>;
}

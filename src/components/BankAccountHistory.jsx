'use client';

import { useState, useRef } from 'react';
import { bankSessionHeaders } from '../lib/bank-visibility-client';

const words = {
  manual:'Manual import only', scheduled:'Scheduled', checking:'Checking…',
  preparing:'Plaid is preparing older entries', verified:'Available entries verified',
  available_only:'Earlier activity unconfirmed', reconnect:'Bank sign-in required',
  check_card:'Check account assignment', unconfirmed:'Waiting for Plaid confirmation',
};
const button = { padding:'6px 10px',borderRadius:4,border:'1px solid currentColor',fontSize:12,fontWeight:650 };
const cell = { padding:'8px 10px',textAlign:'left',whiteSpace:'nowrap',borderBottom:'1px solid #8594aa44',fontVariantNumeric:'tabular-nums' };
const fmt = date => date ? new Date(date).toLocaleString('en-US',{timeZone:'America/New_York',dateStyle:'short',timeStyle:'short'}) : '—';

function result(row) {
  if(row.state==='review') {
    const remaining=row.held-row.crossHeld;
    return [row.crossHeld>0 && (row.crossHeld+' possible matches in another company'),remaining>0 && (remaining+' entries to review')].filter(Boolean).join(' · ');
  }
  if (row.posted===0 && row.provider==='HISTORICAL_UPDATE_COMPLETE') return 'Plaid returned no posted transactions';
  return words[row.state] || 'Retry scheduled';
}
function Accounts({ rows, manual, companyName }) {
  if (!rows.length) return null;
  const cols=['Company','Account','First in Hub','Latest in Hub','In Hub'];
  if (!manual) cols.push('First from Plaid','From Plaid','Already saved','Added','Last check (ET)','Result');
  return <div style={{overflowX:'auto',marginTop:12}}>
    <table style={{width:'100%',borderCollapse:'collapse',fontSize:12}}>
      <caption style={{textAlign:'left',fontWeight:700,padding:'5px 0'}}>{manual?'Manual imports':'Connected through Plaid'} ({rows.length})</caption>
      <thead><tr>{cols.map(c=><th style={cell} key={c}>{c}</th>)}</tr></thead>
      <tbody>{rows.map((r,i)=>{
        const cells=[companyName(r.company),r.bank+' ••'+r.mask+' · '+r.subtype,r.hubFirst||'No entries',r.hubLast||'—',r.hubCount];
        if (!manual) cells.push(r.oldest||'—',r.posted??'—',r.matched??'—',r.added??'—',fmt(r.checked),result(r));
        return <tr key={i}>{cells.map((text,j)=><td style={{...cell,fontWeight:j===2||j===10?700:400}} key={j}>{text}</td>)}</tr>;
      })}</tbody>
    </table>
    {manual && <p style={{marginTop:7}}>These accounts have no active Plaid link. Their dates come from transactions already saved in the Hub.</p>}
  </div>;
}
export default function BankAccountHistory({supabase,companyName,syncing,onSync}) {
  const [list,setList]=useState(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const inflight=useRef(false);
  async function read(run) {
    if (inflight.current) return;
    inflight.current=true;
    setBusy(true);setError('');
    try {
      const response=await fetch('/api/plaid/bank-history',{method:run?'POST':'GET',headers:await bankSessionHeaders(supabase,true),cache:'no-store'});
      if (!response.ok) throw new Error();
      const data=await response.json();
      if (!Array.isArray(data.accounts)) throw new Error();
      setList(data.accounts.sort((a,b)=>String(companyName(a.company)).localeCompare(String(companyName(b.company)))));
      if (run) await onSync();
    } catch {
      setError('Could not refresh bank history. Use Refresh dates to check progress before retrying.');
    } finally {inflight.current=false;setBusy(false);}
  }
  return <details style={{marginTop:12,fontSize:13}} onToggle={e=>{if(e.currentTarget.open)read(false);}}>
    <summary style={{cursor:'pointer',fontWeight:750}}>Bank account history · All available dates</summary>
    <p style={{margin:'8px 0'}}>Checking and savings accounts across all companies. Dates reflect posted activity. Imports include all available dates and skip entries already saved.</p>
    <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
      <button style={{...button,background:'#1557bc',color:'#fff'}} type="button" disabled={busy||syncing} onClick={()=>read(true)}>Check all bank account history</button>
      <button style={button} type="button" disabled={busy} onClick={()=>read(false)}>Refresh dates</button>
      {busy && <span role="status">Checking bank history…</span>}
      {error && <span role="alert">{error}</span>}
    </div>
    {list && <><Accounts rows={list.filter(r=>r.state!=='manual')} companyName={companyName}/>
      <Accounts rows={list.filter(r=>r.state==='manual')} manual companyName={companyName}/></>}
  </details>;
}

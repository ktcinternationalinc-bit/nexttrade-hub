'use client';

// "My tasks" (My day → My work → My tasks): one employee's own page. What is open, what waits for my yes, my report cards and, when the owner allows it, my Quality list.
// It reads /api/my-work, which only ever answers about the person who is signed in.
import { useEffect, useRef, useState } from 'react';
import { inTurn, keepReading } from '../lib/steady-read';
import { dueShown, qualityPeriod, qualityStart, qualityWeights } from '../lib/work-quality';
import { monday, shift } from '../lib/supervisor-time';
import { qualityWithout } from '../lib/work-grades';
import QualityGrade, { QualityRules } from './QualityGrade';
import ReportCard, { cardButton } from './ReportCard';
import Grades5 from './Grades5';

const C={text:'#fff',sub:'#c9d2dc',line:'#303a46',gold:'#f5b800',red:'#ff5d5d',amber:'#ffb020',green:'#3ddc97'};
const box={background:'#0b0f14',border:'1px solid '+C.line,padding:'16px 18px',marginBottom:16,borderRadius:2};
const button={background:'#000',color:C.text,border:'1px solid #5a6573',borderRadius:2,padding:'9px 13px',minHeight:38,fontSize:14,fontWeight:650,cursor:'pointer'};
const primary={...button,background:C.gold,color:'#000',border:'1px solid '+C.gold};
const field={background:'#000',color:C.text,border:'1px solid #5a6573',borderRadius:2,padding:'9px 10px',fontSize:14,minWidth:0};
const title={fontSize:18,fontWeight:750,margin:'0 0 4px',color:C.text};
const block=color=>({display:'inline-block',background:color,color:'#000',fontSize:12,fontWeight:750,padding:'4px 8px',borderRadius:2,whiteSpace:'nowrap'});
const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const day=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'});
const records={tkt:'the ticket',order:'the order',wire:'the wire',bills:'the bills'};
const isDay=v=>/^\d{4}-\d\d-\d\d$/.test(v);

export async function myWork(body) {
  const {supabase}=await import('../lib/supabase');
  const {data}=await supabase.auth.getSession();
  if(!data?.session?.access_token) throw Error('Sign in again.');
  const res=await fetch('/api/my-work',{method:body?'POST':'GET',cache:'no-store',headers:{Authorization:'Bearer '+data.session.access_token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const result=await res.json().catch(()=>({}));
  if(!res.ok) throw Object.assign(Error(result.error||'This could not be confirmed. Try again.'),{status:res.status});
  return result;
}

function Task({i,today,onOpen,onSave}) {
  const [note,setNote]=useState('');
  const [state,setState]=useState('');
  const waiting=i.state==='done', back=i.state==='refused', dueToday=!i.late && new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(i.by-1)===today;
  async function press(undo) {
    setState('busy');
    try { await onSave({action:'done',task:i.task,day:i.label,note,version:i.version||0,undo}); } catch(e) { setState(e.message); }
  }
  return <li style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,200px),1fr))',gap:'8px 16px',alignItems:'center',borderTop:'1px solid '+C.line,padding:'12px 0'}}>
    <div><b style={{color:C.text}}>{isDay(i.label)?day(i.label):i.label}</b><div style={{color:C.sub}}>{i.name}</div></div>
    <div><span style={block(waiting?C.green:i.late?C.red:dueToday?C.amber:'#9aa6b4')}>{waiting?'Done, waiting for a yes':i.late?'Late':dueToday?'Due today':'Open'}</span>
      <div style={{color:C.sub,marginTop:4}}>{isDay(i.label)?'By the end of '+day(i.label):(i.late?'Was due ':'Due ')+clock.format(dueShown(i.by))}{back?' · Sent back: press Done again when it is finished':''}</div></div>
    <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
      {i.done==='pressed' && !waiting && <><input aria-label={'Note for '+i.name} placeholder="Note (optional)" maxLength={500} value={note} style={{...field,flex:'1 1 120px'}} onChange={e=>setNote(e.target.value)}/>
        <button type="button" disabled={state==='busy'} style={primary} onClick={()=>press(false)}>Done</button></>}
      {waiting && <button type="button" disabled={state==='busy'} style={button} onClick={()=>press(true)}>Take it back</button>}
      {i.url && <button type="button" style={button} onClick={()=>onOpen(i.url)}>Open {records[i.url.slice(2).split('=')[0]]??'it'}</button>}
      {state && state!=='busy' && <div role="alert" style={{color:C.red,flexBasis:'100%'}}>{state}</div>}
    </div>
  </li>;
}
function Confirming({w,onSave}) {
  const [note,setNote]=useState('');
  const [state,setState]=useState('');
  async function answer(yes) {
    setState('busy');
    try { await onSave({action:'confirm',task:w.task,day:w.day,yes,note,version:w.version}); } catch(e) { setState(e.message); }
  }
  return <li style={{display:'flex',flexWrap:'wrap',gap:'8px 14px',alignItems:'center',borderTop:'1px solid '+C.line,padding:'12px 0'}}>
    <div style={{flex:'1 1 220px'}}><b style={{color:C.text}}>{w.name}</b><div style={{color:C.sub}}>{day(w.day)}{w.note?' · “'+w.note+'”':''}</div></div>
    <input aria-label={'Note about '+w.name} placeholder="What is missing (needed for No)" maxLength={500} value={note} style={{...field,flex:'1 1 200px'}} onChange={e=>setNote(e.target.value)}/>
    <button type="button" disabled={state==='busy'} style={primary} onClick={()=>answer(true)}>Yes, it is done</button><button type="button" disabled={state==='busy'} style={button} onClick={()=>answer(false)}>No</button>
    {state && state!=='busy' && <div role="alert" style={{color:C.red,flexBasis:'100%'}}>{state}</div>}
  </li>;
}
function Card({c,open,onToggle,onSave}) {
  const read=c.replies.find(r=>r.kind==='read');
  const [state,setState]=useState('');
  async function confirmRead() {
    setState('busy');
    try { await onSave({action:'reply',card:c.id,kind:'read'}); setState(''); } catch(e) { setState(e.message); }
  }
  return <li style={{borderTop:'1px solid '+C.line,padding:'12px 0'}}>
    <div style={{display:'flex',flexWrap:'wrap',gap:'8px 14px',alignItems:'center'}}>
      <b style={{color:C.text,flex:'1 1 200px'}}>{c.card.title}{c.version>1?' · corrected':''}{!c.newest?' · replaced by a newer card':''}</b>
      <span style={block(read?C.green:C.gold)}>{read?'Read':'New'}</span><button type="button" aria-expanded={open} style={read?button:primary} onClick={onToggle}>{open?'Close':'Open'}</button></div>
    {open && <div style={{marginTop:12}}><ReportCard card={c.card} note={c.note} version={c.version} disagree={{said:c.replies,...(c.newest?{send:(line,words)=>onSave({action:'reply',card:c.id,kind:'disagree',line,words})}:{})}}>
      {!read && <button type="button" disabled={state==='busy'} style={{...cardButton,background:C.gold,border:'1px solid '+C.gold}} onClick={confirmRead}>I have read this</button>}</ReportCard>
      {state && state!=='busy' && <div role="alert" style={{color:C.red}}>{state}</div>}</div>}
  </li>;
}

export default function MyTasks({onOpen=()=>{}}) {
  const [data,setData]=useState(null);
  const [error,setError]=useState('');
  const [open,setOpen]=useState(null);
  const [period,setPeriod]=useState('week');
  const [newGrade,setNewGrade]=useState(false);
  const stop=useRef(null);
  // One long reading at a time, and a failed one is tried again by itself. What is already here stays.
  const load=()=>new Promise(settled=>{
    stop.current?.();
    const halt=keepReading({read:gone=>inTurn(()=>myWork(),{gone}),onData:d=>{ setData(d); setError(''); settled(); },
      onFail:e=>{ setError([401,403].includes(e.status) ? e.message : 'The newest reading did not come through. The Hub tries again by itself.'); settled(); }});
    stop.current=()=>{ halt(); settled(); };
  });
  useEffect(()=>{ load(); return ()=>stop.current?.(); },[]);
  const save=async body=>{ await myWork(body); await load(); };
  if(!data) return <div style={{background:'#000',color:C.text,padding:18}}>{error ? <><div role="status" style={{color:C.amber,marginBottom:10}}>{error}</div><button type="button" style={button} onClick={load}>Try now</button></> : <span role="status">Loading…</span>}</div>;
  const {today}=data, week=monday(today);
  const range={week:[week,today],last:[shift(week,-7),shift(week,-1)],month:[today.slice(0,8)+'01',today]}[period].map(d=>d<qualityStart?qualityStart:d);
  const within=days=>(days||[]).filter(d=>d>=range[0] && d<=range[1]).length;
  const quality=data.quality && range[1]>=range[0] ? qualityWithout(qualityPeriod(data.quality,range[0],range[1],within(data.quality.scheduled)),within(data.quality.missed),within(data.quality.scheduled)) : null;
  const late=data.open.filter(i=>i.late).length;
  const list={listStyle:'none',margin:0,padding:0};
  return <div className="nt-my-tasks" style={{background:'#000',color:C.text,fontSize:14,lineHeight:1.5,padding:'4px 0'}}>
    <style>{'.nt-my-tasks :is(input,textarea):not(article *){background:#000 !important;color:#fff !important}.nt-my-tasks input::placeholder{color:#c9d2dc !important;opacity:1 !important}.nt-my-tasks :focus-visible{outline:2px solid #f5b800 !important;outline-offset:2px}'}</style>
    <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:12,marginBottom:14}}><h2 style={{fontSize:24,fontWeight:750,margin:0,color:C.text}}>My tasks</h2><span lang="ar" dir="rtl" style={{color:C.sub}}>مهامي</span>
      <button type="button" style={{...button,marginLeft:'auto'}} onClick={load}>Refresh</button></div>
    {error && <div role="status" style={{color:C.amber,marginBottom:10}}>{error}</div>}
    {data.confirm.length>0 && <section aria-label="Waiting for your yes" style={{...box,borderColor:C.gold}}><h3 style={title}>Waiting for your yes · {data.confirm.length}</h3><ul style={list}>{data.confirm.map(w=><Confirming key={w.task+w.day+w.version} w={w} onSave={save}/>)}</ul></section>}
    <section aria-label="What to do today" style={box}><h3 style={title}>What to do today{data.open.length?' · '+data.open.length:''}</h3>
      <p style={{color:C.sub,margin:'0 0 10px'}}>{data.open.length ? (late ? late+' late. ' : '')+'The most urgent is first. Times are Eastern. Finished work leaves this list within 15 minutes.' : 'Nothing is open for you right now.'}</p>
      <ul style={list}>{data.open.map(i=><Task key={i.task+i.label+i.by+(i.version||0)} i={i} today={today} onOpen={onOpen} onSave={save}/>)}</ul></section>
    {data.cards.length>0 && <section aria-label="My report cards" style={box}><h3 style={title}>My report cards</h3><p style={{color:C.sub,margin:'0 0 10px'}}>Only you and the owner can see them.</p>
      <ul style={list}>{data.cards.map(c=><Card key={c.id} c={c} open={open===c.id} onToggle={()=>setOpen(open===c.id?null:c.id)} onSave={save}/>)}</ul></section>}
    <Grades5 self onOpen={onOpen} onShown={setNewGrade}/>
    {data.quality && !newGrade && <section aria-label="What lowered my grade" style={box}><h3 style={title}>What lowered my grade</h3>
      <div style={{display:'flex',flexWrap:'wrap',gap:8,margin:'8px 0 12px'}}>{[['week','This week'],['last','Last week'],['month','This month']].map(([k,label])=><button key={k} type="button" aria-pressed={period===k} style={period===k?primary:button} onClick={()=>setPeriod(k)}>{label}</button>)}</div>
      {quality ? <QualityGrade p={{name:'You',weights:qualityWeights,sample:{quality}}}/> : <p style={{color:C.sub,margin:0}}>These rules count from {day(qualityStart)}. There is nothing before that day.</p>}
      <details style={{marginTop:12}}><summary style={{cursor:'pointer',color:C.gold,fontWeight:650}}>How Quality is counted</summary><div style={{display:'grid',gap:10,marginTop:10,color:'#e8edf2'}}><QualityRules/></div></details></section>}
  </div>;
}

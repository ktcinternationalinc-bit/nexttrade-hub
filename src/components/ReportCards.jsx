'use client';

// The owner's report cards: read the card, add a note, press Send. Nothing goes out by itself, and a sent card never changes.
import { useEffect, useMemo, useState } from 'react';
import { workReport } from '../lib/work-grades';
import { addManagement } from '../lib/work-management';
import { memberTime, trackedDates } from '../lib/supervisor-time';
import { buildCard, cardLines, cardPeriods } from '../lib/work-cards';
import { inTurn } from '../lib/steady-read';
import ReportCard from './ReportCard';
import { saveWork, box, button, field, muted, primary, row } from './WorkTasks';

const when=value=>new Date(value).toLocaleDateString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric'});
const day=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'long',month:'long',day:'numeric'});
const bad={color:'#ffb1a8'}, fine={color:'#86efca'};

// A period that is still running is read up to today.
const lastDay=(period,today)=>period.to>today ? today : period.to;
async function attendance(from,to) {
  const {supabase}=await import('../lib/supabase');
  const {data}=await supabase.auth.getSession();
  if(!data?.session?.access_token) throw Error('Sign in again.');
  const res=await inTurn(()=>fetch('/api/session-activity?report=1&from='+from+'&to='+to,{headers:{Authorization:'Bearer '+data.session.access_token},cache:'no-store'}));
  const body=await res.json().catch(()=>({}));
  if(!res.ok || !Array.isArray(body.members) || body.timesReady===false) throw Error('The attendance of this period could not be read. Try again.');
  return body.members;
}
// The same calculation as the grade table, for the whole period of the card.
export function periodRows(data,report,period,today,history,means) {
  const range={from:period.from,to:lastDay(period,today)}, coverage=trackedDates(report);
  const people=report.filter(m=>data.scope.includes(m.id)).map(m=>memberTime(m,range,today,coverage));
  const rows=people.map(person=>workReport(report.find(r=>r.id===person.id),person,data.rows,range.from,range.to,today,!data.incomplete.includes(person.id),data.benchmarks,
    {history,means,quality:data.quality.people[person.id]}));
  addManagement(rows,{id:report.find(m=>m.overallManager)?.id,team:data.team});
  return rows.filter(p=>data.team.includes(p.id)).map(p=>({p,person:people.find(x=>x.id===p.id)}));
}
const stateOf=(sent,replies)=>!sent ? 'Not sent' : replies.open ? replies.open+' to answer' : replies.read ? 'Read '+when(replies.read) : 'Sent '+when(sent.at);
// versions = every card of this person for this period, the newest first. A question on an earlier version stays open until it is answered.
export function repliesOf(versions) {
  const list=versions.flatMap(c=>c.replies), asked=versions.flatMap(c=>c.replies.filter(r=>r.kind==='disagree').map(r=>({...r,on:c}))), answer=id=>list.find(a=>a.answers===id);
  return {asked,open:asked.filter(r=>!answer(r.id)).length,read:versions[0]?.replies.find(r=>r.kind==='read')?.at,answer};
}

function Question({r,answer,lineKey,onAnswer}) {
  const [words,setWords]=useState('');
  const [state,setState]=useState('');
  async function send(accepted) {
    setState('busy');
    try { await onAnswer(r,accepted,words,lineKey); } catch(e) { setState(e.message); }
  }
  return <div style={{borderTop:'1px solid #3b536e',padding:'10px 0'}}>
    <div><b>Disagrees with:</b> {r.line}{r.on.newest ? '' : <span style={{color:'#fcd34d'}}> (on version {r.on.version}, before your correction)</span>}</div><div style={{margin:'3px 0 8px'}}>“{r.words}” <span style={muted}>{when(r.at)}</span></div>
    {answer ? <div style={fine}>{answer.accepted?'You accepted it.':'You kept the line.'}{answer.words?' “'+answer.words+'”':''}</div> : <>
      <div style={row}><input aria-label="Your answer" placeholder="Your answer (optional)" maxLength={1000} value={words} style={{...field,flex:'1 1 220px'}} onChange={e=>setWords(e.target.value)}/>
        <button type="button" disabled={state==='busy'} style={primary} onClick={()=>send(true)}>{lineKey?'Accept: it does not count':'Accept'}</button>
        <button type="button" disabled={state==='busy'} style={button} onClick={()=>send(false)}>The line stays</button></div>
      {!lineKey && <div style={{...muted,marginTop:4}}>This line comes from attendance or finished work. Accept only sends your answer. To change the numbers, correct the calendar first and then send a corrected card.</div>}
      {state && state!=='busy' && <div role="alert" style={bad}>{state}</div>}</>}
  </div>;
}

export default function ReportCards({data,today,tasks,history,means,excused=[],onChanged}) {
  const periods=useMemo(()=>cardPeriods(today),[today]);
  const [pick,setPick]=useState(()=>Math.max(0,periods.findIndex(p=>p.done)));
  const [report,setReport]=useState(null);
  const [cards,setCards]=useState(null);
  const [error,setError]=useState('');
  const [who,setWho]=useState('');
  const [note,setNote]=useState('');
  const [rating,setRating]=useState(false);
  const [again,setAgain]=useState(false);
  const [state,setState]=useState('');
  const period=periods[pick]??periods[0], upTo=lastDay(period,today);
  const partial=!data.warehouse || data.hub===false || data.historyReady===false;
  useEffect(()=>{
    let gone=false;
    setReport(null); setError('');
    attendance(period.from,upTo).then(m=>{ if(!gone) setReport(m); },e=>{ if(!gone) setError(e.message); });
    return ()=>{ gone=true; };
  },[period.from,upTo]);
  const readCards=()=>saveWork({action:'cards'}).then(r=>setCards(r.cards));
  useEffect(()=>{ readCards().catch(e=>setError(e.message)); },[]);
  const list=useMemo(()=>report ? periodRows(data,report,period,today,history,means) : [],[data,report,period,today,history,means]);
  const open=person=>{ setWho(person); setNote(''); setRating(false); setAgain(false); setState(''); };
  const versionsOf=person=>(cards||[]).filter(c=>c.person===person && c.from===period.from && c.to===period.to).sort((a,b)=>b.version-a.version);
  const one=list.find(x=>x.p.id===who), versions=one ? versionsOf(who) : [], sent=versions[0], replies=repliesOf(versions), draft=one && (!sent || again);
  const card=draft ? buildCard(one.p,one.person,{period,tasks,showRating:rating}) : null;
  const hidden=draft && !rating && one.p.beforeRating!=null;
  async function send() {
    setState('busy');
    try {
      await saveWork({action:'card',card,note,version:sent?.version??0});
      await readCards();
      setAgain(false); setNote(''); setState('sent');
    } catch(e) { setState(e.message); }
  }
  async function answer(r,accepted,words,line) {
    if(accepted && line) {
      const before=excused.find(e=>e.line===line);
      if(before?.counts!==false) await saveWork({action:'excuse',line,name:r.line.slice(0,160),counts:false,note:'Accepted: '+r.words.slice(0,400),version:before?.version??0});
    }
    await saveWork({action:'answer',reply:r.id,accepted,words});
    await readCards();
    onChanged?.();
  }
  const keyOf=(c,sentence)=>cardLines(c.card).find(l=>l.sentence===sentence)?.line||'';
  const older=versions.slice(1);
  return <section aria-label="Report cards" style={box}>
    <div style={row}><b style={{fontSize:16}}>Report cards</b>
      <select aria-label="Period" value={pick} style={field} onChange={e=>{setPick(Number(e.target.value));open('');}}>{periods.map((p,i)=><option key={p.kind+p.from} value={i}>{p.name}{p.done?'':' · still running'}</option>)}</select></div>
    <p style={{...muted,margin:'6px 0 10px'}}>Each person gets only their own card. Nothing goes out by itself. A card you sent never changes. A correction is a new version.</p>
    {today<period.ready && <p style={{color:'#fcd34d',margin:'0 0 10px'}}>This period is still running. You can read the cards now and send them from {day(period.ready)}.</p>}
    {error && <div role="alert" style={bad}>{error}</div>}
    {!report || !cards ? !error && <div role="status">Loading…</div> : <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(210px,1fr))',gap:8}}>
      {list.map(({p})=>{ const v=versionsOf(p.id), s=v[0], r=repliesOf(v); return <button key={p.id} type="button" aria-expanded={who===p.id} onClick={()=>open(who===p.id?'':p.id)}
        style={{...button,display:'grid',gridTemplateColumns:'minmax(0,1fr) auto',gap:'2px 8px',textAlign:'left',...(who===p.id?{borderColor:'#8ad4ff',background:'#233955'}:{})}}>
        <span>{p.name}</span><b>{p.overall??'—'}</b><span style={{fontSize:12,fontWeight:650,color:r.open?'#fcd34d':s?'#86efca':'#bcd1e7'}}>{stateOf(s,r)}</span></button>; })}
    </div>}
    {one && <div style={{marginTop:14}}>
      {replies.asked.length>0 && <div style={{background:'#0a1626',border:'1px solid #3b536e',borderRadius:6,padding:'4px 12px',marginBottom:12}}>
        {replies.asked.map(r=><Question key={r.id} r={r} answer={replies.answer(r.id)} lineKey={keyOf(r.on,r.line)} onAnswer={answer}/>)}</div>}
      {sent && !again && <>
        <div style={{...row,marginBottom:8}}><b style={fine}>Sent {when(sent.at)}{sent.version>1?', version '+sent.version:''}</b><span style={muted}>{replies.read?'Read '+when(replies.read):'Not read yet'}</span>
          <button type="button" style={button} onClick={()=>{setAgain(true);setState('');setNote(sent.note);setRating(sent.card.ratings.length>0);}}>Make a corrected card</button></div>
        <ReportCard card={sent.card} note={sent.note} version={sent.version}/></>}
      {draft && card && <>
        {again && <p style={{color:'#fcd34d'}}>This is the card with the numbers of today. Sending it adds version {sent.version+1}. The earlier card stays in the list.{replies.open>0 ? ' Questions you have not answered stay above until you answer them.' : ''}</p>}
        <div style={{display:'grid',gap:10,marginBottom:12}}>
          <label style={{display:'grid',gap:4}}><span>Your note for {one.p.name} (optional)</span><textarea rows={3} maxLength={1500} value={note} style={{...field,width:'100%',boxSizing:'border-box'}} onChange={e=>{setNote(e.target.value);setState('');}}/></label>
          {one.p.sample.quality?.ratings.length>0 && <label style={{display:'flex',gap:8,alignItems:'center'}}><input type="checkbox" checked={rating} onChange={e=>setRating(e.target.checked)}/>Show your scores for the day on the card (never the notes you wrote with them)</label>}
          {hidden && <div style={muted}>The card shows the grade without your scores: {card.grade}. With them it is {one.p.overall}.</div>}
          {partial && <div role="alert" style={{color:'#fcd34d'}}>The Hub or the Warehouse could not be read completely just now, so this card is not complete. You can send it when everything is back. The page tries again every minute.</div>}
          {!partial && !one.p.complete && <div style={{color:'#fcd34d'}}>The Warehouse work of {one.p.name} cannot be counted, because the Warehouse does not know their Hub address. The card shows the Hub work only.</div>}
          <div style={row}><button type="button" disabled={today<period.ready || partial || state==='busy'} style={today<period.ready || partial?{...button,opacity:.6,cursor:'default'}:primary} onClick={send}>{state==='busy'?'Sending…':'Send to '+one.p.name}</button>
            {again && <button type="button" style={button} onClick={()=>setAgain(false)}>Cancel</button>}
            {state && !['busy','sent'].includes(state) && <span role="alert" style={bad}>{state}</span>}</div>
        </div>
        <ReportCard card={card} note={note} version={(sent?.version??0)+1}/></>}
      {state==='sent' && <div role="status" style={fine}>Sent. {one.p.name} can open it in My day → My work → My tasks.</div>}
      {older.length>0 && <details style={{marginTop:10}}><summary style={{cursor:'pointer',color:'#bae1ff',fontWeight:650}}>Earlier versions · {older.length}</summary>
        {older.map(c=><div key={c.id} style={{marginTop:10}}><div style={muted}>Version {c.version}, sent {when(c.at)}</div><ReportCard card={c.card} note={c.note} version={c.version}/></div>)}</details>}
    </div>}
  </section>;
}

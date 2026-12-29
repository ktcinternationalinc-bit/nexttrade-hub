'use client';

import { useEffect, useState } from 'react';
import { labels, rounded } from '../lib/work-grades';
import { qualityStart, scoreOf, pointsOf, gradeMove, isSunday } from '../lib/work-quality';
import ReportCards from './ReportCards';
import { QualityRules } from './QualityGrade';
import { starts, dones, lists, flags, flagNames, flagApplies, timed, startsFor, kindsFor, maxPeople } from '../lib/work-tasks';

export const row={display:'flex',alignItems:'center',flexWrap:'wrap',gap:10};
export const button={fontSize:13,fontWeight:650,borderWidth:1,borderStyle:'solid',borderColor:'#516984',color:'#edf5ff',background:'#1b2e46',borderRadius:6,padding:'8px 12px',cursor:'pointer'};
export const primary={...button,color:'#07172b',background:'#8ad4ff',borderColor:'#8ad4ff'};
export const muted={color:'#bcd1e7',fontSize:12};
export const field={border:'1px solid #627d99',background:'#081522',color:'#f1f7ff',borderRadius:5,padding:'8px 9px',colorScheme:'dark',fontSize:14,maxWidth:'100%'};
export const box={background:'#101f33',border:'1px solid #3b536e',borderRadius:8,padding:14,margin:'10px 0',fontSize:13,color:'#eef6ff',lineHeight:1.5};
const cell={textAlign:'left',padding:'9px 10px',borderBottom:'1px solid #2e4259',verticalAlign:'middle'};
const bad={color:'#ffb1a8'}, fine={color:'#86efca'};
const weekdays=['','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const date=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'});
const plural=(n,word)=>n+' '+word+(n===1?'':'s');

export async function saveWork(body) {
  const {supabase}=await import('../lib/supabase');
  const {data}=await supabase.auth.getSession();
  if(!data?.session?.access_token) throw Error('Sign in again to save.');
  const res=await fetch('/api/work-tasks',{method:'POST',cache:'no-store',
    headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const result=await res.json().catch(()=>({}));
  if(!res.ok) throw Error(result.error||'This could not be saved. Try again.');
  return result;
}

export function allowed(rule) {
  if(rule.done==='deposit_answer') return 'Before the loading day (Eastern)';
  if(rule.starts==='egypt_due') return 'By the end of the due date';
  if(rule.starts==='workday') return 'Every workday';
  if(rule.starts==='weekly') return 'Every '+weekdays[rule.when];
  if(rule.starts==='monthly') return 'Day '+rule.when+' of each month';
  if(rule.starts==='wire_planned') return 'Planned send date';
  if(rule.starts==='loading' && !rule.hours) return rule.dayEnd ? 'The loading day' : 'Before the loading hour';
  const hours=plural(rule.hours,'hour');
  if(rule.starts==='loading') return hours+' after the loading hour';
  return hours+(rule.starts==='shipped' ? ' after shipping' : '')+(rule.beforeLoading ? ', and by the loading hour' : '')+(rule.sunday ? ', Sunday counts' : '');
}
const share=(people,names)=>people.map(p=>(names.get(p.id)||'Former team member')+' '+p.share+'%').join(', ');

function Editor({task,members,names,today,onSave,onClose}) {
  const blank={name:'',list:'us',starts:'shipped',done:'docs',hours:24,rate:2,rateAfter:4,kinds:[],people:[],on:false,when:1};
  const [draft,setDraft]=useState(()=>({when:1,...blank,...(task?.rule||{})}));
  const [from,setFrom]=useState(today);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const set=change=>{ setDraft({...draft,...change}); setError(''); };
  const total=draft.people.reduce((sum,p)=>sum+(p.share||0),0);
  const people=draft.people, options=startsFor(draft.list);
  const pickStart=value=>set({starts:value,done:starts[value].done[0],hours:value==='loading'?0:draft.hours||24});
  const person=(i,change)=>set({people:people.map((p,n)=>n===i?{...p,...change}:p)});
  // The new person gets what is missing. A full list gives a part of the first person's share.
  function addPerson() {
    const free=members.find(m=>!people.some(p=>p.id===m.id));
    if(!free) return;
    const left=100-total;
    if(left>0) set({people:[...people,{id:free.id,share:left}]});
    else set({people:[{...people[0],share:Math.max(1,people[0].share-30)},...people.slice(1),{id:free.id,share:Math.min(30,people[0].share-1)||1}]});
  }
  async function save(on) {
    setBusy(true); setError('');
    try { await onSave({...draft,on},from); } catch(e) { setError(e.message); setBusy(false); }
  }
  const number=(key,label,step=0.5)=><label style={{display:'grid',gap:4}}><span>{label}</span>
    <input type="number" min="0" step={step} value={Number.isFinite(draft[key])?draft[key]:''} style={{...field,width:120}}
      onChange={e=>set({[key]:e.target.value===''?null:Number(e.target.value)})}/></label>;
  return <div role="group" aria-label={task?'Change '+task.rule.name:'Add a task'} style={{background:'#0a1626',border:'1px solid #8ad4ff',borderRadius:8,padding:14,display:'grid',gap:14}}>
    <div style={{...row,alignItems:'flex-end',gap:16}}>
      <label style={{display:'grid',gap:4,flex:'1 1 260px'}}><span>Task</span>
        <input value={draft.name} maxLength={80} placeholder="For example: Release number in the order" style={field} onChange={e=>set({name:e.target.value})}/></label>
      {!task && <label style={{display:'grid',gap:4}}><span>List</span>
        <select value={draft.list} style={field} onChange={e=>{const list=e.target.value, first=startsFor(list)[0];
          set(startsFor(list).includes(draft.starts)?{list,kinds:[]}:{list,kinds:[],starts:first,done:starts[first].done[0]});}}>
          {Object.entries(lists).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>}
    </div>
    <div style={{...row,alignItems:'flex-start',gap:16}}>
      <label style={{display:'grid',gap:4,flex:'1 1 240px'}}><span>The clock starts when</span>
        <select value={draft.starts} style={field} onChange={e=>pickStart(e.target.value)}>
          {[...new Set(options.map(k=>starts[k].group))].map(g=><optgroup key={g} label={g}>{options.filter(k=>starts[k].group===g).map(k=><option key={k} value={k}>{starts[k].name}</option>)}</optgroup>)}
        </select></label>
      <label style={{display:'grid',gap:4,flex:'2 1 320px'}}><span>Done when</span>
        <select value={draft.done} style={field} onChange={e=>set({done:e.target.value})}>{starts[draft.starts].done.map(k=><option key={k} value={k}>{dones[k]}</option>)}</select></label>
      {draft.starts==='weekly' && <label style={{display:'grid',gap:4}}><span>Day</span><select value={draft.when} style={field} onChange={e=>set({when:Number(e.target.value)})}>
        {weekdays.map((d,i)=>i?<option key={d} value={i}>{d}</option>:null)}</select></label>}
      {draft.starts==='monthly' && number('when','Day of the month (1 to 28)',1)}
    </div>
    {draft.done==='work' && <fieldset style={{border:'1px solid #3b536e',borderRadius:6,padding:10}}><legend style={{padding:'0 6px'}}>Kinds of work that count · {draft.kinds.length} chosen</legend>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(230px,1fr))',gap:6,maxHeight:190,overflow:'auto'}}>
        {kindsFor(draft.list).map(k=><label key={k} style={{display:'flex',gap:7,alignItems:'flex-start'}}><input type="checkbox" checked={draft.kinds.includes(k)}
          onChange={e=>set({kinds:e.target.checked?[...draft.kinds,k]:draft.kinds.filter(x=>x!==k)})}/>{labels[k]}</label>)}</div></fieldset>}
    {draft.done==='pressed' && <label style={{display:'grid',gap:4,maxWidth:360}}><span>Who confirms it</span>
      <select value={draft.checker||''} style={field} onChange={e=>set({checker:e.target.value||undefined})}><option value="">Only you</option>
        {members.filter(m=>!people.some(p=>p.id===m.id)).map(m=><option key={m.id} value={m.id}>{m.name}, or you</option>)}</select></label>}
    {timed(draft.starts) && <div style={{...row,alignItems:'flex-end',gap:16}}>
      {draft.done==='deposit_answer' ? <b>Due by 11:59 PM Eastern the day before loading</b> : draft.starts==='egypt_due' ? <b>By the end of the due date</b> : number('hours',draft.starts==='loading'?'Hours after the loading hour':'Hours allowed')}
      {number('rate','Points off per late hour')}
      {number('rateAfter','Points off per hour after 24')}
    </div>}
    {timed(draft.starts) && <div style={{display:'grid',gap:6}}>{flags.filter(f=>flagApplies(f,draft.starts) && !(draft.done==='deposit_answer' && f==='dayEnd')).map(f=><label key={f} style={{display:'flex',alignItems:'center',gap:8}}>
      <input type="checkbox" checked={!!draft[f]} onChange={e=>set({[f]:e.target.checked})}/>{flagNames[f]}</label>)}</div>}
    <div style={{display:'grid',gap:8}}>
      <b>Who is responsible</b>
      {people.map((p,i)=><div key={p.id} style={row}>
        <select aria-label={'Person '+(i+1)} value={p.id} style={{...field,minWidth:200}} onChange={e=>person(i,{id:e.target.value})}>
          {!members.some(m=>m.id===p.id) && <option value={p.id}>{names.get(p.id)||'Former team member'}</option>}
          {members.filter(m=>m.id===p.id || !people.some(x=>x.id===m.id)).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <input type="number" min="1" max="100" step="1" aria-label={'Percentage of '+(names.get(p.id)||'this person')} value={Number.isFinite(p.share)?p.share:''} style={{...field,width:80,textAlign:'right'}}
          onChange={e=>person(i,{share:e.target.value===''?null:Number(e.target.value)})}/>%
        <button type="button" style={button} onClick={()=>set({people:people.filter((_,n)=>n!==i)})}>Remove</button>
      </div>)}
      <div style={row}>
        {people.length<Math.min(maxPeople,members.length) && <button type="button" style={button} onClick={addPerson}>+ Add a person</button>}
        {people.length>0 && <b style={total===100?fine:bad}>Total {total}%{total===100?'':' · it must be 100%'}</b>}
      </div>
    </div>
    <label style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:10}}><span>It counts from</span><input type="date" min={qualityStart} max={today} value={from} style={field} onChange={e=>{setFrom(e.target.value);setError('');}}/>
      <span style={{...muted,fontSize:13}}>Earlier days keep the earlier rule. Alerts are set in Alerts &amp; messages, not here.</span></label>
    {error && <div role="alert" style={{...bad,fontWeight:650}}>{error}</div>}
    <div style={row}>
      <button type="button" disabled={busy} style={primary} onClick={()=>save(true)}>{busy?'Saving…':task?.rule.on?'Save':'Save and turn on'}</button>
      {task?.rule.on ? <button type="button" disabled={busy} style={button} onClick={()=>save(false)}>Turn off</button> :
        <button type="button" disabled={busy} style={button} onClick={()=>save(false)}>Save, but keep it off</button>}
      <button type="button" disabled={busy} style={button} onClick={onClose}>Cancel</button>
    </div>
    {task && <details><summary style={{cursor:'pointer',color:'#bae1ff',fontWeight:650}}>History · {plural(task.history.length,'version')}</summary>
      {task.history.map(h=><div key={h.version+h.effective} style={{padding:'7px 0',borderBottom:'1px solid #2e4259'}}>
        <b>From {date(h.effective)}</b> · {h.rule.on?'On':'Off'} · {h.rule.name} · {allowed(h.rule)}{timed(h.rule.starts)?' · '+h.rule.rate+' then '+h.rule.rateAfter+' points an hour':''}
        <div style={muted}>{h.rule.people.length?share(h.rule.people,names):'Nobody'}{h.version===0?' · the first list, from the owners already in the Hub':h.by?' · saved by '+(names.get(h.by)||'the owner'):''}</div></div>)}
    </details>}
  </div>;
}

export function TaskList({tasks,members,names,today,hidden=0,onSaved}) {
  const [open,setOpen]=useState(null);
  const [saved,setSaved]=useState('');
  const save=task=>async (rule,from)=>{
    const result=await saveWork({action:'task',task:task?.task??null,version:task?.version,rule,from});
    setOpen(null);
    setSaved(rule.name.trim()+' is saved. It counts from '+(from===today?'today':date(from))+'.');
    onSaved(result.tasks);
  };
  const editor=task=><Editor key={task?.task??'new'} task={task} members={members} names={names} today={today} onSave={save(task)} onClose={()=>setOpen(null)}/>;
  return <section aria-label="Tasks and rules" style={box}>
    <div style={row}><b style={{fontSize:16}}>Tasks and rules</b>
      <button type="button" style={primary} onClick={()=>{setOpen(open==='new'?null:'new');setSaved('');}}>+ Add a task</button>
      <span role="status" style={fine}>{saved}</span></div>
    <p style={{...muted,margin:'6px 0 10px'}}>Add activities to Responsibilities or select one to change its people, deadlines and penalties. For work outside the Hub, choose a calendar schedule and a second person to confirm completion.</p>
    <details style={{background:'#192d44',padding:12,borderRadius:6,fontSize:13,lineHeight:1.6}}>
      <summary style={{color:'#bae1ff',fontWeight:700,cursor:'pointer'}}>All quality rules · tickets, deadlines, accounting, alerts and messages</summary>
      <QualityRules/>
    </details>
    {hidden>0 && tasks.some(t=>t.rule.on && t.rule.done==='orange') && <p style={{color:'#fcd34d',margin:'0 0 10px'}}>The Hub cannot see the orange boxes of {plural(hidden,'shipped order')}. Those orders are not graded on this task.</p>}
    {open==='new' && editor(null)}
    {Object.entries(lists).map(([list,title])=>{
      const mine=tasks.filter(t=>(t.rule.list||'us')===list);
      if(!mine.length) return null;
      return <div key={list} style={{overflowX:'auto',marginTop:10}}><table aria-label={title+' tasks'} style={{borderCollapse:'collapse',width:'100%',minWidth:680,tableLayout:'fixed'}}>
        <colgroup>{['34%','17%','18%','23%','8%'].map((width,i)=><col key={i} style={{width}}/>)}</colgroup>
        <thead style={{background:'#192d44'}}><tr>{[title+' tasks','Main person','Others','Time allowed','On'].map(h=><th key={h} style={cell}>{h}</th>)}</tr></thead>
        {mine.map(t=>{const {rule:r}=t, main=r.people[0];
          return <tbody key={t.task}><tr style={{background:open===t.task?'#233955':undefined}}>
            <td style={cell}><button type="button" aria-expanded={open===t.task} style={{color:'#bae1ff',background:'transparent',fontWeight:700,cursor:'pointer',textAlign:'left'}}
              onClick={()=>{setOpen(open===t.task?null:t.task);setSaved('');}}>{open===t.task?'−':'+'} {r.name}</button></td>
            <td style={cell}>{main?share([main],names):<b style={{color:'#fcd34d'}}>Choose a person</b>}</td>
            <td style={cell}>{share(r.people.slice(1),names)||'—'}</td>
            <td style={cell}>{allowed(r)}</td>
            <td style={cell}><span style={{display:'inline-block',minWidth:42,textAlign:'center',padding:'2px 8px',borderRadius:4,fontWeight:750,background:r.on?'#0f7a48':'#5b6b7d',color:'#fff'}}>{r.on?'On':'Off'}</span></td>
          </tr>{open===t.task && <tr><td colSpan={5} style={{padding:'10px 0'}}>{editor(t)}</td></tr>}</tbody>;})}
      </table></div>;
    })}
  </section>;
}

const colour=n=>n>5?'#0f7a48':n<5?'#c8402f':'#d7e3f0';
function RateRow({member,day,saved,onSaved}) {
  const before=saved ? scoreOf(saved.points) : null;
  const [score,setScore]=useState(before);
  const [note,setNote]=useState(saved?.note??'');
  const [state,setState]=useState('');
  const changed=score!==before || note.trim()!==(saved?.note??''), points=pointsOf(score??5), move=Math.abs(gradeMove(points));
  useEffect(()=>{ if(saved) { setScore(scoreOf(saved.points)); setNote(saved.note); } },[saved?.version]);
  async function save() {
    setState('saving');
    try {
      const {rating}=await saveWork({action:'rating',member:member.id,day,points,note,version:saved?.version??0});
      setState('saved');
      onSaved(member.id,{...rating,was:saved?[...(saved.was||[]),{points:saved.points,note:saved.note}]:undefined});
    } catch(e) { setState(e.message); }
  }
  return <div style={{padding:'10px 0',borderBottom:'1px solid #2e4259'}}>
    <div style={row}><b style={{minWidth:150}}>{member.name}</b>
      <span role="group" className="nt-score" aria-label={'Score for '+member.name+', 0 to 10'}>{Array.from({length:11},(_,n)=>
        <button key={n} type="button" aria-pressed={score===n} aria-label={n+' of 10'} onClick={()=>{setScore(n);setState('');}} style={{...button,padding:0,fontSize:15,
          ...(score===n?{background:colour(n),borderColor:colour(n),color:n===5?'#07172b':'#fff'}:{})}}>{n}</button>)}</span>
      <input aria-label={'Note for '+member.name} placeholder="Note (optional)" maxLength={500} value={note} onChange={e=>{setNote(e.target.value);setState('');}} style={{...field,flex:'1 1 180px'}}/>
      <button type="button" disabled={!changed || state==='saving'} style={changed?primary:{...button,opacity:.6,cursor:'default'}} onClick={save}>{state==='saving'?'Saving…':'Save'}</button>
    </div>
    <div style={muted}>{score==null ? 'No score yet. That counts as 5.' : score===5 ? '5 changes nothing.' :
      (score<5 ? 'Takes' : 'Adds')+' up to '+Math.min(100,move)+' points '+(score<5 ? 'off' : 'to')+' the whole grade of this day, up to '+rounded(move/6)+' for a six-day week and up to '+rounded(move/26)+' for a 26-workday month.'}</div>
    {state==='saved' && !changed && <div role="status" style={fine}>Saved</div>}
    {state && !['saved','saving'].includes(state) && <div role="alert" style={bad}>{state}</div>}
    {saved?.was?.length>0 && <div style={muted}>Before · {saved.was.map(w=>scoreOf(w.points)+' of 10'+(w.note?' “'+w.note+'”':'')).join(' · ')}</div>}
  </div>;
}
export function DayRating({people,members,today,onSaved}) {
  const [day,setDay]=useState(today);
  const valid=day>=qualityStart && day<=today;
  return <section aria-label="Rate the day" style={box}>
    <div style={row}><b style={{fontSize:16}}>Rate the day</b>
      <input type="date" aria-label="Day to rate" min={qualityStart} max={today} value={day} style={field} onChange={e=>setDay(e.target.value)}/>
      {valid && isSunday(day) && <span style={muted}>This is a Sunday. A score still counts.</span>}</div>
    <p style={{...muted,margin:'6px 0'}}>Give a score from 0 to 10 for the day. 5, or no score, changes nothing. Lower takes points off the whole grade, higher adds points. The grade stays between 0 and 100. Every change is kept.</p>
    {valid ? members.map(m=><RateRow key={m.id+day} member={m} day={day} saved={people[m.id]?.ratings.find(r=>r.date===day)} onSaved={onSaved}/>) :
      <p style={{color:'#fcd34d'}}>Choose a day from {date(qualityStart)} to today.</p>}
  </section>;
}

export function Reopened({events,names,onSaved}) {
  const [error,setError]=useState('');
  const [busy,setBusy]=useState('');
  async function answer(e,value) {
    setBusy(e.event); setError('');
    try { onSaved((await saveWork({action:'mistake',event:e.event,answer:value,version:e.version})).answer); } catch(x) { setError(x.message); }
    setBusy('');
  }
  return <section aria-label="Reopened invoices" style={box}>
    <b style={{fontSize:16}}>Reopened invoices</b>
    <p style={{...muted,margin:'6px 0'}}>Was it our mistake, or did something change later? Only our mistake counts, for the person who made the invoice. Until you answer, nobody loses points.</p>
    {error && <div role="alert" style={bad}>{error}</div>}
    {!events.length && <div>No approved invoice was reopened since {date(qualityStart)}.</div>}
    {[...events].reverse().map(e=><div key={e.event} style={{...row,padding:'9px 0',borderBottom:'1px solid #2e4259'}}>
      <span style={{minWidth:270}}><b>{e.label}</b><br/><span style={muted}>Reopened {date(e.day)} · made by {names.get(e.maker)||'unknown'}</span></span>
      {[['ours','Our mistake','#c8402f'],['changed','Something changed later','#0f7a48']].map(([k,label,color])=>
        <button key={k} type="button" disabled={busy===e.event} aria-pressed={e.answer===k} onClick={()=>answer(e,e.answer===k?'undecided':k)}
          style={{...button,...(e.answer===k?{background:color,borderColor:color,color:'#fff'}:{})}}>{label}</button>)}
      {e.answer==='undecided' && <span style={{color:'#fcd34d',fontWeight:650}}>Waiting for your answer</span>}
    </div>)}
  </section>;
}

// Done was pressed. A second person says yes or no. onAnswer(item,yes,note) saves it.
export function Confirm({list,names,onAnswer}) {
  const [note,setNote]=useState({});
  const [state,setState]=useState({});
  async function answer(w,yes) {
    const key=w.task+w.day+w.version;
    setState({...state,[key]:'busy'});
    try { await onAnswer(w,yes,note[key]||''); setState({...state,[key]:yes?'Confirmed':'Sent back'}); } catch(e) { setState({...state,[key]:'!'+e.message}); }
  }
  return <>{list.map(w=>{const key=w.task+w.day+w.version, s=state[key]||'';
    return <div key={key} style={{...row,padding:'9px 0',borderBottom:'1px solid #2e4259'}}>
      <span style={{minWidth:240}}><b>{w.name}</b><br/><span style={muted}>{date(w.day)}{names?' · '+(names.get(w.person)||'Former team member'):''}{w.note?' · “'+w.note+'”':''}</span></span>
      {['Confirmed','Sent back'].includes(s) ? <b role="status" style={fine}>{s}</b> : <>
        <input aria-label={'Note about '+w.name} placeholder="What is missing (needed for No)" maxLength={500} value={note[key]||''} style={{...field,flex:'1 1 200px'}} onChange={e=>setNote({...note,[key]:e.target.value})}/>
        <button type="button" disabled={s==='busy'} style={primary} onClick={()=>answer(w,true)}>Yes, it is done</button>
        <button type="button" disabled={s==='busy'} style={button} onClick={()=>answer(w,false)}>No</button></>}
      {s[0]==='!' && <span role="alert" style={bad}>{s.slice(1)}</span>}
    </div>;})}</>;
}
function Excused({list,onSaved}) {
  const [error,setError]=useState('');
  async function back(e) {
    setError('');
    try { await saveWork({action:'excuse',line:e.line,name:e.name,counts:true,note:'',version:e.version}); onSaved(); } catch(x) { setError(x.message); }
  }
  return <section aria-label="Does not count" style={box}><b style={{fontSize:16}}>Does not count</b>
    <p style={{...muted,margin:'6px 0'}}>You took these lines off the grades. To take one off, open a person’s Quality grade and press “Does not count” on the line.</p>
    {error && <div role="alert" style={bad}>{error}</div>}
    {!list.length && <div>Nothing is taken off right now.</div>}
    {list.map(e=><div key={e.line} style={{...row,padding:'8px 0',borderBottom:'1px solid #2e4259'}}><span style={{flex:'1 1 280px'}}><b>{e.name}</b><br/><span style={muted}>{e.note}</span></span>
      <button type="button" style={button} onClick={()=>back(e)}>Count it again</button></div>)}
  </section>;
}
function OwnView({settings,onSaved}) {
  const [error,setError]=useState('');
  async function change() {
    setError('');
    try { await saveWork({action:'settings',ownView:!settings.ownView,version:settings.version}); onSaved(); } catch(e) { setError(e.message); }
  }
  return <div style={{...row,...box,padding:'10px 14px'}}>
    <button type="button" role="switch" aria-checked={settings.ownView} style={{...button,minWidth:58,textAlign:'center',...(settings.ownView?{background:'#0f7a48',borderColor:'#0f7a48',color:'#fff'}:{})}} onClick={change}>{settings.ownView?'On':'Off'}</button>
    <span style={{flex:'1 1 300px'}}><b>Everybody sees their own list</b><br/><span style={muted}>{settings.ownView?'Each person can open My tasks (My day → My work) and see their own open tasks and what lowered their Quality grade. Never another name, and never your scores for the day.':'My tasks shows only for a person with a report card or a task with a Done button.'}</span></span>
    {error && <span role="alert" style={bad}>{error}</span>}</div>;
}

// The owner's bar above the grades: one panel open at a time.
// rate = the scores for a day are given here. With the new grade they are given there (Grades5.jsx), on its own scale.
export default function WorkTasks({quality,members,today,refresh,data,history,means,rate=true}) {
  const [open,setOpen]=useState('');
  const [local,setLocal]=useState({});
  // A save shows at once. The next read of the report replaces it.
  useEffect(()=>setLocal({}),[quality]);
  const names=new Map(members.map(m=>[m.id,m.name]));
  const tasks=local.tasks??quality.tasks, events=quality.events.map(e=>local.answers?.[e.event]?{...e,...local.answers[e.event]}:e);
  const people={...quality.people};
  for(const [id,list] of Object.entries(local.ratings||{})) people[id]={...people[id],ratings:[...(people[id]?.ratings||[]).filter(r=>!list.some(n=>n.date===r.date)),...list]};
  const team=members.filter(m=>quality.people[m.id]);
  const settings=quality.settings??{version:0,ownView:false}, excused=(quality.excused||[]).filter(e=>!e.counts), confirm=quality.waiting||[];
  const waiting=events.filter(e=>e.answer==='undecided').length, missing=tasks.filter(t=>!t.rule.people.length).length;
  const tab=(key,label,extra)=><button type="button" aria-expanded={open===key} style={open===key?primary:button} onClick={()=>setOpen(open===key?'':key)}>{label}{extra?<b style={{color:open===key?'#07172b':'#fcd34d'}}> · {extra}</b>:null}</button>;
  return <div className="nt-work-tasks" style={{margin:'10px 0'}}>
    <style>{`
      .nt-work-tasks :is(input:not([type=checkbox]),select,textarea) {background:#081522 !important;color:#f1f7ff !important;border:1px solid #627d99 !important}
      .nt-work-tasks option {background:#081522;color:#f1f7ff}
      .nt-work-tasks :is(input,textarea)::placeholder {color:#bfd0e2 !important;opacity:1 !important}
      .nt-work-tasks input[type=checkbox] {width:16px;height:16px;margin:0;flex:none}
      .nt-work-tasks :focus-visible {outline:2px solid #8ad4ff !important;outline-offset:2px}
      .nt-work-tasks button {transition:none}
      .nt-score {display:grid;grid-template-columns:repeat(11,36px);grid-auto-rows:36px;gap:4px}
      @media (max-width:700px) {.nt-score {grid-template-columns:repeat(6,44px);grid-auto-rows:44px;gap:6px}}
    `}</style>
    <div style={row}>
      {tab('tasks','Tasks and rules',missing?missing+' without a person':'')}
      {rate && tab('rate','Rate the day')}
      {tab('reopened','Reopened invoices',waiting?waiting+' to answer':'')}
      {data && tab('cards','Report cards')}
      {confirm.length>0 && tab('confirm','Done, to confirm',confirm.length)}
      {excused.length>0 && tab('excused','Does not count',excused.length)}
    </div>
    {open==='tasks' && <OwnView settings={settings} onSaved={()=>refresh?.()}/>}
    {open==='cards' && <ReportCards data={data} today={today} tasks={tasks} history={history} means={means} excused={quality.excused} onChanged={refresh}/>}
    {open==='confirm' && <section aria-label="Done, to confirm" style={box}><b style={{fontSize:16}}>Done, to confirm</b><p style={{...muted,margin:'6px 0'}}>{confirm.length ? 'Until somebody answers, nobody gains or loses points.' : 'Nothing waits for an answer.'}</p>
      <Confirm list={confirm} names={names} onAnswer={(w,yes,note)=>saveWork({action:'confirm',task:w.task,day:w.day,yes,note,version:w.version}).then(()=>refresh?.())}/></section>}
    {open==='excused' && <Excused list={excused} onSaved={()=>refresh?.()}/>}
    {open==='tasks' && <TaskList tasks={tasks} members={team} names={names} today={today} hidden={quality.watched?.hidden} onSaved={list=>{setLocal({...local,tasks:list});refresh?.();}}/>}
    {open==='rate' && <DayRating people={people} members={team} today={today} onSaved={(id,rating)=>{
      setLocal({...local,ratings:{...local.ratings,[id]:[...(local.ratings?.[id]||[]).filter(r=>r.date!==rating.date),rating]}});refresh?.();}}/>}
    {open==='reopened' && <Reopened events={events} names={names} onSaved={a=>{setLocal({...local,answers:{...local.answers,[a.event]:a}});refresh?.();}}/>}
  </div>;
}

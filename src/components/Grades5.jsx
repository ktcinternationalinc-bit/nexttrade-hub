'use client';

// The new work grade of a month, 0 to 10. The owner sees everybody from the best to the worst grade, a manager the own people by name, everybody else only themselves.
// All numbers come from /api/grades, which decides who may see what. This page only shows them and sends the answers.
import { Fragment, useEffect, useRef, useState } from 'react';
import { inTurn, keepReading } from '../lib/steady-read';
import { WEIGHTS, WORDS, QUALITY, UPDATES, BONUS, FEW, FULL, PART, MEETING, MOST, STRIKE, OFFICIAL, SETTLING, DAY_SCORE, dayScore, updatesScore } from '../lib/grade5-rules';
import { DUTIES, LACKS, said, monthDays } from '../lib/grade5-jobs';
import { labels } from '../lib/work-grades';
import { CAIRO, NEW_YORK, clockName, clockTime, onClock } from '../lib/meeting-clock';
import { problemState } from '../lib/work-quality'; // v55.83-AME: how much of a problem came back
import Rules5, { teamHours } from './GradeRules5';

const C={text:'#fff',sub:'#c9d2dc',line:'#303a46',gold:'#f5b800',red:'#ff5d5d',amber:'#ffb020',green:'#3ddc97',blue:'#6cb8ff',grey:'#9aa6b4'};
const box={background:'#0b0f14',border:'1px solid '+C.line,padding:'14px 16px',marginBottom:14,borderRadius:2};
const button={background:'#000',color:C.text,border:'1px solid #5a6573',borderRadius:2,padding:'8px 12px',minHeight:36,fontSize:14,fontWeight:650,cursor:'pointer'};
const small={...button,padding:'4px 9px',minHeight:30,fontSize:13};
const quiet={...small,background:'none',border:'1px solid transparent',color:'#c9d2dc',fontWeight:500,textDecoration:'underline',padding:'4px 6px'};
const primary={background:C.gold,color:'#000',border:'1px solid '+C.gold};
const field={background:'#000',color:C.text,border:'1px solid #5a6573',borderRadius:2,padding:'8px 10px',fontSize:14,minWidth:0};
const title={fontSize:16,fontWeight:750,margin:'0 0 8px',color:C.text};
const plain={background:'none',border:0,color:C.text,padding:0,font:'inherit',textAlign:'left',cursor:'pointer'};
const head={padding:'8px 10px',textAlign:'right',color:C.sub,fontSize:12,fontWeight:650,letterSpacing:0,textTransform:'uppercase',borderBottom:'1px solid '+C.line,verticalAlign:'bottom'};
const cell={padding:'9px 10px',textAlign:'right',borderBottom:'1px solid '+C.line,fontVariantNumeric:'tabular-nums',verticalAlign:'middle'};
const left={textAlign:'left'};
const table={width:'100%',borderCollapse:'collapse'};
const list={listStyle:'none',margin:0,padding:0};
const block=color=>({display:'inline-block',background:color,color:'#000',fontSize:12,fontWeight:750,padding:'4px 8px',borderRadius:2,whiteSpace:'nowrap'});
const TONES=[C.green,C.green,C.blue,C.amber,C.red];
const toneOf=word=>TONES[WORDS.findIndex(([,w])=>w===word)]??C.grey;

// A word only stands for a grade that can be trusted.
const MISSING={messages:'Messages not read',hours:'Normal hours not read',manager:'Manager list not read',warehouse:'Warehouse numbers missing'};
const Word=({p})=>p.lacks ? <span style={block(C.amber)}>{p.lacks.length>1 ? 'Numbers missing' : MISSING[p.lacks[0]]}</span> : p.few!=null || (!p.final && !p.teamOpen) ? <span style={block(C.grey)}>Too little yet</span> : p.moving ? <span style={block(C.blue)}>First days, still moving</span> : p.teamOpen ? <span style={block(C.blue)}>Waits for the team</span> : <span style={block(toneOf(p.word))}>{p.word}</span>;
// The number underneath the quarter that always stays, and how it moved in a week: whether somebody gets better, also when the grade cannot show it yet.
const Under=({p})=>p.under ? <div style={{color:C.sub,fontSize:13,marginTop:5}}>Underneath <span style={{whiteSpace:'nowrap'}}>{one(p.under.now)}{p.under.before!=null && <b style={{color:p.under.now>p.under.before ? C.green : p.under.now<p.under.before ? C.red : C.sub}}> {plus(p.under.now-p.under.before)} in a week</b>}</span></div> : null;
const andOf=list=>list.length>1 ? list.slice(0,-1).join(', ')+' and '+list.at(-1) : list.join('');
const one=n=>n==null ? '–' : n.toFixed(1).replace('-','−');
const plus=n=>(n>0 ? '+' : n<0 ? '−' : '')+Math.abs(n).toFixed(1);
const times=(n,word)=>n+' '+word+(n===1 ? '' : 's');
const day=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'});
const monthName=m=>new Date(m+'-15T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long',year:'numeric'});
const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'});
const begun=(hours,at)=>{ const zone=/New York$/.test(hours||'') ? NEW_YORK : CAIRO; return clockTime(onClock(at,zone).time)+' '+clockName(zone); }; // on the clock of the normal hours
const moment=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const when=t=>{ const s=moment.format(t); return s.endsWith('12:00 AM') ? moment.format(t-1) : s; };     // the end of a day reads 11:59 PM of that day
const more={deposit:'Deposits answered',bill_issue_decision:'Decisions about bills',bill_lines_saved:'Bill lines saved',bill_duplicate_dismissed:'Double bills checked',vendor_credit:'Vendor credits',invoice_approved:'Invoices approved',
  invoice_confirmed:'Invoices confirmed',call:'Calls checked in',visit:'Visits checked in',papers_sent:'Papers sent',history_reconciled:'Older payments matched',wire_check_run:'Wire checks',shipping_terms:'Shipping terms set',extra_answered:'Questions about extra costs answered'};
const states={on:'Planned, entered that day',today:'Entered that day',late:'Entered later',never:'Not entered',new:'Added after its day',bare:'Added after its day, without the customer or what came of it: missing',out:'Taken off by you: missing'};
const mistakes={bill_reopened:'A checked bill was opened again',invoice_reopened:'An approved invoice was opened again',check_failed:'A check was sent back'};

export async function askGrades(body,query='') {
  const {supabase}=await import('../lib/supabase');
  const {data}=await supabase.auth.getSession();
  if(!data?.session?.access_token) throw Error('Sign in again.');
  const res=await fetch('/api/grades'+query,{method:body ? 'POST' : 'GET',cache:'no-store',headers:{Authorization:'Bearer '+data.session.access_token,...(body ? {'Content-Type':'application/json'} : {})},...(body ? {body:JSON.stringify(body)} : {})});
  const result=await res.json().catch(()=>({}));
  if(!res.ok) throw Object.assign(Error(result.error||'This could not be confirmed. Try again.'),{status:res.status});
  return result;
}

const Fold=({label,children,open})=><details open={open} style={box}><summary style={{cursor:'pointer',fontWeight:750,fontSize:16,color:C.text}}>{label}</summary><div style={{marginTop:12}}>{children}</div></details>;
// One short text and a button: a reason, an answer, what is wrong.
function Say({label,send,go,onDone,need=true,tone=primary}) {
  const [words,setWords]=useState(''), [state,setState]=useState('');
  async function press() {
    setState('busy');
    try { await go(words); onDone?.(); setWords(''); setState(''); } catch(e) { setState(e.message); }
  }
  return <span style={{display:'flex',flexWrap:'wrap',gap:8,flex:'1 1 320px'}}>
    <input aria-label={label} placeholder={label} maxLength={500} value={words} style={{...field,flex:'1 1 200px'}} onChange={e=>setWords(e.target.value)}/>
    <button type="button" disabled={state==='busy' || (need && words.trim().length<3)} style={{...button,...tone}} onClick={press}>{send}</button>
    {state && state!=='busy' && <span role="alert" style={{color:C.red,flexBasis:'100%'}}>{state}</span>}
  </span>;
}

// One job, bill, order or message behind a number, with the button that opens it and what can be done about it.
function Line({l,right,sub,below,ctx,person}) {
  const [ask,setAsk]=useState(''), {data,save,onOpen,self}=ctx, notes=data.notes.filter(n=>n.person===person && n.line===l.line), over=new Map(notes.filter(n=>n.answers).map(n=>[n.answers,n]));
  const wrong=notes.filter(n=>n.kind==='wrong').at(-1), answer=wrong && over.get(wrong.id), waits=notes.find(n=>n.kind==='waiting' && !over.has(n.id)), can=!data.closed && l.line, name=l.label;
  const close=()=>setAsk('');
  return <li style={{borderTop:'1px solid '+C.line,padding:'9px 0'}}>
    <div className="g5-line">
      <div style={{minWidth:0}}><b style={{color:C.text,overflowWrap:'anywhere'}}>{name}</b>{sub && <div style={{color:C.sub}}>{sub}</div>}</div>
      <div style={{textAlign:'right',fontWeight:750,fontVariantNumeric:'tabular-nums',color:C.text}}>{right}</div>
      <div style={{display:'flex',flexWrap:'wrap',gap:6}}>
        {l.url && <button type="button" style={small} aria-label={'Open '+name} onClick={()=>onOpen(l.url)}>Open</button>}
        {can && self && !wrong && <button type="button" aria-expanded={ask==='wrong'} style={quiet} onClick={()=>setAsk(ask==='wrong' ? '' : 'wrong')}>This is not right</button>}
        {can && self && l.open && !waits && <button type="button" aria-expanded={ask==='waiting'} style={quiet} onClick={()=>setAsk(ask==='waiting' ? '' : 'waiting')}>Waiting for somebody else</button>}
        {can && data.owner && !self && !(wrong && !answer) && <button type="button" aria-expanded={ask==='off'} style={quiet} onClick={()=>setAsk(ask==='off' ? '' : 'off')}>Does not count</button>}
      </div>
    </div>
    {below}
    {ask==='wrong' && <div style={{marginTop:8}}><Say label="What is wrong?" send="Send" onDone={close} go={words=>save({action:'wrong',month:data.month,line:l.line,name,words})}/></div>}
    {ask==='waiting' && <div style={{marginTop:8}}><Say label="For whom are you waiting, and why?" send="Stop the clock" onDone={close} go={words=>save({action:'waiting',month:data.month,line:l.line,name,words})}/></div>}
    {ask==='off' && <div style={{marginTop:8}}><Say label={l.off??'Why does it not count?'} send="Take it off" onDone={close} go={note=>save({action:'excuse',line:l.line,name,note,counts:false})}/></div>}
    {waits && <Waiting n={waits} ctx={ctx}/>}
    {wrong && <Wrong n={wrong} answer={answer} ctx={ctx}/>}
  </li>;
}
function Waiting({n,ctx,name}) {
  const [state,setState]=useState('');
  const end=async ()=>{ setState('busy'); try { await ctx.save({action:'ended',note:n.id}); } catch(e) { setState(e.message); } };
  return <div style={{marginTop:8,display:'flex',flexWrap:'wrap',gap:'6px 10px',alignItems:'center'}}><span style={block(C.blue)}>Waiting</span><span style={{color:C.sub}}>{name && <b style={{color:C.text}}>{name} · </b>}“{n.words}” · the clock stands still since {when(Date.parse(n.created_at))}</span>
    <button type="button" disabled={state==='busy'} style={small} onClick={end}>It goes on</button>{state && state!=='busy' && <span role="alert" style={{color:C.red}}>{state}</span>}</div>;
}
function Wrong({n,answer,ctx,name}) {
  const {data,save,self}=ctx;
  return <div style={{marginTop:8,borderLeft:'3px solid '+(answer ? C.grey : C.gold),paddingLeft:10}}>
    <div style={{color:C.sub}}>{name && <b style={{color:C.text}}>{name} · </b>}“{n.words}”</div>
    {answer ? <div style={{marginTop:4}}><span style={block(answer.accepted ? C.green : C.grey)}>{answer.accepted ? 'Yes, it does not count' : 'It stays'}</span>{answer.words && <span style={{color:C.sub}}> “{answer.words}”</span>}</div> :
      data.owner && !self && !data.closed ? <div style={{display:'flex',flexWrap:'wrap',gap:8,marginTop:6}}><Say label="A word to go with it, not needed" need={false} send="Yes, take it off" go={words=>save({action:'answer',note:n.id,accepted:true,words})}/><Say label="Why it stays" send="No, it stays" tone={{}} go={words=>save({action:'answer',note:n.id,accepted:false,words})}/></div> :
      <div style={{marginTop:4}}><span style={block(C.gold)}>Waits for the owner’s answer</span></div>}
  </div>;
}

const lineOf=l=>({...l,open:l.done==null && !l.skip});
const timing=l=>l.skip ? 'Not done' : l.done==null ? 'Due '+when(l.due)+' · still open' : 'Due '+when(l.due)+' · done '+when(l.done);
function Lines({items,right,sub,ctx,person,first=8}) {
  const [all,setAll]=useState(false), shown=all ? items : items.slice(0,first);
  return <><ul style={list}>{shown.map((l,i)=><Line key={l.line+i} l={lineOf(l)} right={right(l)} sub={sub(l)} ctx={ctx} person={person}/>)}</ul>
    {items.length>first && <button type="button" style={{...small,marginTop:8}} onClick={()=>setAll(!all)}>{all ? 'Show fewer' : 'Show all '+items.length}</button>}</>;
}

// How the grade adds up, to the last point.
const Below=({p})=>p.under ? <p style={{margin:'10px 0 0',color:C.sub}}>Underneath, without the quarter that always stays, this month stands at <b style={{color:C.text}}>{one(p.under.now)}</b>.{p.under.before!=null && <> A week ago it was {one(p.under.before)}: <b style={{color:p.under.now>=p.under.before ? C.green : C.red}}>{p.under.now===p.under.before ? 'no change' : plus(p.under.now-p.under.before)}</b>.</>} The grade begins to rise when this number is above the quarter.</p> : null;
function Sum({p,self}) {
  const n=p.numbers, rows=Object.entries(WEIGHTS).map(([k,w])=>[k[0].toUpperCase()+k.slice(1),one(p.parts[k])+' × '+w+'%',p.parts[k]*w/100]), scores=n.up-n.meetingPlus-n.down;
  if(n.missed) rows.push(['Missed days without an excuse',one(n.missedDays)+' × '+one(n.dayWorth),-n.missed]);
  if(n.ignored) rows.push(['Jobs left undone','',n.ignored]);
  if(n.meetings || n.meetingPlus) rows.push(['Meetings and visits of the week','',n.meetings+n.meetingPlus]);
  if(p.ratings.some(r=>!r.later)) rows.push([self ? 'Scores from the owner for single days' : 'Scores for single days',times(p.ratings.filter(r=>!r.later).length,'day'),scores]);
  const rest=p.own-rows.reduce((s,r)=>s+r[2],0);
  if(rest>.35) rows.push(['A quarter of what was earned always stays','',rest]);
  if(rest<-.35) rows.push(['The highest grade','',rest]);
  const last={...cell,fontWeight:750,color:C.text};
  return <><table style={table}><tbody>
    {rows.map(([name,how,points],i)=><tr key={name}><td style={{...cell,...left}}>{name}</td><td style={{...cell,color:C.sub,whiteSpace:'nowrap'}}>{how}</td><td style={{...cell,color:points<0 ? C.red : C.text,width:80}}>{i<3 ? one(points) : plus(points)}</td></tr>)}
    {p.team!=null && <><tr><td style={{...last,...left}}>Own work</td><td style={cell}/><td style={last}>{one(p.own)}</td></tr><tr><td style={{...cell,...left}}>Average of the team</td><td style={{...cell,color:C.sub}}>{one(p.own)} × 80% + {one(p.team)} × 20%</td><td style={cell}>{one(p.team)}</td></tr></>}
    <tr><td style={{...last,...left,borderBottom:0}}>Together, out of 100</td><td style={{...cell,borderBottom:0,color:C.sub}}>shown as {one(p.shown)} out of 10</td><td style={{...last,borderBottom:0,fontSize:17}}>{one(p.total)}</td></tr>
  </tbody></table><Below p={p}/></>;
}
function QualityPart({p,ctx}) {
  const [open,setOpen]=useState(''), q=p.quality, extra=q.share||0, of=w=>Math.round(w*(1-extra/100)), rows=[...(extra>0 ? [['Customer updates',Math.round(extra),q.updates]] : []),['Own jobs, on time',of(QUALITY.jobs),q.jobs],['Tickets',of(QUALITY.tickets),q.tickets],['Messages and alerts answered',of(QUALITY.answers),q.answers],['Work done right',of(QUALITY.correct),q.correct,q.checks>0 && q.good+' of '+times(q.checks,'check')]];
  const notes=[extra>0 && extra<UPDATES.share-.05 && 'Customer updates are '+UPDATES.share+'% of a whole month. The rule began on '+said(UPDATES.from)+', so here they are '+one(extra)+'%.',q.there<100 && 'Quality counts for the days somebody was there: '+q.there+'%.',q.extra>0 && 'Extra credit '+plus(q.extra)+' for the daily log, days planned ahead and jobs finished early.',q.checks>0 && q.checks<FEW && 'Work done right: '+times(q.checks,'check')+' so far, so it weighs '+one(q.correctWeight)+' instead of '+QUALITY.correct+'. From '+FEW+' checks on it counts in full.',
    q.lost>0 && 'Problems, unopened and unanswered messages '+plus(-q.lost)+'. All problems of one day together never cost more than '+STRIKE.day+' points of it.',
    q.free!=null && p.parts.quality<q.free-.05 && 'Quality is never more than 40 above Productivity: '+one(q.free)+' becomes '+one(p.parts.quality)+'.'].filter(Boolean);
  return <><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:1,background:C.line,border:'1px solid '+C.line,marginBottom:10}}>
    {rows.map(([name,w,x,from])=><div key={name} style={{background:'#000',padding:'9px 11px'}}><div style={{color:C.sub,fontSize:13}}>{name} · {w}%</div><b style={{fontSize:20,fontVariantNumeric:'tabular-nums'}}>{x==null ? 'None' : one(x)}</b>{x!=null && from && <span style={{color:C.sub,fontSize:13}}> · {from}</span>}</div>)}</div>
    {notes.map(n=><p key={n} style={{margin:'0 0 6px',color:C.sub}}>{n}</p>)}
    {p.duties.length>0 && <table style={{...table,tableLayout:'fixed',marginTop:6}}><thead><tr><th style={{...head,...left}}>Responsibility</th><th style={{...head,width:86}}>In time</th><th style={{...head,width:70}}>Score</th></tr></thead><tbody>
      {[...p.duties].sort((a,b)=>a.score-b.score).map(d=><Fragment key={d.k}><tr><td style={{...cell,...left}}>{d.lines.length ? <button type="button" aria-expanded={open===d.k} style={{...plain,fontWeight:700}} onClick={()=>setOpen(open===d.k ? '' : d.k)}>{open===d.k ? '− ' : '+ '}{d.name}</button> : d.name}<div style={{color:C.sub,fontSize:13}}>{DUTIES[d.k]?.limit}</div></td>
        <td style={cell}>{d.plus} of {d.n}</td><td style={{...cell,fontWeight:750,color:d.score>=80 ? C.green : d.score>=60 ? C.text : C.red}}>{one(d.score)}</td></tr>
        {open===d.k && <tr><td colSpan={3} style={{...cell,...left,paddingLeft:18}}><Lines items={d.lines} ctx={ctx} person={p.id} right={l=>plus(l.p)} sub={timing}/></td></tr>}</Fragment>)}
    </tbody></table>}</>;
}
// 4 customers a day: who was written about, day by day.
function Updates({p,ctx}) {
  const {days,today}=p.updates, {data,onOpen}=ctx;
  const customers=u=>u.list.length>0 && <div style={{display:'grid',gridTemplateColumns:'74px minmax(0,1fr) 64px',maxWidth:460,gap:'6px 10px',alignItems:'center',margin:'6px 0 2px'}}>{u.list.map((c,i)=><Fragment key={i}><span style={{color:C.sub,whiteSpace:'nowrap',fontVariantNumeric:'tabular-nums'}}>{clock.format(c.at)}</span><span style={{color:C.text,overflowWrap:'anywhere'}}>{c.name||'A customer'}</span><span>{c.name && <button type="button" style={small} aria-label={'Open '+c.name} onClick={()=>onOpen(c.url)}>Open</button>}</span></Fragment>)}</div>;
  const alike=u=>{ const n=Math.max(0,...u.list.map(c=>c.same||0)); return n>1 && <div style={{margin:'6px 0 2px'}}><span style={block(C.amber)}>Same words to {n} customers</span><span style={{color:C.sub}}> Only you see this. It costs nothing by itself.</span></div>; };
  return <><p style={{margin:'0 0 8px',color:C.sub}}>{UPDATES.day} customers every workday, {updatesScore(1)} points each. A day without one is 0. A missed day is left out, it has its own minus. Several notes about one customer on one day are one update.</p>
    {today && <div style={{borderLeft:'3px solid '+(today.n>=UPDATES.day ? C.green : C.gold),padding:'2px 0 2px 12px',margin:'0 0 12px'}}><b>Today so far: {today.n} of {UPDATES.day}</b><span style={{color:C.sub}}> · counts when the day is over</span>{customers(today)}</div>}
    <ul style={list}>{[...days].reverse().map(u=><Line key={u.line} l={{line:u.missed ? undefined : u.line,label:day(u.date),skip:true}} right={u.missed ? '–' : u.score+' of 100'} sub={u.missed ? 'Missed day, not counted here' : u.n ? u.n+(u.n>UPDATES.day ? ' updates, '+UPDATES.day+' are enough' : ' of '+UPDATES.day) : 'No update'} below={<>{customers(u)}{alike(u)}</>} ctx={ctx} person={p.id}/>)}</ul>
    {!days.length && !today && <p style={{margin:0,color:C.sub}}>{data.closed ? 'Nothing was due.' : 'Nothing yet.'}</p>}</>;
}
function Undone({p,ctx}) {
  const soon=p.ignored.soon.flatMap(g=>g.jobs), costs=[...new Map(p.ignored.weeks.flatMap(g=>g.jobs.map(j=>[j.line,{...j,g:g.name}]))).values()];
  const {from,next}=ctx.data.weeks||{}, notes=[from && 'The first week began on '+day(from)+': a week belongs to the month of its Saturday, so nothing is lost between two months and nothing counts twice.',next && 'What was due from '+day(next)+' on counts in the first week of the next month.'].filter(Boolean);
  return <>{notes.map(n=><p key={n} style={{margin:'0 0 8px',color:C.sub}}>{n}</p>)}{p.ignored.weeks.length>0 && <><table style={{...table,tableLayout:'fixed',marginBottom:12}}><thead><tr><th style={{...head,...left}}>Every Saturday</th><th style={{...head,width:110}}>Not done</th><th style={{...head,width:76}}>Points</th></tr></thead><tbody>
    {p.ignored.weeks.map(w=><tr key={w.k+w.week}><td style={{...cell,...left}}>{w.name}<span style={{color:C.sub}}> · week {w.week+1}</span></td><td style={cell}>{w.bad} of {w.n}</td><td style={{...cell,color:C.red}}>{plus(w.points)}</td></tr>)}</tbody></table>
    <Lines items={costs} ctx={ctx} person={p.id} right={()=>''} sub={l=>l.g+' · '+timing(l)}/></>}
    {soon.length>0 && <div style={{marginTop:14}}><b style={{color:C.amber}}>Costs nothing yet · {soon.length}</b><p style={{margin:'2px 0 6px',color:C.sub}}>Late, but less than 7 days. Finished in those 7 days they never come off the grade.</p><Lines items={soon} ctx={ctx} person={p.id} first={5} right={()=>''} sub={timing}/></div>}</>;
}
function Week({p,ctx}) {
  return p.weeks.map(w=><div key={w.from} style={{borderTop:'1px solid '+C.line,padding:'9px 0'}}><b>{said(w.from)} to {said(w.to)}</b> · {w.need} needed · <b style={{color:w.points+w.plus<0 ? C.red : C.green}}>{plus(w.points+w.plus)}</b><span style={{color:C.sub}}>{[[w.late,'entered later'],[w.added,w.added===1 ? 'added after its day' : 'added after their day'],[w.missing,'missing']].filter(([n])=>n>0).map(([n,what])=>' · '+n+' '+what).join('')}</span>
    <ul style={list}>{w.list.map(m=><Line key={m.id} l={meetLine(m,ctx.self)} right="" sub={day(m.date)+' · '+states[m.state]} ctx={ctx} person={p.id}/>)}</ul></div>);
}
// A meeting the owner takes off is missing, and its time does not count either. Where it is missing already there is nothing to take off. The person has no
// "This is not right" here: a line the owner agrees with is taken off, and that would make the meeting missing.
const meetLine=(m,self)=>({line:self || !['on','today','late','new'].includes(m.state) ? undefined : m.line,label:m.kind[0].toUpperCase()+m.kind.slice(1)+(m.title ? ' · '+m.title : ''),url:'/?meet='+m.id,off:'Why? Then it is missing'});
const linkOf=line=>{ const m=/^alert\|(TKT|WIRE):([0-9a-f-]{36})/i.exec(line); return m ? '/?'+m[1].toLowerCase()+'='+m[2].toLowerCase() : undefined; };
const waited=n=>n<60 ? times(n,'minute') : one(n/60)+' hours';
function Answers({p,ctx}) {
  return <Lines items={p.messages.map(m=>({...m,url:linkOf(m.line),due:0,skip:!m.pending}))} ctx={ctx} person={p.id} right={m=>m.score+' of 100'} sub={m=>day(m.date)+' · '+(m.pending ? 'still open after ' : 'answered after ')+waited(m.minutes)+' of work time'}/>;
}
const lateDays=t=>[t.late>0 && times(t.late,'workday')+' late',t.silent>0 && !t.closed && 'no update for '+times(t.silent,'workday'),t.closed && 'closed'].filter(Boolean).join(' · ')||'updates too rare';
function Tickets({p,ctx}) {
  return <Lines items={p.tickets.map(t=>({...t,due:0,done:t.closed ? 1 : null}))} ctx={ctx} person={p.id} right={t=>t.score+' of 100'} sub={t=>(t.due ? 'Due '+said(t.due)+' · ' : '')+lateDays(t)}/>;
}
function Right({p,ctx}) {
  return <ul style={list}>{[...p.problems.map(x=>({line:x.line,label:x.label,date:x.date,what:'A problem the owner wrote about'+(x.back || x.waits ? ' · '+problemState(x) : ''),cost:x.cost,later:x.later})),...p.bad.map(b=>({line:b.key ? 'mistake|'+b.key : '',label:b.label,date:b.date,what:mistakes[b.kind]??'Not right',later:b.later,url:b.bill ? '/?bill='+b.bill : undefined}))]
    .map((b,i)=><Line key={b.line+i} l={b} right={b.later ? '–' : b.cost==null ? 'Mistake' : '−'+Math.round(b.cost*10)/10} sub={b.what+' · '+day(b.date)+(b.later ? ' · counts when the day is over' : '')} ctx={ctx} person={p.id}/>)}</ul>;
}
const fullDay=d=>(d.part ? PART : FULL).signed;
// Why the hours outside count only in part: the normal hours of that day were not all worked.
export const coveredWords=d=>d.beyond>0 && d.covered<fullDay(d)-.05 ? ' They count as far as the normal hours were worked that day, here '+one(d.covered)+' of '+fullDay(d)+'.' : '';
function Days({p}) {
  const [open,setOpen]=useState('');
  return <div className="g5-daybox" style={{overflowX:'auto'}}>{p.owed>0 && <p style={{margin:'0 0 8px'}}><span style={block(C.red)}>{times(p.owed,'day')} of 5 hours missing so far</span></p>}<table className="g5-days" style={table}><thead><tr>{['Day','Hours','Attendance','Productivity','Extra'].map((h,i)=><th key={h} className={i===4 ? 'g5-word' : undefined} style={{...head,...(i ? {} : left)}}>{h}</th>)}</tr></thead><tbody>
    {[...p.days].reverse().map(d=>d.vacation ? <tr key={d.date}><td style={{...cell,...left}}>{day(d.date)}</td><td colSpan={4} style={{...cell,...left,color:C.sub}}>Vacation</td></tr> :
      d.missed ? <tr key={d.date}><td style={{...cell,...left}}>{day(d.date)}</td><td colSpan={4} style={{...cell,...left}}><span style={block(C.red)}>Missed, no excuse</span></td></tr> :
      <Fragment key={d.date}><tr><td style={{...cell,...left}}><button type="button" aria-expanded={open===d.date} style={{...plain,fontWeight:700,whiteSpace:'nowrap'}} onClick={()=>setOpen(open===d.date ? '' : d.date)}>{open===d.date ? '− ' : '+ '}{day(d.date)}</button>{d.off && <div style={{color:C.green,fontSize:13}}>{d.more ? 'More than the days owed, extra' : 'Day off, extra'}</div>}{!d.off && d.onTime<100 && <div style={{color:C.amber,fontSize:13}}>Late{d.first ? ' · '+begun(p.hours,d.first) : ''}</div>}</td>
        <td style={cell}>{one(d.signed)} h{d.away>0 && ' + '+one(d.away)+' away'}{d.worked!=null && <div style={{color:C.sub,fontSize:13}}>{one(d.worked)} active</div>}{d.beyond>0 && <div style={{color:C.green,fontSize:13}}>{one(d.beyond)} outside</div>}</td><td style={cell}>{d.off ? plus(d.a) : one(d.a)}{d.bonus>0 && <div style={{color:C.green,fontSize:13}}>+{one(d.bonus)} extra</div>}</td><td style={cell}>{d.off ? plus(d.p) : one(d.p)}</td><td className="g5-word" style={{...cell,color:C.sub,fontSize:13}}>{[d.log && 'Log',d.planned && 'Planned',d.fast?.early>0 && d.fast.early+' early'].filter(Boolean).join(' · ')||'–'}</td></tr>
      {open===d.date && <tr><td colSpan={5} style={{...cell,...left,paddingLeft:18}}>{(d.bonus>0 || d.beyond>0) && <p style={{margin:'0 0 6px'}}><b style={{color:C.green}}>+{one(d.bonus)}</b> for this day: {one(d.bonus/BONUS)} extra hours, above {fullDay(d)} or outside the normal hours.{d.beyond>0 && ' Active outside the normal hours'+(p.hours ? ', '+p.hours : '')+': '+one(d.beyond)+' h.'}{coveredWords(d)} An hour gives {BONUS} and counts once, at most {MOST} a day.</p>}{d.slots.length ? <><div style={{color:C.sub,fontSize:13}}>New York time</div>{d.slots.map(s=><div key={s.at} style={{display:'grid',gridTemplateColumns:'84px minmax(0,1fr) 92px',gap:8,padding:'3px 0'}}><span style={{color:C.sub}}>{clock.format(s.at)}</span><span>{Object.entries(s.what).map(([k,n])=>n+' '+(more[k]??labels[k]??k)).join(', ')||'At a visit or a meeting'}</span><span style={{textAlign:'right'}}>{one(s.kept)}{s.raw>s.kept && <span style={{color:C.sub}}> of {one(s.raw)}</span>}</span></div>)}
        <p style={{color:C.sub,margin:'6px 0 0'}}>{one(d.kept)} points of {(d.part ? PART : FULL).points} for a full day, spread over {times(d.blocks,'different hour')}. At most 5 points count in any 60 minutes. Work without a recorded minute stands at a time the person was active.{d.off ? (d.more ? ' Work on days above the ones owed only adds' : ' Work on a day off only adds')+': it is shared over the workdays so far.' : ''}</p></> : <span style={{color:C.sub}}>No recorded work.</span>}</td></tr>}</Fragment>)}
  </tbody></table></div>;
}
// The owner's own score for one day. It needs a reason, and the person reads it.
function Score({p,ctx}) {
  const {data,save}=ctx, last=data.today<data.to ? data.today : data.to, [date,setDate]=useState(last), [score,setScore]=useState(''), was=p.ratings.find(r=>r.date===date), switched=data.settings.switched, middle=date<OFFICIAL;   // the day decides the scale
  const worth=score==='' ? 0 : dayScore(date,Number(score))/ctx.workdays/10;
  return <><p style={{margin:'0 0 8px',color:C.sub}}>{middle ? 'For a day in December 5 is the middle: it changes nothing.' : '6 and 7 change nothing. 10 helps as much as 0 hurts.'} No score changes nothing.</p>
    <div style={{display:'flex',flexWrap:'wrap',gap:8,alignItems:'center'}}><input type="date" aria-label="Day" min={data.from} max={last} value={date} style={{...field,colorScheme:'dark'}} onChange={e=>setDate(e.target.value)}/>
      <select aria-label={'Score for '+p.name} value={score} style={field} onChange={e=>setScore(e.target.value)}><option value="">Score</option>{DAY_SCORE.map((x,i)=><option key={i} value={i}>{i}</option>)}</select>
      {score!=='' && <Say label={switched ? 'Reason, '+p.name+' reads it' : 'Reason, only you read it'} send={was ? 'Change the score' : 'Save the score'} go={note=>save({action:'score',person:p.id,day:date,score:Number(score),note,version:was?.version??0})} onDone={()=>setScore('')}/>}</div>
    {score!=='' && <p style={{margin:'8px 0 0',color:C.sub}}>{worth ? 'This moves the grade of the month by '+(worth>0 ? '+' : '−')+Math.abs(worth).toFixed(2)+' out of 10.' : 'This changes nothing.'}{was ? ' The score of that day is '+was.score+' now.' : ''}</p>}</>;
}
const Ratings=({p})=><ul style={list}>{p.ratings.map(r=><li key={r.date} style={{borderTop:'1px solid '+C.line,padding:'8px 0'}}><b>{day(r.date)}</b> · {r.score} of 10 · <b style={{color:r.worth<0 ? C.red : C.green}}>{plus(r.worth)}</b>{r.later && <span style={{color:C.sub}}> · counts when the day is over</span>}{r.note && <div style={{color:C.sub}}>“{r.note}”</div>}</li>)}</ul>;

export function Person({p,ctx}) {
  const {data,self}=ctx, wide={...box,marginBottom:12}, whole=data.notes.filter(n=>n.person===p.id && n.kind==='wrong' && !n.line);
  const [ask,setAsk]=useState(false);
  const part=(name,number,children,open)=><details open={open} style={wide}><summary style={{cursor:'pointer',display:'flex',flexWrap:'wrap',gap:10,fontWeight:750,fontSize:16}}><span style={{flex:'1 1 160px'}}>{name}</span><span style={{fontVariantNumeric:'tabular-nums'}}>{number}</span></summary><div style={{marginTop:12}}>{children}</div></details>;
  const waiting=data.notes.filter(n=>n.person===p.id && n.kind==='waiting' && !data.notes.some(x=>x.answers===n.id));
  return <div style={{display:'grid',gridTemplateColumns:'minmax(0,1fr)'}}>
    {p.lacks && <p style={{margin:'0 0 12px'}}><span style={block(C.amber)}>Not final</span><span style={{color:C.sub}}> The Hub could not read {andOf(p.lacks.map(k=>LACKS[k]))} right now, so {p.lacks.length>1 ? 'they are' : 'that is'} missing here. This grade has no place until then, and the month cannot close without it.</span></p>}
    {!p.lacks && p.few==null && p.moving && <p style={{margin:'0 0 12px'}}><span style={block(C.blue)}>First days, still moving</span><span style={{color:C.sub}}> In the first {SETTLING} workdays of a month one single day moves the number a lot. Nobody has a place until then.</span></p>}
    {!p.lacks && p.teamOpen && <p style={{margin:'0 0 12px'}}><span style={block(C.blue)}>Waits for the team</span><span style={{color:C.sub}}> This is the own work alone. The average of the team is 20% of a manager’s grade, and {p.teamWaits?.length ? andOf(p.teamWaits)+(p.teamWaits.length>1 ? ' have' : ' has')+' no final grade yet' : 'one grade of the team is not final yet'}. Until then it has no place.</span></p>}
    {!p.lacks && (p.few!=null || (!p.teamOpen && !p.final)) && <p style={{margin:'0 0 12px'}}><span style={block(C.grey)}>Too little yet</span><span style={{color:C.sub}}> {p.few!=null ? 'A grade needs at least '+FEW+' checked jobs, tickets and messages, so far there '+(p.few===1 ? 'is 1' : 'are '+p.few)+'.' : 'Too little can be measured so far.'} The number is shown, but it has no place.</span></p>}
    <div style={wide}><h4 style={title}>How this grade is made</h4><Sum p={p} self={self}/></div>
    {waiting.length>0 && <div style={wide}><h4 style={title}>Waiting for somebody else</h4>{waiting.map(n=><Waiting key={n.id} n={n} name={n.name} ctx={ctx}/>)}</div>}
    {part('Quality',one(p.parts.quality),<QualityPart p={p} ctx={ctx}/>)}
    {p.updates && part('Customer updates, day by day',p.updates.days.length ? one(p.quality.updates) : 'Today '+p.updates.today.n+' of '+UPDATES.day,<Updates p={p} ctx={ctx}/>)}
    {(p.ignored.weeks.length>0 || p.ignored.soon.length>0) && part('Jobs left undone',p.ignored.points ? plus(p.ignored.points) : 'nothing yet',<Undone p={p} ctx={ctx}/>)}
    {p.weeks.length>0 && part('Meetings and visits, week by week',plus(p.numbers.meetings+p.numbers.meetingPlus),<Week p={p} ctx={ctx}/>)}
    {p.tickets.length>0 && part('Tickets',p.quality.tickets==null ? '–' : one(p.quality.tickets),<Tickets p={p} ctx={ctx}/>)}
    {p.messages.length>0 && part('Messages and alerts answered late',p.messages.length+' of '+p.answered,<Answers p={p} ctx={ctx}/>)}
    {(p.bad.length>0 || p.problems.length>0) && part('Not right',[...p.bad,...p.problems].filter(x=>!x.later).length,<Right p={p} ctx={ctx}/>)}
    {part('Day by day: attendance and productivity',one(p.parts.attendance)+' and '+one(p.parts.productivity),<Days p={p}/>)}
    {p.ratings.length>0 && part('Scores for single days',p.ratings.length,<Ratings p={p}/>)}
    {data.owner && !self && !data.closed && <div style={wide}><h4 style={title}>Give a score for one day</h4><Score key={data.month} p={p} ctx={ctx}/></div>}
    {self && !data.closed && !whole.length && <div><button type="button" aria-expanded={ask} style={button} onClick={()=>setAsk(!ask)}>Something else is not right</button>{ask && <div style={{marginTop:8}}><Say label="What is wrong?" send="Send" onDone={()=>setAsk(false)} go={words=>ctx.save({action:'wrong',month:data.month,line:'',name:'The whole grade',words})}/></div>}</div>}
    {whole.map(n=><Wrong key={n.id} n={n} answer={data.notes.find(x=>x.answers===n.id)} ctx={ctx}/>)}
  </div>;
}

// Everybody of this page in one list. For the owner: the best first.
function Ranking({data,open,setOpen,ctx}) {
  const {people,owner}=data, asked=p=>data.notes.filter(n=>n.person===p.id && n.kind==='wrong' && !data.notes.some(x=>x.answers===n.id)).length;
  const number=(n,color)=><div role="cell" className="g5-wide" style={{color:n<0 ? C.red : n>0 && color ? C.green : C.text}}>{color ? (n ? plus(n) : '–') : one(n)}</div>;
  return <div role="table" aria-label={owner ? 'Best to worst' : 'By name'} style={{borderTop:'1px solid '+C.line}}>
    <div role="row" className={'g5-row g5-head'+(owner ? ' g5-first' : '')}>{owner && <div role="columnheader">#</div>}<div role="columnheader">Name</div><div role="columnheader" className="g5-right">Grade</div><div role="columnheader" className="g5-word">In words</div>
      {[['Quality','40%'],['Productivity','30%'],['Attendance','30%'],['Missed','days'],['Jobs','undone'],['Meetings',''],[owner ? 'Your' : 'Day','scores']].map(([a,b])=><div key={a} role="columnheader" className="g5-wide">{a}<br/>{b}</div>)}</div>
    {people.map(p=><div key={p.id} role="rowgroup" style={{borderTop:'1px solid '+C.line}}>
      <div role="row" className={'g5-row'+(owner ? ' g5-first' : '')} style={{background:open===p.id ? '#141b24' : undefined}}>
        {owner && <div role="cell" style={{color:C.gold,fontWeight:750,fontSize:17}}>{p.place??'–'}</div>}
        <div role="cell"><button type="button" aria-expanded={open===p.id} style={{...plain,fontWeight:750,fontSize:15}} onClick={()=>setOpen(open===p.id ? null : p.id)}>{open===p.id ? '− ' : '+ '}{p.name}</button><div className="g5-under"><Word p={p}/><Under p={p}/></div>
          {asked(p)>0 && <div style={{marginTop:4}}><span style={block(C.gold)}>{times(asked(p),'question')}</span></div>}</div>
        <div role="cell" className="g5-right" style={{fontSize:26,lineHeight:1,fontWeight:750,color:p.final && !p.moving ? C.text : C.grey}}>{one(p.shown)}</div><div role="cell" className="g5-word"><Word p={p}/><Under p={p}/></div>
        {number(p.parts.quality)}{number(p.parts.productivity)}{number(p.parts.attendance)}{number(-p.numbers.missed,true)}{number(p.numbers.ignored,true)}{number(p.numbers.meetings+p.numbers.meetingPlus,true)}{number(p.numbers.up-p.numbers.meetingPlus-p.numbers.down,true)}
      </div>
      {open===p.id && <div style={{padding:'12px 0 2px'}}><Person p={p} ctx={ctx}/></div>}</div>)}
  </div>;
}

export function Settings({data,save}) {
  const s=data.settings, [state,setState]=useState(''), [managed,setManaged]=useState(s.managed), [callers,setCallers]=useState(s.duties.crm||[]), [pick,setPick]=useState(''), nameOf=id=>data.names.find(n=>n.id===id)?.name??'Somebody', people=data.names.filter(n=>s.team.includes(n.id) || n.id===s.manager);
  const go=async body=>{ setState('busy'); try { await save({action:'settings',version:s.version,...body}); setState(''); } catch(e) { setState(e.message); } }, busy=state==='busy';
  const shows=[['owner','Only me','A trial. Nobody else sees any grade.'],['managers','Me and the manager','The manager sees the own people by name, without places and without your reasons.'],['all','Everybody sees the own grade','Each person sees only themselves, with every line behind the number. Your day scores are part of it. Notes you wrote before the switch stay hidden.']];
  return <><h4 style={title}>Who sees the new grade</h4><div style={{display:'grid',gap:8,marginBottom:16}}>{shows.map(([k,name,what])=><label key={k} style={{display:'flex',gap:10,alignItems:'flex-start',cursor:'pointer'}}><input type="radio" name="g5-show" checked={(pick||s.show)===k} disabled={busy} onChange={()=>setPick(k)}/><span><b>{name}</b><br/><span style={{color:C.sub}}>{what}</span></span></label>)}
      {pick && pick!==s.show && <div><button type="button" disabled={busy} style={{...button,...primary}} onClick={()=>go({show:pick})}>Save: {shows.find(([k])=>k===pick)[1]}</button></div>}</div>
    <h4 style={title}>The team of {nameOf(s.manager)}</h4><p style={{margin:'0 0 8px',color:C.sub}}>Their average is 20% of the manager’s grade.</p>
    <div style={{display:'flex',flexWrap:'wrap',gap:'8px 18px',alignItems:'center',marginBottom:16}}>{people.filter(n=>n.id!==s.manager).map(n=><label key={n.id} style={{display:'flex',gap:8,alignItems:'center',cursor:'pointer'}}><input type="checkbox" checked={managed.includes(n.id)} onChange={e=>setManaged(e.target.checked ? [...managed,n.id] : managed.filter(x=>x!==n.id))}/>{n.name}</label>)}
      <button type="button" disabled={busy || String([...managed].sort())===String([...s.managed].sort())} style={{...button,...primary}} onClick={()=>go({managed})}>Save the team</button></div>
    <h4 style={title}>Meetings and visits every week</h4><div style={{display:'flex',gap:8,alignItems:'center',marginBottom:16}}><select aria-label="Meetings a week" value={s.weekly} disabled={busy} style={field} onChange={e=>go({weekly:Number(e.target.value)})}>{Array.from({length:11},(x,i)=><option key={i}>{i}</option>)}</select><span style={{color:C.sub}}>for whoever answers for meetings</span></div>
    <h4 style={title}>Normal hours</h4><p style={{margin:'0 0 8px',color:C.sub}}>Active work outside your normal hours: +{BONUS} for the day per hour, at most {MOST}. Being on time is measured from the first of them.</p>
    <p style={{margin:'0 0 8px'}}><b>{teamHours}</b> for everybody, unless you gave somebody other hours. Only a super admin can. To change them: open Calendar, press the name under “Working hours”, choose from and to, press “Save the hours”. New hours count from the next day, the days before keep the old ones.</p>
    {people.some(n=>s.hours?.[n.id]) ? <table style={{...table,tableLayout:'fixed',marginBottom:16}}><tbody>{people.filter(n=>s.hours?.[n.id]).map(n=><tr key={n.id}><td style={{...cell,...left}}>{n.name}, own hours</td><td style={{...cell,...left,width:'56%'}}>{s.hours[n.id]}</td></tr>)}</tbody></table> : <p style={{margin:'0 0 16px',color:s.hoursUnread ? C.amber : C.sub}}>{s.hoursUnread ? 'The saved hours could not be read right now.' : 'Nobody has other hours.'}</p>}
    <h4 style={title}>{UPDATES.day} customer updates every workday</h4><p style={{margin:'0 0 8px',color:C.sub}}>Whoever is ticked owes them. They are {UPDATES.share}% of that person’s Quality. A change counts from {day(s.nextUpdates)}, the days before it stay as they are.</p>
    <div style={{display:'flex',flexWrap:'wrap',gap:'8px 18px',alignItems:'center',marginBottom:16}}>{people.map(n=><label key={n.id} style={{display:'flex',gap:8,alignItems:'center',cursor:'pointer'}}><input type="checkbox" checked={callers.includes(n.id)} onChange={e=>setCallers(e.target.checked ? [...callers,n.id] : callers.filter(x=>x!==n.id))}/>{n.name}</label>)}
      <button type="button" disabled={busy || String([...callers].sort())===String([...(s.duties.crm||[])].sort())} style={{...button,...primary}} onClick={()=>go({duty:'crm',people:callers})}>Save who owes updates</button></div>
    <h4 style={title}>Who answers for what</h4><p style={{margin:'0 0 8px',color:C.sub}}>The rules stay the same for a whole month. A change counts from {day(s.next)}.</p>
    <table style={{...table,tableLayout:'fixed'}}><tbody>{Object.entries(DUTIES).filter(([k])=>!['calendar','calls','crm'].includes(k)).map(([k,d])=><tr key={k}><td style={{...cell,...left}}>{d.name}</td><td style={{...cell,...left,width:'46%'}}><select aria-label={d.name} disabled={busy} value={(s.duties[k]||[]).join()} style={{...field,width:'100%'}} onChange={e=>go({duty:k,people:e.target.value ? e.target.value.split(',') : []})}>
      <option value="">Nobody</option>{(s.duties[k]||[]).length>1 && <option value={s.duties[k].join()}>{s.duties[k].map(nameOf).join(' and ')}</option>}{people.map(n=><option key={n.id} value={n.id}>{n.name}</option>)}</select></td></tr>)}</tbody></table>
    {state && !busy && <p role="alert" style={{color:C.red}}>{state}</p>}</>;
}

// self = only my own grade (My tasks). onShown tells the page around it whether the new grade is what people see now.
export default function Grades5({self=false,onOpen=()=>{},onShown,first}) {
  const [data,setData]=useState(first??null), [error,setError]=useState(null), [month,setMonth]=useState(''), [open,setOpen]=useState(null), [loading,setLoading]=useState(false), [at,setAt]=useState(null), stop=useRef(null), wanted=useRef('');
  // One long reading at a time. When one fails, the grades already here stay, and it is tried again by itself.
  const load=m=>new Promise(settled=>{
    wanted.current=m;
    stop.current?.();
    setLoading(true);
    const halt=keepReading({read:gone=>inTurn(()=>askGrades(null,'?month='+(m||'')+(self ? '&me=1' : '')),{rank:2,gone}),
      onData:(d,read)=>{ setData(d); setAt(read); setError(null); setLoading(false); onShown?.(!!d.sees && !!d.ready && (self || d.settings ? d.settings?.show!=='owner' : true)); settled(); },
      onFail:(e,fails)=>{ const refused=[401,403].includes(e.status); if(refused) setData(null); setError({text:e.message,fails,refused}); setLoading(false); settled(); }}); // no access any more: no grade stays on the screen
    stop.current=()=>{ halt(); settled(); };
  });
  useEffect(()=>{ load(''); return ()=>stop.current?.(); },[]); // eslint-disable-line react-hooks/exhaustive-deps
  const save=async body=>{ await askGrades(body); await load(wanted.current); };   // the month that is open when the save is through
  if(!data) return error && !self ? error.refused ? <div style={{...box,color:C.sub}} role="alert">{error.text}</div> :
    <div style={{...box,color:error.fails>2 ? C.amber : C.sub}} role="status">{error.fails>2 ? 'The grades could not be read just now. Nothing is lost. The Hub tries again every minute.' : 'The grades take longer than usual. The Hub keeps trying by itself.'} <button type="button" disabled={loading} style={small} onClick={()=>load(month)}>{loading ? 'Reading…' : 'Try now'}</button></div> : null;
  if(!data.sees) return null;
  if(!data.ready) return <div style={{...box,color:C.sub}}>The new work grade, 0 to 10, is built. It starts when its tables are there.</div>;
  const {owner,people}=data, all=owner && !self, me=people[0], workdays=monthDays(data.from), ctx={data,save,onOpen,self,workdays};
  const questions=all ? data.notes.filter(n=>n.kind==='wrong' && !data.notes.some(x=>x.answers===n.id)) : [], nameOf=id=>people.find(p=>p.id===id)?.name??'';
  return <section className="nt-grades5" aria-label={self ? 'My grade' : 'Work grades, 0 to 10'} style={{containerType:'inline-size',background:'#000',color:C.text,fontSize:14,lineHeight:1.5,...(self ? {} : {border:'1px solid '+C.line,padding:'16px 18px',marginBottom:18,borderRadius:2})}}>
    <style>{`.nt-grades5 .g5-under{display:none;margin-top:5px}.nt-grades5 :is(th,td){letter-spacing:0 !important}.nt-grades5 .g5-row{display:grid;grid-template-columns:minmax(150px,1fr) 70px 200px repeat(7,92px);gap:0 8px;align-items:center;padding:12px 10px;font-variant-numeric:tabular-nums}.nt-grades5 .g5-row.g5-first{grid-template-columns:30px minmax(150px,1fr) 70px 200px repeat(7,92px)}.nt-grades5 .g5-head{color:#c9d2dc;font-size:12px;font-weight:650;line-height:1.3;align-items:end;padding:8px 10px;background:#0b0f14}.nt-grades5 :is(.g5-wide,.g5-right){text-align:right}.nt-grades5 .g5-word{padding-left:14px}.nt-grades5 .g5-line{display:grid;grid-template-columns:minmax(0,1fr) 84px 330px;gap:6px 14px;align-items:start}
.nt-grades5 :is(input:not([type=checkbox]):not([type=radio]),select){background:#000 !important;color:#fff !important}.nt-grades5 input::placeholder{color:#c9d2dc !important;opacity:1 !important}.nt-grades5 :is(input[type=checkbox],input[type=radio]){accent-color:#f5b800;width:18px;height:18px;flex:none}
.nt-grades5 button:disabled{opacity:.5;cursor:default}.nt-grades5 :focus-visible{outline:2px solid #f5b800 !important;outline-offset:2px}
@container(max-width:1190px){.nt-grades5 .g5-word{display:none}.nt-grades5 .g5-under{display:block}.nt-grades5 .g5-row{grid-template-columns:minmax(140px,1fr) 60px repeat(7,84px);gap:0 6px}.nt-grades5 .g5-row.g5-first{grid-template-columns:28px minmax(140px,1fr) 60px repeat(7,84px)}}
@container(max-width:880px){.nt-grades5 .g5-wide{display:none}.nt-grades5 .g5-row{grid-template-columns:minmax(0,1fr) 70px}.nt-grades5 .g5-row.g5-first{grid-template-columns:24px minmax(0,1fr) 70px}}
@container(max-width:720px){.nt-grades5 .g5-line{grid-template-columns:minmax(0,1fr) 72px}.nt-grades5 .g5-line>:last-child{grid-column:1/-1}.nt-grades5 .g5-days :is(th,td){padding-left:3px !important;padding-right:3px !important}.nt-grades5 .g5-days th{font-size:10px !important;text-transform:none !important}.nt-grades5 .g5-daybox{margin:0 -12px}.nt-grades5 .g5-days :is(td,button){font-size:13px !important}}`}</style>
    <div style={{display:'flex',flexWrap:'wrap',gap:'8px 12px',alignItems:'center',marginBottom:6}}><h3 style={{fontSize:20,fontWeight:750,margin:0}}>{self ? 'My grade' : 'Work grades, 0 to 10'}</h3>{self && <span lang="ar" dir="rtl" style={{color:C.sub}}>درجتي</span>}
      {all && <span style={block(C.gold)}>Only you see this order</span>}
      <button type="button" disabled={loading} style={{...small,marginLeft:'auto'}} onClick={()=>load(month)}>{loading ? 'Reading…' : 'Refresh'}</button></div>
    <div style={{display:'flex',flexWrap:'wrap',gap:8,margin:'8px 0'}}>{data.months.map(m=><button key={m} type="button" aria-pressed={m===data.month} style={m===data.month ? {...button,...primary} : button} onClick={()=>{ setMonth(m); load(m); }}>{monthName(m)}</button>)}</div>
    <p style={{margin:'0 0 12px',color:C.sub}}>{data.last>=data.from ? day(data.from)+' to '+day(data.last)+'. ' : ''}{data.official ? '' : 'December is practice: it counts for nobody, January is the first official month. '}{data.moving && !data.closed ? 'These are the first days of the month: the numbers still move a lot, so nobody has a place before the '+(SETTLING+1)+'th workday. ' : ''}{all && data.lacks?.length ? 'The Hub could not read '+andOf(data.lacks.map(k=>LACKS[k]))+' right now: nobody has a place until then. ' : ''}{data.closed ? 'Closed on '+day(data.closed.at.slice(0,10))+(data.closed.note ? ', calculated again: “'+data.closed.note+'”' : '')+'.' : data.last>=data.to ? 'Late entries still count until '+when(data.close)+'.' : 'Today counts when it is over.'}</p>
    {error && <p role="status" style={{color:C.amber,margin:'0 0 12px'}}>These are the grades of {monthName(data.month)}{at ? ' from '+moment.format(at) : ''}. A newer reading did not come through. The Hub tries again by itself.</p>}
    {!people.length ? <p style={{color:C.sub}}>Nothing yet. The first day counts when it is over.</p> : self ? <>
      <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:14,marginBottom:14}}><span style={{fontSize:46,fontWeight:750,lineHeight:1,fontVariantNumeric:'tabular-nums'}}>{one(me.shown)}</span><Word p={me}/><span style={{color:C.sub}}>{data.last<data.to ? 'so far, out of 10' : 'out of 10'}</span></div>
      <Person p={me} ctx={ctx}/></> : <Ranking data={data} open={open} setOpen={setOpen} ctx={ctx}/>}
    {all && (data.blank?.length>0 || data.counted?.length>0) && <Nobody data={data} save={save}/>}
    {questions.length>0 && <div style={{...box,borderColor:C.gold,marginTop:14}}><h4 style={title}>Your answer is needed · {questions.length}</h4>{questions.map(n=><Wrong key={n.id} n={n} name={nameOf(n.person)+' · '+(n.name||'The whole grade')} ctx={ctx}/>)}</div>}
    <div style={{marginTop:14}}>
      {all && data.late.length>0 && <Fold label={'Bills entered long after their date · '+data.late.length}><p style={{margin:'0 0 8px',color:C.sub}}>Dated more than 30 days before somebody entered them. Nobody loses points for this. It shows which vendors or people sit on bills.</p><ul style={list}>{data.late.map(b=><li key={b.line} style={{borderTop:'1px solid '+C.line,padding:'8px 0',display:'flex',flexWrap:'wrap',gap:'4px 12px',alignItems:'center'}}><b style={{flex:'1 1 200px'}}>{b.label}</b><span style={{color:C.sub}}>dated {said(b.date)}, entered {said(b.made)}</span><b>{b.days} days</b><button type="button" style={small} onClick={()=>onOpen('/?bill='+b.line.slice(1))}>Open</button></li>)}</ul></Fold>}
      {all && data.afterwards?.length>0 && <Fold label={'Meetings added after their day · '+data.afterwards.length}><p style={{margin:'0 0 8px',color:C.sub}}>Nobody can check whether these took place. With the customer and a few words they cost {-MEETING.added} instead of {-MEETING.missing}, without them they are missing.{data.closed ? '' : ' “Does not count” makes one missing and takes its time away, until '+when(data.close)+'.'}</p><ul style={list}>{data.afterwards.map(m=><Line key={m.person+m.id} l={meetLine(m)} right="" sub={m.name+' · '+day(m.date)+', added '+day(m.made)+' · '+(m.state==='new' ? 'with the customer and words' : 'without the customer or words: missing')} ctx={ctx} person={m.person}/>)}</ul></Fold>}
      {all && data.excused.length>0 && <Fold label={'Taken off the list · '+data.excused.length}><ul style={list}>{data.excused.map(e=><Excused key={e.line} e={e} save={save}/>)}</ul></Fold>}
      {all && <Fold label="Settings"><Settings key={data.settings.version} data={data} save={save}/></Fold>}
      {all && data.closed && <Fold label="Calculate this month again"><p style={{margin:'0 0 8px',color:C.sub}}>The month is closed. The old result stays and the new one takes its place.</p><Say label="Why?" send="Calculate again" go={note=>save({action:'again',month:data.month,version:data.closed.version,note})}/></Fold>}
      <Fold label="How the grade is counted"><Rules5/></Fold>
    </div>
  </section>;
}
// Workdays the Hub recorded nobody at all. It cannot tell whether the company was closed or the Hub was down, so the owner says it.
function Nobody({data,save}) {
  const [state,setState]=useState(''), go=async (day,counts)=>{ setState('busy'); try { await save({action:'settings',version:data.settings.version,counted:{day,counts}}); setState(''); } catch(e) { setState(e.message); } };
  const row=(d,counts)=><li key={d} style={{borderTop:'1px solid '+C.line,padding:'8px 0',display:'flex',flexWrap:'wrap',gap:'6px 12px',alignItems:'center'}}><b style={{flex:'1 1 220px'}}>{day(d)}<span style={{color:C.sub,fontWeight:400}}> · {counts ? 'counts for nobody' : 'you said it was a workday, it counts'}</span></b>{!data.closed && <button type="button" disabled={state==='busy'} style={small} onClick={()=>go(d,counts)}>{counts ? 'It was a workday: count it' : 'It was no workday'}</button>}</li>;
  return <div style={{...box,marginTop:14}}><h4 style={title}>Days the Hub recorded nobody</h4><p style={{margin:'0 0 8px',color:C.sub}}>Nobody of the company signed in on these workdays. The company was closed, or the Hub did not record. They cost nobody anything until you say that it was a workday.</p><ul style={list}>{data.blank.map(d=>row(d,true))}{data.counted.map(d=>row(d,false))}</ul>{state && state!=='busy' && <p role="alert" style={{color:C.red,margin:'8px 0 0'}}>{state}</p>}</div>;
}
function Excused({e,save}) {
  const [state,setState]=useState('');
  const back=async ()=>{ setState('busy'); try { await save({action:'excuse',line:e.line,name:e.name,counts:true}); } catch(x) { setState(x.message); } };
  return <li style={{borderTop:'1px solid '+C.line,padding:'8px 0',display:'flex',flexWrap:'wrap',gap:'4px 12px',alignItems:'center'}}><span style={{flex:'1 1 240px'}}><b>{e.name}</b>{e.note && <span style={{color:C.sub}}> · “{e.note}”</span>}</span><button type="button" disabled={state==='busy'} style={small} onClick={back}>Count it again</button>{state && state!=='busy' && <span role="alert" style={{color:C.red}}>{state}</span>}</li>;
}

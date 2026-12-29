'use client';

import { useState } from 'react';
import { rounded } from '../lib/work-grades';
import { dueShown, qualityParts, qualityWeights, partNames, qualityStart, startWords, mistakeCost, minimumChecks, scoreOf, responseShares, answersStart, answersShare, answerLateHours, answerManager, problemsStart, problemCost, problemManager, problemBack, problemState } from '../lib/work-quality';

const muted={color:'#c2d2e6',fontSize:12,lineHeight:1.5};
const cell={textAlign:'right',padding:'8px 10px',borderBottom:'1px solid #2e4259',fontSize:13,verticalAlign:'top',fontVariantNumeric:'tabular-nums'};
const left={...cell,textAlign:'left'};
const table={borderCollapse:'collapse',width:'100%',minWidth:560};
const tone=n=>n>=80?'#8ce8c5':n>=60?'#ffda7d':'#ffaaa9';
const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const date=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric'});
const answersFrom=new Date(answersStart+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long',day:'numeric',year:'numeric'});
const problemsFrom=new Date(problemsStart+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long',day:'numeric',year:'numeric'});
const plural=(n,word)=>n+' '+word+(n===1?'':'s');
const Score=({n})=>n==null?<span style={muted}>—</span>:<b style={{color:tone(n)}}>{rounded(n)}</b>;
const reasons={invoice_reopened:'Invoice reopened, our mistake',bill_reopened:'Validated bill reopened',check_failed:'Check not passed',ticket_reopened:'Closed ticket reopened'};

export function qualityWords(q) {
  if(q?.waiting) return 'Not signed in yet today';
  if(q?.score==null) return 'Nothing to check yet';
  if(q.base==null && q.missed) return 'No login';
  return Object.keys(q.parts).filter(k=>q.parts[k]!=null).map(k=>partNames[k]+' '+rounded(q.parts[k])).join(' · ')+(q.missed ? ' · No login −'+rounded(q.base-q.score) : '');
}
function lateWords(item) {
  if(item.due==null) return item.score===100 ? 'Done' : 'Missed';
  if(item.score===100) return 'On time';
  return item.done==null ? 'Still open' : clock.format(item.done);
}
function ticketWords(t) {
  if(t.closed) return 'Closed'+(t.late?', '+plural(t.late,'workday')+' late':' on time');
  const words=[];
  if(t.late) words.push(plural(t.late,'workday')+' past its due date ('+date(t.due)+')');
  if(t.silent) words.push('no update for '+plural(t.silent,'workday'));
  return words.join(', ')||'Up to date';
}

// Owner only: this line does not count, with a reason. The line leaves the grade at the next refresh and can be put back.
function NotCounted({line,name,excuse}) {
  const [open,setOpen]=useState(false);
  const [note,setNote]=useState('');
  const [state,setState]=useState('');
  async function save() {
    setState('busy');
    try { await excuse(line,name,note); setState('done'); } catch(e) { setState(e.message); }
  }
  if(state==='done') return <span role="status" style={{color:'#8ce8c5',fontWeight:650}}>Taken off</span>;
  if(!open) return <button type="button" aria-label={'Does not count: '+name} style={{color:'#bae1ff',background:'transparent',border:'1px solid #516984',borderRadius:4,padding:'3px 8px',fontSize:12,fontWeight:650,cursor:'pointer',whiteSpace:'nowrap'}} onClick={()=>setOpen(true)}>Does not count</button>;
  return <span style={{display:'grid',gap:6,minWidth:190}}>
    <input aria-label="Why it does not count" autoFocus placeholder="Why? (a few words)" maxLength={500} value={note} onChange={e=>{setNote(e.target.value);setState('');}} style={{background:'#081522',color:'#f1f7ff',border:'1px solid #627d99',borderRadius:4,padding:'6px 8px',fontSize:13}}/>
    <span style={{display:'flex',gap:6}}><button type="button" disabled={state==='busy'} style={{background:'#8ad4ff',color:'#07172b',border:0,borderRadius:4,padding:'5px 10px',fontSize:12,fontWeight:700,cursor:'pointer'}} onClick={save}>{state==='busy'?'Saving…':'Save'}</button>
      <button type="button" style={{background:'transparent',color:'#edf5ff',border:'1px solid #516984',borderRadius:4,padding:'5px 10px',fontSize:12,cursor:'pointer'}} onClick={()=>{setOpen(false);setState('');}}>Cancel</button></span>
    {state && state!=='busy' && <span role="alert" style={{color:'#ffb1a8'}}>{state}</span>}</span>;
}

// excuse = the owner can take a line off. Without it (an employee, a manager) the list is only for reading.
export default function QualityGrade({p,excuse}) {
  const q=p.sample.quality;
  const [all,setAll]=useState(false);
  if(!q?.parts) return null;
  const words={
    alerts:plural(q.responses?.filter(r=>r.part==='alerts').length||0,'assigned alert'),
    messages:plural(q.responses?.filter(r=>r.part==='messages').length||0,'message action'),
    tickets:q.ticketDays?plural(q.ticketList.length,'ticket')+' over '+plural(q.ticketDays,'workday'):'No open tickets',
    duties:q.lines.length?plural(q.lines.reduce((n,l)=>n+l.items,0),'item')+' in '+plural(q.lines.length,'task'):'No task came due',
    mistakes:q.parts.mistakes==null?'Needs '+minimumChecks+' finished pieces of work. '+(q.good+q.bad.length)+' so far.':q.good+' good · '+plural(q.bad.length,'mistake')
  };
  const late=q.examples.filter(e=>e.score<100).sort((a,b)=>a.score-b.score || a.label.localeCompare(b.label)), shown=all?late:late.slice(0,8);
  return <section aria-label={'Quality breakdown for '+p.name} style={{background:'#101f33',padding:14,color:'#e2edf9',fontSize:13,lineHeight:1.6,whiteSpace:'normal',textAlign:'left'}}>
    <b style={{fontSize:16}}>{p.name} · Quality {q.waiting?'counts after the first login of today':q.score==null?'has nothing to check yet':rounded(q.score)+' out of 100'}</b>
    <span style={muted}> · {p.weights.quality}% of the work grade · Counted from {date(qualityStart)}</span>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,190px),1fr))',gap:10,margin:'10px 0'}}>
      {Object.entries(q.shares||qualityParts).map(([key,w])=><div key={key} style={{background:'#192d44',borderRadius:6,padding:12}}>
        <b>{partNames[key]}{q.parts[key]!=null && q.score!=null ? ' · '+rounded(100*w/q.weight)+'%' : ''}</b><div style={{fontSize:20,fontWeight:750,color:q.parts[key]==null?'#c2d2e6':tone(q.parts[key])}}>{q.parts[key]==null?'Left out':rounded(q.parts[key])}</div>
        <div style={muted}>{words[key]}</div></div>)}
    </div>
    {q.missed>0 && <div style={{color:'#ffb1a8',marginBottom:10}}><b>No login on {q.missed} of {plural(q.scheduled,'workday')}.</b> Each one takes a full day off Quality{q.base==null?'.':': '+rounded(q.base)+' becomes '+rounded(q.score)+'.'}</div>}
    {q.daily!=null && <p>Daily ticket work <Score n={q.daily}/> · Closure deadlines <Score n={q.deadline}/> {q.deadline==null?'(no deadline result yet)':'· each counts for half of Tickets'}</p>}
    {q.responseFailed && <p role="alert" style={{color:'#ffda7d'}}>Alert and message records unavailable. Alerts, messages and problems were left out.</p>}
    {!!q.responses?.length && <details open><summary style={{cursor:'pointer',fontWeight:700}}>Alert and message response times</summary>
      <div style={{overflow:'auto',maxHeight:260}}><table style={table} aria-label="Response times"><thead style={{background:'#192d44'}}><tr>
        {['Day','Activity','Work minutes','Score',...(excuse?['Owner']:[])].map((h,i)=><th key={h} style={i<2?left:cell}>{h}</th>)}</tr></thead>
        <tbody>{q.responses.map((r,i)=><tr key={r.line+r.date}><td style={left}>{date(r.date)}</td><td style={left}>{r.label}{r.pending?' · waiting':''}</td>
          <td style={cell}>{r.minutes??'–'}</td><td style={cell}><Score n={r.score}/></td>
          {excuse && <td style={cell}>{r.score<100 && q.responses.findIndex(x=>x.line===r.line)===i && <NotCounted line={r.line} name={r.label+' · '+date(r.date)} excuse={excuse}/>}</td>}</tr>)}</tbody></table></div></details>}
    {q.lines.length>0 && <div style={{overflowX:'auto'}}><table style={table} aria-label="Responsibilities"><thead style={{background:'#192d44'}}><tr>
      {['Responsibility','Items','On time','Team score','Own share','Own score'].map((h,i)=><th key={h} style={i?cell:left}>{h}</th>)}</tr></thead>
      <tbody>{q.lines.map(l=><tr key={l.task}><td style={left}>{l.name}</td><td style={cell}>{l.items}</td><td style={cell}>{l.onTime}</td><td style={cell}><Score n={l.team}/></td>
        <td style={cell}>{Math.round(l.share*100)}%</td><td style={cell}><Score n={l.score}/></td></tr>)}</tbody></table></div>}
    {late.length>0 && <div style={{marginTop:14}}><b>What was late or missed</b><div style={{overflowX:'auto'}}><table style={table} aria-label="Late or missed"><thead style={{background:'#192d44'}}><tr>
      {['Item','Responsibility','Due','Finished','Score',...(excuse?['Owner']:[])].map((h,i)=><th key={h} style={i===4?cell:left}>{h}</th>)}</tr></thead>
      <tbody>{shown.map((e,i)=><tr key={e.line+i}><td style={left}>{/^\d{4}-/.test(e.label)?date(e.label):e.label}</td><td style={left}>{e.name}</td>
        <td style={left}>{e.due==null?'That day':clock.format(dueShown(e.due))}</td><td style={left}>{lateWords(e)}</td><td style={cell}><Score n={e.score}/></td>{excuse && <td style={left}><NotCounted key={e.line} line={e.line} name={e.name+': '+e.label} excuse={excuse}/></td>}</tr>)}</tbody></table></div>
      {late.length>8 && <button type="button" style={{color:'#bae1ff',background:'transparent',fontWeight:700,padding:'6px 0',cursor:'pointer'}} onClick={()=>setAll(!all)}>{all?'Show fewer':'Show all '+late.length}</button>}</div>}
    {q.ticketList.length>0 && <div style={{marginTop:14}}><b>Tickets</b><div style={{overflow:'auto',maxHeight:290}}><table style={table} aria-label="Tickets"><thead style={{background:'#192d44'}}><tr>
      {['Ticket','Where it stands','Days counted','Daily average','Deadline',...(excuse?['Owner']:[])].map((h,i)=><th key={h} style={i<2?left:cell}>{h}</th>)}</tr></thead>
      <tbody>{q.ticketList.map(t=><tr key={t.ticket}><td style={left}>{t.ticket}</td><td style={left}>{ticketWords(t)}</td><td style={cell}>{t.days}</td><td style={cell}><Score n={t.average}/></td>
        <td style={cell}><Score n={t.deadline}/></td>{excuse && <td style={cell}>{(t.average<85 || (t.deadline??100)<100) && <NotCounted line={'ticket|'+t.ticket} name={t.ticket} excuse={excuse}/>}</td>}</tr>)}</tbody></table></div></div>}
    {q.bad.length>0 && <div style={{marginTop:14}}><b>Mistakes</b>{q.bad.map((b,i)=><div key={b.key||i} style={{color:'#ffb1a8',display:'flex',flexWrap:'wrap',alignItems:'center',gap:10,padding:'3px 0'}}><span>{date(b.date)} · {reasons[b.kind]} · {b.label} · counts as {mistakeCost[b.kind]??5}</span>{excuse && b.key && <NotCounted line={'mistake|'+b.key} name={b.label} excuse={excuse}/>}</div>)}</div>}
    {q.problems?.length>0 && <div style={{marginTop:14}}><b>Problems the owner or the manager had to write about</b><span style={muted}> · take {rounded(q.problemLoss || 100*q.wholeLoss/qualityWeights.quality)} off Quality in this period</span>{q.problems.map((r,i)=><div key={r.line+r.date} style={{color:'#ffb1a8',display:'flex',flexWrap:'wrap',alignItems:'center',gap:10,padding:'3px 0'}}><span>{date(r.date)} · {r.label} · −{rounded(r.cost)} that day{r.solved && !r.back && !r.waits?'':' · '+problemState(r)}</span>{excuse && q.problems.findIndex(x=>x.line===r.line)===i && <NotCounted line={r.line} name={r.label+' · '+date(r.date)} excuse={excuse}/>}</div>)}</div>}
    {q.ratings.length>0 && <div style={{marginTop:14}}><b>Manager’s score</b>{q.ratings.map(r=><div key={r.date}>{date(r.date)} · <b style={{color:r.points>0?'#8ce8c5':'#ffaaa9'}}>{scoreOf(r.points)} of 10</b>{r.note?' · '+r.note:''}</div>)}
      {p.beforeRating!=null && <div style={muted}>The {p.management?'personal':'whole'} grade moves from {p.beforeRating} to {p.management?.personal??p.overall} in this period.</div>}</div>}
  </section>;
}

export function QualityRules() {
  return <>
    <p><b>Quality · {qualityWeights.quality}%</b> From {startWords}, assigned alert updates take {responseShares.alerts}% of Quality and messages take {answersShare}% when there is evidence. Until {answersFrom}, messages take {responseShares.messages}%. The rest is divided in the ratio of 35 for Tickets, 35 for Responsibilities and 30 for Mistakes. Missing parts drop out. At least one of those three needs a result. Each workday without a login removes one full day of Quality. Earlier periods keep their original rules.</p>
    <p><b>Tickets</b> A real comment or a change of status, priority, title or description earns 100 for the owner that workday. The first day of an assignment and closure count as updates. Within two workdays of an update the score is 85. Each further silent day costs 25. Every workday past due costs 20. Overdue and silent for more than two workdays together score zero. Each day starts with one extra result of 85 unless all tickets are late and untouched. On Hold and Blocked still count.</p>
    <p><b>Closure deadlines</b> Half the ticket score comes from daily work and half from closures and outstanding overdue tickets. Closing on time earns 100. One workday late earns 50, then 10 less each day down to zero. An overdue ticket missing its update scores zero. Until there is a deadline result only daily work counts. Without a due date, Critical gets 1 workday, High 3, Medium 5 and Low 10. Moving a missed date does not erase the delay.</p>
    <p><b>Alert updates</b> The clock runs 9 AM to 5 PM Eastern on workdays. Within 15 minutes earns 100, falling to 85 at one hour and zero at eight hours. The clock starts when something is sent, opened or not, so no answer costs at least as much as a late one. Unanswered items start losing points after one work hour. Each category starts with one result of 85. A question about a draft invoice counts for the owners, the only people who can answer it: for each of them until one answers, then only for the one who did. Closed without an answer, it keeps the points it had lost by then. Wire alerts do not affect grades. Tasks and tickets use their own deadlines and are scored once.</p>
    <p><b>Messages</b> For messages sent from {answersFrom}, everyone a message was sent to answers it, in groups as well as between two people. Write back, press Acknowledge, or agree or not agree. Opening it is not an answer. The clock runs 9 AM to 5 PM Eastern on workdays. An answer within one work hour earns 100, then it falls evenly to zero at eight work hours. No answer costs at least as much as a late one: it goes down to zero, and it is one more zero on every further workday until it is answered. After {answerLateHours} hours without an answer that person’s manager, if the message went to the manager too, gets a zero as well, with {answerManager*100}% of the weight of a message, on every workday until it is answered. Several messages in a row count once. A reply to your own message needs an answer only when it asks something, and a plain thank you or OK needs none. Closing the conversation yourself counts as your answer. When someone else closes it, the clock stops and the points lost by then stay. A team message counts until it is acknowledged, for everyone it was sent to. The sender is not timed.</p>
    <p><b>Problems the owner or the manager has to write about</b> From {problemsFrom}: when the owner has to write about a problem with an order, a bill or anything else, everybody who is responsible loses {problemCost} points of that day’s Quality, each the full points. After eight work hours, every further workday it is still not solved costs {problemCost} again. Solved quickly, points of the first day come back: {problemBack.map(([hours,points])=>points+' of the '+problemCost+' within '+hours+' work hours').join(', ')}. After that nothing comes back, and every late day takes points off again, for each of them. What comes back is never more than what was taken, and one day never loses more than 100 points. Somebody who is added later starts at that moment, and somebody who is taken off loses nothing. The manager of these people loses a quarter of it ({problemCost*problemManager} points), once for the problem and not once per person, and nothing extra when the manager is responsible too. When the manager writes about it, only the people responsible lose points. Like the owner’s score for a day, it is spread over the workdays of a longer period. It ends when it is solved. When the message was written from a check of the Hub, the Hub confirms that: it looks again when somebody presses “It is solved”, and by itself every 3 hours. In any other conversation the one who wrote it confirms it. No time runs while it waits for that yes. If the one who wrote it answers “Not solved”, it goes on as if the button was never pressed. The one who wrote it can say it was not a problem, and the owner can say that it does not count.</p>
    <p><b>What the grade sees</b> The Hub checks the words only to tell whether a message asks something or just says thank you. The grade keeps the times and never shows the words. Messages sent before {answersFrom} keep the earlier rule: opening or acknowledging a direct message counted, with 15 minutes for full marks, and groups did not count.</p>
    <p><b>Deposit answer</b> Enter Yes with an amount or Not needed by 11:59 PM Eastern the day before loading. No is allowed while waiting for payment. Shipping without the deposit is a miss. The loading hour does not change this deadline.</p>
    <p><b>Egypt accounting</b> The default allows 24 hours to match incoming bank credits after they arrive in the Hub. Record a check’s status by the end of its due date. Hidden, deleted and owner deposits, cancelled or replaced checks, and checks already overdue when entered are excluded. Sales and treasury reviews count only after the owner sets a schedule and turns them on.</p>
    <p><b>Responsibilities</b> Work finished on time gets 100. Late work loses points every hour until it is done, normally 2 an hour for the first 24 hours and 4 an hour after that. Work that is still open counts again every workday. Sunday hours are left out, and so is a day when nobody who answers for the work was there. The first time counts: a later correction does not make on-time work late. A ticket that asks for a shipping rate or a booking needs a line in Shipping within 48 hours, beside its own update. For work the Hub cannot see, the person presses Done and a second person confirms it. The owner can take a line off with a reason. People who share a task lose only their own share of the points. On vacation and days off the share moves to the others. Every line also starts with one built-in item worth 85.</p>
    <p><b>Mistakes</b> A validated bill, approved invoice, ticket closed on time or passed check counts as good work. Reopening a ticket counts against its previous owner. Each mistake weighs as much as {mistakeCost.bill_reopened} good results. A reopened invoice costs {mistakeCost.invoice_reopened} only for its maker and only for our mistake. Before {minimumChecks} results, only ticket reopens count, balanced against four good results.</p>
    <p><b>Manager’s score</b> The owner can give a day a score from 0 to 10. No score, or 5, changes nothing. Each step below 5 takes up to 25 points off that day’s whole grade and each step above adds up to 25, spread over the workdays of a longer period. It is counted after Attendance and activity, Productivity and Quality, so none of them changes. The grade stays between 0 and 100, so a step can move less there. A manager’s team part does not use these scores.</p>
  </>;
}

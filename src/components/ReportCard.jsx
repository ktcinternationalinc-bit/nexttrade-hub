'use client';

// One report card as it is sent: white paper, for the screen, the phone and the printer (or "Save as PDF" in the print window).
import { useRef, useState } from 'react';
import { grade } from '../lib/work-grades';
import { sentenceOf } from '../lib/work-cards';
import { scoreOf } from '../lib/work-quality';

const ink='#14202e', quiet='#44546a', rule='1px solid #c9d3de';
const tones={A:'#0b6b3a',B:'#0b6b3a',C:'#8a5a00',D:'#a03a10',F:'#a31515'};
const cell={padding:'7px 8px',borderBottom:rule,textAlign:'right',verticalAlign:'top',fontVariantNumeric:'tabular-nums'};
const first={...cell,textAlign:'left'};
const head={fontSize:17,fontWeight:750,margin:'20px 0 6px',color:ink};
const plain={border:'1px solid #14202e',background:'#fff',color:ink,borderRadius:2,padding:'9px 13px',fontSize:14,fontWeight:650,cursor:'pointer'};
const day=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long',day:'numeric',year:'numeric'});
const points=n=>n.toFixed(1);
const shown=6;

function printCard(node,title) {
  const w=window.open('','_blank');
  if(!w) return false;
  const clean=title.replace(/[<>&"]/g,' ');
  w.document.write('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>'+clean+'</title><style>body{margin:24px;font-family:Segoe UI,Arial,sans-serif}[data-more]{display:grid !important}[data-screen]{display:none !important}tr,li,[data-line]{break-inside:avoid}</style></head><body>'+node.outerHTML+'</body></html>');
  w.document.close();
  setTimeout(()=>{ try { w.focus(); w.print(); } catch { /* the page is open: it can be printed from the browser */ } },300);
  return true;
}

function Example({area,item,extra,disagree}) {
  const [open,setOpen]=useState(false);
  const [words,setWords]=useState('');
  const [state,setState]=useState('');
  const sentence=sentenceOf(area,item.text);
  async function send() {
    setState('busy');
    try { await disagree.send(sentence,words); setOpen(false); setState(''); } catch(e) { setState(e.message); }
  }
  const said=disagree?.said?.find(r=>r.kind==='disagree' && r.line===sentence), answer=said && disagree.said.find(r=>r.answers===said.id);
  return <div data-line data-more={extra?'':undefined} style={{display:extra===true?'none':'grid',gridTemplateColumns:'minmax(0,1fr) 52px',gap:10,padding:'5px 0',borderTop:'1px solid #e3e9ef'}}>
    <div>{item.text}
      {said && <div style={{color:'#7a3b00',fontWeight:600}}>You disagreed: “{said.words}”{answer ? <span style={{color:answer.accepted?'#0b6b3a':ink}}> · {answer.accepted ? item.line ? 'Accepted. It does not count any more.' : 'Accepted.' : 'The line stays.'}{answer.words ? ' “'+answer.words+'”' : ''}</span> : ' · Waiting for an answer'}</div>}
      {disagree?.send && !said && <span data-screen>{' '}<button type="button" aria-label={'I disagree with: '+area+', '+item.text} aria-expanded={open} style={{background:'none',border:0,padding:'2px 0',color:'#0b4a8f',textDecoration:'underline',cursor:'pointer',font:'inherit'}} onClick={()=>setOpen(!open)}>I disagree</button></span>}
      {open && <div data-screen style={{display:'grid',gap:7,margin:'7px 0'}}>
        <label>Why do you disagree?<textarea value={words} maxLength={1000} rows={3} onChange={e=>setWords(e.target.value)} style={{display:'block',width:'100%',boxSizing:'border-box',border:'1px solid #5a6b7e',borderRadius:2,padding:8,background:'#fff',color:ink,font:'inherit'}}/></label>
        {state && state!=='busy' && <div role="alert" style={{color:'#a31515',fontWeight:650}}>{state}</div>}
        <div style={{display:'flex',gap:8}}><button type="button" style={{...plain,background:ink,color:'#fff'}} disabled={state==='busy'} onClick={send}>{state==='busy'?'Sending…':'Send'}</button><button type="button" style={plain} onClick={()=>setOpen(false)}>Cancel</button></div></div>}
    </div>
    <span style={{textAlign:'right',color:'#a31515',fontWeight:650}}>{item.cost==null ? '' : '−'+points(item.cost)}</span>
  </div>;
}
function Area({l,disagree}) {
  const [all,setAll]=useState(false), rest=l.examples.length-shown;
  return <section data-line={l.examples.length<=shown?'':undefined} style={{padding:'10px 0',borderBottom:rule}}>
    <div style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) 52px',gap:10,fontSize:15}}><b>{l.area}</b><b style={{textAlign:'right',color:'#a31515'}}>−{points(l.cost)}</b></div>
    <div style={{color:quiet,marginBottom:4}}>{l.note}</div>
    {l.examples.map((e,i)=><Example key={i} area={l.area} item={e} extra={i>=shown ? !all : undefined} disagree={disagree}/>)}
    {rest>0 && <button type="button" data-screen style={{background:'none',border:0,padding:'6px 0',color:'#0b4a8f',fontWeight:650,cursor:'pointer',font:'inherit'}} onClick={()=>setAll(!all)}>{all?'Show fewer':'Show '+rest+' more'}</button>}
  </section>;
}

// disagree = {send(line,words), said:[replies]} on the employee's own page. children = buttons under the card.
export default function ReportCard({card,note='',version=1,disagree,children}) {
  const ref=useRef(null);
  const [blocked,setBlocked]=useState(false);
  const total=card.lowered.reduce((sum,l)=>sum+l.cost,0);
  return <div style={{maxWidth:820}}>
    <article ref={ref} aria-label={'Report card of '+card.name} style={{background:'#fff',color:ink,padding:'22px 24px',fontSize:14,lineHeight:1.5,border:'1px solid #14202e'}}>
      <header style={{display:'flex',flexWrap:'wrap',alignItems:'flex-start',justifyContent:'space-between',gap:16,borderBottom:'3px solid '+ink,paddingBottom:12}}>
        <div><div style={{color:quiet,fontWeight:650}}>Report card{version>1 ? ' · corrected, version '+version : ''}</div>
          <div style={{fontSize:25,fontWeight:750,lineHeight:1.25}}>{card.name}</div><div style={{color:quiet}}>{day(card.from)} to {day(card.to)}</div></div>
        <div style={{textAlign:'right'}}>{card.grade==null ? <b>No grade yet</b> : <><span style={{fontSize:36,fontWeight:750,lineHeight:1}}>{points(card.grade)}</span>{' '}
          <span style={{display:'inline-block',minWidth:26,textAlign:'center',background:tones[card.letter],color:'#fff',fontSize:24,fontWeight:750,padding:'3px 9px',borderRadius:2}}>{card.letter}</span></>}<div style={{color:quiet}}>out of 100</div></div>
      </header>
      <h3 style={head}>Your grade</h3>
      {card.why && <p style={{margin:'0 0 8px'}}>{card.why}</p>}
      <table style={{borderCollapse:'collapse',width:'100%'}}><thead><tr>{['Part','Score','Letter','Points you earned'].map((h,i)=><th key={h} style={{...(i?cell:first),background:'#fff'}}><span style={{color:quiet,fontWeight:650}}>{h}</span></th>)}</tr></thead>
        <tbody>{card.parts.map(x=><tr key={x.key}><td style={first}><b>{x.name}</b></td><td style={cell}>{points(x.score)}</td><td style={{...cell,color:tones[grade(x.score)],fontWeight:750}}>{grade(x.score)}</td><td style={cell}>{points(x.earned)} of {Number.isInteger(x.weight)?x.weight:points(x.weight)}</td></tr>)}</tbody></table>
      {card.team && <p style={{margin:'8px 0 0'}}>Your own work is {points(card.team.own)} and counts for 80%. The results of the team you manage are {points(card.team.score)} and count for 20%.</p>}
      {card.ratings.length>0 && <p style={{margin:'8px 0 0'}}>Your manager’s score for the day: {card.ratings.map(r=>day(r.date).replace(/, \d{4}$/,'')+', '+scoreOf(r.points)+' of 10').join(' · ')}. 5 is normal. {card.rated ? 'This moved your grade by '+(card.rated>0?'+':'−')+points(Math.abs(card.rated))+'.' : 'This did not change your grade.'}</p>}
      {card.helped.length>0 && <><h3 style={head}>What helped your grade</h3><ul style={{margin:0,paddingLeft:20,listStyle:'disc'}}>{card.helped.map((t,i)=><li key={i}>{t}</li>)}</ul></>}
      <h3 style={head}>What lowered your grade{total ? ': '+points(total)+' points' : ''}</h3>
      {!card.lowered.length && <p style={{margin:0}}>Nothing. Every part is full.</p>}
      {card.lowered.map((l,i)=><Area key={i} l={l} disagree={disagree}/>)}
      {card.next.length>0 && <><h3 style={head}>What to do next</h3><ul style={{margin:0,paddingLeft:20,listStyle:'disc'}}>{card.next.map((t,i)=><li key={i}>{t}</li>)}</ul></>}
      {note && <><h3 style={head}>A note for you</h3><p style={{margin:0,whiteSpace:'pre-wrap',borderLeft:'4px solid '+ink,paddingLeft:12}}>{note}</p></>}
    </article>
    <div style={{display:'flex',flexWrap:'wrap',gap:8,margin:'10px 0'}}>{children}
      <button type="button" style={plain} onClick={()=>setBlocked(!printCard(ref.current,card.name+' report card '+card.title))}>Print or save as PDF</button></div>
    {blocked && <div role="alert" style={{color:'#ffb1a8'}}>The print page was blocked. Allow pop-ups for the Hub and press it again.</div>}
  </div>;
}
export { plain as cardButton };

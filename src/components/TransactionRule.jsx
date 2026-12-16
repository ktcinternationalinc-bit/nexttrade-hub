'use client';
import React,{useEffect,useState,useRef} from 'react';
import {hubCategoryApi} from './CategoryPicker';
import {ruleKeywordOf,ruleProblem,isTransferCategory,RULE_COMPANIES} from '../lib/category-rules';
import {ruleExpression,expressionFor} from '../lib/rule-expression';
import {bestCompanyRule} from '../lib/companies';
import {ruleMatches} from '../lib/expense-rules';

const field={width:'100%',padding:9,border:'1px solid #94a3b8',background:'#fff',color:'#0f172a',borderRadius:6,fontSize:14};
const action={padding:'9px 12px',background:'#e2e8f0',borderRadius:6,fontWeight:700,color:'#0f172a'};
export default function TransactionRule({company,draft,close,onApplied}) {
  const {line,category,saved}=draft;
  const ref=useRef(null);
  const text=line.who_full||[line.merchant_name,line.name].filter(Boolean).join(' ')||line.who||'';
  const suggested=ruleKeywordOf({merchant_name:line.merchant_name||line.who,name:line.name||text})||'';
  const [words,setWords]=useState(suggested);
  const [key,setKey]=useState(category);
  const [editing,edit]=useState(null);
  const [data,setData]=useState(null);
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const [done,setDone]=useState(false);
  useEffect(()=>{
    const el=ref.current;
    el.showModal();
    let alive=true;
    hubCategoryApi(company).call('rules').then(j=>{
      if(!alive)return;
      if(j?.ok)setData(j); else setErr(j?.error||'Could not load company rules.');
    }).catch(()=>{if(alive)setErr('Could not load company rules.');});
    return ()=>{alive=false;el.close();};
  },[company]);
  const parsed=ruleExpression(words);
  const matches=rule=>company==='ktc'?ruleMatches(rule,text):!!bestCompanyRule([rule],text);
  const cats=(data?.categories||[]).filter(c=>c.active!==false && !isTransferCategory(company,c) && (!c.direction||c.direction==='any'||c.direction===line.direction));
  const related=(data?.rules||[]).filter(r=>r.active && !r.account_hidden && !r.gives_transfer && !r.third_party_payer &&
    (!r.direction||r.direction==='any'||r.direction===line.direction) &&
    (!r.account_id||r.account_id===line.account_id) &&
    matches({...r,match_text:r.keyword}));
  const form={id:editing?.id,keyword:parsed.match_text,match_mode:parsed.match_mode,direction:editing?.direction||line.direction,
    amount_min:editing?.amount_min,amount_max:editing?.amount_max,account_id:editing?.account_id,
    category_key:key,apply_existing:true};
  const problem=parsed.error||ruleProblem(company,form,cats);
  async function save(){
    if(problem||busy||!data)return;
    setErr('');setBusy(true);
    try{
      const j=await hubCategoryApi(company).call('rule_save',{rule:form});
      if(!j?.ok){setErr(j?.error||'No confirmation. Check your saved rules before retrying.');return;}
      setDone(j);
      onApplied?.();
    }catch{setErr('Could not confirm the save. Check your saved rules before retrying.');}
    finally{setBusy(false);}
  }
  return <dialog className="tx-rule-editor" ref={ref} aria-labelledby="tx-rule-title" onCancel={e=>{e.preventDefault();if(!busy)close();}}
    style={{padding:22,width:'min(510px,94vw)',maxHeight:'90vh',margin:'auto',border:'1px solid #94a3b8',borderRadius:12,background:'white',color:'#0f172a',fontSize:14,boxShadow:'0 16px 80px #0005'}}>
    <div style={{fontWeight:700,color:'#475569'}}>{RULE_COMPANIES[company]} · {line.direction==='out'?'Money out':'Money in'} · {line.date}</div>
    <h2 id="tx-rule-title" style={{fontWeight:800,fontSize:20,margin:'6px 0'}}>{done?'Rule saved':editing?'Edit this rule':saved?'Category saved. Create a rule?':'Create or edit a rule'}</h2>
    <p style={{overflowWrap:'anywhere',marginBottom:12}}>{text}</p>
    {done?<><div role="status">
        <p><b>{RULE_COMPANIES[company]} · All dates</b></p>
        <p>{done.filled==null ? 'The rule was saved, but the historical update could not be confirmed. Check the rule before retrying.' :
          done.filled+' existing transaction'+(done.filled===1?'':'s')+' updated. Future eligible matches will be categorized automatically.'}</p>
        {done.more && <p>More matches remain. The next automatic run will continue in batches.</p>}
        {!!done.problems && <p role="alert">Some updates or history entries could not be confirmed. Review the affected lines.</p>}
        {!!done.waiting_bill && <p>{done.waiting_bill} matches require a bill. Use Apply rules in Nextrade transactions to review them.</p>}
        {!!done.waiting_payroll && <p>{done.waiting_payroll} payroll matches require a manual review.</p>}
        <p style={{marginTop:10}}>Manual choices stay in place. To review other matches, open Rules and select Apply to past lines.</p>
      </div>
      <button type="button" style={{...action,marginTop:10}} onClick={close}>Done</button></>:<>
      {!data&&!err&&<p>Checking existing rules…</p>}
      {related.length>0&&<label>Existing rules for this description
        <select className="nt-light" style={field} value={editing?.id||''} disabled={busy} onChange={e=>{
          const rule=related.find(r=>r.id===e.target.value);
          edit(rule||null);setKey(rule?.category_key||category);setWords(rule?expressionFor(rule):suggested);setErr('');
        }}>
          <option value="">Create a new rule</option>
          {related.map(r=><option key={r.id} value={r.id}>Edit · {expressionFor(r)} → {cats.find(c=>c.key===r.category_key)?.label||r.category_key}</option>)}
        </select></label>}
      <label style={{display:'block',margin:'10px 0 5px'}}>Words to match
        <input className="nt-light" style={field} maxLength={200} value={words} disabled={busy} onChange={e=>{setWords(e.target.value);setErr('');}}/>
      </label>
      <div style={{fontSize:14,color:'#334155',lineHeight:1.65}}>
        <b>Either</b> · "FedEx" "UPS" or FedEx OR UPS<br/>
        <b>Both, in any order</b> · FedEx, freight<br/>
        <b>One phrase</b> · Federal Express
      </div>
      {!parsed.error&&<div style={{color:matches(parsed)?'#047857':'#92400e',marginTop:6,fontWeight:700}}>
        {matches(parsed)?'Matches this description':'This description would not match'} · {parsed.match_mode==='all_keywords'?'All required':parsed.match_mode==='any_keyword'?'Any alternative':'Phrase'}
      </div>}
      <label style={{display:'block',margin:'12px 0'}}>Category for existing and future matches
        <select className="nt-light" style={field} value={key} disabled={!data||busy} onChange={e=>setKey(e.target.value)}>
          <option value="">Choose a category</option>{cats.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
      </label>
      <p><b>All dates in {RULE_COMPANIES[company]}.</b> Applies to eligible existing transactions and future imports, even outside the current date filter. Manual choices stay in place. {editing?'Existing account, direction and amount restrictions stay in place.':'Matches this direction across company accounts.'}</p>
      {(err||data&&problem)&&<div role="alert" style={{color:'#b91c1c',marginTop:8}}>{err||problem}</div>}
      <div style={{display:'flex',justifyContent:'space-between',flexWrap:'wrap',gap:8,marginTop:16}}>
        <button type="button" disabled={busy} style={action} onClick={close}>{saved?'Just this transaction':'Cancel'}</button>
        <button type="button" style={{...action,background:busy||problem||!data?.sql_ready?'#e2e8f0':'#1d4ed8',color:busy||problem||!data?.sql_ready?'#334155':'white'}}
          disabled={busy||!!problem||!data?.sql_ready} onClick={save}>{busy?'Saving and applying…':'Save & apply to existing and future'}</button>
      </div>
      {data&&!data.sql_ready&&<p>Rules are unavailable until the database update is complete.</p>}
    </>}
  </dialog>;
}

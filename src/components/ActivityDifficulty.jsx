'use client';

import { useEffect, useId, useState } from 'react';
import { labels, teamActivities } from '../lib/work-grades';

const kinds=Object.keys(labels);
const groups=[
  ['Hub · Bills and wires',['bill_created','bill_imported','bill_validated','bill_paid','bill_reviewed','wire_prepared','wire_signoff_1','wire_signoff_2','wire_sent','wire_link']],
  ['Tax Portal and shared accounting tools',kinds.filter(k=>k.startsWith('tax_'))],
  ['Hub · Banking and accounting',['category','bank_match','statement_reconciled','invoice_created','invoice_update','invoice_freight','cost_entered','rule_created']],
  ['Egypt · Sales and treasury',['egypt_sale','egypt_treasury','egypt_bank_match','egypt_check']],
  ['Hub · Sales and orders',['order_update','inventory']],
  ['Hub · Freight rates, quotes and pro forma invoices (PIs)',['rate_entered','rate_update','rate_import','quote_entered','quote_update','proforma_created','proforma_update','proforma_linked']],
  ['Hub · CRM and calendar',['customer_created','crm_update','crm_followup','calendar_entry','meeting_checkin','meeting_note']],
  ['Hub · Tickets, tasks and approvals',teamActivities],
  ['Warehouse · Stock and audits',['order_status','order_updated','order_created','scan_in','scan_out','warehouse_match','audit_submitted','audit_reviewed']],
  ['Warehouse · Obsolete stock',['obsolete_order_created','obsolete_order_updated','obsolete_scan_in','obsolete_scan_out','obsolete_bond_review']]
];
const grouped=new Set(groups.flatMap(([,keys])=>keys));
groups.push(['Other activities',kinds.filter(k=>!grouped.has(k))]);
const units={
  tax_category:'One confirmed manual category decision per transaction per day. Previously credited Hub changes count once.',
  tax_tie:'One changed category mapping per day.',
  tax_rule:'One saved or updated rule per day. Automatically categorized lines earn no extra points.',
  tax_apply:'A manual rule run with changes, once per rule or company per day.',
  tax_archive:'One confirmed move per archive line per day.',
  tax_journal:'One submitted journal entry.',
  tax_review:'One approval, rejection or cancellation per journal entry per day.',
  tax_document:'One confirmed open per distinct document per day. Refreshes earn no additional credit.',
  order_status:'The primary owner’s timeliness score reflects the deadlines the owner has set: Shipping In Process within 12 hours after the load date is typed, unless the owner changed that.',
  egypt_sale:'Verified manual entries and edits count once per sales record per person each day.',
  egypt_treasury:'Verified manual entries and edits count once per treasury record per person each day.',
  egypt_bank_match:'Each confirmed Egypt bank match counts once.',
  egypt_check:'Entering a check or changing its status.',
  ticket_created:'One public ticket created.',
  ticket_action:'One step per person per public ticket each day.',
  ticket_closed:'One public ticket closed.',
  crm_update:'One customer update per person per day.',
  crm_followup:'Creating or completing a follow-up.',
  calendar_entry:'Creating or rescheduling an event.',
  meeting_checkin:'Each attendee can check in once per meeting. Meeting length does not affect the points.',
  meeting_note:'One authored note per meeting when the author did not check in.',
  rate_entered:'One saved freight rate. Looking at the rate list alone earns no credit.',
  rate_update:'One substantive change per rate, person and day.',
  rate_import:'One successful import that adds or updates rates.',
  quote_entered:'One saved shipping or customer quote.',
  quote_update:'One substantive change per quote, person and day.',
  proforma_created:'One new pro forma invoice.',
  proforma_update:'One substantive change per PI, person and day.',
  proforma_linked:'One integration per PI and invoice pair. Converting the PI counts once.',
  warehouse_match:'One confirmed weight or pallet match.',
  bill_imported:'One run can include several files.',
  statement_reconciled:'One run can include several months for one account.',
  order_update:'One saved update.',
  order_updated:'One save can change several fields.',
  obsolete_order_updated:'One save can change several fields.',
  scan_out:'One action can cover several pallets.',
  obsolete_scan_out:'One action can cover several pallets.',
  work_feed_closed:'Only resolutions without separate action credit.'
};
const row={display:'flex',alignItems:'center',flexWrap:'wrap',gap:10};
const button={fontSize:13,fontWeight:650,border:'1px solid #516984',color:'#edf5ff',background:'#1b2e46',borderRadius:6,padding:'7px 12px',cursor:'pointer'};
const primary={...button,color:'#07172b',background:'#8ad4ff',borderColor:'#8ad4ff'};
const muted={color:'#bcd1e7',fontSize:12};
const field={border:'1px solid',borderRadius:5,padding:'6px 8px',colorScheme:'dark'};
const scale=Array.from({length:10},(_,i)=>i+1);

// Ignore individual assignments from earlier versions when editing team activities.
function individualOwners(assignments) {
  return Object.fromEntries(Object.entries(assignments).filter(([kind])=>!teamActivities.includes(kind)));
}

// effort = the numbers from 1 to 10 for the older grade. It is no longer shown, so its screen only sets who does what. A save keeps the numbers as they are.
export default function ActivityDifficulty({effort=true,ratings={},owners={},coOwners={},members=[],version,onSave,counts}) {
  const panelId=useId();
  const [open,setOpen]=useState(false);
  const [search,setSearch]=useState('');
  const [unrated,setUnrated]=useState(false);
  const [draft,setDraft]=useState(null);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  // Freeze the starting revision on the first edit. A report refresh must never
  // replace unsaved choices or let an old draft overwrite a later revision.
  const original=draft?.original ?? ratings;
  const values=draft?.values ?? ratings;
  const originalOwners=draft?.originalOwners ?? individualOwners(owners);
  const selectedOwners=draft?.selectedOwners ?? originalOwners;
  const originalCoOwners=draft?.originalCoOwners ?? individualOwners(coOwners);
  const selectedCoOwners=draft?.selectedCoOwners ?? originalCoOwners;
  const names=new Map(members.map(m=>[m.id,m.name]));
  const showOwners=names.size>0 || Object.keys(originalOwners).length>0;
  const stale=draft && draft.version!==version;
  const changes=kinds.filter(k=>values[k]!==original[k] || selectedOwners[k]!==originalOwners[k] ||
    selectedCoOwners[k]!==originalCoOwners[k]);
  const dirty=changes.length>0;
  const rated=kinds.filter(k=>values[k]!=null).length;
  const query=search.trim().toLowerCase();
  const visible=groups.map(([title,keys])=>[title,keys.filter(k=>
    labels[k] && (!unrated || original[k]==null || values[k]==null) &&
    [title,labels[k],units[k],k.replaceAll('_',' '),teamActivities.includes(k)?'whole team':'',
      names.get(selectedOwners[k]),names.get(selectedCoOwners[k])].join(' ').toLowerCase().includes(query)
  )]).filter(([,keys])=>keys.length);

  useEffect(()=>{
    if(!dirty) return;
    function warn(e) { e.preventDefault(); e.returnValue=''; }
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty]);

  function edit(kind,value,fieldName='rating') {
    if(stale || saving || (fieldName!=='rating' && teamActivities.includes(kind))) return;
    const next={...values}, nextOwners={...selectedOwners}, nextCoOwners={...selectedCoOwners};
    if(fieldName==='shared') {
      if(kind==='order_status' || !nextOwners[kind] || value===nextOwners[kind]) return;
      if(value) nextCoOwners[kind]=value;
      else delete nextCoOwners[kind];
    } else if(fieldName==='primary') {
      if(value && value===nextCoOwners[kind]) return;
      if(value) nextOwners[kind]=value;
      else {
        delete nextOwners[kind];
        delete nextCoOwners[kind];
      }
    } else if(value==='') delete next[kind];
    else next[kind]=Number(value);
    const changed=kinds.some(k=>next[k]!==original[k] || nextOwners[k]!==originalOwners[k] ||
      nextCoOwners[k]!==originalCoOwners[k]);
    setDraft(changed ? {values:next,selectedOwners:nextOwners,selectedCoOwners:nextCoOwners,
      original,originalOwners,originalCoOwners,version} : null);
    setError('');
    setStatus('');
  }

  function discard() {
    setDraft(null);
    setError('');
    setStatus(stale?'Latest saved settings loaded.':'Changes discarded.');
  }

  async function save() {
    if(!dirty || stale || saving) return;
    setSaving(true);
    setError('');
    try {
      await onSave(values,draft.version,selectedOwners,selectedCoOwners);
      setDraft(null);
      setStatus(!effort?'Saved. It counts from today.':showOwners?'Ratings and owners saved for the team, starting today.':'Ratings saved for the whole team, starting today.');
    } catch(e) {
      setError(e?.message || 'Save failed. Your changes are still here.');
    } finally {
      setSaving(false);
    }
  }

  return <section className="nt-activity-difficulty" aria-label="Activity difficulty"
    style={{background:'#101f33',border:'1px solid #3b536e',borderRadius:8,padding:12,margin:'10px 0',fontSize:13,color:'#eef6ff',lineHeight:1.5}}>
    <style>{`
      .nt-activity-difficulty :is(input,select,option) {background:#081522 !important;color:#f1f7ff !important;border-color:#627d99 !important}
      .nt-activity-difficulty input::placeholder {color:#bfd0e2 !important;opacity:1 !important}
      .nt-activity-difficulty :focus-visible {outline:2px solid #8ad4ff !important;outline-offset:2px}
      .nt-activity-difficulty button:not(:disabled):hover {filter:brightness(1.13)}
      .nt-activity-difficulty :disabled {cursor:default !important;opacity:.64}
    `}</style>
    <div style={row}>
      <button type="button" style={primary} aria-expanded={open} aria-controls={panelId}
        onClick={()=>setOpen(!open)}>{effort?'Rate activity difficulty':'Who does what'} <span aria-hidden="true">{open?'▴':'▾'}</span></button>
      {effort && <><span style={{fontWeight:650}}>{rated} of {kinds.length} rated</span>
      <progress aria-label="Activities rated" value={rated} max={kinds.length} style={{height:9,width:112,accentColor:'#6ee7b7'}}/>
      <span style={muted}>1 easy · 5 standard · 10 very difficult</span></>}
      {showOwners && <span style={muted}>{kinds.filter(k=>selectedOwners[k]).length} with a primary owner · {kinds.filter(k=>selectedCoOwners[k]).length} shared · {teamActivities.length} for the whole team</span>}
      {dirty && <span style={{color:'#fcd34d'}}>{saving?'Saving…':changes.length+' unsaved'}</span>}
      <span role="status" style={{color:'#86efca'}}>{status}</span>
    </div>
    <div id={panelId} hidden={!open}>
      {effort ? <p style={{margin:'12px 0 4px'}}>Rate the effort for one typical step. An unrated activity counts as 5. Changes apply to everyone from today (Eastern time), including work already completed today. Earlier dates keep their original ratings.</p> :
        <p style={{margin:'12px 0 4px'}}>Choose for each activity the main person and, if you like, a second one. Without a main person there is no second one. Tickets, tasks and approvals belong to the whole team.</p>}
      {effort && <>{showOwners && <p style={{marginBottom:6}}><b>Everyone can earn credit for tickets, tasks and approvals.</b> Assign each ticket’s primary owner on the ticket itself. For other activities, you can choose a primary owner and a second person to share responsibility. Clearing the primary owner clears both. Work Feed routing stays the same.</p>}
      <p style={{margin:'8px 0',padding:'7px 10px',borderLeft:'3px solid #fbbf24',background:'#182b42'}}><b style={{color:'#fcd34d'}}>New · Deadlines and signoffs</b><br/>
        The primary owner for Order stages is responsible for verified future shipping deadlines. Two different people must complete the first and second wire signoffs. Wire timeliness uses the signer’s planned send date.
      </p>
      <p style={muted}>For imports and reconciliations, rate one run. Successive items up to two minutes apart by the same person count together within a day. Reconciliations also group by account.</p></>}
      <div style={{...row,margin:'12px 0'}}>
        <input type="search" aria-label="Search activities" placeholder={showOwners?'Search activities, groups or owners':'Search activities or groups'} value={search}
          onChange={e=>setSearch(e.target.value)} style={{...field,flex:'1 1 210px',maxWidth:390,minWidth:0}}/>
        {effort && <button type="button" aria-pressed={unrated} style={unrated?primary:button} onClick={()=>setUnrated(!unrated)}>Unrated only</button>}
        {(query || unrated) && <button type="button" style={button} onClick={()=>{setSearch('');setUnrated(false);}}>Clear filters</button>}
        {counts && <span style={muted}>Counts show team steps in the selected period.</span>}
      </div>
      <div style={{maxHeight:'min(48vh, 480px)',overflowY:'auto',padding:'2px 6px 2px 2px'}}>
        {!visible.length && <p style={{padding:'8px 0'}}>{unrated && !query?'All activities are rated.':'No activities match those filters.'}</p>}
        {visible.map(([title,keys])=><fieldset key={title} style={{marginBottom:12,minWidth:0}}>
          <legend style={{color:'#a6daff',fontWeight:700,marginBottom:6}}>{title}</legend>
          {effort && teamActivities.includes(keys[0]) && <p style={{...muted,marginBottom:8}}>
            Each person earns credit for the tickets they create, work on or close, the Work Feed tasks they resolve and the approvals they complete.
            From December 14, only the primary assignee is graded on public ticket deadlines and updates.
            Anyone can close the ticket on time. While it stays open, the assignee must comment or make a substantive change at least every two workdays, even without a due date. Workdays run Monday through Saturday, Eastern time.
          </p>}
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,325px),1fr))',gap:6}}>
            {keys.map(k=><div key={k} style={{...row,justifyContent:'space-between',padding:'8px 10px',background:'#182b42',borderRadius:6,
              borderLeft:'3px solid '+(changes.includes(k)?'#fcd34d':(effort?values[k]!=null:selectedOwners[k] || teamActivities.includes(k))?'#6ee7b7':'#48607b')}}>
              <span style={{flex:'1 1 140px'}}>
                <b>{labels[k]}</b>
                {counts && <span style={muted}> · {counts[k]||0}</span>}
                {changes.includes(k) && <span style={{color:'#fcd34d',fontSize:12}}> · Edited</span>}
                {effort && units[k] && <span style={{...muted,display:'block'}}>{units[k]}</span>}
              </span>
              {effort && <select aria-label={labels[k]+' difficulty'} style={{...field,maxWidth:'100%',width:130,fontWeight:650}}
                disabled={saving || !!stale} value={values[k]??''} onChange={e=>edit(k,e.target.value)}>
                <option value="">Unrated (5)</option>
                {scale.map(n=><option key={n} value={n}>{n}{n===1?' · Easy':n===5?' · Standard':n===10?' · Very hard':''}</option>)}
              </select>}
              {teamActivities.includes(k) ? <div style={{flex:'1 0 100%',color:'#86efca',fontWeight:650}}>Whole team</div> :
              showOwners && <div style={{...row,flex:'1 0 100%',minWidth:0,gap:8}}>
                <label style={{flex:'1 1 140px',minWidth:0}}>
                  <span style={muted}>Primary owner</span>
                  <select aria-label={labels[k]+' primary owner'} style={{...field,width:'100%',display:'block'}}
                    disabled={saving || !!stale} value={selectedOwners[k]??''} onChange={e=>edit(k,e.target.value,'primary')}>
                    <option value="">Unassigned</option>
                    {selectedOwners[k] && !names.has(selectedOwners[k]) && <option value={selectedOwners[k]} disabled>Unavailable owner</option>}
                    {members.filter(m=>m.id!==selectedCoOwners[k]).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                </label>
                {k!=='order_status' && <label style={{flex:'1 1 140px',minWidth:0}}>
                  <span style={muted}>Shared owner</span>
                  <select aria-label={labels[k]+' shared owner'} style={{...field,width:'100%',display:'block'}}
                    disabled={saving || !!stale || !selectedOwners[k]} value={selectedCoOwners[k]??''} onChange={e=>edit(k,e.target.value,'shared')}>
                    <option value="">{selectedOwners[k]?'Unassigned':'Primary first'}</option>
                    {selectedCoOwners[k] && !names.has(selectedCoOwners[k]) && <option value={selectedCoOwners[k]} disabled>Unavailable owner</option>}
                    {members.filter(m=>m.id!==selectedOwners[k]).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                </label>}
              </div>}
            </div>)}
          </div>
        </fieldset>)}
      </div>
      {error && <p role="alert" style={{color:'#fecaca',marginTop:8}}>{error}</p>}
      {stale && !saving && <p role="alert" style={{color:'#fcd34d',marginTop:8}}>A newer version is available. Reloading will discard these edits and show the latest saved settings.</p>}
      <div style={{...row,paddingTop:12,borderTop:'1px solid #3b536e'}}>
        <button type="button" style={primary} onClick={save} disabled={!dirty || saving || !!stale}>{saving?'Saving…':'Save ratings'}</button>
        <button type="button" style={button} onClick={discard} disabled={!dirty || saving}>{stale?'Reload latest ratings':'Cancel changes'}</button>
        <span style={muted}>You can save a few ratings now and finish later.</span>
      </div>
    </div>
  </section>;
}

// Reads what the Hub already records and turns it into the Quality grade facts of each person, from December 14, 2026.
// Server only. Examples carry a ticket, order or invoice number and dates. Never a title, a name, an amount or a comment.
import { etDay, dayStart, qualityStart, ticketDays, orderItems, arrivalItems, covered, dueWith, firstDone, resultDays, loadMoment, sharesOn, ticketDay, isSunday, dayEnd, startWords, isDayPoints, answersStart } from './work-quality';
import { startingHistory, taskList, ruleOn, checkRule, newTaskKey, warehouseKind } from './work-tasks';
import { asksForRate, firstAnswer, openTimes } from './work-rates';
import { releasesOf, stageRank } from './order-lifecycle';
import { relKey } from './profitability';
import { shift, excusedDay } from './supervisor-time';
import { PROBLEM_KINDS } from './chat-problem';
import { goneNow } from './chat-removed-server';
import { chatGone, lineGone } from './chat-removed';
import { responseFacts, problemFacts, asksSomething, onlyThanks } from './work-responses';

const ordersSince='2026-12-01';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const time=value=>{ const ms=Date.parse(value||''); return Number.isFinite(ms) ? ms : null; };
const missing=error=>['42P01','PGRST205'].includes(error?.code);

export async function readAll(query,most=60000) {
  const out=[];
  for(let i=0;;i+=1000) {
    const {data,error}=await query().range(i,i+999);
    if(error || !Array.isArray(data)) throw error || Error('Unreadable');
    out.push(...data);
    if(data.length<1000) return out;
    if(out.length>=most) throw Error('Too many records');
  }
}
export async function readIn(ids,query,size=100) {
  const list=[...ids], parts=[];
  for(let i=0;i<list.length;i+=size) parts.push(list.slice(i,i+size));
  return (await Promise.all(parts.map(part=>readAll(()=>query(part))))).flat();
}

// The grade page asks again every minute. The long records are read once in 5 minutes and shared, to spare the database.
// What somebody saves on these screens (rules, ratings, answers, Done, "does not count", report cards) is always read fresh.
const keptFor=5*60000, kept=new Map();
export function once(name,read,env=process.env.VERCEL_ENV) {
  if(!env) return read();
  const before=kept.get(name), now=Date.now();
  if(before && now-before.at<keptFor) return before.answer;
  const answer=read();
  kept.set(name,{at:now,answer});
  answer.catch(()=>{ if(kept.get(name)?.answer===answer) kept.delete(name); });   // a failed read is tried again at once
  return answer;
}

async function read(query) {
  const {data,error}=await query();
  if(error || !Array.isArray(data)) throw error || Error('Unreadable');
  return data;
}

// The list of tasks and rules. null = the tables are not there yet, so the grade stays as it was.
export async function readTasks(db) {
  try {
    const [versions,difficulty,duties]=await Promise.all([
      readAll(()=>db.from('work_task_rules_32').select('task,version,effective,rule,changed_by,created_at').order('id')),
      readAll(()=>db.from('work_difficulty_versions').select('version,effective,owners').order('version')),
      read(()=>db.from('work_delivery_owners_24').select('duty,person'))
    ]);
    return taskList(versions,startingHistory(difficulty,Object.fromEntries(duties.map(d=>[d.duty,d.person]))));
  } catch(error) {
    if(missing(error)) return null;
    throw error;
  }
}
const latest=(rows,key)=>{
  const map=new Map();
  for(const r of rows) if(!(map.get(key(r))?.version>r.version)) map.set(key(r),r);
  return [...map.values()];
};
// The key of one piece of work: its own number in the Hub, never its words, because the words can change.
export const lineKey=(task,ref)=>task+'|'+ref;
export async function readSettings(db) {
  const [last]=await read(()=>db.from('work_settings_32').select('version,own_view').order('version',{ascending:false}).limit(1));
  return {version:last?.version??0,ownView:last?.own_view===true};
}
// The owner's "this does not count": the last answer for each line.
export const readExcused=async db=>latest(await readAll(()=>db.from('work_excused_32').select('line,name,version,counts,note,created_at').order('id')),e=>e.line);
export const readDone=async db=>latest(await readAll(()=>db.from('work_done_32').select('task,day,version,state,person,note,created_at').order('id')),d=>d.task+'/'+d.day);
const readRatings=db=>readAll(()=>db.from('work_day_ratings_32').select('person,day,version,points,note,changed_by,created_at').order('id'));
const readAnswers=db=>readAll(()=>db.from('work_mistakes_32').select('event,invoice,day,version,answer,person,created_at').order('id'));

// ── tickets ──
const quiet=/^(🔒 CLOSED by |📎 Attached:)/u;
const realText=text=>String(text||'').replace(/<[^>]*>|&nbsp;|\s/gi,'')!=='' && !quiet.test(text);
const ticketRecords=db=>once('tickets',async ()=>{
  const since=new Date(dayStart(qualityStart)).toISOString();
  const states=await readAll(()=>db.from('ticket_grade_states_22').select('seq,ticket,recorded,owner_id,due,phase').order('seq'));
  const tickets=(await readIn(new Set(states.map(s=>s.ticket)),ids=>db.from('tickets')
    .select('id,ticket_number,title,priority,created_at,status,is_private,is_confidential,private_to').in('id',ids).order('id')))
    .filter(t=>t.is_private!==true && t.is_confidential!==true && t.private_to==null);
  const [comments,changes]=await Promise.all([
    readAll(()=>db.from('ticket_comments').select('id,ticket_id,created_by,created_at,comment_text').eq('is_system',false).gte('created_at',since).order('id')),
    readAll(()=>db.from('audit_log').select('id,record_id,changed_by,created_at,old_values,new_values').eq('table_name','tickets').eq('action','update').gte('created_at',since).order('id'))
  ]);
  return {states,tickets,comments,changes};
});
async function ticketFacts(db,works,today,{later=null,rests=null}={}) {
  const {states,tickets,comments,changes}=await ticketRecords(db);
  // The Hub began to write down ticket owners and dates on December 15. A ticket that nobody changed before that was the same the day before.
  const moved=new Map();
  const updates=new Map(), touched=(ticket,person,at)=>{
    if(!person) return;
    if(!updates.has(ticket)) updates.set(ticket,new Set());
    updates.get(ticket).add(person+'/'+etDay(Date.parse(at)));
  };
  for(const c of comments) if(realText(c.comment_text)) touched(c.ticket_id,c.created_by,c.created_at);
  for(const a of changes) {
    const real=['priority','status','title','description'].some(k=>a.old_values && Object.hasOwn(a.old_values,k) &&
      Object.hasOwn(a.new_values||{},k) && JSON.stringify(a.old_values[k])!==JSON.stringify(a.new_values[k]));
    if(real) touched(a.record_id,a.changed_by,a.created_at);
    if(!(moved.get(a.record_id)<=a.created_at) && ['status','assigned_to','due_date'].some(k=>Object.hasOwn(a.new_values||{},k))) moved.set(a.record_id,a.created_at);
  }
  const history=new Map();
  for(const s of states) {
    if(!history.has(s.ticket)) history.set(s.ticket,[]);
    history.get(s.ticket).push({day:etDay(Date.parse(s.recorded)),at:Date.parse(s.recorded),owner:s.owner_id,due:s.due,phase:s.phase});
  }
  const days=[], good=[], bad=[], asked=[];
  for(const t of tickets) {
    const list=history.get(t.id), number=String(t.ticket_number||'').slice(0,20), first=list[0], made=etDay(Date.parse(t.created_at));
    // An older one starts the day before the rules, so a due date that had already passed stays passed: no new days for it.
    if(first.day>=qualityStart && made<first.day && !(Date.parse(moved.get(t.id))<first.at)) first.day=made>=qualityStart ? made : shift(qualityStart,-1);
    if(asksForRate(t.title)) asked.push(askedLine(t,list));
    for(const d of ticketDays({made:etDay(Date.parse(t.created_at)),priority:t.priority,states:list,updates:updates.get(t.id)||new Set(),works,today,later,...(rests ? {rests:date=>rests(number,date)} : {})})) {
      days.push({...d,ticket:number,id:t.id});
      if(d.closed && !d.late) good.push([d.person,d.date,number]);
    }
    for(let i=1;i<list.length;i++) if(list[i-1].phase==='closed' && (list[i].phase==='open' || (list[i].phase==='excluded' && list[i].owner)) && list[i].day>=qualityStart) {
      // A simultaneous reassignment at close must not transfer the mistake to the new owner.
      const previous=list[i-2]?.owner??list[i-1].owner;
      if(previous) bad.push([previous,{date:list[i].day,kind:'ticket_reopened',label:'Ticket '+number,key:number+' '+list[i].day}]);
    }
  }
  return {days,good,bad,asked};
}

// Only ids, times and read marks. No text, alert payloads, contact lists or money amounts enter the grade.
// The words of a message are looked at right here for two questions, does it ask something and is it only a thank you, and dropped.
async function readResponses(db) {
  const since=new Date(dayStart(qualityStart)).toISOString();
  const [marks,every,asks,messages,users]=await Promise.all([
    readAll(()=>db.from('hub_loop_events')
      .select('id,subject,kind,person_id,at,line:data->>line,from_line:data->>from,person:data->>person,people:data->people,hub:data->>hub,boss:data->>boss').in('kind',['chat_opened','chat_acked',...PROBLEM_KINDS]).gte('at',since).order('id')),
    readAll(()=>db.from('hub_chat_lines').select('id,chat_id,person_id,kind,at,agreement_id,body').gte('at',since).order('id')),
    readAll(()=>db.from('preload_invoice_asks_1').select('id,asked_by,asked_at,answered_by,answered_at,closed_at').gte('asked_at',since).order('id')),
    readAll(()=>db.from('announcements').select('id,posted_by,target_user,active,created_at').gte('created_at',since).order('created_at').order('id')),
    readAll(()=>db.from('users').select('id,role,active,created_at,reports_to').eq('active',true).order('id'))
  ]);
  // v55.83-AKL: an agreement that was undone is no message any more: nobody loses or earns points for it
  const undone=new Set((await readIn(new Set(every.map(l=>l.agreement_id).filter(Boolean)),part=>db.from('hub_agreement_answers').select('agreement_id').eq('answer','withdrawn').in('agreement_id',part).order('id'))).map(a=>a.agreement_id));
  // v55.83-AMF: what a super admin deleted counts for nobody: a deleted conversation is not there at all, with its problem; a deleted message asks nobody.
  // Whoever answered somebody with it did answer, so from answersStart on it stays as a line that needs no answer. Before that day only opening counted.
  const gone=await goneNow(db);
  if(!gone) throw Error('What was deleted in Messages could not be read');
  const events=marks.filter(e=>!chatGone(gone,String(e.subject).replace(/^CHAT:/i,'')));
  const lines=every.filter(l=>!undone.has(l.agreement_id) && !chatGone(gone,l.chat_id) && !(lineGone(gone,l.id) && etDay(Date.parse(l.at))<answersStart))
    .map(({body,...l})=>lineGone(gone,l.id) ? {...l,agreement_id:null,asks:false,small:true} : {...l,asks:asksSomething(body),small:onlyThanks(body)});
  const [members,acks]=await Promise.all([
    readIn(new Set(lines.map(l=>l.chat_id)),part=>db.from('hub_chat_members').select('chat_id,person_id,read_at,read_line_id').in('chat_id',part).order('chat_id').order('person_id')),
    readIn(new Set(messages.map(m=>m.id)),part=>db.from('announcement_acks').select('announcement_id,user_id,acked_at').in('announcement_id',part).order('id'))
  ]);
  return {events,lines,members,asks,messages,acks,users};
}
// The open tickets only, for the list of today and the alerts.
async function askedNow(db) {
  const list=(await readAll(()=>db.from('tickets').select('id,ticket_number,title,created_at,status,is_private,is_confidential,private_to').neq('status','Closed').order('id')))
    .filter(t=>t.is_private!==true && t.is_confidential!==true && t.private_to==null && asksForRate(t.title));
  const states=await readIn(list.map(t=>t.id),ids=>db.from('ticket_grade_states_22').select('seq,ticket,recorded,phase').in('ticket',ids).order('seq'));
  return list.map(t=>askedLine(t,states.filter(s=>s.ticket===t.id).map(s=>({at:Date.parse(s.recorded),phase:s.phase}))));
}
function askedLine(t,states) {
  const number=String(t.ticket_number||'').slice(0,20), made=Date.parse(t.created_at);
  return {id:t.id,number,title:t.title,made,open:openTimes(made,states),label:'Ticket '+number};
}
async function rateFacts(db,asked) {
  if(!asked.length) return [];
  const since=new Date(Math.min(...asked.map(a=>a.made))).toISOString();
  const [rates,quotes,bookings]=await once('rates '+since,()=>Promise.all([
    readAll(()=>db.from('shipping_rates').select('id,created_at,destination,port_of_discharge,notes,booking_notes,shipment_reference').gte('created_at',since).order('id')),
    readAll(()=>db.from('shipping_quotes').select('id,created_at,destination,port_of_discharge,notes,shipment_reference').gte('created_at',since).order('id')),
    readAll(()=>db.from('shipping_bookings').select('id,created_at,notes,order_number,shipment_reference').gte('created_at',since).order('id'))
  ]));
  const lines=[...rates,...quotes,...bookings].map(r=>({at:Date.parse(r.created_at),places:[r.destination,r.port_of_discharge],
    texts:[r.notes,r.booking_notes,r.order_number,r.shipment_reference].filter(Boolean)}));
  // One clock for each time the ticket was open. Closed without a rate: it stops there and never earns credit, whatever is saved later.
  // Opened again: a new clock, unless the rate was there already. A ticket from before the first day starts with a full clock on the first day.
  return asked.flatMap(a=>{
    const first=firstAnswer(lines,a,a.made), out=[];
    for(const [from,closed] of a.open) {
      if(out.length && first!=null && first<=from) break;
      const done=first!=null && (closed==null || first<=closed) ? first : null;
      out.push({arrived:Math.max(from,dayStart(qualityStart)),done,closed,loading:null,ref:'t'+a.id,label:a.label,url:'/?tkt='+a.id});
      if(done!=null) break;
    }
    return out;
  });
}

// ── orders ──
// The first time the order got to a stage. An order that is opened again for a correction keeps it.
// unseen = it stood there already when the Hub looked the first time, so nobody knows when it was done.
function reached(facts,name,stage) {
  const rank=stageRank(stage), seen=firstDone((facts.stage||[]).filter(s=>stageRank(s.value)>=0),v=>stageRank(v)>=rank);
  // The Warehouse knows the exact time. Without it: the first moment the Hub saw it, never a later one.
  const exact=(facts[name]||[]).map(f=>time(f.value)).filter(t=>t!=null).sort((a,b)=>a-b)[0], back=seen?.back||[];
  const at=exact??seen?.at??null;
  return {at,unseen:exact==null && !!seen && !seen.proven,back,last:back.length ? back.at(-1)[1] : at};
}
export function buildOrder(id,facts,delivery,release,invoiced) {   // queue and te are for the owner's own alerts only
  const last=name=>facts[name]?.at(-1)?.value||'';
  const papers=delivery && !delivery.invalidated ? time(delivery.first_yes) : null;
  const yes=delivery?.doc_value==='yes';
  const steps={left:reached(facts,'left','preload'),inProcess:reached(facts,'sip','shipping_in_process'),shipped:reached(facts,'ship','shipped')};
  return {
    id,release,label:release ? 'Order '+release : 'Order #'+id,
    load:facts.load,deposit:facts.deposit,orange:facts.orange?.filter(o=>o.value!==''),queue:facts.queue,te:facts.te,
    left:steps.left.at,inProcess:steps.inProcess.at,shipped:steps.shipped.at,unseen:Object.keys(steps).filter(k=>steps[k].unseen),
    back:Object.fromEntries(Object.entries(steps).map(([k,s])=>[k,s.back])),sent:steps.shipped.last,shippedDay:last('shipday')||null,invoiced,
    papers,papersNotNeeded:delivery?.doc_value==='na',papersUnproven:yes && papers==null,
    ended:last('ended')==='1' ? facts.ended.at(-1).at : null
  };
}
// Before the Hub wrote down load dates, its own warnings did: each one kept the load date of that moment.
export function withWarnings(load,warnings) {
  const early=warnings.filter(w=>/^\d{4}-\d\d-\d\d \d\d:\d\d/.test(w.scheduled||'') && !(Date.parse(w.first_seen_at)>=load?.[0]?.at))
    .map(w=>({at:Date.parse(w.first_seen_at),value:w.scheduled.slice(0,16)})).sort((a,b)=>a.at-b.at);
  return [...early,...(load||[])].filter((s,i,all)=>!i || s.value!==all[i-1].value);
}
// When the Hub last looked at the orders. Asked before the records are read, so none of them can be older than it by accident.
async function lastLook(db) {
  const {data,error}=await db.from('work_order_looks_32').select('seen_at').order('seen_at',{ascending:false}).limit(1);
  if(error || !Array.isArray(data)) throw error || Error('Unreadable');
  return time(data[0]?.seen_at);
}
// Did the Hub see the box "Customer Email and all paperwork completed" of this very order, with an answer or empty? Only then can an empty
// box be a miss. "unverified" without an answer proves nothing: the hour of shipping is not sure, or the Warehouse does not send the box,
// and the record does not say which. What other orders show is no proof for this one. A record that missed the last look may be over by now.
export function papersSeen(delivery,look) {
  if(!delivery || (look!=null && time(delivery.seen_at)<look)) return false;
  return ['yes','no','na'].includes(delivery.doc_value) || ['pending','overdue'].includes(delivery.doc_state);
}
export async function orderFacts(db) {
  const [look,rows,delivery,index,invoices,warnings]=await once('orders',async ()=>[await lastLook(db),...await Promise.all([
    readAll(()=>db.from('work_order_facts_32').select('order_id,fact,seen_at,value').order('order_id').order('fact').order('seen_at')),
    readAll(()=>db.from('work_delivery_24').select('order_id,shipped_at,first_yes,seen_at,doc_state,doc_value,invalidated').order('order_id')),
    readAll(()=>db.from('warehouse_reference_index_24').select('order_id,release').order('order_id')),
    readAll(()=>db.from('accounting_invoices').select('id,release_number,po_so_number,record_status,created_at').gte('created_at','2026-06-01').order('id')),
    readAll(()=>db.from('order_alerts').select('order_id,first_seen_at,scheduled:payload->>scheduled').eq('source','nextrade-live').gte('first_seen_at',ordersSince).order('id'))
  ])]);
  // An invoice that was cancelled and made again keeps the day of the first one.
  const made=new Map(), releaseOf=new Map(), live=new Set();
  for(const i of invoices) {
    const keys=[...releasesOf(i.release_number),...releasesOf(i.po_so_number)], at=time(i.created_at);
    releaseOf.set(i.id,keys);
    for(const key of keys) {
      if(i.record_status==='active') live.add(key);
      if(!(made.get(key)<=at)) made.set(key,at);
    }
  }
  const papers=new Map(delivery.map(d=>[String(d.order_id),d])), releases=new Map(index.map(r=>[String(r.order_id),r.release]));
  const facts=new Map();
  for(const r of rows) {
    const id=String(r.order_id);
    if(!facts.has(id)) facts.set(id,{});
    (facts.get(id)[r.fact]??=[]).push({at:Date.parse(r.seen_at),value:r.value});
  }
  const orders=[...facts].map(([id,f])=>{
    const release=String(releases.get(id)||'').trim().slice(0,24), warned=warnings.filter(w=>String(w.order_id)===id);
    return {...buildOrder(id,warned.length ? {...f,load:withWarnings(f.load,warned)} : f,papers.get(id),release,live.has(relKey(release)) ? made.get(relKey(release)) : null),
      papersUnseen:!papersSeen(papers.get(id),look)};
  });
  // since = the first time the Hub wrote anything down: what was there then has no known beginning
  // facts = the same records as they were written down, for the new grade
  return {orders,releaseOf,facts,look,since:rows.reduce((first,r)=>Math.min(first,Date.parse(r.seen_at)),Infinity)};
}

// ── money and bills ──
// A line the bank has not settled yet, and a second copy of a line, are not money that arrived.
const moneyRecords=db=>once('money',async ()=>{
  const rows=(await readAll(()=>db.from('bank_transactions').select('id,date,created_at,pending,review_status').eq('classification','customer_payment')
    .gte('date',ordersSince).order('id'))).filter(r=>r.pending!==true && r.review_status!=='duplicate');
  const ids=rows.map(r=>r.id);
  const [payments,links]=await Promise.all([
    readIn(ids,part=>db.from('accounting_invoice_payments').select('id,bank_transaction_id,accounting_invoice_id,created_at,updated_at,voided,voided_at').in('bank_transaction_id',part).order('id')),
    readIn(ids,part=>db.from('order_deposit_links').select('id,bank_transaction_id,order_id,linked_at,voided,voided_at').in('bank_transaction_id',part).order('id'))
  ]);
  return {rows,matches:[...payments,...links]};
});
async function moneyFacts(db,orders,releaseOf) {
  const {rows,matches}=await moneyRecords(db);
  const byRelease=new Map(orders.filter(o=>o.release).map(o=>[relKey(o.release),o])), byId=new Map(orders.map(o=>[o.id,o])), proofs=new Map();
  for(const p of matches) {
    const at=time(p.created_at??p.linked_at), order=p.order_id!=null ? byId.get(String(p.order_id)) : (releaseOf.get(p.accounting_invoice_id)||[]).map(k=>byRelease.get(k)).find(Boolean);
    if(!proofs.has(p.bank_transaction_id)) proofs.set(p.bank_transaction_id,[]);
    proofs.get(p.bank_transaction_id).push({at,gone:p.voided===true ? time(p.voided_at)??time(p.updated_at)??at : null,order});
  }
  return rows.map(r=>{
    const list=(proofs.get(r.id)||[]).sort((a,b)=>a.at-b.at), order=list.find(p=>p.gone===null)?.order, load=order?.load?.at(-1)?.value;
    return {arrived:time(r.created_at),...covered(list),loading:load ? loadMoment(load) : null,ref:'p'+r.id,link:order ? '/?order='+order.id : undefined,
      label:'Customer payment of '+r.date+(order ? ' for '+order.label.toLowerCase() : '')};
  });
}
const billLog=db=>once('bill log',()=>readAll(()=>db.from('hub_audit_log').select('id,at,actor_id,action,entity_id').in('action',['bill_validated','bill_validation_reopened']).gte('at','2026-11-01').order('at').order('id')));
export async function billFacts(db) {
  const [rows,log]=await Promise.all([once('bills',()=>readAll(()=>db.from('vendor_bills').select('id,release_number,created_at,validated_at,validation_status,disputed')
    .eq('record_status','active').gte('created_at',ordersSince).order('id'))),billLog(db)]);
  const proofs=new Map(rows.map(r=>[String(r.id),[]]));
  for(const b of log) {
    const list=proofs.get(String(b.entity_id)), last=list?.at(-1);
    if(b.action==='bill_validated') list?.push({at:time(b.at),gone:null}); else if(last && last.gone===null) last.gone=time(b.at);
  }
  const checks=r=>{
    const list=proofs.get(String(r.id)), valid=r.validation_status==='validated';
    if(valid && !list.some(p=>p.gone===null)) list.push({at:time(r.validated_at),gone:null});
    // Not valid now, and the log does not say since when: open, as if it was never validated.
    return valid || !list.some(p=>p.gone===null) ? covered(list) : {done:null};
  };
  return rows.map(r=>({arrived:time(r.created_at),...checks(r),loading:null,ref:'b'+r.id,url:'/?bills=check',disputed:r.disputed===true,
    label:'Bill'+(r.release_number ? ' for '+String(r.release_number).slice(0,24) : '')+' entered '+etDay(Date.parse(r.created_at))}));
}

// A wire belongs to its planned day and to its own number, signed or not. Wires that were stopped, turned back or only written down later stay out.
// All wires and all their date changes are read (some ten a month): a wire can be entered long before the day it is planned for.
export const wireRecords=db=>once('wires',()=>Promise.all([
  readAll(()=>db.from('wire_packages').select('id,seq,planned_send_date,created_at,signoff1_at,signoff2_at,cancelled_at,reversed_at,after_the_fact').order('id')),
  readAll(()=>db.from('hub_audit_log').select('id,at,entity_id,action,details').in('action',['wire_date_changed','wire_package_updated']).order('at').order('id'))
]));
// The day a wire had to be approved: a date can be moved until it has passed. A day before the first signature was there is nobody's miss.
export function wireDay(wire,moves) {
  const signed=time(wire.signoff1_at), approved=time(wire.signoff2_at), made=time(wire.created_at);
  const counts=day=>!!day && signed!=null && etDay(signed)<=day && etDay(made)<=day;
  let day=moves.length ? moves[0].from : wire.planned_send_date;
  for(const m of moves) {
    if(approved!=null && m.at>=approved) return counts(day) ? day : null;
    if(counts(day) && m.at>=dayEnd(day)) return day;
    day=m.to;
  }
  return counts(wire.planned_send_date) ? wire.planned_send_date : null;
}
async function wireFacts(db) {
  const [wires,log]=await wireRecords(db), moves=new Map();
  for(const a of log) {
    const change=a.action==='wire_date_changed' ? a.details : a.details?.changes?.wire_date;
    if(!change) continue;
    if(!moves.has(a.entity_id)) moves.set(a.entity_id,[]);
    moves.get(a.entity_id).push({at:time(a.at),from:change.from||null,to:change.to||null});
  }
  return wires.filter(w=>!w.cancelled_at && !w.reversed_at && w.after_the_fact!==true).map(w=>({day:wireDay(w,moves.get(String(w.id))||[]),
    signed:time(w.signoff1_at),done:time(w.signoff2_at),ref:'w'+w.id,label:'Wire WP-'+String(w.seq||0).padStart(4,'0'),url:'/?wire='+w.id})).filter(w=>w.day);
}

// ── mistakes ──
const invoiceRecords=db=>once('invoices',async ()=>{
  const since=new Date(dayStart(qualityStart)).toISOString();
  const [reopened,approved]=await Promise.all([
    readAll(()=>db.from('preload_invoice_history_1').select('id,at,invoice_id').gte('at',since)
      .eq('details->before->>approval_status','approved').eq('details->after->>approval_status','internal_review').order('id')),
    readAll(()=>db.from('accounting_invoices').select('id,created_by,approved_at,approval_status').eq('record_status','active').gte('approved_at',since).order('id'))
  ]);
  const made=new Map((await readIn(new Set(reopened.map(r=>r.invoice_id).filter(Boolean)),ids=>db.from('accounting_invoices')
    .select('id,invoice_number,release_number,created_by').in('id',ids).order('id'))).map(i=>[i.id,i]));
  return {reopened,approved,made};
});
async function mistakeFacts(db) {
  const [{reopened,approved,made},answers,bills]=await Promise.all([invoiceRecords(db),readAnswers(db),billLog(db)]);
  const answer=new Map(latest(answers,a=>String(a.event)).map(a=>[String(a.event),a]));
  const good=[], bad=[], events=[];
  for(const r of reopened) {
    const i=made.get(r.invoice_id), a=answer.get(String(r.id));
    if(!i) continue;
    const label='Invoice '+String(i.invoice_number||i.release_number||'').slice(0,40), day=etDay(Date.parse(r.at));
    events.push({event:String(r.id),day,label,maker:i.created_by,answer:a?.answer||'undecided',version:a?.version||0});
    if(a?.answer==='ours') bad.push([a.person,{date:day,kind:'invoice_reopened',label}]);
  }
  for(const i of approved) if(i.approval_status==='approved' && i.created_by) good.push([i.created_by,etDay(Date.parse(i.approved_at))]);
  const checked=new Map();
  for(const b of bills) {
    const day=etDay(Date.parse(b.at)), before=checked.get(b.entity_id);
    if(b.action==='bill_validated') { if(b.actor_id) checked.set(b.entity_id,{person:b.actor_id,day}); continue; }
    if(before && day>=qualityStart) bad.push([before.person,{date:day,kind:'bill_reopened',label:'Bill validated '+before.day,key:'bill '+b.id,bill:b.entity_id}]);   // key = the event, for what the owner took off. bill = what the screen opens
    checked.delete(b.entity_id);
  }
  for(const c of checked.values()) if(c.day>=qualityStart) good.push([c.person,c.day]);
  return {good,bad,events};
}

// Start the matching clock when the Hub actually received the row. An import's bank date
// and a later edit of an old check are not evidence of a late response.
async function egyptFacts(db,uses) {
  const since=new Date(dayStart(qualityStart)).toISOString();
  const [credits,checks,log]=await Promise.all([
    uses('egypt_credit') ? once('Egypt credits',()=>readAll(()=>db.from('egypt_bank_transactions')
      .select('id,created_at,amount,hidden,deleted_at,is_owner_deposit,matched_at,matched_invoice_id,matched_treasury_id')
      .gte('created_at',since).order('id'))) : [],
    uses('egypt_due') ? once('Egypt checks',()=>readAll(()=>db.from('checks')
      .select('id,created_at,due_date,check_date,status,replaced_by_id').order('id'))) : [],
    uses('egypt_due') ? once('Egypt check changes',()=>readAll(()=>db.from('audit_log')
      .select('id,record_id,created_at,status:new_values->>status,previous:old_values->>status')
      .eq('table_name','checks').eq('action','update').gte('created_at',since).order('created_at').order('id'))) : []
  ]);
  return egyptItems(credits,checks,log);
}

export function egyptItems(credits,checks,log) {
  const receipts=[],instruments=[],first=new Map();
  const reported=new Set(['deposited','collected','cleared','bounced']);
  for(const change of log) if(reported.has(change.status) && change.previous!==change.status && !first.has(change.record_id))
    first.set(change.record_id,time(change.created_at));
  for(const c of credits) {
    const arrived=time(c.created_at), linked=c.matched_invoice_id || c.matched_treasury_id;
    if(c.hidden || c.deleted_at || c.is_owner_deposit || !(Number(c.amount)>0) || !(arrived>=dayStart(qualityStart))) continue;
    const done=time(c.matched_at);
    if(linked ? !(done>=arrived) : c.matched_at!=null) continue;
    receipts.push({ref:'e'+c.id,label:'Egypt credit received '+etDay(arrived)+' · '+String(c.id).slice(-6),arrived,done});
  }
  for(const c of checks) {
    const day=c.due_date||c.check_date?.slice(0,10), start=time(c.created_at);
    if(!day || day<qualityStart || start==null || start>=dayEnd(day) || c.replaced_by_id) continue;
    const done=first.get(c.id);
    if(c.status==='pending' ? done!=null : !reported.has(c.status) || !(done>=start)) continue;
    instruments.push({ref:'c'+c.id,label:'Egypt check due '+day+' · '+c.id.slice(-6),start,due:dayEnd(day),done:done??null});
  }
  return {receipts,instruments};
}

// ── tasks on a calendar ──
export function dueDays(rule,today) {
  const out=[];
  const last=rule.done==='pressed' ? shift(today,31) : today;                // the coming one is shown, so Done can be pressed early
  for(let date=qualityStart;date<=last;date=shift(date,1)) {
    if(isSunday(date)) continue;
    if(date>today && out.at(-1)?.[1]>=today) break;
    const day=new Date(date+'T12:00:00Z');
    if(rule.starts==='workday') out.push([date,date]);
    if(rule.starts==='weekly' && day.getUTCDay()===rule.when) out.push([shift(date,-6),date]);
    if(rule.starts==='monthly') {
      const planned=date.slice(0,8)+String(rule.when).padStart(2,'0');
      if(date===(isSunday(planned) ? shift(planned,1) : planned)) out.push([date.slice(0,8)+'01',date]);
    }
  }
  return out;
}

// facts = {orders, money, bills, rates, wires, presses, works, blind}, rows = the daily counts of the grade.
// works(person,date,sunday) = scheduled that day. blind = the people whose Warehouse work could not be read.
// Every piece of work of one rule: {line,label,start,due,done,scores:[[date,score]],by,state}. by = still open and due then.
export function ruleItems(task,rule,facts,rows,now) {
  const today=etDay(now), out=[], none={start:null,due:null,done:null};
  const here=facts.works ? date=>rule.people.some(p=>facts.works(p.id,date,rule.sunday)) : ()=>true;
  const add=(ref,label,item,scores,more)=>out.push({line:lineKey(task.task,ref),label,start:item.start,due:item.due,done:item.done,scores,...more});
  const timedOut=item=>item.beforeDay ? item : {...item,due:dueWith(item.due,here,rule.sunday)};
  const clock=(ref,label,item,url,link=url)=>add(ref,label,item,resultDays({...rule,...item,now,here}),{...(item.done==null && Number.isFinite(item.due) ? {by:item.due,url} : {}),...(link ? {link} : {})});
  if(['load_date','loading','shipped'].includes(rule.starts)) {
    for(const order of facts.orders) for(const item of orderItems(order,rule,now)) clock('o'+order.id,order.label,timedOut(item),'/?order='+order.id);
  } else if(rule.starts==='egypt_due') {
    for(const r of facts.instruments||[]) if(r.start<=now) clock(r.ref,r.label,timedOut(r));
  } else if(['money_in','bill_in','rate_ticket','egypt_credit'].includes(rule.starts)) {
    for(const r of {money_in:facts.money,bill_in:facts.bills,rate_ticket:facts.rates,egypt_credit:facts.receipts}[rule.starts]||[]) {
      if(r.arrived==null) continue;
      for(const item of arrivalItems(r,rule).map(timedOut)) {
        if(item.done==null && r.closed!=null) { if(r.closed<=item.due) continue; item.done=r.closed; }
        clock(r.ref,r.label,item,r.url,r.link??r.url);
      }
    }
  } else if(rule.starts==='wire_planned') {
    for(const w of facts.wires||[]) {
      // The day ends at midnight: an approval at midnight itself belongs to the next day.
      const due=dayEnd(w.day), open=w.done==null || w.done>now;
      add(w.ref,w.label,{start:w.signed,due,done:open ? null : w.done},open && due>now ? [] : [[w.day,!open && w.done<due ? 100 : 0]],open ? {by:due,url:w.url} : {});
    }
  } else {
    const people=new Set(rule.people.map(p=>p.id)), unread=(rule.kinds||[]).some(warehouseKind) && rule.people.some(p=>facts.blind?.has(p.id));
    for(const [from,to] of dueDays(rule,today)) {
      if(rule.done==='pressed') {
        const press=facts.presses?.get(task.task+'/'+to), state=press?.state==='undone' ? undefined : press?.state;
        const score=state==='confirmed' ? 100 : state==='done' || to>=today ? null : 0;   // waiting for the second person: nobody gains or loses
        add(to,to,none,score==null ? [] : [[to,score]],{state,version:press?.version||0,...(to>=today && state!=='confirmed' ? {by:dayEnd(to)} : {})});
        continue;
      }
      const done=rows.some(r=>people.has(r.person) && rule.kinds.includes(r.kind) && r.date>=from && r.date<=to);
      if(unread && !done) continue;                                          // the Warehouse did not answer: nobody is called late for it
      add(to,to,none,done || to<today ? [[to,done ? 100 : 0]] : [],done || to<today ? {} : {by:dayEnd(to)});
    }
  }
  return out;
}
// What counts in the grade: [{task,rule,label,start,due,done,scores}]. One pass for each version, and each day keeps the version of that day.
export function taskItems(tasks,facts,rows,now) {
  const out=[];
  for(const task of tasks) for(const {rule} of task.history) if(rule.on) for(const {by,state,version,url,...item} of ruleItems(task,rule,facts,rows,now)) {
    const scores=item.scores.filter(([date])=>date>=qualityStart && ruleOn(task,date)===rule);
    if(scores.length) out.push({task:task.task,rule,...item,scores});
  }
  return out;
}
// What is still open today, by the rules of today, the most urgent first.
export function openItems(tasks,facts,rows,now) {
  return tasks.filter(t=>t.rule.on).flatMap(t=>ruleItems(t,ruleOn(t,etDay(now))||t.rule,facts,rows,now).filter(i=>i.by!=null)
    .map(({line,label,by,start,state,version,url})=>({task:t.task,rule:t.rule,line,label,by,start,state,version,url,late:by<now}))).sort((a,b)=>a.by-b.by);
}
function openList(tasks,facts,rows,now,works,counts) {
  const today=etDay(now), away=(id,d)=>!works(id,d,true);
  return openItems(tasks,facts,rows,now).filter(i=>counts(i.line)).map(({rule,...i})=>({...i,name:rule.name,done:rule.done,starts:rule.starts,team:rule.people.map(p=>p.id),
    people:sharesOn(rule.people,today,away).map(p=>p.id)}));
}
// Done was pressed, and a second person has not answered yet.
const waitingFor=(tasks,done)=>done.filter(d=>d.state==='done' && tasks.some(t=>t.task===d.task)).map(({task,day,version,person,note})=>{
  const {rule}=tasks.find(t=>t.task===task);
  return {task,day,version,person,note,name:rule.name,checker:rule.checker||null};
});
const usesOf=tasks=>start=>tasks.some(t=>t.history.some(h=>h.rule.on && h.rule.starts===start));
const countsOf=excused=>{ const left=new Set(excused.filter(e=>!e.counts).map(e=>e.line)); return line=>!left.has(line); };
// sunday = this work counts Sundays too: then only a vacation excuses that day.
export const worksOf=people=>{
  const known=new Map(people.map(p=>[p.id,p]));
  return (id,date,sunday=false)=>known.has(id) && (isSunday(date) ? sunday && !known.get(id).calendar?.vacation?.[date] : !excusedDay(known.get(id),date));
};
// Every active person with the days off and vacations since the first day, without the attendance records.
export async function readCalendars(db) {
  const [people,days]=await Promise.all([
    readAll(()=>db.from('users').select('id').eq('active',true).order('id')),
    readAll(()=>db.from('attendance_calendar_30').select('person,kind,period,day').gte('day',qualityStart).order('person').order('day'))
  ]);
  return people.map(({id})=>{
    const mine=days.filter(d=>d.person===id);
    return {id,calendar:{off:Object.fromEntries(mine.filter(d=>d.kind==='off').map(d=>[d.period,d.day])),vacation:Object.fromEntries(mine.filter(d=>d.kind==='vacation').map(d=>[d.day,true]))}};
  });
}

// Only what is open right now, without the grades: for the own page and the alerts. people = every active person with their calendar.
export async function openWork(db,people,rows,now=Date.now()) {
  const tasks=await readTasks(db);
  if(!tasks) return null;
  const uses=usesOf(tasks);
  const [{orders,releaseOf},bills,rates,wires,excused,done]=await Promise.all([
    orderFacts(db),uses('bill_in') ? billFacts(db) : [],uses('rate_ticket') ? askedNow(db).then(list=>rateFacts(db,list)) : [],uses('wire_planned') ? wireFacts(db) : [],readExcused(db),readDone(db)
  ]);
  const [money,egypt]=await Promise.all([uses('money_in') ? moneyFacts(db,orders,releaseOf) : [],egyptFacts(db,uses)]);
  const works=worksOf(people), facts={...egypt,orders,money,bills,rates,wires,works,presses:new Map(done.map(d=>[d.task+'/'+d.day,d]))};
  return {tasks,open:openList(tasks,facts,rows,now,works,countsOf(excused)),waiting:waitingFor(tasks,done)};
}

const empty=()=>({tickets:[],items:[],good:[],bad:[],ratings:[]});

// people = every active person with their days and calendar. rows = the daily counts already read for the grade.
// blind = the people whose Warehouse work is missing in those counts.
// here(person,date) = tickets and messages count for this person on that day, clock = the minutes of a day for messages (work-responses.js): only for somebody
// who does not owe every workday (grade5-server.js). tickets = the two ticket rules of the new grade (ticketDays): later and rests.
export async function qualityFacts(db,people,rows,now=Date.now(),blind=new Set(),{here=null,clock=null,tickets:rule}={}) {
  const today=etDay(now);
  if(today<qualityStart) return null;
  const tasks=await readTasks(db);
  if(!tasks) return null;
  const works=worksOf(people), there=here ? (id,date,sunday)=>works(id,date,sunday) && here(id,date) : works, uses=usesOf(tasks);
  const [tickets,mistakes,ratings,{orders,releaseOf},bills,wires,excused,done,settings]=await Promise.all([
    ticketFacts(db,there,today,rule),mistakeFacts(db),readRatings(db),orderFacts(db),uses('bill_in') ? billFacts(db) : [],uses('wire_planned') ? wireFacts(db) : [],readExcused(db),readDone(db),readSettings(db)
  ]);
  const [money,rates,records,egypt]=await Promise.all([moneyFacts(db,orders,releaseOf),uses('rate_ticket') ? rateFacts(db,tickets.asked) : [],
    once('work responses',()=>readResponses(db)).catch(()=>null),egyptFacts(db,uses)]);
  const facts={...egypt,orders,money,bills,rates,wires,works,blind,presses:new Map(done.map(d=>[d.task+'/'+d.day,d]))};
  const counts=countsOf(excused);
  const out=Object.fromEntries(people.map(p=>[p.id,empty()]));
  const items=taskItems(tasks,facts,rows,now);
  if(records) {
    const responses=responseFacts(records,{now,works:there,counts,clock});
    for(const [person,list] of responses) if(out[person]) out[person].responses=list;
    for(const [person,list] of problemFacts(records,{now,works:there,counts})) if(out[person]) out[person].problems=list;
  } else for(const person of Object.values(out)) person.responseFailed=true;

  const perDay=new Map();
  for(const d of tickets.days) {
    if(!counts(lineKey('ticket',d.ticket))) continue;
    const key=d.person+'/'+d.date;
    if(!perDay.has(key)) perDay.set(key,[]);
    perDay.get(key).push(d);
  }
  for(const list of perDay.values()) {
    const {person,date}=list[0];
    out[person]?.tickets.push([date,ticketDay(list),
      list.map(({ticket,id,score,updated,silent,late,due,closed})=>({ticket,id,score,updated,silent,late,due,closed}))]);
  }
  for(const p of Object.values(out)) p.tickets.sort((a,b)=>a[0].localeCompare(b[0]));

  for(const item of items) {
    if(!counts(item.line)) continue;
    const shares=new Map();
    for(const [date,score] of item.scores) {
      const here=sharesOn(item.rule.people,date,(id,d)=>!works(id,d,item.rule.sunday));
      // Finished on time on a Sunday or a day off: everybody who answers for it gets the credit.
      for(const s of here.length || score<100 ? here : sharesOn(item.rule.people,date,()=>false)) {
        if(!shares.has(s.id)) shares.set(s.id,[]);
        shares.get(s.id).push([date,score,s.share]);
      }
    }
    for(const [id,days] of shares) out[id]?.items.push({task:item.task,name:item.rule.name,line:item.line,label:item.label,start:item.start,due:item.due,done:item.done,...(item.link ? {link:item.link} : {}),days});
  }
  const count=(id,date,n=1)=>out[id]?.good.push([date,n]);
  for(const [id,date,ticket] of tickets.good) if(counts(lineKey('ticket',ticket))) count(id,date);
  for(const [id,date] of mistakes.good) count(id,date);
  for(const [id,b] of [...tickets.bad,...mistakes.bad]) if(!b.key || counts(lineKey('mistake',b.key))) out[id]?.bad.push(b);
  for(const r of rows) {
    if(r.date<qualityStart) continue;
    if(r.kind==='accuracy_pass' || r.kind==='quality_pass') count(r.person,r.date,r.n);
    if(r.kind==='accuracy_fail' || r.kind==='quality_fail') for(let i=0;i<r.n;i++)
      out[r.person]?.bad.push({date:r.date,kind:'check_failed',label:r.kind==='accuracy_fail' ? 'Bill check corrected' : 'Wire package or pallet audit sent back'});
  }
  for(const r of latest(ratings,r=>r.person+'/'+r.day)) {
    const was=ratings.filter(o=>o.person===r.person && o.day===r.day && o.version<r.version).map(({points,note,created_at})=>({points,note,at:created_at}));
    out[r.person]?.ratings.push({date:r.day,points:r.points,note:r.note,version:r.version,...(r.created_at ? {at:r.created_at} : {}),...(was.length ? {was} : {})});
  }
  return {people:out,tasks,events:mistakes.events,settings,excused,
    open:openList(tasks,facts,rows,now,works,counts),waiting:waitingFor(tasks,done),
    watched:{orders:orders.length,hidden:orders.filter(o=>o.orange?.at(-1)?.value==='x').length}};
}

// ── what the owner saves ──
export const refuse=(status,error)=>({status,error});
// The next line of one list: refused when another window saved first.
export async function addLine(db,table,row,busy) {
  const {error}=await db.from(table).insert(row);
  if(error?.code==='23505') return refuse(409,busy);
  if(error) throw error;
  return null;
}
export async function saveTask(db,person,body,now=Date.now()) {
  const tasks=await readTasks(db);
  if(!tasks) return refuse(503,'The Tasks and Rules tables are not there yet.');
  const {data:team,error}=await db.from('users').select('id,role').eq('active',true);
  if(error || !Array.isArray(team)) throw Error('Team unavailable');
  const from=body.from??etDay(now);
  if(!/^\d{4}-\d\d-\d\d$/.test(from) || from<qualityStart || from>etDay(now)) return refuse(400,'The task can count from '+startWords+' to today.');
  const checked=checkRule(body.rule,new Set(team.filter(u=>u.role!=='accountant').map(u=>u.id)));
  if(checked.error) return refuse(400,checked.error);
  const isNew=body.task==null, current=tasks.find(t=>t.task===body.task);
  if(!isNew && !current) return refuse(404,'This task is not in the list. Refresh the page.');
  if(tasks.length>=60 && isNew) return refuse(400,'The list is full.');
  if(!isNew && body.version!==current.version) return refuse(409,'This task was changed in another window. Refresh and try again.');
  const task=isNew ? newTaskKey(checked.rule.name,new Set(tasks.map(t=>t.task))) : body.task;
  const {error:failed}=await db.from('work_task_rules_32').insert({task,version:(current?.version??0)+1,effective:from,rule:checked.rule,changed_by:person});
  if(failed?.code==='23505') return refuse(409,'This task was changed in another window. Refresh and try again.');
  if(failed) throw failed;
  return {status:200,task,tasks:await readTasks(db)};
}
export async function saveRating(db,person,body,now=Date.now()) {
  const {member,day,points}=body, note=typeof body.note==='string' ? body.note.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim() : '';
  if(!uuid.test(member??'') || !/^\d{4}-\d\d-\d\d$/.test(day??'') || day<qualityStart || day>etDay(now)) return refuse(400,'Choose a person and a day from '+startWords+' to today.');
  if(!isDayPoints(points)) return refuse(400,'Choose a score from 0 to 10.');
  if(note.length>500) return refuse(400,'The note can have up to 500 characters.');
  const user=await db.from('users').select('id').eq('active',true).eq('id',member).maybeSingle();
  if(user.error) throw user.error;
  if(!user.data) return refuse(400,'Choose an active team member.');
  const {data,error}=await db.from('work_day_ratings_32').select('version').eq('person',member).eq('day',day).order('version',{ascending:false}).limit(1);
  if(error) throw error;
  if((data[0]?.version??0)!==(body.version??0)) return refuse(409,'This day was rated in another window. Refresh and try again.');
  const saved=await db.from('work_day_ratings_32').insert({person:member,day,version:(data[0]?.version??0)+1,points,note,changed_by:person});
  if(saved.error?.code==='23505') return refuse(409,'This day was rated in another window. Refresh and try again.');
  if(saved.error) throw saved.error;
  return {status:200,rating:{date:day,points,note,version:(data[0]?.version??0)+1}};
}
export async function saveAnswer(db,person,body) {
  if(typeof body.event!=='string' || !/^[1-9]\d{0,15}$/.test(body.event) || !['ours','changed','undecided'].includes(body.answer)) return refuse(400,'Choose an invoice and an answer.');
  const {data:e,error}=await db.from('preload_invoice_history_1').select('id,at,invoice_id,details').eq('id',body.event).maybeSingle();
  if(error) throw error;
  if(!e || !e.invoice_id || e.details?.before?.approval_status!=='approved' || e.details?.after?.approval_status!=='internal_review') return refuse(404,'This reopened invoice is not in the list. Refresh the page.');
  const invoice=await db.from('accounting_invoices').select('created_by').eq('id',e.invoice_id).maybeSingle();
  if(invoice.error) throw invoice.error;
  if(body.answer==='ours' && !invoice.data?.created_by) return refuse(400,'The Hub does not know who made this invoice, so nobody can get this mark.');
  const {data,error:unread}=await db.from('work_mistakes_32').select('version').eq('event',body.event).order('version',{ascending:false}).limit(1);
  if(unread) throw unread;
  const version=data[0]?.version??0;
  if(version!==(body.version??0)) return refuse(409,'This invoice was answered in another window. Refresh and try again.');
  const saved=await db.from('work_mistakes_32').insert({event:Number(body.event),invoice:e.invoice_id,day:etDay(Date.parse(e.at)),version:version+1,
    answer:body.answer,person:invoice.data?.created_by??null,changed_by:person});
  if(saved.error?.code==='23505') return refuse(409,'This invoice was answered in another window. Refresh and try again.');
  if(saved.error) throw saved.error;
  return {status:200,answer:{event:body.event,answer:body.answer,version:version+1}};
}

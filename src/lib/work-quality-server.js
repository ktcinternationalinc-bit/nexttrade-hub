// Reads what the Hub already records and turns it into the Quality grade facts of each person, from December 23, 2026.
// Server only. Examples carry a ticket, order or invoice number and dates. Never a title, a name, an amount or a comment.
import { etDay, dayStart, qualityStart, ticketDays, orderItems, arrivalItem, resultDays, loadMoment, sharesOn, withOkay, isSunday } from './work-quality';
import { startingRules, taskList, ruleOn, checkRule, newTaskKey } from './work-tasks';
import { releasesOf, stageRank } from './order-lifecycle';
import { relKey } from './profitability';
import { shift, excusedDay } from './supervisor-time';

const ordersSince='2026-12-01';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const time=value=>{ const ms=Date.parse(value||''); return Number.isFinite(ms) ? ms : null; };
const missing=error=>['42P01','PGRST205'].includes(error?.code);

async function readAll(query,most=60000) {
  const out=[];
  for(let i=0;;i+=1000) {
    const {data,error}=await query().range(i,i+999);
    if(error || !Array.isArray(data)) throw error || Error('Unreadable');
    out.push(...data);
    if(data.length<1000) return out;
    if(out.length>=most) throw Error('Too many records');
  }
}
async function readIn(ids,query) {
  const list=[...ids], parts=[];
  for(let i=0;i<list.length;i+=100) parts.push(list.slice(i,i+100));
  return (await Promise.all(parts.map(part=>readAll(()=>query(part))))).flat();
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
      read(()=>db.from('work_difficulty_versions').select('owners').order('version',{ascending:false}).limit(1)),
      read(()=>db.from('work_delivery_owners_24').select('duty,person'))
    ]);
    return taskList(versions,startingRules(difficulty[0]?.owners||{},Object.fromEntries(duties.map(d=>[d.duty,d.person]))));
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
const readRatings=db=>readAll(()=>db.from('work_day_ratings_32').select('person,day,version,points,note,changed_by,created_at').order('id'));
const readAnswers=db=>readAll(()=>db.from('work_mistakes_32').select('event,invoice,day,version,answer,person,created_at').order('id'));

// ── tickets ──
const quiet=/^(🔒 CLOSED by |📎 Attached:)/u;
const realText=text=>String(text||'').replace(/<[^>]*>|&nbsp;|\s/gi,'')!=='' && !quiet.test(text);
async function ticketFacts(db,works,today) {
  const since=new Date(dayStart(qualityStart)).toISOString();
  const states=await readAll(()=>db.from('ticket_grade_states_22').select('seq,ticket,recorded,owner_id,due,phase').order('seq'));
  const tickets=(await readIn(new Set(states.map(s=>s.ticket)),ids=>db.from('tickets')
    .select('id,ticket_number,priority,created_at,status,is_private,is_confidential,private_to').in('id',ids).order('id')))
    .filter(t=>t.is_private!==true && t.is_confidential!==true && t.private_to==null);
  const [comments,changes]=await Promise.all([
    readAll(()=>db.from('ticket_comments').select('id,ticket_id,created_by,created_at,comment_text').eq('is_system',false).gte('created_at',since).order('id')),
    readAll(()=>db.from('audit_log').select('id,record_id,changed_by,created_at,old_values,new_values').eq('table_name','tickets').eq('action','update').gte('created_at',since).order('id'))
  ]);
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
  }
  const history=new Map();
  for(const s of states) {
    if(!history.has(s.ticket)) history.set(s.ticket,[]);
    history.get(s.ticket).push({day:etDay(Date.parse(s.recorded)),owner:s.owner_id,due:s.due,phase:s.phase});
  }
  const days=[], good=[], bad=[];
  for(const t of tickets) {
    const list=history.get(t.id), number=String(t.ticket_number||'').slice(0,20);
    for(const d of ticketDays({made:etDay(Date.parse(t.created_at)),priority:t.priority,states:list,updates:updates.get(t.id)||new Set(),works,today})) {
      days.push({...d,ticket:number});
      if(d.closed) good.push([d.person,d.date]);
    }
    for(let i=1;i<list.length;i++) if(list[i-1].phase==='closed' && list[i].phase==='open' && list[i].day>=qualityStart && list[i-1].owner)
      bad.push([list[i-1].owner,{date:list[i].day,kind:'ticket_reopened',label:'Ticket '+number}]);
  }
  return {days,good,bad};
}

// ── orders ──
function reached(facts,name,rank) {
  const value=time(facts[name]?.at(-1)?.value);
  const stages=facts.stage||[];
  if(value!=null || !(stageRank(stages.at(-1)?.value)>=rank)) return value;
  // The Warehouse gave no clear time. Use the first moment the Hub saw it, never a later one.
  let at=null;
  for(const s of stages) {
    if(stageRank(s.value)<rank) at=null;
    else at??=s.at;
  }
  return at;
}
export function buildOrder(id,facts,delivery,release,invoiced) {
  const last=name=>facts[name]?.at(-1)?.value||'';
  const papers=delivery && !delivery.invalidated ? time(delivery.first_yes) : null;
  const yes=delivery?.doc_value==='yes';
  return {
    id,release,label:release ? 'Order '+release : 'Order #'+id,
    load:facts.load,deposit:facts.deposit,orange:facts.orange?.filter(o=>o.value!==''),
    left:reached(facts,'left',stageRank('preload')),inProcess:reached(facts,'sip',stageRank('shipping_in_process')),
    shipped:reached(facts,'ship',stageRank('shipped')),shippedDay:last('shipday')||null,invoiced,
    papers,papersNotNeeded:delivery?.doc_value==='na',papersUnproven:yes && papers==null,
    ended:last('ended')==='1' ? facts.ended.at(-1).at : null
  };
}
async function orderFacts(db) {
  const [rows,delivery,index,invoices]=await Promise.all([
    readAll(()=>db.from('work_order_facts_32').select('order_id,fact,seen_at,value').order('order_id').order('fact').order('seen_at')),
    readAll(()=>db.from('work_delivery_24').select('order_id,shipped_at,first_yes,doc_value,invalidated').order('order_id')),
    readAll(()=>db.from('warehouse_reference_index_24').select('order_id,release').order('order_id')),
    readAll(()=>db.from('accounting_invoices').select('id,release_number,po_so_number,record_status,created_at').gte('created_at','2026-06-01').order('id'))
  ]);
  const made=new Map(), releaseOf=new Map();
  for(const i of invoices) {
    if(i.record_status!=='active') continue;
    const keys=[...releasesOf(i.release_number),...releasesOf(i.po_so_number)], at=time(i.created_at);
    releaseOf.set(i.id,keys);
    for(const key of keys) if(!(made.get(key)<=at)) made.set(key,at);
  }
  const papers=new Map(delivery.map(d=>[String(d.order_id),d])), releases=new Map(index.map(r=>[String(r.order_id),r.release]));
  const facts=new Map();
  for(const r of rows) {
    const id=String(r.order_id);
    if(!facts.has(id)) facts.set(id,{});
    (facts.get(id)[r.fact]??=[]).push({at:Date.parse(r.seen_at),value:r.value});
  }
  const orders=[...facts].map(([id,f])=>{
    const release=String(releases.get(id)||'').trim().slice(0,24);
    return buildOrder(id,f,papers.get(id),release,made.get(relKey(release))??null);
  });
  return {orders,releaseOf};
}

// ── money and bills ──
async function moneyFacts(db,orders,releaseOf) {
  const rows=await readAll(()=>db.from('bank_transactions').select('id,date,created_at').eq('classification','customer_payment')
    .gte('date',ordersSince).order('id'));
  const ids=rows.map(r=>r.id);
  const [payments,links]=await Promise.all([
    readIn(ids,part=>db.from('accounting_invoice_payments').select('id,bank_transaction_id,accounting_invoice_id,created_at').in('bank_transaction_id',part).or('voided.is.null,voided.eq.false').order('id')),
    readIn(ids,part=>db.from('order_deposit_links').select('id,bank_transaction_id,order_id,linked_at').in('bank_transaction_id',part).eq('voided',false).order('id'))
  ]);
  const byRelease=new Map(orders.filter(o=>o.release).map(o=>[relKey(o.release),o])), byId=new Map(orders.map(o=>[o.id,o])), first=new Map();
  for(const p of [...payments,...links]) {
    const at=time(p.created_at??p.linked_at), before=first.get(p.bank_transaction_id);
    if(before && before.at<=at) continue;
    const order=p.order_id!=null ? byId.get(String(p.order_id)) : (releaseOf.get(p.accounting_invoice_id)||[]).map(k=>byRelease.get(k)).find(Boolean);
    first.set(p.bank_transaction_id,{at,order});
  }
  return rows.map(r=>{
    const match=first.get(r.id), load=match?.order?.load?.at(-1)?.value;
    return {arrived:time(r.created_at),done:match?.at??null,loading:load ? loadMoment(load) : null,
      label:'Customer payment of '+r.date+(match?.order ? ' for '+match.order.label.toLowerCase() : '')};
  });
}
async function billFacts(db) {
  const rows=await readAll(()=>db.from('vendor_bills').select('id,release_number,created_at,validated_at,validation_status')
    .eq('record_status','active').gte('created_at',ordersSince).order('id'));
  return rows.map(r=>({arrived:time(r.created_at),done:r.validation_status==='validated' ? time(r.validated_at) : null,loading:null,
    label:'Bill'+(r.release_number ? ' for '+String(r.release_number).slice(0,24) : '')+' entered '+etDay(Date.parse(r.created_at))}));
}

// ── mistakes ──
async function mistakeFacts(db) {
  const since=new Date(dayStart(qualityStart)).toISOString();
  const [reopened,answers,approved,bills]=await Promise.all([
    readAll(()=>db.from('preload_invoice_history_1').select('id,at,invoice_id').gte('at',since)
      .eq('details->before->>approval_status','approved').eq('details->after->>approval_status','internal_review').order('id')),
    readAnswers(db),
    readAll(()=>db.from('accounting_invoices').select('id,created_by,approved_at,approval_status').eq('record_status','active').gte('approved_at',since).order('id')),
    readAll(()=>db.from('hub_audit_log').select('id,at,actor_id,action,entity_id').in('action',['bill_validated','bill_validation_reopened']).gte('at','2026-11-01').order('at').order('id'))
  ]);
  const made=new Map((await readIn(new Set(reopened.map(r=>r.invoice_id).filter(Boolean)),ids=>db.from('accounting_invoices')
    .select('id,invoice_number,release_number,created_by').in('id',ids).order('id'))).map(i=>[i.id,i]));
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
    if(before && day>=qualityStart) bad.push([before.person,{date:day,kind:'bill_reopened',label:'Bill validated '+before.day}]);
    checked.delete(b.entity_id);
  }
  for(const c of checked.values()) if(c.day>=qualityStart) good.push([c.person,c.day]);
  return {good,bad,events};
}

// ── tasks on a calendar ──
function dueDays(rule,today) {
  const out=[];
  for(let date=qualityStart;date<=today;date=shift(date,1)) {
    if(isSunday(date)) continue;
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

// facts = {orders, money, bills}, rows = the daily counts of the grade. Returns [{task,label,start,due,done,scores:[[date,score]],people}].
export function taskItems(tasks,facts,rows,now) {
  const today=etDay(now), out=[];
  for(const task of tasks) {
    // One pass for each version, and each day keeps the version that was in force on that day.
    for(const {rule} of task.history) {
      const own=date=>date>=qualityStart && ruleOn(task,date)===rule && rule.on;
      const add=(label,item,scores)=>{
        const kept=scores.filter(([date])=>own(date));
        if(kept.length) out.push({task:task.task,rule,label,start:item.start,due:item.due,done:item.done,scores:kept});
      };
      if(!rule.on) continue;
      if(['load_date','loading','shipped'].includes(rule.starts)) {
        for(const order of facts.orders) for(const item of orderItems(order,rule,now)) add(order.label,item,resultDays({...rule,...item,now}));
      } else if(rule.starts==='money_in' || rule.starts==='bill_in') {
        for(const r of rule.starts==='money_in' ? facts.money : facts.bills) {
          if(r.arrived==null) continue;
          const item=arrivalItem(r,rule);
          add(r.label,item,resultDays({...rule,...item,now}));
        }
      } else if(rule.starts==='wire_planned') {
        for(const r of rows) if(r.kind==='wire_timely_pass' || r.kind==='wire_timely_fail')
          for(let i=0;i<r.n;i++) add('Wire planned '+r.date,{start:null,due:null,done:null},[[r.date,r.kind==='wire_timely_pass' ? 100 : 0]]);
      } else {
        const people=new Set(rule.people.map(p=>p.id));
        for(const [from,to] of dueDays(rule,today)) {
          const done=rows.some(r=>people.has(r.person) && rule.kinds.includes(r.kind) && r.date>=from && r.date<=to);
          if(done || to<today) add(to,{start:null,due:null,done:null},[[to,done ? 100 : 0]]);
        }
      }
    }
  }
  return out;
}

const empty=()=>({tickets:[],items:[],good:[],bad:[],ratings:[]});

// people = every active person with their days and calendar. rows = the daily counts already read for the grade.
export async function qualityFacts(db,people,rows,now=Date.now()) {
  const today=etDay(now);
  if(today<qualityStart) return null;
  const tasks=await readTasks(db);
  if(!tasks) return null;
  const known=new Map(people.map(p=>[p.id,p]));
  const works=(id,date)=>!isSunday(date) && known.has(id) && !excusedDay(known.get(id),date);
  const [tickets,mistakes,ratings,{orders,releaseOf},bills]=await Promise.all([
    ticketFacts(db,works,today),mistakeFacts(db),readRatings(db),orderFacts(db),
    tasks.some(t=>t.history.some(h=>h.rule.on && h.rule.starts==='bill_in')) ? billFacts(db) : []
  ]);
  const money=await moneyFacts(db,orders,releaseOf);
  const out=Object.fromEntries(people.map(p=>[p.id,empty()]));

  const perDay=new Map();
  for(const d of tickets.days) {
    const key=d.person+'/'+d.date;
    if(!perDay.has(key)) perDay.set(key,[]);
    perDay.get(key).push(d);
  }
  for(const list of perDay.values()) {
    const {person,date}=list[0];
    out[person]?.tickets.push([date,withOkay(list.map(d=>d.score)),
      list.map(({ticket,score,updated,silent,late,due,closed})=>({ticket,score,updated,silent,late,due,closed}))]);
  }
  for(const p of Object.values(out)) p.tickets.sort((a,b)=>a[0].localeCompare(b[0]));

  for(const item of taskItems(tasks,{orders,money,bills},rows,now)) {
    const shares=new Map();
    for(const [date,score] of item.scores) for(const s of sharesOn(item.rule.people,date,(id,d)=>!works(id,d))) {
      if(!shares.has(s.id)) shares.set(s.id,[]);
      shares.get(s.id).push([date,score,s.share]);
    }
    for(const [id,days] of shares) out[id]?.items.push({task:item.task,name:item.rule.name,label:item.label,start:item.start,due:item.due,done:item.done,days});
  }
  const count=(id,date,n=1)=>out[id]?.good.push([date,n]);
  for(const [id,date] of [...tickets.good,...mistakes.good]) count(id,date);
  for(const [id,b] of [...tickets.bad,...mistakes.bad]) out[id]?.bad.push(b);
  for(const r of rows) {
    if(r.date<qualityStart) continue;
    if(r.kind==='accuracy_pass' || r.kind==='quality_pass') count(r.person,r.date,r.n);
    if(r.kind==='accuracy_fail' || r.kind==='quality_fail') for(let i=0;i<r.n;i++)
      out[r.person]?.bad.push({date:r.date,kind:'check_failed',label:r.kind==='accuracy_fail' ? 'Bill check corrected' : 'Wire package or pallet audit sent back'});
  }
  for(const r of latest(ratings,r=>r.person+'/'+r.day)) {
    const was=ratings.filter(o=>o.person===r.person && o.day===r.day && o.version<r.version).map(({points,note,created_at})=>({points,note,at:created_at}));
    out[r.person]?.ratings.push({date:r.day,points:r.points,note:r.note,version:r.version,...(was.length ? {was} : {})});
  }
  return {people:out,tasks,events:mistakes.events,
    watched:{orders:orders.length,hidden:orders.filter(o=>o.orange?.at(-1)?.value==='x').length}};
}

// ── what the owner saves ──
const refuse=(status,error)=>({status,error});
export async function saveTask(db,person,body) {
  const tasks=await readTasks(db);
  if(!tasks) return refuse(503,'The Tasks and Rules tables are not there yet.');
  const {data:team,error}=await db.from('users').select('id,role').eq('active',true);
  if(error || !Array.isArray(team)) throw Error('Team unavailable');
  const checked=checkRule(body.rule,new Set(team.filter(u=>u.role!=='accountant').map(u=>u.id)));
  if(checked.error) return refuse(400,checked.error);
  const isNew=body.task==null, current=tasks.find(t=>t.task===body.task);
  if(!isNew && !current) return refuse(404,'This task is not in the list. Refresh the page.');
  if(tasks.length>=60 && isNew) return refuse(400,'The list is full.');
  if(!isNew && body.version!==current.version) return refuse(409,'This task was changed in another window. Refresh and try again.');
  const task=isNew ? newTaskKey(checked.rule.name,new Set(tasks.map(t=>t.task))) : body.task;
  const {error:failed}=await db.from('work_task_rules_32').insert({task,version:(current?.version??0)+1,rule:checked.rule,changed_by:person});
  if(failed?.code==='23505') return refuse(409,'This task was changed in another window. Refresh and try again.');
  if(failed) throw failed;
  return {status:200,task,tasks:await readTasks(db)};
}
export async function saveRating(db,person,body,now=Date.now()) {
  const {member,day,points}=body, note=typeof body.note==='string' ? body.note.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim() : '';
  if(!uuid.test(member??'') || !/^\d{4}-\d\d-\d\d$/.test(day??'') || day<qualityStart || day>etDay(now)) return refuse(400,'Choose a person and a day from December 23, 2026 to today.');
  if(![-20,-10,0,5,10].includes(points)) return refuse(400,'Choose Great, Good, Nothing, Bad or Very bad.');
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

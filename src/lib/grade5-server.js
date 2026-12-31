// Reads the records for the new work grade and saves what people press on it. The rules are in grade5-rules.js, the lists of jobs in grade5-jobs.js.
// Until the tables of sql/work-grades-5.sql exist, only the owner sees the new grade, as a trial, and everybody else sees the grade of before.
import { onClock, CAIRO } from './meeting-clock';
import { dayOff, shift, rolloutDate } from './supervisor-time';
import { etDay, dayStart, dayEnd, isSunday, qualityStart } from './work-quality';
import { qualityFacts, orderFacts, readAll, readIn, readExcused, once, wireRecords, wireDay, saveRating, addLine, refuse } from './work-quality-server';
import { qualityRows } from './work-grade-server';
import { BONUS, DAY, MEETINGS, MOST_OFF, OFFICIAL, SETTLING, attendanceDay, dayOffPoints, extraHours, productivityDay, weeksOf } from './grade5-rules';
import { DUTIES, LACKS, OLD_TICKETS, disputedOn, disputesOf, excuseKey, firstDay, nameOf, quoteNeeds, tells, updatesOf, workdaysIn } from './grade5-jobs';
import { answerHours, blankDays, freeOn, gradeTeam, lengthOf, ownersOn, piecesOf, proofOf } from './grade5-people';
import { hoursWords } from './calendar-time';
import { goneNow } from './chat-removed-server';
import { chatGone, lineGone } from './chat-removed';
import { attendanceSummary } from './attendance-summary';

const time=value=>{ const ms=Date.parse(value||''); return Number.isFinite(ms) ? ms : null; };
const iso=ms=>new Date(ms).toISOString();
const missing=error=>['42P01','PGRST205'].includes(error?.code);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const number=x=>Number(x)||0;
export const CLOSES=7;                                                      // a month is closed at the end of the 7th of the next one
export const FIRST_OFFICIAL=OFFICIAL.slice(0,7);                            // December 2026 is practice

// ── months ──
export const monthOf=date=>date.slice(0,7);
export function monthRange(month) {
  const next=shift(month+'-28',7).slice(0,7);
  return {month,from:month+'-01'<qualityStart ? qualityStart : month+'-01',to:shift(next+'-01',-1),close:dayEnd(next+'-0'+CLOSES),official:month>=FIRST_OFFICIAL};
}
export function monthsSince(today) {
  const out=[];
  for(let d=qualityStart.slice(0,8)+'01';d<=today;d=shift(d.slice(0,8)+'28',7).slice(0,8)+'01') out.unshift(monthOf(d));
  return out;
}

// ── settings ── the last version counts. null = the table is not there yet
export async function readSet(db) {
  try {
    const rows=await readAll(()=>db.from('work_grade5_settings').select('version,settings,changed_by,created_at').order('version'));
    return {ready:true,version:rows.at(-1)?.version??0,saved:rows.at(-1)?.settings??{}};
  } catch(error) {
    if(missing(error)) return {ready:false,version:0,saved:{}};
    throw error;
  }
}
export const SHOWS=['owner','managers','all'];
// Who answers for what, as the Hub already knows it from "Task difficulty" and "Tasks and Rules". A saved setting wins.
export function startingDuties(owners={},second={},delivery={},boxes=[]) {
  const one=(...ids)=>[...new Set(ids.filter(Boolean))], o=k=>one(owners[k]);
  return {deposits:o('bank_match'),payments:o('bank_match'),papers:one(delivery.client_docs),bills_checked:o('bill_validated'),bills_wire:o('bill_validated'),bills_second:one(second.bill_validated),
    final_wire:o('wire_signoff_2'),status_before:o('order_status'),status_after:o('order_status'),quotes:o('quote_entered'),rates:o('rate_entered'),boxes:one(...boxes),crm:o('crm_update'),followups:one(owners.crm_followup??owners.crm_update,owners.wire_signoff_2),
    egypt_stock:o('crm_update'),meetings:o('meeting_checkin'),egypt_sales:o('egypt_sale'),egypt_money:o('egypt_treasury'),egypt_tied:o('egypt_treasury'),egypt_checks:o('egypt_check'),egypt_statement:o('egypt_bank_match')};
}
export async function startingSet(db,saved) {
  const [difficulty,delivery,rules,users,profiles]=await Promise.all([
    readAll(()=>db.from('work_difficulty_versions').select('version,effective,owners,co_owners').order('version')),
    readAll(()=>db.from('work_delivery_owners_24').select('duty,person').order('duty')),
    readAll(()=>db.from('work_task_rules_32').select('task,version,rule').eq('task','orange').order('version')),
    readAll(()=>db.from('users').select('id,name,role,reports_to,active,created_at').eq('active',true).order('id')),
    readAll(()=>db.from('work_grade_profiles_20').select('person,overall_manager').order('person')).catch(error=>missing(error) ? [] : null)
  ]);
  const last=difficulty.at(-1)||{}, duties=saved.duties?.length ? saved.duties : [{from:qualityStart,of:startingDuties(last.owners,last.co_owners,Object.fromEntries(delivery.map(d=>[d.duty,d.person])),(rules.at(-1)?.rule?.people||[]).map(p=>p.id))}];
  const people=users.filter(u=>!['super_admin','accountant','client','customer','vendor'].includes(u.role)), here=new Set(people.map(u=>u.id));
  // The list of managers could not be read, and nobody was chosen here: who the manager is stays open, and no grade is final.
  const unread=saved.manager==null && !profiles, manager=saved.manager??(profiles||[]).find(p=>p.overall_manager && here.has(p.person))?.person??null, busy=new Set(duties.flatMap(v=>Object.values(v.of).flat()));
  // Graded = everybody who answers for something. Somebody without any responsibility has nothing that could be graded.
  const team=(saved.team??people.map(u=>u.id).filter(id=>busy.has(id))).filter(id=>here.has(id));
  return {users,set:{seven:[],weekly:MEETINGS,bank:[],since:{},later:[],no:[],stock:[],times:{},counted:[],show:'owner',switched:null,...saved,duties,manager,unread,team,managed:(saved.managed??team.filter(id=>id!==manager)).filter(id=>here.has(id))}};
}

// ── actions ── what a line of the Hub's record is called in the daily counts. own = the daily count does not have it yet.
const HUB={deposit_matched_to_invoice:'bank_match',rtm_bank_reconciled:'bank_match',bill_imported_from_file:'bill_imported',bill_validated:'bill_validated',wire_bill_reviewed:'bill_reviewed',bill_created:'bill_created',
  wire_package_prepared:'wire_prepared',wire_package_signoff_1:'wire_signoff_1',wire_package_signoff_2:'wire_signoff_2',weight_check_validate_match:'warehouse_match',weight_check_link_confirmed:'warehouse_match',
  weight_check_accept_discrepancy:'warehouse_match',wire_warehouse_bill_confirmed:'warehouse_match'};
const HUB_OWN={bill_issue_decision:'bill_issue_decision',bill_lines_saved:'bill_lines_saved',bill_duplicate_dismissed:'bill_duplicate_dismissed',vendor_credit_create:'vendor_credit',vendor_credit_apply:'vendor_credit',
  wire_package_audit_run:'wire_check_run',invoice_shipping_terms_set:'shipping_terms',bill_extra_answered:'extra_answered',party_historical_reconciliation:'history_reconciled',invoice_approved:'invoice_approved',preload_invoice_confirm:'invoice_confirmed'};
const RECORDS={'accounting_invoices:create':['invoice_created'],'accounting_invoices:update':['invoice_update'],'accounting_invoice_items:create':['invoice_update'],'accounting_proformas:create':['proforma_created'],'accounting_proformas:update':['proforma_update'],
  'ticket_comments:create':['ticket_action'],'tickets:update':['ticket_action','ticket_closed'],'tickets:create':['ticket_created'],'client_notes:create':['crm_update'],'customers:update':['crm_update'],'follow_ups:create':['crm_followup'],'follow_ups:update':['crm_followup'],
  'customers:create':['customer_created'],'accounting_customers:create':['customer_created'],'shipping_rates:create':['rate_entered'],'invoices:create':['egypt_sale'],'treasury:create':['egypt_treasury']};

const clean=text=>String(text||'').replace(/\s+/g,'').toUpperCase();
// A stock entry belongs to a shipment when it names its order number, its invoice number or its container.
export function stockOf(shipments,receipts,lines) {
  const first=new Map();
  for(const l of lines) { const at=time(l.created_at); if(at!=null && !(first.get(l.receipt_number)<=at)) first.set(l.receipt_number,at); }
  return shipments.map(s=>{
    const release=clean(s.release_number), numbers=(s.invoice_matches||[]).map(m=>/\d{4,}/.exec(m?.number||'')?.[0]).filter(Boolean), boxes=(s.detail?.container_numbers||[]).map(clean).filter(Boolean);
    const mine=receipts.filter(r=>{ const ref=clean(r.shipment_reference); return (release && ref.includes(release)) || numbers.some(n=>new RegExp('(^|\\D)'+n+'($|\\D)').test(String(r.shipment_reference||''))) || boxes.includes(clean(r.container_number)); });
    const done=mine.map(r=>first.get(r.receipt_number)).filter(x=>x!=null).sort((a,b)=>a-b)[0]??null;
    return {ref:String(s.order_id),label:s.release_number||'#'+s.order_id,arrival:s.arrival_date,half:mine.map(r=>time(r.created_at)).filter(x=>x!=null).sort((a,b)=>a-b)[0]??null,done};
  });
}
// The bank statement of a month: in when lines came in after its last day, matched when every credit in it has its invoice or entry.
export function statementsOf(rows,months) {
  return months.map(month=>{
    const over=dayEnd(shift(shift(month+'-28',7).slice(0,8)+'01',-1)), list=rows.filter(r=>r.date?.startsWith(month) && !r.hidden && !r.deleted_at), late=list.map(r=>time(r.created_at)).filter(at=>at>=over-DAY);
    const loaded=late.length ? Math.max(...late) : null, open=list.filter(r=>number(r.amount)>0 && !r.is_owner_deposit && !r.matched_invoice_id && !r.matched_treasury_id);
    return {month,loaded,matched:loaded!=null && !open.length ? Math.max(loaded,...list.map(r=>time(r.matched_at)).filter(x=>x!=null)) : null};
  });
}
// The stages of an order, oldest first. The 15-minute check knows them best. Orders it does not follow come from the changes of the shipping list.
function stagesOf(fact,changes,firstLook) {
  if(fact?.length) return fact.map(s=>({at:s.at,value:s.value,first:Math.abs(s.at-firstLook)<60000}));
  const out=[];
  for(const c of changes) if(c.changes?.status) { if(!out.length) out.push({at:0,value:c.changes.status.from,first:true}); out.push({at:time(c.changed_at),value:c.changes.status.to,slow:true}); }
  return out;
}
// Freight and trucking quotes: when they came in. In the list from the first record on = in time.
function quoteTimes(changes) {
  const out={};
  for(const k of ['freight','trucking']) for(const c of changes) { const x=c.changes?.[k+'_estimate']; if(x && number(x.to)>1 && !(number(x.from)>1)) out[k]??=time(c.changed_at); }
  return out;
}
export function ordersOf(rows,history,terms,facts,firstLook) {
  const by=new Map(), exw=new Set(terms.filter(t=>t.shipping_terms==='EXW' || (t.customer_does_trucking && t.customer_does_freight)).map(t=>t.invoice_id)), out=[], seen=new Set();
  for(const h of history) { if(!by.has(h.record_id)) by.set(h.record_id,[]); by.get(h.record_id).push(h); }
  for(const r of rows) {
    const id=String(r.order_id), f=facts.get(id), changes=by.get(r.id)||[], last=name=>f?.[name]?.at(-1)?.value||'', moment=name=>time(last(name));
    if(seen.has(id) || (!f && !(r.shipped_date>='2020-01-01'))) continue;
    seen.add(id);
    // v55.83-AMZ: an order inside Canada, as the Warehouse says. It goes from Shipped straight to Closed, so the customer's money can be open without End Stage.
    const inland=r.detail?.canada_domestic===true && /^(?:canada)?$/i.test(String(r.country||'').trim());
    if(!f && r.shipped_date<qualityStart && ['end_stage','closed'].includes(r.status) && !changes.some(c=>c.changes?.status && time(c.changed_at)>=dayStart(qualityStart))) continue;
    out.push({id,release:r.release_number,status:r.status,load:f?.load?.length ? f.load.map(l=>Math.abs(l.at-firstLook)<60000 ? {...l,at:0} : l) : r.load_date ? [{at:0,value:r.load_date}] : [],left:moment('left'),sip:moment('sip'),ship:moment('ship'),shipday:last('shipday')||r.shipped_date||'',
      ...(inland ? {canadaDomestic:true} : {}),
      arrival:r.arrival_date||'',stages:stagesOf(f?.stage,changes,firstLook),...quoteNeeds(r,(r.invoice_matches||[]).some(m=>exw.has(m?.id)),quoteTimes(changes)),
      unpaid:(inland || r.status==='end_stage') && !['paid','bank_doc','bank_paid'].includes(r.detail?.final_payment),ended:r.status==='cancelled' || last('ended')==='1',followed:!!f});
  }
  return out;
}
// v55.83-AMZ: when the invoice of an order inside Canada was made, for the alert that asked for it (canada-invoice-alerts-server.js). That file writes down
// when it saw the invoice, or that the order needs none any more. The invoice itself has the exact time; without it the look is up to 15 minutes later,
// and that quarter of an hour counts for the person. An invoice from before the alert is an older, cancelled one: it answers nothing.
export function invoicesMade(loops,marks,orders) {
  const out=new Map(), by=new Map(orders.map(o=>['CAINV:'+o.id,o.invoiced??null]));
  for(const e of loops) if(e.kind==='rang' && /^CAINV:\d+$/.test(e.subject) && !out.has(e.subject)) {
    const of=k=>time(marks.find(m=>m.mark==='ca-'+k+':'+e.subject)?.at), saw=of('done'), rang=time(e.at), exact=by.get(e.subject), off=of('withdrawn');
    const made=exact!=null && exact>=rang && (saw==null || saw>=exact) ? exact : saw!=null ? saw-15*60000 : null;
    if(made!=null) out.set(e.subject,{made}); else if(off!=null) out.set(e.subject,{off});
  }
  return out;
}
export function billsOf({bills,lines,packages,payments,credits}) {
  const good=new Set(packages.filter(p=>!['cancelled','reversed'].includes(p.status)).map(p=>p.id)), first=(list,key)=>{ const m=new Map(); for(const x of list) { const at=time(x.created_at); if(at!=null && !(m.get(x[key])<=at)) m.set(x[key],at); } return m; };
  const wired=first(lines.filter(l=>good.has(l.package_id)),'bill_id'), paid=first(payments,'bill_id'), sum=new Map();
  for(const x of [...payments,...credits]) if(x.bill_id) sum.set(x.bill_id,(sum.get(x.bill_id)||0)+number(x.amount));
  return bills.map(b=>({id:b.id,no:b.bill_number,vendor:b.vendor_name,date:b.bill_date||etDay(time(b.created_at)),made:time(b.created_at),checked:b.validation_status==='validated' ? time(b.validated_at) : null,
    wired:wired.get(b.id)??null,paidAt:paid.get(b.id)??null,full:number(b.total_amount)-(sum.get(b.id)||0)<=.5,disputed:b.disputed===true}));
}

// The names of customers, without the restricted ones.
const customerNames=async (db,ids)=>new Map((await readIn(new Set(ids.filter(Boolean)),part=>db.from('customers').select('id,name,name_en,restricted').in('id',part).order('id')).catch(()=>[])).map(c=>[c.id,c.restricted ? '' : String(c.name_en||c.name||'').trim().slice(0,50)]));

// ── normal hours ── the own ones a super admin saved in the calendar ("Hours and days off"). NORMAL holds for everybody else.
const HOURS='person_id,time_zone,from_time,to_time,is_set,updated_at';
const hoursNow=db=>readAll(()=>db.from('calendar_hours').select(HOURS).order('person_id'));
// Which hours held on which day, from the record of changes the calendar writes: new hours count from the next day in New York, the days before keep the old
// ones. rows = as they are now, log = the changes, the oldest first. → {person: [{from,time_zone,from_time,to_time}]}, without times = the hours of the team.
export function hoursHistory(rows,log=[]) {
  const out={}, next=stamp=>{ const at=time(stamp); return at==null ? '' : shift(etDay(at),1); };
  const state=v=>v && v.is_set!==false && v.from_time && v.to_time ? {time_zone:v.time_zone,from_time:v.from_time,to_time:v.to_time} : {};
  const put=(id,from,h)=>{ const list=out[id]??=[]; if(list.at(-1)?.from===from) list.pop(); list.push({from,...h}); };
  for(const c of log) { if(!out[c.record_id]) put(c.record_id,'',state(c.old_values)); put(c.record_id,next(c.created_at),state({...c.old_values,...c.new_values})); }
  const same=(a={},b={})=>['time_zone','from_time','to_time'].every(k=>String(a[k]||'').slice(0,k==='time_zone' ? 40 : 5)===String(b[k]||'').slice(0,k==='time_zone' ? 40 : 5));
  // The record misses a change: the moment it was saved stands in the row itself.
  for(const r of rows) { const now=state(r), last=out[r.person_id]?.at(-1); if(same(last,now)) continue; if(!last) put(r.person_id,'',{}); put(r.person_id,next(r.updated_at),now); }
  return out;
}
// null = they could not be read. A table that is not there yet is no fault: nobody has own hours then.
export const readHours=(db,keep=(name,read)=>read())=>keep('hours',()=>Promise.all([hoursNow(db),
  readAll(()=>db.from('audit_log').select('id,record_id,created_at,old_values,new_values').eq('table_name','calendar_hours').order('created_at').order('id'))]))
  .then(([rows,log])=>hoursHistory(rows,log),error=>missing(error) ? {} : null);

// ── sign-ins and calendar ── the attendance screen reads them the same way
export const readLog=(db,from,to)=>readAll(()=>db.rpc('session_activity_log',{p_from:from<rolloutDate ? rolloutDate : from,p_to:to,p_reporter:null}).select('user_id,source,login_at,logout_at,logout_reason,idle_periods').order('login_at').order('user_id'));
// → [the entries, the notes about them, who said that one took place, who checked in]
export const readCalendar=(db,from,to,since=iso(dayStart(from)))=>Promise.all([
  readAll(()=>db.from('calendar_events').select('*').gte('event_date',from).lte('event_date',to).order('id')),
  readAll(()=>db.from('meeting_notes').select('id,event_id,author_id,created_at,note_text').gte('created_at',since).order('id')),
  // who said that a meeting or a visit took place, and when
  readAll(()=>db.from('audit_log').select('id,record_id,changed_by,created_at').eq('table_name','calendar_events').eq('action','update').eq('new_values->>completed','true').gte('created_at',since).order('created_at').order('id')),
  // who checked in at a meeting or a visit, and until when it was set there: the function has no number of the entry, the moment of the check-in is the same
  Promise.all([readAll(()=>db.from('meeting_checkins_21').select('event_id,person,checked_at').gte('checked_at',since).order('checked_at').order('event_id').order('person')),
    db.rpc('meeting_audit_31',{p_from:from,p_to:to,p_reporter:null}).then(({data,error})=>{ if(error || !Array.isArray(data)) throw error||Error('The check-ins could not be read'); return data; })])
    .then(([list,ends])=>list.map(c=>({...c,ends_at:ends.find(e=>e.user_id===c.person && time(e.checked_at)===time(c.checked_at))?.ends_at??null})))]);

// ── everything the grade of one month needs ──
export async function readRaw(db,set,users,{from,now,env=process.env,fetchImpl=fetch}) {
  const team=new Set([...set.team,set.manager].filter(Boolean)), ids=[...team], today=etDay(now), first=firstDay(from), back=shift(from,-8), since=iso(dayStart(back)), start=iso(dayStart(qualityStart)), keep=(name,read)=>once('grade5 '+name+' '+back,read);
  const [everybody,log,old,counted,order,disputes,hours]=await Promise.all([
    attendanceSummary(db),keep('log',()=>readLog(db,back,today)),
    from<=rolloutDate ? keep('older sign-ins',()=>readAll(()=>db.from('user_sessions').select('user_id,date,login_at,logout_at').gte('date',qualityStart).lt('date',rolloutDate).order('id'))) : [],
    qualityRows(db,first,today,env,fetchImpl),orderFacts(db),
    keep('disputes',()=>Promise.all([
      readAll(()=>db.from('vendor_bills').select('id,disputed,record_status,updated_at').not('dispute_ticket_id','is',null).order('id')),
      readAll(()=>db.from('vendor_bill_events').select('id,bill_id,kind,created_at,ticket:details->>ticket').in('kind',['disputed','dispute_resolved','deleted']).order('created_at').order('id'))
    ])).then(([bills,events])=>disputesOf(bills.map(b=>({id:b.id,disputed:b.disputed===true,active:b.record_status==='active',changed:time(b.updated_at)})),events.map(e=>({bill:e.bill_id,kind:e.kind,at:time(e.created_at),ticket:e.ticket})))),
    readHours(db,keep)
  ]);
  const {signs,active,warehouse}=piecesOf(log,old,new Set([...team,...everybody.map(p=>p.id)]),now);
  const blank=blankDays(everybody,back<qualityStart ? qualityStart : back,today,set.counted,{signs,active}), people=freeOn(everybody,blank);
  // Somebody who does not owe every workday: tickets only on the days there, messages on the hours signed in. After 7 days without coming a message counts as not answered.
  const seven=new Set(set.seven), on=(id,a,b)=>lengthOf((signs[id]||[]).map(([x,y])=>[Math.max(x,a),Math.min(y,b)]).filter(([x,y])=>y>x));
  const here=(id,date)=>!seven.has(id) || on(id,dayStart(date),dayEnd(date))>0;
  // Somebody with own hours: only the time shared with 9 to 5 in New York. No answer = the usual work hours, and nothing on a day off.
  const member=new Map(people.map(p=>[p.id,p]));
  const clock=(id,date,a,b)=>{
    if(!seven.has(id)) return !hours?.[id] || !member.has(id) || isSunday(date) || dayOff(member.get(id),date) ? null : lengthOf(answerHours({hours},id,date).map(([x,y])=>[Math.max(x,a),Math.min(y,b)]).filter(([x,y])=>y>x))/60000;
    const n=on(id,Math.max(a,dayStart(date)),Math.min(b,dayEnd(date)))/60000, limit=a+7*DAY;
    return n || (date===etDay(limit) && b>=limit && !on(id,a,limit) ? 480 : 0);
  };
  const [quality,shipping,bills,wires,egypt,calendar,plans,acts,customers,loops,marks,excused,notes]=await Promise.all([
    qualityFacts(db,people,counted.rows,now,counted.blind,{here,clock,tickets:{later:OLD_TICKETS,rests:(number,date)=>disputedOn(disputes.get(number),date)}}),
    keep('shipping',()=>Promise.all([
      readAll(()=>db.from('pl_warehouse_shipping').select('id,order_id,release_number,status,country,customer_name,shipped_date,load_date,arrival_date,freight_estimate,freight_kind,trucking_estimate,trucking_kind,invoice_matches,detail')
        .eq('source','nextrade-live').eq('section','main').eq('in_latest_feed',true).not('superseded','is',true).not('release_number','ilike','IH%').order('id')),
      readAll(()=>db.from('pl_warehouse_shipping_history').select('id,record_id,changed_at,changes').eq('kind','sync_change').order('changed_at').order('id')),
      readAll(()=>db.from('pl_invoice_terms').select('invoice_id,shipping_terms,customer_does_trucking,customer_does_freight').order('invoice_id'))])),
    keep('bills',async ()=>{
      const [list,lines,packages,payments,credits]=await Promise.all([
        readAll(()=>db.from('vendor_bills').select('id,bill_number,vendor_name,bill_date,created_at,validated_at,validation_status,disputed,total_amount').eq('record_status','active').order('id')),
        readAll(()=>db.from('wire_package_lines').select('id,package_id,bill_id,created_at').order('id')),readAll(()=>db.from('wire_packages').select('id,status').order('id')),
        readAll(()=>db.from('vendor_bill_payments').select('id,bill_id,amount,created_at').not('voided','is',true).order('id')),readAll(()=>db.from('vendor_credit_applications').select('id,bill_id,amount,created_at').not('voided','is',true).order('id'))]);
      return billsOf({bills:list,lines,packages,payments,credits});
    }),
    wireRecords(db),
    keep('egypt',()=>Promise.all([
      readAll(()=>db.from('invoices').select('id,invoice_date,created_at').gte('created_at',start).order('id')),
      readAll(()=>db.from('treasury').select('id,transaction_date,created_at,cash_in,bank_in,is_bank_placeholder,expected_direction,linked_invoice_id').gte('created_at',start).order('id')),
      readAll(()=>db.from('egypt_bank_transactions').select('id,date,amount,created_at,matched_at,matched_invoice_id,matched_treasury_id,hidden,deleted_at,is_owner_deposit').gte('date',qualityStart.slice(0,8)+'01').order('id')),
      readAll(()=>db.from('inventory_shipment_headers').select('id,receipt_number,shipment_reference,container_number,created_at').is('cancelled_at',null).gte('created_at','2026-10-01').order('id')),
      readAll(()=>db.from('inventory_stock_receipts').select('id,receipt_number,created_at').is('cancelled_at',null).gte('created_at','2026-10-01').order('id'))])),
    keep('calendar',()=>readCalendar(db,back,today,since)),
    keep('plans',()=>Promise.all([
      readAll(()=>db.from('follow_ups').select('id,due_date,assigned_to,customer_id,completed,completed_at,created_at').gte('due_date','2026-11-25').lte('due_date',today).order('id')).then(async list=>{
        const names=await customerNames(db,list.filter(f=>team.has(f.assigned_to)).map(f=>f.customer_id));
        return list.map(f=>({...f,customer:names.get(f.customer_id)||''}));
      }),
      readAll(()=>db.from('daily_log').select('id,user_id,log_date,created_at,auto_generated,entry_text').gte('log_date',back).order('id')).then(list=>list.map(({entry_text,...l})=>({...l,long:String(entry_text||'').trim().length>=20})))])),
    keep('acts',()=>Promise.all([
      readAll(()=>db.from('hub_audit_log').select('id,at,actor_id,action,entity_id').in('action',[...Object.keys(HUB),...Object.keys(HUB_OWN)]).gte('at',since).order('at').order('id')),
      readAll(()=>db.from('audit_log').select('id,created_at,changed_by,table_name,action,record_id').in('table_name',[...new Set(Object.keys(RECORDS).map(k=>k.split(':')[0]))]).in('action',['create','update']).gte('created_at',since).order('created_at').order('id'))])),
    keep('customers',()=>Promise.all([
      readAll(()=>db.from('client_notes').select('id,customer_id,created_by,created_at,note_text').gte('created_at',since).order('id')),
      readAll(()=>db.from('contact_log').select('id,customer_id,contacted_by,created_at,notes').gte('created_at',since).order('id'))])),
    keep('loops',()=>readAll(()=>db.from('hub_loop_events').select('id,subject,kind,person_id,at,line:data->>line,from:data->>from,inlist:data->>inlist').in('kind',['rang','opened','tapped','slept','refused','tkt_looked','chat_opened','chat_acked']).gte('at',since).order('at').order('id')).then(async list=>{
      // v55.83-AMF: an alert about a message or a conversation that a super admin deleted counts for nobody
      const gone=await goneNow(db);
      if(!gone) throw Error('What was deleted in Messages could not be read');
      return !gone.any ? list : list.filter(e=>{ const m=/^(?:CHAT|ANSW):([0-9a-f-]{36})(?::(\d+))?/i.exec(e.subject); return !m || !(chatGone(gone,m[1]) || lineGone(gone,m[2])); });
    })),
    keep('invoices of Canada',()=>readAll(()=>db.from('hub_alert_marks').select('mark,subject,at').eq('what','canada_invoice').order('mark')).catch(error=>{ if(missing(error)) return []; throw error; })),
    readExcused(db),readNotes(db)
  ]);
  if(!quality) throw Error('The Quality tables are not there');
  const [rows,history,terms]=shipping, orders=ordersOf(rows,history,terms,order.facts,order.since), [sales,treasury,bank,receipts,receiptLines]=egypt, [events,remarks,presses,came]=calendar, [follow,logs]=plans;
  const domestic=new Set(orders.filter(o=>o.canadaDomestic).map(o=>o.id));
  const done=[];
  for(const a of acts[0]) if(team.has(a.actor_id)) done.push({who:a.actor_id,at:time(a.at),kind:HUB[a.action]??HUB_OWN[a.action],ref:a.entity_id,own:!!HUB_OWN[a.action]});
  for(const a of acts[1]) if(team.has(a.changed_by)) for(const kind of RECORDS[a.table_name+':'+a.action]||[]) done.push({who:a.changed_by,at:time(a.created_at),kind,ref:a.table_name+a.record_id});
  // The Warehouse does not say who answered a deposit or marked the papers as sent. They count for the person who answered for them on that day.
  for(const o of order.orders) {
    (o.deposit||[]).forEach((s,i)=>{ if(s.value && Math.abs(s.at-order.since)>60000 && (i || o.load)) for(const who of ownersOn(set,'deposits',etDay(s.at))) done.push({who,at:s.at,kind:'deposit',ref:o.id,own:true}); });
    if(o.papers!=null && Math.abs(o.papers-order.since)>60000) for(const who of ownersOn(set,'papers',etDay(o.papers))) done.push({who,at:o.papers,kind:'papers_sent',ref:o.id,own:true});
  }
  const both=stamp=>[etDay(time(stamp)),onClock(time(stamp),CAIRO).date], {noteDays,...proof}=proofOf(events,remarks,presses);
  for(const n of noteDays) if(team.has(n.author_id)) done.push({who:n.author_id,at:time(n.created_at),kind:'meeting_note',ref:n.id});
  // Who wrote about which customer. Until 24 December 2026 a note did not say who wrote it, the record of changes does.
  const writers=new Map(acts[1].filter(a=>a.table_name==='client_notes' && a.action==='create').map(a=>[a.record_id,a.changed_by]));
  const told=updatesOf({notes:customers[0],contacts:customers[1],remarks,events},writers).filter(u=>team.has(u.who)), called=await customerNames(db,told.map(u=>u.customer));
  const written={}, mine={}, months=monthsSince(today);
  for(const l of logs) if(!l.auto_generated && l.long && both(l.created_at).includes(l.log_date)) (written[l.user_id]??=[]).push(l.log_date);
  for(const e of loops) if(team.has(e.person_id)) (mine[e.person_id]??=[]).push({...e,at:time(e.at)});
  const answered=invoicesMade(loops,marks,order.orders), moves=new Map();
  for(const a of wires[1]) { const c=a.action==='wire_date_changed' ? a.details : a.details?.changes?.wire_date; if(c) { if(!moves.has(a.entity_id)) moves.set(a.entity_id,[]); moves.get(a.entity_id).push({at:time(a.at),from:c.from||null,to:c.to||null}); } }
  const waiting=new Map();
  for(const n of notes.filter(n=>n.kind==='waiting')) { const end=notes.find(e=>e.kind==='ended' && e.answers===n.id); if(!waiting.has(n.line)) waiting.set(n.line,[]); waiting.get(n.line).push([time(n.created_at),end ? time(end.created_at) : null]); }
  // What could not be read, for each person. Somebody who works in the Warehouse while its counts cannot be read: the grade waits, it does not get lower.
  const lacks=id=>[quality.people[id]?.responseFailed && 'messages',!hours && 'hours',set.unread && 'manager',counted.blind.has(id) && warehouse[id]?.length && 'warehouse'].filter(Boolean);
  return {lacks,blank,people:people.filter(p=>team.has(p.id)),signs,active,warehouse,rows:counted.rows,blind:counted.blind,quality,orders,bills,acts:done,events,proof,came,updates:told.map(u=>({...u,name:called.get(u.customer)||''})),follow,logs:written,loops:mine,answered,waiting,notes,
    hours:hours??{},seen:order.look,firstLook:order.since,orderById:new Map(order.orders.map(o=>[o.id,domestic.has(o.id) ? {...o,canadaDomestic:true} : o])),excused:new Set(excused.filter(e=>!e.counts).map(e=>e.line)),
    wires:wires[0].filter(w=>!w.cancelled_at && !w.reversed_at && w.after_the_fact!==true && time(w.signoff1_at)>=dayStart(qualityStart)).map(w=>({ref:'w'+w.id,label:'Wire WP-'+String(w.seq||0).padStart(4,'0'),url:'/?wire='+w.id,signed:time(w.signoff1_at),done:time(w.signoff2_at),day:wireDay(w,moves.get(String(w.id))||[])})),
    egypt:{sales:sales.map(s=>({id:s.id,date:s.invoice_date||etDay(time(s.created_at)),at:time(s.created_at)})),
      money:treasury.map(t=>({id:t.id,date:t.transaction_date||etDay(time(t.created_at)),at:time(t.created_at),in:number(t.cash_in)>0 || number(t.bank_in)>0 || (t.is_bank_placeholder===true && t.expected_direction!=='out'),tied:!!t.linked_invoice_id})),
      statement:statementsOf(bank,months.filter(m=>m<monthOf(today)).reverse()),
      stock:stockOf(rows.filter(r=>/egypt/i.test(r.country||'') && set.stock.some(name=>String(r.customer_name||'').toLowerCase().startsWith(name.toLowerCase())) && r.arrival_date>=qualityStart && r.arrival_date<=today),receipts,receiptLines)}};
}

// ── notes: "This is not right" and "Waiting for somebody else" ──
export async function readNotes(db) {
  try { return await readAll(()=>db.from('work_grade5_notes').select('id,kind,person,month,line,name,words,answers,accepted,changed_by,created_at').order('id')); }
  catch(error) { if(missing(error)) return []; throw error; }
}

// ── what the screen gets ──
const tenth=x=>x==null || !Number.isFinite(x) ? null : Math.round(x*10)/10;
const NUMBERS=['total','earned','minus','stays','up','down','missed','missedDays','dayWorth','below','meetings','meetingPlus','ignored','hidden'];
const jobOf=l=>({line:excuseKey(l.line),label:l.label,url:l.url,due:l.due,done:l.done??null,...(l.half!=null ? {half:true} : {}),...(l.skip ? {skip:true} : {})});
const updateDay=u=>({date:u.date,line:u.line,n:u.list.length,score:u.score,...(u.missed ? {missed:true} : {}),list:u.list.map(c=>({name:c.name||'',at:c.at,...(c.name ? {url:'/?crm='+c.customer} : {}),...(c.same ? {same:c.same} : {})}))});
// One person, small enough to send: every minus with the order or bill behind it. What was done in time is only counted.
// before = the same person as things stood a week ago, for the number underneath the quarter that always stays. moving = the first workdays of a month.
export function pack(p,{name,before,moving,nameOf:called=()=>''}) {
  const soon=list=>list.map(x=>({...x,later:true})), extra=d=>d.off || d.more, g=p.grade, n=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,typeof v==='number' ? tenth(v) : v]));
  return {id:p.id,name,hours:hoursWords(p.hours),shown:p.shown,word:p.word,total:tenth(p.total),own:tenth(g.total),team:p.team==null ? undefined : tenth(p.team),final:p.final,...(p.lacks.length ? {lacks:p.lacks} : {}),...(p.teamOpen ? {teamOpen:true,teamWaits:p.teamWaits.map(called).filter(Boolean)} : {}),...(moving ? {moving:true} : {}),...(g.q.thin ? {few:g.q.checked} : {}),
    ...(g.hidden>.05 ? {under:{now:tenth(g.under),...(before ? {before:tenth(before.grade.under)} : {})}} : {}),
    numbers:n(Object.fromEntries(NUMBERS.map(k=>[k,g[k]]))),parts:n(g.parts),quality:{...n(g.q.parts),base:tenth(g.q.base),there:Math.round(g.q.there*100),extra:tenth(g.q.extra),lost:tenth(g.q.lost),good:p.f.good,cost:p.f.cost,free:tenth(g.q.free),share:tenth(100*g.q.share),checks:g.q.checks,correctWeight:tenth(g.q.weights.correct)},
    ...(p.updates.length || p.updatesToday ? {updates:{days:p.updates.map(updateDay),today:p.updatesToday ? updateDay(p.updatesToday) : null}} : {}),
    duties:g.q.own.map(o=>({k:o.k,name:nameOf(o.k),w:o.w,n:o.n,plus:o.plus,score:tenth(o.score),lines:p.lines.filter(l=>l.k===o.k && l.p<=0).map(l=>({...jobOf(l),p:l.p}))})),
    groups:p.groups,days:[...p.days.filter(d=>d.date),...p.extra].sort((a,b)=>a.date<b.date ? -1 : 1).map(d=>({date:d.date,...(extra(d) ? {off:true} : {}),...(d.more ? {more:true} : {}),...(d.vacation ? {vacation:true} : {}),...(d.part ? {part:true} : {}),missed:!!d.missed,signed:tenth(d.signed),worked:tenth(d.worked),away:tenth(d.away),first:d.first??null,onTime:d.missed ? null : Math.round((d.onTime??1)*100),
      a:tenth(extra(d) ? dayOffPoints(Math.min(MOST_OFF,d.signed+d.away),(d.worked||0)+d.awayActive) : attendanceDay(d)),bonus:tenth(extra(d) ? 0 : BONUS*extraHours(d)),...(d.beyond>0 ? {beyond:tenth(d.beyond),covered:tenth(d.covered)} : {}),p:tenth(productivityDay(d)),kept:tenth(d.kept),blocks:d.blocks??0,counts:d.counts,log:!!d.log,planned:!!d.planned,fast:d.fast??null,slots:(d.slots||[]).map(s=>({at:s.at,raw:tenth(s.raw),kept:tenth(s.kept),what:s.what}))})),
    owed:p.days.filter(d=>!d.date).length,free:p.free,over:tenth(p.f.over),more:tenth(p.f.more),
    ignored:{points:tenth(p.ignored.points),waiting:tenth(p.ignored.waiting),weeks:p.ignored.lines.map(l=>({k:l.k,name:nameOf(l.k),week:l.week,bad:tenth(l.bad),n:l.n,points:tenth(l.points),jobs:l.jobs.map(jobOf)})),
      soon:(p.ignored.wait||[]).map(l=>({k:l.k,name:nameOf(l.k),week:l.week,n:l.n,points:tenth(l.points),jobs:l.jobs.map(jobOf)}))},
    weeks:p.weeks,tickets:p.tickets.map(t=>({...t,score:Math.round(t.score)})),messages:p.messages.filter(m=>m.score<100).map(m=>({...m,score:Math.round(m.score)})),answered:p.messages.length,strikes:{problems:p.f.problems,unopened:p.f.unopened,unanswered:p.f.unanswered},
    bad:[...p.bad,...soon(p.soon.bad)],problems:[...p.problems,...soon(p.soon.problems)],ratings:p.ratings.map(({score,worth,date,note,version,later,open})=>({date,score,note:note||'',version,worth:tenth(worth),...(later ? {later:true} : {}),...(open ? {open:true} : {})}))};
}
export const LATE_ENTRY=30;                                                  // days between the date of a bill and the day it was entered
export const lateBills=(bills,from,to)=>bills.map(b=>({line:'b'+b.id,label:'Bill '+(b.no||'without a number')+' · '+(b.vendor||''),vendor:b.vendor||'',date:b.date,made:etDay(b.made),days:Math.round((dayStart(etDay(b.made))-dayStart(b.date))/DAY)}))
  .filter(b=>b.made>=from && b.made<=to && b.days>LATE_ENTRY).sort((a,b)=>b.days-a.days);
// Meetings and visits that were put on the calendar after their day, for the owner: the Hub cannot tell whether they took place.
export const afterwards=(people,names)=>people.flatMap(p=>p.weeks.flatMap(w=>w.list).filter(m=>['new','bare'].includes(m.state)).map(m=>({...m,person:p.id,name:names.get(p.id)??''}))).sort((a,b)=>a.date<b.date ? 1 : a.date>b.date ? -1 : 0);

// One month, calculated now. close = when nothing can change any more.
export async function gradeMonth(db,month,{now=Date.now(),kept,env,fetchImpl}={}) {
  const range=monthRange(month), {set,users}=await startingSet(db,(kept??await readSet(db)).saved), raw=await readRaw(db,set,users,{from:range.from,now,env,fetchImpl});
  const out=gradeTeam(raw,set,{...range,now}), names=new Map(users.map(u=>[u.id,u.name.trim()]));
  // Where the quarter that always stays hides the number underneath: how it stood a week ago, so it shows whether somebody gets better.
  const ago=out.people.some(p=>p.grade.hidden>.05) && shift(etDay(Math.min(now,dayEnd(range.to))),-7)>range.from ? new Map(gradeTeam(raw,set,{...range,now:Math.min(now,dayEnd(range.to))-7*DAY}).people.map(p=>[p.id,p])) : new Map();
  const lacks=[...new Set(set.team.concat(set.manager).filter(Boolean).flatMap(raw.lacks))], saturday=weeksOf(range.from,range.to).at(-1)[5], first=firstDay(range.from), moving=workdaysIn(range.from,out.last).length<=SETTLING;
  return {month,from:range.from,to:range.to,last:out.last,official:range.official,close:range.close,seen:raw.seen,complete:!lacks.length,lacks,set,moving,blank:raw.blank.filter(d=>d>=range.from && d<=range.to),
    weeks:{...(first<range.from ? {from:first} : {}),...(saturday<range.to ? {next:shift(saturday,1)} : {})},
    people:out.people.map(p=>pack(p,{name:names.get(p.id)??'',before:ago.get(p.id),moving,nameOf:id=>names.get(id)})),late:lateBills(raw.bills,range.from,range.to),afterwards:afterwards(out.people,names),notes:raw.notes};
}

// ── closed months ──
export async function readClosed(db,month) {
  try {
    let q=db.from('work_grade5_months').select(month ? 'month,version,snapshot,note,created_at' : 'month,version').order('version',{ascending:false});
    if(month) q=q.eq('month',month);
    const {data,error}=await q.limit(month ? 1 : 500);
    if(error || !Array.isArray(data)) throw error||Error('Unreadable');
    return month ? data[0]??null : data;
  } catch(error) { if(missing(error)) return month ? null : []; throw error; }
}
const busy='This was changed in another window. Refresh and try again.';
async function closeOne(db,month,version,{note='',by=null,...more}) {
  const range=monthRange(month), result=await gradeMonth(db,month,{...more,now:range.close});
  if(!result.complete) return refuse(503,'This month stays open, because the Hub could not read '+result.lacks.map(k=>LACKS[k]).join(' and ')+'. It tries again.');
  const {notes,...snapshot}=result;
  return await addLine(db,'work_grade5_months',{month,version,snapshot,note,changed_by:by},busy) ?? {status:200,month,version};
}
// Called every night. Closes every month whose 7 extra days are over, once.
export async function closeMonths(db,{now=Date.now(),...more}={}) {
  if(!(await readSet(db)).version) return [];
  const closed=new Set((await readClosed(db)).map(m=>m.month)), out=[];
  for(const month of monthsSince(etDay(now)).reverse()) if(!closed.has(month) && now>=monthRange(month).close) out.push(await closeOne(db,month,1,more));
  return out;
}

// ── who sees what ──
// The owner sees everybody, best to worst. A manager sees the own people by name, without places and without the reasons of the owner's scores. Everybody else sees only themselves.
export const mayManage=(set,id)=>id===set.manager && set.show!=='owner';
export const maySeeSelf=(set,id)=>set.team.includes(id) && (set.show==='all' || (set.show==='managers' && id===set.manager));
// Is there an own grade to see? Only the switch and the names are read, and a problem here never hides the page My tasks.
export async function hasOwnGrade(db,id) {
  try { const kept=await readSet(db); return !!kept.version && (kept.saved.show??'owner')!=='owner' && maySeeSelf((await startingSet(db,kept.saved)).set,id); } catch { return false; }
}
// A note from before the switch was written for the owner's eyes only and stays there.
// "Same words" is a mark for the owner's eyes too.
const plainUpdates=p=>p.updates ? {updates:{days:p.updates.days.map(d=>({...d,list:d.list.map(({same,...c})=>c)})),today:p.updates.today && {...p.updates.today,list:p.updates.today.list.map(({same,...c})=>c)}}} : {};
const forSelf=p=>({...p,...plainUpdates(p),ratings:p.ratings.map(r=>r.open ? r : {...r,note:''})});
const forManager=p=>({...p,...plainUpdates(p),ratings:p.ratings.map(({note,...r})=>r)});
const byName=(a,b)=>a.name.localeCompare(b.name);
// Best to worst. Equal grades share a place. A grade that is not final has none and stands below: the others are ranked among themselves.
// While something could not be read nobody has a place: the lowest grade could stand first. Neither in the first workdays of a month: one day moves the number a lot.
export function placed(people,moving=false) {
  const list=[...people].sort((a,b)=>b.total-a.total || byName(a,b)), open=moving || list.some(p=>p.lacks?.length), sure=list.filter(p=>p.final);
  return (open ? list : [...sure,...list.filter(p=>!p.final)]).map(p=>({...p,place:open || !p.final ? null : sure.findIndex(x=>x.shown===p.shown)+1}));
}
export async function gradesFor(db,{id,owner},{month,self=false,now=Date.now(),...more}={}) {
  const kept=await readSet(db), today=etDay(now), months=monthsSince(today);
  if(!kept.version) return {status:200,ready:false,sees:!!owner && !self};
  const {set,users}=await startingSet(db,kept.saved), manages=!self && !owner && mayManage(set,id), alone=self || !(owner || manages);
  if(alone && !maySeeSelf(set,id)) return {status:200,ready:true,sees:false};
  month=months.includes(month) ? month : months[0];
  const closed=await readClosed(db,month), result=closed ? {...closed.snapshot,notes:await readNotes(db)} : await gradeMonth(db,month,{...more,now,kept});
  const all=result.people, people=alone ? all.filter(p=>p.id===id).map(forSelf) : owner ? placed(all,result.moving) : all.filter(p=>p.id===id || set.managed.includes(p.id)).map(p=>p.id===id ? forSelf(p) : forManager(p)).sort(byName);
  const shown=new Set(people.map(p=>p.id)), notes=(result.notes||[]).filter(n=>n.month===month && shown.has(n.person) && (owner || n.person===id));
  return {status:200,ready:true,sees:true,month,months,from:result.from,to:result.to,last:result.last,official:result.official,close:result.close,closed:closed ? {at:closed.created_at,version:closed.version,note:closed.note} : null,
    seen:result.seen,complete:result.complete,lacks:result.lacks,weeks:result.weeks,...(result.moving ? {moving:true} : {}),today,me:id,owner,people,notes,
    ...(owner && !alone ? {blank:result.blank||[],counted:set.counted.filter(d=>d>=result.from && d<=result.to),late:result.late,afterwards:result.afterwards,excused:(await readExcused(db)).filter(e=>!e.counts).map(({line,name,note})=>({line,name,note})),names:users.filter(u=>u.role!=='accountant').map(u=>({id:u.id,name:u.name.trim()})),
      settings:{version:kept.version,show:set.show,switched:set.switched,manager:set.manager,team:set.team,managed:set.managed,weekly:set.weekly,duties:set.duties.at(-1).of,since:set.duties.at(-1).from,next:nextStart(today),nextUpdates:nextUpdates(today),
        ...await hoursSheet(db,today)}} : {})};
}

// The own normal hours for the settings: how they are now, and from which day when they were changed today. unread = nobody knows them right now.
async function hoursSheet(db,today) {
  const all=await readHours(db), list=Object.entries(all||{}).map(([id,l])=>[id,l.at(-1)]).filter(([,h])=>h.from_time || h.from>today);
  return {hours:Object.fromEntries(list.map(([id,h])=>[id,(h.from_time ? hoursWords(h) : 'the hours of the team')+(h.from>today ? ', from tomorrow' : '')])),...(all ? {} : {hoursUnread:true})};
}

// ── saves ── every save adds a line and changes none
const words=(value,limit)=>typeof value==='string' ? value.replace(/[\u0000-\u001f\u007f<>]/g,' ').replace(/ +/g,' ').trim().slice(0,limit) : '';
const lineKey=/^[a-z][A-Za-z0-9_|:. #-]{2,159}$/;
const isMonth=m=>typeof m==='string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) && m>=monthOf(qualityStart);
const shut=async (db,month)=>await readClosed(db,month) ? refuse(409,'This month is closed.') : null;
// Rules stay the same for a whole month: a change counts from the first of the next one. December 2026 is practice, there it counts from the start.
export const nextStart=today=>monthOf(today)<FIRST_OFFICIAL ? qualityStart : shift(monthOf(today)+'-28',7).slice(0,8)+'01';
// Who owes customer updates: from tomorrow in December. Nobody gets a 0 for days when nobody had asked them, and whoever owed them keeps those days.
export const nextUpdates=today=>monthOf(today)<FIRST_OFFICIAL ? shift(today,1) : nextStart(today);
// One responsibility goes to other people from a day on. What was agreed for a later day keeps its day.
export function handOver(duties,duty,people,from) {
  const give=of=>({...of,[duty]:people}), at=duties.findLast(v=>v.from<=from)||duties[0], before=duties.filter(v=>v.from<from);
  return [...before,{from,of:give(at.of)},...duties.filter(v=>v.from>from).map(v=>({...v,of:give(v.of)}))];
}

export async function saveScore5(db,owner,body,now=Date.now()) {
  if(words(body.note,500).length<3) return refuse(400,'Write the reason in a few words.');
  if(typeof body.day==='string' && /^\d{4}-\d\d-\d\d$/.test(body.day)) { const no=await shut(db,monthOf(body.day)); if(no) return no; }
  return saveRating(db,owner,{member:body.person,day:body.day,points:(Number(body.score)-5)*5,note:words(body.note,500),version:body.version},now);
}
export async function saveExcuse5(db,owner,body) {
  const line=body.line, note=words(body.note,500);
  if(typeof line!=='string' || !lineKey.test(line) || typeof body.counts!=='boolean') return refuse(400,'Choose a line from the list.');
  if(!body.counts && note.length<3) return refuse(400,'Write in a few words why it does not count.');
  const last=(await readExcused(db)).find(e=>e.line===line);
  if((last?.counts??true)===body.counts) return refuse(400,body.counts ? 'This line already counts.' : 'This line is already off the list.');
  return await addLine(db,'work_excused_32',{line,name:words(body.name,160)||line,version:(last?.version??0)+1,counts:body.counts,note,changed_by:owner},busy) ?? {status:200};
}
const WORDS5='Write in a few words what is wrong.';
// "This is not right" and "Waiting for somebody else", always about the own grade of the person who presses it.
export async function saveNote5(db,me,body,now=Date.now()) {
  const {kind,month,line=''}=body, text=words(body.words,1000), name=words(body.name,160), {set}=await startingSet(db,(await readSet(db)).saved);
  if(!maySeeSelf(set,me)) return refuse(403,'You do not have a grade here.');
  if(!['wrong','waiting'].includes(kind) || !isMonth(month) || (line!=='' && !(typeof line==='string' && lineKey.test(line)))) return refuse(400,'Choose a line from the list.');
  if(text.length<3) return refuse(400,kind==='wrong' ? WORDS5 : 'Write for whom you are waiting, and why.');
  const no=await shut(db,month);
  if(no) return no;
  const mine=(await readNotes(db)).filter(n=>n.person===me), done=new Set(mine.map(n=>n.answers));
  if(mine.filter(n=>n.changed_by===me && now-Date.parse(n.created_at)<DAY).length>=60) return refuse(429,'That is a lot for one day. Try again tomorrow.');
  if(mine.some(n=>n.kind===kind && n.line===line && !done.has(n.id) && (kind==='waiting' || n.month===month))) return refuse(409,kind==='wrong' ? 'You already wrote about this. The answer is on its way.' : 'This job is already waiting.');
  if(kind==='waiting' && !line) return refuse(400,'Choose a line from the list.');
  return await addLine(db,'work_grade5_notes',{kind,person:me,month,line,name,words:text,changed_by:me},busy) ?? {status:200};
}
// The job goes on: the person or the owner ends the waiting.
export async function endWaiting(db,me,body,{owner=false}={}) {
  const all=await readNotes(db), n=all.find(n=>n.id===body.note && n.kind==='waiting');
  if(!n || (n.person!==me && !owner)) return refuse(404,'This is not in the list. Refresh the page.');
  if(all.some(x=>x.answers===n.id)) return refuse(409,'This is already over.');
  return await addLine(db,'work_grade5_notes',{kind:'ended',person:n.person,month:n.month,line:n.line,name:n.name,words:words(body.words,1000),answers:n.id,changed_by:me},busy) ?? {status:200};
}
// The owner's decision about "This is not right". Yes = the line does not count any more.
export async function answerNote(db,owner,body) {
  const all=await readNotes(db), n=all.find(n=>n.id===body.note && n.kind==='wrong');
  if(!n || typeof body.accepted!=='boolean') return refuse(404,'This is not in the list. Refresh the page.');
  if(all.some(x=>x.answers===n.id)) return refuse(409,'This was already answered.');
  const said=words(body.words,1000);
  if(!body.accepted && said.length<3) return refuse(400,'Write in a few words why not.');
  const failed=await addLine(db,'work_grade5_notes',{kind:'answer',person:n.person,month:n.month,line:n.line,name:n.name,words:said,answers:n.id,accepted:body.accepted,changed_by:owner},busy);
  if(failed || !body.accepted || !n.line) return failed ?? {status:200};
  const last=(await readExcused(db)).find(e=>e.line===n.line);
  if(last && !last.counts) return {status:200};
  return await addLine(db,'work_excused_32',{line:n.line,name:n.name||n.line,version:(last?.version??0)+1,counts:false,note:('Not right: '+n.words).slice(0,500),changed_by:owner},busy) ?? {status:200};
}
// Who sees the new grade, who is in the manager's team, how many meetings a week, and who answers for what.
export async function saveSet5(db,owner,body,now=Date.now()) {
  const kept=await readSet(db), {set,users}=await startingSet(db,kept.saved), next={...kept.saved}, ids=new Set(users.filter(u=>u.role!=='accountant').map(u=>u.id)), today=etDay(now);
  if(!kept.version) return refuse(503,'The tables of the new grades are not there yet.');
  if(kept.version!==body.version) return refuse(409,busy);
  const list=x=>Array.isArray(x) && x.length<=20 && x.every(id=>typeof id==='string' && uuid.test(id) && ids.has(id));
  if(body.show!==undefined) {
    if(!SHOWS.includes(body.show)) return refuse(400,'Choose who sees the grades.');
    next.show=body.show;
    if(body.show!=='owner' && !set.switched) next.switched=iso(now);          // what the owner writes about a day from now on can be read by that person
  }
  if(body.managed!==undefined) { if(!list(body.managed) || body.managed.includes(set.manager)) return refuse(400,'Choose the people of the team.'); next.managed=body.managed; }
  // A day the Hub recorded nobody at all: it counts for nobody until the owner says that it was a workday.
  if(body.counted!==undefined) {
    const {day,counts}=body.counted||{};
    if(typeof day!=='string' || !/^\d{4}-\d\d-\d\d$/.test(day) || day<qualityStart || day>=today || typeof counts!=='boolean') return refuse(400,'Choose a day from the list.');
    const no=await shut(db,monthOf(day));
    if(no) return no;
    next.counted=[...new Set([...set.counted.filter(d=>d!==day),...(counts ? [day] : [])])].sort();
  }
  if(body.weekly!==undefined) { if(!Number.isSafeInteger(body.weekly) || body.weekly<0 || body.weekly>10) return refuse(400,'Choose 0 to 10 meetings a week.'); next.weekly=body.weekly; }
  if(body.duty!==undefined) {
    if(!Object.hasOwn(DUTIES,body.duty) || !list(body.people)) return refuse(400,'Choose a responsibility and a person.');
    next.duties=handOver(set.duties,body.duty,body.people,body.duty==='crm' ? nextUpdates(today) : nextStart(today));
  }
  return await addLine(db,'work_grade5_settings',{version:kept.version+1,settings:next,changed_by:owner},busy) ?? {status:200,version:kept.version+1};
}
// The owner lets a closed month be calculated again, with the reason. The old one stays.
export async function closeAgain(db,owner,body,more={}) {
  const note=words(body.note,500), last=isMonth(body.month) ? await readClosed(db,body.month) : null;
  if(!last) return refuse(404,'This month is not closed.');
  if(note.length<3) return refuse(400,'Write in a few words why it is calculated again.');
  if(last.version!==body.version) return refuse(409,busy);
  return closeOne(db,body.month,last.version+1,{...more,note,by:owner});
}

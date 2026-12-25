// The owner's list of tasks and rules: who answers for what, how long they have, and what a late hour costs. From December 14, 2026.
// Every save is a new version. A day keeps the rule that was in force on that day. Pure rules: no database, no current time.
import { labels } from './work-grades';
import { etDay, qualityStart } from './work-quality';

// US and Egypt work are never on one list. Orders, bank money, bills and wires are US records.
export const lists={us:'US',egypt:'Egypt'};
const shared=['crm_update','crm_followup','customer_created','calendar_entry','meeting_checkin','meeting_note','ticket_action','ticket_closed'];
// Work the Hub can only count when the Warehouse answers.
export const warehouseKind=k=>/^(order_(status|updated|created)|scan_|obsolete_|audit_)/.test(k);
export const kindsFor=list=>Object.keys(labels).filter(k=>list==='egypt' ? k.startsWith('egypt_') || shared.includes(k) : !k.startsWith('egypt_'));
export const startsFor=list=>Object.keys(starts).filter(k=>starts[k].group==='Calendar' || (list==='egypt')===k.startsWith('egypt_'));

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const maxPeople=8;

// When the clock can start, and what the Hub can see as "done" for each of them.
export const starts={
  load_date:{name:'Someone types a load date',group:'Orders',done:['left_pending','in_process']},
  loading:{name:'An order has a loading date',group:'Orders',done:['deposit_answer','shipped']},
  shipped:{name:'An order ships',group:'Orders',done:['orange','invoice_docs','invoice','docs']},
  money_in:{name:'Customer money shows in the Hub',group:'Money',done:['matched']},
  bill_in:{name:'A vendor bill is entered',group:'Money',done:['bill_validated']},
  wire_planned:{name:'A wire is planned',group:'Money',done:['wire_approved']},
  rate_ticket:{name:'A ticket asks for a shipping rate or a booking',group:'Tickets',done:['rate_saved']},
  egypt_credit:{name:'A credit arrives in Egypt banking',group:'Egypt accounting',done:['egypt_matched']},
  egypt_due:{name:'An Egypt check reaches its due date',group:'Egypt accounting',done:['egypt_status']},
  workday:{name:'Every workday',group:'Calendar',done:['work','pressed']},
  weekly:{name:'One day every week',group:'Calendar',done:['work','pressed']},
  monthly:{name:'One day every month',group:'Calendar',done:['work','pressed']}
};
export const dones={
  left_pending:'The order is no longer Pending, or the load date is taken out',
  in_process:'The order is Shipping In Process',
  deposit_answer:'Before the loading day, the deposit box says Yes with the amount, or Not needed',
  shipped:'The order is marked Shipped',
  orange:'Every orange box of the order is filled',
  invoice_docs:'The invoice exists and "Customer Email and all paperwork completed" says Yes',
  invoice:'The invoice exists',
  docs:'"Customer Email and all paperwork completed" says Yes',
  matched:'The payment is matched to its invoice or order',
  egypt_matched:'The credit is matched to an invoice or treasury entry',
  egypt_status:'The check is marked deposited, collected, cleared or bounced',
  bill_validated:'The bill is validated',
  wire_approved:'The final approval is given by the planned send date',
  rate_saved:'A rate, quote or booking for that place, or with the ticket number in it, is saved in Shipping',
  work:'At least one of the chosen kinds of work is recorded by the end of that day',
  pressed:'The person presses Done, and a second person confirms it'
};
// Only these clocks run in hours. The others are done or not done on their day.
export const timed=start=>['load_date','loading','shipped','money_in','bill_in','rate_ticket','egypt_credit','egypt_due'].includes(start);

// Which right (alert-rules-server.js canGet) opens the record of a piece of work.
const doors={order:'orders',tkt:'ticket',bills:'bills',wire:'sign'};
export const doorOf=url=>doors[/^\/\?(order|tkt|bills|wire)=/.exec(url||'')?.[1]]??null;

// The rules the owner set on December 23, 2026. from = where today's responsible person is already recorded in the Hub.
export const defaults={
  pending_load:{name:'Load date typed: leave Pending',starts:'load_date',done:'left_pending',hours:8,night:true,beforeLoading:true,from:['owner','order_status']},
  in_process:{name:'Load date typed: Shipping In Process',starts:'load_date',done:'in_process',hours:12,night:true,beforeLoading:true,waitsDeposit:true,from:['owner','order_status']},
  deposit_answer:{name:'Deposit answer in the order',starts:'loading',done:'deposit_answer',hours:0,from:['owner','bank_match']},
  deposit_in:{name:'Deposit arrived: enter it',starts:'money_in',done:'matched',hours:24,beforeLoading:true,from:['owner','bank_match']},
  egypt_receipt:{list:'egypt',name:'Egypt · Match incoming bank credits',starts:'egypt_credit',done:'egypt_matched',hours:24,from:['owner','egypt_bank_match']},
  egypt_instrument:{list:'egypt',name:'Egypt · Update checks by the due date',starts:'egypt_due',done:'egypt_status',hours:0,from:['owner','egypt_check']},
  // A posting date does not establish when a sale or cash entry was expected.
  // Leave reviews off until the owner chooses a schedule and who confirms.
  egypt_sales_review:{list:'egypt',name:'Egypt · Review sales entries',starts:'workday',done:'pressed',on:false,from:['owner','egypt_sale']},
  egypt_treasury_review:{list:'egypt',name:'Egypt · Review treasury entries',starts:'workday',done:'pressed',on:false,from:['owner','egypt_treasury']},
  ship_day:{name:'Marked Shipped on the loading day',starts:'loading',done:'shipped',hours:0,dayEnd:true,from:['duty','ship_day']},
  orange:{name:'Orange boxes after shipping',starts:'shipped',done:'orange',hours:24,from:null},
  invoice_docs:{name:'Invoice and client documents',starts:'shipped',done:'invoice_docs',hours:48,from:['duty','client_docs']},
  rates:{name:'Shipping rate or booking for a ticket',starts:'rate_ticket',done:'rate_saved',hours:48,from:['owner','rate_entered']},
  crm:{name:'CRM update',starts:'workday',done:'work',kinds:['crm_update','crm_followup','customer_created'],from:['owner','crm_update']},
  wire_final:{name:'Final wire approval',starts:'wire_planned',done:'wire_approved',from:['owner','wire_signoff_2']}
};
export const flags=['sunday','night','beforeLoading','waitsDeposit','dayEnd'];
const flagFor={sunday:timed,night:s=>s==='load_date',beforeLoading:s=>s==='load_date'||s==='money_in',waitsDeposit:s=>s==='load_date',dayEnd:s=>s==='loading'};
export const flagNames={
  sunday:'Count Sunday hours',
  night:'If it ends at night, give until 10 AM',
  beforeLoading:'Never later than the loading hour',
  waitsDeposit:'Wait while the customer has not paid the deposit',
  dayEnd:'Give until the end of the loading day'
};
export const flagApplies=(flag,start)=>flagFor[flag](start);

function base(rule) {
  return {list:'us',hours:0,rate:2,rateAfter:4,people:[],kinds:[],on:true,...rule};
}
function text(value,limit) {
  return typeof value==='string' ? value.replace(/[\u0000-\u001f\u007f<>]/g,' ').replace(/\s+/g,' ').trim().slice(0,limit) : '';
}

// Check one rule from the screen or the database. Returns {rule} or {error}. Unknown fields are dropped.
export function checkRule(raw,active) {
  if(!raw || typeof raw!=='object' || Array.isArray(raw)) return {error:'Nothing to save.'};
  const name=text(raw.name,80);
  if(name.length<3) return {error:'Give the task a name.'};
  const start=starts[raw.starts];
  if(!Object.hasOwn(starts,raw.starts??'')) return {error:'Choose when the clock starts.'};
  if(!start.done.includes(raw.done)) return {error:'Choose what counts as done.'};
  if(typeof raw.on!=='boolean') return {error:'Choose On or Off.'};
  const number=(value,low,high,step)=>typeof value==='number' && value>=low && value<=high && Number.isInteger(value/step);
  const list=raw.list==='egypt' ? 'egypt' : 'us';
  if(!startsFor(list).includes(raw.starts)) return {error:'Choose an activity from the same country as the task.'};
  const rule={name,list,starts:raw.starts,done:raw.done,on:raw.on};
  if(timed(raw.starts)) {
    if(!number(raw.hours,0,720,0.5)) return {error:'Hours allowed must be between 0 and 720.'};
    if(raw.hours===0 && !['loading','egypt_due'].includes(raw.starts)) return {error:'Give at least half an hour.'};
    if(!number(raw.rate,0,100,0.5) || !number(raw.rateAfter,0,100,0.5)) return {error:'Points for each late hour must be between 0 and 100.'};
    Object.assign(rule,{hours:raw.hours,rate:raw.rate,rateAfter:raw.rateAfter});
    for(const flag of flags) if(raw[flag]===true && flagApplies(flag,raw.starts)) rule[flag]=true;
    if(rule.done==='deposit_answer') { rule.hours=0; delete rule.dayEnd; }
    if(rule.starts==='egypt_due') rule.hours=0;
  }
  if(raw.starts==='weekly') {
    if(!number(raw.when,1,6,1)) return {error:'Choose a day from Monday to Saturday.'};
    rule.when=raw.when;
  }
  if(raw.starts==='monthly') {
    if(!number(raw.when,1,28,1)) return {error:'Choose a day of the month from 1 to 28.'};
    rule.when=raw.when;
  }
  if(raw.done==='work') {
    const kinds=Array.isArray(raw.kinds) ? [...new Set(raw.kinds)] : [];
    if(!kinds.length || kinds.length>10 || !kinds.every(k=>typeof k==='string' && Object.hasOwn(labels,k))) return {error:'Choose at least one kind of work.'};
    if(!kinds.every(k=>kindsFor(list).includes(k))) return {error:'Keep US work and Egypt work on separate tasks.'};
    rule.kinds=kinds;
  }
  // Who confirms a pressed Done. Nobody chosen = the owner.
  if(raw.done==='pressed' && raw.checker) {
    if(!uuid.test(raw.checker) || (active && !active.has(raw.checker))) return {error:'Choose an active team member to confirm.'};
    rule.checker=raw.checker;
  }
  const people=Array.isArray(raw.people) ? raw.people : null;
  if(!people || people.length>maxPeople) return {error:'Choose up to '+maxPeople+' people.'};
  const seen=new Set();
  for(const p of people) {
    if(!p || !uuid.test(p.id??'') || seen.has(p.id)) return {error:'Each person can be there only once.'};
    if(!number(p.share,1,100,1)) return {error:'Each percentage must be a whole number from 1 to 100.'};
    if(active && !active.has(p.id)) return {error:'Choose an active team member.'};
    seen.add(p.id);
  }
  if(people.length && people.reduce((sum,p)=>sum+p.share,0)!==100) return {error:'The percentages must add up to 100.'};
  if(raw.on && !people.length) return {error:'Choose who is responsible, or turn the task off.'};
  if(rule.checker && seen.has(rule.checker)) return {error:'The person who confirms cannot be one of the people who do the task.'};
  rule.people=people.map(p=>({id:p.id,share:p.share})).sort((a,b)=>b.share-a.share);
  return {rule};
}

// The first version of each task, before the owner saves anything on the screen: the people the Hub already has, each at 100%.
export function startingRules(owners={},duties={}) {
  const out={};
  for(const [task,{from,...rule}] of Object.entries(defaults)) {
    const id=from ? (from[0]==='duty' ? duties : owners)[from[1]] : null;
    out[task]=base({...rule,people:id ? [{id,share:100}] : [],on:!!id && rule.on!==false});
  }
  return out;
}

// The same list for each day somebody else took a task over in "Task difficulty", newest first. Whoever was the first one recorded counts from the first day.
// saved = rows {version,effective,owners}, the oldest first.
export function startingHistory(saved,duties={}) {
  const byDay=new Map(), out={};
  for(const v of saved) byDay.set(v.effective,v.owners||{});
  const days=[...byDay].sort(([a],[b])=>a<b ? -1 : 1).map(([day,owners])=>[day,startingRules(owners,duties)]);
  for(const [task,nobody] of Object.entries(startingRules({},duties))) {
    const steps=[], who=rule=>rule.people[0]?.id;
    for(const [day,rules] of days) if(who(rules[task])!==who(steps[0]?.rule??nobody)) steps.unshift({version:0,effective:steps.length && day>qualityStart ? day : qualityStart,rule:rules[task]});
    out[task]=steps.length ? steps.filter((s,i)=>s.effective!==steps[i-1]?.effective) : [{version:0,effective:qualityStart,rule:nobody}];
  }
  return out;
}

// versions = saved rows {task,version,effective,rule}, first = startingHistory. Returns every task with its history, newest first, and the rule for any day.
export function taskList(versions,first) {
  const map=new Map(Object.entries(first).map(([task,steps])=>[task,[...steps]]));
  for(const v of [...versions].sort((a,b)=>a.version-b.version)) {
    if(!map.has(v.task)) map.set(v.task,[]);
    // From the owner's first save on, "Task difficulty" does not change this task any more.
    if(v.version===1 && v.created_at) map.set(v.task,map.get(v.task).filter(s=>s.effective===qualityStart || s.effective<=etDay(Date.parse(v.created_at))));
    map.get(v.task).unshift({version:v.version,effective:v.effective,rule:base(v.rule),at:v.created_at,by:v.changed_by});
  }
  return [...map].map(([task,history])=>({task,own:!Object.hasOwn(defaults,task),history,rule:history[0].rule,version:history[0].version}));
}
// The last version saved on or before a day. A task added later has no rule before its first day.
export function ruleOn(task,date) {
  return task.history.find(h=>h.effective<=date)?.rule ?? null;
}
export function newTaskKey(name,taken) {
  const root='own_'+(name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,28)||'task');
  for(let n=1;;n++) {
    const key=n===1 ? root : root+'_'+n;
    if(!taken.has(key)) return key;
  }
}

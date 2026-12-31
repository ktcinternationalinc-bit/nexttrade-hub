// The own jobs of the new work grade: which jobs there are, when their time is up and when they were done. Pure: no database, no current time.
// Every job is one line {k,line,label,due,done,...}: its responsibility, its own key (never its words), and two moments in milliseconds.
//   half   = the first of two steps was done then        skip = it can never be done any more (counts once)
//   points = fixed points instead of the ones by lateness       scale 'order' = an order status has no "up to a day late" step
//   start  = when it could be started, only for the extra credit of jobs done early
//   only   = 'quality' or 'ignored' when the line belongs to one of the two only
import { stageRank } from './order-lifecycle';
import { etDay, dayStart, dayEnd, addHours, qualityStart, isSunday } from './work-quality';
import { onClock, momentOf, startOf, CAIRO, NEW_YORK } from './meeting-clock';
import { NOTE_OUT, cleanLength, countedMinutes } from './calendar-rules';
import { isPlan, ownWords } from './crm-note-kind';
import { shift } from './supervisor-time';
import { DAY, HOUR_MS, JOB, VISIT, HALF, UPDATES, jobPoints } from './grade5-rules';

const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
export const said=date=>MONTHS[date.slice(5,7)-1].slice(0,3)+' '+Number(date.slice(8,10));     // Dec 14

// ── the responsibilities ── group = counted together among the ignored jobs. ignored:false = never straight off the grade.
// of = the responsibility this one was cut out of. Its parts share one weight, so cutting a responsibility in three never makes it cost three times as much.
export const DUTIES={
  deposits:{name:'Deposits answered on pending orders',limit:'Before the loading day'},
  payments:{name:'Customer payments matched to invoices',limit:'24 hours after the money arrives'},
  papers:{name:'Invoices made and papers sent',limit:'48 hours after shipping'},
  bills_checked:{name:'Bills validated',limit:'5 business days',group:'bills'},
  bills_wire:{name:'Bills on a wire',limit:'5 business days',group:'bills'},
  bills_second:{name:'Bills validated, as second person',limit:'5 business days',w:HALF,ignored:false},
  final_wire:{name:'Final wire approval',limit:'The next business day after the first approval'},
  followups:{name:'Follow-ups on their day',limit:'On their day'},
  calendar:{name:'Visits, meetings and calls checked in',limit:'The same day',w:HALF},
  calls:{name:'Calls on the calendar',limit:'Entered the same day',w:HALF},
  meetings:{name:'Meetings and visits, every week',limit:'The same day',apart:true},   // straight on and off the grade, not in Quality
  crm:{name:'Customer updates every workday',limit:UPDATES.day+' customers every workday, from '+said(UPDATES.from)+'. Before that, one a day was enough'},
  status_before:{name:'Order statuses up to Shipped',limit:'Before the load time, and on the loading day'},
  status_after:{name:'Order statuses after shipping',limit:'7 days, then 10 days after arrival'},
  quotes:{name:'Quotes',limit:'Before loading, every order that is not EXW'},
  rates:{name:'Shipping rates',limit:'48 hours'},
  boxes:{name:'T&E numbers and orange boxes',limit:'24 hours after shipping'},
  egypt_sales:{name:'Egypt sales invoices entered',limit:'7 days'},
  egypt_money:{name:'Egypt transactions entered',limit:'7 days',group:'egypt_entries'},
  egypt_tied:{name:'Money received tied to its invoice',limit:'7 days',group:'egypt_entries'},
  egypt_checks:{name:'Egypt checks updated',limit:'By their due date',group:'egypt_bank'},
  egypt_statement:{name:'Egypt bank statement loaded and matched',limit:'7 days after the end of the month',group:'egypt_bank'},
  egypt_stock:{name:'Egypt stock entered',limit:'14 days after the shipment arrives'}
};
// What the Hub could not read: such a grade is not final, and the month stays open.
export const LACKS={messages:'the messages and alerts',hours:'the normal hours in the calendar',manager:'the list of managers',warehouse:'the Warehouse numbers'};
export const GROUPS={bills:'Bills validated and on a wire',egypt_entries:'Egypt transactions entered and tied',egypt_bank:'Egypt checks and bank statement'};
export const weightOf=k=>{ const d=DUTIES[k]; return (d?.w??1)/(d?.of ? Object.values(DUTIES).filter(x=>x.of===d.of).length : 1); };
export const groupOf=k=>DUTIES[k]?.group??k;
export const nameOf=(k,own)=>DUTIES[k]?.name??GROUPS[k]??own??k;

// "Does not count" and "waiting" are for the whole bill or payment, not for one of its two steps.
export const excuseKey=line=>/^(b[0-9a-f]|em)/.test(line) ? line.split('|')[0] : line;

const START=()=>dayStart(qualityStart);                                    // nobody loses for days before 14 December 2026

// ── time ──
// The end of the n-th business day (Monday to Friday) after a moment, New York time.
export function businessEnd(at,n) {
  let day=etDay(at);
  while(n>0) { day=shift(day,1); const w=new Date(day+'T12:00:00Z').getUTCDay(); if(w!==0 && w!==6) n--; }
  return dayEnd(day);
}
const loadAt=text=>text ? momentOf(text.slice(0,10),text.length>10 ? text.slice(11,16) : '09:00',NEW_YORK) : null;
const dayClose=text=>dayEnd(text.slice(0,10))-60000;                       // 11:59 PM of that day
const known=(at,t)=>at!=null && at<=t ? at : null;

// A job that waited for somebody else ("waiting"): its clock stood still. pauses = [[from,until or null]]. Two of them at the same time stop it once.
export function paused(pauses,until) {
  let sum=0, over=-Infinity;
  for(const [from,to] of [...(pauses||[])].sort((a,b)=>a[0]-b[0])) {
    const begin=Math.max(from,over), end=Math.min(to??Infinity,until);
    if(end>begin) { sum+=end-begin; over=end; }
  }
  return sum;
}
export const isPaused=(pauses,t)=>(pauses||[]).some(([from,to])=>from<=t && (to==null || to>t));

// The points of one line, as things stood at the moment t. null = its time is not up yet, so it is no job so far.
export function linePoints(l,t) {
  if(l.points!=null) return l.at==null || l.at<=t ? l.points : null;
  const done=known(l.done,t), end=done??t, due=l.due+paused(l.pauses,end);
  if(done==null && end<=due) return null;
  const late=(end-Math.max(due,START()))/DAY;
  if(l.scale==='order') return late<=0 ? JOB.on : late>30 ? JOB.old : late>7 ? JOB.month : JOB.week;
  return jobPoints(late);
}
// Does a line belong to the days from..end? A finished job to the day it was finished, an open one to every period in which its time is up.
export function inPeriod(l,from,end) {
  if(l.points!=null) return l.at>=from && l.at<end;
  const done=known(l.done,end);
  return done!=null ? done>=from : l.due+paused(l.pauses,end)<end;
}

// ── orders ──
// The Hub looks every 15 minutes, so a status may be 15 minutes older than it was seen: that quarter of an hour counts for the person.
const LOOK=15*60000, SYNC=3*HOUR_MS+LOOK;                                  // the shipping list is read every 3 hours
export const OLD={from:'2026-06-01',due:'2027-01-27',now:'2026-12-27'};    // Max: before June one month, since June "from now"
const R={left:stageRank('preload'),sip:stageRank('shipping_in_process'),ship:stageRank('shipped'),post:stageRank('post_loading_documentation'),end:stageRank('end_stage'),closed:stageRank('closed')};

// o = one order: {id,release,load:[{at,value}],left,sip,ship (moments of the Warehouse), shipday, arrival, stages:[{at,value}] oldest first,
//     status (now), exw, needFreight, needTruck, freight:{ok,at}, truck:{ok,at}, unpaid, ended}
// What an order needs before loading: by sea a freight rate and a trucker quote, by truck a trucker quote. EXW, or a customer who arranges the transport: nothing.
// row = the order in the shipping list, exw = its invoice says EXW. times = {freight,trucking}: when the Hub saw each of them for the first time.
const land=/^(united states|usa|us|u\.s\.a?\.?|canada|mexico)$/i;
export function quoteNeeds(row,exw,times={}) {
  const one=k=>({own:row[k+'_kind']==='own_transport',ok:Number(row[k+'_estimate'])>1,at:times[k]??null}), freight=one('freight'), truck=one('trucking');
  return {exw:exw || (freight.own && truck.own),needFreight:!freight.own && !land.test(String(row.country||'').trim()),needTruck:!truck.own,freight,truck};
}
// The first moment a stage was reached. It stood there already when the Hub first looked: nobody knows when, so it counts from shipping.
function reached(o,rank,shipped) {
  let hit=null, before=null;
  for(const s of o.stages||[]) {
    const r=stageRank(s.value);
    if(r>=rank && hit==null) hit=before==null && s.first ? shipped : s.at-(s.slow ? SYNC : LOOK);
    if(r>=0) before=r;
  }
  return hit??(stageRank(o.status)>=rank ? shipped : null);
}
export function orderLines(o,t=Infinity) {
  const out=[], name='Order '+(o.release||'#'+o.id), add=(k,step,what,due,done,more)=>out.push({k,line:'o'+o.id+'|'+step,label:name+' · '+what,url:'/?order='+o.id,due,done:done??null,...more});
  if(o.ended) return out;
  const seen=at=>known(at,t), exact=at=>at==null ? null : at-LOOK;
  const load=o.load?.at(-1)?.value||'', left=seen(exact(o.left)), sip=seen(exact(o.sip)), ship=seen(exact(o.ship));
  const day=o.shipday && (ship!=null || dayStart(o.shipday)<=t) ? o.shipday : '', loading=loadAt(load)??loadAt(day), shipped=ship??(day ? dayClose(day) : null);
  const set=o.load?.at(-1)?.at||undefined;                                 // when this loading day was written down: the time for the steps before loading began
  if(day ? day>=qualityStart : load>=qualityStart) {
    // A status pressed before the load time is in time, unless it came together with Shipped. Never pressed, or only together with Shipped: skipped.
    const before=(step,what,at)=>{
      const together=shipped!=null && at!=null && at>=shipped-LOOK;
      if(at!=null && loading!=null && at<loading && !together) return add('status_before',step,what,loading,Math.max(at,START()),{scale:'order',start:set});
      if(shipped!=null && (at==null || together)) return add('status_before',step,what+' was skipped',shipped,null,{points:JOB.skipped,at:shipped,skip:true});
      if(loading!=null) add('status_before',step,what,loading,at,{scale:'order'});
    };
    // v55.83-AMZ: an order inside Canada goes straight to the customer. The owner, 30 December 2026: "they shouldn't get anything off". So the steps it
    // does not have (Pre-Load Ready, Shipping In Process, a quote, Post Loading, End Stage) are no jobs at all: no minus, and no plus either.
    if(!o.canadaDomestic) {
      before('left','Pre-Load Ready',left);
      before('sip','Shipping In Process',sip);
    }
    if(day || load) {
      const end=dayClose(load||day);
      if(shipped==null || ship!=null) add('status_before','ship','Shipped',end,ship,{scale:'order'});
    }
    // A quote that is there before loading counts on the loading day, however long before it came.
    if(!o.canadaDomestic && !o.exw && loading!=null && loading<=t) {
      const need=[o.needFreight && o.freight,o.needTruck && o.truck].filter(Boolean), ready=need.every(q=>q.ok && (q.at==null || q.at-SYNC<=t));
      const at=ready ? Math.max(loading-1,...need.map(q=>q.at==null ? 0 : q.at-SYNC)) : null;
      if(need.length) add('quotes','quote',ready || !need.some(q=>q.ok) ? 'quote' : 'one of the two quotes',loading,at,{scale:'order'});
    }
    if(shipped!=null) {
      const arrived=o.arrival && o.arrival>=day ? dayClose(o.arrival)+10*DAY : shipped+60*DAY;
      if(!o.canadaDomestic) {
        add('status_after','post','Post Loading',shipped+7*DAY,seen(reached(o,R.post,shipped)),{scale:'order',start:shipped});
        add('status_after','end','End Stage',arrived,seen(reached(o,R.end,shipped)),{scale:'order',start:shipped});
      }
      const closed=seen(reached(o,R.closed,shipped));
      if(closed!=null || !o.unpaid) add('status_after','closed','Closed',arrived,closed,{scale:'order',start:shipped});   // only the customer's money is missing: nobody's fault
    }
    return out;
  }
  // Shipped before 14 December and still open: one line for bringing it to where it belongs.
  if(!day || o.canadaDomestic) return out;
  const close=dayClose(day), from=day<OLD.from ? dayEnd(OLD.due) : dayEnd(OLD.now), arrived=o.arrival && o.arrival>=day ? dayClose(o.arrival)+10*DAY : close+60*DAY;
  const post=seen(reached(o,R.post,START()-1)), end=seen(reached(o,R.end,START()-1)), late=arrived<=from;
  if(late || day<OLD.from) add('status_after','old','still '+(post==null ? 'Shipped' : 'Post Loading'),Math.max(from,arrived),end,{half:post});
  else {
    add('status_after','post','Post Loading',Math.max(from,close+7*DAY),post);
    add('status_after','end','End Stage',arrived,end);
  }
  return out.map(l=>({...l,scale:undefined})).filter(l=>l.done==null || l.done>=START());
}

// ── vendor bills ──
// A bill is done when it is checked and on a wire, or paid in full. A bill that is not checked cannot go on a wire, so it is late only once.
export const BILLS={from:'2026-06-01',oldDue:'2027-01-27',newFrom:'2026-12-06',now:'2026-12-27',days:5,wireDays:2};
// b = {id,no,vendor,date,made,checked,wired,paidAt,full,disputed}. set = {bank:[...vendors paid by card or from the bank], since:{vendor:moment}, no:[ids that are no bills],
//     later:[{vendor,made,due}]: a whole pile of one vendor that was entered on one day has until the end of the day `due`}
const has=(list,vendor)=>(list||[]).some(v=>vendor.toLowerCase().startsWith(String(v).toLowerCase()));
export function billLines(b,set={}) {
  const vendor=String(b.vendor||'').trim();
  if(b.disputed || /^test$/i.test(vendor) || (set.no||[]).some(id=>String(b.id).startsWith(id))) return [];
  const bank=/^NXT-/.test(b.no||'') || has(set.bank,vendor), since=Object.entries(set.since||{}).find(([v])=>has([v],vendor))?.[1];
  const from=since!=null ? Math.max(b.made,Date.parse(since)) : b.made;
  const pile=(set.later||[]).find(x=>x.made===etDay(b.made) && has([x.vendor],vendor));
  const due=Math.max(pile ? dayEnd(pile.due) : 0,b.date<BILLS.from ? dayEnd(BILLS.oldDue) : b.made<dayStart(BILLS.newFrom) ? dayEnd(BILLS.now) : businessEnd(from,BILLS.days));
  const checked=b.checked??null, wired=bank ? checked : b.wired??(b.full ? b.paidAt??checked : null), label='Bill '+(b.no||'without a number')+' · '+vendor.split(/[ ,]/)[0], base={label,url:'/?bill='+b.id,start:from};
  const out=[{k:'bills_checked',line:'b'+b.id+'|checked',due,done:checked,...base,only:'quality'}], done=checked==null || wired==null ? null : Math.max(checked,wired);
  if(!bank && checked!=null) out.push({k:'bills_wire',line:'b'+b.id+'|wire',due:Math.max(due,businessEnd(checked,BILLS.wireDays)),done,...base,only:'quality'});
  // For the ignored jobs the bill stands once: half done when only the wire is missing.
  out.push({k:'bills',line:'b'+b.id,due,done,half:bank ? null : checked,...base,only:'ignored'});
  return out;
}
// ── tickets ──
// Max, 28 December 2026: what was due before the first day of the grade gets this date and counts from then. The ticket itself keeps its own date.
export const OLD_TICKETS={before:qualityStart,due:'2027-01-04'};
// A disputed bill has a ticket, and the vendor has to answer: until the dispute is settled that ticket does not count.
// bills = [{id,disputed,active,changed}], events = [{bill,kind,at,ticket}] of all disputes, oldest first. → {ticket number: [[from, to or null]]}
export function disputesOf(bills,events) {
  const out=new Map(), open=new Map(), by=new Map(bills.map(b=>[b.id,b]));
  for(const e of events) {
    const running=open.get(e.bill);
    if(running) { running[1]=e.at; open.delete(e.bill); }
    if(e.kind!=='disputed' || !e.ticket) continue;
    const span=[e.at,null];
    if(!out.has(e.ticket)) out.set(e.ticket,[]);
    out.get(e.ticket).push(span);
    open.set(e.bill,span);
  }
  // The mark on the bill is the truth: taken off without a word in its history, it ended when the bill was changed last.
  for(const [id,span] of open) { const b=by.get(id); if(!b?.disputed || !b.active) span[1]=b?.changed??span[0]; }
  return out;
}
export const disputedOn=(spans,date)=>(spans||[]).some(([from,to])=>from<dayEnd(date) && (to==null || to>dayStart(date)));
// The final approval of a wire: the business day after the first one, or the planned day when that is later.
export const wireLine=w=>({k:'final_wire',line:w.ref,label:w.label,url:w.url,due:Math.max(businessEnd(w.signed,1),w.day ? dayEnd(w.day) : 0),done:w.done,start:w.signed});

// ── Egypt ──
const cairoEnd=(date,days)=>momentOf(shift(date,days+1),'00:00',CAIRO);    // midnight in Cairo after the day, plus the days
export const EGYPT_DAYS=7;
export const STOCK_DAYS=14;
export const STATEMENT_FROM='2026-12';
// sales = [{id,date,at}], money = [{id,date,at,in,tied}]: the date on it and the moment it was entered.
export function egyptLines({sales=[],money=[],statement=[],stock=[]}) {
  const out=[], d=said;
  for(const s of sales) if(s.at>=START()) out.push({k:'egypt_sales',line:'es'+s.id,label:'Sale of '+d(s.date),due:cairoEnd(s.date,EGYPT_DAYS),done:s.at,start:cairoEnd(s.date,-1)});
  for(const m of money) if(m.at>=START()) {
    const due=cairoEnd(m.date,EGYPT_DAYS), base={label:(m.in ? 'Money received ' : 'Money paid ')+d(m.date),due,start:cairoEnd(m.date,-1)};
    out.push({k:'egypt_money',line:'em'+m.id,done:m.at,...base,only:'quality'});
    if(m.in) out.push({k:'egypt_tied',line:'em'+m.id+'|tied',done:m.tied ? m.at : null,...base,only:'quality'});
    out.push({k:'egypt_entries',line:'em'+m.id+'|both',done:m.in && !m.tied ? null : m.at,half:m.in ? m.at : null,...base,only:'ignored'});
  }
  // statement = [{month:'2026-12',loaded,matched}]: when its last lines came in, and when every one of them was matched
  for(const s of statement) out.push({k:'egypt_statement',line:'eb'+s.month,label:'Bank statement of '+MONTHS[s.month.slice(5)-1]+' '+s.month.slice(0,4),due:cairoEnd(shift(shift(s.month+'-28',7).slice(0,8)+'01',-1),EGYPT_DAYS),done:s.matched??null,half:s.loaded??null});
  // stock = [{ref,label,arrival,half,done}]
  for(const s of stock) out.push({k:'egypt_stock',line:'ek'+s.ref,label:'Shipment '+s.label+' arrived '+d(s.arrival),due:cairoEnd(s.arrival,STOCK_DAYS),done:s.done??null,half:s.half??null});
  return out;
}

// ── the Hub's own list: deposits, payments, papers, rates, customer updates, boxes, checks ──
const LIVE={deposit_answer:'deposits',deposit_in:'payments',invoice_docs:'papers',rates:'rates',crm:'crm',orange:'boxes',egypt_instrument:'egypt_checks',egypt_receipt:'egypt_statement'};
const REPLACED=new Set(['pending_load','in_process','ship_day','wire_final','egypt_sales_review','egypt_treasury_review']);   // this file has its own rule for them
// items = the finished and late work of one person (work-quality-server.js). firstLook = when the Hub looked at the orders for the first time.
export function liveLines(items,{firstLook,orders,missed,no=[]}) {
  const out=[];
  for(const i of items||[]) {
    if(REPLACED.has(i.task) || no.includes(i.line)) continue;
    const k=LIVE[i.task]??'own_'+i.task, base={k,line:i.line,label:k==='crm' && /^\d{4}-/.test(i.label) ? 'Customer updates of '+said(i.label) : i.label,name:i.name};
    if(i.due==null) {                                                       // done or not done on its day
      for(const [date,score] of i.days) {
        if(k==='crm' && date>=UPDATES.from) continue;                       // from then on the updates are counted one by one: updateLine
        const at=momentOf(date,'17:00',NEW_YORK);
        if(score>0) out.push({...base,due:at,done:at});
        else out.push({...base,points:JOB.day,at,due:at,done:null,skip:true,day:date,...(missed.has(date) ? {only:'quality'} : {})});
      }
      continue;
    }
    let {due,done}=i;
    const order=i.line.includes('|o') ? orders?.get(i.line.split('|o')[1]) : null;
    if(k==='deposits' && order?.canadaDomestic) continue;                   // an order inside Canada is loaded without a deposit
    // The T&E number was still empty after shipping: its 24 hours began at the end of the shipping day, not when the Hub first looked.
    if(k==='boxes' && !order?.canadaDomestic && order?.te?.[0]?.value==='1' && order.shippedDay) due=Math.min(due,addHours(dayEnd(order.shippedDay),24));
    // Done already when the Hub looked for the first time: late, but nobody knows how late. The smallest minus.
    if(done!=null && firstLook && Math.abs(done-firstLook)<60000 && due<done) done=Math.max(due,START())+HOUR_MS;
    out.push({...base,due,done:done??null,start:i.start,url:i.link??(order ? '/?order='+order.id : undefined),...(k==='papers' ? {half:order?.invoiced??null} : {})});
  }
  return out;
}

// ── customer updates ──
// One update = words about one customer, written that day. Several entries about the same customer on one day are one update.
// What counts: a note on the customer, an e-mail or visit noted there, and what came out of a call, visit or meeting, written on the day it was.
// What does not: a plan for later, a changed phone number, a new customer without a word, and lines the Hub writes by itself.
// What was only planned does not count either, when the person says so in the form (crm-note-kind.js).
const AUTO=/^(\S+ pipeline stage changed:|(opened whatsapp chat|phone call)$)/i;
export const tells=text=>{ const t=ownWords(text).replace(/\s+/g,' ').trim(); return t.length>=UPDATES.words && t!==NOTE_OUT && !AUTO.test(t) && !isPlan(text); };
// writers = who wrote a note, from the record of changes: the note itself did not always say it.
// same = how many customers got the same words from this person that day. One notice to four customers can be honest: the owner sees it, nothing is taken off.
export function updatesOf({notes=[],contacts=[],remarks=[],events=[]},writers=new Map()) {
  const by=new Map(events.map(e=>[e.id,e])), out=[], seen=new Map(), alike=new Map();
  const all=[...notes.map(n=>({who:n.created_by??writers.get(n.id),customer:n.customer_id,stamp:n.created_at,text:n.note_text})),...contacts.map(c=>({who:c.contacted_by,customer:c.customer_id,stamp:c.created_at,text:c.notes})),
    ...remarks.filter(r=>by.has(r.event_id) && onDay(r.created_at,by.get(r.event_id).event_date)).map(r=>({who:r.author_id,customer:by.get(r.event_id).customer_id,stamp:r.created_at,text:r.note_text,date:by.get(r.event_id).event_date}))];
  for(const {text,stamp,...u} of all.sort((a,b)=>Date.parse(a.stamp)-Date.parse(b.stamp))) {
    const at=Date.parse(stamp), date=u.date??etDay(at), key=u.who+'|'+u.customer+'|'+date;
    if(!u.who || !u.customer || !tells(text)) continue;
    if(!seen.has(key)) { seen.set(key,{who:u.who,customer:u.customer,date,at}); out.push(seen.get(key)); }
    const plain=u.who+'|'+date+'|'+ownWords(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    if(!alike.has(plain)) alike.set(plain,new Set());
    alike.get(plain).add(seen.get(key));
  }
  for(const list of alike.values()) if(list.size>1) for(const u of list) u.same=Math.max(u.same||0,list.size);
  return out;
}
export const updateKey=(person,date)=>'crm5|'+person+'|'+date;
// A workday without a single update is also a job left undone. A missed day is not: it has its own minus.
export function updateLine(person,u) {
  const at=momentOf(u.date,'17:00',NEW_YORK), base={k:'crm',line:updateKey(person,u.date),label:'Customer updates of '+said(u.date),at,due:at,day:u.date,only:'ignored'};
  return u.list.length ? {...base,points:JOB.on,done:at} : {...base,points:JOB.day,done:null,skip:true};
}

// ── follow-ups, meetings, visits and calls ──
export const followLine=f=>({k:'followups',line:'fu'+f.id,label:'Follow-up'+(f.customer ? ' with '+f.customer : '')+', due '+said(f.due_date),...(f.customer ? {url:'/?crm='+f.customer_id} : {}),due:dayClose(f.due_date),done:f.completed_at ? Date.parse(f.completed_at) : null});

const typeOf=e=>{ const t=String(e.event_type||'').toLowerCase(); return /visit/.test(t) ? 'visit' : /call/.test(t) ? 'call' : /meeting/.test(t) ? 'meeting' : null; };
// Until this day the follow-up form saved everything as a call by itself, so its title decides whether it was a meeting. From then on the person has chosen.
export const TITLES_UNTIL='2027-01-01';
const MET=/\b(me+t+ings?|interview(s|ed)?|visit(s|ed|ing)?|me+t with)\b|اجتماع|إجتماع|مقابل[ةه]|زيار[ةه]|ميتي?نج/i;
// Something about a meeting is no meeting: arranging one, calling, writing or asking about one, following up on one. Only the words before it say so.
const ABOUT=/follow|\b(call|phon|contact|text|writ|e-?mail|send|sent|whats ?app|ask|remind|arrang|schedul|reschedul|set|book|plan|organi[sz]|confirm|agree|request|propos|prepar|appointment|unable|cannot|can.t)|\b(before|after|about|regarding|for|next|until|no)\W+(\S+\s+){0,3}$|ترتيب|تحديد|تنسيق|حجز|ت[أا]كيد|طلب|موعد|ميعاد|متابع|اتصال|مكالم|كلم|تحضير|بعد |قبل /i;
const OFF=/\b(postponed|cancell?ed|called off)\b|ت[أا]جيل|ت[أا]جل|[إا]لغاء|اتلغ/i;
// 'Follow-up: what there is to do (customer)': the words of the person alone, because a customer can have any name.
export function titleWords(title) {
  const text=String(title||'').trim(), own=text.replace(/^(\[[^\]]*\] *)?follow-up: */i,'');
  if(own===text || !own.endsWith(')')) return own;
  let open=0, i=own.length-1;
  for(;i>=0;i--) { if(own[i]===')') open++; else if(own[i]==='(' && !--open) break; }
  return i>0 ? own.slice(0,i).trim() : own;
}
export const saysMeeting=title=>{ const t=titleWords(title), at=t.search(MET); return at>=0 && !ABOUT.test(t.slice(0,at)) && !OFF.test(t); };
const byTitle=e=>['call','task'].includes(String(e.event_type||'').toLowerCase()) && etDay(Date.parse(e.created_at))<TITLES_UNTIL && saysMeeting(e.title);
const kindOf=e=>byTitle(e) ? 'meeting' : typeOf(e);
const owner=e=>e.assigned_to||e.created_by, off=e=>!!e.cancelled_at || /^cancell?ed$/i.test(e.status||'') || /^(cancell?ed|postponed|not_held)$/i.test(e.event_status||'');
// The calendar of one person: what they had to check in, and in which state. enteredOn = the day a moment falls on, in New York or in Cairo.
const onDay=(stamp,date)=>!!stamp && [etDay(Date.parse(stamp)),onClock(Date.parse(stamp),CAIRO).date].includes(date);
// Entered on its day = checked in that day, or marked as held or written about that day, always by the person the entry is for: when somebody else checks in,
// that is the time of the other one only. proof = who did what about an entry. noted, wrote = "entry|person":
//   noted = wrote a note about it on its day      wrote = wrote a real note about it, whenever      held = Map entry -> [[person, moment]] of "It took place"
// Added to the calendar after its day = 'new' with the customer and what came of it (in the entry or in an own note), without them 'bare': nobody can tell
// whether it took place, so it is missing.
// came = [{event_id,person,checked_at,ends_at}]: every person checks in for himself, and says there how long it is. ends_at = then, or when "I left" was pressed.
// The time of an entry (span): from its planned hour, without one from the check-in. How long: until "I left", else the length in the calendar, else what
// was said at the check-in, else countedMinutes. Whoever checked in at the entry of somebody else (guest) gets that time and nothing else: no plus and no
// minus, those belong to the person the entry is for. Whoever did not check in, while somebody else did, gets no time.
export const VISIT_BOX=Date.parse('2026-12-29T23:37:00Z');                  // until then the box at the check-in began with 60 minutes for every visit
export function calendarOf(events,person,proof={},came=[]) {
  const own=new Map(came.filter(c=>c.person===person).map(c=>[c.event_id,c])), here=e=>{ const c=own.get(e.id); return onDay(c?.checked_at,e.event_date) ? c : null; };
  const timeOf=(e,kind,entered)=>{
    const c=here(e), planned=startOf(e), at=Date.parse(c?.checked_at||entered), said=c?.ends_at ? Date.parse(c.ends_at)-at : 0, left=said%60000!==0, from=Number.isFinite(planned) ? planned : at;
    const old=kind==='visit' && said===HOUR_MS && at<VISIT_BOX;               // nobody typed that hour
    return {span:[from,from+(left ? said : cleanLength(e.length_min)*60000||(old ? 0 : said)||countedMinutes(e,kind)*60000)],...(said>0 ? {here:[at,at+said]} : {})};
  };
  // A repeating meeting also puts its call on the calendar: one entry, not two.
  const twin=e=>e.series_id && typeOf(e)==='call' && events.some(m=>m.event_date===e.event_date && typeOf(m)==='meeting' && m.series_id && owner(m)===owner(e));
  const list=events.filter(e=>kindOf(e) && owner(e)===person && !off(e) && !twin(e)).map(e=>{
    const day=e.event_date, kind=kindOf(e), made=etDay(Date.parse(e.created_at)), other=!here(e) && !!e.checked_in_at && !!e.checked_in_by && e.checked_in_by!==person, key=e.id+'|'+person;
    // Marked as held without a check-in: by whom stands in the record of changes. Where the record says nothing, it counts for the owner of the entry.
    const pressed=proof.held?.get(e.id)||[];
    const seen=!!here(e) || (onDay(e.checked_in_at,day) && !other) || (!!e.completed && (proof.noted?.has(key) || pressed.some(([who,at])=>who===person && onDay(at,day)) || (!e.checked_in_at && !pressed.length && onDay(e.updated_at,day))));
    const full=!!e.customer_id && ([e.description,e.meeting_notes].some(tells) || !!proof.wrote?.has(key));
    return {id:e.id,date:day,kind,title:String(e.title||'').trim().slice(0,60),repeats:!!e.series_id,...(byTitle(e) ? {named:typeOf(e)??'task'} : {}),time:e.event_time||'',made,written:Date.parse(e.created_at),seen,at:seen ? Date.parse(e.checked_in_at||e.updated_at) : null,span:null,...(seen && !other ? timeOf(e,kind,e.checked_in_at||e.updated_at) : {}),
      state:made>day ? (full ? 'new' : 'bare') : seen ? (made===day ? 'today' : 'on') : (e.checked_in_at && !other) || e.completed ? 'late' : 'never'};
  }).sort((a,b)=>a.date<b.date ? -1 : a.date>b.date ? 1 : 0);
  // One meeting that stands on the calendar twice, once as a follow-up, counts once: the best of the two.
  const best=e=>['on','today','late','new','bare','never'].indexOf(e.state);
  const twice=(e,o)=>e.time && e.time===o.time && e.date===o.date && e.kind!=='call' && o.kind!=='call' && (e.named || o.named);
  const guest=events.filter(e=>kindOf(e) && owner(e)!==person && !off(e) && !e.declined_by?.includes(person)).flatMap(e=>{
    const at=here(e)?.checked_at||(e.checked_in_by===person && onDay(e.checked_in_at,e.event_date) ? e.checked_in_at : null);
    return at ? [{id:e.id,date:e.event_date,kind:kindOf(e),title:String(e.title||'').trim().slice(0,60),guest:true,written:Date.parse(e.created_at),...timeOf(e,kindOf(e),at)}] : [];
  });
  return [...list.filter((e,i)=>!list.some((o,n)=>n!==i && twice(e,o) && (best(o)-best(e) || !!o.named-!!e.named || n-i)<0)),...guest];
}
// A planned meeting, visit or call as a job. Added to the calendar after its day: no line at all.
export function calendarLine(e,k,missed) {
  if(e.state==='new' || e.state==='bare' || (e.named==='task' && !e.seen)) return null;           // a task owes no check-in, so its title never costs anything
  const at=momentOf(e.date,'22:00',NEW_YORK), base={k,line:'ev'+e.id,label:e.kind[0].toUpperCase()+e.kind.slice(1)+' on '+said(e.date)+(e.title ? ' · '+e.title : '')+(e.state==='late' ? ', entered later' : ''),url:'/?meet='+e.id,at,due:at};
  if(e.state==='late') return {...base,points:VISIT.late,done:at+DAY};
  if(e.state==='never') return {...base,points:VISIT.never,done:null,skip:true,day:e.date,...(missed.has(e.date) ? {only:'quality'} : {})};
  return {...base,points:VISIT.on,done:at};
}
// The last day of the calendar month of a date, and its workdays, Monday to Saturday.
export const lastOf=date=>shift(shift(date.slice(0,8)+'28',7).slice(0,8)+'01',-1);
export const monthDays=date=>workdaysIn(date.slice(0,8)+'01',lastOf(date)).length;
// A week belongs to the month of its Saturday, also for what was never done. So a month begins with the Sunday before the Monday of its first Saturday.
export const firstDay=from=>{ let d=from.slice(0,8)+'01'; while(new Date(d+'T12:00:00Z').getUTCDay()!==6) d=shift(d,1); d=shift(d,-6); return d<qualityStart ? qualityStart : d<from ? d : from; };
export const workdaysIn=(from,to)=>{ const out=[]; for(let d=from;d<=to;d=shift(d,1)) if(!isSunday(d)) out.push(d); return out; };

import { canadaDomestic, DEADLINE_HOURS, hasTime, nyLocalToUtcMs, stageRank } from './order-lifecycle';

const sip = stageRank('shipping_in_process');
const hour = 3600000;
const clock = new Intl.DateTimeFormat('sv-SE', { timeZone:'America/New_York', hourCycle:'h23',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit' });

// The feed uses New York wall time. Do not grade an impossible calendar date,
// a spring-forward gap, or a fall-back hour with two possible timestamps.
export function localTime(value) {
  if(typeof value!=='string' || !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(:\d\d)?$/.test(value)) return null;
  const local=value.replace('T',' ')+(value.length===16?':00':'');
  const ms=nyLocalToUtcMs(local);
  if(!Number.isFinite(ms) || clock.format(ms)!==local || clock.format(ms+hour)===local || clock.format(ms-hour)===local) return null;
  return ms;
}

// Use the same verified feed snapshot as the alert check, including the current
// shipping requirement even when the order has since shipped or closed.
export function shippingObservations(all) {
  const feed=all.feed, observed=Date.parse(all.generated_at);
  if(!Number.isFinite(observed) || !Array.isArray(feed.status_history)) return [];
  const requirements=Array.isArray(feed.requirements)?feed.requirements:feed.stages;
  if(!Array.isArray(requirements)) return [];
  const schedules=new Map(), transitions=new Map();
  for(const row of requirements) {
    if(row.order_status!=='shipping_in_process') continue;
    const id=String(row.order_id);
    // Multiple inconsistent versions in a single snapshot cannot establish a due date.
    const prior=schedules.get(id);
    if(prior===null || (prior && (prior.load_date!==row.load_date || prior.load_time_known!==row.load_time_known))) schedules.set(id,null);
    else schedules.set(id,row);
  }
  for(const h of feed.status_history) {
    if(stageRank(h.changed_to)<sip || stageRank(h.previous_status)>=sip) continue;
    const id=String(h.order_id);
    const at=stageRank(h.previous_status)<0 ? null : localTime(h.created_at);
    const prev=transitions.get(id);
    if(at===null || at>observed || prev===null) transitions.set(id,null);
    else if(prev===undefined || at<prev) transitions.set(id,at);
  }
  const rows=[];
  for(const ev of all.orders) {
    const o=ev.order, id=String(o.id), rank=stageRank(o.status), s=schedules.get(id);
    if(!/^[1-9]\d*$/.test(id)) continue;
    const row={order_id:id,scheduled:null,due:null,reached:null,eligible:false};
    rows.push(row);
    // Explicit withdrawals invalidate a pending observation. No missing or
    // unconfirmed timestamp should be treated as an overdue assignment.
    if(!s || rank<0 || canadaDomestic(o) || Number(o.is_draft)===1 || /^\s*test\b/i.test(o.customer_name||'')) continue;
    const confirmed=s.load_time_known==null
      ? all.untracked?.includes('load_time_known') && hasTime(s.load_date)
      : Number(s.load_time_known)===1;
    if(!confirmed || (ev.deadline?.scheduled && s.load_date!==ev.deadline.scheduled)) continue;
    const scheduled=localTime(s.load_date);
    if(scheduled===null) continue;
    const due=scheduled-DEADLINE_HOURS*hour;
    const reached=transitions.get(id);
    if(rank>=sip) {
      // A same-stage save or an order's current status alone proves no transition.
      if(reached==null) continue;
      row.reached=new Date(reached).toISOString();
    } else {
      if(transitions.has(id) || !ev.deadline?.scheduled || ev.deadline.state==='no_schedule') continue;
      row.eligible=observed<due && !ev.deadline.short_notice &&
        (ev.deadline.state==='on_track' || ev.deadline.state==='due_soon');
    }
    row.scheduled=new Date(scheduled).toISOString();
    row.due=new Date(due).toISOString();
  }
  return rows;
}

export async function observeShippingDeadlines(db,all,environment=process.env.VERCEL_ENV) {
  if(environment!=='production' || all.cfg?.source!=='nextrade-live' ||
     !['nextradeindustries.com','www.nextradeindustries.com'].includes(all.cfg.host) ||
     all.feed?.ok!==true || all.feed.source!=='nextrade-live') return;
  const rows=shippingObservations(all);
  if(!rows.length) return;
  const query=db.rpc('work_shipping_observe_19',{p_observed:all.generated_at,p_rows:rows});
  const response=await query.abortSignal(AbortSignal.timeout(5000));
  if(response.error) throw Error('Deadline observation unavailable');
}

// What the Hub sees on each warehouse order every 15 minutes. Only a change is written down, never a full copy.
// Needed because the warehouse does not record when a load date, the deposit answer or a box was filled.
import { canadaDomestic, stageRank, hasTime } from './order-lifecycle';
import { localTime } from './work-shipping-deadline';

const preload=stageRank('preload'), inProcess=stageRank('shipping_in_process'), shipped=stageRank('shipped');
const paperwork=['customer_email_all_paper_work','final_doc_submitted_to_ff','pre_shipping_docs','ktc_report_sent','obelete_report_updated','obsolete_report','ktc_invoice_created'];
export const factNames=['stage','load','deposit','orange','left','sip','ship','shipday','ended','queue','te'];

// The first time the order crossed into this stage or a later one. A reopened order gives no answer.
function crossing(history,rank,now) {
  let found=null;
  for(const h of history) {
    const from=stageRank(h.previous_status), to=stageRank(h.changed_to);
    if(from>=rank && to>=0 && to<rank) return null;
    if(from<0 || from>=rank || to<rank) continue;
    const ms=localTime(h.created_at);
    if(ms===null || ms>now) return null;
    if(found===null || ms<found) found=ms;
  }
  return found;
}
function loadValue(row) {
  const raw=String(row?.load_date||'').replace('T',' ');
  if(!/^[1-9]\d{3}-\d\d-\d\d/.test(raw)) return '';
  const timed=hasTime(raw) && (row.load_time_known==null || Number(row.load_time_known)===1) && localTime(raw.slice(0,16))!==null;
  return raw.slice(0,timed ? 16 : 10);
}
function depositValue(row) {
  const answer=String(row?.deposit_received??'').trim().toLowerCase();
  if(answer==='na' || answer==='n/a') return 'na';
  if(answer==='no') return 'no';
  if(answer!=='yes') return '';
  return Number(String(row.deposit_amount??'').replace(/[$,\s]/g,''))>0 ? 'yes' : 'amount';
}
// How many orange boxes are open: what is left on the page after shipping, with the boxes after loading (the T&E number, the seal, the other
// boxes of a bonded load), without the paperwork, which has its own task, and without the end stage.
// 'x' = the Hub cannot see all of them, so the order is not graded on this.
export function orangeOpen(open) {   // the open boxes themselves, or null when the Hub cannot see all of them
  if(!open || (open.source==='hub' && !open.canada_domestic)) return null;
  const mine=i=>['preload','shipping_in_process','shipped','post_loading_documentation'].includes(i.stage) && !paperwork.includes(i.key);
  return open.unknown?.some(mine) ? null : open.items.filter(mine);
}
export function orangeValue(open) {
  const list=orangeOpen(open);
  return list ? String(list.length) : 'x';
}

// For the owner's own alerts (own-alerts.js): is the 7512 T&E number still open? The other boxes are counted by orangeValue. 'x' = the Hub cannot see it.
export function teOpen(open) {
  if(open?.canada_domestic) return [];
  if(!open || open.source==='hub') return null;
  const te=i=>i.key==='cbp_form_7501_number', list=open.items.filter(te);
  return !list.length && open.unknown?.some(te) ? null : list;
}
export function teValue(open) {
  const list=teOpen(open);
  return list ? (list.length ? '1' : '0') : 'x';
}
// Lines of this order in the Warehouse order queue. Only when the Warehouse sends the number: without it nothing is written down.
const queueLines=o=>Number.isInteger(o.queue_lines) && o.queue_lines>=0 ? {queue:String(o.queue_lines)} : {};

// v55.83-AKC — the same facts for one order on the screen: an alert about it says what is still missing (alert-point.js). null = the Hub cannot see it.
export function alertFacts(ev,rows) {
  const show=list=>list && list.map(i=>({label:i.label,section:i.section}));
  return {boxes:show(orangeOpen(ev.open_by_stage)),te:show(teOpen(ev.open_by_stage)),deposit:canadaDomestic(ev.order) ? 'na' : depositValue(rows?.preload),queue:queueLines(ev.order).queue===undefined ? null : ev.order.queue_lines};
}

export function orderFacts(all) {
  const now=Date.parse(all.generated_at), feed=all.feed, out=[];
  if(!Number.isFinite(now) || !Array.isArray(feed?.status_history) || !Array.isArray(feed.requirements)) return out;
  const history=new Map(), latest=new Map();
  for(const h of feed.status_history) {
    const id=String(h.order_id);
    if(!history.has(id)) history.set(id,[]);
    history.get(id).push(h);
  }
  for(const r of feed.requirements) {
    if(r.order_status!=='preload' && r.order_status!=='shipping_in_process') continue;
    const key=r.order_id+'/'+r.order_status, before=latest.get(key);
    const newer=!before || String(r.updated_at||'')>String(before.updated_at||'') || (String(r.updated_at||'')===String(before.updated_at||'') && Number(r.id)>Number(before.id));
    if(newer) latest.set(key,r);
  }
  for(const ev of all.orders||[]) {
    const o=ev.order, id=String(o.id), rank=stageRank(o.status);
    if(!/^[1-9]\d{0,15}$/.test(id) || Number(o.is_draft)===1 || /^\s*test\b/i.test(o.customer_name||'') || /^\s*IH/i.test(o.release_number||'')) continue;
    if(rank<0) {
      if(o.status==='cancelled') out.push({id,facts:{stage:'cancelled',ended:'1'}});
      continue;
    }
    const day=/^[1-9]\d{3}-\d\d-\d\d/.test(o.shipped_date||'') ? o.shipped_date.slice(0,10) : '';
    const canada=canadaDomestic(o);
    if(rank>=shipped && day<'2026-12-01' && !(canada && !day)) continue;
    const moves=history.get(id)||[], moment=(r,reached)=>{ const at=reached ? crossing(moves,r,now) : null; return at===null ? '' : new Date(at).toISOString(); };
    out.push({id,facts:{
      stage:o.status,load:canada ? '' : loadValue(latest.get(id+'/shipping_in_process')),deposit:canada ? 'na' : depositValue(latest.get(id+'/preload')),
      left:moment(preload,rank>=preload),sip:moment(inProcess,rank>=inProcess),ship:moment(shipped,rank>=shipped),
      shipday:rank>=shipped ? day : '',ended:'',orange:rank>=shipped ? orangeValue(ev.open_by_stage) : '',
      ...(rank>=shipped ? {te:teValue(ev.open_by_stage)} : {}),...queueLines(o)
    }});
  }
  return out;
}

export async function observeOrderFacts(db,all,environment=process.env.VERCEL_ENV) {
  if(environment!=='production' || all.cfg?.source!=='nextrade-live' || all.feed?.ok!==true || all.feed.source!=='nextrade-live' ||
    !['nextradeindustries.com','www.nextradeindustries.com'].includes(all.cfg.host)) return;
  const rows=orderFacts(all);
  if(!rows.length) return;
  const result=await db.rpc('observe_work_orders_32',{p_seen:all.generated_at,p_rows:rows}).abortSignal(AbortSignal.timeout(8000));
  if(result.error) throw Error('Order facts unavailable');
}

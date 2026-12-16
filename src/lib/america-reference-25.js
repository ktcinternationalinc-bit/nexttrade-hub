import { warehouseFeedConfig,feedIdentityProblem } from './warehouse-feed-config';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { excludedPreloadOrder, verifiedOrders } from './preload-warehouse-27';

export function referenceNumber(value,release) {
  const s=String(value??'').trim();
  const prefix=String(release??'').trim()+'-';
  const raw=prefix.length>1 && s.startsWith(prefix) ? s.slice(prefix.length) : s.replace(/^AMERICA[ #.-]*/i,'');
  return /^\d{1,12}$/.test(raw) && Number(raw)>0 ? Number(raw) : null;
}

// Report the invoice evidence without changing an order's approval, closure,
// customer, release association, or Wave payment/settlement state.
export function referenceBadges(orders,invoices,allOrders=orders) {
  const byId=new Map(),duplicates=new Map(),byNumber=new Map();
  for(const {order,reference_row} of allOrders) {
    const n=referenceNumber(reference_row?.america_reference,order.release_number);
    if(!n) continue;
    byId.set(order.id,n);
    duplicates.set(n,(duplicates.get(n)||0)+1);
  }
  for(const i of invoices) {
    if(i.wave_business_id!==US_WAVE_BUSINESS_ID || i.currency==='EGP' || i.record_status!=='active' ||
       !/^AMERICA/i.test(String(i.invoice_number||'').trim())) continue;
    const n=referenceNumber(i.invoice_number,null);
    if(!n) continue;
    const hits=byNumber.get(n)||[];
    hits.push(i);
    byNumber.set(n,hits);
  }
  for(const ev of orders) {
    const n=byId.get(ev.order.id);
    if(!n) continue;
    const hits=byNumber.get(n)||[];
    const hit=hits.length===1 ? hits[0] : null;
    const waveImport=hit?.source==='wave_import' && !!String(hit.wave_invoice_id||'').trim();
    const key=String(hit?.release_number||'').trim() || (waveImport ? String(hit.po_so_number||'').trim() : '');
    const same=key===String(ev.order.release_number||'').trim();
    ev.america_match={number:n,invoice:'AMERICA '+n,
      state:duplicates.get(n)>1 || hits.length>1 ? 'duplicate' : !hits.length ? 'missing' :
        same && String(ev.order.release_number||'').trim() ? 'matched' : 'review'};
  }
}

function resultFromData(data) {
  if (data.conflict) return {ok:false,error:data.conflict,status:409};
  if (data.empty) return {ok:true,reference:null};
  if (!data.invoice_number || !data.warehouse_reference || !data.release_number) throw Error('Reference unavailable');
  return {ok:true,reference:{invoice_number:data.invoice_number,warehouse_reference:data.warehouse_reference,release_number:data.release_number}};
}

export async function lookupAmericaReference(db,release,invoiceId,env=process.env,fetchImpl=fetch) {
  const config=warehouseFeedConfig(env);
  if(config.error || env.VERCEL_ENV!=='production' || config.source!=='nextrade-live') return {ok:true,reference:null};
  const lookup=async()=>{
    const res=await db.rpc('invoice_reference_lookup_25',{p_release:release,p_invoice:invoiceId});
    if(res.error || !res.data) throw Error('Could not check America number');
    return res.data;
  };
  const stored=await lookup();
  if(stored.conflict || (!stored.empty && Date.parse(stored.observed_at)>Date.now()-16*60000)) return resultFromData(stored);
  // The order can have entered Preload just seconds ago. Read through the normal
  // Warehouse feed rather than making the invoice writer wait for the next sync.
  const observed=new Date().toISOString();
  const reply=await fetchImpl(config.url+'?shipped_since=2024-01-01',{headers:{'X-Hub-Feed-Token':config.token,Accept:'application/json'},
    cache:'no-store',redirect:'error',signal:AbortSignal.timeout(11000)});
  if(!reply.ok) throw Error('Warehouse unavailable');
  const body=await reply.json();
  if(body.ok!==true || feedIdentityProblem(body,config) || !Array.isArray(body.orders) ||
      !Array.isArray(body.requirements)) throw Error('Missing Warehouse reference information');
  const matches=body.orders.filter(o=>String(o.release_number||'').trim()===release && o.status!=='cancelled');
  const conflict={ok:false,status:409,error:'Warehouse reports conflicting America references. Check the order before invoicing.'};
  if(matches.length>1) return conflict;
  const order=matches[0];
  if(!order) return stored.empty ? {ok:true,reference:null} : conflict;
  if(!/^[1-9]\d*$/.test(String(order.id)) || Number(order.is_draft)===1 || /^\s*test\b/i.test(order.customer_name||'')) return {ok:true,reference:null};
  const refs=body.requirements.filter(r=>String(r.order_id)===String(order.id) && r.order_status==='shipping_in_process');
  if(refs.length>1) return conflict;
  const ref=String(refs[0]?.america_reference??'').trim();
  if(Number(ref)>=1884 && excludedPreloadOrder(order)) return {ok:true,reference:null};
  if(!referenceNumber(ref,release)) return stored.empty ? {ok:true,reference:null} : conflict;
  const updated=await db.rpc('refresh_america_ref_25',{p_id:order.id,p_release:release,p_stage:order.status,p_ref:ref,p_seen:observed});
  if(updated.error) throw Error('Update failed');
  if(Number(ref)>=1884 && order.customer_name) {
    const current=verifiedOrders(body,config).find(o=>o.order_id===Number(order.id));
    if(!current) return conflict;
    const saved=await db.rpc('observe_preload_customers_27',{p_orders:[current]});
    if(saved.error) throw Error('Invoice draft unavailable');
  }
  const found=await lookup();
  if(!found.conflict && found.warehouse_reference!==ref) return conflict;
  return resultFromData(found);
}

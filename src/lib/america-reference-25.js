import { warehouseFeedConfig,feedIdentityProblem } from './warehouse-feed-config';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { excludedPreloadOrder, verifiedOrders } from './preload-warehouse-27';
import { canadaDomestic, stageRank } from './order-lifecycle';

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

// v55.83-AKI (Max 26 Dec 2026): "put the order number as the invoice number for Canadian orders ... if they don't have an American number.
// If they have an American number, then leave it. If it's only ticked as a Canadian order." The tick is the Warehouse's own "Canada domestic"
// switch on the order. used = an invoice this order already has, so nobody makes a second one without seeing the first. It is found by its
// release, in a list of releases, or in the P.O. of an invoice that came from Wave.
async function orderNumber(db,release,invoiceId) {
  const found=await db.from('accounting_invoices').select('id,invoice_number,release_number,po_so_number').eq('wave_business_id',US_WAVE_BUSINESS_ID)
    .eq('record_status','active').or('release_number.ilike.%'+release+'%,po_so_number.ilike.%'+release+'%,invoice_number.eq.'+release).limit(200);
  if(found.error) throw Error('Could not check the invoices of this order');
  const number=i=>String(i.invoice_number||'').trim(), whole=RegExp('(^|\\D)'+release+'(\\D|$)'); // 1001-900 is not 1001-9001
  const others=(found.data||[]).filter(i=>i.id!==invoiceId && (number(i)===release || whole.test(i.release_number||'') || whole.test(i.po_so_number||'')))
    .map(i=>number(i) || 'without a number');
  return {release_number:release,invoice_number:release,used:others.find(n=>n===release) || others[0] || null};
}

// The Warehouse gives the number by itself at Pre-Load Ready, or when Shipping In Process is saved. An order shipped in one step from New Scan
// Out passes neither, so its number never comes. v55.83-ALB (Max 26 Dec 2026): "if they're ticked for Canada, then you can use the release number
// as the America reference number ... only for the Canada ticked numbers." Not ticked: no order number, only any invoice the order already has.
async function withoutNumber(db,order,release,invoiceId) {
  if(canadaDomestic(order)) return {ok:true,reference:null,canada:await orderNumber(db,release,invoiceId)};
  const stage=String(order.status||'').trim() || 'pending';
  const answer={ok:true,reference:null,no_number:true,stage};
  if(/^1001-/.test(release) && stageRank(stage)>=stageRank('shipped')) answer.used=(await orderNumber(db,release,invoiceId)).used;
  return answer;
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
  if(!referenceNumber(ref,release)) {
    if(!stored.empty) return conflict;
    return withoutNumber(db,order,release,invoiceId);
  }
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

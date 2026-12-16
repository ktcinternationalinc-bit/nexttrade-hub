import { excludedPreloadOrder, verifiedOrders } from './preload-warehouse-27';

function allowed(cfg,feed,environment) {
  return environment==='production' && cfg?.source==='nextrade-live' &&
    ['nextradeindustries.com','www.nextradeindustries.com'].includes(cfg.host) &&
    feed?.ok===true && feed.source===cfg.source && Array.isArray(feed.requirements) && Array.isArray(feed.status_history);
}

export async function readDeliveryProof(db,cfg,feed,environment=process.env.VERCEL_ENV) {
  const map=new Map();
  if (!allowed(cfg,feed,environment)) return map;
  try {
    for(let start=0;start<50000;start+=500) {
      const res=await db.from('work_delivery_24').select('order_id,shipped_at,first_yes,last_open')
        .not('shipped_at','is',null).eq('invalidated',false).order('order_id').range(start,start+499)
        .abortSignal(AbortSignal.timeout(4000));
      if (res.error || !Array.isArray(res.data)) return new Map();
      for (const row of res.data) map.set(String(row.order_id),row);
      if (res.data.length<500) return map;
    }
  } catch { /* Never prevent access to Orders if an observation is unavailable. */ }
  return new Map();
}

export async function observeOrderTiming(db,all,environment=process.env.VERCEL_ENV) {
  if (!allowed(all.cfg,all.feed,environment) || !all.orders?.length) return;
  const rows=[];
  for (const ev of all.orders) {
    const id=String(ev.order.id);
    if (!/^[1-9]\d{0,15}$/.test(id)) continue;
    const d=ev.client_docs,s=ev.ship_day,r=ev.reference_row;
    rows.push({id,ship_at:ev.ship_at||null,load_day:s?.date||null,ship:s?.state||null,
      docs:d?.state||null,val:d?.value||null,due:d?.due_at||null,marked:d?.proven_by||d?.marked_at||null,
      release:ev.order.release_number||null,stage:Number(r?.america_reference)>=1884 && excludedPreloadOrder(ev.order) ? 'ineligible' : ev.order.status||null,
      ref:String(r?.america_reference??'').trim()||null,stamp:r?.updated_at||null});
  }
  if (!rows.length) return;
  const result=await db.rpc('observe_work_delivery_24',{p_seen:all.generated_at,p_rows:rows})
    .abortSignal(AbortSignal.timeout(10000));
  if(result.error) throw Error('Delivery timing observation failed');
  // Newly created orders may not have reached the P&L mirror yet. Retry on
  // the next authenticated observation without holding up deadline checks.
  if(rows.some(row=>Number(row.ref)>=1884) && Array.isArray(all.feed.orders)) {
    try {
      const orders=verifiedOrders(all.feed,all.cfg);
      if(orders.length) {
        const saved=await db.rpc('observe_preload_customers_27',{p_orders:orders}).abortSignal(AbortSignal.timeout(7000));
        if(saved.error) throw Error();
      }
    } catch { console.warn('Preload invoice observation unavailable. Retry at the next refresh.'); }
  }
}

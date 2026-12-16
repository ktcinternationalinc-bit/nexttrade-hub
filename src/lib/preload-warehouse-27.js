// Server only. Re-read the authenticated Warehouse snapshot on confirmation.
// A browser-supplied order, number or customer name is never evidence of a match.
import { warehouseFeedConfig, feedIdentityProblem } from './warehouse-feed-config';

const stages = new Set(['preload', 'shipping_in_process', 'shipped', 'post_loading_documentation', 'end_stage', 'closed']);
const unavailable = 'Could not verify the live Warehouse orders. Please try again.';
const text = v => typeof v === 'string' ? v.trim() : '';
const positiveId = v => (typeof v === 'string' || typeof v === 'number') &&
  /^[1-9]\d*$/.test(String(v)) && Number.isSafeInteger(Number(v));
const unmarked = v => v == null || v === false || v === 0 ||
  (typeof v === 'string' && /^(?:0|no|false)?$/i.test(v.trim()));
const row = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export function excludedPreloadOrder(order) {
  return !unmarked(order?.is_draft) || !unmarked(order?.in_house_order) ||
    /^IH-/i.test(text(order?.release_number)) || /^test\b/i.test(text(order?.customer_name));
}

export function eligiblePreloadOrder(order) {
  return row(order) && positiveId(order.id) && stages.has(order.status) &&
    !excludedPreloadOrder(order) &&
    /^\d{3,4}-\d{2,5}$/.test(text(order.release_number)) &&
    !!text(order.customer_name);
}

// Normalize only for collision detection. Never rewrite a release. Older rows
// can include the release prefix, including a typo, or an AMERICA prefix.
const normalize = v => String(v ?? '').trim().replace(/\s*[-‐‑–—]\s*/g, '-');
function collisionNumber(value) {
  const raw = normalize(value);
  const match = raw.match(/^(?:AMERICA[\s#.:/-]*)?(\d+)$/i) ||
    raw.match(/^\d{3,5}[-/ ]\d{2,7}(?:[-/ ]\d{1,7})*[-/ ](\d{4})$/);
  return match ? Number(match[1]) : null;
}

export function verifiedOrders(body, cfg) {
  if (body?.ok !== true || feedIdentityProblem(body, cfg) ||
      !Array.isArray(body.orders) || !Array.isArray(body.requirements) ||
      (body.obsolete_orders !== undefined && !Array.isArray(body.obsolete_orders))) {
    throw Error(unavailable);
  }
  const ids = new Map(), releases = new Map(), obsolete = new Map(), shipping = new Map(), numbers = new Map();
  const count = (map, key) => map.set(key, (map.get(key) || 0) + 1);
  for (const o of body.orders) {
    if (!row(o) || !positiveId(o.id)) throw Error(unavailable);
    count(ids, Number(o.id));
    count(releases, normalize(o.release_number));
  }
  // A linked Obsolete section is part of the same load only for the same customer.
  for (const o of body.obsolete_orders || []) {
    if (!row(o)) throw Error(unavailable);
    const key = normalize(o.release_number);
    obsolete.set(key, obsolete.has(key) ? null : o);
  }
  for (const r of body.requirements) {
    if (!row(r) || !positiveId(r.order_id)) throw Error(unavailable);
    // Legacy notes may lack a stage. Still check any number they carry for
    // collisions, but only shipping_in_process can supply a draft reference.
    const n = collisionNumber(r.america_reference);
    if (n) count(numbers, n);
    if (r.order_status !== 'shipping_in_process') continue;
    const id = Number(r.order_id);
    shipping.set(id, shipping.has(id) ? null : r.america_reference);
  }
  const result = [];
  for (const o of body.orders) {
    if (!eligiblePreloadOrder(o)) continue;
    const id = Number(o.id), release = text(o.release_number), ref = shipping.get(id);
    if (ids.get(id) !== 1 || releases.get(release) !== 1) continue;
    const fragment = obsolete.get(release);
    if (fragment === null || (positiveId(fragment?.customer_id) && positiveId(o.customer_id) &&
        Number(fragment.customer_id) !== Number(o.customer_id))) continue;
    // Only bare numeric references from the new allocator qualify for drafts.
    if (!positiveId(ref) || String(ref).length > 12 || Number(ref) < 1884 ||
        numbers.get(Number(ref)) !== 1) continue;
    result.push({ order_id: id, release, stage: o.status, america_reference: String(ref),
      customer_name: text(o.customer_name) });
  }
  return result;
}

export async function readPreloadOrders(env = process.env, fetchImpl = fetch) {
  try {
    const cfg = warehouseFeedConfig(env);
    if (cfg.error || env.VERCEL_ENV !== 'production' || cfg.source !== 'nextrade-live') throw Error(unavailable);
    const res = await fetchImpl(cfg.url + '?shipped_since=2024-01-01', {
      headers: { 'X-Hub-Feed-Token': cfg.token, Accept: 'application/json' },
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000)
    });
    if (!res.ok || res.redirected) throw Error(unavailable);
    return verifiedOrders(await res.json(), cfg);
  } catch {
    throw Error(unavailable);
  }
}

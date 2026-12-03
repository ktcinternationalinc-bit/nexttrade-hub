import { normaliseAnswer, receiptsFeedConfig, receiptsUrl } from './weight-check-feed-server';
import { inboundPounds, inboundReceiptBasis } from './profitability-inbound-evidence';
import { dateOnly } from './warehouse-shipping';
import { validSelectionDate } from './profitability-report-selections-server';

const MAX_ORDERS = 100;
const MAX_LINKS = 20000;
const MAX_BYTES = 32000000;
const shipped = new Set(['shipped', 'post_loading_documentation', 'end_stage', 'closed']);
const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
const flag = value => value === true || value === 1 || value === '1' ? true : value === false || value === 0 || value === '0' ? false : null;
const identity = value => /^[1-9]\d*$/.test(text(value)) && Number.isSafeInteger(Number(value)) ? String(Number(value)) : null;
const count = value => /^\d+$/.test(text(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
const scanKey = (receiptId, scanId) => JSON.stringify([receiptId, scanId]);
const failure = error => ({ ok: false, complete: false, error });

// Match the shipping cache's warehouse-local calendar date, without converting
// it to UTC. Keep the original timestamps in the untouched receipt evidence.
function shippingDate(value) {
  const raw = text(value), date = dateOnly(raw);
  return /^\d{4}-\d{2}-\d{2}(?:[ T](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/.test(raw)
    && validSelectionDate(date) ? date : null;
}

export function inboundOrderIds(values) {
  if (!Array.isArray(values) || !values.length || values.length > MAX_ORDERS) throw new Error('Choose between 1 and 100 warehouse orders.');
  const ids = values.map(identity);
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw new Error('Warehouse order identities are invalid or repeated.');
  return ids;
}

// An order manifest establishes membership; a receipt still supplies the whole
// original scan-in basis. Cached receipt counts and customer invoice weights do not.
// These freshness defaults apply to live reads. Saved-proof reuse needs its own
// explicit caller policy; generated_at is never silently refreshed here.
export function normaliseInboundOrderAnswer(answer, config, requestedIds,
  { now = Date.now(), maxAgeMs = 5 * 60 * 1000, maxFutureMs = 60 * 1000 } = {}) {
  let asked;
  try { asked = inboundOrderIds(requestedIds); } catch (error) { return failure(error.message); }
  if (answer?.mode !== 'order_ids' || !Array.isArray(answer.order_manifests)) {
    return { ...failure('The warehouse does not supply complete order membership yet. Existing estimates are unchanged.'), not_supported: true };
  }
  const normalized = normaliseAnswer(answer, config, 'order_ids', asked);
  if (!normalized.ok) return failure(normalized.error);
  if (![now, maxAgeMs, maxFutureMs].every(Number.isFinite) || maxAgeMs < 0 || maxFutureMs < 0) return failure('Warehouse evidence freshness policy is invalid.');
  const generatedAt = typeof answer.generated_at === 'string' ? Date.parse(answer.generated_at) : NaN;
  if (!Number.isFinite(generatedAt)) return failure('Warehouse evidence has no valid snapshot time.');
  if (now - generatedAt > maxAgeMs) return failure('Warehouse evidence is stale. Existing estimates are unchanged.');
  if (generatedAt - now > maxFutureMs) return failure('Warehouse evidence snapshot time is too far in the future. Existing estimates are unchanged.');
  const rawById = new Map();
  for (const row of answer.order_manifests) {
    const id = identity(row?.order_id);
    if (!id || !asked.includes(id) || rawById.has(id) || row.section !== 'main'
      || !['present', 'not_found'].includes(row.state) || !Array.isArray(row.links)
      || !Number.isSafeInteger(row.link_count) || row.link_count < 0 || row.links.length > MAX_LINKS) {
      return failure('Warehouse order membership is conflicting or malformed. No order cost was accepted.');
    }
    rawById.set(id, row);
  }
  if (rawById.size !== asked.length) return failure('The warehouse omitted requested order membership. No partial order list was accepted.');
  if (answer.order_manifests.reduce((n, row) => n + row.links.length, 0) > MAX_LINKS) return failure('Warehouse order membership exceeds the read limit.');

  const manifestScans = new Map(asked.map(id => [id, new Set()])), receiptOrders = new Map();
  for (const [orderId, raw] of rawById) for (const link of raw.links) {
    const receiptId = identity(link?.receipt_id), scanId = identity(link?.scan_in_id);
    manifestScans.get(orderId).add(scanKey(receiptId, scanId));
    if (!receiptId) continue;
    if (!receiptOrders.has(receiptId)) receiptOrders.set(receiptId, new Set());
    receiptOrders.get(receiptId).add(orderId);
  }
  for (const receipt of answer.receipts) {
    const id = identity(receipt?.id);
    if (!id) return failure('Warehouse receipt identity is invalid.');
    if (!receiptOrders.has(id)) return failure('Warehouse returned an unrelated receipt. No order cost was accepted.');
  }

  const receiptScans = new Map(asked.map(id => [id, new Set()])), membershipFlags = new Map(asked.map(id => [id, new Set()]));
  // The shared receipt allowlist omits out_ambiguous. Read its order_id candidates
  // here, without returning raw candidates or their potentially private metadata.
  for (const log of answer.logs) {
    const receiptId = identity(log?.scan_in_inventory_id), scanId = identity(log?.id);
    if (!receiptOrders.has(receiptId)) return failure('Warehouse returned unrelated or orphan receipt logs. No order cost was accepted.');
    const directId = identity(log?.out_order_id), outCount = count(log?.out_count);
    const ambiguous = log?.out_ambiguous;
    if (ambiguous != null && ambiguous !== false && ambiguous !== 0 && ambiguous !== '0' && !Array.isArray(ambiguous)) {
      return failure('Warehouse ambiguous order membership is malformed. No order cost was accepted.');
    }
    const candidates = list(ambiguous).map(candidate => identity(candidate?.order_id));
    if (candidates.some(id => !id)) return failure('Warehouse ambiguous order membership is malformed. No order cost was accepted.');
    const possible = new Set([directId, ...candidates].filter(Boolean));
    for (const orderId of possible) {
      if (!receiptScans.has(orderId)) continue;
      receiptScans.get(orderId).add(scanKey(receiptId, scanId));
      if (outCount !== 1 || candidates.length) membershipFlags.get(orderId).add('order_membership_ambiguous');
    }
    // Without a complete attribution list, an unlisted pallet might belong to
    // any order drawing from this receipt. It cannot be treated as other stock.
    const unknown = outCount === null || (outCount === 0 && (possible.size || flag(log?.is_scan_out) !== false))
      || (outCount === 1 && !directId) || (outCount > 1 && candidates.length !== outCount)
      || (candidates.length && (candidates.length !== outCount || (directId && !candidates.includes(directId))));
    if (unknown) for (const orderId of receiptOrders.get(receiptId)) membershipFlags.get(orderId).add('order_membership_ambiguous');
  }
  for (const orderId of asked) {
    const expected = manifestScans.get(orderId), actual = receiptScans.get(orderId);
    if (expected.size !== actual.size || [...expected].some(key => !actual.has(key))) membershipFlags.get(orderId).add('order_membership_mismatch');
  }

  const receipts = new Map(), duplicateReceipts = new Set(), scanCopies = new Map(), readyReceipts = new Set();
  for (const receipt of normalized.receipts) {
    const id = identity(receipt.id);
    if (!id) return failure('Warehouse receipt identity is invalid.');
    if (receipts.has(id)) duplicateReceipts.add(id);
    receipts.set(id, receipt);
    try { inboundReceiptBasis(receipt); readyReceipts.add(id); } catch { /* Retain incomplete evidence for review only. */ }
    for (const log of list(receipt.logs)) {
      const logId = identity(log.id);
      if (!logId) continue;
      if (!scanCopies.has(logId)) scanCopies.set(logId, []);
      scanCopies.get(logId).push({ receiptId: id, log });
    }
  }
  const scanOwners = new Map(), linkOwners = new Map();
  for (const [orderId, raw] of rawById) for (const link of raw.links) {
    for (const [value, owners] of [[identity(link?.scan_in_id), scanOwners], [identity(link?.link_id), linkOwners]]) {
      if (!value) continue;
      if (!owners.has(value)) owners.set(value, []);
      owners.get(value).push(orderId);
    }
  }
  const orders = asked.map(orderId => {
    const raw = rawById.get(orderId), flags = [...membershipFlags.get(orderId)], links = [];
    const push = code => flags.push(code);
    if (raw.state !== 'present') push('order_not_found');
    if (raw.read_complete !== true || raw.link_count !== raw.links.length) push('order_membership_incomplete');
    if (answer.truncated !== false || normalized.complete !== true) push('warehouse_response_incomplete');
    if (!raw.links.length) push('order_has_no_pallets');
    if (raw.state === 'not_found' && (raw.links.length || raw.link_count)) push('missing_order_has_links');
    const isDraft = flag(raw.is_draft), inHouse = flag(raw.in_house_order);
    if (isDraft !== false) push('draft_or_unknown_order');
    if (inHouse !== false) push('in_house_or_unknown_order');
    const status = text(raw.status).toLowerCase(), release = text(raw.release_number), shipDate = shippingDate(raw.shipped_date);
    if (!release) push('missing_release_label');
    if (!shipped.has(status) || !shipDate) push('order_not_shipped');
    let poundsUnits = 0n;
    for (const rawLink of raw.links) {
      const linkId = identity(rawLink?.link_id), scanId = identity(rawLink?.scan_in_id), receiptId = identity(rawLink?.receipt_id);
      const receipt = receipts.get(receiptId), copies = scanCopies.get(scanId) || [];
      const log = copies.length === 1 && copies[0].receiptId === receiptId ? copies[0].log : null;
      const weight = inboundPounds(log?.weight);
      if (!linkId || !scanId || !receiptId) push('orphan_pallet_membership');
      if (linkId && linkOwners.get(linkId)?.length !== 1) push('repeated_membership_link');
      if (scanId && scanOwners.get(scanId)?.length !== 1) push('multiple_order_memberships');
      if (!receipt || duplicateReceipts.has(receiptId)) push('receipt_missing_or_conflicting');
      if (copies.length !== 1 || !log) push('scan_missing_or_conflicting');
      if (receipt && !readyReceipts.has(receiptId)) push('receipt_basis_not_ready');
      if (weight === null) push('scan_weight_not_ready');
      else poundsUnits += BigInt(Math.round(weight * 1000000));
      if (log && (Number(log.out_count) !== 1 || identity(log.out_order_id) !== orderId || flag(log.is_scan_out) !== true
        || flag(log.out_draft) !== false || flag(log.out_in_house) !== false || text(log.out_release_number) !== release
        || text(log.out_status).toLowerCase() !== status || shippingDate(log.out_shipped_date) !== shipDate)) push('outbound_link_conflict');
      links.push({ link_id: linkId, scan_in_id: scanId, receipt_id: receiptId, scan_in_weight_lb: weight });
    }
    if (poundsUnits > BigInt(Number.MAX_SAFE_INTEGER)) push('order_weight_out_of_range');
    const reasons = [...new Set(flags)].sort();
    return { source: config.source, section: 'main', order_id: orderId, state: raw.state,
      release_number: release || null, status: status || null, shipped_date: shipDate || null,
      is_draft: isDraft, in_house_order: inHouse, updated_at: text(raw.updated_at) || null,
      link_count: raw.link_count, links: links.sort((a, b) => String(a.link_id).localeCompare(String(b.link_id))),
      read_complete: raw.read_complete === true && raw.link_count === raw.links.length && answer.truncated === false && membershipFlags.get(orderId).size === 0,
      usable_for_costing: reasons.length === 0, flags: reasons,
      source_scanned_weight_lb: reasons.length ? null : Number(poundsUnits) / 1000000 };
  });
  return { ok: true, source: config.source, generated_at: answer.generated_at,
    orders, receipts: normalized.receipts, complete: orders.every(order => order.usable_for_costing),
    receipt_population: 'requested_order_receipts', warehouse_read: true };
}

async function boundedJson(response) {
  if (Number(response.headers.get('content-length')) > MAX_BYTES || !response.body) throw new Error('Warehouse answer is too large or missing.');
  const reader = response.body.getReader(), chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) { await reader.cancel(); throw new Error('Warehouse answer exceeds the read limit.'); }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function fetchInboundOrderReceipts(env, requestedIds, fetchImpl = fetch) {
  let ids;
  try { ids = inboundOrderIds(requestedIds); } catch (error) { return failure(error.message); }
  const config = receiptsFeedConfig(env);
  if (config.error) return failure(config.error);
  const url = new URL(receiptsUrl(config.url));
  url.searchParams.set('order_ids', ids.join(','));
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 40000);
  try {
    const response = await fetchImpl(url.toString(), { method: 'GET', cache: 'no-store', redirect: 'error', signal: controller.signal,
      headers: { 'X-Hub-Feed-Token': config.token, Accept: 'application/json' } });
    if (!response.ok) return failure('Warehouse order membership could not be read (HTTP ' + response.status + '). Existing estimates are unchanged.');
    const answer = await boundedJson(response);
    return normaliseInboundOrderAnswer(answer, config, ids, { now: Date.now() });
  } catch {
    return failure(controller.signal.aborted ? 'Warehouse order membership timed out. Existing estimates are unchanged.'
      : 'Warehouse order membership could not be verified. Existing estimates are unchanged.');
  } finally { clearTimeout(timer); }
}

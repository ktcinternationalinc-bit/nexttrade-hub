import { fetchInboundOrderReceipts, inboundOrderIds, normaliseInboundOrderAnswer } from './profitability-inbound-order-feed';
import { latestVersions, receiptHash, storeAnswer } from './weight-check-server';
import { inboundMappingError } from './profitability-inbound-mappings-server';
import { canonical } from './weight-check';
import { validSelectionDate } from './profitability-report-selections-server';
import { isWarehouseTestRow } from './warehouse-shipping';

const SOURCES = new Set(['nextrade-live', 'nextrade-staging']);
const list = value => Array.isArray(value) ? value : [];
const key = (source, id) => source + '|' + id;
const MAX_ROWS = 20000;
const MAX_REFRESH_ORDERS = 5;
const shipped = new Set(['shipped', 'post_loading_documentation', 'end_stage', 'closed']);
const text = value => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

async function all(build, label, budget = { used: 0 }) {
  const rows = [];
  for (let offset = 0; ; ) {
    // One extra row proves overflow, even when an earlier batch used the cap.
    const size = Math.min(250, MAX_ROWS - budget.used + 1);
    let result;
    try { result = await build().range(offset, offset + size - 1); } catch { /* Use a safe, fixed error below. */ }
    if (result?.error || !Array.isArray(result?.data)) throw inboundMappingError(label + ' could not be read. No partial evidence was used.', 503);
    budget.used += result.data.length;
    if (budget.used > MAX_ROWS) throw inboundMappingError(label + ' exceeded the read limit. Narrow the period.', 413);
    rows.push(...result.data);
    if (result.data.length < size) return rows;
    offset += size;
  }
}

// Returns resolved as-of proofs, not current shipping eligibility. Callers must
// authorize IDs first and reconcile current shipping rows before replacing costs.
// Supplied receiptVersions must be a complete authorized current-version read.
export async function loadStoredInboundOrderProofs(db, { source, orderIds, receiptVersions }) {
  if (!SOURCES.has(source) || !Array.isArray(orderIds) || orderIds.length > MAX_ROWS) {
    throw inboundMappingError('Order evidence scope is invalid.', 503);
  }
  const ids = [];
  try {
    for (let offset = 0; offset < orderIds.length; offset += 100) ids.push(...inboundOrderIds(orderIds.slice(offset, offset + 100)));
  } catch { throw inboundMappingError('Order evidence scope is invalid.', 503); }
  if (new Set(ids).size !== ids.length) throw inboundMappingError('Order evidence identities repeat.', 503);
  const reads = [], versions = [], seen = new Map(), readBudget = { used: 0 }, versionBudget = { used: 0 };
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    reads.push(...await all(() => db.from('pnl_inbound_order_reads').select('*').eq('source', source)
      .overlaps('requested_order_ids', batch).order('id', { ascending: false }), 'Order evidence', readBudget));
  }
  const receiptIds = [...new Set(reads.flatMap(row => list(row.receipt_versions).map(ref => String(ref.receipt_id))))];
  if (receiptIds.length > MAX_ROWS) throw inboundMappingError('Receipt versions exceeded the read limit. Narrow the period.', 413);
  if (receiptVersions !== undefined) {
    if (!Array.isArray(receiptVersions)) throw inboundMappingError('Receipt versions could not be read.', 503);
    if (receiptVersions.length > MAX_ROWS) throw inboundMappingError('Receipt versions exceeded the read limit. Narrow the period.', 413);
    versions.push(...receiptVersions);
  } else {
    for (let offset = 0; offset < receiptIds.length; offset += 100) {
      versions.push(...await all(() => db.from('wc_receipt_versions').select('source,receipt_id,version_no,content_hash,state,data')
        .eq('source', source).in('receipt_id', receiptIds.slice(offset, offset + 100)).order('receipt_id').order('version_no', { ascending: false }), 'Receipt versions', versionBudget));
    }
  }
  for (const row of reads) {
    const before = seen.get(String(row.id));
    if (before && canonical(before) !== canonical(row)) throw inboundMappingError('Stored order reads conflict.', 503);
    seen.set(String(row.id), row);
  }
  const proofs = [], uniqueReads = [...seen.values()];
  for (let offset = 0; offset < ids.length; offset += 100) {
    proofs.push(...resolveInboundOrderEvidence({ reads: uniqueReads, receiptVersions: versions, source, orderIds: ids.slice(offset, offset + 100) }));
  }
  return proofs;
}

export async function listInboundOrderEvidence(db, body, { source, floor }) {
  if (!SOURCES.has(source) || !validSelectionDate(body.from) || !validSelectionDate(body.to)
    || (floor && !validSelectionDate(floor)) || body.from > body.to || body.from < '2019-01-01'
    || Date.parse(body.to) - Date.parse(body.from) > 3660 * 86400000) {
    throw inboundMappingError('Choose a valid order shipping period.');
  }
  const from = floor && floor > body.from ? floor : body.from;
  const orders = (await all(() => db.from('pl_warehouse_shipping')
    .select('source,section,order_id,release_number,customer_name,status,shipped_date,conflict,flags')
    .eq('source', source).eq('section', 'main').eq('in_latest_feed', true).eq('superseded', false)
    .gte('shipped_date', from).lte('shipped_date', body.to).order('order_id'), 'Warehouse orders'))
    .filter(row => !isWarehouseTestRow(row));
  const proofs = new Map((await loadStoredInboundOrderProofs(db, { source, orderIds: orders.map(row => row.order_id) }))
    .map(proof => [proof.order_id, proof]));
  return { source, from, to: body.to, warehouse_read: false, orders: orders.map(row => {
    const eligible = row.source === source && row.section === 'main' && row.conflict === false
      && shipped.has(text(row.status).toLowerCase()) && !!text(row.release_number) && validSelectionDate(row.shipped_date);
    let evidence = proofs.get(String(row.order_id));
    const saved = evidence?.order;
    if (!eligible || (saved && (saved.source !== row.source || saved.section !== row.section
      || saved.status !== text(row.status).toLowerCase() || saved.release_number !== text(row.release_number)
      || saved.shipped_date !== row.shipped_date))) {
      evidence = { ...evidence, usable_for_costing: false, flags: [...new Set([...list(evidence?.flags), 'current_order_evidence_changed'])] };
    }
    return { ...row, eligible, evidence };
  }) };
}

// This is an explicit user-triggered warehouse READ. It appends reporting
// evidence only; it never edits warehouse inventory, bills or accounting rows.
export async function refreshInboundOrderEvidence(db, env, { source, userId, orderIds }, fetchImpl = fetch) {
  if (!Array.isArray(orderIds) || !orderIds.length || orderIds.length > MAX_REFRESH_ORDERS) {
    throw inboundMappingError('Choose between 1 and 5 warehouse orders.');
  }
  let ids;
  try { ids = inboundOrderIds(orderIds); } catch (error) { throw inboundMappingError(error.message); }
  if (!SOURCES.has(source) || !userId) throw inboundMappingError('Warehouse scope could not be verified.', 503);
  const results = [], deadline = Date.now() + 60000;
  let single;
  for (const id of ids) {
    try {
      // Each 40-second warehouse read needs room to finish within the route's
      // 120-second limit. Unattempted orders still get explicit failure markers.
      const result = await refreshOneInboundOrder(db, env, { source, userId, id, deadline }, fetchImpl);
      single = result;
      const order = result.orders[0];
      results.push({ ok: true, attempted: true, source, order_id: id, order, read_id: result.read_id, checked_at: result.checked_at,
        generated_at: result.generated_at, usable_for_costing: order.usable_for_costing, flags: order.flags,
        counts: result.counts, as_of_snapshot: true });
    } catch (error) {
      if (!error.failureEvidence || ids.length === 1) throw error;
      results.push(error.failureEvidence);
    }
  }
  if (ids.length > 1) {
    // A later order can change a shared receipt version. Recheck saved proofs,
    // but never combine their manifests or give them a shared snapshot time.
    const proofs = new Map((await loadStoredInboundOrderProofs(db, { source, orderIds: ids })).map(proof => [proof.order_id, proof]));
    for (const result of results.filter(row => row.ok)) {
      const proof = proofs.get(result.order_id);
      const sameRead = String(proof?.read_id) === String(result.read_id);
      result.usable_for_costing = result.usable_for_costing && sameRead && proof.usable_for_costing;
      result.flags = [...new Set([...result.flags, ...(sameRead ? proof.flags : ['order_evidence_changed'])])];
    }
  }
  return { ...(ids.length === 1 ? single : {}), ok: true, source, warehouse_read: true, results,
    attempted_order_ids: results.filter(row => row.attempted).map(row => row.order_id),
    completed_order_ids: results.filter(row => row.ok).map(row => row.order_id),
    orders: results.filter(row => row.ok).map(row => ({ ...row.order, usable_for_costing: row.usable_for_costing,
      flags: row.flags, source_scanned_weight_lb: row.usable_for_costing ? row.order.source_scanned_weight_lb : null })),
    complete: results.every(row => row.ok && row.usable_for_costing) };
}

async function refreshOneInboundOrder(db, env, { source, userId, id, deadline }, fetchImpl) {
  const ids = [id];
  const started = new Date().toISOString();
  let answer, runId, attempted = false, message = 'Warehouse order evidence could not be verified. Existing estimates are unchanged.';
  const record = { source, requested_order_ids: ids, actor_id: userId, started_at: started };
  try {
    if (Date.now() >= deadline) {
      message = 'Batch time limit reached. This order was not checked. Refresh it manually.';
      throw new Error(message);
    }
    attempted = true;
    answer = await fetchInboundOrderReceipts(env, ids, fetchImpl);
    if (!answer?.ok) throw new Error(message);
    message = 'Warehouse source changed.';
    if (answer.source !== source) throw new Error(message);
    message = 'Warehouse read history could not be started.';
    const run = await db.from('wc_fetch_runs').insert({ trigger: 'recheck', triggered_by: userId, source,
      feed_generated_at: answer.generated_at }).select('id').single();
    if (run.error || !run.data?.id) throw new Error('Warehouse read history could not be started.');
    runId = run.data.id;
    message = 'Warehouse receipt evidence could not be saved or verified. Refresh before using these costs.';
    const counts = await storeAnswer(db, runId, { ...answer, not_found_ids: [] });
    const current = await latestVersions(db, source, answer.receipts.map(r => r.id));
    message = 'Warehouse receipts changed or were incomplete while saving. Refresh before using these costs.';
    const references = answer.receipts.map(receipt => {
      const row = current[receipt.id], hash = receiptHash(receipt);
      if (!receipt.read_complete || !row || row.content_hash !== hash || row.state !== 'present'
        || row.data?.source !== source || String(row.data?.id) !== String(receipt.id) || row.data?.read_complete !== true
        || row.data?.state !== 'present' || receiptHash(row.data) !== hash) {
        throw new Error('Warehouse receipts changed or were incomplete while saving. Refresh before using these costs.');
      }
      return { receipt_id: receipt.id, version_no: row.version_no, content_hash: hash };
    });
    message = 'Order evidence was not confirmed saved. Refresh before retrying.';
    const saved = await db.from('pnl_inbound_order_reads').insert({ ...record, generated_at: answer.generated_at,
      ok: true, orders: answer.orders, receipt_versions: references }).select('id,created_at').single();
    if (saved.error || !saved.data?.id) throw new Error('Order evidence was not confirmed saved. Refresh before retrying.');
    message = 'Warehouse read completion could not be confirmed.';
    const finished = await db.from('wc_fetch_runs').update({ finished_at: new Date().toISOString(), ok: true,
      complete: answer.complete, counts }).eq('id', runId).is('finished_at', null);
    if (finished.error) throw new Error('Warehouse read completion could not be confirmed.');
    return { ok: true, read_id: saved.data.id, checked_at: saved.data.created_at, generated_at: answer.generated_at,
      source, orders: answer.orders, complete: answer.complete, counts, warehouse_read: true };
  } catch {
    // Later failures invalidate earlier success for these orders without deleting it.
    let failed;
    try { failed = await db.from('pnl_inbound_order_reads').insert({ ...record, ok: false, orders: [], receipt_versions: [], error: message })
      .select('id,created_at').single(); } catch { /* Fail closed below. */ }
    if (runId) try {
      await db.from('wc_fetch_runs').update({ finished_at: new Date().toISOString(), ok: false,
        complete: false, error: message }).eq('id', runId).is('finished_at', null);
    } catch { /* The order failure marker, not the run summary, invalidates reuse. */ }
    if (failed?.error || !failed?.data?.id) throw inboundMappingError('Warehouse check failed and its failure could not be recorded. Earlier evidence must not be presented as freshly checked.', 503);
    throw Object.assign(inboundMappingError(message, 503), { failureEvidence: {
      ok: false, attempted, source, order_id: id, order: null, read_id: failed.data.id, checked_at: failed.data.created_at,
      generated_at: null, usable_for_costing: false, flags: ['latest_order_check_failed'], error: message, as_of_snapshot: true,
    } });
  }
}

function replay(read, current, source) {
  try {
    const ids = inboundOrderIds(read.requested_order_ids), orders = list(read.orders), refs = list(read.receipt_versions);
    if (orders.length !== ids.length || orders.some(order => order.source !== source) || refs.length > MAX_ROWS) return null;
    const receipts = [], seen = new Set();
    for (const ref of refs) {
      const id = String(ref.receipt_id), row = current.get(id);
      if (seen.has(id) || !row || row.state !== 'present' || row.version_no !== ref.version_no
        || row.content_hash !== ref.content_hash || row.data?.read_complete !== true || row.data?.state !== 'present'
        || row.data?.source !== source || String(row.data?.id) !== id || !Array.isArray(row.data.logs)
        || receiptHash(row.data) !== row.content_hash) return null;
      seen.add(id); receipts.push(row.data);
    }
    const start = Date.parse(read.started_at), finish = Date.parse(read.created_at);
    // Revalidate the original snapshot interval, never refresh its time or impose
    // an implicit live-read TTL on persisted evidence.
    return normaliseInboundOrderAnswer({ ok: true, source, mode: 'order_ids', generated_at: read.generated_at,
      order_manifests: orders, receipts, logs: receipts.flatMap(row => row.logs),
      items: receipts.flatMap(row => row.logs.flatMap(log => list(log.items))), truncated: false, truncated_ids: [] },
    { source }, ids, { now: finish, maxAgeMs: finish - start + 300000, maxFutureMs: 60000 });
  } catch { return null; }
}

// Read IDs determine latest completion order. Overlapping requests begun before
// the latest successful read completed are ambiguous, not silently last-wins.
export function resolveInboundOrderEvidence({ reads, receiptVersions, source, orderIds }) {
  const ids = inboundOrderIds(orderIds), latest = new Map(), current = new Map(), replayed = new Map(), seenReads = new Map();
  if (!SOURCES.has(source) || !Array.isArray(reads) || !Array.isArray(receiptVersions)) throw inboundMappingError('Order evidence is incomplete.', 503);
  if (reads.length > MAX_ROWS || receiptVersions.length > MAX_ROWS) throw inboundMappingError('Order evidence exceeded the read limit. Narrow the period.', 413);
  for (const row of receiptVersions.filter(r => r.source === source)) {
    const before = current.get(String(row.receipt_id));
    if (!Number.isSafeInteger(row.version_no) || row.version_no < 1) throw inboundMappingError('Stored receipt version is invalid.', 503);
    if (before?.version_no === row.version_no && canonical(before) !== canonical(row)) throw inboundMappingError('Stored receipt versions conflict.', 503);
    if (!before || row.version_no > before.version_no) current.set(String(row.receipt_id), row);
  }
  for (const row of reads.filter(row => row.source === source)) {
    const before = seenReads.get(String(row.id));
    if (before && canonical(before) !== canonical(row)) throw inboundMappingError('Stored order reads conflict.', 503);
    seenReads.set(String(row.id), row);
  }
  const rows = [...seenReads.values()].sort((a, b) => Number(b.id) - Number(a.id));
  if (rows.some(row => !Number.isSafeInteger(Number(row.id)) || Number(row.id) < 1)) throw inboundMappingError('Stored order read identity is invalid.', 503);
  for (const row of rows) for (const orderId of list(row.requested_order_ids).map(String)) {
    if (!ids.includes(orderId)) continue;
    if (!latest.has(orderId)) latest.set(orderId, []);
    latest.get(orderId).push(row);
  }
  return ids.map(orderId => {
    const history = latest.get(orderId) || [], read = history[0], flags = [];
    const orders = list(read?.orders).filter(order => String(order.order_id) === orderId);
    const order = orders.length === 1 ? orders[0] : null;
    if (!read) flags.push('order_membership_not_checked');
    else if (read.ok !== true) flags.push('latest_order_check_failed');
    else {
      const start = Date.parse(read.started_at), finish = Date.parse(read.created_at), generated = Date.parse(read.generated_at);
      if (!Number.isFinite(start) || !Number.isFinite(finish) || !Number.isFinite(generated) || finish < start
        || generated < start - 300000 || generated > finish + 60000) flags.push('order_read_time_invalid');
      if (history.slice(1).some(old => Date.parse(old.created_at) >= start)) flags.push('overlapping_order_checks');
      if (!order || order.source !== source || order.section !== 'main' || order.usable_for_costing !== true || !list(order.links).length) flags.push('order_membership_not_ready');
      const refs = list(read.receipt_versions), receiptIds = new Set(list(order?.links).map(link => String(link.receipt_id)));
      for (const receiptId of receiptIds) {
        const matches = refs.filter(ref => String(ref.receipt_id) === receiptId), row = current.get(receiptId);
        if (matches.length !== 1 || !row || row.state !== 'present' || row.version_no !== matches[0].version_no
          || row.content_hash !== matches[0].content_hash || row.data?.read_complete !== true
          || row.data?.source !== source || String(row.data?.id) !== receiptId
          || receiptHash(row.data) !== row.content_hash) flags.push('order_receipt_evidence_changed');
      }
      if (!replayed.has(read)) replayed.set(read, replay(read, current, source));
      const checked = replayed.get(read), verified = checked?.orders?.find(row => row.order_id === orderId);
      if (!checked?.ok || !verified?.usable_for_costing || canonical(verified) !== canonical(order)) flags.push('order_membership_not_ready');
    }
    return { key: key(source, orderId), source, order_id: orderId, order, read_id: read?.id || null,
      checked_at: read?.created_at || null, generated_at: read?.generated_at || null,
      usable_for_costing: flags.length === 0, flags: [...new Set(flags)], as_of_snapshot: true };
  });
}

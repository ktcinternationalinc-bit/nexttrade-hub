import { createHash } from 'node:crypto';
import { loadCashProfitability } from './profitability-cash-source';
import { loadReportSelections } from './profitability-report-selections-server';
import { estimateSnapshotPeriod, buildEstimateSnapshotDocument, validateEstimateSnapshotDocument,
  canonicalEstimateSnapshot } from './profitability-estimate-snapshots';

export const ESTIMATE_SNAPSHOT_LIMITS = { request: 8192, document: 3000000, response: 3200000, history: 1000, page: 100 };
export const ESTIMATE_SNAPSHOT_PERMISSIONS = ['pnl.view', 'pnl.view_margin', 'pnl.view_revenue',
  'accounting.view_totals', 'accounting.view_invoicing', 'accounting.managerial_insight'];
const TABLE = 'pnl_estimate_snapshots';
const META = 'id,company_id,month,currency,revision,request_id,actor,captured_at,content_hash,reason';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/;
const uuidValid = value => typeof value === 'string' && UUID.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const reasonValid = value => typeof value === 'string' && value.length > 0 && value.length <= 1000
  && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
const timestamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value));
export const estimateSnapshotHash = value => createHash('sha256').update(canonicalEstimateSnapshot(value)).digest('hex');
export const estimateSnapshotError = (code, status, message, extra = {}) => Object.assign(new Error(message), {
  snapshotSafe: true, code, status, ...extra,
});
const invalid = () => estimateSnapshotError('invalid_request', 400, 'Provide a valid KTC/USD monthly snapshot request.');
const corrupt = () => estimateSnapshotError('invalid_stored_snapshot', 503, 'Stored snapshot evidence could not be verified.');
const conflict = () => estimateSnapshotError('request_conflict', 409, 'This request ID belongs to a different capture. Check its outcome.');

export function estimateSnapshotFailure(error, { scopeInvalidated = false, outcomeUnknown = false } = {}) {
  const safe = error?.snapshotSafe === true;
  return { ok: false, code: safe ? error.code : 'unavailable',
    error: safe ? error.message : 'Snapshot evidence could not be verified.',
    setup_needed: safe && error.setupNeeded === true, scope_invalidated: scopeInvalidated === true || (safe && error.scopeInvalidated === true),
    outcome_unknown: outcomeUnknown === true || (safe && error.outcomeUnknown === true) };
}

export function validateEstimateSnapshotRequest(body) {
  if (!object(body) || !['list', 'preview', 'detail', 'capture', 'outcome'].includes(body.action)
    || body.company_id !== 'KTC' || body.currency !== 'USD' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.month || '')
    || typeof body.month !== 'string' || body.month < '2019-01') throw invalid();
  const fields = ['action', 'company_id', 'month', 'currency', 'user_id'];
  if (body.action === 'detail') fields.push('id');
  if (body.action === 'outcome') fields.push('request_id');
  if (body.action === 'capture') fields.push('expected_revision', 'request_id', 'preview_hash', 'reason');
  if (Object.keys(body).some(field => !fields.includes(field)) || (body.user_id !== undefined && !uuidValid(body.user_id))) throw invalid();
  if (body.action === 'detail' && !uuidValid(body.id)) throw invalid();
  if (['capture', 'outcome'].includes(body.action) && !uuidValid(body.request_id)) throw invalid();
  if (body.action === 'capture' && (!Number.isSafeInteger(body.expected_revision) || body.expected_revision < 0
    || body.expected_revision >= 2147483647 || typeof body.preview_hash !== 'string' || !HASH.test(body.preview_hash) || !reasonValid(body.reason))) throw invalid();
  return { ...body, ...(body.request_id ? { request_id: body.request_id.toLowerCase() } : {}), ...(body.id ? { id: body.id.toLowerCase() } : {}) };
}

export async function readEstimateSnapshotRequest(request) {
  if (Number(request.headers.get('content-length')) > ESTIMATE_SNAPSHOT_LIMITS.request) throw estimateSnapshotError('request_limit', 413, 'Snapshot request is too large.');
  if (!request.body) throw invalid();
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > ESTIMATE_SNAPSHOT_LIMITS.request) { await reader.cancel(); throw estimateSnapshotError('request_limit', 413, 'Snapshot request is too large.'); }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw invalid(); }
  return validateEstimateSnapshotRequest(body);
}

function periodFor(body, options) {
  try { return estimateSnapshotPeriod({ month: body.month, today: options.today, floor: options.floor ?? null }); }
  catch (error) {
    const status = [400, 403, 503].includes(error?.status) ? error.status : 503;
    throw estimateSnapshotError('invalid_period', status, 'Choose a permitted whole calendar month from 2019 through the current month.');
  }
}

function readError(error) {
  if (['42P01', '42883', '42703', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error?.code)) {
    return estimateSnapshotError('setup_needed', 503, 'Snapshot storage is not installed or is incomplete.', { setupNeeded: true });
  }
  return estimateSnapshotError('read_unavailable', 503, 'Snapshot storage could not be read.');
}
async function queryRows(query) {
  let result;
  try { result = await query; } catch { throw readError(); }
  if (result?.error || !Array.isArray(result?.data)) throw readError(result?.error);
  return result.data;
}
function scoped(db, body, columns = META) {
  return db.from(TABLE).select(columns).eq('company_id', 'KTC').eq('month', body.month).eq('currency', 'USD');
}
function metadata(row, body) {
  if (!object(row) || !uuidValid(row.id) || row.company_id !== 'KTC' || row.month !== body.month || row.currency !== 'USD'
    || !Number.isSafeInteger(row.revision) || row.revision < 1 || row.revision > 2147483647
    || !uuidValid(row.request_id) || !uuidValid(row.actor) || !timestamp(row.captured_at)
    || typeof row.content_hash !== 'string' || !HASH.test(row.content_hash) || !reasonValid(row.reason)) throw corrupt();
  return Object.fromEntries(META.split(',').map(field => [field, row[field]]));
}
function pureDocument(stored) {
  const { capture_context, ...document } = stored || {};
  return document;
}
function validatePure(document, body) {
  try { validateEstimateSnapshotDocument(document); } catch { throw corrupt(); }
  if (document.company_id !== 'KTC' || document.currency !== 'USD' || document.month !== body.month) throw corrupt();
  if (bytes(document) > ESTIMATE_SNAPSHOT_LIMITS.document) throw estimateSnapshotError('document_limit', 413, 'Snapshot evidence exceeds the supported size.');
  return document;
}
function savedSnapshot(row, body) {
  const meta = metadata(row, body), stored = row.document, ctx = stored?.capture_context;
  if (!object(stored) || !object(ctx) || Object.keys(ctx).sort().join(',') !== 'build,read_finished_at,read_started_at'
    || !timestamp(ctx.read_started_at) || !timestamp(ctx.read_finished_at) || Date.parse(ctx.read_finished_at) < Date.parse(ctx.read_started_at)
    || !object(ctx.build) || Object.keys(ctx.build).sort().join(',') !== 'commit_sha,server_version'
    || ctx.build.server_version !== 'pnl-estimate-snapshots-v1'
    || (ctx.build.commit_sha !== null && !/^[0-9a-f]{40}$/.test(ctx.build.commit_sha))) throw corrupt();
  validatePure(pureDocument(stored), body);
  if (bytes(stored) > ESTIMATE_SNAPSHOT_LIMITS.document || estimateSnapshotHash(stored) !== row.content_hash) throw corrupt();
  return { ...meta, document: stored };
}
async function history(db, body) {
  const rows = [], ids = new Set(), requests = new Set();
  for (let offset = 0; offset <= ESTIMATE_SNAPSHOT_LIMITS.history; offset += ESTIMATE_SNAPSHOT_LIMITS.page) {
    const batch = await queryRows(scoped(db, body).order('revision', { ascending: false })
      .range(offset, offset + ESTIMATE_SNAPSHOT_LIMITS.page - 1));
    for (const row of batch) {
      const meta = metadata(row, body);
      if (ids.has(meta.id) || requests.has(meta.request_id) || (rows.length && rows.at(-1).revision !== meta.revision + 1)) throw corrupt();
      ids.add(meta.id); requests.add(meta.request_id); rows.push(meta);
      if (rows.length > ESTIMATE_SNAPSHOT_LIMITS.history) throw estimateSnapshotError('history_limit', 413, 'Snapshot history exceeds the supported read limit.');
    }
    if (batch.length < ESTIMATE_SNAPSHOT_LIMITS.page) {
      if (rows.length && rows.at(-1).revision !== 1) throw corrupt();
      return rows;
    }
  }
  throw corrupt();
}
async function requestSnapshot(db, body, actor) {
  const rows = await queryRows(db.from(TABLE).select(META + ',document').eq('request_id', body.request_id).limit(2));
  if (rows.length > 1) throw corrupt();
  if (!rows.length) return null;
  const row = rows[0];
  if (row.company_id !== body.company_id || row.month !== body.month || row.currency !== body.currency || row.actor !== actor) throw conflict();
  return savedSnapshot(row, body);
}
function replay(snapshot, body) {
  if (snapshot.revision !== body.expected_revision + 1 || snapshot.reason !== body.reason
    || estimateSnapshotHash(pureDocument(snapshot.document)) !== body.preview_hash) throw conflict();
  return { snapshot, replayed: true };
}

async function stablePreview(db, body, options) {
  const firstHistory = await history(db, body), expected_revision = firstHistory[0]?.revision || 0;
  const interval = { started_at: new Date().toISOString(), finished_at: null, consistency: 'double_read_equal', atomic: false };
  async function read() {
    const period = periodFor(body, options);
    const reportSelections = await loadReportSelections(db, { ...period, floor: options.floor ?? null });
    const profitability = await loadCashProfitability(db, { ...period, floor: options.floor ?? null,
      reportSelections, strict: true, includeNexttradeSales: false });
    return validatePure(buildEstimateSnapshotDocument({ profitability, month: body.month, today: options.today,
      floor: options.floor ?? null, reportSelections }), body);
  }
  const document = await read(), again = await read();
  if (canonicalEstimateSnapshot(document) !== canonicalEstimateSnapshot(again)) {
    throw estimateSnapshotError('source_changed', 409, 'Source evidence changed during the read. Preview again before capturing.');
  }
  const lastHistory = await history(db, body);
  if (canonicalEstimateSnapshot(firstHistory) !== canonicalEstimateSnapshot(lastHistory)) {
    throw estimateSnapshotError('revision_conflict', 409, 'Snapshot history changed. Preview again before capturing.');
  }
  interval.finished_at = new Date().toISOString();
  return { document, preview_hash: estimateSnapshotHash(document), expected_revision, read_interval: interval };
}

export async function runEstimateSnapshotAction(db, request, options) {
  const body = validateEstimateSnapshotRequest(request);
  if (!uuidValid(options?.actor) || typeof options?.beforeWrite !== 'function') throw invalid();
  periodFor(body, options);
  const base = { ok: true, company_id: 'KTC', month: body.month, currency: 'USD', scope_invalidated: false,
    warnings: body.month < '2026-06' ? ['historic_cost_coverage_review'] : [] };
  if (body.action === 'list') {
    const snapshots = await history(db, body), again = await history(db, body);
    if (canonicalEstimateSnapshot(snapshots) !== canonicalEstimateSnapshot(again)) throw estimateSnapshotError('source_changed', 409, 'Snapshot history changed during the read. Reload history.');
    return { ...base, snapshots, latest_revision: snapshots[0]?.revision || 0 };
  }
  if (body.action === 'detail') {
    const rows = await queryRows(scoped(db, body, META + ',document').eq('id', body.id).limit(2));
    if (!rows.length) throw estimateSnapshotError('not_found', 404, 'Snapshot not found in this month.');
    if (rows.length !== 1) throw corrupt();
    return { ...base, snapshot: savedSnapshot(rows[0], body) };
  }
  if (['capture', 'outcome'].includes(body.action)) {
    const prior = await requestSnapshot(db, body, options.actor);
    if (body.action === 'outcome') return { ...base, status: prior ? 'committed' : 'not_found', snapshot: prior,
      request_id: body.request_id, absence_confirmed: false };
    if (prior) return { ...base, ...replay(prior, body) };
  }
  const preview = await stablePreview(db, body, options);
  if (body.action === 'preview') return { ...base, ...preview };
  if (preview.expected_revision !== body.expected_revision) throw estimateSnapshotError('revision_conflict', 409, 'Snapshot history changed. Preview again before capturing.');
  if (preview.preview_hash !== body.preview_hash) throw estimateSnapshotError('preview_changed', 409, 'Source evidence or saved selections changed. Preview again before capturing.');
  const commit = options.buildCommit;
  const document = { ...preview.document, capture_context: {
    read_started_at: preview.read_interval.started_at, read_finished_at: preview.read_interval.finished_at,
    build: { server_version: 'pnl-estimate-snapshots-v1', commit_sha: typeof commit === 'string' && /^[0-9a-f]{40}$/i.test(commit) ? commit.toLowerCase() : null },
  } };
  if (bytes(document) > ESTIMATE_SNAPSHOT_LIMITS.document) throw estimateSnapshotError('document_limit', 413, 'Snapshot evidence exceeds the supported size.');
  const p = { company_id: 'KTC', month: body.month, currency: 'USD', expected_revision: body.expected_revision,
    request_id: body.request_id, actor: options.actor, content_hash: estimateSnapshotHash(document), document, reason: body.reason };
  await options.beforeWrite();
  let result;
  try { options.onWriteAttempt?.(); result = await db.rpc('hub_capture_pnl_estimate_snapshot', { p }); }
  catch { throw estimateSnapshotError('outcome_unknown', 503, 'Capture outcome is unknown. Check this request ID before retrying.', { outcomeUnknown: true }); }
  if (result?.error) {
    const error = result.error;
    if (error.code === 'PT409') {
      if (String(error.message).includes('REQUEST_ID')) {
        let prior;
        try { prior = await requestSnapshot(db, body, options.actor); }
        catch (readFailure) {
          if (readFailure.code === 'request_conflict') throw readFailure;
          throw estimateSnapshotError('outcome_unknown', 503, 'The concurrent capture outcome could not be verified. Check this request ID before retrying.', { outcomeUnknown: true });
        }
        if (prior) return { ...base, ...replay(prior, body) };
        throw estimateSnapshotError('outcome_unknown', 503, 'The concurrent capture outcome could not be verified. Check this request ID before retrying.', { outcomeUnknown: true });
      }
      throw estimateSnapshotError('revision_conflict', 409, 'Snapshot history changed or the request ID was already used. Check its outcome before capturing again.');
    }
    if (error.code === 'PT403') throw estimateSnapshotError('forbidden', 403, 'Snapshot access could not be verified.', { scopeInvalidated: true });
    if (error.code === 'PT400') throw estimateSnapshotError('invalid_capture', 400, 'The capture was rejected. Preview again before capturing.');
    if (['42P01', '42883', '42703', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error.code)) throw readError(error);
    throw estimateSnapshotError('outcome_unknown', 503, 'Capture outcome is unknown. Check this request ID before retrying.', { outcomeUnknown: true });
  }
  try {
    if (result?.data?.ok !== true || typeof result.data.replayed !== 'boolean') throw corrupt();
    const snapshot = savedSnapshot(result.data.snapshot, body);
    if (snapshot.actor !== p.actor || snapshot.request_id !== p.request_id || snapshot.revision !== p.expected_revision + 1
      || snapshot.reason !== p.reason || snapshot.content_hash !== p.content_hash
      || canonicalEstimateSnapshot(snapshot.document) !== canonicalEstimateSnapshot(document)) throw corrupt();
    return { ...base, snapshot, replayed: result.data.replayed };
  } catch { throw estimateSnapshotError('outcome_unknown', 503, 'Capture outcome could not be confirmed. Check this request ID before retrying.', { outcomeUnknown: true }); }
}

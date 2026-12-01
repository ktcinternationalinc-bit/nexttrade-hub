export const REPORT_SELECTION_COMPANY = 'KTC';
export const REPORT_SELECTION_LIMITS = { request_bytes: 8192, key_length: 300, decisions: 2000,
  document_bytes: 256000, response_bytes: 3000000, page_size: 24 };
const TABLE = 'profitability_report_selections';
const COLUMNS = 'company_id,basis,month,currency,revision,decisions,created_at,updated_at';
const BASES = ['profitability', 'cash'];
const CURRENCIES = ['USD', 'CAD', 'EUR'];
const RESERVED = new Set(['__proto__', 'prototype', 'constructor']);
const bytes = value => Buffer.byteLength(value, 'utf8');
export const selectionError = (message, status = 400) => Object.assign(new Error(message), { status });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const validSelectionDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
const validMonth = value => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= '2019-01';
const validKey = value => typeof value === 'string' && value.length > 0 && value.length <= REPORT_SELECTION_LIMITS.key_length
  && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value) && !RESERVED.has(value.toLowerCase());
const validRevision = value => Number.isSafeInteger(value) && value >= 0 && value <= 2147483647;

export function selectionPeriod({ from, to, floor = null }) {
  if (!validSelectionDate(from) || !validSelectionDate(to) || from > to || from < '2019-01-01'
    || (Date.parse(to) - Date.parse(from)) / 86400000 > 3660) throw selectionError('Choose a valid report period from 2019 onward, no longer than ten years.');
  if (floor !== null && !validSelectionDate(floor)) throw selectionError('The permitted history window could not be verified.', 503);
  return { from, to, floor };
}

export async function readReportSelectionRequest(request) {
  if (Number(request.headers.get('content-length')) > REPORT_SELECTION_LIMITS.request_bytes) throw selectionError('Selection request is too large.', 413);
  if (!request.body) throw selectionError('A JSON request is required.');
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > REPORT_SELECTION_LIMITS.request_bytes) { await reader.cancel(); throw selectionError('Selection request is too large.', 413); }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw selectionError('Invalid JSON request.'); }
  if (!object(body) || !['list', 'set'].includes(body.action)) throw selectionError('Choose list or set.');
  if (body.company_id !== undefined && body.company_id !== REPORT_SELECTION_COMPANY
    || body.company !== undefined && body.company !== REPORT_SELECTION_COMPANY) throw selectionError('Report selections are only available for KTC.');
  return body;
}

function validDocument(row) {
  if (!object(row) || row.company_id !== REPORT_SELECTION_COMPANY || !BASES.includes(row.basis)
    || !validMonth(row.month) || !CURRENCIES.includes(row.currency) || !validRevision(row.revision) || row.revision < 1
    || !object(row.decisions) || Object.keys(row.decisions).sort().join(',') !== 'categories,items') return false;
  let count = 0;
  for (const group of ['categories', 'items']) {
    if (!object(row.decisions[group])) return false;
    for (const [key, decision] of Object.entries(row.decisions[group])) {
      if (!validKey(key) || !object(decision) || Object.keys(decision).sort().join(',') !== 'included,revision'
        || typeof decision.included !== 'boolean' || !validRevision(decision.revision) || decision.revision < 1
        || decision.revision > row.revision) return false;
      count++;
    }
  }
  return count <= REPORT_SELECTION_LIMITS.decisions && bytes(JSON.stringify(row.decisions)) <= REPORT_SELECTION_LIMITS.document_bytes;
}

function dbError(error) {
  const message = String(error?.message || '');
  if (message.includes('REPORT_SELECTION_REVISION_CONFLICT') || error?.code === '23505') return selectionError('Report selections changed. Reload the report before trying again.', 409);
  if (message.includes('REPORT_SELECTION_HISTORY_WINDOW')) return selectionError('The whole selection month must be within your permitted history window.', 403);
  if (message.includes('REPORT_SELECTION_LIMIT')) return selectionError('This monthly selection document has reached its supported size. Nothing was changed.', 413);
  if (message.includes('REPORT_SELECTION_INVALID')) return selectionError('Invalid report selection. Nothing was changed.', 400);
  if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error?.code)) return selectionError('Report selection storage is not installed yet.', 503);
  return selectionError('Report selections could not be read or saved. Reload before retrying.', 503);
}

// Read-only internal helper. Callers must authorize the report, supply its history floor,
// and project decision keys onto visible report rows before returning them to staff.
// Partial requested periods still use their monthly document; a partial history-floor month is excluded.
export async function loadReportSelections(db, options) {
  const { from, to, floor } = selectionPeriod(options);
  if (floor && to < floor) return [];
  const first = floor && from < floor ? floor.slice(0, 7) : from.slice(0, 7), last = to.slice(0, 7);
  const rows = [], identities = new Set();
  let size = 0;
  for (let offset = 0; offset < 744; offset += REPORT_SELECTION_LIMITS.page_size) {
    const result = await db.from(TABLE).select(COLUMNS).eq('company_id', REPORT_SELECTION_COMPANY)
      .gte('month', first).lte('month', last).order('month').order('basis').order('currency')
      .range(offset, offset + REPORT_SELECTION_LIMITS.page_size - 1);
    if (result.error || !Array.isArray(result.data)) throw dbError(result.error);
    for (const row of result.data) {
      if (!validDocument(row) || row.month < first || row.month > last) throw selectionError('Saved report selections are invalid. Nothing was applied.', 503);
      const identity = [row.month, row.basis, row.currency].join(':');
      if (identities.has(identity)) throw selectionError('Report selections changed while loading. Reload the report.', 503);
      identities.add(identity);
      if (floor && row.month + '-01' < floor) continue;
      size += bytes(JSON.stringify(row));
      if (size > REPORT_SELECTION_LIMITS.response_bytes) throw selectionError('Select a shorter period to load these report selections.', 413);
      rows.push(row);
    }
    if (result.data.length < REPORT_SELECTION_LIMITS.page_size) return rows;
  }
  throw selectionError('Too many report selection documents. Nothing was applied.', 503);
}

export async function setReportSelection(db, body, actor, floor = null) {
  if (!BASES.includes(body.basis) || !validMonth(body.month) || !CURRENCIES.includes(body.currency)
    || !['category', 'item'].includes(body.kind) || !validKey(body.key) || typeof body.included !== 'boolean'
    || !validRevision(body.revision) || body.revision >= 2147483647) throw selectionError('Supply a valid basis, month, currency, decision key, boolean inclusion and current document revision.');
  if (floor !== null && !validSelectionDate(floor)) throw selectionError('The permitted history window could not be verified.', 503);
  if (floor && body.month + '-01' < floor) throw selectionError('The whole selection month must be within your permitted history window.', 403);
  const result = await db.rpc('hub_set_profitability_report_selection', { p: {
    company_id: REPORT_SELECTION_COMPANY, actor, floor, basis: body.basis, month: body.month,
    currency: body.currency, kind: body.kind, key: body.key, included: body.included, revision: body.revision,
  } });
  if (result.error) throw dbError(result.error);
  const row = result.data?.row, group = body.kind === 'category' ? 'categories' : 'items';
  if (!validDocument(row) || row.basis !== body.basis || row.month !== body.month || row.currency !== body.currency
    || row.revision !== body.revision + 1 || row.decisions[group][body.key]?.included !== body.included
    || row.decisions[group][body.key]?.revision !== row.revision) throw selectionError('Selection outcome could not be confirmed. Reload before retrying.', 503);
  return { row };
}

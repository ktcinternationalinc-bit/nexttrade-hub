import { parseNextradeInvoiceCsv, NEXTRADE_WAVE_SOURCE, NEXTRADE_SALES_CUTOFF } from './nextrade-invoice-import';
import { loadNextradeInvoicesForCosts } from './nextrade-invoice-evidence';
import { unitKey } from './profitability';

export const NEXTRADE_INVOICE_COMPANY = 'NEXTRADE_BOOKS';
export const NEXTRADE_INVOICE_BUSINESS = NEXTRADE_WAVE_SOURCE;
export const NEXTRADE_INVOICE_CONFIRMATION = 'Nextrade LLC';
export const NEXTRADE_INVOICE_CUTOFF = NEXTRADE_SALES_CUTOFF;
export const NEXTRADE_INVOICE_LIMITS = { request_bytes: 2000000, csv_bytes: 1500000,
  invoices: 1000, lines_per_invoice: 500, lines: 10000, normalized_bytes: 3000000, list_limit: 250 };
const TABLE = 'nextrade_sales_invoices';
const CURRENCIES = ['USD', 'CAD', 'EUR'];
const SELECTABLE = ['DRAFT', 'POSTED', 'SENT', 'VIEWED', 'PAID', 'PARTIAL', 'PARTIALLY_PAID', 'OVERDUE', 'UNPAID', 'OPEN', 'APPROVED'];
const VOID = ['VOID', 'VOIDED', 'CANCELLED', 'CANCELED', 'DELETED'];
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const HEADER_COLUMNS = 'id,company_id,source_key,invoice_number,invoice_date,customer,currency,status,subtotal,tax,total,source_business_id,source_file,source_hash,included,revision,created_at,updated_at';
const SIZE_ERROR = 'This upload exceeds the supported request size. Use the NextTrade import screen to scope complete invoice journals from June 1, 2026. If the scoped file is still too large, larger-file upload support is required; do not split journal rows manually. Nothing was imported.';

export function invoiceError(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}
const bytes = text => Buffer.byteLength(text, 'utf8');
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
const statusOf = value => typeof value === 'string' ? value.trim().toUpperCase().replace(/[\s-]+/g, '_') : '';
const money = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 10000000000
  && Math.abs(value * 100 - Math.round(value * 100)) < 0.00001;
const textField = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max && !value.includes('\u0000');

export function nextradeInvoicePolicy(row) {
  const status = statusOf(row.status);
  const needsReview = !VOID.includes(status) && (!SELECTABLE.includes(status) || row.total <= 0 || row.subtotal < 0 || row.tax < 0);
  const reason = row.invoice_date < NEXTRADE_INVOICE_CUTOFF ? 'before_cutoff'
    : VOID.includes(status) ? 'void_or_cancelled' : needsReview ? 'needs_review' : null;
  return { ...row, provisional: status === 'DRAFT', needs_review: needsReview, selection_eligible: reason === null, selection_block_reason: reason };
}
export function nextradeInvoicePolicyInfo() {
  return { company_id: NEXTRADE_INVOICE_COMPANY, source_business_id: NEXTRADE_INVOICE_BUSINESS,
    confirmed_company_name: NEXTRADE_INVOICE_CONFIRMATION, cutoff: NEXTRADE_INVOICE_CUTOFF,
    draft_selection: 'provisional', changed_selected_import: 'conflict', currencies: CURRENCIES,
    limits: NEXTRADE_INVOICE_LIMITS };
}

// Bound bytes before parsing JSON, including requests without Content-Length.
export async function readNextradeInvoiceRequest(request) {
  const length = Number(request.headers.get('content-length'));
  if (length > NEXTRADE_INVOICE_LIMITS.request_bytes) throw invoiceError(SIZE_ERROR, 413);
  if (!request.body) throw invoiceError('A JSON request is required.');
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > NEXTRADE_INVOICE_LIMITS.request_bytes) {
        await reader.cancel();
        throw invoiceError(SIZE_ERROR, 413);
      }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw invoiceError('Invalid JSON request.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invoiceError('A JSON object is required.');
  if (body.company_id !== undefined && body.company_id !== NEXTRADE_INVOICE_COMPANY) throw invoiceError('This endpoint only accepts NextTrade own books.');
  if (!['list', 'detail', 'preview', 'import', 'selection', 'review_units', 'amend_units'].includes(body.action)) throw invoiceError('Unknown NextTrade invoice action.');
  return body;
}

function checkAmendmentBatch(amendments) {
  if (!Array.isArray(amendments) || amendments.length < 1 || amendments.length > 20
    || bytes(JSON.stringify(amendments)) > 65536) throw invoiceError('Supply 1 to 20 source-pinned invoice lines, up to 64 KiB.');
}

// Compare the exact observed decimal, including string-valued quantities and prices.
function decimalKey(value) {
  if (!['number', 'string'].includes(typeof value) || !/^\d+(\.\d+)?$/.test(String(value))) return null;
  const [whole, fraction = ''] = String(value).split('.');
  return whole.replace(/^0+(?=\d)/, '') + '.' + fraction.replace(/0+$/, '');
}

export async function reviewNextradeCostUnits(db, amendments, floor) {
  checkAmendmentBatch(amendments);
  const seen = new Set();
  for (const item of amendments) {
    const source = item?.source;
    if (!UUID.test(item?.invoice_id || '') || !UUID.test(item?.evidence_id || '') || !Number.isInteger(item.line_position)
      || item.line_position < 1 || item.line_position > 500 || !['lb', 'kg', 't', 'yd', 'lm'].includes(item.new_unit)
      || !textField(item.old_unit, 40) || unitKey(item.old_unit) === item.new_unit || source?.kind !== 'user_confirmation'
      || !validDate(source.confirmed_date) || source.confirmed_date > new Date().toISOString().slice(0, 10)
      || !textField(source.statement, 4000) || !textField(source.reference, 500)) throw invoiceError('Check the line identifiers, units and owner confirmation.', 422);
    const key = item.invoice_id + ':' + item.line_position;
    if (seen.has(key)) throw invoiceError('A correction lists the same invoice line twice.', 422);
    seen.add(key);
  }
  const ids = [...new Set(amendments.map(item => item.invoice_id))];
  const start = floor && floor > NEXTRADE_INVOICE_CUTOFF ? floor : NEXTRADE_INVOICE_CUTOFF;
  const headers = await db.from(TABLE).select(HEADER_COLUMNS + ',line_items')
    .eq('company_id', NEXTRADE_INVOICE_COMPANY).eq('source_business_id', NEXTRADE_INVOICE_BUSINESS)
    .eq('included', true).eq('currency', 'USD').gte('invoice_date', start).in('id', ids).order('id').range(0, ids.length - 1);
  if (headers.error) throw databaseError(headers.error);
  if (!Array.isArray(headers.data) || headers.data.length !== ids.length) throw invoiceError('A requested invoice is outside the current selections or permitted history.', 409);
  const evidence = await loadNextradeInvoicesForCosts(db, headers.data, { floor });
  const invoices = new Map(evidence.invoices.map(invoice => [invoice.id, invoice]));
  const rows = amendments.map(item => {
    const invoice = invoices.get(item.invoice_id), capture = invoice?.original_invoice_evidence;
    const line = invoice?.line_items?.[item.line_position - 1];
    const captured = line?.captured_unit ?? line?.unit;
    if (!capture || capture.id !== item.evidence_id || capture.evidence_hash !== item.original_evidence_hash
      || invoice.invoice_number !== item.invoice_number || invoice.revision !== item.invoice_revision || invoice.source_hash !== item.source_hash
      || line?.line_kind !== 'product' || line.position !== item.line_position || line.product_code !== item.product_code
      || line.unit_provenance?.kind !== 'user_confirmation' || line.unit_evidence !== null || line.weight?.scope === 'per_unit'
      || captured !== item.old_unit || item.source.confirmed_date < line.unit_provenance.confirmed_date
      || ![[line.quantity, item.quantity], [line.unit_price, item.selling_price_usd], [line.amount, item.line_sales_usd]]
        .every(([actual, expected]) => decimalKey(actual) !== null && decimalKey(actual) === decimalKey(expected))) {
      throw invoiceError('A correction differs from the current invoice or captured line. Review its original evidence.', 409);
    }
    const recorded = line.unit !== captured;
    if (recorded && (line.unit !== item.new_unit || ['confirmed_date', 'statement', 'reference'].some(key => line.unit_provenance[key] !== item.source[key]))) {
      throw invoiceError('A different unit confirmation already exists on a requested line.', 409);
    }
    return { invoice_id: invoice.id, invoice_number: invoice.invoice_number, invoice_date: invoice.invoice_date, customer: invoice.customer, line_position: line.position,
      product_code: line.product_code, quantity: line.quantity, unit_price: line.unit_price, amount: line.amount,
      captured_unit: captured, effective_unit: line.unit, proposed_unit: item.new_unit, already_recorded: recorded,
      confirmed_date: item.source.confirmed_date, statement: item.source.statement, reference: item.source.reference };
  });
  // Limit each indexed check to its reviewed line. A later allocation is caught again under the save lock.
  const matches = await Promise.all(rows.filter(row => !row.already_recorded).map(row => db.from('nextrade_cost_matches')
    .select('id').eq('nextrade_invoice_id', row.invoice_id).eq('line_position', row.line_position).eq('state', 'active').range(0, 0)));
  for (const match of matches) {
    if (match.error || !Array.isArray(match.data)) throw invoiceError('Supplier allocations could not be checked. Review the corrections again.', 503);
    if (match.data.length) throw invoiceError('A requested line has an active supplier allocation. Review it before changing the sold unit.', 409);
  }
  return { rows };
}

export async function amendNextradeCostUnits(db, amendments, actor, floor) {
  checkAmendmentBatch(amendments);
  const { data, error } = await db.rpc('hub_amend_nextrade_cost_units', { p_amendments: amendments, p_actor: actor, p_floor: floor });
  if (error) {
    if (error.message === 'NT_UNIT_FORBIDDEN') throw invoiceError('A super administrator must record the unit confirmation.', 403);
    if (error.message === 'NT_UNIT_SCOPE') throw invoiceError('The invoice is outside the permitted scope.', 403);
    if (error.message === 'NT_UNIT_ACTIVE_MATCH') throw invoiceError('This line has an active supplier allocation. Review it before changing the sold unit.', 409);
    if (/^NT_UNIT_(STALE_|CONFLICT)/.test(error.message)) throw invoiceError('The source or its recorded confirmation changed. Reload the invoice.', 409);
    if (/^NT_UNIT_(INVALID|CONFIRMATION|DUPLICATE)$/.test(error.message) || /^(22|23)/.test(error.code || '')) throw invoiceError('Check the source lines, units and owner confirmation.', 422);
    throw invoiceError('The invoice unit amendment could not be confirmed. Reload before retrying.', 503);
  }
  if (!Number.isInteger(data?.inserted) || data.inserted < 0 || data.inserted > amendments.length
    || !Array.isArray(data.amendment_ids) || data.amendment_ids.length !== amendments.length
    || new Set(data.amendment_ids).size !== amendments.length
    || !data.amendment_ids.every(id => UUID.test(id))) throw invoiceError('The saved unit confirmation could not be verified.', 503);
  return data;
}

export function parseNextradeInvoiceRequest(body, floor = null) {
  if (body.source_business_id !== NEXTRADE_INVOICE_BUSINESS) throw invoiceError('Choose the confirmed Nextrade LLC Wave business.');
  if (typeof body.confirmed_company_name !== 'string' || body.confirmed_company_name.trim().toLowerCase() !== NEXTRADE_INVOICE_CONFIRMATION.toLowerCase()) {
    throw invoiceError('Confirm the company name as Nextrade LLC.');
  }
  if (!textField(body.filename, 255) || /[\\/\r\n]/.test(body.filename)) throw invoiceError('Supply a filename without a directory path.');
  if (typeof body.csv_text !== 'string' || !body.csv_text.trim()) throw invoiceError('Supply the CSV text.');
  if (bytes(body.csv_text) > NEXTRADE_INVOICE_LIMITS.csv_bytes) throw invoiceError(SIZE_ERROR, 413);
  if (body.ledger_currency !== undefined && !CURRENCIES.includes(body.ledger_currency)) throw invoiceError('Confirm ledger currency as USD, CAD or EUR.');
  const parsed = parseNextradeInvoiceCsv(body.csv_text, { sourceBusinessId: NEXTRADE_INVOICE_BUSINESS,
    filename: body.filename, ledgerCurrency: body.ledger_currency });
  if (!parsed || !Array.isArray(parsed.invoices) || !Array.isArray(parsed.errors) || !Array.isArray(parsed.warnings)) {
    throw invoiceError('The invoice parser returned an invalid result.', 503);
  }
  if (parsed.invoices.length > NEXTRADE_INVOICE_LIMITS.invoices) throw invoiceError('The scoped export exceeds the 1000-invoice import limit. Larger-file import support is required. Nothing was imported.', 413);
  const errors = parsed.errors.map(String), warnings = parsed.warnings.map(String), invoices = [], keys = new Set();
  let lines = 0;
  for (const [index, source] of parsed.invoices.entries()) {
    const status = statusOf(source?.status);
    const valid = source && textField(source.source_key, 400)
      && source.source_key.startsWith('wave:' + NEXTRADE_INVOICE_BUSINESS + ':invoice:')
      && textField(source.invoice_number, 160) && validDate(source.invoice_date) && textField(source.customer, 500)
      && CURRENCIES.includes(source.currency) && /^[A-Z_]{1,40}$/.test(status)
      && [source.subtotal, source.tax, source.total].every(money)
      && Math.round(source.subtotal * 100) + Math.round(source.tax * 100) === Math.round(source.total * 100)
      && source.source_business_id === NEXTRADE_INVOICE_BUSINESS && source.source_file === body.filename
      && typeof source.source_hash === 'string' && /^[0-9a-f]{64}$/.test(source.source_hash)
      && Array.isArray(source.line_items) && source.line_items.length <= NEXTRADE_INVOICE_LIMITS.lines_per_invoice
      && source.line_items.every(line => line && typeof line === 'object' && !Array.isArray(line));
    if (!valid) { errors.push('Parsed invoice ' + (index + 1) + ' has invalid identity, amounts or source fields.'); continue; }
    if (keys.has(source.source_key)) { errors.push('Duplicate source identity in the CSV: ' + source.invoice_number); continue; }
    keys.add(source.source_key); lines += source.line_items.length;
    invoices.push({ source_key: source.source_key, invoice_number: source.invoice_number, invoice_date: source.invoice_date,
      customer: source.customer, currency: source.currency, status, subtotal: source.subtotal, tax: source.tax,
      total: source.total, line_items: source.line_items, source_business_id: source.source_business_id,
      source_file: source.source_file, source_hash: source.source_hash });
  }
  if (lines > NEXTRADE_INVOICE_LIMITS.lines || bytes(JSON.stringify(invoices)) > NEXTRADE_INVOICE_LIMITS.normalized_bytes) {
    throw invoiceError(SIZE_ERROR, 413);
  }
  if (floor && invoices.some(row => row.invoice_date < floor)) {
    throw invoiceError('The file contains invoices outside your permitted history window. Choose a file scoped to ' + floor + ' or later, preserving complete invoice journals. Nothing was imported.', 403);
  }
  return { invoices, errors, warnings };
}

function databaseError(error) {
  const known = {
    NT_INVOICE_HISTORY_WINDOW: ['The import is outside your permitted history window. Nothing was changed.', 403],
    NT_INVOICE_SELECTION_CONFLICT: ['A selected invoice changed. Deselect it, reimport, then review it before selecting again.', 409],
    NT_INVOICE_FORMAT_CONFLICT: ['A ledger export cannot replace a richer invoice CSV record. Import an updated invoice CSV instead.', 409],
    NT_INVOICE_REVISION_CONFLICT: ['This invoice changed. Reload it before changing selection.', 409],
    NT_INVOICE_NOT_FOUND: ['NextTrade invoice not found.', 404],
    NT_INVOICE_NOT_ELIGIBLE: ['This invoice is before the cutoff, void/cancelled, or needs review and cannot be selected.', 422],
    NT_INVOICE_INVALID_IMPORT: ['The import contains invalid or duplicate invoice data. Nothing was changed.', 422],
    NT_INVOICE_INVALID_SELECTION: ['Invalid invoice selection request.', 400],
    NT_INVOICE_WRONG_SOURCE: ['The source must be the confirmed Nextrade LLC Wave business.', 400],
  };
  for (const [key, [message, status]] of Object.entries(known)) if (String(error?.message || '').includes(key)) return invoiceError(message, status);
  if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error?.code)) return invoiceError('NextTrade invoice storage is not installed yet.', 503);
  if (error?.code === '23505') return invoiceError('An invoice identity conflicts with a saved invoice. Nothing was changed.', 409);
  if (['55P03', '57014'].includes(error?.code)) return invoiceError('NextTrade invoices are busy. Reload before retrying.', 503);
  return invoiceError('NextTrade invoices could not be read or saved. Reload before retrying.', 503);
}

export async function listNextradeInvoices(db, body, floor = null) {
  if (!validDate(body.from) || !validDate(body.to) || body.from > body.to) throw invoiceError('Choose valid inclusive from/to dates.');
  const limit = body.limit === undefined ? 100 : body.limit, offset = body.offset === undefined ? 0 : body.offset;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > NEXTRADE_INVOICE_LIMITS.list_limit
    || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000) throw invoiceError('Invalid invoice page.');
  const from = floor && body.from < floor ? floor : body.from;
  if (from > body.to) return { rows: [], has_more: false, limit, offset, from, to: body.to };
  const result = await db.from(TABLE).select(HEADER_COLUMNS).eq('company_id', NEXTRADE_INVOICE_COMPANY)
    .eq('source_business_id', NEXTRADE_INVOICE_BUSINESS).gte('invoice_date', from).lte('invoice_date', body.to)
    .order('invoice_date', { ascending: false }).order('id', { ascending: true }).range(offset, offset + limit);
  if (result.error || !Array.isArray(result.data)) throw databaseError(result.error);
  return { rows: result.data.slice(0, limit).map(nextradeInvoicePolicy), has_more: result.data.length > limit, limit, offset, from, to: body.to };
}

export async function detailNextradeInvoice(db, body, floor = null) {
  if (typeof body.id !== 'string' || !UUID.test(body.id)) throw invoiceError('Supply a valid invoice ID.');
  let query = db.from(TABLE).select(HEADER_COLUMNS + ',line_items')
    .eq('company_id', NEXTRADE_INVOICE_COMPANY).eq('source_business_id', NEXTRADE_INVOICE_BUSINESS)
    .eq('id', body.id);
  if (floor) query = query.gte('invoice_date', floor);
  const result = await query.maybeSingle();
  if (result.error) throw databaseError(result.error);
  if (!result.data || floor && result.data.invoice_date < floor) throw invoiceError('NextTrade invoice not found.', 404);
  const evidence = await loadNextradeInvoicesForCosts(db, [result.data], { floor });
  return { row: nextradeInvoicePolicy(evidence.invoices[0]) };
}

export async function importNextradeInvoices(db, body, actor, floor = null) {
  const parsed = parseNextradeInvoiceRequest(body, floor);
  if (parsed.errors.length || !parsed.invoices.length) throw invoiceError('CSV needs review before import. Nothing was changed.', 422,
    { errors: parsed.errors, warnings: parsed.warnings });
  const result = await db.rpc('hub_import_nextrade_sales_invoices', { p: { actor, floor, invoices: parsed.invoices,
    source_business_id: NEXTRADE_INVOICE_BUSINESS, confirmed_company_name: NEXTRADE_INVOICE_CONFIRMATION } });
  if (result.error) throw databaseError(result.error);
  const data = result.data;
  if (!data || !['inserted', 'updated', 'unchanged'].every(key => Number.isSafeInteger(data[key]) && data[key] >= 0)
    || data.inserted + data.updated + data.unchanged !== parsed.invoices.length || !Array.isArray(data.rows)) {
    throw invoiceError('Import outcome could not be confirmed. Reload the list before retrying.', 503);
  }
  return { ...data, warnings: parsed.warnings };
}

export async function selectNextradeInvoice(db, body, actor, floor = null) {
  if (typeof body.id !== 'string' || !UUID.test(body.id) || typeof body.included !== 'boolean'
    || !Number.isSafeInteger(body.revision) || body.revision < 1 || body.revision >= 2147483647) throw invoiceError('Supply an invoice ID, boolean selection and current revision.');
  const result = await db.rpc('hub_select_nextrade_sales_invoice', { p: { actor, floor, id: body.id, included: body.included, revision: body.revision } });
  if (result.error) throw databaseError(result.error);
  if (!result.data?.row || result.data.row.id !== body.id || result.data.row.included !== body.included
    || !Number.isSafeInteger(result.data.row.revision)) throw invoiceError('Selection could not be confirmed. Reload the invoice.', 503);
  return { ...result.data, row: nextradeInvoicePolicy(result.data.row) };
}

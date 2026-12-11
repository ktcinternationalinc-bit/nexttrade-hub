import { canonical } from './weight-check';
import { buildProfitabilityInboundCosts } from './profitability-inbound-costs';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { validSelectionDate } from './profitability-report-selections-server';
import { inboundBillSnapshot, inboundReceiptBasis, inboundPounds as weight } from './profitability-inbound-evidence';
export { inboundBillSnapshot, inboundReceiptBasis } from './profitability-inbound-evidence';

export const INBOUND_MAPPING_LIMITS = { bytes: 128000, parts: 500, page: 250, rows: 20000 };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SOURCES = new Set(['nextrade-live', 'nextrade-staging']);
const BILL_COLUMNS = 'id,bill_number,vendor_name,bill_date,wave_business_id,bill_type,shipment_direction,release_number,record_status,currency,disputed,validation_status';
const LINE_COLUMNS = 'id,bill_id,line_kind,description,qty,unit,amount,cost_amount';
const obj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = value => value == null ? '' : String(value);
const numeric = value => value === null || value === undefined || value === '' ? null : Number(value);
export const inboundMappingError = (message, status = 400) => Object.assign(new Error(message), { status });
const same = (a, b) => canonical(a) === canonical(b);
const id = value => typeof value === 'string' && value.length > 0 && value.length <= 120 && value === value.trim() && !/[\u0000-\u001f]/.test(value);

export async function readInboundMappingRequest(request, actions = ['list', 'save']) {
  if (Number(request.headers.get('content-length')) > INBOUND_MAPPING_LIMITS.bytes || !request.body) throw inboundMappingError('Cost mapping request is missing or too large.', 413);
  const reader = request.body.getReader(), chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > INBOUND_MAPPING_LIMITS.bytes) { await reader.cancel(); throw inboundMappingError('Cost mapping request is too large.', 413); }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw inboundMappingError('Invalid JSON request.'); }
  if (!obj(body) || !actions.includes(body.action)) throw inboundMappingError('Choose a supported evidence action.');
  return body;
}

export async function readInboundPages(build, name, strict = false) {
  const rows = [];
  const seen = new Set();
  let expected = null;
  while (rows.length < INBOUND_MAPPING_LIMITS.rows) {
    const result = await build(strict ? { count: 'exact' } : undefined).range(rows.length, rows.length + INBOUND_MAPPING_LIMITS.page - 1);
    if (result.error || !Array.isArray(result.data)) throw Object.assign(inboundMappingError(name + ' could not be read. No partial result was used.', 503), { db: result.error });
    if (strict) {
      if (!Number.isSafeInteger(result.count) || result.count < 0 || expected !== null && result.count !== expected
        || rows.length + result.data.length > result.count || !result.data.length && rows.length < result.count)
        throw inboundMappingError(name + ' returned incomplete or changing evidence.', 503);
      if (result.count > INBOUND_MAPPING_LIMITS.rows) throw inboundMappingError(name + ' exceeds the safe read limit.', 413);
      expected = result.count;
      for (const record of result.data) {
        if (record?.id == null || seen.has(record.id)) throw inboundMappingError(name + ' returned missing or duplicate identities.', 503);
        seen.add(record.id);
      }
    }
    rows.push(...result.data);
    if (strict ? rows.length === expected : result.data.length < INBOUND_MAPPING_LIMITS.page) return rows;
  }
  throw inboundMappingError(name + ' exceeds the safe read limit. No partial result was used.', 413);
}

async function byIds(db, table, columns, field, ids, strict = false) {
  const rows = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    rows.push(...await readInboundPages(options => db.from(table).select(columns, options).in(field, batch).order('id'), table, strict));
    if (rows.length > INBOUND_MAPPING_LIMITS.rows) throw inboundMappingError(table + ' exceeds the safe read limit. No partial result was used.', 413);
  }
  return rows;
}

function latest(rows, key, revision) {
  const result = new Map();
  for (const row of rows) {
    const existing = result.get(key(row));
    if (!Number.isSafeInteger(row[revision]) || row[revision] < 1) throw inboundMappingError('Invalid stored cost evidence version.', 503);
    if (existing?.[revision] === row[revision] && !same(existing, row)) throw inboundMappingError('Conflicting stored cost evidence versions.', 503);
    if (!existing || row[revision] > existing[revision]) result.set(key(row), row);
  }
  return result;
}

export function visibleBill(bill, floor) {
  return !!bill && (!bill.wave_business_id || bill.wave_business_id === US_WAVE_BUSINESS_ID)
    && validSelectionDate(bill.bill_date) && (!floor || bill.bill_date >= floor);
}

// Exported for the automatic linker: the same eligibility the manual save checks.
export function usableBill(bill, line) {
  const total = numeric(line?.cost_amount ?? line?.amount);
  return bill?.record_status === 'active' && bill.disputed !== true && bill.currency === 'USD' && line?.line_kind === 'charge'
    && total !== null && total >= 0 && Number.isSafeInteger(Math.round(total * 100));
}

export function prepareInboundMappingEvidence({ versions = [], parts = [], bills = [], lines = [], receiptVersions = [], source, floor = null }) {
  if (!SOURCES.has(source) || (floor !== null && !validSelectionDate(floor))) throw inboundMappingError('Source or history scope could not be verified.', 503);
  const billMap = new Map(bills.filter(b => visibleBill(b, floor)).map(b => [b.id, b]));
  const lineMap = new Map(lines.map(line => [line.id, line]));
  const current = latest(versions, row => row.bill_line_id, 'revision');
  const receiptMap = latest(receiptVersions.filter(r => r.source === source), row => row.receipt_id, 'version_no');
  const receipts = [], bases = new Map();
  for (const row of receiptMap.values()) {
    const validIdentity = row.data?.source === row.source && string(row.data?.id) === row.receipt_id;
    const receipt = validIdentity ? { ...row.data, state: row.state } : { source: row.source, id: row.receipt_id, state: 'unknown', read_complete: false, logs: [] };
    receipts.push(receipt);
    try { bases.set(row.receipt_id, inboundReceiptBasis(receipt)); } catch { /* Unready receipts remain visible but cannot authorize costs. */ }
  }
  const mappings = [], allocations = [];
  for (const version of current.values()) {
    if (version.source !== source) continue;
    const bill = billMap.get(version.bill_id), line = lineMap.get(version.bill_line_id);
    if (!bill) continue; // Payroll and history filtering must happen before calling this helper.
    const flags = [];
    if (!line || line.bill_id !== bill.id || !usableBill(bill, line)) flags.push('bill_not_eligible');
    if (!line || !same(version.bill_snapshot, inboundBillSnapshot(bill, line))) flags.push('bill_source_changed');
    const rows = parts.filter(part => part.version_id === version.id);
    const views = rows.map(part => {
      const receipt = receiptMap.get(part.receipt_id), basis = bases.get(part.receipt_id);
      const partFlags = flags.slice();
      if (!basis || !same(part.receipt_basis, basis)) partFlags.push('receipt_source_changed');
      allocations.push({ id: part.id, source, receipt_id: part.receipt_id, bill_id: bill.id, bill_line_id: version.bill_line_id,
        component: 'inbound_trucking', currency: 'USD', amount_cents: Number(part.amount_cents), covered_weight_lb: part.covered_weight_lb,
        coverage_kind: part.coverage_kind, bill_status: bill.disputed ? 'disputed' : bill.record_status !== 'active' ? 'void' : bill.validation_status === 'validated' ? 'validated' : 'unreviewed',
        approved: partFlags.length === 0, receipt_hash: receipt?.content_hash || part.receipt_hash, bill_hash: version.source_hash,
        bill_line_split: { version: 1, split_id: part.receipt_id, source_total_cents: Number(version.source_total_cents), source_hash: version.source_hash } });
      return { ...part, flags: partFlags, current_receipt_version: receipt?.version_no || null, current_receipt_hash: receipt?.content_hash || null };
    });
    mappings.push({ ...version, flags, parts: views, retired: rows.length === 0 });
  }
  const calculated = buildProfitabilityInboundCosts({ receipts, allocations });
  return { source, mappings, receipts, calculated, receipt_population: 'stored_receipts_only', warehouse_read: false };
}

export async function loadInboundMappingEvidence(db, { source, floor = null, strict = false }) {
  let versions;
  try { versions = await readInboundPages(options => db.from('pnl_inbound_cost_versions').select('*', options).order('bill_line_id').order('revision', { ascending: false }), 'Inbound cost mappings', strict); }
  catch (error) {
    if (['42P01', 'PGRST205'].includes(error.db?.code)) throw inboundMappingError('Receipt cost mappings are not installed. Existing profitability is unchanged.', 503);
    throw error;
  }
  // Latest is global: selecting a source first could resurrect a superseded mapping.
  const current = [...latest(versions, row => row.bill_line_id, 'revision').values()].filter(row => row.source === source);
  const parts = await byIds(db, 'pnl_inbound_cost_parts', '*', 'version_id', current.map(row => row.id), strict);
  const bills = await readInboundPages(options => db.from('vendor_bills').select(BILL_COLUMNS, options).order('id'), 'Bills', strict);
  const visible = bills.filter(bill => visibleBill(bill, floor));
  const lines = await byIds(db, 'vendor_bill_lines', LINE_COLUMNS, 'bill_id', visible.map(bill => bill.id), strict);
  const receiptVersions = await readInboundPages(options => db.from('wc_receipt_versions').select('id,source,receipt_id,version_no,content_hash,state,data,fetched_at', options)
    .eq('source', source).order('receipt_id').order('version_no', { ascending: false }), 'Stored warehouse receipts', strict);
  return { ...prepareInboundMappingEvidence({ versions: current, parts, bills: visible, lines, receiptVersions, source, floor }), bills: visible, lines, receiptVersions };
}

export async function listInboundCostMappings(db, body, scope) {
  if (!validSelectionDate(body.from) || !validSelectionDate(body.to) || body.from > body.to || body.from < '2019-01-01'
    || Date.parse(body.to) - Date.parse(body.from) > 3660 * 86400000) throw inboundMappingError('Choose a valid reporting period.');
  const result = await loadInboundMappingEvidence(db, scope);
  const from = scope.floor && scope.floor > body.from ? scope.floor : body.from;
  const bills = result.bills.filter(bill => bill.bill_date >= from && bill.bill_date <= body.to);
  const billMap = new Map(bills.map(bill => [bill.id, bill]));
  const mappingByLine = new Map(result.mappings.map(m => [m.bill_line_id, m]));
  const lines = result.lines.filter(line => billMap.has(line.bill_id) && (line.line_kind === 'charge' || mappingByLine.has(line.id)))
    .map(line => ({ ...line, bill: billMap.get(line.bill_id), snapshot: inboundBillSnapshot(billMap.get(line.bill_id), line),
      eligible: usableBill(billMap.get(line.bill_id), line), mapping: mappingByLine.get(line.id) || null }));
  const currentReceipts = latest(result.receiptVersions, row => row.receipt_id, 'version_no');
  return { installed: true, source: scope.source, from, to: body.to, lines,
    receipts: result.receipts.map(receipt => ({ ...receipt, version_no: currentReceipts.get(receipt.id)?.version_no,
      content_hash: currentReceipts.get(receipt.id)?.content_hash })), receipt_population: result.receipt_population, warehouse_read: false };
}

export async function saveInboundCostMapping(db, body, { source, floor = null, userId }) {
  if (!UUID.test(body.bill_line_id || '') || !UUID.test(userId || '') || !Number.isSafeInteger(body.revision) || body.revision < 0
    || body.revision >= 2147483647 || !obj(body.bill_snapshot) || !Array.isArray(body.parts) || body.parts.length > INBOUND_MAPPING_LIMITS.parts
    || typeof body.reason !== 'string' || body.reason.trim().length < 5 || body.reason.trim().length > 1000
    || !SOURCES.has(source) || (floor !== null && !validSelectionDate(floor))) throw inboundMappingError('Choose a bill line, reviewed allocation and a reason.');
  const seen = new Set();
  const parts = body.parts.map(part => {
    if (!obj(part) || !id(part.receipt_id) || seen.has(part.receipt_id) || !Number.isSafeInteger(part.receipt_version) || part.receipt_version < 1
      || !id(part.receipt_hash) || !Number.isSafeInteger(part.amount_cents) || part.amount_cents < 0
      || weight(part.covered_weight_lb) === null || !['full_receipt', 'partial_weight'].includes(part.coverage_kind)) throw inboundMappingError('Check each receipt, covered pounds and amount.');
    seen.add(part.receipt_id);
    return { receipt_id: part.receipt_id, receipt_version: part.receipt_version, receipt_hash: part.receipt_hash, amount_cents: part.amount_cents,
      covered_weight_lb: weight(part.covered_weight_lb), coverage_kind: part.coverage_kind };
  });
  // db MUST be payroll-filtered. Resolve IDs again for mutations, not only for pickers.
  const lines = await byIds(db, 'vendor_bill_lines', LINE_COLUMNS, 'id', [body.bill_line_id]);
  const line = lines.find(row => row.id === body.bill_line_id);
  const bills = line ? await byIds(db, 'vendor_bills', BILL_COLUMNS, 'id', [line.bill_id]) : [];
  const bill = bills.find(row => row.id === line?.bill_id);
  if (!visibleBill(bill, floor)) throw inboundMappingError('Bill line not found.', 404);
  if (parts.length && (!usableBill(bill, line) || !same(body.bill_snapshot, inboundBillSnapshot(bill, line)))) throw inboundMappingError('Bill changed or is not eligible. Refresh before saving.', 409);
  const result = await db.rpc('hub_save_pnl_inbound_cost_mapping', { p: { bill_line_id: line.id, revision: body.revision,
    source, bill_snapshot: body.bill_snapshot, parts, actor: userId, floor, reason: body.reason.trim() } });
  if (result.error) {
    const code = string(result.error.message).match(/INBOUND_[A-Z_]+/)?.[0];
    if (code === 'INBOUND_NOT_FOUND' || code === 'INBOUND_FORBIDDEN') throw inboundMappingError('Bill line not found.', 404);
    if (code) throw inboundMappingError('Allocation was not saved (' + code + '). Refresh and check the source amounts and covered pounds.', 409);
    throw inboundMappingError('Allocation could not be saved. No success was confirmed; refresh before retrying.', 503);
  }
  const saved = result.data, version = saved?.version;
  if (!obj(version) || !UUID.test(version.id || '') || version.bill_id !== bill.id || version.bill_line_id !== line.id
    || version.revision !== body.revision + 1 || version.source !== source || version.actor_id !== userId
    || !Array.isArray(saved.parts) || saved.parts.length !== parts.length) {
    throw inboundMappingError('Save confirmation could not be verified. Refresh before retrying; the mapping may have been saved.', 503);
  }
  return result.data;
}

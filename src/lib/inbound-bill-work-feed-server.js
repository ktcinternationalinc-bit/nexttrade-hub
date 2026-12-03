import { inboundBillWorkItems } from './inbound-bill-work-feed';
import { prepareInboundMappingEvidence } from './profitability-inbound-mappings-server';
import { inboundReceiptBasis } from './profitability-inbound-evidence';
import { validSelectionDate } from './profitability-report-selections-server';
import { canonical, normRef, proposeLinks } from './weight-check';
import { receiptHash, sha } from './weight-check-server';
import { US_WAVE_BUSINESS_ID } from './business-of';

export const INBOUND_WORK_FEED_PERMISSIONS = ['pnl.view', 'pnl.view_margin', 'pnl.view_revenue',
  'accounting.view_totals', 'bills.weight_check.view', 'pnl.edit_costs', 'bills.manage', 'bills.weight_check.validate'];
export const INBOUND_WORK_FEED_LIMITS = { rows: 20000, page: 250, batch: 100, bytes: 8000000 };
const SOURCES = new Set(['nextrade-live', 'nextrade-staging']);
const BILL_COLUMNS = 'id,bill_number,vendor_name,bill_date,wave_business_id,bill_type,shipment_direction,release_number,other_reference,record_status,currency,disputed,validation_status';
const LINE_COLUMNS = 'id,bill_id,line_kind,description,qty,unit,amount,cost_amount';
const VERSION_COLUMNS = 'id,bill_id,bill_line_id,revision,source,source_hash,source_total_cents,bill_snapshot';
const PART_COLUMNS = 'id,version_id,receipt_id,receipt_basis,receipt_hash,amount_cents,covered_weight_lb,coverage_kind';
const RECEIPT_COLUMNS = 'id,source,receipt_id,version_no,content_hash,state,data,fetched_at';
const list = value => Array.isArray(value) ? value : [];
const key = (source, id) => source + '|' + id;
const text = value => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
const identity = value => !!text(value) && text(value).length <= 120 && !/[\u0000-\u001f]/.test(text(value));
const short = value => text(value).slice(0, 160);
const units = value => Number.isFinite(value) && value >= 0 ? Math.round(value * 1000000) : null;

export function inboundWorkFeedError(message, status = 503, setupNeeded = false) {
  return Object.assign(new Error(message), { status, inboundWorkFeedSafe: true, setupNeeded });
}

export function inboundWorkFeedUnavailable(error, { scopeInvalidated = false } = {}) {
  const safe = error?.inboundWorkFeedSafe === true;
  return { ok: false, installed: safe && error.setupNeeded ? false : null, setup_needed: safe && error.setupNeeded === true,
    unavailable: true, stale: true, read_complete: false, candidate_search_complete: false, scope_invalidated: scopeInvalidated === true,
    source: null, scope: null, snapshot: null, receipt_population: 'stored_receipts_only', warehouse_read: false,
    tasks: [], backfill: [], skipped: [], coverage: [], verified_receipt_keys: [], resolvable_receipt_keys: [], totals: null,
    error: safe ? error.message : 'Inbound bill evidence could not be verified. No resolution was confirmed.' };
}

async function pages(build, budget = { used: 0 }) {
  const out = [];
  for (let offset = 0; ; ) {
    const size = Math.min(INBOUND_WORK_FEED_LIMITS.page, INBOUND_WORK_FEED_LIMITS.rows - budget.used + 1);
    let result;
    try { result = await build().range(offset, offset + size - 1); }
    catch { throw inboundWorkFeedError('Inbound bill evidence could not be read. No resolution was confirmed.'); }
    if (result?.error) {
      const missing = ['42P01', 'PGRST205', '42703', 'PGRST204'].includes(result.error.code);
      throw inboundWorkFeedError(missing ? 'Inbound bill evidence needs database setup. No resolution was confirmed.'
        : 'Inbound bill evidence could not be read. No resolution was confirmed.', 503, missing);
    }
    if (!Array.isArray(result?.data)) throw inboundWorkFeedError('Inbound bill evidence is incomplete. No resolution was confirmed.');
    budget.used += result.data.length;
    if (budget.used > INBOUND_WORK_FEED_LIMITS.rows) throw inboundWorkFeedError('Inbound bill evidence exceeds the safe read limit. No partial feed was returned.', 413);
    out.push(...result.data);
    if (result.data.length < size) return out;
    offset += size;
  }
}

async function byIds(db, table, columns, field, ids) {
  const out = [], budget = { used: 0 };
  // Even an empty population probes the table; missing SQL is not an empty feed.
  for (let offset = 0; offset < Math.max(1, ids.length); offset += INBOUND_WORK_FEED_LIMITS.batch) {
    out.push(...await pages(() => db.from(table).select(columns)
      .in(field, ids.slice(offset, offset + INBOUND_WORK_FEED_LIMITS.batch)).order('id'), budget));
  }
  return out;
}

function latest(rows, field, revision) {
  const out = new Map(), seen = new Map();
  for (const row of rows) {
    if (!row || !identity(row[field]) || !Number.isSafeInteger(row[revision]) || row[revision] < 1) {
      throw inboundWorkFeedError('Stored inbound evidence identity could not be verified.');
    }
    const k = text(row[field]), versionKey = JSON.stringify([k, row[revision]]);
    if (seen.has(versionKey) && canonical(seen.get(versionKey)) !== canonical(row)) throw inboundWorkFeedError('Stored inbound evidence conflicts.');
    seen.set(versionKey, row);
    if (!out.has(k) || row[revision] > out.get(k)[revision]) out.set(k, row);
  }
  return out;
}

async function readEvidence(db, { source, floor }) {
  // Select latest globally before narrowing source; never revive an old mapping.
  const versions = await pages(() => db.from('pnl_inbound_cost_versions').select(VERSION_COLUMNS).order('id'));
  const current = [...latest(versions, 'bill_line_id', 'revision').values()].filter(row => row.source === source);
  const parts = await byIds(db, 'pnl_inbound_cost_parts', PART_COLUMNS, 'version_id', current.map(row => row.id));
  const bills = await pages(() => {
    let query = db.from('vendor_bills').select(BILL_COLUMNS)
      .or('wave_business_id.is.null,wave_business_id.eq.' + US_WAVE_BUSINESS_ID).order('id');
    if (floor) query = query.gte('bill_date', floor);
    return query;
  });
  const visible = bills.filter(bill => validSelectionDate(bill.bill_date) && (!floor || bill.bill_date >= floor)
    && (!bill.wave_business_id || bill.wave_business_id === US_WAVE_BUSINESS_ID));
  const lines = await byIds(db, 'vendor_bill_lines', LINE_COLUMNS, 'bill_id', visible.map(bill => bill.id));
  const receiptVersions = await pages(() => db.from('wc_receipt_versions').select(RECEIPT_COLUMNS).eq('source', source).order('id'));
  return { versions, current, parts, bills: visible, lines, receiptVersions };
}

function receiptProblem(row, source) {
  const receipt = row.data;
  if (row.source !== source || receipt?.source !== source || text(receipt?.id) !== text(row.receipt_id)) return 'receipt_identity_unverified';
  if (typeof row.content_hash !== 'string' || receiptHash(receipt) !== row.content_hash) return 'receipt_hash_unverified';
  if (row.state !== 'present' || receipt.state !== 'present' || receipt.read_complete !== true) return 'receipt_not_ready';
  if (!Array.isArray(receipt.logs) || !Number.isSafeInteger(Number(receipt.log_count))
    || Number(receipt.log_count) !== receipt.logs.length
    || receipt.logs.some(log => text(log?.scan_in_inventory_id) !== text(receipt.id))) return 'receipt_not_ready';
  const items = receipt.logs.reduce((n, log) => n + list(log.items).length, 0);
  if (receipt.item_count != null && (!Number.isSafeInteger(Number(receipt.item_count)) || Number(receipt.item_count) !== items)) return 'receipt_not_ready';
  try { inboundReceiptBasis(receipt); } catch { return 'receipt_not_ready'; }
  return null;
}

function descriptionMatches(description, receipt) {
  if (typeof description !== 'string') return false;
  const refs = [receipt.reference_number, receipt.info?.cgt_reference, receipt.info?.container_trailer_number, receipt.nexpac_bill];
  return refs.some(ref => {
    const raw = text(ref), normalized = normRef(raw);
    if (raw.length > 160 || normalized.length < 4) return false;
    const tokens = raw.toUpperCase().match(/[A-Z0-9]+/g);
    return tokens?.length && new RegExp('(?:^|[^A-Z0-9])' + tokens.join('[^A-Z0-9]*') + '(?:$|[^A-Z0-9])').test(description.toUpperCase());
  });
}

function candidateBills(receipt, bills, linesByBill, linked) {
  return bills.filter(bill => bill.record_status === 'active' && bill.currency === 'USD' && bill.disputed !== true
    && !linked.has(bill.id) && (proposeLinks(bill, [receipt]).candidates.length > 0
      || list(linesByBill.get(bill.id)).some(line => line.line_kind === 'charge' && descriptionMatches(line.description, receipt))))
    .map(bill => ({ bill_id: bill.id, bill_number: short(bill.bill_number) || null, vendor: short(bill.vendor_name) || null }))
    .sort((a, b) => a.bill_id.localeCompare(b.bill_id));
}

// db must already be payroll-filtered and scope must come from verified server
// permissions. No network, mutations, automatic warehouse checks or absence policy.
export async function loadInboundBillWorkFeed(db, { source, userId, floor = null, payrollExcluded }) {
  if (!SOURCES.has(source) || !identity(userId) || (floor !== null && !validSelectionDate(floor)) || typeof payrollExcluded !== 'boolean') {
    throw inboundWorkFeedError('Inbound bill scope could not be verified.');
  }
  const started = new Date().toISOString(), scope = { user_id: userId, history_floor: floor, payroll_excluded: payrollExcluded };
  scope.key = sha({ ...scope, source, policy: 'inbound-work-feed-v1' });
  const input = await readEvidence(db, { source, floor });
  const receiptRows = latest(input.receiptVersions, 'receipt_id', 'version_no');
  const billMap = new Map(input.bills.map(bill => [bill.id, bill])), linesByBill = new Map(), linked = new Map(), blocked = new Map();
  const lineMap = new Map(input.lines.map(line => [line.id, line]));
  for (const line of input.lines) {
    if (!linesByBill.has(line.bill_id)) linesByBill.set(line.bill_id, []);
    linesByBill.get(line.bill_id).push(line);
  }
  for (const version of input.current) for (const part of input.parts.filter(part => part.version_id === version.id)) {
    const k = key(source, part.receipt_id);
    if (!linked.has(k)) linked.set(k, new Set());
    linked.get(k).add(version.bill_id);
    // An inaccessible bill must not silently turn an existing mapping into zero.
    if (!billMap.has(version.bill_id) || lineMap.get(version.bill_line_id)?.bill_id !== version.bill_id) blocked.set(k, 'coverage_evidence_unavailable');
  }
  const allowed = new Map(), facts = {}, candidates = {}, candidateSearch = {}, skipped = new Map();
  for (const [id, row] of receiptRows) {
    const date = text(row.data?.receipt_date).slice(0, 10);
    // Unknown/out-of-window receipt dates never expand a restricted history scope.
    if (floor && (!validSelectionDate(date) || date < floor)) continue;
    const k = key(source, id), reason = receiptProblem(row, source) || (!validSelectionDate(date) ? 'receipt_date_unverified' : null) || blocked.get(k);
    allowed.set(k, row);
    if (reason) {
      skipped.set(k, { key: k, source, receipt_id: id, state: 'cannot_assess', reason });
      continue;
    }
    const receipt = row.data;
    facts[k] = { date, reference: short(receipt.reference_number || receipt.info?.cgt_reference || receipt.nexpac_bill),
      bonded: [true, 1, '1'].includes(receipt.is_bonded_order) ? true : [false, 0, '0'].includes(receipt.is_bonded_order) ? false : null };
    candidates[k] = candidateBills(receipt, input.bills, linesByBill, linked.get(k) || new Set());
    // Exhaustive absence is deliberately unavailable: reference searches only
    // establish positive suggestions, even when every authorized page was read.
    candidateSearch[k] = { authorized: true, complete: false };
  }
  const evidence = prepareInboundMappingEvidence({ ...input, source, floor });
  const rows = evidence.calculated.receipts.filter(row => allowed.has(key(source, row.receipt_id)) && !skipped.has(key(source, row.receipt_id)));
  const work = inboundBillWorkItems({ ...evidence.calculated, receipts: rows }, { facts, candidates, candidate_search: candidateSearch });
  for (const row of work.skipped) {
    const k = key(source, row.receipt_id);
    skipped.set(k, { ...row, key: k, reason: row.reason === 'incomplete_candidate_search' ? row.reason : 'coverage_evidence_unverified' });
  }
  const coverage = [], resolvable = [];
  for (const row of rows) {
    const k = key(source, row.receipt_id), reason = skipped.get(k)?.reason;
    if (reason && reason !== 'incomplete_candidate_search') continue;
    if (!row.weight_complete || row.state !== 'present' || !row.read_complete || row.allocations.some(part => !part.applied)) continue;
    const nonexempt = row.shares.filter(share => !share.exempt);
    if (!nonexempt.length || nonexempt.some(share => units(share.source_scanned_weight_lb) === null || units(share.remaining_estimate_weight_lb) === null)) continue;
    const pounds = nonexempt.reduce((n, share) => n + share.source_scanned_weight_lb, 0);
    const remaining = nonexempt.reduce((n, share) => n + share.remaining_estimate_weight_lb, 0);
    const covered = units(remaining) === 0 && row.allocations.length > 0;
    const review = row.allocations.some(part => part.bill_status !== 'validated');
    const raw = allowed.get(k);
    coverage.push({ key: k, source, receipt_id: row.receipt_id, receipt_version: raw.version_no, receipt_hash: raw.content_hash,
      receipt_fetched_at: raw.fetched_at || null, state: covered ? review ? 'needs_review' : 'covered' : 'uncovered',
      review_required: review, source_scanned_weight_lb: pounds, covered_weight_lb: pounds - remaining,
      remaining_estimate_weight_lb: remaining, remaining_estimate_cents: nonexempt.reduce((n, share) => n + share.remaining_estimate_cents, 0),
      can_resolve: covered && !skipped.has(k) });
    if (covered && !skipped.has(k)) resolvable.push(k);
  }
  function task(item) {
    const candidateIds = item.candidate_bills.map(bill => bill.bill_id);
    return { ...item,
      issue: 'Load ' + item.receipt.id + ': ' + item.detail + '. Stored receipt costing retains ' + item.amount
        + '. Referenced bills may belong to this load; review them before allocating.',
      target: { kind: 'inbound_cost_mapping', source, receipt_id: item.receipt.id, candidate_bill_ids: candidateIds },
      steps: ['Open the referenced bill line in the inbound cost mapping editor.',
        'Confirm the bill belongs to this load and review the original receipt pounds.',
        'Enter the reviewed allocation and reason, then save explicitly. Return and refresh this feed.'],
      todo: 'Review the candidate bill and map its inbound cost to load ' + item.receipt.id + '.' };
  }
  // Optimistic consistency check: changed evidence returns unavailable, never a
  // disappearing task or a confirmed resolution based on mixed query snapshots.
  const again = await readEvidence(db, { source, floor });
  if (canonical(input) !== canonical(again)) throw inboundWorkFeedError('Inbound bill evidence changed during the read. Refresh before resolving work.');
  const snapshot = { id: sha({ scope: scope.key, evidence: input }), source, scope_key: scope.key, read_started_at: started,
    read_finished_at: new Date().toISOString(), receipt_population: 'stored_receipts_only', warehouse_read: false, as_of_snapshot: true };
  return { ok: true, installed: true, setup_needed: false, unavailable: false, stale: false, read_complete: true, scope_invalidated: false,
    candidate_search_complete: false, source, scope, snapshot, receipt_population: 'stored_receipts_only', warehouse_read: false,
    tasks: work.items.map(task), backfill: work.backfill.map(task), skipped: [...skipped.values()].sort((a, b) => a.key.localeCompare(b.key)),
    coverage, verified_receipt_keys: coverage.map(row => row.key), resolvable_receipt_keys: resolvable, totals: work.totals };
}

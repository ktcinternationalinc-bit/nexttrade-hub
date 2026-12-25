import crypto from 'crypto';
import { inboundBillWorkItems } from './inbound-bill-work-feed';
import { prepareInboundMappingEvidence } from './profitability-inbound-mappings-server';
import { inboundReceiptBasis } from './profitability-inbound-evidence';
import { validSelectionDate } from './profitability-report-selections-server';
import { billUnit, canonical, normRef, proposeLinks } from './weight-check';
import { descriptionNamesNameDate, nameDateReference } from './inbound-reference-match';
import { receiptHash, sha } from './weight-check-server';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { acctAccess } from './accounting-access';
import { userHasPermission } from './server-permissions';

export const INBOUND_WORK_FEED_PERMISSIONS = ['pnl.view', 'pnl.view_margin', 'pnl.view_revenue',
  'accounting.view_totals', 'bills.weight_check.view', 'pnl.edit_costs', 'bills.manage', 'bills.weight_check.validate'];
// Two tiers, decided only on the server (follow-up to 6281c663; Max, 3 Dec: "put it
// high on the feed for that person"):
//   mapping  KTC + all eight switches: the full item, dollars included, opens the cost mapping editor.
//   intake   KTC + Bills: Manage + Warehouse check: View: the same loads with no dollars, no
//            release numbers and no mapping data; it opens Bills, never the mapping editor.
// Warehouse check: View is the existing switch that already shows a bill user the load id,
// reference, receipt date and scanned pounds. Nothing here grants or changes a permission.
export const INBOUND_WORK_FEED_INTAKE_PERMISSIONS = ['bills.manage', 'bills.weight_check.view'];
export const INBOUND_WORK_FEED_TIERS = ['mapping', 'intake'];
export function inboundWorkFeedTier(ctx) {
  if (!ctx || !ctx.role || ctx.readError || !acctAccess(ctx.isSuperAdmin, ctx.mp, ctx.role, 'ktc').access) return null;
  if (INBOUND_WORK_FEED_PERMISSIONS.every(permission => userHasPermission(ctx, permission))) return 'mapping';
  return INBOUND_WORK_FEED_INTAKE_PERMISSIONS.every(permission => userHasPermission(ctx, permission)) ? 'intake' : null;
}
// Max, 5 Dec 2026 ("This should be an automated process"): the words on a load whose
// reference no entered bill line names yet. The Hub links it by itself (inbound-autolink-server.js).
export const INBOUND_AUTOLINK_WAITING = 'No trucking bill names this load yet — the Hub links it by itself when the bill arrives.';
export const INBOUND_WORK_FEED_LIMITS ={ rows: 20000, page: 250, batch: 100, bytes: 8000000 };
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

// Which payroll rows are left out for this person, as one opaque value. "Payroll
// is excluded" alone is not a scope: a bill that becomes payroll later narrows
// what the person may see without changing that yes/no. Keyed with a server
// secret, so the value cannot be used to test whether a known bill is in the set.
// null = nothing is excluded (the super admin).
export function inboundPayrollScopeKey(payroll, secret = process.env.SUPABASE_SERVICE_ROLE_KEY) {
  const sets = payroll && !payroll.error && payroll.pay && typeof payroll.pay === 'object'
    ? [payroll.pay.ids, payroll.pay.packages, payroll.pay.recurring] : null;
  if (!sets || sets.some(set => !set || typeof set !== 'object' || Array.isArray(set))) throw inboundWorkFeedError('Payroll scope could not be verified.');
  if (payroll.isSuper === true) return null;
  const lines = payroll.canSeeLines === true ? null : payroll.lines?.ids;
  if (typeof secret !== 'string' || !secret || (payroll.canSeeLines !== true && (!lines || typeof lines !== 'object' || Array.isArray(lines)))) {
    throw inboundWorkFeedError('Payroll scope could not be verified.');
  }
  const ids = set => Object.keys(set).map(String).sort();
  return crypto.createHmac('sha256', secret).update(canonical({ policy: 'inbound-payroll-scope-v1', bills: ids(sets[0]), packages: ids(sets[1]),
    recurring: ids(sets[2]), lines: lines ? ids(lines) : null })).digest('hex');
}

// The one place a scope and its key are built, so a failed read can still say
// which verified scope it failed under. payrollScopeKey is part of the key only;
// it is never returned.
export function inboundWorkFeedScope({ source, userId, floor = null, payrollExcluded, payrollScopeKey = null, tier = 'mapping', subjectId = null }) {
  if (!SOURCES.has(source) || !identity(userId) || (floor !== null && !validSelectionDate(floor)) || typeof payrollExcluded !== 'boolean'
    || (payrollExcluded ? typeof payrollScopeKey !== 'string' || !/^[0-9a-f]{64}$/.test(payrollScopeKey) : payrollScopeKey !== null)
    || !INBOUND_WORK_FEED_TIERS.includes(tier) || (subjectId !== null && (typeof subjectId !== 'string' || !identity(subjectId) || subjectId === userId))) {
    throw inboundWorkFeedError('Inbound bill scope could not be verified.');
  }
  const scope = { user_id: userId, history_floor: floor, payroll_excluded: payrollExcluded, tier, subject_id: subjectId };
  scope.key = sha({ ...scope, source, payroll_scope: payrollScopeKey, policy: 'inbound-work-feed-v3' });
  return scope;
}

// scope + source are given only when the caller's scope was verified before and
// after the failed read. The browser may keep an earlier list only under that
// same scope; a failure that names no scope is always scope_invalidated.
export function inboundWorkFeedUnavailable(error, { scopeInvalidated = false, source = null, scope = null } = {}) {
  const safe = error?.inboundWorkFeedSafe === true;
  const known = scopeInvalidated !== true && SOURCES.has(source) && !!scope && typeof scope.key === 'string' && !!scope.key;
  return { ok: false, installed: safe && error.setupNeeded ? false : null, setup_needed: safe && error.setupNeeded === true,
    unavailable: true, stale: true, read_complete: false, candidate_search_complete: false, scope_invalidated: !known,
    source: known ? source : null, scope: known ? { ...scope } : null, snapshot: null, receipt_population: 'stored_receipts_only', warehouse_read: false,
    tier: null, read_only: known && scope.subject_id !== null, receipt_coverage: null,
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

// Exported for the automatic linker (inbound-autolink-server.js): the same readiness rule.
export function receiptProblem(row, source) {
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

// The one "this text names that reference" rule: the reference's letters and digits, in
// order, as a whole token (separators between them may differ or be absent). Shared with
// the automatic linker, which asks for at least 6 characters.
export function descriptionNamesReference(description, ref, minLength = 4) {
  if (typeof description !== 'string') return false;
  const raw = text(ref), normalized = normRef(raw);
  if (raw.length > 160 || normalized.length < minLength) return false;
  const tokens = raw.toUpperCase().match(/[A-Z0-9]+/g);
  return !!tokens?.length && new RegExp('(?:^|[^A-Z0-9])' + tokens.join('[^A-Z0-9]*') + '(?:$|[^A-Z0-9])').test(description.toUpperCase());
}

// Max, 6 Dec: a load whose reference is a name + a date ("Synergy El Paso - 7/16/2026") is named by a line that has the same
// date and the same name words in any order or date style ("07/16/26 - Synergy - El Paso"). inbound-reference-match.js.
export function descriptionNamesLoad(description, ref, minLength = 4) {
  return descriptionNamesReference(description, ref, minLength) || descriptionNamesNameDate(description, nameDateReference(ref));
}

function descriptionMatches(description, receipt) {
  const refs = [receipt.reference_number, receipt.info?.cgt_reference, receipt.info?.container_trailer_number, receipt.nexpac_bill];
  return refs.some(ref => descriptionNamesLoad(description, ref));
}

// Max, 5 Dec: NexPac product bills (paper / chemicals by LBS or YDS plus "Commission
// 12.5%") were offered as "may be for this load" because the receipt carries the NexPac
// bill number. A bill is a product bill only when it has lines and EVERY line is a goods
// line (kind item / product / commission, a "commission" line, or priced by weight or
// length) and no line speaks of freight or trucking. Unsure = not a product bill.
const FREIGHT_WORDS = /\b(freight|truck|trucks|trucking|trucker|haul|hauling|cartage|drayage|transport|transportation|delivery|carrier|kronos)\b/i;
export function productOnlyBill(bill, lines) {
  if (!Array.isArray(lines) || !lines.length || ['trucking', 'shipping'].includes(text(bill?.bill_type).toLowerCase())) return false;
  return lines.every(line => !FREIGHT_WORDS.test(text(line?.description))
    && (['item', 'product', 'commission'].includes(line?.line_kind) || /\bcommission\b/i.test(text(line?.description))
      || ['weight', 'length'].includes(billUnit(line?.unit).kind)));
}

export function candidateBills(receipt, bills, linesByBill, linked) {
  // A charge line naming the load always stays (exact description match). A header
  // reference match stays unless the bill is a product bill (productOnlyBill).
  // Max 24 Dec 2026: by its reference a load that came IN is offered inbound bills (or bills with no direction yet), never one marked Outbound / Operational.
  return bills.filter(bill => bill.record_status === 'active' && bill.currency === 'USD' && bill.disputed !== true
    && !linked.has(bill.id) && (list(linesByBill.get(bill.id)).some(line => line.line_kind === 'charge' && descriptionMatches(line.description, receipt))
      || (!['outbound', 'operational'].includes(bill.shipment_direction) && proposeLinks(bill, [receipt]).candidates.length > 0 && !productOnlyBill(bill, list(linesByBill.get(bill.id))))))
    .map(bill => ({ bill_id: bill.id, bill_number: short(bill.bill_number) || null, vendor: short(bill.vendor_name) || null }))
    .sort((a, b) => a.bill_id.localeCompare(b.bill_id));
}

// db must already be payroll-filtered and scope must come from verified server
// permissions. No network, mutations, automatic warehouse checks or absence policy.
// tier and subjectId come only from the route's verified permissions. subjectId set
// means a manager is looking at that person's feed: everything comes back read only.
export async function loadInboundBillWorkFeed(db, { source, userId, floor = null, payrollExcluded, payrollScopeKey = null, tier = 'mapping', subjectId = null }) {
  const scope = inboundWorkFeedScope({ source, userId, floor, payrollExcluded, payrollScopeKey, tier, subjectId });
  const mapping = tier === 'mapping', readOnly = subjectId !== null;
  const started = new Date().toISOString();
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
  const allowed = new Map(), facts = {}, candidates = {}, candidateSearch = {}, skipped = new Map(), waiting = new Set();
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
    // Max, 5 Dec: the Hub links a load to its trucking bill line by itself
    // (inbound-autolink-server.js). Said only when it could: a usable reference, no
    // mapping on the load yet, and no entered bill line names the reference.
    const ref = text(receipt.reference_number);
    if (normRef(ref).length >= 6 && !linked.get(k)?.size && !input.lines.some(line => descriptionNamesLoad(line.description, ref, 6))) waiting.add(k);
    // Exhaustive absence is deliberately unavailable: reference searches only
    // establish positive suggestions, even when every authorized page was read.
    // So an empty result gives a named bill_review task, never bill_missing.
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
      remaining_estimate_weight_lb: remaining,
      // Estimate dollars are profitability data: mapping tier only.
      ...(mapping ? { remaining_estimate_cents: nonexempt.reduce((n, share) => n + share.remaining_estimate_cents, 0) } : {}),
      can_resolve: covered && !skipped.has(k) });
    if (covered && !skipped.has(k)) resolvable.push(k);
  }
  // One sentence a person can act on: load, reference, date, uncovered pounds, and
  // where the button goes. Dollars and release numbers only in the mapping tier.
  function task(item) {
    const candidateIds = item.candidate_bills.map(bill => bill.bill_id), first = item.candidate_bills[0];
    const place = { source, receipt_id: item.receipt.id }, linked = item.state === 'bill_not_linked';
    const billWords = linked ? String(first.bill_number || 'named here') : '';
    const target = linked && mapping ? { kind: 'inbound_cost_mapping', ...place, candidate_bill_ids: candidateIds }
      : linked ? { kind: 'bill', id: first.bill_id, bill_number: first.bill_number || '', title: item.title, section: '', ...place }
      : { kind: 'acct', sub: 'bills', ...place };
    const leaves = mapping ? 'Refresh this feed: the bill then shows on this load and its cost can be mapped. The load leaves the list when all its pounds are covered.'
      : 'The cost is then linked to the load by the person who maps costs. The load leaves this list when all its pounds are covered.';
    const steps = linked && mapping ? ['Press Review cost mapping - the bill line opens in the cost mapping editor.',
      'Check the bill is for this load and compare it with the pounds received.',
      'Enter the amount and the pounds this bill covers, give the reason, and save. Refresh this feed: a fully covered load leaves the list.']
      : linked ? ['Press Go resolve - Bills opens on bill ' + billWords + '.',
        "Check it is the trucker's bill for this load. If it is not, enter the right bill with this load's reference.",
        'Nothing else to enter here: the cost is linked to the load by the person who maps costs. The load leaves this list when all its pounds are covered.']
      : item.steps.slice(0, -1).concat([leaves]);
    const todo = linked && mapping ? 'Check the bill and map its cost to load ' + item.receipt.id + '.'
      : linked ? 'Check this bill is the trucking bill for load ' + item.receipt.id + (item.receipt.reference ? ' (reference ' + item.receipt.reference + ')' : '') + '.'
      : item.todo;
    const extra = readOnly ? { read_only: true } : {};
    const autoWords = item.state === 'bill_review' && waiting.has(key(source, item.receipt.id)) ? ' ' + INBOUND_AUTOLINK_WAITING : '';
    if (mapping) {
      const { issue_plain: _plain, ...full } = item;
      return { ...full, issue: full.issue + autoWords, target, steps, todo, tier, ...extra };
    }
    // Explicit list, so a field added to the helper later cannot leak to this tier.
    // Intake words: said right after the load line, before the search sentence (the tail stays the shipped-or-not sentence).
    const plain = autoWords && item.issue_plain.includes(" No bill carrying") ? item.issue_plain.replace(" No bill carrying", autoWords + " No bill carrying") : item.issue_plain + autoWords;
    return { group: item.group, key: item.key, state: item.state, priority: item.priority, title: item.title, issue: plain,
      steps, todo, detail: item.detail, amount: null, age: null, chip: item.sold_weight_lb > 0 ? 'already shipped' : null, stuck: item.stuck, target,
      receipt: item.receipt, candidate_bills: item.candidate_bills, weight_lb: item.weight_lb, shipped: item.sold_weight_lb > 0, tier, ...extra };
  }
  // What this answer covers. It is the Hub's stored copy of the warehouse, not the
  // warehouse: a load never fetched, or changed since its copy was stored, is not here.
  const stamps = [...allowed.values()].map(row => typeof row.fetched_at === 'string' && Number.isFinite(Date.parse(row.fetched_at)) ? row.fetched_at : null);
  const known = stamps.filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b));
  const receiptCoverage = { population: 'stored_receipts_only', count: allowed.size, assessed: allowed.size - skipped.size, cannot_assess: skipped.size,
    newest_stored_at: known.length ? known[known.length - 1] : null, oldest_stored_at: known.length ? known[0] : null,
    stored_at_known_for_all: known.length === stamps.length, is_warehouse_watermark: false,
    refresh: { where: 'Accounting, Bills, Warehouse check', needs: 'Warehouse check: Validate' } };
  const totals = mapping ? work.totals : { loads: work.totals.loads, weight_lb: work.totals.weight_lb,
    missing: work.totals.missing, not_linked: work.totals.not_linked, review: work.totals.review };
  // Optimistic consistency check: changed evidence returns unavailable, never a
  // disappearing task or a confirmed resolution based on mixed query snapshots.
  const again = await readEvidence(db, { source, floor });
  if (canonical(input) !== canonical(again)) throw inboundWorkFeedError('Inbound bill evidence changed during the read. Refresh before resolving work.');
  const snapshot = { id: sha({ scope: scope.key, evidence: input }), source, scope_key: scope.key, read_started_at: started,
    read_finished_at: new Date().toISOString(), receipt_population: 'stored_receipts_only', warehouse_read: false, as_of_snapshot: true };
  return { ok: true, installed: true, setup_needed: false, unavailable: false, stale: false, read_complete: true, scope_invalidated: false,
    candidate_search_complete: false, source, scope, snapshot, receipt_population: 'stored_receipts_only', warehouse_read: false,
    tier, read_only: readOnly, receipt_coverage: receiptCoverage,
    tasks: work.items.map(task), backfill: work.backfill.map(task), skipped: [...skipped.values()].sort((a, b) => a.key.localeCompare(b.key)),
    coverage, verified_receipt_keys: coverage.map(row => row.key), resolvable_receipt_keys: resolvable, totals };
}

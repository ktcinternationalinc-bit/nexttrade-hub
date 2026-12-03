const SCALE = 1000000;
const shippedStatuses = new Set(['shipped', 'post_loading_documentation', 'end_stage', 'closed']);
const scale = BigInt(SCALE);
const text = value => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
const lower = value => text(value).toLowerCase();
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const key = (...parts) => JSON.stringify(parts);
const list = value => Array.isArray(value) ? value : [];
const flagValue = value => [true, 1, '1'].includes(value) ? true : [false, 0, '0'].includes(value) ? false : null;
const sum = (rows, field) => rows.reduce((total, row) => total + (row[field] ?? 0), 0);
const completeSum = (rows, field) => rows.every(row => row[field] !== null) ? sum(rows, field) : null;
const pounds = units => units === null ? null : units / SCALE;
const cents = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const requiredText = value => typeof value === 'string' && value.trim() ? value.trim() : null;

function units(value) {
  if (!['number', 'string'].includes(typeof value) || !text(value)) return null;
  const raw = typeof value === 'string' ? value.trim() : String(value);
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) return null;
  const n = Number(raw.replace(/,/g, ''));
  const scaled = Math.round(n * SCALE);
  return Number.isSafeInteger(scaled) && Math.abs(scaled / SCALE - n) <= Number.EPSILON * Math.max(1, n) * 2 ? scaled : null;
}

function grouped(rows, identify) {
  const groups = new Map();
  for (const row of rows) {
    const id = identify(row);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  return [...groups.entries()].sort(([a], [b]) => compare(a, b));
}

function unique(rows) {
  return [...new Map(rows.map(row => [JSON.stringify(row), row])).entries()]
    .sort(([a], [b]) => compare(a, b)).map(([, row]) => row);
}

function rounded(numerator, denominator) {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

function safeNumber(value) {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Inbound cost total exceeds safe integer cents');
  return Number(value);
}

// Hamilton apportionment: ties use stable pallet identities, never caller order.
function apportion(amount, shares) {
  const total = shares.reduce((n, row) => n + BigInt(row.weight_units || 0), 0n);
  const result = new Map(shares.map(row => [row.key, 0]));
  if (!total) return result;
  const parts = shares.map(row => {
    const numerator = BigInt(amount) * BigInt(row.weight_units || 0);
    return { key: row.key, cents: numerator / total, remainder: numerator % total };
  });
  let left = BigInt(amount) - parts.reduce((n, row) => n + row.cents, 0n);
  parts.sort((a, b) => a.remainder === b.remainder ? compare(a.key, b.key) : a.remainder > b.remainder ? -1 : 1);
  for (const row of parts) {
    result.set(row.key, safeNumber(row.cents + (left > 0n ? 1n : 0n)));
    if (left > 0n) left--;
  }
  return result;
}

function canadaWarehouse(warehouse) {
  const name = typeof warehouse === 'string' ? warehouse : text(warehouse?.name);
  const country = typeof warehouse === 'object' ? text(warehouse?.country_code || warehouse?.country) : '';
  return /^(ca|can|canada)$/i.test(country) || /\b(canada|canadian|cambridge)\b|\(\s*cam\s*\)/i.test(name || '');
}

function exemptRelease(release) {
  return /^(1001|1003)/.test(text(release).replace(/[^a-z0-9]/gi, ''));
}

function normalizeLog(log) {
  return { id: text(log?.id), weight_units: units(log?.weight), unit: text(log?.unit),
    is_scan_out: flagValue(log?.is_scan_out), out_count: units(log?.out_count), link_supplied: log?.out_count != null,
    out_order_id: text(log?.out_order_id), out_release_number: text(log?.out_release_number),
    out_status: lower(log?.out_status), out_shipped_date: text(log?.out_shipped_date),
    out_in_house: flagValue(log?.out_in_house), out_draft: flagValue(log?.out_draft) };
}

function normalizeReceipt(receipt) {
  return { source: text(receipt?.source), id: text(receipt?.id), state: lower(receipt?.state),
    read_complete: receipt?.read_complete === true, is_draf: flagValue(receipt?.is_draf),
    canada: canadaWarehouse(receipt?.warehouse), logs_present: Array.isArray(receipt?.logs),
    logs: unique(list(receipt?.logs).map(normalizeLog)) };
}

function normalizeAllocation(row) {
  return { id: text(row?.id), source: text(row?.source), receipt_id: text(row?.receipt_id),
    bill_id: text(row?.bill_id), bill_line_id: text(row?.bill_line_id) || null,
    component: text(row?.component), currency: text(row?.currency),
    amount_cents: cents(row?.amount_cents),
    covered_units: units(row?.covered_weight_lb), coverage_kind: text(row?.coverage_kind),
    bill_status: text(row?.bill_status), approved: row?.approved === true,
    receipt_hash: text(row?.receipt_hash) || null, bill_hash: text(row?.bill_hash) || null,
    ...(row?.bill_line_split !== undefined ? { bill_line_split: normalizeBillLineSplit(row.bill_line_split) } : {}) };
}

function normalizeBillLineSplit(value) {
  const split = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return { version: Number.isSafeInteger(split.version) ? split.version : null,
    split_id: requiredText(split.split_id), source_total_cents: cents(split.source_total_cents),
    source_hash: requiredText(split.source_hash) };
}

// Validate capacity BEFORE receipt/eligibility checks. Unloaded or ineligible
// participants still reserve their declared cents; no report filter frees them.
function buildSourceBudgets(entries) {
  const budgets = [];
  for (const [, participants] of grouped(entries, entry => key(entry.value.bill_id, entry.value.bill_line_id))) {
    if (!participants.some(entry => entry.value.bill_line_split)) {
      if (participants.length > 1) participants.forEach(entry => entry.reasons.push('reused_bill_line'));
      continue;
    }
    const values = participants.map(entry => entry.value);
    const reasons = participants.flatMap(entry => entry.reasons);
    const identities = values.map(value => ({ source: value.source, component: value.component,
      currency: value.currency, bill_hash: value.bill_hash, version: value.bill_line_split?.version ?? null,
      source_hash: value.bill_line_split?.source_hash ?? null,
      source_total_cents: value.bill_line_split?.source_total_cents ?? null }));
    const agreed = field => identities.every(identity => identity[field] === identities[0][field]) ? identities[0][field] : null;
    if (unique(identities).length > 1) reasons.push('conflicting_split_source');
    for (const value of values) {
      const split = value.bill_line_split;
      if (!split) { reasons.push('mixed_bill_line_split', 'reused_bill_line'); continue; }
      if (!value.bill_line_id) reasons.push('split_requires_bill_line');
      if (split.version !== 1) reasons.push('invalid_split_version');
      if (!split.split_id) reasons.push('missing_split_identity');
      if (!split.source_hash) reasons.push('missing_split_source_hash');
      if (split.source_total_cents === null) reasons.push('invalid_split_source_total');
      if (value.amount_cents === null) reasons.push('invalid_amount_cents');
      if (value.component !== 'inbound_trucking') reasons.push('wrong_component');
      if (value.currency !== 'USD') reasons.push('unsupported_currency');
    }
    if (grouped(values, value => value.bill_line_split?.split_id).some(([, rows]) => rows.length > 1)) reasons.push('duplicate_bill_line_split');
    if (grouped(values, value => key(value.source, value.receipt_id)).some(([, rows]) => rows.length > 1)) reasons.push('duplicate_split_receipt');
    const total = agreed('source_total_cents');
    const assigned = values.reduce((n, value) => n + BigInt(value.amount_cents ?? 0), 0n);
    const overflow = assigned > BigInt(Number.MAX_SAFE_INTEGER);
    if (overflow) reasons.push('source_budget_amount_overflow');
    if (total !== null && assigned > BigInt(total)) reasons.push('overallocated_bill_line');
    const flags = [...new Set(reasons)].sort();
    participants.forEach(entry => entry.reasons.push(...flags));
    const assignedCents = overflow || values.some(value => value.amount_cents === null) ? null : Number(assigned);
    budgets.push({ key: key('bill-line-budget', values[0].bill_id, values[0].bill_line_id),
      bill_id: values[0].bill_id, bill_line_id: values[0].bill_line_id,
      ...Object.fromEntries(Object.keys(identities[0]).map(field => [field, agreed(field)])),
      capacity_valid: flags.length === 0, assigned_cents: assignedCents,
      remaining_cents: flags.length === 0 ? total - assignedCents : null,
      participants: participants.map(entry => ({ allocation_ids: [...entry.ids],
        split_id: entry.value.bill_line_split?.split_id ?? null, source: entry.value.source,
        receipt_id: entry.value.receipt_id, amount_cents: entry.value.amount_cents,
        covered_weight_lb: pounds(entry.value.covered_units) }))
        .sort((a, b) => compare(key(a.split_id, a.source, a.receipt_id, a.allocation_ids, a.amount_cents, a.covered_weight_lb),
          key(b.split_id, b.source, b.receipt_id, b.allocation_ids, b.amount_cents, b.covered_weight_lb))),
      flags });
  }
  return budgets;
}

function disposition(log, receiptReady) {
  if (!receiptReady) return ['unresolved', 'receipt_not_ready'];
  if (log.out_count === null) return ['unresolved', log.link_supplied ? 'invalid_link_count' : 'link_not_supplied'];
  if (log.out_count === 0 && log.is_scan_out === false && !log.out_order_id && !log.out_release_number && !log.out_status && log.out_in_house !== true && log.out_draft !== true) return ['inventory', null];
  if (log.out_count !== SCALE) return ['unresolved', log.out_count > SCALE ? 'multiple_outbound_links' : 'orphan_outbound_link'];
  if (!log.out_order_id || !log.out_release_number) return ['unresolved', 'missing_order_identity'];
  if (log.out_in_house === true) return ['in_house', 'in_house_order'];
  if (log.out_draft === true) return ['unresolved', 'draft_order'];
  if (log.is_scan_out !== true || !log.out_shipped_date || !shippedStatuses.has(log.out_status)) return ['unresolved', 'order_not_shipped'];
  if (log.out_in_house !== false || log.out_draft !== false) return ['unresolved', 'unknown_order_flags'];
  return ['sold', null];
}

const moneyFields = ['allocated_cents', 'confirmed_cents', 'unreviewed_cents', 'exempt_allocated_cents'];
const weightFields = ['covered_weight_lb', 'confirmed_covered_weight_lb', 'unreviewed_covered_weight_lb'];

function summarize(shares) {
  const result = Object.fromEntries([...moneyFields, ...weightFields].map(field => [field, sum(shares, field)]));
  return { ...result, source_scanned_weight_lb: completeSum(shares, 'source_scanned_weight_lb'),
    known_scanned_weight_lb: sum(shares, 'source_scanned_weight_lb'),
    remaining_estimate_weight_lb: completeSum(shares, 'remaining_estimate_weight_lb'),
    remaining_estimate_cents: completeSum(shares, 'remaining_estimate_cents'),
    known_remaining_estimate_cents: sum(shares, 'remaining_estimate_cents'),
    inbound_allowance_cents: completeSum(shares, 'inbound_allowance_cents'),
    known_inbound_allowance_cents: sum(shares, 'inbound_allowance_cents') };
}

/**
 * Pure receipt-first USD inbound costing. No IO, period filtering, invoice weights, tare,
 * supplier validation, monthly averages, or report/exclusion filters.
 *
 * Input: { receipts, allocations, estimateRatePerLb = 0.02 }. The caller must
 * authorize sources/mappings, validate current hashes, and supply WHOLE receipts.
 * logs.weight is NT original scanned POUNDS regardless of its selling unit.
 * Positive weights/coverage and the rate accept decimals up to six places.
 * All mappings require approved:true; validated and unreviewed bills are usable.
 * full_receipt must explicitly cover the entire scanned receipt weight.
 * partial_weight is proportionate service coverage, never a payment fraction.
 * Legacy bill lines (or whole bills when bill_line_id is null) cannot be reused
 * across receipts/sources. Distinct lines may cover disjoint service slices.
 *
 * EXPLICIT MULTI-RECEIPT SPLIT CONTRACT (opt-in, no inferred allocations):
 * Each allocation on a shared line supplies bill_line_split: {
 *   version: 1, split_id: 'stable-part-id', source_total_cents: 72500,
 *   source_hash: 'caller-verified-authoritative-line-hash'
 * }. amount_cents is that receipt's assigned cents, NOT the whole line total;
 * covered_weight_lb / coverage_kind still describe that receipt's service
 * coverage in original scan-in pounds. No inter-receipt proration is performed.
 * Split IDs/source hashes are nonblank strings; cents are nonnegative safe integers.
 * The caller supplies and authenticates the authoritative source total/hash.
 * version is the contract version; source_hash identifies the source revision.
 *
 * Capacity identity is GLOBAL (bill_id, bill_line_id), never component/currency
 * or report period. All participants must opt in and agree on source namespace,
 * currency, component, version, source_total_cents, source_hash and bill_hash
 * (including null). Only USD/inbound_trucking/version 1 is supported. split_id
 * is stable and unique WITHIN that bill line; one split per (source, receipt_id).
 * Exact normalized repeats of the SAME allocation id count once and are flagged.
 * Different allocation ids claiming the same split or receipt fail closed, even
 * with identical evidence. Legacy mapping-alias behavior is unchanged.
 * Mixed legacy/split reuse, conflicting identities, malformed splits, invalid
 * amounts/totals, over-allocation and whole-bill/line overlap block the line.
 * Missing/unready receipts never redistribute their assigned cents to others.
 *
 * source_budgets contains sorted allocation-only summaries for every scope with
 * an explicit split, including conflicting, unapproved and unloaded participants.
 * Each has key ['bill-line-budget',bill_id,bill_line_id], agreed source metadata
 * (null on disagreement), sorted participants, capacity_valid, assigned_cents,
 * remaining_cents and flags. assigned_cents counts distinct normalized claims,
 * even rejected ones; it is null for unknown/unsafe sums. remaining_cents is
 * source_total_cents - assigned_cents ONLY when capacity_valid, otherwise null.
 * The remainder is unassigned source money, not a receipt cost or weight estimate.
 * Receipt availability, approval, bill status and coverage do not free capacity;
 * capacity_valid is NOT costing eligibility. These summaries are independent of
 * loaded receipts and report filters, NOT proof that all persisted records were
 * supplied. The caller MUST load full source mappings before report filtering.
 * Persistence must authorize hashes/totals and enforce capacity against ALL
 * records for the global line (and whole-bill overlaps), atomically. This
 * helper does no persistence, source verification, payment accounting or IO.
 *
 * Output: sorted { receipts, orders, allocations, source_budgets, totals, flags }. Identities are
 * JSON tuples: ['receipt',source,id], ['order',source,id],
 * ['pallet',source,receipt_id,log_id]. orders[].shares reference receipt evidence.
 * Receipt portions sold/inventory/in_house/unresolved partition ALL shares;
 * exempt_portion is an overlapping view, not another summable portion.
 * allocated_cents = confirmed_cents + unreviewed_cents (including exempt shares).
 * inbound_allowance_cents = allocated - exempt_allocated + remaining_estimate.
 * Canada warehouse and 1001/1003 releases get zero allowance, without redistributing
 * their billed shares. Missing weights produce null estimates, never a fake zero;
 * known_* fields expose only the known subtotal. Blocked eligible amounts remain
 * visible as unallocated_billed_cents, NOT as actual costs.
 * Covered pounds are proportional numbers; cents use exact BigInt arithmetic.
 * Allocation/hash conflicts fail closed. Hashes are provenance, not revalidated.
 */
export function buildProfitabilityInboundCosts({ receipts = [], allocations = [], estimateRatePerLb = 0.02 } = {}) {
  if (!Array.isArray(receipts) || !Array.isArray(allocations)) throw new TypeError('receipts and allocations must be arrays');
  const rate = units(estimateRatePerLb);
  if (rate === null) throw new TypeError('estimateRatePerLb must be a nonnegative decimal with at most six places');
  const flags = [];
  const addFlag = (code, context = {}) => flags.push({ code, ...context });
  const receiptRows = [];
  const receiptInternals = new Map();

  for (const [, copies] of grouped(receipts.map(normalizeReceipt), row => key(row.source, row.id))) {
    const versions = unique(copies);
    const receipt = versions[0];
    const context = { source: receipt.source, receipt_id: receipt.id };
    if (!receipt.source || !receipt.id) { addFlag('missing_receipt_identity', context); continue; }
    const reasons = [];
    if (copies.length > versions.length) addFlag('duplicate_receipt_import', context);
    if (versions.length > 1) reasons.push('conflicting_receipt_identity');
    if (receipt.state !== 'present') reasons.push('receipt_not_present');
    if (!receipt.read_complete) reasons.push('incomplete_receipt_read');
    if (receipt.is_draf !== false) reasons.push('draft_or_unknown_receipt');
    if (!receipt.logs_present || !receipt.logs.length) reasons.push('missing_receipt_logs');
    const ready = reasons.length === 0;
    const shares = [];
    for (const [, logs] of grouped(receipt.logs, log => log.id)) {
      const log = logs[0];
      const logContext = { ...context, log_id: log.id || null };
      const logReasons = [];
      if (!log.id) logReasons.push('missing_log_identity');
      if (logs.length > 1) logReasons.push('conflicting_log_identity');
      const ambiguousWeight = logs.some(other => other.weight_units !== log.weight_units);
      const weight = ambiguousWeight || versions.length > 1 || !log.id ? null : log.weight_units;
      if (weight === null) logReasons.push('missing_or_invalid_scan_weight');
      if (weight === 0) logReasons.push('zero_scan_weight');
      const [kind, reason] = disposition(log, ready && !logReasons.includes('conflicting_log_identity') && !!log.id);
      if (reason) logReasons.push(reason);
      logReasons.forEach(code => addFlag(code, logContext));
      shares.push({ key: key('pallet', receipt.source, receipt.id, log.id), ...logContext,
        receipt_key: key('receipt', receipt.source, receipt.id), weight_units: weight,
        source_scanned_weight_lb: pounds(weight), source_unit: log.unit,
        disposition: kind, order_id: kind === 'sold' ? log.out_order_id : null,
        order_key: kind === 'sold' ? key('order', receipt.source, log.out_order_id) : null,
        release_number: kind === 'sold' ? log.out_release_number : null,
        linked_order_id: log.out_order_id || null, linked_release_number: log.out_release_number || null,
        exempt: receipt.canada || (logs.length === 1 && log.out_count === SCALE && !!log.out_order_id && exemptRelease(log.out_release_number)), flags: logReasons.sort(), bills: [] });
    }
    if (shares.some(row => !(row.weight_units > 0))) reasons.push('receipt_weight_incomplete');
    reasons.forEach(code => addFlag(code, context));
    const row = { key: key('receipt', receipt.source, receipt.id), ...context,
      state: receipt.state, read_complete: receipt.read_complete,
      shares: shares.sort((a, b) => compare(a.key, b.key)),
      flags: [...new Set(reasons)].sort(), allocations: [], unallocated_billed_cents: 0 };
    receiptRows.push(row);
    receiptInternals.set(row.key, { row, reasons, ready, weight: 0, applied: [] });
  }

  // A scan-in id belongs to only one receipt within its source namespace.
  for (const [, shares] of grouped(receiptRows.flatMap(row => row.shares), row => key(row.source, row.log_id))) {
    if (shares.length < 2 || !shares[0].log_id) continue;
    for (const share of shares) {
      const rec = receiptInternals.get(share.receipt_key);
      rec.reasons.push('reused_scan_identity');
      share.flags.push('reused_scan_identity');
      share.weight_units = null;
      share.source_scanned_weight_lb = null;
      share.disposition = 'unresolved';
      share.order_key = null;
      share.order_id = null;
      share.release_number = null;
      addFlag('reused_scan_identity', { source: share.source, receipt_id: share.receipt_id, log_id: share.log_id });
    }
  }

  const normalized = allocations.map(normalizeAllocation);
  const entries = [];
  for (const [, copies] of grouped(normalized, row => row.id)) {
    const versions = unique(copies);
    for (const value of versions) {
      const reasons = [];
      if (!value.id || !value.source || !value.receipt_id || !value.bill_id) reasons.push('missing_allocation_identity');
      if (versions.length > 1) reasons.push('conflicting_allocation_identity');
      if (copies.length > versions.length) addFlag('duplicate_mapping_import', { allocation_id: value.id, source: value.source, receipt_id: value.receipt_id });
      entries.push({ value, ids: [value.id], reasons });
    }
  }
  const deduped = [];
  for (const [, copies] of grouped(entries, entry => JSON.stringify({ ...entry.value,
    id: entry.value.bill_line_split ? entry.value.id : undefined }))) {
    const entry = copies[0];
    entry.ids = copies.flatMap(row => row.ids).sort();
    entry.reasons = [...new Set(copies.flatMap(row => row.reasons))];
    if (copies.length > 1) addFlag('duplicate_bill_mapping', { source: entry.value.source, receipt_id: entry.value.receipt_id, bill_id: entry.value.bill_id, bill_line_id: entry.value.bill_line_id });
    deduped.push(entry);
  }
  for (const [, entriesForBill] of grouped(deduped, entry => entry.value.bill_id)) {
    if (entriesForBill.some(entry => !entry.value.bill_line_id) && entriesForBill.some(entry => entry.value.bill_line_id)) {
      entriesForBill.forEach(entry => entry.reasons.push('overlapping_bill_scope'));
    }
  }
  const sourceBudgets = buildSourceBudgets(deduped);

  const allocationRows = [];
  for (const entry of deduped) {
    const value = entry.value;
    const receiptKey = key('receipt', value.source, value.receipt_id);
    const rec = receiptInternals.get(receiptKey);
    if (!rec) entry.reasons.push('receipt_not_found');
    if (value.component !== 'inbound_trucking') entry.reasons.push('wrong_component');
    if (value.currency !== 'USD') entry.reasons.push('unsupported_currency');
    if (!value.approved) entry.reasons.push('mapping_not_approved');
    if (!['validated', 'unreviewed'].includes(value.bill_status)) entry.reasons.push('bill_' + (['disputed', 'void'].includes(value.bill_status) ? value.bill_status : 'status_unknown'));
    if (value.amount_cents === null) entry.reasons.push('invalid_amount_cents');
    if (!(value.covered_units > 0)) entry.reasons.push('invalid_covered_weight');
    if (!['full_receipt', 'partial_weight'].includes(value.coverage_kind)) entry.reasons.push('invalid_coverage_kind');
    const { covered_units, ...identity } = value;
    const row = { ...identity, key: key('allocation', value.source, value.receipt_id, value.bill_id, value.bill_line_id, entry.ids),
      allocation_ids: entry.ids, receipt_key: receiptKey, covered_weight_lb: pounds(covered_units),
      applied: false, allocated_cents: 0,
      unallocated_billed_cents: !rec && entry.reasons.length === 1 && entry.reasons[0] === 'receipt_not_found' ? value.amount_cents : 0,
      flags: entry.reasons };
    allocationRows.push(row);
    if (rec) rec.row.allocations.push(row);
    if (!entry.reasons.length && rec) rec.applied.push({ row, covered_units });
  }

  for (const rec of receiptInternals.values()) {
    const { row, reasons } = rec;
    rec.weight = row.shares.reduce((n, share) => n + BigInt(share.weight_units || 0), 0n);
    if (rec.weight > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Receipt weight exceeds supported precision');
    const totalWeight = Number(rec.weight);
    const coverage = rec.applied.reduce((n, allocation) => n + BigInt(allocation.covered_units), 0n);
    const coverageErrors = [];
    if (coverage > rec.weight && reasons.length === 0) coverageErrors.push('coverage_exceeds_receipt_weight');
    if (reasons.length === 0 && rec.applied.some(allocation => allocation.row.coverage_kind === 'full_receipt' && allocation.covered_units !== totalWeight)) coverageErrors.push('full_receipt_weight_mismatch');
    const block = [...new Set([...reasons, ...coverageErrors])];
    row.flags = [...new Set(block)].sort();
    coverageErrors.forEach(code => addFlag(code, { source: row.source, receipt_id: row.receipt_id }));
    for (const allocation of rec.applied) {
      if (block.length) {
        allocation.row.flags.push(...block);
        allocation.row.unallocated_billed_cents = allocation.row.amount_cents;
      } else {
        allocation.row.applied = true;
        allocation.row.allocated_cents = allocation.row.amount_cents;
        if (allocation.row.bill_status === 'unreviewed') allocation.row.flags.push('unreviewed_bill');
      }
    }
    const applied = rec.applied.filter(allocation => allocation.row.applied);
    const covered = applied.reduce((n, allocation) => n + allocation.covered_units, 0);
    const confirmedWeight = applied.filter(allocation => allocation.row.bill_status === 'validated').reduce((n, allocation) => n + allocation.covered_units, 0);
    const remaining = totalWeight - covered;
    const estimated = safeNumber(rounded(BigInt(remaining) * BigInt(rate) * 100n, scale * scale));
    const estimateShares = apportion(estimated, row.shares);
    const billedShares = applied.map(allocation => ({ ...allocation, cents: apportion(allocation.row.amount_cents, row.shares) }));
    row.weight_complete = row.read_complete && row.shares.length > 0 && row.shares.every(share => share.weight_units > 0);
    for (const share of row.shares) {
      const weight = share.weight_units;
      const proportional = coveredUnits => !totalWeight || weight === null ? 0 : pounds(weight) * (coveredUnits / totalWeight);
      share.covered_weight_lb = proportional(covered);
      share.confirmed_covered_weight_lb = proportional(confirmedWeight);
      share.unreviewed_covered_weight_lb = proportional(covered - confirmedWeight);
      share.remaining_estimate_weight_lb = share.exempt ? 0 : weight === null ? null : pounds(weight) - share.covered_weight_lb;
      share.remaining_estimate_cents = share.exempt ? 0 : weight === null ? null : estimateShares.get(share.key);
      share.bills = billedShares.map(allocation => ({ allocation_key: allocation.row.key, allocation_ids: [...allocation.row.allocation_ids],
        source: row.source, receipt_id: row.receipt_id, bill_id: allocation.row.bill_id, bill_line_id: allocation.row.bill_line_id,
        bill_status: allocation.row.bill_status, coverage_kind: allocation.row.coverage_kind,
        receipt_hash: allocation.row.receipt_hash, bill_hash: allocation.row.bill_hash,
        ...(allocation.row.bill_line_split ? { bill_line_split: { ...allocation.row.bill_line_split } } : {}),
        source_amount_cents: allocation.row.amount_cents, source_covered_weight_lb: allocation.row.covered_weight_lb,
        allocated_cents: allocation.cents.get(share.key), covered_weight_lb: proportional(allocation.covered_units) }));
      share.confirmed_cents = sum(share.bills.filter(bill => bill.bill_status === 'validated'), 'allocated_cents');
      share.unreviewed_cents = sum(share.bills.filter(bill => bill.bill_status === 'unreviewed'), 'allocated_cents');
      share.allocated_cents = share.confirmed_cents + share.unreviewed_cents;
      share.exempt_allocated_cents = share.exempt ? share.allocated_cents : 0;
      share.inbound_allowance_cents = share.remaining_estimate_cents === null ? null : share.allocated_cents - share.exempt_allocated_cents + share.remaining_estimate_cents;
      share.flags = [...new Set([...share.flags, ...row.flags, ...row.allocations.flatMap(allocation => allocation.flags),
        ...(share.bills.some(bill => bill.bill_status === 'unreviewed') ? ['unreviewed_bill'] : []), ...(share.exempt ? ['inbound_exempt'] : [])])].sort();
      delete share.weight_units;
    }
    Object.assign(row, summarize(row.shares));
    if (!row.shares.length || !row.read_complete) {
      row.source_scanned_weight_lb = null;
      row.remaining_estimate_weight_lb = null;
      row.remaining_estimate_cents = null;
      row.inbound_allowance_cents = null;
    }
    row.unallocated_billed_cents = sum(row.allocations, 'unallocated_billed_cents');
    row.portions = Object.fromEntries(['sold', 'inventory', 'in_house', 'unresolved'].map(kind => [kind, summarize(row.shares.filter(share => share.disposition === kind))]));
    row.exempt_portion = summarize(row.shares.filter(share => share.exempt));
    row.flags = [...new Set([...row.flags, ...row.shares.flatMap(share => share.flags)])].sort();
  }

  for (const allocation of allocationRows) {
    allocation.flags = [...new Set(allocation.flags)].sort();
    allocation.flags.forEach(code => addFlag(code, { allocation_id: allocation.id, source: allocation.source, receipt_id: allocation.receipt_id, bill_id: allocation.bill_id, bill_line_id: allocation.bill_line_id }));
  }
  const allShares = receiptRows.flatMap(row => row.shares);
  const orders = grouped(allShares.filter(share => share.disposition === 'sold'), share => share.order_key).map(([orderKey, shares]) => ({
    key: orderKey, source: shares[0].source, order_id: shares[0].order_id,
    release_numbers: [...new Set(shares.map(share => share.release_number))].sort(),
    receipt_keys: [...new Set(shares.map(share => share.receipt_key))].sort(),
    ...summarize(shares), shares, bills: shares.flatMap(share => share.bills.map(bill => ({ ...bill, pallet_key: share.key }))),
    flags: [...new Set(shares.flatMap(share => share.flags))].sort(),
  }));
  const totals = { ...summarize(receiptRows), known_scanned_weight_lb: sum(receiptRows, 'known_scanned_weight_lb'),
    known_remaining_estimate_cents: sum(receiptRows, 'known_remaining_estimate_cents'),
    known_inbound_allowance_cents: sum(receiptRows, 'known_inbound_allowance_cents'),
    unallocated_billed_cents: sum(allocationRows, 'unallocated_billed_cents'),
    portions: Object.fromEntries(['sold', 'inventory', 'in_house', 'unresolved'].map(kind => [kind, summarize(allShares.filter(share => share.disposition === kind))])) };
  for (const field of [...moneyFields, 'remaining_estimate_cents', 'known_remaining_estimate_cents', 'inbound_allowance_cents', 'known_inbound_allowance_cents', 'unallocated_billed_cents']) {
    if (totals[field] !== null && !Number.isSafeInteger(totals[field])) throw new RangeError('Inbound cost total exceeds safe integer cents');
  }
  return { receipts: receiptRows, orders, allocations: allocationRows.sort((a, b) => compare(a.key, b.key)),
    source_budgets: sourceBudgets, totals, flags: unique(flags) };
}

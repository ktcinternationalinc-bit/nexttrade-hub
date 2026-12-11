import { buildProfitabilityCashFlow } from './profitability-cash-flow';
import { orderCostGroups } from './profitability-order-costs';

export const ESTIMATE_SNAPSHOT_VERSION = 1;
export const ESTIMATE_SNAPSHOT_CALCULATION_VERSION = 'ktc-order-costs-v1';
export const ESTIMATE_SNAPSHOT_ENGINE_VERSION = 'profitability-cash-flow-v1';
export const ESTIMATE_SNAPSHOT_MAX_BYTES = 3 * 1024 * 1024;

const object = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const own = (v, k) => Object.prototype.hasOwnProperty.call(v, k);
const fail = (message, status = 503) => { const error = new Error(message); error.status = status; throw error; };
const requireValue = (ok, message, status) => { if (!ok) fail(message, status); };
const day = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
const pick = (value, fields) => Object.fromEntries(fields.filter(k => value[k] !== undefined).map(k => [k, value[k]]));
const sorted = (rows, key) => [...rows].sort((a, b) => String(a[key]) < String(b[key]) ? -1 : String(a[key]) > String(b[key]) ? 1 : 0);
const keys = (value, allowed, required = allowed) => {
  requireValue(object(value) && Object.keys(value).every(k => allowed.includes(k)) && required.every(k => own(value, k)), 'Invalid snapshot document fields.');
};

// Strict JSON, with no rounding, date coercion, undefined omission or hidden clocks.
export function canonicalEstimateSnapshot(value) {
  const ancestors = new Set();
  function visit(v) {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
    if (typeof v === 'number') { requireValue(Number.isFinite(v), 'Non-finite snapshot value.'); return JSON.stringify(v); }
    requireValue((object(v) || Array.isArray(v)) && !ancestors.has(v), 'Snapshot must contain acyclic JSON values.');
    ancestors.add(v);
    let text;
    if (Array.isArray(v)) {
      requireValue(Object.keys(v).length === v.length && Object.keys(v).every((key, index) => key === String(index)), 'Sparse snapshot array.');
      text = '[' + v.map(visit).join(',') + ']';
    } else text = '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + visit(v[k])).join(',') + '}';
    ancestors.delete(v);
    return text;
  }
  return visit(value);
}

export function estimateSnapshotPeriod({ month, today, floor = null } = {}) {
  requireValue(typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= '2019-01', 'Choose a valid month from 2019 onward.', 400);
  requireValue(day(today) && (floor === null || day(floor)), 'A valid current date and history floor are required.', 400);
  requireValue(month <= today.slice(0, 7), 'Future months cannot be captured.', 400);
  const from = month + '-01';
  requireValue(!floor || from >= floor, 'The whole month must be within the permitted history window.', 403);
  const to = month === today.slice(0, 7) ? today : new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
  return { company_id: 'KTC', basis: 'profitability', currency: 'USD', month, from, to };
}

const scopeKeys = ['company_id', 'basis', 'month', 'currency', 'revision'];
function selections(documents, month) {
  requireValue(Array.isArray(documents), 'Saved report selections were not loaded.');
  requireValue(documents.every(d => object(d) && d.company_id === 'KTC' && ['profitability', 'cash'].includes(d.basis)
    && /^\d{4}-(0[1-9]|1[0-2])$/.test(d.month) && /^[A-Z]{3}$/.test(d.currency)), 'Invalid loaded selection scope.');
  const selected = documents.filter(d => d?.company_id === 'KTC' && d.basis === 'profitability' && d.currency === 'USD' && d.month === month);
  requireValue(selected.length <= 1, 'Duplicate report selection scope.');
  return selected.map(d => {
    requireValue(Number.isSafeInteger(d.revision) && d.revision >= 0, 'Invalid selection revision.');
    keys(d.decisions, ['categories', 'items']);
    for (const choices of Object.values(d.decisions)) {
      requireValue(object(choices) && Object.keys(choices).length <= 2000, 'Invalid selection decisions.');
      for (const value of Object.values(choices)) {
        keys(value, ['included', 'revision']);
        requireValue(typeof value.included === 'boolean' && Number.isSafeInteger(value.revision) && value.revision >= 0 && value.revision <= d.revision, 'Invalid selected treatment.');
      }
    }
    return { ...pick(d, scopeKeys), decisions: JSON.parse(canonicalEstimateSnapshot(d.decisions)) };
  });
}

const categories = ['goods_revenue', 'transport_revenue', 'base_cost', 'commission', 'inbound_allowance', 'brokerage', 'bonded', 'trucking_cost', 'freight_cost', 'shipping_other', 'shipping_combined_share'];
const totalKeys = ['revenue_cents', 'known_revenue_cents', 'total_sales_cents', 'known_total_sales_cents', 'goods_revenue_cents', 'transport_revenue_cents',
  'known_goods_revenue_cents', 'known_transport_revenue_cents', 'cnf_shipping_cost_cents', 'product_net_revenue_cents', 'goods_profit_cents', 'transport_profit_cents',
  'known_cnf_shipping_cost_cents', 'known_product_net_revenue_cents', 'known_goods_profit_cents', 'known_transport_profit_cents', 'shipment_cost_cents',
  'known_shipment_cost_cents', 'shipment_profit_cents', 'known_shipment_profit_cents', 'ktc_order_cost_cents', 'ktc_order_profit_cents',
  'known_ktc_order_cost_cents', 'known_ktc_order_profit_cents', 'estimated_cost_cents', 'confirmed_cost_cents', 'unreviewed_bill_cost_cents', 'missing_cost_count', 'provisional'];
const rowKeys = ['id', 'sourceId', 'sourceType', 'date', 'month', 'currency', 'company', 'category', 'label', 'cents', 'signed_cents', 'included', 'status', 'reason',
  'invoice_id', 'ref', 'who', 'release', 'line_id', 'description', 'product', 'cnf_shipping_included', 'shipping_weight_lb', 'profit_component', 'profit_component_known',
  'included_shipping_cost', 'estimated_cents', 'unreviewed_bill_cents', 'bill_review_status', 'bill_ids', 'estimate_before_bill_cents', 'bill_variance_cents',
  'confirmed_cents', 'variance_cents', 'covered_quantity', 'estimated_quantity', 'cost_unit', 'costing_basis', 'cost_evidence',
  'selection_eligible', 'report_selected', 'selection_basis', 'selection_item_key', 'selection_category_key', 'selection_choice', 'selection_revision',
  'selection_document_revision', 'report_excluded', 'source_included', 'source_reason', 'source_context',
  'applied_correction', 'documented_correction', 'effective_unit_cost', 'inbound_basis', 'inbound_default_reason'];
const contextKeys = ['basis', 'cost_method', 'cost_origin', 'trucking_kind', 'freight_kind', 'orig_qty', 'orig_unit', 'orig_unit_price',
  'inbound_receipt_source', 'inbound_receipt_read_id', 'inbound_receipt_generated_at', 'base_cost_per_lb', 'commission_per_lb', 'pounds', 'unit_factor',
  'sold_qty', 'sold_unit', 'sold_yards', 'keep_unit', 'cost_level', 'cost_note', 'configured_line_cost', 'configured_group_cost', 'invoice_terms'];
const configuredCostKeys = ['cost_per_lb', 'commission_per_lb', 'note', 'cost_unit'];
const invoiceTermKeys = ['invoice_id', 'basis', 'embedded_transport', 'shipping_terms', 'shipping_cost_estimate'];
const evidenceKeys = ['method', 'source', 'supplier_origin', 'weight_lb', 'pool_weight_lb', 'pool_cost_cents', 'rate_per_lb', 'allocated_cents', 'history_hidden',
  'allocation_kind', 'bills', 'allocations', 'actual_cents', 'estimated_cents', 'confirmed_cents', 'unreviewed_cents', 'covered_quantity', 'estimated_quantity', 'unit',
  'allocation_weight_lb', 'release_total_cents', 'order_cost_cents', 'order_id', 'source_generated_at', 'original_scan_in_weight_lb',
  'invoice_presentation_weight_lb', 'presentation_total_weight_lb', 'allocation_basis'];
const billKeys = ['bill_id', 'bill_number', 'vendor', 'date', 'description', 'weight_lb', 'amount_cents', 'release_share_cents', 'review_status'];
const allocationKeys = ['id', 'bill_id', 'bill_line_id', 'receipt_id', 'actual_cents', 'allocated_cents', 'review_status', 'allocation_ids', 'receipt_hash', 'bill_hash',
  'confirmed', 'covered_estimate_cents', 'covered_quantity', 'unit'];
const orderKeys = ['key', 'invoice_id', 'ref', 'release', 'currency', 'customer', 'goodsCents', 'shippingCents', 'costCents', 'knownCostCents',
  'supplierCents', 'includedTransportCents', 'shipmentExpenseCents', 'grossProductCents', 'productProfitCents', 'transportProfitCents', 'profitCents'];
function evidence(value) {
  if (value == null) return null;
  const result = pick(value, evidenceKeys);
  if (value.bills) result.bills = value.bills.map(b => pick(b, billKeys));
  if (value.allocations) result.allocations = value.allocations.map(a => pick(a, allocationKeys));
  return result;
}
const cellIdentity = c => JSON.stringify([c.invoice_id, c.line_id, c.release || '']);
function validateCells(cells, sales = false) {
  requireValue(Array.isArray(cells), 'Profitability source cells were not loaded.');
  const seen = new Set(), engineIds = new Set();
  for (const c of cells) {
    requireValue(object(c) && c.invoice_id && c.line_id && (typeof c.release === 'string' || c.release === null || c.release === undefined), 'Missing invoice-line identity.');
    const identity = cellIdentity(c), engineId = [c.invoice_id, c.line_id, c.release || ''].join(':');
    requireValue(!seen.has(identity) && !engineIds.has(engineId), 'Duplicate invoice-line identity.');
    seen.add(identity); engineIds.add(engineId);
    if (!sales) {
      requireValue(day(c.invoice_date) && (c.currency === undefined || /^[A-Z]{3}$/.test(c.currency)), 'Invalid invoice date or currency.');
      for (const k of ['profit', 'goods_profit', 'transport_profit', 'goods_revenue', 'transport_revenue', 'base_cost', 'commission', 'inbound_allowance', 'brokerage', 'bonded'])
        requireValue(own(c, k) && (c[k] === null || typeof c[k] === 'number' && Number.isFinite(c[k])), 'Missing or invalid financial source field: ' + k);
    } else for (const k of ['goods_revenue', 'transport_revenue']) requireValue(own(c, k) && (c[k] === null || typeof c[k] === 'number' && Number.isFinite(c[k])), 'Missing sales field.');
  }
  return seen;
}

function projection(profitability, period, reportSelections) {
  const sourceCells = new Map(profitability.cells.map(c => [[c.invoice_id, c.line_id, c.release || ''].join(':'), c]));
  const report = buildProfitabilityCashFlow({ profitability, periods: [] }, { ...period, includeKtc: true, includeNexttrade: false, includeNexttradeSales: false, reportSelections });
  requireValue(!report.warnings.some(w => ['sales_unavailable', 'margin_restricted', 'revenue_restricted', 'invalid_period', 'duplicate_invoice_cell', 'inbound_cost_parts_conflict'].includes(w.code)), 'The order projection is unavailable or inconsistent.');
  const rows = sorted(report.profitability.rows.filter(r => r.sourceType === 'invoice_line' && r.company === 'KTC' && r.currency === 'USD').map(r => {
    const record = pick(r, rowKeys);
    const cell = sourceCells.get(r.id.slice(0, -(r.category.length + 1)));
    const entered = cell?.snapshot_source_context?.documented_correction;
    if (r.category === 'base_cost' && entered) {
      record.documented_correction = pick(entered, ['rate', 'unit', 'updated_at', 'needs_cost']);
      record.effective_unit_cost = { rate: r.unit_cost, unit: r.unit_cost_unit };
    }
    if (r.category === 'base_cost' && r.cost_evidence?.allocation_kind === 'manual_correction' && r.cost_correction?.rate != null) {
      record.applied_correction = { rate: r.cost_correction.rate, unit: r.unit_cost_unit, updated_at: r.cost_correction.updated_at };
    }
    if (r.category === 'inbound_allowance' && cell) {
      Object.assign(record, pick(cell, ['inbound_basis', 'inbound_default_reason']));
    }
    record.source_context = pick(cell || {}, contextKeys);
    Object.assign(record.source_context, pick(cell?.snapshot_source_context || {}, contextKeys));
    if (cell?.inbound_receipt_cost) Object.assign(record.source_context, pick({
      inbound_receipt_source: cell.inbound_receipt_cost.source, inbound_receipt_read_id: cell.inbound_receipt_cost.read_id,
      inbound_receipt_generated_at: cell.inbound_receipt_cost.generated_at }, contextKeys));
    if (own(record, 'cost_evidence')) record.cost_evidence = evidence(record.cost_evidence);
    return record;
  }), 'id');
  const orders = sorted(orderCostGroups(rows).map(o => ({ ...pick(o, orderKeys), invoice_id: o.rows[0].invoice_id })), 'key');
  return { rows, totals: pick(report.profitability.totals, totalKeys), orders };
}

export function buildEstimateSnapshotDocument({ profitability, month, today, floor = null, reportSelections = [] } = {}) {
  const period = estimateSnapshotPeriod({ month, today, floor });
  const p = profitability;
  requireValue(object(p) && p.snapshot_input_validity?.strict === true && p.snapshot_input_validity.complete === true, 'A complete strict source read is required for capture.');
  requireValue(p.can_see_margin === true && p.cost_review_available === true && !p.revenue_hidden && !p.revenue_restricted && !p.setup_needed && p.ok !== false
    && !p.bills_note && !p.warehouse_note && !p.truncated && !p.partial && (!p.window_floor || p.window_floor <= period.from), 'Restricted or incomplete profitability input.');
  const currentIds = validateCells(p.cells), baselineIds = validateCells(p.estimate_cells), salesIds = validateCells(p.sales_cells, true);
  requireValue([...currentIds].every(id => baselineIds.has(id) && salesIds.has(id)), 'Missing baseline or sales input for an order.');
  requireValue(p.estimate_cells.filter(c => c.invoice_date >= period.from && c.invoice_date <= period.to)
    .every(c => currentIds.has(cellIdentity(c))), 'Missing current input for a baseline order.');
  const treatment = selections(reportSelections, month);
  const document = {
    schema_version: ESTIMATE_SNAPSHOT_VERSION, kind: 'current_as_of', company_id: 'KTC', basis: 'profitability', currency: 'USD', month,
    period: { from: period.from, to: period.to }, calculation_version: ESTIMATE_SNAPSHOT_CALCULATION_VERSION,
    original_estimate: { available: false, reason: 'not_captured_contemporaneously' },
    selection_revisions: treatment.map(d => pick(d, scopeKeys)), selected_treatment: treatment,
    rules: { engine: ESTIMATE_SNAPSHOT_ENGINE_VERSION, order_costs: ESTIMATE_SNAPSHOT_CALCULATION_VERSION, inbound_receipts: p.snapshot_input_validity.inbound_receipts },
    source_digest: p.snapshot_input_validity.source_digest,
    coverage: { scope: 'ktc_shipment_orders', complete_company_pnl: false, tax_ready: false, month_close: false,
      historical_cost_coverage: month < '2026-06' ? 'unverified_before_2026_06' : 'not_certified' },
    current: projection(p, period, treatment),
    reconstructed_baseline: { kind: 'reconstructed_current_rules', ...projection({ cells: p.estimate_cells, estimate_cells: p.estimate_cells,
      sales_cells: p.sales_cells, can_see_margin: true, cost_review_available: true }, period, treatment) }
  };
  // Detach every retained value from live input; saved evidence never participates in calculations.
  return validateEstimateSnapshotDocument(JSON.parse(canonicalEstimateSnapshot(document)));
}

// Validate stored v1 evidence without running today's financial engine.
export function validateEstimateSnapshotDocument(document) {
  const serialized = canonicalEstimateSnapshot(document);
  requireValue(new TextEncoder().encode(serialized).length <= ESTIMATE_SNAPSHOT_MAX_BYTES, 'Snapshot exceeds the safe document size.', 413);
  keys(document, ['schema_version', 'kind', 'company_id', 'basis', 'currency', 'month', 'period', 'calculation_version', 'original_estimate',
    'selection_revisions', 'selected_treatment', 'rules', 'source_digest', 'coverage', 'current', 'reconstructed_baseline']);
  const d = document;
  requireValue(d.schema_version === 1 && d.kind === 'current_as_of' && d.company_id === 'KTC' && d.basis === 'profitability' && d.currency === 'USD'
    && d.calculation_version === ESTIMATE_SNAPSHOT_CALCULATION_VERSION, 'Unsupported snapshot scope or version.');
  keys(d.period, ['from', 'to']);
  const period = estimateSnapshotPeriod({ month: d.month, today: d.period.to });
  requireValue(d.period.from === period.from && d.period.to === period.to, 'Invalid saved snapshot period.');
  keys(d.original_estimate, ['available', 'reason']);
  requireValue(d.original_estimate.available === false && d.original_estimate.reason === 'not_captured_contemporaneously', 'No contemporaneous original estimate is available.');
  keys(d.rules, ['engine', 'order_costs', 'inbound_receipts']);
  requireValue(d.rules.engine === ESTIMATE_SNAPSHOT_ENGINE_VERSION && d.rules.order_costs === d.calculation_version && ['enabled', 'disabled'].includes(d.rules.inbound_receipts), 'Unsupported snapshot rules.');
  keys(d.source_digest, ['algorithm', 'value']);
  requireValue(d.source_digest.algorithm === 'sha256' && /^[a-f0-9]{64}$/.test(d.source_digest.value), 'Invalid source digest.');
  keys(d.coverage, ['scope', 'complete_company_pnl', 'tax_ready', 'month_close', 'historical_cost_coverage']);
  requireValue(d.coverage.scope === 'ktc_shipment_orders' && d.coverage.complete_company_pnl === false && d.coverage.tax_ready === false && d.coverage.month_close === false
    && d.coverage.historical_cost_coverage === (d.month < '2026-06' ? 'unverified_before_2026_06' : 'not_certified'), 'Invalid snapshot coverage claim.');
  requireValue(canonicalEstimateSnapshot(selections(d.selected_treatment, d.month)) === canonicalEstimateSnapshot(d.selected_treatment), 'Invalid saved treatment scope.');
  requireValue(canonicalEstimateSnapshot(d.selected_treatment.map(s => pick(s, scopeKeys))) === canonicalEstimateSnapshot(d.selection_revisions), 'Selection revision mismatch.');
  for (const [name, projection] of [['current', d.current], ['reconstructed_baseline', d.reconstructed_baseline]]) {
    keys(projection, name === 'current' ? ['rows', 'totals', 'orders'] : ['kind', 'rows', 'totals', 'orders']);
    if (name !== 'current') requireValue(projection.kind === 'reconstructed_current_rules', 'Invalid reconstructed baseline kind.');
    keys(projection.totals, totalKeys);
    for (const [key, value] of Object.entries(projection.totals)) requireValue(key === 'provisional' ? typeof value === 'boolean' : value === null || Number.isSafeInteger(value), 'Invalid order total.');
    requireValue(Array.isArray(projection.rows) && Array.isArray(projection.orders), 'Missing saved order rows.');
    const seen = new Set();
    for (const row of projection.rows) {
      keys(row, rowKeys, ['id', 'invoice_id', 'line_id', 'sourceType', 'company', 'currency', 'date', 'month', 'category', 'cents', 'signed_cents', 'included', 'status']);
      requireValue(row.id && row.invoice_id && row.line_id && !seen.has(row.id), 'Invalid saved row identity.'); seen.add(row.id);
      requireValue(row.sourceType === 'invoice_line' && row.company === 'KTC' && row.currency === 'USD' && categories.includes(row.category)
        && day(row.date) && row.date >= d.period.from && row.date <= d.period.to && row.month === d.month && typeof row.included === 'boolean', 'Invalid saved row scope.');
      for (const [key, value] of Object.entries(row)) if (key === 'cents' || key.endsWith('_cents')) requireValue(value === null || Number.isSafeInteger(value), 'Invalid saved amount.');
      if (own(row, 'documented_correction') || own(row, 'effective_unit_cost')) {
        const entered = row.documented_correction;
        const effective = row.effective_unit_cost;
        keys(effective, ['rate', 'unit']);
        keys(entered, ['rate', 'unit', 'updated_at', 'needs_cost']);
        requireValue(typeof effective.unit === 'string' && effective.unit.length > 0 && (effective.rate === null || Number.isFinite(effective.rate)), 'Invalid effective unit cost.');
        requireValue(row.category === 'base_cost' && (entered.rate === null || Number.isFinite(entered.rate))
          && ['lb', 'yd', 'lm'].includes(entered.unit) && typeof entered.needs_cost === 'boolean'
          && typeof entered.updated_at === 'string' && Number.isFinite(Date.parse(entered.updated_at)), 'Invalid documented cost correction.');
        if (own(row, 'applied_correction')) requireValue(entered.rate !== null && effective.unit === entered.unit
          && row.applied_correction?.rate === entered.rate && row.applied_correction.unit === entered.unit
          && row.applied_correction.updated_at === entered.updated_at, 'Applied correction differs from its source.');
      }
      if (own(row, 'applied_correction')) {
        const correction = row.applied_correction;
        keys(correction, ['rate', 'unit', 'updated_at']);
        requireValue(row.category === 'base_cost' && (correction.rate === null || Number.isFinite(correction.rate))
          && typeof correction.unit === 'string' && correction.unit.length > 0
          && (correction.updated_at === null || typeof correction.updated_at === 'string' && Number.isFinite(Date.parse(correction.updated_at))),
        'Invalid applied cost correction.');
      }
      if (own(row, 'inbound_basis') || own(row, 'inbound_default_reason')) {
        requireValue(row.category === 'inbound_allowance' && ['actual', 'default_2c', 'none'].includes(row.inbound_basis)
          && (row.inbound_basis === 'default_2c' ? typeof row.inbound_default_reason === 'string' && row.inbound_default_reason.length > 0
            : row.inbound_default_reason === null), 'Invalid inbound cost basis.');
      }
      if (row.source_context !== undefined) {
        keys(row.source_context, contextKeys, []);
        for (const [field, fields] of [['configured_line_cost', ['invoice_item_id', ...configuredCostKeys]], ['configured_group_cost', ['group_id', ...configuredCostKeys]], ['invoice_terms', invoiceTermKeys]])
          if (row.source_context[field] !== undefined && row.source_context[field] !== null) {
            const allowed = field === 'invoice_terms' ? [...fields, 'customer_does_trucking', 'customer_does_freight'] : fields;
            keys(row.source_context[field], allowed, fields);
          }
      }
      if (row.cost_evidence !== undefined && row.cost_evidence !== null) {
        keys(row.cost_evidence, evidenceKeys, []);
        for (const [field, fields] of [['bills', billKeys], ['allocations', allocationKeys]]) if (row.cost_evidence[field] !== undefined) {
          requireValue(Array.isArray(row.cost_evidence[field]), 'Invalid saved cost evidence.');
          row.cost_evidence[field].forEach(item => keys(item, fields, []));
        }
      }
    }
    const orderIds = new Set();
    for (const order of projection.orders) {
      keys(order, orderKeys);
      requireValue(order.key && order.invoice_id && order.currency === 'USD' && !orderIds.has(order.key), 'Invalid saved order identity.'); orderIds.add(order.key);
      for (const [key, value] of Object.entries(order)) if (key.endsWith('Cents')) requireValue(value === null || Number.isSafeInteger(value), 'Invalid saved order amount.');
    }
  }
  return document;
}

// Identity join and display deltas only. Neither saved totals nor source costs
// are recalculated; a missing component is never fabricated as a zero.
function compareRows(savedRows, currentRows) {
  const before = new Map(savedRows.map(row => [row.id, row]));
  const after = new Map(currentRows.map(row => [row.id, row]));
  return [...new Set([...before.keys(), ...after.keys()])].sort().map(id => {
    const a = before.get(id) || null, b = after.get(id) || null, row = b || a;
    const treatmentChanged = !!a && !!b && (a.included !== b.included || a.report_selected !== b.report_selected);
    const delta = !treatmentChanged && Number.isSafeInteger(a?.cents) && Number.isSafeInteger(b?.cents) ? b.cents - a.cents : null;
    return { id, invoice_id: row.invoice_id, line_id: row.line_id, ref: row.ref, who: row.who, release: row.release, category: row.category,
      saved: a, current: b, saved_cents: a?.cents ?? null, current_cents: b?.cents ?? null,
      delta_cents: Number.isSafeInteger(delta) ? delta : null,
      treatment_changed: treatmentChanged, change: !a ? 'added' : !b ? 'removed' : canonicalEstimateSnapshot(a) === canonicalEstimateSnapshot(b) ? 'unchanged' : 'changed' };
  });
}

const costCategories = categories.filter(category => !['goods_revenue', 'transport_revenue'].includes(category));
function componentAmounts(rows) {
  const included = rows.filter(row => row.included && row.report_selected !== false);
  const unknown = included.filter(row => !Number.isSafeInteger(row.cents)).length;
  const known = included.reduce((sum, row) => sum + (Number.isSafeInteger(row.cents) ? row.cents : 0), 0);
  return { row_count: rows.length, included_count: included.length, unknown_count: unknown,
    known_cents: Number.isSafeInteger(known) ? known : null,
    cents: rows.length && !unknown && Number.isSafeInteger(known) ? known : null };
}

// Display-only rollups retain every invoice-line component. A changed population
// or selection is not a like-for-like cost variance, even if both sums are known.
function costComponents(pairs) {
  return costCategories.flatMap(category => {
    const rows = pairs.filter(pair => pair.category === category);
    if (!rows.length) return [];
    const saved = componentAmounts(rows.flatMap(pair => pair.saved ? [pair.saved] : []));
    const current = componentAmounts(rows.flatMap(pair => pair.current ? [pair.current] : []));
    const populationChanged = rows.some(pair => !pair.saved || !pair.current);
    const treatmentChanged = rows.some(pair => pair.treatment_changed);
    const delta = !populationChanged && !treatmentChanged && Number.isSafeInteger(saved.cents) && Number.isSafeInteger(current.cents)
      ? current.cents - saved.cents : null;
    return [{ category, saved, current, delta_cents: Number.isSafeInteger(delta) ? delta : null,
      population_changed: populationChanged, treatment_changed: treatmentChanged,
      changed_rows: rows.filter(pair => pair.change !== 'unchanged').length }];
  });
}

export function compareEstimateSnapshotDocuments(saved, current) {
  validateEstimateSnapshotDocument(saved); validateEstimateSnapshotDocument(current);
  requireValue(saved.month === current.month, 'Compare snapshots from the same month.', 400);
  const rows = compareRows(saved.current.rows, current.current.rows);
  return { rows, components: costComponents(rows) };
}

// A reconstructed estimate is a second calculation using the rules/configuration
// at this read, never evidence of what was estimated when the order was created.
export function estimateSnapshotCostBreakdown(document) {
  validateEstimateSnapshotDocument(document);
  const rows = compareRows(document.reconstructed_baseline.rows, document.current.rows)
    .filter(pair => costCategories.includes(pair.category));
  return { original_estimate: { ...document.original_estimate }, basis: 'reconstructed_current_rules',
    rows, components: costComponents(rows) };
}

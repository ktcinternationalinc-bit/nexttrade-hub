import { loadProfitabilityInput, fetchAllRows } from './profitability-load-server';
import { assembleProfitability } from './profitability-assemble';
import { projectForWindow } from './profitability-window';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { costEvidence } from './profitability-order-costs';
import { nameKey, unitKey } from './profitability';
import { normalizeProductKey, pickCost } from './product-cost';

const nexttradeContexts = new WeakMap();
const amount = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const cents = value => amount(value) === null ? null : Math.round(Number(value) * 100);
const list = value => Array.isArray(value) ? value : [];

// Exact configured identities only. Imported ledger text is never parsed into a
// product, release, or quantity. This output is management evidence, not a posting.
export function buildNexttradeProductCosts(invoices, input, typedCosts = [], options = {}) {
  const records = [], syntheticInvoices = [], items = [], lineUnits = [];
  const activeGroups = new Map(list(input.groups).filter(g => g.active !== false).map(g => [g.id, nameKey(g.display_name) || g.id]));
  const aliases = new Map();
  list(input.groupNames).filter(n => n.active !== false && n.source === 'invoice' && activeGroups.has(n.group_id)).forEach(n => {
    if (!aliases.has(n.name_key)) aliases.set(n.name_key, new Set());
    aliases.get(n.name_key).add(activeGroups.get(n.group_id));
  });
  const seen = new Set();
  for (const invoice of list(invoices)) {
    if (!invoice.id || seen.has(invoice.id)) throw new Error('Duplicate or missing NextTrade invoice identity in cost input');
    seen.add(invoice.id);
    if (options.floor && invoice.invoice_date < options.floor) continue;
    list(invoice.line_items).forEach((line, index) => {
      const quantity = amount(line.quantity), description = String(line.description || '').trim();
      const candidates = aliases.get(nameKey(description));
      const typed = pickCost(typedCosts.filter(c => normalizeProductKey(c.product_key) === normalizeProductKey(description)), invoice.invoice_date);
      const configuredUnit = list(input.nameUnits).find(u => u.name_key === nameKey(description))?.unit;
      const unit = unitKey(line.unit || configuredUnit);
      const identity = 'nexttrade-cost:' + invoice.id + ':' + index;
      const record = { invoice_id: invoice.id, source_key: invoice.source_key, revision: invoice.revision ?? null,
        line_index: index, line_id: line.id || null, invoice_date: invoice.invoice_date, invoice_number: invoice.invoice_number,
        customer: invoice.customer, currency: invoice.currency, invoice_included: invoice.included === true,
        invoice_status: invoice.status, description, quantity, unit: unit || null, source_line_amount_cents: cents(line.amount),
        cost_cents: null, reason: null, allocations: [], cost_evidence: null };
      records.push(record);
      const totals = list(invoice.line_items).map(l => cents(l.amount));
      const invoiceValid = totals.length && totals.every(Number.isSafeInteger) && totals.reduce((a, b) => a + b, 0) === cents(invoice.subtotal)
        && cents(invoice.subtotal) !== null && cents(invoice.tax) !== null && cents(invoice.total) === cents(invoice.subtotal) + cents(invoice.tax);
      record.eligible = invoice.company_id === 'NEXTRADE_BOOKS' && invoice.source_business_id === 'ab963999-2347-4d70-9c92-1795c39c6f21'
        && invoice.included === true && invoiceValid && invoice.invoice_date >= '2026-06-01'
        && !/^(VOID|VOIDED|DELETED|CANCELLED|CANCELED|SAVED)$/i.test(invoice.status || '');
      record.reason = quantity === null ? 'Product quantity missing from imported invoice line'
        : quantity <= 0 || amount(line.amount) < 0 ? 'Product quantity must be positive; returns require review'
        : invoice.currency !== 'USD' ? 'Product cost setup has no verified rate in this currency'
        : candidates?.size > 1 ? 'Ambiguous configured product mapping'
        : !candidates?.size && !typed ? 'Product description has no exact configured mapping'
        : !unit ? 'Product unit missing from imported line and existing setup'
        : line.unit && configuredUnit && unitKey(configuredUnit) !== unit ? 'Imported product unit conflicts with existing setup'
        : !Number.isFinite(Date.parse(invoice.invoice_date + 'T00:00:00Z')) ? 'Invoice date missing or invalid' : null;
      if (record.reason) return;
      record._identity = identity;
      record._typed = typed;
      syntheticInvoices.push({ id: identity, invoice_number: invoice.invoice_number, invoice_date: invoice.invoice_date,
        currency: invoice.currency, record_status: 'active', release_number: line.release_number || invoice.release_number || null });
      items.push({ id: identity, invoice_id: identity, description, quantity, unit_price: amount(line.unit_price) ?? (amount(line.amount) / quantity) });
      lineUnits.push({ invoice_item_id: identity, unit });
    });
  }
  const assembled = assembleProfitability({ ...input, invoices: syntheticInvoices, items,
    lineUnits, lineCosts: [], lineReleasePounds: [], terms: [], customerTerms: [], warehouseRows: [], warehouseOn: false });
  const byIdentity = new Map();
  assembled.cells.forEach(c => { if (!byIdentity.has(c.invoice_id)) byIdentity.set(c.invoice_id, []); byIdentity.get(c.invoice_id).push(c); });
  const claims = new Map();
  for (const record of records) {
    if (record.reason) continue;
    const cells = byIdentity.get(record._identity) || [];
    if (cells.length !== 1) { record.reason = 'Product or release mapping requires review'; continue; }
    const cell = cells[0];
    const typed = record._typed;
    record.cost_cents = cents(cell.base_cost);
    record.cost_evidence = { ...costEvidence(cell, 'base_cost', options.billReviews || new Map(), options.floor),
      setup_source: 'profitability_product_setup', setup_target: 'profitability', group_id: cell.group_id,
      quantity: record.quantity, unit: record.unit, rate_per_unit: record.cost_cents === null ? null : record.cost_cents / 100 / record.quantity,
      effective_date: null, estimate: cell.cost_method !== 'release', allocations: [] };
    if (record.cost_cents === null && typed && amount(typed.cost_per_unit) !== null && amount(typed.cost_per_unit) >= 0) {
      record.cost_cents = cents(record.quantity * Number(typed.cost_per_unit));
      record.cost_evidence = { method: 'typed_effective_cost', setup_source: 'product_costs', setup_target: 'pnl',
        product_key: typed.product_key, cost_id: options.floor && typed.effective_from < options.floor ? null : typed.id,
        quantity: record.quantity, unit: record.unit, rate_per_unit: Number(typed.cost_per_unit),
        effective_date: options.floor && typed.effective_from < options.floor ? null : typed.effective_from,
        history_hidden: !!options.floor && typed.effective_from < options.floor, estimate: true,
        allocated_cents: record.cost_cents, bills: [], allocations: [] };
    }
    if (!Number.isSafeInteger(record.cost_cents) || record.cost_cents < 0) {
      record.cost_cents = null; record.reason = 'Applicable product cost missing from existing setup'; continue;
    }
    if (cell.cost_method !== 'release') continue;
    if (cell.keep_unit || !(cell.pounds > 0)) { record.reason = 'Release product portion needs a verified compatible quantity'; record.cost_cents = null; continue; }
    for (const source of list(cell.cost_sources)) {
      const matches = list(input.billLines).filter(l => l.bill_id === source.bill_id && l.line_kind === 'item'
        && l.description === source.description && amount(l.qty) === source.qty && (l.unit || null) === source.unit
        && cents(l.cost_amount ?? l.amount) === cents(source.cost));
      if (matches.length !== 1 || !matches[0].id || !(source.pounds > 0) || cents(source.cost) === null) {
        record.reason = 'Supplier product portion identity is ambiguous'; record.cost_cents = null; break;
      }
      const sourceKey = source.bill_id + ':' + matches[0].id;
      const totalWeight = cell.cost_sources.reduce((n, s) => n + s.pounds, 0);
      const usedWeight = cell.pounds * source.pounds / totalWeight;
      const claim = { id: record._identity + ':' + sourceKey, bill_id: source.bill_id, bill_line_id: matches[0].id,
        source_date: source.bill_date, description: source.description,
        source_cost_cents: cents(source.cost), source_quantity: source.pounds, quantity: usedWeight,
        allocated_cents: Math.round(cents(source.cost) * usedWeight / source.pounds), currency: record.currency };
      record.allocations.push(claim);
      if (record.eligible) {
        if (!claims.has(sourceKey)) claims.set(sourceKey, []);
        claims.get(sourceKey).push({ record, claim });
      }
    }
  }
  // A shared source needs conserved product portions, not a bill-total match.
  // KTC purchase-pool use does not prove which units remain available to NextTrade.
  for (const entries of claims.values()) {
    const { claim } = entries[0];
    const ktcOverlap = list(options.ktcCells).some(c => list(c.cost_sources).some(s => s.bill_id === claim.bill_id && s.description === claim.description));
    const used = entries.reduce((n, e) => n + e.claim.quantity, 0);
    if (ktcOverlap || used > claim.source_quantity + 0.000001) {
      entries.forEach(({ record }) => { record.cost_cents = null;
        record.reason = ktcOverlap ? 'Shared KTC/NextTrade supplier product portion requires review' : 'Supplier product quantity overallocated across selected invoices'; });
    } else {
      const target = Math.round(claim.source_cost_cents * used / claim.source_quantity);
      const ordered = entries.map(e => ({ ...e, exact: claim.source_cost_cents * e.claim.quantity / claim.source_quantity }))
        .sort((a, b) => (b.exact % 1) - (a.exact % 1) || a.claim.id.localeCompare(b.claim.id));
      ordered.forEach(e => { e.claim.allocated_cents = Math.floor(e.exact); });
      let remainder = target - ordered.reduce((n, e) => n + e.claim.allocated_cents, 0);
      ordered.forEach(e => { if (remainder-- > 0) e.claim.allocated_cents++; });
    }
  }
  records.forEach(record => {
    delete record._identity; delete record._typed;
    if (record.reason) record.allocations = [];
    else if (record.allocations.length) record.cost_cents = record.allocations.reduce((n, a) => n + a.allocated_cents, 0);
    if (record.cost_evidence) {
      record.cost_evidence.allocated_cents = record.cost_cents;
      record.cost_evidence.allocations = record.allocations;
      record.cost_evidence.rate_per_unit = record.cost_cents === null ? null : record.cost_cents / 100 / record.quantity;
    }
  });
  return records;
}

export function attachNexttradeProductCosts(profitability, invoices, { floor } = {}) {
  const context = nexttradeContexts.get(profitability);
  if (!context) throw new Error('Product-cost setup context is unavailable');
  return { ...profitability, nexttrade_product_costs: buildNexttradeProductCosts(invoices, context.input, context.typedCosts,
    { floor, ktcCells: context.ktcCells, reportSelections: context.reportSelections, billReviews: context.billReviews }) };
}

// Cost confirmation must not change which customer invoices count as sales.
export function confirmedCostDb(db) {
  return {
    from(table) {
      const source = db.from(table);
      if (table !== 'vendor_bills') return source;
      return {
        select(columns) {
          return source.select(columns).eq('currency', 'USD')
            .eq('validation_status', 'validated').or('disputed.is.null,disputed.eq.false')
            .or('wave_business_id.is.null,wave_business_id.eq.' + US_WAVE_BUSINESS_ID);
        },
      };
    },
  };
}

export async function loadCashProfitability(db, { from, to, floor, includeNexttradeSales, reportSelections }) {
  const loaded = await loadProfitabilityInput(db);
  if (loaded.setup_needed) throw new Error('Shipment cost setup is not available. No profitability total was produced.');
  if (loaded.billsNote) throw new Error('Validated shipment bills could not be read. No profitability total was produced.');
  if (loaded.whNote) throw new Error('Warehouse shipment costs could not be verified. No profitability total was produced.');
  // Retain all sale quantities for allocation across invoices; the report engine applies
  // the authorized date range before returning rows. A period must not reuse a whole bill.
  // Customer-billed sales use the legacy invoice population, independently of the
  // cost-review gate. Included CNF shipping is a cost, never additional sales.
  const sales = assembleProfitability({ ...loaded.input });
  const eligible = await fetchAllRows(() => db.from('vendor_bills').select('id,validation_status,disputed')
    .eq('currency', 'USD')
    .or('wave_business_id.is.null,wave_business_id.eq.' + US_WAVE_BUSINESS_ID).order('id'));
  const billReviews = new Map(eligible.map(bill => [bill.id, bill.disputed ? 'disputed' : bill.validation_status]));
  const report = projectForWindow(assembleProfitability({ ...loaded.input,
    bills: loaded.input.bills.filter(bill => billReviews.has(bill.id)) }), floor);
  const estimates = assembleProfitability({ ...loaded.input, bills: [], billLines: [] });
  const estimateByCell = new Map(estimates.cells.map(c => [JSON.stringify([c.invoice_id, c.line_id, c.release]), c]));
  const releaseCells = new Map();
  report.cells.forEach(c => { if (!releaseCells.has(c.release)) releaseCells.set(c.release, []); releaseCells.get(c.release).push(c); });
  report.cells.forEach(c => {
    c.cost_review = {};
    c.cost_evidence = {};
    c.bonded_bills = c.origin === 'HOUSTON' ? loaded.input.bills.filter(b => billReviews.has(b.id) && b.bill_type === 'bonded_brokerage'
      && b.shipment_direction !== 'operational' && String(b.release_number || '').replace(/[^a-z0-9]/gi, '') === c.release)
      .map(b => ({ bill_id: b.id, bill_number: b.bill_number, vendor: b.vendor_name, bill_date: b.bill_date, amount: Number(b.total_amount) })) : [];
    for (const category of ['base_cost', 'commission', 'inbound_allowance', 'brokerage', 'bonded', 'trucking_cost', 'freight_cost', 'shipping_other', 'shipping_combined_share']) {
      c.cost_evidence[category] = costEvidence(c, category, billReviews, floor);
      if (!['base_cost', 'commission', 'inbound_allowance'].includes(category) && c.release) {
        const peers = releaseCells.get(c.release);
        c.cost_evidence[category].allocation_weight_lb = peers.every(p => Number.isFinite(p.pounds)) ? peers.reduce((n, p) => n + p.pounds, 0) : null;
        c.cost_evidence[category].release_total_cents = peers.every(p => Number.isFinite(p[category])) ? peers.reduce((n, p) => n + Math.round(p[category] * 100), 0) : null;
      }
    }
    const baseline = estimateByCell.get(JSON.stringify([c.invoice_id, c.line_id, c.release]));
    for (const component of ['base_cost', 'commission', 'trucking_cost', 'freight_cost']) {
      const sources = component === 'base_cost' || component === 'commission' ? c.cost_sources || []
        : (c.outbound_bills || []).filter(b => b.type === (component === 'trucking_cost' ? 'trucking' : 'shipping'));
      const ids = [...new Set(sources.map(b => b.bill_id).filter(Boolean))];
      if (!ids.length) continue;
      c.cost_review[component] = { bill_ids: ids, status: ids.some(id => billReviews.get(id) === 'disputed') ? 'disputed' : ids.every(id => billReviews.get(id) === 'validated') ? 'validated' : 'unreviewed',
        estimate_before_bill: baseline?.[component] ?? null };
    }
  });
  const result = { ...report, can_see_margin: true, reviewed_costs_only: false, cost_review_available: true, window_floor: floor,
    estimate_cells: estimates.cells,
    sales_cells: sales.cells.map(({ invoice_id, line_id, release, goods_revenue, transport_revenue }) =>
      ({ invoice_id, line_id, release, goods_revenue, transport_revenue })),
    warehouse_note: loaded.whNote, cost_confirmation_rule: 'unreviewed_bills_provisional_recheck_on_validation' };
  if (includeNexttradeSales) {
    const typedCosts = await fetchAllRows(() => db.from('product_costs')
      .select('id,product_key,product_label,cost_per_unit,effective_from').order('effective_from'));
    nexttradeContexts.set(result, { input: { ...loaded.input, bills: loaded.input.bills.filter(b => billReviews.has(b.id)) },
      typedCosts, ktcCells: sales.cells, reportSelections, billReviews });
  }
  return result;
}

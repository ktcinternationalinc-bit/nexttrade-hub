import { indexReportSelections, reportSelectionMetadata } from './profitability-report-selections';
import { fundingIdentity } from './party-funds';

// Read-only management reporting over already-authorized source projections.
// *_cents are integer native-currency minor units (USD/CAD/EUR use cents).
// Null is unknown/restricted, not zero. Known subtotals never certify coverage.
const list = value => Array.isArray(value) ? value : [];
const number = value => value !== null && value !== undefined && value !== '' && typeof value !== 'boolean' && Number.isFinite(Number(value)) ? Number(value) : null;
const minor = value => { const n = number(value); return n === null ? null : Math.round((n + Math.sign(n) * Number.EPSILON) * 100); };
const integer = value => { const n = number(value); return Number.isSafeInteger(n) ? n : null; };
const day = value => { const s = String(value || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s ? s : null; };
const currencyOf = (row, fallback = 'USD') => String(row.currency || row.iso_currency || fallback).toUpperCase();
const sum = (rows, field) => rows.reduce((total, row) => total + (row[field] ?? 0), 0);
const addKnown = values => values.some(v => v === null) ? null : values.reduce((a, b) => a + b, 0);
const clone = value => value === undefined ? null : JSON.parse(JSON.stringify(value));
const shipmentCategory = value => /supplier|vendor_payment|goods|cogs|purchase|commission|freight|truck|shipping|broker|bond|customs|transport|inventory/i.test(value || '');
const overheadCategory = value => /rent|lease|warehouse|office|payroll|salar|wage|staff|insurance|utilit|software|subscription|telephone|internet|partner|management|professional|contract(?:ed|or)?[ _-]+labou?r|tax|bank_fee|legal|accounting/i.test(value || '');
const otherIncomeCategory = value => /^other[ _-]+income$/i.test(String(value || '').trim());
const isOtherIncome = (category, details) => details.kind === 'other_income' || otherIncomeCategory(category) || otherIncomeCategory(details.label);
const nonExpense = row => isOtherIncome(row.category, row) || ['not_pnl', 'transfer', 'income'].includes(row.kind) || /^(transfer|loan_principal|owner_draw|owner_contribution|sales_ktc_managed_income)$/.test(row.category || '');
const professionalFee = value => /^professional[ _]fees$/i.test(value || '');
const cambridgeFeeCategory = value => /^cambridge[ _]rewinding[ _]inspection[ _]fee$/i.test(value || '');
const cambridgeFeeLine = line => line.line_kind === 'charge' && /^Cambridge rewinding (?:&\s*|and\s+)?inspection fee\b/i.test(String(line.description || '').trim());
const cellKey = c => c.invoice_id && c.line_id ? [c.invoice_id, c.line_id, c.release || ''].join(':') : null;

export function summarizeVendorBills(bills, nexttradeBillIds, months) {
  const excludedIds = new Set(nexttradeBillIds);
  const monthRows = new Map(months.map(month => [month, { month, count: 0, missing: 0, amounts: new Map() }]));
  for (const bill of bills) {
    if (excludedIds.has(bill.id) || (bill.record_status && bill.record_status !== 'active')) continue;
    const totals = monthRows.get(day(bill.bill_date)?.slice(0, 7));
    if (!totals) continue;
    totals.count++;
    const currency = currencyOf(bill, '').trim();
    const amount = minor(bill.total_amount);
    if (!/^[A-Z]{3}$/.test(currency) || !Number.isSafeInteger(amount)) {
      totals.missing++;
      continue;
    }
    const signed = /^credit/i.test(bill.bill_type || '') ? -Math.abs(amount) : amount;
    totals.amounts.set(currency, (totals.amounts.get(currency) || 0) + signed);
  }
  return [...monthRows.values()].map(({ amounts, ...row }) => ({ ...row, amounts: Object.fromEntries([...amounts].sort()) }));
}

function apportion(amount, weights, keys) {
  const total = weights.reduce((a, b) => a + b, 0);
  const values = weights.map(w => Math.floor(amount * w / total));
  const order = weights.map((w, i) => ({ i, fraction: amount * w / total - values[i] }))
    .sort((a, b) => b.fraction - a.fraction || keys[a.i].localeCompare(keys[b.i]));
  let remaining = amount - values.reduce((a, b) => a + b, 0);
  for (const entry of order) { if (remaining-- <= 0) break; values[entry.i]++; }
  return values;
}

function bankCategory(bank) {
  const usable = value => typeof value === 'string' && value.trim() && !/^(uncategorized|unclassified|unknown|expense|income|needs_clarification)$/i.test(value);
  // v55.83-AHI — a Nextrade / RTM line's own category (company_category) comes before an older KTC classification on the same line; a KTC line has none
  const hub = [bank.hub_category, bank.company_category, bank.classification, bank.category].find(usable);
  const wave = bank.wave_category_is_uncategorized !== true && [bank.wave_category_name, bank.wave_account_name].find(usable);
  return hub || wave || 'uncategorized';
}

function groups(rows) {
  const by = new Map();
  rows.filter(r => r.included).forEach(row => {
    const key = row.currency + ':' + row.category;
    if (!by.has(key)) by.set(key, { key, label: row.category, currency: row.currency, cents: 0, rows: [] });
    const group = by.get(key);
    group.rows.push(row);
    group.cents = group.cents === null || row.signed_cents === null ? null : group.cents + row.signed_cents;
  });
  return [...by.values()].sort((a, b) => a.key.localeCompare(b.key));
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
}

function revisionOf(value) {
  const text = JSON.stringify(stable(value));
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return 'pcf-v1-' + (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Inputs: profitability report cells; periods[].stats = authenticated period_stats.
 * Prefer stats.raw_bank_transactions (posted_date, amount_abs, direction, currency,
 * account type, pending/review_status) over the legacy signed ktc_transactions rows.
 * Optional stats.raw_bills uses vendor_bills fields and existing service_date if any.
 * Optional cell.cost_coverage[component] = {currency, estimate_cents, allocations:
 * [{id, bill_id, confirmed, actual_cents, covered_estimate_cents}]} describes ONLY
 * this sale line's portion, not an entire multi-shipment bill. Unconfirmed entries
 * retain the estimate. No coverage fields are inferred from bill/payment totals.
 * Optional cell.rtm_cost_coverage[component] = [{id, bill_id, currency,
 * represented_cents}] identifies a bill portion ALREADY in that component's
 * current cost (including estimates). IDs identify disjoint cost allocations,
 * not payments. This contract does not replace costs or validate a bill.
 * No billed/payment aggregate is reverse-engineered into restricted source detail.
 */
export function buildProfitabilityCashFlow(input = {}, options = {}) {
  const reportSelections = indexReportSelections(options.reportSelections);
  const profitability = input.profitability || {};
  const periods = list(input.periods);
  const settings = {
    includeKtc: options.includeKtc !== false,
    includeNexttrade: options.includeNexttrade === true,
    includeNexttradeSales: options.includeNexttradeSales === true,
    exclude1003: options.exclude1003 === true,
    from: day(options.from || profitability.period?.from || periods[0]?.from),
    to: day(options.to || profitability.period?.to || periods[periods.length - 1]?.to),
    currency: String(options.currency || 'USD').toUpperCase(),
  };
  const warnings = [];
  const warningKeys = new Set();
  function warn(code, message, sourceId = null, date = null) {
    if (date && (settings.from && date < settings.from || settings.to && date > settings.to)) return;
    const month = date ? date.slice(0, 7) : null;
    const key = [code, sourceId, month].join('|');
    if (!warningKeys.has(key)) { warningKeys.add(key); warnings.push({ code, message, sourceId, month }); }
  }
  const inRange = date => !!date && (!settings.from || date >= settings.from) && (!settings.to || date <= settings.to);
  const pRows = [], cashRows = [], cardRows = [], wireGroups = [];
  const sales = [];
  const sourcePeriods = [];
  const cells = list(profitability.cells);
  const disputedBills = new Set(list(profitability.disputed_bill_ids));
  const rawBillById = new Map();
  for (const period of periods) {
    for (const bill of [...list((period.stats || period).raw_bills), ...list((period.stats || period).rtm_linked_bills)]) {
      const id = bill.bill_id || bill.id;
      if (!id) continue;
      rawBillById.set(id, bill);
      if (bill.disputed) disputedBills.add(id);
    }
  }
  function validatedRtmBill(link) {
    const source = rawBillById.get(link.bill_id) || link.source_bill;
    return !!link.bill_id && !disputedBills.has(link.bill_id) && !source?.disputed
      && source?.record_status === 'active' && source.validation_status === 'validated';
  }
  const billCostOnHold = id => disputedBills.has(id);
  const revenueHidden = profitability.revenue_hidden === true || profitability.revenue_restricted === true;
  const marginHidden = revenueHidden || profitability.can_see_margin === false || cells.some(c => c.profit === undefined || c.goods_profit === undefined);
  const salesUnavailable = profitability.ok === false || profitability.setup_needed || !Array.isArray(profitability.cells) || cells.some(c => !day(c.invoice_date));
  const reviewedCostsOnly = profitability.reviewed_costs_only === true;
  if (!settings.from || !settings.to || settings.from > settings.to) warn('invalid_period', 'A valid inclusive date range is required.');
  if (salesUnavailable) warn('sales_unavailable', 'Invoice profitability cells were not available.');
  if (marginHidden) warn('margin_restricted', 'Margin fields are withheld. They are not reconstructed from other values.');
  if (revenueHidden) warn('revenue_restricted', 'Sales fields are withheld.');
  if (profitability.window_floor) warn('history_window', 'The source report is limited by the authorized history window.');
  if (profitability.inbound_history?.limited) warn('inbound_history_limited', profitability.inbound_history.label);
  if (settings.currency !== 'USD') warn('profitability_currency_scope', 'The existing profitability source covers USD sales only; other-currency sales coverage is unavailable.');
  warn('coverage_unverified', 'Loaded records do not prove complete historical account, invoice, bill or import coverage.');
  warn('opening_closing_unavailable', 'Reconciled opening and closing bank balances are not supplied.');
  warn('overhead_coverage_unavailable', 'Complete service-period operating expenses, credits and unbilled costs are not supplied.');
  warn('cost_reconciliation_unavailable', 'Shipment cells retain source cost choices. Partial actual-versus-estimate replacement and inbound inventory coverage require explicit reviewed allocations.');
  if (!reviewedCostsOnly && !profitability.cost_review_available) warn('cost_review_unavailable', 'The legacy profitability source may use unreviewed bills. Source-cost subtotals are visible, but confirmed shipment profit is unavailable.');
  if (profitability.bills_note) warn('shipment_bills_unavailable', 'The shipment source reported unavailable bill evidence.');

  function coveredCost(cell, component, currency, sourceId, date) {
    const evidence = cell.cost_coverage?.[component];
    if (!evidence) return null;
    const estimate = integer(evidence.estimate_cents);
    let actual = 0, covered = 0, valid = estimate !== null && estimate >= 0 && evidence.currency === currency;
    const seen = new Map();
    const allocations = [];
    list(evidence.allocations).forEach(a => {
      if (billCostOnHold(a.bill_id)) return;
      if (a.confirmed !== true) { warn('cost_confirmation_pending', 'Unconfirmed bill allocation retains the original estimate.', sourceId, date); return; }
      const amount = integer(a.actual_cents), portion = integer(a.covered_estimate_cents);
      if (!a.id || !a.bill_id || amount === null || amount < 0 || portion === null || portion < 0) { valid = false; return; }
      if (seen.has(a.id)) {
        if (seen.get(a.id) !== amount + ':' + portion) valid = false;
        return;
      }
      seen.set(a.id, amount + ':' + portion);
      allocations.push({ id: a.id, bill_id: a.bill_id, actual_cents: amount });
      actual += amount; covered += portion;
    });
    if (covered > estimate) valid = false;
    if (!valid) { warn('cost_coverage_conflict', 'Explicit cost coverage is incomplete, overallocated or uses another currency.', sourceId, date); return { cents: null, estimate: null, actual: null, variance: null }; }
    return { cents: estimate - covered + actual, estimate: estimate - covered, actual, variance: actual - covered, allocations };
  }

  // Resolve shared purchase pools before the report date filter. Never let each
  // displayed cell consume the same whole bill or reset its available quantity.
  const supplierCoverage = new Map(), supplierStockSources = new Map();
  if (Array.isArray(profitability.estimate_cells) && !marginHidden) {
    const estimates = new Map(profitability.estimate_cells.map(c => [cellKey(c), c]));
    const pools = new Map(), sourceOwners = new Map();
    cells.filter(c => c.cost_method === 'release' && !c.cost_sources_hidden && cellKey(c) && list(c.cost_sources).length
      && !c.cost_sources.some(source => billCostOnHold(source.bill_id))).forEach(c => {
      const sources = list(c.cost_sources);
      const sourceKeys = sources.map(s => s.bill_id && (s.line_id ? s.bill_id + ':' + s.line_id
        : JSON.stringify([s.bill_id, s.description, s.qty, s.unit, s.pounds, s.cost, s.commission])));
      const key = String(c.group_id || '') + ':' + sourceKeys.slice().sort().join('|');
      if (!pools.has(key)) pools.set(key, { key, sources, sourceKeys, cells: [], valid: !!c.group_id && sourceKeys.every(Boolean) && new Set(sourceKeys).size === sources.length });
      const pool = pools.get(key);
      if (!pool.cells.some(old => cellKey(old) === cellKey(c))) pool.cells.push(c);
      sourceKeys.forEach(k => {
        if (!sourceOwners.has(k)) sourceOwners.set(k, new Set());
        sourceOwners.get(k).add(key);
      });
    });
    pools.forEach(pool => {
      const rows = pool.cells.slice().sort((a, b) => cellKey(a).localeCompare(cellKey(b)));
      const weights = rows.map(c => number(c.pounds));
      const purchaseWeights = pool.sources.map(s => number(s.pounds));
      const valid = pool.valid && pool.sourceKeys.every(k => sourceOwners.get(k).size === 1)
        && rows.every(c => c.keep_unit !== true) && weights.every(w => w > 0) && purchaseWeights.every(w => w > 0)
        && pool.sources.every(s => minor(s.cost) !== null && minor(s.cost) >= 0 && minor(s.commission) !== null && minor(s.commission) >= 0);
      if (!valid) {
        rows.forEach(c => { supplierCoverage.set(cellKey(c), { base_cost: { cents: null, actual: null, estimate: null }, commission: { cents: null, actual: null, estimate: null } });
          warn('supplier_coverage_unresolved', 'Supplier pool has ambiguous shared identities, missing quantity/cost, or incompatible units; no quantity conversion is inferred.', c.invoice_id, day(c.invoice_date)); });
        return;
      }
      const sold = weights.reduce((a, b) => a + b, 0), bought = purchaseWeights.reduce((a, b) => a + b, 0);
      const coveredFraction = Math.min(1, bought / sold);
      // D3 (Max 9 Dec: "you're going to stretch it") — when more was sold than the same-release bill shows, the part past the bill is
      // charged at the bill's own rate (rate × pounds sold), shown as an estimate; no cap at the bill, no fall-back to "unknown".
      if (sold > bought) warn('supplier_sold_more_than_billed', 'More was sold on this release than the supplier bill shows; the cost past the bill is the bill rate × the pounds sold (estimate).', rows[0].invoice_id, day(rows[0].invoice_date));
      const keys = rows.map(cellKey);
      ['base_cost', 'commission'].forEach(component => {
        const sourceField = component === 'base_cost' ? 'cost' : 'commission';
        const purchase = pool.sources.reduce((a, s) => a + minor(s[sourceField]), 0);
        const used = Math.round(purchase * Math.min(1, sold / bought));
        const actual = apportion(used, weights, keys);
        const sourceBudgets = apportion(used, pool.sources.map(s => minor(s[sourceField])), pool.sourceKeys);
        if (!profitability.window_floor || rows.every(c => day(c.invoice_date) >= profitability.window_floor)) {
          pool.sources.forEach((s, j) => {
            if (!s.line_id || minor(s[sourceField]) <= 0) return;
            const id = JSON.stringify(['supplier-stock', component, s.bill_id, s.line_id]);
            supplierStockSources.set(id, { id, bill_id: s.bill_id, bill_line_id: s.line_id,
              currency: currencyOf(rows[0]), source_cost_cents: minor(s[sourceField]),
              remaining_cents: minor(s[sourceField]) - sourceBudgets[j], source_quantity: purchaseWeights[j],
              unit: 'lb', status: 'source_quantity_remaining' });
          });
        }
        // the part sold past the bill, at the bill's own rate (D3 stretch), shared by pounds sold
        const stretched = sold > bought ? apportion(Math.round(purchase * (sold - bought) / bought), weights, keys) : rows.map(() => 0);
        rows.forEach((c, i) => {
          const fallback = estimates.get(cellKey(c));
          const original = fallback?.cost_method === 'manual' ? minor(fallback[component]) : null;
          const remaining = coveredFraction === 1 ? 0 : stretched[i];
          if (!supplierCoverage.has(cellKey(c))) supplierCoverage.set(cellKey(c), {});
          const parts = apportion(actual[i], sourceBudgets, pool.sourceKeys);
          const fundingCoverage = pool.sources.flatMap((source, j) => {
            sourceBudgets[j] -= parts[j];
            return source.line_id && parts[j] > 0 ? [{ id: JSON.stringify(['purchase-cost', keys[i], component, source.bill_id, source.line_id]),
              bill_id: source.bill_id, currency: currencyOf(c), represented_cents: parts[j] }] : [];
          });
          supplierCoverage.get(cellKey(c))[component] = { cents: remaining === null ? null : actual[i] + remaining,
            actual: actual[i], estimate: remaining, variance: original === null ? null : actual[i] - Math.round(original * coveredFraction),
            covered_quantity: weights[i] * coveredFraction, estimated_quantity: weights[i] * (1 - coveredFraction), unit: 'lb',
            unsold_source_cost_cents: purchase - used, rtm_cost_coverage: fundingCoverage };
          if (remaining === null) warn('supplier_remainder_missing', 'Confirmed supplier quantity covers only part of sales and the remaining manual estimate is unavailable.', c.invoice_id, day(c.invoice_date));
        });
      });
    });
  }

  function row(base, extra = {}) {
    return { id: base.id, sourceId: base.sourceId || base.id, sourceType: base.sourceType,
      date: base.date || null, month: base.date ? base.date.slice(0, 7) : null,
      currency: base.currency || 'USD', company: base.company || 'KTC', category: base.category || 'uncategorized',
      label: base.label || base.category || 'Uncategorized', cents: base.cents ?? null,
      signed_cents: base.signed_cents ?? null, included: base.included !== false,
      status: base.status || 'reported', reason: base.reason || null, ...extra };
  }
  const salesCells = Array.isArray(profitability.sales_cells)
    ? new Map(profitability.sales_cells.map(c => [cellKey(c), c])) : null;
  const salesSelectionRows = new Map();
  const seenCells = new Map();
  cells.forEach((cell, index) => {
    const date = day(cell.invoice_date);
    if (date && !inRange(date)) return;
    const identity = cellKey(cell) || 'source-index:' + index;
    if (seenCells.has(identity)) {
      warn('duplicate_invoice_cell', 'Repeated invoice-line identity was not counted again.', identity, date);
      return;
    }
    seenCells.set(identity, cell);
    const currency = currencyOf(cell);
    let reason = !date ? 'Invoice date missing' : currency !== settings.currency ? 'Different native currency' : null;
    if (/^(draft|proforma|void|voided|deleted|cancelled)$/i.test(cell.invoice_status || cell.record_status || '')) reason = 'Draft, proforma or void invoice';
    if (cell.advance_only === true || cell.recognition_exception === true) reason = 'Revenue recognition requires review';
    const saleChoice = reportSelectionMetadata({ id: 'sales:invoice:' + cell.invoice_id, category: 'sales:KTC',
      company: 'KTC', month: date?.slice(0, 7), currency }, 'profitability', reportSelections, !!cell.invoice_id && !reason && !revenueHidden);
    const sourceReason = reason;
    if (saleChoice.report_excluded) reason = 'Excluded from internal report by saved invoice ' + saleChoice.selection_choice + ' choice';
    const included = !reason;
    if (reason) warn('invoice_excluded', reason, cell.invoice_id || identity, date);
    const firstRow = pRows.length;
    const base = { sourceId: cell.invoice_id || identity, sourceType: 'invoice_line', date, currency, included, reason };
    const detail = { ...saleChoice, source_included: !sourceReason, source_reason: sourceReason,
      invoice_id: cell.invoice_id || null, ref: cell.invoice || null, who: cell.customer || null,
      release: cell.release_raw || cell.release || null, release_scope_key: cell.release || cell.release_raw || null, line_id: cell.line_id || null,
      description: cell.cost_correction?.description || cell.description || null, product: cell.product || null,
      cnf_shipping_included: cell.cnf_shipping_included === true, shipping_weight_lb: cell.pounds ?? null };
    const sale = salesCells ? salesCells.get(cellKey(cell)) : cell;
    const revenue = [sale?.goods_revenue, sale?.transport_revenue].map(v => revenueHidden ? null : minor(v));
    const choiceKey = JSON.stringify([cell.invoice_id, date?.slice(0, 7), currency]);
    if (!salesSelectionRows.has(choiceKey)) salesSelectionRows.set(choiceKey, row({ ...base,
      id: 'sales:invoice:' + cell.invoice_id, sourceType: 'invoice_selection', category: 'sales:KTC', cents: 0, signed_cents: 0 }, detail));
    const selectionRow = salesSelectionRows.get(choiceKey);
    selectionRow.cents = addKnown([selectionRow.cents, ...revenue]);
    selectionRow.signed_cents = selectionRow.cents;
    if (!saleChoice.selection_eligible) { selectionRow.selection_eligible = false; selectionRow.included = false; }
    ['goods_revenue', 'transport_revenue'].forEach((category, i) => pRows.push(row({ ...base, id: identity + ':' + category, category,
      cents: revenue[i], signed_cents: revenue[i], status: revenue[i] === null ? 'missing' : 'reported' }, { ...detail, profit_component: i === 0 ? 'goods' : 'transport' })));
    const costFields = ['base_cost', 'commission', 'inbound_allowance', 'brokerage', 'bonded'];
    const combined = minor(cell.shipping_combined_share);
    const costs = [];
    const costRecords = [];
    if (!marginHidden) {
      costFields.concat(['trucking_cost', 'freight_cost', 'shipping_other', 'shipping_combined_share']).forEach(category => {
        const coverage = coveredCost(cell, category, currency, cell.invoice_id || identity, date) || supplierCoverage.get(cellKey(cell))?.[category];
        let amount = coverage ? coverage.cents : minor(cell[category]);
        if (!coverage && amount === null && cell.outbound_cost === 0 && (category === 'trucking_cost' && cell.trucking_kind === 'own_transport'
          || category === 'freight_cost' && cell.freight_kind === 'own_transport')) amount = 0;
        if (!coverage && amount === null && (category === 'shipping_other' || category === 'shipping_combined_share')) return;
        // A supplied combined share replaces absent components, not known components.
        if (!coverage && amount === null && (combined !== null || cell.shipping_total_resolved === true) && ['trucking_cost', 'freight_cost'].includes(category)) return;
        const kind = category === 'base_cost' && cell.cost_correction_applied ? 'manual' : category === 'base_cost' || category === 'commission' ? cell.cost_method
          : category === 'trucking_cost' ? cell.trucking_kind : category === 'freight_cost' ? cell.freight_kind : null;
        const review = cell.cost_review?.[category];
        const disputed = !coverage && (review?.status === 'disputed'
          || list(review?.bill_ids).some(id => disputedBills.has(id))
          || list(cell.cost_evidence?.[category]?.bills).some(bill => disputedBills.has(bill.bill_id)));
        if (disputed) amount = null;
        const pendingBill = review?.status === 'unreviewed' && !disputed;
        const receipt = category === 'inbound_allowance' && cell.inbound_receipt_cost?.applied === true ? cell.inbound_receipt_cost : null;
        const receiptPartsValid = !receipt || [receipt.amount_cents, receipt.confirmed_cents, receipt.unreviewed_cents, receipt.estimated_cents]
          .every(value => Number.isSafeInteger(value) && value >= 0)
          && receipt.amount_cents === amount && receipt.confirmed_cents + receipt.unreviewed_cents + receipt.estimated_cents === amount
          && list(receipt.allocations).every(part => part.id && part.bill_id && Number.isSafeInteger(part.actual_cents) && part.actual_cents >= 0)
          && new Set(list(receipt.allocations).map(part => part.id)).size === list(receipt.allocations).length
          && sum(list(receipt.allocations), 'actual_cents') === receipt.confirmed_cents + receipt.unreviewed_cents;
        if (!receiptPartsValid) { amount = null; warn('inbound_cost_parts_conflict', 'Receipt cost details do not reconcile. No complete order cost was produced.', cell.invoice_id, date); }
        const receiptParts = receipt && receiptPartsValid && !disputed ? receipt : null;
        const estimate = receiptParts ? receiptParts.estimated_cents > 0 : coverage ? coverage.estimate > 0 : amount !== null && amount !== 0 && (category === 'inbound_allowance' || category === 'shipping_combined_share'
          || /manual|estimate|assumed/.test(kind || '') || ['base_cost', 'commission'].includes(category) && kind !== 'release'
          || category === 'bonded' && /standard|allowance/i.test(cell.bonded_from || ''));
        const r = row({ ...base, id: identity + ':' + category, category, cents: amount, signed_cents: amount === null ? null : -amount,
          status: disputed ? 'disputed_bill' : amount === null ? 'missing' : pendingBill ? 'unreviewed_bill' : estimate ? 'estimate' : coverage ? 'confirmed_allocation' : review?.status === 'validated' ? 'validated_bill' : reviewedCostsOnly ? 'reported' : 'unverified_cost' },
        { ...detail, profit_component: costFields.includes(category) || cell.cnf_shipping_included ? 'goods' : 'transport',
          included_shipping_cost: !costFields.includes(category) && cell.cnf_shipping_included === true,
          estimated_cents: receiptParts ? receiptParts.estimated_cents : coverage ? coverage.estimate : estimate ? amount : 0,
          unreviewed_bill_cents: receiptParts ? receiptParts.unreviewed_cents : pendingBill ? amount : 0, bill_review_status: disputed ? 'disputed' : review?.status || null, bill_ids: review?.bill_ids || [],
          estimate_before_bill_cents: minor(review?.estimate_before_bill),
          bill_variance_cents: amount === null || minor(review?.estimate_before_bill) === null ? null : amount - minor(review.estimate_before_bill),
          confirmed_cents: receiptParts ? receiptParts.confirmed_cents : pendingBill || disputed ? null : coverage ? coverage.actual : review?.status === 'validated' && !estimate ? amount : null, variance_cents: coverage ? coverage.variance : null,
          covered_quantity: coverage?.covered_quantity ?? null, estimated_quantity: coverage?.estimated_quantity ?? null, cost_unit: coverage?.unit || null,
          costing_basis: category === 'base_cost' || category === 'commission' ? kind || 'source_cost' : kind || category });
        r.cost_evidence = coverage ? { ...cell.cost_evidence?.[category], method: 'confirmed_coverage', allocated_cents: amount,
          allocations: coverage.allocations || [],
          actual_cents: coverage.actual, estimated_cents: coverage.estimate, covered_quantity: coverage.covered_quantity,
          estimated_quantity: coverage.estimated_quantity, unit: coverage.unit, bills: cell.cost_evidence?.[category]?.bills || [], allocation_kind: 'confirmed_coverage' }
          : disputed ? null : cell.cost_evidence?.[category] || null;
        if (category === 'base_cost') {
          r.unit_cost = amount === null ? null : coverage && cell.goods_cost_quantity > 0
            ? amount / 100 / cell.goods_cost_quantity : cell.goods_cost_rate;
          r.unit_cost_unit = cell.goods_cost_unit;
          if (cell.cost_correction) r.cost_correction = { ...cell.cost_correction, rate_editable: !coverage && kind !== 'release' };
        }
        pRows.push(r); costRecords.push(r); costs.push(amount);
        if (included && amount === null) warn('missing_shipment_cost', 'A required shipment cost is unknown, not zero: ' + category + '.', cell.invoice_id || identity, date);
      });
    }
    if (included) {
      const totalRevenue = addKnown(revenue);
      const totalCost = marginHidden ? null : addKnown(costs);
      const suppliedProfitKnown = minor(cell.goods_profit) !== null && minor(cell.transport_profit) !== null;
      const goodsCosts = addKnown(costRecords.filter(r => r.profit_component === 'goods').map(r => r.cents));
      const transportCosts = addKnown(costRecords.filter(r => r.profit_component === 'transport').map(r => r.cents));
      const cnfCost = cell.cnf_shipping_included && minor(cell.cnf_shipping_cost) === null ? null
        : addKnown(costRecords.filter(r => r.included_shipping_cost).map(r => r.cents));
      const goodsKnown = !marginHidden && minor(cell.goods_profit) !== null && revenue[0] !== null && goodsCosts !== null;
      const transportKnown = !marginHidden && minor(cell.transport_profit) !== null && revenue[1] !== null && transportCosts !== null;
      pRows.slice(firstRow).forEach(record => { record.profit_component_known = record.profit_component === 'goods' ? goodsKnown : transportKnown; });
      sales.push({ month: date.slice(0, 7), release: cell.release || cell.release_raw || null, goodsRevenue: revenue[0], transportRevenue: revenue[1],
        cnfCost: marginHidden ? null : cnfCost,
        productNet: marginHidden || revenue[0] === null || cnfCost === null ? null : revenue[0] - cnfCost,
        goodsProfit: marginHidden || minor(cell.goods_profit) === null || revenue[0] === null || goodsCosts === null ? null : revenue[0] - goodsCosts,
        transportProfit: marginHidden || minor(cell.transport_profit) === null || revenue[1] === null || transportCosts === null ? null : revenue[1] - transportCosts,
        revenue: totalRevenue, knownRevenue: revenue.reduce((a, b) => a + (b ?? 0), 0),
        cost: totalCost, knownCost: sum(costRecords, 'cents'),
        profit: !marginHidden && suppliedProfitKnown && totalRevenue !== null && totalCost !== null ? totalRevenue - totalCost : null,
        estimated: sum(costRecords, 'estimated_cents'), unreviewed: sum(costRecords, 'unreviewed_bill_cents'), confirmed: sum(costRecords, 'confirmed_cents'), missing: costs.filter(v => v === null).length });
    }
  });

  const seenBank = new Map(), seenBills = new Map(), seenNt = new Map(), wires = new Map(), splits = new Map();
  const expenseCategories = new Map(), paymentLinks = new Map(), linkSources = new Set();
  const rtmFundingBank = new Map();
  const rtmLinkedBills = new Map();
  const ntBillIds = new Set();
  const nexttradeSplitsByBill = new Map();
  const comparisons = [];
  const ntCashSources = new Map();
  const ntInvoices = new Map();
  periods.forEach(period => {
    const stats = period.stats || {};
    const from = day(period.from || stats.from), to = day(period.to || stats.to);
    const restricted = stats.rows_visible === false || stats.totals_masked === true || stats.revenue_restricted === true || !!stats.spending_restricted;
    const failed = stats.ok === false || !!stats.error;
    const comparison = stats.paid_comparison || stats.comparePaid || stats.paidComparison;
    const comparisonVisible = !restricted && !failed && comparison && !comparison.unavailable && comparison.rows_visible !== false;
    sourcePeriods.push({ from, to, bankAvailable: !restricted && !failed && Array.isArray(stats.raw_bank_transactions),
      billsAvailable: !restricted && !failed && Array.isArray(stats.raw_bills),
      nexttradeInvoicesAvailable: !restricted && !failed && !revenueHidden && stats.nexttrade_invoices_available === true && Array.isArray(stats.nexttrade_invoice_sources),
      nexttradeAvailable: !restricted && !failed && (Array.isArray(stats.nexttrade_expense_sources) || !!comparisonVisible && Array.isArray(comparison.nextrade_charges?.rows)) && !stats.internal_expenses_error,
      nexttradeCashAvailable: !restricted && !failed && Array.isArray(stats.nexttrade_expense_sources) && !stats.internal_expenses_error, restricted, failed });
    if (restricted || failed) { warn(restricted ? 'period_restricted' : 'period_unavailable', restricted ? 'Financial detail is restricted; totals are not reconstructed.' : 'Financial sources failed to load.', null, from); return; }
    if (!revenueHidden && stats.nexttrade_invoices_available === true) list(stats.nexttrade_invoice_sources).forEach(invoice => {
      if (invoice.company_id !== 'NEXTRADE_BOOKS' || invoice.source_business_id !== 'ab963999-2347-4d70-9c92-1795c39c6f21') return;
      const date = day(invoice.invoice_date);
      if (date && !inRange(date)) return;
      const key = invoice.source_key || invoice.id;
      const old = ntInvoices.get(key);
      if (old) { if (JSON.stringify(stable(old.invoice)) !== JSON.stringify(stable(invoice))) old.conflict = true; }
      else ntInvoices.set(key, { invoice, conflict: false });
    });
    if (stats.internal_expenses_error) warn('nexttrade_source_error', String(stats.internal_expenses_error), null, from);
    list(stats.expense_categories).forEach(c => { if (c.key) expenseCategories.set(c.key, c); });
    list(stats.rtm_funding_bank).forEach(bank => rtmFundingBank.set(bank.id, bank));
    list(stats.rtm_linked_bills).forEach(bill => {
      const date = day(bill.bill_date);
      if (bill.id && date && !inRange(date) && (!profitability.window_floor || date >= profitability.window_floor)) rtmLinkedBills.set(bill.id, bill);
    });
    list(stats.bill_payment_links).filter(p => !p.voided).forEach(p => {
      if (p.bank_transaction_id && p.bill_id) paymentLinks.set(p.id || JSON.stringify([p.bank_transaction_id, p.bill_id, p.amount]), p);
    });
    list(stats.nexttrade_bill_ids).forEach(id => ntBillIds.add(id));
    list(stats.ktc_nextrade_expense_splits).forEach(part => {
      if (!part.bill_id || !part.id) return;
      if (!nexttradeSplitsByBill.has(part.bill_id)) nexttradeSplitsByBill.set(part.bill_id, new Map());
      const parts = nexttradeSplitsByBill.get(part.bill_id);
      parts.set(part.id, part);
    });
    list(stats.nexttrade_expense_sources).forEach((r, index) => {
      if (r.bill_id) ntBillIds.add(r.bill_id);
      const key = (r.id || r.source_transaction_id || 'unidentified:' + index) + ':' + (r.split_category || '');
      if (!seenNt.has(key)) seenNt.set(key, r);
      if (!ntCashSources.has(key)) ntCashSources.set(key, r);
    });
    if (comparisonVisible) {
      comparisons.push(comparison);
      list(comparison.nextrade_charges?.rows).forEach(r => { if (r.bill_id) ntBillIds.add(r.bill_id); });
    }
    const accounts = new Map(list(stats.accounts).map(a => [a.plaid_account_id || a.id, a]));
    const raw = Array.isArray(stats.raw_bank_transactions);
    const bankRows = raw ? stats.raw_bank_transactions : comparisonVisible ? list(comparison.ktc_transactions?.rows) : [];
    if (!raw) warn('posted_bank_source_unavailable', 'Settled bank posting dates are unavailable; legacy activity is shown only as an observed subtotal.', null, from);
    bankRows.forEach((bank, index) => {
      const id = bank.id || 'unidentified:' + (from || '') + ':' + index;
      if (Array.isArray(stats.bill_payment_links)) linkSources.add(id);
      const posted = day(bank.posted_date);
      const date = posted || day(bank.date);
      if (date && !inRange(date)) return;
      const account = accounts.get(bank.account_id) || {};
      const card = bank.is_credit_card === true || bank.credit_card === true || bank.account_subtype === 'credit card' || account.type === 'credit';
      const signed = raw ? (minor(bank.amount_abs) === null || !['in', 'out'].includes(bank.direction) ? null : minor(bank.amount_abs) * (bank.direction === 'in' ? 1 : -1)) : integer(bank.cents);
      const currency = currencyOf(bank, raw ? 'UNKNOWN' : 'USD');
      const duplicate = bank.review_status === 'duplicate' || !!bank.duplicate_of || !!bank.duplicate_of_id;
      const category = bankCategory(bank);
      const reason = duplicate ? 'Duplicate source record' : bank.pending === true ? 'Pending, not settled' : !date ? 'Posting date missing'
        : currency !== settings.currency ? 'Different native currency' : signed === null ? 'Amount or direction missing' : !bank.id ? 'Stable source identity missing' : null;
      const r = row({ id: 'bank:' + id, sourceId: id, sourceType: 'bank_transaction', date, currency, category,
        cents: signed === null ? null : Math.abs(signed), signed_cents: signed,
        included: !reason && !card, reason, status: duplicate ? 'duplicate' : bank.pending ? 'pending' : posted ? 'posted' : 'date_unverified' },
      { account_id: bank.account_id || null, account_label: bank.account_label || account.name || null, who: bank.merchant_name || bank.name || bank.who || null,
        invoice_id: bank.matched_invoice_id || null, linked_type: bank.linked_type || null, linked_id: bank.linked_id || null,
        transaction_date: day(bank.date), posted_date: posted,
        credit_card: card, pending: bank.pending === true, transfer_group_id: bank.transfer_group_id || null,
        third_party_payer: bank.third_party_payer || null, movement_type: bank.transfer_group_id || category === 'transfer' ? 'transfer' : category,
        funding_payer: fundingIdentity(bank)?.payer || null,
        original_category: bank.wave_category_name || bank.wave_account_name || null,
        hub_category: bank.hub_category || null, classification: bank.classification || null,
        company_category: bank.company_category || null, category_verified: bank.category_verified === true,
        activity_included: !reason, posting_verified: !!posted && raw });
      if (seenBank.has(id)) {
        const old = seenBank.get(id);
        if (old.signed_cents !== r.signed_cents || old.date !== r.date || old.currency !== r.currency || old.account_id !== r.account_id) {
          old.included = false; old.activity_included = false; old.status = 'conflict'; old.reason = 'Conflicting copies of the same source';
          warn('bank_identity_conflict', old.reason, id, date);
        }
        return;
      }
      seenBank.set(id, r);
      (card ? cardRows : cashRows).push(r);
      if (card && r.activity_included) warn('card_expense_link_unverified', 'Card activity is separate from bank cash. Expense recognition requires its bill/service-date evidence.', id, date);
      if (!posted && !bank.pending && !duplicate) warn('posting_date_missing', 'Transaction date is visible, but its settled posting date is not verified.', id, date);
      if (signed === null || !bank.id) warn('bank_amount_unavailable', 'Bank amount, direction or stable identity is missing.', id, date);
    });
    list(stats.spending?.party_funds).forEach(party => {
      list(party.duplicate_bank_lines).forEach(d => {
        const r = seenBank.get(d.id);
        if (r) { r.included = false; r.activity_included = false; r.status = 'duplicate'; r.reason = 'Duplicate funding bank line'; }
      });
      list(party.transfers).forEach(transfer => {
        if (!transfer.id) return;
        const old = wires.get(transfer.id);
        // The latest period projection supplies the most recent allocation explanation.
        if (!old || String(period.to || '') >= old.boundary) wires.set(transfer.id, { transfer, party: party.party, boundary: String(period.to || '') });
      });
    });
    list(stats.bank_splits).forEach(split => {
      if (split.id && split.bank_transaction_id && !splits.has(split.id)) splits.set(split.id, split);
    });
    const rawBills = Array.isArray(stats.raw_bills);
    const billed = rawBills ? stats.raw_bills : comparisonVisible ? list(comparison.billed?.rows) : [];
    billed.forEach((bill, index) => {
      if (bill.source_company === 'NextTrade') return;
      const id = bill.bill_id || bill.id;
      const key = rawBills ? id : bill.id || id;
      if (key && seenBills.has(key)) return;
      seenBills.set(key || 'unknown:' + index, { bill, raw: rawBills });
    });
  });

  const ntCostRecords = list(profitability.nexttrade_product_costs).map(clone);
  const ntCosts = new Map();
  ntCostRecords.forEach(record => {
    const key = JSON.stringify([record.invoice_id, record.line_index]);
    if (ntCosts.has(key)) { record.cost_cents = null; record.reason = 'Duplicate product cost identity'; record.allocations = []; }
    ntCosts.set(key, record);
  });
  // Imported invoices never create bank movements or KTC invoice identities.
  ntInvoices.forEach(({ invoice, conflict }, key) => {
    const date = day(invoice.invoice_date), currency = currencyOf(invoice, 'UNKNOWN');
    const status = String(invoice.status || '').trim().toUpperCase();
    const lines = list(invoice.line_items);
    const amounts = lines.map(line => minor(line?.amount));
    const subtotal = minor(invoice.subtotal), tax = minor(invoice.tax), total = minor(invoice.total);
    const reconciles = lines.length > 0 && amounts.every(Number.isSafeInteger) && Number.isSafeInteger(subtotal)
      && Number.isSafeInteger(tax) && Number.isSafeInteger(total) && subtotal + tax === total
      && Number.isSafeInteger(amounts.reduce((a, b) => a + b, 0)) && amounts.reduce((a, b) => a + b, 0) === subtotal;
    const reason = !settings.includeNexttradeSales ? 'NextTrade sales option off'
      : invoice.included !== true ? 'Invoice not selected'
      : date && date < '2026-06-01' ? 'Before June 1 invoice cutoff'
      : /^(VOID|VOIDED|DELETED|CANCELLED|CANCELED)$/.test(status) ? 'Void, deleted or cancelled invoice'
      : currency !== settings.currency ? 'Different native currency' : null;
    const invalid = !key || !invoice.id || !date || !status || conflict || !reconciles;
    const problem = conflict ? 'Conflicting imported invoice copies' : !date ? 'Invoice date missing'
      : !reconciles ? 'Invoice lines do not reconcile to subtotal and tax' : 'Invoice identity or status missing';
    const draft = status === 'DRAFT';
    if (!reason && invalid) warn('nexttrade_invoice_invalid', problem, invoice.id || key, date);
    if (!reason && draft) warn('nexttrade_draft_selected', 'Explicitly selected draft invoice is provisional sales, not confirmed earned revenue.', invoice.id, date);
    (lines.length ? lines : [null]).forEach((line, index) => {
      const amount = amounts[index] ?? null;
      const releaseCost = ntCosts.get(JSON.stringify([invoice.id, index]));
      const currentReleaseCost = releaseCost && releaseCost.revision === (invoice.revision ?? null)
        && releaseCost.source_key === invoice.source_key && releaseCost.currency === currency
        && releaseCost.source_line_amount_cents === amount && releaseCost.description === String(line?.description || '').trim();
      const release = line?.release_number || invoice.release_number || (currentReleaseCost ? releaseCost.release_number : null) || null;
      const saleRow = row({ id: 'nexttrade-invoice:' + key + ':' + index, sourceId: invoice.id || key,
        sourceType: 'nexttrade_invoice_line', company: 'NextTrade', date, currency, category: 'nexttrade_sales',
        cents: invalid ? null : amount, signed_cents: invalid ? null : amount, included: !reason,
        reason: reason || (invalid ? problem : null), status: reason ? 'excluded' : invalid ? 'unresolved' : draft ? 'draft_provisional' : 'imported_invoice' },
      { nextrade_invoice_id: invoice.id || null, source_key: invoice.source_key || null, ref: invoice.invoice_number || null,
        who: invoice.customer || null, release, description: line?.description || null, line_id: line?.id || null,
        quantity: number(line?.quantity), unit_price: number(line?.unit_price), source_line_amount_cents: amount,
        invoice_subtotal_cents: subtotal, invoice_tax_cents: tax, invoice_total_cents: total,
        invoice_status: status, invoice_selected: invoice.included === true, revision: invoice.revision ?? null,
        line_index: index, legal_owner: 'NextTrade', provisional: draft, financial_unknown: !reason && invalid });
      pRows.push(saleRow);
      if (!marginHidden) {
        const cost = ntCosts.get(JSON.stringify([invoice.id, index]));
        const matching = cost && cost.revision === (invoice.revision ?? null) && cost.source_key === invoice.source_key
          && JSON.stringify(cost.source_evidence?.original_invoice_evidence?.cost_unit_amendment_ids ?? [])
            === JSON.stringify(invoice.original_invoice_evidence?.cost_unit_amendment_ids ?? [])
          && cost.currency === currency && cost.source_line_amount_cents === amount && cost.description === String(line?.description || '').trim();
        const disputed = matching && list(cost.cost_evidence?.bills).some(bill => bill.review_status === 'disputed' || disputedBills.has(bill.bill_id));
        const costAmount = matching && !disputed && !invalid && !cost.reason && Number.isSafeInteger(cost.cost_cents) && cost.cost_cents >= 0 ? cost.cost_cents : null;
        const costReason = reason || (invalid ? problem : !matching ? 'Product cost needs linking to the current imported invoice line'
          : disputed ? 'Supplier bill is disputed' : cost.reason);
        const evidence = matching && !disputed ? clone(cost.cost_evidence) : null;
        if (evidence) evidence.allocations = list(evidence.allocations).filter(a => !profitability.window_floor || a.source_date >= profitability.window_floor);
        const estimated = evidence?.estimate !== false;
        const reviews = list(evidence?.bills).map(b => b.review_status);
        const review = disputed ? 'disputed' : reviews.some(s => s !== 'validated') ? 'unreviewed'
          : reviews.length ? 'validated' : null;
        const productCost = row({ id: 'nexttrade-product-cost:' + key + ':' + index, sourceId: invoice.id || key,
          sourceType: 'nexttrade_product_cost', company: 'NextTrade', date, currency, category: 'nexttrade_product_cost',
          cents: costAmount, signed_cents: costAmount === null ? null : -costAmount, included: !reason,
          reason: costReason, status: reason ? 'excluded' : costAmount === null ? 'cost_needs_linking' : 'provisional_product_cost' },
        { nextrade_invoice_id: invoice.id || null, source_key: invoice.source_key || null, line_index: index, line_id: line?.id || null,
          ref: invoice.invoice_number || null, who: invoice.customer || null, release, description: line?.description || null,
          quantity: number(line?.quantity), unit: line?.unit || null, product_code: line?.product_code || null,
          original_invoice_evidence: invoice.original_invoice_evidence ? clone(invoice.original_invoice_evidence) : null,
          cost_evidence: evidence, financial_unknown: !reason && costAmount === null,
          // NT cost reminders (Max 4 Dec) — display only, so the screen can explain the fix and open the right place.
          line_kind: matching ? cost.line_kind || null : null, cost_unit: matching ? cost.unit || null : null,
          nexttrade_mapping: matching && cost.nexttrade_mapping ? clone(cost.nexttrade_mapping) : null,
          mapped_group_name: matching ? cost.mapped_group_name || null : null,
          // NT typed line costs (Max 4 Dec) — display only: the line's typed-cost box and the bills on the same release.
          typed_line: matching && cost.typed_line ? clone(cost.typed_line) : null,
          release_bills: matching ? clone(list(cost.release_bills)) : [],
          estimated_cents: costAmount === null ? null : estimated ? costAmount : 0,
          confirmed_cents: costAmount !== null && !estimated && review === 'validated' ? costAmount : null,
          unreviewed_bill_cents: review === 'unreviewed' ? costAmount : 0,
          bill_review_status: review, costing_basis: evidence?.method || null,
          profit_component_known: costAmount !== null && !invalid, order_profit_cents: costAmount === null || invalid ? null : amount - costAmount,
          legal_owner: 'NextTrade', provisional: true, bill_ids: list(evidence?.bills).map(b => b.bill_id).filter(Boolean) });
        saleRow.profit_component_known = productCost.profit_component_known;
        pRows.push(productCost);
        if (!reason && costAmount === null) warn('nexttrade_product_cost_missing', costReason || 'Product cost needs linking', invoice.id, date);
      }
    });
  });

  // Collect NextTrade identities before bills, so a reimbursement cannot create an expense.
  comparisons.forEach(comparison => list(comparison.nextrade_charges?.rows).forEach((charge, index) => {
    const key = (charge.id || charge.source_transaction_id || 'unidentified:' + index) + ':' + (charge.split_category || '');
    if (!seenNt.has(key)) seenNt.set(key, charge);
  }));
  const orderCostBills = new Map();
  const inboundStockBills = new Set(list(profitability.inbound_stock_sources)
    .filter(source => source.component === 'inbound_trucking' && source.status === 'receipt_inventory_snapshot')
    .map(source => source.bill_id).filter(Boolean));
  // Keep source-cost reservations outside the display month too. Hiding a sale
  // cannot convert its linked supplier bill into a second operating deduction.
  const historicalCostRows = (marginHidden ? [] : cells).filter(c => day(c.invoice_date) && !inRange(day(c.invoice_date))
    && (!profitability.window_floor || day(c.invoice_date) >= profitability.window_floor) && currencyOf(c) === settings.currency)
    .flatMap(c => ['base_cost', 'commission', 'inbound_allowance', 'brokerage', 'bonded', 'trucking_cost', 'freight_cost', 'shipping_other', 'shipping_combined_share']
      .map(category => ({ sourceType: 'invoice_line', included: true, cents: minor(c[category]), category,
        ref: c.invoice, who: c.customer, release: c.release, bill_ids: c.cost_review?.[category]?.bill_ids || [],
        cost_evidence: c.cost_evidence?.[category] || (['base_cost', 'commission'].includes(category)
          ? { allocation_kind: c.cost_method === 'release' ? 'release_purchase' : 'purchase_average', bills: list(c.cost_sources) } : null) })));
  [...pRows, ...historicalCostRows].filter(r => r.sourceType === 'invoice_line' && (r.included || r.report_excluded) && r.cents > 0
    && !['goods_revenue', 'transport_revenue'].includes(r.category)).forEach(r => {
    const allocations = list(r.cost_evidence?.allocations);
    const ids = new Set([...list(r.bill_ids), ...list(r.cost_evidence?.bills).map(b => b.bill_id), ...allocations.map(a => a.bill_id)].filter(Boolean));
    ids.forEach(id => {
      if (!orderCostBills.has(id)) orderCostBills.set(id, []);
      orderCostBills.get(id).push({ invoice: r.ref, customer: r.who, release: r.release, category: r.category,
        estimated_pool: r.cost_evidence?.allocation_kind === 'purchase_average',
        allocated_cents: allocations.some(a => a.bill_id === id) ? sum(allocations.filter(a => a.bill_id === id), 'actual_cents')
          : ids.size === 1 && r.cost_evidence?.allocation_kind !== 'purchase_average' ? r.cents : null });
    });
  });
  const ntConsumed = new Map();
  const ntEstimatedBills = new Set();
  if (settings.includeNexttradeSales && !marginHidden) {
    const currentInvoices = new Map([...ntInvoices.values()].map(entry => [entry.invoice.id, entry]));
    ntCosts.forEach(cost => {
      const current = currentInvoices.get(cost.invoice_id);
      const currentRows = pRows.filter(r => r.sourceType === 'nexttrade_product_cost' && r.nextrade_invoice_id === cost.invoice_id && r.line_index === cost.line_index);
      if (!cost.eligible || cost.reason || !Number.isSafeInteger(cost.cost_cents) || cost.currency !== settings.currency
        || list(cost.cost_evidence?.bills).some(bill => bill.review_status === 'disputed' || billCostOnHold(bill.bill_id))
        || list(cost.allocations).some(allocation => billCostOnHold(allocation.bill_id))
        || current && (current.conflict || current.invoice.included !== true || currentRows.some(r => !r.included || r.cents === null))) return;
      if (cost.cost_evidence?.estimate) list(cost.cost_evidence.bills).forEach(b => { if (b.bill_id) ntEstimatedBills.add(b.bill_id); });
      list(cost.allocations).forEach(a => {
        if (!a.bill_id || !a.bill_line_id || !Number.isSafeInteger(a.allocated_cents) || a.allocated_cents < 0) return;
        if (!ntConsumed.has(a.bill_id)) ntConsumed.set(a.bill_id, { cents: 0, references: [] });
        const consumed = ntConsumed.get(a.bill_id);
        consumed.cents += a.allocated_cents;
        consumed.references.push({ invoice: cost.invoice_number, nextrade_invoice_id: cost.invoice_id, customer: cost.customer,
          category: 'nexttrade_product_cost', allocated_cents: a.allocated_cents, bill_line_id: a.bill_line_id,
          allocation_id: a.id, invoice_date: cost.invoice_date, line_index: cost.line_index,
          source_cost_cents: a.source_cost_cents, source_quantity: a.source_quantity, quantity: a.quantity, unit: a.unit });
      });
    });
  }
  const ntExpenseCopies = new Map();
  seenNt.forEach(charge => { if (charge.bill_id) ntExpenseCopies.set(charge.bill_id, (ntExpenseCopies.get(charge.bill_id) || 0) + 1); });
  const expenseLinesByBill = new Map();
  for (const line of list(profitability.expense_bill_lines)) {
    if (!expenseLinesByBill.has(line.bill_id)) expenseLinesByBill.set(line.bill_id, []);
    expenseLinesByBill.get(line.bill_id).push(line);
  }
  const historicalExpenses = [];
  const splitKtcBills = new Set();
  function reconciledNexttradeParts(billId, total) {
    const parts = [...(nexttradeSplitsByBill.get(billId)?.values() || [])];
    if (!parts.length || new Set(parts.map(part => part.nextrade_category)).size !== parts.length) return [];
    const sourceId = parts[0].source_transaction_id;
    return sourceId && parts.every(part => part.split_category && part.source_transaction_id === sourceId && part.nextrade_category
      && part.category && Number.isSafeInteger(part.cents) && part.cents > 0
      && (!profitability.window_floor || day(part.date) >= profitability.window_floor))
      && sum(parts, 'cents') === total ? parts : [];
  }

  function ktcExpense(bill, raw, key, coverageOnly = false) {
    const billId = bill.bill_id || bill.id || key;
    const parts = raw && bill.record_status === 'active' && currencyOf(bill, 'UNKNOWN') === 'USD'
      && !bill.disputed && !disputedBills.has(billId) && !bill.release_number && !bill.release && !/^credit/i.test(bill.bill_type || '')
      && !orderCostBills.has(billId) && !ntConsumed.has(billId) && !ntEstimatedBills.has(billId)
      ? reconciledNexttradeParts(billId, minor(bill.total_amount)) : [];
    if (!parts.length) return expense(bill, raw, key, false, coverageOnly);

    splitKtcBills.add(billId);
    for (const part of parts) {
      expense({ ...bill, total_amount: part.cents / 100, category: part.category, label: part.label, kind: part.kind,
        ktc_pnl_excluded: bill.ktc_pnl_excluded || part.ktc_pnl_excluded,
        split_category: true, nextrade_category: part.nextrade_category, previous_selection_id: 'bill:' + key,
      }, raw, key + ':nexttrade-split:' + part.nextrade_category, false, coverageOnly);
    }
  }

  function expense(bill, raw, key, nexttrade = false, coverageOnly = false) {
    const billDate = day(nexttrade ? bill.date : bill.bill_date || (raw ? null : bill.date));
    const date = day(bill.service_date || bill.expense_date) || billDate;
    if (date && !inRange(date) && !coverageOnly) return;
    const destination = coverageOnly ? historicalExpenses : pRows;
    let amount = raw ? minor(bill.total_amount) : integer(bill.included_cents ?? bill.cents);
    if (amount !== null && /^credit/i.test(bill.bill_type || '')) amount = -Math.abs(amount);
    const currency = currencyOf(bill, raw ? 'UNKNOWN' : 'USD');
    const mappedCategory = expenseCategories.get(bill.category) || [...expenseCategories.values()].find(c => c.label === bill.category) || {};
    const category = mappedCategory.key || bill.category || 'uncategorized';
    const expenseKind = mappedCategory.kind || bill.kind;
    if (isOtherIncome(category, { ...mappedCategory, kind: expenseKind })) return;
    const id = bill.bill_id || bill.id || key;
    const disputed = bill.disputed === true || disputedBills.has(id);
    const inactive = !!bill.record_status && bill.record_status !== 'active';
    const isProfessionalFee = raw && professionalFee(category);
    const isCambridgeCategory = raw && cambridgeFeeCategory(category);
    const nexttradeBillCopy = !nexttrade && ntBillIds.has(id);
    const feeReview = raw && !inactive && !disputed && !bill.ktc_pnl_excluded && currency === settings.currency
      ? bill.validation_status !== 'validated' ? 'Validate the attached bill to count this Professional Fee.'
        : !String(bill.attachment_path || '').trim() ? 'Attach the bill document to count this Professional Fee.' : null
      : null;
    const consumed = ntConsumed.get(id);
    const originalAmount = amount;
    const consumptionConflict = !!consumed && (amount === null || amount < consumed.cents || nexttrade && ntExpenseCopies.get(id) > 1);
    if (consumed && !consumptionConflict) amount -= consumed.cents;
    const costReferences = orderCostBills.get(id) || [];
    const fullyAllocated = amount !== null && costReferences.length > 0 && costReferences.every(r => Number.isSafeInteger(r.allocated_cents))
      && sum(costReferences, 'allocated_cents') === Math.abs(amount);
    const overlapReason = costReferences.length ? costReferences.every(r => r.estimated_pool)
      ? 'Used to estimate order costs; not added again as an operating expense. Any unallocated remainder requires review.'
      : fullyAllocated ? 'Already included in order costs; $0 added to operating expenses here.'
        : 'Included in order cost allocations; not added again as an operating expense. Any unallocated remainder requires review.' : null;
    const isShipment = !!bill.release_number || !!bill.release || expenseKind === 'cogs' || mappedCategory.in_profit === true || shipmentCategory(category);
    // Supplier shipment costing uses item lines. Separately itemized service
    // charges can be recognized without treating the whole supplier bill as a fee.
    const billLines = raw && !inactive && bill.bill_type === 'supplier' ? expenseLinesByBill.get(id) || [] : [];
    const cambridgeLines = billLines.filter(cambridgeFeeLine);
    const cambridgeAmount = cambridgeLines.reduce((total, line) => total + (minor(line.amount) ?? 0), 0);
    const reconciledFee = cambridgeLines.length > 0 && cambridgeLines.every(line => minor(line.amount) > 0)
      && billLines.every(line => minor(line.amount) !== null) && new Set(billLines.map(line => line.id)).size === billLines.length
      && billLines.every(line => line.id) && billLines.reduce((total, line) => total + minor(line.amount), 0) === originalAmount
      && Number.isSafeInteger(amount) && cambridgeAmount <= amount;
    let splitFeeCents = 0;
    if (cambridgeLines.length && !nexttradeBillCopy && !consumptionConflict && !fullyAllocated && !bill.ktc_pnl_excluded
      && !nonExpense({ kind: expenseKind, category })) {
      const feeReason = !date ? 'Expense/service date missing' : currency !== settings.currency ? 'Different native currency'
        : disputed ? 'Disputed bill' : !reconciledFee ? 'Fee line amounts require review against the bill total'
        : feeReview || (!settings.includeKtc ? 'KTC expense option off' : null);
      destination.push(row({ id: 'bill-fee:' + key, sourceId: id, sourceType: 'vendor_bill', date, currency, company: 'KTC',
        category: 'professional_fees', label: 'Professional Fees', cents: reconciledFee ? cambridgeAmount : null,
        signed_cents: reconciledFee ? -cambridgeAmount : null, included: !feeReason, reason: feeReason,
        status: disputed ? 'disputed_bill' : feeReview ? 'fee_review' : feeReason ? 'excluded' : 'reviewed_bill' },
      { bill_id: id, ref: bill.bill_number || null, who: bill.vendor_name || null, release: bill.release_number || null,
        description: cambridgeLines.map(line => line.description).join(' / '), bill_review_status: bill.validation_status || null,
        bill_total_cents: originalAmount, bill_remainder_cents: reconciledFee ? originalAmount - cambridgeAmount : null,
        review_bill: !!feeReview && bill.validation_status !== 'validated', source_amount_cents: reconciledFee ? cambridgeAmount : null,
        selection_eligible: !feeReview && reconciledFee && !disputed && !!date && currency === settings.currency }));
      if (reconciledFee && amount === cambridgeAmount) return;
      if (reconciledFee) {
        splitFeeCents = cambridgeAmount;
        amount -= splitFeeCents;
      }
    }
    const possibleShipmentOverlap = isShipment && !overlapReason && !inboundStockBills.has(id);
    const classificationReview = !overheadCategory(category) && !['expense', 'other_expense'].includes(expenseKind);
    const invalidPortion = nexttrade && integer(bill.included_cents) !== null && integer(bill.cents) !== null && Math.abs(amount) > Math.abs(integer(bill.cents));
    const scopeIncluded = nexttrade ? settings.includeNexttrade : settings.includeKtc;
    let reason = !date ? 'Expense/service date missing' : currency !== settings.currency ? 'Different native currency'
      : inactive ? 'Inactive bill' : disputed ? 'Disputed bill'
      : bill.ktc_pnl_excluded ? 'Excluded by source reporting decision' : nonExpense({ kind: expenseKind, category }) ? 'Not an operating expense'
      : nexttrade && (!billDate || billDate < '2026-06-01') ? 'Before proposed June 1 expense cutoff'
      : consumptionConflict ? 'Product cost allocation exceeds or ambiguously spans this expense; requires review'
      : ntEstimatedBills.has(id) ? 'Estimated NextTrade product rate references this bill; consumed portion requires review'
      : consumed && amount === 0 ? 'Already included in Nextrade product cost; $0 added to expenses here'
      : overlapReason || isShipment ? overlapReason || 'Possible order cost overlap; not added to expenses until allocation is verified'
      : isCambridgeCategory ? 'Cambridge fee requires an itemized charge on the bill'
      : isProfessionalFee && cambridgeLines.length ? 'Only the itemized Cambridge charge qualifies as a Professional Fee'
      : classificationReview ? 'Operating expense classification requires review'
      : amount === null ? 'Expense amount missing'
      : invalidPortion ? 'Included portion requires review: exceeds source amount'
      : scopeIncluded ? null : nexttrade ? 'NextTrade option off' : 'KTC expense option off';
    const reviewOverride = (isShipment ? possibleShipmentOverlap : classificationReview) && expenseKind !== 'cogs'
      && !ntEstimatedBills.has(id) && !invalidPortion && Number.isSafeInteger(amount);
    const unvalidated = raw && bill.validation_status !== 'validated';
    const r = row({ id: (nexttrade ? 'nexttrade:' : 'bill:') + key, sourceId: bill.source_transaction_id || id, sourceType: nexttrade ? 'nexttrade_expense' : 'vendor_bill',
      date, currency, company: nexttrade ? 'NextTrade' : 'KTC', category, label: bill.label || category,
      cents: amount, signed_cents: amount === null ? null : -amount, included: !reason, reason,
      status: !inactive && disputed ? 'disputed_bill' : reason ? 'excluded' : unvalidated ? 'unvalidated_bill' : raw ? 'reviewed_bill' : 'reported_bill' },
    { bill_id: bill.bill_id || (raw ? bill.id : null) || (nexttradeBillCopy ? id : null), ref: bill.bill_number || bill.ref || null, who: bill.vendor_name || bill.who || null,
      unvalidated_bill: unvalidated, bill_review_status: raw ? bill.validation_status || 'not supplied' : null,
      review_note: unvalidated && !reason ? 'Unvalidated bill; amount is provisional until reviewed' : null,
      ...(raw ? { bill_category: bill.category || null, inactive_bill: inactive } : {}),
      ...(splitFeeCents ? { bill_total_cents: originalAmount, itemized_professional_fee_cents: splitFeeCents } : {}),
      vendor_cost: raw && (isShipment || costReferences.length > 0),
      account_id: bill.account_id || null, account_label: bill.account_label || null,
      selection_eligible: !!(bill.bill_id || bill.id || bill.source_transaction_id) && !!date && currency === settings.currency
        && !inactive && !disputed && !bill.ktc_pnl_excluded && !isCambridgeCategory
        && !(isProfessionalFee && cambridgeLines.length)
        && !nonExpense({ kind: expenseKind, category }) && (!isShipment || reviewOverride) && !costReferences.length
        && !consumptionConflict && !(consumed && amount === 0) && !invalidPortion
        && (!nexttrade || billDate >= '2026-06-01' && !bill.payroll_restricted),
      ...(reviewOverride ? { selection_default_included: false, selection_can_override: scopeIncluded, selection_reason: reason } : {}),
      source_transaction_id: bill.source_transaction_id || bill.nextrade_transaction_id || null,
      source_amount_cents: nexttrade && bill.payroll_restricted ? null : raw
        ? originalAmount === null ? null : originalAmount - splitFeeCents : integer(bill.cents ?? bill.included_cents),
      source_reporting_excluded: bill.ktc_pnl_excluded === true,
      nextrade_category: bill.nextrade_category || null,
      nextrade_category_label: bill.nextrade_category_label || null,
      ...(Object.hasOwn(bill, 'ktc_mapped_category') && !bill.payroll_restricted ? { ktc_mapped_category: bill.ktc_mapped_category } : {}),
      nexttrade_bill_copy: false,
      linked_nexttrade_bill: nexttradeBillCopy,
      previous_selection_id: bill.previous_selection_id,
      split_category: bill.split_category || null, release: bill.release_number || bill.release || null,
      order_cost_references: [...costReferences, ...(consumed?.references || [])],
      original_expense_cents: originalAmount, nexttrade_product_cost_consumed_cents: consumptionConflict ? null : consumed?.cents || 0,
      date_basis: day(bill.service_date || bill.expense_date) ? 'service_date' : 'bill_date_fallback',
      source_date: billDate, legal_owner: nexttrade ? 'NextTrade' : 'KTC', payer: bill.payer || null });
    destination.push(r);
    if ((isShipment || costReferences.length) && !ntBillIds.has(id)) warn('shipment_overlap_unresolved', 'Review the shipment bill allocation to identify any amount outside order costs.', id, date);
    if (r.included && r.date_basis === 'bill_date_fallback') warn('bill_date_fallback', 'Expense uses its bill/original expense date because no service date was supplied.', id, date);
    if (r.included && !raw) warn('bill_review_unavailable', 'The source projection does not expose bill review status.', id, date);
    if (reason && !/option off|Different native currency|Inactive bill|Before proposed|bridge/.test(reason)) warn('expense_unresolved', reason, id, date);
  }
  seenBills.forEach(({ bill, raw }, key) => ktcExpense(bill, raw, key));
  rtmLinkedBills.forEach((bill, key) => ktcExpense(bill, true, key, true));
  seenNt.forEach((charge, key) => expense(charge, false, key, true));
  const splitGroups = [];
  const splitByBank = new Map();
  const validSplits = new Map();
  splits.forEach(split => {
    if (!splitByBank.has(split.bank_transaction_id)) splitByBank.set(split.bank_transaction_id, []);
    splitByBank.get(split.bank_transaction_id).push(split);
  });
  splitByBank.forEach((parts, id) => {
    const parent = seenBank.get(id);
    if (!parent) return;
    parent.has_bank_splits = true;
    if (parent.cents === null || !parent.activity_included) return;
    const valid = parts.every(p => minor(p.split_amount) !== null && minor(p.split_amount) >= 0)
      && parts.reduce((n, p) => n + minor(p.split_amount), 0) <= parent.cents;
    const children = parts.map(part => row({ id: 'split:' + part.id, sourceId: part.id, sourceType: 'bank_split', date: parent.date,
      currency: parent.currency, category: bankCategory({ category: part.category, wave_account_name: part.wave_account_name }),
      cents: minor(part.split_amount), signed_cents: minor(part.split_amount) === null ? null : minor(part.split_amount) * Math.sign(parent.signed_cents),
      included: false, status: valid ? 'allocated' : 'conflict', reason: 'Explains parent bank line; not another cash movement' },
    { bank_id: id, account_id: parent.account_id, account_label: parent.account_label, who: parent.who,
      bank_split_category: part.category ?? null, transfer_group_id: parent.transfer_group_id, original_category: part.wave_account_name || null,
      linked_type: part.linked_type || null, linked_id: part.linked_id || null }));
    if (valid) {
      const remaining = parent.cents - sum(children, 'cents');
      if (remaining) children.push(row({ id: 'split:' + id + ':remainder', sourceId: id, sourceType: 'bank_split_remainder', date: parent.date,
        currency: parent.currency, category: 'uncategorized', cents: remaining, signed_cents: remaining * Math.sign(parent.signed_cents),
        included: false, status: 'unresolved', reason: 'Unallocated part of parent bank line' },
      { bank_id: id, account_id: parent.account_id, account_label: parent.account_label, who: parent.who }));
      validSplits.set(id, children);
    } else warn('bank_split_conflict', 'Bank splits exceed the parent amount or contain invalid amounts; parent cash remains counted once.', id, parent.date);
    splitGroups.push({ id, date: parent.date, currency: parent.currency, cents: parent.cents, valid, counted: false, rows: children });
  });
  const paidByBank = new Map();
  paymentLinks.forEach(link => {
    const amount = minor(link.amount);
    const existing = paidByBank.get(link.bank_transaction_id) || { cents: 0, valid: true, bills: new Map() };
    if (amount === null || amount < 0) existing.valid = false;
    else {
      existing.cents += amount;
      existing.bills.set(link.bill_id, (existing.bills.get(link.bill_id) || 0) + amount);
    }
    paidByBank.set(link.bank_transaction_id, existing);
  });
  seenBank.forEach(bank => {
    if (!bank.activity_included || bank.signed_cents === null || bank.signed_cents === 0 || bank.currency !== settings.currency) return;
    const parts = validSplits.get(bank.sourceId);
    if ((parts ? parts.some(part => part.category === 'uncategorized') : bank.category === 'uncategorized')) {
      warn('uncategorized_movement', 'Cash movement is visible; its income/expense purpose is unresolved.', bank.sourceId, bank.date);
    }
    const date = bank.transaction_date;
    if (date && !inRange(date)) return;
    const linked = paidByBank.get(bank.sourceId);
    if (linked && (!linked.valid || linked.cents > bank.cents)) {
      warn('bank_bill_link_conflict', 'Bill-payment portions exceed the bank/card amount or are invalid; no extra expense is inferred.', bank.sourceId, date); return;
    }
    const refund = bank.signed_cents > 0;
    const remaining = bank.cents - (linked?.cents || 0);
    if (!remaining) return;
    if (bank.transfer_group_id || wires.has(bank.sourceId) || bank.funding_payer) return;
    const coveredParts = new Map();
    let ambiguousBillSplit = false;
    if (parts && linked?.cents) {
      for (const [billId, paid] of linked.bills) {
        if (!paid) continue;
        const matching = parts.filter(part => part.linked_id === billId && /bill/.test(part.linked_type || ''));
        const assigned = sum(matching, 'cents');
        if (paid === assigned) matching.forEach(part => coveredParts.set(part.id, part.cents));
        else if (matching.length === 1 && paid < assigned) coveredParts.set(matching[0].id, paid);
        else ambiguousBillSplit = true;
      }
    }
    (parts || [bank]).forEach(part => {
      const category = expenseCategories.get(part.category) || [...expenseCategories.values()].find(c => c.label === part.category) || {};
      const key = category.key || part.category;
      const covered = parts ? coveredParts.get(part.id) || 0 : linked?.cents || 0;
      const amount = parts ? part.cents - covered : remaining;
      if (!amount || nonExpense({ ...category, category: key }) || /card.*(repay|payment)|credit_card_payment|funding|advance/i.test(key)) return;
      const knownExpense = overheadCategory(key) || ['expense', 'other_expense'].includes(category.kind);
      if (refund && (!knownExpense || bank.invoice_id || /invoice|customer/.test(bank.linked_type || '') || /invoice|customer/.test(part.linked_type || ''))) return;
      const isShipment = category.in_profit === true || category.kind === 'cogs' || shipmentCategory(key);
      const billRequired = cambridgeFeeCategory(key);
      const evidenceIssue = !date ? 'Transaction-date expense fallback missing'
        : !linkSources.has(bank.sourceId) ? 'Bill-payment link evidence missing'
        : ambiguousBillSplit ? 'Bill-payment allocation to individual bank splits requires review'
        : parts && part.linked_id && /bill/.test(part.linked_type || '') && !covered ? 'Split bill link allocation evidence missing'
        : bank.linked_id && (refund || /bill/.test(bank.linked_type || '')) && !linked?.bills.has(bank.linked_id) ? 'Direct bill link allocation evidence missing' : null;
      const reviewOverride = !evidenceIssue && !billRequired && category.kind !== 'cogs' && (isShipment || !knownExpense);
      const reason = evidenceIssue || (isShipment ? 'Shipment overlap allocation is not verified'
        : billRequired ? 'Use a validated bill with an attachment to count this Professional Fee.'
        : !knownExpense ? 'Expense category requires review'
        : !settings.includeKtc ? 'KTC expense option off' : null);
      pRows.push(row({ id: 'bank-expense:' + (parts ? part.id : bank.sourceId), sourceId: part.sourceId, sourceType: 'bank_expense', date, currency: bank.currency,
        category: key, label: category.label || key, cents: refund ? -amount : amount, signed_cents: refund ? amount : -amount,
        included: !reason, reason, status: billRequired ? 'fee_review' : reason ? 'unresolved' : 'provisional_expense' },
      { account_id: bank.account_id, account_label: bank.account_label, who: bank.who, credit_card: bank.credit_card, bank_id: bank.sourceId,
        selection_eligible: !!date && (!isShipment || reviewOverride) && !billRequired, expense_refund: refund,
        ...(reviewOverride ? { selection_default_included: false, selection_can_override: settings.includeKtc, selection_reason: reason } : {}),
        classification: bank.classification, transfer_group_id: bank.transfer_group_id, has_bank_splits: bank.has_bank_splits,
        ...(parts ? { previous_selection_id: 'bank-expense:' + bank.sourceId } : {}),
        ...(Object.hasOwn(part, 'bank_split_category') ? { bank_split_category: part.bank_split_category } : {}),
        date_basis: 'transaction_date_expense_fallback', linked_bill_cents: covered }));
      if (!reason) warn('transaction_date_expense_fallback', 'Unlinked bank/card overhead uses the original transaction date; service-period evidence is unavailable.', bank.sourceId, date);
      else if (reason !== 'KTC expense option off') warn('bank_expense_unresolved', reason, bank.sourceId, date);
    });
  });
  const profitabilityExpenseRows = pRows.filter(r => ['vendor_bill', 'bank_expense', 'nexttrade_expense'].includes(r.sourceType));
  // Pick the source before applying saved choices. Coverage remains reserved even
  // when the preferred row is excluded, so its mirror cannot restore the cost.
  const expenseChoices = new Map(profitabilityExpenseRows.map(r => [r, reportSelectionMetadata(r, 'profitability', reportSelections, r.selection_eligible, true)]));
  const linkedExpenseGroups = [];
  const groupForIdentity = new Map();
  profitabilityExpenseRows.forEach(r => {
    const choice = expenseChoices.get(r);
    if (r.selection_can_override && choice.selection_choice === 'item' && choice.report_selected) {
      r.included = true;
      r.reason = 'Included by transaction override';
    }
    r.source_treatment = !r.included && r.order_cost_references?.length ? 'already_order_cost' : r.included
      ? r.company === 'KTC' ? 'ktc_preferred' : 'nexttrade_source'
      : r.status === 'fee_review' || /requires review|missing|Disputed/.test(r.reason || '') ? 'review' : 'excluded';
    r.source_treatment_reason = r.reason || (r.company === 'KTC' ? 'KTC expense source preferred' : 'NextTrade expense has no supplied competing KTC source');
    r.source_choice_amount_cents = r.cents;
    r.ktc_covered_cents = 0;
    r.incremental_nexttrade_cents = r.company === 'NextTrade' && r.included ? r.cents : 0;
    if (!['vendor_bill', 'nexttrade_expense'].includes(r.sourceType)) return;
    const identities = splitKtcBills.has(r.bill_id) && r.split_category && r.nextrade_category
      ? [JSON.stringify(['nexttrade-split', r.bill_id, r.nextrade_category])]
      : [r.bill_id && 'bill:' + r.bill_id, r.source_transaction_id && 'transaction:' + r.source_transaction_id].filter(Boolean);
    if (!identities.length) return;
    const existing = [...new Set(identities.map(id => groupForIdentity.get(id)).filter(Boolean))];
    const group = existing[0] || { rows: [], identities: new Set(), merged: false };
    if (!existing.length) linkedExpenseGroups.push(group);
    existing.slice(1).forEach(other => {
      group.rows.push(...other.rows);
      other.identities.forEach(id => { group.identities.add(id); groupForIdentity.set(id, group); });
      other.merged = true;
    });
    identities.forEach(id => { group.identities.add(id); groupForIdentity.set(id, group); });
    group.rows.push(r);
  });
  function sourceTreatment(r, treatment, reason, value = null) {
    r.source_treatment = treatment;
    r.source_treatment_reason = reason;
    r.reason = reason;
    r.incremental_nexttrade_cents = 0;
    if (treatment === 'incremental_nexttrade') {
      r.cents = value; r.signed_cents = -value; r.incremental_nexttrade_cents = value;
    } else {
      r.included = false;
      if (treatment === 'already_ktc') { r.cents = 0; r.signed_cents = 0; }
    }
    if (treatment === 'review') {
      r.status = 'source_overlap_review';
      warn('expense_source_overlap_review', reason, r.bill_id || r.sourceId, r.date);
    }
  }
  linkedExpenseGroups.filter(g => !g.merged).forEach(group => {
    const ktc = group.rows.filter(r => r.company === 'KTC' && r.currency === settings.currency);
    const nt = group.rows.filter(r => r.company === 'NextTrade' && r.currency === settings.currency);
    if (!nt.length) return;
    if (!ktc.length && !nt.some(r => r.bill_id)) return;
    if (!settings.includeKtc) {
      const excluded = ktc.filter(r => expenseChoices.get(r).report_excluded || r.source_reporting_excluded);
      if (!excluded.length) return;
      const covered = sum(excluded, 'source_choice_amount_cents');
      const candidates = nt.filter(r => r.included);
      if (excluded.length === 1 && Number.isSafeInteger(covered) && covered >= 0
        && candidates.every(r => Number.isSafeInteger(r.cents) && r.cents >= 0) && sum(candidates, 'cents') <= covered) {
        candidates.forEach(r => {
          r.ktc_covered_cents = r.cents;
          sourceTreatment(r, 'excluded', 'Linked KTC cost was explicitly excluded; switching to NextTrade does not restore the same portion');
        });
      } else {
        candidates.forEach(r => sourceTreatment(r, 'review', 'Explicitly excluded KTC coverage overlaps the NT-only source; incremental portion requires review'));
      }
      return;
    }
    const eligibleKtc = ktc.filter(r => r.included && Number.isSafeInteger(r.cents) && r.cents >= 0);
    const ktcAmount = sum(eligibleKtc, 'cents');
    const ntCandidates = nt.filter(r => r.included && Number.isSafeInteger(r.cents) && r.cents >= 0);
    const excludedNt = nt.filter(r => expenseChoices.get(r).report_excluded || r.source_reporting_excluded);
    const excludedKtc = ktc.some(r => r.source_reporting_excluded);
    if (eligibleKtc.length > 1) {
      [...eligibleKtc, ...ntCandidates].forEach(r => sourceTreatment(r, 'review', 'Multiple KTC expenses claim the same linked source; distinct portion coverage requires review'));
      return;
    }
    nt.filter(r => r.included && r.cents < 0).forEach(r => sourceTreatment(r, 'review', 'Linked credit or refund source coverage requires review; no duplicate expense reversal is added'));
    if (excludedKtc) {
      ntCandidates.forEach(r => sourceTreatment(r, 'excluded', 'Linked KTC source reporting decision excludes this cost; not restored through NextTrade'));
      return;
    }
    if (!eligibleKtc.length) {
      const nonOperatingMirror = ktc.length > 0 && ktc.every(r => !orderCostBills.get(r.bill_id)?.length
        && r.reason === 'Possible order cost overlap; not added to expenses until allocation is verified'
        && Number.isSafeInteger(r.original_expense_cents));
      if (nonOperatingMirror) {
        ntCandidates.forEach(r => {
          r.source_treatment = 'nexttrade_source';
          r.source_treatment_reason = 'Linked KTC supplier row is not an eligible operating expense; retain the eligible NextTrade source after explicit product-cost consumption';
          r.incremental_nexttrade_cents = r.cents;
        });
        return;
      }
      ntCandidates.forEach(r => sourceTreatment(r, 'review', ktc.length
        ? 'Linked KTC expense is ineligible or unresolved; incremental NextTrade coverage requires review'
        : 'Linked KTC expense coverage is not supplied; incremental NextTrade amount requires review'));
      return;
    }
    eligibleKtc.forEach(r => {
      r.source_treatment = 'ktc_preferred';
      r.source_treatment_reason = 'KTC expense preferred over the exact linked NextTrade bill/source; saved exclusions do not activate its mirror';
    });
    const ntAmount = sum(ntCandidates, 'cents');
    const comparable = ntCandidates.every(r => Number.isSafeInteger(r.original_expense_cents) && r.original_expense_cents >= 0)
      && !nt.some(r => r.cents === null || r.source_treatment === 'review');
    if (comparable && ntAmount <= ktcAmount) {
      ntCandidates.forEach(r => {
        r.ktc_covered_cents = r.cents;
        sourceTreatment(r, 'already_ktc', 'Already included in the preferred KTC expense; zero additional NextTrade deduction');
      });
    } else if (comparable && ntCandidates.length === 1 && eligibleKtc.length === 1
      && ntCandidates[0].source_transaction_id && ntCandidates[0].source_transaction_id === eligibleKtc[0].source_transaction_id
      && ntCandidates[0].original_expense_cents === ntCandidates[0].source_amount_cents) {
      const r = ntCandidates[0];
      r.ktc_covered_cents = ktcAmount;
      sourceTreatment(r, 'incremental_nexttrade', 'Verified whole source transaction less its exact linked KTC portion; only incremental NextTrade cost is added', ntAmount - ktcAmount);
    } else {
      ntCandidates.forEach(r => sourceTreatment(r, 'review', 'Shared or partial bill/source amounts do not prove which NextTrade portion is incremental; requires review'));
    }
    if (excludedNt.length) {
      const excludedAmount = sum(excludedNt, 'source_choice_amount_cents');
      const allExcluded = nt.every(r => excludedNt.includes(r));
      const provesWholeKtc = allExcluded && excludedNt.every(r => Number.isSafeInteger(r.source_choice_amount_cents) && r.source_choice_amount_cents >= 0)
        && excludedAmount >= ktcAmount;
      eligibleKtc.forEach(r => {
        r.linked_report_excluded = provesWholeKtc;
        sourceTreatment(r, provesWholeKtc ? 'excluded' : 'review', provesWholeKtc
          ? 'Exact linked NextTrade source was explicitly excluded; not restored through its KTC mirror'
          : 'An excluded NextTrade split overlaps this KTC expense; remaining included portion requires review');
      });
    }
  });
  profitabilityExpenseRows.forEach(r => {
    Object.assign(r, { source_included: r.included, source_reason: r.reason }, expenseChoices.get(r));
    if (r.report_excluded) {
      r.included = false;
      r.reason = ['Excluded from internal report by saved ' + r.selection_choice + ' choice', r.source_reason].filter(Boolean).join('; ');
      r.source_treatment = 'excluded';
      r.source_treatment_reason = r.reason;
    }
    r.report_contribution_cents = r.included ? r.cents : 0;
    if (r.included && r.unvalidated_bill) warn('unvalidated_expense_included', 'Includes an unvalidated bill; expense amount is provisional until reviewed.', r.bill_id, r.date);
  });
  if (settings.includeNexttrade && !sourcePeriods.every(p => p.nexttradeCashAvailable)) warn('nexttrade_cash_unavailable', 'NextTrade expense projections do not establish settled bank dates or reimbursement cash legs.');
  if (settings.includeNexttrade || settings.includeNexttradeSales) warn('nexttrade_overlay_scope', 'NextTrade is a selected eligible-activity overlay, not its full bank cash history or official books.');
  if (settings.includeNexttradeSales) {
    warn('nexttrade_invoice_coverage_unverified', 'Selected imported invoices are a management sales overlay, not proof of complete NextTrade sales or related cost coverage. Tax is excluded; no currency conversion or cash receipt is inferred.');
    if (!sourcePeriods.length || sourcePeriods.some(p => !p.nexttradeInvoicesAvailable)) warn('nexttrade_sales_unavailable', 'NextTrade invoice sources could not be verified. Receipts cannot substitute for invoices.');
    else if (!ntInvoices.size) warn('nexttrade_invoices_empty', 'No imported NextTrade invoices were found in this period. An empty import store does not establish complete sales coverage.');
  }

  const selectedNtBills = new Map();
  ntCashSources.forEach((source, key) => {
    const category = expenseCategories.get(source.category) || {};
    if (isOtherIncome(source.category, { ...category, kind: category.kind || source.kind })) return;
    const originalDate = day(source.date), date = day(source.posted_date) || originalDate;
    const amount = integer(source.cents), currency = currencyOf(source);
    const eligible = originalDate && originalDate >= '2026-06-01' && !source.ktc_pnl_excluded && !source.disputed
      && !disputedBills.has(source.bill_id) && source.review_status !== 'duplicate' && source.pending !== true
      && amount !== null && amount >= 0 && currency === settings.currency && source.direction === 'out';
    if (eligible && source.bill_id) selectedNtBills.set(source.bill_id, (selectedNtBills.get(source.bill_id) || 0) + amount);
    if (!inRange(date)) return;
    const card = source.credit_card === true;
    const reason = !settings.includeNexttrade ? 'NextTrade expense option off' : !eligible ? 'Ineligible, excluded, pending or duplicate expense' : card ? 'Card activity is not bank cash' : null;
    const r = row({ id: 'nexttrade-cash:' + key, sourceId: source.source_transaction_id || source.id || key, sourceType: 'nexttrade_expense_payment', date,
      currency, company: 'NextTrade', category: source.category, label: source.label,
      cents: amount, signed_cents: amount === null ? null : -amount, included: !reason, reason,
      status: source.pending ? 'pending' : source.review_status === 'duplicate' ? 'duplicate' : day(source.posted_date) ? 'posted' : 'date_unverified' },
    { bill_id: source.bill_id || null, account_id: source.account_id || null, posted_date: day(source.posted_date), transaction_date: originalDate,
      source_transaction_id: source.source_transaction_id || null, nextrade_category: source.nextrade_category || null, split_category: source.split_category || null,
      posting_verified: !!day(source.posted_date), credit_card: card, activity_included: eligible && settings.includeNexttrade, who: source.who || null });
    r.financial_unknown = settings.includeNexttrade && currency === settings.currency && (amount === null || source.payroll_restricted === true);
    Object.assign(r, { source_included: r.included, source_reason: r.reason, management_expense_cents: amount },
      reportSelectionMetadata(r, 'cash', reportSelections, eligible && !card && !source.payroll_restricted, true));
    if (r.report_excluded) {
      r.included = false;
      r.reason = ['Excluded from internal report by saved ' + r.selection_choice + ' choice', r.source_reason].filter(Boolean).join('; ');
    }
    (card ? cardRows : cashRows).push(r);
    if (r.included && !r.posting_verified) warn('nexttrade_posting_missing', 'Eligible NextTrade expense has no verified bank posting date.', r.sourceId, date);
  });

  // Missing allocation evidence is not proof that an RTM wire has no bills or fees.
  seenBank.forEach(bank => {
    if (/^rtm(?: capital)?$/i.test(bank.funding_payer || '') && !wires.has(bank.sourceId)
      && bank.activity_included && !bank.credit_card && bank.signed_cents < 0 && bank.currency === settings.currency) {
      wires.set(bank.sourceId, { transfer: { id: bank.sourceId, allocation_evidence_missing: true }, party: 'RTM' });
    }
  });
  // Cost coverage is independent of payment allocations and validation. Reserve
  // the full authorized cost scope before consuming it across wires, even when
  // an order is outside the display period or excluded by a report selection.
  const rtmCoverage = new Map(), costAllocationIds = new Map();
  function reserveRtmCoverage(entries, owner, amount, date, excluded = false, detail = {}) {
    const unique = new Map();
    for (const entry of list(entries)) {
      if (!entry.bill_id) continue;
      if (!rtmCoverage.has(entry.bill_id)) rtmCoverage.set(entry.bill_id, { cents: 0, used: 0, conflict: false, allocations: [] });
      const coverage = rtmCoverage.get(entry.bill_id);
      const cents = integer(entry.represented_cents);
      const signature = JSON.stringify([owner, entry.bill_id, entry.currency, cents, entry.status || null]);
      const old = costAllocationIds.get(entry.id);
      if (!entry.id || cents === null || cents < 0 || entry.currency !== settings.currency
        || entry.voided || entry.reversed || entry.disputed || entry.status && entry.status !== 'active'
        || old && old.signature !== signature) {
        coverage.conflict = true;
        if (old) rtmCoverage.get(old.bill_id).conflict = true;
        continue;
      }
      if (old) continue;
      costAllocationIds.set(entry.id, { signature, bill_id: entry.bill_id });
      unique.set(entry.id, { id: entry.id, bill_id: entry.bill_id, represented_cents: cents,
        component_id: owner, date, outside_period: !inRange(date), report_excluded: excluded, ...detail });
    }
    const valid = Number.isSafeInteger(amount) && amount >= 0 && sum([...unique.values()], 'represented_cents') <= amount;
    unique.forEach(entry => {
      const coverage = rtmCoverage.get(entry.bill_id);
      if (!valid) coverage.conflict = true;
      coverage.cents += entry.represented_cents;
      coverage.allocations.push(entry);
    });
  }
  const coverageCells = new Set(), costRowById = new Map(pRows.map(r => [r.id, r]));
  if (!marginHidden) cells.forEach(cell => {
    const key = cellKey(cell), date = day(cell.invoice_date);
    if (!key || coverageCells.has(key) || !date || profitability.window_floor && date < profitability.window_floor
      || currencyOf(cell) !== settings.currency || cell.advance_only || cell.recognition_exception
      || /^(draft|proforma|void|voided|deleted|cancelled)$/i.test(cell.invoice_status || cell.record_status || '')) return;
    coverageCells.add(key);
    const derived = Object.fromEntries(Object.entries(supplierCoverage.get(key) || {})
      .map(([component, coverage]) => [component, coverage.rtm_cost_coverage || []]));
    Object.entries({ ...derived, ...cell.rtm_cost_coverage }).forEach(([component, entries]) => {
      if (!['base_cost', 'commission', 'inbound_allowance', 'brokerage', 'bonded', 'trucking_cost', 'freight_cost', 'shipping_other', 'shipping_combined_share'].includes(component)) return;
      const current = costRowById.get(key + ':' + component);
      const historical = !inRange(date) ? coveredCost(cell, component, settings.currency, cell.invoice_id, date)
        || supplierCoverage.get(key)?.[component] : null;
      const disputed = cell.cost_review?.[component]?.status === 'disputed'
        || list(cell.cost_evidence?.[component]?.bills).some(b => b.review_status === 'disputed');
      const amount = disputed ? null : inRange(date) ? current?.cents : historical ? historical.cents : minor(cell[component]);
      reserveRtmCoverage(entries, key + ':' + component, amount, date, current?.report_excluded === true,
        { invoice_id: cell.invoice_id, ref: cell.invoice || null, who: cell.customer || null,
          release: cell.release_raw || cell.release || null, component });
    });
  });
  // Included operating bills already prove their own recognized cost, including
  // any real unfunded portion. Never remove that expense merely because paid.
  [...profitabilityExpenseRows, ...historicalExpenses].filter(r => ['vendor_bill', 'nexttrade_expense'].includes(r.sourceType)
    && r.bill_id && r.cents > 0 && (r.included || r.report_excluded && r.source_included)).forEach(r => {
    reserveRtmCoverage([{ id: 'expense:' + r.id, bill_id: r.bill_id, currency: r.currency, represented_cents: r.cents }], r.id, r.cents, r.date, r.report_excluded,
      { ref: r.ref, who: r.who, component: r.category });
  });
  ntConsumed.forEach((consumed, billId) => consumed.references.forEach(reference => {
    const date = day(reference.invoice_date);
    if (!date || profitability.window_floor && date < profitability.window_floor) return;
    const identity = JSON.stringify(['nexttrade-product', reference.nextrade_invoice_id, reference.line_index, billId, reference.bill_line_id]);
    reserveRtmCoverage([{ id: identity, bill_id: billId, currency: settings.currency, represented_cents: reference.allocated_cents }],
      identity, reference.allocated_cents, date, false, { nextrade_invoice_id: reference.nextrade_invoice_id,
        ref: reference.invoice, who: reference.customer, component: 'nexttrade_product_cost' });
  }));
  const rtmStock = new Map();
  function reserveStock(source) {
    if (!rtmStock.has(source.bill_id)) rtmStock.set(source.bill_id, { cents: 0, used: 0, conflict: false, sources: [] });
    const stock = rtmStock.get(source.bill_id);
    if (!Number.isSafeInteger(source.remaining_cents) || source.remaining_cents < 0 || source.currency !== settings.currency
      || stock.sources.some(s => s.id === source.id)) { stock.conflict = true; return; }
    stock.cents += source.remaining_cents;
    stock.sources.push(source);
  }
  supplierStockSources.forEach(reserveStock);
  list(profitability.inbound_stock_sources).forEach(source => {
    const overlapsProduct = [...supplierStockSources.values()].some(item => item.bill_id === source.bill_id
      && item.bill_line_id === source.bill_line_id);
    const valid = source.component === 'inbound_trucking' && source.status === 'receipt_inventory_snapshot'
      && source.source && source.receipt_id && source.bill_line_id && list(source.scan_ids).length > 0
      && new Set(source.scan_ids).size === source.scan_ids.length && !overlapsProduct;
    reserveStock({ ...source, remaining_cents: valid ? source.remaining_cents : null });
  });
  ntConsumed.forEach((consumed, billId) => {
    const lines = new Map();
    consumed.references.forEach(ref => {
      if (!ref.bill_line_id || profitability.window_floor || !(ref.source_quantity > 0)
        || !Number.isSafeInteger(ref.source_cost_cents) || ref.source_cost_cents < 0) return;
      const previous = lines.get(ref.bill_line_id);
      if (previous) {
        previous.conflict ||= previous.source_cost_cents !== ref.source_cost_cents || previous.source_quantity !== ref.source_quantity || previous.unit !== ref.unit;
        previous.used += ref.allocated_cents;
      } else lines.set(ref.bill_line_id, { ...ref, used: ref.allocated_cents, conflict: false });
    });
    lines.forEach((line, lineId) => {
      const shared = [...supplierStockSources.values()].some(s => s.bill_id === billId && s.bill_line_id === lineId);
      reserveStock({ id: JSON.stringify(['nexttrade-stock', billId, lineId]), bill_id: billId, bill_line_id: lineId,
        currency: settings.currency, source_cost_cents: line.source_cost_cents, source_quantity: line.source_quantity,
        unit: line.unit, remaining_cents: line.conflict || shared ? null : line.source_cost_cents - line.used,
        status: 'source_quantity_remaining' });
    });
  });
  rtmCoverage.forEach((coverage, id) => {
    const total = minor(rawBillById.get(id)?.total_amount);
    if (total !== null && (total < 0 || coverage.cents > total)) coverage.conflict = true;
    if (coverage.conflict) warn('rtm_cost_coverage_conflict', 'Explicit RTM cost coverage conflicts with its component, identity, currency or bill total; no overlap reduction is inferred.', id);
    // An explicitly goods-only bill proves a funding purpose, not physical stock.
    // Preserve that distinction when receipt/quantity evidence has not arrived.
    const bill = rawBillById.get(id);
    if (!rtmStock.has(id) && bill?.bill_type === 'goods' && bill.category === 'cost_of_goods'
      && !coverage.conflict && total > coverage.cents && coverage.allocations.every(a => a.component === 'base_cost')) {
      reserveStock({ id: 'goods-funding:' + id, bill_id: id, currency: settings.currency,
        remaining_cents: total - coverage.cents, status: 'goods_classification_review' });
    }
  });
  rtmStock.forEach((stock, id) => {
    const total = minor(rawBillById.get(id)?.total_amount), coverage = rtmCoverage.get(id);
    if (total === null || total < 0 || coverage?.conflict || stock.cents + (coverage?.cents || 0) > total) stock.conflict = true;
    if (stock.conflict) warn('rtm_inventory_coverage_conflict', 'Supplier stock funding cannot be established from conflicting or incomplete source amounts; no stock deduction is inferred.', id);
  });
  // A complete receipt allocation explains the bill even before it is paid.
  // Keep its source amount visible, but do not report its proven stock share as
  // either overhead or an unexplained remainder of the sold-order allocation.
  const receiptBills = new Set((marginHidden ? [] : cells).flatMap(cell =>
    cell.inbound_receipt_cost?.applied === true
      ? list(cell.cost_evidence?.inbound_allowance?.allocations).map(part => part.bill_id) : []));
  const explainedReceiptBills = new Set();
  [...pRows, ...historicalExpenses].forEach(r => {
    if (r.sourceType !== 'vendor_bill' || !receiptBills.has(r.bill_id)
      || !r.reason?.startsWith('Included in order cost allocations;') || r.included) return;
    const coverage = rtmCoverage.get(r.bill_id), stock = rtmStock.get(r.bill_id);
    const bill = rawBillById.get(r.bill_id), total = minor(bill?.total_amount);
    if (!(total > 0) || currencyOf(bill, 'UNKNOWN') !== settings.currency || bill.record_status !== 'active'
      || bill.disputed || disputedBills.has(r.bill_id) || coverage?.conflict || stock?.conflict
      || !coverage?.allocations.length || coverage.allocations.some(part => part.component !== 'inbound_allowance')
      || stock?.sources.some(part => part.status !== 'receipt_inventory_snapshot')
      || coverage.cents + (stock?.cents || 0) !== total) return;
    r.status = 'allocated_order_and_stock';
    r.reason = 'Fully allocated to order costs and remaining inventory; $0 added to operating expenses here.';
    r.source_reason = r.reason;
    r.source_treatment_reason = r.reason;
    r.order_cost_accounted_cents = coverage.cents;
    r.inventory_accounted_cents = stock?.cents || 0;
    r.inventory_cost_sources = clone(stock?.sources || []);
    explainedReceiptBills.add(r.bill_id);
  });
  for (let i = warnings.length - 1; i >= 0; i--) {
    if (explainedReceiptBills.has(warnings[i].sourceId)
      && ['shipment_overlap_unresolved', 'expense_unresolved'].includes(warnings[i].code)) warnings.splice(i, 1);
  }
  const reversedFunding = link => link.voided || link.reversed || link.is_open === false
    || /^(void|voided|reversed|cancelled|canceled)$/.test(link.status || '');
  const fundingIds = new Map(), fundingConflicts = new Set(), billFundingTotals = new Map();
  wires.forEach(({ transfer }) => {
    [...list(transfer.lifetime_rows || transfer.as_of_rows).map(link => ({ ...link, kind: 'paid', key: link.payment_id || link.id })),
      ...list(transfer.approved_bill_rows).map(link => ({ ...link, kind: 'approved', key: link.id }))].forEach(link => {
      if (!link.key || reversedFunding(link) || link.kind === 'approved' && link.payment_id) return;
      const key = link.kind + ':' + link.key;
      const signature = JSON.stringify([transfer.id, link.bill_id, minor(link.portion), link.currency || null]);
      const old = fundingIds.get(key);
      if (old) {
        if (old.signature !== signature) { fundingConflicts.add(transfer.id); fundingConflicts.add(old.wireId); }
        return;
      }
      fundingIds.set(key, { signature, wireId: transfer.id });
      if (link.bill_id) billFundingTotals.set(link.bill_id, (billFundingTotals.get(link.bill_id) || 0) + (minor(link.portion) || 0));
    });
  });
  const fundingDate = transfer => seenBank.get(transfer.id)?.date
    || day(rtmFundingBank.get(transfer.id)?.posted_date || rtmFundingBank.get(transfer.id)?.date) || '9999-12-31';
  [...wires.values()].sort((a, b) => fundingDate(a.transfer).localeCompare(fundingDate(b.transfer))
    || String(a.transfer.id).localeCompare(String(b.transfer.id))).forEach(({ transfer, party }) => {
    const periodParent = seenBank.get(transfer.id);
    const fundingBank = periodParent ? null : rtmFundingBank.get(transfer.id);
    const fundingAmount = fundingBank ? minor(fundingBank.amount_abs) : null;
    const parent = periodParent || (fundingBank && fundingBank.direction === 'out' && fundingAmount > 0
      && fundingBank.pending !== true && fundingBank.review_status !== 'duplicate' ? {
        signed_cents: -fundingAmount, date: day(fundingBank.posted_date || fundingBank.date),
        currency: currencyOf(fundingBank, 'UNKNOWN'), activity_included: true,
      } : null);
    if (!parent || parent.status === 'duplicate' || parent.signed_cents === null || parent.signed_cents >= 0
      || periodParent && !inRange(parent.date)) return;
    const sent = Math.abs(parent.signed_cents);
    const isRtm = /rtm/i.test(party || parent.third_party_payer || '');
    const details = [], identities = new Set();
    let allocated = 0, approved = 0, fees = 0, refunded = 0, invalid = fundingConflicts.has(transfer.id);
    list(transfer.lifetime_rows || transfer.as_of_rows).forEach((allocation, index) => {
      if (reversedFunding(allocation)) return;
      const id = allocation.payment_id || allocation.id || null;
      if (id && identities.has(id)) return;
      if (id) identities.add(id);
      const amount = minor(allocation.portion);
      const billTotal = minor(rawBillById.get(allocation.bill_id)?.total_amount ?? allocation.bill_total);
      if (amount === null || amount < 0 || billTotal !== null && amount > billTotal || currencyOf(allocation, parent.currency) !== parent.currency) { invalid = true; return; }
      if (billTotal !== null && billFundingTotals.get(allocation.bill_id) > billTotal) invalid = true;
      allocated += amount;
      details.push(row({ id: transfer.id + ':allocation:' + (id || index), sourceId: id || allocation.bill_id || transfer.id,
        sourceType: 'wire_allocation', date: parent.date, currency: parent.currency, category: allocation.source_bill?.category || 'uncategorized',
        cents: amount, signed_cents: -amount, included: false,
        reason: disputedBills.has(allocation.bill_id) ? 'Posted cash payment linked to a disputed bill' : 'Explains parent wire; not another bank withdrawal',
        status: disputedBills.has(allocation.bill_id) ? 'disputed_bill' : 'allocation' },
      { bill_id: allocation.bill_id || null, bill_total_cents: billTotal, who: allocation.vendor || null, ref: allocation.bill_number || null,
        ...(allocation.source_bill && Object.hasOwn(allocation.source_bill, 'category') ? { bill_category: allocation.source_bill.category || null } : {}),
        bill_date: day(rawBillById.get(allocation.bill_id)?.bill_date || allocation.source_bill?.bill_date),
        bill_disputed: allocation.source_bill?.disputed === true,
        bill_record_status: (rawBillById.get(allocation.bill_id) || allocation.source_bill)?.record_status,
        reduces_professional_fees: isRtm && !!id && validatedRtmBill(allocation),
        selection_id_stable: !!id, paid_date: day(allocation.paid_date), allocation_date: day(allocation.allocation_date), transfer_id: transfer.id }));
    });
    if (isRtm) list(transfer.approved_bill_rows).forEach(link => {
      if (reversedFunding(link) || link.payment_id) return;
      const id = 'approved:' + link.id;
      const amount = minor(link.portion);
      const billTotal = minor(rawBillById.get(link.bill_id)?.total_amount ?? link.bill_total);
      if (!link.id || !link.bill_id || amount === null || amount <= 0 || billTotal !== null && amount > billTotal
        || currencyOf(link, parent.currency) !== parent.currency) { invalid = true; return; }
      if (billTotal !== null && billFundingTotals.get(link.bill_id) > billTotal) invalid = true;
      if (identities.has(id)) return;
      identities.add(id);
      approved += amount;
      details.push(row({ id: transfer.id + ':' + id, sourceId: link.id, sourceType: 'wire_approved_bill',
        date: parent.date, currency: parent.currency, category: seenBills.get(link.bill_id)?.bill.category || link.source_bill?.category || 'bill_funding', cents: amount, signed_cents: null,
        included: false, status: 'approved_payment_pending', reason: 'Bill linked by two signatures. Payment is pending.' },
      { bill_id: link.bill_id, bill_total_cents: billTotal, who: link.vendor, ref: link.bill_number, request_id: link.request_id,
        request_label: link.request_label, approved_at: link.approved_at, transfer_id: transfer.id,
        bill_date: day(rawBillById.get(link.bill_id)?.bill_date || link.source_bill?.bill_date),
        bill_disputed: link.source_bill?.disputed === true,
        bill_record_status: (rawBillById.get(link.bill_id) || link.source_bill)?.record_status,
        reduces_professional_fees: validatedRtmBill(link) }));
    });
    list(transfer.lifetime_fee_rows || transfer.as_of_fee_rows).forEach((fee, index) => {
      if (fee.id && identities.has('fee:' + fee.id)) return;
      if (fee.id) identities.add('fee:' + fee.id);
      const amount = minor(fee.amount);
      if (amount === null || amount < 0) { invalid = true; return; }
      fees += amount;
      details.push(row({ id: transfer.id + ':fee:' + (fee.id || index), sourceId: fee.id || transfer.id, sourceType: 'wire_fee', date: parent.date,
        currency: parent.currency, category: 'professional_fees', cents: amount, signed_cents: -amount, included: false,
        reason: 'Explicit fee explains parent wire', status: 'recorded_fee' }, { selection_id_stable: !!fee.id }));
    });
    const refundRows = transfer.lifetime_refund_rows || transfer.as_of_refund_rows;
    list(refundRows).forEach((refund, index) => {
      if (refund.id && identities.has('refund:' + refund.id)) return;
      if (refund.id) identities.add('refund:' + refund.id);
      const amount = minor(refund.amount);
      if (amount === null || amount < 0) { invalid = true; return; }
      refunded += amount;
      details.push(row({ id: transfer.id + ':refund:' + (refund.id || index), sourceId: refund.id || transfer.id, sourceType: 'wire_refund_explanation',
        date: parent.date, currency: parent.currency, category: 'funding_returned', cents: amount, signed_cents: -amount,
        included: false, status: 'reported_refund', reason: 'Returned portion of parent funding; actual bank refund is counted separately as cash in' },
      { bank_id: refund.incoming_line || null, refund_date: day(refund.date) }));
    });
    if (!Array.isArray(refundRows)) {
      refunded = minor(transfer.current?.refunds ?? transfer.as_of?.refunds) ?? 0;
      if (refunded < 0) invalid = true;
      if (refunded > 0) details.push(row({ id: transfer.id + ':refund-summary', sourceId: transfer.id, sourceType: 'wire_refund_explanation',
        date: parent.date, currency: parent.currency, category: 'funding_returned', cents: refunded, signed_cents: -refunded,
        included: false, reason: 'Reported returned funding; refund detail unavailable', status: 'reported_refund' }));
    }
    if (allocated + approved + fees + refunded > sent) invalid = true;
    const allocationEvidenceMissing = transfer.allocation_evidence_missing === true
      || !Array.isArray(transfer.lifetime_rows || transfer.as_of_rows)
      || isRtm && transfer.approval_evidence_missing === true;
    const remainder = invalid || allocationEvidenceMissing ? null : sent - allocated - approved - fees - refunded;
    const billLinks = paidByBank.get(transfer.id);
    const feeCoverageUnverified = !!billLinks && (!billLinks.valid || billLinks.cents > allocated);
    let validatedReduction = 0, overlapReduction = 0, represented = 0, inventoryFunding = 0;
    details.filter(part => part.bill_id).forEach(part => {
      const coverage = rtmCoverage.get(part.bill_id);
      const bill = rawBillById.get(part.bill_id);
      if (isRtm && bill?.validation_status && bill.validation_status !== 'validated') warn('rtm_unvalidated_bill_link',
        'An unvalidated bill is linked to historical RTM funding. Review the recorded allocation; unvalidated bills are blocked for new payable wires.', part.bill_id, parent.date);
      const eligible = isRtm && remainder !== null && !feeCoverageUnverified && parent.activity_included
        && !parent.credit_card && parent.currency === settings.currency && part.selection_id_stable !== false
        && !disputedBills.has(part.bill_id) && !bill?.disputed && !part.bill_disputed
        && (!part.bill_record_status || part.bill_record_status === 'active')
        && !/^credit/i.test(bill?.bill_type || '');
      const overlap = eligible && coverage && !coverage.conflict ? Math.min(part.cents, Math.max(0, coverage.cents - coverage.used)) : 0;
      const stock = rtmStock.get(part.bill_id);
      const inventory = eligible && stock && !stock.conflict && !coverage?.conflict
        ? Math.min(part.cents - overlap, Math.max(0, stock.cents - stock.used)) : 0;
      // When coverage is explicit, validation cannot expand it to a whole bill.
      const validated = eligible && part.reduces_professional_fees ? coverage || stock ? overlap : part.cents : 0;
      const provisionalOverlap = part.reduces_professional_fees ? 0 : overlap;
      if (validated > overlap) warn('rtm_classification_without_cost_coverage',
        'A validated bill classifies this funding under the existing rule, but the amount already used in order or operating costs is not proven. Review the linked bill allocation; validation alone is not cost-coverage evidence.', part.bill_id, parent.date);
      if (coverage) coverage.used += overlap;
      if (stock) stock.used += inventory;
      inventoryFunding += inventory;
      represented += overlap;
      validatedReduction += validated;
      overlapReduction += provisionalOverlap;
      Object.assign(part, { cost_overlap_cents: overlap, provisional_overlap_reduction_cents: provisionalOverlap,
        bill_validation_status: bill?.validation_status || null,
        validated_fee_reduction_cents: validated, funding_not_represented_cents: part.cents - overlap,
        inventory_funding_cents: inventory, inventory_funding_sources: inventory ? clone(stock.sources) : [],
        funding_unexplained_cents: part.cents - Math.max(overlap, validated) - inventory,
        bill_unfunded_cents: part.bill_total_cents === null ? null : Math.max(0, part.bill_total_cents - (billFundingTotals.get(part.bill_id) || 0)),
        cost_coverage_status: coverage?.conflict ? 'conflict' : !coverage ? 'not_supplied' : overlap < part.cents ? 'partial' : 'covered',
        cost_coverage: coverage ? clone(coverage.allocations) : [] });
    });
    const provisional = remainder === null || feeCoverageUnverified ? null : sent - validatedReduction - overlapReduction - inventoryFunding - fees - refunded;
    if (!periodParent) return;
    if (invalid) warn('wire_overallocated', 'Wire allocations conflict with the available amount or bill/currency; no negative hidden remainder is created.', transfer.id, parent.date);
    if (isRtm ? provisional : remainder) warn('rtm_unresolved', isRtm
      ? 'Unexplained RTM funding remains in Professional Fees. Explicit represented costs reduce only the proven overlap without validating a bill.'
      : 'Wire remainder remains uncategorized.', transfer.id, parent.date);
    details.push(row({ id: transfer.id + ':unresolved', sourceId: transfer.id, sourceType: 'wire_remainder', date: parent.date, currency: parent.currency,
      category: isRtm ? 'professional_fees' : 'uncategorized_rtm', label: isRtm ? 'Unallocated RTM cash' : 'Uncategorized funding amount',
      cents: remainder, signed_cents: remainder === null ? null : -remainder, included: false, status: isRtm ? 'provisional_fee' : 'unresolved', reason: 'Already included in parent bank withdrawal' }));
    wireGroups.push({ id: transfer.id, date: parent.date, party: party || parent.third_party_payer, currency: parent.currency,
      sent_cents: sent, allocated_cents: allocated, approved_pending_cents: isRtm ? allocationEvidenceMissing ? null : approved : undefined,
      fee_cents: fees, refunded_cents: refunded, uncategorized_cents: remainder,
      provisional_fee_cents: isRtm ? provisional : undefined,
      validated_fee_reduction_cents: isRtm && provisional !== null ? validatedReduction : undefined,
      provisional_overlap_reduction_cents: isRtm && provisional !== null ? overlapReduction : undefined,
      cost_overlap_cents: isRtm && provisional !== null ? represented : undefined,
      inventory_funding_cents: isRtm && provisional !== null ? inventoryFunding : undefined,
      funding_balance_cents: sent - allocated - approved - fees - refunded,
      rows: details, counted: false, valid: !invalid && !allocationEvidenceMissing });
    if (isRtm) details.forEach(part => {
      const fee = ['wire_fee', 'wire_remainder'].includes(part.sourceType);
      const feeAmount = part.sourceType === 'wire_remainder' ? provisional : part.cents;
      const sourceEligible = parent.activity_included === true && !parent.credit_card && parent.currency === settings.currency;
      const feeUnknown = fee && sourceEligible && (invalid || feeCoverageUnverified || allocationEvidenceMissing);
      const references = [...(orderCostBills.get(part.bill_id) || []), ...(ntConsumed.get(part.bill_id)?.references || [])];
      const reason = !sourceEligible ? 'Pending, duplicate, non-bank or different-currency RTM source; no fee added.'
        : allocationEvidenceMissing ? 'RTM allocation evidence missing; Professional Fees require review, not assumed zero or the entire wire.'
        : invalid ? 'Wire allocations need review; no extra expense is created.'
        : feeCoverageUnverified && fee ? 'RTM fee requires review: bill-payment links exceed the wire breakdown; no duplicate fee is assumed.'
        : part.status === 'disputed_bill' ? 'The disputed bill leaves the RTM amount in Professional Fees until the dispute is resolved.'
        : part.sourceType === 'wire_remainder' ? 'RTM funding remaining after validated classification, explicit cost overlap and separately identified goods funding; bill validation is unchanged.'
        : part.sourceType === 'wire_fee' ? 'Explicit RTM fee; included once in the wire month and already part of the bank withdrawal.'
        : part.inventory_funding_cents > 0 ? 'Identified goods funding outside sold costs is not Professional Fees or another order expense. Source quantities and any unresolved inventory classification remain separate from payment and validation.'
        : part.cost_overlap_cents > 0 ? 'The proven represented cost portion reduces RTM Professional Fees once. Payment allocation and bill validation remain separate.'
        : part.validated_fee_reduction_cents > 0 ? 'The validated bill classifies this funding; no additional expense is created here. Cost coverage was not supplied.'
        : part.bill_id ? 'No eligible cost overlap or validated classification is available for this linked portion; Professional Fees remain provisional.'
        : 'Wire payment explanation only; not an additional expense. Review the underlying fee or refund evidence separately.';
      const explanation = row({ ...part, id: 'rtm-explanation:' + part.id, sourceType: fee ? 'rtm_fee_expense' : 'rtm_payment_explanation',
        company: 'KTC', category: 'professional_fees',
        label: part.sourceType === 'wire_remainder' ? 'Provisional RTM Professional Fees' : part.label,
        cents: feeUnknown ? null : feeAmount,
        signed_cents: feeUnknown || feeAmount === null ? null : fee ? -feeAmount : part.signed_cents,
        included: fee && sourceEligible && settings.includeKtc && !feeUnknown,
        status: feeUnknown ? 'allocation_review' : fee || part.status === 'disputed_bill' || part.sourceType === 'wire_approved_bill' ? part.status : 'payment_explanation', reason },
      { bill_id: part.bill_id || null, ref: part.ref || null, original_category: part.category,
        wire_id: transfer.id, who: part.who || 'RTM', order_cost_references: references,
        bill_date: part.bill_date || null, paid_date: part.paid_date || null,
        reduces_professional_fees: part.reduces_professional_fees === true,
        bill_validation_status: part.bill_validation_status,
        cost_overlap_cents: part.cost_overlap_cents, provisional_overlap_reduction_cents: part.provisional_overlap_reduction_cents,
        validated_fee_reduction_cents: part.validated_fee_reduction_cents, funding_not_represented_cents: part.funding_not_represented_cents,
        inventory_funding_cents: part.inventory_funding_cents, inventory_funding_sources: part.inventory_funding_sources,
        funding_unexplained_cents: part.funding_unexplained_cents,
        bill_total_cents: part.bill_total_cents, bill_unfunded_cents: part.bill_unfunded_cents,
        cost_coverage_status: part.cost_coverage_status, cost_coverage: part.cost_coverage,
        selection_eligible: fee && sourceEligible && !feeUnknown && feeAmount > 0, report_selected: false,
        selection_reason: fee ? null : 'Transfer reconciliation detail' });
      Object.assign(explanation, { source_included: explanation.included, source_reason: explanation.reason },
        reportSelectionMetadata(explanation, 'profitability', reportSelections, explanation.selection_eligible, true));
      if (explanation.report_excluded) { explanation.included = false; explanation.reason = 'Excluded from internal report; ' + reason; }
      if (feeUnknown) warn('rtm_fee_unresolved', reason, transfer.id, parent.date);
      pRows.push(explanation);
      profitabilityExpenseRows.push(explanation);
    });
  });

  // A comparison supplies receipts and matched remittances, never inferred invoice revenue.
  const managed = new Map(), remittances = new Map();
  comparisons.forEach(c => {
    list(c.managed_sales_receipts?.rows).forEach(r => { if (r.id) managed.set(r.id, r); });
    list(c.managed_sales_remittances?.rows).forEach(r => { if (r.id) remittances.set(r.id, integer(r.cents)); });
  });
  managed.forEach((receipt, id) => {
    const date = day(receipt.posted_date || receipt.date);
    if (!inRange(date)) return;
    const amount = integer(receipt.cents);
    cashRows.push(row({ id: 'nexttrade-receipt:' + id, sourceId: id, sourceType: 'nexttrade_receipt', date, currency: currencyOf(receipt), company: 'NextTrade',
      category: 'nexttrade_managed_receipts', cents: amount === null ? null : Math.abs(amount), signed_cents: amount,
      included: settings.includeNexttradeSales && currencyOf(receipt) === settings.currency && amount !== null,
      status: day(receipt.posted_date) ? 'posted' : 'date_unverified', reason: 'Managed receipt, not invoice revenue' },
    { who: receipt.who || null, posting_verified: !!day(receipt.posted_date) }));
  });
  remittances.forEach((amount, id) => {
    const bank = seenBank.get(id);
    if (bank && bank.included && amount !== null && amount >= 0 && amount <= bank.signed_cents) bank.internal_remittance_cents = amount;
    else warn('remittance_link_unresolved', 'Managed remittance could not be reconciled to the visible bank receipt.', id);
  });
  const reimbursementSeen = new Set(), reimbursementUsed = new Map(), reimbursementByBank = new Map();
  comparisons.forEach(c => list(c.nextrade_reimbursements?.rows).forEach(reimbursement => {
    const bankId = reimbursement.bank_id || reimbursement.transfer_id;
    const id = reimbursement.id;
    const bank = seenBank.get(bankId);
    const selected = selectedNtBills.get(reimbursement.bill_id);
    const amount = integer(reimbursement.cents);
    if (!selected || !bank || !bank.included || !settings.includeNexttrade || !settings.includeKtc) return;
    if (!id || amount === null || amount < 0 || bank.signed_cents >= 0) {
      warn('reimbursement_link_unresolved', 'Reimbursement needs a stable allocation identity and a matching bank withdrawal.', bankId); return;
    }
    if (reimbursementSeen.has(id)) return;
    reimbursementSeen.add(id);
    const remaining = selected - (reimbursementUsed.get(reimbursement.bill_id) || 0);
    const portion = Math.min(amount, remaining);
    if ((bank.internal_reimbursement_cents || 0) + portion > -bank.signed_cents) {
      warn('reimbursement_overallocated', 'Linked reimbursements exceed the bank withdrawal.', bankId, bank.date); return;
    }
    reimbursementUsed.set(reimbursement.bill_id, (reimbursementUsed.get(reimbursement.bill_id) || 0) + portion);
    bank.internal_reimbursement_cents = (bank.internal_reimbursement_cents || 0) + portion;
    if (!reimbursementByBank.has(bankId)) reimbursementByBank.set(bankId, new Map());
    const byBill = reimbursementByBank.get(bankId);
    byBill.set(reimbursement.bill_id, (byBill.get(reimbursement.bill_id) || 0) + portion);
  }));
  const transfers = new Map();
  cashRows.filter(r => r.included && r.transfer_group_id).forEach(r => {
    const key = r.currency + ':' + r.transfer_group_id;
    if (!transfers.has(key)) transfers.set(key, []);
    transfers.get(key).push(r);
  });
  transfers.forEach(rows => {
    if (sum(rows, 'signed_cents') !== 0) rows.forEach(r => {
      r.movement_type = 'transfer_boundary_unresolved';
      warn('transfer_boundary', 'Transfer does not net to zero within these selected accounts and dates; the other leg is outside scope or missing.', r.sourceId, r.date);
    });
  });

  function financialTotals(month = null) {
    const subset = sales.filter(r => (!month || r.month === month) && (!settings.exclude1003 || !is1003Release(r.release)));
    const relevant = pRows.filter(r => r.included && (!month || r.month === month));
    const overhead = relevant.filter(r => ['vendor_bill', 'bank_expense', 'rtm_fee_expense'].includes(r.sourceType));
    const nt = relevant.filter(r => r.sourceType === 'nexttrade_expense');
    const available = !salesUnavailable && settings.currency === 'USD' && !warnings.some(w => w.code === 'invalid_period');
    const revenue = available && !revenueHidden ? addKnown(subset.map(r => r.revenue)) : null;
    const cost = available && !marginHidden ? addKnown(subset.map(r => r.cost)) : null;
    const profit = available && !marginHidden && !profitability.bills_note ? addKnown(subset.map(r => r.profit)) : null;
    const knownProfit = available && !marginHidden ? sum(subset, 'profit') : null;
    const knownOverhead = sum(overhead, 'cents');
    const unvalidatedExpenses = overhead.filter(r => r.unvalidated_bill);
    const knownNt = sum(nt, 'cents');
    const periodsHere = sourcePeriods.filter(p => !month || (!p.from || p.from.slice(0, 7) <= month) && (!p.to || p.to.slice(0, 7) >= month));
    const unresolved = pRows.filter(r => !r.report_excluded && r.status !== 'disputed_bill' && (!month || r.month === month)
      && r.currency === settings.currency && r.reason && /requires review|pending|missing|Disputed/.test(r.reason));
    const overheadTotal = !settings.includeKtc ? 0 : periodsHere.length && periodsHere.every(p => p.billsAvailable)
      && !unresolved.some(r => ['vendor_bill', 'bank_expense', 'rtm_fee_expense'].includes(r.sourceType))
      && !pRows.some(r => !r.release_scope_excluded && r.sourceType === 'rtm_fee_expense' && r.currency === settings.currency && r.status === 'allocation_review' && (!month || r.month === month)) ? knownOverhead : null;
    const ntTotal = !settings.includeNexttrade ? 0 : periodsHere.length && periodsHere.every(p => p.nexttradeAvailable) && !unresolved.some(r => r.sourceType === 'nexttrade_expense') ? knownNt : null;
    const invoiceRows = relevant.filter(r => r.sourceType === 'nexttrade_invoice_line');
    const knownNtSales = sum(invoiceRows, 'cents');
    const invoiceSourcesAvailable = periodsHere.length > 0 && periodsHere.every(p => p.nexttradeInvoicesAvailable);
    const unknownInvoice = pRows.some(r => !r.release_scope_excluded && r.sourceType === 'nexttrade_invoice_line' && r.financial_unknown && (!month || !r.month || r.month === month));
    const ntSales = !settings.includeNexttradeSales ? 0 : invoiceSourcesAvailable && !unknownInvoice ? knownNtSales : null;
    const ntCostRows = relevant.filter(r => r.sourceType === 'nexttrade_product_cost');
    const knownNtCost = !settings.includeNexttradeSales ? 0 : marginHidden || !invoiceSourcesAvailable ? null : sum(ntCostRows, 'cents');
    const ntCost = !settings.includeNexttradeSales ? 0 : marginHidden || !invoiceSourcesAvailable || unknownInvoice
      || ntCostRows.length !== invoiceRows.length ? null : addKnown(ntCostRows.map(r => r.cents));
    const ntProfit = ntSales === null || ntCost === null ? null : ntSales - ntCost;
    const knownNtProfit = !settings.includeNexttradeSales ? 0 : marginHidden || !invoiceSourcesAvailable ? null : sum(ntCostRows, 'order_profit_cents');
    const combinedCost = cost === null || ntCost === null ? null : cost + ntCost;
    const combinedProfit = profit === null || ntProfit === null ? null : profit + ntProfit;
    const combinedKnownProfit = knownProfit === null || knownNtProfit === null ? null : knownProfit + knownNtProfit;
    return { revenue_cents: revenue, known_revenue_cents: revenueHidden || !available ? null : sum(subset, 'knownRevenue'),
      total_sales_cents: revenue === null || ntSales === null ? null : revenue + ntSales,
      known_total_sales_cents: revenueHidden || !available || settings.includeNexttradeSales && !invoiceSourcesAvailable
        ? null : sum(subset, 'knownRevenue') + knownNtSales,
      goods_revenue_cents: available && !revenueHidden ? addKnown(subset.map(r => r.goodsRevenue)) : null,
      transport_revenue_cents: available && !revenueHidden ? addKnown(subset.map(r => r.transportRevenue)) : null,
      known_goods_revenue_cents: revenueHidden || !available ? null : sum(subset, 'goodsRevenue'),
      known_transport_revenue_cents: revenueHidden || !available ? null : sum(subset, 'transportRevenue'),
      cnf_shipping_cost_cents: marginHidden || !available ? null : addKnown(subset.map(r => r.cnfCost)),
      product_net_revenue_cents: marginHidden || !available ? null : addKnown(subset.map(r => r.productNet)),
      goods_profit_cents: marginHidden || !available ? null : addKnown(subset.map(r => r.goodsProfit)),
      transport_profit_cents: marginHidden || !available ? null : addKnown(subset.map(r => r.transportProfit)),
      known_cnf_shipping_cost_cents: marginHidden || !available ? null : sum(subset, 'cnfCost'),
      known_product_net_revenue_cents: marginHidden || !available ? null : sum(subset, 'productNet'),
      known_goods_profit_cents: marginHidden || !available ? null : sum(subset, 'goodsProfit'),
      known_transport_profit_cents: marginHidden || !available ? null : sum(subset, 'transportProfit'),
      shipment_cost_cents: combinedCost, known_shipment_cost_cents: marginHidden || !available || knownNtCost === null ? null : sum(subset, 'knownCost') + knownNtCost,
      shipment_profit_cents: combinedProfit, known_shipment_profit_cents: combinedKnownProfit,
      ktc_order_cost_cents: cost, ktc_order_profit_cents: profit,
      known_ktc_order_cost_cents: marginHidden || !available ? null : sum(subset, 'knownCost'), known_ktc_order_profit_cents: knownProfit,
      nexttrade_product_cost_cents: ntCost, known_nexttrade_product_cost_cents: knownNtCost,
      nexttrade_order_profit_cents: ntProfit, known_nexttrade_order_profit_cents: knownNtProfit,
      operating_expenses_cents: overheadTotal, known_operating_expenses_cents: knownOverhead,
      unvalidated_expense_cents: sum(unvalidatedExpenses, 'cents'), unvalidated_expense_count: unvalidatedExpenses.length,
      nexttrade_expenses_cents: ntTotal, known_nexttrade_expenses_cents: knownNt,
      nexttrade_sales_cents: ntSales, known_nexttrade_sales_cents: !settings.includeNexttradeSales ? 0 : invoiceSourcesAvailable ? knownNtSales : null,
      operating_result_cents: combinedProfit === null || overheadTotal === null || ntTotal === null ? null : combinedProfit - overheadTotal - ntTotal,
      known_operating_result_cents: combinedKnownProfit === null ? null : combinedKnownProfit - knownOverhead - knownNt,
      estimated_cost_cents: marginHidden ? null : sum(subset, 'estimated') + sum(ntCostRows, 'estimated_cents'), confirmed_cost_cents: marginHidden ? null : sum(subset, 'confirmed') + sum(ntCostRows, 'confirmed_cents'),
      unreviewed_bill_cost_cents: marginHidden ? null : sum(subset, 'unreviewed') + sum(ntCostRows, 'unreviewed_bill_cents'),
      provisional: !reviewedCostsOnly || sum(subset, 'estimated') !== 0 || profitability.cost_coverage_verified !== true || invoiceRows.some(r => r.provisional)
        || unvalidatedExpenses.length > 0 || overhead.some(r => r.sourceType === 'rtm_fee_expense' && r.cents > 0),
      missing_cost_count: marginHidden ? null : sum(subset, 'missing') + ntCostRows.filter(r => r.cents === null).length };
  }
  function cashTotals(month = null) {
    const relevant = cashRows.filter(r => !month || r.month === month);
    const bank = relevant.filter(r => r.company === 'KTC' && r.included);
    const receipts = sum(bank.filter(r => r.signed_cents > 0), 'signed_cents');
    const payments = Math.abs(sum(bank.filter(r => r.signed_cents < 0), 'signed_cents'));
    const periodsHere = sourcePeriods.filter(p => !month || (!p.from || p.from.slice(0, 7) <= month) && (!p.to || p.to.slice(0, 7) >= month));
    const bankAvailable = periodsHere.length > 0 && periodsHere.every(p => p.bankAvailable) && !warnings.some(w => w.code === 'invalid_period');
    const verified = bankAvailable && bank.every(r => r.posting_verified) && !relevant.some(r => r.company === 'KTC' && (r.status === 'conflict' || !r.pending && r.status !== 'duplicate' && r.currency === settings.currency && (!r.date || r.signed_cents === null)));
    const nt = relevant.filter(r => r.company === 'NextTrade' && r.included);
    const ntReceipts = sum(nt.filter(r => r.sourceType === 'nexttrade_receipt'), 'signed_cents');
    const ntPayments = Math.abs(sum(nt.filter(r => r.sourceType === 'nexttrade_expense_payment'), 'signed_cents'));
    const elimination = settings.includeKtc && settings.includeNexttradeSales ? sum(bank, 'internal_remittance_cents') : 0;
    const reimbursement = settings.includeKtc && settings.includeNexttrade ? sum(bank, 'internal_reimbursement_cents') : 0;
    const ntExpensesVerified = !settings.includeNexttrade || periodsHere.length > 0 && periodsHere.every(p => p.nexttradeCashAvailable)
        && !relevant.some(r => r.financial_unknown && !r.report_excluded) && nt.filter(r => r.sourceType === 'nexttrade_expense_payment').every(r => r.posting_verified);
    const ntReceiptsVerified = !settings.includeNexttradeSales || comparisons.length > 0 && comparisons.every(c => Array.isArray(c.managed_sales_receipts?.rows)) && nt.filter(r => r.sourceType === 'nexttrade_receipt').every(r => r.posting_verified);
      const expenses = cashExpenseRows.filter(r => r.company === 'KTC' && (!month || r.month === month));
    const selectedExpenses = expenses.filter(r => r.included);
      const excludedExpenses = expenses.filter(r => (r.report_excluded || r.source_reporting_excluded)
        && r.source_included && !r.credit_card && r.management_expense_cents !== null);
    const excludedAdjustment = settings.includeKtc ? sum(excludedExpenses, 'management_expense_cents') : 0;
    const knownSelectedExpenses = sum(selectedExpenses, 'management_expense_cents');
    const expenseVerified = verified && selectedExpenses.every(r => r.posting_verified && r.management_expense_cents !== null);
    const excludedIncome = cashIncomeRows.filter(r => (!month || r.month === month) && r.report_excluded
      && r.source_included && r.management_scope_included);
    const incomeAdjustment = sum(excludedIncome, 'management_income_cents');
    const knownManagement = (settings.includeKtc ? receipts - payments : 0) + ntReceipts - ntPayments - elimination + reimbursement + excludedAdjustment - incomeAdjustment;
    return { bank_receipts_cents: verified ? receipts : null, bank_payments_cents: verified ? payments : null, bank_net_cents: verified ? receipts - payments : null,
      known_bank_receipts_cents: bankAvailable || bank.length ? receipts : null, known_bank_payments_cents: bankAvailable || bank.length ? payments : null,
      known_bank_net_cents: bankAvailable || bank.length ? receipts - payments : null,
      card_activity_cents: bankAvailable ? sum(cardRows.filter(r => r.activity_included && (!month || r.month === month)), 'signed_cents') : null,
      nexttrade_receipts_cents: ntReceiptsVerified ? ntReceipts : null,
      nexttrade_payments_cents: ntExpensesVerified ? ntPayments : null,
      known_nexttrade_receipts_cents: ntReceipts, known_nexttrade_payments_cents: ntPayments,
      internal_remittance_eliminated_cents: elimination, internal_reimbursement_eliminated_cents: reimbursement,
      ktc_management_expenses_cents: !settings.includeKtc ? 0 : expenseVerified ? knownSelectedExpenses : null,
      known_ktc_management_expenses_cents: !settings.includeKtc || bankAvailable ? knownSelectedExpenses : null,
      ktc_expense_excluded_cents: excludedAdjustment,
      income_excluded_cents: incomeAdjustment, known_income_excluded_cents: incomeAdjustment,
      management_net_cents: (!settings.includeKtc || verified) && ntExpensesVerified && ntReceiptsVerified ? knownManagement : null,
      known_management_net_cents: settings.includeKtc && !bankAvailable && !bank.length ? null : knownManagement,
      opening_cash_cents: null, closing_cash_cents: null };
  }
  const explanations = new Map(splitGroups.filter(g => g.valid).map(g => [g.id, g.rows]));
  wireGroups.filter(g => g.valid).forEach(g => explanations.set(g.id, g.rows));
  // A fully matched payment can show the bill's categories on its bank date.
  // Partial payments and payments covering several bills lack that allocation.
  [...cashRows, ...cardRows].forEach(parent => {
    if (parent.company !== 'KTC' || !parent.activity_included || !(parent.signed_cents < 0)
      || parent.transfer_group_id || parent.has_bank_splits || explanations.has(parent.sourceId) || wires.has(parent.sourceId)) return;
    const payment = paidByBank.get(parent.sourceId);
    if (!payment?.valid || payment.bills.size !== 1 || payment.cents !== -parent.signed_cents) return;
    const [billId] = payment.bills.keys();
    if (parent.currency !== 'USD' || disputedBills.has(billId)
      || rawBillById.has(billId) && !splitKtcBills.has(billId)) return;
    const parts = reconciledNexttradeParts(billId, payment.cents);
    if (!parts.length) return;
    const rows = parts.map(part => row({ id: parent.id + ':nexttrade-split:' + part.nextrade_category,
      sourceId: parent.sourceId, sourceType: 'nextrade_bill_payment_split', date: parent.date,
      currency: parent.currency, category: part.category, label: part.label, cents: part.cents, signed_cents: -part.cents,
      included: false, status: parent.status, reason: 'Saved NextTrade bill split' },
    { bill_id: billId, bank_id: parent.sourceId, who: parent.who, split_category: true,
      source_reporting_excluded: part.ktc_pnl_excluded === true, previous_selection_id: parent.id }));
    explanations.set(parent.sourceId, rows);
    splitGroups.push({ id: parent.sourceId, date: parent.date, currency: parent.currency,
      cents: payment.cents, valid: true, counted: false, rows });
  });
  const categoryRows = cashRows.flatMap(parent => {
    const explanation = parent.company === 'KTC' && parent.included && explanations.get(parent.sourceId);
    return explanation ? explanation.map(r => ({ ...r, included: true, presentation_only: true })) : [parent];
  });
  const cashExpenseRows = [];
  [...cashRows, ...cardRows].filter(parent => parent.company === 'KTC').forEach(parent => {
    const children = parent.activity_included && explanations.get(parent.sourceId);
    const parts = children || [parent];
    const reimbursements = new Map(reimbursementByBank.get(parent.sourceId) || []);
    const prepared = parts.map(part => {
      const r = children ? { ...part, account_id: parent.account_id, account_label: parent.account_label,
        bank_id: parent.sourceId, parent_id: parent.id, company: parent.company, credit_card: parent.credit_card,
        posting_verified: parent.posting_verified, presentation_only: true } : { ...part, parent_id: parent.id };
      const billId = r.bill_id || (/bill/.test(r.linked_type || '') ? r.linked_id : null);
      const reimbursement = !children ? parent.internal_reimbursement_cents || 0
        : r.source_reporting_excluded ? 0 : Math.min(Math.max(0, -r.signed_cents), reimbursements.get(billId) || 0);
      if (children && reimbursement) reimbursements.set(billId, reimbursements.get(billId) - reimbursement);
      return { r, reimbursement };
    });
    const ambiguousReimbursement = !!children && [...reimbursements.values()].some(amount => amount > 0);
    prepared.forEach(({ r, reimbursement }) => {
      const category = expenseCategories.get(r.category) || [...expenseCategories.values()].find(c => c.label === r.category) || {};
      r.category = category.key || r.category;
      if (isOtherIncome(r.category, category)) return;
      const refund = r.signed_cents > 0;
      const knownExpense = overheadCategory(r.category) || ['expense', 'other_expense', 'cogs'].includes(category.kind) || shipmentCategory(r.category);
      if (refund && (!knownExpense || parent.invoice_id || /invoice|customer/.test(parent.linked_type || '') || /invoice|customer/.test(r.linked_type || ''))) return;
      if (r.signed_cents === 0) return;
      const billId = r.bill_id || (/bill/.test(r.linked_type || '') ? r.linked_id : null);
      const disputed = disputedBills.has(billId) || r.status === 'disputed_bill';
      const paymentLinks = !children && !refund ? paidByBank.get(parent.sourceId) : null;
      const disputedPaid = paymentLinks?.valid && paymentLinks.cents <= -r.signed_cents
        ? [...paymentLinks.bills].reduce((total, [id, cents]) => total + (disputedBills.has(id) ? cents : 0), 0) : 0;
      const nonOperating = disputed || (disputedPaid > 0 && disputedPaid === -r.signed_cents)
        || parent.transfer_group_id || nonExpense({ ...category, category: r.category })
        || /card.*(repay|payment)|credit_card_payment/.test(r.category) || r.sourceType === 'wire_refund_explanation';
      const eligible = parent.activity_included === true && !r.credit_card && r.currency === settings.currency && !nonOperating
        && !r.source_reporting_excluded && !ambiguousReimbursement && r.selection_id_stable !== false && Number.isSafeInteger(r.signed_cents);
      Object.assign(r, { source_included: parent.included, source_reason: r.reason, expense_refund: refund,
        internal_reimbursement_cents: reimbursement,
        management_expense_cents: r.credit_card || nonOperating ? 0 : ambiguousReimbursement || r.signed_cents === null ? null : -r.signed_cents - disputedPaid - reimbursement,
        selection_reason: r.credit_card ? 'Card activity only; no bank withdrawal. Expense choices apply in profitability.'
          : ambiguousReimbursement ? 'Reimbursement cannot be assigned to these expense explanations; selection is unavailable' : null,
      }, reportSelectionMetadata(r, 'cash', reportSelections, eligible, true));
      r.included = parent.included === true && !nonOperating && settings.includeKtc && !r.report_excluded && !r.source_reporting_excluded;
      if (r.report_excluded) r.reason = ['Excluded from internal report by saved ' + r.selection_choice + ' choice', r.source_reason].filter(Boolean).join('; ');
      else if (disputed || disputedPaid) r.reason = 'Posted cash payment includes a disputed bill portion excluded from selected expenses';
      else if (r.selection_reason) r.reason = r.selection_reason;
      else if (r.source_reporting_excluded) r.reason = 'Excluded from KTC P&L by saved NextTrade split';
      else if (!settings.includeKtc) r.reason = 'KTC management option off';
      cashExpenseRows.push(r);
    });
  });
    cashExpenseRows.push(...cashRows.filter(r => r.sourceType === 'nexttrade_expense_payment'),
      ...cardRows.filter(r => r.sourceType === 'nexttrade_expense_payment'));
  const cashIncomeRows = [];
  const expenseIncomeIds = new Set(cashExpenseRows.filter(r => r.signed_cents > 0).map(r => r.id));
  cashRows.filter(parent => parent.signed_cents > 0).forEach(parent => {
    const children = parent.company === 'KTC' && parent.activity_included && explanations.get(parent.sourceId);
    const parts = children || [parent];
    const eliminated = parent.company === 'KTC' && settings.includeKtc && settings.includeNexttradeSales
      ? parent.internal_remittance_cents || 0 : 0;
    // A partial remittance link identifies the bank parent, not individual split
    // income portions. Do not guess which child's exclusion would double-eliminate it.
    const ambiguousRemittance = !!children && eliminated > 0 && eliminated < parent.signed_cents;
    const scopeIncluded = parent.company === 'KTC' ? settings.includeKtc : settings.includeNexttradeSales;
    parts.forEach(part => {
      if (!(part.signed_cents > 0) || expenseIncomeIds.has(part.id)) return;
      if (parent.company !== 'KTC' && parent.sourceType !== 'nexttrade_receipt') return;
      const category = expenseCategories.get(part.category) || [...expenseCategories.values()].find(c => c.label === part.category) || {};
      const categoryKey = category.key || part.category;
      const nonIncome = !!parent.transfer_group_id || parent.movement_type === 'transfer'
        || ['transfer', 'not_pnl'].includes(category.kind)
        || /^(transfer|loan_principal|owner_draw|owner_contribution|funding_returned)$/.test(categoryKey)
        || /card.*(repay|payment)|credit_card_payment/.test(categoryKey)
        || part.sourceType === 'wire_refund_explanation';
      const activityEligible = parent.company === 'KTC' ? parent.activity_included === true
        : !!parent.sourceId && parent.currency === settings.currency && Number.isSafeInteger(parent.signed_cents);
      const eligible = activityEligible && !parent.credit_card && parent.posting_verified === true
        && parent.currency === settings.currency && !nonIncome && !ambiguousRemittance
        && part.selection_id_stable !== false && Number.isSafeInteger(part.signed_cents);
      const remittance = !children ? eliminated : eliminated === parent.signed_cents ? part.signed_cents : null;
      const r = { ...part, id: 'income:' + part.id, category: 'income:' + categoryKey,
        source_category: categoryKey, original_category: part.original_category || null,
        account_id: parent.account_id || null, account_label: parent.account_label || null,
        bank_id: parent.company === 'KTC' ? parent.sourceId : null, parent_id: parent.id, company: parent.company,
        posting_verified: parent.posting_verified, credit_card: parent.credit_card || false,
        presentation_only: true, source_included: parent.included, source_reason: parent.reason,
        management_scope_included: scopeIncluded, internal_remittance_cents: remittance,
        management_income_cents: nonIncome ? 0 : ambiguousRemittance ? null : part.signed_cents - (remittance || 0),
        selection_reason: nonIncome ? 'Transfer, funding return or other non-income movement; bank facts remain unchanged'
          : ambiguousRemittance ? 'Internal remittance cannot be assigned to individual receipt splits; selection is unavailable'
          : !parent.posting_verified ? 'Settled posting date must be verified before selecting income' : null };
      Object.assign(r, reportSelectionMetadata(r, 'cash', reportSelections, eligible));
      r.included = parent.included === true && scopeIncluded && !nonIncome && !r.report_excluded;
      if (r.report_excluded) r.reason = 'Excluded from internal cash report by saved income ' + r.selection_choice + ' choice';
      else if (r.selection_reason) r.reason = r.selection_reason;
      else if (!scopeIncluded) r.reason = parent.company === 'KTC' ? 'KTC management option off' : 'NextTrade sales option off';
      cashIncomeRows.push(r);
    });
  });
  // Apply display scope only after all source-cost and funding reservations. A
  // hidden order must not free its supplier costs to become another expense.
  function is1003Release(value) {
    const key = String(value || '').trim();
    return /^[a-z0-9_-]+$/i.test(key) && key.startsWith('1003');
  }
  if (settings.exclude1003) {
    const scopeReason = 'Excluded from profitability: release begins 1003';
    const scopedBill = id => {
      const bill = rawBillById.get(id);
      if (!bill || !is1003Release(bill.release_number)) return false;
      // A single header cannot override evidence that a bill serves other orders.
      return !(orderCostBills.get(id) || []).some(ref => !is1003Release(ref.release));
    };
    const exclude = r => {
      r.release_scope_excluded = true;
      r.release_scope_original_cents = r.cents;
      r.included = false;
      r.report_excluded = true;
      r.selection_eligible = false;
      r.report_contribution_cents = 0;
      r.reason = [scopeReason, r.reason].filter(Boolean).join('; ');
      r.selection_reason = scopeReason;
    };
    pRows.forEach(r => {
      const orderRow = ['invoice_line', 'nexttrade_invoice_line', 'nexttrade_product_cost'].includes(r.sourceType);
      const explicit = is1003Release(r.release_scope_key || r.release);
      const shared = [...list(r.order_cost_references), ...(orderCostBills.get(r.bill_id) || [])]
        .some(ref => ref.release && !is1003Release(ref.release));
      if (orderRow ? explicit : !shared && (explicit || scopedBill(r.bill_id))) exclude(r);
      else if (r.included && /1003/.test(String(r.release || rawBillById.get(r.bill_id)?.release_number || ''))) {
        r.release_scope_note = 'Shared or unresolved release attribution; amount retained, no 1003 share inferred';
      }
    });
    // The provisional RTM fee can contain several linked bills AND unlinked
    // funding. Remove only the explicitly attributed, still-unexplained portion.
    wireGroups.filter(wire => wire.valid).forEach(wire => {
      const fee = pRows.find(r => r.id === 'rtm-explanation:' + wire.id + ':unresolved');
      if (!fee?.included || !Number.isSafeInteger(fee.cents)) return;
      const parts = wire.rows.filter(part => scopedBill(part.bill_id)
        && Number.isSafeInteger(part.funding_unexplained_cents) && part.funding_unexplained_cents > 0);
      const removed = sum(parts, 'funding_unexplained_cents');
      if (!removed || removed > fee.cents) return;
      const excluded = { ...fee, id: fee.id + ':1003', cents: removed, signed_cents: -removed,
        order_cost_references: parts.map(part => ({ bill_id: part.bill_id,
          release: rawBillById.get(part.bill_id)?.release_number, allocated_cents: part.funding_unexplained_cents })) };
      exclude(excluded);
      fee.release_scope_original_cents = fee.cents;
      fee.release_scope_excluded_cents = removed;
      fee.cents -= removed;
      fee.signed_cents = -fee.cents;
      fee.report_contribution_cents = fee.cents;
      fee.release_scope_note = 'Only linked 1003 funding removed; other linked and unlinked funding retained';
      pRows.push(excluded);
      profitabilityExpenseRows.push(excluded);
    });
    // Invoice selection is invoice-wide, but one invoice may contain several
    // releases. Keep its remaining eligible lines instead of hiding the invoice.
    const scopedSales = new Map();
    pRows.filter(r => r.sourceType === 'invoice_line' && ['goods_revenue', 'transport_revenue'].includes(r.category)).forEach(r => {
      const key = JSON.stringify([r.invoice_id, r.month, r.currency]);
      if (!scopedSales.has(key)) scopedSales.set(key, []);
      scopedSales.get(key).push(r);
    });
    for (const [key, selection] of salesSelectionRows) {
      const rows = scopedSales.get(key) || [];
      const excluded = rows.filter(r => r.release_scope_excluded);
      if (!excluded.length) continue;
      if (excluded.length === rows.length) exclude(selection);
      else {
        selection.release_scope_original_cents = selection.cents;
        selection.release_scope_excluded_cents = addKnown(excluded.map(r => r.cents));
        selection.cents = addKnown(rows.filter(r => !r.release_scope_excluded).map(r => r.cents));
        selection.signed_cents = selection.cents;
        selection.release_scope_note = 'Mixed-release invoice: only the non-1003 lines remain in profitability';
      }
    }
    warn('release_1003_scope', 'Profitability excludes 1003 release sales, costs and explicitly attributed expenses. Shared or unlinked portions remain. Cash movement and source books are unchanged.');
  }
  const monthly = [];
  if (settings.from && settings.to && settings.from <= settings.to) {
    let date = settings.from.slice(0, 7) + '-01';
    while (date <= settings.to && monthly.length < 1200) {
      const month = date.slice(0, 7);
      monthly.push({ month, profitability: financialTotals(month), cash: cashTotals(month) });
      const next = new Date(date + 'T00:00:00Z'); next.setUTCMonth(next.getUTCMonth() + 1); date = next.toISOString().slice(0, 10);
    }
  }
  const report = { schemaVersion: 1, settings, status: marginHidden || sourcePeriods.some(p => p.restricted) ? 'restricted' : 'partial',
    profitability: { basis: 'Invoice-date management profitability; bill/service-date overhead; not tax-ready', totals: financialTotals(), rows: pRows, groups: groups(pRows), expenseSelectionRows: profitabilityExpenseRows,
      salesSelectionRows: [...salesSelectionRows.values()] },
    cash: { basis: 'Settled posting-date bank movement; card activity separate; not a reconciled bank balance', totals: cashTotals(), rows: cashRows,
      groups: groups(categoryRows), cardRows, wireGroups, splitGroups, expenseSelectionRows: cashExpenseRows,
      incomeSelectionRows: cashIncomeRows }, monthly, warnings,
    coverage: { source: clone(input.coverage), complete: false, gaps: [...new Set(warnings.map(w => w.code))], periods: sourcePeriods } };
  if (profitability.inbound_history) report.inbound_history = clone(profitability.inbound_history);
  report.revision = revisionOf(report);
  report.generatedAt = input.generatedAt || null;
  return report;
}

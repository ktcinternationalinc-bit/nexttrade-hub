import { loadProfitabilityInput, fetchAllRows } from './profitability-load-server';
import { assembleProfitability } from './profitability-assemble';
import { projectForWindow } from './profitability-window';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { costEvidence } from './profitability-order-costs';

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

export async function loadCashProfitability(db, { from, to, floor }) {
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
  return { ...report, can_see_margin: true, reviewed_costs_only: false, cost_review_available: true, window_floor: floor,
    estimate_cells: estimates.cells,
    sales_cells: sales.cells.map(({ invoice_id, line_id, release, goods_revenue, transport_revenue }) =>
      ({ invoice_id, line_id, release, goods_revenue, transport_revenue })),
    warehouse_note: loaded.whNote, cost_confirmation_rule: 'unreviewed_bills_provisional_recheck_on_validation' };
}

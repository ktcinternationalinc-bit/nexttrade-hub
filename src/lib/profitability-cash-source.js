import { loadProfitabilityInput, fetchAllRows } from './profitability-load-server';
import { assembleProfitability } from './profitability-assemble';
import { projectForWindow } from './profitability-window';
import { US_WAVE_BUSINESS_ID } from './business-of';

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
  // Legacy CNF goods/shipping separation can use a container bill. Calculate sales
  // from the same inputs as the old P&L, independently of the new cost-review gate.
  const sales = assembleProfitability({ ...loaded.input });
  const reviewed = await fetchAllRows(() => confirmedCostDb(db).from('vendor_bills').select('id').order('id'));
  const reviewedIds = new Set(reviewed.map(bill => bill.id));
  const report = projectForWindow(assembleProfitability({ ...loaded.input,
    bills: loaded.input.bills.filter(bill => reviewedIds.has(bill.id)) }), floor);
  const estimates = assembleProfitability({ ...loaded.input, bills: [], billLines: [] });
  return { ...report, can_see_margin: true, reviewed_costs_only: true, window_floor: floor,
    estimate_cells: estimates.cells,
    sales_cells: sales.cells.map(({ invoice_id, line_id, release, goods_revenue, transport_revenue }) =>
      ({ invoice_id, line_id, release, goods_revenue, transport_revenue })),
    warehouse_note: loaded.whNote, cost_confirmation_rule: 'validated_undisputed_usd_only' };
}

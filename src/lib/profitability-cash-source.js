import { loadProfitabilityInput } from './profitability-load-server';
import { assembleProfitability } from './profitability-assemble';
import { projectForWindow } from './profitability-window';
import { US_WAVE_BUSINESS_ID } from './business-of';

// These gates apply only to the new report. Existing profitability keeps its own rules.
export function confirmedCostDb(db) {
  return {
    from(table) {
      const source = db.from(table);
      if (table !== 'vendor_bills' && table !== 'accounting_invoices') return source;
      return {
        select(columns) {
          let query = source.select(columns).eq('currency', 'USD');
          if (table === 'vendor_bills') {
            query = query.eq('validation_status', 'validated').or('disputed.is.null,disputed.eq.false')
              .or('wave_business_id.is.null,wave_business_id.eq.' + US_WAVE_BUSINESS_ID);
          } else {
            query = query.not('record_status', 'in', '(draft,void,cancelled,archived,deleted)')
              .or('approval_status.is.null,approval_status.neq.draft')
              .or('wave_status.is.null,wave_status.neq.DRAFT');
          }
          return query;
        },
      };
    },
  };
}

export async function loadCashProfitability(db, { from, to, floor }) {
  const loaded = await loadProfitabilityInput(confirmedCostDb(db));
  if (loaded.setup_needed) throw new Error('Shipment cost setup is not available. No profitability total was produced.');
  if (loaded.billsNote) throw new Error('Validated shipment bills could not be read. No profitability total was produced.');
  if (loaded.whNote) throw new Error('Warehouse shipment costs could not be verified. No profitability total was produced.');
  // Retain all sale quantities for allocation across invoices; the report engine applies
  // the authorized date range before returning rows. A period must not reuse a whole bill.
  const report = projectForWindow(assembleProfitability({ ...loaded.input }), floor);
  const estimates = assembleProfitability({ ...loaded.input, bills: [], billLines: [] });
  return { ...report, can_see_margin: true, reviewed_costs_only: true, window_floor: floor,
    estimate_cells: estimates.cells,
    warehouse_note: loaded.whNote, cost_confirmation_rule: 'validated_undisputed_usd_only' };
}

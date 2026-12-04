// NextTrade typed line costs (Max 4 Dec 2026) — server side: load for the report, save one line (guarded in SQL).
import { NT_LINE_RATE, NT_LINE_UNITS, ntLineKeyOf } from './nextrade-line-costs';

const error = (message, status = 400) => Object.assign(new Error(message), { status });
// Same rule as the exact-cost read: ONLY "table does not exist" means "not installed = nothing typed".
// Permission, timeout, connection or any other error fails closed (no report).
const notInstalled = e => ['PGRST205', '42P01'].includes(e?.code);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PAGE = 1000, MAX_ROWS = 50000;

// null = the table is not installed yet (the report then costs exactly as before).
export async function loadNtLineCosts(db) {
  const rows = [];
  for (let start = 0; start < MAX_ROWS; start += PAGE) {
    const result = await db.from('nextrade_line_costs')
      .select('id,invoice_id,line_index,line_key,unit,cost_per_unit,created_at,nextrade_sales_invoices(invoice_number,invoice_date)')
      .eq('company_id', 'NEXTRADE_BOOKS').order('id').range(start, start + PAGE - 1);
    if (result.error) { if (notInstalled(result.error)) return null; throw error('Typed NextTrade line costs could not be loaded. Nothing was shown.', 503); }
    (result.data || []).forEach(row => rows.push({ id: row.id, invoice_id: row.invoice_id, line_index: row.line_index, line_key: row.line_key,
      unit: row.unit, cost_per_unit: row.cost_per_unit === null ? null : Number(row.cost_per_unit), created_at: row.created_at,
      invoice_number: row.nextrade_sales_invoices?.invoice_number || null, invoice_date: row.nextrade_sales_invoices?.invoice_date || null }));
    if ((result.data || []).length < PAGE) return rows;
  }
  throw error('Too many typed NextTrade line costs to load safely.', 503);
}

const MESSAGES = {
  NT_LINE_COST_INVALID: 'Check the cost (a plain number, up to 6 decimals) and try again.',
  NT_LINE_COST_NOT_FOUND: 'That NextTrade invoice was not found. Refresh the report and try again.',
  NT_LINE_COST_OUTSIDE: 'That invoice is before 1 June 2026 or outside your permitted dates.',
  NT_LINE_COST_CONFLICT: 'Someone saved a cost on this line since the report loaded. Refresh the report before saving.',
};

// body: { invoice_id, line_index, line_key, unit, cost_per_unit: "12.5" | null, expected_latest: uuid | null, note? }
export async function saveNtLineCost(db, body, actor, floor) {
  const rate = typeof body.cost_per_unit === 'number' ? String(body.cost_per_unit) : body.cost_per_unit;
  if (!UUID.test(actor || '') || !UUID.test(body.invoice_id || '') || !Number.isInteger(body.line_index) || body.line_index < 0 || body.line_index > 999
    || !NT_LINE_UNITS.includes(body.unit) || typeof body.line_key !== 'string' || !ntLineKeyOf(body.line_key)
    || !(rate === null || typeof rate === 'string' && NT_LINE_RATE.test(rate))
    || !(body.expected_latest === null || UUID.test(body.expected_latest || ''))) throw error(MESSAGES.NT_LINE_COST_INVALID);
  const result = await db.rpc('hub_add_nextrade_line_cost', { p: { actor, invoice_id: body.invoice_id, line_index: body.line_index,
    line_key: ntLineKeyOf(body.line_key), unit: body.unit, cost_per_unit: rate, expected_latest: body.expected_latest, floor: floor || null,
    note: typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 500) : null } });
  if (result.error) {
    if (notInstalled(result.error) || /function .* does not exist/i.test(result.error.message || '')) {
      throw error('Typed NextTrade line costs are not switched on yet: sql/nextrade-line-costs.sql has to be run once.', 503);
    }
    const code = /NT_LINE_COST_[A-Z_]+/.exec(result.error.message || '')?.[0];
    if (code && MESSAGES[code]) throw error(MESSAGES[code], code === 'NT_LINE_COST_CONFLICT' ? 409 : 400);
    throw error('The cost could not be saved. Refresh before retrying.', 503);
  }
  if (!result.data?.row) throw error('The saved cost could not be confirmed. Refresh before retrying.', 503);
  return { line_cost: result.data.row };
}

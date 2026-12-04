// NextTrade typed line costs (Max 4 Dec 2026). Pure helpers shared by the report engine, the server and the screen.
// "Things that are unknown, we have to enter here manually" + "if there's a mapping, use the mapping; if not, use the
// last manual". A cost typed on a line is a cost per unit (freight / brokerage lines are 1 each, so per unit = the amount).
// Rules (in order, for a line that has no mapping cost and no exact bill match):
//   1. the newest cost typed on THIS line (a cleared entry means nothing typed here)
//   2. else the last cost typed on another line with the same product/service name and unit, from an invoice dated on
//      or before this one (so typing later never changes an earlier month)
//   3. else nothing (service lines stay at $0 as before; products stay "cost missing")
// Always marked as an estimate, and always says where the number came from.

const list = value => Array.isArray(value) ? value : [];

// Same as SQL public.hub_nt_name_key.
export function ntLineKeyOf(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9&]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// The name a typed cost belongs to: the product code, else the first line of the description.
export function ntLineKey(line) {
  const code = String(line?.product_code || '').trim();
  return ntLineKeyOf(code || String(line?.description || '').split(/\r?\n/)[0]);
}

export const NT_LINE_UNITS = ['lb', 'kg', 't', 'yd', 'lm', 'each'];
export function ntLineUnit(unit) { return unit && NT_LINE_UNITS.includes(unit) ? unit : 'each'; }

const lineId = (invoiceId, index) => invoiceId + ':' + index;
const newer = (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')) || String(b.id).localeCompare(String(a.id));

// rows: { id, invoice_id, line_index, line_key, unit, cost_per_unit, created_at, invoice_number, invoice_date }
export function indexNtLineCosts(rows) {
  const history = new Map();
  list(rows).forEach(row => {
    if (!row?.invoice_id || !Number.isInteger(row.line_index)) return;
    const id = lineId(row.invoice_id, row.line_index);
    if (!history.has(id)) history.set(id, []);
    history.get(id).push(row);
  });
  const latest = new Map();
  history.forEach((entries, id) => latest.set(id, [...entries].sort(newer)[0]));
  const byName = new Map();
  latest.forEach(row => {
    if (row.cost_per_unit === null || row.cost_per_unit === undefined) return;
    const key = row.line_key + '|' + row.unit;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(row);
  });
  return { latest, byName };
}

const rateOf = row => {
  const rate = Number(row?.cost_per_unit);
  return row && row.cost_per_unit !== null && row.cost_per_unit !== undefined && Number.isFinite(rate) && rate >= 0 ? rate : null;
};

// Returns { kind: 'line' | 'last', rate, row, from_invoice, from_date } or null. latest_id = what a save must expect.
export function pickNtLineCost(index, { invoice_id, line_index, key, unit, invoice_date, floor = null }) {
  if (!index || !invoice_id || !key) return null;
  const own = index.latest.get(lineId(invoice_id, line_index));
  if (own && own.line_key === key && own.unit === unit && rateOf(own) !== null) {
    return { kind: 'line', rate: rateOf(own), row: own, from_invoice: null, from_date: null };
  }
  const candidates = list(index.byName.get(key + '|' + unit))
    .filter(row => !(row.invoice_id === invoice_id && row.line_index === line_index))
    .filter(row => row.invoice_date && invoice_date && row.invoice_date <= invoice_date && row.invoice_date >= '2026-06-01')
    .sort((a, b) => String(b.invoice_date).localeCompare(String(a.invoice_date)) || newer(a, b));
  const last = candidates[0];
  if (!last || rateOf(last) === null) return null;
  // Visibility window: a rate typed on an invoice outside the person's dates is used, but its invoice is not named.
  const hidden = !!floor && last.invoice_date < floor;
  return { kind: 'last', rate: rateOf(last), row: last, from_invoice: hidden ? null : last.invoice_number || null,
    from_date: hidden ? null : last.invoice_date, history_hidden: hidden };
}

// What the screen must send as expected_latest for a line (null when nothing was ever typed there).
export function ntLineLatestId(index, invoiceId, lineIndex) {
  return index?.latest.get(lineId(invoiceId, lineIndex))?.id || null;
}

// Same rule as the SQL function for a typed cost: digits, up to 6 decimals; empty = clear.
export const NT_LINE_RATE = /^\d{1,9}(\.\d{1,6})?$/;

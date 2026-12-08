// Max 7 Dec 2026 ("Do the Sales Report too") — the Sales Report's average price per lb / yd leaves out the CNF shipping KTC pays,
// exactly as the Profitability report does since v55.83-AEL. The Sales Report has no shipping costs of its own, so it borrows them
// from the Profitability engine for the same period: per invoice line, the CNF shipping inside the price (the release's shipping
// shared by pounds, the same figure Profitability shows as "Included shipping"). Revenue figures never change; only the averages.
// Server only. SWC-safe: var + string concatenation, no arrow functions.
import { loadProfitabilityInput } from './profitability-load-server';
import { assembleProfitability } from './profitability-assemble';

function cents(x) { return Math.round((Number(x) || 0) * 100); }

// cells = the Profitability engine's cells → { ship: { line_id: dollars of known CNF shipping }, unknown: { line_id: CNF parts with no
// shipping cost yet } }. A line split over several releases has one cell per release: their shares are added up.
export function cnfShippingByLine(cells) {
  var shipC = {}; var unknown = {};
  (cells || []).forEach(function (c) {
    if (!c || !c.line_id || c.cnf_shipping_included !== true) { return; }
    if (c.cnf_shipping_cost === null || c.cnf_shipping_cost === undefined) { unknown[c.line_id] = (unknown[c.line_id] || 0) + 1; return; }
    shipC[c.line_id] = (shipC[c.line_id] || 0) + cents(c.cnf_shipping_cost);
  });
  var ship = {}; Object.keys(shipC).forEach(function (k) { if (shipC[k] !== 0) { ship[k] = shipC[k] / 100; } });
  return { ship: ship, unknown: unknown };
}

export var CNF_LOAD_NOTE = 'The CNF shipping could not be loaded right now, so the averages still include it. Try again later.';

// → { ok: true, ship, unknown } or { ok: false, ship: {}, unknown: {}, note } (the report then keeps the averages as invoiced).
// deps lets a test give its own loader / engine.
export async function loadCnfShippingByLine(db, dateFrom, dateTo, deps) {
  var load = (deps && deps.load) || loadProfitabilityInput; var assemble = (deps && deps.assemble) || assembleProfitability;
  try {
    var ld = await load(db);
    if (!ld || ld.setup_needed || !ld.input) { return { ok: false, ship: {}, unknown: {}, note: CNF_LOAD_NOTE }; }
    var out = assemble(Object.assign({}, ld.input, { date_from: dateFrom || null, date_to: dateTo || null }));
    var m = cnfShippingByLine(out && out.cells);
    return { ok: true, ship: m.ship, unknown: m.unknown };
  } catch (e) {
    return { ok: false, ship: {}, unknown: {}, note: CNF_LOAD_NOTE };
  }
}

// one goods line: the amount the averages use (the sale less its known CNF shipping; not floored at zero, so shipping larger than
// the sale shows up instead of being hidden) and whether its CNF shipping is still unknown.
export function netLine(amount, lineId, cnf) {
  var s = cnf && cnf.ship && lineId && Object.prototype.hasOwnProperty.call(cnf.ship, lineId) ? Number(cnf.ship[lineId]) || 0 : 0;
  return { net: Math.round((Number(amount) || 0) * 100 - s * 100) / 100, ship: s, unknown: !!(cnf && cnf.unknown && lineId && cnf.unknown[lineId]) };
}

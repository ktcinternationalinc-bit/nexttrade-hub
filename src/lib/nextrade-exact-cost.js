// NT exact cost matching — NexTrade orders: EXACT cost matching (Max, 3 Dec 2026).
// A person matches each NexTrade product line to the supplier bill line(s) the goods came from.
// Cost = matched quantity x that bill line's own cost per unit. No averages, no conversion between
// units, never more than the bill line holds and never more than was sold. Unknown is never $0.
// Pure functions only: shared by the report engine, the match screen's server and the tests.
import { billLineUnit, unitKey, relKey } from './profitability';

export const EXACT_TOLERANCE = 0.0005; // quantities are kept to 3 decimals
const list = value => Array.isArray(value) ? value : [];
const num = value => value === null || value === undefined || value === '' || typeof value === 'boolean' ? null
  : Number.isFinite(Number(value)) ? Number(value) : null;
const cents = value => num(value) === null ? null : Math.round(Number(value) * 100);
export const roundQty = value => Math.round(Number(value) * 1000) / 1000;

// A release number tells where the goods left from: 1001- Canada (Cambridge), 1002- Texas (Houston).
export function releaseOrigin(release) {
  const k = relKey(release);
  if (/^1001/.test(k)) return 'CANADA';
  if (/^1002/.test(k)) return 'HOUSTON';
  return null;
}

// Where a supplier bill line's goods were: from the words on the line. Both or neither = unknown.
export function billLineOrigin(description) {
  const t = ' ' + String(description || '').toLowerCase().replace(/[^a-z]+/g, ' ') + ' ';
  const texas = / (texas|tex) /.test(t), canada = / (cambridge|cam) /.test(t);
  return texas && !canada ? 'HOUSTON' : canada && !texas ? 'CANADA' : null;
}

export function billLineCostCents(line) {
  const raw = line && line.cost_amount !== null && line.cost_amount !== undefined && line.cost_amount !== '' ? line.cost_amount : line?.amount;
  return cents(raw);
}

// The supplier bill releases a bill is tied to (empty = not tied to one release).
export function billReleases(bill) {
  return String(bill?.release_number || '').split(/[,;/\s]+/).map(relKey).filter(Boolean);
}

// Can this bill line pay for goods sold on this NexTrade line? Returns null when yes, else the reason in plain words.
export function matchRefusal({ sale, bill, line, leftQty }) {
  if (!line) return 'This bill line no longer exists.';
  if (!bill) return 'This bill can no longer be used (disputed, deleted, or in another company or currency).';
  if (bill.record_status && bill.record_status !== 'active') return 'This bill is not active (voided or deleted).';
  if (bill.disputed === true || bill.review_status === 'disputed') return 'This bill is disputed.';
  if (line.line_kind && line.line_kind !== 'item') return 'Only product lines of a bill can be matched.';
  const qty = num(line.qty), cost = billLineCostCents(line);
  if (!(qty > 0)) return 'This bill line has no quantity.';
  if (!(cost > 0)) return 'This bill line has no cost.';
  const unit = billLineUnit(line);
  if (!unit) return 'This bill line has no unit (LBS / YDS) — fix the bill first.';
  if (unit !== sale.unit) return 'Units differ: the sale is in ' + sale.unit + ', this bill line is in ' + unit + '. Units are never converted.';
  if (sale.currency && bill.currency && sale.currency !== bill.currency) return 'Currencies differ.';
  const rels = billReleases(bill), sameRelease = rels.includes(relKey(sale.release));
  if (rels.length && !sameRelease) return 'This bill belongs to release ' + bill.release_number + ', not to this order.';
  // The warehouse must be PROVEN (Codex 3 Dec): by the bill line's own words, or by the bill being tied to this very release.
  const saleOrigin = releaseOrigin(sale.release), lineOrigin = billLineOrigin(line.description);
  if (!saleOrigin) return 'This order’s release number does not say which warehouse it left (1001 Cambridge / 1002 Texas).';
  if (lineOrigin && saleOrigin !== lineOrigin) return 'Different warehouse: this order left ' + (saleOrigin === 'CANADA' ? 'Cambridge (1001)' : 'Texas (1002)') + ', this bill line is ' + (lineOrigin === 'CANADA' ? 'Cambridge' : 'Texas') + ' goods.';
  if (!lineOrigin && !sameRelease) return 'This bill line does not say Cambridge or Texas, and its bill is not tied to this release — the warehouse cannot be confirmed.';
  if (leftQty !== undefined && leftQty !== null && !(leftQty > EXACT_TOLERANCE)) return 'All of this bill line is already matched.';
  return null;
}

// Split one bill line's cost over its active matches to the cent. The part nobody has matched yet keeps
// its own share, so a fully matched line adds back to exactly its cost (largest remainders get the odd cents).
export function apportionBillLine(costCents, lineQty, matches) {
  const qty = num(lineQty);
  const out = new Map();
  if (!(qty > 0) || !Number.isSafeInteger(costCents)) return out;
  const used = list(matches).reduce((n, m) => n + Number(m.quantity), 0);
  const shares = list(matches).map(m => ({ key: m.id, weight: Number(m.quantity) }))
    .concat([{ key: '\u0000unmatched', weight: Math.max(0, qty - used) }]);
  const total = shares.reduce((n, s) => n + s.weight, 0);
  if (!(total > 0)) return out;
  const parts = shares.map(s => { const exact = costCents * s.weight / total; return { key: s.key, floor: Math.floor(exact), rest: exact - Math.floor(exact) }; });
  let left = costCents - parts.reduce((n, p) => n + p.floor, 0);
  parts.slice().sort((a, b) => b.rest - a.rest || String(a.key).localeCompare(String(b.key))).forEach(p => { if (left > 0) { p.floor++; left--; } });
  parts.forEach(p => { if (p.key !== '\u0000unmatched') out.set(p.key, p.floor); });
  return out;
}

export function lineMatchesKey(invoiceId, position) { return JSON.stringify([invoiceId, Number(position)]); }

export function ktcCostSourceKeys(cells) {
  return new Set(list(cells).flatMap(c => list(c.cost_sources).map(s => s.bill_id + '|' + s.description)));
}

// Index active matches: by NexTrade line and by bill line.
export function indexMatches(matches) {
  const bySale = new Map(), byBillLine = new Map();
  list(matches).filter(m => m && m.state === 'active').forEach(m => {
    const k = lineMatchesKey(m.nextrade_invoice_id, m.line_position);
    if (!bySale.has(k)) bySale.set(k, []);
    bySale.get(k).push(m);
    if (!byBillLine.has(m.bill_line_id)) byBillLine.set(m.bill_line_id, []);
    byBillLine.get(m.bill_line_id).push(m);
  });
  return { bySale, byBillLine };
}

// A bill line that changed what it IS (quantity, unit or wording) since it was matched needs a person to look again.
// A changed amount alone is simply re-read: the cost follows the bill, once (never the old amount).
export function billLineChange(match, line) {
  if (match.bill_line_qty === undefined || match.bill_line_qty === null) return null; // older rows carry no snapshot
  if (Math.abs(Number(match.bill_line_qty) - Number(line.qty)) > EXACT_TOLERANCE || (match.bill_line_unit || null) !== (billLineUnit(line) || null)
    || String(match.bill_line_description || '') !== String(line.description || '')) return 'identity';
  return billLineCostCents(line) !== cents(match.bill_line_cost) ? 'amount' : null;
}

// The cost of one NexTrade product line from its exact matches.
// Returns null when the line has no active match (other costing rules then apply); otherwise
//   full    → { cost_cents, reason: null, allocations, evidence, matched_qty }
//   partial → { partial: true, known_cents, allocations, evidence, matched_qty, remaining_qty } — the caller costs the rest
//             with the line's own estimate if it has a reliable one, else the line stays unknown (never a part cost)
//   problem → { cost_cents: null, reason, ... }
// ktcSources: Set of 'bill_id|description' any KTC order already uses (same release or purchase average) — the shared line needs review, same rule as release-method NexTrade costs.
export function exactLineCost({ invoice, line, sale, index, bills, billLines, reviews, ktcSources }) {
  const mine = index.bySale.get(lineMatchesKey(invoice.id, line.position)) || [];
  if (!mine.length) return null;
  const matched = roundQty(mine.reduce((n, m) => n + Number(m.quantity), 0));
  const fail = reason => ({ cost_cents: null, reason, allocations: [], evidence: null, matched_qty: matched });
  if (mine.some(m => m.invoice_source_hash !== invoice.source_hash)) return fail('This invoice changed in Wave after it was matched — check the matches on Match costs.');
  if (mine.some(m => m.unit !== sale.unit)) return fail('A match was made in a different unit than this line — remove it on Match costs.');
  if (mine.some(m => m.sold_quantity !== undefined && m.sold_quantity !== null && Math.abs(Number(m.sold_quantity) - Number(sale.quantity)) > EXACT_TOLERANCE))
    return fail('The quantity sold on this invoice line changed after it was matched — check the matches on Match costs.');
  const allocations = [], evidenceBills = [], notes = [];
  for (const m of mine) {
    const bl = billLines.get(m.bill_line_id), bill = bl ? bills.get(bl.bill_id) : null;
    const review = bill ? (bill.disputed ? 'disputed' : reviews?.get(bill.id) || 'unreviewed') : null;
    const refusal = matchRefusal({ sale, bill: bill && { ...bill, review_status: review }, line: bl });
    if (refusal) return fail('A matched bill line can no longer be used: ' + refusal + ' Remove or change the match on Match costs.');
    const change = billLineChange(m, bl);
    if (change === 'identity') return fail('Bill ' + (bill.bill_number || '') + ' line changed (quantity, unit or wording) after it was matched — check the match on Match costs.');
    if (change === 'amount') notes.push('Bill ' + (bill.bill_number || '') + ' line amount changed after matching; the current amount is used.');
    if (ktcSources?.has(bill.id + '|' + bl.description)) return fail('Bill ' + (bill.bill_number || '') + ' line is also used by a KTC order — shared KTC/NexTrade supplier line needs review before it can cost this order.');
    const all = index.byBillLine.get(m.bill_line_id) || [];
    const used = all.reduce((n, x) => n + Number(x.quantity), 0);
    if (used > Number(bl.qty) + EXACT_TOLERANCE) return fail('Bill ' + (bill.bill_number || '') + ' line is matched for more than it holds — remove a match on Match costs.');
    const share = apportionBillLine(billLineCostCents(bl), bl.qty, all).get(m.id);
    if (!Number.isSafeInteger(share)) return fail('The matched bill line cost could not be worked out.');
    allocations.push({ id: 'exact:' + m.id, match_id: m.id, bill_id: bill.id, bill_line_id: bl.id, source_date: bill.bill_date || null,
      description: bl.description || null, source_cost_cents: billLineCostCents(bl), source_quantity: Number(bl.qty),
      quantity: Number(m.quantity), unit: m.unit, allocated_cents: share, actual_cents: share, currency: invoice.currency, review_status: review });
    evidenceBills.push({ bill_id: bill.id, bill_line_id: bl.id, bill_number: bill.bill_number || null, vendor: bill.vendor_name || null, date: bill.bill_date || null,
      description: bl.description || null, weight_lb: m.unit === 'lb' ? Number(m.quantity) : null, quantity: Number(m.quantity), unit: m.unit,
      amount_cents: share, review_status: review });
  }
  const sold = Number(sale.quantity);
  if (matched > sold + EXACT_TOLERANCE) return fail(matched + ' ' + sale.unit + ' matched but only ' + sold + ' ' + sale.unit + ' sold — remove a match on Match costs.');
  const known = allocations.reduce((n, a) => n + a.allocated_cents, 0);
  const evidence = { method: 'exact_match', allocation_kind: 'exact_match', estimate: false, source: 'Matched by hand to the supplier bill lines',
    quantity: sold, unit: sale.unit, matched_quantity: matched, rate_per_unit: sold > 0 ? known / 100 / sold : null, allocated_cents: known,
    bills: evidenceBills, allocations, notes };
  if (matched < sold - EXACT_TOLERANCE) return { partial: true, known_cents: known, allocations, evidence, matched_qty: matched, remaining_qty: roundQty(sold - matched) };
  return { cost_cents: known, reason: null, allocations, matched_qty: matched, evidence };
}

// Partly matched line: the matched part at its exact bill cost + the rest at the line's own reliable estimate rate.
// `estimate` is what the normal rules produced for the WHOLE line ({ cost_cents, reason, method, allocations }).
// A release-portion estimate cannot be split safely, so it is not used; no estimate = known subtotal only, total unknown.
export function combinePartial(partial, estimate, sold, unit) {
  const words = partial.matched_qty + ' of ' + sold + ' ' + unit + ' matched exactly (' + (partial.known_cents / 100).toFixed(2) + ')';
  const usable = estimate && !estimate.reason && Number.isSafeInteger(estimate.cost_cents) && estimate.cost_cents >= 0
    && estimate.method !== 'release' && !list(estimate.allocations).length && sold > 0;
  if (!usable) return { cost_cents: null, known_cents: partial.known_cents,
    reason: words + '; the other ' + partial.remaining_qty + ' ' + unit + ' have no cost yet — match the rest on Match costs.' };
  const rest = Math.round(estimate.cost_cents * partial.remaining_qty / sold);
  const total = partial.known_cents + rest;
  return { cost_cents: total, known_cents: partial.known_cents, estimated_cents: rest, reason: null,
    allocations: partial.allocations.concat([{ id: 'exact-remainder-estimate', bill_id: null, bill_line_id: null, quantity: partial.remaining_qty, unit,
      allocated_cents: rest, estimated: true, method: estimate.method }]),
    evidence: { ...partial.evidence, method: 'exact_match_partial', estimate: true, allocated_cents: total, rate_per_unit: total / 100 / sold,
      estimated_cents: rest, estimate_method: estimate.method || null, remaining_quantity: partial.remaining_qty,
      notes: list(partial.evidence.notes).concat([words + '; the other ' + partial.remaining_qty + ' ' + unit + ' use the ' + (estimate.method || 'estimated') + ' rate until matched.']) } };
}

// Status of one NexTrade product line for the match screen.
export function lineMatchStatus(sold, matched) {
  if (!(matched > EXACT_TOLERANCE)) return 'not_matched';
  if (Math.abs(matched - sold) <= EXACT_TOLERANCE) return 'matched';
  return matched > sold ? 'over_matched' : 'part_matched';
}

// Order the bill lines a person sees for one sale line: usable ones only, best first.
//  1 a description already matched for this product code  2 a description linked to the code's product group
//  3 the rest; then bills dated on/before the sale before later ones; then the nearest date.
export function rankCandidates(sale, candidates, { preferred = [], linked = [] } = {}) {
  const pref = new Set(preferred), link = new Set(linked);
  const saleTime = Date.parse(String(sale.invoice_date || '') + 'T00:00:00Z');
  return list(candidates)
    .filter(c => !c.cost_blocked_reason)
    .filter(c => !matchRefusal({ sale, bill: c.bill, line: c.line, leftQty: c.left_qty }))
    .map(c => {
      const t = Date.parse(String(c.bill.bill_date || '') + 'T00:00:00Z');
      const tier = pref.has(c.name_key) ? 0 : link.has(c.name_key) ? 1 : 2;
      const after = Number.isFinite(t) && Number.isFinite(saleTime) && t > saleTime ? 1 : 0;
      const distance = Number.isFinite(t) && Number.isFinite(saleTime) ? Math.abs(saleTime - t) : Infinity;
      return { c, tier, after, distance };
    })
    .sort((a, b) => a.tier - b.tier || a.after - b.after || a.distance - b.distance || String(a.c.line.id).localeCompare(String(b.c.line.id)))
    .map(x => ({ ...x.c, tier: x.tier, dated_after_sale: x.after === 1 }));
}

export { unitKey };

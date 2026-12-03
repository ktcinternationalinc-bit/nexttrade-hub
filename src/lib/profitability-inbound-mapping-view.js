import { inboundPounds, inboundReceiptBasis } from './profitability-inbound-evidence';
import { buildProfitabilityInboundCosts } from './profitability-inbound-costs';

const list = value => Array.isArray(value) ? value : [];
const text = value => value == null ? '' : String(value);
const scaledWeight = value => BigInt(Math.round(value * 1000000));
const number = value => Number(value).toLocaleString('en-US', { maximumFractionDigits: 6 });

// User amounts require whole cents; database decimal amounts round half-up like SQL.
export function mappingAmountCents(value, round = false) {
  if (!['string', 'number'].includes(typeof value)) return null;
  const raw = String(value).trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.replace(/,/g, '').split('.');
  if (!round && fraction.length > 2) return null;
  const cents = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2))
    + (round && Number(fraction[2] || 0) >= 5 ? 1n : 0n);
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) : null;
}

export function receiptChoices(receipts) {
  const counts = new Map();
  for (const receipt of list(receipts)) counts.set(text(receipt.id), (counts.get(text(receipt.id)) || 0) + 1);
  return list(receipts).map(receipt => {
    let basis, reason = '', weight = null;
    try {
      basis = inboundReceiptBasis(receipt);
      if (counts.get(text(receipt.id)) !== 1) throw new Error('Conflicting receipt copies.');
      if (!Number.isSafeInteger(receipt.version_no) || receipt.version_no < 1 || !receipt.content_hash) throw new Error('Receipt version is unavailable.');
      const total = basis.logs.reduce((sum, log) => sum + scaledWeight(log.weight), 0n);
      if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Receipt weight is outside the supported range.');
      weight = Number(total) / 1000000;
    } catch (error) { reason = error.message; }
    const reference = text(receipt.reference_number || receipt.info?.reference_number || receipt.id);
    const date = text(receipt.receipt_date || receipt.info?.receipt_date).slice(0, 10);
    const warehouse = text(receipt.warehouse?.name) || 'Warehouse not supplied';
    return { id: text(receipt.id), reference, date, warehouse, weight_lb: weight,
      pallet_count: list(receipt.logs).length, ready: !reason, reason, receipt,
      label: [reference, date, warehouse, weight === null ? 'Weight unavailable' : number(weight) + ' lb'].filter(Boolean).join(' / ') };
  }).sort((a, b) => b.date.localeCompare(a.date) || a.label.localeCompare(b.label));
}

export function draftForLine(line) {
  return list(line?.mapping?.parts).map(part => ({ receipt_id: part.receipt_id,
    amount: (Number(part.amount_cents) / 100).toFixed(2), covered_weight_lb: text(part.covered_weight_lb), coverage_kind: part.coverage_kind }));
}

export function checkMappingDraft({ line, parts, receipts, source }) {
  const errors = [], payloadParts = [], choices = new Map(receiptChoices(receipts).map(row => [row.id, row]));
  const sourceCents = mappingAmountCents(line?.cost_amount ?? line?.amount, true);
  if (!line?.eligible || !line.id || !line.bill?.id || sourceCents === null) errors.push('This bill line is not eligible for inbound cost allocation.');
  if (!['nextrade-live', 'nextrade-staging'].includes(source)) errors.push('Warehouse source is unavailable.');
  if (!Array.isArray(parts) || parts.length === 0) errors.push('Select at least one receipt.');
  if (list(parts).length > 500) errors.push('Too many receipt allocations.');
  const seen = new Set();
  let assigned = 0n;
  for (const [index, part] of list(parts).entries()) {
    const label = 'Allocation ' + (index + 1), choice = choices.get(part?.receipt_id);
    const amount = mappingAmountCents(part?.amount), pounds = inboundPounds(part?.covered_weight_lb);
    if (!choice?.ready || choice.receipt.source !== source) errors.push(label + ': choose a complete receipt from the current warehouse source.');
    if (seen.has(part?.receipt_id)) errors.push(label + ': this receipt is already selected.');
    seen.add(part?.receipt_id);
    if (amount === null) errors.push(label + ': enter a nonnegative amount with at most two decimal places.');
    if (pounds === null) errors.push(label + ': enter positive scan-in pounds with at most six decimal places.');
    if (!['full_receipt', 'partial_weight'].includes(part?.coverage_kind)) errors.push(label + ': choose full or partial weight coverage.');
    if (choice?.ready && pounds !== null) {
      if (scaledWeight(pounds) > scaledWeight(choice.weight_lb)) errors.push(label + ': covered pounds exceed the original scan-in weight.');
      if (part.coverage_kind === 'full_receipt' && scaledWeight(pounds) !== scaledWeight(choice.weight_lb)) errors.push(label + ': full coverage must equal the original scan-in pounds.');
    }
    if (amount !== null) assigned += BigInt(amount);
    if (choice?.ready && amount !== null && pounds !== null) payloadParts.push({ receipt_id: choice.id,
      receipt_version: choice.receipt.version_no, receipt_hash: choice.receipt.content_hash,
      amount_cents: amount, covered_weight_lb: pounds, coverage_kind: part.coverage_kind });
  }
  if (assigned > BigInt(Number.MAX_SAFE_INTEGER)) errors.push('Allocated total exceeds the supported amount.');
  if (sourceCents !== null && assigned > BigInt(sourceCents)) errors.push('Allocated total exceeds the bill line amount.');
  const result = { ok: false, errors, payloadParts, source_cents: sourceCents,
    allocated_cents: assigned <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(assigned) : null,
    remaining_cents: sourceCents === null || assigned > BigInt(Number.MAX_SAFE_INTEGER) ? null : sourceCents - Number(assigned), preview: null };
  if (errors.length) return result;
  try {
    const proposed = payloadParts.map(part => ({ ...part, id: 'proposal:' + part.receipt_id, source,
      bill_id: line.bill.id, bill_line_id: line.id, component: 'inbound_trucking', currency: 'USD', approved: true,
      bill_status: line.bill.validation_status === 'validated' ? 'validated' : 'unreviewed', bill_hash: 'proposal:' + line.id,
      bill_line_split: { version: 1, split_id: part.receipt_id, source_total_cents: sourceCents, source_hash: 'proposal:' + line.id } }));
    result.preview = buildProfitabilityInboundCosts({ receipts: payloadParts.map(part => choices.get(part.receipt_id).receipt), allocations: proposed });
    if (result.preview.totals.allocated_cents !== Number(assigned)) errors.push('Not all allocated cost could be attributed. Review the receipt evidence.');
    result.ok = errors.length === 0;
  } catch { errors.push('Allocation could not be calculated. Check the source weights and amounts.'); }
  return result;
}

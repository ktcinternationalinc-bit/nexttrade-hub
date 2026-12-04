import { unitKey } from './profitability';

const list = value => Array.isArray(value) ? value : [];
const key = (code, unit) => JSON.stringify([String(code || '').trim(), unitKey(unit) || null]);
const lineKey = (invoice, index) => JSON.stringify([invoice, index]);
const restricted = row => row.payroll === true || row.payroll_restricted === true || row.private === true
  || /^(payroll|salary|salaries|wages)$/i.test(row.category || '');

// Summarize the canonical resolver's amounts; never resolve a new rate or reuse a
// whole supplier bill. Only visible, selected original product lines participate.
export function nextradeCostAvailability(products, invoices, costs, { from, to, floor = null, unavailable = false } = {}) {
  const expected = new Map(), resolved = new Map();
  for (const invoice of list(invoices)) {
    if (invoice.company_id !== 'NEXTRADE_BOOKS' || invoice.source_business_id !== 'ab963999-2347-4d70-9c92-1795c39c6f21'
      || invoice.included !== true || restricted(invoice) || invoice.invoice_date < from || invoice.invoice_date > to
      || floor && invoice.invoice_date < floor) continue;
    list(invoice.line_items).forEach((line, index) => {
      if (line.line_kind !== 'product' || restricted(line)) return;
      const productKey = key(line.product_code, line.unit);
      if (!expected.has(productKey)) expected.set(productKey, []);
      expected.get(productKey).push({ id: lineKey(invoice.id, index), currency: invoice.currency });
    });
  }
  for (const cost of list(costs)) {
    const id = lineKey(cost.invoice_id, cost.line_index);
    if (!resolved.has(id)) resolved.set(id, []);
    resolved.get(id).push(cost);
  }
  return products.map(product => {
    const lines = expected.get(key(product.product_code, product.unit)) || [];
    const summary = { state: 'missing', line_count: lines.length, known_count: 0, estimated_count: 0, confirmed_count: 0,
      provisional_count: 0, missing_count: 0, reasons: [], rates: [], rates_complete: true,
      currency: new Set(lines.map(line => line.currency)).size === 1 ? lines[0].currency : null, cost_cents: null, known_cost_cents: 0 };
    const reasons = new Set(), rates = new Map();
    if (!lines.length) { summary.state = 'not_included'; summary.cost_cents = 0; return { ...product, cost_status: summary }; }
    // NT own groups (Claude): a NextTrade-only group (nt_group_id) is a mapping too.
    const noMapping = !(product.mapping?.group_id || product.mapping?.nt_group_id) || product.mapping_active === false;
    if (noMapping || unavailable) {
      summary.state = noMapping ? 'missing' : 'unavailable'; summary.missing_count = lines.length;
      summary.reasons = [noMapping ? !product.unit ? 'Original product unit is missing or unsupported'
        : (product.mapping?.group_id || product.mapping?.nt_group_id) && product.mapping_active === false ? 'Mapped product group is unavailable'
          : 'An active explicit NextTrade product code and unit mapping is required'
        : 'Cost availability could not be verified. Refresh to retry.'];
      if (unavailable && !noMapping) summary.known_cost_cents = null;
      return { ...product, cost_status: summary };
    }
    for (const line of lines) {
      const matches = resolved.get(line.id) || [], cost = matches.length === 1 ? matches[0] : null;
      if (!cost || cost.currency !== line.currency || key(cost.product_code, cost.unit) !== key(product.product_code, product.unit)
        || cost.eligible !== true || cost.reason || !Number.isSafeInteger(cost.cost_cents) || cost.cost_cents < 0) {
        summary.missing_count++;
        reasons.add(cost?.reason || (matches.length > 1 ? 'Conflicting product cost results require review' : 'Applicable product cost is missing or ineligible'));
        continue;
      }
      summary.known_count++; summary.known_cost_cents += cost.cost_cents;
      const evidence = cost.cost_evidence, bills = list(evidence?.bills), allocations = list(cost.allocations);
      const confirmed = evidence?.estimate === false && !evidence.history_hidden && bills.length > 0
        && bills.every(b => b.review_status === 'validated' && (!floor || b.date >= floor))
        && allocations.length > 0 && allocations.every(a => Number.isSafeInteger(a.allocated_cents) && a.allocated_cents >= 0
          && bills.some(b => b.bill_id === a.bill_id))
        && allocations.reduce((sum, a) => sum + a.allocated_cents, 0) === cost.cost_cents;
      if (evidence?.estimate === true) {
        summary.estimated_count++;
        reasons.add(evidence.method === 'nextrade_group_estimate' ? 'ESTIMATE typed for the NextTrade-only group ' + (evidence.nt_group_name || '') + ' — not a supplier bill'
          : evidence.method === 'typed_effective_cost' ? 'Configured effective product cost is an estimate'
          : 'Configured or average product cost is an estimate, not an actual bill allocation');
      } else if (confirmed) summary.confirmed_count++;
      else {
        summary.provisional_count++;
        reasons.add(bills.some(b => b.review_status === 'disputed') ? 'Supplier bill is disputed; cost remains provisional'
          : 'Supplier allocation is not fully validated or its evidence is restricted; cost remains provisional');
      }
      if (evidence?.history_hidden) reasons.add('Historical source rates are restricted');
      else if (typeof evidence?.rate_per_unit === 'number' && Number.isFinite(evidence.rate_per_unit) && evidence.rate_per_unit >= 0
        && unitKey(evidence.unit) === product.unit) {
        const rate = { rate_per_unit: evidence.rate_per_unit, unit: product.unit, currency: cost.currency };
        rates.set(JSON.stringify(rate), rate);
      }
    }
    summary.state = summary.missing_count ? summary.known_count ? 'partial' : 'missing'
      : summary.provisional_count ? 'provisional' : summary.estimated_count ? 'estimated' : 'available';
    if (!summary.currency || !Number.isSafeInteger(summary.known_cost_cents)) {
      summary.known_cost_cents = null;
      reasons.add('A combined native-currency cost total is unavailable');
    }
    summary.cost_cents = summary.missing_count ? null : summary.known_cost_cents;
    summary.reasons = [...reasons]; summary.rates = [...rates.values()].slice(0, 20); summary.rates_complete = rates.size <= 20;
    return { ...product, cost_status: summary };
  });
}

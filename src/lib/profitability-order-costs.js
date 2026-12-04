const list = value => Array.isArray(value) ? value : [];
const number = value => typeof value === 'number' && Number.isFinite(value);
const cents = value => number(value) ? Math.round(value * 100) : null;
const sum = (rows, field) => rows.reduce((total, row) => total + (number(row[field]) ? row[field] : 0), 0);
const completeSum = (rows, field) => rows.every(row => number(row[field])) ? sum(rows, field) : null;
export const ORDER_METRICS = ['shipment_cost_cents', 'shipment_profit_cents', 'goods_profit_cents', 'transport_profit_cents', 'cnf_shipping_cost_cents', 'estimated_cost_cents', 'unreviewed_bill_cost_cents'];

export function orderCostGroups(rows) {
  const groups = new Map();
  list(rows).filter(row => row.included === true && row.sourceType === 'invoice_line' && row.status !== 'restricted').forEach(row => {
    const key = JSON.stringify([row.invoice_id || row.sourceId, row.release || '', row.currency]);
    if (!groups.has(key)) groups.set(key, { key, ref: row.ref, release: row.release, currency: row.currency, rows: [] });
    groups.get(key).rows.push(row);
  });
  return [...groups.values()].map(group => {
    const goods = group.rows.filter(row => row.category === 'goods_revenue');
    const shipping = group.rows.filter(row => row.category === 'transport_revenue');
    const costRows = group.rows.filter(row => !['goods_revenue', 'transport_revenue'].includes(row.category));
    const goodsCents = goods.length ? completeSum(goods, 'cents') : null;
    const shippingCents = shipping.length ? completeSum(shipping, 'cents') : null;
    const costCents = costRows.length ? completeSum(costRows, 'cents') : null;
    const profitKnown = group.rows.every(row => row.profit_component_known !== false);
    const customer = [...new Set(group.rows.map(row => row.who?.trim()).filter(Boolean))].join(', ') || 'Customer unavailable';
    const supplierRows = costRows.filter(row => row.category === 'base_cost');
    const transportRows = costRows.filter(row => ['trucking_cost', 'freight_cost', 'shipping_other', 'shipping_combined_share'].includes(row.category));
    const shipmentExpenses = costRows.filter(row => row.category !== 'base_cost' && !transportRows.includes(row));
    const supplierCents = supplierRows.length ? completeSum(supplierRows, 'cents') : null;
    const includedTransportCents = completeSum(transportRows.filter(row => row.included_shipping_cost), 'cents');
    const shipmentExpenseCents = costRows.length ? completeSum(shipmentExpenses, 'cents') : null;
    const margin = component => {
      const parts = group.rows.filter(row => row.profit_component === component);
      return parts.length && parts.every(row => row.profit_component_known !== false && number(row.signed_cents)) ? sum(parts, 'signed_cents') : null;
    };
    // Total invoiced for this shipment = goods sales + shipping charged (KTC invoice lines carry no tax).
    const invoiceCents = [goodsCents, shippingCents].every(number) ? goodsCents + shippingCents
      : number(goodsCents) && !shipping.length ? goodsCents : null;
    return { ...group, customer, costRows, goodsCents, shippingCents, invoiceCents, costCents, knownCostCents: sum(costRows, 'cents'),
      supplierCents, includedTransportCents, shipmentExpenseCents,
      grossProductCents: margin('goods') !== null && [goodsCents, supplierCents, includedTransportCents].every(number) ? goodsCents - supplierCents - includedTransportCents : null,
      productProfitCents: margin('goods'), transportProfitCents: margin('transport'),
      profitCents: profitKnown && [goodsCents, shippingCents, costCents].every(number) ? goodsCents + shippingCents - costCents : null };
  });
}

export function orderMetricDetail(order, metric) {
  const costs = list(order.costRows);
  const goods = list(order.rows).filter(row => row.category === 'goods_revenue');
  const shipping = list(order.rows).filter(row => row.category === 'transport_revenue');
  const transport = costs.filter(row => ['trucking_cost', 'freight_cost', 'shipping_other', 'shipping_combined_share'].includes(row.category));
  const includedTransport = transport.filter(row => row.included_shipping_cost);
  const separateTransport = transport.filter(row => !row.included_shipping_cost);
  const component = (label, value, sign = 1) => ({ label, value: number(value) ? value : null, sign });
  if (metric === 'gross') return {
    label: 'Gross product P&L', value: order.grossProductCents,
    components: [component('Goods sales', order.goodsCents), component('Supplier cost', order.supplierCents, -1),
      component('Included CNF transport', order.includedTransportCents, -1)],
    rows: costs.filter(row => row.category === 'base_cost' || includedTransport.includes(row)), revenueRows: goods,
  };
  if (metric === 'expenses') {
    const rows = costs.filter(row => row.category !== 'base_cost' && !transport.includes(row));
    const categories = [...new Set(rows.map(row => row.category))];
    const labels = { commission: 'Commission', inbound_allowance: 'Inbound allowance', brokerage: 'Brokerage', bonded: 'Bonded warehouse' };
    return { label: 'Shipment expenses', value: order.shipmentExpenseCents,
      components: categories.map(category => component(labels[category] || String(category).replace(/_/g, ' '),
        completeSum(rows.filter(row => row.category === category), 'cents'))), rows, revenueRows: [] };
  }
  if (metric === 'transport') return {
    label: 'Transport P&L', value: order.transportProfitCents,
    components: [component('Shipping charged to customer', order.shippingCents),
      component('Separately deducted transport', costs.length ? completeSum(separateTransport, 'cents') : null, -1)],
    rows: separateTransport, revenueRows: shipping,
  };
  if (metric === 'net') return {
    label: 'Net shipment P&L', value: order.profitCents,
    components: [component('Goods sales', order.goodsCents), component('Shipping charged to customer', order.shippingCents),
      component('Total order costs', order.costCents, -1)],
    rows: costs, revenueRows: [...goods, ...shipping],
  };
  return null;
}

// Evidence explains existing allocated amounts. It never recalculates the report total.
export function costEvidence(cell, category, reviews = new Map(), floor = null) {
  if (category === 'base_cost' && cell.cost_correction_applied) return {
    method: 'manual', allocation_kind: 'manual_correction', allocated_cents: cents(cell.base_cost), bills: [],
    source: cell.base_cost == null ? 'Corrected cost rate needed' : 'Entered for this invoice line',
  };
  const product = ['base_cost', 'commission'].includes(category);
  const pool = list(cell.cost_sources);
  const sources = product ? pool : category === 'bonded' ? list(cell.bonded_bills)
    : ['trucking_cost', 'freight_cost'].includes(category) ? list(cell.outbound_bills).filter(b => b.type === (category === 'trucking_cost' ? 'trucking' : 'shipping')) : [];
  const visible = sources.filter(b => !floor || b.bill_date && b.bill_date.slice(0, 10) >= floor);
  const hidden = sources.length !== visible.length || product && cell.cost_sources_hidden > 0;
  const field = category === 'commission' ? 'commission' : 'cost';
  const poolCost = !hidden && pool.length && pool.every(b => number(b[field])) ? pool.reduce((n, b) => n + b[field], 0) : null;
  const poolWeight = !hidden && pool.length ? pool.reduce((n, b) => n + (b.pounds || 0), 0) : null;
  const method = product ? cell.cost_method : category === 'trucking_cost' ? cell.trucking_kind : category === 'freight_cost' ? cell.freight_kind : category;
  const source = product ? cell.cost_note || (method === 'manual' ? cell.cost_level : null) : category === 'trucking_cost' ? cell.trucking_from : category === 'freight_cost' ? cell.freight_from
    : category === 'bonded' ? cell.bonded_from : category === 'shipping_combined_share' ? cell.shipping_combined_from : category === 'shipping_other' ? cell.shipping_other_label : null;
  return { method, source: hidden ? 'Source details restricted by history access' : source,
    supplier_origin: product ? cell.cost_origin || null : null,
    weight_lb: cell.pounds, pool_weight_lb: product ? poolWeight : null,
    pool_cost_cents: product ? cents(poolCost) : null,
    rate_per_lb: product && poolWeight > 0 && number(poolCost) ? poolCost / poolWeight : null,
    allocated_cents: cents(cell[category]), history_hidden: !!hidden,
    allocation_kind: product ? method === 'release' ? 'release_purchase' : 'purchase_average' : 'release_share',
    bills: visible.map(b => ({ bill_id: b.bill_id, bill_number: b.bill_number, vendor: b.vendor, date: b.bill_date,
      description: b.description || b.type, weight_lb: b.pounds ?? null,
      amount_cents: cents(product ? b[field] : b.amount), release_share_cents: cents(b.share),
      review_status: reviews.get(b.bill_id) || 'unreviewed' })) };
}

export function costStatus(row) {
  const evidence = row.cost_evidence;
  const disputed = row.bill_review_status === 'disputed' || evidence?.bills?.some(b => b.review_status === 'disputed');
  if (!number(row.cents)) return disputed ? 'Missing cost - disputed bill' : 'Missing cost';
  if (evidence?.allocation_kind === 'receipt_inbound' && !disputed) {
    const parts = [];
    if (row.confirmed_cents > 0) parts.push('Validated bill');
    if (row.unreviewed_bill_cents > 0) parts.push('Unreviewed bill');
    if (row.estimated_cents > 0) parts.push('Estimated remainder');
    return parts.join(' + ') || 'Receipt bill allocation';
  }
  if (evidence?.allocation_kind === 'manual_correction') return 'Manually corrected estimate';
  if (evidence?.allocation_kind === 'purchase_average' && evidence.bills?.length) return 'Estimated - purchase average';
  if (disputed) return 'Bill amount - disputed';
  if (row.bill_review_status === 'unreviewed' || evidence?.bills?.some(b => b.review_status !== 'validated')) return 'Bill amount - awaiting validation';
  if (evidence?.allocation_kind === 'confirmed_coverage') return row.estimated_cents > 0 ? 'Actual + estimated remainder' : 'Actual - confirmed allocation';
  if (evidence?.bills?.length && evidence.bills.every(b => b.review_status === 'validated') && row.estimated_cents === 0) return 'Actual - validated bill allocation';
  if (evidence?.bills?.length && row.estimated_cents === 0) return 'Bill amount - awaiting validation';
  if (row.status === 'confirmed_allocation') return row.estimated_cents > 0 ? 'Actual + estimated remainder' : 'Actual - confirmed allocation';
  if (row.estimated_cents !== 0 && row.estimated_cents != null || /manual|estimate|assumed|window|purchase/.test(row.costing_basis || '')) return 'Estimated / entered cost';
  if (row.cents === 0) return 'No cost applied';
  return 'Source amount - not confirmed';
}

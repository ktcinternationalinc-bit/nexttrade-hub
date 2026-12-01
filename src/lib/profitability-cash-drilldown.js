const list = value => Array.isArray(value) ? value : [];
const numeric = value => typeof value === 'number' && Number.isFinite(value);
const revenue = row => ['goods_revenue', 'transport_revenue'].includes(row.category);
const CATEGORY_LABELS = {
  goods_revenue: 'Goods sales', transport_revenue: 'Shipping charged', base_cost: 'Product cost',
  commission: 'Commission', inbound_allowance: 'Inbound allowance', brokerage: 'Customs brokerage',
  bonded: 'Bonded warehouse costs', trucking_cost: 'Trucking cost', freight_cost: 'Freight cost',
  shipping_other: 'Other shipping costs', shipping_combined_share: 'Combined shipping allocation',
  nexttrade_sales: 'NextTrade invoice sales',
  nexttrade_product_cost: 'Nextrade product cost',
  professional_fees: 'Professional Fees',
};
export function sourceLabel(value) {
  if (typeof value === 'string' && value.startsWith('income:')) return sourceLabel(value.slice(7));
  return CATEGORY_LABELS[value] || String(value ?? '').replace(/[_-]/g, ' ').replace(/^./, letter => letter.toUpperCase());
}
export const METRIC_COMPONENTS = {
  total_sales_cents: [['goods_revenue_cents', 1], ['transport_revenue_cents', 1], ['nexttrade_sales_cents', 1]],
  shipment_profit_cents: [['goods_revenue_cents', 1], ['transport_revenue_cents', 1], ['nexttrade_sales_cents', 1], ['shipment_cost_cents', -1]],
  nexttrade_order_profit_cents: [['nexttrade_sales_cents', 1], ['nexttrade_product_cost_cents', -1]],
  product_net_revenue_cents: [['goods_revenue_cents', 1], ['cnf_shipping_cost_cents', -1]],
  operating_result_cents: [['shipment_profit_cents', 1], ['operating_expenses_cents', -1], ['nexttrade_expenses_cents', -1]],
  bank_net_cents: [['bank_receipts_cents', 1], ['bank_payments_cents', -1]],
  management_net_cents: [['bank_net_cents', 1], ['nexttrade_receipts_cents', 1], ['nexttrade_payments_cents', -1], ['internal_remittance_eliminated_cents', -1], ['internal_reimbursement_eliminated_cents', 1], ['ktc_expense_excluded_cents', 1], ['income_excluded_cents', -1]],
};

// Row contributions only explain totals supplied by the server; they never replace an unknown total.
export function metricDrilldown(report, view, metric, month = null, grouping = 'category') {
  const section = report?.[view] || {};
  const totals = month ? list(report?.monthly).find(row => row.month === month)?.[view] : section.totals;
  const value = totals?.[metric];
  const known = totals?.[`known_${metric}`];
  const result = { value, known, rows: [], unknown: [], excluded: [], components: [], subtotal: null, matches: false, note: '' };
  if (value === undefined) return { ...result, note: 'This total is not supplied or is restricted.' };
  if (METRIC_COMPONENTS[metric]) {
    const includeKtc = report?.settings?.includeKtc ?? true;
    return { ...result, components: METRIC_COMPONENTS[metric].map(([key, sign]) => ({ key, sign,
      value: metric === 'management_net_cents' && key === 'bank_net_cents' && !includeKtc ? 0 : totals?.[key],
      excluded: metric === 'management_net_cents' && key === 'bank_net_cents' && !includeKtc })),
    note: value == null ? 'Result unavailable while required amounts remain unknown. Known subtotals are not a complete profit.' : '' };
  }
  if (['opening_cash_cents', 'closing_cash_cents'].includes(metric)) return { ...result, note: 'Reconciled balance evidence has not been supplied. Transaction movement is not a bank balance.' };
  const match = row => {
    if (view === 'profitability') {
      if (metric === 'nexttrade_sales_cents') return row.sourceType === 'nexttrade_invoice_line';
      if (metric === 'nexttrade_product_cost_cents') return row.sourceType === 'nexttrade_product_cost';
      if (metric === 'goods_revenue_cents') return row.sourceType === 'invoice_line' && row.category === 'goods_revenue';
      if (metric === 'transport_revenue_cents') return row.sourceType === 'invoice_line' && row.category === 'transport_revenue';
      if (metric === 'cnf_shipping_cost_cents') return row.sourceType === 'invoice_line' && row.included_shipping_cost === true;
      if (metric === 'unreviewed_bill_cost_cents') return ['invoice_line', 'nexttrade_product_cost'].includes(row.sourceType) && ['unreviewed', 'disputed'].includes(row.bill_review_status);
      if (metric === 'goods_profit_cents') return row.sourceType === 'invoice_line' && row.profit_component === 'goods';
      if (metric === 'transport_profit_cents') return row.sourceType === 'invoice_line' && row.profit_component === 'transport';
      if (['shipment_cost_cents', 'estimated_cost_cents'].includes(metric)) return row.sourceType === 'nexttrade_product_cost' || row.sourceType === 'invoice_line' && !revenue(row);
      if (metric === 'operating_expenses_cents') return ['vendor_bill', 'bank_expense', 'rtm_fee_expense'].includes(row.sourceType);
      if (metric === 'nexttrade_expenses_cents') return row.sourceType === 'nexttrade_expense';
    }
    if (metric === 'card_activity_cents') return true;
    if (metric === 'income_excluded_cents') return true;
    if (['ktc_management_expenses_cents', 'ktc_expense_excluded_cents'].includes(metric)) return row.company === 'KTC';
    if (metric === 'bank_receipts_cents') return row.company === 'KTC' && row.signed_cents > 0;
    if (metric === 'bank_payments_cents') return row.company === 'KTC' && row.signed_cents < 0;
    if (metric === 'nexttrade_receipts_cents') return row.sourceType === 'nexttrade_receipt';
    if (metric === 'nexttrade_payments_cents') return row.sourceType === 'nexttrade_expense_payment';
    if (metric === 'internal_remittance_eliminated_cents') return numeric(row.internal_remittance_cents) && row.internal_remittance_cents !== 0;
    if (metric === 'internal_reimbursement_eliminated_cents') return numeric(row.internal_reimbursement_cents) && row.internal_reimbursement_cents !== 0;
    return false;
  };
  const expenseMetric = ['ktc_management_expenses_cents', 'ktc_expense_excluded_cents'].includes(metric);
  const candidates = list(metric === 'income_excluded_cents' ? section.incomeSelectionRows : expenseMetric ? section.expenseSelectionRows : metric === 'card_activity_cents' ? section.cardRows : section.rows)
    .filter(row => (!month || row.month === month) && row.status !== 'restricted' && match(row));
  const settings = report?.settings || {};
  const eliminationEnabled = metric === 'internal_remittance_eliminated_cents'
    ? settings.includeKtc !== false && settings.includeNexttradeSales === true
    : metric === 'internal_reimbursement_eliminated_cents'
      ? settings.includeKtc !== false && settings.includeNexttrade === true : true;
  const included = row => eliminationEnabled && (metric === 'income_excluded_cents' ? row.report_excluded === true && row.source_included === true && row.management_scope_included === true : metric === 'ktc_expense_excluded_cents'
    ? settings.includeKtc !== false && row.report_excluded === true && row.source_included === true && !row.credit_card
    : metric === 'card_activity_cents' ? row.activity_included === true : row.included === true);
  let selected = candidates.filter(included);
  if (view === 'cash' && ['bank_receipts_cents', 'bank_payments_cents'].includes(metric)) {
    const explanations = new Map(list(section.splitGroups).filter(group => group.valid).map(group => [group.id, group.rows]));
    if (grouping === 'category') list(section.wireGroups).filter(group => group.valid).forEach(group => explanations.set(group.id, group.rows));
    selected = selected.flatMap(parent => {
      const children = explanations.get(parent.sourceId);
      return children ? children.map(child => ({ ...parent, ...child, company: parent.company, included: true, presentation_only: true })) : [parent];
    });
  }
  const contribution = row => metric === 'income_excluded_cents' ? row.management_income_cents : expenseMetric ? row.management_expense_cents : metric === 'estimated_cost_cents' ? row.estimated_cents
    : metric === 'internal_remittance_eliminated_cents' ? row.internal_remittance_cents
    : metric === 'internal_reimbursement_eliminated_cents' ? row.internal_reimbursement_cents
    : view === 'profitability' ? (['goods_profit_cents', 'transport_profit_cents'].includes(metric) ? row.signed_cents : row.cents)
    : ['bank_payments_cents', 'nexttrade_payments_cents'].includes(metric) ? -row.signed_cents : row.signed_cents;
  result.rows = selected.map(row => ({ ...row, contribution_cents: contribution(row) }));
  if (['goods_profit_cents', 'transport_profit_cents'].includes(metric)) {
    // A known margin includes only whole invoice-line components, not revenue from a line with unknown costs.
    const identity = row => row.id?.endsWith(':' + row.category)
      ? row.id.slice(0, -row.category.length - 1)
      : JSON.stringify([row.invoice_id || row.sourceId, row.line_id, row.release]);
    const unknownLines = new Set(result.rows.filter(row => row.profit_component_known === false || !numeric(row.contribution_cents)).map(identity));
    result.unknown = result.rows.filter(row => unknownLines.has(identity(row)));
    result.rows = result.rows.filter(row => !unknownLines.has(identity(row)));
  } else {
    result.unknown = result.rows.filter(row => !numeric(row.contribution_cents));
    result.rows = result.rows.filter(row => numeric(row.contribution_cents));
  }
  result.excluded = candidates.filter(row => !included(row)).map(row => eliminationEnabled ? row : { ...row, included: false, reason: 'Internal elimination excluded by report settings' });
  result.subtotal = result.rows.reduce((sum, row) => sum + (numeric(row.contribution_cents) ? row.contribution_cents : 0), 0);
  const target = numeric(value) ? value : known;
  result.matches = numeric(target) && result.subtotal === target && (!numeric(value) || !result.unknown.length);
  if (!result.matches) result.note = 'Source detail is incomplete or does not fully reconcile to the supplied total. The report total has not been replaced.';
  else if (!numeric(value)) result.note = 'These records explain the known subtotal only; the complete total remains unavailable.';
  if (metric === 'nexttrade_sales_cents') result.note = [result.note, report?.settings?.includeNexttradeSales
    ? 'Selected imported invoice lines, excluding tax. Import coverage and related costs are not certified; draft selections remain provisional.'
    : 'NextTrade sales are excluded by the report settings.'].filter(Boolean).join(' ');
  return result;
}

export function categoryTarget(row, permissions = {}, linkedExpenses = []) {
  if (!row || row.status === 'restricted' || row.currency !== 'USD' || row.pending || row.inactive_bill || ['pending', 'duplicate', 'conflict'].includes(row.status)) return null;
  if (row.split_category || ['bank_split_remainder', 'wire_remainder', 'wire_fee', 'wire_refund_explanation'].includes(row.sourceType)) return null;
  if (row.linked_nexttrade_bill) {
    const linked = linkedExpenses.filter(source => source.company === 'NextTrade' && source.bill_id === row.bill_id
      && source.currency === row.currency && source.sourceType === 'nexttrade_expense' && source.status !== 'restricted');
    if (linked.length !== 1) return null;
    const [source] = linked;
    if (source.ktc_mapped_category === null && source.nextrade_category && !source.split_category) {
      return permissions.nexttrade ? { kind: 'nexttrade_mapping', id: source.nextrade_category, current: null,
        label: source.nextrade_category_label || source.nextrade_category } : null;
    }
    return categoryTarget(source, permissions);
  }
  if (row.company === 'KTC' && Object.hasOwn(row, 'bank_split_category')) {
    return permissions.bank && row.sourceId && row.bank_id && !row.transfer_group_id
      ? { kind: 'bank_split', id: row.sourceId, bankId: row.bank_id, current: row.bank_split_category } : null;
  }
  if (row.company === 'NextTrade') {
    return permissions.nexttrade && row.source_transaction_id ? { kind: 'nexttrade', id: row.source_transaction_id, current: row.nextrade_category || null } : null;
  }
  if (['vendor_bill', 'wire_allocation'].includes(row.sourceType)) {
    return permissions.bill && row.bill_id && Object.hasOwn(row, 'bill_category') ? { kind: 'bill', id: row.bill_id, current: row.bill_category } : null;
  }
  if (['bank_transaction', 'bank_expense'].includes(row.sourceType)) {
    return permissions.bank && row.sourceId && !row.transfer_group_id && !row.has_bank_splits ? { kind: 'bank', id: row.sourceId, current: row.classification || null } : null;
  }
  return null;
}

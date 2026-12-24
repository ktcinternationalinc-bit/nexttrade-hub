// Server-side projection for the staff invoice history. Never return raw snapshots,
// internal identifiers, user profiles or unrecognised fields to a browser.
const fields = {
  invoice_number: 'Invoice number', release_number: 'Release', accounting_customer_id: 'Bill to',
  po_so_number: 'PO / SO number', basis: 'Price basis', embedded_transport: 'Shipping inside the price',
  invoice_date: 'Invoice date', due_date: 'Due date', status: 'Stage', approval_status: 'Approval',
  record_status: 'Record status', payment_status: 'Payment status', currency: 'Currency',
  total_amount: 'Invoice total', amount_paid: 'Amount paid', balance_due: 'Balance due',
  notes: 'Notes', terms: 'Terms', shipping_terms: 'Shipping terms', shipping_cost_estimate: 'Our shipping cost',
  customer_does_trucking: 'Customer arranges trucking', customer_does_freight: 'Customer arranges freight',
  markup_override_note: 'Shipping exception', amount: 'Cost', note: 'Cost note',
  trucking_paid_by: 'Trucking paid by', freight_paid_by: 'Freight paid by',
  trucking_cost_estimate: 'Trucking estimate', freight_cost_estimate: 'Freight estimate',
  settled_at: 'Settled at', settled_amount: 'Settlement', settled_note: 'Settlement note'
};
const itemFields = {
  description: 'Description', sku: 'SKU', product_ref: 'Product reference',
  quantity: 'Quantity', unit_price: 'Unit price', line_total: 'Line total', sort_order: 'Position'
};
const actions = {
  preload_invoice_created: 'Draft created', preload_invoice_save: 'Draft saved',
  preload_invoice_confirm: 'Invoice confirmed', invoice_insert: 'Invoice created',
  invoice_update: 'Invoice updated', invoice_delete: 'Invoice deleted',
  invoice_item_insert: 'Line added', invoice_item_update: 'Line changed', invoice_item_delete: 'Line removed',
  invoice_terms_insert: 'Shipping terms added', invoice_terms_update: 'Shipping terms changed',
  invoice_terms_delete: 'Shipping terms removed', invoice_cost_insert: 'Shipping cost added',
  invoice_cost_update: 'Shipping cost changed', invoice_cost_delete: 'Shipping cost removed'
};
const amounts = new Set(['total_amount','amount_paid','balance_due','shipping_cost_estimate','unit_price',
  'line_total','amount','trucking_cost_estimate','freight_cost_estimate','settled_amount','embedded_transport']);
const usd = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD' });
function format(key, value, customers) {
  if (value == null || value === '' || typeof value === 'object') return null;
  if (key === 'accounting_customer_id') return customers.get(value) || 'Customer #' + String(value).slice(-8);
  if (key === 'shipping_terms') {
    if (value === 'CNF_INCLUDED') return 'CNF included';
    if (value === 'CNF_SEPARATE') return 'CNF separate charge';
  }
  if (amounts.has(key) && Number.isFinite(Number(value))) return usd.format(Number(value));
  if (key === 'quantity' && Number.isFinite(Number(value))) return Number(value);
  if (key === 'sort_order' && Number.isInteger(Number(value))) return Number(value) + 1;
  if (key.endsWith('status')) return String(value).replaceAll('_',' ');
  return value;
}

export function invoiceHistoryEntry(row, customers = new Map(), showValues = false) {
  const detail = row.details || {};
  const before = detail.before || {}, after = detail.after || {};
  const changes = [];
  function compare(names, oldValues, newValues, prefix = '') {
    for (const [key, label] of Object.entries(names)) {
      const a = format(key,oldValues?.[key],customers);
      const b = format(key,newValues?.[key],customers);
      if (a !== b) changes.push(showValues ? { field: prefix + label, before: a, after: b }
        : { field: prefix + label, restricted: true });
    }
  }
  const isLine = row.action.startsWith('invoice_item_');
  let action = actions[row.action] || 'Invoice changed';
  if (isLine) {
    const line = detail.line ?? after.sort_order ?? before.sort_order;
    const prefix = Number.isInteger(line) ? 'Line ' + (line + 1) + ' · ' : '';
    compare(itemFields,before,after,prefix);
  } else if (row.action.startsWith('preload_invoice_')) {
    compare({status: 'Stage'},before,after);
    compare(fields,before.header,after.header);
    const n = Math.max(before.items?.length || 0, after.items?.length || 0);
    for (let i=0; i<n; i++) compare(itemFields,before.items?.[i],after.items?.[i],'Line ' + (i+1) + ' · ');
  } else {
    const part = after.part || before.part || detail.part;
    const partName = ['trucking','freight','other','bond'].includes(part) ? part[0].toUpperCase()+part.slice(1)+' · ' : '';
    compare(fields,before,after,partName);
    if (after.approval_status === 'approved' && before.approval_status !== 'approved') action = 'Invoice approved';
    if (before.approval_status === 'approved' && after.approval_status === 'internal_review') action = 'Invoice reopened';
  }
  const actor = row.actor_name || (row.actor_id ? 'Staff #' + row.actor_id.slice(-8) : 'No user recorded');
  return { at:row.at, actor, action, changes, reason:showValues && typeof detail.reason === 'string' ? detail.reason : null };
}

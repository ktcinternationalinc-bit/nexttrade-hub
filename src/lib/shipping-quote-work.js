import { SHIPPING_QUOTE_TASK } from './work-feed-tasks';

const quoteFields = [
  ['freight', 'Best Rate Received'],
  ['trucking', 'Trucker Quote'],
];

export function shippingQuoteWorkItems(rows, source, warehouseUrl) {
  return rows.flatMap(row => {
    const release = row.release_number?.trim();
    if (!release || !row.order_id || !row.is_open || row.is_closed ||
        ['closed', 'cancelled'].includes(row.status) || (!row.load_date && !row.shipped_date && !row.is_shipped) ||
        row.flags?.includes('test_order_not_used')) return [];

    const missing = quoteFields.filter(([field]) =>
      row[field + '_kind'] !== 'own_transport' &&
      !/^n\/?a$/i.test(String(row[field + '_estimate_raw'] ?? '').trim()) &&
      !(Number(row[field + '_estimate']) > 0)
    ).map(([, label]) => label);
    if (!missing.length) return [];

    const title = 'Release ' + release;
    const detail = [row.load_date && 'Loading ' + row.load_date,
      row.shipped_date ? 'Shipped ' + row.shipped_date : row.is_shipped && 'Shipped'].filter(Boolean).join(' · ');
    const fieldNames = missing.join(' and ');
    return [{
      key: SHIPPING_QUOTE_TASK + ':' + source + ':' + row.order_id,
      title,
      issue: title + ' is missing ' + fieldNames + '.',
      detail,
      chip: detail,
      steps: ['Open the release in Warehouse and go to Shipping In Process.', 'Enter ' + fieldNames + ' and save the release.'],
      target: { kind: 'warehouse_quote', href: new URL('/admin/orders/edit-order/' + encodeURIComponent(row.order_id), warehouseUrl).href },
    }];
  });
}

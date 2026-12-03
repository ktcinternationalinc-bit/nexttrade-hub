const obj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = value => value == null ? '' : String(value);
const numeric = value => value === null || value === undefined || value === '' ? null : Number(value);
const id = value => typeof value === 'string' && value.length > 0 && value.length <= 120 && value === value.trim() && !/[\u0000-\u001f]/.test(value);
const invalid = message => Object.assign(new Error(message), { status: 409 });

// Kept identical to hub_pnl_inbound_bill_snapshot; validation alone is not a price change.
export function inboundBillSnapshot(bill, line) {
  const snapshot = { bill_id: string(bill.id), line_id: string(line.id) };
  for (const field of ['bill_date', 'wave_business_id', 'vendor_name', 'bill_number', 'bill_type', 'shipment_direction', 'release_number', 'record_status', 'currency']) snapshot[field] = string(bill[field]);
  snapshot.disputed = bill.disputed === true;
  for (const field of ['line_kind', 'description', 'unit']) snapshot[field] = string(line[field]);
  for (const field of ['qty', 'amount', 'cost_amount']) snapshot[field] = numeric(line[field]);
  return snapshot;
}

export function inboundPounds(value) {
  if (!['string', 'number'].includes(typeof value)) return null;
  const text = String(value).trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,6})?$/.test(text)) return null;
  const n = Number(text.replace(/,/g, ''));
  return n > 0 && Number.isSafeInteger(Math.round(n * 1000000)) ? n : null;
}

// Outbound links change attribution, not the receipt's reviewed inbound cost basis.
export function inboundReceiptBasis(receipt) {
  if (!obj(receipt) || typeof receipt.source !== 'string' || !['string', 'number'].includes(typeof receipt.id)
    || !id(receipt.source) || !id(string(receipt.id)) || receipt.state !== 'present'
    || receipt.read_complete !== true || ![false, 0, '0'].includes(receipt.is_draf) || !Array.isArray(receipt.logs) || !receipt.logs.length) {
    throw invalid('Receipt is incomplete, removed or draft.');
  }
  if (receipt.log_count !== undefined && receipt.log_count !== null && Number(receipt.log_count) !== receipt.logs.length) throw invalid('Receipt pallet count changed.');
  const seen = new Set();
  const logs = receipt.logs.map(log => {
    const key = string(log?.id), pounds = inboundPounds(log?.weight);
    if (!obj(log) || !['string', 'number'].includes(typeof log.id) || !id(key) || seen.has(key) || pounds === null) throw invalid('Receipt has missing, duplicate or invalid scan-in weights.');
    seen.add(key);
    return { id: key, weight: pounds };
  }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { source: receipt.source, receipt_id: string(receipt.id), warehouse_id: string(receipt.warehouse?.id),
    warehouse_name: string(receipt.warehouse?.name), is_draf: false, logs };
}

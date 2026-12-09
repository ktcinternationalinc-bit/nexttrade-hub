import { loadInboundMappingEvidence, inboundMappingError } from './profitability-inbound-mappings-server';
import { resolveInboundOrderEvidence } from './profitability-inbound-order-server';
import { receiptsFeedConfig } from './weight-check-feed-server';

// Both reports share this server-only release gate. It stays off until the
// installed schema, complete feed and integrated acceptance checks pass.
export async function loadInboundReportContext(db, { warehouseRows = [], warehouseSource, floor = null, env = process.env }) {
  if (env.PNL_INBOUND_RECEIPT_COSTS !== 'yes') return null;
  const feed = receiptsFeedConfig(env);
  if (feed.error || !['nextrade-live', 'nextrade-staging'].includes(feed.source)
    || warehouseSource !== feed.source) throw inboundMappingError('Receipt and order sources do not agree. No mixed-source report was produced.', 503);
  // Receipt costing uses only the caller's authorized bill-history window.
  const evidence = await loadInboundMappingEvidence(db, { source: feed.source, floor });
  const reads = [];
  for (let offset = 0; offset < 20000; offset += 250) {
    const result = await db.from('pnl_inbound_order_reads').select('*').eq('source', feed.source)
      .order('id', { ascending: false }).range(offset, offset + 249);
    if (result.error || !Array.isArray(result.data)) throw inboundMappingError('Order cost evidence could not be read. No partial report was produced.', 503);
    reads.push(...result.data);
    if (result.data.length < 250) break;
    if (offset + 250 === 20000) throw inboundMappingError('Order cost evidence exceeds the safe read limit.', 413);
  }
  const ids = [...new Set(warehouseRows.filter(row => row.source === feed.source && row.section === 'main'
    && !row.superseded && row.in_latest_feed !== false).map(row => String(row.order_id)))];
  if (ids.some(id => !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))) throw inboundMappingError('Warehouse order identity could not be verified.', 503);
  const proofs = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    proofs.push(...resolveInboundOrderEvidence({ reads, receiptVersions: evidence.receiptVersions,
      source: feed.source, orderIds: ids.slice(offset, offset + 100) }));
  }
  return { source: feed.source, warehouseRows, proofs, calculated: evidence.calculated, bills: evidence.bills };
}

// D5 (Max 9 Dec: "I would use the actual cost, but if there's some data missing, you always default to the 2 cents") — the reports
// never break on the receipt-cost read. A load with no receipt cost keeps the 2¢/lb default by itself (the projection leaves those
// lines alone); if the read itself fails, EVERY line keeps the 2¢ default and the note says why. Nothing is written.
export async function loadInboundReportContextSafe(db, opts) {
  const env = (opts && opts.env) || process.env;
  if (env.PNL_INBOUND_RECEIPT_COSTS !== 'yes') return { context: null, note: null, switch_on: false };
  try {
    return { context: await loadInboundReportContext(db, opts), note: null, switch_on: true };
  } catch (e) {
    return { context: null, switch_on: true,
      note: 'Inbound trucking: the actual receipt costs could not be read (' + ((e && e.message) || 'unknown error') + '), so every sale uses the 2¢ / lb default this time.' };
  }
}

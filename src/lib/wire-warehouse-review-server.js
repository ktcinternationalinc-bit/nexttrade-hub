import { isServiceOnlyBill } from './bill-extract';
import { receiptsFeedConfig } from './weight-check-feed-server';
import { assemble, billAllowed, chunksByLength, inVendorScope, lastRun, loadVendorScope, MAX_IN_CHARS, sha } from './weight-check-server';
import { passingWireComparison, wireBillApprovals, wireBillComparisons, wireBillFailing, wireBillResult, wireComparisonVersion } from './wire-warehouse-review';

function reviewKey(pkg, billId) {
  return 'wire-second-review:' + pkg.id + ':' + billId;
}

function isWireServiceBill(bill) {
  return isServiceOnlyBill(bill) || ['trucking', 'shipping', 'bonded_brokerage'].includes((bill || {}).bill_type);
}

export async function warehouseWireReview(db, wire, userId, floor) {
  const { pkg, hash, ctx } = wire;
  const bills = [...new Map(ctx.lines.map(line => [line.bill_id, line])).values()];
  const goods = bills.filter(line => !isWireServiceBill(line.bill));
  const [scope, runs] = goods.length ? await Promise.all([loadVendorScope(db), lastRun(db)]) : [null, null];
  const source = receiptsFeedConfig(process.env).source || 'nextrade-staging';
  const eligible = goods.filter(line => billAllowed(line.bill, floor) && inVendorScope(scope, line.bill.vendor_name));
  const checked = eligible.length ? await assemble(db, eligible.map(line => line.bill_id), floor, { source, lookups: (runs.lastGood && runs.lastGood.lookups) || {} }) : { items: [] };

  const reviewed = new Set();
  for (const keys of chunksByLength(bills.map(line => reviewKey(pkg, line.bill_id)), MAX_IN_CHARS)) {
    let query = db.from('wc_decisions').select('item_key, comparison_fp').eq('actor', userId).eq('kind', 'validate_match').in('item_key', keys);
    if (pkg.signoff1_at) query = query.gte('at', pkg.signoff1_at);
    const result = await query;
    if (result.error) throw new Error(result.error.message);
    for (const row of result.data || []) reviewed.add(row.item_key + ':' + row.comparison_fp);
  }

  // v55.83 wire one-list (Max 8 Dec): a service bill has no comparison, but a person may already have answered its
  // "no warehouse receipt" item in Warehouse Check (e.g. "operational fees don't show in warehouse inventory"). Shown, never counted.
  const serviceNotes = {};
  const serviceKeys = bills.filter(line => isWireServiceBill(line.bill) && billAllowed(line.bill, floor)).map(line => 'b:' + line.bill_id + '|unlinked');
  for (const keys of chunksByLength(serviceKeys, MAX_IN_CHARS)) {
    const notes = await db.from('wc_decisions').select('item_key, kind, actor, at, reason').in('item_key', keys).in('kind', ['accept_discrepancy', 'resolve']);
    if (notes.error) break; // information only: the list still opens without it
    for (const row of notes.data || []) {
      const billId = String(row.item_key).slice(2).split('|')[0];
      if (!serviceNotes[billId] || String(serviceNotes[billId].at || '') < String(row.at || '')) serviceNotes[billId] = row;
    }
  }

  return bills.map(function (line) {
    const bill = line.bill || {};
    const service = isWireServiceBill(bill);
    const visible = billAllowed(line.bill, floor);
    const rows = service ? [] : wireBillComparisons(checked.items, line.bill_id);
    const version = wireComparisonVersion(rows);
    const key = reviewKey(pkg, line.bill_id);
    const comparison = sha({ wire: hash, first_signer: pkg.signoff1_by, first_signed_at: pkg.signoff1_at,
      source: service ? null : source, bill: line.bill_id, version, service });
    let reason = null;
    if (!visible) reason = 'A bill is outside your Warehouse Check access.';
    else if (!service) {
      if (!inVendorScope(scope, bill.vendor_name)) reason = 'This vendor must be included in Warehouse Check settings.';
      else if (!passingWireComparison(rows)) reason = 'Confirm the receipt and resolve any lines that are not passing in Warehouse Check.';
      else if (!rows.some(row => (row.bill_lines || []).some(item => item.bill_id === line.bill_id))) reason = 'Add the bill’s product lines so Warehouse Check can compare them.';
    }
    const blocked = !visible || (!service && !inVendorScope(scope, bill.vendor_name));
    const approvals = visible && !service ? wireBillApprovals(rows) : [];
    const note = visible && service ? serviceNotes[line.bill_id] : null;
    const result = wireBillResult({ blocked, service: service && visible, reason, approvals });
    return { bill_id: line.bill_id, bill_number: visible ? bill.bill_number : null, vendor: visible ? bill.vendor_name : null, reason, result,
      wire_amount: visible ? line.amount : null, lines: rows.length, approvals,
      failing: visible && !service ? wireBillFailing(rows) : [],
      service_note: note ? { kind: note.kind, actor: note.actor || null, at: note.at || null, reason: note.reason || '' } : null,
      service: service && visible, document: service && !reason ? bill.attachment_path || null : null, amount: service && !reason ? line.amount : null,
      confirmed: !reason && reviewed.has(key + ':' + comparison), key, comparison, version };
  });
}

export async function saveWarehouseWireReview(db, wire, userId, review) {
  const snapshot = { wire_id: wire.pkg.id, wire_fingerprint: wire.hash, bill_id: review.bill_id, comparisons: review.version, service: review.service };
  // Repeated requests for the same person and evidence share one append-only record.
  const hex = sha([review.key, userId, review.comparison]);
  const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-');
  const result = await db.from('wc_decisions').insert({ id, item_key: review.key, kind: 'validate_match',
    actor: userId, bill_ids: [review.bill_id], reason: review.service ? 'Confirmed a service bill with no warehouse quantities for the second wire signature.' : 'Confirmed in Warehouse Check for the second wire signature.',
    comparison_fp: review.comparison, evidence_hash: sha(snapshot), snapshot, outcome: review.service ? 'service_only' : 'matched' });
  if (result.error && result.error.code === '23505') return false;
  if (result.error) throw new Error(result.error.message);
  return true;
}

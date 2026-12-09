const list = value => Array.isArray(value) ? value : [];
const cents = value => typeof value === 'number' && Number.isFinite(value) && Number.isSafeInteger(Math.round(value * 100)) ? Math.round(value * 100) : null;
const releaseKey = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const identity = cell => JSON.stringify([cell.invoice_id, cell.line_id, cell.release]);
const tuple = link => JSON.stringify([String(link.receipt_id), String(link.scan_in_id ?? link.log_id)]);
const sameSet = (left, right) => left.length === right.length && new Set(left).size === left.length
  && new Set(right).size === right.length && left.every(value => right.includes(value));

function distribute(amount, cells) {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Invalid receipt cost cents.');
  const rows = cells.map(cell => ({ id: identity(cell), weight: BigInt(Math.round(cell.pounds * 1000000)) }));
  const total = rows.reduce((sum, row) => sum + row.weight, 0n);
  if (total <= 0n) throw new Error('Missing invoice presentation weight.');
  let used = 0;
  rows.forEach(row => {
    const numerator = BigInt(amount) * row.weight;
    row.cents = Number(numerator / total); row.remainder = numerator % total; used += row.cents;
  });
  rows.sort((a, b) => a.remainder === b.remainder ? a.id.localeCompare(b.id) : a.remainder > b.remainder ? -1 : 1);
  for (let index = 0; index < amount - used; index++) rows[index].cents++;
  return new Map(rows.map(row => [row.id, row.cents]));
}

function recalculate(cell) {
  const values = [cell.product_net_revenue, cell.base_cost, cell.commission, cell.inbound_allowance, cell.brokerage, cell.bonded].map(cents);
  cell.goods_profit = values.some(value => value === null) ? null : (values[0] - values.slice(1).reduce((sum, value) => sum + value, 0)) / 100;
  // D1 (Max 9 Dec) — the same one rule as the engine: the whole line counts only when every cost on it has a figure
  const lineKnown = cell.goods_profit !== null && cell.goods_profit !== undefined && cell.transport_profit !== null && cell.transport_profit !== undefined;
  cell.goods_profit_counted = lineKnown ? cell.goods_profit : 0;
  cell.transport_profit_counted = lineKnown ? cell.transport_profit : 0;
  cell.profit = (cents(cell.goods_profit_counted) + cents(cell.transport_profit_counted)) / 100;
  cell.uncounted_revenue = lineKnown ? 0 : ((cents(cell.goods_revenue) || 0) + (cents(cell.transport_revenue) || 0)) / 100;
  cell.uncounted_lines = cell.goods_profit === null || cell.transport_profit === null ? 1 : 0;
}

// Cost is calculated from original scan-in pounds only. Invoice pounds merely
// distribute that fixed order total across its displayed product lines, before
// period/exclusion filtering. They never change receipt denominators or costs.
export function projectInboundOrderCosts({ cells = [], warehouseRows = [], source, proofs = [], calculated, bills = [] }) {
  const output = cells.map(cell => ({ ...cell, flags: [...list(cell.flags)], cost_evidence: { ...cell.cost_evidence },
    cost_review: { ...cell.cost_review }, rtm_cost_coverage: { ...cell.rtm_cost_coverage } }));
  const byRelease = new Map(), results = [], billMap = new Map(bills.map(bill => [bill.id, bill]));
  for (const cell of output) {
    if (!cell.release) continue;
    if (!byRelease.has(cell.release)) byRelease.set(cell.release, []);
    byRelease.get(cell.release).push(cell);
  }
  for (const [release, peers] of byRelease) {
    const flags = [];
    const rows = warehouseRows.filter(row => row.source === source && releaseKey(row.release_number) === release
      && !row.superseded && row.in_latest_feed !== false);
    const row = rows.length === 1 && rows[0].section === 'main' && rows[0].conflict === false ? rows[0] : null;
    const matchedProofs = row ? proofs.filter(proof => proof.source === source && String(proof.order_id) === String(row.order_id)) : [];
    const proof = matchedProofs.length === 1 ? matchedProofs[0] : null;
    const costs = row ? list(calculated?.orders).filter(order => order.source === source && String(order.order_id) === String(row.order_id)) : [];
    const cost = costs.length === 1 ? costs[0] : null;
    if (!row) flags.push('warehouse_order_identity_unresolved');
    if (!proof?.usable_for_costing || !proof.order || proof.order.section !== 'main') flags.push('complete_order_evidence_required');
    if (proof?.order && (releaseKey(proof.order.release_number) !== release
      || !['shipped', 'post_loading_documentation', 'end_stage', 'closed'].includes(String(row?.status || '').toLowerCase())
      || String(row?.status || '').toLowerCase() !== String(proof.order.status || '').toLowerCase()
      || row?.shipped_date && String(row.shipped_date).slice(0, 10) !== String(proof.order.shipped_date).slice(0, 10))) flags.push('warehouse_order_changed');
    if (!cost || !sameSet(list(proof?.order?.links).map(tuple), list(cost?.shares).map(tuple))) flags.push('order_pallet_population_differs');
    if (cost && (!Number.isSafeInteger(cost.inbound_allowance_cents) || cost.inbound_allowance_cents < 0)) flags.push('order_inbound_cost_unknown');
    if (new Set(peers.map(identity)).size !== peers.length || peers.some(cell => !cell.invoice_id || !cell.line_id
      || cell.keep_unit === true || !(cell.pounds > 0) || !Number.isSafeInteger(Math.round(cell.pounds * 1000000)))) flags.push('product_presentation_allocation_unresolved');
    const applicableShares = list(cost?.shares).filter(share => !share.exempt);
    if (!applicableShares.some(share => list(share.bills).length)) flags.push('no_reviewed_receipt_cost_mapping');
    const result = { source, order_id: row?.order_id || null, release, applied: false, flags,
      checked_at: proof?.checked_at || null, source_generated_at: proof?.generated_at || null };
    results.push(result);
    if (flags.length) {
      peers.forEach(cell => { cell.inbound_receipt_review = result; });
      continue;
    }
    const groupedBills = new Map();
    for (const share of applicableShares) for (const part of list(share.bills)) {
      const key = JSON.stringify([part.allocation_key, part.bill_id, part.bill_line_id, part.bill_status]);
      if (!groupedBills.has(key)) groupedBills.set(key, { ...part, allocated_cents: 0 });
      groupedBills.get(key).allocated_cents += part.allocated_cents;
    }
    const billParts = [...groupedBills.values()];
    const estimate = applicableShares.reduce((sum, share) => sum + share.remaining_estimate_cents, 0);
    if (!Number.isSafeInteger(estimate) || estimate < 0 || billParts.some(part => !Number.isSafeInteger(part.allocated_cents)
      || part.allocated_cents < 0 || !['validated', 'unreviewed'].includes(part.bill_status) || !billMap.has(part.bill_id))
      || estimate + billParts.reduce((sum, part) => sum + part.allocated_cents, 0) !== cost.inbound_allowance_cents) {
      flags.push('order_cost_conservation_unverified'); peers.forEach(cell => { cell.inbound_receipt_review = result; }); continue;
    }
    const estimateShares = distribute(estimate, peers);
    const portions = billParts.map(part => ({ part, split: distribute(part.allocated_cents, peers) }));
    const presentationPounds = peers.reduce((sum, cell) => sum + cell.pounds, 0);
    for (const cell of peers) {
      const id = identity(cell), before = cents(cell.inbound_allowance);
      const allocations = portions.map(({ part, split }) => ({ id: 'receipt-inbound:' + part.allocation_key + ':' + id,
        bill_id: part.bill_id, bill_line_id: part.bill_line_id, receipt_id: part.receipt_id,
        actual_cents: split.get(id), allocated_cents: split.get(id), review_status: part.bill_status,
        allocation_ids: part.allocation_ids, receipt_hash: part.receipt_hash, bill_hash: part.bill_hash }));
      const confirmed = allocations.filter(part => part.review_status === 'validated').reduce((sum, part) => sum + part.actual_cents, 0);
      const unreviewed = allocations.filter(part => part.review_status === 'unreviewed').reduce((sum, part) => sum + part.actual_cents, 0);
      const estimated = estimateShares.get(id), amount = confirmed + unreviewed + estimated;
      cell.inbound_allowance = amount / 100;
      cell.inbound_receipt_cost = { applied: true, amount_cents: amount, confirmed_cents: confirmed, unreviewed_cents: unreviewed,
        estimated_cents: estimated, estimate_comparison_cents: before, estimate_comparison_kind: 'reconstructed_current_rules',
        order_id: row.order_id, source, read_id: proof.read_id, generated_at: proof.generated_at,
        original_scan_in_weight_lb: cost.source_scanned_weight_lb, order_cost_cents: cost.inbound_allowance_cents,
        invoice_presentation_weight_lb: cell.pounds, presentation_total_weight_lb: presentationPounds,
        allocation_basis: 'fixed_order_cost_prorated_to_invoice_lines', allocations };
      cell.cost_evidence.inbound_allowance = { method: 'receipt_inbound', allocation_kind: 'receipt_inbound',
        source: 'Original warehouse scan-in weights; reviewed bill-line allocations', allocated_cents: amount,
        confirmed_cents: confirmed, unreviewed_cents: unreviewed, estimated_cents: estimated,
        order_cost_cents: cost.inbound_allowance_cents,
        order_id: row.order_id, source_generated_at: proof.generated_at, original_scan_in_weight_lb: cost.source_scanned_weight_lb,
        invoice_presentation_weight_lb: cell.pounds, presentation_total_weight_lb: presentationPounds,
        allocation_basis: 'fixed_order_cost_prorated_to_invoice_lines', allocations,
        bills: [...new Set(allocations.map(part => part.bill_id))].map(billId => {
          const bill = billMap.get(billId);
          return { bill_id: billId, bill_number: bill.bill_number, vendor: bill.vendor_name, date: bill.bill_date,
            review_status: bill.validation_status === 'validated' ? 'validated' : 'unreviewed',
            amount_cents: allocations.filter(part => part.bill_id === billId).reduce((sum, part) => sum + part.actual_cents, 0) };
        }) };
      cell.cost_review.inbound_allowance = { bill_ids: [...new Set(allocations.map(part => part.bill_id))],
        status: unreviewed > 0 ? 'unreviewed' : 'validated', estimate_before_bill: before === null ? null : before / 100 };
      cell.rtm_cost_coverage.inbound_allowance = allocations.map(part => ({ id: part.id, bill_id: part.bill_id,
        currency: 'USD', represented_cents: part.actual_cents }));
      if (estimated > 0 || unreviewed > 0) cell.complete = false;
      recalculate(cell);
    }
    result.applied = true;
    result.amount_cents = cost.inbound_allowance_cents;
    result.confirmed_cents = peers.reduce((sum, cell) => sum + cell.inbound_receipt_cost.confirmed_cents, 0);
    result.unreviewed_cents = peers.reduce((sum, cell) => sum + cell.inbound_receipt_cost.unreviewed_cents, 0);
    result.estimated_cents = estimate;
    peers.forEach(cell => { cell.inbound_receipt_review = result; });
  }
  // Inventory is not a sold-order expense. Reserve only the billed portion of
  // positively unassigned pallets in the same complete, current receipt proof.
  const provenReceipts = new Set(results.filter(result => result.applied).flatMap(result => {
    const proof = proofs.find(item => item.source === source && String(item.order_id) === String(result.order_id));
    return list(proof?.order?.links).map(link => String(link.receipt_id));
  }));
  const stock = new Map();
  for (const receipt of list(calculated?.receipts)) {
    if (receipt.source !== source || !provenReceipts.has(String(receipt.receipt_id)) || !receipt.read_complete || !receipt.weight_complete) continue;
    for (const share of list(receipt.shares)) {
      if (share.disposition !== 'inventory' || share.exempt) continue;
      for (const part of list(share.bills)) {
        if (!billMap.has(part.bill_id) || !['validated', 'unreviewed'].includes(part.bill_status)
          || !Number.isSafeInteger(part.allocated_cents) || part.allocated_cents < 0) continue;
        const id = JSON.stringify(['inbound-stock', source, receipt.receipt_id, part.allocation_key]);
        if (!stock.has(id)) stock.set(id, { id, bill_id: part.bill_id, bill_line_id: part.bill_line_id,
          source, receipt_id: receipt.receipt_id, receipt_hash: part.receipt_hash, currency: 'USD',
          remaining_cents: 0, source_cost_cents: part.source_amount_cents, scan_ids: [],
          status: 'receipt_inventory_snapshot', component: 'inbound_trucking', review_status: part.bill_status });
        const row = stock.get(id);
        row.remaining_cents += part.allocated_cents;
        row.scan_ids.push(share.log_id);
      }
    }
  }
  return { cells: output, orders: results, stock_sources: [...stock.values()] };
}

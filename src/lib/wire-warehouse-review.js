// A card confirmation must match the comparisons that were visible to the signer.
export function wireBillComparisons(rows, billId) {
  return (rows || []).filter(function (row) {
    return (row.bill_ids || []).includes(billId) && row.kind !== 'warehouse_only' && row.outcome !== 'warehouse_only';
  });
}

export function wireComparisonVersion(rows) {
  return rows.map(function (row) { return row.item_key + ':' + (row.comparison_fp || ''); }).sort();
}

export function passingWireComparison(rows) {
  return rows.length > 0 && rows.every(function (row) {
    // v55.83-AEY (Max 8 Dec, bill 14756): a line whose difference was accepted (or whose issue was resolved) on the CURRENT
    // figures passes, the same as the Warehouse Check screen reads it as PASS — REVIEWED (Max 25 Nov). If the figures change after
    // the decision, decisionState turns it into needs_revalidation and it blocks again.
    var reviewed = row.state === 'accepted' || row.state === 'resolved' || row.state === 'validated';
    return ((row.outcome === 'matched' || row.outcome === 'equal') || (reviewed && row.outcome !== 'warehouse_unavailable' && row.outcome !== 'limited_access' && row.outcome !== 'mapping_conflict')) && row.comparison_fp && row.last_verified_at &&
      !row.preview && !row.provisional && !row.needs_link &&
      !['issue_open', 'needs_revalidation', 'reopened'].includes(row.state);
  });
}

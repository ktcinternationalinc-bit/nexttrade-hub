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
    return (row.outcome === 'matched' || row.outcome === 'equal') && row.comparison_fp && row.last_verified_at &&
      !row.preview && !row.provisional && !row.needs_link &&
      !['issue_open', 'needs_revalidation', 'reopened'].includes(row.state);
  });
}

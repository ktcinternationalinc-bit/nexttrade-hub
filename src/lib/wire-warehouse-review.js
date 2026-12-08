// A card confirmation must match the comparisons that were visible to the signer.
export function wireBillComparisons(rows, billId) {
  return (rows || []).filter(function (row) {
    return (row.bill_ids || []).includes(billId) && row.kind !== 'warehouse_only' && row.outcome !== 'warehouse_only';
  });
}

export function wireComparisonVersion(rows) {
  return rows.map(function (row) { return row.item_key + ':' + (row.comparison_fp || ''); }).sort();
}

var MATCHED = { matched: 1, equal: 1 };
var NOT_COMPARED = { warehouse_unavailable: 1, limited_access: 1, mapping_conflict: 1 };
var REVIEWED_STATES = { accepted: 1, resolved: 1, validated: 1 };

// One comparison line passes for the second signature (the rule of passingWireComparison, line by line).
export function passingWireRow(row) {
  // v55.83-AEY (Max 8 Dec, bill 14756): a line whose difference was accepted (or whose issue was resolved) on the CURRENT
  // figures passes, the same as the Warehouse Check screen reads it as PASS — REVIEWED (Max 25 Nov). If the figures change after
  // the decision, decisionState turns it into needs_revalidation and it blocks again.
  var reviewed = !!REVIEWED_STATES[row.state];
  return !!((MATCHED[row.outcome] || (reviewed && !NOT_COMPARED[row.outcome])) && row.comparison_fp && row.last_verified_at &&
    !row.preview && !row.provisional && !row.needs_link &&
    !['issue_open', 'needs_revalidation', 'reopened'].includes(row.state));
}

export function passingWireComparison(rows) {
  return rows.length > 0 && rows.every(passingWireRow);
}

function rowLabel(row) {
  var line = row.bill_line || (row.bill_lines || [])[0] || {};
  return row.product_label || line.description || (row.kind === 'bill' ? 'The bill as a whole' : 'A product line');
}
function rowFigures(row) {
  var f = row.figures || null;
  if (!f || (f.billed == null && f.received == null)) return null;
  return { billed: f.billed == null ? null : f.billed, received: f.received == null ? null : f.received, unit: f.unit || '', diff: f.diff == null ? null : f.diff, pct: f.pct == null ? null : f.pct };
}

// v55.83 wire one-list (Max 8 Dec): "know the difference between the ones that originally passed and the ones that were reviewed
// and passed". A passing line that did NOT match by itself was passed by a person: who, when, why, and the figures as they stood.
export function wireBillApprovals(rows) {
  return (rows || []).filter(function (row) { return passingWireRow(row) && !MATCHED[row.outcome] && row.decision; }).map(function (row) {
    var d = row.decision;
    return { item_key: row.item_key, label: rowLabel(row), kind: d.kind, actor: d.actor || null, at: d.at || null, reason: d.reason || '',
      outcome: row.outcome, outcome_words: row.outcome_words || row.outcome, figures: rowFigures(row) };
  });
}

// The lines that keep a bill from passing, in plain words, for the signer's list.
export function wireBillFailing(rows) {
  return (rows || []).filter(function (row) { return !passingWireRow(row); }).map(function (row) {
    return { item_key: row.item_key, label: rowLabel(row), outcome: row.outcome, words: row.state_words && row.state !== 'unreviewed' ? row.state_words : (row.outcome_words || row.outcome),
      figures: rowFigures(row) };
  });
}

// One result per bill on the signer's list: PASS (matched by itself), REVIEWED (passes because a person decided a difference),
// FAIL (a line still needs a decision, or the comparison is missing), SERVICE (no warehouse quantities), BLOCKED (outside access or scope).
export function wireBillResult(bill) {
  var b = bill || {};
  if (b.blocked) return 'blocked';
  if (b.service) return 'service';
  if (b.reason) return 'fail';
  return (b.approvals || []).length ? 'reviewed' : 'pass';
}

// The counter under the list: "4 of 5 confirmed — 1 left: bill 14756 needs your approval".
export function wireChecklistCounter(bills) {
  var list = bills || [];
  var done = list.filter(function (b) { return b.confirmed; }).length;
  var left = list.filter(function (b) { return !b.confirmed; });
  var head = done + ' of ' + list.length + ' confirmed';
  if (!left.length) return { done: done, total: list.length, all: list.length > 0, text: head + ' — you can sign now.' };
  return { done: done, total: list.length, all: false, text: head + ' — ' + left.length + ' left: ' + left.map(function (b) {
    var name = 'bill ' + (b.bill_number || '(outside your access)');
    var r = b.result || wireBillResult(b);
    return r === 'fail' ? name + ' needs your approval' : r === 'blocked' ? name + ' — ' + (b.reason || 'cannot be checked by you') : r === 'service' ? name + ' (service) to view and confirm' : name + ' to confirm';
  }).join(' · ') };
}

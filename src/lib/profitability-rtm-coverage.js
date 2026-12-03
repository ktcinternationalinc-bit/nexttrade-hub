const list = value => Array.isArray(value) ? value : [];
const cents = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value))
  ? null : Math.round(Number(value) * 100);
const cellKey = cell => JSON.stringify([cell.invoice_id, cell.line_id, cell.release]);

function split(total, weights, keys) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  const raw = weights.map(w => total * w / sum), result = raw.map(Math.floor);
  const ranked = raw.map((n, i) => ({ i, rest: n - result[i] }))
    .sort((a, b) => b.rest - a.rest || keys[a.i].localeCompare(keys[b.i]));
  let left = total - result.reduce((a, b) => a + b, 0);
  for (const { i } of ranked) { if (!left) break; result[i]++; left--; }
  return result;
}

// Only bills actually selected by the cost assembler qualify. A reference to a
// release, an estimated rate, or a comparison-only bond bill is not coverage.
export function attachRtmServiceCoverage(cells, bills, floor = null) {
  const billById = new Map(), billVersions = new Map(), conflictingBills = new Set();
  for (const bill of list(bills)) {
    if (!bill.id) continue;
    const signature = JSON.stringify([bill.record_status, bill.disputed === true, bill.currency || 'USD',
      bill.bill_date, cents(bill.total_amount), bill.bill_type, bill.release_number, bill.shipment_direction]);
    if (billVersions.has(bill.id) && billVersions.get(bill.id) !== signature) conflictingBills.add(bill.id);
    billVersions.set(bill.id, signature);
    if (bill.record_status === 'active' && !bill.disputed && (!bill.currency || bill.currency === 'USD')
      && (!floor || bill.bill_date && bill.bill_date >= floor)) billById.set(bill.id, bill);
  }
  conflictingBills.forEach(id => billById.delete(id));
  const unique = new Map(), conflicts = new Set(), groups = new Map();
  const output = list(cells).map(c => ({ ...c, rtm_cost_coverage: { ...c.rtm_cost_coverage } }));
  for (const cell of output) {
    const key = cellKey(cell);
    if (unique.has(key)) {
      if (JSON.stringify(unique.get(key)) !== JSON.stringify(cell)) conflicts.add(key);
    } else unique.set(key, cell);
  }
  for (const [key, cell] of unique) {
    if (conflicts.has(key) || !cell.invoice_id || !cell.line_id || !cell.release) continue;
    for (const component of ['trucking_cost', 'freight_cost', 'bonded']) {
      const kind = component === 'bonded' ? /^bill /.test(cell.bonded_from || '') : cell[component === 'trucking_cost' ? 'trucking_kind' : 'freight_kind'] === 'bill';
      const amount = cents(cell[component]);
      if (!kind || amount === null || amount < 0) continue;
      const source = component === 'bonded' ? cell.bonded_bills
        : list(cell.outbound_bills).filter(b => b.type === (component === 'trucking_cost' ? 'trucking' : 'shipping'));
      // Do not redistribute a hidden bill's share to the visible bills.
      if (!list(source).length || source.some(b => !billById.has(b.bill_id))) continue;
      const parts = new Map(); let invalid = false;
      for (const bill of source) {
        const share = cents(bill.share ?? bill.amount), max = cents(billById.get(bill.bill_id).total_amount);
        if (share === null || share < 0 || max === null || share > max) { invalid = true; break; }
        if (parts.has(bill.bill_id) && parts.get(bill.bill_id) !== share) { invalid = true; break; }
        parts.set(bill.bill_id, share);
      }
      if (invalid) continue;
      const signature = JSON.stringify([...parts].sort(([a], [b]) => a.localeCompare(b)));
      const groupKey = JSON.stringify([cell.release, component]);
      if (!groups.has(groupKey)) groups.set(groupKey, { component, signature, parts, rows: [], invalid: false });
      const group = groups.get(groupKey);
      if (group.signature !== signature) group.invalid = true;
      group.rows.push({ cell, key, amount });
    }
  }
  for (const group of groups.values()) {
    if (group.invalid) continue;
    const sources = [...group.parts].sort(([a], [b]) => a.localeCompare(b));
    const total = group.rows.reduce((n, row) => n + row.amount, 0);
    const available = sources.reduce((n, [, amount]) => n + amount, 0);
    // The assembler may round each line by a cent. Never assert more coverage
    // than either the bill share or the cost actually represented in those rows.
    const used = Math.min(total, available);
    const budgets = split(used, sources.map(([, amount]) => amount), sources.map(([id]) => id));
    const rows = group.rows.sort((a, b) => a.key.localeCompare(b.key));
    const rowAmounts = split(used, rows.map(r => r.amount), rows.map(r => r.key));
    rows.forEach((row, i) => {
      const portions = split(rowAmounts[i], budgets, sources.map(([id]) => id));
      row.cell.rtm_cost_coverage[group.component] = sources.flatMap(([billId], j) => {
        budgets[j] -= portions[j];
        return portions[j] ? [{ id: JSON.stringify(['service-cost', row.key, group.component, billId]),
          bill_id: billId, currency: 'USD', represented_cents: portions[j] }] : [];
      });
    });
  }
  return output;
}

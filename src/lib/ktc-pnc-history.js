// KTC only. Read-only reconciliation for the overlapping PNC statement imports.
// Preserve the original linked invoices and reviewed statement categories. Do not
// remove a second purchase just because two amounts coincide on the same day.
export function pncStatementCopies(rows, maskOf, company) {
  const hidden = new Set(), slots = new Map(), direct = [];
  for (const row of rows) {
    if ((company && row.wave_business_id !== company) || row.pending || row.review_status === 'duplicate') continue;
    const csv = row.bank_source === '[CSV] PNC';
    if (!csv && row.bank_source !== 'PNC') continue;
    const mask = String(maskOf(row.account_id) || '');
    if (!['4248','5952','9704'].includes(mask)) continue;
    const d = row.posted_date || row.date;
    const cents = Math.round(Number(row.amount_abs) * 100);
    if (!d || !Number.isSafeInteger(cents) || cents <= 0 || !['in','out'].includes(row.direction)) continue;
    // These three overlapping CSV batches all use the day before the bank posting.
    // Stay within the verified window. No inference for future statements.
    const start = { '4248':'2026-08-14','5952':'2025-06-03','9704':'2026-06-01' }[mask];
    const last = { '4248':'2026-11-18','5952':'2026-11-02','9704':'2026-11-30' }[mask];
    const date = csv ? d : new Date(Date.parse(d)-86400000).toISOString().slice(0,10);
    if (date < start || date > last) continue;
    const key = [mask,date,cents,row.direction,row.iso_currency || 'USD'].join('/');
    if (csv) slots.set(key,(slots.get(key)||0)+1);
    else if (!row.linked_type && !row.matched_invoice_id && !row.transfer_group_id &&
             !row.category_verified && row.review_status !== 'reviewed' && !row.parts) direct.push([key,row]);
  }
  for (const [key,row] of direct) {
    const left = slots.get(key) || 0;
    if (!left) continue;
    slots.set(key,left-1); hidden.add(row);
  }
  return hidden;
}

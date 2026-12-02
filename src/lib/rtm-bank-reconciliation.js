export function bankSnapshot(bank) {
  return { date: bank.posted_date || bank.date, amount: Number(bank.amount_abs), currency: (bank.iso_currency || 'USD').toUpperCase(), account_id: bank.account_id, name: bank.name };
}

export function moneyCents(value) {
  if (value === '' || value === null || value === undefined || !/^\d+(\.\d{1,2})?$/.test(String(value))) return null;
  const n = Math.round(Number(value) * 100);
  return Number.isSafeInteger(n) ? n : null;
}

export function allocationSummary(allocations, payments, bankAmount, fee) {
  const byId = new Map(payments.map(p => [p.id, p]));
  const seen = new Set();
  let total = 0;
  for (const row of allocations) {
    if (row.payment_id && seen.has(row.payment_id)) return { error: 'The same recorded payment is selected twice.' };
    if (row.payment_id) seen.add(row.payment_id);
    const amount = moneyCents(row.payment_id ? byId.get(row.payment_id)?.amount : row.amount);
    if (!amount || (!row.payment_id && (!row.bill_id || !row.funding_id))) return { error: 'Select a bill, its funding transfer and a positive amount for every allocation.' };
    total += amount;
  }
  const feeCents = moneyCents(fee), bank = moneyCents(bankAmount);
  if (feeCents === null || bank === null) return { error: 'Enter a valid bank fee with at most two decimals.' };
  return { total, fee: feeCents, difference: bank - total - feeCents, balanced: allocations.length > 0 && bank === total + feeCents };
}

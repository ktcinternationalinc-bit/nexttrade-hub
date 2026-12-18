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
    if (!amount || (!row.payment_id && !row.bill_id)) return { error: 'Select a bill and enter a positive amount for each portion.' };
    total += amount;
    if (!Number.isSafeInteger(total)) return { error: 'The total is too large.' };
  }
  const feeCents = moneyCents(fee), bank = moneyCents(bankAmount);
  if (feeCents === null || bank === null) return { error: 'Enter a valid bank fee with at most two decimals.' };
  return { total, fee: feeCents, difference: bank - total - feeCents, balanced: allocations.length > 0 && bank === total + feeCents };
}

// Aggregate the actual payment rows by source, including partial payments.
// The route returns these dates and amounts to owners only.
export function fundingReview(portions, fundsById, paidDate) {
  const groups = new Map();
  for (const {payment,created_payment} of portions) {
    if (!payment) continue;
    const source = fundsById.get(payment.bank_transaction_id);
    const date = source?.posted_date || source?.date || null;
    let kind = 'existing';
    if (payment.method === 'rtm' && !payment.bank_transaction_id && !payment.party_opening_id) kind = 'pending';
    else if (created_payment && date) {
      const age = (Date.parse(paidDate) - Date.parse(date)) / 86400000;
      if (age >= 0 && age <= 7) kind = paidDate.slice(0,4) === date.slice(0,4) ? 'week' : 'boundary';
      else if (age > 7 && paidDate.slice(0,4) === date.slice(0,4)) kind = 'earlier';
    }
    const key = kind + '/' + (source?.id || '');
    const group = groups.get(key) || { date, kind, cents:0 };
    group.cents += moneyCents(payment.amount);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a,b) => (b.date || '').localeCompare(a.date || ''))
    .map(({date,kind,cents}) => ({date,kind,amount:cents / 100}));
}

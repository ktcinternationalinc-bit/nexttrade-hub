import { pncStatementCopies } from './ktc-pnc-history';

// A card payment and its reversal are movements between accounts. A purchase
// refund instead keeps the same KTC category as the original purchase.
export function ktcAmexLineLabel(row, mask, ktcId, label) {
  if (!ktcId || row.wave_business_id !== ktcId || row.bank_source !== 'American Express' ||
      !['2035', '4007'].includes(String(mask))) return row.category;
  const name = String(row.name || '').trim();
  if (row.transfer_group_id || row.classification === 'transfer' ||
      (row.direction === 'in' && /^(?:(?:MOBILE|CUSTOMER SERVICE|ONLINE|AUTOPAY|AUTOMATIC) )?PAYMENT[ ,\-]+THANK YOU\b/i.test(name)) ||
      (row.direction === 'out' && /^RETURNED (?:AUTOPAY|CHECK\/DECLI)/i.test(name))) return 'Transfer';
  const key = row.classification;
  if (!key) return null;
  return label || key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

// Display only. The caller has already restricted the rows to the viewer's
// permitted accounts. Do this before applying a user-selected account filter.
// Return row identities, leaving the bank feed and duplicate audit untouched.
export function ktcAmexDisplayCopies(rows, maskOf, ktcId, privateAdditional = false) {
  const hidden = ktcId ? pncStatementCopies(rows, maskOf, ktcId) : new Set();
  const remaining = new Map();
  const pending = [];
  if (!ktcId) return hidden;
  for (const row of rows) {
    if (row.wave_business_id !== ktcId || row.bank_source !== 'American Express') continue;
    const mask = String(maskOf(row.account_id) || '');
    if (privateAdditional && String(row.amex_display_owner ?? row.raw?.account_owner ?? '').endsWith('2035')) {
      hidden.add(row);
      continue;
    }
    if (mask !== '4007' && mask !== '2035') continue;
    if (row.review_status === 'duplicate') {
      if (mask === '4007') hidden.add(row);
      continue;
    }
    // Read only. A posted charge cannot consume a pending authorization.
    if (row.pending && (row.transfer_group_id || row.matched_invoice_id || row.linked_id || row.classification)) continue;
    const owner = row.amex_display_owner ?? row.raw?.account_owner;
    if (typeof owner !== 'string' || !owner.endsWith('2035')) continue;
    const cents = Math.round(Number(row.amount_abs) * 100);
    if (!Number.isSafeInteger(cents) || cents <= 0 || !row.date || !row.name || !row.iso_currency ||
        (row.direction !== 'in' && row.direction !== 'out')) continue;
    const key = JSON.stringify([owner, !!row.pending, row.date, row.authorized_date || null, row.posted_date || null,
      cents, row.direction, row.iso_currency, row.name]);
    if (mask === '2035') remaining.set(key, (remaining.get(key) || 0) + 1);
    else pending.push([row, key]);
  }
  for (const [row, key] of pending) {
    const count = remaining.get(key);
    if (!count) continue;
    remaining.set(key, count - 1);
    hidden.add(row);
  }
  return hidden;
}

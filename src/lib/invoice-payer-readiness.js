import { PAYER_FIELDS } from './invoice-who-pays';

// A missing migration is the only graceful fallback. A failed read must never
// disable validation or make outstanding work appear resolved.
export async function invoicePayersReady(db) {
  var check = await db.from('pl_invoice_terms').select(PAYER_FIELDS).limit(1);
  if (check.error) {
    if (check.error.code === '42703' || check.error.code === 'PGRST204') return false;
    throw new Error('Could not check shipping estimates. Please retry.');
  }
  return Array.isArray(check.data);
}

// Display only. A generic payment sync_status can outlive a decision to keep
// its parent invoice in the Hub. Never rewrite the journal or the sync queue.
import { isPaymentVoid } from './payment-matching';
import { isHubPreload } from './wave-sync-eligibility';

export function paymentSyncDisplay(payment, invoice) {
  if (isPaymentVoid(payment)) return 'Voided';
  if (payment.wave_payment_id || payment.sync_status === 'synced' || payment.sync_status === 'manual_done') return 'Synced to Wave';
  if (isHubPreload(invoice)) return 'Hub only';
  if (!invoice) return 'Invoice unavailable';
  if (payment.sync_status === 'pending_wave_sync') return 'Pending Wave sync';
  if (payment.sync_status === 'syncing') return 'Syncing to Wave';
  return payment.sync_status ? String(payment.sync_status).replace(/_/g, ' ') : 'No sync status';
}

export function paymentSyncSummary(payments, invoice) {
  const labels = new Set();
  for (const payment of payments) {
    if (!isPaymentVoid(payment)) labels.add(paymentSyncDisplay(payment, invoice));
  }
  return Array.from(labels).join(' · ') || '—';
}

// One deposit can be split across Hub-only and Wave invoices. Resolve each
// payment against its own invoice, including customer credits without a match.
export function depositSyncRows(payments, matchedIds, invoiceById) {
  const rows = new Map();
  const ids = [...new Set(matchedIds.filter(Boolean))];
  for (const id of ids) rows.set(id, []);
  for (const payment of payments) {
    if (isPaymentVoid(payment)) continue;
    const id = payment.accounting_invoice_id || (ids.length === 1 ? ids[0] : null);
    if (!rows.has(id)) rows.set(id, []);
    rows.get(id).push(payment);
  }
  return Array.from(rows, ([id, items]) => {
    const invoice = invoiceById.get(id);
    const label = items.length ? paymentSyncSummary(items, invoice)
      : isHubPreload(invoice) ? 'Hub only · no payment row' : 'No payment row';
    return { id, invoice, label };
  });
}

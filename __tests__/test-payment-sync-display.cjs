// Offline regression coverage for immutable payment rows with stale queue flags.
require('sucrase/register');
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { transform } = require('sucrase');
const { paymentSyncDisplay, paymentSyncSummary, depositSyncRows } = require('../src/lib/payment-sync-display');
const { customerBalances } = require('../src/lib/customer-balances');
const { paymentEligible } = require('../src/lib/wave-sync-eligibility');

const hub = { id: 'h', source: 'hub_preload' };
const wave = { id: 'w', source: 'wave_import', wave_invoice_id: 'inv' };
const byId = new Map([[hub.id, hub], [wave.id, wave]]);
const h = Object.freeze({ accounting_invoice_id: hub.id, source: 'plaid_match', sync_status: 'pending_wave_sync' });
const w = Object.freeze({ ...h, accounting_invoice_id: wave.id });

test('preload is excluded from pending even with a stale sync status or cached Wave ID', () => {
  assert.equal(paymentEligible(h, hub).eligible, false);
  for (const sync_status of ['pending_wave_sync', undefined, 'sync_failed', 'failed', 'manual_wave_action_required']) {
    assert.equal(paymentSyncDisplay({ ...h, wave_invoice_id: 'stale', sync_status }, hub), 'Hub only');
  }
  assert.equal(paymentSyncDisplay(w, wave), 'Pending Wave sync');
  assert.equal(paymentSyncDisplay(h, null), 'Invoice unavailable');
  const pending = [h, w].filter(p => paymentSyncDisplay(p, byId.get(p.accounting_invoice_id)) === 'Pending Wave sync');
  assert.deepEqual(pending, [w]);
});

test('real Wave payments, failed syncs and voided payments retain their own status', () => {
  for (const flag of [{ sync_status: 'manual_done' }, { sync_status: 'synced' }, { wave_payment_id: 'payment' }]) {
    assert.equal(paymentSyncDisplay({ ...h, ...flag }, hub), 'Synced to Wave');
  }
  assert.equal(paymentSyncDisplay({ ...w, sync_status: 'failed' }, wave), 'failed');
  assert.equal(paymentSyncDisplay({ ...h, wave_payment_id: 'p', voided: true }, hub), 'Voided');
  assert.equal(paymentSyncSummary([{ ...h, sync_status: 'reversed' }], hub), '—');
  assert.equal(paymentSyncSummary([h, h, { ...h, wave_payment_id: 'p' }], hub), 'Hub only · Synced to Wave');
});

test('split deposits and customer-credit applications show each invoice status separately', () => {
  const rows = depositSyncRows([w, { ...h, source: 'customer_credit' }, { ...w, wave_payment_id: 'p' },
    { ...h, accounting_invoice_id: 'deleted', sync_status: 'voided' }], [hub.id, wave.id], byId);
  assert.deepEqual(rows.map(r => [r.id, r.label]), [
    ['h', 'Hub only'], ['w', 'Pending Wave sync · Synced to Wave']
  ]);
  assert.equal(depositSyncRows([h], [], byId)[0].label, 'Hub only');
  assert.equal(depositSyncRows([], [hub.id], byId)[0].label, 'Hub only · no payment row');
  assert.equal(depositSyncRows([{ sync_status: 'pending_wave_sync' }], [hub.id], byId)[0].label, 'Hub only');
  assert.deepEqual(depositSyncRows([], [null], byId), []);
});

test('customer credit keeps its real lock flag and amount alongside the label', () => {
  const result = customerBalances({ applications: [{ ...h, id: 'credit', accounting_customer_id: 'c',
    amount: 11.50, in_wave: false, sync_label: paymentSyncDisplay(h, hub) }] });
  const item = result.customers[0].applied[0];
  assert.equal(item.sync_label, 'Hub only');
  assert.equal(item.in_wave, false);
  assert.equal(item.cents, 1150);
});

test('invoice source is fetched and the UI consumes the shared labels', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
  const route = read('app/api/accounting/profitability/route.js');
  assert.match(route, /var cbInv = .*wave_business_id, source/);
  assert.match(route, /sync_label: paymentSyncDisplay\(a, cbInvById\[a.accounting_invoice_id\]\)/);
  const components = {};
  for (const name of ['BankReviewTab', 'CustomerLedger', 'AccountingCustomerHistory', 'CustomerBalances']) {
    const src = read('components/' + name + '.jsx');
    transform(src, { transforms: ['jsx', 'imports'] });
    components[name] = src;
    if (name !== 'CustomerBalances') assert.ok(src.includes("fetchAllRows('accounting_invoices', '*')") ||
      src.includes("fetchAllRows('accounting_invoices', '*',"));
    assert.doesNotMatch(src, /waiting for the Wave payment push|Wave will see this deposit/);
  }
  assert.match(components.CustomerLedger, /if \(pendingSyncOnly && paymentSyncDisplay/);
  assert.match(components.CustomerLedger, /paymentSyncSummary\(rowPays, i\)/);
  assert.equal(components.CustomerLedger.match(/<PaymentSyncBadge /g).length, 2);
  assert.match(components.BankReviewTab, /syncRowsForDeposit\(sel\)/);
  assert.match(components.BankReviewTab, /syncRowsForDeposit\(t\);/);
  assert.match(components.AccountingCustomerHistory, /paymentSyncDisplay\(p, invoiceById.get\(p.accounting_invoice_id\)\)/);
  assert.match(components.CustomerBalances, /a.sync_label/);
});

// Isolated Node tests; no application startup, credentials, network or database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const source = fs.readFileSync(path.join(__dirname, '../src/lib/profitability-cash-coverage.js'), 'utf8');
const modulePromise = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const account = { plaid_account_id: 'bank', name: 'Historical Bank', iso_currency: 'USD', type: 'depository' };
const transaction = { id: 't1', account_id: 'bank', date: '2025-01-02', posted_date: '2025-01-03', amount_abs: '10.25', direction: 'in', pending: false };
const input = changes => ({ accounts: [account], transactions: [transaction], from: '2025-01-01', to: '2025-01-31', ...changes });
const evidence = changes => ({ account_id: 'bank', currency: 'USD', from: '2025-01-01', to: '2025-01-31',
  independent: true, source_type: 'bank_statement', source_id: 'protected-statement:jan', captured_at: '2025-02-01T10:00:00Z',
  balance_convention: 'credits_minus_debits', opening_minor: '10000', closing_minor: '11025', credits_minor: '1025', debits_minor: '0', transaction_count: 1,
  hub_balance_source_id: 'ledger:opening-and-close:jan', hub_opening_minor: '10000', hub_closing_minor: '11025',
  transactions: [{ source_id: 'source-row-1', hub_id: 't1', posted_date: '2025-01-03', credits_minor: 1025, debits_minor: 0 }], ...changes });
async function summarize(changes) { const m = await modulePromise; return m.summarizeProfitabilityCoverage(input(changes)); }

test('observed counts and dates never certify completeness or invent balances', async () => {
  const result = await summarize(); const row = result.byAccountMonth[0];
  assert.equal(result.status, 'NOT_VERIFIED'); assert.equal(result.section10Status, 'NOT_VERIFIED');
  assert.equal(row.count, 1); assert.equal(row.creditsMinor, 1025); assert.equal(row.credits, 10.25);
  assert.equal(row.firstDate, '2025-01-03'); assert.equal(row.firstTransactionDate, '2025-01-02');
  assert.equal(row.verification.openingMinor, null); assert.equal(row.verification.closingMinor, null);
  assert.equal(row.originalCategory.unknown, 1); assert.equal(row.matches.unlinked, 1);
  assert.equal(Object.hasOwn(result, 'complete'), false);
});

test('inactive historical card and all 2025/2026 months remain inspectable', async () => {
  const result = await summarize({ accounts: [{ ...account, is_active: false, type: 'credit' }], to: '2026-11-29' });
  assert.equal(result.byAccountMonth.length, 23); assert.equal(result.byAccount[0].active, false);
  assert.equal(result.byAccount[0].missingPeriods.length, 22);
  assert.equal(result.byAccountMonth.at(-1).to, '2026-11-29');
  assert.equal(result.byAccountMonth[1].availability, 'NO_SUPPLIED_ACTIVITY');
  assert.equal(result.byAccountMonth[1].verification.openingMinor, null);
});

test('no account inventory is unverified, not an empty complete company', async () => {
  const result = await summarize({ accounts: [] });
  assert.equal(result.status, 'NOT_VERIFIED'); assert.equal(result.inventoryStatus, 'NO_AUTHORIZED_ACCOUNTS_SUPPLIED');
  assert.deepEqual(result.byAccount, []);
});

test('posted date controls boundaries; fallback dates block reconciliation', async () => {
  const result = await summarize({ transactions: [transaction, { ...transaction, id: 'feb', posted_date: '2025-02-01' },
    { ...transaction, id: 'fallback', posted_date: null }, { ...transaction, id: 'dec', date: '2024-12-31', posted_date: '2025-01-01' }] });
  assert.equal(result.byAccount[0].count, 3); assert.equal(result.byAccount[0].fallbackDateCount, 1);
  assert(result.byAccountMonth[0].verification.reasons.includes('POSTED_DATE_MISSING'));
});

test('pending, reviewed duplicates and identical repeated IDs do not inflate cash', async () => {
  const result = await summarize({ transactions: [transaction, { ...transaction }, { ...transaction, id: 'pending', pending: true },
    { ...transaction, id: 'dup', review_status: 'duplicate' }, { ...transaction, id: 'out', direction: 'out', amount_abs: '4.10' }] });
  const row = result.byAccount[0]; assert.equal(row.count, 2); assert.equal(row.creditsMinor, 1025); assert.equal(row.debitsMinor, 410);
  assert.equal(row.pendingCount, 1); assert.equal(row.duplicateCount, 1); assert.equal(row.repeatedInputCount, 1);
});

test('equal dates, names and amounts with distinct identities are not deduplicated', async () => {
  const result = await summarize({ transactions: [transaction, { ...transaction, id: 't2' }] });
  assert.equal(result.byAccount[0].count, 2);
});

test('conflicting repeated IDs are quarantined deterministically, not first-wins', async () => {
  const rows = [transaction, { ...transaction, amount_abs: '11' }];
  const a = await summarize({ transactions: rows }), b = await summarize({ transactions: [...rows].reverse() });
  assert.deepEqual(a, b); assert.equal(a.byAccount[0].count, 0); assert.equal(a.byAccount[0].conflictCount, 2);
  assert.equal(a.byAccount[0].inputRequiresReview, true);
});

test('original Wave categories and Hub categories/matches remain separate', async () => {
  const rows = [{ ...transaction, wave_account_id: 'wave-rent', wave_category_name: 'Rent', classification: 'office', category_verified: true, matched_invoice_id: 'invoice', wave_transaction_id: 'wave1' },
    { ...transaction, id: 't2', wave_category_name: 'Uncategorized', linked_id: 'bill', linked_type: 'vendor_bill', classification: 'supplier' },
    { ...transaction, id: 't3', classification: 'rent' }];
  const original = JSON.stringify(rows), result = await summarize({ transactions: rows });
  assert.deepEqual(result.byAccount[0].originalCategory, { known: 1, uncategorized: 1, unknown: 1 });
  assert.equal(result.byAccount[0].hubCategory.known, 3); assert.equal(result.byAccount[0].matches.linked, 2);
  assert.equal(result.byAccount[0].provenance.waveId, 1); assert.equal(JSON.stringify(rows), original);
});

test('unauthorized transaction/evidence accounts never expand inventory or leak fields', async () => {
  const result = await summarize({ transactions: [transaction, { ...transaction, id: 'secret-row', account_id: 'secret', amount_abs: '900000' }],
    sourceEvidence: [evidence({ account_id: 'secret', source_id: 'secret-evidence' })] });
  assert.equal(result.byAccount.length, 1); assert.equal(result.byAccount[0].creditsMinor, 1025);
  assert(!JSON.stringify(result).includes('secret'));
});

test('native currencies remain separate, including unexpected currency on an account', async () => {
  const result = await summarize({ accounts: [account, { ...account, plaid_account_id: 'yen', iso_currency: 'JPY' }], transactions: [transaction,
    { ...transaction, id: 'eur', iso_currency: 'EUR' }, { ...transaction, id: 'jpy', account_id: 'yen', amount_abs: '12' }] });
  assert.equal(result.byAccount.length, 3);
  assert.equal(result.byAccount.find(a => a.currency === 'JPY').creditsMinor, 12);
  assert(result.byAccount.filter(a => a.accountId === 'bank').every(a => a.inputRequiresReview));
  assert.equal(Object.hasOwn(result, 'creditsMinor'), false);
});

test('unknown currencies and malformed amounts/dates are not silently zero cash', async () => {
  for (const change of [{ amount_abs: null }, { amount_abs: '-10' }, { amount_abs: '10.001' }, { amount_abs: '1e4' },
    { amount_abs: '9007199254740992' }, { direction: 'unknown' }, { posted_date: '2025-02-30' }, { iso_currency: 'BAD' }]) {
    const result = await summarize({ transactions: [{ ...transaction, ...change }] });
    assert.equal(result.status, 'NOT_VERIFIED'); assert(result.byAccount.some(a => a.invalidCount === 1));
    assert(result.byAccount.every(a => a.inputRequiresReview));
  }
});

test('independent balanced evidence and full identity bridge can reconcile only that period', async () => {
  const result = await summarize({ sourceEvidence: [evidence()] });
  assert.equal(result.status, 'RECONCILED'); assert.equal(result.section10Status, 'NOT_VERIFIED');
  assert.equal(result.byAccountMonth[0].verification.openingMinor, 10000);
  const longer = await summarize({ to: '2025-02-28', sourceEvidence: [evidence()] });
  assert.equal(longer.status, 'NOT_VERIFIED'); assert.equal(longer.byAccountMonth[0].status, 'RECONCILED');
});

test('counts-only, closing-only and snapshots cannot certify coverage', async () => {
  for (const change of [{ opening_minor: undefined }, { credits_minor: undefined }, { transactions: undefined },
    { independent: false }, { source_type: 'wave_history_snapshot' }, { hub_balance_source_id: undefined },
    { hub_balance_source_id: 'protected-statement:jan' }, { hub_opening_minor: undefined }, { captured_at: undefined }]) {
    assert.equal((await summarize({ sourceEvidence: [evidence(change)] })).status, 'NOT_VERIFIED');
  }
});

test('balance, movement, identity, currency, range and conflicting-source mismatches remain unverified', async () => {
  for (const change of [{ closing_minor: 11026 }, { hub_closing_minor: 11026 }, { credits_minor: 1024 }, { transaction_count: 2 },
    { transactions: [{ source_id: 's', hub_id: 'different', posted_date: '2025-01-03', credits_minor: 1025, debits_minor: 0 }] },
    { currency: 'EUR' }, { from: '2025-01-02' }, { to: '2025-01-30' }]) {
    assert.equal((await summarize({ sourceEvidence: [evidence(change)] })).status, 'NOT_VERIFIED');
  }
  assert.equal((await summarize({ sourceEvidence: [evidence(), evidence({ source_id: 'second' })] })).status, 'NOT_VERIFIED');
});

test('zero activity needs real zero-movement evidence, never an invented baseline', async () => {
  const result = await summarize({ transactions: [], sourceEvidence: [evidence({ closing_minor: 10000, hub_closing_minor: 10000,
    credits_minor: 0, debits_minor: 0, transaction_count: 0, transactions: [] })] });
  assert.equal(result.status, 'RECONCILED'); assert.equal(result.byAccountMonth[0].availability, 'VERIFIED_NO_ACTIVITY');
  assert.deepEqual(result.byAccount[0].missingPeriods, []);
});

test('partial months require evidence for exactly the selected boundaries', async () => {
  const args = { from: '2025-01-02', to: '2025-01-12' };
  assert.equal((await summarize({ ...args, sourceEvidence: [evidence()] })).status, 'NOT_VERIFIED');
  const result = await summarize({ ...args, sourceEvidence: [evidence(args)] });
  assert.equal(result.status, 'RECONCILED');
  assert.equal(result.byAccountMonth[0].from, args.from); assert.equal(result.byAccountMonth[0].to, args.to);
});

test('same source totals with swapped row amounts cannot pass the identity bridge', async () => {
  const result = await summarize({ transactions: [transaction, { ...transaction, id: 't2', amount_abs: '20' }],
    sourceEvidence: [evidence({ credits_minor: 3025, closing_minor: 13025, hub_closing_minor: 13025, transaction_count: 2,
      transactions: [{ source_id: 's1', hub_id: 't1', posted_date: '2025-01-03', credits_minor: 2000, debits_minor: 0 },
        { source_id: 's2', hub_id: 't2', posted_date: '2025-01-03', credits_minor: 1025, debits_minor: 0 }] })] });
  assert.equal(result.status, 'NOT_VERIFIED');
  assert.deepEqual(result.byAccountMonth[0].verification.reasons, ['SOURCE_IDENTITY_BRIDGE_UNRESOLVED']);
});

test('reusing a source row for two equal Hub rows is not a one-to-one bridge', async () => {
  const result = await summarize({ transactions: [transaction, { ...transaction, id: 't2' }],
    sourceEvidence: [evidence({ credits_minor: 2050, closing_minor: 12050, hub_closing_minor: 12050, transaction_count: 2,
      transactions: ['t1', 't2'].map(hub_id => ({ source_id: 'same-source', hub_id, posted_date: '2025-01-03', credits_minor: 1025, debits_minor: 0 })) })] });
  assert.equal(result.status, 'NOT_VERIFIED');
});

test('earlier authorized history is retained when explicitly requested', async () => {
  const result = await summarize({ from: '2024-12-01', transactions: [transaction,
    { ...transaction, id: 'opening-item', date: '2024-12-02', posted_date: '2024-12-03' }] });
  assert.equal(result.byAccountMonth.length, 2); assert.equal(result.byAccount[0].count, 2);
  assert.equal(result.byAccount[0].firstDate, '2024-12-03');
});

test('three-decimal native currency remains exact and inputs need not be sorted', async () => {
  const result = await summarize({ accounts: [{ ...account, iso_currency: 'KWD' }], transactions: [
    { ...transaction, id: 'later', amount_abs: '0.002', posted_date: '2025-01-30' },
    { ...transaction, amount_abs: '1.001' }] });
  assert.equal(result.byAccount[0].creditsMinor, 1003); assert.equal(result.byAccount[0].credits, 1.003);
  assert.equal(result.byAccount[0].firstDate, '2025-01-03'); assert.equal(result.byAccount[0].lastDate, '2025-01-30');
});

test('credit-card balance convention is explicit; card activity is not combined with bank cash', async () => {
  const result = await summarize({ accounts: [{ ...account, type: 'credit' }], transactions: [{ ...transaction, direction: 'out' }],
    sourceEvidence: [evidence({ balance_convention: 'debits_minus_credits', credits_minor: 0, debits_minor: 1025,
      transactions: [{ source_id: 's', hub_id: 't1', posted_date: '2025-01-03', credits_minor: 0, debits_minor: 1025 }] })] });
  assert.equal(result.status, 'RECONCILED'); assert.equal(result.byAccount[0].accountType, 'credit');
});

test('caller input is immutable; invalid range, duplicate inventory and overflowing totals fail closed', async () => {
  const { summarizeProfitabilityCoverage: fn } = await modulePromise;
  const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
  const fixture = freeze(input({ sourceEvidence: [evidence()] }));
  assert.equal(fn(fixture).status, 'RECONCILED');
  assert.throws(() => fn(input({ from: '2025-02-30' })), RangeError);
  assert.throws(() => fn(input({ to: '2024-12-31' })), RangeError);
  assert.throws(() => fn(input({ accounts: [account, account] })), TypeError);
  assert.throws(() => fn(input({ transactions: [transaction, { ...transaction, id: 'large', amount_abs: '90071992547409.90' }] })), RangeError);
});

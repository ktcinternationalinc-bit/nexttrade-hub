/**
 * Read-only coverage of caller-authorized rows, NOT company completeness or tax readiness.
 * Inclusive ISO date bounds; no implicit 2025/2026 cutoff or active-account filter.
 * accounts: plaid_accounts metadata (plaid_account_id is the transaction account_id).
 * Historical cash/ledger accounts may be explicitly mapped by the caller to account_id.
 * transactions: bank_transactions, already company/private/payroll/revenue scoped.
 * credits = direction 'in', debits = direction 'out' (NOT Wave ledger debit/credit).
 * No cross-currency total, name/amount matching, balance inference, or source mutation.
 *
 * Optional sourceEvidence is an array of normalized, authorized account-period evidence:
 * {account_id,currency,from,to,independent:true,source_type:'bank_statement'|
 * 'wave_account_export',source_id,captured_at,balance_convention:'credits_minus_debits'|
 * 'debits_minus_credits',opening_minor,closing_minor,credits_minor,debits_minor,
 * transaction_count,hub_balance_source_id,hub_opening_minor,hub_closing_minor,
 * transactions:[{source_id,hub_id,posted_date,credits_minor,debits_minor}]}.
 * All minor values are safe integers (numeric strings accepted). Hub balances require
 * their own evidence; a source opening balance must never be copied into a Hub baseline.
 * Evidence must exactly cover each clipped month. The caller must establish independence,
 * provenance and complete fetches; never manufacture evidence from the input transactions.
 * Report snapshots, sync status and closing-only reconciliation rows are insufficient.
 */

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
const NON_CATEGORIES = /^(?:unknown|uncategorized(?: \(in wave\))?|unclassified|not imported from wave)$/i;

function text(value) { return typeof value === 'string' && value.trim() ? value.trim() : null; }
function currency(value) { const c = text(value)?.toUpperCase(); return CURRENCIES.has(c) ? c : null; }
function isoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value ? value : null;
}
function integer(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^-?\d+$/.test(value))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}
function scale(c) { return new Intl.NumberFormat('en-US', { style: 'currency', currency: c }).resolvedOptions().maximumFractionDigits; }
function amountMinor(value, c) {
  if (!c || !['number', 'string'].includes(typeof value)) return null;
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(value));
  if (!m) return null;
  const decimals = m[2] || '', digits = scale(c);
  if (/[1-9]/.test(decimals.slice(digits))) return null;
  return integer(m[1] + decimals.slice(0, digits).padEnd(digits, '0'));
}
function add(a, b) {
  const n = a + b;
  if (!Number.isSafeInteger(n)) throw new RangeError('Coverage totals exceed safe minor-unit precision.');
  return n;
}
function bounds(from, to) {
  const result = [];
  for (let month = from.slice(0, 7); month <= to.slice(0, 7);) {
    const d = new Date(month + '-01T00:00:00.000Z');
    d.setUTCMonth(d.getUTCMonth() + 1);
    const next = d.toISOString().slice(0, 7);
    d.setUTCDate(d.getUTCDate() - 1);
    result.push({ month, from: from > month + '-01' ? from : month + '-01', to: to < d.toISOString().slice(0, 10) ? to : d.toISOString().slice(0, 10) });
    month = next;
  }
  return result;
}
function originalCategory(t) {
  const value = text(t.wave_category_name) || text(t.wave_account_name);
  if (t.wave_category_is_uncategorized === true || (value && NON_CATEGORIES.test(value))) return 'uncategorized';
  return value || text(t.wave_account_id) ? 'known' : 'unknown';
}
function hubCategory(t) {
  const c = text(t.classification) || text(t.hub_category) || text(t.company_category);
  return !!c && !NON_CATEGORIES.test(c);
}
function newTotals() {
  return {
    count: 0, creditsMinor: 0, debitsMinor: 0, credits: 0, debits: 0,
    firstDate: null, lastDate: null, firstTransactionDate: null, lastTransactionDate: null,
    pendingCount: 0, duplicateCount: 0, repeatedInputCount: 0, conflictCount: 0,
    invalidCount: 0, fallbackDateCount: 0,
    originalCategory: { known: 0, uncategorized: 0, unknown: 0 },
    hubCategory: { known: 0, unknown: 0, verified: 0 },
    matches: { linked: 0, unlinked: 0, invoice: 0, other: 0 },
    provenance: { waveId: 0, plaidId: 0, bankSource: 0, unknown: 0 },
  };
}
function dates(target, first, last, value) {
  if (!value) return;
  if (!target[first] || value < target[first]) target[first] = value;
  if (!target[last] || value > target[last]) target[last] = value;
}
function accumulate(target, row) {
  const t = row.transaction;
  target.count++;
  target.creditsMinor = add(target.creditsMinor, row.creditsMinor);
  target.debitsMinor = add(target.debitsMinor, row.debitsMinor);
  target.fallbackDateCount += row.fallback ? 1 : 0;
  dates(target, 'firstDate', 'lastDate', row.date);
  dates(target, 'firstTransactionDate', 'lastTransactionDate', isoDate(t.date));
  target.originalCategory[originalCategory(t)]++;
  target.hubCategory[hubCategory(t) ? 'known' : 'unknown']++;
  if (t.category_verified === true) target.hubCategory.verified++;
  const invoice = !!text(t.matched_invoice_id), other = !!text(t.linked_id) && !!text(t.linked_type);
  target.matches[invoice || other ? 'linked' : 'unlinked']++;
  if (invoice) target.matches.invoice++;
  if (other) target.matches.other++;
  if (text(t.wave_transaction_id)) target.provenance.waveId++;
  if (text(t.plaid_transaction_id)) target.provenance.plaidId++;
  if (text(t.bank_source)) target.provenance.bankSource++;
  if (!text(t.wave_transaction_id) && !text(t.plaid_transaction_id) && !text(t.bank_source)) target.provenance.unknown++;
}
function displayAmounts(row) {
  row.credits = row.currency ? row.creditsMinor / 10 ** scale(row.currency) : null;
  row.debits = row.currency ? row.debitsMinor / 10 ** scale(row.currency) : null;
}

function verify(row, records, candidates, blocked) {
  const result = { status: 'NOT_VERIFIED', reasons: [], sourceId: null, capturedAt: null,
    openingMinor: null, closingMinor: null, hubOpeningMinor: null, hubClosingMinor: null };
  if (blocked) result.reasons.push('ACCOUNT_INPUT_REQUIRES_REVIEW');
  if (!row.currency) result.reasons.push('CURRENCY_UNKNOWN');
  if (row.fallbackDateCount) result.reasons.push('POSTED_DATE_MISSING');
  if (!candidates.length) { result.reasons.push('INDEPENDENT_SOURCE_EVIDENCE_MISSING'); return result; }
  if (candidates.length !== 1) { result.reasons.push('CONFLICTING_SOURCE_EVIDENCE'); return result; }
  const e = candidates[0];
  if (e.independent !== true || !['bank_statement', 'wave_account_export'].includes(e.source_type) ||
      !text(e.source_id) || !text(e.hub_balance_source_id) || e.hub_balance_source_id === e.source_id ||
      !text(e.captured_at) || !Number.isFinite(Date.parse(e.captured_at))) {
    result.reasons.push('INDEPENDENT_SOURCE_PROVENANCE_REQUIRED');
    return result;
  }
  result.sourceId = e.source_id;
  result.capturedAt = e.captured_at;
  const opening = integer(e.opening_minor), closing = integer(e.closing_minor);
  const hubOpening = integer(e.hub_opening_minor), hubClosing = integer(e.hub_closing_minor);
  const credits = integer(e.credits_minor), debits = integer(e.debits_minor), count = integer(e.transaction_count);
  if ([opening, closing, hubOpening, hubClosing, credits, debits, count].some(n => n === null) || credits < 0 || debits < 0 || count < 0) {
    result.reasons.push('BALANCES_AND_MOVEMENT_TOTALS_REQUIRED');
    return result;
  }
  result.openingMinor = opening; result.closingMinor = closing;
  result.hubOpeningMinor = hubOpening; result.hubClosingMinor = hubClosing;
  const sign = e.balance_convention === 'credits_minus_debits' ? 1 : e.balance_convention === 'debits_minus_credits' ? -1 : 0;
  // BigInt comparisons prevent overflowing a safe integer when balances have opposite signs.
  if (!sign || BigInt(closing) - BigInt(opening) !== BigInt(sign) * (BigInt(credits) - BigInt(debits))) result.reasons.push('SOURCE_BALANCE_EQUATION_DIFFERS');
  if (opening !== hubOpening || closing !== hubClosing) result.reasons.push('HUB_BALANCES_DIFFER');
  if (credits !== row.creditsMinor || debits !== row.debitsMinor || count !== row.count) result.reasons.push('SOURCE_MOVEMENT_DIFFERS');
  const links = Array.isArray(e.transactions) ? e.transactions : null;
  const byId = new Map(records.map(r => [r.id, r]));
  const sourceIds = new Set(), hubIds = new Set();
  let bridgeOk = !!links && links.length === count && links.length === row.count;
  for (const link of links || []) {
    const sourceId = text(link?.source_id), hubId = text(link?.hub_id), r = byId.get(hubId);
    if (!sourceId || !hubId || sourceIds.has(sourceId) || hubIds.has(hubId) || !r ||
        isoDate(link.posted_date) !== r.date || integer(link.credits_minor) !== r.creditsMinor || integer(link.debits_minor) !== r.debitsMinor) bridgeOk = false;
    sourceIds.add(sourceId); hubIds.add(hubId);
  }
  if (!bridgeOk) result.reasons.push('SOURCE_IDENTITY_BRIDGE_UNRESOLVED');
  if (!result.reasons.length) result.status = 'RECONCILED';
  return result;
}

export function summarizeProfitabilityCoverage({ accounts, transactions, from, to, sourceEvidence = [] }) {
  if (!Array.isArray(accounts) || !Array.isArray(transactions) || !Array.isArray(sourceEvidence)) throw new TypeError('Supply authorized accounts, transactions and optional evidence arrays.');
  if (!isoDate(from) || !isoDate(to) || from > to || from < '1900-01-01' || to > '9998-12-31') throw new RangeError('Supply a valid inclusive coverage date range.');
  const periods = bounds(from, to), inventory = new Map(), groups = new Map();
  for (const account of accounts) {
    const id = text(account?.plaid_account_id) || text(account?.account_id) || text(account?.id);
    if (!id || inventory.has(id)) throw new TypeError('Authorized accounts require unique stable account IDs.');
    inventory.set(id, { account, id, currency: currency(account.iso_currency ?? account.currency), blocked: false });
  }
  function getGroup(a, c) {
    const key = JSON.stringify([a.id, c]);
    if (!groups.has(key)) {
      const metadata = { accountId: a.id, accountName: text(a.account.name) || text(a.account.official_name),
        currency: c, accountType: text(a.account.type) || text(a.account.account_type),
        accountSubtype: text(a.account.subtype),
        active: typeof a.account.is_active === 'boolean' ? a.account.is_active : typeof a.account.active === 'boolean' ? a.account.active : null };
      groups.set(key, { a, summary: { ...metadata, ...newTotals() }, months: periods.map(p => ({
        ...metadata, ...p, ...newTotals(), records: [],
      })) });
    }
    return groups.get(key);
  }
  for (const a of inventory.values()) getGroup(a, a.currency);
  const normalized = [];
  for (const t of transactions) {
    const a = inventory.get(text(t?.account_id));
    // Never expand the authorization inventory from transaction/evidence rows or echo their IDs.
    if (!a) continue;
    const date = isoDate(t.posted_date ?? t.date), fallback = t.posted_date == null;
    if (date && (date < from || date > to)) continue;
    const c = currency(t.iso_currency ?? a.currency), group = getGroup(a, c);
    const month = group.months.find(m => m.month === date?.slice(0, 7));
    const bump = field => { group.summary[field]++; if (month) month[field]++; };
    if (t.review_status === 'duplicate') { bump('duplicateCount'); continue; }
    if (t.pending === true) { bump('pendingCount'); continue; }
    const amount = amountMinor(t.amount_abs, c), id = text(t.id);
    if (!date || amount === null || !['in', 'out'].includes(t.direction) || !id) {
      bump('invalidCount'); a.blocked = true; continue;
    }
    if (!a.currency || c !== a.currency) a.blocked = true;
    normalized.push({ id, date, fallback, group, month, transaction: t,
      creditsMinor: t.direction === 'in' ? amount : 0, debitsMinor: t.direction === 'out' ? amount : 0 });
  }
  // Repeated Hub IDs are safe to collapse only when all reporting evidence agrees.
  // Different Hub IDs are never merged just because dates, amounts or names match.
  const identities = new Map();
  for (const r of normalized) {
    const key = JSON.stringify([r.group.a.id, r.id]);
    if (!identities.has(key)) identities.set(key, []);
    identities.get(key).push(r);
  }
  for (const rows of identities.values()) {
    const fingerprint = r => JSON.stringify([r.group.summary.currency, r.date, r.fallback, r.creditsMinor, r.debitsMinor,
      ...['date', 'classification', 'hub_category', 'company_category', 'category_verified', 'wave_account_id',
        'wave_category_name', 'wave_account_name', 'wave_category_is_uncategorized', 'matched_invoice_id', 'linked_id',
        'linked_type', 'wave_transaction_id', 'plaid_transaction_id', 'bank_source'].map(k => r.transaction[k] ?? null)]);
    const conflict = rows.some(r => fingerprint(r) !== fingerprint(rows[0]));
    if (conflict) {
      for (const r of rows) { r.group.a.blocked = true; r.group.summary.conflictCount++; r.month.conflictCount++; }
      continue;
    }
    const r = rows[0];
    r.group.summary.repeatedInputCount += rows.length - 1;
    r.month.repeatedInputCount += rows.length - 1;
    accumulate(r.group.summary, r); accumulate(r.month, r); r.month.records.push(r);
  }
  const byAccount = [], byAccountMonth = [];
  for (const group of groups.values()) {
    for (const row of group.months) {
      const evidence = sourceEvidence.filter(e => e && text(e.account_id) === row.accountId && currency(e.currency) === row.currency && e.from === row.from && e.to === row.to);
      row.verification = verify(row, row.records, evidence, group.a.blocked);
      row.status = row.verification.status;
      row.availability = row.count ? 'ACTIVITY_PRESENT' : row.status === 'RECONCILED' ? 'VERIFIED_NO_ACTIVITY' : 'NO_SUPPLIED_ACTIVITY';
      displayAmounts(row); delete row.records; byAccountMonth.push(row);
    }
    const summary = group.summary;
    summary.status = group.months.every(m => m.status === 'RECONCILED') ? 'RECONCILED' : 'NOT_VERIFIED';
    summary.availability = summary.count ? 'ACTIVITY_PRESENT' : summary.status === 'RECONCILED' ? 'VERIFIED_NO_ACTIVITY' : 'NO_SUPPLIED_ACTIVITY';
    summary.missingPeriods = group.months.filter(m => m.availability === 'NO_SUPPLIED_ACTIVITY').map(m => m.month);
    summary.unverifiedPeriods = group.months.filter(m => m.status !== 'RECONCILED').map(m => m.month);
    summary.inputRequiresReview = group.a.blocked;
    displayAmounts(summary); byAccount.push(summary);
  }
  const sort = (a, b) => a.accountId.localeCompare(b.accountId) || String(a.currency).localeCompare(String(b.currency)) || (a.month || '').localeCompare(b.month || '');
  byAccount.sort(sort); byAccountMonth.sort(sort);
  return {
    status: byAccount.length && byAccount.every(a => a.status === 'RECONCILED') ? 'RECONCILED' : 'NOT_VERIFIED',
    scope: 'SUPPLIED_AUTHORIZED_ROWS_ONLY', verificationScope: 'ACCOUNT_PERIOD_CASH_BRIDGE_ONLY',
    section10Status: 'NOT_VERIFIED', from, to,
    inventoryStatus: inventory.size ? 'SUPPLIED_INVENTORY_NOT_INDEPENDENTLY_VERIFIED' : 'NO_AUTHORIZED_ACCOUNTS_SUPPLIED',
    byAccount, byAccountMonth,
  };
}

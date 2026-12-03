import { createHash } from 'node:crypto';

export const LEDGER_CUTOFF = '2026-06-01';
export const LEDGER_START = '2021-01-01';
export const LAST_LEDGER_DAY = '2026-05-31';
export const HISTORICAL_SOURCE_TABLE = 'hub_historical_report_sources';
export const NEXTRADE_SOURCE_KIND = 'nextrade_wave_cash_basis';
export const NEXTRADE_LEDGER_RELEASE_SHA256 = '01f759be27702967fffe1b7d995225191dd09531a579dc7d9fdb80603ead0b19';
export const MAX_SOURCE_BYTES = 2 * 1024 * 1024;

const operatingAccounts = new Set([
  'accounting fees', 'advertising promotion', 'bank service charges', 'charity',
  'computer internet', 'computer software', 'consulting fees', 'contracted labor',
  'documentation fees', 'dues subscriptions', 'edc insurance', 'express mail',
  'franchise tax 2022', 'freight shipping costs', 'insurance logon moon', 'insurance vehicles',
  'interest expense', 'liability insurance', 'meals and entertainment', 'merchant account fees',
  'office supplies', 'payroll employer taxes', 'payroll gross pay', 'payroll salary wages',
  'postage delivery', 'professional fees', 'rent expense', 'repairs maintenance',
  'tax bexar', 'taxes', 'telephone land line', 'texas franchise tax 2021', 'travel expense',
  'utilities', 'vehicle fuel', 'vehicle repairs maintenance',
]);

export function historicalDigest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function isDigest(digest) {
  return typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest);
}

function ledgerDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

function ledgerCents(value) {
  const text = String(value || '').trim().replace(/[$,]/g, '').replace(/^\((.*)\)$/, '-$1');
  if (!text) return 0;
  const parts = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!parts) throw new Error('The ledger has an invalid debit or credit.');
  const cents = (Number(parts[2]) * 100 + Number((parts[3] || '').padEnd(2, '0'))) * (parts[1] ? -1 : 1);
  if (!Number.isSafeInteger(cents)) throw new Error('The ledger has an amount outside the supported range.');
  return cents;
}

function csvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closed = false;
  for (let index = 0; index < text.length; index++) {
    const token = text[index];
    if (quoted) {
      if (token !== '"') field += token;
      else if (text[index + 1] === '"') { field += '"'; index++; }
      else { quoted = false; closed = true; }
    } else if (token === ',' || token === '\n' || token === '\r') {
      row.push(field);
      field = '';
      closed = false;
      if (token !== ',') {
        if (token === '\r' && text[index + 1] === '\n') index++;
        rows.push(row);
        row = [];
      }
    } else if (token === '"' && !field && !closed) {
      quoted = true;
    } else {
      if (closed || token === '"') throw new Error('Invalid quoting in the ledger CSV.');
      field += token;
    }
  }
  if (quoted) throw new Error('The ledger CSV ended inside a quoted value.');
  if (field || closed || row.length) rows.push([...row, field]);
  return rows;
}

function accountKey(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function normalizeNextradeLedger(raw) {
  if (!raw?.length || raw.length > MAX_SOURCE_BYTES) throw new Error('The ledger export is empty or too large.');
  const document = csvRows(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  if (document[0]?.[0] !== 'Account Transactions' || accountKey(document[1]?.[0]) !== 'nextrade llc'
    || document[2]?.[0] !== `Date Range: ${LEDGER_START} to ${LEDGER_CUTOFF}`
    || document[3]?.[0] !== 'Report Type: Cash Basis (Paid)'
    || document[4]?.join('|') !== 'ACCOUNT NUMBER|DATE|DESCRIPTION|DEBIT (In Business Currency)|CREDIT (In Business Currency)|BALANCE (In Business Currency)') {
    throw new Error('Choose the NexTrade LLC cash-basis account-transactions export for January 2021 through June 1, 2026.');
  }
  const entries = [];
  let section = null;
  let reconciled = 0;
  let dateLines = 0;
  for (let index = 5; index < document.length; index++) {
    const row = document[index].map(value => value.trim());
    if (!row.some(Boolean)) continue;
    const [account, value, , debit, credit] = row;
    if (row.length !== 6) throw new Error(`Invalid ledger record ${index + 1}.`);
    if (!account && value && row.slice(2).every(cell => !cell) && !ledgerDay(value)) {
      if (section) throw new Error(`Ledger section is missing totals near record ${index + 1}.`);
      section = { account: value, key: accountKey(value), debit: 0, credit: 0, started: false };
      continue;
    }
    if (account === 'Starting Balance' && section && !section.started) { section.started = true; continue; }
    if (account === 'Balance Change' && !section) continue;
    if (account === 'Totals and Ending Balance' && section?.started) {
      if (section.debit !== ledgerCents(debit) || section.credit !== ledgerCents(credit)) {
        throw new Error(`Ledger debits and credits do not reconcile near record ${index + 1}.`);
      }
      section = null;
      reconciled++;
      continue;
    }
    if (!section?.started || !ledgerDay(value) || value < LEDGER_START || value > LEDGER_CUTOFF) {
      throw new Error(`Unexpected ledger record ${index + 1}.`);
    }
    const debitCents = ledgerCents(debit);
    const creditCents = ledgerCents(credit);
    section.debit += debitCents;
    section.credit += creditCents;
    dateLines++;
    const cents = debitCents - creditCents;
    if (value < LEDGER_CUTOFF && cents && operatingAccounts.has(section.key)) {
      entries.push({ date: value, account: section.account, cents, record: index + 1 });
    }
  }
  if (section || !reconciled || !entries.length) throw new Error('The ledger export is missing complete expense sections.');
  return { format: 1, start: LEDGER_START, through: LAST_LEDGER_DAY, currency: 'USD', sourceSha256: historicalDigest(raw), reconciled, dateLines, entries };
}

export function verifyNextradeLedger(bytes, digest) {
  if (!isDigest(digest) || !bytes?.length || bytes.length > MAX_SOURCE_BYTES || historicalDigest(bytes) !== digest) {
    throw new Error('The private NexTrade ledger did not match its release checksum.');
  }
  const snapshot = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (snapshot?.format !== 1 || snapshot.currency !== 'USD' || !isDigest(snapshot.sourceSha256)
    || snapshot.start !== LEDGER_START || snapshot.through !== LAST_LEDGER_DAY || !Array.isArray(snapshot.entries) || !snapshot.entries.length) {
    throw new Error('The private NexTrade ledger has an unexpected format.');
  }
  let previousRecord = 0;
  for (const entry of snapshot.entries) {
    if (!ledgerDay(entry?.date) || entry.date < LEDGER_START || entry.date > LAST_LEDGER_DAY
      || typeof entry.account !== 'string' || !operatingAccounts.has(accountKey(entry.account))
      || !Number.isSafeInteger(entry.cents) || !entry.cents || !Number.isSafeInteger(entry.record) || entry.record <= previousRecord) {
      throw new Error('The private NexTrade ledger has an invalid expense row.');
    }
    previousRecord = entry.record;
  }
  return snapshot;
}

export async function readNextradeLedger(db, digest = NEXTRADE_LEDGER_RELEASE_SHA256) {
  if (!isDigest(digest)) return { state: 'invalid' };
  try {
    const { data, error } = await db.from(HISTORICAL_SOURCE_TABLE).select('payload')
      .eq('kind', NEXTRADE_SOURCE_KIND).eq('sha256', digest).maybeSingle();
    if (error || typeof data?.payload !== 'string') return { state: 'unavailable' };
    return { state: 'ok', snapshot: verifyNextradeLedger(new TextEncoder().encode(data.payload), digest) };
  } catch {
    return { state: 'invalid' };
  }
}

export const FIRST_STATEMENT_MONTH = '2025-01';
export const MAX_STATEMENT_BYTES = 96000;
export const MAX_STATEMENT_LINES = 3000;
export const MAX_MINOR = 99999999999999;
export const MASKED_COPY_HELP = 'Use a permanently masked CSV made from the template. Keep only the last four account digits, the statement dates, balances and signed transaction amounts. Remove all original columns, descriptions, account and routing numbers.';

export const MATCH_REASONS = {
  posting_date: 'Posting date differs',
  repeated_amount: 'Confirmed separate transactions with the same amount',
  source_reference: 'Confirmed from the masked statement and ledger',
};
export const EXCEPTION_REASONS = {
  activity_missing: 'Transactions missing from either source',
  coverage_missing: 'Statement or ledger coverage is incomplete',
  balance_difference: 'Balance difference confirmed',
  duplicate_activity: 'Possible duplicate activity requires correction',
  timing_difference: 'Timing difference confirmed',
};

const HEADER = 'month,currency,last_four,from,to,opening,closing,count';
const LINE_HEADER = 'date,amount';
export const STATEMENT_ISSUERS = Object.freeze({
  pnc: 'PNC Bank', chase: 'JPMorgan Chase Bank', td: 'TD Bank',
  boa: 'Bank of America', wells: 'Wells Fargo Bank', usbank: 'U.S. Bank',
});
const FAIL_COPY = 'This file could not be verified as a masked statement. ' + MASKED_COPY_HELP;

export function validMonth(month) {
  return typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= FIRST_STATEMENT_MONTH;
}

export function statementToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function monthPeriod(month) {
  const [year, number] = month.split('-').map(Number);
  return { from: month + '-01', to: new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10) };
}

function validDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = new Date(date + 'T00:00:00Z');
  return Number.isFinite(time.getTime()) && time.toISOString().slice(0, 10) === date;
}

export function exactKeys(object, keys) {
  return object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
}

function isMinor(amount) {
  return Number.isSafeInteger(amount) && Math.abs(amount) <= MAX_MINOR;
}

export function verifyMaskedStatement(copy) {
  const fields = ['month', 'currency', 'lastFour', 'from', 'to', 'opening', 'closing', 'count', 'lines'];
  if (copy && Object.hasOwn(copy, 'issuer') && typeof copy.issuer === 'string' && Object.hasOwn(STATEMENT_ISSUERS, copy.issuer)) fields.push('issuer');
  if (!exactKeys(copy, fields) ||
      !validMonth(copy.month) || typeof copy.currency !== 'string' || !/^[A-Z]{3}$/.test(copy.currency) ||
      typeof copy.lastFour !== 'string' || !/^\d{4}$/.test(copy.lastFour) ||
      !validDate(copy.from) || !validDate(copy.to) || copy.from > copy.to ||
      copy.from.slice(0, 7) !== copy.month || copy.to.slice(0, 7) !== copy.month ||
      !isMinor(copy.opening) || !isMinor(copy.closing) ||
      !Number.isInteger(copy.count) || copy.count < 0 || copy.count > MAX_STATEMENT_LINES ||
      !Array.isArray(copy.lines) || copy.lines.length > MAX_STATEMENT_LINES ||
      !copy.lines.every(line => Array.isArray(line) && line.length === 2 && validDate(line[0]) &&
        line[0] >= copy.from && line[0] <= copy.to && isMinor(line[1]) && line[1] !== 0)) {
    throw new Error(FAIL_COPY);
  }
  return {
    ...(Object.hasOwn(copy, 'issuer') ? { issuer: copy.issuer } : {}),
    month: copy.month, currency: copy.currency, lastFour: copy.lastFour, from: copy.from, to: copy.to,
    opening: copy.opening, closing: copy.closing, count: copy.count,
    lines: copy.lines.map(([date, amount]) => [date, amount]),
  };
}

function parseAmount(text) {
  if (typeof text !== 'string' || !/^-?(?:0|[1-9]\d{0,11})\.\d{2}$/.test(text)) throw new Error(FAIL_COPY);
  return Number(text.replace('.', ''));
}

function decimal(amount) {
  const digits = String(Math.abs(amount)).padStart(3, '0');
  return (amount < 0 ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2);
}

export function parseMaskedStatement(text) {
  if (typeof text !== 'string' || text.length > MAX_STATEMENT_BYTES || /[^A-Za-z0-9_,.\r\n-]/.test(text)) throw new Error(FAIL_COPY);
  const [header, summary, lineHeader, ...rows] = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  if (header !== HEADER || lineHeader !== LINE_HEADER || !summary || rows.length > MAX_STATEMENT_LINES) throw new Error(FAIL_COPY);
  const fields = summary.split(',');
  const [month, currency, lastFour, from, to, opening, closing, count] = fields;
  if (fields.length !== 8 || !/^\d{1,4}$/.test(count)) throw new Error(FAIL_COPY);
  return verifyMaskedStatement({
    month, currency, lastFour, from, to, opening: parseAmount(opening), closing: parseAmount(closing), count: Number(count),
    lines: rows.map(row => {
      const fields = row.split(',');
      if (fields.length !== 2) throw new Error(FAIL_COPY);
      return [fields[0], parseAmount(fields[1])];
    }),
  });
}

export async function readMaskedStatementFile(file) {
  if (file.size > MAX_STATEMENT_BYTES || !['', 'text/csv', 'application/csv', 'application/vnd.ms-excel'].includes(file.type))
    throw new Error(FAIL_COPY);
  const prefix = await file.slice(0, HEADER.length + 2).text();
  if (!prefix.startsWith(HEADER + '\n') && prefix !== HEADER + '\r\n') throw new Error(FAIL_COPY);
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return parseMaskedStatement(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } finally {
    bytes.fill(0);
  }
}

export function downloadText(copy) {
  copy = verifyMaskedStatement(copy);
  return [
    HEADER, [copy.month, copy.currency, copy.lastFour, copy.from, copy.to, decimal(copy.opening), decimal(copy.closing), copy.count].join(','),
    LINE_HEADER, ...copy.lines.map(([date, amount]) => date + ',' + decimal(amount)),
  ].join('\n') + '\n';
}

export function templateText(month, account) {
  const { from, to } = monthPeriod(month);
  return downloadText({
    month, currency: account.currency, lastFour: account.lastFour, from: account.from || from, to: account.to || to,
    opening: 0, closing: 0, count: 0, lines: [],
  });
}

function sumMinor(lines) {
  // BigInt keeps cancellation exact even when total absolute activity exceeds the safe integer limit.
  return lines.reduce((total, line) => total + BigInt(line[1]), 0n);
}

export function reconciliation(copy, ledger, period, manual = [], today = statementToday()) {
  const usedStatement = new Set();
  const usedLedger = new Set();
  const byId = new Map(ledger.lines.map(line => [line.id, line]));
  const matches = [];
  const invalidManual = [];
  const warnings = [];
  function match(index, id, reason) {
    usedStatement.add(index);
    usedLedger.add(id);
    matches.push({ index, id, reason });
  }
  for (const link of manual) {
    const line = byId.get(link.id);
    if (!copy.lines[link.index] || !line || copy.lines[link.index][1] !== line.amount ||
        usedStatement.has(link.index) || usedLedger.has(link.id)) {
      invalidManual.push(link.index);
      continue;
    }
    match(link.index, link.id, link.reason);
  }

  const statementGroups = new Map();
  const ledgerGroups = new Map();
  function group(map, key, value) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  }
  copy.lines.forEach(([day, amount], index) => {
    if (!usedStatement.has(index)) group(statementGroups, day + ':' + amount, index);
  });
  for (const line of ledger.lines) {
    if (!usedLedger.has(line.id)) group(ledgerGroups, line.date + ':' + line.amount, line.id);
  }
  const ambiguous = [];
  for (const [key, indices] of statementGroups) {
    const candidates = ledgerGroups.get(key) || [];
    if (indices.length === 1 && candidates.length === 1) match(indices[0], candidates[0], null);
    else if (indices.length > 1 || candidates.length > 1) ambiguous.push(...indices);
  }
  const unmatched = copy.lines.map((_, i) => i).filter(i => !usedStatement.has(i));
  const missing = ledger.lines.map(line => line.id).filter(id => !usedLedger.has(id));
  const statementNet = sumMinor(copy.lines);
  const ledgerNet = ledger.lines.reduce((total, line) => total + BigInt(line.amount), 0n);
  const openingDifference = ledger.opening === null ? null : BigInt(copy.opening) - BigInt(ledger.opening);
  const closingDifference = ledger.opening === null ? null : BigInt(copy.closing) - BigInt(ledger.opening) - ledgerNet;
  const internalDifference = BigInt(copy.closing) - BigInt(copy.opening) - statementNet;
  if (copy.from !== period.from || copy.to !== period.to || copy.count !== copy.lines.length || today <= period.to)
    warnings.push('Incomplete statement period or transaction count');
  if (!ledger.complete || ledger.opening === null) warnings.push('Ledger coverage or opening balance is unverified');
  if (ledger.invalid) warnings.push('Ledger contains invalid or unconfirmed transactions');
  if (ambiguous.length) warnings.push('Repeated date and amount or ambiguous matches');
  if (invalidManual.length) warnings.push('A manual match needs review because the ledger changed');
  if (unmatched.length || missing.length) warnings.push('Transactions are missing or unmatched');
  if (internalDifference !== 0n) warnings.push('Statement opening, activity and closing do not add up');
  if (openingDifference !== null && openingDifference !== 0n) warnings.push('Opening balance differs from the ledger');
  if (closingDifference !== null && closingDifference !== 0n) warnings.push('Closing balance differs from the ledger');
  return {
    balanced: warnings.length === 0, warnings, matches, unmatched, missing, ambiguous,
    internalDifference: String(internalDifference),
    openingDifference: openingDifference === null ? null : String(openingDifference),
    closingDifference: closingDifference === null ? null : String(closingDifference),
    activityDifference: String(statementNet - ledgerNet),
  };
}

// Match only bank sides of saved KTC journals, never an expense leg against a deposit.
// No provider or ledger rows are changed. Equal-value occurrences get one slot each.
import { pncStatementCopies } from './ktc-pnc-history';
const oldMasks = {
  'Visa Signature BusinessOptions (8097)': '8097',
  'Business Checking (094)': '1094', 'Business Checking (107)': '1107',
  'Business Checking (213)': '4213', 'Business Checking (221)': '4221',
  'Business Checking (205)': '4205', 'Business Checking (301)': '4301',
  'Business Checking (248)': '4248',
  'PLAT BUS CHECKING (338)': '6338', 'PLAT BUS CHECKING (353)': '6353',
  'M. KANDIL (0718)': '3774', 'M. KANDIL (7416)': '3932',
  'Business Checking Plus (704)': '9704', 'Premium Business Money Market (952)': '5952',
  'Business Premium Money Market (952)': '5952',
  'M&T Tailored Business Checking (8303)': '8303', 'M&T Tailored Business Checking (8311)': '8311',
  'BUSINESS CHECKING ...3154': '3154', 'BUSINESS CHECKING ...8907': '8907',
  'BUSINESS PLATINUM SAVINGS ...5604': '5604'
};
const day = r => r.posted_date || r.date;
const txn = r => r.wave_transaction_id || r.transaction_ref;
const mask = (r, a) => (a.labels[r.account_id] || '').match(/\d{4}$/)?.[0];
const minor = r => (r.direction === 'in' ? 1 : -1) * Math.round(Number(r.amount_abs) * 100);
const bankSide = l => ['Cash and Bank', 'Credit Card'].includes(l.account_type);
const stamp = r => Date.parse(day(r)) / 86400000;

function sameCompanyWires(lines) {
  const sent = new Map(), paired = new Set();
  for (const l of lines) {
    if (l.direction !== 'out' || !/DOMESTIC ASSIST WIRE .*BEN:KTC (?:INTL|INTERNATIONAL)/i.test(l.name)) continue;
    const ref = l.name.match(/\bYRREF:([A-Z0-9]{8,})\b/i);
    if (ref) sent.set([day(l), ref[1], -minor(l), l.iso_currency].join('/'), l);
  }
  for (const l of lines) {
    if (l.direction !== 'in' || !/BOOK TRANSFER CREDIT .*KTC (?:INTL|INTERNATIONAL)/i.test(l.name)) continue;
    const ref = l.name.match(/PNCBANK\/REF\/([A-Z0-9]{8,})\b/i);
    const key = ref && [day(l), ref[1], minor(l), l.iso_currency].join('/');
    const from = sent.get(key);
    if (from && from.account_id !== l.account_id) {
      paired.add(from); paired.add(l); sent.delete(key);
    }
  }
  return paired;
}

// Two debits can have the same account, date and amount (e.g. Zelle and SBA).
// Reserve unique, full-description matches first, independent of feed order.
function prioritizeExact(pairs) {
  const memo = s => String(s || '').trim().replace(/\s+/g, ' ').toUpperCase();
  const byBank = new Map(), byArchive = new Map(), exact = new Set();
  const candidates = pairs.filter(([a,b]) => {
    const text = memo(a.description);
    if (!text || text !== memo(b.name)) return false;
    byBank.set(b, (byBank.get(b) || 0) + 1);
    byArchive.set(a, (byArchive.get(a) || 0) + 1);
    return true;
  });
  for (const pair of candidates) {
    const [a,b] = pair;
    if (byBank.get(b) === 1 && byArchive.get(a) === 1) exact.add(pair);
  }
  return exact;
}

export function combineKtcSources(archive, lines, accounts, privateAll, cutoff, protectedIds = new Set(), isBankPayroll, active = new Set()) {
  const protectedBank = new Set(), protectedArchive = new Set();
  const removed = new Set(), skip = new Set(), buckets = new Map();
  const pairs = new Map(), reserved = new Set();
  const copies = pncStatementCopies(lines, id => mask({account_id:id}, accounts));
  lines = lines.filter(l => !copies.has(l));
  const wires = sameCompanyWires(lines);
  const privateMasks = new Set(Object.keys(accounts.private || {}).filter(id => accounts.private[id])
    .map(id => mask({account_id:id}, accounts)).filter(Boolean));
  const own = new Set(Object.keys(accounts.labels).map(id => mask({account_id:id}, accounts)).filter(Boolean));
  own.delete('1654'); // RTM account, not a KTC internal transfer destination
  for (const a of archive) {
    if (!bankSide(a) || !txn(a)) continue;
    const m = oldMasks[a.account_name];
    if (!m) continue;
    if (!privateAll && privateMasks.has(m)) removed.add(txn(a));
    const target = (a.description || '').match(/^ONLINE TRANSFER (?:TO|FROM) X{3,}(\d{4})\b/i);
    if (target && target[1] !== m && own.has(target[1])) removed.add(txn(a));
    const signed = Number(a.debit_minor || 0) - Number(a.credit_minor || 0);
    const key = [m, signed].join('/');
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(a);
  }
  for (const b of lines) {
    if (b.pending || b.review_status === 'duplicate') { skip.add(b); continue; }
    const m = mask(b, accounts);
    const target = (b.name || '').match(/^ONLINE TRANSFER (?:TO|FROM) X{3,}(\d{4})\b/i);
    if (target && target[1] !== m && own.has(target[1])) skip.add(b);
    if (!privateAll && privateMasks.has(m)) skip.add(b);
    if (wires.has(b) || b.transfer_group_id || ['transfer','intercompany_transfer'].includes(b.classification)) skip.add(b);
    if (b.bank_source === 'American Express' || !m || (b.iso_currency && b.iso_currency !== 'USD')) continue;
    const options = buckets.get([m, minor(b)].join('/')) || [];
    const payroll = options.length && isBankPayroll?.(b);
    for (const a of options) {
      const diff = Math.abs(stamp(a) - stamp(b));
      if (diff > 4 || !Number.isFinite(diff)) continue;
      if (protectedIds.has(txn(a))) protectedBank.add(b);
      if (payroll) protectedArchive.add(txn(a));
      if (!pairs.has(diff)) pairs.set(diff, []);
      pairs.get(diff).push([a,b]);
    }
  }
  const matched = new Set();
  const journalSizes = new Map(), pnl = new Set(), placeholders = new Set();
  for (const line of archive) {
    journalSizes.set(txn(line), (journalSizes.get(txn(line)) || 0) + 1);
    if (line.account_group === 'Income' || line.account_group === 'Expense') pnl.add(txn(line));
    if (/^Uncategorized (Income|Expense)$/i.test(line.account_type) && !line.hub_follow) placeholders.add(txn(line));
  }
  const sameDay = pairs.get(0) || [];
  const exact = new Set([...prioritizeExact(sameDay)].filter(([a,b]) =>
    !b.parts && !b.hasAllocations && !b.matched_invoice_id && !b.linked_type && !b.linked_id &&
    (b.category_verified || b.cashPick === true || b.category_source === 'classification' ||
      (b.category_source === 'rule' && b.classification === 'taxes')) &&
    placeholders.has(txn(a)) && journalSizes.get(txn(a)) === 2 && pnl.has(txn(a))));
  if (exact.size) pairs.set(0, [...exact, ...sameDay.filter(p => !exact.has(p))]);
  for (const diff of [0,1,2,3,4]) {
    const options = pairs.get(diff) || [];
    for (const pair of options) {
      const [a,b] = pair;
      if (reserved.has(a) || matched.has(b)) continue;
      // Do not guess between equal candidates on different days.
      if (diff && options.some(([x,y]) => (x === a && y !== b && day(y) !== day(b)) ||
          (y === b && x !== a && day(x) !== day(a)))) continue;
      reserved.add(a); matched.add(b);
      // Respect existing journals for history, bank categories after the handoff.
      // Transfers never become an income or expense via their other representation.
      // A PNC statement fee can have the next day's date in saved history.
      // Keep the bank date and the distinction between merchant and bank fees.
      const statementFee = /^\[(PDF|CSV)\] PNC$/.test(b.bank_source) &&
        ['bank_charges', 'bank_fee', 'bank_fees', 'merchant_account_fees'].includes(b.classification);
      // Never replace an entire multi-line allocation with one category pick.
      // Only use an unambiguous, active pick against a simple blank journal.
      // A return needs both sides reviewed. A generic rule isn't an approval.
      const taxPayment = b.category_source === 'rule' && b.classification === 'taxes' &&
        b.direction === 'out' && /\bORIG CO NAME:\s*IRS\b.*\bDESCR:\s*USATAXPYMT(?:SEC:|\b)/i.test(b.name);
      const legacy = exact.has(pair) && b.cashPick === undefined && active.has(b.classification) &&
        (taxPayment || (b.category_source === 'classification' && b.classification !== 'returned_checks'));
      const picked = (b.cashPick === true || legacy) && journalSizes.get(txn(a)) === 2 && pnl.has(txn(a));
      if (skip.has(b) || day(b) > cutoff || b.parts || b.category_verified || statementFee || picked ||
          b.category_source === 'cleared') removed.add(txn(a));
      else skip.add(b);
    }
  }
  return {
    archive: archive.filter(a => !removed.has(txn(a))).map(a => protectedArchive.has(txn(a)) ? { ...a, bankPayroll:true } : a),
    bank: lines.filter(b => !skip.has(b)).map(b => protectedBank.has(b) ? { ...b, waveRestricted:true } : b),
    matched: matched.size, wires: wires.size / 2
  };
}

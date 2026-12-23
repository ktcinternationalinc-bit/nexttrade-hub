// Transaction import only. Keep the reconciliation reader and its suggestions
// separate from the checks required to add rows to the bank register.
import { statementLines } from './pdf-statement';
import { readUsStatementText } from './us-bank-statement-pdf';
import { isoDate, parseMoney, readStatement } from './statement-reader';

const fail = error => ({ rows: [], error });
const text = line => line.items.map(item => item.s).join(' ').replace(/\s+/g, ' ').trim();

// PNC prints the four headings on one line or wraps them across two.
// The rows below Average ledger and Daily Balance are not transactions.
function pncSummary(lines) {
  const summaries = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^balance summary$/i.test(text(lines[i]))) continue;
    const next = lines.slice(i + 1, i + 4).filter(line => line.page === lines[i].page);
    const header = next[0] && text(next[0]);
    if (!header) continue;
    let values;
    if (/^beginning balance deposits and other additions checks and other deductions ending balance$/i.test(header)) {
      values = next[1];
    } else if (/^beginning deposits and checks and other ending$/i.test(header) &&
        next[1] && /^balance other additions deductions balance$/i.test(text(next[1]))) {
      values = next[2];
    }
    if (!values) continue;
    const figures = text(values).replace(/\$\s+/g, '$').split(' ').map(parseMoney);
    if (figures.length !== 4 || figures.some(f => !f || (f.cr && (f.neg || f.dr)))) return null;
    const [opening, deposits, deductions, closing] = figures;
    const signed = f => f.neg || f.dr ? -f.cents : f.cents;
    if (deposits.neg || deposits.dr || deductions.cr) return null;
    summaries.push({ opening: signed(opening), deposits: deposits.cents, deductions: deductions.cents, closing: signed(closing) });
  }
  return summaries.length === 1 ? summaries[0] : null;
}

export function readTransactionStatement(pages) {
  const standard = readUsStatementText(pages);
  // Never bypass a failed running-balance or account check on a known table.
  if (!standard.error || !standard.error.startsWith('This PDF layout is unsupported.')) return standard;
  const lines = statementLines(pages);
  const bank = readStatement(pages);
  const summary = pncSummary(lines);
  if (!summary) return standard;
  const activity = lines.findIndex(line => /^activity detail$/i.test(text(line)));
  const pncChecking = lines.some(line => /^PNC Bank\b/i.test(text(line))) &&
    lines.some(line => /\bbusiness checking\b/i.test(text(line)));
  if (activity < 0 && !pncChecking) return standard;
  if (bank.accounts.length !== 1) return fail('Select a statement for one account at a time.');
  const account = bank.accounts[0];
  const { opening, deposits, deductions, closing } = summary;
  if (account.kind !== 'bank' || !account.periodFrom || !account.periodTo || account.unread ||
      (account.opening !== null && account.opening !== opening) ||
      (account.closing !== null && account.closing !== closing)) {
    return fail('Check the dates, balances and activity detail in the full bank statement.');
  }
  const rows = [];
  let moneyIn = 0;
  let moneyOut = 0;
  // PNC omits Activity Detail in quiet months. Require independent evidence
  // of zero activity, not merely a flat balance or no recognized rows.
  if (activity < 0) {
    const labels = lines.map(text);
    const counts = labels.filter(s => /^Total\s+\d+\s+.*\bTotal\b/i.test(s));
    const pageMarks = labels.map(s => s.match(/\bPage (\d+) of (\d+)\b/i)).filter(Boolean);
    if (!account.lastFour || account.periodFrom > account.periodTo || account.lines.length ||
        opening !== closing || deposits !== 0 || deductions !== 0 ||
        counts.length !== 1 || !/^Total 0 \$?0\.00 Total 0 \$?0\.00$/i.test(counts[0]) ||
        labels.filter(s => /^Balance Summary$/i.test(s)).length !== 1 ||
        labels.some(s => /^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s+\$?[\d,]+\.\d{2}\b/.test(s)) ||
        pageMarks.length !== pages.length ||
        pageMarks.some((m,i) => Number(m[1]) !== i + 1 || Number(m[2]) !== pages.length)) {
      return fail('Cannot verify the activity and totals. Check that the statement includes every page.');
    }
    return { rows: [], pages: pages.length, accountMask: account.lastFour, checkedBalances: 1,
      pncChecking, noActivity: true, periodFrom: account.periodFrom, periodTo: account.periodTo, balanceCents: closing };
  }
  // The comparison reader drops dates from descriptions. Preserve the
  // printed fee period without ever using it in place of the posting date.
  const fees = lines.slice(activity + 1).map(line => text(line).match(
    /^(\d{1,2}\/\d{1,2})\s+(\S+)\s+(Service Charge Period Ending \d{1,2}\/\d{1,2}\/\d{4})$/i
  )).filter(Boolean);
  for (const line of account.lines) {
    const parts = line.date.split('-').map(Number);
    let name = (line.text || '').trim();
    if (!name || !Number.isSafeInteger(line.amount) || !line.amount ||
        isoDate(...parts) !== line.date || line.date < account.periodFrom || line.date > account.periodTo) {
      return fail('A transaction has an unclear description, amount or posting date. Check the statement before importing.');
    }
    if (line.amount < 0 && /^Service Charge Period Ending$/i.test(name)) {
      const index = fees.findIndex(m => {
        const [month, day] = m[1].split('/').map(Number);
        return month === parts[1] && day === parts[2] && parseMoney(m[2])?.cents === -line.amount;
      });
      if (index >= 0) name = fees.splice(index, 1)[0][3];
    }
    if (line.amount > 0) moneyIn += line.amount;
    else moneyOut -= line.amount;
    rows.push({ date: line.date, name, direction: line.amount > 0 ? 'in' : 'out', amount_abs: Math.abs(line.amount) / 100 });
  }
  // A matching net change alone can hide a missed deposit and withdrawal.
  if (moneyIn !== deposits || moneyOut !== deductions || opening + moneyIn - moneyOut !== closing) {
    return fail('The transactions do not match the printed deposits, deductions and closing balance. Check for missing pages.');
  }
  const totals = lines.slice(0, activity).map(line => text(line).match(/^Total (\d+) (\S+) Total (\d+) (\S+)$/i)).filter(Boolean);
  if (totals.some(m => Number(m[1]) !== rows.filter(row => row.direction === 'in').length ||
      Number(m[3]) !== rows.filter(row => row.direction === 'out').length ||
      parseMoney(m[2])?.cents !== deposits || parseMoney(m[4])?.cents !== deductions)) {
    return fail('The item counts or totals differ from the statement. Check for missing activity pages.');
  }
  if (!rows.length) return fail('This statement shows no posted transactions.');
  return { rows, pages: pages.length, accountMask: account.lastFour || '', checkedBalances: 1, pncChecking };
}

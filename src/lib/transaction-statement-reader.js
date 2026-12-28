// Transaction import only. Keep the reconciliation reader and its suggestions
// separate from the checks required to add rows to the bank register.
import { statementLines } from './pdf-statement';
import { readCitiBusiness } from './citi-business-statement';
import { readUsStatementText } from './us-bank-statement-pdf';
import { bankOfStatement, isoDate, parseMoney, readStatement } from './statement-reader';
import { pncStatementSummary } from './pnc-statement-summary';

const fail = error => ({ rows: [], error });
const text = line => line.items.map(item => item.s).join(' ').replace(/\s+/g, ' ').trim();

// v55.83-AIV — the statement also says which bank printed it, so the importer can find its account by itself.
export function readTransactionStatement(pages) {
  const citi = readCitiBusiness(statementLines(pages), isoDate);
  if (citi) {
    const a = citi.accounts[0];
    if (!a?.checked) return fail(citi.warnings[0]);
    return { bankName:'Citi', accountMask:a.lastFour, pages:pages.length, checkedBalances:1,
      periodFrom:a.periodFrom,periodTo:a.periodTo,openingMinor:a.opening,closingMinor:a.closing,
      rows:a.lines.map(l=>({date:l.date,name:l.text,direction:l.amount>0?'in':'out',amount_abs:Math.abs(l.amount)/100})) };
  }
  const read = readOne(pages);
  return read.error ? read : { ...read, bankName: read.pncChecking ? 'PNC Bank' : bankOfStatement(pages) };
}

function readOne(pages) {
  const standard = readUsStatementText(pages);
  // Never bypass a failed running-balance or account check on a known table.
  if (!standard.error || !standard.error.startsWith('This PDF layout is unsupported.')) return standard;
  const lines = statementLines(pages);
  const bank = readStatement(pages, { forImport: true });
  if (!bank.accounts.length) return standard;
  if (bank.accounts.length !== 1) return fail('Select a statement for one account at a time.');
  const account = bank.accounts[0];
  const summary = pncStatementSummary(lines, pages.length, account, parseMoney, true);
  if (!summary) return standard;
  if (summary.error) return fail(summary.error);
  const { opening, closing, activity, pncChecking } = summary;
  const rows = [];
  const result = { rows, pages: pages.length, accountMask: account.lastFour, checkedBalances: 1,
    pncChecking, periodFrom: account.periodFrom, periodTo: account.periodTo, openingMinor: opening, closingMinor: closing };
  if (activity < 0) return { ...result, noActivity: true, balanceCents: closing };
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
    rows.push({ date: line.date, name, direction: line.amount > 0 ? 'in' : 'out', amount_abs: Math.abs(line.amount) / 100 });
  }
  return result;
}

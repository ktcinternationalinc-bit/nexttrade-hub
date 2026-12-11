import { statementLines } from './pdf-statement';
import { readUsStatementText } from './us-bank-statement-pdf';
import { STATEMENT_ISSUERS, verifyMaskedStatement } from './monthly-bank-statement';

export const PDF_INTAKE_HELP = 'Choose an already masked, text-based USD bank statement with an identifiable bank, statement dates, masked account suffix, and a complete date/credit/debit/balance table. Scans, unmasked numbers, attachments and uncertain layouts cannot be used.';
const reject = () => { throw new Error(PDF_INTAKE_HELP); };
const PDF_MAX_BYTES = 6 * 1024 * 1024;
const dateToken = '(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}/\\d{4})';
const periodLabel = new RegExp('^(?:statement (?:period|dates)|period covered)\\s*:?\\s*' + dateToken + '\\s+(?:to|through|[-–])\\s+' + dateToken + '$', 'i');
const accountLabel = /^(?:(?:checking|savings|money market)(?: account)?|account(?: number| no\.?| ending in)?)\s*:?\s*(?:[x*#•-]{2,}\s*|ending in\s+)(\d{4})$/i;
const sensitiveLabel = /\b(?:routing|aba number|swift|iban|micr)\b/i;
function isoDate(s) {
  if (s.includes('-')) return s;
  const [m, d, y] = s.split('/');
  return y + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0');
}
function exactlyOne(values) {
  if (values.size !== 1) reject();
  return values.values().next().value;
}

// Input text stays in the browser. No caller receives raw strings, filenames, descriptions or PDF metadata.
export function projectIssuedStatement(pages) {
  const issuers = new Set(), accounts = new Set(), periods = new Set();
  let usd = false;
  const lines = statementLines(pages);
  for (const line of lines) {
    const text = line.items.map(item => item.s).join(' ').trim();
    const label = text.replace(/,?\s+n\.?a\.?$/i, '').trim();
    for (const [code, bank] of Object.entries(STATEMENT_ISSUERS)) {
      if (label.toLowerCase() === bank.toLowerCase()) issuers.add(code);
    }
    const account = text.match(accountLabel);
    if (account) accounts.add(account[1]);
    const period = text.match(periodLabel);
    if (period) periods.add(isoDate(period[1]) + '/' + isoDate(period[2]));
    if (/^(?:currency\s*:\s*)?(?:USD|U\.S\. dollars|US dollars)$/i.test(text)) usd = true;
    if (sensitiveLabel.test(text)) reject();
    const other = text.replace(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})\b/g, '')
      .replace(/(?:^|\s)\$?-?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}(?=\s|$)/g, ' ');
    if (/\d(?:[ -]?\d){4,}/.test(other)) reject();
  }
  const issuer = exactlyOne(issuers), lastFour = exactlyOne(accounts);
  const [from, to] = exactlyOne(periods).split('/');
  if (!usd) reject();
  const parsed = readUsStatementText(pages, true);
  if (parsed.error || parsed.accountMask !== lastFour || !Number.isSafeInteger(parsed.openingMinor) || !Number.isSafeInteger(parsed.closingMinor)) reject();
  return verifyMaskedStatement({ issuer, month: from.slice(0, 7), from, to, currency: 'USD', lastFour,
    opening: parsed.openingMinor, closing: parsed.closingMinor, count: parsed.rows.length,
    lines: parsed.rows.map(row => [row.date, Math.round(row.amount_abs * 100) * (row.direction === 'out' ? -1 : 1)]),
  });
}

export async function readIssuedStatementFile(file) {
  if (!file?.size || file.size > PDF_MAX_BYTES || !['', 'application/pdf'].includes(file.type)) reject();
  if (await file.slice(0, 5).text() !== '%PDF-') reject();
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const { readPdfPagesInBrowser } = await import('./pdf-statement-browser');
    return projectIssuedStatement(await readPdfPagesInBrowser(bytes.buffer, true));
  } catch (_) { reject(); }
  finally { if (bytes.byteLength) bytes.fill(0); }
}

function usd(minor) { return (minor / 100).toFixed(2); }

// A fresh text-only PDF from validated typed fields. No input-PDF stream, metadata or image is copied.
export function archiveStatementPdf(value) {
  const copy = verifyMaskedStatement(value);
  const rows = ['Monthly statement data copy', copy.issuer ? 'Issuer shown on supplied statement: ' + STATEMENT_ISSUERS[copy.issuer] : 'Source: supplied masked CSV',
    'Account ending ' + copy.lastFour + '    Currency ' + copy.currency,
    'Period ' + copy.from + ' through ' + copy.to,
    'Opening ' + usd(copy.opening) + '    Closing ' + usd(copy.closing),
    'Expected transactions ' + copy.count + '    Archived rows ' + copy.lines.length,
    '', 'Posted date                 Signed amount'];
  for (const [date, amount] of copy.lines) rows.push(date + '                  ' + usd(amount));
  const groups = [];
  for (let i = 0; i < rows.length; i += 48) groups.push(rows.slice(i, i + 48));
  const objects = ['', '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + groups.length + ' /Kids [' + groups.map((_, i) => (4 + i * 2) + ' 0 R').join(' ') + '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (const [i, lines] of groups.entries()) {
    const stream = 'BT /F1 11 Tf 44 754 Td 14 TL\n' + lines.map(s => '(' + s + ') Tj T*').join('\n') + '\nET\n';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + (5 + i * 2) + ' 0 R >>',
      '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream');
  }
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  for (let i = 1; i < objects.length; i++) { offsets.push(pdf.length); pdf += i + ' 0 obj\n' + objects[i] + '\nendobj\n'; }
  const start = pdf.length;
  return pdf + 'xref\n0 ' + objects.length + '\n0000000000 65535 f \n' + offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + objects.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
}

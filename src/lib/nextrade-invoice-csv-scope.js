import * as XLSX from 'xlsx';

const norm = value => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Retain whole journals, never individual credit/debit rows. Server validation
// still decides whether the resulting journal is actually an invoice.
export function scopeNextradeInvoiceCsv(text, { from = '2026-06-01' } = {}) {
  if (typeof text !== 'string' || text.length > 25 * 1024 * 1024) throw new Error('Choose a CSV export up to 25 MB.');
  const book = XLSX.read(text.replace(/^\uFEFF/, ''), { type: 'string', raw: true });
  const sheet = book.Sheets[book.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true, blankrows: false });
  const headers = (grid[0] || []).map(norm), rows = grid.slice(1);
  const index = key => headers.indexOf(key);
  if (!['transaction id','transaction date','account group','invoice number'].every(key => index(key) >= 0)) {
    return { csv: text, inputRows: rows.length, keptRows: rows.length, from: null, format: 'invoice_csv' };
  }
  const selected = new Set();
  for (const row of rows) {
    if (norm(row[index('account group')]) !== 'income' || !String(row[index('invoice number')] || '').trim()) continue;
    const date = String(row[index('transaction date')] || '').trim();
    // Invalid dates stay in scope so the server can reject rather than silently omit.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date >= from) selected.add(String(row[index('transaction id')]));
  }
  const kept = rows.filter(row => selected.has(String(row[index('transaction id')])));
  const scoped = XLSX.utils.aoa_to_sheet([grid[0], ...kept]);
  return { csv: XLSX.utils.sheet_to_csv(scoped), inputRows: rows.length, keptRows: kept.length, from, format: 'wave_accounting_journal' };
}

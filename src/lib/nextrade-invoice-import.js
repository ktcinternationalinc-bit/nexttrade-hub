import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';

export const NEXTRADE_WAVE_SOURCE = 'ab963999-2347-4d70-9c92-1795c39c6f21';
export const NEXTRADE_SALES_CUTOFF = '2026-06-01';
const norm = value => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const text = value => String(value ?? '').trim();
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const date = value => {
  const raw = text(value);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  const iso = us ? `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}` : raw;
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().slice(0, 10) === iso ? iso : null;
};
function cents(value, empty = null) {
  let s = text(value);
  if (!s) return empty;
  if (/^\(.*\)$/.test(s)) s = '-' + s.slice(1, -1);
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s)) throw new Error('Invalid money amount: ' + s.slice(0, 40));
  const n = Math.round(Number(s.replace(/,/g, '')) * 100);
  if (!Number.isSafeInteger(n) || Math.abs(n) > 1e12) throw new Error('Amount is outside the supported range.');
  return n;
}
const money = n => n / 100;
function sourceKey(number) {
  return 'wave:' + NEXTRADE_WAVE_SOURCE + ':invoice:' + text(number).toUpperCase().replace(/\s+/g, ' ');
}

// Wave's accounting export is a double-entry journal. Only balanced invoice
// postings qualify here; an AR payment, bank deposit or supplier bill is not sales.
function ledgerInvoices(rows, get, options, warnings) {
  if (!['USD', 'CAD', 'EUR'].includes(options.ledgerCurrency)) throw new Error('Select the accounting export currency before previewing this ledger.');
  const groups = new Map();
  rows.forEach((r, i) => {
    const id = get(r, 'transaction id');
    if (!id) throw new Error('Missing transaction ID at CSV row ' + (i + 2));
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ r, index: i + 2 });
  });
  const invoices = [];
  let skipped = 0;
  groups.forEach((entries, transactionId) => {
    const income = entries.filter(e => norm(get(e.r, 'account group')) === 'income');
    const ar = entries.filter(e => norm(get(e.r, 'account type')) === 'system receivable invoice' || norm(get(e.r, 'account name')) === 'accounts receivable');
    if (!income.length || !ar.length || !entries.some(e => get(e.r, 'invoice number'))) { skipped++; return; }
    const numbers = [...new Set(entries.map(e => get(e.r, 'invoice number')).filter(Boolean))];
    if (numbers.length !== 1) throw new Error('Invoice journal ' + transactionId + ' has conflicting invoice references.');
    const customers = [...new Set(entries.map(e => get(e.r, 'customer')).filter(Boolean))];
    const dates = [...new Set(entries.map(e => date(get(e.r, 'transaction date'))))];
    if (customers.length !== 1 || dates.length !== 1 || !dates[0]) throw new Error('Invoice ' + numbers[0] + ' has missing or conflicting customer/date.');
    const debit = e => cents(get(e.r, 'debit amount two column approach'), 0);
    const credit = e => cents(get(e.r, 'credit amount two column approach'), 0);
    const balance = entries.reduce((s, e) => s + debit(e) - credit(e), 0);
    if (balance !== 0) throw new Error('Invoice ' + numbers[0] + ' journal does not balance. Nothing was imported.');
    const total = ar.reduce((s, e) => s + debit(e) - credit(e), 0);
    const subtotal = income.reduce((s, e) => s + credit(e) - debit(e), 0);
    if (total < 0 || subtotal < 0) throw new Error('Credit/reversal journal for ' + numbers[0] + ' requires review before invoice import.');
    const remainder = entries.filter(e => !income.includes(e) && !ar.includes(e));
    if (remainder.some(e => !/sales tax|tax payable/.test(norm(get(e.r, 'account type')) + ' ' + norm(get(e.r, 'account name'))))) {
      throw new Error('Invoice ' + numbers[0] + ' contains non-sales journal allocations; review it before importing.');
    }
    const tax = total - subtotal;
    if (tax < 0) throw new Error('Invoice ' + numbers[0] + ' has inconsistent sales tax.');
    invoices.push({ invoice_number: numbers[0], invoice_date: dates[0], customer: customers[0], currency: options.ledgerCurrency,
      status: 'POSTED', subtotal: money(subtotal), tax: money(tax), total: money(total),
      line_items: income.map((e, i) => ({ id: transactionId + ':' + i, description: get(e.r, 'transaction line description') || get(e.r, 'transaction description'),
        quantity: null, unit_price: null, amount: money(credit(e) - debit(e)), source_row: e.index,
        transaction_id: transactionId, source_format: 'wave_accounting_journal', account: get(e.r, 'account name') })) });
  });
  warnings.push('Accounting export: posted invoice journals only. Payment status, draft invoices, original foreign-currency amounts and product quantities are not supplied. Amounts use the export currency you selected.');
  warnings.push(skipped + ' non-invoice journals skipped; no bank receipts or vendor bills imported as sales.');
  return invoices;
}

function invoiceRows(rows, get, has) {
  const groups = new Map();
  rows.forEach((r, index) => {
    const number = get(r, 'invoice number', 'invoice no');
    if (!number) throw new Error('Missing invoice number at CSV row ' + (index + 2));
    const key = sourceKey(number);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ r, index: index + 2 });
  });
  return [...groups.values()].map(entries => {
    const r = entries[0].r;
    const number = get(r, 'invoice number', 'invoice no');
    const invoiceDate = date(get(r, 'invoice date'));
    const customer = get(r, 'customer', 'customer name');
    const currency = get(r, 'currency', 'invoice currency').toUpperCase();
    const status = get(r, 'status', 'invoice status').toUpperCase().replace(/\s+/g, '_');
    if (!invoiceDate || !customer || !['USD', 'CAD', 'EUR'].includes(currency) || !['DRAFT','SAVED','SENT','VIEWED','PAID','PARTIAL','PARTIALLY_PAID','OVERDUE','UNPAID','APPROVED','VOID','VOIDED','CANCELLED','DELETED','POSTED'].includes(status)) {
      throw new Error('Invoice ' + number + ' needs a valid invoice date, customer, currency and status.');
    }
    const subtotal = cents(get(r, 'subtotal', 'invoice subtotal'));
    const tax = cents(get(r, 'tax', 'tax amount', 'invoice tax'));
    const total = cents(get(r, 'total', 'invoice total'));
    if ([subtotal,tax,total].some(v => v === null || v < 0) || subtotal + tax !== total) throw new Error('Invoice ' + number + ' subtotal + tax must equal total.');
    const identity = e => [date(get(e.r,'invoice date')),get(e.r,'customer','customer name'),get(e.r,'currency','invoice currency').toUpperCase(),get(e.r,'status','invoice status').toUpperCase().replace(/\s+/g,'_'),cents(get(e.r,'subtotal','invoice subtotal')),cents(get(e.r,'tax','tax amount','invoice tax')),cents(get(e.r,'total','invoice total'))];
    if (entries.some(e => JSON.stringify(identity(e)) !== JSON.stringify(identity(entries[0])))) throw new Error('Conflicting repeated header for invoice ' + number);
    const hasLines = has('line amount', 'item amount');
    const lines = entries.map((e, i) => {
      const amount = hasLines ? cents(get(e.r,'line amount','item amount')) : subtotal;
      if (amount === null) throw new Error('Missing line amount for invoice ' + number);
      const qty = get(e.r, 'quantity', 'item quantity');
      if (qty && !/^\d+(?:\.\d+)?$/.test(qty)) throw new Error('Invalid quantity for invoice ' + number);
      const price = get(e.r, 'unit price', 'item price');
      if (price && !/^\d+(?:\.\d+)?$/.test(price)) throw new Error('Invalid unit price for invoice ' + number);
      return { id: get(e.r,'line id','item id') || String(i + 1),
        description: get(e.r,'description','item description','product service') || 'Invoice total (line details not supplied)',
        quantity: qty ? Number(qty) : null, unit_price: price ? Number(price) : null,
        amount: money(amount), source_row: e.index, source_format: 'invoice_csv' };
    });
    if (!hasLines && entries.length !== 1) throw new Error('Repeated invoice ' + number + ' needs line amounts; totals will not be multiplied.');
    if (lines.some(l => !Number.isFinite(l.amount)) || Math.round(lines.reduce((s,l) => s + l.amount,0)*100) !== subtotal) throw new Error('Invoice ' + number + ' lines do not reconcile to its subtotal.');
    if (new Set(lines.map(l => l.id)).size !== lines.length) throw new Error('Duplicate line ID in invoice ' + number);
    return { invoice_number:number, invoice_date:invoiceDate, customer,currency,status,subtotal:money(subtotal),tax:money(tax),total:money(total),line_items:lines };
  });
}

export function parseNextradeInvoiceCsv(csv, options = {}) {
  const result = { invoices: [], errors: [], warnings: [] };
  try {
    if (options.sourceBusinessId !== NEXTRADE_WAVE_SOURCE) throw new Error('This import is only for the confirmed Nextrade LLC Wave business.');
    if (typeof csv !== 'string' || !csv.trim() || Buffer.byteLength(csv, 'utf8') > 10 * 1024 * 1024) throw new Error('Choose a nonempty CSV file up to 10 MB.');
    const book = XLSX.read(csv.replace(/^\uFEFF/, ''), { type:'string',raw:true });
    const grid = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header:1,defval:'',raw:true,blankrows:false });
    if (grid.length < 2 || grid.length > 50001) throw new Error('The CSV must contain 1 to 50,000 data rows.');
    const headers = grid[0].map(norm);
    const nonempty = headers.filter(Boolean);
    if (new Set(nonempty).size !== nonempty.length) throw new Error('The CSV contains duplicate column headings.');
    const get = (r,...names) => { const col = names.map(n => headers.indexOf(n)).find(i => i >= 0); return col === undefined ? '' : text(r[col]); };
    const has = (...names) => names.some(n => headers.includes(n));
    const ledger = has('transaction id') && has('account group') && has('invoice number');
    if (ledger && !['debit amount two column approach','credit amount two column approach','transaction date'].every(h => has(h))) throw new Error('Use Wave Data Export accounting.csv with both debit and credit columns.');
    if (!ledger && !has('invoice date')) throw new Error('This is not an invoice export. Bank transactions cannot be imported as invoices.');
    const invoices = ledger ? ledgerInvoices(grid.slice(1),get,options,result.warnings) : invoiceRows(grid.slice(1),get,has);
    const seen = new Map();
    for (const invoice of invoices) {
      const key = sourceKey(invoice.invoice_number);
      if (seen.has(key)) throw new Error('Multiple invoice journals use ' + invoice.invoice_number + '. Review before importing to avoid duplicates.');
      seen.set(key,true);
      // Export row positions and generated line IDs are not financial changes.
      // Keep duplicate lines, but hash their evidence in a stable order.
      const canonical = {...invoice,line_items:invoice.line_items.map(({source_row,id,...line}) => line)
        .sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))};
      result.invoices.push({...invoice,source_key:key,source_business_id:NEXTRADE_WAVE_SOURCE,source_file:text(options.filename).slice(0,255),source_hash:hash(canonical)});
    }
    if (!result.invoices.length) result.warnings.push('No balanced customer invoice postings were found.');
  } catch (error) { result.invoices=[]; result.errors.push(error.message || 'The CSV could not be read.'); }
  return result;
}

import { readArchive } from './canada-history-server';
import { readGradeFlow } from './canada-history-feed-server';
import { effectiveGoodsMap, releaseKey } from './canada-history';
import { isNonWaveCompany, NEXTRADE_COMPANY_ID } from './companies';
import { fetchAllPagesStrict } from './paged-fetch';
import { activeSplit, expandNextradeSplit, NEXTRADE_BILL_SPLITS } from './nextrade-bill-splits';
import { historicalCustomer, historicalFilters, summarizeHistoricalReport } from './historical-report';
import { LEDGER_CUTOFF, LAST_LEDGER_DAY, readNextradeLedger } from './nextrade-historical-ledger.mjs';

const expenseAliases = new Map([
  ['rent expense', 'Rent'], ['bank service charges', 'Bank Fees'], ['computer internet', 'Internet'],
  ['office suppllies', 'Office Supplies'], ['travel expense', 'Travel'], ['payroll employer taxes', 'Payroll Taxes'],
]);

function expenseLabel(label) {
  const key = label.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return expenseAliases.get(key) || label;
}

function readRows(builder) {
  return fetchAllPagesStrict((start, end) => builder().order('id').range(start, end));
}

function hundredths(value) {
  return Math.round(Number(value) * 100);
}

function observedRange(notes, label, dates) {
  const ordered = [...new Set(dates.filter(Boolean))].sort();
  if (!ordered.length) notes.push(`${label} has no records in the requested scope.`);
  else notes.push(`${label} has records from ${ordered[0]} through ${ordered.at(-1)} in the requested scope. Gaps may exist within those dates.`);
}

async function shipmentEntries(db, filters, notes) {
  const [archive, orders] = await Promise.all([
    filters.warehouse === 'Texas' ? null : readArchive(db),
    readRows(() => db.from('nexttrade_orders').select('id,release_number,customer_name,shipped_date,status,qty_seconds,qty_thirds,qty_paper')
      .gte('shipped_date', filters.from).lte('shipped_date', filters.to)),
  ]);
  const releases = new Map();
  if (archive?.ok === false) throw new Error(archive.error);
  if (archive?.loaded) {
    for (const line of archive.shipments) {
      const release = releaseKey(line.release_no);
      const label = historicalCustomer(line.customer);
      if (!release || !line.ship_date || !label) continue;
      const previous = releases.get(release);
      if (previous && (previous.date !== line.ship_date || previous.label.toLowerCase() !== label.toLowerCase())) {
        previous.conflicted = true;
        continue;
      }
      const amount = hundredths(line.weight_lb);
      if (!Number.isFinite(amount) || amount < 0) continue;
      if (previous) { previous.amount += amount; continue; }
      releases.set(release, { date: line.ship_date, label, warehouse: 'Canada', reference: release, amount, source: 'Canada archive' });
    }
  } else if (filters.warehouse !== 'Texas') notes.push('The Canada archive is unavailable. Only Hub orders contribute.');

  for (const order of orders) {
    const release = releaseKey(order.release_number);
    const warehouse = /^1001-\d+$/.test(release) ? 'Canada' : /^1002-\d+$/.test(release) ? 'Texas' : null;
    const label = historicalCustomer(order.customer_name);
    if (!warehouse || !label || /cancel|void|draft/i.test(order.status || '')) continue;
    const previous = releases.get(release);
    if (previous) {
      if (previous.source === 'Hub warehouse orders') previous.conflicted = true;
      continue;
    }
    const amount = hundredths(order.qty_seconds) + hundredths(order.qty_thirds) + hundredths(order.qty_paper);
    releases.set(release, { date: order.shipped_date, label, warehouse, reference: release, amount, source: 'Hub warehouse orders' });
  }
  const rows = [...releases.values()].filter(row => row.date >= filters.from && row.date <= filters.to
    && (filters.warehouse === 'all' || filters.warehouse === row.warehouse));
  const conflicts = rows.filter(row => row.conflicted).length;
  if (conflicts) notes.push(`${conflicts} releases with conflicting archive lines or duplicate Hub orders were excluded.`);
  const usable = rows.filter(row => !row.conflicted);
  if (filters.warehouse !== 'Canada') observedRange(notes, 'Texas Hub orders', usable.filter(row => row.warehouse === 'Texas').map(row => row.date));
  if (filters.warehouse !== 'Texas') observedRange(notes, 'Canada archive and Hub orders', usable.filter(row => row.warehouse === 'Canada').map(row => row.date));
  notes.push('One shipment per release. Canada archive releases take precedence over Hub copies. The Texas workbook and releases without a verified ship date are outside this data set.');
  if (filters.unit === 'shipments') return usable.map(row => ({ ...row, amount: 1 }));
  const weightRows = usable.filter(row => Number.isFinite(row.amount) && row.amount > 0);
  if (weightRows.length !== usable.length) notes.push(`${usable.length - weightRows.length} releases without a positive recorded weight were excluded from the weight ranking.`);
  return weightRows;
}

async function paidEntries(db, filters, notes) {
  const [payments, invoices, customers] = await Promise.all([
    readRows(() => db.from('accounting_invoice_payments').select('id,accounting_invoice_id,amount,payment_date,wave_payment_id')
      .not('accounting_invoice_id', 'is', null).not('voided', 'is', true).gte('payment_date', filters.from).lte('payment_date', filters.to)),
    readRows(() => db.from('accounting_invoices').select('id,invoice_number,accounting_customer_id,currency,wave_business_id')
      .eq('record_status', 'active').eq('currency', 'USD')),
    readRows(() => db.from('accounting_customers').select('id,company_name,contact_name')),
  ]);
  const invoiceById = new Map(invoices.map(invoice => [invoice.id, invoice]));
  const customerById = new Map(customers.map(customer => [customer.id, customer]));
  const imports = new Set();
  const rows = [];
  for (const payment of payments) {
    const invoice = invoiceById.get(payment.accounting_invoice_id);
    if (!invoice || isNonWaveCompany(invoice.wave_business_id)) continue;
    const customer = customerById.get(invoice.accounting_customer_id);
    const label = historicalCustomer(customer?.company_name || customer?.contact_name);
    const amount = hundredths(payment.amount);
    if (!label || !Number.isFinite(amount) || amount === 0) continue;
    const identity = payment.wave_payment_id && JSON.stringify([invoice.wave_business_id, invoice.id, payment.wave_payment_id]);
    if (identity && imports.has(identity)) continue;
    if (identity) imports.add(identity);
    rows.push({ date: payment.payment_date, label, reference: invoice.invoice_number || invoice.id, amount, source: 'Hub invoice payment' });
  }
  observedRange(notes, 'Linked USD Hub invoice payments', rows.map(row => row.date));
  notes.push('Grouped by payment date. Covers dated, non-void payments linked to active USD Hub invoices. Undated paid balances and external NexTrade invoices are outside this data set.');
  return rows;
}

function monthEnd(month) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

async function inboundEntries(db, filters, notes) {
  const [archive, flow] = await Promise.all([
    filters.warehouse === 'Texas' ? null : readArchive(db),
    readGradeFlow(process.env, { includeTexas: filters.warehouse !== 'Canada' }),
  ]);
  if (archive?.ok === false) throw new Error(archive.error);
  const mapping = effectiveGoodsMap(archive?.decisions || []).map;
  const archived = (archive?.receipts || []).filter(line => line.entry_kind === 'received' && line.entry_date);
  const archiveMonths = new Set(archived.map(line => line.entry_date.slice(0, 7)));
  const archiveLast = archived.map(line => line.entry_date).sort().at(-1);
  const boundaryMonth = archiveLast?.slice(0, 7);
  const lastArchiveMonth = archiveLast && monthEnd(boundaryMonth) === archiveLast ? boundaryMonth : null;
  const useMonth = month => `${month}-01` >= filters.from && monthEnd(month) <= filters.to;
  const canadianMonths = new Set();
  const warehouseRows = [];
  if (flow.state === 'ok' && flow.source === 'nextrade-live') {
    for (const [warehouse, lines] of [['Canada', flow.rows_in], ['Texas', flow.texas_rows_in]]) {
      if (filters.warehouse !== 'all' && filters.warehouse !== warehouse) continue;
      for (const line of lines || []) {
        if (warehouse === 'Canada' && !/cambridge|canada|ontario/i.test(`${line.warehouse} ${line.grade}`)) continue;
        if (!useMonth(line.ym) || (warehouse === 'Canada' && archiveMonths.has(line.ym) && (line.ym < boundaryMonth || line.ym === lastArchiveMonth))) continue;
        if (warehouse === 'Canada' && line.ym === boundaryMonth && flow.first_in > `${line.ym}-01`) continue;
        const label = line.type || line.grade;
        const amount = hundredths(line.lb);
        if (!label || !Number.isFinite(amount)) continue;
        if (warehouse === 'Canada') canadianMonths.add(line.ym);
        warehouseRows.push({ date: `${line.ym}-01`, label, warehouse, reference: line.grade, amount, source: 'NT Warehouse monthly grade totals' });
      }
    }
  } else {
    notes.push('The production warehouse grade feed is unavailable. The results exclude its records.');
  }
  const archiveRows = archived.filter(line => line.entry_date >= filters.from && line.entry_date <= filters.to && !canadianMonths.has(line.entry_date.slice(0, 7)))
    .map(line => ({ date: line.entry_date, label: mapping[line.goods_name] || line.goods_name || 'Unclassified product', warehouse: 'Canada',
      reference: line.cgt_reference || `Archive row ${line.source_row}`, amount: hundredths(line.weight_lb), source: 'Canada archive' }));
  if (filters.warehouse !== 'Texas') observedRange(notes, 'Canada archive receipt dates used', archiveRows.map(row => row.date));
  for (const warehouse of ['Canada', 'Texas']) {
    if (filters.warehouse === 'all' || filters.warehouse === warehouse) {
      observedRange(notes, `${warehouse} warehouse feed months used`, warehouseRows.filter(row => row.warehouse === warehouse).map(row => row.date.slice(0, 7)));
    }
  }
  notes.push('The warehouse feed supplies grade totals by whole calendar month. Partial boundary months may have only archive rows. The historical Texas scan-in workbook is outside this data set.');
  return [...archiveRows, ...warehouseRows];
}

async function bankExpenseEntries(db, filters, notes) {
  const [transactions, categoryRows, splitRows, links] = await Promise.all([
    readRows(() => db.from('bank_transactions').select('id,date,amount_abs,iso_currency,name,merchant_name,company_category,transfer_group_id,review_status,pending')
      .eq('wave_business_id', NEXTRADE_COMPANY_ID).eq('direction', 'out').gte('date', filters.from).lte('date', filters.to)),
    readRows(() => db.from('company_categories').select('id,key,label,kind').eq('company_id', NEXTRADE_COMPANY_ID)),
    fetchAllPagesStrict((start, end) => db.from(NEXTRADE_BILL_SPLITS).select('transaction_id,bill_id,allocations').order('transaction_id').range(start, end)),
    readRows(() => db.from('company_bill_links').select('id,source_bank_transaction_id,bill_id').eq('company_id', NEXTRADE_COMPANY_ID).eq('status', 'active')),
  ]);
  const categories = new Map(categoryRows.map(category => [category.key, category]));
  const splitById = new Map(splitRows.map(split => [split.transaction_id, split]));
  const billBySource = new Map(links.map(link => [link.source_bank_transaction_id, link.bill_id]));
  const rows = [];
  let uncategorized = 0;
  let invalidSplits = 0;
  for (const transaction of transactions) {
    if (transaction.transfer_group_id || transaction.pending || transaction.review_status === 'duplicate' || transaction.iso_currency !== 'USD') continue;
    const split = splitById.get(transaction.id);
    const linkedBill = billBySource.get(transaction.id);
    const parts = activeSplit(transaction, split, linkedBill);
    if (split && linkedBill && split.bill_id === linkedBill && !parts.length) { invalidSplits++; continue; }
    for (const part of expandNextradeSplit({ ...transaction, category_split: parts })) {
      const category = categories.get(part.company_category);
      if (!category) { uncategorized++; continue; }
      const originalLabel = category.label || category.key;
      const amount = hundredths(part.amount_abs);
      if (!['expense', 'other_expense'].includes(category.kind) || ['returned_checks', 'sales_ktc_managed_income'].includes(category.key)
        || /management[ _-]*fees?/i.test(`${category.key} ${originalLabel}`) || !(amount > 0)) continue;
      rows.push({ date: transaction.date, label: expenseLabel(originalLabel), reference: transaction.merchant_name || transaction.name || transaction.id,
        amount, source: part.split_category ? 'NexTrade bank allocation' : 'NexTrade bank activity' });
    }
  }
  observedRange(notes, 'Qualifying NexTrade operating expense records', rows.map(row => row.date));
  notes.push('Hub activity includes categorized USD NexTrade bank outflows and reconciled allocations. Mirrored KTC bills and transfers are outside this source.');
  if (uncategorized) notes.push(`${uncategorized} outflows or allocations without a recognized category are excluded from operating expense totals.`);
  if (invalidSplits) notes.push(`${invalidSplits} outflows with allocations that did not reconcile are excluded.`);
  return rows;
}

async function expenseEntries(db, filters, notes) {
  const bankStart = filters.from > LEDGER_CUTOFF ? filters.from : LEDGER_CUTOFF;
  const bankNotes = [];
  const [ledger, bank] = await Promise.all([
    filters.from < LEDGER_CUTOFF ? readNextradeLedger(db, process.env.NEXTRADE_LEDGER_SHA256) : null,
    filters.to >= bankStart ? bankExpenseEntries(db, { ...filters, from: bankStart }, bankNotes) : [],
  ]);
  const ledgerRows = [];
  if (ledger?.state === 'ok') {
    for (const item of ledger.snapshot.entries) {
      if (item.date < filters.from || item.date > filters.to) continue;
      ledgerRows.push({ date: item.date, label: expenseLabel(item.account), amount: item.cents, reference: `${item.account} · ledger record ${item.record}`, source: 'NexTrade Wave cash ledger' });
    }
    observedRange(notes, 'NexTrade Wave operating expense records', ledgerRows.map(row => row.date));
  } else if (ledger) {
    notes.push(`Expense coverage before June 1, 2026 is unavailable. The private ledger could not be ${ledger.state === 'invalid' ? 'verified' : 'loaded'}.`);
  }
  notes.push(...bankNotes, `The Wave cash ledger ends ${LAST_LEDGER_DAY}. Hub bank activity starts ${LEDGER_CUTOFF} for this report. The two sources do not overlap. The report excludes product cost and management fees.`);
  return [...ledgerRows, ...bank];
}

export async function runHistoricalReport(db, input, today) {
  const filters = historicalFilters(input, today);
  if (filters.error) return filters;
  const notes = [];
  let entries;
  if (filters.template === 'customers_paid') entries = await paidEntries(db, filters, notes);
  else if (filters.template === 'inbound_products') entries = await inboundEntries(db, filters, notes);
  else if (filters.template === 'nextrade_expenses') entries = await expenseEntries(db, filters, notes);
  else entries = await shipmentEntries(db, filters, notes);
  return summarizeHistoricalReport(filters, entries, notes);
}

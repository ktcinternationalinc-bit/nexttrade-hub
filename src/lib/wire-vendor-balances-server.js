import { fetchAllPagesStrict } from './paged-fetch';
import { loadBillCredits } from './vendor-credits-server';
import { dropPrivate, privateScope } from './private-accounts-server';
import { wireVendorBalances } from './wire-vendor-balances';

const uniqueIds = (rows, field) => [...new Set(rows.map(row => row[field]).filter(Boolean))];
const missingTable = error => ['42P01', 'PGRST205'].includes(error?.code);

export async function loadWireVendorBalances(db, userId, options) {
  const read = (table, fields, filter = q => q, optional = false) => fetchAllPagesStrict(async (from, to) => {
    const result = await filter(db.from(table).select(fields)).order('id').range(from, to);
    return optional && from === 0 && missingTable(result.error) ? { data: [] } : result;
  });
  async function byIds(table, fields, field, ids) {
    const result = [];
    for (let i = 0; i < ids.length; i += 200) {
      result.push(...await read(table, fields, q => q.in(field, ids.slice(i, i + 200))));
    }
    return result;
  }
  const [bills, payments, scope] = await Promise.all([
    read('vendor_bills', 'id,vendor_name,bill_number,release_number,bill_date,created_at,total_amount,currency,validation_status,validated_at,record_status,disputed,paid_via',
      q => q.eq('record_status', 'active')),
    read('vendor_bill_payments', 'id,bill_id,paid_date,amount,voided,bank_transaction_id'),
    privateScope(db, userId),
  ]);
  if (scope.error) throw new Error(scope.error);
  const billIds = new Set(bills.map(bill => bill.id));
  const activePayments = payments.filter(payment => billIds.has(payment.bill_id) && !payment.voided);
  const [credits, wireLines, rtmLinks] = await Promise.all([
    loadBillCredits(db, [...billIds]),
    read('wire_package_lines', 'id,package_id,payment_id,is_open,rtm_paid_date,rtm_confirmed_at', q => q.not('payment_id', 'is', null)),
    options.canSeeRtm ? read('rtm_bank_payment_links', 'id,payment_id,reconciliation_id', q => q.is('reversed_at', null), true) : [],
  ]);
  if (credits.error) throw new Error(credits.error);
  const activeIds = new Set(activePayments.map(payment => payment.id));
  const relevantLines = wireLines.filter(line => activeIds.has(line.payment_id));
  const relevantLinks = rtmLinks.filter(link => activeIds.has(link.payment_id));
  const [wires, reconciliations] = await Promise.all([
    byIds('wire_packages', 'id,status,payee_kind,payee_name,funding_txn_id', 'id', uniqueIds(relevantLines, 'package_id')),
    byIds('rtm_bank_reconciliations', 'id,bank_transaction_id,reversed_at', 'id', uniqueIds(relevantLinks, 'reconciliation_id')),
  ]);
  const rtmBankByRecon = new Map(reconciliations.filter(row => !row.reversed_at).map(row => [row.id, row.bank_transaction_id]));
  const bankRows = await byIds('bank_transactions', 'id,account_id,posted_date,date,third_party_payer,pending,review_status,direction,name,merchant_name',
    'id', [...new Set([...uniqueIds(activePayments, 'bank_transaction_id'), ...rtmBankByRecon.values()])]);
  const bankLines = dropPrivate(bankRows, scope).filter(row => row.direction === 'out');
  return wireVendorBalances({
    ...options, bills, payments: activePayments, credits: credits.apps, wireLines: relevantLines, wires, bankLines,
    reconciliations: relevantLinks.map(link => ({ payment_id: link.payment_id, bank_transaction_id: rtmBankByRecon.get(link.reconciliation_id) })),
  });
}

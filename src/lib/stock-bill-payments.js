import { billGoods } from './stock-by-product';
import { fetchAllPagesStrict } from './paged-fetch';
import { isPrivateRow } from './private-accounts-server';

// Payments are applied to whole bills. A mixed bill can include fees, so its
// payment amount cannot be treated as the acquisition cost of individual goods.
export function inboundGoodsBillIds(bills, lines) {
  var withGoods = new Set(lines.filter(function (line) { return !!billGoods(line); }).map(function (line) { return line.bill_id; }));
  return bills.filter(function (bill) {
    return bill.record_status === 'active' && bill.bill_type === 'supplier' &&
      bill.shipment_direction === 'inbound' && bill.currency === 'USD' && withGoods.has(bill.id);
  }).map(function (bill) { return bill.id; });
}

export function paymentRowsByMonth(months, payments, banks, billIds, privateAccounts, from, to, bankFloor) {
  var eligible = new Set(billIds);
  var bankById = new Map(banks.map(function (row) { return [row.id, row]; }));
  var cents = Object.fromEntries(months.map(function (month) { return [month, 0]; }));
  payments.forEach(function (p) {
    if (!eligible.has(p.bill_id) || p.voided || p.method === 'advance' || p.party_opening_id ||
        !p.paid_date || p.paid_date < from || p.paid_date > to) { return; }
    var bank = bankById.get(p.bank_transaction_id);
    var posted = bank && (bank.posted_date || bank.date);
    if (!bank || !bank.account_id || bank.direction !== 'out' || bank.iso_currency !== 'USD' ||
        !posted || (bankFloor && posted < bankFloor) || posted > to || bank.pending ||
        bank.review_status === 'duplicate' || isPrivateRow(bank, privateAccounts)) { return; }
    var month = p.paid_date.substring(0, 7);
    if (Object.hasOwn(cents, month) && Number(p.amount) > 0) {
      cents[month] += Math.round(Number(p.amount) * 100);
    }
  });
  return Object.fromEntries(months.map(function (month) {
    return [month, { status: 'available', usd: cents[month] / 100 }];
  }));
}

export async function monthlyGoodsBillPayments(db, months, bills, lines, opts) {
  var status = opts.canReadPayments ? 'unavailable' : 'restricted';
  var missing = Object.fromEntries(months.map(function (month) {
    return [month, { status: status, usd: null }];
  }));
  if (!opts.canReadPayments || !db || !opts.privateAccounts || opts.privateAccounts.error || !opts.billsAvailable) { return missing; }
  var eligible = inboundGoodsBillIds(bills, lines);
  var payments = [];
  var banks = [];
  try {
    for (var i = 0; i < eligible.length; i += 100) {
      var ids = eligible.slice(i, i + 100);
      var part = await fetchAllPagesStrict(function (first, last) {
        return db.from('vendor_bill_payments').select('id,bill_id,amount,paid_date,bank_transaction_id,method,party_opening_id,voided')
          .in('bill_id', ids).eq('voided', false).gte('paid_date', opts.from).lte('paid_date', opts.to).order('id').range(first, last);
      });
      payments = payments.concat(part);
    }
    var bankIds = Array.from(new Set(payments.map(function (p) { return p.bank_transaction_id; }).filter(Boolean)));
    for (var j = 0; j < bankIds.length; j += 100) {
      var answer = await db.from('bank_transactions').select('id,account_id,date,posted_date,iso_currency,direction,pending,review_status')
        .in('id', bankIds.slice(j, j + 100));
      if (!answer || answer.error || !Array.isArray(answer.data)) { return missing; }
      banks = banks.concat(answer.data);
    }
    return paymentRowsByMonth(months, payments, banks, eligible, opts.privateAccounts, opts.from, opts.to, opts.bankFloor);
  } catch (error) {
    return missing;
  }
}

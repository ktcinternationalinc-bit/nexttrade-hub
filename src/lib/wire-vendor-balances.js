import { isPaymentVoid } from './payment-matching';
import { vendorKeyOf } from './bill-payments-report';
import { fundingIdentity } from './party-funds';
import { etDateStr } from './et-time';

const cents = value => Math.round((Number(value) || 0) * 100);
const day = value => String(value || '').slice(0, 10);
const timestampDay = value => value ? etDateStr(new Date(value)) : null;
const rtm = value => ['rtm', 'rtm capital'].includes(vendorKeyOf(value));

export function wireVendorBalances({ bills, payments, credits, bankLines, wireLines, wires, reconciliations, rtmOnly, floor, since, asOf }) {
  const bank = new Map(bankLines.map(line => [line.id, line]));
  const packages = new Map(wires.map(wire => [wire.id, wire]));
  const lines = new Map(wireLines.map(line => [line.payment_id, line]));
  const rtmBank = new Map(reconciliations.map(link => [link.payment_id, bank.get(link.bank_transaction_id)]));
  const paidByBill = new Map();
  const creditedByBill = new Map();
  const restrictedCredits = new Set();
  const billById = new Map(bills.map(bill => [bill.id, bill]));
  for (const payment of payments) {
    if (isPaymentVoid(payment) || cents(payment.amount) <= 0) continue;
    const bill = billById.get(payment.bill_id);
    if (!bill) continue;
    const source = bank.get(payment.bank_transaction_id);
    const line = lines.get(payment.id);
    const wire = packages.get(line?.package_id);
    const rtmProof = rtmBank.get(payment.id);
    const funder = fundingIdentity(source)?.payer;
    const viaRtm = rtm(bill.paid_via) || rtm(wire?.payee_name) || rtm(funder) || !!rtmProof;
    const viaCompany = wire
      ? wire.payee_kind === 'service_provider' || (!!wire.funding_txn_id && wire.payee_kind !== 'vendor')
      : !!bill.paid_via || !!funder;
    const paidDate = day(payment.paid_date || source?.posted_date || source?.date);
    if (!paidDate || paidDate > asOf) continue;
    const bankDate = day(source?.posted_date || source?.date);
    const proofDate = day(rtmProof?.posted_date || rtmProof?.date);
    const wireProof = wire?.status === 'attached' && !line.is_open && line.rtm_confirmed_at &&
      (line.rtm_paid_date || timestampDay(line.rtm_confirmed_at)) <= asOf;
    const bankConfirmed = bankDate && bankDate <= asOf && !source.pending && source.review_status !== 'duplicate';
    const reconciled = bankConfirmed && proofDate && proofDate <= asOf && !rtmProof.pending && rtmProof.review_status !== 'duplicate';
    const attached = !wire || (wire.status === 'attached' && !line.is_open);
    const confirmed = !!(reconciled || (bankConfirmed && attached && (wireProof || !viaCompany)));
    const group = paidByBill.get(bill.id) || [];
    group.push({ date: paidDate, amount: cents(payment.amount), confirmed, viaRtm });
    paidByBill.set(bill.id, group);
  }
  for (const credit of credits) {
    if (credit.voided || credit.kind !== 'bill' || !credit.applied_date || day(credit.applied_date) > asOf) continue;
    if (floor && day(credit.applied_date) < floor) restrictedCredits.add(credit.bill_id);
    creditedByBill.set(credit.bill_id, (creditedByBill.get(credit.bill_id) || 0) + cents(credit.amount));
  }

  const groups = new Map();
  for (const bill of bills) {
    const billDate = bill.bill_date || timestampDay(bill.created_at);
    if (bill.record_status !== 'active' || billDate > asOf) continue;
    const history = paidByBill.get(bill.id) || [];
    if (rtmOnly && !rtm(bill.paid_via) && !history.some(payment => payment.viaRtm && (!floor || payment.date >= floor))) continue;
    const visible = history.filter(payment => !floor || payment.date >= floor);
    const period = visible.filter(payment => (!rtmOnly || payment.viaRtm) && (!since || payment.date >= since));
    const paidInPeriod = period.reduce((sum, payment) => sum + payment.amount, 0);
    const total = cents(bill.total_amount);
    const paid = visible.reduce((sum, payment) => sum + payment.amount, 0);
    const credit = creditedByBill.get(bill.id) || 0;
    // A balance can only be shown when the bill and its payment history are in scope.
    const showBalance = !floor || (billDate >= floor && visible.length === history.length && !restrictedCredits.has(bill.id));
    const balance = showBalance ? total - paid - credit : null;
    const confirmedPaid = visible.reduce((sum, payment) => sum + (payment.confirmed ? payment.amount : 0), 0);
    const validated = bill.validation_status === 'validated' && (!bill.validated_at || timestampDay(bill.validated_at) <= asOf);
    const contributions = {
      confirmed: showBalance && validated && !bill.disputed && confirmedPaid > 0 && confirmedPaid + credit >= total
        ? visible.reduce((sum, payment) => sum + (payment.confirmed && (!rtmOnly || payment.viaRtm) ? payment.amount : 0), 0) : 0,
      over: balance < 0 ? Math.min(paid, -balance) : 0,
      due: balance > 0 ? balance : 0,
      paid: paidInPeriod,
    };
    if (!Object.values(contributions).some(Boolean)) continue;
    const vendor = bill.vendor_name?.trim() || 'Unknown vendor';
    const currency = (bill.currency || 'USD').toUpperCase();
    const key = JSON.stringify([vendor.replace(/\s+/g, ' ').toLowerCase(), currency]);
    if (!groups.has(key)) groups.set(key, { key, vendor, currency, totals: { confirmed: 0, over: 0, due: 0, paid: 0 }, bills: [] });
    const group = groups.get(key);
    for (const metric of Object.keys(contributions)) group.totals[metric] += contributions[metric];
    group.bills.push({
      id: bill.id, number: bill.bill_number, release: bill.release_number, date: !floor || billDate >= floor ? bill.bill_date : null,
      total: showBalance ? total : null, credit: showBalance ? credit : null,
      validated, disputed: bill.disputed === true, contributions,
      payments: (rtmOnly ? visible.filter(payment => payment.viaRtm) : visible)
        .map(({ date, amount, confirmed }) => ({ date, amount, confirmed })).sort((a, b) => b.date.localeCompare(a.date)),
    });
  }
  return [...groups.values()].sort((a, b) => a.vendor.localeCompare(b.vendor) || a.currency.localeCompare(b.currency));
}

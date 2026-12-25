// Shipping variances are advisory. This module never updates an order or starts a payment.
import { sameVendor } from './release-vendor';
import { ROUNDING_CENTS, costLine, fullBillCents, laneFigures, looksMistyped } from './order-shipping-costs';
import { GROUPS, differenceText, reasonProblem, toCents } from './shipping-cost-words';

export { looksMistyped, toCents, differenceText, reasonProblem };
export const BILL_PARTS = ['freight', 'trucking'];
export const WARNINGS_SINCE = '2026-06-01';

// Every current bill in this lane must qualify before an amount becomes official.
// A file path, a ledger payment or a payment date alone never proves a payment.
function officialBill(group, vendor, wires) {
  if (!group?.length) return { status: 'none' };
  if (group.some(b => b.shared)) return { status: 'shared' };
  if (group.some(b => b.stale || b.disputed || b.deleted_at || b.record_status !== 'active')) return { status: 'review' };
  if (group.some(b => b.validation_status !== 'validated' || !toCents(b.total_amount))) return { status: 'waiting' };
  if (group.some(b => b.currency !== 'USD')) return { status: 'other_currency' };
  const bills = group.map(b => {
    const cents = toCents(b.total_amount);
    const original = toCents(b.original_total_amount);
    return { id: String(b.id), number: String(b.bill_number || ''), vendor: String(b.vendor_name || '').trim(),
      cents, fullCents: fullBillCents(b), originalCents: original !== cents ? original : null };
  }).sort((a,b) => a.id.localeCompare(b.id));
  if (!vendor) return { status: 'vendor_unknown', bills };
  if (bills.some(b => !sameVendor(vendor, b.vendor))) return { status: 'vendor_differs', bills };
  const states = bills.map(b => wires?.get(b.id));
  // A bill from an account statement keeps only the unpaid rest as its amount. The costs are compared with the full bill, a payment with the rest.
  const cents = bills.reduce((sum,b) => sum + b.fullCents, 0);
  const dueCents = bills.reduce((sum,b) => sum + b.cents, 0);
  // AJH (Max 24 Dec 2026): a person validated this bill, so its amount is compared even when its file is missing. The
  // payment side stays as strict as before: without the file it is never "verified".
  const missing = states.filter(w => w?.document !== 'present');
  if (missing.length) return { status: 'no_document', bills, cents, dueCents, fileState: missing.some(w => w?.document === 'missing_file') ? 'missing_file' : 'unavailable' };
  return { status: 'official', bills, cents, dueCents, states };
}

function paidState(bill) {
  const states = bill.states;
  if (!states) return { status: bill.fileState || null, cash: null, credits: null };
  const unknown = { status: 'unavailable', cash: null, credits: null };
  if (states.some(w => w.status === 'unmatched')) return { ...unknown, status: 'unmatched' };
  if (states.some(w => !['verified','credited','partial','no_wire'].includes(w.status) ||
    toCents(w.verified) == null || toCents(w.credited) == null)) return unknown;
  const cash = states.reduce((s,w) => s + toCents(w.verified), 0);
  const credits = states.reduce((s,w) => s + toCents(w.credited), 0);
  const settled = states.every(w => ['verified','credited'].includes(w.status));
  if (cash + credits > bill.dueCents || (settled && cash + credits !== bill.dueCents)) return { ...unknown, status: 'unmatched' };
  const status = settled ? (cash ? 'verified' : 'credited') : (cash ? 'partly' : 'no_wire');
  return { status, cash: cash || null, credits };
}

// Pure comparison for one account-visible set of loads. Each row carries only the
// unique invoice's terms, and a freshly checked group of bills for each lane.
export function billEstimateWarnings(rows, wires, fingerprintFor) {
  const open = [];
  for (const row of rows) {
    for (const part of BILL_PARTS) {
      const figures = laneFigures(row, part);
      if (!figures) continue;
      const { payer, estimateSource, expectedCents: estimateCents, typedCents, typedShared, company: vendor } = figures;
      const group = row.matched[part];
      const bill = officialBill(group, vendor, wires);
      const billCents = bill.cents ?? null;
      const { status: paidStatus, cash: paidCents, credits: creditCents } = paidState(bill);
      const differences = [];
      const compare = (kind, actual, expected) => {
        if (actual != null && expected != null && actual !== expected) differences.push({ kind, cents: actual - expected });
      };
      if (bill.status === 'vendor_differs') differences.push({ kind: 'vendor_differs', billVendor: [...new Set(bill.bills.map(b => b.vendor))].join(', '), sipVendor: vendor });
      if (billCents === null) compare('typed_vs_estimate', typedCents, estimateCents);
      compare('bill_vs_estimate', billCents, estimateCents);
      compare('bill_vs_typed', billCents, typedCents);
      const mistyped = looksMistyped(typedCents, billCents ?? estimateCents);
      for (const d of differences) if (mistyped && ['typed_vs_estimate','bill_vs_typed'].includes(d.kind)) d.mistyped = true;
      if (paidStatus === 'verified' && creditCents > 0 && bill.dueCents === bill.cents) {
        compare('cash_vs_estimate', paidCents, estimateCents);
        compare('cash_vs_typed', paidCents, typedCents);
      }
      if (paidStatus === 'unmatched') differences.push({ kind: 'wire_unmatched' });
      if (!differences.length) continue;
      const key = [row.source, row.release_key, part].join(':');
      // Include supporting facts even for a line whose bill nobody checked. No document paths
      // or bank identifiers are sent to the client.
      const evidence = group.map(b => [b.id,b.bill_number,b.vendor_name,b.total_amount,b.original_total_amount,
        b.validation_status,b.record_status,b.currency,b.disputed,b.stale,b.shared,wires?.get(String(b.id))])
        .sort((a,b) => String(a[0]).localeCompare(String(b[0])));
      const fingerprint = fingerprintFor(JSON.stringify([key, row.order_id, row.day, row.terms?.invoice_id, payer,
        vendor, estimateSource, estimateCents, typedCents, typedShared, bill.status, evidence]));
      const reviewable = !group.some(b => wires?.get(String(b.id))?.status === 'unavailable');
      open.push({ key, fingerprint, reviewable, rowId: row.id, part, release: row.release_number || row.release_key,
        bills: bill.bills || [], billStatus: bill.status, estimateSource, estimateCents,
        typedCents, typedShared, billCents, paidCents, creditCents, paidStatus, differences, shipDate: row.day,
        // a slip in the typed amount must not outrank real money once the bill is in
        biggestCents: Math.max(0, ...differences.filter(d => !(d.mistyped && d.kind === 'bill_vs_typed')).map(d => Math.abs(d.cents || 0))) });
    }
  }
  return open.sort((a,b) => b.biggestCents-a.biggestCents || a.key.localeCompare(b.key));
}

// The open warnings as the lines a person works on: orders on one bill are one line. Each line keeps its warnings (key + fingerprint), so
// "leave it as it is" answers all of them. A line whose only question was "who paid the extra" goes away once that is answered.
export function warningLines(warnings, ctx, optsFor) {
  const lines = [];
  const seen = new Map();
  for (const w of warnings) {
    const line = costLine(ctx.rows.get(w.rowId), w.part, ctx, optsFor(w));
    const id = line.loads.map(l => l.release + ':' + l.part).join('|');
    const item = { key: w.key, fingerprint: w.fingerprint, reviewable: w.reviewable };
    if (seen.has(id)) { seen.get(id).items.push(item); continue; }
    if (line.group === 'charged' && line.answer) continue;
    line.items = [item];
    if (line.group === 'ok') {
      // only rounding is left (1,500 typed for a bill of 1,500.25): nothing for a person to do
      if (w.differences.every(d => d.kind === 'bill_vs_typed' && Math.abs(d.cents) <= ROUNDING_CENTS)) continue;
      line.group = 'look';
      line.sentence = w.differences.map(differenceText).join('. ') + '.';
    }
    line.size = Math.abs(line.differenceCents ?? ((line.typedCents ?? 0) - (line.expectedCents ?? 0)));
    seen.set(id, line);
    lines.push(line);
  }
  const place = line => GROUPS.findIndex(g => g.id === line.group);
  return lines.sort((a,b) => place(a)-place(b) || b.size-a.size || a.key.localeCompare(b.key));
}

// Shipping variances are advisory. This module never updates an order or starts a payment.
import { sameVendor } from './release-vendor';
import { payerOf, priceOf } from './invoice-who-pays';

export const BILL_PARTS = ['freight', 'trucking'];
export const PART_LABEL = { freight: 'Freight forwarder', trucking: 'Trucker' };
export const WARNINGS_SINCE = '2026-06-01';

export function toCents(value) {
  if (value == null || !/^\d+(?:\.\d{1,2})?$/.test(String(value).trim())) return null;
  const cents = Math.round(Number(value) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

export function reasonProblem(reason) {
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (text.length < 3) return 'Write a reason of at least 3 characters.';
  if (text.length > 500) return 'Keep the reason within 500 characters.';
  return null;
}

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
      cents, originalCents: original !== cents ? original : null };
  }).sort((a,b) => a.id.localeCompare(b.id));
  if (!vendor) return { status: 'vendor_unknown', bills };
  if (bills.some(b => !sameVendor(vendor, b.vendor))) return { status: 'vendor_differs', bills };
  const states = bills.map(b => wires?.get(b.id));
  const cents = bills.reduce((sum,b) => sum + b.cents, 0);
  // AJH (Max 24 Dec 2026): a person validated this bill, so its amount is compared even when its file is missing. The
  // payment side stays as strict as before: without the file it is never "verified".
  const missing = states.filter(w => w?.document !== 'present');
  if (missing.length) return { status: 'no_document', bills, cents, fileState: missing.some(w => w?.document === 'missing_file') ? 'missing_file' : 'unavailable' };
  return { status: 'official', bills, cents, states };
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
  if (cash + credits > bill.cents || (settled && cash + credits !== bill.cents)) return { ...unknown, status: 'unmatched' };
  const status = settled ? (cash ? 'verified' : 'credited') : (cash ? 'partly' : 'no_wire');
  return { status, cash: cash || null, credits };
}

// The warehouse's own typed amount is only tentative. More than 1.5 times, or less than half, of what it is compared with
// is said to look mistyped (a dropped decimal point: 15000 for 1,500.00).
export function looksMistyped(typed, expected) {
  return !!typed && !!expected && (typed * 2 > expected * 3 || typed * 2 < expected);
}

// Pure comparison for one account-visible set of loads. Each row carries only the
// unique invoice's terms, and a freshly checked group of bills for each lane.
export function billEstimateWarnings(rows, wires, fingerprintFor, canOpenBills = false) {
  const open = [];
  for (const row of rows) {
    for (const part of BILL_PARTS) {
      const payer = payerOf(row.terms, part);
      if (payer === 'customer') continue;
      const price = payer === 'ktc' ? toCents(priceOf(row.terms, part)) : null;
      const estimateSource = price != null ? 'Invoice' : 'Warehouse';
      const estimateCents = price ?? (toCents(row[part + '_estimate']) || null);
      const typedCents = toCents(row[part + '_final']) || null;
      const typedShared = !!typedCents && (row.flags || []).includes(part + '_wire_shared_by_several_orders');
      const vendor = String((part === 'freight' ? row.freight_forwarder : row.trucker_name) || '').trim();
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
      if (paidStatus === 'verified' && creditCents > 0) {
        compare('cash_vs_estimate', paidCents, estimateCents);
        compare('cash_vs_typed', paidCents, typedCents);
      }
      if (paidStatus === 'unmatched') differences.push({ kind: 'wire_unmatched' });
      if (!differences.length) continue;
      const bills = bill.bills || [];
      // A pending bill can be opened for review without counting it as an official amount.
      // Old matches and out-of-window placeholders must never become navigation targets.
      const billLinks = canOpenBills ? group
        .filter(b => b.id && !b.stale && !b.deleted_at && b.record_status === 'active')
        .map(b => ({ id: b.id, number: String(b.bill_number || ''), vendor: String(b.vendor_name || '').trim() })) : [];
      const order = row.order_id && row.source && row.release_number
        ? { id: row.order_id, source: row.source, release: String(row.release_number).trim() } : null;
      const key = [row.source, row.release_key, part].join(':');
      // Include supporting facts even for a tentative warning. No document paths
      // or bank identifiers are sent to the client.
      const evidence = group.map(b => [b.id,b.bill_number,b.vendor_name,b.total_amount,b.original_total_amount,
        b.validation_status,b.record_status,b.currency,b.disputed,b.stale,b.shared,wires?.get(String(b.id))])
        .sort((a,b) => String(a[0]).localeCompare(String(b[0])));
      const fingerprint = fingerprintFor(JSON.stringify([key, row.order_id, row.day, row.terms?.invoice_id, payer,
        vendor, estimateSource, estimateCents, typedCents, typedShared, bill.status, evidence]));
      const reviewable = !group.some(b => wires?.get(String(b.id))?.status === 'unavailable');
      open.push({ key, fingerprint, reviewable, part, partLabel: PART_LABEL[part], release: row.release_number || row.release_key,
        customer: row.customer_name || '', vendor, bills, billLinks, order, billStatus: bill.status, estimateSource, estimateCents,
        typedCents, typedShared, billCents, paidCents, creditCents, paidStatus, differences, shipDate: row.day,
        // a slip in the tentative entry must not outrank real money once the bill is in
        biggestCents: Math.max(0, ...differences.filter(d => !(d.mistyped && d.kind === 'bill_vs_typed')).map(d => Math.abs(d.cents || 0))) });
    }
  }
  return open.sort((a,b) => b.biggestCents-a.biggestCents || a.key.localeCompare(b.key));
}

export function centsText(cents) {
  if (cents === null || cents === undefined) return '—';
  const n = Math.abs(Number(cents) || 0);
  return '$' + Math.floor(n / 100).toLocaleString('en-US') + '.' + String(n % 100).padStart(2, '0');
}

export function differenceText(d) {
  const amount = centsText(d.cents) + (d.cents > 0 ? ' over' : ' under');
  if (d.kind === 'typed_vs_estimate') return 'The tentative amount is ' + amount + ' the estimate' + (d.mistyped ? ' — it looks mistyped, check it in the Warehouse' : '');
  if (d.kind === 'bill_vs_estimate') return 'Official bill is ' + amount + ' the estimate';
  if (d.kind === 'cash_vs_estimate') return 'Verified cash paid is ' + amount + ' the estimate';
  if (d.kind === 'cash_vs_typed') return 'Verified cash paid is ' + amount + ' the tentative amount';
  if (d.kind === 'vendor_differs') return 'The bill is from ' + (d.billVendor || 'another vendor') + ', but Shipping in Process names ' + (d.sipVendor || 'another vendor') + ' — check which one did the job (the bill is not counted until they match)';
  if (d.kind === 'wire_unmatched') return 'The wire does not match the official bill — check it in Wires';
  if (d.mistyped) return 'The tentative amount looks mistyped: it is ' + centsText(d.cents) + (d.cents > 0 ? ' under' : ' over') + ' the bill — correct it in the Warehouse';
  return 'Official bill is ' + amount + ' the tentative amount';
}

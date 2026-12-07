// Lower a bill's amount during validation when the vendor agreed (Max, 7 Dec 2026: "we are billed and we argue with vendor and they
// decrease price ... without needing to get a new invoice our user should be able to decrease the amount of the bill and signoff on
// it ... you will use the new amount entered as a valid cost from vendor"; "13 — 1 person"). The person validating signs it off; no
// second signature. The bill keeps its ORIGINAL invoiced amount on file; its lines get one "Agreed reduction" line so they still add up.
// Pure rules (the route and the tests use the same ones). SWC-safe: var + string concatenation.

export var REASON_MIN = 10;
export var CONTACT_MIN = 3;
export var SQL_MISSING_AR = 'Lowering a bill needs the database update sql/bill-agreed-reduction.sql. Nothing was changed.';

export function toCents(v) {
  var s = String(v == null ? '' : v).replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) { return null; }
  var c = Math.round(Number(s) * 100);
  return Number.isFinite(c) ? c : null;
}
function money(c) { var n = c / 100; return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

// does the request ask for a lowered amount at all?
export function wantsReduction(input) { return !!(input && typeof input === 'object' && String(input.amount == null ? '' : input.amount).trim()); }

// bill = { total_amount, original_total_amount, bill_type, validation_status }; held = cents already paid + held on open wires
// → { error } | { same: true } (already lowered to exactly this amount — a retry) | { newCents, cutCents, originalCents, reason, contact }
export function checkAgreedReduction(bill, input, heldCents) {
  var b = bill || {}, i = input || {};
  if (String(b.bill_type || '').toLowerCase().indexOf('credit') === 0) { return { error: 'A credit note is not lowered — record the vendor’s credit instead.' }; }
  if (b.validation_status === 'validated') { return { error: 'This bill is already validated — reopen its validation first, then lower the amount.' }; }
  var cur = toCents(b.total_amount);
  var want = toCents(i.amount);
  if (want == null || want <= 0) { return { error: 'Type the amount the vendor agreed to, in dollars and cents (more than $0).' }; }
  var orig = toCents(b.original_total_amount);
  if (orig != null && want === cur) { return { same: true }; }
  if (cur == null) { return { error: 'The bill has no amount to lower.' }; }
  if (want >= cur) { return { error: 'The agreed amount must be LOWER than the bill (' + money(cur) + '). A higher amount needs a new invoice from the vendor.' }; }
  var held = Math.max(0, Number(heldCents) || 0);
  if (want < held) { return { error: 'The agreed amount cannot go below what is already paid or on an open wire (' + money(held) + ').' }; }
  var reason = String(i.reason || '').trim();
  if (reason.length < REASON_MIN) { return { error: 'Say why the vendor lowered it (at least a sentence) — it goes on the audit trail.' }; }
  var contact = String(i.contact || '').trim();
  if (contact.length < CONTACT_MIN) { return { error: 'Say who at the vendor agreed, and how (email or phone).' }; }
  return { newCents: want, cutCents: cur - want, originalCents: orig != null ? orig : cur, reason: reason.substring(0, 1000), contact: contact.substring(0, 300) };
}

// the line added to the bill so its lines still add up to the new amount
export function reductionLine(billId, nextLineNo, c, actorId) {
  return { bill_id: billId, line_no: nextLineNo, line_kind: 'charge', description: 'Agreed reduction — ' + c.contact + ': ' + c.reason.substring(0, 200),
    qty: 1, unit_price: -(c.cutCents / 100), amount: -(c.cutCents / 100), source: 'manual', created_by: actorId || null };
}

// "Invoiced $1,453.33 · Agreed $1,200.00 (−$253.33)" — empty when the bill was never lowered
export function agreedLabel(bill) {
  var o = toCents(bill && bill.original_total_amount), t = toCents(bill && bill.total_amount);
  if (o == null || t == null || o === t) { return ''; }
  return 'Invoiced ' + money(o) + ' · Agreed ' + money(t) + ' (−' + money(o - t) + ')';
}

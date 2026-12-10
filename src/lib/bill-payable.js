// v55.83-AFX (provisional letter) — Max, 10 Dec 2026, asked "Should paying a bill straight from a bank line also need the
// bill validated first?" and answered "Yes, block it". A bill is paid from a bank line ONLY once it is validated — the same
// rule as wires (src/lib/wire-audit.js wireReady). Client-safe: no server imports, so the screens and the route share it.
// Covers the bills route's record_payment (the All transactions bill match, the RTM / paid-through "cover bills" panel) and
// pay_bills_from_bank (Bills → Pay). It does NOT touch wires (already validated-only), sent-wire auto-matching, the super
// admin's record_past_wire, historical reconciliation records, void_payment or any stored payment.

export function bankPayReady(b) { return !!b && b.validation_status === 'validated'; }

function billWords(b) { return (b && b.vendor_name ? b.vendor_name : 'Unknown vendor') + ' bill ' + (b && b.bill_number ? b.bill_number : '(no number)'); }

// The server's refusal, in plain words. batch = several bills were ticked together (Bills → Pay from one bank line).
export function notValidatedMessage(bills, batch) {
  var list = (bills || []).filter(Boolean);
  var one = list.length <= 1;
  var names = list.map(billWords).join(', ') || 'This bill';
  return names + (one ? ' is' : ' are') + ' not validated yet. Only validated bills can be paid, from a bank line the same as on a wire (Max, 10 Dec). '
    + (batch ? 'Untick ' + (one ? 'it' : 'them') + ', or validate ' + (one ? 'it' : 'them') + ' in 🧾 Bills first. ' : 'Validate it in 🧾 Bills first, then pay it. ')
    + 'Nothing was recorded.';
}

// The short label the screens show next to an unvalidated bill they cannot pay.
export var NOT_VALIDATED_LABEL = '⛔ Not validated: validate it in 🧾 Bills first';

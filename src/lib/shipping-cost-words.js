// The words and small rules the shipping cost screens share with the server. PURE and small: no other library comes with it.
export var LANE_NAME = { freight: 'Shipping', trucking: 'Trucking' };

export function toCents(value) {
  if (value == null || !/^\d+(?:\.\d{1,2})?$/.test(String(value).trim())) { return null; }
  var cents = Math.round(Number(value) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}
export function moneyText(cents) {
  if (cents === null || cents === undefined) { return '—'; }
  var n = Math.abs(Number(cents) || 0);
  return '$' + Math.floor(n / 100).toLocaleString('en-US') + '.' + String(n % 100).padStart(2, '0');
}

// The five kinds of lines, in the order a person works on them. look = anything the five do not cover (a dispute, another currency, a payment
// that does not match): only drawn when there is one.
export var GROUPS = [
  { id: 'unchecked', title: 'The bill is here, nobody checked it', hint: 'Open the bill and check it' },
  { id: 'charged', title: 'The company charged a different amount', hint: 'Say who paid the extra' },
  { id: 'typed', title: 'Wrong amount typed in the warehouse', hint: 'The bill counts, not this number' },
  { id: 'missing', title: 'No bill in the Hub yet', hint: 'Ask the company for it' },
  { id: 'name', title: 'Wrong company name on the order', hint: 'Fix the name' },
  { id: 'look', title: 'Something else does not match', hint: 'Open the order and look' }
];

// "2,695.00 more" and how loud it is: large (from 500 more), middle (from 100 more), small, or typed (no bill yet: only the typed amount differs)
export function differenceTag(line) {
  var d = line.differenceCents;
  if (d === null) {
    if (line.billedWords !== 'Not received yet' || line.typedWrong || line.typedCents === null || line.expectedCents === null) { return null; }
    var typed = line.typedCents - line.expectedCents; // no bill: the difference is only the one typed in the warehouse
    return typed ? { text: moneyText(typed) + (typed > 0 ? ' more' : ' less'), tone: 'typed' } : null;
  }
  if (!d) { return { text: 'No difference', tone: 'small' }; }
  return { text: moneyText(d) + (d > 0 ? ' more' : ' less'), tone: d >= 50000 ? 'large' : d >= 10000 ? 'middle' : 'small' };
}

export function reasonProblem(reason) {
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (text.length < 3) return 'Write a reason of at least 3 characters.';
  if (text.length > 500) return 'Keep the reason within 500 characters.';
  return null;
}

// The words kept with a line somebody left as it was (the history of the super admin).
export function differenceText(d) {
  const amount = moneyText(d.cents) + (d.cents > 0 ? ' more' : ' less');
  if (d.kind === 'typed_vs_estimate') return 'Typed in the warehouse: ' + amount + ' than expected';
  if (d.kind === 'bill_vs_estimate') return 'Billed: ' + amount + ' than expected';
  if (d.kind === 'cash_vs_estimate') return 'Paid: ' + amount + ' than expected';
  if (d.kind === 'cash_vs_typed') return 'Paid: ' + amount + ' than typed in the warehouse';
  if (d.kind === 'vendor_differs') return 'The bill is from ' + (d.billVendor || 'another company') + ', the order says ' + (d.sipVendor || 'another company');
  if (d.kind === 'wire_unmatched') return 'The payment does not match the bill';
  return 'Billed: ' + amount + ' than typed in the warehouse';
}

// v55.83-AHR (Max 13 Dec 2026: "Everything should be all consistent across the board ... If I match something in the KTC
// transaction, it updates in the tax portal" + "partially categorized should still show up under uncategorized ... so money
// doesn't get lost") — ONE answer to "where did this bank line's money go", used by KTC transactions (row chip, match popup,
// Uncategorized button), the Tax portal and Customers & balances. Client-safe: no server imports.
//
// The pieces of a line (all in dollars, never negative):
//   applied     = everything placed: invoice payments + bill payments + open customer credits + money parked as uncategorized
//   parked      = the part parked as UNCATEGORIZED (an open unapplied deposit) — placed, but still needs a home
//   credit_held = the part kept as an open customer credit (the extra a customer paid) — placed, held for that customer
// A credit later put on an invoice becomes an invoice payment on the same deposit, so nothing is counted twice.

function n2(x) { var v = Number(x); return isFinite(v) ? Math.round(v * 100) / 100 : 0; }

export var CENT = 0.005;

// The state of one line: none (nothing placed piecewise) / partial (some placed, some not) / full / over (placed more than it is).
export function placedState(t) {
  t = t || {};
  var amount = n2(t.amount);
  var applied = Math.max(0, n2(t.applied));
  var parked = Math.max(0, n2(t.parked));
  var credit = Math.max(0, n2(t.credit_held));
  var left = n2(amount - applied);
  var state = applied <= CENT ? 'none' : left > CENT ? 'partial' : left < -CENT ? 'over' : 'full';
  return { amount: amount, applied: applied, parked: parked, credit: credit, placed: n2(applied - parked), left: left > CENT ? left : 0,
    over: left < -CENT ? n2(-left) : 0, state: state };
}

// Uncategorized = money that still needs a home: a line with no category / match / transfer at all, OR any line with money
// parked as uncategorized, OR a line only partly placed. A transfer never counts. Pending lines follow the old rule.
export function needsPlacing(t) {
  t = t || {};
  if (t.transfer) { return false; }
  if (!t.classification && !t.matched) { return true; }
  if (t.pending) { return false; }
  var s = placedState(t);
  return s.parked > CENT || s.state === 'partial';
}

// How much of the line still needs a home (for the Uncategorized total).
export function unplacedAmount(t) {
  t = t || {};
  if (t.transfer) { return 0; }
  var s = placedState(t);
  if (!t.classification && !t.matched && s.state === 'none') { return s.amount; }
  return n2(s.parked + s.left);
}

// One plain sentence for a line, e.g. "$600.00 on invoices · $400.00 credit held for FIXTURE CO".
function money(v) { return '$' + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
export function placedWords(t) {
  var s = placedState(t); var bits = [];
  if (s.placed - s.credit > CENT) { bits.push(money(s.placed - s.credit) + ((t && t.direction === 'out') ? ' on bills' : ' on invoices')); }
  if (s.credit > CENT) { bits.push(money(s.credit) + ' credit held for ' + ((t && t.credit_for) || 'the customer')); }
  if (s.parked > CENT) { bits.push(money(s.parked) + ' parked as uncategorized'); }
  if (s.left > CENT) { bits.push(money(s.left) + ' not placed'); }
  if (s.over > CENT) { bits.push('over by ' + money(s.over) + ' — more payments and credits than the money'); }
  return bits.join(' · ');
}

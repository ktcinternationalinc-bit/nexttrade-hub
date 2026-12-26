// One bill on one line (Max, 24 Dec 2026: "make this more cleaner and precise and professional looking ... especially that middle part with
// all those buttons"). Pure, no screen code: which buttons a bill has, which ONE of them stands on the line, and the words of its columns.
// The conditions are the ones the buttons always had; only the place of a button changed. Nothing here decides a right: the server does.
import { niceDate } from './audit-words';

function owed(b) { return b.open > 0.005; }
// "🚚 Trucking" → "Trucking", "⬅ Inbound" → "Inbound": the words without the little pictures
export function plainWord(s) { return String(s || '').replace(/^[^A-Za-z]+|[^A-Za-z)]+$/g, ''); }

// x: { canManage, payNt (a validated open NexTrade bill), hasPayment (a payment that is not undone), canWrite (Messages is on for this person) } → the buttons, in the order they stand
export function billActions(b, x) {
  var m = !!(x && x.canManage); var active = b.record_status === 'active'; var out = [];
  if (m && b.disputed === true) { out.push('resolve'); }
  if (m && active && b.validation_status !== 'validated') { out.push('validate'); }
  if (m && b.bank_payment_eligible && active && owed(b)) { out.push('pay'); }
  if (x && x.payNt) { out.push('pay_nt'); }
  if (m && active) { out.push('edit'); }
  if (m) { out.push('duplicate'); }
  if (m && active && b.disputed !== true) { out.push('dispute'); }
  if (m && active && b.validation_status === 'validated') { out.push('reopen'); }
  if (m && x.hasPayment) { out.push('undo_pay'); }
  out.push('history');
  if (x && x.canWrite) { out.push('message'); } // v55.83-AKR
  if (m && active) { out.push('void'); }
  if (m && b.record_status !== 'deleted') { out.push('delete'); }
  return out;
}
// the two that take a bill away stand apart, at the far right of the bar
export var APART = ['void', 'delete'];

// the one button on the line: the next step of this bill. None when there is nothing to do (paid, void) or when it is already on a wire.
export function mainAction(b, actions) {
  if (b.record_status !== 'active') { return null; }
  var order = b.disputed === true ? ['resolve'] : b.validation_status !== 'validated' ? ['validate'] : b.wire_state ? [] : ['pay_nt', 'pay'];
  return order.filter(function (k) { return actions.indexOf(k) >= 0; })[0] || null;
}
// every other button, in the bar that opens with View: { left, right }. Main + left + right is always the full list.
export function barActions(actions, main) {
  var rest = actions.filter(function (k) { return k !== main; });
  return { left: rest.filter(function (k) { return APART.indexOf(k) < 0; }), right: rest.filter(function (k) { return APART.indexOf(k) >= 0; }) };
}

// the solid block in the Status column
var STATUS = { OPEN: ['open', 'Not paid'], PARTIAL: ['part', 'Part paid'], PAID: ['paid', 'Paid'], VOID: ['void', 'Void'], DISPUTED: ['bad', 'Disputed'] };
export function onWire(b) { return !!(b.wire_state && (b.status === 'OPEN' || b.status === 'PARTIAL')); }
export function statusBlock(b) {
  if (onWire(b)) { return { tone: 'wire', text: 'On a wire' }; }
  var s = STATUS[b.status] || ['void', String(b.status || 'Unknown')];
  return { tone: s[0], text: s[1] };
}
// under it: where that wire is, and how much of the bill is on it when it is not all of it
export function wireLine(b, money) {
  if (!onWire(b)) { return null; }
  var w = b.wire_state;
  return { step: w.state === 'ready' ? 'Ready' : w.state === 'sent' ? 'Sent' + (w.sent_date ? ' ' + niceDate(w.sent_date) : '') : 'Being prepared', wire: w.wire, payee: w.payee || null,
    part: w.amount < (Number(b.open) || 0) - 0.005 ? '$' + money(w.amount) + ' of $' + money(b.open) : null };
}
// validation in words. "Validated" is not repeated under a wire (only a validated bill goes on one); a bill that is NOT validated is always said.
export function validationLine(b, payrollRule) {
  if (b.record_status !== 'active') { return null; }
  if (b.validation_status === 'validated') { return onWire(b) ? null : { tone: 'good', text: payrollRule ? '✓ Validated by the payroll rule' : '✓ Validated' }; }
  return { tone: 'todo', text: b.validation_draft && b.validation_draft.at ? 'Validation started' : 'Not validated' };
}
export function priceLine(b) {
  if (b.price_check_status === 'flagged') { return b.price_resolved_note ? { tone: 'good', text: 'Price resolved' } : { tone: 'bad', text: 'Price check' }; }
  return b.price_check_status === 'ok' && b.record_status === 'active' && b.validation_status !== 'validated' ? { tone: 'good', text: 'Prices OK' } : null;
}

// "Due Dec 20, 2026" and, when it is late, by how many days
export function dueLine(b, today) {
  if (!b.due_date) { return { text: 'No due date', late: null }; }
  var isLate = b.record_status === 'active' && owed(b) && b.due_date < today;
  var days = isLate ? Math.round((Date.parse(String(b.due_date).substring(0, 10)) - Date.parse(today)) / -86400000) : 0;
  return { text: 'Due ' + niceDate(b.due_date), late: isLate ? days + (days === 1 ? ' day late' : ' days late') : null };
}

// the quiet line under the vendor name. w: { category, type, direction (words), categoryTitle, typeTitle, directionTitle }
export function vendorFacts(b, w) {
  var out = []; var active = b.record_status === 'active';
  var noType = !b.bill_type && active && b.validation_status !== 'validated'; var noCat = !b.category;
  if (w.category) { out.push({ text: w.category, title: w.categoryTitle }); }
  if (w.type && w.type !== w.category) { out.push({ text: w.type, title: w.typeTitle }); }
  var clash = noCat && b.category_source === 'rule_conflict';
  if (noType) { out.push({ text: noCat && !clash ? 'Type and category not set' : 'Type not set', tone: 'todo', title: 'The type is picked at validation' }); }
  if (clash) { out.push({ text: 'Category rules disagree', tone: 'todo', title: 'Bill category rules disagree for this bill (or the rule would count it twice) — pick the category by hand' }); }
  else if (noCat && active && !noType) { out.push({ text: 'No category' }); }
  if (w.direction) { out.push({ text: w.direction, title: w.directionTitle }); }
  if (b.paid_via) { out.push({ text: 'via ' + b.paid_via, title: 'Another company pays this. It stays out of what-we-owe and cash forecasts; link it to the payment you send that company (All Transactions → 🔗 → 🏢)' }); }
  if (!b.attachment_path) { out.push({ text: 'No file' }); }
  return out;
}

// the box "Advances and funds": what the Advances panel read. One hidden balance = no total, never a total that leaves it out.
export function heldLine(data, err, money) {
  if (!data) { return err ? 'Could not be read' : 'Loading…'; }
  var ps = data.parties || [];
  if (ps.some(function (p) { return p.advance == null; })) { return 'Balance hidden for you'; }
  return '$' + money(Math.round(ps.reduce(function (a, p) { return a + Number(p.advance || 0); }, 0) * 100) / 100) + ' in advances';
}

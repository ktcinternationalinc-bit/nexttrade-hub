// v55.83-AKM — a message about an order, ready to send. Max 26 Dec 2026, on the page of an alert: "I should have option to open a message.
// With title of this shipment as subject that I can update. But the message has the issues stated in body automatically. User can add to
// message if needed. Should start with Please advise on this matter."
// orderMessage(f) = { slot, subject, text } for New conversation in Messages. f = { report, point (pointNow of order-point.js, or null),
// when (the alert's own words about the date), load (the load date in words), late (the load date is over and it did not ship) }. Pure. SWC-safe: var + string concatenation only.
import { CHAT_LINE_MAX, cleanSubject, orderLinkLine } from './chats';

export var ADVISE = 'Please advise on this matter.';
export var LATE_SAY = 'The load date has passed, but the order is not marked Shipped.'; // v55.83-AKP: problem-check.js finds the issue by this sentence

export function orderMessage(f) {
  var F = f || {}; var r = F.report || {}; var p = F.point || null; var still = p && p.state !== 'done' ? p : null;
  var name = 'Order ' + String(r.release_number || r.id || '');
  var who = [r.customer, r.country].filter(Boolean).map(function (x) { return ' · ' + String(x).trim(); }).join('');
  var now = [r.stage_label ? 'Status now: ' + r.stage_label + '.' : '', F.load ? 'Load date: ' + F.load + '.' : ''].filter(Boolean).join(' ');
  // what the alert says; without an alert, what the order itself still needs; an alert that is finished has no issue left
  var late = F.late && !(still && still.key === 'shipped') ? LATE_SAY : '';
  var say = still ? still.say + (F.when ? ' ' + F.when : '') : !p && r.next_action ? 'Next step: ' + String(r.next_action).replace(/\.?$/, '.') : '';
  var open = still ? (still.still || []).map(function (i) { return i.label; }) : !p && Array.isArray(r.outstanding) ? r.outstanding : [];
  function write(n) {
    var list = open.slice(0, n).map(function (x) { return '- ' + x; });
    if (open.length > n) { list.push('- and ' + (open.length - n) + ' more, on the order itself'); }
    return [ADVISE, name + who + (now ? '\n' + now : ''), [late, say].filter(Boolean).join('\n'), list.length ? 'Still missing (' + open.length + '):\n' + list.join('\n') : '', orderLinkLine(r.id)].filter(Boolean).join('\n\n');
  }
  var n = Math.min(open.length, 30); var text = write(n);
  while (n > 0 && text.length > CHAT_LINE_MAX - 300) { n--; text = write(n); } // room to add words, and the link is never cut off
  return { slot: 'order:' + String(r.id || ''), subject: cleanSubject(name + (r.customer ? ' · ' + r.customer : '')), text: text };
}

// v55.83-AKR — a message about a bill, ready to send. Max 26 Dec 2026, on a bill with a price problem: "I should also be able to send a message
// directly from one of these issues ... in regards to that error, right from there. The same way the other one was done" (order-message.js).
// billMessage(f) = { slot, subject, text } for New conversation in Messages. f = { bill, note (what the work feed says about it), issues: what
// the Hub found on it, in words, extra: { extraCents, estimateCents } while nobody said who paid it, day(v) = a date in words }.
// Pure. SWC-safe: var + string concatenation only.
import { CHAT_LINE_MAX, cleanSubject, billLinkLine } from './chats';
import { ADVISE } from './order-message';
import { centsText, toCents } from './bill-extra';

// problem-check.js finds the issue by these two sentences
export var NOT_VALIDATED_SAY = 'The bill is not validated yet.';
export var EXTRA_SAY = 'Nobody has said yet who paid the extra.';

function t(v) { return String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim(); }
export function billMessage(f) {
  var F = f || {}; var b = F.bill || {}; var day = F.day || String; var active = !b.record_status || b.record_status === 'active';
  var name = t(b.bill_number) ? 'Bill ' + t(b.bill_number) : 'Bill without a number';
  var ref = t(b.release_number) ? 'release ' + t(b.release_number) : t(b.other_reference) ? 'reference ' + t(b.other_reference) : '';
  var total = toCents(b.total_amount); var open = toCents(b.open);
  var facts = [total !== null ? 'Amount: ' + centsText(total) + '.' : '', b.bill_date ? 'Bill date: ' + day(b.bill_date) + '.' : '',
    !active ? '' : open !== null && total !== null && open < total ? (open > 0 ? 'Still open: ' + centsText(open) + '.' : 'Paid.') : 'Not paid.'].filter(Boolean).join(' ');
  var found = [t(F.note)].concat((F.issues || []).map(t)).filter(function (x, i, l) { return x && l.indexOf(x) === i; });
  var pending = active && b.validation_status !== 'validated';
  function write(n, long) {
    var list = found.slice(0, n).map(function (x) { return '- ' + (x.length > long ? x.substring(0, long - 1).trim() + '…' : x); });
    if (found.length > n) { list.push('- and ' + (found.length - n) + ' more, on the bill itself'); }
    return [ADVISE, name + ' · ' + t(b.vendor_name) + (ref ? ' · ' + ref : '') + (facts ? '\n' + facts : ''), list.length ? 'What is wrong:\n' + list.join('\n') : '',
      [active && F.extra ? centsText(F.extra.extraCents) + ' above the estimate of ' + centsText(F.extra.estimateCents) + '. ' + EXTRA_SAY : '', pending ? NOT_VALIDATED_SAY : ''].filter(Boolean).join('\n'), billLinkLine(b.id)].filter(Boolean).join('\n\n');
  }
  var n = Math.min(found.length, 12); var text = write(n, 300);
  while (n > 0 && text.length > CHAT_LINE_MAX - 300) { n--; text = write(n, 300); } // room to add words, and the link is never cut off
  return { slot: 'bill:' + t(b.id), subject: cleanSubject(name + ' · ' + t(b.vendor_name)), text: text };
}

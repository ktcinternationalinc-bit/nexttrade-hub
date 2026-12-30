// A message about an invoice, ready to send. Max 30 Dec 2026, looking at an invoice: "I should also be able to send a message. There should be a
// send a message for this invoice that will link that invoice to the message." The same way as an order (order-message.js) and a bill.
// invoiceMessage(f) = { slot, subject, text } for New conversation in Messages. f = { invoice, customer }.
// The number, the customer and the door, no amount: whoever gets the message sees the figures only when that person may open invoices.
// Pure. SWC-safe: var + string concatenation only.
import { cleanSubject, invoiceLinkLine } from './chats';
import { ADVISE } from './order-message';

function t(v) { return String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim(); }
// "Invoice INVOICE 9001" would read badly: the word stands once, and always as "Invoice", because that is how a phone alert finds where the name of
// the customer begins and leaves it out (phoneSubject in chats.js)
export function invoiceName(inv) { var n = t(inv && inv.invoice_number); return !n ? 'Invoice without a number' : /^invoice\b/i.test(n) ? 'Invoice' + n.slice(7) : 'Invoice ' + n; }
export function invoiceMessage(f) {
  var F = f || {}; var inv = F.invoice || {}; var who = t(F.customer); var name = invoiceName(inv);
  var title = name + (who && who !== '—' ? ' · ' + who : '');
  return { slot: 'invoice:' + t(inv.id), subject: cleanSubject(title), text: [ADVISE, title, invoiceLinkLine(t(inv.id))].join('\n\n') };
}

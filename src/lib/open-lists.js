// v55.83-AKZ — the daily lists of work that is still open: the rules and the words, with no browser and no database in them (shared by the
// screen and the server). Max 26 Dec 2026: "those 19 other orders, he has to get those alerts ... he still has to get it if it's still
// happening, if it's still open"; "an alert for any invoices on the Egypt side ... that have not been attached to transactions ... Just one
// alert per day"; "any new bills from the previous day ... that have not been validated ... Just for one reminder. And it should list the bills".
//   own_...   everything that is still open for one of the owner's own alerts, every day but Sunday, until it is done
//   egypt     Egypt invoices with no transaction attached, every day (Egypt works on Sundays); never on one list with US records
//   bills     vendor bills entered the day before that are not validated yet
//   bills_old v55.83-AMQ: all the older bills that are still not validated (Max 30 Dec 2026: "It should be two separate lists. The new ones that were
//             entered yesterday and the old ones that have still yet to be validated"); a bill stays on it until it is validated
//   messages  v55.83-ALI: the messages that wait for an answer of the person who opens it, every day but Sunday (message-morning-server.js)
// One alert per list, person and day. The phone says how many and never a customer, a vendor or an amount: those are read in the Hub.
// SWC-safe: var + string concatenation only.
import { OPEN_LISTS, OPEN_LINK, isRecordId, personName } from './phone-alerts';
import { NOTS } from './own-alerts';
import { addDays, dayOf, daysBetween, isSunday, dueWords } from './ticket-reminders';

export function openListOf(kind) { return OPEN_LISTS[kind] || ''; }
export function isOwnList(list) { return /^own_[a-z0-9]{6,12}$/.test(String(list || '')); }
export var MESSAGES_LIST = 'messages';
export var OLD_BILLS_LIST = 'bills_old'; // v55.83-AMQ
export var MINE_LIST = 'mine'; // v55.83-AMQ: not a list of this file: the one list (one-list.js)
export function isOpenList(list) { return list === 'egypt' || list === 'bills' || list === OLD_BILLS_LIST || list === MESSAGES_LIST || isOwnList(list); }
// <hub>/?list=egypt → 'egypt', or ''
export function openLink(url) { var m = String(url || '').match(OPEN_LINK); return m ? m[1].toLowerCase() : ''; }
export function openLinkOf(list) { return '/?list=' + list; }
// names one list of one day, so it never rings twice
export function openMark(list, day) { return 'list:' + list + ':' + day; }

// a bill that waits to be validated: not disputed (somebody works on it), and no payroll
function waits(b, payroll) { return !(!b || !b.id || b.validation_status === 'validated' || b.disputed === true || !payroll || payroll[b.id]); }
// ── new bills
// "The previous day": on a Monday that is Saturday and Sunday, because no list goes out on a Sunday. { from, to } = the first and the last day.
export function billDays(today) { var y = addDays(today, -1); return { from: isSunday(y) ? addDays(y, -1) : y, to: y }; }
export function daysWords(d) { return d.from === d.to ? dueWords(d.to) : dueWords(d.from) + ' and ' + dueWords(d.to); }
// bills = active ones that are not validated; payroll = { bill id: true }, for the super admin only; etDay(iso) → the Eastern day of a moment
export function newBills(bills, payroll, today, etDay) {
  var d = billDays(today);
  return (bills || []).filter(function (b) {
    if (!waits(b, payroll)) { return false; }
    var day = b.created_at ? etDay(b.created_at) : '';
    return day >= d.from && day <= d.to;
  }).sort(function (a, b) { return Date.parse(b.created_at) - Date.parse(a.created_at) || String(a.id).localeCompare(String(b.id)); });
}

// The other half: every bill of before those days that is still not validated, the newest first. Disputed ones wait for the vendor; payroll is for the super admin only.
export function oldBills(bills, payroll, today, etDay) {
  var d = billDays(today);
  return (bills || []).filter(function (b) {
    if (!waits(b, payroll)) { return false; }
    var day = b.created_at ? etDay(b.created_at) : ''; return !day || day < d.from;
  }).sort(function (a, b) { return Date.parse(b.created_at) - Date.parse(a.created_at) || String(a.id).localeCompare(String(b.id)); });
}

// ── Egypt invoices
// A line of the Egypt treasury that is its own money: not the copy of another line, not the note that a bank line was confirmed (the same
// rule as the invoice page itself). attached = { invoice id: true }.
export function realEntry(t) { return !!t && !t.dedup_sibling_id && String(t.description || '').indexOf('[bank confirmation') < 0; }
export function unattached(invoices, attached, today, etDay) {
  return (invoices || []).filter(function (v) {
    if (!v || !isRecordId(v.id) || attached[v.id] || !(Number(v.total_amount) > 0)) { return false; }
    var open = v.outstanding === null || v.outstanding === undefined ? Number(v.total_amount) : Number(v.outstanding);
    if (!(open > 0.5)) { return false; }                                            // nothing is open on it: written off
    return !v.created_at || etDay(v.created_at) < today;                            // entered today: it is asked about tomorrow
  }).sort(function (a, b) { return dayOf(b.invoice_date).localeCompare(dayOf(a.invoice_date)) || String(b.order_number || '').localeCompare(String(a.order_number || ''), 'en', { numeric: true }); });
}

// ── words
function s(n) { return n === 1 ? '' : 's'; }
// what stands on top of the box and, after "KTC Hub · ", on the phone. x = { not, group } of the owner's own alert
export function openTitle(list, n, x) {
  if (list === 'egypt') { return n + ' Egypt invoice' + s(n) + ' with no transaction attached'; }
  if (list === 'bills') { return n + ' new bill' + s(n) + ' not validated yet'; }
  if (list === OLD_BILLS_LIST) { return n + ' old bill' + s(n) + ' still not validated'; }
  if (list === MESSAGES_LIST) { return n + (n === 1 ? ' message waits' : ' messages wait') + ' for your answer'; }
  var o = x || {}; var not = NOTS[o.not];
  return n + (o.group === 'bill' ? ' bill' : ' order') + s(n) + ': ' + (not ? not.say : 'still open'); // the same words at the end as the alert about one order (alert-point.js reads them)
}
export var OPEN_HEAD = { egypt: 'Egypt · invoices without a transaction', bills: 'New bills to validate', bills_old: 'Old bills still not validated', messages: 'Messages waiting for you', own: 'Still open' };
export var OPEN_AR = { egypt: 'فواتير مصر اللي لسه مش مربوطة بحركة', bills: 'فواتير موردين جديدة مستنية المراجعة', bills_old: 'فواتير موردين قديمة لسه ماتراجعتش', messages: 'رسايل مستنية ردك', own: 'لسه مفتوحة' };
export var OPEN_NOTE = {
  egypt: 'Open an invoice, then attach the payment to it. An invoice leaves this list when a transaction is attached. The list comes once a day.',
  bills: 'Open a bill, check it and validate it. What is not validated today stands tomorrow in the list of old bills.',
  bills_old: 'Open a bill, check it and validate it. A bill leaves this list when it is validated.',
  messages: 'Write back or press Acknowledge. What still waits comes again every morning, except on Sundays.',
  own: 'The list comes back every morning, except on Sundays, until these are done.',
};
export function openHead(list) { return isOwnList(list) ? 'own' : list; }

// "Dana", "Dana and Lee", "Dana, Lee and Sam", "Dana, Lee, Sam and 2 more"
export function fromWords(names) {
  var l = (names || []).map(function (v) { return personName(v).substring(0, 20).trim() || 'your team'; }).filter(function (v, i, all) { return all.indexOf(v) === i; });
  var last = l.length > 4 ? (l.length - 3) + ' more' : l[l.length - 1]; var first = l.length > 4 ? l.slice(0, 3) : l.slice(0, -1);
  return first.length ? first.join(', ') + ' and ' + last : last || 'your team';
}
// What the phone shows: how many, and the numbers of a very short list of orders. messages: how many and from whom (x.from = names).
export function openPush(kind, list, n, x) {
  var o = x || {}; var own = isOwnList(list); var them = n === 1 ? 'it' : 'them';
  var p = { kind: kind, id: own ? list + ':list' : list, title: 'KTC Hub · ' + openTitle(list, n, o), tag: 'list-' + list, urgent: false, url: openLinkOf(list) };
  if (list === 'egypt') { p.body = 'Open the list to attach ' + them + '.\n' + (n === 1 ? 'فيه فاتورة مش مربوطة بحركة. افتح القائمة واربطها.' : 'فيه فواتير مش مربوطة بحركات. افتح القائمة واربطها.'); }
  else if (list === MESSAGES_LIST) { p.body = 'From ' + fromWords(o.from) + '. Open the list to answer ' + them + '.\n' + (n === 1 ? 'فيه رسالة مستنية ردك. رد عليها أو اضغط Acknowledge.' : 'فيه رسايل مستنية ردك. رد عليها أو اضغط Acknowledge.'); }
  else if (list === 'bills') { p.body = 'Entered ' + (o.days || 'yesterday') + '. Open the list to validate ' + them + '.'; }
  else { p.body = (o.numbers && o.numbers.length === n && n <= 3 ? o.numbers.join(', ') + '. ' : '') + 'Still open today. Open the list to finish ' + them + '.'; }
  return p;
}
export function agoWords(day, today) { var n = day ? daysBetween(day, today) : 0; return n === 1 ? '1 day' : n + ' days'; }

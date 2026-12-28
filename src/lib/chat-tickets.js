// A ticket made from a message (Max, 27 Dec 2026: "from the messaging, I should have an option of creating a ticket from the message itself ...
// it'll link the ticket to the message ... when the ticket gets closed, the message also updates that the ticket was closed").
// The words and the small rules of it, for the screens and the server. Nothing here reads or writes anything.
export var TICKET_TITLE_MAX = 200;
export var TICKET_TEXT_MAX = 4000;
export var TICKET_LEVELS = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['critical', 'Critical']]; // the ones of the Tickets screen
export var TICKET_LINE_KINDS = ['ticket_made', 'ticket_closed', 'ticket_resolved', 'ticket_reopened']; // small lines in the conversation: never an answer, never "new"

function low(v) { return String(v || '').toLowerCase(); }
export function cleanTitle(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().substring(0, TICKET_TITLE_MAX); }
export function cleanDay(v) { var s = String(v || ''); return /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s) && new Date(s + 'T12:00:00Z').toISOString().substring(0, 10) === s ? s : null; }

// the title that stands in the form: the subject of the conversation, or the first words of the message
export function firstTitle(subject, words) {
  var s = cleanTitle(subject); if (s) { return s; }
  var w = cleanTitle(String(words || '').split('\n').filter(function (x) { return x.trim(); })[0] || '');
  return w.length <= 80 ? w : w.substring(0, 80).replace(/\s+\S*$/, '');
}
// who it is for: with one other person in the conversation that person stands there already (one press changes it); in a group somebody is chosen
export function firstFor(people, me) {
  var o = (people || []).filter(function (p) { return low(p) !== low(me); });
  return o.length === 1 ? low(o[0]) : '';
}
// v55.83-ALY (Max, 28 Dec 2026: "when I open a ticket from the messengers, I should be able to add more than one person as an assignee"):
// everybody who gets it, each once and in the order they were chosen. The first one is who the ticket is assigned to, the others are added to it,
// exactly as the Tickets screen keeps them.
export var TICKET_PEOPLE_MAX = 20;
export function ticketPeopleOf(who, more) {
  return [].concat(who || [], Array.isArray(more) ? more : []).map(low).filter(function (p, i, l) { return p && l.indexOf(p) === i; });
}
// a day some days from today, in the calendar of whoever looks. now = a Date
export function dayFrom(now, days) {
  var d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12);
  return d.getFullYear() + '-' + String(d.getMonth() + 101).substring(1) + '-' + String(d.getDate() + 100).substring(1);
}
export function dayWords(day) {
  if (!cleanDay(day)) { return ''; }
  return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(day.substring(5, 7)) - 1] + ' ' + Number(day.substring(8, 10));
}

// what the block on the message says. t = { state, status }: state = open | closed | resolved | gone (the ticket was deleted)
export function ticketBlock(t) {
  if (t.state === 'closed') { return { label: 'Closed', tone: 'green' }; }
  if (t.state === 'resolved') { return { label: 'Resolved', tone: 'green' }; }
  if (t.state === 'gone') { return { label: 'Deleted', tone: 'grey' }; }
  return { label: t.status && t.status !== 'New' ? t.status : 'Open', tone: 'amber' };
}
export function isDone(t) { return !!t && (t.state === 'closed' || t.state === 'resolved'); }
export function ticketOf(tickets, lineId) { return (tickets || []).filter(function (t) { return t && Number(t.line) === Number(lineId); }).pop() || null; }

// may a ticket be made of this message? One at a time: only when it has none, or its ticket was deleted
export function mayMake(tickets, lineId) { var t = ticketOf(tickets, lineId); return !t || t.state === 'gone'; }

// the small line in the conversation; its body is the ticket number
export function ticketWords(kind, number) {
  var n = 'ticket ' + String(number || '');
  return { ticket_made: 'made ' + n, ticket_closed: 'closed ' + n, ticket_resolved: 'marked ' + n + ' as resolved', ticket_reopened: 'opened ' + n + ' again' }[kind] || '';
}

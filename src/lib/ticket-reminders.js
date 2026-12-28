// v55.83-AJG — the four daily ticket reminders: the rules, with no browser and no database in them (shared by the screen and the server).
// Max 24 Dec 2026: "an alert when something is due, or a warning ... the day before a ticket is due ... and then the day of, you send
// them a message as well, and then a daily one with all of their overdue tickets"; "a daily reminder for the tickets that were closed
// yesterday for the people who opened the ticket ... so you can see what they did with it".
//   soon    the tickets a person has that are due tomorrow          today   the ones due today
//   late    all their overdue tickets, every day but Sunday         closed  tickets they opened that SOMEBODY ELSE closed yesterday
// One list per person and day: never one alert per ticket. The phone says how many, never a title. A private ticket is in no list; a
// confidential one only in the list of somebody who is on it.
// SWC-safe: var + string concatenation only.
import { TICKET_LISTS, TICKETS_LINK, UUID_TEXT, isRecordId, ticketPeople } from './phone-alerts';

export var LOOKED = 'tkt_looked';        // the history line "I looked at this closed ticket"
export var CLOSED_DAYS = 7;              // the closed list goes back a week, so nothing is lost when a morning was missed
export var MORNING_TO_HOUR = 12;         // they ring at 8 AM Eastern; when the job was held up, until noon at the latest
export var TICKET_COLS = 'id, ticket_number, title, status, priority, due_date, assigned_to, additional_assignees, created_by, closed_by, closed_at, is_private, is_confidential';

export function listOf(kind) { return TICKET_LISTS[kind] || ''; }
export function kindOf(list) { return Object.keys(TICKET_LISTS).filter(function (k) { return TICKET_LISTS[k] === list; })[0] || ''; }
// <hub>/?tickets=late[&of=team|<person>] : { list, of } ('' = my own), or null
export function listLink(url) { var m = String(url || '').match(TICKETS_LINK); return m ? { list: m[1].toLowerCase(), of: String(m[2] || '').toLowerCase() } : null; }
export function linkOf(list, of) { return '/?tickets=' + list + (of ? '&of=' + of : ''); }
// the name of a list in the history: TKTS:late:<person> or TKTS:late:team → { list, of }
export function listSubject(subject) { var m = new RegExp('^TKTS:(soon|today|late|closed):(team|' + UUID_TEXT + ')$', 'i').exec(String(subject || '')); return m ? { list: m[1].toLowerCase(), of: m[2].toLowerCase() } : null; }

export function dayOf(v) { var s = String(v || '').substring(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; }
export function addDays(day, n) { var d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().substring(0, 10); }
export function daysBetween(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000); }
export function isSunday(day) { return new Date(day + 'T12:00:00Z').getUTCDay() === 0; }
export function isDone(t) { var s = String((t && t.status) || ''); return s === 'Closed' || s === 'Resolved'; }

// Who has the ticket: the person it is given to and the helpers, and nobody else.
// active = { id: true }, or null when that is not known (then everybody named counts).
// v55.83-AJK (Max 24 Dec 2026: "for the tickets, I should only get the tickets that I've been assigned to. So there could be multiple
// assigners on a ticket, not the ones I open. I should get reminders on things that I'm assigned to.") — the person who opened a ticket
// is no longer asked when nobody on it works here any more. Such a ticket is in nobody's own list; it stays on the team's list.
// The one list for the opener is 'closed': what somebody else closed the day before.
export function holders(t, active) {
  var on = function (id) { return !active || active[id] === true; };
  return ticketPeople(t, null, 'assigned').filter(on);
}
function mayShow(t, viewer) { return !!t && t.is_private !== true && (t.is_confidential !== true || ticketPeople(t, null, 'reply').indexOf(viewer) !== -1); }

// The tickets of one list. f = { of: a person's id or 'team', viewer: who reads it, today: 'YYYY-MM-DD' (Eastern), active,
// closedDay(iso) → the Eastern day of a moment }. Late and due ones: the oldest first. Closed ones: the newest day first.
export function listTickets(list, tickets, f) {
  var x = f || {}; var team = x.of === 'team';
  var want = list === 'soon' ? addDays(x.today, 1) : x.today;
  var out = (tickets || []).filter(function (t) {
    if (!mayShow(t, x.viewer) || !isRecordId(t.id)) { return false; }
    if (list === 'closed') {
      if (!isDone(t) || !t.closed_at || !t.closed_by || !t.created_by || t.closed_by === t.created_by) { return false; }
      var day = x.closedDay(t.closed_at);
      return (team || t.created_by === x.of) && day < x.today && day >= addDays(x.today, -CLOSED_DAYS);
    }
    var due = dayOf(t.due_date);
    if (list === 'nodate') { return !isDone(t) && !due && holders(t, x.active).indexOf(x.of) !== -1; } // v55.83-ALX: only the one list asks for it
    if (isDone(t) || !due || !(list === 'late' ? due < x.today : due === want)) { return false; }
    return team || holders(t, x.active).indexOf(x.of) !== -1;
  });
  return out.sort(function (a, b) {
    if (list === 'closed') { return Date.parse(b.closed_at) - Date.parse(a.closed_at); }
    return dayOf(a.due_date).localeCompare(dayOf(b.due_date)) || String(a.ticket_number || '').localeCompare(String(b.ticket_number || ''), 'en', { numeric: true });
  });
}
// Is there something to ring about? The closed list shows the whole week, but it only rings for what was closed yesterday.
export function ringsFor(list, rows, f) { return list === 'closed' ? rows.filter(function (t) { return f.closedDay(t.closed_at) === addDays(f.today, -1); }) : rows; }

// ── words
// the line on the phone and at the top of the box. who = '' my own list, 'team' everybody's, a name = that person's list
export function listTitle(list, n, who) {
  var one = n === 1; var t = one ? ' ticket' : ' tickets'; var due = ' due ' + (list === 'soon' ? 'tomorrow' : 'today');
  if (who === 'team') { return 'Team: ' + n + (list === 'late' ? ' overdue' + t : list === 'closed' ? t + ' closed yesterday' : t + due); }
  if (who) { return list === 'closed' ? n + t + ' opened by ' + who + (one ? ' was' : ' were') + ' closed yesterday' : who + ' has ' + n + (list === 'late' ? ' overdue' + t : t + due); }
  if (list === 'late') { return 'You have ' + n + ' overdue' + t; }
  if (list === 'closed') { return n + t + ' you opened ' + (one ? 'was' : 'were') + ' closed yesterday'; }
  return n + ' of your tickets ' + (one ? 'is' : 'are') + due;
}
export var LIST_HEAD = { soon: 'Tickets due tomorrow', today: 'Tickets due today', late: 'Overdue tickets', closed: 'Tickets closed yesterday' };
export var MY_HEAD = { soon: 'Your tickets due tomorrow', today: 'Your tickets due today', late: 'Your overdue tickets', closed: 'Tickets closed yesterday' };
export function listArabic(list, n) {
  if (list === 'late') { return n === 1 ? 'عندك تذكرة متأخرة' : 'عندك ' + n + ' تذاكر متأخرة'; }
  if (list === 'closed') { return 'تذاكر انت فتحتها واتقفلت امبارح'; }
  return (n === 1 ? 'تذكرة عليك ميعادها ' : 'تذاكر عليك ميعادها ') + (list === 'soon' ? 'بكرة' : 'النهارده');
}
export function lateWords(days) { return days === 1 ? '1 day late' : days + ' days late'; }
export function dueWords(day) { return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(day + 'T12:00:00Z')); }

// What the phone shows: how many, and the ticket numbers of a short list. Never a title, never anything a person typed.
export function listPush(list, rows, of, who) {
  var n = rows.length;
  var nums = rows.map(function (t) { return String(t.ticket_number || ''); }).filter(function (s) { return /^TKT-[0-9]{1,8}$/.test(s); });
  var p = { kind: kindOf(list), id: list + ':' + String(of).toLowerCase(), title: 'KTC Hub · ' + listTitle(list, n, who).replace(/^You have/, 'you have'), tag: 'tkts-' + list, urgent: false, url: linkOf(list, who === '' ? '' : of) };
  p.body = (n <= 3 && nums.length === n ? nums.join(', ') + '. ' : '') + (list === 'closed' ? 'Open the list to see what was done.' : 'Open the list to answer, to close ' + (n === 1 ? 'it' : 'them') + ' or to give a new date.');
  return p;
}
// names one list of one morning for one person, so it never rings twice
export function listMark(list, day, person) { return 'tkts:' + list + ':' + day + ':' + String(person).toLowerCase(); }

// The closing words of a ticket, as the Hub writes them ("🔒 CLOSED by Dana", an empty line, the words, a link): only the words.
export function closingWords(text) {
  var s = String(text || '');
  if (!/^\s*🔒 CLOSED by /.test(s)) { return ''; }
  return s.replace(/^[^\n]*\n+/, '').replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().substring(0, 300);
}

// v55.83-ALX — ONE LIST of what waits for a person (a trial, switched off for everybody until the owner turns it on for somebody).
// Max 28 Dec 2026: "when user opens hub and receive several alerts ... we need to examine the best workflow", and the same day about trying it:
// "We just want to make sure it is practical and will help organize peoples time and work".
//   - one thing is one line, however often it rang and whatever kinds of alerts it has;
//   - an alert about work stays until that work is done, whoever finished it and on whatever screen. Then it goes by itself. Only news goes when
//     it is opened. What the Hub cannot read right now is never called done;
//   - two parts: DO NOW and CAN WAIT TODAY. More than three of one kind are one line with a number, and the list stays short;
//   - tickets that are late for more than a month are one line at the end, and they are not counted among the things of today.
// The facts come from the server (one-list-server.js); this file only sorts and says them. Pure: no browser, no database.
// SWC-safe: var + string concatenation only.
import { alertPoint, pointHow, POINTS } from './alert-point';
import { startOfAlert, earlyOver, OVER_AFTER_MS } from './meeting-soon';
import { listSubject as ticketList } from './ticket-reminders';

export var OLD_DAYS = 30;        // late for longer than this = an old ticket
export var FOLD_FROM = 3;        // more than this many of one kind are one line
export var LINES_GOAL = 9;       // more lines than this: smaller groups are put together too
export var LATER_MS = 30 * 60 * 1000;

// one = the words on the line; many(n, x) = the words when several stand together; todo = what to do. never = always on its own line; most = more than this many are one line (FOLD_FROM without it).
export var KINDS = {
  problem: { part: 'now', chip: 'Problem', ar: 'مشكلة', color: 'red', never: true, many: function (n) { return n + ' problems to solve'; }, todo: 'Solve it, then press "It is solved"' },
  meeting: { part: 'now', chip: 'Meeting', ar: 'اجتماع', color: 'red', never: true, many: function (n) { return n + ' meetings'; }, todo: '' },
  urgent: { part: 'now', chip: 'Urgent', ar: 'عاجل', color: 'red', never: true, many: function (n) { return n + ' urgent messages to the team'; }, todo: 'Read it and press Acknowledge' },
  sign: { part: 'now', chip: 'To sign', ar: 'توقيع', color: 'amber', many: function (n) { return n + ' wires to sign'; }, todo: 'Check it and sign' },
  ask: { part: 'now', chip: 'Question', ar: 'سؤال', color: 'amber', many: function (n) { return n + ' questions about drafts'; }, todo: 'Answer it' },
  agree: { part: 'now', chip: 'Agreement', ar: 'موافقة', color: 'amber', many: function (n) { return n + ' agreements'; }, todo: 'Say yes or no' },
  invite: { part: 'now', chip: 'Invitation', ar: 'دعوة', color: 'amber', many: function (n) { return n + ' invitations wait for your answer'; }, todo: 'Say if you can come' },
  time: { part: 'now', chip: 'Other time', ar: 'ميعاد تاني', color: 'amber', many: function (n) { return n + ' entries: somebody asks for another time'; }, todo: 'Move it or keep it' },
  team: { part: 'now', chip: 'Team message', ar: 'رسالة للفريق', color: 'gold', many: function (n) { return n + ' messages to the team'; }, todo: 'Read it and press Acknowledge' },
  message: { part: 'now', chip: 'Message', ar: 'رسالة', color: 'gold', many: function (n) { return n + ' messages wait for your answer'; }, todo: 'Answer or acknowledge' },
  people: { part: 'now', chip: 'Your people', ar: 'فريقك', color: 'amber', many: function (n) { return n + ' messages your people did not answer'; }, todo: 'Ask them to answer' },
  today: { part: 'now', chip: 'Due today', ar: 'النهارده', color: 'amber', many: function (n) { return n + ' tickets are due today'; }, todo: 'Close it or give a new date' },
  soon: { part: 'now', chip: 'Order', ar: 'طلبية', color: 'amber', many: function (n) { return n + ' orders are due now'; }, todo: '' },
  given: { part: 'now', chip: 'New ticket', ar: 'تذكرة جديدة', color: 'gold', many: function (n) { return n + ' new tickets for you'; }, todo: 'Look at it' },
  order: { part: 'wait', chip: 'Order', ar: 'طلبية', color: 'blue', many: function (n) { return n + ' orders wait for you'; }, todo: '' },
  task: { part: 'wait', chip: 'Task', ar: 'مهمة', color: 'blue', many: function (n) { return n + ' tasks wait for you'; }, todo: '' },
  late: { part: 'wait', chip: 'Late ticket', ar: 'تذكرة متأخرة', color: 'blue', many: function (n) { return n + ' late tickets'; }, todo: 'Close it or give a new date' },
  watch: { part: 'wait', chip: 'Your people', ar: 'فريقك', color: 'blue', many: function (n) { return n + ' things your people have not finished'; }, todo: 'Look at it' },
  bill: { part: 'wait', chip: 'Bills', ar: 'فواتير', color: 'blue', many: function (n) { return n + ' bills to check'; }, todo: 'Check and validate' },
  invoice: { part: 'wait', chip: 'Invoices', ar: 'فواتير مصر', color: 'blue', many: function (n) { return n + ' groups of invoices'; }, todo: 'Attach the payment' },
  nodate: { part: 'wait', most: 1, chip: 'No date', ar: 'من غير ميعاد', color: 'blue', many: function (n) { return n + ' tickets without a date'; }, todo: 'Close it or give it a date' },
  news: { part: 'wait', most: 1, chip: 'News', ar: 'خبر', color: 'grey', many: function (n) { return n + ' pieces of news'; }, todo: '' },
  setup: { part: 'wait', chip: 'Alerts', ar: 'التنبيهات', color: 'grey', many: function (n) { return n + ' devices'; }, todo: 'Turn them on' },
  old: { part: 'wait', chip: 'Old', ar: 'قديم', color: 'grey', always: true, many: function (n) { return n + (n === 1 ? ' ticket' : ' tickets') + ' late for more than a month'; }, todo: 'Close them or give a new date' }
};
var ORDER = Object.keys(KINDS);
export var PART_WORDS = { now: { en: 'Do now', ar: 'دلوقتي' }, wait: { en: 'Can wait today', ar: 'ممكن يستنى النهارده' } };

function low(v) { return String(v || '').toLowerCase(); }
function plain(t) { return String(t || '').replace(/^KTC Hub · /, '').trim(); }
function big(t) { var s = String(t || ''); return s ? s.charAt(0).toUpperCase() + s.substring(1) : s; }
function ms(v) { var t = typeof v === 'number' ? v : Date.parse(v); return isFinite(t) ? t : 0; }
function orderOf(url) { var m = String(url || '').match(/^\/\?order=([1-9][0-9]{0,9})$/); return m ? m[1] : ''; }
function ticketOf(subject) { var m = String(subject || '').match(/^TKT:([0-9a-f-]{36})$/i); return m ? low(m[1]) : ''; }

// THE THINGS. facts = {
//   alerts    this person's alerts, settled by the Hub's own records (phone-alerts.js settleAlerts), the newest first
//   messages  the conversations and agreements that wait for an answer: [{ kind, id, chat, no, what, note, ack, at }], or null = not known now
//   problems  { conversation: { subject, by, at } } where this person is responsible and it is not solved, or null
//   tickets   { today: [t], late: [t], soon: [t], nodate: [t], open: { id: true } } of this person, or null. t = { id, number, title, days }
//   tasks     { subject: true } of the work that is still open, or null
//   own       { alert: { state: 'open', rows: [row] } | { state: 'time' } | { state: 'gone' } | { state: 'lost' } }: the owner's own alerts for this person
//   me        this person
//   others    { ticket: true | false } of the tickets an alert told this person about and somebody else has: still open? null = not known now
//   lists     { subject: { title, url } } of the ticket lists of somebody else, or of the team, that still have something in them, or null
//   ended     agreements this person wrote and that ended, until they saw it: [{ id, chat, subject, ended, at }], or null
//   asks      { calendar entry: { what: 'come' | 'time' | '', title, sub } } of the entries an alert told this person about and that ask who comes: it waits for
//             their yes or no, for their word about another time, or for nothing any more. null = not known now
//   bills, egypt   how many wait, or null (only asked for when an alert about them is there: undefined = not asked) }
// Answers { items, asleep, lost: [what could not be read] }. item = { key, kind, title, sub, todo, at, open, ack, ids, sleep, rang, unsure }
//   unsure = its alert is all there is: whether it is finished could not be read. keepLost decides whether it is shown. rang = its newest alert
//   open = what OPEN does: { to: 'link', url } | { to: 'chat', id } | { to: 'agreement', id, chat } | { to: 'order', id, why, point } | { to: 'bill', id } | { to: 'team', id }
//   ids  = the alerts it stands for: opening it writes them down as opened (which finishes nothing here but news)
export function thingsOf(facts, nowMs) {
  var f = facts || {}; var items = []; var by = {}; var asleep = 0; var lost = [];
  var miss = function (what) { if (lost.indexOf(what) === -1) { lost.push(what); } };
  var put = function (key, x) {
    var old = by[key];
    if (!old) { by[key] = Object.assign({ key: key, title: '', sub: '', todo: KINDS[x.kind].todo, at: 0, open: null, ack: null, ids: [], sleep: 0, rang: 0, unsure: false }, x); by[key].sleeps = x.sleep ? [x.sleep] : []; items.push(by[key]); return by[key]; }
    old.ids = old.ids.concat(x.ids || []); if (x.sleep) { old.sleep = old.sleep || x.sleep; old.sleeps.push(x.sleep); }
    if (x.at && (!old.at || x.at < old.at)) { old.at = x.at; }
    old.rang = Math.max(old.rang, x.rang || 0); if (!x.unsure) { old.unsure = false; }
    if (ORDER.indexOf(x.kind) < ORDER.indexOf(old.kind)) { old.kind = x.kind; }
    return old;
  };
  // an order asks one or more questions: one line, all of them on it
  var orderLine = function (id, kind, x) {
    var had = by['order:' + id]; if (had && !had.unsure && x.base.unsure) { put(had.key, Object.assign({ kind: had.kind }, x.base)); return; } // it stands there for something that is known: a question that may be answered is not added
    var it = put('order:' + id, Object.assign({ kind: kind, title: 'Order ' + (x.no || id), open: { to: 'order', id: id, why: x.why || '', point: x.point || '' } }, x.base));
    it.whys = it.whys || []; if (x.why && it.whys.indexOf(x.why) === -1) { it.whys.push(x.why); }
    if (it.whys.length === 1) { it.todo = x.how || it.todo; } else if (it.whys.length > 1) { it.todo = 'Open it: the page says what is missing'; }
    it.sub = it.whys.join(' · ');
  };

  // messages, agreements and problems
  var late = {}; // the messages that wait for 48 hours
  (f.alerts || []).forEach(function (a) { if (a && a.what === 'answer_late' && !a.done_at) { var m = String(a.subject).match(/^ANSW:([0-9a-f-]{36}):/i); if (m && !/:team$/i.test(a.subject)) { late[low(m[1])] = a.id; } } });
  if (!f.messages) { miss('messages'); }
  if (!f.problems) { miss('problems'); }
  Object.keys(f.problems || {}).forEach(function (chat) {
    var p = f.problems[chat];
    put('chat:' + chat, { kind: 'problem', title: p.subject || 'A problem', sub: [p.by ? 'From ' + p.by : '', p.with && p.with.length ? 'You and ' + (p.with.length > 1 ? p.with.slice(0, -1).join(', ') + ' and ' : '') + p.with[p.with.length - 1] + ' are responsible' : ''].filter(Boolean).join(' · '), at: ms(p.at), open: { to: 'chat', id: chat } });
  });
  (f.messages || []).forEach(function (r) {
    if (r.kind === 'agreement') { put('agree:' + r.id, { kind: 'agree', title: String(r.no || '').replace(/^Agreement · /, ''), sub: r.what, at: ms(r.at), open: { to: 'agreement', id: r.id, chat: r.chat } }); return; }
    var it = put('chat:' + r.chat, { kind: 'message', title: r.no, sub: r.what, at: ms(r.at), open: { to: 'chat', id: r.chat }, ids: late[r.chat] ? [late[r.chat]] : [] });
    if (it.kind === 'problem') { return; } // it ends with "It is solved", not with Acknowledge
    it.ack = f.problems && r.ack && r.ack.length ? { chat: r.chat, lines: r.ack } : null;
    if (late[r.chat]) { it.sub = 'More than 48 hours without an answer · ' + it.sub; }
  });

  // how an agreement ended that I wrote: news, until I opened it
  if (f.ended === null) { miss('messages'); }
  (f.ended || []).forEach(function (a) { put('agree:' + low(a.id), { kind: 'news', title: (a.ended === 'agreed' ? 'Agreed: ' : 'Not agreed: ') + (a.subject || 'your agreement'), sub: '', at: ms(a.at), open: { to: 'agreement', id: low(a.id), chat: low(a.chat) } }); });

  // tickets, from the tickets themselves
  var t = f.tickets; if (!t) { miss('tickets'); }
  var ticket = function (kind, words) { return function (x) { put('ticket:' + low(x.id), { kind: kind, title: [x.number, x.title].filter(Boolean).join(' · '), sub: words(x), at: 0, days: x.days || 0, open: { to: 'link', url: '/?tkt=' + low(x.id) } }); }; };
  var lateWords = function (x) { return x.days === 1 ? '1 day late' : x.days + ' days late'; };
  if (t) {
    t.today.forEach(ticket('today', function () { return 'Due today'; }));
    t.late.forEach(function (x) { ticket(x.days > OLD_DAYS ? 'old' : 'late', lateWords)(x); });
    t.nodate.forEach(ticket('nodate', function () { return 'It has no due date'; }));
  }

  // the owner's own alerts: what is still open for them now
  var ownOf = function (a) { var m = String(a.subject || '').match(/^OWN:([a-z0-9_]+):/); return m ? m[1] : a.what; };
  if (f.own === null) { miss('own'); }
  Object.keys(f.own || {}).forEach(function (k) {
    var o = f.own[k]; if (o && o.state === 'lost') { miss('own'); } if (!o || o.state !== 'open') { return; }
    o.rows.forEach(function (r) {
      if (r.kind === 'order' && r.open) { orderLine(r.open, 'order', { no: r.no, why: r.why, how: r.point ? pointHow(r.point) : '', point: r.point, base: { at: ms(r.at) } }); }
      else { put('bill:' + r.id, { kind: 'bill', title: 'Bill ' + r.no, sub: r.why || 'Not validated', at: ms(r.at), open: r.open ? { to: 'bill', id: r.open } : { to: 'link', url: '/?bills=check' } }); }
    });
  });

  // everything else, from the alerts
  (f.alerts || []).forEach(function (a) {
    if (!a) { return; }
    var w = a.what; var base = { ids: [a.id], at: ms(a.at), rang: ms(a.at) }; var words = { title: big(plain(a.title)), sub: a.body || '' };
    var link = a.url ? { to: 'link', url: a.url } : null;
    var say = function (key, kind, x) { return put(key, Object.assign({}, base, words, { kind: kind, open: link }, x)); };
    if (w === 'test' || w === 'chat_line' || w === 'messages_wait' || w === 'team_message') { return; } // messages: above. Messages to the team: the page has them (teamThings)
    if (w === 'wire_sign_1' || w === 'wire_sign_2') { if (!a.done_at) { say(a.subject, 'sign'); } return; }
    if (w === 'preload_ask') { if (!a.done_at) { say(a.subject, 'ask'); } return; }
    if (w === 'setup_both') { if (!a.done_at) { say('setup', 'setup'); } return; }
    if (w === 'answer_late') { if (!a.done_at && /:team$/i.test(a.subject)) { say(a.subject, 'people'); } return; }
    if (w === 'meeting_soon' || w === 'calendar_reminder') {
      var st = startOfAlert(a); var cal = words.title.match(/^(Meeting|Call|Visit|Reminder)(?: in \d+ minutes?)?(?:: (.*))?$/); // the name of a call or a visit stands in the words, not in the title
      var rem = !!cal && cal[1] === 'Reminder'; if (a.done_at || earlyOver(a, nowMs) || (st && !rem && nowMs > st + OVER_AFTER_MS)) { return; } // it has begun, whether or not the calendar could be read
      if (st && nowMs - st > 86400000) { say(a.subject, 'news', { title: (cal && cal[2]) || String(a.body || '').split('\n')[0] || 'Reminder', sub: 'It was ' + agoOf(st, nowMs), chip: 'Reminder' }); } // a reminder nobody opened: no longer among the things of now
      else { say(a.subject, 'meeting', { title: cal ? cal[2] || String(a.body || '').split('\n')[0] || cal[1] : words.title, sub: '', start: st, chip: cal ? cal[1] : '' }); }
      return;
    }
    if (/^task_/.test(w)) {
      if (f.tasks && f.tasks[a.subject] !== true) { return; }   // done, whoever did it
      if (a.slept_at) { if (!a.done_at) { asleep++; } return; } // the owner put it to sleep: it closes when the work is done
      if (!f.tasks) { miss('tasks'); base.unsure = true; }
      var point = alertPoint(a); var o = orderOf(a.url); var kind = w === 'task_due_soon' && !(nowMs - ms(a.at) > 7200000) ? 'soon' : o ? 'order' : 'task';
      if (o) { orderLine(o, kind, { no: (words.title.match(/Order ([^:·]+?)(?=[:·]|$)/) || [])[1], why: POINTS[point] ? POINTS[point].say.replace(/\.$/, '') : words.title, how: pointHow(point), point: point, base: Object.assign({ sleep: a.id }, base) }); }
      else {
        var onTicket = String(a.url || '').match(/^\/\?tkt=([0-9a-f-]{36})$/i); var its = onTicket && by['ticket:' + low(onTicket[1])];
        if (its) { its.ids.push(a.id); if (!base.unsure) { its.sub = [its.sub, words.title].filter(Boolean).join(' · '); } return; } // a task on a ticket that stands there already: one line
        say(a.subject, kind, { todo: pointHow(point), sleep: a.id });
      }
      return;
    }
    if (/^own_/.test(w)) {
      var own = (f.own || {})[ownOf(a)] || { state: 'lost' };
      if (own.state === 'open' || own.state === 'gone') { return; } // above, or the owner took that alert away
      if (own.state === 'time') { if (!a.done_at) { say(a.subject, 'news', { url: '' }); } return; } // a reminder is done when it was read
      miss('own'); base.unsure = true; say('own:' + ownOf(a), 'order'); return;
    }
    if (w === 'bill_check' || w === 'bills_new') {
      if (f.bills === 0) { return; } if (f.bills === null || f.bills === undefined) { miss('bills'); base.unsure = true; }
      say('bills', 'bill', f.bills ? { title: f.bills + (f.bills === 1 ? ' bill waits' : ' bills wait') + ' for a check', sub: '', open: { to: 'link', url: '/?bills=check' } } : {}); return;
    }
    if (w === 'egypt_invoices') {
      if (f.egypt === 0) { return; } if (f.egypt === null || f.egypt === undefined) { miss('invoices'); base.unsure = true; }
      say('egypt', 'invoice', f.egypt ? { title: f.egypt + (f.egypt === 1 ? ' Egypt invoice' : ' Egypt invoices') + ' without a transaction', sub: '' } : {}); return;
    }
    var entry = w === 'meeting_change' ? low((String(a.subject || '').match(/^CHNG:([0-9a-f-]{36})$/i) || [])[1]) : '';
    if (entry) { // the calendar: an invitation stays until it is answered, on whatever screen; every other change is news
      if (f.asks === null) { miss('calendar'); if (!a.done_at) { base.unsure = true; say('meet:' + entry, 'news'); } return; }
      var asks = (f.asks || {})[entry];
      if (asks && asks.what) { say('meet:' + entry, asks.what === 'time' ? 'time' : 'invite', { title: asks.title, sub: asks.sub }); return; }
      if (a.done_at || (asks && /(you are invited|can you come\?|it stays at this time)$|asks for another time/.test(a.title))) { return; } // answered, or too late for an answer
      say('meet:' + entry, 'news'); return;
    }
    var id = ticketOf(a.subject); if (!t) { base.unsure = true; }
    if (w === 'ticket_assigned' || w === 'ticket_late') {
      if (by['ticket:' + id]) { by['ticket:' + id].ids.push(a.id); return; }     // it stands there already, by its date
      if (a.done_at && t) { return; }                                           // looked at; it comes again on its day
      if (t && t.open[id] !== true) {                                           // not mine: closed, or a copy for me (nobody opened it, or I am told about it)
        if (/ is assigned to you/.test(a.title) || (f.others || {})[id] === false) { return; } // somebody else has it now, or it is closed
        if (!f.others) { miss('tickets'); base.unsure = true; }
        say('ticket:' + id, 'watch'); return;
      }
      say('ticket:' + id, w === 'ticket_late' ? 'late' : 'given', { todo: KINDS[w === 'ticket_late' ? 'late' : 'given'].todo }); return;
    }
    var theirs = ticketList(a.subject);
    if (theirs && f.me && theirs.of !== low(f.me) && theirs.list !== 'closed') { // the list of the team, or of somebody who did not open it: until I opened it, or nothing is left in it
      if (a.done_at) { return; } var still = f.lists ? f.lists[a.subject] : {}; if (!still) { return; }
      base.unsure = !f.lists; if (!f.lists) { miss('tickets'); }
      say(a.subject, 'watch', still.title ? { title: big(plain(still.title)), sub: '', open: { to: 'link', url: still.url } } : {}); return;
    }
    if (w === 'tickets_late' || w === 'tickets_today') { if (!t && !a.done_at) { say(a.subject, w === 'tickets_late' ? 'late' : 'today'); } return; }
    if (w === 'tickets_soon' && t && !t.soon.length) { return; }
    base.unsure = false; if (!a.done_at) { say(a.subject + '|' + w, 'news'); } // news: an answer on a ticket, tickets somebody closed, the answer to a question, a change in the calendar
  });
  return { items: items, asleep: asleep, lost: lost };
}

// The messages to the team this person still has to acknowledge (the page has them, with their words): the same things as in their own box.
export function teamThings(messages, myId) {
  return (messages || []).filter(Boolean).map(function (m) {
    var own = !!myId && m.posted_by === myId && m.target_user !== myId;
    return { key: 'team:' + m.id, kind: own ? 'news' : m.priority === 'urgent' ? 'urgent' : 'team', title: own ? 'Your message was sent: ' + (m.title || '') : m.title || 'A message to the team', sub: own ? 'See who has acknowledged it' : '',
      todo: own ? '' : KINDS.team.todo, at: ms(m.created_at), open: { to: 'team', id: m.id }, ack: null, ids: [], sleep: 0 };
  });
}

// THE LINES. The things in their order, and the lines they make. n = how many things wait (without the old tickets), old = how many of those.
// line = { key, kind, part, item } or { key, kind, part, fold: true, title, sub, items }
// (The real alerts of 20 to 28 Dec 2026, every two hours, every person: 1 to 9 lines, for up to 38 things.)
export function arrange(items) {
  var sorted = (items || []).filter(function (x) { return x && KINDS[x.kind]; }).sort(function (a, b) {
    return ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (b.days || 0) - (a.days || 0) || (a.at || 0) - (b.at || 0) || String(a.key).localeCompare(String(b.key));
  });
  var groups = []; sorted.forEach(function (x) { var g = groups[groups.length - 1]; if (g && g.kind === x.kind) { g.items.push(x); } else { groups.push({ kind: x.kind, items: [x] }); } });
  var lines = []; var most = FOLD_FROM + 1;
  do {
    most--; lines = [];
    groups.forEach(function (g) {
      var k = KINDS[g.kind];
      if (k.always || (!k.never && g.items.length > Math.min(most, k.most || most))) { lines.push(foldOf(g, k)); return; }
      g.items.forEach(function (x) { lines.push({ key: x.key, kind: g.kind, part: k.part, item: x }); });
    });
  } while (lines.length > LINES_GOAL && most > 1);
  var old = sorted.filter(function (x) { return x.kind === 'old'; }).length;
  return { things: sorted, lines: lines, n: sorted.length - old, old: old };
}
function foldOf(g, k) {
  var whys = []; g.items.forEach(function (x) { var w = (x.whys || []).join(' · '); if (w && whys.indexOf(w) === -1) { whys.push(w); } });
  var same = whys.length === 1 && g.items.every(function (x) { return (x.whys || []).length; });
  return { key: 'all:' + g.kind, kind: g.kind, part: k.part, fold: true, title: k.many(g.items.length), sub: same ? whys[0] : '', todo: same ? g.items[0].todo : k.todo, items: g.items, at: g.items[0].at, days: Math.max.apply(null, g.items.map(function (x) { return x.days || 0; })) };
}

// These go when they were looked at; everything else goes when it is done.
export function goesWhenSeen(kind) { return kind === 'news' || kind === 'given' || kind === 'watch'; }
// NEXT: the first thing after this one that was not opened in this round (the old tickets are not in the round), or null = the round is over.
export function nextThing(things, key, seen) {
  var list = (things || []).filter(function (x) { return x.kind !== 'old' && (x.open || x.key === key); }); // one without a link is finished on its line
  var from = -1; list.forEach(function (x, i) { if (x.key === key) { from = i; } });
  var after = list.slice(from + 1).concat(list.slice(0, from + 1));
  return after.filter(function (x) { return x.key !== key && !(seen || {})[x.key]; })[0] || null;
}
export function placeOf(things, key) { var list = (things || []).filter(function (x) { return x.kind !== 'old'; }); for (var i = 0; i < list.length; i++) { if (list[i].key === key) { return i + 1; } } return 0; }

// ── words
export function countWords(n, old, lost) {
  if (!n && lost) { return 'Not everything could be read'; } // never "nothing waits" when that is not known
  var o = old ? old + (old === 1 ? ' old ticket' : ' old tickets') : '';
  if (!n) { return o ? 'Only ' + o + (old === 1 ? ' waits' : ' wait') : 'Nothing waits for you'; }
  return n + (n === 1 ? ' thing waits' : ' things wait') + ' for you';
}
export function countArabic(n, lost) { return !n && lost ? 'مقدرناش نقرا كل حاجة' : n === 0 ? 'مفيش حاجة مستنياك' : n === 1 ? 'حاجة واحدة مستنياك' : n === 2 ? 'حاجتين مستنيينك' : n <= 10 ? n + ' حاجات مستنياك' : n + ' حاجة مستنياك'; }
export function startsIn(start, nowMs) {
  if (!start) { return ''; } var left = Math.round((start - nowMs) / 60000);
  return left >= 1 ? 'Starts in ' + left + (left === 1 ? ' minute' : ' minutes') : left > -1 ? 'Starts now' : left <= -60 ? 'It was ' + agoOf(start, nowMs) : 'Started ' + -left + (left === -1 ? ' minute ago' : ' minutes ago');
}
export var LOST_WORDS = { messages: 'your messages', problems: 'problems', tickets: 'your tickets', tasks: 'the order tasks', own: 'some of your orders and bills', calendar: 'the invitations in the calendar', bills: 'the bills', invoices: 'the invoices' };
export function lostWords(lost) {
  var l = (lost || []).map(function (k) { return LOST_WORDS[k] || k; }); if (!l.length) { return ''; }
  return 'The Hub could not read ' + (l.length > 1 ? l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1] : l[0]) + ' right now. It looks again by itself.';
}

// ── the switch. It is kept in the Hub's add-only record (LIST:<person>): the newest line counts, nothing is changed or deleted.
//   list_on / list_off   the owner gave it to this person / took it back
//   list_old / list_new  the person went back to the old way / to the list again (only while the owner's gift stands)
//   list_later           Remind me in 30 minutes: written down, so a reload or the other device does not bring the box back
export var SWITCH_KINDS = ['list_on', 'list_off', 'list_old', 'list_new'];
export var LIST_LATER = 'list_later';
export var LIST_SHOWN = 'list_shown'; // the box came by itself: counted, to see after a week whether it helps
export function listSubject(person) { return 'LIST:' + low(person); }
// events of one person → { state: 'on' | 'may' | 'off', later: ms }. may = the owner gave it, the person is on the old way.
export function switchOf(events) {
  var now = null; var later = 0; var laterId = 0;
  (events || []).forEach(function (e) {
    if (!e) { return; }
    if (SWITCH_KINDS.indexOf(e.kind) !== -1 && (!now || Number(e.id) > Number(now.id))) { now = e; }
    if (e.kind === LIST_LATER && Number(e.id) > laterId) { laterId = Number(e.id); later = ms((e.data || {}).until); }
  });
  var k = now ? now.kind : '';
  return { state: k === 'list_on' || k === 'list_new' ? 'on' : k === 'list_old' ? 'may' : 'off', later: later };
}
// What the Hub could not read this time keeps the line it had: nothing is called done because a record did not answer. And nothing that was finished
// long ago comes back because of it: an alert whose work could not be looked up makes a new line only when it rang after since (the last answer; on
// a page that has just opened, the last two days).
export var UNSURE_MS = 2 * 86400000;
var LOST_KINDS = { messages: ['message', 'agree'], problems: ['problem'], tickets: ['today', 'late', 'nodate', 'old', 'given', 'watch'], tasks: ['task', 'soon'], own: ['order', 'soon', 'bill'], calendar: ['invite', 'time'], bills: ['bill'], invoices: ['invoice'] };
export function keepLost(before, now, lost, since) {
  var was = {}; (before || []).forEach(function (x) { was[x.key] = x; });
  var out = (now || []).map(function (x) {
    var b = was[x.key]; if (b && (x.unsure || ((lost || []).indexOf('problems') !== -1 && b.kind === 'problem'))) { return Object.assign({}, b, { ids: x.ids || b.ids, rang: x.rang || 0 }); }
    return x.unsure && !(x.rang > (since || 0)) ? null : x;
  }).filter(Boolean);
  var has = {}; out.forEach(function (x) { has[x.key] = true; });
  var kinds = []; (lost || []).forEach(function (l) { kinds = kinds.concat(LOST_KINDS[l] || []); });
  var kept = (before || []).filter(function (x) { return !has[x.key] && kinds.indexOf(x.kind) !== -1; });
  if (kept.some(function (x) { return /^(order|bill):/.test(x.key); })) { out = out.filter(function (x) { return !/^own:/.test(x.key); }); kept = kept.filter(function (x) { return !/^own:/.test(x.key); }); }
  return out.concat(kept);
}
// "5 minutes ago", "3 hours ago", "6 days ago"
export function agoOf(at, nowMs) {
  var m = Math.max(1, Math.round((nowMs - at) / 60000)); var say = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's') + ' ago'; };
  return m < 60 ? say(m, 'minute') : m < 48 * 60 ? say(Math.round(m / 60), 'hour') : say(Math.round(m / 1440), 'day');
}

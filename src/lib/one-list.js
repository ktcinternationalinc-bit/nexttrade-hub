// v55.83-AMQ — MY OPEN ITEMS: one list of everything that is open for a person, for everybody. Max 30 Dec 2026: "there should be an alert for all your open
// issues, a reminder, and then listed on one alert. So you can go in and you can go back to that box"; "you are responsible for this until it's marked closed";
// "build it and put it live for everyone". (It grew out of the trial of 28 Dec, v55.83-ALX.)
//   - one thing is one line, however often it rang and whatever kinds of alerts it has;
//   - a line stays until that work is done, whoever finished it and on whatever screen. Then it goes by itself. What the Hub cannot read right now is
//     never called done;
//   - a message is on the list until it is opened, and then, for whoever is responsible for it, until it is solved or closed: a reply or Acknowledge
//     does not take it off;
//   - the lines stand in groups with a number each. The big old piles (older bills, Egypt invoices) are one line with a number of their own and are not
//     counted among the open items, so the number stays one that a person can work through.
// The facts come from the server (one-list-server.js); this file only sorts and says them. Pure: no browser, no database.
// SWC-safe: var + string concatenation only.
import { alertPoint, pointHow, POINTS } from './alert-point';
import { startOfAlert, earlyOver, OVER_AFTER_MS } from './meeting-soon';
import { listSubject as ticketList } from './ticket-reminders';

export var FIRST = 2;            // this many lines of a group stand there; "Show the other 10" opens the rest
export var LATER_MS = 30 * 60 * 1000;

// THE GROUPS, in their order. shut = one line with what is in it, until it is opened. short(n) = the words on the phone.
export var GROUPS = [
  { key: 'day', en: 'Your reminders and meetings today', ar: 'تذكيراتك واجتماعاتك النهارده', color: 'grey', short: function (n) { return n + (n === 1 ? ' reminder or meeting' : ' reminders and meetings') + ' today'; } },
  { key: 'say', en: 'Waiting for your signature or your answer', ar: 'مستنية توقيعك أو ردك', color: 'red', short: function (n) { return n + ' to sign or answer'; } },
  { key: 'fresh', en: 'Messages you have not opened', ar: 'رسايل لسه مافتحتهاش', color: 'red', short: function (n) { return n + (n === 1 ? ' message' : ' messages') + ' not opened'; } },
  { key: 'mine', en: 'Messages you are responsible for, not solved or closed', ar: 'رسايل انت مسؤول عنها، لسه ماتحلتش أو ماتقفلتش', color: 'red', short: function (n) { return n + (n === 1 ? ' message' : ' messages') + ' you are responsible for'; } },
  { key: 'confirm', en: 'They say it is solved: confirm it', ar: 'بيقولوا إنها اتحلت: أكّد', color: 'amber', short: function (n) { return n + ' to confirm as solved'; } },
  { key: 'agree', en: 'Agreements waiting for your Yes or No', ar: 'اتفاقات مستنية موافقتك أو رفضك', color: 'red', short: function (n) { return n + (n === 1 ? ' agreement' : ' agreements'); } },
  { key: 'tickets', en: 'Your tickets', ar: 'تذاكرك', color: 'amber', shut: true, short: function (n) { return n + (n === 1 ? ' ticket' : ' tickets'); } },
  { key: 'bills', en: 'New bills entered yesterday', ar: 'فواتير موردين جديدة اتسجلت امبارح', color: 'grey', shut: true, short: function (n) { return n + (n === 1 ? ' new bill' : ' new bills'); } },
  { key: 'oldbills', en: 'Old bills still not validated', ar: 'فواتير موردين قديمة لسه ماتراجعتش', color: 'grey', short: function (n) { return n + (n === 1 ? ' old bill' : ' old bills') + ' not validated'; } },
  { key: 'work', en: 'Orders and tasks', ar: 'الطلبيات والمهام', color: 'amber', short: function (n) { return n + (n === 1 ? ' order or task' : ' orders and tasks'); } },
  { key: 'people', en: 'What your people have not finished', ar: 'حاجات فريقك لسه ماخلصهاش', color: 'amber', short: function (n) { return n + ' of your people'; } },
  { key: 'egypt', en: 'Egypt invoices without a transaction', ar: 'فواتير مصر اللي لسه مش مربوطة بحركة', color: 'grey', short: function (n) { return n + (n === 1 ? ' Egypt invoice' : ' Egypt invoices') + ' without a transaction'; } },
  { key: 'setup', en: 'Alerts are not on everywhere yet', ar: 'التنبيهات لسه مش شغالة على كل أجهزتك', color: 'grey', short: function () { return 'alerts to turn on'; } },
  { key: 'news', en: 'News', ar: 'أخبار', color: 'grey', short: function (n) { return n + ' news'; } }
];
export function groupOf(kind) { var k = KINDS[kind]; return GROUPS.filter(function (g) { return k && g.key === k.group; })[0] || null; }

// THE KINDS, in their order inside a group. todo = what to do. apart = not among the open items that are counted. resp = the person is responsible until it is closed.
export var KINDS = {
  meeting: { group: 'day', chip: 'Meeting', todo: '' },
  plan: { group: 'day', chip: 'Meeting', todo: '' },
  urgent: { group: 'say', chip: 'Urgent', color: 'red', todo: 'Read it and press Acknowledge' },
  sign: { group: 'say', chip: 'To sign', todo: 'Check it and sign' },
  settle: { group: 'say', chip: 'Settled?', todo: 'Confirm it, or say no' },
  ask: { group: 'say', chip: 'Question', todo: 'Answer it' },
  invite: { group: 'say', chip: 'Invitation', todo: 'Say if you can come' },
  time: { group: 'say', chip: 'Other time', todo: 'Move it or keep it' },
  team: { group: 'say', chip: 'Team message', todo: 'Read it and press Acknowledge' },
  unread: { group: 'fresh', chip: 'Message', todo: 'Open it' },
  problem: { group: 'mine', chip: 'Problem', color: 'red', resp: true, todo: 'Solve it, then press "It is solved"' },
  mine: { group: 'mine', chip: 'Message', resp: true, todo: 'Finish it, then press "Close conversation"' },
  confirm: { group: 'confirm', chip: 'Solved?', todo: 'Press "Yes, it is solved" or "Not solved"' },
  agree: { group: 'agree', chip: 'Agreement', todo: 'Say yes or no' },
  given: { group: 'tickets', chip: 'New ticket', todo: 'Look at it' },
  today: { group: 'tickets', chip: 'Due today', todo: 'Close it or give a new date' },
  late: { group: 'tickets', chip: 'Late ticket', todo: 'Close it or give a new date' },
  tomorrow: { group: 'tickets', chip: 'Due tomorrow', todo: '' },
  nodate: { group: 'tickets', chip: 'No date', todo: 'Close it or give it a date' },
  newbill: { group: 'bills', chip: 'New bill', todo: 'Check it and validate it' },
  oldbills: { group: 'oldbills', chip: 'Old bills', apart: true, todo: 'Check them and validate them' },
  soon: { group: 'work', chip: 'Order', color: 'red', todo: '' },
  order: { group: 'work', chip: 'Order', todo: '' },
  task: { group: 'work', chip: 'Task', todo: '' },
  bill: { group: 'work', chip: 'Bills', todo: 'Check and validate' },
  people: { group: 'people', chip: 'Your people', todo: 'Ask them to answer' },
  watch: { group: 'people', chip: 'Your people', todo: 'Look at it' },
  invoice: { group: 'egypt', chip: 'Invoices', apart: true, todo: 'Attach the payments' },
  setup: { group: 'setup', chip: 'Alerts', apart: true, todo: 'Turn them on' },
  news: { group: 'news', chip: 'News', apart: true, todo: '' }
};
var ORDER = Object.keys(KINDS);
export var RESPONSIBLE = { en: 'You are responsible', words: 'This stays on your list until the work is done and it is marked closed. A reply or Acknowledge does not close it.', short: 'until it is closed', shortAr: 'انت مسؤول لحد ما تتقفل', ar: 'انت مسؤول عنها. هتفضل في قايمتك لحد ما الشغل يخلص وتتقفل. الرد أو Acknowledge مش بيقفلها.' };

function low(v) { return String(v || '').toLowerCase(); }
function plain(t) { return String(t || '').replace(/^KTC Hub · /, '').trim(); }
function big(t) { var s = String(t || ''); return s ? s.charAt(0).toUpperCase() + s.substring(1) : s; }
function ms(v) { var t = typeof v === 'number' ? v : Date.parse(v); return isFinite(t) ? t : 0; }
function orderOf(url) { var m = String(url || '').match(/^\/\?order=([1-9][0-9]{0,9})$/); return m ? m[1] : ''; }
function ticketOf(subject) { var m = String(subject || '').match(/^TKT:([0-9a-f-]{36})$/i); return m ? low(m[1]) : ''; }

// THE THINGS. facts = {
//   alerts    this person's alerts, settled by the Hub's own records (phone-alerts.js settleAlerts), the newest first
//   chats     the open conversations that are on this person's list: [{ chat, subject, state, resp, sub, at }], or null = not known now. state = 'unread' (not opened
//             yet), 'problem' or 'mine' (this person is responsible: not solved, not closed), 'confirm' (somebody says it is solved, this person confirms).
//             resp = responsible for it, also while it is unread
//   agrees    the agreements that wait for this person's yes or no: [{ id, chat, title, sub, at }], or null
//   today     the entries of today in the calendar this person is on and that are not over: [{ id, type, title, sub, start }], or null
//   newBills  the bills of the day before that are not validated: [{ id, no, sub }], null = not known, undefined = not this person's work. days = of which days
//   oldBills  { n, oldest: words } of the older ones, null, or undefined
//   closed    how many tickets this person opened were closed by somebody else yesterday and not looked at yet, null, or undefined
//   setup     { phone, computer }: where alerts reach this person, null, or undefined
//   tickets   { today: [t], late: [t], soon: [t] (due tomorrow), nodate: [t], open: { id: true } } of this person, or null. t = { id, number, title, days }
//   tasks     { subject: true } of the work that is still open, or null
//   own       { alert: { state: 'open', rows: [row] } | { state: 'time' } | { state: 'gone' } | { state: 'lost' } }: the owner's own alerts for this person
//   me        this person
//   others    { ticket: true | false } of the tickets an alert told this person about and somebody else has: still open? null = not known now
//   lists     { subject: { title, url } } of the ticket lists of somebody else, or of the team, that still have something in them, or null
//   settles   the invoices somebody marked settled and that wait for this person's Yes (the super admin only): [{ id, no, who, at }], null, or undefined
//   ended     agreements this person wrote and that ended, until they saw it: [{ id, chat, subject, ended, at }], or null
//   asks      { calendar entry: { what: 'come' | 'time' | '', title, sub } } of the entries an alert told this person about and that ask who comes: it waits for
//             their yes or no, for their word about another time, or for nothing any more. null = not known now
//   bills     how many wait for a check (only while the alert "A bill waits to be checked" is used), egypt = how many Egypt invoices have no transaction; or null; undefined = not asked }
// Answers { items, asleep, lost: [what could not be read] }. item = { key, kind, title, sub, todo, at, open, ack, ids, sleep, rang, unsure }
//   unsure = its alert is all there is: whether it is finished could not be read. keepLost decides whether it is shown. rang = its newest alert
//   open = what OPEN does: { to: 'link', url } | { to: 'chat', id } | { to: 'agreement', id, chat } | { to: 'order', id, why, point } | { to: 'bill', id } | { to: 'team', id }
//   ids  = the alerts it stands for: opening it writes them down as opened (which finishes nothing here but news)
export function thingsOf(facts, nowMs) {
  var f = facts || {}; var items = []; var by = {}; var asleep = 0; var lost = [];
  var miss = function (what) { if (lost.indexOf(what) === -1) { lost.push(what); } };
  var put = function (key, x) {
    var old = by[key];
    if (!old) { by[key] = Object.assign({ key: key, title: '', sub: '', todo: KINDS[x.kind].todo, at: 0, open: null, ack: null, ids: [], sleep: 0, rang: 0, unsure: false, resp: !!KINDS[x.kind].resp }, x); by[key].sleeps = x.sleep ? [x.sleep] : []; items.push(by[key]); return by[key]; }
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

  // messages: not opened, responsible for, or to confirm
  var late = {}; // the messages that wait for 48 hours
  (f.alerts || []).forEach(function (a) { if (a && a.what === 'answer_late' && !a.done_at) { var m = String(a.subject).match(/^ANSW:([0-9a-f-]{36}):/i); if (m && !/:team$/i.test(a.subject)) { late[low(m[1])] = a.id; } } });
  if (!f.chats) { miss('messages'); }
  (f.chats || []).forEach(function (c) {
    var id = low(c.chat); var red = c.state === 'problem' || c.problem;
    var x = { kind: c.state, title: c.subject || 'A message', sub: [late[id] ? 'More than 48 hours without an answer' : '', c.sub || ''].filter(Boolean).join(' · '), at: ms(c.at), open: { to: 'chat', id: id }, ids: late[id] ? [late[id]] : [], resp: c.resp === true };
    if (c.state === 'unread' && red) { x.chip = 'Problem'; }
    if (c.state === 'unread' && c.resp) { x.todo = 'Open it. You are responsible for it'; }
    put('chat:' + id, x);
  });
  if (!f.agrees) { miss('agreements'); }
  (f.agrees || []).forEach(function (r) { put('agree:' + low(r.id), { kind: 'agree', title: r.title || 'An agreement', sub: r.sub, at: ms(r.at), open: { to: 'agreement', id: low(r.id), chat: low(r.chat) } }); });

  // invoices marked settled: they stay here until they are confirmed or sent back, however old their alert is
  if (f.settles === null) { miss('settles'); }
  (f.settles || []).forEach(function (s) { put('settle:' + low(s.id), { kind: 'settle', title: (s.no ? 'Invoice ' + s.no : 'An invoice') + ': is it settled?', sub: (s.who ? s.who + ' says' : 'Somebody says') + ' nobody should look for this money any more. It still counts as owed.', at: ms(s.at), open: { to: 'link', url: '/?inv=' + low(s.id) } }); });

  // the calendar of today
  if (!f.today) { miss('day'); }
  (f.today || []).forEach(function (e) { put('meet:' + low(e.id), { kind: 'plan', chip: DAY_CHIP[e.type] || 'Meeting', title: e.title, sub: e.sub, start: e.start || 0, plan: true, todo: e.type === 'reminder' || e.type === 'task' || e.type === 'deadline' ? 'Do it, then mark it done' : '', open: { to: 'link', url: '/?meet=' + low(e.id) } }); });

  // how an agreement ended that I wrote: news, until I opened it
  if (f.ended === null) { miss('agreements'); }
  (f.ended || []).forEach(function (a) { put('agree:' + low(a.id), { kind: 'news', title: (a.ended === 'agreed' ? 'Agreed: ' : 'Not agreed: ') + (a.subject || 'your agreement'), sub: '', at: ms(a.at), open: { to: 'agreement', id: low(a.id), chat: low(a.chat) } }); });

  // tickets, from the tickets themselves
  var t = f.tickets; if (!t) { miss('tickets'); }
  var ticket = function (kind, words) { return function (x) { put('ticket:' + low(x.id), { kind: kind, title: [x.number, x.title].filter(Boolean).join(' · '), sub: words(x), at: 0, days: x.days || 0, open: { to: 'link', url: '/?tkt=' + low(x.id) } }); }; };
  if (t) {
    t.today.forEach(ticket('today', function () { return 'Due today'; }));
    t.late.forEach(ticket('late', function (x) { return x.days === 1 ? '1 day late' : x.days + ' days late'; }));
    (t.soon || []).forEach(ticket('tomorrow', function () { return 'Due tomorrow'; }));
    t.nodate.forEach(ticket('nodate', function () { return 'It has no due date'; }));
  }
  if (f.closed === null) { miss('tickets'); }
  if (f.closed) { put('closed', { kind: 'news', title: f.closed === 1 ? 'A ticket you opened was closed yesterday' : f.closed + ' tickets you opened were closed yesterday', sub: 'See how they were closed', open: { to: 'link', url: '/?tickets=closed' } }); }

  // vendor bills, in two lists: the new ones of the day before, and the older ones
  if (f.newBills === null || f.oldBills === null) { miss('bills'); }
  (f.newBills || []).forEach(function (b) { put('bill:' + low(b.id), { kind: 'newbill', title: 'Bill ' + (b.no || 'without a number'), sub: b.sub, days9: f.days || '', open: { to: 'bill', id: low(b.id) } }); });
  if (f.oldBills && f.oldBills.n) { put('oldbills', { kind: 'oldbills', many: f.oldBills.n, title: f.oldBills.n + (f.oldBills.n === 1 ? ' older bill is' : ' older bills are') + ' still not validated', sub: f.oldBills.oldest ? 'The oldest was entered ' + f.oldBills.oldest : '', open: { to: 'link', url: '/?list=bills_old' } }); }
  if (f.egypt === null) { miss('invoices'); }
  if (f.egypt) { put('egypt', { kind: 'invoice', many: f.egypt, title: f.egypt + (f.egypt === 1 ? ' Egypt invoice has' : ' Egypt invoices have') + ' no transaction attached', open: { to: 'link', url: '/?list=egypt' } }); }
  if (f.setup && !(f.setup.phone && f.setup.computer)) { put('setup', { kind: 'setup', title: f.setup.phone ? 'Alerts are not on yet on your computer' : f.setup.computer ? 'Alerts are not on yet on your phone' : 'Alerts are not on yet, on your phone and on your computer', sub: 'The steps take 2 minutes', open: { to: 'link', url: '/?setup=both' } }); }

  // the owner's own alerts: what is still open for them now
  var ownOf = function (a) { var m = String(a.subject || '').match(/^OWN:([a-z0-9_]+):/); return m ? m[1] : a.what; };
  if (f.own === null) { miss('own'); }
  Object.keys(f.own || {}).forEach(function (k) {
    var o = f.own[k]; if (o && o.state === 'lost') { miss('own'); } if (!o || o.state !== 'open') { return; }
    o.rows.forEach(function (r) {
      if (r.kind === 'order' && r.open) { orderLine(r.open, r.loads ? 'soon' : 'order', { no: r.no, why: r.loads ? r.loads.charAt(0).toUpperCase() + r.loads.substring(1) + ' · nothing in the order queue' : r.why, how: r.point ? pointHow(r.point) : '', point: r.point, base: { at: ms(r.at) } }); }
      else { put('bill:' + (r.open || r.id), { kind: 'bill', title: 'Bill ' + r.no, sub: r.why || 'Not validated', at: ms(r.at), open: r.open ? { to: 'bill', id: r.open } : { to: 'link', url: '/?bills=check' } }); }
    });
  });

  // everything else, from the alerts
  (f.alerts || []).forEach(function (a) {
    if (!a) { return; }
    var w = a.what; var base = { ids: [a.id], at: ms(a.at), rang: ms(a.at) }; var words = { title: big(plain(a.title)), sub: a.body || '' };
    var link = a.url ? { to: 'link', url: a.url } : null;
    var say = function (key, kind, x) { return put(key, Object.assign({}, base, words, { kind: kind, open: link }, x)); };
    if (w === 'test' || w === 'chat_line' || w === 'messages_wait' || w === 'my_items' || w === 'bills_new' || w === 'egypt_invoices' || w === 'team_message') { return; } // all of them: above. Messages to the team: the page has them (teamThings)
    if (w === 'wire_sign_1' || w === 'wire_sign_2') { if (!a.done_at) { say(a.subject, 'sign'); } return; }
    if (w === 'preload_ask') { if (!a.done_at) { say(a.subject, 'ask'); } return; }
    if (w === 'settle_confirm') { // above, from the invoices themselves; its alert only where that could not be read
      var sk = 'settle:' + low(String(a.subject || '').replace(/^SETL:/, ''));
      if (by[sk]) { by[sk].ids.push(a.id); by[sk].rang = Math.max(by[sk].rang, base.rang); } else if (!a.done_at && f.settles === null) { base.unsure = true; say(sk, 'settle'); }
      return;
    }
    if (w === 'canada_invoice') {
      var orderId = orderOf(a.url);
      if (!a.done_at && orderId) {
        orderLine(orderId, 'order', { no: (words.title.match(/^Canada(?: domestic inland)? order (.*) was created$/) || [])[1],
          why: a.body, how: pointHow('invoice'), point: 'invoice', base: base });
      }
      return;
    }
    if (w === 'setup_both') { if (!a.done_at && (by.setup || f.setup === undefined)) { say('setup', 'setup'); } return; }
    if (w === 'answer_late') { if (!a.done_at && /:team$/i.test(a.subject)) { say(a.subject, 'people'); } return; }
    if (w === 'meeting_soon' || w === 'calendar_reminder') {
      var st = startOfAlert(a); var cal = words.title.match(/^(Meeting|Call|Visit|Reminder)(?: in \d+ minutes?)?(?:: (.*))?$/); // the name of a call or a visit stands in the words, not in the title
      var rem = !!cal && cal[1] === 'Reminder'; if (a.done_at || earlyOver(a, nowMs) || (st && !rem && nowMs > st + OVER_AFTER_MS)) { return; } // it has begun, whether or not the calendar could be read
      var entry9 = 'meet:' + low((String(a.subject).match(/^MEET:([0-9a-f-]{36}):/i) || [])[1]); if (by[entry9] && by[entry9].plan) { say(entry9, 'meeting', { chip: cal ? cal[1] : '' }); return; } // it stands there with its time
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
    if (w === 'bill_check') {
      if (f.bills === 0) { return; } if (f.bills === null || f.bills === undefined) { miss('bills'); base.unsure = true; }
      say('bills', 'bill', f.bills ? { title: f.bills + (f.bills === 1 ? ' bill waits' : ' bills wait') + ' for a check', sub: '', open: { to: 'link', url: '/?bills=check' } } : {}); return;
    }
    var entry = w === 'meeting_change' ? low((String(a.subject || '').match(/^CHNG:([0-9a-f-]{36})$/i) || [])[1]) : '';
    if (entry) { // the calendar: an invitation stays until it is answered, on whatever screen; every other change is news
      if (f.asks === null) { miss('calendar'); if (!a.done_at) { base.unsure = true; say('meet:' + entry, 'news'); } return; }
      var asks = (f.asks || {})[entry];
      if (asks && asks.what) { var k9 = asks.what === 'time' ? 'time' : 'invite'; var it9 = say('meet:' + entry, k9, { title: asks.title, sub: asks.sub }); if (it9.plan) { it9.kind = k9; it9.chip = ''; it9.todo = KINDS[k9].todo; } return; } // an entry of today that waits for an answer: one line, with the question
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
    if (w === 'tickets_soon' || w === 'tickets_closed') { return; } // above, from the tickets themselves
    base.unsure = false; if (!a.done_at) { say(a.subject + '|' + w, 'news'); } // news: an answer on a ticket, tickets somebody closed, the answer to a question, a change in the calendar
  });
  return { items: items, asleep: asleep, lost: lost };
}
var DAY_CHIP = { meeting: 'Meeting', call: 'Call', visit: 'Visit', reminder: 'Reminder', task: 'Task', deadline: 'Deadline' };

// The messages to the team this person still has to acknowledge (the page has them, with their words): the same things as in their own box.
export function teamThings(messages, myId) {
  return (messages || []).filter(Boolean).map(function (m) {
    var own = !!myId && m.posted_by === myId && m.target_user !== myId;
    return { key: 'team:' + m.id, kind: own ? 'news' : m.priority === 'urgent' ? 'urgent' : 'team', title: own ? 'Your message was sent: ' + (m.title || '') : m.title || 'A message to the team', sub: own ? 'See who has acknowledged it' : '',
      todo: own ? '' : KINDS.team.todo, at: ms(m.created_at), open: { to: 'team', id: m.id }, ack: null, ids: [], sleep: 0 };
  });
}

// THE LINES: the things in their groups. n = the open items (what a person can work through one by one); the piles that stand apart have their own number.
// Answers { groups: [{ key, en, ar, color, shut, n, sum, items }], things: all in their order, n, apart: [group] }
export function arrange(items) {
  var sorted = (items || []).filter(function (x) { return x && KINDS[x.kind]; }).sort(function (a, b) {
    return GROUPS.indexOf(groupOf(a.kind)) - GROUPS.indexOf(groupOf(b.kind)) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.start || 0) - (b.start || 0) || (b.days || 0) - (a.days || 0) || (a.at || 0) - (b.at || 0) || String(a.key).localeCompare(String(b.key));
  });
  var groups = GROUPS.map(function (g) {
    var mine = sorted.filter(function (x) { return KINDS[x.kind].group === g.key; }); if (!mine.length) { return null; }
    var days = mine[0].days9; // on a Monday the new bills are those of Saturday and Sunday
    return { key: g.key, en: days && !/^yesterday$/i.test(days) ? 'New bills entered ' + days : g.en, ar: days && !/^yesterday$/i.test(days) ? 'فواتير موردين جديدة' : g.ar, color: g.color, shut: !!g.shut && mine.length > 1, apart: mine.every(function (x) { return !!KINDS[x.kind].apart; }),
      n: mine.reduce(function (n, x) { return n + (x.many || 1); }, 0), sum: g.key === 'tickets' ? ticketSum(mine) : '', items: mine };
  }).filter(Boolean);
  return { groups: groups, things: sorted, n: sorted.filter(counts).length, apart: groups.filter(function (g) { return g.apart; }) };
}
function counts(x) { return !KINDS[x.kind].apart; }
function ticketSum(list) { // "3 overdue · 1 due today · 1 due tomorrow"
  var n = {}; list.forEach(function (x) { n[x.kind] = (n[x.kind] || 0) + 1; });
  return [['given', ' new'], ['late', ' overdue'], ['today', ' due today'], ['tomorrow', ' due tomorrow'], ['nodate', ' without a date']].filter(function (k) { return n[k[0]]; }).map(function (k) { return n[k[0]] + k[1]; }).join(' · ');
}
// On a Sunday only what belongs to that very day rings: nobody is reminded of the rest on the day off (Egypt invoices ring every day, as before).
export function sundayPart(items) { return (items || []).filter(function (x) { return ['meeting', 'plan', 'today', 'invoice'].indexOf(x.kind) !== -1; }); }

// These go when they were looked at; everything else goes when it is done.
export function goesWhenSeen(kind) { return kind === 'news' || kind === 'given' || kind === 'watch'; }
// NEXT: the first thing after this one that was not opened in this round (the piles that stand apart are not in the round), or null = the round is over.
// place = where it stood (1, 2 …): when it is finished and gone, NEXT goes on from there, not from the top.
export function nextThing(things, key, seen, place) {
  var list = (things || []).filter(function (x) { return (counts(x) && x.open) || x.key === key; }); // one without a link is finished on its line
  var from = -1; list.forEach(function (x, i) { if (x.key === key) { from = i; } });
  if (from < 0 && place > 1) { from = Math.min(place, list.length + 1) - 2; }
  var after = list.slice(from + 1).concat(list.slice(0, from + 1));
  return after.filter(function (x) { return x.key !== key && !(seen || {})[x.key]; })[0] || null;
}
export function placeOf(things, key) { var list = (things || []).filter(counts); for (var i = 0; i < list.length; i++) { if (list[i].key === key) { return i + 1; } } return 0; }
// Is this person responsible for it until it is closed? (the red words over what was opened from the list)
export function mustClose(x) { return !!x && x.resp === true; }

// ── words
// f = arrange(). "You have 23 open items"; with nothing but a pile: "You have 235 old bills not validated"
export function countWords(f, lost) {
  if (f.n) { return 'You have ' + f.n + ' open item' + (f.n === 1 ? '' : 's'); }
  var pile = f.apart.filter(function (g) { return g.key !== 'news' && g.key !== 'setup'; })[0];
  if (pile) { return 'You have ' + shortOf(pile); }
  return lost ? 'Not everything could be read' : 'You have no open items'; // never "nothing" when that is not known
}
function shortOf(g) { return GROUPS.filter(function (x) { return x.key === g.key; })[0].short(g.n); }
// "1 reminder or meeting today, 2 messages not opened, 12 you are responsible for. Also: 235 old bills not validated."
export function partsWords(f) {
  var here = f.groups.filter(function (g) { return !g.apart && g.key !== 'news'; }).map(shortOf); var too = f.apart.filter(function (g) { return g.key !== 'news' && (f.n || g !== f.apart[0] || g.key === 'setup'); }).map(shortOf);
  return [here.length ? here.join(', ') + '.' : '', too.length ? 'Also: ' + too.join(', ') + '.' : ''].filter(Boolean).join(' ');
}
export function countArabic(f, lost) {
  var n = f.n; if (!n) { return f.apart.some(function (g) { return g.key !== 'news'; }) ? 'فيه شغل لسه مفتوح' : lost ? 'مقدرناش نقرا كل حاجة' : 'مفيش حاجة مفتوحة عندك'; }
  return n === 1 ? 'عندك حاجة واحدة مفتوحة' : n === 2 ? 'عندك حاجتين مفتوحين' : n <= 10 ? 'عندك ' + n + ' حاجات مفتوحة' : 'عندك ' + n + ' حاجة مفتوحة';
}
// THE ONE ALERT of the morning. The phone says how many and never what: no customer, no vendor, no amount, nothing somebody wrote.
// start = the first day: everybody gets it once, also somebody with nothing open, and it says that this is new.
export function morningPush(f, start) {
  var none = !f.n && !f.apart.some(function (g) { return g.key !== 'news'; });
  var body = none ? 'Every morning at 8 AM New York (3 PM Egypt) you get one alert and one list with everything that is open for you.' : (start ? 'New from today: one alert and one list, every morning. ' : '') + (partsWords(f) || 'Open the list to see them.');
  var ar = none ? 'كل يوم الصبح هيجيلك تنبيه واحد وقايمة واحدة بكل حاجة مفتوحة عندك.' : countArabic(f) + '. ' + (start ? 'من النهارده: تنبيه واحد وقايمة واحدة كل يوم الصبح.' : 'افتح القايمة.');
  return { kind: 'my_items', id: 'mine', title: 'KTC Hub · ' + (none ? 'Your new morning list starts today' : countWords(f)), body: body.substring(0, 200).trim() + '\n' + ar, tag: 'list-mine', urgent: false, url: '/?list=mine' };
}
export function startsIn(start, nowMs) {
  if (!start) { return ''; } var left = Math.round((start - nowMs) / 60000);
  return left >= 1 ? 'Starts in ' + left + (left === 1 ? ' minute' : ' minutes') : left > -1 ? 'Starts now' : left <= -60 ? 'It was ' + agoOf(start, nowMs) : 'Started ' + -left + (left === -1 ? ' minute ago' : ' minutes ago');
}
export var LOST_WORDS = { settles: 'the invoices to confirm', messages: 'your messages', agreements: 'the agreements', day: 'your calendar of today', tickets: 'your tickets', tasks: 'the order tasks', own: 'some of your orders and bills', calendar: 'the invitations in the calendar', bills: 'the bills', invoices: 'the invoices' };
export function lostWords(lost) {
  var l = (lost || []).map(function (k) { return LOST_WORDS[k] || k; }); if (!l.length) { return ''; }
  return 'The Hub could not read ' + (l.length > 1 ? l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1] : l[0]) + ' right now. It looks again by itself.';
}

// ── the record. Two lines in the Hub's add-only record (LIST:<person>); nothing is changed or deleted.
//   list_shown   the list was on the screen of this person: it does not come by itself again for the same alert
//   list_later   Remind me in 30 minutes: written down, so a reload or the other device does not bring it back before that
export var LIST_LATER = 'list_later';
export var LIST_SHOWN = 'list_shown';
export var MINE_SUBJECT = 'DAILY:mine'; // the alert of the morning, in the history of alerts
export function listSubject(person) { return 'LIST:' + low(person); }
// lines = the lines of the last days of one person, any order. from = where today begins (an alert of yesterday brings no list today).
// { rang: ms of the newest alert of the morning, due: the list has to come by itself now, later: ms, seen: when the list was on the screen last }
export function listNow(lines, nowMs, from) {
  var rang = 0; var rangId = 0; var seen = 0; var later = 0; var laterId = 0; var last = 0;
  (lines || []).forEach(function (e) {
    var id = Number(e && e.id) || 0; if (!id) { return; }
    if (e.kind !== 'rang') { last = Math.max(last, ms(e.at)); }
    if (e.kind === 'rang' && e.subject === MINE_SUBJECT && ms(e.at) >= (from || 0) && id > rangId) { rangId = id; rang = ms(e.at); }
    if ((e.kind === LIST_SHOWN || (e.kind === 'opened' && e.subject === MINE_SUBJECT)) && id > seen) { seen = id; }
    if (e.kind === LIST_LATER && id > laterId) { laterId = id; later = ms((e.data || {}).until); }
  });
  var waits = laterId > seen && laterId > rangId; // the last word was "in 30 minutes"
  return { rang: rang, due: waits ? nowMs >= later : rangId > 0 && seen < rangId && laterId < rangId, later: waits && later > nowMs ? later : 0, seen: last };
}
// What the Hub could not read this time keeps the line it had: nothing is called done because a record did not answer. And nothing that was finished
// long ago comes back because of it: an alert whose work could not be looked up makes a new line only when it rang after since (the last answer; on
// a page that has just opened, the last two days).
export var UNSURE_MS = 2 * 86400000;
var LOST_KINDS = { settles: ['settle'], messages: ['unread', 'problem', 'mine', 'confirm'], agreements: ['agree'], day: ['plan', 'meeting'], tickets: ['today', 'late', 'tomorrow', 'nodate', 'given', 'watch'], tasks: ['task', 'soon'], own: ['order', 'soon', 'bill'], calendar: ['invite', 'time'], bills: ['bill', 'newbill', 'oldbills'], invoices: ['invoice'] };
export function keepLost(before, now, lost, since) {
  var was = {}; (before || []).forEach(function (x) { was[x.key] = x; });
  var out = (now || []).map(function (x) {
    var b = was[x.key]; if (b && x.unsure) { return Object.assign({}, b, { ids: x.ids || b.ids, rang: x.rang || 0 }); }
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

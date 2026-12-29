// v55.83-ALX — one list of what waits for a person (a trial, off for everybody until the owner turns it on for somebody). Max 28 Dec 2026: "when user
// opens hub and receive several alerts ... we need to examine the best workflow"; "make sure it is practical and will help organize peoples time and work".
// 1 the rules · 2 the server with a pretend database · 3 the screens, with the page's own lines (helpers/small-hub.js). Invented people only.
// Run: node __tests__/test-one-list.cjs
var fs = require('fs'); var path = require('path'); var Module = require('module');
require('sucrase/register');
var ROOT = path.join(__dirname, '..'); var pass = 0, fail = 0;
function check(name, ok, extra) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '   → ' + JSON.stringify(extra).slice(0, 900) : '')); } }
var rd = function (f) { return fs.readFileSync(path.join(ROOT, f), 'utf8').split('\r\n').join('\n'); };
var small = require('./helpers/small-hub.js'); var mini = require('./helpers/mini-react.js');
var realTimeout = global.setTimeout;

var clock = Date.parse('2026-12-28T15:00:00Z'), timers = [], tn = 0; Date.now = function () { return clock; };
var pretendClock = function () {
  global.setTimeout = function (fn, ms) { timers.push({ id: ++tn, at: clock + (Number(ms) || 0), fn: fn }); return tn; };
  global.setInterval = function (fn, ms) { timers.push({ id: ++tn, at: clock + ms, fn: fn, every: ms }); return tn; };
  global.clearTimeout = global.clearInterval = function (id) { timers = timers.filter(function (t) { return t.id !== id; }); };
};
var on = {}; var add = function (n, f) { (on[n] = on[n] || []).push(f); }; var del = function (n, f) { on[n] = (on[n] || []).filter(function (x) { return x !== f; }); };
var kept = { localStorage: {}, sessionStorage: {} }; var storage = function (k) { return { getItem: function (n) { return n in kept[k] ? kept[k][n] : null; }, setItem: function (n, v) { kept[k][n] = String(v); }, removeItem: function (n) { delete kept[k][n]; } }; };
var hub, stubs = {}, signedIn = ''; var realLoad = Module._load;
Module._load = function (n) {
  if (n === 'react-dom') { return { createPortal: function (x) { return x; } }; }
  if (/\/hub-fetch$/.test(n)) { return { hubFetch: function (url, init) { var a = hub.answer(url, JSON.parse(init.body)); return Promise.resolve({ ok: true, json: function () { return Promise.resolve(JSON.parse(JSON.stringify(a))); } }); } }; }
  if (/lib\/supabase$/.test(n)) { var q = { select: function () { return q; }, eq: function () { return q; }, maybeSingle: function () { return Promise.resolve({ data: hub.event }); } }; return { supabase: { from: function () { return q; } }, dbUpdate: function () { return Promise.resolve(); } }; }
  if (/lib\/reminders$/.test(n)) { return { cancelEventReminders: function () { return Promise.resolve(); } }; }
  if (/lib\/route-guards$/.test(n)) { return { requireSignedIn: function () { return Promise.resolve(signedIn ? { userId: signedIn, db: stubs.db } : { error: 'Sign in', status: 401 }); }, guardFail: function (w) { return Response.json({ ok: false, error: w.error }, { status: w.status }); } }; }
  if (/lib\/server-permissions$/.test(n)) { return { loadUserPermissions: function () { return Promise.resolve(stubs.ctx); } }; }
  return realLoad.apply(this, arguments);
};
var O = require('../src/lib/one-list.js');
var U = function (n) { return '00000000-0000-4000-8000-0000000000' + n; };
var ME = U('01'), DANA = U('02'), LEE = U('03'), KIM = U('04'), C1 = U('11'), C2 = U('12'), T1 = U('31'), T2 = U('32'), W1 = U('51');
var iso = function (ms) { return new Date(ms).toISOString(); }; var ago = function (min) { return iso(clock - min * 60000); };
var alert = function (id, what, subject, title, url, more) { return Object.assign({ id: id, what: what, subject: subject, title: 'KTC Hub · ' + title, body: '', url: url || '', at: ago(id), times: 1 }, more || {}); };
var nothing = function () { return { alerts: [], messages: [], problems: {}, tickets: { today: [], late: [], soon: [], nodate: [], open: {} }, tasks: {}, own: {} }; };
var facts = function (change) { var f = nothing(); change(f); return f; };
var of = function (f) { return O.thingsOf(f, clock); }; var keys = function (f) { return of(f).items.map(function (x) { return x.kind + ' ' + x.key; }); };
var row = function (chat, no, more) { return Object.assign({ id: chat, kind: 'chat', chat: chat, no: no, what: 'Dana · Since today, 9:12 AM', ack: [7], at: clock - 3600000 }, more || {}); };
var ticket = function (id, days, title) { return { id: id, number: 'T-0142', title: title || 'Call the trucker', days: days || 0 }; };

function rules() {
  console.log('1. One thing is one line, and it stays until the work is done');
  var f = facts(function (x) { x.alerts = [alert(1, 'task_late', 'TASK:o1899:a:date', 'Order 1899: load date missing', '/?order=1899'), alert(2, 'task_due_soon', 'TASK:o1899:a:date', 'Order 1899: load date', '/?order=1899', { done_at: ago(1) }), alert(3, 'own_date1', 'OWN:own_date1:o1899', 'Order 1899', '/?order=1899')];
    x.tasks = { 'TASK:o1899:a:date': true }; x.own = { own_date1: { state: 'open', rows: [{ id: 'o1899', kind: 'order', open: '1899', no: '1899', why: 'The load date is missing', point: 'date', at: clock - 5000 }] } }; });
  var got = of(f); check('three alerts of two kinds about one order: one line, with all its alerts', got.items.length === 1 && got.items[0].key === 'order:1899' && got.items[0].open.to === 'order', got);
  f.tasks = {}; f.own.own_date1.rows = []; check('the date is in (whoever typed it): the line is gone, though the alerts were never opened', of(f).items.length === 0, of(f));
  f = facts(function (x) { x.alerts = [alert(1, 'task_late', 'TASK:o1899:a:date', 'Order 1899: load date', '/?order=1899', { opened_at: ago(1), done_at: ago(1) })]; x.tasks = { 'TASK:o1899:a:date': true }; });
  check('an order task that was opened and is not finished stays', keys(f).join() === 'order order:1899', keys(f));
  f.alerts[0].slept_at = ago(1); f.alerts[0].done_at = undefined; check('put to sleep by the owner: not in the list, counted as asleep', of(f).items.length === 0 && of(f).asleep === 1, of(f));
  f = facts(function (x) { x.alerts = [alert(5, 'ticket_assigned', 'TKT:' + T1, 'A ticket is assigned to you', '/?tkt=' + T1), alert(6, 'tickets_late', 'TKTS:late', '1 of your tickets is late', '/?tickets=late')]; x.tickets.late = [ticket(T1, 4)]; x.tickets.open[T1] = true; });
  check('a late ticket with two alerts is one line, and says how late it is', keys(f).join() === 'late ticket:' + T1 && of(f).items[0].sub === '4 days late' && of(f).items[0].ids.join() === '5', of(f));
  f.tickets.late = []; f.tickets.open = {}; check('closed or given to somebody else: gone', keys(f).length === 0, keys(f));
  f.tickets.open[T1] = true; check('a ticket given to me, with a date that is not over: a new ticket, until I looked at it', keys(f).join() === 'given ticket:' + T1, keys(f));
  f.alerts[0].done_at = ago(1); check('looked at: it comes again on its day', keys(f).length === 0, keys(f));
  f = facts(function (x) { x.alerts = [alert(1, 'wire_sign_1', 'WIRE:' + W1, 'A wire waits for your signature', '/?wire=' + W1), alert(2, 'preload_ask', 'ASK:1900', 'A question about order 1900', '/?ask=1900'), alert(3, 'setup_both', 'SETUP:x', 'Turn on alerts on your phone', '/?setup=both')]; });
  check('a wire to sign, a question, the alerts of a device', keys(f).map(function (k) { return k.split(' ')[0]; }).join() === 'sign,ask,setup', keys(f));
  f.alerts.forEach(function (a) { a.done_at = ago(0); a.done_how = 'Signed'; }); check('settled by the Hub\'s own records: gone', keys(f).length === 0);
  f = facts(function (x) { x.alerts = [alert(1, 'ticket_reply', 'TKT:' + T2, 'A reply on your ticket', '/?tkt=' + T2), alert(2, 'meeting_change', 'CHNG:' + T2, 'Meeting moved: Year-end call', '/?meet=' + T2), alert(3, 'tickets_closed', 'TKTS:closed', '3 of your tickets were closed', '/?tickets=closed', { opened_at: ago(1), done_at: ago(1) })]; });
  check('news stays until it was opened, and goes then', keys(f).length === 2 && keys(f).every(function (k) { return /^news/.test(k); }), keys(f));
  var inv = function (asks, title, opened) { return facts(function (x) { x.asks = asks; var a = alert(3, 'meeting_change', 'CHNG:' + T1, title || 'Meeting: Budget · you are invited', '/?meet=' + T1); if (opened) { a.done_at = ago(1); } x.alerts = [a]; }); };
  var ask1 = {}; ask1[T1] = { what: 'come', title: 'Budget', sub: 'Tue, Jan 5 · 10:00 AM New York' }; got = of(inv(ask1, '', true)).items;
  check('an invitation is no news: it stays though it was opened, says when, and OPEN goes to the entry', got.length === 1 && got[0].kind === 'invite' && got[0].title === 'Budget' && /10:00 AM/.test(got[0].sub) && got[0].todo === 'Say if you can come' && got[0].open.url === '/?meet=' + T1 && got[0].ids.join() === '3', got);
  var said = {}; said[T1] = { what: '', title: 'Budget', sub: '' }; check('answered on Home, or too late for an answer: gone, though its alert was never opened', keys(inv(said)).length === 0 && keys(inv(said, 'Meeting: Budget · can you come?')).length === 0 && keys(inv(said, 'Dana asks for another time: Budget')).length === 0);
  check('any other change of that entry is news until it was opened', keys(inv(said, 'Meeting moved: Budget')).join() === 'news meet:' + T1 && keys(inv(said, 'Meeting moved: Budget', true)).length === 0 && keys(inv({}, 'New task for you')).join() === 'news meet:' + T1);
  ask1[T1].what = 'time'; check('somebody asks me for another time: it stays until I moved it or kept it', keys(inv(ask1, 'Dana asks for another time: Budget', true)).join() === 'time meet:' + T1, keys(inv(ask1, '', true)));
  got = of(inv(null, '', true)); check('the calendar cannot be read: an invitation that stood there stays, and the list says so', got.lost.join() === 'calendar' && O.keepLost([{ key: 'meet:' + T1, kind: 'invite', title: 'Budget' }], got.items, got.lost, clock).map(function (x) { return x.key + ' ' + x.kind; }).join() === 'meet:' + T1 + ' invite', got);
  got = of(inv(null)); check('not opened and not known: still that one line, not a second one', O.keepLost([{ key: 'meet:' + T1, kind: 'invite', title: 'Budget' }], got.items, got.lost, clock).map(function (x) { return x.kind; }).join() === 'invite', got);

  console.log('\n2. Messages, problems, meetings, messages to the team');
  f = facts(function (x) { x.messages = [row(C1, 'Release 1002-9001, count'), row(U('21'), 'Agreement · Holiday cover', { kind: 'agreement', id: U('21'), chat: C2, ack: [] })]; x.alerts = [alert(4, 'answer_late', 'ANSW:' + C1 + ':7', 'A message waits 48 hours', '/?chat=' + C1), alert(5, 'chat_line', 'CHAT:' + C1, 'Message', '/?chat=' + C1), alert(6, 'messages_wait', 'DAILY:messages', '1 message', '/?list=messages')]; });
  got = of(f).items; check('a conversation is one line with Acknowledge, whatever rang about it; an agreement is one of its own', got.length === 2 && got[0].kind === 'message' && got[0].ack.lines.join() === '7' && /^More than 48 hours/.test(got[0].sub) && got[1].kind === 'agree' && got[1].title === 'Holiday cover' && got[1].open.to === 'agreement', got);
  f.problems[C1] = { subject: 'Release 1002-9001, count', by: 'Dana', at: ago(90) }; got = of(f).items;
  check('a problem I am responsible for: the same conversation, red, without Acknowledge (it ends with "It is solved")', got.length === 2 && got[0].kind === 'problem' && !got[0].ack, got);
  f.messages = []; f.alerts = []; check('answered but not solved: the problem stays', keys(f).join() === 'problem chat:' + C1, keys(f));
  var start = clock + 12 * 60000; var sub = 'MEET:' + T1 + ':' + Math.round(start / 60000);
  f = facts(function (x) { x.alerts = [alert(1, 'meeting_soon', sub, 'Meeting in 15 minutes: Year-end call'), alert(2, 'meeting_soon', 'MEET:' + T2 + ':' + Math.round(start / 60000), 'Call in 15 minutes', '', { body: 'Call the trucker\n10:15 AM' }), alert(3, 'calendar_reminder', 'MEET:' + W1 + ':' + Math.round(start / 60000), 'Reminder in 15 minutes: Send the papers')]; });
  got = of(f).items; check('a meeting, a call and a reminder: their names, and when they start', got.map(function (x) { return x.chip + '=' + x.title; }).join() === 'Meeting=Year-end call,Call=Call the trucker,Reminder=Send the papers' && O.startsIn(got[0].start, clock) === 'Starts in 12 minutes', got);
  check('a meeting that started', O.startsIn(clock - 60000, clock) === 'Started 1 minute ago' && O.startsIn(clock, clock) === 'Starts now' && O.startsIn(0, clock) === '');
  got = O.teamThings([{ id: 'm1', title: 'New holiday calendar', priority: 'normal', posted_by: DANA, created_at: ago(9) }, { id: 'm2', title: 'Water in the hall', priority: 'urgent', posted_by: DANA, created_at: ago(1) }, { id: 'm3', title: 'Mine', posted_by: ME, created_at: ago(1) }], ME);
  check('messages to the team: urgent, normal, and my own is only news', got.map(function (x) { return x.kind; }).join() === 'team,urgent,news', got);

  console.log('\n3. What cannot be read is never called done');
  f = facts(function (x) { x.messages = null; x.problems = null; x.tickets = null; x.tasks = null; x.bills = null; x.alerts = [alert(1, 'task_late', 'TASK:o1899:a:date', 'Order 1899: load date', '/?order=1899', { done_at: ago(1) }), alert(2, 'tickets_late', 'TKTS:late', '2 of your tickets are late', '/?tickets=late'), alert(3, 'own_x1', 'OWN:own_x1:o5', 'Order 5', '/?order=5'), alert(4, 'bills_new', 'DAILY:bills', '3 new bills', '/?bills=check')]; x.own = { own_x1: { state: 'lost' } }; });
  got = of(f); check('their alerts stand in for them, and the list says what could not be read', got.items.length === 4 && got.lost.sort().join() === 'bills,messages,own,problems,tasks,tickets', got);
  check('in words', /^The Hub could not read your messages and the bills right now\. It looks again by itself\.$/.test(O.lostWords(['messages', 'bills'])) && O.lostWords([]) === '');
  var before = [{ key: 'chat:1', kind: 'message' }, { key: 'ticket:1', kind: 'late' }, { key: 'order:7', kind: 'order' }]; var now = [{ key: 'chat:2', kind: 'message' }];
  check('a line that could not be read this time stays as it was; one that was read and is gone, is gone', O.keepLost(before, now, ['messages']).map(function (x) { return x.key; }).join() === 'chat:2,chat:1' && O.keepLost(before, now, []).length === 1);
  check('the orders come back as they were, not twice', O.keepLost(before, [{ key: 'own:own_x1', kind: 'order' }], ['own']).map(function (x) { return x.key; }).join() === 'order:7');
  check('and the bills of such an alert too', O.keepLost([{ key: 'bill:4', kind: 'bill' }], [{ key: 'own:own_x1', kind: 'order' }], ['own']).map(function (x) { return x.key; }).join() === 'bill:4');
  // what is not mine, but was sent to me: nobody opened it, or I am told about it
  f = facts(function (x) { x.me = ME; x.others = {}; x.others[T2] = true; x.lists = { 'TKTS:late:team': { title: 'KTC Hub · 5 tickets of the team are late', url: '/?tickets=late&of=team' } };
    x.alerts = [alert(1, 'tickets_late', 'TKTS:late:team', '6 tickets of the team are late', '/?tickets=late'), alert(2, 'ticket_late', 'TKT:' + T2, 'Ticket TKT-12 is past its due date', '/?tkt=' + T2), alert(3, 'tickets_late', 'TKTS:late:' + ME, '2 of your tickets are late', '/?tickets=late')]; });
  got = of(f).items; check('the late tickets of the team, and one that was passed on to me, stand there; my own list does not stand there twice', got.map(function (x) { return x.kind + ' ' + x.title; }).sort().join() === 'watch 5 tickets of the team are late,watch Ticket TKT-12 is past its due date', got);
  f.others[T2] = false; f.lists = {}; check('the ticket is closed and the list is empty: gone, though I opened neither', keys(f).length === 0, keys(f));
  f.others = null; f.lists = null; got = of(f); check('not known: they stay, and the list says so', got.items.length === 2 && got.lost.join() === 'tickets', got);
  f.alerts.forEach(function (x) { x.done_at = ago(0); }); check('opened: gone until the next morning', keys(f).length === 0, keys(f));
  f = facts(function (x) { x.me = ME; x.others = {}; x.others[T2] = true; x.alerts = [alert(2, 'ticket_assigned', 'TKT:' + T2, 'ticket TKT-12 is assigned to you by Dana', '/?tkt=' + T2)]; }); check('it was mine and somebody else has it now: gone', keys(f).length === 0, keys(f));
  f = facts(function (x) { x.ended = [{ id: T1, chat: C1, subject: 'Holiday cover', ended: 'not_agreed', at: ago(3) }]; }); got = of(f).items[0]; check('how my agreement ended is news', got.kind === 'news' && got.title === 'Not agreed: Holiday cover' && got.open.to === 'agreement', got);
  f = facts(function (x) { x.alerts = [alert(1, 'task_late', 'TASK:o1899:a:date', 'Order 1899: load date', '/?order=1899'), alert(2, 'task_late', 'TASK:o1899:b:truck', 'Order 1899: truck', '/?order=1899')]; x.tasks = { 'TASK:o1899:a:date': true, 'TASK:o1899:b:truck': true }; }); check('two tasks of one order: Sleep puts both to sleep', of(f).items[0].sleeps.join() === '1,2', of(f));
  // what could not be read never brings back what was finished long ago
  f = facts(function (x) { x.tasks = null; x.alerts = [alert(1, 'task_late', 'TASK:o1:a:date', 'Order 1: load date', '/?order=1'), alert(2, 'task_late', 'TASK:o2:a:date', 'Order 2: load date', '/?order=2')]; x.alerts[0].at = ago(20 * 1440); x.alerts[1].at = ago(20 * 1440); });
  got = of(f); check('the tasks cannot be read on a page that has just opened: tasks of three weeks ago make no line, and the list says what it could not read', O.keepLost(null, got.items, got.lost, clock - O.UNSURE_MS).length === 0 && got.lost.join() === 'tasks', got);
  check('one that stood there before stays as it was', O.keepLost([{ key: 'order:2', kind: 'order', title: 'Order 2', sub: 'as before' }], got.items, got.lost, clock - 60000).map(function (x) { return x.key + ' ' + x.sub; }).join() === 'order:2 as before');
  f.alerts[0].at = ago(1); got = of(f); check('one that rang since the last answer comes', O.keepLost([], got.items, got.lost, clock - 180000).map(function (x) { return x.key; }).join() === 'order:1');
  f = facts(function (x) { x.own = { own_x1: { state: 'lost' } }; }); check('an own alert that rang for somebody else and cannot be read: said too', of(f).lost.join() === 'own'); f.own = null; check('none of them can be read: said', of(f).lost.join() === 'own');
  f = facts(function (x) { x.problems = null; x.messages = [row(C1, 'Truck list', { ack: [4] })]; }); got = of(f); check('the problems cannot be read: no Acknowledge on a line that may be one', got.items[0].ack === null, got); check('and one that was a problem stays a problem', O.keepLost([{ key: 'chat:' + C1, kind: 'problem', title: 'Truck list' }], got.items, got.lost, clock)[0].kind === 'problem');
  f = facts(function (x) { x.tickets.late = [ticket(T1, 4, 'Rates')]; x.tickets.open[T1] = true; x.tasks = { 'TASK:r:a:rate': true }; x.alerts = [alert(1, 'task_late', 'TASK:r:a:rate', 'Rate is missing', '/?tkt=' + T1)]; }); got = of(f).items; check('a task on a ticket that stands there: one line, not two', got.length === 1 && got[0].kind === 'late' && got[0].ids.join() === '1', got);
  f = facts(function (x) { x.alerts = [Object.assign(alert(1, 'task_late', 'TASK:o1:a:date', 'Order 1: load date', '/?order=1'), { slept_at: ago(9) })]; }); check('asleep and done: not counted as asleep any more', of(f).asleep === 0); f.tasks = { 'TASK:o1:a:date': true }; check('asleep and open: counted', of(f).asleep === 1);
  var meet = function (title, min) { return alert(1, title.indexOf('Reminder') === 0 ? 'calendar_reminder' : 'meeting_soon', 'MEET:' + C1 + ':' + Math.round(clock / 60000 - min), title, '/?meet=' + C1); };
  check('a meeting of five days ago nobody opened is not there', keys(facts(function (x) { x.alerts = [meet('Meeting: Budget', 7200)]; })).length === 0); got = of(facts(function (x) { x.alerts = [meet('Reminder: Pay the rent', 7200)]; })).items[0]; check('a reminder of five days ago can wait, and says when it was', got.kind === 'news' && got.title === 'Pay the rent' && got.sub === 'It was 5 days ago', got);
  check('nothing there but not everything read: it never says that nothing waits', O.countWords(0, 0, true) === 'Not everything could be read' && O.countWords(2, 0, true) === '2 things wait for you');
  f = facts(function (x) { x.bills = 0; x.egypt = 0; x.alerts = [alert(4, 'bills_new', 'DAILY:bills', '3 new bills'), alert(5, 'egypt_invoices', 'DAILY:egypt', '2 invoices'), alert(6, 'test', 'TEST:1', 'Test')]; }); check('all bills checked, all invoices attached: gone', keys(f).length === 0, keys(f));
  f.bills = 3; f.egypt = 1; got = of(f).items; check('otherwise one line each, with the number of now', got.map(function (x) { return x.title; }).join() === '3 bills wait for a check,1 Egypt invoice without a transaction', got);

  console.log('\n4. Short: two parts, more than three of a kind are one line, the old tickets at the end');
  var many = function (kind, n, more) { var out = []; for (var i = 0; i < n; i++) { out.push(Object.assign({ key: kind + i, kind: kind, title: kind + i, at: clock - i * 1000, open: { to: 'link', url: '/' } }, more || {})); } return out; };
  var a = O.arrange(many('message', 7).concat(many('order', 12), many('late', 1), many('nodate', 3), many('setup', 1), many('old', 13, { days: 90 })));
  check('24 things and 13 old tickets are 6 lines, in their order', a.n === 24 && a.old === 13 && a.lines.map(function (l) { return l.kind + (l.fold ? '×' + l.items.length : ''); }).join() === 'message×7,order×12,late,nodate×3,setup,old×13', a.lines);
  check('DO NOW stands before CAN WAIT TODAY', a.lines[0].part === 'now' && a.lines[1].part === 'wait');
  check('the words', O.countWords(24, 13) === '24 things wait for you' && O.countWords(1, 0) === '1 thing waits for you' && O.countWords(0, 0) === 'Nothing waits for you' && O.countWords(0, 3) === 'Only 3 old tickets wait' && a.lines[5].title === '13 tickets late for more than a month');
  a = O.arrange(many('problem', 5).concat(many('meeting', 2), many('urgent', 2), many('message', 3), many('order', 3))); check('a problem, a meeting and an urgent message are never put together with others', a.lines.filter(function (l) { return !l.fold; }).length === 9 && a.lines.filter(function (l) { return l.fold; }).length === 2, a.lines.map(function (l) { return l.key; }));
  var all = []; Object.keys(O.KINDS).forEach(function (k) { if (['problem', 'meeting', 'urgent'].indexOf(k) < 0) { all = all.concat(many(k, 40)); } }); check('forty of every kind: still a line for each kind', O.arrange(all).lines.length === Object.keys(O.KINDS).length - 3);
  a = O.arrange(many('message', 2).concat(many('late', 2), many('old', 2))); var next = O.nextThing(a.things, 'message1', { message1: true });
  check('NEXT goes down the list, never to an old ticket, never twice to the same one', next.key === 'message0' && O.nextThing(a.things, 'message0', { message0: true, message1: true }).kind === 'late' && O.nextThing(a.things, 'late0', { message0: true, message1: true, late1: true }) === null && O.placeOf(a.things, 'late1') > 2, next);
  a.things.forEach(function (x) { if (x.kind === 'late') { x.open = null; } }); check('a line without a link is not in the round of NEXT', O.nextThing(a.things, 'message0', { message0: true, message1: true }) === null);
  check('every kind has a sign, words and Arabic', Object.keys(O.KINDS).every(function (k) { var x = O.KINDS[k]; return x.chip && x.ar && x.many(2) && (x.part === 'now' || x.part === 'wait'); }));

  console.log('\n5. The switch');
  var ev = function (list) { return list.map(function (k, i) { return { id: i + 1, kind: k, data: k === 'list_later' ? { until: clock + 5 } : {} }; }); };
  check('nobody has it until the owner gives it', O.switchOf([]).state === 'off' && O.switchOf(ev(['list_on'])).state === 'on' && O.switchOf(ev(['list_on', 'list_off'])).state === 'off');
  check('back to the old way, and to the list again', O.switchOf(ev(['list_on', 'list_old'])).state === 'may' && O.switchOf(ev(['list_on', 'list_old', 'list_new'])).state === 'on' && O.switchOf(ev(['list_on', 'list_later'])).later === clock + 5);
}

// a pretend database: only reading and adding. A change or a delete is written down as wrong.
function database(t) {
  var db = { t: t, broken: '', wrong: [], reads: [] , rpc: function (name) { return Promise.resolve(name === 'hub_messages_version' ? { data: 3, error: null } : name === 'hub_agreements_for_me' ? { data: [], error: null } : { data: null, error: { message: 'not here' } }); } };
  var val = function (r, k) { return k.split(/->>?/).reduce(function (v, p) { return v == null ? v : v[p]; }, r); };
  var big = function (v) { return typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? Date.parse(v) : v; };
  db.from = function (name) {
    var tests = []; var sorts = []; var top = 1e6; var from = 0; var adding = null; var one = false; var w = function (fn) { tests.push(fn); return q; };
    var run = function () {
      db.reads.push(name + (adding ? ':add' : ''));
      if (db.broken === name) { return { data: null, error: { message: 'pretend fault' } }; }
      if (adding) { t[name].push(Object.assign({ id: 1000 + t[name].length, at: iso(clock) }, adding)); return { data: null, error: null }; }
      if (!t[name]) { return { data: null, error: { code: '42P01', message: 'relation "' + name + '" does not exist' } }; }
      var rows = t[name].filter(function (r) { return tests.every(function (f) { return f(r); }); });
      sorts.slice().reverse().forEach(function (s) { rows = rows.slice().sort(function (a, b) { return (a[s[0]] > b[s[0]] ? 1 : a[s[0]] < b[s[0]] ? -1 : 0) * (s[1] ? 1 : -1); }); });
      rows = structuredClone(rows.slice(from, from + top)); return { data: one ? rows[0] || null : rows, error: null };
    };
    var no = function (what) { return function () { db.wrong.push(name + ' ' + what); return q; }; };
    var q = { select: function () { return q; }, insert: function (x) { adding = x; return q; }, update: no('update'), delete: no('delete'), upsert: no('upsert'), abortSignal: function () { return q; },
      or: function (text) { var g = text.split('),and(').map(function (x) { var m = /chat_id\.eq\.([0-9a-f-]+),id\.gt\.(\d+)/.exec(x); return { c: m[1], n: Number(m[2]) }; }); return w(function (r) { return g.some(function (x) { return r.chat_id === x.c && r.id > x.n; }); }); },
      gt: function (k, v) { return w(function (r) { return Number(val(r, k)) > Number(v); }); },
      eq: function (k, v) { return w(function (r) { return String(val(r, k)) === String(v); }); }, neq: function (k, v) { return w(function (r) { return String(val(r, k)) !== String(v); }); }, is: function (k) { return w(function (r) { return val(r, k) == null; }); },
      in: function (k, l) { return w(function (r) { return l.map(String).indexOf(String(val(r, k))) !== -1; }); }, not: function (k, op, v) { return op === 'is' ? w(function (r) { return val(r, k) != null; }) : w(function (r) { return String(val(r, k)).indexOf(v.replace(/%$/, '')) !== 0; }); }, like: function (k, v) { return w(function (r) { return String(val(r, k)).indexOf(v.replace(/%$/, '')) === 0; }); },
      lt: function (k, v) { return w(function (r) { return Number(val(r, k)) < Number(v); }); }, gte: function (k, v) { return w(function (r) { return big(val(r, k)) >= big(v); }); }, lte: function (k, v) { return w(function (r) { return big(val(r, k)) <= big(v); }); }, contains: function (k, v) { return w(function (r) { if (!Array.isArray(v)) { return Object.keys(v).every(function (x) { return v[x].every(function (y) { return ((r[k] || {})[x] || []).indexOf(y) !== -1; }); }); } return v.every(function (x) { return (r[k] || []).indexOf(x) !== -1; }); }); },
      order: function (k, o) { sorts.push([k, !(o && o.ascending === false)]); return q; }, limit: function (n) { top = Math.min(n, 1000); return q; }, range: function (a, b) { from = a; top = b - a + 1; return q; }, maybeSingle: function () { one = true; return q; },
      then: function (a, b) { return Promise.resolve().then(run).then(a, b); } };
    return q;
  };
  return db;
}
async function server() {
  console.log('\n6. The server: only my own, and nothing is changed');
  var S = require('../src/lib/one-list-server.js'); var R = require('../src/app/api/one-list/route.js');
  var people = [[ME, 'Sam', 'user'], [DANA, 'Dana', 'user'], [LEE, 'Lee', 'super_admin'], [KIM, 'Kim', 'accountant']].map(function (p) { return { id: p[0], name: p[1], role: p[2], active: true }; });
  var no = 0; var rang = function (person, what, subject, title, url, min) { return { id: ++no, person_id: person, kind: 'rang', subject: subject, at: ago(min || 5), data: { what: what, title: 'KTC Hub · ' + title, url: url || '' } }; };
  var chat = function (id, people, more) { return Object.assign({ id: id, people: people, subject: 'Truck list', closed_at: null, last_line_at: ago(60), last_line_id: id === C1 ? 7 : 8 }, more || {}); };
  var fresh = function () { S.forgetKept(); no = 0; return database({ users: people, hub_loop_events: [], hub_chats: [], hub_chat_members: [], hub_chat_lines: [], hub_agreements: [], hub_agreement_answers: [], hub_push_subscriptions: [], tickets: [], hub_own_alerts_now: [], hub_owner: [{ person_id: LEE }], calendar_events: [], wire_packages: [] }); };
  var post = async function (b, who) { signedIn = who === undefined ? ME : who; var r = await R.POST({ json: function () { return Promise.resolve(b); } }); var j = await r.json(); j.status = r.status; return j; };
  stubs.ctx = { role: 'user', isSuperAdmin: false, modules: {}, permissions: {} };
  var db = stubs.db = fresh();
  check('nobody signed in: nothing', (await post({ action: 'mine' }, '')).status === 401);
  var j = await post({ action: 'mine' }); check('switched off: it says so after one small look, and reads nothing else', j.ok && j.state === 'off' && db.reads.join() === 'hub_loop_events', [j, db.reads]);
  j = await post({ action: 'list' }); check('off: no list either', j.state === 'off' && !j.things, j);
  j = await post({ action: 'new' }); check('nobody gives it to himself', j.status === 403 && !db.t.hub_loop_events.length, j);
  j = await post({ action: 'give', person: ME, on: true }); check('and nobody but the owner gives it', j.status === 403 && !db.t.hub_loop_events.length, j);
  j = await post({ action: 'people' }); check('nor sees who has it', j.status === 403 && !j.people, j);
  j = await post({ action: 'people' }, LEE); check('the owner sees the team, everybody off; an outside accountant is not on it', j.ok && j.people.map(function (p) { return p.name + p.state; }).join() === 'Danaoff,Leeoff,Samoff', j);
  j = await post({ action: 'give', person: KIM, on: true }, LEE); check('it cannot be given to somebody outside the team', j.status === 404, j);
  j = await post({ action: 'give', person: ME, on: true }, LEE); check('the owner gives it to Sam alone', j.people.map(function (p) { return p.name + p.state; }).join() === 'Danaoff,Leeoff,Samon' && (await post({ action: 'mine' })).state === 'on' && (await post({ action: 'mine' }, DANA)).state === 'off', j);
  j = await post({ action: 'old' }); check('the old way with one press, and back', j.state === 'may' && (await post({ action: 'mine' })).state === 'may' && (await post({ action: 'new' })).state === 'on');
  j = await post({ action: 'later' }); check('in 30 minutes: written down, so every device knows', j.later === clock + 1800000 && (await post({ action: 'mine' })).later === j.later, j);
  clock += 1800001; check('its time is over: it is not told again', (await post({ action: 'mine' })).later === 0); clock -= 1800001;
  for (var q = 0; q < 60; q++) { await post({ action: 'later' }); } check('after sixty of them the list is still switched on', (await post({ action: 'mine' })).state === 'on');
  await post({ action: 'shown', n: 21, lines: 7 }); j = db.t.hub_loop_events[db.t.hub_loop_events.length - 1]; check('that the box came is counted, with numbers alone', j.kind === 'list_shown' && j.data.n === 21 && j.data.lines === 7 && j.person_id === ME && j.subject === 'LIST:' + ME, j);
  check('every line is allowed in the record of the Hub', db.t.hub_loop_events.every(function (e) { return /^[a-z_]{2,30}$/.test(e.kind) && /^[A-Z]{2,6}:.{1,80}$/.test(e.subject); }));
  await post({ action: 'give', person: ME, on: false }, LEE); check('the owner takes it back: off, and "the list again" does not work any more', (await post({ action: 'mine' })).state === 'off' && (await post({ action: 'new' })).status === 403);

  db = stubs.db = fresh(); await post({ action: 'give', person: ME, on: true }, LEE);
  var day = function (n) { return new Date(clock + n * 86400000).toISOString().slice(0, 10); };
  var tk = function (id, who, due, more) { return Object.assign({ id: id, ticket_number: 'T-' + id.slice(-2), title: 'Call the trucker', status: 'Open', assigned_to: who, due_date: due, created_by: DANA, is_private: false }, more || {}); };
  db.t.tickets = [tk(U('61'), ME, day(-3)), tk(U('62'), ME, day(-50)), tk(U('63'), ME, day(0)), tk(U('64'), ME, null), tk(U('65'), ME, day(-2), { status: 'Closed' }), tk(U('66'), ME, day(-2), { status: 'Resolved' }), tk(U('67'), DANA, day(-3)), tk(U('68'), DANA, day(-3), { additional_assignees: JSON.stringify([ME]) }), tk(U('69'), ME, day(-3), { is_private: true }), tk(U('70'), ME, day(5))];
  db.t.hub_chats = [chat(C1, [ME, DANA]), chat(C2, [DANA, LEE])]; db.t.hub_chat_members = [[C1, ME], [C1, DANA], [C2, DANA], [C2, LEE]].map(function (m) { return { chat_id: m[0], person_id: m[1], read_at: null }; });
  db.t.hub_chat_lines = [{ id: 7, chat_id: C1, person_id: DANA, kind: 'text', at: ago(60), body: 'Can you send me the truck list for Friday, please?' }, { id: 8, chat_id: C2, person_id: DANA, kind: 'text', at: ago(60), body: 'Can you send me the other list, please?' }];
  db.t.hub_loop_events.push(rang(ME, 'wire_sign_1', 'WIRE:' + W1, 'A wire waits for your signature', '/?wire=' + W1), rang(DANA, 'wire_sign_1', 'WIRE:' + T2, 'Another one', '/?wire=' + T2), rang(ME, 'ticket_assigned', 'TKT:' + U('70'), 'A ticket is assigned to you', '/?tkt=' + U('70')));
  db.t.wire_packages = [{ id: W1, status: 'draft', signoff1_at: null, signoff2_at: null, updated_at: ago(99) }];
  var kinds = function (x) { return (x.things || []).map(function (t) { return t.kind + ':' + t.key.slice(-2); }).sort().join(' '); };
  j = await post({ action: 'list' }); check('my message, my wire, my tickets: late, old, today, without a date, a helper\'s one, the new one; not a closed, a private or somebody else\'s', kinds(j) === 'given:70 late:61 late:68 message:11 nodate:64 old:62 sign:51 today:63', [kinds(j), j.lost]);
  check('everything could be read', j.ok && j.lost.length === 0, j.lost);
  check('reading changed nothing', db.wrong.length === 0 && db.reads.filter(function (r) { return /:add/.test(r); }).length === 1, [db.wrong, db.reads]);
  db.t.hub_loop_events.push({ id: 900, kind: 'opened', subject: 'WIRE:' + W1, person_id: ME, at: ago(1), data: {} }); check('the wire was opened, not signed: it stays', /sign:51/.test(kinds(await post({ action: 'list' }))));
  db.t.wire_packages[0].signoff1_at = ago(0); check('signed: gone', !/sign:/.test(kinds(await post({ action: 'list' }))));
  db.t.hub_chats[0].last_line_id = 9; db.t.hub_chat_members[0].read_line_id = 9; db.t.hub_chat_members[0].read_at = ago(0); db.t.hub_chat_lines.push({ id: 9, chat_id: C1, person_id: ME, kind: 'text', at: ago(0), body: 'Here it is.' }); check('answered: gone', !/message:/.test(kinds(await post({ action: 'list' }))));
  db.t.hub_loop_events.push({ id: 901, kind: 'chat_problem', subject: 'CHAT:' + C1, person_id: DANA, at: ago(1), data: { person: ME } }); j = await post({ action: 'list' }); check('Dana says it is a problem and I am responsible: it is back as a problem', /problem:11/.test(kinds(j)) && j.things.filter(function (t) { return t.kind === 'problem'; })[0].sub === 'From Dana', j.things);
  db.t.hub_loop_events.push({ id: 902, kind: 'chat_solved', subject: 'CHAT:' + C1, person_id: ME, at: ago(0), data: {} }); check('I pressed "It is solved": gone', !/problem:/.test(kinds(await post({ action: 'list' }))));
  db.t.hub_loop_events.push({ id: 903, kind: 'chat_not_solved', subject: 'CHAT:' + C1, person_id: DANA, at: ago(0), data: {} }); check('Dana says it is not solved: back', /problem:11/.test(kinds(await post({ action: 'list' }))));
  db.t.hub_loop_events.push(rang(ME, 'ticket_late', 'TKT:' + U('67'), 'Ticket T-67 is past its due date', '/?tkt=' + U('67')), rang(ME, 'ticket_late', 'TKT:' + U('65'), 'Ticket T-65 is past its due date', '/?tkt=' + U('65')), rang(ME, 'tickets_late', 'TKTS:late:' + DANA, '2 tickets of Dana are late', '/?tickets=late&of=' + DANA), rang(ME, 'tickets_today', 'TKTS:today:' + DANA, '1 ticket of Dana is due today', '/?tickets=today&of=' + DANA));
  j = await post({ action: 'list' }); check('passed on to me: Dana\'s late ticket and her list of late ones stand there; the closed one and the list with nothing in it do not', j.things.filter(function (t) { return t.kind === 'watch'; }).map(function (t) { return t.title; }).sort().join() === 'Dana has 2 overdue tickets,Ticket T-67 is past its due date', j.things.filter(function (t) { return t.kind === 'watch'; }));
  db.t.hub_chat_lines.push({ id: 10, chat_id: C1, person_id: DANA, kind: 'text', at: ago(0), body: 'Thank you!' }); db.t.hub_chats[0].last_line_id = 10; db.t.hub_loop_events.push({ id: 904, kind: 'chat_solved', subject: 'CHAT:' + C1, person_id: ME, at: ago(0), data: {} }); check('a thank you I have not opened: it stands here as it stands in Messages', /message:11/.test(kinds(await post({ action: 'list' }))));
  db.t.hub_chat_members[0].read_line_id = 10; check('opened: gone, here and there', !/message:11/.test(kinds(await post({ action: 'list' }))));
  check('not in the list of somebody who has none', (await post({ action: 'list' }, DANA)).state === 'off');
  db.broken = 'tickets'; j = await post({ action: 'list' }); check('the tickets do not answer: the list says so, and does not say they are done', j.ok && j.lost.join() === 'tickets' && /given:70/.test(kinds(j)), j);
  db.broken = 'hub_chats'; j = await post({ action: 'list' }); check('the conversations do not answer: the same', j.ok && j.lost.indexOf('messages') >= 0, j);
  db.broken = 'hub_loop_events'; j = await post({ action: 'list' }); check('the record itself does not answer: no list at all, never an empty one', !j.ok && j.status === 503 && !j.things, j);
  db.broken = ''; stubs.ctx = { readError: true }; j = await post({ action: 'list' }); check('rights not known: no list', !j.ok && j.status === 503, j); stubs.ctx = { role: 'user', isSuperAdmin: false, modules: {}, permissions: {} };
  // the calendar: who still has to answer comes from the entry itself, also when its alert is older than the two weeks of news
  stubs.db = db = fresh(); db.t.hub_loop_events.push({ id: 1, kind: 'list_on', subject: 'LIST:' + ME, person_id: ME, at: ago(9), data: {} }); no = 1; var E1 = 'e1111111-1111-4111-8111-111111111111'; var E2 = 'e2222222-2222-4222-8222-222222222222'; var dayOf = function (n) { return iso(clock + n * 86400000).slice(0, 10); };
  var entry = function (id, title, more) { return Object.assign({ id: id, title: title, event_type: 'meeting', event_date: dayOf(20), event_time: '10:00:00', time_zone: 'America/New_York', all_day: false, status: 'scheduled', event_status: null, cancelled_at: null, completed: false, created_by: DANA, assigned_to: DANA, attendees: [DANA, ME], declined_by: [], accepted_by: [], other_times: {} }, more || {}); };
  db.t.calendar_events = [entry(E1, 'Budget'), entry(E2, 'Truck rates', { created_by: ME, assigned_to: ME, attendees: [ME, DANA], other_times: {} })]; db.t.hub_loop_events.push(rang(ME, 'meeting_change', 'CHNG:' + E1, 'Meeting: Budget · you are invited', '/?meet=' + E1, 20 * 1440), rang(ME, 'meeting_change', 'CHNG:' + E2, 'Meeting moved: Truck rates', '/?meet=' + E2, 20 * 1440));
  var cal = function (x) { return x.things.filter(function (t) { return /^meet:/.test(t.key); }).map(function (t) { return t.kind + ' ' + t.title; }).join(); };
  j = await post({ action: 'list' }); check('an invitation of twenty days ago nobody answered stands there; an old change does not', cal(j) === 'invite Budget' && /10:00 AM/.test(j.things[0].sub), j.things);
  db.t.calendar_events[0].accepted_by = [ME]; check('I said yes, on whatever screen: gone', cal(await post({ action: 'list' })) === '');
  db.t.calendar_events[0].accepted_by = []; db.t.calendar_events[0].other_times[ME] = { date: dayOf(21), time: '11:00', clock: 'America/New_York' }; check('I asked for another time: it waits for Dana, not for me', cal(await post({ action: 'list' })) === '');
  db.t.calendar_events[1].other_times[DANA] = { date: dayOf(21), time: '09:00', clock: 'America/New_York' }; j = await post({ action: 'list' }); check('Dana asks me for another time: it stands there with the time asked for', cal(j) === 'time Truck rates' && /^Asked for: .*9:00 AM/.test(j.things[0].sub), j.things);
  db.t.calendar_events[1].cancelled_at = ago(1); check('called off: nothing to answer', cal(await post({ action: 'list' })) === '');
  db.t.calendar_events[0].other_times = {}; db.t.calendar_events[0].accepted_by = null; check('an entry from before the answers asks nobody', cal(await post({ action: 'list' })) === '');
  db.t.calendar_events[0].accepted_by = []; db.broken = 'calendar_events'; j = await post({ action: 'list' }); check('the calendar does not answer: the list says so', j.ok && j.lost.indexOf('calendar') >= 0, j.lost); check('nothing was changed in the calendar', db.wrong.length === 0, db.wrong);
  db = stubs.db = fresh(); await post({ action: 'give', person: ME, on: true }, LEE);
  for (var i = 0; i < 80; i++) { db.t.hub_loop_events.push(rang(ME, 'ticket_reply', 'TKT:' + '0000000' + (i % 10) + '-0000-4000-8000-0000000000' + (10 + i), 'A reply ' + i, '', 5)); }
  db.t.hub_loop_events.unshift(rang(ME, 'wire_sign_1', 'WIRE:' + W1, 'A wire waits for your signature', '/?wire=' + W1, 30 * 1440)); db.t.wire_packages = [{ id: W1, status: 'draft', signoff1_at: null, signoff2_at: null, updated_at: ago(99999) }];
  j = await post({ action: 'list' }); check('a wire of a month ago under eighty pieces of news: still there', /sign:51/.test(kinds(j)), kinds(j).slice(0, 200));
  // the same sort: forty newer wires that are signed, and more than a thousand lines after the old one
  db.t.hub_loop_events = db.t.hub_loop_events.filter(function (e) { return !/^TKT/.test(e.subject); }); db.t.hub_loop_events.forEach(function (e, k) { e.id = k + 1; }); no = 100;
  for (i = 0; i < 1100; i++) { var id = '0000000' + (i % 4) + '-1111-4000-8000-0000000000' + (10 + i % 40); db.t.hub_loop_events.push(rang(ME, 'wire_sign_1', 'WIRE:' + id, 'A wire waits for your signature', '/?wire=' + id, 60)); if (i < 40) { db.t.wire_packages.push({ id: id, status: 'paid', signoff1_at: ago(50), signoff2_at: ago(50), updated_at: ago(50) }); } }
  j = await post({ action: 'list' }); check('the old wire under forty newer signed ones and 1100 lines: still there, alone', kinds(j) === 'sign:51', kinds(j).slice(0, 300));
}

async function screens() {
  console.log('\n7. On the screen');
  pretendClock();
  global.document = { body: {}, visibilityState: 'visible', addEventListener: add, removeEventListener: del, querySelector: function () { return null; } };
  global.window = { addEventListener: add, removeEventListener: del, scrollTo: function () {}, scrollY: 0, innerWidth: 1366, location: { search: '', href: 'https://hub.example/', pathname: '/' }, history: { state: null, replaceState: function () {} }, localStorage: storage('localStorage'), sessionStorage: storage('sessionStorage') };
  var m = new Module(path.join(__dirname, 'small-hub-one-list.jsx')); m.filename = m.id; m.paths = Module._nodeModulePaths(__dirname);
  m._compile(require('sucrase').transform(small.source(rd('src/app/page.jsx')), { transforms: ['jsx', 'imports'], production: true }).code, m.id);
  var React = require('react'); var HC = require('../src/components/HubChats.jsx'); var PA = require('../src/components/PhoneAlerts.jsx'); var NO = require('../src/lib/now-open.js'); var OL = require('../src/components/OneList.jsx');
  var s = null; var settle = async function () { await s.settle(25); };
  var touch = function () { (on.pointerdown || []).slice().forEach(function (f) { f({}); }); };
  var later = async function (ms) { var end = clock + ms; while (clock < end) { clock = Math.min(end, clock + 250); if (clock % 60000 < 250) { touch(); } var due = timers.filter(function (t) { return t.at <= clock; }); if (!due.length) { continue; } due.forEach(function (t) { if (t.every) { t.at = clock + t.every; } else { timers = timers.filter(function (x) { return x !== t; }); } t.fn(); }); await settle(); } await settle(); };
  var by = function (k, v, from) { return s.all(function (n) { return n.props[k] === v; }, from); }; var one = function (k, v, from) { return by(k, v, from)[0]; };
  var click = async function (n) { if (!n) { throw new Error('nothing to press'); } clock += 50; touch(); s.press(n); await settle(); await later(700); };
  var up = function () { var out = []; if (one('data-one-list', 'box')) { out.push('list'); } if (one('data-team-popup', 'box')) { out.push('team'); } if (one('data-phone-alerts', 'pop-host')) { out.push('alert'); } if (one('data-meeting', 'box')) { out.push('meeting'); } if (one('data-hub-chats', 'agree-box')) { out.push('agreement'); } if (one('data-hub-chats', 'boxes')) { out.push('messages box'); } if (one('data-hub-chats', 'panel')) { out.push('Messages'); } return out.join(', '); };
  var screen = function () { var n = s.all(function (x) { return !!x.props['data-screen']; })[0]; return n.props['data-screen'] + (n.props['data-what'] ? ' ' + n.props['data-what'] : ''); };
  var line = function (title, from) { return by('data-one-list', 'line', from).filter(function (l) { return s.text(l).indexOf(title) >= 0; })[0]; };
  var press = function (title, what) { var l = line(title); return click(l && one('data-one-list', what || 'open', l)); };
  var bar = function (place) { var n = one('data-one-list', 'bar'); return n ? s.text(one('data-wait-strip', 'count', n)) : ''; };
  var tab = function () { var n = one('data-one-list', 'tab'); return n ? s.text(one('data-one-list', 'tab-n', n)) + (n.props['data-new'] === '1' ? ' new' : '') : ''; };
  // what waits for Sam: the pretend Hub's own alerts, and the facts the server would read for them
  var give = function (h) {
    h.list.state = 'on'; h.team = []; h.closedTicket = false; h.signed = false; h.said = true; h.dateIn = false;
    h.facts = function () { var f = nothing(); f.alerts = h.alerts;
      if (!h.signed) { f.alerts = f.alerts.concat([alert(70, 'wire_sign_1', 'WIRE:' + W1, 'A wire waits for your signature', '/?wire=' + W1)]); }
      f.messages = h.said ? [row(h.C1, 'Release 1002-9001, count', { ack: [31, 32] })] : []; if (h.asks.length) { f.messages.push(row(h.AG, 'Agreement · Holiday cover for the office', { kind: 'agreement', id: h.AG, chat: h.C2, ack: [] })); }
      f.tickets.late = h.closedTicket ? [] : [ticket(h.TKT, 4, 'Call the trucker about the pick-up')]; if (!h.closedTicket) { f.tickets.open[h.TKT] = true; }
      f.own = { own_date1: { state: 'open', rows: h.dateIn ? [] : ['1899', '1901', '1902', '1903'].map(function (o) { return { id: 'o' + o, kind: 'order', open: o, no: o, why: 'The load date is missing', point: '', at: clock - 60000 }; }) } }; return f; };
  };
  var sign = async function (change, keep) {
    if (s) { s.close(); } HC.forgetChats(); PA.forgetMyAlerts(); OL.forgetList(); NO.forgetOpen(); NO.forgetWaits(); NO.setQuiet(false); timers = []; on = {}; if (!keep) { kept.localStorage = {}; kept.sessionStorage = {}; clock += 7200000; hub = small.pretendHub(Date.now); }
    if (change) { change(hub); }
    s = mini.mount(React.createElement(m.exports.default, { me: hub.ME, teamUsers: hub.users, team: hub.team, invoices: [], dbInsert: function () { return Promise.resolve(); } }));
    await later(6000); hub.calls.length = 0;
  };
  await sign(function (h) { h.team = []; });
  check('switched off: everything is as today, no list, no tab, the Phone alerts box on Home', /alert/.test(up()) && !/list/.test(up()) && !tab() && one('data-old-feed', '1') && !one('data-one-list', 'home'), up());
  hub.calls.length = 0; await later(40 * 60000); check('and the Hub is not asked again and again whether it is on', !hub.calls.some(function (c) { return c.url === '/api/one-list'; }));

  await sign(give); var text = s.text(one('data-one-list', 'box'));
  check('switched on: ONE box, and no other one over or under it', up() === 'list', up());
  check('it says how many, in two parts, with what to do', /things wait for you/.test(text) && /Do now/.test(text) && /Can wait today/.test(text) && text.indexOf('Do now') < text.indexOf('Can wait today') && /Close it or give a new date/.test(text), text);
  check('four orders with the same question are one line', !!line('4 orders wait for you') && !line('Order 1901'), text);
  check('on Home the list stands in the place of the Phone alerts box', !!one('data-one-list', 'home') && !one('data-old-feed', '1'));
  check('the tab of Messages does not blink beside it, and still says how many are new', !one('data-hub-chats', 'tab').props['data-hub-blink'] && /NEW/.test(s.text(one('data-hub-chats', 'tab'))), s.text(one('data-hub-chats', 'tab')));
  var n0 = Number(text.match(/(\d+) things wait/)[1]);
  await press('Call the trucker about the pick-up'); check('OPEN a ticket: the ticket alone, nothing over it', up() === '' && screen() === 'ticket ' + hub.TKT, [up(), screen()]);
  check('the bar says where I am in the list', new RegExp('^\\d+ of ' + n0 + ' · Late ticket: ').test(bar()), bar());
  await later(3 * 60000); check('minutes later still alone; the ticket is not done, so it did not leave the list', up() === '' && new RegExp(' of ' + n0 + ' ').test(bar()), [up(), bar()]);
  hub.closedTicket = true; await later(65000); check('closed (here or by somebody else): the bar says so, and nothing jumps', bar() === 'Done, off your list. ' + (n0 - 1) + ' wait' && screen() === 'ticket ' + hub.TKT && up() === '', [bar(), screen(), up()]);
  await click(one('data-wait-strip', 'next')); check('NEXT opens the next thing of the list, alone', screen() !== 'ticket ' + hub.TKT && up() === '', [screen(), up()]);
  await click(one('data-wait-strip', 'list')); check('LIST shows the list again, without the ticket', up() === 'list' && !line('Call the trucker', one('data-one-list', 'box')), up());
  check('opened by the person: it has Close, not "in 30 minutes"', !!one('data-one-list', 'close') && !one('data-one-list', 'later'));
  await click(one('data-one-list', 'close')); check('closed: nothing comes instead of it', up() === '', up()); await later(5 * 60000); check('and it does not come back by itself', up() === '', up());

  await sign(function (h) { give(h); h.alerts = []; }); await press('Release 1002-9001, count', 'ack');
  check('Acknowledge on the line: saved with every message it stands for, and the line is gone at once', hub.calls.some(function (c) { return c.url === '/api/open-lists' && c.action === 'ack' && c.lines.join() === '31,32'; }) && !line('Release 1002-9001'), hub.calls.map(function (c) { return c.url + ' ' + c.action; }));
  await click(one('data-one-list', 'show', line('4 orders wait for you'))); check('SHOW opens the four orders right there', !!line('Order 1901') && up() === 'list'); await press('Order 1901');
  check('and OPEN shows that order alone', up() === '' && /orders/.test(screen()), [up(), screen()]);

  await sign(give); await click(one('data-one-list', 'later')); await click(one('data-do', 'menu-customers')); await click(one('data-one-list', 'tab')); await press('Call the trucker about the pick-up'); check('in a ticket the bar is enough, no tab beside it', up() === '' && !!bar() && !tab(), [up(), bar(), tab()]);
  await click(one('data-do', 'back')); await later(1500); check('Back out of it on another screen: the list comes again with what still waits', up() === 'list' && screen() === 'customers', [up(), screen()]);
  await sign(give); await press('Holiday cover for the office'); check('an agreement opens alone', up() === 'agreement', up());
  await sign(give); await press('Holiday cover for the office'); check('the line in its box counts the others, not the one that is open', new RegExp('^' + (n0 - 1) + ' more wait for you').test(s.text(one('data-wait-strip', 'line'))), s.text(one('data-wait-strip', 'line')));
  await sign(give); await press('Release 1002-9001, count'); check('a message opens in Messages', up() === 'Messages', up());
  await click(one('data-hub-chats', 'panel-close') || one('data-hub-chats', 'close') || s.button(/close/i, one('data-hub-chats', 'panel'))); await later(1500);
  check('closed on Home: the list stands on Home, no box comes over it', up() === '' && !!one('data-one-list', 'home'), up());

  await sign(give); await click(one('data-one-list', 'later')); await later(60000); check('Remind me in 30 minutes: it goes, all of it', up() === '' && hub.list.later > clock, up()); check('no tab on Home, where the list stands', !tab()); await click(one('data-do', 'menu-customers')); check('on another screen the tab says how many wait', tab() === String(n0), tab());
  await sign(null, true); check('the page read again: it does not come before its time', up() === '', up()); await later(31 * 60000); check('after 30 minutes it comes again', up() === 'list', up());
  await press('Release 1002-9001, count'); await click(s.button(/close/i, one('data-hub-chats', 'panel'))); hub.calls.length = 0; await later(90 * 60000); check('and that was once: something was opened and closed again, and it stays away, however often the Hub is asked', up() === '' && !hub.calls.some(function (c) { return c.action === 'shown'; }), [up(), hub.calls.filter(function (c) { return c.action === 'shown'; }).length]);
  await sign(give); await click(one('data-one-list', 'later')); await sign(null, true); check('nor do the old boxes flash up', up() === '', up());

  await sign(give); await click(one('data-one-list', 'later')); await click(one('data-do', 'menu-customers')); hub.alerts = [hub.alert(20, 'ticket_reply', 'TKT:' + hub.MEET, 'A reply on your ticket', 'T-0139 · from Kim', '/?tkt=' + hub.MEET, 0)].concat(hub.alerts); await later(4 * 60000);
  check('something new while I work: it does not cover anything, the number goes up and the tab blinks', up() === '' && tab() === (n0 + 1) + ' new', [up(), tab()]);
  await click(one('data-one-list', 'tab')); check('a press on the tab shows the list, and it stops blinking', up() === 'list'); await click(one('data-one-list', 'close')); check('seen', !/new/.test(tab()), tab());

  await sign(function (h) { give(h); h.team = [Object.assign({}, h.team[0] || { id: 'm1', posted_by: h.DANA, active: true, created_at: h.ago(5) }, { id: 'm1', title: 'New holiday calendar', body: 'Please look.', priority: 'normal' })]; });
  check('a message to the team stands in the list, not over it', up() === 'list' && !!line('New holiday calendar'), up()); await press('New holiday calendar'); check('OPEN shows it with its own Acknowledge', up() === 'team', up());
  await later(1000); await click(one('data-team-popup', 'ack') || s.button(/acknowledge/i, one('data-team-popup', 'box'))); await later(1500); check('acknowledged: it is off the list, and no other box came', !/team/.test(up()) && !line('New holiday calendar'), up());
  await sign(function (h) { give(h); h.list.later = clock + 9e6; h.team = [{ id: 'm9', title: 'Water in the hall', body: 'Do not enter.', priority: 'urgent', posted_by: h.DANA, active: true, created_at: h.ago(1) }]; }); check('an URGENT message to the team comes by itself', up() === 'team', up());
  await sign(function (h) { give(h); h.list.later = clock + 9e6; var at = Math.round((clock + 12 * 60000) / 60000); h.alerts = [h.alert(30, 'meeting_soon', 'MEET:' + h.MEET + ':' + at, 'Meeting in 15 minutes: Year-end call', '', '/?meet=' + h.MEET, 1)]; }); check('a meeting in 15 minutes comes by itself', up() === 'alert', up());
  await sign(function (h) { give(h); h.list.later = clock + 9e6; }); check('nothing else does: no alert, no message, no agreement', up() === '', up());

  await sign(give); await click(one('data-one-list', 'old')); await later(5000); check('THE OLD WAY: one press, and everything is as before, with the Phone alerts box on Home', hub.list.state === 'may' && /alert/.test(up()) && !tab() && one('data-old-feed', '1'), up());
  await click(one('data-one-list', 'new')); await later(5000); check('and one press on Home brings the list again', hub.list.state === 'on' && !one('data-old-feed', '1') && !!one('data-one-list', 'home'), up());

  await sign(give); hub.listFault = true; await later(4 * 60000); check('the Hub cannot read it for a while: the lines stay, nothing is called done', up() === 'list' && !!line('Call the trucker'), up());
  await click(one('data-one-list', 'later')); await later(12 * 60000); check('longer than ten minutes: the boxes of before come, so nothing is missed', /alert/.test(up()), up()); hub.listFault = false; await later(4 * 60000); check('it answers again: the list alone', !/alert/.test(up()), up());
  await sign(give); await sign(function (h) { h.listFault = true; }, true); check('not read right after sign-in: the first minute is quiet', up() === '', up()); await later(3 * 60000); check('then the boxes come as before', /alert/.test(up()), up());
  await sign(function (h) { give(h); h.listFault = true; }); check('not read even once: Home says so and shows no empty list', !/list/.test(up()) && /could not be read/.test(s.text(one('data-one-list', 'home'))), s.text(one('data-one-list', 'home')));
  await sign(function (h) { give(h); h.alerts = []; h.asks = []; h.signed = h.closedTicket = h.dateIn = true; h.said = false; }); check('nothing waits: no box, no tab, Home says so', up() === '' && !tab() && /Nothing waits for you/.test(s.text(one('data-one-list', 'home'))), up());

  // what the review of 28 Dec found
  await sign(function (h) { give(h); h.closedTicket = true; var f0 = h.facts; h.facts = function () { var f = f0(); f.tickets.open[h.TKT] = true; return f; }; });
  await press('A ticket is assigned to you'); await later(65000); check('a new ticket that was only looked at: the bar says seen, never done', /^Seen, off your list\./.test(bar()) && !NO.listBar().done, bar());
  await sign(function (h) { give(h); var f0 = h.facts; h.facts = function () { var f = f0(); f.messages = null; return f; }; }); check('the messages cannot be read, once: the list, and it says so', up() === 'list' && /could not read your messages/.test(s.text(one('data-one-list', 'box'))), up());
  await click(one('data-one-list', 'later')); await later(3 * 60000); check('not read again: the boxes of the messages come as before', !NO.isQuiet() && /messages box|agreement|alert/.test(up()), up());
  await sign(function (h) { give(h); h.alerts = []; h.asks = []; h.signed = h.closedTicket = h.dateIn = true; h.said = false; var f0 = h.facts; h.facts = function () { var f = f0(); f.messages = null; return f; }; }); check('nothing else there: Home does not say that nothing waits', /Not everything could be read/.test(s.text(one('data-one-list', 'home'))), s.text(one('data-one-list', 'home')));
  await sign(function (h) { give(h); h.alerts = []; h.asks = []; h.signed = h.closedTicket = h.dateIn = true; h.said = false; var f0 = h.facts; h.facts = function () { var f = f0(); f.alerts = [alert(81, 'own_t1', 'OWN:own_t1:s', 'Water the plants', ''), alert(82, 'own_t2', 'OWN:own_t2:s', 'Order paper', '')]; f.own = { own_t1: { state: 'time' }, own_t2: { state: 'time' } }; return f; }; }); check('only things without a link: no "Start with the first" that does nothing', up() === 'list' && !one('data-one-list', 'start'), up());
  await sign(give); await press('Call the trucker about the pick-up'); await click(one('data-do', 'menu-customers')); await later(33 * 60000);
  check('left by the menu: its time runs out, and no box comes over the other screen because of it', up() === '' && screen() === 'customers' && !!tab(), [up(), screen(), tab()]);
  await sign(give); await click(one('data-one-list', 'later')); await click(one('data-do', 'menu-customers')); await click(one('data-one-list', 'tab')); await press('Call the trucker about the pick-up'); (on.keydown || []).forEach(function (f) { f({ target: { tagName: 'INPUT' } }); }); await click(one('data-do', 'back')); await later(1500); check('and not while they type', up() === '', up());
  await sign(give); var slow = null; var ans = hub.answer; hub.answer = function (u, b) { var a = ans(u, b); if (u === '/api/one-list' && b.action === 'list' && !slow) { slow = JSON.parse(JSON.stringify(a)); return new Promise(function (ok) { slow.go = function () { ok(slow); }; }); } return a; };
  OL.readList(); await settle(); await click(one('data-one-list', 'old')); await later(500); if (slow && slow.go) { slow.go(); } await later(1500); check('an answer that was on its way when "The old way" was pressed does not bring the list back', hub.list.state === 'may' && !NO.isQuiet() && !!one('data-old-feed', '1'), [hub.list.state, NO.isQuiet()]);

  // and the second one, the same day
  var empty = function (h) { give(h); h.alerts = []; h.asks = []; h.signed = h.closedTicket = h.dateIn = true; h.said = false; };
  await sign(empty); hub.listFault = true; await later(30 * 60000); check('nothing waited, then the Hub cannot be read for half an hour: Home does not go on saying that nothing waits', !/Nothing waits/.test(s.text(one('data-one-list', 'home'))) && /could not be read/.test(s.text(one('data-one-list', 'home'))), s.text(one('data-one-list', 'home')));
  await sign(give); await click(one('data-one-list', 'later')); hub.listFault = true; await later(20 * 60000); check('with lines: it says how old they are', /What stands here is from \d+ minutes ago/.test(s.text(one('data-one-list', 'home'))), s.text(one('data-one-list', 'home')));
  await sign(empty); await click(one('data-do', 'menu-customers')); await later(2 * 3600000); hub.signed = false; await later(4 * 60000); check('nothing waited at the start; two hours later a wire comes: the tab blinks, no box over the work', up() === '' && tab() === '1 new', [up(), tab()]);
  await sign(function (h) { empty(h); h.asks = [{ id: h.AG, number: 15, chat: h.C2, by: h.ME, at: ago(300), subject: 'Holiday cover for the office', words: 'Lee covers December 28.', belongs: '', people: [h.ME, h.LEE], ended: 'not_agreed', endedBy: h.LEE, note: 'I am away', endedAt: ago(5), names: {} }];
    h.facts = function () { var f = nothing(); f.ended = h.asks.map(function (a) { return { id: a.id, chat: a.chat, subject: a.subject, ended: a.ended, at: a.endedAt }; }); return f; }; var a0 = h.answer; h.answer = function (u, b) { if (b && b.action === 'agree_seen') { h.asks = []; h.seen = b.id; } return a0(u, b); }; });
  check('how my agreement ended: a line, no box of its own', up() === 'list' && !!line('Not agreed: Holiday cover'), up()); await press('Not agreed: Holiday cover'); var e9 = one('data-hub-chats', 'agree-ended'); check('OPEN shows how it ended, with the reason, and the Hub knows that I saw it', !!e9 && /I am away/.test(s.text(e9)) && hub.seen === hub.AG, [up(), hub.seen]);
  await later(1500); await click(one('data-hub-chats', 'agree-ended-ok')); await later(65000); check('OK: the line is gone', !line('Not agreed') && !one('data-hub-chats', 'agree-ended') && /Nothing waits for you/.test(s.text(one('data-one-list', 'home'))), up());
  await sign(give); await press('Call the trucker about the pick-up'); check('from the list: the strip says where I am', /Late ticket/.test(bar()), bar()); OL.openedElsewhere(); await later(300); check('then something opened by an alert: the strip no longer speaks of the ticket', !/Late ticket/.test(bar()) && /things wait for you/.test(bar()), bar());
  hub.closedTicket = true; await later(65000); check('and does not call the other thing done when the ticket is closed', !/Done/.test(bar()), bar());
  await sign(function (h) { empty(h); h.facts = function () { var f = nothing(); f.alerts = [alert(90, 'task_late', 'TASK:p1:a:pay', 'A payment has no bill', ''), alert(91, 'own_t1', 'OWN:own_t1:s', 'Water the plants', '')]; f.tasks = { 'TASK:p1:a:pay': true }; f.own = { own_t1: { state: 'time' } }; return f; }; });
  check('work without a page of its own has no press: it goes when it is done', !one('data-one-list', 'got', line('A payment has no bill')) && !one('data-one-list', 'open', line('A payment has no bill'))); check('news without one has Got it', !!one('data-one-list', 'got', line('Water the plants')));
  await sign(give); await click(one('data-one-list', 'later')); await click(one('data-do', 'menu-customers')); await later(29 * 60000); await click(one('data-one-list', 'tab')); await later(2 * 60000); await click(one('data-one-list', 'close')); await later(5 * 60000); check('the list looked at just when the 30 minutes ended, and closed: it does not come again', up() === '', up());
  await sign(function (h) { give(h); h.team = [{ id: 'm9', title: 'The gate is broken', body: 'Use the north gate.', priority: 'urgent', posted_by: h.DANA, target_user: null, active: true, created_at: ago(5) }]; }); check('an urgent message to the team is on the screen when the Hub opens: the list does not take its place', up() === 'team', up());
  await click(one('data-team-popup', 'ack')); await later(3000); check('acknowledged: now the list comes', up() === 'list', up());
  await sign(function (h) { give(h); h.list.state = 'may'; }); await click(one('data-one-list', 'new')); await later(3000); check('"Use the list" on Home: it stands on Home, and no box comes over it', !!one('data-one-list', 'home') && !/list/.test(up()), up());

  s.close(); hub = small.pretendHub(Date.now); var gave = []; s = mini.mount(React.createElement(OL.OneListTeam, { call: function (b) { if (b.action === 'give') { gave.push(b.on); } return Promise.resolve({ ok: true, people: [{ id: hub.DANA, name: 'Dana', state: gave.length ? 'off' : 'may' }] }); } })); await later(500);
  check('a person who went back to the old way still has the list: ON, and it says so', s.text(one('data-one-list', 'give')) === 'ON' && /went back to the old way/.test(s.text(one('data-one-list', 'person')))); await click(one('data-one-list', 'give')); check('one press takes it away', gave.join() === 'false' && s.text(one('data-one-list', 'give')) === 'OFF', gave);
  s.close(); hub = small.pretendHub(Date.now); s = mini.mount(React.createElement(OL.OneListTeam, { call: function (b) { return Promise.resolve(hub.answer('/api/one-list', b)); } })); await later(500);
  check('the owner\'s switch: everybody OFF', by('data-one-list', 'give').length === 4 && by('data-one-list', 'give').every(function (n) { return s.text(n) === 'OFF'; })); await click(by('data-one-list', 'give')[1]); check('one press gives it to that person alone', by('data-one-list', 'give').map(function (n) { return s.text(n); }).join() === 'OFF,ON,OFF,OFF', by('data-one-list', 'give').map(function (n) { return s.text(n); }));
  s.close();
}

(async function () {
  try { rules(); await server(); await screens(); } catch (e) { fail++; console.log('  ✗ the check stopped: ' + (e && e.stack || e)); }
  console.log('\n8. In its place');
  var page = rd('src/app/page.jsx');
  check('a message to the team sounds once for a person with the list, not every minute; an urgent one as before', /if \(!hasUrgent && isQuiet\(\) && unacked\.every\(a => annRang\.current\[myId \+ '\|' \+ a\.id\]\)\) return;\n\s*unacked\.forEach\([^\n]*\n\s*playAlarmSound\(hasUrgent\);/.test(page));
  check('the same line can be opened again at once, also bills, My tasks and a question about a draft', /\(tkt\|wire\|bills\|work\)=/.test(page) && /lastAskOpened\.current = \{ order: 0, at: 0 \};[^\n]*\n\s*openHubLink\(o\.url\);/.test(page));
  check('what an alert or a link opens takes the strip off the thing of the list; what the list opens does not', (page.match(/if \(!byList\.current\) openedElsewhere\(\);/g) || []).length === 2 && /const openWaiting = \(o, x, left\) => \{ byList\.current = true; try \{ openOfList\(o, x, left\); \} finally \{ byList\.current = false; \} \};/.test(page));
  check('answered on Home or in an alert: the list looks again at once; a calendar link opens before the list; a shipment opened from the calendar takes the strip off', /const saidInCalendar = \(words\) => \{ if \(toast\) toast\.success\(words\); listAgain\(\); \};/.test(page) && /chat\|meet\|cal\|order/.test(rd('src/components/OneList.jsx')) && /if \(side !== 'egypt' \|\| !id\) return;\s*openedElsewhere\(\);/.test(page) && /answerOf=\{answerInAlert\}/.test(page));
  check('the owner\'s switch stands on Alerts & messages, a screen of the owner alone', /tab === 'alertsmessages' && isSuperAdmin && alertsOwner && \(\s*<SafeSection label="Alerts & messages"><AlertsMessages listCall=\{oneListCall\}/.test(page));
  check('the Phone alerts box on Home is only wrapped, not changed', /<OneListHome ackCall=\{openListCall\}>[^\n]*\n\s*<PhoneAlertsFeed onOpenLink=\{openHubLink\}/.test(page));
  check('one place on Home: the messages that wait stand in the Phone alerts box, or in the one list instead of it, never in both', !/<WaitingMessages/.test(page) && (page.match(/<PhoneAlertsFeed /g) || []).length === 1 && (page.match(/<OneListHome /g) || []).length === 1 && !/WaitingMessages/.test(rd('src/components/OneList.jsx')));
  check('no word about who else can read something, anywhere in it', !/(owner|admin|boss|super)[^\n]{0,40}(can|may) (read|see)/i.test(rd('src/components/OneList.jsx') + rd('src/lib/one-list.js')));
  var mine = rd('src/components/OneList.jsx').match(/"tab"\]\{top:calc\(50% \+ (\d+)px\)/g).map(function (x) { return Number(x.match(/\+ (\d+)/)[1]); }); var half = rd('src/lib/side-tabs.js').match(/half: (\d+)/g).map(function (x) { return Number(x.slice(6)); });
  check('the tab stands under the one of Messages at both sizes, also when that has a number on it', mine.length === 2 && mine[0] >= half[0] + 4 && mine[1] >= half[1] + 4, [mine, half]);
  check('the runner list has this test', /test-one-list\.cjs/.test(rd('scripts/run-accounting-bank-regression.js')));
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();

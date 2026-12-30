// v55.83-AMQ — MY OPEN ITEMS: one list of everything that is open for a person, for everybody. Max 30 Dec 2026: "there should be an alert for all your
// open issues, a reminder, and then listed on one alert. So you can go in and you can go back to that box"; "build it and put it live for everyone".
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
var nothing = function () { return { alerts: [], chats: [], agrees: [], today: [], tickets: { today: [], late: [], soon: [], nodate: [], open: {} }, tasks: {}, own: {} }; };
var facts = function (change) { var f = nothing(); change(f); return f; };
var of = function (f) { return O.thingsOf(f, clock); }; var keys = function (f) { return of(f).items.map(function (x) { return x.kind + ' ' + x.key; }); };
var chatRow = function (chat, state, more) { return Object.assign({ chat: chat, subject: 'Truck list', state: state, resp: state === 'problem' || state === 'mine', problem: state === 'problem', sub: 'Started by Dana', at: clock - 3600000 }, more || {}); };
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
  f = facts(function (x) { x.own = { own_q1: { state: 'open', rows: [{ id: 'o7', kind: 'order', open: '7', no: '1002-9302', why: 'Nothing in the order queue', point: 'queue', at: clock - 5000, loads: 'loads today at 10:00 AM' }] } }; });
  got = of(f).items[0]; check('an order that loads within 24 hours with nothing in the order queue: red, and it says when it loads', got.kind === 'soon' && O.KINDS.soon.color === 'red' && got.sub === 'Loads today at 10:00 AM · nothing in the order queue', got);
  f = facts(function (x) { x.alerts = [alert(5, 'ticket_assigned', 'TKT:' + T1, 'A ticket is assigned to you', '/?tkt=' + T1), alert(6, 'tickets_late', 'TKTS:late', '1 of your tickets is late', '/?tickets=late')]; x.tickets.late = [ticket(T1, 4)]; x.tickets.open[T1] = true; });
  check('a late ticket with two alerts is one line, and says how late it is', keys(f).join() === 'late ticket:' + T1 && of(f).items[0].sub === '4 days late' && of(f).items[0].ids.join() === '5', of(f));
  f.tickets.late = []; f.tickets.open = {}; check('closed or given to somebody else: gone', keys(f).length === 0, keys(f));
  f.tickets.open[T1] = true; check('a ticket given to me, with a date that is not over: a new ticket, until I looked at it', keys(f).join() === 'given ticket:' + T1, keys(f));
  f.alerts[0].done_at = ago(1); check('looked at: it comes again on its day', keys(f).length === 0, keys(f));
  f.tickets.soon = [ticket(T1, 0)]; check('due tomorrow: it stands there', keys(f).join() === 'tomorrow ticket:' + T1, keys(f));
  f = facts(function (x) { x.setup = { phone: false, computer: true }; x.alerts = [alert(1, 'wire_sign_1', 'WIRE:' + W1, 'A wire waits for your signature', '/?wire=' + W1), alert(2, 'preload_ask', 'ASK:1900', 'A question about order 1900', '/?ask=1900'), alert(3, 'setup_both', 'SETUP:x', 'Turn on alerts on your phone', '/?setup=both')]; });
  got = of(f).items; check('a wire to sign, a question, and the phone that gets no alerts', got.map(function (x) { return x.kind; }).sort().join() === 'ask,setup,sign' && got.filter(function (x) { return x.kind === 'setup'; })[0].title === 'Alerts are not on yet on your phone', got);
  f.setup = { phone: true, computer: true }; f.alerts.forEach(function (a) { a.done_at = ago(0); a.done_how = 'Signed'; }); check('settled by the Hub\'s own records: gone', keys(f).length === 0);
  f = facts(function (x) { x.closed = 3; x.alerts = [alert(1, 'ticket_reply', 'TKT:' + T2, 'A reply on your ticket', '/?tkt=' + T2), alert(2, 'meeting_change', 'CHNG:' + T2, 'Meeting moved: Year-end call', '/?meet=' + T2), alert(3, 'tickets_closed', 'TKTS:closed', '3 of your tickets were closed', '/?tickets=closed')]; });
  check('news: a reply, a meeting that was moved, the tickets others closed yesterday (one line)', keys(f).length === 3 && keys(f).every(function (k) { return /^news/.test(k); }), keys(f));
  var inv = function (asks, title, opened) { return facts(function (x) { x.asks = asks; var a = alert(3, 'meeting_change', 'CHNG:' + T1, title || 'Meeting: Budget · you are invited', '/?meet=' + T1); if (opened) { a.done_at = ago(1); } x.alerts = [a]; }); };
  var ask1 = {}; ask1[T1] = { what: 'come', title: 'Budget', sub: 'Tue, Jan 5 · 10:00 AM New York' }; got = of(inv(ask1, '', true)).items;
  check('an invitation is no news: it stays though it was opened, says when, and OPEN goes to the entry', got.length === 1 && got[0].kind === 'invite' && got[0].title === 'Budget' && /10:00 AM/.test(got[0].sub) && got[0].todo === 'Say if you can come' && got[0].open.url === '/?meet=' + T1 && got[0].ids.join() === '3', got);
  var said = {}; said[T1] = { what: '', title: 'Budget', sub: '' }; check('answered on Home, or too late for an answer: gone, though its alert was never opened', keys(inv(said)).length === 0 && keys(inv(said, 'Meeting: Budget · can you come?')).length === 0 && keys(inv(said, 'Dana asks for another time: Budget')).length === 0);
  check('any other change of that entry is news until it was opened', keys(inv(said, 'Meeting moved: Budget')).join() === 'news meet:' + T1 && keys(inv(said, 'Meeting moved: Budget', true)).length === 0 && keys(inv({}, 'New task for you')).join() === 'news meet:' + T1);
  ask1[T1].what = 'time'; check('somebody asks me for another time: it stays until I moved it or kept it', keys(inv(ask1, 'Dana asks for another time: Budget', true)).join() === 'time meet:' + T1, keys(inv(ask1, '', true)));
  got = of(inv(null, '', true)); check('the calendar cannot be read: an invitation that stood there stays, and the list says so', got.lost.join() === 'calendar' && O.keepLost([{ key: 'meet:' + T1, kind: 'invite', title: 'Budget' }], got.items, got.lost, clock).map(function (x) { return x.key + ' ' + x.kind; }).join() === 'meet:' + T1 + ' invite', got);
  got = of(inv(null)); check('not opened and not known: still that one line, not a second one', O.keepLost([{ key: 'meet:' + T1, kind: 'invite', title: 'Budget' }], got.items, got.lost, clock).map(function (x) { return x.kind; }).join() === 'invite', got);

  console.log('\n2. Messages: not opened, responsible for, to confirm; agreements; today; the team');
  f = facts(function (x) { x.chats = [chatRow(C1, 'unread', { sub: 'From Dana' })]; x.agrees = [{ id: U('21'), chat: C2, title: 'Holiday cover', sub: 'Lee waits', at: iso(clock) }]; x.alerts = [alert(4, 'answer_late', 'ANSW:' + C1 + ':7', 'A message waits 48 hours', '/?chat=' + C1), alert(5, 'chat_line', 'CHAT:' + C1, 'Message', '/?chat=' + C1), alert(6, 'messages_wait', 'DAILY:messages', '1 message', '/?list=messages'), alert(7, 'my_items', 'DAILY:mine', 'You have 9 open items', '/?list=mine')]; });
  got = of(f).items; check('a conversation is one line, whatever rang about it; an agreement is one of its own; the alert of the morning is none', got.length === 2 && got[0].kind === 'unread' && /^More than 48 hours/.test(got[0].sub) && got[0].open.to === 'chat' && got[1].kind === 'agree' && got[1].title === 'Holiday cover' && got[1].open.to === 'agreement', got);
  f.chats = [chatRow(C1, 'unread', { problem: true, resp: true })]; got = of(f).items[0]; check('a problem I am responsible for that I have not opened: with the messages not opened, marked, and it says so', got.kind === 'unread' && got.chip === 'Problem' && /You are responsible/.test(got.todo) && O.mustClose(got), got);
  check('no line anywhere has an Acknowledge that ends it', !/"ack":[^n]/.test(JSON.stringify(of(f).items)) && /does not close it/.test(O.RESPONSIBLE.words));
  got = of(facts(function (x) { x.chats = [chatRow(C1, 'problem'), chatRow(C2, 'mine'), chatRow(U('13'), 'confirm')]; })).items; check('responsible: a problem, and a message that is not marked as one; to confirm: not my responsibility any more', got.map(function (x) { return x.kind + O.mustClose(x); }).join() === 'problemtrue,minetrue,confirmfalse' && O.groupOf('problem').key === O.groupOf('mine').key, got);
  var start = clock + 12 * 60000; var min = function (ms) { return Math.round(ms / 60000); };
  f = facts(function (x) { x.today = [{ id: T1, type: 'meeting', title: 'Year-end call', sub: '10:12 AM New York', start: start }, { id: T2, type: 'reminder', title: 'Send the papers', sub: 'Today, no time set', start: 0 }]; x.alerts = [alert(1, 'meeting_soon', 'MEET:' + T1 + ':' + min(start), 'Meeting in 15 minutes: Year-end call')]; });
  got = of(f).items; check('the meetings and reminders of today, each once, also when it rang already', got.length === 2 && got[0].title === 'Year-end call' && got[0].ids.join() === '1' && got[1].chip === 'Reminder' && got[1].todo === 'Do it, then mark it done' && O.groupOf(got[0].kind).key === 'day' && O.startsIn(got[0].start, clock) === 'Starts in 12 minutes', got);
  check('a meeting that started', O.startsIn(clock - 60000, clock) === 'Started 1 minute ago' && O.startsIn(clock, clock) === 'Starts now' && O.startsIn(0, clock) === '');
  var meet = function (title, m) { return alert(1, title.indexOf('Reminder') === 0 ? 'calendar_reminder' : 'meeting_soon', 'MEET:' + C1 + ':' + min(clock - m * 60000), title, '/?meet=' + C1); };
  check('a meeting of five days ago nobody opened is not there', keys(facts(function (x) { x.alerts = [meet('Meeting: Budget', 7200)]; })).length === 0); got = of(facts(function (x) { x.alerts = [meet('Reminder: Pay the rent', 7200)]; })).items[0]; check('a reminder of five days ago is news, and says when it was', got.kind === 'news' && got.title === 'Pay the rent' && got.sub === 'It was 5 days ago', got);
  got = O.teamThings([{ id: 'm1', title: 'New holiday calendar', priority: 'normal', posted_by: DANA, created_at: ago(9) }, { id: 'm2', title: 'Water in the hall', priority: 'urgent', posted_by: DANA, created_at: ago(1) }, { id: 'm3', title: 'Mine', posted_by: ME, created_at: ago(1) }], ME);
  check('messages to the team: urgent, normal, and my own is only news', got.map(function (x) { return x.kind; }).join() === 'team,urgent,news', got);

  console.log('\n3. Vendor bills in two lists, Egypt invoices apart');
  f = facts(function (x) { x.newBills = [{ id: T1, no: 'IN-9001', sub: 'Example Haulers · 850.00 USD' }, { id: T2, no: 'IN-9002', sub: 'Sample Supplies · 90.00 USD' }]; x.oldBills = { n: 235, oldest: 'June 9' }; x.egypt = 1; });
  got = of(f).items; var a = O.arrange(got); check('the new ones one by one, each opens its bill; the old ones one line that opens their list', got.length === 4 && got[0].kind === 'newbill' && got[0].open.to === 'bill' && got[2].title === '235 older bills are still not validated' && got[2].open.url === '/?list=bills_old', got);
  check('two groups with their own headings and numbers; the old pile and the Egypt invoices are not in the count of open items', a.groups.map(function (g) { return g.key + g.n; }).join() === 'bills2,oldbills235,egypt1' && a.n === 2 && a.groups[0].en === 'New bills entered yesterday' && a.groups[1].en === 'Old bills still not validated', a.groups.map(function (g) { return [g.key, g.n, g.en]; }));
  f.days = 'Saturday and Sunday'; a = O.arrange(of(f).items); check('on a Monday: the bills of Saturday and Sunday, said so', a.groups[0].en === 'New bills entered Saturday and Sunday', a.groups[0]);
  f.newBills = undefined; f.oldBills = undefined; f.egypt = undefined; check('somebody whose work this is not: nothing of it', keys(f).length === 0 && of(f).lost.length === 0);
  f.newBills = null; f.oldBills = null; f.egypt = null; check('not known: the list says so', of(f).lost.sort().join() === 'bills,invoices', of(f).lost);

  console.log('\n4. What cannot be read is never called done');
  f = facts(function (x) { x.chats = null; x.agrees = null; x.today = null; x.tickets = null; x.tasks = null; x.bills = null; x.alerts = [alert(1, 'task_late', 'TASK:o1899:a:date', 'Order 1899: load date', '/?order=1899', { done_at: ago(1) }), alert(2, 'tickets_late', 'TKTS:late', '2 of your tickets are late', '/?tickets=late'), alert(3, 'own_x1', 'OWN:own_x1:o5', 'Order 5', '/?order=5'), alert(4, 'bill_check', 'BILLS:check', '3 bills wait', '/?bills=check')]; x.own = { own_x1: { state: 'lost' } }; });
  got = of(f); check('their alerts stand in for them, and the list says what could not be read', got.items.length === 4 && got.lost.sort().join() === 'agreements,bills,day,messages,own,tasks,tickets', got);
  check('in words', /^The Hub could not read your messages and the bills right now\. It looks again by itself\.$/.test(O.lostWords(['messages', 'bills'])) && O.lostWords([]) === '');
  var before = [{ key: 'chat:1', kind: 'mine' }, { key: 'ticket:1', kind: 'late' }, { key: 'order:7', kind: 'order' }]; var now = [{ key: 'chat:2', kind: 'unread' }];
  check('a line that could not be read this time stays as it was; one that was read and is gone, is gone', O.keepLost(before, now, ['messages']).map(function (x) { return x.key; }).join() === 'chat:2,chat:1' && O.keepLost(before, now, []).length === 1);
  check('the orders come back as they were, not twice', O.keepLost(before, [{ key: 'own:own_x1', kind: 'order' }], ['own']).map(function (x) { return x.key; }).join() === 'order:7');
  check('and the bills of such an alert too', O.keepLost([{ key: 'bill:4', kind: 'bill' }], [{ key: 'own:own_x1', kind: 'order' }], ['own']).map(function (x) { return x.key; }).join() === 'bill:4');
  check('every kind that waits comes back when it cannot be read', ['unread', 'problem', 'mine', 'confirm', 'agree', 'plan', 'today', 'late', 'tomorrow', 'nodate', 'newbill', 'oldbills', 'soon', 'order', 'task', 'invoice', 'invite'].every(function (k) { return ['messages', 'agreements', 'day', 'tickets', 'bills', 'own', 'tasks', 'invoices', 'calendar'].some(function (l) { return O.keepLost([{ key: 'x', kind: k }], [], [l]).length === 1; }); }));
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
  f = facts(function (x) { x.tickets.late = [ticket(T1, 4, 'Rates')]; x.tickets.open[T1] = true; x.tasks = { 'TASK:r:a:rate': true }; x.alerts = [alert(1, 'task_late', 'TASK:r:a:rate', 'Rate is missing', '/?tkt=' + T1)]; }); got = of(f).items; check('a task on a ticket that stands there: one line, not two', got.length === 1 && got[0].kind === 'late' && got[0].ids.join() === '1', got);
  f = facts(function (x) { x.alerts = [Object.assign(alert(1, 'task_late', 'TASK:o1:a:date', 'Order 1: load date', '/?order=1'), { slept_at: ago(9) })]; }); check('asleep and done: not counted as asleep any more', of(f).asleep === 0); f.tasks = { 'TASK:o1:a:date': true }; check('asleep and open: counted', of(f).asleep === 1);

  console.log('\n5. The groups, the number, the round of NEXT, the words on the phone');
  var many = function (kind, n, more) { var out = []; for (var i = 0; i < n; i++) { out.push(Object.assign({ key: kind + i, kind: kind, title: kind + i, at: clock - i * 1000, open: { to: 'link', url: '/' } }, more || {})); } return out; };
  a = O.arrange(many('late', 3).concat(many('mine', 7), many('today', 1), many('unread', 2), many('problem', 4), many('plan', 1), many('agree', 1), many('news', 2), many('oldbills', 1, { many: 235 }), many('order', 3)));
  check('the groups in their order; what is left out has no heading', a.groups.map(function (g) { return g.key; }).join() === 'day,fresh,mine,agree,tickets,oldbills,work,news', a.groups.map(function (g) { return g.key; }));
  check('the number is what a person can work through: not the old pile, not the news', a.n === 22 && a.apart.map(function (g) { return g.key; }).join() === 'oldbills,news', a.n);
  check('problems stand before the other messages; the tickets are one line that says what is in it', a.groups[2].n === 11 && a.groups[2].items[0].kind === 'problem' && a.groups[4].shut && a.groups[4].sum === '3 overdue · 1 due today', a.groups[4]);
  check('the words', O.countWords(a) === 'You have 22 open items' && O.countWords(O.arrange(many('late', 1))) === 'You have 1 open item' && O.countWords(O.arrange([])) === 'You have no open items' && O.countWords(O.arrange(many('oldbills', 1, { many: 235 }))) === 'You have 235 old bills not validated');
  check('nothing there but not everything read: it never says that nothing is open', O.countWords(O.arrange([]), true) === 'Not everything could be read');
  var p = O.morningPush(a); check('the alert of the morning: how many in the title, the groups in the body, English and Arabic, and it opens the list', p.title === 'KTC Hub · You have 22 open items' && /^1 reminder or meeting today, 2 messages not opened, 11 messages you are responsible for, 1 agreement, 4 tickets, 3 orders and tasks\. Also: 235 old bills not validated\.\n/.test(p.body) && /عندك 22/.test(p.body) && p.url === '/?list=mine' && p.kind === 'my_items' && !p.urgent, p);
  check('nothing on it that a person wrote', !/late0|mine0|problem0/.test(JSON.stringify(p)));
  p = O.morningPush(a, true); check('the first day: it says that this is new', /^New from today: one alert and one list, every morning\. /.test(p.body), p); p = O.morningPush(O.arrange([]), true); check('the first day with nothing open: said, never "0 open items"', p.title === 'KTC Hub · Your new morning list starts today' && !/\b0\b/.test(p.title + p.body), p);
  var seenAll = function (list) { var o = {}; list.forEach(function (k) { o[k] = true; }); return o; };
  var small9 = O.arrange(many('unread', 2).concat(many('late', 2), many('oldbills', 1, { many: 9 }), many('news', 1))); var next = O.nextThing(small9.things, 'unread1', seenAll(['unread1']));
  check('NEXT goes down the list, never to an old pile or to news, never twice to the same one', next.key === 'unread0' && O.nextThing(small9.things, 'unread0', seenAll(['unread0', 'unread1'])).kind === 'late' && O.nextThing(small9.things, 'late0', seenAll(['unread0', 'unread1', 'late1'])) === null && O.placeOf(small9.things, 'late1') > 2 && O.placeOf(small9.things, 'oldbills0') === 0, next);
  small9.things.forEach(function (x) { if (x.kind === 'late') { x.open = null; } }); check('a line without a link is not in the round of NEXT', O.nextThing(small9.things, 'unread0', seenAll(['unread0', 'unread1'])) === null);
  check('every kind has a group and a sign; every group has English and Arabic and short words', Object.keys(O.KINDS).every(function (k) { return O.KINDS[k].chip && O.groupOf(k); }) && O.GROUPS.every(function (g) { return g.en && /[\u0600-\u06ff]/.test(g.ar) && g.short(1) && g.short(2); }));
  check('on a Sunday only what belongs to that day', O.sundayPart(many('plan', 1).concat(many('today', 1), many('late', 1), many('mine', 1), many('invoice', 1))).map(function (x) { return x.kind; }).join() === 'plan,today,invoice');

  console.log('\n6. When the list comes by itself');
  var DAY0 = Date.parse('2026-12-28T05:00:00Z'); var ev = function (list) { return list.map(function (k, i) { return { id: i + 1, kind: k[0], subject: k[0] === 'rang' || k[0] === 'opened' ? 'DAILY:mine' : 'LIST:' + ME, at: iso(k[1]), data: k[0] === 'list_later' ? { until: k[1] + O.LATER_MS } : {} }; }); }; var at8 = DAY0 + 8 * 3600000;
  var listOf = function (l, at) { return O.listNow(ev(l), at, DAY0); };
  check('no alert this morning: it does not come', listOf([], at8).due === false && listOf([['rang', DAY0 - 16 * 3600000]], at8).due === false);
  check('it rang: it comes; seen or opened since: not again', listOf([['rang', at8]], at8 + 1000).due === true && listOf([['rang', at8], ['list_shown', at8 + 5000]], at8 + 9000).due === false && listOf([['rang', at8], ['opened', at8 + 5000]], at8 + 9000).due === false);
  check('in 30 minutes: not before, then again, once', listOf([['rang', at8], ['list_shown', at8 + 1], ['list_later', at8 + 2]], at8 + 60000).due === false && listOf([['rang', at8], ['list_shown', at8 + 1], ['list_later', at8 + 2]], at8 + 60000).later === at8 + 2 + O.LATER_MS && listOf([['rang', at8], ['list_shown', at8 + 1], ['list_later', at8 + 2]], at8 + 31 * 60000).due === true && listOf([['rang', at8], ['list_later', at8 + 2], ['list_shown', at8 + 31 * 60000]], at8 + 32 * 60000).due === false);
  check('when it was on the screen last is known, also from yesterday', listOf([['list_shown', DAY0 - 3600000]], at8).seen === DAY0 - 3600000 && listOf([['rang', at8]], at8).seen === 0);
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
  console.log('\n7. The server: only my own, and nothing is changed');
  var S = require('../src/lib/one-list-server.js'); var R = require('../src/app/api/one-list/route.js');
  var people = [[ME, 'Sam', 'user'], [DANA, 'Dana', 'user'], [LEE, 'Lee', 'super_admin'], [KIM, 'Kim', 'accountant']].map(function (p) { return { id: p[0], name: p[1], role: p[2], active: true }; });
  var no = 0; var rang = function (person, what, subject, title, url, min) { return { id: ++no, person_id: person, kind: 'rang', subject: subject, at: ago(min || 5), data: { what: what, title: 'KTC Hub · ' + title, url: url || '' } }; };
  var chat = function (id, people, more) { return Object.assign({ id: id, people: people, subject: 'Truck list', created_by: DANA, started_by: DANA, closed_at: null, last_line_at: ago(60), last_line_id: id === C1 ? 7 : 8 }, more || {}); };
  var fresh = function () { S.forgetKept(); no = 0; return database({ users: people, hub_loop_events: [], hub_chats: [], hub_chat_members: [], hub_chat_lines: [], hub_agreements: [], hub_agreement_answers: [], hub_push_subscriptions: [{ user_id: ME, device_label: 'iPhone', active: true }, { user_id: ME, device_label: 'computer', active: true }], tickets: [], hub_own_alerts_now: [], hub_owner: [{ person_id: LEE }], calendar_events: [], wire_packages: [], vendor_bills: [], hub_alert_rules_now: [], hub_alert_rules: [] }); };
  var post = async function (b, who) { signedIn = who === undefined ? ME : who; var r = await R.POST({ json: function () { return Promise.resolve(b); } }); var j = await r.json(); j.status = r.status; return j; };
  stubs.ctx = { role: 'user', isSuperAdmin: false, modules: {}, permissions: {} };
  var db = stubs.db = fresh();
  check('nobody signed in: nothing', (await post({ action: 'list' }, '')).status === 401);
  check('an unknown press: refused, nothing is written', (await post({ action: 'give', person: DANA, on: true }, LEE)).status === 400 && !db.t.hub_loop_events.length);
  var j = await post({ action: 'list' }); check('for everybody, from the start: the list is there, empty, and does not come by itself', j.ok && j.on === true && j.things.length === 0 && j.due === false && j.rang === 0, j);
  db.t.hub_loop_events.push(rang(ME, 'my_items', 'DAILY:mine', 'You have 3 open items', '/?list=mine')); j = await post({ action: 'list' }); check('the alert of the morning rang: the list has to come', j.due === true && j.rang > 0 && !j.things.length, j);
  check('for somebody it did not ring for: not', (await post({ action: 'list' }, DANA)).due === false);
  await post({ action: 'shown', n: 21, groups: 7 }); j = db.t.hub_loop_events[db.t.hub_loop_events.length - 1]; check('that the list was on the screen is written down, with numbers alone', j.kind === 'list_shown' && j.data.n === 21 && j.data.groups === 7 && j.person_id === ME && j.subject === 'LIST:' + ME, j);
  j = await post({ action: 'list' }); check('it does not come again, on any device, and the page knows when it was seen', j.due === false && j.seen > 0, j);
  j = await post({ action: 'later' }); check('in 30 minutes: written down, so every device knows', j.later === clock + 1800000 && (await post({ action: 'list' })).later === j.later && (await post({ action: 'list' })).due === false, j);
  clock += 1800001; check('its time is over: it comes again', (await post({ action: 'list' })).due === true); clock -= 1800001;
  check('every line is allowed in the record of the Hub', db.t.hub_loop_events.every(function (e) { return /^[a-z_]{2,30}$/.test(e.kind) && /^[A-Z]{2,6}:.{1,80}$/.test(e.subject); }));

  db = stubs.db = fresh();
  var day = function (n) { return new Date(clock + n * 86400000).toISOString().slice(0, 10); };
  var tk = function (id, who, due, more) { return Object.assign({ id: id, ticket_number: 'T-' + id.slice(-2), title: 'Call the trucker', status: 'Open', assigned_to: who, due_date: due, created_by: DANA, is_private: false }, more || {}); };
  db.t.tickets = [tk(U('61'), ME, day(-3)), tk(U('62'), ME, day(-50)), tk(U('63'), ME, day(0)), tk(U('64'), ME, null), tk(U('65'), ME, day(-2), { status: 'Closed' }), tk(U('66'), ME, day(-2), { status: 'Resolved' }), tk(U('67'), DANA, day(-3)), tk(U('68'), DANA, day(-3), { additional_assignees: JSON.stringify([ME]) }), tk(U('69'), ME, day(-3), { is_private: true }), tk(U('70'), ME, day(5)), tk(U('71'), ME, day(1))];
  db.t.hub_chats = [chat(C1, [ME, DANA]), chat(C2, [DANA, LEE])]; db.t.hub_chat_members = [[C1, ME], [C1, DANA], [C2, DANA], [C2, LEE]].map(function (m) { return { chat_id: m[0], person_id: m[1], read_at: null }; });
  db.t.hub_chat_lines = [{ id: 7, chat_id: C1, person_id: DANA, kind: 'text', at: ago(60), body: 'Can you send me the truck list for Friday, please?' }, { id: 8, chat_id: C2, person_id: DANA, kind: 'text', at: ago(60), body: 'Can you send me the other list, please?' }];
  db.t.hub_loop_events.push(rang(ME, 'wire_sign_1', 'WIRE:' + W1, 'A wire waits for your signature', '/?wire=' + W1), rang(DANA, 'wire_sign_1', 'WIRE:' + T2, 'Another one', '/?wire=' + T2), rang(ME, 'ticket_assigned', 'TKT:' + U('70'), 'A ticket is assigned to you', '/?tkt=' + U('70')));
  db.t.wire_packages = [{ id: W1, status: 'draft', signoff1_at: null, signoff2_at: null, updated_at: ago(99) }];
  db.t.calendar_events = [{ id: U('91'), title: 'Pay the rent', event_type: 'reminder', event_date: day(0), event_time: null, time_zone: 'America/New_York', status: 'scheduled', completed: false, created_by: ME, assigned_to: ME, attendees: [ME] }, { id: U('92'), title: 'Not mine', event_type: 'reminder', event_date: day(0), event_time: null, time_zone: 'America/New_York', status: 'scheduled', completed: false, created_by: DANA, assigned_to: DANA, attendees: [DANA] }, { id: U('93'), title: 'Done already', event_type: 'reminder', event_date: day(0), event_time: null, time_zone: 'America/New_York', status: 'scheduled', completed: true, created_by: ME, assigned_to: ME, attendees: [ME] }];
  var kinds = function (x) { return (x.things || []).map(function (t) { return t.kind + ':' + t.key.slice(-2); }).sort().join(' '); };
  j = await post({ action: 'list' }); check('my message, my wire, my reminder of today, my tickets: late, today, tomorrow, without a date, a helper\'s one, the new one; not a closed, a private or somebody else\'s', kinds(j) === 'given:70 late:61 late:62 late:68 nodate:64 plan:91 sign:51 today:63 tomorrow:71 unread:11', [kinds(j), j.lost]);
  check('everything could be read', j.ok && j.lost.length === 0, j.lost);
  check('reading changed nothing', db.wrong.length === 0 && !db.reads.some(function (r) { return /:add/.test(r); }), [db.wrong, db.reads]);
  db.t.hub_loop_events.push({ id: 900, kind: 'opened', subject: 'WIRE:' + W1, person_id: ME, at: ago(1), data: {} }); check('the wire was opened, not signed: it stays', /sign:51/.test(kinds(await post({ action: 'list' }))));
  db.t.wire_packages[0].signoff1_at = ago(0); check('signed: gone', !/sign:/.test(kinds(await post({ action: 'list' }))));
  db.t.calendar_events[0].completed = true; check('the reminder is marked done: gone', !/plan:/.test(kinds(await post({ action: 'list' }))));
  // the owner's rule: responsible until it is closed
  db.t.hub_chats[0].last_line_id = 9; db.t.hub_chat_members[0].read_line_id = 9; db.t.hub_chat_members[0].read_at = ago(0); db.t.hub_chat_lines.push({ id: 9, chat_id: C1, person_id: ME, kind: 'text', at: ago(0), body: 'Here it is.' }); j = await post({ action: 'list' }); var c9 = j.things.filter(function (t) { return t.key === 'chat:' + C1; })[0];
  check('I ANSWERED it: it stays, I am responsible until the conversation is closed', !!c9 && c9.kind === 'mine' && c9.resp === true && /^Started by Dana/.test(c9.sub), j.things);
  check('the one who started it is not responsible for it', !/mine:/.test(kinds(await post({ action: 'list' }, DANA))));
  db.t.hub_chats[0].closed_at = ago(0); check('closed: gone', !/:11/.test(kinds(await post({ action: 'list' })))); db.t.hub_chats[0].closed_at = null;
  db.t.hub_loop_events.push({ id: 901, kind: 'chat_problem', subject: 'CHAT:' + C1, person_id: DANA, at: ago(1), data: { person: ME } }); j = await post({ action: 'list' }); check('Dana says it is a problem and I am responsible: it stands there as a problem', /problem:11/.test(kinds(j)), j.things);
  db.t.hub_loop_events.push({ id: 902, kind: 'chat_solved', subject: 'CHAT:' + C1, person_id: ME, at: ago(0), data: {} }); check('I pressed "It is solved": off my list', !/:11/.test(kinds(await post({ action: 'list' }))), kinds(j)); db.t.hub_chat_members[1].read_line_id = 9; j = await post({ action: 'list' }, DANA); check('and on Dana\'s, to confirm it', /confirm:11/.test(kinds(j)), kinds(j));
  db.t.hub_loop_events.push({ id: 903, kind: 'chat_not_solved', subject: 'CHAT:' + C1, person_id: DANA, at: ago(0), data: {} }); check('Dana says it is not solved: back on mine, off Dana\'s', /problem:11/.test(kinds(await post({ action: 'list' }))) && !/confirm:/.test(kinds(await post({ action: 'list' }, DANA))));
  var row9 = function (more) { return Object.assign({ id: C1, open: true, people: [ME, DANA, LEE], subject: 'Rates', started_by: DANA, last_line_at: ago(9), last: { person_id: DANA }, fresh: 0, problem: false, resp: [], solved: '', wasSolved: false }, more || {}); }; var nm = {}; nm[ME] = 'Sam'; nm[DANA] = 'Dana'; nm[LEE] = 'Lee';
  var st = function (who, more) { return S.chatsOnList({ list: [row9(more)] }, who, nm, clock).map(function (x) { return x.state + (x.resp ? '!' : ''); }).join(); };
  check('nobody named: everybody it was sent to is responsible', st(ME) === 'mine!' && st(LEE) === 'mine!' && st(DANA) === '');
  check('one is named: only that person; the others have nothing open', st(ME, { problem: true, resp: [ME] }) === 'problem!' && st(LEE, { problem: true, resp: [ME] }) === '' && st(DANA, { problem: true, resp: [ME] }) === '');
  check('several are named: each of them, and it says with whom', st(LEE, { problem: true, resp: [ME, LEE] }) === 'problem!' && /Together with Sam/.test(S.chatsOnList({ list: [row9({ problem: true, resp: [ME, LEE] })] }, LEE, nm, clock)[0].sub));
  check('solved and confirmed, but still open as a conversation: on nobody\'s list', st(ME, { wasSolved: true, solved: 'yes' }) === '' && st(LEE, { wasSolved: true, solved: 'yes' }) === '');
  check('new lines I have not opened come first, with the word that I am responsible', st(ME, { fresh: 2 }) === 'unread!' && st(DANA, { fresh: 1 }) === 'unread' && st(ME, { open: false, fresh: 2 }) === '');

  db.t.hub_loop_events.push(rang(ME, 'ticket_late', 'TKT:' + U('67'), 'Ticket T-67 is past its due date', '/?tkt=' + U('67')), rang(ME, 'ticket_late', 'TKT:' + U('65'), 'Ticket T-65 is past its due date', '/?tkt=' + U('65')), rang(ME, 'tickets_late', 'TKTS:late:' + DANA, '2 tickets of Dana are late', '/?tickets=late&of=' + DANA), rang(ME, 'tickets_today', 'TKTS:today:' + DANA, '1 ticket of Dana is due today', '/?tickets=today&of=' + DANA));
  j = await post({ action: 'list' }); check('passed on to me: Dana\'s late ticket and her list of late ones stand there; the closed one and the list with nothing in it do not', j.things.filter(function (t) { return t.kind === 'watch'; }).map(function (t) { return t.title; }).sort().join() === 'Dana has 2 overdue tickets,Ticket T-67 is past its due date', j.things.filter(function (t) { return t.kind === 'watch'; }));
  db.broken = 'tickets'; j = await post({ action: 'list' }); check('the tickets do not answer: the list says so, and does not say they are done', j.ok && j.lost.join() === 'tickets' && /given:70/.test(kinds(j)), j);
  db.broken = 'hub_chats'; j = await post({ action: 'list' }); check('the conversations do not answer: the same', j.ok && j.lost.indexOf('messages') >= 0, j);
  db.broken = 'hub_loop_events'; j = await post({ action: 'list' }); check('the record itself does not answer: no list at all, never an empty one', !j.ok && j.status === 503 && !j.things, j);
  db.broken = ''; stubs.ctx = { readError: true }; j = await post({ action: 'list' }); check('rights not known: no list', !j.ok && j.status === 503, j); stubs.ctx = { role: 'user', isSuperAdmin: false, modules: {}, permissions: {} };

  // the calendar: who still has to answer comes from the entry itself, also when its alert is older than the two weeks of news
  stubs.db = db = fresh(); var E1 = 'e1111111-1111-4111-8111-111111111111'; var E2 = 'e2222222-2222-4222-8222-222222222222'; var dayOf = function (n) { return iso(clock + n * 86400000).slice(0, 10); };
  var entry = function (id, title, more) { return Object.assign({ id: id, title: title, event_type: 'meeting', event_date: dayOf(20), event_time: '10:00:00', time_zone: 'America/New_York', all_day: false, status: 'scheduled', event_status: null, cancelled_at: null, completed: false, created_by: DANA, assigned_to: DANA, attendees: [DANA, ME], declined_by: [], accepted_by: [], other_times: {} }, more || {}); };
  db.t.calendar_events = [entry(E1, 'Budget'), entry(E2, 'Truck rates', { created_by: ME, assigned_to: ME, attendees: [ME, DANA], other_times: {} })]; db.t.hub_loop_events.push(rang(ME, 'meeting_change', 'CHNG:' + E1, 'Meeting: Budget · you are invited', '/?meet=' + E1, 20 * 1440), rang(ME, 'meeting_change', 'CHNG:' + E2, 'Meeting moved: Truck rates', '/?meet=' + E2, 20 * 1440));
  var cal = function (x) { return x.things.filter(function (t) { return /^meet:/.test(t.key); }).map(function (t) { return t.kind + ' ' + t.title; }).join(); };
  j = await post({ action: 'list' }); check('an invitation of twenty days ago nobody answered stands there; an old change does not', cal(j) === 'invite Budget' && /10:00 AM/.test(j.things[0].sub), j.things);
  db.t.calendar_events[0].accepted_by = [ME]; check('I said yes, on whatever screen: gone', cal(await post({ action: 'list' })) === '');
  db.t.calendar_events[0].accepted_by = []; db.t.calendar_events[0].other_times[ME] = { date: dayOf(21), time: '11:00', clock: 'America/New_York' }; check('I asked for another time: it waits for Dana, not for me', cal(await post({ action: 'list' })) === '');
  db.t.calendar_events[1].other_times[DANA] = { date: dayOf(21), time: '09:00', clock: 'America/New_York' }; j = await post({ action: 'list' }); check('Dana asks me for another time: it stands there with the time asked for', cal(j) === 'time Truck rates' && /^Asked for: .*9:00 AM/.test(j.things[0].sub), j.things);
  db.t.calendar_events[1].cancelled_at = ago(1); check('called off: nothing to answer', cal(await post({ action: 'list' })) === '');
  db.t.calendar_events[0].other_times = {}; db.t.calendar_events[0].accepted_by = null; check('an entry from before the answers asks nobody', cal(await post({ action: 'list' })) === '');
  db.t.calendar_events[0].accepted_by = []; db.broken = 'calendar_events'; j = await post({ action: 'list' }); check('the calendar does not answer: the list says so', j.ok && j.lost.indexOf('calendar') >= 0 && j.lost.indexOf('day') >= 0, j.lost); check('nothing was changed in the calendar', db.wrong.length === 0, db.wrong);
  db = stubs.db = fresh();
  for (var i = 0; i < 80; i++) { db.t.hub_loop_events.push(rang(ME, 'ticket_reply', 'TKT:' + '0000000' + (i % 10) + '-0000-4000-8000-0000000000' + (10 + i), 'A reply ' + i, '', 5)); }
  db.t.hub_loop_events.unshift(rang(ME, 'wire_sign_1', 'WIRE:' + W1, 'A wire waits for your signature', '/?wire=' + W1, 30 * 1440)); db.t.wire_packages = [{ id: W1, status: 'draft', signoff1_at: null, signoff2_at: null, updated_at: ago(99999) }];
  j = await post({ action: 'list' }); check('a wire of a month ago under eighty pieces of news: still there', /sign:51/.test(kinds(j)), kinds(j).slice(0, 200));
  // the same sort: forty newer wires that are signed, and more than a thousand lines after the old one
  db.t.hub_loop_events = db.t.hub_loop_events.filter(function (e) { return !/^TKT/.test(e.subject); }); db.t.hub_loop_events.forEach(function (e, k) { e.id = k + 1; }); no = 100;
  for (i = 0; i < 1100; i++) { var id = '0000000' + (i % 4) + '-1111-4000-8000-0000000000' + (10 + i % 40); db.t.hub_loop_events.push(rang(ME, 'wire_sign_1', 'WIRE:' + id, 'A wire waits for your signature', '/?wire=' + id, 60)); if (i < 40) { db.t.wire_packages.push({ id: id, status: 'paid', signoff1_at: ago(50), signoff2_at: ago(50), updated_at: ago(50) }); } }
  j = await post({ action: 'list' }); check('the old wire under forty newer signed ones and 1100 lines: still there, alone', kinds(j) === 'sign:51', kinds(j).slice(0, 300));
}

async function screens() {
  console.log('\n8. On the screen');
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
  var press = async function (title, what) { var l = line(title); if (!l) { var more = by('data-one-list', 'show').concat(by('data-one-list', 'more')); for (var i = 0; i < more.length && !line(title); i++) { await click(by('data-one-list', 'show').concat(by('data-one-list', 'more'))[i]); } l = line(title); } return click(l && one('data-one-list', what || 'open', l)); };
  var bar = function () { var n = one('data-one-list', 'bar'); return n ? s.text(one('data-wait-strip', 'count', n)) : ''; }; var barTitle = function () { var n = one('data-wait-strip', 'title'); return n ? s.text(n) : ''; };
  var home = function () { var n = one('data-one-list', 'home'); return n ? s.text(one('data-one-list', 'home-n', n)) : ''; };
  var shown = function () { return hub.calls.filter(function (c) { return c.url === '/api/one-list' && c.action === 'shown'; }).length; };
  // what is open for Sam: the pretend Hub's own alerts, and the facts the server would read for them. The alert of the morning rang a minute ago.
  var give = function (h) {
    h.list.on = true; h.list.rang = clock - 60000; h.team = []; h.closedTicket = false; h.signed = false; h.said = true; h.dateIn = false; h.solved = false;
    h.facts = function () { var f = nothing(); f.alerts = h.alerts;
      if (!h.signed) { f.alerts = f.alerts.concat([alert(70, 'wire_sign_1', 'WIRE:' + W1, 'A wire waits for your signature', '/?wire=' + W1)]); }
      f.chats = (h.said ? [chatRow(h.C1, 'unread', { subject: 'Release 1002-9001, count', sub: 'From Dana' })] : []).concat(h.solved ? [] : [chatRow(h.C2, 'problem', { subject: 'Truck list for Friday' })]);
      f.agrees = h.asks.map(function (a) { return { id: h.AG, chat: h.C2, title: 'Holiday cover for the office', sub: 'Lee waits', at: a.at }; });
      f.today = [{ id: h.MEET, type: 'reminder', title: 'Send the papers', sub: 'Today, no time set', start: 0 }];
      f.tickets.late = h.closedTicket ? [] : [ticket(h.TKT, 4, 'Call the trucker about the pick-up'), ticket(U('32'), 2, 'Send the packing list')]; if (!h.closedTicket) { f.tickets.open[h.TKT] = true; }
      f.oldBills = { n: 235, oldest: 'June 9' };
      f.own = { own_date1: { state: 'open', rows: h.dateIn ? [] : ['1899', '1901', '1902', '1903'].map(function (o) { return { id: 'o' + o, kind: 'order', open: o, no: o, why: 'The load date is missing', point: '', at: clock - 60000 }; }) } }; return f; };
  };
  var empty = function (h) { give(h); h.alerts = []; h.asks = []; h.signed = h.closedTicket = h.dateIn = h.solved = true; h.said = false; h.boxes = []; h.list.rang = 0; h.facts = function () { return nothing(); }; };
  var sign = async function (change, keep) {
    if (s) { s.close(); } HC.forgetChats(); PA.forgetMyAlerts(); OL.forgetList(); NO.forgetOpen(); NO.forgetWaits(); NO.setQuiet(false); timers = []; on = {}; if (!keep) { kept.localStorage = {}; kept.sessionStorage = {}; clock += 7200000; hub = small.pretendHub(Date.now); }
    if (change) { change(hub); } hub.calls.length = 0;
    s = mini.mount(React.createElement(m.exports.default, { me: hub.ME, teamUsers: hub.users, team: hub.team, invoices: [], dbInsert: function () { return Promise.resolve(); } }));
    await later(6000);
  };
  await sign(function (h) { h.team = []; });
  check('the alert is switched OFF: everything is as before, no list, no button', /alert/.test(up()) && !/list/.test(up()) && !home() && one('data-old-feed', '1'), up());

  await sign(give); var text = s.text(one('data-one-list', 'box'));
  check('the alert of the morning rang and the Hub is opened: the list comes by itself, ONE box, no other one over or under it', up() === 'list', up());
  check('it greets, says how many, and that the person is responsible until it is closed, in English and Arabic', /You have \d+ open items\./.test(text) && /You are responsible for each one until the work is done and it is marked closed\./.test(text) && /انت مسؤول/.test(text), text);
  check('its groups with their numbers', ['Your reminders and meetings today1', 'Waiting for your signature or your answer1', 'Messages you have not opened1', 'Messages you are responsible for, not solved or closed1', 'Agreements waiting for your Yes or No1', 'Your tickets2', 'Old bills still not validated235', 'Orders and tasks4'].every(function (g) { return by('data-one-list', 'group').some(function (n) { var t = s.text(n); return t.indexOf(g.replace(/\d+$/, '')) === 0 && s.text(one('data-one-list', 'n', n)) === g.match(/\d+$/)[0]; }); }), by('data-one-list', 'group').map(function (n) { return s.text(n).slice(0, 60); }));
  check('nowhere an Acknowledge, an "old way", or a second way to end a line', !/ack|old/.test(s.all(function (n) { return n.type === 'button' && n.props['data-one-list']; }).map(function (n) { return n.props['data-one-list']; }).join()), text);
  check('it was written down once that the list was seen, and its alert counts as opened', shown() === 1);
  var n0 = Number(text.match(/You have (\d+) open/)[1]); check('the number is the open items: the 235 old bills are not in it', n0 === 11, n0);
  check('the tickets are one line with what is in it; SHOW opens them right there', !line('Call the trucker') && /2 overdue/.test(text)); await click(one('data-one-list', 'show')); check('shown', !!line('Call the trucker') && up() === 'list');
  check('four orders: the first two, and "Show the other 2"', !!line('Order 1899') && !!line('Order 1901') && !line('Order 1902') && /Show the other 2/.test(s.text(one('data-one-list', 'more')))); await click(one('data-one-list', 'more')); check('shown too', !!line('Order 1903'));

  await press('Call the trucker about the pick-up'); check('OPEN a ticket: the ticket alone, nothing over it', up() === '' && screen() === 'ticket ' + hub.TKT, [up(), screen()]);
  check('the strip: where I am in the list, and what this is', new RegExp('^\\d+ of ' + n0 + '$').test(bar()) && /Call the trucker/.test(barTitle()), [bar(), barTitle()]);
  check('with BACK TO MY LIST and NEXT', /BACK TO MY LIST/.test(s.text(one('data-one-list', 'bar'))) && /NEXT/.test(s.text(one('data-one-list', 'bar'))), s.text(one('data-one-list', 'bar')));
  await later(3 * 60000); check('minutes later still alone; the ticket is not done, so it did not leave the list', up() === '' && new RegExp(' of ' + n0 + '$').test(bar()), [up(), bar()]);
  hub.closedTicket = true; await later(65000); check('closed (here or by somebody else): the strip says so, and nothing jumps', bar() === 'Done, off your list. ' + (n0 - 2) + ' still open' && screen() === 'ticket ' + hub.TKT && up() === '', [bar(), screen(), up()]);
  await click(one('data-wait-strip', 'next')); check('NEXT goes on from where the finished one stood: the first order, alone', /^accounting .*orders/.test(screen()) && up() === '' && /^Order 1899/.test(barTitle()), [screen(), up(), barTitle()]);
  await click(one('data-wait-strip', 'list')); check('BACK TO MY LIST shows the list again, without the tickets', up() === 'list' && !line('Call the trucker', one('data-one-list', 'box')), up());
  await click(one('data-one-list', 'close')); check('closed: nothing comes instead of it', up() === '', up()); await click(one('data-do', 'menu-home')); check('and on Home stands MY OPEN ITEMS with the number', home() === String(n0 - 2), home());
  await later(5 * 60000); check('it does not come back by itself, and nothing that stands on it comes as a box of its own', up() === '', up());
  await click(one('data-one-list', 'home')); check('one press on that button brings it back', up() === 'list'); await click(one('data-one-list', 'close'));
  await sign(null, true); check('the Hub opened again the same day: it does not come a second time, and nor do the old boxes', up() === '' && !!home(), up());

  // the messages: responsible until it is closed
  await sign(give); await press('Truck list for Friday'); check('a message I am responsible for opens in Messages', /Messages/.test(up()) && !/list/.test(up()), up());
  check('the red box over it: responsible, and what ends that', !!one('data-one-list', 'responsible') && /A reply or Acknowledge does not close it/.test(s.text(one('data-one-list', 'responsible'))));
  check('one row for going on: Previous and Next of Messages step aside for the strip', !one('data-hub-chats', 'walk') && !!one('data-one-list', 'bar'));
  await later(65000); hub.solved = true; await later(65000); check('solved: off the list, and the red box goes', /^Done, off your list/.test(bar()) && !one('data-one-list', 'responsible'), bar());
  await sign(give); await press('Release 1002-9001, count'); check('a message I only have to read has no red box', /Messages/.test(up()) && !one('data-one-list', 'responsible'), up());
  await click(one('data-hub-chats', 'panel-close') || one('data-hub-chats', 'close') || s.button(/close/i, one('data-hub-chats', 'panel'))); await later(1500); check('closed: the list comes back with what is still open', up() === 'list', up());
  await sign(give); await press('Holiday cover for the office'); check('an agreement opens alone', up() === 'agreement', up());
  await sign(give); await press('235 older bills'); check('the old bills open their own list', !/list/.test(up().replace('open list', '')) || hub.calls.some(function (c) { return c.url === '/api/open-lists' && c.list === 'bills_old'; }), hub.calls.map(function (c) { return c.url + ' ' + (c.list || c.action); }));

  // the Hub is open at 8 AM
  await sign(function (h) { give(h); h.list.rang = 0; h.list.seen = clock - 1000; }); check('before the alert of the morning: no box, the button on Home', up() === '' && home() === String(n0), up());
  hub.list.rang = clock; hub.alerts = [hub.alert(99, 'my_items', 'DAILY:mine', 'You have 11 open items', '', '/?list=mine', 0)].concat(hub.alerts); await later(2 * 60000); check('the alert rings while the Hub is open: within two minutes the list is on the screen, and no box about the alert itself', up() === 'list', up());
  await sign(function (h) { give(h); h.list.rang = 0; h.list.seen = clock - 1000; }); await click(one('data-do', 'menu-customers')); hub.list.rang = clock; hub.alerts = [hub.alert(99, 'my_items', 'DAILY:mine', 'You have 11 open items', '', '/?list=mine', 0)].concat(hub.alerts);
  for (var k = 0; k < 30; k++) { (on.keydown || []).slice().forEach(function (f) { f({ target: { tagName: 'INPUT' } }); }); await later(6000); } check('not while they type', up() === '', up()); await later(30000); check('it comes when they stopped', up() === 'list' && screen() === 'customers', [up(), screen()]);
  await sign(function (h) { give(h); h.list.rang = 0; h.list.seen = clock - 1000; }); await click(one('data-one-list', 'home')); await press('Call the trucker about the pick-up'); hub.list.rang = clock; await later(4 * 60000); check('not over something they opened', up() === '' && screen() === 'ticket ' + hub.TKT, up()); await click(one('data-do', 'back')); await later(2000); check('it comes when they are finished there', up() === 'list', up());

  // Remind me in 30 minutes
  await sign(give); await click(one('data-one-list', 'later')); await later(60000); check('Remind me in 30 min: it goes, all of it', up() === '' && hub.list.later > clock, up());
  await sign(null, true); check('the page read again: it does not come before its time', up() === '', up()); await later(31 * 60000); check('after 30 minutes it comes again', up() === 'list', up());
  await click(one('data-one-list', 'close')); hub.calls.length = 0; await later(90 * 60000); check('and that was once', up() === '' && !shown(), [up(), shown()]);

  // what is new after the list was seen comes with its own box, as before
  await sign(give); await click(one('data-one-list', 'close')); await later(60000); hub.alerts = [hub.alert(120, 'ticket_reply', 'TKT:' + hub.MEET, 'A reply on your ticket', 'T-0139 · from Kim', '/?tkt=' + hub.MEET, 0)].concat(hub.alerts); hub.alerts[0].at = iso(clock); await later(2 * 60000);
  check('something new after that shows its own box, as before', up() === 'alert' && /A reply on your ticket/.test(s.text(one('data-phone-alerts', 'pop-host'))), up());
  await sign(give); hub.alerts = [hub.alert(121, 'ticket_reply', 'TKT:' + hub.MEET, 'A reply on your ticket', 'T-0139 · from Kim', '/?tkt=' + hub.MEET, 0)].concat(hub.alerts); hub.alerts[0].at = iso(clock); await later(2 * 60000); check('but not while the list is on the screen', up() === 'list', up());
  await sign(give); await click(one('data-one-list', 'close')); await later(60000); hub.say(61, hub.C3, U('04'), 'Where are the office keys?'); await later(3 * 60000); check('a new message too: Messages opens or its box comes', /[Mm]essages/.test(up()), up());

  // what cannot wait
  await sign(function (h) { give(h); h.list.later = clock + 9e6; h.list.seen = clock - 120000; h.team = [{ id: 'm9', title: 'Water in the hall', body: 'Do not enter.', priority: 'urgent', posted_by: h.DANA, active: true, created_at: h.ago(1) }]; }); check('an URGENT message to the team comes by itself', up() === 'team', up());
  await sign(function (h) { give(h); h.list.later = clock + 9e6; h.list.seen = clock; var at = Math.round((clock + 12 * 60000) / 60000); h.alerts = [h.alert(30, 'meeting_soon', 'MEET:' + h.MEET + ':' + at, 'Meeting in 15 minutes: Year-end call', '', '/?meet=' + h.MEET, 1)]; }); check('a meeting in 15 minutes comes by itself, also when it stood in the list', up() === 'alert', up());
  await sign(function (h) { give(h); h.team = [Object.assign({}, { id: 'm1', posted_by: h.DANA, active: true, created_at: h.ago(5) }, { id: 'm1', title: 'New holiday calendar', body: 'Please look.', priority: 'normal' })]; });
  check('a message to the team stands in the list, not over it', up() === 'list' && !!line('New holiday calendar'), up()); await press('New holiday calendar'); check('OPEN shows it with its own Acknowledge', up() === 'team', up());
  await later(1000); await click(one('data-team-popup', 'ack') || s.button(/acknowledge/i, one('data-team-popup', 'box'))); await later(1500); check('acknowledged: it is off the list, and no other box came', !/team/.test(up()) && !line('New holiday calendar'), up());
  await sign(function (h) { give(h); h.team = [{ id: 'm9', title: 'The gate is broken', body: 'Use the north gate.', priority: 'urgent', posted_by: h.DANA, target_user: null, active: true, created_at: ago(5) }]; }); check('an urgent message to the team is on the screen when the Hub opens: the list does not take its place', up() === 'team', up());
  await click(one('data-team-popup', 'ack')); await later(16000); check('acknowledged: now the list comes', up() === 'list', up());

  // it cannot be read
  await sign(give); hub.listFault = true; await later(4 * 60000); check('the Hub cannot read it for a while: the lines stay, nothing is called done, and it says how old they are', up() === 'list' && !!line('Order 1899') && /What stands here is from \d+ minutes? ago/.test(s.text(one('data-one-list', 'box'))), up());
  await sign(function (h) { give(h); h.list.seen = 0; h.listFault = true; }); check('not read right after sign-in: the first moment is quiet', up() === '' || /alert|message|agreement/.test(up()), up()); await later(3 * 60000); check('then the boxes come as before, so nothing is missed', /alert|message|agreement/.test(up()), up());
  await sign(function (h) { give(h); var f0 = h.facts; h.facts = function () { var f = f0(); f.chats = null; return f; }; }); check('only the messages cannot be read: the list comes and says so', up() === 'list' && /could not read your messages/.test(s.text(one('data-one-list', 'box'))), up());
  await sign(function (h) { give(h); h.listFault = true; h.alerts = []; h.asks = []; h.boxes = []; }); OL.showList(); await later(1500); check('the phone alert was tapped and the list cannot be read: the box says so and never an empty list', up() === 'list' && /could not be read/.test(s.text(one('data-one-list', 'box'))) && !/no open items/.test(s.text(one('data-one-list', 'box'))), s.text(one('data-one-list', 'box')));

  // nothing open
  await sign(empty); check('nothing open: no box; Home says 0', up() === '' && home() === '0' && /Nothing is open for you/.test(s.text(one('data-one-list', 'home'))), up());
  await sign(function (h) { empty(h); h.list.rang = clock - 1000; }); check('the first day, nothing open: the box says so in friendly words, with Close', up() === 'list' && /You have no open items/.test(s.text(one('data-one-list', 'box'))) && !one('data-one-list', 'start') && !!one('data-one-list', 'close2'), up());

  // the phone alert is tapped
  await sign(function (h) { give(h); h.list.seen = clock; }); check('seen before: quiet', up() === ''); s.close(); global.window.location.search = '?list=mine'; global.window.location.href = 'https://hub.example/?list=mine'; await sign(null, true); global.window.location.search = ''; global.window.location.href = 'https://hub.example/';
  check('the phone alert opens the Hub: straight on the list', up() === 'list', up());

  // details
  await sign(give); await press('Call the trucker about the pick-up'); await click(one('data-do', 'menu-customers')); await later(33 * 60000); check('left by the menu: its time runs out, and no box comes over the other screen because of it', !/list/.test(up()) && screen() === 'customers', [up(), screen()]);
  await sign(give); await press('Call the trucker about the pick-up'); (on.keydown || []).forEach(function (f) { f({ target: { tagName: 'INPUT' } }); }); await click(one('data-do', 'back')); await later(1500); check('closed while they type somewhere: the list does not jump in', up() === '', up());
  await sign(give); await press('Call the trucker about the pick-up'); OL.openedElsewhere(); await later(300); check('something else opened by an alert: the strip no longer speaks of the ticket', !one('data-one-list', 'bar'), bar());
  await sign(function (h) { empty(h); h.list.rang = clock - 1000; h.facts = function () { var f = nothing(); f.alerts = [alert(90, 'task_late', 'TASK:p1:a:pay', 'A payment has no bill', ''), alert(91, 'own_t1', 'OWN:own_t1:s', 'Water the plants', '')]; f.tasks = { 'TASK:p1:a:pay': true }; f.own = { own_t1: { state: 'time' } }; return f; }; });
  check('work without a page of its own has no press: it goes when it is done', !one('data-one-list', 'got', line('A payment has no bill')) && !one('data-one-list', 'open', line('A payment has no bill'))); check('news without one has Got it', !!one('data-one-list', 'got', line('Water the plants')));
  await sign(function (h) { empty(h); h.list.rang = clock - 1000; h.asks = [{ id: h.AG, number: 15, chat: h.C2, by: h.ME, at: ago(300), subject: 'Holiday cover for the office', words: 'Lee covers December 28.', belongs: '', people: [h.ME, h.LEE], ended: 'not_agreed', endedBy: h.LEE, note: 'I am away', endedAt: ago(5), names: {} }];
    h.facts = function () { var f = nothing(); f.ended = h.asks.map(function (a) { return { id: a.id, chat: a.chat, subject: a.subject, ended: a.ended, at: a.endedAt }; }); return f; }; var a0 = h.answer; h.answer = function (u, b) { if (b && b.action === 'agree_seen') { h.asks = []; h.seen = b.id; } return a0(u, b); }; });
  check('how my agreement ended: a line, no box of its own', up() === 'list' && !!line('Not agreed: Holiday cover'), up()); await press('Not agreed: Holiday cover'); var e9 = one('data-hub-chats', 'agree-ended'); check('OPEN shows how it ended, with the reason, and the Hub knows that I saw it', !!e9 && /I am away/.test(s.text(e9)) && hub.seen === hub.AG, [up(), hub.seen]);
  await sign(give); await click(one('data-one-list', 'start')); check('START WITH THE FIRST opens the first line of the list: the reminder of today; its box says where I am and that the list comes back', up() === 'meeting' && /^1 of 11 on your list ?\. Close this and your list comes back\./.test(s.text(one('data-wait-strip', 'line'))), [up(), s.text(one('data-wait-strip', 'line') || one('data-meeting', 'box'))]);
  check('the greeting: by the clock, with the first name only', OL.hello('Sam Smith', 9) === 'Good morning, Sam.' && OL.hello('Sam', 15) === 'Good afternoon, Sam.' && OL.hello('', 20) === 'Good evening.');
  s.close();
}

(async function () {
  try { rules(); } catch (e) { fail++; console.log('  ✗ the rules stopped: ' + (e && e.stack || e)); }
  try { await server(); } catch (e) { fail++; console.log('  ✗ the server stopped: ' + (e && e.stack || e)); }
  try { await screens(); } catch (e) { fail++; console.log('  ✗ the screens stopped: ' + (e && e.stack || e)); }
  console.log('\n9. In its place');
  var page = rd('src/app/page.jsx');
  check('a message to the team sounds once while the list is there, not every minute; an urgent one as before', /if \(!hasUrgent && isQuiet\(\) && unacked\.every\(a => annRang\.current\[myId \+ '\|' \+ a\.id\]\)\) return;\n\s*unacked\.forEach\([^\n]*\n\s*playAlarmSound\(hasUrgent\);/.test(page));
  check('the same line can be opened again at once, also bills, My tasks and a question about a draft', /\(tkt\|wire\|bills\|work\)=/.test(page) && /lastAskOpened\.current = \{ order: 0, at: 0 \};[^\n]*\n\s*openHubLink\(o\.url\);/.test(page));
  check('what an alert or a link opens takes the strip off the thing of the list; what the list opens does not', (page.match(/if \(!byList\.current\) openedElsewhere\(\);/g) || []).length === 2 && /const openWaiting = \(o, x, left\) => \{ byList\.current = true; try \{ openOfList\(o, x, left\); \} finally \{ byList\.current = false; \} \};/.test(page));
  check('answered on Home or in an alert: the list looks again at once; a shipment opened from the calendar takes the strip off', /const saidInCalendar = \(words\) => \{ if \(toast\) toast\.success\(words\); listAgain\(\); \};/.test(page) && /if \(side !== 'egypt' \|\| !id\) return;\s*openedElsewhere\(\);/.test(page) && /answerOf=\{answerInAlert\}/.test(page));
  check('it is mounted for everybody, without a condition, with the person\'s name', /\n      <OneList me=\{userProfile\?\.id \|\| ''\} call=\{oneListCall\} onOpen=\{openWaiting\} team=\{[^}]*\} maySleep=\{!!isSuperAdmin\} name=\{userProfile\?\.name \|\| ''\} \/>/.test(page));
  check('the switch per person of the trial is gone; the one alert has its switch in Alerts & messages', !/OneListTeam/.test(page + rd('src/components/AlertsMessages.jsx') + rd('src/components/OneList.jsx')) && /my_items/.test(rd('src/lib/alert-rules.js')));
  check('the link of the alert opens the list itself', /if \(ol === 'mine'\) \{ alertOpenedHere\('\/\?list=mine'\); setSidebarOpen\(false\); showList\(\); return; \}/.test(page));
  check('Home: the button stands on top of the Phone alerts box, which is not changed', /<OneListHome>[^\n]*\n\s*<PhoneAlertsFeed onOpenLink=\{openHubLink\}/.test(page) && (page.match(/<PhoneAlertsFeed /g) || []).length === 1 && (page.match(/<OneListHome>/g) || []).length === 1);
  check('no word about who else can read something, anywhere in it', !/(owner|admin|boss|super)[^\n]{0,40}(can|may) (read|see)/i.test(rd('src/components/OneList.jsx') + rd('src/lib/one-list.js')));
  check('the runner list has this test', /test-one-list\.cjs/.test(rd('scripts/run-accounting-bank-regression.js')));
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();

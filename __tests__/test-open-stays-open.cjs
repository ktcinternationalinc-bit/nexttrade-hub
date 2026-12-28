// v55.83-ALP — Open means: that one thing is on the screen and nothing covers it until the person goes back or asks for the next one.
// Max 28 Dec 2026: "when user opens hub and receive several alerts. You click on once to open but it just takes you to the next alert".
// Several kinds wait at once: two conversations, an order alert, a ticket alert, a ticket list, a daily list, an agreement, a team message.
// Run: node __tests__/test-open-stays-open.cjs
var fs = require('fs'); var path = require('path'); var Module = require('module');
require('sucrase/register');
var ROOT = path.join(__dirname, '..'); var pass = 0, fail = 0;
function check(name, ok, extra) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '   → ' + JSON.stringify(extra).slice(0, 700) : '')); } }
var rd = function (f) { return fs.readFileSync(path.join(ROOT, f), 'utf8').split('\r\n').join('\n'); };
var small = require('./helpers/small-hub.js'); var mini = require('./helpers/mini-react.js');

// a pretend clock, pretend timers and a pretend server
var clock = Date.parse('2026-12-28T15:00:00Z'), timers = [], tn = 0; Date.now = function () { return clock; };
global.setTimeout = function (fn, ms) { timers.push({ id: ++tn, at: clock + (Number(ms) || 0), fn: fn }); return tn; };
global.setInterval = function (fn, ms) { timers.push({ id: ++tn, at: clock + ms, fn: fn, every: ms }); return tn; };
global.clearTimeout = global.clearInterval = function (id) { timers = timers.filter(function (t) { return t.id !== id; }); };
var on = {}; var add = function (n, f) { (on[n] = on[n] || []).push(f); }; var del = function (n, f) { on[n] = (on[n] || []).filter(function (x) { return x !== f; }); };
global.document = { body: {}, visibilityState: 'visible', addEventListener: add, removeEventListener: del, querySelector: function () { return null; } };
global.window = { addEventListener: add, removeEventListener: del, scrollTo: function () {}, scrollY: 0, innerWidth: 1366, location: { search: '', href: 'https://hub.example/', pathname: '/' }, history: { state: null, replaceState: function () {} } };
var touch = function () { (on.pointerdown || []).slice().forEach(function (f) { f({}); }); };
var hub; var realLoad = Module._load;
Module._load = function (n) {
  if (n === 'react-dom') { return { createPortal: function (x) { return x; } }; }
  if (/\/hub-fetch$/.test(n)) { return { hubFetch: function (url, init) { var a = hub.answer(url, JSON.parse(init.body)); return Promise.resolve({ ok: true, json: function () { return Promise.resolve(JSON.parse(JSON.stringify(a))); } }); } }; }
  if (/lib\/supabase$/.test(n)) { var q = { select: function () { return q; }, eq: function () { return q; }, maybeSingle: function () { return Promise.resolve({ data: hub.event }); } }; return { supabase: { from: function () { return q; } }, dbUpdate: function () { return Promise.resolve(); } }; }
  if (/lib\/reminders$/.test(n)) { return { cancelEventReminders: function () { return Promise.resolve(); } }; }
  return realLoad.apply(this, arguments);
};
var m = new Module(path.join(__dirname, 'small-hub-made-of-the-page.jsx')); m.filename = m.id; m.paths = Module._nodeModulePaths(__dirname);
m._compile(require('sucrase').transform(small.source(rd('src/app/page.jsx')), { transforms: ['jsx', 'imports'], production: true }).code, m.id);
var React = require('react'); var HC = require('../src/components/HubChats.jsx'); var PA = require('../src/components/PhoneAlerts.jsx'); var NO = require('../src/lib/now-open.js');

var s = null;
var settle = async function () { await s.settle(25); };
var later = async function (ms, quiet) { var end = clock + ms; while (clock < end) { clock = Math.min(end, clock + 250); if (!quiet && clock % 60000 < 250) { touch(); } var due = timers.filter(function (t) { return t.at <= clock; }); if (!due.length) { continue; } due.forEach(function (t) { if (timers.indexOf(t) < 0) { return; } if (t.every) { t.at = clock + t.every; } else { timers = timers.filter(function (x) { return x !== t; }); } t.fn(); }); await s.settle(4); } await settle(); };
var by = function (k, v) { return s.all(function (n) { return n.props[k] === v; }); };
// what lies over the screen now, by its name
var over = function () {
  var out = [];
  if (by('data-team-popup', 'box').length) { out.push('team'); }
  var tl = by('data-tl', 'card')[0], ol = by('data-ol', 'card')[0], pop = by('data-phone-alerts', 'pop-host')[0];
  if (pop) { out.push(tl && s.all(function (n) { return n === tl; }, pop).length ? 'ticket list (alert)' : ol && s.all(function (n) { return n === ol; }, pop).length ? 'daily list (alert)' : 'alert'); }
  if (tl && !(pop && /ticket list/.test(out.join()))) { out.push('ticket list'); }
  if (ol && !(pop && /daily list/.test(out.join()))) { out.push('daily list'); }
  if (by('data-meeting', 'box').length) { out.push('meeting'); }
  if (by('data-hub-chats', 'agree-box').length) { out.push('agreement'); }
  if (by('data-hub-chats', 'agree-signed').length) { out.push('signed'); }
  if (by('data-hub-chats', 'boxes').length) { out.push('messages box'); }
  if (by('data-hub-chats', 'panel').length) { out.push('Messages'); }
  return out.join(', ');
};
var screen = function () { var n = s.all(function (x) { return !!x.props['data-screen']; })[0]; return n.props['data-screen'] + (n.props['data-what'] ? ' ' + n.props['data-what'] : ''); };
var strip = function (place) { var n = by('data-wait-strip', place)[0]; return n ? s.text(n) : ''; };
var count = function (place) { var x = strip(place).match(/^(\d+) more/); return x ? Number(x[1]) : 0; };
var click = async function (n) { if (!n) { throw new Error('nothing to press: ' + over() + ' | ' + screen()); } clock += 50; touch(); s.press(n); await settle(); };
var one = function (k, v) { return by(k, v)[0]; };
var next = async function (place) { await click(one('data-wait-strip', 'next')); await later(1500); };
var wrote = function () { return hub.calls.filter(function (c) { return ['ack', 'agree_answer', 'alert_opened', 'alert_sleep'].indexOf(c.action) >= 0 || (c.action === 'open' || (c.action === 'look' && c.read)); }).map(function (c) { return c.action + ' ' + (c.id || c.line); }); };
var sign = async function (change) {
  if (s) { s.close(); } HC.forgetChats(); PA.forgetMyAlerts(); NO.forgetOpen(); NO.forgetWaits(); timers = []; on = {}; clock += 7200000; hub = small.pretendHub(Date.now); if (change) { change(hub); }
  s = mini.mount(React.createElement(m.exports.default, { me: hub.ME, teamUsers: hub.users, team: hub.team, invoices: [{ id: 'inv1', order_number: '9001' }], dbInsert: function () { return hub.noSave ? Promise.reject(new Error('no connection')) : Promise.resolve(); } }));
  await later(2500); hub.calls.length = 0;
};
var noTeam = function (h) { h.team = []; };

(async function () {
  console.log('1. What waits at sign-in, and that a box still comes by itself when nothing is open');
  await sign();
  check('the team message lies on top; the alert and the agreement wait under it, as before', /^team, .*alert/.test(over()), over());

  console.log('\n2. An order alert is opened: the order alone');
  await sign(noTeam);
  check('the newest alert is in front', /alert/.test(over()) && /Order 1899 was released/.test(s.text(one('data-phone-alerts', 'pop-host'))), over());
  await click(one('data-phone-alerts', 'pop-open'));
  check('the order is on the screen and nothing lies over it', over() === '' && /accounting .*orders/.test(screen()), [over(), screen()]);
  check('the others are counted: 3 alerts, 1 agreement, 2 conversations', count('page') === 6, strip('page'));
  check('only the alert that was opened is marked as opened; nothing is read, acknowledged or answered', JSON.stringify(wrote()) === '["alert_opened 9"]', wrote());
  await later(5 * 60000); check('five minutes later still nothing over it', over() === '' && count('page') === 6, over());
  hub.alerts = [hub.alert(20, 'ticket_reply', 'TKT:z', 'A reply on your ticket', 'T-0139 · from Kim', '/?tkt=' + hub.MEET, 0)].concat(hub.alerts); hub.say(40, hub.C3, hub.DANA, 'A new one');
  await later(65000); check('an alert and a message that arrive now do not cover it either: they are counted', over() === '' && count('page') === 8, [over(), strip('page')]);
  await later(40 * 60000); check('and while the person works on it, not after 40 minutes either', over() === '', over());
  await click(one('data-do', 'back'));
  await later(1000); check('Back: now the boxes come again', /alert/.test(over()) && screen() === 'home', [over(), screen()]);

  await sign(noTeam); await click(one('data-do', 'menu-customers')); await click(one('data-phone-alerts', 'pop-open')); check('the same from another screen than Home', over() === '' && /orders/.test(screen()), [over(), screen()]);
  await click(one('data-do', 'back')); await later(1000); check('Back to that screen: finished, the boxes come again', /alert/.test(over()) && screen() === 'customers', [over(), screen()]);

  // Codex 28 Dec 2026: two alerts that say different things about the same order; Open on one marked both as opened
  var twoOf = function (subject) { return function (h) { noTeam(h); h.asks = []; h.boxes = []; h.alerts = [h.alert(99, 'task_due_soon', 'TASK:o1899:a:rates', 'Rates for order 1899 are due', 'Today', '/?order=1899', 5), h.alert(9, 'task_due_soon', subject, 'Papers for order 1899 are due', 'Today', '/?order=1899', 15)]; }; };
  await sign(twoOf('TASK:o1899:a:papers')); await click(one('data-phone-alerts', 'pop-open')); await later(3 * 60000);
  check('two alerts about one order, one is opened: only that one is marked, also after the list was read again; the other waits', over() === '' && JSON.stringify(wrote()) === '["alert_opened 99"]' && count('page') === 1 && /Papers/.test(strip('page')), [over(), wrote(), strip('page')]);
  await next(); check('NEXT shows the other one', over() === 'alert' && /Papers/.test(s.text(one('data-phone-alerts', 'pop-host'))), over());
  await click(one('data-phone-alerts', 'pop-open')); await later(65000); check('opened too: now both are marked, each by its own Open', over() === '' && JSON.stringify(wrote()) === '["alert_opened 99","alert_opened 9"]' && strip('page') === '', [over(), wrote(), strip('page')]);
  await sign(twoOf('TASK:o1899:a:rates')); await click(one('data-phone-alerts', 'pop-open')); await later(1000); check('the same thing that rang twice is one thing: opened once, nothing waits', wrote().length === 2 && strip('page') === '', [wrote(), strip('page')]);
  await sign(twoOf('TASK:o1899:a:papers')); PA.alertOpenedHere('/?order=1899'); await later(1000); check('the order opened by another road (not from an alert): its alerts count as opened, as before', wrote().length === 2, wrote());
  check('the line on Home says which alert was opened, too', /onOpen=\{function \(a\) \{[^\n]*cameFrom\(a\);[^\n]*onOpenLink\(a\.url\)/.test(rd('src/components/PhoneAlerts.jsx')) && rd('src/components/PhoneAlerts.jsx').indexOf('function cameFrom(a) { chose(a);') > 0);

  console.log('\n3. NEXT brings one, over the record, and leaves the person in the record');
  await sign(noTeam); await click(one('data-phone-alerts', 'pop-open')); await next();
  check('one box is there', over() === 'ticket list (alert)' || over() === 'alert', over()); var was = screen();
  await click(one('data-tl', 'later') || s.button(/remind me in 30 minutes/i, one('data-phone-alerts', 'pop-host')));
  check('it is put off: back in the order, one less, and the Hub did not jump to another one', over() === '' && screen() === was && count('page') === 5, [over(), screen(), strip('page')]);

  await sign(noTeam); await click(one('data-phone-alerts', 'pop-open')); await next(); await click(one('data-tl', 'open'));
  check('from the order NEXT brought the list, and OPEN a ticket of it: that ticket alone', over() === '' && screen() === 'ticket ' + hub.TKT, [over(), screen()]);
  await click(one('data-do', 'back')); await click(s.button(/close/i, one('data-tl', 'card'))); await later(3000);
  check('back through the list: in the order again, and no other box over it', over() === '' && /orders/.test(screen()) && count('page') === 5, [over(), screen(), strip('page')]);
  await click(one('data-do', 'back')); await later(1000); check('Back from the order too: now the others come', over() !== '' && screen() === 'home', [over(), screen()]);
  await sign(function (h) { noTeam(h); h.alerts = [h.alerts[0], h.alerts[3]]; }); await click(one('data-phone-alerts', 'pop-open')); await next(); await click(one('data-phone-alerts', 'pop-open'));
  check('NEXT brought a ticket alert, opened: the ticket alone', over() === '' && screen() === 'ticket ' + hub.TKT, [over(), screen()]);
  await click(one('data-do', 'back')); await later(1000); check('closed, and the order is not on the screen any more: finished, the others come', over() !== '', [over(), screen()]);

  console.log('\n4. The same for every other kind');
  await sign(function (h) { noTeam(h); h.alerts = h.alerts.filter(function (a) { return a.id !== 9; }); });
  check('the ticket list is in front', /ticket list/.test(over()), over());
  await click(one('data-tl', 'open')); check('OPEN on a ticket of the list: that ticket alone', over() === '' && screen() === 'ticket ' + hub.TKT && count('page') === 5, [over(), screen(), strip('page')]);
  await click(one('data-do', 'back')); check('Back on the ticket: the list again, alone, with a line that says how many wait', over() === 'ticket list' && /more wait for you/.test(strip('line')), [over(), strip('line')]);
  await click(s.button(/close/i, one('data-tl', 'card'))); await later(1000); check('the list is closed: the next box comes', over() !== '' && !/ticket list/.test(over()), over());

  await sign(function (h) { noTeam(h); h.alerts = h.alerts.filter(function (a) { return a.id === 7; }); });
  check('the daily list is in front', /daily list/.test(over()), over());
  await click(one('data-ol', 'open')); check('OPEN on an invoice of the daily list: that invoice alone', over() === '' && screen() === 'sales inv1' && count('page') === 3, [over(), screen(), strip('page')]);
  await click(one('data-do', 'back')); check('Back: the list again, alone', over() === 'daily list', over());

  await sign(function (h) { noTeam(h); h.alerts = h.alerts.filter(function (a) { return a.id === 6; }); });
  await click(one('data-phone-alerts', 'pop-open')); check('a ticket alert: that ticket alone', over() === '' && screen() === 'ticket ' + hub.TKT && count('page') === 3, [over(), screen()]);
  await click(one('data-do', 'menu-bills')); check('left by the menu for another screen: still nothing over it, and still counted', over() === '' && count('page') === 3, [over(), strip('page')]);
  await later(31 * 60000); check('half an hour after it was opened the boxes come again', over() !== '', over());

  await sign(function (h) { noTeam(h); h.alerts = []; });
  check('an agreement is in front of the messages', /^agreement/.test(over()), over());
  await click(one('data-hub-chats', 'agree-later')); await later(1000); check('it is put off: the message box comes', /^messages box/.test(over()), over());
  await click(one('data-hub-chats', 'box-open')); await later(1500);
  check('Open and reply: that conversation alone', over() === 'Messages' && !!one('data-hub-chats', 'thread') && count('panel') === 1, [over(), strip('panel')]);
  check('the other conversation is not opened, read or acknowledged', wrote().filter(function (x) { return x.indexOf(hub.C1) >= 0 || /^ack/.test(x); }).length === 0, wrote());
  await next(); check('NEXT: the box of the other one', /messages box/.test(over()), over());
  await click(one('data-hub-chats', 'box-open')); await later(1500);
  check('opened too: that one alone, and nothing waits any more', over() === 'Messages' && count('panel') === 0 && /12 pallets/i.test(s.text(one('data-hub-chats', 'panel'))), [over(), strip('panel')]);

  await sign(function (h) { noTeam(h); h.asks = []; h.boxes = []; h.alerts = [h.alert(30, 'meeting_soon', 'EVT:' + h.MEET, 'Meeting in 15 minutes', 'Year-end call', '/?meet=' + h.MEET, 1), h.alerts[0]]; });
  var pop = one('data-phone-alerts', 'pop-open'); await click(pop); await later(500);
  check('a meeting: that meeting alone, and it says that another one waits', over() === 'meeting' && /^1 more waits for you/.test(strip('line')), [over(), strip('line')]);
  await click(s.button(/close/i, one('data-meeting', 'box'))); await later(1000); check('closed: the next one comes', over() === 'alert', over());

  console.log('\n5. The agreement that was asked for, and the team message');
  await sign(function (h) { h.alerts = [h.alerts[0]]; });
  await click(one('data-team-popup', 'remind')); await later(500); await click(one('data-phone-alerts', 'pop-open'));
  check('a team message was put off, an alert is opened: the order alone', over() === '', over());
  hub.team.push({ id: 'm2', title: 'The gate is closed today', body: 'Use the side door.', priority: 'urgent', posted_by: hub.DANA, target_user: null, active: true, created_at: hub.ago(0) });
  await later(35000); check('an urgent team message comes while the person works: it waits too, first on the strip, by its name', over() === '' && /URGENT message to the team/.test(strip('page')), [over(), strip('page')]);
  await next(); check('NEXT shows it', over() === 'team', over());
  await click(one('data-team-popup', 'ack')); await later(500); check('acknowledged: back in the order, and it is off the strip', over() === '' && !/URGENT/.test(strip('page')) && /orders/.test(screen()), [over(), screen()]);
  await sign(function (h) { noTeam(h); h.alerts = [h.alerts[0]]; }); await click(one('data-phone-alerts', 'pop-open')); await next();
  check('NEXT brings the agreement over the order, alone', over() === 'agreement' && /asks you|agree/i.test(s.text(one('data-hub-chats', 'agree-box'))), over());
  await click(one('data-hub-chats', 'agree-later')); check('put off: back in the order', over() === '' && count('page') === 2, [over(), strip('page')]);

  // Codex 28 Dec 2026: a team message that NEXT had brought came over the order again by itself, half an hour after "Remind me later"
  var note = function (id, title, more) { return Object.assign({ id: id, title: title, body: 'Please read it.', priority: 'normal', posted_by: hub.DANA, target_user: null, active: true, created_at: hub.ago(0) }, more || {}); };
  var withOrder = async function () { await sign(function (h) { noTeam(h); h.team = []; h.alerts = [h.alerts[0]]; h.asks = []; h.boxes = []; }); await click(one('data-phone-alerts', 'pop-open')); };
  await withOrder(); hub.team.push(note('m3', 'New gate hours')); await later(35000);
  check('a normal team message comes while the person is in the order: counted', over() === '' && count('page') === 1 && /New gate hours/.test(strip('page')), [over(), strip('page')]);
  await next(); check('NEXT shows it', over() === 'team', over());
  await click(one('data-team-popup', 'remind')); check('Remind me later: the order alone, and nothing waits for now', over() === '' && strip('page') === '', [over(), strip('page')]);
  await later(31 * 60000); check('half an hour later, still working in the order: it is counted again and does not cover the order', over() === '' && count('page') === 1 && NO.isOpenNow('record'), [over(), strip('page')]);
  await next(); check('it needs NEXT again', over() === 'team', over());
  var tap = PA.showAlertBox('/?order=1899', true); await later(1500); await tap; await later(1500);
  check('an alert is tapped on the phone meanwhile: that alert is in front, the team message waits', over() === 'alert' && NO.allWaiting().n === 1, [over(), NO.allWaiting()]);
  await click(one('data-phone-alerts', 'pop-open')); check('opened: the order alone, and the team message needs NEXT again', over() === '' && count('page') === 1, [over(), strip('page')]);
  await next(); await click(one('data-team-popup', 'ack')); await later(500); check('acknowledged: gone', over() === '' && strip('page') === '', [over(), strip('page')]);

  await withOrder(); hub.team.push(note('m4', 'My own words', { posted_by: hub.ME }), note('m5', 'From Dana')); await later(35000);
  check('my own team message and one of Dana wait', count('page') === 2, strip('page'));
  await next(); check('NEXT: my own', over() === 'team' && /My own words/.test(s.text(one('data-team-popup', 'box'))), over());
  hub.noSave = true; await click(one('data-team-popup', 'ack')); await later(500); hub.noSave = false;
  await click(one('data-team-popup', 'later')); check('it could not be saved, Close for now: the order alone, and the other one is next', over() === '' && count('page') === 1 && /From Dana/.test(strip('page')), [over(), strip('page')]);
  await next(); check('NEXT brings the other one, not my own again', /From Dana/.test(s.text(one('data-team-popup', 'box'))), over());
  await click(one('data-team-popup', 'ack')); await later(6 * 60000); check('six minutes later my own waits again and covers nothing', over() === '' && count('page') === 1 && /My own words/.test(strip('page')), [over(), strip('page')]);

  // every kind: asked for with NEXT, put off, and the person goes on working in the order
  await sign(noTeam); await click(one('data-phone-alerts', 'pop-open')); hub.team.push(note('m6', 'New gate hours')); await later(35000);
  var all = count('page'), seen = []; var where = screen();
  for (var turn = 0; turn < 12 && count('page') > 0; turn++) { await next(); seen.push(over()); await click(s.button(/remind me (later|in 30 minutes)/i)); if (over() !== '' || screen() !== where) { seen.push('NOT ALONE: ' + over()); break; } }
  check('NEXT and Remind me later for one after the other, until nothing waits: every box came by its own NEXT, alone', all === 7 && strip('page') === '' && seen.length === 8 && ['team', 'alert', 'ticket list (alert)', 'daily list (alert)', 'agreement', 'messages box'].every(function (k) { return seen.indexOf(k) >= 0; }) && !/NOT ALONE/.test(seen.join()), [all, seen, strip('page')]);
  await later(32 * 60000); check('half an hour later all of them are counted again, and none covers the order', over() === '' && count('page') === all && screen() === where, [over(), strip('page')]);

  var h2 = function () { return hub.boxes.length; };
  await sign(function (h) { noTeam(h); h.alerts = [h.alerts[0]]; h.asks = []; h.boxes = h.boxes.filter(function (b) { return b.chat === h.C1; }); }); await click(one('data-phone-alerts', 'pop-open')); await next(); check('NEXT: the box of a conversation with two messages', over() === 'messages box' && h2() === 2, [over(), strip('page')]);
  await click(one('data-hub-chats', 'box-ack')); await later(500); check('Acknowledge one: back in the order, and the other message of that conversation is counted', over() === '' && /orders/.test(screen()) && count('page') === 1 && h2() === 1, [over(), strip('page')]);

  console.log('\n6. Nobody is left without alerts');
  await sign(noTeam); await click(one('data-phone-alerts', 'pop-open')); await later(29 * 60000, true); check('left open and nobody there: 29 minutes nothing', over() === '', over());
  await later(3 * 60000, true); check('after half an hour with nothing pressed the boxes come, as before', over() !== '', over());
  await sign(noTeam); await click(one('data-phone-alerts', 'pop-open')); await click(one('data-do', 'menu-home')); await later(500); check('Home: finished with it, the boxes come', over() !== '' && screen() === 'home', over());
  await sign(function (h) { noTeam(h); h.alerts = [h.alerts[0]]; h.boxes = []; h.asks = []; }); await click(one('data-phone-alerts', 'pop-open')); check('nothing else waits: no strip', over() === '' && strip('page') === '', strip('page'));

  // Max 28 Dec 2026 asked that the alerts still to do stay, and keep closing by themselves when the work is completed. The Hub's own history
  // and its own closing rules (nothing pretended here): every kind waits, one is opened, all the others wait exactly as before.
  console.log('\n7. Opening one closes no other one');
  var L = require('../src/lib/phone-alerts.js'); var ME = hub.ME; var W1 = hub.C1, W2 = hub.C2, CH = hub.C3, TM = hub.AG;
  var rang = [['wire_sign_1', 'WIRE:' + W1, '/?wire=' + W1], ['wire_sign_2', 'WIRE:' + W2, '/?wire=' + W2], ['preload_ask', 'ASK:1899', '/?ask=1899'], ['team_message', 'MSG:' + TM, ''], ['answer_late', 'LATE:' + CH + ':7', '/?chat=' + CH], ['setup_both', 'SETUP:' + ME, ''],
    ['chat_line', 'CHAT:' + CH, '/?chat=' + CH], ['ticket_assigned', 'TKT:' + hub.TKT, '/?tkt=' + hub.TKT], ['bill_check', 'BILLS:1', '/?bills=check'], ['task_due_soon', 'TASK:o1899:a:rates', '/?order=1899'], ['task_late', 'TASK:o1899:a:papers', '/?order=1899'], ['tickets_late', 'TKTS:late:' + ME, '/?tickets=late']]
    .map(function (x, i) { return { id: 100 + i, person_id: ME, subject: x[1], kind: 'rang', at: hub.ago(60 - i), data: { what: x[0], title: 'KTC Hub · ' + x[0], body: '', url: x[2], line: 7 } }; });
  var facts = { asks: [], acks: [], wires: [{ id: W1, status: 'draft' }, { id: W2, status: 'draft', signoff1_at: hub.ago(90) }], wires_asked: [W1, W2], chats: [{ chat_id: CH, read_line_id: 0 }], places: { phone: true, computer: false }, answered: {}, meetings: {} };
  var parts = function (rows, f) { var p = L.alertParts(L.settleAlerts(L.myAlertList(rows, ME), f || facts)); var k = function (a) { return a.what + ' ' + a.subject; }; return { waiting: p.waiting.map(k).sort(), done: p.done.map(k).sort(), opened: p.waiting.concat(p.done).filter(function (a) { return a.opened_at; }).map(k) }; };
  var before = parts(rang); check('twelve kinds wait', before.waiting.length === 12 && before.done.length === 0 && before.opened.length === 0, before);
  rang.forEach(function (r, i) {
    var name = r.data.what + ' ' + r.subject; var after = parts(rang.concat([{ id: 500, person_id: ME, subject: r.subject, kind: 'opened', at: hub.ago(0), data: { via: 'hub', rang: r.id } }]));
    var stays = L.alertCloses(r.data.what) !== 'open';
    check(r.data.what + ' is opened: the other 11 wait as before, and it ' + (stays ? 'still waits too' : 'is completed, as today'), before.waiting.filter(function (k) { return k !== name; }).every(function (k) { return after.waiting.indexOf(k) >= 0; }) && after.waiting.length === (stays ? 12 : 11) && JSON.stringify(after.opened) === JSON.stringify([name]), after);
  });
  var signed = parts(rang, Object.assign({}, facts, { wires: [{ id: W1, status: 'draft', signoff1_at: hub.ago(0) }, facts.wires[1]] }));
  check('the wire is signed: that alert closes by itself, and only that one', signed.waiting.length === 11 && JSON.stringify(signed.done) === JSON.stringify(['wire_sign_1 WIRE:' + W1]), signed.done);

  console.log('\n8. The rule itself, and What\'s New');
  NO.forgetOpen(); NO.nowOpen('record', 'a'); NO.touched(clock);
  check('something is open: everything waits, but not the box that was tapped itself', NO.somethingOpen(clock) && NO.somethingOpen(clock, 'alert-box') && !NO.somethingOpen(clock, 'record'));
  NO.nowOpen('record', null); check('closed: nothing waits', !NO.somethingOpen(clock));
  NO.nowOpen('record', 'b', clock + 1000); check('left by the menu: until its time', NO.somethingOpen(clock) && !NO.somethingOpen(clock + 1001));
  check('one and several', NO.moreWords(1) === '1 more waits for you' && NO.moreWords(4) === '4 more wait for you');
  var news = rd('src/components/WhatsNewWidget.jsx');
  check('the build is named', news.indexOf("{ version: 'v55.83-ALP'") > 0);
  check('the runner list has this test', rd('scripts/run-accounting-bank-regression.js').indexOf('test-open-stays-open.cjs') > 0);
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
}()).catch(function (e) { console.log('ERROR', e && e.stack || e); process.exit(1); });

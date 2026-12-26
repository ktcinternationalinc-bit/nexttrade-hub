// The box of an alert first, then its record; the order alone, with the point of the alert and how to finish it on top — v55.83-AKC.
// Max 25 Dec 2026: "when I get an alert, I should first be able to see the box alert ... It takes me right to the document. It should
// take me to the pop-up, and then I should go on to see it" · "it should focus on the bottom part only that's specific to that alert" ·
// "what exactly is the point of the alert, it should be written on the top" · "something to show them what they need to do to resolve it".
// PROVES (REAL code, a pretend database and warehouse list, no network, invented orders and numbers):
//   1. which question an alert asks: every order task and every one of the owner's own alerts has its words and its line "What to do";
//   2. every road of a tap ends at the box: found, late, already opened, two about one record, none known (the record opens as before);
//   3. the REAL order-monitor route + the answer now: still so, finished since, cannot be seen, for each question;
//   4. the screen: the list of the other orders is not there, the bar on top, the part of the order in a gold frame.
//   node __tests__/test-alert-box-first.js
var path = require('path'), fs = require('fs'), Module = require('module');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = {}; };
Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'http://test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'test',
  NEXTRADE_FEED_URL: 'https://nextradeindustries.com/api/hub-feed/shipping', NEXTRADE_FEED_TOKEN: 'feed-token', NEXTRADE_FEED_ALLOW_LIVE: 'yes' });
var pass = 0, failN = 0, finished = false;
process.exitCode = 1; process.on('exit', function () { if (!finished) { console.log('TEST STOPPED BEFORE ITS END'); } });
function check(name, ok, info) { if (ok) { pass++; } else { failN++; } console.log((ok ? '  ✓ ' : '  ✗ ') + name + (ok ? '' : '  → ' + JSON.stringify(info === undefined ? '' : info).slice(0, 700))); }
function rd(rel) { return fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n'); }

var AP = require('../src/lib/alert-point'), OP = require('../src/lib/order-point'), OWN = require('../src/lib/own-alerts'), WT = require('../src/lib/work-tasks'), P = require('../src/lib/phone-alerts');

console.log('1. which question an alert asks');
check('the owner\'s own alerts: the same words as in own-alerts.js, none missing, none left over', JSON.stringify(Object.keys(OWN.NOTS).map(function (k) { return OWN.NOTS[k].say; }).sort()) === JSON.stringify(Object.keys(AP.OWN_SAYS).sort()));
var ruleOf = { queue: 'load_date', in_process: 'load_date', left_pending: 'load_date', shipped: 'loading', deposit_answer: 'loading', boxes: 'shipped', te: 'shipped', docs: 'shipped', invoice: 'shipped', bill_validated: 'bill_in' };
var ownPoints = Object.keys(OWN.NOTS).map(function (k) {
  var push = OWN.ownPush('own_test0001', { when: ruleOf[k], not: k, hours: 2 }, { ref: 'o9301', label: k === 'bill_validated' ? 'Bill TEST 9001' : 'Order 1002-9301', start: Date.parse('2026-12-24T15:00:00Z'), url: '/?order=9301' });
  return [k, AP.alertPoint({ subject: P.alertSubject(push), title: push.title })];
});
check('each of them, as it really rings, is recognised and has its line “What to do”', ownPoints.every(function (x) { return x[1] && AP.pointHow(x[1]).length > 15; }), ownPoints);
var orderTasks = Object.keys(WT.defaults).filter(function (k) { return ['load_date', 'loading', 'shipped', 'rate_ticket', 'wire_planned'].indexOf(WT.defaults[k].starts) >= 0; });
var taskPoints = orderTasks.map(function (k) { var push = P.taskPush('task_late', { task: k, line: k + '|o9301', label: 'Order 1002-9301', name: WT.defaults[k].name, start: 1, by: Date.parse('2026-12-25T15:09:00Z') }, '/?order=9301'); return [k, AP.alertPoint({ subject: P.alertSubject(push), title: push.title })]; });
check('so is every task of Tasks and rules about an order, a ticket or a wire (' + orderTasks.length + ')', orderTasks.length >= 8 && taskPoints.every(function (x) { return x[1] && AP.pointHow(x[1]); }), taskPoints);
check('something else asks nothing: a message, Ask Max, an unknown task, nothing at all', ['CHAT:1', 'ASK:5', 'TASK:o1:a:own_new_task', 'TASK:o1:a:constructor', '', null].every(function (s) { return AP.alertPoint({ subject: s, title: 'x' }) === '' && AP.pointHow(AP.alertPoint({ subject: s })) === ''; }) && AP.alertPoint(null) === '' && AP.pointHow('toString') === '');
var late = P.taskPush('task_late', { task: 'invoice_docs', line: 'invoice_docs|o9301', label: 'Order 1002-9301', name: 'Invoice and client documents', start: 1, by: Date.parse('2026-12-25T15:09:00Z') }, '/?order=9301');
check('since when: the alert\'s own words, without the task\'s name and without “Open it to finish it.”', AP.alertWhenWords(late.body) === 'It was due Fri, Dec 25, 10:09 AM.' && AP.alertWhenWords('Load date typed: Shipping In Process. Due Sat, Dec 26, 10:00 AM. Open it to finish it.') === 'Due Sat, Dec 26, 10:00 AM.'
  && AP.alertWhenWords('It shipped Wed, Dec 9. Open it to finish it.') === 'It shipped Wed, Dec 9.' && AP.alertWhenWords('Nobody opened this alert in 2 hours. Invoice and client documents. It was due Fri, Dec 25, 10:09 AM. Open it to finish it.') === 'Nobody opened this alert in 2 hours. It was due Fri, Dec 25, 10:09 AM.' && AP.alertWhenWords(null) === '', AP.alertWhenWords(late.body));

// the REAL file of the box, with its one store handed to the test
function box() {
  var f = path.join(root, 'src/components/PhoneAlerts.jsx'); var m = new Module(f, module); m.filename = f; m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(require('sucrase').transform(rd('src/components/PhoneAlerts.jsx') + '\nexport { alertsBox as testBox, cameFrom as testCameFrom, clearTheWay as testClear };\n', { transforms: ['jsx', 'imports'], filePath: f }).code, f); return m.exports;
}
function al(id, extra) { return Object.assign({ id: id, subject: 'TASK:o9301:abc:invoice_docs', what: 'task_late', title: 'KTC Hub · Order 1002-9301 is late', body: late.body, url: '/?order=9301', at: new Date(Date.now() - 60000).toISOString(), times: 1, devices: 1, delivered: 1, on: [], opened_at: null, done_at: null, done_how: '' }, extra); }

(async function () {
  console.log('2. every road ends at the box');
  var B = box(), T = B.testBox; var list = []; var calls = [];
  T.call = function (b) { calls.push(b); return Promise.resolve({ ok: true, list: list, now: Date.now() }); };
  list = [al(1), al(2, { url: '/?order=9302' })];
  check('a tap: the box of that alert is in front, nothing is marked as opened, no reason to open the record yet', await B.showAlertBox('/?order=9302', true) === true && T.front === 2 && !calls.some(function (c) { return c.action === 'alert_opened'; }), [T.front, calls]);
  T.front = null; list = [al(1, { opened_at: new Date().toISOString(), done_at: new Date().toISOString() })];
  check('tapped again after it was opened: the box shows again', await B.showAlertBox('/?order=9301', true) === true && T.front === 1);
  T.front = null; list = [];
  var t0 = Date.now(); var slow = B.showAlertBox('/?order=9301', true); setTimeout(function () { list = [al(5)]; }, 300);
  check('tapped before the Hub wrote it down: it looks once more and finds it', await slow === true && T.front === 5 && Date.now() - t0 < 4000, [T.front, Date.now() - t0]);
  T.front = null; list = [al(1, { at: new Date(Date.now() - 40 * 3600000).toISOString(), opened_at: new Date(Date.now() - 39 * 3600000).toISOString() })];
  check('a link in an email about an order whose alert is long opened: no box, the caller opens the order', await B.showAlertBox('/?order=9301', false) === false && T.front === null);
  check('a link without any alert, and something that is no link of the Hub: the caller opens it', await B.showAlertBox('/?order=777', false) === false && await B.showAlertBox('https://elsewhere.test/', true) === false && await B.showAlertBox(null) === false);
  T.call = function () { return Promise.reject(new Error('no network')); }; T.list = null;
  check('the Hub cannot be reached: the record opens as before, nobody is left with nothing', await B.showAlertBox('/?order=9301', false) === false);
  T.call = function () { return new Promise(function () {}); }; T.list = null; T.busy = null; t0 = Date.now();
  check('no answer at all: after ' + B.BOX_WAIT_MS / 1000 + ' seconds the record opens', await B.showAlertBox('/?order=9301', false) === false && Date.now() - t0 < B.BOX_WAIT_MS + 1500, Date.now() - t0);
  var two = [al(1, { opened_at: 'x' }), al(2), al(3), al(9, { url: '/?order=9302' })];
  check('two alerts about one order: the one not opened yet, then the newest', B.alertForLink(two, '/?order=9301', { tapped: true, nowMs: Date.now() }).id === 3 && B.alertForLink([al(1), al(7, { opened_at: 'x' })], '/?order=9301', { tapped: true, nowMs: Date.now() }).id === 1);
  T.busy = null; T.list = two.slice(1); T.later = {}; T.front = 3; B.testCameFrom(two[2]); B.testClear(3);
  check('Open it: the other boxes wait 30 minutes, so none covers the record; the page knows why the person is there', T.later[2] > Date.now() + 1500000 && T.later[9] > Date.now() + 1500000 && !T.later[3] && B.whyHere('/?order=9301').point === 'invoice_docs' && B.whyHere('/?order=9301').title === 'Order 1002-9301 is late' && B.whyHere('/?order=9302') === null, [T.later, B.whyHere('/?order=9301')]);
  B.forgetMyAlerts();
  check('signed out: nothing of it stays', T.front === null && T.why === null && B.whyHere('/?order=9301') === null);
  var RDS = require('react-dom/server'), React = require('react');
  function cardOf(a) { return RDS.renderToStaticMarkup(React.createElement(B.AlertPopupCard, { alert: a, count: 1, armed: true, onOpen: function () {}, onLater: function () {} })); }
  var card = cardOf(al(1)); var msg = cardOf(al(1, { subject: 'ASK:5', body: 'Open it to finish it.' }));
  check('the box itself says what to do, for an order; another alert reads as before', /What to do/.test(card) && card.indexOf(AP.pointHow('invoice_docs')) > 0 && !/Open it to finish it/.test(card) && !/What to do/.test(msg) && /Open it to finish it\./.test(msg));
  var W1 = AP.boxWords({ subject: 'WIRE:x', what: 'wire_sign_1', body: 'It passed its check. Open it to check the bills and sign.' }), W2 = AP.boxWords({ subject: 'WIRE:x', what: 'wire_sign_2', body: 'Signed first by Dana. A different person signs second.' }), W3 = AP.boxWords({ subject: 'TKT:x', what: 'ticket_assigned', body: 'Open it to read it and answer.' }), W4 = AP.boxWords({ subject: 'TEST:', body: 'Phone alerts work on this device.' }), W5 = AP.boxWords(null);
  check('a wire, a ticket: the words that say what to do stand under “What to do”, the rest stays as it was', JSON.stringify([W1, W2, W3, W4, W5]) === JSON.stringify([{ body: 'It passed its check.', how: 'Check the bills and sign.' }, { body: 'Signed first by Dana. A different person signs second.', how: 'Check the bills and sign.' }, { body: '', how: 'Read it and answer.' }, { body: 'Phone alerts work on this device.', how: '' }, { body: '', how: '' }]), [W1, W2, W3, W4, W5]);
  check('an alert that was opened before says so and has Close', /You opened this alert before\./.test(cardOf(al(1, { opened_at: 'x', done_at: 'x', done_how: 'You opened it', what: 'own_test0001', subject: 'OWN:own_test0001:o9301' }))));
  var page = rd('src/app/page.jsx');
  check('the page: every link that opens the Hub goes to the box first (7 roads; AKN: + the set-up steps; AKZ: + a daily list), and none straight to a record', (page.match(/\n    boxThenOpen\(/g) || []).length === 7 && /showAlertBox\(link\)\.then\(shown => \{ if \(!shown && openHubLinkNow\.current\) openHubLinkNow\.current\(link\); \}\)/.test(page) && !/\n    openRecordAlert\(m\[1\], m\[2\]\);/.test(page) && !/\n    openAskDraft\(m\[1\]\);\n  \}, \[userProfile/.test(page));

  console.log('3. the answer now, through the real route');
  function stub(rel, exp) { var p = require.resolve(path.join(root, rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exp }; }
  stub('src/lib/verified-caller.js', { verifiedCaller: function () { return Promise.resolve({ userId: 'u1' }); } });
  stub('src/lib/server-permissions.js', { assertPermission: function () { return Promise.resolve({ ok: true, ctx: { isSuperAdmin: true } }); }, loadUserPermissions: function () { return Promise.resolve({ isSuperAdmin: true, mp: {} }); }, userHasPermission: function () { return true; } });
  stub('src/lib/audit-server.js', { audit: function () { return Promise.resolve(); } }); stub('src/lib/notify-server.js', { sendAlertEmail: function () { throw new Error('no mail in tests'); } });
  var db = new (require('./fake-supabase.js').FakeDb)({}); var orig = db.from;
  db.from = function (t) { var x = orig(t); x.single = x.maybeSingle = function () { x._one = true; x.one = true; return x; }; var ex = x.exec; x.exec = function () { var out = ex.call(x); if (x._one && out && Array.isArray(out.data)) { out.data = out.data[0] || null; } return out; }; return x; };
  db.t.users = [{ id: 'u1', name: 'Boss', email: 'boss@example.test' }];
  var supa = require.resolve('@supabase/supabase-js', { paths: [root] }); require.cache[supa] = { id: supa, filename: supa, loaded: true, exports: { createClient: function () { return db; } } };
  var SIP = { freight_forwarder: 'F', best_rate_received: '1', shipping_line: 'L', booking_completed: 'yes', booking_number: 'B', erd: '2026-12-20', sailing_date: '2026-12-28', load_date: '2026-12-29 09:00:00', truker_name: 'T', trucker_quote: '1', release_notes: 'yes', arrival_date: '2027-01-20', america_reference: 'A1', shipping_doc_type: 'swb', order_payment_type: 'non_bank' };
  // one order: its stage, what the warehouse still lists as open, its rows, its lines in the order queue, its invoices
  async function ask(key, c) {
    var o = Object.assign({ id: 9301, release_number: '1002-9301', customer_name: 'Example Customer', customer_id: 1, country: 'Ghana', warehouse_name: 'Non-Bonded USA', status: c.stage, updated_at: '2026-12-20 10:00:00', open_items: (c.open || []).map(function (i) { return { stage: i[0], key: i[1], label: i[2], section: i[3] || i[0] }; }) }, c.stage === 'shipped' ? { shipped_date: '2026-12-21 10:00:00' } : {}, c.queue === undefined ? {} : { queue_lines: c.queue });
    var feed = { ok: true, source: 'nextrade-live', site: 'nextradeindustries.com', status_history: [], obsolete_orders: [], orders: [o],
      capabilities: { order_stage_fields: c.sees !== false, requirement_columns: ['deposit_received', 'deposit_amount', 'shipping_doc_type', 'order_payment_type', 'load_time_known'] },
      requirements: [Object.assign({ id: 1, order_id: 9301, order_status: 'preload', deposit_received: 'yes', deposit_amount: '5000', updated_at: '2026-12-19 09:00:00' }, c.pre), Object.assign({ id: 2, order_id: 9301, order_status: 'shipping_in_process', load_time_known: 1, updated_at: '2026-12-19 09:00:00' }, SIP, c.sip)].concat(c.post ? [Object.assign({ id: 3, order_id: 9301, order_status: 'post_loading_documentation', updated_at: '2026-12-22 09:00:00' }, c.post)] : []) };
    global.fetch = function () { return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(feed); } }); };
    db.t.accounting_invoices = (c.invoices || []).map(function (i, n) { return Object.assign({ id: 'i' + n, invoice_number: 'TEST 900' + n, release_number: '1002-9301', record_status: 'active', approval_status: 'approved', customer_name: 'Example Customer', total: 9000 }, i); });
    var R = require(path.join(root, 'src/app/api/accounting/order-monitor/route.js'));
    var j = await R.POST(new Request('http://x/api/accounting/order-monitor', { method: 'POST', body: JSON.stringify({ user_id: 'u1', action: 'order', order_id: 9301 }), headers: { 'content-type': 'application/json' } })).then(function (r) { return r.json(); });
    if (!j.ok) { return { state: 'ERROR ' + j.error, still: [], steps: [], parts: [] }; }
    var a = OP.pointNow(key, j.report); a.facts = j.report.alert_facts; a.words = a.still.map(function (i) { return i.label; }).join(' | '); a.go = a.steps.map(function (s) { return s.go ? s.go.kind + (s.go.section ? ':' + s.go.section : '') + (s.go.id ? ':' + s.go.id : '') : '-'; }).join(' '); return a;
  }
  var r = await ask('invoice_docs', { stage: 'shipped' });
  check('invoice and papers, nothing done: both are missing, the invoice first, each with its button', r.state === 'open' && /^No KTC invoice for this order \| The box “Customer Email/.test(r.words) && r.go === 'invoices - section:post_loading_documentation' && r.parts.join() === 'invoice,docs' && /1002-9301/.test(r.steps[0].text), r);
  r = await ask('invoice_docs', { stage: 'shipped', invoices: [{}] });
  check('the invoice is there: only the papers are left, and only they are framed', r.state === 'open' && r.go === '- section:post_loading_documentation' && r.parts.join() === 'docs', r);
  r = await ask('invoice_docs', { stage: 'shipped', invoices: [{ approval_status: 'draft' }], post: { customer_email_all_paper_work: 'yes' } });
  check('only a draft: it says so and opens that very invoice', r.state === 'open' && r.words === 'The KTC invoice is only a draft' && r.go === 'invoice:i0' && r.steps[0].go.number === 'TEST 9000', r);
  r = await ask('invoice_docs', { stage: 'shipped', invoices: [{}], post: { customer_email_all_paper_work: 'yes' } });
  check('both done: it says that this is done, and nothing to do', r.state === 'done' && !r.still.length && !r.steps.length && !r.parts.length && /The invoice is there and the papers/.test(r.note), r);
  r = await ask('docs', { stage: 'shipped' });
  check('the papers only, but there is no invoice to send: the invoice comes first', r.state === 'open' && /^No KTC invoice/.test(r.words) && r.steps.length === 3, r);
  r = await ask('docs', { stage: 'shipped', post: { customer_email_all_paper_work: 'yes' } });
  check('the papers are marked as sent: done, whatever the invoice says', r.state === 'done', r);
  r = await ask('in_process', { stage: 'preload', sip: { booking_number: '', truker_name: '' } });
  check('not in Shipping In Process: what is missing by name, one step, one button', r.state === 'open' && /Booking Number/.test(r.words) && /Trucker Name/.test(r.words) && r.go === 'section:shipping_in_process' && r.parts.join() === 'next' && /fill in “Trucker Name” and “Booking Number”/.test(r.steps[0].text), r);
  r = await ask('in_process', { stage: 'pending', pre: { deposit_received: '' }, sip: { booking_number: '' } });
  check('still Pending: Pre-Load Ready first, then Shipping In Process', r.state === 'open' && r.go === 'section:preload section:shipping_in_process' && /Deposit Received/.test(r.words) && /Booking Number/.test(r.words), r);
  r = await ask('in_process', { stage: 'preload' });
  check('everything filled in, only Submit is missing: it says that', r.state === 'open' && !r.still.length && r.steps.length === 1 && /open Shipping In Process and press Submit/.test(r.steps[0].text), r);
  check('it is there now, it shipped, it is cancelled, or the load date was taken out: done', (await ask('in_process', { stage: 'shipping_in_process' })).state === 'done' && (await ask('left_pending', { stage: 'shipped' })).state === 'done' && /cancelled/.test((await ask('in_process', { stage: 'cancelled' })).note) && /load date was taken out/.test((await ask('in_process', { stage: 'preload', sip: { load_date: '' } })).note));
  r = await ask('queue', { stage: 'preload', queue: 0 });
  check('nothing in the order queue: three steps, and the button opens the queue of this order', r.state === 'open' && r.go === 'queue - -' && /This order/.test(r.steps[1].text) && /Save notes and queue/.test(r.steps[2].text), r);
  check('it is in the queue: done; the warehouse does not send the number: “cannot see”, never “done”', (await ask('queue', { stage: 'preload', queue: 2 })).state === 'done' && (await ask('queue', { stage: 'preload' })).state === 'unknown');
  r = await ask('shipped', { stage: 'shipping_in_process', sip: { load_date: '2026-12-22 09:00:00' } });
  check('not marked Shipped: both ways out, each with its button', r.state === 'open' && r.go === 'section:shipped section:shipping_in_process' && r.parts.join() === 'ship', r);
  check('marked Shipped: done', (await ask('shipped', { stage: 'shipped' })).state === 'done');
  var dep = {}; for (var d of [['', ''], ['no', '900'], ['yes', ''], ['yes', '900'], ['na', '']]) { dep[d[0] + '/' + d[1]] = await ask('deposit', { stage: 'preload', pre: { deposit_received: d[0], deposit_amount: d[1] } }); }
  check('the deposit box: empty, No, Yes without an amount are open, each in its own words; Yes with the amount and N/A are done', dep['/'].words === 'The deposit box is empty' && dep['no/900'].words === 'The deposit box says No' && /amount is not typed/.test(dep['yes/'].words) && dep['yes/'].steps.length === 1 && dep['yes/900'].state === 'done' && dep['na/'].state === 'done', dep);
  var OPEN = [['shipped', 'seal_number', 'Seal Number', 'order_details'], ['shipped', 'cbp_form_7501_number', 'T&E 7501 Number', 'order_details'], ['post_loading_documentation', 'ktc_report_sent', 'KTC Report Sent'], ['end_stage', 'release_requested', 'Release Requested']];
  r = await ask('boxes', { stage: 'shipped', open: OPEN });
  check('the orange boxes: the ones the alert counts, by name (no paperwork, no end stage), entered at the top of the order', r.state === 'open' && r.words === 'Seal Number | T&E 7501 Number' && r.go === 'section:order_details', r);
  r = await ask('te', { stage: 'shipped', open: OPEN });
  check('the T&E alone', r.state === 'open' && r.words === 'T&E 7501 Number', r);
  check('all filled in: done; the Hub cannot see the boxes: “cannot see”, never “done”', (await ask('boxes', { stage: 'shipped' })).state === 'done' && (await ask('te', { stage: 'shipped' })).state === 'done' && (await ask('boxes', { stage: 'shipped', sees: false })).state === 'unknown' && (await ask('te', { stage: 'shipped', sees: false })).state === 'unknown');
  check('nothing breaks on an unknown question or an empty answer', OP.pointNow('', {}) === null && OP.pointNow('nonsense', null) === null && OP.pointNow('boxes', {}).state === 'unknown' && OP.pointNow('constructor', {}) === null);
  var F = require('../src/lib/work-order-facts'); var it = function (k, s) { return { key: k, stage: s || 'shipped', label: k }; };
  check('what the Hub writes down every 15 minutes reads as before', F.orangeValue({ source: 'warehouse', items: [it('a'), it('ktc_report_sent', 'post_loading_documentation'), it('b', 'end_stage')], unknown: [] }) === '1' && F.orangeValue({ source: 'hub', items: [] }) === 'x' && F.orangeValue(null) === 'x' && F.orangeValue({ source: 'warehouse', items: [it('a')], unknown: [it('c')] }) === 'x'
    && F.teValue({ source: 'warehouse', items: [it('cbp_form_7501_number')], unknown: [] }) === '1' && F.teValue({ source: 'warehouse', items: [] }) === '0' && F.teValue({ source: 'warehouse', items: [], unknown: [it('cbp_form_7501_number')] }) === 'x' && F.teValue(null) === 'x');

  console.log('4. the screen');
  var S = require('../src/lib/order-sections'); var tab = rd('src/components/OrderMonitorTab.jsx');
  check('the order queue of one order in Nextrade', S.queueLink('https://nextradeindustries.com/admin/orders/edit-order/9301') === 'https://nextradeindustries.com/admin/orders/pending-order-queue/9301' && S.queueLink(null) === null && S.queueLink('https://nextradeindustries.com/admin/orders/edit-order/9301/x') === null);
  check('an order from an alert or a link is shown alone: the list card is drawn only when it is not', tab.indexOf('{!alone && <div className="rounded-xl"') > 0 && tab.indexOf("setSolo(Number(m[1])); openOrder(Number(m[1]));") > 0 && tab.indexOf('{alone && <OrderAlone why={why} rep={rep} point={point}') > 0);
  check('the point, what is missing, how to finish it and “check again” are in the bar', ['pt.say', 'Still missing now', 'How to finish it', 'I did it: check again', '✓ This is done. ', 'See all orders'].every(function (w) { return tab.indexOf(w) > 0; }));
  check('finished: the headline says so, what the alert said is told as the past', tab.indexOf("{done ? 'This alert is finished.' : pt ? pt.say") > 0 && tab.indexOf("(done ? 'It was: “' + (w && w.from ? w.title + '.' : pt.say) + '” '") > 0);
  check('every part an alert can be about has its frame in the order', Object.keys(AP.POINTS).every(function (k) { return AP.POINTS[k].part.split(' ').every(function (p) { return tab.indexOf("partOf(p.parts, '" + p + "',") > 0 && tab.indexOf('<PartWord parts={p.parts} name="' + p + '" />') > 0; }); }));
  finished = true; console.log('\n' + pass + ' passed, ' + failN + ' failed'); process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });

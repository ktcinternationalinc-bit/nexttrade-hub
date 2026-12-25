// Orders: the warehouse's own answer "Deposit Received: Yes" counts (Max, 24 Dec 2026: "it says deposit not received. We did receive a
// deposit, and it says it right in the system").
// The Orders screen looked only at bank payments matched in the Hub and ignored the Pre-load answer, so every order marked Yes with an
// amount but without a matched payment read "Not received" and "Blocked — deposit".
// What runs here (REAL code, in-memory database, stand-in warehouse list, no network, no mail, invented orders only):
//   1. lib/order-lifecycle.js — every answer (yes / no / N/A / empty) with and without an amount and a matched payment
//   2. the REAL /api/accounting/order-monitor route — report, one order, the overnight count
//   3. OrderMonitorTab — the row and the order report as a person sees them
// Run: node __tests__/test-order-deposit-received.js
var path = require('path');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = {}; };
var FakeDb = require('./fake-supabase.js').FakeDb;
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://test'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test'; process.env.CRON_SECRET = 'cron-secret-for-tests';
process.env.NEXTRADE_FEED_URL = 'https://nextradeindustries.com/api/hub-feed/shipping'; process.env.NEXTRADE_FEED_TOKEN = 'feed-token'; process.env.NEXTRADE_FEED_ALLOW_LIVE = 'yes';

console.log('1. the rule');
var L = require(path.join(root, 'src/lib/order-lifecycle.js'));
var NOW = L.nyLocalToUtcMs('2026-12-24 12:00:00');
function dep(answer, amount, matched, hub) { return L.depositState({ deposit_received: answer, deposit_amount: amount }, hub || null, matched ? [{ bank_transaction_id: 'b1', amount: matched }] : [], [], 0); }
var d = dep('yes', '5000', 0);
check('01: Yes + amount, no bank payment matched → received, blocks nothing, and says the bank payment is still to be matched',
  d.status === 'received' && d.blocked === false && d.complete === true && d.bank_open === true && d.required === 5000 && d.matched === 0
  && d.words === 'Received: marked Yes in Nextrade (Pre-load), $5000.00. No bank payment is matched to this order in the Hub yet.', d);
d = dep('Yes ', '$5,000', 2000);
check('02: Yes + amount, part matched → received, and it says how much is matched', d.status === 'received' && !d.blocked && d.bank_open === true && /Only \$2000\.00 of it is matched to a bank payment in the Hub so far \(\$3000\.00 still to match\)/.test(d.words), d);
d = dep('yes', '5000', 5000);
check('03: Yes + amount, all matched → received by the bank, nothing left to match', d.status === 'received' && !d.bank_open && d.words === '$5000.00 of $5000.00 matched to this order', d);
d = dep('', '5000', 0);
check('04: an EMPTY answer is not a yes: amount typed, nothing matched → still waiting, still blocked', d.status === 'not_received' && d.blocked === true, d);
d = dep('no', '5000', 0);
check('05: No → still waiting, still blocked', d.status === 'not_received' && d.blocked === true, d);
d = dep('', '5000', 2000);
check('06: an empty answer with part of the money → partly received, still blocked', d.status === 'partial' && d.blocked === true, d);
d = dep('no', '5000', 5000);
check('07: the whole amount is matched in the bank → received, whatever the box says', d.status === 'received' && !d.bank_open, d);
d = dep('yes', '', 0);
check('08: Yes without an amount → still “amount not set” (Nextrade needs it), and it says the deposit was received', d.status === 'unknown' && !d.blocked && /says the deposit was received, but its amount is not typed/.test(d.words), d);
d = dep('', '', 0);
check('09: nothing answered, nothing typed → “amount not set”, never “received”', d.status === 'unknown' && d.words === 'Deposit amount not set in Nextrade (Pre-load)', d);
['na', 'N/A'].forEach(function (a) { d = dep(a, '900', 0); check('10: ' + a + ' with an amount left in the box → unchanged: it still waits for the deposit (nobody asked to change this)', d.status === 'not_received' && d.blocked === true, d); });
d = dep('na', '', 0);
check('10b: na without an amount → not required, not blocked', d.status === 'not_required' && d.blocked === false, d);
d = dep('na', '900', 0, { status: 'required' });
check('11: N/A, but a person said in the Hub that the deposit IS required → still blocked', d.status === 'not_received' && d.blocked === true, d);
// 25 Dec 2026 — the reason typed beside N/A in Nextrade (Pre-load, deposit_na_comment) is the note
function na(x, hub, answer, amount) { return L.depositState({ deposit_received: answer || 'na', deposit_amount: amount || '', deposit_na_comment: x }, hub || {}, [], [], 0); }
d = na('open account customer');
check('10c: N/A with a reason typed in Nextrade → complete, the reason is shown', d.status === 'not_required' && d.complete === true && d.blocked === false && /open account customer/.test(d.words) && d.note === 'open account customer', d);
check('10d: N/A without a reason, a blank or only a dash → still not complete', [undefined, null, '', '   ', '-', '...'].every(function (x) { var v = na(x); return v.status === 'not_required' && v.complete === false; }));
check('10e: the reason counts only for N/A: with Yes, No or no answer nothing changes', JSON.stringify(na('open account customer', {}, 'no', '900')) === JSON.stringify(na('', {}, 'no', '900')) && JSON.stringify(na('open account customer', {}, 'yes')) === JSON.stringify(na('', {}, 'yes')) && L.depositState({ deposit_na_comment: 'open account customer' }, {}, [], [], 0).complete === false);
check('10f: “required again” in the Hub wins over the reason; the Hub’s own note is kept', na('open account customer', { status: 'required' }).complete === false && na('from Nextrade', { status: 'not_required', note: 'from the Hub' }).note === 'from the Hub' && na('from Nextrade', { status: 'not_required', note: null }).complete === true);
d = dep('no', '900', 0, { status: 'not_required', note: 'open account customer' });
check('12: “Deposit not required” with a note in the Hub still wins', d.status === 'not_required' && d.complete === true, d);

console.log('1b. the whole order');
var SIP = { freight_forwarder: 'F', best_rate_received: '1', shipping_line: 'L', booking_completed: 'yes', booking_number: 'B', erd: '2026-12-20', sailing_date: '2026-12-28', load_date: '2026-12-29 09:00:00', truker_name: 'T', trucker_quote: '1', release_notes: 'yes', arrival_date: '2027-01-20', america_reference: 'AMERICA 1', shipping_doc_type: 'swb', order_payment_type: 'non_bank' };
function order(id, status, extra) { return Object.assign({ id: id, release_number: '1002-' + id, customer_name: 'Example ' + id, customer_id: 1, country: 'Ghana', warehouse_name: 'Non-Bonded USA', status: status, updated_at: '2026-12-20 10:00:00' }, extra || {}); }
var ev = L.evaluateOrder({ order: order(9101, 'shipping_in_process'), rows: { preload: { deposit_received: 'yes', deposit_amount: '5000' }, shipping_in_process: SIP } }, NOW);
check('13: Shipping In Process with Yes → not “Blocked — deposit”; Deposit is not in the missing list; the next step is not “collect the deposit”',
  ev.readiness.words !== 'Blocked — deposit' && !ev.outstanding.some(function (i) { return i.key === 'deposit'; }) && !/deposit/i.test(ev.next_action || ''), [ev.readiness, ev.next_action]);
var evNo = L.evaluateOrder({ order: order(9102, 'shipping_in_process'), rows: { preload: { deposit_received: '', deposit_amount: '5000' }, shipping_in_process: SIP } }, NOW);
check('14: the same order with an empty answer → still “Blocked — deposit”', evNo.readiness.words === 'Blocked — deposit' && /Collect the deposit/.test(evNo.next_action), evNo.readiness);
var N = require(path.join(root, 'src/lib/order-next-move.js'));
function leftOpen(e, pre) { return N.nextMove(e, { preload: pre, shipping_in_process: SIP }).earlier_open.map(function (i) { return i.key; }); }
check('15: “Left open in stages already reached” names the deposit only where it is really open', leftOpen(ev, { deposit_received: 'yes', deposit_amount: '5000' }).indexOf('deposit') < 0 && leftOpen(evNo, { deposit_received: '', deposit_amount: '5000' }).indexOf('deposit') >= 0);
var evEnd = L.evaluateOrder({ order: order(9103, 'end_stage', { shipped_date: '2026-12-10 10:00:00' }), rows: { preload: { deposit_received: 'yes', deposit_amount: '5000' }, shipping_in_process: SIP },
  invoices: [{ id: 'i1', number: 'T-1', approval_status: 'approved', record_status: 'active', total: 9000, paid: 0 }] }, NOW);
check('16: closing is not made easier: an unpaid invoice still keeps the order open', evEnd.closure.eligible === false && evEnd.closure.missing.some(function (m) { return /not fully paid/.test(m); }), evEnd.closure.missing);
var DONE = { preload: { deposit_received: 'yes', deposit_amount: '5000' }, shipping_in_process: SIP, shipped: { item_shipped_scanned_out: 'yes' },
  post_loading_documentation: { pre_shipping_docs: 'yes', final_doc_submitted_to_ff: 'yes', ktc_report_sent: 'yes', customer_email_all_paper_work: 'yes' },
  end_stage: { final_bl_draft_to_customer: 'yes', release_requested: 'yes', final_document_to_customer: 'yes', final_payment: 'paid' } };
function finished(extra) { return L.evaluateOrder(Object.assign({ order: order(9105, 'end_stage', { shipped_date: '2026-12-10 10:00:00' }), rows: DONE, bills: [{ bill_type: 'shipping', total: 1, paid: 1 }, { bill_type: 'trucking', total: 1, paid: 1 }],
  invoices: [{ id: 'i1', number: 'T-1', approval_status: 'approved', record_status: 'active', total: 9000, paid: 0, settled: true }] }, extra), NOW); }
var fin = finished();
check('16b: everything else done, but the deposit is not matched in the bank → not “Ready to close”; it says what is missing; Deposit itself reads Received',
  fin.closure.eligible === false && fin.closure.missing.length === 1 && /Deposit: no bank payment is matched/.test(fin.closure.missing[0]) && fin.readiness.words === 'Shipped — outstanding requirements' && /Before closing: Deposit/.test(fin.next_action) && fin.deposit.status === 'received', [fin.closure, fin.readiness, fin.next_action]);
fin = finished({ depositLinks: [{ bank_transaction_id: 'b1', amount: 5000 }] });
check('16c: matched → “Ready to close”', fin.closure.eligible === true && fin.readiness.words === 'Ready to close', fin.closure);
fin = finished({ itemOverrides: [{ item_key: 'deposit', reason: 'open account', by_name: 'Owner' }] });
check('16d: a person set Deposit to N/A → closing does not wait for it, as before', fin.closure.eligible === true, fin.closure);
var gone = L.evaluateOrder({ order: order(9106, 'cancelled'), rows: { preload: { deposit_received: 'yes', deposit_amount: '5000' } } }, NOW);
check('16e: a cancelled order reads Cancelled, not Received; the money the warehouse has in is still named', gone.deposit.status === 'cancelled' && gone.deposit.blocked === false && !gone.deposit.bank_open && /^The order is cancelled\. Received: marked Yes in Nextrade \(Pre-load\), \$5000\.00/.test(gone.deposit.words), gone.deposit);
gone = L.evaluateOrder({ order: order(9107, 'cancelled'), rows: { preload: { deposit_received: 'no', deposit_amount: '5000' } } }, NOW);
check('16f: a cancelled order without the money waits for nothing', gone.deposit.status === 'cancelled' && gone.deposit.words === 'The order is cancelled. No deposit is waited for.', gone.deposit);
var mail = L.alertEmail(L.evaluateOrder({ order: order(9104, 'preload'), rows: { preload: { deposit_received: 'yes', deposit_amount: '5000' }, shipping_in_process: { load_date: '2026-12-25 09:00:00' } } }, NOW), 'https://hub.example.test/?order=9104');
check('17: the 30-hour e-mail no longer says “Waiting for deposit” for an order marked Yes', !/Waiting for deposit/.test(mail.text), mail.text);

// the same two orders once the false block is gone: the load date has passed and nobody marked them Shipped
function sipOrder(load, pre, status) { return L.evaluateOrder({ order: order(9110, status || 'shipping_in_process'), rows: { preload: pre || { deposit_received: 'yes', deposit_amount: '5000' }, shipping_in_process: Object.assign({}, SIP, { load_date: load }) } }, NOW); }
var past = sipOrder('2026-12-22 09:00:00');
check('17b: Shipping In Process, load date passed → “Load date passed — not marked Shipped”, never “On track”, and the next step says what to do', past.readiness.words === 'Load date passed — not marked Shipped' && past.readiness.key === 'wait' && /mark the order Shipped in Nextrade/.test(past.next_action), [past.readiness, past.next_action]);
check('17c: the load date is still to come → unchanged (“On track”)', sipOrder('2026-12-29 09:00:00').readiness.words === 'On track');
check('17d: a deposit that is really open still comes first', sipOrder('2026-12-22 09:00:00', { deposit_received: 'no', deposit_amount: '5000' }).readiness.words === 'Blocked — deposit');
check('17e: before Shipping In Process and after Shipped nothing changed', sipOrder('2026-12-22 09:00:00', null, 'preload').readiness.words === 'Scheduled time passed — not shipped' && !/Load date passed/.test(sipOrder('2026-12-22 09:00:00', null, 'shipped').readiness.words));

console.log('2. the real route');
function stub(rel, exportsObj) { var p = require.resolve(path.join(root, rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exportsObj }; }
stub('src/lib/verified-caller.js', { verifiedCaller: function () { return Promise.resolve({ userId: 'u1' }); } });
stub('src/lib/server-permissions.js', { assertPermission: function () { return Promise.resolve({ ok: true, ctx: { isSuperAdmin: true } }); }, loadUserPermissions: function () { return Promise.resolve({ isSuperAdmin: true, mp: {} }); }, userHasPermission: function () { return true; } });
stub('src/lib/audit-server.js', { audit: function () { return Promise.resolve(); } });
stub('src/lib/notify-server.js', { sendAlertEmail: function () { throw new Error('no mail in tests'); } });
var DB = null;
var supa = require.resolve('@supabase/supabase-js', { paths: [root] });
require.cache[supa] = { id: supa, filename: supa, loaded: true, exports: { createClient: function () { return DB; } } };
function seed() {
  var db = new FakeDb({}); var orig = db.from;
  db.from = function (t) { var x = orig(t); x.single = x.maybeSingle = function () { x._one = true; x.one = true; return x; }; var ex = x.exec; x.exec = function () { var out = ex.call(x); if (x._one && out && Array.isArray(out.data)) { out.data = out.data[0] || null; } return out; }; return x; };
  db.t.users = [{ id: 'u1', name: 'Owner', email: 'owner@example.test' }];
  db.t.order_deposit_links = [{ id: 'l1', source: 'nextrade-live', order_id: 9208, bank_transaction_id: 'b8', amount: 5000, voided: false }, { id: 'l2', source: 'nextrade-live', order_id: 9209, bank_transaction_id: 'b9', amount: 2000, voided: false }];
  return db;
}
// [order, stage, answer, amount]
var CASES = [[9201, 'shipping_in_process', 'yes', '5000'], [9203, 'preload', 'yes', '3000'], [9204, 'preload', '', '2500'], [9205, 'shipping_in_process', 'no', '1800'], [9206, 'preload', 'na', '900'],
  [9207, 'preload', 'yes', ''], [9208, 'shipping_in_process', 'yes', '5000'], [9209, 'shipping_in_process', 'yes', '5000'], [9212, 'shipped', 'yes', '700'], [9213, 'cancelled', 'yes', '700']];
var FEED = { ok: true, source: 'nextrade-live', site: 'nextradeindustries.com', status_history: [], obsolete_orders: [], capabilities: { requirement_columns: ['deposit_received', 'deposit_amount', 'shipping_doc_type', 'order_payment_type', 'load_time_known'] },
  orders: CASES.map(function (c) { return order(c[0], c[1], c[1] === 'shipped' ? { shipped_date: '2026-12-18 10:00:00' } : {}); }), requirements: [] };
CASES.forEach(function (c, i) {
  // an older saved row says "no": only the newest one counts
  FEED.requirements.push({ id: i * 10 + 1, order_id: c[0], order_status: 'preload', deposit_received: 'no', deposit_amount: c[3], updated_at: '2026-12-01 09:00:00' });
  FEED.requirements.push({ id: i * 10 + 2, order_id: c[0], order_status: 'preload', deposit_received: c[2], deposit_amount: c[3], updated_at: '2026-12-19 09:00:00' });
  FEED.requirements.push(Object.assign({ id: i * 10 + 3, order_id: c[0], order_status: 'shipping_in_process', load_time_known: 1, updated_at: '2026-12-19 09:00:00' }, SIP));
});
global.fetch = function () { return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(FEED); } }); };
var R = require(path.join(root, 'src/app/api/accounting/order-monitor/route.js'));
function post(body) { return R.POST(new Request('http://x/api/accounting/order-monitor', { method: 'POST', body: JSON.stringify(Object.assign({ user_id: 'u1' }, body)), headers: { 'content-type': 'application/json' } })).then(function (r) { return r.json(); }); }

(async function () {
  DB = seed();
  var rep = await post({ action: 'report' }); var by = {}; (rep.rows || []).forEach(function (r) { by[r.id] = r; });
  function is(id, status, blocked, open) { var r = by[id]; return !!r && r.deposit.status === status && r.deposit.blocked === blocked && r.deposit.bank_open === open; }
  check('18: the report: Yes + amount → Received, not blocked, bank payment still to be matched (both stages)', is(9201, 'received', false, true) && is(9203, 'received', false, true) && by[9201].readiness.words !== 'Blocked — deposit' && by[9203].readiness.words !== 'Blocked — deposit', [rep.error, by[9201] && by[9201].deposit, by[9203] && by[9203].deposit]);
  check('19: the newest saved Pre-load answer decides (an older row says “no”)', by[9201].deposit.status === 'received');
  check('20: an empty answer and “no” stay blocked', is(9204, 'not_received', true, false) && is(9205, 'not_received', true, false) && by[9204].readiness.words === 'Blocked — deposit' && by[9205].readiness.words === 'Blocked — deposit', [by[9204] && by[9204].deposit, by[9205] && by[9205].deposit]);
  check('21: N/A with an amount left in the box → still blocked, as before', is(9206, 'not_received', true, false));
  check('22: a payment matched to the order: all of it → nothing left to match; part of it → received, the rest still to be matched', is(9208, 'received', false, false) && is(9209, 'received', false, true), [by[9208] && by[9208].deposit, by[9209] && by[9209].deposit]);
  check('23: an order that already shipped with Yes: Deposit is not in its missing list', is(9212, 'received', false, true) && by[9212].outstanding.indexOf('Deposit') < 0, by[9212] && by[9212].outstanding);
  var one = await post({ action: 'order', order_id: 9201 });
  check('24: the order report carries the same answer and its words', one.ok && one.report.deposit.status === 'received' && /marked Yes in Nextrade \(Pre-load\), \$5000\.00/.test(one.report.deposit.words), one.error || one.report.deposit);
  var night = await R.GET(new Request('http://x/api/accounting/order-monitor?job=nightly', { headers: { authorization: 'Bearer cron-secret-for-tests' } })).then(function (r) { return r.json(); });
  check('25: the overnight count of orders blocked by a deposit: the three real ones only', night.ok && night.summary.deposit_blocked === 3, night);

  // a match that is undone later: the order stays received (the warehouse says so), and the bank payment is to be matched again
  DB.t.order_deposit_links[0].voided = true; var undone = await post({ action: 'order', order_id: 9208 }); DB.t.order_deposit_links[0].voided = false;
  check('25b: a bank match that is undone → still Received, and “bank payment not matched” comes back', undone.ok && undone.report.deposit.status === 'received' && undone.report.deposit.bank_open === true && undone.report.deposit.matched === 0, undone.error || undone.report.deposit);

  console.log('3. the screen');
  var React = require('react'); var RDS = require('react-dom/server'); var realUseState = React.useState;
  // OrderMonitorTab keeps the report in its first state, the filter in the fourth, the opened order in the sixth and its report in the seventh
  function show(opts) {
    var n = 0;
    React.useState = function (init) { n++; if (n === 1) { return [Object.assign({}, rep, { rows: opts.rows }), function () {}]; } if (n === 4 && opts.filter) { return [opts.filter, function () {}]; } if (n === 6 && opts.report) { return [opts.report.report.id, function () {}]; } if (n === 7 && opts.report) { return [opts.report, function () {}]; } return realUseState(init); };
    try { return RDS.renderToStaticMarkup(React.createElement(OMT.default, { userProfile: { id: 'u1' } })); } finally { React.useState = realUseState; }
  }
  var OMT = require(path.join(root, 'src/components/OrderMonitorTab.jsx'));
  var html = show({ rows: [by[9201]] });
  check('26: the row reads “Received” with “bank payment not matched yet” under it, and nothing about a blocked deposit',
    />Received</.test(html) && /bank payment not matched yet/.test(html) && !/Not received/.test(html) && !/>Blocked — deposit</.test(html) && !/shipping blocked/.test(html));
  check('27: the tile “Waiting for deposit — blocked” counts 0 for it', /Waiting for deposit — blocked/.test(html) && !/Collect the deposit/.test(html));
  var htmlNo = show({ rows: [by[9204]] });
  check('28: an order with an empty answer still reads “Not received” and “Blocked — deposit”, without the bank line', />Not received</.test(htmlNo) && /Blocked — deposit/.test(htmlNo) && !/bank payment not matched yet/.test(htmlNo));
  var htmlBank = show({ rows: [by[9208]] });
  check('29: matched in the bank → “Received” alone', />Received</.test(htmlBank) && !/bank payment not matched yet/.test(htmlBank));
  var htmlF = show({ rows: [by[9201], by[9208], by[9204]], filter: 'deposit' });
  check('30: the Deposit filter keeps the ones whose bank payment is still to be matched, so nobody loses sight of them', /order 9201/.test(htmlF) && /order 9204/.test(htmlF) && !/order 9208/.test(htmlF));
  var htmlR = show({ rows: [by[9201]], report: one });
  check('31: the opened order report says where the answer comes from, with a full green bar', /Received: marked Yes in Nextrade \(Pre-load\), \$5000\.00\. No bank payment is matched to this order in the Hub yet\./.test(htmlR) && /width:100%;height:100%;background:#157347/.test(htmlR), (htmlR.match(/width:\d+%;height:100%;background:#\w+/g) || []));

  var off = await post({ action: 'order', order_id: 9213 }); var htmlC = show({ rows: [], report: off });
  check('32: a cancelled order opened from a link: its Deposit box says Cancelled', off.ok && />Cancelled<\/span>|>Cancelled</.test(htmlC.split('>Deposit<')[2] || '') && !/>Received</.test(htmlC), [off.error, (htmlC.split('>Deposit<')[2] || '').substring(0, 300)]);

  console.log('\n' + pass + ' passed, ' + failN + ' failed'); process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });

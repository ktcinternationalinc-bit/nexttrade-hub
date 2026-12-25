// Orders updates by itself (Max: the screens update by themselves). A bank payment matched, changed or undone on the Bank screen shows on an
// open Orders screen without pressing Refresh, and nothing somebody is typing is lost.
// What runs here (REAL code, in-memory database, stand-in warehouse list, no network, invented orders only):
//   the REAL /api/accounting/bank-write (match, change, undo), the REAL refresh signal (/api/accounting/categories, "pulse"),
//   the REAL /api/accounting/order-monitor, and the REAL OrderMonitorTab, worked like a person does (helpers/mini-react.js).
// Run: node __tests__/test-orders-refresh-by-itself.js
var path = require('path');
var { mock } = require('node:test');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = {}; };
var FakeDb = require('./fake-supabase.js').FakeDb;
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://test'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test'; process.env.CRON_SECRET = 'cron-secret-for-tests';
process.env.NEXTRADE_FEED_URL = 'https://nextradeindustries.com/api/hub-feed/shipping'; process.env.NEXTRADE_FEED_TOKEN = 'feed-token'; process.env.NEXTRADE_FEED_ALLOW_LIVE = 'yes';
var DB = null, denyBills = false, refuseClose = false, openedBill = null;
function stub(rel, exportsObj) { var p = require.resolve(path.join(root, rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exportsObj }; }
function BVE(msg, status) { var e = new Error(msg); e.status = status; return e; }
stub('src/lib/verified-caller.js', { verifiedCaller: function () { return Promise.resolve({ userId: 'u1' }); } });
stub('src/lib/bank-visibility.js', { BankVisibilityError: BVE, bankSuperAdminIds: function () { return ['auth1']; }, authorizeBankIdentity: function () { return Promise.resolve({ db: DB, profileId: 'u1', authUserId: 'auth1' }); },
  bankVisibilityErrorResponse: function (e) { return new Response(JSON.stringify({ ok: false, error: String(e && e.message) }), { status: (e && e.status) || 500 }); }, readBankJson: function (req) { return req.json(); } });
stub('src/lib/server-permissions.js', { assertPermission: function (db, user, key) { return Promise.resolve({ ok: !(denyBills && key.startsWith('bills.')), ctx: { isSuperAdmin: !denyBills } }); }, loadUserPermissions: function () { return Promise.resolve({ isSuperAdmin: true, mp: {} }); }, userHasPermission: function () { return true; }, SENSITIVE_PERMS: {} });
stub('src/lib/notify-server.js', { sendAlertEmail: function () { throw new Error('no mail in tests'); } });
stub('src/lib/supabase.js', { supabase: { auth: { getSession: function () { return Promise.resolve({ data: { session: { access_token: 't' } } }); } } } });
var supa = require.resolve('@supabase/supabase-js', { paths: [root] });
require.cache[supa] = { id: supa, filename: supa, loaded: true, exports: { createClient: function () { return DB; } } };

var ORDERS = require(path.join(root, 'src/app/api/accounting/order-monitor/route.js'));
var BANK = require(path.join(root, 'src/app/api/accounting/bank-write/route.js'));
var SIGNAL = require(path.join(root, 'src/app/api/accounting/categories/route.js'));
var Tab = require(path.join(root, 'src/components/OrderMonitorTab.jsx')).default;
var React = require('react');
var mount = require('./helpers/mini-react.js').mount;

var SIP = { freight_forwarder: 'F', best_rate_received: '1', shipping_line: 'L', booking_completed: 'yes', booking_number: 'B', erd: '2026-12-20', sailing_date: '2026-12-28', load_date: '2026-12-29 09:00:00', truker_name: 'T', trucker_quote: '1', release_notes: 'yes', arrival_date: '2027-01-20', america_reference: 'AMERICA 1', shipping_doc_type: 'swb', order_payment_type: 'non_bank', load_time_known: 1 };
var SOURCE = 'nextrade-live';
var FEED = { ok: true, source: SOURCE, site: 'nextradeindustries.com', status_history: [], obsolete_orders: [], capabilities: { requirement_columns: ['deposit_received', 'deposit_amount', 'shipping_doc_type', 'order_payment_type', 'load_time_known'] },
  orders: [9301, 9302].map(function (id) { return { id: id, release_number: '1002-' + id, customer_name: 'Example ' + id, customer_id: 1, country: 'Ghana', warehouse_name: 'Non-Bonded USA', status: 'shipping_in_process', updated_at: '2026-12-20 10:00:00' }; }), requirements: [] };
[9301, 9302].forEach(function (id) {
  FEED.requirements.push({ id: id * 10 + 1, order_id: id, order_status: 'preload', deposit_received: 'no', deposit_amount: '1800', updated_at: '2026-12-19 09:00:00' });
  FEED.requirements.push(Object.assign({ id: id * 10 + 2, order_id: id, order_status: 'shipping_in_process', updated_at: '2026-12-19 09:00:00' }, SIP));
});
var nextId = 0;
function seed() {
  var db = new FakeDb({}); var orig = db.from;
  db.from = function (t) {
    var x = orig(t); x.single = x.maybeSingle = function () { x._one = true; x.one = true; return x; };
    var ex = x.exec; x.exec = function () { var out = ex.call(x); if (x._one && out && Array.isArray(out.data)) { out.data = out.data[0] || null; } return out; };
    var own = { hub_audit_log: { at: new Date().toISOString() }, order_deposit_links: { voided: false }, order_report_archive: { id: '00000000-0000-4000-8000-' + String(++nextId).padStart(12, '0') } }[t]; // what the database fills in itself
    if (own) { var ins = x.insert; x.insert = function (row) { return ins.call(x, Object.assign({}, own, row)); }; }
    return x;
  };
  db.t.users = [{ id: 'u1', name: 'Owner', email: 'owner@example.test' }];
  db.t.hub_audit_log = [{ id: 'a0', at: '2026-12-24T10:00:00.000Z', action: 'bank_classify' }];
  db.t.accounting_customers = [{ id: 'c1', company_name: 'Example 9301' }];
  db.t.accounting_invoices = [{ id: 'i1', invoice_number: 'T-1', wave_business_id: 'US', currency: 'USD', release_number: '1002-9301', accounting_customer_id: 'c1', total_amount: 9000, wave_imported_paid: 0, record_status: 'active', approval_status: 'approved', invoice_date: '2026-12-18' },
    { id: 'i2', invoice_number: 'T-2', wave_business_id: 'US', currency: 'USD', release_number: '1002-9302', accounting_customer_id: 'c1', total_amount: 9000, wave_imported_paid: 0, record_status: 'active', approval_status: 'approved', invoice_date: '2026-12-18' }];
  db.t.bank_transactions = [{ id: 'b1', wave_business_id: 'US', direction: 'in', pending: false, review_status: 'unreviewed', amount: -1800, amount_abs: 1800, iso_currency: 'USD', date: '2026-12-22', posted_date: '2026-12-22', name: 'WIRE IN' }];
  return db;
}
function ask(route, body) { return route.POST(new Request('http://x/api', { method: 'POST', body: JSON.stringify(Object.assign({}, body)), headers: { 'content-type': 'application/json' } })).then(function (r) { return r.json(); }); }
var asked = [], hold = null, offline = false;
global.fetch = function (url, init) {
  url = String(url);
  if (url.indexOf('/hub-feed/close-order') >= 0) { if (refuseClose) return Promise.resolve(new Response('{"ok":false}', { status: 409 })); var shut = JSON.parse(init.body).order_id; FEED.orders.forEach(function (o) { if (o.id === shut) { o.status = 'closed'; } }); return Promise.resolve(new Response('{"ok":true}', { status: 200 })); }
  if (url.indexOf('hub-feed') >= 0) { var text = JSON.stringify(FEED); return Promise.resolve(new Response(text, { status: 200, headers: { 'content-type': 'application/json' } })); }
  var body = JSON.parse(init.body); asked.push(body.action);
  if (url.indexOf('/api/accounting/categories') >= 0) { return ask(SIGNAL, body).then(function (j) { return { status: 200, json: function () { return Promise.resolve(j); } }; }); }
  if (offline) { return Promise.reject(new Error('network')); }
  var answer = ask(ORDERS, body).then(function (j) { return { status: 200, json: function () { return Promise.resolve(j); } }; });
  if (hold && hold.action === body.action) { var h = hold; hold = null; return answer.then(function (a) { return new Promise(function (go) { h.go = function () { go(a); }; }); }); }
  return answer;
};
var listeners = {};
global.window = { addEventListener: function (n, f) { (listeners[n] = listeners[n] || []).push(f); }, removeEventListener: function (n, f) { listeners[n] = (listeners[n] || []).filter(function (x) { return x !== f; }); }, dispatchEvent: function () {}, location: { search: '' } };
global.document = { visibilityState: 'visible', addEventListener: function () {}, removeEventListener: function () {}, getElementById: function () { return null; } };
function fire(name, detail) { (listeners[name] || []).slice().forEach(function (f) { f({ detail: detail }); }); }
mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: Date.parse('2026-12-24T18:00:00Z') });

(async function () {
  DB = seed();
  var toasts = [];
  var ui = mount(React.createElement(Tab, { onOpenBill: function (b) { openedBill = b; }, userProfile: { id: 'u1', name: 'Owner' }, toast: { success: function (m) { toasts.push(m); }, error: function (m) { toasts.push('ERROR ' + m); } } }));
  async function later(seconds) { for (var s = 0; s < seconds; s += 5) { mock.timers.tick(5000); await ui.settle(12); } await ui.settle(); }
  function row(id) { return ui.all(function (n) { return n.type === 'tr' && ui.text(n).indexOf('order ' + id) >= 0; })[0]; }
  function box(id) { return ui.all(function (n) { return n.type === 'input' && n.props.id === id; })[0]; }
  function report() { return ui.all(function (n) { return n.type === 'div' && n.props.id === 'nt-order-report'; })[0]; }
  function waiting() { return Number((ui.text().match(/(\d+) Waiting for deposit — blocked/) || [])[1]); }
  var o9; function reads(a) { return asked.filter(function (x) { return x === a; }).length; }
  function bank(body) { return ask(BANK, body); }
  var MATCH = { action: 'match_invoice', txn: { id: 'b1', amount_abs: 1800, review_status: 'unreviewed', date: '2026-12-22' }, invoice: { id: 'i1', total_amount: 9000, accounting_customer_id: 'c1', invoice_number: 'T-1' }, amount: 1800 };

  await ui.settle();
  check('01: the screen opens: both orders wait for their deposit', !!row(9301) && !!row(9302) && waiting() === 2 && /Not received/.test(ui.text(row(9301))), ui.text().substring(0, 600));
  var calm = reads('report');
  await later(120);
  check('02: nothing changed anywhere → the list is not read again (the live warehouse is left alone)', reads('report') === calm && reads('pulse') >= 3, [reads('report'), reads('pulse')]);

  console.log('The five counts open exactly the orders counted. Sorting keeps each order intact.');
  var cards = ui.all(function (n) { return n.type === 'button' && n.props['aria-pressed'] !== undefined && /^\d+ /.test(ui.text(n)); });
  check('five summary buttons', cards.length === 5, cards.map(ui.text));
  cards.forEach(function (card) {
    ui.press(card);
    var total = parseInt(ui.text(card), 10);
    var listed = [9301, 9302].filter(row).length;
    check('count equals rows for ' + ui.text(card), listed === total, [listed, total]);
  });
  ui.press(ui.button('All open'));
  function releaseOrder() { return ui.all(function (n) { return n.type === 'tr' && /order 930[12]/.test(ui.text(n)); }).map(function (n) { return ui.text(n).match(/order (930[12])/)[1]; }).join(','); }
  ui.press(ui.button(/Release · order/));
  check('ascending releases', releaseOrder() === '9301,9302', releaseOrder());
  ui.press(ui.button(/Release · order/));
  check('descending releases', releaseOrder() === '9302,9301', releaseOrder());
  console.log('A payment matched on the Bank screen');
  ui.press(ui.button('Deposit'));
  ui.press(ui.button('Open report', row(9301))); await ui.settle();
  ui.press(ui.button('Keep open…', report()));
  ui.type(box('nt-om-reason'), 'half a sentence');
  ui.press(ui.button('✓ Corrected', row(9301)));
  ui.type(box('nt-om-arch-note-9301'), 'half a note');
  check('03: before: the opened order reads “Not received”', /Not received/.test(ui.text(report())));
  var m = await bank(MATCH);
  check('04: the match is saved', m.ok === true, m);
  await later(35);
  check('05: the open order report shows Received, without pressing Refresh', />?Received/.test(ui.text(report())) && !/Not received/.test(ui.text(report())) && /\$1800\.00 of \$1800\.00 matched to this order/.test(ui.text(report())), ui.text(report()).substring(0, 500));
  check('06: the count “Waiting for deposit” went from 2 to 1', waiting() === 1, waiting());
  check('07: the reason being typed in the open order is still there', box('nt-om-reason') && box('nt-om-reason').props.value === 'half a sentence');
  check('08: the row whose note is being typed stays under “Deposit”, with its note', !!row(9301) && /Received/.test(ui.text(row(9301))) && box('nt-om-arch-note-9301').props.value === 'half a note');
  ui.press(ui.button('Cancel', row(9301)));
  check('09: once the note is closed the row leaves the Deposit list, as its deposit is in', !row(9301) && !!row(9302));

  console.log('The match is undone');
  var u = await bank({ action: 'unmatch', bank_transaction_id: 'b1' });
  await later(100);
  check('10: the undo shows by itself: Not received, blocked, back in the Deposit list, 2 waiting', u.ok === true && /Not received/.test(ui.text(report())) && !!row(9301) && waiting() === 2, [u, waiting()]);
  check('11: the typed reason survived that too', box('nt-om-reason').props.value === 'half a sentence');

  console.log('The match is moved to another order, then “Unmatch anyway”');
  await bank(MATCH); await later(100);
  var ch = await bank({ action: 'update_match', bank_transaction_id: 'b1', new_invoice_id: 'i2', amount: 1800 });
  await later(100);
  check('12: a changed match shows by itself: 9301 waits again, 9302 is received', ch.ok === true && /Not received/.test(ui.text(report())) && !row(9302) && waiting() === 1, [ch, waiting()]);
  var fo = await bank({ action: 'force_unmatch_wave', bank_transaction_id: 'b1' });
  await later(100);
  check('13: “Unmatch anyway” shows by itself too', fo.ok === true && !!row(9302) && waiting() === 2, [fo, waiting()]);
  var log = DB.t.hub_audit_log.map(function (r) { return r.action; });
  check('14: each of the bank changes left a line in the history', log.filter(function (a) { return a === 'match_reversed'; }).length === 2 && log.filter(function (a) { return a === 'deposit_matched_to_invoice'; }).length === 3, log);
  var moved = DB.t.hub_audit_log.filter(function (r) { return r.details && r.details.payment_record === 'changed'; })[0];
  var said = moved && JSON.stringify(require(path.join(root, 'src/lib/audit-words.js')).describeAudit(moved, {}));
  check('14b: the changed match reads as a change, with the amount and the invoice', /Changed an earlier match/.test(said) && /1,800/.test(said) && /T-2/.test(said), said);

  console.log('A deposit matched on the Orders screen by a colleague');
  var li = await ask(ORDERS, { action: 'link_deposit', order_id: 9301, bank_transaction_id: 'b1', amount: 1800 });
  await later(100);
  check('15: it shows by itself', li.ok === true && /\$1800\.00 of \$1800\.00 matched/.test(ui.text(report())) && waiting() === 1, li);
  await ask(ORDERS, { action: 'unlink_deposit', id: li.id, reason: 'wrong order' });
  await later(100);
  check('16: and its undo', /Not received/.test(ui.text(report())) && waiting() === 2, waiting());

  console.log('Answers that come too late, or for something else');
  hold = { action: 'order' }; var late = hold;
  await bank(MATCH); await later(100);
  check('17: (the background answer for the open order is on its way)', typeof late.go === 'function');
  ui.press(ui.button('All open'));
  ui.press(ui.button('Open report', row(9302))); await ui.settle();
  late.go(); await ui.settle();
  check('18: it arrives after another order was opened → the newly opened order stays', /1002-9302/.test(ui.text(report())) && !/1002-9301/.test(ui.text(report())), ui.text(report()).substring(0, 200));

  hold = { action: 'report' }; late = hold;
  await bank({ action: 'unmatch', bank_transaction_id: 'b1' }); await later(100);
  ui.press(ui.button('Non issue', row(9302))); ui.press(ui.button('Archive', row(9302))); await ui.settle();
  check('19: (an order is archived while a background list is on its way)', typeof late.go === 'function' && !row(9302), toasts);
  late.go(); await ui.settle();
  check('20: the old list does not bring the archived order back', !row(9302));
  await later(100);
  check('21: the list is read again after it, so the undo is not lost', !!row(9301) && /Not received/.test(ui.text(row(9301))) && !row(9302));

  ui.press(ui.button('Open report', row(9301))); await ui.settle();
  FEED.source = 'nextrade-staging'; process.env.NEXTRADE_FEED_URL = 'https://fix.nextrade-staging.com/api/hub-feed/shipping';
  await bank(MATCH); await later(100);
  check('22: the Hub was switched to the other warehouse copy → the screen is not swapped under the person, it says so', /another warehouse copy/.test(ui.text()) && /LIVE WAREHOUSE/.test(ui.text()) && /Not received/.test(ui.text(report())), ui.text().substring(0, 500));
  FEED.source = SOURCE; process.env.NEXTRADE_FEED_URL = 'https://nextradeindustries.com/api/hub-feed/shipping';

  offline = true; var tries = reads('report'); await bank({ action: 'unmatch', bank_transaction_id: 'b1' }); await later(300); offline = false;
  check('23: a background read that fails says so, and what is on the screen stays', /The last refresh failed/.test(ui.text()) && !!row(9301), ui.text().substring(0, 400));

  check('23b: and it is not tried over and over for the same change', reads('report') === tries + 1, reads('report') - tries);

  console.log('Behind another screen');
  ui.box.getClientRects = function () { return []; };
  var hidden = reads('report');
  await bank(MATCH); await later(120);
  check('24: while Orders is hidden behind another screen it does not read the warehouse', reads('report') === hidden);
  ui.box.getClientRects = function () { return [1]; }; // the menu or the tab strip shows it again: no "returned" message is sent
  await later(5);
  check('25: back by the menu or the tab strip → the change made meanwhile is read, once: Received, and the failed-refresh line is gone', reads('report') === hidden + 1 && /Received/.test(ui.text(row(9301))) && />?Received/.test(ui.text(report())) && !/Not received/.test(ui.text(report())) && !/The last refresh failed/.test(ui.text()), [reads('report') - hidden, ui.text(row(9301))]);
  ui.box.getClientRects = function () { return []; }; await bank({ action: 'unmatch', bank_transaction_id: 'b1' }); mock.timers.tick(10000);
  ui.box.getClientRects = function () { return [1]; };
  var pulses = reads('pulse'); fire('nt-acct-returned', { sub: 'orders' }); await ui.settle();
  check('26: Back within the same minute → it asks at once whether something changed, but the warehouse is not read again yet', reads('pulse') === pulses + 1 && reads('report') === hidden + 1, [reads('pulse') - pulses, reads('report') - hidden]);
  await later(60);
  check('26b: and reads it once when the minute is over', reads('report') === hidden + 2 && /Not received/.test(ui.text(row(9301))) && /Not received/.test(ui.text(report())), reads('report') - hidden);
  await bank(MATCH); await later(70);

  console.log('Refresh and leaving');
  await later(100);
  ui.press(ui.button('Match a deposit to this order…', report())); await ui.settle();
  ui.type(box('nt-om-dq'), 'Exam');
  DB.t.accounting_invoice_payments.forEach(function (p) { p.voided = true; });
  ui.press(ui.button('↻ Refresh')); await ui.settle();
  check('27: ↻ Refresh reads the open order too, and the search being typed stays', /Not received/.test(ui.text(report())) && box('nt-om-dq').props.value === 'Exam');
  await bank({ action: 'force_unmatch_wave', bank_transaction_id: 'b1' }); await later(10);
  var own = reads('report'); ui.press(ui.button('↻ Refresh')); await later(100);
  check('28: ↻ Refresh just after a change reads the list once, not twice', reads('report') === own + 1, [own, reads('report')]);

  console.log('The open order never stays on an older answer than the list');
  function both(words) { return [row(9301), report()].every(function (n) { var t = ui.text(n); return (words === 'Received') === !/Not received/.test(t) && t.indexOf(words) >= 0; }); }
  await later(100);
  hold = { action: 'order' }; late = hold;
  await bank(MATCH); await later(35);
  var held = typeof late.go === 'function';
  await bank({ action: 'unmatch', bank_transaction_id: 'b1' }); mock.timers.tick(5000);
  ui.press(ui.button('↻ Refresh')); await ui.settle();
  late.go(); await ui.settle();
  check('30: a slow older answer for the open order does not replace a newer one', held && both('Not received'), [held, ui.text(report()).substring(0, 300)]);

  await later(100);
  check('31: (order 9302 is in the archive)', !row(9302));
  await bank(MATCH); mock.timers.tick(8000);
  ui.press(ui.button(/Archived ·/)); ui.press(ui.button('↩ Put back')); ui.press(ui.button('Put back')); await ui.settle();
  ui.press(ui.button('All open')); await later(65);
  check('31b: “Put back” reads the list again → the open order follows', !!row(9302) && both('Received'), [ui.text(row(9301)), ui.text(report()).substring(0, 300)]);

  DB.t.accounting_invoices.push({ id: 'i3-long-enough', invoice_number: 'T-3', wave_business_id: 'US', currency: 'USD', release_number: '', po_so_number: '1002-9302', accounting_customer_id: 'c1', total_amount: 10, wave_imported_paid: 0, record_status: 'active', approval_status: 'approved', invoice_date: '2026-12-18' });
  ui.press(ui.button('↻ Refresh')); await ui.settle(); await later(65);
  await bank({ action: 'unmatch', bank_transaction_id: 'b1' }); mock.timers.tick(8000);
  ui.press(ui.button('copy to Release #', row(9302))); await ui.settle(); await later(65);
  check('32: “copy to Release #” reads the list again → the open order follows', both('Not received'), [ui.text(row(9301)), ui.text(report()).substring(0, 300)]);

  ui.press(ui.button('↻ Refresh')); await ui.settle(); await later(65);
  held = both('Not received');
  await bank(MATCH); mock.timers.tick(8000);
  hold = { action: 'order' }; late = hold;
  ui.press(ui.button('↻ Refresh')); await ui.settle();
  ui.press(ui.button('Non issue', row(9302))); ui.press(ui.button('Archive', row(9302))); await ui.settle();
  late.go(); await ui.settle(); await later(65);
  check('33: another order is archived while the answer for the open order is on its way → it is asked again, not dropped', held && both('Received'), [ui.text(row(9301)), ui.text(report()).substring(0, 300)]);

  await later(65);
  FEED.orders[0].country = 'Kenya'; mock.timers.tick(8000); // a change made in the warehouse itself: only ↻ Refresh knows of it
  hold = { action: 'order' }; late = hold;
  ui.press(ui.button('↻ Refresh')); await ui.settle();
  ui.press(ui.button(/Archived ·/)); ui.press(ui.button('↩ Put back')); ui.press(ui.button('Put back')); await ui.settle();
  late.go(); await ui.settle(); ui.press(ui.button('All open'));
  check('33b: the same after a change made in the warehouse', /Kenya/.test(ui.text(row(9301))) && /Kenya/.test(ui.text(report())), ui.text(report()).substring(0, 300));

  ui.press(ui.button('Non issue', row(9302))); ui.press(ui.button('Archive', row(9302))); await ui.settle(); await later(65);
  FEED.orders[0].country = 'Togo'; o9 = reads('order');
  ui.press(ui.button(/Archived ·/)); ui.press(ui.button('↩ Put back')); ui.press(ui.button('Put back')); await ui.settle();
  ui.press(ui.button('All open'));
  check('33c: “Put back” on another order reads the open order too, at once and only once', /Togo/.test(ui.text(row(9301))) && /Togo/.test(ui.text(report())) && reads('order') === o9 + 1, [reads('order') - o9, ui.text(report()).substring(0, 300)]);

  await later(65);
  hold = { action: 'order' }; late = hold;
  ui.press(ui.button('Open report', row(9301))); await ui.settle();
  await bank({ action: 'unmatch', bank_transaction_id: 'b1' }); await later(65);
  late.go(); await ui.settle(); await later(65);
  check('34: an order opened just before a change, its answer comes after the list was read again → it is read again', both('Not received'), ui.text(report()).substring(0, 300));

  console.log('How often the live warehouse and the database are read');
  await later(65);
  var l0 = reads('report'), o0 = reads('order'), i;
  for (i = 0; i < 90; i++) { DB.t.hub_audit_log.push({ id: 'c' + i, at: new Date().toISOString(), action: i % 2 ? 'bank_classify' : 'category_change' }); await later(40); }
  check('35: an hour of category work on the bank lines → not one read here', reads('report') === l0 && reads('order') === o0, [reads('report') - l0, reads('order') - o0]);
  for (i = 0; i < 6; i++) { await bank(i % 2 ? { action: 'unmatch', bank_transaction_id: 'b1' } : MATCH); await later(20); }
  await later(65);
  check('36: six matches and undos in two minutes → at most one read a minute, and the last state is shown', reads('report') - l0 <= 4 && reads('report') > l0 && both('Not received'), reads('report') - l0);
  l0 = reads('report'); o0 = reads('order');
  ui.press(ui.button('Match a deposit to this order…', report())); await ui.settle();
  ui.all(function (n) { return n.type === 'input' && n.props.type === 'radio'; })[0].props.onChange(); await ui.settle();
  ui.press(ui.button('Match it')); await ui.settle(); await later(125);
  check('37: a deposit matched here by the person: the list and the order are read once each, not twice', both('Received') && reads('report') === l0 + 1 && reads('order') === o0 + 1, [reads('report') - l0, reads('order') - o0]);

  console.log('Cash, archived invoices and the marks set on Orders itself');
  DB.t.order_deposit_links = []; // what the two database functions of Cash on Hand write: the payment, and one line in the history
  DB.t.accounting_invoice_payments = [{ id: 'cash1', accounting_invoice_id: 'i1', amount: 1800, bank_transaction_id: 'cashline', voided: false }];
  DB.t.hub_audit_log.push({ id: 'cash1', at: new Date().toISOString(), action: 'cash_receive_invoice' }); await later(65);
  held = both('Received'); DB.t.accounting_invoice_payments[0].voided = true;
  DB.t.hub_audit_log.push({ id: 'cash2', at: new Date().toISOString(), action: 'cash_undo' }); await later(65);
  check('43: a cash payment is undone in Cash on Hand → the list and the open order stop saying Received', held && both('Not received'), [held, ui.text(row(9301)), ui.text(report()).substring(0, 300)]);
  // Run the real lifecycle endpoint, replacing only the stored procedure with an in-memory row update.
  var life = require(path.join(root, 'src/app/api/accounting/invoice-lifecycle/route.js'));
  var inv = DB.t.accounting_invoices[0], priorId = inv.id, oldRpc = DB.rpc;
  inv.id = '00000000-0000-4000-8000-000000009301';
  DB.rpc = async function (name, args) {
    var p = args.p;
    if (name !== 'hub_invoice_lifecycle' || p.id !== inv.id || !['archive', 'restore'].includes(p.action)) throw Error('unexpected lifecycle call');
    var from = inv.record_status;
    inv.record_status = p.action === 'archive' ? 'archived' : 'active';
    return { data: { ok: true, name: inv.invoice_number, from: from } };
  };
  var archivedInvoice = await ask(life, { action: 'archive', id: inv.id });
  await later(125);
  var archivedRow = ui.text(row(9301)), archivedReport = ui.text(report());
  l0 = reads('report'); o0 = reads('order');
  var restoredInvoice = await ask(life, { action: 'restore', id: inv.id });
  await later(125);
  check('Restoring an invoice brings it back on both open views without a manual reload',
    archivedInvoice.ok && restoredInvoice.ok && inv.record_status === 'active' && reads('report') === l0 + 1 && reads('order') === o0 + 1 &&
    ui.text(row(9301)) !== archivedRow && ui.text(report()) !== archivedReport && /Open invoice T-1/.test(ui.text(report())),
    [archivedInvoice, restoredInvoice, archivedRow, ui.text(row(9301))]);
  DB.rpc = oldRpc; inv.id = priorId;
  var source = function (f) { return require('fs').readFileSync(path.join(root, f), 'utf8'); };
  var cashSql = source('sql/v55-83-YF-cash-on-hand.sql'), lifecycle = source('src/app/api/accounting/invoice-lifecycle/route.js'), monitor = source('src/app/api/accounting/order-monitor/route.js');
  var written = {
    cash_receive_invoice: cashSql.indexOf("'cash_' || p_action") > 0 && cashSql.indexOf("hub_cash_finish(p, 'receive_invoice'") > 0,
    cash_pay_bill: cashSql.indexOf("'cash_' || p_action") > 0 && cashSql.indexOf("hub_cash_finish(p, 'pay_bill'") > 0, cash_undo: cashSql.indexOf("'cash_undo', 'cash_entry'") > 0 };
  ['archive', 'cancel', 'restore'].forEach(function (a) { written['invoice_' + a] = lifecycle.indexOf("audit(db, userId, kind + '_' + action") > 0 && new RegExp('ACTIONS = \\{[^}]*\\b' + a + ': 1').test(lifecycle); });
  ['order_override_set', 'order_override_ended', 'order_report_archived', 'order_report_unarchived', 'order_invoice_review_set', 'order_closed_manually'].forEach(function (a) { written[a] = monitor.indexOf("audit(db, userId, '" + a + "'") > 0; });
  var deaf = [];
  for (var name of Object.keys(written)) {
    l0 = reads('report'); o0 = reads('order');
    DB.t.hub_audit_log.push({ id: 'n-' + name, at: new Date().toISOString(), action: name }); await later(125);
    if (reads('report') !== l0 + 1 || reads('order') !== o0 + 1) { deaf.push(name); }
  }
  check('44: each of the twelve changes makes the list and the open order read again, once', deaf.length === 0, deaf);
  check('44b: and each name is the one the code really writes', Object.keys(written).length === 12 && Object.keys(written).every(function (a) { return written[a]; }), written);

  l0 = reads('report'); o0 = reads('order');
  DB.t.hub_audit_log.push({ id: 'n-bill', at: new Date().toISOString(), action: 'bill_updated' }); await later(125);
  check('44c: a truck or freight bill typed, changed, validated or voided on the Bills screen makes both read again, once', reads('report') === l0 + 1 && reads('order') === o0 + 1, [reads('report') - l0, reads('order') - o0]);

  console.log('A colleague pays a truck or freight bill in cash, or closes an order, while this person has Orders open');
  function hide(on) { ui.box.getClientRects = function () { return on ? [] : [1]; }; }
  function paidInCash(bill) { // what the database function hub_cash_pay_bill writes: the payment, and one line in the history
    DB.t.vendor_bill_payments.push({ id: 'p-' + bill, bill_id: bill, amount: 500, method: 'cash', voided: false });
    DB.t.hub_audit_log.push({ id: 'h-' + bill, at: new Date().toISOString(), action: 'cash_pay_bill' });
  }
  function closing() { return (ui.text(report()).match(/(Not ready to close:|Ready — closes) .*?(?=Bills on this release)/) || [''])[0]; }
  function closeOrder(id) { return ask(ORDERS, { action: 'close_order', order_id: id, reason: 'all done here', request_id: 'colleague-' + id }); }
  // order 9301 is shipped and paid, every step is done: only its two bills are still open
  var asked9301 = FEED.requirements; FEED.orders[0].status = 'end_stage'; FEED.orders[0].shipped_date = '2026-12-10';
  FEED.requirements = asked9301.concat([{ id: 1, order_id: 9301, order_status: 'shipped', item_shipped_scanned_out: 'yes', shipped_date: '2026-12-10' },
    { id: 2, order_id: 9301, order_status: 'post_loading_documentation', pre_shipping_docs: 'yes', final_doc_submitted_to_ff: 'yes', ktc_report_sent: 'yes', customer_email_all_paper_work: 'yes' },
    { id: 3, order_id: 9301, order_status: 'end_stage', final_bl_draft_to_customer: 'yes', release_requested: 'yes', final_document_to_customer: 'yes', final_payment: 'paid' }]);
  DB.t.accounting_invoice_payments = [{ id: 'full', accounting_invoice_id: 'i1', amount: 9000, bank_transaction_id: 'cashline', voided: false }];
  DB.t.vendor_bill_payments = [];
  DB.t.vendor_bills = [['trucking', 'B-TRUCK'], ['shipping', 'B-SHIP']].map(function (b) { return { id: b[1], bill_number: b[1], vendor_name: 'Example', release_number: '1002-9301', bill_type: b[0], shipment_direction: 'outbound', record_status: 'active', total_amount: 500 }; });
  ui.press(ui.button('↻ Refresh')); await ui.settle(); await later(65);
  ui.press(ui.button(/Forwarder .*B-SHIP/, report()));
  check('Bill links use the exact record ID', openedBill && openedBill.id === 'B-SHIP', openedBill);
  denyBills = true;
  var limited = await ask(ORDERS, { action: 'order', order_id: 9301 });
  denyBills = false;
  check('An Orders-only account cannot read the bill list', limited.ok && limited.report.bills === null, limited.error);
  var before = closing(); l0 = reads('report'); o0 = reads('order');
  paidInCash('B-TRUCK'); await later(65);
  check('46: a trucker bill is paid in cash → the open order and its closing checklist show it, read once', /trucker bill B-TRUCK not paid/.test(before) && /forwarder \(freight\) bill B-SHIP not paid/.test(closing()) && !/B-TRUCK/.test(closing()) && reads('report') === l0 + 1 && reads('order') === o0 + 1, [before, closing()]);
  hide(true); l0 = reads('report'); paidInCash('B-SHIP'); await later(120);
  var quiet = reads('report') === l0; hide(false); await later(5);
  check('46b: a freight bill is paid in cash while Orders is hidden → not read then, and right when the person comes back', quiet && /^Ready — closes/.test(closing()), [quiet, closing()]);

  process.env.NEXTRADE_CLOSE_TOKEN = 'close-token'; process.env.NEXTRADE_CLOSE_ALLOW_LIVE = 'yes'; await later(65);
  DB.t.order_monitor_settings = [{ key: 'auto_close_enabled', value: true }];
  function autoEvents() { return DB.t.hub_audit_log.filter(function (a) { return a.action === 'order_closed_automatically'; }); }
  refuseClose = true; l0 = reads('report');
  var refused = await ask(ORDERS, { action: 'run_now', job: 'nightly' });
  await later(125);
  check('Overnight failure keeps the order visible and sends no close notification',
    refused.ok && refused.summary.close_failures.length === 1 && autoEvents().length === 0 && !!row(9301) && reads('report') === l0, refused);
  refuseClose = false;
  var overnight = await ask(ORDERS, { action: 'run_now', job: 'nightly' });
  await later(125);
  check('A successful overnight closure removes only the closed order and refreshes its detail',
    overnight.ok && overnight.summary.closed.length === 1 && autoEvents().length === 1 && !row(9301) && !!row(9302) && /Stage Closed/.test(ui.text(report())), overnight);
  DB.t.order_monitor_settings = []; DB.t.order_closures = [];
  FEED.orders[0].status = 'end_stage';
  ui.press(ui.button('↻ Refresh')); await ui.settle(); await later(65);
  held = !!row(9302) && !!row(9301);
  var shut = await closeOrder(9302); await later(65);
  check('47: an order closed by hand leaves the other person’s open list, the other order stays', held && shut.ok === true && !row(9302) && !!row(9301), [held, shut, !!row(9302)]);
  hide(true); l0 = reads('report'); shut = await closeOrder(9301); await later(120);
  quiet = reads('report') === l0 && !!row(9301); hide(false); await later(5);
  check('47b: closed while Orders is hidden → gone from the list when the person comes back, and the open order says Closed', quiet && shut.ok === true && !row(9301) && /Stage Closed/.test(ui.text(report())) && /Closed \(manual\)/.test(ui.text(report())), [quiet, shut, !!row(9301), ui.text(report()).slice(-900)]);
  DB.t.accounting_invoice_payments = []; delete FEED.orders[0].shipped_date; FEED.requirements = asked9301; FEED.orders.forEach(function (o) { o.status = 'shipping_in_process'; }); delete process.env.NEXTRADE_CLOSE_ALLOW_LIVE;

  ui.close(); var end = asked.length;
  await bank({ action: 'unmatch', bank_transaction_id: 'b1' }); mock.timers.tick(300000); await new Promise(function (r) { setImmediate(r); });
  check('38: after leaving the screen nothing is asked any more', asked.length === end && (listeners['nt-acct-returned'] || []).length === 0, [asked.length - end, listeners]);

  console.log('A change made while the very first list is on its way');
  DB.t.order_deposit_links = [];
  hold = { action: 'report' }; late = hold;
  ui = mount(React.createElement(Tab, { userProfile: { id: 'u1', name: 'Owner' }, toast: { success: function () {}, error: function () {} } })); await ui.settle();
  mock.timers.tick(1000); await bank(MATCH); late.go(); await ui.settle(); await later(35);
  check('39: it shows by itself', !!row(9301) && !/Not received/.test(ui.text(row(9301))), row(9301) && ui.text(row(9301)));

  console.log('“Unmatch anyway” that could not be saved, or only partly');
  var lines = DB.t.hub_audit_log.length, FORCE = { action: 'force_unmatch_wave', bank_transaction_id: 'b1' };
  function alive() { return DB.t.accounting_invoice_payments.filter(function (p) { return p.voided !== true; }).length; }
  function last() { return DB.t.hub_audit_log[DB.t.hub_audit_log.length - 1]; }
  function rowSays(words) { return ui.text(row(9301)).indexOf(words) >= 0; }
  DB.fail = { accounting_invoice_payments: { update: 'disk full' } };
  var bad = await bank(FORCE); await later(65);
  check('40: the payment could not be reversed → it says so, nothing changed, and no line in the history', bad.ok === false && /disk full/.test(bad.error) && alive() === 1 && DB.t.hub_audit_log.length === lines && DB.t.payment_matches.some(function (p) { return p.voided !== true; }) && !rowSays('Not received'), [bad, alive(), DB.t.hub_audit_log.length - lines]);
  DB.fail = { bank_transactions: { update: 'disk full' } };
  bad = await bank(FORCE); await later(65);
  check('41: the bank line could not be set back → the answer names it, there is a line in the history, and Orders stops saying Received', bad.ok === true && /the bank line could not be saved: disk full/.test(bad.warning) && !/match record/.test(bad.warning) && DB.t.hub_audit_log.length === lines + 1 && last().action === 'match_reversed' && rowSays('Not received'), [bad, DB.t.hub_audit_log.length - lines, ui.text(row(9301))]);
  DB.fail = {}; await bank({ action: 'unmatch', bank_transaction_id: 'b1' }); await bank(MATCH); await later(65);
  held = !rowSays('Not received'); lines = DB.t.hub_audit_log.length; DB.fail = { payment_matches: { update: 'disk full' } };
  bad = await bank(FORCE); await later(65);
  check('41b: the match record could not be set back → the same, with its own name', held && bad.ok === true && /the match record could not be saved: disk full/.test(bad.warning) && !/bank line/.test(bad.warning) && DB.t.hub_audit_log.length === lines + 1 && rowSays('Not received'), [held, bad, DB.t.hub_audit_log.length - lines]);
  DB.fail = { payment_matches: { update: 'disk full' }, bank_transactions: { update: 'disk full' } };
  bad = await bank(FORCE);
  check('41c: both → both are named', /the match record and the bank line could not be saved/.test(bad.warning) && JSON.stringify(last().details.not_saved) === '["the match record","the bank line"]', [bad, last()]);
  DB.fail = {}; lines = DB.t.hub_audit_log.length;
  bad = await bank(FORCE);
  check('42: once it goes through, there is one line and no warning', bad.ok === true && !bad.warning && DB.t.hub_audit_log.length === lines + 1 && !last().details.not_saved, [bad, last()]);
  // 25 Dec 2026 — every refused write is named, and a second press finishes the job without reversing anything twice
  await bank(MATCH); await later(10);
  DB.t.customer_credits = [{ id: "k1", source_transaction_id: "b1", amount: 5, status: "open" }]; DB.t.bank_transaction_splits = [{ id: "s1", bank_transaction_id: "b1", split_amount: 5 }]; DB.t.unapplied_deposits = [{ id: "d1", bank_transaction_id: "b1", amount: 5, status: "open" }];
  DB.fail = { customer_credits: { update: "no credit" }, bank_transaction_splits: { "delete": "no split" }, unapplied_deposits: { update: "no parked" }, accounting_invoices: { update: "no invoice" } };
  bad = await bank(FORCE); var left = (last().details.not_saved || []).join("|");
  check("42b: a refused credit, split, parked deposit and invoice are each named, never a plain success", bad.ok === true && /the open customer credit/.test(left) && /the split/.test(left) && /the parked deposit/.test(left) && /the paid amount of invoice/.test(left) && /could not be saved/.test(bad.warning) && alive() === 0, [bad, left]);
  var stale = DB.t.accounting_invoices.filter(function (i) { return Number(i.amount_paid) > 0; }).length;
  DB.fail = {}; bad = await bank(FORCE);
  check("42c: the second press sets the invoice, the credit, the split and the parked deposit right; nothing is reversed twice", stale >= 1 && bad.ok === true && !bad.warning && bad.unmatched_invoices === 0 && bad.wave_reversal_needed.length === 0 && alive() === 0 && DB.t.accounting_invoices.every(function (i) { return !(Number(i.amount_paid) > 0); }) && DB.t.customer_credits[0].status === "void" && DB.t.bank_transaction_splits.length === 0 && DB.t.unapplied_deposits[0].status === "void", [stale, bad, DB.t.accounting_invoices, DB.t.customer_credits, DB.t.bank_transaction_splits]);
  ui.close();

  // the two buttons that ask for it: the REAL functions of the two screens, with a stand-in for the answer
  async function press(file, name, end, warning) {
    var text = source(file).replace(/\r\n/g, '\n'), a = text.indexOf('  function ' + name + '('), said = [];
    var toast = { success: function (m) { said.push('OK ' + m); }, error: function (m) { said.push('ERROR ' + m); } }, none = function () {};
    var scope = { toast: toast, window: { confirm: function () { return true; }, alert: none }, console: { error: none }, setBusy: none, setMErr: none, setMPanel: none, load: none, onReload: none, setSel: none, supabase: {}, userProfile: {}, mayMatch: true,
      isLocked: function () { return false; }, matchesByTxn: { b1: [{}] }, paysByTxn: {}, splitCountByTxn: {}, getActiveWaveBusiness: function () { return 'US'; }, bankSessionHeaders: function () { return Promise.resolve({}); },
      bankWrite: function (act) { return act === 'unmatch' ? Promise.reject(new Error('This payment was already pushed to Wave.')) : Promise.resolve({ ok: true, warning: warning, wave_reversal_needed: [] }); },
      fetch: function () { return Promise.resolve({ json: function () { return Promise.resolve({ ok: true, warning: warning }); } }); } };
    Function(Object.keys(scope).join(','), text.slice(a, text.indexOf(end, a)) + '\nreturn ' + name + ';').apply(null, Object.keys(scope).map(function (k) { return scope[k]; }))({ id: 'b1' }, true);
    for (var k = 0; k < 12; k++) { await Promise.resolve(); }
    return said;
  }
  for (var btn of [['Bank Review', 'src/components/BankReviewTab.jsx', 'unmatch', '\n  // v55.83-KD'], ['All Transactions', 'src/components/AllTransactionsTab.jsx', 'doUnmatch', '\n  // v55.83-QY']]) {
    var w = await press(btn[1], btn[2], btn[3], 'The bank line could not be saved.'), fine = await press(btn[1], btn[2], btn[3], null);
    check('45: ' + btn[0] + ' shows the warning instead of “Unmatched”, and “Unmatched” when all is well', w.length === 1 && /^ERROR The bank line could not be saved/.test(w[0]) && fine.length === 1 && /^OK Unmatched/.test(fine[0]), [w, fine]);
  }

  console.log('\n' + pass + ' passed, ' + failN + ' failed'); process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });

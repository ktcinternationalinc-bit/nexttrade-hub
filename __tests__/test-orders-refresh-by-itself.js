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
var DB = null;
function stub(rel, exportsObj) { var p = require.resolve(path.join(root, rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exportsObj }; }
function BVE(msg, status) { var e = new Error(msg); e.status = status; return e; }
stub('src/lib/verified-caller.js', { verifiedCaller: function () { return Promise.resolve({ userId: 'u1' }); } });
stub('src/lib/bank-visibility.js', { BankVisibilityError: BVE, bankSuperAdminIds: function () { return ['auth1']; }, authorizeBankIdentity: function () { return Promise.resolve({ db: DB, profileId: 'u1', authUserId: 'auth1' }); },
  bankVisibilityErrorResponse: function (e) { return new Response(JSON.stringify({ ok: false, error: String(e && e.message) }), { status: (e && e.status) || 500 }); }, readBankJson: function (req) { return req.json(); } });
stub('src/lib/server-permissions.js', { assertPermission: function () { return Promise.resolve({ ok: true, ctx: { isSuperAdmin: true } }); }, loadUserPermissions: function () { return Promise.resolve({ isSuperAdmin: true, mp: {} }); }, userHasPermission: function () { return true; }, SENSITIVE_PERMS: {} });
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
function seed() {
  var db = new FakeDb({}); var orig = db.from;
  db.from = function (t) {
    var x = orig(t); x.single = x.maybeSingle = function () { x._one = true; x.one = true; return x; };
    var ex = x.exec; x.exec = function () { var out = ex.call(x); if (x._one && out && Array.isArray(out.data)) { out.data = out.data[0] || null; } return out; };
    var own = { hub_audit_log: { at: new Date().toISOString() }, order_deposit_links: { voided: false } }[t]; // what the database fills in itself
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
  var ui = mount(React.createElement(Tab, { userProfile: { id: 'u1', name: 'Owner' }, toast: { success: function (m) { toasts.push(m); }, error: function (m) { toasts.push('ERROR ' + m); } } }));
  async function later(seconds) { for (var s = 0; s < seconds; s += 5) { mock.timers.tick(5000); await ui.settle(12); } await ui.settle(); }
  function row(id) { return ui.all(function (n) { return n.type === 'tr' && ui.text(n).indexOf('order ' + id) >= 0; })[0]; }
  function box(id) { return ui.all(function (n) { return n.type === 'input' && n.props.id === id; })[0]; }
  function report() { return ui.all(function (n) { return n.type === 'div' && n.props.id === 'nt-order-report'; })[0]; }
  function waiting() { return Number((ui.text().match(/(\d+) Waiting for deposit — blocked/) || [])[1]); }
  function reads(a) { return asked.filter(function (x) { return x === a; }).length; }
  function bank(body) { return ask(BANK, body); }
  var MATCH = { action: 'match_invoice', txn: { id: 'b1', amount_abs: 1800, review_status: 'unreviewed', date: '2026-12-22' }, invoice: { id: 'i1', total_amount: 9000, accounting_customer_id: 'c1', invoice_number: 'T-1' }, amount: 1800 };

  await ui.settle();
  check('01: the screen opens: both orders wait for their deposit', !!row(9301) && !!row(9302) && waiting() === 2 && /Not received/.test(ui.text(row(9301))), ui.text().substring(0, 600));
  var calm = reads('report');
  await later(120);
  check('02: nothing changed anywhere → the list is not read again (the live warehouse is left alone)', reads('report') === calm && reads('pulse') >= 3, [reads('report'), reads('pulse')]);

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

  offline = true; await bank({ action: 'unmatch', bank_transaction_id: 'b1' }); await later(100); offline = false;
  check('23: a background read that fails says so, and what is on the screen stays', /The last refresh failed/.test(ui.text()) && !!row(9301), ui.text().substring(0, 400));

  console.log('Behind another screen');
  ui.box.getClientRects = function () { return []; };
  var hidden = reads('report');
  await bank(MATCH); await later(120);
  check('24: while Orders is hidden behind another screen it does not read the warehouse', reads('report') === hidden);
  ui.box.getClientRects = function () { return [1]; };
  fire('nt-acct-returned', { sub: 'bank' }); await ui.settle();
  check('25: a return to another screen is not its business', reads('report') === hidden);
  fire('nt-acct-returned', { sub: 'orders' }); await ui.settle();
  check('26: coming back reads it at once: Received, and the failed-refresh line is gone', reads('report') === hidden + 1 && /Received/.test(ui.text(row(9301))) && !/The last refresh failed/.test(ui.text()), ui.text(row(9301)));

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
  ui.close(); var end = asked.length;
  await bank({ action: 'unmatch', bank_transaction_id: 'b1' }); mock.timers.tick(300000); await new Promise(function (r) { setImmediate(r); });
  check('29: after leaving the screen nothing is asked any more', asked.length === end && (listeners['nt-acct-returned'] || []).length === 0, [asked.length - end, listeners]);

  console.log('\n' + pass + ' passed, ' + failN + ' failed'); process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });

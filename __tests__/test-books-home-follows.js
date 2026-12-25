// Books Home follows by itself: a bill, an invoice or a payment changed on another screen (or by a colleague) changes Projected balance
// on an open Books Home without a reload. The REAL BooksHomeTab is worked here (helpers/mini-react.js), with the REAL signal
// (lib/category-hub-server.js orderPulse over an in-memory history). The forecast answers are stand-ins. No network, invented numbers.
// Run: node __tests__/test-books-home-follows.js
var path = require('path');
var { mock } = require('node:test');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = {}; };
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 500))); }
function stub(rel, exportsObj) { var p = require.resolve(path.join(root, rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exportsObj }; }
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://test'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';

function query() { var q = new Proxy(function () {}, { get: function (t, k) { if (k === 'then') { var a = Promise.resolve({ data: [], error: null, count: 0 }); return a.then.bind(a); } if (k === 'catch') { return function () { return q; }; } return function () { return q; }; } }); return q; }
stub('src/lib/supabase.js', { supabase: { from: query, auth: { getSession: function () { return Promise.resolve({ data: { session: { access_token: 't' } } }); } } } });
var listeners = {};
global.window = { addEventListener: function (n, f) { (listeners[n] = listeners[n] || []).push(f); }, removeEventListener: function (n, f) { listeners[n] = (listeners[n] || []).filter(function (x) { return x !== f; }); }, dispatchEvent: function () {}, location: { search: '' } };
global.document = { visibilityState: 'visible', addEventListener: function () {}, removeEventListener: function () {}, getElementById: function () { return null; } };
var FakeDb = require('./fake-supabase.js').FakeDb;
var orderPulse = require(path.join(root, 'src/lib/category-hub-server.js')).orderPulse;
var DB = new FakeDb({}); DB.t.hub_audit_log = [{ id: 'a0', at: '2026-12-24T10:00:00.000Z', action: 'bill_updated' }];

var bank = 1000, reads = 0, broken = false, held = null, refused = false, n = 0;
function answer(o) { return { ok: true, status: 200, json: function () { return Promise.resolve(o); }, headers: { get: function () { return null; } } }; }
function forecast() { return { ok: true, rows: [], buckets: { 'D0-30': { in_total: 0, out_total: 0, net: 0, running: 0, in_count: 0, out_count: 0 } }, bucket_order: ['D0-30'], today: '2026-12-24',
  bank_balance: { total: bank, bank: bank, cards: 0, accounts: [], no_balance: [], as_of: '2026-12-24', oldest: '2026-12-24', oldest_days: 0 } }; }
global.fetch = function (url, init) {
  var body = {}; try { body = JSON.parse((init && init.body) || '{}'); } catch (e) { body = {}; }
  if (String(url).indexOf('/api/accounting/categories') >= 0) { return orderPulse(DB).then(function (p) { return answer({ ok: true, at: p.at }); }); }
  if (body.action !== 'forecast') { return Promise.resolve(answer({ ok: false })); }
  reads++;
  if (broken) { return Promise.reject(new Error('network')); }
  if (refused) { return Promise.resolve(Object.assign(answer({ ok: false, error: 'no' }), { ok: false, status: refused })); }
  var a = answer(forecast());
  if (held) { var h = held; held = null; return new Promise(function (go) { h.go = function () { go(a); }; }); }
  return Promise.resolve(a);
};
mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: Date.parse('2026-12-24T18:00:00Z') });
var React = require('react');
var Home = require(path.join(root, 'src/components/BooksHomeTab.jsx')).default;
var mount = require('./helpers/mini-react.js').mount;
var KEYS = require(path.join(root, 'src/lib/category-hub.js'));
function changed(action) { DB.t.hub_audit_log.push({ id: 'h' + (++n), at: new Date().toISOString(), action: action }); }

(async function () {
  console.log('Books Home follows what is changed on other screens');
  var ui = mount(React.createElement(Home, { userProfile: { id: 'u1', role: 'super_admin' }, isSuperAdmin: true, modulePerms: {} }));
  await ui.settle();
  async function later(seconds) { for (var s = 0; s < seconds; s += 5) { mock.timers.tick(5000); await ui.settle(12); } await ui.settle(); }
  function shows(x) { return ui.text().indexOf(x) >= 0; }
  check('1: the screen opens with one read and shows the bank money', reads === 1 && shows('$1,000.00'), [reads, ui.text().substring(0, 300)]);
  await later(120);
  check('2: nothing changed: nothing is read again', reads === 1, reads);

  bank = 900; changed('bill_payment_recorded'); await later(35);
  check('3: a bill is paid on another screen: Projected balance follows by itself, one read', reads === 2 && shows('$900.00') && !shows('$1,000.00'), [reads]);
  bank = 800; changed('bill_created'); changed('bill_updated'); changed('bill_validated'); await later(30);
  var early = reads; await later(65);
  check('4: several changes at once: at most one read a minute, and the last figures are the ones shown', early === 2 && reads === 3 && shows('$800.00'), [early, reads]);

  await later(60); ui.box.getClientRects = function () { return []; }; bank = 700; changed('bill_voided'); await later(120);
  check('5: behind another screen: nothing is read', reads === 3, reads);
  ui.box.getClientRects = function () { return [1]; }; await later(10);
  check('6: back in view: it reads once and shows the change', reads === 4 && shows('$700.00'), reads);

  await later(60); bank = 650;
  (listeners['nt-acct-returned'] || []).forEach(function (f) { f({ detail: { sub: 'books_home' } }); }); await ui.settle();
  check('7: coming back with the Back button reads at once', reads === 5 && shows('$650.00'), reads);

  await later(60); var slow = held = {}; bank = 111; changed('bill_updated'); await later(35); // this read stays under way
  bank = 600; (listeners['nt-acct-returned'] || []).forEach(function (f) { f({ detail: { sub: 'books_home' } }); }); await ui.settle();
  var now = shows('$600.00'); if (slow.go) { slow.go(); } await ui.settle();
  check('8: an older answer that arrives late never replaces the newer one', !!slow.go && now && shows('$600.00'), [!!slow.go, now]);

  await later(60); broken = true; var r0 = reads; bank = 500; changed('bill_deleted'); await later(35);
  check('9: a background read that fails leaves the figures as they are, no empty box', reads === r0 + 1 && shows('$600.00'), [reads - r0]);
  broken = false; await later(30); changed('invoice_approved'); await later(65);
  check('10: the next change reads again', shows('$500.00'), ui.text().substring(0, 200));

  await later(60); r0 = reads; changed('category_change'); changed('message_sent'); await later(95);
  check('11: a category or a message is no reason to read the forecast', reads === r0, reads - r0);
  ui.press(ui.button(/See the accounts/)); var open = shows('Bank money in Projected balance');
  refused = 500; changed('bill_updated'); await later(35);
  check('11b: the server has a fault: the figures and the open list stay', open && shows('$500.00') && shows('Bank money in Projected balance'), open);
  await later(60); refused = 403; changed('bill_updated'); await later(35);
  check('11c: the right to see it is taken away while the screen is open: the figures and the open list go at once', !shows('$500.00') && !shows('Bank money in Projected balance'), ui.text().substring(0, 300));
  r0 = reads; refused = false; (listeners['nt-acct-returned'] || []).forEach(function (f) { f({ detail: { sub: 'books_home' } }); }); await ui.settle();
  check('11d: the right is back: coming back to the screen shows the figures again', reads === r0 + 1 && shows('$500.00'), reads - r0); r0 = reads;
  ui.close(); changed('bill_created'); mock.timers.tick(120000); await new Promise(function (r) { setImmediate(r); });
  check('12: the screen is closed: nothing runs on', reads === r0, reads - r0);

  refused = 403; var u2 = mount(React.createElement(Home, { userProfile: { id: 'u2', role: 'user' }, isSuperAdmin: false, modulePerms: {} })); await u2.settle();
  r0 = reads; changed('bill_created'); for (var s = 0; s < 120; s += 5) { mock.timers.tick(5000); await u2.settle(6); }
  check('13: a person who may not see the forecast: it is asked once and never again', reads === r0, reads - r0);
  u2.close();

  console.log('The names it listens to are the ones the Hub writes');
  var bills = require('fs').readFileSync(path.join(root, 'src/app/api/accounting/bills/route.js'), 'utf8');
  var own = KEYS.ORDER_CHANGE_ACTIONS.filter(function (a) { return /^bill_/.test(a) && ['bill_payments_from_wire', 'bill_payments_voided_by_wire_undo'].indexOf(a) < 0; });
  check('14: every bill change on the list is really written by the Bills screen', own.length === 11 && own.every(function (a) { return bills.indexOf("audit(db, userId, '" + a + "'") > 0; }), own.filter(function (a) { return bills.indexOf("audit(db, userId, '" + a + "'") < 0; }));

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });

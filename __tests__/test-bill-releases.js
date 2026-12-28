// ONE BILL FOR SEVERAL RELEASES (Max, 27 Dec 2026: "We need to enable attaching a single bill to two separate release references. This will
// allow the system to properly validate the bill amount instead of flagging it as overcharged.").
// The REAL rules, the REAL bills route and the REAL box on the bill, on an in-memory database (no network, no SQL). Invented records only.
// Run: node __tests__/test-bill-releases.js
const fs = require('fs'); const path = require('path'); const Module = require('module');
const root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only';
delete process.env.ANTHROPIC_API_KEY;
global.fetch = () => { throw new Error('Network forbidden in this test'); };
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = m => { m.exports = new Proxy({}, { get: (t, k) => (k === '__esModule' ? false : String(k)) }); };
const MemDB = require('./helpers/memdb-wires.js'); const signed = require('./helpers/test-sign-in').signedHeaders;
let db;
const load = Module._load;
Module._load = function (name) {
  if (name === '@supabase/supabase-js') return { createClient: () => db };
  if (/lib[\\/]verified-caller(\.js)?$/.test(name)) return require('./helpers/stub-verified-caller');
  return load.apply(this, arguments);
};
const lib = name => require(path.join(root, 'src/lib', name));
const R = lib('bill-releases.js'); const E = lib('bill-shipment-evidence.js'); const D = lib('bill-dup-scan.js'); const W = lib('wire-audit.js');
const WH = lib('warehouse-shipping.js'); const P = lib('profitability-assemble.js'); const PR = lib('profitability.js'); const CASH = lib('profitability-cash-source.js');
const WPS = lib('wire-package-server.js'); const RP = lib('repeating-bills.js'); const DET = lib('bill-shipment-details.js'); const LOAD = lib('profitability-load-server.js'); const X = lib('bill-extra.js');
const bills = require(path.join(root, 'src/app/api/accounting/bills/route.js'));
// the screens ask the REAL bills route (section 12)
const hubPath = require.resolve(path.join(root, 'src/lib/hub-fetch.js')); const hub = new Module(hubPath); hub.filename = hubPath; hub.loaded = true; const hubCalls = [];
hub.exports = { __esModule: true, hubFetch: async (url, init) => { const { user_id: user, ...body } = JSON.parse(init.body); hubCalls.push(url + ' ' + body.action); const answer = /accounting.bills$/.test(url) ? await call(user, body) : { ok: false, out_of_scope: true }; return { ok: true, status: answer.http || 200, json: async () => answer }; } };
require.cache[hubPath] = hub;
const React = require('react'); const { mount } = require('./helpers/mini-react.js');
const Box = require(path.join(root, 'src/components/BillOrders.jsx')).default;

let pass = 0; let failed = 0;
function check(label, ok, got) { if (ok) pass++; else failed++; console.log((ok ? '  ✓ ' : '  ✗ FAIL: ') + label + (ok ? '' : '  ' + String(JSON.stringify(got === undefined ? '' : got)).slice(0, 900))); }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sum = list => list.reduce((all, one) => all + one, 0);

// four orders on one booking, one on another, one without an estimate, one that stands on two Warehouse rows
const BOX = { 9001: 'TSTU1000011', 9002: 'TSTU1000022', 9003: 'TSTU1000033', 9004: 'TSTU1000044', 9005: 'TSTU1000055', 9006: 'TSTU1000066', 9007: 'TSTU1000077' };
function order(n, more) {
  return { id: n, source: 'nextrade-live', section: 'main', superseded: false, in_latest_feed: true, conflict: false, order_id: n, release_key: '1002' + n, release_number: '1002-' + n,
    customer_name: 'Sample Buyer ' + (n % 10), status: 'shipped', booking_number: 'BKG7700' + (n <= 9004 ? 1 : n), shipped_date: '2026-10-02', load_date: null, freight_estimate: 3000 + (n % 10) * 100, trucking_estimate: 800,
    manual_freight: null, manual_trucking: null, freight_forwarder: 'Example Lines', trucker_name: 'Sample Truckers', flags: [], invoice_matches: [], freight_kind: 'estimate', trucking_kind: 'estimate', trucking_used: null, freight_used: null,
    container_numbers: [BOX[n]], detail: { container_numbers: [BOX[n]] }, ...more };
}
const ORDERS = () => [order(9001), order(9002), order(9003), order(9004), order(9005), order(9006, { freight_estimate: null }), order(9007), order(9007, { id: 90071, order_id: 90071 })];
const id = n => 'b1000000-0000-4000-8000-' + String(n).padStart(12, '0');
function bill(n, more) {
  return { id: id(n), vendor_name: 'Example Lines', bill_number: 'TEST ' + n, bill_date: '2026-10-05', due_date: '2026-11-05', total_amount: 6375, currency: 'USD', record_status: 'active', validation_status: 'pending', disputed: false,
    bill_type: 'shipping', shipment_direction: 'outbound', release_number: '1002-9001', other_reference: 'BKG77001', notes: null, created_by: 'u1', created_at: '2026-10-06T10:00:00Z', attachment_path: 'bills/test.pdf', price_check: null, price_check_status: null, ...more };
}
const LINES = (n, qty, rate, fee) => [{ id: 'l' + n + '1', bill_id: id(n), line_no: 1, line_kind: 'charge', description: 'Ocean Freight', qty, unit: '40HC', unit_price: rate, amount: qty * rate }]
  .concat(fee ? [{ id: 'l' + n + '2', bill_id: id(n), line_no: 2, line_kind: 'charge', description: 'Doc Fee', qty: 1, unit_price: fee, amount: fee }] : []);

function seed(list, lines) {
  const allow = (user, keys) => keys.map(key => ({ user_id: user, module_name: key, has_access: true }));
  db = new MemDB({
    users: [{ id: 'u1', name: 'Clerk One', role: 'staff', active: true }, { id: 'u2', name: 'Reader', role: 'staff', active: true }],
    module_permissions: [...allow('u1', ['accounting.clickbooks.access', 'bills.manage', 'bills.view', 'accounting.view_totals']), ...allow('u2', ['accounting.clickbooks.access', 'bills.view'])],
    vendor_bills: list, vendor_bill_lines: lines || [], pl_warehouse_settings: [{ key: 'active_source', value: 'nextrade-live' }], pl_warehouse_shipping: ORDERS(), pl_release_part_estimates: [], pl_release_shipping_estimates: [],
    vendor_bill_events: [], hub_audit_log: [], vendor_bill_payments: [], bill_extra_answers: [], wire_packages: [], wire_package_lines: [], accounting_invoices: [], accounting_invoice_items: [], bill_price_rules: [], bill_commission_rules: [], expense_rules: [], paid_through_parties: [], tickets: [], nexttrade_orders: [],
  });
  db.rpcs = { hub_shipping_bill_guard_installed: () => true };
}
async function call(user, body) {
  const res = await bills.POST({ json: () => Promise.resolve({ user_id: user, ...body }), headers: signed(user) });
  const answer = await res.json(); answer.http = res.status; return answer;
}
const kept = n => db.t.vendor_bills.find(one => one.id === id(n));
const estimates = keys => R.estimatesTogether(R.ordersOnBill(keys, ORDERS()), 'shipping', false);

(async () => {
  console.log('1. The numbers in Release #');
  check('1a one number is one order, as it was typed', same(R.releasesOn('1002-9001'), [{ key: '10029001', raw: '1002-9001' }]) && R.releasesOn('').length === 0);
  check('1b two, three and four orders, however they are separated', same(['1002-9001, 1002-9002', '1002-9001 & 1002-9002 / 1002-9003', '1002-9001+1002-9002; 1002-9003 and 1002-9004'].map(text => R.releasesOn(text).length), [2, 3, 4]));
  check('1c a load number, a container or a text with a slash stays one text', R.releasesOn('BOL 4455/66').length === 1 && R.releasesOn('1002-9001, TSTU1000011').length === 1);
  check('1d adding is never twice, taking off leaves the others', R.addReleases('1002-9001', ['1002-9002', '1002-9001', '1002-9003']) === '1002-9001, 1002-9002, 1002-9003' && R.removeRelease('1002-9001, 1002-9002, 1002-9003', '10029002') === '1002-9001, 1002-9003');
  const long = Array.from({ length: 12 }, (_, i) => '1002-90' + (10 + i)).join(', ');
  check('1e twelve releases are stored in full, never cut', R.releaseText(long).value === long && long.length > 40);
  check('1f thirteen, or a text that is too long, is refused with a reason', /at most 12/.test(R.releaseText(long + ', 1002-9099').error) && /too long/.test(R.releaseText('A1'.repeat(200)).error));
  const texts = ['1002-9001', '1002-9001, 1002-9002', '1002-9001 & 1002-9002', '1002-9001 AND 1002-9002', '1002-9001/1002-9002/1003-010', '1002-9001, TSTU1000011', 'BOL 4455/66', 'LOAD 12, 13', '1002-9001, 1002-9001', '1002 9001 + 1002 9002', ' ', '1003-010; ABC-22, 1002-9001'];
  check('1g the wire check, the duplicate check and the profit report split a number the same way', texts.every(text => {
    const several = E.severalReleases(text); const wire = W.wireReleases(text);
    return several.length ? same(wire, several.map(one => one.raw.toUpperCase())) && same(several.map(one => one.key), WH.splitReleases(text).map(one => one.key)) : wire.length <= 1;
  }), texts.map(text => [text, W.wireReleases(text)]));

  console.log('2. Other orders are proposed, with the reason');
  const rows = ORDERS();
  const props = R.proposeOrders(bill(1), rows);
  check('2a the three other orders on the booking are proposed, the one on another booking is not', same(props.map(one => one.raw), ['1002-9002', '1002-9003', '1002-9004']) && props.every(one => one.why === 'booking BKG77001'), props);
  check('2b a container written on the bill proposes its order', same(R.proposeOrders(bill(1, { release_number: null, other_reference: null, notes: 'Box TSTU1000055' }), rows).map(one => [one.raw, one.why]), [['1002-9005', 'container TSTU1000055']]));
  check('2c an order of other months, cancelled or standing on two rows is not proposed', R.proposeOrders(bill(1, { bill_date: '2026-03-01' }), rows).length === 0 && R.proposeOrders(bill(1), rows.map(row => ({ ...row, status: 'cancelled' }))).length === 0
    && R.proposeOrders(bill(1, { release_number: null, other_reference: 'BKG77009007' }), rows).length === 0);
  check('2d a bill with no release and a booking on several orders: the releases are listed, none is chosen',
    (() => { const refs = new Map([['BKG77001', ['1002-9001', '1002-9002']]]); const one = bill(1, { release_number: null });
      return Array.isArray(DET.severalPossibleReleases(one, refs)) && DET.severalPossibleReleases(bill(1), refs).length === 0; })());

  console.log('3. The estimates together');
  check('3a one, two, three and four orders', same(['1002-9001', '1002-9001, 1002-9002', '1002-9001, 1002-9002, 1002-9003', '1002-9001, 1002-9002, 1002-9003, 1002-9004'].map(text => estimates(text).cents), [310000, 630000, 960000, 1300000]));
  check('3b one estimate missing: no total is made up, the order is named', estimates('1002-9001, 1002-9006').cents === null && same(estimates('1002-9001, 1002-9006').missing, ['1002-9006']));
  check('3c an order the Hub does not have, or that stands on two rows, is said and never guessed', same(R.ordersOnBill('1002-9001, 1002-9999, 1002-9007', rows).map(one => one.found), [true, false, false]));
  check('3d one bill for the shipping and the trucking counts both estimates of every order', R.estimatesTogether(R.ordersOnBill('1002-9001, 1002-9002', rows), 'shipping', true).cents === 790000);

  console.log('4. The share of each order');
  const share = (text, total, quantity, more) => { const orders = R.ordersOnBill(text, rows); return R.shareBill({ totalCents: total, orders, quantity, estimates: R.estimatesTogether(orders, 'shipping', false).each, ...more }); };
  const parts = answer => answer.shares.map(one => one.cents);
  check('4a one order: the whole bill', same(parts(share('1002-9001', 310000, 1)), [310000]));
  check('4b the bill charges for as many containers as there are orders: the same for each', same(parts(share('1002-9001, 1002-9002', 637500, 2)), [318750, 318750]) && share('1002-9001, 1002-9002', 637500, 2).rule === 'container');
  check('4c it charges for another number: by the estimates', same(parts(share('1002-9001, 1002-9002', 630000, 1)), [310000, 320000]) && share('1002-9001, 1002-9002', 630000, 1).rule === 'estimate');
  check('4d an estimate is missing and the number does not fit: the same for each order, and that is said', share('1002-9001, 1002-9006', 500000, 1).rule === 'equal' && /not every order has an estimate/.test(share('1002-9001, 1002-9006', 500000, 1).words));
  check('4e an order with two containers gets two shares', same(R.shareBill({ totalCents: 900000, quantity: 3, estimates: [null, null], orders: [{ key: 'A', raw: 'A', containers: ['x', 'y'] }, { key: 'B', raw: 'B', containers: ['z'] }] }).shares.map(one => one.cents), [600000, 300000]));
  let odd = 0; const rest = [];
  for (const total of [1, 2, 99, 100, 101, 637501, 637502, 999999]) for (const list of ['1002-9001, 1002-9002', '1002-9001, 1002-9002, 1002-9003', '1002-9001, 1002-9002, 1002-9003, 1002-9004']) for (const quantity of [null, 1, 2, 3, 4]) {
    odd++; const got = parts(share(list, total, quantity)); if (sum(got) !== total || got.some(one => one < 0 || !Number.isInteger(one))) rest.push([total, list, quantity, got]);
  }
  check('4f the shares add up to the bill to the cent, every time (' + odd + ' ways)', rest.length === 0, rest);
  const typed = { shares: { 10029001: 400000, 10029002: 237500 } };
  check('4g shares typed by a person win', same(parts(share('1002-9001, 1002-9002', 637500, 2, { saved: typed })), [400000, 237500]) && share('1002-9001, 1002-9002', 637500, 2, { saved: typed }).rule === 'typed');
  check('4h they no longer count when the total or the orders changed, and that is said', ['1002-9001, 1002-9002', '1002-9001, 1002-9003'].every((text, i) => { const one = share(text, i ? 637500 : 700000, 2, { saved: typed }); return one.rule === 'container' && one.stale; }));
  const two = R.ordersOnBill('1002-9001, 1002-9002', rows);
  check('4i typed shares that do not add up, are empty or negative are refused in words', /25\.00 is missing/.test(R.readShares(two, 637500, { 10029001: '4000', 10029002: '2350' }).error) && /10\.00 too much/.test(R.readShares(two, 637500, { 10029001: '4000', 10029002: '2385.00' }).error)
    && /Type an amount for 1002-9002/.test(R.readShares(two, 637500, { 10029001: '6375' }).error) && !!R.readShares(two, 637500, { 10029001: '6475', 10029002: '-100' }).error && !R.readShares(two, 637500, { 10029001: '6,375.00', 10029002: '0' }).error);

  console.log('5. What the bill still needs');
  const lines2 = LINES(1, 2, 3150, 75);
  const props1 = R.proposeOrders(bill(1), rows).slice(0, 1);
  const hint = R.totalHint({ totalCents: 315000, lines: lines2, orders: R.ordersOnBill('1002-9001', rows), proposals: props1 });
  check('5a the total was lowered: put the whole amount back and add the other release', hint && hint.cents === 637500 && same(hint.add, ['1002-9002']) && /add up to \$6,375\.00, not \$3,150\.00\. Keep the whole amount and add the other release, 1002-9002 \(same booking BKG77001\)/.test(hint.text), hint);
  check('5b no such words when the total is right, when there are no lines, or when no other order is near', !R.totalHint({ totalCents: 637500, lines: lines2, orders: two, proposals: props1 }) && !R.totalHint({ totalCents: 315000, lines: [], orders: [], proposals: props1 }) && !R.totalHint({ totalCents: 315000, lines: lines2, orders: R.ordersOnBill('1002-9001', rows), proposals: [] }));
  const look = R.needsALook({ totalCents: 637500, orders: two, together: R.estimatesTogether(two, 'shipping', false), billType: 'shipping', lines: lines2 });
  check('5c what is above the estimates and the fee are said, never hidden because the total is nearly right', look.length === 2 && /\$75\.00 more than the 2 estimates together/.test(look[0]) && /Doc Fee, \$75\.00, is not in the estimates/.test(look[1]), look);
  const missing = R.ordersOnBill('1002-9001, 1002-9006, 1002-9999', rows);
  const look2 = R.needsALook({ totalCents: 637500, orders: missing, together: R.estimatesTogether(missing, 'shipping', false), billType: 'shipping', lines: [] });
  check('5d a missing estimate and an order the Hub does not have are both said', look2.some(text => /1002-9999 is not in the Warehouse orders/.test(text)) && look2.some(text => /^1002-9006 has no shipping estimate/.test(text)), look2);

  console.log('6. The bill as it is saved and compared');
  seed([bill(1, { total_amount: 6375 })], lines2);
  let j = await call('u1', { action: 'bill_orders', id: id(1) });
  check('6a the box gets the order, the proposals, the lines and the customer', j.ok && j.orders.length === 1 && j.orders[0].customer === 'Sample Buyer 1' && j.proposals.length === 3 && j.lines.length === 2 && j.saved === null, j);
  j = await call('u2', { action: 'bill_orders', id: id(1) });
  check('6b a person who may only look at bills does not get the customers', j.ok && !/Sample Buyer/.test(JSON.stringify(j)) && j.orders[0].raw === '1002-9001', j);
  j = await call('u2', { action: 'add_bill_releases', id: id(1), releases: ['1002-9002'], expected: '1002-9001' });
  check('6c and cannot add a release', j.http === 403 && kept(1).release_number === '1002-9001', j);
  j = await call('nobody', { action: 'bill_orders', id: id(1) });
  check('6d a person without the Bills rights gets nothing', j.http >= 400 && !j.orders, j);
  j = await call('u1', { action: 'price_check', id: id(1) });
  const before = kept(1).price_check.flags.find(one => /amount_differs/.test(one.code || one.kind || '') || /billed/.test(one.message || one.text || one.title || JSON.stringify(one)));
  check('6e with one release the bill is above its estimate, and the words name the other orders on the booking', /6,375\.00 vs Nextrade Warehouse estimate \$3,100\.00/.test(JSON.stringify(before)) && /1002-9002, 1002-9003 and 1002-9004 are on the same booking BKG77001/.test(JSON.stringify(before)), kept(1).price_check);
  j = await call('u1', { action: 'add_bill_releases', id: id(1), releases: ['1002-9002'], expected: '1002-9999' });
  check('6f the Release # changed meanwhile: nothing is saved', j.http === 409 && /Someone changed/.test(j.error) && kept(1).release_number === '1002-9001', j);
  j = await call('u1', { action: 'add_bill_releases', id: id(1), releases: ['1002-9999'], expected: '1002-9001' });
  check('6g an order the Hub does not have cannot be added with this button', j.http === 422 && kept(1).release_number === '1002-9001', j);
  j = await call('u1', { action: 'add_bill_releases', id: id(1), releases: ['1002-9002'], expected: '1002-9001' });
  const text = JSON.stringify(kept(1).price_check);
  check('6h the second release is added and the bill is compared with both estimates at once', j.ok && kept(1).release_number === '1002-9001, 1002-9002' && /6,375\.00 vs Nextrade Warehouse estimate \$6,300\.00 \(\+\$75\.00\)/.test(text) && !/3,275/.test(text), kept(1).price_check);
  check('6i the fee stays a question', /Doc Fee \(USD 75\.00\)/.test(text));
  check('6j "Who paid the extra?" asks about 75.00, not about 3,275.00', X.billExtra(kept(1)).extraCents === 7500, X.billExtra(kept(1)));
  check('6k the change is in the history with the number before and after', db.t.hub_audit_log.some(row => row.action === 'bill_release_set' && row.details.from === '1002-9001' && row.details.to === '1002-9001, 1002-9002'), db.t.hub_audit_log.map(row => row.action));
  j = await call('u1', { action: 'add_bill_releases', id: id(1), releases: ['1002-9002'], expected: '1002-9001, 1002-9002' });
  check('6l the same release twice is refused', j.http === 409 && /already on the bill/.test(j.error), j);
  j = await call('u1', { action: 'add_bill_releases', id: id(1), releases: ['1002-9003', '1002-9004'], expected: '1002-9001, 1002-9002' });
  check('6m three and four releases are added together and compared', j.ok && /estimate \$13,000\.00/.test(JSON.stringify(kept(1).price_check)), kept(1).price_check);

  seed([bill(1, { validation_status: 'validated' }), bill(2, { record_status: 'void' }), bill(3, { shipment_direction: 'inbound' }), bill(4)], []);
  const refused = [];
  for (const n of [1, 2, 3]) refused.push(await call('u1', { action: 'add_bill_releases', id: id(n), releases: ['1002-9002'], expected: '1002-9001' }));
  check('6n a validated, void or inbound bill does not change', refused.every(one => one.http >= 400 && one.error) && [1, 2, 3].every(n => kept(n).release_number === '1002-9001') && /Reopen the validation/.test(refused[0].error), refused);
  db.t.wire_packages = [{ id: 'w1', seq: 7, status: 'sent' }]; db.t.wire_package_lines = [{ id: 'x1', package_id: 'w1', bill_id: id(4), is_open: true }];
  j = await call('u1', { action: 'add_bill_releases', id: id(4), releases: ['1002-9002'], expected: '1002-9001' });
  check('6o nor does a bill on a wire that was sent', j.http === 409 && /already sent/.test(j.error) && kept(4).release_number === '1002-9001', j);

  console.log('7. The shares a person types');
  seed([bill(1, { release_number: '1002-9001, 1002-9002' })], lines2);
  j = await call('u1', { action: 'save_bill_shares', id: id(1), shares: { 10029001: '4000', 10029002: '2000' } });
  check('7a shares that do not add up are refused, nothing is kept', j.http === 400 && /375\.00 is missing/.test(j.error) && db.t.vendor_bill_events.length === 0, j);
  j = await call('u2', { action: 'save_bill_shares', id: id(1), shares: { 10029001: '4000', 10029002: '2375' } });
  check('7b a person who may only look cannot change them', j.http === 403 && db.t.vendor_bill_events.length === 0, j);
  const paid = JSON.stringify([kept(1).total_amount, kept(1).release_number, db.t.vendor_bill_payments]);
  j = await call('u1', { action: 'save_bill_shares', id: id(1), shares: { 10029001: '4000', 10029002: '2375' } });
  check('7c they are kept beside the bill; the bill, its total and its payments do not change', j.ok && same(j.saved.shares, { 10029001: 400000, 10029002: 237500 }) && paid === JSON.stringify([kept(1).total_amount, kept(1).release_number, db.t.vendor_bill_payments]), j);
  check('7d who changed them is in the history', db.t.hub_audit_log.some(row => row.action === 'bill_release_shares' && row.actor_id === 'u1'), db.t.hub_audit_log);
  j = await call('u1', { action: 'bill_orders', id: id(1) });
  check('7e the box shows them again', same(j.saved && j.saved.shares, { 10029001: 400000, 10029002: 237500 }), j.saved);
  db.t.vendor_bill_events.forEach((row, i) => { row.created_at = '2026-10-07T10:00:0' + i + 'Z'; });
  j = await call('u1', { action: 'save_bill_shares', id: id(1), reset: true });
  db.t.vendor_bill_events[1].created_at = '2026-10-08T10:00:00Z';
  j = await call('u1', { action: 'bill_orders', id: id(1) });
  check('7f "Go back to the usual shares" goes back, and the earlier ones stay in the history', j.saved === null && db.t.vendor_bill_events.length === 2, j.saved);

  console.log('8. Saving the bill form');
  seed([bill(1)], lines2);
  j = await call('u1', { action: 'save_bill', bill: { ...kept(1), release_number: long.toLowerCase() } });
  check('8a a long list is stored in full', kept(1).release_number === long, [j.error, kept(1).release_number]);
  j = await call('u1', { action: 'save_bill', bill: { ...kept(1), release_number: long + ', 1002-9099' } });
  check('8b too many are refused, the bill stays as it was', j.http === 400 && /at most 12/.test(j.error) && kept(1).release_number === long, j);
  check('8c a repeating bill keeps the whole list too', (() => { const src = fs.readFileSync(path.join(root, 'src/lib/repeating-bills.js'), 'utf8'); return !!RP && /releaseText\(b\.release_number\)/.test(src) && !/release_number[^\n]*substring\(0, 40\)/.test(src); })());
  const cut = []; (function walk(dir) { fs.readdirSync(dir).forEach(name => { const file = path.join(dir, name); if (fs.statSync(file).isDirectory()) walk(file); else if (/\.jsx?$/.test(name)) fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => { if (/release_number\s*(\|\|\s*'')?\)?[^;,]{0,40}\.(substring|slice)\(0, ?\d+\)/.test(line) && !/WhatsNew|work-quality/.test(name)) cut.push(path.relative(root, file) + ':' + (i + 1) + ' ' + line.trim().slice(0, 160)); }); }); })(path.join(root, 'src'));
  check('8d no place that saves a bill cuts the release number', cut.length === 0, cut);

  console.log('9. A second bill for one of the orders');
  const pair = [bill(1, { release_number: '1002-9001, 1002-9002' }), bill(2, { release_number: '1002-9002', total_amount: 3250 })];
  seed(pair.concat(bill(3, { release_number: '1002-9005', other_reference: 'BKG77009005', total_amount: 3500 })), []);
  await call('u1', { action: 'price_check', id: id(2) });
  check('9a a second shipping bill for one of the two orders is stopped', /1002-9002 already has a freight bill \(TEST 1\)/.test(JSON.stringify(kept(2).price_check)), kept(2).price_check);
  await call('u1', { action: 'price_check', id: id(3) });
  check('9b a bill for another order is not', !/already has a/.test(JSON.stringify(kept(3).price_check)), kept(3).price_check);
  const truck = (n, more) => bill(n, { bill_type: 'trucking', vendor_name: 'Example Haulers', total_amount: 1600, ...more });
  const found = D.scanBills([truck(4, { release_number: '1002-9001, 1002-9002' }), truck(5, { release_number: '1002-9002', total_amount: 900, bill_date: '2026-10-20' }), truck(6, { release_number: '1002-9003', total_amount: 950, bill_date: '2026-10-22' })], new Set());
  const reasons = JSON.stringify(found);
  check('9c "one trucking bill per release" sees a second trucking bill for one of the orders, and only that one', /SECOND TRUCKING BILL for release 1002-9002/.test(reasons) && !/1002-9003/.test(reasons), reasons);
  const wire = (list, more) => W.auditPackage({ pkg: { id: 'p', payee_kind: 'service_provider', payee_name: 'RTM Capital', fee_amount: 0 }, lines: list.map(one => ({ line_id: 'l' + one.id, bill_id: one.id, amount: one.total_amount, bill: { ...one, validation_status: 'validated', paid_via: 'RTM Capital' }, other_payments: [] })), ...more });
  const codes = answer => answer.checks.map(one => one.code);
  const onWire = wire([pair[0], { ...pair[1], bill_date: pair[0].bill_date }]);
  check('9d the wire check says the two bills share a release, once', codes(onWire).filter(code => code === 'DUP_RELEASE_IN_WIRE').length === 1 && onWire.checks.some(one => one.code === 'DUP_RELEASE_IN_WIRE' && /1002-9002/i.test(one.text)), onWire.checks);
  const known = wire([pair[0]], { knownReleases: ['1002-9001', '1002-9002'] }); const half = wire([pair[0]], { knownReleases: ['1002-9001'] });
  check('9e the wire check looks every release up by itself', codes(known).indexOf('RELEASE_UNKNOWN') < 0 && half.checks.some(one => one.code === 'RELEASE_UNKNOWN' && /release 1002-9002 is not found/.test(one.text)), half.checks);
  const crowd = Array.from({ length: 2300 }, (_, i) => bill(10000 + i, { release_number: '1002-' + (20000 + i) + ', 1002-' + (50000 + i) })).concat(bill(99999, { release_number: '1002-9003, 1002-9002' }));
  seed(crowd, []);
  const from = db.from.bind(db); const capped = fail => name => { // the real database never answers with more than 1,000 rows at once
    const q = from(name); const then = q.then.bind(q);
    q.then = (ok, no) => then(answer => { if (fail && name === 'vendor_bills' && fail(q)) return { data: null, error: { message: 'timeout' } }; return Array.isArray(answer.data) ? { ...answer, data: answer.data.slice(0, 1000) } : answer; }).then(ok, no); return q; };
  db.from = capped();
  const others = await WPS.billsOfReleases(db, 'id, release_number, record_status', ['1002-9002']);
  check('9f with more than 1,000 bills for several releases the last one is still found', (others['1002-9002'] || []).some(one => one.id === id(99999)), Object.keys(others));
  const noAnswer = []; for (const fails of [q => q.filters.some(f => f[0] === 'ilike'), q => q.filters.some(f => f[0] === 'in')]) { db.from = capped(fails); noAnswer.push(await WPS.billsOfReleases(db, 'id, release_number, record_status', ['1002-9002']).then(() => 'answered', error => error.message)); }
  check('9g a read that fails is never "no other bill"', noAnswer.every(text => /Could not read vendor_bills: timeout/.test(text)), noAnswer);

  console.log('10. The profit reports count the bill once');
  const invoice = (n, more) => ({ id: 'i' + n, invoice_number: 'SAMPLE ' + n, accounting_customer_id: 'c1', invoice_date: '2026-10-03', record_status: 'active', currency: 'USD', release_number: '1002-' + n, ...more });
  function report(list, lines, more) {
    const sales = [9001, 9002, 9003, 9004, 9005].map(n => invoice(n));
    return P.assembleProfitability({ date_from: '2026-01-01', date_to: '', windowDays: 90, warehouseOn: true, invoices: sales, customerNames: { c1: 'Sample Buyer' }, terms: sales.map(one => ({ invoice_id: one.id, shipping_terms: 'CNF_SEPARATE' })),
      items: sales.map((one, i) => ({ id: 'x' + i, invoice_id: one.id, wave_product_name: 'Rolls', description: 'Rolls', quantity: 100 * (i + 1), unit_price: 10 })), nameUnits: [{ name_key: PR.nameKey('Rolls'), unit: 'lb' }], groups: [], groupNames: [],
      bills: list, billLines: lines || [], warehouseRows: ORDERS(), estimates: [], partEstimates: [], lineReleasePounds: [], customer_does_ready: true, ...more });
  }
  const freight = (answer, n) => { const one = answer.containers.find(row => row.key === '1002' + n); return one ? one.parts.freight.bill : undefined; };
  const both = report([bill(1, { release_number: '1002-9001, 1002-9002' })], lines2);
  check('10a two orders: 3,187.50 on each, 6,375.00 together, though their weights differ', freight(both, 9001) === 3187.5 && freight(both, 9002) === 3187.5 && !freight(both, 9003), both.containers.map(row => [row.key, row.parts && row.parts.freight]));
  const four = report([bill(1, { release_number: '1002-9001, 1002-9002, 1002-9003, 1002-9004', total_amount: 13000.01 })], []);
  const got = [9001, 9002, 9003, 9004].map(n => Math.round(freight(four, n) * 100));
  check('10b four orders with one cent that does not divide: the four add up to the bill', sum(got) === 1300001, got);
  const asTyped = report([bill(1, { release_number: '1002-9001, 1002-9002' })], lines2, { billShares: new Map([[id(1), { shares: { 10029001: 400000, 10029002: 237500 } }]]) });
  check('10c shares typed on the bill are the ones the report uses', freight(asTyped, 9001) === 4000 && freight(asTyped, 9002) === 2375, [freight(asTyped, 9001), freight(asTyped, 9002)]);
  const out = report([bill(1, { release_number: '1002-9001, 1002-9999' })], lines2);
  check('10d one order is not in this report: its share is not moved to the other', freight(out, 9001) === 3187.5, freight(out, 9001));
  const words = both.containers.find(row => row.key === '10029001').used_breakdown;
  check('10e the report says it is this release’s share of the whole bill', /bill TEST 1 — this release’s share of \$6,375\.00/.test(words), words);
  const nt = n => ({ id: '1002-' + n, invoice_number: '1002-' + n, invoice_date: '2026-10-03', currency: 'USD', customer_name: 'Sample Buyer', line_items: [{ line_kind: 'service', description: 'Freight Cost', quantity: 1, unit_price: 100, amount: 100 }] });
  let nexttrade = null; try { nexttrade = CASH.buildNexttradeProductCosts([nt(9001), nt(9002)], { groups: [], groupNames: [], nameUnits: [], bills: [bill(1, { release_number: '1002-9001, 1002-9002' })], billLines: lines2, warehouseRows: ORDERS() }, [], { billReviews: new Map(), nexttradeMappings: [] }); } catch (error) { nexttrade = error.stack; }
  const listed = Array.isArray(nexttrade) ? nexttrade.flatMap(row => row.release_bills || []) : nexttrade;
  check('10f NextTrade: under each release its own share, with the whole amount and the other release said', Array.isArray(listed) && listed.length === 2 && listed.every(one => one.amount_cents === 318750 && one.share_of_cents === 637500 && one.shared_with.length === 1), listed);
  seed([bill(1, { release_number: '1002-9001, 1002-9002' })], lines2);
  db.t.vendor_bill_events = [{ id: 'e1', bill_id: id(1), kind: 'release_shares', created_at: '2026-10-07T10:00:00Z', details: { total_cents: 637500, shares: { 10029001: 400000, 10029002: 237500 } } }];
  const loaded = await LOAD.loadProfitabilityInput(db, {}).catch(error => ({ error: error.stack }));
  check('10g the report reads the typed shares from the bill’s history', loaded.input && same(loaded.input.billShares.get(id(1)).shares, { 10029001: 400000, 10029002: 237500 }), loaded.error || (loaded.input && [...loaded.input.billShares]));
  // Codex, 28 Dec 2026: 100.02 for two orders, half freight and half trucking, came out as 100.04
  const mixed = (n, a, b) => [{ id: 'm' + n + '1', bill_id: id(n), line_no: 1, line_kind: 'charge', description: 'Ocean Freight', qty: 2, unit_price: a / 2, amount: a }, { id: 'm' + n + '2', bill_id: id(n), line_no: 2, line_kind: 'charge', description: 'Trucking', qty: 1, unit_price: b, amount: b }];
  const partsIn = (answer, keys) => keys.map(n => { const one = answer.containers.find(row => row.key === '1002' + n).parts; return [Math.round(one.freight.bill * 100), Math.round(one.trucking.bill * 100)]; });
  const halves = report([bill(1, { release_number: '1002-9001, 1002-9002', total_amount: 100.02 })], mixed(1, 50.01, 50.01)); const cells2 = partsIn(halves, [9001, 9002]);
  check('10h freight and trucking on one bill for two orders: each order keeps its 50.01, each part its 50.01, together 100.02', same(cells2.map(sum), [5001, 5001]) && sum(cells2.map(one => one[0])) === 5001 && sum(cells2.map(one => one[1])) === 5001, cells2);
  const said = halves.flags.find(one => one.kind === 'bill_split_by_its_lines');
  check('10i the note about the split says the same two amounts', said && Math.round(said.freight * 100) === 5001 && Math.round(said.trucking * 100) === 5001, said);
  const single = partsIn(report([bill(1, { release_number: '1002-9001', total_amount: 100.01 })], mixed(1, 50, 50)), [9001]);
  check('10j the same for a bill for one order: 100.01 stays 100.01', sum(single[0]) === 10001, single);
  let ways = 0; const wrong = []; let seedNo = 7; const next = most => { seedNo = (seedNo * 48271) % 2147483647; return seedNo % most; };
  for (let i = 0; i < 20000; i++) { const shares = Array.from({ length: 1 + next(6) }, () => next(400000)); const part = next(10001) / 10000; const whole = sum(shares); const cells = R.partsOfShares(shares, part); ways++;
    if (cells.some((one, k) => one.freight + one.trucking !== shares[k] || one.freight < 0 || one.trucking < 0 || !Number.isSafeInteger(one.freight)) || sum(cells.map(one => one.freight)) !== Math.round(whole * part)) wrong.push([shares, part, cells]); }
  check('10k rows and columns add up to the cent, every time (' + ways + ' ways), and no part is ever below zero', wrong.length === 0, wrong[0]);
  check('10l a bill of 0.00 has no parts', same(R.partsOfShares([0, 0], 0.5), [{ freight: 0, trucking: 0 }, { freight: 0, trucking: 0 }]), R.partsOfShares([0, 0], 0.5));
  const costs = (sales, list, more) => CASH.buildNexttradeProductCosts(sales, { groups: [], groupNames: [], nameUnits: [], bills: list, billLines: lines2, warehouseRows: ORDERS(), ...more }, [], { billReviews: new Map(), nexttradeMappings: [] }).map(row => row.release_bills);
  const spelled = costs([{ ...nt(9001), release_number: '10029001' }], [bill(1, { release_number: '1002-9001, 1002-9002' }), bill(2, { release_number: '1002 9001', total_amount: 40 })]);
  check('10m NextTrade: "10029001", "1002 9001" and "1002-9001" are one release', same(spelled[0].map(one => one.amount_cents), [318750, 4000]), spelled);
  const wide = costs([{ ...nt(9001), release_number: '1002-9001 & 1002-9002' }], [bill(1, { release_number: '1002-9001, 1002-9002' }), bill(2, { release_number: '1002-9002, 1002-9003', total_amount: 6200 })]);
  check('10n NextTrade: a line for both orders shows the bill once, whole; a bill for one of them its share (3,200 to 3,300 of 6,200.00)', same(wide[0].map(one => [one.bill_id, one.amount_cents, one.shared_with || null]), [[id(1), 637500, null], [id(2), 305231, ['1002-9003']]]), wide);
  const list2 = [bill(1, { release_number: '1002-9001, 1002-9002' }), bill(2, { release_number: '1002-9003', total_amount: 3300 })];
  seed(list2, lines2); db.t.accounting_invoices = [9001, 9002, 9003].map(n => invoice(n)); db.from = (name => { const real = db.from.bind(db); return table => { const q = real(table); if (table === name) q.then = (ok, no) => Promise.resolve({ data: null, error: { message: 'timeout' } }).then(ok, no); return q; }; })('vendor_bill_events');
  const unread = await LOAD.loadProfitabilityInput(db, {}).catch(error => ({ error: error.stack }));
  check('10o the typed shares cannot be read: that is said, and the bills themselves are still there', unread.input && unread.input.billShares === null && unread.input.bills.length === 2 && /shares of the bills for several releases could not be read \(timeout\)/.test(unread.billsNote), unread.error || unread.billsNote);
  const waits = report(list2, lines2, { billShares: null });
  check('10p then the bill waits, with the reason; no usual share is shown for it, and the other bill counts', [9001, 9002].every(n => freight(waits, n) === null) && freight(waits, 9003) === 3300 && waits.unallocated.some(one => one.bill === 'TEST 1' && one.amount === 6375 && /could not be read/.test(one.why)), [waits.unallocated, freight(waits, 9001), freight(waits, 9003)]);
  check('10q NextTrade: its share is unknown, never the whole bill', same(costs([nt(9001)], list2, { billShares: null })[0].map(one => [one.amount_cents, one.share_of_cents]), [[null, 637500]]));

  console.log('11. The box on the screen');
  const say = answers => { const sent = []; const api = body => { sent.push(body); const one = answers[body.action]; return Promise.resolve(typeof one === 'function' ? one(body) : one); }; api.sent = sent; return api; };
  const orderRows = (list, more) => R.ordersOnBill(list, rows).map(one => ({ ...one, other_bills: [], ...more }));
  const wait = async ui => { for (let i = 0; i < 6; i++) { await new Promise(done => setTimeout(done, 0)); await ui.settle(); } };
  let changed = null;
  let api = say({ bill_orders: { ok: true, orders: orderRows('1002-9001'), proposals: R.proposeOrders(bill(1), rows).slice(0, 1).map(one => ({ ...one, other_bills: [] })), lines: lines2, both: false, saved: null } });
  let ui = mount(React.createElement(Box, { api, bill: bill(1, { total_amount: '3150' }), mode: 'edit', canManage: true, onChange: value => { changed = value; } })); await wait(ui);
  check('11a the lowered total: the words and one button that puts the amount back and adds the release', /Keep the whole amount and add the other release, 1002-9002/.test(ui.text()), ui.text());
  ui.press(ui.button('Put back $6,375.00 and add 1002-9002'));
  check('11b the button fills the form; nothing is saved by itself', same(changed, { release_number: '1002-9001, 1002-9002', total_amount: '6375' }) && api.sent.every(body => body.action === 'bill_orders'), [changed, api.sent]);
  api = say({ bill_orders: { ok: true, orders: orderRows('1002-9001, 1002-9002'), proposals: [], lines: lines2, both: false, saved: null }, save_bill_shares: { ok: true, saved: { shares: { 10029001: 400000, 10029002: 237500 } } } });
  ui = mount(React.createElement(Box, { api, bill: bill(1, { release_number: '1002-9001, 1002-9002' }), mode: 'card', canManage: true, onAdded: () => {} })); await wait(ui);
  check('11c the card: two orders with customer, container, estimate and share, and the three sums', ['This bill is for 2 releases', 'Sample Buyer 1', 'TSTU1000022', '$3,187.50', '$6,300.00', '$6,375.00', '$75.00'].every(one => ui.text().includes(one)), ui.text());
  const field = name => ui.all(node => node.type === 'input' && node.props['aria-label'] === name)[0];
  ui.press(ui.button('Change the shares')); ui.type(field('Share of 1002-9001'), '4000');
  check('11d while the shares do not add up the button is grey and the words say what is wrong', /812\.50 too much/.test(ui.text()) && ui.button('Save the shares').props.disabled === true, ui.text());
  ui.type(field('Share of 1002-9002'), '2375'); ui.press(ui.button('Save the shares')); await wait(ui);
  check('11e then they are saved as typed', same(api.sent[api.sent.length - 1], { action: 'save_bill_shares', id: id(1), shares: { 10029001: '4000', 10029002: '2375' } }) && ui.text().includes('$4,000.00') && ui.text().includes('Typed by a person'), [api.sent, ui.text()]);
  const offer = R.proposeOrders(bill(1), rows).map(one => ({ ...one, other_bills: [] })); let answered = null;
  api = say({ bill_orders: { ok: true, orders: orderRows('1002-9001'), proposals: offer, lines: lines2, both: false, saved: null }, add_bill_releases: { ok: true, release_number: '1002-9001, 1002-9002' } });
  ui = mount(React.createElement(Box, { api, bill: bill(1), mode: 'validate', canManage: true, onAdded: value => { answered = value; } })); await wait(ui);
  check('11f in Validate: the bill is above the estimate and the orders on the booking are asked about, one button each and one for all', /Is this bill for these orders too\?/.test(ui.text()) && !!ui.button('Add 1002-9002') && !!ui.button('Add all 3'), ui.text());
  ui.press(ui.button('Add 1002-9002')); await wait(ui);
  check('11g the button saves that one release, with the number the person was looking at', same(api.sent[1], { action: 'add_bill_releases', id: id(1), releases: ['1002-9002'], expected: '1002-9001' }) && answered && answered.ok, api.sent);
  api = say({ bill_orders: { ok: true, orders: orderRows('1002-9001'), proposals: offer, lines: lines2, both: false, saved: null } });
  ui = mount(React.createElement(Box, { api, bill: bill(1, { validation_status: 'validated' }), mode: 'card', canManage: true })); await wait(ui);
  check('11h a validated bill for one order asks nothing and reads nothing', ui.text() === '' && api.sent.length === 0, ui.text());
  api = say({ bill_orders: body => ({ ok: true, orders: orderRows(body.bill.release_number), proposals: [], lines: [], both: false, saved: null }) });
  ui = mount(React.createElement(Box, { api, bill: bill(1, { other_reference: null, total_amount: '3100' }), mode: 'edit', canManage: true, onChange: value => { changed = value; } })); await wait(ui);
  ui.type(ui.all(node => node.type === 'input' && node.props.placeholder === 'Release number')[0], '1002-9005');
  ui.all(node => node.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  check('11i a release typed by hand is added to the ones already there', same(changed, { release_number: '1002-9001, 1002-9005' }), changed);
  api = say({ bill_orders: { ok: true, orders: orderRows('1002-9001, 1002-9002'), proposals: [], lines: lines2, both: false, saved: null } });
  ui = mount(React.createElement(Box, { api, bill: bill(1, { release_number: '1002-9001, 1002-9002' }), mode: 'card', canManage: false })); await wait(ui);
  check('11j a person who may only look has no button to change the shares', ui.text().includes('$3,187.50') && !ui.text().includes('Change the shares'), ui.text());
  api = say({ bill_orders: { ok: false, error: 'The Warehouse orders could not be read. Try again in a moment.' } });
  ui = mount(React.createElement(Box, { api, bill: bill(1, { release_number: '1002-9001, 1002-9002' }), mode: 'edit', canManage: true, onChange: () => {} })); await wait(ui);
  check('11k orders that cannot be read are an error, never "no such order"', /could not be read/.test(ui.text()) && !/Not in the Warehouse orders/.test(ui.text()), ui.text());
  api = say({ bill_orders: { ok: true, orders: orderRows('1002-9005'), proposals: [], lines: [], both: false, saved: null } });
  ui = mount(React.createElement(Box, { api, bill: bill(1, { release_number: '1002-9005', other_reference: null, total_amount: 3500 }), mode: 'card', canManage: true })); await wait(ui);
  check('11l a bill for one order with nothing to ask has no extra box on its card', ui.text().trim() === '', ui.text());

  console.log('12. Validate now, on a wire');
  seed([bill(1, { attachment_path: null })], lines2);
  const { ValidateInline } = require(path.join(root, 'src/components/WirePackagesPanel.jsx'));
  ui = mount(React.createElement(ValidateInline, { billId: id(1), total: 6375, label: 'TEST 1', dir: 'outbound', btype: 'shipping', userId: 'u1', canValidate: true }));
  ui.press(ui.button(/Validate now/)); for (let i = 0; i < 8; i++) await wait(ui);
  check('12a the same box stands in the window, with the question about the other orders', /This bill is for 1 release/.test(ui.text()) && !!ui.button('Add 1002-9002') && /\+\$3,275\.00/.test(ui.text()), ui.text().slice(0, 900));
  ui.press(ui.button('Add 1002-9002')); for (let i = 0; i < 10; i++) await wait(ui);
  check('12b after adding it the window compares again: 75.00 above, not 3,275.00', kept(1).release_number === '1002-9001, 1002-9002' && /This bill is for 2 releases/.test(ui.text()) && /\+\$75\.00/.test(ui.text()) && !/3,275\.00/.test(ui.text()), [kept(1).release_number, ui.text().slice(0, 1200), hubCalls]);

  console.log('\n' + pass + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });

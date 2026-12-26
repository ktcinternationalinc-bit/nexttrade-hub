// v55.83-AKW (Max 26 Dec 2026: "put the order number as the invoice number for Canadian orders ... if they don't have an American number").
// A shipped Canadian order (1001-) without an America number is not asked for one: not in the checklist, not in the Work Feed, not for
// closing, not in the grades. Every other order is asked exactly as before. Real modules (sucrase), made-up orders only (the repo is public).
// Run: node __tests__/test-v55-83-akw-canada-no-number-asked.js
require('sucrase/register');
var path = require('path'); var root = path.join(__dirname, '..');
var pass = 0; var fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ FAIL: ' + name + (info === undefined ? '' : '  ' + JSON.stringify(info).substring(0, 700))); } }
var L = require(path.join(root, 'src/lib/order-lifecycle.js'));
var NM = require(path.join(root, 'src/lib/order-next-move.js'));
var OI = require(path.join(root, 'src/lib/order-open-items.js'));
var W = require(path.join(root, 'src/lib/order-work-feed.js'));
var T = require(path.join(root, 'src/lib/work-feed-tasks.js'));
var F = require(path.join(root, 'src/lib/work-order-facts.js'));
var NOW = Date.parse('2026-12-26T18:30:00Z'); var KEY = 'america_reference';

function sip(ref, more) {
  return Object.assign({ freight_forwarder: 'Example FF', best_rate_received: 'yes', shipping_line: 'Example Line', booking_completed: 'yes', booking_number: 'BK1', erd: '2026-12-01',
    sailing_date: '2026-12-20', truker_name: 'Example Trucking', trucker_quote: '500', release_notes: 'yes', america_reference: ref, arrival_date: '2027-01-10',
    shipping_doc_type: 'swb', order_payment_type: 'non_bank', load_date: '2026-12-10 09:00:00', load_time_known: 1 }, more || {});
}
// the warehouse lists its blank boxes: the America number, and one other box that is really open
function run(o, row, listed) {
  var order = Object.assign({ id: 9001, release_number: '1001-9001', customer_name: 'Example customer', country: 'United States', status: 'shipped', shipped_date: '2026-12-11', created_at: '2026-12-01 09:00:00' }, o);
  var rows = { preload: { deposit_received: 'yes', deposit_amount: '1000' }, shipped: { item_shipped_scanned_out: 'yes' } };
  if (row !== null) { rows.shipping_in_process = row === undefined ? sip('') : row; }
  order.open_items = listed || [{ stage: 'shipping_in_process', key: KEY, label: 'America Reference Number' }];
  var ev = L.evaluateOrder({ order: order, rows: rows, history: [], invoices: [] }, NOW);
  ev.links = { nextrade: 'https://qa.example.test/admin/orders/edit-order/9001' };
  ev.next_move = NM.nextMove(ev, rows, {});
  ev.mirror = OI.openByStage(order, { rows: rows, items: ev.items, stage_fields: false });
  ev.open_by_stage = OI.openByStage(order, { rows: rows, items: ev.items, stage_fields: true });
  ev.list = ev.items.filter(function (i) { return i.key === KEY; })[0];
  ev.asked = { checklist: ev.outstanding.some(function (i) { return i.key === KEY; }), move: ev.next_move.earlier_open.concat(ev.next_move.needs.filter(function (i) { return NM.isOpenState(i.state); })).some(function (i) { return i.key === KEY; }),
    warehouse: ev.open_by_stage.items.some(function (i) { return i.key === KEY; }), mirror: ev.mirror.items.some(function (i) { return i.key === KEY; }),
    closing: ev.closure.missing.some(function (m) { return /America Reference/.test(m); }) };
  return ev;
}
function none(ev) { return Object.keys(ev.asked).every(function (k) { return ev.asked[k] === false; }); }
function all(ev) { return Object.keys(ev.asked).every(function (k) { return ev.asked[k] === true; }); }
function feedText(ev) { return JSON.stringify(W.orderWorkFeed([ev], { source: 'nextrade-staging', taskKeys: T.ORDER_FEED_KEYS.slice(), checks: [], archived: function () { return false; }, invoiceReviewed: function () { return true; }, now: NOW }).tasks); }

var ca = run();
check('01 a shipped 1001- order without a number is asked for it nowhere: checklist, next step, warehouse list, the Hub’s own list, closing', none(ca), ca.asked);
check('02 the checklist says why', ca.list.applies === false && ca.list.status === 'na' && ca.list.why === L.OWN_NUMBER_WHY && /order number/.test(ca.list.why), ca.list);
check('03 the Work Feed does not write the box', feedText(ca).indexOf('America Reference') < 0);
check('04 the grades count no open box for it', F.orangeValue(ca.open_by_stage) === '0', F.orangeValue(ca.open_by_stage));
['post_loading_documentation', 'end_stage', 'closed'].forEach(function (st, i) { var e = run({ status: st }); check('05.' + (i + 1) + ' the same in ' + st, e.list.applies === false && !e.asked.checklist && !e.asked.move && !e.asked.mirror && !e.asked.closing && (st === 'closed' || !e.asked.warehouse), e.asked); });
check('06 an order shipped in one step has no Shipping In Process row at all: not asked either', none(run({}, null)));

var both = run({}, sip('', { booking_number: '' }), [{ stage: 'shipping_in_process', key: 'booking_number', label: 'Booking Number' }, { stage: 'shipping_in_process', key: KEY, label: 'America Reference Number' }]);
check('07 the other open boxes are asked for as before', none(both) && both.open_by_stage.items.some(function (i) { return i.key === 'booking_number'; }) && both.outstanding.some(function (i) { return i.key === 'booking_number'; }) && F.orangeValue(both.open_by_stage) === '1' && feedText(both).indexOf('Booking Number') > 0, both.open_by_stage.items);

var us = run({ release_number: '1002-9001' });
check('08 a Houston order (1002-) is asked everywhere, as before', all(us) && F.orangeValue(us.open_by_stage) === '1' && feedText(us).indexOf('America Reference') > 0, us.asked);
var early = run({ status: 'shipping_in_process', shipped_date: null });
check('09 a 1001- order that is not shipped yet still waits for its number', early.list.applies === true && early.list.status === 'missing' && early.asked.checklist && early.asked.warehouse, early.asked);
var has = run({}, sip('9901'), []);
check('10 a number that is there is done, not “not needed”', has.list.applies === true && has.list.status === 'done' && none(has), has.list);
check('11 only the start of the release decides: 11001-9001, 1001 9001 and a blank release are asked', ['11001-9001', '1001 9001', '', null].every(function (r) { return run({ release_number: r }).asked.checklist; }));
check('12 a cancelled order is not touched by the rule', L.usesOwnNumber({ release_number: '1001-9001', status: 'cancelled' }, {}) === false);
var cd = run({ canada_domestic: 1 });
check('13 an order with “Canada domestic” on keeps its own reason', cd.list.applies === false && cd.list.why === L.CANADA_DOMESTIC_WHY && !cd.asked.checklist, cd.list);
check('14 the shared lists are not changed in place', (function () { var list = [{ stage: 'shipping_in_process', key: KEY, label: 'America Reference Number' }]; run({}, undefined, list); return list.length === 1; })());

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

// Max 26 Dec 2026: "if they're ticked for Canada, then you can use the release number as the America reference number. Okay, only for the Canada
// ticked numbers." A ticked ("Canada domestic") order is asked for its America number nowhere. An order that is not ticked is asked, and the
// line says where the tick is. This takes back AKW, which let every shipped 1001- order go. Real modules (sucrase), made-up orders only.
// Run: node __tests__/test-canada-ticked-only.js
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

var HINT = 'Canada domestic'; var WHERE = ' (' + L.TICK_WORDS + ')';
function boxes(ev) { return ev.open_by_stage.items.concat(ev.mirror.items).filter(function (i) { return i.key === KEY; }).map(function (i) { return i.label; }); }

var cd = run({ canada_domestic: 1 }, undefined, []);
check('01 a ticked order is asked for its America number nowhere: checklist, next step, warehouse list, the Hub’s own list, closing', none(cd) && cd.list.applies === false && cd.list.why === L.CANADA_DOMESTIC_WHY, cd.asked);
[1, '1', true, 'yes'].forEach(function (t, i) { check('02.' + (i + 1) + ' however the tick is written: ' + JSON.stringify(t), none(run({ canada_domestic: t }, undefined, []))); });
check('03 the Work Feed and the grades do not count it on a ticked order', feedText(cd).indexOf('America Reference') < 0 && F.orangeValue(cd.open_by_stage) === '0', F.orangeValue(cd.open_by_stage));

[undefined, null, 0, '0', false, 'no'].forEach(function (t, i) { var e = run({ canada_domestic: t }); check('04.' + (i + 1) + ' not ticked (' + JSON.stringify(t) + '): asked everywhere, as before AKW', all(e) && e.list.applies === true && e.list.status === 'missing' && F.orangeValue(e.open_by_stage) === '1', e.asked); });
['Ghana', 'United States', ''].forEach(function (c, i) { check('05.' + (i + 1) + ' shipped from Canada to ' + (c || 'a blank country') + ', not ticked: asked', all(run({ country: c }))); });
var ca = run();
check('06 the line says where the tick is, and that nobody types in the box', L.TICK_WORDS.indexOf(HINT) > 0 && /nobody types in this box/.test(L.TICK_WORDS) && ca.list.why === L.TICK_WORDS && boxes(ca).length === 2 && boxes(ca).every(function (l) { return l === 'America Reference Number' + WHERE; }), boxes(ca));
check('07 the Work Feed shows it too', feedText(ca).indexOf(HINT) > 0);
check('08 the next step shows it', ca.next_move.earlier_open.concat(ca.next_move.needs).some(function (i) { return i.key === KEY && i.why === L.TICK_WORDS; }));
check('09 an order shipped in one step has no Shipping In Process row at all: the same', all(run({}, null)) && run({}, null).list.why === L.TICK_WORDS);
['post_loading_documentation', 'end_stage'].forEach(function (st, i) { var e = run({ status: st }); check('10.' + (i + 1) + ' the same in ' + st, e.asked.checklist && e.list.why === L.TICK_WORDS, e.asked); });

var both = run({}, sip('', { booking_number: '' }), [{ stage: 'shipping_in_process', key: 'booking_number', label: 'Booking Number' }, { stage: 'shipping_in_process', key: KEY, label: 'America Reference Number' }]);
check('11 the words stand only beside the America number', both.open_by_stage.items.filter(function (i) { return i.label.indexOf(HINT) >= 0; }).length === 1 && both.open_by_stage.items.some(function (i) { return i.label === 'Booking Number'; }) && F.orangeValue(both.open_by_stage) === '2', both.open_by_stage.items);
function plain(e) { return !e.list.why && boxes(e).every(function (l) { return l === 'America Reference Number'; }); }
check('12 no such words on a Houston order (1002-): the tick is only for the CANADA warehouse', all(run({ release_number: '1002-9001' })) && plain(run({ release_number: '1002-9001' })));
check('13 none before it ships: the number still comes by itself', plain(run({ status: 'shipping_in_process', shipped_date: null })));
check('14 none on a closed order: its tick cannot be changed any more', plain(run({ status: 'closed' })) && L.needsCanadaTick({ release_number: '1001-9001', status: 'cancelled' }, {}) === false);
var has = run({}, sip('9901'), []);
check('15 a number that is there is done', has.list.applies === true && has.list.status === 'done' && none(has) && plain(has), has.list);
check('16 only the start of the release decides', ['11001-9001', '1001 9001', '', null].every(function (r) { return L.needsCanadaTick({ release_number: r, status: 'shipped' }, {}) === false; }));
check('17 the lists of the Warehouse are not changed in place', (function () { var list = [{ stage: 'shipping_in_process', key: KEY, label: 'America Reference Number' }]; run({}, undefined, list); return list[0].label === 'America Reference Number'; })());

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

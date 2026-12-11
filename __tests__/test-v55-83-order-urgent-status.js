// v55.83 (Max 11 Dec 2026, order-stages notes 6 + 7 — "YES FOR THIS>> BUILD THIS NOW>"): urgent order-status items in the Work Feed.
//   6a  a load date is in and Pre-load / Shipping In Process is still open → one load-date item naming the stage(s) and the exact fields;
//       urgent once the load date has come (or the 30-hour rule is missed); also when the load date has come and the order is not Shipped
//   6b  shipped, but fields still open from Shipping In Process through End Stage → "shipped on <date> — still open: …"
//   Canada domestic (warehouse switch): only Customer Email and all paperwork + Final Payment count; no 6a / 6b items
//   The warehouse's own open_items list wins when its copy sends it; without it the Hub's mirror is used.
// Real modules (sucrase), made-up releases only (the repo is public). Run: node __tests__/test-v55-83-order-urgent-status.js
require('sucrase/register');
var fs = require('fs'); var path = require('path');
var root = path.join(__dirname, '..');
var pass = 0; var fail = 0;
function check(name, ok, info) {
  if (ok) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ FAIL: ' + name + (info === undefined ? '' : '  ' + JSON.stringify(info).substring(0, 900))); }
}

var L = require(path.join(root, 'src/lib/order-lifecycle.js'));
var NM = require(path.join(root, 'src/lib/order-next-move.js'));
var OI = require(path.join(root, 'src/lib/order-open-items.js'));
var W = require(path.join(root, 'src/lib/order-work-feed.js'));
var T = require(path.join(root, 'src/lib/work-feed-tasks.js'));

var NOW = Date.parse('2026-12-11T17:00:00Z'); // 12:00 PM in New York
var SOURCE = 'nextrade-staging';
var PAGE = 'https://qa.nextrade-staging.com/admin/orders/edit-order/';
var ALL_KEYS = T.ORDER_FEED_KEYS.slice();

// a Shipping In Process row with every field filled (the load date is set per test)
function fullSip(load) {
  return { freight_forwarder: 'Example FF', best_rate_received: 'yes', shipping_line: 'Example Line', booking_completed: 'yes', booking_number: 'BK1', erd: '2026-12-01',
    sailing_date: '2026-12-20', truker_name: 'Example Trucking', trucker_quote: '500', release_notes: 'yes', america_reference: 'AR1', arrival_date: '2027-01-10',
    shipping_doc_type: 'swb', order_payment_type: 'non_bank', load_date: load, load_time_known: 1, updated_at: '2026-12-01 09:00:00' };
}
var FULL_PRE = { deposit_received: 'yes', deposit_amount: '1000' };
// fx = { untracked: fields this warehouse copy does not have, stage_fields: the feed's capabilities.order_stage_fields (default true, as staging) }
function evalOf(o, rows, fx) {
  var x = fx || {}; var un = x.untracked || {};
  var order = Object.assign({ customer_name: 'Fixture customer', country: 'United States', created_at: '2026-12-01 09:00:00' }, o);
  var ev = L.evaluateOrder({ order: order, rows: rows || {}, history: [], invoices: [], untracked: un }, NOW);
  ev.links = { nextrade: PAGE + order.id };
  ev.next_move = NM.nextMove(ev, rows || {}, { untracked: un, obsolete: false });
  ev.open_by_stage = OI.openByStage(order, { rows: rows || {}, items: ev.items, untracked: un, obsolete: false, stage_fields: x.stage_fields !== false });
  return ev;
}
function WOI(o) { return OI.warehouseOpenItems(o, true); }
function OBS(o, c) { return OI.openByStage(o, Object.assign({ stage_fields: true }, c)); }
function feed(evs, opts) {
  var o = opts || {};
  return W.orderWorkFeed(evs, { source: SOURCE, taskKeys: o.taskKeys || ALL_KEYS, checks: o.checks || [], archived: function () { return false; }, invoiceReviewed: function () { return true; }, now: NOW });
}
function item(res, task, release) { return res.tasks.filter(function (t) { return t.key === task + ':' + SOURCE + ':' + t.target.id + ':' + encodeURIComponent(release); })[0] || null; }

// ════ 1. Canada domestic + the warehouse list ════
check('01: Canada domestic switch: true / 1 / "1" / "true" / "yes" are on; false / 0 / blank / absent (an older warehouse copy) are off',
  [true, 1, '1', 'true', 'yes'].every(function (v) { return L.canadaDomestic({ canada_domestic: v }); }) && [false, 0, '0', '', null, undefined, 'no'].every(function (v) { return !L.canadaDomestic({ canada_domestic: v }); }) && !L.canadaDomestic({}) && !L.canadaDomestic(null));
var wl = WOI({ status: 'shipped', open_items: [{ stage: 'end_stage', key: 'final_payment', label: 'Final Payment' }, { stage: 'shipping_in_process', key: 'booking_number', label: 'Booking Number', section: 'shipping_in_process' },
  { stage: 'nonsense', key: 'x', label: 'X' }, { stage: 'post_loading_documentation', key: 'aes_itn', label: 'AES ITN', section: 'order_details' }, { stage: 'end_stage', key: 'final_payment', label: 'Final Payment again' },
  { stage: 'preload', key: 'deposit_received', label: 'Deposit Received', section: 'somewhere' }, null, 'text', { stage: 'end_stage' }] });
check('02: the warehouse list is cleaned: known stages only, one entry per key, sorted by stage, a bonded field keeps its order-details section, an unknown section → the form that has the column',
  JSON.stringify(wl) === JSON.stringify([{ stage: 'preload', key: 'deposit_received', label: 'Deposit Received', section: 'preload' }, { stage: 'shipping_in_process', key: 'booking_number', label: 'Booking Number', section: 'shipping_in_process' },
    { stage: 'post_loading_documentation', key: 'aes_itn', label: 'AES ITN', section: 'order_details' }, { stage: 'end_stage', key: 'final_payment', label: 'Final Payment', section: 'end_stage' }]), wl);
var wb = WOI({ status: 'shipped', open_items: [{ stage: 'shipping_in_process', key: 'trucker_bond_number', label: 'Trucker Bond #' }, { stage: 'end_stage', key: 'shipping_doc_type', label: 'Shipping document type (set it in Shipping In Process)' },
  { stage: 'preload', key: 'customer_id', label: 'Customer' }, { stage: 'shipped', key: 'shipped_date', label: 'Shipped Date' }, { stage: 'shipped', key: 'item_shipped_scanned_out', label: 'Items Shipped and Scanned Out' },
  { stage: 'post_loading_documentation', key: 'signed_off_at', label: 'Sign-off Date' }, { stage: 'post_loading_documentation', key: 'aes_itn', label: 'AES ITN', section: 'end_stage' }] });
var sec = {}; wb.forEach(function (i) { sec[i.key] = i.section; });
check('02b: warehouse session 11 Dec — a field sent WITHOUT a section opens where it is really entered: bonded / sign-off details and the customer → order details at the top; the shipped date → the Shipped form (warehouse, 11 Dec); the End Stage document-type item → Shipping In Process; a form column → its form; a section the warehouse sends wins',
  sec.trucker_bond_number === 'order_details' && sec.shipping_doc_type === 'shipping_in_process' && sec.customer_id === 'order_details' && sec.shipped_date === 'shipped' && sec.item_shipped_scanned_out === 'shipped'
  && sec.signed_off_at === 'order_details' && sec.aes_itn === 'end_stage', sec);
check('03: not sent (absent / null / not a list), or the feed does not say order_stage_fields = true, or a closed / cancelled / draft order (the warehouse sends [] = not listed) → null (the Hub uses its mirror); an order status the Hub does not know (e.g. an old “read”) → null, never “nothing open”; an empty list on a known status → [] (nothing open)',
  WOI({ status: 'shipped' }) === null && WOI({ status: 'shipped', open_items: null }) === null && WOI({ status: 'shipped', open_items: 'x' }) === null
  && WOI({ status: 'read', open_items: [] }) === null && JSON.stringify(WOI({ status: 'shipped', open_items: [] })) === '[]'
  && OBS({ id: 1, status: 'read', open_items: [], country: 'United States', customer_name: 'X' }, { rows: {} }).source === 'hub'
  && OI.warehouseOpenItems({ status: 'shipped', open_items: [] }) === null && OI.warehouseOpenItems({ status: 'shipped', open_items: [] }, false) === null
  && WOI({ status: 'pending', is_draft: 1, open_items: [] }) === null && WOI({ status: 'closed', open_items: [] }) === null && WOI({ status: 'cancelled', open_items: [] }) === null && WOI({ status: 'draft', open_items: [] }) === null
  && OI.openByStage({ id: 1, status: 'shipped', open_items: [], country: 'United States', customer_name: 'X' }, { rows: {} }).source === 'hub');
var ob1 = OBS({ id: 1, status: 'post_loading_documentation', open_items: [{ stage: 'shipping_in_process', key: 'booking_number', label: 'Booking No. (warehouse words)' }] }, { rows: {} });
var ob2 = OBS({ id: 1, status: 'shipping_in_process', customer_name: 'Fixture customer', country: 'United States' }, { rows: { shipping_in_process: fullSip('2026-12-13 14:00:00') }, items: [] });
check('04: the warehouse list wins when sent (its own words); without it the Hub mirror lists what is open, stage by stage',
  ob1.source === 'warehouse' && ob1.items.length === 1 && ob1.items[0].label === 'Booking No. (warehouse words)'
  && ob2.source === 'hub' && ob2.items.some(function (i) { return i.stage === 'preload' && i.key === 'deposit_received'; }) && !ob2.items.some(function (i) { return i.stage === 'shipping_in_process'; })
  && ob2.items.some(function (i) { return i.stage === 'end_stage' && i.key === 'final_payment'; }), [ob1, ob2.items.map(function (i) { return i.stage + ':' + i.key; })]);
var ob1b = OBS({ id: 1, status: 'shipping_in_process', country: 'United States', customer_name: 'X', open_items: [{ stage: 'shipping_in_process', key: 'booking_number', label: 'Booking Number' }, { stage: 'shipped', key: 'item_shipped_scanned_out', label: 'Items Shipped and Scanned Out' }] },
  { rows: { post_loading_documentation: { pre_shipping_docs: 'yes', final_doc_submitted_to_ff: 'yes', customer_email_all_paper_work: 'yes', ktc_report_sent: 'yes' } } });
check('04b: before Shipped the warehouse lists Pre-load, Shipping In Process and Shipped only — Post Load / End Stage come from the Hub mirror (their absence is not “done”); the warehouse’s own items are kept as sent',
  ob1b.source === 'warehouse+hub' && ob1b.items.slice(0, 2).map(function (i) { return i.key; }).join() === 'booking_number,item_shipped_scanned_out'
  && !ob1b.items.some(function (i) { return i.stage === 'post_loading_documentation'; }) && ob1b.items.some(function (i) { return i.stage === 'end_stage' && i.key === 'final_payment'; })
  && !ob1b.items.some(function (i) { return i.stage === 'shipping_in_process' && i.key !== 'booking_number'; }), ob1b.items.map(function (i) { return i.stage + ':' + i.key; }));
var ob3 = OBS({ id: 1, status: 'shipping_in_process', canada_domestic: 1 }, { rows: {}, items: [] });
var ob4 = OBS({ id: 1, status: 'end_stage', canada_domestic: true, open_items: [{ stage: 'post_loading_documentation', key: 'customer_email_all_paper_work', label: 'Customer Email and all paperwork completed' }, { stage: 'end_stage', key: 'final_payment', label: 'Final Payment' }] }, { rows: {} });
check('05: Canada domestic: the Hub mirror lists only the Shipped step, Customer Email and all paperwork and Final Payment; the warehouse list (which already leaves the rest out) is used as sent',
  ob3.canada_domestic === true && ob3.items.map(function (i) { return i.key; }).sort().join() === 'customer_email_all_paper_work,final_payment,item_shipped_scanned_out,shipped_date'
  && ob4.source === 'warehouse' && ob4.canada_domestic === true && ob4.items.map(function (i) { return i.key; }).join() === 'customer_email_all_paper_work,final_payment', [ob3.items, ob4.items]);

// ════ 2. Canada domestic in the Hub's two checklists ════
var cdOrder = { id: 5, status: 'shipped', canada_domestic: true, warehouse_name: 'usa', is_bonded_order: 1, country: 'Egypt' };
var sipC = NM.stageChecklist('shipping_in_process', { order: cdOrder, rows: {} });
var postC = NM.stageChecklist('post_loading_documentation', { order: cdOrder, rows: {} });
var endC = NM.stageChecklist('end_stage', { order: cdOrder, rows: {} });
check('06: Orders screen (Now → Next): on a Canada domestic order every Shipping In Process field is N/A “not needed: Canada domestic order”; the bonded details are not asked for',
  sipC.length > 5 && sipC.every(function (i) { return i.state === 'na' && i.why === 'not needed: Canada domestic order'; }) && !sipC.concat(postC).some(function (i) { return i.state === 'not_sent'; }), sipC.filter(function (i) { return i.state !== 'na'; }));
var shpC = NM.stageChecklist('shipped', { order: cdOrder, rows: {} });
check('07: … Post Load keeps only “Customer Email and all paperwork completed”, End Stage only “Final Payment”; the Shipped step (scan-out, shipped date) stays needed', shpC.length === 2 && shpC.every(function (i) { return i.state !== 'na'; }) && postC.filter(function (i) { return i.state !== 'na'; }).map(function (i) { return i.key; }).join() === 'customer_email_all_paper_work'
  && endC.filter(function (i) { return i.state !== 'na'; }).map(function (i) { return i.key; }).join() === 'final_payment', [postC, endC]);
var nmC = NM.nextMove({ order: cdOrder, items: [] }, {}, {});
check('08: the Now → Next answer says it is a Canada domestic order (the screen shows one line)', nmC.canada_domestic === true && NM.nextMove({ order: { status: 'shipped' }, items: [] }, {}, {}).canada_domestic === false);
var riC = L.requirementItems({ order: cdOrder, rows: {}, deposit: { status: 'missing' }, invoice: { state: 'awaiting' } });
var applying = riC.filter(function (i) { return i.applies; }).map(function (i) { return i.key; }).sort().join();
check('09: the Hub checklist on a Canada domestic order: only the two warehouse fields and the Shipped step apply, plus the Hub’s own deposit and KTC invoice checks (unchanged)',
  applying === 'customer_email_all_paper_work,deposit,final_payment,item_shipped_scanned_out,ktc_invoice_created,shipped_date' && riC.filter(function (i) { return i.key === 'booking_number'; })[0].why === 'not needed: Canada domestic order', applying);
var riN = L.requirementItems({ order: { id: 6, status: 'shipped', country: 'United States' }, rows: {}, deposit: { status: 'missing' }, invoice: { state: 'awaiting' } });
check('10: an order without the switch keeps every field', riN.filter(function (i) { return i.applies; }).length > 20);

// ════ 3. 6a — the load-date item ════
var sipOpen = { load_date: '2026-12-13 14:00:00', load_time_known: 1, freight_forwarder: 'Example FF', updated_at: '2026-12-01 09:00:00' };
var evFuture = evalOf({ id: 21, status: 'shipping_in_process', release_number: '1002-9201' }, { preload: FULL_PRE, shipping_in_process: sipOpen });
var rF = feed([evFuture]); var f21 = item(rF, 'order_load_stage', '1002-9201');
check('11: note 7 — a load date still in the future with Shipping In Process open: the item is there from the day the date is entered, NOT urgent, and names the stage and the exact fields',
  !!f21 && f21.stuck === false && /^Release 1002-9201 — load date 13 Dec 2026, 2:00 PM, and Shipping In Process is not completed: Best Rate Received, Shipping Line, Booking Completed, ERD, Sailing Date, Trucker Name, Trucker Quote, Release Notes Submitted, Booking Number, America Reference Number, Arrival Date, Shipping document type \(Original BL \/ SWB\), Order \/ payment type \(CAD \/ Non-bank\)\.$/.test(f21.issue), f21);
check('12: … Fix in Nextrade opens Shipping In Process; the last step says to do it before the load date',
  f21.fix && f21.fix.href === PAGE + '21#shipping_in_process_status_submission' && /^Press “Fix in Nextrade → Shipping In Process ↗”/.test(f21.steps[0]) && /\. Then press Submit\.$/.test(f21.steps[1]) && f21.steps[2] === 'Do this before the load date.', f21 && f21.steps);
var evPast = evalOf({ id: 22, status: 'shipping_in_process', release_number: '1002-9202' }, { preload: FULL_PRE, shipping_in_process: Object.assign({}, sipOpen, { load_date: '2026-12-10 09:00:00' }) });
var f22 = item(feed([evPast]), 'order_load_stage', '1002-9202');
check('13: 6a — the order is AT Shipping In Process, the load date has passed and fields are open: URGENT, “has passed”, the step says to update the status now',
  !!f22 && f22.stuck === true && /^Release 1002-9202 — load date 10 Dec 2026, 9:00 AM has passed, and Shipping In Process is not completed: Best Rate Received/.test(f22.issue) && /bring the order status up to date in Nextrade now/.test(f22.steps[2]), f22);
var evPre = evalOf({ id: 23, status: 'preload', release_number: '1002-9203' }, { preload: { deposit_received: 'no' }, shipping_in_process: Object.assign({}, sipOpen, { load_date: '2026-12-10 09:00:00' }) });
var r23 = feed([evPre]); var f23 = item(r23, 'order_load_stage', '1002-9203');
check('14: both stages open: “Pre-Load Ready and Shipping In Process are not completed: Pre-Load Ready — Deposit Received (answered “no”); Shipping In Process — …”; Fix opens Pre-Load Ready (the earliest)',
  !!f23 && /Pre-Load Ready and Shipping In Process are not completed: Pre-Load Ready — Deposit Received \(answered “no”\); Shipping In Process — Best Rate Received/.test(f23.issue) && f23.fix.href === PAGE + '23#preload_status_submission', f23);
check('15: the same order is listed once: no separate Pre-load item while the load-date item names the fields', !item(r23, 'order_preload', '1002-9203'));
var r23b = feed([evPre], { taskKeys: ['order_preload'] }); var p23 = item(r23b, 'order_preload', '1002-9203');
check('16: … but a person who only has the Pre-load task still gets the Pre-load item (nothing disappears for them)', !!p23 && /needs items before Shipping In Process/.test(p23.issue), r23b.tasks);
var evDone = evalOf({ id: 24, status: 'shipping_in_process', release_number: '1002-9204' }, { preload: FULL_PRE, shipping_in_process: fullSip('2026-12-10 09:00:00') });
var f24 = item(feed([evDone]), 'order_load_stage', '1002-9204');
check('17: 6a — both stages complete, the load date has passed, the order is not marked Shipped: URGENT, names what Shipped still needs, Fix opens the Shipped form (where both are submitted)',
  !!f24 && f24.stuck === true && f24.issue === 'Release 1002-9204 — load date 10 Dec 2026, 9:00 AM has passed, and the order is not marked Shipped yet (still open: Items Shipped and Scanned Out, Shipped Date).'
  && f24.fix.href === PAGE + '24#shipped_status_submission' && /^Press “Fix in Nextrade → Shipped ↗”/.test(f24.steps[0]), f24);
var evDoneFuture = evalOf({ id: 25, status: 'shipping_in_process', release_number: '1002-9205' }, { preload: FULL_PRE, shipping_in_process: fullSip('2026-12-13 14:00:00') });
var k25 = 'order_load_stage:' + SOURCE + ':25:1002-9205';
var r25 = feed([evDoneFuture], { checks: [k25] });
check('18: both stages complete and the load date still ahead: no item; a load-date item that was on the feed is reported fixed (Resolved)', !item(r25, 'order_load_stage', '1002-9205') && r25.resolved.indexOf(k25) >= 0, r25);
var evToday = evalOf({ id: 26, status: 'shipping_in_process', release_number: '1002-9206' }, { preload: FULL_PRE, shipping_in_process: Object.assign({}, sipOpen, { load_date: '2026-12-11', load_time_known: 0 }) });
var f26 = item(feed([evToday]), 'order_load_stage', '1002-9206');
check('19: a load date without a time that is TODAY: “load date 11 Dec 2026 is today”, urgent', !!f26 && f26.stuck === true && /^Release 1002-9206 — load date 11 Dec 2026 is today, and Shipping In Process is not completed:/.test(f26.issue), f26);
var evMissed = evalOf({ id: 27, status: 'preload', release_number: '1002-9207' }, { preload: FULL_PRE, shipping_in_process: fullSip('2026-12-12 10:00:00') });
var f27 = item(feed([evMissed]), 'order_load_stage', '1002-9207');
check('20: the 30-hour rule stays: still in Pre-load 30 hours before loading (fields complete) → the old “missed the Shipping In Process deadline” item, urgent',
  !!f27 && f27.stuck === true && f27.issue === 'Release 1002-9207 has a scheduled load but has missed the Shipping In Process deadline.' && f27.fix.href === PAGE + '27#shipping_in_process_status_submission', f27);
var evNoLoad = evalOf({ id: 28, status: 'shipping_in_process', release_number: '1002-9208' }, { preload: FULL_PRE, shipping_in_process: { freight_forwarder: 'Example FF' } });
check('21: no load date yet: no load-date item', !item(feed([evNoLoad]), 'order_load_stage', '1002-9208'));
var evWh = evalOf({ id: 29, status: 'shipping_in_process', release_number: '1002-9209', open_items: [{ stage: 'shipping_in_process', key: 'booking_number', label: 'Booking Number' }] }, { preload: FULL_PRE, shipping_in_process: sipOpen });
var f29 = item(feed([evWh]), 'order_load_stage', '1002-9209');
var evWhEmpty = evalOf({ id: 30, status: 'shipping_in_process', release_number: '1002-9210', open_items: [] }, { preload: FULL_PRE, shipping_in_process: sipOpen });
check('22: the warehouse’s own list decides when it is sent: exactly its open field; an empty list (and a future load date) → no item',
  !!f29 && /Shipping In Process is not completed: Booking Number\.$/.test(f29.issue) && !item(feed([evWhEmpty]), 'order_load_stage', '1002-9210'), f29);
var evCa = evalOf({ id: 31, status: 'shipping_in_process', release_number: '1002-9211', canada_domestic: true }, { preload: {}, shipping_in_process: Object.assign({}, sipOpen, { load_date: '2026-12-10 09:00:00' }) });
var k31 = 'order_load_stage:' + SOURCE + ':31:1002-9211';
var r31 = feed([evCa], { checks: [k31] });
check('23: Canada domestic: no load-date item (and no Pre-load item); one already on the feed clears (Resolved)', !item(r31, 'order_load_stage', '1002-9211') && !item(r31, 'order_preload', '1002-9211') && r31.resolved.indexOf(k31) >= 0, r31);
var evCx = evalOf({ id: 32, status: 'cancelled', release_number: '1002-9212' }, { shipping_in_process: Object.assign({}, sipOpen, { load_date: '2026-12-10 09:00:00' }) });
check('24: a cancelled order: nothing', feed([evCx]).tasks.length === 0);

// ════ 4. 6b — shipped, still open ════
var shippedRows = { preload: FULL_PRE, shipping_in_process: Object.assign(fullSip('2026-12-08 09:00:00'), { booking_number: '', erd: '' }), shipped: { item_shipped_scanned_out: 'yes' },
  post_loading_documentation: { pre_shipping_docs: 'yes', final_doc_submitted_to_ff: 'yes', customer_email_all_paper_work: 'yes', ktc_report_sent: 'no' }, end_stage: {} };
var ev41 = evalOf({ id: 41, status: 'post_loading_documentation', release_number: '1002-9241', shipped_date: '2026-12-09' }, shippedRows);
var f41 = item(feed([ev41]), 'order_paperwork', '1002-9241');
check('25: 6b — “shipped on 9 Dec 2026 — still open:” every open field from Shipping In Process through End Stage, stage by stage',
  !!f41 && f41.issue === 'Release 1002-9241 shipped on 9 Dec 2026 — still open: Shipping In Process — ERD, Booking Number; Post Load Documentation — KTC Report Sent (answered “no”); End Stage — Final BL Draft submitted to customer and approved, Release Requested, Final Documents submitted to customer, Final Payment.', f41 && f41.issue);
check('26: … urgent because fields that belong BEFORE shipping are still open; Fix opens the earliest section (Shipping In Process); steps go section by section',
  f41.stuck === true && f41.fix.href === PAGE + '41#shipping_in_process_status_submission' && /^Fill in, section by section: .*Press Submit after each section\.$/.test(f41.steps[1]), f41);
var rowsLate = Object.assign({}, shippedRows, { shipping_in_process: fullSip('2026-12-08 09:00:00') });
var ev42 = evalOf({ id: 42, status: 'end_stage', release_number: '1002-9242', shipped_date: '2026-12-09' }, rowsLate);
var f42 = item(feed([ev42]), 'order_paperwork', '1002-9242');
check('27: only after-shipping work open (Post Load / End Stage): listed, not urgent; Fix opens Post Load Documentation',
  !!f42 && f42.stuck === false && /^Release 1002-9242 shipped on 9 Dec 2026 — still open: Post Load Documentation — KTC Report Sent/.test(f42.issue) && f42.fix.section === 'post_loading_documentation'
  && /^Fill in, section by section: /.test(f42.steps[1]), f42);
var ev43 = evalOf({ id: 43, status: 'shipping_in_process', release_number: '1002-9243', shipped_date: '2026-12-09' }, rowsLate);
var r43 = feed([ev43]); var f43 = item(r43, 'order_paperwork', '1002-9243');
check('28: 6b — scanned out with a passed ship date but the status is still Shipping In Process: the item says so and is urgent; the Shipped-status item stays; no load-date item',
  !!f43 && / The Warehouse order still shows “Shipping In Process”, not Shipped\.$/.test(f43.issue) && f43.stuck === true && !!item(r43, 'order_scan_stage', '1002-9243') && !item(r43, 'order_load_stage', '1002-9243'), r43.tasks.map(function (t) { return t.issue; }));
var allDone = { preload: FULL_PRE, shipping_in_process: fullSip('2026-12-08 09:00:00'), shipped: { item_shipped_scanned_out: 'yes' },
  post_loading_documentation: { pre_shipping_docs: 'yes', final_doc_submitted_to_ff: 'yes', customer_email_all_paper_work: 'yes', ktc_report_sent: 'yes' },
  end_stage: { final_bl_draft_to_customer: 'yes', release_requested: 'yes', final_document_to_customer: 'yes', final_payment: 'paid' } };
var ev44 = evalOf({ id: 44, status: 'end_stage', release_number: '1002-9244', shipped_date: '2026-12-09' }, allDone);
var k44 = 'order_paperwork:' + SOURCE + ':44:1002-9244';
var r44 = feed([ev44], { checks: [k44] });
check('29: shipped and nothing open through End Stage: no item; one already on the feed is reported fixed', !item(r44, 'order_paperwork', '1002-9244') && r44.resolved.indexOf(k44) >= 0, r44);
var ev45 = evalOf({ id: 45, status: 'end_stage', release_number: '1002-9245', shipped_date: '2026-12-09', open_items: [{ stage: 'closed', key: 'ff_paid', label: 'Freight Forwarder Paid' }] }, allDone);
check('30: Closed-stage items (forwarder / trucker paid) are the close section, not this item', !item(feed([ev45]), 'order_paperwork', '1002-9245'));
var ev46 = evalOf({ id: 46, status: 'post_loading_documentation', release_number: '1002-9246', shipped_date: '2026-12-09', canada_domestic: '1' }, shippedRows);
var k46 = 'order_paperwork:' + SOURCE + ':46:1002-9246';
var r46 = feed([ev46], { checks: [k46] });
var ev46b = evalOf({ id: 47, status: 'post_loading_documentation', release_number: '1002-9247', shipped_date: '2026-12-09', canada_domestic: '1' }, { shipped: { item_shipped_scanned_out: 'yes' }, post_loading_documentation: { customer_email_all_paper_work: 'no' } });
check('31: Canada domestic: no shipped-still-open item (also when its two fields are open — the order is not on the urgent list); one on the feed clears',
  !item(r46, 'order_paperwork', '1002-9246') && r46.resolved.indexOf(k46) >= 0 && !item(feed([ev46b]), 'order_paperwork', '1002-9247'), r46);
var ev48 = evalOf({ id: 48, status: 'shipped', release_number: '1002-9248', shipped_date: '' }, Object.assign({}, rowsLate, { shipped: { item_shipped_scanned_out: '' } }));
var f48 = item(feed([ev48]), 'order_paperwork', '1002-9248');
check('32: status Shipped without a shipped date: “shipped (no shipped date in Nextrade yet)”, lists Shipped Date and the scan-out, urgent, Fix opens the Shipped form (where both are submitted)',
  !!f48 && /^Release 1002-9248 shipped \(no shipped date in Nextrade yet\) — still open: Shipped — Items Shipped and Scanned Out, Shipped Date; /.test(f48.issue) && f48.stuck === true && f48.fix.section === 'shipped' && f48.fix.href === PAGE + '48#shipped_status_submission', f48);

// the warehouse's real shape (staging build 2026.12.11-order-stages-e): no section; before Shipped only Pre-load / SIP / Shipped are listed
var ev50 = evalOf({ id: 50, status: 'shipping_in_process', release_number: '1002-9250', shipped_date: '2026-12-09', open_items: [{ stage: 'shipping_in_process', key: 'booking_number', label: 'Booking Number' }] }, rowsLate);
var f50 = item(feed([ev50]), 'order_paperwork', '1002-9250');
check('39: wrong status (scanned out, still Shipping In Process): Shipping In Process comes from the warehouse list, Post Load / End Stage from the Hub mirror — nothing is lost',
  !!f50 && /still open: Shipping In Process — Booking Number; Post Load Documentation — KTC Report Sent \(answered “no”\); End Stage — Final BL Draft/.test(f50.issue) && / not Shipped\.$/.test(f50.issue), f50 && f50.issue);
var ev51 = evalOf({ id: 51, status: 'post_loading_documentation', release_number: '1002-9251', shipped_date: '2026-12-09', warehouse_name: 'usa', is_bonded_order: 1,
  open_items: [{ stage: 'post_loading_documentation', key: 'aes_itn', label: 'AES ITN' }, { stage: 'post_loading_documentation', key: 'ktc_report_sent', label: 'KTC Report Sent' }, { stage: 'end_stage', key: 'final_payment', label: 'Final Payment' }] }, allDone);
var f51 = item(feed([ev51]), 'order_paperwork', '1002-9251');
check('40: a bonded field (AES ITN, no section) is listed with its warehouse words and Fix opens the order details at the top, where it is entered',
  !!f51 && f51.issue === 'Release 1002-9251 shipped on 9 Dec 2026 — still open: Post Load Documentation — AES ITN, KTC Report Sent; End Stage — Final Payment.' && f51.fix.section === 'order_details' && f51.fix.href === PAGE + '51', f51);

// ════ 4b. Codex 11 Dec 15:48 — a field the Hub cannot see is never counted as done ════
var OLD = { untracked: { shipping_doc_type: true }, stage_fields: false }; // an older warehouse copy: no open_items, no Shipping document type field
// (on such a copy the Hub also asks for BL Received — it cannot tell whether an Original BL applies — so these orders have it ticked)
var doneBL = Object.assign({}, allDone, { end_stage: Object.assign({}, allDone.end_stage, { bl_received: 'yes' }) });
var ev60 = evalOf({ id: 60, status: 'end_stage', release_number: '1002-9260', shipped_date: '2026-12-09' }, doneBL, OLD);
var k60 = 'order_paperwork:' + SOURCE + ':60:1002-9260'; var r60 = feed([ev60], { checks: [k60] });
check('41: Codex’s probe — older feed, shipped, every field the Hub can see is done but Shipping document type is not tracked on this copy: no item AND not resolved (unconfirmed); the field is listed as unknown, not open',
  !item(r60, 'order_paperwork', '1002-9260') && r60.resolved.indexOf(k60) < 0 && ev60.open_by_stage.source === 'hub'
  && ev60.open_by_stage.unknown.map(function (i) { return i.key; }).join() === 'shipping_doc_type' && !ev60.open_by_stage.items.some(function (i) { return i.key === 'shipping_doc_type'; }), [r60, ev60.open_by_stage]);
var ev61 = evalOf({ id: 61, status: 'end_stage', release_number: '1002-9261', shipped_date: '2026-12-09' }, allDone, { stage_fields: false });
var k61 = 'order_paperwork:' + SOURCE + ':61:1002-9261'; var r61 = feed([ev61], { checks: [k61] });
check('42: the same order when the Hub can see every field and all are done (mirror, nothing unknown): resolved', r61.resolved.indexOf(k61) >= 0 && ev61.open_by_stage.unknown.length === 0, r61);
var ev62 = evalOf({ id: 62, status: 'end_stage', release_number: '1002-9262', shipped_date: '2026-12-09', open_items: [] }, allDone, { untracked: { shipping_doc_type: true } });
var k62 = 'order_paperwork:' + SOURCE + ':62:1002-9262'; var r62 = feed([ev62], { checks: [k62] });
check('43: the warehouse’s own list, worked out this time (order_stage_fields true), says nothing is open on a shipped order: authoritative — resolved even though the Hub’s own copy lacks the field',
  r62.resolved.indexOf(k62) >= 0 && ev62.open_by_stage.source === 'warehouse' && ev62.open_by_stage.unknown.length === 0, [r62, ev62.open_by_stage]);
var ev63 = evalOf({ id: 63, status: 'end_stage', release_number: '1002-9263', shipped_date: '2026-12-09', open_items: [] }, doneBL, OLD);
var k63 = 'order_paperwork:' + SOURCE + ':63:1002-9263'; var r63 = feed([ev63], { checks: [k63] });
check('44: an empty list the feed does NOT vouch for (order_stage_fields not true) is not used: the mirror decides, the untracked field stays unknown, not resolved',
  r63.resolved.indexOf(k63) < 0 && ev63.open_by_stage.source === 'hub', [r63, ev63.open_by_stage]);
var BOND = { warehouse_name: 'usa', is_bonded_order: 1 };
var ev64 = evalOf(Object.assign({ id: 64, status: 'end_stage', release_number: '1002-9264', shipped_date: '2026-12-09' }, BOND), allDone, { stage_fields: false });
var k64 = 'order_paperwork:' + SOURCE + ':64:1002-9264'; var r64 = feed([ev64], { checks: [k64] });
var ev65 = evalOf(Object.assign({ id: 65, status: 'end_stage', release_number: '1002-9265', shipped_date: '2026-12-09', open_items: [] }, BOND), allDone);
var k65 = 'order_paperwork:' + SOURCE + ':65:1002-9265'; var r65 = feed([ev65], { checks: [k65] });
check('45: bonded Houston order, mirror only: the bonded details the feed does not send are unknown → not resolved; with the warehouse’s own list (which covers them) and nothing open → resolved',
  r64.resolved.indexOf(k64) < 0 && ev64.open_by_stage.unknown.some(function (i) { return /^not_sent_/.test(i.key); }) && r65.resolved.indexOf(k65) >= 0, [r64.resolved, ev64.open_by_stage.unknown, r65.resolved]);
var ev66 = evalOf({ id: 66, status: 'end_stage', release_number: '1002-9266', shipped_date: '2026-12-09' }, Object.assign({}, doneBL, { end_stage: Object.assign({}, doneBL.end_stage, { final_payment: '' }) }), OLD);
var f66 = item(feed([ev66]), 'order_paperwork', '1002-9266');
check('46: open fields AND unknown ones: the item names the open fields, and a step asks to check the ones the Hub cannot see (never listed as open)',
  !!f66 && f66.issue === 'Release 1002-9266 shipped on 9 Dec 2026 — still open: Final Payment.' && f66.steps.indexOf('Also check in Nextrade — the Hub cannot see these here: Shipping document type (Original BL / SWB).') >= 0, f66);
var ev67 = evalOf({ id: 67, status: 'end_stage', release_number: '1002-9267', shipped_date: '2026-12-09' }, allDone, { stage_fields: false }); ev67.open_by_stage = null; // the open-field check failed in the route
var k67 = 'order_paperwork:' + SOURCE + ':67:1002-9267'; var r67 = feed([ev67], { checks: [k67] });
check('47: the open-field check failed (open_by_stage null): never resolved', r67.resolved.indexOf(k67) < 0, r67);
var pre68 = { preload: FULL_PRE, shipping_in_process: fullSip('2026-12-13 14:00:00') };
var ev68 = evalOf({ id: 68, status: 'shipping_in_process', release_number: '1002-9268' }, pre68, OLD);
var k68 = 'order_load_stage:' + SOURCE + ':68:1002-9268'; var r68 = feed([ev68], { checks: [k68] });
var ev69 = evalOf({ id: 69, status: 'shipping_in_process', release_number: '1002-9269' }, pre68, { stage_fields: false });
var k69 = 'order_load_stage:' + SOURCE + ':69:1002-9269'; var r69 = feed([ev69], { checks: [k69] });
check('48: 6a — load date 13 Dec set, every Pre-load / Shipping In Process field the Hub can see is done, but Shipping document type is not tracked on this copy: no item and not resolved; when the Hub can see them all: resolved',
  !item(r68, 'order_load_stage', '1002-9268') && r68.resolved.indexOf(k68) < 0 && r69.resolved.indexOf(k69) >= 0, [r68, r69]);

var ev70 = evalOf({ id: 70, status: 'end_stage', release_number: '1002-9270', shipped_date: '2026-12-09', open_items: [] }, Object.assign({}, allDone, { post_loading_documentation: Object.assign({}, allDone.post_loading_documentation, { ktc_report_sent: 'no' }) }));
var k70 = 'order_paperwork:' + SOURCE + ':70:1002-9270'; var r70 = feed([ev70], { checks: [k70] }); var f70 = item(r70, 'order_paperwork', '1002-9270');
check('49: the warehouse lists blank fields only (a box answered “no” is filled there); the Hub still sees the “no” in the stage row and keeps it open — the item names it, nothing resolves',
  !!f70 && f70.issue === 'Release 1002-9270 shipped on 9 Dec 2026 — still open: KTC Report Sent (answered “no”).' && r70.resolved.indexOf(k70) < 0 && ev70.open_by_stage.source === 'warehouse+hub', [f70, ev70.open_by_stage]);

// ════ 5. older callers, the route, the words ════
var old = evalOf({ id: 49, status: 'post_loading_documentation', release_number: '1002-9249', shipped_date: '2026-12-09' }, shippedRows); delete old.open_by_stage;
var f49 = item(feed([old]), 'order_paperwork', '1002-9249');
check('33: without the attached list (an older caller) the Hub checklist is used — still one “shipped on … still open” item, never a crash', !!f49 && /^Release 1002-9249 shipped on 9 Dec 2026 — still open: /.test(f49.issue) && !/KTC Invoice Created/.test(f49.issue), f49);
var ROUTE = fs.readFileSync(path.join(root, 'src/app/api/accounting/order-monitor/route.js'), 'utf8');
var line = ROUTE.split(/\r?\n/).filter(function (l) { return /open_by_stage = openByStage/.test(l); })[0] || '';
check('34: the order monitor attaches the list for every order, inside try/catch (a bad list never blocks the Orders list), SWC-safe',
  /import \{ openByStage \} from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/order-open-items';/.test(ROUTE) && /^\s*try \{ ev\.open_by_stage = openByStage\(o, \{ rows: rows, items: ev\.items, untracked: untracked, obsolete: isObs, stage_fields: stageFields \}\); \} catch \(eOI\) \{ ev\.open_by_stage = null; \}/.test(line) && !/=>|`/.test(line), line);
var OISRC = fs.readFileSync(path.join(root, 'src/lib/order-open-items.js'), 'utf8');
check('35: order-open-items.js is SWC-safe (var + concatenation) and pure (no database, no clock, no fetch)', !/=>|`|\bconst\b|\blet\b/.test(OISRC) && !/Date\.now|new Date|fetch\(|from\(/.test(OISRC));
var tasks = {}; (T.WORK_FEED_TASKS || T.FEED_TASKS || []).forEach(function (t) { tasks[t.key] = t; });
var TSRC = fs.readFileSync(path.join(root, 'src/lib/work-feed-tasks.js'), 'utf8'); var PSRC = fs.readFileSync(path.join(root, 'src/lib/work-feed-plain.js'), 'utf8');
check('36b: the route passes the feed’s capabilities.order_stage_fields (only true counts) to openByStage', /var stageFields = !!\(feed && feed\.capabilities && feed\.capabilities\.order_stage_fields === true\)/.test(ROUTE) && /openByStage\(o, \{ rows: rows, items: ev\.items, untracked: untracked, obsolete: isObs, stage_fields: stageFields \}\)/.test(ROUTE));
check('36: the feed names: “Urgent: load date set, order status not up to date” and “Shipped orders with items still open”; still Orders: Manage, still the same task keys',
  /\{ key: 'order_load_stage', label: 'Urgent: load date set, order status not up to date', job: 'Order management', live: true, needs: ORDER_MANAGE,/.test(TSRC)
  && /\{ key: 'order_paperwork', label: 'Shipped orders with items still open', job: 'Order management', live: true, needs: ORDER_MANAGE,/.test(TSRC)
  && T.ORDER_FEED_KEYS.join() === 'order_no_invoice,order_paperwork,order_preload,order_load_stage,order_scan_stage');
check('37: the plain-language help says what each item means and when it leaves the list (cancelled or Canada domestic included)',
  /order_load_stage: 'Orders with a load date while Pre-load or Shipping In Process is still open, or not Shipped after it\. Urgent once the date comes\.'/.test(PSRC) && /It also leaves when the order is cancelled or set to Canada domestic\./.test(PSRC) && /order_paperwork: 'Shipped orders with items still open in Nextrade\. Each row names the shipped date and every open item, stage by stage\.'/.test(PSRC));
var OMT = fs.readFileSync(path.join(root, 'src/components/OrderMonitorTab.jsx'), 'utf8');
check('38: the Orders screen shows one plain line on a Canada domestic order', /\{m\.canada_domestic && <div data-next-canada="1"[^>]*>Canada domestic order — only the Shipped step, “Customer Email and all paperwork completed” \(Post Load\) and “Final Payment” \(End Stage\) are needed; the rest shows as N\/A\.<\/div>\}/.test(OMT));

console.log(pass + ' passed, ' + fail + ' failed');
if (fail) { process.exit(1); }

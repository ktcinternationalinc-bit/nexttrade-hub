// Shipping costs, one place per order (Max, 24 Dec 2026: "what am I supposed to be seeing?" and "I should be able to click the bills for that
// related order from there"). Which bill belongs to which order, what is compared with what, and the words and buttons a person gets.
// REAL rules and the REAL /api/work-feed/bill-estimate on in-memory records. Every name, number and amount is invented; the expected amounts
// below are worked out by hand from __tests__/helpers/shipping-cost-fixture.js. No network.
// Run: node __tests__/test-order-shipping-costs.js
var path = require('path'); var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var fixture = require('./helpers/shipping-cost-fixture.js');
var R = require('../src/lib/order-shipping-costs.js');
var W = require('../src/lib/shipping-cost-words.js');
var US = require('../src/lib/business-of').US_WAVE_BUSINESS_ID;
var sameVendor = require('../src/lib/release-vendor').sameVendor;
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function same(label, got, want) { check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want }); }

var state = { data: fixture.records(), viewer: fixture.reviewer() };
var POST = fixture.route(root, state);
function ask(body) { return POST({ json: function () { return Promise.resolve(Object.assign({ user_id: 'manager' }, body)); } }).then(function (r) { return r.json().then(function (j) { j.status = r.status; return j; }); }); }
function fresh() { state.data = fixture.records(); state.viewer = fixture.reviewer(); state.floor = null; state.missing = null; }
function list() { return ask({ action: 'list' }); }
function page(id) { return ask({ action: 'order_costs', order_id: id, source: fixture.SOURCE }); }
function lineOf(answer, release, part) { return answer.lines.filter(function (l) { return l.loads.some(function (x) { return x.release === release && x.part === part; }); })[0]; }
function rowOf(n) { return state.data.pl_warehouse_shipping.filter(function (w) { return w.order_id === n; })[0]; }
function billOf(number) { return state.data.vendor_bills.filter(function (b) { return b.bill_number === number; })[0]; }
function match(bills, rows) { return R.matchOrderBills(bills, rows); }
function numbers(m, row, lane) { var x = m.get(row.id); return x ? x[lane].map(function (b) { return b.number; }) : []; }

(async function () {
  console.log('Which bill belongs to which order');
  var a = fixture.order(9201, { booking_number: '800111222' }); var b = fixture.order(9202, { detail: { container_numbers: ['ABCU7654321'] } }); var c = fixture.order(9203, { freight_invoice: 'OX-601' });
  var all = [a, b, c]; function bill(number, extra) { return fixture.bill(US, number, extra); }
  same('01: by the booking number on the bill', numbers(match([bill('OX-1', { other_reference: 'B/L 800111222' })], all), a, 'freight'), ['OX-1']);
  same('02: by the container', numbers(match([bill('OX-2', { other_reference: 'ABCU 765432-1' })], all), b, 'freight'), ['OX-2']);
  same('03: by the bill number typed on the order beside the same company', numbers(match([bill('OX-601')], all), c, 'freight'), ['OX-601']);
  same('04: the same number from another company is not that bill', numbers(match([bill('OX-601', { vendor_name: 'Northsea Lines' })], all), c, 'freight'), []);
  same('05: the company name alone never makes a match', Array.from(match([bill('OX-3')], all).keys()), []);
  same('06: a container is used again later: a bill far from the ship date does not count', numbers(match([bill('OX-4', { other_reference: 'ABCU7654321', bill_date: '2027-04-10' })], all), b, 'freight'), []);
  same('07: a release number on the bill wins over the container', [numbers(match([bill('OX-5', { release_number: '1002-9201', other_reference: 'ABCU7654321' })], all), a, 'freight'), numbers(match([bill('OX-5', { release_number: '1002-9201', other_reference: 'ABCU7654321' })], all), b, 'freight')], [['OX-5'], []]);
  same('08: a page of the statement (no bill number), a deleted bill and a bill of the other business are never bills of an order', Array.from(match([
    bill('', { other_reference: '800111222' }), bill('OX-6', { other_reference: '800111222', record_status: 'deleted' }), bill('OX-7', { other_reference: '800111222', deleted_at: '2026-08-11' }), bill('OX-8', { other_reference: '800111222', wave_business_id: 'another-business' })], all).keys()), []);
  same('09: an inbound truck is not the shipping cost of the order', [numbers(match([bill('OX-9', { shipment_direction: 'inbound', bill_type: 'trucking', release_number: '1002-9201' })], all), a, 'trucking'), numbers(match([bill('OX-9', { shipment_direction: 'inbound', bill_type: 'trucking', release_number: '1002-9201' })], all), a, 'other')], [[], ['OX-9']]);
  same('10: "REVISED" replaces the older copy, whatever order they come in', [numbers(match([bill('OX-10', { other_reference: '800111222' }), bill('OX-10 REVISED', { other_reference: '800111222' })], all), a, 'freight'), numbers(match([bill('OX-10 Revised', { other_reference: '800111222' }), bill('OX-10', { other_reference: '800111222' })], all), a, 'freight')], [['OX-10 REVISED'], ['OX-10 Revised']]);
  same('11: two bills with one number and no "revised" both stay', numbers(match([Object.assign(bill('OX-11', { other_reference: '800111222' }), { id: 'x1' }), Object.assign(bill('OX-11', { other_reference: '800111222' }), { id: 'x2' })], all), a, 'freight'), ['OX-11', 'OX-11']);
  same('12: a short number is not a reference', Array.from(match([bill('OX-12', { other_reference: '80011' })], [fixture.order(9204, { booking_number: '80011' })]).keys()), []);
  var twin = [fixture.order(9205, { booking_number: '1' }), Object.assign(fixture.order(9205), { id: 'again', order_id: 9999 })];
  same('13: a release number that two orders carry decides nothing', Array.from(match([bill('OX-13', { release_number: '1002-9205' })], twin).keys()), []);

  console.log('The amount of a bill that came in with an account statement');
  var note = 'Imported from file ACCOUNTING_STATEMENT_1.pdf';
  same('14: its lines hold the full bill, its total only the unpaid rest', R.fullBillCents({ total_amount: 1000, lines_total: '6025.00', notes: note, validation_status: 'pending' }), 602500);
  same('15: also after somebody checked it, but an amount agreed lower with the company stands', [R.fullBillCents({ total_amount: 1000, lines_total: '6025.00', notes: note, validation_status: 'validated' }), R.fullBillCents({ total_amount: 1000, original_total_amount: 6025, lines_total: '6025.00', notes: note, validation_status: 'validated' })], [602500, 100000]);
  same('16: any other bill keeps its total', R.fullBillCents({ total_amount: 1000, lines_total: '6025.00', notes: '', validation_status: 'pending' }), 100000);
  same('17: lines that say less than the total never make a bill smaller', R.fullBillCents({ total_amount: 1000, lines_total: '900.00', notes: note, validation_status: 'pending' }), 100000);

  console.log('The box in My work');
  var j = await list();
  check('18: the list is read', j.ok === true && j.ready === true, j);
  same('19: the groups, in the order to work on them, biggest difference first', j.lines.map(function (l) { return l.group + ' ' + l.releases.join('+') + ' ' + l.parts.join('+') + ' ' + l.differenceCents; }), [
    'unchecked 1002-9103 freight 180000', 'unchecked 1002-9111 freight+trucking -6700', 'unchecked 1002-9101+1002-9102 freight 2500',
    'charged 1002-9101 trucking 30000', 'charged 1002-9104 freight 15000', 'charged 1002-9106 trucking -5000', 'charged 1002-9105 freight -4000',
    'typed 1002-9108 freight null', 'typed 1002-9107 trucking 5000', 'missing 1002-9109 freight null', 'name 1002-9110 trucking 0']);
  var shared = lineOf(j, '1002-9101', 'freight');
  same('20: two orders on one bill are ONE line: the full bill against both orders', [shared.expectedCents, shared.typedCents, shared.billedCents, shared.differenceCents, shared.items.length, shared.bills.map(function (x) { return x.number; })], [600000, 372500, 602500, 2500, 2, ['OX-501']]);
  same('21: it opens the bill to check; nobody is sent to the warehouse to change a typed number (that box is gone since 25 Dec 2026)', shared.todo.map(function (t) { return t.label + ' | ' + t.how; }), [
    'Open bill OX-501 | Press Edit, type 1002-9101, 1002-9102 at “Release #” and press Save. Then press Validate: $6,025.00 billed, $6,000.00 expected.']);
  check('21a: it says which typed number is wrong and what happens to it', /\$700\.00 typed on order 1002-9102 is wrong\. The typed number is only a note\. The checked bill replaces it\./.test(shared.sentence), shared.sentence);
  same('21b: a bill found by its booking number alone needs its release number before it can be checked: the line says so, and the button opens the bill itself', [shared.missing, / The release number is missing on the bill\.$/.test(shared.sentence), shared.todo[0].card], ['The release number is missing on the bill.', true, true]);
  var found = lineOf(j, '1002-9103', 'freight');
  same('21c: a bill the check links by its container needs no number: the button opens its checking window', [found.missing, found.todo.map(function (t) { return t.label + ' | ' + t.how; }), found.todo[0].card], ['', ['Open bill OX-502 | Check it: $3,700.00 billed, $1,900.00 expected. At “This bill is for” press Outbound.'], false]);
  same('22: the button opens exactly that bill', shared.todo[0].bill, { id: billOf('OX-501').id, number: 'OX-501', vendor: 'Oceanex Logistics Inc.' });
  var both = lineOf(j, '1002-9111', 'trucking');
  same('23: one bill for the shipping and the trucking of an order is compared with both', [both.name, both.expectedCents, both.typedCents, both.billedCents, both.typedWrong], ['Shipping and trucking', 259100, 252400, 252400, false]);
  check('24: nothing in it is typed wrong, so nothing is to be fixed in the warehouse', both.todo.every(function (t) { return t.kind !== 'fix_warehouse'; }), both.todo);
  var mis = lineOf(j, '1002-9107', 'trucking');
  same('25: a dropped decimal point is named with the right number', [mis.sentence, mis.todo.map(function (t) { return t.label + ' | ' + t.how; })], ['Checked. The warehouse says $18,500.00, the bill says $1,850.00. The bill counts, not the typed number.',
    ['Open bill RO-13 | Say on the bill who paid the extra $50.00.']]);
  var box = lineOf(j, '1002-9108', 'freight');
  check('26: the trucking bill typed in the shipping box is recognised', box.sentence === 'No bill in the Hub yet. $1,650.00 is the trucking bill, typed in the shipping box. The typed number is only a note. The checked bill replaces it.' && box.typedWrong === true, box);
  check('27: then the box shows no difference: 150 more would be a difference with the wrong bill', W.differenceTag(box) === null, W.differenceTag(box));
  var none = lineOf(j, '1002-9109', 'freight');
  same('28: no bill yet: said in words, with what to do, and no bill button', [none.billedCents, none.billedWords, none.bills, none.todo], [null, 'Not received yet', [], [{ kind: 'ask_company', label: 'Ask NORTHSEA for the bill', how: 'Give them release 1002-9109. When it comes: Accounting → Bills → + Add bill → Release number 1002-9109 → Save.' }]]);
  same('29: without a bill the difference is the typed amount against the expected one', W.differenceTag(none), { text: '$1,300.00 more', tone: 'typed' });
  var name = lineOf(j, '1002-9110', 'trucking');
  same('30: the wrong company on the order: which name, from what to what', [name.sentence, name.todo.map(function (t) { return t.how; })], ['Checked. The order says OCEANEX. The bill is from Roadone Trucking LLC.', ['Shipping In Process → Trucker Name → change OCEANEX to Roadone Trucking LLC → Submit.']]);
  same('31: how loud a difference is: from $500 red, from $100 amber, less than expected never red', [180000, 50000, 49999, 10000, 9999, -90000].map(function (d) { return W.differenceTag({ differenceCents: d, bills: [] }).tone; }), ['large', 'large', 'middle', 'middle', 'small', 'small']);
  check('32: the words Max does not use are nowhere', !/tentative|official bill|warehouse entry/i.test(JSON.stringify(j)));
  check('33: no file path, bank reference or other business leaves the server', !/bills\/x\.pdf|another-business|EG-1|99000|9900000/.test(JSON.stringify(j)));
  check('34: an order whose trucking has no typed amount and no bill is not a problem yet: it is not in the box', !lineOf(j, '1002-9102', 'trucking'));

  console.log('The order page');
  var p = await page(9102);
  same('35: opened from the second order it is the same line with the same amounts', [p.ok, p.lanes[0].releases, p.lanes[0].billedCents, p.lanes[0].differenceCents], [true, ['1002-9101', '1002-9102'], 602500, 2500]);
  same('36: the extra is named when one line of the bill is exactly that amount', p.lanes[0].extraIs, 'Amend fee');
  same('37: the part without a bill stands there too, with what to do', [p.lanes[1].part, p.lanes[1].sentence, p.lanes[1].items], ['trucking', 'No bill in the Hub yet.', []]);
  same('38: shipping and trucking on one bill is one block, not the bill twice', (await page(9111)).lanes.map(function (l) { return l.name; }), ['Shipping and trucking']);
  same('39: the other bills of the order are listed: the goods bill', (await page(9101)).others, [{ id: billOf('GD-1').id, number: 'GD-1', vendor: 'Sample Mill', cents: 800000, checked: false, kind: 'goods', paidCents: 0 }]);
  state.data.vendor_bill_payments.push({ id: 'p1', bill_id: billOf('RO-11').id, amount: 1500, voided: false }, { id: 'p2', bill_id: billOf('RO-11').id, amount: 600, voided: true }, { id: 'p3', bill_id: billOf('GD-1').id, amount: 2000.5, voided: false });
  p = await page(9101);
  same('39b: what is recorded as paid on each bill, without the voided payment', [p.lanes[1].bills[0].paidCents, p.others[0].paidCents, p.lanes[0].bills[0].paidCents], [150000, 200050, 0]);
  same('40: an order that is not there', (await page(123456)).status, 404);
  rowOf(9110).status = 'closed';
  check('41: on a closed order the text says who can unlock it (the warehouse hides Reopen from everybody else)', /This order is closed\. If the box is locked, somebody who may reopen orders has to reopen it first\./.test(JSON.stringify((await page(9110)).lanes.map(function (l) { return l.todo.filter(function (t) { return t.kind === 'fix_warehouse'; }); }))));
  rowOf(9101).ship_date = rowOf(9101).shipped_date = '2026-02-02'; rowOf(9101).booking_number = null; rowOf(9101).freight_invoice = 'OX-501';
  check('42: the order page works for an order from before June too', (await page(9101)).lanes[0].bills.length === 1);

  console.log('After somebody checked the bill');
  fresh(); Object.assign(billOf('OX-501'), { validation_status: 'validated', shipment_direction: 'outbound' }); delete billOf('OX-501').lines_total; j = await list(); shared = lineOf(j, '1002-9101', 'freight');
  same('42a: still both orders, still the full bill (not the unpaid rest of 1,000), and the wrong 700 is what is left', [shared.group, shared.releases, shared.billedCents, shared.differenceCents, shared.todo.map(function (t) { return t.kind + ' ' + t.label + ' | ' + t.how; })], ['typed', ['1002-9101', '1002-9102'], 602500, 2500, ['complete_bill Open bill OX-501 | Press Edit, type 1002-9101, 1002-9102 at “Release #” and press Save.']]);
  check('42c: and the line says how it ends', /The bill counts, not the typed number: press “Leave it as it is”\. The release number is missing on the bill\.$/.test(shared.sentence), shared.sentence);
  rowOf(9102).freight_final = 3000; j = await list(); shared = lineOf(j, '1002-9101', 'freight');
  check('42b: with the 700 corrected only the extra is left. Bills knows this bill by its rest, so the answer is written on the order, not there', !shared || (shared.group === 'charged' && !shared.todo.some(function (t) { return t.kind === 'who_paid'; }) && /Say why with “Leave it as it is”/.test(shared.sentence)), shared);
  Object.assign(billOf('OX-502'), { validation_status: 'validated', shipment_direction: 'outbound', shipment_releases: [{ key: '10029103', raw: '1002-9103' }] }); rowOf(9103).freight_final = 3700; j = await list();
  same('42c: a bill that Bills links to the same order: the question is asked there', lineOf(j, '1002-9103', 'freight').todo.map(function (t) { return t.kind + ' ' + t.bill.number; }), ['who_paid OX-502']);
  fresh(); Object.assign(billOf('OX-505'), { validation_status: 'validated', shipment_direction: 'outbound', total_amount: 2700, shipment_releases: [{ key: '10029111', raw: '1002-9111' }] }); j = await list(); both = lineOf(j, '1002-9111', 'trucking');
  same('42j: one bill for both parts, 109 above the two together: Bills measures it the same way, so the question is asked there', [both.expectedCents, both.extraCents, both.todo.map(function (t) { return t.kind + ' | ' + t.how; })], [259100, 10900, ['who_paid | Say on the bill who paid the extra $109.00.']]);
  state.data.bill_extra_answers.push({ id: 'e2', bill_id: billOf('OX-505').id, bill_cents: 270000, estimate_cents: 259100, estimate_source: 'warehouse', extra_cents: 10900, answer: 'ktc', charged_cents: null, invoice_id: null, invoice_number: null, note: 'Waiting time', answered_by: 'manager', answered_by_name: 'Reviewer', answered_at: '2026-08-12T10:00:00Z' });
  rowOf(9111).freight_final = 2700; rowOf(9111).trucking_final = null; j = await list();
  check('42k: and the answer given there takes the line off the list', !lineOf(j, '1002-9111', 'trucking'), lineOf(j, '1002-9111', 'trucking'));

  console.log('What is still missing on a bill');
  fresh(); billOf('RO-11').attachment_path = ' '; j = await list(); var nofile = lineOf(j, '1002-9101', 'trucking');
  same('42e: a checked bill without its file: said in the line, and where to add it, in the same step as the question', [/ The file of the bill is missing\.$/.test(nofile.sentence), nofile.todo.map(function (t) { return t.kind + ' | ' + t.how; })], [true, ['who_paid | Say on the bill who paid the extra $300.00. At “Bill file” press “＋ Attach the bill”: without the file the order cannot become final.']]);
  billOf('OX-504').attachment_path = null; p = await page(9105);
  same('42f: less than expected is no question, but the file still is a step, and it opens the bill itself', [p.lanes[0].todo.map(function (t) { return [t.kind, t.card, t.bill.number, t.how]; })], [[['complete_bill', true, 'OX-504', 'At “Bill file” press “＋ Attach the bill”: without the file the order cannot become final.']]]);
  billOf('OX-503').attachment_path = null; rowOf(9104).freight_estimate = 2150; p = await page(9104);
  same('42g: also when every amount is right', [p.lanes[0].group, p.lanes[0].todo.map(function (t) { return t.kind; })], ['ok', ['complete_bill']]);
  Object.assign(billOf('RO-11'), { attachment_path: null }); state.viewer['bills.view'] = false; j = await list(); var hid = lineOf(j, '1002-9101', 'trucking');
  check('42h: a person who may not open bills gets no button to add it', hid.bills.length === 0 && !hid.todo.some(function (t) { return t.bill; }), hid);
  fresh(); Object.assign(billOf('RO-11'), { release_number: '1002-9101', attachment_path: null }); state.data.vendor_bills.push(Object.assign({}, billOf('RO-11'), { id: 'second', bill_number: 'RO-21', total_amount: 100, attachment_path: 'bills/y.pdf' })); p = await page(9101);
  same('42i: with two bills on one part the line names the one without a file', [p.lanes[1].bills.length, p.lanes[1].missing], [2, 'The file of bill RO-11 is missing.']);

  fresh(); var warn = require('../src/lib/bill-estimate-warnings').billEstimateWarnings; var row = Object.assign({}, rowOf(9104), { day: '2026-08-10', matched: { trucking: [], freight: [Object.assign({}, billOf('OX-503'), { total_amount: 500, lines_total: '2150.00', notes: 'ACCOUNTING_STATEMENT' })] } });
  var paidRest = warn([row], new Map([[billOf('OX-503').id, { status: 'verified', verified: 500, credited: 0, document: 'present' }]]), String)[0];
  same('42d: a payment is held against the unpaid rest, the cost against the full bill', [paidRest.paidStatus, paidRest.billCents], ['verified', 215000]);

  console.log('Leaving a line as it is');
  fresh(); j = await list(); shared = lineOf(j, '1002-9101', 'freight');
  same('43: a reason is needed', (await ask({ action: 'mark_seen', items: shared.items, reason: ' ' })).status, 400);
  same('44: one changed figure and nothing at all is saved', [(await ask({ action: 'mark_seen', items: [shared.items[0], { key: shared.items[1].key, fingerprint: 'old' }], reason: 'Agreed by phone' })).status, state.data.bill_estimate_reviews.length], [409, 0]);
  var done = await ask({ action: 'mark_seen', items: shared.items, reason: 'Agreed by phone' });
  same('45: both orders on the bill are answered together', [done.ok, state.data.bill_estimate_reviews.length, state.data.bill_estimate_reviews.map(function (r) { return r.reason; })], [true, 2, ['Agreed by phone', 'Agreed by phone']]);
  check('46: the line leaves the box', !lineOf(await list(), '1002-9101', 'freight'));
  p = await page(9102);
  same('47: the order page says who left it and why, and offers it no more', [p.lanes[0].left && p.lanes[0].left.reason, p.lanes[0].left && p.lanes[0].left.by, p.lanes[0].items], ['Agreed by phone', 'Reviewer', []]);
  rowOf(9102).freight_final = 750;
  check('48: another typed amount brings it back', !!lineOf(await list(), '1002-9101', 'freight') && (await page(9102)).lanes[0].left === null);
  fresh(); state.missing = 'bill_estimate_reviews'; j = await list();
  same('49: when the reasons cannot be read, every line stays and nothing can be left', [j.ok, j.ready, j.lines.length, (await ask({ action: 'mark_seen', items: j.lines[0].items, reason: 'Agreed' })).status], [true, false, 11, 409]);

  console.log('Who paid the extra');
  fresh(); var ro = billOf('RO-11');
  state.data.bill_extra_answers.push({ id: 'e1', bill_id: ro.id, bill_cents: 210000, estimate_cents: 180000, estimate_source: 'warehouse', extra_cents: 30000, answer: 'ktc', charged_cents: null, invoice_id: null, invoice_number: null, note: 'Two hours of waiting', answered_by: 'manager', answered_by_name: 'Reviewer', answered_at: '2026-08-12T10:00:00Z' });
  j = await list();
  check('50: once somebody said who paid it, the line leaves the box', !lineOf(j, '1002-9101', 'trucking'), lineOf(j, '1002-9101', 'trucking'));
  p = await page(9101);
  check('51: the order page shows that answer and no question', p.lanes[1].part === 'trucking' && !/Say who paid/.test(p.lanes[1].sentence) && !p.lanes[1].todo.some(function (t) { return t.kind === 'who_paid'; }), p.lanes[1]);

  console.log('Who sees what');
  fresh(); state.viewer['bills.view'] = false; j = await list(); shared = lineOf(j, '1002-9103', 'freight');
  same('52: without the right to open bills: no bill, no button, no amount of an unchecked bill', [shared.bills, shared.todo.filter(function (t) { return t.bill; }), shared.billedCents, shared.billedWords], [[], [], null, 'In the Hub']);
  check('53: the sentence says why', /You need access to Bills to see it/.test(shared.sentence) && !/OX-502|3,700/.test(JSON.stringify(j)), shared.sentence);
  check('53b: and no difference stands beside a bill this person cannot see', W.differenceTag(shared) === null, W.differenceTag(shared));
  same('54: on the order page: no other bills', (await page(9101)).others, []);
  fresh(); state.viewer = { role: 'sales', 'accounting.view': true, 'orders.monitor': true, 'accounting.clickbooks.access': true, 'bills.view': true };
  same('55: a person who may open orders and bills sees the order page, not the box, and cannot leave a line', [(await list()).status, (await page(9101)).can_leave, (await page(9101)).lanes[0].items, (await ask({ action: 'mark_seen', items: [{ key: 'a', fingerprint: 'b' }], reason: 'Agreed' })).status], [403, false, [], 403]);
  rowOf(9101).freight_final = 3000; rowOf(9102).freight_final = 700; Object.assign(billOf('OX-501'), { validation_status: 'validated', shipment_direction: 'outbound' }); p = await page(9101);
  check('55b: that person is never told to press a button that is not there', !/Leave it as it is/.test(JSON.stringify(p)) && / A manager can close this line\./.test(p.lanes[0].sentence), p.lanes[0]);
  state.viewer = fixture.reviewer(); p = await page(9101);
  check('55c: a manager reads which button to press', /press “Leave it as it is”/.test(p.lanes[0].sentence) && !/A manager can/.test(p.lanes[0].sentence), p.lanes[0].sentence);
  state.viewer = { role: 'sales', 'accounting.view': true, 'orders.monitor': true, 'accounting.clickbooks.access': true };
  same('56: without Bills that person sees nothing here', (await page(9101)).status, 403);
  fresh(); state.floor = '2026-08-01'; rowOf(9101).ship_date = rowOf(9101).shipped_date = '2026-07-30'; j = await list(); shared = lineOf(j, '1002-9102', 'freight');
  same('57: an order from before the dates a person may see: no part of the shared bill is shown as if it were all of it', [shared.group, shared.bills, shared.billedCents, shared.differenceCents], ['look', [], null, null]);
  check('58: and the sentence says so', /before the dates you can see/.test(shared.sentence), shared.sentence);

  console.log('Nothing is compared that cannot be compared');
  fresh(); billOf('OX-502').currency = 'CAD'; var cad = lineOf(await list(), '1002-9103', 'freight');
  same('59: another currency', [cad.group, cad.billedCents, cad.sentence], ['look', null, 'The bill is not in US dollars, so it is not compared.']);
  fresh(); Object.assign(billOf('RO-11'), { release_number: '1002-9101, 1002-7777' }); p = await page(9101);
  same('60: a bill that also names an order we do not have', [p.lanes[1].billedCents, /1002-?7777/.test(p.lanes[1].sentence)], [null, true]);
  fresh(); billOf('RO-11').disputed = true; p = await page(9101);
  check('61: a bill in dispute', p.lanes[1].group === 'look' && /in dispute/.test(p.lanes[1].sentence), p.lanes[1]);
  fresh(); rowOf(9104).freight_final = 2149.4; rowOf(9104).freight_estimate = 2150; billOf('OX-503').validation_status = 'validated'; j = await list();
  check('62: cents left off when typing are not a problem', !lineOf(j, '1002-9104', 'freight'), lineOf(j, '1002-9104', 'freight'));

  console.log('One company, two spellings');
  same('63: written with and without a space it is one company', [sameVendor('OCEAN EX', 'Oceanex Logistics Inc.'), sameVendor('OCEANEX', 'Ocean Ex Logistics')], [true, true]);
  same('64: a short name or another name is not', [sameVendor('OCE', 'Oceanex Logistics Inc.'), sameVendor('NORTHSEA', 'Oceanex Logistics Inc.')], [false, false]);

  console.log('The way from the box to the order');
  var screen = require('fs').readFileSync(path.join(root, 'src/app/page.jsx'), 'utf8');
  check('65: the main screen hands over which part of the order to open', /order: \{ id: target\.id, source: target\.source, release: target\.release, section: target\.section, part: target\.part \}/.test(screen));

  console.log('\n' + pass + ' passed, ' + failN + ' failed'); process.exitCode = failN ? 1 : 0;
})().catch(function (e) { console.error(e); process.exitCode = 1; });

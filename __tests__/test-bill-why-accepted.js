// WHY A BILL WAS ACCEPTED (Max, 29 Dec 2026, on a validated bill he opened from its order: "it was validated.. where am i seeing the notes as to
// why it was validated etc"). The order said "say on the bill who paid the extra"; the bill showed no expected amount, no extra and no question.
// Part 1: the REAL order page route and the REAL bills route on the same records say the same, and the answer saved on the bill ends the question
// on the order. Part 2: the rules of the block. Part 3: the REAL card. Every name, number and amount is invented.
// Run: node __tests__/test-bill-why-accepted.js        (WHY_REPO = another copy of the Hub: most of part 1 fails on the version before this build)
var path = require('path'); var fs = require('fs');
var here = path.join(__dirname, '..'); var root = path.resolve(process.env.WHY_REPO || here);
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only';
global.fetch = function () { throw new Error('Network forbidden in this test'); };
require(path.join(here, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = new Proxy({}, { get: function (t, k) { return k === '__esModule' ? false : String(k); } }); };
var React = require('react'); global.React = React;
var mount = require('./helpers/mini-react.js').mount; var fixture = require('./helpers/bill-why-fixture.js');
var X = require(path.join(root, 'src/lib/bill-extra.js')); var XS = require(path.join(root, 'src/lib/bill-extra-server.js')); var S = require(path.join(root, 'src/lib/shipping-bill-check.js'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function same(label, got, want) { check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want }); }

var state = {}; var billsRoute = fixture.bills(root, state), ordersRoute = fixture.orders(root, state); var N = fixture.N;
function fresh() { state.data = fixture.records(root); state.viewer = fixture.viewer(); state.fail = null; state.missing = null; }
function send(route, body) { return route({ json: function () { return Promise.resolve(Object.assign({ user_id: 'manager' }, body)); }, headers: new Map() }).then(function (r) { return r.json().then(function (j) { j.http = r.status; return j; }); }); }
function billOf(n) { return state.data.vendor_bills.filter(function (b) { return b.id === n; })[0]; }
async function card(n) { var j = await send(billsRoute, { action: 'list' }); var b = (j.bills || []).filter(function (x) { return x.id === n; })[0]; return b || { error: j }; }
// what the order page says about one bill: [expected, extra, does it ask who paid] in cents
async function onOrder(orderId, n) {
  var j = await send(ordersRoute, { action: 'order_costs', order_id: orderId, source: 'nextrade-live' });
  var lane = (j.lanes || []).filter(function (l) { return l.bills.some(function (b) { return b.id === n; }); })[0];
  return lane ? { exp: lane.expectedCents, extra: lane.extraCents, asks: lane.todo.some(function (t) { return t.kind === 'who_paid' && t.bill.id === n; }) } : { none: j };
}
function figures(b) { var e = X.estimateFor(b); return e ? [e.cents, b.extra ? b.extra.extraCents : 0, !!(b.extra && !b.extra.answer)] : null; }

(async function () {
  console.log('Part 1: the order and the bill say the same');
  fresh();
  var o = await onOrder(9301, N.container), c = await card(N.container);
  same('1: the bill of the report: no release typed, found by its container, checked before 5 December. Both say 1,700 expected, 260 extra, and ask', [[o.exp, o.extra, o.asks], figures(c)], [[170000, 26000, true], [170000, 26000, true]]);
  o = await onOrder(9302, N.typed); c = await card(N.typed);
  same('2: the same for an old check with the release typed on the bill', [[o.exp, o.extra, o.asks], figures(c)], [[170000, 9500, true], [170000, 9500, true]]);
  o = await onOrder(9303, N.invoice); c = await card(N.invoice);
  same('3: the price on the customer’s invoice comes before the warehouse estimate, on both', [[o.exp, o.extra, o.asks], figures(c), X.estimateFor(c).source], [[165000, 5000, true], [165000, 5000, true], 'invoice']);
  o = await onOrder(9304, N.two); c = await card(N.two);
  same('4: one bill for two orders is measured from both: 6,500 billed, 3,300 and 3,300 expected, so nobody is asked', [[o.exp, o.extra || 0, o.asks], figures(c), c.order_releases && c.order_releases.length], [[660000, 0, false], [660000, 0, false], 2]);
  o = await onOrder(9306, N.changed); c = await card(N.changed);
  same('5: the estimate was raised after the check: the bill shows today’s amount, as the order does, not the one kept in the check', [[o.exp, o.extra, o.asks], figures(c)], [[205000, 10000, true], [205000, 10000, true]]);
  c = await card(N.rest);
  check('6: a bill from an account statement holds only the unpaid rest: it is never compared with the estimate, and the bill says so', c.full_cents === 960000 && !c.extra && !X.canHaveExtra(c), [c.full_cents, c.extra]);
  c = await card(N.alone);
  check('6b: a bill whose order nobody knows shows no expected amount and no question', !X.estimateFor(c) && !c.extra, c);

  var r = await send(billsRoute, { action: 'bill_card', id: N.container });
  same('7: the card finds the customer’s invoice of a bill with no release typed', [r.http, r.extra.invoices.map(function (i) { return i.number; }), r.extra.customers, r.extra.invoices_error], [200, ['TEST 5001'], ['Buyer 9301'], undefined]);
  r = await send(billsRoute, { action: 'save_extra_answer', id: N.container, extra_cents: 25999, extra_answer: { answer: 'ktc', note: 'Agreed with sales' } });
  same('8: an answer for another amount than today’s is refused, and nothing is saved', [r.http, /the extra is now \$260\.00/.test(r.error), state.data.bill_extra_answers.length], [409, true, 0]);
  r = await send(billsRoute, { action: 'save_extra_answer', id: N.container, extra_cents: 26000, extra_answer: { answer: 'ktc', note: 'Agreed with sales' } });
  o = await onOrder(9301, N.container); c = await card(N.container);
  same('9: the answer saved on the bill ends the question on the bill and on the order', [r.ok, o.extra, o.asks, c.extra && c.extra.answer && c.extra.answer.answer], [true, 26000, false, 'ktc']);
  state.data.hub_audit_log = [{ id: 'x', at: '2026-12-29T10:00:00Z', action: 'bill_extra_answered' }];
  same('9b: an open Orders screen hears that answer, so the question goes away there without a reload', (await require(path.join(root, 'src/lib/category-hub-server.js')).orderPulse(fixture.db(state))).at, '2026-12-29T10:00:00Z');
  r = await send(billsRoute, { action: 'extras_summary' });
  same('10: the summary counts the same extras as the cards', [r.ready, r.summary.bills, r.summary.total, r.summary.ktc, r.summary.open], [true, 4, 26000 + 9500 + 5000 + 10000, 26000, 24500]);

  fresh(); state.fail = 'pl_warehouse_shipping';
  var j = await send(billsRoute, { action: 'list' }); c = j.bills.filter(function (b) { return b.id === N.container; })[0];
  check('11: when the orders cannot be read, nothing is asked and the list says so', !c.extra && c.estimate_unread === true && /could not be read/.test(JSON.stringify(j.enrich_warn || j.enrichWarn || j)), Object.keys(j));
  r = await send(billsRoute, { action: 'bill_card', id: N.container });
  check('11b: the card then says that the invoices could not be read, never "no invoice"', /could not be read/.test(r.extra.invoices_error || ''), r.extra);
  r = await send(billsRoute, { action: 'save_extra_answer', id: N.container, extra_cents: 26000, extra_answer: { answer: 'ktc', note: 'Agreed with sales' } });
  same('11c: and no answer is saved', [r.http, state.data.bill_extra_answers.length], [503, 0]);

  // an answer given while validating is kept for the estimate of that check: the card after it has to use the same amount
  fresh(); var different = [];
  for (var id of [N.container, N.typed, N.invoice, N.changed]) {
    var b = billOf(id); var now = await S.checkShippingBill(fixture.db(state), b, state.data.vendor_bill_lines.filter(function (l) { return l.bill_id === id; }));
    var e = X.estimateFor(await card(id)); if (!now.estimate || now.estimate.cents !== e.cents || now.estimate.source !== e.source) { different.push([id, now.estimate, e]); }
  }
  same('12: a check made today and the card use the same amount and the same source', different, []);
  c = Object.assign(await card(N.typed), {}); var after = X.afterCheck(Object.assign({}, c, { price_check: { shipment_estimate: { source: 'warehouse', cents: 171000 } } }));
  same('13: after a new check of the open bill the new amount counts, not the one from the list', [X.estimateFor(after).cents, after.extra.extraCents], [171000, 8500]);

  console.log('Part 2: the rules');
  if (root === here) {
    var A = require(path.join(root, 'src/lib/bill-accepted.js'));
    var L = function (list) { return list.map(function (x) { return { description: x[0], amount: x[1] }; }); };
    var names = function (list, estimate, total) { var t = total || list.reduce(function (s, x) { return s + Number(x[1]); }, 0); return A.chargesOfExtra(L(list), { estimateCents: Math.round(estimate * 100), extraCents: Math.round((t - estimate) * 100) }).map(function (l) { return l.description; }); };
    same('20: the charges that make the extra', [names([['Line Haul', 1700], ['Detention', 120], ['Chassis', 80], ['Storage', 60]], 1700), names([['Line Haul', 1500], ['Rail move', 200], ['Detention', 70], ['Chassis', 50]], 1700), names([['Ocean freight', 3000], ['Doc fee', 75]], 3000)],
      [['Detention', 'Chassis', 'Storage'], ['Detention', 'Chassis'], ['Doc fee']]);
    same('21: nothing is said when the bill does not show it: one line, two possible lines, no lines, an amount missing', [names([['Line Haul', 1750]], 1700), names([['Line Haul', 1600], ['Rail A', 100], ['Rail B', 100]], 1700), A.chargesOfExtra([], { extraCents: 1, estimateCents: 1 }), A.chargesOfExtra(L([['Line Haul', 1700], ['Storage', null]]), { extraCents: 100, estimateCents: 170000 }), A.chargesOfExtra(L([['Line Haul', 1]]), null)], [[], [], [], [], []]);
    same('22: short names of charges', ['Detention 25 mints @$95/hr after 3 hours free', '1 Day storage after (1 day free)', 'Chassis (1 day extra)', 'Detention $ 87', '', 'Fuel surcharge'].map(A.shortCharge), ['Detention', '1 Day storage', 'Chassis', 'Detention', '', 'Fuel surcharge']);
    var x = { extraCents: 26000, estimateCents: 170000, billCents: 196000 }; var ch = L([['Detention', 120], ['Chassis', 80], ['Storage', 60]]);
    var gap = function (v, a) { return A.noteGap(Object.assign({ validated: true, notes: '', issue_notes: [], issue_decisions: [] }, v), x, ch, a || null); };
    var PLAIN = 'The note does not say why the extra was accepted.';
    same('23: the note says nothing about the extra', ['The invoice has been reviewed and confirmed to be correct.', 'rate approved', 'Release number corrected', 'تمت مراجعة الفاتورة'].map(function (t) { return gap({ notes: t }); }), [PLAIN, PLAIN, PLAIN, PLAIN]);
    same('24: these notes do say something about it, so the card says nothing', ['Detention proof approved', 'Sample Buyer caused the delay', 'rate and dentition verified', '$260 agreed with sales', 'they billed 80 more', 'Extra is ok', 'العميل دفع التخزين'].map(function (t) { return gap({ notes: t }); }), ['', '', '', '', '', '', '']);
    same('25: no note at all; not validated; no extra; already answered', [gap({}), gap({ validated: false, notes: 'ok' }), A.noteGap({ validated: true, notes: 'ok' }, null, [], null), gap({ notes: 'ok' }, { answer: 'ktc' })], ['No note says why the extra was accepted.', '', '', '']);
    same('26: the Hub asked about the amount and it was answered: the answer is shown, no more is said', gap({ notes: 'x', issue_decisions: [{ issue: 'Trucking billed more than the warehouse estimate', text: 'billed 1,960 vs estimate 1,700', note: 'This is the correct rate' }] }), '');
    var step = 'Say on the bill who paid the extra $1,260.00. At “Bill file” press “＋ Attach the bill”.';
    same('28: "What to do here" from the order: once answered only what is still to do stays', [A.stepLeft(step, null), A.stepLeft(step, { answer: null }) === step, A.stepLeft(step, { answer: { answer: 'ktc' } }), A.stepLeft('Say on the bill who paid the extra $260.00.', { answer: { answer: 'ktc' } }), A.stepLeft('', null)], [step, true, 'At “Bill file” press “＋ Attach the bill”.', '', '']);
    var day = function (d) { return d; };
    same('27: paid before anybody checked it, from the payments recorded on the bill', [
      A.paidEarly({ open: 0, created_at: '2026-09-20T12:00:00Z' }, [{ paid_date: '2026-08-10' }], '2026-10-02T15:00:00Z', day), A.paidEarly({ open: 40, created_at: '2026-08-01T12:00:00Z' }, [{ paid_date: '2026-08-10' }], '2026-10-02T15:00:00Z', day),
      A.paidEarly({ open: 0 }, [{ paid_date: '2026-08-10', voided: true }], '2026-10-02T15:00:00Z', day), A.paidEarly({ open: 0 }, [{ paid_date: '2026-10-02' }], '2026-10-02T15:00:00Z', day), A.paidEarly({ open: 0 }, [], '2026-10-02T15:00:00Z', day)],
      ['Paid 2026-08-10, before it was accepted and before it was in the Hub (2026-09-20).', 'Partly paid 2026-08-10, before it was accepted.', '', '', '']);
  }

  console.log('Part 3: the card');
  fresh();
  var Card = require(path.join(root, 'src/components/BillCard.jsx')).default; var wrote = [];
  async function draw(id, extra) {
    var b = await card(id);
    var page = mount(React.createElement(Card, Object.assign({ bill: b, payments: state.data.vendor_bill_payments.filter(function (p) { return p.bill_id === id; }), api: function (body) { return send(billsRoute, body); }, toast: { success: function () {} }, canManage: true, extrasReady: true,
      onWrite: function (w) { wrote.push(w); }, onChanged: function () {}, onClose: function () {} }, extra || {})));
    await page.settle(12); return page;
  }
  var p = await draw(N.container); var t = p.text();
  check('30: Estimate, Bill, Extra and the question stand on the card', /Estimate \$1,700\.00/.test(t) && /Bill \$1,960\.00/.test(t) && /Extra \$260\.00/.test(t) && /1 answer needed/.test(t) && /Who paid the extra \$260\.00\?/.test(t), t.slice(0, 900));
  check('31: who accepted it, when, the exact words and what was ticked', /Why it was accepted/.test(t) && /Clerk One/.test(t) && /The invoice was reviewed and is correct\./.test(t) && /Matches our records · Goods or services received · Charges are accurate/.test(t), t.slice(0, 900));
  check('32: which charges make the extra, and that the note does not say why', /Detention \$120\.00 · Chassis \$80\.00 · Storage \$60\.00/.test(t) && /The note does not say why the extra was accepted\./.test(t) && /Ask Clerk One\./.test(t), t.slice(0, 1200));
  check('33: it was paid before it was accepted, and before it was in the Hub', /before it was accepted and before it was in the Hub/.test(t), t.slice(0, 1200));
  check('34: the reasons stand before the charges and the file', t.indexOf('Why it was accepted') < t.indexOf('What was charged') && t.indexOf('What was charged') < t.indexOf('Bill file') && t.indexOf('Bill file') < t.indexOf('History'));
  p.press(p.button(/Send a message about this/));
  check('35: the button hands over the plain words, with the person and the day', wrote.length === 1 && /^The note does not say why the extra was accepted\. Clerk One accepted it on .+\.$/.test(wrote[0]), wrote);
  p.close();
  t = (await draw(N.container, { onWrite: null })).text();
  check('36: without Messages there is the sentence and no button', /does not say why/.test(t) && !/Send a message/.test(t));
  billOf(N.container).validated_by = 'someone-gone'; state.data.vendor_bill_events.forEach(function (x) { if (x.bill_id === N.container) { x.actor_id = 'someone-gone'; } });
  t = (await draw(N.container)).text();
  check('36b: a person the Hub cannot name: said once, and nobody is told to ask "(unknown person)"', /Name not found/.test(t) && /Ask about it\./.test(t) && !/unknown person/.test(t), t.slice(0, 900));
  fresh(); await send(billsRoute, { action: 'save_extra_answer', id: N.container, extra_cents: 26000, extra_answer: { answer: 'ktc', note: 'Agreed with sales' } });
  t = (await draw(N.container)).text();
  check('37: once answered: who paid it, and no more question or complaint', /KTC paid the extra \$260\.00/.test(t) && !/answer needed/.test(t) && !/does not say why/.test(t), t.slice(0, 1200));
  t = (await draw(N.two)).text();
  check('38: one bill for two orders says so beside the amount', /2 orders/.test(t) && /Under the estimate \$100\.00/.test(t) && !/Who paid the extra/.test(t), t.slice(0, 600));
  t = (await draw(N.rest)).text();
  check('39: the rest of an account statement: no estimate, and one line that says why', !/Estimate \$/.test(t) && /is the unpaid rest of a bill of \$9,600\.00/.test(t), t.slice(0, 900));
  t = (await draw(N.alone)).text();
  check('40: no expected amount: said in one line', /The Hub has no expected amount for this bill/.test(t), t.slice(0, 900));
  t = (await draw(N.pending)).text();
  check('41: a bill nobody validated yet has no "Why it was accepted"', /How it was validated/.test(t) && /Not validated yet/.test(t) && !/Why it was accepted/.test(t), t.slice(0, 700));

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });

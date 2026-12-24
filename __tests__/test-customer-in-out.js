// v55.83-AIT — Customer money in & out (Max, 23 Dec 2026: "all the payments, no matter what shipments going to per customer ... how much
// money he paid last week or this week ... he was invoiced something and then he put in this amount").
// The real calculation, the real screen parts and the real route, on made-up customers and amounts. Nothing here touches a database.
var path = require('path'); var fs = require('fs'); var Module = require('module');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key';
require(path.join(root, 'node_modules/sucrase/register'));
var React = require('react'); global.React = React; var RS = require('react-dom/server');
var M = require(path.join(root, 'src/lib/customer-in-out.js'));
var O = require(path.join(root, 'src/lib/customers-overview.js'));
var S = require(path.join(root, 'src/components/CustomerInOut.jsx'));
var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID; var OTHER = 'QnVzaW5lc3M6b3RoZXI=';
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 1100))); }
function same(label, got, want) { check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want }); }
console.log('AIT — Customer money in & out');

function inv(id, cust, date, total, o) { return Object.assign({ id: id, invoice_number: 'T' + id, accounting_customer_id: cust, invoice_date: date, total_amount: total, wave_imported_paid: 0, record_status: 'active', currency: 'USD', wave_business_id: US }, o || {}); }
var pn = 0; function pay(invId, line, date, amount, o) { return Object.assign({ id: 'p' + (++pn), accounting_invoice_id: invId, bank_transaction_id: line, payment_date: date, amount: amount, voided: false, sync_status: 'synced' }, o || {}); }
function credit(cust, line, amount, o) { return Object.assign({ id: 'c' + (++pn), accounting_customer_id: cust, source_transaction_id: line, amount: amount, status: 'open', wave_business_id: US, created_at: '2026-12-16T15:00:00Z' }, o || {}); }
var customers = [{ id: 'a', company_name: 'Dana Trading' }, { id: 'b', company_name: 'Sam Imports' }, { id: 'c', company_name: 'Lee Fabrics' }, { id: 'e', company_name: 'Kim Export', business_tag: 'egypt' }];

// ── weeks and months ──
same('This week is Monday to Sunday, seen from a Thursday', M.periodDates('week', '2026-12-24'), { from: '2026-12-21', to: '2026-12-27' });
same('A Sunday belongs to the week that ends that day', M.periodDates('week', '2026-12-27'), { from: '2026-12-21', to: '2026-12-27' });
same('A Monday starts its own week', M.periodDates('week', '2026-12-28'), { from: '2026-12-28', to: '2027-01-03' });
same('Last week', M.periodDates('lastweek', '2026-12-24'), { from: '2026-12-14', to: '2026-12-20' });
same('This month, a December', M.periodDates('month', '2026-12-24'), { from: '2026-12-01', to: '2026-12-31' });
same('Last month, asked in January', M.periodDates('lastmonth', '2027-01-05'), { from: '2026-12-01', to: '2026-12-31' });
same('February of a leap year', M.periodDates('month', '2028-02-10'), { from: '2028-02-01', to: '2028-02-29' });
same('Custom has no dates of its own', M.periodDates('custom', '2026-12-24'), null);

// ── one customer, the case Max described: invoiced, then he put in this amount ──
var lines = { L1: { date: '2026-12-15', amount: 9000, words: 'WIRE FROM DANA' }, L2: { date: '2026-12-22', amount: 1500, words: 'CHECK 88' }, L3: { date: '2026-12-16', amount: 700, words: 'WIRE SHARED' } };
var base = { customers: customers, lines: lines, insight: true, can_totals: true, floor: null,
  invoices: [inv(1, 'a', '2026-11-30', 5000), inv(2, 'a', '2026-12-14', 6000, { release_number: '1002-9001' }), inv(3, 'b', '2026-12-18', 400), inv(4, 'a', '2026-12-01', 10, { record_status: 'void' }), inv(5, 'a', '2026-12-02', 77, { currency: 'EUR' }),
    inv(6, 'e', '2026-12-15', 50000, { wave_business_id: OTHER })],
  payments: [pay(1, 'L1', '2026-12-15', 5000), pay(2, 'L1', '2026-12-15', 3500), pay(2, 'L2', '2026-12-22', 1500), pay(1, 'L9', '2026-12-15', 123, { voided: true }), pay(2, 'L3', '2026-12-16', 300), pay(3, 'L3', '2026-12-16', 400), pay(6, 'L8', '2026-12-16', 50000)],
  credits: [credit('a', 'L1', 500)] };
function one(x) { return M.customerMoney(Object.assign({}, base, { customer_id: 'a', from: '2026-12-14', to: '2026-12-20' }, x || {})); }
var w = one();
same('The balance before the week is the older invoice', w.opening, 5000);
same('Invoiced in the week, and how many', [w.invoiced, w.invoices], [6000, 1]);
same('Paid in the week: both deposits, with the part kept as credit', [w.paid, w.deposits], [9300, 2]);
same('Balance after = before + invoiced − paid', w.closing, 1700);
same('Every line in order, with the balance after it', w.lines.map(function (e) { return [e.date, e.kind, e.out, e.in, e.balance]; }), [['2026-12-14', 'invoice', 6000, 0, 11000], ['2026-12-15', 'deposit', 0, 9000, 2000], ['2026-12-16', 'deposit', 0, 300, 1700]]);
var dep = w.lines[1];
same('One deposit is ONE line and lists the invoices it paid', dep.pieces.map(function (x) { return [x.number, x.amount]; }), [['T1', 5000], ['T2', 3500]]);
same('The part of it kept as credit', [dep.credit, dep.deposit_total, dep.elsewhere, dep.no_money], [500, 9000, 0, 0]);
same('A deposit shared with another customer counts only this customer’s part', [w.lines[2].in, w.lines[2].deposit_total, w.lines[2].elsewhere], [300, 700, 400]);
same('Invoices in another currency are only counted, never added, and only those of the dates', [w.other_currency_invoices, one({ from: '2026-12-01' }).other_currency_invoices, one({ from: '2026-12-01', floor: '2026-12-10' }).other_currency_invoices], [0, 1, 0]);
var next = one({ from: '2026-12-21', to: '2026-12-27' });
same('The next week starts where this one ended', [next.opening, next.paid, next.closing], [1700, 1500, 200]);
same('No dates = everything', [one({ from: '', to: '' }).opening, one({ from: '', to: '' }).closing], [0, 200]);

// ── a deposit never gives more than the bank received ──
var dbl = one({ credits: [credit('b', 'L1', 500, { id: 'x1', created_at: '2026-12-15T01:00:00Z' }), credit('a', 'L1', 500, { id: 'x2', created_at: '2026-12-15T02:00:00Z' })] });
same('Two credits on the same money: the customer whose invoice it paid keeps it', [dbl.paid, dbl.no_money], [9300, 0]);
var dblB = one({ customer_id: 'b', credits: [credit('b', 'L1', 500, { created_at: '2026-12-15T01:00:00Z' }), credit('a', 'L1', 500, { created_at: '2026-12-15T02:00:00Z' })] });
same('The second credit has no money behind it: shown, counted nowhere', [dblB.paid, dblB.deposits, dblB.no_money, dblB.lines.filter(function (e) { return e.kind === 'deposit'; }).length], [400, 1, 500, 2]);
check('A used or cancelled credit is not money', one({ credits: [credit('a', 'L1', 500, { status: 'applied' })] }).paid === 8800);

// ── the cases Codex named, 24 Dec 2026 ──
var X = { invoices: [inv(1, 'a', '2026-12-01', 80), inv(2, 'b', '2026-12-01', 50)], lines: { D: { date: '2026-12-15', amount: 100, words: 'D' } } };
function pair(x) { var q = Object.assign({}, X, x); return { a: one(q), b: one(Object.assign({ customer_id: 'b' }, q)), all: all(q) }; }
var c1 = pair({ payments: [pay(1, 'D', '2026-12-15', 80)], credits: [credit('b', 'D', 20, { created_at: '2026-12-15T01:00:00Z' }), credit('a', 'D', 20, { created_at: '2026-12-15T02:00:00Z' })] });
same('$100 in, $80 on A, a credit of $20 for B and one for A: the list and each customer’s page say the same, together $100', [c1.a.paid, c1.b.paid, c1.all.rows.map(function (r) { return [r.name, r.paid]; }), c1.all.totals.paid], [100, 0, [['Dana Trading', 100], ['Sam Imports', 0]], 100]);
var c2 = pair({ payments: [pay(1, 'D', '2026-12-15', 80, { created_at: '2026-12-15T01:00:00Z' }), pay(2, 'D', '2026-12-15', 50, { created_at: '2026-12-15T02:00:00Z' })], credits: [] });
same('$80 on A and $50 on B from a $100 deposit: $100 is counted, $30 is shown as not covered', [c2.a.paid, c2.b.paid, c2.b.no_money, c2.b.to_check, c2.all.totals.paid, c2.all.totals.deposits, c2.all.rows[1].to_check], [80, 20, 30, 1, 100, 1, 1]);
same('$50 and $50 from one deposit is one deposit', pair({ payments: [pay(1, 'D', '2026-12-15', 50), pay(2, 'D', '2026-12-15', 50)], credits: [] }).all.totals.deposits, 1);
[['pending', { pending: true }, 'is not final at the bank yet'], ['a duplicate', { review_status: 'duplicate' }, 'is marked as a duplicate'], ['money that went out', { direction: 'out' }, 'is money that went out'], ['of another company', { wave_business_id: OTHER }, 'belongs to another company']].forEach(function (k) {
  var bad = pair({ payments: [pay(1, 'D', '2026-12-15', 80)], credits: [], lines: { D: Object.assign({ date: '2026-12-15', amount: 100, words: 'D' }, k[1]) } });
  same('A payment on a bank line that is ' + k[0] + ' is not money: shown, said why, not counted', [bad.a.paid, bad.a.no_money, bad.a.closing, bad.all.totals.deposits, S.checkText(bad.a.lines[0]).indexOf('$80.00 is not counted: the bank line it was matched to ' + k[2]) === 0], [0, 80, 80, 0, true]);
});
same('A payment whose bank line is gone is said too', [one(Object.assign({}, X, { payments: [pay(1, 'nowhere', '2026-12-15', 80)], credits: [] })).lines.map(function (e) { return [e.problem, e.in]; })], [[['is no longer in the bank list', 0]]]);
var hc = one(Object.assign({}, X, { customer_id: 'b', payments: [pay(1, 'D', '2026-12-15', 80), pay(2, 'D', '2026-12-15', 50, { created_at: '2026-12-16' })], credits: [], lines: { D: { date: '2026-12-15', amount: 100, words: '', hidden: true } } }));
check('A hidden bank line that does not add up: “to check”, and no amount that would tell how big it is', hc.to_check === 1 && hc.paid === 0 && JSON.stringify(hc.lines).indexOf('20') === JSON.stringify(hc.lines).indexOf('2026') && JSON.stringify(hc.lines).indexOf('30,') < 0 && /Somebody who can see that bank account/.test(S.checkText(hc.lines[0])), hc.lines);
// a history window: the same rules as Customers overview
var F0 = { floor: '2026-12-10', from: '2026-12-10', to: '', credits: [], lines: { D: { date: '2026-12-15', amount: 100, words: 'D' }, D0: { date: '2026-12-02', amount: 40, words: 'OLD' } } };
var f1 = one(Object.assign({}, F0, { invoices: [inv('OLD77', 'a', '2026-11-01', 900, { release_number: '1002-9777', settled_at: '2026-12-16T10:00:00Z' })], payments: [pay('OLD77', 'D', '2026-12-15', 100)] }));
check('An older invoice is never named: not by its settlement today, not under a payment of today', f1.lines.length === 1 && f1.paid === 100 && JSON.stringify(f1).indexOf('OLD77') < 0 && JSON.stringify(f1).indexOf('9777') < 0 && JSON.stringify(f1).indexOf('800') < 0, f1.lines);
check('… the screen says it in words', txt(React.createElement(S.OneCustomer, { data: f1, onInvoice: function () {} })).indexOf('from before the dates you can see') > 0);
var f2 = one(Object.assign({}, F0, { invoices: [inv(9, 'a', '2026-12-12', 500, { wave_imported_paid: 60, settled_at: '2026-12-16T10:00:00Z' })], payments: [pay(9, 'D0', '2026-12-02', 40)] }));
same('An invoice with a payment they may not see: the invoice stays, what is paid or left on it is not told', f2.lines.map(function (e) { return [e.kind, e.out, e.in]; }), [['invoice', 500, 0]]);
var warned = one(Object.assign({}, X, { customer_id: 'b', payments: [pay(1, 'D', '2026-12-15', 80), pay(2, 'D', '2026-12-15', 50, { created_at: '2026-12-16' })], credits: [] }));
check('Before printing it is said on top that a payment does not add up, and only then', txt(React.createElement(S.OneCustomer, { data: warned, onInvoice: function () {} })).indexOf('1 payment on this page does not add up with the bank.') > 0 && txt(React.createElement(S.OneCustomer, { data: f1, onInvoice: function () {} })).indexOf('does not add up') < 0);
same('A printed copy says “an older invoice” for it, without a number', S.lineText(f1.lines[0], true), 'Payment received for an older invoice ($100.00)');
same('A settlement dated before the window is not told', one(Object.assign({}, F0, { invoices: [inv(9, 'a', '2026-12-12', 500, { settled_at: '2026-12-01T10:00:00Z' })], payments: [] })).lines.map(function (e) { return e.kind; }), ['invoice']);
check('The bank’s words of a hidden line are dropped here too, whatever is handed in', JSON.stringify(one(Object.assign({}, X, { payments: [pay(1, 'D', '2026-12-15', 80)], credits: [], lines: { D: { date: '2026-12-15', amount: 100, words: 'SECRET WORDS', hidden: true } } }))).indexOf('SECRET') < 0);
check('The words of another company’s line are dropped here too, whatever is handed in', JSON.stringify(one(Object.assign({}, X, { payments: [pay(1, 'D', '2026-12-15', 80)], credits: [], lines: { D: { date: '2026-12-15', amount: 100, words: 'SECRET WORDS', wave_business_id: OTHER } } }))).indexOf('SECRET') < 0);
same('A credit made before the window is not told', one(Object.assign({}, F0, { invoices: [], payments: [], credits: [credit('a', 'D', 30, { created_at: '2026-12-01T10:00:00Z' })] })).lines, []);

// ── paid in Wave, closed, settled ──
var old = { invoices: [inv(1, 'a', '2026-03-01', 1000, { wave_imported_paid: 400 }), inv(2, 'a', '2026-03-02', 150, { wave_imported_paid: 150, closed_reason: 'Under $200 left', closed_amount: 150 }), inv(3, 'a', '2026-03-03', 800, { settled_at: '2026-12-15T12:00:00Z' })], payments: [pay(3, 'L2', '2026-12-22', 100)], credits: [] };
var o1 = one(Object.assign({ from: '', to: '' }, old));
same('Money paid in Wave stands apart from “paid”, and so do closed and settled', [o1.paid, o1.wave, o1.closed, o1.settled, o1.closing], [100, 400, 150, 700, 600]);
same('A week with only a settled invoice', one(old).lines.map(function (e) { return e.kind; }), ['settled']);

// ── what somebody may not see ──
var fl = one({ floor: '2026-12-15', from: '2026-12-01' });
same('A history window: nothing from before it, and no balance that would tell it', [fl.lines.length, fl.lines[0].date, fl.opening, fl.closing, fl.lines[0].balance, fl.from], [2, '2026-12-15', null, null, null, '2026-12-15']);
check('… and the older amounts are nowhere in the answer', JSON.stringify(fl).indexOf('11000') < 0 && JSON.stringify(fl).indexOf('"invoice"') < 0);
var ni = one({ insight: false });
same('Without Managerial insight: the lines stay, totals and balances go', [ni.lines.length, ni.opening, ni.closing, ni.paid, ni.invoiced, ni.lines[1].balance, ni.lines[1].in], [3, null, null, null, null, null, 9000]);
var hid = one({ lines: Object.assign({}, lines, { L3: { date: '2026-12-16', amount: 700, words: '', hidden: true } }) });
same('A line on an account this person may not see: no words, no deposit total', [hid.lines[2].words, hid.lines[2].deposit_total, hid.lines[2].elsewhere, hid.lines[2].in], ['', null, null, 300]);

// ── all customers ──
function all(x) { return M.allCustomersMoney(Object.assign({}, base, { from: '2026-12-14', to: '2026-12-20' }, x || {})); }
var A = all();
same('Who paid most comes first', A.rows.map(function (r) { return [r.name, r.paid, r.deposits, r.last_paid, r.invoiced, r.balance]; }), [['Dana Trading', 9300, 2, '2026-12-16', 6000, 1700], ['Sam Imports', 400, 1, '2026-12-16', 400, 0]]);
same('The totals', [A.totals.paid, A.totals.invoiced, A.totals.paying, A.totals.deposits], [9700, 6400, 2, 2]); // the deposit shared by both is ONE deposit
check('Egypt is never on it', JSON.stringify(A).indexOf('Kim') < 0 && JSON.stringify(A).indexOf('50000') < 0);
same('Without the totals switch there is no grand total', all({ can_totals: false }).totals, null);
var R1 = all({ insight: false });
same('A restricted list has no amounts and is sorted by name, so the order tells nothing', [R1.rows.map(function (r) { return [r.name, r.paid, r.invoiced, r.balance]; }), R1.totals, JSON.stringify(R1).indexOf('"sort"') < 0], [[['Dana Trading', null, null, null], ['Sam Imports', null, null, null]], null, true]);

// ── the same total as Customers overview, on 400 made-up companies ──
var seed = 7; function rnd(n) { seed = (seed + 0x6D2B79F5) | 0; var z = Math.imul(seed ^ (seed >>> 15), 1 | seed); z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z; return ((z ^ (z >>> 14)) >>> 0) % n; } function dayOf(n) { return new Date(Date.UTC(2026, 0, 1) + n * 86400000).toISOString().substring(0, 10); }
var wrong = null; var looked = 0;
for (var g = 0; g < 400 && !wrong; g++) {
  var I = [], P = [], C = [], L = {};
  for (var i = 0; i < 6; i++) { var tot = (rnd(900000) + 1) / 100; var how = rnd(6); I.push(inv('g' + i, rnd(2) ? 'a' : 'b', dayOf(rnd(350)), tot, how === 0 ? { wave_imported_paid: Math.floor(tot * 50) / 100 } : how === 1 ? { wave_imported_paid: tot, closed_reason: 'x', closed_amount: Math.floor(tot * 30) / 100 } : how === 2 ? { settled_at: dayOf(rnd(350)) + 'T10:00:00Z' } : how === 3 ? { record_status: 'void' } : {})); }
  for (var k = 0; k < 5; k++) { var parts = [(rnd(300000) + 1) / 100, (rnd(300000) + 1) / 100, rnd(2) ? (rnd(90000) + 1) / 100 : 0]; var id = 'B' + k; L[id] = { date: dayOf(rnd(350)), amount: Math.round((parts[0] + parts[1] + parts[2]) * 100) / 100 + rnd(3), words: '' };
    P.push(pay('g' + rnd(6), id, L[id].date, parts[0], rnd(9) ? {} : { voided: true })); P.push(pay('g' + rnd(6), id, L[id].date, parts[1])); if (parts[2]) { C.push(credit(rnd(2) ? 'a' : 'b', id, parts[2])); } }
  var rep = O.buildCustomersOverview({ customers: customers, invoices: I, payments: P, credits: C, warehouse: [], from: null, to: null, today: '2026-12-24', business: 'US' });
  ['a', 'b'].forEach(function (id) {
    var row = rep.rows.filter(function (r) { return r.customer_id === id; })[0]; var mine = M.customerMoney({ customers: customers, invoices: I, payments: P, credits: C, lines: L, customer_id: id, insight: true });
    var over = row ? (row.invoices || []).reduce(function (s, v) { return s + (v.overpaid || 0); }, 0) : 0; var want = row ? row.owed - over - (row.credit_held || 0) : 0; looked += row ? 1 : 0;
    var split = M.customerMoney({ customers: customers, invoices: I, payments: P, credits: C, lines: L, customer_id: id, insight: true, from: '2026-06-01', to: '2026-07-01' }); var rest = M.customerMoney({ customers: customers, invoices: I, payments: P, credits: C, lines: L, customer_id: id, insight: true, from: '2026-07-02' });
    if (Math.abs(mine.closing - want) > 0.005 || Math.abs(split.closing - rest.opening) > 0.005 || Math.abs(rest.closing - mine.closing) > 0.005) { wrong = { g: g, id: id, mine: mine.closing, want: want, split: split.closing, rest: rest.opening }; }
  });
}
check('The balance is the one of Customers overview (owed − overpaid − credit held), and one period ends where the next begins (' + looked + ' ledgers)', !wrong && looked > 500, wrong || looked);

// ── and with everything that can be wrong at once, on 300 made-up companies: money is never made up, and the list always agrees with the page ──
var off = null; var deposits2 = 0;
for (var h = 0; h < 300 && !off; h++) {
  var I2 = [], P2 = [], C2 = [], L2 = {}; var who = ['a', 'b', 'c'];
  for (var i2 = 0; i2 < 7; i2++) { I2.push(inv('h' + i2, who[rnd(3)], dayOf(200 + rnd(150)), (rnd(90000) + 1) / 100, rnd(5) ? {} : { settled_at: dayOf(250 + rnd(90)) + 'T10:00:00Z' })); }
  for (var k2 = 0; k2 < 5; k2++) { var id2 = 'H' + k2; L2[id2] = Object.assign({ date: dayOf(200 + rnd(150)), amount: (rnd(60000) + 1) / 100, words: '' }, [{}, {}, {}, {}, { pending: true }, { direction: 'out' }][rnd(6)]);
    for (var m2 = 0; m2 < 3; m2++) { P2.push(pay('h' + rnd(7), id2, L2[id2].date, ((rnd(40000) + 1) / 100) * (rnd(8) ? 1 : -1), { created_at: dayOf(200 + rnd(150)) })); } if (rnd(2)) { C2.push(credit(who[rnd(3)], id2, (rnd(20000) + 1) / 100, { created_at: dayOf(200 + rnd(150)) })); } }
  [null, dayOf(260)].forEach(function (fl2) {
    var q2 = { customers: customers, invoices: I2, payments: P2, credits: C2, lines: L2, insight: true, can_totals: true, floor: fl2, from: dayOf(230), to: dayOf(330) }; var A2 = M.allCustomersMoney(q2); var per = {}; var sum = 0;
    who.forEach(function (c) { var d2 = M.customerMoney(Object.assign({ customer_id: c }, q2)); var r2 = A2.rows.filter(function (r) { return r.customer_id === c; })[0]; sum += d2.paid; 
      if (Math.abs((r2 ? r2.paid : 0) - d2.paid) > 0.004 || Math.abs((r2 ? r2.invoiced : 0) - d2.invoiced) > 0.004 || (!fl2 && r2 && Math.abs(r2.balance - d2.closing) > 0.004)) { off = { h: h, c: c, r: r2, paid: d2.paid }; } });
    var E2 = M.moneyEvents(q2).by; Object.keys(E2).forEach(function (c) { E2[c].forEach(function (e) { if (e.kind === 'deposit') { per[e.line] = (per[e.line] || 0) + e.in / 100; } }); }); deposits2 += Object.keys(per).length;
    if (Math.abs(sum - A2.totals.paid) > 0.004) { off = { h: h, sum: sum, total: A2.totals.paid }; }
    Object.keys(per).forEach(function (l2) { if (per[l2] > (L2[l2].pending || L2[l2].direction ? 0 : L2[l2].amount) + 0.004) { off = { h: h, line: l2, per: per[l2], bank: L2[l2] }; } });
  });
}
check('Never more than the bank received, and the list of all customers agrees with every customer’s own page', !off && deposits2 > 1000, off || deposits2);

// ── money on no invoice yet ──
function bank(id, d, amount, o) { return Object.assign({ id: id, date: d, posted_date: d, amount: -amount, amount_abs: amount, direction: 'in', wave_business_id: US, account_type: 'depository', classification: 'customer_payment', review_status: null, pending: false, name: 'WIRE ' + id }, o || {}); }
var U = { from: '2026-12-14', to: '2026-12-20', payments: [pay(1, 'u1', '2026-12-15', 100), pay(1, 'u2', '2026-12-15', 60)], credits: [credit('a', 'u2', 15)], splits: [{ bank_transaction_id: 'u2', split_amount: 5, linked_type: 'bill' }], parked: [{ bank_transaction_id: 'u4', amount: 80, status: 'open' }],
  bank: [bank('u1', '2026-12-15', 100), bank('u2', '2026-12-15', 100), bank('u3', '2026-12-18', 6455), bank('u4', '2026-12-17', 80, { classification: null }), bank('u5', '2026-12-16', 900, { classification: null }), bank('card', '2026-12-16', 20035, { account_type: 'credit' }), bank('dup', '2026-12-16', 1, { review_status: 'duplicate' }),
    bank('tr', '2026-12-16', 2, { transfer_group_id: 'z' }), bank('pend', '2026-12-16', 3, { pending: true }), bank('int', '2026-12-16', 4, { classification: 'interest' }), bank('eg', '2026-12-16', 5, { wave_business_id: OTHER }), bank('late', '2026-12-21', 6), bank('gone', '2026-12-16', 7)], taken: { gone: true } };
var um = M.unmatchedDeposits(U);
same('What still waits: a whole deposit, a parked one and the rest of a half-used one', um.sure.map(function (x) { return [x.id, x.left, x.amount]; }), [['u3', 6455, 6455], ['u4', 80, 80], ['u2', 20, 100]]);
same('… and its total, to the cent', um.sure_total, 6555);
same('What nobody sorted yet is apart, never in that total', um.unsorted.map(function (x) { return x.id; }), ['u5']);
same('A deposit that is partly on something else (not an invoice) is not called customer money for that', M.unmatchedDeposits({ from: '2026-12-14', to: '2026-12-20', payments: [], splits: [{ bank_transaction_id: 'sp', split_amount: 40, linked_type: 'bill' }], bank: [bank('sp', '2026-12-16', 100, { classification: null })] }).unsorted.map(function (x) { return [x.id, x.left]; }), [['sp', 60]]);
check('Card accounts, transfers, pending, duplicates, Egypt and lines used elsewhere are not in it', !um.sure.concat(um.unsorted).some(function (x) { return ['card', 'dup', 'tr', 'pend', 'int', 'eg', 'late', 'gone'].indexOf(x.id) >= 0; }));
same('Before June 2026 deposits were matched in Wave: counted, not called unmatched', [M.unmatchedDeposits({ from: '2026-05-01', to: '2026-05-31', payments: [], bank: [bank('may', '2026-05-10', 9)] }).sure.length, M.unmatchedDeposits({ from: '2026-05-01', to: '2026-05-31', payments: [], bank: [bank('may', '2026-05-10', 9)] }).before_june], [0, 1]);
same('Long numbers in the bank text are cut to 4 digits', M.bankWords({ name: 'WIRE REF 123456789012 ACCT 00-11-22-3344' }), 'WIRE REF …9012 ACCT …3344');

// ── the screen and the paper ──
function txt(el) { return RS.renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' '); }
var t1 = txt(React.createElement(S.OneCustomer, { data: w, onInvoice: function () {} }));
['Owed on Dec 14, 2026', 'Owed after Dec 20, 2026', '$5,000.00', 'Paid in these dates', '$9,300.00', '2 payments', 'Payment received for invoices T1 $5,000.00 , T2 $3,500.00', '$500.00 kept as credit', 'the deposit was $700.00, the other $400.00 is not on this customer', '$1,700.00', 'Balance after these dates'].forEach(function (x) { check('One customer shows: ' + x, t1.indexOf(x) >= 0, t1); });
check('Restricted: says so, and shows no total', txt(React.createElement(S.OneCustomer, { data: ni, onInvoice: function () {} })).indexOf('Restricted') >= 0);
check('More written than the money is said in words', txt(React.createElement(S.OneCustomer, { data: dblB, onInvoice: function () {} })).indexOf('$500.00 more was written on invoices or kept as credit than this deposit brought in. It is not counted.') >= 0);
var t2 = txt(React.createElement(S.AllCustomers, { data: A, unmatched: um, onPick: function () {} }));
['2 deposits from 2 customers', 'Dana Trading', '$9,300.00', 'All 2 customers', 'Came in, but on no invoice yet: 3 deposits, $6,555.00', '1 more deposit nobody has sorted yet'].forEach(function (x) { check('All customers shows: ' + x, t2.indexOf(x) >= 0, t2); });
check('When the deposits could not be read it says so, not “none”', txt(React.createElement(S.AllCustomers, { data: A, unmatched: null, note: 'could not be read just now', onPick: function () {} })).indexOf('could not be read just now') >= 0);
same('Below zero is a credit, not a minus', [S.balanceText(-12.5), S.balanceText(0), S.balanceText(null)], ['$12.50 credit', '$0.00', 'not shown']);
var paper = S.printHtml({ mode: 'one', one: one({ customers: [{ id: 'a', company_name: 'Dana <b>& Co' }] }) }, '2026-12-24');
check('The printed copy has the customer, the dates and the balances', paper.indexOf('Dana &lt;b&gt;&amp; Co') > 0 && paper.indexOf('Dec 14, 2026 to Dec 20, 2026') > 0 && paper.indexOf('$1,700.00') > 0);
check('… and never the bank’s words or another customer’s part', paper.indexOf('WIRE') < 0 && paper.indexOf('$400.00') < 0 && paper.indexOf('$700.00') < 0);
var sh = S.sheetRows({ mode: 'one', one: w }); same('Excel gets numbers, not text', [sh.length, sh[2][2], sh[3][3], sh[5][4]], [6, 6000, 9000, 1700]);

// ── the real route: who gets in, and what a person without the bank switch gets ──
var world = { perms: {}, floor: null, tables: {}, priv: { ids: {} } };
function table(name, not) { var rows = (world.tables[name] || []).filter(function (r) { return !(not && not[r.id]); }); var f = [];
  var q = { select: function () { return q; }, order: function () { return q; }, eq: function (k, v) { f.push(function (r) { return r[k] === v; }); return q; }, in: function (k, v) { f.push(function (r) { return v.indexOf(r[k]) >= 0; }); return q; }, gte: function (k, v) { f.push(function (r) { return r[k] >= v; }); return q; }, lte: function (k, v) { f.push(function (r) { return r[k] <= v; }); return q; },
    range: function (a, b) { if (world.broken === name) { return Promise.resolve({ data: null, error: { message: 'down' } }); } return Promise.resolve({ data: rows.filter(function (r) { return f.every(function (x) { return x(r); }); }).slice(a, b + 1), error: null }); } };
  ['insert', 'update', 'delete', 'upsert', 'rpc'].forEach(function (k) { q[k] = function () { throw new Error('the route tried to write'); }; }); return q; }
var fakes = { '@supabase/supabase-js': { createClient: function () { return { from: table }; } }, 'next/server': { NextResponse: { json: function (b, o) { return { status: (o && o.status) || 200, body: b }; } } },
  'verified-caller': { verifiedCaller: function (req) { return Promise.resolve(req.who ? { userId: req.who } : { error: 'Sign in again.', status: 401 }); } },
  'server-permissions': { assertPermission: function (db, u, key) { return Promise.resolve({ ok: world.perms[key] === true, ctx: { isSuperAdmin: false } }); } },
  'visibility-window-server': { windowFloorFor: function () { return Promise.resolve({ floor: world.floor }); } },
  'private-accounts-server': { privateScope: function () { return Promise.resolve(world.priv); }, isPrivateRow: function (r, s) { return !!s.ids[r.account_id]; } },
  'payroll-bills': { payrollBillScope: function () { return Promise.resolve(world.payrollDown ? { error: 'down' } : {}); }, payrollFilteredDb: function (db) { return { from: function (n) { return n === 'bank_transactions' ? table(n, world.payroll) : table(n); } }; } }, 'bank-line-exclusive': { occupiedLines: function () { return Promise.resolve({ taken: {} }); } } };
var load0 = Module._load; Module._load = function (req) { var k = String(req).split('/').pop(); return fakes[req] || fakes[k] || load0.apply(this, arguments); };
var route = require(path.join(root, 'src/app/api/accounting/customer-in-out/route.js')); Module._load = load0;
world.tables = { accounting_customers: customers, accounting_invoices: base.invoices, accounting_invoice_payments: base.payments, customer_credits: base.credits, unapplied_deposits: [], bank_transaction_splits: [],
  bank_transactions: [bank('L1', '2026-12-15', 9000, { name: 'WIRE FROM DANA' }), bank('L2', '2026-12-22', 1500), bank('L3', '2026-12-16', 700, { account_id: 'secret', name: 'PRIVATE WORDS' }), bank('n1', '2026-12-17', 321, { name: 'NEW WIRE' }), bank('n2', '2026-12-17', 654, { account_id: 'secret', name: 'PRIVATE DEPOSIT' })] };
function ask(body, who) { return route.POST({ who: who === undefined ? 'u1' : who, json: function () { return Promise.resolve(Object.assign({ date_from: '2026-12-14', date_to: '2026-12-20' }, body || {})); } }); }
var FULL = { 'ar.view_invoice_balances': true, 'accounting.managerial_insight': true, 'accounting.view_totals': true, 'bank_transactions.view': true };
(async function () {
  world.perms = FULL; world.priv = { ids: { secret: 1 } };
  var no = await ask({}, null); same('Not signed in: refused', no.status, 401);
  world.perms = {}; var np = await ask({}); same('Without the AR switch: refused, and it says which switch', [np.status, /AR: View Invoice Balances/.test(np.body.error)], [403, true]);
  world.perms = FULL; var r = await ask({ customer_id: 'a' });
  same('The route gives the same ledger', [r.status, r.body.one.opening, r.body.one.paid, r.body.one.closing], [200, 5000, 9300, 1700]);
  check('Nothing of a private account leaves the server: not the words, not the deposit total, not an unmatched deposit', JSON.stringify(r.body).indexOf('PRIVATE') < 0 && JSON.stringify(r.body).indexOf('654') < 0 && r.body.one.lines[2].deposit_total === null, r.body.one.lines[2]);
  var ra = await ask({}); same('All customers, with the deposit that is on no invoice', [ra.body.all.rows.length, ra.body.unmatched.sure.map(function (x) { return [x.words, x.left]; })], [2, [['NEW WIRE', 321]]]);
  world.perms = Object.assign({}, FULL, { 'bank_transactions.view': false }); var nb = await ask({});
  check('Without the bank switch: no unmatched deposits and no bank words, and it says why', nb.body.unmatched === null && /Bank: View Transactions/.test(nb.body.unmatched_note) && JSON.stringify(await ask({ customer_id: 'a' })).indexOf('WIRE FROM DANA') < 0);
  world.perms = Object.assign({}, FULL, { 'accounting.view_totals': false }); var nt = await ask({}); same('Without the totals switch: the deposits stay, their company total goes', [nt.body.unmatched.sure.length, nt.body.unmatched.sure_total, nt.body.all.totals], [1, null, null]); world.perms = FULL;
  world.payroll = { L1: 1, n1: 1 }; var py = await ask({ customer_id: 'a' }); var pyA = await ask({}); check('A payroll bank line is hidden for linked deposits too: no words, no deposit total', JSON.stringify(py.body).indexOf('WIRE FROM DANA') < 0 && py.body.one.lines[1].deposit_total === null && py.body.one.paid === 9300 && pyA.body.unmatched.sure.length === 0, py.body.one.lines[1]); world.payroll = null;
  world.payrollDown = true; var pd = await ask({ customer_id: 'a' }); check('When the payroll rule cannot be read, every bank line is treated as hidden', pd.body.ok === true && JSON.stringify(pd.body).indexOf('WIRE') < 0 && pd.body.unmatched === null); world.payrollDown = false;
  var keepP = world.tables.accounting_invoice_payments; world.tables.accounting_invoice_payments = [pay(1, 'L2', '2026-12-22', 1400), pay(3, 'L2', '2026-12-22', 400, { created_at: '2026-12-23' })]; var wk = { date_from: '2026-12-21', date_to: '2026-12-27' };
  var rb = await ask(Object.assign({ customer_id: 'b' }, wk)); var rl = await ask(wk); same('Asked for one customer, the route still shares a deposit over everybody', [rb.body.one.paid, rb.body.one.no_money, rl.body.all.totals.paid], [100, 300, 1500]);
  world.tables.accounting_invoice_payments = [pay(1, 'L2', '2026-12-22', 1200)]; var keepC = world.tables.customer_credits; world.tables.customer_credits = [credit('b', 'L2', 300, { created_at: '2026-12-22T01:00:00Z' }), credit('a', 'L2', 300, { created_at: '2026-12-22T02:00:00Z' })];
  var cA = await ask(Object.assign({ customer_id: 'a' }, wk)), cB = await ask(Object.assign({ customer_id: 'b' }, wk)), cL = await ask(wk);
  same('… and its credits: the payer first, the same on the page of one customer and in the list of all', [cA.body.one.paid, cB.body.one.paid, cL.body.all.rows.map(function (r) { return r.paid; }).sort(), cL.body.all.totals.paid], [1500, 0, [0, 1500], 1500]);
  world.tables.customer_credits = []; var L2row = world.tables.bank_transactions.filter(function (t) { return t.id === 'L2'; })[0];
  for (var pk of [['pending', true], ['review_status', 'duplicate'], ['direction', 'out'], ['wave_business_id', OTHER]]) { var was = L2row[pk[0]]; L2row[pk[0]] = pk[1]; var pr = await ask(Object.assign({ customer_id: 'a' }, wk)); L2row[pk[0]] = was; same('The route hands over “' + pk[0] + '”: the payment is not counted', [pr.body.one.paid, pr.body.one.no_money], [0, 1200]); }
  // Codex 24 Dec 02:25Z: what is really sent back, as text
  var ids2 = world.tables.bank_transactions.map(function (t) { return '"' + t.id + '"'; }); function leaks(j) { return ids2.filter(function (x) { return j.indexOf(x) >= 0; }); }
  var keepRow = Object.assign({}, L2row); Object.assign(L2row, { wave_business_id: OTHER, name: 'WORDS OF THE OTHER COMPANY', amount: -98765, amount_abs: 98765, date: '2026-12-23', posted_date: '2026-12-23' });
  var fx = await ask(Object.assign({ customer_id: 'a' }, wk)); var fl = await ask(wk); var fj = JSON.stringify(fx.body) + JSON.stringify(fl.body);
  check('A payment on another company’s bank line: said and not counted, and nothing of that line is sent: no words, amount, date or number', fx.body.one.paid === 0 && fx.body.one.no_money === 1200 && fx.body.one.lines[0].problem === 'belongs to another company' && fx.body.one.lines[0].date === '2026-12-22' && fj.indexOf('OTHER COMPANY') < 0 && fj.indexOf('98765') < 0 && leaks(fj).length === 0, [fx.body.one.lines, leaks(fj)]);
  Object.assign(L2row, keepRow, { account_id: 'secret' }); var hx = JSON.stringify((await ask(Object.assign({ customer_id: 'a' }, wk))).body); Object.assign(L2row, keepRow, { account_id: keepRow.account_id });
  var vx = JSON.stringify((await ask(Object.assign({ customer_id: 'a' }, wk))).body); same('The number of a bank line is never sent, hidden or not', [leaks(hx), leaks(vx)], [[], []]);
  world.tables.customer_credits = keepC; world.tables.accounting_invoice_payments = keepP;
  world.perms = FULL; world.broken = 'unapplied_deposits'; var br = await ask({}); same('One part that cannot be read never hides the ledger and never reads as “none”', [br.body.ok, br.body.all.rows.length, br.body.unmatched, /could not be read/.test(br.body.unmatched_note)], [true, 2, null, true]);
  world.broken = 'accounting_invoice_payments'; var br2 = await ask({}); same('Payments that cannot be read: an error, never a wrong balance', [br2.status, br2.body.ok], [500, undefined]); world.broken = null;
  same('A wrong date, dates the wrong way round, an unknown customer', [(await ask({ date_from: '24/12' })).status, (await ask({ date_from: '2026-12-21' })).status, (await ask({ customer_id: 'zz' })).status], [400, 400, 404]);
  world.floor = '2026-12-16'; var wf = await ask({ customer_id: 'a' }); check('The history window holds in the route too', wf.body.one.lines.length === 1 && wf.body.one.opening === null && JSON.stringify(wf.body).indexOf('WIRE FROM DANA') < 0); world.floor = null;

  // ── where it is ──
  function src(f) { return fs.readFileSync(path.join(root, f), 'utf8'); }
  var led = src('src/components/CustomerLedger.jsx'); var rt = src('src/app/api/accounting/customer-in-out/route.js');
  check('It is a second view on the Customer ledger page; the Statement is still there and still first', led.indexOf("import CustomerInOut from './CustomerInOut'") > 0 && led.indexOf("<CustomerInOut {...props} /> : <CustomerStatement {...props} />") > 0 && led.indexOf("=== 'inout' ? 'inout' : 'statement'") > 0);
  check('The Excel file of one customer never carries the whole company’s waiting deposits', src('src/components/CustomerInOut.jsx').indexOf("if (out.mode === 'all' && out.unmatched && out.unmatched.sure.length) { XLSX") > 0);
  check('The route only reads', !/\.(insert|update|delete|upsert|rpc)\(/.test(rt));
  console.log((failN ? 'FAILED ' : 'ok ') + pass + ' passed, ' + failN + ' failed'); process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('FAILED ' + (e && e.stack)); process.exit(1); });

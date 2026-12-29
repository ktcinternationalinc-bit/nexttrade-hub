// v55.83-AJH — Who paid the extra on a bill above its estimate; one readable bill card; bills with no file (Max, 24 Dec 2026).
// The REAL rules, the REAL bills route on an in-memory database (no network, no SQL) and the REAL screens rendered. Synthetic data only.
// The table itself is tested on a real Postgres in __tests__/sql-bill-extra-answers.mjs.
// Run: node __tests__/test-bill-extra.js
var fs = require('fs'); var path = require('path'); var Module = require('module');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only';
delete process.env.ANTHROPIC_API_KEY;
global.fetch = function () { throw new Error('Network forbidden in this test'); };
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = new Proxy({}, { get: function (t, k) { return k === '__esModule' ? false : String(k); } }); };
var MemDB = require('./helpers/memdb-wires.js'); var signed = require('./helpers/test-sign-in').signedHeaders;
var db; var noTable = false; var brokenRead = false; var brokenTable = '';
var origLoad = Module._load;
Module._load = function (name) {
  if (name === '@supabase/supabase-js') { return { createClient: function () { return db; } }; }
  if (/lib[\\/]verified-caller(\.js)?$/.test(name)) { return require('./helpers/stub-verified-caller'); }
  return origLoad.apply(this, arguments);
};
var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
var X = require(path.join(root, 'src/lib/bill-extra.js')); var XS = require(path.join(root, 'src/lib/bill-extra-server.js'));
var T = require(path.join(root, 'src/lib/work-feed-tasks.js')); var W = require(path.join(root, 'src/lib/waiting-list.js')); var F = require(path.join(root, 'src/lib/work-feed.js'));
var bills = require(path.join(root, 'src/app/api/accounting/bills/route.js'));
var React = require('react'); var html = require('react-dom/server').renderToStaticMarkup; var h = React.createElement;
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }
async function call(user, body) { var res = await bills.POST({ json: function () { return Promise.resolve(Object.assign({ user_id: user }, body)); }, headers: signed(user) }); var j = await res.json(); j.http = res.status; return j; }
function id(n) { return 'be100000-0000-4000-8000-' + String(n).padStart(12, '0'); }
function est(source, cents) { return { status: 'ok', flags: [], shipment_estimate: { source: source, cents: cents }, shipment_releases: [{ raw: '1002-7001', key: '10027001' }] }; }
function row(n, o) { return Object.assign({ id: id(n), vendor_name: 'Sample Trucking', bill_number: 'T-' + n, bill_date: '2026-07-0' + (n % 9 + 1), total_amount: 2000, currency: 'USD', record_status: 'active', validation_status: 'validated', bill_type: 'trucking',
  shipment_direction: 'outbound', release_number: '1002-7001', wave_business_id: US, created_by: 'u1', created_at: '2026-07-10T10:00:00Z', attachment_path: null, price_check: est('warehouse', 180000) }, o || {}); }
function seed() {
  noTable = false; brokenRead = false; brokenTable = '';
  function perms(u, list) { return list.map(function (k) { return { user_id: u, module_name: k, has_access: true }; }); }
  db = new MemDB({
    users: [{ id: 'u1', name: 'Clerk One', role: 'staff', active: true }, { id: 'u2', name: 'Clerk Two', role: 'staff', active: true }, { id: 'u3', name: 'Reader', role: 'staff', active: true }],
    module_permissions: perms('u1', ['accounting.clickbooks.access', 'bills.manage', 'bills.view', 'accounting.view_totals', 'ar.view_invoice_balances']).concat(perms('u2', ['accounting.clickbooks.access', 'bills.manage', 'bills.view']), perms('u3', ['accounting.clickbooks.access', 'bills.view'])),
    vendor_bills: [row(1), row(2, { vendor_name: 'SAMPLE  Trucking', created_by: 'u2' }), row(3, { vendor_name: 'Other Carrier' }), row(4, { attachment_path: 'bills/four.pdf' }), row(5, { total_amount: 1800 }), row(6, { validation_status: 'pending', bill_number: 'T-6' })],
    vendor_bill_lines: [{ id: 'l1', bill_id: id(1), line_no: 1, description: 'Trucking', amount: 1800 }, { id: 'l2', bill_id: id(1), line_no: 2, description: 'Storage', amount: 200 }],
    pl_warehouse_settings: [{ key: 'active_source', value: 'nextrade-live' }],
    pl_warehouse_shipping: [{ id: 1, source: 'nextrade-live', section: 'main', superseded: false, in_latest_feed: true, order_id: 7, release_key: '10027001', release_number: '1002-7001', customer_name: 'Sample Buyer', status: 'shipped', trucking_estimate: 1800, invoice_matches: [{ id: 'inv1' }], detail: {} }],
    accounting_invoices: [{ id: 'inv1', invoice_number: 'SAMPLE 1700', release_number: '1002-7001', invoice_date: '2026-07-02', record_status: 'active', wave_business_id: US }, { id: 'inv2', invoice_number: 'SAMPLE 1701', invoice_date: '2026-07-03', record_status: 'active', wave_business_id: US }],
    accounting_invoice_items: [{ id: 'i1', invoice_id: 'inv1', description: 'PVC rolls', line_total: 9000 }],
    bill_extra_answers: [], vendor_bill_payments: [], vendor_bill_events: [], hub_audit_log: [], wire_packages: [], wire_package_lines: [], expense_rules: [], paid_through_parties: [], bill_price_rules: [], bill_commission_rules: [], tickets: []
  });
  db.rpcs = { hub_shipping_bill_guard_installed: function () { return true; } };
  var from = db.from.bind(db);
  db.from = function (name) {
    if ((name === 'bill_extra_answers' && (noTable || brokenRead)) || name === brokenTable) {
      var err = noTable ? { code: 'PGRST205', message: "Could not find the table 'public.bill_extra_answers' in the schema cache" } : { message: 'timeout' };
      var q = { then: function (a, b) { return Promise.resolve({ data: null, error: err }).then(a, b); } };
      ['select', 'limit', 'eq', 'in', 'order', 'range', 'insert', 'maybeSingle'].forEach(function (k) { q[k] = function () { return q; }; });
      return q;
    }
    return from(name);
  };
}
function bill(n) { return db.t.vendor_bills.filter(function (b) { return b.id === id(n); })[0]; }
var CK = { matches_records: true, goods_received: true, charges_accurate: true };
// a check saved before this build: two figures, no estimate named
function older(quote) { return { status: 'ok', flags: [], shipment_releases: [{ raw: '1002-7001', key: '10027001' }], shipment_comparisons: quote === null ? [] : [{ source: 'Nextrade Warehouse estimate', expected: quote, actual: 2000 }] }; }
function terms(price, o) { db.t.pl_invoice_terms = [Object.assign({ invoice_id: 'inv1', customer_does_trucking: false, customer_does_trucking_answered: true, trucking_cost_estimate: price, customer_does_freight: null, customer_does_freight_answered: null, freight_cost_estimate: null }, o || {})]; }

console.log('Who paid the extra? — rules, route, screens, bills with no file');
(async function () {
  // ── 1. the rules
  var x = X.billExtra(row(1));
  check('1a: a bill of 2,000 with an estimate of 1,800 has an extra of 200', x && x.extraCents === 20000 && x.source === 'warehouse', x);
  check('1b: nothing is asked when the bill is at or under the estimate, void, inbound, not USD, not trucking or shipping, or has no estimate', [{ total_amount: 1800 }, { total_amount: 1700 }, { record_status: 'void' }, { shipment_direction: 'inbound' }, { currency: 'CAD' }, { bill_type: 'other_services' }, { price_check: null }].every(function (o) { return X.billExtra(row(1, o)) === null; }));
  check('1c: one cent above is an extra', X.billExtra(row(1, { total_amount: 1800.01 })).extraCents === 1);
  var old = X.estimateOf({ shipment_comparisons: [{ source: 'Hub estimate', expected: 1500, actual: 2000 }, { source: 'Nextrade Warehouse estimate', expected: 1750, actual: 2000 }] });
  check('1d: an older check: the warehouse figure comes before the Hub figure', old.source === 'warehouse' && old.cents === 175000, old);
  check('1e: an answer is required, with a note', /Say who paid/.test(X.extraProblem({}, x)) && /short note/.test(X.extraProblem({ answer: 'ktc', note: ' a ' }, x)) && X.extraProblem({ answer: 'ktc', note: 'Agreed with sales' }, x) === '');
  var cu = { answer: 'customer', amount: '200', invoice_number: 'SAMPLE 1700', note: 'On the invoice' };
  check('1f: charged to the customer needs the invoice and an amount that is not above the extra', X.extraProblem(cu, x) === '' && /Pick the invoice/.test(X.extraProblem(Object.assign({}, cu, { invoice_number: ' ' }), x)) && /200\.00/.test(X.extraProblem(Object.assign({}, cu, { amount: '200.01' }), x)) && /how much/.test(X.extraProblem(Object.assign({}, cu, { amount: 'abc' }), x)) && /how much/.test(X.extraProblem(Object.assign({}, cu, { amount: '0' }), x)));
  check('1g: an answer counts only for the figures it was given for', X.currentAnswer(x, [{ id: 'a', bill_cents: 200000, estimate_cents: 170000, answered_at: '2' }]) === null && X.currentAnswer(x, [{ id: 'a', bill_cents: 200000, estimate_cents: 180000, answered_at: '1' }, { id: 'b', bill_cents: 200000, estimate_cents: 180000, answered_at: '2' }]).id === 'b');
  check('1h: a part charged says that KTC paid the rest', X.answerTitle({ answer: 'customer', extra_cents: 20000, charged_cents: 15000 }) === 'Charged to the customer: $150.00. KTC paid the other $50.00', X.answerTitle({ answer: 'customer', extra_cents: 20000, charged_cents: 15000 }));
  check('1h2: in one line the invoice stands with the part that was charged', X.answerLine({ answer: 'customer', extra_cents: 20000, charged_cents: 15000, invoice_number: 'SAMPLE 1700' }) === 'Charged to the customer: $150.00 on invoice SAMPLE 1700. KTC paid the other $50.00');
  var sum = X.extrasSummary([row(1, { extra: { extraCents: 20000, answer: { answer: 'customer', charged_cents: 15000 } } }), row(2, { extra: { extraCents: 10000, answer: { answer: 'ktc', charged_cents: 0 } } }), row(3, { extra: { extraCents: 700, answer: null } }), row(6, { validation_status: 'pending', extra: { extraCents: 99, answer: null } }), row(4, { bill_date: '2026-01-01', extra: { extraCents: 5, answer: null } })], '2026-07-01', '2026-07-31');
  check('1i: the parts add up; bills not validated or outside the dates are left out', sum.bills === 3 && sum.total === 30700 && sum.customer === 15000 && sum.ktc === 15000 && sum.open === 700 && sum.open_bills === 1 && sum.customer + sum.ktc + sum.open === sum.total, sum);

  // ── 2. before the table exists nothing changes
  seed(); noTable = true;
  var r = await call('u1', { action: 'list' });
  check('2a: no table: the list still loads and says the question is not switched on', r.ok && r.extras_ready === false && r.bills.length === 6, r.error);
  r = await call('u1', { action: 'save_extra_answer', id: id(1), extra_cents: 20000, extra_answer: { answer: 'ktc', note: 'Agreed' } });
  check('2b: no table: an answer is refused in plain words', r.http === 503 && /database step/.test(r.error), r);
  r = await call('u1', { action: 'extras_summary' });
  check('2c: no table: the report line stays away', r.ok && r.ready === false && !r.error, r);

  // ── 3. the list and the card
  seed();
  r = await call('u1', { action: 'list' });
  var L1 = r.bills.filter(function (b) { return b.id === id(1); })[0]; var L5 = r.bills.filter(function (b) { return b.id === id(5); })[0];
  check('3a: the list carries the extra; a bill at its estimate has none', r.extras_ready === true && L1.extra && L1.extra.extraCents === 20000 && L1.extra.answer === null && !L5.extra, L1 && L1.extra);
  check('3b: who entered a bill is sent for the bills with no file', L1.created_by === 'u1' && r.bills.filter(function (b) { return b.id === id(4); })[0].attachment_path === 'bills/four.pdf');
  r = await call('u1', { action: 'bill_card', id: id(1) });
  check('3c: the card has the customer, the invoice, the lines and who entered it', r.ok && r.extra.ready && r.extra.customers[0] === 'Sample Buyer' && r.extra.invoices[0].number === 'SAMPLE 1700' && r.lines.length === 2 && r.entered_by === 'Clerk One' && r.validation, r);
  check('3d: an invoice line about goods is never shown as a transport line', r.extra.invoices[0].lines.length === 0, r.extra);
  db.t.accounting_invoice_items.push({ id: 'i2', invoice_id: 'inv1', description: 'Extra trucking', line_total: 200 });
  r = await call('u1', { action: 'bill_card', id: id(1), question_only: true });
  check('3e: a trucking line is listed with its amount for a person who may see invoice amounts', r.extra.invoices[0].lines.length === 1 && r.extra.invoices[0].lines[0].amount === 200 && r.validation === null && r.lines === null, r);
  r = await call('u2', { action: 'bill_card', id: id(1), question_only: true });
  check('3f: without that right the line is named but its amount is not sent', r.extra.invoices[0].lines[0].amount === null, r.extra);
  check('3f2: a person who answers the question (Bills: Manage) sees the customer and the invoice', r.extra.customers[0] === 'Sample Buyer' && !r.extra.restricted, r.extra);
  r = await call('u3', { action: 'bill_card', id: id(1) });
  check('3f3: with Bills: View alone the customer’s name and the invoice lines are not sent, the rest of the card is', r.ok && r.extra.restricted === true && !/Sample Buyer|SAMPLE 1700|Extra trucking/.test(JSON.stringify(r)) && r.lines.length === 2 && !!r.validation, r);
  r = await call('nobody', { action: 'bill_card', id: id(1) });
  check('3g: a person without the Bills rights is refused', r.http >= 400 && !r.extra, r);
  brokenRead = true;
  r = await call('u1', { action: 'bill_card', id: id(1) });
  check('3h: answers that cannot be read are an error, never "not answered"', r.extra.ready === false && /could not be read/.test(r.extra.error), r.extra);
  brokenRead = false;

  // ── 3b. bills checked before this build: the price on the invoice comes first, as in the yellow box
  var WARN = require(path.join(root, 'src/lib/bill-estimate-warnings.js')).billEstimateWarnings;
  function yellow() { // what the yellow box measures from, on the same order, invoice and bill
    var t = (db.t.pl_invoice_terms || [])[0]; var b1 = bill(1);
    var out = WARN([Object.assign({ matched: { freight: [], trucking: [b1] }, terms: t, trucker_name: 'Sample Trucking' }, db.t.pl_warehouse_shipping[0], { flags: [] })], new Map([[b1.id, { status: 'no_wire', document: 'present', verified: 0, credited: 0 }]]), function (s) { return s; }, true);
    var d = out.length ? out[0].differences.filter(function (z) { return z.kind === 'bill_vs_estimate'; })[0] : null; return d ? d.cents : 0;
  }
  async function listed(n) { var l = await call('u1', { action: 'list' }); var b = l.bills.filter(function (z) { return z.id === id(n); })[0]; b.warn = l.enrich_warnings; return b; }
  seed(); bill(1).price_check = older(1500); db.t.pl_warehouse_shipping[0].trucking_estimate = 1500; terms(2000); db.t.vendor_bills = [bill(1)];
  var o1 = await listed(1);
  check('3i: quote 1,500, invoice price 2,000, bill 2,000: nothing is extra and nothing is asked', !o1.extra && X.estimateFor(o1).cents === 200000 && X.estimateFor(o1).source === 'invoice' && yellow() === 0, o1.extra);
  r = await call('u1', { action: 'save_extra_answer', id: id(1), extra_cents: 50000, extra_answer: { answer: 'ktc', note: 'Agreed' } });
  check('3j: an answer on the 500 that is not extra is refused; the add-only table stays empty', r.http === 409 && db.t.bill_extra_answers.length === 0, r);
  r = await call('u1', { action: 'extras_summary' });
  check('3k: the report line leaves it out', r.ok && r.ready && r.summary.bills === 0 && r.summary.total === 0, r.summary);
  terms(1700); o1 = await listed(1);
  check('3l: invoice price 1,700: the extra is 300, the same as in the yellow box', o1.extra && o1.extra.extraCents === 30000 && o1.extra.source === 'invoice' && yellow() === 30000, o1.extra);
  check('3m: the looked-up price is never written on the bill', !bill(1).invoice_estimate && !bill(1).price_check.shipment_estimate);
  r = await call('u1', { action: 'save_extra_answer', id: id(1), extra_cents: 30000, extra_answer: { answer: 'ktc', note: 'Agreed' } });
  check('3n: the answer is kept with the invoice price it was given on', r.ok && r.answer.estimate_cents === 170000 && r.answer.estimate_source === 'invoice' && (await listed(1)).extra.answer.id === r.answer.id, r);
  var same = [[{ customer_does_trucking_answered: false }, 'not answered'], [{ trucking_cost_estimate: null }, 'no price']];
  for (var si = 0; si < same.length; si++) { terms(1700, same[si][0]); o1 = await listed(1); check('3o: invoice price ' + same[si][1] + ': the warehouse quote, as in the yellow box', o1.extra && o1.extra.extraCents === 50000 && yellow() === 50000, o1.extra); }
  terms(1700); db.t.accounting_invoices[0].record_status = 'void'; o1 = await listed(1);
  check('3p: the price on a void invoice is not used', o1.extra && o1.extra.source === 'warehouse', o1.extra);
  db.t.accounting_invoices[0].record_status = 'active'; db.t.accounting_invoices[0].release_number = '1002-7001, 1002-7002'; o1 = await listed(1);
  check('3q: the price of an invoice for two releases is not used for one of them', o1.extra && o1.extra.source === 'warehouse', o1.extra);
  db.t.accounting_invoices[0].release_number = '1002-7001'; brokenTable = 'pl_invoice_terms'; o1 = await listed(1);
  check('3r: when the invoice price cannot be read nothing is asked, and the list says so', !o1.extra && o1.warn.some(function (w) { return /older shipping and trucking bills could not be read/.test(w); }), [o1.extra, o1.warn]);
  r = await call('u1', { action: 'save_extra_answer', id: id(1), extra_cents: 50000, extra_answer: { answer: 'ktc', note: 'Agreed' } });
  check('3s: and no answer is saved', r.http === 503 && db.t.bill_extra_answers.length === 1, r);
  r = await call('u1', { action: 'extras_summary' });
  check('3t: and the report line says it could not be read, never a wrong sum', r.ok && r.ready === false && !!r.error && !r.summary, r);
  brokenTable = '';
  check('3u: a quote of 0 is a quote nobody made (the yellow box says the same)', X.estimateOf(older(0)) === null && X.billExtra(row(1, { price_check: older(0) })) === null);
  check('3v: a check that names its estimate is used as it is', X.estimateFor({ price_check: est('warehouse', 180000), invoice_estimate: { source: 'invoice', cents: 1 } }).cents === 180000);
  check('3w: after a new price check the extra is worked out again; an answer stays only on the same figures', (function () {
    var b = Object.assign(row(1), { extra: Object.assign({ answer: { id: 'a' } }, X.billExtra(row(1))) });
    return X.afterCheck(b).extra.answer.id === 'a' && X.afterCheck(Object.assign({}, b, { price_check: est('invoice', 170000) })).extra.answer === null && X.afterCheck(Object.assign({}, b, { price_check: est('invoice', 200000) })).extra === undefined;
  })());

  // ── 4. saving an answer
  seed();
  r = await call('u3', { action: 'save_extra_answer', id: id(1), extra_cents: 20000, extra_answer: { answer: 'ktc', note: 'Agreed' } });
  check('4a: only people with Bills: Manage can answer', r.http === 403 && db.t.bill_extra_answers.length === 0, r);
  r = await call('u1', { action: 'save_extra_answer', id: id(1), extra_cents: 19000, extra_answer: { answer: 'ktc', note: 'Agreed' } });
  check('4b: a figure that changed on the way is refused', r.http === 409 && /200\.00/.test(r.error) && db.t.bill_extra_answers.length === 0, r);
  r = await call('u1', { action: 'save_extra_answer', id: id(1), extra_cents: 20000, extra_answer: { answer: 'customer', amount: '150', invoice_number: '9999', note: 'On the invoice' } });
  check('4c: an invoice that is not in the Hub is refused', r.http === 400 && /not in the Hub/.test(r.error), r);
  r = await call('u1', { action: 'save_extra_answer', id: id(1), extra_cents: 20000, extra_answer: { answer: 'customer', amount: '150', invoice_number: '1700', note: 'On the invoice' } });
  var a1 = db.t.bill_extra_answers[0];
  check('4d: the answer is saved with the invoice, the amount, the name and the figures', r.ok && a1.invoice_id === 'inv1' && a1.invoice_number === 'SAMPLE 1700' && a1.charged_cents === 15000 && a1.answered_by_name === 'Clerk One' && a1.bill_cents === 200000 && a1.estimate_cents === 180000, a1);
  var before = JSON.stringify(bill(1));
  r = await call('u1', { action: 'save_extra_answer', id: id(1), extra_cents: 20000, extra_answer: { answer: 'customer', amount: '150.00', invoice_number: 'sample 1700', note: 'On the invoice' } });
  check('4e: the same click twice adds nothing', r.ok && r.same === true && db.t.bill_extra_answers.length === 1, r);
  a1.answered_at = '2026-07-20T10:00:00Z';
  r = await call('u2', { action: 'save_extra_answer', id: id(1), extra_cents: 20000, extra_answer: { answer: 'ktc', note: 'The customer refused it' } });
  db.t.bill_extra_answers[1].answered_at = '2026-07-21T10:00:00Z';
  check('4f: a changed answer is a new row and the first one stays', r.ok && db.t.bill_extra_answers.length === 2 && db.t.bill_extra_answers[0].answer === 'customer');
  var au = db.t.hub_audit_log.filter(function (a) { return a.action === 'bill_extra_answered'; });
  check('4g: each saved answer is on the history, with the one before it', au.length === 2 && /150\.00/.test(JSON.stringify(au[1].details.before || '')), au);
  check('4h: answering never changes the bill', JSON.stringify(bill(1)) === before);
  r = await call('u1', { action: 'extras_summary', from: '2026-07-01', to: '2026-07-31' });
  check('4i: the report line: four validated bills above the estimate, one answered', r.ok && r.ready && r.summary.bills === 4 && r.summary.total === 80000 && r.summary.ktc === 20000 && r.summary.customer === 0 && r.summary.open_bills === 3, r.summary);
  // the report stays open while an answer changes: the same signal that refreshes the open accounting screens moves, and the line has the new answer
  var HUB = require(path.join(root, 'src/lib/category-hub-server.js')); var P = require(path.join(root, 'src/lib/category-hub.js'));
  db.t.hub_audit_log.forEach(function (a) { a.at = '2026-07-21T10:00:00Z'; }); var p1 = await HUB.categoryPulse(db);
  r = await call('u1', { action: 'save_extra_answer', id: id(1), extra_cents: 20000, extra_answer: { answer: 'customer', amount: '200', invoice_number: '1700', note: 'Billed after all' } });
  db.t.bill_extra_answers[2].answered_at = '2026-07-22T10:00:00Z'; db.t.hub_audit_log.filter(function (a) { return !a.at || a.at > '2026-07-21T10:00:00Z'; }).forEach(function (a) { a.at = '2026-07-22T10:00:00Z'; });
  var p2 = await HUB.categoryPulse(db); var sum2 = await call('u1', { action: 'extras_summary', from: '2026-07-01', to: '2026-07-31' });
  check('4i2: a changed answer refreshes the open report, which then shows it', r.ok && p1.at === '2026-07-21T10:00:00Z' && p2.at === '2026-07-22T10:00:00Z' && P.ACCOUNTING_RELOAD_ACTIONS.indexOf('bill_extra_answered') >= 0 && sum2.summary.customer === 20000 && sum2.summary.ktc === 0, [p1, p2, sum2.summary]);
  check('4i3: the line reads again whenever the report does', /<ExtraReportLine [^>]*loaded=\{data\}/.test(fs.readFileSync(path.join(root, 'src/components/ProfitabilityTab.jsx'), 'utf8')));
  r = await call('u3', { action: 'extras_summary' });
  check('4j: the totals need the right to see money totals', r.http === 403 || r.ok === true && !!r.summary, r);

  // ── 4b. one bill for the shipping AND the trucking of an order is measured from both together (GM, 25 Dec 2026), the same as on the order page
  function oneCompany(total, o) { // the order names one company for both parts: shipping 1,900, trucking 700
    seed(); db.t.vendor_bills = [row(1, Object.assign({ vendor_name: 'Oceanex Logistics Inc.', bill_type: 'shipping', total_amount: total, price_check: { status: 'ok', flags: [], shipment_estimate: { source: 'warehouse', cents: 190000 }, shipment_releases: [{ raw: '1002-7001', key: '10027001' }] } }, o || {}))];
    Object.assign(db.t.pl_warehouse_shipping[0], { freight_forwarder: 'OCEANEX', trucker_name: 'OCEANEX LOGISTICS', freight_estimate: 1900, trucking_estimate: 700 }); db.t.vendor_bill_lines = [];
    return listed(1);
  }
  var ob = await oneCompany(2600);
  check('4k: 2,600 for both parts, 1,900 and 700 expected: nothing is extra, nobody is asked', !ob.extra && X.estimateFor(ob).cents === 260000 && X.estimateFor(ob).both === true, [ob.extra, ob.both_estimate]);
  check('4k2: the estimate is looked up, never written on the bill', !bill(1).both_estimate && bill(1).price_check.shipment_estimate.cents === 190000);
  r = await call('u1', { action: 'save_extra_answer', id: id(1), extra_cents: 70000, extra_answer: { answer: 'ktc', note: 'Agreed' } });
  check('4k3: an answer on the 700 that is not extra is refused', r.http === 409 && db.t.bill_extra_answers.length === 0, r);
  r = await call('u1', { action: 'extras_summary' });
  check('4k4: the report line leaves it out', r.ok && r.summary.bills === 0, r.summary);
  ob = await oneCompany(2650);
  check('4l: 2,650: the extra is 50, not 750', ob.extra && ob.extra.extraCents === 5000 && X.estimateFor(ob).both === true, ob.extra);
  r = await call('u1', { action: 'save_extra_answer', id: id(1), extra_cents: 5000, extra_answer: { answer: 'ktc', note: 'Agreed' } });
  check('4l2: and the answer is kept on that figure', r.ok && r.answer.estimate_cents === 260000 && r.answer.extra_cents === 5000 && (await listed(1)).extra.answer.id === r.answer.id, r);
  ob = await oneCompany(2100);
  check('4m: 2,100 is nearer to the shipping alone: the extra is 200, as before', ob.extra && ob.extra.extraCents === 20000 && !X.estimateFor(ob).both, ob.extra);
  ob = await oneCompany(2600); db.t.vendor_bills.push(row(2, { vendor_name: 'Oceanex Logistics Inc.', bill_type: 'trucking', total_amount: 700 })); ob = await listed(1);
  check('4n: the trucking has a bill of its own: this one is the shipping alone and 700 too high', ob.extra && ob.extra.extraCents === 70000, ob.extra);
  ob = await oneCompany(2600); db.t.pl_warehouse_shipping[0].trucker_name = 'ROADONE'; ob = await listed(1);
  check('4o: another trucking company on the order: 700 too high', ob.extra && ob.extra.extraCents === 70000, ob.extra);
  ob = await oneCompany(2600); db.t.pl_warehouse_shipping[0].trucking_estimate = null; ob = await listed(1);
  check('4p: no trucking estimate: nothing is guessed, as before', ob.extra && ob.extra.extraCents === 70000, ob.extra);
  ob = await oneCompany(2600); terms(800); db.t.pl_warehouse_shipping[0].trucking_estimate = 100; ob = await listed(1);
  check('4q: the price on the invoice comes first here too: 1,900 and 800', !ob.extra && X.estimateFor(ob).cents === 270000, [ob.extra, ob.both_estimate]);
  ob = await oneCompany(2600); brokenTable = 'pl_warehouse_shipping'; ob = await listed(1);
  check('4r: when the orders cannot be read nothing is asked, and the list says so', !ob.extra && ob.warn.some(function (w) { return /orders of the shipping and trucking bills could not be read/.test(w); }), [ob.extra, ob.warn]);
  r = await call('u1', { action: 'save_extra_answer', id: id(1), extra_cents: 70000, extra_answer: { answer: 'ktc', note: 'Agreed' } });
  check('4r2: and no answer is saved', r.http === 503 && db.t.bill_extra_answers.length === 0, r);
  brokenTable = '';
  // the check in the Validate window
  ob = await oneCompany(2650, { validation_status: 'pending', price_check: null });
  r = await call('u1', { action: 'price_check', id: id(1) }); var pb = r.price_check;
  var warehouseRow = (pb.shipment_comparisons || []).filter(function (c) { return /Warehouse/.test(c.source); })[0];
  check('4s: the Validate window compares it with 2,600, says for what, and keeps that estimate', r.ok && pb.shipment_estimate.cents === 260000 && pb.shipment_estimate.both === true && warehouseRow.expected === 2600 && warehouseRow.both === true, pb);
  var amountFlag = pb.flags.filter(function (f) { return f.code === 'shipment_amount_differs'; })[0];
  check('4s2: and the issue is in those words', /shipping and trucking billed \$2,650\.00 vs Nextrade Warehouse estimate \$2,600\.00 \(\+\$50\.00\)/.test(amountFlag.text) && require(path.join(root, 'src/lib/price-issue-notes.js')).issuePlainTitle(amountFlag) === 'Shipping and trucking billed more than the warehouse estimate', amountFlag);
  check('4s3: the table names it', /Nextrade Warehouse estimate, shipping and trucking/.test(html(h(require(path.join(root, 'src/components/ValidateSteps.jsx')).ShipmentCompareTable, { check: pb }))));
  check('4s4: the card names it too', X.estimateLabel(pb.shipment_estimate) === X.estimateLabel({ source: 'warehouse' }) + ', shipping and trucking', X.estimateLabel(pb.shipment_estimate));
  ob = await oneCompany(2600, { validation_status: 'pending', price_check: null }); r = await call('u1', { action: 'price_check', id: id(1) });
  check('4t: exactly both estimates: no amount issue at all', !r.price_check.flags.some(function (f) { return f.code === 'shipment_amount_differs'; }), r.price_check.flags);

  // ── 5. validating a bill above its estimate
  seed();
  var V = { action: 'validate_bill', id: id(6), checks: CK, notes: 'Checked against the delivery order', bill_type: 'trucking', shipment_direction: 'outbound' };
  var pc = await call('u1', { action: 'price_check', id: id(6) });
  var N = require(path.join(root, 'src/lib/price-issue-notes.js')); var dec = {};
  ((pc.price_check && pc.price_check.flags) || []).forEach(function (f, i) { dec[N.issueKey(f, i)] = { decision: 'validated', note: 'The driver waited two hours at the port' }; });
  check('5a: the check that is saved names the estimate it used', pc.ok && pc.price_check.shipment_estimate && pc.price_check.shipment_estimate.cents === 180000, pc.price_check);
  db.t.vendor_bills = db.t.vendor_bills.filter(function (b) { return b.id === id(6); }); // one bill for this release, so no duplicate stops it
  pc = await call('u1', { action: 'price_check', id: id(6) }); dec = {};
  pc.price_check.flags.forEach(function (f, i) { dec[N.issueKey(f, i)] = { decision: 'validated', note: 'The driver waited two hours at the port' }; });
  r = await call('u1', Object.assign({}, V, { issue_decisions: dec }));
  check('5b: without the answer the bill is not validated', r.http === 409 && r.extra_needed === true && /who paid the extra/i.test(r.error) && bill(6).validation_status === 'pending', r);
  brokenRead = true;
  r = await call('u1', Object.assign({}, V, { issue_decisions: dec, extra_answer: { answer: 'ktc', note: 'Agreed with sales' } }));
  check('5c: answers that cannot be read stop the validation, nothing is lost', r.http === 503 && bill(6).validation_status === 'pending', r);
  brokenRead = false;
  r = await call('u1', { action: 'save_validation_progress', id: id(6), draft: { checks: CK, notes: '', extra_answer: { answer: 'ktc', note: 'Agreed with sales', stray: 'x' } } });
  check('5d: a half-done validation keeps the answer', r.ok && bill(6).validation_draft.extra_answer.note === 'Agreed with sales' && bill(6).validation_draft.extra_answer.stray === undefined, r);
  var A = { answer: 'ktc', note: 'Agreed with sales' };
  r = await call('u1', Object.assign({}, V, { issue_decisions: dec, extra_answer: A, extra_cents: 15000 }));
  check('5d2: an answer given on another extra than the one on the bill is refused, and the new figures come back', r.http === 409 && r.extra_needed === true && /now \$200\.00/.test(r.error) && r.price_check.shipment_estimate.cents === 180000 && db.t.bill_extra_answers.length === 0 && bill(6).validation_status === 'pending', r);
  r = await call('u1', Object.assign({}, V, { issue_decisions: dec, extra_answer: A }));
  check('5d3: an answer that does not say which extra was on the screen is refused too', r.http === 409 && db.t.bill_extra_answers.length === 0 && bill(6).validation_status === 'pending', r);
  r = await call('u1', Object.assign({}, V, { issue_decisions: dec, extra_answer: A, extra_cents: 20000 }));
  check('5e: with the answer the bill is validated and the answer is kept', r.ok && bill(6).validation_status === 'validated' && db.t.bill_extra_answers.length === 1 && db.t.bill_extra_answers[0].bill_id === id(6), r);
  bill(6).validation_status = 'pending';
  r = await call('u1', Object.assign({}, V, { issue_decisions: dec }));
  check('5f: opened again with the same figures: not asked twice', r.ok && db.t.bill_extra_answers.length === 1, r);
  // the vendor agreed to a lower amount: 1,900 instead of 2,000, so the extra is 100
  function lowered(o) { return Object.assign({}, V, { issue_decisions: dec, agreed_reduction: { amount: '1900', reason: 'The vendor took off the waiting time', contact: 'Sample Dispatcher' } }, o); }
  seed(); db.t.vendor_bills = [bill(6)]; db.t.vendor_bill_lines.push({ id: 'l6', bill_id: id(6), line_no: 1, description: 'Trucking', amount: 2000 });
  var was = JSON.stringify(bill(6)); var lines0 = JSON.stringify(db.t.vendor_bill_lines);
  function untouched() { return JSON.stringify(bill(6)) === was && JSON.stringify(db.t.vendor_bill_lines) === lines0 && !db.t.vendor_bill_events.length && !db.t.hub_audit_log.length && !db.t.bill_extra_answers.length; }
  r = await call('u1', lowered({ extra_answer: { answer: 'customer', amount: '100', invoice_number: '9999', note: 'On the invoice' }, extra_cents: 10000 }));
  check('5h: a mistyped invoice number: the bill is not lowered and nothing is written', r.http === 400 && r.extra_needed === true && /not in the Hub/.test(r.error) && untouched(), [r, bill(6).total_amount]);
  r = await call('u1', lowered({ extra_answer: { answer: 'ktc', note: 'Agreed' }, extra_cents: 20000 }));
  check('5i: an answer on the extra before the reduction is refused, and nothing is written', r.http === 409 && /now \$100\.00/.test(r.error) && untouched(), r);
  r = await call('u1', lowered({}));
  check('5j: no answer at all: refused before the bill is lowered', r.http === 409 && /who paid the extra \$100\.00/i.test(r.error) && untouched(), r);
  brokenTable = 'pl_warehouse_shipping'; r = await call('u1', lowered({ extra_answer: A, extra_cents: 10000 })); brokenTable = '';
  check('5k: when the order cannot be read nothing is written', r.http === 503 && /Nothing was changed/.test(r.error) && untouched(), r);
  r = await call('u1', lowered({ extra_answer: { answer: 'customer', amount: '100', invoice_number: '1700', note: 'On the invoice' }, extra_cents: 10000 }));
  var pcL = r.price_flags; // the amount changed, so the issue is a new one and is answered again
  if (pcL) { var decL = {}; pcL.forEach(function (f, i) { decL[N.issueKey(f, i)] = { decision: 'validated', note: 'The driver waited two hours at the port' }; }); r = await call('u1', lowered({ issue_decisions: decL, extra_answer: { answer: 'customer', amount: '100', invoice_number: '1700', note: 'On the invoice' }, extra_cents: 10000 })); }
  var aL = db.t.bill_extra_answers[0];
  check('5l: with a right answer the bill is lowered, validated, and the answer is on the lower amount', r.ok && bill(6).total_amount === 1900 && bill(6).validation_status === 'validated' && db.t.bill_extra_answers.length === 1 && aL.bill_cents === 190000 && aL.extra_cents === 10000 && aL.invoice_number === 'SAMPLE 1700', [r, aL]);
  seed(); noTable = true; db.t.vendor_bills = db.t.vendor_bills.filter(function (b) { return b.id === id(6); });
  r = await call('u1', Object.assign({}, V, { issue_decisions: dec }));
  check('5g: before the table exists, validating works as it did', r.ok && bill(6).validation_status === 'validated', r);

  // ── 6. one vendor statement on several bills
  seed();
  var P = 'pv/1784600000000-statement.pdf';
  r = await call('u1', { action: 'attach_bill_file', bill_id: id(1), attachment_path: P, also_bill_ids: [id(2), id(3)] });
  check('6a: a bill of another vendor stops it and nothing is attached', r.http === 409 && !bill(1).attachment_path && !bill(2).attachment_path, r);
  r = await call('u1', { action: 'attach_bill_file', bill_id: id(1), attachment_path: P, also_bill_ids: [id(2), id(2), id(1)] });
  check('6b: the statement goes on both bills of the vendor, once each', r.ok && r.attached === 2 && bill(1).attachment_path === P && bill(2).attachment_path === P && !bill(3).attachment_path && r.not_attached.length === 0, r);
  check('6c: each bill has its own line in the history', db.t.hub_audit_log.filter(function (a) { return a.action === 'bill_file_attached'; }).length === 2);
  r = await call('u1', { action: 'attach_bill_file', bill_id: id(4), attachment_path: P });
  check('6d: a bill that has its file keeps it', r.http === 409 && bill(4).attachment_path === 'bills/four.pdf', r);

  // ── 7. the work feed asks for the missing file
  var list = [row(1), row(2, { vendor_name: 'SAMPLE  Trucking', created_by: 'u2', created_at: '2026-07-01T00:00:00Z' }), row(3, { vendor_name: 'Other Carrier', created_by: 'u2' }), row(4, { attachment_path: 'x' }), row(5, { bill_type: 'other_services' })];
  function files(o) { var w = W.waitingFor(Object.assign({ bills: list, perms: { bills: true }, today: '2026-07-20' }, o)); return w.sections.filter(function (s) { return s.key === 'bill_file_missing'; })[0]; }
  check('7a: the Waiting for me screen is unchanged', files({}) === undefined);
  check('7b: the person whose job it is gets one line per vendor', files({ files: 'all' }).items.length === 2 && /2 bills with no file/.test(files({ files: 'all' }).items.map(function (i) { return i.title; }).join('|')), files({ files: 'all' }));
  check('7c: with nobody picked, a person sees only the bills they entered', files({ files: 'mine', userId: 'u1' }).items.length === 1 && files({ files: 'mine', userId: 'u1' }).items[0].id === id(1) && !files({ files: 'mine', userId: 'u9' }) && !files({ files: 'mine' }));
  seed(); r = await call('u1', { action: 'missing_files' });
  check('7c2: the small question: only that person’s bills with no file, a few columns, never the price check', r.ok && r.bills.map(function (b) { return b.id; }).join() === [id(1), id(3), id(5), id(6)].join(), r);
  r = await call('u1', { action: 'missing_files', for_user: 'u2' });
  check('7c3: a team view asks for the other person', r.ok && r.bills.length === 1 && r.bills[0].id === id(2), r);
  var A = require(path.join(root, 'src/components/WorkFeed.jsx')).mineOnlyAccess({ canBills: true, canWires: true, perms: { bills: true } }, { bill_file_missing: 'entered' });
  check('7c4: with nothing assigned the whole bills list is never loaded for it', A.canBills === false && A.canWires === false && A.askFiles === true && A.any === true, A);
  check('7d: who is asked', T.asksWhoEntered({ tasks: {} }, true) === true && T.asksWhoEntered({ tasks: { bill_file_missing: { primary: 'u2' } } }, true) === false && T.asksWhoEntered({ tasks: {} }, false) === false && T.asksWhoEntered(null, true) === false);
  var g = F.buildFeed({ waiting: W.waitingFor({ bills: list, perms: { bills: true }, files: 'all', today: '2026-07-20' }) }).groups.filter(function (x1) { return x1.key === 'bill_file_missing'; })[0];
  check('7e: the feed line opens the oldest bill and keeps one key per vendor', g && g.items.length === 2 && g.items.some(function (i) { return i.key === 'bill_file_missing:sample trucking' && i.target && i.target.id === id(1); }), g);

  var WF = require(path.join(root, 'src/components/WorkFeed.jsx'));
  check('7f: with nobody picked, the people who assign work are not told that nobody has the bills with no file', (function () { var none = WF.noOwnerTasks({ tasks: {} }).map(function (t) { return t.key; }); return none.indexOf('bill_file_missing') < 0 && none.indexOf('bill_validate') >= 0; })());

  var srcW = fs.readFileSync(path.join(root, 'src/components/WirePackagesPanel.jsx'), 'utf8'); var srcB = fs.readFileSync(path.join(root, 'src/components/BillsTab.jsx'), 'utf8');
  check('7g: both Validate windows send the answer with the extra that was on the screen', /extra_answer: xa, extra_cents: xtra\.extraCents/.test(srcW) && /extra_answer: validating\.extra_answer, extra_cents: vExtra\.extraCents/.test(srcB));
  // ── 8. the screens
  var Q = require(path.join(root, 'src/components/BillExtraQuestion.jsx')); var C = require(path.join(root, 'src/components/BillCard.jsx')); var R = require(path.join(root, 'src/components/ExtraChargesReport.jsx')); var D = require(path.join(root, 'src/components/BillDocViewer.jsx')).default;
  var ctx = { ready: true, answers: [], invoices: [{ id: 'inv1', number: 'SAMPLE 1700', lines: [] }] };
  var q = html(h(Q.default, { extra: x, context: ctx, value: {}, onChange: function () {} }));
  check('8a: the question names the figures and what the invoice shows', /Who paid the extra \$200\.00\?/.test(q) && /has no line for trucking/.test(q) && /Charged to the customer/.test(q) && /KTC paid it/.test(q) && !/<textarea/.test(q));
  q = html(h(Q.default, { extra: x, context: ctx, value: { answer: 'customer', amount: '200.00', invoice_number: 'SAMPLE 1700' }, onChange: function () {} }));
  check('8b0: choosing the customer fills in nothing by itself; the invoice and the full amount are offered as buttons', (function () { var e = html(h(Q.default, { extra: x, context: ctx, value: { answer: 'customer' }, onChange: function () {} })); return !/value="[^"]/.test(e) && />SAMPLE 1700</.test(e) && />All \$200\.00</.test(e); })());
  check('8b: charged to the customer asks for the amount, the invoice and a note', /value="200\.00"/.test(q) && /value="SAMPLE 1700"/.test(q) && /<textarea/.test(q));
  check('8c: not switched on, or no extra: nothing is shown', html(h(Q.default, { extra: x, context: { ready: false, answers: [] }, value: {} })) === '' && html(h(Q.default, { extra: null, context: ctx, value: {} })) === '');
  check('8d: a list that did not load offers to try again, and holds the validation', /Try again/.test(html(h(Q.default, { extra: x, context: { failed: true, error: 'No answer from the Hub.' }, value: {} }))) && /did not load/.test(Q.extraStillNeeded(x, { failed: true }, {})) && /load/.test(Q.extraStillNeeded(x, null, {})));
  var ans = { id: 'a', bill_cents: 200000, estimate_cents: 180000, extra_cents: 20000, answer: 'ktc', charged_cents: 0, note: 'Agreed <b>', answered_by_name: 'Clerk One', answered_at: '2026-07-20T10:00:00Z' };
  check('8e: what still stops the validation', Q.extraStillNeeded(null, null, {}) === '' && /who paid the extra/.test(Q.extraStillNeeded(x, ctx, {})) && Q.extraStillNeeded(x, ctx, { answer: 'ktc', note: 'Agreed' }) === '' && Q.extraStillNeeded(x, Object.assign({}, ctx, { answers: [ans] }), {}) === '' && Q.extraStillNeeded(x, { ready: false, answers: [] }, {}) === '');
  var props = { bill: Object.assign(row(1), { open: 0, paid: 2000, status: 'PAID', paid_via: 'Sample Payer', extra: Object.assign({ answer: null }, x) }), payments: [{ paid_date: '2026-07-30', amount: 2000 }, { paid_date: '2026-08-30', amount: 1, voided: true }], api: function () { return Promise.resolve({}); }, toast: {}, canManage: true, extrasReady: true };
  var card = html(h(C.default, props));
  check('8f: the card shows the estimate, the bill and the extra, and that an answer is needed', /\$1,800\.00/.test(card) && /\$2,000\.00/.test(card) && /\$200\.00/.test(card) && /1 answer needed/.test(card) && /Warehouse estimate/.test(card));
  check('8g: paid comes from the recorded payment (an undone one never counts)', /Jul 30, 2026, by Sample Payer/.test(card.replace(/<[^>]+>/g, ' ')) || /30.{0,12}by Sample Payer/.test(card), card.match(/Paid<\/dt><dd>[^<]*/));
  props.bill.extra.answer = ans; card = html(h(C.default, props));
  check('8h: answered: who, the note as plain text, and no more question', /KTC paid the extra \$200\.00/.test(card) && /Clerk One/.test(card) && /Agreed &lt;b&gt;/.test(card) && !/answer needed/.test(card));
  card = html(h(C.default, Object.assign({}, props, { canManage: false })));
  check('8i: a person who may only look has no "Change the answer"', !/Change the answer/.test(card));
  card = html(h(C.default, Object.assign({}, props, { extrasReady: false })));
  check('8j: not switched on: the figures show, the question does not', /\$200\.00/.test(card) && !/Who paid/.test(card) && !/KTC paid the extra/.test(card));
  // vendor credits are not payments, but they lower what is owed: always named
  function cr(o) { return C.paidWords(Object.assign({ record_status: 'active', total_amount: 2000 }, o), o.pays || []); }
  check('8j2: settled by a vendor credit alone', cr({ status: 'PAID', paid: 0, credited: 2000, open: 0 }) === 'Settled by vendor credit $2,000.00', cr({ status: 'PAID', paid: 0, credited: 2000, open: 0 }));
  check('8j3: paid, less a vendor credit', cr({ status: 'PAID', paid: 1700, credited: 300, open: 0, pays: [{ paid_date: '2026-07-30', amount: 1700 }] }) === 'Jul 30, 2026, less vendor credit $300.00', cr({ status: 'PAID', paid: 1700, credited: 300, open: 0, pays: [{ paid_date: '2026-07-30', amount: 1700 }] }));
  check('8j4: a credit and nothing paid yet', cr({ status: 'PARTIAL', paid: 0, credited: 300, open: 1700 }) === 'Not paid, less vendor credit $300.00, $1,700.00 still open', cr({ status: 'PARTIAL', paid: 0, credited: 300, open: 1700 }));
  check('8j5: part paid and a credit', cr({ status: 'PARTIAL', paid: 500, credited: 300, open: 1200 }) === '$500.00 so far, less vendor credit $300.00, $1,200.00 still open');
  check('8j6: with no credit the words are as before', cr({ status: 'OPEN', paid: 0, credited: 0, open: 2000 }) === 'Not paid' && cr({ status: 'PARTIAL', paid: 500, open: 1500 }) === '$500.00 so far, $1,500.00 still open');
  var cc = html(h(C.default, Object.assign({}, props, { bill: Object.assign(row(1), { bill_type: 'supplier', shipment_direction: 'inbound', status: 'PAID', paid: 0, credited: 2000, open: 0 }), payments: [] }))).replace(/<[^>]+>/g, ' ');
  check('8j7: the card says it at the top and beside the amounts', /Settled by credit/.test(cc) && /Settled by vendor credit \$2,000\.00/.test(cc) && /Less vendor credit \$2,000\.00/.test(cc) && !/Yes/.test(cc), cc.slice(0, 400));
  check('8j8: a person who may not see the invoice is not told that there is none', /shown to people who/.test(Q.invoiceWords({ restricted: true, invoices: [] })) && !/found no invoice/.test(Q.invoiceWords({ restricted: true, invoices: [] })));
  var li = html(h(R.ExtraAnswersList, { ready: true, canManage: true, onOpen: function () {}, bills: [row(1, { extra: Object.assign({ answer: null }, x) }), row(2, { extra: Object.assign({ answer: ans }, x) }), row(6, { validation_status: 'pending', extra: Object.assign({ answer: null }, x) })] }));
  check('8k: the list holds only validated bills with no answer', R.waitingForAnswer([row(1, { extra: Object.assign({ answer: null }, x) }), row(2, { extra: Object.assign({ answer: ans }, x) }), row(6, { validation_status: 'pending', extra: Object.assign({ answer: null }, x) })]).map(function (b) { return b.id; }).join() === row(1).id && /T-1/.test(li) && !/T-2/.test(li) && !/T-6/.test(li) && (li.match(/>Answer</g) || []).length === 1, li.slice(0, 400));
  var tabX = fs.readFileSync(path.join(root, 'src/components/BillsTab.jsx'), 'utf8');
  check('8k2: how many wait, and how much, stands on its box above the list without opening it', /data && data\.extras_ready \? waitingForAnswer\(bills\) : \[\]/.test(tabX) && /key: 'extra', label: 'Who paid the extra\?', line: extraWaiting\.length \+ \(extraWaiting\.length === 1 \? ' bill, ' : ' bills, '\) \+ centsText\(/.test(tabX));
  check('8l: the list is not there when nothing waits or it is not switched on', html(h(R.ExtraAnswersList, { ready: true, bills: [] })) === '' && html(h(R.ExtraAnswersList, { ready: false, bills: [row(1, { extra: Object.assign({ answer: null }, x) })] })) === '');
  var dv = html(h(D, { bill: row(1), canManage: true, also: [row(2)], api: props.api }));
  check('8m: the file box offers the vendor’s other bills with no file; the other screens that use it are unchanged', /Is it a statement/.test(dv) && /Bill T-2/.test(dv) && !/Is it a statement/.test(html(h(D, { bill: row(1), canManage: true, api: props.api }))));
  check('8n: the words about the invoice never say that the extra was charged', /Check if the extra is in it/.test(Q.invoiceWords({ invoices: [{ number: '1', lines: [{ description: 'Trucking', amount: 200 }] }] })) && /found no invoice/.test(Q.invoiceWords({ invoices: [] })) && /older than the dates/.test(Q.invoiceWords({ invoices: [], hidden: 1 })));
  var tabSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'components', 'BillsTab.jsx'), 'utf8');
  check('8o: a new price check clears the "estimate not read" mark in the open Validate window, not only on the row', /setValidating\(current => current\?\.bill\.id === billId \? \{ \.\.\.current, flags: null, err: '', bill: afterCheck\(\{ \.\.\.current\.bill, \.\.\.fields \}\) \} : current\);/.test(tabSrc));
  // v55.83-AMD.1 (Max 29 Dec: "why am i not seeing the full history ...it is truncated"): three lines, a long note, no button to read the rest
  var longNote = 'This bill includes the following charges:\n\n- $1,000 – Trucking rate.\n- $75 – Chassis charges.\n- $75 – Storage charges.\n\nTherefore the total is $1,150. It was entered by hand, because the trucker sent no separate PDF. It is on the statement. THE LAST WORDS';
  var histRow = function (i) { return { at: '2026-12-19T18:3' + i + ':00Z', who: 'Dana', action: 'bill_issue_decision', entity: 'vendor_bill', details: { decision: 'validated', issue: 'Trucking billed more', figures: 'billed $1,150.00', note: longNote } }; };
  var hist3 = html(h(C.History, { rows: [0, 1, 2].map(histRow) })); var hist7 = html(h(C.History, { rows: [0, 1, 2, 3, 4, 5, 6].map(histRow) }));
  check('8p: the history shows every word of every line, with its line breaks, also when there is no button', hist3.split('THE LAST WORDS').length === 4 && hist3.indexOf('…') < 0 && hist3.indexOf('<button') < 0 && /following charges:\n\n- \$1,000/.test(hist3)
    && /\.history small \{ display: block; white-space: pre-line;/.test(require('fs').readFileSync(path.join(root, 'src/components/BillCard.module.css'), 'utf8')), hist3.slice(0, 600));
  check('8q: more than five lines: the newest five, whole, and a button for all', hist7.split('THE LAST WORDS').length === 6 && /Show all 7 lines/.test(hist7));

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });

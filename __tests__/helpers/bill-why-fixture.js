// Invented orders and bills for "Why it was accepted" (test-bill-why-accepted.js and scripts/test-bill-why-ui.cjs). Every name, number and
// amount is made up. The two routes are the REAL ones, on the same in-memory records, without a network.
var path = require('path');
var { FakeDb } = require('../fake-supabase.js');
var open = require('./open-bill-fixture.js'); var F = open.orders;

var N = { container: 'why-container', typed: 'why-typed', invoice: 'why-invoice', two: 'why-two', changed: 'why-changed', rest: 'why-rest', alone: 'why-alone', pending: 'why-pending' };
var CLERK = 'c1000000-0000-4000-8000-000000000001';
var TICKS = { matches_records: true, goods_received: true, charges_accurate: true };

function records(repo) {
  var US = require(path.join(repo, 'src/lib/business-of')).US_WAVE_BUSINESS_ID; var data = F.records();
  var DONE = { shipment_direction: 'outbound', validation_status: 'validated', bill_type: 'trucking', vendor_name: 'Example Haulers', bill_date: '2026-08-10', created_at: '2026-09-20T14:00:00Z', due_date: '2026-09-10',
    validated_by: CLERK, validated_at: '2026-10-02T15:12:00Z', created_by: CLERK, price_check_status: null, price_check: { status: 'ok', flags: [] } };
  function b(id, number, total, extra) { return F.bill(US, number, Object.assign({}, DONE, { id: id, total_amount: total }, extra)); }
  function order(n, extra) { return F.order(n, Object.assign({ freight_forwarder: 'NORTHSEA', trucker_name: 'EXAMPLE HAULERS', trucking_estimate: 1700, flags: null }, extra)); }
  data.users = [{ id: 'manager', name: 'Reviewer', role: 'super_admin' }, { id: CLERK, name: 'Clerk One', role: 'staff' }];
  data.pl_warehouse_shipping = [
    order(9301, { detail: { container_numbers: ['TSTU1234560'] }, invoice_matches: [{ id: 'inv-9301' }] }),
    order(9302), order(9303, { invoice_matches: [{ id: 'inv-9303' }] }),
    order(9304, { trucking_estimate: null, freight_estimate: 3300 }), order(9305, { trucking_estimate: null, freight_estimate: 3300 }),
    order(9306, { trucking_estimate: 2050 }), order(9307, { freight_estimate: 9600, trucking_estimate: null }), order(9308)
  ];
  data.accounting_invoices = ['9301', '9303'].map(function (n) { return { id: 'inv-' + n, invoice_number: 'TEST ' + (n === '9301' ? 5001 : 5003), release_number: '1002-' + n, invoice_date: '2026-08-12', created_at: '2026-08-12T10:00:00Z', record_status: 'active', wave_business_id: US }; });
  data.pl_invoice_terms = [{ invoice_id: 'inv-9303', customer_does_trucking: false, customer_does_trucking_answered: true, trucking_cost_estimate: 1650, customer_does_freight: null, customer_does_freight_answered: null, freight_cost_estimate: null }];
  data.accounting_invoice_items = [{ id: 'i1', invoice_id: 'inv-9301', description: 'Sample goods', line_total: 9000 }];
  data.vendor_bills = [
    b(N.container, 'TEST 9001', 1960, { other_reference: 'TSTU1234560', validation_notes: 'The invoice was reviewed and is correct.' }),
    b(N.typed, 'TEST 9002', 1795, { release_number: '1002-9302', validation_notes: 'Detention proof approved' }),
    b(N.invoice, 'TEST 9003', 1700, { release_number: '1002-9303', validation_notes: 'rate approved', price_check: { status: 'ok', flags: [], shipment_estimate: { source: 'invoice', cents: 165000 }, shipment_releases: [{ raw: '1002-9303', key: '10029303' }] } }),
    b(N.two, 'TEST 9004', 6500, { bill_type: 'shipping', vendor_name: 'Northsea Lines', release_number: '1002-9304, 1002-9305', validation_notes: 'Two orders on one bill' }),
    b(N.changed, 'TEST 9006', 2150, { release_number: '1002-9306', validation_notes: 'Release number corrected', price_check: { status: 'ok', flags: [], shipment_estimate: { source: 'warehouse', cents: 185000 }, shipment_releases: [{ raw: '1002-9306', key: '10029306' }] } }),
    b(N.rest, 'TEST 9007', 880, { bill_type: 'shipping', vendor_name: 'Northsea Lines', release_number: '1002-9307', notes: 'Imported from file ACCOUNTING_STATEMENT_1.pdf', validation_notes: 'Checked with the statement' }),
    b(N.alone, 'TEST 9010', 400, { validation_notes: 'Reviewed and approved' }),
    b(N.pending, 'TEST 9008', 1700, { release_number: '1002-9308', validation_status: 'pending', validated_by: null, validated_at: null })
  ];
  function lines(bill, list) { return list.map(function (x, i) { return { id: bill + '-' + (i + 1), bill_id: bill, line_no: i + 1, description: x[0], amount: x[1], qty: 1 }; }); }
  data.vendor_bill_lines = [].concat(
    lines(N.container, [['Line Haul', 1700], ['Detention 75 mints @$95/hr after 3 hours free', 120], ['Chassis (1 day extra) After 2 day free', 80], ['Storage (1 day extra) After 1 day free', 60]]),
    lines(N.typed, [['Line Haul', 1700], ['1 Hour detention after 3 hours free', 95]]), lines(N.invoice, [['Line Haul', 1700]]), lines(N.two, [['Ocean freight', 6500]]),
    lines(N.changed, [['Line Haul', 1850], ['Rail move', 200], ['Storage (2 days)', 100]]), lines(N.rest, [['Ocean freight', 9000], ['Documentation', 600]]), lines(N.alone, [['Yard work', 400]]), lines(N.pending, [['Line Haul', 1700]]));
  data.vendor_bill_payments = [{ id: 'pay-1', bill_id: N.container, amount: 1960, paid_date: '2026-08-29', bank_transaction_id: 'bank-1', method: 'bank', voided: false, created_at: '2026-12-18T09:00:00Z' }];
  data.vendor_bill_events = data.vendor_bills.filter(function (x) { return x.validation_status === 'validated'; }).map(function (x) { return { id: 'ev-' + x.id, bill_id: x.id, kind: 'validated', actor_id: CLERK, created_at: x.validated_at, details: { notes: x.validation_notes, checks: TICKS } }; });
  data.bill_extra_answers = []; data.bill_extra_answers.push = function (row) { return Array.prototype.push.call(this, Object.assign({ answered_at: '2026-12-29T15:30:00Z' }, row)); }; // the database writes the time
  data.expense_categories = []; data.hub_audit_log = data.vendor_bills.filter(function (x) { return x.validation_status === 'validated'; }).reduce(function (all, x) {
    return all.concat([{ id: 'a1-' + x.id, actor_id: CLERK, action: 'bill_created', entity_type: 'vendor_bill', entity_id: x.id, at: x.created_at, details: {} }, { id: 'a2-' + x.id, actor_id: CLERK, action: 'bill_validated', entity_type: 'vendor_bill', entity_id: x.id, at: x.validated_at, details: { notes: x.validation_notes } }]);
  }, []);
  return data;
}
// A bill validated before this build with one answer given to its five questions: the summary the Hub wrote was cut at 1,000 characters, the
// answers are whole in the event and in the log (one line each).
var LONG = 'The driver waited at the port because the terminal closed early that day and the customer could not receive the container before Monday. Sales agreed to the charges with the customer by email, and the customer will pay them on the next invoice. END OF THE ANSWER';
function fiveAnswers(data, n) {
  var bill = data.vendor_bills.filter(function (x) { return x.id === n; })[0]; var rel = '1002-9301'; var at = bill.validated_at;
  function extra(what, usd) { return { code: 'shipment_extra_charge', issue: 'Extra charge that may not be in the estimate', text: rel + ' · ' + what + ' (USD ' + usd + '). Verify whether this charge was included in the estimate.' }; }
  var rows = [extra('Detention 75 mints @$95/hr after 3 hours free', '120.00'), extra('Chassis (1 day extra) After 2 day free', '80.00'), extra('Storage (1 day extra) After 1 day free', '60.00'),
    { code: 'shipment_amount_differs', issue: 'Trucking billed more than the Hub estimate', text: rel + ' · trucking billed $1,960.00 vs Hub estimate $1,650.00 (+$310.00).', figures: 'billed $1,960.00 · expected $1,650.00 · +$310.00' },
    { code: 'shipment_amount_differs', issue: 'Trucking billed more than the warehouse estimate', text: rel + ' · trucking billed $1,960.00 vs Nextrade Warehouse estimate $1,700.00 (+$260.00).', figures: 'billed $1,960.00 · expected $1,700.00 · +$260.00' }
  ].map(function (r, i) { return Object.assign({ key: r.code + ':' + i, decision: 'validated', note: LONG, by: CLERK, by_name: 'Clerk One', at: at }, r); });
  var cut = ('Checked issue by issue:\n' + rows.map(function (r) { return '• ' + r.issue + ' — Validated: ' + r.note; }).join('\n')).substring(0, 1000);
  bill.validation_notes = cut; data.vendor_bill_events.filter(function (e) { return e.bill_id === n; })[0].details = { notes: cut, checks: TICKS, issue_decisions: rows };
  data.hub_audit_log.push({ id: 'h-' + n, actor_id: CLERK, action: 'bill_validated', entity: 'vendor_bill', entity_id: n, at: at, details: { notes: cut, issue_decisions: 5 } });
  rows.forEach(function (r, i) { data.hub_audit_log.push({ id: 'h-' + n + i, actor_id: CLERK, action: 'bill_issue_decision', entity: 'vendor_bill', entity_id: n, at: at.replace('00Z', '0' + (i + 1) + 'Z'), details: { issue: r.issue, issue_text: r.text, code: r.code, decision: r.decision, note: r.note, decided_by: CLERK, decided_by_name: 'Clerk One', with_validation: true } }); });
  return { cut: cut, rows: rows };
}
// one person who may do everything in both screens
function viewer() { return Object.assign({}, F.reviewer(), { super: true }); }
function db(state) { var d = new FakeDb({}); d.t = state.data; return d; }

module.exports = { N: N, LONG: LONG, fiveAnswers: fiveAnswers, CLERK: CLERK, records: records, viewer: viewer, db: db, bills: open.route, orders: F.route };

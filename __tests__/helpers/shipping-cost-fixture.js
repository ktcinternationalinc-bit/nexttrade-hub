// Invented orders and bills for the shipping cost tests (test-order-shipping-costs.js and scripts/test-shipping-costs-ui.cjs).
// Every name, number and amount is made up. route() runs the REAL /api/work-feed/bill-estimate on them, without a network.
var path = require('path'); var Module = require('module');
var { FakeDb } = require('../fake-supabase.js');
var SOURCE = 'nextrade-live';
var DAY = '2026-08-10';

function order(n, extra) {
  return Object.assign({ id: 'w' + n, order_id: n, source: SOURCE, section: 'main', superseded: false, in_latest_feed: true, conflict: false, status: 'shipped', is_shipped: true,
    release_number: '1002-' + n, release_key: '1002' + n, customer_name: 'Buyer ' + n, ship_date: DAY, shipped_date: DAY, freight_forwarder: 'OCEANEX', trucker_name: 'ROADONE',
    freight_estimate: null, trucking_estimate: null, freight_final: null, trucking_final: null, freight_invoice: null, trucking_invoice: null, booking_number: null,
    source_link: 'https://warehouse.example.test/edit-order/' + n, invoice_matches: [], detail: { container_numbers: [] }, bill_checks: [], flags: [] }, extra);
}
function bill(us, number, extra) {
  return Object.assign({ id: 'b-' + (number || 'none') + '-' + String((extra && extra.total_amount) || ''), bill_number: number, bill_date: DAY, created_at: DAY, vendor_name: 'Oceanex Logistics Inc.', total_amount: 0, original_total_amount: null, currency: 'USD',
    validation_status: 'pending', record_status: 'active', deleted_at: null, disputed: false, release_number: null, attachment_path: 'bills/x.pdf', wave_business_id: us, bill_type: 'shipping', category: null,
    shipment_direction: null, other_reference: null, warehouse_reference: null, notes: '', shipment_releases: null }, extra);
}
var OUT = { shipment_direction: 'outbound', validation_status: 'validated', bill_type: 'trucking', vendor_name: 'Roadone Trucking LLC' };

function records() {
  var US = require('../../src/lib/business-of').US_WAVE_BUSINESS_ID;
  function b(number, extra) { return bill(US, number, extra); }
  return {
    users: [{ id: 'manager', name: 'Reviewer' }], pl_warehouse_settings: [{ key: 'active_source', value: SOURCE }],
    pl_warehouse_shipping: [
      // two orders on one bill nobody marked or checked; 700 is typed for the second one
      order(9101, { booking_number: '700123456', freight_estimate: 3000, freight_final: 3025, trucking_estimate: 1800 }),
      order(9102, { booking_number: '700123456', freight_estimate: 3000, freight_final: 700, trucking_estimate: 1800 }),
      order(9103, { detail: { container_numbers: ['ABCU1234567'] }, freight_estimate: 1900, freight_final: 1500 }),
      order(9104, { freight_invoice: 'OX-503', freight_estimate: 2000, freight_final: 2150 }),
      order(9105, { freight_invoice: 'OX-504', freight_estimate: 2000, freight_final: 1960 }),
      order(9106, { trucking_estimate: 1500 }),
      order(9107, { trucking_estimate: 1800, trucking_final: 18500 }),
      order(9108, { freight_forwarder: 'NORTHSEA', freight_estimate: 1500, freight_final: 1650, trucking_estimate: 1650 }),
      order(9109, { freight_forwarder: 'NORTHSEA', freight_estimate: 1500, freight_final: 2800 }),
      order(9110, { trucker_name: 'OCEANEX', trucking_estimate: 1800, trucking_final: 1800 }),
      order(9111, { trucker_name: 'OCEANEX', freight_invoice: 'OX-505', freight_estimate: 1850, freight_final: 1850, trucking_estimate: 741, trucking_final: 674 })
    ],
    accounting_invoices: [], pl_invoice_terms: [],
    vendor_bills: [
      b('OX-501', { total_amount: 1000, other_reference: 'B/L 700123456', notes: 'Imported from file ACCOUNTING_STATEMENT_1.pdf' }),
      b('OX-502', { total_amount: 3700, other_reference: 'ABCU1234567' }), b('OX-503', { total_amount: 2150, validation_status: 'validated' }), b('OX-504', { total_amount: 1960, validation_status: 'validated' }), b('OX-505', { total_amount: 2524 }),
      b('RO-11', Object.assign({}, OUT, { total_amount: 2100, release_number: '1002-9101' })), b('RO-12', Object.assign({}, OUT, { total_amount: 1450, release_number: '1002-9106' })),
      b('RO-13', Object.assign({}, OUT, { total_amount: 1850, release_number: '1002-9107' })), b('RO-14', Object.assign({}, OUT, { total_amount: 1650, release_number: '1002-9108' })),
      b('RO-15', Object.assign({}, OUT, { total_amount: 1800, release_number: '1002-9110' })),
      b('', { total_amount: 99000, other_reference: '700123456', notes: 'Imported from file ACCOUNTING_STATEMENT_1.pdf' }), // a page of the statement
      b('EG-1', { total_amount: 555, other_reference: '700123456', wave_business_id: 'another-business' }), // the other business
      b('GD-1', { total_amount: 8000, bill_type: 'goods', release_number: '1002-9101', vendor_name: 'Sample Mill' })
    ],
    vendor_bill_lines: [{ id: 'l1', bill_id: 'b-OX-501-1000', description: 'Ocean freight', amount: 6000 }, { id: 'l2', bill_id: 'b-OX-501-1000', description: 'Amend fee', amount: 25 }],
    vendor_bill_payments: [], vendor_credit_applications: [], wire_package_lines: [], wire_packages: [], rtm_bank_payment_links: [], rtm_bank_reconciliations: [], bank_transactions: [],
    bill_estimate_reviews: [], bill_extra_answers: []
  };
}
function reviewer() { return { role: 'manager', 'orders.manage': true, 'orders.monitor': true, 'accounting.view': true, 'accounting.clickbooks.access': true, 'bills.view': true }; }

// state = { data, viewer, floor, missing (a table that is not there) }: change it between two calls
function route(repo, state) {
  function connect() {
    var db = new FakeDb({ bill_estimate_reviews: [['warning_key', 'fingerprint']] }); db.t = state.data;
    var from = db.from; db.from = function (table) {
      if (!state.data[table]) { throw new Error('Unexpected table ' + table); }
      var q = from.call(db, table); if (state.missing === table) { q.exec = function () { return { data: null, error: { code: '42P01', message: 'relation does not exist' } }; }; }
      return q;
    };
    db.storage = { from: function () { return { info: function () { return Promise.resolve({ data: { metadata: { size: 9 } } }); } }; } };
    return db;
  }
  var stubs = { '@supabase/supabase-js': { createClient: connect }, 'verified-caller': { verifiedCaller: function () { return Promise.resolve({ userId: 'manager' }); } },
    'server-permissions': { loadUserPermissions: function () { return Promise.resolve(state.viewer); }, userHasPermission: function (v, k) { return !!v[k]; } },
    'visibility-window-server': { windowFloorFor: function () { return Promise.resolve({ floor: state.floor || null }); } },
    'payroll-bills': { payrollBillScope: function () { return Promise.resolve({}); }, payrollFilteredDb: function (db) { return db; } },
    'audit-server': { audit: function () { return Promise.resolve(); } } };
  var load = Module._load;
  Module._load = function (name) { return stubs[name] || stubs[String(name).split('/').pop()] || load.apply(this, arguments); };
  try { var file = require.resolve(path.join(repo, 'src/app/api/work-feed/bill-estimate/route.js')); delete require.cache[file]; return require(file).POST; } finally { Module._load = load; }
}

// ── the Orders screen around it: only what the screen needs to open one order (the real route has its own tests)
function orders(body, state) {
  var rows = state.data.pl_warehouse_shipping.map(function (w) { return report(w, state); });
  if (body.action === 'order') { var one = rows.filter(function (r) { return r.id === Number(body.order_id); })[0]; return { body: { ok: true, source: SOURCE, as_of: '2026-12-24T10:00:00Z', closing_allowed: true, can_manage: false, report: one, extra: { alerts: [], closures: [], archive: [] } } }; }
  return { body: { ok: true, source: SOURCE, as_of: '2026-12-24T10:00:00Z', can_manage: false, rows: rows, archived: [], counts: {}, settings: {}, coverage: {} } };
}
function report(w, state) {
  var none = { done: 0, total: 0 };
  var typed = state.data.vendor_bills.filter(function (b) { return b.release_number === w.release_number && (b.bill_type === 'shipping' || b.bill_type === 'trucking'); });
  return { id: w.order_id, release_number: w.release_number, customer: w.customer_name, country: 'Sampleland', warehouse: 'Sample yard', scheduled: null, shipped_date: w.shipped_date, stage: 'shipped', stage_label: 'Shipped', updated_at: DAY,
    readiness: { key: 'prog', words: 'Shipped' }, invoice: { state: 'current', words: 'Current', items: [] }, deposit: { status: 'not_required', words: 'Not required', matched: 0, required: 0 }, deadline: { state: 'shipped' }, groups: { shipping: none, documents: none, closing: none, deposit: none, invoice: none },
    items: [], outstanding: [], exceptions: [], flags: [], closure: { eligible: false, missing: [], words: '' }, overrides: [], deposit_links: [], links: { nextrade: w.source_link, hub: '#' }, next_action: '',
    bills: state.viewer['bills.view'] ? typed.map(function (b) { return { id: b.id, number: b.bill_number, vendor: b.vendor_name, bill_type: b.bill_type, total: b.total_amount, paid: 0 }; }) : null };
}

module.exports = { SOURCE: SOURCE, records: records, reviewer: reviewer, route: route, orders: orders, order: order, bill: bill };

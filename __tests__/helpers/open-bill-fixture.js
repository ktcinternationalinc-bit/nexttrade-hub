// Invented bills for the "Open bill opens that bill" tests. Every name, number and amount is made up.
// The orders come from shipping-cost-fixture.js; route() runs the REAL /api/accounting/bills on in-memory records, without a network.
var path = require('path'); var Module = require('module');
var { FakeDb } = require('../fake-supabase.js');
var orders = require('./shipping-cost-fixture.js');

// what each door is tried with; the ids are the ones in records()
var IDS = { shared: 'b-OX-501-1000', checked: 'b-RO-11-2100', card: 'b-OX-505-2524', other: 'b-GD-1-8000', none: 'b-none-3410', dup: 'b-RO-1-640', voided: 'b-VD-7-90', gone: 'b-gone', payroll: 'b-hidden' };

function records(repo) {
  var data = orders.records(); var US = require(path.join(repo, 'src/lib/business-of')).US_WAVE_BUSINESS_ID;
  var add = function (number, extra) { data.vendor_bills.push(orders.bill(US, number, extra)); };
  data.users = [{ id: 'manager', name: 'Reviewer', role: 'super_admin' }];
  // no bill number at all: the list cannot be searched for it
  add('', { total_amount: 3410, vendor_name: 'Sample Yard Services', bill_type: 'other_services', shipment_direction: 'operational' });
  add('RO-1', { total_amount: 640, vendor_name: 'Roadone Trucking LLC', bill_type: 'trucking', shipment_direction: 'outbound' }); // its number is the beginning of RO-11, RO-12 …
  add('VD-7', { total_amount: 90, vendor_name: 'Sample Mill', bill_type: 'goods', record_status: 'void' });
  // a long list around them, like the real one: two companies' worth of open and paid bills
  for (var i = 0; i < 240; i++) {
    add('ZZ-' + (1000 + i), { id: 'fill-' + i, total_amount: 100 + i, vendor_name: 'Filler Vendor ' + (i % 24), bill_type: i % 3 ? 'supplier' : 'trucking', due_date: '2026-0' + (1 + i % 9) + '-15',
      release_number: '1002-' + (7000 + i), shipment_direction: 'outbound', validation_status: i % 4 ? 'pending' : 'validated' });
  }
  data.vendor_bills.forEach(function (b) { if (b.due_date === undefined) { b.due_date = '2026-09-10'; } b.created_by = 'manager'; b.price_check_status = null; b.price_check = null; });
  var paid = data.vendor_bills.filter(function (b) { return b.id === IDS.checked; })[0]; paid.validated_at = '2026-08-20T10:00:00Z';
  data.vendor_bill_payments = [{ id: 'p1', bill_id: IDS.checked, amount: 2100, paid_date: '2026-08-25', bank_transaction_id: 't1', method: 'bank', voided: false, created_at: '2026-08-25' }];
  data.vendor_bills.filter(function (b) { return b.id === IDS.other; })[0].validation_status = 'validated';
  data.vendor_bill_lines.forEach(function (l, i) { l.line_no = i + 1; });
  data.expense_categories = [];
  return data;
}

// state = { data, viewer, bills: 'fail' | undefined }
function route(repo, state) {
  function connect() {
    var db = new FakeDb({}); db.t = state.data;
    var from = db.from; db.from = function (table) {
      var q = from.call(db, table);
      if (state.fail === table) { q.exec = function () { return { data: null, error: { message: 'connection lost' } }; }; }
      return q;
    };
    db.storage = { from: function () { return { info: function () { return Promise.resolve({ data: { metadata: { size: 9 } } }); }, createSignedUrl: function () { return Promise.resolve({ data: null, error: { message: 'no file in this test' } }); } }; } };
    return db;
  }
  function may(k) { return state.viewer.super === true || !!state.viewer[k]; }
  var perms = require(path.join(repo, 'src/lib/server-permissions'));
  var stubs = { '@supabase/supabase-js': { createClient: connect }, 'verified-caller': { verifiedCaller: function () { return Promise.resolve({ userId: 'manager' }); } },
    'server-permissions': Object.assign({}, perms, { loadUserPermissions: function () { return Promise.resolve(state.viewer); }, userHasPermission: function (v, k) { return may(k); },
      assertPermission: function (db, user, k) { return Promise.resolve(may(k) ? { ok: true, ctx: state.viewer } : { ok: false, status: 403 }); } }),
    'audit-server': { audit: function () { return Promise.resolve(); } } };
  // the switches of the test person: only the super admin sees payroll bills
  var pay = require(path.join(repo, 'src/lib/payroll-bills'));
  stubs['payroll-bills'] = Object.assign({}, pay, { payrollBillScope: function () { return Promise.resolve({ isSuper: state.viewer.super === true, canSeeLines: true, pay: { ids: {}, catLabels: {}, wireIds: {} } }); }, payrollFilteredDb: function (db) { return db; }, requestNamesPayroll: function () { return false; } });
  var load = Module._load;
  Module._load = function (name) { return stubs[name] || stubs[String(name).split('/').pop()] || load.apply(this, arguments); };
  try { var file = require.resolve(path.join(repo, 'src/app/api/accounting/bills/route.js')); delete require.cache[file]; return require(file).POST; } finally { Module._load = load; }
}

module.exports = { IDS: IDS, records: records, route: route, orders: orders };

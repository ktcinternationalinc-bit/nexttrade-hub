const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
require(path.join(__dirname, '../node_modules/sucrase/register'));
const MemDB = require('./helpers/memdb-wires');

const billIds = ['b1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000002'];
const serviceId = 'b1000000-0000-0000-0000-000000000003';
const db = new MemDB({
  users: ['first', 'second', 'someone-else'].map(id => ({ id, role: 'super_admin', active: true })).concat(
    ['signoff-only', 'warehouse-reviewer'].map(id => ({ id, role: 'viewer', active: true }))),
  module_permissions: ['signoff-only', 'warehouse-reviewer'].flatMap(user_id =>
    (user_id === 'warehouse-reviewer' ? ['accounting.view', 'wires.signoff', 'bills.view', 'bills.weight_check.view'] :
      ['accounting.view', 'wires.signoff']).map(module_name => ({ user_id, module_name, has_access: true }))),
  vendor_bills: billIds.map((id, i) => ({ id, bill_number: 'N-' + i, vendor_name: 'NexPac Corporation', bill_date: '2026-11-01',
    record_status: 'active', bill_type: 'supplier', shipment_direction: 'inbound', other_reference: 'RECEIPT-' + i, total_amount: 400, validation_status: 'validated' })).concat({
    id: serviceId, bill_number: 'S-1', vendor_name: 'NexPac Corporation', bill_date: '2026-11-01',
    record_status: 'active', bill_type: 'other_services', shipment_direction: 'operational', total_amount: 80, validation_status: 'validated',
  }),
});
db.hooks = { wc_decisions: { insert(row) {
  if (db.t.wc_decisions.some(existing => existing.id === row.id)) return { code: '23505' };
  row.at = new Date().toISOString();
} } };

function stub(file, exports) {
  const id = require.resolve(file);
  require.cache[id] = Object.assign(new Module(id), { filename: id, loaded: true, exports });
}
stub('@supabase/supabase-js', { createClient: () => db });
stub('../src/lib/verified-caller.js', { verifiedCaller: async (_req, body) => ({ userId: body.user_id }) });
const warehouse = require('../src/lib/weight-check-server.js');
const rows = billIds.map((id, i) => ({ bill_ids: [id], bill_lines: [{ bill_id: id }], item_key: 'warehouse-product-' + i, kind: 'product',
  comparison_fp: 'comparison-1', outcome: 'equal', last_verified_at: '2026-11-28T11:00:00.000Z', state: 'unreviewed' }));
stub('../src/lib/weight-check-server.js', Object.assign({}, warehouse, {
  assemble: async (_db, ids) => ({ items: rows.filter(row => ids.includes(row.bill_ids[0])) }),
}));
const route = require('../src/app/api/accounting/wire-packages/route.js');

async function call(user, action, params) {
  const res = await route.POST({ json: async () => Object.assign({ user_id: user, action }, params), headers: require('./helpers/test-sign-in').signedHeaders(user) });
  return Object.assign(await res.json(), { status: res.status });
}

(async function () {
  const draft = await call('first', 'save_draft', { payee_kind: 'vendor', payee_name: 'NexPac Corporation',
    lines: billIds.map(bill_id => ({ bill_id, amount: 400 })).concat({ bill_id: serviceId, amount: 80 }) });
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const id = draft.id;
  const check = await call('first', 'run_check', { id });
  assert.equal(check.pass, true, JSON.stringify(check));
  const sign = user => call(user, 'signoff', { id, note: 'Verified the invoices and approvals.' });
  const confirm = (user, i, fp = rows[i].comparison_fp) => call(user, 'confirm_warehouse_bill', {
    id, bill_id: billIds[i], comparisons: [rows[i].item_key + ':' + fp],
  });

  assert.equal((await confirm('second', 0)).status, 409);
  assert.equal((await sign('first')).status, 409);
  for (const bill_id of [...billIds, serviceId]) assert.equal((await call('first', 'review_bill', { id, bill_id })).ok, true);
  assert.equal((await sign('first')).slot, 1);
  assert.equal((await confirm('first', 0)).status, 409);
  assert.equal((await call('signoff-only', 'warehouse_review_status', { id })).status, 403);
  assert.equal((await call('warehouse-reviewer', 'warehouse_review_status', { id })).bills.length, 3);
  assert.equal((await call('warehouse-reviewer', 'confirm_warehouse_bill', { id, bill_id: 'unrelated', comparisons: [] })).status, 404);
  assert.equal((await call('second', 'review_bill', { id, bill_id: billIds[0] })).status, 409);
  assert.match((await sign('second')).error, /Warehouse Check/);
  assert.equal((await confirm('second', 0, 'old-comparison')).status, 409);
  rows[1].outcome = 'discrepancy';
  assert.equal((await confirm('second', 1)).status, 409);
  const repeated = await Promise.all([confirm('second', 0), confirm('second', 0)]);
  assert.ok(repeated.every(result => result.ok), JSON.stringify(repeated));
  assert.equal(db.t.wc_decisions.length, 1);
  rows[1].outcome = 'matched';
  assert.equal((await confirm('someone-else', 1)).ok, true);
  assert.equal((await sign('second')).status, 409);
  assert.equal((await confirm('second', 1)).ok, true);
  rows[0].comparison_fp = 'comparison-2';
  assert.equal((await sign('second')).status, 409);
  assert.equal((await confirm('second', 0)).ok, true);
  assert.match((await sign('second')).error, /S-1/);
  const service = await call('second', 'confirm_warehouse_bill', { id, bill_id: serviceId, comparisons: [] });
  assert.ok(service.bills.find(bill => bill.bill_id === serviceId && bill.confirmed && bill.service));
  assert.equal((await sign('second')).approved, true);
  const audit = db.t.hub_audit_log;
  assert.equal(audit.filter(row => row.action === 'wire_warehouse_bill_confirmed' && row.actor_id === 'second').length, 4);
  assert.equal(audit.find(row => row.action === 'wire_package_signoff_2').details.warehouse_bills_confirmed, 2);
  assert.equal(audit.find(row => row.action === 'wire_package_signoff_2').details.service_bills_confirmed, 1);
  console.log('Warehouse Check second-signature route: passed');
})().catch(function (error) { console.error(error); process.exitCode = 1; });

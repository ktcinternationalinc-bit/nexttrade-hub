// Legacy wire tests exercise payment, reversal and other behavior after approval.
// Supply a passing warehouse read to those fixtures, then use the real confirmation actions.
const assert = require('node:assert/strict');

async function reviewForSignature(db, call, user, id) {
  const warehouse = require('../../src/lib/weight-check-server');
  warehouse.loadVendorScope = async () => ({});
  warehouse.inVendorScope = () => true;
  warehouse.assemble = async (_db, ids) => ({
    items: ids.map(billId => ({ item_key: 'fixture:' + billId, bill_ids: [billId], bill_lines: [{ bill_id: billId }],
      kind: 'product', outcome: 'equal', comparison_fp: 'current', last_verified_at: '2026-11-01T00:00:00.000Z' })),
  });

  const permissions = db.t.module_permissions || (db.t.module_permissions = []);
  for (const name of ['bills.view', 'bills.weight_check.view']) {
    if (!permissions.some(row => row.user_id === user && row.module_name === name)) {
      permissions.push({ user_id: user, module_name: name, has_access: true });
    }
  }
  db.hooks = db.hooks || {};
  db.hooks.wc_decisions = { insert(row) { row.at = new Date().toISOString(); } };

  const wire = await call(user, { action: 'get', id });
  if (!wire.ok) return;
  if (wire.package.status !== 'awaiting_2nd') {
    for (const line of wire.lines) await call(user, { action: 'review_bill', id, bill_id: line.bill_id });
    return;
  }
  if (wire.audit.i_signed_first || !wire.audit.warehouse_signoff || wire.audit.warehouse_signoff.error) return;
  for (const bill of wire.audit.warehouse_signoff.bills) {
    const confirmed = await call(user, { action: 'confirm_warehouse_bill', id, bill_id: bill.bill_id,
      comparisons: bill.service ? [] : ['fixture:' + bill.bill_id + ':current'] });
    assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  }
}

module.exports = { reviewForSignature };

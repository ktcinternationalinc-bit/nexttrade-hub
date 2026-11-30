const assert = require('node:assert/strict');
require('sucrase/register');
const { teamFeedScope, teamFeedSourceScope } = require('../src/lib/team-work-feed-server');
const { shippingQuoteWorkItems } = require('../src/lib/shipping-quote-work');
const { buildFeed } = require('../src/lib/work-feed');
const { waitingFor } = require('../src/lib/waiting-list');

const id = n => '10000000-0000-4000-8000-00000000000' + n;
const [superAdmin, manager, report, outsider, inactive, secondLevel] = Array.from({ length: 6 }, (_, n) => id(n));
const users = [
  { id: superAdmin, role: 'super_admin', active: true },
  { id: manager, role: 'manager', active: true },
  { id: report, role: 'staff', active: true, reports_to: manager },
  { id: outsider, role: 'admin', active: true },
  { id: inactive, role: 'staff', active: false, reports_to: manager },
  { id: secondLevel, role: 'staff', active: true, reports_to: report },
];
const grants = {
  [manager]: ['accounting.clickbooks.access', 'wires.view', 'pnl.view', 'orders.monitor'],
  [report]: ['accounting.clickbooks.access', 'wires.signoff', 'Treasury', 'orders.monitor', 'orders.manage'],
};
const db = {
  from(table) {
    return { select: () => ({
      eq(_column, value) {
        const user = users.find(person => person.id === value);
        if (table === 'users') return {
          limit: async () => ({ data: user ? [user] : [] }),
          maybeSingle: async () => ({ data: user }),
        };
        return Promise.resolve({ data: (grants[value] || []).map(module_name => ({ module_name, has_access: true })) });
      },
    }) };
  },
};

async function run() {
  assert.equal((await teamFeedScope(db, superAdmin, outsider)).scopeId, outsider);
  assert.equal((await teamFeedScope(db, manager, report)).scopeId, report, 'Use the narrower payroll bank scope');
  assert.equal((await teamFeedScope(db, manager, outsider)).status, 404);
  assert.equal((await teamFeedScope(db, manager, secondLevel)).status, 404);
  assert.equal((await teamFeedScope(db, manager, inactive)).status, 404);
  assert.equal((await teamFeedSourceScope(db, manager, report, 'invoices')).status, 403);
  assert.equal((await teamFeedSourceScope(db, manager, report, 'wires')).subject.role, 'staff');
  assert.equal((await teamFeedSourceScope(db, manager, report, 'shipping')).subject.role, 'staff');
  assert.equal((await teamFeedSourceScope(db, superAdmin, manager, 'shipping')).status, 403, 'Read-only order access is enough for oversight, but does not create personal quote work');
  assert.equal((await teamFeedSourceScope(db, superAdmin, report, 'invoices')).subject.role, 'staff');
  assert.equal((await teamFeedSourceScope(db, superAdmin, outsider, 'invoices')).status, 403, 'Admin role alone cannot grant Treasury access');
  assert.equal(waitingFor({ wires: [{ id: 'wire', status: 'awaiting_2nd', signer_ids: [report] }], perms: { signoff: true }, userId: report }).total, 0);

  const open = { order_id: 1, release_number: '1002-99', is_open: true, status: 'shipping_in_process' };
  const loaded = { ...open, load_date: '2026-12-01' };
  const tasks = shippingQuoteWorkItems([
    loaded,
    { ...open, order_id: 2, is_shipped: true, status: 'shipped', freight_estimate: 3500 },
    { ...loaded, order_id: 3, freight_estimate_raw: 'N/A', trucking_estimate: 900 },
    { ...loaded, order_id: 4, freight_kind: 'own_transport', trucking_kind: 'own_transport' },
    { ...loaded, order_id: 5, status: 'closed' },
    { ...loaded, order_id: 6, status: 'cancelled' },
    { ...open, order_id: 7 },
    { ...loaded, order_id: 8, flags: ['test_order_not_used'] },
  ], 'nextrade-live', 'https://nextradeindustries.com/api/feed');
  assert.equal(tasks.length, 2);
  assert.match(tasks[0].issue, /Best Rate Received and Trucker Quote/);
  assert.match(tasks[1].issue, /missing Trucker Quote/);
  assert.equal(tasks[0].target.href, 'https://nextradeindustries.com/admin/orders/edit-order/1');
  assert.equal(buildFeed({ shippingTasks: tasks }).groups[0].key, 'shipping_quotes_missing');
  console.log('Team Work Feed access and missing quote checks passed.');
}

run().catch(error => { console.error(error); process.exitCode = 1; });

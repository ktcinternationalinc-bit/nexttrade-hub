// Run with node __tests__/test-wire-vendor-balances.js using the in-memory accounting database.
const assert = require('node:assert/strict');
const Module = require('node:module');
require('sucrase/register');
const MemDB = require('./helpers/memdb-wires');

const base = { vendor_name: 'Supply Co', record_status: 'active', bill_date: '2026-07-01', validation_status: 'validated', validated_at: '2026-07-03T12:00:00Z' };
const bill = (id, total, fields) => ({ ...base, id, bill_number: id, total_amount: total, ...fields });
const payment = (id, billId, amount, account, paidDate = '2026-08-01', fields) =>
  ({ id, bill_id: billId, amount, bank_transaction_id: account, paid_date: paidDate, ...fields });
const line = (id, fields) => ({ id, direction: 'out', date: '2026-08-01', ...fields });
const grants = (user, keys) => keys.map(key => ({ user_id: user, module_name: key, has_access: true }));
const db = new MemDB({
  users: [
    { id: 'admin', role: 'super_admin', active: true },
    { id: 'staff', role: 'staff', active: true },
    { id: 'limited', role: 'staff', active: true },
  ],
  module_permissions: [
    ...grants('staff', ['accounting.view', 'accounting.view_totals', 'accounting.clickbooks.access', 'wires.view', 'bills.view']),
    ...grants('limited', ['accounting.view', 'accounting.clickbooks.access', 'wires.view', 'bills.view']),
  ],
  app_settings: [{ key: 'accounting_visibility_window', value: { window: 'custom', customFrom: '2026-07-01' } }],
  vendor_bills: [
    bill('confirmed', 100), bill('under', 200), bill('over', 50),
    bill('unvalidated', 70, { validation_status: null }), bill('manual', 90),
    bill('rtm', 60, { paid_via: 'RTM Capital' }), bill('rtm-no-proof', 20, { paid_via: 'RTM Capital' }),
    bill('void', 99, { record_status: 'void' }), bill('cad', 4, { currency: 'CAD' }),
    bill('old', 20, { bill_date: '2026-06-01' }), bill('private', 37),
    bill('payroll', 1000, { vendor_name: 'Warehouse payroll' }),
    bill('affiliate', 25, { vendor_name: 'Trade vendor', paid_via: 'NextTrade Industries' }),
  ],
  vendor_bill_payments: [
    payment('first', 'confirmed', 45, 'direct', '2026-07-10'), payment('second', 'confirmed', 55, 'direct'),
    payment('part', 'under', 50, 'direct'), payment('voidpay', 'under', 30, 'direct', '2026-08-01', { voided: true }),
    payment('extra', 'over', 60, 'direct'), payment('unchecked', 'unvalidated', 70, 'direct'),
    payment('recorded', 'manual', 90, null), payment('paid-rtm', 'rtm', 60, 'funding'),
    payment('pending-rtm', 'rtm-no-proof', 20, 'funding'),
    payment('from-void-bill', 'void', 99, 'direct'), payment('old-pay', 'old', 20, 'direct', '2026-06-02'),
    payment('private-pay', 'private', 37, 'private'), payment('payroll-pay', 'payroll', 1000, 'direct'),
    payment('affiliate-pay', 'affiliate', 25, 'direct'),
  ],
  vendor_bill_lines: [{ id: 'payroll-line', bill_id: 'payroll', description: 'Payroll' }],
  vendor_credit_applications: [{ id: 'credit', bill_id: 'under', amount: 20, kind: 'bill', applied_date: '2026-08-03' }],
  bank_transactions: [
    line('direct', { date: '2026-07-10' }),
    line('funding', { name: 'Online Transfer to CHK ...9909' }),
    line('rtm-bank'),
    line('private', { account_id: 'private-account' }),
  ],
  plaid_accounts: [{ plaid_account_id: 'private-account', is_private: true }],
  wire_packages: [{ id: 'affiliate-wire', payee_kind: 'affiliate', payee_name: 'NextTrade Industries', status: 'attached' }],
  wire_package_lines: [{ id: 'affiliate-line', package_id: 'affiliate-wire', bill_id: 'affiliate', payment_id: 'affiliate-pay', is_open: false }],
  rtm_bank_payment_links: [{ id: 'link', payment_id: 'paid-rtm', reconciliation_id: 'recon' }],
  rtm_bank_reconciliations: [{ id: 'recon', bank_transaction_id: 'rtm-bank' }],
});
// MemDB's not() handles NULL tests. The payroll proxy also uses PostgREST's not-in list.
const from = db.from.bind(db);
db.from = table => {
  const query = from(table);
  const not = query.not.bind(query);
  query.not = (column, operator, value) => {
    if (operator !== 'in') return not(column, operator, value);
    for (const id of JSON.parse('[' + value.slice(1, -1) + ']')) query.neq(column, id);
    return query;
  };
  return query;
};
const load = Module._load;
Module._load = function (name) {
  if (name === '@supabase/supabase-js') return { createClient: () => db };
  if (/lib[\\/]verified-caller(\.js)?$/.test(name)) return require('./helpers/stub-verified-caller');
  if (name === '../lib/hub-fetch') return { hubFetch: (url, options) => report('admin', JSON.parse(options.body)) };
  return load.apply(this, arguments);
};
const { POST } = require('../src/app/api/accounting/bills/route');

// perm-identity step 3 (GM GO 4 Dec): the call carries the sign-in of the same user the body names (no sign-in is now refused)
const report = (user, fields = {}) => POST({ json: async () => ({ action: 'wire_vendor_balances', user_id: user, as_of: '2026-08-03', ...fields }), headers: require('./helpers/test-sign-in').signedHeaders(user) });
const usd = result => result.groups.find(group => group.currency === 'USD' && group.vendor === 'Supply Co');
async function read(user, fields) {
  const response = await report(user, fields);
  const json = await response.json();
  assert.equal(response.status, 200, json.error);
  return json;
}

async function checkDrilldown() {
  const react = require('react');
  const Panel = require('../src/components/WireVendorBalances.jsx').default;
  const state = [];
  let index = 0;
  let effect;
  let opened;
  react.useState = value => {
    const slot = index++;
    if (!(slot in state)) state[slot] = value;
    return [state[slot], next => { state[slot] = next; }];
  };
  react.useEffect = run => { effect ||= run; };
  const render = () => {
    index = 0;
    return Panel({ initial: { asOf: '2026-08-03', since: '2026-08-01' }, onOpenBill: (...args) => { opened = args; } });
  };
  const nodes = (node, type) => [node?.type === type ? [node] : [], ...react.Children.toArray(node?.props?.children).map(child => nodes(child, type))].flat();
  render();
  effect();
  await new Promise(resolve => setImmediate(resolve));
  const drill = render();
  const cards = nodes(drill, 'button').filter(node => 'aria-pressed' in node.props);
  assert.equal(cards.length, 4);
  assert.deepEqual(nodes(drill, 'tbody').flatMap(body => nodes(body, 'button')).map(button => button.props.children),
    ['confirmed', 'old', 'over', 'private', 'rtm']);
  cards[1].props.onClick();
  assert.deepEqual(nodes(nodes(render(), 'tbody')[0], 'button').map(button => button.props.children), ['under']);
  cards[2].props.onClick();
  assert.deepEqual(nodes(nodes(render(), 'tbody')[0], 'button').map(button => button.props.children), ['over']);
  cards[3].props.onClick();
  const bills = nodes(nodes(render(), 'tbody')[0], 'button');
  assert.ok(bills.some(button => button.props.children === 'manual'));
  assert.ok(!bills.some(button => button.props.children === 'old'));
  bills.find(button => button.props.children === 'confirmed').props.onClick();
  assert.equal(opened[0].id, 'confirmed');
  assert.deepEqual(opened[1], { asOf: '2026-08-03', since: '2026-08-01', vendor: '["supply co","USD"]', metric: 'paid' });
}
async function main() {
  const admin = await read('admin', { since: '2026-08-01' });
  const group = usd(admin);
  assert.deepEqual(group.totals, { confirmed: 27700, due: 13000, over: 1000, paid: 44200 });
  for (const key of Object.keys(group.totals)) {
    assert.equal(group.bills.reduce((sum, row) => sum + row.contributions[key], 0), group.totals[key]);
  }
  assert.equal(group.bills.find(row => row.id === 'confirmed').contributions.paid, 5500);
  assert.ok(!group.bills.some(row => row.id === 'void'));
  assert.equal(admin.groups.find(item => item.currency === 'CAD').totals.due, 400);
  assert.equal(admin.groups.find(item => item.vendor === 'Trade vendor').totals.confirmed, 2500);
  const earlier = usd(await read('admin', { as_of: '2026-07-20' }));
  assert.equal(earlier.bills.find(row => row.id === 'confirmed').contributions.due, 5500);
  assert.equal(earlier.bills.find(row => row.id === 'under').contributions.due, 20000);
  const rtm = usd(await read('admin', { rtm_only: true }));
  assert.deepEqual(rtm.totals, { confirmed: 6000, due: 0, over: 0, paid: 8000 });
  const staff = await read('staff');
  assert.equal(staff.since, '2026-07-01');
  assert.ok(!staff.groups.some(item => item.vendor.includes('payroll')));
  assert.ok(!usd(staff).bills.some(row => row.id === 'old'));
  assert.equal(usd(staff).bills.find(row => row.id === 'private').contributions.confirmed, 0);
  assert.equal((await report('staff', { rtm_only: true })).status, 403);
  assert.equal((await report('limited')).status, 403);
  assert.equal((await report('admin', { as_of: '2026-02-30' })).status, 400);
  await checkDrilldown();
  console.log('Wire vendor balances route and drill-down passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });

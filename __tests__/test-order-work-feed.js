const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');
require('sucrase/register');

const now = Date.now();
const day = days => new Date(now + days * 86_400_000).toISOString().slice(0, 10);
const source = 'nextrade-staging';
const origin = 'https://hub.example.test';
const makeId = number => '10000000-0000-4000-8000-' + String(number).padStart(12, '0');
const manager = makeId(1);
const invoiceStaff = makeId(2);
const orderStaff = makeId(3);
const outsider = makeId(4);
const inactive = makeId(5);
const superAdmin = makeId(6);
const monitorOnly = makeId(7);
const grant = (user_id, names) => names.map(module_name => ({ user_id, module_name, has_access: true }));
const viewOrders = ['accounting.clickbooks.access', 'orders.monitor'];
const table = {
  users: [
    { id: manager, name: 'Manager', role: 'manager', active: true },
    { id: invoiceStaff, name: 'Invoice staff', role: 'staff', active: true, reports_to: manager },
    { id: orderStaff, name: 'Order staff', role: 'staff', active: true, reports_to: manager },
    { id: outsider, name: 'Another team', role: 'staff', active: true },
    { id: inactive, name: 'Inactive', role: 'staff', active: false, reports_to: manager },
    { id: superAdmin, name: 'Super admin', role: 'super_admin', active: true },
    { id: monitorOnly, name: 'Orders monitor', role: 'staff', active: true, reports_to: manager },
  ],
  module_permissions: [
    ...grant(manager, [...viewOrders, 'orders.manage', 'invoices.edit', 'wires.view']),
    ...grant(invoiceStaff, [...viewOrders, 'Invoice: Create']),
    ...grant(orderStaff, [...viewOrders, 'orders.manage']),
    ...grant(outsider, [...viewOrders, 'orders.manage']),
    ...grant(monitorOnly, viewOrders),
  ],
  app_settings: [{ key: 'accounting_visibility_window', value: { window: 'custom', customFrom: day(-45) } }],
  order_report_archive: [{ source, order_id: 107, release_number: '1002-9107', choice: 'non_issue', restored_at: null }],
  order_invoice_reviews: [{ source, section: 'main', order_id: 112, release_key: '10029112', choice: 'corrected' }],
  accounting_invoices: [
    { id: 'draft', release_number: '1002-9101', approval_status: 'draft', record_status: 'active', total_amount: 1234567 },
    { id: 'approval', release_number: '1002-9102', approval_status: 'internal_review', record_status: 'active' },
    { id: 'void', release_number: '1002-9103', approval_status: 'approved', record_status: 'void' },
    { id: 'issued', po_so_number: '1002-9108', approval_status: 'approved', record_status: 'active' },
  ],
  hub_audit_log: [],
};
const orders = [
  [100, 'shipped', day(-2)], [101, 'shipped', day(-2)], [102, 'shipped', day(-2)], [103, 'shipped', day(-2)],
  [104, 'preload'], [105, 'shipping_in_process', day(-2)], [106, 'shipping_in_process', day(-2)],
  [107, 'shipped', day(-2)], [108, 'shipped', day(-2)], [109, 'shipped', day(-85)],
  [110, 'shipped', day(-2)], [110, 'shipped', day(-3)], [111, 'closed', day(-2)], [112, 'shipped', day(-2)],
].map(([id, status, shipped_date], index) => ({
  id: index === 11 ? 119 : id, status, shipped_date, country: 'United States',
  release_number: '1002-' + (9000 + id), created_at: shipped_date || day(-5), customer_name: 'Fixture customer',
}));
const requirements = [
  { order_id: 100, order_status: 'post_loading_documentation', customer_email_all_paper_work: 'yes' },
  { order_id: 104, order_status: 'shipping_in_process', load_date: day(-1) + ' 12:00:00' },
  { order_id: 105, order_status: 'shipped', item_shipped_scanned_out: 'yes' },
];

const tokens = new Map(table.users.map((person, index) => ['fixture-' + (index + 1), { auth: makeId(index + 101), person }]));
const lookup = (row, field) => field.split(/->>?/).reduce((value, key) => value?.[key], row);
const same = (left, right) => left === right || (typeof left === 'boolean' && String(left) === right);
let reads = 0;
let beforeWarehouseReply;
let badInvoicePage = false;
let failWindow = false;
let failedWarehouse = false;

function query(name) {
  let rows = (table[name] || []).slice();
  let head = false;
  let orderings = [];
  const result = () => {
    if (name === 'app_settings' && failWindow) return { data: null, error: { message: 'fixture read failure' } };
    if (name === 'accounting_invoices' && badInvoicePage) return { data: null, error: { message: 'fixture read failure' } };
    return { data: head ? null : rows, count: head ? rows.length : null, error: null };
  };
  const api = {
    select(_columns, options) { head = !!options?.head; return api; },
    eq(field, value) { rows = rows.filter(row => same(lookup(row, field), value)); return api; },
    neq(field, value) { rows = rows.filter(row => !same(lookup(row, field), value)); return api; },
    is(field, value) { return api.eq(field, value); },
    in(field, values) { rows = rows.filter(row => values.includes(lookup(row, field))); return api; },
    gte(field, value) { rows = rows.filter(row => lookup(row, field) >= value); return api; },
    or() { return api; },
    order(field, options = {}) { orderings.push({ field, ascending: options.ascending !== false }); return api; },
    limit(size) { rows = rows.slice(0, size); return api; },
    range(from, to) {
      rows.sort((left, right) => {
        for (const { field, ascending } of orderings) {
          const compared = String(left[field]).localeCompare(String(right[field]));
          if (compared) return ascending ? compared : -compared;
        }
        return 0;
      });
      rows = rows.slice(from, to + 1);
      return api;
    },
    async maybeSingle() { return { ...result(), data: rows[0] || null }; },
    then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject); },
    insert() { assert.fail('The Work Feed read made a database write to ' + name); },
    update() { assert.fail('The Work Feed read made a database write to ' + name); },
    delete() { assert.fail('The Work Feed read made a database write to ' + name); },
    upsert() { assert.fail('The Work Feed read made a database write to ' + name); },
  };
  return api;
}

const db = {
  auth: { getUser: async token => ({ data: { user: tokens.has(token) ? { id: tokens.get(token).auth } : null } }) },
  from: query,
  async rpc(name, body) {
    assert.equal(name, 'bank_visibility_profile_for_identity');
    const account = [...tokens.values()].find(entry => entry.auth === body.p_auth_user_id);
    return { data: account?.person.active ? [{ profile_id: account.person.id }] : [] };
  },
};
const reload = new Module(require.resolve('@supabase/supabase-js'));
reload.loaded = true;
reload.exports = { createClient: () => db };
require.cache[reload.id] = reload;
Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'https://supabase.example.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture-anon',
  SUPABASE_SERVICE_ROLE_KEY: 'fixture-server', NEXTRADE_FEED_URL: 'https://qa.nextrade-staging.com/api/hub-feed/shipping',
  NEXTRADE_FEED_TOKEN: 'fixture-warehouse',
});
global.fetch = async address => {
  assert.equal(new URL(address).hostname, 'qa.nextrade-staging.com');
  reads++;
  beforeWarehouseReply?.();
  return failedWarehouse ? new Response(null, { status: 503 }) : Response.json({ ok: true, source, orders, requirements });
};

const { POST } = require('../src/app/api/accounting/order-monitor/route');
const { GET: getTeam } = require('../src/app/api/work-feed/team/route');
const { GET: getActivity } = require('../src/app/api/work-feed/activity/route');
const { POST: saveAssignments } = require('../src/app/api/work-feed/assignments/route');
const { audit } = require('../src/lib/audit-server');
const { feedActivity, feedWork } = require('../src/lib/work-feed-activity');
const { ORDER_FEED_KEYS } = require('../src/lib/work-feed-tasks');
const { orderWorkFeed } = require('../src/lib/order-work-feed');

function request(path, token, body) {
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return new Request(origin + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
}
const orderList = (token, body) => POST(request('/api/accounting/order-monitor', token, { action: 'work_feed', ...body }));
const byRelease = (result, release, key) => result.tasks.find(item => item.target.release === release && item.key.startsWith(key + ':'));

test('verified sign-in, role restrictions and inaccessible manager subjects are enforced before reading Warehouse', async () => {
  const initial = reads;
  assert.equal((await orderList()).status, 401);
  assert.equal((await orderList('fixture-1', { user_id: outsider })).status, 403);
  assert.equal((await orderList('fixture-1', { feed_for: outsider })).status, 404);
  assert.equal((await orderList('fixture-1', { feed_for: inactive })).status, 404);
  assert.equal((await orderList('fixture-7')).status, 403);
  assert.equal((await orderList('fixture-1', { feed_for: monitorOnly })).status, 403);
  assert.equal((await orderList('fixture-2', { feed_for: orderStaff })).status, 404);
  assert.equal(reads, initial);
});

test('only personal manager and super admin feeds see saved overpayments, including after closure', async () => {
  const before = requirements.length;
  const person = table.users.find(row => row.id === manager);
  const row = { order_id: 111, order_status: 'closed', id: 20, updated_at: day(-1),
    ff_invoice: '36192', trucker_paid: 'yes', trucker_invoice_total: '1500.00', trucker_wire_amount: '1850.00',
    ff_invoivce: 'FF-01', ff_paid: 'yes', ff_invoice_total: '18.10', ff_wire_amount: '18.11',
    trucker_wire_bank: 'private bank', ff_wire_bank: 'private bank' };
  requirements.push({ order_id: 111, order_status: 'shipping_in_process', trucker_quote: '1400' },
    row, { ...row, id: 19, updated_at: day(-2), ff_invoice: 'older' },
    { ...row, order_id: 109 }, { ...row, order_id: 104, trucker_paid: 'na', ff_invoice_total: null });
  try {
    const mine = async (token, body) => (await (await orderList(token, body)).json()).paymentWarnings;
    const warnings = await mine('fixture-1');
    assert.equal(warnings.length, 2);
    assert.equal(warnings[0].invoice, 'FF-01');
    assert.equal(warnings[0].excessCents, 1);
    assert.deepEqual(warnings[1], {
      key: source + ':111:Trucker', release: '1002-9111', lane: 'Trucker', invoice: '36192',
      paidCents: 185000, totalCents: 150000, excessCents: 35000, quoteCents: 140000,
      href: 'https://qa.nextrade-staging.com/admin/orders/edit-order/111#closed_status_submission',
    });
    assert.doesNotMatch(JSON.stringify(warnings), /private bank|older/);
    assert.equal((await mine('fixture-6')).length, 4, 'super admin can see older orders too');
    assert.equal(await mine('fixture-1', { feed_for: orderStaff }), undefined);
    assert.equal(await mine('fixture-6', { feed_for: manager }), undefined);
    assert.equal(await mine('fixture-3', { reviewPayments: true }), undefined);
    person.role = 'admin';
    assert.deepEqual(await mine('fixture-1'), warnings);
    beforeWarehouseReply = () => { person.role = 'staff'; };
    assert.equal(await mine('fixture-1'), undefined, 'role rechecked after reading Warehouse');
    beforeWarehouseReply = null;
    person.role = 'manager';
    row.trucker_invoice_total = '1850.00';
    row.ff_invoice_total = '18.12';
    assert.deepEqual(await mine('fixture-1'), []);
  } finally {
    person.role = 'manager';
    beforeWarehouseReply = null;
    requirements.length = before;
  }
});

test('signed-in manager roster and source access use direct reports and both permissions', async () => {
  const roster = await (await getTeam(request('/api/work-feed/team', 'fixture-1'))).json();
  assert.deepEqual(roster.people.map(person => person.id).sort(), [invoiceStaff, orderStaff, monitorOnly].sort());
  const invoiceAccess = await (await getTeam(request('/api/work-feed/team?user=' + invoiceStaff, 'fixture-1'))).json();
  assert.deepEqual(invoiceAccess.access.orderKeys, ['order_no_invoice']);
  const orderAccess = await (await getTeam(request('/api/work-feed/team?user=' + orderStaff, 'fixture-1'))).json();
  assert.deepEqual(orderAccess.access.orderKeys, ORDER_FEED_KEYS.slice(1));
  const save = await saveAssignments(request('/api/work-feed/assignments', 'fixture-1', { tasks: [] }));
  assert.equal(save.status, 403);
});

test('invoice cards distinguish missing, drafts, approvals, voids, and the actual paperwork mark', async () => {
  const response = await orderList('fixture-1', { feed_for: invoiceStaff });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Cache-Control'), /private, no-store/);
  const result = await response.json();
  assert.equal(result.source, source);
  assert(result.tasks.every(item => item.key.startsWith('order_no_invoice:')));
  assert.match(byRelease(result, '1002-9100', 'order_no_invoice').issue, /marks the customer paperwork complete/);
  assert.match(byRelease(result, '1002-9101', 'order_no_invoice').issue, /draft KTC invoice/);
  assert.match(byRelease(result, '1002-9101', 'order_no_invoice').steps[1], /existing draft/);
  assert.match(byRelease(result, '1002-9102', 'order_no_invoice').issue, /awaiting approval/);
  assert.match(byRelease(result, '1002-9103', 'order_no_invoice').issue, /cancelled or void/);
  assert(!byRelease(result, '1002-9108', 'order_no_invoice'), 'A current invoice linked by P.O./S.O. satisfies the task');
  assert(!result.tasks.some(item => ['1002-9107', '1002-9109', '1002-9110', '1002-9111', '1002-9112'].includes(item.target.release)));
  assert.doesNotMatch(JSON.stringify(result), /1234567|Fixture customer|"invoice_number"|"amount"/);
});

test('order management sees checklist and stage gaps, with unknown physical scan left open for review in Orders', async () => {
  const result = await (await orderList('fixture-1', { feed_for: orderStaff })).json();
  assert.deepEqual(result.taskKeys, ORDER_FEED_KEYS.slice(1));
  assert(!result.tasks.some(item => item.key.startsWith('order_no_invoice:')));
  const paperwork = byRelease(result, '1002-9100', 'order_paperwork');
  assert(paperwork);
  assert.doesNotMatch(paperwork.steps.join(' '), /KTC Invoice Created/);
  // Max 11 Dec (order-stages 6a + note 7): the load date has passed with Pre-load / Shipping In Process open → one urgent load-date item naming
  // the fields; the separate Pre-load item is not listed again for the same order
  assert(!byRelease(result, '1002-9104', 'order_preload'));
  const load = byRelease(result, '1002-9104', 'order_load_stage');
  assert.match(load.issue, /^Release 1002-9104 — load date \d+ \w{3} \d{4}, 12:00 PM has passed, and Pre-Load Ready and Shipping In Process are not completed: Pre-Load Ready — Deposit Received; Shipping In Process — .*Booking Number/);
  assert.equal(load.stuck, true);
  assert.match(load.steps.join(' '), /The load date has come: bring the order status up to date in Nextrade now\./);
  assert(byRelease(result, '1002-9105', 'order_scan_stage'));
  assert(!byRelease(result, '1002-9106', 'order_scan_stage'));
});

test('completion requires verified evidence for the same release and Warehouse copy', async () => {
  const correct = 'order_no_invoice:' + source + ':108:1002-9108';
  const unknown = 'order_no_invoice:' + source + ':107:1002-9107';
  const wrongSource = correct.replace(source, 'nextrade-live');
  const wrongRelease = correct.replace(/9108$/, '9100');
  const result = await (await orderList('fixture-2', { checks: [correct, unknown, wrongSource, wrongRelease] })).json();
  assert.deepEqual(result.resolved, [correct]);
  assert.equal((await orderList('fixture-2', { checks: [] })).status, 200);
});

test('current invoice with a blocking match warning remains open until the warning clears', () => {
  const key = 'order_no_invoice:' + source + ':200:1002-9200';
  const evaluation = { order: { id: 200, release_number: '1002-9200', status: 'shipped', shipped_date: day(-1) },
    items: [], invoice: { state: 'current', all: [{ id: 'issued' }], blocking_flags: [] } };
  const options = { source, taskKeys: ['order_no_invoice'], checks: [key], archived: () => false, invoiceReviewed: () => false };
  for (const flag of ['customer_mismatch', 'wave_sync_pending']) {
    evaluation.invoice.blocking_flags = [flag];
    const result = orderWorkFeed([evaluation], options);
    assert.equal(result.tasks.length, 1);
    assert.match(result.tasks[0].issue, /invoice match that needs review/);
    assert.deepEqual(result.resolved, []);
  }
  evaluation.invoice.blocking_flags = [];
  assert.deepEqual(orderWorkFeed([evaluation], options), { tasks: [], resolved: [key] });
});

test('explicit not-applicable checklist completion resolves, but untracked evidence does not', () => {
  const key = 'order_preload:' + source + ':201:1002-9201';
  const evaluation = { order: { id: 201, release_number: '1002-9201', status: 'preload', created_at: day(-1) },
    items: [{ key: 'booking_number', stage: 'preload', label: 'Booking number', applies: true, status: 'na' }],
    invoice: { state: 'awaiting' } };
  const options = { source, taskKeys: ['order_preload'], checks: [key], archived: () => false, invoiceReviewed: () => false };
  assert.deepEqual(orderWorkFeed([evaluation], options), { tasks: [], resolved: [key] });
  evaluation.items[0].status = 'untracked';
  assert.deepEqual(orderWorkFeed([evaluation], options), { tasks: [], resolved: [] });
});

test('warehouse outage, invoice page failure, unreadable history and in-flight scope withdrawal fail closed', async () => {
  try {
    failedWarehouse = true;
    assert.equal((await orderList('fixture-2')).status, 503);
    failedWarehouse = false;
    badInvoicePage = true;
    assert.equal((await orderList('fixture-2')).status, 503);
    badInvoicePage = false;
    failWindow = true;
    assert.equal((await orderList('fixture-2')).status, 503);
    failWindow = false;
    const subject = table.users.find(person => person.id === invoiceStaff);
    beforeWarehouseReply = () => { subject.reports_to = outsider; };
    assert.equal((await orderList('fixture-1', { feed_for: invoiceStaff })).status, 404);
    subject.reports_to = manager;
  } finally {
    failedWarehouse = badInvoicePage = failWindow = false;
    beforeWarehouseReply = null;
  }
});

test('manager activity uses the actual recorded actor, skips restricted rows, and gives no credit for Warehouse or Egypt readbacks', async () => {
  const auditDb = { from: () => ({ insert: async row => {
    table.hub_audit_log.push({ id: table.hub_audit_log.length + 1, at: day(-1), ...row });
  } }) };
  const wire = { task: 'wire_sign', record: 'wire-1' };
  const evidence = feedActivity(wire, 'wire_sign', 'wire-1', 'Wire checked', 'Signed', true);
  const restricted = { ...evidence, title: 'Restricted record', restricted: true };
  await audit(auditDb, invoiceStaff, 'wire_signed', 'wire_package', 'wire-1', {}, evidence);
  await audit(auditDb, invoiceStaff, 'wire_signed', 'wire_package', 'wire-3', {}, restricted);
  await audit(auditDb, outsider, 'wire_signed', 'wire_package', 'wire-1', {}, evidence);
  await audit(auditDb, null, 'wire_automatic', 'wire_package', 'wire-1', {}, evidence);
  assert.equal(feedWork({ key: 'invoice_bank:synthetic', target: { id: 'synthetic' } }), undefined);
  assert.equal(feedWork({ key: 'order_scan_stage:' + source + ':105:1002-9105', target: { id: 105 } }), undefined);
  assert.equal(table.hub_audit_log.at(-1).details.work_feed, undefined);
  assert.equal((await getActivity(request('/api/work-feed/activity?user=' + outsider, 'fixture-1'))).status, 404);
  const reply = await getActivity(request('/api/work-feed/activity?user=' + invoiceStaff, 'fixture-1'));
  assert.equal(reply.status, 200);
  const result = await reply.json();
  assert.deepEqual([result.completed, result.updated, result.rows.length], [1, 0, 1]);
});

// Max 10 Dec 2026: "The feeds — They need to have a button that will take me to the exact place where i can update or fix the issue."
test('each order item names the exact Nextrade section to fix it in (or opens the one draft / in-approval invoice); the report row says Now → Next', async () => {
  const page = 'https://qa.nextrade-staging.com/admin/orders/edit-order/';
  const staff = await (await orderList('fixture-1', { feed_for: orderStaff })).json();
  // Max 11 Dec (6b): a shipped order lists what is open in every stage from Shipping In Process through End Stage; Fix opens the earliest
  assert.deepEqual(byRelease(staff, '1002-9100', 'order_paperwork').fix,
    { kind: 'nextrade', href: page + '100#shipping_in_process_status_submission', section: 'shipping_in_process', label: 'Shipping In Process' });
  assert.match(byRelease(staff, '1002-9100', 'order_paperwork').issue, /^Release 1002-9100 shipped on \d+ \w{3} \d{4} — still open: Shipping In Process — .*Booking Number.*; Shipped — Items Shipped and Scanned Out; Post Load Documentation — .*KTC Report Sent.*; End Stage — .*Final Payment\.$/);
  assert.doesNotMatch(byRelease(staff, '1002-9100', 'order_paperwork').issue, /Customer Email and all paperwork completed/, 'done items are not listed');
  assert.match(byRelease(staff, '1002-9100', 'order_paperwork').steps[0], /^Press “Fix in Nextrade → Shipping In Process ↗”/);
  assert.match(byRelease(staff, '1002-9100', 'order_paperwork').steps[1], /^Fill in, section by section: .*KTC Report Sent.*Press Submit after each section\.$/);
  assert.equal(byRelease(staff, '1002-9104', 'order_load_stage').fix.href, page + '104#preload_status_submission', 'the earliest section with something missing');
  assert.equal(byRelease(staff, '1002-9105', 'order_scan_stage').fix.href, page + '105#shipped_status_submission');
  assert(staff.tasks.every(item => item.fix && item.fix.kind === 'nextrade' && item.fix.href.startsWith(page + item.target.id + '#')));
  const invoices = await (await orderList('fixture-1', { feed_for: invoiceStaff })).json();
  assert.deepEqual(byRelease(invoices, '1002-9101', 'order_no_invoice').fix, { kind: 'invoice', id: 'draft' });
  assert.deepEqual(byRelease(invoices, '1002-9102', 'order_no_invoice').fix, { kind: 'invoice', id: 'approval' });
  assert.match(byRelease(invoices, '1002-9101', 'order_no_invoice').steps[0], /Open the invoice →/);
  assert.equal(byRelease(invoices, '1002-9100', 'order_no_invoice').fix, null, 'no invoice yet: the Order report stays the way in');
  assert.equal(byRelease(invoices, '1002-9103', 'order_no_invoice').fix, null, 'only a void invoice: nothing to open');
  assert.doesNotMatch(JSON.stringify(invoices), /1234567|Fixture customer|"invoice_number"|"amount"/);
  const report = await (await POST(request('/api/accounting/order-monitor', 'fixture-6', { action: 'report' }))).json();
  const row = release => report.rows.find(item => item.release_number === release);
  assert.equal(row('1002-9100').next_move.now.label, 'Shipped');
  assert.equal(row('1002-9100').next_move.next.label, 'Post Load Documentation');
  assert.equal(row('1002-9104').next_move.next.label, 'Shipping In Process');
  assert(row('1002-9104').next_move.needs.some(item => item.key === 'booking_number' && item.state === 'missing' && item.section === 'shipping_in_process'));
  assert.equal(row('1002-9105').next_move.next.label, 'Shipped');
});

test('without a Nextrade address there is no Fix button (the Order report stays the way in); two drafts are not guessed between', () => {
  const evaluation = { order: { id: 300, release_number: '1002-9300', status: 'shipped', shipped_date: day(-1) },
    items: [{ key: 'ktc_report_sent', stage: 'post_loading_documentation', label: 'KTC Report Sent', applies: true, status: 'missing' }],
    invoice: { state: 'draft_only', all: [{ id: 'd1', approval_status: 'draft', record_status: 'active' }, { id: 'd2', approval_status: 'draft', record_status: 'active' }], blocking_flags: [] } };
  const options = { source, taskKeys: ['order_paperwork', 'order_no_invoice'], archived: () => false, invoiceReviewed: () => false };
  let result = orderWorkFeed([evaluation], options);
  assert.equal(result.tasks.find(item => item.key.startsWith('order_paperwork:')).fix, null);
  assert.match(result.tasks.find(item => item.key.startsWith('order_paperwork:')).steps[0], /^Open the Order report, then its Warehouse link\.$/);
  assert.equal(result.tasks.find(item => item.key.startsWith('order_no_invoice:')).fix, null);
  // a look-alike address (not a Nextrade order edit page) is never linked
  evaluation.links = { nextrade: 'javascript:alert(1)//admin/orders/edit-order/300' };
  result = orderWorkFeed([evaluation], options);
  assert.equal(result.tasks.find(item => item.key.startsWith('order_paperwork:')).fix, null);
  // a bonded Houston order: the 8 bonded details the Hub is not sent are named as a step
  evaluation.links = { nextrade: 'https://warehouse.example.test/admin/orders/edit-order/300' };
  evaluation.next_move = { next: { stage: 'post_loading_documentation' }, needs: [1, 2, 3, 4, 5, 6, 7, 8].map(n => ({ key: 'not_sent_' + n, state: 'not_sent' })) };
  const steps = orderWorkFeed([evaluation], options).tasks.find(item => item.key.startsWith('order_paperwork:')).steps;
  assert.match(steps[2], /Bonded Houston order: also check its 8 bonded details .* They are not sent to the Hub\./);
});

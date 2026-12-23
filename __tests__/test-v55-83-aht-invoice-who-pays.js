// Offline checks. Fake invoice/terms tables, real permission resolver, no SQL execution.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
require('sucrase/register');
const { FakeDb } = require('./fake-supabase');
const P = require('../src/lib/invoice-who-pays');
const { US_WAVE_BUSINESS_ID } = require('../src/lib/business-of');
const { buildFeed } = require('../src/lib/work-feed');
const { issuePlainTitle } = require('../src/lib/price-issue-notes');
const { whoPaysFlags } = require('../src/lib/shipping-bill-check');
const { setPermissionIdentityVerifierForTests } = require('../src/lib/server-permissions');
const actor = 'a1111111-1111-4111-8111-111111111111';
const db = new FakeDb({ pl_invoice_terms: [['invoice_id']] });
let caller = { userId: actor };
function stub(name, exports) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
stub('../src/lib/verified-caller', { verifiedCaller: async () => caller });
stub('../src/lib/no-store-db', { createNoStoreClient: () => db });
stub('@supabase/supabase-js', { createClient: () => db });
setPermissionIdentityVerifierForTests(async () => ({ profileId: actor }));
process.env.SUPABASE_SERVICE_ROLE_KEY = 'offline';
const post = require('../src/app/api/accounting/invoice-write/route').POST;
const feed = require('../src/app/api/work-feed/invoice-who-pays/route').POST;
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const answers = { customer_does_trucking: false, customer_does_freight: true,
  customer_does_trucking_answered: true, customer_does_freight_answered: true,
  trucking_cost_estimate: 100.25, freight_cost_estimate: null };
const terms = { action: 'set_shipping_terms', invoice_id: 'active', shipping_terms: 'CNF_SEPARATE',
  shipping_cost_estimate: 110, who_pays: answers };
function reset() {
  caller = { userId: actor }; db.fail = {};
  const invoice = { invoice_number: 'EXAMPLE', release_number: '1001-1234', wave_business_id: US_WAVE_BUSINESS_ID,
    invoice_date: '2026-12-01', created_at: '2026-11-16T12:00:00Z', approval_status: 'draft', record_status: 'active' };
  db.t = { users: [{ id: actor, role: 'staff' }], module_permissions: ['accounting.clickbooks.access', 'invoices.view', 'invoices.create']
    .map(module_name => ({ user_id: actor, module_name, has_access: true })),
    accounting_invoices: [{ ...invoice, id: 'active' }, { ...invoice, id: 'early', created_at: '2026-11-15' },
      { ...invoice, id: 'foreign', wave_business_id: 'other' }, { ...invoice, id: 'void', record_status: 'void' },
      { ...invoice, id: 'old', invoice_date: '2026-01-01' }],
    accounting_invoice_items: [{ invoice_id: 'active', description: 'Freight', quantity: 1, unit_price: 101 }],
    pl_invoice_terms: [], pl_release_part_estimates: [], hub_audit_log: [],
    app_settings: [{ value: { window: 'custom', customFrom: '2026-11-16' } }] };
}
async function call(handler, body, status) {
  const response = await handler(new Request('https://example.invalid/api', { method: 'POST',
    headers: { authorization: 'Bearer one.two.three' }, body: JSON.stringify(body) }));
  const result = await response.json();
  assert.equal(response.status, status, JSON.stringify(result));
  return result;
}
test('false defaults are unanswered, true switches remain authoritative and estimates never imply a payer', () => {
  assert.equal(P.payerOf({ customer_does_freight: true }, 'freight'), 'customer');
  assert.equal(P.payerOf({ customer_does_trucking: false, trucking_cost_estimate: 30 }, 'trucking'), null);
  assert.equal(P.payerOf(answers, 'trucking'), 'ktc');
  assert.equal(P.checkWhoPays({}).ok, false);
  assert.equal(P.checkWhoPays({}, true).ok, true);
  for (const invalid of [-1, false, '1e3', '1.234', '1,2', NaN, Infinity, [], {}]) {
    assert.equal(P.checkWhoPays({ ...answers, trucking_cost_estimate: invalid }).ok, false);
  }
  assert.equal(P.checkWhoPays({ ...answers, freight_cost_estimate: 10 }).ok, false);
  assert.equal(P.ktcShippingCostText({ ...answers, customer_does_freight: false, freight_cost_estimate: '1,000.50' }), '1100.75');
  const zero = P.checkWhoPays({ ...answers, trucking_cost_estimate: 0 });
  assert.ok(P.whoPaysTermsProblem('CNF_INCLUDED', zero).block);
  assert.ok(P.whoPaysTermsProblem('EXW', zero).warn);
  assert.equal(P.actualShippingCost(20, [{ part: 'bond', amount: 20 }, { part: 'freight', amount: 30 }, { part: 'other', amount: 3 }]), 33);
});
test('ordinary invoice terms save both switches and both estimates together, under the current role and revision', async () => {
  reset();
  assert.equal((await call(post, { action: 'who_pays_ready' }, 200)).ready, true);
  await call(post, { ...terms, who_pays: undefined }, 400);
  await call(post, { ...terms, who_pays: { ...answers, trucking_cost_estimate: 0 } }, 400);
  assert.equal(db.t.pl_invoice_terms.length, 0);
  const saved = await call(post, terms, 200);
  assert.equal(saved.who_pays_saved, true);
  assert.equal(saved.saved.shipping_cost_estimate, 100.25);
  assert.deepEqual(P.payerFields(saved.saved), answers);
  const opened = await call(post, { action: 'get_shipping_terms', invoice_id: 'active' }, 200);
  assert.deepEqual(opened.who_pays, answers);
  await call(post, { action: 'set_customer_does', invoice_id: 'active', part: 'trucking', value: true }, 409);
  await call(post, { ...terms, expected_updated_at: 'stale' }, 409);
  const exw = await call(post, { ...terms, shipping_terms: 'EXW', expected_updated_at: opened.shipping_updated_at,
    who_pays: { customer_does_trucking: true, customer_does_freight: true } }, 200);
  assert.equal(exw.saved.shipping_cost_estimate, null);
  assert.equal(exw.saved.trucking_cost_estimate, null);
  db.t.accounting_invoices[0].approval_status = 'approved';
  await call(post, terms, 403);
});
test('markup protects actual costs even when KTC estimates and the submitted aggregate are lower', async () => {
  reset();
  db.t.pl_release_part_estimates = ['trucking', 'freight', 'other', 'bond'].map((part, index) =>
    ({ release_key: '10011234', part, amount: [100, 20, 5, 30][index] }));
  assert.equal((await call(post, { ...terms, shipping_cost_estimate: 1 }, 400)).code, 'markup_note_needed');
  const saved = await call(post, { ...terms, shipping_cost_estimate: 1, markup_override_note: 'Agreed shipping allowance' }, 200);
  assert.equal(saved.saved.shipping_cost_estimate, 125);
  assert.equal(saved.saved.trucking_cost_estimate, 100.25);
});
test('work feed respects US scope, date, status, history, access and failed reads', async () => {
  reset();
  const result = await call(feed, {}, 200);
  assert.equal(result.checked, 1);
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].key, 'invoice_who_pays:active');
  assert.deepEqual(result.tasks[0].fix, { kind: 'invoice', id: 'active', focus: 'shipping' });
  assert.equal(buildFeed({ whoPaysTasks: result.tasks }).groups[0].key, 'invoice_who_pays');
  await call(post, terms, 200);
  assert.deepEqual((await call(feed, {}, 200)).tasks, []);
  db.fail.pl_invoice_terms = { select: 'unavailable' };
  await call(feed, {}, 503);
  db.t.module_permissions.pop();
  await call(feed, {}, 403);
  caller = { error: 'Sign in', status: 401 };
  await call(feed, {}, 401);
});
test('outbound validation warning is non-blocking and relevant to the bill part only', async () => {
  reset();
  db.t.pl_invoice_terms = [{ invoice_id: 'active', customer_does_freight: true, shipping_terms: 'EXW' }];
  const releases = [{ key: '10011234' }];
  const warehouse = [{ release_key: '10011234', invoice_matches: [{ id: 'active' }, { id: 'foreign' }, { id: 'void' }] }];
  const check = (bill_type, shipment_direction) => whoPaysFlags(db, { bill_type, shipment_direction }, releases, warehouse);
  assert.deepEqual(await check('shipping', 'outbound'), []);
  assert.deepEqual(await check('trucking', 'inbound'), []);
  const flags = await check('trucking', 'outbound');
  assert.equal(flags.length, 1);
  assert.equal(flags[0].blocking, false);
  assert.match(issuePlainTitle(flags[0]), /trucking/);
});
test('SQL draft preserves old routines and verifies actual vs estimated totals in both wrappers (static only)', () => {
  const sql = read('sql/v55-83-AHT-invoice-who-pays.sql');
  assert.doesNotMatch(sql, /\b(?:drop|truncate|delete)\b|(?:trucking|freight)_paid_by/i);
  assert.equal((sql.match(/perform public\.apply_invoice_payers_1\(/g) || []).length, 2);
  assert.match(sql, /actual is null and submitted is distinct from total/);
  assert.match(sql, /actual is not null and submitted<actual/);
  assert.match(sql, /prior_status is distinct from 'confirmed'/);
  assert.equal((sql.match(/from public,anon,authenticated/g) || []).length, 3);
  assert.equal((sql.match(/to service_role/g) || []).length, 3);
});

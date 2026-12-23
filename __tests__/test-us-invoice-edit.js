const assert = require('node:assert/strict');
require('sucrase/register');

const { FakeDb } = require('./fake-supabase');
const { US_WAVE_BUSINESS_ID, US_INVOICE_EDIT_PERMISSION } = require('../src/lib/business-of');

const actor = 'editor';
const revision = '2026-11-27T00:00:00+00:00';
const makeInvoice = (id, business, currency) => ({
  id, wave_business_id: business, currency, release_number: '1001-1587', approval_status: 'approved', updated_at: revision,
});
const db = new FakeDb();
db.t = {
  users: [{ id: actor, role: 'team' }],
  module_permissions: [{ user_id: actor, module_name: 'invoice.view', has_access: true }],
  accounting_invoices: [
    makeInvoice('us', US_WAVE_BUSINESS_ID, 'USD'),
    makeInvoice('egypt', 'egypt-business', 'USD'),
    makeInvoice('egp', US_WAVE_BUSINESS_ID, 'EGP'),
    makeInvoice('untagged', null, 'USD'),
  ],
  accounting_invoice_items: [{ id: 'freight', invoice_id: 'us', description: 'Freight', quantity: 1, unit_price: 20 }],
  pl_invoice_terms: [],
  pl_release_part_estimates: [],
};
const calls = [];
db.rpc = async (name, args) => { calls.push({ name, args }); return { error: null }; };
let who = { userId: actor };
function stub(modulePath, exports) {
  const id = require.resolve(modulePath);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
stub('../src/lib/verified-caller', { verifiedCaller: async () => who });
stub('@supabase/supabase-js', { createClient: () => db });
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
const { POST } = require('../src/app/api/accounting/invoice-write/route');
const items = [
  { id: 'freight', description: 'Freight', quantity: 1, unit_price: 20 },
  { description: 'Goods', quantity: 2, unit_price: 50 },
];
async function post(overrides) {
  const request = new Request('http://localhost/api/accounting/invoice-write', {
    method: 'POST',
    body: JSON.stringify({
      action: 'edit_us_invoice', invoice_id: 'us', expected_updated_at: revision,
      reason: 'Customer correction', items, ...overrides,
    }),
  });
  return POST(request);
}

async function main() {
  assert.equal((await post({ user_id: 'super-admin' })).status, 403);
  db.t.module_permissions.push({ user_id: actor, module_name: US_INVOICE_EDIT_PERMISSION, has_access: true });
  for (const invoice_id of ['egypt', 'egp', 'untagged']) {
    assert.equal((await post({ invoice_id })).status, 403);
  }
  assert.equal((await post({ action: 'reopen' })).status, 403);
  assert.equal((await post({ action: 'set_approval', status: 'approved' })).status, 403);
  assert.equal((await post({ expected_updated_at: 'stale' })).status, 409);
  assert.equal((await post({ reason: '' })).status, 400);
  assert.equal((await post({ invoice_date: '2026-02-30' })).status, 400);
  assert.equal((await post({ items: [{ ...items[0], id: 'other-invoice-line' }] })).status, 400);
  assert.equal(calls.length, 0);

  const saved = await post({
    invoice_number: 'AMERICA 1752', invoice_date: '2026-06-18', release_number: '1001-1587',
    accounting_customer_id: '11111111-1111-1111-1111-111111111111', due_date: '2026-06-28',
    items: [{ ...items[0], unit_price: '5426.50', wave_product_id: 'freight-product' }, items[1]],
  });
  assert.deepEqual(await saved.json(), { ok: true, reopened: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'hub_edit_us_invoice');
  assert.equal(calls[0].args.p_actor, actor);
  assert.equal(calls[0].args.p_invoice, 'us');
  assert.equal(calls[0].args.p_due, '2026-06-28');
  assert.equal(calls[0].args.p_items[0].unit_price, 5426.5);
  assert.equal(calls[0].args.p_items[0].wave_product_id, 'freight-product');
  assert.equal(calls[0].args.p_details.invoice_number, 'AMERICA 1752');
  assert.equal(calls[0].args.p_details.invoice_date, '2026-06-18');
  assert.equal(calls[0].args.p_details.accounting_customer_id, '11111111-1111-1111-1111-111111111111');

  assert.equal((await post({ items: [items[1]] })).status, 200);
  assert.equal((await post({ items: [...items, { description: 'Shipping costs', quantity: 1, unit_price: 10 }] })).status, 200);
  assert.equal(calls[1].args.p_items.length, 1);
  assert.equal(calls[2].args.p_items.length, 3);

  db.t.pl_invoice_terms.push({ invoice_id: 'us', shipping_terms: 'CNF_SEPARATE', shipping_cost_estimate: 100, updated_at: revision });
  db.t.pl_release_part_estimates.push(
    { release_key: '10011587', part: 'freight', amount: 90 },
    { release_key: '10011587', part: 'trucking', amount: 10 },
  );
  const revisedFreight = [{ ...items[0], unit_price: 106 }, items[1]];
  const missingNote = await post({ items: revisedFreight, reason: 'Approval reason alone is insufficient' });
  assert.equal(missingNote.status, 400);
  assert.equal((await missingNote.json()).code, 'markup_note_needed');
  assert.equal((await post({ shipping: { terms: 'CNF_INCLUDED', cost: 120, expected_updated_at: 'stale' } })).status, 409);
  assert.equal(calls.length, 3);
  assert.equal((await post({ items: revisedFreight, markup_override_note: 'Price agreed with customer' })).status, 200);
  assert.equal(calls[3].args.p_details.shipping_override.shipping_charged, 106);
  assert.equal(calls[3].args.p_details.shipping_override.minimum_required, 107);
  assert.equal((await post({ shipping: { terms: 'CNF_INCLUDED', cost: 120, expected_updated_at: revision } })).status, 400);
  const who_pays = { customer_does_trucking: true, customer_does_freight: false,
    customer_does_trucking_answered: true, customer_does_freight_answered: true,
    trucking_cost_estimate: null, freight_cost_estimate: 120 };
  assert.equal((await post({ shipping: { terms: 'CNF_INCLUDED', cost: 120, expected_updated_at: revision, who_pays } })).status, 200);
  assert.equal(calls[4].name, 'hub_edit_us_invoice_shipping_1');
  assert.deepEqual(calls[4].args.p_details.shipping, { shipping_terms: 'CNF_INCLUDED', shipping_cost_estimate: 120, ...who_pays });

  who = { error: 'Sign in again.', status: 401 };
  assert.equal((await post()).status, 401);
  assert.equal(calls.length, 5);
  console.log('U.S. invoice edit, shipping and permission checks passed');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });

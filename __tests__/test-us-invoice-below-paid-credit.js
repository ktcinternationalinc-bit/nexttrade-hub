// Max 10 Dec 2026 — "This is acceptable, and the remaining amount will be a credit to the customer."
// Route checks for lowering a U.S. invoice below what is already paid (invoice-write edit_us_invoice):
// - without a credit reason the old database function runs and a "below paid" refusal comes back with the figures
//   (paid / new total / extra) and whether this person may move the extra to a credit;
// - with a credit reason the new function hub_edit_us_invoice_v2 runs, only for people with "Payments: Match";
// - a missing database update says so in plain words and changes nothing.
// Synthetic data only (the repo is public).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('sucrase/register');

const { FakeDb } = require('./fake-supabase');
const { US_WAVE_BUSINESS_ID, US_INVOICE_EDIT_PERMISSION } = require('../src/lib/business-of');

const actor = 'editor';
const revision = '2026-12-10T00:00:00+00:00';
const db = new FakeDb();
db.t = {
  users: [{ id: actor, role: 'team' }, { id: 'boss', role: 'super_admin' }],
  module_permissions: [
    { user_id: actor, module_name: 'invoice.view', has_access: true },
    { user_id: actor, module_name: US_INVOICE_EDIT_PERMISSION, has_access: true },
  ],
  accounting_invoices: [{
    id: 'us', wave_business_id: US_WAVE_BUSINESS_ID, currency: 'USD', release_number: null,
    approval_status: 'draft', updated_at: revision, wave_imported_paid: 100,
  }],
  accounting_invoice_items: [
    { id: 'goods', invoice_id: 'us', description: 'Test goods', quantity: 1234, unit_price: 1.2 },
    { id: 'extra', invoice_id: 'us', description: 'Test handling', quantity: 1, unit_price: 100 },
  ],
  accounting_invoice_payments: [
    { id: 'p1', accounting_invoice_id: 'us', amount: 1400.10, voided: false, sync_status: 'pending_wave_sync' },
    { id: 'p2', accounting_invoice_id: 'us', amount: 999, voided: true, sync_status: 'void' },
    { id: 'p3', accounting_invoice_id: 'us', amount: 55, voided: false, sync_status: 'reversed' },
    { id: 'p4', accounting_invoice_id: 'other', amount: 77, voided: false, sync_status: 'pending_wave_sync' },
  ],
  pl_invoice_terms: [],
  pl_release_part_estimates: [],
};
const PAID = 1500.10; // 100 imported from Wave + 1,400.10 Hub payment (voided / reversed / other invoice not counted)
const calls = [];
let v2Missing = false;
let v2Refusal = null;
db.rpc = async (name, args) => {
  calls.push({ name, args });
  const total = args.p_items.reduce((sum, line) => sum + Math.round(line.quantity * line.unit_price * 100) / 100, 0);
  if (name === 'hub_edit_us_invoice') {
    if (total < PAID - 0.0001) return { error: { code: 'P0001', message: 'The new invoice total is below the amount already paid.' }, data: null };
    return { error: null, data: null };
  }
  if (name === 'hub_edit_us_invoice_v2') {
    if (v2Missing) return { error: { code: 'PGRST202', message: 'Could not find the function' }, data: null };
    if (v2Refusal) return { error: { code: 'P0001', message: v2Refusal }, data: null };
    const extra = Math.round((PAID - total) * 100) / 100;
    return { error: null, data: { credit_total: extra, credits: [{ payment_id: 'p1', moved_to_credit: extra }], paid: PAID - extra, total } };
  }
  return { error: { message: 'no rpc ' + name }, data: null };
};
let who = { userId: actor };
function stub(modulePath, exports) {
  const id = require.resolve(modulePath);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
stub('../src/lib/verified-caller', { verifiedCaller: async () => who });
stub('@supabase/supabase-js', { createClient: () => db });
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
const { POST } = require('../src/app/api/accounting/invoice-write/route');

// 1,234 x 0.99 = 1,221.66 (float 1221.6599...) + 100 = 1,321.66 -> extra 178.44
const lowered = [
  { id: 'goods', description: 'Test goods', quantity: '1234', unit_price: '0.99' },
  { id: 'extra', description: 'Test handling', quantity: 1, unit_price: 100 },
];
async function post(overrides) {
  const request = new Request('http://localhost/api/accounting/invoice-write', {
    method: 'POST',
    body: JSON.stringify({ action: 'edit_us_invoice', invoice_id: 'us', expected_updated_at: revision, items: lowered, ...overrides }),
  });
  const res = await POST(request);
  return { status: res.status, json: await res.json() };
}

async function main() {
  // 1. no credit reason: the old function refuses; the route answers with the figures, no credit access yet
  let r = await post();
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'below_paid');
  assert.equal(r.json.paid, 1500.1);
  assert.equal(r.json.total, 1321.66);
  assert.equal(r.json.extra, 178.44);
  assert.equal(r.json.may_credit, false);
  assert.match(r.json.error, /Payments: Match/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'hub_edit_us_invoice');

  // 2. a credit reason without "Payments: Match" is refused before any database change
  r = await post({ credit_reason: 'Short shipped', credit_expected: 178.44 });
  assert.equal(r.status, 403);
  assert.match(r.json.error, /Nothing was changed/);
  assert.equal(calls.length, 1);

  db.t.module_permissions.push({ user_id: actor, module_name: 'payments.match', has_access: true });

  // 3. with the access, the "below paid" answer says to type the reason in the credit box
  r = await post();
  assert.equal(r.status, 409);
  assert.equal(r.json.may_credit, true);
  assert.match(r.json.error, /yellow credit box/);
  assert.equal(calls.length, 2);

  // 4. a credit reason needs the amount the screen showed, and at most 500 characters
  assert.equal((await post({ credit_reason: 'Short shipped' })).status, 400);
  assert.equal((await post({ credit_reason: 'Short shipped', credit_expected: 0 })).status, 400);
  assert.equal((await post({ credit_reason: 'Short shipped', credit_expected: 'abc' })).status, 400);
  assert.equal((await post({ credit_reason: 'x'.repeat(501), credit_expected: 178.44 })).status, 400);
  assert.equal(calls.length, 2);

  // 5. the credit save: the new function, the same arguments as before plus the reason and the amount
  r = await post({ credit_reason: '  Short   shipped,\n price corrected  ', credit_expected: 178.44, notes: 'n', due_date: '2026-12-31' });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.reopened, false);
  assert.equal(r.json.credit.credit_total, 178.44);
  const c = calls[2];
  assert.equal(c.name, 'hub_edit_us_invoice_v2');
  assert.equal(c.args.p_credit_reason, 'Short shipped, price corrected');
  assert.equal(c.args.p_credit_expected, 178.44);
  assert.equal(c.args.p_actor, actor);
  assert.equal(c.args.p_invoice, 'us');
  assert.equal(c.args.p_expected, revision);
  assert.equal(c.args.p_due, '2026-12-31');
  assert.equal(c.args.p_notes, 'n');
  assert.equal(c.args.p_items.length, 2);
  assert.equal(c.args.p_items[0].unit_price, 0.99);
  assert.equal(c.args.p_original.length, 2);

  // 5b. the screen showed an older extra (a payment changed since the list loaded): fresh figures back, nothing written
  const callsBefore = calls.length;
  r = await post({ credit_reason: 'Short shipped', credit_expected: 100 });
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'below_paid');
  assert.equal(r.json.extra, 178.44);
  assert.match(r.json.error, /changed while you were editing/);
  assert.match(r.json.error, /Nothing was changed/);
  assert.equal(calls.length, callsBefore);
  // 5c. what is paid cannot be read: refused, nothing written
  db.fail.accounting_invoice_payments = { select: 'read failed' };
  r = await post({ credit_reason: 'Short shipped', credit_expected: 178.44 });
  assert.equal(r.status, 503);
  assert.equal(calls.length, callsBefore);
  delete db.fail.accounting_invoice_payments;

  // 6. the database update not installed yet: plain words, nothing changed
  v2Missing = true;
  r = await post({ credit_reason: 'Short shipped', credit_expected: 178.44 });
  assert.equal(r.status, 503);
  assert.match(r.json.error, /v55-83-invoice-below-paid-credit\.sql/);
  assert.match(r.json.error, /Nothing was changed/);
  v2Missing = false;

  // 7. a refusal from the database (for example a payment already in Wave) comes back word for word
  v2Refusal = 'Wave still shows the old payment (100.00) on this invoice. Nothing was changed.';
  r = await post({ credit_reason: 'Short shipped', credit_expected: 178.44 });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, v2Refusal);
  v2Refusal = null;

  // 8. an ordinary edit (not below paid) still uses the old function and answers exactly as before
  r = await post({ items: [{ id: 'goods', description: 'Test goods', quantity: 1234, unit_price: 1.2 }, lowered[1]] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, reopened: false });
  assert.equal(calls[calls.length - 1].name, 'hub_edit_us_invoice');

  // 9. the super admin may move the extra to a credit without separate switches
  who = { userId: 'boss' };
  r = await post({ credit_reason: 'Price corrected', credit_expected: 178.44 });
  assert.equal(r.status, 200);
  assert.equal(calls[calls.length - 1].name, 'hub_edit_us_invoice_v2');
  assert.equal(calls[calls.length - 1].args.p_actor, 'boss');

  // 10. not signed in: refused before anything
  const before = calls.length;
  who = { error: 'Sign in again.', status: 401 };
  assert.equal((await post({ credit_reason: 'Price corrected', credit_expected: 178.44 })).status, 401);
  assert.equal(calls.length, before);

  // 11. the invoice editor screen (source checks): the paid figure is read by invoice id (the old bug read it by the
  // whole invoice object, so paid was always 0), the credit box and its reason are there, and the import it uses exists
  const ui = fs.readFileSync(path.join(__dirname, '../src/components/AccountingInvoicesTab.jsx'), 'utf8');
  assert.equal(ui.includes('Number(hubPaidMap[editing])'), false);
  assert.match(ui, /realPaid = \(editing && editing !== 'new'\) \? roundMoney\(\(Number\(editing\.wave_imported_paid\) \|\| 0\) \+ \(Number\(hubPaidMap\[editing\.id\]\) \|\| 0\)\)/);
  assert.match(ui, /import \{ canViewInvoices, canCreateInvoice, canApproveInvoices, canMatchPayments \} from '\.\.\/lib\/bank-permissions'/);
  assert.equal(typeof require('../src/lib/bank-permissions').canMatchPayments, 'function');
  assert.match(ui, /id="nt-credit-box"/);
  assert.match(ui, /credit_reason: credit \? credit\.reason : null, credit_expected: credit \? credit\.expected : null/);
  assert.match(ui, /j\.code === 'below_paid'\) setServerCredit/);
  console.log('U.S. invoice below-paid credit route checks passed');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });

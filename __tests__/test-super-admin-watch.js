// Super-admin watch (Max 4 Dec 2026): /watch — bills the Hub / AI flagged at ANY time and what was paid on them (3rd audit),
// plus findings that are out of normal for a customer / vendor. This test proves:
//  - a price flag seen at import is still found after a re-check turned the bill "ok" (the first look is never lost);
//  - paid / part paid / unpaid come from non-voided payments; deleted / void bills are left out;
//  - every finding rule fires on a planted case and stays quiet on normal data;
//  - bank numbers never leave the rules except as the last 4 digits;
//  - the route is super-admin only, fails closed when the role cannot be read, and writes nothing.
// Node only: no network, credentials or database. Run: node __tests__/test-super-admin-watch.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('sucrase/register');
const root = path.resolve(__dirname, '..');
const W = require('../src/lib/super-admin-watch');

let passed = 0, failed = 0;
function test(name, run) {
  try { run(); passed++; console.log('PASS ' + name); }
  catch (error) { failed++; console.error('FAIL ' + name + '\n' + error.stack); }
}
const kinds = (list, area) => list.filter(f => !area || f.area === area).map(f => f.kind);

// ---------- bills
const bills = [
  { id: 1, vendor_name: 'Kronos', bill_number: 'K-1', bill_date: '2026-10-01', total_amount: 1000, record_status: 'active', validation_status: 'validated', validated_by: 'u1', price_check_status: 'ok' },
  { id: 2, vendor_name: 'AMB', bill_number: 'A-1', bill_date: '2026-10-02', total_amount: 500, record_status: 'active', validation_status: 'validated', price_check_status: 'flagged', price_check: { flags: [{ text: 'Rate $0.05/lb, rule says $0.02/lb' }] }, price_resolved_note: 'Extra pallet, agreed by phone', price_resolved_by: 'u2' },
  { id: 3, vendor_name: 'Clean Co', bill_number: 'C-1', bill_date: '2026-10-03', total_amount: 300, record_status: 'active', validation_status: 'validated', price_check_status: 'ok' },
  { id: 4, vendor_name: 'Gone', bill_number: 'G-1', bill_date: '2026-10-04', total_amount: 100, record_status: 'deleted', price_check_status: 'flagged' },
  { id: 5, vendor_name: 'Dup Vendor', bill_number: 'D-1', bill_date: '2026-10-05', total_amount: 700, record_status: 'active', validation_status: 'open', price_check_status: 'ok' }
];
const events = [
  { bill_id: 1, kind: 'file_ingested', created_at: '2026-10-01T10:00:00Z', details: { price_check: 'flagged', price_flags: ['Freight $0.04/lb vs rule $0.02/lb'], duplicate_warning: null, reader_flags: [] } },
  { bill_id: 3, kind: 'file_ingested', created_at: '2026-10-03T10:00:00Z', details: { price_check: 'ok', price_flags: [], duplicate_warning: null, reader_flags: [] } },
  { bill_id: 5, kind: 'file_ingested', created_at: '2026-10-05T10:00:00Z', details: { price_check: 'ok', duplicate_warning: 'Same vendor and amount as bill D-0', reader_flags: ['page 2 unreadable'] } }
];
const payments = [
  { bill_id: 1, amount: 1000, paid_date: '2026-10-20' },
  { bill_id: 2, amount: 200, paid_date: '2026-10-21' },
  { bill_id: 2, amount: 300, paid_date: '2026-10-22', voided: true },
  { bill_id: 3, amount: 300, paid_date: '2026-10-23' }
];
const audits = [{ action: 'bill_price_resolution_cleared', entity_id: '2', actor_id: 'u3', created_at: '2026-10-10T00:00:00Z', details: { old_note: 'first answer', old_flags: ['old problem'] } }];
const input = { bills, events, payments, audits, userNames: { u1: 'Ana', u2: 'Ben', u3: 'Cy' } };

test('a price flag at import is still found after a re-check says ok', () => {
  const rows = W.flaggedBillRows(input);
  const b1 = rows.find(r => r.id === 1);
  assert.ok(b1, 'bill 1 listed');
  assert.equal(b1.price_flag_ever, true);
  assert.deepEqual(b1.kinds, ['price_at_import']);
  assert.match(b1.flags[0].detail, /0\.04/);
  assert.equal(b1.pay_state, 'paid');
  assert.equal(b1.validated_by_name, 'Ana');
});
test('flag now + person resolution + cleared resolution all kept, voided payment ignored', () => {
  const b2 = W.flaggedBillRows(input).find(r => r.id === 2);
  assert.deepEqual(b2.kinds.sort(), ['price_now', 'price_resolution_cleared', 'price_resolved']);
  assert.equal(b2.paid, 200);
  assert.equal(b2.pay_state, 'part_paid');
  assert.equal(b2.flags.find(f => f.kind === 'price_resolved').by_name, 'Ben');
  assert.match(b2.flags.find(f => f.kind === 'price_resolution_cleared').detail, /first answer/);
});
test('never-flagged bills and deleted bills are left out; non-price flags listed but not price', () => {
  const rows = W.flaggedBillRows(input);
  assert.equal(rows.some(r => r.id === 3), false);
  assert.equal(rows.some(r => r.id === 4), false);
  const b5 = rows.find(r => r.id === 5);
  assert.deepEqual(b5.kinds.sort(), ['duplicate_warning', 'reader_problem']);
  assert.equal(b5.price_flag_ever, false);
  assert.equal(b5.pay_state, 'unpaid');
});

test('bill rules: overpaid, paid without validation, same amount twice, dismissed pair stays quiet', () => {
  const b = [
    { id: 10, vendor_name: 'V', bill_number: '1', bill_date: '2026-09-01', total_amount: 100, record_status: 'active', validation_status: 'validated' },
    { id: 11, vendor_name: 'V', bill_number: '2', bill_date: '2026-09-10', total_amount: 100, record_status: 'active', validation_status: 'validated' },
    { id: 12, vendor_name: 'W', bill_number: '9', bill_date: '2026-09-01', total_amount: 50, record_status: 'active', validation_status: 'open' },
    { id: 13, vendor_name: 'X', bill_number: '1', bill_date: '2026-09-01', total_amount: 80, record_status: 'active', validation_status: 'validated' },
    { id: 14, vendor_name: 'X', bill_number: '2', bill_date: '2026-09-05', total_amount: 80, record_status: 'active', validation_status: 'validated' }
  ];
  const p = [{ bill_id: 10, amount: 150, paid_date: '2026-09-15' }, { bill_id: 12, amount: 50, paid_date: '2026-09-15' }];
  const ev = [{ bill_id: 13, kind: 'dup_dismissed', details: { other_id: 14 } }];
  const f = W.billFindings({ bills: b, payments: p, events: ev });
  assert.ok(f.some(x => x.kind === 'overpaid' && x.id === 10 && x.severity === 'high'));
  assert.ok(f.some(x => x.kind === 'paid_unvalidated' && x.id === 12));
  assert.ok(f.some(x => x.kind === 'same_amount' && x.id === 11));
  assert.equal(f.some(x => x.kind === 'same_amount' && (x.id === 13 || x.id === 14)), false, 'dismissed pair stays quiet');
});
test('vendor amount far above its usual is found; normal amounts are quiet', () => {
  const b = [100, 110, 95, 105, 100, 900].map((t, i) => ({ id: 20 + i, vendor_name: 'Steady', bill_number: 'S' + i, bill_date: '2026-0' + (i + 1) + '-01', total_amount: t, record_status: 'active', validation_status: 'validated' }));
  const f = W.billFindings({ bills: b, payments: [], events: [] }).filter(x => x.kind === 'amount_high');
  assert.equal(f.length, 1);
  assert.equal(f[0].id, 25);
  assert.equal(f[0].severity, 'high');
});

// ---------- US invoices
const custs = [{ id: 'c1', company_name: 'Acme Paper' }, { id: 'c2', company_name: 'Beta Foil' }];
function inv(id, cust, date, total, extra) { return Object.assign({ id, accounting_customer_id: cust, invoice_number: 'INV-' + id, invoice_date: date, total_amount: total, amount_paid: total, record_status: 'active', release_number: '1002-' + id }, extra || {}); }
const BANK = 'BANK: CHASE ACCOUNT#: 111222333 ACH/Deposit ROUTING#: 021000999 For wire transfers, please use routing number 021000888.';
const invoices = [
  inv(1, 'c1', '2026-01-05', 10000, { terms: BANK }), inv(2, 'c1', '2026-02-05', 11000, { terms: BANK }), inv(3, 'c1', '2026-03-05', 9500, { terms: BANK }),
  inv(4, 'c1', '2026-04-05', 10500, { terms: BANK }), inv(5, 'c1', '2026-05-05', 70000, { terms: BANK }),
  inv(6, 'c1', '2026-06-05', 10000, { terms: 'BANK: OTHER ACCOUNT#: 999888777666 ROUTING#: 026009593', amount_paid: 12000 }),
  inv(7, 'c2', '2026-06-01', 5000), inv(8, 'c2', '2026-06-04', 5000),
  inv(9, 'c2', '2026-07-01', 0),
  inv(99, 'c1', '2026-07-01', 1, { record_status: 'void' })
];
const items = [
  { invoice_id: 1, description: 'Kraft paper rolls 40000 lb', quantity: 1000, unit_price: 10, line_total: 10000 },
  { invoice_id: 2, description: 'Kraft paper rolls 44000 lb', quantity: 1100, unit_price: 10, line_total: 11000 },
  { invoice_id: 3, description: 'Kraft paper rolls 38000 lb', quantity: 950, unit_price: 10, line_total: 9500 },
  { invoice_id: 4, description: 'Kraft paper rolls 42000 lb', quantity: 1050, unit_price: 10, line_total: 10500 },
  { invoice_id: 6, description: 'Kraft paper rolls 50000 lb', quantity: 2500, unit_price: 3, line_total: 7500 }
];
const fi = W.invoiceFindings({ invoices, items, customers: custs });

test('invoice far above the customer usual is found (5 invoices, 1 outlier)', () => {
  const f = fi.filter(x => x.kind === 'amount_high');
  assert.deepEqual(f.map(x => x.id), [5]);
  assert.equal(f[0].who, 'Acme Paper');
});
test('same customer, same amount 3 days apart → possible double invoice', () => {
  assert.ok(fi.some(x => x.kind === 'same_amount' && x.id === 8));
});
test('overpaid, zero total, lines ≠ total, price far below usual (high)', () => {
  assert.ok(fi.some(x => x.kind === 'overpaid' && x.id === 6));
  assert.ok(fi.some(x => x.kind === 'zero_total' && x.id === 9));
  assert.ok(fi.some(x => x.kind === 'lines_vs_total' && x.id === 6));
  const low = fi.find(x => x.kind === 'price_low' && x.id === 6);
  assert.ok(low, 'selling at $3 vs a usual $10 is found');
  assert.equal(low.severity, 'high');
});
test('void invoices are never looked at', () => {
  assert.equal(fi.some(x => x.id === 99), false);
});
test('bank details seen on only 1-2 invoices are flagged HIGH, and only the last 4 digits ever show', () => {
  const f = fi.filter(x => x.kind === 'bank_details');
  assert.deepEqual(f.map(x => x.id), [6]);
  assert.equal(f[0].severity, 'high');
  const all = JSON.stringify(fi);
  assert.equal(all.includes('999888777666'), false, 'full account number never in the output');
  assert.equal(all.includes('111222333'), false);
  assert.match(f[0].detail, /…7666/);
  assert.match(f[0].detail, /…9593/);
});
test('bankNumbersIn reads the Hub invoice footer shape (with line breaks)', () => {
  const r = W.bankNumbersIn('ACCOUNT#:\n693800000\nACH/Deposit ROUTING#: 021200000\nFor wire transfers, please use routing number 021000021.');
  assert.deepEqual(r.accounts, ['693800000']);
  assert.deepEqual(r.routings.sort(), ['021000021', '021200000']);
});
test('normal invoices produce no findings', () => {
  const calm = [1, 2, 3, 4, 5, 6].map(i => inv(i, 'c1', '2026-0' + i + '-10', 10000 + i * 100, { terms: BANK }));
  assert.deepEqual(W.invoiceFindings({ invoices: calm, items: [], customers: custs }), []);
});

// ---------- Egypt
test('Egypt: only extreme amounts and duplicates, by customer', () => {
  const eg = [10, 12, 11, 9, 10, 400].map((t, i) => ({ id: 'e' + i, customer_name: 'Cairo Co', order_number: 'O' + i, invoice_date: '2026-0' + (i + 1) + '-01', total_amount: t * 1000, total_collected: 0 }));
  const f = W.egyptInvoiceFindings(eg);
  assert.deepEqual(f.filter(x => x.kind === 'amount_high').map(x => x.id), ['e5']);
  const mild = W.egyptInvoiceFindings([10, 12, 11, 9, 10, 40].map((t, i) => ({ id: 'm' + i, customer_name: 'Giza', order_number: 'O' + i, invoice_date: '2026-0' + (i + 1) + '-01', total_amount: t * 1000 })));
  assert.deepEqual(mild, [], 'a 4x Egypt order is normal there');
});

test('watchFindings: most serious first', () => {
  const all = W.watchFindings({ bills: [], payments: [], events: [], invoices, items, customers: custs, egyptInvoices: [] });
  const rank = { high: 0, medium: 1, low: 2 };
  for (let i = 1; i < all.length; i++) { assert.ok(rank[all[i - 1].severity] <= rank[all[i].severity]); }
});

// ---------- route + page (static: the gate and read-only promise)
const route = fs.readFileSync(path.join(root, 'src/app/api/super-admin/watch/route.js'), 'utf8');
const page = fs.readFileSync(path.join(root, 'src/app/watch/page.jsx'), 'utf8');
test('route: verified sign-in, super admin only, fails closed, writes only the Confirm / Remove choice', () => {
  assert.match(route, /verifiedCaller\(req, body, createClient\)/);
  assert.match(route, /ctx\.readError\)[^\n]*503/);
  assert.match(route, /ctx\.isSuperAdmin !== true\)[^\n]*403/);
  assert.equal(/\.(update|upsert|delete|rpc)\(/.test(route), false, 'no updates, deletes or RPC');
  assert.equal((route.match(/\.insert\(/g) || []).length, 1, 'one insert only');
  assert.match(route, /from\('hub_audit_log'\)\.insert\(\{ actor_id: who\.userId, action: 'watch_finding_decided'/, 'the one insert is the audit row of a Confirm / Remove / Undo (Max 8 Dec)');
  assert.ok(route.indexOf('ctx.isSuperAdmin !== true') < route.indexOf("action === 'decide'"), 'decide runs only after the super-admin gate');
  assert.equal(/\b(let|const)\b|`/.test(route.replace(/^export const [a-zA-Z]+ = [^;]+;\r?$/gm, '')), false, 'API route stays var + concat (Next config exports aside)');
  assert.match(route, /import \{ verifiedCaller \} from/);
  assert.match(route, /import \{ loadUserPermissions \} from/);
  assert.match(route, /import \{ fetchAllRows \} from/);
});
test('lib: var + concat only (SWC-safe), no imports', () => {
  const lib = fs.readFileSync(path.join(root, 'src/lib/super-admin-watch.js'), 'utf8');
  assert.equal(/\b(let|const)\b|`/.test(lib), false);
  assert.equal(/^import /m.test(lib), false);
});
test('page: /watch sends the sign-in and opens on "price flag at any time + paid"', () => {
  assert.match(page, /^'use client';/);
  assert.match(page, /hubFetch\('\/api\/super-admin\/watch'/);
  assert.match(page, /useState\('any_paid'\)/);
  assert.match(page, /useState\('price_any'\)/);
  assert.match(page, /import \{ hubFetch \} from '..\/..\/lib\/hub-fetch'/);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { process.exit(1); }

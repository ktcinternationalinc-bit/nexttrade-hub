// Accounting portal — the server side (Max, 11-12 Dec 2026: "put it into one big portal ... comparable or better than QuickBooks and
// Wave"; "Journal entries need to be in the accounting area"; "Payroll for accountant's always and super admin.").
// PROVES, on the REAL route /api/accounting/accountant and the REAL section code (accounting-portal-server.js). The sign-in service, the
// database, its functions and file storage are in-memory stand-ins; no network, no live data, every name and number invented:
//   1. switch × company: Sales / Purchases / Month-end & audit / Documents / Write journal entries, switched on for ONE company, open
//      exactly that area for exactly that company (everything else 403); the scope says so; the super admin gets everything;
//   2. US and Egypt never mix (Egypt-business and Egyptian-pound invoices, Egypt bank lines); 3. the company fence (another company's id
//      is "not found"); 4. private accounts; 5. payroll (accountants always, staff only with "Tax pack: payroll");
//   6. journal entries: write → waiting, a DIFFERENT person approves, the writer never; refusals before the database is called;
//      one entry per submission number (request_id): a lost answer retried = the same entry (replayed), changed lines or another
//      person under the same number refused; journal_check answers "was it saved?" for the writer's own submission only;
//   7. fails closed when the database step is missing; 8. the visibility window; 9-12. Sales / Purchases / Close / Audit trail answers;
//   13. documents (signed 60-second links, history lines first); 14. matched bank lines and duplicates;
//   15. source checks (SWC-safe, the screens, Settings, the SQL); 16. the download builders;
//   17. the screens RUN on a small hook stand-in (no browser): area off → "Not switched on for this company" and no server call;
//       the journal form never offers a blind second Save (unknown outcome → journal_check with the same submission number).
var fs = require('fs');
var path = require('path');
var Module = require('module');
var crypto = require('crypto');
var sucraseHooks = require('sucrase/dist/register');
sucraseHooks.registerJS(); sucraseHooks.registerTS(); sucraseHooks.registerTSX();
// the screens (.jsx) with the automatic JSX runtime, so they run here against the hook stand-in below
sucraseHooks.addHook('.jsx', { transforms: ['imports', 'flow', 'jsx'], jsxRuntime: 'automatic', production: true });

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 900) : '')); } }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

// ── people (tokens → sign-in ids → Hub profiles)
var P = {
  acct: { key: 'acct', auth: '11111111-2222-4333-8444-555555555555', prof: '66666666-7777-4888-8999-aaaaaaaaaaaa', token: 'eyJhbGciOiJIUzI1NiJ9.YWNjdA.sig-acct', role: 'accountant', name: 'Test Accountant' },
  sup: { key: 'sup', auth: '22222222-3333-4444-8555-666666666666', prof: '77777777-8888-4999-8aaa-bbbbbbbbbbbb', token: 'eyJhbGciOiJIUzI1NiJ9.c3Vw.sig-super', role: 'super_admin', name: 'Test Owner' },
  staff: { key: 'staff', auth: '33333333-4444-4555-8666-777777777777', prof: '88888888-9999-4aaa-8bbb-cccccccccccc', token: 'eyJhbGciOiJIUzI1NiJ9.c3RhZmY.sig-staff', role: 'accounting_manager', name: 'Test Clerk' },
  appr: { key: 'appr', auth: '44444444-5555-4666-8777-888888888888', prof: '99999999-aaaa-4bbb-8ccc-dddddddddddd', token: 'eyJhbGciOiJIUzI1NiJ9.YXBwcg.sig-appr', role: 'accounting_manager', name: 'Test Approver' },
};
var PEOPLE = [P.acct, P.sup, P.staff, P.appr];
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-test';
process.env.HUB_SUPER_ADMIN_AUTH_USER_IDS = P.sup.auth;

var US = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
var EGYPT = 'QnVzaW5lc3M6ZWd5cHQtZWd5cHQtZWd5cHQ';
var NT = 'NEXTRADE_BOOKS'; var RT = 'RTM_BOOKS';
function uid(n) { return 'aaaaaaaa-0000-4000-8000-' + ('000000000000' + n).slice(-12); }
var L = { k1: uid(101), k2: uid(102), k3: uid(103), k4: uid(104), k5: uid(105), k6: uid(106), k7: uid(107), km: uid(108), k0: uid(109), kd: uid(110), kd2: uid(111),
  n1: uid(121), n2: uid(122), r1: uid(131), e1: uid(141) };
var I = { i1: uid(201), i2: uid(202), i3: uid(203), i4: uid(204), ie: uid(205), iegp: uid(206), iold: uid(207), ni1: uid(211) };
var C = { c1: uid(251), c2: uid(252), ce: uid(253) };
var B = { b1: uid(301), b2: uid(302), bp: uid(303), bold: uid(304), be: uid(305), nb1: uid(306), bd: uid(307) };
var PAY = { p1: uid(401), p2: uid(402), pp: uid(403), pv: uid(404), ip1: uid(411), ip2: uid(412), ipeg: uid(413), ipe: uid(414) };
var J = { jk1: uid(501), jk2: uid(502), jkp: uid(503), jko: uid(504), jn1: uid(511) };
var V = { v1: uid(601), v2: uid(602), vf1: uid(611), vf2: uid(612) };
var VC1 = uid(701); var WP1 = uid(801); var CC1 = uid(851); var CCE = uid(852);
var AT = { au1: '2026-11-10T12:00:01Z', au2: '2026-11-10T12:00:02Z', au3: '2026-11-10T12:00:03Z', au4: '2026-11-11T12:00:04Z', au5: '2026-11-11T12:00:05Z', au6: '2026-11-12T12:00:06Z',
  au7: '2025-12-15T12:00:07Z', au8: '2026-11-12T12:00:08Z', ev1: '2026-11-01T10:00:00Z', ev2: '2026-11-12T10:00:00Z' };
function rep(ch, n) { return new Array(n + 1).join(ch); }
var SHA_LIST = rep('a', 64); var SHA_PAY = rep('b', 64);
var KTC_ACCOUNTS = [{ id: 'acct-office', code: '6000', name: 'Office expense', type: 'Expense' }, { id: 'acct-equity', code: '3000', name: 'Owner equity', type: 'Equity' },
  { id: 'acct-payroll', code: '6500', name: 'Payroll expense', type: 'Expense' }];

function line(id, biz, acc, date, dir, amt, name, extra) {
  return Object.assign({ id: id, wave_business_id: biz, account_id: acc, date: date, posted_date: date, direction: dir, amount_abs: amt, name: name, merchant_name: '', pending: false,
    review_status: null, company_category: null, company_category_source: null, classification: null, category_source: null, transfer_group_id: null, matched_invoice_id: null,
    linked_type: null, linked_id: null, notes: null, check_number: null }, extra || {});
}
function inv(id, biz, cust, num, date, due, total, extra) {
  return Object.assign({ id: id, wave_business_id: biz, accounting_customer_id: cust, invoice_number: num, invoice_date: date, due_date: due, total_amount: total, wave_imported_paid: 0,
    currency: 'USD', wave_status: 'SENT', approval_status: 'approved', record_status: 'active', source: 'hub', wave_invoice_id: null, closed_reason: null, closed_amount: null,
    closed_at: null, release_number: null, po_so_number: null, terms: 'Net 30', settled_at: null, notes: '' }, extra || {});
}
function bill(id, vendor, num, date, due, total, extra) {
  return Object.assign({ id: id, vendor_name: vendor, bill_number: num, bill_date: date, due_date: due, currency: 'USD', total_amount: total, category: 'office', record_status: 'active',
    wave_business_id: US, attachment_path: null, validation_attachment_path: null, validation_status: null, paid_via: null, release_number: null, bill_type: null, deleted_at: null, notes: '' }, extra || {});
}
function jline(acc, debit, credit) { var a = KTC_ACCOUNTS.filter(function (x) { return x.id === acc; })[0]; return { account_id: acc, code: a.code, name: a.name, debit: debit, credit: credit, memo: '' }; }

function fixture() {
  return {
    users: PEOPLE.map(function (p) { return { id: p.prof, role: p.role, name: p.name, email: p.key + '@example.test' }; }),
    module_permissions: [],
    financial_visibility_permissions: [],
    app_settings: [{ key: 'accounting_visibility_window', value: { window: 'custom', customDays: null, customFrom: '2026-01-01' } }],
    company_categories: [
      { id: 'cc1', key: 'freight', label: 'Freight', kind: 'expense', is_payroll: false, active: true, company_id: NT, direction: 'any' },
      { id: 'cc2', key: 'nt_office', label: 'Office supplies', kind: 'expense', is_payroll: false, active: true, company_id: NT, direction: 'any' },
      { id: 'cc3', key: 'nt_staff', label: 'Warehouse staff', kind: 'expense', is_payroll: true, active: true, company_id: NT, direction: 'any' },
      { id: 'cc4', key: 'nt_cash', label: 'Owner money', kind: 'not_pnl', is_payroll: false, active: true, company_id: NT, direction: 'any' },
      { id: 'cc5', key: 'rent', label: 'Rent', kind: 'expense', is_payroll: false, active: true, company_id: RT, direction: 'any' },
      { id: 'cc6', key: 'rt_fees', label: 'Bank fees', kind: 'expense', is_payroll: false, active: true, company_id: RT, direction: 'any' }],
    expense_categories: [{ key: 'office', label: 'Office', kind: 'expense', active: true }, { key: 'travel', label: 'Travel', kind: 'expense', active: true },
      { key: 'payroll_tax', label: 'Payroll taxes', kind: 'expense', active: true }],
    plaid_accounts: [
      { plaid_account_id: 'acc-k', name: 'Sample Bank', mask: '1234', wave_business_id: US, is_private: false },
      { plaid_account_id: 'acc-kp', name: 'Private Card', mask: '0000', wave_business_id: US, is_private: true },
      { plaid_account_id: 'acc-n', name: 'Nextrade Bank', mask: '2222', wave_business_id: NT, is_private: false },
      { plaid_account_id: 'acc-r', name: 'RTM Bank', mask: '3333', wave_business_id: RT, is_private: false },
      { plaid_account_id: 'acc-e', name: 'Egypt Bank', mask: '4444', wave_business_id: EGYPT, is_private: false }],
    bank_transactions: [
      line(L.k1, US, 'acc-k', '2026-11-10', 'out', 100, 'OFFICE STORE', { classification: 'office' }),
      line(L.k2, US, 'acc-kp', '2026-11-11', 'out', 50, 'PRIVATE LUNCH', {}),
      line(L.k3, US, 'acc-k', '2026-11-12', 'out', 900, 'ADP PAYROLL', {}),
      line(L.k4, US, 'acc-k', '2026-11-13', 'in', 500, 'CUSTOMER DEPOSIT', {}),
      line(L.k5, US, 'acc-k', '2026-11-14', 'out', 30, 'UNMATCHED THING', {}),
      line(L.k6, US, 'acc-kp', '2026-11-16', 'in', 20, 'PRIVATE DEPOSIT', {}),
      line(L.k7, US, 'acc-k', '2026-11-18', 'in', 100, 'WIRE IN', {}),
      line(L.km, US, 'acc-k', '2026-11-17', 'in', 200, 'MATCHED BY ITS OWN COLUMN', { matched_invoice_id: I.i2 }),
      line(L.k0, US, 'acc-k', '2025-06-01', 'in', 10, 'OLD DEPOSIT', {}),
      line(L.kd, US, 'acc-k', '2026-11-15', 'out', 100, 'OFFICE STORE DUP', { review_status: 'duplicate' }),
      line(L.kd2, US, 'acc-kp', '2026-11-16', 'out', 50, 'PRIVATE DUP', { review_status: 'duplicate' }),
      line(L.n1, NT, 'acc-n', '2026-11-10', 'out', 300, 'FREIGHT CO', { company_category: 'freight' }),
      line(L.n2, NT, 'acc-n', '2026-11-11', 'out', 2000, 'WAREHOUSE TEAM', { company_category: 'nt_staff' }),
      line(L.r1, RT, 'acc-r', '2026-11-10', 'out', 800, 'LANDLORD', {}),
      line(L.e1, EGYPT, 'acc-e', '2026-11-10', 'in', 700, 'KANDIL EGYPT SALE', {})],
    accounting_customers: [{ id: C.c1, company_name: 'Sample Trading', contact_name: 'Pat Sample', email: 'pat@example.test', phone: '000', status: 'active', record_status: 'active' },
      { id: C.c2, company_name: 'Test Buyer B', contact_name: '', email: '', phone: '', status: 'active', record_status: 'active' },
      { id: C.ce, company_name: 'Egypt Buyer', contact_name: '', email: '', phone: '', status: 'active', record_status: 'active' }],
    accounting_invoices: [
      inv(I.i1, US, C.c1, 'INV-1', '2026-10-01', '2026-10-31', 1000),
      inv(I.i2, US, C.c1, 'INV-2', '2026-11-05', '2026-12-05', 200),
      inv(I.i3, US, C.c2, 'INV-3', '2026-09-01', '2026-09-30', 300, { settled_at: '2026-11-20T12:00:00Z' }),
      inv(I.i4, US, C.c2, 'INV-4', '2026-08-01', '2026-08-31', 150, { wave_imported_paid: 150, closed_reason: 'Under 200 owed (test rule)', closed_amount: 150, closed_at: '2026-11-02T00:00:00Z' }),
      inv(I.ie, EGYPT, C.ce, 'EG-1', '2026-11-03', '2026-11-30', 5000),
      inv(I.iegp, US, C.c1, 'EG-2', '2026-11-04', '2026-11-30', 7000, { currency: 'EGP' }),
      inv(I.iold, US, C.c1, 'INV-0', '2025-06-01', null, 100)],
    accounting_invoice_items: [{ id: uid(221), invoice_id: I.i1, description: 'Sample rolls', quantity: 10, unit_price: 100, line_total: 1000, sku: 'SR-1', sort_order: 1, wave_product_name: null }],
    accounting_invoice_payments: [
      { id: PAY.ip1, accounting_invoice_id: I.i1, amount: 500, payment_date: '2026-11-13', source: 'plaid_match', bank_transaction_id: L.k4, voided: false, sync_status: 'synced', memo: '' },
      { id: PAY.ip2, accounting_invoice_id: I.i2, amount: 20, payment_date: '2026-11-16', source: 'plaid_match', bank_transaction_id: L.k6, voided: false, sync_status: 'synced', memo: '' },
      { id: PAY.ipeg, accounting_invoice_id: I.iegp, amount: 100, payment_date: '2026-11-18', source: 'plaid_match', bank_transaction_id: L.k7, voided: false, sync_status: 'synced', memo: '' },
      { id: PAY.ipe, accounting_invoice_id: I.ie, amount: 1000, payment_date: '2026-11-19', source: 'manual_payment', bank_transaction_id: null, voided: false, sync_status: 'synced', memo: '' }],
    accounting_invoice_settlements: [{ invoice_id: I.i3, action: 'settle', note: 'Agreed lower amount (test note)', amount: 250, balance_at_time: 300, actor_name: 'Test Owner', created_at: '2026-11-20T12:00:00Z' }],
    customer_credits: [{ id: CC1, accounting_customer_id: C.c1, amount: 75, status: 'open', applied_to_invoice_id: null, source_transaction_id: null, notes: 'Overpaid', created_at: '2026-11-18T00:00:00Z', wave_business_id: US },
      { id: CCE, accounting_customer_id: C.ce, amount: 60, status: 'open', applied_to_invoice_id: null, source_transaction_id: null, notes: 'Egypt credit', created_at: '2026-11-18T00:00:00Z', wave_business_id: EGYPT }],
    nextrade_sales_invoices: [{ id: I.ni1, invoice_number: 'NT-INV-1', invoice_date: '2026-11-08', customer: 'Sample Trading', currency: 'USD', status: 'POSTED', subtotal: 400, tax: 0, total: 400,
      included: true, source_file: 'nt-export.csv', company_id: NT, line_items: [{ description: 'Sample rolls', quantity: 4, unit_price: 100, amount: 400 }] }],
    vendor_bills: [
      bill(B.b1, 'Test Vendor A', 'A-100', '2026-11-01', '2026-11-30', 1000, { attachment_path: 'pv/1700000000-a100.pdf', validation_attachment_path: 'pv/1700000001-a100-check.pdf', validation_status: 'validated' }),
      bill(B.b2, 'Test Vendor A', 'A-101', '2026-11-05', '2026-11-20', 500),
      bill(B.bp, 'Sample Payroll Co', 'PR-1', '2026-11-12', '2026-11-12', 900, { category: 'payroll_tax', attachment_path: 'pv/1700000003-pr1.pdf' }),
      bill(B.bold, 'Test Vendor B', 'B-1', '2025-05-01', '2025-05-31', 300, { attachment_path: 'pv/1600000000-b1.pdf' }),
      bill(B.be, 'Test Vendor E', 'E-1', '2026-11-03', '2026-11-30', 400, { wave_business_id: EGYPT, attachment_path: 'pv/1700000004-e1.pdf' }),
      bill(B.nb1, 'Sample Party LLC', 'NXT-20261110-AAAA', '2026-11-10', '2026-11-30', 300),
      bill(B.bd, 'Test Vendor A', 'A-099', '2026-11-02', '2026-11-30', 700, { deleted_at: '2026-11-03T00:00:00Z' })],
    vendor_bill_lines: [{ id: uid(321), bill_id: B.b1, line_no: 1, line_kind: 'item', description: 'Paper boxes', qty: 10, unit: 'box', unit_price: 100, amount: 1000 },
      { id: uid(322), bill_id: B.bp, line_no: 1, line_kind: 'item', description: 'Payroll November', qty: 1, unit: '', unit_price: 900, amount: 900 }],
    vendor_bill_payments: [
      { id: PAY.p1, bill_id: B.b1, amount: 100, paid_date: '2026-11-10', bank_transaction_id: L.k1, method: 'ach', voided: false },
      { id: PAY.p2, bill_id: B.b2, amount: 50, paid_date: '2026-11-11', bank_transaction_id: L.k2, method: 'wire', voided: false },
      { id: PAY.pp, bill_id: B.bp, amount: 900, paid_date: '2026-11-12', bank_transaction_id: L.k3, method: 'ach', voided: false },
      { id: PAY.pv, bill_id: B.b2, amount: 30, paid_date: '2026-11-14', bank_transaction_id: L.k5, method: 'check', voided: true }],
    vendor_bill_events: [{ id: uid(331), bill_id: B.b1, kind: 'created', actor_id: P.staff.prof, details: {}, created_at: AT.ev1 },
      { id: uid(332), bill_id: B.bp, kind: 'created', actor_id: P.staff.prof, details: {}, created_at: AT.ev2 }],
    vendor_credits: [{ id: VC1, vendor_name: 'Test Vendor A', credit_number: 'CR-1', credit_date: '2026-11-15', currency: 'USD', total_amount: 100, category: 'office', reason: 'Returned boxes',
      attachment_path: 'pv/1700000002-cr1.pdf', record_status: 'active', void_reason: null, voided_at: null, wave_business_id: US }],
    wire_packages: [{ id: WP1, seq: 7, status: 'sent', sent_date: '2026-11-11', payee_name: 'Test Vendor A', approved_total: 50, bank_transaction_id: L.k2 }],
    wire_package_lines: [{ id: uid(811), package_id: WP1, bill_id: B.b2, payment_id: PAY.p2, amount: 50 }],
    company_bill_links: [{ id: uid(901), company_id: NT, status: 'active', source_bank_transaction_id: L.n1, bill_id: B.nb1, category_key: 'freight' },
      { id: uid(902), company_id: NT, status: 'released', source_bank_transaction_id: L.n1, bill_id: B.b2, category_key: 'freight' }],
    hub_audit_log: [
      { id: uid(951), at: AT.au1, actor_id: P.acct.prof, action: 'bank_classify', entity: 'bank_transaction', entity_id: L.k1, details: { company: 'ktc', classification: 'office', before_classification: null, via: 'accountant' } },
      { id: uid(952), at: AT.au2, actor_id: P.acct.prof, action: 'company_category_set', entity: 'bank_transaction', entity_id: L.n1, details: { category_key: 'freight' } },
      { id: uid(953), at: AT.au3, actor_id: P.sup.prof, action: 'permission_granted', entity: 'user', entity_id: P.acct.prof, details: {} },
      { id: uid(954), at: AT.au4, actor_id: P.sup.prof, action: 'bank_note', entity: 'bank_transaction', entity_id: L.k2, details: {} },
      { id: uid(955), at: AT.au5, actor_id: P.sup.prof, action: 'invoice_edited', entity: 'accounting_invoice', entity_id: I.ie, details: {} },
      { id: uid(956), at: AT.au6, actor_id: P.staff.prof, action: 'bill_validated', entity: 'vendor_bill', entity_id: B.b1, details: {} },
      { id: uid(957), at: AT.au7, actor_id: P.staff.prof, action: 'bill_validated', entity: 'vendor_bill', entity_id: B.bold, details: {} },
      { id: uid(958), at: AT.au8, actor_id: P.sup.prof, action: 'bill_validated', entity: 'vendor_bill', entity_id: B.bp, details: {} }],
    vault_nodes: [{ id: V.v1, parent_id: null, kind: 'vault', name: 'Shared Tax Docs', archived_at: null }, { id: V.v2, parent_id: null, kind: 'vault', name: 'Owner Only', archived_at: null }],
    vault_files: [{ id: V.vf1, node_id: V.v1, file_name: 'sample-w9.pdf', storage_path: V.v1 + '/' + V.vf1, content_type: 'application/pdf', size_bytes: 1000, status: 'active', uploaded_at: '2026-11-02T00:00:00Z', archived_at: null },
      { id: V.vf2, node_id: V.v2, file_name: 'owner-notes.pdf', storage_path: V.v2 + '/' + V.vf2, content_type: 'application/pdf', size_bytes: 500, status: 'active', uploaded_at: '2026-11-03T00:00:00Z', archived_at: null }],
    vault_grants: [{ id: uid(621), node_id: V.v1, user_id: P.acct.prof, can_upload: false, revoked_at: null }],
    vault_events: [],
    // the database functions' own data
    __mj: [
      { id: J.jk1, label: 'JE-0001', date: '2026-11-20', description: 'Move office cost', total: 50, status: 'pending', created_by: P.staff.auth, created_by_name: 'Test Clerk', created_at: '2026-11-20T10:00:00Z',
        decided_by: null, decided_by_name: null, decided_at: null, decide_note: null, lines: [jline('acct-office', 50, 0), jline('acct-equity', 0, 50)] },
      { id: J.jk2, label: 'JE-0002', date: '2025-05-01', description: 'Old opening entry', total: 40, status: 'approved', created_by: P.staff.auth, created_by_name: 'Test Clerk', created_at: '2025-05-01T10:00:00Z',
        decided_by: P.sup.auth, decided_by_name: 'Test Owner', decided_at: '2025-05-02T10:00:00Z', decide_note: null, lines: [jline('acct-office', 40, 0), jline('acct-equity', 0, 40)] },
      { id: J.jkp, label: 'JE-0003', date: '2026-11-05', description: 'Payroll accrual', total: 300, status: 'approved', created_by: P.sup.auth, created_by_name: 'Test Owner', created_at: '2026-11-05T10:00:00Z',
        decided_by: P.acct.auth, decided_by_name: 'Test Accountant', decided_at: '2026-11-06T10:00:00Z', decide_note: null, lines: [jline('acct-payroll', 300, 0), jline('acct-equity', 0, 300)] },
      // a WAITING entry dated before the accountant's window (waiting entries show whatever the period — never before the window)
      { id: J.jko, label: 'JE-0004', date: '2025-11-15', description: 'Old waiting entry', total: 20, status: 'pending', created_by: P.staff.auth, created_by_name: 'Test Clerk', created_at: '2025-11-15T10:00:00Z',
        decided_by: null, decided_by_name: null, decided_at: null, decide_note: null, lines: [jline('acct-office', 20, 0), jline('acct-equity', 0, 20)] }],
    __cj: [{ id: J.jn1, company_id: NT, label: 'NT-JE-0001', date: '2026-11-21', description: 'Freight reclass', total: 75, status: 'pending', created_by: P.staff.auth, created_by_name: 'Test Clerk',
      created_at: '2026-11-21T10:00:00Z', decided_by: null, decided_by_name: null, decided_at: null, decide_note: null,
      lines: [{ category_key: 'freight', name: 'Freight', is_payroll: false, debit: 75, credit: 0, memo: '' }, { category_key: 'nt_cash', name: 'Owner money', is_payroll: false, debit: 0, credit: 75, memo: '' }] }],
    __recon: { installed: true, locked_through: '2026-10-31', opening_cutoff: '2026-08-31', accounts: [
      { name: 'Sample Bank ••1234', has_activity: true, reconciled: true, difference: 0, saved_at: '2026-11-03T00:00:00Z' },
      { name: 'Private Card ••0000', has_activity: true, reconciled: false, difference: 12.5, saved_at: null },
      { name: 'Idle Account', has_activity: false, reconciled: false, difference: null, saved_at: null }] },
    __closeHistory: [{ kind: 'period_closed', at: '2026-11-05T10:00:00Z', actor_id: P.sup.prof, actor_name: 'Test Owner', through: '2026-10-31', reason: 'October done' },
      { kind: 'period_reopened', at: '2026-10-20T10:00:00Z', actor_id: P.sup.prof, actor_name: 'Test Owner', to: '2026-08-31', reason: 'Fix a line' },
      { kind: 'period_closed', at: '2026-10-05T10:00:00Z', actor_id: P.sup.prof, actor_name: 'Test Owner', through: '2026-09-30' }],
    __waveFiles: { ktc: [{ sha256: SHA_LIST, file_name: 'customers.csv', file_kind: 'customers', byte_size: 5, folder: 'Lists', exported_on: '2026-10-31' },
      { sha256: SHA_PAY, file_name: 'payroll-2025.pdf', file_kind: 'payroll_report', byte_size: 4, folder: 'Payroll', exported_on: '2026-10-31' }] },
    __waveBytes: {}, // filled below (bytes)
    __subs: {}, // portal_journal_submissions: request_id → { company, actor, hash, entry_id }
    __missing: {},
    __broken: {}, // a function that answers with a database error (not "missing")
    __loseAnswer: {}, // the function does its work, then its answer is lost on the way back to the server
    __log: [],
  };
}
function withBytes(s) {
  s.__waveBytes[SHA_LIST] = { business: 'ktc', file_name: 'customers.csv', file_kind: 'customers', byte_size: 5, bytes: Buffer.from('a,b,c').toString('base64') };
  s.__waveBytes[SHA_PAY] = { business: 'ktc', file_name: 'payroll-2025.pdf', file_kind: 'payroll_report', byte_size: 4, bytes: '\\x' + Buffer.from('PDF!').toString('hex') };
  return s;
}

// ── the in-memory database (PostgREST-like query builder, functions, storage)
var S; // the database state
var rpcCalls = []; var signedCalls = []; var idSeq = 0;
function newId() { idSeq += 1; return uid(900000 + idSeq); }
var lastAt = 0; // every history line gets its own moment (the checks find lines by their time)
function uniqueNow() { var t = Date.now(); if (t <= lastAt) { t = lastAt + 1; } lastAt = t; return new Date(t).toISOString(); }
function copy(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }
function val(r, c) { return r[c] === undefined ? null : r[c]; }
function parseInList(v) { var s = String(v || '').trim(); if (s.charAt(0) === '(') { s = s.substring(1, s.length - 1); } return s ? s.split(',').map(function (x) { return x.trim().replace(/^"(.*)"$/, '$1'); }) : []; }
function todayNY() { try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch (e) { return new Date().toISOString().substring(0, 10); } }
function builder(table) {
  var st = { filters: [], mode: 'select', patch: null, range: null, limit: null, orders: [] };
  function f(fn) { st.filters.push(fn); }
  function cmpOp(c, v, op) { f(function (r) { var x = val(r, c); if (x === null) { return false; } var a = String(x), b = String(v); return op === 'gte' ? a >= b : op === 'lte' ? a <= b : op === 'gt' ? a > b : a < b; }); }
  var api = {
    select: function () {},
    eq: function (c, v) { f(function (r) { return val(r, c) === v; }); },
    neq: function (c, v) { f(function (r) { var x = val(r, c); return x !== null && x !== v; }); },
    in: function (c, a) { f(function (r) { return (a || []).indexOf(val(r, c)) >= 0; }); },
    is: function (c, v) { f(function (r) { return val(r, c) === v; }); },
    gte: function (c, v) { cmpOp(c, v, 'gte'); }, lte: function (c, v) { cmpOp(c, v, 'lte'); }, gt: function (c, v) { cmpOp(c, v, 'gt'); }, lt: function (c, v) { cmpOp(c, v, 'lt'); },
    // NOT IN as Postgres does it: a NULL column is not returned either
    not: function (c, op, v) {
      if (op === 'is') { f(function (r) { return val(r, c) !== v; }); }
      else if (op === 'in') { var list = parseInList(v); f(function (r) { var x = val(r, c); return x !== null && list.indexOf(String(x)) < 0; }); }
      else if (op === 'eq') { f(function (r) { var x = val(r, c); return x !== null && x !== v; }); }
      else { throw new Error('fake db: not.' + op + ' is not supported'); }
    },
    // .or(...) is NOT applied: every caller on these paths applies the same rule again in its own code (route bank_lines: duplicates;
    // payroll-bills: the payroll words; visibility window: a single settings row here) — so those code checks are what is tested
    or: function () {},
    ilike: function () {}, // payroll-bills narrows with ilike and re-applies the rule in code
    order: function (c, o) { st.orders.push({ c: c, asc: !(o && o.ascending === false) }); },
    range: function (a, b) { st.range = [a, b]; }, limit: function (n) { st.limit = n; },
    update: function (p) { st.mode = 'update'; st.patch = p; },
    insert: function (row) { st.mode = 'insert'; st.patch = row; },
  };
  function rows() {
    if (st.mode === 'insert') {
      var list = [].concat(st.patch).map(function (x) { var row = Object.assign({ id: newId() }, copy(x)); if (table === 'hub_audit_log' && !row.at) { row.at = uniqueNow(); } return row; });
      S[table] = (S[table] || []).concat(list); S.__log.push('insert:' + table);
      return { data: copy(list) };
    }
    var got = (S[table] || []).filter(function (r) { return st.filters.every(function (fn) { return fn(r); }); });
    if (st.mode === 'update') { got.forEach(function (r) { Object.assign(r, copy(st.patch)); }); S.__log.push('update:' + table); return { data: copy(got) }; }
    if (st.orders.length) {
      got = got.slice().sort(function (a, b) {
        for (var i = 0; i < st.orders.length; i++) {
          var o = st.orders[i]; var x = val(a, o.c), y = val(b, o.c);
          if (x === y) { continue; } if (x === null) { return 1; } if (y === null) { return -1; }
          var c = (typeof x === 'number' && typeof y === 'number') ? x - y : (String(x) < String(y) ? -1 : 1);
          return o.asc ? c : -c;
        }
        return 0;
      });
    }
    if (st.range) { got = got.slice(st.range[0], st.range[1] + 1); }
    if (st.limit) { got = got.slice(0, st.limit); }
    return { data: copy(got) };
  }
  var proxy = new Proxy({}, { get: function (t, k) {
    if (k === 'then') { return function (res, rej) { var x = rows(); return Promise.resolve({ data: x.data, error: null }).then(res, rej); }; }
    if (k === 'maybeSingle' || k === 'single') { return function () { var x = rows(); return Promise.resolve({ data: x.data[0] || null, error: null }); }; }
    if (typeof k !== 'string') { return undefined; }
    return function () { if (api[k]) { api[k].apply(null, arguments); } else { throw new Error('fake db: .' + k + '() is not supported'); } return proxy; };
  } });
  return proxy;
}
// the journal functions, as the SQL does them (sql/v55-83-SL-journal-entries.sql, sql/accounting-portal-journal.sql)
function raise(msg) { return { data: null, error: { code: 'P0001', message: msg } }; }
function journalCreate(kind, a) {
  if (!a.p_actor) { return raise('CJ_VERIFIED_ACTOR_REQUIRED'); }
  if (kind !== 'ktc' && [NT, RT].indexOf(a.p_company) < 0) { return raise('Journal entries here are for Nextrade and RTM only.'); }
  if (String(a.p_date) > todayNY()) { return raise('The date cannot be in the future.'); }
  if (String(a.p_description || '').trim().length < 5) { return raise('Say what the entry is for (at least 5 characters).'); }
  var lines = Array.isArray(a.p_lines) ? a.p_lines : [];
  if (lines.length < 2) { return raise('An entry needs at least two lines.'); }
  var d = 0, c = 0; var out = [];
  for (var i = 0; i < lines.length; i++) {
    var x = lines[i]; var ld = Number(x.debit_cents) || 0, lc = Number(x.credit_cents) || 0;
    if ((ld > 0) === (lc > 0)) { return raise('Line ' + (i + 1) + ': enter an amount in debit OR in credit, not both and not zero.'); }
    if (kind === 'ktc') { var acc = KTC_ACCOUNTS.filter(function (q) { return q.id === x.account_id; })[0]; if (!acc) { return raise('Line ' + (i + 1) + ': unknown account.'); } out.push({ account_id: acc.id, code: acc.code, name: acc.name, debit: ld / 100, credit: lc / 100, memo: x.memo || '' }); }
    else { var cat = S.company_categories.filter(function (q) { return q.company_id === a.p_company && q.key === x.category_key && q.active !== false; })[0]; if (!cat) { return raise('Line ' + (i + 1) + ': pick one of the company\'s categories that is in use.'); } out.push({ category_key: cat.key, name: cat.label, is_payroll: cat.is_payroll === true, debit: ld / 100, credit: lc / 100, memo: x.memo || '' }); }
    d += ld; c += lc;
  }
  if (d !== c) { return raise('The entry does not balance.'); }
  var list = kind === 'ktc' ? S.__mj : S.__cj;
  var e = { id: newId(), company_id: kind === 'ktc' ? undefined : a.p_company, label: (kind === 'ktc' ? 'JE-' : 'CJ-') + (list.length + 1), date: a.p_date, description: String(a.p_description).trim(), total: d / 100,
    status: 'pending', created_by: a.p_actor, created_by_name: a.p_actor_name || null, created_at: new Date().toISOString(), decided_by: null, decided_by_name: null, decided_at: null, decide_note: null, lines: out };
  list.push(e);
  return { data: { id: e.id, status: 'pending' }, error: null };
}
function journalFind(kind, a) { return (kind === 'ktc' ? S.__mj : S.__cj).filter(function (e) { return e.id === a.p_id && (kind === 'ktc' || e.company_id === a.p_company); })[0]; }
function journalDecideFake(kind, a) {
  if (!a.p_actor) { return raise('CJ_VERIFIED_ACTOR_REQUIRED'); }
  var e = journalFind(kind, a); if (!e) { return raise('That journal entry was not found.'); }
  if (e.status !== 'pending') { return raise('This entry was already ' + e.status + '.'); }
  if (e.created_by === a.p_actor) { return raise('A second person has to approve or reject it — not the person who wrote it.'); }
  if (a.p_approve !== true && String(a.p_note || '').trim().length < 5) { return raise('Say why it is rejected (at least 5 characters).'); }
  e.status = a.p_approve === true ? 'approved' : 'rejected'; e.decided_by = a.p_actor; e.decided_by_name = a.p_actor_name || null; e.decided_at = new Date().toISOString(); e.decide_note = a.p_note || null;
  return { data: { id: e.id, status: e.status }, error: null };
}
function journalCancelFake(kind, a) {
  if (!a.p_actor) { return raise('CJ_VERIFIED_ACTOR_REQUIRED'); }
  var e = journalFind(kind, a); if (!e) { return raise('That journal entry was not found.'); }
  if (e.status !== 'pending') { return raise('This entry was already ' + e.status + '.'); }
  if (e.created_by !== a.p_actor) { return raise('Only the person who wrote it can cancel it (anyone else can reject it).'); }
  e.status = 'cancelled';
  return { data: { id: e.id, status: 'cancelled' }, error: null };
}
function journalListOf(list) { return copy(list.slice().sort(function (a, b) { return (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || String(b.created_at).localeCompare(String(a.created_at)); })); }
// one entry per submission, as sql/accounting-portal-journal.sql does it: md5 of company / date / trimmed description / lines (jsonb:
// key order does not matter) → the same number with the same entry and the same person = the entry already made (replayed); anything
// else under that number is refused (PJ_SAME_ID_DIFFERENT). A failed create keeps no submission (the whole call is undone).
function canon(x) {
  if (Array.isArray(x)) { return '[' + x.map(canon).join(',') + ']'; }
  if (x && typeof x === 'object') { return '{' + Object.keys(x).sort().map(function (k) { return JSON.stringify(k) + ':' + canon(x[k]); }).join(',') + '}'; }
  return JSON.stringify(x === undefined ? null : x);
}
function payloadHash(a) { return crypto.createHash('md5').update(canon({ company: a.p_company, date: a.p_date, description: String(a.p_description || '').trim(), lines: a.p_lines === undefined ? null : a.p_lines })).digest('hex'); }
function portalJournalCreate(a) {
  if (!a.p_actor) { return raise('CJ_VERIFIED_ACTOR_REQUIRED'); }
  if (!a.p_request_id) { return raise('PJ_REQUEST_ID_REQUIRED: refresh the page and write the entry again. Nothing was saved.'); }
  if (['ktc', 'nextrade', 'rtm'].indexOf(a.p_company) < 0) { return raise('Journal entries here are for KTC, Nextrade and RTM only.'); }
  var h = payloadHash(a); var s = S.__subs[a.p_request_id];
  if (s) {
    if (s.company !== a.p_company || s.actor !== a.p_actor || s.hash !== h) { return raise('PJ_SAME_ID_DIFFERENT: this entry was already saved with different lines. Nothing was saved — refresh the list to see the saved entry.'); }
    return { data: { ok: true, id: s.entry_id, replayed: true }, error: null };
  }
  var r = a.p_company === 'ktc' ? journalCreate('ktc', a) : journalCreate('company', Object.assign({}, a, { p_company: a.p_company === 'nextrade' ? NT : RT }));
  if (r.error) { return r; }
  S.__subs[a.p_request_id] = { company: a.p_company, actor: a.p_actor, hash: h, entry_id: r.data.id, created_at: new Date().toISOString() };
  return { data: Object.assign({ ok: true }, r.data, { replayed: false }), error: null };
}
function portalJournalSubmission(a) {
  var s = S.__subs[a.p_request_id];
  return { data: s && s.actor === a.p_actor && s.entry_id ? { found: true, company: s.company, entry_id: s.entry_id, saved_at: s.created_at } : { found: false }, error: null };
}
function rpcAnswer(name, a) {
  a = a || {};
  if (S.__missing[name]) { return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.' + name + ' in the schema cache' } }; }
  if (S.__broken[name]) { return { data: null, error: { code: 'XX000', message: 'connection reset by peer (test)' } }; }
  if (S.__loseAnswer[name]) { S.__loseAnswer[name] -= 1; rpcAnswer2(name, a); return { data: null, error: { message: 'TypeError: fetch failed', details: '', hint: '', code: '' } }; }
  return rpcAnswer2(name, a);
}
function rpcAnswer2(name, a) {
  switch (name) {
    case 'hub_portal_journal_create': return portalJournalCreate(a);
    case 'hub_portal_journal_submission': return portalJournalSubmission(a);
    case 'bank_visibility_profile_for_identity': { var p = PEOPLE.filter(function (x) { return x.auth === a.p_auth_user_id; })[0]; return { data: p ? [{ profile_id: p.prof }] : [], error: null }; }
    case 'hub_company_books_installed': return { data: true, error: null };
    case 'clickbooks_us_mj_list': return { data: journalListOf(S.__mj), error: null };
    case 'clickbooks_us_mj_accounts': return { data: copy(KTC_ACCOUNTS), error: null };
    case 'clickbooks_us_mj_create': return journalCreate('ktc', a);
    case 'clickbooks_us_mj_decide': return journalDecideFake('ktc', a);
    case 'clickbooks_us_mj_cancel': return journalCancelFake('ktc', a);
    case 'hub_company_journal_list': return { data: journalListOf(S.__cj.filter(function (e) { return e.company_id === a.p_company; })), error: null };
    case 'hub_company_journal_create': return journalCreate('company', a);
    case 'hub_company_journal_decide': return journalDecideFake('company', a);
    case 'hub_company_journal_cancel': return journalCancelFake('company', a);
    case 'clickbooks_us_recon_overview': return { data: copy(S.__recon), error: null };
    case 'hub_portal_close_history': return { data: copy(S.__closeHistory), error: null };
    case 'wave_history_files': return { data: copy(S.__waveFiles[a.p_business] || []), error: null };
    case 'wave_history_file_bytes': { var fb = S.__waveBytes[a.p_sha256]; return { data: fb && fb.business === a.p_business ? [copy(fb)] : [], error: null }; }
  }
  return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.' + name + ' in the schema cache' } };
}
var fakeDb = {
  auth: { getUser: function (t) { var p = PEOPLE.filter(function (x) { return x.token === t; })[0]; return Promise.resolve(p ? { data: { user: { id: p.auth } }, error: null } : { data: { user: null }, error: { message: 'bad token', status: 401 } }); } },
  rpc: function (name, args) { rpcCalls.push({ name: name, args: copy(args || null) }); return Promise.resolve(rpcAnswer(name, args)); },
  from: function (t) { return builder(t); },
  storage: { from: function (bucket) { return { createSignedUrl: function (p, secs, opts) {
    signedCalls.push({ bucket: bucket, path: p, secs: secs, opts: copy(opts || null) }); S.__log.push('signed:' + bucket + ':' + p);
    return Promise.resolve({ data: { signedUrl: 'https://storage.test/signed/' + bucket + '/' + p + '?ttl=' + secs }, error: null });
  } }; } },
};
var stubPath = path.join(__dirname, '.accounting-portal-supabase-stub.js');
fs.writeFileSync(stubPath, 'module.exports = { createClient: function () { return global.__PORTAL_FAKE_DB; } };\n');
global.__PORTAL_FAKE_DB = fakeDb;
// the screens get a small stand-in for React (hooks that keep state and run effects, no browser) and for the Hub's fetch; these
// modules live only in require.cache (no file is written)
var COMP_DIR = path.join(ROOT, 'src', 'components');
var VIRT = { react: path.join(__dirname, '.virtual-mini-react.js'), jsx: path.join(__dirname, '.virtual-mini-jsx-runtime.js'), hubFetch: path.join(__dirname, '.virtual-hub-fetch.js') };
var origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent) {
  if (request === '@supabase/supabase-js') { return stubPath; }
  var from = parent && parent.filename ? String(parent.filename) : '';
  if (from.indexOf(COMP_DIR) === 0) {
    if (request === 'react') { return VIRT.react; }
    if (request === 'react/jsx-runtime') { return VIRT.jsx; }
    if (/\/lib\/hub-fetch$/.test(request)) { return VIRT.hubFetch; }
  }
  return origResolve.apply(this, arguments);
};
function virtualModule(id, exp) { var m = new Module(id); m.filename = id; m.loaded = true; m.exports = exp; require.cache[id] = m; }

// ── the hook stand-in: one mounted screen at a time; state / refs / memo / effects keyed by the component's place in the tree
var FRAG = { fragment: true };
var MR = null; // the mounted root
function el(type, props, key) { return { $el: true, type: type, props: props || {}, key: key === undefined ? null : key }; }
function sameDeps(a, b) { if (!a || !b || a.length !== b.length) { return false; } for (var i = 0; i < a.length; i++) { if (!Object.is(a[i], b[i])) { return false; } } return true; }
function hookKey() { return MR.path + '#' + (MR.idx++); }
var miniReact = {
  useState: function (init) {
    var k = hookKey(); var root = MR;
    if (!Object.prototype.hasOwnProperty.call(root.states, k)) { root.states[k] = typeof init === 'function' ? init() : init; }
    return [root.states[k], function (v) { var nv = typeof v === 'function' ? v(root.states[k]) : v; if (!Object.is(nv, root.states[k])) { root.states[k] = nv; root.dirty = true; } }];
  },
  useRef: function (init) { var k = hookKey(); if (!MR.refs[k]) { MR.refs[k] = { current: init }; } return MR.refs[k]; },
  useMemo: function (fn, deps) { var k = hookKey(); var m = MR.memo[k]; if (m && deps && sameDeps(m.deps, deps)) { return m.v; } var v = fn(); MR.memo[k] = { v: v, deps: deps }; return v; },
  useCallback: function (fn, deps) { return miniReact.useMemo(function () { return fn; }, deps); },
  useEffect: function (fn, deps) { var k = hookKey(); var e = MR.eff[k]; if (!e || !deps || !sameDeps(e.deps, deps)) { MR.pending.push({ k: k, fn: fn, deps: deps }); } },
  Fragment: FRAG,
};
miniReact.useLayoutEffect = miniReact.useEffect;
virtualModule(VIRT.react, miniReact);
virtualModule(VIRT.jsx, { jsx: el, jsxs: el, Fragment: FRAG });
var hubCalls = []; var hubAnswer = null; // hubAnswer(body) → { status, body } | { status, badJson } | Error | Promise of those
virtualModule(VIRT.hubFetch, { hubFetch: function (url, opts) {
  var body = JSON.parse(opts.body); hubCalls.push(body);
  return Promise.resolve(hubAnswer ? hubAnswer(body) : { status: 403, body: { ok: false, error: 'not in this test' } }).then(function (a) {
    if (a instanceof Error) { throw a; }
    return { status: a.status || 200, json: function () { return a.badJson ? Promise.reject(new SyntaxError('Unexpected token <')) : Promise.resolve(copy(a.body)); } };
  });
} });
function renderNode(node, p) {
  if (node === null || node === undefined || typeof node === 'boolean') { return null; }
  if (typeof node === 'string' || typeof node === 'number') { return String(node); }
  if (Array.isArray(node)) { return node.map(function (n, i) { return renderNode(n, p + '/' + (n && n.key !== null && n.key !== undefined ? 'k' + n.key : i)); }); }
  if (!node.$el) { return null; }
  if (typeof node.type === 'function') {
    var cp = p + '/' + (node.type.name || 'C'); var savePath = MR.path; var saveIdx = MR.idx;
    MR.path = cp; MR.idx = 0;
    var out = node.type(node.props);
    MR.path = savePath; MR.idx = saveIdx;
    return renderNode(out, cp);
  }
  if (node.type === FRAG) { return renderNode(node.props.children, p + '/f'); }
  return { type: node.type, props: node.props, children: renderNode(node.props.children, p + '/' + node.type) };
}
function mount(Comp, props) { MR = { states: {}, refs: {}, memo: {}, eff: {}, pending: [], dirty: false, path: '', idx: 0, Comp: Comp, props: props, tree: null }; rerender(); return MR; }
function rerender() {
  MR.dirty = false; MR.pending = [];
  MR.tree = renderNode(el(MR.Comp, MR.props), 'root');
  var run = MR.pending; MR.pending = [];
  run.forEach(function (e) { var old = MR.eff[e.k]; if (old && typeof old.cleanup === 'function') { old.cleanup(); } MR.eff[e.k] = { deps: e.deps, cleanup: e.fn() }; });
}
async function settle() { for (var i = 0; i < 50; i++) { await new Promise(function (r) { setImmediate(r); }); if (MR.dirty) { rerender(); } else if (i > 3) { return; } } }
function textOf(n) { if (n === null || n === undefined) { return ''; } if (typeof n === 'string') { return n; } if (Array.isArray(n)) { return n.map(textOf).join(''); } return textOf(n.children); }
function findAll(n, pred, out) { out = out || []; if (Array.isArray(n)) { n.forEach(function (x) { findAll(x, pred, out); }); } else if (n && typeof n === 'object') { if (pred(n)) { out.push(n); } findAll(n.children, pred, out); } return out; }
function button(label) { return findAll(MR.tree, function (n) { return n.type === 'button' && textOf(n).trim() === label; })[0] || null; }
function buttonsLike(re) { return findAll(MR.tree, function (n) { return n.type === 'button' && re.test(textOf(n)); }); }
function control(pred) { return findAll(MR.tree, function (n) { return (n.type === 'input' || n.type === 'select') && pred(n.props); })[0] || null; }
async function type(pred, value) { var c = control(pred); if (!c) { throw new Error('no control for ' + pred); } c.props.onChange({ target: { value: value } }); await settle(); }
async function click(label) { var bt = button(label); if (!bt) { throw new Error('no button "' + label + '" in: ' + textOf(MR.tree).slice(0, 400)); } bt.props.onClick({ preventDefault: function () {} }); await settle(); }
function screenText() { return textOf(MR.tree); }

var route = require('../src/app/api/accounting/accountant/route.js');
var AA = require('../src/lib/accountant-access.js');
var PS = require('../src/lib/accounting-portal-server.js');
var EX = require('../src/lib/accounting-portal-export.js');

function grant(p, perms) {
  S.module_permissions = S.module_permissions.filter(function (m) { return m.user_id !== p.prof; })
    .concat((perms || []).map(function (g) { return { user_id: p.prof, module_name: g, has_access: true }; }));
}
async function call(p, body) {
  rpcCalls = []; signedCalls = [];
  var auditBefore = S.hub_audit_log.length; var logBefore = S.__log.length;
  var r = await route.POST(new Request('https://hub.test/api/accounting/accountant', { method: 'POST', body: JSON.stringify(body),
    headers: { authorization: 'Bearer ' + p.token, origin: 'https://hub.test', 'content-type': 'application/json' } }));
  var j = await r.json();
  return { status: r.status, j: j, rpc: rpcCalls.slice(), signed: signedCalls.slice(), newAudit: S.hub_audit_log.slice(auditBefore), log: S.__log.slice(logBefore) };
}
async function fresh(p, perms, body, tweak) { S = withBytes(fixture()); if (tweak) { tweak(S); } grant(p, perms); return call(p, body); }
function b(action, co, extra) { return Object.assign({ action: action, company: co }, extra || {}); }
var NOV = { from: '2026-11-01', to: '2026-11-30' };
var WIDE = { from: '2025-01-01', to: '2026-12-31' };
function per(action, co, extra) { return b(action, co, Object.assign({}, NOV, extra || {})); }
function jLines(co, amt) {
  var a = String(amt || '10.00');
  if (co === 'ktc') { return [{ account_id: 'acct-office', debit: a }, { account_id: 'acct-equity', credit: a }]; }
  if (co === 'nextrade') { return [{ category_key: 'freight', debit: a }, { category_key: 'nt_office', credit: a }]; }
  return [{ category_key: 'rent', debit: a }, { category_key: 'rt_fees', credit: a }];
}
// a fresh submission number for each form (the screen makes one per form)
var reqSeq = 0;
function rq() { reqSeq += 1; return 'bbbbbbbb-0000-4000-8000-' + ('000000000000' + reqSeq).slice(-12); }
function jWrite(co, extra) { return b('journal_write', co, Object.assign({ request_id: rq(), date: '2026-11-25', description: 'Test reclass entry', lines: jLines(co) }, extra || {})); }
function isJournalRpc(x) { return /journal|_mj_/.test(x.name); }
function auditFor(id) { return S.hub_audit_log.filter(function (x) { return x.entity_id === id && x.action === 'journal_entry_written'; }); }
function ids(list) { return (list || []).map(function (x) { return x.id; }); }
function has(list, id) { return ids(list).indexOf(id) >= 0; }
function byId(list, id) { return (list || []).filter(function (x) { return x.id === id; })[0] || null; }
function rpcNames(res) { return res.rpc.map(function (x) { return x.name; }); }
function wrote(res) { return res.rpc.some(function (x) { return /_(create|decide|cancel)$/.test(x.name); }); }
function isCreate(x) { return /journal_create$|mj_create$/.test(x.name); }
function isDecide(x) { return /journal_decide$|mj_decide$/.test(x.name); }
function isCancel(x) { return /journal_cancel$|mj_cancel$/.test(x.name); }
function mj(id) { return S.__mj.filter(function (e) { return e.id === id; })[0] || null; }
function cj(id) { return S.__cj.filter(function (e) { return e.id === id; })[0] || null; }
function str(x) { return JSON.stringify(x); }
var COS = ['ktc', 'nextrade', 'rtm'];
var PORTAL = ['sales', 'purchases', 'journal', 'close', 'documents'];

(async function () {
  try {
    console.log('1. switch × company — every portal area, every company, through the real route');
    var AREA_ACTIONS = [
      ['sales', 'sales', function (co) { return per('sales', co); }],
      ['purchases', 'purchases', function (co) { return per('purchases', co); }],
      ['close', 'close_status', function (co) { return per('close_status', co); }],
      ['close', 'audit_trail', function (co) { return per('audit_trail', co); }],
      ['documents', 'documents', function (co) { return per('documents', co); }],
      ['journal', 'journal_write', function (co) { return jWrite(co); }],
      ['journal', 'journal_check', function (co) { return b('journal_check', co, { request_id: rq() }); }],
      ['journal', 'journal_list', function (co) { return per('journal_list', co); }]];
    for (var ai = 0; ai < PORTAL.length; ai++) {
      for (var oi = 0; oi < COS.length; oi++) {
        var A = PORTAL[ai]; var on = COS[oi];
        S = withBytes(fixture()); grant(P.acct, [AA.accountantPerm(A, on)]);
        var wrong = [];
        var sc = await call(P.acct, { action: 'scope' });
        COS.forEach(function (c) {
          PORTAL.forEach(function (ar) { if ((sc.j.companies[c][ar] === true) !== (c === on && ar === A)) { wrong.push('scope ' + c + '.' + ar); } });
          if ((sc.j.companies[c].journal_view === true) !== (c === on && A === 'journal')) { wrong.push('scope ' + c + '.journal_view'); }
          if (sc.j.companies[c].bank || sc.j.companies[c].categories || sc.j.companies[c].reports) { wrong.push('scope ' + c + ' other areas on'); }
        });
        for (var ci = 0; ci < COS.length; ci++) {
          for (var xi = 0; xi < AREA_ACTIONS.length; xi++) {
            var co = COS[ci]; var aa = AREA_ACTIONS[xi];
            var res = await call(P.acct, aa[2](co));
            var want = aa[0] === A && co === on;
            if ((res.status === 200) !== want || (!want && res.status !== 403)) { wrong.push(aa[1] + ' ' + co + ' → ' + res.status + ' ' + (res.j.error || '')); }
            if (!want && (wrote(res) || res.newAudit.length)) { wrong.push('refused ' + aa[1] + ' ' + co + ' still wrote'); }
          }
        }
        check(A + ' switched on for ' + on + ' only → that area for ' + on + ' only (scope says so), every other company and area 403, nothing written', wrong.length === 0, wrong);
      }
    }
    S = withBytes(fixture());
    var supWrong = [];
    for (var sci = 0; sci < COS.length; sci++) {
      for (var sxi = 0; sxi < AREA_ACTIONS.length; sxi++) { var sr = await call(P.sup, AREA_ACTIONS[sxi][2](COS[sci])); if (sr.status !== 200) { supWrong.push(AREA_ACTIONS[sxi][1] + ' ' + COS[sci] + ' ' + sr.status + ' ' + (sr.j.error || '')); } }
    }
    var supScope = await call(P.sup, { action: 'scope' });
    check('the super admin (no switches at all): every portal area for every company → 200, scope all on, no window', supWrong.length === 0 && supScope.j.super_admin === true && supScope.j.window_from === null &&
      COS.every(function (c) { return PORTAL.concat(['journal_view', 'bank', 'reports']).every(function (ar) { return supScope.j.companies[c][ar] === true; }); }), supWrong.concat([supScope.j]));
    var noneAtAll = await fresh(P.acct, ['pnl.view', 'bills.view', 'invoices.view', 'journals.approve'], per('sales', 'ktc'));
    check('an accountant with ordinary Hub switches but no portal switch → 403', noneAtAll.status === 403 && /not switched on/.test(noneAtAll.j.error), noneAtAll.j);
    var badCo = await fresh(P.sup, [], per('sales', 'egypt'));
    check('a company that is not KTC / Nextrade / RTM is refused (even the super admin)', badCo.status === 400, badCo.j);

    console.log('2. US and Egypt never mix');
    var EG = [I.ie, I.iegp, CCE, 'EG-1', 'EG-2', 'Egypt Buyer', 'Egypt credit'];
    function noEgypt(j) { var s = str(j); return EG.every(function (x) { return s.indexOf(x) < 0; }); }
    var sa = await fresh(P.acct, ['accountant.sales.ktc'], per('sales', 'ktc'));
    var saSup = await fresh(P.sup, [], per('sales', 'ktc'));
    check('sales: an Egypt-business invoice and a KTC invoice in Egyptian pounds never appear (invoices / customers / open / write-offs / credits) — accountant and super admin', sa.status === 200 && saSup.status === 200 && noEgypt(sa.j) && noEgypt(saSup.j) &&
      ['invoices', 'customers', 'open', 'writeoffs', 'credits'].every(function (k) { return Array.isArray(sa.j[k]); }), [sa.j.invoices, sa.j.customers]);
    var c1 = byId((sa.j.customers || []).map(function (c) { return Object.assign({ id: c.customer_id }, c); }), C.c1);
    check('… the customer who also has an Egyptian-pound invoice: only the US balance (680, never + 7,000 EGP)', c1 && c1.open_balance === 680 && c1.currency === 'USD' && (sa.j.customers || []).every(function (c) { return c.currency !== 'EGP'; }), c1);
    var stC1 = await fresh(P.acct, ['accountant.sales.ktc'], per('sales_statement', 'ktc', { customer_id: C.c1, currency: 'EGP' }));
    check('customer statement: the EGP invoice is not a line and EGP is not offered as a currency (asking for EGP gives USD)', stC1.status === 200 && stC1.j.currency === 'USD' && str(stC1.j.currencies) === '["USD"]' && noEgypt(stC1.j), stC1.j);
    var stCE = await fresh(P.sup, [], per('sales_statement', 'ktc', { customer_id: C.ce }));
    check('customer statement of the Egypt customer → 404 (super admin too)', stCE.status === 404 && noEgypt(stCE.j), stCE.j);
    var siE = await fresh(P.sup, [], b('sales_invoice', 'ktc', { id: I.ie }));
    var siEgp = await fresh(P.sup, [], b('sales_invoice', 'ktc', { id: I.iegp }));
    var siEa = await fresh(P.acct, ['accountant.sales.ktc'], b('sales_invoice', 'ktc', { id: I.iegp }));
    check('sales_invoice for the Egypt-business invoice and for the EGP invoice → 404, nothing named (super admin and accountant)', siE.status === 404 && siEgp.status === 404 && siEa.status === 404 && noEgypt(siE.j) && noEgypt(siEgp.j), [siE.j, siEgp.j]);
    var blSup = await fresh(P.sup, [], per('bank_lines', 'ktc'));
    var blSupAll = [];
    for (var bi = 0; bi < COS.length; bi++) { var blc = await call(P.sup, per('bank_lines', COS[bi])); blSupAll = blSupAll.concat(ids(blc.j.lines)); }
    check('bank_lines (super admin, every company): the KANDIL EGYPT line never appears', blSup.status === 200 && blSupAll.indexOf(L.e1) < 0 && str(blSup.j).indexOf('KANDIL') < 0 && blSupAll.length > 5, blSupAll);
    var ldE = await fresh(P.sup, [], b('line_detail', 'ktc', { id: L.e1 }));
    check('line_detail of the Egypt line → 404', ldE.status === 404 && str(ldE.j).indexOf('KANDIL') < 0, ldE.j);
    var ld7 = await fresh(P.sup, [], b('line_detail', 'ktc', { id: L.k7 }));
    check('line_detail of a KTC line that paid the EGP invoice: the invoice is never named', ld7.status === 200 && ld7.j.invoices.length === 0 && noEgypt(ld7.j), ld7.j);

    console.log('3. the company fence — another company\'s id is "not found"');
    var ALLP = ['accountant.sales.ktc', 'accountant.sales.nextrade', 'accountant.sales.rtm', 'accountant.purchases.ktc', 'accountant.purchases.nextrade', 'accountant.purchases.rtm',
      'accountant.bank.ktc', 'accountant.bank.nextrade', 'accountant.bank.rtm'];
    var f1 = await fresh(P.acct, ALLP, b('sales_invoice', 'ktc', { id: I.ni1 }));
    var f2 = await fresh(P.acct, ALLP, b('sales_invoice', 'nextrade', { id: I.i1 }));
    var f3 = await fresh(P.acct, ALLP, b('sales_invoice', 'rtm', { id: I.i1 }));
    check('sales_invoice: a Nextrade invoice asked as KTC, a KTC invoice asked as Nextrade or RTM → 404, nothing leaked', f1.status === 404 && f2.status === 404 && f3.status === 404 &&
      str([f1.j, f2.j, f3.j]).indexOf('INV-1') < 0 && str([f1.j, f2.j, f3.j]).indexOf('NT-INV-1') < 0, [f1.j, f2.j, f3.j]);
    var f4 = await fresh(P.acct, ALLP, b('purchase_bill', 'nextrade', { id: B.b1 }));
    var f5 = await fresh(P.acct, ALLP, b('purchase_bill', 'ktc', { id: B.be }));
    var f5s = await fresh(P.sup, [], b('purchase_bill', 'ktc', { id: B.be }));
    check('purchase_bill: a KTC bill asked as Nextrade, an Egypt-business bill asked as KTC (even by the super admin) → 404', f4.status === 404 && f5.status === 404 && f5s.status === 404 && str([f4.j, f5.j, f5s.j]).indexOf('A-100') < 0 && str([f5.j, f5s.j]).indexOf('E-1') < 0, [f4.j, f5.j]);
    var f6 = await fresh(P.acct, ALLP, b('line_detail', 'ktc', { id: L.n1 }));
    var f7 = await fresh(P.acct, ALLP, b('line_detail', 'nextrade', { id: L.k1 }));
    var f8 = await fresh(P.acct, ALLP, b('line_detail', 'rtm', { id: L.n1 }));
    check('line_detail: another company\'s line → 404, its description never sent', f6.status === 404 && f7.status === 404 && f8.status === 404 && str([f6.j, f7.j, f8.j]).indexOf('FREIGHT CO') < 0 && str(f7.j).indexOf('OFFICE STORE') < 0, [f6.j, f7.j, f8.j]);
    var f9 = await fresh(P.acct, ['accountant.sales.ktc'], b('sales_invoice', 'ktc', { id: 'not-a-uuid' }));
    check('a malformed id → 400 "Pick one invoice"', f9.status === 400, f9.j);

    console.log('4. private bank accounts');
    var pa = await fresh(P.acct, ['accountant.bank.ktc', 'bank.view_private'], per('bank_lines', 'ktc'));
    check('bank_lines: lines on the private account are left out (counted) — an accountant never holds "view private" even if switched', pa.status === 200 && !has(pa.j.lines, L.k2) && !has(pa.j.lines, L.k6) && pa.j.private_left_out === 2 && str(pa.j).indexOf('Private Card') < 0, pa.j.private_left_out);
    var paS = await fresh(P.sup, [], per('bank_lines', 'ktc'));
    check('… the super admin sees them (nothing left out)', has(paS.j.lines, L.k2) && has(paS.j.lines, L.k6) && paS.j.private_left_out === 0, paS.j.private_left_out);
    var paStaff = await fresh(P.staff, ['accountant.bank.ktc', 'bank.view_private'], per('bank_lines', 'ktc'));
    check('… staff WITH "Bank: view private accounts" see them', paStaff.status === 200 && has(paStaff.j.lines, L.k2) && paStaff.j.private_left_out === 0, paStaff.j.private_left_out);
    var ldP = await fresh(P.acct, ['accountant.bank.ktc'], b('line_detail', 'ktc', { id: L.k2 }));
    var ldPs = await fresh(P.sup, [], b('line_detail', 'ktc', { id: L.k2 }));
    check('line_detail of a private-account line: 404 for the accountant, shown to the super admin', ldP.status === 404 && str(ldP.j).indexOf('PRIVATE') < 0 && ldPs.status === 200 && ldPs.j.line.account === 'Private Card ••0000', [ldP.j, ldPs.j.line]);
    var puA = await fresh(P.acct, ['accountant.purchases.ktc'], per('purchases', 'ktc'));
    var p2a = byId(puA.j.payments, PAY.p2);
    check('purchases: a payment made from the private account says "Private account" — the account name and ••0000 never sent', p2a && p2a.account === 'Private account' && str(puA.j).indexOf('Private Card') < 0 && str(puA.j).indexOf('••0000') < 0, p2a);
    var puS = await fresh(P.sup, [], per('purchases', 'ktc'));
    check('… the super admin sees "Private Card ••0000"', byId(puS.j.payments, PAY.p2).account === 'Private Card ••0000', byId(puS.j.payments, PAY.p2));
    var pbA = await fresh(P.acct, ['accountant.purchases.ktc'], b('purchase_bill', 'ktc', { id: B.b2 }));
    check('purchase_bill: the same label on the bill\'s own payments', pbA.status === 200 && pbA.j.payments.some(function (x) { return x.id === PAY.p2 && x.account === 'Private account'; }) && str(pbA.j).indexOf('Private Card') < 0, pbA.j.payments);
    var siA = await fresh(P.acct, ['accountant.sales.ktc'], b('sales_invoice', 'ktc', { id: I.i2 }));
    var ip2 = byId(siA.j.payments, PAY.ip2);
    check('sales_invoice: a customer payment into the private account → bank line account "Private account"', siA.status === 200 && ip2 && ip2.bank_line && ip2.bank_line.account === 'Private account' && str(siA.j).indexOf('Private Card') < 0, ip2);
    var dupA = await fresh(P.acct, ['accountant.bank.ktc'], per('bank_lines', 'ktc'));
    check('duplicates on a private account are not counted for a person who cannot see the account', dupA.j.duplicates_left_out === 1, dupA.j.duplicates_left_out);

    console.log('5. payroll — accountants always, staff only with "Tax pack: payroll"');
    var routeSrc = read('src/app/api/accounting/accountant/route.js');
    check('the payroll switch the route counts is "tax_pack.payroll" (and the role decides for accountants)', /payroll: seesPayroll\(ctx\.role, has\('tax_pack\.payroll'\)\)/.test(routeSrc) && AA.seesPayroll('accountant', false) === true && AA.seesPayroll('accounting_manager', false) === false && AA.seesPayroll('accounting_manager', true) === true);
    var pyA = await fresh(P.acct, ['accountant.purchases.ktc'], per('purchases', 'ktc'));
    var pySt = await fresh(P.staff, ['accountant.purchases.ktc'], per('purchases', 'ktc'));
    var pyStP = await fresh(P.staff, ['accountant.purchases.ktc', 'tax_pack.payroll'], per('purchases', 'ktc'));
    check('purchases: the accountant (no payroll switch) sees the payroll bill and its payment', has(pyA.j.bills, B.bp) && has(pyA.j.payments, PAY.pp) && pyA.j.payroll_hidden === false, ids(pyA.j.bills));
    check('… staff without "Tax pack: payroll": the payroll bill, its payment and its vendor are left out (payroll_hidden, said in the notes)', pySt.status === 200 && !has(pySt.j.bills, B.bp) && !has(pySt.j.payments, PAY.pp) &&
      pySt.j.vendors.every(function (v) { return v.vendor !== 'Sample Payroll Co'; }) && pySt.j.payroll_hidden === true && pySt.j.notes.some(function (n) { return /Payroll bills/.test(n); }) && str(pySt.j).indexOf('PR-1') < 0, pySt.j.bills);
    check('… staff WITH "Tax pack: payroll" see it', has(pyStP.j.bills, B.bp) && pyStP.j.payroll_hidden === false);
    var pbSt = await fresh(P.staff, ['accountant.purchases.ktc'], b('purchase_bill', 'ktc', { id: B.bp }));
    var vsSt = await fresh(P.staff, ['accountant.purchases.ktc'], per('vendor_statement', 'ktc', { vendor: 'Sample Payroll Co' }));
    check('… and asking for the payroll bill or its vendor statement → 404 for that staff', pbSt.status === 404 && vsSt.status === 404 && str([pbSt.j, vsSt.j]).indexOf('PR-1') < 0, [pbSt.j, vsSt.j]);
    var blA = await fresh(P.acct, ['accountant.bank.ktc', 'accountant.bank.nextrade'], per('bank_lines', 'ktc'));
    var blAn = await call(P.acct, per('bank_lines', 'nextrade'));
    check('bank_lines: the accountant sees the KTC payroll line and the Nextrade payroll-category line (nothing left out)', has(blA.j.lines, L.k3) && blA.j.payroll_left_out === 0 && has(blAn.j.lines, L.n2) && blAn.j.payroll_left_out === 0);
    var blSt = await fresh(P.staff, ['accountant.bank.ktc', 'accountant.bank.nextrade'], per('bank_lines', 'ktc'));
    var blStn = await call(P.staff, per('bank_lines', 'nextrade'));
    check('… staff without the switch: the KTC payroll line is never returned, the Nextrade payroll-category line left out and counted', blSt.status === 200 && !has(blSt.j.lines, L.k3) && str(blSt.j).indexOf('ADP PAYROLL') < 0 &&
      !has(blStn.j.lines, L.n2) && blStn.j.payroll_left_out === 1 && has(blStn.j.lines, L.n1), [ids(blSt.j.lines), blStn.j.payroll_left_out]);
    var ldSt = await fresh(P.staff, ['accountant.bank.ktc'], b('line_detail', 'ktc', { id: L.k3 }));
    check('… and line_detail of the payroll line → 404 for that staff', ldSt.status === 404, ldSt.j);
    var jlA = await fresh(P.acct, ['accountant.journal.ktc'], per('journal_list', 'ktc'));
    var jlSt = await fresh(P.staff, ['accountant.journal.ktc'], per('journal_list', 'ktc'));
    check('journal_list: the accountant sees the payroll entry; staff without the switch do not (payroll_left_out 1)', has(jlA.j.entries, J.jkp) && jlA.j.payroll_left_out === 0 && !has(jlSt.j.entries, J.jkp) && jlSt.j.payroll_left_out === 1 && has(jlSt.j.entries, J.jk1), [ids(jlA.j.entries), ids(jlSt.j.entries)]);
    var dcA = await fresh(P.acct, ['accountant.documents.ktc'], per('documents', 'ktc'));
    var dcSt = await fresh(P.staff, ['accountant.documents.ktc'], per('documents', 'ktc'));
    check('documents: the accountant sees the payroll report file and the payroll bill\'s file; staff without the switch see neither (said in a note)', dcA.status === 200 && dcA.j.archive.some(function (f) { return f.id === SHA_PAY; }) && dcA.j.bills.some(function (x) { return x.id === B.bp; }) &&
      dcSt.status === 200 && !dcSt.j.archive.some(function (f) { return f.id === SHA_PAY; }) && dcSt.j.archive.some(function (f) { return f.id === SHA_LIST; }) && !dcSt.j.bills.some(function (x) { return x.id === B.bp; }) &&
      dcSt.j.notes.some(function (n) { return /payroll/i.test(n); }), [dcSt.j.archive, dcSt.j.notes]);
    var arSt = await fresh(P.staff, ['accountant.documents.ktc'], b('document_open', 'ktc', { kind: 'archive', business: 'ktc', id: SHA_PAY }));
    var arSt2 = await call(P.staff, b('document_open', 'ktc', { kind: 'archive', business: 'ktc', id: SHA_LIST }));
    var arA = await fresh(P.acct, ['accountant.documents.ktc'], b('document_open', 'ktc', { kind: 'archive', business: 'ktc', id: SHA_PAY }));
    check('the payroll archive file → 403 for staff without the switch (no bytes, no history line); a list file opens for them; the accountant opens the payroll file', arSt.status === 403 && !arSt.j.base64 && arSt.newAudit.length === 0 &&
      arSt2.status === 200 && Buffer.from(arSt2.j.base64, 'base64').toString() === 'a,b,c' && arA.status === 200 && Buffer.from(arA.j.base64, 'base64').toString() === 'PDF!' && arA.newAudit.some(function (x) { return x.action === 'document_opened'; }), [arSt.j, arSt2.status, arA.status]);
    var bpSt = await fresh(P.staff, ['accountant.documents.ktc'], b('document_open', 'ktc', { kind: 'bill', id: B.bp }));
    check('… and the payroll bill\'s file → 404 for that staff, no link made', bpSt.status === 404 && bpSt.signed.length === 0, bpSt.j);

    console.log('6. journal entries — write, wait, a DIFFERENT person approves');
    S = withBytes(fixture());
    grant(P.acct, ['accountant.journal.ktc', 'accountant.journal.nextrade']);
    grant(P.staff, ['accountant.journal.ktc', 'journals.approve']);
    grant(P.appr, ['journals.approve', 'tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.nextrade']);
    var w1b = jWrite('ktc', { description: 'Accountant entry A', actor: P.sup.auth, p_actor: P.sup.auth, created_by: P.sup.auth });
    var w1 = await call(P.acct, w1b);
    var cr1 = w1.rpc.filter(isCreate); var JA = w1.j.id; var eA = mj(JA);
    check('KTC: written through the ONE portal step hub_portal_journal_create (company "ktc", the form\'s submission number, the signed-in person — an actor in the body is ignored) → waiting', w1.status === 200 && w1.j.status === 'waiting' && w1.j.replayed === false && w1.j.request_id === w1b.request_id &&
      cr1.length === 1 && cr1[0].name === 'hub_portal_journal_create' && cr1[0].args.p_company === 'ktc' && cr1[0].args.p_request_id === w1b.request_id &&
      cr1[0].args.p_actor === P.acct.auth && cr1[0].args.p_actor_name === 'Test Accountant' && cr1[0].args.p_lines[0].debit_cents === 1000 && cr1[0].args.p_lines[0].account_id === 'acct-office' && eA && eA.status === 'pending' && eA.created_by === P.acct.auth, [w1.j, cr1]);
    check('… the server never calls the ledger\'s own create steps directly (clickbooks_us_mj_create / hub_company_journal_create)', !w1.rpc.some(function (x) { return x.name === 'clickbooks_us_mj_create' || x.name === 'hub_company_journal_create'; }), rpcNames(w1));
    check('… one audit line "journal_entry_written" by the writer, waiting approval, with the submission number (no payroll flag)', w1.newAudit.length === 1 && w1.newAudit[0].action === 'journal_entry_written' && w1.newAudit[0].actor_id === P.acct.prof && w1.newAudit[0].entity_id === JA &&
      w1.newAudit[0].details.status === 'waiting approval' && w1.newAudit[0].details.request_id === w1b.request_id && w1.newAudit[0].details.payroll === undefined, w1.newAudit);
    var l1 = await call(P.acct, per('journal_list', 'ktc'));
    var rA = byId(l1.j.entries, JA);
    var probe1 = l1.rpc.filter(function (x) { return x.name === 'hub_portal_journal_submission'; });
    check('… the list shows it waiting, as mine, with the writer\'s name and balanced lines; the payroll account is not offered', rA && rA.status === 'waiting' && rA.mine === true && rA.written_by === 'Test Accountant' && rA.balanced === true && rA.debits === 10 &&
      l1.j.can_write === true && l1.j.write_note === null && l1.j.accounts.length === 2 && l1.j.accounts.every(function (a) { return a.id !== 'acct-payroll'; }), [rA, l1.j.accounts]);
    check('… can_write only after the list asked the one-entry-per-submission step (as the signed-in person)', probe1.length === 1 && probe1[0].args.p_actor === P.acct.auth, probe1);
    var d1 = await call(P.acct, b('journal_decide', 'ktc', { id: JA, approve: true }));
    check('an accountant (no "Journals: approve") cannot approve → 403, the decide step never called', d1.status === 403 && !d1.rpc.some(isDecide) && mj(JA).status === 'pending', d1.j);
    var w2 = await call(P.staff, jWrite('ktc', { description: 'Clerk entry S' })); var JS = w2.j.id;
    var d2 = await call(P.staff, b('journal_decide', 'ktc', { id: JS, approve: true }));
    check('the writer cannot approve their own entry (even holding "Journals: approve") → 409, the decide step never called', w2.status === 200 && d2.status === 409 && /second person/.test(d2.j.error) && !d2.rpc.some(isDecide) && mj(JS).status === 'pending', d2.j);
    var d2r = await call(P.staff, b('journal_decide', 'ktc', { id: JS, approve: false, note: 'Rejecting my own entry' }));
    check('… nor reject it → 409, never called', d2r.status === 409 && !d2r.rpc.some(isDecide) && mj(JS).status === 'pending', d2r.j);
    var fakeSelf = rpcAnswer('clickbooks_us_mj_decide', { p_id: JS, p_approve: true, p_note: '', p_actor: P.staff.auth });
    check('(the database stand-in refuses it too, as the SQL does)', fakeSelf.error && /second person/.test(fakeSelf.error.message) && mj(JS).status === 'pending' && /r\.created_by = p_actor then raise exception/.test(read('sql/accounting-portal-journal.sql')));
    var d3 = await call(P.appr, b('journal_decide', 'ktc', { id: JS, approve: true }));
    var dc3 = d3.rpc.filter(isDecide);
    check('a DIFFERENT person with "Journals: approve" (staff, Reports open) approves → approved, decided by them, audit "journal_entry_approved"', d3.status === 200 && d3.j.status === 'approved' && dc3.length === 1 && dc3[0].name === 'clickbooks_us_mj_decide' &&
      dc3[0].args.p_actor === P.appr.auth && mj(JS).status === 'approved' && mj(JS).decided_by_name === 'Test Approver' && d3.newAudit.length === 1 && d3.newAudit[0].action === 'journal_entry_approved', [d3.j, dc3]);
    var d3b = await call(P.appr, b('journal_decide', 'ktc', { id: JS, approve: true }));
    check('… approving it again → 409 (already approved), never called', d3b.status === 409 && !d3b.rpc.some(isDecide), d3b.j);
    var d4 = await call(P.staff, b('journal_decide', 'ktc', { id: JA, approve: false, note: 'no' }));
    check('reject needs a note of at least 5 characters → 400, never called', d4.status === 400 && !d4.rpc.some(isDecide) && mj(JA).status === 'pending', d4.j);
    var d5 = await call(P.staff, b('journal_decide', 'ktc', { id: JA, approve: false, note: 'Wrong account used' }));
    var l5 = await call(P.acct, per('journal_list', 'ktc'));
    check('reject with a reason → rejected; the list shows it rejected with the reason and who', d5.status === 200 && d5.j.status === 'rejected' && mj(JA).status === 'rejected' && byId(l5.j.entries, JA).status === 'rejected' &&
      byId(l5.j.entries, JA).note === 'Wrong account used' && byId(l5.j.entries, JA).decided_by === 'Test Clerk' && d5.newAudit[0].action === 'journal_entry_rejected', [d5.j, byId(l5.j.entries, JA)]);
    var w6 = await call(P.acct, jWrite('ktc', { description: 'Entry to take back' })); var JC = w6.j.id;
    var c1x = await call(P.staff, b('journal_cancel', 'ktc', { id: JC }));
    check('cancel by someone who did not write it → 403, never called', c1x.status === 403 && /Only the person who wrote it/.test(c1x.j.error) && !c1x.rpc.some(isCancel) && mj(JC).status === 'pending', c1x.j);
    var c2x = await call(P.acct, b('journal_cancel', 'ktc', { id: JC }));
    check('the writer takes it back → cancelled (audit "journal_entry_cancelled")', c2x.status === 200 && c2x.j.status === 'cancelled' && mj(JC).status === 'cancelled' && c2x.rpc.filter(isCancel).length === 1 && c2x.newAudit[0].action === 'journal_entry_cancelled', c2x.j);
    var l2 = await call(P.appr, per('journal_list', 'ktc'));
    check('the list opens with Reports (Tax pack view + the company) without the journal switch — read only: can_write false, no accounts offered', l2.status === 200 && l2.j.can_write === false && l2.j.accounts.length === 0 && l2.j.can_approve === true && has(l2.j.entries, JS), l2.j);
    var w7 = await call(P.appr, jWrite('ktc'));
    check('… writing needs "Write journal entries" → 403, nothing saved', w7.status === 403 && !w7.rpc.some(isCreate) && w7.newAudit.length === 0, w7.j);
    var w8 = await call(P.acct, jWrite('ktc', { description: 'Entry for the owner' }));
    var d8 = await call(P.sup, b('journal_decide', 'ktc', { id: w8.j.id, approve: true }));
    check('the super admin approves an entry someone else wrote', d8.status === 200 && mj(w8.j.id).status === 'approved' && d8.rpc.filter(isDecide)[0].args.p_actor === P.sup.auth, d8.j);
    var w9 = await call(P.acct, jWrite('nextrade', { description: 'Nextrade reclass' }));
    var cr9 = w9.rpc.filter(isCreate);
    check('Nextrade: written through hub_portal_journal_create (company "nextrade" → its own books, category lines in cents, the writer as actor) → waiting', w9.status === 200 && w9.j.status === 'waiting' && cr9.length === 1 && cr9[0].name === 'hub_portal_journal_create' &&
      cr9[0].args.p_company === 'nextrade' && cr9[0].args.p_actor === P.acct.auth && cr9[0].args.p_lines[0].category_key === 'freight' && cr9[0].args.p_lines[0].debit_cents === 1000 && cj(w9.j.id).status === 'pending' && cj(w9.j.id).company_id === NT &&
      w9.newAudit[0].action === 'journal_entry_written' && w9.newAudit[0].details.company === 'nextrade', [w9.j, cr9]);
    var l9 = await call(P.acct, per('journal_list', 'nextrade'));
    check('… the Nextrade list: the new entry waiting (mine) and the clerk\'s waiting entry (not mine); category names shown', l9.status === 200 && byId(l9.j.entries, w9.j.id).status === 'waiting' && byId(l9.j.entries, w9.j.id).mine === true &&
      byId(l9.j.entries, J.jn1).mine === false && byId(l9.j.entries, J.jn1).lines[0].account === 'Freight', l9.j.entries);
    var d9 = await call(P.appr, b('journal_decide', 'nextrade', { id: w9.j.id, approve: true }));
    check('… a different person approves it through hub_company_journal_decide (company + actor passed)', d9.status === 200 && cj(w9.j.id).status === 'approved' && d9.rpc.filter(isDecide)[0].name === 'hub_company_journal_decide' && d9.rpc.filter(isDecide)[0].args.p_company === NT && d9.rpc.filter(isDecide)[0].args.p_actor === P.appr.auth, d9.j);
    var d9b = await call(P.acct, b('journal_decide', 'nextrade', { id: J.jn1, approve: true }));
    check('… the accountant cannot approve the clerk\'s Nextrade entry → 403', d9b.status === 403 && !d9b.rpc.some(isDecide) && cj(J.jn1).status === 'pending', d9b.j);
    var d9c = await call(P.appr, b('journal_decide', 'rtm', { id: J.jn1, approve: true }));
    check('an approver whose RTM journal entries are not open → 403, nothing read or called', d9c.status === 403 && d9c.rpc.filter(function (x) { return /journal/.test(x.name); }).length === 0, d9c.j);
    var w10 = await call(P.sup, jWrite('rtm', { description: 'RTM fees reclass' }));
    check('RTM: the super admin writes through hub_portal_journal_create (company "rtm" → RTM\'s books)', w10.status === 200 && w10.rpc.filter(isCreate).length === 1 && w10.rpc.filter(isCreate)[0].name === 'hub_portal_journal_create' && w10.rpc.filter(isCreate)[0].args.p_company === 'rtm' && cj(w10.j.id).company_id === RT, w10.j);
    // refusals before the database is called
    S = withBytes(fixture()); grant(P.acct, ['accountant.journal.ktc', 'accountant.journal.nextrade']);
    var BAD = [
      ['debits and credits differ', jWrite('ktc', { lines: [{ account_id: 'acct-office', debit: '10.00' }, { account_id: 'acct-equity', credit: '9.00' }] }), 400],
      ['only one line', jWrite('ktc', { lines: [{ account_id: 'acct-office', debit: '10.00' }] }), 400],
      ['a date in the future', jWrite('ktc', { date: '2099-01-01' }), 400],
      ['a description under 5 characters', jWrite('ktc', { description: 'abc' }), 400],
      ['debit AND credit on one line', jWrite('ktc', { lines: [{ account_id: 'acct-office', debit: '10.00', credit: '10.00' }, { account_id: 'acct-equity', credit: '10.00' }] }), 400],
      ['an account that is not KTC\'s', jWrite('ktc', { lines: [{ account_id: 'freight', debit: '10' }, { account_id: 'acct-equity', credit: '10' }] }), 400],
      ['an amount that is not a number', jWrite('ktc', { lines: [{ account_id: 'acct-office', debit: '1e3' }, { account_id: 'acct-equity', credit: '1000' }] }), 400],
      ['a payroll account (an accountant sees payroll, but only the super admin posts to it)', jWrite('ktc', { lines: [{ account_id: 'acct-payroll', debit: '10.00' }, { account_id: 'acct-equity', credit: '10.00' }] }), 403],
      ['Nextrade: a payroll category', jWrite('nextrade', { lines: [{ category_key: 'nt_staff', debit: '10' }, { category_key: 'nt_office', credit: '10' }] }), 403],
      ['a date before the history window', jWrite('ktc', { date: '2025-06-01' }), 403]];
    for (var bdi = 0; bdi < BAD.length; bdi++) {
      var mjN = S.__mj.length; var cjN = S.__cj.length;
      var br = await call(P.acct, BAD[bdi][1]);
      check('refused: ' + BAD[bdi][0] + ' → ' + BAD[bdi][2] + ', the ledger step never called, nothing saved, no audit line', br.status === BAD[bdi][2] && !br.rpc.some(isCreate) && S.__mj.length === mjN && S.__cj.length === cjN && br.newAudit.length === 0, [br.status, br.j.error]);
    }
    var NOID = [['no submission number', jWrite('ktc', { request_id: undefined })], ['an empty submission number', jWrite('ktc', { request_id: '' })], ['a submission number that is not a UUID', jWrite('ktc', { request_id: 'form-1' })],
      ['a number as the submission number', jWrite('ktc', { request_id: 12345 })], ['a UUID with something around it', jWrite('ktc', { request_id: ' ' + rq() })]];
    for (var ni = 0; ni < NOID.length; ni++) {
      var nr = await call(P.acct, NOID[ni][1]);
      check('refused: ' + NOID[ni][0] + ' → 400 "no submission number", NOTHING called (not even the account list), nothing saved, no audit line', nr.status === 400 && /no submission number/.test(nr.j.error) && /Nothing was saved/.test(nr.j.error) &&
        !nr.rpc.some(isJournalRpc) && nr.newAudit.length === 0 && Object.keys(S.__subs).length === 0, [nr.status, nr.j.error, rpcNames(nr)]);
    }
    var rows61 = []; for (var r61 = 0; r61 < 61; r61++) { rows61.push({ account_id: '', debit: '', credit: '' }); } rows61[0] = { account_id: 'acct-office', debit: '1.00' }; rows61[1] = { account_id: 'acct-equity', credit: '1.00' };
    var big1 = await call(P.acct, jWrite('ktc', { lines: rows61 }));
    check('61 rows on the form → 400 "At most 40 lines in one entry (this one has 61 rows)." — never called', big1.status === 400 && big1.j.error === 'At most 40 lines in one entry (this one has 61 rows).' && !big1.rpc.some(isCreate), big1.j);
    var lines41 = []; for (var l41 = 0; l41 < 40; l41++) { lines41.push({ account_id: 'acct-office', debit: '1.00' }); } lines41.push({ account_id: 'acct-equity', credit: '40.00' });
    var big2 = await call(P.acct, jWrite('ktc', { lines: lines41 }));
    check('41 filled lines → 400 "At most 40 lines in one entry." — never called', big2.status === 400 && big2.j.error === 'At most 40 lines in one entry.' && !big2.rpc.some(isCreate), big2.j);
    var rows60 = rows61.slice(0, 60);
    var big3 = await call(P.acct, jWrite('ktc', { lines: rows60, description: 'Sixty rows, two filled' }));
    check('60 rows of which 2 are filled (empty rows are skipped) → saved with 2 lines', big3.status === 200 && mj(big3.j.id) && mj(big3.j.id).lines.length === 2 && big3.rpc.filter(isCreate)[0].args.p_lines.length === 2, big3.j);
    var wSup = await call(P.sup, jWrite('ktc', { lines: [{ account_id: 'acct-payroll', debit: '10.00' }, { account_id: 'acct-equity', credit: '10.00' }] }));
    check('… the super admin may post to the payroll account — its audit line is flagged payroll: true (so it stays out of other people\'s audit trail)', wSup.status === 200 && mj(wSup.j.id).lines[0].name === 'Payroll expense' &&
      wSup.newAudit.length === 1 && wSup.newAudit[0].details.payroll === true, [wSup.j, wSup.newAudit]);
    S = withBytes(fixture()); grant(P.acct, ['accountant.journal.ktc', 'journals.approve']);
    var dAcc = await call(P.acct, b('journal_decide', 'ktc', { id: J.jk1, approve: true }));
    check('an accountant can never hold "Journals: approve" (the role fence): switched on anyway → still 403', dAcc.status === 403 && !dAcc.rpc.some(isDecide) && mj(J.jk1).status === 'pending', dAcc.j);
    var lv1 = await fresh(P.acct, ['tax_pack.view', 'tax_pack.company.ktc'], per('journal_list', 'ktc'));
    var lv2 = await call(P.acct, jWrite('ktc'));
    var lv3 = await fresh(P.acct, ['tax_pack.company.ktc'], per('journal_list', 'ktc'));
    var lv4 = await fresh(P.acct, ['accountant.journal.nextrade'], per('journal_list', 'ktc'));
    check('the journal list opens with Reports (tax_pack.view + tax_pack.company.ktc) — writing does not (403)', lv1.status === 200 && lv1.j.can_write === false && lv2.status === 403, [lv1.status, lv2.status]);
    check('… a company switch without "Can open the reports", or another company\'s journal switch → 403', lv3.status === 403 && lv4.status === 403, [lv3.status, lv4.status]);
    check('… and the Reports-only list does not even ask the submission step (no write right to probe)', !lv1.rpc.some(function (x) { return x.name === 'hub_portal_journal_submission'; }), rpcNames(lv1));

    console.log('6b. one entry per submission number — a lost answer retried, a double click, a changed form');
    S = withBytes(fixture());
    grant(P.acct, ['accountant.journal.ktc', 'accountant.journal.nextrade']); grant(P.staff, ['accountant.journal.ktc']);
    var RID = rq();
    var retryBody = jWrite('ktc', { request_id: RID, description: 'Retry test entry', lines: [{ account_id: 'acct-office', debit: '25.00', memo: 'boxes' }, { account_id: 'acct-equity', credit: '25.00' }] });
    var mj0 = S.__mj.length;
    var rt1 = await call(P.acct, retryBody); // saved — but the answer never reaches the browser
    var rt2 = await call(P.acct, copy(retryBody)); // the screen asks again with the SAME submission number and the same lines
    var mine = S.__mj.filter(function (e) { return e.description === 'Retry test entry'; });
    check('saved, answer lost, retried with the same number and the same lines → exactly ONE waiting entry; the second answer is ok with replayed:true and the same id', rt1.status === 200 && rt1.j.replayed === false && rt2.status === 200 && rt2.j.replayed === true && rt2.j.id === rt1.j.id &&
      rt2.j.status === 'waiting' && /Already saved/.test(rt2.j.message) && S.__mj.length === mj0 + 1 && mine.length === 1 && mine[0].status === 'pending', [rt1.j, rt2.j, S.__mj.length - mj0]);
    check('… ONE audit line only (the replay writes none)', rt1.newAudit.length === 1 && rt2.newAudit.length === 0 && auditFor(rt1.j.id).length === 1, [rt1.newAudit.length, rt2.newAudit.length]);
    check('… the retry went to the database with the same number (the database decides, the server keeps no memory of its own)', rt2.rpc.filter(isCreate).length === 1 && rt2.rpc.filter(isCreate)[0].args.p_request_id === RID, rpcNames(rt2));
    var rt3 = await call(P.acct, jWrite('ktc', { request_id: RID, description: '  Retry test entry  ', lines: [{ account_id: 'acct-office', debit: '25', memo: 'boxes' }, { account_id: 'acct-equity', credit: '$25.00' }, { account_id: '', debit: '', credit: '' }] }));
    check('… the same entry typed a little differently (spaces around the description, "25" / "$25.00", an empty row) is still the same submission → replayed, still one entry', rt3.status === 200 && rt3.j.replayed === true && rt3.j.id === rt1.j.id && S.__mj.length === mj0 + 1 && rt3.newAudit.length === 0, rt3.j);
    function post(p, body) { return route.POST(new Request('https://hub.test/api/accounting/accountant', { method: 'POST', body: JSON.stringify(body), headers: { authorization: 'Bearer ' + p.token, origin: 'https://hub.test', 'content-type': 'application/json' } })).then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); }); }
    var dblBody = jWrite('ktc', { description: 'Double click entry' }); var audN = S.hub_audit_log.length;
    var both = await Promise.all([post(P.acct, dblBody), post(P.acct, dblBody)]);
    check('a double click (two Saves of one form at the same time) → both answered ok with the same id, ONE entry, one of them replayed, ONE audit line', both[0].status === 200 && both[1].status === 200 && both[0].j.id === both[1].j.id &&
      both[0].j.replayed !== both[1].j.replayed && S.__mj.filter(function (e) { return e.description === 'Double click entry'; }).length === 1 && S.hub_audit_log.length - audN === 1, [both[0].j, both[1].j]);
    var gen = await call(P.acct, jWrite('ktc', { description: 'Retry test entry', lines: copy(retryBody.lines) }));
    check('a genuine second entry (a NEW number, the same lines) → allowed: a second entry, its own audit line', gen.status === 200 && gen.j.replayed === false && gen.j.id !== rt1.j.id && S.__mj.filter(function (e) { return e.description === 'Retry test entry'; }).length === 2 && gen.newAudit.length === 1, gen.j);
    var n0 = S.__mj.length;
    var chg = await call(P.acct, jWrite('ktc', { request_id: RID, description: 'Retry test entry', lines: [{ account_id: 'acct-office', debit: '26.00', memo: 'boxes' }, { account_id: 'acct-equity', credit: '26.00' }] }));
    check('the same number with CHANGED lines → 409 "This entry was already saved with different lines…" — not taken as a retry, nothing saved, no audit line', chg.status === 409 && chg.j.error === 'This entry was already saved with different lines. Nothing was saved — refresh the list to see the saved entry.' &&
      chg.j.replayed === undefined && !chg.j.id && S.__mj.length === n0 && chg.newAudit.length === 0 && mj(rt1.j.id).total === 25, chg.j);
    var chgD = await call(P.acct, jWrite('ktc', { request_id: RID, description: 'Retry test entry, changed', lines: copy(retryBody.lines) }));
    var chgT = await call(P.acct, jWrite('ktc', { request_id: RID, description: 'Retry test entry', date: '2026-11-24', lines: copy(retryBody.lines) }));
    var chgM = await call(P.acct, jWrite('ktc', { request_id: RID, description: 'Retry test entry', lines: [{ account_id: 'acct-office', debit: '25.00', memo: 'other memo' }, { account_id: 'acct-equity', credit: '25.00' }] }));
    check('… a changed description, date or memo under the same number → 409 too, still one entry', chgD.status === 409 && chgT.status === 409 && chgM.status === 409 && S.__mj.length === n0, [chgD.j, chgT.j, chgM.j]);
    var oth = await call(P.staff, copy(retryBody));
    check('the same number from a DIFFERENT person (same lines) → refused (409), nothing saved, no audit line, the writer\'s entry untouched', oth.status === 409 && !oth.j.id && S.__mj.length === n0 && oth.newAudit.length === 0 && mj(rt1.j.id).created_by === P.acct.auth && str(oth.j).indexOf(rt1.j.id) < 0, oth.j);
    var othCo = await call(P.acct, Object.assign(copy(retryBody), { company: 'nextrade', lines: jLines('nextrade', '25.00') }));
    check('the same number under ANOTHER company → refused (409), no Nextrade entry made', othCo.status === 409 && S.__cj.filter(function (e) { return e.description === 'Retry test entry'; }).length === 0, othCo.j);
    // the database made the entry, but its answer was lost on the way to the server
    S.__loseAnswer = { hub_portal_journal_create: 1 };
    var LOST = rq(); var lostBody = jWrite('ktc', { request_id: LOST, description: 'Lost on the way back' });
    var ls1 = await call(P.acct, lostBody);
    var lsId = (S.__subs[LOST] || {}).entry_id;
    check('the database saved it but its answer to the server was lost → the server does not claim it saved (no ok, no id) and writes no audit line', ls1.status !== 200 && !ls1.j.ok && !ls1.j.id && ls1.newAudit.length === 0 && !!lsId, [ls1.status, ls1.j]);
    var lsC = await call(P.acct, b('journal_check', 'ktc', { request_id: LOST }));
    var ls2 = await call(P.acct, copy(lostBody));
    check('… journal_check finds it (saved:true, its id); Save again with the same number → replayed, the same id, still one entry', lsC.status === 200 && lsC.j.saved === true && lsC.j.id === lsId && ls2.status === 200 && ls2.j.replayed === true && ls2.j.id === lsId &&
      S.__mj.filter(function (e) { return e.description === 'Lost on the way back'; }).length === 1, [lsC.j, ls2.j]);
    // GM 12 Dec (helper finding): the lost connection answers 502 so the screen checks, and the replay writes the one history line the first call could not
    check('… the lost connection answers 502 (so the screen checks), not a 400 refusal', ls1.status === 502 && /may already be saved/.test(ls1.j.error || ls1.j.message || ''), [ls1.status, ls1.j]);
    // CHANGED ON PURPOSE (Codex 07:03Z): the CHECK already writes the missing history line (the screen's normal path is check-only), so the replay after it writes none
    check('… the check writes the one missing history line for that entry (marked recovered, found by the check)', lsC.newAudit.length === 1 && lsC.newAudit[0].action === 'journal_entry_written' && String(lsC.newAudit[0].entity_id) === String(lsId) && lsC.newAudit[0].details && lsC.newAudit[0].details.recovered === true && ls2.newAudit.length === 0 && auditFor(lsId).length === 1, [lsC.newAudit, ls2.newAudit]);
    // check-only recovery (no replay at all): the database saved, the answer was lost, the screen only checks — the entry gets its one history line
    S.__loseAnswer = { hub_portal_journal_create: 1 };
    var LOST2 = rq(); var lost2Body = jWrite('ktc', { request_id: LOST2, description: 'Lost then only checked' });
    var lq1 = await call(P.acct, lost2Body); var lq2Id = (S.__subs[LOST2] || {}).entry_id;
    var lqC1 = await call(P.acct, b('journal_check', 'ktc', { request_id: LOST2 }));
    var lqC2 = await call(P.acct, b('journal_check', 'ktc', { request_id: LOST2 }));
    check('check-only recovery: lost answer → 502, the first check finds it and writes its one history line, a second check writes none', lq1.status === 502 && lqC1.j.saved === true && lqC1.j.id === lq2Id && lqC1.newAudit.length === 1 && lqC2.j.saved === true && lqC2.newAudit.length === 0 && auditFor(lq2Id).length === 1, [lq1.status, lqC1.newAudit, lqC2.newAudit]);
    // replay-only recovery (Save pressed again, no check first): the replay writes the one missing history line
    S.__loseAnswer = { hub_portal_journal_create: 1 };
    var LOST3 = rq(); var lost3Body = jWrite('ktc', { request_id: LOST3, description: 'Lost then saved again' });
    var lr1 = await call(P.acct, lost3Body); var lr2 = await call(P.acct, copy(lost3Body)); var lr3Id = (S.__subs[LOST3] || {}).entry_id;
    check('replay-only recovery: the replay writes the one missing history line', lr1.status === 502 && lr2.j.replayed === true && lr2.j.id === lr3Id && lr2.newAudit.length === 1 && auditFor(lr3Id).length === 1, [lr1.status, lr2.newAudit]);
    var lqO = await call(P.staff, b('journal_check', 'ktc', { request_id: rq() }));
    check('… a check that finds nothing writes no history line', lqO.j.saved === false && lqO.newAudit.length === 0, lqO.newAudit);
    var ls3 = await call(P.acct, copy(lostBody));
    check('… a further replay writes no second history line', ls3.status === 200 && ls3.j.replayed === true && ls3.newAudit.length === 0 && auditFor(lsId).length === 1, ls3.newAudit);

    console.log('6c. journal_check — "was submission N saved?" (the writer\'s own, this company)');
    var ck1 = await call(P.acct, b('journal_check', 'ktc', { request_id: RID }));
    var ckRpc = ck1.rpc.filter(function (x) { return x.name === 'hub_portal_journal_submission'; });
    check('saved → saved:true with the id and the entry (label, waiting); asked of the database as the signed-in person', ck1.status === 200 && ck1.j.saved === true && ck1.j.id === rt1.j.id && ck1.j.entry && ck1.j.entry.id === rt1.j.id && ck1.j.entry.status === 'waiting' &&
      ck1.j.request_id === RID && ckRpc.length === 1 && ckRpc[0].args.p_request_id === RID && ckRpc[0].args.p_actor === P.acct.auth && ck1.newAudit.length === 0 && !wrote(ck1), [ck1.j, ckRpc]);
    var ck2 = await call(P.acct, b('journal_check', 'ktc', { request_id: rq() }));
    check('a number never sent → saved:false ("not saved — you can save it now")', ck2.status === 200 && ck2.j.saved === false && !ck2.j.id && /not saved/.test(ck2.j.message), ck2.j);
    var ck3 = await call(P.staff, b('journal_check', 'ktc', { request_id: RID, actor: P.acct.auth, p_actor: P.acct.auth }));
    check('ANOTHER person asking about the writer\'s number → saved:false, nothing about the entry (an actor in the body is ignored)', ck3.status === 200 && ck3.j.saved === false && !ck3.j.id && !ck3.j.entry && str(ck3.j).indexOf(rt1.j.id) < 0 &&
      ck3.rpc.filter(function (x) { return x.name === 'hub_portal_journal_submission'; })[0].args.p_actor === P.staff.auth, ck3.j);
    var ck4 = await call(P.acct, b('journal_check', 'nextrade', { request_id: RID }));
    check('the writer asking under ANOTHER company → saved:false (a KTC submission is not a Nextrade one)', ck4.status === 200 && ck4.j.saved === false && !ck4.j.id && str(ck4.j).indexOf(rt1.j.id) < 0, ck4.j);
    var ck5 = await call(P.acct, b('journal_check', 'ktc', { request_id: 'nope' }));
    var ck5b = await call(P.acct, b('journal_check', 'ktc', {}));
    check('a malformed or missing number → 400, the database not asked', ck5.status === 400 && ck5b.status === 400 && !ck5.rpc.some(isJournalRpc) && !ck5b.rpc.some(isJournalRpc), [ck5.j, ck5b.j]);
    grant(P.appr, ['tax_pack.view', 'tax_pack.company.ktc', 'journals.approve']);
    var ck6 = await call(P.appr, b('journal_check', 'ktc', { request_id: RID }));
    var ck7 = await call(P.acct, b('journal_check', 'rtm', { request_id: RID }));
    check('journal_check needs the "Write journal entries" switch for that company: Reports + "Journals: approve" → 403; another company\'s switch → 403; the database not asked', ck6.status === 403 && ck7.status === 403 && !ck6.rpc.some(isJournalRpc) && !ck7.rpc.some(isJournalRpc), [ck6.j, ck7.j]);
    var ckS = await call(P.sup, jWrite('ktc', { request_id: rq(), lines: [{ account_id: 'acct-payroll', debit: '5.00' }, { account_id: 'acct-equity', credit: '5.00' }] }));
    var ckS2 = await call(P.sup, b('journal_check', 'ktc', { request_id: ckS.j.request_id }));
    check('the super admin\'s own payroll entry → saved:true with the entry', ckS.status === 200 && ckS2.j.saved === true && ckS2.j.id === ckS.j.id && ckS2.j.entry && ckS2.j.entry.id === ckS.j.id, ckS2.j);
    var ckM = await fresh(P.acct, ['accountant.journal.ktc'], b('journal_check', 'ktc', { request_id: RID }), function (s) { s.__missing = { hub_portal_journal_submission: 1 }; });
    check('the submission step missing → 503 with the database-step words (no "Nothing was saved" — nothing was being saved)', ckM.status === 503 && ckM.j.error === PS.DB_STEP_MISSING.replace(' Nothing was saved.', '') && /Database step not installed yet/.test(ckM.j.error), ckM.j);
    var ckB = await fresh(P.acct, ['accountant.journal.ktc'], b('journal_check', 'ktc', { request_id: RID }), function (s) { s.__broken = { hub_portal_journal_submission: 1 }; });
    check('the submission step failing (not missing) → an error answer (not saved:false — the screen must not offer Save on a failed check)', ckB.status >= 500 && ckB.j.ok !== true && ckB.j.saved === undefined, [ckB.status, ckB.j]);

    console.log('7. fails closed when the database step is missing');
    S = withBytes(fixture()); S.__missing = { hub_company_journal_list: 1, hub_company_journal_create: 1, hub_company_journal_decide: 1, hub_company_journal_cancel: 1, hub_portal_journal_create: 1, hub_portal_journal_submission: 1 };
    grant(P.acct, ['accountant.journal.nextrade', 'accountant.journal.rtm']);
    var m1 = await call(P.acct, per('journal_list', 'nextrade'));
    check('Nextrade journal functions missing → the list answers installed:false, "Database step not installed yet", nothing to write', m1.status === 200 && m1.j.installed === false && /Database step not installed yet/.test(m1.j.message) && m1.j.can_write === false && m1.j.entries.length === 0 && m1.j.accounts.length === 0, m1.j);
    var cjN0 = S.__cj.length;
    var m2 = await call(P.acct, jWrite('rtm'));
    check('… journal_write → 503 with the DB_STEP_MISSING words, nothing saved, no audit line', m2.status === 503 && m2.j.error === PS.DB_STEP_MISSING && /Nothing was saved/.test(m2.j.error) && S.__cj.length === cjN0 && m2.newAudit.length === 0 && !m2.rpc.some(isCreate), m2.j);
    var m3 = await fresh(P.sup, [], b('journal_decide', 'nextrade', { id: J.jn1, approve: true }), function (s) { s.__missing = { hub_company_journal_list: 1, hub_company_journal_decide: 1 }; });
    check('… journal_decide → 503, nothing changed', m3.status === 503 && /Database step not installed yet/.test(m3.j.error) && cj(J.jn1).status === 'pending' && m3.newAudit.length === 0, m3.j);
    var m4 = await fresh(P.acct, ['accountant.journal.nextrade'], jWrite('nextrade'), function (s) { s.__missing = { hub_portal_journal_create: 1 }; });
    check('only the write function missing → still 503 DB_STEP_MISSING (the failed call saves nothing, no audit line)', m4.status === 503 && m4.j.error === PS.DB_STEP_MISSING && m4.rpc.some(isCreate) && S.__cj.length === 1 && m4.newAudit.length === 0, m4.j);
    // KTC: the ledger's own journal steps are installed, the portal's one-entry-per-submission step is not → KTC writing waits for it too
    var m4k = await fresh(P.acct, ['accountant.journal.ktc'], per('journal_list', 'ktc'), function (s) { s.__missing = { hub_portal_journal_create: 1, hub_portal_journal_submission: 1 }; });
    var mjK = S.__mj.length;
    var m4kw = await call(P.acct, jWrite('ktc'));
    var m4kc = await call(P.acct, b('journal_check', 'ktc', { request_id: rq() }));
    check('KTC without the submission step: the list shows the entries but can_write false with a write_note naming the database step, no accounts offered', m4k.status === 200 && m4k.j.installed === true && has(m4k.j.entries, J.jk1) && m4k.j.can_write === false &&
      /database step is installed/.test(m4k.j.write_note || '') && /accounting-portal-journal\.sql/.test(m4k.j.write_note || '') && m4k.j.accounts.length === 0, m4k.j);
    check('… journal_write for KTC → 503 DB_STEP_MISSING, nothing saved, no audit line; journal_check → 503', m4kw.status === 503 && m4kw.j.error === PS.DB_STEP_MISSING && S.__mj.length === mjK && m4kw.newAudit.length === 0 &&
      !m4kw.rpc.some(function (x) { return x.name === 'clickbooks_us_mj_create'; }) && m4kc.status === 503, [m4kw.j, m4kc.j]);
    var m4b = await fresh(P.acct, ['accountant.journal.ktc'], per('journal_list', 'ktc'), function (s) { s.__broken = { hub_portal_journal_submission: 1 }; });
    check('the submission step failing (not missing) → can_write false, "not available right now"', m4b.status === 200 && m4b.j.can_write === false && /not available right now/.test(m4b.j.write_note || '') && m4b.j.accounts.length === 0, m4b.j);
    var m4s = await fresh(P.acct, ['accountant.journal.ktc'], per('journal_list', 'ktc'), function (s) { s.__missing = { hub_portal_journal_submission: 1 }; });
    check('the super admin as well: no submission step → can_write false', m4s.j.can_write === false && (await call(P.sup, per('journal_list', 'ktc'))).j.can_write === false, m4s.j);
    var m5 = await fresh(P.acct, ['accountant.journal.ktc'], per('journal_list', 'ktc'), function (s) { s.__missing = { clickbooks_us_mj_list: 1 }; });
    var m5w = await call(P.acct, jWrite('ktc'));
    check('the KTC ledger\'s journal steps missing → list installed:false, write 503, nothing saved', m5.status === 200 && m5.j.installed === false && m5w.status === 503 && !m5w.rpc.some(isCreate) && m5w.newAudit.length === 0, [m5.j, m5w.j]);
    var m6 = await fresh(P.acct, ['accountant.close.ktc'], b('close_status', 'ktc', { from: '2026-08-01', to: '2026-11-30' }), function (s) { s.__missing = { hub_portal_close_history: 1 }; });
    check('hub_portal_close_history missing → close_status still answers (months closed / open) with a note; no names of who closed', m6.status === 200 && m6.j.kept === true && m6.j.months.length === 4 && m6.j.events === null &&
      /shows once the database step is installed/.test(m6.j.note) && m6.j.months.filter(function (m) { return m.status === 'closed'; }).length === 2 && m6.j.months.every(function (m) { return !m.closed_by; }), m6.j);
    var m7 = await fresh(P.acct, ['accountant.close.ktc'], b('close_status', 'ktc', { from: '2026-08-01', to: '2026-11-30' }), function (s) { s.__missing = { clickbooks_us_recon_overview: 1 }; });
    check('the ledger\'s month-end missing → kept:false with "not installed yet", no months', m7.status === 200 && m7.j.kept === false && m7.j.months.length === 0 && /not installed yet/.test(m7.j.note), m7.j);

    console.log('8. the visibility window (accountant from 2026-01-01; the super admin all history)');
    var ALLK = ['accountant.sales.ktc', 'accountant.purchases.ktc', 'accountant.journal.ktc', 'accountant.close.ktc', 'accountant.documents.ktc', 'accountant.bank.ktc'];
    S = withBytes(fixture()); grant(P.acct, ALLK);
    var vScope = await call(P.acct, { action: 'scope' });
    var vS = await call(P.acct, b('sales', 'ktc', WIDE)); var vSs = await call(P.sup, b('sales', 'ktc', WIDE));
    var vP = await call(P.acct, b('purchases', 'ktc', WIDE)); var vPs = await call(P.sup, b('purchases', 'ktc', WIDE));
    var vJ = await call(P.acct, b('journal_list', 'ktc', WIDE)); var vJs = await call(P.sup, b('journal_list', 'ktc', WIDE));
    var vA = await call(P.acct, b('audit_trail', 'ktc', WIDE)); var vAs = await call(P.sup, b('audit_trail', 'ktc', WIDE));
    var vB = await call(P.acct, b('bank_lines', 'ktc', WIDE)); var vBs = await call(P.sup, b('bank_lines', 'ktc', WIDE));
    function ats(r) { return (r.j.rows || []).map(function (x) { return x.at; }); }
    check('scope tells the accountant the window\'s first day (2026-01-01)', vScope.j.window_from === '2026-01-01', vScope.j.window_from);
    check('sales: the 2025 invoice never reaches the accountant (period starts 2026-01-01, said in a note); the super admin gets it', vS.j.from === '2026-01-01' && !has(vS.j.invoices, I.iold) && !has(vS.j.open, I.iold) && str(vS.j).indexOf('INV-0') < 0 &&
      vS.j.notes.some(function (n) { return /2026-01-01/.test(n); }) && has(vSs.j.invoices, I.iold) && vSs.j.from === '2025-01-01', [vS.j.from, ids(vS.j.invoices)]);
    var vsB = await call(P.acct, b('vendor_statement', 'ktc', Object.assign({ vendor: 'Test Vendor B' }, WIDE))); var vsBs = await call(P.sup, b('vendor_statement', 'ktc', Object.assign({ vendor: 'Test Vendor B' }, WIDE)));
    check('purchases: the 2025 bill never reaches the accountant — not in the bills, not in any vendor balance, its vendor statement 404; the super admin gets all three', !has(vP.j.bills, B.bold) && str(vP.j).indexOf('B-1') < 0 &&
      vP.j.vendors.every(function (v) { return v.vendor !== 'Test Vendor B'; }) && vsB.status === 404 && has(vPs.j.bills, B.bold) && vPs.j.vendors.some(function (v) { return v.vendor === 'Test Vendor B' && v.open_balance === 300; }) && vsBs.status === 200 && vsBs.j.closing === 300,
      [ids(vP.j.bills), vP.j.vendors, vsB.status, vsBs.j]);
    check('journal_list: the 2025 entries (approved, and one still waiting) never reach the accountant; the super admin gets them', !has(vJ.j.entries, J.jk2) && !has(vJ.j.entries, J.jko) && has(vJs.j.entries, J.jk2) && has(vJs.j.entries, J.jko), [ids(vJ.j.entries), ids(vJs.j.entries)]);
    var vJn = await call(P.acct, per('journal_list', 'ktc'));
    check('… a waiting entry shows outside the chosen period (November asked), but never one before the window', has(vJn.j.entries, J.jk1) && byId(vJn.j.entries, J.jk1).status === 'waiting' && !has(vJn.j.entries, J.jko), ids(vJn.j.entries));
    grant(P.appr, ['journals.approve', 'tax_pack.view', 'tax_pack.company.ktc']);
    var vJd = await call(P.appr, b('journal_decide', 'ktc', { id: J.jko, approve: true }));
    var vJds = await call(P.sup, b('journal_decide', 'ktc', { id: J.jko, approve: true }));
    check('… an approver (staff, under the window) cannot decide the pre-window waiting entry (404, never called); the super admin can', vJd.status === 404 && !vJd.rpc.some(isDecide) && vJds.status === 200 && mj(J.jko).status === 'approved', [vJd.j, vJds.j]);
    check('audit_trail: the December 2025 row never reaches the accountant; the super admin gets it', ats(vA).indexOf(AT.au7) < 0 && ats(vAs).indexOf(AT.au7) >= 0 && ats(vA).indexOf(AT.au6) >= 0, [ats(vA), ats(vAs)]);
    check('bank_lines: the 2025 line never reaches the accountant; the super admin gets it', !has(vB.j.lines, L.k0) && has(vBs.j.lines, L.k0), ids(vB.j.lines));
    var vI = await call(P.acct, b('sales_invoice', 'ktc', { id: I.iold })); var vIs = await call(P.sup, b('sales_invoice', 'ktc', { id: I.iold }));
    var vBi = await call(P.acct, b('purchase_bill', 'ktc', { id: B.bold })); var vBis = await call(P.sup, b('purchase_bill', 'ktc', { id: B.bold }));
    var vL = await call(P.acct, b('line_detail', 'ktc', { id: L.k0 })); var vLs = await call(P.sup, b('line_detail', 'ktc', { id: L.k0 }));
    var vD = await call(P.acct, b('document_open', 'ktc', { kind: 'bill', id: B.bold })); var vDs = await call(P.sup, b('document_open', 'ktc', { kind: 'bill', id: B.bold }));
    check('one-record reads before the window (invoice, bill, bank line, the bill\'s file) → 404 for the accountant, 200 for the super admin', vI.status === 404 && vBi.status === 404 && vL.status === 404 && vD.status === 404 && vD.signed.length === 0 &&
      vIs.status === 200 && vBis.status === 200 && vLs.status === 200 && vDs.status === 200, [vI.status, vBi.status, vL.status, vD.status, vIs.status, vBis.status, vLs.status, vDs.status]);
    var vSt = await call(P.acct, b('sales_statement', 'ktc', Object.assign({ customer_id: C.c1 }, WIDE))); var vSts = await call(P.sup, b('sales_statement', 'ktc', Object.assign({ customer_id: C.c1 }, WIDE)));
    check('customer statement: the 2025 invoice is not in the accountant\'s lines or opening balance; the super admin\'s statement has it', vSt.j.opening === 0 && vSt.j.lines.every(function (x) { return x.ref !== 'INV-0'; }) && vSts.j.lines.some(function (x) { return x.ref === 'INV-0'; }), [vSt.j, vSts.j.lines]);

    console.log('9. Sales — statuses, settled, write-offs, aging, statement');
    S = withBytes(fixture()); grant(P.acct, ['accountant.sales.ktc']);
    var s9 = await call(P.acct, per('sales', 'ktc'));
    var s9s = await call(P.sup, per('sales', 'ktc'));
    var wo3 = s9.j.writeoffs.filter(function (x) { return x.id === I.i3; })[0]; var wo3s = s9s.j.writeoffs.filter(function (x) { return x.id === I.i3; })[0];
    check('settled invoice: the accountant gets the settled date only — never the settle amount, note or who', wo3 && wo3.kind === 'settled' && wo3.on === '2026-11-20' && wo3.amount === 300 && wo3.settle_amount === undefined && wo3.settle_note === undefined && wo3.settled_by === undefined &&
      s9.j.settle_detail === false && str(s9.j).indexOf('Agreed lower amount') < 0 && str(s9.j).indexOf('250') < 0, wo3);
    check('… the super admin gets them (settle_detail true: 250, the note, who)', s9s.j.settle_detail === true && wo3s.settle_amount === 250 && wo3s.settle_note === 'Agreed lower amount (test note)' && wo3s.settled_by === 'Test Owner', wo3s);
    var si3 = await call(P.acct, b('sales_invoice', 'ktc', { id: I.i3 })); var si3s = await call(P.sup, b('sales_invoice', 'ktc', { id: I.i3 }));
    check('sales_invoice of the settled invoice: date only for the accountant; amount / note / who for the super admin', si3.status === 200 && si3.j.settled.on === '2026-11-20' && si3.j.settled.amount === undefined && si3.j.settled.note === undefined && si3.j.settled.by === undefined &&
      si3.j.invoice.status === 'settled' && si3s.j.settled.amount === 250 && si3s.j.settled.by === 'Test Owner', [si3.j.settled, si3s.j.settled]);
    var wo4 = s9.j.writeoffs.filter(function (x) { return x.id === I.i4; })[0];
    check('write-offs list the invoice closed without payment (150, its reason and day) and the settled one', s9.j.writeoffs.length === 2 && wo4 && wo4.kind === 'closed' && wo4.amount === 150 && wo4.on === '2026-11-02' && /Under 200 owed/.test(wo4.reason), s9.j.writeoffs);
    var o1 = byId(s9.j.open, I.i1), o2 = byId(s9.j.open, I.i2), o3 = byId(s9.j.open, I.i3);
    check('open balances as of 30 Nov with aging buckets: 500 at 30 days (1-30), 180 not yet due (current), the settled 300 at 61 days (61-90, marked settled)', s9.j.open.length === 3 && o1.open === 500 && o1.bucket === '1_30' && o1.days_past_due === 30 &&
      o2.open === 180 && o2.bucket === 'current' && o2.days_past_due === 0 && o3.open === 300 && o3.bucket === '61_90' && o3.settled_in_hub === true && !has(s9.j.open, I.i4), s9.j.open);
    var cu1 = s9.j.customers.filter(function (c) { return c.customer_id === C.c1; })[0]; var cu2 = s9.j.customers.filter(function (c) { return c.customer_id === C.c2; })[0];
    check('customers: Sample Trading 1 invoice in the period (200), open 680, overdue 500, credit available 75; Test Buyer B open 300 of which settled 300', cu1.invoices === 1 && cu1.invoiced === 200 && cu1.open_balance === 680 && cu1.overdue === 500 && cu1.credit_available === 75 &&
      cu2.open_balance === 300 && cu2.settled_balance === 300 && cu2.overdue === 0, [cu1, cu2]);
    var inv2 = byId(s9.j.invoices, I.i2);
    check('invoices in the period: INV-2 only — total 200, paid 20, balance 180, open; INV-4 shows written off', s9.j.invoices.length === 1 && inv2.total === 200 && inv2.paid === 20 && inv2.balance === 180 && inv2.status === 'open' && inv2.customer === 'Sample Trading', s9.j.invoices);
    check('customer credits: the open US credit only', s9.j.credits.length === 1 && s9.j.credits[0].id === CC1 && s9.j.credits[0].amount === 75, s9.j.credits);
    var st9 = await call(P.acct, per('sales_statement', 'ktc', { customer_id: C.c1, from: '2026-11-01', to: '2026-11-30' }));
    var runs = (st9.j.lines || []).map(function (x) { return x.type + ':' + x.debit + '/' + x.credit + '=' + x.balance; });
    check('customer statement (tiny example): opening 1,000 (October invoice) + 200 invoice − 500 − 20 payments = closing 680, running balance on every line', st9.status === 200 && st9.j.opening === 1000 && st9.j.closing === 680 &&
      runs.join(' ') === 'Invoice:200/0=1200 Payment:0/500=700 Payment:0/20=680', [st9.j.opening, runs, st9.j.closing]);
    var st9s = await call(P.sup, per('sales_statement', 'ktc', { customer_id: C.c1, from: '2026-11-01', to: '2026-11-30' }));
    check('… the super admin\'s opening also carries the 2025 invoice (1,100 → 780)', st9s.j.opening === 1100 && st9s.j.closing === 780, [st9s.j.opening, st9s.j.closing]);
    var nt9 = await fresh(P.acct, ['accountant.sales.nextrade'], per('sales', 'nextrade'));
    check('Nextrade sales: its own imported invoices only (no balances kept), RTM keeps none', nt9.status === 200 && nt9.j.kind === 'nextrade' && nt9.j.invoices.length === 1 && nt9.j.invoices[0].number === 'NT-INV-1' && nt9.j.invoices[0].balance === null, nt9.j);

    console.log('10. Purchases — bills, payments, vendor statement, credits');
    S = withBytes(fixture()); grant(P.acct, ['accountant.purchases.ktc']);
    var p10 = await call(P.acct, per('purchases', 'ktc'));
    var bb1 = byId(p10.j.bills, B.b1), bb2 = byId(p10.j.bills, B.b2), bbp = byId(p10.j.bills, B.bp), bnb = byId(p10.j.bills, B.nb1);
    check('bills of the period with their balances: A-100 1,000 − 100 = 900 partial; A-101 500 − 50 = 450 partial (the voided 30 not counted); PR-1 paid; deleted and Egypt bills never', p10.status === 200 && p10.j.bills.length === 4 &&
      bb1.paid === 100 && bb1.balance === 900 && bb1.status === 'partial' && bb1.has_document === true && bb2.paid === 50 && bb2.balance === 450 && bb2.status === 'partial' && bbp.status === 'paid' && bbp.balance === 0 &&
      bnb.balance === 300 && bnb.status === 'open' && !has(p10.j.bills, B.bd) && !has(p10.j.bills, B.be), p10.j.bills);
    var pp1 = byId(p10.j.payments, PAY.p1), pp2 = byId(p10.j.payments, PAY.p2), ppv = byId(p10.j.payments, PAY.pv);
    check('payments: from which account (••last4) and which wire paid them; a voided payment is marked voided', pp1.account === 'Sample Bank ••1234' && pp1.bank_date === '2026-11-10' && pp1.bill === 'A-100' && pp2.method === 'Wire' && pp2.wire && pp2.wire.number === 'Wire #7' && ppv && ppv.voided === true, [pp1, pp2, ppv]);
    var vA10 = p10.j.vendors.filter(function (v) { return v.vendor === 'Test Vendor A'; })[0];
    check('vendor credits lower the vendor\'s open balance: Test Vendor A open 900 + 450 − 100 credit = 1,250 (credits 100, paid in the period 150, 2 bills for 1,500)', vA10 && vA10.open_balance === 1250 && vA10.credits === 100 && vA10.paid === 150 && vA10.bills === 2 && vA10.billed === 1500, vA10);
    check('the vendor credit is listed with its reason and file flag', p10.j.credits.length === 1 && p10.j.credits[0].id === VC1 && p10.j.credits[0].amount === 100 && p10.j.credits[0].has_document === true && p10.j.credits[0].reason === 'Returned boxes', p10.j.credits);
    var vs10 = await call(P.acct, per('vendor_statement', 'ktc', { vendor: 'test vendor a', from: '2026-11-03', to: '2026-11-30' }));
    var vruns = (vs10.j.lines || []).map(function (x) { return x.type + ':' + x.billed + '/' + x.paid + '=' + x.balance; });
    check('vendor statement: opening 1,000, bill 500, payments 100 and 50, credit 100 — running balance 1,500 / 1,400 / 1,350 / 1,250 (name matched without case)', vs10.status === 200 && vs10.j.vendor === 'Test Vendor A' && vs10.j.opening === 1000 && vs10.j.closing === 1250 &&
      vruns.join(' ') === 'Bill:500/0=1500 Payment:0/100=1400 Payment:0/50=1350 Credit:0/100=1250', [vs10.j.opening, vruns]);
    var pb10 = await call(P.acct, b('purchase_bill', 'ktc', { id: B.b1 }));
    check('one bill: its lines, payments, history (who) and its two files', pb10.status === 200 && pb10.j.lines.length === 1 && pb10.j.lines[0].amount === 1000 && pb10.j.payments.length === 1 && pb10.j.history[0].who === 'Test Clerk' &&
      pb10.j.documents.length === 2 && pb10.j.documents[0].which === 'main' && pb10.j.documents[1].which === 'validation', pb10.j);
    var p10n = await fresh(P.acct, ['accountant.purchases.nextrade'], per('purchases', 'nextrade'));
    check('Nextrade / RTM purchases: a cash book note, no bills', p10n.status === 200 && p10n.j.kind === 'none' && p10n.j.bills.length === 0 && /cash book/.test(p10n.j.notes[0]), p10n.j);

    console.log('11. Month-end close');
    S = withBytes(fixture()); grant(P.acct, ['accountant.close.ktc', 'accountant.close.nextrade', 'accountant.close.rtm']);
    var c11 = await call(P.acct, b('close_status', 'ktc', { from: '2026-08-01', to: '2026-11-30' }));
    var st11 = (c11.j.months || []).map(function (m) { return m.month + ':' + m.status; });
    var recCalls = c11.rpc.filter(function (x) { return x.name === 'clickbooks_us_recon_overview'; }).map(function (x) { return x.args.p_date; });
    check('KTC months from clickbooks_us_recon_overview: Aug before the books, Sep + Oct closed, Nov open (each month-end asked)', c11.status === 200 && st11.join(' ') === '2026-08:before_books 2026-09:closed 2026-10:closed 2026-11:open' &&
      recCalls.join(',') === '2026-08-31,2026-09-30,2026-10-31,2026-11-30' && c11.j.locked_through === '2026-10-31', [st11, recCalls]);
    check('… accounts to reconcile counted (2 with activity, 1 reconciled); who closed each closed month and when', c11.j.months.every(function (m) { return m.accounts_to_reconcile === 2 && m.accounts_reconciled === 1; }) && c11.j.months[1].closed_by === 'Test Owner' && c11.j.months[2].closed_at === '2026-11-05T10:00:00Z' && c11.j.events.length === 3, c11.j.months);
    check('… the accountant (no bank balances) gets no account names, balances or differences', c11.j.months.every(function (m) { return m.accounts === undefined; }) && str(c11.j).indexOf('Sample Bank') < 0 && str(c11.j).indexOf('Private Card') < 0 && str(c11.j).indexOf('12.5') < 0, c11.j.months);
    var c11s = await call(P.sup, b('close_status', 'ktc', { from: '2026-08-01', to: '2026-11-30' }));
    check('… the super admin gets them (names, reconciled, difference 12.5)', c11s.j.months[3].accounts.length === 2 && c11s.j.months[3].accounts[1].difference === 12.5 && c11s.j.months[3].accounts[0].name === 'Sample Bank ••1234', c11s.j.months[3]);
    S.financial_visibility_permissions.push({ auth_user_id: P.staff.auth, can_view_dashboard: false, can_view_bank_balances: true }); grant(P.staff, ['accountant.close.ktc']);
    var c11b = await call(P.staff, b('close_status', 'ktc', { from: '2026-08-01', to: '2026-11-30' }));
    check('… and so does a person with "see bank balances"', c11b.status === 200 && Array.isArray(c11b.j.months[3].accounts) && c11b.j.months[3].accounts.length === 2, c11b.j.months[3]);
    var c11f = await call(P.acct, b('close_status', 'ktc', { from: '2099-01-01', to: '2099-01-31' }));
    check('a month not over yet → not_over, the ledger is not asked', c11f.status === 200 && c11f.j.months.length === 1 && c11f.j.months[0].status === 'not_over' && !c11f.rpc.some(function (x) { return x.name === 'clickbooks_us_recon_overview'; }), c11f.j);
    var c11n = await call(P.acct, b('close_status', 'nextrade', { from: '2026-08-01', to: '2026-11-30' }));
    var c11r = await call(P.acct, b('close_status', 'rtm', { from: '2026-08-01', to: '2026-11-30' }));
    check('Nextrade / RTM: kept false, every month "not_kept", the KTC ledger is not asked', c11n.j.kept === false && c11n.j.months.length === 4 && c11n.j.months.every(function (m) { return m.status === 'not_kept'; }) && c11r.j.months.every(function (m) { return m.status === 'not_kept'; }) &&
      !c11n.rpc.concat(c11r.rpc).some(function (x) { return /recon_overview|close_history/.test(x.name); }), [c11n.j, c11r.j]);
    // who closed / reopened: events before the person's window are left out (the super admin has no window)
    S = withBytes(fixture()); grant(P.acct, ['accountant.close.ktc']);
    S.__closeHistory.push({ kind: 'period_closed', at: '2025-12-20T10:00:00Z', actor_id: P.sup.prof, actor_name: 'Test Owner', through: '2025-11-30', reason: 'Year-end close (test)' });
    S.__closeHistory.push({ kind: 'period_reopened', at: '2025-12-31T23:59:59Z', actor_id: P.sup.prof, actor_name: 'Test Owner', to: '2025-10-31', reason: 'Old reopen (test)' });
    var c11w = await call(P.acct, b('close_status', 'ktc', { from: '2025-06-01', to: '2026-11-30' }));
    var c11ws = await call(P.sup, b('close_status', 'ktc', { from: '2026-08-01', to: '2026-11-30' }));
    check('close history: the accountant (window from 2026-01-01) never gets the events of 2025 — the super admin does', c11w.status === 200 && c11w.j.from === '2026-01-01' && c11w.j.events.length === 3 &&
      c11w.j.events.every(function (e) { return String(e.at) >= '2026-01-01'; }) && str(c11w.j).indexOf('Year-end close') < 0 && str(c11w.j).indexOf('Old reopen') < 0 &&
      c11ws.j.events.length === 5 && str(c11ws.j).indexOf('Year-end close') >= 0, [c11w.j.events, c11ws.j.events && c11ws.j.events.length]);
    var c11t = await call(P.sup, b('close_status', 'ktc', { from: '2026-08-01', to: '2026-10-31' }));
    check('… and nothing after the end of the period asked (to 31 Oct: the 5 Nov close is not listed)', c11t.status === 200 && c11t.j.events.every(function (e) { return String(e.at).substring(0, 10) <= '2026-10-31'; }) && c11t.j.events.length === 4, c11t.j.events);

    console.log('12. Audit trail');
    S = withBytes(fixture()); grant(P.acct, ['accountant.close.ktc', 'accountant.close.nextrade']);
    var a12 = await call(P.acct, per('audit_trail', 'ktc')); var at12 = ats(a12);
    check('KTC: only rows tied to KTC (its bank line, its bills, the bills\' history) — the Nextrade row left out; untied rows (a person, an Egypt invoice) left out and counted', a12.status === 200 &&
      [AT.au1, AT.au6, AT.au8, AT.ev1, AT.ev2].every(function (x) { return at12.indexOf(x) >= 0; }) && [AT.au2, AT.au3, AT.au5].every(function (x) { return at12.indexOf(x) < 0; }) && a12.j.not_tied_left_out === 2 && a12.j.count === 5, [at12, a12.j.not_tied_left_out]);
    check('… the row about a private-account line left out for a person who cannot see private accounts (counted)', at12.indexOf(AT.au4) < 0 && a12.j.private_left_out === 1, a12.j.private_left_out);
    var row1 = a12.j.rows.filter(function (r) { return r.at === AT.au1; })[0];
    check('… rows carry who and what in words', row1 && row1.who === 'Test Accountant' && typeof row1.what === 'string' && row1.what.length > 3, row1);
    var a12s = await call(P.sup, per('audit_trail', 'ktc'));
    check('… the super admin also gets the private-account row (nothing left out as private)', ats(a12s).indexOf(AT.au4) >= 0 && a12s.j.private_left_out === 0 && ats(a12s).indexOf(AT.au2) < 0, ats(a12s));
    var a12n = await call(P.acct, per('audit_trail', 'nextrade'));
    check('Nextrade: only the Nextrade row', a12n.status === 200 && ats(a12n).join() === AT.au2, ats(a12n));
    grant(P.staff, ['accountant.close.ktc']);
    var a12st = await call(P.staff, per('audit_trail', 'ktc'));
    check('staff without "Tax pack: payroll": the payroll bill\'s rows (audit and bill history) are not there', a12st.status === 200 && ats(a12st).indexOf(AT.au8) < 0 && ats(a12st).indexOf(AT.ev2) < 0 && ats(a12st).indexOf(AT.au1) >= 0 && a12st.j.payroll_hidden === true, ats(a12st));
    var a12q = await call(P.acct, per('audit_trail', 'ktc', { q: 'test clerk' }));
    check('the search box narrows the rows (by who)', a12q.status === 200 && a12q.j.rows.length > 0 && a12q.j.rows.every(function (r) { return r.who === 'Test Clerk'; }), a12q.j.rows);
    // payroll-flagged history lines (made by the real steps: a payroll journal entry, opening a payroll archive file) stay with the people
    // who see payroll; the same kind of line WITHOUT payroll stays visible to everyone with the area
    S = withBytes(fixture());
    grant(P.acct, ['accountant.close.ktc', 'accountant.documents.ktc']); grant(P.staff, ['accountant.close.ktc']);
    var pj = await call(P.sup, jWrite('ktc', { description: 'Payroll accrual (test)', lines: [{ account_id: 'acct-payroll', debit: '77.00' }, { account_id: 'acct-equity', credit: '77.00' }] }));
    var nj = await call(P.sup, jWrite('ktc', { description: 'Office accrual (test)', lines: [{ account_id: 'acct-office', debit: '33.00' }, { account_id: 'acct-equity', credit: '33.00' }] }));
    var pf = await call(P.acct, b('document_open', 'ktc', { kind: 'archive', business: 'ktc', id: SHA_PAY }));
    var nf = await call(P.acct, b('document_open', 'ktc', { kind: 'archive', business: 'ktc', id: SHA_LIST }));
    S.hub_audit_log.push({ id: uid(959), at: '2026-11-20T12:00:09Z', actor_id: P.sup.prof, action: 'bank_note', entity: 'bank_transaction', entity_id: L.k1, details: { company: 'ktc', is_payroll: true, note: 'Payroll run (test)' } });
    check('the payroll entry\'s and the payroll file\'s history lines are flagged payroll: true; the others are not', pj.status === 200 && pj.newAudit[0].details.payroll === true && nj.newAudit[0].details.payroll === undefined &&
      pf.status === 200 && pf.newAudit[0].details.payroll === true && nf.status === 200 && nf.newAudit[0].details.payroll === undefined, [pj.newAudit, nj.newAudit, pf.newAudit, nf.newAudit]);
    var PAYROLL_AT = [pj.newAudit[0].at, pf.newAudit[0].at, '2026-11-20T12:00:09Z']; var PLAIN_AT = [nj.newAudit[0].at, nf.newAudit[0].at];
    var UPTO = { from: '2026-11-01', to: new Date(Date.now() + 86400000).toISOString().substring(0, 10) }; // the new lines are stamped now (UTC)
    var pa12 = await call(P.staff, b('audit_trail', 'ktc', UPTO)); var pa12a = await call(P.acct, b('audit_trail', 'ktc', UPTO)); var pa12s = await call(P.sup, b('audit_trail', 'ktc', UPTO));
    grant(P.staff, ['accountant.close.ktc', 'tax_pack.payroll']); var pa12p = await call(P.staff, b('audit_trail', 'ktc', UPTO));
    function allIn(r, list) { return list.every(function (x) { return ats(r).indexOf(x) >= 0; }); }
    function noneIn(r, list) { return list.every(function (x) { return ats(r).indexOf(x) < 0; }); }
    check('staff without "Tax pack: payroll": the payroll entry, the payroll file and the is_payroll line are NOT in their audit trail (the payroll total, the file name never sent) — the plain lines are', pa12.status === 200 && noneIn(pa12, PAYROLL_AT) && allIn(pa12, PLAIN_AT) &&
      str(pa12.j).indexOf('payroll-2025.pdf') < 0 && str(pa12.j).indexOf('Payroll run') < 0, ats(pa12));
    check('… the accountant (payroll always), the super admin, and staff WITH "Tax pack: payroll" get all of them', allIn(pa12a, PAYROLL_AT.concat(PLAIN_AT)) && allIn(pa12s, PAYROLL_AT.concat(PLAIN_AT)) && allIn(pa12p, PAYROLL_AT.concat(PLAIN_AT)), [ats(pa12a), ats(pa12s), ats(pa12p)]);

    console.log('13. Documents');
    S = withBytes(fixture()); grant(P.acct, ['accountant.documents.ktc', 'accountant.documents.nextrade']);
    var d13 = await call(P.acct, per('documents', 'ktc'));
    check('the list: the bill\'s two files and the vendor credit\'s file (KTC, the period), the archived books\' files, the shared vault folder only', d13.status === 200 &&
      d13.j.bills.filter(function (x) { return x.id === B.b1; }).length === 2 && d13.j.bills.some(function (x) { return x.kind === 'credit' && x.id === VC1; }) && !d13.j.bills.some(function (x) { return x.id === B.be || x.id === B.bold; }) &&
      d13.j.archive.length === 2 && d13.j.vault.length === 1 && d13.j.vault[0].id === V.vf1 && d13.j.vault[0].label === 'Shared Tax Docs', d13.j);
    var o13 = await call(P.acct, b('document_open', 'ktc', { kind: 'bill', id: B.b1 }));
    var ai13 = o13.log.indexOf('insert:hub_audit_log'); var si13 = o13.log.indexOf('signed:bills-private:pv/1700000000-a100.pdf');
    check('opening a bill\'s file → a 60-second signed link from the private bucket, an audit "document_opened" line written BEFORE the link', o13.status === 200 && o13.j.expires_in === 60 && /^https:\/\/storage\.test\/signed\/bills-private\//.test(o13.j.url) &&
      o13.signed.length === 1 && o13.signed[0].secs === 60 && o13.signed[0].bucket === 'bills-private' && o13.newAudit.length === 1 && o13.newAudit[0].action === 'document_opened' && o13.newAudit[0].entity_id === B.b1 &&
      o13.newAudit[0].actor_id === P.acct.prof && ai13 >= 0 && si13 > ai13, [o13.j, o13.log]);
    var o13v = await call(P.acct, b('document_open', 'ktc', { kind: 'bill', id: B.b1, which: 'validation', download: true }));
    check('… the validation file as a download (the link asks the browser to save it under its name)', o13v.status === 200 && o13v.signed[0].path === 'pv/1700000001-a100-check.pdf' && o13v.signed[0].opts && o13v.signed[0].opts.download === 'a100-check.pdf' && o13v.j.download === true, o13v.signed);
    var o13c = await call(P.acct, b('document_open', 'ktc', { kind: 'credit', id: VC1 }));
    check('… the vendor credit\'s file opens the same way', o13c.status === 200 && o13c.newAudit[0].entity === 'vendor_credit', o13c.j);
    var o13e = await call(P.acct, b('document_open', 'ktc', { kind: 'bill', id: B.be }));
    var o13u = await call(P.acct, b('document_open', 'ktc', { kind: 'bill', id: uid(399) }));
    var o13n = await call(P.acct, b('document_open', 'nextrade', { kind: 'bill', id: B.b1 }));
    check('another business\'s bill, an unknown id, or a KTC bill asked under Nextrade → 404, no link, no history line', [o13e, o13u, o13n].every(function (r) { return r.status === 404 && r.signed.length === 0 && r.newAudit.length === 0; }), [o13e.j, o13u.j, o13n.j]);
    var o13vf = await call(P.acct, b('document_open', 'ktc', { kind: 'vault', id: V.vf1 }));
    var ve13 = o13vf.log.indexOf('insert:vault_events'); var vs13 = o13vf.log.indexOf('signed:vault-private:' + V.v1 + '/' + V.vf1);
    check('a vault file in a shared folder → the vault history line (vault_events) written BEFORE the 60-second link', o13vf.status === 200 && o13vf.j.expires_in === 60 && ve13 >= 0 && vs13 > ve13 &&
      S.vault_events.length === 1 && S.vault_events[0].file_id === V.vf1 && S.vault_events[0].actor_id === P.acct.prof && S.vault_events[0].action === 'view', [o13vf.j, o13vf.log]);
    var o13vx = await call(P.acct, b('document_open', 'ktc', { kind: 'vault', id: V.vf2 }));
    check('a vault file in a folder not shared with them → 403, no history line, no link', o13vx.status === 403 && o13vx.signed.length === 0 && S.vault_events.length === 1, o13vx.j);
    var otherSuper = await call(P.sup, b('document_open', 'ktc', { kind: 'vault', id: V.vf2 }));
    check('a Hub super admin without Vault designation cannot open an unshared file in the portal', otherSuper.status === 403 && otherSuper.signed.length === 0, otherSuper.j);
    S.module_permissions.push({ user_id: P.sup.prof, module_name: 'vault.admin', has_access: true });
    var vaultSuper = await call(P.sup, b('document_open', 'ktc', { kind: 'vault', id: V.vf2 }));
    check('the designated Vault administrator can open that file', vaultSuper.status === 200, vaultSuper.j);
    S.vault_nodes[1].created_by = P.acct.prof;
    var creatorOpen = await call(P.acct, b('document_open', 'ktc', { kind: 'vault', id: V.vf2 }));
    check('the creator can open their own file through the portal', creatorOpen.status === 200, creatorOpen.j);
    var o13ar = await call(P.acct, b('document_open', 'ktc', { kind: 'archive', business: 'nextrade', id: SHA_LIST }));
    check('an archived file of another company\'s books → 404', o13ar.status === 404 && !o13ar.j.base64, o13ar.j);
    S = withBytes(fixture()); grant(P.acct, ['accountant.purchases.ktc']);
    var pOnly1 = await call(P.acct, b('document_open', 'ktc', { kind: 'bill', id: B.b1 }));
    var pOnly2 = await call(P.acct, b('document_open', 'ktc', { kind: 'vault', id: V.vf1 }));
    var pOnly3 = await call(P.acct, b('document_open', 'ktc', { kind: 'archive', business: 'ktc', id: SHA_LIST }));
    var pOnly4 = await call(P.acct, per('documents', 'ktc'));
    check('a Purchases-only person may open a bill\'s file (checked the same way) …', pOnly1.status === 200 && pOnly1.signed.length === 1 && pOnly1.newAudit[0].action === 'document_opened', pOnly1.j);
    check('… but not a vault or an archived-books file, nor the Documents list (403, no link, no history line)', pOnly2.status === 403 && pOnly3.status === 403 && pOnly4.status === 403 && pOnly2.signed.length === 0 && S.vault_events.length === 0 && !pOnly3.j.base64, [pOnly2.j, pOnly3.j, pOnly4.j]);
    var pOnly5 = await call(P.acct, b('document_open', 'nextrade', { kind: 'bill', id: B.b1 }));
    check('… and Purchases for KTC opens nothing under Nextrade', pOnly5.status === 403 && pOnly5.signed.length === 0, pOnly5.j);

    console.log('14. bank lines — matched, duplicates, one line in full');
    S = withBytes(fixture()); grant(P.acct, ['accountant.bank.ktc', 'accountant.bank.nextrade', 'accountant.sales.ktc']);
    var bl14 = await call(P.acct, per('bank_lines', 'ktc'));
    function m14(id) { var x = byId(bl14.j.lines, id); return x ? x.matched : 'missing'; }
    check('matched: a line with a bill payment (K1), with an invoice payment (K4), with its own matched invoice (KM) — and not one whose only payment was voided (K5)', m14(L.k1) === true && m14(L.k4) === true && m14(L.km) === true && m14(L.k5) === false, bl14.j.lines.map(function (l) { return l.description + ':' + l.matched; }));
    check('a KTC line whose only payment is for the Egyptian-pound invoice (K7) is NOT matched (the Egypt side never counts)', m14(L.k7) === false, byId(bl14.j.lines, L.k7));
    var bl14eS = await call(P.sup, per('bank_lines', 'ktc'));
    check('… for the super admin too', byId(bl14eS.j.lines, L.k7) && byId(bl14eS.j.lines, L.k7).matched === false && byId(bl14eS.j.lines, L.k4).matched === true, byId(bl14eS.j.lines, L.k7));
    S.accounting_invoice_payments.filter(function (x) { return x.id === PAY.ipe; })[0].bank_transaction_id = L.k5; // an Egypt-BUSINESS invoice paid from the KTC line K5
    var bl14e = await call(P.acct, per('bank_lines', 'ktc'));
    check('… nor a KTC line whose only live payment is for an Egypt-business invoice (K5; its bill payment was voided)', byId(bl14e.j.lines, L.k5) && byId(bl14e.j.lines, L.k5).matched === false && byId(bl14e.j.lines, L.k4).matched === true, byId(bl14e.j.lines, L.k5));
    S = withBytes(fixture()); grant(P.acct, ['accountant.bank.ktc', 'accountant.bank.nextrade', 'accountant.sales.ktc']);
    check('duplicates are never shown, only counted (the private-account duplicate not counted for the accountant)', !has(bl14.j.lines, L.kd) && !has(bl14.j.lines, L.kd2) && bl14.j.duplicates_left_out === 1, bl14.j.duplicates_left_out);
    var bl14s = await call(P.sup, per('bank_lines', 'ktc'));
    check('… the super admin\'s count includes the private-account duplicate (2)', bl14s.j.duplicates_left_out === 2 && !has(bl14s.j.lines, L.kd2), bl14s.j.duplicates_left_out);
    var bl14n = await call(P.acct, per('bank_lines', 'nextrade'));
    check('Nextrade: a line whose KTC bill was made when it was categorized (active company_bill_links) is matched', byId(bl14n.j.lines, L.n1).matched === true, byId(bl14n.j.lines, L.n1));
    var ld14 = await call(P.acct, b('line_detail', 'nextrade', { id: L.n1 }));
    check('line_detail of that Nextrade line shows the KTC bill (number, vendor) — a released link is not shown', ld14.status === 200 && ld14.j.bills.length === 1 && ld14.j.bills[0].id === B.nb1 && ld14.j.bills[0].number === 'NXT-20261110-AAAA' && ld14.j.bills[0].vendor === 'Sample Party LLC', ld14.j.bills);
    var ld14k = await call(P.acct, b('line_detail', 'ktc', { id: L.k1 }));
    check('line_detail of a KTC line: its category, the bill paid from it (paid 100) and its history (who changed it)', ld14k.status === 200 && ld14k.j.line.category === 'Office' && ld14k.j.line.account === 'Sample Bank ••1234' && ld14k.j.bills.length === 1 && ld14k.j.bills[0].paid === 100 &&
      ld14k.j.history.length === 1 && ld14k.j.history[0].who === 'Test Accountant' && ld14k.j.can_open_sales === true && ld14k.j.can_open_purchases === false, ld14k.j);
    var ld14i = await call(P.acct, b('line_detail', 'ktc', { id: L.k4 }));
    check('line_detail of a deposit: the US invoice it paid (customer, 500 applied)', ld14i.status === 200 && ld14i.j.invoices.length === 1 && ld14i.j.invoices[0].number === 'INV-1' && ld14i.j.invoices[0].customer === 'Sample Trading' && ld14i.j.invoices[0].applied === 500, ld14i.j.invoices);
    var ld14d = await call(P.acct, b('line_detail', 'ktc', { id: L.kd }));
    check('line_detail of a duplicate → 404', ld14d.status === 404, ld14d.j);

    console.log('15. source checks — SWC-safe, the screens, Settings, the SQL');
    function swcSafe(src) { return !/=>|`|\bconst\b|\blet\b/.test(src.replace(/\/\/[^\n]*/g, '').replace(/export const (dynamic|maxDuration)/g, '')); }
    var SRC = ['src/app/api/accounting/accountant/route.js', 'src/lib/accounting-portal-server.js', 'src/lib/accounting-portal-export.js', 'src/components/AccountingPortalKit.jsx'];
    var COMPONENTS = ['PortalTransactions', 'PortalSales', 'PortalPurchases', 'PortalJournal', 'PortalClose', 'PortalDocuments'];
    var unsafe = SRC.concat(COMPONENTS.map(function (c) { return 'src/components/accounting-portal/' + c + '.jsx'; })).filter(function (p) { return !swcSafe(read(p)); });
    check('route, portal server, export builders, the kit and the six screens are SWC-safe (no arrow functions, template strings, const / let)', unsafe.length === 0, unsafe);
    var kit = read('src/components/AccountingPortalKit.jsx');
    var compWrong = [];
    COMPONENTS.forEach(function (c) {
      var s = read('src/components/accounting-portal/' + c + '.jsx');
      if (!new RegExp('export default function ' + c + '\\(props\\)').test(s)) { compWrong.push(c + ': default export'); }
      ['company', 'from', 'to', 'scope', 'theme'].forEach(function (pr) { if (!new RegExp('props\\.' + pr + '\\b').test(s)) { compWrong.push(c + ': props.' + pr); } });
      if (!/Download Excel/.test(s) && !/<DownloadButtons\b/.test(s)) { compWrong.push(c + ': Download Excel'); }
      if (!/Download PDF/.test(s) && !/<DownloadButtons\b/.test(s)) { compWrong.push(c + ': Download PDF'); }
      if (/(window\.)?\b(alert|confirm|prompt)\s*\(/.test(s.replace(/\/\/[^\n]*/g, ''))) { compWrong.push(c + ': alert / confirm / prompt'); }
    });
    check('each screen default-exports a function, reads props company / from / to / scope / theme, offers Download Excel + Download PDF, never uses alert / confirm / prompt', compWrong.length === 0, compWrong);
    check('the kit\'s DownloadButtons say "Download Excel" and "Download PDF"; the kit uses no alert / confirm / prompt', /export function DownloadButtons/.test(kit) && />Download Excel</.test(kit) && />Download PDF</.test(kit) && !/(window\.)?\b(alert|confirm|prompt)\s*\(/.test(kit.replace(/\/\/[^\n]*/g, '')));
    var stx = read('src/components/SettingsTab.jsx');
    var grid = (stx.match(/const ACCOUNTANT_GRID_ROWS = \[[\s\S]*?\n\];/) || [''])[0];
    check('Settings: the accountant grid has rows for Sales, Purchases, Write journal entries, Month-end and audit trail, Documents', PORTAL.every(function (a) { return new RegExp("area: '" + a + "'").test(grid); }), grid.slice(0, 300));
    var sqlI = read('sql/accounting-portal-journal.sql'); var sqlR = read('sql/accounting-portal-journal-ROLLBACK.sql');
    check('SQL: the install file makes the four journal functions (two-person rule in the table and the function); the ROLLBACK drops functions only and keeps the table (no DROP TABLE)',
      ['hub_company_journal_create', 'hub_company_journal_decide', 'hub_company_journal_cancel', 'hub_company_journal_list', 'hub_portal_close_history', 'hub_portal_journal_create', 'hub_portal_journal_submission'].every(function (fn) { return new RegExp('create or replace function public\\.' + fn + '\\(').test(sqlI) && new RegExp('DROP FUNCTION IF EXISTS public\\.' + fn + '\\(').test(sqlR); }) &&
      /decided_by <> created_by/.test(sqlI) && !/drop\s+table/i.test(sqlR) && /company_journal_requests/.test(sqlR) && /portal_journal_submissions/.test(sqlR));
    var createFn = (sqlI.match(/create or replace function public\.hub_portal_journal_create\([\s\S]*?end \$\$;/) || [''])[0];
    var subFn = (sqlI.match(/create or replace function public\.hub_portal_journal_submission\([\s\S]*?\$\$;\s*\n/) || [''])[0];
    check('SQL one entry per submission: the hash covers company, date, the TRIMMED description and the lines; the same number from another person, another company or with another hash → PJ_SAME_ID_DIFFERENT; a replay returns replayed:true',
      /md5\(jsonb_build_object\('company', p_company, 'date', p_date, 'description', trim\(coalesce\(p_description, ''\)\), 'lines', coalesce\(p_lines, 'null'::jsonb\)\)::text\)/.test(createFn) &&
      /s\.company <> p_company or s\.actor <> p_actor or s\.payload_hash <> h/.test(createFn) && /raise exception 'PJ_SAME_ID_DIFFERENT/.test(createFn) && /'replayed', true/.test(createFn) && /on conflict \(request_id\) do nothing/.test(createFn) &&
      /request_id uuid PRIMARY KEY/.test(sqlI), createFn.slice(0, 200));
    check('SQL journal_check: answers only the writer\'s own finished submission (actor = p_actor, entry made); both functions run for the server only (service_role)', /s\.request_id = p_request_id and s\.actor = p_actor and s\.entry_id is not null/.test(subFn) &&
      /REVOKE ALL ON FUNCTION public\.hub_portal_journal_create\(text, uuid, date, text, jsonb, uuid, text\) FROM public, anon, authenticated;/.test(sqlI) && /REVOKE ALL ON FUNCTION public\.hub_portal_journal_submission\(uuid, uuid\) FROM public, anon, authenticated;/.test(sqlI) &&
      /GRANT EXECUTE ON FUNCTION public\.hub_portal_journal_create\([^)]*\) TO service_role;/.test(sqlI) && /GRANT EXECUTE ON FUNCTION public\.hub_portal_journal_submission\([^)]*\) TO service_role;/.test(sqlI), subFn.slice(0, 200));
    var srvSrc = read('src/lib/accounting-portal-server.js');
    check('server: writes only through hub_portal_journal_create (never rpc(\'clickbooks_us_mj_create\') or rpc(\'hub_company_journal_create\')); a replay writes an audit line only when none exists (GM 12 Dec: the lost-database-answer case); a lost connection → 502; PJ_SAME_ID_DIFFERENT → 409',
      /rpc\('hub_portal_journal_create'/.test(srvSrc) && !/rpc\('clickbooks_us_mj_create'/.test(srvSrc) && !/rpc\('hub_company_journal_create'/.test(srvSrc) && /var auditNow = !replayed;/.test(srvSrc) && /if \(auditNow\) \{ await w\.audit\('journal_entry_written'/.test(srvSrc) && /if \(!r\.error\.code\) \{ return no\([^;]*502\)/.test(srvSrc) &&
      /PJ_SAME_ID_DIFFERENT\/\.test\(em\)\) \{ return no\(SAME_ID_DIFFERENT, 409\)/.test(srvSrc) && /journal_check: \['journal', journalCheck\]/.test(routeSrc));
    check('route: every portal action is dispatched through PORTAL_ACTIONS with its area; document_open for a bill / credit also with Purchases', /journal_decide: \[null, journalDecide\]/.test(routeSrc) && /document_open: \['documents', documentOpen\]/.test(routeSrc) &&
      /action === 'document_open' && \(String\(\(body \|\| \{\}\)\.kind \|\| ''\) === 'bill' \|\| String\(\(body \|\| \{\}\)\.kind \|\| ''\) === 'credit'\) && mine\.purchases === true/.test(routeSrc));
    var pjSrc = read('src/components/accounting-portal/PortalJournal.jsx');
    check('PortalJournal: the submission number is made ONCE per form (blankForm → newSubmissionId(), a v4 UUID) and sent with journal_write',
      /function blankForm\(\) \{ return \{[^}]*request_id: newSubmissionId\(\) \}; \}/.test(pjSrc) && /export function newSubmissionId\(\)/.test(pjSrc) && /b\[6\] = \(b\[6\] & 15\) \| 64; b\[8\] = \(b\[8\] & 63\) \| 128;/.test(pjSrc) &&
      /portalCall\(\{ action: 'journal_write', company: company, request_id: rid,/.test(pjSrc) && /var rid = form\.request_id \|\| newSubmissionId\(\);/.test(pjSrc));
    check('PortalJournal: an unknown outcome (uncertain, HTTP 500 / 502 / 504) → journal_check with the same number, "Checking whether this entry was saved…"; Save is replaced by "Check again" while a check is open',
      /function outcomeUnknown\(j\) \{ return !j \|\| j\.uncertain === true \|\| j\.http_status === 500 \|\| j\.http_status === 502 \|\| j\.http_status === 504; \}/.test(pjSrc) &&
      /if \(outcomeUnknown\(j\)\) \{ checkSaved\(rid, myKey\); return; \}/.test(pjSrc) && /portalCall\(\{ action: 'journal_check', company: company, request_id: rid \}\)/.test(pjSrc) &&
      /Checking whether this entry was saved/.test(pjSrc) && /\{check \? <button[^\n]*Check again[^\n]*\n\s*: <button type="button" onClick=\{save\}/.test(pjSrc));
    check('portalCall marks an answer it could not read, or no answer at all, uncertain: true, and passes the HTTP status on', /uncertain: true, http_status: r\.status/.test(kit) && /\.catch\(function \(e\) \{ return \{ ok: false, uncertain: true,/.test(kit) && /j\.http_status = r\.status;/.test(kit));
    var offWrong = COMPONENTS.filter(function (c) { return read('src/components/accounting-portal/' + c + '.jsx').indexOf('Not switched on for this company') < 0; });
    check('each of the six screens says "Not switched on for this company" when its area is off for the company', offWrong.length === 0, offWrong);

    console.log('16. download builders (Excel / PDF)');
    var doc = { title: 'Sales <script>alert(1)</script>', company: 'Sample Trading & Co', period: '2026-11-01 to 2026-11-30', sections: [{ heading: 'Invoices', columns: [{ key: 'name', label: 'Customer' }, { key: 'amt', label: 'Amount', type: 'money' }, { key: 'n', label: 'Count', type: 'number' }],
      rows: [{ name: '<script>x()</script>', amt: 1234.5, n: 2 }, { name: '=HYPERLINK("http://bad.test")', amt: -20, n: 1 }, { name: '+1+1', amt: '15.5', n: 0 }], totals: { amt: 1230, n: 3 }, notes: ['A <b>note</b>'] }] };
    var html = EX.printableHtml(doc);
    check('PDF page: <script> is escaped everywhere (title, cells, notes)', html.indexOf('<script>') < 0 && html.indexOf('&lt;script&gt;x()&lt;/script&gt;') >= 0 && html.indexOf('Sales &lt;script&gt;') >= 0 && html.indexOf('&lt;b&gt;note&lt;/b&gt;') >= 0 && html.indexOf('Sample Trading &amp; Co') >= 0);
    check('PDF page: money printed as money, a totals row present', html.indexOf('$1,234.50') >= 0 && html.indexOf('-$20.00') >= 0 && /<tr class="t"><td>Total<\/td><td class="n">\$1,230\.00<\/td>/.test(html));
    var sheets = EX.excelSheets(doc); var sh = sheets[0]; var hdr = sh.headerRow;
    var shT = EX.excelSheets({ title: '=cmd|calc', company: 'Sample Trading', sections: [{ heading: '@Heading', columns: [{ key: 'a', label: 'A' }], rows: [] }] })[0];
    check('Excel: a cell starting with "=" or "+" is neutralised (never a formula), the title and heading too', sh.rows[hdr + 2][0] === "'=HYPERLINK(\"http://bad.test\")" && sh.rows[hdr + 3][0] === "'+1+1" && sh.rows[0][0] === 'Sales <script>alert(1)</script>' &&
      shT.rows[0][0] === "'=cmd|calc" && shT.rows[3][0] === "'@Heading" && EX.safeText('=SUM(A1)') === "'=SUM(A1)" && EX.safeText('@x') === "'@x" && EX.safeText('-5') === "'-5" && EX.safeText('Plain') === 'Plain', [sh.rows, shT.rows]);
    check('Excel: money and number columns stay numbers (SUM works), money columns flagged', sh.rows[hdr + 1][1] === 1234.5 && sh.rows[hdr + 2][1] === -20 && sh.rows[hdr + 3][1] === 15.5 && typeof sh.rows[hdr + 1][2] === 'number' && str(sh.moneyCols) === '[1]' && str(sh.rows[hdr]) === '["Customer","Amount","Count"]', sh.rows);
    var tot = sh.rows[hdr + 4];
    check('Excel: the totals row is there ("Total", numbers)', tot[0] === 'Total' && tot[1] === 1230 && tot[2] === 3, tot);
    check('money(): $ with thousands and 2 decimals, minus in front, empty for nothing', EX.money(1234.5) === '$1,234.50' && EX.money(-5) === '-$5.00' && EX.money(null) === '' && EX.money('x') === '');

    console.log('17. the screens, run on the hook stand-in (no browser)');
    var KIT = require('../src/components/AccountingPortalKit.jsx');
    hubAnswer = function () { return new Error('network down'); }; var pc1 = await KIT.portalCall({ action: 'scope' });
    hubAnswer = function () { return { status: 502, badJson: true }; }; var pc2 = await KIT.portalCall({ action: 'scope' });
    hubAnswer = function () { return { status: 200, body: [1, 2] }; }; var pc3 = await KIT.portalCall({ action: 'scope' });
    hubAnswer = function () { return { status: 200, body: { ok: true, id: 'x1' } }; }; var pc4 = await KIT.portalCall({ action: 'scope' });
    hubAnswer = function () { return { status: 409, body: { ok: false, error: 'refused (test)' } }; }; var pc5 = await KIT.portalCall({ action: 'scope' });
    check('portalCall: no answer → uncertain; an unreadable answer (502 page, an array) → uncertain with its HTTP status; a read answer carries http_status and is NOT uncertain', pc1.ok === false && pc1.uncertain === true &&
      pc2.uncertain === true && pc2.http_status === 502 && pc3.uncertain === true && pc3.http_status === 200 && pc4.ok === true && pc4.http_status === 200 && pc4.uncertain === undefined &&
      pc5.ok === false && pc5.http_status === 409 && pc5.uncertain === undefined && pc5.error === 'refused (test)', [pc1, pc2, pc3, pc4, pc5]);
    var PJS = require('../src/components/accounting-portal/PortalJournal.jsx');
    var V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    var sid = [PJS.newSubmissionId(), PJS.newSubmissionId()];
    var cryptoDesc = Object.getOwnPropertyDescriptor(globalThis, 'crypto'); var sidOld = [];
    try {
      Object.defineProperty(globalThis, 'crypto', { value: { getRandomValues: function (a) { return require('crypto').webcrypto.getRandomValues(a); } }, configurable: true, writable: true });
      sidOld.push(PJS.newSubmissionId());
      Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
      sidOld.push(PJS.newSubmissionId());
    } finally { if (cryptoDesc) { Object.defineProperty(globalThis, 'crypto', cryptoDesc); } }
    check('newSubmissionId: a v4 UUID, a new one each form — also on an older browser (no randomUUID, or no crypto at all); the server takes it', sid.concat(sidOld).every(function (x) { return V4.test(x); }) && sid[0] !== sid[1] && sidOld.length === 2 && sidOld[0] !== sidOld[1], sid.concat(sidOld));

    // area off for the company → the words, and NO server call (the portal shell falls back to KTC for people without a Reports company)
    var ALL_ON = { sales: true, purchases: true, journal: true, journal_view: true, close: true, documents: true, bank: true, categories: true, categories_edit: true, reports: true, statements: true };
    var SCREENS = [['PortalTransactions', ['bank'], 'bank_lines'], ['PortalSales', ['sales'], 'sales'], ['PortalPurchases', ['purchases'], 'purchases'],
      ['PortalJournal', ['journal_view', 'journal'], 'journal_list'], ['PortalClose', ['close'], 'close_status'], ['PortalDocuments', ['documents'], 'documents']];
    for (var sci2 = 0; sci2 < SCREENS.length; sci2++) {
      var scr = SCREENS[sci2]; var Comp = require('../src/components/accounting-portal/' + scr[0] + '.jsx').default;
      var offFlags = Object.assign({}, ALL_ON); scr[1].forEach(function (f) { offFlags[f] = false; });
      var offScopes = [{ companies: { ktc: offFlags, nextrade: ALL_ON, rtm: ALL_ON } }, { companies: { nextrade: ALL_ON } }, undefined];
      var offBad = [];
      hubAnswer = function () { return { status: 403, body: { ok: false, error: 'not in this test' } }; };
      for (var osi = 0; osi < offScopes.length; osi++) {
        hubCalls = []; mount(Comp, { company: 'ktc', from: NOV.from, to: NOV.to, scope: offScopes[osi], theme: {} }); await settle();
        if (hubCalls.length !== 0) { offBad.push('scope ' + osi + ': ' + str(hubCalls)); }
        if (!/Not switched on for this company/.test(screenText())) { offBad.push('scope ' + osi + ' text: ' + screenText().slice(0, 120)); }
      }
      hubCalls = []; mount(Comp, { company: 'ktc', from: NOV.from, to: NOV.to, scope: { companies: { ktc: ALL_ON } }, theme: {} }); await settle();
      var onOk = hubCalls.some(function (c) { return c.action === scr[2] && c.company === 'ktc'; }) && !/Not switched on for this company/.test(screenText());
      check(scr[0] + ': its area off for KTC (other areas / companies on, no KTC scope, no scope) → "Not switched on for this company" and NO server call; switched on → it asks for ' + scr[2], offBad.length === 0 && onOk, offBad.concat([onOk, hubCalls.map(function (c) { return c.action; })]));
    }

    // the journal form, end to end through the REAL route and the database stand-in: the answer to Save is lost → the screen asks
    // journal_check with the same number → "saved" → no second Save, exactly one entry
    var Journal = PJS.default;
    S = withBytes(fixture()); grant(P.acct, ['accountant.journal.ktc']);
    var realScope = (await call(P.acct, { action: 'scope' })).j;
    var dropWrite = 0;
    hubAnswer = function (bd) { return post(P.acct, bd).then(function (r) { if (bd.action === 'journal_write' && dropWrite > 0) { dropWrite -= 1; return new Error('connection lost (test)'); } return { status: r.status, body: r.j }; }); };
    async function fillJournal(desc, amt) {
      await type(function (p) { return p.type === 'date'; }, '2026-11-25');
      await type(function (p) { return /^What the entry is for/.test(p.placeholder || ''); }, desc);
      await type(function (p) { return p['aria-label'] === 'Account, line 1'; }, 'acct-office');
      await type(function (p) { return p['aria-label'] === 'Debit, line 1'; }, amt);
      await type(function (p) { return p['aria-label'] === 'Account, line 2'; }, 'acct-equity');
      await type(function (p) { return p['aria-label'] === 'Credit, line 2'; }, amt);
    }
    hubCalls = []; mount(Journal, { company: 'ktc', from: NOV.from, to: NOV.to, scope: realScope, theme: {} }); await settle();
    await click('Write a journal entry'); await fillJournal('Screen entry, answer lost', '12.50');
    var auditE0 = S.hub_audit_log.length; dropWrite = 1;
    await click('Save — send for approval');
    var e2e = S.__mj.filter(function (e) { return e.description === 'Screen entry, answer lost'; });
    var acts = hubCalls.map(function (c) { return c.action; });
    var wCall = hubCalls.filter(function (c) { return c.action === 'journal_write'; }); var kCall = hubCalls.filter(function (c) { return c.action === 'journal_check'; });
    check('E2E: Save → saved on the server, the answer lost → the screen asks journal_check with the SAME number → "It was saved" → form closed; exactly ONE entry, ONE audit line, no second Save',
      e2e.length === 1 && wCall.length === 1 && kCall.length === 1 && V4.test(wCall[0].request_id) && kCall[0].request_id === wCall[0].request_id && acts.join(',') === 'journal_list,journal_write,journal_check,journal_list' &&
      /It was saved/.test(screenText()) && !button('Save — send for approval') && S.hub_audit_log.length - auditE0 === 1 && e2e[0].created_by === P.acct.auth, [acts, screenText().slice(0, 300)]);

    // the screen's states, with scripted answers
    var listOk = { ok: true, company: 'ktc', installed: true, from: NOV.from, to: NOV.to, entries: [], accounts: [{ id: 'acct-office', code: '6000', name: 'Office expense', type: 'Expense', payroll: false }, { id: 'acct-equity', code: '3000', name: 'Owner equity', type: 'Equity', payroll: false }],
      can_write: true, write_note: null, can_approve: false, payroll_left_out: 0, list_cut: null, rules: 'Test rules.' };
    var writeQ = []; var checkQ = [];
    hubAnswer = function (bd) { if (bd.action === 'journal_list') { return { status: 200, body: listOk }; } if (bd.action === 'journal_write') { return writeQ.shift(); } if (bd.action === 'journal_check') { return checkQ.shift(); } return { status: 403, body: { ok: false, error: 'x' } }; };
    var jScope = { companies: { ktc: { journal_view: true, journal: true } } };
    hubCalls = []; mount(Journal, { company: 'ktc', from: NOV.from, to: NOV.to, scope: jScope, theme: {} }); await settle();
    await click('Write a journal entry'); await fillJournal('Scripted entry', '40.00');
    var release; writeQ.push(new Error('no answer (test)')); checkQ.push(new Promise(function (r) { release = r; }));
    await click('Save — send for approval');
    var w1c = hubCalls.filter(function (c) { return c.action === 'journal_write'; }); var R1 = w1c.length ? w1c[0].request_id : null;
    var closeBtn = button('Close without saving');
    check('no answer to Save → "Checking whether this entry was saved…", the check asks with the same number; Save is NOT offered, "Close without saving" is locked meanwhile', w1c.length === 1 && V4.test(R1) &&
      hubCalls.filter(function (c) { return c.action === 'journal_check' && c.request_id === R1; }).length === 1 && /Checking whether this entry was saved/.test(screenText()) && !button('Save — send for approval') &&
      buttonsLike(/Checking/).length >= 1 && closeBtn && closeBtn.props.disabled === true, [hubCalls, screenText().slice(0, 300)]);
    release({ status: 200, badJson: true }); await settle();
    check('… the check itself unanswered → "We could not tell…", a "Check again" button, still no Save', /We could not tell whether this entry was saved/.test(screenText()) && !!button('Check again') && !button('Save — send for approval') &&
      hubCalls.filter(function (c) { return c.action === 'journal_write'; }).length === 1, screenText().slice(0, 300));
    checkQ.push({ status: 200, body: { ok: true, request_id: R1, saved: false, message: 'This entry was not saved. You can save it now — it is still the same submission, so it cannot be saved twice.' } });
    await click('Check again');
    check('… "Check again" asks with the same number; not saved → Save offered again, with the server\'s words', hubCalls.filter(function (c) { return c.action === 'journal_check' && c.request_id === R1; }).length === 2 && !!button('Save — send for approval') && /This entry was not saved/.test(screenText()), screenText().slice(0, 300));
    writeQ.push({ status: 502, body: { ok: false, error: 'Bad gateway (test)' } }); checkQ.push({ status: 200, body: { ok: true, request_id: R1, saved: true, id: uid(990001), entry: null, message: 'It was saved. No second entry is needed.' } });
    await click('Save — send for approval');
    var w2c = hubCalls.filter(function (c) { return c.action === 'journal_write'; });
    check('… Save again from the SAME form sends the SAME number; a 502 is an unknown outcome → checked → saved → the form closes', w2c.length === 2 && w2c[1].request_id === R1 && hubCalls.filter(function (c) { return c.action === 'journal_check'; }).length === 3 &&
      /It was saved/.test(screenText()) && !button('Save — send for approval') && !!button('Write a journal entry'), [w2c, screenText().slice(0, 300)]);
    await click('Write a journal entry'); await fillJournal('Second scripted entry', '41.00');
    writeQ.push({ status: 409, body: { ok: false, error: 'This entry was already saved with different lines. Nothing was saved — refresh the list to see the saved entry.' } });
    var nChecks = hubCalls.filter(function (c) { return c.action === 'journal_check'; }).length;
    await click('Save — send for approval');
    var w3c = hubCalls.filter(function (c) { return c.action === 'journal_write'; });
    check('a NEW form gets a NEW number; a definite refusal (409) is shown as it is — no check, Save stays', w3c.length === 3 && V4.test(w3c[2].request_id) && w3c[2].request_id !== R1 && hubCalls.filter(function (c) { return c.action === 'journal_check'; }).length === nChecks &&
      /already saved with different lines/.test(screenText()) && !!button('Save — send for approval'), [w3c, screenText().slice(0, 300)]);
    writeQ.push({ status: 500, body: { ok: false, error: 'Server error (test)' } }); checkQ.push({ status: 200, body: { ok: true, request_id: w3c[2].request_id, saved: false, message: 'This entry was not saved. You can save it now.' } });
    await click('Save — send for approval');
    check('… a 500 is an unknown outcome too → checked with that form\'s number', hubCalls.filter(function (c) { return c.action === 'journal_check'; }).length === nChecks + 1 && hubCalls[hubCalls.length - 1].request_id === w3c[2].request_id && !!button('Save — send for approval'), hubCalls.slice(-2));
  } catch (e) {
    fail++; console.log('  ✗ test crashed: ' + (e && e.stack || e));
  }
  try { fs.unlinkSync(stubPath); } catch (e) {}
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();

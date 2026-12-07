// Lower a bill at validation when the vendor agreed (Max, 7 Dec 2026; "13 — 1 person"). Real rules + wiring checks. Synthetic
// values only (the repo is public). Run: node __tests__/test-bill-agreed-reduction.js
const fs = require('node:fs');
const path = require('node:path');
const { transform } = require('sucrase');
const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let pass = 0, fail = 0;
function check(name, ok) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name); } }
function load(f) { const code = transform(read(f), { transforms: ['imports'] }).code; const m = { exports: {} }; new Function('require', 'module', 'exports', code)(require, m, m.exports); return m.exports; }
const A = load('src/lib/bill-agreed-reduction.js');
const bill = { total_amount: 1453.33, original_total_amount: null, bill_type: 'trucking', validation_status: 'pending' };
const ok = { amount: '1200.00', reason: 'Argued the demurrage; vendor dropped it', contact: 'Dispatcher, by email 7 Dec' };

console.log('\n1 · Rules');
const r = A.checkAgreedReduction(bill, ok, 0);
check('lowers 1,453.33 → 1,200.00, cut 253.33, original kept', r.newCents === 120000 && r.cutCents === 25333 && r.originalCents === 145333);
check('only DOWN: the same or a higher amount is refused', /LOWER/.test(A.checkAgreedReduction(bill, Object.assign({}, ok, { amount: '1453.33' }), 0).error) && /new invoice/.test(A.checkAgreedReduction(bill, Object.assign({}, ok, { amount: '1500' }), 0).error));
check('not below what is paid / on open wires', /already paid or on an open wire/.test(A.checkAgreedReduction(bill, ok, 130000).error));
check('reason needed (a sentence)', /why/.test(A.checkAgreedReduction(bill, Object.assign({}, ok, { reason: 'cheaper' }), 0).error));
check('who at the vendor agreed is needed', /who at the vendor/.test(A.checkAgreedReduction(bill, Object.assign({}, ok, { contact: '' }), 0).error));
check('a bad amount is refused', /dollars and cents/.test(A.checkAgreedReduction(bill, Object.assign({}, ok, { amount: '12.345' }), 0).error) && /dollars and cents/.test(A.checkAgreedReduction(bill, Object.assign({}, ok, { amount: '0' }), 0).error));
check('a credit note is never lowered', /credit/.test(A.checkAgreedReduction(Object.assign({}, bill, { bill_type: 'credit_note' }), ok, 0).error));
check('an already validated bill must be reopened first', /reopen/.test(A.checkAgreedReduction(Object.assign({}, bill, { validation_status: 'validated' }), ok, 0).error));
check('a retry at the same agreed amount changes nothing', A.checkAgreedReduction({ total_amount: 1200, original_total_amount: 1453.33 }, ok, 0).same === true);
check('a second lowering keeps the FIRST invoiced amount', A.checkAgreedReduction({ total_amount: 1200, original_total_amount: 1453.33 }, Object.assign({}, ok, { amount: '1100' }), 0).originalCents === 145333);
check('nothing typed = no lowering', A.wantsReduction({ amount: '' }) === false && A.wantsReduction(null) === false && A.wantsReduction(ok) === true);
check('"$1,200.00" is read as 1200', A.toCents('$1,200.00') === 120000);
const ln = A.reductionLine('bill-1', 4, r, 'u1');
check('one "Agreed reduction" line of −253.33 keeps the lines adding up', ln.line_no === 4 && ln.amount === -253.33 && ln.line_kind === 'charge' && /^Agreed reduction/.test(ln.description) && ln.source === 'manual');
check('label: Invoiced · Agreed (−cut)', A.agreedLabel({ total_amount: 1200, original_total_amount: 1453.33 }) === 'Invoiced $1,453.33 · Agreed $1,200.00 (−$253.33)' && A.agreedLabel({ total_amount: 5 }) === '');

console.log('\n2 · Server wiring (bills route → validate_bill)');
const route = read('src/app/api/accounting/bills/route.js');
const vb = route.slice(route.indexOf("if (action === 'validate_bill')"), route.indexOf("if (action === 'reopen_validation')"));
check('runs inside validate_bill, BEFORE the price check', vb.indexOf('wantsReduction(body.agreed_reduction)') > 0 && vb.indexOf('wantsReduction(body.agreed_reduction)') < vb.indexOf('runPriceCheck('));
check('counts paid + open wires', /vendor_bill_payments'\)\.select\('amount, voided'\)/.test(vb) && /wire_package_lines'\)\.select\('amount'\)\.eq\('bill_id', body\.id\)\.eq\('is_open', true\)/.test(vb));
check('saves agreed amount + original + reason + contact + who + when', /total_amount: arC\.newCents \/ 100, original_total_amount: arC\.originalCents \/ 100, agreed_reduction_reason: arC\.reason/.test(vb) && /agreed_reduction_by: userId, agreed_reduction_at: arNow/.test(vb));
check('only if the amount did not change meanwhile and the bill is not validated', /\.eq\('total_amount', vb2\.data\.total_amount\)\.neq\('validation_status', 'validated'\)/.test(vb));
check('event + audit kept', /kind: 'agreed_reduction'/.test(vb) && /'bill_amount_lowered_vendor_agreed'/.test(vb));
check('SQL not run → plain message, nothing changed', /SQL_MISSING_AR/.test(vb));
check('nothing deleted', !/\.delete\(/.test(vb));

console.log('\n3 · Screens + Watch');
const wp = read('src/components/WirePackagesPanel.jsx'), bt = read('src/components/BillsTab.jsx');
check('wire pop-up sends agreed_reduction and keeps the pinned body', wp.includes("body && body.action === 'validate_bill' ? { agreed_reduction: agreedBody(ar) } : {}") && wp.includes('function agreedBody(ar)') && wp.includes('Object.assign(issueOpen ? { price_notes: pn } : {}, {') && wp.includes('price_resolution: res }))'));
check('wire pop-up gets the bill total', (wp.match(/total=\{b\.total_amount\}/g) || []).length === 2);
check('Bills validation sends it too and lists what is missing', /agreed_reduction: \{ amount: validating\.agreed\.amount/.test(bt) && /agreedMissing\(validating\.agreed/.test(bt));
const W = read('src/lib/super-admin-watch.js');
check('Watch lists every lowered bill (before → after, why, who agreed)', /agreed_reduction: 'Amount lowered at validation \(vendor agreed\)'/.test(W) && /e\.kind === 'agreed_reduction'/.test(W));
const sql = read('sql/bill-agreed-reduction.sql');
check('SQL is add-only', /add column if not exists original_total_amount numeric/.test(sql) && !/\bdrop\b|\bdelete\b|\bupdate\b/i.test(sql));
console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);
